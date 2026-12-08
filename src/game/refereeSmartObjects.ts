import { ROOM_HX, ROOM_HZ } from '../../shared/constants.ts';
import { buildTableGeometry } from '../../shared/table.ts';
import type { Pocket } from '../../shared/table.ts';
import type { TableSpec } from '../../shared/variants.ts';
import {
  ARMCHAIR_XS,
  ARMCHAIR_Z,
  SIDE_TABLE_XS,
  TROPHY_TABLE_R,
  TROPHY_TABLE_X,
  TROPHY_TABLE_Z,
  clampOutsideTable,
  isPointInSightlineCone,
  sightlineClearance,
} from '../../shared/smartZones.ts';
import type { SightlineQuery } from '../../shared/smartZones.ts';

type RefereeSmartObjectKind = 'pocket' | 'spot' | 'rackZone' | 'standby';
type TableSide = 'north' | 'south' | 'baulk' | 'top';

export interface RefereeSmartObject {
  readonly id: string;
  readonly kind: RefereeSmartObjectKind;
  readonly standPos: readonly [number, number];
  readonly standYaw: number;
  readonly hand: 'left' | 'right' | 'both';
  readonly reachTarget: readonly [number, number, number];
  readonly tableSide: TableSide;
}

const ROOM_WALL_MARGIN = 0.36;
const POCKET_STAND_MARGIN = 0.24;
const TARGET_STAND_MARGIN = 0.24;
const TROPHY_CLEAR_MARGIN = 0.24;
const ARMCHAIR_AVOID_R = 0.54;
const SIDE_TABLE_AVOID_R = 0.36;
const PLAYER_OBSTACLE_R = 0.55;
const STANDBY_PLAYER_CLEAR = 0.78;
const LOCAL_AVOID_MIN_SEP = 0.72;
const LOCAL_AVOID_TABLE_MARGIN = 0.22;
const RING_OFFSET = 0.16;
const RING_CHAMFER = 0.2;

interface StaticCircleObstacle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

const STATIC_FURNITURE_OBSTACLES: readonly StaticCircleObstacle[] = [
  { x: TROPHY_TABLE_X, z: TROPHY_TABLE_Z, r: TROPHY_TABLE_R + TROPHY_CLEAR_MARGIN },
  ...ARMCHAIR_XS.map((x) => ({ x, z: ARMCHAIR_Z, r: ARMCHAIR_AVOID_R })),
  ...SIDE_TABLE_XS.map((x) => ({ x, z: ARMCHAIR_Z, r: SIDE_TABLE_AVOID_R })),
];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function yawBetween(fromX: number, fromZ: number, toX: number, toZ: number): number {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  if (dx * dx + dz * dz < 1e-12) return 0;
  return Math.atan2(dz, dx);
}

function enforceClearance(x: number, z: number, spec: TableSpec, tableMargin: number): [number, number] {
  const limX = ROOM_HX - ROOM_WALL_MARGIN;
  const limZ = ROOM_HZ - ROOM_WALL_MARGIN;
  let [cx, cz] = clampOutsideTable(x, z, spec, tableMargin);

  for (const obs of STATIC_FURNITURE_OBSTACLES) {
    const tdx = cx - obs.x;
    const tdz = cz - obs.z;
    const tDist = Math.hypot(tdx, tdz);
    if (tDist < obs.r) {
      if (tDist > 1e-6) {
        cx = obs.x + (tdx / tDist) * obs.r;
        cz = obs.z + (tdz / tDist) * obs.r;
      } else {
        cz = obs.z - obs.r;
      }
      [cx, cz] = clampOutsideTable(cx, cz, spec, tableMargin);
    }
  }

  return [clamp(cx, -limX, limX), clamp(cz, -limZ, limZ)];
}

function chooseReachHand(
  standX: number,
  standZ: number,
  standYaw: number,
  targetX: number,
  targetZ: number,
): 'left' | 'right' {
  const fwdX = Math.cos(standYaw);
  const fwdZ = Math.sin(standYaw);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const toTargetRight = (targetX - standX) * rightX + (targetZ - standZ) * rightZ;
  if (Math.abs(toTargetRight) > 0.02) {
    return toTargetRight >= 0 ? 'right' : 'left';
  }
  const centerSide = -standX * rightX + -standZ * rightZ;
  return centerSide >= 0 ? 'left' : 'right';
}

