// Presets de exportação para engines: metadados enriquecidos de
// spritesheet (hitbox/pivô/origem) + geradores Godot, Unity, GameMaker
// e Defold. Puro (sem DOM), zero dependências — testável em Node.
//
// Reusa os conceitos de spritesheet.js (layout em grade com padding/
// spacing, nomes frame_000, duração por frame) sem alterá-lo: quando os
// frames vêm sem x/y, o layout é calculado por spritesheetLayout.
//
// Convenções dos metadados (buildSheetMetadata):
// - x/y/w/h do frame: retângulo na sheet, origem no canto superior
//   esquerdo, y para baixo (como spritesheet.js).
// - hitbox {x,y,w,h}: relativo ao canto superior esquerdo DO FRAME.
// - pivot {x,y}: fração 0..1 do frame (0,0 = topo-esquerda; 0.5,1 =
//   centro da base). origin {x,y}: o mesmo ponto em pixels do frame.
// - animations: [{name, fps, loop, frameIndices, frameNames}].
//
// Honestidade de formato:
// - Godot: .tres de SpriteFrames de verdade (Godot 4) + .tscn simples
//   com AnimatedSprite2D e CollisionShape2D a partir da hitbox.
// - Unity/GameMaker: JSON documentado para um importador/editor script
//   (nenhuma das duas importa esse JSON sozinha). Unity usa origem
//   inferior-esquerda: rect/pivot já saem convertidos, com o valor
//   original ao lado (sourceRect/pivotTopLeft).
// - Defold: texto ".atlas-like" (manifesto estruturado, NÃO é o .atlas
//   nativo, que empacota imagens soltas) + JSON equivalente. Serve de
//   entrada para um script de importação no Defold.
import { spritesheetLayout } from './spritesheet.js';

export const SHEET_METADATA_VERSION = 2;

// ---------- utilidades ----------

const clamp = (v, mn, mx) => Math.max(mn, Math.min(mx, v));
function num(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`engine-presets: ${label} inválido (${value}).`);
  return n;
}
function posInt(value, label) {
  const n = Math.round(num(value, label));
  if (n < 1) throw new Error(`engine-presets: ${label} inválido (${value}); esperado >= 1.`);
  return n;
}
const round3 = (n) => Math.round(n * 1000) / 1000;

