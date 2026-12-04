import { canPlayCard, playCard as applyPlayCard } from './cards.ts';
import { CHALK_INITIAL, applyChalk, chalkToMuTip, chalkWearForShot } from './chalk.ts';
import { CUE, NUM_BALLS, PHYS, TOUCH_EPS, isColour } from './constants.ts';
import { MAX_ELEVATION, cueClear } from './cue.ts';
import { EV_BALL, EV_CUSHION, EV_JUMP, EV_MISCUE, EV_POCKET, EV_POT, ST_OFF, ST_REST, World } from './physics.ts';
import type { Shot } from './physics.ts';
import {
  applyShot, awardFrame, ballsOn, makeRng, newFrame, putBack, replaceBalls, validCuePlacement,
} from './rules.ts';
import type { Call, GameState, ShotOutcome } from './rules.ts';
import { getVariant } from './variants.ts';
import type { GameVariant, VariantSpec } from './variants.ts';

export const MAX_SHOT_SECONDS = 45;
export const MAX_SHOT_STEPS = Math.ceil(MAX_SHOT_SECONDS / PHYS.dt);
export const MIN_CUE_SPEED = 0.03;
const ELEVATION_SLACK = 0.004;
const PUSH_WINDOW = 0.004;

export interface MatchOptions {
  variant?: GameVariant;
  playerCount?: number;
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
}

export interface Ruling {
  state: GameState;
  calls: Call[];
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function isShotCmd(c: unknown, numBalls = NUM_BALLS): c is ShotCmd {
  if (typeof c !== 'object' || c === null) return false;
  const { shot, nominated, cue } = c as Record<string, unknown>;
  if (typeof shot !== 'object' || shot === null) return false;
  const s = shot as Record<string, unknown>;
  if (![s.dx, s.dz, s.ec, s.es, s.oa, s.ob, s.speed].every(finite)) return false;
  if (!Number.isInteger(nominated) || (nominated as number) < -1 || (nominated as number) >= numBalls) return false;
  return cue === null || (Array.isArray(cue) && cue.length === 2 && finite(cue[0]) && finite(cue[1]));
}

export function startShot(world: World, s: GameState, cmd: ShotCmd): GameState | null {
  if (s.phase === 'over') return null;
  const spec = getVariant(s.variant).table;
  let pre = s;
  if (s.inHand) {
    if (!cmd.cue || !validCuePlacement(s, cmd.cue[0], cmd.cue[1])) return null;
    pre = { ...s, xz: s.xz.slice(), on: s.on.slice() };
    pre.xz[0] = cmd.cue[0] + 0;
    pre.xz[1] = cmd.cue[1] + 0;
    pre.on[CUE] = true;
  } else if (!s.on[CUE]) return null;

  const { shot } = cmd;
  const offset = Math.hypot(shot.oa, shot.ob);
  const elev = Math.atan2(Math.abs(shot.es), Math.abs(shot.ec));
  if (!(shot.speed >= MIN_CUE_SPEED) || offset > PHYS.maxOffset + 1e-9 || elev > MAX_ELEVATION + 1e-9) return null;
  if (
    !cueClear(
      pre.xz, pre.on, shot.dx, shot.dz, shot.oa, shot.ob, Math.min(MAX_ELEVATION, elev + ELEVATION_SLACK), spec,
    )
  ) {
    if (elev < MAX_ELEVATION - 2 * ELEVATION_SLACK) return null;
  }
  world.setLayout(pre.xz, pre.on);
  const mods = s.cardState?.pendingModifiers;
  if (mods) world.setModifiers(mods);
  world.events.length = 0;
  const muTip = chalkToMuTip(s.chalk[s.turn] ?? CHALK_INITIAL);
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
    const om = Math.hypot(oa, ob);
    if (om > PHYS.maxOffset) {
      oa *= PHYS.maxOffset / om;
      ob *= PHYS.maxOffset / om;
    }
    effectiveShot = { ...shot, speed, oa, ob };
  }
  return world.strike(effectiveShot, muTip) ? pre : null;
}