function buildPocketSmartObject(pocket: Pocket, spec: TableSpec): RefereeSmartObject {
  const standZMag = spec.hw + spec.tableOut + POCKET_STAND_MARGIN + 0.02;
  let rawX: number;
  let rawZ: number;
  let tableSide: TableSide;

  if (pocket.corner) {
    const sx = pocket.px >= 0 ? 1 : -1;
    const sz = pocket.pz >= 0 ? 1 : -1;
    rawX = sx * (spec.hl + 0.04);
    rawZ = sz * standZMag;
    tableSide = sz < 0 ? 'north' : 'south';
  } else {
    const sz = pocket.pz >= 0 ? 1 : -1;
    rawX = 0;
    rawZ = sz * standZMag;
    tableSide = sz < 0 ? 'north' : 'south';
  }

  const standPos = enforceClearance(rawX, rawZ, spec, POCKET_STAND_MARGIN);
  const reachTarget: readonly [number, number, number] = [pocket.cx, 0, pocket.cz];
  const standYaw = yawBetween(standPos[0], standPos[1], reachTarget[0], reachTarget[2]);
  const hand = chooseReachHand(standPos[0], standPos[1], standYaw, reachTarget[0], reachTarget[2]);

  return {
    id: `pocket-${pocket.id}`,
    kind: 'pocket',
    standPos,
    standYaw,
    hand,
    reachTarget,
    tableSide,
  };
}

function buildRackZoneSmartObject(spec: TableSpec): RefereeSmartObject {
  let rackCenterX = spec.hl / 2 + 0.1;
  if (spec.id === 'snooker12') {
    const pitch = 2 * spec.ballR + 6e-5;
    const rowStep = (pitch * Math.sqrt(3)) / 2;
    const apexX = spec.hl / 2 + 2 * spec.ballR + 4e-4;
    rackCenterX = apexX + (8 / 3) * rowStep;
  }

  const reachTarget: readonly [number, number, number] = [rackCenterX, spec.ballR, 0];
  const topStandX = spec.hl + spec.tableOut + TARGET_STAND_MARGIN;
  const northStandZ = -(spec.hw + spec.tableOut + TARGET_STAND_MARGIN);
  const topPos = enforceClearance(topStandX, 0, spec, TARGET_STAND_MARGIN);
  const northPos = enforceClearance(rackCenterX, northStandZ, spec, TARGET_STAND_MARGIN);
  const topDist = Math.hypot(topPos[0] - rackCenterX, topPos[1]);
  const sideDist = Math.hypot(northPos[0] - rackCenterX, northPos[1]);

  const useTop = topDist <= sideDist + 0.02 && topPos[0] <= ROOM_HX - ROOM_WALL_MARGIN;
  const standPos = useTop ? topPos : northPos;
  const tableSide: TableSide = useTop ? 'top' : 'north';
  const standYaw = yawBetween(standPos[0], standPos[1], reachTarget[0], reachTarget[2]);

  return {
    id: 'rack-zone',
    kind: 'rackZone',
    standPos,
    standYaw,
    hand: 'both',
    reachTarget,
    tableSide,
  };
}

function buildStandbySmartObjects(spec: TableSpec): RefereeSmartObject[] {
  const keepX = spec.hl + spec.tableOut + 0.52;
  const keepZ = spec.hw + spec.tableOut + 0.52;
  const maxX = ROOM_HX - 0.55;
  const maxZ = ROOM_HZ - 0.55;

  const northZ = -Math.min(maxZ, Math.max(keepZ + 0.25, 2.05));
  const baulkX = -Math.min(maxX, Math.max(keepX + 0.25, 2.65));
  const topX = Math.min(maxX, Math.max(keepX + 0.25, 2.65));
  const flankZ = Math.min(maxZ, Math.max(spec.hw * 0.85 + 0.45, 1.35));

  const defs: readonly (readonly [string, number, number, TableSide])[] = [
    ['standby-north-west', -Math.min(maxX, spec.hl * 0.85), northZ, 'north'],
    ['standby-north-center', 0, northZ, 'north'],
    ['standby-north-east', Math.min(maxX, spec.hl * 0.85), northZ, 'north'],
    ['standby-baulk-north', baulkX, -flankZ, 'baulk'],
    ['standby-baulk-south', baulkX, flankZ, 'baulk'],
    ['standby-top-north', topX, -flankZ, 'top'],
    ['standby-top-south', topX, flankZ, 'top'],
  ];

  return defs.map(([id, rawX, rawZ, tableSide]) => {
    const standPos = enforceClearance(rawX, rawZ, spec, POCKET_STAND_MARGIN);
    const standYaw = yawBetween(standPos[0], standPos[1], 0, 0);
    return {
      id,
      kind: 'standby',
      standPos,
      standYaw,
      hand: 'both',
      reachTarget: [0, spec.ballR, 0],
      tableSide,
    };
  });
}

