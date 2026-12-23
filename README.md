# ASCII // IMPULSE — Reactive 3D Pixelated ASCII Audio Visualizer (Web App + FL Studio VST3)

A real-time pixelated ASCII & Bayer-dithered audio visualizer powered by 3D raymarched WebGL2 shaders, built to react to **musical impulse**, **overall timbre**, and **reverb / acoustic space** — packaged as both an **interactive web app** and a **JUCE 8 VST3 plugin** for DAWs like **FL Studio**.

---

## Visual Modes (12 Procedural Shaders · Keys `1`–`9`, `0`, `-`, `=` or `←`/`→`)

1. **EYE (`1`)** — Sculpted 3D almond eyelids with lash ridges, organic blinking, pace-matched gaze, dilating pupil, multi-zone frequency-colored radial iris, and studio corneal catchlights.
2. **ROSE (`2`)** — Infinite continuously blooming abstract 3D rose whose 9 looping golden-angle silk whorls unfurl endlessly with fluid motion and organically disintegrate into glowing ASCII embers & drifting ash.
3. **ORB (`3`)** — Iridescent thin-film ferrofluid singularity with harmonic magnetic spikes and pace-matched orbital accretion rings.
4. **CYMATICS (`4`)** — Continuously evolving + kick-ratcheted physical Chladni plates whose kicks permanently advance the harmonic mandala and phase without snapping back.
5. **VORTEX (`5`)** — Infinite curved cyber-optical spiral tunnel with helical lattice struts, Moiré interference, and impulse shockwave rings.
6. **SACRED (`6`)** — Counter-rotating 8-fold / 12-fold kaleidoscopic sacred geometry & celestial filigree mandala with directional ASCII contours.
7. **TERRAIN (`7`)** — 3D perspective topographic contour soundscape flying through audio-sculpted mountain ridges toward a sliced retro cyber-sun and starlit reverb horizon.
8. **WAVES (`8`)** — Draped undulating dotted silk fabric mesh with 3D chiaroscuro slope lighting and velvety dark fold valleys.
9. **COSMOS (`9`)** — Relativistic gravitational black hole with blazing photon ring, Keplerian swirling accretion disk, lensed Einstein halo arches, and gravitationally bent starfield.
10. **GRAINS (`0`)** — Visual audio granulizer: slices the live ribbon into 30 overlapping Hann-windowed micro-grains across bass/mid/high voices that hover and freeze into wide clouds in heavy reverb.
11. **GLITCH (`-`)** — Ryoji Ikeda / Alva Noto abstract data-matrix art: beat-quantized telemetry slabs, micro-barcodes, stepped phase-error oscilloscope, and surgical error-crimson/cyan hairlines.
12. **NEBULA (`=`)** — Spacious deep-cosmos interstellar gas filaments, dark dust lanes, multi-parallax stars, and pulsing 4-point pulsar diffraction beacons.

