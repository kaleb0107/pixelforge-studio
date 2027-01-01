// Cor: conversão, paletas GPL/JSON e os 20 presets de estilo.
// Módulo puro (sem DOM) — testável em Node.

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}
export function normalizeHex(hex) {
  const rgb = hexToRgb(hex);
  return rgb ? rgbToHex(...rgb) : null;
}
export function blendHex(bottom, top, alpha) {
  if (!top) return bottom;
  if (!bottom) return top;
  const a = hexToRgb(bottom), b = hexToRgb(top);
  return rgbToHex(
    a[0] + (b[0] - a[0]) * alpha,
    a[1] + (b[1] - a[1]) * alpha,
    a[2] + (b[2] - a[2]) * alpha,
  );
}

// ---- Paleta GPL (formato GIMP) ----
export function paletteToGPL(colors, name = 'PixelForge') {
  const lines = ['GIMP Palette', `Name: ${name}`, 'Columns: 8', '#'];
  for (const hex of colors) {
    const rgb = hexToRgb(hex);
    if (rgb) lines.push(`${rgb[0]}\t${rgb[1]}\t${rgb[2]}\t${hex}`);
  }
  return lines.join('\n') + '\n';
}
export function parseGPL(text) {
  const colors = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\b/.exec(line);
    if (m) colors.push(rgbToHex(+m[1], +m[2], +m[3]));
  }
  if (!colors.length) throw new Error('Nenhuma cor encontrada no arquivo GPL.');
  return [...new Set(colors)];
}
export function paletteToJSON(colors, name = 'PixelForge') {
  return JSON.stringify({ name, colors }, null, 2);
}
export function parsePaletteJSON(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data.colors;
  if (!Array.isArray(list)) throw new Error('JSON de paleta sem lista "colors".');
  // Aceita #rrggbbaa preservando o alpha (parseColor/formatHex abaixo).
  const colors = list.map((c) => { const p = parseColor(c); return p ? formatHex(p) : null; }).filter(Boolean);
  if (!colors.length) throw new Error('Nenhuma cor válida no JSON de paleta.');
  return [...new Set(colors)];
}

