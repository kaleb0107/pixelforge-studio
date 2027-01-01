// Modelo de dados do projeto + serialização. Puro (sem DOM).
//
// Modelo (documentado em docs/ARCHITECTURE.md):
// - Camadas são COMPARTILHADAS entre frames: project.layers é a pilha
//   (índice 0 = fundo). Cada frame guarda os pixels de cada camada em
//   frame.cells[layerId] = Array(width*height) de '#rrggbb' ou null.
// - Criar/excluir/reordenar camada afeta todos os frames; desenhar afeta
//   só o frame ativo. Duplicar camada copia os pixels de todos os frames.
// - Grupos de camadas: project.groups = [{id, name, visible, opacity,
//   collapsed}] e cada camada tem groupId (id do grupo ou null). Grupo é
//   um rótulo, não um nó da pilha: a ordem de desenho continua sendo a
//   de project.layers, e visibilidade/opacidade do grupo se aplicam por
//   camada no composite. Campos aditivos/opcionais: projeto antigo sem
//   groups/groupId abre normal (migração em deserializeProject), e
//   leitor antigo ignora os campos novos — version segue 1.
// - Blend modes: layer.blend ∈ BLEND_MODES ('normal' padrão). Aditivo:
//   projeto antigo sem blend abre 'normal' (migração em
//   deserializeProject); leitor antigo ignora o campo — version segue 1.
// - Alpha por pixel: célula pode ser '#rrggbbaa' além de '#rrggbb'/null.
//   O composite trabalha premultiplicado e devolve '#rrggbbaa' quando o
//   resultado é translúcido (antes, semitransparente sobre transparente
//   saía opaco por limitação do buffer). '#rrggbbff' normaliza para
//   '#rrggbb' e alpha 00 para null na leitura do arquivo.
// - Referências de personagem: project.references = [referência de
//   consistency.js (createReference), opcionalmente com buffer/width/
//   height do frame de origem para validateConsistency]. Também aditivo:
//   projeto antigo sem references abre com references: [].
import { styleById, normalizeHex } from './color.js';

let counter = 0;
export function uid(prefix = 'id') {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}
export const emptyCells = (w, h) => new Array(w * h).fill(null);

// ---- Blend modes e cor com alpha ----
export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay'];
export function normalizeBlendMode(blend) {
  return BLEND_MODES.includes(blend) ? blend : 'normal';
}
// Cache de parse de cor: hex -> inteiro empacotado 0xRRGGBBAA (ou null
// se inválido). O composite antigo fazia regex+parseInt por pixel por
// camada (blendHex); com paletas típicas de pixel art o cache acerta
// quase sempre. Teto de tamanho: limpa em vez de crescer sem limite
// (projeto importado de foto pode ter dezenas de milhares de cores).
const colorCache = new Map();
const normalizedCache = new Map();
const COLOR_CACHE_LIMIT = 8192;
function parsePacked(hex) {
  let packed = colorCache.get(hex);
  if (packed !== undefined) return packed;
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(hex).trim());
  packed = m ? (parseInt(m[1], 16) << 8) | (m[2] ? parseInt(m[2], 16) : 255) : null;
  if (colorCache.size >= COLOR_CACHE_LIMIT) colorCache.clear();
  colorCache.set(hex, packed);
  return packed;
}
const HEX_BYTE = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
function packedToHex(packed) {
  const a = packed & 255;
  if (a === 0) return null;
  return `#${HEX_BYTE[(packed >>> 24) & 255]}${HEX_BYTE[(packed >>> 16) & 255]}`
    + `${HEX_BYTE[(packed >>> 8) & 255]}${a === 255 ? '' : HEX_BYTE[a]}`;
}
// Normaliza uma célula: '#rrggbb' | '#rrggbbaa' | null (inválida/alpha 0).
export function normalizeCellHex(hex) {
  if (!hex) return null;
  let normalized = normalizedCache.get(hex);
  if (normalized !== undefined) return normalized;
  const packed = parsePacked(hex);
  normalized = packed === null ? null : packedToHex(packed);
  if (normalizedCache.size >= COLOR_CACHE_LIMIT) normalizedCache.clear();
  normalizedCache.set(hex, normalized);
  return normalized;
}

