import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AiProviderError, POLLINATIONS_INFO, aiConfigProblem, buildPollinationsUrl,
  buildPrompt, clampPollinationsSize, cropRgbaBottom, generateImage,
  generateVariations, parseRetryAfter,
} from '../js/core/ai.js';
import { generateImage as generateImageUi } from '../js/ui/ai.js';
import {
  addVariation, createReference, deserializeReference, paletteFromBuffer,
  promptFromReference, serializeReference, validateConsistency,
} from '../js/core/consistency.js';
import {
  PROCEDURAL_ACTIONS, generateProceduralAnimation, validateFrames,
} from '../js/core/animation-assist.js';

// Sprite de teste 24x24 com margem: cabeça, corpo, capa, pernas.
function makeSprite() {
  const w = 24, h = 24;
  const buf = new Array(w * h).fill(null);
  const rect = (x0, y0, x1, y1, color) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) buf[y * w + x] = color;
  };
  rect(9, 3, 14, 7, '#e8b48a');   // cabeça
  rect(9, 3, 14, 4, '#3a2a1a');   // cabelo
  rect(8, 8, 15, 15, '#3b5dc9');  // tronco
  rect(5, 8, 7, 17, '#b13e53');   // capa
  rect(9, 16, 11, 21, '#29366f'); // perna
  rect(13, 16, 15, 21, '#29366f');
  rect(16, 10, 19, 11, '#c0cbdc'); // espada
  return { buf, w, h };
}

// ---- Prompt e URL ---------------------------------------------------------

test('buildPrompt acrescenta diretivas pixel art, estilo e categoria', () => {
  const p = buildPrompt('cavaleiro de capa vermelha', { style: '16bit-rpg', category: 'character' });
  assert.ok(p.startsWith('cavaleiro de capa vermelha'));
  assert.match(p, /pixel art/);
  assert.match(p, /clean dark outline/);
  assert.match(p, /transparent background/);
  assert.match(p, /16-bit Retro RPG style/);
  assert.match(p, /full-body character sprite/);
  assert.match(buildPrompt('parede de pedra', { category: 'tile' }), /seamless game tile/);
  assert.throws(() => buildPrompt('   '), /prompt/);
});

test('URL do Pollinations montada certa, com clamp de área', () => {
  const url = buildPollinationsUrl({ prompt: 'knight & dragon?', width: 512, height: 512, seed: 42 });
  assert.equal(url,
    'https://image.pollinations.ai/prompt/knight%20%26%20dragon%3F?width=512&height=512&seed=42&model=sana');
  assert.deepEqual(clampPollinationsSize(1024, 1024), { width: 768, height: 768 });
  assert.deepEqual(clampPollinationsSize(512, 512), { width: 512, height: 512 });
  const big = clampPollinationsSize(2048, 512);
  assert.ok(big.width * big.height <= POLLINATIONS_INFO.maxArea);
  assert.match(POLLINATIONS_INFO.logoWarning, /logo/);
  assert.equal(parseRetryAfter('45'), 45);
  assert.equal(parseRetryAfter(null), null);
});

test('aiConfigProblem: pollinations pronto sem chave, custom exige campos', () => {
  assert.equal(aiConfigProblem({}), null);
  assert.equal(aiConfigProblem({ provider: 'pollinations' }), null);
  assert.match(aiConfigProblem({ provider: 'custom' }), /endpoint/);
  assert.match(aiConfigProblem({ endpoint: 'https://api.exemplo.com/v1' }), /modelo/);
  assert.equal(aiConfigProblem({
    provider: 'custom', endpoint: 'https://api.exemplo.com/v1', model: 'm', apiKey: 'k',
  }), null);
  assert.match(aiConfigProblem({ provider: 'local-onnx' }), /não conectado/);
});

// ---- Provedores (fetch mockado) -------------------------------------------

function mockResponse({ ok = true, status = 200, headers = {}, blob, text = '', json } = {}) {
  return {
    ok, status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    blob: async () => blob ?? new Blob(['img'], { type: 'image/jpeg' }),
    text: async () => text,
    json: async () => json,
  };
}

test('generateImage pollinations: sucesso devolve blob + avisos de logo/limite', async () => {
  let calledUrl = null;
  const fetchImpl = async (url) => {
    calledUrl = url;
    return mockResponse({ headers: { 'content-type': 'image/jpeg' } });
  };
  const result = await generateImage({ prompt: 'knight', seed: 7, fetchImpl });
  assert.match(calledUrl, /image\.pollinations\.ai\/prompt\//);
  assert.match(calledUrl, /seed=7/);
  assert.equal(result.provider, 'pollinations');
  assert.equal(result.seed, 7);
  assert.ok(result.blob.size > 0);
  assert.ok(result.warnings.some((w) => /logo/.test(w)));
  assert.ok(result.warnings.some((w) => /45/.test(w)));
});

test('erro 402 vira AiProviderError tipado com retryAfterSeconds, sem retry', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return mockResponse({
      ok: false, status: 402,
      headers: { 'retry-after': '45' },
      text: JSON.stringify({ error: { message: 'rate limit' } }),
    });
  };
  await assert.rejects(
    generateImage({ prompt: 'knight', fetchImpl }),
    (err) => {
      assert.ok(err instanceof AiProviderError);
      assert.equal(err.code, 'rate-limit');
      assert.equal(err.status, 402);
      assert.equal(err.retryAfterSeconds, 45);
      assert.match(err.message, /45s/);
      return true;
    },
  );
  assert.equal(calls, 1); // nenhum loop de retry automático
});

