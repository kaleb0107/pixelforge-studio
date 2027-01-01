// PixelForge Studio — UI do editor.
// Buffers de pixels (arrays hex|null no projeto) são a fonte da verdade;
// o canvas é só visualização (nada de ler pixel de volta do canvas).
import {
  createProject, serializeProject, deserializeProject, addLayer, deleteLayer,
  duplicateLayer, moveLayer, mergeLayerDown, addFrame, duplicateFrame,
  deleteFrame, moveFrame, compositeFrame, resizeProject, emptyCells,
  addGroup, deleteGroup, updateGroup, assignLayerToGroup, getGroup, uid,
  BLEND_MODES, normalizeBlendMode, setLayerBlend,
} from '../core/project.js';
import {
  flipBuffer, rotateSelection, lassoMask, moveSelection, patternAt, PATTERNS,
  outlineBuffer, shadeColor, lightenColor, serializeSelection, pasteClipboard,
  scaleBufferNearest, cropBuffer, maskFromRect, selectionBounds,
} from '../core/transform.js';
import { processImage, PROCESSING_PRESETS } from '../core/processing.js';
import { createReference, promptFromReference, validateConsistency, paletteFromBuffer } from '../core/consistency.js';
import { generateProceduralAnimation, validateFrames } from '../core/animation-assist.js';
import { STYLES, styleById, normalizeHex, rgbToHex, paletteToGPL, parseGPL, paletteToJSON, parsePaletteJSON } from '../core/color.js';
import { floodFill } from '../core/floodfill.js';
import { linePoints, rectPoints, ellipsePoints, brushPoints, symmetryPoints } from '../core/draw.js';
import { spritesheetLayout, spritesheetMetadata } from '../core/spritesheet.js';
import { encodeGIF } from '../core/gif.js';
import { History, makePixelPatch, applyRect } from '../core/history.js';
import { saveAutosave, loadAutosave, clearAutosave, loadAiConfig, saveAiConfig, clearAiConfig } from './storage.js';
import { aiConfigProblem, generateImage, POLLINATIONS_INFO } from './ai.js';
import { mountCinematic } from './cinematic.js';
import { mountTilemap } from './tilemap.js';
import { mountProTools } from './protools.js';
import { mountGifImport } from './gif-import.js';
import { mountColorPanel } from './color-panel.js';
import { migrateFilm } from '../core/cinematic.js';
import { serializeTilemap, deserializeTilemap } from '../core/tilemap.js';
import { clampExportScale } from '../core/export-guard.js';
import { patchWebMDuration } from '../core/webm.js';
import { exportWebMOffline, webCodecsSupported, acquireWakeLock } from './video-export.js';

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
  selection: null, // {x,y,w,h} caixa da seleção
  selectionMask: null, // Array<boolean> w*h (laço/retângulo) ou null
  clipboard: null, // {width,height,pixels} interno da seleção
  pattern: 'xadrez',
  aiRawPrompt: false, // prompt veio de referência (já tem diretivas)
  aiLastSeed: null,
  dirty: true,
  version: 0, // invalida caches (onion, miniaturas)
  photo: null, // {bitmap, result}
  mounts: {}, // cinematic/tilemap/protools/gif (0.3.0)
  colorPanel: null, // painel de cores (aba Cor)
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
  { id: 'pattern', label: 'Pincel de padrão (P) — só pinta onde o padrão manda; botão direito = cor secundária', svg: icon('<rect x="3" y="3" width="8" height="8" fill="currentColor"/><rect x="13" y="3" width="8" height="8"/><rect x="3" y="13" width="8" height="8"/><rect x="13" y="13" width="8" height="8" fill="currentColor"/>') },
  { id: 'outline', label: 'Contorno (C) — clique aplica contorno da cor primária ao redor do desenho da camada', svg: icon('<rect x="7" y="7" width="10" height="10" fill="currentColor"/><path d="M4 4h16v16H4z" stroke-dasharray="3 2"/>') },
  { id: 'shade', label: 'Escurecer (J) — 1 passo por pixel por traço', svg: icon('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>') },
  { id: 'lighten', label: 'Clarear (Shift+J) — 1 passo por pixel por traço', svg: icon('<circle cx="12" cy="12" r="5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.5 4.5l2 2M17.5 17.5l2 2M19.5 4.5l-2 2M6.5 17.5l-2 2"/>') },
  { id: 'lasso', label: 'Laço (Shift+L) — desenhe o polígono; arrastar dentro move a seleção', svg: icon('<path d="M12 3a7 6 0 1 0 7 6c0 2-1 3-3 3l-4 1-1 5" stroke-dasharray="3 2"/><circle cx="11" cy="21" r="1.6"/>') },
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
  $('autosave-status').textContent = `Salvo ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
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
  state.selectionMask = null;
  $('home').hidden = true;
  $('editor').hidden = false;
  syncControlsFromProject();
  $('ai-style').value = project.styleId;
  renderLayers();
  renderTimeline();
  renderPalette();
  fitView();
  refreshMounts();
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
  $('canvas-w').value = p.width;
  $('canvas-h').value = p.height;
  renderGroups();
  renderReferences();
  updateSelectionInfo();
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
// Cor atual (primary) e anterior (secondary) podem ser '#rrggbbaa':
// normalizeHex cuida do RGB e o alpha é preservado aqui, para o
// pincel/balde/dithering pintarem translúcido de verdade.
function normalizeColor(hex) {
  const text = String(hex ?? '').trim().toLowerCase();
  const expanded = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.test(text)
    ? `#${[...text.slice(1)].map((c) => c + c).join('')}` : text;
  // normalizeHex só entende #rrggbb: o alpha entra depois, pelo sufixo.
  const base = normalizeHex(/^#[0-9a-f]{8}$/.test(expanded) ? expanded.slice(0, 7) : expanded);
  if (!base) return null;
  if (base.length === 9) return base.endsWith('ff') ? base.slice(0, 7) : base;
  const alpha = /^#[0-9a-f]{6}([0-9a-f]{2})$/.exec(expanded)?.[1];
  return alpha && alpha !== 'ff' ? base + alpha : base;
}
function setPrimary(hex, record = true) {
  const normalized = normalizeColor(hex);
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
function setSecondary(hex) {
  const normalized = normalizeColor(hex);
  if (!normalized) return;
  state.secondary = normalized;
  updateColorUI();
}
function updateColorUI() {
  $('swatch-primary').style.setProperty('--c', state.primary);
  $('swatch-secondary').style.setProperty('--c', state.secondary);
  document.querySelectorAll('#palette .swatch').forEach((el) => {
    el.classList.toggle('active', el.dataset.color === state.primary);
  });
  state.colorPanel?.refresh();
  drawPatternPreview();
}
function swapColors() {
  [state.primary, state.secondary] = [state.secondary, state.primary];
  updateColorUI();
}
$('swatch-primary').addEventListener('click', swapColors);
$('swatch-secondary').addEventListener('click', swapColors);

function swatchEl(color, title) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch cp-checker';
  b.dataset.color = color;
  b.style.setProperty('--c', color);
  b.title = title || color;
  b.setAttribute('aria-label', `Aplicar cor ${color}`);
  b.addEventListener('click', () => setPrimary(color));
  b.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    setSecondary(color);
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
  download(new Blob([paletteToGPL(state.project.palette.map((c) => c.slice(0, 7)), state.project.name)], { type: 'text/plain' }), `${slug(state.project.name)}.gpl`));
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
state.colorPanel = mountColorPanel($('color-panel-root'), {
  getPrimary: () => state.primary,
  getSecondary: () => state.secondary,
  setPrimary,
  setSecondary,
  swap: swapColors,
  getPalette: () => state.project?.palette || [],
  setPalette: (colors) => {
    if (!state.project || !colors?.length) return;
    state.project.palette = [...colors];
    renderPalette();
    scheduleAutosave();
  },
  addToPalette: (colors) => {
    if (!state.project) return 0;
    const fresh = colors.map(normalizeColor).filter((c) => c && !state.project.palette.includes(c));
    if (fresh.length) {
      state.project.palette.push(...fresh);
      renderPalette();
      scheduleAutosave();
    }
    return fresh.length;
  },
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
function drawPatternPreview() {
  const canvas = $('pattern-preview');
  const ctx = canvas.getContext('2d');
  const pat = PATTERNS[state.pattern];
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!pat) return;
  const cell = Math.floor(32 / Math.max(pat.width, pat.height)) || 4;
  ctx.fillStyle = state.primary;
  for (let y = 0; y * cell < 32; y++) {
    for (let x = 0; x * cell < 32; x++) {
      if (patternAt(state.pattern, x, y)) ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
}
drawPatternPreview();
$('pattern-select').addEventListener('change', (e) => {
  state.pattern = e.target.value;
  drawPatternPreview();
  setTool('pattern');
});
$('sym-h').addEventListener('change', (e) => { state.project.settings.symmetryH = e.target.checked; scheduleAutosave(); });
$('sym-v').addEventListener('change', (e) => { state.project.settings.symmetryV = e.target.checked; scheduleAutosave(); });

// ---------- abas / gavetas mobile ----------
function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-page').forEach((pg) => { pg.hidden = pg.dataset.page !== name; });
  if (name === 'cine') state.mounts.cinematic?.refresh?.();
  if (name === 'map') state.mounts.tilemap?.refresh?.();
  if (name === 'pro') state.mounts.protools?.refresh?.();
  if (name === 'studio' && state.project) { renderGroups(); renderReferences(); updateSelectionInfo(); }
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
    const blend = document.createElement('select');
    blend.className = 'layer-blend'; blend.title = 'Modo de mesclagem da camada';
    blend.setAttribute('aria-label', 'Modo de mesclagem da camada');
    const blendLabels = { normal: 'Normal', multiply: 'Multiplicar', screen: 'Tela', overlay: 'Sobrepor' };
    for (const mode of BLEND_MODES) {
      const option = document.createElement('option');
      option.value = mode; option.textContent = blendLabels[mode] || mode;
      blend.appendChild(option);
    }
    blend.value = normalizeBlendMode(layer.blend);
    blend.addEventListener('change', () => {
      if (setLayerBlend(p, layer.id, blend.value)) markDirty(true);
    });
    const up = document.createElement('button');
    up.type = 'button'; up.className = 'icon-btn'; up.textContent = '↑'; up.title = 'Subir camada';
    up.addEventListener('click', () => structuralChange(() => moveLayer(p, layer.id, 1)));
    const down = document.createElement('button');
    down.type = 'button'; down.className = 'icon-btn'; down.textContent = '↓'; down.title = 'Descer camada';
    down.addEventListener('click', () => structuralChange(() => moveLayer(p, layer.id, -1)));
    row.addEventListener('click', (e) => {
      if (e.target === row) { p.activeLayerId = layer.id; renderLayers(); }
    });
    const group = getGroup(p, layer.groupId);
    if (group) {
      const chip = document.createElement('span');
      chip.className = 'layer-group-chip';
      chip.textContent = group.name;
      chip.title = `Grupo: ${group.name}`;
      row.append(eye, lock, name, chip, blend, opacity, up, down);
    } else {
      row.append(eye, lock, name, blend, opacity, up, down);
    }
    list.appendChild(row);
  }
  renderGroups();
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
let lassoPreview = null; // [[x,y],...] em coordenadas do canvas (float)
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
  // camadas do frame atual; com algum blend não-normal visível, o
  // palco mostra o composite do core (mesma matemática do export)
  const frame = p.frames[p.activeFrame];
  const hasBlend = p.layers.some((layer) => layer.visible
    && normalizeBlendMode(layer.blend) !== 'normal'
    && !(getGroup(p, layer.groupId)?.visible === false));
  if (hasBlend) {
    drawCells(ctx, compositeFrame(p, p.activeFrame), p.width, p.height, 1);
  } else {
    for (const layer of p.layers) {
      if (!layer.visible) continue;
      const group = getGroup(p, layer.groupId);
      if (group && group.visible === false) continue;
      const cells = frame.cells[layer.id];
      if (cells) drawCells(ctx, cells, p.width, p.height, layer.opacity * (group ? group.opacity : 1));
    }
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
  if (state.selectionMask) {
    ctx.fillStyle = 'rgba(232,180,74,0.28)';
    for (let y = 0; y < p.height; y++) {
      for (let x = 0; x < p.width; x++) {
        if (state.selectionMask[y * p.width + x]) ctx.fillRect(ox + x * scale, oy + y * scale, scale, scale);
      }
    }
  }
  if (state.selection) {
    const s = state.selection;
    ctx.strokeStyle = '#e8b44a';
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox + s.x * scale, oy + s.y * scale, s.w * scale, s.h * scale);
    ctx.setLineDash([]);
  }
  if (lassoPreview && lassoPreview.length > 1) {
    ctx.strokeStyle = '#e8b44a';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    lassoPreview.forEach(([px, py], i) => {
      const cx = ox + px * scale, cy = oy + py * scale;
      if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
    });
    ctx.closePath();
    ctx.stroke();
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
// Ferramentas de cor (shade/lighten) só entendem #rrggbb: célula com
// alpha entra pelo RGB e o alpha é recolocado depois. Já a mistura do
// pincel (opacidade < 100%) compõe com alpha de verdade: a cor de cima
// entra com alpha próprio × opacidade do pincel, sobre a de baixo.
const rgbPart = (hex) => (hex && hex.length === 9 ? hex.slice(0, 7) : hex);
const alphaSuffix = (hex) => (hex && hex.length === 9 ? hex.slice(7) : '');
const parseCell = (hex) => {
  if (!hex) return null;
  const n = parseInt(hex.slice(1, 7), 16);
  return {
    r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255,
    a: hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1,
  };
};
function blendCellHex(bottom, top, brushAlpha) {
  const t = parseCell(top);
  if (!t) return bottom;
  const ta = t.a * brushAlpha;
  if (ta <= 0) return bottom;
  const b = parseCell(bottom) || { r: 0, g: 0, b: 0, a: 0 };
  const outA = ta + b.a * (1 - ta);
  if (outA <= 0) return null;
  const mix = (tc, bc) => (tc * ta + bc * b.a * (1 - ta)) / outA;
  const hex = rgbToHex(mix(t.r, b.r), mix(t.g, b.g), mix(t.b, b.b));
  if (outA >= 0.999) return hex;
  return hex + Math.round(outA * 255).toString(16).padStart(2, '0');
}
function floodFillAlpha(cells, width, height, x, y, color) {
  const target = cells[y * width + x] ?? null;
  if (target === color) return;
  const stack = [[x, y]];
  const seen = new Uint8Array(width * height);
  while (stack.length) {
    const [cx, cy] = stack.pop();
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
    const i = cy * width + cx;
    if (seen[i] || (cells[i] ?? null) !== target) continue;
    seen[i] = 1;
    cells[i] = color;
    stack.push([cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]);
  }
}
function paintAt(x, y, color) {
  const p = state.project;
  const cells = activeCells();
  let pts = brushPoints(x, y, state.brushSize);
  pts = symmetryPoints(pts, p.width, p.height, p.settings.symmetryH, p.settings.symmetryV);
  for (const [px, py] of pts) {
    if (!inBounds(px, py)) continue;
    const i = py * p.width + px;
    if (state.tool === 'pattern') {
      // Só pinta onde o padrão manda (coordenadas globais: sem costura).
      if (!patternAt(state.pattern, px, py)) continue;
      if (stroke.visited.has(i)) continue;
      stroke.visited.add(i);
      const c = stroke.button === 2 ? state.secondary : state.primary;
      cells[i] = state.brushOpacity >= 1 ? c : blendCellHex(cells[i], c, state.brushOpacity);
    } else if (state.tool === 'shade' || state.tool === 'lighten') {
      // 1 passo por pixel por traço: visited impede acumular no arrasto.
      if (stroke.visited.has(i) || !cells[i]) continue;
      stroke.visited.add(i);
      cells[i] = (state.tool === 'shade' ? shadeColor(rgbPart(cells[i]), 1) : lightenColor(rgbPart(cells[i]), 1)) + alphaSuffix(cells[i]);
    } else if (state.tool === 'dither') {
      const c = (px + py) % 2 === 0 ? state.primary : state.secondary;
      if (stroke.visited.has(i)) continue;
      stroke.visited.add(i);
      cells[i] = state.brushOpacity >= 1 ? c : blendCellHex(cells[i], c, state.brushOpacity);
    } else if (color === null) {
      cells[i] = null;
    } else {
      // Opacidade do pincel não acumula no mesmo traço.
      if (stroke.visited.has(i)) continue;
      stroke.visited.add(i);
      cells[i] = state.brushOpacity >= 1 ? color : blendCellHex(cells[i], color, state.brushOpacity);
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
    tool, start: pos, last: pos, visited: new Set(), button: e.button,
    before: [...activeCells()], frameId: p.frames[p.activeFrame].id, layerId: p.activeLayerId,
    panStart: { ox: state.view.ox, oy: state.view.oy, cx: pos.cx, cy: pos.cy },
    movingSelection: false, floatData: null, moveMask: null, lassoPoints: null,
    prevSelection: state.selection ? { ...state.selection } : null,
    prevMask: state.selectionMask ? [...state.selectionMask] : null,
  };
  if (tool === 'pan') return;
  if (tool === 'picker') {
    // Conta-gotas lê a composição (o que você vê), de cima para baixo.
    const cells = compositeFrame(p, p.activeFrame);
    if (inBounds(pos.x, pos.y) && cells[pos.y * p.width + pos.x]) {
      // Conta-gotas pega a cor inteira, alpha incluído (#rrggbbaa).
      setPrimary(cells[pos.y * p.width + pos.x]);
    }
    stroke = null;
    return;
  }
  if (tool === 'select' || tool === 'lasso') {
    // Arrastar dentro da seleção (máscara) move os pixels dela;
    // fora dela, select desenha retângulo novo e lasso desenha polígono.
    const mask = currentMask();
    const inside = mask && inBounds(pos.x, pos.y) && mask[pos.y * p.width + pos.x];
    if (inside) {
      if (layer.locked) {
        alert(`A camada “${layer.name}” está bloqueada. Desbloqueie no painel Camadas para mover a seleção.`);
        stroke = null;
        return;
      }
      stroke.movingSelection = true;
      stroke.moveMask = mask;
      stroke.floatOrigin = { ...state.selection };
      const cells = activeCells();
      stroke.floatData = [];
      for (let y = 0; y < p.height; y++) {
        for (let x = 0; x < p.width; x++) {
          const i = y * p.width + x;
          if (mask[i]) {
            if (cells[i]) stroke.floatData.push([x, y, cells[i]]);
            cells[i] = null;
          }
        }
      }
      state.dirty = true;
    } else if (tool === 'lasso') {
      const fx = (pos.cx - state.view.ox) / state.view.scale;
      const fy = (pos.cy - state.view.oy) / state.view.scale;
      stroke.lassoPoints = [[fx, fy]];
      lassoPreview = stroke.lassoPoints;
    }
    return;
  }
  if (layer.locked) {
    alert(`A camada “${layer.name}” está bloqueada. Desbloqueie no painel Camadas para desenhar.`);
    stroke = null;
    return;
  }
  if (tool === 'pencil' || tool === 'dither' || tool === 'pattern'
      || tool === 'shade' || tool === 'lighten') paintAt(pos.x, pos.y, state.primary);
  else if (tool === 'eraser') paintAt(pos.x, pos.y, null);
  else if (tool === 'outline') {
    // Um clique = um contorno (arrastar não engrossa). outlineBuffer só
    // entende #rrggbb: roda com o RGB e recoloca a cor com alpha.
    const cells = activeCells();
    const outlined = outlineBuffer(cells, p.width, p.height, rgbPart(state.primary));
    for (let i = 0; i < cells.length; i++) {
      if (outlined[i] !== cells[i]) outlined[i] = state.primary;
    }
    cells.splice(0, cells.length, ...outlined);
    state.dirty = true;
  } else if (tool === 'bucket') {
    if (inBounds(pos.x, pos.y)) {
      // floodFill do núcleo rejeita #rrggbbaa; com alpha, preenchimento
      // local por igualdade exata da célula (mesma regra 4-direções).
      if (state.primary.length === 9) floodFillAlpha(activeCells(), p.width, p.height, pos.x, pos.y, state.primary);
      else floodFill(activeCells(), p.width, p.height, pos.x, pos.y, state.primary);
      state.dirty = true;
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
  if (['pencil', 'dither', 'eraser', 'pattern', 'shade', 'lighten'].includes(stroke.tool)) {
    // Interpola entre eventos: traço rápido não deixa buraco.
    const color = stroke.tool === 'eraser' ? null : state.primary;
    for (const [x, y] of linePoints(stroke.last.x, stroke.last.y, pos.x, pos.y)) paintAt(x, y, color);
  } else if (['line', 'rect', 'rect-fill', 'ellipse', 'ellipse-fill'].includes(stroke.tool)) {
    let pts = shapePointsFor(stroke.tool, stroke.start, pos);
    pts = symmetryPoints(pts, p.width, p.height, p.settings.symmetryH, p.settings.symmetryV);
    shapePreview = { points: pts, color: state.primary };
    state.dirty = true;
  } else if (stroke.tool === 'lasso' && stroke.lassoPoints) {
    const fx = (pos.cx - state.view.ox) / state.view.scale;
    const fy = (pos.cy - state.view.oy) / state.view.scale;
    const lastPt = stroke.lassoPoints[stroke.lassoPoints.length - 1];
    if (Math.hypot(fx - lastPt[0], fy - lastPt[1]) > 0.4) stroke.lassoPoints.push([fx, fy]);
    lassoPreview = stroke.lassoPoints;
    state.dirty = true;
  } else if (stroke.tool === 'select' && !stroke.movingSelection) {
    const x = Math.min(stroke.start.x, pos.x), y = Math.min(stroke.start.y, pos.y);
    const x1 = Math.min(p.width - 1, Math.max(stroke.start.x, pos.x));
    const y1 = Math.min(p.height - 1, Math.max(stroke.start.y, pos.y));
    state.selection = (x1 < 0 || y1 < 0 || x >= p.width || y >= p.height) ? null : {
      x: Math.max(0, x), y: Math.max(0, y),
      w: x1 - Math.max(0, x) + 1, h: y1 - Math.max(0, y) + 1,
    };
    state.selectionMask = null; // máscara nasce no fim do arrasto
    state.dirty = true;
  } else if ((stroke.tool === 'select' || stroke.tool === 'lasso') && stroke.movingSelection) {
    const dx = pos.x - stroke.start.x, dy = pos.y - stroke.start.y;
    state.selection = { ...stroke.floatOrigin, x: stroke.floatOrigin.x + dx, y: stroke.floatOrigin.y + dy };
    // Prévia dos pixels flutuantes (formato da máscara preservado)
    shapePreview = {
      points: stroke.floatData.map(([x, y, color]) => [x + dx, y + dy, color]),
      color: state.primary,
    };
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
  lassoPreview = null;
  if (current.tool === 'pan') { state.dirty = true; return; }
  const cells = activeCells();
  if (!commit) {
    // Cancelar (pinça, pointercancel): reverte o traço inteiro.
    cells.splice(0, cells.length, ...current.before);
    state.selection = current.prevSelection;
    state.selectionMask = current.prevMask;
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
      cells[i] = state.brushOpacity >= 1 ? state.primary : blendCellHex(current.before[i], state.primary, state.brushOpacity);
    }
    stroke = null;
  }
  if ((current.tool === 'select' || current.tool === 'lasso') && current.movingSelection) {
    const dx = current.last.x - current.start.x;
    const dy = current.last.y - current.start.y;
    const moved = moveSelection(current.before, p.width, p.height, current.moveMask, dx, dy);
    cells.splice(0, cells.length, ...moved.buffer);
    state.selectionMask = moved.mask;
    state.selection = selectionBounds(moved.mask, p.width, p.height);
  } else if (current.tool === 'lasso' && current.lassoPoints) {
    // Soltou: polígono vira seleção com máscara.
    const mask = lassoMask(current.lassoPoints, p.width, p.height);
    const bounds = selectionBounds(mask, p.width, p.height);
    if (bounds) {
      state.selectionMask = mask;
      state.selection = bounds;
    } else {
      state.selection = null;
      state.selectionMask = null;
    }
  } else if (current.tool === 'select' && !current.movingSelection && state.selection) {
    state.selectionMask = maskFromRect(state.selection, p.width, p.height);
  }
  updateSelectionInfo();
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
    if (state.selection) { e.preventDefault(); copySelection(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
    e.preventDefault();
    pasteSelection();
    return;
  }
  const key = e.key.toLowerCase();
  const map = {
    b: 'pencil', e: 'eraser', d: 'dither', g: 'bucket',
    i: 'picker', m: 'select', h: 'pan', p: 'pattern', c: 'outline',
    l: e.shiftKey ? 'lasso' : 'line',
    j: e.shiftKey ? 'lighten' : 'shade',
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
    state.selectionMask = null;
    updateSelectionInfo();
    state.dirty = true;
  }
});
document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') spaceDown = false;
});

// ---------- foto → pixel (pipeline processImage) ----------
let convertWorker = null;
let convertSeq = 0;
let photoSeq = 0;

// Mesma conversão do worker, na thread principal (fallback honesto).
function processOnMainThread(rgba, width, height, config) {
  const { image, palette, stats } = processImage({ data: rgba, width, height }, config);
  const pixels = new Array(image.width * image.height).fill(null);
  for (let i = 0; i < pixels.length; i++) {
    const o = i * 4;
    if (image.data[o + 3] >= 128) pixels[i] = rgbToHex(image.data[o], image.data[o + 1], image.data[o + 2]);
  }
  return {
    pixels, width: image.width, height: image.height, palette,
    stats: { stagesApplied: stats.stagesApplied, grid: stats.grid, before: stats.before, after: stats.after },
  };
}
function processInWorker(rgba, width, height, config) {
  return new Promise((resolve, reject) => {
    try {
      if (!convertWorker) {
        convertWorker = new Worker(new URL('../workers/convert.worker.js', import.meta.url), { type: 'module' });
      }
    } catch {
      resolve(processOnMainThread(rgba, width, height, config));
      return;
    }
    const id = ++convertSeq;
    const timer = setTimeout(() => {
      cleanup();
      resolve(processOnMainThread(rgba, width, height, config)); // fallback
    }, 20000);
    const onMessage = (e) => {
      if (e.data.id !== id) return;
      cleanup();
      if (e.data.ok) resolve(e.data.result);
      else reject(new Error(e.data.error));
    };
    const onError = () => {
      cleanup();
      try { resolve(processOnMainThread(rgba, width, height, config)); }
      catch (err) { reject(err); }
    };
    const cleanup = () => {
      clearTimeout(timer);
      convertWorker.removeEventListener('message', onMessage);
      convertWorker.removeEventListener('error', onError);
    };
    convertWorker.addEventListener('message', onMessage);
    convertWorker.addEventListener('error', onError);
    const buffer = rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + rgba.byteLength);
    convertWorker.postMessage({ id, kind: 'process', rgba: buffer, width, height, config }, [buffer]);
  });
}

const PHOTO_CUSTOM_KEY = 'pf:photo-custom';
const PHOTO_CONTROL_IDS = ['photo-w', 'photo-h', 'photo-colors', 'photo-dither',
  'photo-dither-intensity', 'photo-contrast', 'photo-sat', 'photo-shadow',
  'photo-remove-bg', 'photo-artifacts', 'photo-outline', 'photo-outline-thickness',
  'photo-grid', 'photo-palette-lock'];
function photoConfigFromUI() {
  return {
    width: Math.max(4, Math.min(512, Number($('photo-w').value) || 64)),
    height: Math.max(4, Math.min(512, Number($('photo-h').value) || 64)),
    colors: Number($('photo-colors').value),
    dither: $('photo-dither').value,
    ditherIntensity: Number($('photo-dither-intensity').value) / 100,
    contrast: Number($('photo-contrast').value),
    saturation: Number($('photo-sat').value),
    shadow: Number($('photo-shadow').value),
    removeBackground: $('photo-remove-bg').checked,
    artifacts: $('photo-artifacts').checked,
    outline: $('photo-outline').checked,
    outlineThickness: Math.max(1, Math.min(4, Number($('photo-outline-thickness').value) || 1)),
    outlineColor: state.secondary.slice(0, 7), // pipeline de foto: contorno opaco
    grid: $('photo-grid').checked ? 'auto' : false,
    palette: $('photo-palette-lock').checked ? [...state.project.palette] : null,
  };
}
function applyPhotoConfigToUI(cfg) {
  if (cfg.width) $('photo-w').value = cfg.width;
  if (cfg.height) $('photo-h').value = cfg.height;
  if (cfg.colors) $('photo-colors').value = Math.min(128, cfg.colors);
  if (cfg.dither) $('photo-dither').value = cfg.dither;
  if (cfg.ditherIntensity !== undefined) $('photo-dither-intensity').value = Math.round(cfg.ditherIntensity * 100);
  $('photo-contrast').value = cfg.contrast ?? 0;
  $('photo-sat').value = cfg.saturation ?? 0;
  $('photo-shadow').value = cfg.shadow ?? 0;
  $('photo-remove-bg').checked = Boolean(cfg.removeBackground);
  $('photo-artifacts').checked = Boolean(cfg.artifacts);
  $('photo-outline').checked = Boolean(cfg.outline);
  $('photo-outline-thickness').value = cfg.outlineThickness ?? 1;
  $('photo-grid').checked = Boolean(cfg.grid);
  $('photo-palette-lock').checked = Boolean(cfg.palette);
  syncPhotoLabels();
}
function syncPhotoLabels() {
  $('photo-colors-label').textContent = $('photo-colors').value;
  $('photo-dither-intensity-label').textContent = `${$('photo-dither-intensity').value}%`;
  $('photo-contrast-label').textContent = $('photo-contrast').value;
  $('photo-sat-label').textContent = $('photo-sat').value;
  $('photo-shadow-label').textContent = $('photo-shadow').value;
}
function savePhotoCustom() {
  try {
    const { palette, ...rest } = photoConfigFromUI();
    localStorage.setItem(PHOTO_CUSTOM_KEY, JSON.stringify({ ...rest, paletteLock: Boolean(palette) }));
  } catch { /* localStorage cheio/indisponível: personalizado só não persiste */ }
}
function loadPhotoCustom() {
  try {
    const cfg = JSON.parse(localStorage.getItem(PHOTO_CUSTOM_KEY) || 'null');
    if (cfg) applyPhotoConfigToUI({ ...cfg, palette: cfg.paletteLock ? [1] : null });
  } catch { /* personalizado corrompido: mantém controles atuais */ }
}

async function loadPhotoSource(blob) {
  const bitmap = await createImageBitmap(blob);
  // bitmap original fica guardado e nunca é destruído pelo pipeline.
  state.photo = { bitmap, result: null };
  const preset = PROCESSING_PRESETS[$('photo-preset').value];
  const targetW = preset?.width || state.project.width;
  const ratio = bitmap.height / bitmap.width;
  $('photo-w').value = targetW;
  $('photo-h').value = Math.max(4, Math.min(512, Math.round(targetW * ratio)));
  $('photo-controls').hidden = false;
  await refreshPhotoPreview();
}
const STAGE_LABELS = {
  grid: 'grade', resize: 'redimensionar', removeBackground: 'remover fundo',
  alpha: 'transparência', adjust: 'ajustes', quantize: 'quantizar cores',
  dither: 'dithering', artifacts: 'limpar artefatos', outline: 'contorno',
};
async function refreshPhotoPreview() {
  if (!state.photo?.bitmap) return;
  const seq = ++photoSeq;
  syncPhotoLabels();
  const config = photoConfigFromUI();
  // Fonte limitada a 1024px no lado maior (pipeline rápido); o bitmap
  // original continua intacto para a comparação e novas conversões.
  const bmp = state.photo.bitmap;
  const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const srcW = Math.max(1, Math.round(bmp.width * scale));
  const srcH = Math.max(1, Math.round(bmp.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = srcW; tmp.height = srcH;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.drawImage(bmp, 0, 0, srcW, srcH);
  const rgba = tctx.getImageData(0, 0, srcW, srcH).data;
  $('photo-status').textContent = 'Processando…';
  let result;
  try {
    result = await processInWorker(rgba, srcW, srcH, config);
  } catch (err) {
    if (seq === photoSeq) $('photo-status').textContent = `Pipeline falhou: ${err.message}`;
    return;
  }
  if (seq !== photoSeq) return; // chegou tarde: já há conversão mais nova
  state.photo.result = result;
  // Comparador: original (suave) embaixo, processado (pixelado) recortado.
  const original = $('photo-original');
  original.width = result.width; original.height = result.height;
  const octx = original.getContext('2d');
  octx.imageSmoothingEnabled = true;
  octx.clearRect(0, 0, result.width, result.height);
  octx.drawImage(bmp, 0, 0, result.width, result.height);
  const preview = $('photo-preview');
  preview.width = result.width; preview.height = result.height;
  const pctx = preview.getContext('2d');
  pctx.clearRect(0, 0, result.width, result.height);
  result.pixels.forEach((color, i) => {
    if (!color) return;
    pctx.fillStyle = color;
    pctx.fillRect(i % result.width, Math.floor(i / result.width), 1, 1);
  });
  updateCompareClip();
  const stages = result.stats.stagesApplied.map((s) => STAGE_LABELS[s] || s).join(' → ');
  const gridInfo = result.stats.grid?.cell > 1
    ? ` Grade detectada: célula ${result.stats.grid.cell}px.` : '';
  $('photo-status').textContent =
    `${result.width}×${result.height}, ${result.palette.length} cores. Etapas: ${stages || 'nenhuma'}.${gridInfo}`;
}
function updateCompareClip() {
  const v = Number($('photo-compare-range').value);
  $('photo-preview').style.clipPath = `inset(0 0 0 ${v}%)`;
}
$('photo-compare-range').addEventListener('input', updateCompareClip);
// Controles nascem no preset 16-bit selecionado.
applyPhotoConfigToUI(PROCESSING_PRESETS['16-bit']);
$('photo-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { await loadPhotoSource(file); }
  catch (err) { $('photo-status').textContent = `Não abriu a imagem: ${err.message}`; $('photo-controls').hidden = false; }
});
$('photo-preset').addEventListener('change', (e) => {
  const id = e.target.value;
  if (id === 'custom') {
    loadPhotoCustom();
  } else {
    const preset = PROCESSING_PRESETS[id];
    const ratio = state.photo?.bitmap
      ? state.photo.bitmap.height / state.photo.bitmap.width
      : (Number($('photo-h').value) || 64) / (Number($('photo-w').value) || 64);
    applyPhotoConfigToUI({
      ...preset,
      height: Math.max(4, Math.min(512, Math.round((preset.width || 64) * ratio))),
      palette: $('photo-palette-lock').checked ? [1] : null,
    });
  }
  refreshPhotoPreview();
});
for (const id of PHOTO_CONTROL_IDS) {
  $(id).addEventListener('input', () => {
    // Mexeu na mão = personalizado (salvo neste aparelho).
    if ($('photo-preset').value !== 'custom') $('photo-preset').value = 'custom';
    savePhotoCustom();
    refreshPhotoPreview();
  });
}
function applyPixelsAsLayer(pixels, width, height, layerName) {
  const p = state.project;
  structuralChange(() => {
    if ($('photo-resize')?.checked && (width !== p.width || height !== p.height)) {
      resizeProject(p, width, height);
      state.selection = null;
      state.selectionMask = null;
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
  $('photo-status').textContent = 'Aplicada como nova camada (desfazer com Ctrl+Z). Original continua na comparação.';
  if (window.innerWidth <= 820) $('side-panel').classList.remove('open');
});

// ---------- painel de IA ----------
fillStyleSelect($('ai-style'));
function aiProvider() { return $('ai-provider').value; }
function refreshAiStatus(message, kind) {
  const provider = aiProvider();
  $('ai-custom-fields').hidden = provider !== 'custom';
  const cfg = {
    provider,
    endpoint: $('ai-endpoint').value.trim(),
    model: $('ai-model').value.trim(),
    apiKey: $('ai-key').value.trim(),
  };
  const problem = aiConfigProblem(cfg);
  const status = $('ai-status');
  const ready = provider === 'pollinations'
    ? `Pollinations pronto: grátis, sem chave. ${POLLINATIONS_INFO.logoWarning} ${POLLINATIONS_INFO.rateLimit}`
    : `Provedor próprio configurado: modelo “${cfg.model}”. Pronto para gerar de verdade.`;
  status.textContent = message || problem || ready;
  status.className = `ai-status${kind === 'err' ? ' err' : problem ? '' : ' ok'}`;
  $('ai-generate').disabled = Boolean(problem);
  $('ai-variation').disabled = Boolean(problem);
  return cfg;
}
{
  const cfg = loadAiConfig();
  $('ai-provider').value = cfg.provider === 'custom' ? 'custom' : 'pollinations';
  $('ai-endpoint').value = cfg.endpoint || '';
  $('ai-model').value = cfg.model || '';
  $('ai-key').value = cfg.apiKey || '';
  if (cfg.category) $('ai-category').value = cfg.category;
  refreshAiStatus();
}
for (const id of ['ai-provider', 'ai-endpoint', 'ai-model', 'ai-key']) {
  $(id).addEventListener('input', () => refreshAiStatus());
  $(id).addEventListener('change', () => refreshAiStatus());
}
$('ai-prompt').addEventListener('input', () => { state.aiRawPrompt = false; });
$('ai-save').addEventListener('click', () => {
  const cfg = refreshAiStatus();
  saveAiConfig({ ...cfg, category: $('ai-category').value });
  refreshAiStatus('Configuração salva neste aparelho (localStorage). A chave não sai daqui, exceto para o seu provedor.');
});
$('ai-clear').addEventListener('click', () => {
  clearAiConfig();
  $('ai-key').value = '';
  refreshAiStatus('Chave apagada deste aparelho.');
});
async function runAiGenerate(seedOverride) {
  const cfg = refreshAiStatus();
  const prompt = $('ai-prompt').value.trim();
  if (!prompt) { refreshAiStatus('Escreva um prompt antes de gerar.', 'err'); return; }
  const seedText = seedOverride !== undefined ? String(seedOverride) : $('ai-seed').value.trim();
  const seed = seedText === '' ? undefined : Math.trunc(Number(seedText));
  const [w, h] = $('ai-size').value.split('x').map(Number);
  $('ai-generate').disabled = true;
  $('ai-variation').disabled = true;
  refreshAiStatus(cfg.provider === 'pollinations'
    ? 'Gerando no Pollinations… (pode demorar; limite gratuito ~1 imagem/45s)'
    : `Gerando com ${cfg.model}… (chamada real ao provedor)`);
  try {
    const result = await generateImage({
      provider: cfg.provider,
      prompt,
      rawPrompt: state.aiRawPrompt,
      category: $('ai-category').value,
      style: $('ai-style').value,
      width: w, height: h,
      seed,
      endpoint: cfg.endpoint, model: cfg.model, apiKey: cfg.apiKey,
      cropBorder: $('ai-crop-border').checked,
    });
    state.aiLastSeed = result.seed;
    if (result.seed !== null && result.seed !== undefined) $('ai-seed').value = result.seed;
    const warn = result.warnings?.length ? ` Avisos: ${result.warnings.join(' ')}` : '';
    refreshAiStatus(`Imagem recebida (${result.provider}, seed ${result.seed ?? '—'}). Convertendo na aba Foto…${warn}`);
    switchTab('photo');
    await loadPhotoSource(result.blob);
    refreshAiStatus(`Imagem gerada (seed ${result.seed ?? '—'}) e pronta para processar na aba Foto. Confira e aplique como camada.${warn}`);
  } catch (err) {
    // Erro como veio do provedor; 402/429 mostra a espera informada.
    const wait = err?.retryAfterSeconds != null && !err.message.includes(`${err.retryAfterSeconds}s`)
      ? ` Espere cerca de ${err.retryAfterSeconds}s antes de tentar de novo.` : '';
    refreshAiStatus(`${err.message}${wait}`, 'err');
  } finally {
    const current = $('ai-status').textContent;
    const isErr = $('ai-status').classList.contains('err');
    refreshAiStatus(current, isErr ? 'err' : undefined);
  }
}
$('ai-generate').addEventListener('click', () => runAiGenerate());
$('ai-variation').addEventListener('click', () => {
  // Variação = seed+1, um por clique, sem loop (rate limit respeitado).
  const current = $('ai-seed').value.trim() !== ''
    ? Math.trunc(Number($('ai-seed').value))
    : (state.aiLastSeed ?? Math.floor(Math.random() * 1e9));
  const next = current + 1;
  $('ai-seed').value = next;
  runAiGenerate(next);
});

// ---------- Studio: transformações, grupos, referência, procedural ----------
function currentMask() {
  const p = state.project;
  if (!p || !state.selection) return null;
  if (state.selectionMask && state.selectionMask.length === p.width * p.height) {
    return state.selectionMask;
  }
  return maskFromRect(state.selection, p.width, p.height);
}
function updateSelectionInfo() {
  const el = $('studio-selection-info');
  if (!el) return;
  const s = state.selection;
  el.textContent = s
    ? `Seleção ativa: ${s.w}×${s.h} em (${s.x}, ${s.y})${state.selectionMask ? ' com máscara (laço/forma)' : ''}. Arrastar dentro dela move os pixels.`
    : 'Sem seleção: use M (retângulo) ou Shift+L (laço) no canvas. Arrastar dentro da seleção move os pixels.';
}
function studioStatus(message) { $('studio-status').textContent = message; }
function layerUnlockedOrAlert(action) {
  const layer = activeLayer();
  if (layer?.locked) {
    studioStatus(`A camada “${layer.name}” está bloqueada — desbloqueie para ${action}.`);
    return false;
  }
  return true;
}
// Aplica um buffer novo na camada ativa (frame atual) com histórico.
function applyLayerCells(newCells, message) {
  const p = state.project;
  const cells = activeCells();
  const before = [...cells];
  cells.splice(0, cells.length, ...newCells);
  const patch = makePixelPatch(p.frames[p.activeFrame].id, p.activeLayerId, before, cells, p.width, p.height);
  if (patch) {
    state.history.push(patch);
    markDirty();
    renderTimeline();
  }
  state.dirty = true;
  if (message) studioStatus(message);
}
function requireSelection(action) {
  const mask = currentMask();
  if (!mask || !state.selection) {
    studioStatus(`Selecione algo primeiro (M ou Shift+L) para ${action}.`);
    return null;
  }
  return mask;
}

$('tf-flip-h').addEventListener('click', () => {
  if (!layerUnlockedOrAlert('espelhar')) return;
  const p = state.project;
  applyLayerCells(flipBuffer(activeCells(), p.width, p.height, 'horizontal'),
    'Camada espelhada ↔ (frame atual).');
});
$('tf-flip-v').addEventListener('click', () => {
  if (!layerUnlockedOrAlert('espelhar')) return;
  const p = state.project;
  applyLayerCells(flipBuffer(activeCells(), p.width, p.height, 'vertical'),
    'Camada espelhada ↕ (frame atual).');
});
function rotateSelectionUI(dir) {
  const mask = requireSelection('girar');
  if (!mask || !layerUnlockedOrAlert('girar a seleção')) return;
  const p = state.project;
  const rotated = rotateSelection(activeCells(), p.width, p.height, mask, dir);
  state.selectionMask = rotated.mask;
  state.selection = selectionBounds(rotated.mask, p.width, p.height) || rotated.rect;
  applyLayerCells(rotated.buffer, `Seleção girada ${dir === 'cw' ? '90°' : '−90°'}.`);
  updateSelectionInfo();
}
$('tf-rotate').addEventListener('click', () => rotateSelectionUI('cw'));
$('tf-rotate-ccw').addEventListener('click', () => rotateSelectionUI('ccw'));

async function copySelection() {
  const mask = requireSelection('copiar');
  if (!mask) return;
  const p = state.project;
  const clip = serializeSelection(activeCells(), p.width, p.height, mask);
  if (!clip.width) { studioStatus('Seleção vazia: nada para copiar.'); return; }
  state.clipboard = clip;
  let system = '';
  try {
    await navigator.clipboard.writeText(JSON.stringify({ app: 'pixelforge-selection', ...clip }));
    system = ' Também foi para a área de transferência do sistema (JSON).';
  } catch { /* sem permissão: clipboard interno continua valendo */ }
  studioStatus(`Seleção copiada (${clip.width}×${clip.height}).${system} Cole com Ctrl+V.`);
}
async function pasteSelection() {
  if (!state.project || !layerUnlockedOrAlert('colar')) return;
  const p = state.project;
  let clip = state.clipboard;
  // Se o sistema tiver uma seleção PixelForge em JSON, ela tem prioridade.
  try {
    const text = await navigator.clipboard.readText();
    const data = JSON.parse(text);
    if (data?.app === 'pixelforge-selection' && Array.isArray(data.pixels)
        && data.pixels.length === data.width * data.height) {
      clip = { width: data.width, height: data.height, pixels: data.pixels };
      state.clipboard = clip;
    }
  } catch { /* sem permissão/JSON: usa o clipboard interno */ }
  if (!clip?.width) {
    studioStatus('Nada para colar: copie uma seleção primeiro (Ctrl+C).');
    return;
  }
  const x = state.selection ? state.selection.x
    : Math.max(0, Math.floor((p.width - clip.width) / 2));
  const y = state.selection ? state.selection.y
    : Math.max(0, Math.floor((p.height - clip.height) / 2));
  const pasted = pasteClipboard(activeCells(), p.width, p.height, clip, x, y);
  // Nova seleção = pixels colados (não transparentes).
  const mask = new Array(p.width * p.height).fill(false);
  for (let cy = 0; cy < clip.height; cy++) {
    for (let cx = 0; cx < clip.width; cx++) {
      const tx = x + cx, ty = y + cy;
      if (clip.pixels[cy * clip.width + cx] && tx >= 0 && ty >= 0 && tx < p.width && ty < p.height) {
        mask[ty * p.width + tx] = true;
      }
    }
  }
  state.selectionMask = mask;
  state.selection = selectionBounds(mask, p.width, p.height)
    || { x, y, w: clip.width, h: clip.height };
  applyLayerCells(pasted, `Colado (${clip.width}×${clip.height}) em (${x}, ${y}). Arraste dentro da seleção para mover.`);
  updateSelectionInfo();
}
$('tf-copy').addEventListener('click', copySelection);
$('tf-paste').addEventListener('click', pasteSelection);

function scaleSelectionUI(factor) {
  const mask = requireSelection('escalar');
  if (!mask || !layerUnlockedOrAlert('escalar a seleção')) return;
  const p = state.project;
  const clip = serializeSelection(activeCells(), p.width, p.height, mask);
  if (!clip.width) { studioStatus('Seleção vazia: nada para escalar.'); return; }
  const scaled = scaleBufferNearest(clip.pixels, clip.width, clip.height, factor);
  // Limpa a área mascarada original e cola a versão escalada na origem.
  const cleared = activeCells().map((c, i) => (mask[i] ? null : c));
  const origin = { x: state.selection.x, y: state.selection.y };
  const out = pasteClipboard(cleared, p.width, p.height,
    { width: scaled.width, height: scaled.height, pixels: scaled.buffer }, origin.x, origin.y);
  const newMask = new Array(p.width * p.height).fill(false);
  for (let cy = 0; cy < scaled.height; cy++) {
    for (let cx = 0; cx < scaled.width; cx++) {
      const tx = origin.x + cx, ty = origin.y + cy;
      if (scaled.buffer[cy * scaled.width + cx] && tx < p.width && ty < p.height) {
        newMask[ty * p.width + tx] = true;
      }
    }
  }
  state.selectionMask = newMask;
  state.selection = selectionBounds(newMask, p.width, p.height)
    || { x: origin.x, y: origin.y, w: Math.min(scaled.width, p.width - origin.x), h: Math.min(scaled.height, p.height - origin.y) };
  applyLayerCells(out, `Seleção escalada ${factor === 2 ? '×2' : '÷2'} para ${scaled.width}×${scaled.height} (recortada nas bordas do canvas).`);
  updateSelectionInfo();
}
$('tf-scale2').addEventListener('click', () => scaleSelectionUI(2));
$('tf-scale-half').addEventListener('click', () => scaleSelectionUI(0.5));

$('tf-crop').addEventListener('click', () => {
  if (!requireSelection('recortar o canvas')) return;
  const p = state.project;
  const rect = { ...state.selection };
  structuralChange(() => {
    for (const frame of p.frames) {
      for (const layer of p.layers) {
        const cells = frame.cells[layer.id] || emptyCells(p.width, p.height);
        frame.cells[layer.id] = cropBuffer(cells, p.width, p.height, rect).buffer;
      }
    }
    p.width = rect.w;
    p.height = rect.h;
    return true;
  });
  state.selection = null;
  state.selectionMask = null;
  fitView();
  updateSelectionInfo();
  studioStatus(`Canvas recortado para ${rect.w}×${rect.h} (todos os frames/camadas; Ctrl+Z desfaz).`);
});
$('tf-resize').addEventListener('click', () => {
  const p = state.project;
  const w = Math.max(1, Math.min(1024, Number($('canvas-w').value) || p.width));
  const h = Math.max(1, Math.min(1024, Number($('canvas-h').value) || p.height));
  if (w === p.width && h === p.height) { studioStatus(`Canvas já é ${w}×${h}.`); return; }
  structuralChange(() => { resizeProject(p, w, h); return true; });
  state.selection = null;
  state.selectionMask = null;
  fitView();
  updateSelectionInfo();
  studioStatus(`Canvas redimensionado para ${w}×${h} sem escalar a arte (âncora canto superior esquerdo; Ctrl+Z desfaz).`);
});

// ---- grupos ----
function renderGroups() {
  const p = state.project;
  const list = $('group-list');
  const select = $('layer-group-select');
  if (!p || !list || !select) return;
  if (!Array.isArray(p.groups)) p.groups = [];
  list.innerHTML = '';
  if (!p.groups.length) {
    list.innerHTML = '<span class="hint">Nenhum grupo ainda.</span>';
  }
  for (const group of p.groups) {
    const row = document.createElement('div');
    row.className = 'group-row';
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = `icon-btn${group.visible ? ' on' : ''}`;
    eye.title = group.visible ? 'Ocultar grupo' : 'Mostrar grupo';
    eye.innerHTML = eyeSvg;
    eye.addEventListener('click', () => {
      updateGroup(p, group.id, { visible: !group.visible });
      markDirty(true);
    });
    const name = document.createElement('span');
    name.className = 'group-name';
    name.textContent = group.name;
    const count = p.layers.filter((l) => l.groupId === group.id).length;
    const meta = document.createElement('span');
    meta.className = 'group-meta';
    meta.textContent = `${count} camada(s)`;
    const opacity = document.createElement('input');
    opacity.type = 'range'; opacity.min = 0; opacity.max = 100;
    opacity.value = Math.round(group.opacity * 100);
    opacity.className = 'group-opacity';
    opacity.title = 'Opacidade do grupo';
    opacity.addEventListener('input', () => {
      updateGroup(p, group.id, { opacity: Number(opacity.value) / 100 });
      state.dirty = true;
      scheduleAutosave();
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn small ghost danger';
    del.textContent = 'Excluir';
    del.title = 'Excluir o grupo (desagrupa as camadas, não apaga nada)';
    del.addEventListener('click', () => {
      structuralChange(() => deleteGroup(p, group.id));
      studioStatus(`Grupo “${group.name}” excluído; as camadas foram desagrupadas.`);
    });
    row.append(eye, name, meta, opacity, del);
    list.appendChild(row);
  }
  const active = activeLayer();
  select.innerHTML = '<option value="">Sem grupo</option>'
    + p.groups.map((g) => `<option value="${g.id}">${g.name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</option>`).join('');
  select.value = active?.groupId || '';
}
$('group-add').addEventListener('click', () => {
  const p = state.project;
  const name = $('group-name').value.trim();
  let group = null;
  structuralChange(() => { group = addGroup(p, name || undefined); return true; });
  $('group-name').value = '';
  studioStatus(`Grupo “${group.name}” criado. Atribua a camada ativa abaixo ou crie camadas nele.`);
});
$('layer-group-select').addEventListener('change', (e) => {
  const p = state.project;
  const groupId = e.target.value || null;
  structuralChange(() => assignLayerToGroup(p, p.activeLayerId, groupId));
  const layer = activeLayer();
  const group = getGroup(p, groupId);
  studioStatus(group
    ? `Camada “${layer.name}” entrou no grupo “${group.name}”.`
    : `Camada “${layer.name}” saiu do grupo.`);
});

// ---- referência de personagem ----
function renderReferences() {
  const p = state.project;
  const list = $('ref-list');
  if (!p || !list) return;
  if (!Array.isArray(p.references)) p.references = [];
  list.innerHTML = '';
  if (!p.references.length) {
    list.innerHTML = '<span class="hint">Nenhuma referência salva neste projeto.</span>';
    return;
  }
  for (const ref of p.references) {
    const row = document.createElement('div');
    row.className = 'ref-row';
    if (ref.imageDataUrl) {
      const img = document.createElement('img');
      img.src = ref.imageDataUrl;
      img.alt = `Referência ${ref.name}`;
      row.appendChild(img);
    }
    const name = document.createElement('span');
    name.className = 'ref-name';
    name.textContent = ref.name;
    const meta = document.createElement('span');
    meta.className = 'ref-meta';
    meta.textContent = `seed ${ref.seedBase}`;
    const palette = document.createElement('span');
    palette.className = 'ref-palette';
    palette.title = `Paleta vinculada: ${ref.palette.join(' ')}`;
    for (const color of ref.palette.slice(0, 12)) {
      const sw = document.createElement('span');
      sw.style.background = color;
      palette.appendChild(sw);
    }
    const use = document.createElement('button');
    use.type = 'button'; use.className = 'btn small';
    use.textContent = 'Usar no prompt IA';
    use.title = 'Preenche o prompt da aba IA a partir desta referência + seed base';
    use.addEventListener('click', () => useReferenceInPrompt(ref));
    const validate = document.createElement('button');
    validate.type = 'button'; validate.className = 'btn small ghost';
    validate.textContent = 'Validar frame atual';
    validate.title = 'Mede o frame atual contra a referência (score, IoU, paleta, centroide)';
    validate.addEventListener('click', () => validateAgainstReference(ref));
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'btn small ghost danger';
    del.textContent = 'Excluir';
    del.addEventListener('click', () => {
      structuralChange(() => {
        p.references = p.references.filter((r) => r.id !== ref.id);
        return true;
      });
      $('ref-status').textContent = `Referência “${ref.name}” excluída do projeto.`;
    });
    row.append(name, meta, palette, use, validate, del);
    list.appendChild(row);
  }
}
$('ref-save').addEventListener('click', () => {
  const p = state.project;
  const name = $('ref-name').value.trim();
  if (!name) { $('ref-status').textContent = 'Dê um nome ao personagem antes de salvar a referência.'; return; }
  const composite = compositeFrame(p, p.activeFrame);
  if (!composite.some(Boolean)) {
    $('ref-status').textContent = 'O frame atual está vazio: desenhe o personagem antes de salvar a referência.';
    return;
  }
  // Imagem da referência: composite ampliado p/ ~128px (pixelado, sem borrar).
  const scale = Math.max(1, Math.round(128 / Math.max(p.width, p.height)));
  const imageDataUrl = cellsToCanvas(composite, p.width, p.height, scale).toDataURL('image/png');
  const ref = createReference({
    name,
    description: $('ref-description').value.trim(),
    notes: $('ref-notes').value.trim(),
    imageDataUrl,
    buffer: composite, width: p.width, height: p.height,
  });
  // Buffer guardado junto: é ele que validateConsistency mede depois.
  ref.buffer = [...composite];
  ref.width = p.width;
  ref.height = p.height;
  structuralChange(() => {
    if (!Array.isArray(p.references)) p.references = [];
    p.references.push(ref);
    return true;
  });
  $('ref-status').textContent =
    `Referência “${ref.name}” salva no projeto: paleta de ${ref.palette.length} cores, imagem do frame e seed base ${ref.seedBase}.`;
});
function useReferenceInPrompt(ref) {
  const p = state.project;
  const action = $('ref-action').value.trim();
  $('ai-prompt').value = promptFromReference(ref, action || undefined, {
    style: p.styleId, category: 'character',
  });
  $('ai-category').value = 'character';
  $('ai-seed').value = ref.seedBase;
  state.aiRawPrompt = true; // prompt já vem com as diretivas do núcleo
  switchTab('ai');
  if (window.innerWidth <= 820) $('side-panel').classList.add('open');
  refreshAiStatus(`Prompt preenchido a partir da referência “${ref.name}” (seed base ${ref.seedBase}). Gere ou use “variação (seed+1)”. No Pollinations gratuito: logo no canto inferior e ~1 imagem/45s.`);
}
async function referenceBuffer(ref) {
  if (Array.isArray(ref.buffer) && ref.width && ref.height
      && ref.buffer.length === ref.width * ref.height) {
    return { buffer: ref.buffer, width: ref.width, height: ref.height };
  }
  if (!ref.imageDataUrl) return null;
  // Referência antiga/importada sem buffer: decodifica a imagem guardada.
  const blob = await (await fetch(ref.imageDataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const buffer = new Array(bitmap.width * bitmap.height).fill(null);
  for (let i = 0; i < buffer.length; i++) {
    const o = i * 4;
    if (data[o + 3] >= 128) buffer[i] = rgbToHex(data[o], data[o + 1], data[o + 2]);
  }
  return { buffer, width: bitmap.width, height: bitmap.height };
}
async function validateAgainstReference(ref) {
  const p = state.project;
  const refData = await referenceBuffer(ref);
  if (!refData) {
    $('ref-status').textContent = `Referência “${ref.name}” sem imagem/buffer para medir.`;
    return;
  }
  const composite = compositeFrame(p, p.activeFrame);
  const r = validateConsistency(refData.buffer, refData.width, refData.height,
    composite, p.width, p.height);
  const pct = (v) => `${Math.round(v * 100)}%`;
  $('ref-status').textContent =
    `Consistência vs “${ref.name}”: score ${pct(r.score)} · silhueta IoU ${r.silhouetteIoU.toFixed(2)} · `
    + `distância de paleta ${r.paletteDistance.toFixed(2)} (0 = mesmas cores) · `
    + `deslocamento do centroide ${r.centroidShift.toFixed(2)} · razão de tamanho ${r.sizeRatio.toFixed(2)} (1 = mesmo tamanho).`;
}

// ---- animação procedural (não é IA) ----
const PROC_LABELS = {
  idle: 'parado/respirando', walk: 'andando', run: 'correndo', jump: 'pulando',
  fall: 'caindo', attack: 'atacando', hit: 'levando golpe', death: 'morrendo',
};
function runProcedural(replaceAll) {
  const p = state.project;
  const action = $('proc-action').value;
  const count = Math.max(2, Math.min(24, Number($('proc-frames').value) || 6));
  const source = compositeFrame(p, p.activeFrame);
  if (!source.some(Boolean)) {
    $('proc-report').textContent = 'O frame atual está vazio: desenhe o personagem antes de gerar a animação procedural.';
    return;
  }
  const generated = generateProceduralAnimation(source, p.width, p.height, action, count);
  const report = validateFrames(generated, p.width, p.height,
    paletteFromBuffer(source, p.width, p.height));
  const durationMs = p.frames[p.activeFrame].durationMs || 125;
  structuralChange(() => {
    const newFrames = generated.map((cells) => {
      const frame = { id: uid('frame'), durationMs, cells: {} };
      for (const layer of p.layers) {
        frame.cells[layer.id] = layer.id === p.activeLayerId ? [...cells] : emptyCells(p.width, p.height);
      }
      return frame;
    });
    if (replaceAll) {
      p.frames = newFrames;
      p.activeFrame = 0;
    } else {
      p.frames.splice(p.activeFrame + 1, 0, ...newFrames);
      p.activeFrame += 1;
    }
    return true;
  });
  const centroid = report.centroidPath.filter(Boolean);
  const path = centroid.length
    ? ` Centroide foi de (${centroid[0].x.toFixed(2)}, ${centroid[0].y.toFixed(2)}) a (${centroid[centroid.length - 1].x.toFixed(2)}, ${centroid[centroid.length - 1].y.toFixed(2)}).`
    : '';
  $('proc-report').textContent =
    `Procedural (não é IA): ${count} frames de “${PROC_LABELS[action]}” ${replaceAll ? 'substituíram todos os frames' : 'adicionados após o frame atual'} na camada ativa. `
    + `Validação: dimensões ${report.dimsOk ? 'ok' : 'ERRO'}, ${report.distinctFrames} frames distintos`
    + `${report.duplicatePairs.length ? ` (${report.duplicatePairs.length} duplicado(s))` : ''}, `
    + `${report.emptyFrames.length} vazio(s), desvio de paleta ${report.paletteDrift.toFixed(3)}.${path} Ctrl+Z desfaz.`;
}
$('proc-add').addEventListener('click', () => runProcedural(false));
$('proc-replace').addEventListener('click', () => runProcedural(true));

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
  const requestedScale = Math.max(1, Math.min(16, Number($('gif-scale').value) || 1));
  const guard = clampExportScale(p.width, p.height, requestedScale);
  const scale = guard.scale;
  try {
    const frames = p.frames.map((frame, i) => ({
      // GIF só tem transparência de 1 bit: alpha < 128 some, resto opaco.
      pixels: compositeFrame(p, i).map((hex) => (!hex ? null
        : hex.length === 9 && parseInt(hex.slice(7), 16) < 128 ? null : rgbPart(hex))),
      durationMs: frame.durationMs || Math.round(1000 / p.fps),
    }));
    const gif = encodeGIF(frames, p.width, p.height, { scale, loop: p.settings.loop !== false });
    download(new Blob([gif], { type: 'image/gif' }), `${slug(p.name)}.gif`);
    $('export-status').textContent = `GIF ${p.width * scale}×${p.height * scale}, ${p.frames.length} frame(s), baixado.`
      + (guard.clamped ? ` Escala reduzida de ${guard.requested}× para ${scale}× pelo teto de canvas do celular.` : '');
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
  const guard = clampExportScale(p.width, p.height,
    Math.max(1, Math.min(8, Number($('gif-scale').value) || 2)));
  const scale = guard.scale;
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
  const releaseWakeLock = await acquireWakeLock();
  recorder.start();
  $('export-status').textContent = 'Gravando WebM em tempo real… não troque de aba.';
  for (let i = 0; i < p.frames.length; i++) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(cellsToCanvas(compositeFrame(p, i), p.width, p.height, scale), 0, 0);
    stream.getVideoTracks()[0].requestFrame?.();
    await new Promise((r) => setTimeout(r, p.frames[i].durationMs || Math.round(1000 / p.fps)));
  }
  recorder.stop();
  await done;
  releaseWakeLock();
  const totalMs = p.frames.reduce((sum, f) => sum + (f.durationMs || Math.round(1000 / p.fps)), 0);
  let blob = new Blob(chunks, { type: 'video/webm' });
  try {
    const patched = patchWebMDuration(new Uint8Array(await blob.arrayBuffer()), totalMs);
    if (patched.patched) blob = new Blob([patched.bytes], { type: 'video/webm' });
  } catch { /* mantém o original */ }
  download(blob, `${slug(p.name)}.webm`);
  $('export-status').textContent = 'WebM baixado.'
    + (guard.clamped ? ` Escala reduzida de ${guard.requested}× para ${scale}× pelo teto de canvas do celular.` : '');
});

// WebM offline (WebCodecs): frame a frame, sem tempo real, com seek.
// Só aparece se o navegador tiver VideoEncoder de verdade.
if (webCodecsSupported()) $('export-webm-offline').hidden = false;
$('export-webm-offline').addEventListener('click', async () => {
  const p = state.project;
  const guard = clampExportScale(p.width, p.height,
    Math.max(1, Math.min(8, Number($('gif-scale').value) || 2)));
  const scale = guard.scale;
  const timesMs = [];
  let acc = 0;
  for (const frame of p.frames) {
    timesMs.push(acc);
    acc += frame.durationMs || Math.round(1000 / p.fps);
  }
  const fps = Math.max(1, Math.round(1000 / (acc / Math.max(1, p.frames.length))));
  try {
    $('export-status').textContent = 'Codificando WebM offline…';
    const { blob, codec } = await exportWebMOffline({
      width: p.width * scale, height: p.height * scale, fps,
      timesMs, durationMs: acc,
      renderFrame: (canvas, _ms, i) => {
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(cellsToCanvas(compositeFrame(p, i), p.width, p.height, scale), 0, 0);
      },
      onProgress: (doneCount, totalCount) => {
        $('export-status').textContent = `Codificando WebM offline… frame ${doneCount}/${totalCount}`;
      },
    });
    download(blob, `${slug(p.name)}.webm`);
    $('export-status').textContent = `WebM offline (${codec.toUpperCase()}) baixado.`
      + (guard.clamped ? ` Escala reduzida de ${guard.requested}× para ${scale}× pelo teto de canvas do celular.` : '');
  } catch (err) {
    $('export-status').textContent = `WebM offline falhou: ${err.message}`;
  }
});

// ---------- módulos 0.3.0: cinematic, tilemap, pro tools, GIF ----------
function toast(message) {
  const el = $('autosave-status');
  if (el) el.textContent = message;
}
function applyGifAnimation({ width, height, frames, palette, name }) {
  const p = state.project;
  if (!p || !frames?.length) return;
  structuralChange(() => {
    p.width = width; p.height = height;
    p.mode = 'animation';
    if (name) p.name = name.replace(/\.gif$/i, '');
    if (Array.isArray(palette) && palette.length) p.palette = [...palette];
    const layer = { id: uid('layer'), name: 'GIF', visible: true, locked: false, opacity: 1, groupId: null, blend: 'normal' };
    p.layers = [layer];
    p.groups = [];
    p.frames = frames.map((f) => ({
      id: uid('frame'),
      durationMs: Math.max(10, Math.min(10000, Math.round(f.durationMs || 125))),
      cells: { [layer.id]: [...f.pixels] },
    }));
    p.activeFrame = 0;
    p.activeLayerId = layer.id;
    state.selection = null; state.selectionMask = null;
    return true;
  });
  syncControlsFromProject();
  renderPalette();
  fitView();
  refreshMounts();
  toast(`GIF aplicado: ${frames.length} frames editáveis na timeline.`);
}
function ensureMounts() {
  if (state.mounts.cinematic) return;
  state.mounts.cinematic = mountCinematic($('cine-root'), {
    getProject: () => state.project,
    getFilm: () => state.project?.film,
    onChange: (film) => { if (state.project) { state.project.film = film; scheduleAutosave(); } },
    toast,
  });
  state.mounts.tilemap = mountTilemap($('tilemap-root'), {
    getProject: () => state.project,
    download,
    toast,
    onChange: ({ map }) => {
      if (state.project && map) {
        try { state.project.tilemap = JSON.parse(serializeTilemap(map)); } catch { /* mapa inválido não salva */ }
        scheduleAutosave();
      }
    },
  });
  state.mounts.protools = mountProTools($('protools-root'), {
    getProject: () => state.project,
    getPalette: () => state.project?.palette || [],
    applyPalette: (colors) => {
      if (!state.project || !colors?.length) return;
      state.project.palette = [...colors];
      renderPalette(); markDirty();
      toast('Paleta aplicada ao projeto.');
    },
    insertPixelsAsLayer: (pixels, width, height, layerName) => {
      const resize = $('photo-resize');
      const was = resize?.checked;
      if (resize) resize.checked = false;
      applyPixelsAsLayer(pixels, width, height, layerName || 'Asset da biblioteca');
      if (resize) resize.checked = was;
    },
    getCharacterReference: () => state.project?.references?.[state.project.references.length - 1] || null,
    applyCharacterReference: (reference) => {
      if (!state.project || !reference) return;
      state.project.references = [...(state.project.references || []), reference];
      renderReferences(); markDirty();
      toast('Referência de personagem adicionada ao projeto (aba Studio).');
    },
    getCurrentConfig: () => photoConfigFromUI(),
    applyPresetConfig: (config) => {
      applyPhotoConfigToUI(config);
      toast('Preset aplicado aos controles da aba Foto.');
    },
    toast,
  });
  state.mounts.gif = mountGifImport($('gif-import-root'), {
    applyAnimation: applyGifAnimation,
    toast,
  });
}
function refreshMounts() {
  if (!state.project) return;
  ensureMounts();
  // Migração: projeto antigo sem film/tilemap ganha os padrões ao abrir
  // as abas; projeto novo restaura o que estava salvo.
  state.project.film = migrateFilm(state.project.film);
  state.mounts.cinematic.setFilm(state.project.film);
  if (state.project.tilemap) {
    try { state.mounts.tilemap.setMap(deserializeTilemap(state.project.tilemap)); }
    catch { toast('Tilemap salvo estava corrompido e não foi carregado.'); }
  }
  state.mounts.protools.refresh?.();
}
