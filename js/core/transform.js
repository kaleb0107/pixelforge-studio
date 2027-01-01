// Operações de editor sobre buffers de pixels. Puro (sem DOM).
//
// Convenções de todo o módulo:
// - Buffer = Array(width*height) de '#rrggbb' ou null (transparente),
//   linha a linha, igual às células de camada em project.js.
// - NENHUMA função muta o buffer/máscara de entrada: tudo devolve
//   arrays/objetos novos, prontos para o histórico (diffRect) comparar.
// - Retângulo = {x, y, w, h} (aceita também {x, y, width, height}).
// - Máscara de seleção = Array<boolean>(width*height).
// - Colar (pasteRect/pasteClipboard/moveSelection/rotateSelection)
//   recorta nas bordas (clipping) e, por padrão, NÃO pinta os pixels
//   transparentes da origem (opts.transparent=false faz null apagar).
import { hexToRgb, rgbToHex, normalizeHex } from './color.js';

// ---- Validação / utilidades internas ----

function assertBuffer(buf, w, h, fn) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1
      || !Array.isArray(buf) || buf.length !== w * h) {
    throw new Error(`${fn}: dimensões inválidas (${w}x${h} para ${buf?.length} pixels).`);
  }
}
function assertMask(mask, w, h, fn) {
  if (!mask || typeof mask.length !== 'number' || mask.length !== w * h) {
    throw new Error(`${fn}: máscara inválida (${mask?.length} para canvas ${w}x${h}).`);
  }
}
function normalizeRect(rect, fn) {
  if (!rect || typeof rect !== 'object') throw new Error(`${fn}: retângulo inválido.`);
  return {
    x: Math.round(rect.x ?? 0),
    y: Math.round(rect.y ?? 0),
    w: Math.round(rect.w ?? rect.width ?? 0),
    h: Math.round(rect.h ?? rect.height ?? 0),
  };
}
// Retângulo ∩ canvas, ou null se estiver todo fora / vazio.
function clipRect(rect, w, h) {
  const x0 = Math.max(0, rect.x), y0 = Math.max(0, rect.y);
  const x1 = Math.min(w, rect.x + rect.w), y1 = Math.min(h, rect.y + rect.h);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
// Cola srcBuf (srcW×srcH) em out (w×h) na posição dx,dy, com clipping.
// Muta `out` (sempre uma cópia criada pela função pública chamadora).
function pasteInto(out, w, h, srcBuf, srcW, srcH, dx, dy, transparent) {
  dx = Math.round(dx); dy = Math.round(dy);
  for (let sy = 0; sy < srcH; sy++) {
    const ty = dy + sy;
    if (ty < 0 || ty >= h) continue;
    for (let sx = 0; sx < srcW; sx++) {
      const tx = dx + sx;
      if (tx < 0 || tx >= w) continue;
      const px = srcBuf[sy * srcW + sx] ?? null;
      if (transparent && px === null) continue;
      out[ty * w + tx] = px;
    }
  }
  return out;
}
function srcParts(src, fn) {
  const buffer = src?.buffer ?? src?.pixels;
  const width = src?.width ?? src?.w;
  const height = src?.height ?? src?.h;
  if (!Array.isArray(buffer) || !Number.isInteger(width) || !Number.isInteger(height)
      || width < 0 || height < 0 || buffer.length !== width * height) {
    throw new Error(`${fn}: origem inválida (esperado {buffer|pixels, width, height}).`);
  }
  return { buffer, width, height };
}

// ---- Espelhar / girar buffer inteiro ----

/**
 * Espelha o buffer. axis:
 *  'horizontal' (ou 'h'/'x') = esquerda↔direita;
 *  'vertical'   (ou 'v'/'y') = cima↔baixo;
 *  'both' = os dois (equivale a girar 180°).
 * @returns {Array<string|null>} novo buffer, mesmas dimensões.
 */
export function flipBuffer(buf, w, h, axis = 'horizontal') {
  assertBuffer(buf, w, h, 'flipBuffer');
  const a = String(axis).toLowerCase();
  const flipX = ['horizontal', 'h', 'x', 'both'].includes(a);
  const flipY = ['vertical', 'v', 'y', 'both'].includes(a);
  if (!flipX && !flipY) throw new Error(`flipBuffer: eixo inválido "${axis}" (use horizontal|vertical).`);
  const out = new Array(w * h).fill(null);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = flipX ? w - 1 - x : x;
      const sy = flipY ? h - 1 - y : y;
      out[y * w + x] = buf[sy * w + sx] ?? null;
    }
  }
  return out;
}