export function buildRefereeSmartObjects(spec: TableSpec): readonly RefereeSmartObject[] {
  const geo = buildTableGeometry(spec);
  const pockets = geo.pockets.map((p) => buildPocketSmartObject(p, spec));
  const spots = spec.spots
    .map(([sx, sz], idx) => resolveTargetSmartObject(sx, sz, spec, [], `spot-${idx}`))
    .map((obj) => ({ ...obj, kind: 'spot' as const }));
  const rackZone = buildRackZoneSmartObject(spec);
  const standby = buildStandbySmartObjects(spec);
  return [...pockets, ...spots, rackZone, ...standby];
}

export function resolveTargetSmartObject(
  targetX: number,
  targetZ: number,
  spec: TableSpec,
  obstacles: readonly (readonly [number, number])[],
  id = 'dynamic-target',
  handOverride?: 'left' | 'right' | 'both',
  preferredZSign: -1 | 1 = -1,
): RefereeSmartObject {
  const geo = buildTableGeometry(spec);
  const standMargin = TARGET_STAND_MARGIN;
  const keepX = spec.hl + spec.tableOut + standMargin;
  const keepZ = spec.hw + spec.tableOut + standMargin;

  const nudges = [0, -0.18, 0.18, -0.36, 0.36, -0.54, 0.54];
  const baseCandidates: readonly {
    side: TableSide;
    baseX: number;
    baseZ: number;
    tangentAxis: 'x' | 'z';
  }[] = [
    { side: 'north', baseX: clamp(targetX, -spec.hl, spec.hl), baseZ: -keepZ, tangentAxis: 'x' },
    { side: 'south', baseX: clamp(targetX, -spec.hl, spec.hl), baseZ: keepZ, tangentAxis: 'x' },
    { side: 'baulk', baseX: -keepX, baseZ: clamp(targetZ, -spec.hw, spec.hw), tangentAxis: 'z' },
    { side: 'top', baseX: keepX, baseZ: clamp(targetZ, -spec.hw, spec.hw), tangentAxis: 'z' },
  ];

  let bestPos: readonly [number, number] = [0, -keepZ];
  let bestSide: TableSide = 'north';
  let bestCost = Infinity;

  for (const cand of baseCandidates) {
    for (const nudge of nudges) {
      const rx = cand.tangentAxis === 'x' ? clamp(cand.baseX + nudge, -spec.hl - 0.18, spec.hl + 0.18) : cand.baseX;
      const rz = cand.tangentAxis === 'z' ? clamp(cand.baseZ + nudge, -spec.hw - 0.18, spec.hw + 0.18) : cand.baseZ;
      const [sx, sz] = enforceClearance(rx, rz, spec, standMargin);

      const reachDist = Math.hypot(sx - targetX, sz - targetZ);
      let cost = reachDist + Math.abs(nudge) * 0.45;
      if (Math.abs(targetZ) < 0.04) {
        if ((cand.side === 'north' && preferredZSign < 0) || (cand.side === 'south' && preferredZSign > 0)) {
          cost -= 0.08;
        }
      }

      for (const p of geo.pockets) {
        const pd = Math.hypot(sx - p.cx, sz - p.cz);
        if (pd < 0.34) {
          cost += (0.34 - pd) * 1.5;
        }
      }

      for (const f of STATIC_FURNITURE_OBSTACLES) {
        const fd = Math.hypot(sx - f.x, sz - f.z);
        if (fd < f.r + 0.08) {
          cost += 20 + (f.r + 0.08 - fd) * 20;
        }
      }

      for (const obs of obstacles) {
        const od = Math.hypot(sx - obs[0], sz - obs[1]);
        if (od < 0.58) {
          cost += 12 + (0.58 - od) * 15;
        }
      }

      if (cost < bestCost) {
        bestCost = cost;
        bestPos = [sx, sz];
        bestSide = cand.side;
      }
    }
  }

  const reachTarget: readonly [number, number, number] = [targetX, spec.ballR, targetZ];
  const standYaw = yawBetween(bestPos[0], bestPos[1], targetX, targetZ);
  const hand = handOverride ?? chooseReachHand(bestPos[0], bestPos[1], standYaw, targetX, targetZ);

  return {
    id,
    kind: 'spot',
    standPos: bestPos,
    standYaw,
    hand,
    reachTarget,
    tableSide: bestSide,
  };
}

