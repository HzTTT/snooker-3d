import type { CardState, ShotModifiers } from './cards.ts';
import { CUE } from './constants.ts';
import type { GameState, ShotOutcome } from './rules.ts';
import type { TableGeo } from './table.ts';
import { getVariant } from './variants.ts';

export const FLUKE_ACK_WINDOW_MS = 4500;
export const INITIAL_SPORTSMANSHIP_RATING = 80;
export const MIN_SPORTSMANSHIP_RATING = 0;
export const MAX_SPORTSMANSHIP_RATING = 100;

export type FlukeReason = 'miscue_pot' | 'wrong_pocket' | 'unintended_ball' | 'safety_fluke';

export interface FlukeAssessment {
  readonly reason: FlukeReason;
  readonly pottedBalls: readonly number[];
}

export interface PendingFlukeAck {
  readonly id: string;
  readonly seat: number;
  readonly reason: FlukeReason;
  readonly openedAt: number;
  readonly deadlineAt: number;
  readonly frameOver: boolean;
}

export type EtiquetteResolutionKind = 'acknowledged' | 'snubbed';
export type SanctionLevel = 0 | 1 | 2 | 3;

export interface EtiquetteResolutionEvent {
  readonly id: string;
  readonly seat: number;
  readonly kind: EtiquetteResolutionKind;
  readonly reason: FlukeReason;
  readonly sanctionLevel: SanctionLevel;
  readonly srDelta: number;
  readonly rewardMultiplier: number;
  readonly ts: number;
}

export type SportsmanshipTier = 'E' | 'D' | 'C' | 'B' | 'A' | 'S';

export interface SportsmanshipState {
  rating: number;
  tier: SportsmanshipTier;
  flukesTotal: number;
  flukesAcknowledged: number;
  flukesSnubbed: number;
  recentSnubStreak: number;
  cleanMatchStreak: number;
}

export const FLUKE_REASON_LABELS_ZH: Readonly<Record<FlukeReason, string>> = {
  miscue_pot: '滑杆运气球',
  wrong_pocket: '偏袋运气球',
  unintended_ball: '意外撞进',
  safety_fluke: '防守运气球',
};

const FLUKE_REASONS: ReadonlySet<string> = new Set<FlukeReason>([
  'miscue_pot',
  'wrong_pocket',
  'unintended_ball',
  'safety_fluke',
]);

const ETIQUETTE_KINDS: ReadonlySet<string> = new Set<EtiquetteResolutionKind>(['acknowledged', 'snubbed']);

function clampInt(v: number, lo: number, hi: number): number {
  const r = Math.round(v);
  return r < lo ? lo : r > hi ? hi : r;
}

export function isFlukeReason(v: unknown): v is FlukeReason {
  return typeof v === 'string' && FLUKE_REASONS.has(v);
}

export function sportsmanshipTierForRating(rating: number): SportsmanshipTier {
  if (rating >= 95) return 'S';
  if (rating >= 85) return 'A';
  if (rating >= 70) return 'B';
  if (rating >= 55) return 'C';
  if (rating >= 35) return 'D';
  return 'E';
}

export function createDefaultSportsmanship(): SportsmanshipState {
  return {
    rating: INITIAL_SPORTSMANSHIP_RATING,
    tier: sportsmanshipTierForRating(INITIAL_SPORTSMANSHIP_RATING),
    flukesTotal: 0,
    flukesAcknowledged: 0,
    flukesSnubbed: 0,
    recentSnubStreak: 0,
    cleanMatchStreak: 0,
  };
}

export function sportsmanshipRewardMultiplier(state: SportsmanshipState): number {
  if (state.rating >= 70) return 1.0;
  if (state.rating >= 55) return 0.9;
  if (state.rating >= 35) return 0.8;
  return 0.7;
}

export function isHonorBadgeVisible(state: SportsmanshipState): boolean {
  return state.rating >= 85 && state.recentSnubStreak === 0;
}

