// Cinematic Studio — modelo de filme + lógica pura + render em canvas.
// Zero dependências. Tudo aqui (exceto renderFilmFrame, que só usa a API
// 2D do canvas passado) é testável em Node.
//
// Modelo:
//   film = { version, format:'16:9'|'9:16'|'1:1', width, height, fps,
//     scenes: [scene], audio: { name, dataUrl|null } }
//   scene = { id, name, durationMs,
//     transition: { type:'cut'|'fade', durationMs },  // como a cena ENTRA
//     text,                                            // legenda
//     layers: [layer],                                 // índice 0 = fundo
//     particles: { type:'none'|'rain'|'snow'|'dust', count, speed, size,
//                  color, opacity, seed },
//     camera: { keyframes: [{ t, x, y, zoom }] } }     // t em 0..1 na cena
//   layer = { id, name, kind:'background'|'character'|'overlay',
//     parallax, opacity, x, y, scale,
//     source: { type:'color', color, color2?, width?, height? }
//           | { type:'pixels', width, height, pixels:[hex|null] }
//           | { type:'imageDataUrl', dataUrl, width?, height? },
//     keyframes: [{ t, x, y, scale, opacity }] }       // t em 0..1 na cena
//
// Coordenadas: x/y de camada e de câmera são deslocamentos em pixels do
// filme a partir do centro do quadro. A camada é desenhada centrada em
// (centro + deslocamento efetivo); o tamanho natural dela é o da fonte
// (cor sem width/height: fundo = quadro inteiro, outros = quadrado de
// 25% do menor lado), multiplicado por scale e pelo zoom da câmera.
// Parallax: quanto a câmera arrasta a camada — 0 = colada na tela
// (overlay/HUD), ~0.2 = fundo distante, 1 = plano da câmera.
//
// As funções de edição (addScene etc.) MUTAM o filme, como project.js
// faz com o projeto; a UI chama onChange depois.
import { normalizeHex } from './color.js';
import { uid } from './project.js';

export const FILM_VERSION = 1;
export const FORMATS = {
  '16:9': { width: 640, height: 360 },
  '9:16': { width: 360, height: 640 },
  '1:1': { width: 540, height: 540 },
};
export const LAYER_KINDS = ['background', 'character', 'overlay'];
export const PARTICLE_TYPES = ['none', 'rain', 'snow', 'dust'];
export const TRANSITION_TYPES = ['cut', 'fade'];

const clamp = (v, mn, mx, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(mn, Math.min(mx, n)) : fallback;
};
const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

export function formatDimensions(format) {
  const d = FORMATS[format] || FORMATS['16:9'];
  return { width: d.width, height: d.height };
}

// ---------- criação ----------
export function createLayer(kind = 'background', opts = {}) {
  const k = LAYER_KINDS.includes(kind) ? kind : 'background';
  return {
    id: opts.id ? String(opts.id) : uid('cine-layer'),
    name: String(opts.name || (k === 'background' ? 'Fundo' : k === 'character' ? 'Personagem' : 'Overlay')),
    kind: k,
    parallax: clamp(opts.parallax ?? (k === 'background' ? 0.2 : k === 'overlay' ? 0 : 1), 0, 2, 1),
    opacity: clamp(opts.opacity ?? 1, 0, 1, 1),
    x: num(opts.x, 0),
    y: num(opts.y, 0),
    scale: clamp(opts.scale ?? 1, 0.01, 100, 1),
    source: sanitizeSource(opts.source, k),
    keyframes: sanitizeKeyframes(opts.keyframes, ['x', 'y', 'scale', 'opacity']),
  };
}

function sanitizeSource(source, kind) {
  if (source && source.type === 'pixels' && Array.isArray(source.pixels)) {
    const width = Math.round(clamp(source.width, 1, 4096, 1));
    const height = Math.round(clamp(source.height, 1, 4096, 1));
    const pixels = new Array(width * height).fill(null);
    for (let i = 0; i < Math.min(pixels.length, source.pixels.length); i++) {
      pixels[i] = source.pixels[i] ? normalizeHex(source.pixels[i]) : null;
    }
    return { type: 'pixels', width, height, pixels };
  }
  if (source && source.type === 'imageDataUrl' && typeof source.dataUrl === 'string'
      && source.dataUrl.startsWith('data:image/')) {
    const out = { type: 'imageDataUrl', dataUrl: source.dataUrl };
    if (Number(source.width) > 0) out.width = Math.round(Number(source.width));
    if (Number(source.height) > 0) out.height = Math.round(Number(source.height));
    return out;
  }
  const out = {
    type: 'color',
    color: normalizeHex(source?.color) || (kind === 'background' ? '#1a202c' : '#e8b44a'),
  };
  const color2 = normalizeHex(source?.color2);
  if (color2) out.color2 = color2;
  if (Number(source?.width) > 0) out.width = Math.round(Number(source.width));
  if (Number(source?.height) > 0) out.height = Math.round(Number(source.height));
  return out;
}

