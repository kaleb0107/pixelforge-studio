import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hexToRgb, rgbToHex, normalizeHex, STYLES, styleById,
  parseColor, formatHex, rgbToHsv, hsvToRgb, rgbToHsl, hslToRgb,
  colorRamp, harmonies, mixColors, gradientStops,
  contrastRatio, relativeLuminance, simulateColorBlindness, parsePaletteJSON,
} from '../js/core/color.js';
import { NAMED_COLORS, searchNamedColors, nearestNamedColor } from '../js/core/color-names.js';
import { PALETTE_COLLECTIONS, PALETTE_CATEGORIES, searchPalettes } from '../js/core/palettes.js';

const hueOf = (hex) => rgbToHsl(...hexToRgb(hex)).h;
const lumOf = (hex) => relativeLuminance(...hexToRgb(hex));
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, msg || `${a} ≈ ${b} (±${tol})`);

// ---------- parseColor / formatHex ----------

test('parseColor aceita #rgb, #rgba, #rrggbb e #rrggbbaa', () => {
  assert.deepEqual(parseColor('#f00'), { r: 255, g: 0, b: 0, a: 255 });
  assert.deepEqual(parseColor('#f008'), { r: 255, g: 0, b: 0, a: 136 });
  assert.deepEqual(parseColor('#1e88e5'), { r: 30, g: 136, b: 229, a: 255 });
  assert.deepEqual(parseColor('#ff000080'), { r: 255, g: 0, b: 0, a: 128 });
  assert.deepEqual(parseColor('  #FF8800 '), { r: 255, g: 136, b: 0, a: 255 });
});

test('parseColor aceita rgb()/rgba() com alpha 0–1, % e sintaxe de espaços', () => {
  assert.deepEqual(parseColor('rgb(255, 136, 0)'), { r: 255, g: 136, b: 0, a: 255 });
  assert.deepEqual(parseColor('rgba(255, 0, 0, 0.5)'), { r: 255, g: 0, b: 0, a: 128 });
  assert.deepEqual(parseColor('rgba(100%, 0%, 0%, 50%)'), { r: 255, g: 0, b: 0, a: 128 });
  assert.deepEqual(parseColor('rgb(255 0 0 / 50%)'), { r: 255, g: 0, b: 0, a: 128 });
  // Fora da faixa limita (clamp), como no CSS.
  assert.deepEqual(parseColor('rgb(300, -5, 0)'), { r: 255, g: 0, b: 0, a: 255 });
});

test('parseColor aceita hsl()/hsla() e hue com turn/deg', () => {
  assert.deepEqual(parseColor('hsl(0, 100%, 50%)'), { r: 255, g: 0, b: 0, a: 255 });
  assert.deepEqual(parseColor('hsl(120, 100%, 25%)'), { r: 0, g: 128, b: 0, a: 255 });
  assert.deepEqual(parseColor('hsla(240, 100%, 50%, 0.25)'), { r: 0, g: 0, b: 255, a: 64 });
  assert.deepEqual(parseColor('hsl(0.5turn, 100%, 50%)'), { r: 0, g: 255, b: 255, a: 255 });
  assert.deepEqual(parseColor('hsl(-120deg, 100%, 50%)'), { r: 0, g: 0, b: 255, a: 255 });
});

test('parseColor devolve null para inválidos', () => {
  for (const bad of ['', '   ', 'vermelho', '#12345', '#gggggg', 'rgb(1,2)',
    'rgb(a,b,c)', 'hsl(x, y, z)', 'rgba(1,2,3,4,5)', null, undefined, 42, {}]) {
    assert.equal(parseColor(bad), null, JSON.stringify(bad));
  }
});

test('formatHex omite alpha opaco, inclui translúcido, minúsculas', () => {
  assert.equal(formatHex({ r: 255, g: 136, b: 0 }), '#ff8800');
  assert.equal(formatHex({ r: 255, g: 136, b: 0, a: 255 }), '#ff8800');
  assert.equal(formatHex({ r: 255, g: 0, b: 0, a: 128 }), '#ff000080');
  assert.equal(formatHex({ r: 0, g: 0, b: 0, a: 0 }), '#00000000');
  assert.equal(formatHex(null), null);
  assert.equal(formatHex({ r: 'x', g: 0, b: 0 }), null);
});

