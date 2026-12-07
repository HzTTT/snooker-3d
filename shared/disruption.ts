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
export const DISRUPTION_ACTION_LOCK_MS = 2400;
export const SMOKE_ANIM_DURATION_SEC = 2.35;
export const CHALK_DUST_ANIM_DURATION_SEC = 1.50;
export const SMOKE_INHALE_EVENT_SEC = 0.28;
export const SMOKE_EXHALE_EVENT_SEC = 1.05;

export type DisruptionKind = 'smoke' | 'chalk_dust';

export type SmokePhaseName = 'reach' | 'inhale' | 'exhale' | 'recover' | 'done';

export interface SmokePhaseEval {
  readonly phase: SmokePhaseName;
  readonly totalT: number;
  readonly handToMouthWeight: number;
  readonly handLowerHoldWeight: number;
  readonly cigInHandWeight: number;
  readonly inhaleGlow: number;
  readonly exhaleWeight: number;
}

export interface SmokeAimTarget {
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  readonly targetX: number;
  readonly targetZ: number;
}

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
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  readonly playerDirected: boolean;
  readonly startedAtMs: number;
  readonly animDurationSec: number;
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
  | 'no_target'
  | 'invalid_origin';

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

function smoothstepRange(t: number, start: number, end: number): number {
  if (end <= start) return t >= end ? 1 : 0;
  const u = clamp01((t - start) / (end - start));
  return u * u * (3 - 2 * u);
}

export function evaluateSmokePhase(elapsedSec: number): SmokePhaseEval {
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) {
    return {
      phase: 'reach',
      totalT: 0,
      handToMouthWeight: 0,
      handLowerHoldWeight: 0,
      cigInHandWeight: 0,
      inhaleGlow: 0,
      exhaleWeight: 0,
    };
  }
  if (elapsedSec >= SMOKE_ANIM_DURATION_SEC) {
    return {
      phase: 'done',
      totalT: 1,
      handToMouthWeight: 0,
      handLowerHoldWeight: 0,
      cigInHandWeight: 0,
      inhaleGlow: 0,
      exhaleWeight: 0,
    };
  }

  const t = elapsedSec;
  const totalT = clamp01(t / SMOKE_ANIM_DURATION_SEC);
  const phase: SmokePhaseName =
    t < 0.28
      ? 'reach'
      : t < 0.98
        ? 'inhale'
        : t < 1.82
          ? 'exhale'
          : 'recover';

  const reachIn = smoothstepRange(t, 0.0, 0.28);
  const pullDown = smoothstepRange(t, 0.94, 1.12);
  const returnUp = smoothstepRange(t, 1.76, 2.06);
  const lowerIdle = smoothstepRange(t, 2.08, SMOKE_ANIM_DURATION_SEC);

  const handToMouthWeight = clamp01(reachIn * (1 - pullDown) + returnUp * (1 - lowerIdle));
  const handLowerHoldWeight = clamp01(pullDown * (1 - returnUp));

  const cigTakeOut = smoothstepRange(t, 0.90, 1.04);
  const cigPutBack = smoothstepRange(t, 1.82, 2.08);
  const cigInHandWeight = clamp01(cigTakeOut * (1 - cigPutBack));

  const glowUp = smoothstepRange(t, 0.28, 0.52);
  const glowDown = smoothstepRange(t, 0.96, 1.24);
  const inhaleGlow = clamp01(glowUp * (1 - glowDown));

  const exhaleIn = smoothstepRange(t, 1.00, 1.18);
  const exhaleOut = smoothstepRange(t, 1.74, 1.98);
  const exhaleWeight = clamp01(exhaleIn * (1 - exhaleOut));

  return {
    phase,
    totalT,
    handToMouthWeight,
    handLowerHoldWeight,
    cigInHandWeight,
    inhaleGlow,
    exhaleWeight,
  };
}

