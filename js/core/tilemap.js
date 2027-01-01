// Tilemap: fatiar tileset, pintar mapa em camadas, colisão e JSON.
// Puro (sem DOM), zero dependências — testável em Node.
//
// Modelo:
// - Tileset fatiado: sliceTileset devolve tiles com id sequencial
//   (0..n-1, linha a linha) e o retângulo {x,y,w,h} de cada um na imagem.
// - Mapa: { name, cols, rows, tileWidth, tileHeight, layers, collision,
//   tileset } onde cada camada é { id, name, visible, opacity, tiles }
//   e tiles é Array(cols*rows) de tileId (inteiro >= 0) ou null (vazio),
//   índice = y*cols + x. Camada 0 é o fundo; desenho na ordem da lista.
// - Colisão é por tileId: collision = { [tileId]: true } (só sólidos
//   ficam no objeto). collisionAt olha TODAS as camadas (visibilidade é
//   coisa de desenho, não de gameplay), salvo opts.visibleOnly.
// - As funções de edição MUTAM o mapa (como project.js muta o projeto)
//   e devolvem sucesso/contagem para a UI decidir o que redesenhar.

export const TILEMAP_VERSION = 1;
export const TILEMAP_APP = 'pixelforge-tilemap';

const MAX_DIM = 1024; // cols/rows e tamanho de tile
const MAX_CELLS = 1024 * 1024;

let counter = 0;
function uid(prefix) {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function intIn(value, min, max, label) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`tilemap: ${label} inválido (${value}); esperado inteiro entre ${min} e ${max}.`);
  }
  return n;
}
function clamp01(v, fallback = 1) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}
function checkTileId(tileId) {
  if (tileId === null || tileId === undefined) return null;
  const n = Number(tileId);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`tilemap: tileId inválido (${tileId}); esperado inteiro >= 0 ou null.`);
  }
  return n;
}
function sanitizeTileId(value) {
  // Number(null) === 0: vazio precisa continuar vazio, não virar tile 0.
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

// ---------- Fatiar tileset ----------

/**
 * Fatia uma imagem de tileset em grade.
 * margin = borda externa (px) ao redor da grade; spacing = vão entre tiles.
 * Tiles que não cabem inteiros na imagem são descartados (sem tile parcial).
 * @returns {{width,height,tileWidth,tileHeight,margin,spacing,cols,rows,
 *            tiles:Array<{id,col,row,x,y,w,h}>}}
 */
export function sliceTileset(opts = {}) {
  const width = intIn(opts.width, 1, 16384, 'width do tileset');
  const height = intIn(opts.height, 1, 16384, 'height do tileset');
  const tileWidth = intIn(opts.tileWidth, 1, MAX_DIM, 'tileWidth');
  const tileHeight = intIn(opts.tileHeight, 1, MAX_DIM, 'tileHeight');
  const margin = intIn(opts.margin ?? 0, 0, MAX_DIM, 'margin');
  const spacing = intIn(opts.spacing ?? 0, 0, MAX_DIM, 'spacing');
  const cols = Math.floor((width - margin * 2 + spacing) / (tileWidth + spacing));
  const rows = Math.floor((height - margin * 2 + spacing) / (tileHeight + spacing));
  if (cols < 1 || rows < 1) {
    throw new Error(
      `tilemap: tile ${tileWidth}x${tileHeight} (margin ${margin}) não cabe em ${width}x${height}.`);
  }
  const tiles = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      tiles.push({
        id: row * cols + col,
        col, row,
        x: margin + col * (tileWidth + spacing),
        y: margin + row * (tileHeight + spacing),
        w: tileWidth, h: tileHeight,
      });
    }
  }
  return { width, height, tileWidth, tileHeight, margin, spacing, cols, rows, tiles };
}

// ---------- Criar mapa ----------

function makeMapLayer(name, cols, rows, tiles) {
  const arr = new Array(cols * rows).fill(null);
  if (Array.isArray(tiles)) {
    for (let i = 0; i < Math.min(tiles.length, arr.length); i++) arr[i] = sanitizeTileId(tiles[i]);
  }
  return { id: uid('tmlayer'), name: name || 'Camada', visible: true, opacity: 1, tiles: arr };
}

/**
 * Cria um mapa vazio. layers aceita: número (quantas camadas), array de
 * nomes, ou array de {name, visible, opacity, tiles}. Sem layers: 1 camada.
 * collision aceita objeto {tileId: bool} ou array de tileIds sólidos.
 */
