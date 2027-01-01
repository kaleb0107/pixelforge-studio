import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeGIF } from '../js/core/gif.js';
import { parseGIF, isGIF } from '../js/core/gif-decode.js';
import { gifToProjectFrames, detectPixelGrid } from '../js/core/gif-import.js';
import { rgbToHex } from '../js/core/color.js';
import { mountGifImport } from '../js/ui/gif-import.js';

// ---------- helpers ----------
const px = (frame, width, x, y) => {
  const o = (y * width + x) * 4;
  const d = frame.pixels;
  return d[o + 3] === 0 ? null : rgbToHex(d[o], d[o + 1], d[o + 2]);
};
const frameHexes = (gif, i) => Array.from(
  { length: gif.width * gif.height },
  (_, p) => px(gif.frames[i], gif.width, p % gif.width, Math.floor(p / gif.width)),
);
let seed = 42;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

// LZW "literal": clear frequente mantém a largura fixa (minCodeSize+1),
// suficiente para montar GIFs à mão nos testes de estrutura.
function literalLZW(indices, minCodeSize = 2) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const codeSize = minCodeSize + 1;
  const perClear = (1 << codeSize) - (eoi + 1); // literais sem crescer a largura
  const codes = [];
  indices.forEach((index, i) => {
    if (i % perClear === 0) codes.push(clear);
    codes.push(index);
  });
  codes.push(eoi);
  const bytes = [];
  let buffer = 0, bits = 0;
  for (const code of codes) {
    buffer |= code << bits;
    bits += codeSize;
    while (bits >= 8) { bytes.push(buffer & 255); buffer >>= 8; bits -= 8; }
  }
  if (bits > 0) bytes.push(buffer & 255);
  const out = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.slice(i, i + 255);
    out.push(chunk.length, ...chunk);
  }
  out.push(0);
  return out;
}
const paletteBytes = (palette) => {
  const size = Math.max(2, 1 << Math.ceil(Math.log2(palette.length)));
  const out = [];
  for (let i = 0; i < size; i++) out.push(...(palette[i] ?? [0, 0, 0]));
  return { bytes: out, sizeCode: Math.log2(size) - 1 };
};
// Monta um GIF à mão: paleta global/local, GCE, disposal, interlace, loop.
function buildGIF({
  width, height, globalPalette = null, loop = undefined, version = '89a',
  frames, beforeFrames = [],
}) {
  const bytes = [...`GIF${version}`].map((c) => c.charCodeAt(0));
  const push16 = (v) => bytes.push(v & 255, (v >> 8) & 255);
  push16(width); push16(height);
  if (globalPalette) {
    const { bytes: pal, sizeCode } = paletteBytes(globalPalette);
    bytes.push(0x80 | sizeCode, 0, 0, ...pal);
  } else {
    bytes.push(0, 0, 0);
  }
  if (loop !== undefined) {
    bytes.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)));
    bytes.push(3, 1, loop & 255, (loop >> 8) & 255, 0);
  }
  bytes.push(...beforeFrames);
  for (const f of frames) {
    if (f.gce) {
      const { disposal = 0, delayCs = 10, transparentIndex = null } = f.gce;
      bytes.push(0x21, 0xf9, 4,
        (disposal << 2) | (transparentIndex === null ? 0 : 1),
        delayCs & 255, (delayCs >> 8) & 255, transparentIndex ?? 0, 0);
    }
    bytes.push(0x2c);
    push16(f.left ?? 0); push16(f.top ?? 0);
    push16(f.width ?? width); push16(f.height ?? height);
    let packed = f.interlaced ? 0x40 : 0;
    let pal = [];
    if (f.localPalette) {
      const p = paletteBytes(f.localPalette);
      packed |= 0x80 | p.sizeCode;
      pal = p.bytes;
    }
    bytes.push(packed, ...pal);
    const minCodeSize = f.minCodeSize ?? 2;
    bytes.push(minCodeSize, ...(f.rawLzw ?? literalLZW(f.indices, minCodeSize)));
  }
  bytes.push(0x3b);
  return new Uint8Array(bytes);
}
const RED = [255, 0, 0], GREEN = [0, 200, 0], BLUE = [0, 0, 255], BLACK = [0, 0, 0];

