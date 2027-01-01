import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TILEMAP_VERSION, sliceTileset, createTilemap, getTile, setTile,
  fillRect, floodFillTiles, addMapLayer, removeMapLayer, moveMapLayer,
  renameMapLayer, setMapLayerVisible, resizeMap, setTileCollision,
  isTileSolid, collisionAt, collisionRects, serializeTilemap,
  deserializeTilemap, exportTilemapJSON, importTilemapJSON,
} from '../js/core/tilemap.js';
import {
  buildSheetMetadata, generateGodotSpriteFrames, generateGodotScene,
  generateUnityJSON, generateGameMakerJSON, generateDefoldAtlas,
  generateDefoldJSON, escapeGodotString,
} from '../js/core/engine-presets.js';

// ---------- sliceTileset ----------

test('sliceTileset fatia grade simples com ids e retângulos', () => {
  const s = sliceTileset({ width: 96, height: 64, tileWidth: 32, tileHeight: 32 });
  assert.equal(s.cols, 3);
  assert.equal(s.rows, 2);
  assert.equal(s.tiles.length, 6);
  assert.deepEqual(s.tiles[0], { id: 0, col: 0, row: 0, x: 0, y: 0, w: 32, h: 32 });
  assert.deepEqual(s.tiles[4], { id: 4, col: 1, row: 1, x: 32, y: 32, w: 32, h: 32 });
  assert.deepEqual(s.tiles[5], { id: 5, col: 2, row: 1, x: 64, y: 32, w: 32, h: 32 });
});

test('sliceTileset respeita margin/spacing e descarta tile parcial', () => {
  // 2 tiles de 16 + spacing 2 + margin 1 dos dois lados = 36; sobra 4px.
  const s = sliceTileset({ width: 40, height: 36, tileWidth: 16, tileHeight: 16, margin: 1, spacing: 2 });
  assert.equal(s.cols, 2);
  assert.equal(s.rows, 2);
  assert.deepEqual(s.tiles.map((t) => [t.x, t.y]), [[1, 1], [19, 1], [1, 19], [19, 19]]);
  const partial = sliceTileset({ width: 100, height: 32, tileWidth: 32, tileHeight: 32 });
  assert.equal(partial.cols, 3); // 96px usados, 4px de sobra sem tile parcial
});

test('sliceTileset valida dimensões', () => {
  assert.throws(() => sliceTileset({ width: 0, height: 32, tileWidth: 16, tileHeight: 16 }), /width/);
  assert.throws(() => sliceTileset({ width: 32, height: 32, tileWidth: 0, tileHeight: 16 }), /tileWidth/);
  assert.throws(() => sliceTileset({ width: 32, height: 32, tileWidth: 16, tileHeight: 16, margin: -1 }), /margin/);
  assert.throws(() => sliceTileset({ width: 16, height: 16, tileWidth: 32, tileHeight: 32 }), /não cabe/);
  assert.throws(() => sliceTileset({ width: 64, height: 64, tileWidth: 32, tileHeight: 32, margin: 20 }), /não cabe/);
  assert.throws(() => sliceTileset(), /width/);
});

// ---------- mapa: criar, pintar, preencher ----------

test('createTilemap com camadas por número, nomes e objetos', () => {
  const a = createTilemap({ cols: 4, rows: 3, tileWidth: 16, tileHeight: 16 });
  assert.equal(a.layers.length, 1);
  assert.equal(a.layers[0].tiles.length, 12);
  assert.ok(a.layers[0].tiles.every((t) => t === null));
  assert.deepEqual(a.collision, {});
  const b = createTilemap({ cols: 2, rows: 2, layers: 3 });
  assert.equal(b.layers.length, 3);
  const c = createTilemap({ cols: 2, rows: 2, layers: ['chão', { name: 'topo', visible: false, opacity: 0.5 }] });
  assert.equal(c.layers[0].name, 'chão');
  assert.equal(c.layers[1].visible, false);
  assert.equal(c.layers[1].opacity, 0.5);
  assert.throws(() => createTilemap({ cols: 0 }), /cols/);
  assert.throws(() => createTilemap({ cols: 2000, rows: 2000 }), /cols|grande/);
});

