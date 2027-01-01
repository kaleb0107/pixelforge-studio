// Encoder GIF89a próprio (LZW). Puro: recebe frames já achatados
// (Array de '#rrggbb'|null) e devolve Uint8Array com o arquivo.
// Paleta global de até 255 cores + índice transparente; se passar disso,
// quantiza com median cut. Escala inteira opcional (nearest).
import { hexToRgb } from './color.js';
import { medianCut, nearestColorIndex } from './quantize.js';

function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = new Map();
  const reset = () => {
    dict = new Map();
    for (let i = 0; i < clearCode; i++) dict.set(String(i), i);
    nextCode = eoiCode + 1;
    codeSize = minCodeSize + 1;
  };
  reset();
  const bytes = [];
  let bitBuffer = 0, bitCount = 0;
  const emit = (code) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      bytes.push(bitBuffer & 255);
      bitBuffer >>= 8;
      bitCount -= 8;
    }
  };
  emit(clearCode);
  let prefix = [indices[0]];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const joined = [...prefix, k];
    const key = joined.join(',');
    if (dict.has(key)) {
      prefix = joined;
    } else {
      emit(dict.get(prefix.join(',')));
      if (nextCode < 4096) {
        dict.set(key, nextCode++);
        if (nextCode - 1 >= (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clearCode);
        reset();
      }
      prefix = [k];
    }
  }
  emit(dict.get(prefix.join(',')));
  emit(eoiCode);
  if (bitCount > 0) bytes.push(bitBuffer & 255);
  // Sub-blocos de até 255 bytes.
  const out = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.slice(i, i + 255);
    out.push(chunk.length, ...chunk);
  }
  out.push(0);
  return out;
}

/**
 * Delays em centésimos com erro acumulado distribuído: arredondar cada
 * frame isolado faz 30 frames de 33,3ms virarem 900ms em vez de 1000ms
 * (o GIF acelera). Arredondando o tempo acumulado, o total bate e cada
 * delay fica a no máximo 1cs do ideal. Piso de 2cs (abaixo disso os
 * navegadores ignoram o delay); com piso ativo o total pode passar.
 */
export function distributeDelayCs(durationsMs) {
  const delays = [];
  let accumulatedMs = 0;
  let emittedCs = 0;
  for (const ms of durationsMs) {
    accumulatedMs += Math.max(0, ms || 0);
    const targetCs = Math.round(accumulatedMs / 10);
    const delay = Math.max(2, targetCs - emittedCs);
    delays.push(delay);
    emittedCs += delay;
  }
  return delays;
}

/**
 * @param {Array<{pixels:Array<string|null>, durationMs:number}>} frames
 * @returns {Uint8Array}
 */
export function encodeGIF(frames, width, height, opts = {}) {
  const scale = Math.max(1, Math.round(opts.scale || 1));
  const loop = opts.loop !== false;
  if (!frames.length) throw new Error('GIF precisa de pelo menos um frame.');
  const W = width * scale, H = height * scale;

  // Paleta global.
  const colorSet = new Map();
  for (const f of frames) {
    for (const px of f.pixels) if (px && !colorSet.has(px)) colorSet.set(px, hexToRgb(px));
  }
  let paletteRgb = [...colorSet.values()];
  let quantized = false;
  if (paletteRgb.length > 255) {
    paletteRgb = medianCut(paletteRgb, 255);
    quantized = true;
  }
  const paletteSize = Math.max(2, 1 << Math.ceil(Math.log2(paletteRgb.length + 1)));
  const transparentIndex = paletteRgb.length; // logo após as cores
  const minCodeSize = Math.max(2, Math.ceil(Math.log2(paletteSize)));
  const indexOf = new Map();
  [...colorSet.keys()].forEach((hex, i) => {
    indexOf.set(hex, quantized ? nearestColorIndex(hexToRgb(hex), paletteRgb) : i);
  });

  const bytes = [];
  const push = (...b) => bytes.push(...b);
  const push16 = (v) => push(v & 255, (v >> 8) & 255);
  // Header + Logical Screen Descriptor
  push(...[...'GIF89a'].map((c) => c.charCodeAt(0)));
  push16(W); push16(H);
  push(0x80 | (Math.log2(paletteSize) - 1), 0, 0); // GCT presente, bg=0, aspect=0
  for (let i = 0; i < paletteSize; i++) {
    const rgb = paletteRgb[i] || [0, 0, 0];
    push(rgb[0], rgb[1], rgb[2]);
  }
  // Loop NETSCAPE2.0
  if (loop) {
    push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)));
    push(3, 1, 0, 0, 0); // loop infinito
  }
  const delaysCs = distributeDelayCs(frames.map((f) => f.durationMs || 125));
  frames.forEach((frame, frameIndex) => {
    const delayCs = delaysCs[frameIndex];
    // Graphic Control Extension (transparência + delay)
    push(0x21, 0xf9, 4, 0x09, delayCs & 255, (delayCs >> 8) & 255, transparentIndex, 0);
    // Image Descriptor
    push(0x2c); push16(0); push16(0); push16(W); push16(H); push(0);
    push(minCodeSize);
    const indices = new Array(W * H);
    for (let y = 0; y < H; y++) {
      const sy = Math.floor(y / scale);
      for (let x = 0; x < W; x++) {
        const sx = Math.floor(x / scale);
        const px = frame.pixels[sy * width + sx];
        indices[y * W + x] = px ? indexOf.get(px) : transparentIndex;
      }
    }
    push(...lzwEncode(indices, minCodeSize));
  });
  push(0x3b); // trailer
  return new Uint8Array(bytes);
}
