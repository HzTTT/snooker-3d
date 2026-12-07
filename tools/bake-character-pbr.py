#!/usr/bin/env python3
"""Synthesizes UV-aligned glTF 2.0 PBR texture maps for MakeHuman VRM 1.0 digital humans."""

import io
import json
import os
import sys
import numpy as np
from PIL import Image, ImageFilter
from scipy.ndimage import gaussian_filter, sobel


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / max(edge1 - edge0, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def value_noise_2d(h, w, grid_h, grid_w, seed):
    rng = np.random.default_rng(seed)
    grid = rng.random((grid_h, grid_w), dtype=np.float32)
    img = Image.fromarray((grid * 255.0).astype(np.uint8), mode="L")
    up = img.resize((w, h), resample=Image.Resampling.BICUBIC)
    return np.asarray(up, dtype=np.float32) / 255.0


def tileable_fbm(size, base_freq, octaves, seed):
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    for oct_i in range(octaves):
        freq = base_freq * (1 << oct_i)
        rng = np.random.default_rng(seed + oct_i * 97)
        g = rng.random((freq, freq), dtype=np.float32)
        g_pad = np.pad(g, ((0, 1), (0, 1)), mode="wrap")
        ys = np.linspace(0, freq, size, endpoint=False, dtype=np.float32)
        xs = np.linspace(0, freq, size, endpoint=False, dtype=np.float32)
        y0 = np.floor(ys).astype(np.int32)
        x0 = np.floor(xs).astype(np.int32)
        fy = ys - y0
        fx = xs - x0
        fy = fy * fy * (3.0 - 2.0 * fy)
        fx = fx * fx * (3.0 - 2.0 * fx)
        v00 = g_pad[y0[:, None], x0[None, :]]
        v10 = g_pad[y0[:, None], x0[None, :] + 1]
        v01 = g_pad[y0[:, None] + 1, x0[None, :]]
        v11 = g_pad[y0[:, None] + 1, x0[None, :] + 1]
        val = (v00 * (1.0 - fx[None, :]) + v10 * fx[None, :]) * (1.0 - fy[:, None]) + (
            v01 * (1.0 - fx[None, :]) + v11 * fx[None, :]
        ) * fy[:, None]
        acc += val * amp
        norm += amp
        amp *= 0.5
    return acc / max(norm, 1e-6)


def height_to_normal(height, strength=1.0):
    gx = sobel(height, axis=1, mode="wrap") * strength
    gy = sobel(height, axis=0, mode="wrap") * strength
    nx = -gx
    ny = gy
    nz = np.ones_like(height, dtype=np.float32)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len
    rgb = np.stack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5], axis=-1)
    return np.clip(rgb * 255.0, 0, 255).astype(np.uint8)


def save_jpeg(arr_u8, path, quality=88):
    Image.fromarray(arr_u8, mode="RGB").save(path, format="JPEG", quality=quality, optimize=True)


def save_png(arr_u8, path):
    mode = "RGBA" if arr_u8.ndim == 3 and arr_u8.shape[2] == 4 else "RGB"
    Image.fromarray(arr_u8, mode=mode).save(path, format="PNG", optimize=True)


def radial_blob(u, v, cu, cv, ru, rv):
    du = (u - cu) / max(ru, 1e-5)
    dv = (v - cv) / max(rv, 1e-5)
    return np.exp(-0.5 * (du * du + dv * dv)).astype(np.float32)


