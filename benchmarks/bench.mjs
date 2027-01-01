// Benchmark do PixelForge (0.3.0): operações pesadas reais do núcleo,
// dados sintéticos determinísticos (PRNG com seed fixa), mediana de
// várias amostras após warmup. Zero dependências.
//
// Uso:
//   node benchmarks/bench.mjs              -> só imprime a tabela
//   node benchmarks/bench.mjs before       -> grava a seção "before" em
//   node benchmarks/bench.mjs after           benchmarks/results-0.3.0.json
// (rodar "before" no código pré-otimização e "after" no otimizado;
//  cada execução substitui só a própria seção do JSON)
//
// "composite frio" = 1 pixel de cada frame muda a cada iteração, então
// nenhum cache de composite pode servir o resultado pronto.
// "composite repetido" = mesmo frame sem mudanças (miniaturas, onion
// skin, exportações chamando compositeFrame de novo) — é onde um cache
// de composite ganha.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createProject, addLayer, compositeFrame,
  serializeProject, deserializeProject,
} from '../js/core/project.js';
import { photoToPixels } from '../js/core/dither.js';
import { processImage } from '../js/core/processing.js';
import { floodFill } from '../js/core/floodfill.js';
import { encodeGIF } from '../js/core/gif.js';

// PRNG determinístico (mulberry32).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PALETTE = [
  '#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070',
  '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7',
  '#f4f4f4', '#94b0c2', '#566c86', '#333c57', '#e8b44a', '#7a4a2b',
  '#2e6b4f', '#c94a4a', '#8a7bb8', '#f2ddc4', '#101010', '#ffffff',
];

// Projeto sintético: fundo cheio, camadas de cima com cobertura menor e
// opacidades variadas (exercita o caminho de mistura, não só cópia).
function syntheticProject(width, height, layerCount, frameCount, seed) {
  const rand = rng(seed);
  const project = createProject({ width, height, frames: frameCount });
  while (project.layers.length < layerCount) addLayer(project);
  const opacities = [1, 0.85, 0.6, 0.9, 0.5, 0.75, 0.95, 0.65];
  project.layers.forEach((layer, li) => { layer.opacity = opacities[li % opacities.length]; });
  for (const frame of project.frames) {
    project.layers.forEach((layer, li) => {
      const cells = frame.cells[layer.id];
      const coverage = li === 0 ? 1 : Math.max(0.25, 0.85 - li * 0.1);
      // Manchas coerentes (blocos 4x4) em vez de ruído puro: mais perto
      // de sprite de verdade e do custo real de parse/cache de cor.
      for (let by = 0; by < height; by += 4) {
        for (let bx = 0; bx < width; bx += 4) {
          const color = rand() < coverage
            ? PALETTE[Math.floor(rand() * PALETTE.length)] : null;
          for (let y = by; y < Math.min(height, by + 4); y++) {
            for (let x = bx; x < Math.min(width, bx + 4); x++) {
              cells[y * width + x] = color;
            }
          }
        }
      }
    });
  }
  return project;
}

// Foto sintética RGBA: gradiente + manchas senoidais + ruído leve.
function syntheticPhoto(width, height, seed) {
  const rand = rng(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      data[o] = 128 + 110 * Math.sin(x / 23) * Math.cos(y / 31) + (rand() - 0.5) * 24;
      data[o + 1] = 120 + 100 * Math.sin((x + y) / 41) + (rand() - 0.5) * 24;
      data[o + 2] = 140 + 105 * Math.cos(x / 29 - y / 37) + (rand() - 0.5) * 24;
      data[o + 3] = 255;
    }
  }
  return { data, width, height };
}

let sink = 0;
const consumeCells = (cells) => {
  sink += cells.length;
  for (let i = 0; i < cells.length; i += 997) if (cells[i]) sink += cells[i].charCodeAt(1);
};

const proj128 = syntheticProject(128, 128, 6, 8, 101);
const proj256 = syntheticProject(256, 256, 6, 4, 202);
const photo256 = syntheticPhoto(256, 256, 303);
const photo512 = syntheticPhoto(512, 512, 404);
const gifProject = syntheticProject(64, 64, 3, 12, 505);
const gifFrames = gifProject.frames.map((f, i) => ({
  pixels: compositeFrame(gifProject, i), durationMs: 125,
}));
const serialized128 = serializeProject(proj128);
let toggle = false;
// Muda 1 pixel por frame: invalida qualquer cache de composite.
function dirtyAllFrames(project) {
  toggle = !toggle;
  const top = project.layers[project.layers.length - 1];
  for (const frame of project.frames) {
    frame.cells[top.id][0] = toggle ? '#ff0000' : '#00ff00';
  }
}

