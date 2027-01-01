// Cores nomeadas CSS (CSS Color Module Level 4): as 148 cores com
// nome padrão em inglês, cada uma com nome em português.
// Módulo puro (sem DOM) — testável em Node.
// Formato de cada entrada: { name, pt, hex }.

import { parseColor } from './color.js';

// [nome CSS, nome em português, hex] — ordem alfabética do nome CSS,
// como na especificação. Hex repetido é normal (aqua=ciano,
// fuchsia=magenta e as grafias gray/grey); os nomes são únicos.
const TABLE = [
  ['aliceblue', 'azul-alice', '#f0f8ff'],
  ['antiquewhite', 'branco-antigo', '#faebd7'],
  ['aqua', 'água', '#00ffff'],
  ['aquamarine', 'água-marinha', '#7fffd4'],
  ['azure', 'celeste', '#f0ffff'],
  ['beige', 'bege', '#f5f5dc'],
  ['bisque', 'creme-rosado', '#ffe4c4'],
  ['black', 'preto', '#000000'],
  ['blanchedalmond', 'amêndoa-branqueada', '#ffebcd'],
  ['blue', 'azul', '#0000ff'],
  ['blueviolet', 'azul-violeta', '#8a2be2'],
  ['brown', 'marrom', '#a52a2a'],
  ['burlywood', 'madeira-clara', '#deb887'],
  ['cadetblue', 'azul-cadete', '#5f9ea0'],
  ['chartreuse', 'verde-chartreuse', '#7fff00'],
  ['chocolate', 'chocolate', '#d2691e'],
  ['coral', 'coral', '#ff7f50'],
  ['cornflowerblue', 'azul-centáurea', '#6495ed'],
  ['cornsilk', 'seda-de-milho', '#fff8dc'],
  ['crimson', 'carmesim', '#dc143c'],
  ['cyan', 'ciano', '#00ffff'],
  ['darkblue', 'azul-escuro', '#00008b'],
  ['darkcyan', 'ciano-escuro', '#008b8b'],
  ['darkgoldenrod', 'dourado-escuro', '#b8860b'],
  ['darkgray', 'cinza-escuro', '#a9a9a9'],
  ['darkgreen', 'verde-escuro', '#006400'],
  ['darkgrey', 'cinza-escuro', '#a9a9a9'],
  ['darkkhaki', 'cáqui-escuro', '#bdb76b'],
  ['darkmagenta', 'magenta-escuro', '#8b008b'],
  ['darkolivegreen', 'verde-oliva-escuro', '#556b2f'],
  ['darkorange', 'laranja-escuro', '#ff8c00'],
  ['darkorchid', 'orquídea-escura', '#9932cc'],
  ['darkred', 'vermelho-escuro', '#8b0000'],
  ['darksalmon', 'salmão-escuro', '#e9967a'],
  ['darkseagreen', 'verde-mar-escuro', '#8fbc8f'],
  ['darkslateblue', 'azul-ardósia-escuro', '#483d8b'],
  ['darkslategray', 'cinza-ardósia-escuro', '#2f4f4f'],
  ['darkslategrey', 'cinza-ardósia-escuro', '#2f4f4f'],
  ['darkturquoise', 'turquesa-escuro', '#00ced1'],
  ['darkviolet', 'violeta-escuro', '#9400d3'],
  ['deeppink', 'rosa-choque', '#ff1493'],
  ['deepskyblue', 'azul-céu-profundo', '#00bfff'],
  ['dimgray', 'cinza-fosco', '#696969'],
  ['dimgrey', 'cinza-fosco', '#696969'],
  ['dodgerblue', 'azul-dodger', '#1e90ff'],
  ['firebrick', 'vermelho-tijolo', '#b22222'],
  ['floralwhite', 'branco-floral', '#fffaf0'],
  ['forestgreen', 'verde-floresta', '#228b22'],
  ['fuchsia', 'fúcsia', '#ff00ff'],
  ['gainsboro', 'cinza-gainsboro', '#dcdcdc'],
  ['ghostwhite', 'branco-fantasma', '#f8f8ff'],
  ['gold', 'ouro', '#ffd700'],
  ['goldenrod', 'vara-dourada', '#daa520'],
  ['gray', 'cinza', '#808080'],
  ['green', 'verde', '#008000'],
  ['greenyellow', 'verde-amarelado', '#adff2f'],
  ['grey', 'cinza', '#808080'],
  ['honeydew', 'orvalho-de-mel', '#f0fff0'],
  ['hotpink', 'rosa-vivo', '#ff69b4'],
  ['indianred', 'vermelho-indiano', '#cd5c5c'],
  ['indigo', 'índigo', '#4b0082'],
  ['ivory', 'marfim', '#fffff0'],
  ['khaki', 'cáqui', '#f0e68c'],
  ['lavender', 'lavanda', '#e6e6fa'],
  ['lavenderblush', 'lavanda-rosada', '#fff0f5'],
  ['lawngreen', 'verde-grama', '#7cfc00'],
  ['lemonchiffon', 'chiffon-limão', '#fffacd'],
  ['lightblue', 'azul-claro', '#add8e6'],
  ['lightcoral', 'coral-claro', '#f08080'],
  ['lightcyan', 'ciano-claro', '#e0ffff'],
  ['lightgoldenrodyellow', 'amarelo-dourado-claro', '#fafad2'],
  ['lightgray', 'cinza-claro', '#d3d3d3'],
  ['lightgreen', 'verde-claro', '#90ee90'],
  ['lightgrey', 'cinza-claro', '#d3d3d3'],
  ['lightpink', 'rosa-claro', '#ffb6c1'],
  ['lightsalmon', 'salmão-claro', '#ffa07a'],
  ['lightseagreen', 'verde-mar-claro', '#20b2aa'],
  ['lightskyblue', 'azul-céu-claro', '#87cefa'],
  ['lightslategray', 'cinza-ardósia-claro', '#778899'],
  ['lightslategrey', 'cinza-ardósia-claro', '#778899'],
  ['lightsteelblue', 'azul-aço-claro', '#b0c4de'],
  ['lightyellow', 'amarelo-claro', '#ffffe0'],
  ['lime', 'lima', '#00ff00'],
  ['limegreen', 'verde-lima', '#32cd32'],
  ['linen', 'linho', '#faf0e6'],
  ['magenta', 'magenta', '#ff00ff'],
  ['maroon', 'bordô', '#800000'],
  ['mediumaquamarine', 'água-marinha-média', '#66cdaa'],
  ['mediumblue', 'azul-médio', '#0000cd'],
  ['mediumorchid', 'orquídea-média', '#ba55d3'],
  ['mediumpurple', 'roxo-médio', '#9370db'],
  ['mediumseagreen', 'verde-mar-médio', '#3cb371'],
  ['mediumslateblue', 'azul-ardósia-médio', '#7b68ee'],
  ['mediumspringgreen', 'verde-primavera-médio', '#00fa9a'],
  ['mediumturquoise', 'turquesa-médio', '#48d1cc'],
  ['mediumvioletred', 'vermelho-violeta-médio', '#c71585'],
  ['midnightblue', 'azul-meia-noite', '#191970'],
  ['mintcream', 'creme-de-menta', '#f5fffa'],
  ['mistyrose', 'rosa-nebuloso', '#ffe4e1'],
  ['moccasin', 'mocassim', '#ffe4b5'],
  ['navajowhite', 'branco-navajo', '#ffdead'],
  ['navy', 'azul-marinho', '#000080'],
  ['oldlace', 'renda-antiga', '#fdf5e6'],
  ['olive', 'oliva', '#808000'],
  ['olivedrab', 'oliva-fosco', '#6b8e23'],
  ['orange', 'laranja', '#ffa500'],
  ['orangered', 'vermelho-alaranjado', '#ff4500'],
  ['orchid', 'orquídea', '#da70d6'],
  ['palegoldenrod', 'dourado-pálido', '#eee8aa'],
  ['palegreen', 'verde-pálido', '#98fb98'],
  ['paleturquoise', 'turquesa-pálido', '#afeeee'],
  ['palevioletred', 'vermelho-violeta-pálido', '#db7093'],
  ['papayawhip', 'creme-de-mamão', '#ffefd5'],
  ['peachpuff', 'pêssego-claro', '#ffdab9'],
  ['peru', 'peru', '#cd853f'],
  ['pink', 'rosa', '#ffc0cb'],
  ['plum', 'ameixa', '#dda0dd'],
  ['powderblue', 'azul-pó', '#b0e0e6'],
  ['purple', 'roxo', '#800080'],
  ['rebeccapurple', 'roxo-rebecca', '#663399'],
  ['red', 'vermelho', '#ff0000'],
  ['rosybrown', 'marrom-rosado', '#bc8f8f'],
  ['royalblue', 'azul-real', '#4169e1'],
  ['saddlebrown', 'marrom-sela', '#8b4513'],
  ['salmon', 'salmão', '#fa8072'],
  ['sandybrown', 'marrom-areia', '#f4a460'],
  ['seagreen', 'verde-mar', '#2e8b57'],
  ['seashell', 'concha-do-mar', '#fff5ee'],
  ['sienna', 'siena', '#a0522d'],
  ['silver', 'prata', '#c0c0c0'],
  ['skyblue', 'azul-céu', '#87ceeb'],
  ['slateblue', 'azul-ardósia', '#6a5acd'],
  ['slategray', 'cinza-ardósia', '#708090'],
  ['slategrey', 'cinza-ardósia', '#708090'],
  ['snow', 'neve', '#fffafa'],
  ['springgreen', 'verde-primavera', '#00ff7f'],
  ['steelblue', 'azul-aço', '#4682b4'],
  ['tan', 'bronzeado', '#d2b48c'],
  ['teal', 'verde-azulado', '#008080'],
  ['thistle', 'cardo', '#d8bfd8'],
  ['tomato', 'tomate', '#ff6347'],
  ['turquoise', 'turquesa', '#40e0d0'],
  ['violet', 'violeta', '#ee82ee'],
  ['wheat', 'trigo', '#f5deb3'],
  ['white', 'branco', '#ffffff'],
  ['whitesmoke', 'branco-fumaça', '#f5f5f5'],
  ['yellow', 'amarelo', '#ffff00'],
  ['yellowgreen', 'amarelo-esverdeado', '#9acd32'],
];