// ---- 20 presets de estilo: paleta própria + configuração real ----
// width/height: tamanho sugerido ao criar; dither: padrão do pincel de
// dithering/foto; brush: tamanho de pincel sugerido.
export const STYLES = [
  { id: '8bit', name: '8-bit Classic', width: 32, height: 32, dither: 'bayer', brush: 1,
    palette: ['#000000','#3f3f74','#7c0800','#a44200','#005800','#0058f8','#f8b800','#fcfcfc','#bcbcbc','#0078f8','#00b800','#e45c10','#d82800','#fc7460','#fca044','#fce0a8'] },
  { id: '16bit-rpg', name: '16-bit Retro RPG', width: 48, height: 48, dither: 'bayer', brush: 1,
    palette: ['#1a1c2c','#5d275d','#b13e53','#ef7d57','#ffcd75','#a7f070','#38b764','#257179','#29366f','#3b5dc9','#41a6f6','#73eff7','#f4f4f4','#94b0c2','#566c86','#333c57'] },
  { id: '32bit', name: '32-bit Detailed', width: 96, height: 96, dither: 'floyd', brush: 2,
    palette: ['#140c1c','#442434','#30346d','#4e4a4e','#854c30','#346524','#d04648','#757161','#597dce','#d27d2c','#8595a1','#6daa2c','#d2aa99','#6dc2ca','#dad45e','#deeed6','#8a6d3b','#5b3a29','#2e5e4e','#7fb069','#e0c097','#b56576','#355070','#eaac8b'] },
  { id: 'hd', name: 'HD', width: 192, height: 192, dither: 'floyd', brush: 3,
    palette: ['#0d0d12','#23232e','#3a3a4a','#5a5a6e','#8a8aa3','#c9c9d6','#f2f2f5','#7a4a2b','#b07a45','#e0b184','#2e6b4f','#57a773','#9fd8b4','#274156','#3e7cb1','#9ec9e8','#8c3b3b','#c65d5d','#e8a0a0','#6b4a8c','#9a7bc8','#d6c2ee','#c8a24a','#f0d98c'] },
  { id: 'jrpg', name: 'JRPG', width: 64, height: 64, dither: 'bayer', brush: 1,
    palette: ['#2b2135','#574b90','#9e7bb5','#f2c6de','#f9e2ae','#f6bd60','#e07a5f','#b5443c','#5f8d4e','#94c973','#cfe8b8','#3d6e8f','#6fb3d9','#bfe3f2','#f7f3e9','#8d6e63','#5d4037','#ffd54f','#ff8a65','#a1887f'] },
  { id: 'medieval', name: 'Medieval Fantasy', width: 64, height: 64, dither: 'bayer', brush: 1,
    palette: ['#1e1a16','#3b2f23','#5c4633','#8a6d4b','#c2a878','#e6d7b8','#4a5d23','#6b8f3a','#a3b86b','#6e2b2b','#9c3d34','#c96f4a','#2f4858','#4a708b','#8fb4c7','#7a6a53','#b8a88a','#d9c9a3','#54442e','#2e2a26'] },
  { id: 'dark-fantasy', name: 'Dark Fantasy', width: 96, height: 96, dither: 'floyd', brush: 2,
    palette: ['#0a0a0f','#17141f','#241d33','#3a2e4f','#57406e','#7d5a8c','#2b2b30','#45454d','#6e6e78','#9a9aa5','#c9c9d1','#4a1f24','#7a2e35','#a63d40','#c96f5a','#1f3329','#2f5240','#4a7a5c','#8aa88f','#d8d3c3'] },
  { id: 'cyberpunk', name: 'Cyberpunk', width: 96, height: 64, dither: 'floyd', brush: 2,
    palette: ['#0d0221','#261447','#451e3e','#851e3e','#ff3860','#ff6b9d','#00f5d4','#00bbf9','#fee440','#f15bb5','#9b5de5','#241734','#3a2a5a','#5a4a8a','#8a7ab8','#e0e0ff','#ff9e00','#00ff88','#ff0055','#12002e'] },
  { id: 'scifi', name: 'Sci-fi', width: 96, height: 64, dither: 'floyd', brush: 2,
    palette: ['#060b14','#0e1a2b','#16324a','#1f4e6e','#2e7aa8','#5ab0d6','#a8dcf0','#e8f6fc','#3a4452','#5a6675','#8a95a5','#c3ccd6','#b85c38','#e08a4c','#f2c184','#2e8c6e','#57c79a','#c94a4a','#e88a8a','#f0e6d2'] },
  { id: 'cozy', name: 'Cozy', width: 64, height: 64, dither: 'bayer', brush: 1,
    palette: ['#4a3428','#7a5540','#a87c5f','#d9b48f','#f2ddc4','#fdf6ec','#7a9b76','#a3c29a','#cfe3c3','#e8a2b4','#f4c6d4','#d97b6c','#f2a65a','#f7d08a','#8a7bb8','#b8a9d9','#6b8cae','#a8c6dd','#5d4a3a','#e6dcc8'] },
  { id: 'horror', name: 'Pixel Horror', width: 96, height: 96, dither: 'atkinson', brush: 2,
    palette: ['#050505','#141414','#232323','#383838','#525252','#737373','#9c9c9c','#c9c9c9','#e8e8e0','#3a0d0d','#5c1414','#8c1f1f','#b82e2e','#d94a3a','#1a2418','#2e4030','#4a5c48','#6e7a5c','#a8a88a','#2b2118'] },
  { id: 'isometric', name: 'Isometric', width: 64, height: 64, dither: 'bayer', brush: 1,
    palette: ['#20303c','#35505e','#4a7080','#6b96a5','#93b8c4','#c2dbe3','#3a5c3a','#55804d','#7aa863','#a8cc8a','#8a6a45','#b08d5a','#d1b183','#a85751','#c97b6e','#e3a894','#5a5a6e','#7d7d94','#a8a8bc','#e8e4d8'] },
  { id: 'topdown-rpg', name: 'Top-down RPG', width: 64, height: 64, dither: 'bayer', brush: 1,
    palette: ['#2e4a2e','#3f6b3a','#57914d','#7ab86b','#a8d98a','#d9e8a8','#8a6a45','#b08d5a','#d1b183','#6b4a2e','#4a708b','#6b96b5','#a8c6dd','#b5543c','#d97b5c','#e8b48a','#f2e2c4','#5a4a3a','#8a7a63','#3a3a44'] },
  { id: 'platformer', name: 'Platformer', width: 48, height: 48, dither: 'bayer', brush: 1,
    palette: ['#1a2a4a','#2e4a7a','#3e7cb1','#6fb3e0','#a8dcf0','#f7f3e9','#2e6b3a','#4a9b57','#7ac74f','#b8e986','#8a5a2b','#b87a45','#e0aa6e','#c94a4a','#e87a6e','#f2b84b','#f7d774','#7a4a8c','#a87bc8','#3a3a44'] },
  { id: 'tactical-rpg', name: 'Tactical RPG', width: 64, height: 64, dither: 'bayer', brush: 1,
    palette: ['#232a35','#35424f','#4a5c6e','#6b8296','#93a8b8','#c2d1db','#3a4a35','#55694d','#7a8f6b','#a8bc93','#6e5540','#8f7355','#b89a73','#7a3a3a','#9c554d','#c07a6b','#4a3a5c','#6b5580','#9380a8','#e0d8c8'] },
  { id: 'snes', name: 'SNES-inspired', width: 64, height: 64, dither: 'bayer', brush: 1,
    palette: ['#181425','#262b44','#3a4466','#5a6988','#8b9bb4','#c0cbdc','#ffffff','#2ce8f5','#0099db','#1e1e8c','#b55088','#f6757a','#e8b796','#c28569','#733e39','#3e2731','#a22633','#e43b44','#f77622','#feae34','#fee761','#63c74d','#3e8948','#265c42','#124e89','#0099db','#2ce8f5','#ffffff'] },
  { id: 'gba', name: 'GBA-inspired', width: 48, height: 48, dither: 'bayer', brush: 1,
    palette: ['#0f380f','#306230','#8bac0f','#9bbc0f','#e0f8d0','#203878','#3468c8','#68a8e8','#b8d8f8','#f8e8b0','#e8b850','#c87830','#883818','#f0a8a8','#d85868','#983050','#683868','#a868a8','#d8b8e0','#f8f0e0'] },
  { id: 'arcade', name: 'Arcade', width: 64, height: 64, dither: 'none', brush: 1,
    palette: ['#000000','#ffffff','#ff004d','#ff77a8','#ffccaa','#ffa300','#ffec27','#00e436','#008751','#29adff','#83769c','#ff77a8','#7e2553','#ab5236','#5f574f','#c2c3c7','#fff1e8','#1d2b53','#7e2553','#008751'] },
  { id: 'cinematic', name: 'Cinematic', width: 256, height: 144, dither: 'floyd', brush: 2,
    palette: ['#0b0e14','#1a202c','#2d3748','#4a5568','#718096','#a0aec0','#e2e8f0','#744210','#975a16','#b7791f','#d69e2e','#ecc94b','#276749','#2f855a','#48bb78','#9ae6b4','#2a4365','#2c5282','#4299e1','#90cdf4','#702459','#97266d','#d53f8c','#fbb6ce'] },
  { id: 'realistic', name: 'Realistic', width: 192, height: 192, dither: 'floyd', brush: 3,
    palette: ['#17130f','#2e2620','#453a30','#5f5044','#7d6a58','#9c8874','#bda992','#dccdb4','#f0e6d4','#3a2e28','#5c4636','#7d5f47','#a37f5f','#c4a07c','#2e3a2e','#47563f','#657556','#8a9a78','#b3bf9f','#2c3438','#46545c','#677985','#8fa3b0','#bccbd4','#6e3a34','#93534a','#b57a6e','#d4a294'] },
];
export function styleById(id) {
  return STYLES.find((s) => s.id === id) || STYLES[1];
}

