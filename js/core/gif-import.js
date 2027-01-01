// Conversão de GIF decodificado (js/core/gif-decode.js) para frames do
// projeto: pixels '#rrggbb'|null + durationMs, prontos para o
// coordenador montar camadas/frames (js/core/project.js). Puro/testável.
//
// gifToProjectFrames(gif, opts) -> {
//   width, height, mode: 'preserve'|'convert',
//   frames: [{ pixels: Array<'#rrggbb'|null>, durationMs }],
//   palette: ['#rrggbb', ...],   // preserve: cores reais usadas;
//                                // convert: paleta ÚNICA de todos os frames
//   loopCount,                   // passthrough do decoder (null|0|n)
//   grid: { factor, width, height, exact:true } | null,
//   source: { width, height, frameCount, keptFrameCount, sampledOut,
//             sampleEvery, truncated },
//   warnings: [string],
// }
//
// Modos:
//  'preserve' (padrão): pixels/paleta originais, sem reprocessar.
//    - Se a tela passa de maxWidth/maxHeight (padrão 1024, teto do
//      projeto) tenta reduzir por fator INTEIRO exato com blocos
//      uniformes (pixel art ampliada) — sem perda. Se não couber assim,
//      erro claro pedindo 'convert' (nunca reduz com perda em silêncio).
//    - opts.gridFactor (número) ou opts.reduceGrid=true reduz pela
//      grade detectada mesmo cabendo (ex.: sprite 4x em 256px -> 64px).
//      Bloco não-uniforme com gridFactor explícito => erro.
//  'convert': pipeline foto→pixel existente (processing.js/dither.js):
//    resize de área ao reduzir (nearest ao ampliar) -> ajustes do
//    preset -> paleta COMPARTILHADA extraída de TODOS os frames juntos
//    (extractPalette sobre os frames empilhados) -> dithering de cada
//    frame contra essa mesma paleta -> artefatos/contorno do preset.
//    Como o dithering mapeia só para a paleta, todo pixel de todo frame
//    pertence à paleta única (consistência entre frames, sem cintilação
//    de paleta). opts: width/height (um só preserva proporção; nenhum:
//    largura do preset ou min(original,128)), colors (32), dither
//    ('floyd'|'bayer'|'atkinson'|'none'), preset (chave de
//    PROCESSING_PRESETS: define width/colors/dither/ajustes/artefatos/
//    contorno como padrão, sobrescrevível), contrast/saturation/shadow,
//    outline/outlineColor, artifacts.
//
// Frames: opts.sampleEvery (1) mantém 1 a cada N; se ainda passar de
// opts.maxFrames (240, teto do projeto) o passo sobe até caber —
// amostra a animação inteira em vez de cortar o fim. A duração de cada
// frame mantido soma a dele + a dos pulados seguintes (tempo total
// preservado), com teto de 10000ms por frame (limite do projeto;
// estouro vira warning). source/warnings contam o que foi amostrado.
//
// Alpha: o projeto é '#rrggbb'|null (sem canal alfa; #rrggbbaa não é
// suportado por normalizeHex). Pixel com alpha < alphaThreshold
// (padrão 128) vira null; acima vira cor opaca. GIF decodificado só tem
// alpha 0/255, então na prática transparente->null, opaco->hex.
import { rgbToHex } from './color.js';
import { applyDither, DITHER_METHODS } from './dither.js';
import {
  resizeArea, resizeNearest, extractPalette, adjustImage,
  removeArtifacts, applyOutline, PROCESSING_PRESETS,
} from './processing.js';

export const GIF_IMPORT_DEFAULTS = {
  mode: 'preserve',
  maxWidth: 1024,
  maxHeight: 1024,
  maxFrames: 240,
  sampleEvery: 1,
  colors: 32,
  dither: 'floyd',
  alphaThreshold: 128,
};
const MAX_DURATION_MS = 10000; // teto de durationMs do projeto

function assertGif(gif, fn) {
  if (!gif || !Number.isInteger(gif.width) || !Number.isInteger(gif.height)
      || gif.width < 1 || gif.height < 1
      || !Array.isArray(gif.frames) || !gif.frames.length
      || gif.frames.some((f) => !f || !f.pixels
        || f.pixels.length < gif.width * gif.height * 4)) {
    throw new Error(`${fn}: esperado o resultado de parseGIF() `
      + '({width, height, frames:[{pixels:RGBA, delayMs}]}).');
  }
}