export function selectStandbySmartObject(
  spec: TableSpec,
  sight: SightlineQuery,
  obstacles: readonly (readonly [number, number])[],
  currentSlotId: string | null,
): RefereeSmartObject {
  const standbySlots = buildRefereeSmartObjects(spec).filter((s) => s.kind === 'standby');

  let bestSlot = standbySlots[0];
  let bestScore = -Infinity;

  for (const slot of standbySlots) {
    const [sx, sz] = slot.standPos;
    const inCone = isPointInSightlineCone(sx, sz, sight);
    const clearance = sightlineClearance(sx, sz, sight);
    const finiteClearance = Number.isFinite(clearance) ? Math.min(3.0, Math.max(-2.0, clearance)) : 3.0;

    let minObsDist = Infinity;
    for (const obs of obstacles) {
      const d = Math.hypot(sx - obs[0], sz - obs[1]);
      if (d < minObsDist) minObsDist = d;
    }

    for (const f of STATIC_FURNITURE_OBSTACLES) {
      const fd = Math.hypot(sx - f.x, sz - f.z);
      if (fd < f.r) {
        minObsDist = Math.min(minObsDist, fd);
      }
    }

    const inFurniture = STATIC_FURNITURE_OBSTACLES.some((f) => Math.hypot(sx - f.x, sz - f.z) < f.r - 0.02);
    const tooClose = minObsDist < STANDBY_PLAYER_CLEAR || inFurniture;

    let score = 0;
    score += inCone ? -1000 : 1000;
    score += tooClose ? -800 + minObsDist * 100 : 500;
    score += finiteClearance * 15;
    score += Number.isFinite(minObsDist) ? Math.min(2.0, minObsDist) * 12 : 24;

    if (slot.id === currentSlotId && !inCone && !tooClose) {
      score += 25;
    }

    if (score > bestScore) {
      bestScore = score;
      bestSlot = slot;
    }
  }

  return bestSlot;
}

function segmentIntersectsAABB(x0: number, z0: number, x1: number, z1: number, hx: number, hz: number): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (x0 < -hx || x0 > hx) return false;
  } else {
    let tx1 = (-hx - x0) / dx;
    let tx2 = (hx - x0) / dx;
    if (tx1 > tx2) {
      const tmp = tx1;
      tx1 = tx2;
      tx2 = tmp;
    }
    tMin = Math.max(tMin, tx1);
    tMax = Math.min(tMax, tx2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-8) {
    if (z0 < -hz || z0 > hz) return false;
  } else {
    let tz1 = (-hz - z0) / dz;
    let tz2 = (hz - z0) / dz;
    if (tz1 > tz2) {
      const tmp = tz1;
      tz1 = tz2;
      tz2 = tmp;
    }
    tMin = Math.max(tMin, tz1);
    tMax = Math.min(tMax, tz2);
    if (tMin > tMax) return false;
  }

  return tMax >= tMin && tMax > 1e-6 && tMin < 1 - 1e-6;
}

function segmentDistanceToPoint(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  px: number,
  pz: number,
): { dist: number; projX: number; projZ: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 1e-9 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
  const projX = ax + dx * t;
  const projZ = az + dz * t;
  return { dist: Math.hypot(px - projX, pz - projZ), projX, projZ };
}

function segmentIntersectsCircle(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  r: number,
): boolean {
  return segmentDistanceToPoint(ax, az, bx, bz, cx, cz).dist < r;
}

function buildPerimeterRing(spec: TableSpec): readonly [number, number][] {
  const limX = ROOM_HX - ROOM_WALL_MARGIN;
  const limZ = ROOM_HZ - ROOM_WALL_MARGIN;
  const keepX = spec.hl + spec.tableOut + TARGET_STAND_MARGIN;
  const keepZ = spec.hw + spec.tableOut + TARGET_STAND_MARGIN;
  const rx = Math.min(limX, keepX + RING_OFFSET);
  const rz = Math.min(limZ, keepZ + RING_OFFSET);
  const c = RING_CHAMFER;

  const raw: readonly (readonly [number, number])[] = [
    [-rx + c, -rz],
    [rx - c, -rz],
    [rx, -rz + c],
    [rx, rz - c],
    [rx - c, rz],
    [-rx + c, rz],
    [-rx, rz - c],
    [-rx, -rz + c],
  ];

  return raw.map(([x, z]) => enforceClearance(x, z, spec, TARGET_STAND_MARGIN));
}