// ---- Núcleo de cores estendido (parse/format, HSV/HSL, rampas,
// harmonias, contraste WCAG e simulação de daltonismo) ----
// Compatibilidade: hexToRgb continua aceitando só #rrggbb e
// normalizeHex continua devolvendo #rrggbb (ou null). Chamadores
// existentes (paleta do projeto, shadeBuffer, cinematic, library)
// passam o resultado de normalizeHex para hexToRgb, então preservar
// alpha ali quebraria esses fluxos. Alpha é tratado pelo par
// parseColor/formatHex abaixo.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clamp255 = (v) => clamp(Math.round(v), 0, 255);
const wrapHue = (h) => ((h % 360) + 360) % 360;

/**
 * Faz parse de uma cor CSS para {r,g,b,a} (0–255).
 * Aceita #rgb, #rgba, #rrggbb, #rrggbbaa (o '#' é opcional, como em
 * hexToRgb), rgb()/rgba() (componentes 0–255 ou %, alpha 0–1 ou %)
 * e hsl()/hsla() (hue em graus, ou com sufixo deg/turn/rad;
 * saturação/luminosidade em % — número puro é lido como %).
 * Também aceita a sintaxe moderna com espaços: rgb(255 0 0 / 50%).
 * Valores fora da faixa são limitados (clamp), como no CSS.
 * Retorna null se a entrada for inválida.
 */
