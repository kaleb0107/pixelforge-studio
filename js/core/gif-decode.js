// Decoder GIF87a/89a próprio, puro e testável em Node (sem DOM, zero
// dependências). Companheiro do encoder de js/core/gif.js.
//
// parseGIF(bytes, opts) -> {
//   version: '87a'|'89a',
//   width, height,                  // tela lógica
//   loopCount,                      // null = sem NETSCAPE2.0 (toca 1 vez);
//                                   // 0 = loop infinito; n>0 = n repetições
//   backgroundIndex,                // índice da cor de fundo no LSD
//   backgroundColor,                // '#rrggbb' da paleta global ou null
//   frames: [{
//     delayMs,                      // rawDelayCs*10 com piso de 20ms
//     rawDelayCs,                   // delay cru do GCE (centésimos)
//     disposal,                     // 0..3 (0/1 mantém, 2 limpa, 3 restaura)
//     left, top, width, height,     // retângulo do frame no arquivo
//     interlaced,
//     transparentIndex,             // índice transparente ou null
//     pixels,                       // Uint8ClampedArray RGBA da tela lógica
//                                   // INTEIRA, já composta (disposal do
//                                   // frame anterior aplicado)
//   }],
//   truncated,                      // true se maxFrames cortou a decodificação
//   totalFrameCount,                // frames no arquivo (contados mesmo
//                                   // além do limite, sem decodificar)
//   warnings: [string],
// }
//
// Composição (como navegador): a tela começa TRANSPARENTE (a cor de
// fundo do LSD é exposta em backgroundColor mas não pintada); disposal 2
// limpa o retângulo do frame para transparente; disposal 3 restaura a
// tela de antes daquele frame; 0/1 (e valores reservados 4-7, tratados
// como 0) mantêm. Alpha de GIF é binário: 0 ou 255.
//
// Limites (opts, todos configuráveis):
//   maxFrames (512): além dele os frames são só CONTADOS (sub-blocos
//     pulados), truncated=true — nunca amostra em silêncio aqui; quem
//     amostra é gif-import.js.
//   maxPixels (16_777_216): teto da tela lógica; acima => erro claro.
//   maxBytes (64 MiB): teto do arquivo; acima => erro claro.
// Arquivo corrompido/truncado => Error com mensagem clara e offset.
// Trailer (0x3B) ausente com frames completos é tolerado com warning
// (navegadores toleram); truncamento no meio de uma estrutura é erro.

export const GIF_DECODE_DEFAULTS = {
  maxFrames: 512,
  maxPixels: 16_777_216,
  maxBytes: 64 * 1024 * 1024,
};
export const GIF_MIN_DELAY_MS = 20;

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return null;
}

/** true se os bytes começam com a assinatura GIF87a/GIF89a. */
export function isGIF(input) {
  const bytes = toBytes(input);
  if (!bytes || bytes.length < 6) return false;
  return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 // GIF
    && bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) // 87|89
    && bytes[5] === 0x61; // a
}

const hexOf = ([r, g, b]) => `#${[r, g, b]
  .map((v) => v.toString(16).padStart(2, '0')).join('')}`;

