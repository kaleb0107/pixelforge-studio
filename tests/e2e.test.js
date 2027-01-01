// Ponta a ponta (automatizável) dos 14 testes obrigatórios da missão híbrida:
// foto/transparência/quantização/dithering/resize/paleta/sprite/layers/undo/
// PNG(canvas é UI; aqui o buffer+metadados)/GIF/spritesheet/animação/recuperação.
// A geração IA real foi testada 1x de verdade (docs/research-assets/ai-*);
// aqui o fetch é mockado para não gastar o rate limit do provedor gratuito.
import test from 'node:test';
import assert from 'node:assert/strict';
import { processImage, createImage, analyzeImage } from '../js/core/processing.js';
import { generateImage } from '../js/core/ai.js';
import { createProject, addLayer, addGroup, assignLayerToGroup, serializeProject, deserializeProject, compositeFrame } from '../js/core/project.js';
import { History, makePixelPatch, applyRect } from '../js/core/history.js';
import { createReference, validateConsistency, promptFromReference } from '../js/core/consistency.js';
import { generateProceduralAnimation, validateFrames } from '../js/core/animation-assist.js';
import { spritesheetLayout, spritesheetMetadata } from '../js/core/spritesheet.js';
import { encodeGIF } from '../js/core/gif.js';

function syntheticPhoto(size = 128) {
  const img = createImage(size, size, [200, 210, 220, 255]); // fundo claro
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const dx = x - size / 2, dy = y - size / 2;
    if (dx * dx + dy * dy < (size / 4) ** 2) { // corpo
      img.data[i] = 180; img.data[i + 1] = 40 + (y % 30); img.data[i + 2] = 60;
    }
    if (Math.abs(dx) < 4 && dy > -size / 3 && dy < size / 3) { // espada
      img.data[i] = 60; img.data[i + 1] = 120; img.data[i + 2] = 230;
    }
  }
  return img;
}
const toPixels = (img) => {
  const out = new Array(img.width * img.height).fill(null);
  for (let i = 0; i < out.length; i++) {
    const a = img.data[i * 4 + 3];
    if (a < 128) continue;
    out[i] = '#' + [0, 1, 2].map((c) => img.data[i * 4 + c].toString(16).padStart(2, '0')).join('');
  }
  return out;
};

test('e2e: prompt IA (mock) -> processamento -> editor -> animação -> export -> reabrir', async () => {
  // 1. IA: provedor real chamado via fetch mockado (URL/seed conferidos)
  let calledUrl = '';
  const gen = await generateImage({
    prompt: 'cavaleiro medieval capa vermelha', style: '16-bit', seed: 7,
    fetchImpl: async (url) => {
      calledUrl = url;
      return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });
    },
  });
  assert.match(calledUrl, /image\.pollinations\.ai\/prompt\//);
  assert.equal(gen.seed, 7);
  assert.ok(gen.warnings.length >= 1); // logo/rate-limit avisados

  // 2. Processamento: foto -> pixel 64x64, fundo removido, paleta travada
  const photo = syntheticPhoto();
  const { image, palette, stats } = processImage(photo, {
    preset: '16-bit', width: 64, height: 64, removeBackground: true, bgTolerance: 80,
    artifacts: true, outline: true, ditherIntensity: 1,
  });
  assert.equal(image.width, 64);
  assert.ok(palette.length <= 32);
  assert.ok(analyzeImage(image).transparentPercent > 20, 'fundo virou transparência');
  assert.ok(stats.stagesApplied.length >= 4);

  // 3. Editor: vira camada em grupo, edição manual, undo/redo por patch
  const project = createProject({ width: 64, height: 64, frames: 1, name: 'E2E' });
  const group = addGroup(project, 'Personagem');
  const layer = addLayer(project, 'Cavaleiro', group.id);
  assignLayerToGroup(project, layer.id, group.id);
  const cells = project.frames[0].cells[layer.id];
  cells.splice(0, cells.length, ...toPixels(image));
  const before = [...cells];
  cells[0] = '#ff0000';
  const history = new History();
  const patch = makePixelPatch(project.frames[0].id, layer.id, before, cells, 64, 64);
  history.push(patch);
  applyRect(cells, 64, patch.rect, patch.before);
  assert.notEqual(cells[0], '#ff0000', 'undo reverteu');
  applyRect(cells, 64, patch.rect, patch.after);
  assert.equal(cells[0], '#ff0000', 'redo reaplicou');
  cells[0] = before[0];

  // 4. Consistência: referência do personagem + validação numérica
  const ref = createReference({ name: 'Cavaleiro', buffer: cells, width: 64, height: 64, notes: 'capa vermelha', seedBase: 7 });
  assert.ok(ref.palette.length > 0);
  assert.match(promptFromReference(ref, 'walk'), /Cavaleiro/);
  const check = validateConsistency(cells, 64, 64, cells, 64, 64);
  assert.equal(check.score, 1);

  // 5. Animação procedural rotulada + validação de frames
  const frames = generateProceduralAnimation(cells, 64, 64, 'idle', 4);
  const report = validateFrames(frames, 64, 64, ref.palette);
  assert.equal(report.dimsOk, true);
  assert.equal(report.emptyFrames.length, 0);
  assert.ok(report.distinctFrames >= 2, 'frames não são cópias');

  // 6. Export: spritesheet layout+JSON e GIF válido
  const layout = spritesheetLayout(64, 64, frames.length, { columns: 2, spacing: 2, padding: 1 });
  const meta = spritesheetMetadata(project, layout);
  assert.ok(JSON.stringify(meta).length > 10);
  const gif = encodeGIF(frames.map((pixels) => ({ pixels, durationMs: 125 })), 64, 64);
  const bytes = gif instanceof Uint8Array ? gif : new Uint8Array(gif);
  assert.equal(String.fromCharCode(...bytes.slice(0, 6)), 'GIF89a');

  // 7. Salvar/reabrir sem perder camadas/grupos/frames/paleta
  project.references = [ref];
  const reopened = deserializeProject(serializeProject(project));
  assert.equal(reopened.layers.length, project.layers.length);
  assert.equal(reopened.groups.length, 1);
  assert.deepEqual(compositeFrame(reopened, 0), compositeFrame(project, 0));
  if ('references' in reopened) assert.equal(reopened.references[0].name, 'Cavaleiro');
});

