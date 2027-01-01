// Cinematic Studio — UI montável (js/core/cinematic.js é a lógica).
//
// Interface para o coordenador (editor.js):
//   import { mountCinematic } from './cinematic.js';
//   const cine = mountCinematic(containerEl, {
//     getProject,          // () => projeto atual (opcional). Se o projeto
//                          // tiver .film, ele é usado; senão um filme novo
//                          // é criado e atribuído a project.film.
//     getFilm,             // () => filme salvo (opcional; vence project.film)
//     getCompositePixels,  // () => { pixels:[hex|null], width, height }
//                          // (opcional; sem ele, usa compositeFrame do
//                          // projeto/frame ativo para "capturar canvas")
//     onChange,            // (film) => persistir (chamado a cada edição)
//     toast,               // (msg) => aviso (opcional; só exportações/erros)
//   });
//   cine.getFilm(); cine.setFilm(film); cine.refresh(); cine.destroy();
//
// Tudo que aparece funciona de verdade ou avisa a limitação na própria UI
// (WebM depende de MediaRecorder; GIF sai reduzido e sem áudio; sequência
// PNG são downloads individuais numerados — sem lib de zip, zero deps).
import {
  createLayer, migrateFilm, serializeFilm, setFilmFormat,
  addScene, removeScene, moveScene, duplicateScene, totalDurationMs,
  sceneAtTime, renderFilmFrame, filmFrameTimes, cameraAt,
  interpolateKeyframes, validateFilm,
} from '../core/cinematic.js';
import { compositeFrame } from '../core/project.js';
import { encodeGIF } from '../core/gif.js';
import { rgbToHex } from '../core/color.js';
import { patchWebMDuration } from '../core/webm.js';
import { validateExportSize } from '../core/export-guard.js';
import { exportWebMOffline, webCodecsSupported, acquireWakeLock } from './video-export.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (name) => (name || 'filme').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'filme';
const fmtTime = (ms) => {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s % 1) * 10)}`;
};
function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const numField = (label, field, value, step = 'any', extra = '') =>
  `<label class="pf-cine-num">${label}<input type="number" step="${step}" data-field="${field}" value="${esc(value)}" ${extra}></label>`;

export function mountCinematic(container, ctx = {}) {
  const project = () => { try { return ctx.getProject?.() || null; } catch { return null; } };
  let film = migrateFilm(ctx.getFilm?.() ?? project()?.film);
  const p0 = project();
  if (p0 && p0.film !== film) p0.film = film;

  let selScene = 0;
  let selLayer = 0;
  let playing = false;
  let currentMs = 0;
  let rafId = null;
  let lastTick = 0;
  let exporting = false;
  const assets = new Map(); // layerId -> HTMLImageElement (imageDataUrl)
  const audioEl = new Audio();
  audioEl.preload = 'auto';
  if (film.audio.dataUrl) audioEl.src = film.audio.dataUrl;

  container.innerHTML = `
  <style>
    .pf-cine { display:flex; flex-direction:column; gap:.7rem; }
    .pf-cine canvas.pf-cine-preview { width:100%; height:auto; background:#000;
      border:1px solid var(--border,#3a3f4a); border-radius:8px; }
    .pf-cine-row { display:flex; gap:.4rem; flex-wrap:wrap; align-items:center; }
    .pf-cine-grid { display:flex; gap:.5rem; flex-wrap:wrap; }
    .pf-cine-num { display:flex; flex-direction:column; gap:.15rem; font-size:.82rem;
      color:var(--muted,#9aa3b2); flex:1 1 5.2rem; }
    .pf-cine-num input, .pf-cine-num select { width:100%; }
    .pf-cine-list { display:flex; flex-direction:column; gap:.3rem; }
    .pf-cine-item { display:flex; gap:.35rem; align-items:center; text-align:left;
      background:var(--panel2,#2b2f38); border:1px solid var(--border,#3a3f4a);
      border-radius:7px; padding:.35rem .5rem; color:inherit; cursor:pointer; width:100%; }
    .pf-cine-item.active { border-color:var(--accent,#e8b44a); }
    .pf-cine-item .grow { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .pf-cine h4 { margin:.4rem 0 .1rem; }
    .pf-cine input[type="range"] { flex:1; }
    .pf-cine textarea { width:100%; }
  </style>
  <div class="pf-cine">
    <div class="pf-cine-row">
      <label class="pf-cine-num">Formato
        <select data-field="format">
          <option value="16:9">16:9 (640×360)</option>
          <option value="9:16">9:16 (360×640)</option>
          <option value="1:1">1:1 (540×540)</option>
        </select></label>
      ${numField('fps do filme', 'fps', film.fps, '1', 'min="1" max="60"')}
      <span class="hint" data-role="total"></span>
    </div>

    <canvas class="pf-cine-preview" data-role="preview" aria-label="Prévia do filme"></canvas>
    <div class="pf-cine-row">
      <button class="btn small primary" type="button" data-act="play">▶ Reproduzir</button>
      <label class="check"><input type="checkbox" data-field="loop" checked> Loop</label>
      <input type="range" min="0" step="10" value="0" data-field="progress" aria-label="Posição no filme">
      <span class="hint" data-role="time">0:00.0</span>
    </div>
    <p class="hint" data-role="now"></p>

    <h4>Cenas</h4>
    <div class="pf-cine-list" data-role="scene-list"></div>
    <div class="pf-cine-row">
      <button class="btn small" type="button" data-act="add-scene">+ Cena</button>
      <button class="btn small ghost" type="button" data-act="dup-scene">Duplicar</button>
      <button class="btn small ghost" type="button" data-act="scene-up">↑</button>
      <button class="btn small ghost" type="button" data-act="scene-down">↓</button>
      <button class="btn small ghost danger" type="button" data-act="del-scene">Excluir cena</button>
    </div>
    <div data-role="scene-editor"></div>

    <h4>Camadas da cena</h4>
    <div class="pf-cine-list" data-role="layer-list"></div>
    <div class="pf-cine-row">
      <button class="btn small" type="button" data-act="add-color">+ Camada de cor</button>
      <button class="btn small" type="button" data-act="capture-bg">Capturar canvas como fundo</button>
      <button class="btn small" type="button" data-act="capture-char">Capturar canvas como personagem</button>
      <button class="btn small ghost" type="button" data-act="layer-up">↑</button>
      <button class="btn small ghost" type="button" data-act="layer-down">↓</button>
      <button class="btn small ghost danger" type="button" data-act="del-layer">Excluir camada</button>
    </div>
    <div data-role="layer-editor"></div>

    <h4>Áudio</h4>
    <div class="pf-cine-row">
      <label class="btn small ghost">Importar áudio
        <input type="file" accept="audio/*" data-field="audio-file" hidden></label>
      <span class="hint" data-role="audio-name">Sem áudio</span>
      <button class="btn small ghost danger" type="button" data-act="remove-audio">Remover</button>
    </div>
    <p class="hint">O áudio toca sincronizado na prévia (play/pause/busca) e entra no WebM
      quando o navegador permite misturar. Áudio muito grande pode não caber no salvamento do projeto.</p>

    <h4>Exportar</h4>
    <div class="pf-cine-row">
      ${numField('fps de exportação (GIF/PNG)', 'export-fps', 12, '1', 'min="1" max="30"')}
    </div>
    <div class="pf-cine-row">
      <button class="btn small primary" type="button" data-act="export-webm">Exportar WebM</button>
      <button class="btn small" type="button" data-act="export-webm-offline" hidden>WebM offline (rápido, sem áudio)</button>
      <button class="btn small" type="button" data-act="export-gif">Exportar GIF</button>
      <button class="btn small" type="button" data-act="export-png">Sequência PNG</button>
      <button class="btn small ghost" type="button" data-act="export-json">Filme (.json)</button>
    </div>
    <p class="hint" data-role="export-notes"></p>
    <p class="hint" role="status" data-role="status"></p>
  </div>`;

  const q = (sel) => container.querySelector(sel);
  const preview = q('[data-role="preview"]');
  const previewCtx = preview.getContext('2d');
  const webmType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    .find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  const webmBtn = q('[data-act="export-webm"]');
  if (!webmType || !preview.captureStream) {
    webmBtn.disabled = true;
    webmBtn.title = 'Este navegador não suporta MediaRecorder/captureStream.';
  }
  const offlineBtn = q('[data-act="export-webm-offline"]');
  if (webCodecsSupported()) offlineBtn.hidden = false;
  q('[data-role="export-notes"]').textContent =
    'WebM grava em tempo real (dura o tempo do filme) na resolução cheia, com áudio se houver e o navegador deixar misturar. '
    + (webCodecsSupported()
      ? 'WebM offline codifica frame a frame (mais rápido que tempo real, com seek, sem áudio). '
      : 'Este navegador não tem WebCodecs, então não há exportação offline rápida aqui. ')
    + 'GIF sai reduzido (máx. 320px de largura, máx. 12fps) e sem áudio. '
    + 'Sequência PNG baixa um manifesto .json + PNGs numerados, um download por frame — o navegador pode pedir permissão para vários downloads (sem lib de zip aqui).';

  const scene = () => film.scenes[Math.min(selScene, film.scenes.length - 1)];
  const layer = () => scene()?.layers[Math.min(selLayer, Math.max(0, scene().layers.length - 1))];
  const status = (msg, toastIt = false) => {
    q('[data-role="status"]').textContent = msg;
    if (toastIt) ctx.toast?.(msg);
  };
  const emit = () => { const p = project(); if (p) p.film = film; ctx.onChange?.(film); };

  function preloadAssets() {
    for (const sc of film.scenes) for (const l of sc.layers) {
      if (l.source.type === 'imageDataUrl' && !assets.has(l.id)) {
        const img = new Image();
        img.onload = () => draw();
        img.src = l.source.dataUrl;
        assets.set(l.id, img);
      }
    }
  }
  const assetsReady = () => Promise.all([...assets.values()]
    .filter((img) => !img.complete)
    .map((img) => new Promise((resolve) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
      setTimeout(resolve, 5000);
    })));

  function draw() {
    renderFilmFrame(previewCtx, film, currentMs, assets);
    const total = totalDurationMs(film);
    const bar = q('[data-field="progress"]');
    bar.max = String(Math.max(0, total));
    if (document.activeElement !== bar) bar.value = String(Math.round(currentMs));
    q('[data-role="time"]').textContent = `${fmtTime(currentMs)} / ${fmtTime(total)}`;
    const at = sceneAtTime(film, currentMs);
    q('[data-role="now"]').textContent = at
      ? `Cena ${at.index + 1}/${film.scenes.length}: ${at.scene.name}` : '';
    q('[data-role="total"]').textContent =
      `${film.width}×${film.height} · ${film.scenes.length} cena(s) · ${fmtTime(total)}`;
  }

  // ---------- listas e editores ----------
  function renderSceneList() {
    q('[data-role="scene-list"]').innerHTML = film.scenes.map((sc, i) => `
      <button type="button" class="pf-cine-item ${i === selScene ? 'active' : ''}"
        data-act="select-scene" data-i="${i}">
        <span class="grow">${i + 1}. ${esc(sc.name)}</span>
        <span class="hint">${(sc.durationMs / 1000).toFixed(1)}s${sc.transition.type === 'fade' ? ' · fade' : ''}</span>
      </button>`).join('');
  }
  function renderLayerList() {
    const sc = scene();
    q('[data-role="layer-list"]').innerHTML = sc.layers.length
      ? sc.layers.map((l, i) => `
        <button type="button" class="pf-cine-item ${i === selLayer ? 'active' : ''}"
          data-act="select-layer" data-i="${i}">
          <span class="grow">${i + 1}. ${esc(l.name)}</span>
          <span class="hint">${esc(l.kind)} · ${esc(l.source.type)}</span>
        </button>`).join('')
      : '<p class="hint">Sem camadas: a cena sai preta (só legenda/partículas). Adicione uma camada.</p>';
  }
  function kfPair(values) {
    return `<div class="pf-cine-grid">${values}</div>`;
  }
  function renderSceneEditor() {
    const sc = scene();
    const cam0 = cameraAt(sc, 0), cam1 = cameraAt(sc, 1);
    const p = sc.particles;
    q('[data-role="scene-editor"]').innerHTML = `
      <div class="pf-cine-grid">
        <label class="pf-cine-num">Nome da cena
          <input type="text" data-field="scene-name" value="${esc(sc.name)}"></label>
        ${numField('Duração (s)', 'scene-duration', (sc.durationMs / 1000).toFixed(2), '0.1', 'min="0.1"')}
        <label class="pf-cine-num">Transição de entrada
          <select data-field="scene-transition">
            <option value="cut" ${sc.transition.type === 'cut' ? 'selected' : ''}>Corte</option>
            <option value="fade" ${sc.transition.type === 'fade' ? 'selected' : ''}>Fade</option>
          </select></label>
        ${numField('Fade (ms)', 'scene-transition-ms', sc.transition.durationMs, '50', 'min="0"')}
      </div>
      <label class="pf-cine-num">Legenda da cena
        <textarea rows="2" data-field="scene-text" placeholder="Texto que aparece embaixo do quadro">${esc(sc.text)}</textarea></label>
      <h4>Câmera (início → fim da cena)</h4>
      ${kfPair(`
        ${numField('Início x', 'cam0-x', cam0.x)}${numField('Início y', 'cam0-y', cam0.y)}
        ${numField('Início zoom', 'cam0-zoom', cam0.zoom, '0.05', 'min="0.1"')}
        ${numField('Fim x', 'cam1-x', cam1.x)}${numField('Fim y', 'cam1-y', cam1.y)}
        ${numField('Fim zoom', 'cam1-zoom', cam1.zoom, '0.05', 'min="0.1"')}`)}
      <h4>Partículas</h4>
      <div class="pf-cine-grid">
        <label class="pf-cine-num">Tipo
          <select data-field="part-type">
            ${['none', 'rain', 'snow', 'dust'].map((t) =>
              `<option value="${t}" ${p.type === t ? 'selected' : ''}>${{ none: 'Nenhuma', rain: 'Chuva', snow: 'Neve', dust: 'Poeira' }[t]}</option>`).join('')}
          </select></label>
        ${numField('Quantidade', 'part-count', p.count, '10', 'min="0" max="2000"')}
        ${numField('Velocidade', 'part-speed', p.speed, '0.1', 'min="0" max="10"')}
        ${numField('Tamanho', 'part-size', p.size, '0.5', 'min="0.5" max="32"')}
        ${numField('Opacidade', 'part-opacity', p.opacity, '0.05', 'min="0" max="1"')}
        ${numField('Seed', 'part-seed', p.seed, '1')}
        <label class="pf-cine-num">Cor<input type="color" data-field="part-color" value="${esc(p.color)}"></label>
      </div>`;
  }
  function renderLayerEditor() {
    const l = layer();
    const box = q('[data-role="layer-editor"]');
    if (!l) { box.innerHTML = ''; return; }
    const base = { x: l.x, y: l.y, scale: l.scale, opacity: l.opacity };
    const k0 = interpolateKeyframes(l.keyframes, 0, base);
    const k1 = interpolateKeyframes(l.keyframes, 1, base);
    const colorFields = l.source.type === 'color' ? `
      <div class="pf-cine-grid">
        <label class="pf-cine-num">Cor<input type="color" data-field="layer-color" value="${esc(l.source.color)}"></label>
        <label class="pf-cine-num">Cor 2 (gradiente)<input type="color" data-field="layer-color2" value="${esc(l.source.color2 || l.source.color)}"></label>
        <button class="btn small ghost" type="button" data-act="clear-grad">Sem gradiente</button>
      </div>` : `<p class="hint">Fonte: ${esc(l.source.type)}${l.source.width ? ` ${l.source.width}×${l.source.height}` : ''}.</p>`;
    box.innerHTML = `
      <div class="pf-cine-grid">
        <label class="pf-cine-num">Nome da camada
          <input type="text" data-field="layer-name" value="${esc(l.name)}"></label>
        <label class="pf-cine-num">Tipo
          <select data-field="layer-kind">
            ${['background', 'character', 'overlay'].map((k) =>
              `<option value="${k}" ${l.kind === k ? 'selected' : ''}>${{ background: 'Fundo', character: 'Personagem', overlay: 'Overlay' }[k]}</option>`).join('')}
          </select></label>
        ${numField('Parallax (0–1)', 'layer-parallax', l.parallax, '0.05', 'min="0" max="2"')}
        ${numField('Opacidade', 'layer-opacity', l.opacity, '0.05', 'min="0" max="1"')}
        ${numField('x', 'layer-x', l.x)}${numField('y', 'layer-y', l.y)}
        ${numField('Escala', 'layer-scale', l.scale, '0.1', 'min="0.01"')}
      </div>
      ${colorFields}
      <h4>Keyframes da camada (início → fim) ${l.keyframes.length ? '' : '<span class="hint">— editar cria os dois</span>'}</h4>
      ${kfPair(`
        ${numField('Início x', 'kf0-x', k0.x)}${numField('Início y', 'kf0-y', k0.y)}
        ${numField('Início escala', 'kf0-scale', k0.scale, '0.1', 'min="0.01"')}
        ${numField('Início opacidade', 'kf0-opacity', k0.opacity, '0.05', 'min="0" max="1"')}
        ${numField('Fim x', 'kf1-x', k1.x)}${numField('Fim y', 'kf1-y', k1.y)}
        ${numField('Fim escala', 'kf1-scale', k1.scale, '0.1', 'min="0.01"')}
        ${numField('Fim opacidade', 'kf1-opacity', k1.opacity, '0.05', 'min="0" max="1"')}`)}
      <button class="btn small ghost" type="button" data-act="clear-kf">Remover keyframes</button>`;
  }
  function renderAudio() {
    q('[data-role="audio-name"]').textContent = film.audio.dataUrl
      ? `Áudio: ${film.audio.name || 'sem nome'}` : 'Sem áudio';
  }
  function refresh() {
    selScene = Math.max(0, Math.min(selScene, film.scenes.length - 1));
    selLayer = Math.max(0, Math.min(selLayer, Math.max(0, scene().layers.length - 1)));
    q('[data-field="format"]').value = film.format;
    q('[data-field="fps"]').value = String(film.fps);
    preview.width = film.width;
    preview.height = film.height;
    preloadAssets();
    renderSceneList(); renderSceneEditor(); renderLayerList(); renderLayerEditor(); renderAudio();
    draw();
  }
  const changed = (structural = false) => { emit(); if (structural) refresh(); else draw(); };

  // ---------- reprodução ----------
  function syncAudioToPreview() {
    if (!film.audio.dataUrl) return;
    try { audioEl.currentTime = currentMs / 1000; } catch { /* metadata ainda não carregou */ }
  }
  function setPlaying(next) {
    playing = next;
    q('[data-act="play"]').textContent = playing ? '⏸ Pausar' : '▶ Reproduzir';
    if (playing) {
      if (currentMs >= totalDurationMs(film)) currentMs = 0;
      syncAudioToPreview();
      if (film.audio.dataUrl) audioEl.play().catch(() => status('O navegador bloqueou o áudio da prévia; toque em Reproduzir de novo.'));
      lastTick = performance.now();
      const tick = (now) => {
        if (!playing) return;
        currentMs += now - lastTick;
        lastTick = now;
        const total = totalDurationMs(film);
        if (currentMs >= total) {
          if (q('[data-field="loop"]').checked && total > 0) {
            currentMs %= total;
            syncAudioToPreview();
            if (film.audio.dataUrl) audioEl.play().catch(() => {});
          } else {
            currentMs = total;
            setPlaying(false);
          }
        }
        draw();
        if (playing) rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } else {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      audioEl.pause();
      draw();
    }
  }

  // ---------- captura do canvas do editor ----------
  function capturePixels() {
    let raw = null;
    try { raw = ctx.getCompositePixels?.(); } catch { raw = null; }
    const p = project();
    if (raw) {
      const pixels = Array.isArray(raw) ? raw : (raw.pixels || raw.cells || raw.data);
      const width = raw.width || p?.width;
      const height = raw.height || p?.height;
      if (Array.isArray(pixels) && width > 0 && height > 0 && pixels.length >= width * height) {
        return { pixels: pixels.slice(0, width * height), width, height };
      }
    }
    if (p && Array.isArray(p.frames) && Array.isArray(p.layers)) {
      return { pixels: compositeFrame(p, p.activeFrame || 0), width: p.width, height: p.height };
    }
    return null;
  }
  function captureAs(kind) {
    const cap = capturePixels();
    if (!cap) {
      status('Sem acesso aos pixels do editor (getCompositePixels/getProject não forneceram). Nada capturado.', true);
      return;
    }
    const scale = kind === 'background'
      ? Math.max(film.width / cap.width, film.height / cap.height)
      : Math.min((film.height * 0.7) / cap.height, (film.width * 0.8) / cap.width);
    const l = createLayer(kind, {
      name: kind === 'background' ? 'Fundo capturado' : 'Personagem capturado',
      scale: Math.round(scale * 100) / 100,
      y: kind === 'character' ? Math.round(film.height * 0.08) : 0,
      source: { type: 'pixels', width: cap.width, height: cap.height, pixels: cap.pixels },
    });
    const sc = scene();
    if (kind === 'background') { sc.layers.unshift(l); selLayer = 0; }
    else { sc.layers.push(l); selLayer = sc.layers.length - 1; }
    status(`Canvas capturado como ${kind === 'background' ? 'fundo' : 'personagem'} (${cap.width}×${cap.height}, escala ${l.scale}).`);
    changed(true);
  }

  // ---------- exportações ----------
  const filmSlug = () => slug(project()?.name || 'filme');
  function renderCanvas(w, h, ms) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    renderFilmFrame(c.getContext('2d'), film, ms, assets);
    return c;
  }
  const canvasBlob = (c) => new Promise((resolve) => c.toBlob(resolve, 'image/png'));
  function setExporting(next) {
    exporting = next;
    for (const act of ['export-webm', 'export-webm-offline', 'export-gif', 'export-png', 'export-json']) {
      const btn = q(`[data-act="${act}"]`);
      if (btn) btn.disabled = next || (act === 'export-webm' && !webmType);
    }
  }
  const exportFps = () => Math.max(1, Math.min(30, Number(q('[data-field="export-fps"]').value) || 12));

  async function exportWebM() {
    if (!webmType) { status('WebM não suportado neste navegador (MediaRecorder/captureStream). Use GIF ou PNG.', true); return; }
    setPlaying(false);
    setExporting(true);
    await assetsReady();
    const canvas = document.createElement('canvas');
    canvas.width = film.width; canvas.height = film.height;
    const cctx = canvas.getContext('2d');
    const stream = canvas.captureStream(film.fps);
    let audioCtx = null, exportAudio = null, audioNote = '';
    if (film.audio.dataUrl) {
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        exportAudio = new Audio(film.audio.dataUrl);
        const source = audioCtx.createMediaElementSource(exportAudio);
        const dest = audioCtx.createMediaStreamDestination();
        source.connect(dest);
        for (const track of dest.stream.getAudioTracks()) stream.addTrack(track);
        audioNote = ' com áudio';
      } catch {
        audioNote = ' (sem áudio: o navegador não deixou misturar)';
        audioCtx = null; exportAudio = null;
      }
    }
    const recorder = new MediaRecorder(stream, { mimeType: webmType, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise((resolve) => { recorder.onstop = resolve; });
    const total = totalDurationMs(film);
    const releaseWakeLock = await acquireWakeLock();
    status(`Gravando WebM em tempo real (${fmtTime(total)})… não troque de aba.`);
    renderFilmFrame(cctx, film, 0, assets);
    recorder.start(250);
    if (exportAudio) { try { await audioCtx.resume(); await exportAudio.play(); } catch { /* segue sem som */ } }
    const start = performance.now();
    await new Promise((resolve) => {
      const tick = (now) => {
        const elapsed = now - start;
        renderFilmFrame(cctx, film, Math.min(elapsed, total), assets);
        if (elapsed >= total) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    recorder.stop();
    await done;
    releaseWakeLock();
    if (exportAudio) exportAudio.pause();
    if (audioCtx) audioCtx.close().catch(() => {});
    // MediaRecorder pode sair sem Duration (seek quebrado): conserta
    // sem re-codificar quando dá; se não der, baixa o original mesmo.
    let blob = new Blob(chunks, { type: 'video/webm' });
    try {
      const patched = patchWebMDuration(new Uint8Array(await blob.arrayBuffer()), total);
      if (patched.patched) blob = new Blob([patched.bytes], { type: 'video/webm' });
    } catch { /* mantém o original */ }
    download(blob, `${filmSlug()}.webm`);
    setExporting(false);
    status(`WebM ${film.width}×${film.height} baixado${audioNote}.`, true);
  }

  async function exportWebMOfflineFilm() {
    const fps = Math.max(1, Math.min(30, film.fps || 24));
    const total = totalDurationMs(film);
    const times = filmFrameTimes(film, fps);
    const sizeCheck = validateExportSize(film.width, film.height);
    if (!sizeCheck.ok) {
      status(`Filme grande demais para exportar neste aparelho: ${sizeCheck.problems.join('; ')}. Reduza o formato.`, true);
      return;
    }
    setPlaying(false);
    setExporting(true);
    await assetsReady();
    try {
      const { blob, codec, frames } = await exportWebMOffline({
        width: film.width, height: film.height, fps,
        timesMs: times, durationMs: total,
        renderFrame: (canvas, ms) => renderFilmFrame(canvas.getContext('2d'), film, ms, assets),
        onProgress: (doneCount, totalCount) => {
          if (doneCount % 10 === 0 || doneCount === totalCount) {
            status(`Codificando WebM offline… frame ${doneCount}/${totalCount}`);
          }
        },
      });
      download(blob, `${filmSlug()}.webm`);
      status(`WebM offline ${film.width}×${film.height} (${codec.toUpperCase()}, ${frames} frames, sem áudio) baixado.`, true);
    } catch (err) {
      status(`WebM offline falhou: ${err.message} Use o WebM em tempo real.`, true);
    }
    setExporting(false);
  }

  async function exportGIF() {
    const fps = Math.min(exportFps(), 12);
    const times = filmFrameTimes(film, fps);
    if (times.length > 600) {
      status(`GIF teria ${times.length} frames (limite 600 aqui). Encurte o filme ou baixe o fps de exportação.`, true);
      return;
    }
    setExporting(true);
    await assetsReady();
    const scale = Math.min(1, 320 / film.width);
    const w = Math.max(2, Math.round(film.width * scale));
    const h = Math.max(2, Math.round(film.height * scale));
    const frames = [];
    for (let i = 0; i < times.length; i++) {
      const c = renderCanvas(w, h, times[i]);
      const data = c.getContext('2d').getImageData(0, 0, w, h).data;
      const pixels = new Array(w * h);
      for (let px = 0; px < w * h; px++) {
        pixels[px] = data[px * 4 + 3] < 128 ? null
          : rgbToHex(data[px * 4], data[px * 4 + 1], data[px * 4 + 2]);
      }
      frames.push({ pixels, durationMs: Math.round(1000 / fps) });
      if (i % 10 === 9) {
        status(`Gerando GIF… frame ${i + 1}/${times.length}`);
        await new Promise((r) => requestAnimationFrame(r));
      }
    }
    try {
      const gif = encodeGIF(frames, w, h, { scale: 1, loop: true });
      download(new Blob([gif], { type: 'image/gif' }), `${filmSlug()}.gif`);
      status(`GIF ${w}×${h}, ${frames.length} frames a ${fps}fps, baixado (sem áudio).`, true);
    } catch (err) {
      status(`GIF falhou: ${err.message}`, true);
    }
    setExporting(false);
  }

  async function exportPNGSequence() {
    const fps = exportFps();
    const times = filmFrameTimes(film, fps);
    if (times.length > 240) {
      status(`Sequência teria ${times.length} PNGs (limite 240 downloads aqui). Baixe o fps de exportação ou encurte o filme.`, true);
      return;
    }
    setExporting(true);
    await assetsReady();
    const names = times.map((_, i) => `${filmSlug()}-${String(i).padStart(4, '0')}.png`);
    const manifest = {
      app: 'pixelforge-studio', kind: 'cinematic-png-sequence',
      fps, width: film.width, height: film.height, frames: names,
      film: JSON.parse(serializeFilm(film)),
    };
    download(new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }),
      `${filmSlug()}-sequencia.json`);
    for (let i = 0; i < times.length; i++) {
      const blob = await canvasBlob(renderCanvas(film.width, film.height, times[i]));
      if (blob) download(blob, names[i]);
      status(`Baixando PNGs… ${i + 1}/${times.length} (se o navegador bloquear vários downloads, permita e exporte de novo)`);
      await new Promise((r) => setTimeout(r, 220));
    }
    setExporting(false);
    status(`Sequência pronta: manifesto + ${times.length} PNGs ${film.width}×${film.height} a ${fps}fps.`, true);
  }

  // ---------- eventos ----------
  function ensureLayerKfs(l) {
    const has = l.keyframes.some((k) => k.t === 0) && l.keyframes.some((k) => k.t === 1);
    if (!has) {
      const base = { x: l.x, y: l.y, scale: l.scale, opacity: l.opacity };
      l.keyframes = [
        { t: 0, ...interpolateKeyframes(l.keyframes, 0, base) },
        { t: 1, ...interpolateKeyframes(l.keyframes, 1, base) },
      ];
    }
    return l.keyframes;
  }
  function ensureCameraKfs(sc) {
    const kfs = sc.camera.keyframes;
    if (!(kfs.some((k) => k.t === 0) && kfs.some((k) => k.t === 1))) {
      sc.camera.keyframes = [{ t: 0, ...cameraAt(sc, 0) }, { t: 1, ...cameraAt(sc, 1) }];
    }
    return sc.camera.keyframes;
  }

  container.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    const sc = scene();
    if (act === 'play') setPlaying(!playing);
    else if (act === 'select-scene') {
      selScene = Number(btn.dataset.i); selLayer = 0;
      currentMs = film.scenes.slice(0, selScene).reduce((s, x) => s + x.durationMs, 0);
      syncAudioToPreview(); refresh();
    } else if (act === 'add-scene') {
      const created = addScene(film, undefined, selScene + 1);
      selScene = film.scenes.indexOf(created); selLayer = 0; changed(true);
    } else if (act === 'dup-scene') {
      const copy = duplicateScene(film, selScene);
      if (copy) { selScene = film.scenes.indexOf(copy); changed(true); }
    } else if (act === 'del-scene') {
      if (removeScene(film, selScene)) { selScene = Math.max(0, selScene - 1); selLayer = 0; changed(true); }
      else status('O filme precisa de pelo menos uma cena.');
    } else if (act === 'scene-up' || act === 'scene-down') {
      const dir = act === 'scene-up' ? -1 : 1;
      if (moveScene(film, selScene, dir)) { selScene += dir; changed(true); }
    } else if (act === 'select-layer') { selLayer = Number(btn.dataset.i); refresh(); }
    else if (act === 'add-color') {
      const l = createLayer('overlay', { name: 'Cor', source: { type: 'color', color: '#e8b44a' } });
      sc.layers.push(l); selLayer = sc.layers.length - 1; changed(true);
    } else if (act === 'capture-bg') captureAs('background');
    else if (act === 'capture-char') captureAs('character');
    else if (act === 'del-layer') {
      if (sc.layers.length) { sc.layers.splice(selLayer, 1); selLayer = Math.max(0, selLayer - 1); changed(true); }
    } else if (act === 'layer-up' || act === 'layer-down') {
      const dir = act === 'layer-up' ? 1 : -1; // ↑ = mais pra cima na pilha
      const j = selLayer + dir;
      if (j >= 0 && j < sc.layers.length) {
        [sc.layers[selLayer], sc.layers[j]] = [sc.layers[j], sc.layers[selLayer]];
        selLayer = j; changed(true);
      }
    } else if (act === 'clear-kf') { const l = layer(); if (l) { l.keyframes = []; changed(true); } }
    else if (act === 'clear-grad') {
      const l = layer();
      if (l?.source.type === 'color') { delete l.source.color2; changed(true); }
    } else if (act === 'remove-audio') {
      film.audio = { name: '', dataUrl: null };
      audioEl.pause(); audioEl.removeAttribute('src');
      changed(true);
    } else if (act === 'export-webm' && !exporting) exportWebM();
    else if (act === 'export-webm-offline' && !exporting) exportWebMOfflineFilm();
    else if (act === 'export-gif' && !exporting) exportGIF();
    else if (act === 'export-png' && !exporting) exportPNGSequence();
    else if (act === 'export-json' && !exporting) {
      const check = validateFilm(film);
      download(new Blob([JSON.stringify(JSON.parse(serializeFilm(film)), null, 2)],
        { type: 'application/json' }), `${filmSlug()}-filme.json`);
      status(check.ok ? 'Filme (.json) baixado.' : `Filme baixado, mas com avisos: ${check.errors.join(' ')}`, true);
    }
  });

  container.addEventListener('input', (ev) => {
    const field = ev.target.dataset?.field;
    if (!field) return;
    const sc = scene();
    const l = layer();
    const value = ev.target.value;
    const number = Number(value);
    const setNum = (fn) => { if (value !== '' && Number.isFinite(number)) { fn(number); changed(); } };

    if (field === 'progress') {
      currentMs = Number(value) || 0;
      syncAudioToPreview(); draw();
    } else if (field === 'format') {
      if (setFilmFormat(film, value)) changed(true);
    } else if (field === 'fps') setNum((n) => { film.fps = Math.max(1, Math.min(60, Math.round(n))); });
    else if (field === 'scene-name') {
      sc.name = value; emit();
      const item = q(`[data-act="select-scene"][data-i="${selScene}"] .grow`);
      if (item) item.textContent = `${selScene + 1}. ${value}`;
      draw();
    } else if (field === 'scene-duration') setNum((n) => { sc.durationMs = Math.max(100, Math.round(n * 1000)); renderSceneList(); });
    else if (field === 'scene-transition') { sc.transition.type = value; changed(true); }
    else if (field === 'scene-transition-ms') setNum((n) => { sc.transition.durationMs = Math.max(0, Math.round(n)); });
    else if (field === 'scene-text') { sc.text = value; changed(); }
    else if (field.startsWith('cam')) {
      const [, which, prop] = field.match(/^cam([01])-(x|y|zoom)$/) || [];
      if (which !== undefined) setNum((n) => {
        const kfs = ensureCameraKfs(sc);
        kfs.find((k) => k.t === Number(which))[prop] = prop === 'zoom' ? Math.max(0.05, n) : n;
      });
    } else if (field.startsWith('part-')) {
      const prop = field.slice(5);
      if (prop === 'type') { sc.particles.type = value; changed(); }
      else if (prop === 'color') { sc.particles.color = value; changed(); }
      else setNum((n) => {
        const limits = { count: [0, 2000], speed: [0, 10], size: [0.5, 32], opacity: [0, 1] };
        const [mn, mx] = limits[prop] || [-Infinity, Infinity];
        const v = Math.max(mn, Math.min(mx, n));
        sc.particles[prop] = prop === 'count' || prop === 'seed' ? Math.round(v) : v;
      });
    } else if (!l) return;
    else if (field === 'layer-name') {
      l.name = value; emit();
      const item = q(`[data-act="select-layer"][data-i="${selLayer}"] .grow`);
      if (item) item.textContent = `${selLayer + 1}. ${value}`;
    } else if (field === 'layer-kind') { l.kind = value; changed(true); }
    else if (field === 'layer-color' && l.source.type === 'color') { l.source.color = value; changed(); }
    else if (field === 'layer-color2' && l.source.type === 'color') { l.source.color2 = value; changed(); }
    else if (field.startsWith('kf')) {
      const [, which, prop] = field.match(/^kf([01])-(x|y|scale|opacity)$/) || [];
      if (which !== undefined) setNum((n) => {
        const v = prop === 'opacity' ? Math.max(0, Math.min(1, n))
          : prop === 'scale' ? Math.max(0.01, n) : n;
        ensureLayerKfs(l).find((k) => k.t === Number(which))[prop] = v;
      });
    } else if (field.startsWith('layer-')) {
      const prop = field.slice(6);
      if (['parallax', 'opacity', 'x', 'y', 'scale'].includes(prop)) {
        setNum((n) => {
          l[prop] = prop === 'scale' ? Math.max(0.01, n)
            : prop === 'opacity' ? Math.max(0, Math.min(1, n))
            : prop === 'parallax' ? Math.max(0, Math.min(2, n)) : n;
        });
      }
    }
  });

  container.addEventListener('change', (ev) => {
    if (ev.target.dataset?.field !== 'audio-file') return;
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (!String(reader.result).startsWith('data:audio/')) {
        status(`"${file.name}" não veio como áudio reconhecível pelo navegador; nada importado.`, true);
        return;
      }
      film.audio = { name: file.name, dataUrl: String(reader.result) };
      audioEl.src = film.audio.dataUrl;
      const mb = (file.size / 1048576).toFixed(1);
      status(file.size > 8 * 1048576
        ? `Áudio "${file.name}" (${mb} MB) importado — grande assim pode não caber no salvamento do projeto.`
        : `Áudio "${file.name}" (${mb} MB) importado e sincronizado com a prévia.`);
      changed(true);
    };
    reader.onerror = () => status('Não consegui ler o arquivo de áudio.', true);
    reader.readAsDataURL(file);
    ev.target.value = '';
  });

  refresh();
  emit();

  return {
    getFilm: () => film,
    setFilm(next) {
      setPlaying(false);
      film = migrateFilm(next);
      selScene = 0; selLayer = 0; currentMs = 0;
      assets.clear();
      if (film.audio.dataUrl) audioEl.src = film.audio.dataUrl;
      else { audioEl.pause(); audioEl.removeAttribute('src'); }
      refresh(); emit();
    },
    refresh,
    play: () => setPlaying(true),
    pause: () => setPlaying(false),
    destroy() {
      setPlaying(false);
      container.innerHTML = '';
    },
  };
}
