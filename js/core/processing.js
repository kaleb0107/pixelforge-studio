// Pixel Processing Engine: núcleo puro/testável de processamento de imagem.
// Sem DOM, sem dependências. Todas as funções trabalham sobre imagens
// ImageData-like { data: Uint8ClampedArray (RGBA), width, height } e NUNCA
// mutam a entrada (retornam imagem nova), exceto onde documentado.
// Reutiliza median cut (quantize.js) e dithering/ajustes (dither.js).
import { hexToRgb, rgbToHex, normalizeHex } from './color.js';
import { medianCut, nearestColorIndex } from './quantize.js';
import { applyDither, adjustRgb, DITHER_METHODS } from './dither.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clamp01 = (v) => clamp(v, 0, 1);

function assertImage(img, fn = 'processing') {
  if (!img || !Number.isInteger(img.width) || !Number.isInteger(img.height)
      || img.width < 1 || img.height < 1 || !img.data
      || img.data.length < img.width * img.height * 4) {
    throw new Error(`${fn}: imagem inválida (esperado {data:RGBA, width, height}).`);
  }
  return img;
}

export function createImage(width, height, fill = [0, 0, 0, 0]) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`createImage: dimensões inválidas (${width}x${height}).`);
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(fill, i * 4);
  return { data, width, height };
}

export function cloneImage(img) {
  assertImage(img, 'cloneImage');
  return {
    data: new Uint8ClampedArray(img.data.subarray(0, img.width * img.height * 4)),
    width: img.width,
    height: img.height,
  };
}

// Aceita '#rrggbb' ou [r,g,b]; null passa como null (transparente).
function parseColor(color, fn) {
  if (color === null || color === undefined) return null;
  if (Array.isArray(color) && color.length >= 3) {
    return [clamp(Math.round(color[0]), 0, 255), clamp(Math.round(color[1]), 0, 255),
      clamp(Math.round(color[2]), 0, 255)];
  }
  const rgb = hexToRgb(color);
  if (!rgb) throw new Error(`${fn}: cor inválida "${color}" (use #rrggbb ou [r,g,b]).`);
  return rgb;
}

// Distância euclidiana RGB (0..~441) — é a unidade de `tolerance` aqui.
function colorDist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
function pixelAt(img, i) {
  const o = i * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]];
}
const luminance = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

// ---------------------------------------------------------------- análise
/**
 * Estatísticas básicas. Transparente = alpha < alphaThreshold (padrão 128,
 * mesma binarização do foto→pixel). uniqueColorsApprox conta buckets de
 * 5 bits/canal entre os pixels de conteúdo (aproximação barata e estável).
 * bbox = caixa do conteúdo (alpha >= limiar) ou null se vazio.
 */
export function analyzeImage(img, opts = {}) {
  assertImage(img, 'analyzeImage');
  const alphaThreshold = opts.alphaThreshold ?? 128;
  const { width, height, data } = img;
  let transparent = 0;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  const buckets = new Set();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (data[o + 3] < alphaThreshold) { transparent++; continue; }
      buckets.add(((data[o] >> 3) << 10) | ((data[o + 1] >> 3) << 5) | (data[o + 2] >> 3));
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const total = width * height;
  return {
    width,
    height,
    totalPixels: total,
    transparentPixels: transparent,
    opaquePixels: total - transparent,
    transparentPercent: (transparent / total) * 100,
    uniqueColorsApprox: buckets.size,
    bbox: maxX < 0 ? null
      : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
  };
}

// ---------------------------------------------------------------- resize
/** Vizinho mais próximo (amostragem pelo centro do pixel destino). */
export function resizeNearest(img, width, height) {
  assertImage(img, 'resizeNearest');
  const out = createImage(width, height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / width));
      out.data.set(img.data.subarray((sy * img.width + sx) * 4, (sy * img.width + sx) * 4 + 4),
        (y * width + x) * 4);
    }
  }
  return out;
}

/**
 * Média de área (box) com peso de sobreposição e RGB ponderado por alpha
 * (evita vazamento da cor de pixels transparentes). É o caminho de redução
 * do pipeline; resizeNearest continua sendo o de ampliação/pixel crocante.
 */
