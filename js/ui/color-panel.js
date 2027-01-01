// PixelForge Studio — painel de cores (aba Cor).
// Seletor HSV + RGB/alpha, biblioteca de cores nomeadas e paletas,
// favoritos (localStorage) e ferramentas (rampa, harmonias, misturador,
// contraste WCAG, daltonismo). Toda a matemática de cor vem do núcleo
// (js/core/color.js, color-names.js, palettes.js); aqui só há UI.
//
// A cor atual pode ser '#rrggbbaa': alpha é de verdade e vai para o
// pincel/balde/dithering pelo estado do editor (api.setPrimary).

import {
  parseColor, formatHex, rgbToHsv, hsvToRgb, rgbToHsl, hslToRgb,
  colorRamp, harmonies, mixColors, gradientStops, contrastRatio,
  simulateColorBlindness,
} from '../core/color.js';
import { NAMED_COLORS, searchNamedColors, nearestNamedColor } from '../core/color-names.js';
import { PALETTE_COLLECTIONS, PALETTE_CATEGORIES, searchPalettes } from '../core/palettes.js';

// ---------- adaptadores do núcleo ----------
// O contrato fixa os nomes, mas escalas (alpha 0–1 ou 0–255, matiz em
// graus ou fração, s/v em 0–1 ou %) são detectadas uma vez com cores
// conhecidas, para a UI não depender de chute.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clamp255 = (v) => clamp(Math.round(Number(v) || 0), 0, 255);

let alphaScale = null; // 1 ou 255, conforme parseColor
function detectAlphaScale() {
  if (alphaScale) return alphaScale;
  try {
    const probe = parseColor('#00000080');
    alphaScale = probe && Number(probe.a) > 1 ? 255 : 1;
  } catch { alphaScale = 1; }
  return alphaScale;
}

export function toRgba(input) {
  if (input && typeof input === 'object' && 'r' in input) {
    const a = input.a == null ? 1 : Number(input.a) > 1 ? Number(input.a) / 255 : Number(input.a);
    return { r: clamp255(input.r), g: clamp255(input.g), b: clamp255(input.b), a: clamp(a, 0, 1) };
  }
  let parsed = null;
  try { parsed = parseColor(String(input ?? '')); } catch { parsed = null; }
  if (parsed && Number.isFinite(Number(parsed.r))) return toRgba(parsed);
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(input ?? '').trim());
  if (!m) return null;
  let hex = m[1];
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
  const n = parseInt(hex.slice(0, 6), 16);
  return {
    r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255,
    a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
  };
}

export function toHex(rgba) {
  const { r, g, b } = rgba;
  const a = clamp(rgba.a == null ? 1 : rgba.a, 0, 1);
  try {
    const out = formatHex({ r, g, b, a: detectAlphaScale() === 255 ? Math.round(a * 255) : a });
    const back = typeof out === 'string' ? toRgba(out) : null;
    if (back && back.r === clamp255(r) && back.g === clamp255(g) && back.b === clamp255(b)
        && Math.abs(back.a - a) < 0.01) {
      return a >= 0.999 ? out.slice(0, 7).toLowerCase() : out.toLowerCase();
    }
  } catch { /* cai para o formato local abaixo */ }
  const c = (v) => clamp255(v).toString(16).padStart(2, '0');
  const base = `#${c(r)}${c(g)}${c(b)}`;
  return a >= 0.999 ? base : base + c(a * 255);
}

// Extrai um hex de qualquer formato que o núcleo devolva:
// '#rrggbb', {hex}, {color}, {r,g,b,a} ou {stop/color...}.
function extractHex(entry) {
  if (entry == null) return null;
  if (typeof entry === 'string') {
    const rgba = toRgba(entry);
    return rgba ? toHex(rgba) : null;
  }
  if (typeof entry === 'object') {
    if (entry.hex) return extractHex(entry.hex);
    if (entry.color) return extractHex(entry.color);
    if ('r' in entry) return toHex(toRgba(entry));
  }
  return null;
}
const extractList = (list) => (Array.isArray(list) ? list : [list]).map(extractHex).filter(Boolean);

