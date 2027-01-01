// Layout de spritesheet. Puro.
// Proveniência: implementação nossa; recomendações de algoritmo/correções
// vieram do Claude (a pedido do Kaleb), revisadas e testadas por nós.
// Ver docs/ARCHITECTURE.md. Não presumir licença MIT do material dele.

/**
 * Calcula posições dos frames numa grade.
 * @returns {{width:number,height:number,columns:number,rows:number,
 *            frames:Array<{index:number,x:number,y:number,w:number,h:number}>}}
 */
export function spritesheetLayout(frameW, frameH, count, opts = {}) {
  if (!(frameW >= 1) || !(frameH >= 1) || !(count >= 1)) {
    throw new Error(`spritesheet: dimensões inválidas (${frameW}x${frameH}, ${count} frames).`);
  }
  const columns = Math.max(1, opts.columns || Math.ceil(Math.sqrt(count)) || 1);
  const padding = Math.max(0, opts.padding ?? 0); // borda externa
  const spacing = Math.max(0, opts.spacing ?? 0); // entre frames
  const rows = Math.max(1, Math.ceil(count / columns));
  const width = padding * 2 + columns * frameW + (columns - 1) * spacing;
  const height = padding * 2 + rows * frameH + (rows - 1) * spacing;
  const frames = [];
  for (let i = 0; i < count; i++) {
    const col = i % columns, row = Math.floor(i / columns);
    frames.push({
      index: i,
      x: padding + col * (frameW + spacing),
      y: padding + row * (frameH + spacing),
      w: frameW, h: frameH,
    });
  }
  return { width, height, columns, rows, frames };
}

function frameName(opts, i) {
  if (!opts.names) return `frame_${String(i).padStart(3, '0')}`;
  const name = opts.names[i];
  if (!name) throw new Error(`spritesheet: nome ausente para o frame ${i}.`);
  if (opts.names.indexOf(name) !== i) throw new Error(`spritesheet: nome de frame duplicado "${name}".`);
  return name;
}

export function spritesheetMetadata(project, layout, opts = {}) {
  return {
    app: 'PixelForge Studio',
    version: 1,
    image: opts.imageName || 'spritesheet.png',
    frameWidth: project.width,
    frameHeight: project.height,
    sheetWidth: layout.width,
    sheetHeight: layout.height,
    columns: layout.columns,
    rows: layout.rows,
    padding: opts.padding ?? 0,
    spacing: opts.spacing ?? 0,
    fps: project.fps,
    frames: layout.frames.map((f, i) => ({
      name: frameName(opts, i),
      x: f.x, y: f.y, w: f.w, h: f.h,
      durationMs: project.frames[i]?.durationMs ?? Math.round(1000 / project.fps),
    })),
  };
}