export function resizeArea(img, width, height) {
  assertImage(img, 'resizeArea');
  const out = createImage(width, height);
  const scaleX = img.width / width, scaleY = img.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = y * scaleY, y1 = y0 + scaleY;
    for (let x = 0; x < width; x++) {
      const x0 = x * scaleX, x1 = x0 + scaleX;
      let r = 0, g = 0, b = 0, a = 0, wSum = 0;
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        if (wy <= 0 || sy < 0 || sy >= img.height) continue;
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const wx = Math.min(x1, sx + 1) - Math.max(x0, sx);
          if (wx <= 0 || sx < 0 || sx >= img.width) continue;
          const w = wx * wy;
          const o = (sy * img.width + sx) * 4;
          const alpha = img.data[o + 3] / 255;
          r += img.data[o] * alpha * w;
          g += img.data[o + 1] * alpha * w;
          b += img.data[o + 2] * alpha * w;
          a += img.data[o + 3] * w;
          wSum += w;
        }
      }
      const o = (y * width + x) * 4;
      const alphaSum = a / 255;
      out.data[o] = alphaSum > 0 ? r / alphaSum : 0;
      out.data[o + 1] = alphaSum > 0 ? g / alphaSum : 0;
      out.data[o + 2] = alphaSum > 0 ? b / alphaSum : 0;
      out.data[o + 3] = wSum > 0 ? a / wSum : 0;
    }
  }
  return out;
}

// ---------------------------------------------------------------- grade
/**
 * Estima o tamanho da célula de uma pixel art ampliada (ex.: sprite 32x32
 * salvo em 256x256 => cell 8). Método: perfis de energia de borda por
 * coluna/linha (diferença de cor+alpha entre vizinhos); para cada célula
 * candidata c, score = fração da energia de borda que cai em fronteiras
 * múltiplas de c MENOS a fração esperada ao acaso (1/c). O excesso máximo
 * aponta a célula verdadeira: divisores dela capturam tudo mas pagam
 * esperado maior; múltiplos capturam só parte. Pressupõe grade quadrada
 * alinhada à origem (0,0). Sem bordas ou sem excesso claro => cell 1.
 * @returns {{cell:number, confidence:number, score:number}} confidence 0..1
 */
export function estimateGrid(img, opts = {}) {
  assertImage(img, 'estimateGrid');
  const { width: w, height: h, data } = img;
  const minCell = Math.max(2, Math.floor(opts.minCell ?? 2));
  const maxCell = Math.min(Math.floor(opts.maxCell ?? 64), Math.floor(Math.min(w, h) / 2));
  if (maxCell < minCell) return { cell: 1, confidence: 0, score: 0 };

  const edge = (o1, o2) => Math.sqrt(
    0.30 * (data[o1] - data[o2]) ** 2
    + 0.59 * (data[o1 + 1] - data[o2 + 1]) ** 2
    + 0.11 * (data[o1 + 2] - data[o2 + 2]) ** 2,
  ) + Math.abs(data[o1 + 3] - data[o2 + 3]) * 0.5;

  const profileX = new Float64Array(w); // profileX[x] = borda entre x-1 e x
  const profileY = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) {
      profileX[x] += edge((y * w + x - 1) * 4, (y * w + x) * 4);
    }
  }
  for (let y = 1; y < h; y++) {
    for (let x = 0; x < w; x++) {
      profileY[y] += edge(((y - 1) * w + x) * 4, (y * w + x) * 4);
    }
  }
  const totalX = profileX.reduce((s, v) => s + v, 0);
  const totalY = profileY.reduce((s, v) => s + v, 0);
  if (totalX + totalY <= 0) return { cell: 1, confidence: 0, score: 0 };

  let best = { cell: 1, score: 0 };
  for (let c = minCell; c <= maxCell; c++) {
    let weighted = 0, weight = 0;
    for (const [profile, total, size] of [[profileX, totalX, w], [profileY, totalY, h]]) {
      if (total <= 0 || size < 2) continue;
      let on = 0, onCount = 0;
      for (let p = c; p < size; p += c) { on += profile[p]; onCount++; }
      const captured = on / total;
      const expected = onCount / (size - 1);
      weighted += total * (captured - expected);
      weight += total;
    }
    const score = weight > 0 ? weighted / weight : 0;
    if (score > best.score + 1e-9) best = { cell: c, score };
  }
  // Excesso < 0.08 é ruído/foto comum: não inventa grade.
  if (best.score < 0.08) {
    return { cell: 1, confidence: clamp01(best.score / 0.75), score: best.score };
  }
  return { cell: best.cell, confidence: clamp01(best.score / 0.75), score: best.score };
}

/**
 * Reduz dividindo em células cell×cell (saída ceil(w/cell)×ceil(h/cell)).
 * mode 'majority' (padrão): voto por bucket de cor de 4 bits/canal e média
 * dos pixels do bucket vencedor — recupera a cor original de pixel art
 * ampliada mesmo com ruído leve. mode 'average': média de área ponderada
 * por alpha (melhor para foto). Célula majoritariamente transparente
 * (alpha médio do vencedor < 128) vira transparente no modo majority.
 */
