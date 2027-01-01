import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  flipBuffer, rotateBuffer90, extractRect, pasteRect, rotateSelection,
  cropBuffer, resizeCanvasBuffer, scaleBufferNearest,
  pointInPolygon, lassoMask, moveSelection, maskFromRect, selectionBounds,
  PATTERNS, patternAt, patternBrushStamp,
  outlineBuffer, shadeColor, lightenColor, colorRamp, shadeBuffer,
  serializeSelection, pasteClipboard,
} from '../js/core/transform.js';
import {
  createProject, serializeProject, deserializeProject, addLayer, duplicateLayer,
  compositeFrame, addGroup, renameGroup, updateGroup, deleteGroup,
  assignLayerToGroup, getGroup, layersInGroup,
} from '../js/core/project.js';

const A = '#aa0000', B = '#00aa00', C = '#0000aa', D = '#aaaa00', E = '#aa00aa', F = '#00aaaa';
const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
};

// ---- flip / rotate ----

test('flipBuffer espelha horizontal/vertical sem mutar a entrada', () => {
  const buf = [A, B, C, D, E, F]; // 3x2
  assert.deepEqual(flipBuffer(buf, 3, 2, 'horizontal'), [C, B, A, F, E, D]);
  assert.deepEqual(flipBuffer(buf, 3, 2, 'vertical'), [D, E, F, A, B, C]);
  assert.deepEqual(flipBuffer(buf, 3, 2, 'both'), [F, E, D, C, B, A]);
  assert.deepEqual(buf, [A, B, C, D, E, F]);
  assert.throws(() => flipBuffer(buf, 3, 2, 'diagonal'), /eixo inválido/);
  assert.throws(() => flipBuffer(buf, 4, 2, 'horizontal'), /dimensões inválidas/);
});

test('rotateBuffer90 gira cw/ccw trocando as dimensões', () => {
  const buf = [A, B, C, D, E, F]; // 3x2: abc/def
  const cw = rotateBuffer90(buf, 3, 2, 'cw');
  assert.deepEqual(cw, { buffer: [D, A, E, B, F, C], width: 2, height: 3 });
  const ccw = rotateBuffer90(buf, 3, 2, 'ccw');
  assert.deepEqual(ccw, { buffer: [C, F, B, E, A, D], width: 2, height: 3 });
  assert.deepEqual(rotateBuffer90(buf, 3, 2, -1), ccw);
  // 4 giros cw = identidade; cw depois ccw = identidade
  let cur = { buffer: buf, width: 3, height: 2 };
  for (let i = 0; i < 4; i++) cur = rotateBuffer90(cur.buffer, cur.width, cur.height, 'cw');
  assert.deepEqual(cur, { buffer: buf, width: 3, height: 2 });
  assert.throws(() => rotateBuffer90(buf, 3, 2, '180'), /direção inválida/);
});

// ---- retângulos ----

test('extractRect recorta nas bordas e pasteRect cola com clipping', () => {
  const buf = Array.from({ length: 12 }, (_, i) => `#0000${String(i).padStart(2, '0')}`); // 4x3
  const ext = extractRect(buf, 4, 3, { x: 2, y: 1, w: 5, h: 5 });
  assert.deepEqual(ext, { buffer: [buf[6], buf[7], buf[10], buf[11]], width: 2, height: 2, x: 2, y: 1 });
  assert.deepEqual(extractRect(buf, 4, 3, { x: 10, y: 0, w: 2, h: 2 }),
    { buffer: [], width: 0, height: 0, x: 10, y: 0 });
  // forma de history.js: (buf, w, rect)
  assert.deepEqual(extractRect(buf, 4, { x: 0, y: 0, w: 2, h: 1 }).buffer, [buf[0], buf[1]]);

  const dst = new Array(9).fill(null); // 3x3
  const stamp = { buffer: [A, B, C, D], width: 2, height: 2 };
  // colado em (-1,-1): só o canto inferior direito (D) cai no canvas
  assert.deepEqual(pasteRect(dst, 3, 3, stamp, -1, -1),
    [D, null, null, null, null, null, null, null, null]);
  assert.deepEqual(dst, new Array(9).fill(null)); // entrada intacta
  // transparente da origem não apaga (padrão); com transparent:false apaga
  const base = [A, A, A, A];
  assert.deepEqual(pasteRect(base, 2, 2, { buffer: [null, B, null, null], width: 2, height: 2 }, 0, 0),
    [A, B, A, A]);
  assert.deepEqual(pasteRect(base, 2, 2, { buffer: [null, B, null, null], width: 2, height: 2 }, 0, 0,
    { transparent: false }), [null, B, null, null]);
  // forma com array cru + dimensões
  assert.deepEqual(pasteRect(dst, 3, 3, [A, B], 2, 1, 1, 2).slice(6), [null, A, B]);
  assert.throws(() => pasteRect(dst, 3, 3, { buffer: [A], width: 2, height: 2 }, 0, 0), /origem inválida/);
});