export function createProject(opts = {}) {
  const style = styleById(opts.styleId || '16bit-rpg');
  const width = clampInt(opts.width ?? style.width, 1, 1024);
  const height = clampInt(opts.height ?? style.height, 1, 1024);
  const layer = makeLayer('Camada 1');
  const frameCount = clampInt(opts.frames ?? 1, 1, 240);
  const frames = Array.from({ length: frameCount }, () => ({
    id: uid('frame'),
    durationMs: opts.durationMs ?? 125,
    cells: { [layer.id]: emptyCells(width, height) },
  }));
  return {
    app: 'pixelforge-studio',
    version: 1,
    name: opts.name || 'Sem título',
    mode: opts.mode || 'free',
    styleId: style.id,
    width, height,
    fps: opts.fps ?? 8,
    palette: [...style.palette],
    colorHistory: [],
    layers: [layer],
    groups: [],
    references: [],
    film: null, // Cinematic Studio (cinematic.js), aditivo
    tilemap: null, // Tilemap serializado (tilemap.js), aditivo
    frames,
    activeFrame: 0,
    activeLayerId: layer.id,
    settings: {
      brushSize: style.brush, dither: style.dither,
      symmetryH: false, symmetryV: false, onion: true, loop: true,
    },
  };
}
export function makeLayer(name, groupId = null, blend = 'normal') {
  return {
    id: uid('layer'), name, visible: true, locked: false, opacity: 1,
    groupId: groupId ?? null, blend: normalizeBlendMode(blend),
  };
}
export function setLayerBlend(project, layerId, blend) {
  const layer = project.layers.find((l) => l.id === layerId);
  if (!layer || !BLEND_MODES.includes(blend)) return false;
  layer.blend = blend;
  return true;
}
export function makeGroup(name, opts = {}) {
  return {
    id: uid('group'),
    name: name || 'Grupo',
    visible: opts.visible !== false,
    opacity: clampOpacity(opts.opacity ?? 1),
    collapsed: Boolean(opts.collapsed),
  };
}
function clampOpacity(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}
// Projeto criado antes dos grupos (ou montado à mão) pode não ter
// groups: normaliza no lugar e devolve a lista. Migração preguiçosa.
function ensureGroups(project) {
  if (!Array.isArray(project.groups)) project.groups = [];
  return project.groups;
}
export function getGroup(project, groupId) {
  if (!groupId || !Array.isArray(project.groups)) return null;
  return project.groups.find((g) => g.id === groupId) || null;
}
export function layersInGroup(project, groupId) {
  return project.layers.filter((l) => (l.groupId ?? null) === (groupId ?? null));
}
function clampInt(v, mn, mx) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(mn, Math.min(mx, n)) : mn;
}

