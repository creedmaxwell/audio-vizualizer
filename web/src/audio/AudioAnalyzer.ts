import { AudioFeatures, createEmptyFeatures } from '../types';

const FFT_SIZE = 2048;
const NUM_BINS = FFT_SIZE / 2;
const RMS_HISTORY_LEN = 96; // ~1.6s at 60fps for floor-to-peak reverb wash detection

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Real-time stereo perceptual audio analyzer.
 * Extracts:
 *  - Musical impulse (band-split log-compressed spectral flux with adaptive thresholding)
 *  - Overall timbre (log spectral centroid, Wiener spectral flatness, warmth, harmonicity)
 *  - Acoustic space / reverb (per-bin decay tail persistence, energy floor-to-peak wash,
 *    stereo Mid/Side diffusion + L/R decorrelation, and transient crest smear)
 *
 * Mirrors vst/dsp/AudioAnalyzer.hpp so Web App and FL Studio VST3 behave identically.
 */
export class AudioAnalyzer {
  private readonly sampleRate: number;
  private readonly splitter: ChannelSplitterNode;
  private readonly analyserL: AnalyserNode;
  private readonly analyserR: AnalyserNode;

  private readonly timeL = new Float32Array(FFT_SIZE);
  private readonly timeR = new Float32Array(FFT_SIZE);
  private readonly freqDbL = new Float32Array(NUM_BINS);
  private readonly freqDbR = new Float32Array(NUM_BINS);

  private readonly mag = new Float32Array(NUM_BINS);
  private readonly curLogMag = new Float32Array(NUM_BINS);
  private readonly refLogMag = new Float32Array(NUM_BINS);
  private readonly peakEnv = new Float32Array(NUM_BINS);
  private readonly binDecayMetric = new Float32Array(NUM_BINS);

  // Adaptive global AGC + independent per-band AGCs (loud hi-hats/snares NEVER duck kicks!)
  private agcPeak = 0.08;
  private kickAgc = 0.05;
  private midAgc = 0.04;
  private hatAgc = 0.022;
  private lowFastEnv = 0.0;
  private midFastEnv = 0.0;
  private highFastEnv = 0.0;
  private lowSlowEnv = 0.05;
  private midSlowEnv = 0.05;
  private highSlowEnv = 0.05;
  private lowFluxMean = 0.04;
  private lowFluxVar = 0.004;
  private midFluxMean = 0.04;
  private midFluxVar = 0.004;
  private highFluxMean = 0.04;
  private highFluxVar = 0.004;

  // Scratch buffers for 16 x 2.9ms time-domain micro-slices (resolves 32nd-note rolls!)
  private readonly sliceKick = new Float32Array(16);
  private readonly sliceMid = new Float32Array(16);
  private readonly sliceHat = new Float32Array(16);

  // Sliding RMS history for floor-to-peak sustain wash
  private readonly rmsHistory = new Float32Array(RMS_HISTORY_LEN);
  private readonly rmsSorted = new Float32Array(RMS_HISTORY_LEN);
  private rmsHistIdx = 0;
  private rmsHistCount = 0;

  // Rolling onset & spectral-flux energy integrators (distinguishes calm lofi vs energetic tracks!)
  private paceAccumulator = 0.08;
  private transientActivity = 0.0;
  private onsetRateHz = 0.0;
  private prevOnsetAbove = false;
  private prevRawOnsetAbove = false;
  private songEnergyEnv = 0.12;
  private silenceTime = 0.0;

  // Precomputed log-band edges (32 visual bands from 30 Hz to 16 kHz)
  private readonly bandEdges: Int32Array;
  private readonly features: AudioFeatures = createEmptyFeatures();
  private lastTimeMs = 0;

  constructor(ctx: AudioContext) {
    this.sampleRate = ctx.sampleRate;
    this.splitter = ctx.createChannelSplitter(2);

    this.analyserL = ctx.createAnalyser();
    this.analyserR = ctx.createAnalyser();
    for (const a of [this.analyserL, this.analyserR]) {
      a.fftSize = FFT_SIZE;
      // Zero AnalyserNode pre-smoothing so drum transients arrive razor-sharp on frame 1
      // (all visual envelopes are smoothly controlled inside our own DSP)
      a.smoothingTimeConstant = 0.0;
      a.minDecibels = -96;
      a.maxDecibels = -6;
    }

    this.splitter.connect(this.analyserL, 0);
    this.splitter.connect(this.analyserR, 1);

    this.bandEdges = new Int32Array(33);
    const minFreq = 30;
    const maxFreq = Math.min(16000, this.sampleRate * 0.45);
    const binHz = this.sampleRate / FFT_SIZE;
    for (let i = 0; i <= 32; i++) {
      const f = minFreq * Math.pow(maxFreq / minFreq, i / 32);
      this.bandEdges[i] = clamp(Math.round(f / binHz), 1, NUM_BINS - 1);
    }
  }

  public getInputNode(): AudioNode {
    return this.splitter;
  }

