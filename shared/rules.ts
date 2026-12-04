import { createInitialCardState, onShotResolved } from './cards.ts';
import type { CardState } from './cards.ts';
import { CHALK_INITIAL, consumeChalk } from './chalk.ts';
import { CHALK_STOCK_INITIAL } from './disruption.ts';
import {
  BALL_R, BALL_VALUE, BAULK_X, BLACK, CUE, D_RADIUS, HL, NUM_BALLS, PINK, RED_FIRST, RED_LAST, SPOTS, YELLOW,
  isColour,
} from './constants.ts';
import { getVariant } from './variants.ts';
import type { GameVariant, InHandZone, VariantSpec } from './variants.ts';

export type Phase = 'reds' | 'colours' | 'respot' | 'play' | 'over';
export type Suit = 'open' | 'solids' | 'stripes';
export type ChaseOutcomeKind = 'standard' | 'smallGold' | 'bigGold' | 'goldenBall' | 'threeFouls';

export type FoulReason =
  | 'inOff' | 'cueOff' | 'noHit' | 'wrongBall' | 'wrongPot' | 'jump' | 'push' | 'offTable' | 'freeBallSnooker'
  | 'threeMisses' | 'noRail' | 'breakFoul' | 'early8' | 'scratchOn8' | 'threeFouls' | 'shotClock';

export type Call =
  | { k: 'pot'; ball: number; pts: number }
  | { k: 'foul'; pts: number; reason: FoulReason; to: number }
  | { k: 'miss' }
  | { k: 'warn' }
  | { k: 'freeBall' }
  | { k: 'respot' }
  | { k: 'frame'; winner: number }
  | { k: 'putBack' }
  | { k: 'replaced' }
  | { k: 'suit'; seat: number; suit: 'solids' | 'stripes' }
  | { k: 'inHand'; zone: InHandZone }
  | { k: 'chase'; kind: ChaseOutcomeKind; winner: number; deltas: number[] }
  | { k: 'chaseFoul'; offender: number; to: number; pts: number; reason: FoulReason };

export interface Snapshot {
  xz: number[];
  on: boolean[];
  inHand: boolean;
  phase: Phase;
  onColour: boolean;
  nextColour: number;
  freeBall: boolean;
  chalk: number[];
}

export interface GameState {
  variant: GameVariant;
  playerCount: number;
  xz: number[];
  on: boolean[];
  scores: number[];
  frames: number[];
  turn: number;
  phase: Phase;
  onColour: boolean;
  nextColour: number;
  breakPts: number;
  inHand: boolean;
  inHandZone: InHandZone;
  freeBall: boolean;
  canPutBack: boolean;
  missed: boolean;
  missCount: number;
  winner: number;
  shotNo: number;
  frameNo: number;
  seed: number;
  snapshot: Snapshot | null;
  suits: Suit[];
  breaker: number;
  turnChanges: number;
  consecFouls: number[];
  lastDeltas: number[];
  lastChaseKind: ChaseOutcomeKind | null;
  chalk: number[];
  chalkStock?: number[];
  cardState?: CardState;
}

export interface ShotOutcome {
  firstHit: number;
  potted: number[];
  cuePotted: boolean;
  cueOff: boolean;
  off: number[];
  jump: boolean;
  push: boolean;
  touchingOn: number;
  xz: number[];
  on: boolean[];
  cushionAfterFirstHit?: boolean;
  cushionBeforeFirstHit?: boolean;
  breakRailCount?: number;
  chalkWear?: number;
}

const D2 = 4 * BALL_R * BALL_R;
const PLACE_EPS = 1e-7;
const EIGHT = 8;

const isSolid = (b: number): boolean => b >= 1 && b <= 7;
const isStripe = (b: number): boolean => b >= 9 && b <= 15;
const isOwnBall = (suit: Suit, b: number): boolean => (suit === 'solids' ? isSolid(b) : suit === 'stripes' ? isStripe(b) : false);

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