def bake_skin_maps(src_skin_path, mask_lips_path, out_dir, prefix, size=1024, female=False):
    img = Image.open(src_skin_path).convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
    albedo = np.asarray(img, dtype=np.float32) / 255.0

    # Clean bottom-right MakeHuman watermark strip (u > 0.94, v > 0.72) with neighboring skin median
    wm_x0 = int(size * 0.945)
    wm_y0 = int(size * 0.72)
    sample_patch = albedo[wm_y0 : int(size * 0.95), int(size * 0.88) : wm_x0]
    fill_col = np.median(sample_patch.reshape(-1, 3), axis=0)
    albedo[wm_y0:, wm_x0:] = fill_col[None, None, :]

    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    u = xs / size
    v = ys / size

    lips_mask = np.zeros((size, size), dtype=np.float32)
    if mask_lips_path and os.path.exists(mask_lips_path):
        lm = Image.open(mask_lips_path).convert("L").resize((size, size), Image.Resampling.BILINEAR)
        lips_mask = np.asarray(lm, dtype=np.float32) / 255.0

    # MakeHuman face island is rotated 90 deg CCW on the right side (u in 0.64..0.99, v in 0.18..0.84)
    # Face center: nose around (u=0.875, v=0.50), eyes at (0.835, 0.455) and (0.835, 0.545),
    # cheeks at (0.885, 0.425) and (0.885, 0.575), forehead around (0.785, 0.50),
    # ears around (0.845, 0.345) and (0.845, 0.655), lips around (0.912, 0.50),
    # hands at bottom (u in 0.36..0.74, v in 0.80..0.99).
    cheek_l = radial_blob(u, v, 0.885, 0.425, 0.038, 0.042)
    cheek_r = radial_blob(u, v, 0.885, 0.575, 0.038, 0.042)
    nose_tip = radial_blob(u, v, 0.876, 0.500, 0.022, 0.022)
    ear_l = radial_blob(u, v, 0.845, 0.345, 0.028, 0.030)
    ear_r = radial_blob(u, v, 0.845, 0.655, 0.028, 0.030)
    forehead = radial_blob(u, v, 0.785, 0.500, 0.045, 0.075)
    t_zone = np.clip(forehead * 0.85 + nose_tip * 1.1 + radial_blob(u, v, 0.945, 0.500, 0.028, 0.032) * 0.7, 0.0, 1.0)
    eye_l = radial_blob(u, v, 0.838, 0.458, 0.014, 0.018)
    eye_r = radial_blob(u, v, 0.838, 0.542, 0.014, 0.018)
    hands_region = smoothstep(0.78, 0.84, v) * smoothstep(0.34, 0.38, u) * (1.0 - smoothstep(0.73, 0.77, u))

    # Blood-zone physiological albedo grading
    blush = np.clip(cheek_l + cheek_r + nose_tip * 0.65 + (ear_l + ear_r) * 0.55 + hands_region * 0.25, 0.0, 1.0)
    blush_strength = 0.085 if female else 0.06
    albedo[..., 0] = np.clip(albedo[..., 0] + blush * blush_strength, 0.0, 1.0)
    albedo[..., 1] = np.clip(albedo[..., 1] - blush * (blush_strength * 0.32), 0.0, 1.0)
    albedo[..., 2] = np.clip(albedo[..., 2] - blush * (blush_strength * 0.26), 0.0, 1.0)

    # Subtle golden-warm forehead balance & natural lip rose
    albedo[..., 0] = np.clip(albedo[..., 0] + forehead * 0.015, 0.0, 1.0)
    albedo[..., 1] = np.clip(albedo[..., 1] + forehead * 0.010, 0.0, 1.0)
    lip_boost = 0.12 if female else 0.065
    albedo[..., 0] = np.clip(albedo[..., 0] + lips_mask * lip_boost, 0.0, 1.0)
    albedo[..., 1] = np.clip(albedo[..., 1] - lips_mask * (lip_boost * 0.45), 0.0, 1.0)
    albedo[..., 2] = np.clip(albedo[..., 2] - lips_mask * (lip_boost * 0.35), 0.0, 1.0)

    # Subtle skin tonal variation so large cheek/forehead areas never look airbrushed
    mottle = tileable_fbm(size, 16, 4, seed=41 if female else 17) - 0.5
    albedo[..., 0] = np.clip(albedo[..., 0] + mottle * 0.028, 0.0, 1.0)
    albedo[..., 1] = np.clip(albedo[..., 1] + mottle * 0.022, 0.0, 1.0)
    albedo[..., 2] = np.clip(albedo[..., 2] + mottle * 0.018, 0.0, 1.0)

    # Micro-pore & fine skin relief normal map (derived from photo high-pass + cellular pores)
    luma = 0.299 * albedo[..., 0] + 0.587 * albedo[..., 1] + 0.114 * albedo[..., 2]
    photo_hp = luma - gaussian_filter(luma, sigma=2.2)
    pores_fine = tileable_fbm(size, 96, 3, seed=103 if female else 71)
    pores_mid = tileable_fbm(size, 48, 3, seed=211 if female else 157)
    # Inverted sharp dimples for pores, concentrated subtly on nose/cheeks/forehead
    pore_dimples = -np.power(np.clip(pores_fine, 0.0, 1.0), 3.2) * (0.45 + 0.55 * t_zone)
    micro_grain = (pores_mid - 0.5) * 0.35
    lip_lines = np.sin(v * size * 0.62) * 0.22 * lips_mask
    height = photo_hp * 2.2 + pore_dimples * 0.42 + micro_grain * 0.28 + lip_lines * 0.25
    height = gaussian_filter(height, sigma=0.55)
    normal_u8 = height_to_normal(height, strength=0.62 if female else 0.78)

    # Zoned roughness map (glTF metallicRoughness: R=0, G=roughness, B=metallic)
    base_rough = 0.54 if female else 0.58
    rough = np.full((size, size), base_rough, dtype=np.float32)
    rough -= t_zone * 0.15  # oilier T-zone (0.39..0.43)
    rough -= lips_mask * 0.22  # slightly glossier lips (0.32..0.36)
    rough += (eye_l + eye_r) * 0.04  # matte eyelid skin
    rough += hands_region * 0.06  # slightly drier hand skin
    rough += np.clip(-pore_dimples, 0.0, 1.0) * 0.10  # pores rougher than ridges
    rough += mottle * 0.05
    rough = np.clip(rough, 0.28, 0.78)
    mr_u8 = np.zeros((size, size, 3), dtype=np.uint8)
    mr_u8[..., 1] = (rough * 255.0).astype(np.uint8)
    mr_u8[..., 2] = 0

    # Crevice AO map (subtle anatomical occlusion, keeping eye sockets bright to avoid dead black)
    nostril_l = radial_blob(u, v, 0.885, 0.489, 0.006, 0.006)
    nostril_r = radial_blob(u, v, 0.885, 0.511, 0.006, 0.006)
    ear_fold_l = radial_blob(u, v, 0.842, 0.372, 0.016, 0.018)
    ear_fold_r = radial_blob(u, v, 0.842, 0.648, 0.016, 0.018)
    lip_seam = radial_blob(u, v, 0.913, 0.500, 0.005, 0.022)
    neck_shadow = smoothstep(0.955, 0.995, u) * 0.14
    ao = np.ones((size, size), dtype=np.float32)
    ao -= (nostril_l + nostril_r) * 0.32
    ao -= (ear_fold_l + ear_fold_r) * 0.22
    ao -= lip_seam * 0.16
    ao -= (eye_l + eye_r) * 0.06  # very gentle eyelid line, never black
    ao -= neck_shadow
    ao -= np.clip(-photo_hp, 0.0, 0.15) * 0.75
    ao = np.clip(ao, 0.58, 1.0)
    ao_u8 = np.repeat((ao * 255.0).astype(np.uint8)[..., None], 3, axis=-1)

    albedo_path = os.path.join(out_dir, f"{prefix}_albedo.jpg")
    normal_path = os.path.join(out_dir, f"{prefix}_normal.jpg")
    mr_path = os.path.join(out_dir, f"{prefix}_mr.jpg")
    ao_path = os.path.join(out_dir, f"{prefix}_ao.jpg")
    save_jpeg(np.clip(albedo * 255.0, 0, 255).astype(np.uint8), albedo_path, quality=90)
    save_jpeg(normal_u8, normal_path, quality=92)
    save_jpeg(mr_u8, mr_path, quality=86)
    save_jpeg(ao_u8, ao_path, quality=86)
    return {"albedo": albedo_path, "normal": normal_path, "mr": mr_path, "ao": ao_path}


