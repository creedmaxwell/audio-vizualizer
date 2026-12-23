import './ui/styles.css';
import {
  AudioFeatures,
  ColorPalette,
  DEFAULT_PARAMS,
  PALETTE_LIST,
  STYLE_LIST,
  SUBJECT_LIST,
  VisualParams,
  VisualSubject,
  AsciiStyle,
  createEmptyFeatures,
} from './types';
import { AudioAnalyzer } from './audio/AudioAnalyzer';
import { FileAudioEngine } from './audio/FileAudioEngine';
import { DemoMode, DemoSynth } from './audio/DemoSynth';
import { VstBridge } from './bridge/VstBridge';
import { AsciiRenderer } from './renderer/AsciiRenderer';
import { ControlsHud } from './ui/Controls';

function main(): void {
  const canvas = document.getElementById('viz-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  const dropOverlay = document.getElementById('drop-overlay');
  if (!canvas || !hudRoot) {
    throw new Error('Missing root DOM elements');
  }

  const renderer = new AsciiRenderer(canvas);
  const params: VisualParams = { ...DEFAULT_PARAMS };

  // Optional URL query presets (great for OBS Browser Source or direct preset bookmarks)
  const qs = new URLSearchParams(window.location.search);
  const qSubj = qs.get('subject') as VisualSubject | null;
  if (qSubj && SUBJECT_LIST.includes(qSubj)) params.subject = qSubj;
  const qPal = qs.get('palette') as ColorPalette | null;
  if (qPal && PALETTE_LIST.includes(qPal)) params.palette = qPal;
  const qStyle = qs.get('style') as AsciiStyle | null;
  if (qStyle && STYLE_LIST.includes(qStyle)) params.asciiStyle = qStyle;
  if (qs.get('invert') === '1' || qs.get('invert') === 'true') params.invert = true;
  const qCell = Number(qs.get('cellSize'));
  if (Number.isFinite(qCell) && qCell >= 4 && qCell <= 16) params.cellSize = qCell;
  const hideHudInitially = qs.get('hud') === '0' || qs.get('hud') === 'false';

  // Subtle ambient breathing features when idle (before audio is dropped or DAW plays)
  const idleFeatures: AudioFeatures = createEmptyFeatures();

  let hud: ControlsHud;
  let audioCtx: AudioContext | null = null;
  let analyzer: AudioAnalyzer | null = null;
  let fileEngine: FileAudioEngine | null = null;
  let demoSynth: DemoSynth | null = null;

  const ensureWebAudio = (): {
    ctx: AudioContext;
    analyzer: AudioAnalyzer;
    fileEngine: FileAudioEngine;
    demoSynth: DemoSynth;
  } => {
    if (!audioCtx) {
      const AudioCtxCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtxCtor();
      analyzer = new AudioAnalyzer(audioCtx);
      fileEngine = new FileAudioEngine(audioCtx, analyzer.getInputNode(), (state) => {
        hud.syncTrackState(state);
      });
      demoSynth = new DemoSynth(audioCtx, analyzer.getInputNode());
    }
    return { ctx: audioCtx, analyzer: analyzer!, fileEngine: fileEngine!, demoSynth: demoSynth! };
  };

  const vstBridge = new VstBridge((partial) => {
    const prevSubject = params.subject;
    Object.assign(params, partial);
    if (params.subject !== prevSubject) {
      renderer.clearFeedback();
    }
    hud.syncParams(params);
  });

  const isVst = vstBridge.isVstMode();

  const handleParamChange = <K extends keyof VisualParams>(key: K, value: VisualParams[K]) => {
    if (key === 'subject' && value !== params.subject) {
      renderer.clearFeedback();
    }
    params[key] = value;
    hud.syncParams(params);
    vstBridge.pushParamToDaw(key, value);
  };

  const handleLoadFile = async (file: File) => {
    try {
      const { fileEngine: fe, demoSynth: ds } = ensureWebAudio();
      ds.stop();
      hud.syncDemoMode('off');
      await fe.loadFile(file);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not decode audio file';
      hud.showError(`AUDIO LOAD ERROR: ${msg}`);
    }
  };

  const handleDemoMode = async (mode: DemoMode) => {
    const { fileEngine: fe, demoSynth: ds } = ensureWebAudio();
    if (mode !== 'off') {
      fe.pause();
    }
    await ds.setMode(mode);
    hud.syncDemoMode(mode);
  };

  hud = new ControlsHud(hudRoot, params, isVst, {
    onParamChange: handleParamChange,
    onFileSelected: handleLoadFile,
    onTogglePlay: () => {
      if (!fileEngine) return;
      if (demoSynth && demoSynth.getMode() !== 'off') {
        demoSynth.stop();
        hud.syncDemoMode('off');
      }
      void fileEngine.togglePlay();
    },
    onSeek: (norm) => {
      void fileEngine?.seek(norm);
    },
    onVolumeChange: (v) => {
      fileEngine?.setVolume(v);
    },
    onToggleLoop: () => {
      if (!fileEngine) return;
      fileEngine.setLoop(!fileEngine.getState().loop);
    },
    onDemoMode: (mode) => {
      void handleDemoMode(mode);
    },
  });

  if (hideHudInitially) {
    hud.toggleHidden();
  }

  // Drag-and-drop audio files anywhere on window (Web Mode)
  if (!isVst && dropOverlay) {
    let dragCounter = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragCounter++;
      dropOverlay.classList.remove('hidden');
    });
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) {
        dropOverlay.classList.add('hidden');
      }
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragCounter = 0;
      dropOverlay.classList.add('hidden');
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        void handleLoadFile(file);
      }
    });
  }

  // Keyboard shortcuts (1-9, 0, -, = or ArrowLeft/ArrowRight to cycle all 12 visualizers!)
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const keyMap = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
    const mappedIdx = keyMap.indexOf(e.key);
    if (mappedIdx >= 0 && mappedIdx < SUBJECT_LIST.length) {
      handleParamChange('subject', SUBJECT_LIST[mappedIdx]);
    } else if (e.key === 'ArrowRight') {
      const next = (SUBJECT_LIST.indexOf(params.subject) + 1) % SUBJECT_LIST.length;
      handleParamChange('subject', SUBJECT_LIST[next]);
    } else if (e.key === 'ArrowLeft') {
      const prev = (SUBJECT_LIST.indexOf(params.subject) - 1 + SUBJECT_LIST.length) % SUBJECT_LIST.length;
      handleParamChange('subject', SUBJECT_LIST[prev]);
    } else if (e.key === 'h' || e.key === 'H') hud.toggleHidden();
    else if (e.key === 'i' || e.key === 'I') handleParamChange('invert', !params.invert);
    else if (e.code === 'Space' && !isVst) {
      e.preventDefault();
      if (fileEngine?.getState().loaded) {
        void fileEngine.togglePlay();
      } else if (demoSynth && demoSynth.getMode() !== 'off') {
        void handleDemoMode('off');
      } else {
        void handleDemoMode('dynamic');
      }
    }
  });

  window.addEventListener('resize', () => renderer.resize(params.cellSize));

  // Main 60fps animation loop with smoothed FPS tracker
  const startMs = performance.now();
  let lastFrameMs = startMs;
  let smoothFps = 60;
  const frame = (nowMs: number) => {
    const dtMs = Math.max(1, nowMs - lastFrameMs);
    lastFrameMs = nowMs;
    smoothFps = smoothFps * 0.9 + (1000 / dtMs) * 0.1;

    const timeSec = (nowMs - startMs) * 0.001;
    renderer.resize(params.cellSize);

    let features: AudioFeatures;
    if (isVst && vstBridge.hasReceivedFrame()) {
      features = vstBridge.getLatestFeatures();
    } else if (analyzer && (fileEngine?.getState().playing || (demoSynth && demoSynth.getMode() !== 'off'))) {
      features = analyzer.update(nowMs);
    } else {
      // Serene slow-breathing idle state before audio plays
      const breath = 0.5 + 0.5 * Math.sin(timeSec * 0.72);
      idleFeatures.isPlaying = false;
      idleFeatures.rms = 0.10 + breath * 0.06;
      idleFeatures.energy = 0.08 + breath * 0.05;
      idleFeatures.pace = 0.05;
      idleFeatures.impulse = Math.pow(Math.max(0, Math.sin(timeSec * 0.9)), 12) * 0.14;
      idleFeatures.bassImpulse = idleFeatures.impulse * 0.8;
      idleFeatures.midImpulse = idleFeatures.impulse * 0.45;
      idleFeatures.highImpulse = 0;
      idleFeatures.subBass = 0.10 + breath * 0.08;
      idleFeatures.bass = 0.12 + breath * 0.08;
      idleFeatures.lowMid = 0.10 + breath * 0.06;
      idleFeatures.mid = 0.11 + 0.05 * Math.sin(timeSec * 0.5);
      idleFeatures.highMid = 0.08 + 0.05 * Math.cos(timeSec * 0.6);
      idleFeatures.air = 0.06;
      idleFeatures.brightness = 0.36 + 0.06 * Math.sin(timeSec * 0.35);
      idleFeatures.roughness = 0.12;
      idleFeatures.warmth = 0.56;
      idleFeatures.reverbSpace = 0.20 + 0.07 * Math.sin(timeSec * 0.32);
      idleFeatures.decayTail = 0.18;
      idleFeatures.stereoWidth = 0.20;
      idleFeatures.stereoBalance = 0;
      for (let i = 0; i < 32; i++) {
        idleFeatures.bands[i] = 0.03 + 0.05 * Math.sin(timeSec * 0.9 + i * 0.35) * Math.exp(-i * 0.05);
      }
      features = idleFeatures;
    }

    renderer.render(timeSec, features, params);
    hud.updateLiveFrame(features, nowMs, smoothFps, fileEngine?.getState());

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

main();
