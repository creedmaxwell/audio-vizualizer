#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <vector>

namespace asciiviz {

struct AudioFeatures {
  float rms = 0.0f;
  float peak = 0.0f;
  bool isPlaying = false;

  // True Musical Energy & Rhythmic Pace (calm lofi vs intense drops)
  float energy = 0.08f;
  float pace = 0.06f;

  // Musical Impulse (transients & groove)
  float impulse = 0.0f;
  float bassImpulse = 0.0f;
  float midImpulse = 0.0f;
  float highImpulse = 0.0f;

  // Frequency Bands (AGC normalized 0..1)
  float subBass = 0.0f;
  float bass = 0.0f;
  float lowMid = 0.0f;
  float mid = 0.0f;
  float highMid = 0.0f;
  float air = 0.0f;

  // Overall Timbre
  float brightness = 0.35f;   // 0..1 log spectral centroid
  float roughness = 0.15f;    // 0..1 Wiener spectral flatness
  float warmth = 0.50f;       // 0..1 low-frequency spectral weight
  float harmonicity = 0.70f;  // 0..1 inverse roughness / tonal clarity

  // Reverb & Acoustic Space
  float reverbSpace = 0.18f;  // 0..1 fused perceptual space/reverb estimate
  float decayTail = 0.15f;    // 0..1 per-bin spectral decay persistence
  float sustainFloor = 0.12f; // 0..1 running energy floor-to-peak wash
  float stereoWidth = 0.20f;  // 0..1 Mid/Side width + L/R decorrelation
  float stereoBalance = 0.0f; // -1..+1 L/R balance

  std::array<float, 32> bands{};
};

/**
 * Lock-free real-time stereo audio analyzer for VST3 (FL Studio) and C++ DSP testing.
 *
 * Audio thread: calls pushStereoSamples() — O(N) atomic ring-buffer copy, ZERO allocations,
 * ZERO mutexes, ZERO FFT work on the DAW audio thread.
 * UI thread (60Hz): calls analyzeLatest(dt) — pulls the latest 2048 stereo samples, runs
 * dual-channel radix-2 FFT, and extracts impulse, timbre, and reverb/space features matching
 * web/src/audio/AudioAnalyzer.ts.
 */
class AudioAnalyzer {
 public:
  static constexpr size_t kFftSize = 2048;
  static constexpr size_t kNumBins = kFftSize / 2;
  static constexpr size_t kRingSize = 8192; // power of 2
  static constexpr size_t kRingMask = kRingSize - 1;
  static constexpr size_t kRmsHistLen = 96;

  AudioAnalyzer() {
    prepare(44100.0);
  }

  void prepare(double newSampleRate) {
    sampleRate_ = newSampleRate > 8000.0 ? newSampleRate : 44100.0;
    constexpr double kTwoPi = 6.28318530717958647692;
    for (size_t i = 0; i < kFftSize; ++i) {
      window_[i] = static_cast<float>(0.5 * (1.0 - std::cos(kTwoPi * static_cast<double>(i) / static_cast<double>(kFftSize - 1))));
    }

    const double minFreq = 30.0;
    const double maxFreq = std::min(16000.0, sampleRate_ * 0.45);
    const double binHz = sampleRate_ / static_cast<double>(kFftSize);
    for (size_t i = 0; i <= 32; ++i) {
      const double f = minFreq * std::pow(maxFreq / minFreq, static_cast<double>(i) / 32.0);
      const int bin = static_cast<int>(std::lround(f / binHz));
      bandEdges_[i] = std::clamp(bin, 1, static_cast<int>(kNumBins - 1));
    }

    reset();
  }

  void reset() {
    ringL_.fill(0.0f);
    ringR_.fill(0.0f);
    writePos_.store(0, std::memory_order_relaxed);
    curLogMag_.fill(0.0f);
    refLogMag_.fill(0.0f);
    peakEnv_.fill(0.0f);
    binDecayMetric_.fill(0.0f);
    rmsHistory_.fill(0.0f);
    rmsHistIdx_ = 0;
    rmsHistCount_ = 0;
    agcPeak_ = 0.08f;
    kickAgc_ = 0.05f;
    midAgc_ = 0.04f;
    hatAgc_ = 0.022f;
    lowFastEnv_ = 0.0f;
    midFastEnv_ = 0.0f;
    highFastEnv_ = 0.0f;
    lowSlowEnv_ = 0.05f;
    midSlowEnv_ = 0.05f;
    highSlowEnv_ = 0.05f;
    lowFluxMean_ = 0.04f;
    lowFluxVar_ = 0.004f;
    midFluxMean_ = 0.04f;
    midFluxVar_ = 0.004f;
    highFluxMean_ = 0.04f;
    highFluxVar_ = 0.004f;
    paceAccumulator_ = 0.08f;
    transientActivity_ = 0.0f;
    onsetRateHz_ = 0.0f;
    prevOnsetAbove_ = false;
    prevRawOnsetAbove_ = false;
    songEnergyEnv_ = 0.12f;
    silenceTime_ = 0.0f;
    features_ = AudioFeatures{};
  }

  // Real-time audio-thread safe (lock-free, allocation-free)
  void pushStereoSamples(const float* left, const float* right, int numSamples) noexcept {
    if (numSamples <= 0 || left == nullptr) return;
    uint64_t pos = writePos_.load(std::memory_order_relaxed);
    for (int i = 0; i < numSamples; ++i) {
      const size_t idx = static_cast<size_t>(pos) & kRingMask;
      ringL_[idx] = left[i];
      ringR_[idx] = right != nullptr ? right[i] : left[i];
      ++pos;
    }
    writePos_.store(pos, std::memory_order_release);
  }

