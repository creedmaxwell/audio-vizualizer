import { NOISE_GLSL } from './common.glsl';

export const SCENE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
layout(location = 0) out vec4 outColor; // RGB vivid spectral scene color, A = accent/emission mask
layout(location = 1) out vec4 outMeta;  // R = luminance, G = edge strength, B = tangent angle [0..1], A = ember/halo mask

uniform vec2 uResolution;
uniform float uTime;         // slow wall clock (subtle shimmer/blinks)
uniform float uMotionTime;   // pace-integrated musical motion clock (serene in lofi, dynamic in drops)
uniform float uBloomFlow;    // continuous monotonic blooming phase for endless flowing rose
uniform float uBloomOpen;    // smooth 0..1 musical swell envelope
uniform int uSubject;        // 0=Eye, 1=Rose, 2=Orb, 3=Cymatics, 4=Vortex, 5=Sacred, 6=Terrain, 7=Waves, 8=Cosmos, 9=Grains, 10=Glitch, 11=Nebula

// Musical reactivity uniforms
uniform float uRms;
uniform float uEnergy;
uniform float uPace;
uniform float uImpulse;
uniform float uBassImpulse;
uniform float uMidImpulse;
uniform float uHighImpulse;
uniform float uSubBass;
uniform float uBass;
uniform float uLowMid;
uniform float uMid;
uniform float uHighMid;
uniform float uAir;
uniform float uBrightness;
uniform float uSmoothBrightness;
uniform float uRoughness;
uniform float uWarmth;
uniform float uReverbSpace;
uniform float uSmoothReverb;
uniform float uStereoWidth;
uniform float uStereoBalance;
uniform float uReactivity;
uniform float uColorReact;
uniform float uReverbDepth;
uniform float uImpulsePhase;
uniform vec4 uCymW0;         // Stateful kick-locked Chladni basis weights [0..3]
uniform vec2 uCymW1;         // Stateful kick-locked Chladni basis weights [4..5]
uniform float uCymAngle;     // Permanently ratcheted plate orientation angle
uniform float uCymPhase;     // Permanently ratcheted radial standing-wave phase
uniform float uCymExcite;    // Brief sand-vibration excitation flare during kick transition
uniform float uGlitchStep;   // Beat-quantized architectural step for Ikeda Data-Matrix glitch art

${NOISE_GLSL}

struct Hit {
  float d;
  float mat; // 1 = eyeball, 2 = eyelids/lashes, 3..3.95 = rose petals (frac = ember), 5 = orb core, 6 = orb rings
  float aux; // extra surface hint (petal tip/whorl, lid margin, spike intensity)
};

// Fast smooth 2-octave organic noise (zero hashes, C-infinity smooth normals, ~10x faster than fbm2 in raymarch loops!)
float fastOrganicNoise(vec2 p) {
  float a = sin(p.x * 1.65 + sin(p.y * 1.85)) * cos(p.y * 1.55 - cos(p.x * 1.35));
  float b = sin(p.x * 3.85 - p.y * 3.05 + a * 1.75) * cos(p.y * 4.25 + p.x * 2.65);
  return clamp(0.50 + 0.34 * a + 0.18 * b, 0.04, 0.96);
}

// Per-frame cached transforms & constants (hoisted once per pixel instead of recomputed 80+ times per ray!)
struct FrameCtx {
  float calmScale;
  float reverb;
  // Eye
  float eyeBobY;
  float eyeOpenAmt;
  float eyeRadius;
  mat2 eyeRotXZ;
  mat2 eyeRotYZ;
  // Rose
  vec2 roseOffset;
  mat2 roseRotYZ;
  mat2 roseRotXY;
  mat2 roseRotXZ;
  float roseSwell;
  float roseRuffle;
  // Orb
  float orbBobY;
  mat2 orbRotXZ;
  mat2 orbRotYZ;
  float orbFreq;
  float orbBaseR;
  float orbSpike1;
  float orbSpike2;
  float orbSpike3;
  mat2 ring1RotYZ;
  mat2 ring1RotXY;
  float ring1Rad;
  float ring1Thick;
  float ring1WaveAmp;
  mat2 ring2RotYZ;
  mat2 ring2RotXY;
  float ring2Rad;
  float ring2Thick;
  float ring2WaveAmp;
};

FrameCtx buildFrameCtx() {
  FrameCtx c;
  float react = uReactivity;
  c.calmScale = 0.35 + uPace * 0.65;
  c.reverb = uReverbSpace * uReverbDepth;

  // Eye constants
  float blinkPhase = mod(uMotionTime * 0.26 + uTime * 0.12 + 0.35, 1.0);
  float blink = clamp(exp(-pow((blinkPhase - 0.90) * 32.0, 2.0)) + uHighImpulse * 0.10 * react * c.calmScale, 0.0, 0.95);
  float widen = clamp(uImpulse * 0.13 * react * c.calmScale - c.reverb * 0.05, -0.07, 0.18);
  c.eyeOpenAmt = (0.56 + widen) * (1.0 - blink * 0.94);
  c.eyeBobY = sin(uMotionTime * 1.1) * (0.022 + c.reverb * 0.032 + uPace * 0.02);
  c.eyeRadius = 1.18 + (uBassImpulse * 0.048 + uImpulse * 0.030) * react * c.calmScale * 0.35;
  c.eyeRotXZ = rot2(sin(uMotionTime * 0.55) * (0.04 + uPace * 0.07) + uStereoBalance * 0.11);
  c.eyeRotYZ = rot2(cos(uMotionTime * 0.42) * (0.03 + uPace * 0.04));

  // Rose constants
  c.roseOffset = vec2(
    sin(uMotionTime * 0.42) * (0.04 + c.reverb * 0.04),
    cos(uMotionTime * 0.36) * (0.035 + c.reverb * 0.035)
  );
  c.roseRotYZ = rot2(-1.14 + sin(uMotionTime * 0.44) * 0.14 - uBloomOpen * 0.08);
  c.roseRotXY = rot2(sin(uMotionTime * 0.38) * 0.10 + uStereoBalance * 0.16);
  c.roseRotXZ = rot2(uMotionTime * 0.16);
  c.roseSwell = (uBassImpulse * 0.12 + uImpulse * 0.10 + uBloomOpen * 0.22) * react;
  c.roseRuffle = 0.015 + uRoughness * 0.025 * react * c.calmScale + c.reverb * 0.012;

  // Orb constants (fixed harmonic wave numbers so spikes never jump positions on bright snares!)
  float orbCalm = 0.28 + uPace * 0.72;
  c.orbBobY = sin(uMotionTime * 1.0) * (0.03 + c.reverb * 0.04);
  c.orbRotXZ = rot2(uMotionTime * 0.40 + uStereoBalance * 0.22);
  c.orbRotYZ = rot2(0.30 + sin(uMotionTime * 0.48) * 0.12);
  c.orbFreq = 3.8;
  c.orbBaseR = 0.80 + uSubBass * 0.09 * react + c.reverb * 0.07;
  c.orbSpike1 = 0.09 + (uBass * 0.15 + uImpulse * 0.25) * react * orbCalm;
  c.orbSpike2 = 0.018 + (uRoughness * 0.075 + uBrightness * 0.045 + uHighImpulse * 0.055) * react * orbCalm;
  c.orbSpike3 = 0.008 + (uAir * 0.025 + uBrightness * 0.018) * react;

  c.ring1RotYZ = rot2(1.18 + sin(uMotionTime * 0.55) * 0.14);
  c.ring1RotXY = rot2(0.38 + uMotionTime * 0.34);
  c.ring1Rad = 1.32 + uBassImpulse * 0.11 * react + c.reverb * 0.15 + uStereoWidth * 0.08;
  c.ring1Thick = 0.022 + uImpulse * 0.016 * react;
  c.ring1WaveAmp = 0.018 + uMid * 0.05 * react * orbCalm;

  c.ring2RotYZ = rot2(-1.05 + cos(uMotionTime * 0.48) * 0.16);
  c.ring2RotXY = rot2(-0.55 - uMotionTime * 0.40);
  c.ring2Rad = 1.58 + uHighImpulse * 0.09 * react + c.reverb * 0.20;
  c.ring2Thick = 0.016 + uAir * 0.012 * react;
  c.ring2WaveAmp = 0.015 + uHighMid * 0.055 * react * orbCalm;

  return c;
}

// ============================================================================
// SUBJECT 0: HYPER-DETAILED MACRO EYE
// ============================================================================
float sdAlmond(vec2 p, float halfW, float halfH) {
  float ax = clamp(abs(p.x) / halfW, 0.0, 1.0);
  float curve = pow(max(0.0, 1.0 - ax * ax), 1.35) * halfH;
  float dy = abs(p.y) - curve;
  float dx = abs(p.x) - halfW;
  return dx > 0.0 ? length(vec2(dx, max(0.0, dy))) : dy;
}

Hit mapEye(vec3 p, FrameCtx fc) {
  p.y -= fc.eyeBobY;
  p.xz *= fc.eyeRotXZ;
  p.yz *= fc.eyeRotYZ;

  // Quick bounding sphere exit for empty background rays
  float bound = length(p) - 1.95;
  if (bound > 0.20) return Hit(bound, 1.0, 0.0);

  float halfW = 1.48;
  float ax = clamp(abs(p.x) / halfW, 0.0, 1.0);
  float arch = pow(max(0.0, 1.0 - ax * ax), 1.32);
  float upperY = fc.eyeOpenAmt * arch * 1.06;
  float lowerY = -fc.eyeOpenAmt * arch * 0.84;
  float dAperture = max(p.y - upperY, lowerY - p.y);
  if (abs(p.x) > halfW) {
    dAperture = length(vec2(abs(p.x) - halfW, max(0.0, dAperture)));
  }

  float outerMask = sdAlmond(vec2(p.x, p.y - 0.04), halfW + 0.18, fc.eyeOpenAmt + 0.24);

  float dBall = length(p * vec3(0.80, 0.96, 1.06)) - fc.eyeRadius;
  dBall = smax(dBall, outerMask + 0.04, 0.035);
  dBall = smax(dBall, -(p.z + 0.08), 0.05);

  float shellR = length(p * vec3(0.78, 0.95, 1.03)) - (fc.eyeRadius + 0.06);
  float dShell = abs(shellR) - 0.045;
  float creaseY = upperY + 0.14 * arch + 0.03;
  dShell += exp(-pow((p.y - creaseY) * 18.0, 2.0)) * 0.028 * step(0.0, p.y);

  float lashWave = 0.5 + 0.5 * sin(p.x * 38.0 + sin(p.x * 9.0) * 0.8);
  float upperLashZone = smoothstep(0.01, 0.12, p.y - upperY) * smoothstep(0.24, 0.07, p.y - upperY) * smoothstep(1.40, 0.28, abs(p.x));
  float lowerLashZone = smoothstep(0.01, 0.09, lowerY - p.y) * smoothstep(0.18, 0.05, lowerY - p.y) * smoothstep(1.30, 0.35, abs(p.x));
  dShell -= lashWave * (upperLashZone * 0.025 + lowerLashZone * 0.012);

  float dLid = smax(dShell, -dAperture, 0.024);
  dLid = smax(dLid, outerMask, 0.045);
  dLid = smax(dLid, -(p.z + 0.04), 0.05);

  float dMargin = length(vec2(shellR, dAperture)) - 0.038;
  dMargin = smax(dMargin, outerMask - 0.015, 0.02);
  dMargin = smax(dMargin, -(p.z - 0.02), 0.04);
  dLid = smin(dLid, dMargin, 0.016);

  if (dLid < dBall) {
    return Hit(dLid * 0.82, 2.0, clamp(abs(dAperture) * 6.8, 0.0, 1.0));
  }
  return Hit(dBall * 0.86, 1.0, 0.0);
}