function shuffle<T>(arr: T[], rand: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function placeRack(
  xz: number[],
  rowLengths: readonly number[],
  order: readonly number[],
  apexX: number,
  ballR: number,
  rand: () => number,
): void {
  const pitch = 2 * ballR + 6e-5;
  const rowStep = (pitch * Math.sqrt(3)) / 2;
  let slot = 0;
  for (let row = 0; row < rowLengths.length; row++) {
    const cols = rowLengths[row];
    for (let j = 0; j < cols; j++) {
      const ball = order[slot++];
      xz[ball * 2] = apexX + row * rowStep + (rand() - 0.5) * 2e-5;
      xz[ball * 2 + 1] = (j - (cols - 1) / 2) * pitch + (rand() - 0.5) * 2e-5;
    }
  }
}

export function newFrame(
  seed: number,
  breaker: number,
  frames: readonly number[],
  frameNo: number,
  options?: { variant?: GameVariant; playerCount?: number; scores?: readonly number[] },
): GameState {
  const variant = options?.variant ?? 'snooker';
  const spec = getVariant(variant);
  const playerCount = options?.playerCount ?? spec.defaultPlayers;
  const rand = makeRng(seed);
  const xz = new Array<number>(spec.numBalls * 2).fill(0);
  const on = new Array<boolean>(spec.numBalls).fill(true);
  on[CUE] = false;

  const scores = Array.from({ length: playerCount }, (_, i) => options?.scores?.[i] ?? 0);
  const frameArr = Array.from({ length: playerCount }, (_, i) => frames[i] ?? 0);
  const suits: Suit[] = Array.from({ length: playerCount }, () => 'open');
  const consecFouls = new Array<number>(playerCount).fill(0);
  const lastDeltas = new Array<number>(playerCount).fill(0);
  const chalk = new Array<number>(playerCount).fill(CHALK_INITIAL);
  const chalkStock = new Array<number>(playerCount).fill(CHALK_STOCK_INITIAL);

  if (spec.family === 'snooker') {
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
    return {
      variant, playerCount, xz, on, scores, frames: frameArr, turn: breaker, phase: 'reds', onColour: false,
      nextColour: YELLOW, breakPts: 0, inHand: true, inHandZone: 'd', freeBall: false, canPutBack: false,
      missed: false, missCount: 0, winner: -1, shotNo: 0, frameNo, seed, snapshot: null, suits, breaker,
      turnChanges: 0, consecFouls, lastDeltas, lastChaseKind: null, chalk, chalkStock,
    };
  }

  const footX = spec.table.hl / 2;
  const ballR = spec.table.ballR;

  if (variant === 'chinese8' || variant === 'cards') {
    const solids = shuffle([1, 2, 3, 4, 5, 6, 7], rand);
    const stripes = shuffle([9, 10, 11, 12, 13, 14, 15], rand);
    const bottomLeft = solids.pop()!;
    const bottomRight = stripes.pop()!;
    const rest = shuffle([...solids, ...stripes], rand);
    const order = new Array<number>(15);
    let r = 0;
    for (let slot = 0; slot < 15; slot++) {
      if (slot === 4) order[slot] = EIGHT;
      else if (slot === 10) order[slot] = bottomLeft;
      else if (slot === 14) order[slot] = bottomRight;
      else order[slot] = rest[r++];
    }
    placeRack(xz, [1, 2, 3, 4, 5], order, footX, ballR, rand);
  } else if (variant === 'chase9') {
    const rest = shuffle([2, 3, 4, 5, 6, 7, 8], rand);
    const order = [1, rest[0], rest[1], rest[2], 9, rest[3], rest[4], rest[5], rest[6]];
    placeRack(xz, [1, 2, 3, 2, 1], order, footX, ballR, rand);
  } else if (variant === 'chase6') {
    const rest = shuffle([2, 3, 4, 5], rand);
    const order = [1, rest[0], rest[1], rest[2], 6, rest[3]];
    placeRack(xz, [1, 2, 3], order, footX, ballR, rand);
  } else {
    const rest = shuffle([2, 3], rand);
    const order = [1, rest[0], rest[1], 4];
    placeRack(xz, [1, 2, 1], order, footX, ballR, rand);
  }

  return {
    variant, playerCount, xz, on, scores, frames: frameArr, turn: breaker, phase: 'play', onColour: false,
    nextColour: 0, breakPts: 0, inHand: true, inHandZone: 'kitchen', freeBall: false, canPutBack: false,
    missed: false, missCount: 0, winner: -1, shotNo: 0, frameNo, seed, snapshot: null, suits, breaker,
    turnChanges: 0, consecFouls, lastDeltas, lastChaseKind: null, chalk, chalkStock,
    ...(variant === 'cards' ? { cardState: createInitialCardState(seed, playerCount) } : {}),
  };
}

export function redsLeft(on: readonly boolean[]): number {
  let n = 0;
  for (let i = RED_FIRST; i <= RED_LAST; i++) if (on[i]) n++;
  return n;
}

export function ballsOn(s: GameState): number[] {
  if (s.phase === 'over') return [];
  const spec = getVariant(s.variant);
  const out: number[] = [];

  if (spec.family === 'snooker') {
    if (s.phase === 'reds' && !s.onColour) {
      for (let i = RED_FIRST; i <= RED_LAST; i++) if (s.on[i]) out.push(i);
    } else if (s.phase === 'reds') {
      for (let i = YELLOW; i <= BLACK; i++) if (s.on[i]) out.push(i);
    } else if (s.on[s.nextColour]) {
      out.push(s.nextColour);
    }
    return out;
  }

  if (spec.family === 'eightBall') {
    const suit = s.suits[s.turn] ?? 'open';
    if (suit === 'open') {
      for (let i = 1; i < spec.numBalls; i++) if (i !== EIGHT && s.on[i]) out.push(i);
      return out;
    }
    for (let i = 1; i < spec.numBalls; i++) if (isOwnBall(suit, i) && s.on[i]) out.push(i);
    if (out.length === 0 && s.on[EIGHT]) out.push(EIGHT);
    return out;
  }

  for (let i = 1; i < spec.numBalls; i++) {
    if (s.on[i]) {
      out.push(i);
      break;
    }
  }
  return out;
}

export function pointsRemaining(s: GameState): number {
  const spec = getVariant(s.variant);
  if (spec.family === 'snooker') {
    if (s.phase === 'reds') return redsLeft(s.on) * 8 + 27 + (s.onColour ? 7 : 0);
    if (s.phase === 'respot') return 7;
    if (s.phase === 'over') return 0;
    let n = 0;
    for (let c = s.nextColour; c <= BLACK; c++) n += BALL_VALUE[c];
    return n;
  }
  if (s.phase === 'over') return 0;
  let n = 0;
  for (let i = 1; i < spec.numBalls; i++) if (s.on[i]) n++;
  return n;
}

export function validCuePlacement(s: GameState, x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  const spec = getVariant(s.variant);
  const t = spec.table;
  const zone: InHandZone = s.inHandZone ?? (t.marking === 'baulkD' ? 'd' : 'kitchen');

  if (zone === 'd') {
    if (!(x <= t.lineX) || !((x - t.lineX) * (x - t.lineX) + z * z <= t.dRadius * t.dRadius)) return false;
  } else if (zone === 'kitchen') {
    if (x > t.lineX || x < -t.hl + t.ballR || Math.abs(z) > t.hw - t.ballR) return false;
  } else {
    if (Math.abs(x) > t.hl - t.ballR || Math.abs(z) > t.hw - t.ballR) return false;
  }

  const d2 = 4 * t.ballR * t.ballR;
  for (let i = 1; i < spec.numBalls; i++) {
    if (!s.on[i]) continue;
    const dx = s.xz[i * 2] - x;
    const dz = s.xz[i * 2 + 1] - z;
    if (dx * dx + dz * dz < d2 + PLACE_EPS) return false;
  }
  return true;
}

export function defaultCuePlacement(s: GameState): [number, number] {
  const spec = getVariant(s.variant);
  const t = spec.table;
  const zone: InHandZone = s.inHandZone ?? (t.marking === 'baulkD' ? 'd' : 'kitchen');

  if (zone === 'd') {
    let best: [number, number] = [t.lineX - 0.12, 0.14];
    if (validCuePlacement(s, best[0], best[1])) return best;
    let bestD = Infinity;
    const n = 40;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const x = t.lineX - (i / n) * t.dRadius;
        const z = ((2 * j) / n - 1) * t.dRadius;
        const d = (x - t.lineX + 0.12) * (x - t.lineX + 0.12) + (z - 0.14) * (z - 0.14);
        if (d < bestD && validCuePlacement(s, x, z)) {
          bestD = d;
          best = [x, z];
        }
      }
    }
    return best;
  }

  const prefX = zone === 'kitchen' ? t.lineX - 0.02 : t.lineX;
  const prefZ = 0;
  if (validCuePlacement(s, prefX, prefZ)) return [prefX, prefZ];

  const minX = -t.hl + t.ballR + 0.005;
  const maxX = zone === 'kitchen' ? t.lineX : t.hl - t.ballR - 0.005;
  const maxZ = t.hw - t.ballR - 0.005;
  let best: [number, number] = [prefX, prefZ];
  let bestD = Infinity;
  const nx = 40;
  const nz = 28;
  for (let i = 0; i <= nx; i++) {
    const x = minX + (i / nx) * (maxX - minX);
    for (let j = 0; j <= nz; j++) {
      const z = ((2 * j) / nz - 1) * maxZ;
      const d = (x - prefX) * (x - prefX) + (z - prefZ) * (z - prefZ);
      if (d < bestD && validCuePlacement(s, x, z)) {
        bestD = d;
        best = [x, z];
      }
    }
  }
  return best;
}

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

