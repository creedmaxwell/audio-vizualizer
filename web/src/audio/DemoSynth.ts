export type DemoMode = 'off' | 'lofi' | 'dynamic' | 'dry' | 'cathedral';

/**
 * Compact Web Audio procedural test loop so the user can immediately feel:
 *  - LOFI CHILL: slow 74 BPM warm dusty chords + soft kicks (tests calm, meditative motion!)
 *  - DYNAMIC: alternates tight dry bars and lush stereo cathedral reverb drops
 *  - DRY PUNCH: crisp punchy impulses with near-zero reverb
 *  - CATHEDRAL: huge wide stereo hall reverb wash
 */
export class DemoSynth {
  private readonly ctx: AudioContext;
  private readonly masterGain: GainNode;
  private readonly dryBus: GainNode;
  private readonly wetSend: GainNode;
  private readonly wetBus: GainNode;
  private readonly convolver: ConvolverNode;

  private mode: DemoMode = 'off';
  private timerId: number | null = null;
  private step = 0;
  private nextNoteTime = 0;

  constructor(ctx: AudioContext, analyzerInput: AudioNode) {
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.62;

    this.dryBus = ctx.createGain();
    this.wetSend = ctx.createGain();
    this.wetBus = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this.createStereoHallIR(3.4, 2.8);

    this.dryBus.connect(this.masterGain);
    this.wetSend.connect(this.convolver);
    this.convolver.connect(this.wetBus);
    this.wetBus.connect(this.masterGain);

    this.masterGain.connect(ctx.destination);
    this.masterGain.connect(analyzerInput);
  }

  public getMode(): DemoMode {
    return this.mode;
  }