export function applyEtiquetteOutcome(
  state: SportsmanshipState,
  outcome: EtiquetteResolutionKind,
): {
  next: SportsmanshipState;
  sanctionLevel: SanctionLevel;
  srDelta: number;
  rewardMultiplier: number;
} {
  if (outcome === 'acknowledged') {
    const nextRating = clampInt(state.rating + 3, MIN_SPORTSMANSHIP_RATING, MAX_SPORTSMANSHIP_RATING);
    const next: SportsmanshipState = {
      rating: nextRating,
      tier: sportsmanshipTierForRating(nextRating),
      flukesTotal: state.flukesTotal + 1,
      flukesAcknowledged: state.flukesAcknowledged + 1,
      flukesSnubbed: state.flukesSnubbed,
      recentSnubStreak: 0,
      cleanMatchStreak: state.cleanMatchStreak,
    };
    return {
      next,
      sanctionLevel: 0,
      srDelta: nextRating - state.rating,
      rewardMultiplier: sportsmanshipRewardMultiplier(next),
    };
  }

  const nextStreak = state.recentSnubStreak + 1;
  let sanctionLevel: SanctionLevel = 1;
  let penalty = 0;
  if (nextStreak === 2) {
    sanctionLevel = 2;
    penalty = 6;
  } else if (nextStreak >= 3) {
    sanctionLevel = 3;
    penalty = 12;
  }
  const nextRating = clampInt(state.rating - penalty, MIN_SPORTSMANSHIP_RATING, MAX_SPORTSMANSHIP_RATING);
  const next: SportsmanshipState = {
    rating: nextRating,
    tier: sportsmanshipTierForRating(nextRating),
    flukesTotal: state.flukesTotal + 1,
    flukesAcknowledged: state.flukesAcknowledged,
    flukesSnubbed: state.flukesSnubbed + 1,
    recentSnubStreak: nextStreak,
    cleanMatchStreak: 0,
  };
  return {
    next,
    sanctionLevel,
    srDelta: nextRating - state.rating,
    rewardMultiplier: sportsmanshipRewardMultiplier(next),
  };
}

export function applyCleanMatchSportsmanship(
  state: SportsmanshipState,
  hadSnubInMatch: boolean,
): SportsmanshipState {
  if (hadSnubInMatch) {
    return {
      ...state,
      cleanMatchStreak: 0,
    };
  }
  const nextRating = clampInt(state.rating + 2, MIN_SPORTSMANSHIP_RATING, MAX_SPORTSMANSHIP_RATING);
  return {
    ...state,
    rating: nextRating,
    tier: sportsmanshipTierForRating(nextRating),
    recentSnubStreak: Math.max(0, state.recentSnubStreak - 1),
    cleanMatchStreak: state.cleanMatchStreak + 1,
  };
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1_000_000;
}

export function parseSportsmanshipState(raw: unknown): SportsmanshipState | null {
  if (raw === undefined) return createDefaultSportsmanship();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.rating !== 'number' ||
    !Number.isInteger(r.rating) ||
    r.rating < MIN_SPORTSMANSHIP_RATING ||
    r.rating > MAX_SPORTSMANSHIP_RATING
  ) {
    return null;
  }
  if (
    !isNonNegInt(r.flukesTotal) ||
    !isNonNegInt(r.flukesAcknowledged) ||
    !isNonNegInt(r.flukesSnubbed) ||
    !isNonNegInt(r.recentSnubStreak) ||
    !isNonNegInt(r.cleanMatchStreak)
  ) {
    return null;
  }
  return {
    rating: r.rating,
    tier: sportsmanshipTierForRating(r.rating),
    flukesTotal: r.flukesTotal,
    flukesAcknowledged: r.flukesAcknowledged,
    flukesSnubbed: r.flukesSnubbed,
    recentSnubStreak: r.recentSnubStreak,
    cleanMatchStreak: r.cleanMatchStreak,
  };
}

export function parsePendingFlukeAck(raw: unknown): PendingFlukeAck | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id.length === 0 || r.id.length > 128) return null;
  if (typeof r.seat !== 'number' || !Number.isInteger(r.seat) || r.seat < 0 || r.seat > 8) return null;
  if (!isFlukeReason(r.reason)) return null;
  if (typeof r.openedAt !== 'number' || !Number.isFinite(r.openedAt)) return null;
  if (typeof r.deadlineAt !== 'number' || !Number.isFinite(r.deadlineAt)) return null;
  if (typeof r.frameOver !== 'boolean') return null;
  return {
    id: r.id,
    seat: r.seat,
    reason: r.reason,
    openedAt: r.openedAt,
    deadlineAt: r.deadlineAt,
    frameOver: r.frameOver,
  };
}

