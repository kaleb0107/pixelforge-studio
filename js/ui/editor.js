// PixelForge Studio — UI do editor.
// Buffers de pixels (arrays hex|null no projeto) são a fonte da verdade;
// o canvas é só visualização (nada de ler pixel de volta do canvas).
import {
  createProject, serializeProject, deserializeProject, addLayer, deleteLayer,
  duplicateLayer, moveLayer, mergeLayerDown, addFrame, duplicateFrame,
  deleteFrame, moveFrame, compositeFrame, resizeProject, emptyCells,
} from '../core/project.js';
import { STYLES, styleById, normalizeHex, blendHex, paletteToGPL, parseGPL, paletteToJSON, parsePaletteJSON } from '../core/color.js';
import { floodFill } from '../core/floodfill.js';
import { linePoints, rectPoints, ellipsePoints, brushPoints, symmetryPoints } from '../core/draw.js';
import { spritesheetLayout, spritesheetMetadata } from '../core/spritesheet.js';
import { encodeGIF } from '../core/gif.js';
import { photoToPixels } from '../core/dither.js';
import { History, makePixelPatch, applyRect } from '../core/history.js';
import { saveAutosave, loadAutosave, clearAutosave, loadAiConfig, saveAiConfig, clearAiConfig } from './storage.js';
import { aiConfigProblem, generateImage } from './ai.js';

const $ = (id) => document.getElementById(id);
const MODES = {
  'game-asset': { mode: 'game-asset', width: 64, height: 64, styleId: '16bit-rpg', frames: 1, name: 'Novo asset' },
  animation: { mode: 'animation', width: 48, height: 48, styleId: '16bit-rpg', frames: 4, name: 'Nova animação' },
  cinematic: { mode: 'cinematic', width: 256, height: 144, styleId: 'cinematic', frames: 4, name: 'Nova cena' },
  free: { mode: 'free', width: 128, height: 128, styleId: 'cozy', frames: 1, name: 'Tela livre' },
};

const state = {
  project: null,
  tool: 'pencil',
  primary: '#e8b44a',
  secondary: '#1a1c2c',
  brushSize: 1,
  brushOpacity: 1,
  view: { scale: 8, ox: 0, oy: 0 },
  history: new History(),
  playing: false,
  playTimer: null,
  selection: null, // {x,y,w,h}
  dirty: true,
  version: 0, // invalida caches (onion, miniaturas)
  photo: null, // {bitmap, result}
  cinePlaying: false,
};

const icon = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const TOOLS = [
  { id: 'pencil', label: 'Pincel (B)', svg: icon('<path d="M17 3l4 4L8 20l-5 1 1-5z"/>') },
  { id: 'eraser', label: 'Borracha (E)', svg: icon('<path d="M7 21h13M5 15l9-10 5 5-8 8H7z"/>') },
  { id: 'dither', label: 'Pincel dithering (D)', svg: icon('<rect x="4" y="4" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/><rect x="13" y="4" width="7" height="7" stroke-dasharray="2 2"/><rect x="4" y="13" width="7" height="7" stroke-dasharray="2 2"/>') },
  { id: 'line', label: 'Linha (L)', svg: icon('<path d="M4 20L20 4"/>') },
  { id: 'rect', label: 'Retângulo (R)', svg: icon('<rect x="4" y="6" width="16" height="12"/>') },
  { id: 'rect-fill', label: 'Retângulo preenchido (Shift+R)', svg: icon('<rect x="4" y="6" width="16" height="12" fill="currentColor"/>') },
  { id: 'ellipse', label: 'Elipse (O)', svg: icon('<ellipse cx="12" cy="12" rx="9" ry="6"/>') },
  { id: 'ellipse-fill', label: 'Elipse preenchida (Shift+O)', svg: icon('<ellipse cx="12" cy="12" rx="9" ry="6" fill="currentColor"/>') },
  { id: 'bucket', label: 'Balde de tinta (G)', svg: icon('<path d="M5 11l7-7 7 7-7 7z"/><path d="M19 15c1.5 2 1.5 4 0 5-1.5-1-1.5-3 0-5z"/>') },
  { id: 'picker', label: 'Conta-gotas (I)', svg: icon('<path d="M14 4l6 6-9 9H5v-6z"/><path d="M12 6l6 6"/>') },
  { id: 'select', label: 'Seleção e mover (M)', svg: icon('<rect x="4" y="4" width="16" height="16" stroke-dasharray="4 3"/><path d="M12 8v8M8 12h8"/>') },
  { id: 'pan', label: 'Mover tela (H ou espaço)', svg: icon('<path d="M12 3v18M3 12h18M12 3l-3 3m3-3l3 3M12 21l-3-3m3 3l3-3M3 12l3-3m-3 3l3 3M21 12l-3-3m3 3l-3 3"/>') },
];

// ---------- utilidades ----------
function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const slug = (name) => (name || 'pixelforge').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pixelforge';
function activeLayer() { return state.project.layers.find((l) => l.id === state.project.activeLayerId); }
function activeCells() {
  const p = state.project;
  const frame = p.frames[p.activeFrame];
  if (!frame.cells[p.activeLayerId]) frame.cells[p.activeLayerId] = emptyCells(p.width, p.height);
  return frame.cells[p.activeLayerId];
}
function markDirty(structural = false) {
  state.dirty = true;
  state.version++;
  scheduleAutosave();
  if (structural) { renderLayers(); renderTimeline(); }
  updateUndoButtons();
}

