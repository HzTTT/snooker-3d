import {
  BALL_R, BALL_VALUE, BAULK_X, CUE, D_RADIUS, HL, HW, NUM_BALLS, PHYS, RED_FIRST, RED_LAST, isColour,
} from '../../shared/constants.ts';
import { MAX_ELEVATION, minElevation } from '../../shared/cue.ts';
import { MAX_SHOT_SECONDS, MIN_CUE_SPEED, startShot } from '../../shared/match.ts';
import type { ShotCmd } from '../../shared/match.ts';
import { EV_BALL, EV_JUMP, EV_POT, ST_OFF, ST_REST, World } from '../../shared/physics.ts';
import { applyShot, ballsOn, defaultCuePlacement, validCuePlacement } from '../../shared/rules.ts';
import type { GameState, ShotOutcome } from '../../shared/rules.ts';
import { POCKETS } from '../../shared/table.ts';
import type { AiDifficulty } from './types.ts';

interface DifficultyProfile {
  aimJitter: number;
  speedJitter: number;
  maxCandidates: number;
  safetyBias: number;
}

const PROFILES: Record<AiDifficulty, DifficultyProfile> = {
  club: { aimJitter: 0.015, speedJitter: 0.14, maxCandidates: 8, safetyBias: 0.35 },
  county: { aimJitter: 0.007, speedJitter: 0.075, maxCandidates: 12, safetyBias: 0.55 },
  pro: { aimJitter: 0.0022, speedJitter: 0.03, maxCandidates: 18, safetyBias: 0.75 },
};

const D2 = 4 * BALL_R * BALL_R;

function gaussian(rand: () => number): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function segmentClear(
  xz: ArrayLike<number>,
  on: ArrayLike<boolean>,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  ignoreA: number,
  ignoreB: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-9) return true;
  for (let k = 1; k < NUM_BALLS; k++) {
    if (!on[k] || k === ignoreA || k === ignoreB) continue;
    const px = xz[k * 2];
    const pz = xz[k * 2 + 1];
    let t = ((px - ax) * dx + (pz - az) * dz) / l2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const qx = ax + dx * t - px;
    const qz = az + dz * t - pz;
    if (qx * qx + qz * qz < D2 * 0.94) return false;
  }
  return true;
}

function buildCmd(
  state: GameState,
  cue: [number, number] | null,
  dx: number,
  dz: number,
  speed: number,
  oa: number,
  ob: number,
  nominated: number,
): ShotCmd {
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const xz = state.xz.slice();
  const on = state.on.slice();
  if (state.inHand && cue) {
    xz[0] = cue[0];
    xz[1] = cue[1];
    on[CUE] = true;
  }
  const minEl = minElevation(xz, on, ux, uz, oa, ob);
  const el = Math.min(MAX_ELEVATION, Math.max(0.035, minEl + 0.008));
  return {
    shot: {
      dx: ux,
      dz: uz,
      ec: Math.cos(el),
      es: Math.sin(el),
      oa,
      ob,
      speed: Math.min(PHYS.maxCueSpeed, Math.max(MIN_CUE_SPEED + 0.05, speed)),
    },
    nominated,
    cue: state.inHand ? cue : null,
  };
}

