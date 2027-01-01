// Pro Tools 0.3.0: fila batch, lote com pipeline real, biblioteca local
// de assets e presets profissionais (core/batch.js + core/library.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBatchQueue, processImageBatch } from '../js/core/batch.js';
import {
  createLibrary, createMemoryStorage, createSpriteAsset, createPaletteAsset,
  createCharacterAsset, createPresetAsset, serializeLibrary, deserializeLibrary,
  parseLibrary, listProfessionalPresets, getProfessionalPreset, applyPreset,
  presetToPipelineConfig, normalizePresetConfig, ASSET_KINDS,
} from '../js/core/library.js';
import { createImage, processImage } from '../js/core/processing.js';
import { hexToRgb, rgbToHex } from '../js/core/color.js';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
function gradientImage(width, height) {
  const img = createImage(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      img.data.set([
        Math.round((x / Math.max(1, width - 1)) * 255),
        Math.round((y / Math.max(1, height - 1)) * 255),
        128, 255,
      ], (y * width + x) * 4);
    }
  }
  return img;
}
const opaqueHexes = (img) => {
  const set = new Set();
  for (let i = 0; i < img.width * img.height; i++) {
    const o = i * 4;
    if (img.data[o + 3] >= 128) set.add(rgbToHex(img.data[o], img.data[o + 1], img.data[o + 2]));
  }
  return set;
};

// ---------------------------------------------------------------- fila
test('fila: resultados na ordem de entrada mesmo terminando fora de ordem', async () => {
  const queue = createBatchQueue({ concurrency: 3 });
  queue.add({ name: 'lento', run: async () => { await delay(30); return 'A'; } });
  queue.add({ name: 'medio', run: async () => { await delay(15); return 'B'; } });
  queue.add({ name: 'rapido', run: async () => 'C' });
  const results = await queue.run();
  assert.deepEqual(results.map((r) => [r.name, r.ok, r.result]), [
    ['lento', true, 'A'], ['medio', true, 'B'], ['rapido', true, 'C'],
  ]);
  assert.equal(queue.getState().done, 3);
  assert.equal(queue.getState().percent, 100);
});

test('fila: concorrência respeitada e progresso com done/total/item atual', async () => {
  let active = 0, maxActive = 0;
  const events = [];
  const queue = createBatchQueue({
    concurrency: 2,
    onProgress: (e) => events.push(e),
  });
  for (let i = 0; i < 5; i++) {
    queue.add({
      name: `job-${i}`,
      run: async () => {
        active++; maxActive = Math.max(maxActive, active);
        await delay(10);
        active--;
        return i;
      },
    });
  }
  await queue.run();
  assert.equal(maxActive, 2);
  const starts = events.filter((e) => e.phase === 'start');
  assert.deepEqual(starts.map((e) => e.current), ['job-0', 'job-1', 'job-2', 'job-3', 'job-4']);
  assert.ok(starts.every((e) => e.total === 5));
  const finish = events.at(-1);
  assert.equal(finish.phase, 'finish');
  assert.equal(finish.done, 5);
  assert.equal(finish.total, 5);
  assert.equal(finish.percent, 100);
  assert.equal(finish.current, null);
});

test('fila: erro de um item não derruba os outros', async () => {
  const queue = createBatchQueue({ concurrency: 2 });
  queue.add({ name: 'ok-1', run: async () => 1 });
  queue.add({ name: 'quebra', run: async () => { throw new Error('explodiu'); } });
  queue.add({ name: 'ok-2', run: () => 2 }); // run síncrono também vale
  const results = await queue.run(); // não rejeita
  assert.deepEqual(results.map((r) => r.status), ['done', 'error', 'done']);
  assert.equal(results[1].ok, false);
  assert.match(results[1].error.message, /explodiu/);
  assert.equal(queue.getState().failed, 1);
});

test('fila: cancelamento marca pendentes e deixa o atual terminar', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const queue = createBatchQueue({ concurrency: 1 });
  queue.add({ name: 'atual', run: async () => { await gate; return 'feito'; } });
  queue.add({ name: 'pendente-1', run: async () => 'não roda' });
  queue.add({ name: 'pendente-2', run: async () => 'não roda' });
  const promise = queue.run();
  await delay(5);
  assert.equal(queue.cancel(), true);
  release();
  const results = await promise;
  assert.deepEqual(results.map((r) => r.status), ['done', 'cancelled', 'cancelled']);
  assert.equal(results[0].result, 'feito');
  assert.equal(results[1].cancelled, true);
  assert.equal(queue.getState().cancelled, 2);
});

