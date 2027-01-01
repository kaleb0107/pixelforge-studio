import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createImage, cloneImage, analyzeImage, resizeNearest, resizeArea,
  estimateGrid, applyGrid, extractPalette, applyPaletteLock,
  edgeDetect, applyOutline, connectedComponents, removeArtifacts,
  adjustImage, alphaMask, removeBackgroundFlood, replaceColor, colorRamp,
  processImage, PROCESSING_PRESETS, DEFAULT_PROCESSING_CONFIG,
} from '../js/core/processing.js';
import { hexToRgb, rgbToHex } from '../js/core/color.js';

// Imagem a partir de linhas de hex|null.
function imgFromRows(rows) {
  const height = rows.length, width = rows[0].length;
  const img = createImage(width, height);
  rows.forEach((row, y) => row.forEach((hex, x) => {
    if (hex) img.data.set([...hexToRgb(hex), 255], (y * width + x) * 4);
  }));
  return img;
}
function imgFromFn(width, height, fn) {
  const img = createImage(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) img.data.set(fn(x, y), (y * width + x) * 4);
  }
  return img;
}
const px = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
const hexAt = (img, x, y) => {
  const [r, g, b, a] = px(img, x, y);
  return a === 0 ? null : rgbToHex(r, g, b);
};
const opaqueHexes = (img) => {
  const set = new Set();
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const hex = hexAt(img, x, y);
      if (hex) set.add(hex);
    }
  }
  return set;
};

test('createImage/cloneImage/analyzeImage: dimensões, transparência, bbox, cores', () => {
  const img = imgFromRows([
    [null, null, null, null],
    [null, '#ff0000', '#ff0000', null],
    [null, '#00ff00', null, null],
  ]);
  const stats = analyzeImage(img);
  assert.equal(stats.width, 4);
  assert.equal(stats.height, 3);
  assert.equal(stats.transparentPixels, 9);
  assert.equal(stats.opaquePixels, 3);
  assert.ok(Math.abs(stats.transparentPercent - 75) < 1e-9);
  assert.equal(stats.uniqueColorsApprox, 2);
  assert.deepEqual(stats.bbox, { x: 1, y: 1, width: 2, height: 2 });
  assert.equal(analyzeImage(createImage(2, 2)).bbox, null);
  const clone = cloneImage(img);
  clone.data[0] = 99;
  assert.equal(img.data[0], 0); // clone não compartilha buffer
  assert.throws(() => analyzeImage({ data: new Uint8ClampedArray(3), width: 2, height: 2 }));
});

test('resizeNearest amostra pelo centro; resizeArea faz média ponderada por alpha', () => {
  const img = imgFromRows([['#000000', '#ffffff'], ['#ff0000', '#0000ff']]);
  const up = resizeNearest(img, 4, 4);
  assert.equal(hexAt(up, 0, 0), '#000000');
  assert.equal(hexAt(up, 3, 0), '#ffffff');
  assert.equal(hexAt(up, 0, 3), '#ff0000');
  assert.equal(hexAt(up, 3, 3), '#0000ff');
  const down = resizeArea(img, 1, 1);
  assert.deepEqual(px(down, 0, 0), [128, 64, 128, 255]);
  // Cor de pixel transparente não vaza para a média.
  const bleed = imgFromFn(2, 1, (x) => (x === 0 ? [255, 0, 0, 255] : [0, 255, 0, 0]));
  assert.deepEqual(px(resizeArea(bleed, 1, 1), 0, 0), [255, 0, 0, 128]);
  assert.throws(() => resizeNearest(img, 0, 2));
});

test('estimateGrid acha a célula de pixel art ampliada; foto suave não inventa grade', () => {
  // Padrão 8x8 de cores variadas ampliado x4 (nearest) => célula 4.
  const small = imgFromFn(8, 8, (x, y) => [
    (x * 37 + y * 91) % 256, (x * 53 + y * 29) % 256, (x * 17 + y * 71) % 256, 255,
  ]);
  const big = resizeNearest(small, 32, 32);
  const est = estimateGrid(big);
  assert.equal(est.cell, 4);
  assert.ok(est.confidence > 0.5, `confidence ${est.confidence}`);
  // Gradiente suave: energia de borda uniforme => sem grade.
  const gradient = imgFromFn(64, 64, (x) => [x * 4, x * 4, x * 4, 255]);
  assert.equal(estimateGrid(gradient).cell, 1);
  // Imagem chapada: sem bordas.
  assert.deepEqual(estimateGrid(imgFromRows([['#ff0000', '#ff0000'], ['#ff0000', '#ff0000']])),
    { cell: 1, confidence: 0, score: 0 });
});

