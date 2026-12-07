import { canPlayCard, playCard as applyPlayCard } from './cards.ts';
import { CHALK_INITIAL, applyChalk } from './chalk.ts';
import { CUE, NUM_BALLS, PHYS } from './constants.ts';
import { MAX_ELEVATION_COS, MAX_ELEVATION_SIN, cueClearDir } from './cue.ts';
import {
  CHALK_DUST_STOCK_COST,
  CHALK_STOCK_INITIAL,
  canDustChalk,
  chalkStockCostForTipRub,
  consumeChalkStock,
} from './disruption.ts';
import {
  DEFAULT_CUE_BAG,
  FULL_CUE_MAINTENANCE,
  applyInFrameChalkToPhysics,
  normalizeMaintenanceState,
  resolveShotPhysics,
} from './equipment.ts';
import type {
  CueBagSpec,
  CueMaintenanceState,
  CuePhysicsProfile,
  SetupMode,
  TableTierId,
} from './equipment.ts';
import { World } from './physics.ts';
import type { Shot } from './physics.ts';
import {
  applyShot, applyShotClockTimeout, awardFrame, makeRng, newFrame, pointsRemaining, putBack, replaceBalls, validCuePlacement,
} from './rules.ts';
import type { Call, GameState } from './rules.ts';
import { classifyShotTelemetry, observeShot } from './telemetry.ts';
import type { ShotTelemetry } from './telemetry.ts';
import { getVariant } from './variants.ts';
import type { GameVariant, VariantSpec } from './variants.ts';

export const MAX_SHOT_SECONDS = 45;
export const MAX_SHOT_STEPS = Math.ceil(MAX_SHOT_SECONDS / PHYS.dt);
export const MIN_CUE_SPEED = 0.03;
const ELEVATION_SLACK_COS = 0.9999920000106667; // cos(0.004)
const ELEVATION_SLACK_SIN = 0.003999989333341867; // sin(0.004)
const MAX_ELEVATION_LIMIT_SIN = 0.9848077531858562; // sin(MAX_ELEVATION + 1e-9)
const MAX_ELEVATION_FALLBACK_SIN = 0.9833870687287801; // sin(MAX_ELEVATION - 2 * 0.004)

export interface MatchOptions {
  variant?: GameVariant;
  playerCount?: number;
  tableTier?: TableTierId;
  setupMode?: SetupMode;
  seatBags?: readonly CueBagSpec[];
  seatMaintenance?: readonly CueMaintenanceState[];
  startingScores?: readonly number[];
  raceTargets?: readonly number[];
  infiniteChalkStock?: boolean;
}

export interface ShotCmd {
  shot: Shot;
  nominated: number;
  cue: [number, number] | null;
}

export interface ShotResult {
  state: GameState;
  calls: Call[];
  duration: number;
  hash: number;
  telemetry: ShotTelemetry;
}

