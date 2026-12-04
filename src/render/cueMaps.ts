import * as THREE from 'three';

import { CUE_BUTT_R, CUE_LENGTH, CUE_TIP_R } from '../../shared/cue.ts';
import { getCueStyle } from '../../shared/progression.ts';
import type { CueStyleId, CueVisualPattern, CueVisualSpec } from '../../shared/progression.ts';
import { makeRng } from '../../shared/rules.ts';

export type CueMapScale = 0.5 | 1;

export interface CueShaftBuffers {
  readonly width: number;
  readonly height: number;
  readonly albedo: Uint8ClampedArray;
  readonly orm: Uint8ClampedArray;
  readonly normal: Uint8ClampedArray;
  readonly clearcoat: Uint8ClampedArray | null;
  readonly clearcoatNormal: Uint8ClampedArray | null;
  readonly anisotropy: Uint8ClampedArray | null;
}

export interface CueFerruleBuffers {
  readonly width: number;
  readonly height: number;
  readonly albedo: Uint8ClampedArray;
  readonly orm: Uint8ClampedArray;
  readonly normal: Uint8ClampedArray;
}

export interface CueTipBuffers {
  readonly width: number;
  readonly height: number;
  readonly albedo: Uint8ClampedArray;
  readonly orm: Uint8ClampedArray;
  readonly normal: Uint8ClampedArray;
  readonly domeWidth: number;
  readonly domeHeight: number;
  readonly domeAlbedo: Uint8ClampedArray;
  readonly domeOrm: Uint8ClampedArray;
  readonly domeNormal: Uint8ClampedArray;
}

export interface CueSurfaceMaps {
  readonly shaftAlbedo: THREE.CanvasTexture;
  readonly shaftOrm: THREE.CanvasTexture;
  readonly shaftNormal: THREE.CanvasTexture;
  readonly shaftClearcoat: THREE.CanvasTexture | null;
  readonly shaftClearcoatNormal: THREE.CanvasTexture | null;
  readonly shaftAnisotropy: THREE.CanvasTexture | null;
  readonly ferruleAlbedo: THREE.CanvasTexture;
  readonly ferruleOrm: THREE.CanvasTexture;
  readonly ferruleNormal: THREE.CanvasTexture;
  readonly tipAlbedo: THREE.CanvasTexture;
  readonly tipOrm: THREE.CanvasTexture;
  readonly tipNormal: THREE.CanvasTexture;
  readonly chalkDomeAlbedo: THREE.CanvasTexture;
  readonly chalkDomeOrm: THREE.CanvasTexture;
  readonly chalkDomeNormal: THREE.CanvasTexture;
}

const LIN_LUT_MAX = 16383;
const SRGB_TO_LIN = new Float32Array(256);
const LIN_TO_SRGB = new Uint8Array(LIN_LUT_MAX + 1);
const SIN_LUT_SIZE = 2048;
const SIN_LUT_MASK = SIN_LUT_SIZE - 1;
const SIN_LUT = new Float32Array(SIN_LUT_SIZE);

for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
for (let i = 0; i <= LIN_LUT_MAX; i++) {
  const v = i / LIN_LUT_MAX;
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * (v ** (1 / 2.4)) - 0.055;
  LIN_TO_SRGB[i] = Math.round(Math.max(0, Math.min(1, s)) * 255);
}
for (let i = 0; i < SIN_LUT_SIZE; i++) {
  SIN_LUT[i] = Math.sin((i / SIN_LUT_SIZE) * Math.PI * 2);
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 0x04;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function fastSinTurns(turns: number): number {
  return SIN_LUT[((turns * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];
}

function rgbToLin(rgb: readonly [number, number, number]): [number, number, number] {
  return [SRGB_TO_LIN[rgb[0] & 255], SRGB_TO_LIN[rgb[1] & 255], SRGB_TO_LIN[rgb[2] & 255]];
}

function hexToLin(hex: number): [number, number, number] {
  return [
    SRGB_TO_LIN[(hex >> 16) & 255],
    SRGB_TO_LIN[(hex >> 8) & 255],
    SRGB_TO_LIN[hex & 255],
  ];
}

function linToByte(v: number): number {
  return LIN_TO_SRGB[v <= 0 ? 0 : v >= 1 ? LIN_LUT_MAX : (v * LIN_LUT_MAX + 0.5) | 0];
}

function byte01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0;
}

function packRgba(r: number, g: number, b: number): number {
  return IS_LITTLE_ENDIAN
    ? (0xff000000 | (b << 16) | (g << 8) | r)
    : ((r << 24) | (g << 16) | (b << 8) | 0xff);
}

const LIN_TO_BYTE_SCALE = LIN_LUT_MAX;

const STYLE_SEEDS: Readonly<Record<CueStyleId, number>> = {
  classic: 101,
  maple: 202,
  rosewood: 303,
  carbon: 404,
  ivory: 505,
  imperial: 606,
};

function makeNoise3D(seed: number): Float32Array {
  const rand = makeRng(seed);
  const table = new Float32Array(16 * 16 * 16);
  for (let i = 0; i < table.length; i++) table[i] = rand();
  return table;
}

function sampleNoise3DRow(
  t: Float32Array,
  x: number,
  y: number,
  z0: number,
  z1: number,
  sz: number,
): number {
  const fx = x + 1024;
  const fy = y + 1024;
  const ix = fx | 0;
  const iy = fy | 0;
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const x0 = ix & 15;
  const x1 = (ix + 1) & 15;
  const y0 = (iy & 15) << 4;
  const y1 = ((iy + 1) & 15) << 4;

  const p00 = z0 + y0;
  const p10 = z0 + y1;
  const p01 = z1 + y0;
  const p11 = z1 + y1;

  const a00 = t[p00 + x0] + (t[p00 + x1] - t[p00 + x0]) * sx;
  const a10 = t[p10 + x0] + (t[p10 + x1] - t[p10 + x0]) * sx;
  const a01 = t[p01 + x0] + (t[p01 + x1] - t[p01 + x0]) * sx;
  const a11 = t[p11 + x0] + (t[p11 + x1] - t[p11 + x0]) * sx;

  const b0 = a00 + (a10 - a00) * sy;
  const b1 = a01 + (a11 - a01) * sy;
  return b0 + (b1 - b0) * sz;
}

function prepWarpRow3D(
  noise3D: Float32Array,
  cosPhi: Float32Array,
  sinPhi: Float32Array,
  r: number,
  offX: number,
  offY: number,
  scaleXY: number,
  biasX: number,
  biasY: number,
  zCoord: number,
  out: Float32Array,
  w: number,
): void {
  const fz = zCoord + 1024;
  const iz = fz | 0;
  const tz = fz - iz;
  const sz = tz * tz * (3 - 2 * tz);
  const z0 = (iz & 15) << 8;
  const z1 = ((iz + 1) & 15) << 8;

  const first = sampleNoise3DRow(
    noise3D,
    (r * cosPhi[0] + offX) * scaleXY + biasX,
    (r * sinPhi[0] + offY) * scaleXY + biasY,
    z0,
    z1,
    sz,
  ) - 0.5;
  let prev = first;
  for (let x = 0; x < w; x += 4) {
    const nx = x + 4;
    const next = nx < w
      ? sampleNoise3DRow(
        noise3D,
        (r * cosPhi[nx] + offX) * scaleXY + biasX,
        (r * sinPhi[nx] + offY) * scaleXY + biasY,
        z0,
        z1,
        sz,
      ) - 0.5
      : first;
    const step = (next - prev) * 0.25;
    out[x] = prev;
    out[x + 1] = prev + step;
    out[x + 2] = prev + step * 2;
    out[x + 3] = prev + step * 3;
    prev = next;
  }
}

interface TileNoise2D {
  readonly table: Float32Array;
  readonly colTmp: Float32Array;
  readonly nx: number;
  readonly ny: number;
  readonly xa: Int32Array;
  readonly xb: Int32Array;
  readonly sx: Float32Array;
}

function makeTileNoise2D(seed: number, nx: number, ny: number, w: number): TileNoise2D {
  const rand = makeRng(seed);
  const table = new Float32Array(nx * ny);
  for (let i = 0; i < table.length; i++) table[i] = rand();
  const xa = new Int32Array(w);
  const xb = new Int32Array(w);
  const sx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const fx = (x / w) * nx;
    const x0 = Math.floor(fx);
    const tx = fx - x0;
    xa[x] = x0 % nx;
    xb[x] = (x0 + 1) % nx;
    sx[x] = tx * tx * (3 - 2 * tx);
  }
  return { table, colTmp: new Float32Array(nx), nx, ny, xa, xb, sx };
}

function prepRowNoise2D(n: TileNoise2D, v: number, out: Float32Array, w: number): void {
  const fy = v * n.ny;
  const y0 = Math.floor(fy);
  const ty = fy - y0;
  const sy = ty * ty * (3 - 2 * ty);
  const nx = n.nx;
  const r0 = (((y0 % n.ny) + n.ny) % n.ny) * nx;
  const r1 = ((((y0 + 1) % n.ny) + n.ny) % n.ny) * nx;
  const t = n.table;
  const col = n.colTmp;
  for (let k = 0; k < nx; k++) {
    const a = t[r0 + k];
    col[k] = a + (t[r1 + k] - a) * sy;
  }
  const xa = n.xa;
  const xb = n.xb;
  const sx = n.sx;
  for (let x = 0; x < w; x++) {
    const c0 = col[xa[x]];
    out[x] = c0 + (col[xb[x]] - c0) * sx[x];
  }
}

interface BirdseyeGrid {
  readonly nu: number;
  readonly nv: number;
  readonly cx: Float32Array;
  readonly cy: Float32Array;
  readonly r: Float32Array;
  readonly amp: Float32Array;
}

function makeBirdseyeGrid(seed: number, nu = 16, nv = 72): BirdseyeGrid {
  const rand = makeRng(seed);
  const count = nu * nv;
  const cx = new Float32Array(count);
  const cy = new Float32Array(count);
  const r = new Float32Array(count);
  const amp = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    if (rand() < 0.44) {
      cx[i] = 0.37 + rand() * 0.26;
      cy[i] = 0.37 + rand() * 0.26;
      r[i] = 0.23 + rand() * 0.13;
      amp[i] = 0.55 + rand() * 0.45;
    }
  }
  return { nu, nv, cx, cy, r, amp };
}

interface StyleNoisePack {
  readonly noise3D: Float32Array;
  readonly poreNoise: TileNoise2D;
  readonly fineNoise: TileNoise2D;
  readonly brushNoise: TileNoise2D;
  readonly birdseye: BirdseyeGrid | null;
}

const styleNoiseCache = new Map<string, StyleNoisePack>();

function getStyleNoisePack(styleId: CueStyleId, pattern: CueVisualPattern, w: number): StyleNoisePack {
  const key = `${styleId}:${w}`;
  const cached = styleNoiseCache.get(key);
  if (cached) return cached;
  const seed = STYLE_SEEDS[styleId];
  const pack: StyleNoisePack = {
    noise3D: makeNoise3D(seed + 11),
    poreNoise: makeTileNoise2D(seed + 23, 64, 32, w),
    fineNoise: makeTileNoise2D(seed + 53, 48, 96, w),
    brushNoise: makeTileNoise2D(seed + 71, 12, 256, w),
    birdseye: pattern === 'maple4' ? makeBirdseyeGrid(seed + 89) : null,
  };
  styleNoiseCache.set(key, pack);
  return pack;
}

interface ShaftScratch {
  readonly height: Float32Array;
  readonly coatRowHeight: Float32Array;
  readonly poreRow: Float32Array;
  readonly fineRow: Float32Array;
  readonly brushRow: Float32Array;
  readonly shaftWarpRow: Float32Array;
  readonly buttWarpRow: Float32Array;
}

const scratchCache = new Map<number, ShaftScratch>();

function getShaftScratch(w: number, h: number): ShaftScratch {
  const cached = scratchCache.get(w);
  if (cached && cached.height.length === w * h) return cached;
  const scratch: ShaftScratch = {
    height: new Float32Array(w * h),
    coatRowHeight: new Float32Array(h),
    poreRow: new Float32Array(w),
    fineRow: new Float32Array(w),
    brushRow: new Float32Array(w),
    shaftWarpRow: new Float32Array(w),
    buttWarpRow: new Float32Array(w),
  };
  scratchCache.set(w, scratch);
  return scratch;
}

function heightToNormal(
  height: Float32Array,
  w: number,
  h: number,
  strengthU: number,
  strengthV: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const out32 = new Int32Array(out.buffer);
  const w1 = w - 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const rowUp = (y === 0 ? 0 : y - 1) * w;
    const rowDn = (y === h - 1 ? h - 1 : y + 1) * w;

    {
      const nx = (height[row + w1] - height[row + 1]) * strengthU;
      const ny = (height[rowUp] - height[rowDn]) * strengthV;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      out32[row] = packRgba(
        (127.5 + 127.5 * nx * inv + 0.5) | 0,
        (127.5 - 127.5 * ny * inv + 0.5) | 0,
        (127.5 + 127.5 * inv + 0.5) | 0,
      );
    }
    for (let x = 1; x < w1; x++) {
      const idx = row + x;
      const nx = (height[idx - 1] - height[idx + 1]) * strengthU;
      const ny = (height[rowUp + x] - height[rowDn + x]) * strengthV;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      out32[idx] = packRgba(
        (127.5 + 127.5 * nx * inv + 0.5) | 0,
        (127.5 - 127.5 * ny * inv + 0.5) | 0,
        (127.5 + 127.5 * inv + 0.5) | 0,
      );
    }
    {
      const idx = row + w1;
      const nx = (height[idx - 1] - height[row]) * strengthU;
      const ny = (height[rowUp + w1] - height[rowDn + w1]) * strengthV;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      out32[idx] = packRgba(
        (127.5 + 127.5 * nx * inv + 0.5) | 0,
        (127.5 - 127.5 * ny * inv + 0.5) | 0,
        (127.5 + 127.5 * inv + 0.5) | 0,
      );
    }
  }
  return out;
}