// ============================================================================
// SUBJECT 1: INFINITE CONTINUOUSLY BLOOMING ROSE + EMBER DISINTEGRATION
// (Heavily optimized: per-whorl culling + zero-hash smooth organic erosion!)
// ============================================================================
Hit mapRose(vec3 p, FrameCtx fc) {
  vec3 q = p;
  q.xy -= fc.roseOffset;
  q.yz *= fc.roseRotYZ;
  q.xy *= fc.roseRotXY;
  q.xz *= fc.roseRotXZ;

  float bound = length(q) - 2.02;
  if (bound > 0.22) {
    return Hit(bound, 3.0, 0.0);
  }

  float rRaw = length(q.xz);
  float aRaw = atan(q.z, q.x);
  float flowWavePhase = rRaw * 3.2 - uBloomFlow * 2.5;
  float fluidAmp = (0.042 + 0.058 * rRaw) * (0.65 + uBloomOpen * 0.35 + fc.reverb * 0.35);
  q.y += (sin(flowWavePhase + aRaw * 2.0) * 0.65 + cos(flowWavePhase * 1.35 - aRaw * 3.0) * 0.35) * fluidAmp;
  float swirlAngle = sin(flowWavePhase * 0.65) * 0.18 * smoothstep(0.15, 1.5, rRaw) + rRaw * 0.32;
  q.xz *= rot2(swirlAngle);

  float rho = length(q.xz);
  float ang = atan(q.z, q.x);

  float heartTwist = 0.032 * sin(ang * 3.0 + q.y * 9.0 - uBloomFlow * 3.0);
  float dMin = length(vec3(q.x * 1.15, (q.y - 0.08) * 0.80, q.z * 1.15)) - (0.15 + heartTwist);
  float bestAux = 0.15;
  float bestEmber = 0.0;

  const int NUM_WHORLS = 9;
  for (int i = 0; i < NUM_WHORLS; i++) {
    float slot = float(i) / float(NUM_WHORLS);
    float rawPhase = slot + uBloomFlow * 0.14;
    float age = fract(rawPhase);
    float gen = floor(rawPhase) * float(NUM_WHORLS) + float(i);

    // Cheap radial bounding check: skip whorl completely if ray is far from this whorl's radial envelope!
    float rMinApprox = 0.02 + age * 0.68;
    float rMaxApprox = 0.34 + age * 1.85;
    float rOutDist = max(rMinApprox - rho, rho - rMaxApprox);
    if (rOutDist > dMin + 0.10) continue;

    float nPetals = 4.0 + mod(gen, 3.0);
    float sector = 6.2831853 / nPetals;

    float a = ang + gen * 2.399963 + q.y * (0.72 - age * 0.36) + sin(age * 4.5 - uBloomFlow) * 0.18;
    float pa = mod(a + sector * 0.5, sector) - sector * 0.5;
    float paNorm = abs(pa) / (sector * 0.5);

    float hBase = -0.38 - age * 0.16;
    float scallop = 1.0 - paNorm * paNorm * (0.44 + age * 0.14);
    float dipCenter = -exp(-paNorm * paNorm * 16.0) * 0.042 * age;
    float ribbonWave = sin(pa * nPetals * 2.0 + age * 8.0 - uBloomFlow * 2.4) * fc.roseRuffle * (0.4 + age);
    float hTop = (0.58 - age * 0.24) * scallop + dipCenter + ribbonWave;

    float hSpan = max(0.20, hTop - hBase);
    float v = clamp((q.y - hBase) / hSpan, 0.0, 1.0);

    float ageCurve = pow(age, 1.15);
    float rBase = 0.05 + ageCurve * (0.90 + fc.roseSwell * 0.22);
    float belly = sin(v * 3.1415926) * (0.10 + age * 0.26);
    float pulseCurl = sin(age * 10.0 - uBloomFlow * 3.2) * 0.035 * age;
    float rimCurl = pow(v, 1.80) * (0.08 + age * (0.68 + fc.roseSwell * 0.45) + pulseCurl);
    float sideTuck = -paNorm * paNorm * (0.04 + age * 0.15);
    float radialSilk = cos(pa * 5.0 + v * 5.5 - uBloomFlow * 2.0) * fc.roseRuffle * (0.25 + v);

    float disintegrate = smoothstep(0.58, 0.96, age);
    float scatterLift = disintegrate * disintegrate * (0.14 + 0.10 * sin(pa * 11.0 + gen * 2.1));
    float rTarget = rBase + belly + rimCurl + sideTuck + radialSilk + scatterLift;

    float thickness = 0.015 + age * 0.008;
    float dShell = abs(rho - rTarget) - thickness;
    float dY = max(hBase - q.y, q.y - hTop);
    float dPetal = smax(dShell, dY, 0.022);

    // Exact skip: smax(dPetal, ...) can only INCREASE dPetal, so if dPetal >= dMin it can NEVER win!
    if (dPetal >= dMin) continue;

    float ember = 0.0;
    if (disintegrate > 0.001) {
      float pattern = fastOrganicNoise(vec2(pa * 3.6 + gen * 2.31, v * 4.2 - age * 1.1));
      float localDissolve = disintegrate * 1.48 - (1.0 - v) * 0.34 + paNorm * 0.15;
      float erodeMargin = pattern - localDissolve;

      dPetal = smax(dPetal, -erodeMargin * 0.15, 0.014);
      if (dPetal >= dMin) continue;

      float rimBurn = smoothstep(0.18, 0.0, erodeMargin) * smoothstep(0.02, 0.22, localDissolve);
      float shardGlow = smoothstep(0.42, 0.95, disintegrate);
      ember = clamp(max(rimBurn, shardGlow * 0.78), 0.0, 1.0);
    }

    dMin = dPetal;
    bestAux = clamp(pow(v, 1.25) * 0.72 + age * 0.28, 0.0, 1.0);
    bestEmber = ember;
  }

  return Hit(dMin * 0.48, 3.0 + bestEmber * 0.92, bestAux);
}

// ============================================================================
// SUBJECT 2: IRIDESCENT LIQUID FERROFLUID ORB + ORBITAL RINGS
// ============================================================================
Hit mapOrb(vec3 p, FrameCtx fc) {
  float bound = length(p) - 2.15;
  if (bound > 0.22) return Hit(bound, 5.0, 0.0);

  vec3 q = p;
  q.y -= fc.orbBobY;
  q.xz *= fc.orbRotXZ;
  q.yz *= fc.orbRotYZ;

  float qLen = length(q);
  float dCore = (qLen - fc.orbBaseR - 0.42) * 0.65;
  float spikes = 0.0;
  if (qLen < fc.orbBaseR + 0.55) {
    vec3 nq = q / max(qLen, 1e-5);
    float g1 = sin(nq.x * fc.orbFreq + uMotionTime * 1.2) * cos(nq.y * fc.orbFreq - uMotionTime * 0.95) * sin(nq.z * fc.orbFreq + uMotionTime * 0.8);
    float g2 = sin(nq.x * 9.5 - uMotionTime * 1.7) * sin(nq.y * 9.5 + uMotionTime * 1.4) * cos(nq.z * 9.5);
    float g3 = sin(nq.x * 18.0 + nq.y * 14.0 - uMotionTime * 2.2) * cos(nq.z * 16.0);
    spikes = abs(g1) * fc.orbSpike1 + g2 * fc.orbSpike2 + g3 * fc.orbSpike3;
    dCore = (qLen - fc.orbBaseR - spikes) * 0.60;
  }

  vec3 r1 = p;
  r1.yz *= fc.ring1RotYZ;
  r1.xy *= fc.ring1RotXY;
  float r1Wave = sin(atan(r1.z, r1.x) * 6.0 - uMotionTime * 2.2) * fc.ring1WaveAmp;
  float dRing1 = length(vec2(length(r1.xz) - fc.ring1Rad, r1.y - r1Wave)) - fc.ring1Thick;

  vec3 r2 = p;
  r2.yz *= fc.ring2RotYZ;
  r2.xy *= fc.ring2RotXY;
  float r2Wave = cos(atan(r2.z, r2.x) * 10.0 + uMotionTime * 2.8) * fc.ring2WaveAmp;
  float dRing2 = length(vec2(length(r2.xz) - fc.ring2Rad, r2.y - r2Wave)) - fc.ring2Thick;

  float dRings = min(dRing1, dRing2);
  if (dRings < dCore) {
    return Hit(dRings * 0.82, 6.0, dRing1 < dRing2 ? 1.0 : 0.72);
  }
  return Hit(dCore, 5.0, clamp(spikes * 3.2, 0.0, 1.0));
}

Hit mapScene(vec3 p, FrameCtx fc) {
  if (uSubject == 0) return mapEye(p, fc);
  if (uSubject == 1) return mapRose(p, fc);
  return mapOrb(p, fc);
}

vec3 calcNormal(vec3 p, FrameCtx fc) {
  vec2 e = vec2(0.0028, -0.0028);
  return normalize(
    e.xyy * mapScene(p + e.xyy, fc).d +
    e.yyx * mapScene(p + e.yyx, fc).d +
    e.yxy * mapScene(p + e.yxy, fc).d +
    e.xxx * mapScene(p + e.xxx, fc).d
  );
}

// ============================================================================
// SUBJECT 3: CYMATICS (Stateful Kick-Ratcheted Physical Chladni Plates)
// Each kick permanently glides the plate into a new Chladni eigenmode, orientation,
// and standing phase — and LOCKS there until the next kick arrives!
// ============================================================================
float chladniVal(vec2 p) {
  float r = length(p);
  float a = atan(p.y, p.x);
  vec2 q = p * 1.26;
  const float PI = 3.14159265;

  float acc = 0.0;
  // Mode 0: Bold 2x5 architectural square Chladni diamond plate
  if (uCymW0.x > 0.004) {
    float m0 = cos(2.0 * q.x * PI + uCymPhase * 0.25) * cos(5.0 * q.y * PI)
             - cos(5.0 * q.x * PI) * cos(2.0 * q.y * PI + uCymPhase * 0.25);
    acc += m0 * 0.56 * uCymW0.x;
  }
  // Mode 1: 6-fold hexagonal lotus drumhead resonance
  if (uCymW0.y > 0.004) {
    float m1 = sin(r * 7.6 - uCymPhase) * cos(a * 6.0 + sin(r * 2.6) * 0.45);
    acc += m1 * uCymW0.y;
  }
  // Mode 2: 8-fold octagram star-web plate
  if (uCymW0.z > 0.004) {
    float sq = cos(3.0 * q.x * PI) * cos(5.0 * q.y * PI)
             - cos(5.0 * q.x * PI) * cos(3.0 * q.y * PI);
    float pol = sin(r * 8.6 - uCymPhase) * cos(a * 8.0);
    acc += (sq * 0.34 + pol * 0.62) * uCymW0.z;
  }
  // Mode 3: Intricate 3x7 crystalline lattice Chladni plate
  if (uCymW0.w > 0.004) {
    float m3 = cos(3.0 * q.x * PI) * cos(7.0 * q.y * PI + uCymPhase * 0.20)
             - cos(7.0 * q.x * PI + uCymPhase * 0.20) * cos(3.0 * q.y * PI);
    acc += m3 * 0.54 * uCymW0.w;
  }
  // Mode 4: 10-fold radial floral rosette
  if (uCymW1.x > 0.004) {
    float m4 = sin(r * 9.6 - uCymPhase) * cos(a * 10.0 + cos(r * 3.0) * 0.38);
    acc += m4 * uCymW1.x;
  }
  // Mode 5: 12-fold celestial concentric halo resonance
  if (uCymW1.y > 0.004) {
    float sq = cos(4.0 * q.x * PI) * cos(6.0 * q.y * PI)
             - cos(6.0 * q.x * PI) * cos(4.0 * q.y * PI);
    float pol = sin(r * 10.8 - uCymPhase) * cos(a * 12.0);
    acc += (sq * 0.32 + pol * 0.64) * uCymW1.y;
  }

  return acc;
}

void renderCymatics(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  // Plate stays LOCKED at uCymAngle until the next kick permanently advances it!
  vec2 p = uv * 0.92;
  p *= rot2(uCymAngle);

  float r = length(p);
  float val = chladniVal(p);

  vec2 eps = vec2(0.008, 0.0);
  float gx = chladniVal(p + eps.xy) - val;
  float gy = chladniVal(p + eps.yx) - val;
  vec2 grad = vec2(gx, gy);
  vec2 tangent = vec2(-grad.y, grad.x) / (length(grad) + 1e-5);
  angleNorm = (atan(tangent.y, tangent.x) / 3.14159265) * 0.5 + 0.5;

  // On a kick transition (uCymExcite), sand lines briefly flare & vibrate before settling razor-sharp!
  float sharp = mix(10.2, 5.4, uCymExcite);
  float nodal = exp(-abs(val) * sharp);
  // Subtle harmonic sand overtones & perimeter glint shimmer crisply on hi-hats without shifting locked nodal lines!
  float overtone = exp(-abs(fract(val * 1.55 + 0.5) - 0.5) * 14.0) * (0.22 + uHighMid * 0.32 + uHighImpulse * 0.55 * uReactivity + uCymExcite * 0.24);
  float plateFrame = smoothstep(1.52, 0.72, r);
  float outerRing = exp(-abs(r - (1.16 + uCymExcite * 0.03)) * 22.0) * (0.62 + uCymExcite * 0.40 + uHighImpulse * 0.45 * uReactivity);

  lum = clamp((nodal * (0.94 + uCymExcite * 0.22) + overtone * 0.50) * plateFrame + outerRing * 0.85, 0.0, 1.0);
  edge = clamp(smoothstep(0.28, 0.82, nodal) * plateFrame + outerRing * 0.8, 0.0, 1.0);
  accent = clamp(nodal * 0.85 + outerRing * 0.90 + uCymExcite * 0.30 * nodal, 0.0, 1.0);

  vec3 innerCol = mix(vec3(1.00, 0.24, 0.34), colBass, clamp(bassHeat * 0.75, 0.0, 1.0));
  vec3 midCol   = mix(vec3(0.92, 0.32, 0.86), colMid, clamp(midBloom * 0.75, 0.0, 1.0));
  vec3 outerCol = mix(vec3(0.22, 0.90, 1.00), colHigh, clamp(highSpark * 0.85, 0.0, 1.0));

  vec3 sandCol = mix(innerCol, midCol, smoothstep(0.18, 0.72, r));
  sandCol = mix(sandCol, outerCol, smoothstep(0.62, 1.25, r));
  sandCol = mix(sandCol, mix(vec3(1.0), colHigh, 0.45), clamp(nodal * 0.40 + uCymExcite * 0.38, 0.0, 0.78));

  vec3 valleyAura = colReverb * (0.14 + reverbAura * 0.24) * plateFrame * (1.0 - nodal);
  rgb = sandCol * lum * 1.12 + outerCol * overtone * plateFrame * 0.40 + valleyAura;
  haloMask = clamp(smoothstep(1.18, 1.48, r) * lum * 0.45, 0.0, 0.35);
}

