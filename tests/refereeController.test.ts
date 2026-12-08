import assert from 'node:assert/strict';
import test from 'node:test';

import { BLACK, CUE, PINK, RED_FIRST, ROOM_HX, ROOM_HZ, YELLOW } from '../shared/constants.ts';
import { ST_GONE, ST_POTTED, ST_REST } from '../shared/physics.ts';
import { applyShot, newFrame, replaceBalls, respot, respotPool } from '../shared/rules.ts';
import type { Call, GameState } from '../shared/rules.ts';
import { buildTableGeometry } from '../shared/table.ts';
import { GAME_VARIANTS, TABLE_SPECS, getVariant } from '../shared/variants.ts';
import type { GameVariant, TableSpec } from '../shared/variants.ts';
import { RefereeController } from '../src/game/refereeController.ts';
import type { RefereeMotionState, RefereePhase } from '../src/game/refereeController.ts';
import { buildPostShotTask, buildReplaceTask, buildRerackTask } from '../src/game/refereeQueue.ts';
import type { TriangleStyle } from '../src/game/refereeQueue.ts';
import {
  applyLocalAvoidance,
  buildRefereeSmartObjects,
  planRefereePath,
  resolveTargetSmartObject,
  selectStandbySmartObject,
} from '../src/game/refereeSmartObjects.ts';
import {
  ARMCHAIR_XS,
  ARMCHAIR_Z,
  SIDE_TABLE_XS,
  TROPHY_TABLE_R,
  TROPHY_TABLE_X,
  TROPHY_TABLE_Z,
  isPointInSightlineCone,
} from '../shared/smartZones.ts';
import type { SightlineQuery } from '../shared/smartZones.ts';

const NO_SIGHT: SightlineQuery = { cueX: 0, cueZ: 0, dirX: 1, dirZ: 0, active: false };

function segmentIntersectsBox(x0: number, z0: number, x1: number, z1: number, hx: number, hz: number): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  let tMin = 0;
  let tMax = 1;
  if (Math.abs(dx) < 1e-8) {
    if (x0 < -hx || x0 > hx) return false;
  } else {
    let tx1 = (-hx - x0) / dx;
    let tx2 = (hx - x0) / dx;
    if (tx1 > tx2) [tx1, tx2] = [tx2, tx1];
    tMin = Math.max(tMin, tx1);
    tMax = Math.min(tMax, tx2);
    if (tMin > tMax) return false;
  }
  if (Math.abs(dz) < 1e-8) {
    if (z0 < -hz || z0 > hz) return false;
  } else {
    let tz1 = (-hz - z0) / dz;
    let tz2 = (hz - z0) / dz;
    if (tz1 > tz2) [tz1, tz2] = [tz2, tz1];
    tMin = Math.max(tMin, tz1);
    tMax = Math.min(tMax, tz2);
    if (tMin > tMax) return false;
  }
  return tMax >= tMin && tMax > 1e-6 && tMin < 1 - 1e-6;
}

function segmentCircleMinDist(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / l2)) : 0;
  return Math.hypot(cx - (ax + dx * t), cz - (az + dz * t));
}

function stepMotion(
  ctrl: RefereeController,
  spec: TableSpec,
  dt = 1 / 60,
  overrides: {
    sight?: SightlineQuery;
    playerPositions?: readonly (readonly [number, number])[];
    ballsMoving?: boolean;
    ballFocus?: readonly [number, number, number];
  } = {},
): RefereeMotionState {
  return ctrl.step({
    dt,
    spec,
    sight: overrides.sight ?? NO_SIGHT,
    ballFocus: overrides.ballFocus ?? [0, spec.ballR, 0],
    shooterEye: [-2.0, 0.55, 0],
    playerPositions: overrides.playerPositions ?? [],
    ballsMoving: overrides.ballsMoving ?? false,
  });
}