test('applyGrid: maioria recupera a cor, média mistura, transparente vence', () => {
  const img = imgFromRows([
    ['#fa0000', '#f00000', '#0000ff', null],
    ['#f50000', '#0000ff', null, null],
    ['#00ff00', '#00ff00', '#00ff00', '#00ff00'],
    ['#00ff00', '#00ff00', '#00ff00', '#00ff00'],
  ]);
  const majority = applyGrid(img, 2);
  assert.equal(majority.width, 2);
  assert.equal(majority.height, 2);
  // Bucket vermelho vence 3x1 e devolve a média dos vermelhos.
  const [r, g, b, a] = px(majority, 0, 0);
  assert.ok(r > 240 && g === 0 && b === 0 && a === 255);
  assert.equal(hexAt(majority, 1, 0), null); // 3 transparentes x 1 azul
  assert.equal(hexAt(majority, 0, 1), '#00ff00');
  const average = applyGrid(img, 2, { mode: 'average' });
  const [ar, , ab] = px(average, 0, 0);
  assert.ok(ar > 180 && ab > 40, 'média mistura vermelho com azul');
  assert.equal(applyGrid(img, 1).width, 4);
  assert.throws(() => applyGrid(img, 0));
  assert.throws(() => applyGrid(img, 2, { mode: 'mediana' }));
});