test('fila: job que ouve o AbortSignal conta como cancelado', async () => {
  const queue = createBatchQueue({ concurrency: 1 });
  queue.add({
    name: 'longo',
    run: ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        const err = new Error('abortado');
        err.name = 'AbortError';
        reject(err);
      });
    }),
  });
  queue.add({ name: 'depois', run: async () => 'não roda' });
  const promise = queue.run();
  await delay(5);
  queue.cancel();
  const results = await promise;
  assert.deepEqual(results.map((r) => r.status), ['cancelled', 'cancelled']);
});

test('fila: add durante a execução entra na mesma rodada', async () => {
  const queue = createBatchQueue({ concurrency: 1 });
  queue.add({
    name: 'primeiro',
    run: async () => {
      queue.add({ name: 'entrou-depois', run: async () => 2 });
      return 1;
    },
  });
  const results = await queue.run();
  assert.deepEqual(results.map((r) => [r.name, r.result]), [
    ['primeiro', 1], ['entrou-depois', 2],
  ]);
});

test('fila: add valida job, clear só parado, run de novo pega job novo', async () => {
  const queue = createBatchQueue();
  assert.throws(() => queue.add({ name: 'sem run' }), /run/);
  queue.add({ name: 'a', run: async () => 1 });
  assert.deepEqual((await queue.run()).map((r) => r.result), [1]);
  queue.add({ name: 'b', run: async () => 2 });
  assert.deepEqual((await queue.run()).map((r) => r.result), [1, 2]);
  assert.equal(queue.clear(), true);
  assert.equal(queue.getState().total, 0);
  assert.deepEqual(await queue.run(), []);
});

// ---------------------------------------------------------------- batch
test('batch: pipeline real em pixels sintéticos, erro isolado, yield entre itens', async () => {
  let yields = 0;
  const items = [
    { name: 'gradiente.png', image: gradientImage(16, 16) },
    { name: 'quebrada.png', image: { data: new Uint8ClampedArray(4), width: 8, height: 8 } },
    { name: 'solida.png', data: createImage(8, 4, [200, 40, 40, 255]).data, width: 8, height: 4 },
  ];
  const results = await processImageBatch(
    items,
    { width: 8, height: 8, colors: 4, dither: 'bayer', ditherIntensity: 1 },
    null,
    { yieldFn: async () => { yields++; } },
  );
  assert.equal(yields, items.length - 1); // cede entre itens, não antes do 1º
  assert.deepEqual(results.map((r) => [r.name, r.ok]), [
    ['gradiente.png', true], ['quebrada.png', false], ['solida.png', true],
  ]);
  const first = results[0].result;
  assert.equal(first.image.width, 8);
  assert.equal(first.image.height, 8);
  assert.ok(first.palette.length <= 4);
  // Dither cheio: só cores da paleta na saída.
  for (const hex of opaqueHexes(first.image)) assert.ok(first.palette.includes(hex), hex);
  assert.ok(results[1].error instanceof Error);
  assert.equal(results[2].result.image.width, 8);
});

test('batch: processFn customizado recebe imagem/config/item e erro isola', async () => {
  const seen = [];
  const results = await processImageBatch(
    [{ name: 'a', image: gradientImage(4, 4) }, { name: 'b', image: gradientImage(4, 4) }],
    { width: 2, height: 2, colors: 2, dither: 'none' },
    (image, config, item, index) => {
      seen.push([item.name, index, config.width]);
      if (item.name === 'b') throw new Error('falha proposital');
      return processImage(image, config);
    },
  );
  assert.deepEqual(seen, [['a', 0, 2], ['b', 1, 2]]);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].result.image.width, 2);
  assert.equal(results[1].ok, false);
  assert.match(results[1].error.message, /proposital/);
});

