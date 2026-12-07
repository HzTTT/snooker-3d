import * as THREE from 'three';

/**
 * Opacity fade cutoff above which character/referee shadow casting disables
 * to prevent ghostly shadows while fading out close to the camera.
 */
export const SHADOW_FADE_CUTOFF = 0.72;

export interface TwoBoneIKResult {
  readonly mid: THREE.Vector3;
  readonly end: THREE.Vector3;
  readonly reached: boolean;
}

const _tmpX = new THREE.Vector3();
const _tmpY = new THREE.Vector3();
const _tmpZ = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();

/**
 * NaN/Infinity-safe clamp to `[lo, hi]`.
 * Non-finite inputs never propagate `NaN` into downstream trigonometric or quaternion math:
 * `NaN` and `-Infinity` clamp to `lo`, while `+Infinity` clamps to `hi`.
 */
export function clamp(v: number, lo: number, hi: number): number {
  const min = lo <= hi ? lo : hi;
  const max = lo <= hi ? hi : lo;
  if (!Number.isFinite(v)) {
    return v === Number.POSITIVE_INFINITY ? max : min;
  }
  return v < min ? min : v > max ? max : v;
}

/** NaN/Infinity-safe clamp to `[0, 1]`. */
export function clamp01(v: number): number {
  if (!Number.isFinite(v)) {
    return v === Number.POSITIVE_INFINITY ? 1 : 0;
  }
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function isFiniteVec3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

/** Builds a right-handed unit quaternion aligning local `+Y` to `axisY` and local `+Z` toward `hintZ`. */
export function quatFromYAndHintZ(
  axisY: THREE.Vector3,
  hintZ: THREE.Vector3,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  if (isFiniteVec3(axisY)) {
    _tmpY.copy(axisY);
  } else {
    _tmpY.set(0, 1, 0);
  }
  if (_tmpY.lengthSq() < 1e-10) _tmpY.set(0, 1, 0);
  else _tmpY.normalize();

  if (isFiniteVec3(hintZ)) {
    _tmpZ.copy(hintZ).addScaledVector(_tmpY, -hintZ.dot(_tmpY));
  } else {
    _tmpZ.set(0, 0, 0);
  }
  if (_tmpZ.lengthSq() < 1e-8) {
    if (Math.abs(_tmpY.y) < 0.9) _tmpZ.set(0, 1, 0);
    else _tmpZ.set(0, 0, 1);
    _tmpZ.addScaledVector(_tmpY, -_tmpZ.dot(_tmpY));
  }
  _tmpZ.normalize();
  _tmpX.crossVectors(_tmpY, _tmpZ).normalize();
  _tmpZ.crossVectors(_tmpX, _tmpY).normalize();
  _basisMat.makeBasis(_tmpX, _tmpY, _tmpZ);
  return out.setFromRotationMatrix(_basisMat).normalize();
}

/** Builds a right-handed unit quaternion aligning local `+Y` to `axisY` and local `+X` toward `hintX`. */
export function quatFromYAndHintX(
  axisY: THREE.Vector3,
  hintX: THREE.Vector3,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  if (isFiniteVec3(axisY)) {
    _tmpY.copy(axisY);
  } else {
    _tmpY.set(0, 1, 0);
  }
  if (_tmpY.lengthSq() < 1e-10) _tmpY.set(0, 1, 0);
  else _tmpY.normalize();

  if (isFiniteVec3(hintX)) {
    _tmpX.copy(hintX).addScaledVector(_tmpY, -hintX.dot(_tmpY));
  } else {
    _tmpX.set(0, 0, 0);
  }
  if (_tmpX.lengthSq() < 1e-8) {
    if (Math.abs(_tmpY.x) < 0.9) _tmpX.set(1, 0, 0);
    else _tmpX.set(0, 0, 1);
    _tmpX.addScaledVector(_tmpY, -_tmpX.dot(_tmpY));
  }
  _tmpX.normalize();
  _tmpZ.crossVectors(_tmpX, _tmpY).normalize();
  _tmpX.crossVectors(_tmpY, _tmpZ).normalize();
  _basisMat.makeBasis(_tmpX, _tmpY, _tmpZ);
  return out.setFromRotationMatrix(_basisMat).normalize();
}

/** Analytic 2-bone IK solver with NaN-safe clamping and degenerate-pole fallback. */
export function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  lenA: number,
  lenB: number,
  poleHint: THREE.Vector3,
): TwoBoneIKResult {
  const safeRoot = isFiniteVec3(root) ? root : new THREE.Vector3();
  const safeTarget = isFiniteVec3(target) ? target : safeRoot.clone().add(new THREE.Vector3(0, -0.1, 0));
  const safeLenA = Number.isFinite(lenA) && lenA > 1e-5 ? lenA : 1e-4;
  const safeLenB = Number.isFinite(lenB) && lenB > 1e-5 ? lenB : 1e-4;

  const diff = safeTarget.clone().sub(safeRoot);
  const rawDist = diff.length();
  const minDist = Math.abs(safeLenA - safeLenB) + 1e-4;
  const maxDist = Math.max(minDist, safeLenA + safeLenB - 1e-4);
  const reached =
    Number.isFinite(rawDist)
    && rawDist <= safeLenA + safeLenB + 1e-4
    && rawDist >= Math.abs(safeLenA - safeLenB) - 1e-4;
  const dist = clamp(rawDist, minDist, maxDist);

  const dir = rawDist > 1e-7 && Number.isFinite(rawDist)
    ? diff.multiplyScalar(1 / rawDist)
    : new THREE.Vector3(0, -1, 0);
  const cosAlpha = clamp(
    (safeLenA * safeLenA + dist * dist - safeLenB * safeLenB) / (2 * safeLenA * dist),
    -1,
    1,
  );
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  const pole = isFiniteVec3(poleHint)
    ? poleHint.clone().addScaledVector(dir, -poleHint.dot(dir))
    : new THREE.Vector3();
  if (pole.lengthSq() < 1e-8) {
    if (Math.abs(dir.y) < 0.9) pole.set(0, 1, 0);
    else pole.set(1, 0, 0);
    pole.addScaledVector(dir, -pole.dot(dir));
  }
  pole.normalize();

  const mid = safeRoot
    .clone()
    .addScaledVector(dir, safeLenA * cosAlpha)
    .addScaledVector(pole, safeLenA * sinAlpha);
  const end = safeRoot.clone().addScaledVector(dir, dist);

  return { mid, end, reached };
}

/** Critically-damped spring decay for inertialized 3D position/axis-angle offsets. */
export function decaySpringVec3(
  off: THREE.Vector3,
  vel: THREE.Vector3,
  halfLife: number,
  dt: number,
): void {
  const safeDt = clamp(dt, 0, 0.25);
  const safeHalfLife = Number.isFinite(halfLife) && halfLife > 1e-4 ? halfLife : 1e-4;
  const y = (4 * 0.6931471805599453) / safeHalfLife;
  const eydt = Math.exp(-y * safeDt);

  const j1x = vel.x + off.x * y;
  const j1y = vel.y + off.y * y;
  const j1z = vel.z + off.z * y;

  off.x = eydt * (off.x + j1x * safeDt);
  off.y = eydt * (off.y + j1y * safeDt);
  off.z = eydt * (off.z + j1z * safeDt);

  vel.x = eydt * (vel.x - j1x * y * safeDt);
  vel.y = eydt * (vel.y - j1y * y * safeDt);
  vel.z = eydt * (vel.z - j1z * y * safeDt);
}