// ============================================================================
// SUBJECT 4: VORTEX (Silky Continuous Curved Moire Spiral Tunnel)
// Fixed primary 8-strut + smoothly faded 16-strut harmonic sub-lattice so snares
// never snap strut counts or whip the center!
// ============================================================================
void renderVortex(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  float react = uReactivity;

  // Smoothly drifting vanishing point (uses heavily smoothed stereo balance)
  vec2 center = vec2(
    sin(uMotionTime * 0.48) * (0.10 + uPace * 0.12) + uStereoBalance * 0.16,
    cos(uMotionTime * 0.38) * (0.08 + uPace * 0.09)
  );
  vec2 d = uv - center;
  float r = length(d) + 0.04;
  float a = atan(d.y, d.x);

  // Perspective tunnel depth z = 1 / r, clamped smoothly in twist term so core never whips!
  float z = 1.18 / r;
  float zClamped = min(z, 6.5);
  float zFlow = z - uBloomFlow * 1.95 - uMotionTime * 1.20;

  float twist = 0.34 + uSmoothReverb * 0.28 + sin(uMotionTime * 0.28) * 0.10;
  float aTwist = a + zClamped * twist + sin(zClamped * 0.55 - uMotionTime * 0.55) * 0.24;

  // Layer 1: Continuous perspective tunnel rings
  float ringWave = 0.5 + 0.5 * cos(zFlow * 3.5 + sin(aTwist * 4.0) * 0.50);
  float ribs = pow(ringWave, 2.8);

  // Layer 2: Fixed 8-strut main lattice + smoothly fading 16-strut high-harmonic filigree!
  float mainStruts = pow(0.5 + 0.5 * cos(aTwist * 8.0 - zFlow * 1.10), 4.8);
  float fineStruts = pow(0.5 + 0.5 * cos(aTwist * 16.0 - zFlow * 1.10), 6.0)
                   * smoothstep(0.22, 0.85, uSmoothBrightness + uHighMid * 0.35);
  float struts = clamp(mainStruts + fineStruts * 0.72, 0.0, 1.0);

  // Layer 3: Continuous optical Moire cross-spiral interference
  float logR = log(r);
  float moire = abs(
    sin(a * 12.0 + logR * 9.0 - uBloomFlow * 1.25) *
    cos(a * 8.0 - logR * 7.0 + uMotionTime * 0.75)
  );
  float moireSharp = smoothstep(0.32, 0.92, moire) * (0.34 + uSmoothBrightness * 0.35 + uHighMid * 0.28);

  // Smooth continuous impulse light-wave traveling down the tunnel walls
  float waveSin = 0.5 + 0.5 * sin(z * 1.35 - uImpulsePhase * 6.28318);
  float pulseRing = pow(waveSin, 8.0) * (uImpulse * 0.75 + uBassImpulse * 0.55) * react;

  float depthFade = smoothstep(0.05, 0.44, r);
  float coreGlow = exp(-r * 6.5) * (0.55 + uReverbSpace * 0.55 + uBass * 0.45);

  lum = clamp((ribs * 0.64 + struts * 0.72 + moireSharp * 0.46 + pulseRing * 0.88) * depthFade + coreGlow, 0.0, 1.0);
  edge = clamp((smoothstep(0.55, 0.95, struts) + smoothstep(0.60, 0.95, ribs) * 0.7 + pulseRing) * depthFade, 0.0, 1.0);
  accent = clamp(struts * 0.72 + pulseRing * 0.92 + coreGlow * 0.85, 0.0, 1.0);

  vec2 spiralTan = normalize(vec2(-d.y, d.x) + d * 0.45);
  angleNorm = (atan(spiralTan.y, spiralTan.x) / 3.14159265) * 0.5 + 0.5;

  vec3 wallCol = mix(
    mix(vec3(0.45, 0.14, 0.82), colBass, clamp(bassHeat * 0.65, 0.0, 1.0)),
    mix(vec3(0.95, 0.24, 0.72), colMid, clamp(midBloom * 0.75, 0.0, 1.0)),
    ribs
  );
  vec3 strutCol = mix(vec3(0.18, 0.90, 1.00), colHigh, clamp(highSpark * 0.85, 0.0, 1.0));
  vec3 abyssCol = mix(colReverb * 1.2, colBass, clamp(bassHeat * 0.55, 0.0, 0.75));

  rgb = wallCol * (0.28 + ribs * 0.85) * depthFade
      + strutCol * (struts * 0.88 + moireSharp * 0.45 + pulseRing * 1.05) * depthFade
      + abyssCol * coreGlow * 1.15;
  haloMask = 0.0;
}

// ============================================================================
// SUBJECT 5: SACRED (Continuous 8-Fold + Smoothly Faded 12-Fold Sacred Mandala)
// ============================================================================
float sacredSDF(vec2 p, float nFold, float pulse) {
  float r = length(p);
  float a = atan(p.y, p.x);
  float sector = 6.2831853 / nFold;
  float pa = abs(mod(a + sector * 0.5, sector) - sector * 0.5);
  vec2 fp = vec2(cos(pa), sin(pa)) * r;

  float cRad = 0.38 + pulse * 0.04;
  float dFlower = abs(length(fp - vec2(cRad, 0.0)) - cRad);

  vec2 sp = rot2(0.392699) * fp;
  float dStar1 = abs(max(abs(sp.x) + abs(sp.y) * 0.62, abs(sp.y) + abs(sp.x) * 0.62) - (0.64 + pulse * 0.05));
  float dHalo = abs(length(fp - vec2(0.76, 0.0)) - (0.34 + pulse * 0.03));

  float dRing1 = abs(r - (0.42 + uBassImpulse * 0.04));
  float dRing2 = abs(r - (0.86 + uBloomOpen * 0.04));
  float dRing3 = abs(r - (1.16 + uSmoothReverb * 0.06));

  return min(min(dFlower, dStar1), min(dHalo, min(dRing1, min(dRing2, dRing3))));
}

void renderSacred(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  float react = uReactivity;
  float pulse = (uBassImpulse * 0.55 + uImpulse * 0.40 + uBloomOpen * 0.35) * react;

  // Primary 8-fold mandala stays 100% rock-solid continuous; secondary 12-fold filigree fades in smoothly!
  vec2 p1 = rot2(uMotionTime * 0.16) * (uv * 0.94);
  vec2 p2 = rot2(-uMotionTime * 0.11 + 0.2618) * (uv * (0.94 + uSmoothReverb * 0.05));

  float r = length(p1);
  float a = atan(p1.y, p1.x);

  float d1 = sacredSDF(p1, 8.0, pulse);
  float d2 = sacredSDF(p2 * 1.18, 12.0, pulse * 0.65);

  vec2 eps = vec2(0.005, 0.0);
  vec2 grad = vec2(sacredSDF(p1 + eps.xy, 8.0, pulse) - d1, sacredSDF(p1 + eps.yx, 8.0, pulse) - d1);
  vec2 tanDir = vec2(-grad.y, grad.x) / (length(grad) + 1e-5);
  angleNorm = (atan(tanDir.y, tanDir.x) / 3.14159265) * 0.5 + 0.5;

  float line1 = exp(-d1 * (36.0 - uImpulse * 7.0));
  float line2Weight = 0.42 + smoothstep(0.20, 0.85, uSmoothBrightness) * 0.48 + uHighMid * 0.22;
  float line2 = exp(-d2 * 44.0) * line2Weight;

  float tickBand = exp(-abs(r - 1.02) * 28.0);
  float ticks = smoothstep(0.65, 0.96, abs(cos(a * 32.0))) * tickBand * (0.65 + uAir * 0.45);

  float waveR = fract(uImpulsePhase * 0.75) * 1.45;
  float shock = exp(-abs(r - waveR) * 24.0) * (uImpulse * 0.85 + uMidImpulse * 0.55) * react * smoothstep(1.45, 0.1, waveR);

  float innerGlow = exp(-r * 2.2) * (0.28 + uBass * 0.35 + uReverbSpace * 0.25);
  float clipMask = smoothstep(1.52, 1.18, r);

  lum = clamp((line1 * 0.98 + line2 * 0.65 + ticks * 0.75 + shock * 0.92 + innerGlow) * clipMask, 0.0, 1.0);
  edge = clamp((smoothstep(0.32, 0.85, line1) + smoothstep(0.40, 0.85, line2) * 0.7 + ticks) * clipMask, 0.0, 1.0);
  accent = clamp((line1 * 0.85 + shock * 0.95 + ticks * 0.85) * clipMask, 0.0, 1.0);

  vec3 coreHue  = mix(vec3(1.00, 0.62, 0.22), colBass, clamp(bassHeat * 0.72, 0.0, 1.0));
  vec3 lotusHue = mix(vec3(0.92, 0.28, 0.88), colMid, clamp(midBloom * 0.78, 0.0, 1.0));
  vec3 haloHue  = mix(vec3(0.20, 0.92, 1.00), colHigh, clamp(highSpark * 0.88, 0.0, 1.0));

  vec3 geoCol = mix(coreHue, lotusHue, smoothstep(0.18, 0.72, r));
  geoCol = mix(geoCol, haloHue, smoothstep(0.70, 1.20, r));
  vec3 secondCol = mix(colReverb * 1.25, haloHue, clamp(highSpark * 0.6, 0.0, 1.0));

  rgb = geoCol * (line1 * 1.10 + innerGlow * 0.95) * clipMask
      + secondCol * (line2 * 0.85 + ticks * 1.05) * clipMask
      + mix(vec3(1.0), haloHue, 0.55) * shock * 1.20 * clipMask;
  haloMask = 0.0;
}

// ============================================================================
// SUBJECT 6: TERRAIN (3D Perspective Topographic Contour Soundscape)
// ============================================================================
float terrainHeight(vec2 xz, float zScroll, float swellAmp, float ridgeAmp, float rippleAmp) {
  vec2 p = vec2(xz.x, xz.y - zScroll);
  float valley = 0.28 + 0.88 * smoothstep(0.15, 2.35, abs(xz.x));
  float swell = (sin(p.y * 0.68 + sin(p.x * 0.55)) * 0.5 + 0.5) * swellAmp;
  // Fast 2-octave trig ridge replaces 4-octave hash fbm2 inside the heightfield loop!
  float n1 = fastOrganicNoise(p * 0.58 + vec2(0.4, 2.1));
  float ridge = pow(clamp(1.0 - abs(n1 * 2.0 - 1.0), 0.0, 1.0), 1.55) * ridgeAmp;
  float ripple = sin(p.x * 3.8 + p.y * 2.6) * cos(p.y * 4.2 - p.x * 1.8) * rippleAmp;
  return (swell * 0.55 + ridge * 1.15) * valley + ripple - 0.55;
}

