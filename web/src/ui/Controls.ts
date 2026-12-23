import {
  AudioFeatures,
  ColorPalette,
  PALETTE_LIST,
  STYLE_LIST,
  SUBJECT_LIST,
  VisualParams,
} from '../types';
import { TrackState } from '../audio/FileAudioEngine';
import { DemoMode } from '../audio/DemoSynth';

export interface HudCallbacks {
  onParamChange: <K extends keyof VisualParams>(key: K, value: VisualParams[K]) => void;
  onFileSelected: (file: File) => void;
  onTogglePlay: () => void;
  onSeek: (norm: number) => void;
  onVolumeChange: (v: number) => void;
  onToggleLoop: () => void;
  onDemoMode: (mode: DemoMode) => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

const SUBJECT_LABELS: Record<VisualParams['subject'], string> = {
  eye: 'EYE',
  rose: 'ROSE',
  orb: 'ORB',
  cymatics: 'CYMATICS',
  vortex: 'VORTEX',
  sacred: 'SACRED',
  terrain: 'TERRAIN',
  waves: 'WAVES',
  cosmos: 'COSMOS',
  grains: 'GRAINS',
  glitch: 'GLITCH',
  nebula: 'NEBULA',
};

const PALETTE_LABELS: Record<ColorPalette, string> = {
  chroma: 'CHROMA',
  neon: 'NEON',
  crimson: 'CRIMSON',
  bone: 'BONE',
  acid: 'ACID',
  ultraviolet: 'UV',
  amber: 'AMBER',
};

const STYLE_LABELS: Record<VisualParams['asciiStyle'], string> = {
  auto: 'AUTO',
  classic: 'ASCII',
  halftone: 'DOTS',
  glitch: 'GLITCH',
};

export class ControlsHud {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private readonly isVst: boolean;
  private params: VisualParams;

  // Dynamic elements updated at ~20Hz
  private fpsEl!: HTMLElement;
  private impFill!: HTMLElement;
  private impVal!: HTMLElement;
  private paceFill!: HTMLElement;
  private paceVal!: HTMLElement;
  private brightFill!: HTMLElement;
  private brightVal!: HTMLElement;
  private gritFill!: HTMLElement;
  private gritVal!: HTMLElement;
  private spaceFill!: HTMLElement;
  private spaceVal!: HTMLElement;
  private subTailEl!: HTMLElement;
  private subWideEl!: HTMLElement;
  private specCanvas!: HTMLCanvasElement;
  private specCtx!: CanvasRenderingContext2D;

  // Parameter interactive elements
  private subjectBtns = new Map<VisualParams['subject'], HTMLButtonElement>();
  private paletteBtns = new Map<ColorPalette, HTMLButtonElement>();
  private styleBtns = new Map<VisualParams['asciiStyle'], HTMLButtonElement>();
  private invertBtn!: HTMLButtonElement;
  private tuneDrawer!: HTMLElement;
  private tuneToggleBtn!: HTMLButtonElement;
  private sliderInputs = new Map<string, { input: HTMLInputElement; valEl: HTMLElement; fmt: (v: number) => string }>();

  // Audio player elements (Web Mode)
  private fileInput?: HTMLInputElement;
  private playBtn?: HTMLButtonElement;
  private loopBtn?: HTMLButtonElement;
  private trackNameEl?: HTMLElement;
  private timeEl?: HTMLElement;
  private waveWrap?: HTMLElement;
  private waveCanvas?: HTMLCanvasElement;
  private waveCtx?: CanvasRenderingContext2D;
  private demoBtns = new Map<DemoMode, HTMLButtonElement>();
  private lastTrackState: TrackState | null = null;
  private lastHudUpdateMs = 0;
  private lastWaveProgressBucket = -1;

  private hudHidden = false;