export function parseSmokeAimTarget(raw: unknown): SmokeAimTarget | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const keys = ['originX', 'originY', 'originZ', 'dirX', 'dirY', 'dirZ', 'targetX', 'targetZ'] as const;
  const vals = {} as Record<(typeof keys)[number], number>;
  for (const k of keys) {
    const v = src[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    vals[k] = v;
  }
  const len = Math.hypot(vals.dirX, vals.dirY, vals.dirZ);
  if (len < 1e-4 || len > 10) return null;
  return {
    originX: vals.originX,
    originY: vals.originY,
    originZ: vals.originZ,
    dirX: vals.dirX / len,
    dirY: vals.dirY / len,
    dirZ: vals.dirZ / len,
    targetX: vals.targetX,
    targetZ: vals.targetZ,
  };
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
  cigaretteId: CigaretteBrandId,
  setupMode: SetupMode,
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
  cigaretteIds: readonly (CigaretteBrandId | undefined)[] | undefined,
  setupMode: SetupMode,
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
  readonly setupMode: SetupMode;
  readonly preferredBall?: number;
  readonly preferredPocket?: number;
  readonly aim?: SmokeAimTarget;
  readonly actorPos?: readonly [number, number];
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
    setupMode,
    preferredBall,
    preferredPocket,
    aim,
    actorPos,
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
    const opticalDepthCap = Math.min(
      MAX_SMOKE_OPTICAL_DEPTH,
      effSpec.opticalDepth * drScale,
    );
    const durationSec = effSpec.durationSec * (drScale < 1 ? 0.78 : 1);

    if (aim) {
      let [originX, originZ] = clampStandOutsideTable(aim.originX, aim.originZ, spec, 0.16);
      if (actorPos && Number.isFinite(actorPos[0]) && Number.isFinite(actorPos[1])) {
        const [ax, az] = clampStandOutsideTable(actorPos[0], actorPos[1], spec, 0.16);
        const dActor = Math.hypot(originX - ax, originZ - az);
        if (dActor > 0.45 && dActor > 1e-6) {
          const s = 0.45 / dActor;
          [originX, originZ] = clampStandOutsideTable(
            ax + (originX - ax) * s,
            az + (originZ - az) * s,
            spec,
            0.16,
          );
        }
      } else {
        const limX = ROOM_HX - ROOM_WALL_MARGIN;
        const limZ = ROOM_HZ - ROOM_WALL_MARGIN;
        const outOfRoom =
          Math.abs(aim.originX) > limX + 0.1 || Math.abs(aim.originZ) > limZ + 0.1;
        const insideTable =
          Math.abs(aim.originX) < spec.hl + spec.tableOut * 0.5 &&
          Math.abs(aim.originZ) < spec.hw + spec.tableOut * 0.5;
        const badHeight = aim.originY < 0.12 || aim.originY > 1.65;
        if (
          outOfRoom ||
          insideTable ||
          badHeight ||
          isInRearCueZone(originX, originZ, sight) ||
          sightClearance(originX, originZ, sight) < -0.18
        ) {
          return { ok: false, reason: 'invalid_origin' };
        }
      }
      const originY = clamp(aim.originY, 0.18, 1.35);
      const horizLen = Math.hypot(aim.dirX, aim.dirZ);
      const ux = horizLen > 1e-5 ? aim.dirX / horizLen : 1;
      const uz = horizLen > 1e-5 ? aim.dirZ / horizLen : 0;
      const rawHoriz = Math.sqrt(Math.max(1e-6, aim.dirX * aim.dirX + aim.dirZ * aim.dirZ));
      const clampedPitchSin = clamp(aim.dirY, -0.82, 0.25);
      const horizScale = Math.sqrt(Math.max(1e-6, 1 - clampedPitchSin * clampedPitchSin)) / rawHoriz;
      const dirX = aim.dirX * horizScale;
      const dirY = clampedPitchSin;
      const dirZ = aim.dirZ * horizScale;
      const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
      const nDirX = dirX / dLen;
      const nDirY = dirY / dLen;
      const nDirZ = dirZ / dLen;

      const projDist = (aim.targetX - originX) * ux + (aim.targetZ - originZ) * uz;
      const reach = clamp(Number.isFinite(projDist) ? projDist : 1.5, 0.45, 4.80);
      const maxTblX = Math.min(ROOM_HX - 0.2, spec.hl + 0.08);
      const maxTblZ = Math.min(ROOM_HZ - 0.2, spec.hw + 0.08);
      const targetX = clamp(originX + ux * reach, -maxTblX, maxTblX);
      const targetZ = clamp(originZ + uz * reach, -maxTblZ, maxTblZ);
      const standYaw = Math.atan2(uz, ux);

      return {
        ok: true,
        nextSeatState,
        nextDrState,
        event: {
          seat,
          kind: 'smoke',
          targetBall: -1,
          pocketId: -1,
          targetX,
          targetZ,
          standX: originX,
          standZ: originZ,
          standYaw,
          originX,
          originY,
          originZ,
          dirX: nDirX,
          dirY: nDirY,
          dirZ: nDirZ,
          playerDirected: true,
          startedAtMs: nowMs,
          animDurationSec: SMOKE_ANIM_DURATION_SEC,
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
    const originY = 0.75;
    const rawDx = spatial.targetX - spatial.standX;
    const rawDz = spatial.targetZ - spatial.standZ;
    const rawDy = -0.24 * Math.max(0.45, Math.hypot(rawDx, rawDz));
    const dLen = Math.hypot(rawDx, rawDy, rawDz) || 1;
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
        originX: spatial.standX,
        originY,
        originZ: spatial.standZ,
        dirX: rawDx / dLen,
        dirY: rawDy / dLen,
        dirZ: rawDz / dLen,
        playerDirected: false,
        startedAtMs: nowMs,
        animDurationSec: SMOKE_ANIM_DURATION_SEC,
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
  const cdOriginY = 0.65;
  const cdDx = pocketSpatial.targetX - pocketSpatial.standX;
  const cdDz = pocketSpatial.targetZ - pocketSpatial.standZ;
  const cdDy = -0.35 * Math.max(0.35, Math.hypot(cdDx, cdDz));
  const cdLen = Math.hypot(cdDx, cdDy, cdDz) || 1;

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
      originX: pocketSpatial.standX,
      originY: cdOriginY,
      originZ: pocketSpatial.standZ,
      dirX: cdDx / cdLen,
      dirY: cdDy / cdLen,
      dirZ: cdDz / cdLen,
      playerDirected: false,
      startedAtMs: nowMs,
      animDurationSec: CHALK_DUST_ANIM_DURATION_SEC,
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