def bake_wool_twill(out_dir, prefix, base_rgb, size=512, seed=31):
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    # 2/2 diagonal worsted wool twill weave
    diag = (xs + ys) * (2.0 * np.pi / 6.0)
    warp = np.sin(xs * (2.0 * np.pi / 3.0))
    weft = np.sin(ys * (2.0 * np.pi / 3.0))
    twill = 0.55 * np.sin(diag) + 0.25 * warp + 0.20 * weft
    slub = tileable_fbm(size, 16, 4, seed=seed) - 0.5
    heather = tileable_fbm(size, 48, 3, seed=seed + 13) - 0.5

    h = twill * 0.34 + slub * 0.45 + heather * 0.22
    normal_u8 = height_to_normal(h, strength=1.15)

    albedo = np.zeros((size, size, 3), dtype=np.float32)
    mod = 1.0 + twill * 0.055 + slub * 0.08 + heather * 0.045
    for c in range(3):
        albedo[..., c] = np.clip(base_rgb[c] * mod, 0.0, 1.0)

    rough = np.clip(0.84 - twill * 0.045 + slub * 0.06, 0.72, 0.94)
    mr_u8 = np.zeros((size, size, 3), dtype=np.uint8)
    mr_u8[..., 1] = (rough * 255.0).astype(np.uint8)

    ao = np.clip(0.92 + twill * 0.06 + slub * 0.04, 0.78, 1.0)
    ao_u8 = np.repeat((ao * 255.0).astype(np.uint8)[..., None], 3, axis=-1)

    paths = {
        "albedo": os.path.join(out_dir, f"{prefix}_albedo.jpg"),
        "normal": os.path.join(out_dir, f"{prefix}_normal.jpg"),
        "mr": os.path.join(out_dir, f"{prefix}_mr.jpg"),
        "ao": os.path.join(out_dir, f"{prefix}_ao.jpg"),
    }
    save_jpeg(np.clip(albedo * 255.0, 0, 255).astype(np.uint8), paths["albedo"], quality=88)
    save_jpeg(normal_u8, paths["normal"], quality=90)
    save_jpeg(mr_u8, paths["mr"], quality=84)
    save_jpeg(ao_u8, paths["ao"], quality=84)
    return paths