/**
 * Gira 90°. dir: 'cw' (horário, padrão), 'ccw' (antihorário),
 * também aceita 1/-1, 'clockwise'/'counterclockwise', 'horario'/'anti-horario'.
 * @returns {{buffer: Array, width: number, height: number}} dimensões trocadas.
 */
export function rotateBuffer90(buf, w, h, dir = 'cw') {
  assertBuffer(buf, w, h, 'rotateBuffer90');
  const d = typeof dir === 'number' ? (dir < 0 ? 'ccw' : 'cw') : String(dir).toLowerCase();
  const cw = ['cw', 'clockwise', 'horario', 'horário', 'right'].includes(d);
  const ccw = ['ccw', 'counterclockwise', 'anti-horario', 'anti-horário', 'antihorario', 'left'].includes(d);
  if (!cw && !ccw) throw new Error(`rotateBuffer90: direção inválida "${dir}" (use cw|ccw).`);
  const width = h, height = w;
  const buffer = new Array(width * height).fill(null);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = cw ? h - 1 - y : y;
      const dy = cw ? x : w - 1 - x;
      buffer[dy * width + dx] = buf[y * w + x] ?? null;
    }
  }
  return { buffer, width, height };
}

// ---- Retângulos: extrair, colar, girar seleção ----

/**
 * Extrai um retângulo (recortado nas bordas do canvas).
 * Aceita também a forma de history.js: extractRect(buf, w, rect).
 * @returns {{buffer: Array, width: number, height: number, x: number, y: number}}
 *   x/y = origem já recortada; retângulo todo fora → width/height 0.
 */
export function extractRect(buf, w, h, rect) {
  if (rect === undefined && h && typeof h === 'object') { // forma (buf, w, rect)
    rect = h;
    h = Number.isInteger(w) && w > 0 ? buf.length / w : 0;
  }
  assertBuffer(buf, w, h, 'extractRect');
  const r = normalizeRect(rect, 'extractRect');
  const clipped = clipRect(r, w, h);
  if (!clipped) return { buffer: [], width: 0, height: 0, x: r.x, y: r.y };
  const buffer = new Array(clipped.w * clipped.h).fill(null);
  for (let y = 0; y < clipped.h; y++) {
    for (let x = 0; x < clipped.w; x++) {
      buffer[y * clipped.w + x] = buf[(clipped.y + y) * w + (clipped.x + x)] ?? null;
    }
  }
  return { buffer, width: clipped.w, height: clipped.h, x: clipped.x, y: clipped.y };
}

/**
 * Cola um retângulo extraído/clipboard em (x, y), com clipping.
 * Formas aceitas:
 *   pasteRect(buf, w, h, {buffer|pixels, width, height}, x, y, opts?)
 *   pasteRect(buf, w, h, srcArray, srcW, srcH, x, y, opts?)
 * opts.transparent (padrão true): null da origem não apaga o destino.
 * @returns {Array} novo buffer (entrada intacta).
 */
export function pasteRect(buf, w, h, src, x, y, opts = {}) {
  assertBuffer(buf, w, h, 'pasteRect');
  let parts;
  if (Array.isArray(src)) { // forma (buf,w,h, srcArray, srcW, srcH, x, y, opts?)
    const [srcW, srcH, px, py, o] = [x, y, opts, arguments[7], arguments[8]];
    parts = { buffer: src, width: srcW, height: srcH };
    if (!Number.isInteger(srcW) || !Number.isInteger(srcH) || src.length !== srcW * srcH) {
      throw new Error(`pasteRect: origem inválida (${srcW}x${srcH} para ${src.length} pixels).`);
    }
    x = px; y = py; opts = o || {};
  } else {
    parts = srcParts(src, 'pasteRect');
  }
  const out = [...buf];
  return pasteInto(out, w, h, parts.buffer, parts.width, parts.height,
    x ?? 0, y ?? 0, opts.transparent !== false);
}