function rowHeightToNormal(
  rowHeight: Float32Array,
  w: number,
  h: number,
  strengthV: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const out32 = new Int32Array(out.buffer);
  const flatPacked = packRgba(128, 128, 255);
  for (let y = 0; y < h; y++) {
    const hUp = rowHeight[y === 0 ? 0 : y - 1];
    const hDn = rowHeight[y === h - 1 ? h - 1 : y + 1];
    const ny = (hUp - hDn) * strengthV;
    let packed = flatPacked;
    if (ny !== 0) {
      const inv = 1 / Math.sqrt(ny * ny + 1);
      packed = packRgba(
        128,
        (127.5 - 127.5 * ny * inv + 0.5) | 0,
        (127.5 + 127.5 * inv + 0.5) | 0,
      );
    }
    const start = y * w;
    out32.fill(packed, start, start + w);
  }
  return out;
}

interface BandRange {
  readonly v0: number;
  readonly v1: number;
}

interface ColorBand extends BandRange {
  readonly color: readonly [number, number, number];
}

interface PatternLayout {
  readonly jointRings: readonly BandRange[];
  readonly buttMetalRings: readonly BandRange[];
  readonly buttBands: readonly ColorBand[];
  readonly nPoints: number;
  readonly splice: number;
  readonly points: number;
}

const BUMPER_V = 0.974;
const RUBBER_DARK_LIN = rgbToLin([36, 37, 40]);
const RUBBER_LIGHT_LIN = rgbToLin([42, 43, 46]);
const COBALT_LIN = rgbToLin([54, 102, 168]);
const CRIMSON_LIN = rgbToLin([176, 30, 44]);
const EBONY_SEP_LIN = rgbToLin([38, 28, 30]);

function getPatternLayout(pattern: CueVisualPattern, visual: CueVisualSpec): PatternLayout {
  switch (pattern) {
    case 'ash4':
      return {
        jointRings: [{ v0: 0.490, v1: 0.500 }],
        buttMetalRings: [],
        buttBands: [],
        nPoints: 4,
        splice: 0.512,
        points: 0.195,
      };
    case 'maple4':
      return {
        jointRings: [{ v0: 0.490, v1: 0.500 }],
        buttMetalRings: [
          { v0: 0.846, v1: 0.854 },
          { v0: 0.880, v1: 0.888 },
          { v0: 0.952, v1: 0.964 },
        ],
        buttBands: [{ v0: 0.854, v1: 0.880, color: COBALT_LIN }],
        nPoints: 4,
        splice: 0.512,
        points: 0.200,
      };
    case 'rosewood4':
      return {
        jointRings: [{ v0: 0.490, v1: 0.500 }],
        buttMetalRings: [
          { v0: 0.842, v1: 0.852 },
          { v0: 0.864, v1: 0.874 },
          { v0: 0.942, v1: 0.951 },
          { v0: 0.958, v1: 0.967 },
        ],
        buttBands: [],
        nPoints: 4,
        splice: 0.510,
        points: 0.205,
      };
    case 'carbon':
      return {
        jointRings: [
          { v0: 0.488, v1: 0.504 },
          { v0: 0.512, v1: 0.518 },
        ],
        buttMetalRings: [
          { v0: 0.880, v1: 0.896 },
          { v0: 0.948, v1: 0.962 },
        ],
        buttBands: [],
        nPoints: 0,
        splice: 0.504,
        points: 0,
      };
    case 'ivory6': {
      const ivoryLin = rgbToLin(visual.veneer);
      return {
        jointRings: [{ v0: 0.490, v1: 0.500 }],
        buttMetalRings: [
          { v0: 0.848, v1: 0.855 },
          { v0: 0.878, v1: 0.885 },
          { v0: 0.944, v1: 0.951 },
        ],
        buttBands: [
          { v0: 0.500, v1: 0.507, color: ivoryLin },
          { v0: 0.855, v1: 0.878, color: ivoryLin },
          { v0: 0.951, v1: 0.971, color: ivoryLin },
        ],
        nPoints: 6,
        splice: 0.514,
        points: 0.205,
      };
    }
    case 'imperial6':
      return {
        jointRings: [{ v0: 0.490, v1: 0.500 }],
        buttMetalRings: [
          { v0: 0.834, v1: 0.844 },
          { v0: 0.856, v1: 0.866 },
          { v0: 0.938, v1: 0.948 },
          { v0: 0.956, v1: 0.966 },
        ],
        buttBands: [{ v0: 0.844, v1: 0.856, color: CRIMSON_LIN }],
        nPoints: 6,
        splice: 0.506,
        points: 0.195,
      };
  }
}

function bandCoverage(v: number, v0: number, v1: number, aa: number): number {
  const half = 0.5 * (v1 - v0);
  const d = Math.abs(v - 0.5 * (v0 + v1)) - half;
  return 1 - smoothstep(-aa, aa, d);
}

function seamPulse(dist: number, width: number): number {
  const t = 1 - Math.abs(dist) / width;
  return t > 0 ? t * t : 0;
}

function encodeAnisoUnit(ux: number, uy: number, mag: number): number {
  return packRgba(
    (127.5 + 127.5 * ux + 0.5) | 0,
    (127.5 + 127.5 * uy + 0.5) | 0,
    byte01(mag),
  );
}

function encodeAnisoNorm(ax: number, ay: number, mag: number): number {
  const len = Math.sqrt(ax * ax + ay * ay);
  if (len > 1e-4) {
    const inv = 1 / len;
    return packRgba(
      (127.5 + 127.5 * ax * inv + 0.5) | 0,
      (127.5 + 127.5 * ay * inv + 0.5) | 0,
      byte01(mag),
    );
  }
  return packRgba(128, 255, byte01(mag));
}

interface TwillCols {
  readonly iu: Int32Array;
  readonly domeU: Float32Array;
  readonly filU: Float32Array;
  readonly edgeMaskU: Float32Array;
  readonly archU0: Float32Array;
  readonly archU1: Float32Array;
  readonly edgeU0: Float32Array;
  readonly edgeU1: Float32Array;
}

interface ColumnTables {
  readonly uArr: Float32Array;
  readonly cosPhi: Float32Array;
  readonly sinPhi: Float32Array;
  readonly tri4: Float32Array;
  readonly tri6: Float32Array;
  readonly phase6: Float32Array;
  readonly twill: TwillCols;
}

const columnTablesCache = new Map<number, ColumnTables>();

function getColumnTables(w: number): ColumnTables {
  const cached = columnTablesCache.get(w);
  if (cached) return cached;

  const uArr = new Float32Array(w);
  const cosPhi = new Float32Array(w);
  const sinPhi = new Float32Array(w);
  const tri4 = new Float32Array(w);
  const tri6 = new Float32Array(w);
  const phase6 = new Float32Array(w);

  const twillU = 24;
  const aaTu = 1.05 * (twillU / w);
  const iu = new Int32Array(w);
  const domeU = new Float32Array(w);
  const filU = new Float32Array(w);
  const edgeMaskU = new Float32Array(w);
  const archU0 = new Float32Array(w);
  const archU1 = new Float32Array(w);
  const edgeU0 = new Float32Array(w);
  const edgeU1 = new Float32Array(w);

  for (let x = 0; x < w; x++) {
    const u = x / w;
    uArr[x] = u;
    const phi = u * Math.PI * 2;
    cosPhi[x] = Math.cos(phi);
    sinPhi[x] = Math.sin(phi);
    const p4 = (u * 4) % 1;
    tri4[x] = Math.abs(p4 - 0.5) * 2;
    const p6 = (u * 6) % 1;
    phase6[x] = p6;
    tri6[x] = Math.abs(p6 - 0.5) * 2;

    const tu = u * twillU;
    const i = Math.floor(tu);
    const f = tu - i;
    iu[x] = i;
    domeU[x] = Math.sin(f * Math.PI);
    filU[x] = 0.5 + 0.5 * Math.sin(f * Math.PI * 10);
    edgeMaskU[x] = smoothstep(0, aaTu * 2.0, 0.5 - Math.abs(f - 0.5));
    archU0[x] = Math.sin(f * 0.5 * Math.PI);
    archU1[x] = Math.sin((f + 1) * 0.5 * Math.PI);
    edgeU0[x] = smoothstep(0, aaTu * 1.5, 1 - Math.abs(f - 1));
    edgeU1[x] = smoothstep(0, aaTu * 1.5, 1 - Math.abs(f));
  }

  const tables: ColumnTables = {
    uArr,
    cosPhi,
    sinPhi,
    tri4,
    tri6,
    phase6,
    twill: { iu, domeU, filU, edgeMaskU, archU0, archU1, edgeU0, edgeU1 },
  };
  columnTablesCache.set(w, tables);
  return tables;
}

interface RowOverlays {
  bumperMask: number;
  metalRingMask: number;
  bandMask: number;
  bandR: number;
  bandG: number;
  bandB: number;
  gripMask: number;
  macroSeam: number;
}

interface ShaftContext {
  readonly w: number;
  readonly h: number;
  readonly visual: CueVisualSpec;
  readonly layout: PatternLayout;
  readonly isAshShaft: boolean;
  readonly buttKind: 0 | 1 | 2;
  readonly aaEdge: number;
  readonly spliceSeamW: number;
  readonly aaDiamond: number;
  readonly twillV: number;
  readonly aaTv: number;
  readonly twillCols: TwillCols;
  readonly birdseye: BirdseyeGrid | null;
  readonly noise3D: Float32Array;
  readonly uArr: Float32Array;
  readonly cosPhi: Float32Array;
  readonly sinPhi: Float32Array;
  readonly preTri: Float32Array;
  readonly preU6: Float32Array;
  readonly poreRow: Float32Array;
  readonly fineRow: Float32Array;
  readonly brushRow: Float32Array;
  readonly shaftWarpRow: Float32Array;
  readonly buttWarpRow: Float32Array;
  readonly shaftBaseLin: readonly [number, number, number];
  readonly shaftGrainLin: readonly [number, number, number];
  readonly buttBaseLin: readonly [number, number, number];
  readonly buttGrainLin: readonly [number, number, number];
  readonly veneerLin: readonly [number, number, number];
  readonly metalLin: readonly [number, number, number];
  readonly chalkLin: readonly [number, number, number];
  readonly albedo32: Int32Array;
  readonly orm32: Int32Array;
  readonly height: Float32Array;
  readonly cc32: Int32Array | null;
  readonly aniso32: Int32Array | null;
}

function fillPureBandRow(
  ctx: ShaftContext,
  rowOff: number,
  bandR: number,
  bandG: number,
  bandB: number,
): void {
  const { w, fineRow, visual, albedo32, orm32, height, cc32, aniso32 } = ctx;
  const buttFin = visual.buttFinish;
  const roughByte = byte01(buttFin.roughness + 0.01);
  const ormPacked = packRgba(255, roughByte, 0);
  if (cc32) cc32.fill(packRgba(byte01(buttFin.clearcoat), byte01(buttFin.clearcoatRoughness), 255), rowOff, rowOff + w);
  if (aniso32) aniso32.fill(packRgba(128, 255, byte01(buttFin.anisotropy)), rowOff, rowOff + w);
  orm32.fill(ormPacked, rowOff, rowOff + w);
  height.fill(0, rowOff, rowOff + w);
  for (let x = 0; x < w; x++) {
    const tone = 0.94 + 0.10 * fineRow[x];
    const r = bandR * tone;
    const g = bandG * tone;
    const b = bandB * tone;
    albedo32[rowOff + x] = packRgba(
      LIN_TO_SRGB[r >= 1 ? LIN_LUT_MAX : (r * LIN_TO_BYTE_SCALE) | 0],
      LIN_TO_SRGB[g >= 1 ? LIN_LUT_MAX : (g * LIN_TO_BYTE_SCALE) | 0],
      LIN_TO_SRGB[b >= 1 ? LIN_LUT_MAX : (b * LIN_TO_BYTE_SCALE) | 0],
    );
  }
}

function fillPureBumperRow(ctx: ShaftContext, rowOff: number): void {
  const { w, fineRow, poreRow, albedo32, orm32, height, cc32, aniso32 } = ctx;
  const dr = RUBBER_LIGHT_LIN[0] - RUBBER_DARK_LIN[0];
  const dg = RUBBER_LIGHT_LIN[1] - RUBBER_DARK_LIN[1];
  const db = RUBBER_LIGHT_LIN[2] - RUBBER_DARK_LIN[2];
  if (cc32) cc32.fill(packRgba(0, 128, 255), rowOff, rowOff + w);
  if (aniso32) aniso32.fill(packRgba(128, 255, 0), rowOff, rowOff + w);
  for (let x = 0; x < w; x++) {
    const pebble = poreRow[x];
    const tRub = 0.55 * fineRow[x] + 0.45 * pebble;
    const idx = rowOff + x;
    albedo32[idx] = packRgba(
      linToByte(RUBBER_DARK_LIN[0] + dr * tRub),
      linToByte(RUBBER_DARK_LIN[1] + dg * tRub),
      linToByte(RUBBER_DARK_LIN[2] + db * tRub),
    );
    orm32[idx] = packRgba(byte01(0.92 + 0.08 * pebble), byte01(0.84 + 0.06 * (1 - pebble)), 0);
    height[idx] = (pebble - 0.5) * 0.14;
  }
}

