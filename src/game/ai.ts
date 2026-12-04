import {
  BALL_VALUE, CUE, RED_FIRST, RED_LAST, TOUCH_EPS, YELLOW, isColour,
} from '../../shared/constants.ts';
import { MAX_ELEVATION, minElevation } from '../../shared/cue.ts';
import { MAX_SHOT_SECONDS, MIN_CUE_SPEED, startShot } from '../../shared/match.ts';
import type { ShotCmd } from '../../shared/match.ts';
import { EV_BALL, EV_CUSHION, EV_JUMP, EV_POCKET, EV_POT, ST_OFF, ST_REST, World } from '../../shared/physics.ts';
import { applyShot, ballsOn, defaultCuePlacement, newFrame, validCuePlacement } from '../../shared/rules.ts';
import type { GameState, ShotOutcome } from '../../shared/rules.ts';
import { getTableGeometry } from '../../shared/table.ts';
import { getVariant } from '../../shared/variants.ts';
import type { GameVariant, InHandZone } from '../../shared/variants.ts';
import type { AiDifficulty, PracticeDrill } from './types.ts';

interface DifficultyProfile {
  aimJitter: number;
  speedJitter: number;
  maxCandidates: number;
}

const PROFILES: Record<AiDifficulty, DifficultyProfile> = {
  club: { aimJitter: 0.015, speedJitter: 0.14, maxCandidates: 8 },
  county: { aimJitter: 0.007, speedJitter: 0.075, maxCandidates: 12 },
  pro: { aimJitter: 0.0022, speedJitter: 0.03, maxCandidates: 18 },
};

const PUSH_WINDOW = 0.004;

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
  numBalls: number,
  ballR: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-9) return true;
  const d2 = 4 * ballR * ballR;
  for (let k = 1; k < numBalls; k++) {
    if (!on[k] || k === ignoreA || k === ignoreB) continue;
    const px = xz[k * 2];
    const pz = xz[k * 2 + 1];
    let t = ((px - ax) * dx + (pz - az) * dz) / l2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const qx = ax + dx * t - px;
    const qz = az + dz * t - pz;
    if (qx * qx + qz * qz < d2 * 0.94) return false;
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
  const spec = getVariant(state.variant);
  const table = spec.table;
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
  const minEl = minElevation(xz, on, ux, uz, oa, ob, table);
  const el = Math.min(MAX_ELEVATION, Math.max(0.035, minEl + 0.008));
  return {
    shot: {
      dx: ux,
      dz: uz,
      ec: Math.cos(el),
      es: Math.sin(el),
      oa,
      ob,
      speed: Math.min(table.maxCueSpeed, Math.max(MIN_CUE_SPEED + 0.05, speed)),
    },
    nominated,
    cue: state.inHand ? cue : null,
  };
}

interface ShotEval {
  valid: boolean;
  foul: boolean;
  won: boolean;
  lost: boolean;
  keptTurn: boolean;
  potted: number;
  points: number;
  cueX: number;
  cueZ: number;
  breakRailCount: number;
  nextTargetDist: number;
}