export function parseColor(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim().toLowerCase();
  if (!s) return null;

  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hex) {
    let d = hex[1];
    if (d.length <= 4) d = [...d].map((c) => c + c).join('');
    const n = parseInt(d, 16);
    return d.length === 8
      ? { r: (n >>> 24) & 255, g: (n >>> 16) & 255, b: (n >>> 8) & 255, a: n & 255 }
      : { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 };
  }

  const fn = /^(rgba?|hsla?)\((.+)\)$/.exec(s);
  if (!fn) return null;
  const inner = fn[2].trim();
  const parts = (inner.includes(',')
    ? inner.split(',')
    : inner.replace('/', ' ').split(/\s+/)).map((p) => p.trim()).filter(Boolean);
  if (parts.length !== 3 && parts.length !== 4) return null;

  const num = (tok) => {
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(%|deg|turn|rad)?$/.exec(tok);
    return m ? { value: parseFloat(m[1]), unit: m[2] || '' } : null;
  };
  const alphaOf = (tok) => {
    if (tok === undefined) return 255;
    const t = num(tok);
    if (!t || (t.unit && t.unit !== '%')) return null;
    return clamp255((t.unit === '%' ? t.value / 100 : t.value) * 255);
  };
  const a = alphaOf(parts[3]);
  if (a === null) return null;

  if (fn[1].startsWith('rgb')) {
    const rgb = parts.slice(0, 3).map((tok) => {
      const t = num(tok);
      if (!t || (t.unit && t.unit !== '%')) return null;
      return clamp255(t.unit === '%' ? (t.value / 100) * 255 : t.value);
    });
    return rgb.includes(null) ? null : { r: rgb[0], g: rgb[1], b: rgb[2], a };
  }

  // hsl()/hsla()
  const hTok = num(parts[0]);
  const sTok = num(parts[1]);
  const lTok = num(parts[2]);
  if (!hTok || !sTok || !lTok) return null;
  if (sTok.unit && sTok.unit !== '%') return null;
  if (lTok.unit && lTok.unit !== '%') return null;
  let h = hTok.value;
  if (hTok.unit === 'turn') h *= 360;
  else if (hTok.unit === 'rad') h *= 180 / Math.PI;
  else if (hTok.unit === '%') return null;
  const [r, g, b] = hslToRgb(h, clamp(sTok.value, 0, 100) / 100, clamp(lTok.value, 0, 100) / 100);
  return { r, g, b, a };
}

/**
 * Formata {r,g,b,a} como '#rrggbb' (a=255 ou ausente) ou
 * '#rrggbbaa', sempre em minúsculas. Retorna null se inválido.
 */
export function formatHex(color) {
  if (!color || typeof color !== 'object') return null;
  const { r, g, b, a = 255 } = color;
  if (![r, g, b, a].every(Number.isFinite)) return null;
  const base = rgbToHex(r, g, b);
  const alpha = clamp255(a);
  return alpha === 255 ? base : base + alpha.toString(16).padStart(2, '0');
}

