// Exportação de vídeo offline (WebCodecs) + utilidades de exportação.
//
// Rota principal recomendada pelas armadilhas de exportação
// (2027-01-01): renderizar frame a frame e codificar com VideoEncoder
// — mais rápido que tempo real, sem perder frame se a aba travar, com
// Duration/Cues no WebM (muxer nosso em js/core/webm.js). MediaRecorder
// segue como fallback em tempo real (e é a rota com áudio no cinematic).
// Sem WebCodecs no navegador, esta rota simplesmente não aparece.
import { muxWebM } from '../core/webm.js';

export function webCodecsSupported() {
  return typeof window !== 'undefined'
    && 'VideoEncoder' in window && 'VideoFrame' in window;
}

const CODEC_CANDIDATES = [
  { codec: 'vp9', webCodecs: 'vp09.00.10.08' },
  { codec: 'vp8', webCodecs: 'vp8' },
];

/** Primeiro codec VP9/VP8 que o navegador confirma codificar neste tamanho. */
export async function pickVideoCodec(width, height, fps, bitrate) {
  if (!webCodecsSupported()) return null;
  for (const candidate of CODEC_CANDIDATES) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec: candidate.webCodecs, width, height,
        framerate: fps, bitrate,
      });
      if (support.supported) return candidate;
    } catch { /* tenta o próximo */ }
  }
  return null;
}

/**
 * Wake Lock durante a exportação: aba em segundo plano reduz/para
 * timers e a gravação em tempo real perde frames. Devolve função de
 * liberar; sem suporte, é no-op (não finge que segurou a tela).
 */
export async function acquireWakeLock() {
  try {
    if (!navigator.wakeLock?.request) return () => {};
    const lock = await navigator.wakeLock.request('screen');
    return () => { lock.release?.().catch(() => {}); };
  } catch {
    return () => {};
  }
}

/**
 * Exporta WebM offline a partir de frames desenhados sob demanda.
 * renderFrame(canvas, timeMs, index) desenha o frame; os frames são
 * gerados, codificados e descartados um a um (nunca todos na memória).
 * @returns {Promise<{blob:Blob, codec:string, frames:number}>}
 */
export async function exportWebMOffline({
  width, height, fps, timesMs, durationMs, renderFrame, onProgress,
}) {
  if (!webCodecsSupported()) throw new Error('Este navegador não tem WebCodecs (VideoEncoder).');
  if (!timesMs?.length) throw new Error('Nada para exportar: nenhum frame.');
  const bitrate = Math.min(12_000_000, Math.max(400_000, width * height * fps * 0.12));
  const picked = await pickVideoCodec(width, height, fps, bitrate);
  if (!picked) throw new Error('Nenhum codec VP9/VP8 disponível neste navegador/tamanho.');

  const chunks = [];
  let encoderError = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({
        data,
        timestampMs: chunk.timestamp / 1000,
        keyFrame: chunk.type === 'key',
      });
    },
    error: (err) => { encoderError = err; },
  });
  encoder.configure({
    codec: picked.webCodecs, width, height,
    framerate: fps, bitrate, latencyMode: 'quality',
  });

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const releaseWakeLock = await acquireWakeLock();
  try {
    const keyEvery = Math.max(1, Math.round(fps * 2)); // keyframe a cada ~2s
    for (let i = 0; i < timesMs.length; i++) {
      if (encoderError) throw encoderError;
      renderFrame(canvas, timesMs[i], i);
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(timesMs[i] * 1000),
        duration: Math.round(1e6 / fps),
      });
      encoder.encode(frame, { keyFrame: i % keyEvery === 0 });
      frame.close();
      // Não deixa a fila do encoder crescer sem limite no celular.
      while (encoder.encodeQueueSize > 8 && !encoderError) {
        await new Promise((r) => setTimeout(r, 5));
      }
      onProgress?.(i + 1, timesMs.length);
    }
    await encoder.flush();
    if (encoderError) throw encoderError;
  } finally {
    releaseWakeLock();
    try { encoder.close(); } catch { /* já fechado */ }
  }
  if (!chunks.length) throw new Error('O encoder não devolveu nenhum chunk.');
  chunks.sort((a, b) => a.timestampMs - b.timestampMs);
  const bytes = muxWebM(chunks, {
    width, height, codec: picked.codec, fps,
    durationMs: durationMs ?? (timesMs[timesMs.length - 1] + 1000 / fps),
  });
  return {
    blob: new Blob([bytes], { type: 'video/webm' }),
    codec: picked.codec,
    frames: chunks.length,
  };
}