function sanitizeKeyframes(kfs, fields) {
  if (!Array.isArray(kfs)) return [];
  const out = [];
  for (const kf of kfs) {
    if (!kf || typeof kf !== 'object') continue;
    const clean = { t: clamp(kf.t, 0, 1, 0) };
    for (const f of fields) if (Number.isFinite(Number(kf[f]))) clean[f] = Number(kf[f]);
    if (['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'].includes(kf.easing)) clean.easing = kf.easing;
    out.push(clean);
  }
  return out.sort((a, b) => a.t - b.t);
}

export function createScene(opts = {}) {
  return {
    id: opts.id ? String(opts.id) : uid('scene'),
    name: String(opts.name || 'Cena'),
    durationMs: Math.round(clamp(opts.durationMs ?? 3000, 100, 600000, 3000)),
    transition: {
      type: TRANSITION_TYPES.includes(opts.transition?.type) ? opts.transition.type : 'cut',
      durationMs: Math.round(clamp(opts.transition?.durationMs ?? 0, 0, 60000, 0)),
    },
    text: String(opts.text || ''),
    layers: Array.isArray(opts.layers) && opts.layers.length
      ? opts.layers.map((l) => createLayer(l?.kind, l || {}))
      : [createLayer('background', { source: { type: 'color', color: '#1a202c', color2: '#2d3748' } })],
    particles: sanitizeParticles(opts.particles),
    camera: {
      keyframes: sanitizeKeyframes(opts.camera?.keyframes, ['x', 'y', 'zoom']).length
        ? sanitizeKeyframes(opts.camera.keyframes, ['x', 'y', 'zoom'])
        : [{ t: 0, x: 0, y: 0, zoom: 1 }, { t: 1, x: 0, y: 0, zoom: 1 }],
    },
  };
}

function sanitizeParticles(p) {
  return {
    type: PARTICLE_TYPES.includes(p?.type) ? p.type : 'none',
    count: Math.round(clamp(p?.count ?? 120, 0, 2000, 120)),
    speed: clamp(p?.speed ?? 1, 0, 10, 1),
    size: clamp(p?.size ?? 2, 0.5, 32, 2),
    color: normalizeHex(p?.color) || '#ffffff',
    opacity: clamp(p?.opacity ?? 0.8, 0, 1, 0.8),
    seed: Math.trunc(num(p?.seed, 1)),
  };
}

export function createFilm(format = '16:9', opts = {}) {
  const fmt = FORMATS[format] ? format : '16:9';
  const { width, height } = formatDimensions(fmt);
  return {
    version: FILM_VERSION,
    format: fmt,
    width: Math.round(clamp(opts.width ?? width, 16, 4096, width)),
    height: Math.round(clamp(opts.height ?? height, 16, 4096, height)),
    fps: Math.round(clamp(opts.fps ?? 24, 1, 60, 24)),
    scenes: Array.isArray(opts.scenes) && opts.scenes.length
      ? opts.scenes.map((s) => createScene(s || {}))
      : [createScene({ name: 'Cena 1' })],
    audio: sanitizeAudio(opts.audio),
  };
}

function sanitizeAudio(audio) {
  return {
    name: String(audio?.name || ''),
    dataUrl: typeof audio?.dataUrl === 'string' && audio.dataUrl.startsWith('data:audio/')
      ? audio.dataUrl : null,
  };
}

// Troca o formato e as dimensões padrão dele (camadas mantêm x/y/scale).
export function setFilmFormat(film, format) {
  if (!FORMATS[format]) return false;
  film.format = format;
  Object.assign(film, formatDimensions(format));
  return true;
}