function fillPureMetalRow(ctx: ShaftContext, rowOff: number): void {
  const { w, uArr, fineRow, brushRow, metalLin, visual, albedo32, orm32, height, cc32, aniso32 } = ctx;
  const mR = metalLin[0];
  const mG = metalLin[1];
  const mB = metalLin[2];
  const mRough = visual.inlayMetal.roughness;
  if (cc32) cc32.fill(packRgba(0, 128, 255), rowOff, rowOff + w);
  if (aniso32) aniso32.fill(packRgba(255, 128, byte01(visual.inlayMetal.anisotropy)), rowOff, rowOff + w);
  for (let x = 0; x < w; x++) {
    const brush = brushRow[x];
    const glint = 0.91 + 0.14 * brush + 0.05 * fastSinTurns(uArr[x] * 3 + fineRow[x] * 0.22);
    const idx = rowOff + x;
    albedo32[idx] = packRgba(linToByte(mR * glint), linToByte(mG * glint), linToByte(mB * glint));
    orm32[idx] = packRgba(byte01(0.94 + 0.06 * brush), byte01(mRough + (brush - 0.5) * 0.05), 255);
    height[idx] = (brush - 0.5) * 0.07;
  }
}

function fillPureGripRow(ctx: ShaftContext, rowOff: number, v: number): void {
  const { w, uArr, fineRow, poreRow, buttBaseLin, buttGrainLin, albedo32, orm32, height, cc32, aniso32 } = ctx;
  const bR = buttBaseLin[0];
  const bG = buttBaseLin[1];
  const bB = buttBaseLin[2];
  const dR = buttGrainLin[0] - bR;
  const dG = buttGrainLin[1] - bG;
  const dB = buttGrainLin[2] - bB;
  const vPhase = v * 110;
  if (cc32) cc32.fill(packRgba(0, 128, 255), rowOff, rowOff + w);
  if (aniso32) aniso32.fill(packRgba(128, 255, 0), rowOff, rowOff + w);
  for (let x = 0; x < w; x++) {
    const uPhase = uArr[x] * 24;
    const knurl = 0.5 + 0.5 * fastSinTurns(uPhase + vPhase) * fastSinTurns(uPhase - vPhase);
    const micro = poreRow[x];
    const tGrip = clamp01(0.35 * fineRow[x] + 0.45 * knurl + 0.2 * micro) * 0.65;
    const idx = rowOff + x;
    albedo32[idx] = packRgba(linToByte(bR + dR * tGrip), linToByte(bG + dG * tGrip), linToByte(bB + dB * tGrip));
    orm32[idx] = packRgba(byte01(0.74 + 0.26 * knurl), byte01(0.78 + 0.10 * (1 - knurl)), 0);
    height[idx] = (knurl - 0.5) * 0.34 + (micro - 0.5) * 0.06;
  }
}

function fillPureCarbonShaftRow(
  ctx: ShaftContext,
  rowOff: number,
  v: number,
  shoulderChalkBase: number,
): void {
  const {
    w, twillV, aaTv, twillCols, fineRow, shaftBaseLin, shaftGrainLin, chalkLin,
    visual, albedo32, orm32, height, cc32, aniso32,
  } = ctx;
  const tv = v * twillV;
  const ivTwill = Math.floor(tv);
  const fvTwill = tv - ivTwill;
  const sR = shaftBaseLin[0];
  const sG = shaftBaseLin[1];
  const sB = shaftBaseLin[2];
  const dR = shaftGrainLin[0] - sR;
  const dG = shaftGrainLin[1] - sG;
  const dB = shaftGrainLin[2] - sB;
  const cR = chalkLin[0];
  const cG = chalkLin[1];
  const cB = chalkLin[2];

  const domeV = Math.sin(fvTwill * Math.PI);
  const filV = 0.5 + 0.5 * Math.sin(fvTwill * Math.PI * 10);
  const edgeMaskV = smoothstep(0, aaTv * 2.0, 0.5 - Math.abs(fvTwill - 0.5));
  const archV0 = Math.sin(fvTwill * 0.5 * Math.PI);
  const archV1 = Math.sin((fvTwill + 1) * 0.5 * Math.PI);
  const edgeV0 = smoothstep(0, aaTv * 1.5, 1 - Math.abs(fvTwill - 1));
  const edgeV1 = smoothstep(0, aaTv * 1.5, 1 - Math.abs(fvTwill));

  const { iu, domeU, filU, edgeMaskU, archU0, archU1, edgeU0, edgeU1 } = twillCols;
  const { roughness: baseRough, clearcoat: baseCc, clearcoatRoughness: baseCcRough, anisotropy: baseAniso } = visual.shaftFinish;
  const hasChalk = shoulderChalkBase > 0.001;

  for (let x = 0; x < w; x++) {
    const phase = (iu[x] + ivTwill) & 3;
    const fine = fineRow[x];
    let domeCross: number;
    let archAlong: number;
    let presence: number;
    let filaments: number;
    let towBias: number;
    let isWarp: boolean;

    if (phase < 2) {
      isWarp = true;
      domeCross = domeU[x];
      archAlong = phase === 0 ? archV0 : archV1;
      presence = edgeMaskU[x] * (phase === 0 ? edgeV0 : edgeV1);
      filaments = filU[x];
      towBias = 1;
    } else {
      isWarp = false;
      domeCross = domeV;
      archAlong = phase === 2 ? archU0[x] : archU1[x];
      presence = edgeMaskV * (phase === 2 ? edgeU0[x] : edgeU1[x]);
      filaments = filV;
      towBias = 0.78;
    }

    const towProfile = domeCross * (0.45 + 0.55 * archAlong);
    const tone = clamp01(presence * towBias * (0.18 + 0.74 * towProfile + 0.08 * filaments));
    let linR = sR + dR * tone;
    let linG = sG + dG * tone;
    let linB = sB + dB * tone;
    const ao = 0.68 + 0.32 * presence * (0.65 + 0.35 * domeCross);
    let rough = baseRough + 0.05 * (1 - towProfile) - 0.03 * presence;
    let cc = baseCc - 0.03 * (1 - presence);
    const ccRough = baseCcRough + 0.02 * (fine - 0.5);

    if (hasChalk) {
      const dust = shoulderChalkBase * (0.35 + 0.65 * (0.5 * (1 - presence) + 0.5 * fine));
      linR += (cR - linR) * dust;
      linG += (cG - linG) * dust;
      linB += (cB - linB) * dust;
      rough += (0.90 - rough) * dust;
      cc *= 1 - dust;
    }

    const idx = rowOff + x;
    height[idx] = presence * (0.58 * towProfile + 0.06 * filaments) - 0.14 * (1 - presence);
    albedo32[idx] = packRgba(linToByte(linR), linToByte(linG), linToByte(linB));
    orm32[idx] = packRgba(byte01(ao), byte01(rough), 0);
    if (cc32 && aniso32) {
      cc32[idx] = packRgba(byte01(cc), byte01(ccRough), 255);
      const aMag = byte01(baseAniso * (0.72 + 0.28 * presence));
      aniso32[idx] = isWarp ? packRgba(128, 255, aMag) : packRgba(255, 128, aMag);
    }
  }
}