function ballsNotOn(s: GameState, onSet: readonly number[]): number[] {
  const out: number[] = [];
  for (let k = 1; k < NUM_BALLS; k++) if (s.on[k] && !onSet.includes(k)) out.push(k);
  return out;
}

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

function spotFree(s: GameState, x: number, z: number, self: number, numBalls = NUM_BALLS, d2 = D2): boolean {
  for (let k = 0; k < numBalls; k++) {
    if (k === self || !s.on[k]) continue;
    const dx = s.xz[k * 2] - x;
    const dz = s.xz[k * 2 + 1] - z;
    if (dx * dx + dz * dz < d2 + PLACE_EPS) return false;
  }
  return true;
}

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

export function respotPool(s: GameState, balls: number[]): void {
  const spec = getVariant(s.variant);
  const t = spec.table;
  const d2 = 4 * t.ballR * t.ballR;
  const footX = t.hl / 2;
  const list = [...new Set(balls)]
    .filter((b) => b > CUE && b < spec.numBalls)
    .sort((a, b) => a - b);

  for (const b of list) {
    s.on[b] = false;
    let px = footX;
    let placed = spotFree(s, footX, 0, b, spec.numBalls, d2);
    for (const dir of [1, -1]) {
      for (
        let d = 0.0005;
        !placed && footX + dir * d <= t.hl - t.ballR && footX + dir * d >= t.ballR - t.hl;
        d += 0.0005
      ) {
        const cx = footX + dir * d;
        if (spotFree(s, cx, 0, b, spec.numBalls, d2)) {
          px = cx;
          placed = true;
        }
      }
    }
    s.xz[b * 2] = px;
    s.xz[b * 2 + 1] = 0;
    s.on[b] = true;
  }
}

