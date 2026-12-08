import { CUSHION_W } from './constants.ts';
import { TABLE_SPECS } from './variants.ts';
import type { TableSpec } from './variants.ts';

const SQ = Math.SQRT1_2;

export interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  len: number;
  nose: boolean;
}

export interface Arc {
  cx: number;
  cz: number;
  r: number;
  d0x: number;
  d0z: number;
  d1x: number;
  d1z: number;
}

export interface Pocket {
  id: number;
  corner: boolean;
  px: number;
  pz: number;
  ux: number;
  uz: number;
  lx: number;
  lz: number;
  cx: number;
  cz: number;
  rHole: number;
  rWall: number;
  k: number;
  kArc: number;
  j0x: number;
  j0z: number;
  j1x: number;
  j1z: number;
  jawR: number;
}

export interface JawEnd {
  lx: number;
  lz: number;
  cx: number;
  cz: number;
  r: number;
  dlx: number;
  dlz: number;
  dwx: number;
  dwz: number;
  wsx: number;
  wsz: number;
  wex: number;
  wez: number;
  pocket: number;
}

export interface Cushion {
  nx: number;
  nz: number;
  a: JawEnd;
  b: JawEnd;
}

export interface TableGeo {
  readonly spec: TableSpec;
  readonly cornerA: number;
  readonly middleA: number;
  readonly cornerK: number;
  readonly middleK: number;
  readonly segs: Seg[];
  readonly arcs: Arc[];
  readonly pockets: Pocket[];
  readonly cushions: Cushion[];
  pocketOpen(p: Pocket, x: number, z: number): boolean;
  holeAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): number;
}

export const SURF_BED = 0;
export const SURF_HOLE = 1;
export const SURF_RAIL = 2;
export const SURF_FLOOR = 3;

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

