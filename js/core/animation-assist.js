// Animação procedural assistida sobre buffers hex|null (w*h).
//
// Cada frame é o sprite original transformado de verdade (translação,
// squash/stretch ancorado na base, cisalhamento/inclinação, rotação,
// flash de cor) com amostragem vizinho-mais-próximo — nunca cópia idêntica
// repetida fingindo movimento. É um ponto de partida editável, não um
// substituto de animar quadro a quadro: membros não se mexem sozinhos,
// o corpo inteiro se move como um bloco (limite honesto da técnica).
//
// Death: rotação progressiva até ~85° em torno da base + leve afundar.
// (Fade de verdade exigiria alpha; o buffer hex|null não tem alpha, então
// escolhemos rotação+afundar em vez de apagar pixels fingindo fade.)
import { hexToRgb, normalizeHex, rgbToHex } from './color.js';

export const PROCEDURAL_ACTIONS = Object.freeze([
  'idle', 'walk', 'run', 'jump', 'fall', 'attack', 'hit', 'death',
]);

const DEFAULT_FRAMES = { idle: 4, walk: 6, run: 6, jump: 6, fall: 5, attack: 5, hit: 4, death: 6 };

function checkBuffer(buffer, width, height, label = 'buffer') {
  if (!Array.isArray(buffer) || buffer.length !== width * height) {
    throw new Error(`${label}: buffer não bate com as dimensões ${width}x${height}.`);
  }
}

function blendToward(hex, targetHex, amount) {
  if (!hex || amount <= 0) return hex;
  const a = hexToRgb(hex), b = hexToRgb(targetHex);
  if (!a || !b) return hex;
  const t = Math.min(1, amount);
  return rgbToHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}

/**
 * Transforma um buffer: translação (dx,dy), escala ancorada na base
 * (scaleX/scaleY = squash/stretch), cisalhamento (shear: topo inclina),
 * rotação em torno da base (rotateDeg) e flash de cor (0..1).
 */
export function transformBuffer(buffer, width, height, opts = {}) {
  checkBuffer(buffer, width, height, 'transformBuffer');
  const {
    dx = 0, dy = 0, scaleX = 1, scaleY = 1, shear = 0,
    rotateDeg = 0, flash = 0, flashColor = '#ffffff',
  } = opts;
  const anchorX = (width - 1) / 2;
  const anchorY = height - 1;
  const theta = (rotateDeg * Math.PI) / 180;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const out = new Array(width * height).fill(null);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Inverso: desfaz translação, rotação, escala e cisalhamento.
      let px = x - dx;
      let py = y - dy;
      if (theta) {
        const rx = px - anchorX, ry = py - anchorY;
        px = anchorX + rx * cos + ry * sin;
        py = anchorY - rx * sin + ry * cos;
      }
      const sy = anchorY + (py - anchorY) / (scaleY || 1);
      const sx = anchorX + (px - shear * (anchorY - sy) - anchorX) / (scaleX || 1);
      const ix = Math.round(sx), iy = Math.round(sy);
      if (ix < 0 || ix >= width || iy < 0 || iy >= height) continue;
      const hex = buffer[iy * width + ix];
      if (hex) out[y * width + x] = flash > 0 ? blendToward(hex, flashColor, flash) : hex;
    }
  }
  return out;
}

// Interpola uma lista de valores-chave em t (0..1).
function keyframes(values, t) {
  if (values.length === 1) return values[0];
  const pos = Math.max(0, Math.min(1, t)) * (values.length - 1);
  const i = Math.min(values.length - 2, Math.floor(pos));
  return values[i] + (values[i + 1] - values[i]) * (pos - i);
}

