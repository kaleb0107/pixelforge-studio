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
  const colors = list.map(normalizeHex).filter(Boolean);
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
