// Procedural textures. Everything is generated on canvases at start-up from seeded noise, so the game
// ships without a single image file.

import * as THREE from 'three';

import { getCueStyle } from '../../shared/progression.ts';
import type { CueStyleId, CueVisualPattern, CueVisualSpec } from '../../shared/progression.ts';
import { makeRng } from '../../shared/rules.ts';
import { TABLE_SPECS } from '../../shared/variants.ts';
import type { BallVisual, TableSpec } from '../../shared/variants.ts';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const dim = (base: number, scale: 0.5 | 1): number => Math.max(64, Math.round(base * scale));

/**
 * Tileable fractal value noise on a w x h grid, values in [0, 1]. `cx`, `cy` are the lattice cells across
 * the tile for the first octave: unequal values stretch the noise along one axis.
 */
function fbm(w: number, h: number, seed: number, cx: number, cy: number, octaves: number, gain = 0.5): Float32Array {
  const out = new Float32Array(w * h);
  const rand = makeRng(seed);
  const xa = new Int32Array(w);
  const xb = new Int32Array(w);
  const sxArr = new Float64Array(w);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const nx = Math.max(1, Math.round(cx * 2 ** o));
    const ny = Math.max(1, Math.round(cy * 2 ** o));
    const lattice = new Float32Array(nx * ny);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * nx;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      xa[x] = x0 % nx;
      xb[x] = (x0 + 1) % nx;
      sxArr[x] = tx * tx * (3 - 2 * tx);
    }
    for (let y = 0; y < h; y++) {
      const fy = (y / h) * ny;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % ny) * nx;
      const r1 = ((y0 + 1) % ny) * nx;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const a = xa[x];
        const b = xb[x];
        const sx = sxArr[x];
        const l00 = lattice[r0 + a];
        const l10 = lattice[r1 + a];
        const top = l00 + (lattice[r0 + b] - l00) * sx;
        const bottom = l10 + (lattice[r1 + b] - l10) * sx;
        out[row + x] += amp * (top + (bottom - top) * sy);
      }
    }
    total += amp;
    amp *= gain;
  }
  const invTotal = 1 / total;
  for (let i = 0; i < out.length; i++) out[i] *= invTotal;
  return out;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return [c, ctx];
}

function finish<T extends THREE.Texture>(tex: T, colour: boolean, repeat: boolean): T {
  tex.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Greyscale image from a field: value = lo + (hi - lo) * field. */
function greyTexture(field: Float32Array, w: number, h: number, lo: number, hi: number): THREE.Texture {
  const [c, ctx] = canvas(w, h);
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < field.length; i++) {
    const v = Math.round(255 * clamp01(lo + (hi - lo) * field[i]));
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return finish(new THREE.CanvasTexture(c), true, true);
}

/** Tangent-space normal map of a tileable height field. */
function normalTexture(height: Float32Array, w: number, h: number, strength: number): THREE.Texture {
  const [c, ctx] = canvas(w, h);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = height[y * w + ((x + w - 1) % w)];
      const r = height[y * w + ((x + 1) % w)];
      const u = height[((y + h - 1) % h) * w + x];
      const d = height[((y + 1) % h) * w + x];
      const nx = (l - r) * strength;
      const ny = (u - d) * strength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const i = (y * w + x) * 4;
      img.data[i] = Math.round(255 * (0.5 + 0.5 * nx * inv));
      img.data[i + 1] = Math.round(255 * (0.5 - 0.5 * ny * inv));
      img.data[i + 2] = Math.round(255 * (0.5 + 0.5 * inv));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finish(new THREE.CanvasTexture(c), false, true);
}

export interface SurfaceTextures {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
}

/** Napped wool cloth: fine fibres lying along the nap, in near-white so the material colour tints it. */
export function clothTextures(scale: 0.5 | 1 = 1, withNormal = true): SurfaceTextures {
  const n = dim(512, scale);
  const fibres = fbm(n, n, 11, 14, 220, 2, 0.6);
  const fuzz = fbm(n, n, 12, 96, 96, 3, 0.55);
  const blotch = fbm(n, n, 13, 5, 5, 3, 0.5);
  const height = new Float32Array(n * n);
  const tone = new Float32Array(n * n);
  for (let i = 0; i < height.length; i++) {
    height[i] = 0.55 * fibres[i] + 0.45 * fuzz[i];
    tone[i] = 0.5 * height[i] + 0.5 * blotch[i];
  }
  return {
    map: greyTexture(tone, n, n, 0.74, 1),
    normalMap: withNormal ? normalTexture(height, n, n, 2.2) : null,
  };
}

/** Polished hardwood with the grain running along u. */
export function woodTextures(
  seed: number, dark: number, light: number, rings = 9, scale: 0.5 | 1 = 1, withNormal = true,
): SurfaceTextures {
  const w = dim(1024, scale);
  const h = dim(512, scale);
  const warp = fbm(w, h, seed, 3, 6, 4, 0.5);
  const pores = fbm(w, h, seed + 1, 6, 300, 2, 0.5);
  const streak = fbm(w, h, seed + 2, 2, 40, 3, 0.55);
  const a = new THREE.Color(dark);
  const b = new THREE.Color(light);
  const [c, ctx] = canvas(w, h);
  const img = ctx.createImageData(w, h);
  const height = withNormal ? new Float32Array(w * h) : null;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const ring = 0.5 + 0.5 * Math.sin(2 * Math.PI * (rings * (y / h) + 2.2 * warp[i]));
      const t = clamp01(0.15 + 0.45 * ring + 0.45 * streak[i] - 0.3 * pores[i] * pores[i]);
      img.data[i * 4] = Math.round(255 * Math.sqrt(a.r + (b.r - a.r) * t));
      img.data[i * 4 + 1] = Math.round(255 * Math.sqrt(a.g + (b.g - a.g) * t));
      img.data[i * 4 + 2] = Math.round(255 * Math.sqrt(a.b + (b.b - a.b) * t));
      img.data[i * 4 + 3] = 255;
      if (height) height[i] = 0.7 * pores[i] + 0.3 * ring;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: finish(new THREE.CanvasTexture(c), true, true),
    normalMap: height ? normalTexture(height, w, h, 1.1) : null,
  };
}