test('setTile/getTile, borracha, fora do mapa e tileId inválido', () => {
  const map = createTilemap({ cols: 3, rows: 2, layers: 2 });
  assert.equal(setTile(map, 0, 1, 1, 7), true);
  assert.equal(getTile(map, 0, 1, 1), 7);
  assert.equal(getTile(map, 1, 1, 1), null); // outra camada intacta
  assert.equal(setTile(map, map.layers[1].id, 0, 0, 3), true); // por id
  assert.equal(getTile(map, 1, 0, 0), 3);
  assert.equal(setTile(map, 0, 1, 1, null), true); // borracha
  assert.equal(getTile(map, 0, 1, 1), null);
  assert.equal(setTile(map, 0, -1, 0, 1), false);
  assert.equal(setTile(map, 0, 3, 0, 1), false);
  assert.equal(getTile(map, 0, 99, 99), null);
  assert.throws(() => setTile(map, 0, 0, 0, -2), /tileId/);
  assert.throws(() => setTile(map, 0, 0, 0, 1.5), /tileId/);
  assert.throws(() => setTile(map, 9, 0, 0, 1), /camada/);
  assert.throws(() => getTile(map, 'nope', 0, 0), /camada/);
});

test('fillRect recorta nas bordas e conta células', () => {
  const map = createTilemap({ cols: 4, rows: 4 });
  assert.equal(fillRect(map, 0, 2, 2, 10, 10, 5), 4);
  assert.equal(getTile(map, 0, 3, 3), 5);
  assert.equal(getTile(map, 0, 1, 3), null);
  assert.equal(fillRect(map, 0, -2, -1, 3, 2, 6), 1); // só (0,0) dentro
  assert.equal(getTile(map, 0, 0, 0), 6);
  assert.equal(fillRect(map, 0, 0, 0, 0, 4, 1), 0);
});

test('floodFillTiles troca só a região conectada (4 direções)', () => {
  const map = createTilemap({ cols: 4, rows: 3 });
  // parede vertical de tile 1 na coluna 2; diagonal não conecta
  for (let y = 0; y < 3; y++) setTile(map, 0, 2, y, 1);
  setTile(map, 0, 3, 0, 9);
  const n = floodFillTiles(map, 0, 0, 0, 4);
  assert.equal(n, 6); // colunas 0-1 inteiras
  assert.equal(getTile(map, 0, 1, 2), 4);
  assert.equal(getTile(map, 0, 3, 1), null); // outro lado da parede intacto
  assert.equal(getTile(map, 0, 3, 0), 9);
  assert.equal(floodFillTiles(map, 0, 0, 0, 4), 0); // já é esse tile
  assert.equal(floodFillTiles(map, 0, -1, 0, 4), 0); // fora do mapa
  assert.equal(floodFillTiles(map, 0, 3, 1, 8), 2); // região vazia do outro lado
  assert.equal(floodFillTiles(map, 0, 3, 2, null), 2); // borracha no balde apaga a região
});

// ---------- camadas do mapa ----------

test('add/remove/move/rename/visible de camadas do mapa', () => {
  const map = createTilemap({ cols: 2, rows: 2, layers: ['a', 'b'] });
  const c = addMapLayer(map, 'c');
  assert.equal(map.layers.length, 3);
  assert.equal(map.layers[2], c);
  assert.equal(moveMapLayer(map, 2, -1), true);
  assert.deepEqual(map.layers.map((l) => l.name), ['a', 'c', 'b']);
  assert.equal(moveMapLayer(map, 0, -1), false);
  assert.equal(moveMapLayer(map, map.layers[2].id, 1), false); // topo não sobe mais
  assert.equal(renameMapLayer(map, 0, ' chão '), true);
  assert.equal(map.layers[0].name, 'chão');
  assert.equal(renameMapLayer(map, 0, '   '), false);
  setMapLayerVisible(map, 1, false);
  assert.equal(map.layers[1].visible, false);
  assert.equal(removeMapLayer(map, 1), true);
  assert.deepEqual(map.layers.map((l) => l.name), ['chão', 'b']);
  assert.equal(removeMapLayer(map, 0), true);
  assert.equal(removeMapLayer(map, 0), false); // última não sai
  assert.equal(map.layers.length, 1);
});

