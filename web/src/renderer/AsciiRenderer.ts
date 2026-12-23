import {
  AudioFeatures,
  PALETTE_LIST,
  STYLE_LIST,
  SUBJECT_LIST,
  VisualParams,
} from '../types';
import { createGlyphAtlasCanvas } from './GlyphAtlas';
import { FULLSCREEN_VERT } from './shaders/common.glsl';
import { SCENE_FRAG } from './shaders/scene.glsl';
import { FEEDBACK_FRAG } from './shaders/feedback.glsl';
import { ASCII_FRAG } from './shaders/ascii.glsl';

interface MrtFboTarget {
  fbo: WebGLFramebuffer;
  colorTex: WebGLTexture; // COLOR_ATTACHMENT0: RGB + accent
  metaTex: WebGLTexture;  // COLOR_ATTACHMENT1: lum, edge, angle, trail/halo
  width: number;
  height: number;
}

/**
 * Multi-pass Full-Color WebGL2 MRT ASCII Shader Engine:
 *  Pass 1: 3D Raymarched Subject (Eye / Blooming Rose / Iridescent Orb) -> MRT (colorTex + metaTex)
 *  Pass 2: Full-Color Reverb Persistence & Diffusion Ping-Pong -> MRT feedback[A/B]
 *  Pass 3: 4x4 Bayer Dither + Timbre ASCII + Directional Edges + Colored Neo Glow -> Canvas
 *
 * Drives all sculptural motion via monotonically integrated musical clocks (`motionTime`, `bloomOpen`)
 * so calm lofi tracks feel meditative and slow while high-energy drops come alive dynamically!
 */