export function applyGrid(img, cell, opts = {}) {
  assertImage(img, 'applyGrid');
  if (!Number.isInteger(cell) || cell < 1) {
    throw new Error(`applyGrid: cell inválida (${cell}).`);
  }
  if (cell === 1) return cloneImage(img);
  const mode = opts.mode ?? 'majority';
  if (mode !== 'majority' && mode !== 'average') {
    throw new Error(`applyGrid: mode inválido "${mode}" (majority|average).`);
  }
  const outW = Math.ceil(img.width / cell), outH = Math.ceil(img.height / cell);
  if (mode === 'average') return resizeArea(img, outW, outH);

  const out = createImage(outW, outH);
  for (let cy = 0; cy < outH; cy++) {
    for (let cx = 0; cx < outW; cx++) {
      const buckets = new Map();
      for (let y = cy * cell; y < Math.min(img.height, (cy + 1) * cell); y++) {
        for (let x = cx * cell; x < Math.min(img.width, (cx + 1) * cell); x++) {
          const [r, g, b, a] = pixelAt(img, y * img.width + x);
          const key = ((r >> 4) << 12) | ((g >> 4) << 8) | ((b >> 4) << 4) | (a >> 4);
          let bucket = buckets.get(key);
          if (!bucket) { bucket = { count: 0, r: 0, g: 0, b: 0, a: 0 }; buckets.set(key, bucket); }
          bucket.count++; bucket.r += r; bucket.g += g; bucket.b += b; bucket.a += a;
        }
      }
      let winner = null;
      for (const bucket of buckets.values()) {
        if (!winner || bucket.count > winner.count) winner = bucket;
      }
      const o = (cy * outW + cx) * 4;
      const avgA = winner.a / winner.count;
      if (avgA < 128) { out.data.set([0, 0, 0, 0], o); continue; }
      out.data[o] = winner.r / winner.count;
      out.data[o + 1] = winner.g / winner.count;
      out.data[o + 2] = winner.b / winner.count;
      out.data[o + 3] = avgA;
    }
  }
  return out;
}

// ---------------------------------------------------------------- paleta
/**
 * Extrai até maxColors cores (hex, ordenadas por luminância) via median cut
 * existente (+ refinamento k-means dele). Pixels com alpha < limiar ficam
 * fora; imagens grandes são amostradas deterministicamente (~64k amostras).
 * Acima de 32 cores o refinamento é desligado por padrão (a re-semeadura do
 * k-means é O(cores²·pontos): 128 cores levavam ~16s; clássico leva <1s) —
 * passe opts.refine para forçar.
 */
export function extractPalette(img, maxColors = 16, opts = {}) {
  assertImage(img, 'extractPalette');
  if (!Number.isInteger(maxColors) || maxColors < 1) {
    throw new Error(`extractPalette: maxColors inválido (${maxColors}).`);
  }
  const alphaThreshold = opts.alphaThreshold ?? 128;
  const total = img.width * img.height;
  const sampleTarget = maxColors > 32 ? 16384 : 65536;
  const stride = Math.max(1, Math.floor(total / sampleTarget));
  const pixels = [];
  for (let i = 0; i < total; i += stride) {
    const [r, g, b, a] = pixelAt(img, i);
    if (a >= alphaThreshold) pixels.push([r, g, b]);
  }
  if (!pixels.length) return [];
  const refine = opts.refine ?? (maxColors <= 32 ? 6 : 0);
  const palette = medianCut(pixels, maxColors, { refine });
  palette.sort((p, q) => luminance(...p) - luminance(...q));
  return palette.map(([r, g, b]) => rgbToHex(r, g, b));
}

/**
 * Trava cada cor na paleta dada (cor mais próxima, distância ponderada do
 * quantize.js). Alpha é binarizado: >= limiar vira 255, abaixo transparente.
 */
export function applyPaletteLock(img, palette, opts = {}) {
  assertImage(img, 'applyPaletteLock');
  const paletteRgb = (palette ?? []).map((c) => parseColor(c, 'applyPaletteLock')).filter(Boolean);
  if (!paletteRgb.length) throw new Error('applyPaletteLock: paleta vazia.');
  const alphaThreshold = opts.alphaThreshold ?? 128;
  const out = createImage(img.width, img.height);
  for (let i = 0; i < img.width * img.height; i++) {
    const [r, g, b, a] = pixelAt(img, i);
    if (a < alphaThreshold) continue;
    const [pr, pg, pb] = paletteRgb[nearestColorIndex([r, g, b], paletteRgb)];
    out.data.set([pr, pg, pb, 255], i * 4);
  }
  return out;
}