/** Piano-black brushed fireproof rail & apron laminate for JOY Gold Leg tables. */
export function lacquerTextures(scale: 0.5 | 1 = 1, withNormal = true): SurfaceTextures {
  const w = dim(512, scale);
  const h = dim(256, scale);
  const brush = fbm(w, h, 73, 4, 180, 2, 0.55);
  const sheen = fbm(w, h, 74, 6, 12, 3, 0.5);
  const [c, ctx] = canvas(w, h);
  const img = ctx.createImageData(w, h);
  const height = withNormal ? new Float32Array(w * h) : null;
  for (let i = 0; i < w * h; i++) {
    const v = 0.044 + 0.026 * sheen[i] + 0.014 * brush[i];
    img.data[i * 4] = Math.round(255 * v * 0.96);
    img.data[i * 4 + 1] = Math.round(255 * v * 0.99);
    img.data[i * 4 + 2] = Math.round(255 * v * 1.06);
    img.data[i * 4 + 3] = 255;
    if (height) height[i] = 0.65 * brush[i] + 0.35 * sheen[i];
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: finish(new THREE.CanvasTexture(c), true, true),
    normalMap: height ? normalTexture(height, w, h, 0.4) : null,
  };
}

/** Brushed satin champagne-gold alloy texture for JOY Gold Leg columns and trim. */
export function brushedGoldTextures(scale: 0.5 | 1 = 1, withNormal = true): SurfaceTextures {
  const n = dim(256, scale);
  const grain = fbm(n, n, 83, 6, 140, 2, 0.58);
  const wave = fbm(n, n, 84, 4, 8, 3, 0.5);
  const height = new Float32Array(n * n);
  const tone = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    height[i] = 0.72 * grain[i] + 0.28 * wave[i];
    tone[i] = 0.55 * grain[i] + 0.45 * wave[i];
  }
  return {
    map: greyTexture(tone, n, n, 0.84, 1.0),
    normalMap: withNormal ? normalTexture(height, n, n, 0.65) : null,
  };
}

/** Metallic black-and-gold JOY 乔氏 Q8 brand nameplate for table aprons and rail. */
export function joyBadgeTexture(): THREE.Texture {
  const w = 512;
  const h = 128;
  const [c, ctx] = canvas(w, h);

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#181a20');
  bg.addColorStop(0.5, '#0c0d11');
  bg.addColorStop(1, '#16181e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const goldGrad = ctx.createLinearGradient(0, 8, w, h - 8);
  goldGrad.addColorStop(0, '#c89b3c');
  goldGrad.addColorStop(0.28, '#f7df94');
  goldGrad.addColorStop(0.52, '#dfb452');
  goldGrad.addColorStop(0.76, '#fae4a0');
  goldGrad.addColorStop(1, '#be9134');

  ctx.strokeStyle = goldGrad;
  ctx.lineWidth = 5;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.lineWidth = 1.6;
  ctx.strokeRect(16, 16, w - 32, h - 32);

  // Subtle metallic corner accents
  ctx.fillStyle = goldGrad;
  for (const [rx, ry] of [[28, 28], [w - 28, 28], [28, h - 28], [w - 28, h - 28]] as const) {
    ctx.beginPath();
    ctx.arc(rx, ry, 3.2, 0, 2 * Math.PI);
    ctx.fill();
  }

  // Stylized JOY + 乔氏 emblem
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.fillStyle = goldGrad;
  ctx.font = '800 50px "Arial Black", "Helvetica Neue", system-ui, sans-serif';
  ctx.fillText('JOY', w * 0.47, h * 0.45);

  ctx.fillRect(w * 0.50 - 1.5, 28, 3, 46);

  ctx.textAlign = 'left';
  ctx.font = '700 44px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  ctx.fillText('乔氏', w * 0.535, h * 0.45);

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(240, 206, 120, 0.88)';
  ctx.font = '600 17px "Helvetica Neue", Arial, system-ui, sans-serif';
  ctx.fillText('GOLD LEG  ·  Q8  CHAMPIONSHIP', w * 0.5, h * 0.80);

  return finish(new THREE.CanvasTexture(c), true, false);
}

/** Pebbled leather grain. */
export function leatherNormal(scale: 0.5 | 1 = 1): THREE.Texture {
  const n = dim(256, scale);
  const cells = fbm(n, n, 31, 40, 40, 2, 0.5);
  const height = new Float32Array(n * n);
  for (let i = 0; i < height.length; i++) {
    const v = Math.abs(cells[i] - 0.5) * 2;
    height[i] = 1 - v * v;
  }
  return normalTexture(height, n, n, 3);
}

/** Woven carpet: a dark ground with a small repeating heraldic motif. The tile covers 0.9 m. */
export function carpetTextures(scale: 0.5 | 1 = 1, withNormal = true): SurfaceTextures {
  const n = dim(512, scale);
  const k = n / 512;
  const [c, ctx] = canvas(n, n);
  ctx.fillStyle = '#1b253a';
  ctx.fillRect(0, 0, n, n);
  const motif = (cx: number, cy: number, s: number, main: string, accent: string): void => {
    for (const ox of [-n, 0, n]) {
      for (const oy of [-n, 0, n]) {
        ctx.save();
        ctx.translate(cx + ox, cy + oy);
        ctx.fillStyle = main;
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.quadraticCurveTo(s * 0.35, -s * 0.35, s, 0);
        ctx.quadraticCurveTo(s * 0.35, s * 0.35, 0, s);
        ctx.quadraticCurveTo(-s * 0.35, s * 0.35, -s, 0);
        ctx.quadraticCurveTo(-s * 0.35, -s * 0.35, 0, -s);
        ctx.fill();
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.22, 0, 2 * Math.PI);
        ctx.fill();
        ctx.restore();
      }
    }
  };
  motif(n / 4, n / 4, 46 * k, '#6d5524', '#5a1620');
  motif((3 * n) / 4, (3 * n) / 4, 46 * k, '#6d5524', '#5a1620');
  motif((3 * n) / 4, n / 4, 20 * k, '#4f1620', '#6d5524');
  motif(n / 4, (3 * n) / 4, 20 * k, '#4f1620', '#6d5524');
  ctx.strokeStyle = 'rgba(109, 85, 36, 0.35)';
  ctx.lineWidth = Math.max(1, 2 * k);
  for (let kLine = -1; kLine <= 2; kLine++) {
    ctx.beginPath();
    ctx.moveTo(kLine * n - n / 2, 0);
    ctx.lineTo(kLine * n + n / 2, n);
    ctx.moveTo(kLine * n + n / 2, 0);
    ctx.lineTo(kLine * n - n / 2, n);
    ctx.stroke();
  }
  // Pile: multiply by fine noise.
  const pile = fbm(n, n, 41, 128, 128, 2, 0.6);
  const img = ctx.getImageData(0, 0, n, n);
  for (let i = 0; i < pile.length; i++) {
    const f = 0.72 + 0.5 * pile[i];
    img.data[i * 4] = Math.min(255, img.data[i * 4] * f);
    img.data[i * 4 + 1] = Math.min(255, img.data[i * 4 + 1] * f);
    img.data[i * 4 + 2] = Math.min(255, img.data[i * 4 + 2] * f);
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: finish(new THREE.CanvasTexture(c), true, true),
    normalMap: withNormal ? normalTexture(pile, n, n, 2.5) : null,
  };
}

