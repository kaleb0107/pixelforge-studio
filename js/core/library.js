// Biblioteca local de assets + presets profissionais. Puro/testável em
// Node: sem DOM, sem dependências. Persistência é via adapter injetável
// (localStorage no navegador, memória em teste) — nada sai do aparelho.
//
// Modelo: { version: 1, assets: [{ id, kind, name, createdAt, data }] }
//   kind 'sprite'    data { width, height, pixels: (hex|null)[], palette? }
//   kind 'palette'   data { colors: hex[] }
//   kind 'character' data referência (consistency.js): { description,
//                    palette, notes, seedBase, imageDataUrl?, buffer?,
//                    width?, height?, variations?, history? }
//   kind 'preset'    data { config, export, description? } — config é
//                    config real do processImage (processing.js);
//                    export { format:'png'|'gif', scale, suffix, fps? }
import { normalizeHex } from './color.js';
import { DITHER_METHODS } from './dither.js';

export const LIBRARY_VERSION = 1;
export const ASSET_KINDS = ['sprite', 'palette', 'character', 'preset'];
export const LIBRARY_STORAGE_KEY = 'pf:library';
// Teto honesto: localStorage costuma parar em ~5MB por origem. Estourar
// gera erro claro ANTES de gravar (a biblioteca em memória não muda).
export const DEFAULT_LIBRARY_MAX_BYTES = 5 * 1024 * 1024;

const KIND_ALIASES = {
  sprite: 'sprite', paleta: 'palette', palette: 'palette',
  character: 'character', personagem: 'character',
  reference: 'character', referencia: 'character', 'referência': 'character',
  preset: 'preset',
};