function evaluateShot(world: World, state: GameState, cmd: ShotCmd): ShotEval {
  const pre = startShot(world, state, cmd);
  if (!pre) {
    return {
      valid: false,
      foul: true,
      won: false,
      lost: false,
      keptTurn: false,
      potted: 0,
      points: 0,
      cueX: 0,
      cueZ: 0,
      breakRailCount: 0,
      nextTargetDist: 0,
    };
  }
  const simLimit = Math.min(state.shotNo === 0 ? 24 : 18, MAX_SHOT_SECONDS);
  world.simulate(simLimit);

  const variantSpec = getVariant(pre.variant);
  const numBalls = variantSpec.numBalls;
  const ballR = variantSpec.table.ballR;
  const { events } = world;
  const t0 = events.length > 0 ? events[0].t : 0;

  const touching: number[] = [];
  const reach = (2 * ballR + TOUCH_EPS) * (2 * ballR + TOUCH_EPS);
  for (let j = 1; j < numBalls; j++) {
    if (!pre.on[j]) continue;
    const dx = pre.xz[j * 2] - pre.xz[0];
    const dz = pre.xz[j * 2 + 1] - pre.xz[1];
    if (dx * dx + dz * dz <= reach) touching.push(j);
  }

  let firstHit = -1;
  let push = false;
  let jump = false;
  const potted: number[] = [];
  let cuePotted = false;
  let cushionAny = false;
  let cushionAfterHit = false;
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
      if (e.a > CUE) breakRailBalls.add(e.a);
    }
  }

  let nominated = cmd.nominated;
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

  const cushionAfterFirstHit = touchingOn >= 0 ? cushionAny : cushionAfterHit;
  const breakRailCount = breakRailBalls.size;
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
    cushionAfterFirstHit,
    breakRailCount,
  };

  const { state: nextState, calls } = applyShot(pre, nominated, outcome);
  const foul = calls.some(
    (c) => c.k === 'foul' || c.k === 'chaseFoul' || (c.k === 'chase' && c.kind === 'threeFouls'),
  );
  const won = nextState.phase === 'over' && nextState.winner === state.turn;
  const lost = nextState.phase === 'over' && nextState.winner >= 0 && nextState.winner !== state.turn;
  const keptTurn = !foul && nextState.phase !== 'over' && nextState.turn === state.turn;
  const potCall = calls.find((c) => c.k === 'pot');
  const points =
    potCall && potCall.k === 'pot'
      ? potCall.pts
      : won && variantSpec.family === 'chase'
        ? Math.max(4, nextState.lastDeltas[state.turn] ?? 4)
        : 0;

  let nextTargetDist = 0;
  if (nextState.on[CUE] && nextState.phase !== 'over') {
    const nextTargets = ballsOn(nextState);
    let minDist = Infinity;
    for (const tb of nextTargets) {
      if (!nextState.on[tb]) continue;
      const d = Math.hypot(nextState.xz[tb * 2] - nextState.xz[0], nextState.xz[tb * 2 + 1] - nextState.xz[1]);
      if (d < minDist) minDist = d;
    }
    if (minDist < Infinity) nextTargetDist = minDist;
  }

  return {
    valid: true,
    foul,
    won,
    lost,
    keptTurn,
    potted: potted.length,
    points,
    cueX: world.pos[0],
    cueZ: world.pos[2],
    breakRailCount,
    nextTargetDist,
  };
}

function legalTargets(state: GameState): number[] {
  const spec = getVariant(state.variant);
  const onSet = ballsOn(state);
  if (spec.family !== 'snooker' || !state.freeBall) return onSet;
  const set = new Set(onSet);
  for (let i = 1; i < spec.numBalls; i++) if (state.on[i]) set.add(i);
  return [...set];
}