// LZW do GIF: códigos LSB-first, largura cresce de minCodeSize+1 até 12,
// clear reinicia o dicionário, EOI encerra. Trata o caso KwKwK (código
// igual ao próximo índice livre). Devolve Uint8Array de índices com
// exatamente `expected` entradas; erro claro se o fluxo acabar antes ou
// trouxer código impossível. Bytes além do necessário são ignorados
// (o chamador já consumiu os sub-blocos inteiros).
function lzwDecode(data, minCodeSize, expected, offsetForError) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const out = new Uint8Array(expected);
  let outPos = 0;

  // Dicionário como prefixo+sufixo (sem strings): entrada i = cadeia do
  // prefixo + suffix[i]; firstChar via subir até a raiz.
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let prevCode = -1;
  let prevFirst = 0;
  const reset = () => {
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
    prevCode = -1;
    for (let i = 0; i < clearCode; i++) { prefix[i] = -1; suffix[i] = i; }
  };
  reset();

  let bitPos = 0;
  const totalBits = data.length * 8;
  const readCode = () => {
    if (bitPos + codeSize > totalBits) return -1;
    let value = 0;
    for (let i = 0; i < codeSize; i++) {
      const p = bitPos + i;
      value |= ((data[p >> 3] >> (p & 7)) & 1) << i;
    }
    bitPos += codeSize;
    return value;
  };

  while (outPos < expected) {
    const code = readCode();
    if (code < 0) {
      throw new Error(`GIF truncado: dados LZW acabaram com ${outPos} de `
        + `${expected} pixels do frame (perto do byte ${offsetForError}).`);
    }
    if (code === clearCode) { reset(); continue; }
    if (code === eoiCode) break;
    if (code > nextCode) {
      throw new Error(`GIF corrompido: código LZW ${code} maior que o `
        + `dicionário (${nextCode}) perto do byte ${offsetForError}.`);
    }
    let stackTop = 0;
    let walk = code;
    if (code === nextCode) {
      // KwKwK: a entrada ainda não existe; ela é prev + primeiro(prev).
      if (prevCode < 0) {
        throw new Error(`GIF corrompido: código LZW ${code} sem anterior `
          + `perto do byte ${offsetForError}.`);
      }
      stack[stackTop++] = prevFirst;
      walk = prevCode;
    }
    while (walk >= clearCode) {
      stack[stackTop++] = suffix[walk];
      walk = prefix[walk];
      if (walk < 0 || stackTop > 4096) {
        throw new Error(`GIF corrompido: cadeia LZW inválida perto do byte ${offsetForError}.`);
      }
    }
    const firstChar = suffix[walk]; // walk < clearCode: literal
    stack[stackTop++] = firstChar;
    // Emite a cadeia de trás para frente.
    while (stackTop > 0 && outPos < expected) out[outPos++] = stack[--stackTop];

    if (prevCode >= 0 && nextCode < 4096) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode++;
      // A largura sobe assim que o próximo índice livre atinge
      // 2^codeSize: o próximo código lido já pode ser esse índice
      // (KwKwK) e não caberia na largura antiga. Validado contra o
      // encoder próprio e GIF gerado pelo Pillow (imagem ruidosa).
      if (nextCode >= (1 << codeSize) && codeSize < 12) codeSize++;
    }
    prevCode = code;
    prevFirst = firstChar;
  }
  if (outPos < expected) {
    throw new Error(`GIF truncado: frame terminou com ${outPos} de `
      + `${expected} pixels (perto do byte ${offsetForError}).`);
  }
  return out;
}