void renderTerrain(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  float react = uReactivity;
  float zScroll = uMotionTime * 1.55 + uBloomFlow * 0.55;
  float swellAmp = 0.45 + (uSubBass * 0.65 + uBass * 0.55) * react;
  float ridgeAmp = 0.65 + (uMid * 0.75 + uLowMid * 0.45 + uImpulse * 0.42) * react;
  float rippleAmp = 0.04 + (uHighMid * 0.14 + uAir * 0.16 + uRoughness * 0.12) * react;

  vec3 ro = vec3(uStereoBalance * 0.55 + sin(uMotionTime * 0.35) * 0.25, 1.32 + uReverbSpace * 0.22, 0.0);
  vec3 rd = normalize(vec3(uv.x, uv.y - 0.24, -1.45));

  float t = 0.4;
  float maxT = 16.0;
  bool didHit = false;
  vec3 hitP = vec3(0.0);

  if (rd.y < 0.26) {
    for (int i = 0; i < 54; i++) {
      vec3 p = ro + rd * t;
      float h = terrainHeight(p.xz, zScroll, swellAmp, ridgeAmp, rippleAmp);
      float d = p.y - h;
      if (d < 0.018 * (1.0 + t * 0.09)) {
        didHit = true;
        hitP = p;
        break;
      }
      t += max(0.075, d * 0.54);
      if (t > maxT) break;
    }
  }

  if (didHit) {
    float h = terrainHeight(hitP.xz, zScroll, swellAmp, ridgeAmp, rippleAmp);
    vec2 e = vec2(0.05, 0.0);
    float hx = terrainHeight(hitP.xz + e.xy, zScroll, swellAmp, ridgeAmp, rippleAmp) - h;
    float hz = terrainHeight(hitP.xz + e.yx, zScroll, swellAmp, ridgeAmp, rippleAmp) - h;
    vec3 n = normalize(vec3(-hx, 0.05, -hz));

    vec3 lKey = normalize(vec3(0.45, 0.72, 0.52));
    float diff = max(dot(n, lKey), 0.0);
    float fresnel = pow(1.0 - max(dot(n, -rd), 0.0), 2.2);
    float fog = exp(-t * (0.095 + uReverbSpace * 0.035));

    float contour = smoothstep(0.80, 0.97, abs(sin(h * 15.5)));
    float crossRib = smoothstep(0.91, 0.99, abs(sin((hitP.z - zScroll) * 2.2))) * 0.48;
    float crest = smoothstep(0.15, 0.92, h);

    lum = clamp((0.09 + diff * 0.36 + contour * 0.78 + crossRib * 0.45 + fresnel * 0.42 + crest * 0.25) * fog, 0.02, 1.0);
    edge = clamp((contour * 0.92 + crossRib * 0.65 + fresnel * 0.55) * fog, 0.0, 1.0);
    accent = clamp((contour * 0.85 + crest * 0.75) * fog, 0.0, 1.0);

    vec2 tanDir = vec2(-n.y, n.x);
    angleNorm = (atan(tanDir.y, tanDir.x) / 3.14159265) * 0.5 + 0.5;

    vec3 valleyCol = mix(vec3(0.22, 0.14, 0.56), colBass, clamp(bassHeat * 0.68, 0.0, 1.0));
    vec3 slopeCol  = mix(vec3(0.92, 0.24, 0.72), colMid, clamp(midBloom * 0.75, 0.0, 1.0));
    vec3 peakCol   = mix(vec3(0.20, 0.94, 1.00), colHigh, clamp(highSpark * 0.88, 0.0, 1.0));

    vec3 elevCol = mix(valleyCol, slopeCol, smoothstep(-0.35, 0.35, h));
    elevCol = mix(elevCol, peakCol, smoothstep(0.25, 0.95, h));

    vec3 horizonFogCol = mix(colReverb * 0.85, colMid * 0.75, 0.35);
    rgb = elevCol * (0.28 + lum * 1.05) + peakCol * contour * 0.42 * fog;
    rgb = mix(horizonFogCol * (0.24 + reverbAura * 0.25), rgb, fog);
    haloMask = 0.0;
  } else {
    float horizonY = uv.y - 0.14;
    float horizonGlow = exp(-abs(horizonY) * (4.2 - uReverbSpace * 1.4)) * (0.38 + uReverbSpace * 0.38 + uRms * 0.24);

    vec2 sunP = uv - vec2(uStereoBalance * 0.16, 0.44);
    float sunR = length(sunP);
    float sunDisc = smoothstep(0.40 + uBassImpulse * 0.04, 0.36, sunR);
    float slicePhase = fract((sunP.y + 0.45) * 10.5 + uMotionTime * 0.12);
    float sliceCut = smoothstep(0.16, -0.26, sunP.y);
    float sunSlices = step(0.18 + sliceCut * 0.34, slicePhase);
    float sunMask = sunDisc * mix(1.0, sunSlices, step(0.02, sliceCut));

    vec2 starGrid = floor((uv + vec2(uMotionTime * 0.015, 0.0)) * 28.0);
    float sHash = hash12(starGrid + 7.13);
    float star = step(0.968, sHash) * smoothstep(0.05, 0.35, horizonY)
               * (0.45 + 0.55 * sin(uTime * 3.0 + sHash * 120.0)) * (0.65 + uAir * 0.55);

    lum = clamp(horizonGlow + sunMask * 0.92 + star * 0.85, 0.0, 1.0);
    vec3 sunCol = mix(
      mix(vec3(1.00, 0.34, 0.48), colBass, clamp(bassHeat * 0.6, 0.0, 1.0)),
      mix(vec3(1.00, 0.82, 0.34), colHigh, clamp(highSpark * 0.55, 0.0, 1.0)),
      smoothstep(-0.35, 0.35, sunP.y)
    );
    vec3 skyCol = mix(colReverb, colMid, clamp(midBloom * 0.45, 0.0, 0.65));

    rgb = skyCol * horizonGlow * 1.1 + sunCol * sunMask * 1.15 + mix(vec3(1.0), colHigh, 0.6) * star;
    edge = clamp(sunMask * 0.65, 0.0, 1.0);
    accent = clamp(sunMask * 0.9 + horizonGlow * 0.7 + star, 0.0, 1.0);
    haloMask = 0.0;
    angleNorm = 0.5;
  }
}

// ============================================================================
// SUBJECT 7: WAVES (Morphing Organic Dotted Silk Mesh — Transient-Ratcheted!)
// Continuously evolves and permanently morphs across 6 non-folding sculpted
// wave topologies on real transients (just like Cymatics), with uneven spacing,
// varied line weights, broken whisper threads, and bold impulse shockwaves.
// ============================================================================
float silkHeight(vec2 p, float flow, float react, float impBoost) {
  float acc = 0.0;

  // All 6 modes keep vertical gradient |dh/dy| gentle so ribbons NEVER fold into
  // closed rings, while horizontal wave profiles & phase modulation morph boldly!

  // Mode 0: Draped Velvet Silk (broad classic undulating folds like silk cloth)
  if (uCymW0.x > 0.004) {
    float w1 = sin(p.x * 1.75 + sin(p.y * 1.10 - flow * 0.42) * 0.85 + flow * 0.62);
    float w2 = cos(p.x * 0.95 - p.y * 0.85 + flow * 0.38) * 0.58;
    float cloth = fastOrganicNoise(p * vec2(0.85, 0.55) + vec2(flow * 0.24, -flow * 0.12)) * 2.0 - 1.0;
    acc += (w1 * 0.52 + w2 * 0.32 + cloth * 0.42) * uCymW0.x;
  }

  // Mode 1: Twin Diagonal Shear Ridges (opposing sculpted silk swells)
  if (uCymW0.y > 0.004) {
    float d1 = sin(p.x * 2.15 + p.y * 1.15 + flow * 0.68);
    float d2 = cos(p.x * 1.45 - p.y * 1.05 - flow * 0.50);
    float shear = fastOrganicNoise(p * vec2(1.05, 0.55) - vec2(flow * 0.18, flow * 0.16)) * 2.0 - 1.0;
    acc += (d1 * 0.54 + d2 * 0.44 + shear * 0.30) * uCymW0.y;
  }

  // Mode 2: Harmonic Pinch & Radial Swell (expanding ripple wave bending the ribbons)
  if (uCymW0.z > 0.004) {
    vec2 center = vec2(sin(uCymPhase * 0.25) * 0.45, cos(uCymPhase * 0.19) * 0.18);
    vec2 d = p - center;
    float r = length(d * vec2(1.0, 0.65)); // elongated vertically so lines curve smoothly without folding!
    float ring = sin(r * 3.8 - uCymPhase * 1.20 - flow * 0.50) * exp(-r * 0.28);
    float carrier = sin(p.x * 1.65 + p.y * 0.70 + flow * 0.45) * 0.45;
    acc += (ring * 0.85 + carrier * 0.48) * uCymW0.z;
  }

  // Mode 3: Fluid S-Curve Eddies (sweeping wind-warped silk currents)
  if (uCymW0.w > 0.004) {
    float warp = sin(p.y * 1.25 - flow * 0.35) * 1.15;
    float e1 = sin(p.x * 1.95 + warp + flow * 0.58);
    float e2 = fastOrganicNoise(vec2(p.x * 1.20 + warp * 0.45 + flow * 0.28, p.y * 0.62 - flow * 0.14)) * 2.0 - 1.0;
    acc += (e1 * 0.58 + e2 * 0.60) * uCymW0.w;
  }

  // Mode 4: Standing Wave Interference (symmetric harmonic crest pockets)
  if (uCymW1.x > 0.004) {
    float s1 = cos(p.x * 2.45 + flow * 0.52) * cos(p.y * 1.25 - flow * 0.30);
    float s2 = sin(p.x * 1.35 + p.y * 0.90 - uCymPhase * 0.50) * 0.55;
    acc += (s1 * 0.82 + s2 * 0.54) * uCymW1.x;
  }

  // Mode 5: Sharp Carved Dune Ridges (asymmetric double-harmonic waves)
  if (uCymW1.y > 0.004) {
    float ph = p.x * 1.70 + sin(p.y * 1.15 + flow * 0.42) * 0.95 - flow * 0.60;
    float dune = sin(ph) + 0.36 * sin(ph * 2.0 + 0.6);
    float n = fastOrganicNoise(vec2(p.x * 1.10 - flow * 0.25, p.y * 0.55 + flow * 0.12)) * 2.0 - 1.0;
    acc += (dune * 0.62 + n * 0.36) * uCymW1.y;
  }

  float swell = 0.88 + uBloomOpen * 0.28 + uBass * 0.24 * react + impBoost * 0.44;
  // Bold horizontal traveling shockwave whip across the ribbons on every transient!
  float shock = sin(p.x * 3.4 - uCymPhase * 1.65 + p.y * 0.55) * (0.04 + impBoost * 0.38);
  float fineRipple = sin(p.x * 5.2 + p.y * 0.75 - flow * 1.30) * (0.04 + uMid * 0.12 + uMidImpulse * 0.28 * react);
  // Soft tanh saturation keeps height smooth & non-folding even on explosive drops!
  return tanh((acc * swell + shock + fineRipple) * 0.78) * 1.35;
}