// ---------- decoder: roundtrip com o encoder próprio ----------
test('roundtrip encodeGIF->parseGIF: pixels, delays, loop, transparência', () => {
  const frames = [
    { pixels: ['#ff0000', null, '#00c800', '#0000ff', '#123456', '#abcdef'], durationMs: 100 },
    { pixels: [null, '#ff0000', null, '#00c800', null, '#0000ff'], durationMs: 250 },
    { pixels: new Array(6).fill('#123456'), durationMs: 40 },
  ];
  const gif = parseGIF(encodeGIF(frames, 3, 2));
  assert.equal(gif.width, 3);
  assert.equal(gif.height, 2);
  assert.equal(gif.loopCount, 0); // NETSCAPE 0 = infinito
  assert.equal(gif.truncated, false);
  assert.equal(gif.totalFrameCount, 3);
  assert.deepEqual(gif.frames.map((f) => f.delayMs), [100, 250, 40]);
  assert.deepEqual(gif.frames.map((f) => f.rawDelayCs), [10, 25, 4]);
  frames.forEach((frame, i) => assert.deepEqual(frameHexes(gif, i), frame.pixels));
  // Sem loop: sem NETSCAPE -> loopCount null (toca 1 vez).
  const once = parseGIF(encodeGIF(frames, 3, 2, { loop: false }));
  assert.equal(once.loopCount, null);
});

test('LZW fronteira de largura + KwKwK: imagem ruidosa e sólida', () => {
  seed = 7;
  const colors = Array.from({ length: 32 }, (_, i) => rgbToHex((i * 8) % 256, (i * 37) % 256, (i * 91) % 256));
  const noisy = Array.from({ length: 96 * 96 },
    () => (rnd() < 0.1 ? null : colors[Math.floor(rnd() * 32)]));
  const solid = new Array(64 * 64).fill('#336699'); // força códigos KwKwK
  const gif = parseGIF(encodeGIF(
    [{ pixels: noisy, durationMs: 100 }], 96, 96));
  assert.deepEqual(frameHexes(gif, 0), noisy);
  const gifSolid = parseGIF(encodeGIF(
    [{ pixels: solid, durationMs: 100 }], 64, 64));
  assert.deepEqual(frameHexes(gifSolid, 0), solid);
});