/**
 * Gera os frames de uma ação a partir de um sprite parado.
 * @param {Array<string|null>} buffer
 * @param {'idle'|'walk'|'run'|'jump'|'fall'|'attack'|'hit'|'death'} action
 * @param {number} [frames] padrão por ação (idle 4, walk/run/jump/death 6…)
 * @param {object} [opts]
 * @param {number} [opts.amplitude] força do movimento em px (padrão ~8% do sprite)
 * @param {1|-1} [opts.direction=1] 1 = direita, -1 = esquerda
 * @param {boolean} [opts.flash=true] flash de cor no 'hit'
 * @param {string} [opts.flashColor='#ffffff']
 * @returns {Array<Array<string|null>>} frames novos, mesmas dimensões
 */
export function generateProceduralAnimation(buffer, width, height, action, frames, opts = {}) {
  checkBuffer(buffer, width, height, 'generateProceduralAnimation');
  if (!PROCEDURAL_ACTIONS.includes(action)) {
    throw new Error(`Ação desconhecida: “${action}”. Use ${PROCEDURAL_ACTIONS.join(', ')}.`);
  }
  const count = Math.max(1, Math.min(64, Math.floor(Number(frames) || DEFAULT_FRAMES[action])));
  const dir = opts.direction === -1 ? -1 : 1;
  const amp = Math.max(1, Math.round(Number(opts.amplitude) || Math.max(1, Math.min(width, height) * 0.08)));
  const flashColor = normalizeHex(opts.flashColor || '#ffffff') || '#ffffff';
  const out = [];

  for (let i = 0; i < count; i++) {
    // Ações em loop usam fase i/count (último frame não repete o primeiro);
    // ações com começo/fim usam t 0..1 nos extremos.
    const loopT = i / count;
    const t = count === 1 ? 0 : i / (count - 1);
    let p = {};
    switch (action) {
      case 'idle': { // respiração: bob vertical + squash suave
        const bob = Math.max(1, Math.round(height * 0.04));
        p = {
          dy: -Math.round(Math.sin(loopT * Math.PI * 2) * bob),
          scaleY: 1 + 0.045 * Math.cos(loopT * Math.PI * 2),
          scaleX: 1 - 0.03 * Math.cos(loopT * Math.PI * 2),
        };
        break;
      }
      case 'walk':
      case 'run': { // vai-e-vem horizontal, balanço vertical, inclinação
        const run = action === 'run';
        const dxAmp = run ? amp * 2 : amp;
        const bounce = Math.max(1, Math.round(height * (run ? 0.06 : 0.035)));
        p = {
          dx: dir * Math.round(Math.sin(loopT * Math.PI * 2) * dxAmp),
          dy: -Math.round((0.5 - 0.5 * Math.cos(loopT * Math.PI * 4)) * bounce),
          // Termo em cos: a inclinação da ida difere da volta, senão as
          // fases simétricas do ciclo geram frames idênticos.
          shear: dir * ((run ? 0.12 : 0.04)
            + (run ? 0.07 : 0.05) * Math.sin(loopT * Math.PI * 2)
            + 0.055 * Math.cos(loopT * Math.PI * 2)),
          scaleY: 1 + 0.02 * Math.sin(loopT * Math.PI * 4)
            + 0.015 * Math.cos(loopT * Math.PI * 2),
        };
        break;
      }
      case 'jump': { // arco parabólico, stretch subindo, squash no pouso
        const jumpH = Math.max(2, Math.round(height * 0.28));
        const scaleY = keyframes([0.86, 1.09, 1.1, 1.03, 0.98, 0.84], t);
        p = {
          dy: -Math.round(4 * jumpH * t * (1 - t)),
          scaleY,
          scaleX: 1 / Math.sqrt(scaleY),
          shear: dir * 0.05 * (0.5 - t),
        };
        break;
      }
      case 'fall': { // desce acelerando, stretch na queda, squash ao tocar
        const fallH = Math.max(2, Math.round(height * 0.28));
        const scaleY = keyframes([1.1, 1.12, 1.08, 0.98, 0.84], t);
        p = {
          dy: -Math.round(fallH * (1 - t * t)),
          scaleY,
          scaleX: 1 / Math.sqrt(scaleY),
          shear: dir * 0.04 * (t - 0.5),
        };
        break;
      }
      case 'attack': { // avanço rápido e retorno; inclinação inverte na volta
        const midT = (i + 0.5) / count;
        const reach = Math.max(2, Math.round(width * 0.18));
        p = {
          dx: dir * Math.round(reach * Math.pow(Math.sin(Math.PI * midT), 0.8)),
          dy: -Math.round(Math.sin(Math.PI * midT) * Math.max(1, height * 0.03)),
          shear: dir * 0.11 * Math.cos(Math.PI * midT),
          scaleX: 1 + 0.05 * Math.sin(Math.PI * midT),
        };
        break;
      }
      case 'hit': { // recuo com oscilação amortecida + flash que apaga
        p = {
          dx: -dir * Math.round(amp * 1.6 * Math.exp(-2.2 * t) * Math.cos(t * Math.PI * 1.5)),
          shear: -dir * 0.09 * Math.exp(-2.2 * t),
          flash: opts.flash === false ? 0 : 0.8 * (1 - t),
          flashColor,
        };
        break;
      }
      case 'death': { // cai girando em torno da base e afunda um pouco
        const eased = t * t * (3 - 2 * t);
        p = {
          rotateDeg: -dir * 85 * eased,
          dy: Math.round(Math.max(1, height * 0.05) * t * t),
        };
        break;
      }
      default: break;
    }
    out.push(transformBuffer(buffer, width, height, p));
  }
  return out;
}

