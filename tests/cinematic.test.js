import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createFilm, createScene, createLayer, setFilmFormat, formatDimensions,
  addScene, removeScene, moveScene, duplicateScene, totalDurationMs,
  sceneAtTime, interpolateKeyframes, cameraAt, layerTransformAt,
  transitionAlpha, particlesAt, validateFilm, serializeFilm,
  deserializeFilm, migrateFilm, filmFrameTimes, renderFilmFrame,
} from '../js/core/cinematic.js';

const approx = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('formatos têm dimensões certas e setFilmFormat troca', () => {
  assert.deepEqual(formatDimensions('16:9'), { width: 640, height: 360 });
  assert.deepEqual(formatDimensions('9:16'), { width: 360, height: 640 });
  assert.deepEqual(formatDimensions('1:1'), { width: 540, height: 540 });
  const film = createFilm('16:9');
  assert.equal(film.width, 640);
  assert.equal(setFilmFormat(film, '9:16'), true);
  assert.deepEqual([film.format, film.width, film.height], ['9:16', 360, 640]);
  assert.equal(setFilmFormat(film, '4:3'), false);
  assert.equal(createFilm('lixo').format, '16:9');
});

test('createFilm/createScene trazem cena, fundo, câmera e partículas padrão', () => {
  const film = createFilm();
  assert.equal(film.scenes.length, 1);
  const scene = film.scenes[0];
  assert.equal(scene.layers[0].kind, 'background');
  assert.equal(scene.layers[0].source.type, 'color');
  assert.equal(scene.particles.type, 'none');
  assert.deepEqual(scene.camera.keyframes.map((k) => k.t), [0, 1]);
  assert.deepEqual(film.audio, { name: '', dataUrl: null });
  assert.equal(validateFilm(film).ok, true);
});

test('add/remove/move/duplicate de cenas, sem ficar sem cena', () => {
  const film = createFilm();
  const a = film.scenes[0];
  const b = addScene(film, { name: 'B', durationMs: 2000 });
  const c = addScene(film, { name: 'C', durationMs: 1000 });
  assert.deepEqual(film.scenes.map((s) => s.name), [a.name, 'B', 'C']);
  assert.equal(totalDurationMs(film), a.durationMs + 3000);

  assert.equal(moveScene(film, c.id, -1), true);
  assert.deepEqual(film.scenes.map((s) => s.name), [a.name, 'C', 'B']);
  assert.equal(moveScene(film, 0, -1), false);
  assert.equal(moveScene(film, 'não-existe', 1), false);

  const copy = duplicateScene(film, b.id);
  assert.equal(copy.name, 'B cópia');
  assert.notEqual(copy.id, b.id);
  assert.notEqual(copy.layers[0].id, b.layers[0].id);
  copy.layers[0].source.color = '#ff0000';
  assert.notEqual(b.layers[0].source.color, '#ff0000'); // cópia profunda

  assert.equal(removeScene(film, copy.id), true);
  assert.equal(removeScene(film, 99), false);
  while (film.scenes.length > 1) assert.equal(removeScene(film, 0), true);
  assert.equal(removeScene(film, 0), false); // última cena fica
});

test('sceneAtTime nas bordas e no meio', () => {
  const film = createFilm('16:9', {
    scenes: [
      { name: 'A', durationMs: 2000 },
      { name: 'B', durationMs: 1000 },
    ],
  });
  let at = sceneAtTime(film, -500);
  assert.deepEqual([at.index, at.localMs, at.progress], [0, 0, 0]);
  at = sceneAtTime(film, 1000);
  assert.deepEqual([at.index, at.localMs, at.progress], [0, 1000, 0.5]);
  at = sceneAtTime(film, 2000); // virada exata: já é a próxima cena
  assert.deepEqual([at.index, at.localMs, at.progress], [1, 0, 0]);
  at = sceneAtTime(film, 3000); // fim exato: última cena, progress 1
  assert.deepEqual([at.index, at.localMs, at.progress], [1, 1000, 1]);
  at = sceneAtTime(film, 999999);
  assert.deepEqual([at.index, at.progress], [1, 1]);
  assert.equal(sceneAtTime({ scenes: [] }, 0), null);
});