function snapshotOf(s: GameState): Snapshot {
  return {
    xz: s.xz.slice(), on: s.on.slice(), inHand: s.inHand, phase: s.phase, onColour: s.onColour,
    nextColour: s.nextColour, freeBall: s.freeBall, chalk: s.chalk.slice(),
  };
}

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
  s.inHandZone = 'd';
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

function cloneForShot(prev: GameState, o: ShotOutcome): GameState {
  const n = prev.playerCount ?? prev.scores.length;
  const chalk = prev.chalk ? prev.chalk.slice() : new Array<number>(n).fill(CHALK_INITIAL);
  chalk[prev.turn] = consumeChalk(chalk[prev.turn] ?? CHALK_INITIAL, o.chalkWear ?? 0);
  return {
    ...prev,
    variant: prev.variant ?? 'snooker',
    playerCount: n,
    xz: o.xz.slice(),
    on: o.on.slice(),
    scores: prev.scores.slice(),
    frames: prev.frames.slice(),
    shotNo: prev.shotNo + 1,
    snapshot: null,
    canPutBack: false,
    missed: false,
    freeBall: false,
    inHand: false,
    inHandZone: prev.inHandZone ?? (getVariant(prev.variant).table.marking === 'baulkD' ? 'd' : 'kitchen'),
    suits: prev.suits ? prev.suits.slice() : Array.from({ length: n }, () => 'open'),
    breaker: prev.breaker ?? 0,
    turnChanges: prev.turnChanges ?? 0,
    consecFouls: prev.consecFouls ? prev.consecFouls.slice() : new Array<number>(n).fill(0),
    lastDeltas: new Array<number>(n).fill(0),
    lastChaseKind: null,
    chalk,
    chalkStock: prev.chalkStock ? prev.chalkStock.slice() : new Array<number>(n).fill(CHALK_STOCK_INITIAL),
  };
}

function countOwnOn(on: readonly boolean[], suit: Suit): number {
  let n = 0;
  for (let i = 1; i <= 15; i++) if (isOwnBall(suit, i) && on[i]) n++;
  return n;
}

function updateEightBallScores(s: GameState, wonBy8Seat = -1): void {
  for (let seat = 0; seat < 2; seat++) {
    const suit = s.suits[seat];
    if (suit === 'open') continue;
    s.scores[seat] = 7 - countOwnOn(s.on, suit) + (wonBy8Seat === seat ? 1 : 0);
  }
}

function applyEightBallShot(prev: GameState, o: ShotOutcome): { state: GameState; calls: Call[] } {
  const res = applyEightBallShotCore(prev, o);
  if (res.state.cardState) {
    res.state.cardState = onShotResolved(res.state.cardState, prev.turn, o.potted.length);
  }
  return res;
}