def bake_cotton_poplin(out_dir, prefix, base_rgb, size=512, seed=53):
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    warp = np.sin(xs * (2.0 * np.pi / 4.0))
    weft = np.sin(ys * (2.0 * np.pi / 4.0))
    weave = warp * weft
    crease = tileable_fbm(size, 8, 4, seed=seed) - 0.5
    h = weave * 0.24 + crease * 0.42
    normal_u8 = height_to_normal(h, strength=0.72)

    albedo = np.zeros((size, size, 3), dtype=np.float32)
    mod = 1.0 + weave * 0.025 + crease * 0.045
    for c in range(3):
        albedo[..., c] = np.clip(base_rgb[c] * mod, 0.0, 1.0)

    rough = np.clip(0.77 + weave * 0.03 + crease * 0.05, 0.66, 0.88)
    mr_u8 = np.zeros((size, size, 3), dtype=np.uint8)
    mr_u8[..., 1] = (rough * 255.0).astype(np.uint8)

    ao = np.clip(0.95 + crease * 0.06, 0.84, 1.0)
    ao_u8 = np.repeat((ao * 255.0).astype(np.uint8)[..., None], 3, axis=-1)

    paths = {
        "albedo": os.path.join(out_dir, f"{prefix}_albedo.jpg"),
        "normal": os.path.join(out_dir, f"{prefix}_normal.jpg"),
        "mr": os.path.join(out_dir, f"{prefix}_mr.jpg"),
        "ao": os.path.join(out_dir, f"{prefix}_ao.jpg"),
    }
    save_jpeg(np.clip(albedo * 255.0, 0, 255).astype(np.uint8), paths["albedo"], quality=88)
    save_jpeg(normal_u8, paths["normal"], quality=88)
    save_jpeg(mr_u8, paths["mr"], quality=84)
    save_jpeg(ao_u8, paths["ao"], quality=84)
    return paths


def bake_leather(out_dir, prefix, base_rgb, size=256, seed=79):
    grain = tileable_fbm(size, 24, 4, seed=seed)
    creases = tileable_fbm(size, 6, 3, seed=seed + 7)
    h = grain * 0.55 + creases * 0.45
    normal_u8 = height_to_normal(h, strength=0.65)
    albedo = np.zeros((size, size, 3), dtype=np.float32)
    mod = 0.92 + grain * 0.16
    for c in range(3):
        albedo[..., c] = np.clip(base_rgb[c] * mod, 0.0, 1.0)
    rough = np.clip(0.30 + (1.0 - grain) * 0.12, 0.22, 0.48)
    mr_u8 = np.zeros((size, size, 3), dtype=np.uint8)
    mr_u8[..., 1] = (rough * 255.0).astype(np.uint8)
    paths = {
        "albedo": os.path.join(out_dir, f"{prefix}_albedo.jpg"),
        "normal": os.path.join(out_dir, f"{prefix}_normal.jpg"),
        "mr": os.path.join(out_dir, f"{prefix}_mr.jpg"),
    }
    save_jpeg(np.clip(albedo * 255.0, 0, 255).astype(np.uint8), paths["albedo"], quality=86)
    save_jpeg(normal_u8, paths["normal"], quality=88)
    save_jpeg(mr_u8, paths["mr"], quality=84)
    return paths