test('resizeMap preserva o canto superior esquerdo', () => {
  const map = createTilemap({ cols: 3, rows: 3, layers: 2 });
  setTile(map, 0, 0, 0, 1);
  setTile(map, 0, 2, 2, 2);
  setTile(map, 1, 1, 1, 3);
  resizeMap(map, 2, 4);
  assert.equal(map.cols, 2);
  assert.equal(map.rows, 4);
  assert.equal(getTile(map, 0, 0, 0), 1);
  assert.equal(getTile(map, 1, 1, 1), 3);
  assert.equal(map.layers[0].tiles.length, 8);
  resizeMap(map, 5, 5); // crescer: novo espaço vazio
  assert.equal(getTile(map, 0, 0, 0), 1);
  assert.equal(getTile(map, 0, 4, 4), null);
  assert.throws(() => resizeMap(map, 0, 5), /cols/);
});

// ---------- colisão ----------

test('colisão por tile, collisionAt entre camadas e retângulos mesclados', () => {
  const map = createTilemap({ cols: 5, rows: 3, tileWidth: 16, tileHeight: 16, layers: 2 });
  setTileCollision(map, 1, true);
  assert.equal(isTileSolid(map, 1), true);
  assert.equal(isTileSolid(map, 2), false);
  assert.equal(isTileSolid(map, null), false);
  // linha 0: sólidos em x=0,1,2 (camada 0) e x=4 (camada 1, invisível)
  setTile(map, 0, 0, 0, 1); setTile(map, 0, 1, 0, 1); setTile(map, 0, 2, 0, 1);
  setTile(map, 1, 4, 0, 1);
  setMapLayerVisible(map, 1, false);
  setTile(map, 0, 1, 1, 2); // não sólido
  setTile(map, 0, 3, 2, 1);
  assert.equal(collisionAt(map, 0, 0), true);
  assert.equal(collisionAt(map, 4, 0), true); // invisível ainda colide
  assert.equal(collisionAt(map, 4, 0, { visibleOnly: true }), false);
  assert.equal(collisionAt(map, 1, 1), false);
  assert.equal(collisionAt(map, -1, 0), false);
  assert.deepEqual(collisionRects(map), [
    { x: 0, y: 0, w: 3, h: 1, px: 0, py: 0, pw: 48, ph: 16 },
    { x: 4, y: 0, w: 1, h: 1, px: 64, py: 0, pw: 16, ph: 16 },
    { x: 3, y: 2, w: 1, h: 1, px: 48, py: 32, pw: 16, ph: 16 },
  ]);
  setTileCollision(map, 1, false);
  assert.equal(isTileSolid(map, 1), false);
  assert.deepEqual(collisionRects(map), []);
  assert.throws(() => setTileCollision(map, null, true), /tileId/);
});

// ---------- serialização / migração / export-import ----------

test('serialize/deserialize ida-e-volta preserva tudo', () => {
  const map = createTilemap({ name: 'Fase "1" 🌻', cols: 3, rows: 2, tileWidth: 16, tileHeight: 24, layers: ['chão', 'topo'] });
  setTile(map, 0, 0, 0, 5);
  setTile(map, 1, 2, 1, 9);
  setTileCollision(map, 5, true);
  const text = serializeTilemap(map);
  const parsed = JSON.parse(text);
  assert.equal(parsed.version, TILEMAP_VERSION);
  assert.equal(parsed.app, 'pixelforge-tilemap');
  const back = deserializeTilemap(text);
  assert.equal(back.name, 'Fase "1" 🌻');
  assert.equal(back.tileHeight, 24);
  assert.deepEqual(back.layers.map((l) => l.tiles), map.layers.map((l) => l.tiles));
  assert.deepEqual(back.layers.map((l) => l.id), map.layers.map((l) => l.id));
  assert.equal(isTileSolid(back, 5), true);
});

