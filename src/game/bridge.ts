import { CUE_BUTT_R, CUE_LENGTH, CUE_TIP_R } from '../../shared/cue.ts';
import { TABLE_SPECS } from '../../shared/variants.ts';
import type { TableSpec } from '../../shared/variants.ts';

export type BridgeAccessoryId = 'none' | 'cigarette' | 'glove' | 'watch' | 'beads';

export interface BridgeAccessoryMeta {
  readonly id: BridgeAccessoryId;
  readonly label: string;
  readonly shortLabel: string;
}

export const BRIDGE_ACCESSORIES: readonly BridgeAccessoryMeta[] = [
  { id: 'none', label: '经典原手', shortLabel: '原手' },
  { id: 'cigarette', label: '指间香烟', shortLabel: '香烟' },
  { id: 'glove', label: '职业手套', shortLabel: '手套' },
  { id: 'watch', label: '金表钻戒', shortLabel: '金表' },
  { id: 'beads', label: '沉香手串', shortLabel: '手串' },
];

export type BridgePosture =
  | 'open'
  | 'rail-over'
  | 'rail-frozen'
  | 'rail-side'
  | 'elevated'
  | 'rest'
  | 'rest-spider';

export type RestPreference = 'auto' | 'rest' | 'hand';

export interface BridgePostureMeta {
  readonly id: BridgePosture;
  readonly label: string;
  readonly isRest: boolean;
}

export const BRIDGE_POSTURES: readonly BridgePostureMeta[] = [
  { id: 'open', label: '开放式手架', isRest: false },
  { id: 'rail-over', label: '跨库手架', isRest: false },
  { id: 'rail-frozen', label: '贴库手势', isRest: false },
  { id: 'rail-side', label: '侧库手势', isRest: false },
  { id: 'elevated', label: '高架桥手势', isRest: false },
  { id: 'rest', label: '十字架杆器', isRest: true },
  { id: 'rest-spider', label: '蜘蛛架杆器', isRest: true },
];

const POSTURE_BY_ID = new Map<BridgePosture, BridgePostureMeta>(
  BRIDGE_POSTURES.map((meta) => [meta.id, meta]),
);

const ACCESSORY_BY_ID = new Map<string, BridgeAccessoryMeta>(
  BRIDGE_ACCESSORIES.map((meta) => [meta.id, meta]),
);

const PREFERRED_DIST = 0.23;
const FROZEN_RAIL_DIST = 0.145;
const FROZEN_RAIL_THRESHOLD = 0.055;
const MIN_INWARD_DIST = 0.13;
const INWARD_STEP = 0.002;
const RAIL_EDGE_MARGIN = 0.025;
const OBSTRUCT_RADIUS = 0.068;
const HAND_ALT_DISTANCES: readonly number[] = [0.23, 0.26, 0.2, 0.29, 0.17, 0.32];
const REST_ALT_DISTANCES: readonly number[] = [0.23, 0.27, 0.19, 0.3, 0.16, 0.34];
const MIN_ARCH_HEIGHT = 0.015;
const MAX_ARCH_HEIGHT = 0.105;
const RAISED_ARCH_THRESHOLD = 0.045;
const REST_SPIDER_ARCH_THRESHOLD = 0.044;
const ELEVATED_CUE_THRESHOLD = 0.14;
const RAIL_OUT_THRESHOLD = 0.002;
const REACHABLE_RAIL_DOT = -0.22;
const MAX_HAND_REACH = 0.54;
const FOREARM_BLOCKED_REACH = 0.36;
const FOREARM_MIN_ALONG = 0.12;
const FOREARM_MAX_ALONG = 0.44;
const FOREARM_CLEARANCE_PAD = 0.035;
const FOREARM_DIR_LEN = Math.hypot(0.82, 0.57);
const FOREARM_BACK_WEIGHT = 0.82 / FOREARM_DIR_LEN;
const FOREARM_LEFT_WEIGHT = 0.57 / FOREARM_DIR_LEN;
const LEFT_SIDE_RAIL_THRESHOLD = 0.105;
const RIGHT_SIDE_RAIL_THRESHOLD = 0.068;
const SIDE_RAIL_CLAMP_EPS = 1e-6;

