// Quantização de cor por median cut. Módulo puro.
// Proveniência: implementação nossa; recomendações de algoritmo/correções
// vieram do Claude (a pedido do Kaleb), revisadas e testadas por nós.
// Ver docs/ARCHITECTURE.md. Não presumir licença MIT do material dele.
import { rgbToHex } from './color.js';

/**
 * Reduz uma lista de pixels [r,g,b] a no máximo `maxColors` cores.
 * Retorna array de [r,g,b] (centroides das caixas).
 */
/**
 * Median cut + refinamento k-means sobre o histograma (ponderado).
 * Sem o refinamento, quando uma cor domina ~90% da imagem o median cut
 * gasta quase todas as caixas em variações dela e perde cores minoritárias
 * importantes. `refine: 0` desliga (median cut clássico).
 */
export function medianCut(pixels, maxColors, opts = {}) {
  const refine = Math.max(0, Math.floor(Number(opts.refine ?? 6)) || 0);
  const centroids = medianCutClassic(pixels, maxColors);
  if (!refine || centroids.length < 2) return centroids;
  // Histograma de cores distintas com peso.
  const hist = new Map();
  for (const p of pixels) {
    if (!p) continue;
    const key = p.join(',');
    const entry = hist.get(key);
    if (entry) entry.count++;
    else hist.set(key, { rgb: p, count: 1 });
  }
  const points = [...hist.values()];
  let centers = centroids.map((c) => [...c]);
  // Re-semeadura: o median cut com cor dominante gera vários centroides
  // quase idênticos dela e funde cores minoritárias num centro só — k-means
  // sozinho não separa cluster fundido. Troca centroide duplicado pelo
  // ponto do histograma mais distante dos demais centros.
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  for (let guard = 0; guard < centers.length; guard++) {
    let dup = -1;
    for (let i = 0; i < centers.length && dup < 0; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        if (dist2(centers[i], centers[j]) < 30 * 30) { dup = j; break; }
      }
    }
    if (dup < 0) break;
    let far = null, farScore = -1;
    for (const { rgb, count } of points) {
      const minD = Math.min(...centers.filter((_, i) => i !== dup).map((c) => dist2(rgb, c)));
      const score = minD * Math.min(count, 50);
      if (score > farScore) { farScore = score; far = rgb; }
    }
    if (!far || farScore <= 0) break;
    centers[dup] = [...far];
  }
  for (let iter = 0; iter < refine; iter++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const { rgb, count } of points) {
      const idx = nearestColorIndex(rgb, centers);
      const s = sums[idx];
      s[0] += rgb[0] * count; s[1] += rgb[1] * count; s[2] += rgb[2] * count; s[3] += count;
    }
    const next = centers.map((c, i) => (sums[i][3]
      ? [sums[i][0] / sums[i][3], sums[i][1] / sums[i][3], sums[i][2] / sums[i][3]].map(Math.round)
      : c));
    if (JSON.stringify(next) === JSON.stringify(centers)) break;
    centers = next;
  }
  // Deduplica centros que convergiram para a mesma cor.
  return [...new Map(centers.map((c) => [c.join(','), c])).values()];
}

function medianCutClassic(pixels, maxColors) {
  const clean = pixels.filter(Boolean);
  if (!clean.length || maxColors < 1) return [];
  // Se já há poucas cores distintas, devolve elas mesmas.
  const distinct = new Map();
  for (const p of clean) {
    const key = p.join(',');
    const e = distinct.get(key);
    if (e) e.count++; else distinct.set(key, { rgb: p, count: 1 });
  }
  if (distinct.size <= maxColors) {
    // Sem perda: ordena por frequência (cor dominante primeiro).
    return [...distinct.values()].sort((a, b) => b.count - a.count).map((e) => e.rgb);
  }

  let boxes = [clean];
  while (boxes.length < maxColors) {
    // Escolhe a caixa com maior amplitude num canal.
    let best = -1, bestRange = -1, bestChannel = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      for (let ch = 0; ch < 3; ch++) {
        let mn = 255, mx = 0;
        for (const p of box) { if (p[ch] < mn) mn = p[ch]; if (p[ch] > mx) mx = p[ch]; }
        if (mx - mn > bestRange) { bestRange = mx - mn; best = i; bestChannel = ch; }
      }
    });
    if (best < 0 || bestRange <= 0) break;
    const box = [...boxes[best]].sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = Math.floor(box.length / 2);
    boxes.splice(best, 1, box.slice(0, mid), box.slice(mid));
  }
  return boxes.filter((b) => b.length).map((box) => {
    const sum = [0, 0, 0];
    for (const p of box) { sum[0] += p[0]; sum[1] += p[1]; sum[2] += p[2]; }
    return sum.map((v) => Math.round(v / box.length));
  });
}

export function nearestColorIndex(rgb, paletteRgb) {
  let best = 0, bestDist = Infinity;
  for (let i = 0; i < paletteRgb.length; i++) {
    const p = paletteRgb[i];
    // Distância ponderada (percepção): verde pesa mais.
    const dr = rgb[0] - p[0], dg = rgb[1] - p[1], db = rgb[2] - p[2];
    const d = dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

export function quantizeToHexPalette(pixels, maxColors) {
  return medianCut(pixels, maxColors).map(([r, g, b]) => rgbToHex(r, g, b));
}