// ---- Camadas ----
export function addLayer(project, name, groupId = null) {
  if (groupId != null && !getGroup(project, groupId)) {
    throw new Error(`addLayer: grupo inexistente "${groupId}".`);
  }
  const layer = makeLayer(name || `Camada ${project.layers.length + 1}`, groupId);
  project.layers.push(layer);
  for (const f of project.frames) f.cells[layer.id] = emptyCells(project.width, project.height);
  project.activeLayerId = layer.id;
  return layer;
}
export function deleteLayer(project, layerId) {
  if (project.layers.length <= 1) return false;
  project.layers = project.layers.filter((l) => l.id !== layerId);
  for (const f of project.frames) delete f.cells[layerId];
  if (project.activeLayerId === layerId) {
    project.activeLayerId = project.layers[project.layers.length - 1].id;
  }
  return true;
}
export function duplicateLayer(project, layerId) {
  const src = project.layers.find((l) => l.id === layerId);
  if (!src) return null;
  const copy = { ...src, id: uid('layer'), name: `${src.name} cópia`, blend: normalizeBlendMode(src.blend) };
  const idx = project.layers.indexOf(src);
  project.layers.splice(idx + 1, 0, copy);
  for (const f of project.frames) f.cells[copy.id] = [...(f.cells[layerId] || emptyCells(project.width, project.height))];
  project.activeLayerId = copy.id;
  return copy;
}
export function moveLayer(project, layerId, dir) {
  const i = project.layers.findIndex((l) => l.id === layerId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= project.layers.length) return false;
  [project.layers[i], project.layers[j]] = [project.layers[j], project.layers[i]];
  return true;
}
// Mescla a camada no vizinho de baixo (todos os frames), respeitando
// opacidade, blend e alpha do pixel: o resultado é o mesmo que o
// composite das duas camadas isoladas.
export function mergeLayerDown(project, layerId) {
  const i = project.layers.findIndex((l) => l.id === layerId);
  if (i <= 0) return false;
  const top = project.layers[i], bottom = project.layers[i - 1];
  const blend = normalizeBlendMode(top.blend);
  const opacity = clampOpacity(top.opacity ?? 1);
  for (const f of project.frames) {
    const tc = f.cells[top.id] || [], bc = f.cells[bottom.id] || emptyCells(project.width, project.height);
    for (let p = 0; p < bc.length; p++) {
      if (tc[p]) bc[p] = compositePixelHex(bc[p], tc[p], opacity, blend);
    }
    f.cells[bottom.id] = bc;
    delete f.cells[top.id];
  }
  project.layers.splice(i, 1);
  project.activeLayerId = bottom.id;
  return true;
}
// Um pixel de topo (hex, com alpha/opacidade/blend) sobre um pixel de
// fundo (hex|null), fórmula W3C premultiplicada. Devolve hex|null.
function compositePixelHex(bottomHex, topHex, opacity, blend) {
  const top = parsePacked(topHex);
  if (top === null) return normalizeCellHex(bottomHex);
  const as = ((top & 255) / 255) * opacity;
  if (as <= 0) return normalizeCellHex(bottomHex);
  const bottom = bottomHex ? parsePacked(bottomHex) : null;
  const ab = bottom === null ? 0 : (bottom & 255) / 255;
  const ao = as + ab * (1 - as);
  if (ao <= 0) return null;
  let packed = Math.round(ao * 255);
  for (let c = 0; c < 3; c++) {
    const shift = 24 - c * 8;
    const cs = ((top >>> shift) & 255) / 255;
    const cb = bottom === null ? 0 : ((bottom >>> shift) & 255) / 255;
    const co = as * (1 - ab) * cs + as * ab * blendChannel(blend, cb, cs)
      + (1 - as) * ab * cb;
    packed |= Math.round((co / ao) * 255) << shift;
  }
  return packedToHex(packed);
}
function blendChannel(blend, cb, cs) {
  if (blend === 'multiply') return cb * cs;
  if (blend === 'screen') return 1 - (1 - cb) * (1 - cs);
  if (blend === 'overlay') return cb <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
  return cs; // normal
}

// ---- Grupos de camadas ----
// Grupo não contém pixels nem muda a ordem da pilha: só agrupa camadas
// para visibilidade/opacidade/organização na UI. Como camadas/frames,
// estas funções MUTAM o projeto (a UI envolve em structuralChange).

export function addGroup(project, name, opts = {}) {
  const groups = ensureGroups(project);
  const group = makeGroup(name || `Grupo ${groups.length + 1}`, opts);
  groups.push(group);
  return group;
}
export function renameGroup(project, groupId, name) {
  const group = getGroup(project, groupId);
  const clean = String(name ?? '').trim();
  if (!group || !clean) return false;
  group.name = clean;
  return true;
}
// Atualiza visible/opacity/collapsed/name de uma vez (toggles da UI).
export function updateGroup(project, groupId, patch = {}) {
  const group = getGroup(project, groupId);
  if (!group) return false;
  if (patch.name !== undefined) {
    const clean = String(patch.name).trim();
    if (clean) group.name = clean;
  }
  if (patch.visible !== undefined) group.visible = Boolean(patch.visible);
  if (patch.opacity !== undefined) group.opacity = clampOpacity(patch.opacity);
  if (patch.collapsed !== undefined) group.collapsed = Boolean(patch.collapsed);
  return true;
}
// Excluir grupo NÃO apaga camadas: elas só ficam sem grupo (groupId null).
export function deleteGroup(project, groupId) {
  const groups = ensureGroups(project);
  const i = groups.findIndex((g) => g.id === groupId);
  if (i < 0) return false;
  groups.splice(i, 1);
  for (const layer of project.layers) {
    if (layer.groupId === groupId) layer.groupId = null;
  }
  return true;
}
// Atribui a camada a um grupo, ou desagrupa com groupId null/undefined.
export function assignLayerToGroup(project, layerId, groupId = null) {
  const layer = project.layers.find((l) => l.id === layerId);
  if (!layer) return false;
  if (groupId != null && !getGroup(project, groupId)) return false;
  layer.groupId = groupId ?? null;
  return true;
}

