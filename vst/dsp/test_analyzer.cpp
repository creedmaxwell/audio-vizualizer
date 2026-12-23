#include "AudioAnalyzer.hpp"

#include <cmath>
#include <cstdint>
#include <iostream>
#include <random>
#include <vector>

namespace {

constexpr double kSampleRate = 44100.0;
constexpr int kHop = 735; // 60 Hz frame hop at 44.1 kHz
constexpr float kDt = static_cast<float>(kHop / kSampleRate);

bool require(bool cond, const char* msg) {
  if (!cond) {
    std::cerr << "[FAIL] " << msg << "\n";
    return false;
  }
  return true;
}

} // namespace

int main() {
  bool ok = true;
  asciiviz::AudioAnalyzer analyzer;
  analyzer.prepare(kSampleRate);

  std::vector<float> bufL(kHop, 0.0f);
  std::vector<float> bufR(kHop, 0.0f);

  // --- TEST 1: Dry Mono Impulse Hits vs. Lush Stereo Cathedral Reverb Wash ---
  float dryPeakImpulse = 0.0f;
  float dryReverbAvg = 0.0f;
  float dryStereoAvg = 0.0f;

  // 2.5 seconds of tight dry mono kick hits every 0.45s (mostly silence between short 35ms hits)
  int sampleIdx = 0;
  for (int frame = 0; frame < 150; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      const double local = std::fmod(t, 0.45);
      float s = 0.0f;
      if (local < 0.06) {
        const double env = std::exp(-local * 55.0);
        const double freq = 55.0 + 110.0 * std::exp(-local * 45.0);
        s = static_cast<float>(std::sin(2.0 * 3.14159265 * freq * local) * env * 0.9);
      }
      bufL[static_cast<size_t>(i)] = s;
      bufR[static_cast<size_t>(i)] = s; // strictly mono dry
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    const auto& f = analyzer.analyzeLatest(kDt);
    if (frame > 25) {
      dryPeakImpulse = std::max(dryPeakImpulse, f.impulse);
      dryReverbAvg += f.reverbSpace;
      dryStereoAvg += f.stereoWidth;
    }
  }
  dryReverbAvg /= 125.0f;
  dryStereoAvg /= 125.0f;

  // Now feed 3.0 seconds of lush wide stereo cathedral reverb wash (decorrelated L/R filtered pads + diffuse noise tails)
  analyzer.reset();
  std::mt19937 rngL(1337), rngR(9001);
  std::uniform_real_distribution<float> dist(-1.0f, 1.0f);
  float lpL = 0.0f, lpR = 0.0f;
  float wetReverbAvg = 0.0f;
  float wetStereoAvg = 0.0f;
  sampleIdx = 0;

  for (int frame = 0; frame < 180; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      lpL = lpL * 0.88f + dist(rngL) * 0.12f;
      lpR = lpR * 0.88f + dist(rngR) * 0.12f;
      const float padL = static_cast<float>(0.22 * std::sin(2.0 * 3.14159265 * 220.0 * t)
                                          + 0.18 * std::sin(2.0 * 3.14159265 * 329.63 * t + 0.4));
      const float padR = static_cast<float>(0.22 * std::sin(2.0 * 3.14159265 * 221.2 * t + 1.1)
                                          + 0.18 * std::sin(2.0 * 3.14159265 * 440.0 * t + 2.0));
      bufL[static_cast<size_t>(i)] = padL + lpL * 0.45f;
      bufR[static_cast<size_t>(i)] = padR + lpR * 0.45f;
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    const auto& f = analyzer.analyzeLatest(kDt);
    if (frame > 80) {
      wetReverbAvg += f.reverbSpace;
      wetStereoAvg += f.stereoWidth;
    }
  }
  wetReverbAvg /= 100.0f;
  wetStereoAvg /= 100.0f;

  std::cout << "Dry mono kicks  -> peakImpulse=" << dryPeakImpulse
            << " reverbSpace=" << dryReverbAvg
            << " stereoWidth=" << dryStereoAvg << "\n";
  std::cout << "Cathedral wash  -> reverbSpace=" << wetReverbAvg
            << " stereoWidth=" << wetStereoAvg << "\n";

  ok &= require(dryPeakImpulse > 0.30f, "Dry kicks should trigger strong impulse (> 0.30)");
  ok &= require(dryStereoAvg < 0.08f, "Mono dry signal should have near-zero stereoWidth (< 0.08)");
  ok &= require(wetReverbAvg > dryReverbAvg + 0.25f, "Cathedral reverb wash must clearly exceed dry kicks in reverbSpace");
  ok &= require(wetReverbAvg > 0.50f, "Cathedral reverb wash should yield high reverbSpace (> 0.50)");
  ok &= require(wetStereoAvg > 0.45f, "Stereo decorrelated wash should yield wide stereoWidth (> 0.45)");

  // --- TEST 2: Timbre — Pure Warm 220Hz Sine vs. Bright Noisy Grit ---
  analyzer.reset();
  sampleIdx = 0;
  asciiviz::AudioFeatures warmSine{};
  for (int frame = 0; frame < 60; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      const float s = static_cast<float>(0.5 * std::sin(2.0 * 3.14159265 * 220.0 * t));
      bufL[static_cast<size_t>(i)] = s;
      bufR[static_cast<size_t>(i)] = s;
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    warmSine = analyzer.analyzeLatest(kDt);
  }

  analyzer.reset();
  asciiviz::AudioFeatures brightNoise{};
  float prevWhite = 0.0f;
  for (int frame = 0; frame < 60; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const float w = dist(rngL) * 0.4f;
      // Simple high-pass difference emphasizes bright harsh grit
      const float hp = w - 0.85f * prevWhite;
      prevWhite = w;
      bufL[static_cast<size_t>(i)] = hp;
      bufR[static_cast<size_t>(i)] = hp;
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    brightNoise = analyzer.analyzeLatest(kDt);
  }

  std::cout << "Warm 220Hz sine -> brightness=" << warmSine.brightness
            << " roughness=" << warmSine.roughness << "\n";
  std::cout << "Bright HP noise -> brightness=" << brightNoise.brightness
            << " roughness=" << brightNoise.roughness << "\n";

  ok &= require(warmSine.brightness < 0.25f, "Warm 220Hz sine should have low brightness (< 0.25)");
  ok &= require(brightNoise.brightness > 0.70f, "Bright HP noise should have high brightness (> 0.70)");
  ok &= require(warmSine.roughness < 0.25f, "Pure sine wave should have low roughness (< 0.25)");
  ok &= require(brightNoise.roughness > 0.60f, "White noise should have high roughness (> 0.60)");

  // --- TEST 3: Stereo Panning Balance ---
  analyzer.reset();
  asciiviz::AudioFeatures rightPanned{};
  for (int frame = 0; frame < 40; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      bufL[static_cast<size_t>(i)] = 0.05f * static_cast<float>(std::sin(2.0 * 3.14159265 * 440.0 * t));
      bufR[static_cast<size_t>(i)] = 0.65f * static_cast<float>(std::sin(2.0 * 3.14159265 * 440.0 * t));
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    rightPanned = analyzer.analyzeLatest(kDt);
  }
  std::cout << "Right-panned    -> stereoBalance=" << rightPanned.stereoBalance << "\n";
  ok &= require(rightPanned.stereoBalance > 0.60f, "Right-panned signal should yield positive stereoBalance (> 0.60)");

  // --- TEST 4: Song Energy & Energy-Scaled Impulse — Calm Slow Lofi vs. Fast Energetic Drop ---
  analyzer.reset();
  sampleIdx = 0;
  float calmPaceAvg = 0.0f, calmEnergyAvg = 0.0f, calmPeakImpulse = 0.0f;
  // 3 seconds of slow warm 74 BPM muffled sine chord + gentle kick every ~0.85s
  for (int frame = 0; frame < 180; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      const double local = std::fmod(t, 0.85);
      const float kick = local < 0.09 ? static_cast<float>(std::sin(2.0 * 3.14159265 * 58.0 * local) * std::exp(-local * 24.0) * 0.16) : 0.0f;
      const float chord = static_cast<float>(0.08 * std::sin(2.0 * 3.14159265 * 196.0 * t)
                                           + 0.06 * std::sin(2.0 * 3.14159265 * 246.94 * t));
      bufL[static_cast<size_t>(i)] = kick + chord;
      bufR[static_cast<size_t>(i)] = kick + chord;
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    const auto& f = analyzer.analyzeLatest(kDt);
    if (frame >= 100) {
      calmPaceAvg += f.pace;
      calmEnergyAvg += f.energy;
      calmPeakImpulse = std::max(calmPeakImpulse, f.impulse);
    }
  }
  calmPaceAvg /= 80.0f;
  calmEnergyAvg /= 80.0f;

  analyzer.reset();
  sampleIdx = 0;
  float hypePaceAvg = 0.0f, hypeEnergyAvg = 0.0f, hypePeakImpulse = 0.0f;
  // 3 seconds of rapid 140 BPM energetic drums + bright percussive synth hits every 0.11s
  for (int frame = 0; frame < 180; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      const double local = std::fmod(t, 0.11);
      const float env = static_cast<float>(std::exp(-local * 38.0));
      const float w = dist(rngL) * 0.55f * env;
      const float lead = static_cast<float>(0.45 * std::sin(2.0 * 3.14159265 * 1760.0 * t) * env);
      const float kick = static_cast<float>(0.65 * std::sin(2.0 * 3.14159265 * 62.0 * local) * env);
      bufL[static_cast<size_t>(i)] = kick + lead + w;
      bufR[static_cast<size_t>(i)] = kick + lead - w * 0.6f;
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    const auto& f = analyzer.analyzeLatest(kDt);
    if (frame >= 100) {
      hypePaceAvg += f.pace;
      hypeEnergyAvg += f.energy;
      hypePeakImpulse = std::max(hypePeakImpulse, f.impulse);
    }
  }
  hypePaceAvg /= 80.0f;
  hypeEnergyAvg /= 80.0f;

  // Also verify a LOUD-mastered calm lofi track (3x louder, matching club RMS!) STILL reads low energy & calm impulse
  analyzer.reset();
  sampleIdx = 0;
  float loudLofiEnergyAvg = 0.0f, loudLofiPeakImpulse = 0.0f;
  for (int frame = 0; frame < 180; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      const double local = std::fmod(t, 0.85);
      const float kick = local < 0.09 ? static_cast<float>(std::sin(2.0 * 3.14159265 * 58.0 * local) * std::exp(-local * 24.0) * 0.38) : 0.0f;
      const float chord = static_cast<float>(0.22 * std::sin(2.0 * 3.14159265 * 196.0 * t)
                                           + 0.18 * std::sin(2.0 * 3.14159265 * 246.94 * t));
      bufL[static_cast<size_t>(i)] = kick + chord;
      bufR[static_cast<size_t>(i)] = kick + chord;
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    const auto& f = analyzer.analyzeLatest(kDt);
    if (frame >= 100) {
      loudLofiEnergyAvg += f.energy;
      loudLofiPeakImpulse = std::max(loudLofiPeakImpulse, f.impulse);
    }
  }
  loudLofiEnergyAvg /= 80.0f;

  std::cout << "Calm slow lofi  -> energy=" << calmEnergyAvg << " pace=" << calmPaceAvg << " peakImpulse=" << calmPeakImpulse << "\n";
  std::cout << "Loud calm lofi  -> energy=" << loudLofiEnergyAvg << " peakImpulse=" << loudLofiPeakImpulse << "\n";
  std::cout << "Fast hype drop  -> energy=" << hypeEnergyAvg << " pace=" << hypePaceAvg << " peakImpulse=" << hypePeakImpulse << "\n";
  ok &= require(calmEnergyAvg < 0.28f, "Calm slow lofi should yield low song energy (< 0.28)");
  ok &= require(loudLofiEnergyAvg < 0.30f, "Loud-mastered calm lofi should STILL yield low song energy (< 0.30)");
  ok &= require(hypeEnergyAvg > 0.62f, "Energetic drop should yield high song energy (> 0.62)");
  ok &= require(calmPeakImpulse < 0.35f, "Calm slow lofi impulses should stay restrained (< 0.35)");
  ok &= require(loudLofiPeakImpulse < 0.38f, "Loud-mastered calm lofi impulses should stay restrained (< 0.38)");
  ok &= require(hypePeakImpulse > calmPeakImpulse * 2.0f, "Energetic drop impulses should be >2x stronger than calm lofi");
  ok &= require(hypePeakImpulse > loudLofiPeakImpulse * 2.0f, "Energetic drop impulses should be >2x stronger than loud-mastered lofi");
  ok &= require(calmPaceAvg < 0.25f, "Calm slow lofi should stay low-pace (< 0.25)");
  ok &= require(hypePaceAvg > calmPaceAvg + 0.30f, "Energetic drop should clearly exceed calm lofi pace");

  // --- TEST 5: Transient Consistency & False-Trigger Rejection ---
  // (A) Sustained vibrato Rhodes chord + soft noise wash MUST NOT produce phantom impulses!
  analyzer.reset();
  sampleIdx = 0;
  float driftChordPeakImpulse = 0.0f;
  float driftChordPeakBass = 0.0f;
  float lpNoise = 0.0f;
  for (int frame = 0; frame < 150; ++frame) {
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      const double pm = 0.25 * std::sin(2.0 * 3.14159265 * 4.5 * t); // true phase-modulated vibrato
      lpNoise = lpNoise * 0.90f + dist(rngL) * 0.10f;
      const float chord = static_cast<float>(
          0.14 * std::sin(2.0 * 3.14159265 * 174.61 * t + pm) +
          0.12 * std::sin(2.0 * 3.14159265 * 220.00 * t + pm) +
          0.10 * std::sin(2.0 * 3.14159265 * 261.63 * t + pm) +
          0.08 * std::sin(2.0 * 3.14159265 * 329.63 * t + pm) +
          lpNoise * 0.09);
      bufL[static_cast<size_t>(i)] = chord;
      bufR[static_cast<size_t>(i)] = chord;
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    const auto& f = analyzer.analyzeLatest(kDt);
    if (frame >= 45) {
      driftChordPeakImpulse = std::max(driftChordPeakImpulse, f.impulse);
      driftChordPeakBass = std::max(driftChordPeakBass, f.bassImpulse);
    }
  }

  // (B) Steady lofi beat (5 kicks after warm-up, every 0.75s, over vibrato chords):
  // Frame-rate-independent Schmitt trigger MUST fire exactly once per kick (5/5, 0 off-beat!)
  analyzer.reset();
  sampleIdx = 0;
  bool cymBassArmed = true;
  bool cymImpArmed = true;
  float cymCooldown = 0.0f;
  int onBeatTriggers = 0;
  int offBeatTriggers = 0;
  for (int frame = 0; frame < 300; ++frame) { // 5.0 seconds total
    const double frameTimeStart = static_cast<double>(sampleIdx) / kSampleRate;
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      const double local = std::fmod(t, 0.75);
      const double pm = 0.22 * std::sin(2.0 * 3.14159265 * 3.8 * t);
      const float kick = local < 0.14
          ? static_cast<float>(std::sin(2.0 * 3.14159265 * (48.0 + 52.0 * std::exp(-local * 26.0)) * local) *
                               std::exp(-local * 18.0) * 0.28)
          : 0.0f;
      const float chord = static_cast<float>(
          0.09 * std::sin(2.0 * 3.14159265 * 174.61 * t + pm) +
          0.08 * std::sin(2.0 * 3.14159265 * 220.00 * t + pm) +
          0.07 * std::sin(2.0 * 3.14159265 * 261.63 * t + pm));
      bufL[static_cast<size_t>(i)] = kick + chord;
      bufR[static_cast<size_t>(i)] = kick + chord;
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    const auto& f = analyzer.analyzeLatest(kDt);

    const float energyGain = 0.18f + std::pow(std::clamp(f.energy, 0.0f, 1.0f), 1.05f) * 1.15f;
    const float rawBassEst = std::min(1.0f, f.bassImpulse / energyGain);
    const float rawImpEst = std::min(1.0f, f.impulse / energyGain);
    cymCooldown = std::max(0.0f, cymCooldown - kDt);
    if (!cymBassArmed && rawBassEst < 0.14f) cymBassArmed = true;
    if (!cymImpArmed && rawImpEst < 0.18f) cymImpArmed = true;
    const bool freshKick = cymBassArmed && rawBassEst > 0.28f;
    const bool freshImpact = cymImpArmed && rawImpEst > 0.44f;

    // Evaluate over [1.0s .. 4.9s], containing kicks at 1.50, 2.25, 3.00, 3.75, 4.50 (5 exact kicks)
    if (frameTimeStart >= 1.0 && frameTimeStart <= 4.9 && cymCooldown <= 0.0f && (freshKick || freshImpact)) {
      if (freshKick) cymBassArmed = false;
      if (freshImpact) cymImpArmed = false;
      cymCooldown = 0.16f;
      const double phase = std::fmod(frameTimeStart, 0.75);
      const bool nearKick = (phase < 0.12 || phase > 0.72);
      if (nearKick) ++onBeatTriggers;
      else ++offBeatTriggers;
    }
  }

  // (C) Dense 120 BPM four-on-the-floor kick ON TOP OF thick sustained bass+synth bed (like compressed pop/EDM):
  // MUST still lock cleanly onto all 6 kicks in [0.95s .. 3.95s] with 0 off-beat misfires!
  analyzer.reset();
  sampleIdx = 0;
  cymBassArmed = true;
  cymImpArmed = true;
  cymCooldown = 0.0f;
  int clubOnBeat = 0;
  int clubOffBeat = 0;
  for (int frame = 0; frame < 260; ++frame) {
    const double frameTimeStart = static_cast<double>(sampleIdx) / kSampleRate;
    for (int i = 0; i < kHop; ++i) {
      const double t = static_cast<double>(sampleIdx++) / kSampleRate;
      const double local = std::fmod(t, 0.50); // 120 BPM
      const float kick = local < 0.12
          ? static_cast<float>(std::sin(2.0 * 3.14159265 * (52.0 + 95.0 * std::exp(-local * 36.0)) * local) *
                               std::exp(-local * 22.0) * 0.65)
          : 0.0f;
      const float synthBed = static_cast<float>(
          0.16 * std::sin(2.0 * 3.14159265 * 110.0 * t) +
          0.14 * std::sin(2.0 * 3.14159265 * 330.0 * t) +
          0.10 * std::sin(2.0 * 3.14159265 * 660.0 * t));
      bufL[static_cast<size_t>(i)] = std::tanh(kick + synthBed);
      bufR[static_cast<size_t>(i)] = std::tanh(kick + synthBed * 0.92f);
    }
    analyzer.pushStereoSamples(bufL.data(), bufR.data(), kHop);
    const auto& f = analyzer.analyzeLatest(kDt);

    const float energyGain = 0.18f + std::pow(std::clamp(f.energy, 0.0f, 1.0f), 1.05f) * 1.15f;
    const float rawBassEst = std::min(1.0f, f.bassImpulse / energyGain);
    const float rawImpEst = std::min(1.0f, f.impulse / energyGain);
    cymCooldown = std::max(0.0f, cymCooldown - kDt);
    if (!cymBassArmed && rawBassEst < 0.14f) cymBassArmed = true;
    if (!cymImpArmed && rawImpEst < 0.18f) cymImpArmed = true;
    const bool freshKick = cymBassArmed && rawBassEst > 0.28f;
    const bool freshImpact = cymImpArmed && rawImpEst > 0.44f;

    // Evaluate over [0.95s .. 3.95s], containing kicks at 1.0, 1.5, 2.0, 2.5, 3.0, 3.5 (6 exact kicks)
    if (frameTimeStart >= 0.95 && frameTimeStart <= 3.95 && cymCooldown <= 0.0f && (freshKick || freshImpact)) {
      if (freshKick) cymBassArmed = false;
      if (freshImpact) cymImpArmed = false;
      cymCooldown = 0.16f;
      const double phase = std::fmod(frameTimeStart, 0.50);
      const bool nearKick = (phase < 0.10 || phase > 0.47);
      if (nearKick) ++clubOnBeat;
      else ++clubOffBeat;
    }
  }

  std::cout << "Drift chord+noise -> peakImpulse=" << driftChordPeakImpulse
            << " peakBassImpulse=" << driftChordPeakBass << "\n";
  std::cout << "Lofi 5-kick lock  -> onBeatTriggers=" << onBeatTriggers
            << "/5 offBeatTriggers=" << offBeatTriggers << "\n";
  std::cout << "Club 6-kick lock  -> onBeatTriggers=" << clubOnBeat
            << "/6 offBeatTriggers=" << clubOffBeat << "\n";
  ok &= require(driftChordPeakImpulse < 0.05f, "Sustained vibrato chord + noise must not cause false impulses (< 0.05)");
  ok &= require(driftChordPeakBass < 0.05f, "Sustained vibrato chord + noise must not cause false bass impulses (< 0.05)");
  ok &= require(onBeatTriggers == 5, "Cymatics Schmitt transient detector must catch all 5/5 lofi kicks");
  ok &= require(offBeatTriggers == 0, "Cymatics Schmitt transient detector must have ZERO off-beat lofi triggers");
  ok &= require(clubOnBeat == 6, "Cymatics Schmitt transient detector must catch all 6/6 compressed club kicks");
  ok &= require(clubOffBeat == 0, "Cymatics Schmitt transient detector must have ZERO off-beat club triggers");

  // --- TEST 6: Multi-Refresh-Rate (60Hz / 120Hz / 144Hz / Jittery FPS) & Non-Aligned 74 BPM Loud/Soft Kick Consistency ---
  auto runMultiRateTest = [&](const char* label, const std::vector<int>& hopPattern) {
    analyzer.reset();
    int sIdx = 0;
    const double stepDur = 60.0 / 74.0 / 4.0; // non-60Hz-aligned 74 BPM!
    const double barDur = stepDur * 16.0;     // ~3.2432s
    bool bassArm = true, impArm = true;
    float cd = 0.0f;
    int hits = 0, missesOrOff = 0;
    float maxPeak = 0.0f;
    size_t patIdx = 0;
    std::vector<float> bL, bR;
    while (static_cast<double>(sIdx) / kSampleRate < 9.5) {
      const int hop = hopPattern[patIdx++ % hopPattern.size()];
      const float dt = static_cast<float>(hop / kSampleRate);
      bL.resize(static_cast<size_t>(hop));
      bR.resize(static_cast<size_t>(hop));
      const double tStart = static_cast<double>(sIdx) / kSampleRate;
      for (int i = 0; i < hop; ++i) {
        const double t = static_cast<double>(sIdx++) / kSampleRate;
        const double tBar = std::fmod(t, barDur);
        const double k0 = tBar;
        const double k10 = tBar - 10.0 * stepDur;
        float sig = 0.0f;
        // Loud kick on beat 1 (0.42), softer syncopated kick on sub 10 (0.26) — tests Winsorized consistency!
        if (k0 >= 0.0 && k0 < 0.22) {
          sig += static_cast<float>(std::sin(2.0 * 3.14159265 * (46.0 + 52.0 * std::exp(-k0 * 18.0)) * k0) * std::exp(-k0 * 14.0) * 0.42);
        }
        if (k10 >= 0.0 && k10 < 0.22) {
          sig += static_cast<float>(std::sin(2.0 * 3.14159265 * (46.0 + 52.0 * std::exp(-k10 * 18.0)) * k10) * std::exp(-k10 * 14.0) * 0.26);
        }
        // Sustained warm Rhodes chords
        const double cEnv = tBar < 0.08 ? (tBar / 0.08) : std::exp(-(tBar - 0.08) * 0.8);
        sig += static_cast<float>(cEnv * (0.065 * std::sin(2.0 * 3.14159265 * 174.61 * t) +
                                          0.060 * std::sin(2.0 * 3.14159265 * 220.00 * t) +
                                          0.050 * std::sin(2.0 * 3.14159265 * 261.63 * t)));
        bL[static_cast<size_t>(i)] = sig;
        bR[static_cast<size_t>(i)] = sig;
      }
      analyzer.pushStereoSamples(bL.data(), bR.data(), hop);
      const auto& f = analyzer.analyzeLatest(dt);

      const float eGain = 0.18f + std::pow(std::clamp(f.energy, 0.0f, 1.0f), 1.05f) * 1.15f;
      const float rBass = std::min(1.0f, f.bassImpulse / eGain);
      const float rImp = std::min(1.0f, f.impulse / eGain);
      cd = std::max(0.0f, cd - dt);
      if (!bassArm && rBass < 0.14f) bassArm = true;
      if (!impArm && rImp < 0.18f) impArm = true;
      const bool fk = bassArm && rBass > 0.28f;
      const bool fi = impArm && rImp > 0.44f;

      // Evaluate bars 1 & 2 ([1.6s .. 9.0s]) -> contains exactly 4 kicks:
      // sub 10 of bar 0 (~2.027s), sub 0 of bar 1 (~3.243s), sub 10 of bar 1 (~5.270s), sub 0 of bar 2 (~6.486s), sub 10 of bar 2 (~8.514s) = 5 kicks!
      if (tStart >= 1.6 && tStart <= 9.0) {
        maxPeak = std::max(maxPeak, rBass);
        if (cd <= 0.0f && (fk || fi)) {
          if (fk) bassArm = false;
          if (fi) impArm = false;
          cd = 0.16f;
          const double sub = std::fmod(tStart, barDur) / stepDur;
          const bool near0 = (sub < 0.8 || sub > 15.6);
          const bool near10 = std::abs(sub - 10.0) < 0.8;
          if (near0 || near10) ++hits;
          else ++missesOrOff;
        }
      }
    }
    std::cout << "74 BPM loud/soft @ " << label << " -> onBeat=" << hits << "/5 offBeat=" << missesOrOff
              << " peakRawBass=" << maxPeak << "\n";
    ok &= require(hits == 5, "Must catch all 5/5 loud+soft 74 BPM kicks across refresh rates");
    ok &= require(missesOrOff == 0, "Must have ZERO off-beat triggers across refresh rates");
  };

  runMultiRateTest("60Hz", {735});
  runMultiRateTest("120Hz", {368});
  runMultiRateTest("144Hz", {306});
  runMultiRateTest("JitterFPS", {980, 490, 735, 368, 882});

  // Also test rapid 170 BPM double-kicks (0.176s apart) at 144Hz with valley-tracked Schmitt trigger!
  {
    analyzer.reset();
    int sIdx = 0;
    const int hop = 306; // 144Hz
    const float dt = static_cast<float>(hop / kSampleRate);
    bool bArm = true, bFallen = false;
    float bPeak = 0.0f, bValley = 0.0f, cd = 0.0f;
    int dblHits = 0, dblOff = 0;
    std::vector<float> bL(hop), bR(hop);
    // Double-kick pair every 1.0s: hits at t = x.00s and t = x.18s
    while (static_cast<double>(sIdx) / kSampleRate < 4.5) {
      const double tStart = static_cast<double>(sIdx) / kSampleRate;
      for (int i = 0; i < hop; ++i) {
        const double t = static_cast<double>(sIdx++) / kSampleRate;
        const double loc = std::fmod(t, 1.0);
        float s = 0.0f;
        if (loc < 0.09) s += static_cast<float>(std::sin(2.0 * 3.14159265 * (52.0 + 85.0 * std::exp(-loc * 38.0)) * loc) * std::exp(-loc * 28.0) * 0.65);
        const double loc2 = loc - 0.18;
        if (loc2 >= 0.0 && loc2 < 0.09) s += static_cast<float>(std::sin(2.0 * 3.14159265 * (52.0 + 85.0 * std::exp(-loc2 * 38.0)) * loc2) * std::exp(-loc2 * 28.0) * 0.60);
        s += static_cast<float>(0.08 * std::sin(2.0 * 3.14159265 * 220.0 * t));
        bL[static_cast<size_t>(i)] = s;
        bR[static_cast<size_t>(i)] = s;
      }
      analyzer.pushStereoSamples(bL.data(), bR.data(), hop);
      const auto& f = analyzer.analyzeLatest(dt);
      const float eGain = 0.18f + std::pow(std::clamp(f.energy, 0.0f, 1.0f), 1.05f) * 1.15f;
      const float rBass = std::min(1.0f, f.bassImpulse / eGain);
      cd = std::max(0.0f, cd - dt);
      if (!bArm) {
        if (!bFallen) {
          if (rBass > bPeak) {
            bPeak = rBass;
            bValley = rBass;
          } else if (rBass < bPeak - 0.16f || rBass < 0.18f) {
            bFallen = true;
            bValley = rBass;
          }
        }
        if (bFallen) {
          if (rBass < bValley) bValley = rBass;
          if (rBass < 0.18f || rBass > bValley + 0.24f) bArm = true;
        }
      }
      if (tStart >= 0.9 && tStart <= 4.35 && cd <= 0.0f && bArm && rBass > 0.29f) {
        bArm = false;
        bFallen = false;
        bPeak = rBass;
        bValley = rBass;
        cd = 0.14f;
        const double loc = std::fmod(tStart, 1.0);
        const bool near1 = (loc < 0.09 || loc > 0.96);
        const bool near2 = std::abs(loc - 0.18) < 0.09;
        if (near1 || near2) ++dblHits;
        else ++dblOff;
      }
    }
    std::cout << "170 BPM double-kick @ 144Hz -> onBeat=" << dblHits << "/8 offBeat=" << dblOff << "\n";
    ok &= require(dblHits == 8, "Valley-tracked Schmitt trigger must catch all 8/8 rapid double-kicks at 144Hz");
    ok &= require(dblOff == 0, "Rapid double-kick test must have ZERO off-beat triggers");
  }

  // --- TEST 7: Crisp Hi-Hat Detection (8th-note 7.5kHz hats over chords + kick) & Zero-Snap Weight Continuity ---
  {
    analyzer.reset();
    int sIdx = 0;
    float prevW = 0.0f;
    float hatPeak = 0.0f;
    float hatTrough = 1.0f;
    int hatHits = 0;
    bool hatArm = true;
    std::vector<float> bL(kHop), bR(kHop);
    // 3.0s of crisp 45ms high-passed hi-hats every 0.25s (120 BPM 8th notes) over a warm chord bed
    for (int frame = 0; frame < 180; ++frame) {
      const double tStart = static_cast<double>(sIdx) / kSampleRate;
      for (int i = 0; i < kHop; ++i) {
        const double t = static_cast<double>(sIdx++) / kSampleRate;
        const double loc = std::fmod(t, 0.25);
        float w = dist(rngL);
        // Simple 1st-order high-pass (emphasizes >7kHz metallic hi-hat band)
        float hp = w - 0.90f * prevW;
        prevW = w;
        const float hat = loc < 0.045 ? static_cast<float>(hp * std::exp(-loc * 70.0) * 0.22) : 0.0f;
        const float chord = static_cast<float>(0.14 * std::sin(2.0 * 3.14159265 * 220.0 * t)
                                             + 0.12 * std::sin(2.0 * 3.14159265 * 329.63 * t));
        bL[static_cast<size_t>(i)] = hat + chord;
        bR[static_cast<size_t>(i)] = hat + chord;
      }
      analyzer.pushStereoSamples(bL.data(), bR.data(), kHop);
      const auto& f = analyzer.analyzeLatest(kDt);
      if (tStart >= 0.8 && tStart <= 2.8) {
        hatPeak = std::max(hatPeak, f.highImpulse);
        hatTrough = std::min(hatTrough, f.highImpulse);
        if (!hatArm && f.highImpulse < 0.14f) hatArm = true;
        if (hatArm && f.highImpulse > 0.24f) {
          hatArm = false;
          ++hatHits;
        }
      }
    }
    std::cout << "120 BPM 8th hi-hats -> peakHighImp=" << hatPeak << " trough=" << hatTrough
              << " detectedHats=" << hatHits << "/8\n";
    ok &= require(hatPeak > 0.35f, "Crisp hi-hats must drive clear highImpulse (> 0.35)");
    ok &= require(hatTrough < 0.12f, "Hi-hat envelope must drop cleanly between 8th-note ticks (< 0.12)");
    ok &= require(hatHits >= 7 && hatHits <= 9, "Hi-hat detector must consistently catch 8th-note hi-hat ticks");
  }

  // --- TEST 8: Trap Beat Stress Test (Sustained 45Hz 808 + Loud 32nd Hi-Hat Rolls + 16th Snare Rolls + Kicks!) ---
  {
    analyzer.reset();
    int sIdx = 0;
    float prevW = 0.0f, snLp = 0.0f;
    bool bArm = true, bFallen = false;
    float bPeak = 0.0f, bValley = 0.0f, kickCd = 0.0f;
    int kickOnBeat = 0, kickOffBeat = 0;
    float hatRollPeak = 0.0f, snareRollPeak = 0.0f;
    int hatRollTicks = 0, snareRollHits = 0;
    bool hatArm = true, snareArm = true;
    std::vector<float> bL(kHop), bR(kHop);

    // 4.5s trap beat:
    //  - Continuous booming 45Hz 808 sub drone (0.36)
    //  - Kicks every 0.50s (120 BPM) layered right on top of 808 + loud rolls!
    //  - Loud 32nd-note hi-hat roll (every 0.062s) during t in [1.10s .. 2.30s] & [3.10s .. 4.10s]
    //  - Loud 16th-note snare roll (every 0.095s) during t in [2.00s .. 2.95s]
    for (int frame = 0; frame < 270; ++frame) {
      const double tStart = static_cast<double>(sIdx) / kSampleRate;
      for (int i = 0; i < kHop; ++i) {
        const double t = static_cast<double>(sIdx++) / kSampleRate;
        const float sub808 = static_cast<float>(std::sin(2.0 * 3.14159265 * 45.0 * t) * 0.36);

        const double kLoc = std::fmod(t, 0.50);
        const float kick = kLoc < 0.10
            ? static_cast<float>(std::sin(2.0 * 3.14159265 * (62.0 + 115.0 * std::exp(-kLoc * 42.0)) * kLoc) *
                                 std::exp(-kLoc * 26.0) * 0.52)
            : 0.0f;

        float w = dist(rngL);
        float hp = w - 0.90f * prevW;
        prevW = w;
        const bool inHatRoll = (t >= 1.10 && t <= 2.30) || (t >= 3.10 && t <= 4.10);
        float hat = 0.0f;
        if (inHatRoll) {
          const double hLoc = std::fmod(t, 0.062); // fast 32nd-note trap hi-hat roll!
          if (hLoc < 0.024) hat = hp * static_cast<float>(std::exp(-hLoc * 120.0)) * 0.42f;
        }

        snLp = snLp * 0.60f + w * 0.40f;
        float snare = 0.0f;
        if (t >= 2.00 && t <= 2.95) {
          const double sLoc = std::fmod(t - 2.00, 0.095); // fast 16th-note trap snare roll!
          if (sLoc < 0.048) {
            const float snBody = static_cast<float>(std::sin(2.0 * 3.14159265 * 280.0 * sLoc));
            snare = (snLp * 0.75f + snBody * 0.35f) * static_cast<float>(std::exp(-sLoc * 55.0)) * 0.55f;
          }
        }

        const float mix = std::tanh(sub808 + kick + hat + snare);
        bL[static_cast<size_t>(i)] = mix;
        bR[static_cast<size_t>(i)] = mix;
      }

      analyzer.pushStereoSamples(bL.data(), bR.data(), kHop);
      const auto& f = analyzer.analyzeLatest(kDt);

      const float eGain = 0.18f + std::pow(std::clamp(f.energy, 0.0f, 1.0f), 1.05f) * 1.15f;
      const float rBass = std::min(1.0f, f.bassImpulse / eGain);
      kickCd = std::max(0.0f, kickCd - kDt);
      if (!bArm) {
        if (!bFallen) {
          if (rBass > bPeak) { bPeak = rBass; bValley = rBass; }
          else if (rBass < bPeak - 0.16f || rBass < 0.18f) { bFallen = true; bValley = rBass; }
        }
        if (bFallen) {
          if (rBass < bValley) bValley = rBass;
          if (rBass < 0.18f || rBass > bValley + 0.24f) bArm = true;
        }
      }
      // Kicks at 1.0, 1.5, 2.0, 2.5, 3.0, 3.5 (6 kicks right through loud hi-hat & snare rolls + 808!)
      if (tStart >= 0.95 && tStart <= 3.95 && kickCd <= 0.0f && bArm && rBass > 0.28f) {
        bArm = false; bFallen = false; bPeak = rBass; bValley = rBass; kickCd = 0.12f;
        const double ph = std::fmod(tStart, 0.50);
        if (ph < 0.10 || ph > 0.46) ++kickOnBeat;
        else ++kickOffBeat;
      }

      if (tStart >= 1.15 && tStart <= 2.25) {
        hatRollPeak = std::max(hatRollPeak, f.highImpulse);
        if (!hatArm && f.highImpulse < 0.30f) hatArm = true;
        if (hatArm && f.highImpulse > 0.42f) { hatArm = false; ++hatRollTicks; }
      }
      if (tStart >= 2.05 && tStart <= 2.92) {
        snareRollPeak = std::max(snareRollPeak, f.midImpulse);
        if (!snareArm && f.midImpulse < 0.28f) snareArm = true;
        if (snareArm && f.midImpulse > 0.40f) { snareArm = false; ++snareRollHits; }
      }
    }

    std::cout << "Trap 808+rolls    -> kicks=" << kickOnBeat << "/6 offBeat=" << kickOffBeat
              << " hatRollPeak=" << hatRollPeak << " (ticks=" << hatRollTicks << ")"
              << " snareRollPeak=" << snareRollPeak << " (hits=" << snareRollHits << ")\n";
    ok &= require(kickOnBeat == 6, "Must catch all 6/6 kicks even over booming 808 + loud hi-hat & snare rolls");
    ok &= require(kickOffBeat == 0, "Trap beat kick detector must have ZERO off-beat triggers during rolls");
    ok &= require(hatRollPeak > 0.45f && hatRollTicks >= 6, "32nd-note hi-hat roll must trigger repeatedly without dying mid-roll");
    ok &= require(snareRollPeak > 0.40f && snareRollHits >= 5, "16th-note snare roll must trigger repeatedly without dying mid-roll");
  }

  if (ok) {
    std::cout << "[PASS] All C++ AudioAnalyzer DSP tests passed!\n";
    return 0;
  }
  return 1;
}
