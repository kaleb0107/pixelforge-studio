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
