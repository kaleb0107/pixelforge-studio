// Modelo de dados do projeto + serialização. Puro (sem DOM).
//
// Modelo (documentado em docs/ARCHITECTURE.md):
// - Camadas são COMPARTILHADAS entre frames: project.layers é a pilha
//   (índice 0 = fundo). Cada frame guarda os pixels de cada camada em
//   frame.cells[layerId] = Array(width*height) de '#rrggbb' ou null.
// - Criar/excluir/reordenar camada afeta todos os frames; desenhar afeta
//   só o frame ativo. Duplicar camada copia os pixels de todos os frames.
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
    frames,
    activeFrame: 0,
    activeLayerId: layer.id,
    settings: {
      brushSize: style.brush, dither: style.dither,
      symmetryH: false, symmetryV: false, onion: true, loop: true,
    },
  };
}
export function makeLayer(name) {
  return { id: uid('layer'), name, visible: true, locked: false, opacity: 1 };
}
function clampInt(v, mn, mx) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(mn, Math.min(mx, n)) : mn;
}

// ---- Camadas ----
export function addLayer(project, name) {
  const layer = makeLayer(name || `Camada ${project.layers.length + 1}`);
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
export function compositeFrame(project, frameIndex) {
  const frame = project.frames[frameIndex];
  const out = emptyCells(project.width, project.height);
  if (!frame) return out;
  for (const layer of project.layers) {
    if (!layer.visible) continue;
    const cells = frame.cells[layer.id];
    if (!cells) continue;
    for (let i = 0; i < out.length; i++) {
      if (cells[i]) out[i] = blendHex(out[i], cells[i], layer.opacity);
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
export function serializeProject(project) {
  return JSON.stringify(project);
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
  const layers = data.layers.map((l, i) => ({
    id: String(l.id || uid('layer')),
    name: String(l.name || `Camada ${i + 1}`),
    visible: l.visible !== false,
    locked: Boolean(l.locked),
    opacity: Math.max(0, Math.min(1, Number(l.opacity ?? 1))),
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
    layers, frames,
    activeFrame: clampInt(data.activeFrame ?? 0, 0, frames.length - 1),
    activeLayerId: layers.some((l) => l.id === data.activeLayerId) ? data.activeLayerId : layers[layers.length - 1].id,
    settings: { ...base.settings, ...(data.settings || {}) },
  };
}
