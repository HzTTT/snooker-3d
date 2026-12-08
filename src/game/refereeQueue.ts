import { BLACK, CUE, PINK, RED_FIRST, RED_LAST, YELLOW } from '../../shared/constants.ts';
import { ST_GONE, ST_POTTED } from '../../shared/physics.ts';
import type { Call, GameState } from '../../shared/rules.ts';
import { buildTableGeometry } from '../../shared/table.ts';
import type { Pocket } from '../../shared/table.ts';
import type { TriangleStyle } from '../../shared/renderTypes.ts';
import { getVariant } from '../../shared/variants.ts';
import type { GameVariant, TableSpec } from '../../shared/variants.ts';

export type { TriangleStyle };

export interface BallMoveOp {
  readonly ball: number;
  readonly from: readonly [number, number, number];
  readonly fromPocketId: number | null;
  readonly to: readonly [number, number];
  readonly instantOnly?: boolean;
}

export type RefereeTask =
  | { readonly kind: 'respot'; readonly moves: readonly BallMoveOp[] }
  | { readonly kind: 'respotPool'; readonly moves: readonly BallMoveOp[] }
  | {
      readonly kind: 'replace';
      readonly moves: readonly BallMoveOp[];
      readonly finalStateXz: readonly number[];
      readonly finalStateOn: readonly boolean[];
    }
  | {
      readonly kind: 'rerack';
      readonly rackCenter: readonly [number, number];
      readonly triangleStyle: TriangleStyle;
      readonly rackBalls: readonly { readonly ball: number; readonly to: readonly [number, number] }[];
      readonly spotMoves: readonly BallMoveOp[];
      readonly finalStateXz: readonly number[];
      readonly finalStateOn: readonly boolean[];
    };