  public reset(): void {
    this.curLogMag.fill(0);
    this.refLogMag.fill(0);
    this.peakEnv.fill(0);
    this.binDecayMetric.fill(0);
    this.rmsHistory.fill(0);
    this.rmsHistIdx = 0;
    this.rmsHistCount = 0;
    this.agcPeak = 0.08;
    this.kickAgc = 0.05;
    this.midAgc = 0.04;
    this.hatAgc = 0.022;
    this.lowFastEnv = 0.0;
    this.midFastEnv = 0.0;
    this.highFastEnv = 0.0;
    this.lowSlowEnv = 0.05;
    this.midSlowEnv = 0.05;
    this.highSlowEnv = 0.05;
    this.lowFluxMean = 0.04;
    this.lowFluxVar = 0.004;
    this.midFluxMean = 0.04;
    this.midFluxVar = 0.004;
    this.highFluxMean = 0.04;
    this.highFluxVar = 0.004;
    this.paceAccumulator = 0.08;
    this.transientActivity = 0.0;
    this.onsetRateHz = 0.0;
    this.prevOnsetAbove = false;
    this.prevRawOnsetAbove = false;
    this.songEnergyEnv = 0.12;
    this.silenceTime = 0.0;
    const empty = createEmptyFeatures();
    Object.assign(this.features, empty);
  }