/** Damask wallpaper, tone on tone. The tile covers 0.7 m. */
export function wallpaperTexture(scale: 0.5 | 1 = 1): THREE.Texture {
  const n = dim(512, scale);
  const k = n / 512;
  const [c, ctx] = canvas(n, n);
  ctx.fillStyle = '#3a1418';
  ctx.fillRect(0, 0, n, n);
  ctx.fillStyle = '#4a1c20';
  const ornament = (cx: number, cy: number, s: number): void => {
    for (const ox of [-n, 0, n]) {
      for (const oy of [-n, 0, n]) {
        ctx.save();
        ctx.translate(cx + ox, cy + oy);
        for (let q = 0; q < 4; q++) {
          ctx.rotate(Math.PI / 2);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.bezierCurveTo(s * 0.5, -s * 0.15, s * 0.55, -s * 0.7, 0, -s);
          ctx.bezierCurveTo(-s * 0.55, -s * 0.7, -s * 0.5, -s * 0.15, 0, 0);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.18, 0, 2 * Math.PI);
        ctx.fill();
        ctx.restore();
      }
    }
  };
  ornament(n / 2, n / 2, 105 * k);
  ornament(0, 0, 105 * k);
  const grain = fbm(n, n, 51, 90, 160, 2, 0.5);
  const img = ctx.getImageData(0, 0, n, n);
  for (let i = 0; i < grain.length; i++) {
    const f = 0.88 + 0.24 * grain[i];
    img.data[i * 4] *= f;
    img.data[i * 4 + 1] *= f;
    img.data[i * 4 + 2] *= f;
  }
  ctx.putImageData(img, 0, 0);
  return finish(new THREE.CanvasTexture(c), true, true);
}

/**
 * Equirectangular ball map: white with two small maker's marks on opposite sides, so that the spin of a
 * ball can be read. The material colour tints it.
 */
