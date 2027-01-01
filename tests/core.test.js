import { test } from 'node:test';
import assert from 'node:assert/strict';
import { medianCut, nearestColorIndex } from '../js/core/quantize.js';
import { applyDither, photoToPixels, edgeOutline } from '../js/core/dither.js';
import { floodFill } from '../js/core/floodfill.js';
import { spritesheetLayout, spritesheetMetadata } from '../js/core/spritesheet.js';
import {
  createProject, serializeProject, deserializeProject, addLayer, addFrame,
  compositeFrame, mergeLayerDown, resizeProject,
} from '../js/core/project.js';
import { encodeGIF } from '../js/core/gif.js';
import { STYLES, paletteToGPL, parseGPL, paletteToJSON, parsePaletteJSON } from '../js/core/color.js';
import { linePoints, rectPoints, ellipsePoints, symmetryPoints } from '../js/core/draw.js';

test('median cut reduz para no máximo N cores e preserva extremos', () => {
  const pixels = [];
  for (let i = 0; i < 256; i++) pixels.push([i, 0, 0]);
  const out = medianCut(pixels, 4);
  assert.equal(out.length, 4);
  assert.ok(out.some(([r]) => r < 64));
  assert.ok(out.some(([r]) => r > 192));
  assert.deepEqual(medianCut([[10, 20, 30]], 16), [[10, 20, 30]]);
  assert.deepEqual(medianCut([], 4), []);
});

test('nearestColorIndex escolhe a cor mais próxima', () => {
  const pal = [[0, 0, 0], [255, 255, 255], [255, 0, 0]];
  assert.equal(nearestColorIndex([240, 10, 10], pal), 2);
  assert.equal(nearestColorIndex([10, 10, 10], pal), 0);
});

test('dithering: todos os métodos mapeiam para a paleta e respeitam transparência', () => {
  const pixels = Array.from({ length: 64 }, (_, i) => (i === 0 ? null : [128, 128, 128]));
  for (const method of ['none', 'floyd', 'bayer', 'atkinson']) {
    const out = applyDither(pixels, 8, 8, ['#000000', '#ffffff'], method);
    assert.equal(out.length, 64);
    assert.equal(out[0], null);
    assert.ok(out.slice(1).every((c) => c === '#000000' || c === '#ffffff'), method);
  }
  // Sem dithering, cinza 128 cai numa cor só; com Floyd, mistura as duas.
  const none = applyDither(pixels, 8, 8, ['#000000', '#ffffff'], 'none');
  assert.equal(new Set(none.slice(1)).size, 1);
  const floyd = applyDither(pixels, 8, 8, ['#000000', '#ffffff'], 'floyd');
  assert.equal(new Set(floyd.slice(1)).size, 2);
});

test('photoToPixels quantiza, limita cores e aplica contorno', () => {
  const w = 16, h = 16;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    rgba[i] = x * 16; rgba[i + 1] = y * 16; rgba[i + 2] = 128; rgba[i + 3] = 255;
  }
  const { pixels, palette } = photoToPixels(rgba, w, h, { colors: 8, dither: 'floyd' });
  assert.ok(palette.length <= 8);
  assert.ok(new Set(pixels).size <= 8);
  const outlined = edgeOutline(pixels, w, h, '#101010');
  assert.equal(outlined[0], '#101010');
});

test('flood fill preenche só a região conectada', () => {
  // 4x3: coluna do meio é parede
  const px = [
    '#000000', '#ffffff', '#000000', '#000000',
    '#000000', '#ffffff', '#000000', '#000000',
    '#000000', '#ffffff', '#000000', '#000000',
  ];
  const changed = floodFill(px, 4, 3, 0, 0, '#ff0000');
  assert.equal(changed, 3);
  assert.equal(px[2], '#000000');
  assert.equal(floodFill(px, 4, 3, 0, 0, '#ff0000'), 0); // já é essa cor
  assert.equal(floodFill(px, 4, 3, -1, 0, '#00ff00'), 0);
});

test('spritesheet layout com padding e espaçamento', () => {
  const layout = spritesheetLayout(32, 32, 5, { columns: 3, padding: 2, spacing: 4 });
  assert.equal(layout.rows, 2);
  assert.equal(layout.width, 2 * 2 + 3 * 32 + 2 * 4);
  assert.equal(layout.height, 2 * 2 + 2 * 32 + 1 * 4);
  assert.deepEqual(layout.frames[4], { index: 4, x: 2 + 36, y: 2 + 36, w: 32, h: 32 });
  const meta = spritesheetMetadata({ width: 32, height: 32, fps: 8, frames: Array(5).fill({ durationMs: 100 }) }, layout, { padding: 2, spacing: 4 });
  assert.equal(meta.frames.length, 5);
  assert.equal(meta.frames[0].durationMs, 100);
});