test('interpolateKeyframes linear, pontas e defaults', () => {
  const kfs = [{ t: 0, x: 0, opacity: 0 }, { t: 1, x: 100, opacity: 1 }];
  assert.deepEqual(interpolateKeyframes(kfs, 0, {}), { x: 0, opacity: 0 });
  assert.deepEqual(interpolateKeyframes(kfs, 0.25, {}), { x: 25, opacity: 0.25 });
  assert.deepEqual(interpolateKeyframes(kfs, 1, {}), { x: 100, opacity: 1 });
  // Fora do intervalo segura a ponta.
  const mid = [{ t: 0.25, x: 10 }, { t: 0.75, x: 20 }];
  assert.equal(interpolateKeyframes(mid, 0, { x: 0 }).x, 10);
  assert.equal(interpolateKeyframes(mid, 1, { x: 0 }).x, 20);
  assert.equal(interpolateKeyframes(mid, 0.5, { x: 0 }).x, 15);
  // Sem keyframes devolve os defaults; campo ausente cai no default.
  assert.deepEqual(interpolateKeyframes([], 0.5, { x: 7, y: 3 }), { x: 7, y: 3 });
  assert.equal(interpolateKeyframes([{ t: 0, x: 0 }, { t: 1 }], 1, { x: 42 }).x, 42);
  // Três keyframes: interpola no segmento certo, mesmo fora de ordem.
  const three = [{ t: 1, x: 30 }, { t: 0, x: 0 }, { t: 0.5, x: 10 }];
  assert.equal(interpolateKeyframes(three, 0.75, {}).x, 20);
});

test('interpolateKeyframes com easeInOut acelera no meio', () => {
  const kfs = [{ t: 0, x: 0 }, { t: 1, x: 100 }];
  const eased = interpolateKeyframes(kfs, 0.25, {}, { easing: 'easeInOut' }).x;
  assert.ok(eased < 25, `easeInOut em 0.25 deveria estar atrás do linear: ${eased}`);
  approx(interpolateKeyframes(kfs, 0.5, {}, { easing: 'easeInOut' }).x, 50);
  assert.ok(interpolateKeyframes(kfs, 0.75, {}, { easing: 'easeInOut' }).x > 75);
  // Easing no keyframe que abre o segmento vence o opts.
  const perKf = [{ t: 0, x: 0, easing: 'easeInOut' }, { t: 1, x: 100 }];
  assert.ok(interpolateKeyframes(perKf, 0.25, {}, { easing: 'linear' }).x < 25);
});

test('cameraAt interpola pan e zoom', () => {
  const scene = createScene({
    camera: { keyframes: [{ t: 0, x: 0, y: 0, zoom: 1 }, { t: 1, x: 80, y: -40, zoom: 2 }] },
  });
  assert.deepEqual(cameraAt(scene, 0), { x: 0, y: 0, zoom: 1 });
  // Zoom geométrico: meio do caminho = sqrt(1*2), não 1.5.
  approx(cameraAt(scene, 0.5).zoom, Math.SQRT2, 1e-9);
  assert.deepEqual(cameraAt(scene, 1), { x: 80, y: -40, zoom: 2 });
});

test('layerTransformAt combina keyframe, parallax e câmera', () => {
  const scene = createScene({
    camera: { keyframes: [{ t: 0, x: 100, y: 0, zoom: 2 }, { t: 1, x: 100, y: 0, zoom: 2 }] },
  });
  const fundo = createLayer('background', { parallax: 0.2, x: 0, y: 0, scale: 1 });
  const personagem = createLayer('character', { parallax: 1, x: 10, y: 5, scale: 3 });
  const overlay = createLayer('overlay', { parallax: 0, x: 10, y: 0, scale: 1 });
  // Câmera andou +100 com zoom 2: fundo desloca pouco, personagem tudo.
  assert.equal(layerTransformAt(scene, fundo, 0).x, (0 - 100 * 0.2) * 2);
  const pt = layerTransformAt(scene, personagem, 0);
  assert.equal(pt.x, (10 - 100) * 2);
  assert.equal(pt.y, 10);
  assert.equal(pt.scale, 6);
  assert.equal(layerTransformAt(scene, overlay, 0).x, 20); // colado na tela (só zoom)
  // Keyframes da camada vencem a base.
  const animada = createLayer('character', {
    parallax: 0, x: 0, scale: 1, opacity: 1,
    keyframes: [{ t: 0, x: 0, scale: 1, opacity: 0 }, { t: 1, x: 50, scale: 2, opacity: 1 }],
  });
  const still = createScene();
  const mid = layerTransformAt(still, animada, 0.5);
  assert.deepEqual([mid.x, mid.scale, mid.opacity], [25, 1.5, 0.5]);
});