let idCounter = 0;
function defaultId(kind) {
  idCounter += 1;
  return `${kind}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}
const clone = (value) => JSON.parse(JSON.stringify(value));
const byteLength = (text) => (typeof TextEncoder !== 'undefined'
  ? new TextEncoder().encode(text).length
  : unescape(encodeURIComponent(text)).length);
const formatMB = (bytes) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
const normalizeText = (s) => String(s ?? '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function cleanName(name, what = 'asset') {
  const clean = String(name ?? '').trim().slice(0, 120);
  if (!clean) throw new Error(`Biblioteca: ${what} precisa de um nome.`);
  return clean;
}
function cleanColors(colors, what = 'paleta') {
  const list = (Array.isArray(colors) ? colors : []).map(normalizeHex).filter(Boolean);
  const unique = [...new Set(list)];
  if (!unique.length) throw new Error(`Biblioteca: ${what} sem nenhuma cor válida (#rrggbb).`);
  if (unique.length > 256) throw new Error(`Biblioteca: ${what} com ${unique.length} cores (máximo 256).`);
  return unique;
}

// ------------------------------------------------------- config de preset
const numIn = (value, lo, hi, field) => {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Preset: "${field}" precisa ser número (veio ${JSON.stringify(value)}).`);
  return Math.max(lo, Math.min(hi, n));
};
const intOrNull = (value, lo, hi, field) => {
  if (value === null || value === undefined || value === '') return null;
  return Math.round(numIn(value, lo, hi, field));
};

/**
 * Valida/normaliza uma config de pipeline (chaves do processImage).
 * Chaves desconhecidas são descartadas (preset salvo não carrega lixo);
 * valores fora da faixa são presos na faixa; tipo errado/enum inválido
 * gera erro claro. O resultado pode ir direto para processImage.
 */
export function normalizePresetConfig(config = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('Preset: config precisa ser um objeto (config do processImage).');
  }
  const out = {};
  const put = (key, value) => { if (value !== undefined) out[key] = value; };
  if ('width' in config) put('width', intOrNull(config.width, 1, 1024, 'width'));
  if ('height' in config) put('height', intOrNull(config.height, 1, 1024, 'height'));
  if ('resize' in config) put('resize', Boolean(config.resize));
  if ('resizeMethod' in config) {
    if (!['auto', 'area', 'nearest'].includes(config.resizeMethod)) {
      throw new Error(`Preset: resizeMethod inválido "${config.resizeMethod}" (auto|area|nearest).`);
    }
    put('resizeMethod', config.resizeMethod);
  }
  if ('grid' in config) {
    const g = config.grid;
    if (g === false || g === null) put('grid', false);
    else if (g === 'auto') put('grid', 'auto');
    else if (Number.isInteger(g) && g >= 1) put('grid', Math.min(256, g));
    else throw new Error(`Preset: grid inválido ${JSON.stringify(g)} (false|'auto'|inteiro).`);
  }
  if ('gridMode' in config) {
    if (!['majority', 'average'].includes(config.gridMode)) {
      throw new Error(`Preset: gridMode inválido "${config.gridMode}" (majority|average).`);
    }
    put('gridMode', config.gridMode);
  }
  for (const key of ['removeBackground', 'binarizeAlpha', 'adjust', 'quantize',
    'artifacts', 'removeIsolated', 'outline']) {
    if (key in config) put(key, Boolean(config[key]));
  }
  if ('bgTolerance' in config) put('bgTolerance', numIn(config.bgTolerance, 0, 441, 'bgTolerance'));
  if ('alphaThreshold' in config) put('alphaThreshold', Math.round(numIn(config.alphaThreshold, 0, 255, 'alphaThreshold')));
  for (const key of ['contrast', 'saturation', 'shadow']) {
    if (key in config) put(key, numIn(config[key], -100, 100, key));
  }
  if ('colors' in config) put('colors', Math.round(numIn(config.colors, 2, 256, 'colors')));
  if ('palette' in config) {
    put('palette', config.palette == null ? null : cleanColors(config.palette, 'paleta do preset'));
  }
  if ('dither' in config) {
    if (!DITHER_METHODS.includes(config.dither)) {
      throw new Error(`Preset: dither inválido "${config.dither}" (${DITHER_METHODS.join('|')}).`);
    }
    put('dither', config.dither);
  }
  if ('ditherIntensity' in config) put('ditherIntensity', numIn(config.ditherIntensity, 0, 1, 'ditherIntensity'));
  if ('minComponentSize' in config) put('minComponentSize', Math.round(numIn(config.minComponentSize, 1, 4096, 'minComponentSize')));
  if ('outlineColor' in config) {
    const hex = normalizeHex(config.outlineColor);
    if (!hex) throw new Error(`Preset: outlineColor inválida "${config.outlineColor}" (use #rrggbb).`);
    put('outlineColor', hex);
  }
  if ('outlineThickness' in config) put('outlineThickness', Math.round(numIn(config.outlineThickness, 0, 8, 'outlineThickness')));
  return out;
}

/** Valida/normaliza as opções de exportação de um preset. */
export function normalizeExportOptions(exp = {}) {
  const e = exp && typeof exp === 'object' ? exp : {};
  const format = e.format ?? 'png';
  if (!['png', 'gif'].includes(format)) {
    throw new Error(`Preset: formato de exportação inválido "${format}" (png|gif).`);
  }
  const suffix = String(e.suffix ?? '-pixel').replace(/[^\w-]+/g, '-').slice(0, 40);
  const out = {
    format,
    scale: Math.round(numIn(e.scale ?? 1, 1, 16, 'export.scale')),
    suffix: suffix || '-pixel',
  };
  if (format === 'gif' || e.fps !== undefined) {
    out.fps = Math.round(numIn(e.fps ?? 12, 1, 60, 'export.fps'));
  }
  return out;
}

// ------------------------------------------------------- presets profissionais
// Dados reais e aplicáveis: config vai direto ao processImage e export
// manda no download (escala inteira, sufixo, PNG ou GIF de um quadro no
// batch / GIF animado no editor). Sem paywall: tudo aberto.
export const PROFESSIONAL_PRESETS = [
  {
    id: 'sprite-32-rpg',
    name: 'Sprite 32 RPG',
    description: 'Personagem 32×32, 16 cores, Bayer suave, contorno e limpeza de artefatos. Exporta PNG ×8.',
    config: {
      width: 32, height: 32, colors: 16, dither: 'bayer', ditherIntensity: 0.7,
      contrast: 8, saturation: 12, shadow: 0, artifacts: true, minComponentSize: 2,
      removeIsolated: true, outline: true, outlineColor: '#101010', outlineThickness: 1,
    },
    export: { format: 'png', scale: 8, suffix: '-32' },
  },
  {
    id: 'tileset-16',
    name: 'Tileset 16',
    description: 'Tile 16×16 sem dithering nem contorno (emenda limpa entre tiles), 16 cores. Exporta PNG ×8.',
    config: {
      width: 16, height: 16, colors: 16, dither: 'none', ditherIntensity: 0,
      contrast: 4, saturation: 6, shadow: 0, artifacts: false, outline: false,
      removeBackground: false,
    },
    export: { format: 'png', scale: 8, suffix: '-tile16' },
  },
  {
    id: 'personagem-64',
    name: 'Personagem 64',
    description: 'Sprite detalhado 64×64, 32 cores, Bayer leve e contorno escuro. Exporta PNG ×4.',
    config: {
      width: 64, height: 64, colors: 32, dither: 'bayer', ditherIntensity: 0.4,
      contrast: 4, saturation: 8, shadow: 4, artifacts: true, minComponentSize: 2,
      removeIsolated: true, outline: true, outlineColor: '#1a1c2c', outlineThickness: 1,
    },
    export: { format: 'png', scale: 4, suffix: '-64' },
  },
  {
    id: 'retrato-hd',
    name: 'Retrato HD',
    description: 'Retrato/cena em 192px de largura (proporção preservada), 128 cores, Floyd leve, sombras levantadas. Exporta PNG ×2.',
    config: {
      width: 192, height: null, colors: 128, dither: 'floyd', ditherIntensity: 0.45,
      contrast: 0, saturation: 0, shadow: 10, artifacts: false, outline: false,
    },
    export: { format: 'png', scale: 2, suffix: '-hd' },
  },
  {
    id: 'gif-social',
    name: 'GIF social',
    description: 'Quadro 128px, 64 cores e cor viva para GIF de rede social (12 fps). No batch sai GIF de um quadro ×3; animação completa pelo exportador GIF do editor.',
    config: {
      width: 128, height: null, colors: 64, dither: 'floyd', ditherIntensity: 0.6,
      contrast: 6, saturation: 14, shadow: 4, artifacts: true, minComponentSize: 2,
      removeIsolated: false, outline: false,
    },
    export: { format: 'gif', scale: 3, suffix: '-gif', fps: 12 },
  },
  {
    id: 'icone-16',
    name: 'Ícone 16',
    description: 'Ícone/item 16×16 legível: 12 cores, sem dithering, contraste alto e contorno. Exporta PNG ×16.',
    config: {
      width: 16, height: 16, colors: 12, dither: 'none', ditherIntensity: 0,
      contrast: 14, saturation: 10, shadow: 0, artifacts: true, minComponentSize: 2,
      removeIsolated: true, outline: true, outlineColor: '#101010', outlineThickness: 1,
    },
    export: { format: 'png', scale: 16, suffix: '-icone' },
  },
];

export function listProfessionalPresets() {
  return clone(PROFESSIONAL_PRESETS);
}
export function getProfessionalPreset(idOrName) {
  const wanted = normalizeText(idOrName);
  const found = PROFESSIONAL_PRESETS.find(
    (p) => normalizeText(p.id) === wanted || normalizeText(p.name) === wanted,
  );
  return found ? clone(found) : null;
}

/**
 * Extrai {config, export, name, description} aplicável de um preset
 * profissional, de um asset kind 'preset' da biblioteca ou de um objeto
 * {config, export} solto. Config já normalizada para o processImage.
 */
export function applyPreset(preset) {
  if (!preset || typeof preset !== 'object') throw new Error('applyPreset: preset inválido.');
  const data = preset.kind === 'preset' ? (preset.data ?? {}) : preset;
  const rawConfig = data.config ?? preset.config;
  if (!rawConfig) throw new Error(`applyPreset: "${preset.name ?? 'preset'}" sem config de pipeline.`);
  return {
    name: String(preset.name ?? data.name ?? 'Preset'),
    description: String(data.description ?? preset.description ?? ''),
    config: normalizePresetConfig(rawConfig),
    export: normalizeExportOptions(data.export ?? preset.export ?? {}),
  };
}
export const presetToPipelineConfig = (preset) => applyPreset(preset).config;

/** Monta o asset 'preset' a partir da config atual (para library.add). */
export function createPresetAsset(name, config, opts = {}) {
  return {
    kind: 'preset',
    name: cleanName(name, 'preset'),
    data: {
      config: normalizePresetConfig(config),
      export: normalizeExportOptions(opts.export ?? {}),
      ...(opts.description ? { description: String(opts.description) } : {}),
    },
  };
}

// ------------------------------------------------------- construtores de asset
export function createSpriteAsset(name, pixels, width, height, opts = {}) {
  return { kind: 'sprite', name: cleanName(name, 'sprite'), data: sanitizeSprite({ width, height, pixels, palette: opts.palette }) };
}
export function createPaletteAsset(name, colors) {
  return { kind: 'palette', name: cleanName(name, 'paleta'), data: { colors: cleanColors(colors) } };
}
export function createCharacterAsset(name, reference = {}) {
  return {
    kind: 'character',
    name: cleanName(name || reference?.name, 'personagem'),
    data: sanitizeCharacter(reference),
  };
}

function sanitizeSprite(data) {
  const width = Math.round(Number(data?.width));
  const height = Math.round(Number(data?.height));
  if (!Number.isInteger(width) || !Number.isInteger(height)
      || width < 1 || height < 1 || width > 1024 || height > 1024) {
    throw new Error(`Biblioteca: sprite com dimensões inválidas (${data?.width}×${data?.height}).`);
  }
  if (!Array.isArray(data.pixels) || data.pixels.length !== width * height) {
    throw new Error(`Biblioteca: sprite ${width}×${height} precisa de ${width * height} pixels (veio ${data?.pixels?.length ?? 0}).`);
  }
  const pixels = data.pixels.map((c) => (c ? normalizeHex(c) : null));
  const out = { width, height, pixels };
  if (Array.isArray(data.palette) && data.palette.length) {
    out.palette = cleanColors(data.palette, 'paleta do sprite');
  }
  return out;
}
function sanitizeCharacter(data = {}) {
  const d = data && typeof data === 'object' ? data : {};
  const out = {
    description: String(d.description || ''),
    palette: Array.isArray(d.palette) && d.palette.length ? cleanColors(d.palette, 'paleta do personagem') : [],
    notes: String(d.notes || ''),
    seedBase: Number.isFinite(Number(d.seedBase)) ? Math.trunc(Number(d.seedBase)) : 0,
    imageDataUrl: typeof d.imageDataUrl === 'string' && d.imageDataUrl.startsWith('data:image/')
      ? d.imageDataUrl : null,
    variations: Array.isArray(d.variations) ? clone(d.variations.filter((v) => v && typeof v === 'object')) : [],
    history: Array.isArray(d.history) ? clone(d.history.filter((v) => v && typeof v === 'object')) : [],
  };
  const w = Math.round(Number(d.width)), h = Math.round(Number(d.height));
  if (Array.isArray(d.buffer) && w >= 1 && h >= 1 && w <= 1024 && h <= 1024 && d.buffer.length === w * h) {
    out.width = w;
    out.height = h;
    out.buffer = d.buffer.map((c) => (c ? normalizeHex(c) : null));
  }
  return out;
}
function sanitizeData(kind, data) {
  if (kind === 'sprite') return sanitizeSprite(data ?? {});
  if (kind === 'palette') return { colors: cleanColors(Array.isArray(data) ? data : data?.colors) };
  if (kind === 'character') return sanitizeCharacter(data ?? {});
  // preset
  const d = data && typeof data === 'object' ? data : {};
  const config = d.config ?? d;
  return {
    config: normalizePresetConfig(config),
    export: normalizeExportOptions(d.export ?? {}),
    ...(d.description ? { description: String(d.description) } : {}),
  };
}

// ------------------------------------------------------- modelo / migração
export function createEmptyLibrary() {
  return { version: LIBRARY_VERSION, assets: [] };
}

function sanitizeAsset(raw, { idFactory = defaultId, now = () => new Date() } = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('asset não é um objeto');
  const kind = KIND_ALIASES[normalizeText(raw.kind ?? raw.type ?? '')];
  if (!kind) throw new Error(`tipo de asset desconhecido "${raw.kind ?? raw.type}"`);
  const name = cleanName(raw.name ?? raw.title, 'asset');
  const data = sanitizeData(kind, raw.data ?? raw.payload ?? {});
  const createdRaw = raw.createdAt ?? raw.created;
  const created = createdRaw ? new Date(createdRaw) : now();
  return {
    id: raw.id ? String(raw.id) : idFactory(kind),
    kind,
    name,
    createdAt: Number.isNaN(created.getTime()) ? now().toISOString() : created.toISOString(),
    data,
  };
}

/**
 * Lê uma biblioteca serializada (texto JSON ou objeto), migrando formatos
 * antigos: array puro de assets (v0), {items:[...]}, {assets} sem
 * version, campos type/title/payload/created e kinds em português.
 * Assets individuais inválidos são descartados e contados em `dropped`;
 * JSON quebrado, forma irreconhecível ou versão futura geram erro claro.
 * @returns {{library:{version,assets}, dropped:number, migratedFrom:number}}
 */
export function parseLibrary(input, opts = {}) {
  const maxBytes = opts.maxBytes ?? DEFAULT_LIBRARY_MAX_BYTES;
  let data = input;
  if (typeof input === 'string') {
    if (byteLength(input) > maxBytes) {
      throw new Error(`Biblioteca: arquivo de ${formatMB(byteLength(input))} passa do limite de ${formatMB(maxBytes)}.`);
    }
    try { data = JSON.parse(input); } catch (err) {
      throw new Error(`Biblioteca: JSON inválido (${err.message}).`);
    }
  }
  let rawAssets;
  let migratedFrom = LIBRARY_VERSION;
  if (Array.isArray(data)) {
    rawAssets = data;
    migratedFrom = 0;
  } else if (data && typeof data === 'object') {
    const version = data.version ?? 0;
    if (typeof version !== 'number' || version < 0) {
      throw new Error(`Biblioteca: versão inválida "${data.version}".`);
    }
    if (version > LIBRARY_VERSION) {
      throw new Error(`Biblioteca: versão ${version} é mais nova que a suportada (${LIBRARY_VERSION}); atualize o PixelForge.`);
    }
    migratedFrom = version;
    rawAssets = data.assets ?? data.items;
    if (!Array.isArray(rawAssets)) {
      throw new Error('Biblioteca: arquivo sem lista de assets ("assets").');
    }
  } else {
    throw new Error('Biblioteca: arquivo não é uma biblioteca do PixelForge.');
  }
  const assets = [];
  const seenIds = new Set();
  let dropped = 0;
  for (const raw of rawAssets) {
    try {
      const asset = sanitizeAsset(raw, opts);
      if (seenIds.has(asset.id)) asset.id = (opts.idFactory ?? defaultId)(asset.kind);
      seenIds.add(asset.id);
      assets.push(asset);
    } catch { dropped++; }
  }
  return { library: { version: LIBRARY_VERSION, assets }, dropped, migratedFrom };
}

export function deserializeLibrary(input, opts = {}) {
  return parseLibrary(input, opts).library;
}
export function serializeLibrary(library) {
  const assets = Array.isArray(library) ? library : (library?.assets ?? []);
  return JSON.stringify({ version: LIBRARY_VERSION, assets }, null, 2);
}

// ------------------------------------------------------- storage adapters
/** Adapter em memória (teste e fallback honesto sem localStorage). */
export function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    dump: () => Object.fromEntries(map),
  };
}
/**
 * Adapter sobre um Storage do navegador (localStorage por padrão).
 * Retorna null se indisponível (modo privado, Node) — quem chama decide
 * o fallback e avisa o usuário, sem fingir que persistiu.
 */