test('GIF externo (Pillow): loop finito, delays, composite confere', () => {
  // Gerado com Pillow 10.2 (16x16, 3 frames, transparência idx 2,
  // disposal 1, loop 3, durations 100/250/40) — valida o decoder
  // contra um encoder que não é o nosso. Pixels esperados lidos do
  // Pillow (convert RGBA após seek, que compõe os frames).
  const b64 = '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';
  const gif = parseGIF(Buffer.from(b64, 'base64'));
  assert.equal(gif.width, 16);
  assert.equal(gif.loopCount, 3);
  assert.deepEqual(gif.frames.map((f) => f.delayMs), [100, 250, 40]);
  const at = (i, x, y) => [...gif.frames[i].pixels.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
  assert.deepEqual(at(0, 0, 0), [224, 6, 250, 255]);
  assert.deepEqual(at(0, 5, 5), [0, 0, 0, 255]);
  assert.deepEqual(at(0, 15, 15), [160, 114, 142, 255]);
  assert.deepEqual(at(1, 5, 5), [144, 77, 51, 255]);
  assert.deepEqual(at(2, 0, 0), [240, 43, 85, 255]);
  assert.deepEqual(at(2, 15, 15), [16, 37, 91, 255]);
});

// ---------- decoder: estrutura montada à mão ----------
test('disposal 2 limpa p/ transparente e disposal 3 restaura o anterior', () => {
  const palette = [RED, GREEN, BLUE, BLACK];
  const full = (index, gce) => ({ indices: new Array(16).fill(index), gce });
  const patch = (index, gce) => ({
    left: 1, top: 1, width: 2, height: 2, indices: new Array(4).fill(index), gce,
  });
  // disposal 2: verde some (transparente), vermelho em volta fica.
  let gif = parseGIF(buildGIF({
    width: 4, height: 4, globalPalette: palette,
    frames: [
      full(0, { disposal: 1, delayCs: 10 }),
      patch(1, { disposal: 2, delayCs: 10 }),
      { left: 3, top: 3, width: 1, height: 1, indices: [2], gce: { disposal: 1, delayCs: 10 } },
    ],
  }));
  assert.equal(px(gif.frames[1], 4, 1, 1), '#00c800');
  assert.equal(px(gif.frames[2], 4, 1, 1), null); // limpo
  assert.equal(px(gif.frames[2], 4, 0, 0), '#ff0000');
  assert.equal(px(gif.frames[2], 4, 3, 3), '#0000ff');
  assert.deepEqual(gif.frames.map((f) => f.disposal), [1, 2, 1]);
  // disposal 3: verde some e o vermelho de baixo volta.
  gif = parseGIF(buildGIF({
    width: 4, height: 4, globalPalette: palette,
    frames: [
      full(0, { disposal: 1, delayCs: 10 }),
      patch(1, { disposal: 3, delayCs: 10 }),
      { left: 3, top: 3, width: 1, height: 1, indices: [2], gce: { disposal: 0, delayCs: 10 } },
    ],
  }));
  assert.equal(px(gif.frames[2], 4, 1, 1), '#ff0000'); // restaurado
  assert.equal(px(gif.frames[2], 4, 3, 3), '#0000ff');
});

test('paleta local por frame, sem paleta global; GIF87a sem GCE', () => {
  const gif = parseGIF(buildGIF({
    width: 2, height: 1, version: '87a',
    frames: [
      { indices: [0, 1], localPalette: [RED, GREEN] },
      { indices: [0, 1], localPalette: [BLUE, BLACK] },
    ],
  }));
  assert.equal(gif.version, '87a');
  assert.deepEqual(frameHexes(gif, 0), ['#ff0000', '#00c800']);
  // Sem disposal, frame 2 pinta por cima com a paleta dele.
  assert.deepEqual(frameHexes(gif, 1), ['#0000ff', '#000000']);
  assert.equal(gif.backgroundColor, null);
  // Sem GCE: delay cru 0, piso de 20ms.
  assert.equal(gif.frames[0].rawDelayCs, 0);
  assert.equal(gif.frames[0].delayMs, 20);
});

test('interlace: linhas reordenadas voltam ao lugar', () => {
  const height = 16, width = 2;
  const palette = Array.from({ length: 16 }, (_, i) => [i * 16, 0, 0]);
  // Linha y tem cor palette[y]; no arquivo interlaçado a ordem é
  // 0,8,4,12,2,6,10,14,1,3,5,...
  const order = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
    for (let y = start; y < height; y += step) order.push(y);
  }
  const indices = order.flatMap((y) => [y, y]);
  const gif = parseGIF(buildGIF({
    width, height, globalPalette: palette,
    frames: [{ indices, interlaced: true, minCodeSize: 4, gce: { delayCs: 5 } }],
  }));
  assert.equal(gif.frames[0].interlaced, true);
  for (let y = 0; y < height; y++) {
    assert.equal(px(gif.frames[0], width, 0, y), rgbToHex(y * 16, 0, 0), `linha ${y}`);
  }
});

