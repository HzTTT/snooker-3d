// Geometry of the cue as a solid: how far it has to be raised to clear the bed, the cushions and the
// other balls. Used by the client to pose the cue and by the authority to refuse impossible strokes.
// Not on the simulation path, so trigonometry is fine here.

import { BALL_R, CUSHION_W, HL, HW, NOSE_H, NUM_BALLS, RAIL_TOP_H, TABLE_OUT } from './constants.ts';

export const CUE_LENGTH = 1.47;
export const CUE_TIP_R = 0.0048;
export const CUE_BUTT_R = 0.0145;
export const MAX_ELEVATION = (80 * Math.PI) / 180;

const CLEAR_BED = 0.001;
/** Room for the knuckles of the bridge hand above a cushion. */
const CLEAR_RAIL = 0.003;
const CLEAR_BALL = 0.0015;
const SCAN = (0.5 * Math.PI) / 180;

/**
 * True if a cue addressing the cue ball (at xz[0], xz[1]) along the horizontal direction (dx, dz), with
 * tip offset (oa, ob) in ball radii and raised by `elev` radians, touches nothing but the cue ball.
 */
export function cueClear(
  xz: ArrayLike<number>, on: ArrayLike<boolean | number>, dx: number, dz: number, oa: number, ob: number,
  elev: number,
): boolean {
  const hl = Math.hypot(dx, dz);
  if (!(hl > 1e-9)) return false;
  const ax = dx / hl, az = dz / hl;
  const ce = Math.cos(elev), se = Math.sin(elev);
  const oc = Math.sqrt(Math.max(0, 1 - oa * oa - ob * ob));
  // Cue axis d (towards the ball, pointing down), its "up" u and "right" s; contact point p.
  const ddx = ce * ax, ddy = -se, ddz = ce * az;
  const px = xz[0] + BALL_R * (-oa * az + ob * se * ax - oc * ddx);
  const py = BALL_R + BALL_R * (ob * ce - oc * ddy);
  const pz = xz[1] + BALL_R * (oa * ax + ob * se * az - oc * ddz);

  for (let t = 0.02; t <= CUE_LENGTH; t += 0.01) {
    const r = CUE_TIP_R + ((CUE_BUTT_R - CUE_TIP_R) * t) / CUE_LENGTH;
    const x = px - ddx * t, y = py - ddy * t, z = pz - ddz * t;
    const out = Math.max(Math.abs(x) - HL, Math.abs(z) - HW);
    if (out > TABLE_OUT) break;
    const floor = out <= 0 ? CLEAR_BED : NOSE_H + (RAIL_TOP_H - NOSE_H) * Math.min(1, out / CUSHION_W) + CLEAR_RAIL;
    if (y - r < floor) return false;
  }
  for (let k = 1; k < NUM_BALLS; k++) {
    if (!on[k]) continue;
    const wx = xz[k * 2] - px, wy = BALL_R - py, wz = xz[k * 2 + 1] - pz;
    // Closest point of the axis p - d t (0 <= t <= length) to the ball centre.
    const t = Math.min(CUE_LENGTH, Math.max(0, -(wx * ddx + wy * ddy + wz * ddz)));
    const qx = wx + ddx * t, qy = wy + ddy * t, qz = wz + ddz * t;
    const r = CUE_TIP_R + ((CUE_BUTT_R - CUE_TIP_R) * t) / CUE_LENGTH;
    const lim = BALL_R + r + CLEAR_BALL;
    if (qx * qx + qy * qy + qz * qz < lim * lim) return false;
  }
  return true;
}

/** Smallest elevation (radians) at which the cue is clear; MAX_ELEVATION if it never is. */
export function minElevation(
  xz: ArrayLike<number>, on: ArrayLike<boolean | number>, dx: number, dz: number, oa: number, ob: number,
): number {
  if (cueClear(xz, on, dx, dz, oa, ob, 0)) return 0;
  for (let e = SCAN; e < MAX_ELEVATION; e += SCAN) {
    if (!cueClear(xz, on, dx, dz, oa, ob, e)) continue;
    let lo = e - SCAN, hi = e;
    for (let i = 0; i < 10; i++) {
      const mid = 0.5 * (lo + hi);
      if (cueClear(xz, on, dx, dz, oa, ob, mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  }
  return MAX_ELEVATION;
}