test('transitionAlpha: corte é 1, fade sobe 0→1 na entrada da cena', () => {
  const film = createFilm('16:9', {
    scenes: [
      { name: 'A', durationMs: 2000, transition: { type: 'fade', durationMs: 1000 } },
      { name: 'B', durationMs: 2000, transition: { type: 'fade', durationMs: 500 } },
      { name: 'C', durationMs: 2000, transition: { type: 'cut', durationMs: 0 } },
    ],
  });
  assert.equal(transitionAlpha(film, 0), 0); // fade a partir do preto
  assert.equal(transitionAlpha(film, 500), 0.5);
  assert.equal(transitionAlpha(film, 1500), 0); // B entra sobrepondo o fim da A
  assert.equal(transitionAlpha(film, 1750), 0.5);
  assert.equal(transitionAlpha(film, 2000), 1);
  assert.equal(transitionAlpha(film, 3500), 1); // corte p/ C
  assert.equal(transitionAlpha(film, 5499), 1);
  // Sobreposição encurta o total: 2000+2000+2000-500.
  assert.equal(totalDurationMs(film), 5500);
});

test('partículas são determinísticas por seed e ficam no quadro/margem', () => {
  for (const type of ['rain', 'snow', 'dust']) {
    const scene = createScene({
      particles: { type, count: 80, speed: 1.5, size: 3, color: '#ffffff', opacity: 0.7, seed: 42 },
    });
    const a = particlesAt(scene, 1234, 640, 360);
    const b = particlesAt(scene, 1234, 640, 360);
    assert.deepEqual(a, b, type);
    assert.equal(a.length, 80);
    for (const p of a) {
      assert.ok(p.x >= -25 && p.x <= 665, `${type} x=${p.x}`);
      assert.ok(p.y >= -25 && p.y <= 385, `${type} y=${p.y}`);
      assert.ok(p.opacity > 0 && p.opacity <= 0.7);
      assert.ok(p.size > 0);
    }
    // Tempo diferente move as partículas; seed diferente muda o desenho.
    assert.notDeepEqual(particlesAt(scene, 2234, 640, 360), a, type);
    const outra = createScene({
      particles: { type, count: 80, speed: 1.5, size: 3, color: '#ffffff', opacity: 0.7, seed: 7 },
    });
    assert.notDeepEqual(particlesAt(outra, 1234, 640, 360), a, type);
  }
  assert.deepEqual(particlesAt(createScene(), 0, 640, 360), []); // type none
  const zero = createScene({ particles: { type: 'rain', count: 0 } });
  assert.deepEqual(particlesAt(zero, 0, 640, 360), []);
});

test('chuva cai com o tempo (y cresce, com wrap)', () => {
  const scene = createScene({ particles: { type: 'rain', count: 1, speed: 1, seed: 3 } });
  const y0 = particlesAt(scene, 0, 640, 360)[0].y;
  const y1 = particlesAt(scene, 200, 640, 360)[0].y;
  assert.ok(y1 > y0 || y1 < -10, `y ${y0} -> ${y1}`);
  assert.ok(particlesAt(scene, 0, 640, 360)[0].vy > 0);
});

test('validateFilm pega erros e aprova filme bom', () => {
  assert.equal(validateFilm(createFilm()).ok, true);
  assert.equal(validateFilm(null).ok, false);
  const bad = createFilm();
  bad.format = '4:3';
  bad.scenes[0].durationMs = 0;
  bad.scenes[0].transition = { type: 'fade', durationMs: 99999 };
  bad.scenes[0].layers[0].kind = 'meio';
  bad.scenes[0].layers[0].keyframes = [{ t: 2, x: 0 }];
  bad.scenes[0].particles = { type: 'fogo', count: 99999 };
  const { ok, errors } = validateFilm(bad);
  assert.equal(ok, false);
  assert.ok(errors.length >= 5, errors.join(' | '));
  const empty = createFilm();
  empty.scenes = [];
  assert.equal(validateFilm(empty).ok, false);
});