test('extensões: comentário, texto e desconhecida são puladas; delay 1cs tem piso', () => {
  const comment = [0x21, 0xfe, 5, ...[...'oi :)'].map((c) => c.charCodeAt(0)), 0];
  const unknown = [0x21, 0x99, 3, 1, 2, 3, 2, 4, 5, 0];
  const plainText = [0x21, 0x01, 12, ...new Array(12).fill(0), 2, 65, 66, 0];
  const gif = parseGIF(buildGIF({
    width: 1, height: 1, globalPalette: [RED, GREEN], loop: 5,
    beforeFrames: [...comment, ...unknown, ...plainText],
    frames: [{ indices: [1], gce: { delayCs: 1, transparentIndex: 0 } }],
  }));
  assert.equal(gif.loopCount, 5);
  assert.equal(gif.frames[0].rawDelayCs, 1);
  assert.equal(gif.frames[0].delayMs, 20); // piso documentado
  assert.equal(gif.frames[0].transparentIndex, 0);
  assert.deepEqual(frameHexes(gif, 0), ['#00c800']);
});

test('erros honestos: assinatura, truncado, LZW corrompido, sem frames', () => {
  assert.equal(isGIF(new TextEncoder().encode('GIF89a....')), true);
  assert.equal(isGIF(new TextEncoder().encode('PNG....')), false);
  assert.throws(() => parseGIF(new TextEncoder().encode('não é gif')),
    /não é um GIF/);
  const good = encodeGIF(
    [{ pixels: ['#ff0000', '#00c800', '#0000ff', null], durationMs: 100 }], 2, 2);
  assert.throws(() => parseGIF(good.subarray(0, good.length - 3)), /truncado|corrompido/);
  assert.throws(() => parseGIF(good.subarray(0, 10)), /truncado/);
  // LZW: clear, literal 0, código 7 (dicionário só vai até 6) = corrompido.
  const corrupt = buildGIF({
    width: 4, height: 1, globalPalette: [RED, GREEN, BLUE, BLACK],
    frames: [{ indices: [0, 0, 0, 0], rawLzw: (() => {
      const codes = [4, 0, 7, 5]; // clear, 0, inválido, eoi (3 bits cada)
      let buffer = 0, bits = 0; const bytes = [];
      for (const code of codes) {
        buffer |= code << bits; bits += 3;
        while (bits >= 8) { bytes.push(buffer & 255); buffer >>= 8; bits -= 8; }
      }
      if (bits) bytes.push(buffer & 255);
      return [bytes.length, ...bytes, 0];
    })() }],
  });
  assert.throws(() => parseGIF(corrupt), /corrompido: código LZW 7/);
  // Só header + trailer: sem frames.
  const empty = buildGIF({ width: 2, height: 2, globalPalette: [RED, GREEN], frames: [] });
  assert.throws(() => parseGIF(empty), /sem nenhum frame/);
  // Índice fora da paleta.
  const badIndex = buildGIF({
    width: 1, height: 1, globalPalette: [RED, GREEN],
    frames: [{ indices: [3] }],
  });
  assert.throws(() => parseGIF(badIndex), /fora da paleta/);
});

test('limites: maxFrames trunca sinalizando, maxPixels/maxBytes erram', () => {
  const frames = Array.from({ length: 6 }, (_, i) => ({
    pixels: [i % 2 ? '#ff0000' : '#00c800'], durationMs: 100,
  }));
  const bytes = encodeGIF(frames, 1, 1);
  const gif = parseGIF(bytes, { maxFrames: 4 });
  assert.equal(gif.frames.length, 4);
  assert.equal(gif.totalFrameCount, 6);
  assert.equal(gif.truncated, true);
  assert.match(gif.warnings.join(' '), /6 frames/);
  const big = buildGIF({
    width: 100, height: 100, globalPalette: [RED, GREEN],
    frames: [{ indices: new Array(10000).fill(0) }],
  });
  assert.throws(() => parseGIF(big, { maxPixels: 9999 }), /100x100.*limite 9999/);
  assert.throws(() => parseGIF(bytes, { maxBytes: 10 }), /grande demais/);
  // Trailer ausente com frame completo: aceita com warning.
  const noTrailer = parseGIF(bytes.subarray(0, bytes.length - 1));
  assert.equal(noTrailer.frames.length, 6);
  assert.match(noTrailer.warnings.join(' '), /sem trailer/);
});