test('deserialize migra undefined/null/vazio para mapa padrão', () => {
  for (const input of [undefined, null, '']) {
    const map = deserializeTilemap(input);
    assert.equal(map.layers.length, 1);
    assert.ok(map.cols >= 1 && map.rows >= 1);
  }
});

test('deserialize migra legado sem version (camadas, data, linhas, collision array)', () => {
  const legacy = deserializeTilemap(JSON.stringify({
    cols: 2, rows: 2, tileWidth: 8,
    layers: [{ name: 'a', tiles: [1, null, -3, 'x'] }],
    collision: [1, 4],
  }));
  assert.deepEqual(legacy.layers[0].tiles, [1, null, null, null]); // lixo vira null
  assert.equal(isTileSolid(legacy, 1), true);
  assert.equal(isTileSolid(legacy, 4), true);
  assert.equal(legacy.tileHeight, 8);

  const tiledish = deserializeTilemap({ width: 3, height: 1, tileSize: 16, data: [0, 1, 2] });
  assert.equal(tiledish.cols, 3);
  assert.deepEqual(tiledish.layers[0].tiles, [0, 1, 2]);

  const rowsOfArrays = deserializeTilemap({ cols: 2, rows: 2, layers: [[[1, 2], [3, null]]] });
  assert.deepEqual(rowsOfArrays.layers[0].tiles, [1, 2, 3, null]);

  const short = deserializeTilemap({ cols: 3, rows: 3, layers: [{ tiles: [7] }] });
  assert.equal(short.layers[0].tiles.length, 9); // completa com null
  assert.equal(short.layers[0].tiles[0], 7);
});

test('deserialize rejeita lixo e versão futura', () => {
  assert.throws(() => deserializeTilemap('{oops'), /JSON inválido/);
  assert.throws(() => deserializeTilemap('42'), /não é um mapa/);
  assert.throws(() => deserializeTilemap({ app: 'outro-app' }), /não é um mapa/);
  assert.throws(() => deserializeTilemap({ app: 'pixelforge-tilemap', version: 99 }), /versão/);
});

test('exportTilemapJSON + importTilemapJSON ida-e-volta com tileset e colisão', () => {
  const sliced = sliceTileset({ width: 64, height: 32, tileWidth: 16, tileHeight: 16, spacing: 0 });
  const map = createTilemap({ name: 'caverna', cols: 4, rows: 2, tileWidth: 16, tileHeight: 16, layers: 2 });
  fillRect(map, 0, 0, 1, 4, 1, 0);
  setTile(map, 1, 3, 0, 7);
  setTileCollision(map, 0, true);
  const json = exportTilemapJSON(map, { ...sliced, image: 'caverna-tiles.png' });
  const parsed = JSON.parse(json); // JSON válido
  assert.equal(parsed.tileset.image, 'caverna-tiles.png');
  assert.equal(parsed.tileset.tiles.length, 8);
  assert.deepEqual(parsed.collisionRects, [
    { x: 0, y: 1, w: 4, h: 1, px: 0, py: 16, pw: 64, ph: 16 },
  ]);
  const back = importTilemapJSON(json);
  assert.equal(back.name, 'caverna');
  assert.deepEqual(back.layers.map((l) => l.tiles), map.layers.map((l) => l.tiles));
  assert.equal(back.tileset.image, 'caverna-tiles.png');
  assert.equal(back.tileset.cols, 4);
  assert.equal(isTileSolid(back, 0), true);
  // e o reimportado exporta igual (estável)
  assert.deepEqual(JSON.parse(exportTilemapJSON(back, back.tileset)).layers, parsed.layers);
});

// ---------- buildSheetMetadata ----------

const frames4 = () => [0, 1, 2, 3].map((i) => ({ name: `run_${i}`, width: 32, height: 48, durationMs: 100 }));

