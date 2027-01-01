// Consistência de personagem: referência reutilizável + medição honesta.
//
// O que isto faz: guarda a referência (descrição, paleta, notas, seed base,
// variações e histórico), monta prompt a partir dela e MEDE o quanto um
// candidato se parece com a referência (paleta, silhueta, centro, tamanho).
// O que isto NÃO faz: garantir identidade. Modelo de imagem sem controle
// de identidade (sem LoRA/IP-Adapter/img2img) pode mudar rosto/roupa mesmo
// com o mesmo prompt e seed parecida — o score serve para comparar e
// descartar candidatos ruins, não como promessa.
import { hexToRgb, normalizeHex, rgbToHex } from './color.js';
import { medianCut } from './quantize.js';
import { buildPrompt } from './ai.js';

let counter = 0;
function refId() {
  counter += 1;
  return `ref-${Date.now().toString(36)}-${counter.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function checkBuffer(buffer, width, height, label) {
  if (!Array.isArray(buffer) || buffer.length !== width * height) {
    throw new Error(`${label}: buffer não bate com as dimensões ${width}x${height}.`);
  }
}

/**
 * Paleta de um buffer hex|null: cores distintas por frequência; se passar
 * de maxColors, quantiza (median cut + refinamento) para caber.
 */
export function paletteFromBuffer(buffer, width, height, opts = {}) {
  checkBuffer(buffer, width, height, 'paletteFromBuffer');
  const maxColors = Math.max(1, Math.floor(Number(opts.maxColors) || 16));
  const freq = new Map();
  for (const hex of buffer) {
    const norm = hex ? normalizeHex(hex) : null;
    if (norm) freq.set(norm, (freq.get(norm) || 0) + 1);
  }
  const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  if (sorted.length <= maxColors) return sorted;
  const pixels = [];
  for (const hex of buffer) {
    const rgb = hex ? hexToRgb(hex) : null;
    if (rgb) pixels.push(rgb);
  }
  return medianCut(pixels, maxColors).map(([r, g, b]) => rgbToHex(r, g, b));
}

/**
 * Cria a referência de personagem.
 * @param {object} opts
 * @param {string} [opts.id] @param {string} opts.name
 * @param {string} [opts.description] descrição visual (entra no prompt)
 * @param {string} [opts.imageDataUrl] imagem de referência (data URL)
 * @param {string[]} [opts.palette] hex; ou derive de opts.buffer
 * @param {Array<string|null>} [opts.buffer] + width/height p/ extrair paleta
 * @param {string} [opts.notes] detalhes que não podem mudar (roupa, cabelo…)
 * @param {number} [opts.seedBase] seed base das variações
 */
export function createReference(opts = {}) {
  const name = String(opts.name || '').trim();
  if (!name) throw new Error('Referência precisa de um nome.');
  let palette = (Array.isArray(opts.palette) ? opts.palette : [])
    .map(normalizeHex).filter(Boolean);
  palette = [...new Set(palette)];
  if (!palette.length && opts.buffer) {
    palette = paletteFromBuffer(opts.buffer, opts.width, opts.height, { maxColors: opts.maxColors });
  }
  return {
    id: String(opts.id || refId()),
    name,
    description: String(opts.description || '').trim(),
    imageDataUrl: opts.imageDataUrl ? String(opts.imageDataUrl) : null,
    palette,
    notes: String(opts.notes || '').trim(),
    seedBase: (opts.seedBase === undefined || opts.seedBase === null)
      ? Math.floor(Math.random() * 1e9) : Math.trunc(Number(opts.seedBase)),
    variations: Array.isArray(opts.variations) ? [...opts.variations] : [],
    history: Array.isArray(opts.history) ? [...opts.history] : [],
  };
}

export function serializeReference(ref) {
  return JSON.stringify(ref);
}
export const serialize = serializeReference;

export function deserializeReference(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (!data || typeof data !== 'object' || !data.name) {
    throw new Error('Referência inválida: falta o nome do personagem.');
  }
  return createReference({
    ...data,
    seedBase: data.seedBase,
    variations: Array.isArray(data.variations) ? data.variations : [],
    history: Array.isArray(data.history) ? data.history : [],
  });
}

/** Registra uma variação gerada (e no histórico). Retorna a referência. */
export function addVariation(ref, variation = {}) {
  const entry = {
    seed: variation.seed ?? null,
    prompt: variation.prompt ?? null,
    action: variation.action ?? null,
    score: variation.score ?? null,
    imageDataUrl: variation.imageDataUrl ?? null,
    createdAt: variation.createdAt ?? new Date().toISOString(),
  };
  ref.variations.push(entry);
  ref.history.push({ type: 'variation', ...entry });
  return ref;
}

/**
 * Prompt para gerar o mesmo personagem fazendo `action`.
 * Inclui nome, descrição, notas (o que não pode mudar) e a paleta.
 * Use ref.seedBase (+ deslocamento por variação) como seed do provedor.
 */
export function promptFromReference(ref, action, opts = {}) {
  if (!ref?.name) throw new Error('promptFromReference: referência sem nome.');
  const parts = [`${ref.name}, same character design in every image`];
  if (ref.description) parts.push(ref.description);
  if (ref.notes) parts.push(`must keep: ${ref.notes}`);
  if (ref.palette?.length) parts.push(`exact color palette: ${ref.palette.join(' ')}`);
  if (action) parts.push(String(action).trim());
  parts.push('consistent outfit, hairstyle, proportions and colors');
  return buildPrompt(parts.join(', '), { style: opts.style, category: opts.category || 'character' });
}

// ---- Medição --------------------------------------------------------------

function stats(buffer, width, height) {
  let count = 0, sumX = 0, sumY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (buffer[y * width + x]) { count++; sumX += x; sumY += y; }
    }
  }
  return {
    count,
    fraction: count / (width * height),
    // Centroide normalizado 0..1 (centro do canvas se vazio).
    centroid: count
      ? { x: (sumX / count + 0.5) / width, y: (sumY / count + 0.5) / height }
      : { x: 0.5, y: 0.5 },
  };
}

// Máscara reamostrada numa grade comum (vizinho mais próximo, proporcional)
// para comparar silhuetas de tamanhos diferentes mantendo a posição.
function maskGrid(buffer, width, height, grid = 64) {
  const out = new Uint8Array(grid * grid);
  for (let gy = 0; gy < grid; gy++) {
    const y = Math.min(height - 1, Math.floor(((gy + 0.5) / grid) * height));
    for (let gx = 0; gx < grid; gx++) {
      const x = Math.min(width - 1, Math.floor(((gx + 0.5) / grid) * width));
      out[gy * grid + gx] = buffer[y * width + x] ? 1 : 0;
    }
  }
  return out;
}

const MAX_RGB_DIST = Math.sqrt(3) * 255;
function paletteDistance(paletteA, paletteB) {
  if (!paletteA.length && !paletteB.length) return 0;
  if (!paletteA.length || !paletteB.length) return 1;
  const a = paletteA.map(hexToRgb), b = paletteB.map(hexToRgb);
  const chamfer = (from, to) => from.reduce((sum, c) => {
    let best = Infinity;
    for (const d of to) {
      const dist = Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]);
      if (dist < best) best = dist;
    }
    return sum + best;
  }, 0) / from.length;
  return Math.min(1, ((chamfer(a, b) + chamfer(b, a)) / 2) / MAX_RGB_DIST);
}

/**
 * Compara candidato com a referência. Todos os números são reais, medidos
 * dos buffers (hex|null):
 * - paletteDistance: 0 = mesmas cores, 1 = cores opostas (chamfer simétrico
 *   entre as paletas, normalizado).
 * - silhouetteIoU: interseção/união das máscaras opacas numa grade 64x64
 *   proporcional (posição conta: deslocado = IoU menor).
 * - centroidShift: distância entre centroides normalizada, 0..1.
 * - sizeRatio: sqrt(fração opaca do candidato / da referência); 1 = mesmo
 *   tamanho relativo, 2 = ocupa ~4x a área relativa.
 * - score: 0..1, média ponderada (paleta 35%, silhueta 35%, centro 15%,
 *   tamanho 15%). Buffers idênticos = 1. É comparação, não garantia.
 */
export function validateConsistency(refBuffer, refW, refH, candBuffer, candW, candH) {
  checkBuffer(refBuffer, refW, refH, 'validateConsistency (referência)');
  checkBuffer(candBuffer, candW, candH, 'validateConsistency (candidato)');
  const refStats = stats(refBuffer, refW, refH);
  const candStats = stats(candBuffer, candW, candH);

  const palDist = paletteDistance(
    paletteFromBuffer(refBuffer, refW, refH, { maxColors: 32 }),
    paletteFromBuffer(candBuffer, candW, candH, { maxColors: 32 }),
  );

  const maskA = maskGrid(refBuffer, refW, refH);
  const maskB = maskGrid(candBuffer, candW, candH);
  let inter = 0, union = 0;
  for (let i = 0; i < maskA.length; i++) {
    if (maskA[i] && maskB[i]) inter++;
    if (maskA[i] || maskB[i]) union++;
  }
  const silhouetteIoU = union === 0 ? 1 : inter / union;

  const centroidShift = Math.min(1, Math.hypot(
    refStats.centroid.x - candStats.centroid.x,
    refStats.centroid.y - candStats.centroid.y,
  ) / Math.SQRT2);

  let sizeRatio;
  if (refStats.fraction === 0 && candStats.fraction === 0) sizeRatio = 1;
  else if (refStats.fraction === 0 || candStats.fraction === 0) sizeRatio = 0;
  else sizeRatio = Math.sqrt(candStats.fraction / refStats.fraction);
  const sizeScore = sizeRatio === 0 ? 0 : Math.min(sizeRatio, 1 / sizeRatio);

  const score = 0.35 * (1 - palDist)
    + 0.35 * silhouetteIoU
    + 0.15 * (1 - centroidShift)
    + 0.15 * sizeScore;

  return {
    paletteDistance: palDist,
    silhouetteIoU,
    centroidShift,
    sizeRatio,
    score: Math.max(0, Math.min(1, score)),
  };
}
