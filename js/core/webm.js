// WebM (EBML/Matroska) puro, sem dependências.
//
// Origem da ideia (2027-01-01): consulta ao Claude sobre cinematic/
// tilemap devolveu "spikes" testados (11/11 conferidos por nós em
// sandbox) e a seção de armadilhas de exportação — MediaRecorder grava
// em tempo real, perde frames se a aba travar e o WebM pode sair sem
// Duration/seek. O código dele NÃO foi copiado (sem licença); este
// muxer é implementação nossa a partir da especificação EBML/Matroska,
// com testes próprios (tests/webm-export.test.js).
//
// muxWebM: monta um WebM válido a partir de chunks já codificados
// (ex.: saída do WebCodecs VideoEncoder), com Duration no Info e Cues
// nos keyframes — exportação offline, mais rápida que tempo real e
// com seek. patchWebMDuration: conserta a Duration de um WebM já
// gravado (ex.: MediaRecorder) sem re-codificar.

const ID = {
  ebml: [0x1a, 0x45, 0xdf, 0xa3],
  ebmlVersion: [0x42, 0x86],
  ebmlReadVersion: [0x42, 0xf7],
  ebmlMaxIdLength: [0x42, 0xf2],
  ebmlMaxSizeLength: [0x42, 0xf3],
  docType: [0x42, 0x82],
  docTypeVersion: [0x42, 0x87],
  docTypeReadVersion: [0x42, 0x85],
  segment: [0x18, 0x53, 0x80, 0x67],
  info: [0x15, 0x49, 0xa9, 0x66],
  timestampScale: [0x2a, 0xd7, 0xb1],
  muxingApp: [0x4d, 0x80],
  writingApp: [0x57, 0x41],
  duration: [0x44, 0x89],
  tracks: [0x16, 0x54, 0xae, 0x6b],
  trackEntry: [0xae],
  trackNumber: [0xd7],
  trackUid: [0x73, 0xc5],
  trackType: [0x83],
  codecId: [0x86],
  defaultDuration: [0x23, 0xe3, 0x83],
  video: [0xe0],
  pixelWidth: [0xb0],
  pixelHeight: [0xba],
  cues: [0x1c, 0x53, 0xbb, 0x6b],
  cuePoint: [0xbb],
  cueTime: [0xb3],
  cueTrackPositions: [0xb7],
  cueTrack: [0xf7],
  cueClusterPosition: [0xf1],
  cluster: [0x1f, 0x43, 0xb6, 0x75],
  clusterTimestamp: [0xe7],
  simpleBlock: [0xa3],
};

export const WEBM_TIMESTAMP_SCALE = 1_000_000; // 1 tick = 1 ms