export function createLocalStorageAdapter(storage, key = LIBRARY_STORAGE_KEY) {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') return null;
  return {
    getItem: (k = key) => store.getItem(k),
    setItem: (k, v) => store.setItem(k, v),
    removeItem: (k = key) => store.removeItem(k),
  };
}
function adapterRead(storage, key) {
  if (!storage) return null;
  if (typeof storage.getItem === 'function') return storage.getItem(key);
  if (typeof storage.read === 'function') return storage.read();
  throw new Error('Biblioteca: adapter de storage precisa de getItem/setItem ou read/write.');
}
function adapterWrite(storage, key, text) {
  if (typeof storage.setItem === 'function') storage.setItem(key, text);
  else if (typeof storage.write === 'function') storage.write(text);
  else throw new Error('Biblioteca: adapter de storage precisa de getItem/setItem ou read/write.');
}

// ------------------------------------------------------- store
/**
 * Biblioteca viva com CRUD, busca, limite de tamanho e persistência.
 * @param {object} [opts]
 * @param {object} [opts.storage] adapter {getItem,setItem,removeItem}
 *   (localStorage-like) ou {read,write}. Sem adapter: tenta localStorage;
 *   se não houver, fica só em memória (store.persistent === false).
 * @param {string} [opts.storageKey='pf:library']
 * @param {number} [opts.maxBytes=5MB] teto do JSON serializado.
 * @param {()=>Date} [opts.now] relógio injetável (teste).
 * @param {(kind:string)=>string} [opts.idFactory] ids injetáveis (teste).
 * Toda mutação valida o tamanho ANTES de aplicar: se estourar, lança
 * erro claro e a biblioteca fica como estava. save() grava no adapter
 * (erro do adapter, ex. quota, vira erro claro); add/remove/rename/
 * import chamam save() sozinhos quando há adapter — se a gravação
 * falhar, a mutação em memória é desfeita e o erro sobe.
 */
