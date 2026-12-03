// Snooker rules: frame state, adjudication of a stroke, re-spotting, free ball, foul and a miss.
// Pure functions over plain JSON-serialisable state; the authority (server, or the browser in
// practice mode) is the only place that runs them.

import {
  BALL_R, BALL_VALUE, BAULK_X, BLACK, CUE, D_RADIUS, HL, NUM_BALLS, PINK, RED_FIRST, RED_LAST, SPOTS, YELLOW,
  isColour, isRed,
} from './constants.ts';

export type Phase = 'reds' | 'colours' | 'respot' | 'over';

export type FoulReason =
  | 'inOff' | 'cueOff' | 'noHit' | 'wrongBall' | 'wrongPot' | 'jump' | 'push' | 'offTable' | 'freeBallSnooker'
  | 'threeMisses';

export type Call =
  | { k: 'pot'; ball: number; pts: number }
  | { k: 'foul'; pts: number; reason: FoulReason; to: number }
  | { k: 'miss' }
  | { k: 'warn' }
  | { k: 'freeBall' }
  | { k: 'respot' }
  | { k: 'frame'; winner: number }
  | { k: 'putBack' }
  | { k: 'replaced' };

/** Everything needed to put the balls back after a foul and a miss. */
export interface Snapshot {
  xz: number[];
  on: boolean[];
  inHand: boolean;
  phase: Phase;
  onColour: boolean;
  nextColour: number;
  freeBall: boolean;
}

export interface GameState {
  /** x, z of every ball (meaningful where `on` is set). */
  xz: number[];
  /** Ball is on the bed. */
  on: boolean[];
  scores: [number, number];
  frames: [number, number];
  /** Striker. */
  turn: number;
  phase: Phase;
  /** Reds phase: the striker has potted a red and is now on a colour. */
  onColour: boolean;
  /** Colours phase: the colour that is on. */
  nextColour: number;
  breakPts: number;
  /** The striker must place the cue ball in the D. */
  inHand: boolean;
  /** The striker may nominate any ball as a free ball. */
  freeBall: boolean;
  /** After a foul the striker may ask the offender to play again. */
  canPutBack: boolean;
  /** After a foul and a miss the striker may also have the balls replaced. */
  missed: boolean;
  /** Consecutive misses, from the same position, with a clear full-ball path to a ball on. */
  missCount: number;
  winner: number;
  shotNo: number;
  frameNo: number;
  seed: number;
  snapshot: Snapshot | null;
}

/** What happened during a stroke, as observed by the physics. */
export interface ShotOutcome {
  /** First object ball struck by the cue ball, -1 for none. */
  firstHit: number;
  /** Object balls potted, in order. */
  potted: number[];
  cuePotted: boolean;
  cueOff: boolean;
  /** Object balls forced off the table. */
  off: number[];
  /** The cue ball jumped over a ball before striking one. */
  jump: boolean;
  /** The cue ball was pushed into a ball it was touching. */
  push: boolean;
  /** A ball on that the cue ball was touching and was played away from (counts as struck), else -1. */
  touchingOn: number;
  xz: number[];
  on: boolean[];
}

const D2 = 4 * BALL_R * BALL_R;
/** Slack (m^2) below which two balls count as touching when a ball is placed by hand. */
const PLACE_EPS = 1e-7;

/** Deterministic PRNG (mulberry32). */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Balls racked for a new frame; the cue ball is in hand. */
export function newFrame(seed: number, breaker: number, frames: [number, number], frameNo: number): GameState {
  const rand = makeRng(seed);
  const xz = new Array<number>(NUM_BALLS * 2).fill(0);
  const on = new Array<boolean>(NUM_BALLS).fill(true);
  // A real rack is never perfect: leave hair-width gaps between the reds.
  const pitch = 2 * BALL_R + 6e-5;
  const rowStep = (pitch * Math.sqrt(3)) / 2;
  const apexX = SPOTS[PINK - YELLOW][0] + 2 * BALL_R + 4e-4;
  let i = RED_FIRST;
  for (let row = 0; row < 5; row++) {
    for (let j = 0; j <= row; j++) {
      xz[i * 2] = apexX + row * rowStep + (rand() - 0.5) * 2e-5;
      xz[i * 2 + 1] = (j - row / 2) * pitch + (rand() - 0.5) * 2e-5;
      i++;
    }
  }
  for (let c = YELLOW; c <= BLACK; c++) {
    xz[c * 2] = SPOTS[c - YELLOW][0];
    xz[c * 2 + 1] = SPOTS[c - YELLOW][1];
  }
  on[CUE] = false;
  return {
    xz, on, scores: [0, 0], frames, turn: breaker, phase: 'reds', onColour: false, nextColour: YELLOW,
    breakPts: 0, inHand: true, freeBall: false, canPutBack: false, missed: false, missCount: 0, winner: -1,
    shotNo: 0, frameNo, seed, snapshot: null,
  };
}

