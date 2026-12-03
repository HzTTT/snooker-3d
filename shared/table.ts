// Table geometry shared by the physics engine and the renderer.
//
// All collision geometry lives in the horizontal plane at cushion-nose height. A cushion is a straight
// nose line that, at each end, rounds into the pocket through a circular jaw and then runs straight
// along the pocket throat until it meets the leather at the back of the pocket. A pocket is therefore a
// U-shaped channel (two parallel throat walls closed by a semicircle) with a circular hole cut in the
// slate underneath it.
//
// Only + - * / and sqrt are used so that every engine builds exactly the same numbers.

import { CUSHION_W, HL, HW, TABLE_OUT } from './constants.ts';

const SQ = Math.SQRT1_2;

/** Corner pockets: throat width, jaw radius, slate hole radius, distance of the fall beyond the corner point. */
export const CORNER = { throat: 0.094, jawR: 0.082, holeR: 0.064, fall: 0.011 } as const;
/** Middle pockets. */
export const MIDDLE = { throat: 0.11, jawR: 0.042, holeR: 0.066, fall: 0.008 } as const;

/** Distance from the corner point at which the straight nose starts to curve into a corner pocket. */
export const CORNER_A = CORNER.throat * SQ + (Math.SQRT2 - 1) * CORNER.jawR;
/** Half width of a middle pocket mouth measured on the nose line. */
export const MIDDLE_A = MIDDLE.throat / 2 + MIDDLE.jawR;
/** Distance from the corner point (along the diagonal) / nose line to the pocket centre. */
export const CORNER_K = CORNER.holeR + CORNER.fall;
export const MIDDLE_K = MIDDLE.holeR + MIDDLE.fall;

export interface Seg {
  ax: number; az: number; bx: number; bz: number;
  /** Unit tangent a -> b. */
  tx: number; tz: number;
  /** Unit normal pointing to the side the balls are on. */
  nx: number; nz: number;
  len: number;
  /** True for the straight nose lines, false for pocket throat walls. */
  nose: boolean;
}

export interface Arc {
  cx: number; cz: number; r: number;
  /** Unit vectors from the centre to both ends, ordered counter-clockwise (cross(d0, d1) > 0). */
  d0x: number; d0z: number; d1x: number; d1z: number;
}

export interface Pocket {
  id: number;
  corner: boolean;
  /** Mouth reference point: the corner point, or the middle of the mouth on the nose line. */
  px: number; pz: number;
  /** Unit axis pointing out of the table. */
  ux: number; uz: number;
  /** Unit lateral axis (perpendicular to the axis). */
  lx: number; lz: number;
  /** Centre of the slate hole and of the leather semicircle. */
  cx: number; cz: number;
  rHole: number;
  /** Radius of the leather semicircle (half the throat width). */
  rWall: number;
  /** Axial coordinate (from the mouth point) of the centre and of the end of the jaw arcs. */
  k: number;
  kArc: number;
  /** Centres of the two jaw circles. */
  j0x: number; j0z: number; j1x: number; j1z: number;
  jawR: number;
}

/** One end of a cushion: where the nose line stops, the jaw arc and the end of the throat wall. */
export interface JawEnd {
  /** End of the straight nose line. */
  lx: number; lz: number;
  /** Jaw arc centre and radius. */
  cx: number; cz: number; r: number;
  /** Unit directions from the arc centre to the nose-line end and to the wall start. */
  dlx: number; dlz: number; dwx: number; dwz: number;
  /** Start (end of arc) and end (at the leather) of the throat wall. */
  wsx: number; wsz: number; wex: number; wez: number;
  pocket: number;
}

export interface Cushion {
  /** Unit normal of the nose line, pointing into the table. */
  nx: number; nz: number;
  a: JawEnd;
  b: JawEnd;
}

export const SEGS: Seg[] = [];
export const ARCS: Arc[] = [];
export const POCKETS: Pocket[] = [];
export const CUSHIONS: Cushion[] = [];