test('formatHex ∘ parseColor preserva cor e alpha', () => {
  for (const s of ['#1e88e5', '#ff000080', '#00000000', 'rgba(18, 52, 86, 0.75)']) {
    const c = parseColor(s);
    assert.deepEqual(parseColor(formatHex(c)), c, s);
  }
});

// ---------- HSV / HSL ----------

const SAMPLE_RGB = [];
for (const r of [0, 51, 128, 200, 255]) {
  for (const g of [0, 90, 170, 255]) {
    for (const b of [0, 33, 128, 255]) SAMPLE_RGB.push([r, g, b]);
  }
}

test('RGB → HSV → RGB ida-e-volta com tolerância ±1', () => {
  for (const [r, g, b] of SAMPLE_RGB) {
    const { h, s, v } = rgbToHsv(r, g, b);
    assert.ok(h >= 0 && h < 360 && s >= 0 && s <= 1 && v >= 0 && v <= 1);
    const back = hsvToRgb(h, s, v);
    back.forEach((ch, i) => near(ch, [r, g, b][i], 1, `hsv ${r},${g},${b}`));
  }
});

test('RGB → HSL → RGB ida-e-volta com tolerância ±1', () => {
  for (const [r, g, b] of SAMPLE_RGB) {
    const { h, s, l } = rgbToHsl(r, g, b);
    assert.ok(h >= 0 && h < 360 && s >= 0 && s <= 1 && l >= 0 && l <= 1);
    const back = hslToRgb(h, s, l);
    back.forEach((ch, i) => near(ch, [r, g, b][i], 1, `hsl ${r},${g},${b}`));
  }
});

test('HSV/HSL valores conhecidos e acromáticos', () => {
  assert.deepEqual(rgbToHsv(255, 0, 0), { h: 0, s: 1, v: 1 });
  assert.deepEqual(rgbToHsv(0, 0, 0), { h: 0, s: 0, v: 0 });
  assert.deepEqual(rgbToHsl(255, 255, 255), { h: 0, s: 0, l: 1 });
  const gray = rgbToHsl(128, 128, 128);
  assert.equal(gray.s, 0);
  near(gray.l, 128 / 255, 0.001);
  assert.deepEqual(hslToRgb(120, 1, 0.25), [0, 128, 0]);
  assert.deepEqual(hsvToRgb(240, 1, 1), [0, 0, 255]);
});

test('hsvToRgb/hslToRgb aceitam hue fora de 0–360 (wrap)', () => {
  assert.deepEqual(hsvToRgb(360, 1, 1), [255, 0, 0]);
  assert.deepEqual(hsvToRgb(-120, 1, 1), [0, 0, 255]);
  assert.deepEqual(hslToRgb(480, 1, 0.5), [0, 255, 0]);
});

test('hex → HSL → hex ida-e-volta', () => {
  for (const hex of ['#c0392b', '#2563eb', '#2f9e44', '#f2c200', '#808080', '#123456']) {
    const { h, s, l } = rgbToHsl(...hexToRgb(hex));
    const back = hexToRgb(rgbToHex(...hslToRgb(h, s, l)));
    back.forEach((ch, i) => near(ch, hexToRgb(hex)[i], 1, hex));
  }
});

// ---------- Rampas ----------

test('colorRamp: steps, base no meio (ímpar) e claro → escuro', () => {
  const ramp = colorRamp('#c0392b', 7);
  assert.equal(ramp.length, 7);
  assert.equal(ramp[3], '#c0392b');
  const lums = ramp.map(lumOf);
  for (let i = 1; i < lums.length; i++) {
    assert.ok(lums[i] < lums[i - 1], `luminância decrescente no passo ${i}`);
  }
  assert.equal(colorRamp('#c0392b').length, 7); // padrão
  assert.deepEqual(colorRamp('#c0392b', 1), ['#c0392b']);
  assert.equal(colorRamp('#c0392b', 6).length, 6);
  assert.throws(() => colorRamp('não-cor'), /cor inválida/);
});