export function redsLeft(on: readonly boolean[]): number {
  let n = 0;
  for (let i = RED_FIRST; i <= RED_LAST; i++) if (on[i]) n++;
  return n;
}

/** Balls the striker may lawfully strike first (before any nomination). */
export function ballsOn(s: GameState): number[] {
  const out: number[] = [];
  if (s.phase === 'reds' && !s.onColour) {
    for (let i = RED_FIRST; i <= RED_LAST; i++) if (s.on[i]) out.push(i);
  } else if (s.phase === 'reds') {
    for (let i = YELLOW; i <= BLACK; i++) if (s.on[i]) out.push(i);
  } else if (s.phase !== 'over' && s.on[s.nextColour]) {
    out.push(s.nextColour);
  }
  return out;
}

/** Points still on the table. */
export function pointsRemaining(s: GameState): number {
  if (s.phase === 'reds') return redsLeft(s.on) * 8 + 27 + (s.onColour ? 7 : 0);
  if (s.phase === 'respot') return 7;
  if (s.phase === 'over') return 0;
  let n = 0;
  for (let c = s.nextColour; c <= BLACK; c++) n += BALL_VALUE[c];
  return n;
}

/** Whether the cue ball may be placed at (x, z): inside the D and clear of every other ball. */
export function validCuePlacement(s: GameState, x: number, z: number): boolean {
  if (!(x <= BAULK_X) || !((x - BAULK_X) * (x - BAULK_X) + z * z <= D_RADIUS * D_RADIUS)) return false;
  for (let i = 1; i < NUM_BALLS; i++) {
    if (!s.on[i]) continue;
    const dx = s.xz[i * 2] - x;
    const dz = s.xz[i * 2 + 1] - z;
    if (dx * dx + dz * dz < D2 + PLACE_EPS) return false;
  }
  return true;
}

/** A lawful place in the D for the cue ball, preferring the usual break-off position. */
export function defaultCuePlacement(s: GameState): [number, number] {
  let best: [number, number] = [BAULK_X - 0.12, 0.14];
  if (validCuePlacement(s, best[0], best[1])) return best;
  let bestD = Infinity;
  const n = 40;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      const x = BAULK_X - (i / n) * D_RADIUS;
      const z = ((2 * j) / n - 1) * D_RADIUS;
      const d = (x - BAULK_X + 0.12) * (x - BAULK_X + 0.12) + (z - 0.14) * (z - 0.14);
      if (d < bestD && validCuePlacement(s, x, z)) {
        bestD = d;
        best = [x, z];
      }
    }
  }
  return best;
}

/** Shortest distance squared from point p to the segment a-b. */
function segDist2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t - px;
  const qz = az + dz * t - pz;
  return qx * qx + qz * qz;
}

/**
 * True if the cue ball can be played in a straight line onto both extreme edges of `target` without
 * touching any of `blockers` first.
 */
export function seesBothEdges(xz: readonly number[], target: number, blockers: readonly number[]): boolean {
  const cx = xz[0], cz = xz[1];
  const bx = xz[target * 2], bz = xz[target * 2 + 1];
  const l2 = (bx - cx) * (bx - cx) + (bz - cz) * (bz - cz);
  if (l2 <= D2 + 1e-9) return true;
  const l = Math.sqrt(l2);
  const ex = (bx - cx) / l, ez = (bz - cz) / l;
  const sin = (2 * BALL_R) / l;
  const cos = Math.sqrt(1 - sin * sin);
  const len = Math.sqrt(l2 - D2);
  for (const side of [1, -1]) {
    const dx = cos * ex - side * sin * ez;
    const dz = cos * ez + side * sin * ex;
    const gx = cx + dx * len, gz = cz + dz * len;
    for (const k of blockers) {
      if (k === target || k === CUE) continue;
      if (segDist2(xz[k * 2], xz[k * 2 + 1], cx, cz, gx, gz) < D2 - 1e-9) return false;
    }
  }
  return true;
}