// ---------- conversão ----------
const knownGif = () => parseGIF(encodeGIF([
  { pixels: ['#ff0000', null, '#00c800', '#0000ff'], durationMs: 100 },
  { pixels: [null, '#ff0000', '#00c800', null], durationMs: 200 },
  { pixels: ['#0000ff', '#0000ff', null, '#ff0000'], durationMs: 300 },
], 2, 2));

test('preserve: pixels idênticos, paleta real, durações e loop', () => {
  const result = gifToProjectFrames(knownGif());
  assert.equal(result.mode, 'preserve');
  assert.equal(result.width, 2);
  assert.equal(result.loopCount, 0);
  assert.deepEqual(result.frames.map((f) => f.durationMs), [100, 200, 300]);
  assert.deepEqual(result.frames[0].pixels, ['#ff0000', null, '#00c800', '#0000ff']);
  assert.deepEqual(result.frames[2].pixels, ['#0000ff', '#0000ff', null, '#ff0000']);
  assert.deepEqual([...result.palette].sort(), ['#0000ff', '#00c800', '#ff0000']);
  assert.equal(result.source.keptFrameCount, 3);
  assert.equal(result.source.sampledOut, 0);
});

test('amostragem soma durações dos pulados; maxFrames sobe o passo', () => {
  const frames = Array.from({ length: 6 }, () => ({
    pixels: ['#ff0000'], durationMs: 100,
  }));
  const gif = parseGIF(encodeGIF(frames, 1, 1));
  const sampled = gifToProjectFrames(gif, { sampleEvery: 2 });
  assert.equal(sampled.frames.length, 3);
  assert.deepEqual(sampled.frames.map((f) => f.durationMs), [200, 200, 200]);
  assert.equal(sampled.source.sampleEvery, 2);
  assert.equal(sampled.source.sampledOut, 3);
  assert.match(sampled.warnings.join(' '), /Amostragem/);
  const capped = gifToProjectFrames(gif, { maxFrames: 2 });
  assert.equal(capped.frames.length, 2);
  assert.deepEqual(capped.frames.map((f) => f.durationMs), [300, 300]);
  // Tempo total preservado nos dois casos.
  for (const r of [sampled, capped]) {
    assert.equal(r.frames.reduce((s, f) => s + f.durationMs, 0), 600);
  }
});

test('detectPixelGrid: arte escalada 3x detecta e reduz sem perda', () => {
  seed = 99;
  const colors = ['#ff0000', '#00c800', '#0000ff', '#ffff00', null];
  const art = Array.from({ length: 12 * 9 },
    () => colors[Math.floor(rnd() * colors.length)]);
  const gif = parseGIF(encodeGIF(
    [{ pixels: art, durationMs: 100 }, { pixels: [...art].reverse(), durationMs: 100 }],
    12, 9, { scale: 3 }));
  assert.equal(gif.width, 36);
  const grid = detectPixelGrid(gif);
  assert.deepEqual(grid, { factor: 3, width: 12, height: 9, exact: true });
  const reduced = gifToProjectFrames(gif, { reduceGrid: true });
  assert.equal(reduced.width, 12);
  assert.deepEqual(reduced.frames[0].pixels, art);
  assert.deepEqual(reduced.frames[1].pixels, [...art].reverse());
  // Sem reduceGrid, preserve mantém o tamanho original.
  assert.equal(gifToProjectFrames(gif).width, 36);
  // GIF comum (ruído) não inventa grade.
  seed = 5;
  const noisy = Array.from({ length: 20 * 20 },
    () => rgbToHex(Math.floor(rnd() * 4) * 64, Math.floor(rnd() * 4) * 64, Math.floor(rnd() * 4) * 64));
  const noisyGif = parseGIF(encodeGIF([{ pixels: noisy, durationMs: 100 }], 20, 20));
  assert.equal(detectPixelGrid(noisyGif), null);
});