test('rotateSelection gira retângulo e máscara mantendo o resto', () => {
  const buf = new Array(16).fill(null); // 4x4
  buf[0] = A; buf[1] = B; buf[15] = F;
  const r = rotateSelection(buf, 4, 4, { x: 0, y: 0, w: 2, h: 1 }, 'cw');
  assert.equal(r.buffer[0], A);
  assert.equal(r.buffer[4], B); // (0,1)
  assert.equal(r.buffer[1], null); // origem limpa
  assert.equal(r.buffer[15], F); // fora da seleção, intacto
  assert.deepEqual(r.rect, { x: 0, y: 0, w: 1, h: 2 });
  assert.deepEqual(selectionBounds(r.mask, 4, 4), r.rect);

  // máscara em L: (0,0)=A (1,0)=B (0,1)=C, com D fora da máscara em (1,1)
  const buf2 = [A, B, null, C, D, null, null, null, E]; // 3x3
  const mask = [true, true, false, true, false, false, false, false, false];
  const m = rotateSelection(buf2, 3, 3, mask, 'cw');
  assert.deepEqual(m.buffer, [C, A, null, null, B, null, null, null, E]);
  assert.deepEqual(m.mask, [true, true, false, false, true, false, false, false, false]);
  assert.deepEqual(buf2, [A, B, null, C, D, null, null, null, E]); // intacto
  // seleção vazia não quebra
  assert.deepEqual(rotateSelection(buf2, 3, 3, new Array(9).fill(false)).buffer, buf2);
});

test('cropBuffer, resizeCanvasBuffer (âncoras) e scaleBufferNearest', () => {
  const buf = [A, B, C, D, E, F, A, B, C]; // 3x3
  assert.deepEqual(cropBuffer(buf, 3, 3, { x: 1, y: 1, w: 2, h: 2 }),
    { buffer: [E, F, B, C], width: 2, height: 2, x: 1, y: 1 });
  assert.deepEqual(cropBuffer(buf, 3, 3, 0, 0, 2, 1).buffer, [A, B]);
  assert.throws(() => cropBuffer(buf, 3, 3, { x: 9, y: 9, w: 2, h: 2 }), /fora do canvas/);

  const small = [A, B, C, D]; // 2x2
  const grown = resizeCanvasBuffer(small, 2, 2, 4, 4, 'center');
  assert.deepEqual(grown, [
    null, null, null, null,
    null, A, B, null,
    null, C, D, null,
    null, null, null, null,
  ]);
  assert.deepEqual(resizeCanvasBuffer(small, 2, 2, 3, 3), // top-left padrão
    [A, B, null, C, D, null, null, null, null]);
  // encolher com âncora bottom-right mantém o canto inferior direito
  assert.deepEqual(resizeCanvasBuffer(buf, 3, 3, 2, 2, 'bottom-right'), [E, F, B, C]);
  assert.deepEqual(resizeCanvasBuffer(small, 2, 2, 3, 2, { x: 1, y: 0 }),
    [null, A, B, null, C, D]);
  assert.throws(() => resizeCanvasBuffer(small, 2, 2, 3, 3, 'meio'), /âncora inválida/);
  assert.throws(() => resizeCanvasBuffer(small, 2, 2, 0, 3), /tamanho inválido/);

  assert.deepEqual(scaleBufferNearest(small, 2, 2, 4, 4), {
    buffer: [A, A, B, B, A, A, B, B, C, C, D, D, C, C, D, D], width: 4, height: 4,
  });
  assert.deepEqual(scaleBufferNearest([A, B, C, D], 4, 1, 0.5),
    { buffer: [A, C], width: 2, height: 1 });
  assert.deepEqual(scaleBufferNearest(small, 2, 2, 2), { buffer: scaleBufferNearest(small, 2, 2, 4, 4).buffer, width: 4, height: 4 });
  assert.throws(() => scaleBufferNearest(small, 2, 2, 0), /fator inválido/);
});

