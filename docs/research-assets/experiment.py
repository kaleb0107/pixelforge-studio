#!/usr/bin/env python3
"""
Experimento pratico PixelForge Studio (Fase 1 - pesquisa)
Foto -> pixel art com quantizacao median cut + dithering.

- Gera imagem sintetica localmente (gradiente + formas + detalhes), sem download.
- Reduz para 64x64 com media de area (BOX).
- Extrai paleta de 16 cores via median cut (PIL Image.quantize MEDIANCUT).
- Aplica 4 variantes: sem dithering, Floyd-Steinberg, Bayer 4x4, Atkinson.
- Gera comparison.png (original + 4 variantes, ampliado nearest) e metrics.json.

Dependencias: apenas PIL + numpy ja instalados. Nada e baixado/instalado.
Uso: python3 experiment.py
"""
import json
import math
import os
import time

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
SRC_SIZE = 512          # imagem sintetica original
PIXEL_SIZE = 64         # resolucao pixel art alvo
N_COLORS = 16           # tamanho da paleta (median cut)
PANEL = 384             # tamanho de cada painel no comparison.png (64*6)
LABEL_H = 28


def make_synthetic(size=SRC_SIZE):
    """Cena sintetica deterministica: ceu em gradiente, sol, montanhas,
    casa, arvore, rio e detalhes finos (estrelas, janelas, textura)."""
    y, x = np.mgrid[0:size, 0:size].astype(np.float64)
    t = y / size
    # gradiente vertical por-do-sol: roxo -> rosa -> laranja -> amarelo
    stops = np.array([
        [0.00, 38, 24, 84],
        [0.35, 122, 52, 130],
        [0.60, 214, 92, 108],
        [0.80, 244, 158, 76],
        [1.00, 252, 214, 120],
    ], dtype=np.float64)
    img = np.zeros((size, size, 3), dtype=np.float64)
    for c in range(3):
        img[:, :, c] = np.interp(t, stops[:, 0], stops[:, c + 1])
    # brilho radial ao redor do sol (canto superior direito)
    cx, cy = size * 0.72, size * 0.30
    d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2) / size
    img += (np.clip(1.0 - d * 1.8, 0, 1) ** 2)[..., None] * np.array([70, 45, 10])
    out = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")
    dr = ImageDraw.Draw(out, "RGBA")
    s = size / 512.0
    # estrelas (detalhe fino, some na reducao - proposital)
    rng = np.random.default_rng(42)
    for _ in range(140):
        sx, sy = rng.uniform(0, size), rng.uniform(0, size * 0.42)
        r = rng.uniform(0.8, 2.2) * s
        dr.ellipse([sx - r, sy - r, sx + r, sy + r], fill=(255, 255, 240, 220))
    # sol com anel
    r = 52 * s
    dr.ellipse([cx - r * 1.35, cy - r * 1.35, cx + r * 1.35, cy + r * 1.35],
               fill=(255, 190, 90, 70))
    dr.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 224, 130, 255))
    # montanhas (2 camadas)
    dr.polygon([(0, 360 * s), (110 * s, 230 * s), (210 * s, 330 * s),
                (320 * s, 210 * s), (430 * s, 340 * s), (512 * s, 260 * s),
                (512 * s, 512 * s), (0, 512 * s)], fill=(74, 52, 110, 255))
    dr.polygon([(0, 420 * s), (140 * s, 320 * s), (260 * s, 410 * s),
                (380 * s, 310 * s), (512 * s, 400 * s), (512 * s, 512 * s),
                (0, 512 * s)], fill=(44, 66, 84, 255))
    # neve nos picos (detalhe)
    for px, py in [(110, 230), (320, 210), (380, 310)]:
        dr.polygon([(px * s - 16 * s, py * s + 22 * s), (px * s, py * s),
                    (px * s + 16 * s, py * s + 22 * s)], fill=(240, 244, 255, 255))
    # chao / rio
    dr.rectangle([0, 448 * s, size, size], fill=(36, 92, 74, 255))
    dr.polygon([(210 * s, 512 * s), (268 * s, 448 * s), (300 * s, 448 * s),
                (330 * s, 512 * s)], fill=(88, 170, 205, 255))
    # casa
    dr.rectangle([92 * s, 392 * s, 188 * s, 456 * s], fill=(196, 128, 84, 255))
    dr.polygon([(80 * s, 394 * s), (140 * s, 348 * s), (200 * s, 394 * s)],
               fill=(128, 52, 52, 255))
    dr.rectangle([128 * s, 416 * s, 152 * s, 456 * s], fill=(84, 48, 36, 255))
    dr.rectangle([102 * s, 406 * s, 120 * s, 424 * s], fill=(255, 226, 140, 255))
    dr.rectangle([160 * s, 406 * s, 178 * s, 424 * s], fill=(255, 226, 140, 255))
    # arvore
    dr.rectangle([392 * s, 408 * s, 404 * s, 456 * s], fill=(96, 62, 40, 255))
    for ox, oy, rr in [(398, 372, 44), (366, 394, 30), (430, 394, 30)]:
        dr.ellipse([(ox - rr) * s, (oy - rr) * s, (ox + rr) * s, (oy + rr) * s],
                   fill=(52, 128, 72, 255))
    for _ in range(26):  # frutos (detalhe fino)
        fx, fy = rng.normal(398, 26), rng.normal(382, 24)
        dr.ellipse([(fx - 3) * s, (fy - 3) * s, (fx + 3) * s, (fy + 3) * s],
                   fill=(220, 64, 64, 255))
    # personagem simples (cabeca/pele, camiseta, calca) - testa tons medios
    dr.ellipse([238 * s, 396 * s, 262 * s, 420 * s], fill=(232, 184, 148, 255))
    dr.rectangle([236 * s, 420 * s, 264 * s, 446 * s], fill=(52, 96, 196, 255))
    dr.rectangle([238 * s, 446 * s, 249 * s, 470 * s], fill=(40, 40, 56, 255))
    dr.rectangle([251 * s, 446 * s, 262 * s, 470 * s], fill=(40, 40, 56, 255))
    return out


