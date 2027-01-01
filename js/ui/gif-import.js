// UI de importação de GIF animado (PixelForge 0.3.0).
//
// mountGifImport(container, ctx) monta a seção inteira dentro de
// `container` (sem depender de ids do index.html nem de CSS novo: usa
// as classes existentes btn/row/field/hint/check/grow) e devolve
// { destroy, getState }.
//
// ctx:
// {
//   applyAnimation?: ({ width, height,
//                       frames: [{ pixels: Array<'#rrggbb'|null>,
//                                  durationMs }],
//                       palette: ['#rrggbb', ...],
//                       loopCount: null|0|n,  // null=1 vez, 0=infinito
//                       mode: 'preserve'|'convert',
//                       grid, source, warnings, name }) => void|Promise
//     Recebe a animação pronta para virar projeto/camadas. Sem ele o
//     botão "Aplicar como animação" fica desabilitado COM o motivo na
//     tela (prévia e conversão continuam funcionando).
//   toast?: (mensagem: string, kind?: 'ok'|'err') => void
//   maxFrames?: number   // teto de frames do projeto (padrão 240)
//   maxWidth?: number    // teto de largura do projeto (padrão 1024)
//   maxHeight?: number   // teto de altura do projeto (padrão 1024)
// }
//
// Arquivo: input .gif + arrastar-e-soltar no container. Teto de
// GIF_IMPORT_MAX_BYTES (20 MiB) com erro claro; a leitura é async e a
// decodificação roda depois de um respiro para a UI pintar "decodificando"
// (o decoder tem tetos próprios de frames/pixels — ver gif-decode.js).
// Erros aparecem na linha de status, sem travar a tela.
import { parseGIF, isGIF } from '../core/gif-decode.js';
import { gifToProjectFrames, detectPixelGrid } from '../core/gif-import.js';
import { PROCESSING_PRESETS } from '../core/processing.js';

export const GIF_IMPORT_MAX_BYTES = 20 * 1024 * 1024;
let mountCounter = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function numInput(label, value, min, max) {
  const wrap = el('label', null, `${label} `);
  const input = el('input');
  input.type = 'number';
  input.value = value;
  input.min = min; input.max = max; input.step = 1;
  input.style.width = '4.5rem';
  wrap.append(input);
  return { wrap, input };
}
const intOf = (input, fallback) => {
  const n = Math.round(Number(input.value));
  return Number.isFinite(n) ? n : fallback;
};
const loopText = (loopCount) => (loopCount === null ? 'toca 1 vez'
  : loopCount === 0 ? 'loop infinito' : `loop ${loopCount}x`);