test('custom OpenAI-compatível: POST real montado e b64_json decodificado', async () => {
  let seen = null;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return mockResponse({ json: { data: [{ b64_json: btoa('PNGDATA') }] } });
  };
  const result = await generateImage({
    prompt: 'slime', provider: 'custom', width: 256, height: 256, seed: 3,
    endpoint: 'https://api.exemplo.com/v1/', model: 'img-1', apiKey: 'segredo', fetchImpl,
  });
  assert.equal(seen.url, 'https://api.exemplo.com/v1/images/generations');
  assert.equal(seen.init.headers.Authorization, 'Bearer segredo');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.model, 'img-1');
  assert.equal(body.size, '256x256');
  assert.equal(body.seed, 3);
  assert.equal(await result.blob.text(), 'PNGDATA');
});

test('local-onnx lança erro claro de não conectado; variações usam seeds distintas', async () => {
  await assert.rejects(
    generateImage({ prompt: 'x', provider: 'local-onnx' }),
    (err) => err instanceof AiProviderError && err.code === 'not-connected',
  );
  const seeds = [];
  const fetchImpl = async (url) => {
    seeds.push(new URL(url).searchParams.get('seed'));
    return mockResponse({ headers: { 'content-type': 'image/jpeg' } });
  };
  const { results, error } = await generateVariations({ prompt: 'knight', seed: 100, fetchImpl }, 3);
  assert.equal(error, null);
  assert.equal(results.length, 3);
  assert.deepEqual(seeds, ['100', '101', '102']);
});

