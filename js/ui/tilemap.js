// UI de tilemap + presets de engine (PixelForge 0.3.0).
//
// mountTilemap(container, ctx) monta a seção inteira dentro de
// `container` e devolve { destroy, getMap, getTileset, setMap,
// sliceFromProject, refresh }. Não depende de ids do index.html nem de
// CSS novo: usa as classes existentes (btn/row/field/hint/check/grow)
// e estilos inline mínimos para as grades.
//
// ctx (tudo opcional; sem fonte de projeto, importar imagem/mapa e
// pintar por id continua funcionando, e os presets avisam na tela):
// {
//   getProject?: () => projeto no formato de js/core/project.js
//     (usa compositeFrame: frame atual vira tileset; todos os frames
//      viram a spritesheet dos presets). É o caminho recomendado.
//   getProjectPixels?: () => ({ width, height, pixels, name? } | null)
//     pixels = Array(width*height) de '#rrggbb'|null do frame atual.
//   getCanvasImage?: () => (HTMLCanvasElement|ImageBitmap|
//     HTMLImageElement|null) imagem do frame atual (alternativa).
//   getFrames?: () => ({ name?, fps?, frameWidth, frameHeight,
//     frames: [{ name?, width, height, durationMs?, pixels? }],
//     animations?: [{name, frames, fps, loop}] } | null)
//     frames para os presets; pixels (hex|null) permitem baixar também
//     o PNG da sheet — sem pixels, baixa só o arquivo da engine e avisa.
//   toast?: (mensagem: string) => void   // além da linha de status
//   onChange?: ({ map, tileset }) => void // após editar o mapa
//     (map é o objeto vivo de js/core/tilemap.js; persista com
//      serializeTilemap(map) se quiser guardar no projeto)
//   download?: (blob: Blob, filename: string) => void
// }
import {
  sliceTileset, createTilemap, setTile, fillRect, floodFillTiles,
  addMapLayer, removeMapLayer, moveMapLayer, renameMapLayer,
  setMapLayerVisible, resizeMap, setTileCollision, isTileSolid,
  collisionAt, exportTilemapJSON, importTilemapJSON,
} from '../core/tilemap.js';
import {
  buildSheetMetadata, generateGodotSpriteFrames, generateGodotScene,
  generateUnityJSON, generateGameMakerJSON, generateDefoldAtlas,
} from '../core/engine-presets.js';
import { compositeFrame } from '../core/project.js';

const slug = (name) => (name || 'pixelforge').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pixelforge';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function numInput(label, value, min, max, step = 1) {
  const wrap = el('label', null, `${label} `);
  const input = el('input');
  input.type = 'number';
  input.value = value;
  input.min = min; input.max = max; input.step = step;
  input.style.width = '4.5rem';
  wrap.append(input);
  return { wrap, input };
}
const intOf = (input, fallback) => {
  const n = Math.round(Number(input.value));
  return Number.isFinite(n) ? n : fallback;
};
const placeholderColor = (id) => `hsl(${(id * 47) % 360} 55% 45%)`;