test('buildSheetMetadata: layout, hitbox, pivô e origem padrão/custom', () => {
  const meta = buildSheetMetadata({
    name: 'heroi', image: 'heroi.png', frames: frames4(), columns: 2, padding: 1, spacing: 2,
    fps: 10, hitbox: { x: 6, y: 8, w: 20, h: 40 }, pivot: { x: 0.5, y: 1 },
    animations: [{ name: 'run', frames: ['run_0', 'run_1', 'run_2', 'run_3'], fps: 12, loop: true }],
  });
  assert.equal(meta.sheetWidth, 1 * 2 + 2 * 32 + 2);
  assert.equal(meta.sheetHeight, 1 * 2 + 2 * 48 + 2);
  assert.deepEqual(meta.frames.map((f) => [f.x, f.y]), [[1, 1], [35, 1], [1, 51], [35, 51]]);
  assert.deepEqual(meta.frames[0].hitbox, { x: 6, y: 8, w: 20, h: 40 });
  assert.deepEqual(meta.frames[0].pivot, { x: 0.5, y: 1 });
  assert.deepEqual(meta.frames[0].origin, { x: 16, y: 48 });
  assert.equal(meta.animations[0].fps, 12);
  assert.deepEqual(meta.animations[0].frameIndices, [0, 1, 2, 3]);

  const plain = buildSheetMetadata({ frames: [{ width: 16, height: 16 }] });
  assert.deepEqual(plain.frames[0].hitbox, { x: 0, y: 0, w: 16, h: 16 }); // frame inteiro
  assert.deepEqual(plain.frames[0].pivot, { x: 0.5, y: 0.5 });
  assert.equal(plain.frames[0].name, 'frame_000');
  assert.equal(plain.animations[0].name, 'default'); // animação automática
  assert.equal(plain.animations[0].loop, true);

  const byOrigin = buildSheetMetadata({ frames: [{ width: 20, height: 10 }], origin: 'bottom-center' });
  assert.deepEqual(byOrigin.frames[0].pivot, { x: 0.5, y: 1 });
  assert.deepEqual(byOrigin.frames[0].origin, { x: 10, y: 10 });

  const clamped = buildSheetMetadata({
    frames: [{ width: 16, height: 16, hitbox: { x: 10, y: -5, w: 99, h: 99 }, pivot: { x: 2, y: -1 } }],
  });
  assert.deepEqual(clamped.frames[0].hitbox, { x: 10, y: 0, w: 6, h: 16 });
  assert.deepEqual(clamped.frames[0].pivot, { x: 1, y: 0 });
});

test('buildSheetMetadata: frames com x/y próprios e validações', () => {
  const meta = buildSheetMetadata({
    sheetWidth: 100, sheetHeight: 50,
    frames: [{ name: 'a', x: 0, y: 0, w: 10, h: 10 }, { name: 'b', x: 50, y: 20, w: 30, h: 20 }],
    animations: { idle: { frames: [0], fps: 4, loop: false } },
  });
  assert.equal(meta.sheetWidth, 100);
  assert.equal(meta.animations[0].name, 'idle');
  assert.equal(meta.animations[0].loop, false);
  assert.throws(() => buildSheetMetadata({ frames: [] }), /nenhum frame/);
  assert.throws(() => buildSheetMetadata({ frames: [{ width: 0, height: 8 }] }), /largura/);
  assert.throws(() => buildSheetMetadata({
    frames: [{ name: 'x', width: 8, height: 8 }, { name: 'x', width: 8, height: 8 }],
  }), /duplicado/);
  assert.throws(() => buildSheetMetadata({
    frames: [{ width: 8, height: 8 }, { width: 16, height: 8 }],
  }), /tamanhos diferentes/);
  assert.throws(() => buildSheetMetadata({
    sheetWidth: 10, sheetHeight: 10, frames: [{ x: 5, y: 0, w: 8, h: 8 }],
  }), /passa da sheet/);
  assert.throws(() => buildSheetMetadata({
    frames: frames4(), animations: [{ name: 'run', frames: ['nope'] }],
  }), /inexistente/);
  assert.throws(() => buildSheetMetadata({
    frames: frames4(), animations: [{ name: 'run', frames: [0], fps: 0 }],
  }), /fps/);
  assert.throws(() => buildSheetMetadata({ frames: [{ width: 8, height: 8 }], origin: 'meio' }), /origin/);
});

// ---------- Godot ----------