export function createTilemap(opts = {}) {
  const cols = intIn(opts.cols ?? 16, 1, MAX_DIM, 'cols');
  const rows = intIn(opts.rows ?? 12, 1, MAX_DIM, 'rows');
  if (cols * rows > MAX_CELLS) throw new Error(`tilemap: mapa grande demais (${cols}x${rows}).`);
  const tileWidth = intIn(opts.tileWidth ?? 32, 1, MAX_DIM, 'tileWidth');
  const tileHeight = intIn(opts.tileHeight ?? tileWidth, 1, MAX_DIM, 'tileHeight');

  let layerSpecs = opts.layers;
  if (typeof layerSpecs === 'number') {
    layerSpecs = Array.from({ length: intIn(layerSpecs, 1, 64, 'layers') }, () => ({}));
  }
  if (!Array.isArray(layerSpecs) || !layerSpecs.length) layerSpecs = [{}];
  if (layerSpecs.length > 64) throw new Error('tilemap: no máximo 64 camadas.');
  const layers = layerSpecs.map((spec, i) => {
    const s = typeof spec === 'string' ? { name: spec } : (spec || {});
    const layer = makeMapLayer(s.name || `Camada ${i + 1}`, cols, rows, s.tiles);
    if (s.id) layer.id = String(s.id);
    layer.visible = s.visible !== false;
    layer.opacity = clamp01(s.opacity ?? 1);
    return layer;
  });

  return {
    name: String(opts.name || 'Mapa'),
    cols, rows, tileWidth, tileHeight,
    layers,
    collision: normalizeCollision(opts.collision),
    tileset: opts.tileset ? sanitizeTilesetMeta(opts.tileset) : null,
  };
}

function normalizeCollision(collision) {
  const out = {};
  if (Array.isArray(collision)) {
    for (const id of collision) {
      const n = sanitizeTileId(id);
      if (n !== null) out[n] = true;
    }
  } else if (collision && typeof collision === 'object') {
    for (const [key, value] of Object.entries(collision)) {
      const n = sanitizeTileId(key);
      if (n !== null && value) out[n] = true;
    }
  }
  return out;
}

function sanitizeTilesetMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const num = (v, fallback) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const out = {
    image: String(meta.image || 'tileset.png'),
    width: num(meta.width, 0),
    height: num(meta.height, 0),
    tileWidth: num(meta.tileWidth, 0),
    tileHeight: num(meta.tileHeight, 0),
    margin: num(meta.margin, 0),
    spacing: num(meta.spacing, 0),
    cols: num(meta.cols, 0),
    rows: num(meta.rows, 0),
  };
  if (Array.isArray(meta.tiles)) {
    out.tiles = meta.tiles
      .filter((t) => t && typeof t === 'object')
      .map((t, i) => ({
        id: sanitizeTileId(t.id) ?? i,
        col: num(t.col, 0), row: num(t.row, 0),
        x: num(t.x, 0), y: num(t.y, 0),
        w: num(t.w, out.tileWidth), h: num(t.h, out.tileHeight),
      }));
  }
  return out;
}

// ---------- Acesso às células ----------

// layer aceita índice (número) ou id (string). Inválido -> erro claro.
export function layerIndex(map, layer) {
  if (typeof layer === 'number') {
    if (!Number.isInteger(layer) || layer < 0 || layer >= map.layers.length) {
      throw new Error(`tilemap: camada ${layer} não existe (mapa tem ${map.layers.length}).`);
    }
    return layer;
  }
  const i = map.layers.findIndex((l) => l.id === layer);
  if (i < 0) throw new Error(`tilemap: camada "${layer}" não existe.`);
  return i;
}
const inBounds = (map, x, y) => x >= 0 && y >= 0 && x < map.cols && y < map.rows;

/** Tile na célula, ou null (vazio ou fora do mapa). */
export function getTile(map, layer, x, y) {
  const li = layerIndex(map, layer);
  x = Math.trunc(Number(x)); y = Math.trunc(Number(y));
  if (!inBounds(map, x, y)) return null;
  return map.layers[li].tiles[y * map.cols + x] ?? null;
}

/** Pinta (tileId) ou apaga (null). Fora do mapa: false, sem erro. */
export function setTile(map, layer, x, y, tileId) {
  const li = layerIndex(map, layer);
  const id = checkTileId(tileId);
  x = Math.trunc(Number(x)); y = Math.trunc(Number(y));
  if (!inBounds(map, x, y)) return false;
  map.layers[li].tiles[y * map.cols + x] = id;
  return true;
}