  // Called at ~60Hz from UI timer (or per-frame in tests)
  const AudioFeatures& analyzeLatest(float dtSeconds) {
    const float dt = std::clamp(dtSeconds, 0.004f, 0.08f);
    const uint64_t endPos = writePos_.load(std::memory_order_acquire);

    // Pull latest kFftSize stereo samples
    const uint64_t startPos = endPos >= kFftSize ? (endPos - kFftSize) : 0;
    for (size_t i = 0; i < kFftSize; ++i) {
      if (endPos < kFftSize && i < (kFftSize - endPos)) {
        timeL_[i] = 0.0f;
        timeR_[i] = 0.0f;
      } else {
        const size_t idx = static_cast<size_t>(startPos + i - (endPos < kFftSize ? (kFftSize - endPos) : 0)) & kRingMask;
        timeL_[i] = ringL_[idx];
        timeR_[i] = ringR_[idx];
      }
    }

    // 1. Time-domain stereo RMS, Peak, Crest, 3-Band Filter Bank (16 x 2.9ms micro-slices!), Mid/Side Width
    double sumL2 = 0.0, sumR2 = 0.0, sumLR = 0.0;
    double sumMid2 = 0.0, sumSide2 = 0.0;
    double oldHalfSum2 = 0.0, newHalfSum2 = 0.0, q2Sum2 = 0.0, q3Sum2 = 0.0;
    float peakVal = 0.0f;
    constexpr size_t kHalfIdx = kFftSize >> 1;
    constexpr size_t kQ3Start = kFftSize - 512;

    const float twoPiOverSr = static_cast<float>(6.28318530717958647692 / sampleRate_);
    const float cHpSub = std::exp(-twoPiOverSr * 58.0f);
    const float cLpKick = std::exp(-twoPiOverSr * 170.0f);
    const float cHpSnare = std::exp(-twoPiOverSr * 480.0f);
    const float cLpMid = std::exp(-twoPiOverSr * 3800.0f);
    const float cHpHat = std::exp(-twoPiOverSr * 5200.0f);
    const float x0 = 0.5f * (timeL_[0] + timeR_[0]);
    float lpKick = x0, lpSub = x0, lpSnareLow = x0, lpMid = x0;
    float hpHat1 = 0.0f, hpHat2 = 0.0f, prevX = x0, prevHp1 = 0.0f;
    double kickTotal2 = 0.0, midTotal2 = 0.0, hatTotal2 = 0.0;
    double sKick2 = 0.0, sMid2 = 0.0, sHat2 = 0.0;

    for (size_t i = 0; i < kFftSize; ++i) {
      const float l = timeL_[i];
      const float r = timeR_[i];
      const double l2 = static_cast<double>(l) * l;
      const double r2 = static_cast<double>(r) * r;
      const double e2 = l2 + r2;
      const float mid = 0.5f * (l + r);
      const float side = 0.5f * (l - r);
      sumL2 += l2;
      sumR2 += r2;
      sumLR += static_cast<double>(l) * r;
      sumMid2 += static_cast<double>(mid) * mid;
      sumSide2 += static_cast<double>(side) * side;
      if (i < kHalfIdx) {
        oldHalfSum2 += e2;
      } else {
        newHalfSum2 += e2;
        if (i < kQ3Start) q2Sum2 += e2;
        else q3Sum2 += e2;
      }
      peakVal = std::max(peakVal, std::max(std::abs(l), std::abs(r)));

      lpKick = lpKick * cLpKick + mid * (1.0f - cLpKick);
      lpSub = lpSub * cHpSub + lpKick * (1.0f - cHpSub);
      const float fKick = lpKick - lpSub;

      lpSnareLow = lpSnareLow * cHpSnare + mid * (1.0f - cHpSnare);
      lpMid = lpMid * cLpMid + mid * (1.0f - cLpMid);
      const float fMid = lpMid - lpSnareLow;

      hpHat1 = cHpHat * (hpHat1 + mid - prevX);
      hpHat2 = cHpHat * (hpHat2 + hpHat1 - prevHp1);
      prevX = mid;
      prevHp1 = hpHat1;
      const float fHat = hpHat2;

      const double fk2 = static_cast<double>(fKick) * fKick;
      const double fm2 = static_cast<double>(fMid) * fMid;
      const double fh2 = static_cast<double>(fHat) * fHat;
      kickTotal2 += fk2;
      midTotal2 += fm2;
      hatTotal2 += fh2;
      sKick2 += fk2;
      sMid2 += fm2;
      sHat2 += fh2;

      if ((i & 127u) == 127u) {
        const size_t sl = i >> 7;
        sliceKick_[sl] = static_cast<float>(std::sqrt(sKick2 / 128.0));
        sliceMid_[sl] = static_cast<float>(std::sqrt(sMid2 / 128.0));
        sliceHat_[sl] = static_cast<float>(std::sqrt(sHat2 / 128.0));
        sKick2 = 0.0;
        sMid2 = 0.0;
        sHat2 = 0.0;
      }

      fftReL_[i] = l * window_[i];
      fftImL_[i] = 0.0f;
      fftReR_[i] = r * window_[i];
      fftImR_[i] = 0.0f;
    }

    const float rmsL = static_cast<float>(std::sqrt(sumL2 / kFftSize));
    const float rmsR = static_cast<float>(std::sqrt(sumR2 / kFftSize));
    const float rawRms = static_cast<float>(std::sqrt((sumL2 + sumR2) / (2.0 * kFftSize)));
    const float oldHalfRms = static_cast<float>(std::sqrt(oldHalfSum2 / (2.0 * kHalfIdx)));
    const float newHalfRms = static_cast<float>(std::sqrt(newHalfSum2 / (2.0 * kHalfIdx)));
    const float q2Rms = static_cast<float>(std::sqrt(q2Sum2 / (2.0 * 512.0)));
    const float q3Rms = static_cast<float>(std::sqrt(q3Sum2 / (2.0 * 512.0)));
    const bool isPlaying = rawRms > 0.0018f;

    auto updateAgc = [&](float prev, float val, float floorVal) -> float {
      return val > prev
          ? lerp(prev, val, 1.0f - std::exp(-dt * 12.0f))
          : std::max(floorVal, lerp(prev, val, 1.0f - std::exp(-dt * 0.45f)));
    };

    if (rawRms > agcPeak_) {
      agcPeak_ = lerp(agcPeak_, rawRms, 1.0f - std::exp(-dt * 12.0f));
    } else {
      agcPeak_ = std::max(0.035f, lerp(agcPeak_, rawRms, 1.0f - std::exp(-dt * 0.35f)));
    }
    const float kickBandRms = static_cast<float>(std::sqrt(kickTotal2 / kFftSize));
    const float midBandRms = static_cast<float>(std::sqrt(midTotal2 / kFftSize));
    const float hatBandRms = static_cast<float>(std::sqrt(hatTotal2 / kFftSize));
    kickAgc_ = updateAgc(kickAgc_, kickBandRms, std::max(0.028f, agcPeak_ * 0.25f));
    midAgc_ = updateAgc(midAgc_, midBandRms, std::max(0.024f, agcPeak_ * 0.25f));
    hatAgc_ = updateAgc(hatAgc_, hatBandRms, std::max(0.016f, agcPeak_ * 0.18f));

    const float normRms = isPlaying ? std::clamp(rawRms / (agcPeak_ * 1.15f), 0.0f, 1.0f) : 0.0f;
    const float normPeak = isPlaying ? std::clamp(peakVal / (agcPeak_ * 2.8f), 0.0f, 1.0f) : 0.0f;
    const float halfAttack = std::clamp((newHalfRms - oldHalfRms * 1.18f) / (agcPeak_ * 0.42f + 0.022f), 0.0f, 1.0f);
    const float qtrAttack = std::clamp((q3Rms - q2Rms * 1.22f) / (agcPeak_ * 0.48f + 0.024f), 0.0f, 1.0f);
    const float timeAttack = isPlaying ? std::max(halfAttack, qtrAttack * 0.85f) : 0.0f;

    float kickMicroJump = 0.0f, midMicroJump = 0.0f, hatMicroJump = 0.0f;
    if (isPlaying) {
      float kNewMax = 0.0f, kNewSum = 0.0f, kOldSum = 0.0f;
      for (size_t s = 10; s <= 15; ++s) {
        const float v = sliceKick_[s];
        if (v > kNewMax) kNewMax = v;
        kNewSum += v;
      }
      for (size_t s = 2; s <= 8; ++s) kOldSum += sliceKick_[s];
      const float kNew = kNewMax * 0.45f + (kNewSum / 6.0f) * 0.55f;
      const float kOld = kOldSum / 7.0f;
      kickMicroJump = std::clamp((kNew - kOld * 1.34f) / (kickAgc_ * 0.58f + 0.015f), 0.0f, 1.5f);

      float mNewMax = 0.0f, mNewSum = 0.0f, mOldSum = 0.0f;
      for (size_t s = 12; s <= 15; ++s) {
        const float v = sliceMid_[s];
        if (v > mNewMax) mNewMax = v;
        mNewSum += v;
      }
      for (size_t s = 6; s <= 11; ++s) mOldSum += sliceMid_[s];
      const float mNew = mNewMax * 0.38f + (mNewSum / 4.0f) * 0.62f;
      const float mOld = mOldSum / 6.0f;
      midMicroJump = midBandRms > 0.014f ? std::clamp((mNew - mOld * 1.82f) / (midAgc_ * 0.58f + 0.016f), 0.0f, 1.5f) : 0.0f;

      float hNewMax = 0.0f, hNewSum = 0.0f, hOldSum = 0.0f;
      for (size_t s = 13; s <= 15; ++s) {
        const float v = sliceHat_[s];
        if (v > hNewMax) hNewMax = v;
        hNewSum += v;
      }
      for (size_t s = 8; s <= 12; ++s) hOldSum += sliceHat_[s];
      const float hNew = hNewMax * 0.40f + (hNewSum / 3.0f) * 0.60f;
      const float hOld = hOldSum / 5.0f;
      hatMicroJump = hatBandRms > 0.008f ? std::clamp((hNew - hOld * 1.72f) / (hatAgc_ * 0.58f + 0.012f), 0.0f, 1.5f) : 0.0f;
    }

    const double denomCorr = std::sqrt(sumL2 * sumR2) + 1e-9;
    const float lrCorr = std::clamp(static_cast<float>(sumLR / denomCorr), -1.0f, 1.0f);
    const float sideRatio = static_cast<float>(sumSide2 / (sumMid2 + sumSide2 + 1e-9));
    const float rawStereoWidth = isPlaying
        ? std::clamp(sideRatio * 2.15f + (1.0f - std::max(0.0f, lrCorr)) * 0.52f, 0.0f, 1.0f)
        : 0.0f;
    const float rawBalance = isPlaying
        ? std::clamp(((rmsR - rmsL) / (rmsL + rmsR + 1e-6f)) * 1.6f, -1.0f, 1.0f)
        : 0.0f;

    const float crest = rawRms > 1e-5f ? (peakVal / rawRms) : 1.0f;
    const float smearFactor = isPlaying ? std::clamp(1.0f - (crest - 1.7f) / 4.2f, 0.0f, 1.0f) : 0.0f;

    // 2. Dual-channel radix-2 FFT
    runFft(fftReL_, fftImL_);
    runFft(fftReR_, fftImR_);

    const float invFftNorm = 2.0f / static_cast<float>(kFftSize);
    const float binHz = static_cast<float>(sampleRate_ / static_cast<double>(kFftSize));
    const size_t reverbBandStart = std::max<size_t>(1, static_cast<size_t>(240.0f / binHz));
    const size_t reverbBandEnd = std::min<size_t>(kNumBins - 1, static_cast<size_t>(5500.0f / binHz));
    const size_t flatStart = std::max<size_t>(1, static_cast<size_t>(150.0f / binHz));
    const size_t flatEnd = std::min<size_t>(kNumBins - 1, static_cast<size_t>(10500.0f / binHz));

    float lowSfSum = 0.0f, midSfSum = 0.0f, highSfSum = 0.0f;
    int lowTotalBins = 0, midTotalBins = 0, highTotalBins = 0;
    double lowPwrSum = 0.0, midPwrSum = 0.0, highPwrSum = 0.0;

    double centroidNum = 0.0, centroidDen = 0.0;
    double logPowerSum = 0.0, powerSum = 0.0;
    int flatCount = 0;

    float subSum = 0.0f, bassSum = 0.0f, lowMidSum = 0.0f, midSum = 0.0f, highMidSum = 0.0f, airSum = 0.0f;
    int subN = 0, bassN = 0, lowMidN = 0, midN = 0, highMidN = 0, airN = 0;

    float tailAccum = 0.0f, tailWeight = 0.0f;
    float lrSpectralDiffAccum = 0.0f, lrSpectralMagAccum = 0.0f;

    const float peakDecayCoeff = std::exp(-dt * 1.65f);
    const float agcScale = 1.0f / std::max(0.04f, agcPeak_ * 1.4f);
    const float lowAgcScale = 1.0f / std::max(0.035f, kickAgc_ * 1.55f);
    const float midAgcScale = 1.0f / std::max(0.030f, midAgc_ * 1.55f);
    const float hatAgcScale = 1.0f / std::max(0.016f, hatAgc_ * 1.65f);
    size_t maxValidBin = 1;

    for (size_t k = 1; k < kNumBins; ++k) {
      const float f = static_cast<float>(k) * binHz;
      if (f > 16500.0f) break;
      maxValidBin = k;

      const float linL = std::hypot(fftReL_[k], fftImL_[k]) * invFftNorm;
      const float linR = std::hypot(fftReR_[k], fftImR_[k]) * invFftNorm;
      const float m = 0.5f * (linL + linR);
      mag_[k] = m;

      const float scaledMag = m * agcScale;
      const bool isKickBand = f >= 45.0f && f < 165.0f;
      const bool isMidBand = f >= 165.0f && f < 4800.0f;
      const bool isHiHatBand = f >= 4800.0f && f < 16000.0f;
      const float bandScaledMag = isKickBand ? (m * lowAgcScale) : isMidBand ? (m * midAgcScale) : isHiHatBand ? (m * hatAgcScale) : scaledMag;
      const float logM = std::log1p(bandScaledMag * (isHiHatBand ? 105.0f : 28.0f));
      curLogMag_[k] = logM;
      const size_t kPrev = k > 1 ? k - 1 : 1;
      const size_t kNext = k < kNumBins - 1 ? k + 1 : kNumBins - 1;
      const float refMax = std::max(refLogMag_[kPrev], std::max(refLogMag_[k], refLogMag_[kNext]));
      const float sfDiff = logM > refMax ? (logM - refMax) : 0.0f;
      const float diffRaw = logM - refLogMag_[k];

      const double pwr = static_cast<double>(m) * m;
      if (isKickBand) {
        const float sfW = bandScaledMag > 0.015f
            ? sfDiff * (0.25f + 0.75f * std::clamp(bandScaledMag * 4.5f, 0.0f, 1.0f))
            : 0.0f;
        ++lowTotalBins;
        lowSfSum += sfW;
        lowPwrSum += pwr * (f < 58.0f ? 0.35 : 1.0);
      } else if (isMidBand) {
        const float sfW = bandScaledMag > 0.012f
            ? sfDiff * (0.25f + 0.75f * std::clamp(bandScaledMag * 5.0f, 0.0f, 1.0f))
            : 0.0f;
        ++midTotalBins;
        midSfSum += sfW;
        midPwrSum += pwr;
      } else if (isHiHatBand) {
        const float sfW = bandScaledMag > 0.0020f
            ? sfDiff * (0.30f + 0.70f * std::clamp(bandScaledMag * 28.0f, 0.0f, 1.0f))
            : 0.0f;
        ++highTotalBins;
        highSfSum += sfW;
        highPwrSum += pwr;
      }

      if (f >= 120.0f && f <= 12000.0f) {
        centroidNum += static_cast<double>(f) * m;
        centroidDen += m;
      }

      if (k >= flatStart && k <= flatEnd) {
        const double p = pwr + 1e-12;
        logPowerSum += std::log(p);
        powerSum += p;
        ++flatCount;
      }

      const float scaled = scaledMag * 3.8f;
      if (f < 90.0f) {
        subSum += scaled; ++subN;
      } else if (f < 250.0f) {
        bassSum += scaled; ++bassN;
      } else if (f < 800.0f) {
        lowMidSum += scaled; ++lowMidN;
      } else if (f < 2500.0f) {
        midSum += scaled; ++midN;
      } else if (f < 6000.0f) {
        highMidSum += scaled; ++highMidN;
      } else if (f < 16000.0f) {
        airSum += scaled; ++airN;
      }

      if (k >= reverbBandStart && k <= reverbBandEnd) {
        const float prevPeak = peakEnv_[k] * peakDecayCoeff;
        const float currPeak = std::max(m, prevPeak);
        peakEnv_[k] = currPeak;

        if (currPeak > 0.0008f) {
          const float sustainRatio = std::clamp(m / (currPeak + 1e-7f), 0.0f, 1.0f);
          const bool isDecaying = diffRaw <= 0.02f;
          const float targetDecay = isDecaying ? sustainRatio : binDecayMetric_[k];
          binDecayMetric_[k] = lerp(binDecayMetric_[k], targetDecay, 1.0f - std::exp(-dt * 4.0f));
          tailAccum += binDecayMetric_[k] * currPeak;
          tailWeight += currPeak;
        }

        lrSpectralDiffAccum += std::abs(linL - linR);
        lrSpectralMagAccum += linL + linR;
      }
    }
    const float refRiseAlpha = 1.0f - std::exp(-dt * 14.0f);
    const float refFallAlpha = 1.0f - std::exp(-dt * 18.0f);
    for (size_t k = 1; k <= maxValidBin; ++k) {
      const float c = curLogMag_[k];
      const float r = refLogMag_[k];
      refLogMag_[k] = lerp(r, c, c > r ? refRiseAlpha : refFallAlpha);
    }

    // 3. Frame-Rate-Invariant Dual-Envelope + SuperFlux Transient Detection
    const float normLowFlux = lowTotalBins > 0 ? (lowSfSum / static_cast<float>(lowTotalBins)) * 1.40f : 0.0f;
    const float normMidFlux = midTotalBins > 0 ? (midSfSum / (static_cast<float>(midTotalBins) * 0.20f)) : 0.0f;
    const float normHighFlux = highTotalBins > 0 ? (highSfSum / (static_cast<float>(highTotalBins) * 0.14f)) : 0.0f;

    const float lowAmp = lowTotalBins > 0 ? static_cast<float>(std::sqrt(lowPwrSum / lowTotalBins)) * lowAgcScale * 4.2f : 0.0f;
    const float midAmp = midTotalBins > 0 ? static_cast<float>(std::sqrt(midPwrSum / midTotalBins)) * midAgcScale * 12.5f : 0.0f;
    const float highAmp = highTotalBins > 0 ? static_cast<float>(std::sqrt(highPwrSum / highTotalBins)) * hatAgcScale * 34.0f : 0.0f;

    const float fastRiseAlpha = 1.0f - std::exp(-dt * 85.0f);
    const float fastFallAlphaLow = 1.0f - std::exp(-dt * 22.0f);
    const float fastFallAlphaMid = 1.0f - std::exp(-dt * 32.0f);
    const float fastFallAlphaHigh = 1.0f - std::exp(-dt * 42.0f);
    const float slowRiseAlpha = 1.0f - std::exp(-dt * 4.8f);
    const float slowFallAlpha = 1.0f - std::exp(-dt * 11.5f);
    auto computeBandJump = [&](float amp, float& fastEnv, float& slowEnv, float fastFall) -> float {
      fastEnv = lerp(fastEnv, amp, amp > fastEnv ? fastRiseAlpha : fastFall);
      slowEnv = lerp(slowEnv, amp, amp > slowEnv ? slowRiseAlpha : slowFallAlpha);
      if (!isPlaying) return 0.0f;
      const float overshoot = std::max(0.0f, fastEnv - slowEnv * 1.18f) / (slowEnv * 0.68f + 0.15f);
      return std::clamp(overshoot * 1.12f, 0.0f, 1.5f);
    };

    const float lowJump = computeBandJump(lowAmp, lowFastEnv_, lowSlowEnv_, fastFallAlphaLow);
    const float midJump = computeBandJump(midAmp, midFastEnv_, midSlowEnv_, fastFallAlphaMid);
    const float highJump = computeBandJump(highAmp, highFastEnv_, highSlowEnv_, fastFallAlphaHigh);

    const float lowAttack = std::max(lowJump, kickMicroJump * 1.05f);
    const float midAttack = std::max(midJump * 0.85f, midMicroJump * 1.12f);
    const float highAttack = std::max(highJump * 0.78f, hatMicroJump * 1.18f);

    const float lowScore = normLowFlux * (0.28f + 0.72f * std::min(1.0f, lowAttack)) + lowAttack * 0.56f + (lowFastEnv_ > lowSlowEnv_ * 1.14f ? timeAttack * 0.18f : 0.0f);
    const float midScore = normMidFlux * (0.28f + 0.72f * std::min(1.0f, midAttack)) + midAttack * 0.48f + (midAttack > 0.12f ? timeAttack * 0.20f : 0.0f);
    const float highScore = normHighFlux * (0.30f + 0.70f * std::min(1.0f, highAttack)) + highAttack * 0.60f + (highAttack > 0.12f ? timeAttack * 0.12f : 0.0f);

    const float statAlpha = 1.0f - std::exp(-dt * 1.8f);
    auto computeTransient = [&](float score, float& mean, float& var, float minFloor) -> float {
      const float bgSample = std::min(score, mean + 0.24f);
      mean = lerp(mean, bgSample, statAlpha);
      const float delta = bgSample - mean;
      var = lerp(var, delta * delta, statAlpha);
      const float stdDev = std::sqrt(var + 1e-6f);
      const float cappedStd = std::min(stdDev, 0.14f);
      const float threshold = mean * 0.76f + cappedStd * 0.62f + minFloor;
      return isPlaying ? std::clamp((score - threshold) / (cappedStd * 1.10f + 0.28f), 0.0f, 1.0f) : 0.0f;
    };

    const float rawBassOnset = computeTransient(lowScore, lowFluxMean_, lowFluxVar_, 0.14f);
    const float rawMidOnset = computeTransient(midScore, midFluxMean_, midFluxVar_, 0.14f);
    const float rawHighOnset = computeTransient(highScore, highFluxMean_, highFluxVar_, 0.13f);

    const float corePeak = std::max(rawBassOnset, std::max(rawMidOnset * 0.94f, rawHighOnset * 0.52f));
    const float rawCombinedOnset = std::clamp(
        corePeak * 0.56f + rawBassOnset * 0.30f + rawMidOnset * 0.26f + rawHighOnset * 0.16f,
        0.0f, 1.0f);

    // 4. Overall Timbre Metrics
    const float centroidHz = centroidDen > 1e-7 ? static_cast<float>(centroidNum / centroidDen) : 600.0f;
    const float rawBrightness = isPlaying
        ? std::clamp((std::log2(std::max(150.0f, centroidHz)) - std::log2(220.0f)) /
                     (std::log2(6200.0f) - std::log2(220.0f)), 0.0f, 1.0f)
        : 0.30f;

    float rawRoughness = 0.12f;
    if (isPlaying && flatCount > 0 && powerSum > 1e-11) {
      const double geoMean = std::exp(logPowerSum / static_cast<double>(flatCount));
      const double arithMean = powerSum / static_cast<double>(flatCount);
      const float sfm = std::clamp(static_cast<float>(geoMean / (arithMean + 1e-12)), 0.0f, 1.0f);
      rawRoughness = std::clamp(std::pow(sfm, 0.42f) * 1.18f, 0.0f, 1.0f);
    }

    const float rawSub = std::clamp((subN > 0 ? subSum / subN : 0.0f) * 1.1f, 0.0f, 1.0f);
    const float rawBass = std::clamp((bassN > 0 ? bassSum / bassN : 0.0f) * 1.25f, 0.0f, 1.0f);
    const float rawLowMid = std::clamp((lowMidN > 0 ? lowMidSum / lowMidN : 0.0f) * 1.6f, 0.0f, 1.0f);
    const float rawMid = std::clamp((midN > 0 ? midSum / midN : 0.0f) * 2.2f, 0.0f, 1.0f);
    const float rawHighMid = std::clamp((highMidN > 0 ? highMidSum / highMidN : 0.0f) * 3.1f, 0.0f, 1.0f);
    const float rawAir = std::clamp((airN > 0 ? airSum / airN : 0.0f) * 4.5f, 0.0f, 1.0f);

    const float lowEnergy = rawSub + rawBass + rawLowMid;
    const float totalBandEnergy = lowEnergy + rawMid + rawHighMid + rawAir + 1e-5f;
    const float rawWarmth = isPlaying ? std::clamp((lowEnergy / totalBandEnergy - 0.25f) / 0.65f, 0.0f, 1.0f) : 0.50f;
    const float rawHarmonicity = isPlaying ? std::clamp(1.0f - rawRoughness * 0.92f, 0.0f, 1.0f) : 0.70f;

    // 5. Acoustic Space / Reverb Estimator
    rmsHistory_[rmsHistIdx_] = normRms;
    rmsHistIdx_ = (rmsHistIdx_ + 1) % kRmsHistLen;
    if (rmsHistCount_ < kRmsHistLen) ++rmsHistCount_;

    float rawSustainFloor = 0.0f;
    if (isPlaying && rmsHistCount_ >= 16) {
      for (size_t i = 0; i < rmsHistCount_; ++i) rmsSorted_[i] = rmsHistory_[i];
      std::sort(rmsSorted_.begin(), rmsSorted_.begin() + static_cast<std::ptrdiff_t>(rmsHistCount_));
      const float pFloor = rmsSorted_[static_cast<size_t>(rmsHistCount_ * 0.18f)];
      const float pPeak = rmsSorted_[static_cast<size_t>(rmsHistCount_ * 0.85f)];
      if (pPeak > 0.08f) {
        rawSustainFloor = std::clamp((pFloor / pPeak - 0.12f) / 0.72f, 0.0f, 1.0f);
      }
    }

    const float rawDecayTail = (isPlaying && tailWeight > 1e-5f)
        ? std::clamp((tailAccum / tailWeight - 0.28f) / 0.58f, 0.0f, 1.0f)
        : 0.0f;

    const float spectralDiffusion = lrSpectralMagAccum > 1e-6f
        ? std::clamp((lrSpectralDiffAccum / lrSpectralMagAccum) * 2.6f, 0.0f, 1.0f)
        : 0.0f;
    const float reverbStereoCue = std::clamp(rawStereoWidth * 0.65f + spectralDiffusion * 0.35f, 0.0f, 1.0f);

    const float rawReverbSpace = isPlaying
        ? std::clamp(rawDecayTail * 0.34f + rawSustainFloor * 0.28f + reverbStereoCue * 0.28f + smearFactor * 0.14f, 0.0f, 1.0f)
        : 0.14f;

    // Track brief rests between staccato hits vs. truly stopped audio (>0.75s silence)
    if (isPlaying) {
      silenceTime_ = 0.0f;
    } else {
      silenceTime_ = std::min(10.0f, silenceTime_ + dt);
    }
    const bool isStopped = silenceTime_ > 0.75f;

    // 5b. True Perceptual Song Energy & Rhythmic Pace (Works even at equal mastering loudness!)
    const float rawLoudness = isPlaying ? std::clamp(std::log1p(rawRms * 12.0f) / std::log1p(5.5f), 0.0f, 1.0f) : 0.0f;
    const float highPresence = std::clamp((rawHighMid + rawAir) / (totalBandEnergy * 0.55f + 0.18f), 0.0f, 1.0f);
    const float brightDrive = std::clamp(rawBrightness * 0.60f + highPresence * 0.40f, 0.0f, 1.0f);
    const float rawTransientDrive = isPlaying
        ? std::clamp((lowScore * 0.30f + midScore * 0.65f + highScore * 0.85f) * 0.90f, 0.0f, 1.0f)
        : 0.0f;
    const float actAlpha = rawTransientDrive > transientActivity_
        ? (1.0f - std::exp(-dt * 14.0f))
        : (1.0f - std::exp(-dt * 3.2f));
    transientActivity_ = lerp(transientActivity_, rawTransientDrive, actAlpha);
    const float fluxActivity = transientActivity_;

    const bool rawOnsetTrigger = rawCombinedOnset > 0.24f;
    const float rawOnsetEdge = (rawOnsetTrigger && !prevRawOnsetAbove_) ? 1.0f : 0.0f;
    prevRawOnsetAbove_ = rawOnsetTrigger;
    if (!isStopped) {
      onsetRateHz_ = std::clamp(onsetRateHz_ * std::exp(-dt * 0.34f) + rawOnsetEdge * 0.34f, 0.0f, 12.0f);
    } else {
      onsetRateHz_ *= std::exp(-dt * 1.2f);
    }
    const float densityScore = std::clamp((onsetRateHz_ - 0.55f) / 4.6f, 0.0f, 1.0f);

    const bool onsetNow = rawCombinedOnset > 0.28f;
    const float onsetEdge = (onsetNow && !prevOnsetAbove_) ? 1.0f : 0.0f;
    prevOnsetAbove_ = onsetNow;

    if (!isStopped) {
      paceAccumulator_ = paceAccumulator_ * std::exp(-dt * 0.55f)
          + onsetEdge * 0.16f
          + (isPlaying ? (fluxActivity * dt * 0.44f + brightDrive * rawLoudness * dt * 0.32f) : 0.0f);
      paceAccumulator_ = std::clamp(paceAccumulator_, 0.0f, 1.4f);
    } else {
      paceAccumulator_ *= std::exp(-dt * 1.4f);
    }

    const float lofiDamp = std::clamp(0.42f + brightDrive * 0.52f + densityScore * 0.32f, 0.42f, 1.0f);
    const float rawPace = !isStopped ? std::clamp((paceAccumulator_ * 0.68f + densityScore * 0.38f) * lofiDamp, 0.04f, 1.0f) : 0.05f;

    const float energyGate = std::clamp(0.48f + brightDrive * 0.45f + densityScore * 0.40f + fluxActivity * 0.22f, 0.48f, 1.18f);
    const float instantSongEnergy = isPlaying
        ? std::clamp(
              (rawLoudness * 0.26f +
               brightDrive * 0.28f +
               densityScore * 0.24f +
               fluxActivity * 0.15f +
               rawRoughness * 0.10f) * energyGate,
              0.05f, 1.0f)
        : 0.06f;

    if (isPlaying) {
      const float energyAlpha = instantSongEnergy > songEnergyEnv_
          ? (1.0f - std::exp(-dt * 1.25f))
          : (1.0f - std::exp(-dt * 0.55f));
      songEnergyEnv_ = lerp(songEnergyEnv_, instantSongEnergy, energyAlpha);
    } else if (isStopped) {
      songEnergyEnv_ = lerp(songEnergyEnv_, 0.06f, 1.0f - std::exp(-dt * 0.9f));
    } else {
      songEnergyEnv_ = lerp(songEnergyEnv_, std::max(0.06f, densityScore * 0.45f), 1.0f - std::exp(-dt * 0.22f));
    }

    // Dry staccato punch keeps minimal dry kicks crisp while muffled lofi beats stay calm & restrained!
    const float dryPunch = isPlaying
        ? std::clamp((peakVal - 0.34f) / 0.48f, 0.0f, 1.0f) *
          std::clamp(1.0f - rawSustainFloor * 1.45f, 0.0f, 1.0f) *
          std::clamp((crest - 2.35f) / 2.0f, 0.0f, 1.0f)
        : 0.0f;

    // Scale visual impulses by perceptual song energy (gentle on calm lofi, explosive on energetic tracks!)
    const float impulseEnergyGain = std::clamp(
        0.18f + std::pow(songEnergyEnv_, 1.05f) * 1.15f + dryPunch * 0.48f,
        0.18f, 1.32f);
    const float hatEnergyGain = std::clamp(
        0.32f + std::pow(songEnergyEnv_, 0.92f) * 0.94f + dryPunch * 0.25f,
        0.32f, 1.32f);
    const float bassOnset = std::clamp(rawBassOnset * impulseEnergyGain, 0.0f, 1.0f);
    const float midOnset = std::clamp(rawMidOnset * impulseEnergyGain, 0.0f, 1.0f);
    const float highOnset = std::clamp(rawHighOnset * hatEnergyGain, 0.0f, 1.0f);
    const float combinedOnset = std::clamp(rawCombinedOnset * impulseEnergyGain, 0.0f, 1.0f);

    auto envUpdate = [&](float prev, float target, float releaseSpeed, float attackSpeed = 80.0f) {
      return target > prev ? lerp(prev, target, 1.0f - std::exp(-dt * attackSpeed)) : prev * std::exp(-dt * releaseSpeed);
    };

    features_.bassImpulse = envUpdate(features_.bassImpulse, bassOnset, 15.5f, 95.0f);
    features_.midImpulse = envUpdate(features_.midImpulse, midOnset, 26.0f, 120.0f);
    features_.highImpulse = envUpdate(features_.highImpulse, highOnset, 45.0f, 160.0f);
    features_.impulse = envUpdate(features_.impulse, combinedOnset, 15.0f, 95.0f);

    // 6. Perceptual Smoothing
    const float fast = 1.0f - std::exp(-dt * 16.0f);
    const float medium = 1.0f - std::exp(-dt * 6.5f);
    const float paceRate = rawPace > features_.pace
        ? (1.0f - std::exp(-dt * 1.8f))
        : (1.0f - std::exp(-dt * 0.85f));
    const float reverbRate = rawReverbSpace > features_.reverbSpace
        ? (1.0f - std::exp(-dt * 2.6f))
        : (1.0f - std::exp(-dt * 1.35f));

    features_.isPlaying = isPlaying;
    features_.rms = lerp(features_.rms, normRms, fast);
    features_.peak = lerp(features_.peak, normPeak, fast);
    features_.energy = songEnergyEnv_;
    features_.pace = lerp(features_.pace, rawPace, paceRate);

    features_.subBass = lerp(features_.subBass, rawSub, fast);
    features_.bass = lerp(features_.bass, rawBass, fast);
    features_.lowMid = lerp(features_.lowMid, rawLowMid, fast);
    features_.mid = lerp(features_.mid, rawMid, fast);
    features_.highMid = lerp(features_.highMid, rawHighMid, fast);
    features_.air = lerp(features_.air, rawAir, fast);

    features_.brightness = lerp(features_.brightness, rawBrightness, medium);
    features_.roughness = lerp(features_.roughness, rawRoughness, medium);
    features_.warmth = lerp(features_.warmth, rawWarmth, medium);
    features_.harmonicity = lerp(features_.harmonicity, rawHarmonicity, medium);

    features_.decayTail = lerp(features_.decayTail, rawDecayTail, reverbRate);
    features_.sustainFloor = lerp(features_.sustainFloor, rawSustainFloor, reverbRate);
    features_.stereoWidth = lerp(features_.stereoWidth, rawStereoWidth, medium);
    features_.stereoBalance = lerp(features_.stereoBalance, rawBalance, medium);
    features_.reverbSpace = lerp(features_.reverbSpace, rawReverbSpace, reverbRate);

    for (size_t b = 0; b < 32; ++b) {
      const size_t start = static_cast<size_t>(bandEdges_[b]);
      const size_t end = std::max(start + 1, static_cast<size_t>(bandEdges_[b + 1]));
      float sum = 0.0f;
      for (size_t k = start; k < end; ++k) sum += mag_[k];
      const float avg = sum / static_cast<float>(end - start);
      const float freqBoost = 1.0f + (static_cast<float>(b) / 31.0f) * 2.6f;
      const float val = isPlaying ? std::clamp(std::log1p(avg * agcScale * 24.0f * freqBoost) / 2.2f, 0.0f, 1.0f) : 0.0f;
      features_.bands[b] = lerp(features_.bands[b], val, fast);
    }

    return features_;
  }