function fillPureAshShaftRow(
  ctx: ShaftContext,
  rowOff: number,
  r: number,
  z: number,
  bridgeZone: number,
  shoulderChalkBase: number,
): void {
  const {
    w, cosPhi, sinPhi, noise3D, poreRow, fineRow, shaftWarpRow,
    shaftBaseLin, shaftGrainLin, chalkLin, visual, albedo32, orm32, height, cc32, aniso32,
  } = ctx;
  const offX = 0.036 + 0.016 * z;
  const offY = 0.006 + 0.003 * z;
  prepWarpRow3D(noise3D, cosPhi, sinPhi, r, offX, offY, 38, 0, 0, z * 4.2, shaftWarpRow, w);
  const c0 = r * r + offX * offX + offY * offY;
  const cx = 2 * r * offX;
  const cy = 2 * r * offY;

  const sR = shaftBaseLin[0];
  const sG = shaftBaseLin[1];
  const sB = shaftBaseLin[2];
  const dR = shaftGrainLin[0] - sR;
  const dG = shaftGrainLin[1] - sG;
  const dB = shaftGrainLin[2] - sB;
  const cR = chalkLin[0];
  const cG = chalkLin[1];
  const cB = chalkLin[2];

  const burnish = 1 - 0.03 * bridgeZone;
  const roughBase = visual.shaftFinish.roughness - 0.035 * bridgeZone;
  const ccBase = visual.shaftFinish.clearcoat - 0.04 * bridgeZone;
  const ccRoughBase = visual.shaftFinish.clearcoatRoughness;
  const anisoByte = byte01(visual.shaftFinish.anisotropy);
  const hasChalk = shoulderChalkBase > 0.001;

  for (let x = 0; x < w; x++) {
    const dist = Math.sqrt(c0 + cx * cosPhi[x] + cy * sinPhi[x]);
    const fine = fineRow[x];
    const warp = shaftWarpRow[x];
    const ringPhase = dist * 520 + warp * 1.15 + (fine - 0.5) * 0.24;
    const frac = ringPhase - (ringPhase | 0);
    let ew = 0;
    if (frac < 0.36) {
      if (frac < 0.08) {
        const t = frac * 12.5;
        ew = t * t * (3 - 2 * t);
      } else if (frac <= 0.18) {
        ew = 1;
      } else {
        const t = (frac - 0.18) * 5.5556;
        ew = 1 - t * t * (3 - 2 * t);
      }
    }
    const latewood = 0.5 + 0.5 * SIN_LUT[((ringPhase * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];
    let openPore = 0;
    if (ew > 0) {
      const p = (poreRow[x] - 0.40) * 2.5;
      if (p > 0) {
        openPore = p >= 1 ? ew : ew * p * p * (3 - 2 * p);
      }
    }

    let grainT = 0.14 * (1 - latewood) + 0.52 * ew + 0.42 * openPore + 0.10 * fine;
    if (grainT > 1) grainT = 1;
    const factor = (1 - 0.22 * openPore) * burnish;
    let linR = (sR + dR * grainT) * factor;
    let linG = (sG + dG * grainT) * factor;
    let linB = (sB + dB * grainT) * factor;
    const ao = 1 - 0.20 * openPore - 0.05 * ew;
    let rough = roughBase + 0.07 * openPore + (fine - 0.5) * 0.03;
    let cc = ccBase - 0.04 * openPore;
    const ccRough = ccRoughBase + 0.04 * openPore + (fine - 0.5) * 0.03;

    if (hasChalk) {
      const dust = shoulderChalkBase * (0.40 + 0.60 * (0.55 * openPore + 0.45 * fine));
      linR += (cR - linR) * dust;
      linG += (cG - linG) * dust;
      linB += (cB - linB) * dust;
      rough += (0.90 - rough) * dust;
      cc *= 1 - dust;
    }

    const idx = rowOff + x;
    height[idx] = 0.14 * latewood - 0.42 * openPore - 0.08 * ew;
    albedo32[idx] = packRgba(
      LIN_TO_SRGB[(linR * LIN_TO_BYTE_SCALE) | 0],
      LIN_TO_SRGB[(linG * LIN_TO_BYTE_SCALE) | 0],
      LIN_TO_SRGB[(linB * LIN_TO_BYTE_SCALE) | 0],
    );
    orm32[idx] = packRgba(
      (ao * 255 + 0.5) | 0,
      (rough * 255 + 0.5) | 0,
      0,
    );
    if (cc32 && aniso32) {
      cc32[idx] = packRgba(
        cc <= 0 ? 0 : (cc * 255 + 0.5) | 0,
        (ccRough * 255 + 0.5) | 0,
        255,
      );
      let d = 0.14 * sinPhi[x] * (0.4 + ew) + 0.09 * warp;
      if (d < -0.34) d = -0.34;
      else if (d > 0.34) d = 0.34;
      const d2 = d * d;
      aniso32[idx] = packRgba(
        (128 + 127.5 * d * (1 - d2 * 0.1667)) | 0,
        (128 + 127.5 * (1 - d2 * 0.5)) | 0,
        anisoByte,
      );
    }
  }
}

function fillPureMapleShaftRow(
  ctx: ShaftContext,
  rowOff: number,
  v: number,
  r: number,
  z: number,
  bridgeZone: number,
  shoulderChalkBase: number,
): void {
  const {
    w, uArr, cosPhi, sinPhi, noise3D, poreRow, fineRow, shaftWarpRow, birdseye,
    shaftBaseLin, shaftGrainLin, chalkLin, visual, albedo32, orm32, height, cc32, aniso32,
  } = ctx;
  const offX = 0.036 + 0.016 * z;
  const offY = 0.006 + 0.003 * z;
  prepWarpRow3D(noise3D, cosPhi, sinPhi, r, offX, offY, 38, 0, 0, z * 4.2, shaftWarpRow, w);
  const c0 = r * r + offX * offX + offY * offY;
  const cx = 2 * r * offX;
  const cy = 2 * r * offY;

  const sR = shaftBaseLin[0];
  const sG = shaftBaseLin[1];
  const sB = shaftBaseLin[2];
  const dR = shaftGrainLin[0] - sR;
  const dG = shaftGrainLin[1] - sG;
  const dB = shaftGrainLin[2] - sB;
  const cR = chalkLin[0];
  const cG = chalkLin[1];
  const cB = chalkLin[2];

  const burnish = 1 - 0.025 * bridgeZone;
  const roughBase = visual.shaftFinish.roughness - 0.035 * bridgeZone;
  const ccBase = visual.shaftFinish.clearcoat - 0.035 * bridgeZone;
  const ccRoughBase = visual.shaftFinish.clearcoatRoughness;
  const anisoByte = byte01(visual.shaftFinish.anisotropy);
  const hasChalk = shoulderChalkBase > 0.001;
  const curlBase = v * 12.4;

  let eyeRowIdx = 0;
  let eyeFv = 0;
  let eyeStagger = 0;
  let eyeNu = 0;
  if (birdseye) {
    eyeNu = birdseye.nu;
    const gv = v * birdseye.nv;
    const ivEye = Math.min(birdseye.nv - 1, Math.floor(gv));
    eyeRowIdx = ivEye * eyeNu;
    eyeFv = gv - ivEye;
    eyeStagger = (ivEye & 1) ? 0.5 : 0;
  }

  for (let x = 0; x < w; x++) {
    const dist = Math.sqrt(c0 + cx * cosPhi[x] + cy * sinPhi[x]);
    const fine = fineRow[x];
    const warp = shaftWarpRow[x];
    const ring = 0.5 + 0.5 * SIN_LUT[(((dist * 430 + warp * 0.9 + (fine - 0.5) * 0.18) * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];
    const curl = SIN_LUT[(((curlBase + warp * 0.82 + sinPhi[x] * 0.12) * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];

    let eyeHalo = 0;
    let eyePip = 0;
    let eyeDeflect = 0;
    if (birdseye) {
      const gu = (uArr[x] * eyeNu + eyeStagger) % eyeNu;
      const iu = gu | 0;
      const cell = eyeRowIdx + iu;
      const amp = birdseye.amp[cell];
      if (amp > 0) {
        const du = gu - iu - birdseye.cx[cell];
        const dvEye = eyeFv - birdseye.cy[cell];
        const rad = birdseye.r[cell];
        const d2 = du * du + dvEye * dvEye;
        if (d2 < rad * rad) {
          const dn = Math.sqrt(d2) / rad;
          let env = 1 - dn * dn;
          env *= env;
          const hr = 1 - Math.abs(dn - 0.55) * 2.5;
          if (hr > 0) eyeHalo = hr * hr * env * amp;
          const pr = 1 - dn * 2.6;
          if (pr > 0) eyePip = pr * pr * amp;
          eyeDeflect = (du / (dn * rad + 0.08)) * env * amp * 0.34;
        }
      }
    }

    let tightPore = 0;
    const tp = (poreRow[x] - 0.68) * 4.1667;
    if (tp > 0) tightPore = (tp >= 1 ? 1 : tp * tp * (3 - 2 * tp)) * 0.28;

    let grainT = 0.28 * ring + 0.18 * fine + 0.12 * (0.5 + 0.5 * curl) + 0.55 * eyeHalo - 0.28 * eyePip;
    if (grainT < 0) grainT = 0;
    else if (grainT > 1) grainT = 1;
    const shimmer = (1 + 0.035 * curl + 0.06 * eyePip - 0.08 * eyeHalo) * burnish;
    let linR = (sR + dR * grainT) * shimmer;
    let linG = (sG + dG * grainT) * shimmer;
    let linB = (sB + dB * grainT) * shimmer;
    const ao = 1 - 0.08 * tightPore - 0.14 * eyeHalo;
    let rough = roughBase + 0.03 * tightPore + (fine - 0.5) * 0.025;
    let cc = ccBase;
    const ccRough = ccRoughBase + (fine - 0.5) * 0.025;

    if (hasChalk) {
      const dust = shoulderChalkBase * (0.40 + 0.60 * (0.55 * tightPore + 0.45 * fine));
      linR += (cR - linR) * dust;
      linG += (cG - linG) * dust;
      linB += (cB - linB) * dust;
      rough += (0.90 - rough) * dust;
      cc *= 1 - dust;
    }

    const idx = rowOff + x;
    height[idx] = 0.07 * ring + 0.05 * curl - 0.18 * eyeHalo + 0.08 * eyePip - 0.12 * tightPore;
    albedo32[idx] = packRgba(
      LIN_TO_SRGB[linR >= 1 ? LIN_LUT_MAX : (linR * LIN_TO_BYTE_SCALE) | 0],
      LIN_TO_SRGB[linG >= 1 ? LIN_LUT_MAX : (linG * LIN_TO_BYTE_SCALE) | 0],
      LIN_TO_SRGB[linB >= 1 ? LIN_LUT_MAX : (linB * LIN_TO_BYTE_SCALE) | 0],
    );
    orm32[idx] = packRgba(
      (ao * 255 + 0.5) | 0,
      (rough * 255 + 0.5) | 0,
      0,
    );
    if (cc32 && aniso32) {
      cc32[idx] = packRgba(
        cc <= 0 ? 0 : (cc * 255 + 0.5) | 0,
        (ccRough * 255 + 0.5) | 0,
        255,
      );
      let d = 0.16 * curl + 0.08 * warp + eyeDeflect;
      if (d < -0.38) d = -0.38;
      else if (d > 0.38) d = 0.38;
      const d2 = d * d;
      aniso32[idx] = packRgba(
        (128 + 127.5 * d * (1 - d2 * 0.1667)) | 0,
        (128 + 127.5 * (1 - d2 * 0.5)) | 0,
        anisoByte,
      );
    }
  }
}

function fillPureWoodButtRow(ctx: ShaftContext, rowOff: number, r: number, z: number): void {
  const {
    w, buttKind, uArr, cosPhi, sinPhi, noise3D, poreRow, fineRow, buttWarpRow,
    buttBaseLin, buttGrainLin, visual, albedo32, orm32, height, cc32, aniso32,
  } = ctx;
  const offX = -0.028 + 0.011 * z;
  const offY = 0.014 - 0.004 * z;
  prepWarpRow3D(noise3D, cosPhi, sinPhi, r, offX, offY, 32, 5.1, 2.7, z * 3.8 + 1.9, buttWarpRow, w);
  const c0 = r * r + offX * offX + offY * offY;
  const cx = 2 * r * offX;
  const cy = 2 * r * offY;

  const bR = buttBaseLin[0];
  const bG = buttBaseLin[1];
  const bB = buttBaseLin[2];
  const dR = buttGrainLin[0] - bR;
  const dG = buttGrainLin[1] - bG;
  const dB = buttGrainLin[2] - bB;

  const buttFin = visual.buttFinish;
  const roughBase = buttFin.roughness;
  const anisoByte = byte01(buttFin.anisotropy);
  if (cc32) cc32.fill(packRgba(byte01(buttFin.clearcoat), byte01(buttFin.clearcoatRoughness), 255), rowOff, rowOff + w);

  for (let x = 0; x < w; x++) {
    const dist = Math.sqrt(c0 + cx * cosPhi[x] + cy * sinPhi[x]);
    const fine = fineRow[x];
    const pore = poreRow[x];
    const bwarp = buttWarpRow[x];
    const bRing = 0.5 + 0.5 * SIN_LUT[(((dist * 380 + bwarp * 1.4) * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];

    let tButt: number;
    let dark: number;
    let ao: number;
    let rough: number;
    let hVal: number;
    let d: number;

    if (buttKind === 2) {
      const streak = 0.5 + 0.5 * SIN_LUT[(((dist * 290 + bwarp * 2.1 + uArr[x] * 3) * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];
      const ms = (streak - 0.10) * 5.5556;
      const mineral = ms <= 0 ? 1 : ms >= 1 ? 0 : 1 - ms * ms * (3 - 2 * ms);
      const op = (pore - 0.54) * 3.125;
      const openPore = op <= 0 ? 0 : op >= 1 ? 1 : op * op * (3 - 2 * op);
      tButt = 0.30 * bRing + 0.50 * streak + 0.20 * fine;
      dark = 1 - 0.42 * mineral - 0.14 * openPore;
      ao = 1 - 0.16 * openPore;
      rough = roughBase + 0.03 * openPore + (fine - 0.5) * 0.02;
      hVal = 0.08 * bRing - 0.26 * openPore;
      d = 0.12 * bwarp + 0.08 * sinPhi[x];
      if (d < -0.28) d = -0.28;
      else if (d > 0.28) d = 0.28;
    } else if (buttKind === 1) {
      const op = (pore - 0.58) * 3.3333;
      const openPore = op <= 0 ? 0 : op >= 1 ? 1 : op * op * (3 - 2 * op);
      tButt = 0.45 * bRing + 0.35 * fine + 0.20 * pore;
      dark = 1 - 0.16 * openPore;
      ao = 1 - 0.14 * openPore;
      rough = roughBase + 0.025 * openPore + (fine - 0.5) * 0.02;
      hVal = 0.09 * bRing - 0.22 * openPore;
      d = 0.14 * bwarp;
      if (d < -0.28) d = -0.28;
      else if (d > 0.28) d = 0.28;
    } else {
      const op = (pore - 0.64) * 3.846;
      const tightPore = op <= 0 ? 0 : op >= 1 ? 1 : op * op * (3 - 2 * op);
      tButt = 0.42 * bRing + 0.38 * fine + 0.20 * pore;
      dark = 1 - 0.10 * tightPore;
      ao = 1 - 0.10 * tightPore;
      rough = roughBase + 0.02 * tightPore + (fine - 0.5) * 0.02;
      hVal = 0.06 * bRing - 0.14 * tightPore;
      d = 0.10 * bwarp;
      if (d < -0.24) d = -0.24;
      else if (d > 0.24) d = 0.24;
    }

    const linR = (bR + dR * tButt) * dark;
    const linG = (bG + dG * tButt) * dark;
    const linB = (bB + dB * tButt) * dark;
    const idx = rowOff + x;
    height[idx] = hVal;
    albedo32[idx] = packRgba(
      LIN_TO_SRGB[linR >= 1 ? LIN_LUT_MAX : (linR * LIN_TO_BYTE_SCALE) | 0],
      LIN_TO_SRGB[linG >= 1 ? LIN_LUT_MAX : (linG * LIN_TO_BYTE_SCALE) | 0],
      LIN_TO_SRGB[linB >= 1 ? LIN_LUT_MAX : (linB * LIN_TO_BYTE_SCALE) | 0],
    );
    orm32[idx] = packRgba(
      (ao * 255 + 0.5) | 0,
      (rough * 255 + 0.5) | 0,
      0,
    );
    if (aniso32) {
      const d2 = d * d;
      aniso32[idx] = packRgba(
        (128 + 127.5 * d * (1 - d2 * 0.1667)) | 0,
        (128 + 127.5 * (1 - d2 * 0.5)) | 0,
        anisoByte,
      );
    }
  }
}

function fillCompositeCarbonRow(
  ctx: ShaftContext,
  rowOff: number,
  v: number,
  ov: RowOverlays,
): void {
  const {
    w, twillV, aaTv, twillCols, uArr, fineRow, poreRow, brushRow,
    shaftBaseLin, shaftGrainLin, buttBaseLin, buttGrainLin, metalLin,
    visual, albedo32, orm32, height, cc32, aniso32,
  } = ctx;
  const shaftFin = visual.shaftFinish;
  const buttFin = visual.buttFinish;
  const metalSpec = visual.inlayMetal;
  const isButt = v > 0.496;
  const tv = v * twillV;
  const ivTwill = Math.floor(tv);
  const fvTwill = tv - ivTwill;
  const domeV = isButt ? 0 : Math.sin(fvTwill * Math.PI);
  const filV = isButt ? 0 : 0.5 + 0.5 * Math.sin(fvTwill * Math.PI * 10);
  const edgeMaskV = isButt ? 0 : smoothstep(0, aaTv * 2.0, 0.5 - Math.abs(fvTwill - 0.5));
  const archV0 = isButt ? 0 : Math.sin(fvTwill * 0.5 * Math.PI);
  const archV1 = isButt ? 0 : Math.sin((fvTwill + 1) * 0.5 * Math.PI);
  const edgeV0 = isButt ? 0 : smoothstep(0, aaTv * 1.5, 1 - Math.abs(fvTwill - 1));
  const edgeV1 = isButt ? 0 : smoothstep(0, aaTv * 1.5, 1 - Math.abs(fvTwill));
  const vPhase = v * 110;

  for (let x = 0; x < w; x++) {
    const idx = rowOff + x;
    const u = uArr[x];
    const fine = fineRow[x];
    const pore = poreRow[x];

    let linR: number;
    let linG: number;
    let linB: number;
    let ao: number;
    let rough: number;
    let metal = 0;
    let cc: number;
    let ccRough: number;
    let hVal: number;
    let ax = 0;
    let ay = 1;
    let anisoMag: number;

    if (!isButt) {
      const phase = (twillCols.iu[x] + ivTwill) & 3;
      let domeCross: number;
      let archAlong: number;
      let presence: number;
      let filaments: number;
      let towBias: number;
      if (phase < 2) {
        domeCross = twillCols.domeU[x];
        archAlong = phase === 0 ? archV0 : archV1;
        presence = twillCols.edgeMaskU[x] * (phase === 0 ? edgeV0 : edgeV1);
        filaments = twillCols.filU[x];
        towBias = 1;
      } else {
        domeCross = domeV;
        archAlong = phase === 2 ? twillCols.archU0[x] : twillCols.archU1[x];
        presence = edgeMaskV * (phase === 2 ? twillCols.edgeU0[x] : twillCols.edgeU1[x]);
        filaments = filV;
        towBias = 0.78;
        ax = 1;
        ay = 0;
      }
      const towProfile = domeCross * (0.45 + 0.55 * archAlong);
      const tone = clamp01(presence * towBias * (0.18 + 0.74 * towProfile + 0.08 * filaments));
      linR = shaftBaseLin[0] + (shaftGrainLin[0] - shaftBaseLin[0]) * tone;
      linG = shaftBaseLin[1] + (shaftGrainLin[1] - shaftBaseLin[1]) * tone;
      linB = shaftBaseLin[2] + (shaftGrainLin[2] - shaftBaseLin[2]) * tone;
      ao = 0.68 + 0.32 * presence * (0.65 + 0.35 * domeCross);
      rough = clamp01(shaftFin.roughness + 0.05 * (1 - towProfile) - 0.03 * presence);
      cc = clamp01(shaftFin.clearcoat - 0.03 * (1 - presence));
      ccRough = clamp01(shaftFin.clearcoatRoughness + 0.02 * (fine - 0.5));
      hVal = presence * (0.58 * towProfile + 0.06 * filaments) - 0.14 * (1 - presence);
      anisoMag = shaftFin.anisotropy * (0.72 + 0.28 * presence);
    } else {
      const weave = 0.5 + 0.5 * fastSinTurns(u * 24 + fine * 0.4);
      const tButt = clamp01(0.55 * pore + 0.25 * fine + 0.20 * weave);
      linR = buttBaseLin[0] + (buttGrainLin[0] - buttBaseLin[0]) * tButt;
      linG = buttBaseLin[1] + (buttGrainLin[1] - buttBaseLin[1]) * tButt;
      linB = buttBaseLin[2] + (buttGrainLin[2] - buttBaseLin[2]) * tButt;
      ao = 0.92 + 0.08 * tButt;
      rough = clamp01(buttFin.roughness + (fine - 0.5) * 0.03);
      cc = buttFin.clearcoat;
      ccRough = buttFin.clearcoatRoughness;
      hVal = (weave - 0.5) * 0.06;
      anisoMag = buttFin.anisotropy;
    }

    if (ov.gripMask > 0) {
      const m = ov.gripMask;
      const uPhase = u * 24;
      const knurl = 0.5 + 0.5 * fastSinTurns(uPhase + vPhase) * fastSinTurns(uPhase - vPhase);
      const tGrip = clamp01(0.35 * fine + 0.45 * knurl + 0.2 * pore) * 0.65;
      linR += (buttBaseLin[0] + (buttGrainLin[0] - buttBaseLin[0]) * tGrip - linR) * m;
      linG += (buttBaseLin[1] + (buttGrainLin[1] - buttBaseLin[1]) * tGrip - linG) * m;
      linB += (buttBaseLin[2] + (buttGrainLin[2] - buttBaseLin[2]) * tGrip - linB) * m;
      ao += (0.74 + 0.26 * knurl - ao) * m;
      rough += (0.78 + 0.10 * (1 - knurl) - rough) * m;
      cc *= 1 - m;
      ccRough += (0.5 - ccRough) * m;
      hVal += ((knurl - 0.5) * 0.34 + (pore - 0.5) * 0.06 - hVal) * m;
      ax += (0 - ax) * m;
      ay += (1 - ay) * m;
      anisoMag *= 1 - m;
    }
    if (ov.metalRingMask > 0) {
      const m = ov.metalRingMask;
      const brush = brushRow[x];
      const glint = 0.91 + 0.14 * brush + 0.05 * fastSinTurns(u * 3 + fine * 0.22);
      linR += (metalLin[0] * glint - linR) * m;
      linG += (metalLin[1] * glint - linG) * m;
      linB += (metalLin[2] * glint - linB) * m;
      ao += (0.94 + 0.06 * brush - ao) * m;
      rough += (clamp01(metalSpec.roughness + (brush - 0.5) * 0.05) - rough) * m;
      metal += (1 - metal) * m;
      cc *= 1 - m;
      ccRough += (0.5 - ccRough) * m;
      hVal += ((brush - 0.5) * 0.07 - hVal) * m;
      ax += (1 - ax) * m;
      ay += (0 - ay) * m;
      anisoMag += (metalSpec.anisotropy - anisoMag) * m;
    }
    if (ov.bumperMask > 0) {
      const m = ov.bumperMask;
      const tRub = 0.55 * fine + 0.45 * pore;
      linR += (RUBBER_DARK_LIN[0] + (RUBBER_LIGHT_LIN[0] - RUBBER_DARK_LIN[0]) * tRub - linR) * m;
      linG += (RUBBER_DARK_LIN[1] + (RUBBER_LIGHT_LIN[1] - RUBBER_DARK_LIN[1]) * tRub - linG) * m;
      linB += (RUBBER_DARK_LIN[2] + (RUBBER_LIGHT_LIN[2] - RUBBER_DARK_LIN[2]) * tRub - linB) * m;
      ao += (0.92 + 0.08 * pore - ao) * m;
      rough += (0.84 + 0.06 * (1 - pore) - rough) * m;
      metal *= 1 - m;
      cc *= 1 - m;
      ccRough += (0.5 - ccRough) * m;
      hVal += ((pore - 0.5) * 0.14 - hVal) * m;
      ax += (0 - ax) * m;
      ay += (1 - ay) * m;
      anisoMag *= 1 - m;
    }
    if (ov.macroSeam > 0) {
      const s = ov.macroSeam;
      hVal -= 0.42 * s;
      ao *= 1 - 0.36 * s;
      const dark = 1 - 0.32 * s;
      linR *= dark;
      linG *= dark;
      linB *= dark;
    }

    height[idx] = hVal;
    albedo32[idx] = packRgba(linToByte(linR), linToByte(linG), linToByte(linB));
    orm32[idx] = packRgba(byte01(ao), byte01(rough), byte01(metal));
    if (cc32 && aniso32) {
      cc32[idx] = packRgba(byte01(cc), byte01(ccRough), 255);
      aniso32[idx] = encodeAnisoNorm(ax, ay, anisoMag);
    }
  }
}

interface SampleState {
  linR: number;
  linG: number;
  linB: number;
  ao: number;
  rough: number;
  metal: number;
  cc: number;
  ccRough: number;
  hVal: number;
  ax: number;
  ay: number;
  anisoMag: number;
}

const SAMPLE_TMP: SampleState = {
  linR: 0, linG: 0, linB: 0, ao: 1, rough: 0.3, metal: 0,
  cc: 0, ccRough: 0.5, hVal: 0, ax: 0, ay: 1, anisoMag: 0,
};

function evalWoodShaftPixel(
  ctx: ShaftContext,
  x: number,
  v: number,
  r: number,
  sOffX: number,
  sOffY: number,
  eyeRowIdx: number,
  eyeFv: number,
  eyeStagger: number,
  out: SampleState,
): void {
  const { cosPhi, sinPhi, shaftWarpRow, fineRow, poreRow, shaftBaseLin, shaftGrainLin, visual, birdseye, uArr } = ctx;
  const wx = r * cosPhi[x] + sOffX;
  const wy = r * sinPhi[x] + sOffY;
  const dist = Math.sqrt(wx * wx + wy * wy);
  const fine = fineRow[x];
  const pore = poreRow[x];
  const warp = shaftWarpRow[x];
  const fin = visual.shaftFinish;

  if (ctx.isAshShaft) {
    const ringPhase = dist * 520 + warp * 1.15 + (fine - 0.5) * 0.24;
    const frac = ringPhase - (ringPhase | 0);
    const ew = smoothstep(0.0, 0.08, frac) * (1 - smoothstep(0.18, 0.36, frac));
    const latewood = 0.5 + 0.5 * fastSinTurns(ringPhase);
    const openPore = ew * smoothstep(0.40, 0.80, pore);
    const grainT = clamp01(0.14 * (1 - latewood) + 0.52 * ew + 0.42 * openPore + 0.10 * fine);
    const dark = 1 - 0.22 * openPore;
    out.linR = (shaftBaseLin[0] + (shaftGrainLin[0] - shaftBaseLin[0]) * grainT) * dark;
    out.linG = (shaftBaseLin[1] + (shaftGrainLin[1] - shaftBaseLin[1]) * grainT) * dark;
    out.linB = (shaftBaseLin[2] + (shaftGrainLin[2] - shaftBaseLin[2]) * grainT) * dark;
    out.ao = 1 - 0.20 * openPore - 0.05 * ew;
    out.rough = clamp01(fin.roughness + 0.07 * openPore + (fine - 0.5) * 0.03);
    out.cc = clamp01(fin.clearcoat - 0.04 * openPore);
    out.ccRough = clamp01(fin.clearcoatRoughness + 0.04 * openPore + (fine - 0.5) * 0.03);
    out.hVal = 0.14 * latewood - 0.42 * openPore - 0.08 * ew;
    const d = Math.max(-0.34, Math.min(0.34, 0.14 * sinPhi[x] * (0.4 + ew) + 0.09 * warp));
    const d2 = d * d;
    out.ax = d * (1 - d2 * 0.1667);
    out.ay = 1 - d2 * 0.5;
  } else {
    const ring = 0.5 + 0.5 * fastSinTurns(dist * 430 + warp * 0.9 + (fine - 0.5) * 0.18);
    const curl = fastSinTurns(v * 12.4 + warp * 0.82 + sinPhi[x] * 0.12);
    let eyeHalo = 0;
    let eyePip = 0;
    let eyeDeflect = 0;
    if (birdseye) {
      const gu = (uArr[x] * birdseye.nu + eyeStagger) % birdseye.nu;
      const iu = gu | 0;
      const cell = eyeRowIdx + iu;
      const amp = birdseye.amp[cell];
      if (amp > 0) {
        const du = gu - iu - birdseye.cx[cell];
        const dvEye = eyeFv - birdseye.cy[cell];
        const rad = birdseye.r[cell];
        const d2 = du * du + dvEye * dvEye;
        if (d2 < rad * rad) {
          const dn = Math.sqrt(d2) / rad;
          let env = 1 - dn * dn;
          env *= env;
          const hr = 1 - Math.abs(dn - 0.55) * 2.5;
          if (hr > 0) eyeHalo = hr * hr * env * amp;
          const pr = 1 - dn * 2.6;
          if (pr > 0) eyePip = pr * pr * amp;
          eyeDeflect = (du / (dn * rad + 0.08)) * env * amp * 0.34;
        }
      }
    }
    const tightPore = smoothstep(0.68, 0.92, pore) * 0.28;
    const grainT = clamp01(0.28 * ring + 0.18 * fine + 0.12 * (0.5 + 0.5 * curl) + 0.55 * eyeHalo - 0.28 * eyePip);
    const shimmer = 1 + 0.035 * curl + 0.06 * eyePip - 0.08 * eyeHalo;
    out.linR = (shaftBaseLin[0] + (shaftGrainLin[0] - shaftBaseLin[0]) * grainT) * shimmer;
    out.linG = (shaftBaseLin[1] + (shaftGrainLin[1] - shaftBaseLin[1]) * grainT) * shimmer;
    out.linB = (shaftBaseLin[2] + (shaftGrainLin[2] - shaftBaseLin[2]) * grainT) * shimmer;
    out.ao = 1 - 0.08 * tightPore - 0.14 * eyeHalo;
    out.rough = clamp01(fin.roughness + 0.03 * tightPore + (fine - 0.5) * 0.025);
    out.cc = fin.clearcoat;
    out.ccRough = clamp01(fin.clearcoatRoughness + (fine - 0.5) * 0.025);
    out.hVal = 0.07 * ring + 0.05 * curl - 0.18 * eyeHalo + 0.08 * eyePip - 0.12 * tightPore;
    const d = Math.max(-0.38, Math.min(0.38, 0.16 * curl + 0.08 * warp + eyeDeflect));
    const d2 = d * d;
    out.ax = d * (1 - d2 * 0.1667);
    out.ay = 1 - d2 * 0.5;
  }
  out.metal = 0;
  out.anisoMag = fin.anisotropy;
}

function evalWoodButtPixel(
  ctx: ShaftContext,
  x: number,
  r: number,
  bOffX: number,
  bOffY: number,
  out: SampleState,
): void {
  const { cosPhi, sinPhi, uArr, buttWarpRow, fineRow, poreRow, buttBaseLin, buttGrainLin, visual, buttKind } = ctx;
  const bwx = r * cosPhi[x] + bOffX;
  const bwy = r * sinPhi[x] + bOffY;
  const bdist = Math.sqrt(bwx * bwx + bwy * bwy);
  const fine = fineRow[x];
  const pore = poreRow[x];
  const bwarp = buttWarpRow[x];
  const bRing = 0.5 + 0.5 * fastSinTurns(bdist * 380 + bwarp * 1.4);
  const fin = visual.buttFinish;

  let tButt: number;
  let dark: number;
  let d: number;

  if (buttKind === 2) {
    const streak = 0.5 + 0.5 * fastSinTurns(bdist * 290 + bwarp * 2.1 + uArr[x] * 3);
    const mineral = 1 - smoothstep(0.10, 0.28, streak);
    const openPore = smoothstep(0.54, 0.86, pore);
    tButt = clamp01(0.30 * bRing + 0.50 * streak + 0.20 * fine);
    dark = 1 - 0.42 * mineral - 0.14 * openPore;
    out.ao = 1 - 0.16 * openPore;
    out.rough = clamp01(fin.roughness + 0.03 * openPore + (fine - 0.5) * 0.02);
    out.hVal = 0.08 * bRing - 0.26 * openPore;
    d = Math.max(-0.28, Math.min(0.28, 0.12 * bwarp + 0.08 * sinPhi[x]));
  } else if (buttKind === 1) {
    const openPore = smoothstep(0.58, 0.88, pore);
    tButt = clamp01(0.45 * bRing + 0.35 * fine + 0.20 * pore);
    dark = 1 - 0.16 * openPore;
    out.ao = 1 - 0.14 * openPore;
    out.rough = clamp01(fin.roughness + 0.025 * openPore + (fine - 0.5) * 0.02);
    out.hVal = 0.09 * bRing - 0.22 * openPore;
    d = Math.max(-0.28, Math.min(0.28, 0.14 * bwarp));
  } else {
    const tightPore = smoothstep(0.64, 0.90, pore);
    tButt = clamp01(0.42 * bRing + 0.38 * fine + 0.20 * pore);
    dark = 1 - 0.10 * tightPore;
    out.ao = 1 - 0.10 * tightPore;
    out.rough = clamp01(fin.roughness + 0.02 * tightPore + (fine - 0.5) * 0.02);
    out.hVal = 0.06 * bRing - 0.14 * tightPore;
    d = Math.max(-0.24, Math.min(0.24, 0.10 * bwarp));
  }

  out.linR = (buttBaseLin[0] + (buttGrainLin[0] - buttBaseLin[0]) * tButt) * dark;
  out.linG = (buttBaseLin[1] + (buttGrainLin[1] - buttBaseLin[1]) * tButt) * dark;
  out.linB = (buttBaseLin[2] + (buttGrainLin[2] - buttBaseLin[2]) * tButt) * dark;
  out.metal = 0;
  out.cc = fin.clearcoat;
  out.ccRough = fin.clearcoatRoughness;
  const d2 = d * d;
  out.ax = d * (1 - d2 * 0.1667);
  out.ay = 1 - d2 * 0.5;
  out.anisoMag = fin.anisotropy;
}

const BUTT_TMP: SampleState = {
  linR: 0, linG: 0, linB: 0, ao: 1, rough: 0.2, metal: 0,
  cc: 0.95, ccRough: 0.07, hVal: 0, ax: 0, ay: 1, anisoMag: 0.3,
};

function blendColorPly(
  st: SampleState,
  m: number,
  color: readonly [number, number, number],
  tone: number,
  buttFin: CueVisualSpec['buttFinish'],
): void {
  if (m <= 0) return;
  st.linR += (color[0] * tone - st.linR) * m;
  st.linG += (color[1] * tone - st.linG) * m;
  st.linB += (color[2] * tone - st.linB) * m;
  st.rough += (buttFin.roughness + 0.02 - st.rough) * m;
  st.cc += (buttFin.clearcoat - st.cc) * m;
  st.ccRough += (buttFin.clearcoatRoughness - st.ccRough) * m;
}

function blendMetalPly(
  st: SampleState,
  m: number,
  metalLin: readonly [number, number, number],
  tone: number,
  metalRough: number,
): void {
  if (m <= 0) return;
  st.linR += (metalLin[0] * tone - st.linR) * m;
  st.linG += (metalLin[1] * tone - st.linG) * m;
  st.linB += (metalLin[2] * tone - st.linB) * m;
  st.rough += (metalRough - st.rough) * m;
  st.metal += (1 - st.metal) * m;
  st.cc *= 1 - m;
  st.ccRough += (0.5 - st.ccRough) * m;
}

function blendButtState(st: SampleState, b: SampleState, m: number): void {
  if (m <= 0) return;
  st.linR += (b.linR - st.linR) * m;
  st.linG += (b.linG - st.linG) * m;
  st.linB += (b.linB - st.linB) * m;
  st.ao += (b.ao - st.ao) * m;
  st.rough += (b.rough - st.rough) * m;
  st.cc += (b.cc - st.cc) * m;
  st.ccRough += (b.ccRough - st.ccRough) * m;
  st.hVal += (b.hVal - st.hVal) * m;
  st.ax += (b.ax - st.ax) * m;
  st.ay += (b.ay - st.ay) * m;
  st.anisoMag += (b.anisoMag - st.anisoMag) * m;
}

function applyWoodVeneerAndInlays(
  ctx: ShaftContext,
  st: SampleState,
  butt: SampleState,
  x: number,
  v: number,
  dv: number,
  fine: number,
): void {
  const { visual, aaEdge, spliceSeamW, aaDiamond, veneerLin, metalLin, preU6 } = ctx;
  const pattern = visual.pattern;
  const buttFin = visual.buttFinish;
  const metalRough = visual.inlayMetal.roughness;
  const toneV = 0.94 + 0.10 * fine;
  let spliceSeam = 0;

  if (pattern === 'ash4') {
    const buttM = smoothstep(-aaEdge, aaEdge, dv - 0.0055);
    const venM = smoothstep(-aaEdge, aaEdge, dv + 0.0055) * (1 - buttM);
    blendColorPly(st, venM, veneerLin, toneV, buttFin);
    blendButtState(st, butt, buttM);
    spliceSeam = Math.max(seamPulse(dv + 0.0055, spliceSeamW), seamPulse(dv - 0.0055, spliceSeamW));
  } else if (pattern === 'maple4') {
    const buttM = smoothstep(-aaEdge, aaEdge, dv - 0.0055);
    const goldM = smoothstep(-aaEdge, aaEdge, dv + 0.0035) * (1 - buttM);
    const blueM = smoothstep(-aaEdge, aaEdge, dv + 0.011) * (1 - goldM - buttM);
    blendColorPly(st, blueM, COBALT_LIN, toneV, buttFin);
    blendColorPly(st, goldM, veneerLin, toneV, buttFin);
    blendButtState(st, butt, buttM);
    spliceSeam = Math.max(
      seamPulse(dv + 0.011, spliceSeamW),
      seamPulse(dv + 0.0035, spliceSeamW * 0.8),
      seamPulse(dv - 0.0055, spliceSeamW),
    );
  } else if (pattern === 'rosewood4') {
    const buttM = smoothstep(-aaEdge, aaEdge, dv - 0.007);
    const sepM = smoothstep(-aaEdge, aaEdge, dv - 0.002) * (1 - buttM);
    const goldM = smoothstep(-aaEdge, aaEdge, dv + 0.0065) * (1 - sepM - buttM);
    blendColorPly(st, goldM, veneerLin, toneV, buttFin);
    blendColorPly(st, sepM, EBONY_SEP_LIN, 1, buttFin);
    blendButtState(st, butt, buttM);
    spliceSeam = Math.max(
      seamPulse(dv + 0.0065, spliceSeamW),
      seamPulse(dv - 0.002, spliceSeamW * 0.8),
      seamPulse(dv - 0.007, spliceSeamW),
    );
  } else if (pattern === 'ivory6') {
    const buttM = smoothstep(-aaEdge, aaEdge, dv - 0.0065);
    const ivoryM = smoothstep(-aaEdge, aaEdge, dv + 0.001) * (1 - buttM);
    const sepM = smoothstep(-aaEdge, aaEdge, dv + 0.0055) * (1 - ivoryM - buttM);
    const goldPlyM = smoothstep(-aaEdge, aaEdge, dv + 0.012) * (1 - sepM - ivoryM - buttM);
    blendMetalPly(st, goldPlyM, metalLin, toneV, metalRough);
    blendColorPly(st, sepM, EBONY_SEP_LIN, 1, buttFin);
    blendColorPly(st, ivoryM, veneerLin, toneV, buttFin);
    blendButtState(st, butt, buttM);

    if (buttM > 0) {
      const dRaw = Math.abs(preU6[x] - 0.5) / 0.14 + Math.abs(v - 0.66) / 0.052;
      const dOuter = dRaw - 1.0;
      if (dOuter < aaDiamond * 2.5) {
        const bezelMask = (1 - smoothstep(-aaDiamond, aaDiamond, dOuter)) * buttM;
        const coreMask = (1 - smoothstep(-aaDiamond, aaDiamond, dRaw - 0.72)) * buttM;
        blendMetalPly(st, Math.max(0, bezelMask - coreMask), metalLin, toneV, metalRough);
        if (coreMask > 0) {
          const ivTone = 0.96 + 0.06 * fine;
          st.linR += (veneerLin[0] * ivTone - st.linR) * coreMask;
          st.linG += (veneerLin[1] * ivTone - st.linG) * coreMask;
          st.linB += (veneerLin[2] * ivTone - st.linB) * coreMask;
          st.rough += (0.16 - st.rough) * coreMask;
          st.metal *= 1 - coreMask;
          st.cc += (0.96 - st.cc) * coreMask;
          st.ccRough += (0.07 - st.ccRough) * coreMask;
          st.hVal += 0.06 * coreMask;
        }
        spliceSeam = Math.max(
          seamPulse(dOuter, aaDiamond * 1.9),
          seamPulse(dRaw - 0.72, aaDiamond * 1.5),
        );
      }
    }
    spliceSeam = Math.max(
      spliceSeam,
      seamPulse(dv + 0.012, spliceSeamW),
      seamPulse(dv + 0.0055, spliceSeamW * 0.75),
      seamPulse(dv + 0.001, spliceSeamW * 0.75),
      seamPulse(dv - 0.0065, spliceSeamW),
    );
  } else if (pattern === 'imperial6') {
    const buttM = smoothstep(-aaEdge, aaEdge, dv - 0.010);
    const goldInM = smoothstep(-aaEdge, aaEdge, dv - 0.0035) * (1 - buttM);
    const crimM = smoothstep(-aaEdge, aaEdge, dv + 0.0055) * (1 - goldInM - buttM);
    const goldOutM = smoothstep(-aaEdge, aaEdge, dv + 0.012) * (1 - crimM - goldInM - buttM);
    const echoM = (1 - smoothstep(-aaEdge, aaEdge, Math.abs(dv - 0.040) - 0.0035)) * buttM;
    blendMetalPly(st, goldOutM, metalLin, toneV, metalRough);
    blendColorPly(st, crimM, CRIMSON_LIN, toneV, buttFin);
    blendMetalPly(st, goldInM, metalLin, toneV, metalRough);
    blendButtState(st, butt, buttM);
    blendMetalPly(st, echoM, metalLin, toneV, metalRough);
    spliceSeam = Math.max(
      seamPulse(dv + 0.012, spliceSeamW),
      seamPulse(dv + 0.0055, spliceSeamW * 0.75),
      seamPulse(dv - 0.0035, spliceSeamW * 0.75),
      seamPulse(dv - 0.010, spliceSeamW),
      seamPulse(Math.abs(dv - 0.040) - 0.0035, spliceSeamW * 0.8),
    );
  }

  if (spliceSeam > 0) {
    st.hVal -= 0.24 * spliceSeam;
    st.ao *= 1 - 0.26 * spliceSeam;
  }
}

function applyRowOverlays(
  ctx: ShaftContext,
  st: SampleState,
  x: number,
  ov: RowOverlays,
): void {
  const { visual, uArr, fineRow, poreRow, brushRow, metalLin } = ctx;
  const fine = fineRow[x];
  const pore = poreRow[x];
  const buttFin = visual.buttFinish;
  const metalSpec = visual.inlayMetal;

  if (ov.bandMask > 0) {
    const m = ov.bandMask;
    const toneV = 0.94 + 0.10 * fine;
    st.linR += (ov.bandR * toneV - st.linR) * m;
    st.linG += (ov.bandG * toneV - st.linG) * m;
    st.linB += (ov.bandB * toneV - st.linB) * m;
    st.rough += (buttFin.roughness + 0.01 - st.rough) * m;
    st.metal *= 1 - m;
    st.cc += (buttFin.clearcoat - st.cc) * m;
    st.ccRough += (buttFin.clearcoatRoughness - st.ccRough) * m;
    st.hVal *= 1 - 0.7 * m;
  }
  if (ov.metalRingMask > 0) {
    const m = ov.metalRingMask;
    const brush = brushRow[x];
    const glint = 0.91 + 0.14 * brush + 0.05 * fastSinTurns(uArr[x] * 3 + fine * 0.22);
    st.linR += (metalLin[0] * glint - st.linR) * m;
    st.linG += (metalLin[1] * glint - st.linG) * m;
    st.linB += (metalLin[2] * glint - st.linB) * m;
    st.ao += (0.94 + 0.06 * brush - st.ao) * m;
    st.rough += (clamp01(metalSpec.roughness + (brush - 0.5) * 0.05) - st.rough) * m;
    st.metal += (1 - st.metal) * m;
    st.cc *= 1 - m;
    st.ccRough += (0.5 - st.ccRough) * m;
    st.hVal += ((brush - 0.5) * 0.07 - st.hVal) * m;
    st.ax += (1 - st.ax) * m;
    st.ay += (0 - st.ay) * m;
    st.anisoMag += (metalSpec.anisotropy - st.anisoMag) * m;
  }
  if (ov.bumperMask > 0) {
    const m = ov.bumperMask;
    const tRub = 0.55 * fine + 0.45 * pore;
    st.linR += (RUBBER_DARK_LIN[0] + (RUBBER_LIGHT_LIN[0] - RUBBER_DARK_LIN[0]) * tRub - st.linR) * m;
    st.linG += (RUBBER_DARK_LIN[1] + (RUBBER_LIGHT_LIN[1] - RUBBER_DARK_LIN[1]) * tRub - st.linG) * m;
    st.linB += (RUBBER_DARK_LIN[2] + (RUBBER_LIGHT_LIN[2] - RUBBER_DARK_LIN[2]) * tRub - st.linB) * m;
    st.ao += (0.92 + 0.08 * pore - st.ao) * m;
    st.rough += (0.84 + 0.06 * (1 - pore) - st.rough) * m;
    st.metal *= 1 - m;
    st.cc *= 1 - m;
    st.ccRough += (0.5 - st.ccRough) * m;
    st.hVal += ((pore - 0.5) * 0.14 - st.hVal) * m;
    st.ax += (0 - st.ax) * m;
    st.ay += (1 - st.ay) * m;
    st.anisoMag *= 1 - m;
  }
  if (ov.macroSeam > 0) {
    const s = ov.macroSeam;
    st.hVal -= 0.42 * s;
    st.ao *= 1 - 0.36 * s;
    const dark = 1 - 0.32 * s;
    st.linR *= dark;
    st.linG *= dark;
    st.linB *= dark;
  }
}

function fillCompositeWoodRow(
  ctx: ShaftContext,
  rowOff: number,
  v: number,
  r: number,
  z: number,
  ov: RowOverlays,
  hasOverlay: boolean,
): void {
  const {
    w, visual, layout, birdseye, noise3D, cosPhi, sinPhi, preTri, fineRow,
    shaftWarpRow, buttWarpRow, albedo32, orm32, height, cc32, aniso32,
  } = ctx;
  const sOffX = 0.036 + 0.016 * z;
  const sOffY = 0.006 + 0.003 * z;
  const bOffX = -0.028 + 0.011 * z;
  const bOffY = 0.014 - 0.004 * z;
  const rowHasShaft = v < layout.splice + layout.points + 0.025;
  const rowHasButt = v > layout.splice - 0.025;
  if (rowHasShaft) prepWarpRow3D(noise3D, cosPhi, sinPhi, r, sOffX, sOffY, 38, 0, 0, z * 4.2, shaftWarpRow, w);
  if (rowHasButt) prepWarpRow3D(noise3D, cosPhi, sinPhi, r, bOffX, bOffY, 32, 5.1, 2.7, z * 3.8 + 1.9, buttWarpRow, w);

  let eyeRowIdx = 0;
  let eyeFv = 0;
  let eyeStagger = 0;
  if (birdseye) {
    const gv = v * birdseye.nv;
    const ivEye = Math.min(birdseye.nv - 1, Math.floor(gv));
    eyeRowIdx = ivEye * birdseye.nu;
    eyeFv = gv - ivEye;
    eyeStagger = (ivEye & 1) ? 0.5 : 0;
  }

  const pattern = visual.pattern;
  const maybeDiamond = pattern === 'ivory6' && v > 0.59 && v < 0.73;
  const maybeEcho = pattern === 'imperial6';

  for (let x = 0; x < w; x++) {
    const idx = rowOff + x;
    const dv = v - (layout.splice + layout.points * preTri[x]);
    const st = SAMPLE_TMP;
    let unitAniso = !hasOverlay;

    if (dv < -0.018) {
      evalWoodShaftPixel(ctx, x, v, r, sOffX, sOffY, eyeRowIdx, eyeFv, eyeStagger, st);
    } else if (dv > 0.018 && !(maybeDiamond && Math.abs(ctx.preU6[x] - 0.5) < 0.18) && !(maybeEcho && dv < 0.054)) {
      evalWoodButtPixel(ctx, x, r, bOffX, bOffY, st);
    } else {
      unitAniso = false;
      if (dv < 0.022) {
        evalWoodShaftPixel(ctx, x, v, r, sOffX, sOffY, eyeRowIdx, eyeFv, eyeStagger, st);
      }
      evalWoodButtPixel(ctx, x, r, bOffX, bOffY, BUTT_TMP);
      applyWoodVeneerAndInlays(ctx, st, BUTT_TMP, x, v, dv, fineRow[x]);
    }

    if (hasOverlay) applyRowOverlays(ctx, st, x, ov);

    height[idx] = st.hVal;
    albedo32[idx] = packRgba(linToByte(st.linR), linToByte(st.linG), linToByte(st.linB));
    orm32[idx] = packRgba(byte01(st.ao), byte01(st.rough), byte01(st.metal));
    if (cc32 && aniso32) {
      cc32[idx] = packRgba(byte01(st.cc), byte01(st.ccRough), 255);
      aniso32[idx] = unitAniso
        ? encodeAnisoUnit(st.ax, st.ay, st.anisoMag)
        : encodeAnisoNorm(st.ax, st.ay, st.anisoMag);
    }
  }
}

export function generateCueShaftBuffers(
  styleId: CueStyleId,
  scale: CueMapScale = 1,
  includePhysicalMaps = true,
): CueShaftBuffers {
  const visual = getCueStyle(styleId).visual;
  const w = scale === 1 ? 512 : 256;
  const h = scale === 1 ? 1024 : 512;
  const pixels = w * h;

  const albedo = new Uint8ClampedArray(pixels * 4);
  const orm = new Uint8ClampedArray(pixels * 4);
  const clearcoat = includePhysicalMaps ? new Uint8ClampedArray(pixels * 4) : null;
  const anisotropy = includePhysicalMaps ? new Uint8ClampedArray(pixels * 4) : null;

  const noisePack = getStyleNoisePack(styleId, visual.pattern, w);
  const scratch = getShaftScratch(w, h);
  const cols = getColumnTables(w);

  const layout = getPatternLayout(visual.pattern, visual);
  const isCarbonPattern = visual.pattern === 'carbon';
  const aaV = 1.15 / h;
  const seamW = Math.min(0.0035, Math.max(0.0024, aaV * 1.7));
  const slope = layout.nPoints > 0 ? 2 * layout.nPoints * layout.points : 0;
  const aaEdge = layout.nPoints > 0 ? 0.9 * Math.hypot(slope / w, 1 / h) : aaV;

  const twillV = 192;
  const ctx: ShaftContext = {
    w,
    h,
    visual,
    layout,
    isAshShaft: visual.pattern === 'ash4' || visual.pattern === 'rosewood4' || visual.pattern === 'imperial6',
    buttKind: visual.pattern === 'rosewood4' ? 2 : visual.pattern === 'maple4' ? 1 : 0,
    aaEdge,
    spliceSeamW: Math.max(0.0026, aaEdge * 1.9),
    aaDiamond: 1.05 * Math.hypot((6 / 0.14) / w, (1 / 0.052) / h),
    twillV,
    aaTv: 1.05 * (twillV / h),
    twillCols: cols.twill,
    birdseye: noisePack.birdseye,
    noise3D: noisePack.noise3D,
    uArr: cols.uArr,
    cosPhi: cols.cosPhi,
    sinPhi: cols.sinPhi,
    preTri: layout.nPoints === 6 ? cols.tri6 : cols.tri4,
    preU6: cols.phase6,
    poreRow: scratch.poreRow,
    fineRow: scratch.fineRow,
    brushRow: scratch.brushRow,
    shaftWarpRow: scratch.shaftWarpRow,
    buttWarpRow: scratch.buttWarpRow,
    shaftBaseLin: rgbToLin(visual.shaftBase),
    shaftGrainLin: rgbToLin(visual.shaftGrain),
    buttBaseLin: rgbToLin(visual.buttBase),
    buttGrainLin: rgbToLin(visual.buttGrain),
    veneerLin: rgbToLin(visual.veneer),
    metalLin: rgbToLin(visual.inlayMetal.color),
    chalkLin: hexToLin(visual.chalkColor),
    albedo32: new Int32Array(albedo.buffer),
    orm32: new Int32Array(orm.buffer),
    height: scratch.height,
    cc32: clearcoat ? new Int32Array(clearcoat.buffer) : null,
    aniso32: anisotropy ? new Int32Array(anisotropy.buffer) : null,
  };

  const grip = visual.gripRange;
  const spliceStartV = layout.splice - 0.025;
  const spliceEndV = layout.splice + layout.points + (visual.pattern === 'imperial6' ? 0.056 : 0.025);
  const ov: RowOverlays = {
    bumperMask: 0,
    metalRingMask: 0,
    bandMask: 0,
    bandR: 0,
    bandG: 0,
    bandB: 0,
    gripMask: 0,
    macroSeam: 0,
  };

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const rowOff = y * w;
    const r = CUE_TIP_R + (CUE_BUTT_R - CUE_TIP_R) * v;
    const z = v * CUE_LENGTH;

    const bumperMask = smoothstep(-aaV, aaV, v - BUMPER_V);
    const bumperSeam = seamPulse(v - BUMPER_V, seamW);

    let metalRingMask = 0;
    let ringSeam = 0;
    let coatGroove = bumperSeam * 0.55;

    for (let k = 0; k < layout.jointRings.length; k++) {
      const band = layout.jointRings[k];
      const cov = bandCoverage(v, band.v0, band.v1, aaV);
      if (cov > metalRingMask) metalRingMask = cov;
      const sm = Math.max(seamPulse(v - band.v0, seamW), seamPulse(v - band.v1, seamW));
      if (sm > ringSeam) ringSeam = sm;
      if (sm * 0.62 > coatGroove) coatGroove = sm * 0.62;
    }
    for (let k = 0; k < layout.buttMetalRings.length; k++) {
      const band = layout.buttMetalRings[k];
      const cov = bandCoverage(v, band.v0, band.v1, aaV);
      if (cov > metalRingMask) metalRingMask = cov;
      const sm = Math.max(seamPulse(v - band.v0, seamW), seamPulse(v - band.v1, seamW));
      if (sm > ringSeam) ringSeam = sm;
      if (sm * 0.42 > coatGroove) coatGroove = sm * 0.42;
    }

    let bandMask = 0;
    let bandR = 0;
    let bandG = 0;
    let bandB = 0;
    for (let k = 0; k < layout.buttBands.length; k++) {
      const band = layout.buttBands[k];
      const cov = bandCoverage(v, band.v0, band.v1, aaV);
      if (cov > bandMask) {
        bandMask = cov;
        bandR = band.color[0];
        bandG = band.color[1];
        bandB = band.color[2];
      }
      const sm = Math.max(seamPulse(v - band.v0, seamW * 0.8), seamPulse(v - band.v1, seamW * 0.8));
      if (sm * 0.6 > ringSeam) ringSeam = sm * 0.6;
    }

    let gripMask = 0;
    if (grip) {
      gripMask = bandCoverage(v, grip[0], grip[1], aaV);
      const gsm = Math.max(seamPulse(v - grip[0], seamW), seamPulse(v - grip[1], seamW));
      if (gsm > ringSeam) ringSeam = gsm;
      if (gsm * 0.45 > coatGroove) coatGroove = gsm * 0.45;
    }

    if (includePhysicalMaps) scratch.coatRowHeight[y] = -coatGroove;
    prepRowNoise2D(noisePack.fineNoise, v, ctx.fineRow, w);

    if (bumperMask >= 0.999 && bumperSeam < 0.001) {
      prepRowNoise2D(noisePack.poreNoise, v, ctx.poreRow, w);
      fillPureBumperRow(ctx, rowOff);
      continue;
    }
    if (metalRingMask >= 0.999 && ringSeam < 0.001) {
      prepRowNoise2D(noisePack.brushNoise, v, ctx.brushRow, w);
      fillPureMetalRow(ctx, rowOff);
      continue;
    }
    if (bandMask >= 0.999 && ringSeam < 0.001 && metalRingMask < 0.001 && bumperMask < 0.001) {
      fillPureBandRow(ctx, rowOff, bandR, bandG, bandB);
      continue;
    }
    if (gripMask >= 0.999 && ringSeam < 0.001) {
      prepRowNoise2D(noisePack.poreNoise, v, ctx.poreRow, w);
      fillPureGripRow(ctx, rowOff, v);
      continue;
    }

    const noOverlay = bumperMask < 0.001 && metalRingMask < 0.001 && bandMask < 0.001
      && gripMask < 0.001 && ringSeam < 0.001 && bumperSeam < 0.001;

    if (noOverlay) {
      const bridgeZone = smoothstep(0.05, 0.14, v) * (1 - smoothstep(0.26, 0.38, v));
      const shoulderChalkBase = (1 - smoothstep(0.0, 0.034, v)) * visual.chalkDust * 0.34;
      if (isCarbonPattern && v < 0.486) {
        fillPureCarbonShaftRow(ctx, rowOff, v, shoulderChalkBase);
        continue;
      }
      if (!isCarbonPattern && v < spliceStartV) {
        prepRowNoise2D(noisePack.poreNoise, v, ctx.poreRow, w);
        if (ctx.isAshShaft) {
          fillPureAshShaftRow(ctx, rowOff, r, z, bridgeZone, shoulderChalkBase);
        } else {
          fillPureMapleShaftRow(ctx, rowOff, v, r, z, bridgeZone, shoulderChalkBase);
        }
        continue;
      }
      if (!isCarbonPattern && v > spliceEndV) {
        prepRowNoise2D(noisePack.poreNoise, v, ctx.poreRow, w);
        fillPureWoodButtRow(ctx, rowOff, r, z);
        continue;
      }
    }

    prepRowNoise2D(noisePack.poreNoise, v, ctx.poreRow, w);
    if (metalRingMask > 0) prepRowNoise2D(noisePack.brushNoise, v, ctx.brushRow, w);

    ov.bumperMask = bumperMask;
    ov.metalRingMask = metalRingMask;
    ov.bandMask = bandMask;
    ov.bandR = bandR;
    ov.bandG = bandG;
    ov.bandB = bandB;
    ov.gripMask = gripMask;
    ov.macroSeam = ringSeam > bumperSeam ? ringSeam : bumperSeam;

    if (isCarbonPattern) {
      fillCompositeCarbonRow(ctx, rowOff, v, ov);
    } else {
      fillCompositeWoodRow(ctx, rowOff, v, r, z, ov, !noOverlay);
    }
  }

  const scaleF = scale === 1 ? 1 : 0.5;
  const normal = heightToNormal(scratch.height, w, h, 1.35 * scaleF, 1.15 * scaleF);
  const clearcoatNormal = includePhysicalMaps ? rowHeightToNormal(scratch.coatRowHeight, w, h, 1.45 * scaleF) : null;

  return {
    width: w,
    height: h,
    albedo,
    orm,
    normal,
    clearcoat,
    clearcoatNormal,
    anisotropy,
  };
}

export function generateCueFerruleBuffers(styleId: CueStyleId): CueFerruleBuffers {
  const visual = getCueStyle(styleId).visual;
  const w = 128;
  const h = 64;
  const pixels = w * h;

  const albedo = new Uint8ClampedArray(pixels * 4);
  const orm = new Uint8ClampedArray(pixels * 4);
  const albedo32 = new Int32Array(albedo.buffer);
  const orm32 = new Int32Array(orm.buffer);
  const height = new Float32Array(pixels);

  const seed = STYLE_SEEDS[styleId] + 1000;
  const brushNoise = makeTileNoise2D(seed + 1, 8, 48, w);
  const grainNoise = makeTileNoise2D(seed + 2, 32, 24, w);
  const fineNoise = makeTileNoise2D(seed + 3, 64, 32, w);

  const brushRow = new Float32Array(w);
  const grainRow = new Float32Array(w);
  const fineRow = new Float32Array(w);

  const baseLin = hexToLin(visual.ferruleColor);
  const chalkLin = hexToLin(visual.chalkColor);
  const isMetallic = visual.ferruleMetalness > 0.5;

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const rowOff = y * w;
    prepRowNoise2D(brushNoise, v, brushRow, w);
    prepRowNoise2D(grainNoise, v, grainRow, w);
    prepRowNoise2D(fineNoise, v, fineRow, w);

    const tipSeam = seamPulse(v, 0.045);
    const shaftSeam = seamPulse(1 - v, 0.055);
    const seam = tipSeam > shaftSeam ? tipSeam : shaftSeam;

    for (let x = 0; x < w; x++) {
      const idx = rowOff + x;
      const u = x / w;
      const brush = brushRow[x];
      const grain = grainRow[x];
      const fine = fineRow[x];

      let linR: number;
      let linG: number;
      let linB: number;
      let rough: number;
      let metal = visual.ferruleMetalness;
      let hVal: number;

      if (isMetallic) {
        const lathe = 0.5 + 0.5 * fastSinTurns(v * 26 + brush * 0.48);
        const tone = 0.92 + 0.12 * brush + 0.04 * lathe;
        linR = baseLin[0] * tone;
        linG = baseLin[1] * tone;
        linB = baseLin[2] * tone;
        rough = clamp01(visual.ferruleRoughness + (brush - 0.5) * 0.07 + (lathe - 0.5) * 0.03);
        hVal = (lathe - 0.5) * 0.14 + (brush - 0.5) * 0.08;
      } else {
        const band = 0.5 + 0.5 * fastSinTurns(u * 6 + v * 3.5 + grain * 1.4);
        const tone = 0.95 + 0.07 * band + 0.03 * (fine - 0.5);
        linR = baseLin[0] * tone;
        linG = baseLin[1] * (tone * 0.995);
        linB = baseLin[2] * (tone * 0.985);
        rough = clamp01(visual.ferruleRoughness + (fine - 0.5) * 0.05);
        metal = 0;
        hVal = (band - 0.5) * 0.05 + (fine - 0.5) * 0.04;
      }

      const dustEdge = 0.22 + 0.055 * (grain - 0.5);
      const dustDist = clamp01(1 - v / dustEdge);
      const dust = dustDist > 0
        ? clamp01((dustDist ** 1.3) * (0.42 + 0.95 * visual.chalkDust) * (0.62 + 0.38 * fine))
        : 0;

      if (dust > 0) {
        linR += (chalkLin[0] - linR) * dust;
        linG += (chalkLin[1] - linG) * dust;
        linB += (chalkLin[2] - linB) * dust;
        rough += (0.94 - rough) * dust;
        metal *= 1 - dust;
        hVal += (fine - 0.4) * 0.18 * dust;
      }

      const ao = clamp01((0.94 + 0.06 * fine) * (1 - 0.22 * seam));
      height[idx] = hVal - 0.22 * seam;
      albedo32[idx] = packRgba(linToByte(linR), linToByte(linG), linToByte(linB));
      orm32[idx] = packRgba(byte01(ao), byte01(rough), byte01(metal));
    }
  }

  return {
    width: w,
    height: h,
    albedo,
    orm,
    normal: heightToNormal(height, w, h, 0.85, 1.1),
  };
}

export function generateCueTipBuffers(styleId: CueStyleId): CueTipBuffers {
  const visual = getCueStyle(styleId).visual;
  const chalkLin = hexToLin(visual.chalkColor);
  const seed = STYLE_SEEDS[styleId] + 2000;

  const w = 128;
  const h = 64;
  const pixels = w * h;
  const albedo = new Uint8ClampedArray(pixels * 4);
  const orm = new Uint8ClampedArray(pixels * 4);
  const albedo32 = new Int32Array(albedo.buffer);
  const orm32 = new Int32Array(orm.buffer);
  const height = new Float32Array(pixels);

  const leatherDark = rgbToLin([76, 48, 34]);
  const leatherMid = rgbToLin([112, 74, 50]);
  const leatherLight = rgbToLin([136, 94, 64]);

  const poreNoise = makeTileNoise2D(seed + 1, 48, 24, w);
  const microNoise = makeTileNoise2D(seed + 2, 64, 48, w);
  const poreRow = new Float32Array(w);
  const microRow = new Float32Array(w);

  const layerTones = [0.78, 0.96, 0.68, 1.0, 0.74, 0.92];
  const layerCount = layerTones.length;

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const rowOff = y * w;
    prepRowNoise2D(poreNoise, v, poreRow, w);
    prepRowNoise2D(microNoise, v, microRow, w);

    const lv = v * layerCount;
    const layerIdx = Math.min(layerCount - 1, Math.floor(lv));
    const layerFrac = lv - layerIdx;
    const seamDist = Math.min(layerFrac, 1 - layerFrac);
    const glueSeam = seamPulse(seamDist, 0.14);
    const layerTone = layerTones[layerIdx];
    const glueDark = 1 - 0.44 * glueSeam;

    for (let x = 0; x < w; x++) {
      const idx = rowOff + x;
      const pore = poreRow[x];
      const micro = microRow[x];

      const tBase = clamp01(0.35 + 0.45 * layerTone + 0.25 * (pore - 0.5));
      let linR = (leatherDark[0] + (leatherLight[0] - leatherDark[0]) * tBase) * glueDark;
      let linG = (leatherDark[1] + (leatherLight[1] - leatherDark[1]) * tBase) * glueDark;
      let linB = (leatherDark[2] + (leatherLight[2] - leatherDark[2]) * tBase) * glueDark;

      let rough = 0.84 + 0.10 * (1 - pore * 0.5 - micro * 0.5);
      const ao = clamp01((0.84 + 0.16 * pore) * (1 - 0.30 * glueSeam));
      let hVal = (pore - 0.5) * 0.24 + (micro - 0.5) * 0.14 - 0.34 * glueSeam;

      const crownEdge = 0.26 + 0.08 * (pore - 0.5);
      const dustDist = clamp01(1 - v / crownEdge);
      const dust = dustDist > 0
        ? clamp01((dustDist ** 1.15) * (0.45 + 0.75 * visual.chalkDust) * (0.6 + 0.4 * micro))
        : 0;

      if (dust > 0) {
        linR += (chalkLin[0] - linR) * dust;
        linG += (chalkLin[1] - linG) * dust;
        linB += (chalkLin[2] - linB) * dust;
        rough += (0.96 - rough) * dust;
        hVal += (micro - 0.4) * 0.15 * dust;
      }

      height[idx] = hVal;
      albedo32[idx] = packRgba(linToByte(linR), linToByte(linG), linToByte(linB));
      orm32[idx] = packRgba(byte01(ao), byte01(rough), 0);
    }
  }

  const dw = 128;
  const dh = 128;
  const dPixels = dw * dh;
  const domeAlbedo = new Uint8ClampedArray(dPixels * 4);
  const domeOrm = new Uint8ClampedArray(dPixels * 4);
  const domeAlbedo32 = new Int32Array(domeAlbedo.buffer);
  const domeOrm32 = new Int32Array(domeOrm.buffer);
  const domeHeight = new Float32Array(dPixels);

  const mottleNoise = makeTileNoise2D(seed + 11, 16, 16, dw);
  const powderNoise = makeTileNoise2D(seed + 12, 64, 64, dw);
  const mottleRow = new Float32Array(dw);
  const powderRow = new Float32Array(dw);

  for (let y = 0; y < dh; y++) {
    const v = y / dh;
    const rowOff = y * dw;
    prepRowNoise2D(mottleNoise, v, mottleRow, dw);
    prepRowNoise2D(powderNoise, v, powderRow, dw);
    const rimFade = 1 - 0.32 * smoothstep(0.55, 1.0, v);

    for (let x = 0; x < dw; x++) {
      const idx = rowOff + x;
      const mottle = mottleRow[x];
      const powder = powderRow[x];

      const chalkCov = clamp01(rimFade * (0.62 + 0.36 * mottle + 0.14 * (powder - 0.5)));
      const chalkTone = 0.84 + 0.28 * powder + 0.08 * (mottle - 0.5);
      const baseR = leatherDark[0] + (leatherMid[0] - leatherDark[0]) * mottle * 0.55;
      const baseG = leatherDark[1] + (leatherMid[1] - leatherDark[1]) * mottle * 0.55;
      const baseB = leatherDark[2] + (leatherMid[2] - leatherDark[2]) * mottle * 0.55;

      const linR = baseR + (chalkLin[0] * chalkTone - baseR) * chalkCov;
      const linG = baseG + (chalkLin[1] * chalkTone - baseG) * chalkCov;
      const linB = baseB + (chalkLin[2] * chalkTone - baseB) * chalkCov;

      const ao = clamp01(0.78 + 0.22 * (0.5 * mottle + 0.5 * powder));
      const rough = clamp01(0.91 + 0.08 * chalkCov + 0.03 * (1 - powder));
      domeHeight[idx] = (powder - 0.5) * 0.32 + (mottle - 0.5) * 0.18;

      domeAlbedo32[idx] = packRgba(linToByte(linR), linToByte(linG), linToByte(linB));
      domeOrm32[idx] = packRgba(byte01(ao), byte01(rough), 0);
    }
  }

  return {
    width: w,
    height: h,
    albedo,
    orm,
    normal: heightToNormal(height, w, h, 1.1, 1.25),
    domeWidth: dw,
    domeHeight: dh,
    domeAlbedo,
    domeOrm,
    domeNormal: heightToNormal(domeHeight, dw, dh, 1.15, 1.15),
  };
}

function bufferToTexture(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  srgb: boolean,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  const img = ctx.createImageData(width, height);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.userData.sharedCueMap = true;
  tex.needsUpdate = true;
  return tex;
}

export function isSharedCueTexture(tex: THREE.Texture): boolean {
  return tex.userData?.sharedCueMap === true;
}

const surfaceMapCache = new Map<string, CueSurfaceMaps>();

export function acquireCueSurfaceMaps(
  styleId: CueStyleId,
  scale: CueMapScale = 1,
  includePhysicalMaps = true,
): CueSurfaceMaps {
  const key = `${styleId}:${scale}:${includePhysicalMaps ? 1 : 0}`;
  const cached = surfaceMapCache.get(key);
  if (cached) return cached;

  const shaft = generateCueShaftBuffers(styleId, scale, includePhysicalMaps);
  const ferrule = generateCueFerruleBuffers(styleId);
  const tip = generateCueTipBuffers(styleId);

  const maps: CueSurfaceMaps = {
    shaftAlbedo: bufferToTexture(shaft.albedo, shaft.width, shaft.height, true),
    shaftOrm: bufferToTexture(shaft.orm, shaft.width, shaft.height, false),
    shaftNormal: bufferToTexture(shaft.normal, shaft.width, shaft.height, false),
    shaftClearcoat: shaft.clearcoat
      ? bufferToTexture(shaft.clearcoat, shaft.width, shaft.height, false)
      : null,
    shaftClearcoatNormal: shaft.clearcoatNormal
      ? bufferToTexture(shaft.clearcoatNormal, shaft.width, shaft.height, false)
      : null,
    shaftAnisotropy: shaft.anisotropy
      ? bufferToTexture(shaft.anisotropy, shaft.width, shaft.height, false)
      : null,
    ferruleAlbedo: bufferToTexture(ferrule.albedo, ferrule.width, ferrule.height, true),
    ferruleOrm: bufferToTexture(ferrule.orm, ferrule.width, ferrule.height, false),
    ferruleNormal: bufferToTexture(ferrule.normal, ferrule.width, ferrule.height, false),
    tipAlbedo: bufferToTexture(tip.albedo, tip.width, tip.height, true),
    tipOrm: bufferToTexture(tip.orm, tip.width, tip.height, false),
    tipNormal: bufferToTexture(tip.normal, tip.width, tip.height, false),
    chalkDomeAlbedo: bufferToTexture(tip.domeAlbedo, tip.domeWidth, tip.domeHeight, true),
    chalkDomeOrm: bufferToTexture(tip.domeOrm, tip.domeWidth, tip.domeHeight, false),
    chalkDomeNormal: bufferToTexture(tip.domeNormal, tip.domeWidth, tip.domeHeight, false),
  };

  surfaceMapCache.set(key, maps);
  return maps;
}

export function disposeCueSurfaceMapCache(): void {
  for (const maps of surfaceMapCache.values()) {
    maps.shaftAlbedo.dispose();
    maps.shaftOrm.dispose();
    maps.shaftNormal.dispose();
    maps.shaftClearcoat?.dispose();
    maps.shaftClearcoatNormal?.dispose();
    maps.shaftAnisotropy?.dispose();
    maps.ferruleAlbedo.dispose();
    maps.ferruleOrm.dispose();
    maps.ferruleNormal.dispose();
    maps.tipAlbedo.dispose();
    maps.tipOrm.dispose();
    maps.tipNormal.dispose();
    maps.chalkDomeAlbedo.dispose();
    maps.chalkDomeOrm.dispose();
    maps.chalkDomeNormal.dispose();
  }
  surfaceMapCache.clear();
}
