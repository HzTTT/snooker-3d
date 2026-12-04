import { BALL_M, PHYS } from './constants.ts';

export const CHALK_INITIAL = 1;
export const CHALK_MIN_MU = 0.24;
export const CHALK_MAX_MU = PHYS.muTip;
export const CHALK_AI_THRESHOLD = 0.58;
export const CHALK_WARN_RATIO = 0.94;

function clamp01(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v >= 1 ? 1 : v;
}

/** Clamp chalk coverage to [0, 1] and quantize to 0.001 increments. */
export function quantizeChalk(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 1) return 1;
  return Math.round(v * 1000) / 1000;
}

/** Map quantized chalk coverage [0, 1] to tip-ball friction coefficient muTip. */
export function chalkToMuTip(chalk: number): number {
  return CHALK_MIN_MU + (CHALK_MAX_MU - CHALK_MIN_MU) * Math.sqrt(quantizeChalk(chalk));
}

/** Deterministic chalk wear incurred by a single stroke. */
export function chalkWearForShot(
  oa: number,
  ob: number,
  speed: number,
  maxCueSpeed: number,
  miscued: boolean,
): number {
  const offNorm = clamp01(Math.sqrt(oa * oa + ob * ob) / PHYS.maxOffset);
  const spdNorm = clamp01(maxCueSpeed > 0 ? speed / maxCueSpeed : 0);
  return (
    0.015 +
    0.14 * offNorm * offNorm +
    0.09 * offNorm * spdNorm +
    0.035 * spdNorm * spdNorm +
    (miscued ? 0.18 : 0)
  );
}

export function consumeChalk(current: number, wear: number): number {
  return quantizeChalk(quantizeChalk(current) - (wear > 0 ? wear : 0));
}

export function applyChalk(current: number, amount: number): number {
  return quantizeChalk(quantizeChalk(current) + (amount > 0 ? (amount > 1 ? 1 : amount) : 0));
}

/** Exact level-cue tangential-to-normal impulse ratio jt / jn matching World.strike. */
export function tipImpulseRatio(offset: number, ballM: number = BALL_M): number {
  if (!Number.isFinite(offset) || offset <= 0 || !Number.isFinite(ballM) || ballM <= 0) return 0;
  const off = offset < 1 ? offset : 1;
  const rad = 1 - off * off;
  const oc = Math.sqrt(rad > 0 ? rad : 0);

  const rx = -oc;
  const ry = 0;
  const rz = off;
  const bi = 0.4 * ballM;
  const kb = 3.5 / ballM;
  const ke = 1 / PHYS.cueEndMass;
  const kd = 1 / PHYS.cueMass - ke;

  const a = kb + ke - (rx * rx) / bi + kd;
  const d = kb + ke - (ry * ry) / bi;
  const f = kb + ke - (rz * rz) / bi;
  const b = -(rx * ry) / bi;
  const c = -(rx * rz) / bi;
  const e = -(ry * rz) / bi;
  const det = a * (d * f - e * e) - b * (b * f - c * e) + c * (b * e - c * d);
  if (!(det > 0)) return Infinity;

  const jx = (d * f - e * e) / det;
  const jy = (c * e - b * f) / det;
  const jz = (b * e - c * d) / det;

  const nx = -rx;
  const ny = -ry;
  const nz = -rz;
  const jn = jx * nx + jy * ny + jz * nz;
  if (!(jn > 0)) return Infinity;
  const tx = jx - jn * nx;
  const ty = jy - jn * ny;
  const tz = jz - jn * nz;
  const jt = Math.sqrt(tx * tx + ty * ty + tz * tz);
  return jt / jn;
}

/** Largest level-cue radial tip offset (in ball radii) before miscue for the given chalk level. */
export function chalkMiscueOffset(chalk: number, ballM: number = BALL_M): number {
  const mu = chalkToMuTip(chalk);
  let lo = 0;
  let hi: number = PHYS.maxOffset;
  if (tipImpulseRatio(hi, ballM) <= mu) return hi;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) * 0.5;
    if (tipImpulseRatio(mid, ballM) <= mu) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function chalkWarnOffset(chalk: number, ballM: number = BALL_M): number {
  return chalkMiscueOffset(chalk, ballM) * CHALK_WARN_RATIO;
}
