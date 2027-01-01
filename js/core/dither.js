// Dithering + pipeline foto→pixel puro (sobre arrays RGBA).
// Proveniência: implementação nossa; recomendações de algoritmo/correções
// vieram do Claude (a pedido do Kaleb), revisadas e testadas por nós.
// Ver docs/ARCHITECTURE.md. Não presumir licença MIT do material dele.
import { hexToRgb, rgbToHex } from './color.js';
import { medianCut, nearestColorIndex } from './quantize.js';

export const DITHER_METHODS = ['none', 'floyd', 'bayer', 'atkinson'];

const BAYER4 = [
  [0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5],
];

/**
 * Aplica dithering mapeando pixels RGB para a paleta dada.
 * @param {Array<[number,number,number]|null>} pixels linha a linha
 * @returns {Array<string|null>} hex por pixel (null = transparente)
 */
export function applyDither(pixels, width, height, paletteHex, method = 'floyd', opts = {}) {
  const palette = paletteHex.map(hexToRgb).filter(Boolean);
  if (!palette.length) return pixels.map(() => null);
  const work = pixels.map((p) => (p ? [...p] : null));
  const out = new Array(width * height).fill(null);
  const clamp = (v) => Math.max(0, Math.min(255, v));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = work[i];
      if (!p) continue;
      let sample = p;
      if (method === 'bayer') {
        // Spread calibrado pela densidade da paleta: com 2 cores vale ~255
        // (média correta: cinza 64 -> ~25% de branco); paletas maiores,
        // passo menor. Spread fixo pequeno errava a média (64 -> ~48).
        const spread = opts.spread ?? Math.min(255, 320 / Math.cbrt(palette.length));
        const t = ((BAYER4[y % 4][x % 4] + 0.5) / 16 - 0.5) * spread;
        sample = [clamp(p[0] + t), clamp(p[1] + t), clamp(p[2] + t)];
      }
      const idx = nearestColorIndex(sample, palette);
      const chosen = palette[idx];
      out[i] = rgbToHex(...chosen);
      if (method === 'floyd' || method === 'atkinson') {
        const err = [p[0] - chosen[0], p[1] - chosen[1], p[2] - chosen[2]];
        const spread = method === 'floyd'
          ? [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]]
          : [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]];
        for (const [dx, dy, f] of spread) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= width || ny >= height) continue;
          const q = work[ny * width + nx];
          if (!q) continue;
          q[0] = clamp(q[0] + err[0] * f);
          q[1] = clamp(q[1] + err[1] * f);
          q[2] = clamp(q[2] + err[2] * f);
        }
      }
    }
  }
  return out;
}

// Ajuste de contraste (-100..100) e saturação (-100..100) num RGB.
export function adjustRgb([r, g, b], contrast = 0, saturation = 0) {
  const c = (259 * (contrast + 255)) / (255 * (259 - contrast)) || 1;
  const factor = contrast === 0 ? 1 : c;
  let out = [r, g, b].map((v) => Math.max(0, Math.min(255, factor * (v - 128) + 128)));
  if (saturation !== 0) {
    const gray = 0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2];
    const s = 1 + saturation / 100;
    out = out.map((v) => Math.max(0, Math.min(255, gray + (v - gray) * s)));
  }
  return out.map(Math.round);
}

// Contorno: pinta pixels opacos vizinhos de transparente (ou de borda
// forte de luminância) com a cor de contorno.
export function edgeOutline(hexPixels, width, height, outlineHex = '#101010') {
  const lum = hexPixels.map((h) => {
    if (!h) return null;
    const [r, g, b] = hexToRgb(h);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  });
  const out = [...hexPixels];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!hexPixels[i]) continue;
      let edge = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) { edge = true; break; }
        const n = lum[ny * width + nx];
        if (n === null || Math.abs(n - lum[i]) > 90) { edge = true; break; }
      }
      if (edge) out[i] = outlineHex;
    }
  }
  return out;
}

/**
 * Pipeline completo foto→pixel sobre RGBA já reduzido ao tamanho alvo.
 * @param {Uint8ClampedArray|number[]} rgba
 * @returns {{pixels:Array<string|null>, palette:string[]}}
 */
export function photoToPixels(rgba, width, height, opts = {}) {
  const {
    colors = 16, dither = 'floyd', contrast = 0, saturation = 0,
    outline = false, outlineColor = '#101010', fixedPalette = null,
    refine = 6, alphaThreshold = 128,
  } = opts;
  const rgbPixels = [];
  for (let i = 0; i < width * height; i++) {
    const a = rgba[i * 4 + 3];
    // Alpha é binarizado (pixel art/GIF): abaixo do limiar = transparente.
    if (a < alphaThreshold) { rgbPixels.push(null); continue; }
    rgbPixels.push(adjustRgb([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]], contrast, saturation));
  }
  const palette = fixedPalette && fixedPalette.length
    ? fixedPalette
    : medianCut(rgbPixels.filter(Boolean), Math.max(2, colors), { refine }).map(([r, g, b]) => rgbToHex(r, g, b));
  let pixels = applyDither(rgbPixels, width, height, palette, dither);
  if (outline) pixels = edgeOutline(pixels, width, height, outlineColor);
  return { pixels, palette };
}