/** Máscara booleana de um retângulo (recortado ao canvas). */
export function maskFromRect(rect, w, h) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
    throw new Error(`maskFromRect: dimensões inválidas (${w}x${h}).`);
  }
  const mask = new Array(w * h).fill(false);
  const clipped = clipRect(normalizeRect(rect, 'maskFromRect'), w, h);
  if (!clipped) return mask;
  for (let y = clipped.y; y < clipped.y + clipped.h; y++) {
    for (let x = clipped.x; x < clipped.x + clipped.w; x++) mask[y * w + x] = true;
  }
  return mask;
}

/** Caixa envolvente da máscara: {x,y,w,h} ou null se vazia. */
export function selectionBounds(mask, w, h) {
  assertMask(mask, w, h, 'selectionBounds');
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Gira 90° só a seleção, ancorada no canto superior esquerdo dela
 * (o conteúdo girado é recortado nas bordas do canvas).
 * selection: retângulo {x,y,w,h} OU máscara booleana w*h.
 * Com retângulo, a área original é limpa; com máscara, só os pixels
 * mascarados são limpos e o formato da máscara gira junto.
 * @returns {{buffer: Array, mask: Array<boolean>, rect: {x,y,w,h}}}
 *   mask/rect descrevem a seleção já girada (para a UI manter a seleção).
 */
export function rotateSelection(buf, w, h, selection, dir = 'cw') {
  assertBuffer(buf, w, h, 'rotateSelection');
  const isMask = Array.isArray(selection) || ArrayBuffer.isView(selection);
  let bounds, content, shape = null;
  if (isMask) {
    assertMask(selection, w, h, 'rotateSelection');
    bounds = selectionBounds(selection, w, h);
    if (!bounds) return { buffer: [...buf], mask: new Array(w * h).fill(false), rect: { x: 0, y: 0, w: 0, h: 0 } };
    content = new Array(bounds.w * bounds.h).fill(null);
    shape = new Array(bounds.w * bounds.h).fill(false);
    for (let y = 0; y < bounds.h; y++) {
      for (let x = 0; x < bounds.w; x++) {
        const i = (bounds.y + y) * w + (bounds.x + x);
        if (selection[i]) {
          content[y * bounds.w + x] = buf[i] ?? null;
          shape[y * bounds.w + x] = true;
        }
      }
    }
  } else {
    const clipped = clipRect(normalizeRect(selection, 'rotateSelection'), w, h);
    if (!clipped) return { buffer: [...buf], mask: new Array(w * h).fill(false), rect: { x: 0, y: 0, w: 0, h: 0 } };
    bounds = clipped;
    content = extractRect(buf, w, h, clipped).buffer;
  }
  const rotated = rotateBuffer90(content, bounds.w, bounds.h, dir);
  const out = [...buf];
  // Limpa a origem antes de colar (snapshot já está em `content`).
  for (let y = 0; y < bounds.h; y++) {
    for (let x = 0; x < bounds.w; x++) {
      const i = (bounds.y + y) * w + (bounds.x + x);
      if (!isMask || selection[i]) out[i] = null;
    }
  }
  pasteInto(out, w, h, rotated.buffer, rotated.width, rotated.height, bounds.x, bounds.y, true);
  let mask;
  if (isMask) {
    const rotatedShape = rotateBuffer90(shape, bounds.w, bounds.h, dir);
    mask = new Array(w * h).fill(false);
    for (let y = 0; y < rotatedShape.height; y++) {
      for (let x = 0; x < rotatedShape.width; x++) {
        const tx = bounds.x + x, ty = bounds.y + y;
        if (tx < w && ty < h && rotatedShape.buffer[y * rotatedShape.width + x]) mask[ty * w + tx] = true;
      }
    }
  } else {
    mask = maskFromRect({ x: bounds.x, y: bounds.y, w: rotated.width, h: rotated.height }, w, h);
  }
  return { buffer: out, mask, rect: { x: bounds.x, y: bounds.y, w: rotated.width, h: rotated.height } };
}

// ---- Recortar / redimensionar canvas / escalar ----

/**
 * Recorta o buffer para um retângulo (recortado nas bordas).
 * Formas: cropBuffer(buf,w,h,rect) ou cropBuffer(buf,w,h,x,y,cropW,cropH).
 * @returns {{buffer: Array, width: number, height: number, x: number, y: number}}
 * Lança erro se o retângulo estiver todo fora do canvas.
 */
export function cropBuffer(buf, w, h, rect, y, cropW, cropH) {
  if (typeof rect === 'number') rect = { x: rect, y, w: cropW, h: cropH };
  const out = extractRect(buf, w, h, rect);
  if (!out.width || !out.height) throw new Error('cropBuffer: retângulo fora do canvas.');
  return out;
}

const ANCHORS = {
  'top-left': [0, 0], 'top': [0.5, 0], 'top-right': [1, 0],
  'left': [0, 0.5], 'center': [0.5, 0.5], 'right': [1, 0.5],
  'bottom-left': [0, 1], 'bottom': [0.5, 1], 'bottom-right': [1, 1],
  'nw': [0, 0], 'n': [0.5, 0], 'ne': [1, 0], 'w': [0, 0.5], 'c': [0.5, 0.5],
  'e': [1, 0.5], 'sw': [0, 1], 's': [0.5, 1], 'se': [1, 1],
};

/**
 * Redimensiona o canvas (sem escalar a arte): preenche com transparente
 * ao crescer e recorta ao encolher, conforme a âncora.
 * anchor: 'top-left' (padrão) | 'top' | 'top-right' | 'left' | 'center' |
 *   'right' | 'bottom-left' | 'bottom' | 'bottom-right' (ou nw/n/ne/w/c/e/sw/s/se),
 *   ou {x, y} com fatores 0..1 (0=início, 0.5=centro, 1=fim).
 * @returns {Array} novo buffer newW*newH.
 */
export function resizeCanvasBuffer(buf, w, h, newW, newH, anchor = 'top-left') {
  assertBuffer(buf, w, h, 'resizeCanvasBuffer');
  newW = Math.round(newW); newH = Math.round(newH);
  if (!Number.isFinite(newW) || !Number.isFinite(newH) || newW < 1 || newH < 1) {
    throw new Error(`resizeCanvasBuffer: tamanho inválido (${newW}x${newH}).`);
  }
  let fx, fy;
  if (anchor && typeof anchor === 'object') {
    const f = (v) => (typeof v === 'string'
      ? ({ left: 0, top: 0, center: 0.5, right: 1, bottom: 1 })[v.toLowerCase()] ?? 0
      : Math.max(0, Math.min(1, Number(v) || 0)));
    fx = f(anchor.x); fy = f(anchor.y);
  } else {
    const a = ANCHORS[String(anchor).toLowerCase()];
    if (!a) throw new Error(`resizeCanvasBuffer: âncora inválida "${anchor}".`);
    [fx, fy] = a;
  }
  const offX = Math.round((newW - w) * fx);
  const offY = Math.round((newH - h) * fy);
  const out = new Array(newW * newH).fill(null);
  pasteInto(out, newW, newH, buf, w, h, offX, offY, false);
  return out;
}

/**
 * Escala por vizinho mais próximo (sem borrar) — serve para escalar uma
 * seleção extraída: pasteRect(buf,w,h, scaleBufferNearest(sel...), x, y).
 * Formas: scaleBufferNearest(buf,w,h,newW,newH) ou (buf,w,h,fator)
 *   (fator pode ser fracionário, ex. 2 ou 0.5; mínimo 1px por lado).
 * @returns {{buffer: Array, width: number, height: number}}
 */
export function scaleBufferNearest(buf, w, h, newW, newH) {
  assertBuffer(buf, w, h, 'scaleBufferNearest');
  if (newH === undefined) {
    const factor = Number(newW);
    if (!Number.isFinite(factor) || factor <= 0) {
      throw new Error(`scaleBufferNearest: fator inválido "${newW}".`);
    }
    newW = Math.max(1, Math.round(w * factor));
    newH = Math.max(1, Math.round(h * factor));
  }
  newW = Math.round(newW); newH = Math.round(newH);
  if (!Number.isFinite(newW) || !Number.isFinite(newH) || newW < 1 || newH < 1) {
    throw new Error(`scaleBufferNearest: tamanho inválido (${newW}x${newH}).`);
  }
  const buffer = new Array(newW * newH).fill(null);
  for (let y = 0; y < newH; y++) {
    const sy = Math.min(h - 1, Math.floor((y * h) / newH));
    for (let x = 0; x < newW; x++) {
      const sx = Math.min(w - 1, Math.floor((x * w) / newW));
      buffer[y * newW + x] = buf[sy * w + sx] ?? null;
    }
  }
  return { buffer, width: newW, height: newH };
}

// ---- Laço (lasso) e mover seleção ----

function normalizePoints(points, fn) {
  if (!Array.isArray(points)) throw new Error(`${fn}: pontos inválidos (esperado [[x,y],...]).`);
  return points.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p?.x), Number(p?.y)]))
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
}
function pointOnSegment(px, py, [ax, ay], [bx, by]) {
  const cross = (px - ax) * (by - ay) - (py - ay) * (bx - ax);
  if (Math.abs(cross) > 1e-9) return false;
  return px >= Math.min(ax, bx) - 1e-9 && px <= Math.max(ax, bx) + 1e-9
    && py >= Math.min(ay, by) - 1e-9 && py <= Math.max(ay, by) + 1e-9;
}