export interface Ruling {
  state: GameState;
  calls: Call[];
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function isShotCmd(c: unknown, numBalls = NUM_BALLS): c is ShotCmd {
  if (typeof c !== 'object' || c === null || Array.isArray(c)) return false;
  const { shot, nominated, cue } = c as Record<string, unknown>;
  if (typeof shot !== 'object' || shot === null || Array.isArray(shot)) return false;
  const s = shot as Record<string, unknown>;
  if (![s.dx, s.dz, s.ec, s.es, s.oa, s.ob, s.speed].every(finite)) return false;
  const dx = s.dx as number;
  const dz = s.dz as number;
  const ec = s.ec as number;
  const es = s.es as number;
  const hl = Math.sqrt(dx * dx + dz * dz);
  const el = Math.sqrt(ec * ec + es * es);
  if (!(hl > 1e-9) || !Number.isFinite(hl) || !(el > 1e-9) || !Number.isFinite(el)) return false;
  if (!Number.isInteger(nominated) || (nominated as number) < -1 || (nominated as number) >= numBalls) return false;
  return cue === null || (Array.isArray(cue) && cue.length === 2 && finite(cue[0]) && finite(cue[1]));
}

export function startShot(
  world: World,
  s: GameState,
  cmd: ShotCmd,
  physics?: Partial<CuePhysicsProfile>,
): GameState | null {
  if (s.phase === 'over') return null;
  const spec = world.spec;
  let pre = s;
  if (s.inHand) {
    if (!cmd.cue || !validCuePlacement(s, cmd.cue[0], cmd.cue[1])) return null;
    pre = { ...s, xz: s.xz.slice(), on: s.on.slice() };
    pre.xz[0] = cmd.cue[0] + 0;
    pre.xz[1] = cmd.cue[1] + 0;
    pre.on[CUE] = true;
  } else if (!s.on[CUE]) return null;

  const { shot } = cmd;
  const hl = Math.sqrt(shot.dx * shot.dx + shot.dz * shot.dz);
  const el = Math.sqrt(shot.ec * shot.ec + shot.es * shot.es);
  if (!(hl > 1e-9) || !Number.isFinite(hl) || !(el > 1e-9) || !Number.isFinite(el)) {
    return null;
  }
  const ce = Math.abs(shot.ec) / el;
  const se = Math.abs(shot.es) / el;
  const offset = Math.sqrt(shot.oa * shot.oa + shot.ob * shot.ob);
  const maxSpeedScale = physics?.maxCueSpeedScale ?? 1;
  const maxSpeed = maxSpeedScale === 1 ? spec.maxCueSpeed : spec.maxCueSpeed * maxSpeedScale;
  if (
    !(shot.speed >= MIN_CUE_SPEED) ||
    shot.speed > maxSpeed + 1e-6 ||
    offset > PHYS.maxOffset + 1e-9 ||
    se > MAX_ELEVATION_LIMIT_SIN
  ) {
    return null;
  }
  let slackCe = ce * ELEVATION_SLACK_COS - se * ELEVATION_SLACK_SIN;
  let slackSe = se * ELEVATION_SLACK_COS + ce * ELEVATION_SLACK_SIN;
  if (slackSe > MAX_ELEVATION_SIN || slackCe < MAX_ELEVATION_COS) {
    slackCe = MAX_ELEVATION_COS;
    slackSe = MAX_ELEVATION_SIN;
  }
  if (!cueClearDir(pre.xz, pre.on, shot.dx, shot.dz, shot.oa, shot.ob, slackCe, slackSe, spec)) {
    if (se < MAX_ELEVATION_FALLBACK_SIN) return null;
  }
  world.setLayout(pre.xz, pre.on);
  const mods = s.cardState?.pendingModifiers;
  if (mods) world.setModifiers(mods);
  world.events.length = 0;
  const effectivePhysics = applyInFrameChalkToPhysics(physics, s.chalk?.[s.turn] ?? CHALK_INITIAL);
  let effectiveShot = shot;
  if (
    mods &&
    (mods.minSpeed !== undefined ||
      mods.maxSpeed !== undefined ||
      mods.spinScale !== undefined ||
      mods.forcedSpinX !== undefined)
  ) {
    let speed = shot.speed;
    if (mods.minSpeed !== undefined) speed = Math.max(speed, mods.minSpeed);
    if (mods.maxSpeed !== undefined) speed = Math.min(speed, mods.maxSpeed);
    let oa = shot.oa;
    let ob = shot.ob;
    if (mods.spinScale !== undefined) {
      oa *= mods.spinScale;
      ob *= mods.spinScale;
    }
    if (mods.forcedSpinX !== undefined) {
      oa += mods.forcedSpinX * 0.004;
    }
    const om = Math.sqrt(oa * oa + ob * ob);
    if (om > PHYS.maxOffset) {
      oa *= PHYS.maxOffset / om;
      ob *= PHYS.maxOffset / om;
    }
    effectiveShot = { ...shot, speed, oa, ob };
  }
  return world.strike(effectiveShot, effectivePhysics) ? pre : null;
}

export class Match {
  state: GameState;
  readonly bestOf: number;
  readonly spec: VariantSpec;
  readonly playerCount: number;
  readonly tableTier: TableTierId;
  readonly setupMode: SetupMode;
  readonly seatBags: readonly CueBagSpec[];
  readonly seatMaintenance: CueMaintenanceState[];
  readonly startingScores: readonly number[] | null;
  readonly raceTargets: readonly number[] | null;
  readonly infiniteChalkStock: boolean;
  private readonly world: World;
  private readonly rand: () => number;
  private readonly trailedNeedingSnookers: boolean[];
  private breaker: number;