// ---- Frames ----
export function addFrame(project, afterIndex = project.activeFrame) {
  const frame = { id: uid('frame'), durationMs: project.frames[afterIndex]?.durationMs ?? 125, cells: {} };
  for (const l of project.layers) frame.cells[l.id] = emptyCells(project.width, project.height);
  project.frames.splice(afterIndex + 1, 0, frame);
  project.activeFrame = afterIndex + 1;
  return frame;
}
export function duplicateFrame(project, index = project.activeFrame) {
  const src = project.frames[index];
  if (!src) return null;
  const copy = { id: uid('frame'), durationMs: src.durationMs, cells: {} };
  for (const l of project.layers) copy.cells[l.id] = [...(src.cells[l.id] || emptyCells(project.width, project.height))];
  project.frames.splice(index + 1, 0, copy);
  project.activeFrame = index + 1;
  return copy;
}
export function deleteFrame(project, index = project.activeFrame) {
  if (project.frames.length <= 1) return false;
  project.frames.splice(index, 1);
  project.activeFrame = Math.max(0, Math.min(project.activeFrame, project.frames.length - 1));
  return true;
}
export function moveFrame(project, index, dir) {
  const j = index + dir;
  if (index < 0 || j < 0 || j >= project.frames.length) return false;
  [project.frames[index], project.frames[j]] = [project.frames[j], project.frames[index]];
  project.activeFrame = j;
  return true;
}