test('buildRefereeSmartObjects generates valid pockets, spots, rackZone, and standby slots across all table specs', () => {
  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9, TABLE_SPECS.pool9]) {
    const objects = buildRefereeSmartObjects(spec);
    const pockets = objects.filter((o) => o.kind === 'pocket');
    const spots = objects.filter((o) => o.kind === 'spot');
    const rackZones = objects.filter((o) => o.kind === 'rackZone');
    const standbys = objects.filter((o) => o.kind === 'standby');

    assert.equal(pockets.length, 6);
    assert.equal(spots.length, spec.spots.length);
    assert.equal(rackZones.length, 1);
    assert.ok(standbys.length >= 5);

    const ids = new Set(objects.map((o) => o.id));
    assert.equal(ids.size, objects.length);

    const keepX = spec.hl + spec.tableOut + 0.24;
    const keepZ = spec.hw + spec.tableOut + 0.24;
    const trophyClear = TROPHY_TABLE_R + 0.24;

    for (const obj of objects) {
      const [sx, sz] = obj.standPos;
      assert.ok(Math.abs(sx) <= ROOM_HX - 0.36 + 1e-6, `${obj.id} X inside room`);
      assert.ok(Math.abs(sz) <= ROOM_HZ - 0.36 + 1e-6, `${obj.id} Z inside room`);
      assert.ok(Math.abs(sx) >= keepX - 1e-6 || Math.abs(sz) >= keepZ - 1e-6, `${obj.id} outside table footprint`);
      assert.ok(
        Math.hypot(sx - TROPHY_TABLE_X, sz - TROPHY_TABLE_Z) >= trophyClear - 1e-6,
        `${obj.id} clear of trophy table`,
      );

      const targetX = obj.kind === 'standby' ? 0 : obj.reachTarget[0];
      const targetZ = obj.kind === 'standby' ? 0 : obj.reachTarget[2];
      const expectedYaw = Math.atan2(targetZ - sz, targetX - sx);
      const yawDiff = Math.abs(Math.atan2(Math.sin(obj.standYaw - expectedYaw), Math.cos(obj.standYaw - expectedYaw)));
      assert.ok(yawDiff < 1e-6, `${obj.id} faces target`);
    }

    assert.ok(rackZones[0].reachTarget[0] > 0, 'rackZone on +X foot side');
    assert.equal(rackZones[0].hand, 'both');
  }
});

test('resolveTargetSmartObject handles arbitrary shifted coordinates, obstacle avoidance, and handOverride', () => {
  const spec = TABLE_SPECS.snooker12;
  const shiftedTarget = resolveTargetSmartObject(1.4, -0.75, spec, []);
  assert.equal(shiftedTarget.tableSide, 'north');
  assert.ok(Math.abs(shiftedTarget.standPos[1]) >= spec.hw + spec.tableOut + 0.24 - 1e-6);

  const blockingNorth: readonly [number, number] = [shiftedTarget.standPos[0], shiftedTarget.standPos[1]];
  const avoided = resolveTargetSmartObject(1.4, -0.75, spec, [blockingNorth], 'avoid-test', 'left');
  assert.equal(avoided.hand, 'left');
  assert.ok(
    Math.hypot(avoided.standPos[0] - blockingNorth[0], avoided.standPos[1] - blockingNorth[1]) >= 0.45,
    'avoids player standing directly on closest edge',
  );
});

test('selectStandbySmartObject penalizes sightline cones and close players while preserving hysteresis', () => {
  const spec = TABLE_SPECS.snooker12;
  const first = selectStandbySmartObject(spec, NO_SIGHT, [], null);
  const sameWithHysteresis = selectStandbySmartObject(spec, NO_SIGHT, [], first.id);
  assert.equal(sameWithHysteresis.id, first.id);

  const sight: SightlineQuery = {
    cueX: -2.0,
    cueZ: first.standPos[1],
    dirX: 1,
    dirZ: 0,
    active: true,
  };
  assert.equal(isPointInSightlineCone(first.standPos[0], first.standPos[1], sight), true);
  const evicted = selectStandbySmartObject(spec, sight, [], first.id);
  assert.notEqual(evicted.id, first.id);
  assert.equal(isPointInSightlineCone(evicted.standPos[0], evicted.standPos[1], sight), false);

  const playerAtEvicted: readonly [number, number] = [evicted.standPos[0] + 0.2, evicted.standPos[1]];
  const awayFromPlayer = selectStandbySmartObject(spec, sight, [playerAtEvicted], evicted.id);
  assert.notEqual(awayFromPlayer.id, evicted.id);
  assert.ok(
    Math.hypot(awayFromPlayer.standPos[0] - playerAtEvicted[0], awayFromPlayer.standPos[1] - playerAtEvicted[1]) >=
      0.78,
  );
});

