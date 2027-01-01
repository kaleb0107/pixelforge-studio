// Histórico undo/redo por patches (não snapshot inteiro por traço).
// Entrada de pixels: {type:'pixels', frameId, layerId, rect, before, after}
//   before/after = arrays de hex|null só do retângulo afetado.
// Entrada estrutural: {type:'snapshot', before, after} (JSON do projeto)
//   para criar/excluir camada/frame etc. — rara, custo aceitável.
// Um traço inteiro = uma entrada. Limite por bytes estimados. Puro.

export function diffRect(before, after, width, height) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if ((before[i] ?? null) !== (after[i] ?? null)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export function extractRect(cells, width, rect) {
  const out = [];
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) out.push(cells[y * width + x] ?? null);
  }
  return out;
}

export function applyRect(cells, width, rect, data) {
  let k = 0;
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) cells[y * width + x] = data[k++];
  }
}

export function makePixelPatch(frameId, layerId, before, after, width, height) {
  const rect = diffRect(before, after, width, height);
  if (!rect) return null;
  return {
    type: 'pixels', frameId, layerId, rect,
    before: extractRect(before, width, rect),
    after: extractRect(after, width, rect),
  };
}

const entryBytes = (e) => (e.type === 'pixels'
  ? (e.before.length + e.after.length) * 8
  : (e.before?.length || 0) + (e.after?.length || 0));

export class History {
  constructor(limitBytes = 32 * 1024 * 1024) {
    this.undoStack = [];
    this.redoStack = [];
    this.limitBytes = limitBytes;
    this.bytes = 0;
  }
  push(entry) {
    if (!entry) return;
    this.undoStack.push(entry);
    this.bytes += entryBytes(entry);
    this.redoStack = [];
    while (this.bytes > this.limitBytes && this.undoStack.length > 1) {
      this.bytes -= entryBytes(this.undoStack.shift());
    }
  }
  undo() {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.bytes -= entryBytes(e);
    this.redoStack.push(e);
    return e;
  }
  redo() {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push(e);
    this.bytes += entryBytes(e);
    return e;
  }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  clear() { this.undoStack = []; this.redoStack = []; this.bytes = 0; }
}