void renderWaves(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  float react = clamp(uReactivity, 0.2, 2.0);
  float flow = uMotionTime * 0.42 + uBloomFlow * 0.18 + uCymPhase * 0.26;
  float impBoost = clamp((uBassImpulse * 0.72 + uImpulse * 0.58 + uCymExcite * 0.58) * react, 0.0, 1.65);

  // Subtle continuous + kick-ratcheted weave tilt so orientation gently evolves with the song
  float tilt = sin(uCymAngle * 0.42) * 0.22 + uStereoBalance * 0.05;
  vec2 p = uv * rot2(tilt);
  float h = silkHeight(p, flow, react, impBoost);

  vec2 eps = vec2(0.032, 0.0);
  float dhdx = (silkHeight(p + eps.xy, flow, react, impBoost) - h) / eps.x;
  float dhdy = (silkHeight(p + eps.yx, flow, react, impBoost) - h) / eps.x;

  // Sculpted 3D velvet normal & dramatic raking studio light
  vec3 n = normalize(vec3(-dhdx * 0.48, 0.56, -dhdy * 0.48));
  vec3 lKey = normalize(vec3(0.30 + sin(uCymAngle * 0.35) * 0.22, 0.64, 0.68));
  float diff = pow(max(dot(n, lKey), 0.0), 1.42);
  float spec = pow(max(dot(n, normalize(lKey + vec3(0.0, 0.24, 0.97))), 0.0), 8.5);

  // Non-uniform, organically randomized silk strands!
  // Smooth vertical spacing modulation creates tight woven clusters & wider dark velvet troughs.
  float warpAmp = clamp(0.15 + uBloomOpen * 0.05 + impBoost * 0.09, 0.14, 0.27);
  float lineDensity = 9.0;
  float spacingWarp = sin(p.y * 3.8 + uCymPhase * 0.20) * 0.28
                    + (fastOrganicNoise(vec2(p.y * 1.45 + uCymPhase * 0.08, p.x * 0.25)) - 0.5) * 0.68;
  float yField = (p.y - h * warpAmp) * lineDensity + spacingWarp;
  float lineId = floor(yField + 0.5);
  float lineFrac = yField - lineId; // [-0.5 .. +0.5], 0 = strand center, +-0.5 = dark velvet gap

  // Per-strand deterministic randomness (seam-free because strand fades to 0.0 at cell edges!)
  float rPos    = hash12(vec2(lineId, 1.37));
  float rThick  = hash12(vec2(lineId, 4.91));
  float rBright = hash12(vec2(lineId, 9.13));
  float rBead   = hash12(vec2(lineId, 15.73));
  float rStyle  = hash12(vec2(lineId, 23.41));
  float rDrift  = hash12(vec2(lineId, 31.87));

  // Individual strand center jitter + independent micro-undulation so lines aren't equal clones
  float lineWiggle = sin(p.x * (1.7 + rDrift * 2.8) + rPos * 6.28318 + flow * (0.45 + rDrift * 0.60)) * (0.048 + impBoost * 0.036);
  float centerOff = (rPos - 0.5) * 0.20 + lineWiggle;
  float distLine = abs(lineFrac - centerOff);

  // Crisp, always-sampled varied thicknesses: fine delicate threads (0.14) to bold sculpted ribbons (0.29)!
  float baseWidth = mix(0.14, 0.29, rThick * rThick);
  float width = baseWidth * (0.88 + diff * 0.24 + impBoost * 0.20);
  float cellMask = smoothstep(0.50, 0.39, abs(lineFrac));
  float ribbon = exp(-pow(distLine / width, 2.2)) * cellMask;

  // Organic horizontal strand variation: dimmer whisper strands gently break in deep troughs & reconnect on crests/hits!
  float breakNoise = fastOrganicNoise(vec2(
    p.x * (0.65 + rBead * 0.75) + rPos * 11.3 - flow * (0.24 + rDrift * 0.32),
    lineId * 0.67 + uCymPhase * 0.08
  ));
  float reveal = clamp(diff * 0.65 + impBoost * 0.62, 0.0, 1.0);
  float gapBias = mix(0.0, 0.34, (1.0 - rBright) * (1.0 - reveal));
  float strandFade = mix(mix(0.12, 0.58, rBright), 1.0, smoothstep(gapBias, gapBias + 0.34, breakNoise));

  // Varied per-line dotted bead cadence & dot-vs-solid texture, sparkling sharply on mid/high transients
  float beadFreq = mix(14.0, 32.0, rBead);
  float beadDepth = mix(0.14, 0.52, rStyle);
  float beadPhase = p.x * beadFreq + h * (2.6 + rThick * 2.2) - flow * (0.55 + rDrift * 0.90) + rPos * 6.28318;
  float beadWave = 0.5 + 0.5 * cos(beadPhase);
  float bead = mix(1.0 - beadDepth, 1.0, beadWave);
  float sparkDot = pow(beadWave, 4.0) * (uHighImpulse * 0.72 + uMidImpulse * 0.48 + uCymExcite * 0.52) * react;

  // Varied strand luminance (bold hero strands, mid threads, whisper lines) + punchy kick surge flash
  float strandProminence = mix(0.45, 1.18, pow(rBright, 0.68));
  float shockGlow = pow(0.5 + 0.5 * sin(p.x * 2.8 - uCymPhase * 1.65), 3.0) * (uCymExcite * 0.45 + uImpulse * 0.35 * react);
  float clothLight = clamp(
    0.18 + diff * 0.86 + spec * (0.76 + impBoost * 0.58) + uReverbSpace * 0.10 + shockGlow,
    0.12,
    1.52
  );
  lum = clamp(ribbon * strandFade * strandProminence * (bead * clothLight + sparkDot * 0.52) + spec * ribbon * 0.25, 0.0, 1.0);

  vec2 curveTan = normalize(vec2(1.0, dhdx * warpAmp) * rot2(-tilt));
  angleNorm = (atan(curveTan.y, curveTan.x) / 3.14159265) * 0.5 + 0.5;
  edge = clamp(ribbon * strandFade * smoothstep(0.38, 0.86, diff + uCymExcite * 0.28) * 0.72, 0.0, 1.0);
  accent = clamp(ribbon * strandFade * (spec * 0.92 + smoothstep(0.40, 0.90, diff) * 0.55 + shockGlow * 0.65), 0.0, 1.0);

  // Subtle per-line harmonic tint variation across bass / mid / high / reverb hues
  vec3 valleyCol = mix(vec3(0.32, 0.31, 0.48), mix(colBass, colReverb, 0.50 + (rDrift - 0.5) * 0.36), clamp(bassHeat * 0.55 + reverbAura * 0.45, 0.0, 0.88));
  vec3 slopeCol  = mix(vec3(0.86, 0.88, 0.95), mix(colMid, colBass, rStyle * 0.32), clamp(midBloom * 0.48 + uCymExcite * 0.24, 0.0, 0.80));
  vec3 crestCol  = mix(vec3(0.98, 0.99, 1.00), colHigh, clamp(highSpark * 0.58 + uCymExcite * 0.28, 0.0, 0.84));

  vec3 silkCol = mix(valleyCol, slopeCol, smoothstep(0.12, 0.62, diff));
  silkCol = mix(silkCol, crestCol, smoothstep(0.52, 0.94, diff + spec * 0.55 + shockGlow * 0.45));
  rgb = silkCol * lum * 1.18;
  haloMask = 0.0;
}

// ============================================================================
// SUBJECT 8: COSMOS (Gravitational Black Hole & Relativistic Lensing Singularity)
// ============================================================================
void renderCosmos(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  vec2 p = uv - vec2(uStereoBalance * 0.08, 0.0);
  // Majestic slight cinematic Gargantua tilt
  p *= rot2(-0.22 + sin(uMotionTime * 0.22) * 0.04);

  float r = length(p);
  float a = atan(p.y, p.x);

  // Schwarzschild event horizon shadow radius
  float rH = 0.34 + uSubBass * 0.03 * uReactivity;
  float shadowMask = smoothstep(rH - 0.015, rH + 0.025, r);

  // Razor-thin glowing photon ring hugging the black hole shadow!
  float photonRing = exp(-abs(r - rH * 1.07) * 34.0) * (0.95 + uImpulse * 0.45 + uHighImpulse * 0.40);

  // 1. Equatorial Accretion Disk (sweeps right in front of the event horizon!)
  float diskTilt = 5.0 - uSmoothReverb * 0.55;
  vec2 dp = vec2(p.x, p.y * diskTilt);
  float rDisk = length(dp);
  float aDisk = atan(dp.y, dp.x);
  // Differential Keplerian orbital shear (inner plasma orbits faster, outer serene!)
  float kepler = uMotionTime * (0.85 / (rDisk + 0.28));
  float plasma1 = fastOrganicNoise(vec2(aDisk * 2.2 - kepler, rDisk * 4.5 - uBloomFlow * 0.35));
  float plasma2 = fastOrganicNoise(vec2(aDisk * 5.0 - kepler * 1.4, rDisk * 9.0 + uMotionTime * 0.2));
  float streaks = smoothstep(0.18, 0.88, plasma1 * 0.62 + plasma2 * 0.38);

  float diskRadial = smoothstep(rH * 0.92, rH * 1.28, rDisk) * smoothstep(1.75, 0.62, rDisk);
  float diskBand = exp(-abs(p.y) * (10.5 - rDisk * 2.2)) * diskRadial;
  // Relativistic Doppler beaming: approaching left side glows hotter & brighter!
  float doppler = clamp(1.08 - p.x * 0.34, 0.55, 1.48);
  float frontDisk = diskBand * (0.38 + streaks * 0.92) * doppler;

  // Front half of disk cleanly crosses IN FRONT of the black hole shadow
  float isFrontArc = smoothstep(0.06, -0.05, p.y) * smoothstep(rH * 1.15, rH * 0.6, abs(p.x));

  // 2. Gravitationally Lensed Upper & Lower Einstein-Ring Halo (bent light from behind the black hole!)
  float rArch = length(vec2(p.x * 0.96, p.y * 1.02));
  float archBand = exp(-pow((rArch - (rH * 1.26 + abs(p.y) * 0.14)) * 6.8, 2.0))
                 * smoothstep(0.08, 0.52, abs(p.y) / max(r, 0.01));
  float archPlasma = fastOrganicNoise(vec2(a * 3.0 - uMotionTime * 0.55, rArch * 7.0 - uBloomFlow * 0.4));
  float lensedHalo = archBand * (0.42 + archPlasma * 0.85) * doppler * shadowMask;

  // 3. Gravitationally Bent Deep-Space Starfield & Ambient Cosmic Veil
  float bend = 1.0 - (rH * rH * 0.85) / max(r * r, 0.08);
  vec2 bentUv = p * clamp(bend, 0.15, 1.2);
  vec2 starCell = floor((bentUv + vec2(uMotionTime * 0.012, 0.0)) * 22.0);
  vec2 starF = fract((bentUv + vec2(uMotionTime * 0.012, 0.0)) * 22.0) - 0.5;
  float sHash = hash12(starCell + 19.7);
  float stars = step(0.955, sHash) * smoothstep(0.28, 0.04, length(starF))
              * (0.45 + 0.55 * sin(uTime * 2.8 + sHash * 90.0)) * (0.65 + uAir * 0.55) * shadowMask;

  float cosmicVeil = fastOrganicNoise(bentUv * 1.8 + vec2(uMotionTime * 0.06, -uMotionTime * 0.04))
                   * smoothstep(1.9, 0.35, r) * (0.08 + uReverbSpace * 0.28) * shadowMask;

  // Composite: event horizon swallows everything behind it, front disk gleams right over it!
  float diskCombined = max(lensedHalo, frontDisk * mix(shadowMask, 1.0, isFrontArc));
  lum = clamp(diskCombined + photonRing * 0.95 + stars * 0.85 + cosmicVeil, 0.0, 1.0);

  vec2 orbTan = normalize(vec2(-p.y, p.x));
  angleNorm = (atan(orbTan.y, orbTan.x) / 3.14159265) * 0.5 + 0.5;
  edge = clamp(photonRing * 0.95 + smoothstep(0.45, 0.92, diskCombined) * 0.72, 0.0, 1.0);
  accent = clamp(photonRing + smoothstep(0.55, 1.0, diskCombined) * 0.85 + stars, 0.0, 1.0);

  // Astrophysical spectral color gradient:
  // Superheated inner ring -> incandescent gold/crimson (bass), swirling outer plasma -> magenta/violet (mids),
  // photon ring & lensed starlight -> glacial cyan/white (highs & reverb)!
  float heatGrad = smoothstep(1.45, rH * 1.05, r);
  vec3 hotCore   = mix(vec3(1.00, 0.74, 0.32), colBass * 1.15, clamp(bassHeat * 0.55, 0.0, 0.75));
  vec3 midPlasma = mix(vec3(0.92, 0.28, 0.58), colMid, clamp(midBloom * 0.65, 0.0, 0.85));
  vec3 outerMist = mix(vec3(0.24, 0.26, 0.78), colReverb, clamp(0.45 + reverbAura * 0.5, 0.0, 1.0));
  vec3 ringCol   = mix(vec3(0.95, 0.98, 1.00), colHigh, clamp(highSpark * 0.65, 0.0, 0.75));

  vec3 diskCol = mix(outerMist, midPlasma, smoothstep(0.10, 0.58, heatGrad));
  diskCol = mix(diskCol, hotCore, smoothstep(0.52, 0.96, heatGrad));

  rgb = diskCol * diskCombined * 1.25
      + ringCol * photonRing * 1.25
      + mix(vec3(0.95, 0.98, 1.0), colHigh, 0.5) * stars * 1.1
      + outerMist * cosmicVeil * 1.2;
  haloMask = clamp(cosmicVeil * 0.8 + smoothstep(1.05, 1.65, r) * diskCombined * 0.5, 0.0, 0.42);
}