/**
 * Ponto dentro do polígono (ray casting; borda conta como dentro).
 * Formas: pointInPolygon(x, y, points) ou pointInPolygon([x,y]|{x,y}, points).
 * points: [[x,y],...] ou [{x,y},...], em coordenadas do canvas.
 */
export function pointInPolygon(x, y, points) {
  if (points === undefined) { // forma (ponto, points)
    points = y;
    [x, y] = Array.isArray(x) ? x : [x?.x, x?.y];
  }
  const pts = normalizePoints(points, 'pointInPolygon');
  if (pts.length < 3 || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (pointOnSegment(x, y, pts[j], pts[i])) return true;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Máscara do laço: pixel entra se o CENTRO dele (x+0.5, y+0.5) estiver
 * dentro do polígono. Polígono com menos de 3 pontos → máscara vazia.
 * @returns {Array<boolean>} máscara w*h.
 */
export function lassoMask(points, w, h) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
    throw new Error(`lassoMask: dimensões inválidas (${w}x${h}).`);
  }
  const mask = new Array(w * h).fill(false);
  const pts = normalizePoints(points, 'lassoMask');
  if (pts.length < 3) return mask;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(w - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (pointInPolygon(x + 0.5, y + 0.5, pts)) mask[y * w + x] = true;
    }
  }
  return mask;
}