 private:
  static float lerp(float a, float b, float t) noexcept {
    return a + (b - a) * t;
  }

  // Iterative radix-2 Cooley-Tukey FFT (in-place, zero heap allocation)
  static void runFft(std::array<float, kFftSize>& re, std::array<float, kFftSize>& im) noexcept {
    // Bit-reversal permutation
    size_t j = 0;
    for (size_t i = 1; i < kFftSize; ++i) {
      size_t bit = kFftSize >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        std::swap(re[i], re[j]);
        std::swap(im[i], im[j]);
      }
    }

    constexpr double kPi = 3.14159265358979323846;
    for (size_t len = 2; len <= kFftSize; len <<= 1) {
      const double ang = -2.0 * kPi / static_cast<double>(len);
      const float wLenRe = static_cast<float>(std::cos(ang));
      const float wLenIm = static_cast<float>(std::sin(ang));
      const size_t half = len >> 1;

      for (size_t i = 0; i < kFftSize; i += len) {
        float wRe = 1.0f;
        float wIm = 0.0f;
        for (size_t k = 0; k < half; ++k) {
          const float uRe = re[i + k];
          const float uIm = im[i + k];
          const float vRe = re[i + k + half] * wRe - im[i + k + half] * wIm;
          const float vIm = re[i + k + half] * wIm + im[i + k + half] * wRe;

          re[i + k] = uRe + vRe;
          im[i + k] = uIm + vIm;
          re[i + k + half] = uRe - vRe;
          im[i + k + half] = uIm - vIm;

          const float nextWRe = wRe * wLenRe - wIm * wLenIm;
          wIm = wRe * wLenIm + wIm * wLenRe;
          wRe = nextWRe;
        }
      }
    }
  }