  public async setMode(mode: DemoMode): Promise<void> {
    this.mode = mode;
    if (mode === 'off') {
      this.stop();
      return;
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    if (mode === 'lofi') {
      this.dryBus.gain.setTargetAtTime(0.72, now, 0.08);
      this.wetSend.gain.setTargetAtTime(0.28, now, 0.1);
      this.wetBus.gain.setTargetAtTime(0.32, now, 0.1);
    } else if (mode === 'dry') {
      this.dryBus.gain.setTargetAtTime(1.0, now, 0.05);
      this.wetSend.gain.setTargetAtTime(0.03, now, 0.08);
      this.wetBus.gain.setTargetAtTime(0.03, now, 0.08);
    } else if (mode === 'cathedral') {
      this.dryBus.gain.setTargetAtTime(0.42, now, 0.08);
      this.wetSend.gain.setTargetAtTime(1.15, now, 0.12);
      this.wetBus.gain.setTargetAtTime(1.05, now, 0.12);
    } else {
      this.dryBus.gain.setTargetAtTime(0.9, now, 0.08);
      this.wetSend.gain.setTargetAtTime(0.35, now, 0.1);
      this.wetBus.gain.setTargetAtTime(0.45, now, 0.1);
    }

    if (this.timerId === null) {
      this.step = 0;
      this.nextNoteTime = this.ctx.currentTime + 0.05;
      this.timerId = window.setInterval(() => this.scheduler(), 25);
    }
  }

  public stop(): void {
    this.mode = 'off';
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    const now = this.ctx.currentTime;
    this.wetSend.gain.setTargetAtTime(0.0, now, 0.06);
  }

  private scheduler(): void {
    const bpm = this.mode === 'lofi' ? 74 : 118;
    const stepDur = 60 / bpm / 4;
    while (this.nextNoteTime < this.ctx.currentTime + 0.12) {
      if (this.mode === 'lofi') {
        this.triggerLofiStep(this.step, this.nextNoteTime);
      } else {
        this.triggerStep(this.step, this.nextNoteTime);
      }
      this.nextNoteTime += stepDur;
      this.step = (this.step + 1) % 64;
    }
  }

  private triggerLofiStep(step: number, time: number): void {
    const bar = Math.floor(step / 16);
    const sub = step % 16;

    // Gentle muffled dusty kick on 1 and lazy syncopation
    if (sub === 0 || sub === 10) {
      this.triggerLofiKick(time, sub === 0 ? 0.45 : 0.30);
    }
    // Soft brushed rim-snare on 2 and 4
    if (sub === 4 || sub === 12) {
      this.triggerLofiSnare(time, 0.16);
    }
    // Warm jazzy Rhodes major-7 chords once per bar (slow, lush, warm timbre!)
    if (sub === 0) {
      const chords = [
        [174.61, 220.0, 261.63, 329.63], // Fmaj7
        [164.81, 196.0, 246.94, 293.66], // Em7
        [146.83, 174.61, 220.0, 261.63], // Dm7
        [130.81, 164.81, 196.0, 246.94], // Cmaj7
      ];
      for (const freq of chords[bar]) {
        this.triggerLofiRhodes(time, freq, 2.8);
      }
    }
  }

  private triggerStep(step: number, time: number): void {
    const bar = Math.floor(step / 16);
    const sub = step % 16;

    const isReverbSection = this.mode === 'cathedral' || (this.mode === 'dynamic' && bar >= 2);
    if (this.mode === 'dynamic' && sub === 0) {
      if (isReverbSection) {
        this.dryBus.gain.setTargetAtTime(0.48, time, 0.18);
        this.wetSend.gain.setTargetAtTime(1.1, time, 0.2);
        this.wetBus.gain.setTargetAtTime(1.0, time, 0.2);
      } else {
        this.dryBus.gain.setTargetAtTime(1.0, time, 0.12);
        this.wetSend.gain.setTargetAtTime(0.04, time, 0.12);
        this.wetBus.gain.setTargetAtTime(0.04, time, 0.12);
      }
    }

    if (sub === 0 || sub === 6 || sub === 10 || (bar % 2 === 1 && sub === 14)) {
      this.triggerKick(time, isReverbSection ? 0.65 : 0.95);
    }
    if (sub === 4 || sub === 12) {
      this.triggerSnare(time, isReverbSection ? 0.55 : 0.72, isReverbSection ? 0.85 : 0.05);
    }
    if (sub % 2 === 0 || sub === 15) {
      this.triggerHat(time, sub % 4 === 2 ? 0.22 : 0.11);
    }

    const chordRoots = [110.0, 130.81, 146.83, 164.81];
    if (sub === 0) {
      const root = chordRoots[bar];
      if (isReverbSection) {
        this.triggerStereoPad(time, root * 2, 1.5);
        this.triggerStereoPad(time, root * 2.5, 1.5);
        this.triggerStereoPad(time, root * 3.0, 1.5);
      } else {
        this.triggerPluck(time, root * 2, 0.32, 0.02);
      }
    }

    if (sub === 3 || sub === 7 || sub === 11 || sub === 14) {
      const scale = [220, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 659.25];
      const note = scale[(step * 3 + bar) % scale.length];
      this.triggerPluck(time, note, isReverbSection ? 0.28 : 0.2, isReverbSection ? 0.95 : 0.04);
    }
  }

  private triggerLofiKick(time: number, gainAmt: number): void {
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, time);
    osc.frequency.exponentialRampToValueAtTime(46, time + 0.14);
    lp.type = 'lowpass';
    lp.frequency.value = 180;
    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.28);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.dryBus);
    osc.start(time);
    osc.stop(time + 0.3);
  }

  private triggerLofiSnare(time: number, gainAmt: number): void {
    const len = Math.floor(this.ctx.sampleRate * 0.12);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35));
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1350;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
    noise.connect(lp);
    lp.connect(g);
    g.connect(this.dryBus);
    g.connect(this.wetSend);
    noise.start(time);
  }

  private triggerLofiRhodes(time: number, freq: number, dur: number): void {
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    // Subtle warm tape pitch drift
    osc.frequency.linearRampToValueAtTime(freq * 0.997, time + dur * 0.6);
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    pan.pan.value = (Math.random() - 0.5) * 0.4;
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.085, time + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(pan);
    pan.connect(this.dryBus);
    pan.connect(this.wetSend);
    osc.start(time);
    osc.stop(time + dur + 0.05);
  }

  private triggerKick(time: number, gainAmt: number): void {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.24);
    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(time);
    osc.stop(time + 0.26);
  }

  private triggerSnare(time: number, gainAmt: number, sendAmt: number): void {
    const len = Math.floor(this.ctx.sampleRate * 0.16);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1900;
    hp.Q.value = 0.85;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    noise.connect(hp);
    hp.connect(g);
    g.connect(this.dryBus);

    if (sendAmt > 0.01) {
      const send = this.ctx.createGain();
      send.gain.value = sendAmt;
      g.connect(send);
      send.connect(this.wetSend);
    }
    noise.start(time);
  }

  private triggerHat(time: number, gainAmt: number): void {
    const len = Math.floor(this.ctx.sampleRate * 0.045);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7200;
    const g = this.ctx.createGain();
    g.gain.value = gainAmt;
    src.connect(hp);
    hp.connect(g);
    g.connect(this.dryBus);
    src.start(time);
  }

  private triggerPluck(time: number, freq: number, gainAmt: number, wetRatio: number): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 6, time);
    filter.frequency.exponentialRampToValueAtTime(freq * 1.4, time + 0.18);
    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.22);
    pan.pan.value = (Math.random() * 2 - 1) * (wetRatio > 0.4 ? 0.65 : 0.15);

    osc.connect(filter);
    filter.connect(g);
    g.connect(pan);
    pan.connect(this.dryBus);
    if (wetRatio > 0.05) {
      const s = this.ctx.createGain();
      s.gain.value = wetRatio;
      pan.connect(s);
      s.connect(this.wetSend);
    }
    osc.start(time);
    osc.stop(time + 0.24);
  }

  private triggerStereoPad(time: number, freq: number, dur: number): void {
    const oscL = this.ctx.createOscillator();
    const oscR = this.ctx.createOscillator();
    const panL = this.ctx.createStereoPanner();
    const panR = this.ctx.createStereoPanner();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    oscL.type = 'triangle';
    oscR.type = 'sawtooth';
    oscL.frequency.value = freq * 0.996;
    oscR.frequency.value = freq * 1.005;
    panL.pan.value = -0.78;
    panR.pan.value = 0.78;

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, time);
    filter.frequency.linearRampToValueAtTime(2600, time + dur * 0.45);
    filter.frequency.exponentialRampToValueAtTime(750, time + dur);

    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.14, time + 0.22);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    oscL.connect(panL);
    oscR.connect(panR);
    panL.connect(filter);
    panR.connect(filter);
    filter.connect(g);
    g.connect(this.dryBus);
    g.connect(this.wetSend);

    oscL.start(time);
    oscR.start(time);
    oscL.stop(time + dur + 0.05);
    oscR.stop(time + dur + 0.05);
  }

  private createStereoHallIR(seconds: number, decay: number): AudioBuffer {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * env * 0.8;
      }
    }
    return buf;
  }
}