test('preserve acima do limite: reduz por fator exato ou erra claro', () => {
  seed = 99;
  const colors = ['#ff0000', '#00c800', '#0000ff', '#ffff00'];
  const art = Array.from({ length: 12 * 9 },
    () => colors[Math.floor(rnd() * colors.length)]);
  const scaled = parseGIF(encodeGIF(
    [{ pixels: art, durationMs: 100 }], 12, 9, { scale: 3 }));
  const fitted = gifToProjectFrames(scaled, { maxWidth: 16, maxHeight: 16 });
  assert.equal(fitted.width, 12);
  assert.deepEqual(fitted.frames[0].pixels, art);
  // Ruído grande sem grade: erro pedindo convert, nada de perda silenciosa.
  seed = 5;
  const noisy = Array.from({ length: 20 * 20 },
    () => rgbToHex(Math.floor(rnd() * 4) * 64, Math.floor(rnd() * 4) * 64, Math.floor(rnd() * 4) * 64));
  const noisyGif = parseGIF(encodeGIF([{ pixels: noisy, durationMs: 100 }], 20, 20));
  assert.throws(() => gifToProjectFrames(noisyGif, { maxWidth: 16, maxHeight: 16 }),
    /Use o modo convert/);
  assert.throws(() => gifToProjectFrames(scaled, { gridFactor: 2 }),
    /não são uniformes|não divide/);
});

test('convert: paleta compartilhada única p/ todos os frames', () => {
  // Frames com cores disjuntas: paleta por frame divergiria; a
  // compartilhada tem que cobrir todos com no máximo `colors` cores.
  seed = 1234;
  const mkFrame = (base) => Array.from({ length: 24 * 24 }, () => {
    const v = Math.floor(rnd() * 16) * 12;
    return base === 'warm' ? rgbToHex(55 + v, v >> 2, 0) : rgbToHex(0, v >> 2, 55 + v);
  });
  const gif = parseGIF(encodeGIF([
    { pixels: mkFrame('warm'), durationMs: 100 },
    { pixels: mkFrame('cool'), durationMs: 100 },
    { pixels: mkFrame('warm'), durationMs: 100 },
  ], 24, 24));
  for (const dither of ['none', 'floyd', 'bayer', 'atkinson']) {
    const result = gifToProjectFrames(gif,
      { mode: 'convert', width: 12, colors: 4, dither });
    assert.equal(result.width, 12);
    assert.equal(result.height, 12);
    assert.ok(result.palette.length <= 4, `${dither}: paleta ${result.palette.length}`);
    const palette = new Set(result.palette);
    for (const frame of result.frames) {
      for (const hex of frame.pixels) {
        assert.ok(hex === null || palette.has(hex),
          `${dither}: ${hex} fora da paleta compartilhada`);
      }
    }
  }
  // Preset básico aplica resolução/cores/dither dele.
  const preset = gifToProjectFrames(gif, { mode: 'convert', preset: '8-bit' });
  assert.equal(preset.width, 32);
  assert.ok(preset.palette.length <= 17); // 16 + contorno
  assert.throws(() => gifToProjectFrames(gif, { mode: 'convert', preset: 'x' }),
    /Preset desconhecido/);
  assert.throws(() => gifToProjectFrames(gif, { mode: 'x' }), /Modo inválido/);
});

test('convert preserva transparência e proporção com uma dimensão só', () => {
  const gif = parseGIF(encodeGIF([{
    pixels: Array.from({ length: 40 * 20 },
      (_, i) => (i % 40 < 20 ? '#ff0000' : null)),
    durationMs: 100,
  }], 40, 20));
  const result = gifToProjectFrames(gif,
    { mode: 'convert', width: 20, colors: 4, dither: 'none' });
  assert.equal(result.height, 10);
  const pixels = result.frames[0].pixels;
  assert.ok(pixels.slice(0, 10).every((hex) => hex !== null));
  assert.ok(pixels.slice(10, 20).every((hex) => hex === null));
});

test('UI: mountGifImport exige container (sem DOM nos testes)', () => {
  assert.throws(() => mountGifImport(null, {}), /container é obrigatório/);
});