function applyEightBallShotCore(prev: GameState, o: ShotOutcome): { state: GameState; calls: Call[] } {
  const calls: Call[] = [];
  const s = cloneForShot(prev, o);
  const striker = prev.turn;
  const other = 1 - striker;
  const first = o.touchingOn >= 0 ? o.touchingOn : o.firstHit;
  const eightDown = o.potted.includes(EIGHT) || o.off.includes(EIGHT);
  const mods = prev.cardState?.pendingModifiers;
  const shieldedCuePot = Boolean(mods?.foulShield && o.cuePotted);
  if (shieldedCuePot) {
    s.on[CUE] = false;
    s.inHand = true;
    s.inHandZone = prev.shotNo === 0 ? 'kitchen' : 'anywhere';
  }

  const failToInHand = (reason: FoulReason, zone: InHandZone = 'anywhere'): { state: GameState; calls: Call[] } => {
    s.on[CUE] = false;
    s.inHand = true;
    s.inHandZone = zone;
    s.turn = other;
    s.turnChanges = prev.turnChanges + 1;
    s.breakPts = 0;
    calls.push({ k: 'foul', pts: 0, reason, to: other });
    calls.push({ k: 'inHand', zone });
    return { state: s, calls };
  };

  if (prev.shotNo === 0) {
    const breakRails = o.breakRailCount ?? 0;
    const reasons: FoulReason[] = [];
    if (o.cuePotted && !mods?.foulShield) reasons.push('inOff');
    if (o.cueOff) reasons.push('cueOff');
    if (o.push) reasons.push('push');
    if (o.off.length > 0) reasons.push('offTable');
    if (first <= CUE) reasons.push('noHit');
    else if (o.potted.length === 0 && breakRails < 4) reasons.push('breakFoul');

    const offNon8 = o.off.filter((b) => b !== EIGHT);
    if (reasons.length > 0) {
      s.on[CUE] = false;
      const toRespot = eightDown ? [...offNon8, EIGHT] : offNon8;
      if (toRespot.length > 0) respotPool(s, toRespot);
      return failToInHand(reasons[0], 'kitchen');
    }

    if (o.potted.includes(EIGHT)) {
      s.breakPts = prev.breakPts + o.potted.length;
      calls.push({ k: 'pot', ball: EIGHT, pts: o.potted.length });
      awardFrame(s, striker, calls);
      return { state: s, calls };
    }
    if (o.potted.length > 0) {
      s.turn = striker;
      s.breakPts = prev.breakPts + o.potted.length;
      calls.push({ k: 'pot', ball: o.potted[0], pts: o.potted.length });
      return { state: s, calls };
    }
    s.turn = other;
    s.turnChanges = prev.turnChanges + 1;
    s.breakPts = 0;
    return { state: s, calls };
  }

  const cushion = o.cushionAfterFirstHit ?? false;
  const mySuit = prev.suits[striker];
  const reasons: FoulReason[] = [];
  if (o.cuePotted && !mods?.foulShield) reasons.push('inOff');
  if (o.cueOff) reasons.push('cueOff');
  if (o.push) reasons.push('push');
  if (o.off.length > 0) reasons.push('offTable');
  if (mods?.mustBankFirst && first > CUE && !o.cushionBeforeFirstHit) reasons.push('noRail');

  if (mySuit === 'open') {
    if (first <= CUE) reasons.push('noHit');
    else if (first === EIGHT) reasons.push('wrongBall');
    else if (o.potted.length === 0 && !cushion) reasons.push('noRail');

    if (eightDown) {
      s.breakPts = 0;
      calls.push({ k: 'foul', pts: 0, reason: 'early8', to: other });
      awardFrame(s, other, calls);
      return { state: s, calls };
    }
    if (reasons.length > 0) return failToInHand(reasons[0]);

    const non8 = o.potted.filter((b) => b !== EIGHT);
    if (non8.length > 0) {
      const claimed: 'solids' | 'stripes' = isSolid(non8[0]) ? 'solids' : 'stripes';
      s.suits[striker] = claimed;
      s.suits[other] = claimed === 'solids' ? 'stripes' : 'solids';
      updateEightBallScores(s);
      s.turn = striker;
      s.breakPts = prev.breakPts + non8.length;
      calls.push({ k: 'pot', ball: non8[0], pts: non8.length });
      calls.push({ k: 'suit', seat: striker, suit: claimed });
      return { state: s, calls };
    }
    s.turn = other;
    s.turnChanges = prev.turnChanges + 1;
    s.breakPts = 0;
    return { state: s, calls };
  }

  const onEight = countOwnOn(prev.on, mySuit) === 0;
  if (first <= CUE) reasons.push('noHit');
  else if (onEight) {
    if (first !== EIGHT) reasons.push('wrongBall');
  } else if (!isOwnBall(mySuit, first)) {
    reasons.push('wrongBall');
  }
  if (first > CUE && o.potted.length === 0 && !cushion) reasons.push('noRail');

  if (eightDown) {
    if (!onEight) {
      updateEightBallScores(s);
      s.breakPts = 0;
      calls.push({ k: 'foul', pts: 0, reason: 'early8', to: other });
      awardFrame(s, other, calls);
      return { state: s, calls };
    }
    if (reasons.length === 0 && o.potted.includes(EIGHT) && !o.off.includes(EIGHT)) {
      updateEightBallScores(s, striker);
      s.breakPts = prev.breakPts + 1;
      calls.push({ k: 'pot', ball: EIGHT, pts: 1 });
      awardFrame(s, striker, calls);
      return { state: s, calls };
    }
    updateEightBallScores(s);
    s.breakPts = 0;
    calls.push({ k: 'foul', pts: 0, reason: 'scratchOn8', to: other });
    awardFrame(s, other, calls);
    return { state: s, calls };
  }

  updateEightBallScores(s);
  if (reasons.length > 0) return failToInHand(reasons[0]);

  const ownPotted = o.potted.filter((b) => isOwnBall(mySuit, b));
  if (ownPotted.length > 0) {
    s.turn = striker;
    s.breakPts = prev.breakPts + ownPotted.length;
    calls.push({ k: 'pot', ball: ownPotted[0], pts: ownPotted.length });
    return { state: s, calls };
  }
  s.turn = other;
  s.turnChanges = prev.turnChanges + 1;
  s.breakPts = 0;
  return { state: s, calls };
}

