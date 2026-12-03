// Procedural textures. Everything is generated on canvases at start-up from seeded noise, so the game
// ships without a single image file.

import * as THREE from 'three';

import { makeRng } from '../../shared/rules.ts';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Tileable fractal value noise on a w x h grid, values in [0, 1]. `cx`, `cy` are the lattice cells across
 * the tile for the first octave: unequal values stretch the noise along one axis.
 */
function fbm(w: number, h: number, seed: number, cx: number, cy: number, octaves: number, gain = 0.5): Float32Array {
  const out = new Float32Array(w * h);
  const rand = makeRng(seed);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const nx = Math.max(1, Math.round(cx * 2 ** o));
    const ny = Math.max(1, Math.round(cy * 2 ** o));
    const lattice = new Float32Array(nx * ny);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
    for (let y = 0; y < h; y++) {
      const fy = (y / h) * ny;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % ny) * nx;
      const r1 = ((y0 + 1) % ny) * nx;
      for (let x = 0; x < w; x++) {
        const fx = (x / w) * nx;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const a = x0 % nx;
        const b = (x0 + 1) % nx;
        const top = lattice[r0 + a] + (lattice[r0 + b] - lattice[r0 + a]) * sx;
        const bottom = lattice[r1 + a] + (lattice[r1 + b] - lattice[r1 + a]) * sx;
        out[y * w + x] += amp * (top + (bottom - top) * sy);
      }
    }
    total += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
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

function finish(tex: THREE.Texture, colour: boolean, repeat: boolean): THREE.Texture {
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
  normalMap: THREE.Texture;
}

/** Napped wool cloth: fine fibres lying along the nap, in near-white so the material colour tints it. */
export function clothTextures(): SurfaceTextures {
  const n = 512;
  const fibres = fbm(n, n, 11, 14, 220, 2, 0.6);
  const fuzz = fbm(n, n, 12, 96, 96, 3, 0.55);
  const blotch = fbm(n, n, 13, 5, 5, 3, 0.5);
  const height = new Float32Array(n * n);
  const tone = new Float32Array(n * n);
  for (let i = 0; i < height.length; i++) {
    height[i] = 0.55 * fibres[i] + 0.45 * fuzz[i];
    tone[i] = 0.5 * height[i] + 0.5 * blotch[i];
  }
  return { map: greyTexture(tone, n, n, 0.74, 1), normalMap: normalTexture(height, n, n, 2.2) };
}

/** Polished hardwood with the grain running along u. */
export function woodTextures(seed: number, dark: number, light: number, rings = 9): SurfaceTextures {
  const w = 1024;
  const h = 512;
  const warp = fbm(w, h, seed, 3, 6, 4, 0.5);
  const pores = fbm(w, h, seed + 1, 6, 300, 2, 0.5);
  const streak = fbm(w, h, seed + 2, 2, 40, 3, 0.55);
  const a = new THREE.Color(dark);
  const b = new THREE.Color(light);
  const [c, ctx] = canvas(w, h);
  const img = ctx.createImageData(w, h);
  const height = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const ring = 0.5 + 0.5 * Math.sin(2 * Math.PI * (rings * (y / h) + 2.2 * warp[i]));
      const t = clamp01(0.15 + 0.45 * ring + 0.45 * streak[i] - 0.3 * pores[i] * pores[i]);
      // The Color constructor already converted to linear; canvases hold sRGB, so convert back.
      img.data[i * 4] = Math.round(255 * Math.sqrt(a.r + (b.r - a.r) * t));
      img.data[i * 4 + 1] = Math.round(255 * Math.sqrt(a.g + (b.g - a.g) * t));
      img.data[i * 4 + 2] = Math.round(255 * Math.sqrt(a.b + (b.b - a.b) * t));
      img.data[i * 4 + 3] = 255;
      height[i] = 0.7 * pores[i] + 0.3 * ring;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { map: finish(new THREE.CanvasTexture(c), true, true), normalMap: normalTexture(height, w, h, 1.1) };
}

/** Pebbled leather grain. */
export function leatherNormal(): THREE.Texture {
  const n = 256;
  const cells = fbm(n, n, 31, 40, 40, 2, 0.5);
  const height = new Float32Array(n * n);
  for (let i = 0; i < height.length; i++) {
    const v = Math.abs(cells[i] - 0.5) * 2;
    height[i] = 1 - v * v;
  }
  return normalTexture(height, n, n, 3);
}

/** Woven carpet: a dark ground with a small repeating heraldic motif. The tile covers 0.9 m. */
export function carpetTextures(): SurfaceTextures {
  const n = 512;
  const [c, ctx] = canvas(n, n);
  ctx.fillStyle = '#141b2b';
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
  motif(n / 4, n / 4, 46, '#6d5524', '#5a1620');
  motif((3 * n) / 4, (3 * n) / 4, 46, '#6d5524', '#5a1620');
  motif((3 * n) / 4, n / 4, 20, '#4f1620', '#6d5524');
  motif(n / 4, (3 * n) / 4, 20, '#4f1620', '#6d5524');
  ctx.strokeStyle = 'rgba(109, 85, 36, 0.35)';
  ctx.lineWidth = 2;
  for (let k = -1; k <= 2; k++) {
    ctx.beginPath();
    ctx.moveTo(k * n - n / 2, 0);
    ctx.lineTo(k * n + n / 2, n);
    ctx.moveTo(k * n + n / 2, 0);
    ctx.lineTo(k * n - n / 2, n);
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
  return { map: finish(new THREE.CanvasTexture(c), true, true), normalMap: normalTexture(pile, n, n, 2.5) };
}

/** Damask wallpaper, tone on tone. The tile covers 0.7 m. */
export function wallpaperTexture(): THREE.Texture {
  const n = 512;
  const [c, ctx] = canvas(n, n);
  ctx.fillStyle = '#3a1418';
  ctx.fillRect(0, 0, n, n);
  ctx.fillStyle = '#4a1c20';
  const ornament = (cx: number, cy: number, s: number): void => {
    for (const ox of [-n, 0, n]) {
      for (const oy of [-n, 0, n]) {
        ctx.save();
        ctx.translate(cx + ox, cy + oy);
        for (let k = 0; k < 4; k++) {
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
  ornament(n / 2, n / 2, 105);
  ornament(0, 0, 105);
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

/** Cue wood, v running from the ferrule (0) to the butt (1): ash shaft, four-point ebony splice. */
export function cueTexture(): THREE.Texture {
  const w = 128;
  const h = 1024;
  const [c, ctx] = canvas(w, h);
  const grain = fbm(w, h, 61, 24, 5, 3, 0.5);
  const img = ctx.createImageData(w, h);
  const splice = 0.5;
  const points = 0.19;
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const tri = Math.abs(((x / w) * 4) % 1 - 0.5) * 2;
      const edge = splice + points * tri;
      const g = grain[i];
      let r = 214 - 46 * g;
      let gg = 178 - 50 * g;
      let b = 118 - 44 * g;
      if (v > edge + 0.004) {
        r = 20 + 16 * g;
        gg = 13 + 10 * g;
        b = 10 + 8 * g;
      } else if (v > edge - 0.004) {
        r = 190;
        gg = 60;
        b = 40;
      }
      img.data[i * 4] = r;
      img.data[i * 4 + 1] = gg;
      img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = 255;
    }
  }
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

/** Round soft blob used for name tags and markers. */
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