export const POSTURE_HYSTERESIS = {
  frozenRailEnter: FROZEN_RAIL_THRESHOLD,
  frozenRailExit: 0.068,
  railOutEnter: RAIL_OUT_THRESHOLD,
  railOutExit: -0.006,
  raisedArchEnter: RAISED_ARCH_THRESHOLD,
  raisedArchExit: 0.039,
  elevatedCueEnter: ELEVATED_CUE_THRESHOLD,
  elevatedCueExit: 0.118,
  restSpiderArchEnter: REST_SPIDER_ARCH_THRESHOLD,
  restSpiderArchExit: 0.038,
  restReachEnter: MAX_HAND_REACH,
  restReachExit: 0.51,
  restBlockedReachEnter: FOREARM_BLOCKED_REACH,
  restBlockedReachExit: 0.33,
  leftSideRailEnter: LEFT_SIDE_RAIL_THRESHOLD,
  leftSideRailExit: 0.122,
  rightSideRailEnter: RIGHT_SIDE_RAIL_THRESHOLD,
  rightSideRailExit: 0.082,
  sideRailSwitchMargin: 0.012,
} as const;
const ARM_CORRIDOR_SAMPLES: readonly (readonly [number, number])[] = [
  [-0.12, -0.10],
  [-0.19, -0.16],
  [-0.27, -0.22],
  [-0.36, -0.26],
  [-0.46, -0.27],
];
const ARM_CORRIDOR_LATERAL_OFFSETS: readonly number[] = [0, -0.042, 0.042];
const ARM_BALL_CLEARANCE_PAD = 0.044;

export function getBridgePostureMeta(posture: BridgePosture): BridgePostureMeta {
  return POSTURE_BY_ID.get(posture) ?? BRIDGE_POSTURES[0];
}

export function isBridgeAccessoryId(value: unknown): value is BridgeAccessoryId {
  return typeof value === 'string' && ACCESSORY_BY_ID.has(value);
}

export function parseBridgeAccessory(
  value: unknown,
  fallback: BridgeAccessoryId = 'cigarette',
): BridgeAccessoryId {
  return isBridgeAccessoryId(value) ? value : fallback;
}

export function nextBridgeAccessory(current: BridgeAccessoryId): BridgeAccessoryId {
  const index = BRIDGE_ACCESSORIES.findIndex((meta) => meta.id === current);
  const nextIndex = (index + 1) % BRIDGE_ACCESSORIES.length;
  return BRIDGE_ACCESSORIES[nextIndex].id;
}

export function getBridgeAccessoryMeta(id: BridgeAccessoryId): BridgeAccessoryMeta {
  return ACCESSORY_BY_ID.get(id) ?? BRIDGE_ACCESSORIES[0];
}

export interface BridgePostureMemory {
  readonly posture: BridgePosture;
  readonly railSide: -1 | 0 | 1;
  readonly usingRest?: boolean;
}

export interface BridgeQuery {
  cueX: number;
  cueZ: number;
  dx: number;
  dz: number;
  el: number;
  oa: number;
  ob: number;
  xz?: ArrayLike<number>;
  on?: ArrayLike<boolean | number>;
  spec?: TableSpec;
  restPreference?: RestPreference;
  previousPosture?: BridgePostureMemory;
}

export interface BridgePlacement {
  x: number;
  z: number;
  surfaceY: number;
  shaftY: number;
  shaftRadius: number;
  archHeight: number;
  distFromContact: number;
  yaw: number;
  onRail: boolean;
  raised: boolean;
  posture: BridgePosture;
  railSide: -1 | 0 | 1;
  sideRailDist: number;
  behindRailDist: number;
  reachDist: number;
  usingRest: boolean;
  armFloorY?: number;
}

export function tableSurfaceY(x: number, z: number, spec: TableSpec = TABLE_SPECS.snooker12): number {
  const out = Math.max(Math.abs(x) - spec.hl, Math.abs(z) - spec.hw);
  if (out <= 0) return 0;
  return spec.noseH + (spec.railTopH - spec.noseH) * Math.min(1, out / spec.cushionW);
}

export function smoothTableSurfaceY(x: number, z: number, spec: TableSpec = TABLE_SPECS.snooker12): number {
  const out = Math.max(Math.abs(x) - spec.hl, Math.abs(z) - spec.hw);
  if (out <= -0.014) return 0;
  const t = clamp((out + 0.014) / 0.026, 0, 1);
  const bevel = t * t * (3 - 2 * t);
  const railH = spec.noseH + (spec.railTopH - spec.noseH) * clamp(out / spec.cushionW, 0, 1);
  return bevel * railH;
}