/** Preenche um retângulo (recortado nas bordas). Devolve células tocadas. */
export function fillRect(map, layer, x, y, w, h, tileId) {
  const li = layerIndex(map, layer);
  const id = checkTileId(tileId);
  x = Math.trunc(Number(x)); y = Math.trunc(Number(y));
  w = Math.trunc(Number(w)); h = Math.trunc(Number(h));
  if (!(w > 0) || !(h > 0)) return 0;
  const tiles = map.layers[li].tiles;
  let count = 0;
  for (let yy = Math.max(0, y); yy < Math.min(map.rows, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(map.cols, x + w); xx++) {
      tiles[yy * map.cols + xx] = id;
      count += 1;
    }
  }
  return count;
}

/** Balde: troca a região conectada (4 direções) do tile em (x,y). */
export function floodFillTiles(map, layer, x, y, tileId) {
  const li = layerIndex(map, layer);
  const id = checkTileId(tileId);
  x = Math.trunc(Number(x)); y = Math.trunc(Number(y));
  if (!inBounds(map, x, y)) return 0;
  const tiles = map.layers[li].tiles;
  const target = tiles[y * map.cols + x] ?? null;
  if (target === id) return 0;
  let count = 0;
  const stack = [[x, y]];
  while (stack.length) {
    const [cx, cy] = stack.pop();
    if (!inBounds(map, cx, cy)) continue;
    const i = cy * map.cols + cx;
    if ((tiles[i] ?? null) !== target) continue;
    tiles[i] = id;
    count += 1;
    stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
  }
  return count;
}

// ---------- Camadas do mapa ----------

export function addMapLayer(map, name) {
  if (map.layers.length >= 64) throw new Error('tilemap: no máximo 64 camadas.');
  const layer = makeMapLayer(name || `Camada ${map.layers.length + 1}`, map.cols, map.rows);
  map.layers.push(layer);
  return layer;
}
/** Remove camada (índice ou id). A última camada não sai: devolve false. */
export function removeMapLayer(map, layer) {
  const li = layerIndex(map, layer);
  if (map.layers.length <= 1) return false;
  map.layers.splice(li, 1);
  return true;
}
/** Move camada dir posições (+1 = para cima na pilha). */
export function moveMapLayer(map, layer, dir) {
  const li = layerIndex(map, layer);
  const j = li + Math.trunc(Number(dir) || 0);
  if (j === li || j < 0 || j >= map.layers.length) return false;
  [map.layers[li], map.layers[j]] = [map.layers[j], map.layers[li]];
  return true;
}
export function renameMapLayer(map, layer, name) {
  const clean = String(name ?? '').trim();
  if (!clean) return false;
  map.layers[layerIndex(map, layer)].name = clean;
  return true;
}
export function setMapLayerVisible(map, layer, visible) {
  map.layers[layerIndex(map, layer)].visible = Boolean(visible);
  return true;
}

// ---------- Redimensionar preservando ----------

/** Muda cols/rows mantendo o canto superior esquerdo (cresce vazio, encolhe recorta). */
export function resizeMap(map, cols, rows) {
  cols = intIn(cols, 1, MAX_DIM, 'cols');
  rows = intIn(rows, 1, MAX_DIM, 'rows');
  if (cols * rows > MAX_CELLS) throw new Error(`tilemap: mapa grande demais (${cols}x${rows}).`);
  for (const layer of map.layers) {
    const next = new Array(cols * rows).fill(null);
    for (let y = 0; y < Math.min(rows, map.rows); y++) {
      for (let x = 0; x < Math.min(cols, map.cols); x++) {
        next[y * cols + x] = layer.tiles[y * map.cols + x] ?? null;
      }
    }
    layer.tiles = next;
  }
  map.cols = cols;
  map.rows = rows;
  return map;
}

// ---------- Colisão ----------