def bake_hair_strands(out_dir, prefix, base_rgb, size=512, seed=91):
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    v = ys / size
    fiber_fine = tileable_fbm(size, 64, 3, seed=seed) - 0.5
    fiber_mid = tileable_fbm(size, 24, 3, seed=seed + 5) - 0.5
    clump = tileable_fbm(size, 8, 3, seed=seed + 11) - 0.5
    h = fiber_fine * 0.35 + fiber_mid * 0.35 + clump * 0.20
    normal_u8 = height_to_normal(h, strength=0.32)
    root_ao = smoothstep(0.0, 0.20, v) * 0.14 + 0.86
    albedo = np.zeros((size, size, 3), dtype=np.float32)
    mod = (0.95 + fiber_mid * 0.07 + clump * 0.06) * root_ao
    for c in range(3):
        albedo[..., c] = np.clip(base_rgb[c] * mod, 0.0, 1.0)
    rough = np.clip(0.68 + fiber_mid * 0.06 + (1.0 - root_ao) * 0.08, 0.58, 0.82)
    mr_u8 = np.zeros((size, size, 3), dtype=np.uint8)
    mr_u8[..., 1] = (rough * 255.0).astype(np.uint8)
    ao_u8 = np.repeat((np.clip(root_ao + fiber_fine * 0.04, 0.76, 1.0) * 255.0).astype(np.uint8)[..., None], 3, axis=-1)
    paths = {
        "albedo": os.path.join(out_dir, f"{prefix}_albedo.jpg"),
        "normal": os.path.join(out_dir, f"{prefix}_normal.jpg"),
        "mr": os.path.join(out_dir, f"{prefix}_mr.jpg"),
        "ao": os.path.join(out_dir, f"{prefix}_ao.jpg"),
    }
    save_jpeg(np.clip(albedo * 255.0, 0, 255).astype(np.uint8), paths["albedo"], quality=88)
    save_jpeg(normal_u8, paths["normal"], quality=88)
    save_jpeg(mr_u8, paths["mr"], quality=84)
    save_jpeg(ao_u8, paths["ao"], quality=84)
    return paths


def bake_suit_collar_tie(src_suit_path, out_dir, prefix, tie_tint, size=1024):
    img = Image.open(src_suit_path).convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
    albedo = np.asarray(img, dtype=np.float32) / 255.0
    ys, xs = np.mgrid[0:size, 0:size].astype(np.float32)
    u = xs / size
    v = ys / size

    # Tone white shirt collar slightly down so overhead canopy light never triggers bloom halo
    luma = 0.299 * albedo[..., 0] + 0.587 * albedo[..., 1] + 0.114 * albedo[..., 2]
    sat = np.max(albedo, axis=-1) - np.min(albedo, axis=-1)
    is_white = smoothstep(0.55, 0.75, luma) * (1.0 - smoothstep(0.08, 0.20, sat))
    albedo = albedo * (1.0 - 0.18 * is_white[..., None])

    # Tint the striped tie region inside the collar V cleanly
    tie_zone = smoothstep(0.355, 0.365, u) * (1.0 - smoothstep(0.415, 0.428, u)) * smoothstep(0.072, 0.085, v) * (1.0 - smoothstep(0.185, 0.198, v))
    tie_mask = tie_zone * (1.0 - is_white)
    for c in range(3):
        tinted = np.clip(luma * tie_tint[c] * 1.45, 0.0, 1.0)
        albedo[..., c] = albedo[..., c] * (1.0 - tie_mask * 0.78) + tinted * (tie_mask * 0.78)

    hp = luma - gaussian_filter(luma, sigma=1.6)
    weave = np.sin(xs * (2.0 * np.pi / 4.0)) * np.sin(ys * (2.0 * np.pi / 4.0)) * 0.14
    normal_u8 = height_to_normal(hp * 1.8 + weave, strength=0.65)

    rough = np.full((size, size), 0.80, dtype=np.float32)
    rough = rough * (1.0 - tie_mask) + 0.38 * tie_mask
    mr_u8 = np.zeros((size, size, 3), dtype=np.uint8)
    mr_u8[..., 1] = (np.clip(rough, 0.28, 0.90) * 255.0).astype(np.uint8)

    ao = np.clip(0.92 - np.clip(-hp, 0.0, 0.2) * 1.1, 0.72, 1.0)
    ao_u8 = np.repeat((ao * 255.0).astype(np.uint8)[..., None], 3, axis=-1)

    paths = {
        "albedo": os.path.join(out_dir, f"{prefix}_albedo.jpg"),
        "normal": os.path.join(out_dir, f"{prefix}_normal.jpg"),
        "mr": os.path.join(out_dir, f"{prefix}_mr.jpg"),
        "ao": os.path.join(out_dir, f"{prefix}_ao.jpg"),
    }
    save_jpeg(np.clip(albedo * 255.0, 0, 255).astype(np.uint8), paths["albedo"], quality=90)
    save_jpeg(normal_u8, paths["normal"], quality=90)
    save_jpeg(mr_u8, paths["mr"], quality=84)
    save_jpeg(ao_u8, paths["ao"], quality=84)
    return paths


