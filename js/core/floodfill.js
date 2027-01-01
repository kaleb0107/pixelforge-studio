// Balde de tinta: flood fill 4-direções sobre array de pixels. Puro.
// Proveniência: implementação nossa; recomendações de algoritmo/correções
// vieram do Claude (a pedido do Kaleb), revisadas e testadas por nós.
// Ver docs/ARCHITECTURE.md. Não presumir licença MIT do material dele.
/**
 * @param {Array<string|null>} pixels modificado no lugar
 * @returns {number} quantos pixels mudaram
 */
export function floodFill(pixels, width, height, x, y, newColor) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
      || !Array.isArray(pixels) || pixels.length !== width * height) {
    throw new Error(`floodFill: dimensões inválidas (${width}x${height} para ${pixels?.length} pixels).`);
  }
  if (newColor !== null && !/^#[0-9a-f]{6}$/i.test(newColor)) {
    throw new Error(`floodFill: cor inválida "${newColor}" (use #rrggbb ou null).`);
  }
  if (x < 0 || y < 0 || x >= width || y >= height) return 0;
  const target = pixels[y * width + x] ?? null;
  const fill = newColor ?? null;
  if (target === fill) return 0;
  let changed = 0;
  const stack = [[x, y]];
  const seen = new Uint8Array(width * height);
  while (stack.length) {
    const [cx, cy] = stack.pop();
    const i = cy * width + cx;
    if (seen[i]) continue;
    seen[i] = 1;
    if ((pixels[i] ?? null) !== target) continue;
    pixels[i] = fill;
    changed++;
    if (cx > 0) stack.push([cx - 1, cy]);
    if (cx < width - 1) stack.push([cx + 1, cy]);
    if (cy > 0) stack.push([cx, cy - 1]);
    if (cy < height - 1) stack.push([cx, cy + 1]);
  }
  return changed;
}