// Blocos factor×factor uniformes em todos os frames dados? (bordas
// parciais só contam se factor não divide — aqui exigimos divisão exata
// antes de chamar, então todo bloco é cheio.)
function blocksUniform(frames, width, height, factor) {
  for (const frame of frames) {
    const d = frame.pixels;
    for (let by = 0; by < height; by += factor) {
      for (let bx = 0; bx < width; bx += factor) {
        const o0 = (by * width + bx) * 4;
        for (let y = by; y < by + factor; y++) {
          for (let x = bx; x < bx + factor; x++) {
            const o = (y * width + x) * 4;
            if (d[o] !== d[o0] || d[o + 1] !== d[o0 + 1]
                || d[o + 2] !== d[o0 + 2] || d[o + 3] !== d[o0 + 3]) return false;
          }
        }
      }
    }
  }
  return true;
}

/**
 * Detecta pixel art ampliada por fator inteiro: maior fator (2..maxFactor)
 * que divide largura e altura e cujos blocos são EXATAMENTE uniformes
 * nos frames amostrados (até 4, espalhados). Reduzir por esse fator não
 * perde nada. Sem fator exato => null (foto/GIF comum não inventa grade).
 * Aceita o resultado de parseGIF ou uma imagem {data,width,height}.
 * @returns {{factor:number,width:number,height:number,exact:true}|null}
 */
export function detectPixelGrid(gif, opts = {}) {
  let width, height, frames;
  if (gif && Array.isArray(gif.frames)) {
    assertGif(gif, 'detectPixelGrid');
    ({ width, height } = gif);
    const all = gif.frames;
    const picks = new Set([0, all.length - 1,
      Math.floor(all.length / 3), Math.floor((2 * all.length) / 3)]);
    frames = [...picks].map((i) => all[i]);
  } else if (gif && gif.data && gif.width >= 1 && gif.height >= 1) {
    ({ width, height } = gif);
    frames = [{ pixels: gif.data }];
  } else {
    throw new Error('detectPixelGrid: esperado resultado de parseGIF() '
      + 'ou imagem {data, width, height}.');
  }
  const maxFactor = Math.max(2, Math.floor(opts.maxFactor ?? 16));
  for (let factor = maxFactor; factor >= 2; factor--) {
    if (width % factor || height % factor) continue;
    // Saída mínima de 4px no menor lado: imagem sólida não "vira" 1x1.
    if (Math.min(width, height) / factor < 4) continue;
    if (blocksUniform(frames, width, height, factor)) {
      return { factor, width: width / factor, height: height / factor, exact: true };
    }
  }
  return null;
}

// Escolhe os frames mantidos e soma durações dos pulados.
function sampleFrames(gif, opts, warnings) {
  const total = gif.frames.length;
  let step = Math.max(1, Math.floor(opts.sampleEvery ?? GIF_IMPORT_DEFAULTS.sampleEvery));
  const maxFrames = Math.max(1, Math.floor(opts.maxFrames ?? GIF_IMPORT_DEFAULTS.maxFrames));
  if (Math.ceil(total / step) > maxFrames) {
    step = Math.ceil(total / maxFrames);
  }
  const kept = [];
  for (let i = 0; i < total; i += step) {
    let durationMs = 0;
    for (let j = i; j < Math.min(total, i + step); j++) {
      durationMs += gif.frames[j].delayMs ?? 100;
    }
    if (durationMs > MAX_DURATION_MS) {
      warnings.push(`Duração de um frame somou ${durationMs}ms e foi `
        + `limitada a ${MAX_DURATION_MS}ms (teto do projeto).`);
      durationMs = MAX_DURATION_MS;
    }
    kept.push({ frame: gif.frames[i], durationMs: Math.max(10, Math.round(durationMs)) });
  }
  if (step > 1) {
    warnings.push(`Amostragem de frames: mantidos ${kept.length} de ${total} `
      + `(1 a cada ${step}); durações dos pulados somadas nos mantidos.`);
  }
  if (gif.truncated) {
    warnings.push(`O GIF tinha ${gif.totalFrameCount ?? total} frames e só `
      + `${total} foram decodificados (limite do decoder).`);
  }
  return {
    kept,
    source: {
      width: gif.width, height: gif.height,
      frameCount: gif.totalFrameCount ?? total,
      keptFrameCount: kept.length,
      sampledOut: total - kept.length,
      sampleEvery: step,
      truncated: Boolean(gif.truncated),
    },
  };
}

function rgbaToHexPixels(pixels, width, height, alphaThreshold, paletteSet) {
  const out = new Array(width * height).fill(null);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (pixels[o + 3] < alphaThreshold) continue;
    const hex = rgbToHex(pixels[o], pixels[o + 1], pixels[o + 2]);
    out[i] = hex;
    if (paletteSet) paletteSet.add(hex);
  }
  return out;
}