// ---- laço e mover ----

test('pointInPolygon e lassoMask (centro do pixel, borda dentro)', () => {
  const square = [[0, 0], [2, 0], [2, 2], [0, 2]];
  assert.equal(pointInPolygon(1, 1, square), true);
  assert.equal(pointInPolygon(3, 1, square), false);
  assert.equal(pointInPolygon(0, 1, square), true); // borda
  assert.equal(pointInPolygon([1, 1], square), true);
  assert.equal(pointInPolygon({ x: 1, y: 1 }, [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }]), true);
  assert.equal(pointInPolygon(0, 0, [[0, 0], [1, 1]]), false); // <3 pontos
  const mask = lassoMask(square, 4, 4);
  assert.deepEqual(mask.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [0, 1, 4, 5]);
  assert.deepEqual(lassoMask([[0, 0], [1, 1]], 2, 2), [false, false, false, false]);
  // triângulo cobre a diagonal superior esquerda
  const tri = lassoMask([[0, 0], [3, 0], [0, 3]], 3, 3);
  assert.equal(tri[0], true);
  assert.equal(tri[8], false);
});

test('moveSelection move, recorta, copia e não apaga com transparente', () => {
  const buf = new Array(12).fill(null); // 4x3
  buf[0] = A;
  const mask = maskFromRect({ x: 0, y: 0, w: 1, h: 1 }, 4, 3);
  const moved = moveSelection(buf, 4, 3, mask, 2, 1);
  assert.equal(moved.buffer[0], null);
  assert.equal(moved.buffer[1 * 4 + 2], A);
  assert.deepEqual(selectionBounds(moved.mask, 4, 3), { x: 2, y: 1, w: 1, h: 1 });
  assert.equal(buf[0], A); // entrada intacta

  const gone = moveSelection(buf, 4, 3, mask, 10, 0); // sai do canvas: perde
  assert.ok(gone.buffer.every((p) => p === null));
  assert.ok(gone.mask.every((v) => v === false));

  const copied = moveSelection(buf, 4, 3, mask, 1, 0, { copy: true });
  assert.equal(copied.buffer[0], A);
  assert.equal(copied.buffer[1], A);

  // máscara inclui um transparente: ele não apaga o destino por padrão
  const buf2 = [A, null, B, null]; // 4x1, seleção = A + transparente
  const mask2 = [true, true, false, false];
  assert.deepEqual(moveSelection(buf2, 4, 1, mask2, 1, 0).buffer, [null, A, B, null]);
  assert.deepEqual(moveSelection(buf2, 4, 1, mask2, 1, 0, { transparent: false }).buffer,
    [null, A, null, null]);
  assert.throws(() => moveSelection(buf, 4, 3, [true], 1, 0), /máscara inválida/);
});

// ---- padrões ----

test('PATTERNS nomeados, patternAt global e patternBrushStamp', () => {
  assert.deepEqual(Object.keys(PATTERNS).sort(), ['cruz', 'listras', 'pontos', 'tijolo', 'xadrez']);
  for (const p of Object.values(PATTERNS)) {
    assert.equal(p.rows.length, p.height, p.id);
    assert.ok(p.rows.every((r) => r.length === p.width), p.id);
    assert.ok(p.rows.join('').includes('#'), p.id);
  }
  assert.equal(patternAt('xadrez', 0, 0), true);
  assert.equal(patternAt('xadrez', 1, 0), false);
  assert.equal(patternAt('xadrez', 2, 0), true); // tile repete
  assert.equal(patternAt('xadrez', -1, 0), false); // coordenada negativa
  assert.equal(patternAt('checker', 0, 0), true); // alias
  assert.equal(patternAt('listras', 4, 7), true);
  assert.equal(patternAt('tijolo', 0, 0), true); // fiada de argamassa
  assert.equal(patternAt('tijolo', 0, 1), false);
  assert.equal(patternAt('cruz', 1, 1), true); // centro da cruz
  assert.equal(patternAt('pontos', 2, 2), true);
  assert.throws(() => patternAt('flores', 0, 0), /padrão desconhecido/);

  // carimbo de um tile com canto superior esquerdo em (x,y)
  assert.deepEqual(patternBrushStamp('xadrez', 10, 10), [[10, 10], [11, 11]]);
  const cross = patternBrushStamp('cruz', 5, 5, { center: true });
  assert.equal(cross.length, 6);
  // tile par (4x4): o cruzamento cai 1px acima/esquerda do centro pedido
  assert.ok(cross.some(([x, y]) => x === 4 && y === 4));
  // pincel quadrado alinhado ao padrão global (arrastar sem costura)
  assert.deepEqual(patternBrushStamp('xadrez', 1, 1, { size: 3 }),
    [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]]);
});