test('projeto: serializa e desserializa sem perder camadas/frames/pixels', () => {
  const p = createProject({ width: 8, height: 8, styleId: '8bit', mode: 'animation' });
  const layer2 = addLayer(p, 'Topo');
  addFrame(p);
  p.frames[0].cells[layer2.id][0] = '#ff0000';
  p.frames[1].cells[p.layers[0].id][63] = '#00ff00';
  p.palette = ['#111111', '#222222'];
  const restored = deserializeProject(serializeProject(p));
  assert.equal(restored.width, 8);
  assert.equal(restored.layers.length, 2);
  assert.equal(restored.frames.length, 2);
  assert.equal(restored.frames[0].cells[layer2.id][0], '#ff0000');
  assert.equal(restored.frames[1].cells[restored.layers[0].id][63], '#00ff00');
  assert.deepEqual(restored.palette, ['#111111', '#222222']);
  assert.throws(() => deserializeProject('{"app":"outro"}'), /PixelForge/);
  assert.throws(() => deserializeProject('não é json'));
});

test('composite respeita visibilidade/opacidade; merge e resize funcionam', () => {
  const p = createProject({ width: 4, height: 4 });
  const top = addLayer(p, 'Topo');
  p.frames[0].cells[p.layers[0].id].fill('#000000');
  p.frames[0].cells[top.id][0] = '#ffffff';
  top.opacity = 0.5;
  assert.equal(compositeFrame(p, 0)[0], '#808080');
  top.visible = false;
  assert.equal(compositeFrame(p, 0)[0], '#000000');
  top.visible = true; top.opacity = 1;
  assert.equal(mergeLayerDown(p, top.id), true);
  assert.equal(p.layers.length, 1);
  assert.equal(p.frames[0].cells[p.layers[0].id][0], '#ffffff');
  resizeProject(p, 2, 6);
  assert.equal(p.width, 2);
  assert.equal(p.frames[0].cells[p.layers[0].id].length, 12);
});

test('GIF: header GIF89a, dimensões, loop, trailer e frames', () => {
  const frame = (color) => ({ pixels: Array(16).fill(color), durationMs: 100 });
  const gif = encodeGIF([frame('#ff0000'), frame(null)], 4, 4, { scale: 2, loop: true });
  assert.equal(String.fromCharCode(...gif.slice(0, 6)), 'GIF89a');
  assert.equal(gif[6] | (gif[7] << 8), 8); // largura escalada
  assert.equal(gif[8] | (gif[9] << 8), 8);
  assert.equal(gif[gif.length - 1], 0x3b);
  const text = String.fromCharCode(...gif);
  assert.ok(text.includes('NETSCAPE2.0'));
  // Dois descritores de imagem (0x2C) — checagem grosseira via GCE 0x21 0xF9
  let gce = 0;
  for (let i = 0; i < gif.length - 1; i++) if (gif[i] === 0x21 && gif[i + 1] === 0xf9) gce++;
  assert.equal(gce, 2);
  assert.throws(() => encodeGIF([], 4, 4));
});

test('GIF com muitas cores quantiza sem quebrar', () => {
  const pixels = Array.from({ length: 32 * 32 }, (_, i) =>
    `#${(i % 256).toString(16).padStart(2, '0')}${((i * 7) % 256).toString(16).padStart(2, '0')}80`);
  const gif = encodeGIF([{ pixels, durationMs: 50 }], 32, 32);
  assert.equal(String.fromCharCode(...gif.slice(0, 6)), 'GIF89a');
  assert.equal(gif[gif.length - 1], 0x3b);
});

test('20 estilos com paletas distintas; GPL/JSON ida e volta', () => {
  assert.equal(STYLES.length, 20);
  const palettes = new Set(STYLES.map((s) => s.palette.join(',')));
  assert.equal(palettes.size, 20);
  for (const s of STYLES) assert.ok(s.palette.length >= 8, s.name);
  const colors = ['#ff0000', '#00ff80', '#123456'];
  assert.deepEqual(parseGPL(paletteToGPL(colors)), colors);
  assert.deepEqual(parsePaletteJSON(paletteToJSON(colors)), colors);
  assert.throws(() => parseGPL('lixo'));
});

test('formas: linha, retângulo, elipse e simetria', () => {
  assert.equal(linePoints(0, 0, 3, 0).length, 4);
  assert.equal(rectPoints(0, 0, 2, 2, false).length, 8);
  assert.equal(rectPoints(0, 0, 2, 2, true).length, 9);
  assert.ok(ellipsePoints(0, 0, 6, 6, true).length > ellipsePoints(0, 0, 6, 6, false).length);
  assert.equal(symmetryPoints([[0, 0]], 8, 8, true, true).length, 4);
});

import { History, makePixelPatch, applyRect } from '../js/core/history.js';

