import {
  AudioFeatures,
  PALETTE_LIST,
  STYLE_LIST,
  SUBJECT_LIST,
  VisualParams,
  createEmptyFeatures,
} from '../types';

declare global {
  interface Window {
    __JUCE__?: {
      backend?: {
        addEventListener: (eventId: string, fn: (payload: unknown) => void) => number | void;
        emitEvent: (eventId: string, payload: unknown) => void;
      };
    };
  }
}

export type ParamUpdateCallback = (partial: Partial<VisualParams>) => void;

/**
 * Seamless bridge between the standalone Web App and the JUCE 8 VST3 WebView2/WKWebView host.
 * - In Browser mode: `isVstMode()` is false; audio comes from FileAudioEngine / DemoSynth.
 * - In FL Studio VST3 mode: `window.__JUCE__.backend` is injected by JUCE 8; live 60Hz stereo
 *   DSP telemetry arrives via `audioFrame` events and DAW automation syncs bidirectionally.
 */
export class VstBridge {
  private readonly active: boolean;
  private latestFeatures: AudioFeatures = createEmptyFeatures();
  private hasLiveFrame = false;
  private onParamSync?: ParamUpdateCallback;

  constructor(onParamSync?: ParamUpdateCallback) {
    this.onParamSync = onParamSync;
    this.active = Boolean(typeof window !== 'undefined' && window.__JUCE__?.backend);

    if (this.active && window.__JUCE__?.backend) {
      window.__JUCE__.backend.addEventListener('audioFrame', (payload: unknown) => {
        if (!payload || typeof payload !== 'object') return;
        const p = payload as Record<string, unknown>;
        const f = this.latestFeatures;
        f.rms = Number(p.rms ?? 0);
        f.peak = Number(p.peak ?? 0);
        f.isPlaying = Boolean(p.isPlaying ?? f.rms > 0.004);
        f.energy = Number(p.energy ?? f.rms * 0.6);
        f.pace = Number(p.pace ?? 0.2);
        f.impulse = Number(p.impulse ?? 0);
        f.bassImpulse = Number(p.bassImpulse ?? 0);
        f.midImpulse = Number(p.midImpulse ?? 0);
        f.highImpulse = Number(p.highImpulse ?? 0);
        f.subBass = Number(p.subBass ?? 0);
        f.bass = Number(p.bass ?? 0);
        f.lowMid = Number(p.lowMid ?? 0);
        f.mid = Number(p.mid ?? 0);
        f.highMid = Number(p.highMid ?? 0);
        f.air = Number(p.air ?? 0);
        f.brightness = Number(p.brightness ?? 0.35);
        f.roughness = Number(p.roughness ?? 0.15);
        f.warmth = Number(p.warmth ?? 0.5);
        f.harmonicity = Number(p.harmonicity ?? 0.7);
        f.reverbSpace = Number(p.reverbSpace ?? 0.18);
        f.decayTail = Number(p.decayTail ?? 0.15);
        f.sustainFloor = Number(p.sustainFloor ?? 0.12);
        f.stereoWidth = Number(p.stereoWidth ?? 0.2);
        f.stereoBalance = Number(p.stereoBalance ?? 0);

        if (Array.isArray(p.bands)) {
          for (let i = 0; i < 32 && i < p.bands.length; i++) {
            f.bands[i] = Number(p.bands[i] ?? 0);
          }
        }
        this.hasLiveFrame = true;
      });

      window.__JUCE__.backend.addEventListener('paramsSync', (payload: unknown) => {
        if (!payload || typeof payload !== 'object') return;
        const p = payload as Record<string, unknown>;
        const next: Partial<VisualParams> = {};
        if (typeof p.subject === 'number') {
          next.subject = SUBJECT_LIST[Math.max(0, Math.min(SUBJECT_LIST.length - 1, Math.round(p.subject)))];
        }
        if (typeof p.palette === 'number') {
          next.palette = PALETTE_LIST[Math.max(0, Math.min(PALETTE_LIST.length - 1, Math.round(p.palette)))];
        }
        if (typeof p.asciiStyle === 'number') {
          next.asciiStyle = STYLE_LIST[Math.max(0, Math.min(STYLE_LIST.length - 1, Math.round(p.asciiStyle)))];
        }
        if (typeof p.cellSize === 'number') next.cellSize = p.cellSize;
        if (typeof p.reactivity === 'number') next.reactivity = p.reactivity;
        if (typeof p.colorReact === 'number') next.colorReact = p.colorReact;
        if (typeof p.reverbDepth === 'number') next.reverbDepth = p.reverbDepth;
        if (typeof p.ditherAmount === 'number') next.ditherAmount = p.ditherAmount;
        if (typeof p.bloomAmount === 'number') next.bloomAmount = p.bloomAmount;
        if (typeof p.scanlines === 'number') next.scanlines = p.scanlines;
        if (typeof p.invert === 'boolean') next.invert = p.invert;
        if (typeof p.invert === 'number') next.invert = p.invert >= 0.5;

        this.onParamSync?.(next);
      });

      // Notify C++ editor that JS listeners are mounted and ready for initial param sync
      window.__JUCE__.backend.emitEvent('uiReady', { ready: true });
    }
  }

  public isVstMode(): boolean {
    return this.active;
  }

  public hasReceivedFrame(): boolean {
    return this.hasLiveFrame;
  }

  public getLatestFeatures(): AudioFeatures {
    return this.latestFeatures;
  }

  public pushParamToDaw<K extends keyof VisualParams>(key: K, value: VisualParams[K]): void {
    if (!this.active || !window.__JUCE__?.backend) return;
    let numeric: number;
    if (key === 'subject') {
      numeric = SUBJECT_LIST.indexOf(value as VisualParams['subject']);
    } else if (key === 'palette') {
      numeric = PALETTE_LIST.indexOf(value as VisualParams['palette']);
    } else if (key === 'asciiStyle') {
      numeric = STYLE_LIST.indexOf(value as VisualParams['asciiStyle']);
    } else if (typeof value === 'boolean') {
      numeric = value ? 1 : 0;
    } else {
      numeric = Number(value);
    }
    window.__JUCE__.backend.emitEvent('setParam', { id: key, value: numeric });
  }
}
