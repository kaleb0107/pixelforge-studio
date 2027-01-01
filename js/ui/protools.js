// Pro Tools (0.3.0): batch de imagens, biblioteca local de assets e
// presets profissionais. UI montável, zero dependências, sem paywall:
// tudo que aparece aqui funciona de verdade ou avisa o que falta.
//
// Uso (coordenador integra no editor):
//   import { mountProTools } from './protools.js';
//   const pro = mountProTools(containerEl, ctx);
//
// ctx (tudo opcional; sem uma função, a ação correspondente fica
// desabilitada com aviso na tela — nunca botão falso):
//   getProject?: () => projeto|null
//     Projeto no formato de core/project.js. Usado para salvar o sprite
//     atual (compositeFrame do frame ativo), a paleta (project.palette,
//     se getPalette não vier) e o personagem (última referência de
//     project.references, se getCharacterReference não vier).
//   getPalette?: () => string[]            paleta atual (#rrggbb)
//   applyPalette?: (colors, asset) => void aplica paleta da biblioteca
//   insertPixelsAsLayer?: (pixels, width, height, layerName) => void
//     pixels: Array<'#rrggbb'|null> linha a linha. Reuso de sprite (e do
//     buffer de personagem) como nova camada.
//   getCharacterReference?: () => referência|null  (consistency.js)
//   applyCharacterReference?: (reference, asset) => void
//   getCurrentConfig?: () => config        config atual do editor/foto,
//     para "salvar preset"; sem ela usa a config do batch desta tela.
//   applyPresetConfig?: (config, preset) => void
//     Recebe a config ao aplicar preset (ex.: preencher painel foto→pixel).
//     O batch desta tela é preenchido sempre, com ou sem esta função.
//   toast?: (message, kind?) => void       kind: 'ok'|'err'|undefined
//   storage?: adapter                      repassado à biblioteca
//   library?: store                        biblioteca já criada (library.js)
//
// Retorna { destroy, refresh, library, getBatchConfig }.
import { createBatchQueue, yieldToEventLoop } from '../core/batch.js';
import {
  createLibrary, listProfessionalPresets, applyPreset, createSpriteAsset,
  createPaletteAsset, createCharacterAsset,
} from '../core/library.js';
import { processImage } from '../core/processing.js';
import { compositeFrame } from '../core/project.js';
import { paletteToGPL, rgbToHex } from '../core/color.js';
import { encodeGIF } from '../core/gif.js';