test('planRefereePath never intersects table keep-out box or TROPHY_TABLE across corner-to-corner transitions', () => {
  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9, TABLE_SPECS.pool9]) {
    const keepX = spec.hl + spec.tableOut + 0.24 - 1e-3;
    const keepZ = spec.hw + spec.tableOut + 0.24 - 1e-3;
    const trophyMinDist = TROPHY_TABLE_R + 0.24 - 1e-3;

    const corners: readonly (readonly [number, number])[] = [
      [-(spec.hl + spec.tableOut + 0.28), -(spec.hw + spec.tableOut + 0.28)],
      [spec.hl + spec.tableOut + 0.28, spec.hw + spec.tableOut + 0.28],
      [spec.hl + spec.tableOut + 0.28, -(spec.hw + spec.tableOut + 0.28)],
      [-(spec.hl + spec.tableOut + 0.28), spec.hw + spec.tableOut + 0.28],
      [-1.5, TROPHY_TABLE_Z],
      [1.5, TROPHY_TABLE_Z],
    ];

    for (let i = 0; i < corners.length; i++) {
      for (let j = 0; j < corners.length; j++) {
        if (i === j) continue;
        const from = corners[i];
        const to = corners[j];
        const path = planRefereePath(from, to, spec, NO_SIGHT, []);
        assert.ok(path.length >= 1);
        assert.deepEqual(path[path.length - 1], [to[0], to[1]]);

        let prev: readonly [number, number] = from;
        for (const wp of path) {
          assert.equal(
            segmentIntersectsBox(prev[0], prev[1], wp[0], wp[1], keepX, keepZ),
            false,
            `path ${i}->${j} on ${spec.id} must not intersect table keep-out`,
          );
          assert.ok(
            segmentCircleMinDist(prev[0], prev[1], wp[0], wp[1], TROPHY_TABLE_X, TROPHY_TABLE_Z) >= trophyMinDist,
            `path ${i}->${j} on ${spec.id} must clear TROPHY_TABLE`,
          );
          prev = wp;
        }
      }
    }

    const direct = planRefereePath([-1.0, -(spec.hw + 0.6)], [1.0, -(spec.hw + 0.6)], spec, NO_SIGHT, []);
    assert.equal(direct.length, 1);
  }
});

test('applyLocalAvoidance separates smoothly from players and clamps outside table', () => {
  const spec = TABLE_SPECS.snooker12;
  const obs: readonly [number, number] = [0, -1.6];
  const [ax, az] = applyLocalAvoidance(0.1, -1.55, 1, 0, spec, [obs]);
  assert.ok(Math.hypot(ax - obs[0], az - obs[1]) >= 0.72 - 1e-6);
  assert.ok(
    Math.abs(ax) >= spec.hl + spec.tableOut + 0.22 - 1e-6 || Math.abs(az) >= spec.hw + spec.tableOut + 0.22 - 1e-6,
  );
});

test('buildRerackTask supports all 6 game variants with exact triangle styles and counts', () => {
  const expected: Record<GameVariant, { style: TriangleStyle; rackCount: number; spotCount: number }> = {
    snooker: { style: 'triangle15', rackCount: 15, spotCount: 6 },
    chinese8: { style: 'triangle15', rackCount: 15, spotCount: 0 },
    cards: { style: 'triangle15', rackCount: 15, spotCount: 0 },
    chase9: { style: 'diamond9', rackCount: 9, spotCount: 0 },
    chase6: { style: 'triangle6', rackCount: 6, spotCount: 0 },
    chase4: { style: 'diamond4', rackCount: 4, spotCount: 0 },
  };

  for (const variant of GAME_VARIANTS) {
    const vSpec = getVariant(variant);
    const state = newFrame(42, 0, [0, 0], 1, { variant });
    const task = buildRerackTask({ spec: vSpec.table, variant, nextState: state });
    assert.ok(task !== null && task.kind === 'rerack', `${variant} produces rerack task`);
    assert.equal(task.triangleStyle, expected[variant].style);
    assert.equal(task.rackBalls.length, expected[variant].rackCount);
    assert.equal(task.spotMoves.length, expected[variant].spotCount);

    const meanX = task.rackBalls.reduce((s, b) => s + b.to[0], 0) / task.rackBalls.length;
    const meanZ = task.rackBalls.reduce((s, b) => s + b.to[1], 0) / task.rackBalls.length;
    assert.ok(Math.hypot(task.rackCenter[0] - meanX, task.rackCenter[1] - meanZ) < 1e-9);
  }
});

