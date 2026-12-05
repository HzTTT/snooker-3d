import { ROOM_HX, ROOM_HZ } from '../../shared/constants.ts';
import type { TableSpec } from '../../shared/variants.ts';

export const ARMCHAIR_XS: readonly number[] = [-1.55, 0, 1.55];
export const ARMCHAIR_Z = ROOM_HZ - 0.5;
export const SIDE_TABLE_XS: readonly number[] = [-0.775, 0.775];
export const ARMCHAIR_SEAT_H = 0.46;
export const TROPHY_TABLE_X = 0;
export const TROPHY_TABLE_Z = -ROOM_HZ + 0.45;
export const TROPHY_TABLE_R = 0.27;

export type SmartSlotKind = 'armchair' | 'standing';

export interface SmartSlot {
  readonly id: string;
  readonly kind: SmartSlotKind;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly seatOffsetY: number;
}

export interface SightlineQuery {
  readonly cueX: number;
  readonly cueZ: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly active: boolean;
}

export interface AssignOffTurnSlotsParams {
  readonly playerCount: number;
  readonly activeSeat: number;
  readonly spec: TableSpec;
  readonly sight: SightlineQuery;
  readonly preferredKinds?: Readonly<Record<number, SmartSlotKind>>;
}

const ROOM_WALL_MARGIN = 0.36;
const STANDING_WALL_MARGIN = 0.58;
const STANDING_TABLE_KEEP_PAD = 0.48;
const SIGHT_FWD_MIN = -0.15;
const SIGHT_FWD_MAX = 5.5;
const SIGHT_FWD_BASE_HALF_W = 0.52;
const SIGHT_FWD_TAN = Math.tan(0.24);
const SIGHT_REAR_MIN = -2.25;
const SIGHT_REAR_HALF_W = 0.85;
const PERIPH_MIN_ALONG = 0.5;
const PERIPH_CAM_BACK = 0.94;
const PERIPH_MIN_CAM_ANGLE_RAD = (15 * Math.PI) / 180;
const PERIPH_MAX_CAM_ANGLE_RAD = (31 * Math.PI) / 180;
const PERIPH_IDEAL_CAM_ANGLE_RAD = (22 * Math.PI) / 180;
const PERIPH_HALF_SPAN_RAD = (10 * Math.PI) / 180;

const CHAIR_ORDER_BY_SEAT: readonly (readonly number[])[] = [
  [0, 2, 1],
  [2, 0, 1],
  [1, 0, 2],
  [1, 2, 0],
];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function buildRoomSmartSlots(spec: TableSpec): readonly SmartSlot[] {
  const slots: SmartSlot[] = [];

  const chairZ = Math.min(ROOM_HZ - ROOM_WALL_MARGIN, ARMCHAIR_Z - 0.04);
  for (let i = 0; i < ARMCHAIR_XS.length; i++) {
    slots.push({
      id: `chair-${i}`,
      kind: 'armchair',
      x: ARMCHAIR_XS[i],
      z: chairZ,
      yaw: -Math.PI / 2,
      seatOffsetY: ARMCHAIR_SEAT_H,
    });
  }

  const tableKeepX = spec.hl + spec.tableOut + STANDING_TABLE_KEEP_PAD;
  const tableKeepZ = spec.hw + spec.tableOut + STANDING_TABLE_KEEP_PAD;
  const maxStandX = ROOM_HX - STANDING_WALL_MARGIN;
  const maxStandZ = ROOM_HZ - STANDING_WALL_MARGIN;

  const northZ = -Math.min(maxStandZ, Math.max(tableKeepZ + 0.35, 2.35));
  const baulkX = -Math.min(maxStandX, Math.max(tableKeepX + 0.35, 2.85));
  const topX = Math.min(maxStandX, Math.max(tableKeepX + 0.35, 2.85));

  const standingDefs: readonly (readonly [string, number, number])[] = [
    ['stand-north-l', -1.5, northZ],
    ['stand-north-c', 0, northZ],
    ['stand-north-r', 1.5, northZ],
    ['stand-baulk-l', baulkX, -1.85],
    ['stand-baulk-r', baulkX, 1.85],
    ['stand-top-l', topX, -1.85],
    ['stand-top-r', topX, 1.85],
  ];

  for (const [id, x, z] of standingDefs) {
    slots.push({
      id,
      kind: 'standing',
      x,
      z,
      yaw: Math.atan2(-z, -x),
      seatOffsetY: 0,
    });
  }

  return slots;
}