/**
 * Move o conteúdo mascarado por (dx, dy), com clipping: o que sai do
 * canvas se perde (buffer e máscara). Pixels transparentes mascarados
 * não apagam o destino (opts.transparent=false faz apagar).
 * opts.copy=true mantém o original (duplica em vez de mover).
 * @returns {{buffer: Array, mask: Array<boolean>}} seleção já deslocada.
 */
export function moveSelection(buf, w, h, mask, dx, dy, opts = {}) {
  assertBuffer(buf, w, h, 'moveSelection');
  assertMask(mask, w, h, 'moveSelection');
  dx = Math.round(dx) || 0; dy = Math.round(dy) || 0;
  const out = [...buf];
  if (!opts.copy) {
    for (let i = 0; i < out.length; i++) if (mask[i]) out[i] = null;
  }
  const newMask = new Array(w * h).fill(false);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const tx = x + dx, ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      newMask[ty * w + tx] = true;
      const px = buf[i] ?? null;
      if (opts.transparent !== false && px === null) continue;
      out[ty * w + tx] = px;
    }
  }
  return { buffer: out, mask: newMask };
}

// ---- Pincel de padrão ----

// Tiles reais de padrão: rows de '#' (pinta) e '.' (não pinta).
// O tile se repete pelo canvas inteiro (patternAt usa coordenadas
// globais), então traços vizinhos encaixam sem costura.
export const PATTERNS = {
  xadrez: {
    id: 'xadrez', name: 'Xadrez', width: 2, height: 2,
    rows: ['#.', '.#'],
  },
  pontos: {
    id: 'pontos', name: 'Pontos', width: 4, height: 4,
    rows: ['#...', '....', '..#.', '....'],
  },
  listras: {
    id: 'listras', name: 'Listras', width: 4, height: 4,
    rows: ['#...', '#...', '#...', '#...'],
  },
  tijolo: {
    id: 'tijolo', name: 'Tijolo', width: 8, height: 4,
    rows: ['########', '...#...#', '########', '.#...#..'],
  },
  cruz: {
    id: 'cruz', name: 'Cruz', width: 4, height: 4,
    rows: ['.#..', '####', '.#..', '....'],
  },
};
const PATTERN_ALIASES = { checker: 'xadrez', dots: 'pontos', stripes: 'listras', brick: 'tijolo', cross: 'cruz' };