function applyChaseShot(prev: GameState, o: ShotOutcome, spec: VariantSpec): { state: GameState; calls: Call[] } {
  const cfg = spec.chase!;
  const calls: Call[] = [];
  const s = cloneForShot(prev, o);
  const n = s.playerCount;
  const striker = prev.turn;
  const lowest = ballsOn(prev)[0] ?? -1;
  const first = o.touchingOn >= 0 ? o.touchingOn : o.firstHit;

  const reasons: FoulReason[] = [];
  if (o.cuePotted) reasons.push('inOff');
  if (o.cueOff) reasons.push('cueOff');
  if (o.push) reasons.push('push');
  if (o.jump) reasons.push('jump');
  if (o.off.length > 0) reasons.push('offTable');
  if (first <= CUE) reasons.push('noHit');
  else if (first !== lowest) reasons.push('wrongBall');

  if (prev.shotNo === 0) {
    if (first === lowest && o.potted.length === 0 && (o.breakRailCount ?? 0) < cfg.breakMinRails) {
      reasons.push('breakFoul');
    }
  } else if (first === lowest && o.potted.length === 0 && !(o.cushionAfterFirstHit ?? false)) {
    reasons.push('noRail');
  }

  if (reasons.length === 0) {
    s.consecFouls[striker] = 0;
    let allCleared = true;
    for (let i = 1; i < spec.numBalls; i++) {
      if (s.on[i]) {
        allCleared = false;
        break;
      }
    }
    const pottedMoney = o.potted.includes(cfg.moneyBall);
    if (pottedMoney || allCleared) {
      let kind: ChaseOutcomeKind;
      const deltas = new Array<number>(n).fill(0);
      if (prev.shotNo === 0 && pottedMoney) {
        kind = 'goldenBall';
        for (let i = 0; i < n; i++) deltas[i] = i === striker ? cfg.bigGoldPts * (n - 1) : -cfg.bigGoldPts;
      } else if (prev.turnChanges === 0 && striker === prev.breaker && allCleared) {
        kind = 'bigGold';
        for (let i = 0; i < n; i++) deltas[i] = i === striker ? cfg.bigGoldPts * (n - 1) : -cfg.bigGoldPts;
      } else if (
        prev.turnChanges === 1 &&
        striker !== prev.breaker &&
        allCleared &&
        prev.breakPts + o.potted.length >= Math.ceil(cfg.objectCount * 0.65)
      ) {
        kind = 'smallGold';
        for (let i = 0; i < n; i++) deltas[i] = i === striker ? cfg.smallGoldPts * (n - 1) : -cfg.smallGoldPts;
      } else {
        kind = 'standard';
        const prevSeat = (striker + n - 1) % n;
        deltas[striker] = cfg.winPts;
        deltas[prevSeat] = -cfg.winPts;
      }
      for (let i = 0; i < n; i++) s.scores[i] += deltas[i];
      s.lastDeltas = deltas;
      s.lastChaseKind = kind;
      s.breakPts = prev.breakPts + o.potted.length;
      calls.push({ k: 'chase', kind, winner: striker, deltas: deltas.slice() });
      awardFrame(s, striker, calls);
      return { state: s, calls };
    }

    if (o.potted.length > 0) {
      s.turn = striker;
      s.breakPts = prev.breakPts + o.potted.length;
      calls.push({ k: 'pot', ball: o.potted[0], pts: o.potted.length });
    } else {
      s.turn = (striker + 1) % n;
      s.turnChanges = prev.turnChanges + 1;
      s.breakPts = 0;
    }
    return { state: s, calls };
  }

  const next = (striker + 1) % n;
  s.consecFouls[striker] = prev.consecFouls[striker] + 1;
  const toRespot = o.off.slice();
  if (o.potted.includes(cfg.moneyBall) && !toRespot.includes(cfg.moneyBall)) toRespot.push(cfg.moneyBall);

  if (s.consecFouls[striker] >= 3) {
    if (toRespot.length > 0) respotPool(s, toRespot);
    const deltas = new Array<number>(n).fill(0);
    deltas[striker] = -cfg.winPts;
    deltas[next] = cfg.winPts;
    for (let i = 0; i < n; i++) s.scores[i] += deltas[i];
    s.lastDeltas = deltas;
    s.lastChaseKind = 'threeFouls';
    s.breakPts = 0;
    calls.push({ k: 'chase', kind: 'threeFouls', winner: next, deltas: deltas.slice() });
    awardFrame(s, next, calls);
    return { state: s, calls };
  }

  s.on[CUE] = false;
  s.inHand = true;
  s.inHandZone = 'anywhere';
  if (toRespot.length > 0) respotPool(s, toRespot);

  const deltas = new Array<number>(n).fill(0);
  deltas[striker] = -cfg.foulPts;
  deltas[next] = cfg.foulPts;
  for (let i = 0; i < n; i++) s.scores[i] += deltas[i];
  s.lastDeltas = deltas;
  s.turn = next;
  s.turnChanges = prev.turnChanges + 1;
  s.breakPts = 0;
  calls.push({ k: 'chaseFoul', offender: striker, to: next, pts: cfg.foulPts, reason: reasons[0] });
  calls.push({ k: 'inHand', zone: 'anywhere' });
  return { state: s, calls };
}