// ---------- edição de cenas (mutam o filme) ----------
function sceneIndex(film, idOrIndex) {
  if (typeof idOrIndex === 'number') {
    return idOrIndex >= 0 && idOrIndex < film.scenes.length ? idOrIndex : -1;
  }
  return film.scenes.findIndex((s) => s.id === idOrIndex);
}

export function addScene(film, sceneOrOpts, index) {
  const scene = sceneOrOpts && sceneOrOpts.id && Array.isArray(sceneOrOpts.layers)
    ? createScene(sceneOrOpts) // normaliza cópia
    : createScene({ name: `Cena ${film.scenes.length + 1}`, ...(sceneOrOpts || {}) });
  const at = index === undefined ? film.scenes.length
    : Math.max(0, Math.min(film.scenes.length, Math.round(index)));
  film.scenes.splice(at, 0, scene);
  return scene;
}

// Não deixa o filme sem cena nenhuma.
export function removeScene(film, idOrIndex) {
  const i = sceneIndex(film, idOrIndex);
  if (i < 0 || film.scenes.length <= 1) return false;
  film.scenes.splice(i, 1);
  return true;
}

export function moveScene(film, idOrIndex, dir) {
  const i = sceneIndex(film, idOrIndex);
  const j = i + Math.sign(dir || 0);
  if (i < 0 || j < 0 || j >= film.scenes.length) return false;
  [film.scenes[i], film.scenes[j]] = [film.scenes[j], film.scenes[i]];
  return true;
}

export function duplicateScene(film, idOrIndex) {
  const i = sceneIndex(film, idOrIndex);
  if (i < 0) return null;
  const copy = createScene(JSON.parse(JSON.stringify(film.scenes[i])));
  copy.id = uid('scene');
  copy.name = `${film.scenes[i].name} cópia`;
  for (const layer of copy.layers) layer.id = uid('cine-layer');
  film.scenes.splice(i + 1, 0, copy);
  return copy;
}

// ---------- tempo ----------
// Transição de ENTRADA (fade) sobrepõe o fim da cena anterior: a cena
// começa `overlap` ms antes de a anterior terminar, e o total do filme
// encurta nessa sobreposição (modelo conferido com o Claude em
// 01/01/2027; implementação e testes nossos). A sobreposição é presa
// (grampo) à menor duração entre as duas cenas. Na 1ª cena não há
// anterior: o fade é a partir do preto, dentro da própria cena.
export function sceneOverlapMs(prev, scene) {
  const tr = scene?.transition || {};
  if (!prev || tr.type !== 'fade' || !(tr.durationMs > 0)) return 0;
  return Math.min(tr.durationMs, Math.max(1, prev.durationMs || 1), Math.max(1, scene.durationMs || 1));
}

// Início de cada cena na linha do tempo (já com sobreposições).
export function sceneStartsMs(film) {
  const scenes = film?.scenes || [];
  const starts = [];
  for (let i = 0; i < scenes.length; i++) {
    if (i === 0) starts.push(0);
    else starts.push(starts[i - 1] + Math.max(1, scenes[i - 1].durationMs || 1)
      - sceneOverlapMs(scenes[i - 1], scenes[i]));
  }
  return starts;
}

export function totalDurationMs(film) {
  const scenes = film?.scenes || [];
  if (!scenes.length) return 0;
  const starts = sceneStartsMs(film);
  return starts[starts.length - 1] + Math.max(1, scenes[scenes.length - 1].durationMs || 1);
}

// ms fora do filme é preso nas bordas. Durante a sobreposição, a cena
// retornada é a que está ENTRANDO e `previous` traz a anterior no seu
// tempo local real (não congelada no fim).
export function sceneAtTime(film, ms) {
  const scenes = film?.scenes || [];
  if (!scenes.length) return null;
  const total = totalDurationMs(film);
  const t = clamp(ms, 0, total, 0);
  const starts = sceneStartsMs(film);
  let i = 0;
  for (let j = 0; j < scenes.length; j++) if (starts[j] <= t) i = j;
  const dur = Math.max(1, scenes[i].durationMs || 1);
  const localMs = Math.max(0, Math.min(dur, t - starts[i]));
  const out = { scene: scenes[i], index: i, localMs, progress: localMs / dur, startMs: starts[i], previous: null };
  if (i > 0) {
    const overlap = sceneOverlapMs(scenes[i - 1], scenes[i]);
    if (overlap > 0 && localMs < overlap) {
      const prevDur = Math.max(1, scenes[i - 1].durationMs || 1);
      const prevLocal = Math.max(0, Math.min(prevDur, t - starts[i - 1]));
      out.previous = {
        scene: scenes[i - 1], index: i - 1, localMs: prevLocal,
        progress: prevLocal / prevDur, startMs: starts[i - 1], overlapMs: overlap,
      };
    }
  }
  return out;
}