// ---- contorno e sombra/luz ----

test('outlineBuffer contorna só transparente vizinho de opaco', () => {
  const buf = new Array(9).fill(null); // 3x3
  buf[4] = A;
  const ortho = outlineBuffer(buf, 3, 3, '#101010');
  assert.deepEqual(ortho, [null, '#101010', null, '#101010', A, '#101010', null, '#101010', null]);
  const diag = outlineBuffer(buf, 3, 3, '#101010', { diagonal: true });
  assert.ok(diag.every((p, i) => (i === 4 ? p === A : p === '#101010')));
  // pixel opaco vizinho não é repintado; entrada intacta
  const buf2 = [A, B, null];
  assert.deepEqual(outlineBuffer(buf2, 3, 1, '#101010'), [A, B, '#101010']);
  assert.deepEqual(buf, [null, null, null, null, A, null, null, null, null]);
  assert.throws(() => outlineBuffer(buf, 3, 3, 'preto'), /cor inválida/);
});

test('shadeColor/lightenColor/colorRamp derivam a rampa da própria cor', () => {
  assert.ok(lum(shadeColor('#808080')) < lum('#808080'));
  assert.ok(lum(lightenColor('#808080')) > lum('#808080'));
  assert.equal(shadeColor('#000000'), '#000000'); // clamp
  assert.equal(lightenColor('#ffffff'), '#ffffff');
  const shaded = shadeColor('#c0392b'); // matiz preservado: vermelho domina
  const n = parseInt(shaded.slice(1), 16);
  assert.ok((n >> 16) > ((n >> 8) & 255) && (n >> 16) > (n & 255));
  assert.ok(lum(shadeColor('#808080', 2)) < lum(shadeColor('#808080', 1)));
  const ramp = colorRamp('#808080', 5);
  assert.equal(ramp.length, 5);
  assert.equal(ramp[2], '#808080'); // original no meio
  for (let i = 1; i < ramp.length; i++) assert.ok(lum(ramp[i]) > lum(ramp[i - 1]));
  assert.throws(() => shadeColor('cinza'), /cor inválida/);
});

test('shadeBuffer: passo próprio, máscara, rampFn função e rampa de paleta', () => {
  const buf = ['#808080', null, '#808080'];
  const dark = shadeBuffer(buf, 3, 1, 'shade');
  assert.ok(lum(dark[0]) < 128);
  assert.equal(dark[1], null); // transparente fica
  assert.ok(lum(shadeBuffer(buf, 3, 1, 'lighten')[0]) > 128);
  assert.deepEqual(buf, ['#808080', null, '#808080']); // intacto
  // máscara limita
  const masked = shadeBuffer(buf, 3, 1, 'shade', null, { mask: [true, false, false] });
  assert.notEqual(masked[0], '#808080');
  assert.equal(masked[2], '#808080');
  // rampFn função recebe (hex, mode); retorno falsy mantém
  const seen = [];
  const custom = shadeBuffer(buf, 3, 1, 'darken', (hex, mode) => { seen.push(mode); return '#123456'; });
  assert.equal(custom[0], '#123456');
  assert.deepEqual(seen, ['shade', 'shade']);
  assert.equal(shadeBuffer(buf, 3, 1, 'shade', () => null)[0], '#808080');
  // rampa de paleta escura→clara: anda um índice, para na ponta
  const ramp = ['#000000', '#808080', '#ffffff'];
  assert.equal(shadeBuffer(['#808080'], 1, 1, 'shade', ramp)[0], '#000000');
  assert.equal(shadeBuffer(['#808080'], 1, 1, 'lighten', ramp)[0], '#ffffff');
  assert.equal(shadeBuffer(['#000000'], 1, 1, 'shade', ramp)[0], '#000000');
  assert.equal(shadeBuffer(['#707070'], 1, 1, 'lighten', ramp)[0], '#ffffff'); // mais próxima = cinza
  // rampa clara→escura também funciona
  assert.equal(shadeBuffer(['#808080'], 1, 1, 'shade', [...ramp].reverse())[0], '#000000');
  assert.throws(() => shadeBuffer(buf, 3, 1, 'inverter'), /modo inválido/);
});