export function parseGIF(input, opts = {}) {
  const bytes = toBytes(input);
  if (!bytes) {
    throw new Error('parseGIF: esperado Uint8Array ou ArrayBuffer.');
  }
  const maxFrames = Math.max(1, Math.floor(opts.maxFrames ?? GIF_DECODE_DEFAULTS.maxFrames));
  const maxPixels = Math.max(1, Math.floor(opts.maxPixels ?? GIF_DECODE_DEFAULTS.maxPixels));
  const maxBytes = Math.max(1, Math.floor(opts.maxBytes ?? GIF_DECODE_DEFAULTS.maxBytes));
  if (bytes.length > maxBytes) {
    throw new Error(`GIF grande demais: ${bytes.length} bytes (limite ${maxBytes}).`);
  }
  if (!isGIF(bytes)) {
    throw new Error('Arquivo não é um GIF (assinatura GIF87a/GIF89a ausente).');
  }
  const version = bytes[4] === 0x37 ? '87a' : '89a';
  const warnings = [];
  let pos = 6;
  const need = (n, what) => {
    if (pos + n > bytes.length) {
      throw new Error(`GIF truncado: fim do arquivo lendo ${what} (byte ${pos}).`);
    }
  };
  const u16 = () => { const v = bytes[pos] | (bytes[pos + 1] << 8); pos += 2; return v; };

  // Logical Screen Descriptor.
  need(7, 'o descritor de tela');
  const width = u16();
  const height = u16();
  const lsdPacked = bytes[pos++];
  const backgroundIndex = bytes[pos++];
  pos++; // aspect ratio (ignorado, como nos navegadores)
  if (width < 1 || height < 1) {
    throw new Error(`GIF corrompido: dimensões da tela inválidas (${width}x${height}).`);
  }
  if (width * height > maxPixels) {
    throw new Error(`GIF grande demais: tela de ${width}x${height} `
      + `(${width * height} pixels, limite ${maxPixels}).`);
  }
  const readPalette = (sizeCode, what) => {
    const count = 1 << (sizeCode + 1);
    need(count * 3, what);
    const palette = [];
    for (let i = 0; i < count; i++) {
      palette.push([bytes[pos], bytes[pos + 1], bytes[pos + 2]]);
      pos += 3;
    }
    return palette;
  };
  let globalPalette = null;
  if (lsdPacked & 0x80) globalPalette = readPalette(lsdPacked & 0x07, 'a paleta global');

  // Sub-blocos: [tamanho, ...bytes]* terminados por tamanho 0.
  const readSubBlocks = (what) => {
    const chunks = [];
    let total = 0;
    for (;;) {
      need(1, what);
      const size = bytes[pos++];
      if (size === 0) break;
      need(size, what);
      chunks.push(bytes.subarray(pos, pos + size));
      total += size;
      pos += size;
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
    return out;
  };
  const skipSubBlocks = (what) => {
    for (;;) {
      need(1, what);
      const size = bytes[pos++];
      if (size === 0) return;
      need(size, what);
      pos += size;
    }
  };

  const canvas = new Uint8ClampedArray(width * height * 4); // transparente
  let savedCanvas = null; // estado antes de frame com disposal 3
  let pendingDisposal = null; // {disposal, left, top, width, height} do frame anterior
  let gce = null; // Graphic Control Extension aguardando a próxima imagem
  let loopCount = null;
  const frames = [];
  let totalFrameCount = 0;
  let truncated = false;
  let sawTrailer = false;

  const applyPendingDisposal = () => {
    if (!pendingDisposal) return;
    const { disposal, left, top, width: fw, height: fh } = pendingDisposal;
    if (disposal === 2) {
      const x0 = Math.max(0, left), y0 = Math.max(0, top);
      const x1 = Math.min(width, left + fw), y1 = Math.min(height, top + fh);
      for (let y = y0; y < y1; y++) {
        canvas.fill(0, (y * width + x0) * 4, (y * width + x1) * 4);
      }
    } else if (disposal === 3 && savedCanvas) {
      canvas.set(savedCanvas);
    }
    pendingDisposal = null;
    savedCanvas = null;
  };

  while (pos < bytes.length) {
    const marker = bytes[pos++];
    if (marker === 0x3b) { sawTrailer = true; break; }
    if (marker === 0x21) { // extensão
      need(1, 'o rótulo de uma extensão');
      const label = bytes[pos++];
      if (label === 0xf9) { // Graphic Control Extension
        need(1, 'a extensão de controle gráfico');
        const size = bytes[pos++];
        if (size !== 4) {
          throw new Error(`GIF corrompido: Graphic Control Extension com `
            + `tamanho ${size} (esperado 4) no byte ${pos - 1}.`);
        }
        need(5, 'a extensão de controle gráfico');
        const packed = bytes[pos];
        const rawDelayCs = bytes[pos + 1] | (bytes[pos + 2] << 8);
        const transIndex = bytes[pos + 3];
        pos += 4;
        if (bytes[pos++] !== 0) {
          throw new Error(`GIF corrompido: Graphic Control Extension sem `
            + `terminador no byte ${pos - 1}.`);
        }
        gce = {
          disposal: (packed >> 2) & 0x07,
          rawDelayCs,
          transparentIndex: (packed & 0x01) ? transIndex : null,
        };
      } else if (label === 0xff) { // Application Extension
        need(1, 'a extensão de aplicativo');
        const size = bytes[pos++];
        need(size, 'a extensão de aplicativo');
        const appId = String.fromCharCode(...bytes.subarray(pos, pos + size));
        pos += size;
        const data = readSubBlocks('a extensão de aplicativo');
        if ((appId === 'NETSCAPE2.0' || appId === 'ANIMEXTS1.0')
            && data.length >= 3 && data[0] === 1) {
          loopCount = data[1] | (data[2] << 8);
        }
      } else if (label === 0x01) { // Plain Text: cabeçalho fixo + sub-blocos
        need(1, 'a extensão de texto');
        const size = bytes[pos++];
        need(size, 'a extensão de texto');
        pos += size;
        skipSubBlocks('a extensão de texto');
      } else {
        // Comentário (0xFE) e extensões desconhecidas: sub-blocos.
        skipSubBlocks(`a extensão 0x${label.toString(16)}`);
      }
      continue;
    }
    if (marker !== 0x2c) {
      throw new Error(`GIF corrompido: byte inesperado 0x${marker.toString(16)} `
        + `no byte ${pos - 1} (esperado imagem, extensão ou fim).`);
    }
    // Image Descriptor.
    const frameOffset = pos - 1;
    need(9, 'o descritor de imagem');
    const left = u16(), top = u16(), fw = u16(), fh = u16();
    const imgPacked = bytes[pos++];
    if (fw < 1 || fh < 1) {
      throw new Error(`GIF corrompido: frame com dimensões inválidas `
        + `(${fw}x${fh}) no byte ${frameOffset}.`);
    }
    if (fw * fh > maxPixels) {
      throw new Error(`GIF grande demais: frame de ${fw}x${fh} `
        + `(${fw * fh} pixels, limite ${maxPixels}).`);
    }
    let palette = globalPalette;
    if (imgPacked & 0x80) palette = readPalette(imgPacked & 0x07, 'a paleta local');
    const interlaced = Boolean(imgPacked & 0x40);
    need(1, 'o tamanho mínimo de código LZW');
    const minCodeSize = bytes[pos++];
    if (minCodeSize < 2 || minCodeSize > 8) {
      throw new Error(`GIF corrompido: tamanho mínimo de código LZW `
        + `${minCodeSize} (esperado 2..8) no byte ${pos - 1}.`);
    }
    totalFrameCount++;
    if (frames.length >= maxFrames) {
      // Além do limite: conta e pula sem decodificar (truncated sinaliza).
      truncated = true;
      skipSubBlocks('os dados de imagem além do limite de frames');
      gce = null;
      continue;
    }
    if (!palette) {
      throw new Error(`GIF corrompido: frame ${totalFrameCount} sem paleta `
        + `(nem global, nem local) no byte ${frameOffset}.`);
    }
    const compressed = readSubBlocks('os dados de imagem');
    const indices = lzwDecode(compressed, minCodeSize, fw * fh, frameOffset);

    applyPendingDisposal();
    const disposal = gce ? gce.disposal : 0;
    if (disposal === 3) savedCanvas = new Uint8ClampedArray(canvas);
    const transparentIndex = gce ? gce.transparentIndex : null;
    // Ordem das linhas: interlace entrega em 4 passadas.
    const rowOrder = [];
    if (interlaced) {
      for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
        for (let y = start; y < fh; y += step) rowOrder.push(y);
      }
    } else {
      for (let y = 0; y < fh; y++) rowOrder.push(y);
    }
    for (let row = 0; row < fh; row++) {
      const y = top + rowOrder[row];
      if (y < 0 || y >= height) continue;
      for (let x = 0; x < fw; x++) {
        const index = indices[row * fw + x];
        if (index === transparentIndex) continue;
        const cx = left + x;
        if (cx < 0 || cx >= width) continue;
        const rgb = palette[index];
        if (!rgb) {
          throw new Error(`GIF corrompido: índice de cor ${index} fora da `
            + `paleta de ${palette.length} cores (frame ${totalFrameCount}).`);
        }
        const o = (y * width + cx) * 4;
        canvas[o] = rgb[0]; canvas[o + 1] = rgb[1]; canvas[o + 2] = rgb[2];
        canvas[o + 3] = 255;
      }
    }
    const rawDelayCs = gce ? gce.rawDelayCs : 0;
    frames.push({
      delayMs: Math.max(GIF_MIN_DELAY_MS, rawDelayCs * 10),
      rawDelayCs,
      disposal: disposal > 3 ? 0 : disposal,
      left, top, width: fw, height: fh,
      interlaced,
      transparentIndex,
      pixels: new Uint8ClampedArray(canvas),
    });
    pendingDisposal = {
      disposal: disposal > 3 ? 0 : disposal, left, top, width: fw, height: fh,
    };
    gce = null;
  }

  if (!frames.length) {
    throw new Error('GIF sem nenhum frame de imagem.');
  }
  if (!sawTrailer) warnings.push('GIF sem trailer (0x3B); frames completos foram aceitos.');
  if (truncated) {
    warnings.push(`GIF tem ${totalFrameCount} frames; só os primeiros `
      + `${frames.length} foram decodificados (limite maxFrames=${maxFrames}).`);
  }
  return {
    version,
    width,
    height,
    loopCount,
    backgroundIndex,
    backgroundColor: globalPalette?.[backgroundIndex]
      ? hexOf(globalPalette[backgroundIndex]) : null,
    frames,
    truncated,
    totalFrameCount,
    warnings,
  };
}