// Opacidade da cena que entra: 0→1 ao longo da sobreposição (ou, na
// 1ª cena, ao longo do fade a partir do preto); 1 fora da janela.
export function transitionAlpha(film, ms) {
  const at = sceneAtTime(film, ms);
  if (!at) return 1;
  const tr = at.scene.transition || {};
  if (tr.type !== 'fade' || !(tr.durationMs > 0)) return 1;
  if (at.index === 0) return clamp(at.localMs / tr.durationMs, 0, 1, 1);
  const overlap = sceneOverlapMs(film.scenes[at.index - 1], at.scene);
  if (!(overlap > 0)) return 1;
  return clamp(at.localMs / overlap, 0, 1, 1);
}

// Timestamps dos frames de exportação: 0, passo, 2·passo, ... < duração.
export function filmFrameTimes(film, fps = film?.fps || 24) {
  const total = totalDurationMs(film);
  const rate = clamp(fps, 1, 120, 24);
  // Contagem por índice (sem acumular passo) p/ não vazar frame por
  // erro de ponto flutuante quando total é múltiplo exato do passo.
  const count = Math.max(0, Math.ceil((total * rate) / 1000 - 1e-9));
  return Array.from({ length: count }, (_, i) => Math.round((i * 1000 / rate) * 1000) / 1000);
}

// ---------- keyframes / câmera / parallax ----------
export const EASINGS = {
  linear: (t) => t,
  easeIn: (t) => t * t * t,
  easeOut: (t) => 1 - Math.pow(1 - t, 3),
  easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  hold: (t) => (t >= 1 ? 1 : 0),
};

// Busca binária do segmento [i, i+1] que contém tt (lista ordenada por t,
// tt estritamente entre o primeiro e o último).
function segmentIndex(list, tt) {
  let lo = 0, hi = list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid].t <= tt) lo = mid; else hi = mid;
  }
  return lo;
}

// Interpola os campos numéricos dos keyframes em t (0..1).
// Fora do intervalo dos keyframes, segura o valor da ponta.
// `defaults` fornece o valor de campos ausentes num keyframe.
// Easing: opts.easing ('linear'|'easeInOut') ou kf.easing no keyframe
// que abre o segmento (este vence).
export function interpolateKeyframes(kfs, t, defaults = {}, opts = {}) {
  const out = { ...defaults };
  const list = (Array.isArray(kfs) ? [...kfs] : [])
    .filter((k) => k && Number.isFinite(Number(k.t)))
    .sort((a, b) => a.t - b.t);
  if (!list.length) return out;
  const fields = new Set(Object.keys(defaults));
  for (const kf of list) {
    for (const k of Object.keys(kf)) {
      if (k !== 't' && k !== 'easing' && Number.isFinite(Number(kf[k]))) fields.add(k);
    }
  }
  const valueAt = (kf, f) => (Number.isFinite(Number(kf[f])) ? Number(kf[f]) : num(defaults[f], 0));
  const tt = clamp(t, 0, 1, 0);
  if (tt <= list[0].t) { for (const f of fields) out[f] = valueAt(list[0], f); return out; }
  const last = list[list.length - 1];
  if (tt >= last.t) { for (const f of fields) out[f] = valueAt(last, f); return out; }
  const i = segmentIndex(list, tt);
  const a = list[i], b = list[i + 1];
  const span = b.t - a.t;
  let local = span > 0 ? (tt - a.t) / span : 1;
  const easing = EASINGS[a.easing] || EASINGS[opts.easing] || EASINGS.linear;
  local = easing(clamp(local, 0, 1, 0));
  for (const f of fields) out[f] = valueAt(a, f) + (valueAt(b, f) - valueAt(a, f)) * local;
  return out;
}

