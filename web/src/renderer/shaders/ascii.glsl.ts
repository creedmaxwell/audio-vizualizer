import { NOISE_GLSL } from './common.glsl';

export const ASCII_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uColorTex;   // Feedback-processed full RGB + accent
uniform sampler2D uMetaTex;    // Feedback-processed lum, edge, angle, trailEnergy
uniform sampler2D uAtlasTex;   // 32x4 high-detail glyph bitmap atlas
uniform vec2 uResolution;
uniform float uTime;
uniform float uMotionTime;

// Visual parameters
uniform float uCellSize;       // pixel size of each ASCII cell
uniform int uPalette;          // 0=chroma, 1=neon, 2=crimson, 3=bone, 4=acid, 5=ultraviolet, 6=amber
uniform int uAsciiStyle;       // 0=auto(timbre), 1=classic, 2=halftone, 3=glitch
uniform float uDitherAmount;   // 0..1 ordered 4x4 Bayer dithering
uniform float uBloomAmount;    // 0..1.2 dual-radius colored Neo Glow / CRT bloom
uniform float uScanlines;      // 0..1 scanline intensity
uniform float uInvert;         // 0=CRT glow on void, 1=ink on archival bone paper

// Audio reactivity
uniform float uImpulse;
uniform float uBassImpulse;
uniform float uHighImpulse;
uniform float uBass;
uniform float uMid;
uniform float uHighMid;
uniform float uAir;
uniform float uBrightness;
uniform float uRoughness;
uniform float uWarmth;
uniform float uReverbSpace;
uniform float uStereoWidth;
uniform float uPace;
uniform float uReactivity;
uniform float uColorReact;
uniform float uReverbDepth;

${NOISE_GLSL}