export function setTileCollision(map, tileId, solid) {
  const id = checkTileId(tileId);
  if (id === null) throw new Error('tilemap: colisão precisa de um tileId (não null).');
  if (!map.collision || typeof map.collision !== 'object') map.collision = {};
  if (solid) map.collision[id] = true;
  else delete map.collision[id];
  return Boolean(solid);
}
export function isTileSolid(map, tileId) {
  const id = sanitizeTileId(tileId);
  return id !== null && Boolean(map.collision && map.collision[id]);
}
/** Alguma camada tem tile sólido em (x,y)? Fora do mapa: false. */
export function collisionAt(map, x, y, opts = {}) {
  x = Math.trunc(Number(x)); y = Math.trunc(Number(y));
  if (!inBounds(map, x, y)) return false;
  const i = y * map.cols + x;
  return map.layers.some((layer) => {
    if (opts.visibleOnly && !layer.visible) return false;
    return isTileSolid(map, layer.tiles[i]);
  });
}
/**
 * Retângulos de colisão exportáveis: fusão gulosa 2D — a partir de cada
 * célula sólida ainda livre, expande o maior retângulo possível
 * (largura, depois altura) e marca as células como usadas. Um bloco
 * sólido 10×8 vira UM retângulo, não 8 faixas. União de todas as
 * camadas. Cada retângulo traz células {x,y,w,h} e pixels {px,py,pw,ph}.
 */
export function collisionRects(map, opts = {}) {
  const solid = [];
  for (let y = 0; y < map.rows; y++) {
    solid.push(Array.from({ length: map.cols }, (_, x) => collisionAt(map, x, y, opts)));
  }
  const used = solid.map((row) => row.map(() => false));
  const rects = [];
  for (let y = 0; y < map.rows; y++) {
    for (let x = 0; x < map.cols; x++) {
      if (!solid[y][x] || used[y][x]) continue;
      let w = 0;
      while (x + w < map.cols && solid[y][x + w] && !used[y][x + w]) w++;
      let h = 1;
      outer: while (y + h < map.rows) {
        for (let dx = 0; dx < w; dx++) {
          if (!solid[y + h][x + dx] || used[y + h][x + dx]) break outer;
        }
        h++;
      }
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) used[y + dy][x + dx] = true;
      rects.push({
        x, y, w, h,
        px: x * map.tileWidth, py: y * map.tileHeight,
        pw: w * map.tileWidth, ph: h * map.tileHeight,
      });
    }
  }
  return rects;
}

// ---------- Serialização / migração ----------

function mapToObject(map, tilesetMeta) {
  return {
    app: TILEMAP_APP,
    version: TILEMAP_VERSION,
    name: map.name,
    cols: map.cols,
    rows: map.rows,
    tileWidth: map.tileWidth,
    tileHeight: map.tileHeight,
    tileset: sanitizeTilesetMeta(tilesetMeta ?? map.tileset),
    layers: map.layers.map((l) => ({
      id: l.id, name: l.name, visible: l.visible, opacity: l.opacity,
      tiles: [...l.tiles],
    })),
    collision: normalizeCollision(map.collision),
    collisionRects: collisionRects(map),
  };
}

/** Serializa o mapa (string JSON, com version). */
export function serializeTilemap(map) {
  return JSON.stringify(mapToObject(map));
}

/**
 * Exporta o mapa + metadados do tileset como string JSON válida.
 * tilesetMeta: {image,width,height,tileWidth,tileHeight,margin,spacing,
 * cols,rows,tiles?} — ex.: {...sliceTileset(...), image:'tileset.png'}.
 * Inclui collisionRects já calculados para a engine consumir direto.
 */
export function exportTilemapJSON(map, tilesetMeta) {
  return JSON.stringify(mapToObject(map, tilesetMeta), null, 2);
}

/** Importa o JSON de exportTilemapJSON/serializeTilemap (string ou objeto). */
export function importTilemapJSON(text) {
  return deserializeTilemap(text);
}

/**
 * Lê um mapa serializado, migrando formatos legados:
 * - undefined/null/'' -> mapa padrão vazio (projeto sem tilemap ainda);
 * - sem version, com {cols,rows,layers:[{name,tiles}]} (tiles flat);
 * - legado {width,height,tileWidth?,data:[...]} de camada única
 *   (width/height em células, estilo Tiled) ou layers como arrays
 *   (flat ou linhas de arrays);
 * - collision como array de ids sólidos.
 * Versão futura (> TILEMAP_VERSION) e lixo não-objeto: erro claro.
 */