function applySnookerShot(prev: GameState, nominated: number, o: ShotOutcome): { state: GameState; calls: Call[] } {
  const calls: Call[] = [];
  const pre = snapshotOf(prev);
  const s = cloneForShot(prev, o);
  s.inHandZone = 'd';
  const striker = prev.turn;
  const other = 1 - striker;
  const finalBlack = prev.phase === 'respot' || (prev.phase === 'colours' && prev.nextColour === BLACK);
  const first = o.touchingOn >= 0 ? o.touchingOn : o.firstHit;
  const declared = nominated > CUE && nominated < NUM_BALLS && prev.on[nominated] ? nominated : first;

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
      s.turnChanges = (prev.turnChanges ?? 0) + 1;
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

  s.scores[other] += penalty;
  calls.push({ k: 'foul', pts: penalty, reason: reasons[0], to: other });
  respot(s, colourDown);
  if (o.cuePotted || o.cueOff) {
    s.on[CUE] = false;
    s.inHand = true;
    s.inHandZone = 'd';
  }
  s.turn = other;
  s.turnChanges = (prev.turnChanges ?? 0) + 1;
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
  const needSnookers =
    Math.abs(prev.scores[0] - prev.scores[1]) >= pointsRemaining(prev) ||
    Math.abs(s.scores[0] - s.scores[1]) >= pointsRemaining(s);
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

export function applyShot(prev: GameState, nominated: number, o: ShotOutcome): { state: GameState; calls: Call[] } {
  const spec = getVariant(prev.variant);
  if (spec.family === 'eightBall') return applyEightBallShot(prev, o);
  if (spec.family === 'chase') return applyChaseShot(prev, o, spec);
  return applySnookerShot(prev, nominated, o);
}

export function putBack(prev: GameState): { state: GameState; calls: Call[] } | null {
  if (getVariant(prev.variant).family !== 'snooker' || !prev.canPutBack || prev.phase === 'over') return null;
  const s: GameState = {
    ...prev,
    xz: prev.xz.slice(),
    on: prev.on.slice(),
    scores: prev.scores.slice(),
    frames: prev.frames.slice(),
    suits: prev.suits ? prev.suits.slice() : ['open', 'open'],
    consecFouls: prev.consecFouls ? prev.consecFouls.slice() : [0, 0],
    lastDeltas: prev.lastDeltas ? prev.lastDeltas.slice() : [0, 0],
    chalk: prev.chalk.slice(),
    chalkStock: prev.chalkStock ? prev.chalkStock.slice() : new Array<number>(prev.playerCount ?? 2).fill(CHALK_STOCK_INITIAL),
    turn: 1 - prev.turn,
    canPutBack: false,
    missed: false,
    missCount: 0,
    freeBall: false,
    snapshot: null,
  };
  return { state: s, calls: [{ k: 'putBack' }] };
}

export function replaceBalls(prev: GameState): { state: GameState; calls: Call[] } | null {
  const snap = prev.snapshot;
  if (getVariant(prev.variant).family !== 'snooker' || !prev.missed || !snap || prev.phase === 'over') return null;
  const s: GameState = {
    ...prev,
    xz: snap.xz.slice(),
    on: snap.on.slice(),
    scores: prev.scores.slice(),
    frames: prev.frames.slice(),
    suits: prev.suits ? prev.suits.slice() : ['open', 'open'],
    consecFouls: prev.consecFouls ? prev.consecFouls.slice() : [0, 0],
    lastDeltas: prev.lastDeltas ? prev.lastDeltas.slice() : [0, 0],
    chalk: snap.chalk.slice(),
    chalkStock: prev.chalkStock ? prev.chalkStock.slice() : new Array<number>(prev.playerCount ?? 2).fill(CHALK_STOCK_INITIAL),
    turn: 1 - prev.turn,
    inHand: snap.inHand,
    phase: snap.phase,
    onColour: snap.onColour,
    nextColour: snap.nextColour,
    freeBall: snap.freeBall,
    canPutBack: false,
    missed: false,
    snapshot: null,
  };
  if (snap.inHand) s.on[CUE] = false;
  return { state: s, calls: [{ k: 'replaced' }] };
}

export function applyShotClockTimeout(prev: GameState): { state: GameState; calls: Call[] } | null {
  if (prev.phase === 'over') return null;
  const spec = getVariant(prev.variant);
  const n = prev.playerCount ?? 2;
  const striker = prev.turn;
  const next = (striker + 1) % n;
  const calls: Call[] = [];
  const s: GameState = {
    ...prev,
    xz: prev.xz.slice(),
    on: prev.on.slice(),
    scores: prev.scores.slice(),
    frames: prev.frames.slice(),
    suits: prev.suits ? prev.suits.slice() : new Array<Suit>(n).fill('open'),
    consecFouls: prev.consecFouls ? prev.consecFouls.slice() : new Array<number>(n).fill(0),
    lastDeltas: new Array<number>(n).fill(0),
    lastChaseKind: null,
    chalk: prev.chalk.slice(),
    chalkStock: prev.chalkStock ? prev.chalkStock.slice() : new Array<number>(n).fill(CHALK_STOCK_INITIAL),
    cardState: prev.cardState ? onShotResolved(prev.cardState, striker, 0) : undefined,
    breakPts: 0,
    canPutBack: false,
    missed: false,
    missCount: 0,
    freeBall: false,
    snapshot: null,
  };

  if (spec.family === 'eightBall') {
    const zone: InHandZone = prev.shotNo === 0 ? 'kitchen' : 'anywhere';
    s.on[CUE] = false;
    s.inHand = true;
    s.inHandZone = zone;
    s.turn = next;
    s.turnChanges = (prev.turnChanges ?? 0) + 1;
    calls.push({ k: 'foul', pts: 0, reason: 'shotClock', to: next });
    calls.push({ k: 'inHand', zone });
    return { state: s, calls };
  }

  if (spec.family === 'chase' && spec.chase) {
    const cfg = spec.chase;
    s.consecFouls[striker] = (s.consecFouls[striker] ?? 0) + 1;
    if (s.consecFouls[striker] >= 3) {
      const deltas = new Array<number>(n).fill(0);
      deltas[striker] = -cfg.winPts;
      deltas[next] = cfg.winPts;
      for (let i = 0; i < n; i++) s.scores[i] += deltas[i];
      s.lastDeltas = deltas;
      s.lastChaseKind = 'threeFouls';
      calls.push({ k: 'chase', kind: 'threeFouls', winner: next, deltas: deltas.slice() });
      awardFrame(s, next, calls);
      return { state: s, calls };
    }
    const zone: InHandZone = prev.shotNo === 0 ? 'kitchen' : 'anywhere';
    s.on[CUE] = false;
    s.inHand = true;
    s.inHandZone = zone;
    const deltas = new Array<number>(n).fill(0);
    deltas[striker] = -cfg.foulPts;
    deltas[next] = cfg.foulPts;
    for (let i = 0; i < n; i++) s.scores[i] += deltas[i];
    s.lastDeltas = deltas;
    s.turn = next;
    s.turnChanges = (prev.turnChanges ?? 0) + 1;
    calls.push({ k: 'chaseFoul', offender: striker, to: next, pts: cfg.foulPts, reason: 'shotClock' });
    calls.push({ k: 'inHand', zone });
    return { state: s, calls };
  }

  const other = 1 - striker;
  const finalBlack = prev.phase === 'respot' || (prev.phase === 'colours' && prev.nextColour === BLACK);
  const pts = Math.max(
    4,
    prev.phase === 'colours'
      ? (BALL_VALUE[prev.nextColour] ?? 4)
      : prev.phase === 'respot'
        ? 7
        : 4,
  );
  s.scores[other] += pts;
  s.onColour = false;
  if (s.phase === 'reds' && redsLeft(s.on) === 0) {
    s.phase = 'colours';
    s.nextColour = YELLOW;
  }
  s.turn = other;
  s.turnChanges = (prev.turnChanges ?? 0) + 1;
  calls.push({ k: 'foul', pts, reason: 'shotClock', to: other });
  if (finalBlack) {
    endFrame(s, calls);
    return { state: s, calls };
  }
  s.on[CUE] = false;
  s.inHand = true;
  s.inHandZone = 'd';
  calls.push({ k: 'inHand', zone: 'd' });
  return { state: s, calls };
}