test('batch: cancelamento via promise.cancel/onQueue', async () => {
  let queueRef = null;
  const promise = processImageBatch(
    [0, 1, 2].map((i) => ({ name: `img-${i}`, image: gradientImage(8, 8) })),
    { width: 4, height: 4, colors: 4, dither: 'none' },
    async (image, config) => { await delay(15); return processImage(image, config); },
    { onQueue: (q) => { queueRef = q; } },
  );
  assert.ok(queueRef);
  assert.equal(typeof promise.cancel, 'function');
  await delay(5);
  promise.cancel();
  const results = await promise;
  assert.equal(results[0].status, 'done'); // atual termina
  assert.deepEqual(results.slice(1).map((r) => r.status), ['cancelled', 'cancelled']);
  await assert.rejects(async () => { throw new Error('x'); }); // sanidade do harness
  assert.throws(() => processImageBatch('não-array'), /array/);
  assert.deepEqual(await processImageBatch([], {}), []);
});

// ---------------------------------------------------------------- biblioteca
function makeLibrary(opts = {}) {
  let n = 0;
  return createLibrary({
    storage: createMemoryStorage(),
    now: () => new Date('2027-01-01T12:00:00Z'),
    idFactory: (kind) => `${kind}-teste-${++n}`,
    ...opts,
  });
}

test('biblioteca: CRUD dos 4 tipos, busca sem acento e filtro', () => {
  const lib = makeLibrary();
  const sprite = lib.add(createSpriteAsset('Herói', ['#ff0000', null, null, '#00ff00'], 2, 2));
  const palette = lib.add(createPaletteAsset('Paleta do Herói', ['#FF0000', '#00ff00', '#ff0000']));
  const character = lib.add(createCharacterAsset('Herói', {
    description: 'capa vermelha', palette: ['#ff0000'], seedBase: 42,
  }));
  const preset = lib.add(createPresetAsset('Meu preset', { width: 32, colors: 16, dither: 'bayer' }));
  assert.deepEqual(ASSET_KINDS, ['sprite', 'palette', 'character', 'preset']);
  assert.equal(lib.count, 4);
  assert.equal(sprite.createdAt, '2027-01-01T12:00:00.000Z');
  assert.deepEqual(palette.data.colors, ['#ff0000', '#00ff00']); // normaliza e deduplica
  assert.equal(character.data.seedBase, 42);
  assert.equal(preset.kind, 'preset');

  assert.equal(lib.search('heroi').length, 3); // sem acento, nos 3 nomes
  assert.equal(lib.search('capa').length, 1); // descrição do personagem
  assert.equal(lib.filter('palette').length, 1);
  assert.equal(lib.list({ kind: 'sprite', query: 'heroi' }).length, 1);
  assert.throws(() => lib.list({ kind: 'video' }), /tipo desconhecido/);

  assert.equal(lib.rename(sprite.id, 'Herói v2'), true);
  assert.equal(lib.get(sprite.id).name, 'Herói v2');
  assert.equal(lib.rename('inexistente', 'x'), false);
  assert.throws(() => lib.rename(sprite.id, '   '), /nome/);
  assert.equal(lib.remove(palette.id), true);
  assert.equal(lib.remove(palette.id), false);
  assert.equal(lib.count, 3);
  // Cópias: mexer no retorno não altera a biblioteca.
  const copy = lib.get(sprite.id);
  copy.data.pixels[0] = '#000000';
  assert.equal(lib.get(sprite.id).data.pixels[0], '#ff0000');
});

test('biblioteca: validação honesta por tipo', () => {
  const lib = makeLibrary();
  assert.throws(() => lib.add({ kind: 'sprite', name: 'x', data: { width: 2, height: 2, pixels: ['#fff'] } }), /pixels/);
  assert.throws(() => lib.add(createPaletteAsset('vazia', ['não-é-cor'])), /cor válida/);
  assert.throws(() => lib.add({ kind: 'video', name: 'x', data: {} }), /desconhecido/);
  assert.throws(() => lib.add({ kind: 'palette', name: ' ', data: { colors: ['#ff0000'] } }), /nome/);
  assert.equal(lib.count, 0); // nada entrou pela metade
});