function concat(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// Tamanho EBML (vint): menor largura que comporta o valor sem colidir
// com o marcador de "tamanho desconhecido" (todos os bits de dados 1).
function encodeSize(value, width = 0) {
  let w = width;
  if (!w) {
    w = 1;
    while (value >= (1 << (7 * w)) - 1) w++;
  }
  if (w > 8 || value >= 2 ** (7 * w) - 1) throw new Error(`Tamanho EBML grande demais: ${value}`);
  const out = new Uint8Array(w);
  let v = value;
  for (let i = w - 1; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
  out[0] |= 1 << (8 - w);
  return out;
}

function element(id, payload, sizeWidth = 0) {
  return concat([Uint8Array.from(id), encodeSize(payload.length, sizeWidth), payload]);
}

function uintElement(id, value, width = 0) {
  let w = width;
  if (!w) { w = 1; while (value >= 256 ** w) w++; }
  const payload = new Uint8Array(w);
  let v = value;
  for (let i = w - 1; i >= 0; i--) { payload[i] = v % 256; v = Math.floor(v / 256); }
  if (v > 0) throw new Error(`Inteiro EBML não cabe em ${w} bytes: ${value}`);
  return element(id, payload);
}

function float64Element(id, value) {
  const payload = new Uint8Array(8);
  new DataView(payload.buffer).setFloat64(0, value, false);
  return element(id, payload);
}

function stringElement(id, text) {
  return element(id, new TextEncoder().encode(text));
}

function ebmlHeader() {
  return element(ID.ebml, concat([
    uintElement(ID.ebmlVersion, 1),
    uintElement(ID.ebmlReadVersion, 1),
    uintElement(ID.ebmlMaxIdLength, 4),
    uintElement(ID.ebmlMaxSizeLength, 8),
    stringElement(ID.docType, 'webm'),
    uintElement(ID.docTypeVersion, 2),
    uintElement(ID.docTypeReadVersion, 2),
  ]));
}

function infoElement(durationMs) {
  return element(ID.info, concat([
    uintElement(ID.timestampScale, WEBM_TIMESTAMP_SCALE),
    stringElement(ID.muxingApp, 'PixelForge Studio'),
    stringElement(ID.writingApp, 'PixelForge Studio'),
    float64Element(ID.duration, durationMs),
  ]));
}

function tracksElement({ width, height, codec, fps }) {
  const video = [uintElement(ID.pixelWidth, width), uintElement(ID.pixelHeight, height)];
  const entry = [
    uintElement(ID.trackNumber, 1),
    uintElement(ID.trackUid, 1),
    uintElement(ID.trackType, 1), // vídeo
    stringElement(ID.codecId, codec === 'vp9' ? 'V_VP9' : 'V_VP8'),
  ];
  if (fps > 0) entry.push(uintElement(ID.defaultDuration, Math.round(1e9 / fps)));
  entry.push(element(ID.video, concat(video)));
  return element(ID.tracks, element(ID.trackEntry, concat(entry)));
}

function simpleBlock(chunk, clusterStartMs) {
  const rel = Math.round(chunk.timestampMs) - clusterStartMs;
  if (rel < -32768 || rel > 32767) throw new Error('Timecode do bloco fora do intervalo do cluster.');
  const head = new Uint8Array(4);
  head[0] = 0x81; // track 1 em vint
  new DataView(head.buffer).setInt16(1, rel, false);
  head[3] = chunk.keyFrame ? 0x80 : 0x00;
  return element(ID.simpleBlock, concat([head, chunk.data]));
}

/**
 * Monta o WebM a partir de chunks codificados.
 * @param {Array<{data:Uint8Array, timestampMs:number, keyFrame:boolean}>} chunks
 *        em ordem de apresentação (sem B-frames: VP8/VP9 do WebCodecs).
 * @param {{width:number, height:number, durationMs:number,
 *          codec?:'vp8'|'vp9', fps?:number}} opts
 * @returns {Uint8Array}
 */
export function muxWebM(chunks, opts = {}) {
  const { width, height, durationMs, codec = 'vp8', fps = 0 } = opts;
  if (!Array.isArray(chunks) || !chunks.length) throw new Error('WebM precisa de pelo menos um chunk.');
  if (!(width > 0) || !(height > 0)) throw new Error('WebM precisa de largura/altura positivas.');
  if (!(durationMs > 0)) throw new Error('WebM precisa de duração positiva.');
  if (codec !== 'vp8' && codec !== 'vp9') throw new Error(`Codec WebM não suportado aqui: ${codec}`);
  let prevMs = -Infinity;
  for (const c of chunks) {
    if (!(c.data instanceof Uint8Array) || !c.data.length) throw new Error('Chunk WebM sem dados.');
    if (!Number.isFinite(c.timestampMs) || c.timestampMs < 0) throw new Error('Chunk WebM com timestamp inválido.');
    if (c.timestampMs < prevMs) throw new Error('Chunks WebM fora de ordem.');
    prevMs = c.timestampMs;
  }
  if (!chunks[0].keyFrame) throw new Error('O primeiro chunk WebM precisa ser keyframe.');

  // Clusters: um novo a cada keyframe (seek fino e timecode relativo
  // sempre dentro do int16). Chunk não-key antes de qualquer keyframe
  // já foi rejeitado acima.
  const clusters = [];
  for (const chunk of chunks) {
    if (chunk.keyFrame || !clusters.length) {
      clusters.push({ startMs: Math.round(chunk.timestampMs), chunks: [] });
    }
    clusters[clusters.length - 1].chunks.push(chunk);
  }
  const clusterBytes = clusters.map((cl) => element(ID.cluster, concat([
    uintElement(ID.clusterTimestamp, cl.startMs),
    ...cl.chunks.map((c) => simpleBlock(c, cl.startMs)),
  ])));

  const info = infoElement(durationMs);
  const tracks = tracksElement({ width, height, codec, fps });

  // Cues com CueClusterPosition em largura fixa de 8 bytes: o tamanho
  // das Cues não depende dos offsets, então dá pra calcular onde cada
  // cluster cai antes de montar o arquivo.
  const cuePoint = (timeMs, clusterPos) => element(ID.cuePoint, concat([
    uintElement(ID.cueTime, timeMs),
    element(ID.cueTrackPositions, concat([
      uintElement(ID.cueTrack, 1),
      uintElement(ID.cueClusterPosition, clusterPos, 8),
    ])),
  ]));
  const cuesProbe = element(ID.cues, concat(clusters.map((cl) => cuePoint(cl.startMs, 0))));
  let offset = info.length + tracks.length + cuesProbe.length;
  const clusterPositions = clusterBytes.map((bytes) => {
    const pos = offset;
    offset += bytes.length;
    return pos;
  });
  const cues = element(ID.cues, concat(
    clusters.map((cl, i) => cuePoint(cl.startMs, clusterPositions[i])),
  ));

  const segmentPayload = concat([info, tracks, cues, ...clusterBytes]);
  // Segment com tamanho em largura fixa de 8: posições das Cues são
  // relativas ao início do payload do Segment, independente do header.
  return concat([ebmlHeader(), element(ID.segment, segmentPayload, 8)]);
}

// ---- leitura mínima de EBML (para o patch de Duration) ----

function readId(bytes, at) {
  if (at >= bytes.length) return null;
  const first = bytes[at];
  if (!first) return null;
  let len = 1;
  while (len <= 4 && !(first & (1 << (8 - len)))) len++;
  if (len > 4 || at + len > bytes.length) return null;
  let hex = '';
  for (let i = 0; i < len; i++) hex += bytes[at + i].toString(16).padStart(2, '0');
  return { hex, len };
}

function readSize(bytes, at) {
  if (at >= bytes.length) return null;
  const first = bytes[at];
  if (!first) return null;
  let len = 1;
  while (len <= 8 && !(first & (1 << (8 - len)))) len++;
  if (len > 8 || at + len > bytes.length) return null;
  let value = first & (0xff >> len);
  for (let i = 1; i < len; i++) value = value * 256 + bytes[at + i];
  const unknown = value === 2 ** (7 * len) - 1;
  return { value: unknown ? null : value, len, unknown };
}

function readElementHead(bytes, at, end) {
  const id = readId(bytes, at);
  if (!id) return null;
  const size = readSize(bytes, at + id.len);
  if (!size) return null;
  const dataAt = at + id.len + size.len;
  const dataEnd = size.unknown ? end : Math.min(end, dataAt + size.value);
  if (!size.unknown && dataAt + size.value > end) return null;
  return {
    id: id.hex, headAt: at, sizeAt: at + id.len, sizeLen: size.len,
    size: size.value, unknownSize: size.unknown, dataAt, dataEnd,
    nextAt: size.unknown ? end : dataAt + size.value,
  };
}

function readUint(bytes, head) {
  let v = 0;
  for (let i = head.dataAt; i < head.dataEnd; i++) v = v * 256 + bytes[i];
  return v;
}

/**
 * Garante a Duration correta num WebM já gravado, sem re-codificar.
 * - Duration presente: sobrescreve no lugar (mesma largura float32/64).
 * - Duration ausente: insere no fim do Info, só quando isso não quebra
 *   posições absolutas (sem SeekHead/Cues antes do primeiro Cluster e
 *   tamanhos de Info/Segment reescrevíveis na mesma largura).
 * Caso contrário devolve o arquivo intacto com patched:false e o motivo
 * — nunca entrega arquivo corrompido fingindo que consertou.
 * @returns {{bytes:Uint8Array, patched:boolean, reason:string}}
 */
export function patchWebMDuration(input, durationMs) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const fail = (reason) => ({ bytes, patched: false, reason });
  if (!(durationMs > 0)) return fail('duração inválida');
  const header = readElementHead(bytes, 0, bytes.length);
  if (!header || header.id !== '1a45dfa3') return fail('sem cabeçalho EBML');
  const segment = readElementHead(bytes, header.nextAt, bytes.length);
  if (!segment || segment.id !== '18538067') return fail('sem Segment');

  let info = null;
  let hasSeekHead = false;
  let hasCues = false;
  let at = segment.dataAt;
  while (at < segment.dataEnd) {
    const el = readElementHead(bytes, at, segment.dataEnd);
    if (!el) break;
    if (el.id === '1f43b675') break; // primeiro Cluster: para de procurar
    if (el.id === '114d9b74') hasSeekHead = true;
    if (el.id === '1c53bb6b') hasCues = true;
    if (el.id === '1549a966') info = el;
    if (el.unknownSize) break;
    at = el.nextAt;
  }
  if (!info || info.unknownSize) return fail('sem Info de tamanho conhecido');

  let scale = WEBM_TIMESTAMP_SCALE;
  let durationEl = null;
  at = info.dataAt;
  while (at < info.dataEnd) {
    const el = readElementHead(bytes, at, info.dataEnd);
    if (!el || el.unknownSize) break;
    if (el.id === '2ad7b1') scale = readUint(bytes, el) || scale;
    if (el.id === '4489') durationEl = el;
    at = el.nextAt;
  }
  const durationTicks = (durationMs * 1e6) / scale;

  if (durationEl) {
    const width = durationEl.dataEnd - durationEl.dataAt;
    if (width !== 4 && width !== 8) return fail(`Duration com largura inesperada (${width})`);
    const out = Uint8Array.from(bytes);
    const view = new DataView(out.buffer, out.byteOffset);
    if (width === 4) view.setFloat32(durationEl.dataAt, durationTicks, false);
    else view.setFloat64(durationEl.dataAt, durationTicks, false);
    return { bytes: out, patched: true, reason: 'Duration sobrescrita no lugar' };
  }

  if (hasSeekHead || hasCues) {
    return fail('sem Duration e com SeekHead/Cues: inserir deslocaria posições absolutas');
  }
  const durationBytes = float64Element(ID.duration, durationTicks);
  const newInfoSize = info.size + durationBytes.length;
  const fits = (value, len) => value < 2 ** (7 * len) - 1;
  if (!fits(newInfoSize, info.sizeLen)) return fail('Info não comporta a Duration na mesma largura');
  if (!segment.unknownSize && !fits(segment.size + durationBytes.length, segment.sizeLen)) {
    return fail('Segment não comporta a Duration na mesma largura');
  }
  const out = concat([
    bytes.subarray(0, info.dataEnd),
    durationBytes,
    bytes.subarray(info.dataEnd),
  ]);
  out.set(encodeSize(newInfoSize, info.sizeLen), info.sizeAt);
  if (!segment.unknownSize) {
    out.set(encodeSize(segment.size + durationBytes.length, segment.sizeLen), segment.sizeAt);
  }
  return { bytes: out, patched: true, reason: 'Duration inserida no Info' };
}