export function createBridgeLocalSurfaceFn(
  placement: Pick<BridgePlacement, 'x' | 'z' | 'yaw' | 'surfaceY' | 'onRail'>,
  spec: TableSpec = TABLE_SPECS.snooker12,
): (localX: number, localZ: number) => number {
  const cosY = Math.cos(placement.yaw);
  const sinY = Math.sin(placement.yaw);
  const baseX = placement.x;
  const baseZ = placement.z;
  const baseY = placement.surfaceY;
  const minDrop = placement.onRail ? -0.020 : -0.008;
  return (localX: number, localZ: number): number => {
    const wx = baseX + localX * cosY - localZ * sinY;
    const wz = baseZ + localX * sinY + localZ * cosY;
    const worldY = smoothTableSurfaceY(wx, wz, spec);
    return clamp(worldY - baseY, minDrop, 0.068);
  };
}

export function computeArmFloorY(
  x: number,
  z: number,
  surfaceY: number,
  ax: number,
  az: number,
  xz: ArrayLike<number> | undefined,
  on: ArrayLike<boolean | number> | undefined,
  spec: TableSpec = TABLE_SPECS.snooker12,
): number {
  const count = xz && on ? Math.min(on.length, Math.floor(xz.length / 2)) : 0;
  const ballCheckR = spec.ballR + ARM_BALL_CLEARANCE_PAD;
  const ballCheckR2 = ballCheckR * ballCheckR;
  const ballTopY = 2 * spec.ballR;
  let maxWorldObstacleY = 0;

  for (let i = 0; i < ARM_CORRIDOR_SAMPLES.length; i++) {
    const lx = ARM_CORRIDOR_SAMPLES[i][0];
    const baseLz = ARM_CORRIDOR_SAMPLES[i][1];
    for (let j = 0; j < ARM_CORRIDOR_LATERAL_OFFSETS.length; j++) {
      const lz = baseLz + ARM_CORRIDOR_LATERAL_OFFSETS[j];
      const wx = x + lx * ax - lz * az;
      const wz = z + lx * az + lz * ax;

      const surfY = tableSurfaceY(wx, wz, spec);
      if (surfY > maxWorldObstacleY) {
        maxWorldObstacleY = surfY;
      }

      if (count > 1 && maxWorldObstacleY < ballTopY) {
        for (let k = 1; k < count; k++) {
          if (!on![k]) continue;
          const dx = wx - xz![k * 2];
          const dz = wz - xz![k * 2 + 1];
          if (dx * dx + dz * dz < ballCheckR2) {
            maxWorldObstacleY = ballTopY;
            break;
          }
        }
      }
    }
  }

  return Math.max(0, maxWorldObstacleY - surfaceY);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function tableOut(x: number, z: number, spec: TableSpec): number {
  return Math.max(Math.abs(x) - spec.hl, Math.abs(z) - spec.hw);
}

function rayDistToCushionRect(
  ox: number,
  oz: number,
  dirx: number,
  dirz: number,
  hl: number,
  hw: number,
): number {
  if (Math.abs(ox) >= hl || Math.abs(oz) >= hw) return 0;
  let dist = Infinity;
  if (dirx > 1e-9) {
    dist = Math.min(dist, (hl - ox) / dirx);
  } else if (dirx < -1e-9) {
    dist = Math.min(dist, (-hl - ox) / dirx);
  }
  if (dirz > 1e-9) {
    dist = Math.min(dist, (hw - oz) / dirz);
  } else if (dirz < -1e-9) {
    dist = Math.min(dist, (-hw - oz) / dirz);
  }
  return dist;
}

function computeReachDist(x: number, z: number, ax: number, az: number, spec: TableSpec): number {
  const backX = -ax;
  const backZ = -az;
  let nearest = Infinity;

  if (-backX > REACHABLE_RAIL_DOT) {
    nearest = Math.min(nearest, Math.max(0, x + spec.hl));
  }
  if (backX > REACHABLE_RAIL_DOT) {
    nearest = Math.min(nearest, Math.max(0, spec.hl - x));
  }
  if (-backZ > REACHABLE_RAIL_DOT) {
    nearest = Math.min(nearest, Math.max(0, z + spec.hw));
  }
  if (backZ > REACHABLE_RAIL_DOT) {
    nearest = Math.min(nearest, Math.max(0, spec.hw - z));
  }
  return nearest;
}

function isForearmBlocked(
  x: number,
  z: number,
  ax: number,
  az: number,
  xz: ArrayLike<number> | undefined,
  on: ArrayLike<boolean | number> | undefined,
  ballR: number,
): boolean {
  if (!xz || !on) return false;
  const count = Math.min(on.length, Math.floor(xz.length / 2));
  const armX = -ax * FOREARM_BACK_WEIGHT + az * FOREARM_LEFT_WEIGHT;
  const armZ = -az * FOREARM_BACK_WEIGHT - ax * FOREARM_LEFT_WEIGHT;
  const halfWidth = ballR + FOREARM_CLEARANCE_PAD;

  for (let k = 1; k < count; k++) {
    if (!on[k]) continue;
    const rx = xz[k * 2] - x;
    const rz = xz[k * 2 + 1] - z;
    const along = rx * armX + rz * armZ;
    if (along < FOREARM_MIN_ALONG || along > FOREARM_MAX_ALONG) continue;
    const perp = Math.abs(-rx * armZ + rz * armX);
    if (perp < halfWidth) return true;
  }
  return false;
}

function shouldUseRest(
  pref: RestPreference,
  onRail: boolean,
  reachDist: number,
  forearmBlocked: boolean,
  wasUsingRest = false,
): boolean {
  if (onRail || pref === 'hand') return false;
  if (pref === 'rest') return true;
  const reachThresh = wasUsingRest ? POSTURE_HYSTERESIS.restReachExit : POSTURE_HYSTERESIS.restReachEnter;
  const blockedThresh = wasUsingRest
    ? POSTURE_HYSTERESIS.restBlockedReachExit
    : POSTURE_HYSTERESIS.restBlockedReachEnter;
  return reachDist > reachThresh || (reachDist > blockedThresh && forearmBlocked);
}

function pullInwardFromRailEdge(
  preferredDist: number,
  maxOut: number,
  pointOut: (s: number) => number,
): number {
  if (pointOut(preferredDist) <= maxOut) return preferredDist;
  for (let s = preferredDist - INWARD_STEP; s >= MIN_INWARD_DIST - 1e-9; s -= INWARD_STEP) {
    const clampedS = Math.max(MIN_INWARD_DIST, s);
    if (pointOut(clampedS) <= maxOut) return clampedS;
  }
  return MIN_INWARD_DIST;
}

function resolveObstruction(
  baseDist: number,
  candidates: readonly number[],
  maxAllowedOut: number,
  obstructRadius: number,
  pointOut: (s: number) => number,
  clearanceAt: (s: number) => number,
): { dist: number; obstructed: boolean } {
  const baseClearance = clearanceAt(baseDist);
  if (baseClearance >= obstructRadius) {
    return { dist: baseDist, obstructed: false };
  }

  let bestDist = baseDist;
  let bestClearance = baseClearance;
  for (const candidate of candidates) {
    if (pointOut(candidate) > maxAllowedOut) continue;
    const clearance = clearanceAt(candidate);
    if (clearance >= obstructRadius) {
      return { dist: candidate, obstructed: false };
    }
    if (clearance > bestClearance) {
      bestClearance = clearance;
      bestDist = candidate;
    }
  }
  return { dist: bestDist, obstructed: true };
}

function minBallClearance(
  x: number,
  z: number,
  xz: ArrayLike<number> | undefined,
  on: ArrayLike<boolean | number> | undefined,
): number {
  if (!xz || !on) return Infinity;
  const count = Math.min(on.length, Math.floor(xz.length / 2));
  let nearest = Infinity;
  for (let k = 1; k < count; k++) {
    if (!on[k]) continue;
    const dist = Math.hypot(xz[k * 2] - x, xz[k * 2 + 1] - z);
    if (dist < nearest) nearest = dist;
  }
  return nearest;
}

export function computeBridgePlacement(q: BridgeQuery): BridgePlacement {
  const spec = q.spec ?? TABLE_SPECS.snooker12;
  const ballR = spec.ballR;
  const obstructRadius = Math.max(OBSTRUCT_RADIUS, OBSTRUCT_RADIUS + (ballR - TABLE_SPECS.snooker12.ballR));

  const hl = Math.hypot(q.dx, q.dz);
  const ax = hl > 1e-9 ? q.dx / hl : 1;
  const az = hl > 1e-9 ? q.dz / hl : 0;
  const ce = Math.cos(q.el);
  const se = Math.sin(q.el);
  const oc = Math.sqrt(Math.max(0, 1 - q.oa * q.oa - q.ob * q.ob));

  const ddx = ce * ax;
  const ddy = -se;
  const ddz = ce * az;

  const px = q.cueX + ballR * (-q.oa * az + q.ob * se * ax - oc * ddx);
  const py = ballR + ballR * (q.ob * ce - oc * ddy);
  const pz = q.cueZ + ballR * (q.oa * ax + q.ob * se * az - oc * ddz);

  const prev = q.previousPosture;
  const wasOnRail = prev !== undefined && (prev.posture === 'rail-over' || prev.posture === 'rail-frozen');
  const wasFrozen = prev !== undefined && prev.posture === 'rail-frozen';
  const wasElevated = prev !== undefined && prev.posture === 'elevated';
  const wasUsingRest = prev !== undefined && (prev.usingRest ?? (prev.posture === 'rest' || prev.posture === 'rest-spider'));
  const wasSpider = prev !== undefined && prev.posture === 'rest-spider';
  const wasSideLeft = prev !== undefined && prev.posture === 'rail-side' && prev.railSide === -1;
  const wasSideRight = prev !== undefined && prev.posture === 'rail-side' && prev.railSide === 1;

  const railOutThresh = wasOnRail ? POSTURE_HYSTERESIS.railOutExit : POSTURE_HYSTERESIS.railOutEnter;
  const frozenThresh = wasFrozen ? POSTURE_HYSTERESIS.frozenRailExit : POSTURE_HYSTERESIS.frozenRailEnter;

  const behindRailDist = rayDistToCushionRect(px, pz, -ax, -az, spec.hl, spec.hw);
  const maxOut = spec.tableOut - RAIL_EDGE_MARGIN;
  const pointOut = (s: number): number => tableOut(px - ddx * s, pz - ddz * s, spec);
  const clearanceAt = (s: number): number => minBallClearance(px - ddx * s, pz - ddz * s, q.xz, q.on);

  const preferredDist = behindRailDist < frozenThresh ? FROZEN_RAIL_DIST : PREFERRED_DIST;
  const baseDist = pullInwardFromRailEdge(preferredDist, maxOut, pointOut);
  const baseX = px - ddx * baseDist;
  const baseZ = pz - ddz * baseDist;
  const baseOnRail = tableOut(baseX, baseZ, spec) > railOutThresh;
  const baseReachDist = computeReachDist(baseX, baseZ, ax, az, spec);
  const baseForearmBlocked = isForearmBlocked(baseX, baseZ, ax, az, q.xz, q.on, ballR);
  const restPref: RestPreference = q.restPreference ?? 'auto';
  const initialUsingRest = shouldUseRest(restPref, baseOnRail, baseReachDist, baseForearmBlocked, wasUsingRest);

  let resolved = resolveObstruction(
    baseDist,
    initialUsingRest ? REST_ALT_DISTANCES : HAND_ALT_DISTANCES,
    initialUsingRest ? RAIL_OUT_THRESHOLD : maxOut,
    obstructRadius,
    pointOut,
    clearanceAt,
  );

  let x = px - ddx * resolved.dist;
  let z = pz - ddz * resolved.dist;
  let out = tableOut(x, z, spec);
  let onRail = out > railOutThresh;
  let reachDist = computeReachDist(x, z, ax, az, spec);
  let forearmBlocked = isForearmBlocked(x, z, ax, az, q.xz, q.on, ballR);
  let usingRest = shouldUseRest(restPref, onRail, reachDist, forearmBlocked, wasUsingRest);

  if (!initialUsingRest && usingRest && !baseOnRail) {
    resolved = resolveObstruction(
      baseDist,
      REST_ALT_DISTANCES,
      RAIL_OUT_THRESHOLD,
      obstructRadius,
      pointOut,
      clearanceAt,
    );
    x = px - ddx * resolved.dist;
    z = pz - ddz * resolved.dist;
    out = tableOut(x, z, spec);
    onRail = out > railOutThresh;
    reachDist = computeReachDist(x, z, ax, az, spec);
    forearmBlocked = isForearmBlocked(x, z, ax, az, q.xz, q.on, ballR);
    usingRest = shouldUseRest(restPref, onRail, reachDist, forearmBlocked, wasUsingRest);
  }

  const chosenDist = resolved.dist;
  const obstructed = resolved.obstructed;
  const surfaceY = tableSurfaceY(x, z, spec);
  const shaftY = py - ddy * chosenDist;
  const shaftRadius = CUE_TIP_R + (CUE_BUTT_R - CUE_TIP_R) * (chosenDist / CUE_LENGTH);
  const archHeight = clamp(shaftY - shaftRadius - surfaceY, MIN_ARCH_HEIGHT, MAX_ARCH_HEIGHT);
  const raisedThresh = wasElevated ? POSTURE_HYSTERESIS.raisedArchExit : POSTURE_HYSTERESIS.raisedArchEnter;
  const elThresh = wasElevated ? POSTURE_HYSTERESIS.elevatedCueExit : POSTURE_HYSTERESIS.elevatedCueEnter;
  const spiderArchThresh = wasSpider ? POSTURE_HYSTERESIS.restSpiderArchExit : POSTURE_HYSTERESIS.restSpiderArchEnter;
  const raised = archHeight > raisedThresh || obstructed;
  const yaw = Math.atan2(az, ax);

  let posture: BridgePosture;
  let railSide: -1 | 0 | 1 = 0;
  let sideRailDist = Infinity;

  if (usingRest) {
    const spiderElThresh = wasSpider ? POSTURE_HYSTERESIS.elevatedCueExit : POSTURE_HYSTERESIS.elevatedCueEnter;
    posture =
      raised || obstructed || archHeight > spiderArchThresh || q.el > spiderElThresh
        ? 'rest-spider'
        : 'rest';
  } else if (onRail && behindRailDist < frozenThresh) {
    posture = 'rail-frozen';
  } else if (onRail) {
    posture = 'rail-over';
  } else if (raised || q.el > elThresh) {
    posture = 'elevated';
  } else {
    const sx = clamp(x, -spec.hl + SIDE_RAIL_CLAMP_EPS, spec.hl - SIDE_RAIL_CLAMP_EPS);
    const sz = clamp(z, -spec.hw + SIDE_RAIL_CLAMP_EPS, spec.hw - SIDE_RAIL_CLAMP_EPS);
    const leftRailClear = rayDistToCushionRect(sx, sz, az, -ax, spec.hl, spec.hw);
    const rightRailClear = rayDistToCushionRect(sx, sz, -az, ax, spec.hl, spec.hw);
    const leftThresh = wasSideLeft ? POSTURE_HYSTERESIS.leftSideRailExit : POSTURE_HYSTERESIS.leftSideRailEnter;
    const rightThresh = wasSideRight ? POSTURE_HYSTERESIS.rightSideRailExit : POSTURE_HYSTERESIS.rightSideRailEnter;
    const leftClose = leftRailClear < leftThresh;
    const rightClose = rightRailClear < rightThresh;

    if (leftClose || rightClose) {
      let chosenSide: -1 | 1;
      if (leftClose && rightClose) {
        const leftNorm = leftRailClear / leftThresh;
        const rightNorm = rightRailClear / rightThresh;
        if (wasSideLeft && leftNorm <= rightNorm + POSTURE_HYSTERESIS.sideRailSwitchMargin) {
          chosenSide = -1;
        } else if (wasSideRight && rightNorm <= leftNorm + POSTURE_HYSTERESIS.sideRailSwitchMargin) {
          chosenSide = 1;
        } else {
          chosenSide = leftNorm <= rightNorm ? -1 : 1;
        }
      } else {
        chosenSide = leftClose ? -1 : 1;
      }
      posture = 'rail-side';
      railSide = chosenSide;
      sideRailDist = chosenSide === -1 ? leftRailClear : rightRailClear;
    } else {
      posture = 'open';
    }
  }

  const armFloorY = computeArmFloorY(x, z, surfaceY, ax, az, q.xz, q.on, spec);

  return {
    x,
    z,
    surfaceY,
    shaftY,
    shaftRadius,
    archHeight,
    distFromContact: chosenDist,
    yaw,
    onRail,
    raised,
    posture,
    railSide,
    sideRailDist,
    behindRailDist,
    reachDist,
    usingRest,
    armFloorY,
  };
}