test('extractPalette usa median cut, ignora transparente e ordena por luminância', () => {
  const img = imgFromFn(16, 16, (x) => (x < 8 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  img.data.set([0, 255, 0, 0], 0); // transparente: fora da paleta
  const palette = extractPalette(img, 2);
  assert.deepEqual(palette, ['#0000ff', '#ff0000']); // azul é mais escuro
  const gradient = imgFromFn(32, 32, (x, y) => [x * 8, y * 8, 128, 255]);
  assert.ok(extractPalette(gradient, 8).length <= 8);
  assert.deepEqual(extractPalette(createImage(4, 4), 8), []);
  assert.throws(() => extractPalette(img, 0));
});

test('applyPaletteLock mapeia para a cor mais próxima e binariza alpha', () => {
  const img = imgFromFn(3, 1, (x) => [[200, 30, 30, 255], [30, 30, 200, 200], [10, 10, 10, 40]][x]);
  const out = applyPaletteLock(img, ['#ff0000', '#0000ff']);
  assert.equal(hexAt(out, 0, 0), '#ff0000');
  assert.deepEqual(px(out, 1, 0), [0, 0, 255, 255]);
  assert.equal(hexAt(out, 2, 0), null);
  assert.throws(() => applyPaletteLock(img, []));
});

test('edgeDetect Sobel: degrau gera magnitude ~1 na fronteira e 0 no interior', () => {
  const img = imgFromFn(8, 8, (x) => (x < 4 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const edges = edgeDetect(img);
  assert.equal(edges.width, 8);
  assert.ok(edges.data instanceof Float32Array);
  assert.ok(edges.data[4 * 8 + 3] > 0.9, `fronteira ${edges.data[4 * 8 + 3]}`);
  assert.ok(edges.data[4 * 8 + 4] > 0.9);
  assert.equal(edges.data[4 * 8 + 0], 0);
  assert.equal(edges.data[4 * 8 + 7], 0);
  const flat = edgeDetect(imgFromFn(4, 4, () => [80, 80, 80, 255]));
  assert.ok([...flat.data].every((v) => v === 0));
});

test('applyOutline pinta contorno externo com espessura, sem cobrir o sprite', () => {
  const img = createImage(7, 7);
  img.data.set([255, 0, 0, 255], (3 * 7 + 3) * 4);
  const one = applyOutline(img, { thickness: 1, color: '#101010' });
  assert.equal(hexAt(one, 3, 3), '#ff0000'); // centro intacto
  assert.equal(hexAt(one, 2, 2), '#101010'); // diagonal entra (8-direções)
  assert.equal(hexAt(one, 1, 3), null);
  assert.equal(opaqueHexes(one).size, 2);
  const two = applyOutline(img, { thickness: 2, color: '#101010' });
  assert.equal(hexAt(two, 1, 3), '#101010');
  assert.equal(hexAt(two, 0, 3), null);
  assert.equal(hexAt(applyOutline(img, { thickness: 0 }), 2, 3), null);
  assert.equal(hexAt(img, 2, 3), null); // entrada não mutada
});

test('connectedComponents rotula, mede tamanho/bbox e respeita conectividade', () => {
  // Diagonal: 4-direções = 2 componentes; 8-direções = 1.
  const mask = new Uint8Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.equal(connectedComponents(mask, 3, 3).count, 3);
  const eight = connectedComponents(mask, 3, 3, { connectivity: 8 });
  assert.equal(eight.count, 1);
  assert.equal(eight.components[0].size, 3);
  assert.deepEqual(eight.components[0].bbox, { x: 0, y: 0, width: 3, height: 3 });
  assert.equal(eight.labels[1], -1);
  assert.throws(() => connectedComponents(mask, 2, 2));
  assert.throws(() => connectedComponents(mask, 3, 3, { connectivity: 6 }));
});

test('removeArtifacts tira componentes pequenos e pixels isolados', () => {
  const img = createImage(10, 10);
  const put = (x, y) => img.data.set([255, 0, 0, 255], (y * 10 + x) * 4);
  for (let y = 1; y < 4; y++) for (let x = 1; x < 4; x++) put(x, y); // bloco 3x3
  put(8, 8); // isolado
  put(8, 1); put(9, 2); // par diagonal
  const cleaned = removeArtifacts(img, { minComponentSize: 3 });
  assert.equal(hexAt(cleaned, 2, 2), '#ff0000');
  assert.equal(hexAt(cleaned, 8, 8), null);
  assert.equal(hexAt(cleaned, 8, 1), null);
  // min 1 + removeIsolated: só o isolado sai, par diagonal (8-conn) fica.
  const isolatedOnly = removeArtifacts(img, { minComponentSize: 1, removeIsolated: true });
  assert.equal(hexAt(isolatedOnly, 8, 8), null);
  assert.equal(hexAt(isolatedOnly, 8, 1), '#ff0000');
  assert.equal(hexAt(img, 8, 8), '#ff0000'); // entrada intacta
});

test('adjustImage: contraste espalha, saturação separa, sombra levanta escuros', () => {
  const img = imgFromFn(4, 1, (x) => [[40, 40, 40, 255], [200, 200, 200, 255],
    [200, 80, 80, 255], [10, 200, 10, 0]][x]);
  const contrast = adjustImage(img, { contrast: 50 });
  assert.ok(px(contrast, 0, 0)[0] < 40);
  assert.ok(px(contrast, 1, 0)[0] > 200);
  const saturated = adjustImage(img, { saturation: 60 });
  assert.ok(px(saturated, 2, 0)[0] - px(saturated, 2, 0)[1] > 120);
  const shadow = adjustImage(img, { shadow: 100 });
  const darkGain = px(shadow, 0, 0)[0] - 40;
  const brightGain = px(shadow, 1, 0)[0] - 200;
  assert.ok(darkGain > brightGain && brightGain >= 0, `${darkGain} vs ${brightGain}`);
  assert.deepEqual(px(shadow, 3, 0), [10, 200, 10, 0]); // transparente intocado
  assert.deepEqual(px(adjustImage(img, { shadow: -100 }), 0, 0).slice(0, 3), [0, 0, 0]);
});

test('alphaMask binariza por limiar e inverte', () => {
  const img = imgFromFn(3, 1, (x) => [0, 0, 0, [0, 100, 255][x]]);
  assert.deepEqual([...alphaMask(img)], [0, 0, 1]);
  assert.deepEqual([...alphaMask(img, { threshold: 50 })], [0, 1, 1]);
  assert.deepEqual([...alphaMask(img, { invert: true })], [1, 1, 0]);
});

test('removeBackgroundFlood: fundo sólido sai, buraco cercado fica', () => {
  const rows = Array.from({ length: 7 }, (_, y) => Array.from({ length: 7 }, (_, x) => {
    const inSquare = x >= 2 && x <= 4 && y >= 2 && y <= 4;
    if (x === 3 && y === 3) return '#ffffff'; // buraco da cor do fundo
    return inSquare ? '#ff0000' : '#ffffff';
  }));
  const out = removeBackgroundFlood(imgFromRows(rows), { tolerance: 24 });
  assert.equal(hexAt(out, 0, 0), null);
  assert.equal(hexAt(out, 6, 6), null);
  assert.equal(hexAt(out, 2, 2), '#ff0000');
  assert.equal(hexAt(out, 3, 3), '#ffffff'); // não alcançável das bordas
});

test('removeBackgroundFlood acompanha gradiente e poupa assunto na borda', () => {
  // Fundo em gradiente horizontal suave + assunto escuro no centro.
  const gradient = imgFromFn(24, 12, (x, y) => {
    if (x >= 10 && x <= 13 && y >= 4 && y <= 7) return [20, 20, 20, 255];
    const v = 120 + x * 4;
    return [v, v, v, 255];
  });
  // Tolerância é distância RGB euclidiana (num cinza, Δv vira Δv*√3) e o
  // teto de deriva é tolerance*driftFactor: com 40, sementes até v≈144 e
  // deriva até 160 cobrem o fundo inteiro (v 120..212). Com 16 sobraria
  // o lado claro do gradiente.
  const out = removeBackgroundFlood(gradient, { tolerance: 40 });
  assert.equal(hexAt(out, 0, 0), null);
  assert.equal(hexAt(out, 23, 11), null);
  assert.equal(hexAt(out, 11, 5), '#141414');
  // Assunto encostado na borda com cor diferente da dominante: fica.
  const touching = imgFromFn(8, 8, (x) => (x === 0 ? [255, 0, 0, 255] : [255, 255, 255, 255]));
  const out2 = removeBackgroundFlood(touching, { tolerance: 24 });
  assert.equal(hexAt(out2, 0, 4), '#ff0000');
  assert.equal(hexAt(out2, 7, 4), null);
});

test('replaceColor com tolerância, para transparente e de transparente', () => {
  const img = imgFromRows([['#ff0000', '#f01010', '#0000ff', null]]);
  const out = replaceColor(img, '#ff0000', '#00ff00', 40);
  assert.equal(hexAt(out, 0, 0), '#00ff00');
  assert.equal(hexAt(out, 1, 0), '#00ff00'); // dentro da tolerância
  assert.equal(hexAt(out, 2, 0), '#0000ff');
  assert.equal(hexAt(replaceColor(img, '#ff0000', null), 0, 0), null);
  assert.equal(hexAt(replaceColor(img, null, '#123456'), 3, 0), '#123456');
  assert.equal(hexAt(img, 0, 0), '#ff0000'); // entrada intacta
  assert.throws(() => replaceColor(img, 'vermelho', '#000000'));
});

test('colorRamp: sombra→luz monotônica, base no meio, hue shifting', () => {
  const ramp = colorRamp('#c0392b', 5);
  assert.equal(ramp.length, 5);
  assert.equal(ramp[2], '#c0392b');
  const lums = ramp.map((hex) => {
    const [r, g, b] = hexToRgb(hex);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  });
  for (let i = 1; i < lums.length; i++) assert.ok(lums[i] > lums[i - 1], ramp.join(','));
  // Sombra de vermelho puxa pro azul/magenta: proporção de azul sobe.
  const [sr, , sb] = hexToRgb(ramp[0]);
  const [br, , bb] = hexToRgb('#c0392b');
  assert.ok(sb / sr > bb / br, `${ramp[0]} vs base`);
  assert.deepEqual(colorRamp('#123456', 1), ['#123456']);
  assert.equal(colorRamp('#808080', 4).length, 4); // cinza não quebra
  assert.throws(() => colorRamp('#123456', 0));
});

test('processImage: pipeline completo limita cores à paleta e não muta a entrada', () => {
  const img = imgFromFn(64, 64, (x, y) => [x * 4, y * 4, 128, 255]);
  const snapshot = new Uint8ClampedArray(img.data);
  const { image, palette, stats } = processImage(img, {
    width: 16, colors: 8, dither: 'floyd', ditherIntensity: 1,
  });
  assert.equal(image.width, 16);
  assert.equal(image.height, 16); // proporção preservada
  assert.ok(palette.length <= 8);
  for (const hex of opaqueHexes(image)) assert.ok(palette.includes(hex), hex);
  assert.deepEqual([...img.data], [...snapshot]);
  assert.equal(stats.before.width, 64);
  assert.equal(stats.after.width, 16);
  assert.ok(stats.stagesApplied.includes('resize'));
  assert.ok(stats.stagesApplied.includes('quantize'));
  assert.ok(stats.stagesApplied.includes('dither'));
});

test('processImage: etapas desligáveis, paleta fixa, intensidade mistura', () => {
  const img = imgFromFn(16, 16, (x, y) => [x * 16, y * 16, 90, 255]);
  const raw = processImage(img, { quantize: false, dither: 'none' });
  assert.equal(raw.image.width, 16);
  assert.ok(!raw.stats.stagesApplied.includes('quantize'));
  assert.ok(opaqueHexes(raw.image).size > 16); // sem quantizar, cores originais
  const locked = processImage(img, { palette: ['#000000', '#ffffff'], dither: 'none' });
  assert.deepEqual([...opaqueHexes(locked.image)].sort(), ['#000000', '#ffffff']);
  // Intensidade 0.5 mistura dither com quantizado puro => cinza intermediário.
  const gray = imgFromFn(16, 16, () => [128, 128, 128, 255]);
  const mixed = processImage(gray, {
    palette: ['#000000', '#ffffff'], dither: 'floyd', ditherIntensity: 0.5,
  });
  const mixedColors = [...opaqueHexes(mixed.image)];
  assert.ok(mixedColors.some((hex) => hex !== '#000000' && hex !== '#ffffff'), mixedColors.join(','));
  const pure = processImage(gray, {
    palette: ['#000000', '#ffffff'], dither: 'floyd', ditherIntensity: 0,
  });
  assert.equal(opaqueHexes(pure.image).size, 1); // intensidade 0 = quantizado puro
  assert.throws(() => processImage(img, { preset: 'gameboy' }));
  assert.throws(() => processImage(img, { dither: 'jarvis' }));
});

test('processImage: grade automática, fundo removido + contorno', () => {
  const small = imgFromFn(8, 8, (x, y) => [
    (x * 37 + y * 91) % 256, (x * 53 + y * 29) % 256, (x * 17 + y * 71) % 256, 255,
  ]);
  const recovered = processImage(resizeNearest(small, 32, 32), {
    grid: 'auto', quantize: false, dither: 'none',
  });
  assert.equal(recovered.stats.grid.cell, 4);
  assert.equal(recovered.image.width, 8);
  assert.deepEqual([...recovered.image.data], [...small.data]);

  const sprite = imgFromFn(24, 24, (x, y) => {
    const inCircle = (x - 12) ** 2 + (y - 12) ** 2 <= 36;
    return inCircle ? [220, 60, 60, 255] : [240, 240, 240, 255];
  });
  const cut = processImage(sprite, {
    removeBackground: true, bgTolerance: 24, outline: true, outlineColor: '#101010',
    colors: 8, dither: 'none',
  });
  assert.equal(hexAt(cut.image, 0, 0), null);
  assert.ok(cut.stats.after.transparentPercent > 50);
  assert.ok(opaqueHexes(cut.image).has('#101010'));
  assert.ok(cut.palette.includes('#101010'));
  assert.ok(cut.stats.stagesApplied.includes('removeBackground'));
  assert.ok(cut.stats.stagesApplied.includes('outline'));
});

test('PROCESSING_PRESETS: 4 presets realmente diferentes e utilizáveis', () => {
  assert.deepEqual(Object.keys(PROCESSING_PRESETS), ['8-bit', '16-bit', '32-bit', 'HD']);
  const widths = Object.values(PROCESSING_PRESETS).map((p) => p.width);
  assert.deepEqual(widths, [32, 64, 96, 192]);
  const colorCounts = Object.values(PROCESSING_PRESETS).map((p) => p.colors);
  assert.ok(colorCounts.every((c, i) => i === 0 || c > colorCounts[i - 1]));
  assert.notEqual(PROCESSING_PRESETS['8-bit'].dither, PROCESSING_PRESETS.HD.dither);
  assert.equal(PROCESSING_PRESETS['8-bit'].outline, true);
  assert.equal(PROCESSING_PRESETS.HD.outline, false);

  const img = imgFromFn(128, 128, (x, y) => [x * 2, y * 2, (x + y), 255]);
  for (const [id, preset] of Object.entries(PROCESSING_PRESETS)) {
    const byName = processImage(img, { preset: id });
    assert.equal(byName.image.width, preset.width, id);
    assert.ok(byName.palette.length <= preset.colors + 1, id); // +1 = contorno
    const direct = processImage(img, preset); // preset direto como config
    assert.equal(direct.image.width, preset.width, id);
  }
  // Override por cima do preset.
  assert.equal(processImage(img, { preset: '16-bit', width: 48 }).image.width, 48);
  assert.equal(DEFAULT_PROCESSING_CONFIG.dither, 'floyd');
});
