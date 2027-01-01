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
// - Referências de personagem: project.references = [referência de
//   consistency.js (createReference), opcionalmente com buffer/width/
//   height do frame de origem para validateConsistency]. Também aditivo:
//   projeto antigo sem references abre com references: [].
import { styleById, normalizeHex, blendHex } from './color.js';

let counter = 0;
export function uid(prefix = 'id') {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}
export const emptyCells = (w, h) => new Array(w * h).fill(null);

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
    frames,
    activeFrame: 0,
    activeLayerId: layer.id,
    settings: {
      brushSize: style.brush, dither: style.dither,
      symmetryH: false, symmetryV: false, onion: true, loop: true,
    },
  };
}
export function makeLayer(name, groupId = null) {
  return { id: uid('layer'), name, visible: true, locked: false, opacity: 1, groupId: groupId ?? null };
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
  const copy = { ...src, id: uid('layer'), name: `${src.name} cópia` };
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
// Mescla a camada no vizinho de baixo (todos os frames), respeitando opacidade.
export function mergeLayerDown(project, layerId) {
  const i = project.layers.findIndex((l) => l.id === layerId);
  if (i <= 0) return false;
  const top = project.layers[i], bottom = project.layers[i - 1];
  for (const f of project.frames) {
    const tc = f.cells[top.id] || [], bc = f.cells[bottom.id] || emptyCells(project.width, project.height);
    for (let p = 0; p < bc.length; p++) {
      if (tc[p]) bc[p] = blendHex(bc[p], tc[p], top.opacity);
    }
    f.cells[bottom.id] = bc;
    delete f.cells[top.id];
  }
  project.layers.splice(i, 1);
  project.activeLayerId = bottom.id;
  return true;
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
// Achata um frame em Array de hex|null (camadas visíveis, com opacidade).
// Grupo invisível esconde as camadas dele; opacidade efetiva da camada
// é layer.opacity × group.opacity. groupId apontando para grupo que não
// existe (arquivo editado à mão) é tratado como "sem grupo".
// Limitação do buffer hex|null (sem canal alfa): camada semitransparente
// sobre transparente sai opaca (blendHex devolve a cor de cima), igual
// ao comportamento que já existia só com opacidade de camada.
export function compositeFrame(project, frameIndex) {
  const frame = project.frames[frameIndex];
  const out = emptyCells(project.width, project.height);
  if (!frame) return out;
  const groupsById = new Map((Array.isArray(project.groups) ? project.groups : [])
    .map((g) => [g.id, g]));
  for (const layer of project.layers) {
    if (!layer.visible) continue;
    const group = layer.groupId ? groupsById.get(layer.groupId) : null;
    if (group && group.visible === false) continue;
    const opacity = clampOpacity(layer.opacity ?? 1) * (group ? clampOpacity(group.opacity ?? 1) : 1);
    if (opacity <= 0) continue;
    const cells = frame.cells[layer.id];
    if (!cells) continue;
    for (let i = 0; i < out.length; i++) {
      if (cells[i]) out[i] = blendHex(out[i], cells[i], opacity);
    }
  }
  return out;
}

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
    out.buffer = ref.buffer.map((c) => (c ? normalizeHex(c) : null));
  }
  return out;
}
export function serializeProject(project) {
  // Normaliza sem mutar: projeto em memória anterior aos grupos sai já
  // com groups: [] e groupId: null em cada camada; idem references: [].
  return JSON.stringify({
    ...project,
    groups: Array.isArray(project.groups) ? project.groups : [],
    references: (Array.isArray(project.references) ? project.references : [])
      .map(sanitizeReference).filter(Boolean),
    layers: project.layers.map((l) => ({ ...l, groupId: l.groupId ?? null })),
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
  }));
  const frames = data.frames.map((f) => {
    const cells = {};
    for (const l of layers) {
      const raw = Array.isArray(f.cells?.[l.id]) ? f.cells[l.id] : [];
      const arr = emptyCells(width, height);
      for (let i = 0; i < Math.min(raw.length, arr.length); i++) {
        arr[i] = raw[i] ? normalizeHex(raw[i]) : null;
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
    activeFrame: clampInt(data.activeFrame ?? 0, 0, frames.length - 1),
    activeLayerId: layers.some((l) => l.id === data.activeLayerId) ? data.activeLayerId : layers[layers.length - 1].id,
    settings: { ...base.settings, ...(data.settings || {}) },
  };
}
