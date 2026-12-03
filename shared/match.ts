// The authority of a match: turns the players' commands into state changes. It runs on the server for
// online games and in the browser for practice; clients replay the same deterministic physics for display.

import { BALL_R, CUE, NUM_BALLS, PHYS, TOUCH_EPS, isColour } from './constants.ts';
import { MAX_ELEVATION, cueClear } from './cue.ts';
import { EV_BALL, EV_JUMP, EV_POT, ST_OFF, ST_REST, World } from './physics.ts';
import type { Shot } from './physics.ts';
import { applyShot, awardFrame, ballsOn, makeRng, newFrame, putBack, replaceBalls, validCuePlacement } from './rules.ts';
import type { Call, GameState, ShotOutcome } from './rules.ts';

/** A stroke that has not come to rest after this long is stopped where it is. */
export const MAX_SHOT_SECONDS = 45;
export const MAX_SHOT_STEPS = Math.ceil(MAX_SHOT_SECONDS / PHYS.dt);
export const MIN_CUE_SPEED = 0.03;
/** Slack (radians) allowed between the elevation a client found and the one the authority accepts. */
const ELEVATION_SLACK = 0.004;
/** A touching ball that is struck within this time of the stroke was pushed. */
const PUSH_WINDOW = 0.004;

export interface ShotCmd {
  shot: Shot;
  /** Ball declared by the striker, -1 for none. */
  nominated: number;
  /** Where the cue ball was put when it was in hand. */
  cue: [number, number] | null;
}

export interface ShotResult {
  state: GameState;
  calls: Call[];
  /** Simulated seconds until every ball was at rest. */
  duration: number;
  /** World hash at rest, before the rules moved any ball. */
  hash: number;
}

export interface Ruling {
  state: GameState;
  calls: Call[];
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Shape check of a command received from outside. */
export function isShotCmd(c: unknown): c is ShotCmd {
  if (typeof c !== 'object' || c === null) return false;
  const { shot, nominated, cue } = c as Record<string, unknown>;
  if (typeof shot !== 'object' || shot === null) return false;
  const s = shot as Record<string, unknown>;
  if (![s.dx, s.dz, s.ec, s.es, s.oa, s.ob, s.speed].every(finite)) return false;
  if (!Number.isInteger(nominated) || (nominated as number) < -1 || (nominated as number) >= NUM_BALLS) return false;
  return cue === null || (Array.isArray(cue) && cue.length === 2 && finite(cue[0]) && finite(cue[1]));
}

/**
 * Sets `world` up for the stroke and strikes the cue ball. Returns the state the stroke starts from (the
 * cue ball placed if it was in hand), or null if the stroke is not possible.
 */
export function startShot(world: World, s: GameState, cmd: ShotCmd): GameState | null {
  if (s.phase === 'over') return null;
  let pre = s;
  if (s.inHand) {
    if (!cmd.cue || !validCuePlacement(s, cmd.cue[0], cmd.cue[1])) return null;
    pre = { ...s, xz: s.xz.slice(), on: s.on.slice() };
    // Adding zero turns -0 into +0: JSON does not carry the sign, and hashes compare bit patterns.
    pre.xz[0] = cmd.cue[0] + 0;
    pre.xz[1] = cmd.cue[1] + 0;
    pre.on[CUE] = true;
  } else if (!s.on[CUE]) return null;

  const { shot } = cmd;
  const offset = Math.hypot(shot.oa, shot.ob);
  const elev = Math.atan2(Math.abs(shot.es), Math.abs(shot.ec));
  if (!(shot.speed >= MIN_CUE_SPEED) || offset > PHYS.maxOffset + 1e-9 || elev > MAX_ELEVATION + 1e-9) return null;
  if (!cueClear(pre.xz, pre.on, shot.dx, shot.dz, shot.oa, shot.ob, Math.min(MAX_ELEVATION, elev + ELEVATION_SLACK))) {
    // A cue that cannot be raised clear at all may still play at full elevation.
    if (elev < MAX_ELEVATION - 2 * ELEVATION_SLACK) return null;
  }
  world.setLayout(pre.xz, pre.on);
  world.events.length = 0;
  return world.strike(shot) ? pre : null;
}

/** Reads off the finished stroke what the rules need to know. */
function observe(world: World, pre: GameState, nominated: number): { outcome: ShotOutcome; nominated: number } {
  const { events } = world;
  const t0 = events.length > 0 ? events[0].t : 0;
  const touching: number[] = [];
  const reach = (2 * BALL_R + TOUCH_EPS) * (2 * BALL_R + TOUCH_EPS);
  for (let j = 1; j < NUM_BALLS; j++) {
    if (!pre.on[j]) continue;
    const dx = pre.xz[j * 2] - pre.xz[0], dz = pre.xz[j * 2 + 1] - pre.xz[1];
    if (dx * dx + dz * dz <= reach) touching.push(j);
  }

  let firstHit = -1;
  let push = false;
  let jump = false;
  const potted: number[] = [];
  let cuePotted = false;
  for (const e of events) {
    if (e.kind === EV_BALL && e.a === CUE && firstHit < 0) {
      firstHit = e.b;
      push = touching.includes(e.b) && e.t - t0 <= PUSH_WINDOW;
    } else if (e.kind === EV_JUMP && firstHit < 0) jump = true;
    else if (e.kind === EV_POT) {
      if (e.a === CUE) cuePotted = true;
      else potted.push(e.a);
    }
  }

  // A touching ball the striker played away from counts as struck if it is on, or could be on and is the
  // declared ball. With nothing declared and nothing struck, the touching ball is taken as the declaration.
  let touchingOn = -1;
  if (!push) {
    const sure = pre.phase === 'reds' && pre.onColour ? [] : ballsOn(pre);
    for (const j of touching) {
      const couldBeOn = pre.freeBall || (pre.phase === 'reds' && pre.onColour && isColour(j));
      if (sure.includes(j)) touchingOn = j;
      else if (couldBeOn && (nominated === j || (nominated < 0 && firstHit < 0))) {
        touchingOn = j;
        nominated = j;
      }
      if (touchingOn >= 0) break;
    }
  }

  const xz = pre.xz.slice();
  const on = new Array<boolean>(NUM_BALLS).fill(false);
  const off: number[] = [];
  for (let i = 0; i < NUM_BALLS; i++) {
    if (world.state[i] === ST_REST) {
      on[i] = true;
      xz[i * 2] = world.pos[i * 3];
      xz[i * 2 + 1] = world.pos[i * 3 + 2];
    } else if (world.state[i] === ST_OFF && i !== CUE) off.push(i);
  }
  const outcome: ShotOutcome = {
    firstHit, potted, cuePotted, cueOff: world.state[CUE] === ST_OFF, off, jump, push, touchingOn, xz, on,
  };
  return { outcome, nominated };
}

export class Match {
  state: GameState;
  readonly bestOf: number;
  private readonly world = new World();
  private readonly rand: () => number;
  private breaker: number;