  constructor(root: HTMLElement, initialParams: VisualParams, isVst: boolean, callbacks: HudCallbacks) {
    this.root = root;
    this.params = { ...initialParams };
    this.isVst = isVst;
    this.callbacks = callbacks;
    this.buildDom();
    this.syncParams(this.params);
  }

  private buildDom(): void {
    this.root.innerHTML = '';

    // Unhide pill when HUD is hidden
    const unhideBtn = document.createElement('button');
    unhideBtn.className = 'btn btn-outline hud-unhide';
    unhideBtn.textContent = '[H] SHOW HUD';
    unhideBtn.onclick = () => this.toggleHidden();
    this.root.appendChild(unhideBtn);

    // --- TOP LEFT: Brand + Subject Switcher + Hide HUD ---
    const topLeft = document.createElement('div');
    topLeft.className = 'hud-top-left hud-auto-hide';

    const brand = document.createElement('div');
    brand.className = 'panel brand-pill';
    brand.innerHTML = `<span class="brand-title">ASCII // IMPULSE</span><span class="mode-badge ${this.isVst ? 'live' : ''}">${this.isVst ? 'VST3 LIVE' : 'WEB STUDIO'}</span>`;
    topLeft.appendChild(brand);

    const subjGroup = document.createElement('div');
    subjGroup.className = 'seg-group';
    for (const s of SUBJECT_LIST) {
      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.textContent = SUBJECT_LABELS[s];
      btn.onclick = () => this.callbacks.onParamChange('subject', s);
      this.subjectBtns.set(s, btn);
      subjGroup.appendChild(btn);
    }
    topLeft.appendChild(subjGroup);

    const hideBtn = document.createElement('button');
    hideBtn.className = 'btn btn-outline';
    hideBtn.textContent = 'HIDE [H]';
    hideBtn.title = 'Toggle clean fullscreen view (H)';
    hideBtn.onclick = () => this.toggleHidden();
    topLeft.appendChild(hideBtn);

    this.root.appendChild(topLeft);

    // --- TOP RIGHT: Live DSP Telemetry + Collapsible Tune Drawer ---
    const topRight = document.createElement('div');
    topRight.className = 'hud-top-right hud-auto-hide';

    const telemetry = document.createElement('div');
    telemetry.className = 'panel telemetry-card';

    const tHead = document.createElement('div');
    tHead.className = 'telemetry-header';
    tHead.innerHTML = '<span>ACOUSTIC ENGINE</span>';
    this.fpsEl = document.createElement('span');
    this.fpsEl.textContent = '-- FPS';
    tHead.appendChild(this.fpsEl);
    this.tuneToggleBtn = document.createElement('button');
    this.tuneToggleBtn.className = 'chip';
    this.tuneToggleBtn.textContent = 'TUNE ▾';
    this.tuneToggleBtn.onclick = () => {
      const isHidden = this.tuneDrawer.classList.toggle('hidden');
      this.tuneToggleBtn.textContent = isHidden ? 'TUNE ▾' : 'TUNE ▴';
      this.tuneToggleBtn.classList.toggle('active', !isHidden);
    };
    tHead.appendChild(this.tuneToggleBtn);
    telemetry.appendChild(tHead);

    const makeMeter = (label: string, extraFillClass = '') => {
      const row = document.createElement('div');
      row.className = 'meter-row';
      row.innerHTML = `<span class="meter-label">${label}</span><div class="meter-track"><div class="meter-fill ${extraFillClass}"></div></div><span class="meter-val">00</span>`;
      telemetry.appendChild(row);
      return {
        fill: row.querySelector('.meter-fill') as HTMLElement,
        val: row.querySelector('.meter-val') as HTMLElement,
      };
    };

    const mImp = makeMeter('IMPULSE');
    this.impFill = mImp.fill;
    this.impVal = mImp.val;

    const mPace = makeMeter('ENERGY');
    this.paceFill = mPace.fill;
    this.paceVal = mPace.val;

    const mBright = makeMeter('BRIGHT');
    this.brightFill = mBright.fill;
    this.brightVal = mBright.val;

    const mGrit = makeMeter('GRIT');
    this.gritFill = mGrit.fill;
    this.gritVal = mGrit.val;

    const mSpace = makeMeter('SPACE', 'space-fill');
    this.spaceFill = mSpace.fill;
    this.spaceVal = mSpace.val;

    const subMetrics = document.createElement('div');
    subMetrics.className = 'sub-metrics';
    this.subTailEl = document.createElement('span');
    this.subWideEl = document.createElement('span');
    this.subTailEl.textContent = 'TAIL 00%';
    this.subWideEl.textContent = 'STEREO 00%';
    subMetrics.appendChild(this.subTailEl);
    subMetrics.appendChild(this.subWideEl);
    telemetry.appendChild(subMetrics);

    this.specCanvas = document.createElement('canvas');
    this.specCanvas.className = 'spec-canvas';
    this.specCanvas.width = 224;
    this.specCanvas.height = 20;
    this.specCtx = this.specCanvas.getContext('2d')!;
    telemetry.appendChild(this.specCanvas);

    topRight.appendChild(telemetry);

    // Collapsible Tune Drawer
    this.tuneDrawer = document.createElement('div');
    this.tuneDrawer.className = 'tune-drawer hidden';

    // Palettes
    const palWrap = document.createElement('div');
    palWrap.innerHTML = '<div class="control-section-label">PALETTE</div>';
    const palRow = document.createElement('div');
    palRow.className = 'chip-row';
    for (const p of PALETTE_LIST) {
      const btn = document.createElement('button');
      btn.className = 'chip';
      btn.textContent = PALETTE_LABELS[p];
      btn.onclick = () => this.callbacks.onParamChange('palette', p);
      this.paletteBtns.set(p, btn);
      palRow.appendChild(btn);
    }
    this.invertBtn = document.createElement('button');
    this.invertBtn.className = 'chip';
    this.invertBtn.textContent = 'PAPER [I]';
    this.invertBtn.onclick = () => this.callbacks.onParamChange('invert', !this.params.invert);
    palRow.appendChild(this.invertBtn);
    palWrap.appendChild(palRow);
    this.tuneDrawer.appendChild(palWrap);

    // Glyph style
    const styleWrap = document.createElement('div');
    styleWrap.innerHTML = '<div class="control-section-label">GLYPH RAMP</div>';
    const styleRow = document.createElement('div');
    styleRow.className = 'chip-row';
    for (const st of STYLE_LIST) {
      const btn = document.createElement('button');
      btn.className = 'chip';
      btn.textContent = STYLE_LABELS[st];
      btn.onclick = () => this.callbacks.onParamChange('asciiStyle', st);
      this.styleBtns.set(st, btn);
      styleRow.appendChild(btn);
    }
    styleWrap.appendChild(styleRow);
    this.tuneDrawer.appendChild(styleWrap);

    // Sliders
    this.addSlider('cellSize', 'CELL SIZE', 4, 16, 1, (v) => `${Math.round(v)}px`);
    this.addSlider('reactivity', 'IMPULSE GAIN', 0.2, 2.0, 0.05, (v) => `${Math.round(v * 100)}%`);
    this.addSlider('colorReact', 'COLOR REACT', 0.0, 1.5, 0.05, (v) => `${Math.round(v * 100)}%`);
    this.addSlider('reverbDepth', 'REVERB TRAILS', 0.0, 1.5, 0.05, (v) => `${Math.round(v * 100)}%`);
    this.addSlider('ditherAmount', 'BAYER DITHER', 0.0, 1.0, 0.05, (v) => `${Math.round(v * 100)}%`);
    this.addSlider('bloomAmount', 'NEO GLOW', 0.0, 1.2, 0.05, (v) => `${Math.round(v * 100)}%`);
    this.addSlider('scanlines', 'SCANLINES', 0.0, 1.0, 0.05, (v) => `${Math.round(v * 100)}%`);

    topRight.appendChild(this.tuneDrawer);
    this.root.appendChild(topRight);

    // --- BOTTOM DOCK: Audio File Transport (Web) OR Live DAW Bar (VST3) ---
    const bottom = document.createElement('div');
    bottom.className = 'hud-bottom hud-auto-hide';

    if (this.isVst) {
      const dawBar = document.createElement('div');
      dawBar.className = 'panel daw-bar';
      dawBar.innerHTML = `
        <span><span class="daw-dot"></span>DAW STEREO INPUT · ZERO-LATENCY PASSTHROUGH</span>
        <span>AUTOMATABLE IN FL STUDIO</span>
      `;
      bottom.appendChild(dawBar);
    } else {
      const dock = document.createElement('div');
      dock.className = 'panel transport-dock';

      this.fileInput = document.createElement('input');
      this.fileInput.type = 'file';
      this.fileInput.accept = 'audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac';
      this.fileInput.style.display = 'none';
      this.fileInput.onchange = () => {
        const f = this.fileInput?.files?.[0];
        if (f) this.callbacks.onFileSelected(f);
        if (this.fileInput) this.fileInput.value = '';
      };
      dock.appendChild(this.fileInput);

      const topRow = document.createElement('div');
      topRow.className = 'transport-top';

      const loadBtn = document.createElement('button');
      loadBtn.className = 'btn btn-outline';
      loadBtn.textContent = '+ LOAD AUDIO';
      loadBtn.onclick = () => this.fileInput?.click();
      topRow.appendChild(loadBtn);

      this.playBtn = document.createElement('button');
      this.playBtn.className = 'btn btn-outline';
      this.playBtn.textContent = 'PLAY';
      this.playBtn.onclick = () => this.callbacks.onTogglePlay();
      topRow.appendChild(this.playBtn);

      this.trackNameEl = document.createElement('div');
      this.trackNameEl.className = 'track-name placeholder';
      this.trackNameEl.textContent = 'Drop MP3 / WAV / FLAC anywhere — or try Test Loop below';
      topRow.appendChild(this.trackNameEl);

      this.timeEl = document.createElement('div');
      this.timeEl.className = 'time-readout';
      this.timeEl.textContent = '0:00 / 0:00';
      topRow.appendChild(this.timeEl);

      this.loopBtn = document.createElement('button');
      this.loopBtn.className = 'chip active';
      this.loopBtn.textContent = 'LOOP';
      this.loopBtn.onclick = () => this.callbacks.onToggleLoop();
      topRow.appendChild(this.loopBtn);

      dock.appendChild(topRow);

      // Interactive Waveform Scrubber
      this.waveWrap = document.createElement('div');
      this.waveWrap.className = 'waveform-wrap disabled';
      this.waveCanvas = document.createElement('canvas');
      this.waveCanvas.className = 'waveform-canvas';
      this.waveCanvas.width = 720;
      this.waveCanvas.height = 36;
      this.waveCtx = this.waveCanvas.getContext('2d')!;
      this.waveWrap.appendChild(this.waveCanvas);

      this.waveWrap.onclick = (e) => {
        if (!this.lastTrackState?.loaded || !this.waveWrap) return;
        const rect = this.waveWrap.getBoundingClientRect();
        const norm = (e.clientX - rect.left) / Math.max(1, rect.width);
        this.callbacks.onSeek(norm);
      };
      dock.appendChild(this.waveWrap);

      // Demo quick test + volume
      const demoRow = document.createElement('div');
      demoRow.className = 'demo-row';

      const demoGroup = document.createElement('div');
      demoGroup.className = 'demo-group';
      const dLab = document.createElement('span');
      dLab.className = 'demo-label';
      dLab.textContent = 'TEST AUDIO:';
      demoGroup.appendChild(dLab);

      const demos: Array<[DemoMode, string]> = [
        ['lofi', 'LOFI CHILL'],
        ['dynamic', 'DYNAMIC'],
        ['dry', 'DRY PUNCH'],
        ['cathedral', 'CATHEDRAL'],
        ['off', 'STOP'],
      ];
      for (const [mode, label] of demos) {
        const b = document.createElement('button');
        b.className = 'chip';
        b.textContent = label;
        b.onclick = () => this.callbacks.onDemoMode(mode);
        this.demoBtns.set(mode, b);
        demoGroup.appendChild(b);
      }
      demoRow.appendChild(demoGroup);

      const volWrap = document.createElement('div');
      volWrap.className = 'vol-wrap';
      volWrap.innerHTML = '<span>VOL</span>';
      const volInput = document.createElement('input');
      volInput.type = 'range';
      volInput.min = '0';
      volInput.max = '1';
      volInput.step = '0.02';
      volInput.value = '0.85';
      volInput.oninput = () => this.callbacks.onVolumeChange(parseFloat(volInput.value));
      volWrap.appendChild(volInput);
      demoRow.appendChild(volWrap);

      dock.appendChild(demoRow);
      bottom.appendChild(dock);
    }

    this.root.appendChild(bottom);
  }