// ---------- autosave ----------
let autosaveTimer = null;
function scheduleAutosave() {
  if (!state.project) return;
  $('autosave-status').textContent = 'Salvando…';
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(flushAutosave, 600);
}
async function flushAutosave() {
  if (!state.project) return;
  await saveAutosave(serializeProject(state.project));
  $('autosave-status').textContent = `Salvo no aparelho ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.project) flushAutosave();
});

// ---------- histórico ----------
function snapshotEntry(beforeJson) {
  return { type: 'snapshot', before: beforeJson, after: serializeProject(state.project) };
}
function structuralChange(fn) {
  const before = serializeProject(state.project);
  const result = fn();
  if (result !== false) {
    state.history.push(snapshotEntry(before));
    markDirty(true);
    syncControlsFromProject();
  }
  return result;
}
function applyHistoryEntry(entry, direction) {
  if (!entry) return;
  const p = state.project;
  if (entry.type === 'snapshot') {
    state.project = deserializeProject(direction === 'undo' ? entry.before : entry.after);
  } else {
    const frame = p.frames.find((f) => f.id === entry.frameId);
    if (frame?.cells[entry.layerId]) {
      applyRect(frame.cells[entry.layerId], p.width, entry.rect, direction === 'undo' ? entry.before : entry.after);
      p.activeFrame = p.frames.indexOf(frame);
      p.activeLayerId = entry.layerId;
    }
  }
  markDirty(true);
  syncControlsFromProject();
}
function updateUndoButtons() {
  $('undo-btn').disabled = !state.history.canUndo;
  $('redo-btn').disabled = !state.history.canRedo;
}

// ---------- tema ----------
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('pf:theme', theme);
  $('home-theme').textContent = theme === 'dark' ? 'Tema claro' : 'Tema escuro';
  state.dirty = true;
}
setTheme(localStorage.getItem('pf:theme') || 'dark');
$('home-theme').addEventListener('click', () =>
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('theme-btn').addEventListener('click', () =>
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

// ---------- tela inicial ----------
function fillStyleSelect(select) {
  select.innerHTML = STYLES.map((s) => `<option value="${s.id}">${s.name} — ${s.width}×${s.height}</option>`).join('');
}
fillStyleSelect($('custom-style'));
fillStyleSelect($('style-select'));

document.querySelectorAll('.mode-card').forEach((card) => {
  card.addEventListener('click', () => openEditor(createProject(MODES[card.dataset.mode])));
});
$('custom-create').addEventListener('click', () => {
  openEditor(createProject({
    mode: 'free',
    width: Number($('custom-w').value) || 64,
    height: Number($('custom-h').value) || 64,
    styleId: $('custom-style').value,
    name: 'Projeto personalizado',
  }));
});
async function openProjectFile(file, errorEl) {
  try {
    const project = deserializeProject(await file.text());
    openEditor(project);
  } catch (err) {
    if (errorEl) errorEl.textContent = `Não abriu: ${err.message}`;
    else alert(`Não abriu: ${err.message}`);
  }
}
$('home-open').addEventListener('change', (e) => {
  if (e.target.files[0]) openProjectFile(e.target.files[0], $('home-error'));
  e.target.value = '';
});
loadAutosave().then((json) => {
  if (!json) return;
  try {
    const p = deserializeProject(json);
    $('resume-info').textContent = `“${p.name}” — ${p.width}×${p.height}, ${p.frames.length} frame(s), ${p.layers.length} camada(s).`;
    $('resume-box').hidden = false;
    $('resume-btn').onclick = () => openEditor(p);
    $('resume-discard').onclick = async () => { await clearAutosave(); $('resume-box').hidden = true; };
  } catch { /* autosave corrompido: ignora e começa limpo */ }
});
$('back-home').addEventListener('click', async () => {
  stopPlayback();
  await flushAutosave();
  $('editor').hidden = true;
  $('home').hidden = false;
  location.reload(); // recarrega limpo e mostra o "continuar editando"
});

function openEditor(project) {
  state.project = project;
  state.history.clear();
  state.selection = null;
  $('home').hidden = true;
  $('editor').hidden = false;
  syncControlsFromProject();
  renderLayers();
  renderTimeline();
  renderPalette();
  fitView();
  markDirty();
  if (project.mode === 'cinematic') switchTab('cine');
}

// ---------- controles / sincronização ----------
function syncControlsFromProject() {
  const p = state.project;
  if (!p) return;
  $('project-name').value = p.name;
  $('style-select').value = p.styleId;
  $('fps-input').value = p.fps;
  $('frame-duration').value = p.frames[p.activeFrame]?.durationMs ?? 125;
  $('loop-toggle').checked = p.settings.loop !== false;
  $('onion-toggle').checked = p.settings.onion !== false;
  $('sym-h').checked = Boolean(p.settings.symmetryH);
  $('sym-v').checked = Boolean(p.settings.symmetryV);
  state.brushSize = p.settings.brushSize || 1;
  $('brush-size').value = state.brushSize;
  $('brush-size-label').textContent = state.brushSize;
  const style = styleById(p.styleId);
  $('style-info').textContent = `${style.name}: tamanho sugerido ${style.width}×${style.height}, dithering ${style.dither}, pincel ${style.brush}. Trocar o estilo troca a paleta (o desenho não muda).`;
  updateColorUI();
  updateUndoButtons();
}
$('project-name').addEventListener('input', (e) => {
  state.project.name = e.target.value;
  scheduleAutosave();
});
$('save-btn').addEventListener('click', () => {
  download(new Blob([serializeProject(state.project)], { type: 'application/json' }),
    `${slug(state.project.name)}.pixelforge.json`);
});
$('open-file').addEventListener('change', (e) => {
  if (e.target.files[0]) openProjectFile(e.target.files[0], null);
  e.target.value = '';
});
$('undo-btn').addEventListener('click', () => applyHistoryEntry(state.history.undo(), 'undo'));
$('redo-btn').addEventListener('click', () => applyHistoryEntry(state.history.redo(), 'redo'));

// ---------- cor / paleta ----------
function setPrimary(hex, record = true) {
  const normalized = normalizeHex(hex);
  if (!normalized) return;
  state.primary = normalized;
  if (record && state.project) {
    const hist = state.project.colorHistory.filter((c) => c !== normalized);
    hist.unshift(normalized);
    state.project.colorHistory = hist.slice(0, 24);
    renderColorHistory();
    scheduleAutosave();
  }
  updateColorUI();
}
function updateColorUI() {
  $('swatch-primary').style.background = state.primary;
  $('swatch-secondary').style.background = state.secondary;
  $('color-input').value = state.primary;
  $('color2-input').value = state.secondary;
  document.querySelectorAll('#palette .swatch').forEach((el) => {
    el.classList.toggle('active', el.dataset.color === state.primary);
  });
}
$('color-input').addEventListener('input', (e) => setPrimary(e.target.value));
$('color2-input').addEventListener('input', (e) => { state.secondary = e.target.value; updateColorUI(); });
function swapColors() {
  [state.primary, state.secondary] = [state.secondary, state.primary];
  updateColorUI();
}
$('swatch-primary').addEventListener('click', swapColors);
$('swatch-secondary').addEventListener('click', swapColors);

function swatchEl(color, title) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.dataset.color = color;
  b.style.background = color;
  b.title = title || color;
  b.addEventListener('click', () => setPrimary(color));
  b.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    state.secondary = color;
    updateColorUI();
  });
  return b;
}
function renderPalette() {
  const box = $('palette');
  box.innerHTML = '';
  for (const color of state.project.palette) box.appendChild(swatchEl(color, `${color} (clique direito = secundária)`));
  renderColorHistory();
  updateColorUI();
}
function renderColorHistory() {
  const box = $('color-history');
  box.innerHTML = '';
  for (const color of state.project.colorHistory) box.appendChild(swatchEl(color));
  if (!state.project.colorHistory.length) box.innerHTML = '<span class="hint">Nenhuma ainda.</span>';
}
$('style-select').addEventListener('change', (e) => {
  const style = styleById(e.target.value);
  state.project.styleId = style.id;
  state.project.palette = [...style.palette];
  state.project.settings.dither = style.dither;
  $('photo-dither').value = style.dither === 'none' ? 'none' : style.dither;
  renderPalette();
  syncControlsFromProject();
  scheduleAutosave();
});
$('palette-add').addEventListener('click', () => {
  if (!state.project.palette.includes(state.primary)) {
    state.project.palette.push(state.primary);
    renderPalette();
    scheduleAutosave();
  }
});
$('palette-export-gpl').addEventListener('click', () =>
  download(new Blob([paletteToGPL(state.project.palette, state.project.name)], { type: 'text/plain' }), `${slug(state.project.name)}.gpl`));
$('palette-export-json').addEventListener('click', () =>
  download(new Blob([paletteToJSON(state.project.palette, state.project.name)], { type: 'application/json' }), `${slug(state.project.name)}-paleta.json`));
$('palette-import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    state.project.palette = file.name.endsWith('.gpl') ? parseGPL(text) : parsePaletteJSON(text);
    renderPalette();
    scheduleAutosave();
  } catch (err) {
    alert(`Paleta não importada: ${err.message}`);
  }
});
$('brush-size').addEventListener('input', (e) => {
  state.brushSize = Number(e.target.value);
  $('brush-size-label').textContent = state.brushSize;
  if (state.project) state.project.settings.brushSize = state.brushSize;
});
$('brush-opacity').addEventListener('input', (e) => {
  state.brushOpacity = Number(e.target.value) / 100;
  $('brush-opacity-label').textContent = `${e.target.value}%`;
});
$('sym-h').addEventListener('change', (e) => { state.project.settings.symmetryH = e.target.checked; scheduleAutosave(); });
$('sym-v').addEventListener('change', (e) => { state.project.settings.symmetryV = e.target.checked; scheduleAutosave(); });

// ---------- abas / gavetas mobile ----------
function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-page').forEach((pg) => { pg.hidden = pg.dataset.page !== name; });
  if (name === 'cine') drawCine(0);
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
document.querySelectorAll('#mobile-bar button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.open;
    if (target === 'tools') {
      $('toolbar').classList.toggle('open');
      $('side-panel').classList.remove('open');
    } else {
      switchTab(target);
      $('side-panel').classList.toggle('open');
      $('toolbar').classList.remove('open');
    }
  });
});

// ---------- ferramentas (barra) ----------
const toolbar = $('toolbar');
for (const tool of TOOLS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tool-btn';
  b.dataset.tool = tool.id;
  b.title = tool.label;
  b.setAttribute('aria-label', tool.label);
  b.innerHTML = tool.svg;
  b.addEventListener('click', () => {
    setTool(tool.id);
    $('toolbar').classList.remove('open');
  });
  toolbar.appendChild(b);
}
function setTool(id) {
  state.tool = id;
  document.querySelectorAll('.tool-btn').forEach((b) => b.classList.toggle('active', b.dataset.tool === id));
}
setTool('pencil');

// ---------- camadas ----------
const eyeSvg = icon('<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>');
const lockSvg = icon('<rect x="5" y="11" width="14" height="9"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>');
function renderLayers() {
  const p = state.project;
  if (!p) return;
  const list = $('layer-list');
  list.innerHTML = '';
  for (const layer of p.layers) {
    const row = document.createElement('div');
    row.className = `layer-row${layer.id === p.activeLayerId ? ' active' : ''}`;
    const eye = document.createElement('button');
    eye.type = 'button'; eye.className = `icon-btn${layer.visible ? ' on' : ''}`;
    eye.title = layer.visible ? 'Ocultar camada' : 'Mostrar camada';
    eye.innerHTML = eyeSvg;
    eye.addEventListener('click', () => { layer.visible = !layer.visible; markDirty(true); });
    const lock = document.createElement('button');
    lock.type = 'button'; lock.className = `icon-btn${layer.locked ? ' on' : ''}`;
    lock.title = layer.locked ? 'Desbloquear camada' : 'Bloquear camada';
    lock.innerHTML = lockSvg;
    lock.addEventListener('click', () => { layer.locked = !layer.locked; markDirty(true); });
    const name = document.createElement('input');
    name.className = 'layer-name'; name.value = layer.name; name.setAttribute('aria-label', 'Nome da camada');
    name.addEventListener('change', () => { layer.name = name.value || layer.name; scheduleAutosave(); });
    name.addEventListener('click', () => { p.activeLayerId = layer.id; renderLayers(); });
    const opacity = document.createElement('input');
    opacity.type = 'range'; opacity.min = 0; opacity.max = 100;
    opacity.value = Math.round(layer.opacity * 100);
    opacity.className = 'layer-opacity'; opacity.title = 'Opacidade da camada';
    opacity.addEventListener('input', () => { layer.opacity = Number(opacity.value) / 100; state.dirty = true; scheduleAutosave(); });
    const up = document.createElement('button');
    up.type = 'button'; up.className = 'icon-btn'; up.textContent = '↑'; up.title = 'Subir camada';
    up.addEventListener('click', () => structuralChange(() => moveLayer(p, layer.id, 1)));
    const down = document.createElement('button');
    down.type = 'button'; down.className = 'icon-btn'; down.textContent = '↓'; down.title = 'Descer camada';
    down.addEventListener('click', () => structuralChange(() => moveLayer(p, layer.id, -1)));
    row.addEventListener('click', (e) => {
      if (e.target === row) { p.activeLayerId = layer.id; renderLayers(); }
    });
    row.append(eye, lock, name, opacity, up, down);
    list.appendChild(row);
  }
}
$('layer-add').addEventListener('click', () => structuralChange(() => { addLayer(state.project); return true; }));
$('layer-dup').addEventListener('click', () => structuralChange(() => Boolean(duplicateLayer(state.project, state.project.activeLayerId))));
$('layer-merge').addEventListener('click', () => {
  if (!structuralChange(() => mergeLayerDown(state.project, state.project.activeLayerId))) {
    alert('A camada de baixo não existe: nada para mesclar.');
  }
});
$('layer-del').addEventListener('click', () => {
  if (!structuralChange(() => deleteLayer(state.project, state.project.activeLayerId))) {
    alert('O projeto precisa de pelo menos uma camada.');
  }
});

// ---------- timeline / animação ----------
function frameThumbCanvas(index) {
  const p = state.project;
  const scale = Math.max(1, Math.floor(48 / Math.max(p.width, p.height)) || 1);
  const c = document.createElement('canvas');
  c.width = p.width * scale; c.height = p.height * scale;
  const ctx = c.getContext('2d');
  const cells = compositeFrame(p, index);
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    const color = cells[y * p.width + x];
    if (color) { ctx.fillStyle = color; ctx.fillRect(x * scale, y * scale, scale, scale); }
  }
  return c;
}
function renderTimeline() {
  const p = state.project;
  if (!p) return;
  const strip = $('frame-strip');
  strip.innerHTML = '';
  p.frames.forEach((frame, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `frame-thumb${i === p.activeFrame ? ' active' : ''}`;
    b.title = `Frame ${i + 1} — ${frame.durationMs} ms`;
    b.appendChild(frameThumbCanvas(i));
    const label = document.createElement('span');
    label.textContent = String(i + 1);
    b.appendChild(label);
    b.addEventListener('click', () => {
      p.activeFrame = i;
      $('frame-duration').value = frame.durationMs;
      state.dirty = true;
      renderTimeline();
    });
    strip.appendChild(b);
  });
}
$('frame-add').addEventListener('click', () => structuralChange(() => { addFrame(state.project); return true; }));
$('frame-dup').addEventListener('click', () => structuralChange(() => Boolean(duplicateFrame(state.project))));
$('frame-del').addEventListener('click', () => {
  if (!structuralChange(() => deleteFrame(state.project))) alert('A animação precisa de pelo menos um frame.');
});
$('frame-left').addEventListener('click', () => structuralChange(() => moveFrame(state.project, state.project.activeFrame, -1)));
$('frame-right').addEventListener('click', () => structuralChange(() => moveFrame(state.project, state.project.activeFrame, 1)));
$('fps-input').addEventListener('change', (e) => {
  const fps = Math.max(1, Math.min(60, Number(e.target.value) || 8));
  state.project.fps = fps;
  e.target.value = fps;
  scheduleAutosave();
});
$('frame-duration').addEventListener('change', (e) => {
  const ms = Math.max(10, Math.min(10000, Number(e.target.value) || 125));
  state.project.frames[state.project.activeFrame].durationMs = ms;
  e.target.value = ms;
  renderTimeline();
  scheduleAutosave();
});
$('loop-toggle').addEventListener('change', (e) => { state.project.settings.loop = e.target.checked; scheduleAutosave(); });
$('onion-toggle').addEventListener('change', (e) => {
  state.project.settings.onion = e.target.checked;
  state.dirty = true;
  scheduleAutosave();
});
function stopPlayback() {
  state.playing = false;
  clearTimeout(state.playTimer);
  $('play-btn').textContent = 'Reproduzir';
}
$('play-btn').addEventListener('click', () => {
  if (state.playing) { stopPlayback(); return; }
  const p = state.project;
  if (p.frames.length < 2) { alert('Adicione pelo menos 2 frames para reproduzir.'); return; }
  state.playing = true;
  $('play-btn').textContent = 'Pausar';
  const step = () => {
    if (!state.playing) return;
    const frame = p.frames[p.activeFrame];
    const ms = frame.durationMs || Math.round(1000 / p.fps);
    state.playTimer = setTimeout(() => {
      if (p.activeFrame >= p.frames.length - 1) {
        if (!p.settings.loop) { stopPlayback(); return; }
        p.activeFrame = 0;
      } else p.activeFrame++;
      state.dirty = true;
      renderTimeline();
      step();
    }, ms);
  };
  step();
});

// ---------- render do palco (rAF + dirty flag) ----------
const stage = $('stage');
const stageCtx = stage.getContext('2d');
let onionCache = { key: '', prev: null, next: null };

function fitView() {
  const p = state.project;
  if (!p) return;
  const wrap = $('stage-wrap');
  const w = wrap.clientWidth || 600;
  const h = (wrap.clientHeight || 500) - 44;
  const scale = Math.max(1, Math.floor(Math.min(w / p.width, h / p.height)));
  state.view.scale = scale;
  state.view.ox = Math.round((w - p.width * scale) / 2);
  state.view.oy = Math.round((h - p.height * scale) / 2);
  $('zoom-label').textContent = `${scale * 100}%`;
  state.dirty = true;
}
function setZoom(scale, cx, cy) {
  const v = state.view;
  const next = Math.max(1, Math.min(64, Math.round(scale)));
  if (cx !== undefined) {
    // Mantém o pixel sob o cursor/dedo parado.
    v.ox = Math.round(cx - (cx - v.ox) * (next / v.scale));
    v.oy = Math.round(cy - (cy - v.oy) * (next / v.scale));
  }
  v.scale = next;
  $('zoom-label').textContent = `${next * 100}%`;
  state.dirty = true;
}
$('zoom-in').addEventListener('click', () => setZoom(state.view.scale + 1));
$('zoom-out').addEventListener('click', () => setZoom(state.view.scale - 1));
$('zoom-fit').addEventListener('click', fitView);
$('grid-toggle').addEventListener('change', () => { state.dirty = true; });
window.addEventListener('resize', () => { state.dirty = true; });

function drawCells(ctx, cells, width, height, alpha = 1, tint = null) {
  const { scale, ox, oy } = state.view;
  ctx.globalAlpha = alpha;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = cells[y * width + x];
      if (!color) continue;
      ctx.fillStyle = tint || color;
      ctx.fillRect(ox + x * scale, oy + y * scale, scale, scale);
    }
  }
  ctx.globalAlpha = 1;
}
let shapePreview = null; // {points, color}
function renderStage() {
  const p = state.project;
  if (!p || $('editor').hidden) return;
  const dpr = window.devicePixelRatio || 1;
  const w = stage.clientWidth, h = stage.clientHeight;
  if (stage.width !== Math.round(w * dpr) || stage.height !== Math.round(h * dpr)) {
    stage.width = Math.round(w * dpr);
    stage.height = Math.round(h * dpr);
  }
  const ctx = stageCtx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  const styles = getComputedStyle(document.documentElement);
  ctx.fillStyle = styles.getPropertyValue('--stage');
  ctx.fillRect(0, 0, w, h);
  const { scale, ox, oy } = state.view;
  // tabuleiro de transparência
  const ca = styles.getPropertyValue('--checker-a');
  const cb = styles.getPropertyValue('--checker-b');
  const cell = Math.max(4, scale);
  for (let y = 0; y < p.height * scale; y += cell) {
    for (let x = 0; x < p.width * scale; x += cell) {
      ctx.fillStyle = ((x / cell + y / cell) % 2 === 0) ? ca : cb;
      ctx.fillRect(ox + x, oy + y, Math.min(cell, p.width * scale - x), Math.min(cell, p.height * scale - y));
    }
  }
  // onion skin (cache por versão)
  if (p.settings.onion && !state.playing && p.frames.length > 1) {
    const key = `${state.version}:${p.activeFrame}`;
    if (onionCache.key !== key) {
      onionCache = {
        key,
        prev: p.activeFrame > 0 ? compositeFrame(p, p.activeFrame - 1) : null,
        next: p.activeFrame < p.frames.length - 1 ? compositeFrame(p, p.activeFrame + 1) : null,
      };
    }
    if (onionCache.prev) drawCells(ctx, onionCache.prev, p.width, p.height, 0.35, '#c94a4a');
    if (onionCache.next) drawCells(ctx, onionCache.next, p.width, p.height, 0.35, '#3e7cb1');
  }
  // camadas do frame atual
  const frame = p.frames[p.activeFrame];
  for (const layer of p.layers) {
    if (!layer.visible) continue;
    const cells = frame.cells[layer.id];
    if (cells) drawCells(ctx, cells, p.width, p.height, layer.opacity);
  }
  if (shapePreview) {
    for (const [x, y, color] of shapePreview.points) {
      ctx.fillStyle = color || shapePreview.color || state.primary;
      if (x >= 0 && y >= 0 && x < p.width && y < p.height) {
        ctx.fillRect(ox + x * scale, oy + y * scale, scale, scale);
      }
    }
  }
  if ($('grid-toggle').checked && scale >= 4) {
    ctx.strokeStyle = 'rgba(128,128,128,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= p.width; x++) { ctx.moveTo(ox + x * scale + 0.5, oy); ctx.lineTo(ox + x * scale + 0.5, oy + p.height * scale); }
    for (let y = 0; y <= p.height; y++) { ctx.moveTo(ox, oy + y * scale + 0.5); ctx.lineTo(ox + p.width * scale, oy + y * scale + 0.5); }
    ctx.stroke();
  }
  if (state.selection) {
    const s = state.selection;
    ctx.strokeStyle = '#e8b44a';
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox + s.x * scale, oy + s.y * scale, s.w * scale, s.h * scale);
    ctx.setLineDash([]);
  }
}
(function renderLoop() {
  requestAnimationFrame(renderLoop);
  if (state.dirty) {
    state.dirty = false;
    renderStage();
  }
})();

// ---------- ponteiro / desenho ----------
const pointers = new Map();
let stroke = null; // {tool, before, visited:Set, start, last, moving, floatData, pinch}
let spaceDown = false;

function eventPixel(e) {
  const rect = stage.getBoundingClientRect();
  const cx = e.clientX - rect.left;
  const cy = e.clientY - rect.top;
  return {
    cx, cy,
    x: Math.floor((cx - state.view.ox) / state.view.scale),
    y: Math.floor((cy - state.view.oy) / state.view.scale),
  };
}
function inBounds(x, y) {
  const p = state.project;
  return x >= 0 && y >= 0 && x < p.width && y < p.height;
}
function paintAt(x, y, color) {
  const p = state.project;
  const cells = activeCells();
  let pts = brushPoints(x, y, state.brushSize);
  pts = symmetryPoints(pts, p.width, p.height, p.settings.symmetryH, p.settings.symmetryV);
  for (const [px, py] of pts) {
    if (!inBounds(px, py)) continue;
    const i = py * p.width + px;
    if (state.tool === 'dither') {
      const c = (px + py) % 2 === 0 ? state.primary : state.secondary;
      if (stroke.visited.has(i)) continue;
      stroke.visited.add(i);
      cells[i] = state.brushOpacity >= 1 ? c : blendHex(cells[i], c, state.brushOpacity);
    } else if (color === null) {
      cells[i] = null;
    } else {
      // Opacidade do pincel não acumula no mesmo traço.
      if (stroke.visited.has(i)) continue;
      stroke.visited.add(i);
      cells[i] = state.brushOpacity >= 1 ? color : blendHex(cells[i], color, state.brushOpacity);
    }
  }
  state.dirty = true;
}
function shapePointsFor(tool, a, b) {
  if (tool === 'line') return linePoints(a.x, a.y, b.x, b.y);
  if (tool === 'rect' || tool === 'rect-fill') return rectPoints(a.x, a.y, b.x, b.y, tool === 'rect-fill');
  return ellipsePoints(a.x, a.y, b.x, b.y, tool === 'ellipse-fill');
}
function beginStroke(e, pos) {
  const p = state.project;
  const layer = activeLayer();
  const tool = spaceDown || e.button === 1 ? 'pan' : state.tool;
  stroke = {
    tool, start: pos, last: pos, visited: new Set(),
    before: [...activeCells()], frameId: p.frames[p.activeFrame].id, layerId: p.activeLayerId,
    panStart: { ox: state.view.ox, oy: state.view.oy, cx: pos.cx, cy: pos.cy },
    movingSelection: false, floatData: null,
  };
  if (tool === 'pan') return;
  if (tool === 'picker') {
    // Conta-gotas lê a composição (o que você vê), de cima para baixo.
    const cells = compositeFrame(p, p.activeFrame);
    if (inBounds(pos.x, pos.y) && cells[pos.y * p.width + pos.x]) {
      setPrimary(cells[pos.y * p.width + pos.x]);
    }
    stroke = null;
    return;
  }
  if (layer.locked) {
    alert(`A camada “${layer.name}” está bloqueada. Desbloqueie no painel Camadas para desenhar.`);
    stroke = null;
    return;
  }
  if (tool === 'pencil' || tool === 'dither') paintAt(pos.x, pos.y, state.primary);
  else if (tool === 'eraser') paintAt(pos.x, pos.y, null);
  else if (tool === 'bucket') {
    if (inBounds(pos.x, pos.y)) {
      floodFill(activeCells(), p.width, p.height, pos.x, pos.y, state.primary);
      state.dirty = true;
    }
  } else if (tool === 'select') {
    const s = state.selection;
    if (s && pos.x >= s.x && pos.x < s.x + s.w && pos.y >= s.y && pos.y < s.y + s.h) {
      // Arrastar dentro da seleção move os pixels dela.
      stroke.movingSelection = true;
      stroke.floatData = [];
      const cells = activeCells();
      for (let y = s.y; y < s.y + s.h; y++) {
        for (let x = s.x; x < s.x + s.w; x++) {
          stroke.floatData.push(cells[y * p.width + x]);
          cells[y * p.width + x] = null;
        }
      }
      stroke.floatOrigin = { x: s.x, y: s.y };
    }
  }
}
function moveStroke(pos) {
  if (!stroke) return;
  const p = state.project;
  if (stroke.tool === 'pan') {
    state.view.ox = stroke.panStart.ox + (pos.cx - stroke.panStart.cx);
    state.view.oy = stroke.panStart.oy + (pos.cy - stroke.panStart.cy);
    state.dirty = true;
    return;
  }
  if (stroke.tool === 'pencil' || stroke.tool === 'dither' || stroke.tool === 'eraser') {
    // Interpola entre eventos: traço rápido não deixa buraco.
    const color = stroke.tool === 'eraser' ? null : state.primary;
    for (const [x, y] of linePoints(stroke.last.x, stroke.last.y, pos.x, pos.y)) paintAt(x, y, color);
  } else if (['line', 'rect', 'rect-fill', 'ellipse', 'ellipse-fill'].includes(stroke.tool)) {
    let pts = shapePointsFor(stroke.tool, stroke.start, pos);
    pts = symmetryPoints(pts, p.width, p.height, p.settings.symmetryH, p.settings.symmetryV);
    shapePreview = { points: pts, color: state.primary };
    state.dirty = true;
  } else if (stroke.tool === 'select' && !stroke.movingSelection) {
    const x = Math.min(stroke.start.x, pos.x), y = Math.min(stroke.start.y, pos.y);
    state.selection = {
      x: Math.max(0, x), y: Math.max(0, y),
      w: Math.abs(pos.x - stroke.start.x) + 1, h: Math.abs(pos.y - stroke.start.y) + 1,
    };
    state.dirty = true;
  } else if (stroke.tool === 'select' && stroke.movingSelection) {
    const dx = pos.x - stroke.start.x, dy = pos.y - stroke.start.y;
    state.selection = { ...state.selection, x: stroke.floatOrigin.x + dx, y: stroke.floatOrigin.y + dy };
    // Prévia dos pixels flutuantes
    const pts = [];
    const s = state.selection;
    stroke.floatData.forEach((color, i) => {
      if (!color) return;
      pts.push([s.x + (i % s.w), s.y + Math.floor(i / s.w), color]);
    });
    shapePreview = { points: pts, color: state.primary };
    state.dirty = true;
  }
  stroke.last = pos;
}
function endStroke(commit = true) {
  if (!stroke) return;
  const p = state.project;
  const current = stroke;
  stroke = null;
  shapePreview = null;
  if (current.tool === 'pan') { state.dirty = true; return; }
  const cells = activeCells();
  if (!commit) {
    // Cancelar (pinça, pointercancel): reverte o traço inteiro.
    cells.splice(0, cells.length, ...current.before);
    if (current.movingSelection) state.selection = { ...state.selection, x: current.floatOrigin.x, y: current.floatOrigin.y };
    state.dirty = true;
    return;
  }
  if (['line', 'rect', 'rect-fill', 'ellipse', 'ellipse-fill'].includes(current.tool)) {
    let pts = shapePointsFor(current.tool, current.start, current.last);
    pts = symmetryPoints(pts, p.width, p.height, p.settings.symmetryH, p.settings.symmetryV);
    stroke = { visited: new Set() }; // paintAt usa visited
    for (const [x, y] of pts) {
      if (!inBounds(x, y)) continue;
      const i = y * p.width + x;
      cells[i] = state.brushOpacity >= 1 ? state.primary : blendHex(current.before[i], state.primary, state.brushOpacity);
    }
    stroke = null;
  }
  if (current.tool === 'select' && current.movingSelection) {
    const s = state.selection;
    current.floatData.forEach((color, i) => {
      if (!color) return;
      const x = s.x + (i % s.w), y = s.y + Math.floor(i / s.w);
      if (inBounds(x, y)) cells[y * p.width + x] = color;
    });
  }
  const patch = makePixelPatch(current.frameId, current.layerId, current.before, cells, p.width, p.height);
  if (patch) {
    state.history.push(patch);
    markDirty();
    renderTimeline();
  }
  state.dirty = true;
}

stage.addEventListener('pointerdown', (e) => {
  if (!state.project) return;
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { cx: e.clientX, cy: e.clientY });
  if (pointers.size === 2) {
    // Segundo dedo = pinça: cancela e reverte o traço em andamento.
    endStroke(false);
    const pts = [...pointers.values()];
    stroke = { tool: 'pinch', dist: Math.hypot(pts[0].cx - pts[1].cx, pts[0].cy - pts[1].cy), scale: state.view.scale };
    return;
  }
  if (pointers.size > 2) return;
  e.preventDefault();
  beginStroke(e, eventPixel(e));
});
stage.addEventListener('pointermove', (e) => {
  if (!state.project) return;
  const pos = eventPixel(e);
  $('cursor-pos').textContent = inBounds(pos.x, pos.y) ? `${pos.x}, ${pos.y}` : '';
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { cx: e.clientX, cy: e.clientY });
  if (stroke?.tool === 'pinch' && pointers.size === 2) {
    const pts = [...pointers.values()];
    const rect = stage.getBoundingClientRect();
    const midX = (pts[0].cx + pts[1].cx) / 2 - rect.left;
    const midY = (pts[0].cy + pts[1].cy) / 2 - rect.top;
    const dist = Math.hypot(pts[0].cx - pts[1].cx, pts[0].cy - pts[1].cy);
    if (stroke.dist > 0) setZoom(stroke.scale * (dist / stroke.dist), midX, midY);
    return;
  }
  moveStroke(pos);
});
function pointerEnd(e, commit) {
  pointers.delete(e.pointerId);
  if (stroke?.tool === 'pinch') {
    if (pointers.size < 2) stroke = null;
    return;
  }
  endStroke(commit);
}
stage.addEventListener('pointerup', (e) => pointerEnd(e, true));
stage.addEventListener('pointercancel', (e) => pointerEnd(e, false));
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  const pos = eventPixel(e);
  setZoom(state.view.scale + (e.deltaY < 0 ? 1 : -1), pos.cx, pos.cy);
}, { passive: false });
stage.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- teclado ----------
document.addEventListener('keydown', (e) => {
  if (!state.project || $('editor').hidden) return;
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.code === 'Space') { spaceDown = true; e.preventDefault(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    applyHistoryEntry(e.shiftKey ? state.history.redo() : state.history.undo(), e.shiftKey ? 'redo' : 'undo');
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    applyHistoryEntry(state.history.redo(), 'redo');
    return;
  }
  const key = e.key.toLowerCase();
  const map = {
    b: 'pencil', e: 'eraser', d: 'dither', l: 'line', g: 'bucket',
    i: 'picker', m: 'select', h: 'pan',
    r: e.shiftKey ? 'rect-fill' : 'rect',
    o: e.shiftKey ? 'ellipse-fill' : 'ellipse',
  };
  if (map[key]) setTool(map[key]);
  else if (key === 'x') swapColors();
  else if (key === '[' || key === ']') {
    state.brushSize = Math.max(1, Math.min(16, state.brushSize + (key === ']' ? 1 : -1)));
    $('brush-size').value = state.brushSize;
    $('brush-size-label').textContent = state.brushSize;
  } else if (key === 'escape') {
    state.selection = null;
    state.dirty = true;
  }
});
document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') spaceDown = false;
});

// ---------- foto → pixel ----------
let convertWorker = null;
let convertSeq = 0;
function convertInWorker(rgba, width, height, opts) {
  return new Promise((resolve, reject) => {
    try {
      if (!convertWorker) {
        convertWorker = new Worker(new URL('../workers/convert.worker.js', import.meta.url), { type: 'module' });
      }
    } catch {
      resolve(photoToPixels(rgba, width, height, opts));
      return;
    }
    const id = ++convertSeq;
    const timer = setTimeout(() => {
      cleanup();
      resolve(photoToPixels(rgba, width, height, opts)); // fallback: thread principal
    }, 15000);
    const onMessage = (e) => {
      if (e.data.id !== id) return;
      cleanup();
      if (e.data.ok) resolve(e.data.result);
      else reject(new Error(e.data.error));
    };
    const onError = () => {
      cleanup();
      resolve(photoToPixels(rgba, width, height, opts));
    };
    const cleanup = () => {
      clearTimeout(timer);
      convertWorker.removeEventListener('message', onMessage);
      convertWorker.removeEventListener('error', onError);
    };
    convertWorker.addEventListener('message', onMessage);
    convertWorker.addEventListener('error', onError);
    const buffer = rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + rgba.byteLength);
    convertWorker.postMessage({ id, rgba: buffer, width, height, opts }, [buffer]);
  });
}

async function loadPhotoSource(blob) {
  const bitmap = await createImageBitmap(blob);
  state.photo = { bitmap, result: null };
  const p = state.project;
  // Tamanho alvo inicial: o do projeto, mantendo a proporção da foto.
  const ratio = bitmap.height / bitmap.width;
  $('photo-w').value = p.width;
  $('photo-h').value = Math.max(4, Math.round(p.width * ratio));
  $('photo-controls').hidden = false;
  await refreshPhotoPreview();
}
async function refreshPhotoPreview() {
  if (!state.photo?.bitmap) return;
  const width = Math.max(4, Math.min(512, Number($('photo-w').value) || 64));
  const height = Math.max(4, Math.min(512, Number($('photo-h').value) || 64));
  $('photo-colors-label').textContent = $('photo-colors').value;
  $('photo-contrast-label').textContent = $('photo-contrast').value;
  $('photo-sat-label').textContent = $('photo-sat').value;
  // Reduz à resolução final ANTES de quantizar (rápido e sem travar a UI).
  const tmp = document.createElement('canvas');
  tmp.width = width; tmp.height = height;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.imageSmoothingEnabled = true;
  tctx.drawImage(state.photo.bitmap, 0, 0, width, height);
  const rgba = tctx.getImageData(0, 0, width, height).data;
  $('photo-status').textContent = 'Convertendo…';
  const result = await convertInWorker(rgba, width, height, {
    colors: Number($('photo-colors').value),
    dither: $('photo-dither').value,
    contrast: Number($('photo-contrast').value),
    saturation: Number($('photo-sat').value),
    outline: $('photo-outline').checked,
    refine: $('photo-refine').checked ? 6 : 0,
    fixedPalette: $('photo-use-palette').checked ? state.project.palette : null,
  });
  state.photo.result = { ...result, width, height };
  const preview = $('photo-preview');
  preview.width = width; preview.height = height;
  const pctx = preview.getContext('2d');
  pctx.clearRect(0, 0, width, height);
  result.pixels.forEach((color, i) => {
    if (!color) return;
    pctx.fillStyle = color;
    pctx.fillRect(i % width, Math.floor(i / width), 1, 1);
  });
  $('photo-status').textContent = `${width}×${height}, ${result.palette.length} cores.`;
}
$('photo-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { await loadPhotoSource(file); }
  catch (err) { $('photo-status').textContent = `Não abriu a imagem: ${err.message}`; $('photo-controls').hidden = false; }
});
for (const id of ['photo-w', 'photo-h', 'photo-colors', 'photo-dither', 'photo-contrast',
  'photo-sat', 'photo-outline', 'photo-use-palette', 'photo-refine']) {
  $(id).addEventListener('input', () => refreshPhotoPreview());
}
function applyPixelsAsLayer(pixels, width, height, layerName) {
  const p = state.project;
  structuralChange(() => {
    if ($('photo-resize')?.checked && (width !== p.width || height !== p.height)) {
      resizeProject(p, width, height);
    }
    const layer = addLayer(p, layerName);
    const cells = p.frames[p.activeFrame].cells[layer.id];
    const ox = Math.floor((p.width - width) / 2);
    const oy = Math.floor((p.height - height) / 2);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const color = pixels[y * width + x];
        const tx = ox + x, ty = oy + y;
        if (color && tx >= 0 && ty >= 0 && tx < p.width && ty < p.height) {
          cells[ty * p.width + tx] = color;
        }
      }
    }
    return true;
  });
  fitView();
}
$('photo-apply').addEventListener('click', () => {
  const r = state.photo?.result;
  if (!r) return;
  applyPixelsAsLayer(r.pixels, r.width, r.height, 'Foto convertida');
  $('photo-status').textContent = 'Aplicada como nova camada (desfazer com Ctrl+Z).';
  if (window.innerWidth <= 820) $('side-panel').classList.remove('open');
});

// ---------- painel de IA ----------
function refreshAiStatus(message, kind) {
  const cfg = {
    endpoint: $('ai-endpoint').value.trim(),
    model: $('ai-model').value.trim(),
    apiKey: $('ai-key').value.trim(),
  };
  const problem = aiConfigProblem(cfg);
  const status = $('ai-status');
  status.textContent = message || problem || `Provedor configurado: modelo “${cfg.model}”. Pronto para gerar de verdade.`;
  status.className = `ai-status${kind === 'err' ? ' err' : problem ? '' : ' ok'}`;
  $('ai-generate').disabled = Boolean(problem);
  return cfg;
}
{
  const cfg = loadAiConfig();
  $('ai-endpoint').value = cfg.endpoint || '';
  $('ai-model').value = cfg.model || '';
  $('ai-key').value = cfg.apiKey || '';
  refreshAiStatus();
}
for (const id of ['ai-endpoint', 'ai-model', 'ai-key']) {
  $(id).addEventListener('input', () => refreshAiStatus());
}
$('ai-save').addEventListener('click', () => {
  const cfg = refreshAiStatus();
  saveAiConfig(cfg);
  refreshAiStatus('Configuração salva neste aparelho (localStorage). A chave não sai daqui, exceto para o seu provedor.');
});
$('ai-clear').addEventListener('click', () => {
  clearAiConfig();
  $('ai-key').value = '';
  refreshAiStatus('Chave apagada deste aparelho.');
});
$('ai-generate').addEventListener('click', async () => {
  const cfg = refreshAiStatus();
  const prompt = $('ai-prompt').value.trim();
  if (!prompt) { refreshAiStatus('Escreva um prompt antes de gerar.', 'err'); return; }
  $('ai-generate').disabled = true;
  refreshAiStatus(`Gerando com ${cfg.model}… (chamada real ao provedor)`);
  try {
    const blob = await generateImage(cfg, prompt, $('ai-size').value);
    refreshAiStatus('Imagem recebida. Convertendo para pixel na aba Foto…');
    switchTab('photo');
    await loadPhotoSource(blob);
    refreshAiStatus('Imagem gerada e convertida — confira na aba Foto e aplique como camada.');
  } catch (err) {
    refreshAiStatus(err.message, 'err');
  } finally {
    refreshAiStatus($('ai-status').textContent, $('ai-status').classList.contains('err') ? 'err' : undefined);
  }
});

// ---------- exportações ----------
function cellsToCanvas(cells, width, height, scale = 1) {
  const c = document.createElement('canvas');
  c.width = width * scale; c.height = height * scale;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const color = cells[y * width + x];
    if (color) { ctx.fillStyle = color; ctx.fillRect(x * scale, y * scale, scale, scale); }
  }
  return c;
}
const canvasBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
$('export-png').addEventListener('click', async () => {
  const p = state.project;
  const scale = Math.max(1, Math.min(32, Number($('export-png-scale').value) || 1));
  const canvas = cellsToCanvas(compositeFrame(p, p.activeFrame), p.width, p.height, scale);
  download(await canvasBlob(canvas), `${slug(p.name)}-frame${p.activeFrame + 1}.png`);
  $('export-status').textContent = `PNG ${canvas.width}×${canvas.height} baixado.`;
});
$('export-sheet').addEventListener('click', async () => {
  const p = state.project;
  const scale = Math.max(1, Math.min(16, Number($('sheet-scale').value) || 1));
  const opts = {
    columns: Math.max(1, Number($('sheet-cols').value) || 1),
    spacing: Math.max(0, Number($('sheet-spacing').value) || 0),
    padding: Math.max(0, Number($('sheet-padding').value) || 0),
  };
  const layout = spritesheetLayout(p.width, p.height, p.frames.length, opts);
  if (layout.width * scale > 4096 || layout.height * scale > 4096) {
    $('export-status').textContent = `Spritesheet ficaria ${layout.width * scale}×${layout.height * scale} — acima do limite seguro de 4096×4096. Reduza escala/colunas.`;
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = layout.width * scale;
  canvas.height = layout.height * scale;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  layout.frames.forEach((f, i) => {
    const frameCanvas = cellsToCanvas(compositeFrame(p, i), p.width, p.height, scale);
    ctx.drawImage(frameCanvas, f.x * scale, f.y * scale);
  });
  const meta = spritesheetMetadata(p, layout, { ...opts, imageName: `${slug(p.name)}-spritesheet.png` });
  download(await canvasBlob(canvas), `${slug(p.name)}-spritesheet.png`);
  download(new Blob([JSON.stringify(meta, null, 2)], { type: 'application/json' }), `${slug(p.name)}-spritesheet.json`);
  $('export-status').textContent = `Spritesheet ${canvas.width}×${canvas.height} + JSON de metadados baixados.`;
});
$('export-gif').addEventListener('click', () => {
  const p = state.project;
  const scale = Math.max(1, Math.min(16, Number($('gif-scale').value) || 1));
  try {
    const frames = p.frames.map((frame, i) => ({
      pixels: compositeFrame(p, i),
      durationMs: frame.durationMs || Math.round(1000 / p.fps),
    }));
    const gif = encodeGIF(frames, p.width, p.height, { scale, loop: p.settings.loop !== false });
    download(new Blob([gif], { type: 'image/gif' }), `${slug(p.name)}.gif`);
    $('export-status').textContent = `GIF ${p.width * scale}×${p.height * scale}, ${p.frames.length} frame(s), baixado.`;
  } catch (err) {
    $('export-status').textContent = `GIF falhou: ${err.message}`;
  }
});
// WebM só aparece se o navegador confirmar suporte de verdade.
const webmType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  .find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
if (webmType) $('export-webm').hidden = false;
$('export-webm').addEventListener('click', async () => {
  const p = state.project;
  const scale = Math.max(1, Math.min(8, Number($('gif-scale').value) || 2));
  const canvas = document.createElement('canvas');
  canvas.width = p.width * scale;
  canvas.height = p.height * scale;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const stream = canvas.captureStream(0);
  const recorder = new MediaRecorder(stream, { mimeType: webmType });
  const chunks = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const done = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start();
  $('export-status').textContent = 'Gravando WebM em tempo real…';
  for (let i = 0; i < p.frames.length; i++) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(cellsToCanvas(compositeFrame(p, i), p.width, p.height, scale), 0, 0);
    stream.getVideoTracks()[0].requestFrame?.();
    await new Promise((r) => setTimeout(r, p.frames[i].durationMs || Math.round(1000 / p.fps)));
  }
  recorder.stop();
  await done;
  download(new Blob(chunks, { type: 'video/webm' }), `${slug(p.name)}.webm`);
  $('export-status').textContent = 'WebM baixado.';
});

// ---------- prévia cinematic (parallax + câmera) ----------
function drawCine(t) {
  const p = state.project;
  if (!p) return;
  const canvas = $('cine-canvas');
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#101216';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const parallax = Number($('cine-parallax').value) / 100;
  const zoom = Number($('cine-zoom').value) / 100;
  $('cine-parallax-label').textContent = `${$('cine-parallax').value}%`;
  $('cine-zoom-label').textContent = `${$('cine-zoom').value}%`;
  // Câmera: pan senoidal + zoom; camadas do fundo deslocam menos.
  const camX = Math.sin(t * Math.PI * 2) * canvas.width * 0.08;
  const baseScale = Math.max(canvas.width / p.width, canvas.height / p.height) * zoom;
  const frame = p.frames[p.activeFrame];
  p.layers.forEach((layer, li) => {
    if (!layer.visible) return;
    const cells = frame.cells[layer.id];
    if (!cells) return;
    const depth = p.layers.length <= 1 ? 1 : li / (p.layers.length - 1);
    const offsetX = (canvas.width - p.width * baseScale) / 2 - camX * (0.25 + depth * parallax);
    const offsetY = (canvas.height - p.height * baseScale) / 2;
    ctx.globalAlpha = layer.opacity;
    for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
      const color = cells[y * p.width + x];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(offsetX + x * baseScale, offsetY + y * baseScale, Math.ceil(baseScale), Math.ceil(baseScale));
    }
    ctx.globalAlpha = 1;
  });
}
for (const id of ['cine-parallax', 'cine-zoom']) {
  $(id).addEventListener('input', () => drawCine(0));
}
$('cine-play').addEventListener('click', () => {
  if (state.cinePlaying) {
    state.cinePlaying = false;
    $('cine-play').textContent = 'Reproduzir câmera';
    return;
  }
  state.cinePlaying = true;
  $('cine-play').textContent = 'Parar câmera';
  const p = state.project;
  const start = performance.now();
  const totalMs = p.frames.reduce((s, f) => s + (f.durationMs || 125), 0) || 1000;
  let lastFrame = -1;
  const tick = (now) => {
    if (!state.cinePlaying) return;
    const elapsed = (now - start) % totalMs;
    let acc = 0, idx = 0;
    for (let i = 0; i < p.frames.length; i++) {
      acc += p.frames[i].durationMs || 125;
      if (elapsed < acc) { idx = i; break; }
      idx = i;
    }
    if (idx !== lastFrame) {
      lastFrame = idx;
      p.activeFrame = idx;
      state.dirty = true;
      renderTimeline();
    }
    drawCine(elapsed / totalMs);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