// Câmera: zoom GEOMÉTRICO (a.zoom·(b.zoom/a.zoom)^u — velocidade de
// aproximação constante, sem acelerar no fim) e centro interpolado no
// espaço 1/zoom, de modo que o ponto do mundo que está no mesmo lugar
// da tela nos dois extremos não deriva no meio do caminho (ponto fixo).
// Ideias conferidas com o Claude em 01/01/2027; código/testes nossos.
export function cameraAt(scene, progress) {
  const defaults = { x: 0, y: 0, zoom: 1 };
  const list = (Array.isArray(scene?.camera?.keyframes) ? [...scene.camera.keyframes] : [])
    .filter((k) => k && Number.isFinite(Number(k.t)))
    .sort((a, b) => a.t - b.t);
  if (!list.length) return { ...defaults };
  const val = (kf, f) => (Number.isFinite(Number(kf[f])) ? Number(kf[f]) : defaults[f]);
  const snap = (kf) => ({ x: val(kf, 'x'), y: val(kf, 'y'), zoom: clamp(val(kf, 'zoom'), 0.05, 20, 1) });
  const tt = clamp(progress, 0, 1, 0);
  if (tt <= list[0].t) return snap(list[0]);
  const last = list[list.length - 1];
  if (tt >= last.t) return snap(last);
  const i = segmentIndex(list, tt);
  const a = snap(list[i]), b = snap(list[i + 1]);
  const span = list[i + 1].t - list[i].t;
  let u = span > 0 ? (tt - list[i].t) / span : 1;
  u = (EASINGS[list[i].easing] || EASINGS.linear)(clamp(u, 0, 1, 0));
  const zoom = a.zoom * Math.pow(b.zoom / a.zoom, u);
  // Peso do centro derivado de 1/zoom: w=0 em a, w=1 em b, e o ponto
  // fixo (mesma posição de tela nos extremos) fica parado o caminho todo.
  const invA = 1 / a.zoom, invB = 1 / b.zoom;
  const w = Math.abs(invA - invB) < 1e-12 ? u : (invA - 1 / zoom) / (invA - invB);
  return {
    x: a.x + (b.x - a.x) * w,
    y: a.y + (b.y - a.y) * w,
    zoom: clamp(zoom, 0.05, 20, 1),
  };
}

// Transform final da camada na tela: x/y = deslocamento do centro da
// camada em relação ao centro do quadro (já com parallax e zoom da
// câmera aplicados), scale = escala efetiva (keyframe × zoom).
export function layerTransformAt(scene, layer, progress) {
  const base = {
    x: num(layer?.x, 0), y: num(layer?.y, 0),
    scale: clamp(layer?.scale ?? 1, 0.01, 100, 1),
    opacity: clamp(layer?.opacity ?? 1, 0, 1, 1),
  };
  const kf = interpolateKeyframes(layer?.keyframes, progress, base);
  const cam = cameraAt(scene, progress);
  const parallax = clamp(layer?.parallax ?? 1, 0, 2, 1);
  return {
    x: (kf.x - cam.x * parallax) * cam.zoom,
    y: (kf.y - cam.y * parallax) * cam.zoom,
    scale: clamp(kf.scale, 0.01, 100, 1) * cam.zoom,
    opacity: clamp(kf.opacity, 0, 1, 1),
    camera: cam,
  };
}

// ---------- partículas determinísticas ----------
// PRNG por partícula: hash(seed, i) → mulberry32. A posição é função
// pura de (seed, i, ms): mesma entrada, mesma saída, sem acumular estado.
function particleRandom(seed, i) {
  let h = (Math.trunc(seed) * 2654435761 + (i + 1) * 40503) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let z = h;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}
const wrap = (v, size) => ((v % size) + size) % size;