function samplePlacements(state: GameState): [number, number][] {
  if (!state.inHand) return [[state.xz[0], state.xz[1]]];
  const spec = getVariant(state.variant);
  const t = spec.table;
  const zone: InHandZone = state.inHandZone ?? (t.marking === 'baulkD' ? 'd' : 'kitchen');
  const out: [number, number][] = [];
  const seen = new Set<string>();
  const add = (x: number, z: number): void => {
    if (!validCuePlacement(state, x, z)) return;
    const key = `${Math.round(x * 200)},${Math.round(z * 200)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push([x, z]);
  };

  if (zone === 'd') {
    const def = defaultCuePlacement(state);
    add(def[0], def[1]);
    const probes: [number, number][] = [
      [t.lineX - 0.14, 0.17],
      [t.lineX - 0.14, -0.17],
      [t.lineX - 0.05, 0.22],
      [t.lineX - 0.05, -0.22],
      [t.lineX - 0.22, 0.0],
      [t.lineX - 0.08, 0.08],
      [t.lineX - 0.08, -0.08],
    ];
    for (const [x, z] of probes) add(x, z);
    return out.length > 0 ? out : [def];
  }

  if (zone === 'kitchen') {
    const def = defaultCuePlacement(state);
    add(def[0], def[1]);
    const probes: [number, number][] = [
      [t.lineX - 0.04, 0],
      [t.lineX - 0.04, t.hw * 0.45],
      [t.lineX - 0.04, -t.hw * 0.45],
      [t.lineX - 0.08, t.hw * 0.22],
      [t.lineX - 0.08, -t.hw * 0.22],
      [t.lineX - 0.24, 0],
      [t.lineX - 0.24, t.hw * 0.55],
      [t.lineX - 0.24, -t.hw * 0.55],
    ];
    for (const [x, z] of probes) add(x, z);
    return out.length > 0 ? out : [def];
  }

  const geo = getTableGeometry(t);
  const targets = legalTargets(state);
  const minX = -t.hl + t.ballR + 0.02;
  const maxX = t.hl - t.ballR - 0.02;
  const minZ = -t.hw + t.ballR + 0.02;
  const maxZ = t.hw - t.ballR - 0.02;
  const aligned: { x: number; z: number; dist: number }[] = [];

  for (const ball of targets) {
    if (!state.on[ball]) continue;
    const bx = state.xz[ball * 2];
    const bz = state.xz[ball * 2 + 1];
    for (const pocket of geo.pockets) {
      const px = pocket.px + pocket.ux * 0.014;
      const pz = pocket.pz + pocket.uz * 0.014;
      const obDx = px - bx;
      const obDz = pz - bz;
      const obDist = Math.hypot(obDx, obDz);
      if (obDist < 1e-4) continue;
      const ux = obDx / obDist;
      const uz = obDz / obDist;
      if (!segmentClear(state.xz, state.on, bx, bz, px, pz, CUE, ball, spec.numBalls, t.ballR)) continue;

      const gx = bx - ux * 2 * t.ballR;
      const gz = bz - uz * 2 * t.ballR;
      for (const behind of [0.38, 0.62]) {
        const cx = Math.min(maxX, Math.max(minX, gx - ux * behind));
        const cz = Math.min(maxZ, Math.max(minZ, gz - uz * behind));
        const cbDist = Math.hypot(gx - cx, gz - cz);
        if (cbDist < 0.08) continue;
        const cos = ((gx - cx) * ux + (gz - cz) * uz) / cbDist;
        if (cos < 0.72) continue;
        if (!validCuePlacement(state, cx, cz)) continue;
        if (!segmentClear(state.xz, state.on, cx, cz, gx, gz, CUE, ball, spec.numBalls, t.ballR)) continue;
        aligned.push({ x: cx, z: cz, dist: obDist + behind * 0.5 });
      }
    }
  }
  aligned.sort((a, b) => a.dist - b.dist);
  for (const p of aligned.slice(0, 14)) add(p.x, p.z);

  const def = defaultCuePlacement(state);
  add(def[0], def[1]);
  const fallbacks: [number, number][] = [
    [0, 0],
    [t.lineX, 0],
    [-t.lineX, 0],
    [0, t.hw * 0.45],
    [0, -t.hw * 0.45],
    [t.lineX * 0.5, t.hw * 0.35],
    [t.lineX * 0.5, -t.hw * 0.35],
    [-t.lineX * 0.5, t.hw * 0.35],
    [-t.lineX * 0.5, -t.hw * 0.35],
  ];
  for (const [x, z] of fallbacks) add(x, z);
  return out.length > 0 ? out : [def];
}

interface Candidate {
  cmd: ShotCmd;
  heuristic: number;
}

function gatherPotCandidates(state: GameState, placements: [number, number][]): Candidate[] {
  const spec = getVariant(state.variant);
  const t = spec.table;
  const geo = getTableGeometry(t);
  const ballR = t.ballR;
  const numBalls = spec.numBalls;
  const isSnooker = spec.family === 'snooker';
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
      if (!on[ball]) continue;
      const bx = xz[ball * 2];
      const bz = xz[ball * 2 + 1];
      const isFreeCandidate = isSnooker && state.freeBall && !onSet.includes(ball);
      const nominated =
        isSnooker && ((state.phase === 'reds' && state.onColour && isColour(ball)) || isFreeCandidate) ? ball : -1;

      for (const pocket of geo.pockets) {
        const px = pocket.px + pocket.ux * 0.014;
        const pz = pocket.pz + pocket.uz * 0.014;
        const obDx = px - bx;
        const obDz = pz - bz;
        const obDist = Math.hypot(obDx, obDz);
        if (obDist < 1e-4) continue;
        const pUx = obDx / obDist;
        const pUz = obDz / obDist;

        const gx = bx - pUx * 2 * ballR;
        const gz = bz - pUz * 2 * ballR;
        const cbDx = gx - cx;
        const cbDz = gz - cz;
        const cbDist = Math.hypot(cbDx, cbDz);
        if (cbDist < 1e-4) continue;
        const cUx = cbDx / cbDist;
        const cUz = cbDz / cbDist;

        const cosCut = cUx * pUx + cUz * pUz;
        if (cosCut < 0.22) continue;

        if (!segmentClear(xz, on, cx, cz, gx, gz, CUE, ball, numBalls, ballR)) continue;
        if (!segmentClear(xz, on, bx, bz, px, pz, CUE, ball, numBalls, ballR)) continue;

        const totalDist = cbDist + obDist;
        const speed = isSnooker
          ? Math.min(3.8, Math.max(1.05, (0.85 + totalDist * 0.62) / Math.max(0.42, cosCut)))
          : Math.min(4.2, Math.max(1.15, (0.9 + totalDist * 0.68) / Math.max(0.42, cosCut)));

        let valueWeight = 1;
        if (isSnooker && state.phase === 'reds' && state.onColour) {
          valueWeight = BALL_VALUE[ball] * 0.65;
        } else if (spec.family === 'eightBall' && ball === 8) {
          valueWeight = 2.5;
        } else if (spec.family === 'chase' && spec.chase && ball === spec.chase.moneyBall) {
          valueWeight = 3.0;
        }

        const heuristic = cosCut * 4.2 - totalDist * 0.72 + valueWeight - (isFreeCandidate ? 0.35 : 0);
        const obSpin = cosCut > 0.88 ? -0.14 : cosCut > 0.74 ? 0.04 : 0;
        const cmd = buildCmd(state, state.inHand ? [cx, cz] : null, cUx, cUz, speed, 0, obSpin, nominated);
        out.push({ cmd, heuristic });
      }
    }

    if (spec.family === 'chase' && spec.chase && onSet.length > 0) {
      const lowest = onSet[0];
      if (on[lowest]) {
        const lx = xz[lowest * 2];
        const lz = xz[lowest * 2 + 1];
        const money = spec.chase.moneyBall;
        for (let target = 1; target < numBalls; target++) {
          if (target === lowest || !on[target]) continue;
          const tx = xz[target * 2];
          const tz = xz[target * 2 + 1];
          const sep = Math.hypot(tx - lx, tz - lz);
          const maxComboSep = target === money ? 0.95 : 0.55;
          if (sep > maxComboSep || sep < 1e-4) continue;

          for (const pocket of geo.pockets) {
            const px = pocket.px + pocket.ux * 0.014;
            const pz = pocket.pz + pocket.uz * 0.014;
            const obDx = px - tx;
            const obDz = pz - tz;
            const obDist = Math.hypot(obDx, obDz);
            if (obDist < 1e-4) continue;
            const pUx = obDx / obDist;
            const pUz = obDz / obDist;

            const tGx = tx - pUx * 2 * ballR;
            const tGz = tz - pUz * 2 * ballR;
            const loDx = tGx - lx;
            const loDz = tGz - lz;
            const loDist = Math.hypot(loDx, loDz);
            if (loDist < 1e-4) continue;
            const loUx = loDx / loDist;
            const loUz = loDz / loDist;
            const cosSecond = loUx * pUx + loUz * pUz;
            if (cosSecond < 0.42) continue;

            const lGx = lx - loUx * 2 * ballR;
            const lGz = lz - loUz * 2 * ballR;
            const cbDx = lGx - cx;
            const cbDz = lGz - cz;
            const cbDist = Math.hypot(cbDx, cbDz);
            if (cbDist < 1e-4) continue;
            const cUx = cbDx / cbDist;
            const cUz = cbDz / cbDist;
            const cosFirst = cUx * loUx + cUz * loUz;
            if (cosFirst < 0.42) continue;

            if (!segmentClear(xz, on, cx, cz, lGx, lGz, CUE, lowest, numBalls, ballR)) continue;
            if (!segmentClear(xz, on, lx, lz, tGx, tGz, lowest, target, numBalls, ballR)) continue;
            if (!segmentClear(xz, on, tx, tz, px, pz, target, lowest, numBalls, ballR)) continue;

            const totalDist = cbDist + loDist + obDist;
            const speed = Math.min(4.6, Math.max(1.5, (1.2 + totalDist * 0.72) / Math.max(0.45, cosFirst * cosSecond)));
            const comboBonus = target === money ? 2.8 : 0.6;
            const heuristic = cosFirst * cosSecond * 3.8 - totalDist * 0.65 + comboBonus;
            const cmd = buildCmd(state, state.inHand ? [cx, cz] : null, cUx, cUz, speed, 0, 0, -1);
            out.push({ cmd, heuristic });
          }
        }
      }
    }
  }

  out.sort((a, b) => b.heuristic - a.heuristic);
  return out;
}

function chooseBreakShot(world: World, state: GameState, rand: () => number): ShotCmd | null {
  const spec = getVariant(state.variant);
  const t = spec.table;

  if (spec.family === 'snooker') {
    const side = rand() < 0.5 ? 1 : -1;
    const cue: [number, number] = [t.lineX - 0.12, side * 0.165];
    if (!validCuePlacement(state, cue[0], cue[1])) return null;
    const targetRed = side > 0 ? RED_LAST : RED_FIRST + 10;
    if (!state.on[targetRed]) return null;

    const rx = state.xz[targetRed * 2];
    const rz = state.xz[targetRed * 2 + 1] + side * t.ballR * 1.45;
    const cmd = buildCmd(state, cue, rx - cue[0], rz - cue[1], 2.5, -side * 0.16, 0.08, -1);
    const res = evaluateShot(world, state, cmd);
    if (res.valid && !res.foul) return cmd;
    return null;
  }

  const side = rand() < 0.5 ? 1 : -1;
  const apexX = spec.family === 'chase' && state.on[1] ? state.xz[2] : t.hl / 2;
  const apexZ = spec.family === 'chase' && state.on[1] ? state.xz[3] : 0;
  const maxBreakSpeed = Math.min(6.2, t.maxCueSpeed);

  const zOffsets = [side * 0.06, -side * 0.06, 0, side * 0.14, -side * 0.14, side * 0.24];
  const speeds = [Math.min(5.6, maxBreakSpeed), Math.min(5.1, maxBreakSpeed), maxBreakSpeed, 4.8];

  let bestCmd: ShotCmd | null = null;
  let bestScore = -Infinity;
  let checked = 0;
  let legalCount = 0;

  for (const speed of speeds) {
    for (const zOff of zOffsets) {
      const cue: [number, number] = [t.lineX - 0.05, zOff];
      if (!validCuePlacement(state, cue[0], cue[1])) continue;
      for (const ob of [-0.06, 0]) {
        const cmd = buildCmd(state, cue, apexX - cue[0], apexZ - cue[1], speed, 0, ob, -1);
        const res = evaluateShot(world, state, cmd);
        checked++;
        if (res.valid && !res.foul && !res.lost) {
          legalCount++;
          const score =
            (res.won ? 1000 : 0) +
            (res.keptTurn ? 35 + res.potted * 10 : 0) +
            res.breakRailCount * 2.5 -
            Math.hypot(res.cueX, res.cueZ) * 2;
          if (score > bestScore) {
            bestScore = score;
            bestCmd = cmd;
          }
          if (res.won || (res.keptTurn && checked >= 4) || legalCount >= 3) {
            return bestCmd;
          }
        }
        if (checked >= 12 && bestCmd) return bestCmd;
      }
    }
  }

  return bestCmd;
}

function chooseSafetyOrEscape(
  world: World,
  state: GameState,
  placements: [number, number][],
  rand: () => number,
): ShotCmd {
  const spec = getVariant(state.variant);
  const t = spec.table;
  const isSnooker = spec.family === 'snooker';
  const targets = legalTargets(state);
  const onSet = ballsOn(state);

  const tryPlacements: ([number, number] | null)[] = state.inHand
    ? placements.slice(0, isSnooker ? 1 : 3)
    : [null];

  let bestCmd: ShotCmd | null = null;
  let bestScore = -Infinity;

  for (const cue of tryPlacements) {
    const cx = state.inHand && cue ? cue[0] : state.xz[0];
    const cz = state.inHand && cue ? cue[1] : state.xz[1];

    for (const b of targets.slice(0, 8)) {
      if (!state.on[b]) continue;
      const bx = state.xz[b * 2];
      const bz = state.xz[b * 2 + 1];
      const nom =
        isSnooker && state.phase === 'reds' && state.onColour && isColour(b)
          ? b
          : isSnooker && state.freeBall && !onSet.includes(b)
            ? b
            : -1;
      const baseAngle = Math.atan2(bz - cz, bx - cx);
      const dist = Math.hypot(bx - cx, bz - cz);
      const speeds = isSnooker
        ? [Math.min(2.4, Math.max(0.85, 0.65 + dist * 0.45))]
        : [
            Math.min(3.4, Math.max(1.45, 1.05 + dist * 0.7)),
            Math.min(4.4, Math.max(2.1, 1.55 + dist * 0.9)),
          ];
      const offsets = isSnooker ? [0, 0.035, -0.035] : [0, 0.04, -0.04];

      for (const speed of speeds) {
        for (const offset of offsets) {
          const ang = baseAngle + offset;
          const cmd = buildCmd(state, cue, Math.cos(ang), Math.sin(ang), speed, 0, isSnooker ? -0.08 : -0.04, nom);
          const res = evaluateShot(world, state, cmd);
          if (res.valid && !res.foul && !res.lost) {
            const safetyReward = isSnooker ? (t.hl - res.cueX) * 0.6 : res.nextTargetDist * 0.9;
            const bonus = (res.won ? 100 : 0) + (res.keptTurn ? 15 : 0);
            const score = 10 + safetyReward + res.points * 3 + bonus;
            if (score > bestScore) {
              bestScore = score;
              bestCmd = cmd;
            }
          }
        }
      }
    }
    if (bestCmd) return bestCmd;
  }

  const cue = tryPlacements[0] ?? (state.inHand ? defaultCuePlacement(state) : null);
  const cx = state.inHand && cue ? cue[0] : state.xz[0];
  const cz = state.inHand && cue ? cue[1] : state.xz[1];

  const wallZ = t.hw - t.ballR;
  const wallX = t.hl - t.ballR;
  const kickSpeeds = isSnooker ? [1.9, 2.7] : [2.2, 3.2, 4.2];
  for (const b of targets.slice(0, 4)) {
    if (!state.on[b]) continue;
    const bx = state.xz[b * 2];
    const bz = state.xz[b * 2 + 1];
    const nom = isSnooker && state.phase === 'reds' && state.onColour && isColour(b) ? b : -1;
    const mirrors: [number, number][] = [
      [bx, 2 * wallZ - bz],
      [bx, -2 * wallZ - bz],
      [2 * wallX - bx, bz],
      [-2 * wallX - bx, bz],
    ];
    for (const [mx, mz] of mirrors) {
      for (const speed of kickSpeeds) {
        const cmd = buildCmd(state, cue, mx - cx, mz - cz, speed, 0, 0, nom);
        const res = evaluateShot(world, state, cmd);
        if (res.valid && !res.foul && !res.lost) {
          return cmd;
        }
      }
    }
  }

  const fallbackTarget = targets[0] ?? 1;
  const fx = state.on[fallbackTarget] ? state.xz[fallbackTarget * 2] - cx : 1;
  const fz = state.on[fallbackTarget] ? state.xz[fallbackTarget * 2 + 1] - cz : 0;
  const angle = Math.atan2(fz, fx) + (rand() - 0.5) * 0.04;
  return buildCmd(state, cue, Math.cos(angle), Math.sin(angle), isSnooker ? 1.6 : 2.5, 0, 0, -1);
}

export function chooseAiShot(
  state: GameState,
  difficulty: AiDifficulty,
  rand: () => number = Math.random,
): ShotCmd {
  const spec = getVariant(state.variant);
  const world = World.forVariant(state.variant);
  const profile = PROFILES[difficulty];

  if (state.shotNo === 0 && state.inHand) {
    const brk = chooseBreakShot(world, state, rand);
    if (brk) {
      if (spec.family === 'snooker') {
        return applyJitter(state, brk, profile.aimJitter * 0.5, profile.speedJitter * 0.5, rand);
      }
      const jittered = applyJitter(state, brk, profile.aimJitter * 0.25, profile.speedJitter * 0.25, rand);
      const check = evaluateShot(world, state, jittered);
      if (check.valid && !check.foul && !check.lost) return jittered;
      return brk;
    }
  }

  const placements = samplePlacements(state);
  const candidates = gatherPotCandidates(state, placements);

  let bestPot: ShotCmd | null = null;
  let bestPotScore = -Infinity;
  const limit = Math.min(profile.maxCandidates, candidates.length);
  for (let i = 0; i < limit; i++) {
    const cand = candidates[i];
    const res = evaluateShot(world, state, cand.cmd);
    if (!res.valid || res.foul || res.lost) continue;
    const isGoodPot = res.won || res.keptTurn || (spec.family === 'snooker' && res.potted > 0);
    if (!isGoodPot) continue;
    const score = cand.heuristic + res.points * 2.2 + (res.won ? 100 : 0) + (res.keptTurn ? 10 : 0);
    if (score > bestPotScore) {
      bestPotScore = score;
      bestPot = cand.cmd;
    }
  }

  if (bestPot) {
    const jittered = applyJitter(state, bestPot, profile.aimJitter, profile.speedJitter, rand);
    if (spec.family !== 'snooker' && difficulty === 'pro') {
      const check = evaluateShot(world, state, jittered);
      if (!check.valid || check.lost) return bestPot;
    }
    return jittered;
  }

  const safety = chooseSafetyOrEscape(world, state, placements, rand);
  const jitteredSafety = applyJitter(state, safety, profile.aimJitter * 0.65, profile.speedJitter * 0.6, rand);
  if (spec.family !== 'snooker') {
    const check = evaluateShot(world, state, jitteredSafety);
    if (!check.valid || check.lost || (difficulty === 'pro' && check.foul)) return safety;
  }
  return jitteredSafety;
}

function applyJitter(
  state: GameState,
  cmd: ShotCmd,
  aimSigma: number,
  speedSigma: number,
  rand: () => number,
): ShotCmd {
  const maxCueSpeed = getVariant(state.variant).table.maxCueSpeed;
  const baseYaw = Math.atan2(cmd.shot.dz, cmd.shot.dx);
  const yaw = baseYaw + gaussian(rand) * aimSigma;
  const speed = cmd.shot.speed * (1 + gaussian(rand) * speedSigma);
  return buildCmd(
    state,
    cmd.cue,
    Math.cos(yaw),
    Math.sin(yaw),
    Math.min(maxCueSpeed, Math.max(0.45, speed)),
    cmd.shot.oa,
    cmd.shot.ob,
    cmd.nominated,
  );
}

export function chooseAiDecision(state: GameState, difficulty: AiDifficulty): 'play' | 'putBack' | 'replace' {
  if (getVariant(state.variant).family !== 'snooker') return 'play';
  if (!state.canPutBack) return 'play';
  if (state.freeBall) return 'play';

  const world = World.forVariant(state.variant);
  const placements = samplePlacements(state);
  const candidates = gatherPotCandidates(state, placements);
  const limit = Math.min(6, candidates.length);
  for (let i = 0; i < limit; i++) {
    const res = evaluateShot(world, state, candidates[i].cmd);
    if (res.valid && !res.foul && !res.lost && res.potted > 0) return 'play';
  }

  if (state.missed && difficulty !== 'club') return 'replace';
  return 'putBack';
}

const CHINESE8_ENDGAME_SPOTS: readonly (readonly [number, number, number])[] = [
  [1, -0.55, -0.32],
  [2, 0.18, 0.34],
  [3, 0.72, -0.28],
  [4, 0.92, 0.26],
  [8, 0.42, -0.02],
  [9, -0.78, 0.28],
  [10, -0.12, -0.38],
  [11, 0.48, 0.36],
];

const CHASE_ENDGAME_SPOTS: Record<4 | 6 | 9, readonly (readonly [number, number])[]> = {
  9: [
    [-0.86, -0.34],
    [-0.56, 0.32],
    [-0.22, -0.28],
    [0.06, 0.36],
    [0.32, -0.34],
    [0.56, 0.24],
    [0.84, -0.28],
    [0.96, 0.32],
    [0.66, -0.02],
  ],
  6: [
    [-0.82, -0.3],
    [-0.42, 0.3],
    [0.02, -0.32],
    [0.42, 0.3],
    [0.84, -0.28],
    [0.78, 0.22],
  ],
  4: [
    [-0.72, -0.26],
    [-0.1, 0.28],
    [0.52, -0.26],
    [0.86, 0.24],
  ],
};

function createBasePractice(seed: number, variant: GameVariant = 'snooker', playerCount?: number): GameState {
  const spec = getVariant(variant);
  const count =
    playerCount !== undefined && spec.supportedPlayers.includes(playerCount)
      ? playerCount
      : spec.defaultPlayers;
  return newFrame(seed, 0, new Array<number>(count).fill(0), 1, { variant, playerCount: count });
}

export function createDrillState(
  drill: PracticeDrill,
  seed: number,
  variant: GameVariant = 'snooker',
  playerCount?: number,
): GameState {
  const spec = getVariant(variant);
  const s = createBasePractice(seed, variant, playerCount);
  if (drill === 'standard') return s;

  if (spec.family === 'snooker') {
    if (drill === 'colours' || drill === 'endgame') {
      for (let i = RED_FIRST; i <= RED_LAST; i++) s.on[i] = false;
      s.phase = 'colours';
      s.nextColour = YELLOW;
      s.onColour = false;
      s.inHand = true;
      s.inHandZone = 'd';
      return s;
    }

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

  if (spec.family === 'eightBall') {
    s.on.fill(false);
    for (const [ball, x, z] of CHINESE8_ENDGAME_SPOTS) {
      s.xz[ball * 2] = x;
      s.xz[ball * 2 + 1] = z;
      s.on[ball] = true;
    }
    s.suits = ['solids', 'stripes'];
    s.scores = [3, 4];
    s.inHand = true;
    s.inHandZone = 'anywhere';
    s.shotNo = 1;
    return s;
  }

  const objectCount = spec.chase!.objectCount;
  const spots = CHASE_ENDGAME_SPOTS[objectCount];
  s.on.fill(false);
  for (let b = 1; b <= objectCount; b++) {
    s.xz[b * 2] = spots[b - 1][0];
    s.xz[b * 2 + 1] = spots[b - 1][1];
    s.on[b] = true;
  }
  s.inHand = true;
  s.inHandZone = 'anywhere';
  s.shotNo = 1;
  return s;
}
