// Camada fina de UI sobre o núcleo de IA (js/core/ai.js).
//
// API nova (coordenador integra na UI):
//   import { generateImage, buildPrompt, POLLINATIONS_INFO } from './ai.js';
//   const result = await generateImage({ prompt, style, category, width,
//     height, seed, provider: 'pollinations' | 'custom' | 'local-onnx',
//     endpoint, model, apiKey, cropBorder });
//   // result: { blob, provider, model, seed, width, height, prompt, url,
//   //           cropBorder, cropBottomFraction, warnings[] }
//   // Mostre result.warnings na UI (logo do plano gratuito + rate limit).
//   // Se result.cropBorder, aplique applyCropBorderToBlob(result.blob).
//
// Compatibilidade: a chamada antiga generateImage(cfg, prompt, size)
// continua funcionando e retorna só o Blob (é o que o editor atual usa).
// Sem endpoint/modelo/chave no cfg, ela usa o Pollinations gratuito.
import {
  generateImage as generateImageCore,
  POLLINATIONS_INFO,
} from '../core/ai.js';

export {
  AiProviderError,
  AI_PROVIDERS,
  POLLINATIONS_INFO,
  aiConfigProblem,
  buildPollinationsUrl,
  buildPrompt,
  clampPollinationsSize,
  cropRgbaBottom,
  generateVariations,
  parseRetryAfter,
} from '../core/ai.js';

/**
 * Recorta a faixa inferior da imagem (logo do Pollinations) usando canvas.
 * Retorna um Blob PNG novo. Lança erro claro fora do navegador.
 */
export async function applyCropBorderToBlob(blob, fraction = POLLINATIONS_INFO.cropBottomFraction) {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new Error('Recorte da borda só está disponível no navegador (canvas). Em buffers puros, use cropRgbaBottom.');
  }
  const bitmap = await createImageBitmap(blob);
  const f = Math.max(0, Math.min(0.5, Number(fraction) || 0));
  const height = Math.max(1, bitmap.height - Math.floor(bitmap.height * f));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return new Promise((resolve, reject) => {
    canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('Falha ao recortar a borda da imagem.'))), 'image/png');
  });
}

export async function generateImage(cfgOrOpts, prompt, size) {
  // API nova: objeto único com .prompt -> resultado completo do núcleo.
  if (cfgOrOpts && typeof cfgOrOpts === 'object' && 'prompt' in cfgOrOpts && prompt === undefined) {
    const result = await generateImageCore(cfgOrOpts);
    if (result.cropBorder) result.blob = await applyCropBorderToBlob(result.blob, result.cropBottomFraction);
    return result;
  }
  // API antiga: (cfg, prompt, '1024x1024') -> Blob.
  const cfg = cfgOrOpts || {};
  const [w, h] = String(size || '512x512').split('x').map((v) => Number(v) || 512);
  const provider = cfg.provider || (cfg.endpoint || cfg.model || cfg.apiKey ? 'custom' : 'pollinations');
  const result = await generateImageCore({
    prompt,
    style: cfg.style,
    category: cfg.category,
    width: w,
    height: h,
    seed: cfg.seed,
    provider,
    endpoint: cfg.endpoint,
    model: cfg.model,
    apiKey: cfg.apiKey,
    cropBorder: cfg.cropBorder,
  });
  if (result.cropBorder) return applyCropBorderToBlob(result.blob, result.cropBottomFraction);
  return result.blob;
}