function preserveFrames(gif, kept, opts, grid, warnings) {
  const maxWidth = Math.max(1, Math.floor(opts.maxWidth ?? GIF_IMPORT_DEFAULTS.maxWidth));
  const maxHeight = Math.max(1, Math.floor(opts.maxHeight ?? GIF_IMPORT_DEFAULTS.maxHeight));
  const alphaThreshold = opts.alphaThreshold ?? GIF_IMPORT_DEFAULTS.alphaThreshold;
  let factor = 1;
  if (Number.isInteger(opts.gridFactor) && opts.gridFactor > 1) {
    factor = opts.gridFactor;
    if (gif.width % factor || gif.height % factor) {
      throw new Error(`gridFactor ${factor} não divide ${gif.width}x${gif.height} exatamente.`);
    }
    if (!blocksUniform(kept.map((k) => k.frame), gif.width, gif.height, factor)) {
      throw new Error(`Blocos de ${factor}x${factor} não são uniformes: `
        + 'reduzir perderia pixels. Use o modo convert.');
    }
  } else if (opts.reduceGrid && grid) {
    factor = grid.factor;
    if (!blocksUniform(kept.map((k) => k.frame), gif.width, gif.height, factor)) {
      warnings.push('Grade detectada não se confirmou em todos os frames; '
        + 'importando no tamanho original.');
      factor = 1;
    }
  }
  if (gif.width / factor > maxWidth || gif.height / factor > maxHeight) {
    // Tenta o menor fator exato/sem perda que faça caber.
    let fitted = 0;
    for (let f = factor + 1; f <= 64; f++) {
      if (gif.width % f || gif.height % f) continue;
      if (gif.width / f > maxWidth || gif.height / f > maxHeight) continue;
      if (blocksUniform(kept.map((k) => k.frame), gif.width, gif.height, f)) {
        fitted = f; break;
      }
    }
    if (!fitted) {
      throw new Error(`GIF de ${gif.width}x${gif.height} passa do limite do `
        + `projeto (${maxWidth}x${maxHeight}) e não é pixel art ampliada por `
        + 'fator inteiro exato. Use o modo convert para redimensionar.');
    }
    warnings.push(`Reduzido por fator inteiro ${fitted}x (blocos uniformes, `
      + `sem perda) para caber em ${maxWidth}x${maxHeight}.`);
    factor = fitted;
  }
  const width = gif.width / factor;
  const height = gif.height / factor;
  const paletteSet = new Set();
  const frames = kept.map(({ frame, durationMs }) => {
    let pixels;
    if (factor === 1) {
      pixels = rgbaToHexPixels(frame.pixels, width, height, alphaThreshold, paletteSet);
    } else {
      pixels = new Array(width * height).fill(null);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const o = ((y * factor) * gif.width + x * factor) * 4;
          if (frame.pixels[o + 3] < alphaThreshold) continue;
          const hex = rgbToHex(frame.pixels[o], frame.pixels[o + 1], frame.pixels[o + 2]);
          pixels[y * width + x] = hex;
          paletteSet.add(hex);
        }
      }
    }
    return { pixels, durationMs };
  });
  if (factor > 1 && !warnings.some((w) => w.includes('fator inteiro'))) {
    warnings.push(`Pixel art reduzida pela grade ${factor}x: `
      + `${gif.width}x${gif.height} -> ${width}x${height} (sem perda).`);
  }
  return { width, height, frames, palette: [...paletteSet] };
}