### Pixelated ASCII Shader Aesthetics
- **Full-Color Per-Element Shading + Frequency Synesthesia** (`CHROMA` default + `NEON` Synthwave + `CRIMSON`, `BONE`, `ACID`, `UV`, `AMBER`, plus `[I]` risograph paper invert): bass ignites deep crimson/ruby cores, mids bloom magenta/rose-gold, highs/air spark electric cyan edges & catchlights, and reverb washes halos in ultraviolet.
- **4×4 Ordered Bayer Dithering** + **Directional Contour Edge ASCII** (`-`, `/`, `|`, `\`) + **Dual-Radius Colored Neo Glow** + **RGB Chromatic Split**.
- **Energy & Pace-Matched Motion**: Tracks un-overcompressed musical energy and a rolling 2.5s rhythmic pace clock so calm lofi songs drift and bloom serenely while high-energy drops come alive dynamically.

---

## How Acoustic Analysis Works (Impulse · Timbre · Reverb/Space)

Both the Web Audio engine (`web/src/audio/AudioAnalyzer.ts`) and the lock-free C++17 VST3 DSP engine (`vst/dsp/AudioAnalyzer.hpp`) extract the same perceptual features at 60 Hz:

- **Musical Impulse (`IMPULSE`)**: Band-split, log-compressed spectral flux with adaptive rolling mean/variance thresholding detects kicks, snares, and sharp transients to drive crisp pupil dilation, petal bloom snaps, and ferrofluid spikes.
- **Overall Timbre (`BRIGHT` & `GRIT`)**:
  - **Spectral Centroid** measures brightness (dark/warm vs. crystalline/bright), shifting color temperature and specular sharpness.
  - **Spectral Flatness (Wiener Entropy)** separates smooth harmonic tones from distorted/noisy percussion, dynamically shifting the ASCII glyph ramp and edge grit.
- **Reverb & Acoustic Space (`SPACE` = `TAIL` + `FLOOR` + `STEREO`)**:
  - **Per-bin spectral decay persistence** (240 Hz–5.5 kHz) tracks how slowly energy tails ring out after peaks.
  - **Energy floor-to-peak sustain ratio** (18th vs. 85th percentile RMS over ~1.6s) detects continuous reverb wash filling gaps between notes.
  - **Stereo Mid/Side width & L/R spectral decorrelation** detects wide stereo hall/plate diffusion.
  - High reverb space opens a **temporal feedback persistence buffer** with gently expanding echoing afterimages, stereo chromatic spread, and floating twinkling ASCII mist particles in the void.

---

## 1. Running the Interactive Web App

```bash
cd web
npm install
npm run dev
```

Open the local URL shown by Vite (typically `http://localhost:5173`).

- **Drag & drop** any `.mp3`, `.wav`, `.flac`, `.ogg`, or `.m4a` anywhere onto the canvas, or click **+ LOAD AUDIO**.
- Or click **TEST AUDIO** (`DYNAMIC`, `DRY PUNCH`, or `CATHEDRAL REVERB`) to test impulse vs. heavy stereo reverb right away.
- **Shortcuts**: `1` Eye · `2` Rose · `3` Orb · `Space` Play/Pause · `I` Paper Invert · `H` Hide HUD.

---

## 2. Building the VST3 Plugin for FL Studio

The VST3 embeds the exact same compiled WebGL2 engine inside a native **JUCE 8 WebView2** (Windows) / **WKWebView** (macOS) plugin editor, with:
- **Zero-latency transparent stereo passthrough** (drop it on FL Studio's Master or any Mixer track).
- **Lock-free audio thread** (`processBlock` only copies to a lock-free ring buffer; FFT analysis runs on the 60 Hz UI timer).
- **Full FL Studio Automation**: All 10 parameters (`Subject`, `Palette`, `Glyph Ramp`, `Cell Size`, `Impulse Gain`, `Reverb Trails`, `Bayer Dither`, `CRT Bloom`, `Scanlines`, `Paper Invert`) are automatable via FL Studio Automation Clips and saved inside your `.flp` project.

### Option A: Build Locally on Windows (PowerShell)
Prerequisites on Windows: **Node.js 20+**, **CMake 3.22+**, **Git**, and **Visual Studio 2022 Build Tools** (Desktop development with C++).

```powershell
# Build web bundle + compile Release VST3
.\vst\scripts\build-windows.ps1

# Or run in an Administrator PowerShell to also install straight into FL Studio's VST3 folder:
.\vst\scripts\build-windows.ps1 -InstallToSystemVst3
```

Then in **FL Studio**:
1. Open **Options → Manage Plugins → Find installed plugins**.
2. Add **ASCII Impulse Visualizer** onto your Master track (or any Mixer insert).

### Option B: Automatic Build via GitHub Actions (No Local Visual Studio Needed)
Push this repository to GitHub — `.github/workflows/build-vst3.yml` automatically compiles signed-structure Release `.vst3` bundles for both **Windows x64** and **macOS Universal** and uploads them as downloadable workflow artifacts.

### Running the C++ DSP Unit Tests
```bash
g++ -std=c++17 -O2 -Wall -Wextra -Werror vst/dsp/test_analyzer.cpp -o /tmp/test_analyzer && /tmp/test_analyzer
```