test('ui/ai.js: API nova devolve resultado; API antiga (cfg,prompt,size) devolve Blob', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => mockResponse({ headers: { 'content-type': 'image/jpeg' } });
  try {
    const novo = await generateImageUi({ prompt: 'knight', seed: 1 });
    assert.equal(novo.provider, 'pollinations');
    assert.ok(novo.blob instanceof Blob);
    const legado = await generateImageUi({}, 'knight', '512x512'); // sem chave -> pollinations
    assert.ok(legado instanceof Blob);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('cropRgbaBottom recorta a faixa inferior (logo)', () => {
  const rgba = new Uint8ClampedArray(10 * 100 * 4).fill(255);
  const out = cropRgbaBottom(rgba, 10, 100, 0.08);
  assert.equal(out.height, 92);
  assert.equal(out.croppedRows, 8);
  assert.equal(out.rgba.length, 10 * 92 * 4);
});

// ---- Consistência ---------------------------------------------------------

test('referência: cria, serializa, desserializa, variação e prompt', () => {
  const { buf, w, h } = makeSprite();
  const ref = createReference({
    name: 'Kael', description: 'knight with red cape and blue sword',
    notes: 'red cape, scar on left cheek', seedBase: 42, buffer: buf, width: w, height: h,
  });
  assert.ok(ref.id);
  assert.ok(ref.palette.includes('#b13e53'));
  assert.equal(ref.seedBase, 42);
  addVariation(ref, { seed: 43, action: 'running', score: 0.8 });
  assert.equal(ref.variations.length, 1);
  assert.equal(ref.history.length, 1);
  const restored = deserializeReference(serializeReference(ref));
  assert.equal(restored.name, 'Kael');
  assert.deepEqual(restored.palette, ref.palette);
  assert.equal(restored.variations.length, 1);
  const prompt = promptFromReference(ref, 'jumping over a fence');
  assert.match(prompt, /Kael/);
  assert.match(prompt, /red cape/);
  assert.match(prompt, /jumping over a fence/);
  assert.match(prompt, /#b13e53/);
  assert.match(prompt, /pixel art/);
  assert.throws(() => createReference({}), /nome/);
});

test('paletteFromBuffer ordena por frequência e respeita maxColors', () => {
  const { buf, w, h } = makeSprite();
  const palette = paletteFromBuffer(buf, w, h);
  assert.ok(palette.length >= 5);
  assert.ok(paletteFromBuffer(buf, w, h, { maxColors: 3 }).length <= 3);
  assert.deepEqual(paletteFromBuffer(new Array(16).fill(null), 4, 4), []);
});

test('validateConsistency: idêntico score 1, diferente bem menor', () => {
  const { buf, w, h } = makeSprite();
  const same = validateConsistency(buf, w, h, [...buf], w, h);
  assert.equal(same.paletteDistance, 0);
  assert.equal(same.silhouetteIoU, 1);
  assert.equal(same.centroidShift, 0);
  assert.equal(same.sizeRatio, 1);
  assert.equal(same.score, 1);

  // Candidato: outro bicho — bloco verde no canto, cores e forma distintas.
  const other = new Array(w * h).fill(null);
  for (let y = 16; y < 23; y++) for (let x = 1; x < 8; x++) other[y * w + x] = '#00ff00';
  const diff = validateConsistency(buf, w, h, other, w, h);
  assert.ok(diff.paletteDistance > 0.3, `paletteDistance ${diff.paletteDistance}`);
  assert.ok(diff.silhouetteIoU < 0.3, `IoU ${diff.silhouetteIoU}`);
  assert.ok(diff.centroidShift > 0.1);
  assert.ok(diff.score < 0.55, `score ${diff.score}`);
  assert.ok(diff.score < same.score);

  // Mesmo desenho em canvas maior (escala 2x) continua parecido.
  const big = new Array(48 * 48).fill(null);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = buf[y * w + x];
    if (!c) continue;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) big[(2 * y + dy) * 48 + 2 * x + dx] = c;
  }
  const scaled = validateConsistency(buf, w, h, big, 48, 48);
  assert.ok(scaled.score > 0.85, `score escalado ${scaled.score}`);
  assert.throws(() => validateConsistency(buf, w, h, [null], w, h), /dimensões/);
});

// ---- Animação procedural --------------------------------------------------

test('cada ação procedural gera frames distintos nas dimensões certas', () => {
  const { buf, w, h } = makeSprite();
  for (const action of PROCEDURAL_ACTIONS) {
    const frames = generateProceduralAnimation(buf, w, h, action);
    assert.ok(frames.length >= 4, action);
    for (const frame of frames) {
      assert.equal(frame.length, w * h, action);
      assert.ok(frame.some(Boolean), `${action}: frame vazio`);
    }
    const unique = new Set(frames.map((f) => f.join('|')));
    assert.equal(unique.size, frames.length, `${action}: frames repetidos`);
    // Nenhum frame é cópia idêntica repetida do original em sequência.
    const report = validateFrames(frames, w, h, paletteFromBuffer(buf, w, h));
    assert.equal(report.dimsOk, true, action);
    assert.deepEqual(report.emptyFrames, [], action);
    assert.deepEqual(report.duplicatePairs, [], action);
    assert.equal(report.centroidPath.length, frames.length, action);
  }
  assert.throws(() => generateProceduralAnimation(buf, w, h, 'dancar'), /desconhecida/);
});

test('movimentos têm assinatura certa: jump sobe, hit recua+flash, death gira', () => {
  const { buf, w, h } = makeSprite();
  const centroidY = (frames) => validateFrames(frames, w, h).centroidPath.map((c) => c.y);
  const jumpY = centroidY(generateProceduralAnimation(buf, w, h, 'jump', 6));
  assert.ok(Math.min(...jumpY) < jumpY[0] - 0.05, `jump não subiu: ${jumpY}`);
  const fallY = centroidY(generateProceduralAnimation(buf, w, h, 'fall', 5));
  assert.ok(fallY[fallY.length - 1] > fallY[0] + 0.05, `fall não desceu: ${fallY}`);

  const palette = paletteFromBuffer(buf, w, h);
  const hit = generateProceduralAnimation(buf, w, h, 'hit', 4);
  const hitReport = validateFrames(hit, w, h, palette);
  assert.ok(hitReport.paletteDrift > 0.02, 'flash do hit deveria afastar da paleta');
  assert.ok(hitReport.centroidPath[0].x < validateFrames([buf], w, h).centroidPath[0].x,
    'hit deveria recuar no primeiro frame');
  const hitSemFlash = generateProceduralAnimation(buf, w, h, 'hit', 4, { flash: false });
  assert.equal(validateFrames(hitSemFlash, w, h, palette).paletteDrift, 0);

  const death = generateProceduralAnimation(buf, w, h, 'death', 6);
  const deathReport = validateFrames(death, w, h, palette);
  assert.equal(deathReport.paletteDrift, 0); // rotação não inventa cor
  // Deitado: centroide final bem mais baixo que o inicial.
  assert.ok(deathReport.centroidPath.at(-1).y > deathReport.centroidPath[0].y + 0.1);
});

test('validateFrames detecta frame vazio, duplicado e dimensão errada', () => {
  const { buf, w, h } = makeSprite();
  const report = validateFrames([buf, [...buf], new Array(w * h).fill(null), [null]], w, h);
  assert.equal(report.dimsOk, false);
  assert.deepEqual(report.emptyFrames, [2, 3]);
  assert.deepEqual(report.duplicatePairs, [[0, 1]]);
  assert.equal(report.distinctFrames, 3);
  assert.equal(report.centroidPath[2], null);
});