const OPS = [
  {
    id: 'composite-128x128-6layers-8frames-cold',
    label: 'composite 128x128, 6 camadas, 8 frames (frio)',
    inner: 1, samples: 5, warmups: 1,
    run() {
      dirtyAllFrames(proj128);
      for (let i = 0; i < proj128.frames.length; i++) consumeCells(compositeFrame(proj128, i));
    },
  },
  {
    id: 'composite-128x128-repeat-x10',
    label: 'composite 128x128 repetido x10 (sem mudança)',
    inner: 1, samples: 5, warmups: 1,
    run() {
      for (let i = 0; i < 10; i++) consumeCells(compositeFrame(proj128, 0));
    },
  },
  {
    id: 'composite-256x256-6layers-4frames-cold',
    label: 'composite 256x256, 6 camadas, 4 frames (frio)',
    inner: 1, samples: 5, warmups: 1,
    run() {
      dirtyAllFrames(proj256);
      for (let i = 0; i < proj256.frames.length; i++) consumeCells(compositeFrame(proj256, i));
    },
  },
  {
    id: 'composite-256x256-repeat-x5',
    label: 'composite 256x256 repetido x5 (sem mudança)',
    inner: 1, samples: 5, warmups: 1,
    run() {
      for (let i = 0; i < 5; i++) consumeCells(compositeFrame(proj256, 0));
    },
  },
  {
    id: 'quantize-dither-photo-256x256-32colors-floyd',
    label: 'quantize+dither foto sintética 256x256, 32 cores, Floyd',
    inner: 1, samples: 5, warmups: 1,
    run() {
      const { pixels, palette } = photoToPixels(photo256.data, 256, 256, { colors: 32, dither: 'floyd' });
      sink += palette.length;
      consumeCells(pixels);
    },
  },
  {
    id: 'floodfill-256x256',
    label: 'flood fill 256x256 (região grande)',
    inner: 5, samples: 9,
    run() {
      const cells = new Array(256 * 256).fill('#3b5dc9');
      // Parede vertical com uma fresta: o flood atravessa e pinta quase tudo.
      for (let y = 0; y < 256; y++) if (y !== 128) cells[y * 256 + 128] = '#101010';
      sink += floodFill(cells, 256, 256, 0, 0, '#ffcd75');
    },
  },
  {
    id: 'processing-pipeline-512x512-to-128-32colors',
    label: 'pipeline processing 512x512 -> 128, 32 cores, Floyd',
    inner: 1, samples: 5, warmups: 1,
    run() {
      const { image, palette } = processImage(photo512, {
        width: 128, colors: 32, dither: 'floyd', ditherIntensity: 0.7,
        contrast: 4, saturation: 8, artifacts: true, outline: true,
      });
      sink += palette.length + image.data[0] + image.data[image.data.length - 1];
    },
  },
  {
    id: 'gif-encode-64x64-12frames-scale2',
    label: 'GIF encode 64x64, 12 frames, escala 2',
    inner: 2, samples: 9,
    run() {
      const gif = encodeGIF(gifFrames, 64, 64, { scale: 2 });
      sink += gif.length + gif[10];
    },
  },
  {
    id: 'serialize-deserialize-128x128-6layers-8frames',
    label: 'serialize+deserialize 128x128, 6 camadas, 8 frames',
    inner: 1, samples: 5, warmups: 1,
    run() {
      const text = serializeProject(proj128);
      const back = deserializeProject(text);
      sink += text.length + back.frames.length;
    },
  },
  {
    id: 'deserialize-128x128-6layers-8frames',
    label: 'deserialize 128x128, 6 camadas, 8 frames',
    inner: 1, samples: 5, warmups: 1,
    run() {
      const back = deserializeProject(serialized128);
      sink += back.layers.length;
    },
  },
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function measure(op) {
  for (let w = 0; w < (op.warmups ?? 2); w++) op.run(); // warmup (JIT + caches de cor)
  const perCall = [];
  for (let s = 0; s < op.samples; s++) {
    const t0 = performance.now();
    for (let i = 0; i < op.inner; i++) op.run();
    perCall.push((performance.now() - t0) / op.inner);
  }
  return {
    id: op.id,
    label: op.label,
    medianMs: Number(median(perCall).toFixed(3)),
    minMs: Number(Math.min(...perCall).toFixed(3)),
    maxMs: Number(Math.max(...perCall).toFixed(3)),
    samples: op.samples,
    innerIterations: op.inner,
  };
}

const label = process.argv[2] || null;
if (label && label !== 'before' && label !== 'after') {
  console.error('Uso: node benchmarks/bench.mjs [before|after]');
  process.exit(2);
}

const results = OPS.map((op) => { console.error(`medindo: ${op.id}`); return measure(op); });
console.log(`PixelForge bench (${label || 'sem gravar'}) — node ${process.version}, ${process.platform}/${process.arch}`);
for (const r of results) {
  console.log(`${r.label.padEnd(58)} mediana ${r.medianMs.toFixed(2).padStart(9)} ms  (min ${r.minMs.toFixed(2)}, max ${r.maxMs.toFixed(2)}, ${r.samples} amostras)`);
}
console.log(`checksum (anti dead-code): ${sink}`);

if (label) {
  const here = dirname(fileURLToPath(import.meta.url));
  const outPath = join(here, 'results-0.3.0.json');
  const doc = existsSync(outPath)
    ? JSON.parse(readFileSync(outPath, 'utf8'))
    : { version: '0.3.0', note: 'Medianas em ms por chamada; variância entre execuções existe — comparar ordens de grandeza, não casas decimais.' };
  doc.environment = {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    recordedAt: new Date().toISOString(),
  };
  doc[label] = results;
  if (doc.before && doc.after) {
    const beforeById = new Map(doc.before.map((r) => [r.id, r.medianMs]));
    doc.speedup = doc.after
      .filter((r) => beforeById.has(r.id))
      .map((r) => ({
        id: r.id,
        beforeMs: beforeById.get(r.id),
        afterMs: r.medianMs,
        ratio: Number((beforeById.get(r.id) / r.medianMs).toFixed(2)),
      }));
  }
  writeFileSync(outPath, JSON.stringify(doc, null, 2) + '\n');
  console.log(`Gravado: ${outPath} (seção "${label}")`);
}