function insertCircleDetour(
  points: readonly [number, number][],
  cx: number,
  cz: number,
  avoidR: number,
  detourR: number,
  spec: TableSpec,
  keepX: number,
  keepZ: number,
): [number, number][] {
  const out: [number, number][] = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const hit = segmentDistanceToPoint(a[0], a[1], b[0], b[1], cx, cz);
    if (hit.dist < avoidR) {
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len > 1e-6) {
        const nx = -dz / len;
        const nz = dx / len;
        const candA = enforceClearance(cx + nx * detourR, cz + nz * detourR, spec, TARGET_STAND_MARGIN);
        const candB = enforceClearance(cx - nx * detourR, cz - nz * detourR, spec, TARGET_STAND_MARGIN);
        const clearA =
          !segmentIntersectsAABB(a[0], a[1], candA[0], candA[1], keepX, keepZ) &&
          !segmentIntersectsAABB(candA[0], candA[1], b[0], b[1], keepX, keepZ);
        const clearB =
          !segmentIntersectsAABB(a[0], a[1], candB[0], candB[1], keepX, keepZ) &&
          !segmentIntersectsAABB(candB[0], candB[1], b[0], b[1], keepX, keepZ);

        const lenA = Math.hypot(candA[0] - a[0], candA[1] - a[1]) + Math.hypot(b[0] - candA[0], b[1] - candA[1]);
        const lenB = Math.hypot(candB[0] - a[0], candB[1] - a[1]) + Math.hypot(b[0] - candB[0], b[1] - candB[1]);

        if (clearA && (!clearB || lenA <= lenB)) {
          out.push(candA);
        } else if (clearB) {
          out.push(candB);
        }
      }
    }
    out.push(b);
  }
  return out;
}

function scorePolyline(
  pts: readonly [number, number][],
  keepX: number,
  keepZ: number,
  sight: SightlineQuery,
  obstacles: readonly (readonly [number, number])[],
): number {
  let cost = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (segmentIntersectsAABB(a[0], a[1], b[0], b[1], keepX, keepZ)) {
      return Infinity;
    }
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    cost += segLen;

    for (const f of STATIC_FURNITURE_OBSTACLES) {
      if (segmentIntersectsCircle(a[0], a[1], b[0], b[1], f.x, f.z, f.r)) {
        cost += 220;
      }
    }

    for (const obs of obstacles) {
      const d = segmentDistanceToPoint(a[0], a[1], b[0], b[1], obs[0], obs[1]).dist;
      if (d < PLAYER_OBSTACLE_R) {
        cost += 40 + (PLAYER_OBSTACLE_R - d) * 40;
      }
    }

    if (sight.active && segLen > 1e-4) {
      const samples = Math.max(2, Math.ceil(segLen / 0.25));
      for (let s = 1; s < samples; s++) {
        const t = s / samples;
        const sx = a[0] + (b[0] - a[0]) * t;
        const sz = a[1] + (b[1] - a[1]) * t;
        if (isPointInSightlineCone(sx, sz, sight)) {
          cost += (segLen / samples) * 6;
        }
      }
    }
  }
  return cost;
}

function cleanWaypoints(pts: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    const prev = out.length > 0 ? out[out.length - 1] : pts[0];
    if (Math.hypot(pts[i][0] - prev[0], pts[i][1] - prev[1]) > 1e-4 || i === pts.length - 1) {
      out.push([pts[i][0], pts[i][1]]);
    }
  }
  if (out.length === 0) {
    const last = pts[pts.length - 1];
    out.push([last[0], last[1]]);
  }
  return out;
}