// ============================================================================
// SUBJECT 9: GRAINS (Visual Audio Granulizer — Hann-Windowed Floating Micro-Grains!)
// Slices the audio ribbon into 30 overlapping Hann-windowed visual grains that
// spray & hover in stereo reverb clouds, flutter on highs, and pulse on bass!
// ============================================================================
void renderGrains(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  float react = uReactivity;
  float space = clamp(uSmoothReverb * uReverbDepth, 0.0, 1.2);
  float sprayY = 0.26 + space * 0.66 + uAir * 0.16;
  float sprayX = 0.78 + uStereoWidth * 0.55 + space * 0.22;

  // 1. Central Source Audio Tape / Harmonic Buffer Ribbon along y = 0
  float waveY = sin(uv.x * 5.2 - uMotionTime * 1.8) * (0.045 + uBass * 0.075 * react)
              + sin(uv.x * 13.0 + uMotionTime * 2.6) * (0.015 + uMid * 0.038 * react)
              + cos(uv.x * 27.0 - uBloomFlow * 4.0) * (0.006 + uHighMid * 0.022 * react);
  float distWave = abs(uv.y - waveY);
  float sourceRibbon = exp(-distWave * (26.0 - uBassImpulse * 8.0)) * (0.48 + uRms * 0.45);
  float tapeAxis = exp(-abs(uv.y) * 90.0) * 0.18;

  // 2. Three Softly Sweeping Granular Playhead Beams
  float playheads = 0.0;
  for (int pIdx = 0; pIdx < 3; pIdx++) {
    float fp = float(pIdx);
    float px = (fract(uMotionTime * (0.09 + fp * 0.035) + fp * 0.333) * 2.0 - 1.0) * 1.35;
    float beam = exp(-abs(uv.x - px) * 58.0) * exp(-abs(uv.y) * (2.6 - space * 1.1));
    playheads += beam * (0.28 + uImpulse * 0.38);
  }

  // 3. 38 Overlapping Hann-Windowed Visual Micro-Grains (true visual granular cloud!)
  float grainLum = 0.0;
  float grainEdge = 0.0;
  float dyingAsh = 0.0;
  vec3 grainRgb = vec3(0.0);

  const int NUM_GRAINS = 38;
  for (int i = 0; i < NUM_GRAINS; i++) {
    float fi = float(i);
    // Heavy reverb slows grain lifetime into a dreamy suspended cloud-freeze!
    float speed = mix(0.26, 0.10, clamp(space, 0.0, 1.0)) * (0.65 + hash12(vec2(fi, 2.3)) * 0.75);
    float rawAge = fi / float(NUM_GRAINS) + uBloomFlow * speed;
    float life = fract(rawAge);
    float gen = floor(rawAge) * float(NUM_GRAINS) + fi;

    // Classic Granular Synthesis Hann Window Envelope: sin(PI * life)^2
    float hann = sin(life * 3.1415926);
    hann *= hann;
    if (hann < 0.02) continue;

    float r1 = hash12(vec2(gen, 11.7)) * 2.0 - 1.0;
    float r2 = hash12(vec2(gen, 27.3)) * 2.0 - 1.0;
    float r3 = hash12(vec2(gen, 43.9));

    int band = i - (i / 3) * 3;
    float drift = (life - 0.5) * (0.28 + space * 0.45);
    vec2 gPos = vec2(
      r1 * sprayX + drift * sign(r1 + 0.01) * (0.4 + uStereoWidth * 0.8),
      r2 * sprayY * (0.38 + 0.62 * smoothstep(0.0, 0.6, life)) + sign(r2 + 0.01) * drift * 0.38
    );

    vec2 halfSize;
    float voiceGain;
    vec3 voiceCol;
    if (band == 0) {
      // Bass macro-grain: wide sculptural Hann-tapered audio slice pulsing with sub/bass
      halfSize = vec2(0.22 + r3 * 0.18, 0.042 + uBass * 0.028);
      voiceGain = 0.55 + uBass * 0.55 + uBassImpulse * 0.55;
      voiceCol = mix(vec3(1.00, 0.34, 0.44), colBass, clamp(bassHeat * 0.72, 0.0, 1.0));
    } else if (band == 1) {
      // Mid harmonic grain: medium sliced waveform capsule pulsing with mids/warmth
      halfSize = vec2(0.15 + r3 * 0.13, 0.030 + uMid * 0.020);
      voiceGain = 0.52 + uMid * 0.55 + uMidImpulse * 0.45;
      voiceCol = mix(vec3(0.94, 0.36, 0.84), colMid, clamp(midBloom * 0.78, 0.0, 1.0));
    } else {
      // High/air micro-grain: shimmering high-pitch grain shards fluttering in upper/lower cloud
      halfSize = vec2(0.08 + r3 * 0.08, 0.020 + uAir * 0.014);
      voiceGain = 0.50 + uHighMid * 0.50 + uAir * 0.60 + uHighImpulse * 0.55;
      voiceCol = mix(vec3(0.22, 0.94, 1.00), colHigh, clamp(highSpark * 0.85, 0.0, 1.0));
    }

    vec2 rel = uv - gPos;
    if (abs(rel.x) > halfSize.x + 0.04 || abs(rel.y) > halfSize.y + 0.04) continue;

    // True tapered Hann-window grain shape (peaks in center, tapers cleanly to points at both ends!)
    float xNorm = clamp(abs(rel.x) / halfSize.x, 0.0, 1.0);
    float envH = halfSize.y * (0.18 + 0.82 * cos(xNorm * 1.570796));
    float yNorm = abs(rel.y) / max(0.004, envH);
    float body = smoothstep(1.15, 0.15, yNorm) * smoothstep(1.05, 0.82, xNorm);
    // Internal audio waveform carrier oscillating inside the windowed grain!
    float carrier = 0.55 + 0.45 * cos(rel.x * (36.0 + float(band) * 26.0) - uMotionTime * 2.8);
    float ridge = exp(-abs(rel.y - sin(rel.x * (24.0 + float(band) * 18.0)) * envH * 0.55) * 75.0) * smoothstep(1.0, 0.65, xNorm);

    float gVal = (body * carrier * 0.72 + ridge * 0.85) * hann * clamp(voiceGain, 0.25, 1.35);
    grainLum = max(grainLum, gVal * 0.96);
    grainEdge = max(grainEdge, ridge * hann);
    grainRgb += voiceCol * gVal * 0.85;
    if (life > 0.72) {
      dyingAsh = max(dyingAsh, gVal * smoothstep(0.72, 0.96, life));
    }
  }

  lum = clamp(sourceRibbon + tapeAxis + playheads + grainLum, 0.0, 1.0);
  edge = clamp(grainEdge + sourceRibbon * 0.65, 0.0, 1.0);
  accent = clamp(grainLum * 0.90 + playheads * 0.85 + sourceRibbon * 0.75, 0.0, 1.0);
  angleNorm = 0.5; // crisp horizontal grain slices

  vec3 tapeCol = mix(vec3(0.76, 0.82, 0.95), mix(colMid, colHigh, uSmoothBrightness), 0.55);
  vec3 beamCol = mix(colReverb * 1.25, colHigh, 0.45);
  rgb = grainRgb + tapeCol * (sourceRibbon * 1.15 + tapeAxis) + beamCol * playheads * 1.1;
  haloMask = clamp(dyingAsh * 0.85, 0.0, 0.72);
}

// ============================================================================
// SUBJECT 10: GLITCH (Ryoji Ikeda / Alva Noto Abstract Data-Matrix Art)
// Surgical binary telemetry bars, micro-barcodes, stepped phase-error waves,
// and beat-quantized architectural cuts.
// ============================================================================
void renderGlitch(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  float stepId = uGlitchStep;
  float slowScroll = uMotionTime * 0.45;

  // 1. Horizontal Architectural Telemetry Bands (quantized 14-row data matrix!)
  float rowIdx = floor((uv.y + 1.0) * 7.0);
  float rowF = fract((uv.y + 1.0) * 7.0);
  float rowRnd = hash12(vec2(rowIdx, stepId * 1.37 + 3.1));

  // Beat-stepped horizontal slice shift per band (surgical Ikeda data-slip!)
  float bandShift = (rowRnd - 0.5) * (0.28 + uImpulse * 0.45) * step(0.45, rowRnd);
  float sx = uv.x + bandShift + (rowRnd > 0.5 ? slowScroll : -slowScroll) * (0.35 + rowRnd * 0.65);

  // Variable-frequency barcode columns inside each data row
  float colScale = mix(6.0, 34.0, step(0.55, hash12(vec2(rowIdx, stepId * 0.5 + 9.2))));
  float colIdx = floor(sx * colScale);
  float cellRnd = hash12(vec2(colIdx, rowIdx + stepId * 2.13));

  // Density responds musically to loudness & highs without chaotic flickering
  float activeThresh = clamp(0.74 - uRms * 0.24 - uHighMid * 0.18 - uImpulse * 0.16, 0.24, 0.84);
  float barMask = step(activeThresh, cellRnd) * smoothstep(0.06, 0.12, rowF) * smoothstep(0.94, 0.88, rowF);

  // 2. Macro Vertical Structural Slabs pulsed by Sub-Bass / Kick!
  float vCol = floor(uv.x * 5.0 + 10.0);
  float vRnd = hash12(vec2(vCol, floor(stepId * 0.5) + 17.4));
  float vSlab = step(0.72 - uBass * 0.25 - uBassImpulse * 0.28, vRnd) * (0.28 + uBass * 0.55);

  // 3. Stepped Alva Noto Oscilloscope / Phase-Error Pulse Trace across center
  float qx = floor(uv.x * 26.0) / 26.0;
  float qAmp = (hash12(vec2(qx * 19.0, stepId + 5.7)) * 2.0 - 1.0)
             * (0.10 + uMid * 0.24 + uImpulse * 0.26)
             * exp(-abs(uv.x) * 0.65);
  float traceLine = exp(-abs(uv.y - qAmp) * 58.0);
  float centerAxis = exp(-abs(uv.y) * 140.0) * 0.38;

  // 4. Fine High-Frequency Micro-Barcode Strip & Precision Calibration Hairlines
  float microTrack = step(0.76, abs(uv.y)) * step(abs(uv.y), 0.86);
  float microCol = floor((uv.x + slowScroll * 1.4) * 64.0);
  float microTick = step(0.52 - uAir * 0.24, hash12(vec2(microCol, stepId * 3.0 + sign(uv.y)))) * microTrack;
  float vHair = exp(-abs(fract(uv.x * 4.0 + 0.5) - 0.5) * 90.0) * 0.22;

  lum = clamp(barMask * (0.62 + cellRnd * 0.38) + vSlab * 0.45 + traceLine * 0.98 + centerAxis + microTick * 0.85 + vHair, 0.0, 1.0);
  edge = clamp(traceLine + microTick * 0.85 + exp(-abs(rowF - 0.10) * 45.0) * barMask, 0.0, 1.0);
  accent = clamp(traceLine + microTick + step(0.88, cellRnd) * barMask, 0.0, 1.0);
  angleNorm = traceLine > 0.35 ? 0.5 : 0.75; // crisp orthogonal - and | strokes!

  // Iconic Ikeda / Alva Noto stark white + surgical error-crimson (bass) & cyan (highs) & UV reverb!
  vec3 dataWhite = vec3(0.95, 0.96, 0.98);
  vec3 errRed    = mix(vec3(1.00, 0.12, 0.22), colBass, 0.5);
  vec3 errCyan   = mix(vec3(0.10, 0.95, 1.00), colHigh, 0.5);

  float isErrorRed = step(0.86, cellRnd) * clamp(0.35 + bassHeat * 0.85, 0.0, 1.0);
  float isErrorCyan = step(0.76, cellRnd) * (1.0 - isErrorRed) * clamp(0.35 + highSpark * 0.85, 0.0, 1.0);

  vec3 barCol = mix(dataWhite, errRed, isErrorRed);
  barCol = mix(barCol, errCyan, isErrorCyan);

  rgb = barCol * barMask * 1.05
      + mix(colReverb * 0.65, errRed * 0.75, clamp(bassHeat * 0.6, 0.0, 1.0)) * vSlab * 0.65
      + mix(dataWhite, errCyan, clamp(highSpark * 0.7, 0.0, 0.85)) * (traceLine * 1.15 + microTick * 0.95)
      + colReverb * (vHair + centerAxis) * (0.65 + reverbAura * 0.6);
  haloMask = 0.0;
}