function evaluateShot(world: World, state: GameState, cmd: ShotCmd): {
  valid: boolean;
  foul: boolean;
  potted: number;
  points: number;
  cueX: number;
  cueZ: number;
  firstHit: number;
  nextState: GameState | null;
} {
  const pre = startShot(world, state, cmd);
  if (!pre) {
    return { valid: false, foul: true, potted: 0, points: 0, cueX: 0, cueZ: 0, firstHit: -1, nextState: null };
  }
  world.simulate(Math.min(18, MAX_SHOT_SECONDS));
  let firstHit = -1;
  let jump = false;
  const potted: number[] = [];
  let cuePotted = false;
  for (const e of world.events) {
    if (e.kind === EV_BALL && e.a === CUE && firstHit < 0) firstHit = e.b;
    else if (e.kind === EV_JUMP && firstHit < 0) jump = true;
    else if (e.kind === EV_POT) {
      if (e.a === CUE) cuePotted = true;
      else potted.push(e.a);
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
    firstHit,
    potted,
    cuePotted,
    cueOff: world.state[CUE] === ST_OFF,
    off,
    jump,
    push: false,
    touchingOn: -1,
    xz,
    on,
  };
  const { state: nextState, calls } = applyShot(pre, cmd.nominated, outcome);
  const foul = calls.some((c) => c.k === 'foul');
  const potCall = calls.find((c) => c.k === 'pot');
  return {
    valid: true,
    foul,
    potted: potted.length,
    points: potCall && potCall.k === 'pot' ? potCall.pts : 0,
    cueX: world.pos[0],
    cueZ: world.pos[2],
    firstHit,
    nextState,
  };
}

function samplePlacements(state: GameState): [number, number][] {
  if (!state.inHand) return [[state.xz[0], state.xz[1]]];
  const out: [number, number][] = [defaultCuePlacement(state)];
  const probes: [number, number][] = [
    [BAULK_X - 0.14, 0.17],
    [BAULK_X - 0.14, -0.17],
    [BAULK_X - 0.05, 0.22],
    [BAULK_X - 0.05, -0.22],
    [BAULK_X - 0.22, 0.0],
    [BAULK_X - 0.08, 0.08],
    [BAULK_X - 0.08, -0.08],
  ];
  for (const p of probes) {
    if (validCuePlacement(state, p[0], p[1])) out.push(p);
  }
  return out;
}

function legalTargets(state: GameState): number[] {
  const onSet = ballsOn(state);
  if (!state.freeBall) return onSet;
  const set = new Set(onSet);
  for (let i = 1; i < NUM_BALLS; i++) if (state.on[i]) set.add(i);
  return [...set];
}

interface Candidate {
  cmd: ShotCmd;
  heuristic: number;
}

function gatherPotCandidates(state: GameState, placements: [number, number][]): Candidate[] {
  const targets = legalTargets(state);
  const onSet = ballsOn(state);
  const out: Candidate[] = [];

  for (const [cx, cz] of placements) {
    const xz = state.xz.slice();
    const on = state.on.slice();
    xz[0] = cx;
    xz[1] = cz;
    on[CUE] = true;

    for (const ball of targets) {
      const bx = xz[ball * 2];
      const bz = xz[ball * 2 + 1];
      const isFreeCandidate = state.freeBall && !onSet.includes(ball);
      const nominated = (state.phase === 'reds' && state.onColour && isColour(ball)) || isFreeCandidate ? ball : -1;

      for (const pocket of POCKETS) {
        const px = pocket.px + pocket.ux * 0.014;
        const pz = pocket.pz + pocket.uz * 0.014;
        const obDx = px - bx;
        const obDz = pz - bz;
        const obDist = Math.hypot(obDx, obDz);
        if (obDist < 1e-4) continue;
        const pUx = obDx / obDist;
        const pUz = obDz / obDist;

        const gx = bx - pUx * 2 * BALL_R;
        const gz = bz - pUz * 2 * BALL_R;
        const cbDx = gx - cx;
        const cbDz = gz - cz;
        const cbDist = Math.hypot(cbDx, cbDz);
        if (cbDist < 1e-4) continue;
        const cUx = cbDx / cbDist;
        const cUz = cbDz / cbDist;

        const cosCut = cUx * pUx + cUz * pUz;
        if (cosCut < 0.22) continue;

        if (!segmentClear(xz, on, cx, cz, gx, gz, CUE, ball)) continue;
        if (!segmentClear(xz, on, bx, bz, px, pz, CUE, ball)) continue;

        const totalDist = cbDist + obDist;
        const speed = Math.min(3.8, Math.max(1.05, (0.85 + totalDist * 0.62) / Math.max(0.42, cosCut)));
        const valueWeight = state.phase === 'reds' && state.onColour ? BALL_VALUE[ball] * 0.65 : 1;
        const heuristic = cosCut * 4.2 - totalDist * 0.72 + valueWeight - (isFreeCandidate ? 0.35 : 0);

        const obSpin = cosCut > 0.78 ? 0.14 : 0;
        const cmd = buildCmd(state, state.inHand ? [cx, cz] : null, cUx, cUz, speed, 0, obSpin, nominated);
        out.push({ cmd, heuristic });
      }
    }
  }

  out.sort((a, b) => b.heuristic - a.heuristic);
  return out;
}

function chooseBreakShot(world: World, state: GameState, rand: () => number): ShotCmd | null {
  const side = rand() < 0.5 ? 1 : -1;
  const cue: [number, number] = [BAULK_X - 0.12, side * 0.165];
  if (!validCuePlacement(state, cue[0], cue[1])) return null;
  const targetRed = side > 0 ? RED_LAST : RED_FIRST + 10;
  if (!state.on[targetRed]) return null;

  const rx = state.xz[targetRed * 2];
  const rz = state.xz[targetRed * 2 + 1] + side * BALL_R * 1.45;
  const cmd = buildCmd(state, cue, rx - cue[0], rz - cue[1], 2.5, -side * 0.16, 0.08, -1);
  const res = evaluateShot(world, state, cmd);
  if (res.valid && !res.foul) return cmd;
  return null;
}

function chooseSafetyOrEscape(
  world: World,
  state: GameState,
  cue: [number, number] | null,
  rand: () => number,
): ShotCmd {
  const cx = state.inHand && cue ? cue[0] : state.xz[0];
  const cz = state.inHand && cue ? cue[1] : state.xz[1];
  const targets = legalTargets(state);
  const onSet = ballsOn(state);

  let bestCmd: ShotCmd | null = null;
  let bestScore = -Infinity;

  // Direct touches to legal balls, preferring cue ball resting near baulk end.
  for (const b of targets.slice(0, 8)) {
    const bx = state.xz[b * 2];
    const bz = state.xz[b * 2 + 1];
    const nom = state.phase === 'reds' && state.onColour && isColour(b) ? b : state.freeBall && !onSet.includes(b) ? b : -1;
    const baseAngle = Math.atan2(bz - cz, bx - cx);
    for (const offset of [0, 0.035, -0.035]) {
      const ang = baseAngle + offset;
      const dist = Math.hypot(bx - cx, bz - cz);
      const speed = Math.min(2.4, Math.max(0.85, 0.65 + dist * 0.45));
      const cmd = buildCmd(state, cue, Math.cos(ang), Math.sin(ang), speed, 0, -0.08, nom);
      const res = evaluateShot(world, state, cmd);
      if (res.valid && !res.foul) {
        const baulkReward = (HL - res.cueX) * 0.6;
        const score = 10 + baulkReward + res.points * 3;
        if (score > bestScore) {
          bestScore = score;
          bestCmd = cmd;
        }
      }
    }
  }
  if (bestCmd) return bestCmd;

  // Cushion escape attempts via mirrored rail reflections.
  const wallZ = HW - BALL_R;
  const wallX = HL - BALL_R;
  for (const b of targets.slice(0, 4)) {
    const bx = state.xz[b * 2];
    const bz = state.xz[b * 2 + 1];
    const nom = state.phase === 'reds' && state.onColour && isColour(b) ? b : -1;
    const mirrors: [number, number][] = [
      [bx, 2 * wallZ - bz],
      [bx, -2 * wallZ - bz],
      [2 * wallX - bx, bz],
      [-2 * wallX - bx, bz],
    ];
    for (const [mx, mz] of mirrors) {
      for (const speed of [1.9, 2.7]) {
        const cmd = buildCmd(state, cue, mx - cx, mz - cz, speed, 0, 0, nom);
        const res = evaluateShot(world, state, cmd);
        if (res.valid && !res.foul) {
          return cmd;
        }
      }
    }
  }

  // Last-resort guaranteed legal command toward nearest target ball.
  const fallbackTarget = targets[0] ?? 1;
  const fx = state.on[fallbackTarget] ? state.xz[fallbackTarget * 2] - cx : 1;
  const fz = state.on[fallbackTarget] ? state.xz[fallbackTarget * 2 + 1] - cz : 0;
  const angle = Math.atan2(fz, fx) + (rand() - 0.5) * 0.04;
  return buildCmd(state, cue, Math.cos(angle), Math.sin(angle), 1.6, 0, 0, -1);
}

export function chooseAiShot(
  state: GameState,
  difficulty: AiDifficulty,
  rand: () => number = Math.random,
): ShotCmd {
  const world = new World();
  const profile = PROFILES[difficulty];

  if (state.shotNo === 0 && state.inHand) {
    const brk = chooseBreakShot(world, state, rand);
    if (brk) return applyJitter(state, brk, profile.aimJitter * 0.5, profile.speedJitter * 0.5, rand);
  }

  const placements = samplePlacements(state);
  const candidates = gatherPotCandidates(state, placements);

  let bestPot: ShotCmd | null = null;
  let bestPotScore = -Infinity;
  const limit = Math.min(profile.maxCandidates, candidates.length);
  for (let i = 0; i < limit; i++) {
    const cand = candidates[i];
    const res = evaluateShot(world, state, cand.cmd);
    if (!res.valid || res.foul || res.potted === 0) continue;
    const score = cand.heuristic + res.points * 2.2;
    if (score > bestPotScore) {
      bestPotScore = score;
      bestPot = cand.cmd;
    }
  }

  if (bestPot) {
    return applyJitter(state, bestPot, profile.aimJitter, profile.speedJitter, rand);
  }

  const cue = state.inHand ? defaultCuePlacement(state) : null;
  const safety = chooseSafetyOrEscape(world, state, cue, rand);
  return applyJitter(state, safety, profile.aimJitter * 0.65, profile.speedJitter * 0.6, rand);
}

function applyJitter(
  state: GameState,
  cmd: ShotCmd,
  aimSigma: number,
  speedSigma: number,
  rand: () => number,
): ShotCmd {
  const baseYaw = Math.atan2(cmd.shot.dz, cmd.shot.dx);
  const yaw = baseYaw + gaussian(rand) * aimSigma;
  const speed = cmd.shot.speed * (1 + gaussian(rand) * speedSigma);
  return buildCmd(
    state,
    cmd.cue,
    Math.cos(yaw),
    Math.sin(yaw),
    Math.min(PHYS.maxCueSpeed, Math.max(0.45, speed)),
    cmd.shot.oa,
    cmd.shot.ob,
    cmd.nominated,
  );
}

export function chooseAiDecision(state: GameState, difficulty: AiDifficulty): 'play' | 'putBack' | 'replace' {
  if (!state.canPutBack) return 'play';
  if (state.freeBall) return 'play';

  const world = new World();
  const placements = samplePlacements(state);
  const candidates = gatherPotCandidates(state, placements);
  const limit = Math.min(6, candidates.length);
  for (let i = 0; i < limit; i++) {
    const res = evaluateShot(world, state, candidates[i].cmd);
    if (res.valid && !res.foul && res.potted > 0) return 'play';
  }

  if (state.missed && difficulty !== 'club') return 'replace';
  return 'putBack';
}

export function createDrillState(drill: 'standard' | 'lineup' | 'colours', seed: number): GameState {
  const s = createBasePractice(seed);
  if (drill === 'standard') return s;

  if (drill === 'colours') {
    for (let i = RED_FIRST; i <= RED_LAST; i++) s.on[i] = false;
    s.phase = 'colours';
    s.nextColour = 16;
    s.onColour = false;
    s.inHand = true;
    return s;
  }

  // Classic Crucible line-up drill: 15 reds down the centre line, clear of all colour spots.
  const xs = [-0.86, -0.74, -0.62, -0.5, -0.38, -0.26, -0.14, 0.14, 0.26, 0.38, 0.5, 0.62, 0.74, 1.05, 1.18];
  for (let i = RED_FIRST; i <= RED_LAST; i++) {
    s.xz[i * 2] = xs[i - RED_FIRST];
    s.xz[i * 2 + 1] = 0;
    s.on[i] = true;
  }
  s.xz[0] = -0.26;
  s.xz[1] = 0.28;
  s.on[CUE] = true;
  s.inHand = false;
  return s;
}

function createBasePractice(seed: number): GameState {
  const pitch = 2 * BALL_R + 6e-5;
  const rowStep = (pitch * Math.sqrt(3)) / 2;
  const xz = new Array<number>(NUM_BALLS * 2).fill(0);
  const on = new Array<boolean>(NUM_BALLS).fill(true);
  const apexX = HL / 2 + 2 * BALL_R + 4e-4;
  let i = RED_FIRST;
  for (let row = 0; row < 5; row++) {
    for (let j = 0; j <= row; j++) {
      xz[i * 2] = apexX + row * rowStep;
      xz[i * 2 + 1] = (j - row / 2) * pitch;
      i++;
    }
  }
  const spots: readonly (readonly [number, number])[] = [
    [BAULK_X, D_RADIUS],
    [BAULK_X, -D_RADIUS],
    [BAULK_X, 0],
    [0, 0],
    [HL / 2, 0],
    [HL - 0.324, 0],
  ];
  for (let c = 16; c <= 21; c++) {
    xz[c * 2] = spots[c - 16][0];
    xz[c * 2 + 1] = spots[c - 16][1];
  }
  on[CUE] = false;
  return {
    xz,
    on,
    scores: [0, 0],
    frames: [0, 0],
    turn: 0,
    phase: 'reds',
    onColour: false,
    nextColour: 16,
    breakPts: 0,
    inHand: true,
    freeBall: false,
    canPutBack: false,
    missed: false,
    missCount: 0,
    winner: -1,
    shotNo: 0,
    frameNo: 1,
    seed,
    snapshot: null,
  };
}
