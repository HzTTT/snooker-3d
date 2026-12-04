import {
  DEFAULT_CIGARETTE_ID,
  MAX_SMOKE_OPTICAL_DEPTH,
  getCigaretteBrand,
  resolveEffectiveCigaretteSpec,
} from './cigarettes.ts';
import type { CigaretteBrandId } from './cigarettes.ts';
import { CUE, ROOM_HX, ROOM_HZ } from './constants.ts';
import type { SetupMode } from './equipment.ts';
import { getTableGeometry } from './table.ts';
import type { TableSpec } from './variants.ts';

export const CHALK_STOCK_INITIAL = 1;
export const CHALK_TIP_RUB_STOCK_COST = 0.1;
export const CHALK_DUST_STOCK_COST = 0.25;
export const DISRUPTION_DR_WINDOW_MS = 22_000;
export const DISRUPTION_ACTION_LOCK_MS = 2200;

export type DisruptionKind = 'smoke' | 'chalk_dust';

export interface SeatDisruptionState {
  readonly cigaretteId: CigaretteBrandId;
  readonly puffsTotal: number;
  readonly puffsRemaining: number;
  readonly stubbedOut: boolean;
  readonly lastActionAt: number;
  readonly busyUntil: number;
}

export interface ShooterDrState {
  readonly shooterSeat: number;
  readonly recentCount: number;
  readonly resetAt: number;
}

export interface DisruptionSightline {
  readonly cueX: number;
  readonly cueZ: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly active: boolean;
}

export interface DisruptionEvent {
  readonly seat: number;
  readonly kind: DisruptionKind;
  readonly targetBall: number;
  readonly pocketId: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly standX: number;
  readonly standZ: number;
  readonly standYaw: number;
  readonly cigaretteId: CigaretteBrandId;
  readonly chalkColorHex: number;
  readonly puffIndex: number;
  readonly puffsRemaining: number;
  readonly puffsTotal: number;
  readonly stubbedOut: boolean;
  readonly durationSec: number;
  readonly opticalDepthCap: number;
  readonly drScale: number;
  readonly seed: number;
  readonly ts: number;
}

export type DisruptionRejectReason =
  | 'game_over'
  | 'bad_seat'
  | 'shooter_turn'
  | 'busy'
  | 'phase_locked'
  | 'cigarette_finished'
  | 'no_chalk_stock'
  | 'dr_immune'
  | 'no_target';

export interface DisruptionValidationSuccess {
  readonly ok: true;
  readonly event: DisruptionEvent;
  readonly nextSeatState: SeatDisruptionState;
  readonly nextDrState: ShooterDrState;
}

export interface DisruptionValidationFailure {
  readonly ok: false;
  readonly reason: DisruptionRejectReason;
}

export type DisruptionValidationResult = DisruptionValidationSuccess | DisruptionValidationFailure;

const ROOM_WALL_MARGIN = 0.36;
const STAND_TABLE_MARGIN = 0.26;
const SIGHT_FWD_MIN = -0.15;
const SIGHT_FWD_MAX = 5.5;
const SIGHT_FWD_BASE_HALF_W = 0.52;
const SIGHT_FWD_TAN = Math.tan(0.24);
const SIGHT_REAR_MIN = -2.25;
const SIGHT_REAR_HALF_W = 0.85;
const CHALK_DUST_DURATION_SEC = 7.5;
const CHALK_DUST_OPTICAL_DEPTH = 0.92;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v >= 1 ? 1 : v;
}

export function quantizeChalkStock(v: number): number {
  return Math.round(clamp01(v) * 1000) / 1000;
}

export function consumeChalkStock(current: number, cost: number): number {
  const cur = quantizeChalkStock(current);
  const c = Number.isFinite(cost) && cost > 0 ? cost : 0;
  return quantizeChalkStock(cur - c);
}

export function chalkStockCostForTipRub(prevTipChalk: number, amount: number): number {
  const prev = clamp01(prevTipChalk);
  const amt = clamp01(amount);
  const applied = Math.min(1 - prev, amt);
  if (applied <= 0) return 0;
  return quantizeChalkStock(applied * CHALK_TIP_RUB_STOCK_COST);
}

export function canDustChalk(stock: number | undefined): boolean {
  const cur = stock === undefined ? CHALK_STOCK_INITIAL : quantizeChalkStock(stock);
  return cur + 1e-6 >= CHALK_DUST_STOCK_COST;
}