/** Escapa string para literal "..." do Godot (tres/tscn). */
export function escapeGodotString(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
const godotStr = (v) => `"${escapeGodotString(v)}"`;
const godotFloat = (v) => {
  const n = round3(num(v, 'número'));
  return Number.isInteger(n) ? `${n}.0` : String(n);
};
// Serializa valor JS como Variant do Godot (dict/array/string/número/bool).
function godotValue(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : godotFloat(v);
  if (typeof v === 'string') return godotStr(v);
  if (Array.isArray(v)) return `[${v.map(godotValue).join(', ')}]`;
  const entries = Object.entries(v).map(([k, val]) => `${godotStr(k)}: ${godotValue(val)}`);
  return `{${entries.join(', ')}}`;
}

// ---------- metadados enriquecidos ----------

const ORIGIN_PRESETS = {
  'top-left': { x: 0, y: 0 },
  'top-center': { x: 0.5, y: 0 },
  center: { x: 0.5, y: 0.5 },
  'bottom-center': { x: 0.5, y: 1 },
  'bottom-left': { x: 0, y: 1 },
};

function normalizePivot(pivot, origin, w, h) {
  // origin pode vir como preset ('center'...) ou {x,y} em pixels.
  if (pivot === undefined && origin !== undefined) {
    if (typeof origin === 'string') {
      const preset = ORIGIN_PRESETS[origin];
      if (!preset) throw new Error(`engine-presets: origin desconhecida "${origin}".`);
      pivot = preset;
    } else if (origin && typeof origin === 'object') {
      pivot = { x: num(origin.x ?? 0, 'origin.x') / w, y: num(origin.y ?? 0, 'origin.y') / h };
    }
  }
  const p = pivot || { x: 0.5, y: 0.5 };
  return {
    x: round3(clamp(num(p.x ?? 0.5, 'pivot.x'), 0, 1)),
    y: round3(clamp(num(p.y ?? 0.5, 'pivot.y'), 0, 1)),
  };
}

function normalizeHitbox(hitbox, w, h) {
  if (!hitbox) return { x: 0, y: 0, w, h };
  const x = clamp(Math.round(num(hitbox.x ?? 0, 'hitbox.x')), 0, Math.max(0, w - 1));
  const y = clamp(Math.round(num(hitbox.y ?? 0, 'hitbox.y')), 0, Math.max(0, h - 1));
  const hw = clamp(Math.round(num(hitbox.w ?? hitbox.width ?? (w - x), 'hitbox.w')), 1, w - x);
  const hh = clamp(Math.round(num(hitbox.h ?? hitbox.height ?? (h - y), 'hitbox.h')), 1, h - y);
  return { x, y, w: hw, h: hh };
}

function normalizeAnimations(animations, frames, defaultFps) {
  const byName = new Map(frames.map((f) => [f.name, f.index]));
  let list = animations;
  if (list && !Array.isArray(list) && typeof list === 'object') {
    list = Object.entries(list).map(([name, spec]) => ({ name, ...(spec || {}) }));
  }
  if (!Array.isArray(list) || !list.length) {
    list = [{ name: 'default', frames: frames.map((f) => f.index) }];
  }
  const seen = new Set();
  return list.map((anim) => {
    const name = String(anim?.name ?? '').trim();
    if (!name) throw new Error('engine-presets: animação sem nome.');
    if (seen.has(name)) throw new Error(`engine-presets: animação duplicada "${name}".`);
    seen.add(name);
    const refs = anim.frames ?? anim.frameIndices ?? anim.frameNames;
    if (!Array.isArray(refs) || !refs.length) {
      throw new Error(`engine-presets: animação "${name}" sem frames.`);
    }
    const frameIndices = refs.map((ref) => {
      const idx = typeof ref === 'string' ? byName.get(ref) : Math.trunc(Number(ref));
      if (idx === undefined || idx < 0 || idx >= frames.length) {
        throw new Error(`engine-presets: animação "${name}" referencia frame inexistente "${ref}".`);
      }
      return idx;
    });
    const fps = num(anim.fps ?? defaultFps, `fps da animação "${name}"`);
    if (fps <= 0) throw new Error(`engine-presets: fps inválido na animação "${name}".`);
    return {
      name,
      fps: round3(fps),
      loop: anim.loop !== false,
      frameIndices,
      frameNames: frameIndices.map((i) => frames[i].name),
    };
  });
}

/**
 * Monta os metadados enriquecidos da sheet.
 * frames: [{name?, x?, y?, w|width, h|height, durationMs?, hitbox?,
 *           pivot?, origin?}] — sem x/y, usa spritesheetLayout (grade
 *           com columns/padding/spacing) e deriva sheetWidth/Height.
 * hitbox/pivot/origin no nível superior valem para todos os frames
 * (o do frame, se houver, vence). animations: array ou objeto
 * {nome: {frames:[índices ou nomes], fps, loop}}; sem animations,
 * cria "default" com todos os frames.
 */
export function buildSheetMetadata(opts = {}) {
  const rawFrames = opts.frames;
  if (!Array.isArray(rawFrames) || !rawFrames.length) {
    throw new Error('engine-presets: nenhum frame para exportar.');
  }
  const padding = Math.max(0, Math.round(num(opts.padding ?? 0, 'padding')));
  const spacing = Math.max(0, Math.round(num(opts.spacing ?? 0, 'spacing')));
  const fps = num(opts.fps ?? 8, 'fps');
  if (fps <= 0) throw new Error('engine-presets: fps inválido.');

  const sizes = rawFrames.map((f, i) => ({
    w: posInt(f?.w ?? f?.width ?? opts.frameWidth, `largura do frame ${i}`),
    h: posInt(f?.h ?? f?.height ?? opts.frameHeight, `altura do frame ${i}`),
  }));
  const needsLayout = rawFrames.some((f) => f?.x === undefined || f?.y === undefined);
  let layout = null;
  if (needsLayout) {
    const uniform = sizes.every((s) => s.w === sizes[0].w && s.h === sizes[0].h);
    if (!uniform) {
      throw new Error('engine-presets: frames de tamanhos diferentes precisam de x/y próprios.');
    }
    layout = spritesheetLayout(sizes[0].w, sizes[0].h, rawFrames.length, {
      columns: opts.columns, padding, spacing,
    });
  }

  const seenNames = new Set();
  const frames = rawFrames.map((f, i) => {
    const name = String(f?.name || `frame_${String(i).padStart(3, '0')}`);
    if (seenNames.has(name)) throw new Error(`engine-presets: nome de frame duplicado "${name}".`);
    seenNames.add(name);
    const { w, h } = sizes[i];
    const x = layout ? layout.frames[i].x : Math.round(num(f.x, `x do frame ${i}`));
    const y = layout ? layout.frames[i].y : Math.round(num(f.y, `y do frame ${i}`));
    if (x < 0 || y < 0) throw new Error(`engine-presets: frame "${name}" fora da sheet (x/y negativo).`);
    const pivot = normalizePivot(f?.pivot ?? opts.pivot, f?.origin ?? opts.origin, w, h);
    return {
      index: i,
      name,
      x, y, w, h,
      durationMs: Math.max(1, Math.round(num(f?.durationMs ?? (1000 / fps), `durationMs do frame ${i}`))),
      hitbox: normalizeHitbox(f?.hitbox ?? opts.hitbox, w, h),
      pivot,
      origin: { x: round3(pivot.x * w), y: round3(pivot.y * h) },
    };
  });

  const sheetWidth = opts.sheetWidth !== undefined
    ? posInt(opts.sheetWidth, 'sheetWidth')
    : (layout ? layout.width : Math.max(...frames.map((f) => f.x + f.w)) + padding);
  const sheetHeight = opts.sheetHeight !== undefined
    ? posInt(opts.sheetHeight, 'sheetHeight')
    : (layout ? layout.height : Math.max(...frames.map((f) => f.y + f.h)) + padding);
  for (const f of frames) {
    if (f.x + f.w > sheetWidth || f.y + f.h > sheetHeight) {
      throw new Error(`engine-presets: frame "${f.name}" passa da sheet ${sheetWidth}x${sheetHeight}.`);
    }
  }

  return {
    app: 'PixelForge Studio',
    kind: 'spritesheet',
    version: SHEET_METADATA_VERSION,
    name: String(opts.name || 'spritesheet'),
    image: String(opts.image || 'spritesheet.png'),
    sheetWidth,
    sheetHeight,
    frameWidth: sizes[0].w,
    frameHeight: sizes[0].h,
    columns: layout ? layout.columns : (opts.columns ?? null),
    rows: layout ? layout.rows : null,
    padding,
    spacing,
    fps: round3(fps),
    frames,
    animations: normalizeAnimations(opts.animations, frames, fps),
  };
}

// Aceita metadados prontos ou as opções de buildSheetMetadata.
function ensureMeta(input) {
  if (input && input.kind === 'spritesheet' && Array.isArray(input.frames)
      && input.frames[0] && input.frames[0].hitbox && input.frames[0].pivot) {
    return input;
  }
  return buildSheetMetadata(input || {});
}

// ---------- Godot ----------

/**
 * Gera um .tres de SpriteFrames (Godot 4) de verdade:
 *   [gd_resource type="SpriteFrames" load_steps=N format=3]
 *   [ext_resource type="Texture2D" path="res://<image>" id="1_tex"]
 *   [sub_resource type="AtlasTexture" id="AtlasTexture_i"] por frame,
 *     com atlas = ExtResource("1_tex") e region = Rect2(x, y, w, h)
 *   [resource] animations = [{frames:[{duration,texture}], loop,
 *     name: &"...", speed}] + metadata/pixelforge com hitbox/pivô/
 *     origem de cada frame (SpriteFrames não tem esses campos nativos).
 * opts.texturePath sobrescreve o caminho res:// da textura.
 */
export function generateGodotSpriteFrames(input, opts = {}) {
  const meta = ensureMeta(input);
  const texturePath = String(opts.texturePath || `res://${meta.image}`);
  const loadSteps = 1 + meta.frames.length + 1; // ext + sub_resources + resource
  const lines = [
    `; Gerado pelo PixelForge Studio — SpriteFrames (Godot 4) de ${godotStr(meta.name)}`,
    `; Textura esperada em ${texturePath} (${meta.sheetWidth}x${meta.sheetHeight}).`,
    `[gd_resource type="SpriteFrames" load_steps=${loadSteps} format=3]`,
    '',
    `[ext_resource type="Texture2D" path=${godotStr(texturePath)} id="1_tex"]`,
  ];
  for (const f of meta.frames) {
    lines.push(
      '',
      `; frame ${f.index}: ${JSON.stringify(f.name)}`,
      `[sub_resource type="AtlasTexture" id="AtlasTexture_${f.index}"]`,
      'atlas = ExtResource("1_tex")',
      `region = Rect2(${f.x}, ${f.y}, ${f.w}, ${f.h})`,
    );
  }
  const animations = meta.animations.map((anim) => {
    const frameEntries = anim.frameIndices.map((idx) => {
      const duration = round3((meta.frames[idx].durationMs / 1000) * anim.fps);
      return `{\n"duration": ${godotFloat(duration)},\n"texture": SubResource("AtlasTexture_${idx}")\n}`;
    });
    return `{\n"frames": [${frameEntries.join(', ')}],\n"loop": ${anim.loop},\n`
      + `"name": &${godotStr(anim.name)},\n"speed": ${godotFloat(anim.fps)}\n}`;
  });
  const pixelforgeMeta = {
    image: meta.image,
    sheetWidth: meta.sheetWidth,
    sheetHeight: meta.sheetHeight,
    frames: meta.frames.map((f) => ({
      name: f.name, hitbox: f.hitbox, pivot: f.pivot, origin: f.origin,
    })),
  };
  lines.push(
    '',
    '[resource]',
    `animations = [${animations.join(', ')}]`,
    `metadata/pixelforge = ${godotValue(pixelforgeMeta)}`,
    '',
  );
  return lines.join('\n');
}

/**
 * Gera um .tscn simples (Godot 4): nó AnimatedSprite2D usando o .tres
 * de generateGodotSpriteFrames (opts.spriteFramesPath, padrão
 * res://<nome>.tres) + CollisionShape2D com RectangleShape2D do tamanho
 * da hitbox do 1º frame, deslocada para casar com pivô/origem.
 */
export function generateGodotScene(input, opts = {}) {
  const meta = ensureMeta(input);
  const tresPath = String(opts.spriteFramesPath || `res://${meta.name}.tres`);
  const first = meta.frames[0];
  const anim = meta.animations[0];
  // Centro da hitbox relativo ao ponto de origem (pivô) do sprite.
  const cx = round3(first.hitbox.x + first.hitbox.w / 2 - first.origin.x);
  const cy = round3(first.hitbox.y + first.hitbox.h / 2 - first.origin.y);
  const offsetX = round3(first.w / 2 - first.origin.x);
  const offsetY = round3(first.h / 2 - first.origin.y);
  return [
    `; Gerado pelo PixelForge Studio — cena simples (Godot 4) de ${godotStr(meta.name)}`,
    '[gd_scene load_steps=3 format=3]',
    '',
    `[ext_resource type="SpriteFrames" path=${godotStr(tresPath)} id="1_frames"]`,
    '',
    '[sub_resource type="RectangleShape2D" id="RectangleShape2D_hitbox"]',
    `size = Vector2(${first.hitbox.w}, ${first.hitbox.h})`,
    '',
    `[node name=${godotStr(meta.name)} type="Node2D"]`,
    '',
    '[node name="AnimatedSprite2D" type="AnimatedSprite2D" parent="."]',
    `position = Vector2(${godotFloat(offsetX)}, ${godotFloat(offsetY)})`,
    'sprite_frames = ExtResource("1_frames")',
    `animation = &${godotStr(anim.name)}`,
    `autoplay = &${godotStr(anim.name)}`,
    '',
    '[node name="CollisionShape2D" type="CollisionShape2D" parent="."]',
    `position = Vector2(${godotFloat(cx)}, ${godotFloat(cy)})`,
    'shape = SubResource("RectangleShape2D_hitbox")',
    '',
  ].join('\n');
}

// ---------- Unity ----------

/**
 * JSON para importador Unity (Editor script lê e cria os Sprites).
 * rect/pivot já convertidos para a origem inferior-esquerda do Unity;
 * sourceRect/pivotTopLeft guardam o valor original (topo-esquerda).
 */
export function generateUnityJSON(input) {
  const meta = ensureMeta(input);
  const out = {
    format: 'pixelforge-unity-spritesheet',
    version: 1,
    note: 'JSON para um Editor script de importação; o Unity não importa este arquivo sozinho. rect/pivot usam origem inferior-esquerda (convenção do Unity).',
    name: meta.name,
    texture: meta.image,
    sheet: { width: meta.sheetWidth, height: meta.sheetHeight },
    sprites: meta.frames.map((f) => ({
      name: f.name,
      rect: { x: f.x, y: meta.sheetHeight - f.y - f.h, width: f.w, height: f.h },
      sourceRect: { x: f.x, y: f.y, width: f.w, height: f.h },
      pivot: { x: f.pivot.x, y: round3(1 - f.pivot.y) },
      pivotTopLeft: f.pivot,
      hitbox: f.hitbox,
      hitboxUnity: {
        x: f.hitbox.x, y: f.h - f.hitbox.y - f.hitbox.h,
        width: f.hitbox.w, height: f.hitbox.h,
      },
      durationMs: f.durationMs,
    })),
    animations: meta.animations.map((a) => ({
      name: a.name, fps: a.fps, loop: a.loop,
      frames: a.frameNames, frameIndices: a.frameIndices,
    })),
  };
  return JSON.stringify(out, null, 2);
}

// ---------- GameMaker ----------

/**
 * JSON para importação no GameMaker (script/ferramenta lê e cria o
 * sprite). origin em pixels do frame; bbox no formato do GameMaker
 * (left/top/right/bottom, right/bottom inclusivos).
 */
export function generateGameMakerJSON(input) {
  const meta = ensureMeta(input);
  const first = meta.frames[0];
  const bboxOf = (f) => ({
    left: f.hitbox.x,
    top: f.hitbox.y,
    right: f.hitbox.x + f.hitbox.w - 1,
    bottom: f.hitbox.y + f.hitbox.h - 1,
  });
  const out = {
    format: 'pixelforge-gamemaker-sprite',
    version: 1,
    note: 'JSON para ferramenta/script de importação; o GameMaker não importa este arquivo sozinho.',
    texture: meta.image,
    sheet: { width: meta.sheetWidth, height: meta.sheetHeight },
    sprites: [{
      name: meta.name,
      width: first.w,
      height: first.h,
      origin: first.origin,
      pivot: first.pivot,
      bbox: bboxOf(first),
      frames: meta.frames.map((f) => ({
        name: f.name,
        rect: { x: f.x, y: f.y, width: f.w, height: f.h },
        origin: f.origin,
        pivot: f.pivot,
        bbox: bboxOf(f),
        hitbox: f.hitbox,
        durationMs: f.durationMs,
      })),
    }],
    animations: meta.animations.map((a) => ({
      name: a.name, fps: a.fps, loop: a.loop,
      frames: a.frameNames, frameIndices: a.frameIndices,
    })),
  };
  return JSON.stringify(out, null, 2);
}

// ---------- Defold ----------

function defoldObject(input) {
  const meta = ensureMeta(input);
  return {
    format: 'pixelforge-defold-atlas',
    version: 1,
    name: meta.name,
    image: meta.image,
    sheet: { width: meta.sheetWidth, height: meta.sheetHeight },
    frames: meta.frames.map((f) => ({
      name: f.name,
      rect: { x: f.x, y: f.y, width: f.w, height: f.h },
      pivot: f.pivot,
      origin: f.origin,
      hitbox: f.hitbox,
      durationMs: f.durationMs,
    })),
    animations: meta.animations.map((a) => ({
      id: a.name,
      fps: a.fps,
      playback: a.loop ? 'PLAYBACK_LOOP_FORWARD' : 'PLAYBACK_ONCE_FORWARD',
      frames: a.frameNames,
      frameIndices: a.frameIndices,
    })),
  };
}

/** JSON equivalente ao manifesto Defold abaixo. */
export function generateDefoldJSON(input) {
  return JSON.stringify(defoldObject(input), null, 2);
}

/**
 * Manifesto texto ".atlas-like" para o Defold: blocos estruturados
 * (image/frame/animation) com regiões, pivô, hitbox e animações
 * (playback nos nomes reais do Defold). NÃO é o .atlas nativo — ele
 * empacota imagens soltas e não guarda região de sheet — então este
 * arquivo é entrada para um script de importação, documentado no topo.
 */
export function generateDefoldAtlas(input) {
  const data = defoldObject(input);
  const lines = [
    '# PixelForge Studio — manifesto de atlas para Defold (formato .atlas-like).',
    '# Não é o .atlas nativo do Defold: é um manifesto estruturado para um',
    '# script de importação gerar o atlas/tilesource a partir da sheet.',
    `name: ${JSON.stringify(data.name)}`,
    `image: ${JSON.stringify(data.image)}`,
    `sheet_width: ${data.sheet.width}`,
    `sheet_height: ${data.sheet.height}`,
  ];
  for (const f of data.frames) {
    lines.push(
      'frame {',
      `  name: ${JSON.stringify(f.name)}`,
      `  x: ${f.rect.x}`,
      `  y: ${f.rect.y}`,
      `  width: ${f.rect.width}`,
      `  height: ${f.rect.height}`,
      `  pivot_x: ${f.pivot.x}`,
      `  pivot_y: ${f.pivot.y}`,
      `  hitbox_x: ${f.hitbox.x}`,
      `  hitbox_y: ${f.hitbox.y}`,
      `  hitbox_width: ${f.hitbox.width ?? f.hitbox.w}`,
      `  hitbox_height: ${f.hitbox.height ?? f.hitbox.h}`,
      `  duration_ms: ${f.durationMs}`,
      '}',
    );
  }
  for (const a of data.animations) {
    lines.push(
      'animation {',
      `  id: ${JSON.stringify(a.id)}`,
      `  fps: ${a.fps}`,
      `  playback: ${a.playback}`,
      ...a.frames.map((name) => `  frame: ${JSON.stringify(name)}`),
      '}',
    );
  }
  return `${lines.join('\n')}\n`;
}