export function buildTableGeometry(spec: TableSpec): TableGeo {
  const { hl, hw, tableOut, corner: cornerSpec, middle: middleSpec } = spec;
  const cornerA = cornerSpec.throat * SQ + (Math.SQRT2 - 1) * cornerSpec.jawR;
  const middleA = middleSpec.throat / 2 + middleSpec.jawR;
  const cornerK = cornerSpec.holeR + cornerSpec.fall;
  const middleK = middleSpec.holeR + middleSpec.fall;

  const segs: Seg[] = [];
  const arcs: Arc[] = [];
  const pockets: Pocket[] = [];
  const cushions: Cushion[] = [];

  const cornerPocket = (id: number, sx: number, sz: number): Pocket => {
    const px = sx * hl;
    const pz = sz * hw;
    const ux = sx * SQ;
    const uz = sz * SQ;
    return {
      id,
      corner: true,
      px,
      pz,
      ux,
      uz,
      lx: sx * SQ,
      lz: -sz * SQ,
      cx: px + ux * cornerK,
      cz: pz + uz * cornerK,
      rHole: cornerSpec.holeR,
      rWall: cornerSpec.throat / 2,
      k: cornerK,
      kArc: SQ * (cornerSpec.jawR - cornerA),
      j0x: sx * (hl - cornerA),
      j0z: sz * (hw + cornerSpec.jawR),
      j1x: sx * (hl + cornerSpec.jawR),
      j1z: sz * (hw - cornerA),
      jawR: cornerSpec.jawR,
    };
  };

  const middlePocket = (id: number, sz: number): Pocket => ({
    id,
    corner: false,
    px: 0,
    pz: sz * hw,
    ux: 0,
    uz: sz,
    lx: 1,
    lz: 0,
    cx: 0,
    cz: sz * (hw + middleK),
    rHole: middleSpec.holeR,
    rWall: middleSpec.throat / 2,
    k: middleK,
    kArc: middleSpec.jawR,
    j0x: middleA,
    j0z: sz * (hw + middleSpec.jawR),
    j1x: -middleA,
    j1z: sz * (hw + middleSpec.jawR),
    jawR: middleSpec.jawR,
  });

  const sideCornerEnd = (p: Pocket, sx: number, sz: number): JawEnd => {
    const cx = sx * (hl - cornerA);
    const cz = sz * (hw + cornerSpec.jawR);
    const dwx = sx * SQ;
    const dwz = -sz * SQ;
    return {
      lx: cx,
      lz: sz * hw,
      cx,
      cz,
      r: cornerSpec.jawR,
      dlx: 0,
      dlz: -sz,
      dwx,
      dwz,
      wsx: cx + cornerSpec.jawR * dwx,
      wsz: cz + cornerSpec.jawR * dwz,
      wex: p.cx - p.lx * p.rWall,
      wez: p.cz - p.lz * p.rWall,
      pocket: p.id,
    };
  };

  const endCornerEnd = (p: Pocket, sx: number, sz: number): JawEnd => {
    const cx = sx * (hl + cornerSpec.jawR);
    const cz = sz * (hw - cornerA);
    const dwx = -sx * SQ;
    const dwz = sz * SQ;
    return {
      lx: sx * hl,
      lz: cz,
      cx,
      cz,
      r: cornerSpec.jawR,
      dlx: -sx,
      dlz: 0,
      dwx,
      dwz,
      wsx: cx + cornerSpec.jawR * dwx,
      wsz: cz + cornerSpec.jawR * dwz,
      wex: p.cx + p.lx * p.rWall,
      wez: p.cz + p.lz * p.rWall,
      pocket: p.id,
    };
  };

  const middleEnd = (p: Pocket, s: number, sz: number): JawEnd => {
    const cx = s * middleA;
    const cz = sz * (hw + middleSpec.jawR);
    return {
      lx: cx,
      lz: sz * hw,
      cx,
      cz,
      r: middleSpec.jawR,
      dlx: 0,
      dlz: -sz,
      dwx: -s,
      dwz: 0,
      wsx: s * (middleSpec.throat / 2),
      wsz: cz,
      wex: s * (middleSpec.throat / 2),
      wez: sz * (hw + middleK),
      pocket: p.id,
    };
  };

  const addCushion = (nx: number, nz: number, a: JawEnd, b: JawEnd): void => {
    cushions.push({ nx, nz, a, b });
    segs.push(makeSeg(a.lx, a.lz, b.lx, b.lz, 0, 0, true));
    for (const e of [a, b]) {
      const p = pockets[e.pocket];
      arcs.push(makeArc(e.cx, e.cz, e.r, e.dlx, e.dlz, e.dwx, e.dwz));
      segs.push(makeSeg(e.wsx, e.wsz, e.wex, e.wez, p.cx, p.cz, false));
    }
  };

  const signs: [number, number][] = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];
  signs.forEach(([sx, sz], i) => {
    pockets.push(cornerPocket(i, sx, sz));
  });
  pockets.push(middlePocket(4, 1));
  pockets.push(middlePocket(5, -1));
  const corner = (sx: number, sz: number): Pocket => pockets[signs.findIndex(([a, b]) => a === sx && b === sz)];

  for (const sx of [1, -1]) {
    addCushion(-sx, 0, endCornerEnd(corner(sx, -1), sx, -1), endCornerEnd(corner(sx, 1), sx, 1));
  }
  for (const sz of [1, -1]) {
    const mid = pockets[sz === 1 ? 4 : 5];
    for (const s of [1, -1]) {
      addCushion(0, -sz, middleEnd(mid, s, sz), sideCornerEnd(corner(s, sz), s, sz));
    }
  }

  const pocketOpen = (p: Pocket, x: number, z: number): boolean => {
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
      const beyondZ = sz * z > hw;
      const beyondX = sx * x > hl;
      if (beyondZ && !beyondX) return sx * x > hl - cornerA && out0;
      if (beyondX && !beyondZ) return sz * z > hw - cornerA && out1;
      return beyondX && beyondZ && out0 && out1;
    }
    if (axial <= 0) return false;
    return lat < middleA && lat > -middleA && out0 && out1;
  };

  const holeAt = (x: number, z: number): number => {
    const ax = x < 0 ? -x : x;
    const az = z < 0 ? -z : z;
    if (ax <= hl && az <= hw) return -1;
    for (let i = 0; i < pockets.length; i++) {
      const p = pockets[i];
      const dx = x - p.cx;
      const dz = z - p.cz;
      if (dx * dx + dz * dz < p.rHole * p.rHole && pocketOpen(p, x, z)) return i;
    }
    return -1;
  };

  const surfaceAt = (x: number, z: number): number => {
    const ax = x < 0 ? -x : x;
    const az = z < 0 ? -z : z;
    if (ax > hl + tableOut || az > hw + tableOut) return SURF_FLOOR;
    if (ax <= hl && az <= hw) return SURF_BED;
    for (let i = 0; i < pockets.length; i++) {
      const p = pockets[i];
      if (pocketOpen(p, x, z)) {
        const dx = x - p.cx;
        const dz = z - p.cz;
        return dx * dx + dz * dz < p.rHole * p.rHole ? SURF_HOLE : SURF_BED;
      }
    }
    return SURF_RAIL;
  };

  return {
    spec,
    cornerA,
    middleA,
    cornerK,
    middleK,
    segs,
    arcs,
    pockets,
    cushions,
    pocketOpen,
    holeAt,
    surfaceAt,
  };
}

const geoCache = new WeakMap<TableSpec, TableGeo>();

export function getTableGeometry(spec: TableSpec): TableGeo {
  let geo = geoCache.get(spec);
  if (!geo) {
    geo = buildTableGeometry(spec);
    geoCache.set(spec, geo);
  }
  return geo;
}

const SNOOKER_GEO = getTableGeometry(TABLE_SPECS.snooker12);

export const CORNER = TABLE_SPECS.snooker12.corner;
export const MIDDLE = TABLE_SPECS.snooker12.middle;
export const CORNER_A = SNOOKER_GEO.cornerA;
export const MIDDLE_A = SNOOKER_GEO.middleA;
export const CORNER_K = SNOOKER_GEO.cornerK;
export const MIDDLE_K = SNOOKER_GEO.middleK;
export const SEGS = SNOOKER_GEO.segs;
export const ARCS = SNOOKER_GEO.arcs;
export const POCKETS = SNOOKER_GEO.pockets;
export const CUSHIONS = SNOOKER_GEO.cushions;
export const pocketOpen = SNOOKER_GEO.pocketOpen;
export const holeAt = SNOOKER_GEO.holeAt;
export const surfaceAt = SNOOKER_GEO.surfaceAt;

export interface PathPoint {
  x: number;
  z: number;
  nx: number;
  nz: number;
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
