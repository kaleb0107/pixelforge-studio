// Blend modes, alpha por pixel, migração e cache do composite (0.3.0).
// Valores esperados calculados à mão a partir da fórmula de composição
// W3C (premultiplicada): co = as(1-ab)Cs + as·ab·B(Cb,Cs) + (1-as)ab·Cb,
// ao = as + ab(1-as). B: normal=Cs, multiply=Cb·Cs,
// screen=1-(1-Cb)(1-Cs), overlay=Cb<=0.5 ? 2CbCs : 1-2(1-Cb)(1-Cs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createProject, addLayer, addGroup, compositeFrame, mergeLayerDown,
  serializeProject, deserializeProject, BLEND_MODES, normalizeBlendMode,
  setLayerBlend,
} from '../js/core/project.js';

// Projeto 1x1 com fundo + topo configuráveis.
function stack(bottom, top, { blend = 'normal', topOpacity = 1, bottomOpacity = 1 } = {}) {
  const p = createProject({ width: 1, height: 1 });
  const topLayer = addLayer(p, 'Topo');
  p.layers[0].opacity = bottomOpacity;
  topLayer.opacity = topOpacity;
  topLayer.blend = blend;
  p.frames[0].cells[p.layers[0].id][0] = bottom;
  p.frames[0].cells[topLayer.id][0] = top;
  return p;
}

test('blend modes sobre fundo opaco: valores esperados', () => {
  // Fundo #c0c0c0 (192), topo #404040 (64), opacidade 1.
  // multiply: 192*64/255 = 48,19 -> 48
  // screen:   255 - 63*191/255 = 207,8 -> 208
  // overlay:  1 - 2*(1-192/255)*(1-64/255) = 0,6299 -> 160,6 -> 161
  assert.deepEqual(BLEND_MODES, ['normal', 'multiply', 'screen', 'overlay']);
  assert.equal(compositeFrame(stack('#c0c0c0', '#404040', { blend: 'normal' }), 0)[0], '#404040');
  assert.equal(compositeFrame(stack('#c0c0c0', '#404040', { blend: 'multiply' }), 0)[0], '#303030');
  assert.equal(compositeFrame(stack('#c0c0c0', '#404040', { blend: 'screen' }), 0)[0], '#d0d0d0');
  assert.equal(compositeFrame(stack('#c0c0c0', '#404040', { blend: 'overlay' }), 0)[0], '#a1a1a1');
  // Canal a canal: multiply #ff8000 x #0040ff = (0, 128*64/255=32, 0)
  assert.equal(compositeFrame(stack('#ff8000', '#0040ff', { blend: 'multiply' }), 0)[0], '#002000');
  // Overlay com fundo escuro: 2*64*192/255 = 96,38 -> 96
  assert.equal(compositeFrame(stack('#404040', '#c0c0c0', { blend: 'overlay' }), 0)[0], '#606060');
});

test('blend sobre transparente e com opacidade parcial', () => {
  // Sem fundo, blend não tem com o que misturar: sai a cor do topo.
  assert.equal(compositeFrame(stack(null, '#404040', { blend: 'multiply' }), 0)[0], '#404040');
  // Opacidade 0.5 sobre transparente: alpha 0.5 preservado (#rrggbbaa).
  assert.equal(
    compositeFrame(stack(null, '#404040', { blend: 'screen', topOpacity: 0.5 }), 0)[0],
    '#40404080');
  // Multiply branco sobre preto translúcido (#00000080, ab=128/255):
  // co = 1*(1-ab)*1 + ab*0 = 127/255 -> 127, ao = 1.
  assert.equal(compositeFrame(stack('#00000080', '#ffffff', { blend: 'multiply' }), 0)[0], '#7f7f7f');
  // Blend inválido cai para normal (não quebra projeto editado à mão).
  assert.equal(normalizeBlendMode('vivid-light'), 'normal');
  assert.equal(normalizeBlendMode(undefined), 'normal');
  assert.equal(compositeFrame(stack('#c0c0c0', '#404040', { blend: 'lixo' }), 0)[0], '#404040');
});

test('alpha por pixel compõe com premultiplicação correta', () => {
  // #ff000080 (a=128/255) sobre azul opaco: r=128, b=255-128=127.
  assert.equal(compositeFrame(stack('#0000ff', '#ff000080'), 0)[0], '#80007f');
  // Alpha parcial sobre transparente volta igual (não vira opaco).
  assert.equal(compositeFrame(stack(null, '#ff000080'), 0)[0], '#ff000080');
  // Dois alphas: #ff000080 + #0000ff80 -> ao=0,752 (192), r=85, b=170.
  assert.equal(compositeFrame(stack('#ff000080', '#0000ff80'), 0)[0], '#5500aac0');
  // Opacidade da camada multiplica o alpha do pixel: 128/255*0.5 sobre
  // preto = 64.
  assert.equal(compositeFrame(stack('#000000', '#ffffff80', { topOpacity: 0.5 }), 0)[0], '#404040');
  // Alpha 00 é transparente de verdade; alpha ff é opaco (6 dígitos).
  assert.equal(compositeFrame(stack('#0000ff', '#ff000000'), 0)[0], '#0000ff');
  assert.equal(compositeFrame(stack(null, '#ff0000ff'), 0)[0], '#ff0000');
  assert.equal(compositeFrame(stack(null, '#ff000000'), 0)[0], null);
});