// Classic 4x4 Bayer ordered dithering threshold in [-0.5, +0.5]
float bayer4(vec2 p) {
  ivec2 ip = ivec2(mod(p, 4.0));
  int idx = ip.y * 4 + ip.x;
  const float M[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (M[idx] / 16.0) - 0.5;
}

float sampleGlyph(int col, int row, vec2 cellUv) {
  vec2 padUv = clamp(cellUv, 0.035, 0.965);
  vec2 atlasUv = vec2(
    (float(col) + padUv.x) / 32.0,
    (float(row) + (1.0 - padUv.y)) / 4.0
  );
  // Crisp character contrast so dense micro-ASCII glyphs stay razor-sharp inside Neo Glow
  float raw = texture(uAtlasTex, atlasUv).r;
  return smoothstep(0.16, 0.80, raw);
}

void getThemedPalette(int id, out vec3 bg, out vec3 lowCol, out vec3 midCol, out vec3 highCol, out vec3 accentCol) {
  if (id == 1) {
    // 1: Neon Synthwave / Dither Boy (obsidian + blazing hot pink + electric cyan + acid gold)
    bg        = vec3(0.014, 0.010, 0.024);
    lowCol    = vec3(0.32, 0.06, 0.52);
    midCol    = mix(vec3(1.00, 0.14, 0.58), vec3(0.16, 0.92, 1.00), clamp(uHighMid * 0.8 + uAir * 0.6, 0.0, 1.0));
    highCol   = vec3(0.96, 0.98, 1.00);
    accentCol = mix(vec3(0.14, 0.96, 1.00), vec3(1.00, 0.86, 0.24), clamp(uBass * 0.7, 0.0, 1.0));
  } else if (id == 2) {
    // 2: Crimson Velvet (gothic blood-red & ivory)
    bg        = vec3(0.020, 0.008, 0.012);
    lowCol    = vec3(0.42, 0.04, 0.10);
    midCol    = vec3(0.92, 0.15, 0.24);
    highCol   = vec3(1.00, 0.88, 0.84);
    accentCol = vec3(1.00, 0.34, 0.42);
  } else if (id == 4) {
    // 4: Phosphor Acid (Matrix / Terminal emerald & lime)
    bg        = vec3(0.010, 0.020, 0.014);
    lowCol    = vec3(0.07, 0.34, 0.16);
    midCol    = vec3(0.24, 0.90, 0.42);
    highCol   = vec3(0.84, 1.00, 0.84);
    accentCol = vec3(0.54, 1.00, 0.32);
  } else if (id == 5) {
    // 5: Ultraviolet Ghost (cyber indigo / violet / cyan)
    bg        = vec3(0.012, 0.010, 0.032);
    lowCol    = vec3(0.20, 0.12, 0.58);
    midCol    = vec3(0.50, 0.52, 1.00);
    highCol   = vec3(0.86, 0.98, 1.00);
    accentCol = vec3(0.26, 0.94, 1.00);
  } else if (id == 6) {
    // 6: Thermal Amber (vintage P3 amber CRT)
    bg        = vec3(0.022, 0.014, 0.006);
    lowCol    = vec3(0.44, 0.20, 0.03);
    midCol    = vec3(0.96, 0.56, 0.10);
    highCol   = vec3(1.00, 0.94, 0.74);
    accentCol = vec3(1.00, 0.74, 0.22);
  } else {
    // 0 (Chroma bg) & 3 (Bone monochrome silver/white on pitch obsidian)
    bg        = vec3(0.014, 0.015, 0.020);
    lowCol    = vec3(0.28, 0.30, 0.35);
    midCol    = vec3(0.76, 0.78, 0.82);
    highCol   = vec3(0.98, 0.99, 1.00);
    accentCol = vec3(0.84, 0.94, 1.00);
  }
}

void main() {
  vec2 fragCoord = vUv * uResolution;
  vec2 cellCoord = floor(fragCoord / uCellSize);
  vec2 cellUv = fract(fragCoord / uCellSize);
  vec2 gridCount = uResolution / uCellSize;
  vec2 sampleUv = (cellCoord + 0.5) / gridCount;

  // Horizontal glitch tear ONLY in explicit GLITCH glyph mode (never jars smooth patterns on a clean snare!)
  if (uAsciiStyle == 3) {
    float glitchProb = smoothstep(0.42, 0.90, uRoughness) * uImpulse * uReactivity * (0.25 + uPace * 0.75);
    if (glitchProb > 0.14) {
      float rowRand = hash12(vec2(cellCoord.y, floor(uTime * 16.0)));
      if (rowRand > 1.0 - glitchProb * 0.24) {
        sampleUv.x += (rowRand - 0.5) * 0.032 * glitchProb;
      }
    }
  }

  // Authentic Dither Boy / CRT RGB chromatic split on bass hits & wide stereo reverb
  float caAmt = (uStereoWidth * 0.0036 * uReverbSpace + uBassImpulse * 0.0048 * (0.4 + uPace * 0.6)) * uReactivity;
  vec4 colCenter = texture(uColorTex, sampleUv);
  vec4 meta      = texture(uMetaTex, sampleUv);

  vec3 sceneRgb = colCenter.rgb;
  if (caAmt > 0.0005) {
    float rSplit = texture(uColorTex, sampleUv + vec2(caAmt, 0.0)).r;
    float bSplit = texture(uColorTex, sampleUv - vec2(caAmt, 0.0)).b;
    sceneRgb = vec3(
      mix(colCenter.r, rSplit, 0.75),
      colCenter.g,
      mix(colCenter.b, bSplit, 0.75)
    );
  }

  float lum = meta.r;
  float edge = meta.g;
  float angleNorm = meta.b;
  float emberMask = meta.a;
  float accent = colCenter.a;

  // Ordered 4x4 Bayer dithering calibrated for 32-level micro-ASCII shading
  float dither = bayer4(cellCoord) * uDitherAmount * 0.13;
  float ditheredLum = clamp(lum + dither, 0.0, 1.0);

  // Select glyph ramp row from style or automatically from Timbre!
  int row = 1;
  if (uAsciiStyle == 2) {
    row = 0; // Halftone Dots
  } else if (uAsciiStyle == 3) {
    row = 2; // Gritty Glitch
  } else if (uAsciiStyle == 0) {
    float gritScore = uRoughness * 0.85 + uBrightness * 0.22 + uImpulse * 0.16 * uPace;
    float cellBias = bayer4(cellCoord * 0.5) * 0.22;
    if (gritScore + cellBias > 0.56) {
      row = 2;
    } else if (gritScore + cellBias < 0.24) {
      row = 0;
    } else {
      row = 1;
    }
  }

  int col = clamp(int(floor(ditheredLum * 31.999)), 0, 31);
  float glyphMask = 0.0;
  bool isMistCell = false;
  float mistHuePick = 0.0;

  // --- ASCII EMBER DISINTEGRATION SCATTER ---
  // Crumbling outer rose petals & drifting ash fracture into twinkling micro-sparks (* + : ~ ^ .)
  // with organic per-cell dropout instead of staying heavy solid blocks!
  bool scatteredAsh = false;
  if (emberMask > 0.22 && lum > 0.03) {
    float scatterPhase = floor(uMotionTime * 8.0 + uTime * 2.5);
    float cellRnd = hash12(cellCoord * 1.17 + vec2(scatterPhase * 0.37, scatterPhase * 0.71));
    float dissolveStrength = smoothstep(0.22, 0.92, emberMask);
    // Faint outer ash trails disperse into sparse floating dust characters
    float keepProb = mix(1.0, clamp(lum * 1.35 + 0.12, 0.14, 0.92), dissolveStrength);
    if (cellRnd > keepProb) {
      scatteredAsh = true;
      glyphMask = 0.0;
    } else if (cellRnd < dissolveStrength * 0.82 && lum < 0.78) {
      scatteredAsh = true;
      float twinkle = 0.5 + 0.5 * sin(uTime * 5.0 + cellRnd * 140.0);
      int ashGlyph = 8 + int(floor(fract(cellRnd * 17.3 + twinkle * 0.25) * 7.99));
      glyphMask = sampleGlyph(ashGlyph, 3, cellUv) * (0.45 + 0.55 * twinkle);
    }
  }

  if (scatteredAsh) {
    // Already rendered as twinkling disintegration ash (or eroded to void)
  } else if (edge > 0.54 && lum > 0.16 && lum < 0.86 && uAsciiStyle != 2) {
    // Directional Contour Edge ASCII Override (- / | \) for sharp 3D silhouettes
    float angRad = (angleNorm - 0.5) * 6.2831853;
    float oct = mod(floor((angRad + 6.6758844) / 0.78539816), 4.0);
    int dirIdx = clamp(int(oct), 0, 3);
    int edgeCol = dirIdx + (lum > 0.54 ? 4 : 0);
    glyphMask = sampleGlyph(edgeCol, 3, cellUv);
  } else if (col > 0) {
    glyphMask = sampleGlyph(col, row, cellUv);
  } else {
    // Floating Reverb Mist / Pollen particles drifting calmly upward in negative space
    float space = clamp(uReverbSpace * uReverbDepth, 0.0, 1.35);
    if (space > 0.20) {
      vec2 mistCell = cellCoord - vec2(0.0, floor(uMotionTime * 3.4 + uTime * 0.7));
      float h = hash12(mistCell * 0.73 + 11.3);
      float density = smoothstep(0.20, 1.0, space) * 0.036;
      if (h > 1.0 - density) {
        float twinkle = 0.5 + 0.5 * sin(uTime * 2.6 + h * 180.0);
        int mistGlyph = 8 + int(floor(fract(h * 13.7 + twinkle * 0.35) * 7.99));
        glyphMask = sampleGlyph(mistGlyph, 3, cellUv) * (0.30 + 0.55 * twinkle) * smoothstep(0.20, 0.85, space);
        isMistCell = true;
        mistHuePick = fract(h * 19.7);
      }
    }
  }

  // --- DEDICATED HI-HAT CRYSTALLINE MICRO-GLINT SPARKS ---
  // Every crisp hi-hat / shaker transient ignites electric metallic glints (* + : ^) along bright
  // contours and highlights — razor-sharp, short-lived, and never cluttering silent negative space!
  float hatPunch = clamp(uHighImpulse * (0.55 + uReactivity * 0.55), 0.0, 1.35);
  float hatGlintMask = 0.0;
  if (hatPunch > 0.08 && (lum > 0.08 || edge > 0.20)) {
    float hatTick = floor(uTime * 24.0);
    float sparkRnd = hash12(cellCoord * 1.41 + vec2(hatTick * 0.61, hatTick * 1.13));
    float edgeZone = clamp(edge * 0.95 + smoothstep(0.32, 0.92, lum) * 0.75, 0.0, 1.0);
    float sparkChance = hatPunch * edgeZone * 0.24;
    if (sparkRnd > 1.0 - sparkChance) {
      int sparkGlyph = 8 + int(floor(fract(sparkRnd * 37.3) * 7.99));
      float glintG = sampleGlyph(sparkGlyph, 3, cellUv);
      glyphMask = max(glyphMask, glintG);
      hatGlintMask = clamp(hatPunch * (0.75 + 0.45 * edgeZone), 0.0, 1.25) * glintG;
    }
  }

  // --- COLOR RESOLUTION: Spectral Per-Cell RGB vs. Curated Palettes ---
  vec3 bg, lowCol, midCol, highCol, accentCol;
  getThemedPalette(uPalette, bg, lowCol, midCol, highCol, accentCol);

  // Subtle background ambience glow matching the song's harmonic mood
  vec3 bgMood = mix(vec3(0.02, 0.008, 0.015), vec3(0.008, 0.016, 0.030), uBrightness);
  bg = mix(bg, bg + bgMood * uReverbSpace * 0.55, clamp(uColorReact, 0.0, 1.0));

  vec3 themedInk = ditheredLum < 0.5
    ? mix(lowCol, midCol, ditheredLum * 2.0)
    : mix(midCol, highCol, (ditheredLum - 0.5) * 2.0);
  themedInk = mix(themedInk, accentCol, clamp(accent * 0.62, 0.0, 0.78));

  // Normalize spectral RGB to bright vivid ink intensity so even mid-dark glyphs hold rich color
  float maxC = max(sceneRgb.r, max(sceneRgb.g, sceneRgb.b));
  vec3 vividSceneInk = maxC > 0.01
    ? (sceneRgb / maxC) * mix(0.32, 1.12, pow(ditheredLum, 0.72))
    : themedInk;

  vec3 finalInk;
  if (uPalette == 0) {
    // CHROMA (Default): Full organic & frequency-mapped spectral color!
    finalInk = vividSceneInk;
  } else if (uPalette == 1) {
    // NEON: Vibrant Synthwave / Dither Boy blend of neon palette + spectral scene accents
    finalInk = mix(themedInk, vividSceneInk * 1.15, clamp(0.32 * uColorReact, 0.0, 0.55));
  } else {
    // Curated palettes (Crimson, Bone, Acid, UV, Amber): stay faithful to palette,
    // while allowing uColorReact to infuse spectral frequency flashes on accents/edges!
    float specInfuse = clamp(uColorReact * (0.14 + accent * 0.36 + uImpulse * 0.22), 0.0, 0.72);
    finalInk = mix(themedInk, vividSceneInk, specInfuse);
  }

  // Crisp metallic hi-hat edge sheen & electric highlight tint (palette-aware!)
  vec3 hatTint = (uPalette == 2) ? vec3(1.00, 0.82, 0.88)
               : (uPalette == 4) ? vec3(0.84, 1.00, 0.82)
               : (uPalette == 6) ? vec3(1.00, 0.94, 0.68)
               : (uPalette == 3) ? vec3(1.00, 1.00, 1.00)
               : mix(vec3(0.72, 0.96, 1.00), vec3(1.00, 0.96, 0.84), clamp(uWarmth * 0.45, 0.0, 0.45));
  float hatEdgeSheen = hatPunch * clamp(edge * 0.65 + smoothstep(0.45, 0.95, ditheredLum) * 0.50, 0.0, 1.0);
  finalInk = mix(finalInk, hatTint * 1.18, clamp(hatEdgeSheen * 0.52 + hatGlintMask * 0.85, 0.0, 0.92));
  finalInk *= 1.0 + hatEdgeSheen * 0.30;

  vec3 color = mix(bg, finalInk, glyphMask);
  color += hatTint * hatGlintMask * 0.42;

  if (isMistCell) {
    vec3 mistCol = mix(
      mix(vec3(0.45, 0.42, 1.0), vec3(0.24, 0.94, 1.0), mistHuePick),
      mix(vec3(1.0, 0.36, 0.68), vec3(1.0, 0.80, 0.38), mistHuePick),
      uWarmth * 0.55
    );
    if (uPalette != 0 && uPalette != 1) {
      mistCol = mix(mix(midCol, accentCol, 0.5), mistCol, clamp(uColorReact * 0.55, 0.0, 0.7));
    }
    color = mix(bg, mistCol * 0.82, glyphMask);
  }

  // --- KAWASE 4-TAP COLORED NEO GLOW (Hardware-filtered soft neon halo at 2x speed!) ---
  vec3 bloomRgb = vec3(0.0);
  if (uBloomAmount > 0.01 || uInvert > 0.5) {
    vec2 s = 1.85 / gridCount;
    bloomRgb = (
      texture(uColorTex, sampleUv + vec2( s.x,  s.y)).rgb +
      texture(uColorTex, sampleUv + vec2(-s.x, -s.y)).rgb +
      texture(uColorTex, sampleUv + vec2(-s.x,  s.y)).rgb +
      texture(uColorTex, sampleUv + vec2( s.x, -s.y)).rgb
    ) * 0.25;

    if (uInvert <= 0.5 && uBloomAmount > 0.01) {
      vec3 glowOut = bloomRgb;
      if (uPalette != 0) {
        float bLum = dot(glowOut, vec3(0.299, 0.587, 0.114));
        vec3 palBloom = mix(midCol, accentCol, accent) * bLum * 1.15;
        glowOut = mix(palBloom, glowOut, uPalette == 1 ? 0.55 : clamp(uColorReact * 0.35, 0.0, 0.55));
      }
      float bloomBoost = uBloomAmount * (0.50 + uReverbSpace * 0.38 * uReverbDepth + uImpulse * 0.22 + hatPunch * 0.24);
      color += pow(max(glowOut, vec3(0.0)), vec3(1.22)) * bloomBoost;
    }
  }

  // Subtle CRT scanlines & delicate edge vignette
  float scan = 1.0 - uScanlines * (0.14 + 0.14 * sin(fragCoord.y * 3.14159));
  color *= scan;

  vec2 vigUv = vUv - 0.5;
  float vignette = 1.0 - dot(vigUv, vigUv) * 0.58;
  color *= clamp(vignette, 0.48, 1.0);

  // Paper / Zine Invert Mode (high-contrast risograph ink + subtle paper wash on archival bone!)
  if (uInvert > 0.5) {
    // Tactile warm archival paper with subtle fine grain
    float paperGrain = (hash12(floor(fragCoord * 0.5)) - 0.5) * 0.022;
    vec3 paper = vec3(0.935, 0.922, 0.892) * (0.94 + 0.06 * vignette) + paperGrain;

    // Deep, saturated high-contrast print ink (prevents washed-out pastels on bright paper!)
    vec3 ink;
    if (uPalette == 0 || uPalette == 1) {
      float mInk = max(finalInk.r, max(finalInk.g, finalInk.b));
      vec3 hueNorm = mInk > 0.01 ? (finalInk / mInk) : vec3(0.12);
      // Darken strongly & pull brightest core highlights toward crisp jet charcoal ink
      vec3 deepRiso = hueNorm * vec3(0.56, 0.34, 0.52) * 0.82;
      ink = mix(deepRiso, vec3(0.04, 0.045, 0.06), clamp(ditheredLum * 0.58 + edge * 0.35, 0.0, 0.88));
    } else if (uPalette == 2) {
      ink = mix(vec3(0.54, 0.03, 0.09), vec3(0.16, 0.01, 0.03), ditheredLum * 0.7);
    } else if (uPalette == 4) {
      ink = mix(vec3(0.03, 0.28, 0.12), vec3(0.01, 0.11, 0.05), ditheredLum * 0.7);
    } else if (uPalette == 5) {
      ink = mix(vec3(0.11, 0.07, 0.46), vec3(0.04, 0.02, 0.18), ditheredLum * 0.7);
    } else if (uPalette == 6) {
      ink = mix(vec3(0.38, 0.16, 0.02), vec3(0.14, 0.05, 0.01), ditheredLum * 0.7);
    } else {
      ink = vec3(0.045, 0.048, 0.058);
    }

    // Subtractive risograph ink-wash behind dense subject silhouettes so shapes read instantly!
    float washDensity = clamp(dot(bloomRgb, vec3(0.32, 0.46, 0.32)) * 1.15 + lum * 0.45, 0.0, 1.0);
    vec3 washColor = mix(ink, vec3(0.18, 0.16, 0.22), 0.35);
    vec3 shadedPaper = mix(paper, washColor, washDensity * (0.20 + uBloomAmount * 0.14));

    // Compensate optical thinning of dark-on-light glyphs (Helmholtz irradiation) for crisp legibility
    float crispGlyph = pow(clamp(glyphMask, 0.0, 1.0), 0.68);
    float inkAmt = clamp(crispGlyph * (0.82 + ditheredLum * 0.30 + edge * 0.22 + hatEdgeSheen * 0.24), 0.0, 1.0);
    if (isMistCell) {
      inkAmt = crispGlyph * 0.65;
    }
    vec3 hatPaperInk = mix(ink, vec3(0.06, 0.22, 0.62), clamp(hatGlintMask * 0.85, 0.0, 0.85));
    color = mix(shadedPaper, hatPaperInk, clamp(inkAmt + hatGlintMask * 0.35, 0.0, 1.0));
  }

  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;