export function sightlineClearance(px: number, pz: number, sight: SightlineQuery): number {
  if (!sight.active) return Infinity;
  const len = Math.hypot(sight.dirX, sight.dirZ);
  if (len < 1e-6) return Infinity;
  const ux = sight.dirX / len;
  const uz = sight.dirZ / len;
  const rx = px - sight.cueX;
  const rz = pz - sight.cueZ;
  const along = rx * ux + rz * uz;
  const perp = Math.abs(-rx * uz + rz * ux);

  if (along > SIGHT_FWD_MIN && along < SIGHT_FWD_MAX) {
    const halfW = SIGHT_FWD_BASE_HALF_W + Math.max(0, along) * SIGHT_FWD_TAN;
    return perp - halfW;
  }
  if (along <= SIGHT_FWD_MIN && along > SIGHT_REAR_MIN) {
    return perp - SIGHT_REAR_HALF_W;
  }

  const endDist = along >= SIGHT_FWD_MAX ? along - SIGHT_FWD_MAX : SIGHT_REAR_MIN - along;
  return Math.max(endDist, perp);
}

export function isPointInSightlineCone(px: number, pz: number, sight: SightlineQuery): boolean {
  if (!sight.active) return false;
  const len = Math.hypot(sight.dirX, sight.dirZ);
  if (len < 1e-6) return false;
  const ux = sight.dirX / len;
  const uz = sight.dirZ / len;
  const rx = px - sight.cueX;
  const rz = pz - sight.cueZ;
  const along = rx * ux + rz * uz;
  const perp = Math.abs(-rx * uz + rz * ux);

  if (along > SIGHT_FWD_MIN && along < SIGHT_FWD_MAX) {
    return perp < SIGHT_FWD_BASE_HALF_W + Math.max(0, along) * SIGHT_FWD_TAN;
  }
  if (along <= SIGHT_FWD_MIN && along > SIGHT_REAR_MIN) {
    return perp < SIGHT_REAR_HALF_W;
  }
  return false;
}

export function clampOutsideTable(
  x: number,
  z: number,
  spec: TableSpec,
  margin = 0.14,
): [number, number] {
  const limX = ROOM_HX - ROOM_WALL_MARGIN;
  const limZ = ROOM_HZ - ROOM_WALL_MARGIN;
  let cx = clamp(Number.isFinite(x) ? x : 0, -limX, limX);
  let cz = clamp(Number.isFinite(z) ? z : 0, -limZ, limZ);

  const keepX = spec.hl + spec.tableOut + Math.max(0, margin);
  const keepZ = spec.hw + spec.tableOut + Math.max(0, margin);

  if (Math.abs(cx) < keepX && Math.abs(cz) < keepZ) {
    const penX = keepX - Math.abs(cx);
    const penZ = keepZ - Math.abs(cz);
    if (penX <= penZ) {
      cx = (cx >= 0 ? 1 : -1) * Math.min(keepX, limX);
    } else {
      cz = (cz >= 0 ? 1 : -1) * Math.min(keepZ, limZ);
    }
  }

  const trophyClear = TROPHY_TABLE_R + Math.max(0.14, margin);
  const tdx = cx - TROPHY_TABLE_X;
  const tdz = cz - TROPHY_TABLE_Z;
  const tDist = Math.hypot(tdx, tdz);
  if (tDist < trophyClear) {
    if (tDist > 1e-6) {
      cx = TROPHY_TABLE_X + (tdx / tDist) * trophyClear;
      cz = TROPHY_TABLE_Z + (tdz / tDist) * trophyClear;
    } else {
      cz = TROPHY_TABLE_Z + trophyClear;
    }
  }

  return [clamp(cx, -limX, limX), clamp(cz, -limZ, limZ)];
}

function forwardPeripheralBonus(px: number, pz: number, sight: SightlineQuery): number {
  if (!sight.active) return 0;
  const len = Math.hypot(sight.dirX, sight.dirZ);
  if (len < 1e-6) return 0;
  const ux = sight.dirX / len;
  const uz = sight.dirZ / len;
  const rx = px - sight.cueX;
  const rz = pz - sight.cueZ;
  const along = rx * ux + rz * uz;
  if (along <= PERIPH_MIN_ALONG) return 0;
  const perp = Math.abs(-rx * uz + rz * ux);
  const angleRad = Math.atan2(perp, along + PERIPH_CAM_BACK);
  if (angleRad < PERIPH_MIN_CAM_ANGLE_RAD || angleRad > PERIPH_MAX_CAM_ANGLE_RAD) return 0;
  const closeness = Math.max(0, 1 - Math.abs(angleRad - PERIPH_IDEAL_CAM_ANGLE_RAD) / PERIPH_HALF_SPAN_RAD);
  return 135 + closeness * 45;
}

export class SmartZoneAllocator {
  private readonly slotMemory = new Map<number, string>();

  reset(): void {
    this.slotMemory.clear();
  }

  getSlotById(id: string, spec: TableSpec): SmartSlot | null {
    const slots = buildRoomSmartSlots(spec);
    for (const slot of slots) {
      if (slot.id === id) return slot;
    }
    return null;
  }