// Conversões HSV/HSL com detecção de escala + fallback local exato,
// para o quadrado SV nunca ficar refém de formato inesperado.
function localRgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}
function localHsvToRgb(h, s, v) {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: clamp255((r + m) * 255), g: clamp255((g + m) * 255), b: clamp255((b + m) * 255) };
}
function callConvert(fn, obj, nums) {
  for (const args of (fn.length >= 3 ? [nums, [obj]] : [[obj], nums])) {
    try {
      const out = fn(...args);
      if (out != null) return out;
    } catch { /* tenta a outra forma */ }
  }
  return null;
}
function normalizeHsvLike(out, thirdKey) {
  if (!out) return null;
  const h = Array.isArray(out) ? out[0] : out.h;
  const s = Array.isArray(out) ? out[1] : out.s;
  const t = Array.isArray(out) ? out[2] : (out[thirdKey] ?? out.v ?? out.l);
  if (![h, s, t].every((v) => Number.isFinite(Number(v)))) return null;
  return { h: Number(h), s: Number(s), t: Number(t) };
}
let hsvScale = null; // {h: 360|1, s: 100|1, v: 100|1} conforme rgbToHsv
function detectHsvScale() {
  if (hsvScale) return hsvScale;
  const green = normalizeHsvLike(callConvert(rgbToHsv, { r: 0, g: 255, b: 0 }, [0, 255, 0]), 'v');
  hsvScale = green
    ? { h: green.h <= 1 ? 360 : 1, s: green.s > 1 ? 100 : 1, v: green.t > 1 ? 100 : 1 }
    : { h: 1, s: 1, v: 1 };
  return hsvScale;
}
function rgbToHsvSafe(r, g, b) {
  const scale = detectHsvScale();
  const out = normalizeHsvLike(callConvert(rgbToHsv, { r, g, b }, [r, g, b]), 'v');
  if (!out) return localRgbToHsv(r, g, b);
  return {
    h: ((out.h * scale.h) % 360 + 360) % 360,
    s: clamp(out.s / scale.s, 0, 1),
    v: clamp(out.t / scale.v, 0, 1),
  };
}
function hsvToRgbSafe(h, s, v) {
  const scale = detectHsvScale();
  const obj = { h: h / scale.h, s: s * scale.s, v: v * scale.v };
  const out = callConvert(hsvToRgb, obj, [obj.h, obj.s, obj.v]);
  const rgb = out == null ? null
    : Array.isArray(out) ? { r: out[0], g: out[1], b: out[2] }
    : 'r' in Object(out) ? out : null;
  if (!rgb || ![rgb.r, rgb.g, rgb.b].every((n) => Number.isFinite(Number(n)))) {
    return localHsvToRgb(h, s, v);
  }
  // Sanidade: se o núcleo devolveu outra cor (escala de entrada
  // diferente da de saída), o cálculo local é o certo para a UI.
  const got = { r: clamp255(rgb.r), g: clamp255(rgb.g), b: clamp255(rgb.b) };
  const want = localHsvToRgb(h, s, v);
  if (Math.abs(got.r - want.r) > 2 || Math.abs(got.g - want.g) > 2 || Math.abs(got.b - want.b) > 2) {
    return want;
  }
  return got;
}
let hslScale = null;
function hslText(r, g, b) {
  const out = normalizeHsvLike(callConvert(rgbToHsl, { r, g, b }, [r, g, b]), 'l');
  if (!out) return '';
  if (!hslScale) {
    const green = normalizeHsvLike(callConvert(rgbToHsl, { r: 0, g: 255, b: 0 }, [0, 255, 0]), 'l');
    hslScale = green
      ? { h: green.h <= 1 ? 360 : 1, s: green.s > 1 ? 1 : 100, l: green.t > 1 ? 1 : 100 }
      : { h: 1, s: 100, l: 100 };
  }
  const h = out.h * hslScale.h;
  const s = out.s * hslScale.s;
  const l = out.t * hslScale.l;
  // hslToRgb entra na conferência: se a volta não bate, não exibe.
  const back = callConvert(hslToRgb, { h: out.h, s: out.s, l: out.t }, [out.h, out.s, out.t]);
  const rgb = Array.isArray(back) ? { r: back[0], g: back[1], b: back[2] } : back;
  if (rgb && [rgb.r, rgb.g, rgb.b].every((n) => Number.isFinite(Number(n)))
      && (Math.abs(clamp255(rgb.r) - r) > 3 || Math.abs(clamp255(rgb.g) - g) > 3
        || Math.abs(clamp255(rgb.b) - b) > 3)) return '';
  return `HSL ${Math.round(((h % 360) + 360) % 360)}° · ${Math.round(s)}% · ${Math.round(l)}%`;
}

// ---------- favoritos (localStorage) ----------
const FAV_COLORS_KEY = 'pixelforge:fav-colors';
const FAV_PALETTES_KEY = 'pixelforge:fav-palettes';
function loadFavs(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list.filter((v) => typeof v === 'string') : [];
  } catch { return []; }
}
function saveFavs(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* sem storage: segue sem salvar */ }
}