def median_cut_palette(reduced, n_colors):
    """Paleta via median cut do PIL sobre a imagem ja reduzida."""
    q = reduced.quantize(colors=n_colors, method=Image.MEDIANCUT)
    pal = q.getpalette()[: n_colors * 3]
    palette = np.array(pal, dtype=np.float64).reshape(-1, 3)
    return palette


def nearest_palette_color(pixel, palette):
    diff = palette - pixel
    return palette[int(np.argmin((diff * diff).sum(axis=1)))]


def apply_none(arr, palette):
    flat = arr.reshape(-1, 3)
    # distancia de todos os pixels p/ todas as cores (64*64 x 16, trivial)
    d = ((flat[:, None, :] - palette[None, :, :]) ** 2).sum(axis=2)
    return palette[np.argmin(d, axis=1)].reshape(arr.shape)


def apply_error_diffusion(arr, palette, kernel, divisor):
    """Floyd-Steinberg / Atkinson generico. kernel: [(dx, dy, peso), ...]"""
    work = arr.astype(np.float64).copy()
    h, w, _ = work.shape
    out = np.zeros_like(work)
    for yy in range(h):
        for xx in range(w):
            old = np.clip(work[yy, xx], 0, 255)
            new = nearest_palette_color(old, palette)
            out[yy, xx] = new
            err = (old - new) / divisor
            for dx, dy, peso in kernel:
                nx, ny = xx + dx, yy + dy
                if 0 <= nx < w and 0 <= ny < h:
                    work[ny, nx] += err * peso
    return out


FS_KERNEL = [(1, 0, 7), (-1, 1, 3), (0, 1, 5), (1, 1, 1)]            # /16
ATKINSON_KERNEL = [(1, 0, 1), (2, 0, 1), (-1, 1, 1), (0, 1, 1),
                   (1, 1, 1), (0, 2, 1)]                              # /8 (difunde 6/8)

BAYER4 = np.array([[0, 8, 2, 10],
                   [12, 4, 14, 6],
                   [3, 11, 1, 9],
                   [15, 7, 13, 5]], dtype=np.float64)