export function parseEtiquetteResolution(raw: unknown): EtiquetteResolutionEvent | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id.length === 0 || r.id.length > 128) return null;
  if (typeof r.seat !== 'number' || !Number.isInteger(r.seat) || r.seat < 0 || r.seat > 8) return null;
  if (typeof r.kind !== 'string' || !ETIQUETTE_KINDS.has(r.kind)) return null;
  if (!isFlukeReason(r.reason)) return null;
  if (r.sanctionLevel !== 0 && r.sanctionLevel !== 1 && r.sanctionLevel !== 2 && r.sanctionLevel !== 3) {
    return null;
  }
  if (typeof r.srDelta !== 'number' || !Number.isFinite(r.srDelta)) return null;
  if (typeof r.rewardMultiplier !== 'number' || !Number.isFinite(r.rewardMultiplier)) return null;
  if (typeof r.ts !== 'number' || !Number.isFinite(r.ts)) return null;
  return {
    id: r.id,
    seat: r.seat,
    kind: r.kind as EtiquetteResolutionKind,
    reason: r.reason,
    sanctionLevel: r.sanctionLevel,
    srDelta: r.srDelta,
    rewardMultiplier: r.rewardMultiplier,
    ts: r.ts,
  };
}

export interface FlukeRawObservation {
  readonly miscued: boolean;
  readonly cueCushionsBeforeFirstHit: number;
  readonly pottedPockets: Readonly<Record<number, number>>;
  readonly pottedCushionBeforePot: readonly number[];
  readonly pottedPlantBalls: readonly number[];
  readonly ballCushionCount?: Readonly<Record<number, number>>;
  readonly ballBallHitsAfterFirst?: Readonly<Record<number, number>>;
  readonly cuePreX: number;
  readonly cuePreZ: number;
}

export interface FlukeClassifyInput {
  readonly pre: GameState;
  readonly aimDx: number;
  readonly aimDz: number;
  readonly hadFoul: boolean;
  readonly legalPottedBalls: readonly number[];
  readonly outcome: ShotOutcome;
  readonly raw: FlukeRawObservation;
  readonly tableGeo: TableGeo;
}

const COS_DIRECT_MAX = Math.cos((24 * Math.PI) / 180);
const COS_JAW_RATTLE_MAX = Math.cos((22 * Math.PI) / 180);
const COS_OTHER_POCKET_MAX = Math.cos((22 * Math.PI) / 180);
const COS_PLANT_MAX = Math.cos((28 * Math.PI) / 180);

const CARD_PHYSICS_KEY_MAP = {
  pocketScale: true,
  frictionScale: true,
  restitutionScale: true,
  windX: true,
  windZ: true,
  spinScale: true,
  forcedSpinX: true,
  minSpeed: true,
  maxSpeed: true,
  aimSightScale: true,
  foulShield: true,
  ghostFirstHit: true,
  mustBankFirst: true,
  scoreDouble: true,
  counterAction: true,
} as const satisfies Record<keyof ShotModifiers, true>;

const CARD_PHYSICS_KEYS = Object.keys(CARD_PHYSICS_KEY_MAP) as readonly (keyof ShotModifiers)[];

export function hasActiveCardPhysicsModifier(cardState?: CardState): boolean {
  if (!cardState) return false;
  const mods = cardState.pendingModifiers;
  if (!mods) return false;
  for (const key of CARD_PHYSICS_KEYS) {
    if (mods[key] !== undefined) return true;
  }
  return false;
}

function unitVec(dx: number, dz: number): [number, number] | null {
  const len = Math.hypot(dx, dz);
  if (len < 1e-8) return null;
  return [dx / len, dz / len];
}

