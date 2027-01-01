// Limites de exportação no celular (puro, testável).
//
// Origem (2027-01-01): seção de armadilhas de exportação/performance
// da consulta ao Claude — compor na resolução lógica e ampliar só na
// saída, nunca guardar todos os frames, e o teto de canvas do iOS
// (~16,7 milhões de pixels) que faz exportação grande falhar em
// silêncio. Aqui o limite vira conta explícita antes de exportar.

// Safari/iOS: área máxima de canvas ~16.777.216 px (4096×4096).
// Acima disso o canvas pode vir em branco ou a aba morre por memória.
export const MAX_CANVAS_PIXELS = 16_777_216;
// Dimensão única conservadora (texturas/canvas mobile comuns).
export const MAX_CANVAS_DIMENSION = 16_384;

export function validateExportSize(width, height, opts = {}) {
  const maxPixels = opts.maxPixels ?? MAX_CANVAS_PIXELS;
  const maxDimension = opts.maxDimension ?? MAX_CANVAS_DIMENSION;
  const w = Math.round(width);
  const h = Math.round(height);
  const pixels = w * h;
  const problems = [];
  if (!(w > 0) || !(h > 0)) problems.push('dimensão inválida');
  if (w > maxDimension || h > maxDimension) {
    problems.push(`lado acima de ${maxDimension}px`);
  }
  if (pixels > maxPixels) {
    problems.push(`${pixels.toLocaleString('pt-BR')} px acima do teto de `
      + `${maxPixels.toLocaleString('pt-BR')} px do canvas no celular`);
  }
  return { ok: problems.length === 0, width: w, height: h, pixels, problems };
}

/**
 * Maior escala inteira (1..requested) que mantém a saída dentro do
 * teto de canvas. Se nem 1× cabe, devolve scale 1 com ok:false para a
 * UI avisar em vez de exportar em branco.
 */
export function clampExportScale(width, height, requestedScale, opts = {}) {
  const requested = Math.max(1, Math.round(requestedScale) || 1);
  let scale = requested;
  while (scale > 1 && !validateExportSize(width * scale, height * scale, opts).ok) scale--;
  const check = validateExportSize(width * scale, height * scale, opts);
  return {
    scale,
    requested,
    clamped: scale !== requested,
    ok: check.ok,
    width: check.width,
    height: check.height,
    pixels: check.pixels,
    problems: check.problems,
  };
}

/**
 * Estimativa de memória RGBA de guardar N frames renderizados — o
 * número que a UI usa para avisar antes de uma exportação pesada
 * (gerar → codificar → descartar, nunca acumular tudo).
 */
export function framesMemoryBytes(width, height, frameCount) {
  return Math.max(0, Math.round(width)) * Math.max(0, Math.round(height))
    * 4 * Math.max(0, Math.round(frameCount));
}