def apply_bayer(arr, palette, amplitude=48.0):
    """Ordered dithering Bayer 4x4: perturba o pixel antes do nearest.
    amplitude = faixa total da perturbacao em niveis de cor (0-255)."""
    h, w, _ = arr.shape
    threshold = (BAYER4 + 0.5) / 16.0 - 0.5            # -0.5..+0.5
    tiled = np.tile(threshold, (h // 4 + 1, w // 4 + 1))[:h, :w]
    perturbed = np.clip(arr + tiled[..., None] * amplitude, 0, 255)
    return apply_none(perturbed, palette)


def metrics(variant, reference):
    diff = variant.astype(np.float64) - reference.astype(np.float64)
    mse = float((diff ** 2).mean())
    mae = float(np.abs(diff).mean())
    psnr = float(10 * math.log10(255.0 ** 2 / mse)) if mse > 0 else float("inf")
    colors = len(np.unique(variant.reshape(-1, 3).astype(np.uint8), axis=0))
    return {"mse": round(mse, 2), "mae": round(mae, 2),
            "psnr_db": round(psnr, 2), "colors_used": int(colors)}


def main():
    t0 = time.perf_counter()
    original = make_synthetic()
    original.save(os.path.join(HERE, "synthetic-original.png"))

    reduced = original.resize((PIXEL_SIZE, PIXEL_SIZE), Image.BOX)
    ref = np.asarray(reduced).astype(np.float64)
    palette = median_cut_palette(reduced, N_COLORS)

    variants = {
        "none": apply_none(ref, palette),
        "floyd_steinberg": apply_error_diffusion(ref, palette, FS_KERNEL, 16),
        "bayer_4x4": apply_bayer(ref, palette),
        "atkinson": apply_error_diffusion(ref, palette, ATKINSON_KERNEL, 8),
    }

    labels = [("original 512x512", None),
              ("sem dithering", "none"),
              ("Floyd-Steinberg", "floyd_steinberg"),
              ("Bayer 4x4", "bayer_4x4"),
              ("Atkinson", "atkinson")]
    sheet = Image.new("RGB", (PANEL * len(labels), PANEL + LABEL_H), (24, 24, 28))
    dr = ImageDraw.Draw(sheet)
    for i, (label, key) in enumerate(labels):
        if key is None:
            panel = original.resize((PANEL, PANEL), Image.LANCZOS)
        else:
            small = Image.fromarray(
                np.clip(variants[key], 0, 255).astype(np.uint8), "RGB")
            panel = small.resize((PANEL, PANEL), Image.NEAREST)  # pixel crocante
        sheet.paste(panel, (i * PANEL, 0))
        dr.text((i * PANEL + 10, PANEL + 8), f"{label}  ({PIXEL_SIZE}x{PIXEL_SIZE}, {N_COLORS} cores)"
                if key else label, fill=(240, 240, 240))
    sheet.save(os.path.join(HERE, "comparison.png"))

    result = {
        "experiment": "foto->pixel: median cut + dithering (imagem sintetica local)",
        "source_size": [SRC_SIZE, SRC_SIZE],
        "pixel_size": [PIXEL_SIZE, PIXEL_SIZE],
        "downscale_filter": "BOX (media de area)",
        "palette_method": "median cut (PIL Image.quantize MEDIANCUT) sobre a imagem reduzida",
        "palette_size": N_COLORS,
        "palette_rgb": [[int(v) for v in c] for c in palette],
        "reference_for_metrics": "imagem reduzida 64x64 sem quantizacao",
        "variants": {k: metrics(v, ref) for k, v in variants.items()},
        "notes": [
            "MSE/PSNR medem fidelidade numerica ao reduzido, NAO qualidade percebida: "
            "dithering tende a piorar o MSE pixel a pixel e melhorar o tom medio percebido.",
            "Bayer usa amplitude de perturbacao de 48 niveis (parametro arbitrario do experimento).",
            "Atkinson difunde so 6/8 do erro (descarta 2/8), por isso preserva contraste.",
        ],
        "runtime_s": round(time.perf_counter() - t0, 3),
    }
    with open(os.path.join(HERE, "metrics.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
    print(json.dumps(result["variants"], indent=2))
    print("runtime_s:", result["runtime_s"])


if __name__ == "__main__":
    main()