test('buildPostShotTask produces respot and respotPool diffs across all 6 variants', () => {
  {
    const vSpec = getVariant('snooker');
    const state = newFrame(7, 0, [0, 0], 1, { variant: 'snooker' });
    const nextState: GameState = { ...state, xz: state.xz.slice(), on: state.on.slice() };
    respot(nextState, [PINK, BLACK]);

    const settledPos = new Float64Array(vSpec.numBalls * 3);
    const settledState = new Uint8Array(vSpec.numBalls).fill(ST_REST);
    for (let b = 1; b < vSpec.numBalls; b++) {
      settledPos[b * 3] = state.xz[b * 2];
      settledPos[b * 3 + 1] = vSpec.table.ballR;
      settledPos[b * 3 + 2] = state.xz[b * 2 + 1];
    }
    const pockets = buildTableGeometry(vSpec.table).pockets;
    settledState[PINK] = ST_POTTED;
    settledPos[PINK * 3] = pockets[1].cx;
    settledPos[PINK * 3 + 2] = pockets[1].cz;
    settledState[BLACK] = ST_GONE;
    settledPos[BLACK * 3] = pockets[0].cx;
    settledPos[BLACK * 3 + 2] = pockets[0].cz;

    const task = buildPostShotTask({
      spec: vSpec.table,
      variant: 'snooker',
      settledPos,
      settledState,
      nextState,
      calls: [{ k: 'pot', ball: PINK, pts: 6 }],
      potPocketByBall: new Map([[PINK, 1]]),
    });

    assert.ok(task !== null && task.kind === 'respot');
    assert.equal(task.moves.length, 2);
    const pinkMove = task.moves.find((m) => m.ball === PINK)!;
    assert.equal(pinkMove.fromPocketId, 1);
    assert.deepEqual(pinkMove.from, [pockets[1].cx, 0, pockets[1].cz]);
    const blackMove = task.moves.find((m) => m.ball === BLACK)!;
    assert.equal(blackMove.fromPocketId, 0);
  }

  for (const variant of ['chinese8', 'chase9', 'chase6', 'chase4', 'cards'] as const) {
    const vSpec = getVariant(variant);
    const state = newFrame(11, 0, [0, 0], 1, { variant });
    const nextState: GameState = { ...state, xz: state.xz.slice(), on: state.on.slice() };
    const moneyBall = vSpec.chase ? vSpec.chase.moneyBall : 8;
    respotPool(nextState, [moneyBall]);

    const settledPos = new Float64Array(vSpec.numBalls * 3);
    const settledState = new Uint8Array(vSpec.numBalls).fill(ST_REST);
    for (let b = 1; b < vSpec.numBalls; b++) {
      settledPos[b * 3] = state.xz[b * 2];
      settledPos[b * 3 + 1] = vSpec.table.ballR;
      settledPos[b * 3 + 2] = state.xz[b * 2 + 1];
    }
    const pockets = buildTableGeometry(vSpec.table).pockets;
    settledState[moneyBall] = ST_POTTED;
    settledPos[moneyBall * 3] = pockets[2].cx;
    settledPos[moneyBall * 3 + 2] = pockets[2].cz;

    const task = buildPostShotTask({
      spec: vSpec.table,
      variant,
      settledPos,
      settledState,
      nextState,
      calls: [],
      potPocketByBall: new Map([[moneyBall, 2]]),
    });
    assert.ok(task !== null && task.kind === 'respotPool', `${variant} produces respotPool`);
    assert.equal(task.moves.length, 1);
    assert.equal(task.moves[0].ball, moneyBall);
    assert.equal(task.moves[0].fromPocketId, 2);
  }
});

test('buildReplaceTask builds perimeter-sorted replace moves and caps animated count at 4', () => {
  const vSpec = getVariant('snooker');
  const s0 = newFrame(19, 0, [0, 0], 1, { variant: 'snooker' });
  s0.on[CUE] = true;
  s0.inHand = false;
  s0.xz[0] = -1.2;
  s0.xz[1] = 0;

  const movedXz = s0.xz.slice();
  const movedOn = s0.on.slice();
  movedXz[0] = 0.5;
  for (let r = RED_FIRST; r < RED_FIRST + 5; r++) {
    movedXz[r * 2] -= 0.25;
  }
  const shot = applyShot(s0, RED_FIRST, {
    firstHit: -1,
    potted: [],
    cuePotted: false,
    cueOff: false,
    off: [],
    jump: false,
    push: false,
    touchingOn: -1,
    xz: movedXz,
    on: movedOn,
  });
  const rep = replaceBalls(shot.state);
  assert.ok(rep !== null);

  const task = buildReplaceTask({
    spec: vSpec.table,
    prevState: shot.state,
    nextState: rep.state,
    calls: rep.calls,
  });
  assert.ok(task !== null && task.kind === 'replace');
  assert.equal(task.moves.length, 6);
  const animated = task.moves.filter((m) => !m.instantOnly);
  const instant = task.moves.filter((m) => m.instantOnly);
  assert.equal(animated.length, 4);
  assert.equal(instant.length, 2);

  const noneTask = buildReplaceTask({
    spec: vSpec.table,
    prevState: shot.state,
    nextState: rep.state,
    calls: [] as readonly Call[],
  });
  assert.equal(noneTask, null);
});