test('biblioteca: persiste no adapter e recarrega em outra instância', () => {
  const storage = createMemoryStorage();
  const lib = makeLibrary({ storage });
  lib.add(createPaletteAsset('Guardada', ['#123456']));
  assert.equal(lib.persistent, true);
  assert.ok(storage.dump()['pf:library'].includes('Guardada'));

  const reopened = makeLibrary({ storage });
  assert.equal(reopened.count, 0);
  const report = reopened.load();
  assert.equal(report.loaded, true);
  assert.equal(reopened.search('guardada').length, 1);

  // Adapter read/write também é aceito.
  let text = null;
  const rw = makeLibrary({ storage: { read: () => text, write: (t) => { text = t; } } });
  rw.add(createPaletteAsset('RW', ['#abcdef']));
  assert.ok(text.includes('RW'));
});

test('biblioteca: limite de tamanho barra antes de gravar e não altera nada', () => {
  const storage = createMemoryStorage();
  const lib = makeLibrary({ storage, maxBytes: 600 });
  lib.add(createPaletteAsset('Pequena', ['#ff0000']));
  const before = storage.dump()['pf:library'];
  const bigPixels = new Array(64 * 64).fill('#aabbcc');
  assert.throws(
    () => lib.add(createSpriteAsset('Grande demais', bigPixels, 64, 64)),
    /Biblioteca cheia.*limite/,
  );
  assert.equal(lib.count, 1);
  assert.equal(storage.dump()['pf:library'], before);
  // Import que estoura também não muda nada.
  const huge = serializeLibrary({
    assets: [{ id: 'x', kind: 'sprite', name: 'Huge', createdAt: '2027-01-01T00:00:00Z',
      data: { width: 64, height: 64, pixels: bigPixels } }],
  });
  assert.throws(() => lib.importJSON(huge), /limite|cheia/);
  assert.equal(lib.count, 1);
});

test('biblioteca: falha de gravação (quota) desfaz a mutação', () => {
  const lib = makeLibrary({
    storage: {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => {},
    },
  });
  assert.throws(() => lib.add(createPaletteAsset('Sem espaço', ['#ff0000'])), /não deu para gravar/);
  assert.equal(lib.count, 0);
});

test('biblioteca: serialize/deserialize ida-e-volta e migração v0', () => {
  const lib = makeLibrary();
  lib.add(createSpriteAsset('Sprite', ['#ff0000'], 1, 1));
  lib.add(createPaletteAsset('Paleta', ['#00ff00']));
  const restored = deserializeLibrary(lib.serialize());
  assert.equal(restored.version, 1);
  assert.deepEqual(restored.assets.map((a) => a.name), ['Sprite', 'Paleta']);

  // Formato antigo: array puro, type/title/payload, kind em português,
  // asset inválido descartado e contado.
  const legacy = JSON.stringify([
    { type: 'paleta', title: 'Antiga', payload: { colors: ['#FF0000'] } },
    { kind: 'sprite', name: 'Quebrado', data: { width: 2, height: 2, pixels: [] } },
    { kind: 'personagem', name: 'Velho', data: { description: 'de antes' } },
  ]);
  const { library, dropped, migratedFrom } = parseLibrary(legacy);
  assert.equal(migratedFrom, 0);
  assert.equal(dropped, 1);
  assert.deepEqual(library.assets.map((a) => [a.kind, a.name]), [
    ['palette', 'Antiga'], ['character', 'Velho'],
  ]);
  assert.ok(library.assets.every((a) => a.id && a.createdAt));

  assert.throws(() => deserializeLibrary('{quebrado'), /JSON inválido/);
  assert.throws(() => deserializeLibrary('{"version":99,"assets":[]}'), /mais nova/);
  assert.throws(() => deserializeLibrary('{"foo":1}'), /assets/);
});

test('biblioteca: import merge gera id novo em colisão; replace troca tudo', () => {
  const lib = makeLibrary();
  const original = lib.add(createPaletteAsset('Original', ['#ff0000']));
  const incoming = serializeLibrary({
    assets: [
      { id: original.id, kind: 'palette', name: 'Cópia importada',
        createdAt: '2027-01-01T00:00:00Z', data: { colors: ['#00ff00'] } },
    ],
  });
  const merged = lib.importJSON(incoming, { mode: 'merge' });
  assert.equal(merged.added, 1);
  assert.equal(lib.count, 2);
  const ids = lib.list().map((a) => a.id);
  assert.equal(new Set(ids).size, 2);
  const replaced = lib.importJSON(incoming, { mode: 'replace' });
  assert.equal(replaced.total, 1);
  assert.equal(lib.list()[0].name, 'Cópia importada');
  assert.throws(() => lib.importJSON(incoming, { mode: 'apagar' }), /modo/);
});

