export interface TrackState {
  loaded: boolean;
  playing: boolean;
  fileName: string;
  duration: number;
  currentTime: number;
  volume: number;
  loop: boolean;
  peaks: Float32Array | null;
}

/**
 * Web Audio file player supporting MP3, WAV, FLAC, OGG, M4A via drag-and-drop or file picker.
 * Routes stereo output to both destination (via gain) and the AudioAnalyzer.
 */
export class FileAudioEngine {
  private readonly ctx: AudioContext;
  private readonly analyzerInput: AudioNode;
  private readonly gainNode: GainNode;

  private audioBuffer: AudioBuffer | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private startCtxTime = 0;
  private pauseOffset = 0;
  private playing = false;
  private fileName = '';
  private volume = 0.85;
  private loop = true;
  private peaks: Float32Array | null = null;
  private onStateChange?: (state: TrackState) => void;

  constructor(ctx: AudioContext, analyzerInput: AudioNode, onStateChange?: (state: TrackState) => void) {
    this.ctx = ctx;
    this.analyzerInput = analyzerInput;
    this.onStateChange = onStateChange;
    this.gainNode = ctx.createGain();
    this.gainNode.gain.value = this.volume;
    this.gainNode.connect(ctx.destination);
  }

  public async loadFile(file: File): Promise<void> {
    this.stopSource();
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await this.ctx.decodeAudioData(arrayBuffer);
    this.audioBuffer = decoded;
    this.fileName = file.name;
    this.pauseOffset = 0;
    this.peaks = this.computeWaveformPeaks(decoded, 160);
    await this.play();
    this.emitState();
  }

  public async play(): Promise<void> {
    if (!this.audioBuffer) return;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.stopSource();

    const src = this.ctx.createBufferSource();
    src.buffer = this.audioBuffer;
    src.loop = this.loop;
    src.connect(this.gainNode);
    src.connect(this.analyzerInput);

    const offset = this.pauseOffset % Math.max(0.001, this.audioBuffer.duration);
    src.start(0, offset);
    this.startCtxTime = this.ctx.currentTime - offset;
    this.sourceNode = src;
    this.playing = true;

    src.onended = () => {
      if (this.sourceNode === src && !this.loop) {
        this.playing = false;
        this.pauseOffset = 0;
        this.sourceNode = null;
        this.emitState();
      }
    };

    this.emitState();
  }

  public pause(): void {
    if (!this.playing || !this.audioBuffer) return;
    this.pauseOffset = this.getCurrentTime();
    this.stopSource();
    this.playing = false;
    this.emitState();
  }

  public stop(): void {
    this.stopSource();
    this.playing = false;
    this.pauseOffset = 0;
    this.emitState();
  }

  public async togglePlay(): Promise<void> {
    if (this.playing) {
      this.pause();
    } else {
      await this.play();
    }
  }

  public async seek(normalizedPos: number): Promise<void> {
    if (!this.audioBuffer) return;
    const clamped = Math.max(0, Math.min(0.999, normalizedPos));
    this.pauseOffset = clamped * this.audioBuffer.duration;
    if (this.playing) {
      await this.play();
    } else {
      this.emitState();
    }
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.gainNode.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    this.emitState();
  }

  public setLoop(loop: boolean): void {
    this.loop = loop;
    if (this.sourceNode) {
      this.sourceNode.loop = loop;
    }
    this.emitState();
  }

  public getCurrentTime(): number {
    if (!this.audioBuffer) return 0;
    if (!this.playing) return this.pauseOffset;
    const elapsed = this.ctx.currentTime - this.startCtxTime;
    return this.loop
      ? elapsed % Math.max(0.001, this.audioBuffer.duration)
      : Math.min(elapsed, this.audioBuffer.duration);
  }

  public getState(): TrackState {
    return {
      loaded: this.audioBuffer !== null,
      playing: this.playing,
      fileName: this.fileName,
      duration: this.audioBuffer ? this.audioBuffer.duration : 0,
      currentTime: this.getCurrentTime(),
      volume: this.volume,
      loop: this.loop,
      peaks: this.peaks,
    };
  }

  private stopSource(): void {
    if (this.sourceNode) {
      try {
        this.sourceNode.onended = null;
        this.sourceNode.stop();
        this.sourceNode.disconnect();
      } catch {
        // already stopped
      }
      this.sourceNode = null;
    }
  }

  private computeWaveformPeaks(buffer: AudioBuffer, bars: number): Float32Array {
    const out = new Float32Array(bars);
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
    const step = Math.max(1, Math.floor(ch0.length / bars));
    let maxPeak = 1e-4;

    for (let i = 0; i < bars; i++) {
      const start = i * step;
      const end = Math.min(ch0.length, start + step);
      const stride = Math.max(1, Math.floor((end - start) / 64));
      let peak = 0;
      for (let j = start; j < end; j += stride) {
        const v = Math.max(Math.abs(ch0[j]), Math.abs(ch1[j]));
        if (v > peak) peak = v;
      }
      out[i] = peak;
      if (peak > maxPeak) maxPeak = peak;
    }

    for (let i = 0; i < bars; i++) {
      out[i] /= maxPeak;
    }
    return out;
  }

  private emitState(): void {
    this.onStateChange?.(this.getState());
  }
}