// ---- clipboard ----

test('serializeSelection/pasteClipboard preservam formato e recortam', () => {
  const buf = [A, B, null, C, D, null, null, null, E]; // 3x3
  const mask = [true, true, false, true, false, false, false, false, false];
  const clip = serializeSelection(buf, 3, 3, mask);
  assert.deepEqual(clip, { width: 2, height: 2, pixels: [A, B, C, null] });
  assert.deepEqual(serializeSelection(buf, 3, 3, new Array(9).fill(false)),
    { width: 0, height: 0, pixels: [] });
  assert.deepEqual(serializeSelection(buf, 3, 3, { x: 0, y: 0, w: 2, h: 1 }),
    { width: 2, height: 1, pixels: [A, B] });

  const dst = new Array(9).fill(F);
  // colado em (2,2): só A cai; transparente do clip não apaga
  const pasted = pasteClipboard(dst, 3, 3, clip, 2, 2);
  assert.equal(pasted[8], A);
  assert.equal(pasted[0], F);
  assert.deepEqual(dst, new Array(9).fill(F)); // intacto
  assert.deepEqual(pasteClipboard(new Array(4).fill(null), 2, 2, clip, 0, 0), [A, B, C, null]);
  assert.throws(() => pasteClipboard(dst, 3, 3, { width: 2, height: 2, pixels: [A] }, 0, 0),
    /origem inválida/);
});

// ---- grupos de camadas ----

test('grupos: criar/renomear/atualizar/atribuir/excluir sem apagar camadas', () => {
  const p = createProject({ width: 4, height: 4 });
  assert.deepEqual(p.groups, []);
  assert.equal(p.layers[0].groupId, null);

  const group = addGroup(p, 'Personagem');
  assert.deepEqual(
    { name: group.name, visible: group.visible, opacity: group.opacity, collapsed: group.collapsed },
    { name: 'Personagem', visible: true, opacity: 1, collapsed: false });
  assert.equal(renameGroup(p, group.id, 'Herói'), true);
  assert.equal(renameGroup(p, group.id, '   '), false); // nome vazio não entra
  assert.equal(getGroup(p, group.id).name, 'Herói');
  assert.equal(updateGroup(p, group.id, { opacity: 2, collapsed: true }), true);
  assert.equal(group.opacity, 1); // clamp
  assert.equal(group.collapsed, true);
  assert.equal(updateGroup(p, 'sumiu', { visible: false }), false);

  const top = addLayer(p, 'Arma', group.id);
  assert.equal(top.groupId, group.id);
  assert.throws(() => addLayer(p, 'X', 'grupo-que-nao-existe'), /grupo inexistente/);
  assert.equal(assignLayerToGroup(p, p.layers[0].id, group.id), true);
  assert.equal(layersInGroup(p, group.id).length, 2);
  assert.equal(assignLayerToGroup(p, top.id, 'sumiu'), false);
  assert.equal(assignLayerToGroup(p, 'camada-sumida', group.id), false);
  // duplicar camada mantém o grupo
  assert.equal(duplicateLayer(p, top.id).groupId, group.id);

  const layerCount = p.layers.length;
  assert.equal(deleteGroup(p, group.id), true);
  assert.equal(p.layers.length, layerCount); // nenhuma camada apagada
  assert.ok(p.layers.every((l) => l.groupId === null)); // só desagrupou
  assert.equal(deleteGroup(p, group.id), false); // já foi
});

test('composite respeita visibilidade e opacidade do grupo', () => {
  const p = createProject({ width: 2, height: 2 });
  const group = addGroup(p, 'Topo');
  const top = addLayer(p, 'Branco', group.id);
  p.frames[0].cells[p.layers[0].id].fill('#000000');
  p.frames[0].cells[top.id].fill('#ffffff');

  assert.equal(compositeFrame(p, 0)[0], '#ffffff');
  group.opacity = 0.5;
  assert.equal(compositeFrame(p, 0)[0], '#808080'); // grupo 50%
  top.opacity = 0.5;
  assert.equal(compositeFrame(p, 0)[0], '#404040'); // camada 50% × grupo 50% = 25%
  top.opacity = 1; group.opacity = 1; group.visible = false;
  assert.equal(compositeFrame(p, 0)[0], '#000000'); // grupo invisível esconde
  group.visible = true; group.collapsed = true;
  assert.equal(compositeFrame(p, 0)[0], '#ffffff'); // collapsed é só UI
  // groupId pendurado (arquivo editado à mão) = sem grupo
  top.groupId = 'grupo-apagado';
  assert.equal(compositeFrame(p, 0)[0], '#ffffff');
});