  constructor(bestOf: number, seed: number, options?: MatchOptions) {
    this.bestOf = bestOf;
    this.spec = getVariant(options?.variant);
    const playerCount = options?.playerCount ?? this.spec.defaultPlayers;
    if (!this.spec.supportedPlayers.includes(playerCount)) {
      throw new RangeError(`unsupported playerCount ${playerCount} for ${this.spec.id}`);
    }
    this.playerCount = playerCount;
    this.tableTier = options?.tableTier ?? 'club';
    this.setupMode = options?.setupMode ?? 'fixed';
    this.seatBags = Array.from({ length: playerCount }, (_, i) =>
      options?.seatBags?.[i] ? { ...options.seatBags[i] } : { ...DEFAULT_CUE_BAG },
    );
    this.seatMaintenance = Array.from({ length: playerCount }, (_, i) => ({
      ...normalizeMaintenanceState(options?.seatMaintenance?.[i] ?? FULL_CUE_MAINTENANCE),
    }));
    this.startingScores = options?.startingScores
      ? Array.from({ length: playerCount }, (_, i) => options.startingScores![i] ?? 0)
      : null;
    this.raceTargets = options?.raceTargets
      ? Array.from({ length: playerCount }, (_, i) =>
          Math.max(1, Math.floor(options.raceTargets![i] ?? Math.floor(bestOf / 2) + 1)),
        )
      : null;
    this.infiniteChalkStock = Boolean(options?.infiniteChalkStock);
    this.trailedNeedingSnookers = new Array<boolean>(playerCount).fill(false);
    this.world = World.forVariant(this.spec.id, this.tableTier);
    this.rand = makeRng(seed);
    this.breaker = Math.floor(this.rand() * this.playerCount);
    this.state = newFrame(
      this.nextSeed(),
      this.breaker,
      new Array<number>(this.playerCount).fill(0),
      1,
      {
        variant: this.spec.id,
        playerCount: this.playerCount,
        scores: this.startingScores ?? undefined,
      },
    );
  }

  private nextSeed(): number {
    return Math.floor(this.rand() * 4294967296);
  }

  setSeatMaintenance(seat: number, maintenance: Partial<CueMaintenanceState>): void {
    if (seat < 0 || seat >= this.playerCount) return;
    this.seatMaintenance[seat] = { ...normalizeMaintenanceState(maintenance) };
  }

  resolvePhysicsFor(
    seat: number,
    isBreakShot = this.state.shotNo === 0 && this.spec.family !== 'snooker',
  ): CuePhysicsProfile {
    return resolveShotPhysics(
      this.setupMode,
      this.seatBags[seat] ?? DEFAULT_CUE_BAG,
      isBreakShot,
      this.seatMaintenance[seat],
    );
  }

  private updateSnookerDeficitTracking(s: GameState): void {
    if (this.spec.family !== 'snooker' || s.phase === 'over') return;
    const remaining = pointsRemaining(s);
    for (let i = 0; i < this.playerCount; i++) {
      const opp = 1 - i;
      if (s.scores[opp] - s.scores[i] > remaining) {
        this.trailedNeedingSnookers[i] = true;
      }
    }
  }