/** True if a straight path to a central, full-ball contact with `target` is clear of `blockers`. */
function seesFullBall(xz: readonly number[], target: number, blockers: readonly number[]): boolean {
  const cx = xz[0], cz = xz[1];
  const bx = xz[target * 2], bz = xz[target * 2 + 1];
  const l = Math.sqrt((bx - cx) * (bx - cx) + (bz - cz) * (bz - cz));
  if (l <= 2 * BALL_R) return true;
  const f = (l - 2 * BALL_R) / l;
  const gx = cx + (bx - cx) * f, gz = cz + (bz - cz) * f;
  for (const k of blockers) {
    if (segDist2(xz[k * 2], xz[k * 2 + 1], cx, cz, gx, gz) < D2 - 1e-9) return false;
  }
  return true;
}

/** Balls on the table that are not on: the only ones that count as obstructing a ball on. */
function ballsNotOn(s: GameState, onSet: readonly number[]): number[] {
  const out: number[] = [];
  for (let k = 1; k < NUM_BALLS; k++) if (s.on[k] && !onSet.includes(k)) out.push(k);
  return out;
}

/**
 * The striker cannot hit both extreme edges of any ball on because balls not on are in the way. With the
 * cue ball in hand that has to hold from every place in the D.
 */
export function isSnookered(s: GameState): boolean {
  const onSet = ballsOn(s);
  if (onSet.length === 0) return false;
  const blockers = ballsNotOn(s, onSet);
  if (blockers.length === 0) return false;
  if (!s.inHand) return s.on[CUE] && !onSet.some((b) => seesBothEdges(s.xz, b, blockers));
  const xz = s.xz.slice();
  const n = 24;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      xz[0] = BAULK_X - (i / n) * D_RADIUS;
      xz[1] = ((2 * j) / n - 1) * D_RADIUS;
      if (!validCuePlacement(s, xz[0], xz[1])) continue;
      if (onSet.some((b) => seesBothEdges(xz, b, blockers))) return false;
    }
  }
  return true;
}

function spotFree(s: GameState, x: number, z: number, self: number): boolean {
  for (let k = 0; k < NUM_BALLS; k++) {
    if (k === self || !s.on[k]) continue;
    const dx = s.xz[k * 2] - x;
    const dz = s.xz[k * 2 + 1] - z;
    if (dx * dx + dz * dz < D2 + PLACE_EPS) return false;
  }
  return true;
}

/**
 * Puts colours back on the table. A colour whose own spot is free goes there; the others, highest value
 * first, take the highest free spot, else the nearest free place between their spot and the top cushion.
 */
export function respot(s: GameState, colours: number[]): void {
  const list = [...new Set(colours)].filter(isColour).sort((a, b) => b - a);
  const place = (c: number, x: number, z: number): void => {
    s.xz[c * 2] = x;
    s.xz[c * 2 + 1] = z;
    s.on[c] = true;
  };
  const homeless: number[] = [];
  for (const c of list) {
    const [ox, oz] = SPOTS[c - YELLOW];
    s.on[c] = false;
    if (spotFree(s, ox, oz, c)) place(c, ox, oz);
    else homeless.push(c);
  }
  for (const c of homeless) {
    const [ox, oz] = SPOTS[c - YELLOW];
    let px = ox, pz = oz;
    let placed = false;
    for (let alt = BLACK; alt >= YELLOW && !placed; alt--) {
      const [ax, az] = SPOTS[alt - YELLOW];
      if (spotFree(s, ax, az, c)) {
        px = ax;
        pz = az;
        placed = true;
      }
    }
    // Every spot is occupied: nearest free position on the line towards the top cushion, then away.
    for (const dir of [1, -1]) {
      for (let d = 0.0005; !placed && ox + dir * d < HL - BALL_R && ox + dir * d > BALL_R - HL; d += 0.0005) {
        if (spotFree(s, ox + dir * d, oz, c)) {
          px = ox + dir * d;
          placed = true;
        }
      }
    }
    place(c, px, pz);
  }
}

function snapshotOf(s: GameState): Snapshot {
  return {
    xz: s.xz.slice(), on: s.on.slice(), inHand: s.inHand, phase: s.phase, onColour: s.onColour,
    nextColour: s.nextColour, freeBall: s.freeBall,
  };
}

/** The frame is awarded to `winner` (final black, concession or three misses). */
export function awardFrame(s: GameState, winner: number, calls: Call[]): void {
  s.winner = winner;
  s.frames[winner]++;
  s.phase = 'over';
  s.canPutBack = false;
  s.missed = false;
  s.freeBall = false;
  s.snapshot = null;
  calls.push({ k: 'frame', winner });
}