function findNearestPocket(pockets: readonly Pocket[], x: number, z: number, preferZSign: -1 | 1 = -1): Pocket {
  let best = pockets[0];
  let bestScore = Infinity;
  for (const p of pockets) {
    const d = Math.hypot(p.cx - x, p.cz - z);
    const sameSideBonus = Math.abs(z) < 0.05 && p.pz * preferZSign > 0 ? -0.04 : 0;
    const score = d + sameSideBonus;
    if (score < bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

function sortMovesPerimeter<T extends { readonly to: readonly [number, number]; readonly instantOnly?: boolean }>(
  moves: T[],
): T[] {
  return moves.sort((a, b) => {
    const ai = a.instantOnly ? 0 : 1;
    const bi = b.instantOnly ? 0 : 1;
    if (ai !== bi) return ai - bi;
    const aa = Math.atan2(a.to[1], a.to[0]);
    const ab = Math.atan2(b.to[1], b.to[0]);
    return aa - ab;
  });
}

export function buildPostShotTask(params: {
  spec: TableSpec;
  variant: GameVariant;
  settledPos: ArrayLike<number>;
  settledState: ArrayLike<number>;
  nextState: GameState;
  calls: readonly Call[];
  potPocketByBall: ReadonlyMap<number, number>;
}): RefereeTask | null {
  const { spec, variant, settledPos, settledState, nextState, calls, potPocketByBall } = params;
  const pockets = buildTableGeometry(spec).pockets;
  const moves: BallMoveOp[] = [];
  const count = nextState.on.length;

  for (let b = 1; b < count; b++) {
    if (b === CUE || !nextState.on[b]) continue;
    const st = settledState[b];
    const sx = settledPos[b * 3] ?? 0;
    const sz = settledPos[b * 3 + 2] ?? 0;
    const toX = nextState.xz[b * 2];
    const toZ = nextState.xz[b * 2 + 1];
    const jumped = !Number.isFinite(sx) || !Number.isFinite(sz) || Math.hypot(toX - sx, toZ - sz) > 0.02;
    const pottedOrGone = st === ST_POTTED || st === ST_GONE || potPocketByBall.has(b);

    if (!pottedOrGone && !jumped) continue;

    if (pottedOrGone) {
      const mappedId = potPocketByBall.get(b);
      const refX = Number.isFinite(sx) && Math.abs(sx) + Math.abs(sz) > 1e-6 ? sx : toX;
      const refZ = Number.isFinite(sz) && Math.abs(sx) + Math.abs(sz) > 1e-6 ? sz : toZ;
      const pocket =
        mappedId !== undefined && mappedId >= 0 && mappedId < pockets.length
          ? pockets[mappedId]
          : findNearestPocket(pockets, refX, refZ);
      moves.push({
        ball: b,
        from: [pocket.cx, 0, pocket.cz],
        fromPocketId: pocket.id,
        to: [toX, toZ],
        instantOnly: false,
      });
    } else {
      moves.push({
        ball: b,
        from: [sx, spec.ballR, sz],
        fromPocketId: null,
        to: [toX, toZ],
        instantOnly: false,
      });
    }
  }

  if (moves.length === 0) return null;

  sortMovesPerimeter(moves);
  const vSpec = getVariant(variant);
  const isSnookerRespot = vSpec.family === 'snooker' || calls.some((c) => c.k === 'respot');
  return {
    kind: isSnookerRespot ? 'respot' : 'respotPool',
    moves,
  };
}

export function buildReplaceTask(params: {
  spec: TableSpec;
  prevState: GameState;
  nextState: GameState;
  calls: readonly Call[];
}): RefereeTask | null {
  const { spec, prevState, nextState, calls } = params;
  if (!calls.some((c) => c.k === 'replaced')) return null;

  const pockets = buildTableGeometry(spec).pockets;
  const count = Math.min(prevState.on.length, nextState.on.length);
  const rawMoves: BallMoveOp[] = [];

  for (let b = 0; b < count; b++) {
    if (!nextState.on[b]) continue;
    const toX = nextState.xz[b * 2];
    const toZ = nextState.xz[b * 2 + 1];
    const prevOn = prevState.on[b];
    const prevX = prevState.xz[b * 2];
    const prevZ = prevState.xz[b * 2 + 1];

    if (!prevOn) {
      const pocket = findNearestPocket(pockets, toX, toZ);
      rawMoves.push({
        ball: b,
        from: [pocket.cx, 0, pocket.cz],
        fromPocketId: pocket.id,
        to: [toX, toZ],
      });
    } else if (Math.hypot(toX - prevX, toZ - prevZ) > 0.015) {
      rawMoves.push({
        ball: b,
        from: [prevX, spec.ballR, prevZ],
        fromPocketId: null,
        to: [toX, toZ],
      });
    }
  }

  if (rawMoves.length === 0) return null;

  sortMovesPerimeter(rawMoves);
  const moves: BallMoveOp[] = rawMoves.map((m, idx) => ({
    ...m,
    instantOnly: idx >= 4,
  }));

  return {
    kind: 'replace',
    moves,
    finalStateXz: nextState.xz.slice(),
    finalStateOn: nextState.on.slice(),
  };
}

export function buildRerackTask(params: {
  spec: TableSpec;
  variant: GameVariant;
  nextState: GameState;
}): RefereeTask | null {
  const { spec, variant, nextState } = params;
  const pockets = buildTableGeometry(spec).pockets;

  let triangleStyle: TriangleStyle;
  let firstRackBall = 1;
  let lastRackBall = 15;

  if (variant === 'snooker') {
    triangleStyle = 'triangle15';
    firstRackBall = RED_FIRST;
    lastRackBall = RED_LAST;
  } else if (variant === 'chinese8' || variant === 'cards') {
    triangleStyle = 'triangle15';
    firstRackBall = 1;
    lastRackBall = 15;
  } else if (variant === 'chase9') {
    triangleStyle = 'diamond9';
    firstRackBall = 1;
    lastRackBall = 9;
  } else if (variant === 'chase6') {
    triangleStyle = 'triangle6';
    firstRackBall = 1;
    lastRackBall = 6;
  } else {
    triangleStyle = 'diamond4';
    firstRackBall = 1;
    lastRackBall = 4;
  }

  const rackBalls: { readonly ball: number; readonly to: readonly [number, number] }[] = [];
  let sumX = 0;
  let sumZ = 0;

  for (let b = firstRackBall; b <= lastRackBall; b++) {
    if (!nextState.on[b]) continue;
    const x = nextState.xz[b * 2];
    const z = nextState.xz[b * 2 + 1];
    rackBalls.push({ ball: b, to: [x, z] });
    sumX += x;
    sumZ += z;
  }

  if (rackBalls.length === 0) return null;

  const rackCenter: readonly [number, number] = [sumX / rackBalls.length, sumZ / rackBalls.length];
  const spotMoves: BallMoveOp[] = [];

  if (variant === 'snooker') {
    for (let c = YELLOW; c <= BLACK; c++) {
      if (!nextState.on[c]) continue;
      const toX = nextState.xz[c * 2];
      const toZ = nextState.xz[c * 2 + 1];
      const pocket = findNearestPocket(pockets, toX, toZ);
      spotMoves.push({
        ball: c,
        from: [pocket.cx, 0, pocket.cz],
        fromPocketId: pocket.id,
        to: [toX, toZ],
        instantOnly: c < PINK,
      });
    }
    sortMovesPerimeter(spotMoves);
  }

  return {
    kind: 'rerack',
    rackCenter,
    triangleStyle,
    rackBalls,
    spotMoves,
    finalStateXz: nextState.xz.slice(),
    finalStateOn: nextState.on.slice(),
  };
}