export function createSeatDisruptionState(
  cigaretteId: CigaretteBrandId = DEFAULT_CIGARETTE_ID,
  setupMode: SetupMode = 'open',
): SeatDisruptionState {
  const brand = getCigaretteBrand(cigaretteId);
  const spec = resolveEffectiveCigaretteSpec(brand.id, setupMode);
  return {
    cigaretteId: brand.id,
    puffsTotal: spec.puffsPerFrame,
    puffsRemaining: spec.puffsPerFrame,
    stubbedOut: false,
    lastActionAt: 0,
    busyUntil: 0,
  };
}

export function createSeatDisruptionStates(
  playerCount: number,
  cigaretteIds?: readonly (CigaretteBrandId | undefined)[],
  setupMode: SetupMode = 'open',
): SeatDisruptionState[] {
  const count = Math.max(1, Math.floor(playerCount));
  return Array.from({ length: count }, (_, i) =>
    createSeatDisruptionState(cigaretteIds?.[i] ?? DEFAULT_CIGARETTE_ID, setupMode),
  );
}

function sanitizeSightline(sight: DisruptionSightline): DisruptionSightline {
  const cueX = Number.isFinite(sight.cueX) ? sight.cueX : 0;
  const cueZ = Number.isFinite(sight.cueZ) ? sight.cueZ : 0;
  const dirX = Number.isFinite(sight.dirX) ? sight.dirX : 1;
  const dirZ = Number.isFinite(sight.dirZ) ? sight.dirZ : 0;
  return {
    cueX,
    cueZ,
    dirX,
    dirZ,
    active: Boolean(sight.active) && Math.hypot(dirX, dirZ) > 1e-6,
  };
}

export function createInitialDrState(shooterSeat = 0): ShooterDrState {
  return {
    shooterSeat,
    recentCount: 0,
    resetAt: 0,
  };
}

export function computeDrScale(
  drState: ShooterDrState,
  shooterSeat: number,
  nowMs: number,
): number {
  if (drState.shooterSeat !== shooterSeat || nowMs >= drState.resetAt || drState.recentCount <= 0) {
    return 1.0;
  }
  if (drState.recentCount === 1) return 0.68;
  return 0;
}

function advanceDrState(
  drState: ShooterDrState,
  shooterSeat: number,
  nowMs: number,
): ShooterDrState {
  const active = drState.shooterSeat === shooterSeat && nowMs < drState.resetAt;
  const nextCount = active ? drState.recentCount + 1 : 1;
  return {
    shooterSeat,
    recentCount: nextCount,
    resetAt: nowMs + DISRUPTION_DR_WINDOW_MS,
  };
}

export function clampStandOutsideTable(
  x: number,
  z: number,
  spec: TableSpec,
  margin = STAND_TABLE_MARGIN,
): [number, number] {
  const limX = ROOM_HX - ROOM_WALL_MARGIN;
  const limZ = ROOM_HZ - ROOM_WALL_MARGIN;
  let cx = clamp(Number.isFinite(x) ? x : 0, -limX, limX);
  let cz = clamp(Number.isFinite(z) ? z : 0, -limZ, limZ);

  const keepX = spec.hl + spec.tableOut + Math.max(0.08, margin);
  const keepZ = spec.hw + spec.tableOut + Math.max(0.08, margin);

  if (Math.abs(cx) < keepX && Math.abs(cz) < keepZ) {
    const penX = keepX - Math.abs(cx);
    const penZ = keepZ - Math.abs(cz);
    if (penX <= penZ) {
      cx = (cx >= 0 ? 1 : -1) * Math.min(keepX, limX);
    } else {
      cz = (cz >= 0 ? 1 : -1) * Math.min(keepZ, limZ);
    }
  }

  return [clamp(cx, -limX, limX), clamp(cz, -limZ, limZ)];
}

