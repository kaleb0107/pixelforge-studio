// Coleção de paletas prontas, além dos 20 presets de estilo (STYLES
// em color.js). Módulo puro (sem DOM) — testável em Node.
// Cada paleta: { id, name, category, colors: [hex...] }.
// Paletas famosas da comunidade/console levam o nome real (PICO-8,
// Sweetie-16 de GrafxKid, Endesga-32, DB16 de DawnBringer,
// Resurrect 64 resumida, Game Boy, NES, C64, ZX Spectrum, MSX, VGA);
// as demais são seleções próprias deste projeto. Rampas (pele,
// metais, monocromáticas) vão do claro (luz) ao escuro (sombra).

export const PALETTE_COLLECTIONS = [
  // ---- Consoles retrô ----
  { id: 'game-boy', name: 'Game Boy (4 tons)', category: 'Consoles retrô',
    colors: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'] },
  { id: 'game-boy-pocket', name: 'Game Boy Pocket (cinzas)', category: 'Consoles retrô',
    colors: ['#000000', '#4d4d4d', '#999999', '#ffffff'] },
  { id: 'nes-selecao', name: 'NES (seleção)', category: 'Consoles retrô',
    colors: ['#000000', '#fcfcfc', '#a4a4a4', '#3c3c3c', '#0078f8', '#0000fc', '#0000bc', '#3cbcfc', '#6888fc', '#b8b8f8', '#d82800', '#fc7460', '#fca044', '#fce0a8', '#00b800', '#005800', '#f8b800', '#7c0800', '#e45c10', '#0058f8'] },
  { id: 'c64', name: 'Commodore 64', category: 'Consoles retrô',
    colors: ['#000000', '#ffffff', '#883932', '#67b6bd', '#8b3f96', '#55a049', '#40318d', '#bfce72', '#8b5429', '#574200', '#b86962', '#505050', '#787878', '#94e089', '#7869c4', '#9f9f9f'] },
  { id: 'zx-spectrum', name: 'ZX Spectrum', category: 'Consoles retrô',
    colors: ['#000000', '#0000cd', '#cd0000', '#cd00cd', '#00cd00', '#00cdcd', '#cdcd00', '#cdcdcd', '#0000ff', '#ff0000', '#ff00ff', '#00ff00', '#00ffff', '#ffff00', '#ffffff'] },
  { id: 'msx', name: 'MSX (TMS9918)', category: 'Consoles retrô',
    colors: ['#000000', '#3eb849', '#74d07d', '#5955e0', '#8076f1', '#b95e51', '#65dbef', '#db6559', '#ff897d', '#ccc35e', '#ded087', '#3aa241', '#b766b5', '#cccccc', '#ffffff'] },
  { id: 'vga-16', name: 'VGA / MS-DOS 16', category: 'Consoles retrô',
    colors: ['#000000', '#0000aa', '#00aa00', '#00aaaa', '#aa0000', '#aa00aa', '#aa5500', '#aaaaaa', '#555555', '#5555ff', '#55ff55', '#55ffff', '#ff5555', '#ff55ff', '#ffff55', '#ffffff'] },

  // ---- Comunidade pixel art ----
  { id: 'pico-8', name: 'PICO-8', category: 'Comunidade pixel art',
    colors: ['#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa'] },
  { id: 'sweetie-16', name: 'Sweetie-16', category: 'Comunidade pixel art',
    colors: ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57'] },
  { id: 'endesga-32', name: 'Endesga-32', category: 'Comunidade pixel art',
    colors: ['#be4a2f', '#d77643', '#ead4aa', '#e4a672', '#b86f50', '#733e39', '#3e2731', '#a22633', '#e43b44', '#f77622', '#feae34', '#fee761', '#63c74d', '#3e8948', '#265c42', '#193c3e', '#124e89', '#0099db', '#2ce8f5', '#ffffff', '#c0cbdc', '#8b9bb4', '#5a6988', '#3a4466', '#262b44', '#181425', '#ff0044', '#68386c', '#b55088', '#f6757a', '#e8b796', '#c28569'] },
  { id: 'db16', name: 'DB16 (DawnBringer)', category: 'Comunidade pixel art',
    colors: ['#140c1c', '#442434', '#30346d', '#4e4a4e', '#854c30', '#346524', '#d04648', '#757161', '#597dce', '#d27d2c', '#8595a1', '#6daa2c', '#d2aa99', '#6dc2ca', '#dad45e', '#deeed6'] },
  { id: 'resurrect-64-resumo', name: 'Resurrect 64 (resumo)', category: 'Comunidade pixel art',
    colors: ['#2e222f', '#3e3546', '#625565', '#966c6c', '#ab947a', '#694f62', '#7f708a', '#9babb2', '#c7dcd0', '#ffffff', '#6e2727', '#b33831', '#ea4f36', '#f57d4a', '#ae2334', '#e83b3b', '#fb6b1d', '#f79617', '#f9c22b', '#7a3045', '#9e4539', '#cd683d', '#e6904e', '#fbb954', '#4c3e24', '#676633', '#a2a947', '#d5e04e', '#fbff86', '#165a4c', '#239063', '#1ebc73'] },

  // ---- Natureza ----
  { id: 'floresta', name: 'Floresta', category: 'Natureza',
    colors: ['#14261a', '#1e3a24', '#2d5a34', '#3f7d44', '#5da85c', '#8fce7a', '#c4e8a8', '#5c4033', '#8a6242', '#d9c49a'] },
  { id: 'oceano-profundo', name: 'Oceano profundo', category: 'Natureza',
    colors: ['#02141f', '#062a3d', '#0a4258', '#0f6180', '#17809e', '#2ba3b8', '#5fc9c9', '#a8e6dd', '#e6fff8'] },
  { id: 'deserto', name: 'Deserto', category: 'Natureza',
    colors: ['#7a4a21', '#a86a32', '#c98d4b', '#e0aa63', '#f0c987', '#f7e0ae', '#fff3d6', '#b5542d', '#8c6a4a', '#5e4630'] },
  { id: 'outono', name: 'Outono', category: 'Natureza',
    colors: ['#4a2410', '#7a3418', '#a84e1f', '#cc6b26', '#e8933a', '#f2b84b', '#b83a2e', '#7a2e35', '#8a6d2f', '#5c4a1f'] },
  { id: 'primavera', name: 'Primavera', category: 'Natureza',
    colors: ['#f7c8d8', '#f49ac1', '#e86a9e', '#a8d98a', '#6fbf73', '#3f9e63', '#fff3b0', '#f9dc5c', '#b8e6f0', '#7ac7e0'] },
  { id: 'vulcao', name: 'Vulcão', category: 'Natureza',
    colors: ['#120a0a', '#2b1414', '#4a1f1a', '#73261c', '#a63a22', '#d95d28', '#f2852e', '#ffb84d', '#ffe08a', '#3a3a40', '#6e6e78'] },
  { id: 'gelo-artico', name: 'Gelo ártico', category: 'Natureza',
    colors: ['#0e2a3d', '#1d4a63', '#2e6e8e', '#4a96b8', '#74bcd9', '#a3d9ec', '#d6f0f8', '#ffffff', '#b8c9d9', '#7a93a8'] },
  { id: 'por-do-sol', name: 'Pôr do sol', category: 'Natureza',
    colors: ['#2b1055', '#5c2a6e', '#93356b', '#c94f6d', '#ee7b5f', '#f7a65c', '#fcd27a', '#fff0b3'] },
  { id: 'recife-de-coral', name: 'Recife de coral', category: 'Natureza',
    colors: ['#073b4c', '#118ab2', '#06d6a0', '#ffd166', '#ef476f', '#f78c6b', '#9b5de5', '#00f5d4', '#f1fa8c'] },
  { id: 'ceu-de-chuva', name: 'Céu de chuva', category: 'Natureza',
    colors: ['#2e3440', '#3b4252', '#4c566a', '#5e6b80', '#7a8799', '#9aa7b8', '#c3ccd6', '#e5e9f0', '#88a0a8'] },
  { id: 'savana', name: 'Savana', category: 'Natureza',
    colors: ['#5c4a1f', '#8a6d2f', '#b8933f', '#d9b45c', '#eed488', '#f7eec2', '#7a7a3a', '#a8a85c', '#8a5a33', '#4a3a22'] },
  { id: 'ceu-noturno', name: 'Céu noturno', category: 'Natureza',
    colors: ['#050510', '#0d0d26', '#1a1a40', '#2a2a5e', '#3d3d80', '#5a5aa8', '#8a8ac9', '#c9c9e8', '#f7f3c9', '#ffffff'] },

  // ---- Tons de pele (luz → sombra) ----
  { id: 'tons-de-pele', name: 'Tons de pele (geral)', category: 'Tons de pele',
    colors: ['#ffe9d6', '#ffdfc4', '#f1c27d', '#e0ac69', '#c68642', '#a9713d', '#8d5524', '#6f4423', '#54331a', '#3b2312'] },
  { id: 'pele-clara', name: 'Pele clara', category: 'Tons de pele',
    colors: ['#fff1e0', '#ffe3c2', '#f7cfa5', '#edb98a', '#d99e6b', '#b57a4e', '#8a5a38'] },
  { id: 'pele-media', name: 'Pele média', category: 'Tons de pele',
    colors: ['#f7d7b5', '#eec39a', '#dda06f', '#c07f4a', '#9c6136', '#74451f', '#4f2d14'] },
  { id: 'pele-escura', name: 'Pele escura', category: 'Tons de pele',
    colors: ['#e8b07d', '#c98a52', '#a96a38', '#8a5527', '#6b3d1a', '#4a2810', '#2e1808'] },
  { id: 'pele-profunda', name: 'Pele profunda', category: 'Tons de pele',
    colors: ['#b57a4e', '#96603a', '#74451f', '#5c3517', '#40220d', '#281407', '#170b03'] },

  // ---- Metais (brilho → sombra) ----
  { id: 'ouro', name: 'Ouro', category: 'Metais',
    colors: ['#fff6c9', '#ffe98a', '#ffd94d', '#f2b824', '#d9930d', '#b06f08', '#7a4a05'] },
  { id: 'prata', name: 'Prata', category: 'Metais',
    colors: ['#ffffff', '#eef1f4', '#d6dce2', '#b4bec9', '#8a96a5', '#5f6b7a', '#39424e'] },
  { id: 'cobre', name: 'Cobre', category: 'Metais',
    colors: ['#ffd9c2', '#f7b48a', '#e88a5c', '#d96a3d', '#b84e28', '#8a3718', '#5c2210'] },
  { id: 'bronze', name: 'Bronze', category: 'Metais',
    colors: ['#f2d5a0', '#e0b06e', '#c68f45', '#a66f2e', '#7f5220', '#573613', '#36220c'] },

  // ---- Neon ----
  { id: 'neon-cyberpunk', name: 'Neon cyberpunk', category: 'Neon',
    colors: ['#0d0221', '#ff0055', '#ff3860', '#ff9e00', '#fee440', '#00ff88', '#00f5d4', '#00bbf9', '#9b5de5', '#f15bb5'] },
  { id: 'neon-vaporwave', name: 'Neon vaporwave', category: 'Neon',
    colors: ['#2b0f54', '#7209b7', '#b5179e', '#f72585', '#ff8fab', '#4cc9f0', '#4361ee', '#3a0ca3'] },
  { id: 'neon-arcade', name: 'Neon arcade', category: 'Neon',
    colors: ['#12002e', '#ff2079', '#ff6b35', '#f7c548', '#2ee66b', '#00c2ff', '#7b2ff7', '#f8f7ff'] },

  // ---- Pastel ----
  { id: 'pastel-doce', name: 'Pastel doce', category: 'Pastel',
    colors: ['#ffd6e8', '#ffc2d4', '#ffe5c2', '#fff3b0', '#d8f3dc', '#b7e4c7', '#c2e7f7', '#d0c2f7'] },
  { id: 'pastel-lavanda', name: 'Pastel lavanda', category: 'Pastel',
    colors: ['#f2e6ff', '#e6e6fa', '#d8c7f0', '#c3a6e8', '#a98fd9', '#b8a9d9', '#8a76c2'] },
  { id: 'pastel-menta', name: 'Pastel menta', category: 'Pastel',
    colors: ['#e0fff4', '#c2f7e0', '#9fe8c9', '#74d9b0', '#4fc294', '#2ea87a', '#fff7cc'] },

  // ---- Terra e fogo ----
  { id: 'tons-terrosos', name: 'Tons terrosos', category: 'Terra e fogo',
    colors: ['#3b2a1e', '#5c4033', '#7a5540', '#9c7355', '#b8936b', '#d1b183', '#e8d3ae', '#6b7a4a'] },
  { id: 'terracota', name: 'Terracota', category: 'Terra e fogo',
    colors: ['#5c2e1f', '#8a4630', '#b45f41', '#cc7a54', '#e09a72', '#f0c09c', '#7a6a53'] },
  { id: 'areia-e-pedra', name: 'Areia e pedra', category: 'Terra e fogo',
    colors: ['#4a4238', '#6e6255', '#93846f', '#b8a88a', '#d9c9a3', '#efe3c2', '#8a8a8a', '#5c5c5c'] },
  { id: 'fogo', name: 'Fogo', category: 'Terra e fogo',
    colors: ['#2b0a00', '#5c1400', '#8c2403', '#bf3f0a', '#e85d04', '#f48c06', '#faa307', '#ffba08', '#ffe08a'] },
  { id: 'lava-e-brasa', name: 'Lava e brasa', category: 'Terra e fogo',
    colors: ['#12060a', '#2b0f14', '#4a1420', '#73222e', '#a63d40', '#d95d39', '#f2852e', '#ffb84d', '#6e6e78'] },

  // ---- Doces ----
  { id: 'candy', name: 'Candy', category: 'Doces',
    colors: ['#c9184a', '#fb6f92', '#ff5d8f', '#ff8fab', '#ffc2d4', '#ffe5ec', '#fff0f3'] },
  { id: 'chiclete', name: 'Chiclete', category: 'Doces',
    colors: ['#ff70a6', '#ff9770', '#ffd670', '#e9ff70', '#70d6ff', '#b388ff'] },
  { id: 'sorvete', name: 'Sorvete', category: 'Doces',
    colors: ['#fff1e6', '#ffd6ba', '#f7c8a0', '#c68b59', '#8a5a33', '#f9a8c9', '#a8d8b9', '#8ecae6'] },

  // ---- Monocromáticas (claro → escuro) ----
  { id: 'mono-azul', name: 'Monocromática azul', category: 'Monocromáticas',
    colors: ['#e3f2fd', '#bbdefb', '#90caf9', '#64b5f6', '#42a5f5', '#1e88e5', '#1565c0', '#0d47a1'] },
  { id: 'mono-verde', name: 'Monocromática verde', category: 'Monocromáticas',
    colors: ['#e8f5e9', '#c8e6c9', '#a5d6a7', '#81c784', '#66bb6a', '#43a047', '#2e7d32', '#1b5e20'] },
  { id: 'mono-vermelho', name: 'Monocromática vermelha', category: 'Monocromáticas',
    colors: ['#ffebee', '#ffcdd2', '#ef9a9a', '#e57373', '#ef5350', '#e53935', '#c62828', '#b71c1c'] },
  { id: 'mono-roxo', name: 'Monocromática roxa', category: 'Monocromáticas',
    colors: ['#f3e5f5', '#e1bee7', '#ce93d8', '#ba68c8', '#ab47bc', '#8e24aa', '#6a1b9a', '#4a148c'] },
  { id: 'mono-laranja', name: 'Monocromática laranja', category: 'Monocromáticas',
    colors: ['#fff3e0', '#ffe0b2', '#ffcc80', '#ffb74d', '#ffa726', '#fb8c00', '#ef6c00', '#e65100'] },
  { id: 'mono-cinza', name: 'Monocromática cinza', category: 'Monocromáticas',
    colors: ['#fafafa', '#eeeeee', '#e0e0e0', '#bdbdbd', '#9e9e9e', '#757575', '#616161', '#424242', '#212121'] },

  // ---- Diversas ----
  { id: 'bandeira-brasil', name: 'Bandeira do Brasil', category: 'Diversas',
    colors: ['#009c3b', '#ffdf00', '#002776', '#ffffff'] },
  { id: 'arco-iris', name: 'Arco-íris', category: 'Diversas',
    colors: ['#e40303', '#ff8c00', '#ffed00', '#008026', '#004dff', '#750787'] },
  { id: 'halloween', name: 'Halloween', category: 'Diversas',
    colors: ['#12071f', '#2b1055', '#f2852e', '#e85d04', '#7ac74f', '#3f7d44', '#e8e0d0', '#8c1f1f'] },
  { id: 'natal', name: 'Natal', category: 'Diversas',
    colors: ['#14532d', '#1e7a3c', '#2ea84f', '#b91c1c', '#dc2626', '#f7c948', '#fff7e0', '#8a5a33'] },
  { id: 'cafe', name: 'Café', category: 'Diversas',
    colors: ['#2b1a12', '#4a2c1a', '#6f4423', '#8a5a33', '#a87c5f', '#c9a37e', '#e6d3b3', '#f7ecd9'] },
];

export const PALETTE_CATEGORIES = [...new Set(PALETTE_COLLECTIONS.map((p) => p.category))];

const fold = (s) => String(s ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Busca paletas por nome, categoria, id ou hex de alguma cor,
 * ignorando acento e caixa. Query vazia devolve todas.
 */
export function searchPalettes(query) {
  const q = fold(query).trim();
  if (!q) return [...PALETTE_COLLECTIONS];
  const qHex = q.replace(/^#/, '');
  return PALETTE_COLLECTIONS.filter((p) =>
    fold(p.name).includes(q)
    || fold(p.category).includes(q)
    || fold(p.id).includes(q)
    || p.colors.some((c) => c.slice(1).includes(qHex)));
}