// ms = tempo local da cena. Posições dentro do quadro ou na margem
// imediata (para entrar/sair sem pular). Cada partícula:
// { x, y, size, opacity, vx, vy } (vx/vy em px/s, p/ desenhar chuva).
export function particlesAt(scene, ms, width, height) {
  const p = scene?.particles;
  if (!p || p.type === 'none' || !(p.count > 0) || !(width > 0) || !(height > 0)) return [];
  const count = Math.min(2000, Math.round(p.count));
  const speed = clamp(p.speed ?? 1, 0, 10, 1);
  const baseSize = clamp(p.size ?? 2, 0.5, 32, 2);
  const baseOpacity = clamp(p.opacity ?? 0.8, 0, 1, 0.8);
  const t = Math.max(0, num(ms, 0)) / 1000;
  const margin = 24;
  const out = [];
  for (let i = 0; i < count; i++) {
    const rnd = particleRandom(p.seed ?? 1, i);
    const bx = rnd(), by = rnd(), phase = rnd() * Math.PI * 2;
    const sizeF = 0.6 + rnd() * 0.8, speedF = 0.7 + rnd() * 0.6, drift = rnd() - 0.5;
    let x, y, vx = 0, vy = 0;
    if (p.type === 'rain') {
      vy = 520 * speed * speedF;
      vx = -70 * speed;
      y = wrap(by * (height + margin * 2) + vy * t, height + margin * 2) - margin;
      x = wrap(bx * (width + margin * 2) + vx * t, width + margin * 2) - margin;
    } else if (p.type === 'snow') {
      vy = 55 * speed * speedF;
      y = wrap(by * (height + margin * 2) + vy * t, height + margin * 2) - margin;
      x = bx * width + Math.sin(phase + t * (0.8 + speedF)) * 18 + drift * 30 * speed * t % (width + margin * 2);
      x = wrap(x + margin, width + margin * 2) - margin;
      vx = Math.cos(phase + t * (0.8 + speedF)) * 14;
    } else { // dust
      vx = 12 * speed * drift * 2;
      vy = -7 * speed * speedF;
      x = wrap(bx * (width + margin * 2) + vx * t + Math.sin(phase + t * 0.5) * 10,
        width + margin * 2) - margin;
      y = wrap(by * (height + margin * 2) + vy * t + Math.cos(phase + t * 0.4) * 8,
        height + margin * 2) - margin;
    }
    out.push({
      x, y, vx, vy,
      size: baseSize * sizeF,
      opacity: baseOpacity * (0.55 + 0.45 * ((sizeF - 0.6) / 0.8)),
    });
  }
  return out;
}

// ---------- validação / serialização / migração ----------
export function validateFilm(film) {
  const errors = [];
  if (!film || typeof film !== 'object') return { ok: false, errors: ['Filme ausente ou não é objeto.'] };
  if (!FORMATS[film.format]) errors.push(`Formato inválido: ${film.format} (use 16:9, 9:16 ou 1:1).`);
  if (!(film.width > 0) || !(film.height > 0)) errors.push('Largura/altura do filme devem ser positivas.');
  if (!(film.fps >= 1 && film.fps <= 60)) errors.push('fps deve ficar entre 1 e 60.');
  if (!Array.isArray(film.scenes) || !film.scenes.length) {
    errors.push('Filme precisa de pelo menos uma cena.');
  } else {
    film.scenes.forEach((scene, si) => {
      const where = `Cena ${si + 1}`;
      if (!(scene.durationMs > 0)) errors.push(`${where}: duração deve ser positiva.`);
      const tr = scene.transition || {};
      if (!TRANSITION_TYPES.includes(tr.type)) errors.push(`${where}: transição inválida "${tr.type}".`);
      if (tr.type === 'fade' && tr.durationMs > scene.durationMs) {
        errors.push(`${where}: fade (${tr.durationMs}ms) maior que a cena (${scene.durationMs}ms).`);
      }
      if (!Array.isArray(scene.layers)) errors.push(`${where}: layers deve ser uma lista.`);
      else scene.layers.forEach((layer, li) => {
        const lw = `${where}, camada ${li + 1}`;
        if (!LAYER_KINDS.includes(layer.kind)) errors.push(`${lw}: kind inválido "${layer.kind}".`);
        if (!['color', 'pixels', 'imageDataUrl'].includes(layer.source?.type)) {
          errors.push(`${lw}: source.type inválido "${layer.source?.type}".`);
        }
        if (layer.source?.type === 'pixels'
            && (!Array.isArray(layer.source.pixels)
              || layer.source.pixels.length !== layer.source.width * layer.source.height)) {
          errors.push(`${lw}: pixels não bate com width×height da fonte.`);
        }
        for (const kf of layer.keyframes || []) {
          if (!(kf.t >= 0 && kf.t <= 1)) errors.push(`${lw}: keyframe com t fora de 0..1 (${kf.t}).`);
        }
      });
      const p = scene.particles || {};
      if (!PARTICLE_TYPES.includes(p.type)) errors.push(`${where}: partículas inválidas "${p.type}".`);
      if (!(p.count >= 0 && p.count <= 2000)) errors.push(`${where}: count de partículas fora de 0..2000.`);
      for (const kf of scene.camera?.keyframes || []) {
        if (!(kf.t >= 0 && kf.t <= 1)) errors.push(`${where}: keyframe de câmera com t fora de 0..1.`);
        if (kf.zoom !== undefined && !(kf.zoom > 0)) errors.push(`${where}: zoom de câmera deve ser positivo.`);
      }
    });
  }
  if (film.audio?.dataUrl && !String(film.audio.dataUrl).startsWith('data:audio/')) {
    errors.push('audio.dataUrl deve ser um data URL de áudio.');
  }
  return { ok: errors.length === 0, errors };
}