function observe(world: World, pre: GameState, nominated: number, cmd: ShotCmd): { outcome: ShotOutcome; nominated: number } {
  const variantSpec = getVariant(pre.variant);
  const numBalls = variantSpec.numBalls;
  const ballR = variantSpec.table.ballR;
  const { events } = world;
  const t0 = events.length > 0 ? events[0].t : 0;
  const touching: number[] = [];
  const reach = (2 * ballR + TOUCH_EPS) * (2 * ballR + TOUCH_EPS);
  for (let j = 1; j < numBalls; j++) {
    if (!pre.on[j]) continue;
    const dx = pre.xz[j * 2] - pre.xz[0], dz = pre.xz[j * 2 + 1] - pre.xz[1];
    if (dx * dx + dz * dz <= reach) touching.push(j);
  }

  let firstHit = -1;
  let push = false;
  let jump = false;
  const potted: number[] = [];
  let cuePotted = false;
  let cushionAny = false;
  let cushionAfterHit = false;
  let cushionBeforeFirstHit = false;
  const breakRailBalls = new Set<number>();

  for (const e of events) {
    if (e.kind === EV_BALL && e.a === CUE && firstHit < 0) {
      firstHit = e.b;
      push = touching.includes(e.b) && e.t - t0 <= PUSH_WINDOW;
    } else if (e.kind === EV_JUMP && firstHit < 0) {
      jump = true;
    } else if (e.kind === EV_POT) {
      if (e.a === CUE) cuePotted = true;
      else potted.push(e.a);
    } else if (e.kind === EV_CUSHION || e.kind === EV_POCKET) {
      cushionAny = true;
      if (firstHit >= 0) cushionAfterHit = true;
      else if (e.a === CUE) cushionBeforeFirstHit = true;
      if (e.a > CUE) breakRailBalls.add(e.a);
    }
  }

  let touchingOn = -1;
  if (!push) {
    const isSnooker = variantSpec.family === 'snooker';
    const sure = isSnooker && pre.phase === 'reds' && pre.onColour ? [] : ballsOn(pre);
    for (const j of touching) {
      const couldBeOn = isSnooker && (pre.freeBall || (pre.phase === 'reds' && pre.onColour && isColour(j)));
      if (sure.includes(j)) touchingOn = j;
      else if (couldBeOn && (nominated === j || (nominated < 0 && firstHit < 0))) {
        touchingOn = j;
        nominated = j;
      }
      if (touchingOn >= 0) break;
    }
  }

  const xz = pre.xz.slice();
  const on = new Array<boolean>(numBalls).fill(false);
  const off: number[] = [];
  for (let i = 0; i < numBalls; i++) {
    if (world.state[i] === ST_REST) {
      on[i] = true;
      xz[i * 2] = world.pos[i * 3];
      xz[i * 2 + 1] = world.pos[i * 3 + 2];
    } else if (world.state[i] === ST_OFF && i !== CUE) off.push(i);
  }
  const miscued = events.some((e) => e.kind === EV_MISCUE);
  const chalkWear = chalkWearForShot(
    cmd.shot.oa,
    cmd.shot.ob,
    cmd.shot.speed,
    variantSpec.table.maxCueSpeed,
    miscued,
  );
  const outcome: ShotOutcome = {
    firstHit,
    potted,
    cuePotted,
    cueOff: world.state[CUE] === ST_OFF,
    off,
    jump,
    push,
    touchingOn,
    xz,
    on,
    cushionAfterFirstHit: touchingOn >= 0 ? cushionAny : cushionAfterHit,
    cushionBeforeFirstHit,
    breakRailCount: breakRailBalls.size,
    chalkWear,
  };
  return { outcome, nominated };
}

export class Match {
  state: GameState;
  readonly bestOf: number;
  readonly spec: VariantSpec;
  readonly playerCount: number;
  private readonly world: World;
  private readonly rand: () => number;
  private breaker: number;

  constructor(bestOf: number, seed: number, options?: MatchOptions) {
    this.bestOf = bestOf;
    this.spec = getVariant(options?.variant);
    const playerCount = options?.playerCount ?? this.spec.defaultPlayers;
    if (!this.spec.supportedPlayers.includes(playerCount)) {
      throw new RangeError(`unsupported playerCount ${playerCount} for ${this.spec.id}`);
    }
    this.playerCount = playerCount;
    this.world = World.forVariant(this.spec.id);
    this.rand = makeRng(seed);
    this.breaker = Math.floor(this.rand() * this.playerCount);
    this.state = newFrame(
      this.nextSeed(),
      this.breaker,
      new Array<number>(this.playerCount).fill(0),
      1,
      { variant: this.spec.id, playerCount: this.playerCount },
    );
  }

  private nextSeed(): number {
    return Math.floor(this.rand() * 4294967296);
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
    const need = Math.floor(this.bestOf / 2) + 1;
    for (let i = 0; i < this.playerCount; i++) {
      if (this.state.frames[i] >= need) return i;
    }
    return -1;
  }

  shoot(seat: number, cmd: ShotCmd): ShotResult | null {
    if (seat !== this.state.turn) return null;
    const pre = startShot(this.world, this.state, cmd);
    if (!pre) return null;
    const duration = this.world.simulate(MAX_SHOT_SECONDS);
    const hash = this.world.hash();
    const seen = observe(this.world, pre, cmd.nominated, cmd);
    const { state, calls } = applyShot(pre, seen.nominated, seen.outcome);
    this.state = state;
    return { state, calls, duration, hash };
  }

  decide(seat: number, what: 'putBack' | 'replace'): Ruling | null {
    if (seat !== this.state.turn) return null;
    const r = what === 'putBack' ? putBack(this.state) : replaceBalls(this.state);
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
    const nextChalk = this.state.chalk.slice();
    nextChalk[seat] = applyChalk(nextChalk[seat] ?? CHALK_INITIAL, amount);
    this.state = { ...this.state, chalk: nextChalk };
    return nextChalk[seat];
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
    if (this.winner >= 0) {
      this.breaker = Math.floor(this.rand() * this.playerCount);
      this.state = newFrame(
        this.nextSeed(),
        this.breaker,
        new Array<number>(this.playerCount).fill(0),
        1,
        { variant: this.spec.id, playerCount: this.playerCount },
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
        { variant: this.spec.id, playerCount: this.playerCount },
      );
    }
    return this.state;
  }
}