// ---------------------------------------------------------------- bordas
/**
 * Sobel sobre luminância pré-multiplicada por alpha (a silhueta também gera
 * borda). Retorna {width, height, data:Float32Array} com magnitude
 * normalizada: degrau vertical/horizontal perfeito ≈ 1 (diagonais até ~1.41).
 * Bordas da imagem usam replicação do pixel da extremidade.
 */
export function edgeDetect(img) {
  assertImage(img, 'edgeDetect');
  const { width: w, height: h } = img;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b, a] = pixelAt(img, i);
    lum[i] = luminance(r, g, b) * (a / 255);
  }
  const at = (x, y) => lum[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1))
        - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1))
        - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      data[y * w + x] = Math.hypot(gx, gy) / (4 * 255);
    }
  }
  return { width: w, height: h, data };
}

/**
 * Contorno EXTERNO: pinta pixels transparentes a até `thickness` de distância
 * (dilatação 8-direções da silhueta alpha) com `color` opaca. Não expande o
 * canvas — contorno encostado na borda é cortado (dê margem antes se quiser).
 * threshold = alpha mínimo para contar como silhueta.
 */
export function applyOutline(img, opts = {}) {
  assertImage(img, 'applyOutline');
  const thickness = Math.max(0, Math.floor(opts.thickness ?? 1));
  const threshold = opts.threshold ?? 128;
  const [cr, cg, cb] = parseColor(opts.color ?? '#101010', 'applyOutline');
  const out = cloneImage(img);
  if (thickness === 0) return out;
  const { width: w, height: h } = img;
  let mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = img.data[i * 4 + 3] >= threshold ? 1 : 0;
  for (let step = 0; step < thickness; step++) {
    const next = new Uint8Array(mask);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x]) continue;
        let near = false;
        for (let dy = -1; dy <= 1 && !near; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && nx < w && ny >= 0 && ny < h && mask[ny * w + nx]) { near = true; break; }
          }
        }
        if (near) next[y * w + x] = 1;
      }
    }
    mask = next;
  }
  for (let i = 0; i < w * h; i++) {
    if (mask[i] && img.data[i * 4 + 3] < threshold) out.data.set([cr, cg, cb, 255], i * 4);
  }
  return out;
}

// ------------------------------------------------------- componentes/artefatos
/**
 * Componentes conexos de uma máscara (array-like truthy, linha a linha).
 * @returns {{labels:Int32Array, count:number,
 *   components:Array<{id:number,size:number,bbox:{x,y,width,height}}>}}
 * labels: -1 = fundo, senão id do componente. connectivity 4 (padrão) ou 8.
 */
export function connectedComponents(mask, width, height, opts = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
      || !mask || mask.length !== width * height) {
    throw new Error(`connectedComponents: dimensões inválidas (${width}x${height}).`);
  }
  const connectivity = opts.connectivity ?? 4;
  if (connectivity !== 4 && connectivity !== 8) {
    throw new Error(`connectedComponents: connectivity inválida (${connectivity}).`);
  }
  const dirs = connectivity === 8
    ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const labels = new Int32Array(width * height).fill(-1);
  const components = [];
  for (let start = 0; start < width * height; start++) {
    if (!mask[start] || labels[start] !== -1) continue;
    const id = components.length;
    let size = 0, minX = width, minY = height, maxX = -1, maxY = -1;
    const stack = [start];
    labels[start] = id;
    while (stack.length) {
      const i = stack.pop();
      const x = i % width, y = Math.floor(i / width);
      size++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (const [dx, dy] of dirs) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const ni = ny * width + nx;
        if (mask[ni] && labels[ni] === -1) { labels[ni] = id; stack.push(ni); }
      }
    }
    components.push({
      id, size,
      bbox: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    });
  }
  return { labels, count: components.length, components };
}

/**
 * Remove artefatos da silhueta: componentes opacos com menos de
 * minComponentSize pixels e (se removeIsolated) pixels sem nenhum vizinho
 * opaco nas 8 direções. connectivity padrão 8 preserva traços diagonais.
 * Cuidado: depois de dithering, pontinhos isolados podem ser textura
 * intencional — por isso os presets usam minComponentSize pequeno.
 */