// ---- Composição e redimensionamento ----
// Achata um frame em Array de hex|null (camadas visíveis, com opacidade
// efetiva layer.opacity × group.opacity, blend mode e alpha por pixel).
// Grupo invisível esconde as camadas dele; groupId apontando para grupo
// que não existe (arquivo editado à mão) é tratado como "sem grupo".
// Matemática W3C premultiplicada em Float64Array (sem arredondar a cada
// camada como o blendHex antigo: pilhas semitransparentes podem diferir
// de ±1 nível do resultado antigo, para o valor exato). Resultado
// translúcido sai '#rrggbbaa'; opaco, '#rrggbb'; vazio, null.
//
// Cache: miniaturas/onion/export chamam compositeFrame repetido sem
// mudança. Como as células são mutadas no lugar pela UI (sem contador
// de revisão), a validade é por fingerprint do conteúdo: hash duplo
// (FNV-1a + variante) sobre os pixels empacotados das camadas visíveis
// + chave com dimensões/blend/opacidades. Mudar 1 pixel muda o hash com
// certeza (cada passo é bijetivo); colisão exigiria os dois hashes de
// 32 bits colidirem ao mesmo tempo. O array devolvido é cópia — mutar o
// retorno não envenena o cache. O cache vive num WeakMap fora do
// projeto: não entra na serialização nem segura projeto apagado.
const compositeCache = new WeakMap(); // project -> Map<frameIndex, entrada>
export function compositeFrame(project, frameIndex) {
  const frame = project.frames[frameIndex];
  const size = project.width * project.height;
  if (!frame) return emptyCells(project.width, project.height);
  const groupsById = new Map((Array.isArray(project.groups) ? project.groups : [])
    .map((g) => [g.id, g]));
  // Pilha efetiva + pixels empacotados + fingerprint numa passada só.
  const stack = [];
  let key = `${project.width}x${project.height}`;
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (const layer of project.layers) {
    if (!layer.visible) continue;
    const group = layer.groupId ? groupsById.get(layer.groupId) : null;
    if (group && group.visible === false) continue;
    const opacity = clampOpacity(layer.opacity ?? 1) * (group ? clampOpacity(group.opacity ?? 1) : 1);
    if (opacity <= 0) continue;
    const cells = frame.cells[layer.id];
    if (!cells) continue;
    const blend = normalizeBlendMode(layer.blend);
    key += `|${blend}:${opacity}`;
    // Scratch reutilizável (sem alocar por chamada, inclusive no hit
    // do cache): cada camada ocupa uma fatia de `size` inteiros.
    const offset = stack.length * size;
    if (!packedScratch || packedScratch.length < offset + size) {
      const grown = new Int32Array(Math.max(offset + size, (packedScratch?.length || 0) * 2));
      if (packedScratch) grown.set(packedScratch);
      packedScratch = grown;
    }
    const packed = packedScratch.subarray(offset, offset + size);
    const n = Math.min(size, cells.length);
    if (n < size) packed.fill(0, n); // sem resíduo de chamada anterior
    for (let i = 0; i < n; i++) {
      const cell = cells[i];
      const value = cell ? (parsePacked(cell) ?? 0) : 0;
      packed[i] = value;
      h1 = Math.imul(h1 ^ value, 0x01000193);
      h2 = Math.imul(h2 ^ (value + i), 0x85ebca6b);
    }
    stack.push({ packed, opacity, blend });
  }
  let byFrame = compositeCache.get(project);
  const cached = byFrame?.get(frameIndex);
  if (cached && cached.key === key && cached.h1 === h1 && cached.h2 === h2) {
    return cached.result.slice();
  }
  const result = compositeStack(stack, size);
  if (!byFrame) { byFrame = new Map(); compositeCache.set(project, byFrame); }
  if (byFrame.size >= 64) byFrame.clear();
  byFrame.set(frameIndex, { key, h1, h2, result });
  return result.slice();
}
let compositeScratch = null;
let packedScratch = null;
// Pilha empacotada -> hex|null. Separado do cache para o caminho frio
// ser só aritmética sobre typed arrays (sem parse, sem regex).
function compositeStack(stack, size) {
  const out = new Array(size).fill(null);
  if (!stack.length) return out;
  // Atalho: uma camada normal opaca = normalizar os pixels dela.
  if (stack.length === 1 && stack[0].blend === 'normal' && stack[0].opacity >= 1) {
    const { packed } = stack[0];
    for (let i = 0; i < size; i++) {
      if (packed[i] & 255) out[i] = packedToHex(packed[i]);
    }
    return out;
  }
  // Float64 (não 32): alpha 0.7*255=178.5 precisa arredondar para 179,
  // e Float32 guarda 0.7 como 0.69999998. Buffer reutilizável: JS é
  // single-thread e compositeStack não é reentrante.
  if (!compositeScratch || compositeScratch.length < size * 4) {
    compositeScratch = new Float64Array(size * 4);
  }
  const acc = compositeScratch;
  acc.fill(0, 0, size * 4); // premultiplicado r,g,b,a (0..1)
  for (const { packed, opacity, blend } of stack) {
    for (let i = 0; i < size; i++) {
      const value = packed[i];
      const aByte = value & 255;
      if (!aByte) continue;
      const as = (aByte / 255) * opacity;
      const o = i * 4;
      const sr = ((value >>> 24) & 255) / 255;
      const sg = ((value >>> 16) & 255) / 255;
      const sb = ((value >>> 8) & 255) / 255;
      if (blend === 'normal') {
        if (as >= 1) {
          acc[o] = sr; acc[o + 1] = sg; acc[o + 2] = sb; acc[o + 3] = 1;
        } else {
          const inv = 1 - as;
          acc[o] = sr * as + acc[o] * inv;
          acc[o + 1] = sg * as + acc[o + 1] * inv;
          acc[o + 2] = sb * as + acc[o + 2] * inv;
          acc[o + 3] = as + acc[o + 3] * inv;
        }
        continue;
      }
      const ab = acc[o + 3];
      if (ab <= 0) { // blend sem fundo: só a cor do topo, com seu alpha
        acc[o] = sr * as; acc[o + 1] = sg * as; acc[o + 2] = sb * as; acc[o + 3] = as;
        continue;
      }
      const inv = 1 - as;
      acc[o] = as * (1 - ab) * sr + as * ab * blendChannel(blend, acc[o] / ab, sr) + inv * acc[o];
      acc[o + 1] = as * (1 - ab) * sg + as * ab * blendChannel(blend, acc[o + 1] / ab, sg) + inv * acc[o + 1];
      acc[o + 2] = as * (1 - ab) * sb + as * ab * blendChannel(blend, acc[o + 2] / ab, sb) + inv * acc[o + 2];
      acc[o + 3] = as + ab * inv;
    }
  }
  for (let i = 0; i < size; i++) {
    const o = i * 4;
    const a = acc[o + 3];
    if (a <= 0) continue;
    const aByte = Math.round(a * 255);
    if (!aByte) continue;
    const inv = 255 / a;
    out[i] = `#${HEX_BYTE[clampByte(acc[o] * inv)]}${HEX_BYTE[clampByte(acc[o + 1] * inv)]}`
      + `${HEX_BYTE[clampByte(acc[o + 2] * inv)]}${aByte === 255 ? '' : HEX_BYTE[aByte]}`;
  }
  return out;
}
const clampByte = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