export function createLibrary(opts = {}) {
  const maxBytes = opts.maxBytes ?? DEFAULT_LIBRARY_MAX_BYTES;
  if (!Number.isFinite(maxBytes) || maxBytes < 1) {
    throw new Error(`createLibrary: maxBytes inválido (${opts.maxBytes}).`);
  }
  const storageKey = opts.storageKey ?? LIBRARY_STORAGE_KEY;
  const storage = opts.storage ?? createLocalStorageAdapter(undefined, storageKey);
  const now = typeof opts.now === 'function' ? opts.now : () => new Date();
  const idFactory = typeof opts.idFactory === 'function' ? opts.idFactory : defaultId;
  let assets = [];

  const serializeAssets = (list) => serializeLibrary({ assets: list });
  function assertFits(list, action) {
    const bytes = byteLength(serializeAssets(list));
    if (bytes > maxBytes) {
      throw new Error(
        `Biblioteca cheia: ${action} levaria a ${formatMB(bytes)} e o limite é ${formatMB(maxBytes)}. `
        + 'Exclua assets grandes (sprites/personagens) ou exporte a biblioteca e comece outra.',
      );
    }
    return bytes;
  }
  // Aplica a mutação só se couber e (havendo adapter) gravar de verdade.
  function commit(nextAssets, action) {
    assertFits(nextAssets, action);
    const previous = assets;
    assets = nextAssets;
    if (storage) {
      try {
        adapterWrite(storage, storageKey, serializeAssets(assets));
      } catch (err) {
        assets = previous;
        throw new Error(`Biblioteca: não deu para gravar (${err.message}). Nada foi alterado.`);
      }
    }
  }

  const store = {
    get persistent() { return Boolean(storage); },
    get maxBytes() { return maxBytes; },
    get count() { return assets.length; },
    sizeBytes() { return byteLength(serializeAssets(assets)); },
    list(filter = {}) {
      const kind = filter.kind ? KIND_ALIASES[normalizeText(filter.kind)] : null;
      if (filter.kind && !kind) throw new Error(`Biblioteca: tipo desconhecido "${filter.kind}".`);
      const query = normalizeText(filter.query ?? '').trim();
      return assets
        .filter((a) => !kind || a.kind === kind)
        .filter((a) => !query
          || normalizeText(a.name).includes(query)
          || normalizeText(a.kind).includes(query)
          || normalizeText(a.data?.description ?? '').includes(query))
        .map(clone);
    },
    search(query, kind) { return store.list({ query, kind }); },
    filter(kind) { return store.list({ kind }); },
    get(id) {
      const found = assets.find((a) => a.id === id);
      return found ? clone(found) : null;
    },
    add(input) {
      const asset = sanitizeAsset(input, { idFactory, now });
      if (assets.some((a) => a.id === asset.id)) {
        throw new Error(`Biblioteca: já existe um asset com id "${asset.id}".`);
      }
      commit([...assets, asset], `adicionar "${asset.name}"`);
      return clone(asset);
    },
    remove(id) {
      if (!assets.some((a) => a.id === id)) return false;
      commit(assets.filter((a) => a.id !== id), 'excluir asset');
      return true;
    },
    rename(id, name) {
      const clean = cleanName(name, 'asset');
      if (!assets.some((a) => a.id === id)) return false;
      commit(
        assets.map((a) => (a.id === id ? { ...a, name: clean } : a)),
        `renomear para "${clean}"`,
      );
      return true;
    },
    clear() { commit([], 'limpar a biblioteca'); },
    serialize() { return serializeAssets(assets); },
    exportJSON() { return store.serialize(); },
    /**
     * Importa JSON (com migração). mode 'replace' troca tudo; 'merge'
     * soma, gerando id novo para colisões. Retorna {added, dropped,
     * migratedFrom, total}. Se estourar o limite, nada muda.
     */
    importJSON(text, { mode = 'replace' } = {}) {
      if (mode !== 'replace' && mode !== 'merge') {
        throw new Error(`Biblioteca: modo de importação inválido "${mode}" (replace|merge).`);
      }
      const { library, dropped, migratedFrom } = parseLibrary(text, { maxBytes, idFactory, now });
      let incoming = library.assets;
      if (mode === 'merge') {
        const existing = new Set(assets.map((a) => a.id));
        incoming = incoming.map((a) => (existing.has(a.id) ? { ...a, id: idFactory(a.kind) } : a));
        commit([...assets, ...incoming], 'importar (mesclar)');
      } else {
        commit(incoming, 'importar (substituir)');
      }
      return { added: incoming.length, dropped, migratedFrom, total: assets.length };
    },
    /** Grava no adapter. Sem adapter, lança erro honesto. */
    save() {
      if (!storage) {
        throw new Error('Biblioteca: sem storage disponível neste ambiente (só memória); exporte o JSON para guardar.');
      }
      assertFits(assets, 'gravar');
      try {
        adapterWrite(storage, storageKey, serializeAssets(assets));
      } catch (err) {
        throw new Error(`Biblioteca: não deu para gravar (${err.message}).`);
      }
      return true;
    },
    /**
     * Carrega do adapter. Retorna {loaded, dropped, migratedFrom} —
     * loaded=false quando não havia nada gravado. Dado corrompido lança
     * erro e mantém a biblioteca atual intacta.
     */
    load() {
      if (!storage) return { loaded: false, dropped: 0, migratedFrom: LIBRARY_VERSION };
      const text = adapterRead(storage, storageKey);
      if (text == null || text === '') {
        return { loaded: false, dropped: 0, migratedFrom: LIBRARY_VERSION };
      }
      const { library, dropped, migratedFrom } = parseLibrary(text, { maxBytes, idFactory, now });
      assets = library.assets;
      return { loaded: true, dropped, migratedFrom };
    },
    // Presets do usuário moram na biblioteca (kind 'preset').
    savePreset(name, config, presetOpts = {}) {
      return store.add(createPresetAsset(name, config, presetOpts));
    },
    listPresets() { return store.list({ kind: 'preset' }); },
  };
  return store;
}
export const createLibraryStore = createLibrary;
