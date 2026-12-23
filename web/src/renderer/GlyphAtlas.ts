/**
 * High-detail 1024x128 (32 cols x 4 rows, 32x32 px per cell) bitmap glyph atlas.
 * 32 tonal density steps per ramp yield smooth, intricate micro-ASCII shading!
 *
 * Row 0: 32-level Geometric Halftone / Braille / Stipple (vector-drawn, 100% OS-independent)
 * Row 1: 32-level Hyper-Detailed Classic Pixel ASCII (ordered by true perceptual ink density)
 * Row 2: 32-level Angular / Cyber-Glitch ASCII (for noisy/gritty spectral flatness)
 * Row 3: Special glyphs — [0..3] crisp directional contours (- / | \), [4..7] bold contours,
 *        [8..15] varied reverb mist & pollen sparkles, [16..31] accent & peak symbols
 */
export const ATLAS_COLS = 32;
export const ATLAS_ROWS = 4;
const CELL_PX = 32;

export function createGlyphAtlasCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLS * CELL_PX;
  canvas.height = ATLAS_ROWS * CELL_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create 2D context for glyph atlas');
  }

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const drawTextCell = (col: number, row: number, ch: string, fontSize = 25, weight = '600') => {
    const cx = col * CELL_PX + CELL_PX * 0.5;
    const cy = row * CELL_PX + CELL_PX * 0.52;
    ctx.font = `${weight} ${fontSize}px "JetBrains Mono", "Cascadia Mono", "Consolas", "DejaVu Sans Mono", ui-monospace, monospace`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(ch, cx, cy);
  };

  // --- ROW 0: 32-Level Geometric Halftone / Stipple / Ethereal Ramp (0..31) ---
  for (let c = 0; c < ATLAS_COLS; c++) {
    const x0 = c * CELL_PX;
    const y0 = 0;
    const cx = x0 + CELL_PX * 0.5;
    const cy = y0 + CELL_PX * 0.5;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';

    if (c === 0) continue; // blank void

    const t = c / (ATLAS_COLS - 1);
    if (c <= 4) {
      // Micro-dots growing smoothly
      const r = 1.1 + c * 0.65;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (c <= 7) {
      // 2-dot and 3-dot vertical/triangular braille stipple
      const r = 2.0 + (c - 5) * 0.45;
      if (c === 5) {
        ctx.beginPath(); ctx.arc(cx, cy - 5, r, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(cx, cy + 5, r, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(cx - 4.5, cy - 4.5, r, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(cx + 4.5, cy - 1.5, r, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(cx - 2.0, cy + 5.0, r, 0, Math.PI * 2); ctx.fill();
      }
    } else if (c <= 11) {
      // Fine cross / hollow circle / 4-dot braille quad
      if (c === 8) {
        ctx.fillRect(cx - 1.3, cy - 7, 2.6, 14);
        ctx.fillRect(cx - 7, cy - 1.3, 14, 2.6);
      } else if (c === 9) {
        ctx.lineWidth = 2.1;
        ctx.beginPath(); ctx.arc(cx, cy, 5.8, 0, Math.PI * 2); ctx.stroke();
      } else if (c === 10) {
        for (const dx of [-4.8, 4.8]) {
          for (const dy of [-4.8, 4.8]) {
            ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 2.2, 0, Math.PI * 2); ctx.fill();
          }
        }
      } else {
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(cx, cy - 8.5); ctx.lineTo(cx + 8.5, cy);
        ctx.lineTo(cx, cy + 8.5); ctx.lineTo(cx - 8.5, cy);
        ctx.closePath(); ctx.stroke();
      }
    } else if (c <= 16) {
      // Concentric rings, 6-dot braille, bold cross stars
      if (c === 12) {
        ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(cx, cy, 7.6, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, 2.4, 0, Math.PI * 2); ctx.fill();
      } else if (c === 13) {
        for (const dx of [-5.2, 5.2]) {
          for (const dy of [-7.0, 0, 7.0]) {
            ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 2.5, 0, Math.PI * 2); ctx.fill();
          }
        }
      } else if (c === 14) {
        ctx.lineWidth = 3.0;
        ctx.beginPath(); ctx.arc(cx, cy, 8.8, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, cy, 3.6, 0, Math.PI * 2); ctx.fill();
      } else if (c === 15) {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 9.5); ctx.lineTo(cx + 9.5, cy);
        ctx.lineTo(cx, cy + 9.5); ctx.lineTo(cx - 9.5, cy);
        ctx.closePath(); ctx.fill();
      } else {
        for (const dx of [-6.0, 0, 6.0]) {
          for (const dy of [-6.0, 0, 6.0]) {
            ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 2.3, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
    } else if (c <= 24) {
      // Growing bold halftone discs smoothly filling cell
      const discR = 6.8 + ((c - 17) / 7) * 5.8;
      ctx.beginPath();
      ctx.arc(cx, cy, discR, 0, Math.PI * 2);
      ctx.fill();
    } else if (c <= 30) {
      // High-density stipple blocks transitioning to solid
      ctx.fillRect(x0 + 2, y0 + 2, CELL_PX - 4, CELL_PX - 4);
      const holeR = Math.max(0.8, (1.0 - (c - 25) / 6.0) * 3.2);
      ctx.fillStyle = '#000000';
      for (let py = 6; py <= CELL_PX - 6; py += 8) {
        for (let px = 6; px <= CELL_PX - 6; px += 8) {
          ctx.beginPath();
          ctx.arc(x0 + px, y0 + py, holeR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = '#ffffff';
    } else {
      // Full luminous pixel block (with subtle 1.5px hairline grid separation)
      ctx.fillRect(x0 + 1.5, y0 + 1.5, CELL_PX - 3, CELL_PX - 3);
    }
    void t;
  }

  // --- ROW 1: 32-Level Hyper-Detailed Classic Pixel ASCII Ramp ---
  const classicRamp = [
    ' ', '.', '`', ',', ':', ';', '-', '~',
    '^', '!', 'i', '<', '+', '=', 'r', 'v',
    'c', 'x', 'o', 's', 'a', 'e', 'n', 'k',
    '0', '%', '&', '#', '8', 'B', '@', 'W',
  ];
  for (let c = 0; c < ATLAS_COLS; c++) {
    if (classicRamp[c] !== ' ') {
      const weight = c >= 22 ? '800' : c >= 12 ? '700' : '600';
      const size = c >= 25 ? 26 : 25;
      drawTextCell(c, 1, classicRamp[c], size, weight);
    }
  }

  // --- ROW 2: 32-Level Gritty / Cyber-Glitch Angular ASCII Ramp ---
  const glitchRamp = [
    ' ', '.', '`', '\'', '^', ',', ';', ':',
    '/', '\\', '|', '!', '?', '[', ']', '{',
    '}', '7', 'z', 'Z', 'Y', 'X', 'V', 'K',
    'N', '$', '%', '#', '8', '&', '@', '',
  ];
  for (let c = 0; c < ATLAS_COLS - 1; c++) {
    if (glitchRamp[c] !== ' ') {
      drawTextCell(c, 2, glitchRamp[c], 25, c >= 18 ? '800' : '700');
    }
  }
  // Cell (31, 2): dense diagonal cyber hatch block
  {
    const x0 = 31 * CELL_PX;
    const y0 = 2 * CELL_PX;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x0 + 2, y0 + 2, CELL_PX - 4, CELL_PX - 4);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2.4;
    for (let d = -16; d <= 32; d += 7) {
      ctx.beginPath();
      ctx.moveTo(x0 + d, y0 + 2);
      ctx.lineTo(x0 + d + 20, y0 + CELL_PX - 2);
      ctx.stroke();
    }
  }

  // --- ROW 3: Directional Contours, Varied Reverb Mist & Accent Glyphs ---
  const drawEdgeStroke = (col: number, angleRad: number, width: number) => {
    const cx = col * CELL_PX + CELL_PX * 0.5;
    const cy = 3 * CELL_PX + CELL_PX * 0.5;
    const len = 11.8;
    const dx = Math.cos(angleRad) * len;
    const dy = Math.sin(angleRad) * len;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = width;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(cx - dx, cy - dy);
    ctx.lineTo(cx + dx, cy + dy);
    ctx.stroke();
  };

  // [0..3]: crisp contour lines (- / | \)
  drawEdgeStroke(0, 0, 2.8);
  drawEdgeStroke(1, -Math.PI * 0.25, 2.8);
  drawEdgeStroke(2, Math.PI * 0.5, 2.8);
  drawEdgeStroke(3, Math.PI * 0.25, 2.8);

  // [4..7]: bold bright rim edges
  drawEdgeStroke(4, 0, 4.8);
  drawEdgeStroke(5, -Math.PI * 0.25, 4.8);
  drawEdgeStroke(6, Math.PI * 0.5, 4.8);
  drawEdgeStroke(7, Math.PI * 0.25, 4.8);

  // [8..15]: Varied delicate floating reverb mist / pollen sparkles
  {
    const mistChars = ['.', ':', '+', '*', '~', '^'];
    // 8: tiny crisp pinpoint
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(8 * CELL_PX + 14.5, 3 * CELL_PX + 14.5, 3, 3);
    // 9: hollow tiny halo dot
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(9 * CELL_PX + 16, 3 * CELL_PX + 16, 4.0, 0, Math.PI * 2);
    ctx.stroke();
    // 10..15: typographic delicate sparkles
    for (let i = 0; i < mistChars.length; i++) {
      drawTextCell(10 + i, 3, mistChars[i], 22, '600');
    }
  }

  // [16..31]: High-impact flow & accent symbols
  const specials = ['.', '-', '/', '|', '\\', '=', '+', '*', 'x', 'X', '%', '#', '&', '@', 'M', 'W'];
  for (let i = 0; i < specials.length; i++) {
    drawTextCell(16 + i, 3, specials[i], 25, '800');
  }

  return canvas;
}