export function removeArtifacts(img, opts = {}) {
  assertImage(img, 'removeArtifacts');
  const minComponentSize = Math.max(1, Math.floor(opts.minComponentSize ?? 2));
  const removeIsolated = opts.removeIsolated ?? true;
  const alphaThreshold = opts.alphaThreshold ?? 128;
  const { width: w, height: h } = img;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = img.data[i * 4 + 3] >= alphaThreshold ? 1 : 0;
  const { labels, components } = connectedComponents(mask, w, h, {
    connectivity: opts.connectivity ?? 8,
  });
  const small = new Set(components.filter((c) => c.size < minComponentSize).map((c) => c.id));
  const out = cloneImage(img);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let remove = small.has(labels[i]);
      if (!remove && removeIsolated) {
        let hasNeighbor = false;
        for (let dy = -1; dy <= 1 && !hasNeighbor; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && nx < w && ny >= 0 && ny < h && mask[ny * w + nx]) {
              hasNeighbor = true; break;
            }
          }
        }
        remove = !hasNeighbor;
      }
      if (remove) out.data.set([0, 0, 0, 0], i * 4);
    }
  }
  return out;
}

// ---------------------------------------------------------------- ajustes
/**
 * Contraste/saturação (-100..100, via adjustRgb existente) + sombras
 * (-100..100): lift quadrático nos escuros — shadow>0 clareia sombras sem
 * mexer nos brilhos (peso (1-v/255)^2, até ±64 níveis no preto), shadow<0
 * aprofunda. Alpha intacto; pixel totalmente transparente não é tocado.
 */
export function adjustImage(img, opts = {}) {
  assertImage(img, 'adjustImage');
  const contrast = clamp(opts.contrast ?? 0, -100, 100);
  const saturation = clamp(opts.saturation ?? 0, -100, 100);
  const shadow = clamp(opts.shadow ?? 0, -100, 100);
  const out = cloneImage(img);
  if (!contrast && !saturation && !shadow) return out;
  const lift = (shadow / 100) * 64;
  for (let i = 0; i < img.width * img.height; i++) {
    const [r, g, b, a] = pixelAt(img, i);
    if (a === 0) continue;
    let rgb = adjustRgb([r, g, b], contrast, saturation);
    if (lift) rgb = rgb.map((v) => clamp(v + lift * (1 - v / 255) ** 2, 0, 255));
    out.data.set([rgb[0], rgb[1], rgb[2], a], i * 4);
  }
  return out;
}

// ---------------------------------------------------------------- alpha/fundo
/** Máscara binária Uint8Array (1 = alpha >= threshold; invert inverte). */
export function alphaMask(img, opts = {}) {
  assertImage(img, 'alphaMask');
  const threshold = opts.threshold ?? 128;
  const invert = opts.invert ?? false;
  const mask = new Uint8Array(img.width * img.height);
  for (let i = 0; i < mask.length; i++) {
    const on = img.data[i * 4 + 3] >= threshold;
    mask[i] = on !== invert ? 1 : 0;
  }
  return mask;
}

/**
 * Remove o fundo por flood a partir das bordas: a cor de referência é a cor
 * dominante das bordas; sementes são pixels de borda a até `tolerance`
 * (distância RGB euclidiana) dela; o flood avança para vizinhos parecidos
 * com o pixel atual (<= tolerance) sem derivar mais que tolerance*driftFactor
 * da cor da semente — acompanha fundo em gradiente suave sem vazar por
 * transições graduais para o assunto. Região interna da cor do fundo mas
 * cercada pelo assunto NÃO é removida (não é alcançável das bordas).
 * Pressupõe fundo razoavelmente uniforme nas bordas.
 */
export function removeBackgroundFlood(img, opts = {}) {
  assertImage(img, 'removeBackgroundFlood');
  const tolerance = Math.max(0, opts.tolerance ?? 32);
  const driftFactor = Math.max(1, opts.driftFactor ?? 4);
  const alphaThreshold = opts.alphaThreshold ?? 128;
  const { width: w, height: h } = img;
  const isBorder = (x, y) => x === 0 || y === 0 || x === w - 1 || y === h - 1;

  // Cor dominante das bordas (bucket 4 bits/canal, média do vencedor).
  const buckets = new Map();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isBorder(x, y)) continue;
      const [r, g, b, a] = pixelAt(img, y * w + x);
      if (a < alphaThreshold) continue;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      let bucket = buckets.get(key);
      if (!bucket) { bucket = { count: 0, r: 0, g: 0, b: 0 }; buckets.set(key, bucket); }
      bucket.count++; bucket.r += r; bucket.g += g; bucket.b += b;
    }
  }
  let reference = null, bestCount = 0;
  for (const bucket of buckets.values()) {
    if (bucket.count > bestCount) {
      bestCount = bucket.count;
      reference = [bucket.r / bucket.count, bucket.g / bucket.count, bucket.b / bucket.count];
    }
  }

  const visited = new Uint8Array(w * h);
  const queue = []; // [índice, corDaSemente|null]
  const seed = (i, seedColor) => { visited[i] = 1; queue.push([i, seedColor]); };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isBorder(x, y)) continue;
      const i = y * w + x;
      const [r, g, b, a] = pixelAt(img, i);
      if (a < alphaThreshold) seed(i, reference);
      else if (reference && colorDist([r, g, b], reference) <= tolerance) seed(i, [r, g, b]);
    }
  }
  const maxDrift = tolerance * driftFactor;
  while (queue.length) {
    const [i, seedColor] = queue.pop();
    const x = i % w, y = Math.floor(i / w);
    const [cr, cg, cb, ca] = pixelAt(img, i);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const ni = ny * w + nx;
      if (visited[ni]) continue;
      const [r, g, b, a] = pixelAt(img, ni);
      if (a < alphaThreshold) { seed(ni, seedColor); continue; }
      if (!seedColor) continue;
      const localOk = ca < alphaThreshold || colorDist([r, g, b], [cr, cg, cb]) <= tolerance;
      if (localOk && colorDist([r, g, b], seedColor) <= maxDrift) seed(ni, seedColor);
    }
  }
  const out = cloneImage(img);
  for (let i = 0; i < w * h; i++) {
    if (visited[i]) out.data.set([0, 0, 0, 0], i * 4);
  }
  return out;
}