test('RefereeController waits when ballsMoving, warps within <5mm, and sequences Dynamic Parenting cleanly', () => {
  const spec = TABLE_SPECS.snooker12;
  const ctrl = new RefereeController(spec);
  const pockets = buildTableGeometry(spec).pockets;
  const pocketObj = buildRefereeSmartObjects(spec).find((o) => o.id === 'pocket-1')!;
  const targetPos: readonly [number, number] = [spec.spots[PINK - YELLOW][0], spec.spots[PINK - YELLOW][1]];
  const targetObj = resolveTargetSmartObject(
    targetPos[0],
    targetPos[1],
    spec,
    [],
    'pink-spot',
    pocketObj.hand === 'left' ? 'left' : 'right',
  );

  ctrl.enqueue({
    kind: 'respot',
    moves: [
      {
        ball: PINK,
        from: [pockets[1].cx, 0, pockets[1].cz],
        fromPocketId: 1,
        to: targetPos,
      },
    ],
  });

  const movingFocus: readonly [number, number, number] = [0.6, spec.ballR, -0.2];
  const stMoving = stepMotion(ctrl, spec, 1 / 60, { ballsMoving: true, ballFocus: movingFocus });
  assert.equal(stMoving.phase, 'standby');
  assert.deepEqual(stMoving.gazeTarget, movingFocus);
  assert.equal(ctrl.isBusy(), true);

  const seenPhases = new Set<RefereePhase>();
  let sawPocketHidden = false;
  let sawPocketEmerge = false;
  let sawHeld = false;
  let sawPlacedWorld = false;
  let walkToSourceTerminalErr = Infinity;
  let walkToSourceYawErr = Infinity;
  let carryToTargetTerminalErr = Infinity;
  let carryToTargetYawErr = Infinity;

  let prevPhase: RefereePhase = 'standby';
  const handSockets = {
    left: [0.1, 0.5, -0.1] as const,
    right: [0.2, 0.5, -0.2] as const,
  };

  for (let i = 0; i < 1200; i++) {
    const st = stepMotion(ctrl, spec, 1 / 60);
    seenPhases.add(st.phase);
    const ov = ctrl.getVisualOverrides(handSockets).get(PINK);

    if (prevPhase === 'walkToSource' && st.phase === 'reachAndPick') {
      walkToSourceTerminalErr = Math.hypot(st.x - pocketObj.standPos[0], st.z - pocketObj.standPos[1]);
      walkToSourceYawErr = Math.abs(
        Math.atan2(Math.sin(st.yaw - pocketObj.standYaw), Math.cos(st.yaw - pocketObj.standYaw)),
      );
    }
    if (prevPhase === 'carryToTarget' && st.phase === 'reachAndPlace') {
      carryToTargetTerminalErr = Math.hypot(st.x - targetObj.standPos[0], st.z - targetObj.standPos[1]);
      carryToTargetYawErr = Math.abs(
        Math.atan2(Math.sin(st.yaw - targetObj.standYaw), Math.cos(st.yaw - targetObj.standYaw)),
      );
    }

    if (st.phase === 'reachAndPick' && ov) {
      if (ov.mode === 'hidden') sawPocketHidden = true;
      if (ov.mode === 'worldPos') sawPocketEmerge = true;
      if (ov.mode === 'held') {
        sawHeld = true;
        assert.ok(ov.pos !== undefined);
        assert.equal(ov.suppressShadow, true);
      }
    }
    if (st.phase === 'carryToTarget') {
      assert.equal(ov?.mode, 'held');
      assert.equal(ov?.suppressShadow, true);
    }
    if (st.phase === 'reachAndPlace' && ov?.mode === 'worldPos') {
      sawPlacedWorld = true;
      assert.equal(ov.suppressShadow, false);
      assert.deepEqual(ov.pos, [targetPos[0], spec.ballR, targetPos[1]]);
    }

    prevPhase = st.phase;
    if (st.phase === 'standby' && !ctrl.isBusy() && i > 10) break;
  }

  for (const p of ['walkToSource', 'reachAndPick', 'carryToTarget', 'reachAndPlace', 'retreat', 'standby'] as const) {
    assert.ok(seenPhases.has(p), `visited phase ${p}`);
  }
  assert.equal(sawPocketHidden, true);
  assert.equal(sawPocketEmerge, true);
  assert.equal(sawHeld, true);
  assert.equal(sawPlacedWorld, true);
  assert.ok(walkToSourceTerminalErr < 0.005, `walkToSource terminal err < 5mm (${walkToSourceTerminalErr})`);
  assert.ok(walkToSourceYawErr < 0.02, `walkToSource yaw aligned (${walkToSourceYawErr})`);
  assert.ok(carryToTargetTerminalErr < 0.005, `carryToTarget terminal err < 5mm (${carryToTargetTerminalErr})`);
  assert.ok(carryToTargetYawErr < 0.02, `carryToTarget yaw aligned (${carryToTargetYawErr})`);

  assert.equal(ctrl.getPhase(), 'standby');
  assert.equal(ctrl.isBusy(), false);
  assert.equal(ctrl.getVisualOverrides().size, 0);
});