// ============================================================================
// SUBJECT 11: NEBULA (Ambient Deep-Space Cosmic Cloud & Ionized Star Filaments)
// ============================================================================
void renderNebula(
  vec2 uv, vec3 colBass, vec3 colMid, vec3 colHigh, vec3 colReverb,
  float bassHeat, float midBloom, float highSpark, float reverbAura,
  out vec3 rgb, out float lum, out float edge, out float angleNorm, out float accent, out float haloMask
) {
  float drift = uMotionTime * 0.16 + uBloomFlow * 0.06;
  vec2 p = uv * (0.95 - uSmoothReverb * 0.08) + vec2(uStereoBalance * 0.12, 0.0);

  // Double-domain-warped interstellar gas clouds (fast zero-hash smooth cosmic billows!)
  vec2 w1 = vec2(
    fastOrganicNoise(p * 1.15 + vec2(drift * 0.6, -drift * 0.3)),
    fastOrganicNoise(p * 1.15 + vec2(-drift * 0.4 + 4.2, drift * 0.5 + 1.9))
  ) * 2.0 - 1.0;

  vec2 q = p + w1 * (0.58 + uBloomOpen * 0.24 + uSmoothReverb * 0.25);
  float cloudA = fastOrganicNoise(q * 1.35 + vec2(drift * 0.3, drift * 0.2));
  float cloudB = fastOrganicNoise(q * 2.60 - w1 * 0.75 - vec2(drift * 0.5, 0.0));

  // Luminous ionized filament ridges + dramatic dark cosmic dust lanes!
  float ridge1 = pow(clamp(1.0 - abs(cloudA * 2.0 - 1.0), 0.0, 1.0), 2.8);
  float ridge2 = pow(clamp(1.0 - abs(cloudB * 2.0 - 1.0), 0.0, 1.0), 3.4);
  float dustLane = smoothstep(0.22, 0.78, fastOrganicNoise(p * 1.85 - w1 * 0.45 + vec2(7.1, 2.3)));

  float radialEnvelope = smoothstep(1.95, 0.25, length(uv * vec2(0.82, 1.05)));
  float gasDensity = (cloudA * 0.42 + ridge1 * 0.78 + ridge2 * 0.58) * (0.35 + 0.65 * dustLane) * radialEnvelope;
  gasDensity *= (0.72 + uRms * 0.38 + uReverbSpace * 0.35);

  // 2-layer parallax deep-space starfield
  float stars = 0.0;
  for (int sl = 0; sl < 2; sl++) {
    float fsl = float(sl);
    float scale = 18.0 + fsl * 14.0;
    vec2 sp = (uv + vec2(drift * (0.04 + fsl * 0.03), drift * 0.015)) * scale;
    vec2 sc = floor(sp);
    vec2 sf = fract(sp) - 0.5;
    float sh = hash12(sc + fsl * 53.7);
    if (sh > 0.945) {
      vec2 j = (vec2(hash12(sc + 3.1), hash12(sc + 8.7)) - 0.5) * 0.48;
      float dStar = length(sf - j);
      float tw = 0.45 + 0.55 * sin(uTime * (2.2 + fsl) + sh * 140.0);
      stars = max(stars, smoothstep(0.24, 0.03, dStar) * tw * (0.7 + uAir * 0.5));
    }
  }

  // 3 Luminous Pulsar Star-Beacons with crisp 4-point diffraction spikes!
  float beacons = 0.0;
  for (int b = 0; b < 3; b++) {
    float fb = float(b);
    vec2 bp = vec2(
      sin(fb * 2.15 + 0.5 + drift * 0.25) * 0.78,
      cos(fb * 1.85 + 1.1 - drift * 0.20) * 0.48
    );
    vec2 bd = uv - bp;
    float br = length(bd);
    float core = exp(-br * (18.0 - uImpulse * 5.0));
    float spikeX = exp(-abs(bd.y) * 95.0) * exp(-abs(bd.x) * 7.5);
    float spikeY = exp(-abs(bd.x) * 95.0) * exp(-abs(bd.y) * 7.5);
    float flare = (core + (spikeX + spikeY) * (0.65 + uHighImpulse * 0.55 + uAir * 0.45));
    beacons += flare * (0.65 + 0.35 * sin(uTime * 1.6 + fb * 2.5));
  }

  lum = clamp(gasDensity + stars * 0.85 + beacons * 0.95, 0.0, 1.0);

  // Tangent follows the swirling ionized nebula filaments
  vec2 filTan = normalize(vec2(-w1.y, w1.x) + vec2(0.01, 0.0));
  angleNorm = (atan(filTan.y, filTan.x) / 3.14159265) * 0.5 + 0.5;
  edge = clamp(ridge1 * 0.72 + ridge2 * 0.85 + clamp(beacons, 0.0, 1.0) * 0.6, 0.0, 1.0);
  accent = clamp(ridge2 * 0.85 + beacons + stars * 0.9, 0.0, 1.0);

  // Cosmic James-Webb-meets-ASCII palette:
  // Deep indigo abyss -> ruby/rose star-nursery cores (bass) -> magenta/violet clouds (mids) -> cyan ionized rims (highs)!
  vec3 deepSpace = mix(vec3(0.16, 0.14, 0.56), colReverb, clamp(0.45 + reverbAura * 0.55, 0.0, 1.0));
  vec3 warmCore  = mix(vec3(0.96, 0.28, 0.46), colBass, clamp(bassHeat * 0.65, 0.0, 0.9));
  vec3 midCloud  = mix(vec3(0.76, 0.28, 0.92), colMid, clamp(midBloom * 0.72, 0.0, 0.9));
  vec3 ionRim    = mix(vec3(0.18, 0.92, 1.00), colHigh, clamp(highSpark * 0.85, 0.0, 1.0));

  vec3 nebCol = mix(deepSpace, midCloud, smoothstep(0.15, 0.68, cloudA));
  nebCol = mix(nebCol, warmCore, smoothstep(0.45, 0.95, ridge1) * (0.45 + bassHeat * 0.55));
  nebCol = mix(nebCol, ionRim, smoothstep(0.35, 0.92, ridge2) * (0.55 + highSpark * 0.45));

  rgb = nebCol * gasDensity * 1.22
      + mix(vec3(0.95, 0.98, 1.0), ionRim, 0.45) * (stars * 1.05 + beacons * 1.25);
  haloMask = clamp(smoothstep(0.45, 0.95, cloudA) * 0.25 * uSmoothReverb, 0.0, 0.20);
}