/** The last ball has gone: the higher score wins; level scores bring the black back for a shoot-out. */
function endFrame(s: GameState, calls: Call[]): void {
  if (s.scores[0] !== s.scores[1]) {
    awardFrame(s, s.scores[0] > s.scores[1] ? 0 : 1, calls);
    return;
  }
  s.phase = 'respot';
  s.nextColour = BLACK;
  for (let i = 0; i < NUM_BALLS; i++) s.on[i] = false;
  respot(s, [BLACK]);
  s.inHand = true;
  s.turn = makeRng(s.seed + s.shotNo)() < 0.5 ? 0 : 1;
  s.onColour = false;
  s.freeBall = false;
  s.canPutBack = false;
  s.missed = false;
  s.snapshot = null;
  s.breakPts = 0;
  s.missCount = 0;
  calls.push({ k: 'respot' });
}

/**
 * Applies the rules to a completed stroke. `nominated` is the colour the striker declared (when on a
 * colour after a red) or the free ball, -1 when nothing was declared: the first ball struck then counts
 * as the declaration.
 */
export function applyShot(prev: GameState, nominated: number, o: ShotOutcome): { state: GameState; calls: Call[] } {
  const calls: Call[] = [];
  const pre = snapshotOf(prev);
  const s: GameState = {
    ...prev, xz: o.xz.slice(), on: o.on.slice(), scores: [prev.scores[0], prev.scores[1]],
    frames: [prev.frames[0], prev.frames[1]], shotNo: prev.shotNo + 1, snapshot: null,
    canPutBack: false, missed: false, freeBall: false, inHand: false,
  };
  const striker = prev.turn;
  const other = 1 - striker;
  const finalBlack = prev.phase === 'respot' || (prev.phase === 'colours' && prev.nextColour === BLACK);
  const first = o.touchingOn >= 0 ? o.touchingOn : o.firstHit;
  const declared = nominated > CUE && nominated < NUM_BALLS && prev.on[nominated] ? nominated : first;

  // Which balls were on for this stroke.
  let onSet: number[];
  let onValue: number;
  if (prev.phase === 'reds' && prev.onColour) {
    const colour = isColour(declared) ? declared : isColour(first) ? first : -1;
    onSet = colour >= 0 ? [colour] : [];
    onValue = colour >= 0 ? BALL_VALUE[colour] : 0;
  } else {
    onSet = ballsOn(prev);
    onValue = prev.phase === 'reds' ? 1 : BALL_VALUE[prev.nextColour];
  }
  const free = prev.freeBall && declared > CUE && !onSet.includes(declared) ? declared : -1;
  // With a free ball nominated, that ball has to be struck first.
  const mustHit = free >= 0 ? [free] : onSet;

  const reasons: FoulReason[] = [];
  let penalty = Math.max(4, onValue);
  const involve = (ball: number, reason: FoulReason): void => {
    reasons.push(reason);
    penalty = Math.max(penalty, BALL_VALUE[ball]);
  };

  if (o.cuePotted) reasons.push('inOff');
  if (o.cueOff) reasons.push('cueOff');
  if (o.push) reasons.push('push');
  if (o.jump) reasons.push('jump');
  let failedToHit = false;
  if (first < 0) {
    reasons.push('noHit');
    failedToHit = true;
  } else if (!mustHit.includes(first)) {
    involve(first, 'wrongBall');
    failedToHit = true;
  }
  const lawfulPots: number[] = [];
  for (const b of o.potted) {
    if (b === free || onSet.includes(b)) lawfulPots.push(b);
    else involve(b, 'wrongPot');
  }
  for (const b of o.off) involve(b, 'offTable');

  const colourDown = [...o.potted, ...o.off].filter(isColour);

  if (reasons.length === 0) {
    // --- Fair stroke ---------------------------------------------------------------------------
    let pts = 0;
    if (prev.phase === 'reds' && !prev.onColour) {
      pts = lawfulPots.length;
      if (pts > 0) s.onColour = true;
      if (free >= 0 && lawfulPots.includes(free)) respot(s, [free]);
    } else if (prev.phase === 'reds') {
      if (lawfulPots.length > 0) {
        pts = onValue;
        respot(s, lawfulPots);
      }
      s.onColour = false;
    } else if (lawfulPots.length > 0) {
      pts = onValue;
      if (free >= 0 && lawfulPots.includes(free)) respot(s, [free]);
      if (lawfulPots.includes(prev.nextColour)) s.nextColour = prev.nextColour + 1;
    }

    if (pts > 0) {
      s.scores[striker] += pts;
      s.breakPts = prev.breakPts + pts;
      calls.push({ k: 'pot', ball: lawfulPots[0], pts });
    } else {
      s.turn = other;
      s.breakPts = 0;
      s.onColour = false;
    }
    s.missCount = 0;
    if (s.phase === 'reds' && !s.onColour && redsLeft(s.on) === 0) {
      s.phase = 'colours';
      s.nextColour = YELLOW;
    }

    if (finalBlack && pts > 0) {
      endFrame(s, calls);
      return { state: s, calls };
    }

    // Leaving the opponent snookered behind the free ball is a foul (unless only pink and black remain).
    if (free >= 0 && pts === 0 && s.on[free] && s.on[CUE] && !(s.phase === 'colours' && s.nextColour >= PINK)) {
      const next = ballsOn(s);
      if (next.length > 0 && !next.some((b) => seesBothEdges(s.xz, b, [free]))) {
        reasons.push('freeBallSnooker');
      }
    }
    if (reasons.length === 0) {
      if (s.phase === 'colours' && s.nextColour === BLACK && Math.abs(s.scores[0] - s.scores[1]) > 7) {
        endFrame(s, calls);
      }
      return { state: s, calls };
    }
  }

  // --- Foul ------------------------------------------------------------------------------------
  s.scores[other] += penalty;
  calls.push({ k: 'foul', pts: penalty, reason: reasons[0], to: other });
  respot(s, colourDown);
  if (o.cuePotted || o.cueOff) {
    s.on[CUE] = false;
    s.inHand = true;
  }
  s.turn = other;
  s.breakPts = 0;
  s.onColour = false;
  s.phase = prev.phase;
  s.nextColour = prev.nextColour;
  if (s.phase === 'reds' && redsLeft(s.on) === 0) {
    s.phase = 'colours';
    s.nextColour = YELLOW;
  }

  if (finalBlack || (s.phase === 'colours' && s.nextColour === BLACK && Math.abs(s.scores[0] - s.scores[1]) > 7)) {
    endFrame(s, calls);
    return { state: s, calls };
  }

  s.canPutBack = true;
  // Foul and a miss: the striker failed to hit a ball on, and neither before nor after the stroke did the
  // points on the table fall to (or below) the difference between the scores.
  const needSnookers =
    Math.abs(prev.scores[0] - prev.scores[1]) >= pointsRemaining(prev) ||
    Math.abs(s.scores[0] - s.scores[1]) >= pointsRemaining(s);
  // Misses only add up while the same player keeps playing from the replaced position.
  const earlier = prev.missed ? 0 : prev.missCount;
  s.missCount = 0;
  if (failedToHit && !needSnookers) {
    s.missed = true;
    s.snapshot = pre;
    calls.push({ k: 'miss' });
    const onPrev = ballsOn(prev);
    const blockers = ballsNotOn(prev, onPrev);
    if (prev.on[CUE] && onPrev.some((b) => seesFullBall(prev.xz, b, blockers))) s.missCount = earlier + 1;
    if (s.missCount >= 3) {
      calls.push({ k: 'foul', pts: 0, reason: 'threeMisses', to: other });
      awardFrame(s, other, calls);
      return { state: s, calls };
    }
    if (s.missCount === 2) calls.push({ k: 'warn' });
  }
  if (isSnookered(s)) {
    s.freeBall = true;
    calls.push({ k: 'freeBall' });
  }
  return { state: s, calls };
}