test('RefereeController executes full snooker rerack including triangle prop and spotMoves with zero stuck overrides', () => {
  const vSpec = getVariant('snooker');
  const state = newFrame(99, 0, [0, 0], 1, { variant: 'snooker' });
  const task = buildRerackTask({ spec: vSpec.table, variant: 'snooker', nextState: state })!;
  const ctrl = new RefereeController(vSpec.table);
  ctrl.enqueue(task);

  const seenPhases = new Set<RefereePhase>();
  let sawTriangleVisible = false;
  let sawRackSettleTightening = false;

  for (let i = 0; i < 2500; i++) {
    const st = stepMotion(ctrl, vSpec.table, 1 / 60);
    seenPhases.add(st.phase);
    if (st.triangleProp.visible) sawTriangleVisible = true;
    if (st.phase === 'rackSettle') {
      const ov = ctrl.getVisualOverrides().get(RED_FIRST);
      if (ov && ov.mode === 'worldPos') sawRackSettleTightening = true;
    }
    if (st.phase === 'standby' && !ctrl.isBusy() && i > 10) break;
  }

  for (const p of [
    'walkToSource',
    'rackLower',
    'rackSettle',
    'rackLift',
    'reachAndPick',
    'carryToTarget',
    'reachAndPlace',
    'retreat',
    'standby',
  ] as const) {
    assert.ok(seenPhases.has(p), `rerack visited phase ${p}`);
  }
  assert.equal(sawTriangleVisible, true);
  assert.equal(sawRackSettleTightening, true);
  assert.equal(ctrl.getPhase(), 'standby');
  assert.equal(ctrl.getVisualOverrides().size, 0);
  assert.equal(ctrl.isBusy(), false);
});