  private addSlider(
    key: 'cellSize' | 'reactivity' | 'colorReact' | 'reverbDepth' | 'ditherAmount' | 'bloomAmount' | 'scanlines',
    label: string,
    min: number,
    max: number,
    step: number,
    fmt: (v: number) => string
  ): void {
    const row = document.createElement('div');
    row.className = 'slider-row';
    const head = document.createElement('div');
    head.className = 'slider-head';
    const labEl = document.createElement('span');
    labEl.textContent = label;
    const valEl = document.createElement('span');
    valEl.textContent = fmt(this.params[key]);
    head.appendChild(labEl);
    head.appendChild(valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(this.params[key]);
    input.oninput = () => {
      const v = parseFloat(input.value);
      valEl.textContent = fmt(v);
      this.callbacks.onParamChange(key, v);
    };

    row.appendChild(head);
    row.appendChild(input);
    this.tuneDrawer.appendChild(row);
    this.sliderInputs.set(key, { input, valEl, fmt });
  }

  public syncParams(next: VisualParams): void {
    this.params = { ...next };
    for (const [k, btn] of this.subjectBtns) {
      btn.classList.toggle('active', k === next.subject);
    }
    for (const [k, btn] of this.paletteBtns) {
      btn.classList.toggle('active', k === next.palette);
    }
    for (const [k, btn] of this.styleBtns) {
      btn.classList.toggle('active', k === next.asciiStyle);
    }
    this.invertBtn.classList.toggle('active', next.invert);

    for (const [k, entry] of this.sliderInputs) {
      const val = next[k as keyof VisualParams] as number;
      entry.input.value = String(val);
      entry.valEl.textContent = entry.fmt(val);
    }
  }

  public syncDemoMode(mode: DemoMode): void {
    for (const [m, btn] of this.demoBtns) {
      btn.classList.toggle('active', m === mode && mode !== 'off');
    }
  }

  public syncTrackState(state: TrackState): void {
    this.lastTrackState = state;
    if (!this.trackNameEl || !this.playBtn || !this.loopBtn || !this.waveWrap) return;

    if (state.loaded) {
      this.trackNameEl.textContent = state.fileName;
      this.trackNameEl.classList.remove('placeholder');
      this.playBtn.textContent = state.playing ? 'PAUSE' : 'PLAY';
      this.playBtn.classList.toggle('active', state.playing);
      this.waveWrap.classList.remove('disabled');
    } else {
      this.trackNameEl.textContent = 'Drop MP3 / WAV / FLAC anywhere — or try Test Loop below';
      this.trackNameEl.classList.add('placeholder');
      this.playBtn.textContent = 'PLAY';
      this.playBtn.classList.remove('active');
      this.waveWrap.classList.add('disabled');
    }
    this.loopBtn.classList.toggle('active', state.loop);
    this.renderWaveform(state);
  }

  public updateLiveFrame(audio: AudioFeatures, nowMs: number, fps: number, trackState?: TrackState): void {
    // Skip DOM & 2D canvas repaints when HUD is hidden, and throttle visible HUD to ~20Hz
    if (this.hudHidden) return;
    if (nowMs - this.lastHudUpdateMs < 48) return;
    this.lastHudUpdateMs = nowMs;

    this.fpsEl.textContent = `${Math.round(fps)} FPS`;

    const pct = (v: number) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
    const num2 = (v: number) => String(Math.round(Math.max(0, Math.min(1, v)) * 99)).padStart(2, '0');

    this.impFill.style.width = pct(audio.impulse);
    this.impVal.textContent = num2(audio.impulse);

    this.paceFill.style.width = pct(audio.energy);
    this.paceVal.textContent = num2(audio.energy);

    this.brightFill.style.width = pct(audio.brightness);
    this.brightVal.textContent = num2(audio.brightness);

    this.gritFill.style.width = pct(audio.roughness);
    this.gritVal.textContent = num2(audio.roughness);

    this.spaceFill.style.width = pct(audio.reverbSpace);
    this.spaceVal.textContent = num2(audio.reverbSpace);

    this.subTailEl.textContent = `TAIL ${num2(audio.decayTail)}%`;
    this.subWideEl.textContent = `STEREO ${num2(audio.stereoWidth)}%`;

    // Micro 32-band spectrum strip
    const ctx = this.specCtx;
    const w = this.specCanvas.width;
    const h = this.specCanvas.height;
    ctx.clearRect(0, 0, w, h);
    const barW = w / 32;
    for (let i = 0; i < 32; i++) {
      const v = Math.max(0.04, audio.bands[i] ?? 0);
      const bh = Math.max(1, v * (h - 2));
      ctx.fillStyle = i < 8 ? 'rgba(255,255,255,0.88)' : 'rgba(255,255,255,0.52)';
      ctx.fillRect(i * barW + 1, h - bh, Math.max(1, barW - 2), bh);
    }

    if (trackState && trackState.loaded && this.timeEl) {
      this.timeEl.textContent = `${formatTime(trackState.currentTime)} / ${formatTime(trackState.duration)}`;
      const bucket = trackState.duration > 0 ? Math.floor((trackState.currentTime / trackState.duration) * 180) : -1;
      if (bucket !== this.lastWaveProgressBucket) {
        this.lastWaveProgressBucket = bucket;
        this.renderWaveform(trackState);
      }
    }
  }

  private renderWaveform(state: TrackState): void {
    if (!this.waveCanvas || !this.waveCtx) return;
    const ctx = this.waveCtx;
    const w = this.waveCanvas.width;
    const h = this.waveCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!state.peaks || !state.loaded) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(0, h * 0.5 - 0.5, w, 1);
      return;
    }

    const progress = state.duration > 0 ? state.currentTime / state.duration : 0;
    const n = state.peaks.length;
    const step = w / n;
    for (let i = 0; i < n; i++) {
      const amp = Math.max(0.08, state.peaks[i]);
      const bh = amp * (h - 6);
      const x = i * step;
      const played = i / n <= progress;
      ctx.fillStyle = played ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.25)';
      ctx.fillRect(x, (h - bh) * 0.5, Math.max(1.5, step - 1.5), bh);
    }
  }

  public toggleHidden(): void {
    this.hudHidden = !this.hudHidden;
    this.root.classList.toggle('hud-hidden', this.hudHidden);
  }

  public showError(msg: string): void {
    const toast = document.createElement('div');
    toast.className = 'error-toast';
    toast.textContent = msg;
    document.body.appendChild(toast);
    window.setTimeout(() => toast.remove(), 4200);
  }
}