export function mountGifImport(container, ctx = {}) {
  if (!container) throw new Error('mountGifImport: container é obrigatório.');
  const maxFrames = Math.max(1, Math.floor(ctx.maxFrames ?? 240));
  const maxWidth = Math.max(1, Math.floor(ctx.maxWidth ?? 1024));
  const maxHeight = Math.max(1, Math.floor(ctx.maxHeight ?? 1024));
  const canApply = typeof ctx.applyAnimation === 'function';
  mountCounter++;

  const state = {
    gif: null, // resultado de parseGIF
    name: '',
    grid: null,
    preview: 'original', // 'original' | 'result'
    result: null, // gifToProjectFrames cacheado (invalida ao mudar opção)
    frameIndex: 0,
    playing: true,
    timer: null,
    destroyed: false,
  };

  container.textContent = '';
  const root = el('div');
  container.append(root);

  const status = el('p', 'hint');
  status.setAttribute('role', 'status');
  const say = (msg, kind) => {
    status.textContent = msg;
    if (typeof ctx.toast === 'function') {
      try { ctx.toast(msg, kind); } catch { /* toast não derruba a tela */ }
    }
  };

  root.append(el('h3', null, 'Importar GIF animado'));
  root.append(el('p', 'hint',
    'Escolha um .gif (ou arraste para cá): ele vira animação editável, '
    + 'preservando os pixels ou convertendo para pixel art com paleta '
    + 'compartilhada entre os frames.'));

  const fileLabel = el('label', 'btn small file-btn', 'Escolher GIF');
  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = '.gif,image/gif';
  fileInput.hidden = true;
  fileLabel.append(fileInput);
  const playBtn = el('button', 'btn small ghost', 'Pausar prévia');
  playBtn.type = 'button';
  playBtn.disabled = true;
  const rowFile = el('div', 'row wrap');
  rowFile.append(fileLabel, playBtn);
  root.append(rowFile);

  const canvas = el('canvas');
  canvas.width = 1; canvas.height = 1;
  canvas.setAttribute('aria-label', 'Prévia animada do GIF');
  canvas.style.cssText = 'max-width:100%;height:auto;image-rendering:pixelated;'
    + 'border:1px solid var(--border);border-radius:6px;'
    + 'background:repeating-conic-gradient(var(--checker-a) 0% 25%,var(--checker-b) 0% 50%) 0 0/12px 12px';
  root.append(canvas);
  const info = el('p', 'hint', 'Nenhum GIF carregado ainda.');
  root.append(info);

  const previewRow = el('div', 'row wrap');
  const origBtn = el('button', 'btn small', 'Prévia: original');
  const resultBtn = el('button', 'btn small ghost', 'Prévia: resultado');
  origBtn.type = 'button';
  resultBtn.type = 'button';
  origBtn.disabled = resultBtn.disabled = true;
  previewRow.append(origBtn, resultBtn);
  root.append(previewRow);

  // ---------- Opções ----------
  const modeWrap = el('div', 'row wrap');
  const mkRadio = (value, label, checked) => {
    const wrap = el('label', 'check');
    const input = el('input');
    input.type = 'radio';
    input.name = `gif-import-mode-${mountCounter}`;
    input.value = value;
    input.checked = checked;
    wrap.append(input, document.createTextNode(` ${label}`));
    modeWrap.append(wrap);
    return input;
  };
  const preserveRadio = mkRadio('preserve', 'Preservar pixels originais', true);
  const convertRadio = mkRadio('convert', 'Converter p/ pixel art', false);
  root.append(modeWrap);

  const gridWrap = el('label', 'check');
  const gridCheck = el('input');
  gridCheck.type = 'checkbox';
  gridCheck.disabled = true;
  const gridText = document.createTextNode(' Reduzir pela grade detectada');
  gridWrap.append(gridCheck, gridText);
  root.append(gridWrap);

  const convertBox = el('div');
  const presetWrap = el('label', null, 'Preset ');
  const presetSel = el('select');
  presetSel.append(new Option('Nenhum', ''));
  for (const [id, preset] of Object.entries(PROCESSING_PRESETS)) {
    presetSel.append(new Option(`${preset.name} — ${preset.description}`, id));
  }
  presetWrap.append(presetSel);
  const widthIn = numInput('Largura (0=auto)', 0, 0, maxWidth);
  const colorsIn = numInput('Cores', 32, 2, 256);
  const ditherWrap = el('label', null, 'Dithering ');
  const ditherSel = el('select');
  for (const [value, label] of [['floyd', 'Floyd–Steinberg'], ['bayer', 'Bayer'],
    ['atkinson', 'Atkinson'], ['none', 'Nenhum']]) {
    ditherSel.append(new Option(label, value));
  }
  ditherWrap.append(ditherSel);
  const convertRow = el('div', 'row wrap');
  convertRow.append(presetWrap, widthIn.wrap, colorsIn.wrap, ditherWrap);
  convertBox.append(convertRow);
  convertBox.hidden = true;
  root.append(convertBox);

  const framesIn = numInput('Máx. frames', maxFrames, 1, maxFrames);
  const sampleIn = numInput('1 a cada', 1, 1, 100);
  const framesRow = el('div', 'row wrap');
  framesRow.append(framesIn.wrap, sampleIn.wrap);
  root.append(framesRow);
  const cutInfo = el('p', 'hint', '');
  root.append(cutInfo);

  const applyBtn = el('button', 'btn', 'Aplicar como animação');
  applyBtn.type = 'button';
  applyBtn.disabled = true;
  root.append(applyBtn);
  if (!canApply) {
    root.append(el('p', 'hint',
      'Aplicar desabilitado: esta tela não recebeu ctx.applyAnimation. '
      + 'A prévia e a conversão funcionam, mas nada é aplicado ao projeto.'));
  }
  root.append(status);

  // ---------- Prévia animada ----------
  const stopTimer = () => {
    if (state.timer !== null) { clearTimeout(state.timer); state.timer = null; }
  };
  function drawFrame() {
    if (!state.gif) return;
    const useResult = state.preview === 'result' && state.result;
    const frames = useResult ? state.result.frames : state.gif.frames;
    const w = useResult ? state.result.width : state.gif.width;
    const h = useResult ? state.result.height : state.gif.height;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      canvas.style.width = `${Math.min(w * 4, 320)}px`;
    }
    const index = state.frameIndex % frames.length;
    const frame = frames[index];
    const imageData = new ImageData(w, h);
    if (useResult) {
      frame.pixels.forEach((hex, i) => {
        if (!hex) return;
        const n = parseInt(hex.slice(1), 16);
        imageData.data.set([(n >> 16) & 255, (n >> 8) & 255, n & 255, 255], i * 4);
      });
    } else {
      imageData.data.set(frame.pixels);
    }
    canvas.getContext('2d').putImageData(imageData, 0, 0);
    return frame.durationMs ?? frame.delayMs ?? 100;
  }
  function schedule() {
    stopTimer();
    if (state.destroyed || !state.playing || !state.gif) return;
    const duration = drawFrame() ?? 100;
    state.timer = setTimeout(() => {
      state.frameIndex++;
      schedule();
    }, Math.max(20, duration));
  }
  playBtn.addEventListener('click', () => {
    state.playing = !state.playing;
    playBtn.textContent = state.playing ? 'Pausar prévia' : 'Reproduzir prévia';
    if (state.playing) schedule();
    else stopTimer();
  });

  // ---------- Opções -> conversão ----------
  function currentOpts() {
    const mode = convertRadio.checked ? 'convert' : 'preserve';
    const opts = {
      mode,
      maxWidth, maxHeight,
      maxFrames: Math.max(1, Math.min(maxFrames, intOf(framesIn.input, maxFrames))),
      sampleEvery: Math.max(1, intOf(sampleIn.input, 1)),
    };
    if (mode === 'preserve') {
      opts.reduceGrid = gridCheck.checked && !gridCheck.disabled;
    } else {
      const width = intOf(widthIn.input, 0);
      if (width > 0) opts.width = width;
      opts.colors = Math.max(2, Math.min(256, intOf(colorsIn.input, 32)));
      opts.dither = ditherSel.value;
      if (presetSel.value) opts.preset = presetSel.value;
    }
    return opts;
  }
  function refreshCutInfo() {
    if (!state.gif) { cutInfo.textContent = ''; return; }
    const total = state.gif.frames.length;
    let step = Math.max(1, intOf(sampleIn.input, 1));
    const cap = Math.max(1, Math.min(maxFrames, intOf(framesIn.input, maxFrames)));
    if (Math.ceil(total / step) > cap) step = Math.ceil(total / cap);
    const kept = Math.ceil(total / step);
    cutInfo.textContent = step > 1
      ? `Amostragem: ${kept} de ${total} frames (1 a cada ${step}); `
        + 'a duração dos pulados soma no frame mantido.'
      : `Todos os ${total} frames entram.`;
    if (state.gif.truncated) {
      cutInfo.textContent += ` Atenção: o arquivo tem ${state.gif.totalFrameCount} `
        + `frames e só ${total} foram decodificados.`;
    }
  }
  function invalidate() {
    state.result = null;
    if (state.preview === 'result') {
      state.preview = 'original';
      origBtn.className = 'btn small';
      resultBtn.className = 'btn small ghost';
      state.frameIndex = 0;
      schedule();
    }
    refreshCutInfo();
  }
  const onOption = () => {
    convertBox.hidden = !convertRadio.checked;
    gridWrap.style.opacity = preserveRadio.checked ? '' : '0.5';
    invalidate();
  };
  for (const input of [preserveRadio, convertRadio, gridCheck, widthIn.input,
    colorsIn.input, ditherSel, framesIn.input, sampleIn.input]) {
    input.addEventListener('change', onOption);
    input.addEventListener('input', onOption);
  }
  presetSel.addEventListener('change', () => {
    const preset = PROCESSING_PRESETS[presetSel.value];
    if (preset) {
      // Preset preenche os campos (editáveis depois); a conversão usa
      // os valores dos campos + ajustes/artefatos/contorno do preset.
      if (preset.width) widthIn.input.value = preset.width;
      if (preset.colors) colorsIn.input.value = preset.colors;
      if (preset.dither) ditherSel.value = preset.dither;
    }
    onOption();
  });

  function computeResult() {
    if (!state.gif) throw new Error('Nenhum GIF carregado.');
    if (!state.result) state.result = gifToProjectFrames(state.gif, currentOpts());
    return state.result;
  }
  const setPreview = (which) => {
    try {
      if (which === 'result') computeResult();
      state.preview = which;
      origBtn.className = which === 'original' ? 'btn small' : 'btn small ghost';
      resultBtn.className = which === 'result' ? 'btn small' : 'btn small ghost';
      state.frameIndex = 0;
      drawFrame();
      schedule();
      if (which === 'result') {
        const r = state.result;
        say(`Resultado: ${r.width}x${r.height}, ${r.frames.length} frames, `
          + `paleta de ${r.palette.length} cores (${r.mode}).`);
      }
    } catch (err) {
      say(`Não deu para converter: ${err.message}`, 'err');
    }
  };
  origBtn.addEventListener('click', () => setPreview('original'));
  resultBtn.addEventListener('click', () => setPreview('result'));

  applyBtn.addEventListener('click', async () => {
    if (!canApply || !state.gif) return;
    applyBtn.disabled = true;
    try {
      const result = computeResult();
      await ctx.applyAnimation({ ...result, name: state.name });
      say(`Animação aplicada: ${result.width}x${result.height}, `
        + `${result.frames.length} frames.`
        + (result.warnings.length ? ` ${result.warnings.join(' ')}` : ''), 'ok');
    } catch (err) {
      say(`Não deu para aplicar: ${err.message}`, 'err');
    } finally {
      applyBtn.disabled = !state.gif || !canApply;
    }
  });

  // ---------- Carregar arquivo ----------
  async function loadFile(file) {
    if (!file) return;
    stopTimer();
    if (file.size > GIF_IMPORT_MAX_BYTES) {
      say(`Arquivo grande demais: ${(file.size / 1048576).toFixed(1)} MiB `
        + `(limite ${GIF_IMPORT_MAX_BYTES / 1048576} MiB).`, 'err');
      return;
    }
    say(`Lendo ${file.name}...`);
    try {
      const buffer = await file.arrayBuffer();
      if (!isGIF(buffer)) {
        throw new Error('O arquivo não é um GIF (assinatura GIF87a/GIF89a ausente).');
      }
      say(`Decodificando ${file.name}...`);
      // Respiro para a UI pintar o status antes do decode síncrono
      // (limitado pelos tetos de frames/pixels do decoder).
      await new Promise((resolve) => setTimeout(resolve, 0));
      const gif = parseGIF(buffer);
      state.gif = gif;
      state.name = file.name.replace(/\.gif$/i, '');
      state.grid = detectPixelGrid(gif);
      state.result = null;
      state.preview = 'original';
      state.frameIndex = 0;
      const totalMs = gif.frames.reduce((s, f) => s + f.delayMs, 0);
      info.textContent = `${file.name}: ${gif.width}x${gif.height}, `
        + `${gif.totalFrameCount} frame(s), ${loopText(gif.loopCount)}, `
        + `duração ${(totalMs / 1000).toFixed(2)}s`
        + (gif.truncated ? ` (só ${gif.frames.length} decodificados)` : '')
        + (state.grid
          ? `. Pixel art ampliada ${state.grid.factor}x detectada `
            + `(grade real ${state.grid.width}x${state.grid.height}).`
          : '.');
      gridCheck.disabled = !state.grid;
      gridCheck.checked = Boolean(state.grid);
      gridText.textContent = state.grid
        ? ` Reduzir pela grade detectada (${state.grid.factor}x -> `
          + `${state.grid.width}x${state.grid.height}, sem perda)`
        : ' Reduzir pela grade detectada (nenhuma grade exata neste GIF)';
      playBtn.disabled = false;
      origBtn.disabled = resultBtn.disabled = false;
      applyBtn.disabled = !canApply;
      refreshCutInfo();
      drawFrame();
      schedule();
      say(gif.warnings.length ? gif.warnings.join(' ') : 'GIF carregado. Confira a prévia e aplique.');
    } catch (err) {
      state.gif = null;
      info.textContent = 'Nenhum GIF carregado.';
      playBtn.disabled = true;
      origBtn.disabled = resultBtn.disabled = true;
      applyBtn.disabled = true;
      say(`Não deu para importar: ${err.message}`, 'err');
    }
  }
  fileInput.addEventListener('change', () => {
    loadFile(fileInput.files?.[0]);
    fileInput.value = '';
  });
  const onDragOver = (event) => { event.preventDefault(); };
  const onDrop = (event) => {
    event.preventDefault();
    loadFile(event.dataTransfer?.files?.[0]);
  };
  container.addEventListener('dragover', onDragOver);
  container.addEventListener('drop', onDrop);

  return {
    destroy() {
      state.destroyed = true;
      stopTimer();
      container.removeEventListener('dragover', onDragOver);
      container.removeEventListener('drop', onDrop);
      root.remove();
    },
    getState() {
      return {
        name: state.name,
        gif: state.gif
          ? {
            width: state.gif.width, height: state.gif.height,
            frameCount: state.gif.totalFrameCount,
            loopCount: state.gif.loopCount,
          }
          : null,
        grid: state.grid,
        result: state.result,
      };
    },
  };
}