test('colorRamp com hue shifting: luz puxa pro amarelo, sombra pro roxo/azul', () => {
  const base = hueOf('#c0392b'); // vermelho ~5,6°
  const ramp = colorRamp('#c0392b', 7);
  assert.ok(hueOf(ramp[0]) > base + 10, `luz ${hueOf(ramp[0])} > base ${base}`);
  assert.ok(hueOf(ramp[6]) > 320, `sombra ${hueOf(ramp[6])} no roxo`);
  const blueBase = hueOf('#2563eb'); // azul ~221°
  const blue = colorRamp('#2563eb', 7);
  assert.ok(hueOf(blue[0]) < blueBase - 10, 'luz do azul puxa pro ciano/amarelo');
  assert.ok(hueOf(blue[6]) > blueBase + 10, 'sombra do azul puxa pro violeta');
});

test('colorRamp com hueShift=false mantém o matiz; número controla a força', () => {
  const base = hueOf('#c0392b');
  for (const hex of colorRamp('#c0392b', 7, { hueShift: false })) {
    assert.ok(angDiff(hueOf(hex), base) <= 2, `${hex} mantém matiz`);
  }
  const strong = hueOf(colorRamp('#c0392b', 7, { hueShift: 40 })[0]);
  const normal = hueOf(colorRamp('#c0392b', 7)[0]);
  assert.ok(strong > normal + 10, 'hueShift maior desloca mais');
});

test('colorRamp de cinza continua cinza', () => {
  for (const hex of colorRamp('#808080', 5)) {
    const [r, g, b] = hexToRgb(hex);
    assert.equal(r, g);
    assert.equal(g, b);
  }
});

// ---------- Harmonias ----------

test('harmonies: contagens e base incluída em todas', () => {
  const h = harmonies('#e03131');
  assert.equal(h.complementar.length, 2);
  assert.equal(h.analoga.length, 3);
  assert.equal(h.triade.length, 3);
  assert.equal(h.tetrade.length, 4);
  assert.equal(h.monocromatica.length, 5);
  for (const list of Object.values(h)) assert.ok(list.includes('#e03131'));
  assert.throws(() => harmonies('xyz'), /cor inválida/);
});

test('harmonies: ângulos de matiz corretos', () => {
  const base = hueOf('#e03131'); // 0°
  const h = harmonies('#e03131');
  near(angDiff(hueOf(h.complementar[1]), base), 180, 2);
  near(angDiff(hueOf(h.analoga[0]), base), 30, 2);
  near(angDiff(hueOf(h.analoga[2]), base), 30, 2);
  near(angDiff(hueOf(h.triade[1]), base), 120, 2);
  near(angDiff(hueOf(h.triade[2]), base), 120, 2);
  near(angDiff(hueOf(h.tetrade[1]), base), 90, 2);
  near(angDiff(hueOf(h.tetrade[3]), base), 90, 2);
});

test('harmonies monocromática: mesmo matiz, claro → escuro', () => {
  const mono = harmonies('#2563eb').monocromatica;
  for (const hex of mono) assert.ok(angDiff(hueOf(hex), hueOf('#2563eb')) <= 3, hex);
  const lums = mono.map(lumOf);
  for (let i = 1; i < lums.length; i++) assert.ok(lums[i] < lums[i - 1]);
});

// ---------- Mistura / gradiente ----------