export class AsciiRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly vao: WebGLVertexArrayObject;

  private readonly sceneProg: WebGLProgram;
  private readonly feedbackProg: WebGLProgram;
  private readonly asciiProg: WebGLProgram;

  private readonly atlasTex: WebGLTexture;
  private sceneFbo: MrtFboTarget | null = null;
  private feedbackA: MrtFboTarget | null = null;
  private feedbackB: MrtFboTarget | null = null;
  private ping = 0;

  private readonly sceneLoc: Record<string, WebGLUniformLocation | null> = {};
  private readonly fbLoc: Record<string, WebGLUniformLocation | null> = {};
  private readonly asciiLoc: Record<string, WebGLUniformLocation | null> = {};

  private width = 1;
  private height = 1;
  private dpr = 1;
  private lastCssW = 0;
  private lastCssH = 0;
  private lastCellSize = 0;
  private lastFboW = 0;
  private lastFboH = 0;

  // Monotonically integrated musical clocks (never jump backward when pace slows!)
  private motionTime = 0;
  private bloomFlow = 0;
  private bloomOpen = 0.45;
  private impulsePhase = 0;
  // Heavily smoothed envelopes for spatial geometry/sway so sharp snares never snap patterns!
  private smoothBrightness = 0.35;
  private smoothBalance = 0;
  private smoothReverb = 0.18;

  // Continuous + Kick-Ratcheted Cymatics/Waves engine (exact critically-damped 2nd-order spring = zero snap/skip!)
  private cymFlow = 0;
  private cymFlowVel = 0;
  private cymFlowTarget = 0;
  private cymKickCooldown = 0;
  private cymSnareCooldown = 0;
  private cymAngle = 0;
  private cymAngleVel = 0;
  private cymAngleTarget = 0;
  private cymPhase = 0;
  private cymPhaseVel = 0;
  private cymPhaseTarget = 0;
  private cymExcite = 0;
  private readonly cymW = [1, 0, 0, 0, 0, 0];

  // Frame-rate-independent peak-valley Schmitt triggers (works identically at 60/120/144Hz & 170+ BPM double-kicks!)
  private cymBassArmed = true;
  private cymImpArmed = true;
  private cymBassFallen = false;
  private cymImpFallen = false;
  private cymBassPeak = 0;
  private cymImpPeak = 0;
  private cymBassValley = 0;
  private cymImpValley = 0;
  private glitchImpArmed = true;
  private glitchHighArmed = true;

  // Clean beat-stepped architectural glitch seed (steps on impulses like Ryoji Ikeda, never 60Hz seizure!)
  private glitchStep = 0;
  private glitchCooldown = 0;

  private lastTimeSec = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error('WebGL2 is required for the ASCII visualizer.');
    }
    this.gl = gl;

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Failed to create VAO');
    this.vao = vao;

    this.sceneProg = this.createProgram(FULLSCREEN_VERT, SCENE_FRAG);
    this.feedbackProg = this.createProgram(FULLSCREEN_VERT, FEEDBACK_FRAG);
    this.asciiProg = this.createProgram(FULLSCREEN_VERT, ASCII_FRAG);

    this.cacheUniforms();
    this.atlasTex = this.uploadGlyphAtlas();
    this.resize();
  }

  private createShader(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Failed to create shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
      gl.deleteShader(shader);
      throw new Error(`Shader compilation failed:\n${log}`);
    }
    return shader;
  }

  private createProgram(vertSrc: string, fragSrc: string): WebGLProgram {
    const gl = this.gl;
    const vert = this.createShader(gl.VERTEX_SHADER, vertSrc);
    const frag = this.createShader(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram();
    if (!prog) throw new Error('Failed to create WebGL program');
    gl.attachShader(prog, vert);
    gl.attachShader(prog, frag);
    gl.linkProgram(prog);
    gl.deleteShader(vert);
    gl.deleteShader(frag);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'Unknown link error';
      gl.deleteProgram(prog);
      throw new Error(`Program link failed:\n${log}`);
    }
    return prog;
  }

  private cacheUniforms(): void {
    const gl = this.gl;
    const sceneNames = [
      'uResolution', 'uTime', 'uMotionTime', 'uBloomFlow', 'uBloomOpen', 'uSubject',
      'uRms', 'uEnergy', 'uPace', 'uImpulse', 'uBassImpulse', 'uMidImpulse',
      'uHighImpulse', 'uSubBass', 'uBass', 'uLowMid', 'uMid', 'uHighMid',
      'uAir', 'uBrightness', 'uSmoothBrightness', 'uRoughness', 'uWarmth',
      'uReverbSpace', 'uSmoothReverb', 'uStereoWidth', 'uStereoBalance',
      'uReactivity', 'uColorReact', 'uReverbDepth', 'uImpulsePhase',
      'uCymW0', 'uCymW1', 'uCymAngle', 'uCymPhase', 'uCymExcite', 'uGlitchStep',
    ];
    for (const name of sceneNames) {
      this.sceneLoc[name] = gl.getUniformLocation(this.sceneProg, name);
    }

    const fbNames = [
      'uSceneColorTex', 'uSceneMetaTex', 'uPrevColorTex', 'uPrevMetaTex',
      'uTexelSize', 'uMotionTime', 'uReverbSpace', 'uDecayTail',
      'uStereoWidth', 'uImpulse', 'uReverbDepth', 'uColorReact',
    ];
    for (const name of fbNames) {
      this.fbLoc[name] = gl.getUniformLocation(this.feedbackProg, name);
    }

    const asciiNames = [
      'uColorTex', 'uMetaTex', 'uAtlasTex', 'uResolution', 'uTime', 'uMotionTime',
      'uCellSize', 'uPalette', 'uAsciiStyle', 'uDitherAmount', 'uBloomAmount',
      'uScanlines', 'uInvert', 'uImpulse', 'uBassImpulse', 'uHighImpulse', 'uBass', 'uMid',
      'uHighMid', 'uAir', 'uBrightness', 'uRoughness', 'uWarmth', 'uReverbSpace',
      'uStereoWidth', 'uPace', 'uReactivity', 'uColorReact', 'uReverbDepth',
    ];
    for (const name of asciiNames) {
      this.asciiLoc[name] = gl.getUniformLocation(this.asciiProg, name);
    }
  }

  private uploadGlyphAtlas(): WebGLTexture {
    const gl = this.gl;
    const atlasCanvas = createGlyphAtlasCanvas();
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create glyph atlas texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  private createColorTex(width: number, height: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create FBO texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  private createMrtFbo(width: number, height: number): MrtFboTarget {
    const gl = this.gl;
    const colorTex = this.createColorTex(width, height);
    const metaTex = this.createColorTex(width, height);
    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error('Failed to create MRT FBO');

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, metaTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, colorTex, metaTex, width, height };
  }

  private destroyMrtFbo(target: MrtFboTarget | null): void {
    if (!target) return;
    this.gl.deleteFramebuffer(target.fbo);
    this.gl.deleteTexture(target.colorTex);
    this.gl.deleteTexture(target.metaTex);
  }

  public clearFeedback(): void {
    const gl = this.gl;
    for (const target of [this.feedbackA, this.feedbackB]) {
      if (!target) continue;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  public resize(cellSizeCss = 6): void {
    // Use viewport dimensions directly to avoid per-frame DOM getBoundingClientRect() reflows
    const cssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const cell = Math.max(4, Math.round(cellSizeCss));
    if (cssW === this.lastCssW && cssH === this.lastCssH && cell === this.lastCellSize && this.sceneFbo) {
      return;
    }
    this.lastCssW = cssW;
    this.lastCssH = cssH;
    this.lastCellSize = cell;

    // Cap DPR at 1.5: keeps glyphs razor-sharp on HiDPI displays while cutting 4K fillrate by 44%
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.floor(cssW * dpr));
    const h = Math.max(1, Math.floor(cssH * dpr));

    if (w !== this.width || h !== this.height) {
      this.dpr = dpr;
      this.width = w;
      this.height = h;
      this.canvas.width = w;
      this.canvas.height = h;
    }

    // Match offscreen raymarch & feedback FBOs 1:1 to the exact ASCII cell grid!
    // Each ASCII cell only samples 1 point, so matching grid resolution eliminates 85-95%
    // of wasted offscreen rays while preserving 100% of per-cell visual sharpness.
    const gridW = Math.ceil(cssW / cell);
    const gridH = Math.ceil(cssH / cell);
    const aspect = cssW / Math.max(1, cssH);
    let fboW = Math.max(140, Math.min(400, gridW));
    let fboH = Math.max(96, Math.min(260, gridH));
    if (gridW > 400 || gridH > 260) {
      if (aspect >= 400 / 260) {
        fboW = 400;
        fboH = Math.max(96, Math.round(400 / aspect));
      } else {
        fboH = 260;
        fboW = Math.max(140, Math.round(260 * aspect));
      }
    }

    if (fboW === this.lastFboW && fboH === this.lastFboH && this.sceneFbo) {
      return;
    }

    this.lastFboW = fboW;
    this.lastFboH = fboH;
    this.destroyMrtFbo(this.sceneFbo);
    this.destroyMrtFbo(this.feedbackA);
    this.destroyMrtFbo(this.feedbackB);

    this.sceneFbo = this.createMrtFbo(fboW, fboH);
    this.feedbackA = this.createMrtFbo(fboW, fboH);
    this.feedbackB = this.createMrtFbo(fboW, fboH);
  }

  public render(timeSec: number, audio: AudioFeatures, params: VisualParams): void {
    const gl = this.gl;
    if (!this.sceneFbo || !this.feedbackA || !this.feedbackB) return;

    const dt = this.lastTimeSec > 0 ? Math.min(0.05, Math.max(0.001, timeSec - this.lastTimeSec)) : 1 / 60;
    this.lastTimeSec = timeSec;

    // Pace-matched monotonic motion clock:
    //  - Slow calm lofi (pace ~0.12): motionSpeed ~0.06x (meditative, unhurried, serene!)
    //  - Mid groove (pace ~0.45):      motionSpeed ~0.35x (smooth hypnotic flow)
    //  - Energetic drop (pace ~0.85):  motionSpeed ~0.95x+ (surges dynamically!)
    const pace = Math.max(0, Math.min(1, audio.pace));
    const energy = Math.max(0, Math.min(1, audio.energy));
    const motionSpeed = 0.045 + pace * pace * 0.72 + energy * 0.16 + audio.impulse * 0.34 * pace;
    this.motionTime += dt * motionSpeed;

    // Continuous endless blooming flow clock (always gently unfurling like underwater silk,
    // surging organically with energy, reverb swells & musical hits!)
    const bloomFlowSpeed = 0.11 + pace * pace * 0.42 + energy * 0.18 + audio.reverbSpace * 0.08 + audio.impulse * 0.30;
    this.bloomFlow += dt * bloomFlowSpeed;

    // Smooth musical bloom swell envelope
    const targetBloom = Math.max(
      0.15,
      Math.min(1.0, 0.25 + energy * 0.48 + audio.reverbSpace * 0.24 + audio.bass * 0.18 + Math.sin(this.motionTime * 0.7) * 0.08)
    );
    const bloomRate = targetBloom > this.bloomOpen ? 1 - Math.exp(-dt * 2.2) : 1 - Math.exp(-dt * 0.9);
    this.bloomOpen += (targetBloom - this.bloomOpen) * bloomRate;

    // Impulse ripple phase only advances meaningfully when transients occur
    this.impulsePhase += dt * (0.08 + audio.impulse * 2.4 + audio.bassImpulse * 1.2);

    // Slow, silky envelopes (~1.2s time constant) for spatial geometry, mode crossfades & camera pan
    // Prevents sharp percussive bursts (like a lofi snare) from snapping or teleporting patterns!
    const slowAlpha = 1 - Math.exp(-dt * 1.15);
    const panAlpha = 1 - Math.exp(-dt * 2.0);
    this.smoothBrightness += (audio.brightness - this.smoothBrightness) * slowAlpha;
    this.smoothReverb += (audio.reverbSpace - this.smoothReverb) * slowAlpha;
    this.smoothBalance += (audio.stereoBalance - this.smoothBalance) * panAlpha;

    // Continuous + Permanent Kick-Ratcheted Cymatics Controller:
    // 1. Continuously morphs through all 6 Chladni eigenmodes, orientation & standing phase
    //    at a calm pace-matched flow speed so the pattern is always organically evolving.
    // 2. Every kick (or strong musical impulse) permanently surges the pattern forward to a new
    //    harmonic position & angle — and continuous evolution resumes FROM that new spot (never reverts!).
    const flowDrift = 0.16 + pace * pace * 0.44 + energy * 0.22 + audio.reverbSpace * 0.07;
    this.cymFlowTarget += dt * flowDrift;
    this.cymAngleTarget += dt * (0.04 + pace * pace * 0.12 + energy * 0.045);
    this.cymPhaseTarget += dt * (0.45 + pace * pace * 1.10 + energy * 0.45);

    // Reconstruct energy-independent transient sharpness per band:
    // Kicks & snares have INDEPENDENT cooldowns so a snare roll or hi-hat roll right before a kick
    // NEVER blocks or steals the kick trigger!
    const energyGain = 0.18 + Math.pow(energy, 1.05) * 1.15;
    const hatGain = 0.32 + Math.pow(energy, 0.92) * 0.94;
    const rawBassEst = Math.min(1.0, audio.bassImpulse / energyGain);
    const rawMidEst = Math.min(1.0, audio.midImpulse / energyGain);
    const rawImpEst = Math.min(1.0, audio.impulse / energyGain);
    const rawHighEst = Math.min(1.0, audio.highImpulse / hatGain);

    this.cymKickCooldown = Math.max(0, this.cymKickCooldown - dt);
    this.cymSnareCooldown = Math.max(0, this.cymSnareCooldown - dt);
    // Frame-rate-independent peak-valley Schmitt triggers (separate kick vs snare channels!)
    if (!this.cymBassArmed) {
      if (!this.cymBassFallen) {
        if (rawBassEst > this.cymBassPeak) {
          this.cymBassPeak = rawBassEst;
          this.cymBassValley = rawBassEst;
        } else if (rawBassEst < this.cymBassPeak - 0.16 || rawBassEst < 0.18) {
          this.cymBassFallen = true;
          this.cymBassValley = rawBassEst;
        }
      }
      if (this.cymBassFallen) {
        if (rawBassEst < this.cymBassValley) this.cymBassValley = rawBassEst;
        if (rawBassEst < 0.18 || rawBassEst > this.cymBassValley + 0.24) this.cymBassArmed = true;
      }
    }
    if (!this.cymImpArmed) {
      if (!this.cymImpFallen) {
        if (rawMidEst > this.cymImpPeak) {
          this.cymImpPeak = rawMidEst;
          this.cymImpValley = rawMidEst;
        } else if (rawMidEst < this.cymImpPeak - 0.18 || rawMidEst < 0.20) {
          this.cymImpFallen = true;
          this.cymImpValley = rawMidEst;
        }
      }
      if (this.cymImpFallen) {
        if (rawMidEst < this.cymImpValley) this.cymImpValley = rawMidEst;
        if (rawMidEst < 0.20 || rawMidEst > this.cymImpValley + 0.26) this.cymImpArmed = true;
      }
    }

    const freshKick = audio.isPlaying && this.cymKickCooldown <= 0 && this.cymBassArmed && rawBassEst > 0.28;
    // Snare/mid accents only fire when a kick didn't JUST fire, and NEVER block an incoming kick!
    const freshSnare = audio.isPlaying && !freshKick && this.cymSnareCooldown <= 0 && this.cymKickCooldown <= 0.04 && this.cymImpArmed && rawMidEst > 0.44;

    if (freshKick) {
      this.cymBassArmed = false;
      this.cymBassFallen = false;
      this.cymBassPeak = rawBassEst;
      this.cymBassValley = rawBassEst;
      this.cymKickCooldown = 0.12;
      const kickPower = Math.max(audio.bassImpulse, audio.impulse);
      this.cymFlowTarget = Math.min(this.cymFlowTarget + 0.72 + kickPower * 0.68, this.cymFlow + 1.60);
      this.cymAngleTarget = Math.min(this.cymAngleTarget + 0.09 + kickPower * 0.13, this.cymAngle + 0.28);
      this.cymPhaseTarget = Math.min(this.cymPhaseTarget + 0.88 + kickPower * 0.85, this.cymPhase + 1.90);
      this.cymExcite = Math.min(1.0, 0.44 + kickPower * 0.72);
    } else if (freshSnare) {
      this.cymImpArmed = false;
      this.cymImpFallen = false;
      this.cymImpPeak = rawMidEst;
      this.cymImpValley = rawMidEst;
      this.cymSnareCooldown = 0.16;
      const snarePower = audio.midImpulse;
      // Snare accents give a crisp secondary morph without blocking the next kick!
      this.cymFlowTarget = Math.min(this.cymFlowTarget + 0.36 + snarePower * 0.42, this.cymFlow + 1.45);
      this.cymAngleTarget = Math.min(this.cymAngleTarget + 0.05 + snarePower * 0.07, this.cymAngle + 0.22);
      this.cymPhaseTarget = Math.min(this.cymPhaseTarget + 0.48 + snarePower * 0.55, this.cymPhase + 1.75);
      this.cymExcite = Math.min(1.0, Math.max(this.cymExcite, 0.32 + snarePower * 0.55));
    }

    // Exact closed-form critically-damped 2nd-order spring (snappy ~210ms settle, C1-smooth, zero overshoot/snap!)
    const stepSpring = (val: number, vel: number, target: number, omega: number): [number, number] => {
      const x0 = val - target;
      const e = Math.exp(-omega * dt);
      const c2 = vel + omega * x0;
      return [target + (x0 + c2 * dt) * e, (vel - omega * c2 * dt) * e];
    };
    [this.cymFlow, this.cymFlowVel] = stepSpring(this.cymFlow, this.cymFlowVel, this.cymFlowTarget, 17.5);
    [this.cymAngle, this.cymAngleVel] = stepSpring(this.cymAngle, this.cymAngleVel, this.cymAngleTarget, 16.0);
    [this.cymPhase, this.cymPhaseVel] = stepSpring(this.cymPhase, this.cymPhaseVel, this.cymPhaseTarget, 18.0);
    this.cymExcite *= Math.exp(-dt * 7.2);

    // Map continuous monotonic cymFlow smoothly across all 6 eigenmodes with C1-continuous overtone blending
    // (blends BOTH primary and overtone pairs with smoothstep so crossing integers NEVER snaps!)
    const cyclePos = ((this.cymFlow % 6) + 6) % 6;
    const i0 = Math.floor(cyclePos) % 6;
    const i1 = (i0 + 1) % 6;
    const iOver0 = (i0 + 3) % 6;
    const iOver1 = (i1 + 3) % 6;
    const frac = cyclePos - Math.floor(cyclePos);
    const blend = frac * frac * (3 - 2 * frac); // C1 smoothstep
    const overtoneW = 0.12 * (0.5 + 0.5 * Math.sin(this.cymFlow * 0.75 + this.smoothBrightness * 2.0));
    const mainScale = 1.0 - overtoneW;

    for (let i = 0; i < 6; i++) this.cymW[i] = 0;
    this.cymW[i0] += (1 - blend) * mainScale;
    this.cymW[i1] += blend * mainScale;
    this.cymW[iOver0] += (1 - blend) * overtoneW;
    this.cymW[iOver1] += blend * overtoneW;

    // Beat-quantized architectural step for GLITCH / DATAMATRIX (frame-rate-independent Schmitt trigger!)
    this.glitchCooldown = Math.max(0, this.glitchCooldown - dt);
    if (!this.glitchImpArmed && rawImpEst < 0.16) this.glitchImpArmed = true;
    if (!this.glitchHighArmed && rawHighEst < 0.16) this.glitchHighArmed = true;
    const freshGlitchImp = this.glitchImpArmed && rawImpEst > 0.34;
    const freshGlitchHigh = this.glitchHighArmed && rawHighEst > 0.34;
    if (audio.isPlaying && (freshGlitchImp || freshGlitchHigh) && this.glitchCooldown <= 0) {
      if (freshGlitchImp) this.glitchImpArmed = false;
      if (freshGlitchHigh) this.glitchHighArmed = false;
      this.glitchStep += 1;
      this.glitchCooldown = 0.15;
    }

    const subjectIdx = Math.max(0, SUBJECT_LIST.indexOf(params.subject));
    const paletteIdx = Math.max(0, PALETTE_LIST.indexOf(params.palette));
    const styleIdx = Math.max(0, STYLE_LIST.indexOf(params.asciiStyle));

    gl.bindVertexArray(this.vao);

    // --- PASS 1: 3D Raymarched Subject -> MRT sceneFbo ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo.fbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, this.sceneFbo.width, this.sceneFbo.height);
    gl.useProgram(this.sceneProg);

    gl.uniform2f(this.sceneLoc.uResolution, this.sceneFbo.width, this.sceneFbo.height);
    gl.uniform1f(this.sceneLoc.uTime, timeSec);
    gl.uniform1f(this.sceneLoc.uMotionTime, this.motionTime);
    gl.uniform1f(this.sceneLoc.uBloomFlow, this.bloomFlow);
    gl.uniform1f(this.sceneLoc.uBloomOpen, this.bloomOpen);
    gl.uniform1i(this.sceneLoc.uSubject, subjectIdx);
    gl.uniform1f(this.sceneLoc.uRms, audio.rms);
    gl.uniform1f(this.sceneLoc.uEnergy, audio.energy);
    gl.uniform1f(this.sceneLoc.uPace, audio.pace);
    gl.uniform1f(this.sceneLoc.uImpulse, audio.impulse);
    gl.uniform1f(this.sceneLoc.uBassImpulse, audio.bassImpulse);
    gl.uniform1f(this.sceneLoc.uMidImpulse, audio.midImpulse);
    gl.uniform1f(this.sceneLoc.uHighImpulse, audio.highImpulse);
    gl.uniform1f(this.sceneLoc.uSubBass, audio.subBass);
    gl.uniform1f(this.sceneLoc.uBass, audio.bass);
    gl.uniform1f(this.sceneLoc.uLowMid, audio.lowMid);
    gl.uniform1f(this.sceneLoc.uMid, audio.mid);
    gl.uniform1f(this.sceneLoc.uHighMid, audio.highMid);
    gl.uniform1f(this.sceneLoc.uAir, audio.air);
    gl.uniform1f(this.sceneLoc.uBrightness, audio.brightness);
    gl.uniform1f(this.sceneLoc.uSmoothBrightness, this.smoothBrightness);
    gl.uniform1f(this.sceneLoc.uRoughness, audio.roughness);
    gl.uniform1f(this.sceneLoc.uWarmth, audio.warmth);
    gl.uniform1f(this.sceneLoc.uReverbSpace, audio.reverbSpace);
    gl.uniform1f(this.sceneLoc.uSmoothReverb, this.smoothReverb);
    gl.uniform1f(this.sceneLoc.uStereoWidth, audio.stereoWidth);
    gl.uniform1f(this.sceneLoc.uStereoBalance, this.smoothBalance);
    gl.uniform1f(this.sceneLoc.uReactivity, params.reactivity);
    gl.uniform1f(this.sceneLoc.uColorReact, params.colorReact);
    gl.uniform1f(this.sceneLoc.uReverbDepth, params.reverbDepth);
    gl.uniform1f(this.sceneLoc.uImpulsePhase, this.impulsePhase);
    gl.uniform4f(this.sceneLoc.uCymW0, this.cymW[0], this.cymW[1], this.cymW[2], this.cymW[3]);
    gl.uniform2f(this.sceneLoc.uCymW1, this.cymW[4], this.cymW[5]);
    gl.uniform1f(this.sceneLoc.uCymAngle, this.cymAngle);
    gl.uniform1f(this.sceneLoc.uCymPhase, this.cymPhase);
    gl.uniform1f(this.sceneLoc.uCymExcite, this.cymExcite);
    gl.uniform1f(this.sceneLoc.uGlitchStep, this.glitchStep);

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // --- PASS 2: Full-Color Reverb Persistence MRT Ping-Pong ---
    const readFb = this.ping === 0 ? this.feedbackA : this.feedbackB;
    const writeFb = this.ping === 0 ? this.feedbackB : this.feedbackA;

    gl.bindFramebuffer(gl.FRAMEBUFFER, writeFb.fbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, writeFb.width, writeFb.height);
    gl.useProgram(this.feedbackProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneFbo.colorTex);
    gl.uniform1i(this.fbLoc.uSceneColorTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneFbo.metaTex);
    gl.uniform1i(this.fbLoc.uSceneMetaTex, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, readFb.colorTex);
    gl.uniform1i(this.fbLoc.uPrevColorTex, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, readFb.metaTex);
    gl.uniform1i(this.fbLoc.uPrevMetaTex, 3);

    gl.uniform2f(this.fbLoc.uTexelSize, 1 / writeFb.width, 1 / writeFb.height);
    gl.uniform1f(this.fbLoc.uMotionTime, this.motionTime);
    gl.uniform1f(this.fbLoc.uReverbSpace, audio.reverbSpace);
    gl.uniform1f(this.fbLoc.uDecayTail, audio.decayTail);
    gl.uniform1f(this.fbLoc.uStereoWidth, audio.stereoWidth);
    gl.uniform1f(this.fbLoc.uImpulse, audio.impulse);
    gl.uniform1f(this.fbLoc.uReverbDepth, params.reverbDepth);
    gl.uniform1f(this.fbLoc.uColorReact, params.colorReact);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.ping = 1 - this.ping;

    // --- PASS 3: Pixelated ASCII + Bayer Dither + Colored Neo Glow -> Screen ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.asciiProg);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, writeFb.colorTex);
    gl.uniform1i(this.asciiLoc.uColorTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, writeFb.metaTex);
    gl.uniform1i(this.asciiLoc.uMetaTex, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(this.asciiLoc.uAtlasTex, 2);

    gl.uniform2f(this.asciiLoc.uResolution, this.width, this.height);
    gl.uniform1f(this.asciiLoc.uTime, timeSec);
    gl.uniform1f(this.asciiLoc.uMotionTime, this.motionTime);
    gl.uniform1f(this.asciiLoc.uCellSize, Math.max(3.5, params.cellSize * this.dpr));
    gl.uniform1i(this.asciiLoc.uPalette, paletteIdx);
    gl.uniform1i(this.asciiLoc.uAsciiStyle, styleIdx);
    gl.uniform1f(this.asciiLoc.uDitherAmount, params.ditherAmount);
    gl.uniform1f(this.asciiLoc.uBloomAmount, params.bloomAmount);
    gl.uniform1f(this.asciiLoc.uScanlines, params.scanlines);
    gl.uniform1f(this.asciiLoc.uInvert, params.invert ? 1.0 : 0.0);
    gl.uniform1f(this.asciiLoc.uImpulse, audio.impulse);
    gl.uniform1f(this.asciiLoc.uBassImpulse, audio.bassImpulse);
    gl.uniform1f(this.asciiLoc.uHighImpulse, audio.highImpulse);
    gl.uniform1f(this.asciiLoc.uBass, audio.bass);
    gl.uniform1f(this.asciiLoc.uMid, audio.mid);
    gl.uniform1f(this.asciiLoc.uHighMid, audio.highMid);
    gl.uniform1f(this.asciiLoc.uAir, audio.air);
    gl.uniform1f(this.asciiLoc.uBrightness, audio.brightness);
    gl.uniform1f(this.asciiLoc.uRoughness, audio.roughness);
    gl.uniform1f(this.asciiLoc.uWarmth, audio.warmth);
    gl.uniform1f(this.asciiLoc.uReverbSpace, audio.reverbSpace);
    gl.uniform1f(this.asciiLoc.uStereoWidth, audio.stereoWidth);
    gl.uniform1f(this.asciiLoc.uPace, audio.pace);
    gl.uniform1f(this.asciiLoc.uReactivity, params.reactivity);
    gl.uniform1f(this.asciiLoc.uColorReact, params.colorReact);
    gl.uniform1f(this.asciiLoc.uReverbDepth, params.reverbDepth);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  public dispose(): void {
    const gl = this.gl;
    this.destroyMrtFbo(this.sceneFbo);
    this.destroyMrtFbo(this.feedbackA);
    this.destroyMrtFbo(this.feedbackB);
    gl.deleteTexture(this.atlasTex);
    gl.deleteProgram(this.sceneProg);
    gl.deleteProgram(this.feedbackProg);
    gl.deleteProgram(this.asciiProg);
    gl.deleteVertexArray(this.vao);
  }
}