  public update(nowMs: number): AudioFeatures {
    const dt = this.lastTimeMs > 0 ? clamp((nowMs - this.lastTimeMs) * 0.001, 0.004, 0.08) : 1 / 60;
    this.lastTimeMs = nowMs;

    this.analyserL.getFloatTimeDomainData(this.timeL);
    this.analyserR.getFloatTimeDomainData(this.timeR);
    this.analyserL.getFloatFrequencyData(this.freqDbL);
    this.analyserR.getFloatFrequencyData(this.freqDbR);

    // --- 1. Time-domain stereo RMS, Peak, Crest, 3-Band Filter Bank (16 x 2.9ms micro-slices!), Mid/Side width ---
    let sumL2 = 0;
    let sumR2 = 0;
    let sumLR = 0;
    let sumMid2 = 0;
    let sumSide2 = 0;
    let oldHalfSum2 = 0;
    let newHalfSum2 = 0;
    let q2Sum2 = 0;
    let q3Sum2 = 0;
    let peakVal = 0;
    const halfIdx = FFT_SIZE >> 1;
    const q3Start = FFT_SIZE - 512;

    // 3-band time-domain filter coefficients (unconditionally stable at any sample rate):
    //  - Kick knock: 55..210 Hz (high-passes out continuous 42Hz 808 sub drones & rejects hi-hats by -32dB!)
    //  - Snare/Mid: 210..3600 Hz (resolves fast 16th/32nd-note snare rolls independently!)
    //  - Hi-Hat/Air: 2-stage 12dB/oct HPF > 5200 Hz (resolves fast 32nd-note & triplet hi-hat rolls!)
    const twoPiOverSr = (2 * Math.PI) / this.sampleRate;
    const cHpSub = Math.exp(-twoPiOverSr * 58);
    const cLpKick = Math.exp(-twoPiOverSr * 170);
    const cHpSnare = Math.exp(-twoPiOverSr * 480);
    const cLpMid = Math.exp(-twoPiOverSr * 3800);
    const cHpHat = Math.exp(-twoPiOverSr * 5200);
    const x0 = 0.5 * (this.timeL[0] + this.timeR[0]);
    let lpKick = x0;
    let lpSub = x0;
    let lpSnareLow = x0;
    let lpMid = x0;
    let hpHat1 = 0;
    let hpHat2 = 0;
    let prevX = x0;
    let prevHp1 = 0;

    let kickTotal2 = 0;
    let midTotal2 = 0;
    let hatTotal2 = 0;
    let sKick2 = 0;
    let sMid2 = 0;
    let sHat2 = 0;

    for (let i = 0; i < FFT_SIZE; i++) {
      const l = this.timeL[i];
      const r = this.timeR[i];
      const l2 = l * l;
      const r2 = r * r;
      const e2 = l2 + r2;
      const mid = 0.5 * (l + r);
      const side = 0.5 * (l - r);
      sumL2 += l2;
      sumR2 += r2;
      sumLR += l * r;
      sumMid2 += mid * mid;
      sumSide2 += side * side;
      if (i < halfIdx) {
        oldHalfSum2 += e2;
      } else {
        newHalfSum2 += e2;
        if (i < q3Start) q2Sum2 += e2;
        else q3Sum2 += e2;
      }
      const absMax = Math.max(Math.abs(l), Math.abs(r));
      if (absMax > peakVal) peakVal = absMax;

      // 3-band time-domain filter bank
      lpKick = lpKick * cLpKick + mid * (1 - cLpKick);
      lpSub = lpSub * cHpSub + lpKick * (1 - cHpSub);
      const fKick = lpKick - lpSub;

      // Snare/clap crack (480..3800 Hz): rejects warm 150-420Hz chord beating while catching every snare roll!
      lpSnareLow = lpSnareLow * cHpSnare + mid * (1 - cHpSnare);
      lpMid = lpMid * cLpMid + mid * (1 - cLpMid);
      const fMid = lpMid - lpSnareLow;

      hpHat1 = cHpHat * (hpHat1 + mid - prevX);
      hpHat2 = cHpHat * (hpHat2 + hpHat1 - prevHp1);
      prevX = mid;
      prevHp1 = hpHat1;
      const fHat = hpHat2;

      const fk2 = fKick * fKick;
      const fm2 = fMid * fMid;
      const fh2 = fHat * fHat;
      kickTotal2 += fk2;
      midTotal2 += fm2;
      hatTotal2 += fh2;
      sKick2 += fk2;
      sMid2 += fm2;
      sHat2 += fh2;

      if ((i & 127) === 127) {
        const sl = i >> 7;
        this.sliceKick[sl] = Math.sqrt(sKick2 / 128);
        this.sliceMid[sl] = Math.sqrt(sMid2 / 128);
        this.sliceHat[sl] = Math.sqrt(sHat2 / 128);
        sKick2 = 0;
        sMid2 = 0;
        sHat2 = 0;
      }
    }

    const rmsL = Math.sqrt(sumL2 / FFT_SIZE);
    const rmsR = Math.sqrt(sumR2 / FFT_SIZE);
    const rawRms = Math.sqrt((sumL2 + sumR2) / (2 * FFT_SIZE));
    const oldHalfRms = Math.sqrt(oldHalfSum2 / (2 * halfIdx));
    const newHalfRms = Math.sqrt(newHalfSum2 / (2 * halfIdx));
    const q2Rms = Math.sqrt(q2Sum2 / (2 * 512));
    const q3Rms = Math.sqrt(q3Sum2 / (2 * 512));
    const isPlaying = rawRms > 0.0018;

    // Adaptive global AGC + independent per-band AGCs (so loud hi-hats/snares NEVER duck kicks!)
    const updateAgc = (prev: number, val: number, floorVal: number): number =>
      val > prev
        ? lerp(prev, val, 1 - Math.exp(-dt * 12))
        : Math.max(floorVal, lerp(prev, val, 1 - Math.exp(-dt * 0.45)));

    if (rawRms > this.agcPeak) {
      this.agcPeak = lerp(this.agcPeak, rawRms, 1 - Math.exp(-dt * 12));
    } else {
      this.agcPeak = Math.max(0.035, lerp(this.agcPeak, rawRms, 1 - Math.exp(-dt * 0.35)));
    }
    const kickBandRms = Math.sqrt(kickTotal2 / FFT_SIZE);
    const midBandRms = Math.sqrt(midTotal2 / FFT_SIZE);
    const hatBandRms = Math.sqrt(hatTotal2 / FFT_SIZE);
    this.kickAgc = updateAgc(this.kickAgc, kickBandRms, Math.max(0.028, this.agcPeak * 0.25));
    this.midAgc = updateAgc(this.midAgc, midBandRms, Math.max(0.024, this.agcPeak * 0.25));
    this.hatAgc = updateAgc(this.hatAgc, hatBandRms, Math.max(0.016, this.agcPeak * 0.18));

    const normRms = isPlaying ? clamp(rawRms / (this.agcPeak * 1.15), 0, 1) : 0;
    const normPeak = isPlaying ? clamp(peakVal / (this.agcPeak * 2.8), 0, 1) : 0;
    const halfAttack = clamp((newHalfRms - oldHalfRms * 1.18) / (this.agcPeak * 0.42 + 0.022), 0, 1);
    const qtrAttack = clamp((q3Rms - q2Rms * 1.22) / (this.agcPeak * 0.48 + 0.024), 0, 1);
    const timeAttack = isPlaying ? Math.max(halfAttack, qtrAttack * 0.85) : 0;

    // 2.9ms Micro-Slice Time-Domain Transient Detection (resolves 32nd-note hi-hat rolls, snare rolls & kicks over 808s!)
    // Steady noise / vibrato chords have uniform micro-slice RMS -> 0; percussive rolls jump sharply above recent trough!
    let kickMicroJump = 0;
    let midMicroJump = 0;
    let hatMicroJump = 0;
    if (isPlaying) {
      // Kick knock (58..170 Hz): newest ~17ms vs preceding ~20ms
      let kNewMax = 0, kNewSum = 0, kOldSum = 0;
      for (let s = 10; s <= 15; s++) {
        const v = this.sliceKick[s];
        if (v > kNewMax) kNewMax = v;
        kNewSum += v;
      }
      for (let s = 2; s <= 8; s++) kOldSum += this.sliceKick[s];
      const kNew = kNewMax * 0.45 + (kNewSum / 6) * 0.55;
      const kOld = kOldSum / 7;
      kickMicroJump = clamp((kNew - kOld * 1.34) / (this.kickAgc * 0.58 + 0.015), 0, 1.5);

      // Snare / Mid roll (170..3600 Hz): newest ~11.6ms vs preceding ~17ms (resolves 16th/32nd-note snare rolls!)
      let mNewMax = 0, mNewSum = 0, mOldSum = 0;
      for (let s = 12; s <= 15; s++) {
        const v = this.sliceMid[s];
        if (v > mNewMax) mNewMax = v;
        mNewSum += v;
      }
      for (let s = 6; s <= 11; s++) mOldSum += this.sliceMid[s];
      const mNew = mNewMax * 0.38 + (mNewSum / 4) * 0.62;
      const mOld = mOldSum / 6;
      midMicroJump = midBandRms > 0.014 ? clamp((mNew - mOld * 1.82) / (this.midAgc * 0.58 + 0.016), 0, 1.5) : 0;

      // Hi-Hat / Air roll (>5200 Hz): newest ~8.7ms vs preceding ~14.5ms (gated above faint background hiss)
      let hNewMax = 0, hNewSum = 0, hOldSum = 0;
      for (let s = 13; s <= 15; s++) {
        const v = this.sliceHat[s];
        if (v > hNewMax) hNewMax = v;
        hNewSum += v;
      }
      for (let s = 8; s <= 12; s++) hOldSum += this.sliceHat[s];
      const hNew = hNewMax * 0.40 + (hNewSum / 3) * 0.60;
      const hOld = hOldSum / 5;
      hatMicroJump = hatBandRms > 0.008 ? clamp((hNew - hOld * 1.72) / (this.hatAgc * 0.58 + 0.012), 0, 1.5) : 0;
    }

    // Stereo width via Side/Mid ratio + L/R decorrelation
    const denomCorr = Math.sqrt(sumL2 * sumR2) + 1e-9;
    const lrCorr = clamp(sumLR / denomCorr, -1, 1);
    const sideRatio = sumSide2 / (sumMid2 + sumSide2 + 1e-9);
    const rawStereoWidth = isPlaying
      ? clamp(sideRatio * 2.15 + (1 - Math.max(0, lrCorr)) * 0.52, 0, 1)
      : 0;
    const rawBalance = isPlaying ? clamp((rmsR - rmsL) / (rmsL + rmsR + 1e-6) * 1.6, -1, 1) : 0;

    // Crest factor (dry percussion has high crest ~4..10; reverbed wash lowers crest ~1.6..3.2)
    const crest = rawRms > 1e-5 ? peakVal / rawRms : 1.0;
    const smearFactor = isPlaying ? clamp(1 - (crest - 1.7) / 4.2, 0, 1) : 0;

    // --- 2. Frequency-domain linear magnitudes & stereo spectral decorrelation ---
    const binHz = this.sampleRate / FFT_SIZE;
    const reverbBandStart = Math.max(1, Math.floor(240 / binHz));
    const reverbBandEnd = Math.min(NUM_BINS - 1, Math.floor(5500 / binHz));
    const flatStart = Math.max(1, Math.floor(150 / binHz));
    const flatEnd = Math.min(NUM_BINS - 1, Math.floor(10500 / binHz));

    let lowSfSum = 0;
    let midSfSum = 0;
    let highSfSum = 0;
    let lowTotalBins = 0;
    let midTotalBins = 0;
    let highTotalBins = 0;
    let lowPwrSum = 0;
    let midPwrSum = 0;
    let highPwrSum = 0;

    let centroidNum = 0;
    let centroidDen = 0;
    let logPowerSum = 0;
    let powerSum = 0;
    let flatCount = 0;

    let subSum = 0, subN = 0;
    let bassSum = 0, bassN = 0;
    let lowMidSum = 0, lowMidN = 0;
    let midSum = 0, midN = 0;
    let highMidSum = 0, highMidN = 0;
    let airSum = 0, airN = 0;

    let tailAccum = 0;
    let tailWeight = 0;
    let lrSpectralDiffAccum = 0;
    let lrSpectralMagAccum = 0;

    const peakDecayCoeff = Math.exp(-dt * 1.65); // ~600ms reference peak decay
    const agcScale = 1 / Math.max(0.04, this.agcPeak * 1.4);
    // Independent per-band AGC scales prevent loud hi-hats/snares from ever ducking kicks (and vice versa!)
    const lowAgcScale = 1 / Math.max(0.035, this.kickAgc * 1.55);
    const midAgcScale = 1 / Math.max(0.030, this.midAgc * 1.55);
    const hatAgcScale = 1 / Math.max(0.016, this.hatAgc * 1.65);
    let maxValidBin = 1;

    for (let k = 1; k < NUM_BINS; k++) {
      const f = k * binHz;
      if (f > 16500) break;
      maxValidBin = k;

      // Convert dBFS to linear amplitude
      const dbL = Number.isFinite(this.freqDbL[k]) ? this.freqDbL[k] : -100;
      const dbR = Number.isFinite(this.freqDbR[k]) ? this.freqDbR[k] : -100;
      const linL = Math.pow(10, dbL * 0.05);
      const linR = Math.pow(10, dbR * 0.05);
      const m = 0.5 * (linL + linR);
      this.mag[k] = m;

      // Per-band AGC-scaled log-magnitude + dt-invariant 3-bin SuperFlux:
      // Each band tracks its own gain so booming 808s or screaming hi-hat rolls never cross-duck another band!
      const scaledMag = m * agcScale;
      const isKickBand = f >= 45 && f < 165;
      const isMidBand = f >= 165 && f < 4800;
      const isHiHatBand = f >= 4800 && f < 16000;
      const bandScaledMag = isKickBand ? (m * lowAgcScale) : isMidBand ? (m * midAgcScale) : isHiHatBand ? (m * hatAgcScale) : scaledMag;
      const logM = Math.log1p(bandScaledMag * (isHiHatBand ? 105 : 28));
      this.curLogMag[k] = logM;
      const kPrev = k > 1 ? k - 1 : 1;
      const kNext = k < NUM_BINS - 1 ? k + 1 : NUM_BINS - 1;
      const refMax = Math.max(this.refLogMag[kPrev], this.refLogMag[k], this.refLogMag[kNext]);
      const sfDiff = logM > refMax ? logM - refMax : 0;
      const diffRaw = logM - this.refLogMag[k];

      const pwr = m * m;
      if (isKickBand) {
        const sfW = bandScaledMag > 0.015 ? sfDiff * (0.25 + 0.75 * clamp(bandScaledMag * 4.5, 0, 1)) : 0;
        lowTotalBins++;
        lowSfSum += sfW;
        // Weight >58Hz punch higher than sustained 45Hz 808 sub drones inside FFT power!
        lowPwrSum += pwr * (f < 58 ? 0.35 : 1.0);
      } else if (isMidBand) {
        const sfW = bandScaledMag > 0.012 ? sfDiff * (0.25 + 0.75 * clamp(bandScaledMag * 5.0, 0, 1)) : 0;
        midTotalBins++;
        midSfSum += sfW;
        midPwrSum += pwr;
      } else if (isHiHatBand) {
        const sfW = bandScaledMag > 0.0020 ? sfDiff * (0.30 + 0.70 * clamp(bandScaledMag * 28.0, 0, 1)) : 0;
        highTotalBins++;
        highSfSum += sfW;
        highPwrSum += pwr;
      }

      // Spectral centroid (120Hz..12kHz)
      if (f >= 120 && f <= 12000) {
        centroidNum += f * m;
        centroidDen += m;
      }

      // Spectral flatness (Wiener entropy: geometric mean / arithmetic mean of power)
      if (k >= flatStart && k <= flatEnd) {
        const p = pwr + 1e-12;
        logPowerSum += Math.log(p);
        powerSum += p;
        flatCount++;
      }

      // Band energies
      const scaled = scaledMag * 3.8;
      if (f < 90) {
        subSum += scaled; subN++;
      } else if (f < 250) {
        bassSum += scaled; bassN++;
      } else if (f < 800) {
        lowMidSum += scaled; lowMidN++;
      } else if (f < 2500) {
        midSum += scaled; midN++;
      } else if (f < 6000) {
        highMidSum += scaled; highMidN++;
      } else if (f < 16000) {
        airSum += scaled; airN++;
      }

      // Reverb decay tail estimator (240 Hz .. 5500 Hz where hall/plate tails live)
      if (k >= reverbBandStart && k <= reverbBandEnd) {
        const prevPeak = this.peakEnv[k] * peakDecayCoeff;
        const currPeak = m > prevPeak ? m : prevPeak;
        this.peakEnv[k] = currPeak;

        if (currPeak > 0.0008) {
          // Ratio of sustained tail energy relative to recent local peak
          // Dry staccato sounds plummet quickly below prevPeak; reverb holds energy high
          const sustainRatio = clamp(m / (currPeak + 1e-7), 0, 1);
          const isDecaying = diffRaw <= 0.02;
          const targetDecay = isDecaying ? sustainRatio : this.binDecayMetric[k];
          this.binDecayMetric[k] = lerp(this.binDecayMetric[k], targetDecay, 1 - Math.exp(-dt * 4.0));
          tailAccum += this.binDecayMetric[k] * currPeak;
          tailWeight += currPeak;
        }

        // Mid-band L/R spectral magnitude divergence (hall diffusion spreads L & R comb peaks)
        lrSpectralDiffAccum += Math.abs(linL - linR);
        lrSpectralMagAccum += linL + linR;
      }
    }
    // Update time-constant spectral reference floor (~71ms rise, ~55ms fall — 100% frame-rate invariant!)
    const refRiseAlpha = 1 - Math.exp(-dt * 14.0);
    const refFallAlpha = 1 - Math.exp(-dt * 18.0);
    for (let k = 1; k <= maxValidBin; k++) {
      const c = this.curLogMag[k];
      const r = this.refLogMag[k];
      this.refLogMag[k] = lerp(r, c, c > r ? refRiseAlpha : refFallAlpha);
    }

    // --- 3. Frame-Rate-Invariant Dual-Envelope + SuperFlux Transient Detection ---
    // Fixed-denominator SuperFlux (identical across 60Hz, 120Hz, 144Hz & variable FPS!)
    const normLowFlux = lowTotalBins > 0 ? (lowSfSum / lowTotalBins) * 1.40 : 0;
    const normMidFlux = midTotalBins > 0 ? (midSfSum / (midTotalBins * 0.20)) : 0;
    const normHighFlux = highTotalBins > 0 ? (highSfSum / (highTotalBins * 0.14)) : 0;

    // Per-band RMS power using each band's OWN independent AGC (loud hats/snares NEVER duck kicks!)
    const lowAmp = lowTotalBins > 0 ? Math.sqrt(lowPwrSum / lowTotalBins) * lowAgcScale * 4.2 : 0;
    const midAmp = midTotalBins > 0 ? Math.sqrt(midPwrSum / midTotalBins) * midAgcScale * 12.5 : 0;
    const highAmp = highTotalBins > 0 ? Math.sqrt(highPwrSum / highTotalBins) * hatAgcScale * 34.0 : 0;

    const fastRiseAlpha = 1 - Math.exp(-dt * 85.0);
    const fastFallAlphaLow = 1 - Math.exp(-dt * 22.0);
    const fastFallAlphaMid = 1 - Math.exp(-dt * 32.0);
    const fastFallAlphaHigh = 1 - Math.exp(-dt * 42.0);
    const slowRiseAlpha = 1 - Math.exp(-dt * 4.8);
    const slowFallAlpha = 1 - Math.exp(-dt * 11.5);
    const computeBandJump = (amp: number, fastEnv: number, slowEnv: number, fastFall: number): [number, number, number] => {
      const nextFast = lerp(fastEnv, amp, amp > fastEnv ? fastRiseAlpha : fastFall);
      const nextSlow = lerp(slowEnv, amp, amp > slowEnv ? slowRiseAlpha : slowFallAlpha);
      if (!isPlaying) return [0, nextFast, nextSlow];
      const overshoot = Math.max(0, nextFast - nextSlow * 1.18) / (nextSlow * 0.68 + 0.15);
      return [clamp(overshoot * 1.12, 0, 1.5), nextFast, nextSlow];
    };

    let lowJump = 0, midJump = 0, highJump = 0;
    [lowJump, this.lowFastEnv, this.lowSlowEnv] = computeBandJump(lowAmp, this.lowFastEnv, this.lowSlowEnv, fastFallAlphaLow);
    [midJump, this.midFastEnv, this.midSlowEnv] = computeBandJump(midAmp, this.midFastEnv, this.midSlowEnv, fastFallAlphaMid);
    [highJump, this.highFastEnv, this.highSlowEnv] = computeBandJump(highAmp, this.highFastEnv, this.highSlowEnv, fastFallAlphaHigh);

    // Fuse FFT dual-envelope overshoot WITH 2.9ms time-domain micro-slice attacks!
    // During fast 32nd-note hi-hat rolls & 16th-note snare rolls, the 2.9ms micro-slice pulses sharply
    // on every hit while the 46ms FFT backs up slower resonant hits.
    const lowAttack = Math.max(lowJump, kickMicroJump * 1.05);
    const midAttack = Math.max(midJump * 0.85, midMicroJump * 1.12);
    const highAttack = Math.max(highJump * 0.78, hatMicroJump * 1.18);

    const lowScore = normLowFlux * (0.28 + 0.72 * Math.min(1, lowAttack)) + lowAttack * 0.56 + (this.lowFastEnv > this.lowSlowEnv * 1.14 ? timeAttack * 0.18 : 0);
    const midScore = normMidFlux * (0.28 + 0.72 * Math.min(1, midAttack)) + midAttack * 0.48 + (midAttack > 0.12 ? timeAttack * 0.20 : 0);
    const highScore = normHighFlux * (0.30 + 0.70 * Math.min(1, highAttack)) + highAttack * 0.60 + (highAttack > 0.12 ? timeAttack * 0.12 : 0);

    const statAlpha = 1 - Math.exp(-dt * 1.8);
    const computeTransient = (
      score: number,
      mean: number,
      variance: number,
      minFloor: number
    ): [number, number, number] => {
      // Tight Winsorized background stats so dense snare/hi-hat rolls never push threshold up & miss beats!
      const bgSample = Math.min(score, mean + 0.24);
      const nextMean = lerp(mean, bgSample, statAlpha);
      const delta = bgSample - nextMean;
      const nextVar = lerp(variance, delta * delta, statAlpha);
      const std = Math.sqrt(nextVar + 1e-6);
      const cappedStd = Math.min(std, 0.14);
      const threshold = nextMean * 0.76 + cappedStd * 0.62 + minFloor;
      const onset = isPlaying ? clamp((score - threshold) / (cappedStd * 1.10 + 0.28), 0, 1) : 0;
      return [onset, nextMean, nextVar];
    };

    let rawBassOnset = 0;
    let rawMidOnset = 0;
    let rawHighOnset = 0;
    [rawBassOnset, this.lowFluxMean, this.lowFluxVar] = computeTransient(lowScore, this.lowFluxMean, this.lowFluxVar, 0.14);
    [rawMidOnset, this.midFluxMean, this.midFluxVar] = computeTransient(midScore, this.midFluxMean, this.midFluxVar, 0.14);
    [rawHighOnset, this.highFluxMean, this.highFluxVar] = computeTransient(highScore, this.highFluxMean, this.highFluxVar, 0.13);

    // Main combined impulse prioritizes kicks & snares so hi-hat rolls sparkle independently via highImpulse
    // without drowning out or stealing structural kick/snare impulses!
    const corePeak = Math.max(rawBassOnset, rawMidOnset * 0.94, rawHighOnset * 0.52);
    const rawCombinedOnset = clamp(
      corePeak * 0.56 + rawBassOnset * 0.30 + rawMidOnset * 0.26 + rawHighOnset * 0.16,
      0,
      1
    );

    // --- 4. Overall Timbre Metrics ---
    const centroidHz = centroidDen > 1e-7 ? centroidNum / centroidDen : 600;
    const rawBrightness = isPlaying
      ? clamp((Math.log2(Math.max(150, centroidHz)) - Math.log2(220)) / (Math.log2(6200) - Math.log2(220)), 0, 1)
      : 0.3;

    let rawRoughness = 0.12;
    if (isPlaying && flatCount > 0 && powerSum > 1e-11) {
      const geoMean = Math.exp(logPowerSum / flatCount);
      const arithMean = powerSum / flatCount;
      const sfm = clamp(geoMean / (arithMean + 1e-12), 0, 1);
      // Map SFM non-linearly so tonal synths stay ~0.05..0.22 and fuzzy/noisy audio climbs to 0.65..1.0
      rawRoughness = clamp(Math.pow(sfm, 0.42) * 1.18, 0, 1);
    }

    const rawSub = clamp((subN > 0 ? subSum / subN : 0) * 1.1, 0, 1);
    const rawBass = clamp((bassN > 0 ? bassSum / bassN : 0) * 1.25, 0, 1);
    const rawLowMid = clamp((lowMidN > 0 ? lowMidSum / lowMidN : 0) * 1.6, 0, 1);
    const rawMid = clamp((midN > 0 ? midSum / midN : 0) * 2.2, 0, 1);
    const rawHighMid = clamp((highMidN > 0 ? highMidSum / highMidN : 0) * 3.1, 0, 1);
    const rawAir = clamp((airN > 0 ? airSum / airN : 0) * 4.5, 0, 1);

    const lowEnergy = rawSub + rawBass + rawLowMid;
    const totalBandEnergy = lowEnergy + rawMid + rawHighMid + rawAir + 1e-5;
    const rawWarmth = isPlaying ? clamp((lowEnergy / totalBandEnergy - 0.25) / 0.65, 0, 1) : 0.5;
    const rawHarmonicity = isPlaying ? clamp(1 - rawRoughness * 0.92, 0, 1) : 0.7;

    // --- 5. Acoustic Space / Reverb Estimator ---
    this.rmsHistory[this.rmsHistIdx] = normRms;
    this.rmsHistIdx = (this.rmsHistIdx + 1) % RMS_HISTORY_LEN;
    if (this.rmsHistCount < RMS_HISTORY_LEN) this.rmsHistCount++;

    let rawSustainFloor = 0;
    if (isPlaying && this.rmsHistCount >= 16) {
      const n = this.rmsHistCount;
      for (let i = 0; i < n; i++) this.rmsSorted[i] = this.rmsHistory[i];
      this.rmsSorted.subarray(0, n).sort();
      const pFloor = this.rmsSorted[Math.floor(n * 0.18)];
      const pPeak = this.rmsSorted[Math.floor(n * 0.85)];
      if (pPeak > 0.08) {
        rawSustainFloor = clamp((pFloor / pPeak - 0.12) / 0.72, 0, 1);
      }
    }

    const rawDecayTail = isPlaying && tailWeight > 1e-5
      ? clamp((tailAccum / tailWeight - 0.28) / 0.58, 0, 1)
      : 0;

    const spectralDiffusion = lrSpectralMagAccum > 1e-6
      ? clamp((lrSpectralDiffAccum / lrSpectralMagAccum) * 2.6, 0, 1)
      : 0;
    const reverbStereoCue = clamp(rawStereoWidth * 0.65 + spectralDiffusion * 0.35, 0, 1);

    const rawReverbSpace = isPlaying
      ? clamp(
          rawDecayTail * 0.34 +
          rawSustainFloor * 0.28 +
          reverbStereoCue * 0.28 +
          smearFactor * 0.14,
          0,
          1
        )
      : 0.14;

    // Track brief rests between staccato hits vs. truly stopped audio (>0.75s silence)
    if (isPlaying) {
      this.silenceTime = 0;
    } else {
      this.silenceTime = Math.min(10, this.silenceTime + dt);
    }
    const isStopped = this.silenceTime > 0.75;

    // --- 5b. True Perceptual Song Energy & Rhythmic Pace (Works even at equal mastering loudness!) ---
    // Combines 5 acoustic cues:
    //  1. Un-overcompressed loudness drive
    //  2. Upper-mid & high-frequency spectral presence (rolled-off lofi vs. bright energetic mix)
    //  3. True rhythmic event density (onsets/sec over a ~3.2s window)
    //  4. Broadband spectral flux punch (attack sharpness across low+mid+high)
    //  5. Spectral grit / harmonic activity
    const rawLoudness = isPlaying ? clamp(Math.log1p(rawRms * 12) / Math.log1p(5.5), 0, 1) : 0;
    const highPresence = clamp((rawHighMid + rawAir) / (totalBandEnergy * 0.55 + 0.18), 0, 1);
    const brightDrive = clamp(rawBrightness * 0.60 + highPresence * 0.40, 0, 1);
    const rawTransientDrive = isPlaying
      ? clamp((lowScore * 0.30 + midScore * 0.65 + highScore * 0.85) * 0.90, 0, 1)
      : 0;
    const actAlpha = rawTransientDrive > this.transientActivity
      ? 1 - Math.exp(-dt * 14)
      : 1 - Math.exp(-dt * 3.2);
    this.transientActivity = lerp(this.transientActivity, rawTransientDrive, actAlpha);
    const fluxActivity = this.transientActivity;

    // Track true onset rate in events/sec (lofi ~1.2-2.2 Hz, energetic drop ~5-10+ Hz)
    const rawOnsetTrigger = rawCombinedOnset > 0.24;
    const rawOnsetEdge = rawOnsetTrigger && !this.prevRawOnsetAbove ? 1.0 : 0.0;
    this.prevRawOnsetAbove = rawOnsetTrigger;
    if (!isStopped) {
      // Leaky rate estimator (~3.2s window): impulse of 1/tau on each event estimates Hz
      const rateDecay = Math.exp(-dt * 0.34);
      this.onsetRateHz = clamp(this.onsetRateHz * rateDecay + rawOnsetEdge * 0.34, 0, 12);
    } else {
      this.onsetRateHz *= Math.exp(-dt * 1.2);
    }
    const densityScore = clamp((this.onsetRateHz - 0.55) / 4.6, 0, 1);

    const onsetNow = rawCombinedOnset > 0.28;
    const onsetEdge = onsetNow && !this.prevOnsetAbove ? 1.0 : 0.0;
    this.prevOnsetAbove = onsetNow;

    if (!isStopped) {
      this.paceAccumulator = this.paceAccumulator * Math.exp(-dt * 0.55)
        + onsetEdge * 0.16
        + (isPlaying ? fluxActivity * dt * 0.44 + brightDrive * rawLoudness * dt * 0.32 : 0);
      this.paceAccumulator = clamp(this.paceAccumulator, 0, 1.4);
    } else {
      this.paceAccumulator *= Math.exp(-dt * 1.4);
    }

    // Muffled dark warm tracks (lofi/ambient) get damped gently when high-presence & density are both low
    const lofiDamp = clamp(0.42 + brightDrive * 0.52 + densityScore * 0.32, 0.42, 1.0);
    const rawPace = !isStopped
      ? clamp((this.paceAccumulator * 0.68 + densityScore * 0.38) * lofiDamp, 0.04, 1.0)
      : 0.05;

    const energyGate = clamp(0.48 + brightDrive * 0.45 + densityScore * 0.40 + fluxActivity * 0.22, 0.48, 1.18);
    const instantSongEnergy = isPlaying
      ? clamp(
          (rawLoudness * 0.26 +
           brightDrive * 0.28 +
           densityScore * 0.24 +
           fluxActivity * 0.15 +
           rawRoughness * 0.10) * energyGate,
          0.05,
          1.0
        )
      : 0.06;

    // Smooth song-level energy curve (~1.8s rise, ~2.8s fall); coast gently over brief staccato rests
    if (isPlaying) {
      const energyAlpha = instantSongEnergy > this.songEnergyEnv
        ? 1 - Math.exp(-dt * 1.25)
        : 1 - Math.exp(-dt * 0.55);
      this.songEnergyEnv = lerp(this.songEnergyEnv, instantSongEnergy, energyAlpha);
    } else if (isStopped) {
      this.songEnergyEnv = lerp(this.songEnergyEnv, 0.06, 1 - Math.exp(-dt * 0.9));
    } else {
      this.songEnergyEnv = lerp(this.songEnergyEnv, Math.max(0.06, densityScore * 0.45), 1 - Math.exp(-dt * 0.22));
    }

    // Dry staccato punch (high raw peak impact + low sustain bed + sharp crest) keeps minimal dry kicks punchy
    // while muffled lofi beats over warm chord beds stay calm and restrained!
    const dryPunch = isPlaying
      ? clamp((peakVal - 0.34) / 0.48, 0, 1) *
        clamp(1.0 - rawSustainFloor * 1.45, 0, 1) *
        clamp((crest - 2.35) / 2.0, 0, 1)
      : 0;

    // Scale visual impulses by perceptual song energy:
    //  - Calm lofi (quiet or loud-mastered, energy ~0.12-0.22) -> delicate gentle impulse (~0.30-0.42x)
    //  - Dry slamming kicks -> sharp transient punch (~0.65-0.85x)
    //  - Energetic drop (energy ~0.70-0.95) -> explosive full-scale impulse (~1.0-1.32x)!
    const impulseEnergyGain = clamp(
      0.18 + Math.pow(this.songEnergyEnv, 1.05) * 1.15 + dryPunch * 0.48,
      0.18,
      1.32
    );
    // Dedicated hi-hat sparkle gain so crisp hats shimmer delicately even on chill beats & pop brightly on drops!
    const hatEnergyGain = clamp(0.32 + Math.pow(this.songEnergyEnv, 0.92) * 0.94 + dryPunch * 0.25, 0.32, 1.32);
    const bassOnset = clamp(rawBassOnset * impulseEnergyGain, 0, 1);
    const midOnset = clamp(rawMidOnset * impulseEnergyGain, 0, 1);
    const highOnset = clamp(rawHighOnset * hatEnergyGain, 0, 1);
    const combinedOnset = clamp(rawCombinedOnset * impulseEnergyGain, 0, 1);

    // Fast-attack, crisp transient-focused release envelopes for impulses
    const envUpdate = (prev: number, target: number, releaseSpeed: number, attackSpeed = 80) =>
      target > prev ? lerp(prev, target, 1 - Math.exp(-dt * attackSpeed)) : prev * Math.exp(-dt * releaseSpeed);

    const f = this.features;
    f.bassImpulse = envUpdate(f.bassImpulse, bassOnset, 15.5, 95);
    f.midImpulse = envUpdate(f.midImpulse, midOnset, 26.0, 120);    // crisp 16th-note snare-roll articulation!
    f.highImpulse = envUpdate(f.highImpulse, highOnset, 45.0, 160); // staccato 32nd-note hi-hat roll articulation!
    f.impulse = envUpdate(f.impulse, combinedOnset, 15.0, 95);

    // --- 6. Smooth perceptual envelopes ---
    const fast = 1 - Math.exp(-dt * 16);
    const medium = 1 - Math.exp(-dt * 6.5);
    const paceRate = rawPace > f.pace ? 1 - Math.exp(-dt * 1.8) : 1 - Math.exp(-dt * 0.85);
    const reverbRate = rawReverbSpace > f.reverbSpace ? 1 - Math.exp(-dt * 2.6) : 1 - Math.exp(-dt * 1.35);

    f.isPlaying = isPlaying;
    f.rms = lerp(f.rms, normRms, fast);
    f.peak = lerp(f.peak, normPeak, fast);
    f.energy = this.songEnergyEnv;
    f.pace = lerp(f.pace, rawPace, paceRate);

    f.subBass = lerp(f.subBass, rawSub, fast);
    f.bass = lerp(f.bass, rawBass, fast);
    f.lowMid = lerp(f.lowMid, rawLowMid, fast);
    f.mid = lerp(f.mid, rawMid, fast);
    f.highMid = lerp(f.highMid, rawHighMid, fast);
    f.air = lerp(f.air, rawAir, fast);

    f.brightness = lerp(f.brightness, rawBrightness, medium);
    f.roughness = lerp(f.roughness, rawRoughness, medium);
    f.warmth = lerp(f.warmth, rawWarmth, medium);
    f.harmonicity = lerp(f.harmonicity, rawHarmonicity, medium);

    f.decayTail = lerp(f.decayTail, rawDecayTail, reverbRate);
    f.sustainFloor = lerp(f.sustainFloor, rawSustainFloor, reverbRate);
    f.stereoWidth = lerp(f.stereoWidth, rawStereoWidth, medium);
    f.stereoBalance = lerp(f.stereoBalance, rawBalance, medium);
    f.reverbSpace = lerp(f.reverbSpace, rawReverbSpace, reverbRate);

    // 32 log-spaced visual spectrum bands
    for (let b = 0; b < 32; b++) {
      const start = this.bandEdges[b];
      const end = Math.max(start + 1, this.bandEdges[b + 1]);
      let sum = 0;
      for (let k = start; k < end; k++) {
        sum += this.mag[k];
      }
      const avg = sum / (end - start);
      const freqBoost = 1 + (b / 31) * 2.6;
      const val = isPlaying ? clamp(Math.log1p(avg * agcScale * 24 * freqBoost) / 2.2, 0, 1) : 0;
      f.bands[b] = lerp(f.bands[b], val, fast);
    }

    return f;
  }
}