// ---- HSV / HSL (h: 0–360, s/v/l: 0–1) ----
export function rgbToHsv(r, g, b) {
  const rn = clamp(r, 0, 255) / 255, gn = clamp(g, 0, 255) / 255, bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  return { h: wrapHue(h), s: max === 0 ? 0 : d / max, v: max };
}
export function hsvToRgb(h, s, v) {
  const hn = wrapHue(h), sn = clamp(s, 0, 1), vn = clamp(v, 0, 1);
  const c = vn * sn, x = c * (1 - Math.abs(((hn / 60) % 2) - 1)), m = vn - c;
  const seg = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(hn / 60) % 6];
  return seg.map((ch) => clamp255((ch + m) * 255));
}
export function rgbToHsl(r, g, b) {
  const rn = clamp(r, 0, 255) / 255, gn = clamp(g, 0, 255) / 255, bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn), d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  if (d > 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { h: wrapHue(h), s: clamp(s, 0, 1), l };
}
export function hslToRgb(h, s, l) {
  const hn = wrapHue(h), sn = clamp(s, 0, 1), ln = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1)), m = ln - c / 2;
  const seg = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(hn / 60) % 6];
  return seg.map((ch) => clamp255((ch + m) * 255));
}

// Cor válida (qualquer formato de parseColor) ou erro explícito —
// mesmo comportamento do colorRamp de transform.js.
function requireColor(hex, fnName) {
  const c = parseColor(hex);
  if (!c) throw new Error(`${fnName}: cor inválida "${hex}" (use #rrggbb).`);
  return c;
}
const hslOf = (hex, fnName) => {
  const { r, g, b } = requireColor(hex, fnName);
  return { ...rgbToHsl(r, g, b), base: rgbToHex(r, g, b) };
};
const rotateHue = (hex, degrees, fnName) => {
  const { h, s, l } = hslOf(hex, fnName);
  return rgbToHex(...hslToRgb(h + degrees, s, l));
};

/**
 * Rampa de sombreamento clara → escura com `steps` tons.
 * Com steps ímpar, a cor base fica exatamente no meio.
 * Hue shifting (padrão ligado): a luz puxa o matiz para o amarelo
 * (60°) e a sombra para o azul-violeta (255°), no máximo
 * `opts.hueShift` graus nas pontas (padrão 20; false desliga,
 * true usa o padrão). A luz também dessatura um pouco e a sombra
 * satura um pouco, como em rampas de pixel art.
 * Nota: difere do colorRamp de transform.js (escura → clara, sem
 * hue shifting), que continua existindo para o shadeBuffer.
 */
export function colorRamp(hex, steps = 7, opts = {}) {
  const { h, s, l, base } = hslOf(hex, 'colorRamp');
  const n = clamp(Math.round(steps) || 1, 1, 64);
  if (n === 1) return [base];
  const maxShift = opts.hueShift === false ? 0
    : (typeof opts.hueShift === 'number' && Number.isFinite(opts.hueShift)
      ? clamp(opts.hueShift, 0, 90) : 20);
  const lightSpan = clamp(0.94 - l, 0.08, 0.38);
  const darkSpan = clamp(l - 0.06, 0.08, 0.36);

  // Direção do deslocamento: luz vai para o amarelo pelo caminho
  // "quente" (azul clareia para ciano, roxo para magenta); sombra
  // vai para o azul-violeta (vermelho escurece para roxo, amarelo
  // para oliva/verde). O deslocamento nunca passa do alvo.
  const shiftedHue = (u) => {
    if (!maxShift || u === 0 || s === 0) return h;
    const light = u < 0;
    const target = light ? 60 : 255;
    const dir = light
      ? (h > 60 && h <= 240 ? -1 : 1)
      : (h >= 15 && h <= 255 ? 1 : -1);
    const dist = dir > 0 ? wrapHue(target - h) : wrapHue(h - target);
    return h + dir * Math.min(maxShift * Math.abs(u), dist);
  };

  return Array.from({ length: n }, (_, i) => {
    const u = (i - (n - 1) / 2) / ((n - 1) / 2); // -1 (luz) … +1 (sombra)
    if (u === 0) return base;
    const lightness = clamp(l + (u < 0 ? -u * lightSpan : -u * darkSpan), 0.02, 0.98);
    const saturation = clamp(s * (u < 0 ? 1 - 0.28 * -u : 1 + 0.18 * u), 0, 1);
    return rgbToHex(...hslToRgb(shiftedHue(u), saturation, lightness));
  });
}

