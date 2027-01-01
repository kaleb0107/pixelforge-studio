// Worker da conversão foto→pixel: quantização/dithering fora da thread
// da UI para não travar o desenho em fotos grandes já reduzidas.
import { photoToPixels } from '../core/dither.js';

self.onmessage = (event) => {
  const { id, rgba, width, height, opts } = event.data;
  try {
    const result = photoToPixels(new Uint8ClampedArray(rgba), width, height, opts);
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