function resolvePattern(pattern, fn) {
  if (typeof pattern === 'string') {
    const key = PATTERN_ALIASES[pattern.toLowerCase()] || pattern.toLowerCase();
    const found = PATTERNS[key];
    if (!found) throw new Error(`${fn}: padrão desconhecido "${pattern}" (use ${Object.keys(PATTERNS).join('|')}).`);
    return found;
  }
  const rows = Array.isArray(pattern) ? pattern : pattern?.rows;
  if (!Array.isArray(rows) || !rows.length || rows.some((r) => typeof r !== 'string' || r.length !== rows[0].length)) {
    throw new Error(`${fn}: padrão inválido (esperado nome de PATTERNS ou {rows:[...]}).`);
  }
  return { width: rows[0].length, height: rows.length, rows };
}

/** O padrão pinta na coordenada global (x, y) do canvas? (tile repetido) */
export function patternAt(pattern, x, y) {
  const p = resolvePattern(pattern, 'patternAt');
  const mx = ((Math.round(x) % p.width) + p.width) % p.width;
  const my = ((Math.round(y) % p.height) + p.height) % p.height;
  return p.rows[my][mx] === '#';
}

/**
 * Pixels a pintar com o pincel de padrão em (x, y). Devolve [[x,y],...]
 * (a UI pinta com a cor atual, recortando ao canvas).
 * - Sem opts: carimba UM tile com o canto superior esquerdo em (x, y);
 *   opts.center=true centra o tile em (x, y).
 * - Com opts.size=N: pincel quadrado N×N centrado em (x, y), pintando só
 *   onde o padrão (em coordenadas globais) está ligado — é o modo de
 *   arrastar sem costura; combine com brushPoints/draw.js se preferir
 *   filtrar ponto a ponto com patternAt.
 */
export function patternBrushStamp(pattern, x, y, opts = {}) {
  const p = resolvePattern(pattern, 'patternBrushStamp');
  x = Math.round(x); y = Math.round(y);
  const pts = [];
  if (opts.size) {
    const size = Math.max(1, Math.round(opts.size));
    const off = Math.floor(size / 2);
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const px = x - off + dx, py = y - off + dy;
        if (patternAt(p, px, py)) pts.push([px, py]);
      }
    }
    return pts;
  }
  const ox = opts.center ? x - Math.floor(p.width / 2) : x;
  const oy = opts.center ? y - Math.floor(p.height / 2) : y;
  for (let ty = 0; ty < p.height; ty++) {
    for (let tx = 0; tx < p.width; tx++) {
      if (p.rows[ty][tx] === '#') pts.push([ox + tx, oy + ty]);
    }
  }
  return pts;
}

// ---- Contorno ----