// ---------------------------------------------------------------- presets
test('presets profissionais: os nomeados existem e aplicam no pipeline real', () => {
  const presets = listProfessionalPresets();
  const names = presets.map((p) => p.name);
  for (const expected of ['Sprite 32 RPG', 'Tileset 16', 'Retrato HD', 'GIF social']) {
    assert.ok(names.includes(expected), expected);
  }
  const source = gradientImage(64, 48);
  for (const preset of presets) {
    const applied = applyPreset(preset);
    assert.ok(applied.config.width >= 16);
    assert.ok(['png', 'gif'].includes(applied.export.format));
    assert.ok(applied.export.scale >= 1);
    const { image, palette } = processImage(source, applied.config);
    assert.equal(image.width, applied.config.width, preset.name);
    if (applied.config.height) assert.equal(image.height, applied.config.height, preset.name);
    assert.ok(palette.length <= applied.config.colors + 1, preset.name); // +contorno
  }
  // Tileset: sem dithering/contorno (emenda limpa) de verdade na config.
  const tileset = presetToPipelineConfig(getProfessionalPreset('tileset 16'));
  assert.equal(tileset.dither, 'none');
  assert.equal(tileset.outline, false);
  assert.equal(getProfessionalPreset('Ícone 16').id, 'icone-16');
  assert.equal(getProfessionalPreset('não existe'), null);
  // Cópia defensiva: mexer no retorno não altera o catálogo.
  presets[0].config.width = 999;
  assert.notEqual(listProfessionalPresets()[0].config.width, 999);
});

test('preset do usuário: salvar config atual e reaplicar (ida-e-volta completa)', () => {
  const lib = makeLibrary();
  const currentConfig = {
    width: 48, height: null, colors: 24, dither: 'atkinson', ditherIntensity: 0.8,
    contrast: 10, saturation: -5, shadow: 12, outline: true,
    outlineColor: '#1A1C2C', outlineThickness: 2, artifacts: true,
    removeBackground: true, bgTolerance: 40, palette: ['#FF0000', '#00ff00'],
    lixoDesconhecido: 'sai fora',
  };
  const saved = lib.savePreset('Meu estilo', currentConfig, {
    export: { format: 'gif', scale: 3, suffix: '-meu', fps: 8 },
    description: 'do meu jogo',
  });
  assert.equal(saved.data.config.lixoDesconhecido, undefined);
  assert.equal(saved.data.config.outlineColor, '#1a1c2c');

  // Exporta, importa em biblioteca nova e reaplica: mesma config/export.
  const other = makeLibrary();
  other.importJSON(lib.exportJSON());
  const restored = other.listPresets()[0];
  const applied = applyPreset(restored);
  assert.deepEqual(applied.config, saved.data.config);
  assert.deepEqual(applied.export, { format: 'gif', scale: 3, suffix: '-meu', fps: 8 });
  assert.equal(applied.description, 'do meu jogo');
  // E a config reaplicada roda no pipeline de verdade.
  const { image } = processImage(gradientImage(96, 96), applied.config);
  assert.equal(image.width, 48);
});

test('normalizePresetConfig: prende faixas, descarta lixo, erro claro em enum', () => {
  const cfg = normalizePresetConfig({ width: 99999, colors: 1, ditherIntensity: 7, outro: 1 });
  assert.equal(cfg.width, 1024);
  assert.equal(cfg.colors, 2);
  assert.equal(cfg.ditherIntensity, 1);
  assert.equal(cfg.outro, undefined);
  assert.throws(() => normalizePresetConfig({ dither: 'magico' }), /dither inválido/);
  assert.throws(() => normalizePresetConfig({ outlineColor: 'azul' }), /outlineColor/);
  assert.throws(() => applyPreset({ name: 'vazio' }), /sem config/);
  // hexToRgb só para garantir import usado em fixtures futuras
  assert.deepEqual(hexToRgb('#ff8000'), [255, 128, 0]);
});