export function planRefereePath(
  from: readonly [number, number],
  to: readonly [number, number],
  spec: TableSpec,
  sight: SightlineQuery,
  obstacles: readonly (readonly [number, number])[],
): [number, number][] {
  const start: [number, number] = [from[0], from[1]];
  const goal: [number, number] = [to[0], to[1]];
  if (Math.hypot(goal[0] - start[0], goal[1] - start[1]) < 1e-4) {
    return [goal];
  }

  const keepX = spec.hl + spec.tableOut + TARGET_STAND_MARGIN - 1e-4;
  const keepZ = spec.hw + spec.tableOut + TARGET_STAND_MARGIN - 1e-4;

  const hitsTable = segmentIntersectsAABB(start[0], start[1], goal[0], goal[1], keepX, keepZ);
  const hitsFurniture = STATIC_FURNITURE_OBSTACLES.some((f) =>
    segmentIntersectsCircle(start[0], start[1], goal[0], goal[1], f.x, f.z, f.r),
  );
  const hitsPlayer = obstacles.some((obs) =>
    segmentIntersectsCircle(start[0], start[1], goal[0], goal[1], obs[0], obs[1], PLAYER_OBSTACLE_R),
  );

  if (!hitsTable && !hitsFurniture && !hitsPlayer) {
    return [goal];
  }

  const ring = buildPerimeterRing(spec);
  const n = ring.length;

  const entryIndices = Array.from({ length: n }, (_, i) => i)
    .filter((i) => !segmentIntersectsAABB(start[0], start[1], ring[i][0], ring[i][1], keepX, keepZ))
    .sort(
      (a, b) =>
        Math.hypot(ring[a][0] - start[0], ring[a][1] - start[1]) -
        Math.hypot(ring[b][0] - start[0], ring[b][1] - start[1]),
    )
    .slice(0, 3);

  const exitIndices = Array.from({ length: n }, (_, i) => i)
    .filter((i) => !segmentIntersectsAABB(ring[i][0], ring[i][1], goal[0], goal[1], keepX, keepZ))
    .sort(
      (a, b) =>
        Math.hypot(ring[a][0] - goal[0], ring[a][1] - goal[1]) - Math.hypot(ring[b][0] - goal[0], ring[b][1] - goal[1]),
    )
    .slice(0, 3);

  let bestPath: [number, number][] = [goal];
  let bestCost = Infinity;

  const tryCandidate = (rawPts: [number, number][]): void => {
    let pts = rawPts.slice();
    for (const f of STATIC_FURNITURE_OBSTACLES) {
      if (
        pts.some(
          (p, idx) =>
            idx < pts.length - 1 &&
            segmentIntersectsCircle(p[0], p[1], pts[idx + 1][0], pts[idx + 1][1], f.x, f.z, f.r),
        )
      ) {
        pts = insertCircleDetour(pts, f.x, f.z, f.r, f.r + 0.08, spec, keepX, keepZ);
      }
    }
    for (const obs of obstacles) {
      if (
        pts.some(
          (p, idx) =>
            idx < pts.length - 1 &&
            segmentIntersectsCircle(p[0], p[1], pts[idx + 1][0], pts[idx + 1][1], obs[0], obs[1], PLAYER_OBSTACLE_R),
        )
      ) {
        pts = insertCircleDetour(pts, obs[0], obs[1], PLAYER_OBSTACLE_R, PLAYER_OBSTACLE_R + 0.12, spec, keepX, keepZ);
      }
    }
    const cost = scorePolyline(pts, keepX, keepZ, sight, obstacles);
    if (cost < bestCost) {
      bestCost = cost;
      bestPath = cleanWaypoints(pts);
    }
  };

  if (!hitsTable) {
    tryCandidate([start, goal]);
  }

  for (const ei of entryIndices) {
    for (const xi of exitIndices) {
      for (const dir of [1, -1] as const) {
        const pts: [number, number][] = [start, ring[ei]];
        let cur = ei;
        while (cur !== xi) {
          cur = (cur + dir + n) % n;
          pts.push(ring[cur]);
        }
        pts.push(goal);
        tryCandidate(pts);
      }
    }
  }

  return bestPath;
}

export function applyLocalAvoidance(
  x: number,
  z: number,
  vx: number,
  vz: number,
  spec: TableSpec,
  obstacles: readonly (readonly [number, number])[],
): [number, number] {
  let px = x;
  let pz = z;

  const pushCircle = (cx: number, cz: number, minR: number): void => {
    const dx = px - cx;
    const dz = pz - cz;
    const d = Math.hypot(dx, dz);
    if (d < minR) {
      const nx = d > 1e-6 ? dx / d : 1;
      const nz = d > 1e-6 ? dz / d : 0;
      const pen = minR - d;
      let tx = -nz;
      let tz = nx;
      if (tx * vx + tz * vz < 0) {
        tx = -tx;
        tz = -tz;
      }
      px += nx * pen + tx * pen * 0.35;
      pz += nz * pen + tz * pen * 0.35;
    }
  };

  for (const obs of obstacles) {
    pushCircle(obs[0], obs[1], LOCAL_AVOID_MIN_SEP);
  }
  for (const f of STATIC_FURNITURE_OBSTACLES) {
    pushCircle(f.x, f.z, f.r);
  }

  return enforceClearance(px, pz, spec, LOCAL_AVOID_TABLE_MARGIN);
}