/**
 * Contorno AO REDOR da arte: pinta `color` só nos pixels transparentes
 * vizinhos de um pixel opaco (a arte em si não muda). Sem cascata:
 * o contorno é calculado sobre o buffer original, 1px de espessura.
 * opts.diagonal=true inclui os 8 vizinhos (padrão: só os 4 ortogonais).
 * @returns {Array} novo buffer.
 */
export function outlineBuffer(buf, w, h, color, opts = {}) {
  assertBuffer(buf, w, h, 'outlineBuffer');
  const outline = normalizeHex(color);
  if (!outline) throw new Error(`outlineBuffer: cor inválida "${color}" (use #rrggbb).`);
  const dirs = opts.diagonal
    ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const out = [...buf];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (buf[i]) continue; // só transparente vira contorno
      for (const [dx, dy] of dirs) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (buf[ny * w + nx]) { out[i] = outline; break; }
      }
    }
  }
  return out;
}

// ---- Sombra / luz (rampa derivada da própria cor) ----

// Um "passo" de sombra/luz = ±0.12 de luminosidade HSL, mantendo
// matiz e saturação: a rampa nasce da própria cor, sem paleta externa.
export const SHADE_STEP = 0.12;

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue;
  if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) hue = ((b - r) / d + 2) / 6;
  else hue = ((r - g) / d + 4) / 6;
  return [hue, s, l];
}
function hslToHex(hue, s, l) {
  l = Math.max(0, Math.min(1, l));
  if (s === 0) return rgbToHex(l * 255, l * 255, l * 255);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return rgbToHex(channel(hue + 1 / 3) * 255, channel(hue) * 255, channel(hue - 1 / 3) * 255);
}
function shiftLightness(hex, delta, fn) {
  const rgb = hexToRgb(hex);
  if (!rgb) throw new Error(`${fn}: cor inválida "${hex}" (use #rrggbb).`);
  const [hue, s, l] = rgbToHsl(...rgb);
  return hslToHex(hue, s, l + delta);
}

/** Escurece um passo (steps pode ser fracionário/negativo). Preto fica preto. */
export function shadeColor(hex, steps = 1) {
  return shiftLightness(hex, -SHADE_STEP * steps, 'shadeColor');
}
/** Clareia um passo (steps pode ser fracionário/negativo). Branco fica branco. */
export function lightenColor(hex, steps = 1) {
  return shiftLightness(hex, SHADE_STEP * steps, 'lightenColor');
}
/**
 * Rampa derivada da cor: `steps` tons do mais escuro ao mais claro,
 * com a cor original no meio (passos de SHADE_STEP de luminosidade).
 * Tons podem repetir nas pontas se a cor já for preto/branco.
 */
export function colorRamp(hex, steps = 5) {
  if (!hexToRgb(hex)) throw new Error(`colorRamp: cor inválida "${hex}" (use #rrggbb).`);
  const n = Math.max(1, Math.round(steps) || 1);
  const half = Math.floor(n / 2);
  return Array.from({ length: n }, (_, i) => shadeColor(hex, half - i));
}

const SHADE_MODES = {
  shade: 'shade', darken: 'shade', escurecer: 'shade', sombra: 'shade',
  lighten: 'lighten', highlight: 'lighten', clarear: 'lighten', luz: 'lighten',
};

/**
 * Escurece ('shade'/'darken') ou clareia ('lighten'/'highlight') cada
 * pixel opaco em um passo. Transparente continua transparente.
 * rampFn opcional, três formas:
 *  - função (hex, mode) => novoHex: rampa customizada da UI/paleta;
 *    retorno falsy/inválido mantém o pixel.
 *  - array de hex (rampa de paleta, escura→clara ou clara→escura):
 *    anda um índice na rampa a partir da cor mais próxima do pixel,
 *    parando nas pontas.
 *  - omitido: rampa derivada da própria cor (shadeColor/lightenColor).
 * opts.mask limita aos pixels mascarados; opts.steps = nº de passos.
 * @returns {Array} novo buffer.
 */