// Aceita undefined/null/legado/parcial e devolve um filme completo e
// válido, preservando cenas/camadas/ids que existirem. Idempotente:
// migrateFilm(migrateFilm(x)) é igual a migrateFilm(x).
export function migrateFilm(input) {
  let data = input;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { data = null; }
  }
  if (!data || typeof data !== 'object') return createFilm('16:9');
  const format = FORMATS[data.format] ? data.format : '16:9';
  const dims = formatDimensions(format);
  return createFilm(format, {
    width: data.width ?? dims.width,
    height: data.height ?? dims.height,
    fps: data.fps,
    scenes: Array.isArray(data.scenes) && data.scenes.length ? data.scenes : undefined,
    audio: data.audio,
  });
}

export function serializeFilm(film) {
  return JSON.stringify(migrateFilm(film));
}

export function deserializeFilm(text) {
  if (typeof text === 'string') {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('Filme: JSON inválido.'); }
    return migrateFilm(data);
  }
  return migrateFilm(text);
}

// ---------- render (canvas 2D) ----------
// assets: Map ou objeto layerId → imagem/canvas já carregado, ou função
// (layer) => imagem. Sem asset, fonte imageDataUrl é carregada aqui e
// desenhada quando ficar pronta (antes disso a camada não aparece);
// fonte pixels vira canvas offscreen em cache. O desenho é feito em
// coordenadas do filme, escalado para o tamanho real do canvas — então
// preview e exportações em tamanhos diferentes usam o mesmo caminho.
const pixelsCanvasCache = new WeakMap(); // pixels[] -> canvas
const imageCache = new Map(); // dataUrl -> HTMLImageElement

function assetFor(assets, layer) {
  if (!assets) return null;
  if (typeof assets === 'function') return assets(layer) || null;
  if (assets instanceof Map) return assets.get(layer.id) || null;
  return assets[layer.id] || null;
}

function layerImage(layer, assets) {
  const fromAssets = assetFor(assets, layer);
  if (fromAssets) return fromAssets;
  const src = layer.source;
  if (src.type === 'pixels') {
    if (typeof document === 'undefined') return null; // Node: desenha retângulos
    let canvas = pixelsCanvasCache.get(src.pixels);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = src.width; canvas.height = src.height;
      const c = canvas.getContext('2d');
      for (let y = 0; y < src.height; y++) {
        for (let x = 0; x < src.width; x++) {
          const color = src.pixels[y * src.width + x];
          if (color) { c.fillStyle = color; c.fillRect(x, y, 1, 1); }
        }
      }
      pixelsCanvasCache.set(src.pixels, canvas);
    }
    return canvas;
  }
  if (src.type === 'imageDataUrl' && typeof Image !== 'undefined') {
    let img = imageCache.get(src.dataUrl);
    if (!img) {
      img = new Image();
      img.src = src.dataUrl;
      imageCache.set(src.dataUrl, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }
  return null;
}

function naturalSize(film, layer, img) {
  const src = layer.source;
  if (src.type === 'pixels') return { w: src.width, h: src.height };
  if (img && (img.naturalWidth || img.width)) {
    return { w: src.width || img.naturalWidth || img.width, h: src.height || img.naturalHeight || img.height };
  }
  if (src.width && src.height) return { w: src.width, h: src.height };
  if (layer.kind === 'background') return { w: film.width, h: film.height };
  const side = Math.round(Math.min(film.width, film.height) * 0.25);
  return { w: side, h: side };
}

function drawLayer(ctx, film, scene, layer, progress, assets) {
  const tr = layerTransformAt(scene, layer, progress);
  if (tr.opacity <= 0) return;
  const img = layer.source.type === 'color' ? null : layerImage(layer, assets);
  const { w, h } = naturalSize(film, layer, img);
  const dw = w * tr.scale, dh = h * tr.scale;
  const dx = film.width / 2 + tr.x - dw / 2;
  const dy = film.height / 2 + tr.y - dh / 2;
  ctx.save();
  ctx.globalAlpha = tr.opacity;
  if (layer.source.type === 'color') {
    if (layer.source.color2 && typeof ctx.createLinearGradient === 'function') {
      const grad = ctx.createLinearGradient(0, dy, 0, dy + dh);
      grad.addColorStop(0, layer.source.color);
      grad.addColorStop(1, layer.source.color2);
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = layer.source.color;
    }
    ctx.fillRect(dx, dy, dw, dh);
  } else if (img) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, dx, dy, dw, dh);
  } else if (layer.source.type === 'pixels') {
    // Sem DOM (Node/mock): um retângulo por pixel opaco.
    const src = layer.source;
    const px = dw / src.width, py = dh / src.height;
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const color = src.pixels[y * src.width + x];
        if (color) { ctx.fillStyle = color; ctx.fillRect(dx + x * px, dy + y * py, Math.ceil(px), Math.ceil(py)); }
      }
    }
  }
  ctx.restore();
}