function findIntendedBallOnRay(
  pre: GameState,
  cueX: number,
  cueZ: number,
  ax: number,
  az: number,
  numBalls: number,
  ballR: number,
): { ball: number; ox: number; oz: number } | null {
  const hitR = 2 * ballR;
  const hitR2 = hitR * hitR;
  let bestT = Infinity;
  let bestBall = -1;
  let bestOx = 0;
  let bestOz = 0;

  for (let b = 1; b < numBalls; b++) {
    if (!pre.on[b]) continue;
    const rx = pre.xz[b * 2] - cueX;
    const rz = pre.xz[b * 2 + 1] - cueZ;
    const proj = rx * ax + rz * az;
    if (proj <= 0) continue;
    const perp2 = rx * rx + rz * rz - proj * proj;
    if (perp2 > hitR2) continue;
    const back = Math.sqrt(Math.max(0, hitR2 - perp2));
    const t = proj - back;
    if (t < -ballR * 0.5 || t >= bestT) continue;
    const gx = cueX + ax * t;
    const gz = cueZ + az * t;
    const u = unitVec(pre.xz[b * 2] - gx, pre.xz[b * 2 + 1] - gz);
    if (!u) continue;
    bestT = t;
    bestBall = b;
    bestOx = u[0];
    bestOz = u[1];
  }

  if (bestBall < 0) return null;
  return { ball: bestBall, ox: bestOx, oz: bestOz };
}

function inferContactNormal(
  pre: GameState,
  cueX: number,
  cueZ: number,
  ax: number,
  az: number,
  firstHit: number,
  numBalls: number,
  ballR: number,
): { targetBall: number; ox: number; oz: number } | null {
  const rayHit = findIntendedBallOnRay(pre, cueX, cueZ, ax, az, numBalls, ballR);
  if (rayHit && (firstHit <= CUE || rayHit.ball === firstHit)) {
    return { targetBall: rayHit.ball, ox: rayHit.ox, oz: rayHit.oz };
  }
  if (firstHit <= CUE || !pre.on[firstHit]) return null;

  const bx = pre.xz[firstHit * 2];
  const bz = pre.xz[firstHit * 2 + 1];
  const rx = bx - cueX;
  const rz = bz - cueZ;
  const proj = rx * ax + rz * az;
  if (proj <= 0) return null;
  const cx = cueX + ax * proj;
  const cz = cueZ + az * proj;
  const missDist = Math.hypot(bx - cx, bz - cz);
  if (missDist > 2.6 * ballR) return null;

  const perp = unitVec(bx - cx, bz - cz);
  const hitR = 2 * ballR;
  const gx = perp ? bx - perp[0] * Math.min(missDist, hitR) - ax * Math.sqrt(Math.max(0, hitR * hitR - Math.min(missDist, hitR) ** 2)) : cx;
  const gz = perp ? bz - perp[1] * Math.min(missDist, hitR) - az * Math.sqrt(Math.max(0, hitR * hitR - Math.min(missDist, hitR) ** 2)) : cz;
  const normal = unitVec(bx - gx, bz - gz) ?? unitVec(rx, rz);
  if (!normal) return null;
  return { targetBall: firstHit, ox: normal[0], oz: normal[1] };
}

function isOneRailBankExplained(
  bx: number,
  bz: number,
  ox: number,
  oz: number,
  px: number,
  pz: number,
  tableGeo: TableGeo,
): boolean {
  const { hl, hw, ballR, noseCos } = tableGeo.spec;
  const effX = hl - ballR * noseCos;
  const effZ = hw - ballR * noseCos;
  const mirroredTargets: readonly (readonly [number, number])[] = [
    [2 * effX - px, pz],
    [-2 * effX - px, pz],
    [px, 2 * effZ - pz],
    [px, -2 * effZ - pz],
  ];
  for (const [mx, mz] of mirroredTargets) {
    const dir = unitVec(mx - bx, mz - bz);
    if (dir && ox * dir[0] + oz * dir[1] >= COS_DIRECT_MAX) {
      return true;
    }
  }
  return false;
}