  constructor(bestOf: number, seed: number) {
    this.bestOf = bestOf;
    this.rand = makeRng(seed);
    this.breaker = this.rand() < 0.5 ? 0 : 1;
    this.state = newFrame(this.nextSeed(), this.breaker, [0, 0], 1);
  }

  private nextSeed(): number {
    return Math.floor(this.rand() * 4294967296);
  }

  /** Seat that has won the match, -1 while it is undecided. */
  get winner(): number {
    const need = Math.floor(this.bestOf / 2) + 1;
    return this.state.frames[0] >= need ? 0 : this.state.frames[1] >= need ? 1 : -1;
  }

  shoot(seat: number, cmd: ShotCmd): ShotResult | null {
    if (seat !== this.state.turn) return null;
    const pre = startShot(this.world, this.state, cmd);
    if (!pre) return null;
    const duration = this.world.simulate(MAX_SHOT_SECONDS);
    const hash = this.world.hash();
    const seen = observe(this.world, pre, cmd.nominated);
    const { state, calls } = applyShot(pre, seen.nominated, seen.outcome);
    this.state = state;
    return { state, calls, duration, hash };
  }

  /** The striker's choice after a foul. */
  decide(seat: number, what: 'putBack' | 'replace'): Ruling | null {
    if (seat !== this.state.turn) return null;
    const r = what === 'putBack' ? putBack(this.state) : replaceBalls(this.state);
    if (r) this.state = r.state;
    return r;
  }

  concede(seat: number): Ruling | null {
    if (this.state.phase === 'over') return null;
    const s = this.state;
    const state: GameState = {
      ...s, xz: s.xz.slice(), on: s.on.slice(), scores: [s.scores[0], s.scores[1]], frames: [s.frames[0], s.frames[1]],
    };
    const calls: Call[] = [];
    awardFrame(state, 1 - seat, calls);
    this.state = state;
    return { state, calls };
  }

  /** Starts the next frame, or a new match once this one is decided. Null while a frame is in progress. */
  next(): GameState | null {
    if (this.state.phase !== 'over') return null;
    if (this.winner >= 0) {
      this.breaker = this.rand() < 0.5 ? 0 : 1;
      this.state = newFrame(this.nextSeed(), this.breaker, [0, 0], 1);
    } else {
      this.breaker = 1 - this.breaker;
      const { frames, frameNo } = this.state;
      this.state = newFrame(this.nextSeed(), this.breaker, [frames[0], frames[1]], frameNo + 1);
    }
    return this.state;
  }
}