test('migração: projeto antigo sem blend abre normal; blend/alpha ida e volta', () => {
  const old = JSON.stringify({
    app: 'pixelforge-studio', version: 1, name: 'Antigo', mode: 'free',
    styleId: '8bit', width: 2, height: 1, fps: 8,
    palette: ['#000000'], colorHistory: [],
    layers: [
      { id: 'l1', name: 'Fundo', visible: true, locked: false, opacity: 1 },
      { id: 'l2', name: 'Topo', visible: true, locked: false, opacity: 1 },
    ],
    frames: [{ id: 'f1', durationMs: 125, cells: { l1: ['#c0c0c0', '#0000ff'], l2: ['#404040', null] } }],
    activeFrame: 0, activeLayerId: 'l2', settings: {},
  });
  const p = deserializeProject(old);
  assert.equal(p.layers[0].blend, 'normal');
  assert.equal(p.layers[1].blend, 'normal');
  assert.deepEqual(compositeFrame(p, 0), ['#404040', '#0000ff']);

  // Blend + alpha sobrevivem à serialização; ff vira 6 dígitos, 00 vira null.
  const q = stack('#0000ff', '#ff000080', { blend: 'multiply' });
  q.frames[0].cells[q.layers[0].id][0] = '#0000ffff';
  const restored = deserializeProject(serializeProject(q));
  assert.equal(restored.layers[1].blend, 'multiply');
  assert.equal(restored.frames[0].cells[restored.layers[1].id][0], '#ff000080');
  assert.equal(restored.frames[0].cells[restored.layers[0].id][0], '#0000ff');
  assert.deepEqual(compositeFrame(restored, 0), compositeFrame(q, 0));

  const r = stack(null, '#ff000000');
  assert.equal(deserializeProject(serializeProject(r)).frames[0]
    .cells[r.layers[1].id][0], null);

  // Blend inválido no arquivo é sanitizado; setLayerBlend valida.
  const bad = JSON.parse(serializeProject(q));
  bad.layers[1].blend = 'difference';
  assert.equal(deserializeProject(JSON.stringify(bad)).layers[1].blend, 'normal');
  assert.equal(setLayerBlend(q, q.layers[1].id, 'overlay'), true);
  assert.equal(q.layers[1].blend, 'overlay');
  assert.equal(setLayerBlend(q, q.layers[1].id, 'difference'), false);
  assert.equal(q.layers[1].blend, 'overlay');
  assert.equal(setLayerBlend(q, 'nao-existe', 'screen'), false);
});

test('cache do composite invalida quando algo muda (nunca serve velho)', () => {
  const p = stack('#000000', '#ffffff');
  const topId = p.layers[1].id;
  assert.equal(compositeFrame(p, 0)[0], '#ffffff');
  assert.equal(compositeFrame(p, 0)[0], '#ffffff'); // repetido (cache)

  p.frames[0].cells[topId][0] = '#ff0000'; // pixel muda no lugar
  assert.equal(compositeFrame(p, 0)[0], '#ff0000');

  p.layers[1].opacity = 0.5; // opacidade muda
  assert.equal(compositeFrame(p, 0)[0], '#800000');
  p.layers[1].opacity = 1;

  p.layers[1].blend = 'multiply'; // blend muda: vermelho x preto = preto
  assert.equal(compositeFrame(p, 0)[0], '#000000');
  p.layers[1].blend = 'normal';

  p.layers[1].visible = false; // visibilidade muda
  assert.equal(compositeFrame(p, 0)[0], '#000000');
  p.layers[1].visible = true;
  assert.equal(compositeFrame(p, 0)[0], '#ff0000');

  // Mutar o array devolvido não envenena o cache.
  const out = compositeFrame(p, 0);
  out[0] = '#00ff00';
  assert.equal(compositeFrame(p, 0)[0], '#ff0000');

  // Grupo: opacidade/visibilidade também invalidam.
  const group = addGroup(p, 'G');
  p.layers[1].groupId = group.id;
  group.opacity = 0.5;
  assert.equal(compositeFrame(p, 0)[0], '#800000');
  group.visible = false;
  assert.equal(compositeFrame(p, 0)[0], '#000000');

  // Cells mais curtas que a grade (projeto montado à mão): o resto é
  // transparente, sem resíduo de composite anterior maior.
  const big = stack('#ff0000', '#00ff00');
  compositeFrame(big, 0);
  const short = createProject({ width: 2, height: 2 });
  short.frames[0].cells[short.layers[0].id] = ['#0000ff'];
  assert.deepEqual(compositeFrame(short, 0), ['#0000ff', null, null, null]);

  // Cache não vaza para o formato salvo.
  const json = JSON.parse(serializeProject(p));
  assert.ok(!Object.keys(json).some((k) => /cache/i.test(k)));
});