// ---------------------------------------------------------------- cor
/**
 * Troca pixels a até `tolerance` (distância RGB) de `from` por `to`,
 * preservando o alpha. from=null casa pixels transparentes; to=null apaga
 * (vira transparente). Pixels transparentes não casam com cor (RGB lixo).
 */
export function replaceColor(img, from, to, tolerance = 0) {
  assertImage(img, 'replaceColor');
  const fromRgb = parseColor(from, 'replaceColor');
  const toRgb = parseColor(to, 'replaceColor');
  const out = cloneImage(img);
  for (let i = 0; i < img.width * img.height; i++) {
    const [r, g, b, a] = pixelAt(img, i);
    const matches = fromRgb === null
      ? a === 0
      : a > 0 && colorDist([r, g, b], fromRgb) <= Math.max(0, tolerance);
    if (!matches) continue;
    if (toRgb === null) out.data.set([0, 0, 0, 0], i * 4);
    else out.data.set([toRgb[0], toRgb[1], toRgb[2], a === 0 ? 255 : a], i * 4);
  }
  return out;
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
function hslToRgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(h / 60) % 6;
  const rgb = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][sector];
  return rgb.map((v) => Math.round((v + m) * 255));
}
const hueDelta = (from, to) => ((to - from + 540) % 360) - 180;

/**
 * Rampa sombra→luz de `steps` cores a partir de uma cor base (hex ou [r,g,b]).
 * Em HSL: luminosidade sobe/desce sem estourar (base no meio exato quando
 * steps é ímpar), sombra desloca o matiz até 20° em direção ao azul e satura
 * um pouco; luz desloca até 15° em direção ao amarelo e dessatura — o
 * hue-shifting clássico de pixel art, em vez de só clarear/escurecer.
 * Retorna hex[] do mais escuro ao mais claro.
 */
export function colorRamp(color, steps = 5) {
  const base = parseColor(color, 'colorRamp');
  if (!base) throw new Error('colorRamp: cor base obrigatória.');
  if (!Number.isInteger(steps) || steps < 1) {
    throw new Error(`colorRamp: steps inválido (${steps}).`);
  }
  if (steps === 1) return [rgbToHex(...base)];
  const [h, s, l] = rgbToHsl(base);
  const ramp = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / (steps - 1)) * 2 - 1; // -1 sombra .. +1 luz
    if (t === 0) { ramp.push(rgbToHex(...base)); continue; }
    const lightness = t < 0 ? l * (1 + t * 0.75) : l + (1 - l) * t * 0.75;
    const hueTarget = t < 0 ? 240 : 60;
    const hueShift = clamp(hueDelta(h, hueTarget), t < 0 ? -20 : -15, t < 0 ? 20 : 15) * Math.abs(t);
    const saturation = clamp01(s * (t < 0 ? 1 + 0.15 * Math.abs(t) : 1 - 0.15 * t));
    ramp.push(rgbToHex(...hslToRgb([(h + hueShift + 360) % 360, saturation, clamp01(lightness)])));
  }
  return ramp;
}

// ---------------------------------------------------------------- pipeline
export const DEFAULT_PROCESSING_CONFIG = {
  width: null, height: null, // alvo; um só => outro preserva proporção
  resize: true, resizeMethod: 'auto', // auto: área ao reduzir, nearest ao ampliar
  grid: false, gridMode: 'majority', // false | 'auto' | célula (número)
  removeBackground: false, bgTolerance: 32,
  alphaThreshold: 128, binarizeAlpha: true,
  adjust: true, contrast: 0, saturation: 0, shadow: 0,
  quantize: true, colors: 16, palette: null, // palette fixa = trava de paleta
  dither: 'floyd', ditherIntensity: 1, // 'none'|'floyd'|'bayer'|'atkinson'
  artifacts: false, minComponentSize: 2, removeIsolated: true,
  outline: false, outlineColor: '#101010', outlineThickness: 1,
};