export function classifyFlukeShot(input: FlukeClassifyInput): FlukeAssessment | null {
  const { pre, aimDx, aimDz, hadFoul, legalPottedBalls, outcome, raw, tableGeo } = input;
  if (hadFoul || legalPottedBalls.length === 0) return null;

  const variantSpec = getVariant(pre.variant);
  const isPoolBreak = pre.shotNo === 0 && variantSpec.family !== 'snooker';
  if (isPoolBreak) return null;
  if (hasActiveCardPhysicsModifier(pre.cardState)) return null;

  if (raw.miscued) {
    return { reason: 'miscue_pot', pottedBalls: legalPottedBalls.slice() };
  }

  const aim = unitVec(aimDx, aimDz);
  if (!aim) return null;
  const [ax, az] = aim;

  const effectiveFirstHit = outcome.firstHit > CUE ? outcome.firstHit : outcome.touchingOn;
  const ballR = tableGeo.spec.ballR;
  const contact =
    raw.cueCushionsBeforeFirstHit === 0
      ? inferContactNormal(pre, raw.cuePreX, raw.cuePreZ, ax, az, effectiveFirstHit, variantSpec.numBalls, ballR)
      : null;

  const cushionCounts = raw.ballCushionCount ?? {};
  const plantHits = raw.ballBallHitsAfterFirst ?? {};

  for (const p of legalPottedBalls) {
    const pocketId = raw.pottedPockets[p];
    const pocket = pocketId !== undefined ? tableGeo.pockets[pocketId] : undefined;
    if (!pocket) continue;

    const pCushions =
      cushionCounts[p] !== undefined ? cushionCounts[p] : raw.pottedCushionBeforePot.includes(p) ? 1 : 0;

    if (raw.cueCushionsBeforeFirstHit >= 1 && p === effectiveFirstHit && pCushions === 0) {
      return null;
    }

    if (!contact) continue;
    const px = pre.xz[p * 2];
    const pz = pre.xz[p * 2 + 1];
    const toPocket = unitVec(pocket.px - px, pocket.pz - pz);
    if (!toPocket) continue;

    if (p === effectiveFirstHit && contact.targetBall === p) {
      const dotPocket = contact.ox * toPocket[0] + contact.oz * toPocket[1];
      if (pCushions === 0 && dotPocket >= COS_DIRECT_MAX) {
        return null;
      }
      if (pCushions === 1 && dotPocket >= COS_JAW_RATTLE_MAX) {
        return null;
      }
      if (pCushions === 1 && isOneRailBankExplained(px, pz, contact.ox, contact.oz, pocket.px, pocket.pz, tableGeo)) {
        return null;
      }
    }

    if (
      p !== effectiveFirstHit &&
      effectiveFirstHit > CUE &&
      raw.pottedPlantBalls.includes(p) &&
      pCushions === 0 &&
      (plantHits[p] ?? 1) <= 1
    ) {
      const fx = pre.xz[effectiveFirstHit * 2];
      const fz = pre.xz[effectiveFirstHit * 2 + 1];
      const firstToPlant = unitVec(px - fx, pz - fz);
      if (
        firstToPlant &&
        contact.ox * firstToPlant[0] + contact.oz * firstToPlant[1] >= COS_DIRECT_MAX &&
        firstToPlant[0] * toPocket[0] + firstToPlant[1] * toPocket[1] >= COS_PLANT_MAX
      ) {
        return null;
      }
    }
  }

  if (legalPottedBalls.every((b) => b !== effectiveFirstHit)) {
    return { reason: 'unintended_ball', pottedBalls: legalPottedBalls.slice() };
  }

  if (effectiveFirstHit > CUE && legalPottedBalls.includes(effectiveFirstHit)) {
    const actualPocketId = raw.pottedPockets[effectiveFirstHit];
    const fCushions =
      cushionCounts[effectiveFirstHit] !== undefined
        ? cushionCounts[effectiveFirstHit]
        : raw.pottedCushionBeforePot.includes(effectiveFirstHit)
          ? 1
          : 0;
    if (fCushions >= 2) {
      return { reason: 'wrong_pocket', pottedBalls: legalPottedBalls.slice() };
    }
    if (contact) {
      const fx = pre.xz[effectiveFirstHit * 2];
      const fz = pre.xz[effectiveFirstHit * 2 + 1];
      for (const q of tableGeo.pockets) {
        if (q.id === actualPocketId) continue;
        const dirQ = unitVec(q.px - fx, q.pz - fz);
        if (dirQ && contact.ox * dirQ[0] + contact.oz * dirQ[1] >= COS_OTHER_POCKET_MAX) {
          return { reason: 'wrong_pocket', pottedBalls: legalPottedBalls.slice() };
        }
      }
    }
  }

  return { reason: 'safety_fluke', pottedBalls: legalPottedBalls.slice() };
}