  assignOffTurnSlots(params: AssignOffTurnSlotsParams): Map<number, SmartSlot> {
    const { playerCount, activeSeat, spec, sight, preferredKinds } = params;
    const slots = buildRoomSmartSlots(spec);
    const assigned = new Map<number, SmartSlot>();
    const usedIds = new Set<string>();

    this.slotMemory.delete(activeSeat);

    const offTurnSeats: number[] = [];
    for (let seat = 0; seat < playerCount; seat++) {
      if (seat !== activeSeat) offTurnSeats.push(seat);
    }

    const slotById = new Map<string, SmartSlot>(slots.map((s) => [s.id, s]));
    const hasSafePeripheralArmchair =
      sight.active
      && slots.some(
        (s) =>
          s.kind === 'armchair'
          && !isPointInSightlineCone(s.x, s.z, sight)
          && forwardPeripheralBonus(s.x, s.z, sight) > 0,
      );
    const unresolved: number[] = [];

    for (const seat of offTurnSeats) {
      const prevId = this.slotMemory.get(seat);
      const explicitPref = preferredKinds?.[seat];
      const prefKind: SmartSlotKind = explicitPref ?? 'armchair';
      const keepArmchairPref = !sight.active || explicitPref === 'armchair' || hasSafePeripheralArmchair;
      const prevSlot = prevId ? slotById.get(prevId) : undefined;
      if (
        prevSlot
        && !usedIds.has(prevSlot.id)
        && !isPointInSightlineCone(prevSlot.x, prevSlot.z, sight)
        && (explicitPref === undefined || prevSlot.kind === prefKind)
      ) {
        const prevPeriph = forwardPeripheralBonus(prevSlot.x, prevSlot.z, sight);
        const wantsPeripheralUpgrade =
          sight.active
          && prevPeriph <= 0
          && slots.some((s) => {
            if (usedIds.has(s.id) || isPointInSightlineCone(s.x, s.z, sight)) return false;
            if (forwardPeripheralBonus(s.x, s.z, sight) <= 0) return false;
            if (explicitPref !== undefined) return s.kind === explicitPref;
            return keepArmchairPref ? s.kind === 'armchair' : true;
          });
        const anySafePreferred =
          !keepArmchairPref
          || prevSlot.kind === prefKind
          || !slots.some(
            (s) =>
              s.kind === prefKind
              && !usedIds.has(s.id)
              && !isPointInSightlineCone(s.x, s.z, sight),
          );
        if (anySafePreferred && !wantsPeripheralUpgrade) {
          assigned.set(seat, prevSlot);
          usedIds.add(prevSlot.id);
          continue;
        }
      }
      unresolved.push(seat);
    }

    for (const seat of unresolved) {
      const explicitPref = preferredKinds?.[seat];
      const prefKind: SmartSlotKind = explicitPref ?? 'armchair';
      const keepArmchairPref = !sight.active || explicitPref === 'armchair' || hasSafePeripheralArmchair;
      const prevId = this.slotMemory.get(seat);
      const prevSlotMem = prevId ? slotById.get(prevId) : undefined;
      const chairOrder = CHAIR_ORDER_BY_SEAT[seat % CHAIR_ORDER_BY_SEAT.length];
      const hasPeripheralChoice =
        sight.active
        && slots.some((s) => {
          if (usedIds.has(s.id) || isPointInSightlineCone(s.x, s.z, sight)) return false;
          if (forwardPeripheralBonus(s.x, s.z, sight) <= 0) return false;
          return explicitPref === undefined || s.kind === explicitPref;
        });

      let bestSlot: SmartSlot | null = null;
      let bestScore = -Infinity;

      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (usedIds.has(slot.id)) continue;

        const inCone = isPointInSightlineCone(slot.x, slot.z, sight);
        const clearance = sightlineClearance(slot.x, slot.z, sight);
        const finiteClearance = Number.isFinite(clearance) ? Math.min(3.0, clearance) : 3.0;
        const periphBonus = !inCone ? forwardPeripheralBonus(slot.x, slot.z, sight) : 0;

        let score = 0;
        if (!inCone) {
          score += 1000 + periphBonus;
        }
        if (explicitPref !== undefined) {
          if (slot.kind === explicitPref) {
            score += 250;
          }
        } else if (slot.kind === 'armchair') {
          score += keepArmchairPref ? 120 : 40;
        }
        if (slot.id === prevId && !inCone && (!hasPeripheralChoice || periphBonus > 0)) {
          score += 65;
        }
        if (prevSlotMem && !inCone) {
          const travelDist = Math.hypot(slot.x - prevSlotMem.x, slot.z - prevSlotMem.z);
          score -= Math.min(6, travelDist) * 5;
        }
        if (slot.kind === 'armchair') {
          const chairIdx = i;
          const rank = chairOrder.indexOf(chairIdx);
          score += rank >= 0 ? (3 - rank) * 4 : 0;
        } else {
          score += ((seat + i) % 3) * 0.5;
        }
        score += finiteClearance * 10;

        if (score > bestScore) {
          bestScore = score;
          bestSlot = slot;
        }
      }

      if (bestSlot) {
        assigned.set(seat, bestSlot);
        usedIds.add(bestSlot.id);
        this.slotMemory.set(seat, bestSlot.id);
      }
    }

    return assigned;
  }
}