const weirdMeta = () => buildSheetMetadata({
  name: 'herói "especial" \\🌻',
  image: 'heroi.png',
  frames: [
    { name: 'parado "aspas"', width: 32, height: 32, durationMs: 200 },
    { name: 'anda\\barra\nquebra', width: 32, height: 32, durationMs: 100 },
  ],
  columns: 2, fps: 10,
  hitbox: { x: 4, y: 6, w: 24, h: 26 }, pivot: { x: 0.5, y: 1 },
  animations: [{ name: 'anda "rápido"', frames: [0, 1], fps: 12, loop: false }],
});

test('Godot .tres: estrutura, regiões, fps/loop e nomes escapados', () => {
  const tres = generateGodotSpriteFrames(weirdMeta());
  assert.match(tres, /^\; Gerado pelo PixelForge/m);
  assert.match(tres, /\[gd_resource type="SpriteFrames" load_steps=4 format=3\]/);
  assert.match(tres, /\[ext_resource type="Texture2D" path="res:\/\/heroi\.png" id="1_tex"\]/);
  const subResources = [...tres.matchAll(/\[sub_resource type="AtlasTexture" id="AtlasTexture_(\d+)"\]\natlas = ExtResource\("1_tex"\)\nregion = Rect2\((\d+), (\d+), (\d+), (\d+)\)/g)];
  assert.equal(subResources.length, 2);
  assert.deepEqual(subResources.map((m) => m.slice(1).map(Number)), [[0, 0, 0, 32, 32], [1, 32, 0, 32, 32]]);
  assert.match(tres, /\[resource\]/);
  assert.match(tres, /"loop": false/);
  assert.match(tres, /"speed": 12\.0/);
  assert.match(tres, /"name": &"anda \\"rápido\\""/); // StringName escapado
  assert.match(tres, /SubResource\("AtlasTexture_0"\)/);
  assert.match(tres, /SubResource\("AtlasTexture_1"\)/);
  // duração relativa: 200ms a 12fps = 2.4; 100ms = 1.2
  assert.match(tres, /"duration": 2\.4/);
  assert.match(tres, /"duration": 1\.2/);
  // metadata com hitbox/pivô e nome de frame escapado (sem quebra de linha crua)
  assert.match(tres, /metadata\/pixelforge = \{/);
  assert.match(tres, /"hitbox": \{"x": 4, "y": 6, "w": 24, "h": 26\}/);
  assert.ok(tres.includes('anda\\\\barra\\nquebra'));
  assert.ok(!tres.includes('anda\\barra\nquebra'));
  assert.equal(escapeGodotString('a"b\\c\nd'), 'a\\"b\\\\c\\nd');
  // aceita opções cruas também
  assert.match(generateGodotSpriteFrames({ frames: [{ width: 8, height: 8 }] }), /SpriteFrames/);
});

test('Godot .tscn: AnimatedSprite2D + colisão da hitbox', () => {
  const tscn = generateGodotScene(weirdMeta(), { spriteFramesPath: 'res://heroi.tres' });
  assert.match(tscn, /\[gd_scene load_steps=3 format=3\]/);
  assert.match(tscn, /\[ext_resource type="SpriteFrames" path="res:\/\/heroi\.tres" id="1_frames"\]/);
  assert.match(tscn, /type="AnimatedSprite2D"/);
  assert.match(tscn, /sprite_frames = ExtResource\("1_frames"\)/);
  assert.match(tscn, /animation = &"anda \\"rápido\\""/);
  assert.match(tscn, /\[sub_resource type="RectangleShape2D" id="RectangleShape2D_hitbox"\]\nsize = Vector2\(24, 26\)/);
  // centro da hitbox (4+12, 6+13) menos origem (16, 32) = (0, -13)
  assert.match(tscn, /type="CollisionShape2D"[\s\S]*position = Vector2\(0\.0, -13\.0\)/);
});

// ---------- Unity / GameMaker / Defold ----------

test('Unity JSON parseável, rect/pivot convertidos e nome esquisito', () => {
  const data = JSON.parse(generateUnityJSON(weirdMeta()));
  assert.equal(data.format, 'pixelforge-unity-spritesheet');
  assert.equal(data.name, 'herói "especial" \\🌻');
  assert.equal(data.sprites.length, 2);
  assert.equal(data.sprites[0].name, 'parado "aspas"');
  // sheet 64x32: frame 0 em (0,0) topo -> y Unity = 32-0-32 = 0
  assert.deepEqual(data.sprites[0].rect, { x: 0, y: 0, width: 32, height: 32 });
  assert.deepEqual(data.sprites[1].rect, { x: 32, y: 0, width: 32, height: 32 });
  assert.deepEqual(data.sprites[0].pivot, { x: 0.5, y: 0 }); // base vira 0 no Unity
  assert.deepEqual(data.sprites[0].pivotTopLeft, { x: 0.5, y: 1 });
  assert.deepEqual(data.sprites[0].hitbox, { x: 4, y: 6, w: 24, h: 26 });
  assert.deepEqual(data.sprites[0].hitboxUnity, { x: 4, y: 0, width: 24, height: 26 });
  assert.deepEqual(data.animations[0], {
    name: 'anda "rápido"', fps: 12, loop: false,
    frames: ['parado "aspas"', 'anda\\barra\nquebra'], frameIndices: [0, 1],
  });
});

test('Unity converte y de frame fora da primeira linha', () => {
  const meta = buildSheetMetadata({ frames: frames4(), columns: 2 }); // 64x96
  const data = JSON.parse(generateUnityJSON(meta));
  assert.deepEqual(data.sprites[2].sourceRect, { x: 0, y: 48, width: 32, height: 48 });
  assert.equal(data.sprites[2].rect.y, 0); // 96-48-48
  assert.equal(data.sprites[0].rect.y, 48);
});

test('GameMaker JSON parseável com origem e bbox inclusivo', () => {
  const data = JSON.parse(generateGameMakerJSON(weirdMeta()));
  assert.equal(data.format, 'pixelforge-gamemaker-sprite');
  const sprite = data.sprites[0];
  assert.equal(sprite.name, 'herói "especial" \\🌻');
  assert.deepEqual(sprite.origin, { x: 16, y: 32 });
  assert.deepEqual(sprite.bbox, { left: 4, top: 6, right: 27, bottom: 31 });
  assert.equal(sprite.frames.length, 2);
  assert.deepEqual(sprite.frames[1].rect, { x: 32, y: 0, width: 32, height: 32 });
  assert.equal(data.animations[0].fps, 12);
  assert.equal(data.animations[0].loop, false);
});

test('Defold atlas-like estruturado + JSON equivalente, nomes escapados', () => {
  const atlas = generateDefoldAtlas(weirdMeta());
  assert.match(atlas, /Não é o \.atlas nativo/);
  assert.match(atlas, /^image: "heroi\.png"$/m);
  assert.match(atlas, /^sheet_width: 64$/m);
  const frameBlocks = [...atlas.matchAll(/frame \{\n([\s\S]*?)\n\}/g)];
  assert.equal(frameBlocks.length, 2);
  assert.match(frameBlocks[0][1], /name: "parado \\"aspas\\""/);
  assert.match(frameBlocks[0][1], /x: 0\n {2}y: 0\n {2}width: 32\n {2}height: 32/);
  assert.match(frameBlocks[0][1], /pivot_x: 0\.5\n {2}pivot_y: 1/);
  assert.match(frameBlocks[0][1], /hitbox_width: 24/);
  assert.ok(atlas.includes('name: "anda\\\\barra\\nquebra"')); // JSON-escapado, 1 linha
  const animBlock = atlas.match(/animation \{\n([\s\S]*?)\n\}/)[1];
  assert.match(animBlock, /id: "anda \\"rápido\\""/);
  assert.match(animBlock, /fps: 12/);
  assert.match(animBlock, /playback: PLAYBACK_ONCE_FORWARD/); // loop false
  assert.equal([...animBlock.matchAll(/^ {2}frame: /gm)].length, 2);

  const data = JSON.parse(generateDefoldJSON(weirdMeta()));
  assert.equal(data.format, 'pixelforge-defold-atlas');
  assert.equal(data.animations[0].playback, 'PLAYBACK_ONCE_FORWARD');
  assert.deepEqual(data.frames[0].rect, { x: 0, y: 0, width: 32, height: 32 });
  assert.deepEqual(data.frames[0].hitbox, { x: 4, y: 6, w: 24, h: 26 });
  const loopMeta = buildSheetMetadata({ frames: frames4() });
  assert.equal(JSON.parse(generateDefoldJSON(loopMeta)).animations[0].playback, 'PLAYBACK_LOOP_FORWARD');
});

test('geradores aceitam opções cruas e rejeitam sem frames', () => {
  const opts = { frames: [{ width: 8, height: 8 }], name: 'x' };
  assert.ok(JSON.parse(generateUnityJSON(opts)).sprites.length === 1);
  assert.ok(JSON.parse(generateGameMakerJSON(opts)).sprites[0].frames.length === 1);
  assert.match(generateDefoldAtlas(opts), /frame \{/);
  assert.throws(() => generateGodotSpriteFrames({ frames: [] }), /nenhum frame/);
  assert.throws(() => generateUnityJSON(), /nenhum frame/);
});

test('fusão de colisão 2D: bloco 10x8 (80 células) vira 1 retângulo', () => {
  const map = createTilemap({ cols: 12, rows: 10, tileWidth: 16, tileHeight: 16, layers: 1 });
  setTileCollision(map, 1, true);
  fillRect(map, 0, 1, 1, 10, 8, 1);
  const rects = collisionRects(map);
  assert.equal(rects.length, 1);
  assert.deepEqual(rects[0], { x: 1, y: 1, w: 10, h: 8, px: 16, py: 16, pw: 160, ph: 128 });
  // Forma em L: cobertura total sem sobrepor nem perder célula.
  const l = createTilemap({ cols: 4, rows: 4, tileWidth: 8, tileHeight: 8, layers: 1 });
  setTileCollision(l, 1, true);
  fillRect(l, 0, 0, 0, 2, 4, 1);
  fillRect(l, 0, 2, 3, 2, 1, 1);
  const lRects = collisionRects(l);
  const covered = new Set();
  for (const r of lRects) {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      assert.ok(!covered.has(`${x},${y}`), `sobreposição em ${x},${y}`);
      covered.add(`${x},${y}`);
    }
  }
  assert.equal(covered.size, 10);
});

test('tilemap 40x30 ida-e-volta sem perda e corrompido é rejeitado', () => {
  const map = createTilemap({ name: 'grande', cols: 40, rows: 30, tileWidth: 16, tileHeight: 16, layers: 1 });
  for (let i = 0; i < 40 * 30; i += 7) map.layers[0].tiles[i] = i % 13;
  setTileCollision(map, 3, true);
  const text = serializeTilemap(map);
  const back = deserializeTilemap(text);
  assert.deepEqual(back.layers[0].tiles, map.layers[0].tiles);
  assert.equal(serializeTilemap(back), text); // estável, sem perda

  const corrupt = (mutate) => {
    const data = JSON.parse(text);
    mutate(data);
    return JSON.stringify(data);
  };
  assert.throws(() => deserializeTilemap(corrupt((d) => { d.layers[0].tiles.pop(); })), /corrompido/);
  assert.throws(() => deserializeTilemap(corrupt((d) => { d.layers[0].tiles[0] = -1; })), /corrompido/);
  assert.throws(() => deserializeTilemap(corrupt((d) => { d.layers[0].tiles[0] = 1.5; })), /corrompido/);
  assert.throws(() => deserializeTilemap(corrupt((d) => { d.layers[0].tiles[0] = 'x'; })), /corrompido/);
  assert.throws(() => deserializeTilemap(corrupt((d) => { d.cols = 39; })), /corrompido/);
  assert.throws(() => deserializeTilemap(corrupt((d) => { d.collision = { 3: 'sim' }; })), /corrompido/);
  assert.throws(() => deserializeTilemap(corrupt((d) => { d.layers = []; })), /corrompido/);
  // Legado sem version continua leniente (migração, não corrupção).
  assert.equal(deserializeTilemap({ cols: 2, rows: 2, layers: [{ tiles: [1] }] }).layers[0].tiles.length, 4);
});