test('cancelNow clears overrides immediately during every active phase and returns cleanly to standby', () => {
  const phasesToTest: readonly RefereePhase[] = [
    'walkToSource',
    'reachAndPick',
    'carryToTarget',
    'reachAndPlace',
    'rackLower',
    'rackSettle',
    'rackLift',
  ];

  const vSpec = getVariant('snooker');
  const frame = newFrame(5, 0, [0, 0], 1, { variant: 'snooker' });
  const rerackTask = buildRerackTask({ spec: vSpec.table, variant: 'snooker', nextState: frame })!;
  const pockets = buildTableGeometry(vSpec.table).pockets;

  for (const targetPhase of phasesToTest) {
    const ctrl = new RefereeController(vSpec.table);
    if (targetPhase === 'rackLower' || targetPhase === 'rackSettle' || targetPhase === 'rackLift') {
      ctrl.enqueue(rerackTask);
    } else {
      ctrl.enqueue({
        kind: 'respot',
        moves: [
          {
            ball: BLACK,
            from: [pockets[0].cx, 0, pockets[0].cz],
            fromPocketId: 0,
            to: [vSpec.table.spots[BLACK - YELLOW][0], vSpec.table.spots[BLACK - YELLOW][1]],
          },
        ],
      });
    }

    let reached = false;
    for (let i = 0; i < 1200; i++) {
      const st = stepMotion(ctrl, vSpec.table, 1 / 60);
      if (st.phase === targetPhase) {
        reached = true;
        break;
      }
    }
    assert.equal(reached, true, `reached phase ${targetPhase}`);

    ctrl.cancelNow();
    assert.equal(ctrl.getVisualOverrides().size, 0, `overrides cleared immediately in ${targetPhase}`);
    assert.equal(ctrl.getQueueLength(), 0, `queue cleared immediately in ${targetPhase}`);
    assert.equal(ctrl.getActiveTaskKind(), null, `activeTask cleared immediately in ${targetPhase}`);
    assert.equal(ctrl.isBusy(), false, `not busy after cancelNow in ${targetPhase}`);

    const postCancel = stepMotion(ctrl, vSpec.table, 1 / 60);
    assert.equal(postCancel.triangleProp.visible, false, `triangle hidden after cancel in ${targetPhase}`);
    assert.ok(
      postCancel.phase === 'retreat' || postCancel.phase === 'standby',
      `enters retreat/standby after cancel in ${targetPhase}`,
    );

    let backToStandby = postCancel.phase === 'standby';
    for (let i = 0; i < 800 && !backToStandby; i++) {
      const st = stepMotion(ctrl, vSpec.table, 1 / 60);
      if (st.phase === 'standby') backToStandby = true;
    }
    assert.equal(backToStandby, true, `returned cleanly to standby after cancel in ${targetPhase}`);
  }
});

test('standby sightline eviction moves referee out of activeSight cone without overlapping table or trophy table', () => {
  const spec = TABLE_SPECS.snooker12;
  const ctrl = new RefereeController(spec);
  const initial = stepMotion(ctrl, spec, 1 / 60);
  assert.equal(initial.phase, 'standby');

  const sight: SightlineQuery = {
    cueX: -2.5,
    cueZ: initial.z,
    dirX: 1,
    dirZ: 0,
    active: true,
  };
  assert.equal(isPointInSightlineCone(initial.x, initial.z, sight), true);

  let settled = stepMotion(ctrl, spec, 1 / 60, { sight });
  for (let i = 0; i < 600; i++) {
    settled = stepMotion(ctrl, spec, 1 / 60, { sight });
    assert.ok(Math.hypot(settled.x - TROPHY_TABLE_X, settled.z - TROPHY_TABLE_Z) >= TROPHY_TABLE_R + 0.22 - 1e-3);
    if (settled.phase === 'standby' && !isPointInSightlineCone(settled.x, settled.z, sight)) break;
  }

  assert.equal(settled.phase, 'standby');
  assert.equal(isPointInSightlineCone(settled.x, settled.z, sight), false);
});

test('enqueue prioritizes rerack/replace over stale pending tasks and caps queue length', () => {
  const vSpec = getVariant('snooker');
  const ctrl = new RefereeController(vSpec.table);
  for (let i = 0; i < 12; i++) {
    ctrl.enqueue({
      kind: 'respot',
      moves: [{ ball: BLACK, from: [1.7, 0, 0.8], fromPocketId: 0, to: [1.4, 0] }],
    });
  }
  assert.ok(ctrl.getQueueLength() <= 8);

  const frame = newFrame(1, 0, [0, 0], 1, { variant: 'snooker' });
  const rerack = buildRerackTask({ spec: vSpec.table, variant: 'snooker', nextState: frame })!;
  ctrl.enqueue(rerack);
  assert.equal(ctrl.getQueueLength(), 1);
  const st = stepMotion(ctrl, vSpec.table, 1 / 60);
  assert.equal(st.activeTaskKind, 'rerack');
});

