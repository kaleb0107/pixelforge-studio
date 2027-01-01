#!/usr/bin/env node
/**
 * Experimento Fase 2 — Pixel Processing Engine (js/core/processing.js).
 *
 * Gera uma cena sintética local (sem download), roda os 4 presets do
 * pipeline + variantes com/sem artefatos/contorno + remoção de fundo, e
 * produz:
 *   comparison-fase2.png  (8 painéis rotulados, nearest, xadrez = transparente)
 *   metrics-fase2.json    (cores, % transparente, tempo por variante, grade)
 *
 * Zero dependências: o PNG é escrito com encoder mínimo (node:zlib).
 * Uso: node docs/research-assets/experiment2.mjs
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  createImage, analyzeImage, resizeNearest, resizeArea, estimateGrid,
  applyGrid, processImage,
} from '../../js/core/processing.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SIZE = 256;

// PRNG determinístico (mulberry32) — experimento reproduzível.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- desenho mínimo sobre RGBA -------------------------------------------
function blendPx(img, x, y, [r, g, b, a = 255]) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4;
  const alpha = a / 255;
  img.data[o] = r * alpha + img.data[o] * (1 - alpha);
  img.data[o + 1] = g * alpha + img.data[o + 1] * (1 - alpha);
  img.data[o + 2] = b * alpha + img.data[o + 2] * (1 - alpha);
  img.data[o + 3] = Math.max(img.data[o + 3], a);
}
function fillRect(img, x0, y0, w, h, color) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) blendPx(img, x, y, color);
}
function fillCircle(img, cx, cy, radius, color) {
  for (let y = Math.floor(cy - radius); y <= cy + radius; y++) {
    for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) blendPx(img, x, y, color);
    }
  }
}
function fillPolygon(img, points, color) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i], [xj, yj] = points[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) blendPx(img, x, y, color);
    }
  }
}
function addNoise(img, amount, rand) {
  for (let i = 0; i < img.width * img.height; i++) {
    if (img.data[i * 4 + 3] === 0) continue;
    const n = (rand() * 2 - 1) * amount;
    img.data[i * 4] += n; img.data[i * 4 + 1] += n; img.data[i * 4 + 2] += n;
  }
}

// Cena principal: pôr do sol, montanhas, casa, árvore, personagem, rio,
// estrelas e pontinhos isolados (artefatos pro pipeline limpar).
function makeScene() {
  const img = createImage(SIZE, SIZE);
  const stops = [[0, 38, 24, 84], [0.35, 122, 52, 130], [0.6, 214, 92, 108],
    [0.8, 244, 158, 76], [1, 252, 214, 120]];
  for (let y = 0; y < SIZE; y++) {
    const t = y / SIZE;
    let a = stops[0], b = stops[stops.length - 1];
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) { a = stops[i - 1]; b = stops[i]; break; }
    }
    const f = (t - a[0]) / Math.max(1e-9, b[0] - a[0]);
    const color = [1, 2, 3].map((c) => a[c] + (b[c] - a[c]) * f);
    fillRect(img, 0, y, SIZE, 1, [...color, 255]);
  }
  const rand = rng(42);
  for (let i = 0; i < 90; i++) { // estrelas
    blendPx(img, Math.floor(rand() * SIZE), Math.floor(rand() * SIZE * 0.4), [255, 255, 240, 220]);
  }
  fillCircle(img, 184, 76, 42, [255, 190, 90, 70]); // brilho do sol
  fillCircle(img, 184, 76, 27, [255, 224, 130, 255]);
  fillPolygon(img, [[0, 180], [55, 115], [105, 165], [160, 105], [215, 170], [256, 130],
    [256, 256], [0, 256]], [74, 52, 110, 255]);
  fillPolygon(img, [[0, 210], [70, 160], [130, 205], [190, 155], [256, 200],
    [256, 256], [0, 256]], [44, 66, 84, 255]);
  fillRect(img, 0, 224, SIZE, 32, [36, 92, 74, 255]); // chão
  fillPolygon(img, [[105, 256], [134, 224], [150, 224], [165, 256]], [88, 170, 205, 255]); // rio
  fillRect(img, 46, 196, 48, 32, [196, 128, 84, 255]); // casa
  fillPolygon(img, [[40, 197], [70, 174], [100, 197]], [128, 52, 52, 255]);
  fillRect(img, 64, 208, 12, 20, [84, 48, 36, 255]);
  fillRect(img, 51, 203, 9, 9, [255, 226, 140, 255]);
  fillRect(img, 80, 203, 9, 9, [255, 226, 140, 255]);
  fillRect(img, 196, 204, 6, 24, [96, 62, 40, 255]); // árvore
  fillCircle(img, 199, 186, 22, [52, 128, 72, 255]);
  fillCircle(img, 183, 197, 15, [52, 128, 72, 255]);
  fillCircle(img, 215, 197, 15, [52, 128, 72, 255]);
  for (let i = 0; i < 14; i++) {
    fillCircle(img, 199 + (rand() * 36 - 18), 190 + (rand() * 24 - 12), 2, [220, 64, 64, 255]);
  }
  fillCircle(img, 125, 208, 7, [232, 184, 148, 255]); // personagem
  fillRect(img, 118, 215, 14, 13, [52, 96, 196, 255]);
  fillRect(img, 119, 228, 5, 12, [40, 40, 56, 255]);
  fillRect(img, 126, 228, 5, 12, [40, 40, 56, 255]);
  addNoise(img, 5, rand);
  for (let i = 0; i < 50; i++) { // artefatos isolados (pontos soltos)
    blendPx(img, Math.floor(rand() * SIZE), Math.floor(rand() * SIZE),
      rand() > 0.5 ? [255, 255, 255, 255] : [10, 10, 10, 255]);
  }
  return img;
}


// Ícone sobre transparência + pontinhos isolados: é onde artifacts/outline
// agem (na cena 100% opaca eles não têm onde agir).
function makeIcon() {
  const img = createImage(SIZE, SIZE);
  const rand = rng(1234);
  fillCircle(img, 196, 58, 30, [255, 205, 90, 255]); // sol
  fillPolygon(img, [[28, 150], [88, 96], [148, 150]], [160, 60, 52, 255]); // telhado
  fillRect(img, 44, 150, 88, 62, [214, 150, 96, 255]); // casa
  fillRect(img, 78, 176, 20, 36, [96, 60, 40, 255]);
  fillRect(img, 54, 162, 16, 16, [255, 230, 150, 255]);
  fillRect(img, 106, 162, 16, 16, [255, 230, 150, 255]);
  fillRect(img, 176, 168, 10, 44, [110, 72, 44, 255]); // árvore
  fillCircle(img, 181, 140, 34, [64, 150, 80, 255]);
  fillCircle(img, 156, 158, 22, [64, 150, 80, 255]);
  fillCircle(img, 206, 158, 22, [64, 150, 80, 255]);
  for (let x = 24; x < 232; x++) { // ilha/grama (elipse achatada)
    const t = (x - 128) / 104;
    const half = Math.sqrt(Math.max(0, 1 - t * t)) * 18;
    fillRect(img, x, Math.round(222 - half), 1, Math.round(half * 2), [72, 160, 84, 255]);
  }
  addNoise(img, 4, rand);
  let placed = 0;
  while (placed < 70) { // artefatos: blocos 4x4 soltos na transparência
    const x = Math.floor(rand() * (SIZE - 8)) + 4;
    const y = Math.floor(rand() * (SIZE - 8)) + 4;
    if (img.data[(y * SIZE + x) * 4 + 3] > 0) continue;
    const color = rand() > 0.5 ? [240, 240, 240, 255] : [30, 30, 40, 255];
    fillRect(img, x, y, 4, 4, color);
    placed++;
  }
  return img;
}

// Sprite sobre fundo sólido levemente ruidoso (teste de remoção de fundo).
function makeSprite() {
  const img = createImage(SIZE, SIZE, [232, 232, 232, 255]);
  const rand = rng(7);
  fillCircle(img, 128, 222, 52, [200, 200, 200, 255]); // sombra no chão
  fillRect(img, 88, 128, 80, 84, [52, 96, 196, 255]); // corpo
  fillCircle(img, 128, 92, 46, [232, 184, 148, 255]); // cabeça
  fillCircle(img, 128, 62, 40, [60, 40, 30, 255]); // cabelo
  fillCircle(img, 128, 92, 40, [232, 184, 148, 255]);
  fillCircle(img, 112, 92, 5, [20, 20, 20, 255]); // olhos
  fillCircle(img, 144, 92, 5, [20, 20, 20, 255]);
  fillRect(img, 114, 112, 28, 5, [160, 70, 70, 255]); // boca
  fillCircle(img, 92, 108, 8, [240, 150, 150, 160]); // bochechas
  fillCircle(img, 164, 108, 8, [240, 150, 150, 160]);
  addNoise(img, 4, rand);
  return img;
}

// ---- PNG mínimo (RGBA, filtro 0, zlib) ------------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
function encodePNG(img) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(img.height * (1 + img.width * 4));
  for (let y = 0; y < img.height; y++) {
    raw[y * (1 + img.width * 4)] = 0; // filtro none
    raw.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4),
      y * (1 + img.width * 4) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- fonte 3x5 mínima pros rótulos ----------------------------------------
const GLYPHS = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'], B: ['##.', '#.#', '##.', '#.#', '##.'],
  C: ['.##', '#..', '#..', '#..', '.##'], D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'], G: ['.##', '#..', '#.#', '#.#', '.##'],
  H: ['#.#', '#.#', '###', '#.#', '#.#'], I: ['###', '.#.', '.#.', '.#.', '###'],
  L: ['#..', '#..', '#..', '#..', '###'], M: ['#.#', '###', '#.#', '#.#', '#.#'],
  N: ['#.#', '###', '###', '#.#', '#.#'], O: ['.#.', '#.#', '#.#', '#.#', '.#.'],
  P: ['##.', '#.#', '##.', '#..', '#..'], R: ['##.', '#.#', '##.', '#.#', '#.#'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'], V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
  W: ['#.#', '#.#', '#.#', '###', '#.#'], X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  1: ['.#.', '##.', '.#.', '.#.', '###'], 2: ['##.', '..#', '.#.', '#..', '###'],
  3: ['##.', '..#', '.#.', '..#', '##.'], 4: ['#.#', '#.#', '###', '..#', '..#'],
  6: ['.##', '#..', '##.', '#.#', '.#.'], 8: ['.#.', '#.#', '.#.', '#.#', '.#.'],
  '-': ['...', '...', '###', '...', '...'], ' ': ['...', '...', '...', '...', '...'],
};
function drawLabel(sheet, text, x, y, scale = 3) {
  let cursor = x;
  for (const char of text.toUpperCase()) {
    const glyph = GLYPHS[char] ?? GLYPHS[' '];
    glyph.forEach((row, gy) => {
      [...row].forEach((cell, gx) => {
        if (cell === '#') {
          fillRect(sheet, cursor + gx * scale, y + gy * scale, scale, scale, [240, 240, 240, 255]);
        }
      });
    });
    cursor += 4 * scale;
  }
}

// ---- experimento ------------------------------------------------------------
function exactColors(img) {
  const set = new Set();
  for (let i = 0; i < img.width * img.height; i++) {
    if (img.data[i * 4 + 3] >= 128) {
      set.add((img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2]);
    }
  }
  return set.size;
}
function timed(fn) {
  const t0 = performance.now();
  const result = fn();
  return { result, timeMs: Math.round((performance.now() - t0) * 10) / 10 };
}

function main() {
  const scene = makeScene();
  const sprite = makeSprite();
  const icon = makeIcon();
  const base128 = { width: 128, colors: 32, dither: 'bayer', ditherIntensity: 0.4 };
  const variants = [
    { id: 'original', label: 'ORIGINAL', run: () => ({ image: scene, palette: [] }) },
    { id: '8-bit', label: '8-BIT', run: () => processImage(scene, { preset: '8-bit' }) },
    { id: '16-bit', label: '16-BIT', run: () => processImage(scene, { preset: '16-bit' }) },
    { id: '32-bit', label: '32-BIT', run: () => processImage(scene, { preset: '32-bit' }) },
    { id: 'HD', label: 'HD', run: () => processImage(scene, { preset: 'HD' }) },
    { id: 'raw-128', label: 'RAW 128PX', run: () => processImage(icon, { ...base128, artifacts: false, outline: false }) },
    { id: 'clean-128', label: 'CLEAN 128PX', run: () => processImage(icon, { ...base128, artifacts: true, minComponentSize: 12, outline: true, outlineColor: '#101010' }) },
    { id: 'bg-removed', label: 'BG REMOVED', run: () => processImage(sprite, { width: 64, colors: 16, dither: 'bayer', ditherIntensity: 0.5, removeBackground: true, bgTolerance: 40, outline: true, outlineColor: '#101010' }) },
  ];

  const PANEL = 384, LABEL_H = 36, COLS = 4;
  const rows = Math.ceil(variants.length / COLS);
  const sheet = createImage(PANEL * COLS, (PANEL + LABEL_H) * rows, [24, 24, 28, 255]);
  const metrics = {};

  variants.forEach((variant, index) => {
    const { result, timeMs } = timed(variant.run);
    const { image, palette } = result;
    const stats = analyzeImage(image);
    metrics[variant.id] = {
      width: image.width,
      height: image.height,
      exactColors: exactColors(image),
      paletteSize: palette.length,
      transparentPercent: Math.round(stats.transparentPercent * 100) / 100,
      timeMs,
      stages: result.stats?.stagesApplied ?? [],
    };
    // Painel: xadrez atrás (transparência), imagem ampliada nearest.
    const px0 = (index % COLS) * PANEL, py0 = Math.floor(index / COLS) * (PANEL + LABEL_H);
    for (let y = 0; y < PANEL; y++) {
      for (let x = 0; x < PANEL; x++) {
        const checker = (Math.floor(x / 16) + Math.floor(y / 16)) % 2;
        blendPx(sheet, px0 + x, py0 + y, checker ? [70, 70, 78, 255] : [52, 52, 60, 255]);
      }
    }
    const scaled = variant.id === 'original'
      ? resizeArea(image, PANEL, PANEL)
      : resizeNearest(image, PANEL, PANEL);
    for (let y = 0; y < PANEL; y++) {
      for (let x = 0; x < PANEL; x++) {
        const o = (y * PANEL + x) * 4;
        blendPx(sheet, px0 + x, py0 + y,
          [scaled.data[o], scaled.data[o + 1], scaled.data[o + 2], scaled.data[o + 3]]);
      }
    }
    drawLabel(sheet, variant.label, px0 + 12, py0 + PANEL + 10);
  });

  // Grade: pixel art 24x24 ampliada x8 com ruído leve -> estimar e recuperar.
  const rand = rng(99);
  const pattern = createImage(24, 24);
  const patternPalette = [[26, 28, 44], [177, 62, 83], [239, 125, 87], [255, 205, 117],
    [167, 240, 112], [56, 183, 100], [37, 113, 121], [59, 93, 201], [244, 244, 244]];
  for (let i = 0; i < 24 * 24; i++) {
    pattern.data.set([...patternPalette[Math.floor(rand() * patternPalette.length)], 255], i * 4);
  }
  const upscaled = resizeNearest(pattern, 192, 192);
  addNoise(upscaled, 6, rand);
  const gridEstimate = estimateGrid(upscaled);
  const recovered = applyGrid(upscaled, gridEstimate.cell);
  let absError = 0, within16 = 0;
  for (let i = 0; i < 24 * 24; i++) {
    let pixelError = 0;
    for (let c = 0; c < 3; c++) {
      pixelError = Math.max(pixelError, Math.abs(recovered.data[i * 4 + c] - pattern.data[i * 4 + c]));
      absError += Math.abs(recovered.data[i * 4 + c] - pattern.data[i * 4 + c]);
    }
    if (pixelError <= 16) within16++;
  }

  const report = {
    experiment: 'Fase 2: Pixel Processing Engine (presets, artefatos/contorno, fundo, grade)',
    engine: 'js/core/processing.js processImage (Node, sem dependencias)',
    sourceSize: [SIZE, SIZE],
    variants: metrics,
    grid: {
      trueCell: 8,
      estimatedCell: gridEstimate.cell,
      confidence: Math.round(gridEstimate.confidence * 1000) / 1000,
      score: Math.round(gridEstimate.score * 1000) / 1000,
      recoveryMeanAbsErrorPerChannel: Math.round((absError / (24 * 24 * 3)) * 100) / 100,
      recoveryPixelsWithin16Percent: Math.round((within16 / (24 * 24)) * 10000) / 100,
      sceneEstimateCell: estimateGrid(scene).cell,
    },
    notes: [
      'Imagem sintetica local deterministica (seed fixa); tempos variam por maquina.',
      'exactColors pode passar de paletteSize: ditherIntensity<1 mistura com o quantizado puro (cores intermediarias) e o contorno adiciona 1 cor.',
      'RAW 128PX vs CLEAN 128PX: icone transparente com pontinhos isolados; mesma config, CLEAN liga artifacts (min 12) + outline. Na cena opaca essas etapas nao teriam onde agir.',
      'BG REMOVED usa sprite proprio sobre fundo solido ruidoso (nao a cena principal).',
      'Acima de 32 cores o refinamento k-means do median cut fica desligado por custo (ver extractPalette).',
    ],
  };
  writeFileSync(join(HERE, 'comparison-fase2.png'), encodePNG(sheet));
  writeFileSync(join(HERE, 'metrics-fase2.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}

main();
