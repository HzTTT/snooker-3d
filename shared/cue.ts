import { TABLE_SPECS } from './variants.ts';
import type { TableSpec } from './variants.ts';

export const CUE_LENGTH = 1.47;
export const CUE_TIP_R = 0.0048;
export const CUE_BUTT_R = 0.0145;
export const MAX_ELEVATION = (80 * Math.PI) / 180;

const CLEAR_BED = 0.001;
const CLEAR_RAIL = 0.003;
const CLEAR_BALL = 0.0015;
const SCAN = (0.5 * Math.PI) / 180;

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
  const hl = Math.hypot(dx, dz);
  if (!(hl > 1e-9)) return false;
  const ax = dx / hl, az = dz / hl;
  const ce = Math.cos(elev), se = Math.sin(elev);
  const oc = Math.sqrt(Math.max(0, 1 - oa * oa - ob * ob));
  const ballR = spec.ballR;
  const ddx = ce * ax, ddy = -se, ddz = ce * az;
  const px = xz[0] + ballR * (-oa * az + ob * se * ax - oc * ddx);
  const py = ballR + ballR * (ob * ce - oc * ddy);
  const pz = xz[1] + ballR * (oa * ax + ob * se * az - oc * ddz);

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