// Presets são configs completos do processImage (com id/name/description
// extras, ignorados pelo pipeline) — dá para passar direto ou via
// processImage(img, { preset: '16-bit', colors: 24 }) com overrides.
export const PROCESSING_PRESETS = {
  '8-bit': {
    id: '8-bit', name: '8-bit', description: 'Sprite pequeno, poucas cores, Bayer e contorno.',
    width: 32, colors: 16, dither: 'bayer', ditherIntensity: 0.7,
    contrast: 8, saturation: 12, shadow: 0,
    artifacts: true, minComponentSize: 2, removeIsolated: true,
    outline: true, outlineColor: '#101010', outlineThickness: 1,
  },
  '16-bit': {
    id: '16-bit', name: '16-bit', description: 'RPG 16-bit: 64px, 32 cores, Bayer suave, contorno.',
    width: 64, colors: 32, dither: 'bayer', ditherIntensity: 0.4,
    contrast: 4, saturation: 8, shadow: 4,
    artifacts: true, minComponentSize: 2, removeIsolated: true,
    outline: true, outlineColor: '#1a1c2c', outlineThickness: 1,
  },
  '32-bit': {
    id: '32-bit', name: '32-bit', description: 'Detalhado: 96px, 64 cores, Floyd, sem contorno.',
    width: 96, colors: 64, dither: 'floyd', ditherIntensity: 0.7,
    contrast: 2, saturation: 4, shadow: 6,
    artifacts: true, minComponentSize: 2, removeIsolated: false,
    outline: false,
  },
  HD: {
    id: 'HD', name: 'HD', description: 'Alta resolução: 192px, 128 cores, Floyd leve, sem limpeza.',
    width: 192, colors: 128, dither: 'floyd', ditherIntensity: 0.45,
    contrast: 0, saturation: 0, shadow: 10,
    artifacts: false, outline: false,
  },
};

function resolveConfig(config) {
  let cfg = config ?? {};
  if (typeof cfg === 'string') cfg = { preset: cfg };
  const { preset, id, name, description, ...overrides } = cfg;
  let presetConfig = {};
  if (preset !== undefined) {
    const found = PROCESSING_PRESETS[preset];
    if (!found) throw new Error(`processImage: preset desconhecido "${preset}".`);
    const { id: _i, name: _n, description: _d, ...rest } = found;
    presetConfig = rest;
  }
  return { ...DEFAULT_PROCESSING_CONFIG, ...presetConfig, ...overrides };
}

/**
 * Pipeline configurável, etapas ligáveis/desligáveis nesta ordem:
 * análise → grade/resize → fundo/alpha → ajustes → quantização/paleta →
 * dithering → artefatos → contorno.
 * ditherIntensity 0..1 mistura (em RGB) o resultado com dither e o
 * quantizado puro: 1 = dither cheio (só cores da paleta), 0 = sem dither;
 * valores intermediários geram cores fora da paleta de propósito (mistura).
 * Não muta a entrada. Retorna { image, palette, stats } com
 * stats = { before, after, grid, stagesApplied, config }.
 */