test('mergeLayerDown respeita blend e alpha (igual ao composite)', () => {
  for (const blend of BLEND_MODES) {
    const p = stack('#c0c0c0', '#40404080', { blend, topOpacity: 0.8 });
    const expected = compositeFrame(p, 0)[0];
    assert.equal(mergeLayerDown(p, p.layers[1].id), true);
    assert.equal(p.layers.length, 1);
    assert.equal(compositeFrame(p, 0)[0], expected, blend);
  }
});

// Referência simples e independente: pixel a pixel, parse toda vez,
// mesma matemática W3C escrita do jeito direto.
function referenceComposite(project, frameIndex) {
  const frame = project.frames[frameIndex];
  const groups = new Map((project.groups || []).map((g) => [g.id, g]));
  const parse = (hex) => {
    if (!hex) return null;
    const n = parseInt(hex.slice(1), 16);
    return hex.length === 9
      ? [(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]
      : [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
  };
  const blendFn = (mode, cb, cs) => {
    if (mode === 'multiply') return cb * cs;
    if (mode === 'screen') return 1 - (1 - cb) * (1 - cs);
    if (mode === 'overlay') return cb <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
    return cs;
  };
  const out = new Array(project.width * project.height).fill(null);
  for (let i = 0; i < out.length; i++) {
    let pr = 0, pg = 0, pb = 0, pa = 0; // premultiplicado 0..1
    for (const layer of project.layers) {
      if (!layer.visible) continue;
      const group = layer.groupId ? groups.get(layer.groupId) : null;
      if (group && group.visible === false) continue;
      const opacity = (layer.opacity ?? 1) * (group ? group.opacity ?? 1 : 1);
      if (opacity <= 0) continue;
      const rgba = parse(frame.cells[layer.id]?.[i]);
      if (!rgba) continue;
      const as = (rgba[3] / 255) * opacity;
      if (as <= 0) continue;
      const cs = [rgba[0] / 255, rgba[1] / 255, rgba[2] / 255];
      const cb = pa > 0 ? [pr / pa, pg / pa, pb / pa] : [0, 0, 0];
      const mode = BLEND_MODES.includes(layer.blend) ? layer.blend : 'normal';
      const next = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        next[c] = as * (1 - pa) * cs[c]
          + as * pa * blendFn(mode, cb[c], cs[c])
          + (1 - as) * [pr, pg, pb][c];
      }
      [pr, pg, pb] = next;
      pa = as + pa * (1 - as);
    }
    if (pa <= 0) continue;
    const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    const aByte = byte(pa);
    if (aByte === 0) continue;
    const hex = (v) => byte(v / pa).toString(16).padStart(2, '0');
    out[i] = `#${hex(pr)}${hex(pg)}${hex(pb)}`
      + (aByte === 255 ? '' : aByte.toString(16).padStart(2, '0'));
  }
  return out;
}

test('composite otimizado == referência simples em grades aleatórias', () => {
  let seed = 123456789;
  const rand = () => { // mulberry32
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const randomColor = () => {
    const byte = () => Math.floor(rand() * 256).toString(16).padStart(2, '0');
    const base = `#${byte()}${byte()}${byte()}`;
    return rand() < 0.35 ? base + byte() : base; // 35% com alpha
  };
  for (let trial = 0; trial < 12; trial++) {
    const w = 7 + Math.floor(rand() * 20);
    const h = 5 + Math.floor(rand() * 16);
    const p = createProject({ width: w, height: h, frames: 2 });
    const group = addGroup(p, 'G', { opacity: 0.4 + rand() * 0.6 });
    const layerCount = 1 + Math.floor(rand() * 5);
    while (p.layers.length < layerCount) addLayer(p);
    for (const layer of p.layers) {
      layer.opacity = Math.round(rand() * 20) / 20;
      layer.visible = rand() < 0.85;
      layer.blend = BLEND_MODES[Math.floor(rand() * BLEND_MODES.length)];
      if (rand() < 0.3) layer.groupId = group.id;
    }
    if (trial === 3) group.visible = false;
    for (const frame of p.frames) {
      for (const layer of p.layers) {
        const cells = frame.cells[layer.id];
        for (let i = 0; i < cells.length; i++) {
          cells[i] = rand() < 0.3 ? null : randomColor();
        }
      }
    }
    for (let f = 0; f < 2; f++) {
      assert.deepEqual(compositeFrame(p, f), referenceComposite(p, f),
        `trial ${trial} frame ${f}`);
      // Segunda chamada (cache) idêntica à primeira.
      assert.deepEqual(compositeFrame(p, f), referenceComposite(p, f));
    }
  }
});