test('serialização ida e volta preserva tudo (ids inclusive)', () => {
  const film = createFilm('9:16', { fps: 30 });
  film.scenes[0].text = 'Era uma vez…';
  film.scenes[0].particles = { type: 'snow', count: 50, speed: 2, size: 3, color: '#aaccff', opacity: 0.5, seed: 9 };
  film.scenes[0].layers.push(createLayer('character', {
    name: 'Herói', parallax: 1, x: 20, y: 40, scale: 4,
    source: { type: 'pixels', width: 2, height: 2, pixels: ['#ff0000', null, null, '#00ff00'] },
    keyframes: [{ t: 0, x: 0, opacity: 0 }, { t: 1, x: 20, opacity: 1 }],
  }));
  addScene(film, { name: 'Final', durationMs: 1500, transition: { type: 'fade', durationMs: 400 } });
  film.audio = { name: 'tema.mp3', dataUrl: 'data:audio/mpeg;base64,AAAA' };
  const back = deserializeFilm(serializeFilm(film));
  assert.deepEqual(back, film);
  assert.equal(validateFilm(back).ok, true);
  assert.throws(() => deserializeFilm('{não é json'), /JSON inválido/);
});

test('migrateFilm: undefined/legado vira padrão, parcial preserva cenas', () => {
  for (const input of [undefined, null, 42, 'lixo', {}]) {
    const film = migrateFilm(input);
    assert.equal(film.format, '16:9');
    assert.equal(film.scenes.length, 1);
    assert.equal(validateFilm(film).ok, true);
  }
  const legado = migrateFilm({
    scenes: [{ name: 'Antiga', durationMs: 4000, text: 'oi' }, { durationMs: 1000 }],
  });
  assert.equal(legado.scenes.length, 2);
  assert.equal(legado.scenes[0].name, 'Antiga');
  assert.equal(legado.scenes[0].text, 'oi');
  assert.equal(legado.scenes[0].layers[0].kind, 'background');
  assert.equal(legado.scenes[1].durationMs, 1000);
  assert.equal(validateFilm(legado).ok, true);
  // Idempotente e aceita string JSON.
  assert.deepEqual(migrateFilm(legado), legado);
  assert.deepEqual(migrateFilm(JSON.stringify(legado)), legado);
  // Formato legado com dimensões próprias é respeitado.
  const vertical = migrateFilm({ format: '9:16', scenes: [{ name: 'V' }] });
  assert.deepEqual([vertical.width, vertical.height], [360, 640]);
});

test('filmFrameTimes respeita fps e duração total', () => {
  const film = createFilm('16:9', { scenes: [{ durationMs: 3000 }] });
  const times = filmFrameTimes(film, 10);
  assert.equal(times.length, 30);
  assert.equal(times[0], 0);
  assert.equal(times[times.length - 1], 2900);
  assert.equal(filmFrameTimes(film, 24).length, 72);
  const duas = createFilm('16:9', { scenes: [{ durationMs: 1000 }, { durationMs: 500 }] });
  assert.deepEqual(filmFrameTimes(duas, 2), [0, 500, 1000]);
  assert.equal(filmFrameTimes(film).length, 72); // usa film.fps (24)
});

test('renderFilmFrame desenha fundo, camada, partículas e legenda (ctx mock)', () => {
  const calls = [];
  const ctx = {
    canvas: { width: 640, height: 360 },
    save() {}, restore() {}, setTransform() {}, beginPath() {}, arc() {},
    moveTo() {}, lineTo() {}, stroke() {},
    fillRect(...a) { calls.push(['fillRect', this.fillStyle, ...a]); },
    fill() { calls.push(['fill']); },
    strokeText(t) { calls.push(['strokeText', t]); },
    fillText(t) { calls.push(['fillText', t]); },
    measureText(t) { return { width: t.length * 10 }; },
    createLinearGradient() { return { addColorStop() {} }; },
    drawImage() { calls.push(['drawImage']); },
  };
  const film = createFilm('16:9', {
    scenes: [{
      name: 'A', durationMs: 2000, text: 'Uma legenda bem longa que precisa quebrar em mais de uma linha para caber no quadro inteiro sem vazar',
      particles: { type: 'dust', count: 10, seed: 5 },
      layers: [
        { kind: 'background', source: { type: 'color', color: '#112233' } },
        { kind: 'character', source: { type: 'pixels', width: 2, height: 1, pixels: ['#ff0000', null] } },
      ],
    }],
  });
  const at = renderFilmFrame(ctx, film, 1000);
  assert.equal(at.index, 0);
  assert.ok(calls.some(([k, c]) => k === 'fillRect' && c === '#000000')); // base
  assert.ok(calls.some(([k]) => k === 'fill')); // partículas
  const legendas = calls.filter(([k]) => k === 'fillText').map(([, t]) => t);
  assert.ok(legendas.length >= 2, `legenda quebrou: ${legendas.length} linhas`);
  assert.equal(legendas.join(' '),
    'Uma legenda bem longa que precisa quebrar em mais de uma linha para caber no quadro inteiro sem vazar');
  // Pixel vermelho desenhado como retângulo (sem DOM no Node).
  assert.ok(calls.some(([k, c]) => k === 'fillRect' && c === '#ff0000'));
});