test('mixColors: extremos, meio e clamp de t', () => {
  assert.equal(mixColors('#ff0000', '#0000ff', 0), '#ff0000');
  assert.equal(mixColors('#ff0000', '#0000ff', 1), '#0000ff');
  assert.equal(mixColors('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixColors('#000000', '#ffffff'), '#808080'); // t padrão
  assert.equal(mixColors('#ff0000', '#0000ff', 5), '#0000ff');
  assert.equal(mixColors('#ff0000', '#0000ff', -1), '#ff0000');
  assert.throws(() => mixColors('#ff0000', 'nada'), /cor inválida/);
});

test('gradientStops: pontas exatas, contagem e meio', () => {
  const g = gradientStops('#000000', '#ffffff', 5);
  assert.deepEqual(g, ['#000000', '#404040', '#808080', '#bfbfbf', '#ffffff']);
  assert.deepEqual(gradientStops('#ff0000', '#0000ff', 1), ['#ff0000']);
  assert.equal(gradientStops('#ff0000', '#0000ff').length, 5);
});

// ---------- Contraste WCAG ----------

test('contrastRatio: preto/branco = 21, mesma cor = 1, simétrico', () => {
  near(contrastRatio('#000000', '#ffffff'), 21, 0.01);
  near(contrastRatio('#123456', '#123456'), 1, 0.0001);
  near(contrastRatio('#c0392b', '#ffffff'), contrastRatio('#ffffff', '#c0392b'), 1e-9);
});

test('contrastRatio: valores WCAG conhecidos (#767676 passa AA, #777777 não)', () => {
  near(contrastRatio('#767676', '#ffffff'), 4.54, 0.02);
  near(contrastRatio('#777777', '#ffffff'), 4.48, 0.02);
  assert.ok(contrastRatio('#767676', '#ffffff') >= 4.5);
  assert.ok(contrastRatio('#777777', '#ffffff') < 4.5);
});

test('relativeLuminance: preto 0, branco 1, ordem entre cinzas', () => {
  assert.equal(relativeLuminance(0, 0, 0), 0);
  near(relativeLuminance(255, 255, 255), 1, 1e-9);
  assert.ok(relativeLuminance(200, 200, 200) > relativeLuminance(100, 100, 100));
});

// ---------- Daltonismo ----------

test('simulateColorBlindness: vermelho muda muito no protan/deutan', () => {
  for (const type of ['protan', 'deutan']) {
    const sim = hexToRgb(simulateColorBlindness('#ff0000', type));
    const dist = Math.hypot(sim[0] - 255, sim[1], sim[2]);
    assert.ok(dist > 100, `${type}: vermelho simulado ${sim} longe do original`);
  }
  // Verde puro também muda no deutan; azul muda no tritan.
  assert.notEqual(simulateColorBlindness('#00ff00', 'deutan'), '#00ff00');
  assert.notEqual(simulateColorBlindness('#0000ff', 'tritan'), '#0000ff');
});

test('simulateColorBlindness: cinza praticamente não muda; tipo inválido lança', () => {
  for (const type of ['protan', 'deutan', 'tritan']) {
    assert.equal(simulateColorBlindness('#808080', type), '#808080');
    assert.equal(simulateColorBlindness('#ffffff', type), '#ffffff');
    assert.equal(simulateColorBlindness('#000000', type), '#000000');
  }
  assert.equal(
    simulateColorBlindness('#ff0000', 'protanopia'),
    simulateColorBlindness('#ff0000', 'protan'),
  );
  assert.throws(() => simulateColorBlindness('#ff0000', 'acromatopsia'), /tipo inválido/);
});

// ---------- Cores nomeadas ----------

test('NAMED_COLORS: 148 cores, nomes únicos, formato {name, pt, hex}', () => {
  assert.equal(NAMED_COLORS.length, 148);
  assert.equal(new Set(NAMED_COLORS.map((c) => c.name)).size, 148);
  for (const c of NAMED_COLORS) {
    assert.match(c.hex, /^#[0-9a-f]{6}$/, c.name);
    assert.ok(c.name && c.pt, c.name);
  }
});

test('NAMED_COLORS: valores CSS conhecidos', () => {
  const byName = Object.fromEntries(NAMED_COLORS.map((c) => [c.name, c]));
  assert.equal(byName.crimson.hex, '#dc143c');
  assert.equal(byName.crimson.pt, 'carmesim');
  assert.equal(byName.navy.hex, '#000080');
  assert.equal(byName.navy.pt, 'azul-marinho');
  assert.equal(byName.rebeccapurple.hex, '#663399');
  assert.equal(byName.red.pt, 'vermelho');
});

test('searchNamedColors: português com/sem acento e caixa', () => {
  const comAcento = searchNamedColors('salmão').map((c) => c.name);
  const semAcento = searchNamedColors('SALMAO').map((c) => c.name);
  assert.deepEqual(comAcento, semAcento);
  assert.ok(comAcento.includes('salmon'));
  assert.ok(searchNamedColors('vermelho').some((c) => c.name === 'red'));
  assert.ok(searchNamedColors('orquidea').some((c) => c.name === 'orchid'));
});

test('searchNamedColors: inglês, hex, espaço vs hífen, vazia e sem resultado', () => {
  assert.deepEqual(searchNamedColors('crimson').map((c) => c.name), ['crimson']);
  assert.ok(searchNamedColors('#dc143c').some((c) => c.name === 'crimson'));
  assert.ok(searchNamedColors('dc14').some((c) => c.name === 'crimson'));
  assert.deepEqual(searchNamedColors('azul marinho').map((c) => c.name), ['navy']);
  assert.equal(searchNamedColors('').length, 148);
  assert.equal(searchNamedColors('   ').length, 148);
  assert.equal(searchNamedColors('cor-que-nao-existe').length, 0);
});

test('nearestNamedColor: exata, próxima e inválida', () => {
  assert.equal(nearestNamedColor('#dc143c').name, 'crimson');
  assert.equal(nearestNamedColor('#fe0102').name, 'red');
  assert.equal(nearestNamedColor('#00007f').name, 'navy');
  // Hex duplicado (aqua = ciano): vence a primeira da lista.
  assert.equal(nearestNamedColor('#00ffff').name, 'aqua');
  assert.equal(nearestNamedColor('nada'), null);
});

// ---------- Paletas ----------

test('PALETTE_COLLECTIONS: ≥36 paletas, ids únicos, hex válidos e distintos', () => {
  assert.ok(PALETTE_COLLECTIONS.length >= 36, `${PALETTE_COLLECTIONS.length} paletas`);
  assert.equal(new Set(PALETTE_COLLECTIONS.map((p) => p.id)).size, PALETTE_COLLECTIONS.length);
  for (const p of PALETTE_COLLECTIONS) {
    assert.ok(p.name && p.category, p.id);
    assert.ok(p.colors.length >= 4, p.id);
    assert.equal(new Set(p.colors).size, p.colors.length, `${p.id} sem cor repetida`);
    for (const hex of p.colors) assert.match(hex, /^#[0-9a-f]{6}$/, `${p.id} ${hex}`);
  }
});

test('PALETTE_CATEGORIES cobre as categorias e inclui as pedidas', () => {
  assert.deepEqual(
    [...PALETTE_CATEGORIES].sort(),
    [...new Set(PALETTE_COLLECTIONS.map((p) => p.category))].sort(),
  );
  for (const cat of ['Consoles retrô', 'Natureza', 'Tons de pele', 'Metais',
    'Neon', 'Pastel', 'Monocromáticas']) {
    assert.ok(PALETTE_CATEGORIES.includes(cat), cat);
  }
});

test('paletas famosas com as cores certas (Game Boy, PICO-8, Sweetie-16)', () => {
  const byId = Object.fromEntries(PALETTE_COLLECTIONS.map((p) => [p.id, p]));
  assert.deepEqual(byId['game-boy'].colors, ['#0f380f', '#306230', '#8bac0f', '#9bbc0f']);
  assert.equal(byId['pico-8'].colors.length, 16);
  assert.ok(byId['pico-8'].colors.includes('#ff004d'));
  assert.equal(byId['sweetie-16'].colors.length, 16);
  assert.equal(byId['endesga-32'].colors.length, 32);
  assert.equal(byId['c64'].colors.length, 16);
});

test('searchPalettes: nome, categoria sem acento, hex, vazia e sem resultado', () => {
  assert.deepEqual(searchPalettes('oceano').map((p) => p.id), ['oceano-profundo']);
  assert.ok(searchPalettes('retro').length >= 7); // "Consoles retrô" sem acento
  assert.equal(searchPalettes('metais').length, 4);
  assert.ok(searchPalettes('#9bbc0f').some((p) => p.id === 'game-boy'));
  assert.equal(searchPalettes('').length, PALETTE_COLLECTIONS.length);
  assert.equal(searchPalettes('paleta-que-nao-existe').length, 0);
});

// ---------- Compatibilidade com o que já existia ----------

test('compat: hexToRgb só #rrggbb, normalizeHex e STYLES intactos', () => {
  assert.deepEqual(hexToRgb('#ff8000'), [255, 128, 0]);
  assert.equal(hexToRgb('#f80'), null);
  assert.equal(hexToRgb('#ff8000aa'), null);
  assert.equal(normalizeHex('#FF8000'), '#ff8000');
  assert.equal(normalizeHex('#ff8000aa'), null);
  assert.equal(normalizeHex('lixo'), null);
  assert.equal(STYLES.length, 20);
  assert.equal(styleById('8bit').id, '8bit');
  assert.equal(styleById('inexistente'), STYLES[1]);
});

test('parsePaletteJSON preserva alpha #rrggbbaa e descarta inválidas', () => {
  assert.deepEqual(parsePaletteJSON(JSON.stringify({ colors: ['#ff000080', '#00ff00', 'lixo'] })), ['#ff000080', '#00ff00']);
});