// ---------- montagem ----------
export function mountColorPanel(root, api) {
  if (!root) return null;
  const $ = (id) => root.querySelector(`#${id}`);
  const els = {
    sv: $('cp-sv'), svThumb: $('cp-sv-thumb'), hue: $('cp-hue'),
    hex: $('cp-hex'), name: $('cp-name'), hsl: $('cp-hsl'), status: $('cp-status'),
    copy: $('cp-copy'), fav: $('cp-fav'), swap: $('cp-swap'),
    cur: $('swatch-primary'), prev: $('swatch-secondary'),
    namedSearch: $('cp-named-search'), namedGrid: $('cp-named'), namedCount: $('cp-named-count'),
    palSearch: $('cp-pal-search'), palChips: $('cp-pal-cats'), palList: $('cp-palettes'),
    favBox: $('cp-favorites'),
    rampSteps: $('cp-ramp-steps'), ramp: $('cp-ramp'), rampAdd: $('cp-ramp-add'),
    harmonies: $('cp-harmonies'),
    mixA: $('cp-mix-a'), mixB: $('cp-mix-b'), mixGrad: $('cp-mix-grad'),
    mixMarker: $('cp-mix-marker'), mixSteps: $('cp-mix-steps'),
    mixAHex: $('cp-mix-a-hex'), mixBHex: $('cp-mix-b-hex'),
    contrastOther: $('cp-contrast-other'), contrastHex: $('cp-contrast-hex'),
    contrastOut: $('cp-contrast-out'), contrastPreview: $('cp-contrast-preview'),
    cvd: $('cp-cvd'),
  };
  const channels = ['r', 'g', 'b', 'a'].map((ch) => ({
    ch, range: $(`cp-${ch}`), num: $(`cp-${ch}-num`),
  }));

  let hsv = { h: 42, s: 0.68, v: 0.91 };
  let alpha = 1;
  let applying = false;
  let toolsQueued = false;
  let favColors = loadFavs(FAV_COLORS_KEY).map((hex) => extractHex(hex)).filter(Boolean);
  let favPalettes = loadFavs(FAV_PALETTES_KEY);
  let palCategory = '';
  let mixA = api.getPrimary();
  let mixB = api.getSecondary();
  let contrastOther = api.getSecondary() || '#ffffff';
  let lastRamp = [];

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function status(msg) { if (els.status) els.status.textContent = msg || ''; }

  async function copyHex(hex) {
    try {
      await navigator.clipboard.writeText(hex);
      status(`${hex} copiado.`);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = hex;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      status(ok ? `${hex} copiado.` : `Não deu para copiar — o hex é ${hex}.`);
    }
  }

  // Swatch tocável com fundo quadriculado (alpha aparece de verdade).
  // Clique aplica; clique direito vira a cor anterior/secundária.
  function makeSwatch(hex, { cls = '', title = '', preserveAlpha = false } = {}) {
    const b = el('button', `cp-swatch ${cls}`);
    b.type = 'button';
    b.style.setProperty('--c', hex);
    b.dataset.color = hex;
    b.title = title || `${hex} — clique aplica, clique direito = anterior`;
    b.setAttribute('aria-label', title || `Aplicar cor ${hex}`);
    b.addEventListener('click', () => applyHex(withCurrentAlpha(hex, preserveAlpha), true));
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      api.setSecondary(hex);
      status(`${hex} virou a cor anterior.`);
    });
    return b;
  }
  function withCurrentAlpha(hex, preserve) {
    if (!preserve || alpha >= 0.999) return hex;
    const rgba = toRgba(hex);
    return rgba ? toHex({ ...rgba, a: alpha }) : hex;
  }

  // ---------- estado / aplicação ----------
  function syncFromPrimary() {
    const rgba = toRgba(api.getPrimary()) || { r: 232, g: 180, b: 74, a: 1 };
    alpha = rgba.a;
    const next = rgbToHsvSafe(rgba.r, rgba.g, rgba.b);
    // Cinza/preto/branco não têm matiz: mantém o último para o
    // quadrado SV não pular para vermelho ao dessaturar.
    if (next.s < 0.004 || next.v < 0.004) next.h = hsv.h;
    hsv = next;
    return rgba;
  }
  function applyHex(hex, record) {
    const rgba = toRgba(hex);
    if (!rgba) return;
    const normalized = toHex(rgba);
    applying = true;
    try { api.setPrimary(normalized, record); } finally { applying = false; }
    paintControls();
    scheduleTools();
  }
  function applyRgba(rgba, record) {
    alpha = clamp(rgba.a == null ? 1 : rgba.a, 0, 1);
    const next = rgbToHsvSafe(rgba.r, rgba.g, rgba.b);
    if (next.s < 0.004 || next.v < 0.004) next.h = hsv.h;
    hsv = next;
    applyHex(toHex({ ...rgba, a: alpha }), record);
  }
  function applyHsv(record) {
    const rgb = hsvToRgbSafe(hsv.h, hsv.s, hsv.v);
    applyHex(toHex({ ...rgb, a: alpha }), record);
  }
  function commit() { applyHex(api.getPrimary(), true); }

  function paintControls() {
    const rgba = toRgba(api.getPrimary()) || { r: 0, g: 0, b: 0, a: 1 };
    const hex = toHex(rgba);
    const hueRgb = hsvToRgbSafe(hsv.h, 1, 1);
    els.sv.style.setProperty('--cp-hue', toHex({ ...hueRgb, a: 1 }));
    els.svThumb.style.left = `${hsv.s * 100}%`;
    els.svThumb.style.top = `${(1 - hsv.v) * 100}%`;
    els.svThumb.style.setProperty('--c', hex);
    els.sv.setAttribute('aria-valuetext',
      `Saturação ${Math.round(hsv.s * 100)}%, brilho ${Math.round(hsv.v * 100)}%`);
    if (document.activeElement !== els.hue) els.hue.value = String(Math.round(hsv.h));
    const values = { r: rgba.r, g: rgba.g, b: rgba.b, a: Math.round(rgba.a * 100) };
    for (const { ch, range, num } of channels) {
      if (document.activeElement !== range) range.value = String(values[ch]);
      if (document.activeElement !== num) num.value = String(values[ch]);
    }
    // Trilhos dos sliders mostram o canal de verdade.
    const track = (id, from, to) => {
      const node = $(id);
      if (node) node.style.background = `linear-gradient(90deg, ${from}, ${to})`;
    };
    track('cp-r', toHex({ r: 0, g: rgba.g, b: rgba.b, a: 1 }), toHex({ r: 255, g: rgba.g, b: rgba.b, a: 1 }));
    track('cp-g', toHex({ r: rgba.r, g: 0, b: rgba.b, a: 1 }), toHex({ r: rgba.r, g: 255, b: rgba.b, a: 1 }));
    track('cp-b', toHex({ r: rgba.r, g: rgba.g, b: 0, a: 1 }), toHex({ r: rgba.r, g: rgba.g, b: 255, a: 1 }));
    const opaque = toHex({ ...rgba, a: 1 });
    els.cur?.style.setProperty('--c', hex);
    els.prev?.style.setProperty('--c', api.getSecondary());
    const alphaRange = $('cp-a');
    if (alphaRange) {
      alphaRange.style.background =
        `linear-gradient(90deg, transparent, ${opaque}), `
        + 'repeating-conic-gradient(var(--checker-a) 0% 25%, var(--checker-b) 0% 50%) 0 0/12px 12px';
    }
    if (document.activeElement !== els.hex) els.hex.value = hex;
    els.hsl.textContent = hslText(rgba.r, rgba.g, rgba.b);
    // Nome mais próximo (148 cores nomeadas do núcleo).
    let nearest = null;
    try { nearest = nearestNamedColor(opaque); } catch { nearest = null; }
    if (nearest) {
      const name = typeof nearest === 'string' ? nearest : (nearest.pt || nearest.name || '');
      const nearHex = typeof nearest === 'object' ? extractHex(nearest) : null;
      els.name.textContent = nearHex && nearHex !== opaque
        ? `${name} · perto de ${nearHex}` : name;
    } else els.name.textContent = hex;
    const isFav = favColors.includes(hex);
    els.fav.textContent = isFav ? '★ Favorita' : '☆ Favoritar';
    els.fav.setAttribute('aria-pressed', String(isFav));
  }

  function refresh() {
    if (applying) return;
    syncFromPrimary();
    paintControls();
    scheduleTools();
  }

  // ---------- seletor: quadrado SV, matiz, RGBA, hex ----------
  function svFromEvent(e) {
    const rect = els.sv.getBoundingClientRect();
    hsv.s = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    hsv.v = clamp(1 - (e.clientY - rect.top) / rect.height, 0, 1);
    applyHsv(false);
  }
  let svDragging = false;
  els.sv.addEventListener('pointerdown', (e) => {
    svDragging = true;
    try { els.sv.setPointerCapture(e.pointerId); } catch { /* ponteiro sintético */ }
    svFromEvent(e);
  });
  els.sv.addEventListener('pointermove', (e) => { if (svDragging) svFromEvent(e); });
  const svEnd = () => { if (svDragging) { svDragging = false; commit(); } };
  els.sv.addEventListener('pointerup', svEnd);
  els.sv.addEventListener('pointercancel', svEnd);
  els.sv.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === 'ArrowLeft') hsv.s = clamp(hsv.s - step, 0, 1);
    else if (e.key === 'ArrowRight') hsv.s = clamp(hsv.s + step, 0, 1);
    else if (e.key === 'ArrowUp') hsv.v = clamp(hsv.v + step, 0, 1);
    else if (e.key === 'ArrowDown') hsv.v = clamp(hsv.v - step, 0, 1);
    else return;
    e.preventDefault();
    applyHsv(true);
  });

  els.hue.addEventListener('input', () => { hsv.h = Number(els.hue.value); applyHsv(false); });
  els.hue.addEventListener('change', commit);

  for (const { ch, range, num } of channels) {
    const fromControls = (record) => {
      const rgba = toRgba(api.getPrimary()) || { r: 0, g: 0, b: 0, a: 1 };
      const value = Number(range.value);
      if (ch === 'a') rgba.a = clamp(value / 100, 0, 1);
      else rgba[ch] = clamp255(value);
      applyRgba(rgba, record);
    };
    range.addEventListener('input', () => fromControls(false));
    range.addEventListener('change', commit);
    num.addEventListener('input', () => {
      const max = ch === 'a' ? 100 : 255;
      const value = Number(num.value);
      if (num.value === '' || !Number.isFinite(value)) return;
      range.value = String(clamp(value, 0, max));
      fromControls(false);
    });
    num.addEventListener('change', () => { fromControls(true); paintControls(); });
  }

  els.hex.addEventListener('input', () => {
    const value = els.hex.value.trim();
    // Só aplica ao vivo com hex completo, para não pular no meio da digitação.
    if (/^#?[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)) {
      const rgba = toRgba(value.startsWith('#') ? value : `#${value}`);
      if (rgba) applyRgba(rgba, false);
    }
  });
  const hexCommit = () => {
    const value = els.hex.value.trim();
    const rgba = toRgba(value.startsWith('#') || !/^[0-9a-f]+$/i.test(value) ? value : `#${value}`);
    if (rgba) { applyRgba(rgba, true); status(''); }
    else { status(`“${value}” não é uma cor válida — use #rrggbb ou #rrggbbaa.`); paintControls(); }
  };
  els.hex.addEventListener('change', hexCommit);
  els.hex.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); hexCommit(); els.hex.blur(); } });

  els.copy.addEventListener('click', () => copyHex(toHex(toRgba(api.getPrimary()))));
  els.swap?.addEventListener('click', () => api.swap());
  els.fav.addEventListener('click', () => toggleFavColor(toHex(toRgba(api.getPrimary()))));

  // ---------- favoritos ----------
  function toggleFavColor(hex) {
    favColors = favColors.includes(hex)
      ? favColors.filter((c) => c !== hex) : [hex, ...favColors];
    saveFavs(FAV_COLORS_KEY, favColors);
    paintControls();
    renderFavorites();
    renderNamed();
  }
  function toggleFavPalette(id) {
    favPalettes = favPalettes.includes(id)
      ? favPalettes.filter((p) => p !== id) : [id, ...favPalettes];
    saveFavs(FAV_PALETTES_KEY, favPalettes);
    renderFavorites();
    renderPalettes();
  }
  const paletteId = (pal) => String(pal.id ?? pal.name ?? '');

  function renderFavorites() {
    els.favBox.innerHTML = '';
    const favPals = (PALETTE_COLLECTIONS || []).filter((p) => favPalettes.includes(paletteId(p)));
    if (!favColors.length && !favPals.length) {
      els.favBox.appendChild(el('p', 'hint',
        'Nada favoritado ainda. Use ☆ na cor atual, numa cor nomeada ou numa paleta pronta.'));
      return;
    }
    if (favColors.length) {
      const grid = el('div', 'cp-fav-grid');
      for (const hex of favColors) {
        const wrap = el('div', 'cp-fav-item');
        wrap.appendChild(makeSwatch(hex, { cls: 'cp-fav-swatch' }));
        const remove = el('button', 'cp-fav-remove', '×');
        remove.type = 'button';
        remove.title = `Remover ${hex} dos favoritos`;
        remove.setAttribute('aria-label', remove.title);
        remove.addEventListener('click', () => toggleFavColor(hex));
        const label = el('span', 'cp-fav-hex', hex);
        wrap.append(remove, label);
        grid.appendChild(wrap);
      }
      els.favBox.appendChild(grid);
      const add = el('button', 'btn small ghost', 'Adicionar favoritas à paleta do projeto');
      add.type = 'button';
      add.addEventListener('click', () => {
        const added = api.addToPalette(favColors);
        status(added ? `${added} cor(es) favorita(s) na paleta do projeto.` : 'As favoritas já estão na paleta.');
      });
      els.favBox.appendChild(add);
    }
    for (const pal of favPals) els.favBox.appendChild(paletteCard(pal, true));
  }

  // ---------- biblioteca: cores nomeadas ----------
  function renderNamed() {
    const query = els.namedSearch.value.trim();
    let list = NAMED_COLORS || [];
    if (query) {
      try { list = searchNamedColors(query) || []; } catch { list = []; }
    }
    els.namedCount.textContent = query
      ? `${list.length} de ${(NAMED_COLORS || []).length} cores`
      : `${list.length} cores nomeadas`;
    els.namedGrid.innerHTML = '';
    if (!list.length) {
      els.namedGrid.appendChild(el('p', 'hint', `Nenhuma cor nomeada para “${query}”.`));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const color of list) {
      const hex = extractHex(color);
      if (!hex) continue;
      const name = color.pt || color.name || hex;
      const card = el('div', 'cp-named-card');
      const sw = makeSwatch(hex, { cls: 'cp-named-swatch', title: `${name} ${hex} — clique aplica` });
      const meta = el('div', 'cp-named-meta');
      meta.append(el('span', 'cp-named-name', name), el('span', 'cp-named-hex', hex));
      const actions = el('div', 'cp-named-actions');
      const copy = el('button', 'cp-mini-btn', 'Copiar');
      copy.type = 'button';
      copy.title = `Copiar ${hex}`;
      copy.addEventListener('click', () => copyHex(hex));
      const fav = el('button', 'cp-mini-btn', favColors.includes(hex) ? '★' : '☆');
      fav.type = 'button';
      fav.title = favColors.includes(hex) ? `Desfavoritar ${name}` : `Favoritar ${name}`;
      fav.setAttribute('aria-label', fav.title);
      fav.setAttribute('aria-pressed', String(favColors.includes(hex)));
      fav.addEventListener('click', () => toggleFavColor(hex));
      actions.append(copy, fav);
      card.append(sw, meta, actions);
      frag.appendChild(card);
    }
    els.namedGrid.appendChild(frag);
  }
  els.namedSearch.addEventListener('input', renderNamed);

  // ---------- biblioteca: paletas prontas ----------
  function paletteCard(pal, inFavorites = false) {
    const colors = extractList(pal.colors || []);
    const card = el('article', 'cp-pal-card');
    const head = el('div', 'cp-pal-head');
    head.title = 'Clique para carregar como paleta do projeto';
    const title = el('div', 'cp-pal-title');
    title.append(el('strong', '', pal.name || 'Paleta'),
      el('span', 'cp-pal-cat', pal.category || ''));
    const fav = el('button', 'cp-mini-btn cp-pal-fav', favPalettes.includes(paletteId(pal)) ? '★' : '☆');
    fav.type = 'button';
    fav.title = favPalettes.includes(paletteId(pal)) ? 'Desfavoritar paleta' : 'Favoritar paleta';
    fav.setAttribute('aria-label', fav.title);
    fav.setAttribute('aria-pressed', String(favPalettes.includes(paletteId(pal))));
    fav.addEventListener('click', (e) => { e.stopPropagation(); toggleFavPalette(paletteId(pal)); });
    head.append(title, fav);
    head.addEventListener('click', () => loadPalette(pal, colors));
    const strip = el('div', 'cp-pal-strip');
    for (const hex of colors) strip.appendChild(makeSwatch(hex, { cls: 'cp-pal-swatch' }));
    const foot = el('div', 'cp-pal-foot');
    const load = el('button', 'btn small', 'Carregar como paleta do projeto');
    load.type = 'button';
    load.addEventListener('click', () => loadPalette(pal, colors));
    foot.append(load, el('span', 'hint', `${colors.length} cores`));
    card.append(head, strip, foot);
    if (inFavorites) card.classList.add('cp-pal-fav-card');
    return card;
  }
  function loadPalette(pal, colors) {
    if (!colors.length) return;
    api.setPalette(colors);
    status(`Paleta “${pal.name}” carregada no projeto (${colors.length} cores).`);
  }
  function categoryList() {
    const raw = Array.isArray(PALETTE_CATEGORIES) ? PALETTE_CATEGORIES : [];
    const cats = raw.map((c) => (typeof c === 'string'
      ? { value: c, label: c }
      : { value: String(c.id ?? c.name ?? c.label ?? ''), label: c.name || c.label || c.id || '' }))
      .filter((c) => c.value);
    if (cats.length) return cats;
    return [...new Set((PALETTE_COLLECTIONS || []).map((p) => p.category).filter(Boolean))]
      .map((c) => ({ value: c, label: c }));
  }
  function renderPalChips() {
    els.palChips.innerHTML = '';
    const all = [{ value: '', label: 'Todas' }, ...categoryList()];
    for (const cat of all) {
      const chip = el('button', 'cp-chip', cat.label);
      chip.type = 'button';
      chip.classList.toggle('active', palCategory === cat.value);
      chip.setAttribute('aria-pressed', String(palCategory === cat.value));
      chip.addEventListener('click', () => { palCategory = cat.value; renderPalChips(); renderPalettes(); });
      els.palChips.appendChild(chip);
    }
  }
  function renderPalettes() {
    const query = els.palSearch.value.trim();
    let list = PALETTE_COLLECTIONS || [];
    if (query) {
      try { list = searchPalettes(query) || []; } catch { list = []; }
    }
    if (palCategory) {
      const label = categoryList().find((c) => c.value === palCategory)?.label;
      list = list.filter((p) => p.category === palCategory || p.category === label);
    }
    els.palList.innerHTML = '';
    if (!list.length) {
      els.palList.appendChild(el('p', 'hint', 'Nenhuma paleta encontrada com essa busca/categoria.'));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const pal of list) frag.appendChild(paletteCard(pal));
    els.palList.appendChild(frag);
  }
  els.palSearch.addEventListener('input', renderPalettes);

  // ---------- ferramentas ----------
  function scheduleTools() {
    if (toolsQueued) return;
    toolsQueued = true;
    requestAnimationFrame(() => { toolsQueued = false; renderTools(); });
  }
  function swatchRow(colors, opts = {}) {
    const row = el('div', 'cp-swatch-row');
    for (const hex of colors) row.appendChild(makeSwatch(hex, { cls: 'cp-tool-swatch', ...opts }));
    return row;
  }
  function renderTools() {
    const current = toHex(toRgba(api.getPrimary()));
    const opaque = toHex({ ...toRgba(current), a: 1 });

    // Rampa da cor atual
    const steps = Number(els.rampSteps.value) || 9;
    try { lastRamp = extractList(colorRamp(opaque, steps)); } catch { lastRamp = []; }
    els.ramp.innerHTML = '';
    els.ramp.appendChild(lastRamp.length
      ? swatchRow(lastRamp, { preserveAlpha: true })
      : el('p', 'hint', 'Rampa indisponível para esta cor.'));

    // Harmonias
    let harm = {};
    try { harm = harmonies(opaque) || {}; } catch { harm = {}; }
    const harmLabels = [
      ['complementar', 'Complementar'], ['analoga', 'Análoga'], ['triade', 'Tríade'],
      ['tetrade', 'Tétrade'], ['monocromatica', 'Monocromática'],
    ];
    els.harmonies.innerHTML = '';
    for (const [key, label] of harmLabels) {
      const colors = extractList(harm[key] || []);
      if (!colors.length) continue;
      const row = el('div', 'cp-harm-row');
      row.append(el('span', 'cp-tool-label', label), swatchRow(colors, { preserveAlpha: true }));
      els.harmonies.appendChild(row);
    }
    if (!els.harmonies.children.length) {
      els.harmonies.appendChild(el('p', 'hint', 'Harmonias indisponíveis para esta cor.'));
    }

    // Misturador
    els.mixA.style.setProperty('--c', mixA);
    els.mixB.style.setProperty('--c', mixB);
    els.mixAHex.textContent = mixA;
    els.mixBHex.textContent = mixB;
    els.mixGrad.style.background = `linear-gradient(90deg, ${mixA}, ${mixB})`;
    let stops = [];
    try { stops = extractList(gradientStops(mixA, mixB, 9)); } catch { stops = []; }
    els.mixSteps.innerHTML = '';
    if (stops.length) els.mixSteps.appendChild(swatchRow(stops));

    // Contraste WCAG
    els.contrastOther.style.setProperty('--c', contrastOther);
    if (document.activeElement !== els.contrastHex) els.contrastHex.value = contrastOther;
    let ratio = null;
    try {
      const out = contrastRatio(opaque, toHex({ ...toRgba(contrastOther), a: 1 }));
      ratio = typeof out === 'number' ? out : Number(out?.ratio ?? out?.value);
    } catch { ratio = null; }
    els.contrastOut.innerHTML = '';
    els.contrastPreview.innerHTML = '';
    if (Number.isFinite(ratio)) {
      const badges = [
        ['AA texto', ratio >= 4.5], ['AA grande', ratio >= 3],
        ['AAA texto', ratio >= 7], ['AAA grande', ratio >= 4.5],
      ];
      const head = el('div', 'cp-contrast-head');
      head.append(el('strong', 'cp-contrast-ratio', `${ratio.toFixed(2)} : 1`),
        el('span', 'hint', alpha < 0.999 ? 'alpha ignorado no cálculo' : 'WCAG 2.x'));
      const badgeRow = el('div', 'cp-badge-row');
      for (const [label, ok] of badges) {
        badgeRow.appendChild(el('span', `cp-badge ${ok ? 'ok' : 'fail'}`, `${ok ? '✓' : '✗'} ${label}`));
      }
      els.contrastOut.append(head, badgeRow);
      for (const [bg, fg] of [[contrastOther, opaque], [opaque, contrastOther]]) {
        const sample = el('div', 'cp-contrast-sample', 'Texto Aa 123');
        sample.style.background = bg;
        sample.style.color = fg;
        els.contrastPreview.appendChild(sample);
      }
    } else {
      els.contrastOut.appendChild(el('p', 'hint', 'Contraste indisponível para estas cores.'));
    }

    // Daltonismo: cor atual + paleta do projeto simuladas
    const palette = (api.getPalette() || []).map(extractHex).filter(Boolean).slice(0, 24);
    els.cvd.innerHTML = '';
    for (const [type, label] of [
      ['protan', 'Protanopia'], ['deutan', 'Deuteranopia'], ['tritan', 'Tritanopia'],
    ]) {
      let simCurrent = null;
      try { simCurrent = extractHex(simulateColorBlindness(opaque, type)); } catch { simCurrent = null; }
      const row = el('div', 'cp-cvd-row');
      row.appendChild(el('span', 'cp-tool-label', label));
      if (simCurrent) {
        row.appendChild(makeSwatch(simCurrent, {
          cls: 'cp-cvd-swatch', preserveAlpha: true,
          title: `${label}: ${simCurrent} — clique aplica a cor simulada`,
        }));
      }
      const strip = el('div', 'cp-cvd-strip');
      strip.title = `Paleta do projeto em ${label.toLowerCase()}`;
      for (const hex of palette) {
        let sim = hex;
        try { sim = extractHex(simulateColorBlindness(hex, type)) || hex; } catch { sim = hex; }
        const cell = el('span', 'cp-cvd-cell');
        cell.style.background = sim;
        cell.title = `${hex} → ${sim}`;
        strip.appendChild(cell);
      }
      if (!palette.length) strip.appendChild(el('span', 'hint', 'paleta vazia'));
      row.appendChild(strip);
      els.cvd.appendChild(row);
    }
  }

  els.rampSteps.addEventListener('change', renderTools);
  els.rampAdd.addEventListener('click', () => {
    const colors = lastRamp.map((hex) => withCurrentAlpha(hex, true));
    if (!colors.length) return;
    const added = api.addToPalette(colors);
    status(added
      ? `${added} cor(es) da rampa adicionada(s) à paleta do projeto.`
      : 'A rampa já está inteira na paleta do projeto.');
  });

  // Misturador: A/B a partir de atual/anterior, gradiente arrastável.
  root.querySelector('#cp-mix-a-set').addEventListener('click', () => { mixA = toHex(toRgba(api.getPrimary())); renderTools(); });
  root.querySelector('#cp-mix-b-set').addEventListener('click', () => { mixB = toHex(toRgba(api.getSecondary())); renderTools(); });
  els.mixA.addEventListener('click', () => applyHex(mixA, true));
  els.mixB.addEventListener('click', () => applyHex(mixB, true));
  let mixDragging = false;
  function mixFromEvent(e, record) {
    const rect = els.mixGrad.getBoundingClientRect();
    const t = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    els.mixMarker.style.left = `${t * 100}%`;
    let mixed = null;
    try { mixed = extractHex(mixColors(mixA, mixB, t)); } catch { mixed = null; }
    if (mixed) applyHex(mixed, record);
  }
  els.mixGrad.addEventListener('pointerdown', (e) => {
    mixDragging = true;
    try { els.mixGrad.setPointerCapture(e.pointerId); } catch { /* ponteiro sintético */ }
    mixFromEvent(e, false);
  });
  els.mixGrad.addEventListener('pointermove', (e) => { if (mixDragging) mixFromEvent(e, false); });
  const mixEnd = (e) => { if (mixDragging) { mixDragging = false; mixFromEvent(e, true); } };
  els.mixGrad.addEventListener('pointerup', mixEnd);
  els.mixGrad.addEventListener('pointercancel', () => { mixDragging = false; });

  // Contraste: outra cor escolhida.
  const setContrastOther = (hex) => {
    const rgba = toRgba(hex);
    if (!rgba) { status(`“${hex}” não é uma cor válida para o contraste.`); return; }
    contrastOther = toHex({ ...rgba, a: 1 });
    renderTools();
  };
  root.querySelector('#cp-contrast-prev').addEventListener('click', () => setContrastOther(api.getSecondary()));
  root.querySelector('#cp-contrast-white').addEventListener('click', () => setContrastOther('#ffffff'));
  root.querySelector('#cp-contrast-black').addEventListener('click', () => setContrastOther('#000000'));
  els.contrastOther.addEventListener('click', () => applyHex(contrastOther, true));
  els.contrastHex.addEventListener('change', () => setContrastOther(els.contrastHex.value.trim()));
  els.contrastHex.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); setContrastOther(els.contrastHex.value.trim()); }
  });

  syncFromPrimary();
  paintControls();
  renderFavorites();
  renderNamed();
  renderPalChips();
  renderPalettes();
  renderTools();

  return { refresh, renderTools };
}