test('renderFilmFrame no fade desenha a cena anterior por baixo', () => {
  const texts = [];
  const alphas = [];
  const ctx = {
    canvas: { width: 640, height: 360 },
    save() {}, restore() {}, setTransform() {}, beginPath() {}, arc() {},
    moveTo() {}, lineTo() {}, stroke() {}, fillRect() {}, fill() {},
    strokeText() {}, fillText(t) { texts.push(t); alphas.push(this.globalAlpha); },
    measureText(t) { return { width: t.length * 10 }; },
    createLinearGradient() { return { addColorStop() {} }; },
    drawImage() {},
  };
  const film = createFilm('16:9', {
    scenes: [
      { name: 'A', durationMs: 1000, text: 'antes' },
      { name: 'B', durationMs: 1000, text: 'depois', transition: { type: 'fade', durationMs: 500 } },
    ],
  });
  renderFilmFrame(ctx, film, 750); // meio da sobreposição (B entra aos 500)
  assert.deepEqual(texts, ['antes', 'depois']);
});

test('câmera: ponto fixo na tela não deriva durante pan+zoom', () => {
  const scene = createScene({
    camera: { keyframes: [{ t: 0, x: 0, y: 0, zoom: 1 }, { t: 1, x: 80, y: -40, zoom: 2 }] },
  });
  // Ponto do mundo com a mesma posição de tela nos dois extremos:
  // (P-a.x)*a.zoom = (P-b.x)*b.zoom  =>  P = (b.x*b.zoom-a.x*a.zoom)/(b.zoom-a.zoom)
  const px = (80 * 2 - 0 * 1) / (2 - 1);
  const py = (-40 * 2 - 0 * 1) / (2 - 1);
  const screen0 = [(px - 0) * 1, (py - 0) * 1];
  for (const u of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
    const cam = cameraAt(scene, u);
    approx((px - cam.x) * cam.zoom, screen0[0], 1e-6);
    approx((py - cam.y) * cam.zoom, screen0[1], 1e-6);
    approx(cam.zoom, Math.pow(2, u), 1e-9); // zoom geométrico
  }
});

test('easings easeIn/easeOut/hold e busca em muitos keyframes', () => {
  const kfs = [{ t: 0, x: 0 }, { t: 1, x: 100 }];
  assert.ok(interpolateKeyframes(kfs, 0.5, {}, { easing: 'easeIn' }).x < 50);
  assert.ok(interpolateKeyframes(kfs, 0.5, {}, { easing: 'easeOut' }).x > 50);
  assert.equal(interpolateKeyframes(kfs, 0.99, {}, { easing: 'hold' }).x, 0);
  assert.equal(interpolateKeyframes(kfs, 1, {}, { easing: 'hold' }).x, 100);
  const many = Array.from({ length: 101 }, (_, i) => ({ t: i / 100, x: i * 2 }));
  assert.equal(interpolateKeyframes(many, 0.735, {}).x, 147);
  assert.equal(interpolateKeyframes(many, 0.001, {}).x, 0.2);
});

test('transição sobreposta: grampo, previous no tempo real, fronteiras', () => {
  const film = createFilm('16:9', {
    scenes: [
      { name: 'A', durationMs: 1000 },
      // Fade maior que as cenas: sobreposição presa a 1000 (menor duração).
      { name: 'B', durationMs: 1000, transition: { type: 'fade', durationMs: 5000 } },
      { name: 'C', durationMs: 1000, transition: { type: 'fade', durationMs: 200 } },
    ],
  });
  assert.equal(totalDurationMs(film), 1000 + 1000 + 1000 - 1000 - 200);
  const at = sceneAtTime(film, 500); // B já entrou (start 0), A em 500
  assert.equal(at.index, 1);
  assert.equal(at.previous.index, 0);
  assert.equal(at.previous.localMs, 500);
  approx(transitionAlpha(film, 500), 0.5, 1e-9);
  const atC = sceneAtTime(film, 900); // C entra aos 800 sobrepondo B
  assert.equal(atC.index, 2);
  assert.equal(atC.previous.index, 1);
  assert.equal(sceneAtTime(film, 1800).progress, 1); // fim exato
  assert.equal(transitionAlpha(film, 1800), 1);
});
