import { TABLE_SPECS } from './variants.ts';
import type { TableSpec } from './variants.ts';

export const CUE_LENGTH = 1.47;
export const CUE_TIP_R = 0.0048;
export const CUE_BUTT_R = 0.0145;
export const MAX_ELEVATION = (80 * Math.PI) / 180;
export const MAX_ELEVATION_SIN = 0.984807753012208; // sin(80 deg)
export const MAX_ELEVATION_COS = 0.17364817766693041; // cos(80 deg)

const CLEAR_BED = 0.001;
const CLEAR_RAIL = 0.003;
const CLEAR_BALL = 0.0015;
const SCAN = (0.5 * Math.PI) / 180;
const HALF_PI = Math.PI * 0.5;
const QUARTER_PI = Math.PI * 0.25;
const TWO_PI = Math.PI * 2;

/**
 * Pure IEEE-754 algebraic (cos, sin) using only `+ - * /` so results are bit-for-bit
 * identical across JS engines (< 6e-16 max error vs Math.cos/Math.sin over [-2pi, 2pi]).
 */
function algCosSin(angle: number): [number, number] {
  let a = angle % TWO_PI;
  if (a < 0) a += TWO_PI;
  let signCos = 1;
  let signSin = 1;
  if (a > Math.PI) {
    a -= Math.PI;
    signCos = -1;
    signSin = -1;
  }
  if (a > HALF_PI) {
    a = Math.PI - a;
    signCos = -signCos;
  }
  const swap = a > QUARTER_PI;
  const u = swap ? HALF_PI - a : a;
  const u2 = u * u;
  const s =
    u *
    (1 -
      (u2 / 6) *
        (1 -
          (u2 / 20) *
            (1 -
              (u2 / 42) *
                (1 - (u2 / 72) * (1 - (u2 / 110) * (1 - (u2 / 156) * (1 - u2 / 210)))))));
  const c =
    1 -
    (u2 / 2) *
      (1 -
        (u2 / 12) *
          (1 -
            (u2 / 30) *
              (1 -
                (u2 / 56) *
                  (1 - (u2 / 90) * (1 - (u2 / 132) * (1 - (u2 / 182) * (1 - u2 / 240)))))));
  return swap ? [signCos * s, signSin * c] : [signCos * c, signSin * s];
}

export function cueClearDir(
  xz: ArrayLike<number>,
  on: ArrayLike<boolean | number>,
  dx: number,
  dz: number,
  oa: number,
  ob: number,
  ce: number,
  se: number,
  spec: TableSpec = TABLE_SPECS.snooker12,
): boolean {
  const hl = Math.sqrt(dx * dx + dz * dz);
  const el = Math.sqrt(ce * ce + se * se);
  if (!(hl > 1e-9) || !Number.isFinite(hl) || !(el > 1e-9) || !Number.isFinite(el)) return false;
  const ax = dx / hl, az = dz / hl;
  const nce = ce / el, nse = se / el;
  const rad = 1 - oa * oa - ob * ob;
  const oc = Math.sqrt(rad > 0 ? rad : 0);
  const ballR = spec.ballR;
  const ddx = nce * ax, ddy = -nse, ddz = nce * az;
  const px = xz[0] + ballR * (-oa * az + ob * nse * ax - oc * ddx);
  const py = ballR + ballR * (ob * nce - oc * ddy);
  const pz = xz[1] + ballR * (oa * ax + ob * nse * az - oc * ddz);

  for (let t = 0.02; t <= CUE_LENGTH; t += 0.01) {
    const r = CUE_TIP_R + ((CUE_BUTT_R - CUE_TIP_R) * t) / CUE_LENGTH;
    const x = px - ddx * t, y = py - ddy * t, z = pz - ddz * t;
    const out = Math.max(Math.abs(x) - spec.hl, Math.abs(z) - spec.hw);
    if (out > spec.tableOut) break;
    const floor = out <= 0
      ? CLEAR_BED
      : spec.noseH + (spec.railTopH - spec.noseH) * Math.min(1, out / spec.cushionW) + CLEAR_RAIL;
    if (y - r < floor) return false;
  }
  for (let k = 1; k < on.length; k++) {
    if (!on[k]) continue;
    const wx = xz[k * 2] - px, wy = ballR - py, wz = xz[k * 2 + 1] - pz;
    const t = Math.min(CUE_LENGTH, Math.max(0, -(wx * ddx + wy * ddy + wz * ddz)));
    const qx = wx + ddx * t, qy = wy + ddy * t, qz = wz + ddz * t;
    const r = CUE_TIP_R + ((CUE_BUTT_R - CUE_TIP_R) * t) / CUE_LENGTH;
    const lim = ballR + r + CLEAR_BALL;
    if (qx * qx + qy * qy + qz * qz < lim * lim) return false;
  }
  return true;
}

export function cueClear(
  xz: ArrayLike<number>,
  on: ArrayLike<boolean | number>,
  dx: number,
  dz: number,
  oa: number,
  ob: number,
  elev: number,
  spec: TableSpec = TABLE_SPECS.snooker12,
): boolean {
  if (!Number.isFinite(elev)) return false;
  const [ce, se] = algCosSin(elev);
  return cueClearDir(xz, on, dx, dz, oa, ob, ce, se, spec);
}

export function minElevation(
  xz: ArrayLike<number>,
  on: ArrayLike<boolean | number>,
  dx: number,
  dz: number,
  oa: number,
  ob: number,
  spec: TableSpec = TABLE_SPECS.snooker12,
): number {
  if (cueClear(xz, on, dx, dz, oa, ob, 0, spec)) return 0;
  for (let e = SCAN; e < MAX_ELEVATION; e += SCAN) {
    if (!cueClear(xz, on, dx, dz, oa, ob, e, spec)) continue;
    let lo = e - SCAN, hi = e;
    for (let i = 0; i < 10; i++) {
      const mid = 0.5 * (lo + hi);
      if (cueClear(xz, on, dx, dz, oa, ob, mid, spec)) hi = mid;
      else lo = mid;
    }
    return hi;
  }
  return MAX_ELEVATION;
}