export function mountTilemap(container, ctx = {}) {
  if (!container) throw new Error('mountTilemap: container é obrigatório.');
  const download = typeof ctx.download === 'function' ? ctx.download : (blob, filename) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const state = {
    map: createTilemap({ cols: 16, rows: 12, tileWidth: 32, tileHeight: 32 }),
    tileset: null, // resultado de sliceTileset
    sourceCanvas: null, // imagem do tileset (canvas)
    sourceName: 'tileset.png',
    selectedTile: 0,
    activeLayer: 0,
    tool: 'paint', // paint | erase | fill | collision
    showCollision: true,
    painting: false,
    destroyed: false,
  };

  container.textContent = '';
  const root = el('div');
  container.append(root);

  const status = el('p', 'hint');
  status.setAttribute('role', 'status');
  const say = (msg) => {
    status.textContent = msg;
    if (typeof ctx.toast === 'function') ctx.toast(msg);
  };
  const changed = () => {
    if (typeof ctx.onChange === 'function') ctx.onChange({ map: state.map, tileset: state.tileset });
  };

  // ---------- Tileset ----------
  root.append(el('h3', null, 'Tilemap'));
  root.append(el('p', 'hint',
    'Fatie um tileset (do frame atual ou de uma imagem), clique num tile e pinte o mapa. '
    + 'Marque quais tiles são sólidos para exportar a colisão junto.'));

  const tileW = numInput('Tile L', 32, 1, 1024);
  const tileH = numInput('Tile A', 32, 1, 1024);
  const margin = numInput('Margem', 0, 0, 256);
  const spacing = numInput('Espaço', 0, 0, 256);
  const fromProjectBtn = el('button', 'btn small', 'Tileset do frame atual');
  fromProjectBtn.type = 'button';
  const importImgLabel = el('label', 'btn small ghost file-btn', 'Importar imagem do tileset');
  const importImg = el('input');
  importImg.type = 'file';
  importImg.accept = 'image/*';
  importImg.hidden = true;
  importImgLabel.append(importImg);
  const sliceBtn = el('button', 'btn small', 'Refatiar');
  sliceBtn.type = 'button';
  const row1 = el('div', 'row wrap');
  row1.append(tileW.wrap, tileH.wrap, margin.wrap, spacing.wrap, fromProjectBtn, importImgLabel, sliceBtn);
  root.append(row1);

  const paletteCanvas = el('canvas');
  paletteCanvas.setAttribute('aria-label', 'Tiles do tileset — clique para selecionar');
  paletteCanvas.style.cssText = 'max-width:100%;image-rendering:pixelated;border:1px solid var(--border);'
    + 'border-radius:6px;background:repeating-conic-gradient(var(--checker-a) 0% 25%,var(--checker-b) 0% 50%) 0 0/12px 12px;cursor:pointer;touch-action:none';
  root.append(paletteCanvas);
  const paletteInfo = el('p', 'hint', 'Nenhum tileset fatiado ainda — o mapa pinta por número de tile (cores provisórias).');
  root.append(paletteInfo);

  const solidCheckWrap = el('label', 'check');
  const solidCheck = el('input');
  solidCheck.type = 'checkbox';
  solidCheckWrap.append(solidCheck, document.createTextNode(' Tile selecionado é sólido (colisão)'));
  const tileIdInput = numInput('Tile nº', 0, 0, 100000);
  const rowSel = el('div', 'row wrap');
  rowSel.append(tileIdInput.wrap, solidCheckWrap);
  root.append(rowSel);

  // ---------- Ferramentas + mapa ----------
  const tools = [
    ['paint', 'Pintar'], ['erase', 'Borracha'], ['fill', 'Balde'],
    ['collision', 'Colisão (clique na paleta)'],
  ];
  const toolBtns = new Map();
  const rowTools = el('div', 'row wrap');
  for (const [id, label] of tools) {
    const b = el('button', 'btn small ghost', label);
    b.type = 'button';
    b.addEventListener('click', () => { state.tool = id; renderTools(); });
    toolBtns.set(id, b);
    rowTools.append(b);
  }
  const collisionToggleWrap = el('label', 'check');
  const collisionToggle = el('input');
  collisionToggle.type = 'checkbox';
  collisionToggle.checked = true;
  collisionToggleWrap.append(collisionToggle, document.createTextNode(' Mostrar colisão'));
  rowTools.append(collisionToggleWrap);
  root.append(rowTools);

  const mapCols = numInput('Mapa colunas', state.map.cols, 1, 256);
  const mapRows = numInput('linhas', state.map.rows, 1, 256);
  const resizeBtn = el('button', 'btn small', 'Redimensionar mapa');
  resizeBtn.type = 'button';
  const fillLayerBtn = el('button', 'btn small ghost', 'Preencher camada');
  fillLayerBtn.type = 'button';
  const clearLayerBtn = el('button', 'btn small ghost danger', 'Limpar camada');
  clearLayerBtn.type = 'button';
  const rowMap = el('div', 'row wrap');
  rowMap.append(mapCols.wrap, mapRows.wrap, resizeBtn, fillLayerBtn, clearLayerBtn);
  root.append(rowMap);

  const mapCanvas = el('canvas');
  mapCanvas.setAttribute('aria-label', 'Mapa de tiles — clique ou arraste para pintar');
  mapCanvas.style.cssText = 'max-width:100%;image-rendering:pixelated;border:1px solid var(--border);'
    + 'border-radius:6px;background:repeating-conic-gradient(var(--checker-a) 0% 25%,var(--checker-b) 0% 50%) 0 0/12px 12px;cursor:crosshair;touch-action:none';
  root.append(mapCanvas);

  // ---------- Camadas do mapa ----------
  const layerList = el('div');
  layerList.style.cssText = 'display:flex;flex-direction:column;gap:4px;margin:.5rem 0';
  const addLayerBtn = el('button', 'btn small', '+ Camada do mapa');
  addLayerBtn.type = 'button';
  root.append(layerList, addLayerBtn);

  // ---------- Exportar / importar mapa ----------
  const exportMapBtn = el('button', 'btn small primary', 'Baixar mapa JSON');
  exportMapBtn.type = 'button';
  const exportTilesetBtn = el('button', 'btn small', 'Baixar tileset PNG');
  exportTilesetBtn.type = 'button';
  const importMapLabel = el('label', 'btn small ghost file-btn', 'Importar mapa JSON');
  const importMap = el('input');
  importMap.type = 'file';
  importMap.accept = '.json,application/json';
  importMap.hidden = true;
  importMapLabel.append(importMap);
  const rowExport = el('div', 'row wrap');
  rowExport.append(exportMapBtn, exportTilesetBtn, importMapLabel);
  root.append(rowExport, status);

  // ---------- Presets de engine ----------
  root.append(el('h3', null, 'Presets de engine'));
  root.append(el('p', 'hint',
    'Exporta os frames do projeto com hitbox e pivô: Godot (.tres SpriteFrames + .tscn), '
    + 'Unity/GameMaker (JSON para importador) e Defold (manifesto .atlas-like). '
    + 'Com pixels dos frames, o PNG da spritesheet baixa junto.'));
  const animNameWrap = el('label', null, 'Animação ');
  const animName = el('input');
  animName.type = 'text';
  animName.value = 'default';
  animName.style.width = '8rem';
  animNameWrap.append(animName);
  const animFps = numInput('FPS', 8, 1, 60);
  const loopWrap = el('label', 'check');
  const loopCheck = el('input');
  loopCheck.type = 'checkbox';
  loopCheck.checked = true;
  loopWrap.append(loopCheck, document.createTextNode(' Loop'));
  const rowAnim = el('div', 'row wrap');
  rowAnim.append(animNameWrap, animFps.wrap, loopWrap);
  root.append(rowAnim);

  const hbX = numInput('Hitbox x', '', 0, 4096);
  const hbY = numInput('y', '', 0, 4096);
  const hbW = numInput('L', '', 1, 4096);
  const hbH = numInput('A', '', 1, 4096);
  const rowHb = el('div', 'row wrap');
  rowHb.append(el('span', 'hint', 'Hitbox (vazio = frame inteiro):'), hbX.wrap, hbY.wrap, hbW.wrap, hbH.wrap);
  root.append(rowHb);

  const pivotX = numInput('Pivô x (0–1)', 0.5, 0, 1, 0.05);
  const pivotY = numInput('Pivô y (0–1)', 1, 0, 1, 0.05);
  const rowPivot = el('div', 'row wrap');
  rowPivot.append(pivotX.wrap, pivotY.wrap,
    el('span', 'hint', '0,0 = topo-esquerda; 0.5,1 = centro da base (pés).'));
  root.append(rowPivot);

  const presetBtns = [
    ['godot', 'Godot .tres + .tscn'],
    ['unity', 'Unity JSON'],
    ['gamemaker', 'GameMaker JSON'],
    ['defold', 'Defold atlas'],
  ];
  const rowPresets = el('div', 'row wrap');
  for (const [id, label] of presetBtns) {
    const b = el('button', 'btn small', label);
    b.type = 'button';
    b.addEventListener('click', () => exportPreset(id));
    rowPresets.append(b);
  }
  root.append(rowPresets);

  // ---------- desenho ----------
  function paletteCell() {
    if (!state.tileset) return 0;
    const avail = Math.max(160, (container.clientWidth || 320) - 8);
    return Math.max(8, Math.min(48, Math.floor(avail / state.tileset.cols)));
  }
  function drawPalette() {
    const g = paletteCanvas.getContext('2d');
    if (!state.tileset || !state.sourceCanvas) {
      paletteCanvas.width = 1; paletteCanvas.height = 1;
      paletteCanvas.style.display = 'none';
      return;
    }
    paletteCanvas.style.display = '';
    const cell = paletteCell();
    paletteCanvas.width = state.tileset.cols * cell;
    paletteCanvas.height = state.tileset.rows * cell;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, paletteCanvas.width, paletteCanvas.height);
    for (const tile of state.tileset.tiles) {
      const dx = tile.col * cell, dy = tile.row * cell;
      g.drawImage(state.sourceCanvas, tile.x, tile.y, tile.w, tile.h, dx, dy, cell, cell);
      if (isTileSolid(state.map, tile.id)) {
        g.fillStyle = 'rgba(224,108,92,0.45)';
        g.fillRect(dx, dy, cell, cell);
        g.strokeStyle = '#e06c5c';
        g.beginPath();
        g.moveTo(dx, dy); g.lineTo(dx + cell, dy + cell);
        g.moveTo(dx + cell, dy); g.lineTo(dx, dy + cell);
        g.stroke();
      }
      g.strokeStyle = 'rgba(128,128,128,0.4)';
      g.strokeRect(dx + 0.5, dy + 0.5, cell - 1, cell - 1);
      if (tile.id === state.selectedTile) {
        g.strokeStyle = '#e8b44a';
        g.lineWidth = 2;
        g.strokeRect(dx + 1, dy + 1, cell - 2, cell - 2);
        g.lineWidth = 1;
      }
    }
  }
  function mapCell() {
    const avail = Math.max(160, (container.clientWidth || 320) - 8);
    return Math.max(6, Math.min(40, Math.floor(avail / state.map.cols)));
  }
  function drawMap() {
    const { map } = state;
    const cell = mapCell();
    mapCanvas.width = map.cols * cell;
    mapCanvas.height = map.rows * cell;
    const g = mapCanvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, mapCanvas.width, mapCanvas.height);
    const tileById = state.tileset ? new Map(state.tileset.tiles.map((t) => [t.id, t])) : null;
    for (const layer of map.layers) {
      if (!layer.visible) continue;
      g.globalAlpha = layer.opacity ?? 1;
      for (let y = 0; y < map.rows; y++) {
        for (let x = 0; x < map.cols; x++) {
          const id = layer.tiles[y * map.cols + x];
          if (id === null || id === undefined) continue;
          const tile = tileById?.get(id);
          if (tile && state.sourceCanvas) {
            g.drawImage(state.sourceCanvas, tile.x, tile.y, tile.w, tile.h,
              x * cell, y * cell, cell, cell);
          } else {
            g.fillStyle = placeholderColor(id);
            g.fillRect(x * cell, y * cell, cell, cell);
            if (cell >= 14) {
              g.fillStyle = '#fff';
              g.font = `${Math.min(11, cell - 3)}px sans-serif`;
              g.fillText(String(id), x * cell + 2, y * cell + cell - 3);
            }
          }
        }
      }
    }
    g.globalAlpha = 1;
    if (state.showCollision) {
      g.fillStyle = 'rgba(224,108,92,0.4)';
      for (let y = 0; y < map.rows; y++) {
        for (let x = 0; x < map.cols; x++) {
          if (collisionAt(map, x, y)) g.fillRect(x * cell, y * cell, cell, cell);
        }
      }
    }
    g.strokeStyle = 'rgba(128,128,128,0.35)';
    g.beginPath();
    for (let x = 0; x <= map.cols; x++) { g.moveTo(x * cell + 0.5, 0); g.lineTo(x * cell + 0.5, mapCanvas.height); }
    for (let y = 0; y <= map.rows; y++) { g.moveTo(0, y * cell + 0.5); g.lineTo(mapCanvas.width, y * cell + 0.5); }
    g.stroke();
  }
  function renderTools() {
    for (const [id, b] of toolBtns) {
      b.classList.toggle('primary', state.tool === id);
      b.classList.toggle('ghost', state.tool !== id);
    }
  }
  function renderSelection() {
    tileIdInput.input.value = state.selectedTile;
    solidCheck.checked = isTileSolid(state.map, state.selectedTile);
    paletteInfo.textContent = state.tileset
      ? `${state.tileset.tiles.length} tiles (${state.tileset.cols}x${state.tileset.rows}) de ${state.sourceName}. `
        + `Selecionado: tile ${state.selectedTile}${solidCheck.checked ? ' (sólido)' : ''}.`
      : 'Nenhum tileset fatiado ainda — o mapa pinta por número de tile (cores provisórias).';
  }
  function renderLayers() {
    layerList.textContent = '';
    // Lista de cima (topo da pilha) para baixo, como o editor.
    [...state.map.layers].reverse().forEach((layer) => {
      const index = state.map.layers.indexOf(layer);
      const row = el('div', 'row');
      row.style.cssText = 'margin:0;padding:.3rem .4rem;border:1px solid var(--border);border-radius:7px;background:var(--panel2)'
        + (index === state.activeLayer ? ';outline:1px solid var(--accent)' : '');
      const pick = el('button', 'btn small' + (index === state.activeLayer ? ' primary' : ' ghost'),
        index === state.activeLayer ? 'Ativa' : 'Usar');
      pick.type = 'button';
      pick.addEventListener('click', () => { state.activeLayer = index; renderLayers(); });
      const name = el('input');
      name.type = 'text';
      name.value = layer.name;
      name.className = 'grow';
      name.setAttribute('aria-label', 'Nome da camada do mapa');
      name.addEventListener('change', () => {
        if (renameMapLayer(state.map, index, name.value)) { changed(); }
        name.value = state.map.layers[index].name;
      });
      const visWrap = el('label', 'check');
      const vis = el('input');
      vis.type = 'checkbox';
      vis.checked = layer.visible;
      vis.addEventListener('change', () => {
        setMapLayerVisible(state.map, index, vis.checked);
        drawMap(); changed();
      });
      visWrap.append(vis, document.createTextNode(' ver'));
      const up = el('button', 'btn small ghost', '↑');
      up.type = 'button'; up.title = 'Subir camada';
      up.addEventListener('click', () => {
        if (moveMapLayer(state.map, index, 1)) { state.activeLayer = index + 1; refresh(); changed(); }
      });
      const down = el('button', 'btn small ghost', '↓');
      down.type = 'button'; down.title = 'Descer camada';
      down.addEventListener('click', () => {
        if (moveMapLayer(state.map, index, -1)) { state.activeLayer = index - 1; refresh(); changed(); }
      });
      const del = el('button', 'btn small ghost danger', 'Excluir');
      del.type = 'button';
      del.addEventListener('click', () => {
        if (!removeMapLayer(state.map, index)) { say('O mapa precisa de pelo menos uma camada.'); return; }
        state.activeLayer = Math.min(state.activeLayer, state.map.layers.length - 1);
        refresh(); changed();
      });
      row.append(pick, name, visWrap, up, down, del);
      layerList.append(row);
    });
  }
  function refresh() {
    mapCols.input.value = state.map.cols;
    mapRows.input.value = state.map.rows;
    renderTools();
    renderSelection();
    renderLayers();
    drawPalette();
    drawMap();
  }

  // ---------- tileset: fonte + fatiar ----------
  function pixelsToCanvas(pixels, width, height) {
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const g = c.getContext('2d');
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const color = pixels[y * width + x];
        if (color) { g.fillStyle = color; g.fillRect(x, y, 1, 1); }
      }
    }
    return c;
  }
  function imageToCanvas(source) {
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    if (!w || !h) throw new Error('imagem sem dimensões.');
    if (w > 4096 || h > 4096) throw new Error(`imagem ${w}x${h} acima do limite de 4096x4096.`);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(source, 0, 0);
    return c;
  }
  function slice(sourceCanvas, sourceName) {
    const tw = intOf(tileW.input, 32), th = intOf(tileH.input, 32);
    const sliced = sliceTileset({
      width: sourceCanvas.width, height: sourceCanvas.height,
      tileWidth: tw, tileHeight: th,
      margin: intOf(margin.input, 0), spacing: intOf(spacing.input, 0),
    });
    state.sourceCanvas = sourceCanvas;
    state.sourceName = sourceName;
    state.tileset = sliced;
    state.map.tileWidth = tw;
    state.map.tileHeight = th;
    state.map.tileset = { ...sliced, image: sourceName };
    if (state.selectedTile >= sliced.tiles.length) state.selectedTile = 0;
    refresh();
    changed();
    say(`Tileset fatiado: ${sliced.tiles.length} tiles de ${tw}x${th} (${sliced.cols}x${sliced.rows}).`);
  }
  function sliceFromProject() {
    try {
      const project = typeof ctx.getProject === 'function' ? ctx.getProject() : null;
      if (project) {
        const pixels = compositeFrame(project, project.activeFrame ?? 0);
        slice(pixelsToCanvas(pixels, project.width, project.height),
          `${slug(project.name)}-tileset.png`);
        return true;
      }
      const data = typeof ctx.getProjectPixels === 'function' ? ctx.getProjectPixels() : null;
      if (data?.pixels && data.width && data.height) {
        slice(pixelsToCanvas(data.pixels, data.width, data.height),
          `${slug(data.name || 'projeto')}-tileset.png`);
        return true;
      }
      const image = typeof ctx.getCanvasImage === 'function' ? ctx.getCanvasImage() : null;
      if (image) {
        slice(imageToCanvas(image), 'tileset.png');
        return true;
      }
      say('Sem acesso ao frame atual (ctx sem getProject/getProjectPixels/getCanvasImage). Importe uma imagem de tileset.');
      return false;
    } catch (err) {
      say(`Não deu para fatiar: ${err.message}`);
      return false;
    }
  }
  fromProjectBtn.addEventListener('click', sliceFromProject);
  sliceBtn.addEventListener('click', () => {
    if (!state.sourceCanvas) { say('Nada para refatiar: use o frame atual ou importe uma imagem primeiro.'); return; }
    try { slice(state.sourceCanvas, state.sourceName); } catch (err) { say(`Não deu para fatiar: ${err.message}`); }
  });
  importImg.addEventListener('change', async () => {
    const file = importImg.files?.[0];
    importImg.value = '';
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      slice(imageToCanvas(bitmap), file.name);
      bitmap.close?.();
    } catch (err) {
      say(`Não deu para abrir a imagem: ${err.message}`);
    }
  });

  // ---------- seleção / colisão na paleta ----------
  function selectTile(id) {
    state.selectedTile = Math.max(0, Math.trunc(id) || 0);
    renderSelection();
    drawPalette();
  }
  tileIdInput.input.addEventListener('change', () => selectTile(intOf(tileIdInput.input, 0)));
  solidCheck.addEventListener('change', () => {
    setTileCollision(state.map, state.selectedTile, solidCheck.checked);
    renderSelection(); drawPalette(); drawMap(); changed();
  });
  paletteCanvas.addEventListener('pointerdown', (e) => {
    if (!state.tileset) return;
    const rect = paletteCanvas.getBoundingClientRect();
    const cell = paletteCell();
    const col = Math.floor(((e.clientX - rect.left) / rect.width) * paletteCanvas.width / cell);
    const row = Math.floor(((e.clientY - rect.top) / rect.height) * paletteCanvas.height / cell);
    if (col < 0 || row < 0 || col >= state.tileset.cols || row >= state.tileset.rows) return;
    const id = row * state.tileset.cols + col;
    if (state.tool === 'collision') {
      setTileCollision(state.map, id, !isTileSolid(state.map, id));
      selectTile(id);
      drawMap(); changed();
      say(`Tile ${id} ${isTileSolid(state.map, id) ? 'marcado como sólido' : 'não é mais sólido'}.`);
    } else {
      selectTile(id);
    }
  });

  // ---------- pintar o mapa ----------
  function mapPos(e) {
    const rect = mapCanvas.getBoundingClientRect();
    const cell = mapCell();
    return {
      x: Math.floor(((e.clientX - rect.left) / rect.width) * mapCanvas.width / cell),
      y: Math.floor(((e.clientY - rect.top) / rect.height) * mapCanvas.height / cell),
    };
  }
  function applyTool(x, y) {
    if (state.tool === 'paint') setTile(state.map, state.activeLayer, x, y, state.selectedTile);
    else if (state.tool === 'erase') setTile(state.map, state.activeLayer, x, y, null);
    else if (state.tool === 'fill') floodFillTiles(state.map, state.activeLayer, x, y, state.selectedTile);
    else return; // collision age na paleta
    drawMap();
  }
  mapCanvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    mapCanvas.setPointerCapture?.(e.pointerId);
    state.painting = true;
    const { x, y } = mapPos(e);
    applyTool(x, y);
    if (state.tool === 'fill') { state.painting = false; changed(); }
  });
  mapCanvas.addEventListener('pointermove', (e) => {
    if (!state.painting || state.tool === 'fill') return;
    const { x, y } = mapPos(e);
    applyTool(x, y);
  });
  const endPaint = () => {
    if (state.painting) { state.painting = false; changed(); }
  };
  mapCanvas.addEventListener('pointerup', endPaint);
  mapCanvas.addEventListener('pointercancel', endPaint);
  collisionToggle.addEventListener('change', () => {
    state.showCollision = collisionToggle.checked;
    drawMap();
  });
  resizeBtn.addEventListener('click', () => {
    try {
      resizeMap(state.map, intOf(mapCols.input, state.map.cols), intOf(mapRows.input, state.map.rows));
      refresh(); changed();
      say(`Mapa redimensionado para ${state.map.cols}x${state.map.rows} (conteúdo preservado).`);
    } catch (err) { say(err.message); }
  });
  fillLayerBtn.addEventListener('click', () => {
    fillRect(state.map, state.activeLayer, 0, 0, state.map.cols, state.map.rows, state.selectedTile);
    drawMap(); changed();
  });
  clearLayerBtn.addEventListener('click', () => {
    fillRect(state.map, state.activeLayer, 0, 0, state.map.cols, state.map.rows, null);
    drawMap(); changed();
  });
  addLayerBtn.addEventListener('click', () => {
    try {
      addMapLayer(state.map);
      state.activeLayer = state.map.layers.length - 1;
      refresh(); changed();
    } catch (err) { say(err.message); }
  });

  // ---------- exportar / importar ----------
  exportMapBtn.addEventListener('click', () => {
    const meta = state.tileset
      ? { ...state.tileset, image: state.sourceName }
      : state.map.tileset;
    const json = exportTilemapJSON(state.map, meta || undefined);
    download(new Blob([json], { type: 'application/json' }), `${slug(state.map.name)}.tilemap.json`);
    say(meta
      ? 'Mapa JSON baixado (com tileset e retângulos de colisão).'
      : 'Mapa JSON baixado. Sem tileset fatiado: os tiles vão só pelos números.');
  });
  exportTilesetBtn.addEventListener('click', () => {
    if (!state.sourceCanvas) {
      say('Sem imagem de tileset para baixar: fatie o frame atual ou importe uma imagem.');
      return;
    }
    state.sourceCanvas.toBlob((blob) => {
      if (blob) { download(blob, state.sourceName); say(`Tileset PNG baixado (${state.sourceName}).`); }
      else say('O navegador não conseguiu gerar o PNG do tileset.');
    }, 'image/png');
  });
  function setMap(map) {
    state.map = map;
    state.activeLayer = 0;
    if (map.tileset?.tileWidth) tileW.input.value = map.tileset.tileWidth;
    if (map.tileset?.tileHeight) tileH.input.value = map.tileset.tileHeight;
    if (map.tileset?.margin) margin.input.value = map.tileset.margin;
    if (map.tileset?.spacing) spacing.input.value = map.tileset.spacing;
    refresh();
  }
  importMap.addEventListener('change', async () => {
    const file = importMap.files?.[0];
    importMap.value = '';
    if (!file) return;
    try {
      const map = importTilemapJSON(await file.text());
      setMap(map);
      changed();
      say(`Mapa "${map.name}" importado (${map.cols}x${map.rows}, ${map.layers.length} camada(s)).`
        + (map.tileset && !state.sourceCanvas
          ? ' A imagem do tileset não vem no JSON: importe-a para ver os tiles de verdade.'
          : ''));
    } catch (err) {
      say(`Não deu para importar o mapa: ${err.message}`);
    }
  });

  // ---------- presets ----------
  function framesFromCtx() {
    if (typeof ctx.getFrames === 'function') {
      const data = ctx.getFrames();
      if (data?.frames?.length) return data;
    }
    const project = typeof ctx.getProject === 'function' ? ctx.getProject() : null;
    if (project?.frames?.length) {
      return {
        name: project.name,
        fps: project.fps,
        frameWidth: project.width,
        frameHeight: project.height,
        frames: project.frames.map((f, i) => ({
          width: project.width,
          height: project.height,
          durationMs: f.durationMs,
          pixels: compositeFrame(project, i),
        })),
      };
    }
    const data = typeof ctx.getProjectPixels === 'function' ? ctx.getProjectPixels() : null;
    if (data?.pixels && data.width && data.height) {
      return {
        name: data.name || 'spritesheet',
        frameWidth: data.width,
        frameHeight: data.height,
        frames: [{ width: data.width, height: data.height, pixels: data.pixels }],
      };
    }
    return null;
  }
  function hitboxFromInputs() {
    const vals = [hbX, hbY, hbW, hbH].map((f) => f.input.value.trim());
    if (vals.every((v) => v === '')) return undefined;
    if (vals.some((v) => v === '')) {
      throw new Error('Preencha os 4 campos da hitbox ou deixe todos vazios (frame inteiro).');
    }
    return { x: Number(vals[0]), y: Number(vals[1]), w: Number(vals[2]), h: Number(vals[3]) };
  }
  function exportPreset(kind) {
    try {
      const data = framesFromCtx();
      if (!data) {
        say('Sem frames do projeto para exportar (ctx sem getFrames/getProject/getProjectPixels). Nada foi baixado.');
        return;
      }
      const name = slug(data.name || 'spritesheet');
      const imageName = `${name}-spritesheet.png`;
      const fps = intOf(animFps.input, data.fps || 8);
      const animations = data.animations?.length ? data.animations : [{
        name: animName.value.trim() || 'default',
        frames: data.frames.map((_, i) => i),
        fps,
        loop: loopCheck.checked,
      }];
      const meta = buildSheetMetadata({
        name,
        image: imageName,
        fps: data.fps || fps,
        frameWidth: data.frameWidth,
        frameHeight: data.frameHeight,
        frames: data.frames,
        hitbox: hitboxFromInputs(),
        pivot: {
          x: Number(pivotX.input.value),
          y: Number(pivotY.input.value),
        },
        animations,
      });

      const files = {
        godot: [
          [`${name}.tres`, generateGodotSpriteFrames(meta), 'text/plain'],
          [`${name}.tscn`, generateGodotScene(meta), 'text/plain'],
        ],
        unity: [[`${name}-unity.json`, generateUnityJSON(meta), 'application/json']],
        gamemaker: [[`${name}-gamemaker.json`, generateGameMakerJSON(meta), 'application/json']],
        defold: [[`${name}.atlas.txt`, generateDefoldAtlas(meta), 'text/plain']],
      }[kind];
      for (const [filename, text, type] of files) {
        download(new Blob([text], { type }), filename);
      }

      // PNG da sheet junto, quando os frames trazem pixels.
      const withPixels = data.frames.every((f) => Array.isArray(f.pixels));
      if (withPixels) {
        const sheet = document.createElement('canvas');
        sheet.width = meta.sheetWidth; sheet.height = meta.sheetHeight;
        const g = sheet.getContext('2d');
        data.frames.forEach((f, i) => {
          g.drawImage(pixelsToCanvas(f.pixels, f.width ?? meta.frameWidth, f.height ?? meta.frameHeight),
            meta.frames[i].x, meta.frames[i].y);
        });
        sheet.toBlob((blob) => { if (blob) download(blob, imageName); }, 'image/png');
        say(`Preset ${kind} baixado com a spritesheet PNG (${meta.frames.length} frame(s)).`);
      } else {
        say(`Preset ${kind} baixado, mas sem o PNG da sheet: os frames vieram sem pixels. `
          + `Gere ${imageName} pela exportação de spritesheet do editor.`);
      }
    } catch (err) {
      say(`Preset não gerado: ${err.message}`);
    }
  }

  refresh();

  return {
    destroy() {
      state.destroyed = true;
      container.textContent = '';
    },
    getMap: () => state.map,
    getTileset: () => state.tileset,
    setMap,
    sliceFromProject,
    refresh,
  };
}