export const NAMED_COLORS = TABLE.map(([name, pt, hex]) => ({ name, pt, hex }));

// Sem acento, sem caixa; hífen/espaço ignorados na comparação
// ("azul marinho" encontra "azul-marinho").
const fold = (s) => String(s ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const compact = (s) => fold(s).replace(/[-\s]+/g, '');

/**
 * Busca nas 148 cores nomeadas por nome em inglês, nome em
 * português ou hex (com ou sem '#'), ignorando acento e caixa.
 * Query vazia (ou só espaços) devolve todas.
 */
export function searchNamedColors(query) {
  const q = fold(query).trim();
  if (!q) return [...NAMED_COLORS];
  const qc = compact(q);
  const qHex = q.replace(/^#/, '');
  return NAMED_COLORS.filter((c) =>
    fold(c.name).includes(q)
    || fold(c.pt).includes(q)
    || compact(c.name).includes(qc)
    || compact(c.pt).includes(qc)
    || c.hex.slice(1).includes(qHex));
}

// sRGB → CIELAB (D65), para distância perceptual simples.
function toLab({ r, g, b }) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const LAB_TABLE = NAMED_COLORS.map((c) => toLab(parseColor(c.hex)));

/**
 * Cor nomeada mais próxima (distância euclidiana em CIELAB).
 * Aceita qualquer formato de parseColor; retorna null se inválido.
 * Em empate de hex (aqua/ciano etc.) vence a primeira da lista.
 */
export function nearestNamedColor(hex) {
  const c = parseColor(hex);
  if (!c) return null;
  const lab = toLab(c);
  let best = null, bestDist = Infinity;
  NAMED_COLORS.forEach((named, i) => {
    const d = (lab[0] - LAB_TABLE[i][0]) ** 2
      + (lab[1] - LAB_TABLE[i][1]) ** 2
      + (lab[2] - LAB_TABLE[i][2]) ** 2;
    if (d < bestDist) { bestDist = d; best = named; }
  });
  return best;
}