export function ballTexture(strong: boolean): THREE.Texture {
  const w = 512;
  const h = 256;
  const [c, ctx] = canvas(w, h);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  const ink = strong ? 'rgba(150, 30, 34, 0.9)' : 'rgba(0, 0, 0, 0.3)';
  for (const u of [0.25, 0.75]) {
    const x = u * w;
    const y = h / 2;
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, 13, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  if (strong) {
    // Four more dots round the equator and one on each pole make every axis of spin readable.
    ctx.fillStyle = ink;
    for (const u of [0, 0.5, 1]) {
      ctx.beginPath();
      ctx.arc(u * w, h / 2, 5, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.fillRect(0, 0, w, 7);
    ctx.fillRect(0, h - 7, w, 7);
  }
  const tex = finish(new THREE.CanvasTexture(c), true, false);
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

const poolBallTextureCache = new Map<string, THREE.CanvasTexture>();

function drawSphericalDisk(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  uCenter: number,
  angRadius: number,
): void {
  const steps = 40;
  const sinA = Math.sin(angRadius);
  const cosA = Math.cos(angRadius);
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const beta = (i / steps) * 2 * Math.PI;
    const lat = Math.asin(sinA * Math.sin(beta));
    const dLon = Math.atan2(sinA * Math.cos(beta), cosA);
    const x = (uCenter + dLon / (2 * Math.PI)) * w;
    const y = (0.5 - lat / Math.PI) * h;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function poolBallTexture(ball: BallVisual, scale: 0.5 | 1 = 1): THREE.CanvasTexture {
  const key = `${scale}:${ball.pattern}:${ball.number}:${ball.color.toString(16)}`;
  const cached = poolBallTextureCache.get(key);
  if (cached) return cached;

  const w = scale === 0.5 ? 256 : 512;
  const h = scale === 0.5 ? 128 : 256;
  const [c, ctx] = canvas(w, h);
  const ivory = '#f5f0e2';
  const hex = `#${ball.color.toString(16).padStart(6, '0')}`;

  if (ball.pattern === 'cue') {
    ctx.fillStyle = ivory;
    ctx.fillRect(0, 0, w, h);
    const spotR = 0.044 * h;
    const angR = (spotR / h) * Math.PI;
    ctx.fillStyle = '#b91f24';
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      drawSphericalDisk(ctx, w, h, u, angR);
      ctx.fill();
    }
    ctx.fillRect(0, 0, w, spotR);
    ctx.fillRect(0, h - spotR, w, spotR);
  } else {
    if (ball.pattern === 'stripe') {
      ctx.fillStyle = ivory;
      ctx.fillRect(0, 0, w, h);
      const bandTop = Math.round(h * 0.24);
      const bandH = Math.round(h * 0.52);
      ctx.fillStyle = hex;
      ctx.fillRect(0, bandTop, w, bandH);
    } else {
      ctx.fillStyle = hex;
      ctx.fillRect(0, 0, w, h);
    }

    if (ball.number > 0) {
      const angR = 0.44;
      const medR = (angR / Math.PI) * h;
      const label = String(ball.number);
      const fontSize = Math.round(medR * (label.length > 1 ? 0.96 : 1.18));
      const strokeW = Math.max(1, h / 180);

      for (const u of [0.25, 0.75]) {
        const cx = u * w;
        const cy = h * 0.5;
        drawSphericalDisk(ctx, w, h, u, angR);
        ctx.fillStyle = ivory;
        ctx.fill();
        ctx.lineWidth = strokeW;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
        ctx.stroke();

        ctx.fillStyle = '#14151a';
        ctx.font = `800 ${fontSize}px "Helvetica Neue", Arial, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy + medR * 0.03);

        if (ball.number === 6 || ball.number === 9) {
          const barW = medR * 0.58;
          const barH = Math.max(2, medR * 0.11);
          ctx.fillRect(cx - barW / 2, cy + medR * 0.54, barW, barH);
        }
      }
    }
  }

  const tex = finish(new THREE.CanvasTexture(c), true, false);
  tex.wrapS = THREE.RepeatWrapping;
  poolBallTextureCache.set(key, tex);
  return tex;
}

type CuePatternFiller = (
  data: Uint8ClampedArray,
  w: number,
  h: number,
  visual: CueVisualSpec,
) => void;

function writeRgb(
  data: Uint8ClampedArray,
  offset: number,
  r: number,
  g: number,
  b: number,
): void {
  data[offset] = Math.round(r);
  data[offset + 1] = Math.round(g);
  data[offset + 2] = Math.round(b);
  data[offset + 3] = 255;
}

function writeBlend(
  data: Uint8ClampedArray,
  offset: number,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): void {
  writeRgb(
    data,
    offset,
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  );
}

const CUE_PATTERN_FILLERS: Readonly<Record<CueVisualPattern, CuePatternFiller>> = {
  ash4(data, w, h, visual) {
    const grain = fbm(w, h, 61, 24, 5, 3, 0.5);
    const splice = 0.5;
    const points = 0.19;
    for (let y = 0; y < h; y++) {
      const v = y / h;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const tri = Math.abs(((x / w) * 4) % 1 - 0.5) * 2;
        const edge = splice + points * tri;
        const g = grain[i];
        if (v > edge + 0.004) {
          writeBlend(data, i * 4, visual.buttBase, visual.buttGrain, g);
        } else if (v > edge - 0.004) {
          writeRgb(data, i * 4, visual.veneer[0], visual.veneer[1], visual.veneer[2]);
        } else {
          writeBlend(data, i * 4, visual.shaftBase, visual.shaftGrain, g);
        }
      }
    }
  },

  maple4(data, w, h, visual) {
    const grain = fbm(w, h, 62, 18, 4, 3, 0.5);
    const eyes = fbm(w, h, 63, 28, 72, 2, 0.55);
    const splice = 0.5;
    const points = 0.2;
    for (let y = 0; y < h; y++) {
      const v = y / h;
      const inBandOuter = (v >= 0.848 && v <= 0.854) || (v >= 0.882 && v <= 0.888) || (v >= 0.956 && v <= 0.968);
      const inBandCore = v > 0.854 && v < 0.882;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const u = x / w;
        const tri = Math.abs((u * 4) % 1 - 0.5) * 2;
        const edge = splice + points * tri;
        const g = grain[i];
        const offset = i * 4;
        if (inBandOuter) {
          const sheen = 0.92 + 0.08 * Math.sin(u * Math.PI * 8);
          writeRgb(data, offset, 212 * sheen, 222 * sheen, 236 * sheen);
        } else if (inBandCore) {
          const sheen = 0.9 + 0.14 * g;
          writeRgb(data, offset, 62 * sheen, 114 * sheen, 174 * sheen);
        } else if (v > edge + 0.005) {
          writeBlend(data, offset, visual.buttBase, visual.buttGrain, g);
        } else if (v > edge - 0.003) {
          writeRgb(data, offset, visual.veneer[0], visual.veneer[1], visual.veneer[2]);
        } else if (v > edge - 0.008) {
          writeRgb(data, offset, 52, 96, 168);
        } else {
          const t = g * 0.85;
          let r = visual.shaftBase[0] + (visual.shaftGrain[0] - visual.shaftBase[0]) * t;
          let gg = visual.shaftBase[1] + (visual.shaftGrain[1] - visual.shaftBase[1]) * t;
          let b = visual.shaftBase[2] + (visual.shaftGrain[2] - visual.shaftBase[2]) * t;
          const eye = eyes[i];
          if (eye > 0.67) {
            const spot = clamp01((eye - 0.67) / 0.16);
            const core = eye > 0.78 ? clamp01((eye - 0.78) / 0.1) : 0;
            r = r - 24 * spot + 14 * core;
            gg = gg - 30 * spot + 14 * core;
            b = b - 34 * spot + 12 * core;
          }
          writeRgb(data, offset, r, gg, b);
        }
      }
    }
  },

  rosewood4(data, w, h, visual) {
    const grain = fbm(w, h, 64, 24, 5, 3, 0.5);
    const splice = 0.48;
    const points = 0.21;
    for (let y = 0; y < h; y++) {
      const v = y / h;
      const inGoldRing =
        (v >= 0.842 && v <= 0.852)
        || (v >= 0.864 && v <= 0.874)
        || (v >= 0.944 && v <= 0.953)
        || (v >= 0.962 && v <= 0.971);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const u = x / w;
        const tri = Math.abs((u * 4) % 1 - 0.5) * 2;
        const edge = splice + points * tri;
        const g = grain[i];
        const offset = i * 4;
        if (inGoldRing) {
          const glint = 0.9 + 0.12 * g;
          writeRgb(data, offset, 230 * glint, 184 * glint, 86 * glint);
        } else if (v > edge + 0.006) {
          const stripe = 0.5 + 0.5 * Math.sin((u * 10 + g * 2.4 + v * 4.5) * Math.PI * 2);
          if (stripe < 0.18) {
            const dark = stripe / 0.18;
            writeRgb(
              data,
              offset,
              38 + (visual.buttBase[0] - 38) * dark,
              10 + (visual.buttBase[1] - 10) * dark,
              12 + (visual.buttBase[2] - 12) * dark,
            );
          } else {
            const t = clamp01(0.35 * g + 0.65 * stripe);
            writeBlend(data, offset, visual.buttBase, visual.buttGrain, t);
          }
        } else if (v > edge + 0.002) {
          writeRgb(data, offset, 24, 10, 12);
        } else if (v > edge - 0.006) {
          writeRgb(data, offset, visual.veneer[0], visual.veneer[1], visual.veneer[2]);
        } else {
          writeBlend(data, offset, visual.shaftBase, visual.shaftGrain, g);
        }
      }
    }
  },

  carbon(data, w, h, visual) {
    const grain = fbm(w, h, 65, 20, 8, 2, 0.5);
    const darkCrevice: readonly [number, number, number] = [
      Math.max(10, visual.shaftBase[0] - 12),
      Math.max(12, visual.shaftBase[1] - 13),
      Math.max(14, visual.shaftBase[2] - 14),
    ];
    const brightCrest: readonly [number, number, number] = [
      Math.min(255, visual.shaftGrain[0] + 18),
      Math.min(255, visual.shaftGrain[1] + 20),
      Math.min(255, visual.shaftGrain[2] + 22),
    ];
    for (let y = 0; y < h; y++) {
      const v = y / h;
      const inJointGold = (v >= 0.492 && v <= 0.508) || (v >= 0.52 && v <= 0.525);
      const inJointGroove =
        (v >= 0.488 && v < 0.492)
        || (v > 0.508 && v <= 0.512)
        || (v >= 0.879 && v < 0.882)
        || (v > 0.896 && v <= 0.899);
      const inButtGold = (v >= 0.882 && v <= 0.896) || (v >= 0.952 && v <= 0.966);
      const inGrip = v >= 0.58 && v <= 0.85;
      const tv = v * 256;
      const iy = Math.floor(tv);
      const fy = tv - iy;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const u = x / w;
        const g = grain[i];
        const offset = i * 4;
        if (inJointGold || inButtGold) {
          const brush = 0.86 + 0.18 * Math.sin(u * Math.PI * 16 + g * 4);
          writeRgb(
            data,
            offset,
            visual.veneer[0] * brush,
            visual.veneer[1] * brush,
            visual.veneer[2] * brush,
          );
        } else if (inJointGroove) {
          writeRgb(data, offset, 10, 12, 16);
        } else if (v < 0.488) {
          const tu = u * 32;
          const ix = Math.floor(tu);
          const fx = tu - ix;
          const twill = (ix + iy) & 3;
          const tow = twill < 2
            ? 0.25 + 0.75 * Math.sin(fx * Math.PI)
            : 0.08 + 0.52 * Math.sin(fy * Math.PI);
          const sheen = 0.5 + 0.5 * Math.sin((tu + tv) * Math.PI * 0.5);
          const tone = clamp01(0.82 * tow + 0.18 * sheen);
          writeBlend(data, offset, darkCrevice, brightCrest, tone);
        } else {
          const micro = inGrip ? (((x + y) & 3) < 2 ? 0.22 : -0.1) : 0;
          writeBlend(data, offset, visual.buttBase, visual.buttGrain, clamp01(g * 0.7 + micro));
        }
      }
    }
  },

  ivory6(data, w, h, visual) {
    const grain = fbm(w, h, 66, 22, 5, 3, 0.5);
    const splice = 0.47;
    const points = 0.21;
    const gold: readonly [number, number, number] = [224, 184, 92];
    for (let y = 0; y < h; y++) {
      const v = y / h;
      const inGoldRing =
        (v >= 0.848 && v <= 0.854)
        || (v >= 0.878 && v <= 0.884)
        || (v >= 0.946 && v <= 0.952);
      const inIvoryBand = (v > 0.854 && v < 0.878) || (v > 0.952 && v <= 0.974);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const u6 = ((x / w) * 6) % 1;
        const tri = Math.abs(u6 - 0.5) * 2;
        const edge = splice + points * tri;
        const g = grain[i];
        const offset = i * 4;
        if (inGoldRing) {
          const glint = 0.92 + 0.1 * g;
          writeRgb(data, offset, gold[0] * glint, gold[1] * glint, gold[2] * glint);
        } else if (inIvoryBand) {
          writeBlend(data, offset, visual.veneer, visual.shaftGrain, g * 0.25);
        } else if (v > edge + 0.005) {
          const diamond = Math.abs(u6 - 0.5) / 0.14 + Math.abs(v - 0.58) / 0.052;
          if (diamond < 0.72) {
            writeRgb(data, offset, visual.veneer[0], visual.veneer[1], visual.veneer[2]);
          } else if (diamond < 1) {
            writeRgb(data, offset, gold[0], gold[1], gold[2]);
          } else {
            writeBlend(data, offset, visual.buttBase, visual.buttGrain, g);
          }
        } else if (v > edge - 0.001) {
          writeRgb(data, offset, visual.veneer[0], visual.veneer[1], visual.veneer[2]);
        } else if (v > edge - 0.004) {
          writeRgb(data, offset, 24, 22, 26);
        } else if (v > edge - 0.009) {
          writeRgb(data, offset, gold[0], gold[1], gold[2]);
        } else {
          writeBlend(data, offset, visual.shaftBase, visual.shaftGrain, g * 0.82);
        }
      }
    }
  },

  imperial6(data, w, h, visual) {
    const grain = fbm(w, h, 67, 24, 5, 3, 0.5);
    const splice = 0.46;
    const points = 0.22;
    const crimson: readonly [number, number, number] = [178, 28, 44];
    for (let y = 0; y < h; y++) {
      const v = y / h;
      const inGoldCollar =
        (v >= 0.834 && v <= 0.844)
        || (v >= 0.856 && v <= 0.866)
        || (v >= 0.94 && v <= 0.95)
        || (v >= 0.958 && v <= 0.968);
      const inCrimsonBand = v > 0.844 && v < 0.856;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const u6 = ((x / w) * 6) % 1;
        const tri = Math.abs(u6 - 0.5) * 2;
        const edge = splice + points * tri;
        const g = grain[i];
        const offset = i * 4;
        if (inGoldCollar) {
          const glint = 0.92 + 0.1 * g;
          writeRgb(
            data,
            offset,
            visual.veneer[0] * glint,
            visual.veneer[1] * glint,
            visual.veneer[2] * glint,
          );
        } else if (inCrimsonBand) {
          const tone = 0.88 + 0.14 * g;
          writeRgb(data, offset, crimson[0] * tone, crimson[1] * tone, crimson[2] * tone);
        } else if (v > edge + 0.011) {
          if (v >= edge + 0.044 && v <= edge + 0.05) {
            writeRgb(data, offset, visual.veneer[0], visual.veneer[1], visual.veneer[2]);
          } else {
            writeBlend(data, offset, visual.buttBase, visual.buttGrain, g);
          }
        } else if (v > edge + 0.006) {
          writeRgb(data, offset, visual.veneer[0], visual.veneer[1], visual.veneer[2]);
        } else if (v > edge - 0.003) {
          writeRgb(data, offset, crimson[0], crimson[1], crimson[2]);
        } else if (v > edge - 0.009) {
          writeRgb(data, offset, visual.veneer[0], visual.veneer[1], visual.veneer[2]);
        } else {
          writeBlend(data, offset, visual.shaftBase, visual.shaftGrain, g);
        }
      }
    }
  },
};

/** Procedural cue surface map with v running from ferrule (0) to butt (1). */
export function cueTexture(scale: 0.5 | 1 = 1, styleId: CueStyleId = 'classic'): THREE.Texture {
  const w = dim(128, scale);
  const h = dim(1024, scale);
  const [c, ctx] = canvas(w, h);
  const img = ctx.createImageData(w, h);
  const visual = getCueStyle(styleId).visual;
  CUE_PATTERN_FILLERS[visual.pattern](img.data, w, h, visual);
  ctx.putImageData(img, 0, 0);
  const tex = finish(new THREE.CanvasTexture(c), true, false);
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** A dim landscape in oils for the picture frames. */
export function paintingTexture(seed: number): THREE.Texture {
  const w = 384;
  const h = 256;
  const [c, ctx] = canvas(w, h);
  const rand = makeRng(seed);
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, `hsl(${205 + rand() * 30}, 28%, ${30 + rand() * 12}%)`);
  sky.addColorStop(0.6, `hsl(${30 + rand() * 20}, 40%, ${52 + rand() * 10}%)`);
  sky.addColorStop(1, 'hsl(35, 30%, 30%)');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  for (let layer = 0; layer < 4; layer++) {
    const base = h * (0.5 + layer * 0.12);
    const amp = 26 - layer * 4;
    const f1 = 1 + rand() * 2;
    const f2 = 3 + rand() * 4;
    const p1 = rand() * 6;
    const p2 = rand() * 6;
    ctx.fillStyle = `hsl(${95 + rand() * 40}, ${22 + layer * 5}%, ${26 - layer * 5}%)`;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) {
      const t = (x / w) * 2 * Math.PI;
      ctx.lineTo(x, base + amp * Math.sin(f1 * t + p1) + 0.4 * amp * Math.sin(f2 * t + p2));
    }
    ctx.lineTo(w, h);
    ctx.fill();
  }
  const craze = fbm(w, h, seed + 7, 60, 60, 2, 0.5);
  const img = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < craze.length; i++) {
    const f = 0.8 + 0.3 * craze[i];
    img.data[i * 4] *= f;
    img.data[i * 4 + 1] *= f;
    img.data[i * 4 + 2] *= f;
  }
  ctx.putImageData(img, 0, 0);
  return finish(new THREE.CanvasTexture(c), true, false);
}

/** Framed museum plaque for the club trophy room (768x512 walnut/emerald velvet with brass border). */
export function plaqueTexture(
  kind: 'break' | 'honor' | 'cert',
  headline: string,
  valueText: string,
  subline: string,
  accentHex: string,
): THREE.CanvasTexture {
  const w = 768;
  const h = 512;
  const [c, ctx] = canvas(w, h);

  // 1. Rich velvet / dark walnut museum backdrop
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.42, 24, w * 0.5, h * 0.5, w * 0.68);
  if (kind === 'break') {
    bg.addColorStop(0, '#143826');
    bg.addColorStop(0.62, '#0c2217');
    bg.addColorStop(1, '#06120c');
  } else if (kind === 'honor') {
    bg.addColorStop(0, '#2e1b14');
    bg.addColorStop(0.6, '#1c100c');
    bg.addColorStop(1, '#0d0705');
  } else {
    bg.addColorStop(0, '#162825');
    bg.addColorStop(0.62, '#0e1918');
    bg.addColorStop(1, '#070e0d');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle top gallery spotlight sheen
  const sheen = ctx.createLinearGradient(0, 0, 0, h);
  sheen.addColorStop(0, 'rgba(255, 236, 186, 0.08)');
  sheen.addColorStop(0.35, 'rgba(255, 236, 186, 0.015)');
  sheen.addColorStop(1, 'rgba(0, 0, 0, 0.24)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  // Recessed inner velvet mat for certificate depth
  if (kind === 'cert') {
    ctx.fillStyle = 'rgba(244, 234, 208, 0.045)';
    ctx.fillRect(46, 42, w - 92, h - 84);
  }

  // 2. Layered brass border & museum corner ornaments
  const brassGrad = ctx.createLinearGradient(0, 0, w, h);
  brassGrad.addColorStop(0, '#c89e48');
  brassGrad.addColorStop(0.26, '#f3da92');
  brassGrad.addColorStop(0.5, '#c2963e');
  brassGrad.addColorStop(0.76, '#f6e1a2');
  brassGrad.addColorStop(1, '#a87d2e');

  ctx.strokeStyle = brassGrad;
  ctx.lineWidth = 6;
  ctx.strokeRect(20, 20, w - 40, h - 40);

  ctx.strokeStyle = 'rgba(232, 198, 118, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(34, 34, w - 68, h - 68);

  const corners: readonly (readonly [number, number, number, number])[] = [
    [42, 42, 1, 1],
    [w - 42, 42, -1, 1],
    [42, h - 42, 1, -1],
    [w - 42, h - 42, -1, -1],
  ];
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 2.5;
  for (const [cx, cy, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + sy * 22);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + sx * 22, cy);
    ctx.stroke();

    ctx.fillStyle = brassGrad;
    ctx.beginPath();
    ctx.arc(cx + sx * 8, cy + sy * 8, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. Top crest / emblem motif tailored to plaque kind
  const crestY = 92;
  ctx.save();
  ctx.translate(w * 0.5, crestY);
  if (kind === 'break') {
    ctx.strokeStyle = brassGrad;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-42, 12);
    ctx.lineTo(42, -12);
    ctx.moveTo(-42, -12);
    ctx.lineTo(42, 12);
    ctx.stroke();

    ctx.fillStyle = accentHex;
    for (const [bx, by] of [[0, -9], [-9, 6], [9, 6]] as const) {
      ctx.beginPath();
      ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'honor') {
    ctx.strokeStyle = brassGrad;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(-26, 2, 18, Math.PI * 0.65, Math.PI * 1.45);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(26, 2, 18, -Math.PI * 0.45, Math.PI * 0.35);
    ctx.stroke();

    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.moveTo(-20, 12);
    ctx.lineTo(-24, -8);
    ctx.lineTo(-9, 1);
    ctx.lineTo(0, -14);
    ctx.lineTo(9, 1);
    ctx.lineTo(24, -8);
    ctx.lineTo(20, 12);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.moveTo(-10, 12);
    ctx.lineTo(-16, 30);
    ctx.lineTo(-6, 25);
    ctx.lineTo(0, 31);
    ctx.lineTo(0, 12);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(10, 12);
    ctx.lineTo(16, 30);
    ctx.lineTo(6, 25);
    ctx.lineTo(0, 31);
    ctx.lineTo(0, 12);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    const teeth = 14;
    for (let i = 0; i < teeth * 2; i++) {
      const a = (i / (teeth * 2)) * Math.PI * 2;
      const r = i % 2 === 0 ? 20 : 16.5;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = brassGrad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#0e1918';
    ctx.fill();
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = accentHex;
    ctx.fill();
  }
  ctx.restore();

  // 4. Headline with flanking brass rules
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accentHex;
  ctx.font = '600 28px Georgia, "Times New Roman", "Songti SC", serif';
  const headY = 158;
  ctx.fillText(headline, w * 0.5, headY, w - 180);

  const headW = Math.min(w - 220, ctx.measureText(headline).width);
  const ruleGap = headW * 0.5 + 18;
  if (w * 0.5 - ruleGap > 74) {
    ctx.strokeStyle = 'rgba(218, 182, 98, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(74, headY);
    ctx.lineTo(w * 0.5 - ruleGap, headY);
    ctx.moveTo(w * 0.5 + ruleGap, headY);
    ctx.lineTo(w - 74, headY);
    ctx.stroke();
  }

  // 5. Hero serif value figure / grade
  const valLen = valueText.length;
  const valFontSize = valLen <= 4 ? 116 : valLen <= 8 ? 92 : valLen <= 12 ? 72 : 56;
  ctx.font = `700 ${valFontSize}px Georgia, "Times New Roman", "Songti SC", serif`;
  const valGrad = ctx.createLinearGradient(0, 215, 0, 325);
  valGrad.addColorStop(0, '#fff9e8');
  valGrad.addColorStop(0.55, '#f0d894');
  valGrad.addColorStop(1, '#c89b44');

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = valGrad;
  ctx.fillText(valueText, w * 0.5, 274, w - 120);
  ctx.restore();

  // 6. Ornamental divider flourish
  const divY = 346;
  ctx.strokeStyle = 'rgba(218, 182, 98, 0.58)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(118, divY);
  ctx.lineTo(w * 0.5 - 16, divY);
  ctx.moveTo(w * 0.5 + 16, divY);
  ctx.lineTo(w - 118, divY);
  ctx.stroke();

  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, divY - 6);
  ctx.lineTo(w * 0.5 + 8, divY);
  ctx.lineTo(w * 0.5, divY + 6);
  ctx.lineTo(w * 0.5 - 8, divY);
  ctx.closePath();
  ctx.fill();

  // 7. Crisp subtitle & museum archive footer
  ctx.fillStyle = '#e5dac0';
  ctx.font = '500 26px Georgia, "Songti SC", "PingFang SC", "Microsoft YaHei", serif';
  ctx.fillText(subline, w * 0.5, 396, w - 120);

  ctx.fillStyle = 'rgba(212, 174, 96, 0.62)';
  ctx.font = '600 15px Georgia, "Times New Roman", serif';
  const footer =
    kind === 'break'
      ? 'CLUB HALL OF BREAKS'
      : kind === 'honor'
        ? 'OFFICIAL TOUR ROLL OF HONOUR'
        : 'PLAYING ABILITY CERTIFICATION';
  ctx.fillText(footer, w * 0.5, 450);

  return finish(new THREE.CanvasTexture(c), true, false);
}

export function tableShadowTexture(spec: TableSpec = TABLE_SPECS.snooker12): THREE.Texture {
  const w = 256, h = 128;
  const [c, ctx] = canvas(w, h);
  const img = ctx.createImageData(w, h);
  const pad = 0.48;
  const footX = spec.hl + spec.tableOut;
  const footZ = spec.hw + spec.tableOut;
  const hx = 0.82 * (footX / (footX + pad));
  const hy = 0.81 * (footZ / (footZ + pad));
  const r = 0.14;
  const peakAlpha = spec.legCount === 8 ? 0.22 : spec.legCount === 6 ? 0.205 : 0.19;
  for (let y = 0; y < h; y++) {
    const ny = ((y + 0.5) / h) * 2 - 1;
    const qy = Math.max(0, Math.abs(ny) - (hy - r));
    for (let x = 0; x < w; x++) {
      const nx = ((x + 0.5) / w) * 2 - 1;
      const qx = Math.max(0, Math.abs(nx) - (hx - r));
      const dist = Math.hypot(qx, qy) - r;
      const t = clamp01((dist + 0.12) / 0.42);
      const s = 1 - t * t * (3 - 2 * t);
      const i = (y * w + x) * 4;
      img.data[i] = 4;
      img.data[i + 1] = 4;
      img.data[i + 2] = 6;
      img.data[i + 3] = Math.round(255 * peakAlpha * s * s);
    }
  }
  ctx.putImageData(img, 0, 0);
  return finish(new THREE.CanvasTexture(c), true, false);
}

export function ballContactShadowTexture(): THREE.Texture {
  const n = 64;
  const [c, ctx] = canvas(n, n);
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    const ny = ((y + 0.5) / n) * 2 - 1;
    for (let x = 0; x < n; x++) {
      const nx = ((x + 0.5) / n) * 2 - 1;
      const t = clamp01(Math.hypot(nx, ny));
      const s = 1 - t * t * (3 - 2 * t);
      const i = (y * n + x) * 4;
      img.data[i] = 4;
      img.data[i + 1] = 10;
      img.data[i + 2] = 6;
      img.data[i + 3] = Math.round(255 * 0.58 * s * s);
    }
  }
  ctx.putImageData(img, 0, 0);
  return finish(new THREE.CanvasTexture(c), true, false);
}

export function contactShadowTexture(): THREE.Texture {
  const n = 128;
  const [c, ctx] = canvas(n, n);
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    const ny = ((y + 0.5) / n) * 2 - 1;
    for (let x = 0; x < n; x++) {
      const nx = ((x + 0.5) / n) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const t = clamp01((r - 0.28) / 0.68);
      const s = 1 - t;
      const i = (y * n + x) * 4;
      img.data[i] = 4;
      img.data[i + 1] = 4;
      img.data[i + 2] = 6;
      img.data[i + 3] = Math.round(255 * 0.62 * s * s * s);
    }
  }
  ctx.putImageData(img, 0, 0);
  return finish(new THREE.CanvasTexture(c), true, false);
}

export function labelTexture(text: string): THREE.Texture {
  const [c, ctx] = canvas(512, 128);
  ctx.font = '600 56px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const width = Math.min(480, ctx.measureText(text).width + 64);
  ctx.fillStyle = 'rgba(8, 10, 12, 0.62)';
  ctx.beginPath();
  ctx.roundRect(256 - width / 2, 20, width, 88, 44);
  ctx.fill();
  ctx.fillStyle = '#f1e6c8';
  ctx.fillText(text, 256, 66, 440);
  return finish(new THREE.CanvasTexture(c), true, false);
}
