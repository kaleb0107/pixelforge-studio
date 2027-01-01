// Geometria das ferramentas de forma. Puro: devolve lista de [x,y].

export function linePoints(x0, y0, x1, y1) {
  const pts = [];
  let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy, x = x0, y = y0;
  for (;;) {
    pts.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return pts;
}

export function rectPoints(x0, y0, x1, y1, filled = false) {
  const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
  const pts = [];
  for (let y = ay; y <= by; y++) {
    for (let x = ax; x <= bx; x++) {
      if (filled || x === ax || x === bx || y === ay || y === by) pts.push([x, y]);
    }
  }
  return pts;
}

export function ellipsePoints(x0, y0, x1, y1, filled = false) {
  const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
  const cx = (ax + bx) / 2, cy = (ay + by) / 2;
  const rx = Math.max(0.5, (bx - ax) / 2), ry = Math.max(0.5, (by - ay) / 2);
  const pts = [];
  for (let y = ay; y <= by; y++) {
    for (let x = ax; x <= bx; x++) {
      const v = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
      if (filled ? v <= 1.05 : v <= 1.15 && v >= 0.55) pts.push([x, y]);
    }
  }
  if (!pts.length) pts.push([ax, ay]);
  return pts;
}

// Expande um ponto pelo tamanho do pincel (quadrado ancorado no centro).
export function brushPoints(x, y, size) {
  const pts = [];
  const off = Math.floor(size / 2);
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) pts.push([x - off + dx, y - off + dy]);
  }
  return pts;
}

// Espelha pontos conforme simetria horizontal/vertical do canvas.
export function symmetryPoints(pts, width, height, symH, symV) {
  const out = [...pts];
  if (symH) for (const [x, y] of pts) out.push([width - 1 - x, y]);
  if (symV) for (const [x, y] of pts) out.push([x, height - 1 - y]);
  if (symH && symV) for (const [x, y] of pts) out.push([width - 1 - x, height - 1 - y]);
  return out;
}