test('e2e 0.3.0: GIF -> animação editável -> GIF; filme+tilemap no projeto; batch/biblioteca/presets', async () => {
  const { parseGIF } = await import('../js/core/gif-decode.js');
  const { gifToProjectFrames } = await import('../js/core/gif-import.js');
  const { createFilm, addScene, totalDurationMs, migrateFilm } = await import('../js/core/cinematic.js');
  const { createTilemap, setTile, setTileCollision, serializeTilemap, deserializeTilemap } = await import('../js/core/tilemap.js');
  const { buildSheetMetadata, generateGodotSpriteFrames, generateUnityJSON } = await import('../js/core/engine-presets.js');
  const { processImageBatch } = await import('../js/core/batch.js');
  const { createLibrary, createMemoryStorage, listProfessionalPresets } = await import('../js/core/library.js');

  // GIF animado -> frames do projeto (preserve) -> export GIF -> decode
  const mk = (color) => Array.from({ length: 16 * 16 }, (_, i) => (i % 17 === 0 ? null : color));
  const gifBytes = encodeGIF([
    { pixels: mk('#ff0000'), durationMs: 100 },
    { pixels: mk('#00ff00'), durationMs: 200 },
    { pixels: mk('#0000ff'), durationMs: 300 },
  ], 16, 16);
  const decoded = parseGIF(gifBytes instanceof Uint8Array ? gifBytes : new Uint8Array(gifBytes));
  assert.equal(decoded.frames.length, 3);
  const imported = gifToProjectFrames(decoded, { mode: 'preserve' });
  assert.deepEqual(imported.frames.map((f) => f.durationMs), [100, 200, 300]);

  const project = createProject({ width: 16, height: 16, frames: 1, name: 'GIF E2E' });
  const layer = project.layers[0];
  project.frames = imported.frames.map((f) => ({
    id: `f-${Math.random()}`, durationMs: f.durationMs, cells: { [layer.id]: [...f.pixels] },
  }));
  const reexported = encodeGIF(
    project.frames.map((f) => ({ pixels: compositeFrame(project, project.frames.indexOf(f)), durationMs: f.durationMs })),
    16, 16);
  assert.equal(parseGIF(reexported instanceof Uint8Array ? reexported : new Uint8Array(reexported)).frames.length, 3);

  // Filme + tilemap salvam e reabrem dentro do projeto; antigo migra
  const film = createFilm('9:16');
  addScene(film, { name: 'Final', durationMs: 2000, transition: { type: 'fade', durationMs: 500 } });
  project.film = film;
  const map = createTilemap({ cols: 4, rows: 3, tileWidth: 16, tileHeight: 16, layers: 1 });
  setTile(map, 0, 1, 1, 2); setTileCollision(map, 2, true);
  project.tilemap = JSON.parse(serializeTilemap(map));
  const reopened = deserializeProject(serializeProject(project));
  assert.equal(migrateFilm(reopened.film).scenes.length, 2);
  assert.equal(totalDurationMs(migrateFilm(reopened.film)), totalDurationMs(film));
  assert.equal(deserializeTilemap(reopened.tilemap).layers[0].tiles[5], 2);
  const old = deserializeProject(serializeProject(createProject({ width: 8, height: 8 })));
  assert.equal(old.film, null); assert.equal(old.tilemap, null);

  // Presets de engine parseáveis a partir dos frames
  const meta = buildSheetMetadata({
    frames: imported.frames.map((f, i) => ({ name: `walk_${i}`, width: 16, height: 16, durationMs: f.durationMs })),
    hitbox: { x: 2, y: 2, w: 12, h: 14 }, pivot: { x: 0.5, y: 1 },
    animations: [{ name: 'walk', frames: [0, 1, 2], fps: 8, loop: true }],
  });
  assert.match(generateGodotSpriteFrames(meta), /SpriteFrames/);
  assert.equal(JSON.parse(generateUnityJSON(meta)).sprites.length, 3);

  // Batch + biblioteca + presets profissionais
  const batch = await processImageBatch(
    [{ name: 'a', image: syntheticPhoto(64) }, { name: 'b', image: syntheticPhoto(64) }],
    { preset: '16-bit', width: 32, height: 32 });
  assert.equal(batch.filter((r) => r.ok).length, 2);
  const lib = createLibrary({ storage: createMemoryStorage() });
  lib.add({ kind: 'palette', name: 'E2E', data: { colors: ['#ff0000', '#00ff00'] } });
  assert.equal(lib.search('e2e').length, 1);
  assert.ok(listProfessionalPresets().length >= 4);
});