/** After a foul: the striker asks the offender to play again from where the balls lie. */
export function putBack(prev: GameState): { state: GameState; calls: Call[] } | null {
  if (!prev.canPutBack || prev.phase === 'over') return null;
  const s: GameState = {
    ...prev, xz: prev.xz.slice(), on: prev.on.slice(), scores: [prev.scores[0], prev.scores[1]],
    frames: [prev.frames[0], prev.frames[1]], turn: 1 - prev.turn, canPutBack: false, missed: false,
    missCount: 0, freeBall: false, snapshot: null,
  };
  return { state: s, calls: [{ k: 'putBack' }] };
}

/** After a foul and a miss: the balls go back where they were and the offender plays again. */
export function replaceBalls(prev: GameState): { state: GameState; calls: Call[] } | null {
  const snap = prev.snapshot;
  if (!prev.missed || !snap || prev.phase === 'over') return null;
  const s: GameState = {
    ...prev, xz: snap.xz.slice(), on: snap.on.slice(), scores: [prev.scores[0], prev.scores[1]],
    frames: [prev.frames[0], prev.frames[1]], turn: 1 - prev.turn, inHand: snap.inHand, phase: snap.phase,
    onColour: snap.onColour, nextColour: snap.nextColour, freeBall: snap.freeBall, canPutBack: false,
    missed: false, snapshot: null,
  };
  // The cue ball goes back into the striker's hand if that is where it was.
  if (snap.inHand) s.on[CUE] = false;
  return { state: s, calls: [{ k: 'replaced' }] };
}