  get winner(): number {
    if (this.spec.family === 'chase') {
      if (this.state.phase !== 'over' || this.state.frameNo < this.bestOf) return -1;
      let max = -Infinity;
      let leader = -1;
      let tied = false;
      for (let i = 0; i < this.playerCount; i++) {
        const sc = this.state.scores[i];
        if (sc > max) {
          max = sc;
          leader = i;
          tied = false;
        } else if (sc === max) {
          tied = true;
        }
      }
      return tied ? -1 : leader;
    }
    const defaultNeed = Math.floor(this.bestOf / 2) + 1;
    for (let i = 0; i < this.playerCount; i++) {
      const need = this.raceTargets?.[i] ?? defaultNeed;
      if (this.state.frames[i] >= need) return i;
    }
    return -1;
  }

  shoot(seat: number, cmd: ShotCmd): ShotResult | null {
    if (seat !== this.state.turn) return null;
    const isBreakShot = this.state.shotNo === 0 && this.spec.family !== 'snooker';
    const physics = this.resolvePhysicsFor(seat, isBreakShot);
    const pre = startShot(this.world, this.state, cmd, physics);
    if (!pre) return null;
    if (pre.shotNo === 0) this.trailedNeedingSnookers.fill(false);
    this.updateSnookerDeficitTracking(pre);
    const duration = this.world.simulate(MAX_SHOT_SECONDS);
    const hash = this.world.hash();
    const seen = observeShot(this.world, pre, cmd.nominated, cmd.shot);
    const { state, calls } = applyShot(pre, seen.nominated, seen.outcome);
    const telemetry = classifyShotTelemetry(
      pre,
      cmd,
      seen.raw,
      seen.outcome,
      state,
      calls,
      this.world.geo,
      { trailedNeedingSnookers: this.trailedNeedingSnookers[seat] },
    );
    this.updateSnookerDeficitTracking(state);
    this.state = state;
    return { state, calls, duration, hash, telemetry };
  }

  decide(seat: number, what: 'putBack' | 'replace'): Ruling | null {
    if (seat !== this.state.turn) return null;
    const r = what === 'putBack' ? putBack(this.state) : replaceBalls(this.state);
    if (r) this.state = r.state;
    return r;
  }

  timeout(seat: number): Ruling | null {
    if (this.state.phase === 'over' || seat !== this.state.turn) return null;
    const r = applyShotClockTimeout(this.state);
    if (r) this.state = r.state;
    return r;
  }

  concede(seat: number): Ruling | null {
    if (this.state.phase === 'over' || seat < 0 || seat >= this.playerCount) return null;
    const s = this.state;
    const state: GameState = {
      ...s,
      xz: s.xz.slice(),
      on: s.on.slice(),
      scores: s.scores.slice(),
      frames: s.frames.slice(),
      suits: s.suits.slice(),
      consecFouls: s.consecFouls.slice(),
      lastDeltas: new Array<number>(this.playerCount).fill(0),
      lastChaseKind: null,
      chalk: s.chalk.slice(),
      chalkStock: s.chalkStock ? s.chalkStock.slice() : new Array<number>(this.playerCount).fill(CHALK_STOCK_INITIAL),
    };
    const calls: Call[] = [];
    const nextSeat = (seat + 1) % this.playerCount;
    if (this.spec.family === 'chase' && this.spec.chase) {
      const pts = this.spec.chase.winPts;
      const deltas = new Array<number>(this.playerCount).fill(0);
      deltas[seat] = -pts;
      deltas[nextSeat] = pts;
      for (let i = 0; i < this.playerCount; i++) state.scores[i] += deltas[i];
      state.lastDeltas = deltas;
      state.lastChaseKind = 'standard';
      calls.push({ k: 'chase', kind: 'standard', winner: nextSeat, deltas: deltas.slice() });
      awardFrame(state, nextSeat, calls);
    } else {
      awardFrame(state, nextSeat, calls);
    }
    this.state = state;
    return { state, calls };
  }

