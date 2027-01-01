// Testes nossos da exportação WebM offline + guardas de exportação.
// Origem da ideia: spikes/armadilhas da consulta ao Claude em
// 2027-01-01 (código dele não copiado; muxer e testes são nossos).
import test from 'node:test';
import assert from 'node:assert/strict';
import { muxWebM, patchWebMDuration } from '../js/core/webm.js';
import {
  validateExportSize, clampExportScale, framesMemoryBytes, MAX_CANVAS_PIXELS,
} from '../js/core/export-guard.js';
import { encodeGIF, distributeDelayCs } from '../js/core/gif.js';

// Leitor EBML mínimo só para conferir a estrutura do que muxamos.
function readHead(bytes, at, end) {
  const first = bytes[at];
  let idLen = 1;
  while (!(first & (1 << (8 - idLen)))) idLen++;
  const id = [...bytes.subarray(at, at + idLen)]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  const sizeFirst = bytes[at + idLen];
  let sizeLen = 1;
  while (!(sizeFirst & (1 << (8 - sizeLen)))) sizeLen++;
  let size = sizeFirst & (0xff >> sizeLen);
  for (let i = 1; i < sizeLen; i++) size = size * 256 + bytes[at + idLen + i];
  const dataAt = at + idLen + sizeLen;
  return { id, size, headAt: at, dataAt, dataEnd: Math.min(end, dataAt + size), nextAt: dataAt + size };
}
function children(bytes, head) {
  const out = [];
  let at = head.dataAt;
  while (at < head.dataEnd) {
    const el = readHead(bytes, at, head.dataEnd);
    out.push(el);
    at = el.nextAt;
  }
  return out;
}
function uintOf(bytes, head) {
  let v = 0;
  for (let i = head.dataAt; i < head.dataEnd; i++) v = v * 256 + bytes[i];
  return v;
}
function parseWebM(bytes) {
  const header = readHead(bytes, 0, bytes.length);
  assert.equal(header.id, '1a45dfa3');
  const segment = readHead(bytes, header.nextAt, bytes.length);
  assert.equal(segment.id, '18538067');
  assert.equal(segment.dataEnd, bytes.length, 'Segment cobre o arquivo todo');
  const top = children(bytes, segment);
  return { segment, top, byId: (id) => top.filter((el) => el.id === id) };
}

const fakeChunk = (timestampMs, keyFrame, fill = 0xaa, size = 40) => ({
  data: new Uint8Array(size).fill(fill), timestampMs, keyFrame,
});

test('muxWebM: estrutura, Duration, Cues apontando pros clusters', () => {
  const chunks = [
    fakeChunk(0, true), fakeChunk(33, false), fakeChunk(67, false),
    fakeChunk(1000, true), fakeChunk(1033, false),
  ];
  const bytes = muxWebM(chunks, { width: 320, height: 180, durationMs: 1067, codec: 'vp9', fps: 30 });
  const { segment, byId } = parseWebM(bytes);

  const [info] = byId('1549a966');
  const infoKids = children(bytes, info);
  const duration = infoKids.find((el) => el.id === '4489');
  assert.equal(new DataView(bytes.buffer, bytes.byteOffset + duration.dataAt, 8).getFloat64(0, false), 1067);
  const scale = infoKids.find((el) => el.id === '2ad7b1');
  assert.equal(uintOf(bytes, scale), 1_000_000);

  const [tracks] = byId('1654ae6b');
  const [entry] = children(bytes, tracks);
  const codec = children(bytes, entry).find((el) => el.id === '86');
  assert.equal(new TextDecoder().decode(bytes.subarray(codec.dataAt, codec.dataEnd)), 'V_VP9');

  const clusters = byId('1f43b675');
  assert.equal(clusters.length, 2, 'um cluster por keyframe');
  const clusterStarts = clusters.map((cl) => {
    const ts = children(bytes, cl).find((el) => el.id === 'e7');
    return uintOf(bytes, ts);
  });
  assert.deepEqual(clusterStarts, [0, 1000]);

  const [cues] = byId('1c53bb6b');
  const cuePoints = children(bytes, cues);
  assert.equal(cuePoints.length, 2);
  cuePoints.forEach((cue, i) => {
    const kids = children(bytes, cue);
    assert.equal(uintOf(bytes, kids.find((el) => el.id === 'b3')), clusterStarts[i]);
    const positions = children(bytes, kids.find((el) => el.id === 'b7'));
    const pos = uintOf(bytes, positions.find((el) => el.id === 'f1'));
    // Posição é relativa ao payload do Segment e cai num Cluster.
    assert.equal(segment.dataAt + pos, clusters[i].headAt);
  });
});

test('muxWebM: SimpleBlocks com timecode relativo e flag de keyframe', () => {
  const bytes = muxWebM(
    [fakeChunk(500, true, 1, 10), fakeChunk(533, false, 2, 10)],
    { width: 16, height: 16, durationMs: 600 },
  );
  const { byId } = parseWebM(bytes);
  const [cluster] = byId('1f43b675');
  const blocks = children(bytes, cluster).filter((el) => el.id === 'a3');
  assert.equal(blocks.length, 2);
  const rel = (b) => new DataView(bytes.buffer, bytes.byteOffset + b.dataAt + 1, 2).getInt16(0, false);
  assert.equal(bytes[blocks[0].dataAt], 0x81);
  assert.equal(rel(blocks[0]), 0);
  assert.equal(bytes[blocks[0].dataAt + 3] & 0x80, 0x80);
  assert.equal(rel(blocks[1]), 33);
  assert.equal(bytes[blocks[1].dataAt + 3] & 0x80, 0);
});