  double sampleRate_ = 44100.0;
  std::array<float, kRingSize> ringL_{};
  std::array<float, kRingSize> ringR_{};
  std::atomic<uint64_t> writePos_{0};

  std::array<float, kFftSize> window_{};
  std::array<float, kFftSize> timeL_{};
  std::array<float, kFftSize> timeR_{};
  std::array<float, kFftSize> fftReL_{};
  std::array<float, kFftSize> fftImL_{};
  std::array<float, kFftSize> fftReR_{};
  std::array<float, kFftSize> fftImR_{};
  std::array<float, kNumBins> mag_{};
  std::array<float, kNumBins> curLogMag_{};
  std::array<float, kNumBins> refLogMag_{};
  std::array<float, kNumBins> peakEnv_{};
  std::array<float, kNumBins> binDecayMetric_{};
  std::array<int, 33> bandEdges_{};

  std::array<float, kRmsHistLen> rmsHistory_{};
  std::array<float, kRmsHistLen> rmsSorted_{};
  size_t rmsHistIdx_ = 0;
  size_t rmsHistCount_ = 0;

  float agcPeak_ = 0.08f;
  float kickAgc_ = 0.05f;
  float midAgc_ = 0.04f;
  float hatAgc_ = 0.022f;
  std::array<float, 16> sliceKick_{};
  std::array<float, 16> sliceMid_{};
  std::array<float, 16> sliceHat_{};
  float lowFastEnv_ = 0.0f;
  float midFastEnv_ = 0.0f;
  float highFastEnv_ = 0.0f;
  float lowSlowEnv_ = 0.05f;
  float midSlowEnv_ = 0.05f;
  float highSlowEnv_ = 0.05f;
  float lowFluxMean_ = 0.04f;
  float lowFluxVar_ = 0.004f;
  float midFluxMean_ = 0.04f;
  float midFluxVar_ = 0.004f;
  float highFluxMean_ = 0.04f;
  float highFluxVar_ = 0.004f;
  float paceAccumulator_ = 0.08f;
  float transientActivity_ = 0.0f;
  float onsetRateHz_ = 0.0f;
  bool prevOnsetAbove_ = false;
  bool prevRawOnsetAbove_ = false;
  float songEnergyEnv_ = 0.12f;
  float silenceTime_ = 0.0f;

  AudioFeatures features_{};
};

} // namespace asciiviz