/**
 * Harmonias clássicas a partir da cor base (sempre incluída),
 * mantendo saturação e luminosidade e girando o matiz:
 * complementar (+180°), análoga (±30°), tríade (+120°/+240°),
 * tétrade quadrada (+90°/+180°/+270°) e monocromática
 * (5 tons claro → escuro, sem hue shifting).
 */
export function harmonies(hex) {
  const { base } = hslOf(hex, 'harmonies');
  const rot = (deg) => rotateHue(base, deg, 'harmonies');
  return {
    complementar: [base, rot(180)],
    analoga: [rot(-30), base, rot(30)],
    triade: [base, rot(120), rot(240)],
    tetrade: [base, rot(90), rot(180), rot(270)],
    monocromatica: colorRamp(base, 5, { hueShift: false }),
  };
}

/** Mistura duas cores em sRGB; t=0 devolve A, t=1 devolve B. */
export function mixColors(hexA, hexB, t = 0.5) {
  const a = requireColor(hexA, 'mixColors');
  const b = requireColor(hexB, 'mixColors');
  const k = clamp(Number.isFinite(t) ? t : 0.5, 0, 1);
  return rgbToHex(
    a.r + (b.r - a.r) * k,
    a.g + (b.g - a.g) * k,
    a.b + (b.b - a.b) * k,
  );
}

/** `steps` paradas de gradiente de A até B (pontas exatas). */
export function gradientStops(hexA, hexB, steps = 5) {
  const n = clamp(Math.round(steps) || 1, 1, 256);
  if (n === 1) return [mixColors(hexA, hexB, 0)];
  return Array.from({ length: n }, (_, i) => mixColors(hexA, hexB, i / (n - 1)));
}

// ---- Contraste WCAG 2.x ----
/** Luminância relativa WCAG (0–1) de canais 0–255. */
export function relativeLuminance(r, g, b) {
  const lin = (v) => {
    const c = clamp(v, 0, 255) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/** Razão de contraste WCAG entre duas cores (1 = igual, 21 = preto/branco). */
export function contrastRatio(hexA, hexB) {
  const a = requireColor(hexA, 'contrastRatio');
  const b = requireColor(hexB, 'contrastRatio');
  const la = relativeLuminance(a.r, a.g, a.b);
  const lb = relativeLuminance(b.r, b.g, b.b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

// ---- Simulação de daltonismo ----
// Matrizes de dicromacia (severidade 1.0) de Machado, Oliveira &
// Fernandes, "A Physiologically-based Model for Simulation of Color
// Vision Deficiency" (IEEE TVCG, 2009) — família dos modelos de
// Brettel, Viénot & Mollon (1997). Simplificação assumida: a matriz
// é aplicada direto nos canais sRGB (sem linearizar), como fazem as
// bibliotecas JS usuais; serve para conferir legibilidade, não como
// modelo fisiológico exato. As linhas somam 1, então cinza não muda.
const COLOR_BLIND_MATRICES = {
  protan: [ // protanopia (sem cones L / vermelho)
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [ // deuteranopia (sem cones M / verde)
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.011820, 0.042940, 0.968881],
  ],
  tritan: [ // tritanopia (sem cones S / azul)
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.303900],
  ],
};
const COLOR_BLIND_ALIASES = {
  protan: 'protan', protanopia: 'protan',
  deutan: 'deutan', deuteranopia: 'deutan',
  tritan: 'tritan', tritanopia: 'tritan',
};
/** Simula como a cor é vista com daltonismo: 'protan'|'deutan'|'tritan'. */
export function simulateColorBlindness(hex, type) {
  const key = COLOR_BLIND_ALIASES[String(type).toLowerCase()];
  if (!key) {
    throw new Error(`simulateColorBlindness: tipo inválido "${type}" (use protan|deutan|tritan).`);
  }
  const { r, g, b } = requireColor(hex, 'simulateColorBlindness');
  const m = COLOR_BLIND_MATRICES[key];
  return rgbToHex(
    m[0][0] * r + m[0][1] * g + m[0][2] * b,
    m[1][0] * r + m[1][1] * g + m[1][2] * b,
    m[2][0] * r + m[2][1] * g + m[2][2] * b,
  );
}
