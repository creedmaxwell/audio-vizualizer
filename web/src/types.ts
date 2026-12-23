export type VisualSubject =
  | 'eye'
  | 'rose'
  | 'orb'
  | 'cymatics'
  | 'vortex'
  | 'sacred'
  | 'terrain'
  | 'waves'
  | 'cosmos'
  | 'grains'
  | 'glitch'
  | 'nebula';
export type AsciiStyle = 'auto' | 'classic' | 'halftone' | 'glitch';
export type ColorPalette = 'chroma' | 'neon' | 'crimson' | 'bone' | 'acid' | 'ultraviolet' | 'amber';

export const SUBJECT_LIST: VisualSubject[] = [
  'eye',
  'rose',
  'orb',
  'cymatics',
  'vortex',
  'sacred',
  'terrain',
  'waves',
  'cosmos',
  'grains',
  'glitch',
  'nebula',
];
export const PALETTE_LIST: ColorPalette[] = ['chroma', 'neon', 'crimson', 'bone', 'acid', 'ultraviolet', 'amber'];
export const STYLE_LIST: AsciiStyle[] = ['auto', 'classic', 'halftone', 'glitch'];

export interface AudioFeatures {
  rms: number;
  peak: number;
  isPlaying: boolean;

  // True Musical Energy & Tempo/Rhythmic Pace (distinguishes calm lofi vs intense drops!)
  energy: number;        // 0..1 un-overcompressed acoustic intensity
  pace: number;          // 0..1 rolling onset/flux activity pace (calm lofi ~0.12, hype drop ~0.85)

  // Musical Impulse (transients & groove)
  impulse: number;
  bassImpulse: number;
  midImpulse: number;
  highImpulse: number;

  // Frequency Bands (AGC normalized 0..1)
  subBass: number;
  bass: number;
  lowMid: number;
  mid: number;
  highMid: number;
  air: number;

  // Overall Timbre
  brightness: number;    // 0..1 log spectral centroid
  roughness: number;     // 0..1 spectral flatness (noisy/gritty vs pure)
  warmth: number;        // 0..1 low-frequency body ratio
  harmonicity: number;   // 0..1 tonal / melodic clarity

  // Reverb & Acoustic Space
  reverbSpace: number;   // 0..1 fused acoustic space / wetness estimate
  decayTail: number;     // 0..1 spectral bin decay persistence
  sustainFloor: number;  // 0..1 running energy floor-to-peak ratio
  stereoWidth: number;   // 0..1 L/R decorrelation + Side/Mid width
  stereoBalance: number; // -1..+1 L/R energy balance

  // 32 log-spaced spectrum bands (0..1)
  bands: number[];
}

export interface VisualParams {
  subject: VisualSubject;
  palette: ColorPalette;
  asciiStyle: AsciiStyle;
  cellSize: number;      // 6..18 px
  reactivity: number;    // 0.2..2.0
  colorReact: number;    // 0.0..1.5 frequency-driven color reactivity intensity
  reverbDepth: number;   // 0.0..1.5
  ditherAmount: number;  // 0.0..1.0
  bloomAmount: number;   // 0.0..1.2
  scanlines: number;     // 0.0..1.0
  invert: boolean;       // false = CRT glow on void, true = ink on bone paper
}

export const DEFAULT_PARAMS: VisualParams = {
  subject: 'eye',
  palette: 'chroma',
  asciiStyle: 'auto',
  cellSize: 6,
  reactivity: 1.1,
  colorReact: 1.05,
  reverbDepth: 1.0,
  ditherAmount: 0.65,
  bloomAmount: 0.72,
  scanlines: 0.16,
  invert: false,
};

export function createEmptyFeatures(): AudioFeatures {
  return {
    rms: 0,
    peak: 0,
    isPlaying: false,
    energy: 0.08,
    pace: 0.06,
    impulse: 0,
    bassImpulse: 0,
    midImpulse: 0,
    highImpulse: 0,
    subBass: 0,
    bass: 0,
    lowMid: 0,
    mid: 0,
    highMid: 0,
    air: 0,
    brightness: 0.35,
    roughness: 0.15,
    warmth: 0.5,
    harmonicity: 0.7,
    reverbSpace: 0.18,
    decayTail: 0.15,
    sustainFloor: 0.12,
    stereoWidth: 0.2,
    stereoBalance: 0,
    bands: new Array(32).fill(0),
  };
}