  chalk(seat: number, amount: number): number | null {
    if (
      this.state.phase === 'over' ||
      !Number.isInteger(seat) ||
      seat < 0 ||
      seat >= this.playerCount ||
      !finite(amount) ||
      amount <= 0 ||
      amount > 1
    ) {
      return null;
    }
    const prevStockArr =
      this.state.chalkStock ?? new Array<number>(this.playerCount).fill(CHALK_STOCK_INITIAL);
    const curStock = prevStockArr[seat] ?? CHALK_STOCK_INITIAL;
    if (!this.infiniteChalkStock && curStock <= 0) {
      return null;
    }
    const prevTip = this.state.chalk[seat] ?? CHALK_INITIAL;
    const nextChalk = this.state.chalk.slice();
    nextChalk[seat] = applyChalk(prevTip, amount);
    const nextStock = prevStockArr.slice();
    if (!this.infiniteChalkStock) {
      const cost = chalkStockCostForTipRub(prevTip, amount);
      nextStock[seat] = consumeChalkStock(curStock, cost);
    }
    this.state = { ...this.state, chalk: nextChalk, chalkStock: nextStock };
    return nextChalk[seat];
  }

  dustChalk(seat: number): number | null {
    if (
      this.state.phase === 'over' ||
      !Number.isInteger(seat) ||
      seat < 0 ||
      seat >= this.playerCount
    ) {
      return null;
    }
    const prevStockArr =
      this.state.chalkStock ?? new Array<number>(this.playerCount).fill(CHALK_STOCK_INITIAL);
    const curStock = prevStockArr[seat] ?? CHALK_STOCK_INITIAL;
    if (!canDustChalk(curStock)) {
      return null;
    }
    const nextStock = prevStockArr.slice();
    nextStock[seat] = consumeChalkStock(curStock, CHALK_DUST_STOCK_COST);
    this.state = { ...this.state, chalkStock: nextStock };
    return nextStock[seat];
  }

  playCard(seat: number, cardId: string): { state: GameState; cardId: string } | null {
    if (this.state.phase === 'over' || !this.state.cardState) return null;
    if (!canPlayCard(this.state.cardState, seat, this.state.turn, cardId)) return null;
    const cardState = applyPlayCard(this.state.cardState, seat, this.state.turn, cardId);
    this.state = { ...this.state, cardState };
    return { state: this.state, cardId };
  }

  next(): GameState | null {
    if (this.state.phase !== 'over') return null;
    this.trailedNeedingSnookers.fill(false);
    if (this.winner >= 0) {
      this.breaker = Math.floor(this.rand() * this.playerCount);
      this.state = newFrame(
        this.nextSeed(),
        this.breaker,
        new Array<number>(this.playerCount).fill(0),
        1,
        {
          variant: this.spec.id,
          playerCount: this.playerCount,
          scores: this.startingScores ?? undefined,
        },
      );
    } else if (this.spec.carryScores) {
      this.breaker = this.state.winner >= 0 ? this.state.winner : (this.breaker + 1) % this.playerCount;
      this.state = newFrame(
        this.nextSeed(),
        this.breaker,
        this.state.frames.slice(),
        this.state.frameNo + 1,
        { variant: this.spec.id, playerCount: this.playerCount, scores: this.state.scores.slice() },
      );
    } else {
      this.breaker = (this.breaker + 1) % this.playerCount;
      this.state = newFrame(
        this.nextSeed(),
        this.breaker,
        this.state.frames.slice(),
        this.state.frameNo + 1,
        {
          variant: this.spec.id,
          playerCount: this.playerCount,
          scores: this.startingScores ?? undefined,
        },
      );
    }
    return this.state;
  }
}