function drawParticles(ctx, film, scene, localMs) {
  const p = scene.particles;
  if (!p || p.type === 'none') return;
  const parts = particlesAt(scene, localMs, film.width, film.height);
  ctx.save();
  ctx.fillStyle = p.color;
  ctx.strokeStyle = p.color;
  for (const part of parts) {
    ctx.globalAlpha = part.opacity;
    if (p.type === 'rain') {
      const len = 10 + part.size * 5;
      const norm = Math.hypot(part.vx, part.vy) || 1;
      ctx.lineWidth = Math.max(1, part.size * 0.6);
      ctx.beginPath();
      ctx.moveTo(part.x, part.y);
      ctx.lineTo(part.x - (part.vx / norm) * len, part.y - (part.vy / norm) * len);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(part.x, part.y, Math.max(0.6, part.size), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      const width = typeof ctx.measureText === 'function'
        ? ctx.measureText(candidate).width : candidate.length * 10;
      if (width > maxWidth && line) { lines.push(line); line = word; }
      else line = candidate;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function drawCaption(ctx, film, text) {
  if (!text || !String(text).trim()) return;
  const fontSize = Math.max(14, Math.round(film.height * 0.045));
  ctx.save();
  ctx.font = `bold ${fontSize}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  const lines = wrapText(ctx, text, film.width * 0.88);
  const lineHeight = fontSize * 1.25;
  lines.forEach((line, i) => {
    const y = film.height - film.height * 0.04 - (lines.length - 1 - i) * lineHeight;
    ctx.lineWidth = Math.max(3, fontSize / 6);
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(line, film.width / 2, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(line, film.width / 2, y);
  });
  ctx.restore();
}

function drawScene(ctx, film, scene, progress, localMs, assets, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  for (const layer of scene.layers) drawLayer(ctx, film, scene, layer, progress, assets);
  drawParticles(ctx, film, scene, localMs);
  drawCaption(ctx, film, scene.text);
  ctx.restore();
}

// Desenha o frame do filme em `ms` (preso nas bordas). Retorna a
// posição resolvida { scene, index, localMs, progress } ou null.
export function renderFilmFrame(ctx, film, ms, assets) {
  const at = sceneAtTime(film, ms);
  if (!at || !ctx) return at;
  const canvasW = ctx.canvas?.width || film.width;
  const canvasH = ctx.canvas?.height || film.height;
  ctx.save();
  ctx.setTransform(canvasW / film.width, 0, 0, canvasH / film.height, 0, 0);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, film.width, film.height);
  const alpha = transitionAlpha(film, ms);
  if (alpha < 1 && at.previous) {
    // Anterior no tempo local real dela durante a sobreposição.
    drawScene(ctx, film, at.previous.scene, at.previous.progress, at.previous.localMs, assets, 1);
  }
  drawScene(ctx, film, at.scene, at.progress, at.localMs, assets, alpha);
  ctx.restore();
  return at;
}