export function shadeBuffer(buf, w, h, mode = 'shade', rampFn = null, opts = {}) {
  assertBuffer(buf, w, h, 'shadeBuffer');
  const m = SHADE_MODES[String(mode).toLowerCase()];
  if (!m) throw new Error(`shadeBuffer: modo inválido "${mode}" (use shade|lighten).`);
  if (opts.mask) assertMask(opts.mask, w, h, 'shadeBuffer');
  const steps = opts.steps ?? 1;

  let ramp = null, rampStep = 0;
  if (Array.isArray(rampFn)) {
    ramp = rampFn.map(normalizeHex).filter(Boolean);
    if (!ramp.length) throw new Error('shadeBuffer: rampa vazia (nenhuma cor válida).');
    const lum = (hex) => { const [r, g, b] = hexToRgb(hex); return 0.299 * r + 0.587 * g + 0.114 * b; };
    const ascending = lum(ramp[ramp.length - 1]) >= lum(ramp[0]); // escura→clara
    rampStep = (m === 'lighten') === ascending ? 1 : -1;
  } else if (rampFn !== null && rampFn !== undefined && typeof rampFn !== 'function') {
    throw new Error('shadeBuffer: rampFn deve ser função, array de cores ou null.');
  }

  const nearestRampIndex = (hex) => {
    const exact = ramp.indexOf(normalizeHex(hex));
    if (exact >= 0) return exact;
    const [r, g, b] = hexToRgb(hex) || [0, 0, 0];
    let best = 0, bestDist = Infinity;
    ramp.forEach((c, i) => {
      const [cr, cg, cb] = hexToRgb(c);
      const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
      if (d < bestDist) { bestDist = d; best = i; }
    });
    return best;
  };

  const out = [...buf];
  for (let i = 0; i < buf.length; i++) {
    const px = buf[i];
    if (!px) continue;
    if (opts.mask && !opts.mask[i]) continue;
    if (ramp) {
      const idx = Math.max(0, Math.min(ramp.length - 1,
        nearestRampIndex(px) + rampStep * Math.round(steps)));
      out[i] = ramp[idx];
    } else if (typeof rampFn === 'function') {
      out[i] = normalizeHex(rampFn(px, m)) || px;
    } else if (hexToRgb(px)) {
      out[i] = m === 'shade' ? shadeColor(px, steps) : lightenColor(px, steps);
    } // pixel inválido no buffer: mantém como está
  }
  return out;
}

// ---- Área de transferência (clipboard de seleção) ----

/**
 * Serializa a seleção pela caixa envolvente da máscara: pixels fora da
 * máscara viram null (o formato da seleção se preserva ao colar).
 * mask também pode ser um retângulo {x,y,w,h}.
 * @returns {{width: number, height: number, pixels: Array}}
 *   Seleção vazia → {width: 0, height: 0, pixels: []}.
 */
export function serializeSelection(buf, w, h, mask) {
  assertBuffer(buf, w, h, 'serializeSelection');
  const m = (mask && typeof mask === 'object' && !Array.isArray(mask) && !ArrayBuffer.isView(mask))
    ? maskFromRect(mask, w, h)
    : mask;
  assertMask(m, w, h, 'serializeSelection');
  const bounds = selectionBounds(m, w, h);
  if (!bounds) return { width: 0, height: 0, pixels: [] };
  const pixels = new Array(bounds.w * bounds.h).fill(null);
  for (let y = 0; y < bounds.h; y++) {
    for (let x = 0; x < bounds.w; x++) {
      const i = (bounds.y + y) * w + (bounds.x + x);
      if (m[i]) pixels[y * bounds.w + x] = buf[i] ?? null;
    }
  }
  return { width: bounds.w, height: bounds.h, pixels };
}

/**
 * Cola um clipboard de serializeSelection em (x, y), com clipping.
 * opts.transparent (padrão true): null do clipboard não apaga o destino.
 * @returns {Array} novo buffer (entrada intacta).
 */
export function pasteClipboard(buf, w, h, clip, x = 0, y = 0, opts = {}) {
  assertBuffer(buf, w, h, 'pasteClipboard');
  const parts = srcParts(clip, 'pasteClipboard');
  const out = [...buf];
  return pasteInto(out, w, h, parts.buffer, parts.width, parts.height, x, y, opts.transparent !== false);
}