export function resizeProject(project, newW, newH) {
  newW = clampInt(newW, 1, 1024); newH = clampInt(newH, 1, 1024);
  for (const f of project.frames) {
    for (const l of project.layers) {
      const old = f.cells[l.id] || emptyCells(project.width, project.height);
      const next = emptyCells(newW, newH);
      for (let y = 0; y < Math.min(newH, project.height); y++) {
        for (let x = 0; x < Math.min(newW, project.width); x++) {
          next[y * newW + x] = old[y * project.width + x];
        }
      }
      f.cells[l.id] = next;
    }
  }
  project.width = newW; project.height = newH;
}

// ---- Serialização ----
// Referência de personagem (formato de consistency.js createReference).
// Sanitiza sem importar consistency.js (evita puxar ai.js para o modelo):
// mantém os campos conhecidos e, se válido, o buffer/width/height que a
// UI anexa para validateConsistency. Sem nome → descartada (null).
function sanitizeReference(ref) {
  if (!ref || typeof ref !== 'object' || !String(ref.name || '').trim()) return null;
  const out = {
    id: String(ref.id || uid('ref')),
    name: String(ref.name).trim(),
    description: String(ref.description || ''),
    imageDataUrl: typeof ref.imageDataUrl === 'string' && ref.imageDataUrl.startsWith('data:image/')
      ? ref.imageDataUrl : null,
    palette: (Array.isArray(ref.palette) ? ref.palette.map(normalizeHex).filter(Boolean) : []),
    notes: String(ref.notes || ''),
    seedBase: Number.isFinite(Number(ref.seedBase)) ? Math.trunc(Number(ref.seedBase)) : 0,
    variations: Array.isArray(ref.variations) ? ref.variations.filter((v) => v && typeof v === 'object') : [],
    history: Array.isArray(ref.history) ? ref.history.filter((v) => v && typeof v === 'object') : [],
  };
  const w = Math.round(Number(ref.width)), h = Math.round(Number(ref.height));
  if (Array.isArray(ref.buffer) && w >= 1 && h >= 1 && w <= 1024 && h <= 1024
      && ref.buffer.length === w * h) {
    out.width = w;
    out.height = h;
    out.buffer = ref.buffer.map((c) => normalizeCellHex(c));
  }
  return out;
}
export function serializeProject(project) {
  // Normaliza sem mutar: projeto em memória anterior aos grupos sai já
  // com groups: [] e groupId: null em cada camada; idem references: []
  // e blend: 'normal' em camada anterior aos blend modes. Células com
  // alpha ('#rrggbbaa') já estão no formato salvo e passam como estão.
  return JSON.stringify({
    ...project,
    groups: Array.isArray(project.groups) ? project.groups : [],
    references: (Array.isArray(project.references) ? project.references : [])
      .map(sanitizeReference).filter(Boolean),
    layers: project.layers.map((l) => ({
      ...l, groupId: l.groupId ?? null, blend: normalizeBlendMode(l.blend),
    })),
  });
}
export function deserializeProject(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (!data || data.app !== 'pixelforge-studio') {
    throw new Error('Arquivo não é um projeto do PixelForge Studio.');
  }
  const width = clampInt(data.width, 1, 1024);
  const height = clampInt(data.height, 1, 1024);
  if (!Array.isArray(data.layers) || !data.layers.length) throw new Error('Projeto sem camadas.');
  if (!Array.isArray(data.frames) || !data.frames.length) throw new Error('Projeto sem frames.');
  // Migração: projeto antigo não tem groups (nem groupId nas camadas) →
  // groups: [] e groupId: null. Grupo duplicado/sem id é descartado e
  // groupId apontando para grupo inexistente vira null.
  const groups = [];
  const groupIds = new Set();
  if (Array.isArray(data.groups)) {
    for (const g of data.groups) {
      if (!g || typeof g !== 'object' || !g.id) continue;
      const id = String(g.id);
      if (groupIds.has(id)) continue;
      groupIds.add(id);
      groups.push({
        id,
        name: String(g.name || `Grupo ${groups.length + 1}`),
        visible: g.visible !== false,
        opacity: clampOpacity(g.opacity ?? 1),
        collapsed: Boolean(g.collapsed),
      });
    }
  }
  const layers = data.layers.map((l, i) => ({
    id: String(l.id || uid('layer')),
    name: String(l.name || `Camada ${i + 1}`),
    visible: l.visible !== false,
    locked: Boolean(l.locked),
    opacity: Math.max(0, Math.min(1, Number(l.opacity ?? 1))),
    groupId: l.groupId != null && groupIds.has(String(l.groupId)) ? String(l.groupId) : null,
    // Migração: projeto antigo não tem blend → 'normal'; inválido idem.
    blend: normalizeBlendMode(l.blend),
  }));
  const frames = data.frames.map((f) => {
    const cells = {};
    for (const l of layers) {
      const raw = Array.isArray(f.cells?.[l.id]) ? f.cells[l.id] : [];
      const arr = emptyCells(width, height);
      // normalizeCellHex preserva '#rrggbbaa' (normalizeHex cortaria o
      // alpha) e é cacheado: projeto grande repete poucas cores.
      for (let i = 0; i < Math.min(raw.length, arr.length); i++) {
        arr[i] = normalizeCellHex(raw[i]);
      }
      cells[l.id] = arr;
    }
    return { id: String(f.id || uid('frame')), durationMs: clampInt(f.durationMs ?? 125, 10, 10000), cells };
  });
  const base = createProject({ width, height, styleId: data.styleId, mode: data.mode, name: data.name });
  return {
    ...base,
    name: String(data.name || 'Sem título'),
    mode: data.mode || 'free',
    styleId: data.styleId || base.styleId,
    width, height,
    fps: clampInt(data.fps ?? 8, 1, 60),
    palette: (Array.isArray(data.palette) ? data.palette.map(normalizeHex).filter(Boolean) : base.palette),
    colorHistory: (Array.isArray(data.colorHistory) ? data.colorHistory.map(normalizeHex).filter(Boolean) : []),
    layers, groups,
    // Migração: projeto antigo não tem references → [].
    references: (Array.isArray(data.references) ? data.references : [])
      .map(sanitizeReference).filter(Boolean),
    frames,
    film: data.film ?? null,
    tilemap: data.tilemap ?? null,
    activeFrame: clampInt(data.activeFrame ?? 0, 0, frames.length - 1),
    activeLayerId: layers.some((l) => l.id === data.activeLayerId) ? data.activeLayerId : layers[layers.length - 1].id,
    settings: { ...base.settings, ...(data.settings || {}) },
  };
}