export function deserializeTilemap(text) {
  if (text === undefined || text === null || text === '') return createTilemap();
  let data = text;
  if (typeof text === 'string') {
    try { data = JSON.parse(text); } catch { throw new Error('tilemap: JSON inválido.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('tilemap: arquivo não é um mapa do PixelForge.');
  }
  if (data.app !== undefined && data.app !== TILEMAP_APP) {
    throw new Error('tilemap: arquivo não é um mapa do PixelForge.');
  }
  const version = data.version === undefined ? 0 : Number(data.version);
  if (!Number.isFinite(version) || version > TILEMAP_VERSION) {
    throw new Error(`tilemap: versão ${data.version} não suportada (máx. ${TILEMAP_VERSION}).`);
  }
  // Formato atual (com app/version): validação ESTRITA — arquivo
  // corrompido/truncado é rejeitado com erro claro em vez de abrir
  // mapa silenciosamente diferente do salvo. Legado sem version
  // continua leniente (migração abaixo).
  if (data.app === TILEMAP_APP || version >= 1) validateCurrentTilemap(data);

  // Legado usa width/height em células; formato atual usa cols/rows.
  const cols = intIn(data.cols ?? data.width ?? 16, 1, MAX_DIM, 'cols');
  const rows = intIn(data.rows ?? data.height ?? 12, 1, MAX_DIM, 'rows');
  const tileWidth = intIn(data.tileWidth ?? data.tileSize ?? data.tileset?.tileWidth ?? 32, 1, MAX_DIM, 'tileWidth');
  const tileHeight = intIn(data.tileHeight ?? data.tileSize ?? data.tileset?.tileHeight ?? tileWidth, 1, MAX_DIM, 'tileHeight');

  let rawLayers = data.layers;
  if (!Array.isArray(rawLayers) || !rawLayers.length) {
    rawLayers = Array.isArray(data.data) ? [{ name: 'Camada 1', tiles: data.data }] : [{}];
  }
  const layers = rawLayers.slice(0, 64).map((raw, i) => {
    // Legado: camada é o próprio array de tiles (flat ou linhas).
    const spec = Array.isArray(raw) ? { tiles: flattenTiles(raw) } : (raw || {});
    const layer = makeMapLayer(
      String(spec.name || `Camada ${i + 1}`), cols, rows, flattenTiles(spec.tiles ?? spec.data));
    if (spec.id) layer.id = String(spec.id);
    layer.visible = spec.visible !== false;
    layer.opacity = clamp01(spec.opacity ?? 1);
    return layer;
  });

  const map = createTilemap({ name: data.name, cols, rows, tileWidth, tileHeight, layers: [{}] });
  map.layers = layers;
  map.collision = normalizeCollision(data.collision);
  map.tileset = sanitizeTilesetMeta(data.tileset);
  return map;
}

function validateCurrentTilemap(data) {
  const bad = (msg) => { throw new Error(`tilemap: arquivo corrompido — ${msg}.`); };
  for (const f of ['cols', 'rows', 'tileWidth', 'tileHeight']) {
    if (!Number.isInteger(data[f]) || data[f] < 1 || data[f] > MAX_DIM) bad(`${f} inválido (${data[f]})`);
  }
  if (data.cols * data.rows > MAX_CELLS) bad(`mapa grande demais (${data.cols}x${data.rows})`);
  if (!Array.isArray(data.layers) || !data.layers.length || data.layers.length > 64) {
    bad('layers ausente ou inválido');
  }
  const expected = data.cols * data.rows;
  data.layers.forEach((layer, li) => {
    if (!layer || typeof layer !== 'object' || Array.isArray(layer)) bad(`camada ${li} inválida`);
    if (!Array.isArray(layer.tiles) || layer.tiles.length !== expected) {
      bad(`camada ${li} tem ${Array.isArray(layer.tiles) ? layer.tiles.length : 'nenhum'} tiles, esperado ${expected} (${data.cols}x${data.rows})`);
    }
    layer.tiles.forEach((tile, ti) => {
      if (tile !== null && (!Number.isInteger(tile) || tile < 0)) {
        bad(`tile inválido na camada ${li}, célula ${ti} (${JSON.stringify(tile)})`);
      }
    });
    if (layer.opacity !== undefined
      && (!Number.isFinite(Number(layer.opacity)) || layer.opacity < 0 || layer.opacity > 1)) {
      bad(`opacity inválida na camada ${li}`);
    }
  });
  if (data.collision !== undefined) {
    if (!data.collision || typeof data.collision !== 'object' || Array.isArray(data.collision)) {
      bad('collision inválido');
    }
    for (const [id, v] of Object.entries(data.collision)) {
      if (!/^\d+$/.test(id) || v !== true) bad(`collision inválido (${id}: ${JSON.stringify(v)})`);
    }
  }
}

function flattenTiles(tiles) {
  if (!Array.isArray(tiles)) return [];
  if (tiles.length && Array.isArray(tiles[0])) return tiles.flat();
  return tiles;
}
