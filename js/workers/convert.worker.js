// Worker da conversão foto→pixel: pipeline (processImage) fora da thread
// da UI para não travar o desenho em fotos grandes.
//
// Mensagens:
// - { id, kind: 'process', rgba: ArrayBuffer, width, height, config }
//     -> { id, ok, result: { pixels, width, height, palette, stats } }
//     pixels = Array<'#rrggbb'|null> pronto para virar camada;
//     stats = { stagesApplied, grid, before, after } (sem a config).
// - { id, rgba, width, height, opts } (formato antigo, photoToPixels)
//     -> { id, ok, result } — mantido para compatibilidade.
import { photoToPixels } from '../core/dither.js';
import { processImage } from '../core/processing.js';
import { rgbToHex } from '../core/color.js';

self.onmessage = (event) => {
  const { id, kind, rgba, width, height, opts, config } = event.data;
  try {
    if (kind === 'process') {
      const img = { data: new Uint8ClampedArray(rgba), width, height };
      const { image, palette, stats } = processImage(img, config || {});
      const pixels = new Array(image.width * image.height).fill(null);
      for (let i = 0; i < pixels.length; i++) {
        const o = i * 4;
        if (image.data[o + 3] >= 128) {
          pixels[i] = rgbToHex(image.data[o], image.data[o + 1], image.data[o + 2]);
        }
      }
      self.postMessage({
        id,
        ok: true,
        result: {
          pixels,
          width: image.width,
          height: image.height,
          palette,
          stats: {
            stagesApplied: stats.stagesApplied,
            grid: stats.grid,
            before: stats.before,
            after: stats.after,
          },
        },
      });
      return;
    }
    const result = photoToPixels(new Uint8ClampedArray(rgba), width, height, opts);
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
