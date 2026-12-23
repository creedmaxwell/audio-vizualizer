export const FEEDBACK_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
layout(location = 0) out vec4 outColor; // Persisted full-RGB spectral color + accent
layout(location = 1) out vec4 outMeta;  // Persisted lum, edge, angle, ember/trail mask

uniform sampler2D uSceneColorTex;
uniform sampler2D uSceneMetaTex;
uniform sampler2D uPrevColorTex;
uniform sampler2D uPrevMetaTex;
uniform vec2 uTexelSize;
uniform float uMotionTime;
uniform float uReverbSpace;
uniform float uDecayTail;
uniform float uStereoWidth;
uniform float uImpulse;
uniform float uReverbDepth;
uniform float uColorReact;

/**
 * Full-Color Acoustic Space & Disintegration Ash Persistence Pass (WebGL2 MRT):
 *  - Reverb space stretches echoing colored trails radially with spatial diffusion.
 *  - Disintegrating rose embers (meta.a) ride a gentle outward spiral breeze so
 *    crumbling outer petals blow away as glowing ash dust into the void!
 */
void main() {
  vec4 currCol  = texture(uSceneColorTex, vUv);
  vec4 currMeta = texture(uSceneMetaTex, vUv);
  vec4 prevMetaRaw = texture(uPrevMetaTex, vUv);

  float space = clamp(uReverbSpace * uReverbDepth, 0.0, 1.45);
  float effSpace = clamp(space, 0.0, 1.0);
  // Active ember/disintegration energy carries its own gentle outward wind drift
  float emberDrive = max(currMeta.a, prevMetaRaw.a);

  // Outward radial acoustic expansion + subtle spiral breeze on disintegrating ash
  vec2 fromCenter = vUv - 0.5;
  float expand = mix(0.0007, 0.0095, effSpace)
               + uImpulse * 0.0035 * effSpace
               + emberDrive * 0.0052;
  vec2 swirlWind = vec2(-fromCenter.y, fromCenter.x) * (0.0038 * emberDrive);
  vec2 drift = vec2(
    sin(uMotionTime * 0.8 + vUv.y * 5.0) * 0.0016 * uStereoWidth * effSpace,
    0.0015 * effSpace + 0.0014 * emberDrive
  );
  vec2 prevUv = 0.5 + fromCenter * (1.0 - expand) - swirlWind - drift;

  // Soft spatial diffusion blur (gentler on embers so dust specks stay crisp!)
  float diffWeight = max(effSpace * 0.85, emberDrive * 0.35);
  vec2 spread = uTexelSize * mix(0.6, 2.5, effSpace);
  vec2 stereoDx = vec2(spread.x * (1.0 + uStereoWidth * 1.5), 0.0);
  vec2 dy = vec2(0.0, spread.y);

  vec4 pColC = texture(uPrevColorTex, prevUv);
  vec4 pColL = texture(uPrevColorTex, prevUv - stereoDx);
  vec4 pColR = texture(uPrevColorTex, prevUv + stereoDx);
  vec4 pColU = texture(uPrevColorTex, prevUv + dy);
  vec4 pColD = texture(uPrevColorTex, prevUv - dy);
  vec4 prevCol = mix(pColC, pColC * 0.44 + (pColL + pColR + pColU + pColD) * 0.14, diffWeight);

  vec4 pMetaC = texture(uPrevMetaTex, prevUv);
  vec4 pMetaL = texture(uPrevMetaTex, prevUv - stereoDx);
  vec4 pMetaR = texture(uPrevMetaTex, prevUv + stereoDx);
  vec4 pMetaU = texture(uPrevMetaTex, prevUv + dy);
  vec4 pMetaD = texture(uPrevMetaTex, prevUv - dy);
  vec4 prevMeta = mix(pMetaC, pMetaC * 0.44 + (pMetaL + pMetaR + pMetaU + pMetaD) * 0.14, diffWeight);

  float tailBoost = clamp(uDecayTail * 0.25, 0.0, 0.22);
  float baseDecay = mix(0.14, 0.86, clamp(effSpace * 0.85 + tailBoost * effSpace, 0.0, 1.0));
  // Disintegrating petal ash lingers smoothly as it drifts outward even on dry songs!
  float decay = max(baseDecay, emberDrive * 0.74);

  vec3 agedTrailRgb = prevCol.rgb * mix(vec3(1.0), vec3(0.88, 0.90, 1.12), effSpace * 0.35 * clamp(uColorReact, 0.0, 1.0));
  vec3 fadedRgb = agedTrailRgb * decay;
  float fadedLum = prevMeta.r * decay;

  // Foreground solid subject stays crisp while disintegrating embers & trails float freely
  float fgWeight = smoothstep(0.04, 0.24, currMeta.r) * (1.0 - currMeta.a * 0.55);
  vec3 mergedRgb = mix(max(currCol.rgb, fadedRgb), max(currCol.rgb, fadedRgb * 0.55), fgWeight);
  mergedRgb = clamp(mergedRgb + fadedRgb * 0.10 * max(effSpace, emberDrive * 0.5), 0.0, 1.0);

  float mergedLum = clamp(max(currMeta.r, fadedLum) + fadedLum * 0.09 * effSpace, 0.0, 1.0);
  float mergedEdge = max(currMeta.g, prevMeta.g * mix(0.08, 0.52, effSpace));
  float mergedAngle = currMeta.g >= prevMeta.g * 0.5 ? currMeta.b : prevMeta.b;
  float mergedAccent = max(currCol.a, prevCol.a * min(0.90, decay * 1.04));
  float nextEmber = max(currMeta.a, prevMeta.a * min(0.84, max(0.68, decay * 0.96)));

  outColor = vec4(mergedRgb, mergedAccent);
  outMeta  = vec4(mergedLum, mergedEdge, mergedAngle, nextEmber);
}
`;