function makeSeg(ax: number, az: number, bx: number, bz: number, inX: number, inZ: number, nose: boolean): Seg {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.sqrt(dx * dx + dz * dz);
  const tx = dx / len;
  const tz = dz / len;
  let nx = -tz;
  let nz = tx;
  if ((inX - ax) * nx + (inZ - az) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  return { ax, az, bx, bz, tx, tz, nx, nz, len, nose };
}

function makeArc(cx: number, cz: number, r: number, ax: number, az: number, bx: number, bz: number): Arc {
  if (ax * bz - az * bx < 0) return { cx, cz, r, d0x: bx, d0z: bz, d1x: ax, d1z: az };
  return { cx, cz, r, d0x: ax, d0z: az, d1x: bx, d1z: bz };
}

// Pocket ids: 0..3 corners (+x+z, +x-z, -x+z, -x-z), 4..5 middles (+z, -z).
function cornerPocket(id: number, sx: number, sz: number): Pocket {
  const px = sx * HL;
  const pz = sz * HW;
  const ux = sx * SQ;
  const uz = sz * SQ;
  return {
    id, corner: true, px, pz, ux, uz,
    lx: sx * SQ, lz: -sz * SQ,
    cx: px + ux * CORNER_K, cz: pz + uz * CORNER_K,
    rHole: CORNER.holeR, rWall: CORNER.throat / 2,
    k: CORNER_K, kArc: SQ * (CORNER.jawR - CORNER_A),
    j0x: sx * (HL - CORNER_A), j0z: sz * (HW + CORNER.jawR),
    j1x: sx * (HL + CORNER.jawR), j1z: sz * (HW - CORNER_A),
    jawR: CORNER.jawR,
  };
}

function middlePocket(id: number, sz: number): Pocket {
  return {
    id, corner: false, px: 0, pz: sz * HW, ux: 0, uz: sz, lx: 1, lz: 0,
    cx: 0, cz: sz * (HW + MIDDLE_K),
    rHole: MIDDLE.holeR, rWall: MIDDLE.throat / 2,
    k: MIDDLE_K, kArc: MIDDLE.jawR,
    j0x: MIDDLE_A, j0z: sz * (HW + MIDDLE.jawR),
    j1x: -MIDDLE_A, j1z: sz * (HW + MIDDLE.jawR),
    jawR: MIDDLE.jawR,
  };
}

/** End of a side cushion (along x) at the corner pocket (sx, sz). */
function sideCornerEnd(p: Pocket, sx: number, sz: number): JawEnd {
  const cx = sx * (HL - CORNER_A);
  const cz = sz * (HW + CORNER.jawR);
  const dwx = sx * SQ;
  const dwz = -sz * SQ;
  return {
    lx: cx, lz: sz * HW, cx, cz, r: CORNER.jawR,
    dlx: 0, dlz: -sz, dwx, dwz,
    wsx: cx + CORNER.jawR * dwx, wsz: cz + CORNER.jawR * dwz,
    wex: p.cx - p.lx * p.rWall, wez: p.cz - p.lz * p.rWall,
    pocket: p.id,
  };
}

/** End of an end cushion (along z) at the corner pocket (sx, sz). */
function endCornerEnd(p: Pocket, sx: number, sz: number): JawEnd {
  const cx = sx * (HL + CORNER.jawR);
  const cz = sz * (HW - CORNER_A);
  const dwx = -sx * SQ;
  const dwz = sz * SQ;
  return {
    lx: sx * HL, lz: cz, cx, cz, r: CORNER.jawR,
    dlx: -sx, dlz: 0, dwx, dwz,
    wsx: cx + CORNER.jawR * dwx, wsz: cz + CORNER.jawR * dwz,
    wex: p.cx + p.lx * p.rWall, wez: p.cz + p.lz * p.rWall,
    pocket: p.id,
  };
}

/** End of a side cushion at the middle pocket on side sz; s = +1 for the cushion on the +x side. */
function middleEnd(p: Pocket, s: number, sz: number): JawEnd {
  const cx = s * MIDDLE_A;
  const cz = sz * (HW + MIDDLE.jawR);
  return {
    lx: cx, lz: sz * HW, cx, cz, r: MIDDLE.jawR,
    dlx: 0, dlz: -sz, dwx: -s, dwz: 0,
    wsx: s * (MIDDLE.throat / 2), wsz: cz,
    wex: s * (MIDDLE.throat / 2), wez: sz * (HW + MIDDLE_K),
    pocket: p.id,
  };
}

function addCushion(nx: number, nz: number, a: JawEnd, b: JawEnd): void {
  CUSHIONS.push({ nx, nz, a, b });
  SEGS.push(makeSeg(a.lx, a.lz, b.lx, b.lz, 0, 0, true));
  for (const e of [a, b]) {
    const p = POCKETS[e.pocket];
    ARCS.push(makeArc(e.cx, e.cz, e.r, e.dlx, e.dlz, e.dwx, e.dwz));
    SEGS.push(makeSeg(e.wsx, e.wsz, e.wex, e.wez, p.cx, p.cz, false));
  }
}

(function build(): void {
  const signs: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  signs.forEach(([sx, sz], i) => POCKETS.push(cornerPocket(i, sx, sz)));
  POCKETS.push(middlePocket(4, 1));
  POCKETS.push(middlePocket(5, -1));
  const corner = (sx: number, sz: number): Pocket => POCKETS[signs.findIndex(([a, b]) => a === sx && b === sz)];

  // End cushions (top at +x, baulk at -x).
  for (const sx of [1, -1]) {
    addCushion(-sx, 0, endCornerEnd(corner(sx, -1), sx, -1), endCornerEnd(corner(sx, 1), sx, 1));
  }
  // Side cushions: two per side, between the middle pocket and each corner.
  for (const sz of [1, -1]) {
    const mid = POCKETS[sz === 1 ? 4 : 5];
    for (const s of [1, -1]) {
      addCushion(0, -sz, middleEnd(mid, s, sz), sideCornerEnd(corner(s, sz), s, sz));
    }
  }
})();

export const SURF_BED = 0;
export const SURF_HOLE = 1;
export const SURF_RAIL = 2;
export const SURF_FLOOR = 3;

/** True when (x, z), which must lie outside the nose rectangle, is inside the open channel of pocket p. */
export function pocketOpen(p: Pocket, x: number, z: number): boolean {
  const qx = x - p.px;
  const qz = z - p.pz;
  const axial = qx * p.ux + qz * p.uz;
  if (axial > p.k) {
    const dx = x - p.cx;
    const dz = z - p.cz;
    return dx * dx + dz * dz < p.rWall * p.rWall;
  }
  const lat = qx * p.lx + qz * p.lz;
  if (axial > p.kArc) return lat < p.rWall && lat > -p.rWall;
  // Flared mouth between the nose line and the jaw arcs.
  const r2 = p.jawR * p.jawR;
  const ax = x - p.j0x;
  const az = z - p.j0z;
  const bx = x - p.j1x;
  const bz = z - p.j1z;
  const out0 = ax * ax + az * az > r2;
  const out1 = bx * bx + bz * bz > r2;
  if (p.corner) {
    const sx = p.px > 0 ? 1 : -1;
    const sz = p.pz > 0 ? 1 : -1;
    const beyondZ = sz * z > HW;
    const beyondX = sx * x > HL;
    if (beyondZ && !beyondX) return sx * x > HL - CORNER_A && out0;
    if (beyondX && !beyondZ) return sz * z > HW - CORNER_A && out1;
    return beyondX && beyondZ && out0 && out1;
  }
  if (axial <= 0) return false;
  return lat < MIDDLE_A && lat > -MIDDLE_A && out0 && out1;
}

/** Index of the pocket whose slate hole contains (x, z), or -1. */
export function holeAt(x: number, z: number): number {
  const ax = x < 0 ? -x : x;
  const az = z < 0 ? -z : z;
  if (ax <= HL && az <= HW) return -1;
  for (let i = 0; i < POCKETS.length; i++) {
    const p = POCKETS[i];
    const dx = x - p.cx;
    const dz = z - p.cz;
    if (dx * dx + dz * dz < p.rHole * p.rHole && pocketOpen(p, x, z)) return i;
  }
  return -1;
}

/** What is underneath the point (x, z). */
export function surfaceAt(x: number, z: number): number {
  const ax = x < 0 ? -x : x;
  const az = z < 0 ? -z : z;
  if (ax > HL + TABLE_OUT || az > HW + TABLE_OUT) return SURF_FLOOR;
  if (ax <= HL && az <= HW) return SURF_BED;
  for (let i = 0; i < POCKETS.length; i++) {
    const p = POCKETS[i];
    if (pocketOpen(p, x, z)) {
      const dx = x - p.cx;
      const dz = z - p.cz;
      return dx * dx + dz * dz < p.rHole * p.rHole ? SURF_HOLE : SURF_BED;
    }
  }
  return SURF_RAIL;
}

// --- Sampling helpers for the renderer (trigonometry is fine here: nothing feeds the simulation) -----

export interface PathPoint {
  x: number; z: number;
  /** Unit normal pointing to the ball side. */
  nx: number; nz: number;
}

function sampleArc(out: PathPoint[], e: JawEnd, fromLine: boolean, steps: number): void {
  const a0 = Math.atan2(e.dlz, e.dlx);
  let a1 = Math.atan2(e.dwz, e.dwx);
  while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
  while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI;
  for (let i = 0; i <= steps; i++) {
    const f = fromLine ? i / steps : 1 - i / steps;
    const a = a0 + (a1 - a0) * f;
    const nx = Math.cos(a);
    const nz = Math.sin(a);
    out.push({ x: e.cx + e.r * nx, z: e.cz + e.r * nz, nx, nz });
  }
}

/**
 * Nose path of a cushion from the leather at end a to the leather at end b:
 * wall, jaw arc, straight nose, jaw arc, wall. `maxWall` trims the throat walls to that length.
 */
export function sampleCushion(c: Cushion, arcSteps: number, maxWall = Infinity): PathPoint[] {
  const out: PathPoint[] = [];
  const wallEnd = (e: JawEnd): [number, number] => {
    const dx = e.wex - e.wsx;
    const dz = e.wez - e.wsz;
    const len = Math.hypot(dx, dz);
    const f = Math.min(1, maxWall / len);
    return [e.wsx + dx * f, e.wsz + dz * f];
  };
  {
    const [x, z] = wallEnd(c.a);
    out.push({ x, z, nx: c.a.dwx, nz: c.a.dwz });
  }
  sampleArc(out, c.a, false, arcSteps);
  sampleArc(out, c.b, true, arcSteps);
  {
    const [x, z] = wallEnd(c.b);
    out.push({ x, z, nx: c.b.dwx, nz: c.b.dwz });
  }
  return out;
}

export { CUSHION_W };