def bake_shoes_from_source(src_shoes_path, out_dir, prefix, size=512):
    img = Image.open(src_shoes_path).convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
    albedo = np.asarray(img, dtype=np.float32) / 255.0
    # Lift crushed blacks slightly so stitched welts and leather silhouette read clearly under table shadow
    albedo = np.clip(albedo * 1.15 + 0.025, 0.0, 1.0)
    luma = 0.299 * albedo[..., 0] + 0.587 * albedo[..., 1] + 0.114 * albedo[..., 2]
    hp = luma - gaussian_filter(luma, sigma=1.4)
    grain = (tileable_fbm(size, 32, 3, seed=83) - 0.5) * 0.25
    normal_u8 = height_to_normal(hp * 1.8 + grain, strength=0.70)
    ys = np.linspace(0, 1, size, dtype=np.float32)[:, None]
    # Top band (v < 0.22) is ribbed fabric socks (matte), lower region is polished calfskin leather
    is_sock = (1.0 - smoothstep(0.20, 0.24, ys)) * np.ones((size, size), dtype=np.float32)
    rough = 0.34 * (1.0 - is_sock) + 0.84 * is_sock + grain * 0.12
    mr_u8 = np.zeros((size, size, 3), dtype=np.uint8)
    mr_u8[..., 1] = (np.clip(rough, 0.24, 0.90) * 255.0).astype(np.uint8)
    paths = {
        "albedo": os.path.join(out_dir, f"{prefix}_albedo.jpg"),
        "normal": os.path.join(out_dir, f"{prefix}_normal.jpg"),
        "mr": os.path.join(out_dir, f"{prefix}_mr.jpg"),
    }
    save_jpeg(np.clip(albedo * 255.0, 0, 255).astype(np.uint8), paths["albedo"], quality=88)
    save_jpeg(normal_u8, paths["normal"], quality=88)
    save_jpeg(mr_u8, paths["mr"], quality=84)
    return paths


def main():
    cfg = json.loads(sys.argv[1])
    out_dir = cfg["outDir"]
    os.makedirs(out_dir, exist_ok=True)
    result = {
        "playerSkin": bake_skin_maps(cfg["playerSkinSrc"], cfg.get("maskLips"), out_dir, "player_skin", size=1024, female=False),
        "refereeSkin": bake_skin_maps(cfg["refereeSkinSrc"], cfg.get("maskLips"), out_dir, "referee_skin", size=1024, female=True),
        "waistcoat": bake_wool_twill(out_dir, "waistcoat", (0.88, 0.87, 0.85), size=512, seed=31),
        "refereeBlazer": bake_wool_twill(out_dir, "referee_blazer", (0.11, 0.115, 0.13), size=512, seed=37),
        "trousers": bake_wool_twill(out_dir, "trousers", (0.125, 0.13, 0.145), size=512, seed=43),
        "shirt": bake_cotton_poplin(out_dir, "shirt", (0.76, 0.75, 0.73), size=512, seed=53),
        "glove": bake_cotton_poplin(out_dir, "glove", (0.84, 0.835, 0.82), size=256, seed=59),
        "shoes": bake_shoes_from_source(cfg["shoesSrc"], out_dir, "shoes_oxford", size=512)
        if cfg.get("shoesSrc") and os.path.exists(cfg["shoesSrc"])
        else bake_leather(out_dir, "shoes", (0.095, 0.088, 0.082), size=256, seed=79),
        "playerCollarTie": bake_suit_collar_tie(cfg["suitSrc"], out_dir, "player_collar_tie", (0.20, 0.28, 0.52), size=1024),
        "refereeCollarTie": bake_suit_collar_tie(cfg["suitSrc"], out_dir, "referee_collar_tie", (0.62, 0.14, 0.20), size=1024),
        "playerHair": bake_hair_strands(out_dir, "player_hair", (0.065, 0.052, 0.044), size=512, seed=91),
        "refereeHair": bake_hair_strands(out_dir, "referee_hair", (0.10, 0.068, 0.050), size=512, seed=97),
    }
    print(json.dumps(result))


if __name__ == "__main__":
    main()