/**
 * Relatório de sanidade dos frames:
 * - dimsOk: todos com width*height células
 * - paletteDrift: 0..1, distância média das cores dos frames à paleta de
 *   referência (sem paleta, usa a do primeiro frame não vazio)
 * - centroidPath: centroide normalizado por frame (null se vazio)
 * - emptyFrames: índices dos frames sem nenhum pixel
 * - distinctFrames / duplicatePairs: frames repetidos (cópia fingindo)
 */
export function validateFrames(frames, width, height, refPalette) {
  const list = Array.isArray(frames) ? frames : [];
  const dimsOk = list.every((f) => Array.isArray(f) && f.length === width * height);
  let palette = (Array.isArray(refPalette) ? refPalette : []).map(normalizeHex).filter(Boolean);
  if (!palette.length) {
    const first = list.find((f) => Array.isArray(f) && f.some(Boolean));
    if (first) palette = [...new Set(first.filter(Boolean).map(normalizeHex).filter(Boolean))];
  }
  const paletteRgb = palette.map(hexToRgb);
  const maxDist = Math.sqrt(3) * 255;
  let driftSum = 0, driftCount = 0;
  const centroidPath = [];
  const emptyFrames = [];
  list.forEach((frame, idx) => {
    let count = 0, sumX = 0, sumY = 0;
    if (Array.isArray(frame)) {
      for (let i = 0; i < frame.length; i++) {
        const hex = frame[i] ? normalizeHex(frame[i]) : null;
        if (!hex) continue;
        count++;
        sumX += i % width;
        sumY += Math.floor(i / width);
        if (paletteRgb.length) {
          const rgb = hexToRgb(hex);
          let best = Infinity;
          for (const c of paletteRgb) {
            const d = Math.hypot(rgb[0] - c[0], rgb[1] - c[1], rgb[2] - c[2]);
            if (d < best) best = d;
          }
          driftSum += best / maxDist;
          driftCount++;
        }
      }
    }
    if (!count) { emptyFrames.push(idx); centroidPath.push(null); }
    else centroidPath.push({ x: (sumX / count + 0.5) / width, y: (sumY / count + 0.5) / height });
  });
  const seen = new Map();
  const duplicatePairs = [];
  list.forEach((frame, idx) => {
    const key = Array.isArray(frame) ? frame.join('|') : String(frame);
    if (seen.has(key)) duplicatePairs.push([seen.get(key), idx]);
    else seen.set(key, idx);
  });
  return {
    dimsOk,
    frameCount: list.length,
    paletteDrift: driftCount ? driftSum / driftCount : 0,
    centroidPath,
    emptyFrames,
    distinctFrames: seen.size,
    duplicatePairs,
  };
}