function convertFrames(gif, kept, opts, warnings) {
  const presetName = opts.preset ?? null;
  let preset = {};
  if (presetName !== null) {
    const found = PROCESSING_PRESETS[presetName];
    if (!found) {
      throw new Error(`Preset desconhecido "${presetName}" `
        + `(${Object.keys(PROCESSING_PRESETS).join('|')}).`);
    }
    preset = found;
  }
  const pick = (key, fallback) => opts[key] ?? preset[key] ?? fallback;
  const maxWidth = Math.max(1, Math.floor(opts.maxWidth ?? GIF_IMPORT_DEFAULTS.maxWidth));
  const maxHeight = Math.max(1, Math.floor(opts.maxHeight ?? GIF_IMPORT_DEFAULTS.maxHeight));
  const alphaThreshold = opts.alphaThreshold ?? GIF_IMPORT_DEFAULTS.alphaThreshold;
  const colors = Math.max(2, Math.min(256,
    Math.floor(pick('colors', GIF_IMPORT_DEFAULTS.colors)) || GIF_IMPORT_DEFAULTS.colors));
  const dither = pick('dither', GIF_IMPORT_DEFAULTS.dither);
  if (!DITHER_METHODS.includes(dither)) {
    throw new Error(`Dithering inválido "${dither}" (${DITHER_METHODS.join('|')}).`);
  }
  let width = opts.width ?? preset.width ?? Math.min(gif.width, 128);
  let height = opts.height ?? null;
  if (height === null) height = Math.max(1, Math.round((gif.height * width) / gif.width));
  if (opts.width == null && opts.height != null) {
    width = Math.max(1, Math.round((gif.width * height) / gif.height));
  }
  width = Math.max(1, Math.min(maxWidth, Math.floor(width)));
  height = Math.max(1, Math.min(maxHeight, Math.floor(height)));
  if (width * height * kept.length > 16_777_216) {
    throw new Error(`Conversão grande demais: ${kept.length} frames de `
      + `${width}x${height}. Reduza a resolução ou o nº de frames.`);
  }

  // 1) Resize (+ ajustes do preset) de cada frame mantido.
  const contrast = pick('contrast', 0), saturation = pick('saturation', 0);
  const shadow = pick('shadow', 0);
  const resized = kept.map(({ frame }) => {
    let img = { data: frame.pixels, width: gif.width, height: gif.height };
    if (width !== gif.width || height !== gif.height) {
      const shrinking = width < gif.width || height < gif.height;
      img = shrinking ? resizeArea(img, width, height) : resizeNearest(img, width, height);
    } else {
      img = { data: new Uint8ClampedArray(frame.pixels), width, height };
    }
    if (contrast || saturation || shadow) {
      img = adjustImage(img, { contrast, saturation, shadow });
    }
    return img;
  });

  // 2) Paleta compartilhada: frames empilhados numa imagem só.
  const stacked = {
    data: new Uint8ClampedArray(width * height * resized.length * 4),
    width,
    height: height * resized.length,
  };
  resized.forEach((img, i) => stacked.data.set(img.data, i * width * height * 4));
  let palette = extractPalette(stacked, colors, { alphaThreshold });

  // 3) Dithering de cada frame contra a MESMA paleta.
  const artifacts = pick('artifacts', false);
  const outline = pick('outline', false);
  const outlineColor = pick('outlineColor', '#101010');
  const frames = resized.map((img, i) => {
    let pixels;
    if (!palette.length) {
      pixels = new Array(width * height).fill(null);
    } else {
      const rgbPixels = new Array(width * height).fill(null);
      for (let p = 0; p < width * height; p++) {
        const o = p * 4;
        if (img.data[o + 3] >= alphaThreshold) {
          rgbPixels[p] = [img.data[o], img.data[o + 1], img.data[o + 2]];
        }
      }
      pixels = applyDither(rgbPixels, width, height, palette, dither);
    }
    if (artifacts || outline) {
      let out = { data: new Uint8ClampedArray(width * height * 4), width, height };
      pixels.forEach((hex, p) => {
        if (hex) {
          const n = parseInt(hex.slice(1), 16);
          out.data.set([(n >> 16) & 255, (n >> 8) & 255, n & 255, 255], p * 4);
        }
      });
      if (artifacts) {
        out = removeArtifacts(out, {
          minComponentSize: pick('minComponentSize', 2),
          removeIsolated: pick('removeIsolated', true),
          alphaThreshold,
        });
      }
      if (outline) {
        out = applyOutline(out, {
          color: outlineColor,
          thickness: pick('outlineThickness', 1),
          threshold: alphaThreshold,
        });
      }
      pixels = rgbaToHexPixels(out.data, width, height, alphaThreshold, null);
    }
    return { pixels, durationMs: kept[i].durationMs };
  });
  // Contorno pode introduzir cor nova: ela entra na paleta compartilhada.
  if (outline) {
    const used = new Set(frames.flatMap((f) => f.pixels.filter(Boolean)));
    for (const hex of used) if (!palette.includes(hex)) palette.push(hex);
  }
  if (presetName) {
    warnings.push(`Convertido com preset ${presetName}: ${width}x${height}, `
      + `paleta compartilhada de ${palette.length} cores, dithering ${dither}.`);
  }
  return { width, height, frames, palette };
}

export function gifToProjectFrames(gif, opts = {}) {
  assertGif(gif, 'gifToProjectFrames');
  const mode = opts.mode ?? GIF_IMPORT_DEFAULTS.mode;
  if (mode !== 'preserve' && mode !== 'convert') {
    throw new Error(`Modo inválido "${mode}" (preserve|convert).`);
  }
  const warnings = [...(gif.warnings ?? [])];
  const { kept, source } = sampleFrames(gif, opts, warnings);
  const grid = detectPixelGrid(gif);
  const result = mode === 'preserve'
    ? preserveFrames(gif, kept, opts, grid, warnings)
    : convertFrames(gif, kept, opts, warnings);
  return {
    ...result,
    mode,
    loopCount: gif.loopCount ?? null,
    grid,
    source,
    warnings,
  };
}