export function processImage(img, config = {}) {
  assertImage(img, 'processImage');
  const cfg = resolveConfig(config);
  if (!DITHER_METHODS.includes(cfg.dither)) {
    throw new Error(`processImage: dither inválido "${cfg.dither}" (${DITHER_METHODS.join('|')}).`);
  }
  cfg.colors = clamp(Math.floor(cfg.colors) || 16, 2, 256);
  cfg.ditherIntensity = clamp01(cfg.ditherIntensity ?? 1);
  const stagesApplied = [];
  const before = analyzeImage(img, { alphaThreshold: cfg.alphaThreshold });
  let image = cloneImage(img);
  let grid = null;

  // Grade (recupera pixel art ampliada) antes do resize explícito.
  if (cfg.grid) {
    grid = cfg.grid === 'auto' ? estimateGrid(image) : { cell: cfg.grid, confidence: 1, score: null };
    const cell = grid.cell;
    if (cell > 1) {
      image = applyGrid(image, cell, { mode: cfg.gridMode });
      stagesApplied.push('grid');
    }
  }
  if (cfg.resize && (cfg.width || cfg.height)) {
    const targetW = cfg.width ?? Math.max(1, Math.round((image.width * cfg.height) / image.height));
    const targetH = cfg.height ?? Math.max(1, Math.round((image.height * cfg.width) / image.width));
    if (targetW !== image.width || targetH !== image.height) {
      const shrinking = targetW < image.width || targetH < image.height;
      const method = cfg.resizeMethod === 'auto' ? (shrinking ? 'area' : 'nearest') : cfg.resizeMethod;
      if (method !== 'area' && method !== 'nearest') {
        throw new Error(`processImage: resizeMethod inválido "${cfg.resizeMethod}".`);
      }
      image = method === 'area'
        ? resizeArea(image, targetW, targetH)
        : resizeNearest(image, targetW, targetH);
      stagesApplied.push('resize');
    }
  }

  if (cfg.removeBackground) {
    image = removeBackgroundFlood(image, {
      tolerance: cfg.bgTolerance, alphaThreshold: cfg.alphaThreshold,
    });
    stagesApplied.push('removeBackground');
  }
  if (cfg.binarizeAlpha) {
    const out = cloneImage(image);
    for (let i = 0; i < image.width * image.height; i++) {
      if (image.data[i * 4 + 3] < cfg.alphaThreshold) out.data.set([0, 0, 0, 0], i * 4);
      else out.data[i * 4 + 3] = 255;
    }
    image = out;
    stagesApplied.push('alpha');
  }

  if (cfg.adjust && (cfg.contrast || cfg.saturation || cfg.shadow)) {
    image = adjustImage(image, cfg);
    stagesApplied.push('adjust');
  }

  // Quantização/paleta + dithering (applyDither já mapeia p/ paleta).
  let palette = cfg.palette?.length
    ? cfg.palette.map(normalizeHex).filter(Boolean)
    : extractPalette(image, cfg.colors, { alphaThreshold: cfg.alphaThreshold });
  const quantizeActive = cfg.quantize || cfg.palette?.length || cfg.dither !== 'none';
  if (quantizeActive && palette.length) {
    const rgbPixels = [];
    for (let i = 0; i < image.width * image.height; i++) {
      const [r, g, b, a] = pixelAt(image, i);
      rgbPixels.push(a >= cfg.alphaThreshold ? [r, g, b] : null);
    }
    const plain = applyDither(rgbPixels, image.width, image.height, palette, 'none');
    let chosen = plain;
    if (cfg.dither !== 'none' && cfg.ditherIntensity > 0) {
      const dithered = applyDither(rgbPixels, image.width, image.height, palette, cfg.dither);
      if (cfg.ditherIntensity >= 1) {
        chosen = dithered;
      } else {
        // Mistura dither × quantizado puro (cores intermediárias fora da paleta).
        const t = cfg.ditherIntensity;
        chosen = plain.map((hex, i) => {
          if (!hex) return null;
          const p = hexToRgb(hex), d = hexToRgb(dithered[i]);
          return rgbToHex(
            p[0] + (d[0] - p[0]) * t,
            p[1] + (d[1] - p[1]) * t,
            p[2] + (d[2] - p[2]) * t,
          );
        });
      }
    }
    const out = createImage(image.width, image.height);
    chosen.forEach((hex, i) => {
      if (hex) out.data.set([...hexToRgb(hex), 255], i * 4);
    });
    image = out;
    stagesApplied.push('quantize');
    if (cfg.dither !== 'none' && cfg.ditherIntensity > 0) stagesApplied.push('dither');
  }

  if (cfg.artifacts) {
    image = removeArtifacts(image, {
      minComponentSize: cfg.minComponentSize,
      removeIsolated: cfg.removeIsolated,
      alphaThreshold: cfg.alphaThreshold,
    });
    stagesApplied.push('artifacts');
  }
  if (cfg.outline) {
    image = applyOutline(image, {
      thickness: cfg.outlineThickness,
      color: cfg.outlineColor,
      threshold: cfg.alphaThreshold,
    });
    stagesApplied.push('outline');
    // A cor do contorno entra na paleta retornada se realmente apareceu.
    const outlineHex = normalizeHex(cfg.outlineColor);
    if (outlineHex && !palette.includes(outlineHex)) {
      const [r, g, b] = hexToRgb(outlineHex);
      for (let i = 0; i < image.width * image.height; i++) {
        const [pr, pg, pb, pa] = pixelAt(image, i);
        if (pa >= cfg.alphaThreshold && pr === r && pg === g && pb === b) {
          palette = [...palette, outlineHex];
          break;
        }
      }
    }
  }

  return {
    image,
    palette,
    stats: {
      before,
      after: analyzeImage(image, { alphaThreshold: cfg.alphaThreshold }),
      grid,
      stagesApplied,
      config: cfg,
    },
  };
}