test('muxWebM rejeita entrada inválida', () => {
  const opts = { width: 16, height: 16, durationMs: 100 };
  assert.throws(() => muxWebM([], opts));
  assert.throws(() => muxWebM([fakeChunk(0, false)], opts), /keyframe/);
  assert.throws(() => muxWebM([fakeChunk(10, true), fakeChunk(5, false)], opts), /ordem/);
  assert.throws(() => muxWebM([fakeChunk(0, true)], { ...opts, codec: 'av1' }), /Codec/);
  assert.throws(() => muxWebM([{ data: new Uint8Array(0), timestampMs: 0, keyFrame: true }], opts));
});

test('patchWebMDuration sobrescreve Duration existente no lugar', () => {
  const bytes = muxWebM([fakeChunk(0, true)], { width: 16, height: 16, durationMs: 100 });
  const patched = patchWebMDuration(bytes, 2500);
  assert.equal(patched.patched, true);
  assert.equal(patched.bytes.length, bytes.length);
  const { byId } = parseWebM(patched.bytes);
  const duration = children(patched.bytes, byId('1549a966')[0]).find((el) => el.id === '4489');
  assert.equal(
    new DataView(patched.bytes.buffer, patched.bytes.byteOffset + duration.dataAt, 8).getFloat64(0, false),
    2500,
  );
});

test('patchWebMDuration insere Duration ausente sem SeekHead/Cues', () => {
  // Monta um WebM sem Duration removendo o elemento do Info na mão.
  const full = muxWebM([fakeChunk(0, true)], { width: 16, height: 16, durationMs: 100 });
  const { byId } = parseWebM(full);
  const info = byId('1549a966')[0];
  const duration = children(full, info).find((el) => el.id === '4489');
  const durationHeadAt = duration.dataAt - 3; // id(2) + size(1)
  const stripped = new Uint8Array(full.length - (duration.dataEnd - durationHeadAt));
  stripped.set(full.subarray(0, durationHeadAt), 0);
  stripped.set(full.subarray(duration.dataEnd), durationHeadAt);
  // Corrige tamanhos de Info (largura 1 aqui) e Segment (largura 8).
  const removed = duration.dataEnd - durationHeadAt;
  stripped[info.dataAt - 1] = (info.size - removed) | 0x80;
  const seg = readHead(full, readHead(full, 0, full.length).nextAt, full.length);
  let segSize = stripped.length - seg.dataAt;
  for (let i = 7; i >= 0; i--) { stripped[seg.headAt + 4 + i] = segSize % 256; segSize = Math.floor(segSize / 256); }
  stripped[seg.headAt + 4] |= 0x01; // vint largura 8

  const patched = patchWebMDuration(stripped, 3000);
  // Sem SeekHead mas COM Cues (nosso muxer gera): inserir é recusado
  // para não deslocar as posições das Cues.
  assert.equal(patched.patched, false);
  assert.match(patched.reason, /SeekHead\/Cues/);
  assert.equal(patched.bytes, stripped);
});

test('patchWebMDuration recusa lixo sem corromper', () => {
  const junk = new Uint8Array([1, 2, 3, 4]);
  const result = patchWebMDuration(junk, 1000);
  assert.equal(result.patched, false);
  assert.equal(result.bytes, junk);
});

test('export-guard: teto de canvas e clamp de escala', () => {
  assert.equal(validateExportSize(320, 180).ok, true);
  assert.equal(validateExportSize(8192, 8192).ok, false);
  assert.ok(validateExportSize(8192, 8192).pixels > MAX_CANVAS_PIXELS);
  const clamped = clampExportScale(1024, 1024, 16);
  assert.equal(clamped.clamped, true);
  assert.ok(clamped.width * clamped.height <= MAX_CANVAS_PIXELS);
  assert.equal(clampExportScale(64, 64, 4).scale, 4);
  const impossible = clampExportScale(8192, 8192, 4);
  assert.equal(impossible.scale, 1);
  assert.equal(impossible.ok, false);
  assert.equal(framesMemoryBytes(320, 180, 900), 320 * 180 * 4 * 900);
});

test('GIF: delays distribuídos somam a duração certa (sem acelerar)', () => {
  const delays = distributeDelayCs(Array(30).fill(1000 / 30));
  assert.equal(delays.reduce((a, b) => a + b, 0), 100); // 1s exato
  assert.ok(delays.every((d) => d === 3 || d === 4));
  assert.deepEqual(distributeDelayCs([100, 250, 40]), [10, 25, 4]);
  // encodeGIF usa a distribuição: 30 frames a 30fps = 100cs no arquivo.
  const frames = Array.from({ length: 30 }, () => ({
    pixels: ['#ff0000', null, null, '#00ff00'], durationMs: 1000 / 30,
  }));
  const gif = encodeGIF(frames, 2, 2);
  let totalCs = 0;
  for (let i = 0; i < gif.length - 3; i++) {
    if (gif[i] === 0x21 && gif[i + 1] === 0xf9) totalCs += gif[i + 4] | (gif[i + 5] << 8);
  }
  assert.equal(totalCs, 100);
});