test('walk stall / pocket-obstacle recovery prevents deadlock and releases all visual overrides', () => {
  const spec = TABLE_SPECS.snooker12;
  const ctrl = new RefereeController(spec);
  const pockets = buildTableGeometry(spec).pockets;
  const pocketObj = buildRefereeSmartObjects(spec).find((o) => o.id === `pocket-${pockets[0].id}`)!;
  const spotObj = resolveTargetSmartObject(spec.spots[5][0], spec.spots[5][1], spec, []);

  ctrl.enqueue({
    kind: 'respot',
    moves: [
      {
        ball: BLACK,
        from: [pockets[0].cx, 0, pockets[0].cz],
        fromPocketId: pockets[0].id,
        to: [spec.spots[5][0], spec.spots[5][1]],
      },
    ],
  });

  const blockers: readonly (readonly [number, number])[] = [pocketObj.standPos, spotObj.standPos];
  let settled = false;
  for (let i = 0; i < 1400; i++) {
    const st = stepMotion(ctrl, spec, 1 / 60, { playerPositions: blockers });
    if (!ctrl.isBusy() && st.phase === 'standby') {
      settled = true;
      break;
    }
  }
  assert.equal(settled, true, 'stalled walk must recover cleanly');
  assert.equal(ctrl.getVisualOverrides().size, 0, 'recovered walk must release all overrides');
});

test('armchairs and side tables along south wall are avoided by path planner and local avoidance', () => {
  const spec = TABLE_SPECS.snooker12;
  const from: readonly [number, number] = [ARMCHAIR_XS[0] - 0.6, ARMCHAIR_Z - 0.35];
  const to: readonly [number, number] = [ARMCHAIR_XS[2] + 0.6, ARMCHAIR_Z - 0.35];
  const path = planRefereePath(from, to, spec, NO_SIGHT, []);

  let prev: readonly [number, number] = from;
  for (const wp of path) {
    for (const ax of ARMCHAIR_XS) {
      assert.ok(
        segmentCircleMinDist(prev[0], prev[1], wp[0], wp[1], ax, ARMCHAIR_Z) >= 0.45,
        `path clipped armchair at (${ax}, ${ARMCHAIR_Z})`,
      );
    }
    for (const tx of SIDE_TABLE_XS) {
      assert.ok(
        segmentCircleMinDist(prev[0], prev[1], wp[0], wp[1], tx, ARMCHAIR_Z) >= 0.32,
        `path clipped side table at (${tx}, ${ARMCHAIR_Z})`,
      );
    }
    prev = wp;
  }

  const [lax, laz] = applyLocalAvoidance(ARMCHAIR_XS[1], ARMCHAIR_Z - 0.1, 1, 0, spec, []);
  assert.ok(Math.hypot(lax - ARMCHAIR_XS[1], laz - ARMCHAIR_Z) >= 0.52);

  const playerPushingIntoChair: readonly [number, number] = [ARMCHAIR_XS[1], ARMCHAIR_Z - 0.8];
  const [px2, pz2] = applyLocalAvoidance(ARMCHAIR_XS[1], ARMCHAIR_Z - 0.4, 1, 0, spec, [playerPushingIntoChair]);
  assert.ok(
    Math.hypot(px2 - ARMCHAIR_XS[1], pz2 - ARMCHAIR_Z) >= 0.54 - 1e-6,
    'player obstacle must not push referee inside armchair-1',
  );
});

test('replace preempts active respot immediately and cancelNow stays clear of active sightline', () => {
  const vSpec = getVariant('snooker');
  const spec = vSpec.table;
  const ctrl = new RefereeController(spec);
  const frame = newFrame(9, 0, [0, 0], 1, { variant: 'snooker' });
  const prev = { ...frame, xz: frame.xz.slice(), on: frame.on.slice() };
  prev.xz[YELLOW * 2] += 0.25;

  ctrl.enqueue({
    kind: 'respot',
    moves: [{ ball: BLACK, from: [1.7, 0, 0.8], fromPocketId: 0, to: [1.46, 0] }],
  });
  for (let i = 0; i < 20; i++) stepMotion(ctrl, spec, 1 / 60);
  assert.equal(ctrl.getActiveTaskKind(), 'respot');

  const rep = buildReplaceTask({ spec, prevState: prev, nextState: frame, calls: [{ k: 'replaced' }] })!;
  ctrl.enqueue(rep);
  const next = stepMotion(ctrl, spec, 1 / 60);
  assert.equal(next.activeTaskKind, 'replace');

  const activeSight: SightlineQuery = { cueX: next.x - 1.0, cueZ: next.z, dirX: 1, dirZ: 0, active: true };
  ctrl.cancelNow(activeSight, []);
  let endSt = next;
  for (let i = 0; i < 500; i++) {
    endSt = stepMotion(ctrl, spec, 1 / 60, { sight: activeSight });
    if (endSt.phase === 'standby') break;
  }
  assert.equal(endSt.phase, 'standby');
  assert.equal(isPointInSightlineCone(endSt.x, endSt.z, activeSight), false);
});