const KIND_LABELS = { sprite: 'Sprite', palette: 'Paleta', character: 'Personagem', preset: 'Preset' };
const slug = (name) => (name || 'pixelforge').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pixelforge';
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, className, onClick) {
  const b = el('button', className || 'btn small', label);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
function labeled(labelText, control) {
  const label = el('label', 'field');
  label.append(el('span', null, labelText), control);
  return label;
}
function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function canvasFromPixels(pixels, width, height, scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx2d = canvas.getContext('2d');
  pixels.forEach((color, i) => {
    if (!color) return;
    ctx2d.fillStyle = color;
    ctx2d.fillRect((i % width) * scale, Math.floor(i / width) * scale, scale, scale);
  });
  return canvas;
}
function canvasFromImage(image, scale = 1) {
  const src = document.createElement('canvas');
  src.width = image.width;
  src.height = image.height;
  src.getContext('2d').putImageData(
    new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0,
  );
  if (scale === 1) return src;
  const out = document.createElement('canvas');
  out.width = image.width * scale;
  out.height = image.height * scale;
  const ctx2d = out.getContext('2d');
  ctx2d.imageSmoothingEnabled = false;
  ctx2d.drawImage(src, 0, 0, out.width, out.height);
  return out;
}
const imageToPixels = (image) => {
  const pixels = new Array(image.width * image.height).fill(null);
  for (let i = 0; i < pixels.length; i++) {
    const o = i * 4;
    if (image.data[o + 3] >= 128) pixels[i] = rgbToHex(image.data[o], image.data[o + 1], image.data[o + 2]);
  }
  return pixels;
};

// Decodifica um arquivo para RGBA com teto de 1024px no lado maior
// (mesmo teto do foto→pixel; o pipeline reduz daí). GIF animado entra
// pelo primeiro quadro — dito na tela.
async function decodeFile(file) {
  let bitmap;
  if (typeof createImageBitmap === 'function') {
    bitmap = await createImageBitmap(file);
  } else {
    const url = URL.createObjectURL(file);
    try {
      bitmap = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('o navegador não decodificou a imagem'));
        img.src = url;
      });
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  const srcW = bitmap.width, srcH = bitmap.height;
  const scale = Math.min(1, 1024 / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext('2d', { willReadFrequently: true });
  ctx2d.drawImage(bitmap, 0, 0, width, height);
  if (bitmap.close) bitmap.close();
  return { data: ctx2d.getImageData(0, 0, width, height).data, width, height };
}

export function mountProTools(container, ctx = {}) {
  if (!container) throw new Error('mountProTools: container obrigatório.');
  const library = ctx.library ?? createLibrary({ storage: ctx.storage });
  let extraConfig = {}; // chaves do preset que os controles não mostram
  let currentFps = 12; // fps do preset aplicado (export GIF)
  let batchQueue = null;
  let batchResults = []; // [{name, filename, image, palette, exportOpts}]
  let selectedFiles = [];

  container.innerHTML = '';
  const root = el('section', 'protools');
  root.append(el('h3', 'section-title', 'Ferramentas Pro'));
  const status = el('p', 'hint', '');
  status.setAttribute('role', 'status');
  const notify = (message, kind) => {
    status.textContent = message;
    status.style.color = kind === 'err' ? 'var(--danger)' : '';
    try { ctx.toast?.(message, kind); } catch { /* toast do editor não derruba a tela */ }
  };

  // ---------------------------------------------------------- batch
  const batchBox = el('div');
  batchBox.append(el('h4', null, 'Batch — várias imagens de uma vez'));
  batchBox.append(el('p', 'hint',
    'Selecione várias imagens, escolha preset/config e processe tudo com o mesmo pipeline do foto→pixel. '
    + 'GIF animado entra pelo primeiro quadro. Sem biblioteca de zip: downloads são individuais ou sequenciais.'));

  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.multiple = true;
  batchBox.append(labeled('Imagens', fileInput));

  const presetSelect = el('select');
  const widthInput = el('input'); widthInput.type = 'number'; widthInput.min = '1'; widthInput.max = '1024'; widthInput.placeholder = 'auto';
  const heightInput = el('input'); heightInput.type = 'number'; heightInput.min = '1'; heightInput.max = '1024'; heightInput.placeholder = 'auto';
  const colorsInput = el('input'); colorsInput.type = 'number'; colorsInput.min = '2'; colorsInput.max = '256'; colorsInput.value = '32';
  const ditherSelect = el('select');
  for (const [value, label] of [['none', 'Sem dithering'], ['floyd', 'Floyd–Steinberg'], ['bayer', 'Bayer'], ['atkinson', 'Atkinson']]) {
    const opt = el('option', null, label); opt.value = value; ditherSelect.append(opt);
  }
  ditherSelect.value = 'bayer';
  const intensityInput = el('input'); intensityInput.type = 'range'; intensityInput.min = '0'; intensityInput.max = '100'; intensityInput.value = '40';
  const intensityLabel = el('span', 'hint', '40%');
  intensityInput.addEventListener('input', () => { intensityLabel.textContent = `${intensityInput.value}%`; });
  const outlineCheck = el('input'); outlineCheck.type = 'checkbox';
  const removeBgCheck = el('input'); removeBgCheck.type = 'checkbox';
  const artifactsCheck = el('input'); artifactsCheck.type = 'checkbox'; artifactsCheck.checked = true;
  const formatSelect = el('select');
  for (const [value, label] of [['png', 'PNG'], ['gif', 'GIF (um quadro)']]) {
    const opt = el('option', null, label); opt.value = value; formatSelect.append(opt);
  }
  const scaleInput = el('input'); scaleInput.type = 'number'; scaleInput.min = '1'; scaleInput.max = '16'; scaleInput.value = '4';
  const suffixInput = el('input'); suffixInput.type = 'text'; suffixInput.value = '-pixel'; suffixInput.maxLength = 40;

  const controls = el('div');
  controls.append(
    labeled('Preset', presetSelect),
    labeled('Largura (vazio = proporcional)', widthInput),
    labeled('Altura (vazio = proporcional)', heightInput),
    labeled('Cores', colorsInput),
    labeled('Dithering', ditherSelect),
  );
  const intensityField = labeled('Intensidade do dithering', intensityInput);
  intensityField.append(intensityLabel);
  controls.append(intensityField);
  const checks = el('div', 'row wrap');
  for (const [check, label] of [[outlineCheck, 'Contorno'], [removeBgCheck, 'Remover fundo'], [artifactsCheck, 'Limpar artefatos']]) {
    const wrap = el('label', 'check');
    wrap.append(check, el('span', null, label));
    checks.append(wrap);
  }
  controls.append(checks, labeled('Formato de saída', formatSelect),
    labeled('Escala de exportação (×)', scaleInput), labeled('Sufixo do arquivo', suffixInput));
  batchBox.append(controls);

  const processBtn = button('Processar lote', 'btn primary');
  const cancelBtn = button('Cancelar', 'btn danger');
  cancelBtn.disabled = true;
  const downloadAllBtn = button('Baixar todos os resultados', 'btn');
  downloadAllBtn.disabled = true;
  const batchRow = el('div', 'row wrap');
  batchRow.append(processBtn, cancelBtn, downloadAllBtn);
  const progress = el('progress');
  progress.max = 100; progress.value = 0; progress.style.width = '100%';
  const batchStatus = el('p', 'hint', 'Nenhuma imagem selecionada.');
  const fileList = el('ul');
  fileList.style.listStyle = 'none';
  fileList.style.padding = '0';
  batchBox.append(batchRow, progress, batchStatus, fileList);

  function getBatchConfig() {
    const dim = (input) => {
      const n = Number(input.value);
      return input.value !== '' && Number.isFinite(n) && n >= 1
        ? Math.min(1024, Math.round(n)) : null;
    };
    return {
      ...extraConfig,
      width: dim(widthInput),
      height: dim(heightInput),
      colors: Math.max(2, Math.min(256, Math.round(Number(colorsInput.value) || 32))),
      dither: ditherSelect.value,
      ditherIntensity: Number(intensityInput.value) / 100,
      outline: outlineCheck.checked,
      removeBackground: removeBgCheck.checked,
      artifacts: artifactsCheck.checked,
    };
  }
  function getExportOpts() {
    return {
      format: formatSelect.value,
      scale: Math.max(1, Math.min(16, Math.round(Number(scaleInput.value) || 1))),
      suffix: suffixInput.value.trim() || '-pixel',
      fps: currentFps,
    };
  }
  function applyPresetToBatch(preset) {
    const applied = applyPreset(preset);
    const cfg = applied.config;
    const controlled = ['width', 'height', 'colors', 'dither', 'ditherIntensity',
      'outline', 'removeBackground', 'artifacts'];
    extraConfig = Object.fromEntries(
      Object.entries(cfg).filter(([key]) => !controlled.includes(key)),
    );
    widthInput.value = cfg.width ?? '';
    heightInput.value = cfg.height ?? '';
    if (cfg.colors) colorsInput.value = cfg.colors;
    if (cfg.dither) ditherSelect.value = cfg.dither;
    if (cfg.ditherIntensity !== undefined) {
      intensityInput.value = Math.round(cfg.ditherIntensity * 100);
      intensityLabel.textContent = `${intensityInput.value}%`;
    }
    outlineCheck.checked = Boolean(cfg.outline);
    removeBgCheck.checked = Boolean(cfg.removeBackground);
    artifactsCheck.checked = Boolean(cfg.artifacts);
    formatSelect.value = applied.export.format;
    scaleInput.value = applied.export.scale;
    suffixInput.value = applied.export.suffix;
    currentFps = applied.export.fps ?? 12;
    return applied;
  }

  function refreshPresetSelect(keepValue) {
    const previous = keepValue ?? presetSelect.value;
    presetSelect.innerHTML = '';
    const custom = el('option', null, 'Personalizado (controles abaixo)');
    custom.value = 'custom';
    presetSelect.append(custom);
    const proGroup = el('optgroup'); proGroup.label = 'Profissionais';
    for (const preset of listProfessionalPresets()) {
      const opt = el('option', null, preset.name);
      opt.value = `pro:${preset.id}`;
      proGroup.append(opt);
    }
    presetSelect.append(proGroup);
    const userPresets = library.listPresets();
    if (userPresets.length) {
      const userGroup = el('optgroup'); userGroup.label = 'Meus presets';
      for (const asset of userPresets) {
        const opt = el('option', null, asset.name);
        opt.value = `user:${asset.id}`;
        userGroup.append(opt);
      }
      presetSelect.append(userGroup);
    }
    presetSelect.value = [...presetSelect.options].some((o) => o.value === previous)
      ? previous : 'custom';
  }
  presetSelect.addEventListener('change', () => {
    const value = presetSelect.value;
    if (value === 'custom') { extraConfig = {}; return; }
    try {
      const preset = value.startsWith('pro:')
        ? listProfessionalPresets().find((p) => p.id === value.slice(4))
        : library.get(value.slice(5));
      if (!preset) throw new Error('preset não encontrado (foi excluído?)');
      const applied = applyPresetToBatch(preset);
      ctx.applyPresetConfig?.(applied.config, applied);
      notify(`Preset "${applied.name}" aplicado ao batch${ctx.applyPresetConfig ? ' e ao editor' : ''}.`, 'ok');
    } catch (err) {
      notify(`Não aplicou o preset: ${err.message}`, 'err');
    }
  });
  for (const control of [widthInput, heightInput, colorsInput, ditherSelect,
    intensityInput, outlineCheck, removeBgCheck, artifactsCheck]) {
    control.addEventListener('input', () => { presetSelect.value = 'custom'; });
  }

  function renderFileRows() {
    fileList.innerHTML = '';
    return selectedFiles.map((file) => {
      const row = el('li', 'row wrap');
      const thumb = el('span');
      thumb.style.cssText = 'display:inline-grid;place-items:center;width:48px;height:48px;flex:0 0 auto;';
      const name = el('span', null, file.name);
      name.style.flex = '1';
      name.style.minWidth = '8rem';
      const state = el('span', 'hint', 'aguardando');
      const downloadBtn = button('Baixar', 'btn small');
      downloadBtn.disabled = true;
      row.append(thumb, name, state, downloadBtn);
      fileList.append(row);
      return { thumb, state, downloadBtn };
    });
  }
  fileInput.addEventListener('change', () => {
    selectedFiles = [...fileInput.files];
    batchResults = [];
    downloadAllBtn.disabled = true;
    progress.value = 0;
    renderFileRows();
    batchStatus.textContent = selectedFiles.length
      ? `${selectedFiles.length} imagem(ns) selecionada(s).`
      : 'Nenhuma imagem selecionada.';
  });

  function downloadResult(result) {
    const { image, exportOpts, filename } = result;
    if (exportOpts.format === 'gif') {
      const gif = encodeGIF(
        [{ pixels: imageToPixels(image), durationMs: Math.round(1000 / (exportOpts.fps || 12)) }],
        image.width, image.height, { scale: exportOpts.scale },
      );
      downloadBlob(new Blob([gif], { type: 'image/gif' }), filename);
      return;
    }
    canvasFromImage(image, exportOpts.scale).toBlob((blob) => {
      if (blob) downloadBlob(blob, filename);
      else notify(`Não gerou o PNG de "${result.name}".`, 'err');
    }, 'image/png');
  }

  processBtn.addEventListener('click', async () => {
    if (!selectedFiles.length) {
      notify('Selecione pelo menos uma imagem para o batch.', 'err');
      return;
    }
    const config = getBatchConfig();
    const exportOpts = getExportOpts();
    const rows = renderFileRows();
    batchResults = [];
    downloadAllBtn.disabled = true;
    processBtn.disabled = true;
    cancelBtn.disabled = false;
    progress.value = 0;
    const usedNames = new Set();
    const uniqueFilename = (fileName) => {
      const base = slug(fileName.replace(/\.[^.]+$/, '')) + exportOpts.suffix;
      let candidate = `${base}.${exportOpts.format}`;
      let n = 2;
      while (usedNames.has(candidate)) candidate = `${base}-${n++}.${exportOpts.format}`;
      usedNames.add(candidate);
      return candidate;
    };
    batchQueue = createBatchQueue({
      concurrency: 1,
      onProgress: (event) => {
        progress.value = event.percent;
        batchStatus.textContent = event.phase === 'finish'
          ? `Lote terminado: ${event.succeeded} ok, ${event.failed} erro(s), ${event.cancelled} cancelado(s) de ${event.total}.`
          : `Processando ${event.done}/${event.total}${event.current ? ` — ${event.current}` : ''}`;
        const row = rows[event.index];
        if (!row) return;
        if (event.phase === 'start') row.state.textContent = 'processando…';
        else if (event.phase === 'error') row.state.textContent = `erro: ${event.error.message}`;
        else if (event.phase === 'cancelled') row.state.textContent = 'cancelado';
      },
    });
    selectedFiles.forEach((file, index) => {
      batchQueue.add({
        name: file.name,
        run: async () => {
          if (index > 0) await yieldToEventLoop();
          const decoded = await decodeFile(file);
          const { image, palette } = processImage(decoded, config);
          const result = {
            name: file.name,
            filename: uniqueFilename(file.name),
            image, palette, exportOpts,
          };
          batchResults.push(result);
          const row = rows[index];
          const thumbCanvas = canvasFromImage(image, 1);
          thumbCanvas.style.cssText = 'max-width:48px;max-height:48px;image-rendering:pixelated;';
          row.thumb.replaceChildren(thumbCanvas);
          row.state.textContent = `pronto: ${image.width}×${image.height}, ${palette.length} cores`;
          row.downloadBtn.disabled = false;
          row.downloadBtn.onclick = () => downloadResult(result);
          return result;
        },
      });
    });
    try {
      await batchQueue.run();
    } finally {
      processBtn.disabled = false;
      cancelBtn.disabled = true;
      downloadAllBtn.disabled = batchResults.length === 0;
      batchQueue = null;
    }
    if (batchResults.length) {
      notify(`${batchResults.length} imagem(ns) processada(s). Baixe individualmente ou todas em sequência.`, 'ok');
    }
  });
  cancelBtn.addEventListener('click', () => {
    if (batchQueue?.cancel()) batchStatus.textContent = 'Cancelando… (o item atual termina, o resto é cancelado)';
  });
  downloadAllBtn.addEventListener('click', async () => {
    downloadAllBtn.disabled = true;
    notify('Baixando em sequência — o navegador pode pedir permissão para vários downloads.');
    for (const result of batchResults) {
      downloadResult(result);
      await delay(400);
    }
    downloadAllBtn.disabled = false;
  });

  // ---------------------------------------------------------- presets
  const presetBox = el('div');
  presetBox.append(el('h4', null, 'Presets profissionais'));
  presetBox.append(el('p', 'hint',
    'Aplicar preenche o batch acima' + (ctx.applyPresetConfig ? ' e o painel do editor.' : '.')));
  const presetList = el('ul');
  presetList.style.listStyle = 'none';
  presetList.style.padding = '0';
  for (const preset of listProfessionalPresets()) {
    const row = el('li', 'row wrap');
    const text = el('span');
    text.style.flex = '1';
    text.style.minWidth = '10rem';
    text.append(el('strong', null, preset.name), el('br'), el('span', 'hint', preset.description));
    row.append(text, button('Aplicar', 'btn small', () => {
      try {
        const applied = applyPresetToBatch(preset);
        presetSelect.value = `pro:${preset.id}`;
        ctx.applyPresetConfig?.(applied.config, applied);
        notify(`Preset "${applied.name}" aplicado ao batch${ctx.applyPresetConfig ? ' e ao editor' : ''}.`, 'ok');
      } catch (err) {
        notify(`Não aplicou o preset: ${err.message}`, 'err');
      }
    }));
    presetList.append(row);
  }
  presetBox.append(presetList);
  const presetNameInput = el('input');
  presetNameInput.type = 'text';
  presetNameInput.placeholder = 'Nome do meu preset';
  const savePresetBtn = button('Salvar config atual como preset', 'btn');
  savePresetBtn.addEventListener('click', () => {
    const name = presetNameInput.value.trim();
    if (!name) { notify('Dê um nome ao preset antes de salvar.', 'err'); return; }
    try {
      const config = ctx.getCurrentConfig?.() ?? getBatchConfig();
      const asset = library.savePreset(name, config, { export: getExportOpts() });
      presetNameInput.value = '';
      refreshLibrary();
      notify(`Preset "${asset.name}" salvo na biblioteca (fonte: ${ctx.getCurrentConfig ? 'config do editor' : 'config do batch'}).`, 'ok');
    } catch (err) {
      notify(`Não salvou o preset: ${err.message}`, 'err');
    }
  });
  const savePresetRow = el('div', 'row wrap');
  savePresetRow.append(presetNameInput, savePresetBtn);
  presetBox.append(savePresetRow);

  // ---------------------------------------------------------- biblioteca
  const libraryBox = el('div');
  libraryBox.append(el('h4', null, 'Biblioteca local de assets'));
  libraryBox.append(el('p', 'hint', library.persistent
    ? 'Guardada neste aparelho (localStorage, limite de 5 MB). Exporte o JSON para backup.'
    : 'localStorage indisponível aqui: a biblioteca vive só nesta sessão. Exporte o JSON para não perder.'));
  const missing = [];
  if (!ctx.getProject) missing.push('salvar sprite/personagem (sem getProject)');
  if (!ctx.insertPixelsAsLayer) missing.push('inserir sprite como camada (sem insertPixelsAsLayer)');
  if (!ctx.applyPalette) missing.push('aplicar paleta no editor (sem applyPalette)');
  if (missing.length) {
    libraryBox.append(el('p', 'hint', `Indisponível nesta integração: ${missing.join('; ')}. O resto funciona (baixar, exportar, presets, batch).`));
  }

  const assetNameInput = el('input');
  assetNameInput.type = 'text';
  assetNameInput.placeholder = 'Nome ao salvar (vazio = automático)';
  const saveSpriteBtn = button('Salvar sprite atual', 'btn');
  const savePaletteBtn = button('Salvar paleta atual', 'btn');
  const saveCharacterBtn = button('Salvar personagem', 'btn');
  saveSpriteBtn.disabled = !ctx.getProject;
  savePaletteBtn.disabled = !ctx.getPalette && !ctx.getProject;
  saveCharacterBtn.disabled = !ctx.getCharacterReference && !ctx.getProject;

  saveSpriteBtn.addEventListener('click', () => {
    try {
      const project = ctx.getProject?.();
      if (!project) throw new Error('nenhum projeto aberto no editor');
      const pixels = compositeFrame(project, project.activeFrame ?? 0);
      if (!pixels.some(Boolean)) throw new Error('o sprite atual está vazio (frame sem pixels)');
      const asset = library.add(createSpriteAsset(
        assetNameInput.value.trim() || `${project.name || 'Sprite'} — frame ${(project.activeFrame ?? 0) + 1}`,
        pixels, project.width, project.height, { palette: project.palette },
      ));
      refreshLibrary();
      notify(`Sprite "${asset.name}" salvo na biblioteca.`, 'ok');
    } catch (err) { notify(`Não salvou o sprite: ${err.message}`, 'err'); }
  });
  savePaletteBtn.addEventListener('click', () => {
    try {
      const colors = ctx.getPalette?.() ?? ctx.getProject?.()?.palette;
      if (!colors?.length) throw new Error('nenhuma paleta atual disponível');
      const asset = library.add(createPaletteAsset(
        assetNameInput.value.trim() || `Paleta (${colors.length} cores)`, colors,
      ));
      refreshLibrary();
      notify(`Paleta "${asset.name}" salva na biblioteca.`, 'ok');
    } catch (err) { notify(`Não salvou a paleta: ${err.message}`, 'err'); }
  });
  saveCharacterBtn.addEventListener('click', () => {
    try {
      const reference = ctx.getCharacterReference?.()
        ?? ctx.getProject?.()?.references?.at(-1);
      if (!reference) {
        throw new Error('nenhuma referência de personagem no projeto (crie uma no painel de consistência)');
      }
      const asset = library.add(createCharacterAsset(
        assetNameInput.value.trim() || reference.name, reference,
      ));
      refreshLibrary();
      notify(`Personagem "${asset.name}" salvo na biblioteca.`, 'ok');
    } catch (err) { notify(`Não salvou o personagem: ${err.message}`, 'err'); }
  });
  const saveRow = el('div', 'row wrap');
  saveRow.append(assetNameInput, saveSpriteBtn, savePaletteBtn, saveCharacterBtn);
  libraryBox.append(saveRow);

  const searchInput = el('input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Buscar na biblioteca…';
  const kindSelect = el('select');
  for (const [value, label] of [['', 'Todos os tipos'], ['sprite', 'Sprites'], ['palette', 'Paletas'], ['character', 'Personagens'], ['preset', 'Presets']]) {
    const opt = el('option', null, label); opt.value = value; kindSelect.append(opt);
  }
  const searchRow = el('div', 'row wrap');
  searchRow.append(searchInput, kindSelect);
  const libraryMeta = el('p', 'hint', '');
  const assetList = el('ul');
  assetList.style.listStyle = 'none';
  assetList.style.padding = '0';
  libraryBox.append(searchRow, libraryMeta, assetList);

  const exportBtn = button('Exportar biblioteca (JSON)', 'btn');
  exportBtn.addEventListener('click', () => {
    downloadBlob(new Blob([library.exportJSON()], { type: 'application/json' }), 'pixelforge-biblioteca.json');
    notify(`Biblioteca exportada (${library.count} asset(s)).`, 'ok');
  });
  const importMode = el('select');
  for (const [value, label] of [['merge', 'Importar mesclando'], ['replace', 'Importar substituindo tudo']]) {
    const opt = el('option', null, label); opt.value = value; importMode.append(opt);
  }
  const importInput = el('input');
  importInput.type = 'file';
  importInput.accept = 'application/json,.json';
  importInput.addEventListener('change', async () => {
    const file = importInput.files[0];
    importInput.value = '';
    if (!file) return;
    if (importMode.value === 'replace' && library.count > 0
        && !window.confirm(`Substituir os ${library.count} asset(s) atuais pela biblioteca importada?`)) {
      return;
    }
    try {
      const report = library.importJSON(await file.text(), { mode: importMode.value });
      refreshLibrary();
      notify(`Importado: ${report.added} asset(s)${report.dropped ? `, ${report.dropped} inválido(s) descartado(s)` : ''}. Total: ${report.total}.`, 'ok');
    } catch (err) {
      notify(`Não importou: ${err.message}`, 'err');
    }
  });
  const importRow = el('div', 'row wrap');
  importRow.append(exportBtn, importMode, labeled('Arquivo da biblioteca', importInput));
  libraryBox.append(importRow);

  function assetMeta(asset) {
    const d = asset.data;
    if (asset.kind === 'sprite') return `${d.width}×${d.height}`;
    if (asset.kind === 'palette') return `${d.colors.length} cores`;
    if (asset.kind === 'character') return d.description || `${d.palette?.length ?? 0} cores de referência`;
    const cfg = d.config ?? {};
    return `${cfg.width ?? 'auto'}×${cfg.height ?? 'auto'}, ${cfg.colors ?? '?'} cores, ${cfg.dither ?? '?'}`;
  }
  function swatches(colors) {
    const box = el('span', 'palette small-pal');
    box.style.margin = '0';
    for (const color of colors.slice(0, 32)) {
      const sw = el('span', 'swatch');
      sw.style.background = color;
      sw.title = color;
      box.append(sw);
    }
    return box;
  }
  function assetActions(asset) {
    const actions = [];
    const d = asset.data;
    if (asset.kind === 'sprite') {
      const insert = button('Inserir como camada', 'btn small', () => {
        try {
          ctx.insertPixelsAsLayer(d.pixels, d.width, d.height, asset.name);
          notify(`Sprite "${asset.name}" inserido como camada.`, 'ok');
        } catch (err) { notify(`Não inseriu: ${err.message}`, 'err'); }
      });
      insert.disabled = !ctx.insertPixelsAsLayer;
      insert.title = ctx.insertPixelsAsLayer ? '' : 'Editor não forneceu insertPixelsAsLayer';
      actions.push(insert, button('Baixar PNG', 'btn small', () => {
        const scale = Math.max(1, Math.min(16, Math.floor(256 / Math.max(d.width, d.height)) || 1));
        canvasFromPixels(d.pixels, d.width, d.height, scale).toBlob((blob) => {
          if (blob) downloadBlob(blob, `${slug(asset.name)}.png`);
        }, 'image/png');
      }));
    } else if (asset.kind === 'palette') {
      const apply = button('Aplicar paleta', 'btn small', () => {
        try {
          ctx.applyPalette([...d.colors], asset);
          notify(`Paleta "${asset.name}" aplicada.`, 'ok');
        } catch (err) { notify(`Não aplicou a paleta: ${err.message}`, 'err'); }
      });
      apply.disabled = !ctx.applyPalette;
      apply.title = ctx.applyPalette ? '' : 'Editor não forneceu applyPalette';
      actions.push(apply, button('Baixar .gpl', 'btn small', () => {
        downloadBlob(new Blob([paletteToGPL(d.colors, asset.name)], { type: 'text/plain' }), `${slug(asset.name)}.gpl`);
      }));
    } else if (asset.kind === 'character') {
      let reusable = false;
      if (ctx.applyCharacterReference) {
        reusable = true;
        actions.push(button('Usar como referência', 'btn small', () => {
          try {
            ctx.applyCharacterReference({ ...d, name: asset.name }, asset);
            notify(`Personagem "${asset.name}" definido como referência.`, 'ok');
          } catch (err) { notify(`Não usou a referência: ${err.message}`, 'err'); }
        }));
      }
      if (d.buffer && ctx.insertPixelsAsLayer) {
        reusable = true;
        actions.push(button('Inserir desenho como camada', 'btn small', () => {
          ctx.insertPixelsAsLayer(d.buffer, d.width, d.height, asset.name);
          notify(`Desenho de "${asset.name}" inserido como camada.`, 'ok');
        }));
      }
      if (d.palette?.length && ctx.applyPalette) {
        reusable = true;
        actions.push(button('Aplicar paleta', 'btn small', () => {
          ctx.applyPalette([...d.palette], asset);
          notify(`Paleta de "${asset.name}" aplicada.`, 'ok');
        }));
      }
      if (!reusable) {
        actions.push(el('span', 'hint', 'Sem reuso nesta integração (falta applyCharacterReference/insertPixelsAsLayer/applyPalette); baixe o JSON.'));
      }
      actions.push(button('Baixar JSON', 'btn small', () => {
        downloadBlob(new Blob([JSON.stringify(asset, null, 2)], { type: 'application/json' }), `${slug(asset.name)}.json`);
      }));
    } else if (asset.kind === 'preset') {
      actions.push(button('Aplicar preset', 'btn small', () => {
        try {
          const applied = applyPresetToBatch(asset);
          presetSelect.value = `user:${asset.id}`;
          ctx.applyPresetConfig?.(applied.config, applied);
          notify(`Preset "${applied.name}" aplicado ao batch${ctx.applyPresetConfig ? ' e ao editor' : ''}.`, 'ok');
        } catch (err) { notify(`Não aplicou o preset: ${err.message}`, 'err'); }
      }));
    }
    actions.push(
      button('Renomear', 'btn small ghost', () => {
        const name = window.prompt('Novo nome:', asset.name);
        if (name === null) return;
        try {
          if (library.rename(asset.id, name)) { refreshLibrary(); notify(`Renomeado para "${name.trim()}".`, 'ok'); }
        } catch (err) { notify(`Não renomeou: ${err.message}`, 'err'); }
      }),
      button('Excluir', 'btn small danger', () => {
        if (!window.confirm(`Excluir "${asset.name}" da biblioteca?`)) return;
        library.remove(asset.id);
        refreshLibrary();
        notify(`"${asset.name}" excluído da biblioteca.`, 'ok');
      }),
    );
    return actions;
  }

  function refreshLibrary() {
    const assets = library.list({ query: searchInput.value, kind: kindSelect.value || undefined });
    libraryMeta.textContent = `${library.count} asset(s) na biblioteca`
      + ` (${(library.sizeBytes() / 1024).toFixed(1)} KB de ${(library.maxBytes / (1024 * 1024)).toFixed(0)} MB)`
      + (assets.length !== library.count ? ` — mostrando ${assets.length}` : '');
    assetList.innerHTML = '';
    if (!assets.length) {
      assetList.append(el('li', 'hint', library.count
        ? 'Nada bate com a busca/filtro.'
        : 'Biblioteca vazia: salve o sprite, a paleta ou um preset para começar.'));
    }
    for (const asset of [...assets].reverse()) {
      const row = el('li', 'row wrap');
      row.style.alignItems = 'flex-start';
      if (asset.kind === 'sprite') {
        const thumb = canvasFromPixels(asset.data.pixels, asset.data.width, asset.data.height, 1);
        thumb.style.cssText = 'width:48px;height:48px;object-fit:contain;image-rendering:pixelated;flex:0 0 auto;';
        row.append(thumb);
      }
      const text = el('span');
      text.style.flex = '1';
      text.style.minWidth = '10rem';
      text.append(
        el('strong', null, asset.name),
        el('span', 'hint', ` · ${KIND_LABELS[asset.kind]} · ${assetMeta(asset)} · ${new Date(asset.createdAt).toLocaleDateString('pt-BR')}`),
      );
      const colors = asset.kind === 'palette' ? asset.data.colors
        : asset.kind === 'character' ? asset.data.palette : null;
      if (colors?.length) text.append(el('br'), swatches(colors));
      row.append(text, ...assetActions(asset));
      assetList.append(row);
    }
    refreshPresetSelect();
  }
  searchInput.addEventListener('input', refreshLibrary);
  kindSelect.addEventListener('change', refreshLibrary);

  root.append(status, batchBox, presetBox, libraryBox);
  container.append(root);

  // Carga inicial: dado corrompido avisa e NÃO apaga nada sozinho — a
  // biblioteca começa vazia nesta sessão e só grava quando o usuário
  // salvar/importar algo (aí sim substitui o dado quebrado).
  try {
    // Biblioteca entregue já populada pelo coordenador não é sobrescrita.
    const report = library.count === 0
      ? library.load()
      : { loaded: false, dropped: 0 };
    if (report.loaded && report.dropped) {
      notify(`Biblioteca carregada com ${report.dropped} asset(s) inválido(s) descartado(s).`, 'err');
    }
  } catch (err) {
    notify(`Biblioteca guardada estava ilegível (${err.message}). Começando vazia nesta sessão; nada foi apagado ainda.`, 'err');
  }
  refreshLibrary();
  // Começa no preset profissional mais comum, já preenchido de verdade.
  presetSelect.value = 'pro:personagem-64';
  applyPresetToBatch(listProfessionalPresets().find((p) => p.id === 'personagem-64'));

  return {
    library,
    getBatchConfig,
    refresh: refreshLibrary,
    destroy() {
      batchQueue?.cancel();
      container.innerHTML = '';
    },
  };
}