test('grupos sobrevivem à serialização ida e volta', () => {
  const p = createProject({ width: 4, height: 4 });
  const group = addGroup(p, 'Cenário', { opacity: 0.5, collapsed: true });
  const layer = addLayer(p, 'Árvores', group.id);
  p.frames[0].cells[layer.id][0] = '#00ff00';
  const restored = deserializeProject(serializeProject(p));
  assert.equal(restored.groups.length, 1);
  assert.deepEqual(restored.groups[0],
    { id: group.id, name: 'Cenário', visible: true, opacity: 0.5, collapsed: true });
  assert.equal(restored.layers.find((l) => l.id === layer.id).groupId, group.id);
  assert.equal(restored.layers[0].groupId, null);
  assert.equal(restored.frames[0].cells[layer.id][0], '#00ff00');
});

test('migração: projeto antigo sem groups/groupId abre normal', () => {
  // JSON no formato da Fase 1: sem "groups", camadas sem "groupId".
  const old = JSON.stringify({
    app: 'pixelforge-studio', version: 1, name: 'Antigo', mode: 'free',
    styleId: '8bit', width: 2, height: 2, fps: 8,
    palette: ['#000000', '#ffffff'], colorHistory: [],
    layers: [{ id: 'layer-1', name: 'Camada 1', visible: true, locked: false, opacity: 1 }],
    frames: [{
      id: 'frame-1', durationMs: 125,
      cells: { 'layer-1': ['#ff0000', null, null, '#00ff00'] },
    }],
    activeFrame: 0, activeLayerId: 'layer-1',
    settings: { brushSize: 1, dither: 'bayer', symmetryH: false, symmetryV: false, onion: true, loop: true },
  });
  const p = deserializeProject(old);
  assert.deepEqual(p.groups, []);
  assert.equal(p.layers[0].groupId, null);
  assert.deepEqual(compositeFrame(p, 0), ['#ff0000', null, null, '#00ff00']);
  // e o projeto migrado aceita grupos e serializa já no formato novo
  const group = addGroup(p, 'Novo');
  assert.equal(assignLayerToGroup(p, 'layer-1', group.id), true);
  const json = JSON.parse(serializeProject(p));
  assert.equal(json.groups.length, 1);
  assert.equal(json.layers[0].groupId, group.id);
  assert.equal(deserializeProject(serializeProject(p)).layers[0].groupId, group.id);

  // objeto em memória sem groups (snapshot antigo): composite/addGroup normalizam
  const legacy = createProject({ width: 2, height: 2 });
  delete legacy.groups;
  delete legacy.layers[0].groupId;
  assert.equal(compositeFrame(legacy, 0).length, 4);
  assert.equal(addGroup(legacy, 'G').name, 'G');
  assert.equal(JSON.parse(serializeProject(legacy)).groups.length, 1);
});

test('deserialize sanitiza grupos duplicados/inválidos e groupId pendurado', () => {
  const data = {
    app: 'pixelforge-studio', version: 1, width: 1, height: 1,
    layers: [
      { id: 'l1', name: 'A', visible: true, locked: false, opacity: 1, groupId: 'g1' },
      { id: 'l2', name: 'B', visible: true, locked: false, opacity: 1, groupId: 'fantasma' },
    ],
    groups: [
      { id: 'g1', name: 'Um', visible: false, opacity: 7, collapsed: true },
      { id: 'g1', name: 'Duplicado', visible: true, opacity: 1, collapsed: false },
      { name: 'Sem id' },
      'lixo',
    ],
    frames: [{ id: 'f1', durationMs: 100, cells: { l1: ['#ff0000'], l2: [null] } }],
  };
  const p = deserializeProject(JSON.stringify(data));
  assert.equal(p.groups.length, 1);
  assert.deepEqual(p.groups[0],
    { id: 'g1', name: 'Um', visible: false, opacity: 1, collapsed: true });
  assert.equal(p.layers[0].groupId, 'g1');
  assert.equal(p.layers[1].groupId, null);
});