function sightClearance(px: number, pz: number, sight: DisruptionSightline): number {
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

function isInRearCueZone(px: number, pz: number, sight: DisruptionSightline): boolean {
  if (!sight.active) return false;
  const len = Math.hypot(sight.dirX, sight.dirZ);
  if (len < 1e-6) return false;
  const ux = sight.dirX / len;
  const uz = sight.dirZ / len;
  const rx = px - sight.cueX;
  const rz = pz - sight.cueZ;
  const along = rx * ux + rz * uz;
  const perp = Math.abs(-rx * uz + rz * ux);
  return along <= 0.15 && along >= -2.4 && perp < 0.95;
}

export interface SmokeSpatialParams {
  readonly xz: readonly number[];
  readonly on: readonly boolean[];
  readonly spec: TableSpec;
  readonly sight: DisruptionSightline;
  readonly preferredBall?: number;
}

export interface SmokeSpatialTarget {
  readonly targetBall: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly standX: number;
  readonly standZ: number;
  readonly standYaw: number;
}

export function pickSmokeTargetAndStand(params: SmokeSpatialParams): SmokeSpatialTarget | null {
  const { xz, on, spec, preferredBall } = params;
  const sight = sanitizeSightline(params.sight);
  const numBalls = on.length;

  let targetBall = -1;
  if (
    preferredBall !== undefined &&
    Number.isInteger(preferredBall) &&
    preferredBall > CUE &&
    preferredBall < numBalls &&
    on[preferredBall] &&
    Number.isFinite(xz[preferredBall * 2]) &&
    Number.isFinite(xz[preferredBall * 2 + 1])
  ) {
    targetBall = preferredBall;
  }

  if (targetBall < 0) {
    const len = Math.hypot(sight.dirX, sight.dirZ);
    const hasSight = sight.active && len > 1e-6;
    const ux = hasSight ? sight.dirX / len : 1;
    const uz = hasSight ? sight.dirZ / len : 0;

    let bestScore = Infinity;
    for (let b = 1; b < numBalls; b++) {
      if (!on[b]) continue;
      const bx = xz[b * 2];
      const bz = xz[b * 2 + 1];
      if (!Number.isFinite(bx) || !Number.isFinite(bz)) continue;

      if (hasSight) {
        const rx = bx - sight.cueX;
        const rz = bz - sight.cueZ;
        const along = rx * ux + rz * uz;
        const perp = Math.abs(-rx * uz + rz * ux);
        const forwardPenalty = along > 0.04 ? 0 : 10 + Math.abs(along) * 4;
        const score = perp * 3.5 + Math.max(0, along) * 0.28 + forwardPenalty;
        if (score < bestScore) {
          bestScore = score;
          targetBall = b;
        }
      } else {
        const cueX = on[CUE] && Number.isFinite(xz[0]) ? xz[0] : 0;
        const cueZ = on[CUE] && Number.isFinite(xz[1]) ? xz[1] : 0;
        const dCue = on[CUE] ? Math.hypot(bx - cueX, bz - cueZ) : Math.hypot(bx, bz);
        if (dCue < bestScore) {
          bestScore = dCue;
          targetBall = b;
        }
      }
    }
  }

  if (targetBall <= CUE) {
    return null;
  }

  const targetX = xz[targetBall * 2];
  const targetZ = xz[targetBall * 2 + 1];
  if (!Number.isFinite(targetX) || !Number.isFinite(targetZ)) {
    return null;
  }

  let bestStandX = 0;
  let bestStandZ = spec.hw + spec.tableOut + STAND_TABLE_MARGIN;
  let bestStandScore = -Infinity;

  const candidateCount = 24;
  for (let i = 0; i < candidateCount; i++) {
    const theta = (i / candidateCount) * Math.PI * 2;
    const probeR = Math.max(spec.hl, spec.hw) * 0.9 + 0.55;
    const rawX = targetX + Math.cos(theta) * probeR;
    const rawZ = targetZ + Math.sin(theta) * probeR;
    const [sx, sz] = clampStandOutsideTable(rawX, rawZ, spec, STAND_TABLE_MARGIN);

    if (isInRearCueZone(sx, sz, sight)) continue;

    const distToBall = Math.hypot(sx - targetX, sz - targetZ);
    if (distToBall > 2.2) continue;

    const clear = sightClearance(sx, sz, sight);
    if (clear < -0.18) continue;

    const distPenalty = Math.abs(distToBall - 0.95) * 1.8;
    const flankBonus = clear >= 0 && clear <= 0.65 ? 1.4 - clear : Math.max(-2, 0.5 - Math.abs(clear));
    const score = flankBonus - distPenalty;

    if (score > bestStandScore) {
      bestStandScore = score;
      bestStandX = sx;
      bestStandZ = sz;
    }
  }

  if (bestStandScore === -Infinity) {
    const sideSign = targetZ >= 0 ? 1 : -1;
    const [sx, sz] = clampStandOutsideTable(
      targetX,
      sideSign * (spec.hw + spec.tableOut + STAND_TABLE_MARGIN),
      spec,
      STAND_TABLE_MARGIN,
    );
    bestStandX = sx;
    bestStandZ = sz;
  }

  const standYaw = Math.atan2(targetZ - bestStandZ, targetX - bestStandX);
  return {
    targetBall,
    targetX,
    targetZ,
    standX: bestStandX,
    standZ: bestStandZ,
    standYaw,
  };
}

export interface ChalkDustSpatialParams {
  readonly spec: TableSpec;
  readonly sight: DisruptionSightline;
  readonly preferredPocket?: number;
}

export interface ChalkDustSpatialTarget {
  readonly pocketId: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly standX: number;
  readonly standZ: number;
  readonly standYaw: number;
}

export function pickChalkDustPocketAndStand(params: ChalkDustSpatialParams): ChalkDustSpatialTarget {
  const { spec, preferredPocket } = params;
  const sight = sanitizeSightline(params.sight);
  const geo = getTableGeometry(spec);
  const pockets = geo.pockets;

  let pocket = pockets[4] ?? pockets[0];
  if (
    preferredPocket !== undefined &&
    Number.isInteger(preferredPocket) &&
    preferredPocket >= 0 &&
    preferredPocket < pockets.length
  ) {
    pocket = pockets[preferredPocket];
  } else if (sight.active && Math.hypot(sight.dirX, sight.dirZ) > 1e-6) {
    const len = Math.hypot(sight.dirX, sight.dirZ);
    const ux = sight.dirX / len;
    const uz = sight.dirZ / len;
    let bestScore = -Infinity;
    for (const p of pockets) {
      const rx = p.px - sight.cueX;
      const rz = p.pz - sight.cueZ;
      const pLen = Math.hypot(rx, rz);
      if (pLen < 1e-6) continue;
      const dot = (rx * ux + rz * uz) / pLen;
      if (dot > bestScore) {
        bestScore = dot;
        pocket = p;
      }
    }
  } else {
    let bestForward = -Infinity;
    for (const p of pockets) {
      const score = p.px - sight.cueX;
      if (score > bestForward) {
        bestForward = score;
        pocket = p;
      }
    }
  }

  const outLen = Math.hypot(pocket.px, pocket.pz);
  const outX = outLen > 1e-6 ? pocket.px / outLen : 0;
  const outZ = outLen > 1e-6 ? pocket.pz / outLen : 1;
  const probeX = pocket.px + outX * 0.55;
  const probeZ = pocket.pz + outZ * 0.55;
  const [standX, standZ] = clampStandOutsideTable(probeX, probeZ, spec, STAND_TABLE_MARGIN);
  const standYaw = Math.atan2(pocket.pz - standZ, pocket.px - standX);

  return {
    pocketId: pocket.id,
    targetX: pocket.px,
    targetZ: pocket.pz,
    standX,
    standZ,
    standYaw,
  };
}

export interface ValidateDisruptionParams {
  readonly seat: number;
  readonly kind: DisruptionKind;
  readonly seatStates: readonly SeatDisruptionState[];
  readonly drState: ShooterDrState;
  readonly shooterSeat: number;
  readonly shooterActivity?: string;
  readonly phaseOver: boolean;
  readonly chalkStock: number;
  readonly chalkColorHex: number;
  readonly xz: readonly number[];
  readonly on: readonly boolean[];
  readonly spec: TableSpec;
  readonly sight: DisruptionSightline;
  readonly nowMs: number;
  readonly bypassDr?: boolean;
  readonly allowShooterSelf?: boolean;
  readonly setupMode?: SetupMode;
  readonly preferredBall?: number;
  readonly preferredPocket?: number;
}

export function validateAndConsumeDisruption(
  params: ValidateDisruptionParams,
): DisruptionValidationResult {
  const {
    seat,
    kind,
    seatStates,
    drState,
    shooterSeat,
    shooterActivity,
    phaseOver,
    chalkStock,
    chalkColorHex,
    xz,
    on,
    spec,
    nowMs: rawNowMs,
    bypassDr = false,
    allowShooterSelf = false,
    setupMode = 'open',
    preferredBall,
    preferredPocket,
  } = params;

  const nowMs = Number.isFinite(rawNowMs) ? rawNowMs : 0;
  const safeChalkStock = Number.isFinite(chalkStock) ? chalkStock : CHALK_STOCK_INITIAL;
  const sight = sanitizeSightline(params.sight);

  if (phaseOver) {
    return { ok: false, reason: 'game_over' };
  }
  if (!Number.isInteger(seat) || seat < 0 || seat >= seatStates.length) {
    return { ok: false, reason: 'bad_seat' };
  }
  if (!allowShooterSelf && seat === shooterSeat) {
    return { ok: false, reason: 'shooter_turn' };
  }

  const curSeat = seatStates[seat];
  if (nowMs < curSeat.busyUntil) {
    return { ok: false, reason: 'busy' };
  }

  if (shooterActivity === 'feathering' || shooterActivity === 'stroking') {
    return { ok: false, reason: 'phase_locked' };
  }

  const drScale = bypassDr ? 1.0 : computeDrScale(drState, shooterSeat, nowMs);
  if (drScale <= 0) {
    return { ok: false, reason: 'dr_immune' };
  }

  const brand = getCigaretteBrand(curSeat.cigaretteId);
  const effSpec = resolveEffectiveCigaretteSpec(brand.id, setupMode);
  let nextSeatState: SeatDisruptionState;
  let puffIndex = 0;

  if (kind === 'smoke') {
    if (curSeat.stubbedOut || curSeat.puffsRemaining <= 0) {
      return { ok: false, reason: 'cigarette_finished' };
    }
    const nextRemaining = Math.max(0, curSeat.puffsRemaining - 1);
    const stubbedOut = nextRemaining === 0;
    puffIndex = curSeat.puffsTotal - nextRemaining;
    nextSeatState = {
      ...curSeat,
      puffsRemaining: nextRemaining,
      stubbedOut,
      lastActionAt: nowMs,
      busyUntil: nowMs + DISRUPTION_ACTION_LOCK_MS,
    };
  } else {
    if (!canDustChalk(safeChalkStock)) {
      return { ok: false, reason: 'no_chalk_stock' };
    }
    nextSeatState = {
      ...curSeat,
      lastActionAt: nowMs,
      busyUntil: nowMs + DISRUPTION_ACTION_LOCK_MS,
    };
  }

  const nextDrState = bypassDr ? drState : advanceDrState(drState, shooterSeat, nowMs);
  const seed = ((nowMs | 0) ^ ((seat + 1) * 0x9e3779b9) ^ (puffIndex * 0x85ebca6b)) >>> 0;

  if (kind === 'smoke') {
    const spatial = pickSmokeTargetAndStand({
      xz,
      on,
      spec,
      sight,
      preferredBall,
    });
    if (!spatial) {
      return { ok: false, reason: 'no_target' };
    }
    const opticalDepthCap = Math.min(
      MAX_SMOKE_OPTICAL_DEPTH,
      effSpec.opticalDepth * drScale,
    );
    const durationSec = effSpec.durationSec * (drScale < 1 ? 0.78 : 1);
    return {
      ok: true,
      nextSeatState,
      nextDrState,
      event: {
        seat,
        kind: 'smoke',
        targetBall: spatial.targetBall,
        pocketId: -1,
        targetX: spatial.targetX,
        targetZ: spatial.targetZ,
        standX: spatial.standX,
        standZ: spatial.standZ,
        standYaw: spatial.standYaw,
        cigaretteId: brand.id,
        chalkColorHex,
        puffIndex,
        puffsRemaining: nextSeatState.puffsRemaining,
        puffsTotal: nextSeatState.puffsTotal,
        stubbedOut: nextSeatState.stubbedOut,
        durationSec,
        opticalDepthCap,
        drScale,
        seed,
        ts: nowMs,
      },
    };
  }

  const pocketSpatial = pickChalkDustPocketAndStand({
    spec,
    sight,
    preferredPocket,
  });

  return {
    ok: true,
    nextSeatState,
    nextDrState,
    event: {
      seat,
      kind: 'chalk_dust',
      targetBall: -1,
      pocketId: pocketSpatial.pocketId,
      targetX: pocketSpatial.targetX,
      targetZ: pocketSpatial.targetZ,
      standX: pocketSpatial.standX,
      standZ: pocketSpatial.standZ,
      standYaw: pocketSpatial.standYaw,
      cigaretteId: brand.id,
      chalkColorHex,
      puffIndex: 0,
      puffsRemaining: nextSeatState.puffsRemaining,
      puffsTotal: nextSeatState.puffsTotal,
      stubbedOut: nextSeatState.stubbedOut,
      durationSec: CHALK_DUST_DURATION_SEC * (drScale < 1 ? 0.78 : 1),
      opticalDepthCap: Math.min(MAX_SMOKE_OPTICAL_DEPTH, CHALK_DUST_OPTICAL_DEPTH * drScale),
      drScale,
      seed,
      ts: nowMs,
    },
  };
}