// ============================================================================
// MAIN DISPATCHER + FREQUENCY-DRIVEN SPECTRAL COLOR SHADING
// ============================================================================
void main() {
  vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
  vec2 uv = (vUv - 0.5) * 2.0 * aspect;

  float cReact = uColorReact;
  float bassHeat = clamp((uSubBass * 0.55 + uBass * 0.55 + uBassImpulse * 0.90) * cReact, 0.0, 1.35);
  float midBloom = clamp((uLowMid * 0.45 + uMid * 0.65 + uMidImpulse * 0.80) * cReact, 0.0, 1.35);
  float highSpark = clamp((uHighMid * 0.55 + uAir * 0.78 + uHighImpulse * 0.95) * cReact, 0.0, 1.35);
  float reverbAura = clamp(uReverbSpace * uReverbDepth * cReact, 0.0, 1.30);

  vec3 colBass   = vec3(1.00, 0.16, 0.24);
  vec3 colMid    = mix(vec3(0.95, 0.28, 0.82), vec3(1.00, 0.68, 0.24), uWarmth);
  vec3 colHigh   = vec3(0.18, 0.94, 1.00);
  vec3 colReverb = vec3(0.36, 0.30, 1.00);

  vec3 rgb = vec3(0.0);
  float lum = 0.0;
  float edge = 0.0;
  float angleNorm = 0.5;
  float accent = 0.0;
  float haloMask = 0.0;

  if (uSubject == 3) {
    renderCymatics(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }
  if (uSubject == 4) {
    renderVortex(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }
  if (uSubject == 5) {
    renderSacred(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }
  if (uSubject == 6) {
    renderTerrain(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }
  if (uSubject == 7) {
    renderWaves(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }
  if (uSubject == 8) {
    renderCosmos(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }
  if (uSubject == 9) {
    renderGrains(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }
  if (uSubject == 10) {
    renderGlitch(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }
  if (uSubject == 11) {
    renderNebula(uv, colBass, colMid, colHigh, colReverb, bassHeat, midBloom, highSpark, reverbAura, rgb, lum, edge, angleNorm, accent, haloMask);
    outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
    outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
    return;
  }

  // Sculptural 3D SDF Raymarched Subjects (0 = Eye, 1 = Rose, 2 = Liquid Orb)
  FrameCtx fc = buildFrameCtx();
  float camZ = uSubject == 1 ? 3.25 : (uSubject == 2 ? 3.55 : 3.32);
  camZ -= uBassImpulse * 0.12 * uReactivity * fc.calmScale;
  camZ += fc.reverb * 0.15;

  vec3 ro = vec3(0.0, 0.0, camZ);
  vec3 rd = normalize(vec3(uv, -1.85));

  // Analytical sphere-intersection skip: rays that miss the subject's bounding sphere skip the raymarch loop completely!
  float boundR = uSubject == 2 ? 2.25 : 2.12;
  float bProj = dot(ro, rd);
  float cSph = dot(ro, ro) - boundR * boundR;
  float disc = bProj * bProj - cSph;

  float t = 0.0;
  Hit hit = Hit(7.0, 0.0, 0.0);
  bool didHit = false;

  if (disc > 0.0) {
    float sqD = sqrt(disc);
    t = max(0.0, -bProj - sqD);
    float tEnd = min(7.0, -bProj + sqD);

    for (int i = 0; i < 76; i++) {
      vec3 p = ro + rd * t;
      hit = mapScene(p, fc);
      if (hit.d < 0.0032) {
        didHit = true;
        break;
      }
      t += hit.d;
      if (t > tEnd) break;
    }
  }

  if (didHit) {
    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p, fc);
    vec3 v = -rd;

    vec3 lKey = normalize(vec3(0.62, 0.76, 0.88));
    vec3 lRim = normalize(vec3(-0.75, 0.35, -0.55));
    float diff = max(dot(n, lKey), 0.0);
    float wrapDiff = max(0.0, (dot(n, lKey) + 0.35) / 1.35);
    float fresnel = pow(1.0 - max(dot(n, v), 0.0), 2.5);
    vec3 hKey = normalize(lKey + v);
    float spec = pow(max(dot(n, hKey), 0.0), 46.0);
    float rimLight = pow(max(dot(n, lRim), 0.0), 2.0) * fresnel;

    vec2 tangent = vec2(-n.y, n.x);
    angleNorm = (atan(tangent.y, tangent.x) / 3.14159265) * 0.5 + 0.5;
    edge = smoothstep(0.32, 0.82, fresnel);

    if (hit.mat < 1.5) {
      vec3 ep = p;
      ep.y -= fc.eyeBobY;
      ep.xz *= fc.eyeRotXZ;
      ep.yz *= fc.eyeRotYZ;

      float gazeX = sin(uMotionTime * 0.65) * (0.06 + uPace * 0.12) + uStereoBalance * 0.22;
      float gazeY = cos(uMotionTime * 0.48) * (0.04 + uPace * 0.07);
      ep.xz *= rot2(gazeX);
      ep.yz *= rot2(gazeY);

      float irisR = length(ep.xy);
      float irisAng = atan(ep.y, ep.x);
      float pupilR = clamp(
        0.19 + uBassImpulse * 0.12 * uReactivity + uImpulse * 0.05 * uReactivity - uBrightness * 0.04,
        0.12,
        0.36
      );
      float outerIrisR = 0.57;

      if (ep.z > 0.0 && irisR < outerIrisR) {
        if (irisR < pupilR) {
          lum = 0.03;
          rgb = vec3(0.02, 0.02, 0.04);
          float pupilEdge = smoothstep(pupilR - 0.032, pupilR, irisR);
          edge = max(edge, pupilEdge * 0.88);
          rgb += colBass * pupilEdge * (0.38 + bassHeat * 0.55);
        } else {
          float normR = (irisR - pupilR) / max(0.05, outerIrisR - pupilR);
          float warp = fbm2(vec2(cos(irisAng) * 3.2 + uMotionTime * 0.16, sin(irisAng) * 3.2 + normR * 3.6));
          float fibers = 0.5 + 0.5 * sin(irisAng * 38.0 + warp * 5.8);
          float microFibers = 0.5 + 0.5 * sin(irisAng * 92.0 - normR * 18.0 + uMotionTime * 0.9);
          float crypts = smoothstep(0.32, 0.72, fastOrganicNoise(vec2(irisAng * 4.5, normR * 9.0 + warp * 2.0)));
          float furrows = 0.5 + 0.5 * sin(normR * 28.0 + warp * 3.0);
          float collarette = exp(-pow((normR - 0.22) * 8.5, 2.0));
          float limbus = smoothstep(0.79, 1.0, normR);

          float wavePos = fract(uImpulsePhase);
          float wave = exp(-pow((normR - wavePos) * 7.5, 2.0)) * (uImpulse * 0.85 + uMidImpulse * 0.45) * uReactivity;

          float irisPattern = mix(0.20, 0.94, fibers * 0.52 + microFibers * 0.28 + crypts * 0.20);
          irisPattern *= (0.86 + 0.14 * furrows);
          irisPattern += collarette * (0.44 + uBrightness * 0.34) + wave * 0.62;
          irisPattern *= (1.0 - limbus * 0.82);
          lum = clamp(irisPattern * (0.45 + wrapDiff * 0.65), 0.05, 1.0);

          vec3 innerRingCol = mix(vec3(1.00, 0.66, 0.26), colBass, clamp(bassHeat * 0.75, 0.0, 1.0));
          vec3 midIrisCol   = mix(vec3(0.22, 0.54, 0.96), colMid, clamp(midBloom * 0.72, 0.0, 1.0));
          vec3 outerIrisCol = mix(vec3(0.14, 0.72, 0.88), colHigh, clamp(highSpark * 0.85, 0.0, 1.0));

          vec3 irisHue = mix(innerRingCol, midIrisCol, smoothstep(0.12, 0.52, normR));
          irisHue = mix(irisHue, outerIrisCol, smoothstep(0.55, 0.95, normR));
          irisHue = mix(irisHue, mix(colHigh, vec3(1.0), 0.4), clamp(wave * 0.75, 0.0, 0.85));

          rgb = irisHue * (0.35 + lum * 0.95);
          accent = clamp(collarette * 0.75 + fibers * 0.45 + wave * 0.95, 0.0, 1.0);
          edge = max(edge, limbus * 0.86 + collarette * 0.44);
        }
      } else {
        float lidShadow = smoothstep(0.62, 0.15, abs(p.y));
        float veins = smoothstep(0.74, 0.95, fastOrganicNoise(ep.xy * 10.0 + vec2(uMotionTime * 0.25, 0.0))) * (0.08 + uRoughness * 0.35);
        lum = clamp((0.36 + wrapDiff * 0.52) * (0.58 + 0.42 * lidShadow) - veins, 0.06, 0.92);
        vec3 scleraCol = mix(vec3(0.76, 0.80, 0.90), vec3(0.98, 0.96, 0.95), lidShadow);
        scleraCol = mix(scleraCol, colReverb * 1.1, reverbAura * 0.22 * (1.0 - lidShadow));
        scleraCol = mix(scleraCol, colBass, veins * 1.6);
        rgb = scleraCol * lum;
        accent = veins * 0.85;
      }

      vec3 c1 = normalize(vec3(0.42, 0.52, 0.85));
      vec3 c2 = normalize(vec3(-0.34, -0.28, 0.90));
      float catch1 = pow(max(dot(n, normalize(c1 + v)), 0.0), 105.0);
      float catch2 = pow(max(dot(n, normalize(c2 + v)), 0.0), 150.0) * 0.65;
      float catchTotal = (catch1 + catch2) * (0.95 + uBrightness * 0.5 + uHighImpulse * 0.45);
      vec3 catchCol = mix(vec3(1.0), colHigh, clamp(highSpark * 0.55, 0.0, 0.65));
      lum = clamp(lum + catchTotal, 0.0, 1.0);
      rgb = clamp(rgb + catchCol * catchTotal * 1.2, 0.0, 1.35);
      accent = clamp(accent + catchTotal, 0.0, 1.0);

    } else if (hit.mat < 2.5) {
      float marginGlow = 1.0 - hit.aux;
      float lidShade = 0.14 + diff * 0.52 + rimLight * 0.85 + spec * 0.28;
      lum = clamp(lidShade + marginGlow * (0.34 + uImpulse * 0.22 * uReactivity), 0.05, 1.0);

      vec3 lidBase = mix(vec3(0.32, 0.26, 0.42), vec3(0.84, 0.72, 0.78), diff);
      vec3 rimHue = mix(colMid, colHigh, clamp(highSpark * 0.65, 0.0, 1.0));
      rimHue = mix(rimHue, colReverb, reverbAura * 0.45);
      rgb = lidBase * (0.28 + diff * 0.75) + rimHue * (marginGlow * 0.55 + rimLight * 0.72);
      edge = max(edge, marginGlow * 0.92);
      accent = clamp(marginGlow * (0.45 + highSpark * 0.35), 0.0, 1.0);

    } else if (hit.mat < 4.2) {
      float ember = clamp((hit.mat - 3.0) / 0.92, 0.0, 1.0);
      float depthAO = smoothstep(0.06, 0.92, hit.aux);
      float velvet = pow(max(dot(n, lKey), 0.0), 1.30);
      float subsurfRim = pow(fresnel, 1.30) * (0.50 + 0.60 * depthAO);
      float tipGlow = smoothstep(0.56, 0.96, hit.aux);

      float radialP = length(p.xy);
      float flowVein = 0.5 + 0.5 * sin(atan(p.y, p.x) * 34.0 + radialP * 16.0 - uBloomFlow * 4.0);
      float silkFolds = 0.5 + 0.5 * sin(radialP * 22.0 - uBloomFlow * 5.0 + p.z * 8.0);

      lum = (0.04 + velvet * 0.50) * (0.22 + 0.78 * depthAO)
          + subsurfRim * (0.64 + uBrightness * 0.34)
          + tipGlow * (0.42 + uImpulse * 0.28 * uReactivity)
          + spec * 0.48 * depthAO
          + flowVein * 0.07 * depthAO
          + silkFolds * 0.05 * depthAO;

      float emberFlare = pow(ember, 1.35) * (0.62 + uHighImpulse * 0.35 + uBrightness * 0.25);
      lum = clamp(lum * (1.0 - ember * 0.28) + emberFlare, 0.04, 1.0);

      vec3 corePetal = mix(vec3(0.38, 0.02, 0.12), colBass * 1.08, clamp(0.35 + bassHeat * 0.68, 0.0, 1.0));
      vec3 midPetal  = mix(vec3(0.96, 0.14, 0.32), colMid, clamp(midBloom * 0.62, 0.0, 0.85));
      vec3 outerEthereal = mix(colHigh, vec3(0.24, 0.92, 0.66), clamp(uLowMid * 0.45, 0.0, 0.5));
      vec3 tipPetal  = mix(vec3(1.00, 0.70, 0.78), outerEthereal, clamp(highSpark * 0.72, 0.0, 0.90));

      vec3 petalCol = mix(corePetal, midPetal, depthAO);
      petalCol = mix(petalCol, tipPetal, tipGlow * 0.80);
      vec3 rimCol = mix(tipPetal, colReverb * 1.25, clamp(reverbAura * 0.55, 0.0, 0.72));

      vec3 emberCol = mix(
        mix(vec3(1.00, 0.58, 0.24), vec3(1.00, 0.32, 0.78), clamp(midBloom * 0.7, 0.0, 1.0)),
        mix(colHigh, colReverb * 1.3, clamp(reverbAura * 0.6, 0.0, 0.8)),
        clamp(ember * 0.65 + highSpark * 0.45, 0.0, 1.0)
      );

      rgb = petalCol * (0.24 + lum * 0.96)
          + rimCol * subsurfRim * 0.65
          + mix(vec3(1.0), colHigh, highSpark * 0.55) * spec * 0.55;
      rgb = mix(rgb, emberCol * (0.95 + emberFlare * 0.65), clamp(ember * 0.85, 0.0, 0.92));

      edge = clamp(max(edge, tipGlow * 0.86 + subsurfRim * 0.70 + ember * 0.65), 0.0, 1.0);
      accent = clamp(tipGlow * 0.80 + subsurfRim * 0.58 + ember * 0.95, 0.0, 1.0);
      haloMask = clamp(ember, 0.0, 1.0);

    } else if (hit.mat < 5.5) {
      vec3 refl = reflect(-v, n);
      float chromeBand = smoothstep(0.15, 0.92, abs(sin(refl.y * 6.0 + refl.x * 3.0 + uMotionTime * 0.6)));
      float spikeGlow = hit.aux;
      lum = clamp(
        0.08 + diff * 0.32 + chromeBand * 0.42 + fresnel * (0.72 + uBrightness * 0.28) + spec * 0.82 + spikeGlow * 0.32,
        0.04,
        1.0
      );

      float filmPhase = dot(n, v) * 1.5 + spikeGlow * 0.85 + uMotionTime * 0.15;
      vec3 irid = 0.55 + 0.45 * cos(6.28318 * (filmPhase + vec3(0.0, 0.33, 0.67)));
      vec3 freqCol = normalize(colBass * (0.35 + bassHeat) + colMid * (0.35 + midBloom) + colHigh * (0.35 + highSpark) + 0.01) * 1.35;
      vec3 orbCol = mix(vec3(0.65, 0.72, 0.85), mix(irid, freqCol, 0.55), clamp(0.45 + cReact * 0.55, 0.0, 1.0));

      rgb = orbCol * (0.28 + lum * 0.95) + colBass * spikeGlow * bassHeat * 0.45 + colHigh * fresnel * highSpark * 0.55;
      edge = clamp(max(edge, smoothstep(0.42, 0.88, spikeGlow) * 0.86), 0.0, 1.0);
      accent = clamp(fresnel * 0.68 + spikeGlow * 0.72 + spec * 0.8, 0.0, 1.0);

    } else {
      float ringPulse = 0.62 + uImpulse * 0.38 * uReactivity + uHighMid * 0.25;
      lum = clamp((0.45 + diff * 0.4 + fresnel * 0.55) * ringPulse * hit.aux, 0.15, 1.0);
      vec3 ringHue = hit.aux > 0.85
        ? mix(colHigh, colMid, clamp(midBloom * 0.5, 0.0, 0.65))
        : mix(colMid, colReverb, clamp(0.35 + reverbAura * 0.5, 0.0, 0.85));
      rgb = ringHue * (0.55 + lum * 0.85);
      edge = 0.92;
      accent = clamp(0.80 * ringPulse, 0.0, 1.0);
    }
  } else {
    float r = length(uv);
    float reverb = clamp(uReverbSpace * uReverbDepth, 0.0, 1.4);

    float ringWave = sin(r * 13.0 - uBloomFlow * 2.2 - uImpulsePhase * 6.28318);
    float ringMask = smoothstep(0.86, 0.99, ringWave)
                   * smoothstep(1.9, 0.65, r)
                   * smoothstep(0.42, 0.88, r);
    float haloEnergy = ringMask * (reverb * 0.28 + uImpulse * 0.24 * uReactivity);
    float aura = exp(-pow((r - 0.95) * 2.1, 2.0)) * reverb * (0.15 + uRms * 0.16);

    float ashSpark = 0.0;
    vec3 ashHue = vec3(1.0, 0.45, 0.65);
    if (uSubject == 1 && r > 0.55 && r < 1.85) {
      float theta = atan(uv.y, uv.x);
      for (int layer = 0; layer < 2; layer++) {
        float fl = float(layer);
        float swirl = theta - r * (0.85 + fl * 0.45) - uMotionTime * (0.12 - fl * 0.05);
        vec2 polarGrid = vec2(swirl * (11.0 + fl * 7.0), r * (14.0 + fl * 6.0) - uBloomFlow * (1.85 + fl * 0.95));
        vec2 cellId = floor(polarGrid);
        vec2 cellF = fract(polarGrid) - 0.5;
        float rnd = hash12(cellId + fl * 37.3);
        if (rnd > 0.72) {
          vec2 jitter = vec2(hash12(cellId + 13.1) - 0.5, hash12(cellId + 29.7) - 0.5) * 0.52;
          float dDot = length(cellF - jitter);
          float mote = smoothstep(0.26, 0.04, dDot);
          float radialBand = smoothstep(0.55, 0.92, r) * smoothstep(1.85, 0.96, r);
          float twinkle = 0.45 + 0.55 * sin(uTime * 3.2 + rnd * 90.0);
          ashSpark = max(ashSpark, mote * radialBand * twinkle * (0.72 + uImpulse * 0.35));
        }
      }
      ashHue = mix(
        mix(vec3(1.00, 0.42, 0.56), colMid, clamp(midBloom * 0.65, 0.0, 1.0)),
        mix(colHigh, colReverb * 1.25, clamp(reverbAura * 0.5, 0.0, 0.8)),
        smoothstep(0.85, 1.65, r)
      );
    }

    lum = clamp(haloEnergy + aura + ashSpark * 0.82, 0.0, 0.92);
    vec3 spaceHue = mix(colReverb, colHigh, clamp(highSpark * 0.45, 0.0, 0.6));
    spaceHue = mix(spaceHue, colMid, clamp(midBloom * 0.35, 0.0, 0.5));
    rgb = spaceHue * (haloEnergy + aura) * 1.15 + ashHue * ashSpark * 1.15;
    accent = clamp(haloEnergy * 1.1 + aura * 0.8 + ashSpark * 0.95, 0.0, 1.0);
    edge = ringMask * 0.45 * clamp(reverb + uImpulse, 0.0, 1.0);
    haloMask = clamp(max(lum * 1.1, ashSpark), 0.0, 1.0);
    vec2 tangent = vec2(-uv.y, uv.x);
    angleNorm = (atan(tangent.y, tangent.x) / 3.14159265) * 0.5 + 0.5;
  }

  outColor = vec4(clamp(rgb, 0.0, 1.0), clamp(accent, 0.0, 1.0));
  outMeta  = vec4(clamp(lum, 0.0, 1.0), clamp(edge, 0.0, 1.0), angleNorm, clamp(haloMask, 0.0, 1.0));
}
`;