test('cor dominante 90%: refinamento k-means preserva cor minoritária', () => {
  const pixels = [];
  for (let i = 0; i < 900; i++) pixels.push([200 + (i % 20), 40, 40]); // vermelho dominante com variação
  for (let i = 0; i < 50; i++) pixels.push([30, 200, 60]);  // verde minoritário
  for (let i = 0; i < 50; i++) pixels.push([40, 60, 220]);  // azul minoritário
  const refined = medianCut(pixels, 4);
  const hasGreen = refined.some(([r, g, b]) => g > 120 && r < 120);
  const hasBlue = refined.some(([r, g, b]) => b > 140 && r < 120);
  assert.ok(hasGreen, `verde sumiu: ${JSON.stringify(refined)}`);
  assert.ok(hasBlue, `azul sumiu: ${JSON.stringify(refined)}`);
  // refine:0 continua funcionando (clássico)
  assert.ok(medianCut(pixels, 4, { refine: 0 }).length <= 4);
});

test('history: patch por retângulo desfaz/refaz só a área afetada', () => {
  const w = 8, h = 8;
  const before = Array(64).fill(null);
  const after = [...before];
  after[1 * w + 2] = '#ff0000'; after[2 * w + 3] = '#00ff00';
  const patch = makePixelPatch('f1', 'l1', before, after, w, h);
  assert.deepEqual(patch.rect, { x: 2, y: 1, w: 2, h: 2 });
  assert.equal(patch.before.length, 4);
  const cells = [...after];
  applyRect(cells, w, patch.rect, patch.before);
  assert.deepEqual(cells, before);
  applyRect(cells, w, patch.rect, patch.after);
  assert.deepEqual(cells, after);
  assert.equal(makePixelPatch('f', 'l', before, before, w, h), null);
  const hist = new History(1024);
  hist.push(patch);
  assert.ok(hist.canUndo);
  assert.equal(hist.undo(), patch);
  assert.ok(hist.canRedo);
  assert.equal(hist.redo(), patch);
});

// --- Correções vindas da revisão do ZIP do Claude (ver ARCHITECTURE.md) ---

test('flood fill em região transparente preenche a região inteira', () => {
  const px = Array(12).fill(null);
  px[5] = '#ff0000';
  assert.equal(floodFill(px, 4, 3, 0, 0, '#00ff00'), 11);
  assert.equal(px[5], '#ff0000');
  assert.throws(() => floodFill(px, 5, 3, 0, 0, '#00ff00'), /dimensões/);
  assert.throws(() => floodFill(px, 4, 3, 0, 0, 'verde'), /cor inválida/);
});

test('refine exposto: 0 = clássico exato, padrão preserva minoritárias', () => {
  const pixels = [];
  for (let i = 0; i < 900; i++) pixels.push([100, 100, 100]);
  for (let i = 0; i < 50; i++) pixels.push([30, 200, 60]);
  for (let i = 0; i < 50; i++) pixels.push([40, 60, 220]);
  const classic = medianCut(pixels, 3, { refine: 0 });
  assert.ok(classic.some(([r, g, b]) => r === 100 && g === 100 && b === 100),
    `clássico deveria ter o cinza exato: ${JSON.stringify(classic)}`);
  const refined = medianCut(pixels, 3);
  assert.ok(refined.some(([, g]) => g > 120), 'verde minoritário');
  assert.ok(refined.some(([, , b]) => b > 140), 'azul minoritário');
  // refine negativo/fracionário não quebra
  assert.ok(medianCut(pixels, 3, { refine: -2 }).length <= 3);
  assert.ok(medianCut(pixels, 3, { refine: 2.7 }).length <= 3);
  // paleta sem perda ordenada por frequência
  const few = medianCut([[1, 1, 1], [9, 9, 9], [9, 9, 9], [9, 9, 9]], 8);
  assert.deepEqual(few[0], [9, 9, 9]);
});

test('Bayer calibrado: média do cinza fica perto do original', () => {
  for (const gray of [64, 128, 192]) {
    const pixels = Array.from({ length: 64 * 64 }, () => [gray, gray, gray]);
    const out = applyDither(pixels, 64, 64, ['#000000', '#ffffff'], 'bayer');
    const mean = out.reduce((s, c) => s + (c === '#ffffff' ? 255 : 0), 0) / out.length;
    assert.ok(Math.abs(mean - gray) <= 16, `cinza ${gray} virou média ${mean.toFixed(1)}`);
  }
});

test('spritesheet rejeita nomes duplicados e dimensões inválidas', () => {
  const layout = spritesheetLayout(16, 16, 2, { columns: 2 });
  const proj = { width: 16, height: 16, fps: 8, frames: [{ durationMs: 100 }, { durationMs: 100 }] };
  assert.throws(() => spritesheetMetadata(proj, layout, { names: ['a', 'a'] }), /duplicado/);
  assert.equal(spritesheetMetadata(proj, layout, { names: ['idle', 'run'] }).frames[1].name, 'run');
  assert.throws(() => spritesheetLayout(0, 16, 2), /dimensões/);
});
