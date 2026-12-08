import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { BLACK, BLUE, BROWN, CUE, PINK, RED_FIRST, YELLOW } from '../shared/constants.ts';
import { startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { EV_POT, World } from '../shared/physics.ts';
import { applyShot, newFrame } from '../shared/rules.ts';
import { buildTableGeometry } from '../shared/table.ts';
import { observeShot } from '../shared/telemetry.ts';
import { getVariant } from '../shared/variants.ts';
import { RefereeController } from '../src/game/refereeController.ts';
import { buildPostShotTask, buildReplaceTask } from '../src/game/refereeQueue.ts';
import { RefereePoseInertializer, solveRefereeFullBodyIK } from '../src/render/refereeKinematics.ts';
import { RefereeView } from '../src/render/refereeMesh.ts';
import { BallsView } from '../src/render/ballsMesh.ts';
import type { BallVisualOverride } from '../src/render/ballsMesh.ts';

const GLB_PATH = path.resolve(process.cwd(), 'public/models/referee-female.glb');

test('BallsView Dynamic Parenting visual overrides leave authoritative World hash untouched', () => {
  const vSpec = getVariant('snooker');
  const frame = newFrame(101, 0, [0, 0], 1, { variant: 'snooker' });
  frame.xz[0] = vSpec.table.lineX;
  frame.xz[1] = 0;
  frame.on[CUE] = true;

  const world = World.forVariant('snooker');
  world.setLayout(frame.xz, frame.on);
  const expectedHash = world.hash();
  const expectedPos = Float64Array.from(world.pos);

  const ballsView = new BallsView('physical', vSpec, 1);
  ballsView.sync(world, 1 / 60);

  const overrides = new Map<number, BallVisualOverride>([
    [BLACK, { mode: 'held', hand: 'right', pos: [0.5, 0.35, -0.4], suppressShadow: true }],
    [YELLOW, { mode: 'hidden', suppressShadow: true }],
  ]);
  ballsView.setVisualOverrides(overrides);
  ballsView.sync(world, 1 / 60);

  assert.equal(world.hash(), expectedHash);
  assert.deepEqual(Array.from(world.pos), Array.from(expectedPos));

  ballsView.clearVisualOverrides();
  ballsView.sync(world, 1 / 60);
  assert.equal(world.hash(), expectedHash);
});

test('End-to-end RefereeController + Full-Body IK + RefereeView + BallsView executes real-shot EV_POT respot & replace cleanly', async () => {
  const vSpec = getVariant('snooker');
  const spec = vSpec.table;
  const pockets = buildTableGeometry(spec).pockets;
  const targetPocket = pockets.find((p) => p.px > 0 && p.pz < 0)!;

  const frame = newFrame(202, 0, [0, 0], 1, { variant: 'snooker' });
  frame.inHand = false;
  frame.onColour = true;
  frame.nextColour = BLACK;
  const ballX = targetPocket.cx - 0.16;
  const ballZ = targetPocket.cz + 0.16;
  const dirX = targetPocket.cx - ballX;
  const dirZ = targetPocket.cz - ballZ;
  const dirLen = Math.hypot(dirX, dirZ);
  const nx = dirX / dirLen;
  const nz = dirZ / dirLen;
  frame.xz[BLACK * 2] = ballX;
  frame.xz[BLACK * 2 + 1] = ballZ;
  const cueX = ballX - nx * 0.24;
  const cueZ = ballZ - nz * 0.24;
  frame.xz[CUE * 2] = cueX;
  frame.xz[CUE * 2 + 1] = cueZ;
  frame.on[CUE] = true;

  const prev = { ...frame, xz: frame.xz.slice(), on: frame.on.slice() };
  const el = 0.04;
  const cmd: ShotCmd = {
    shot: { dx: nx, dz: nz, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 2.2 },
    nominated: BLACK,
    cue: null,
  };

  const simWorld = World.forVariant('snooker');
  const started = startShot(simWorld, frame, cmd);
  assert.ok(started, 'startShot must accept clean Black pot setup');
  simWorld.simulate(6);
  const potPocketByBall = new Map<number, number>();
  for (const ev of simWorld.events) {
    if (ev.kind === EV_POT) potPocketByBall.set(ev.a, ev.b);
  }
  assert.equal(potPocketByBall.has(BLACK), true, 'real World.events must emit EV_POT with ball index in ev.a');

  const seen = observeShot(simWorld, frame, BLACK, cmd.shot);
  const shotRes = applyShot(frame, seen.nominated, seen.outcome);
  const respotTask = buildPostShotTask({
    spec,
    variant: 'snooker',
    settledPos: new Float64Array(simWorld.pos),
    settledState: new Uint8Array(simWorld.state),
    nextState: shotRes.state,
    calls: shotRes.calls,
    potPocketByBall,
  });
  assert.ok(respotTask && respotTask.kind === 'respot');
  assert.equal(
    respotTask.moves.every((m) => m.ball === BLACK),
    true,
    'only potted BLACK enters respot moves',
  );
  assert.equal(potPocketByBall.has(RED_FIRST), false);
  assert.equal(potPocketByBall.has(BLUE), false);
  assert.equal(potPocketByBall.has(BROWN), false);
  assert.equal(potPocketByBall.has(PINK), false);

  prev.xz[YELLOW * 2] += 0.22;
  const replaceTask = buildReplaceTask({
    spec,
    prevState: prev,
    nextState: shotRes.state,
    calls: [{ k: 'replaced' }],
  });
  assert.ok(replaceTask);

  const ctrl = new RefereeController(spec);
  const inert = new RefereePoseInertializer();
  const view = new RefereeView('physical', 1, 'high');
  const raw = fs.readFileSync(GLB_PATH);
  await view.loadFromBuffer(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  view.setVisible(true);

  const world = World.forVariant('snooker');
  world.setLayout(shotRes.state.xz, shotRes.state.on);
  const ballsView = new BallsView('physical', vSpec, 1);

  ctrl.enqueue(respotTask);
  for (let i = 0; i < 650 && ctrl.isBusy(); i++) {
    const m = ctrl.step({
      dt: 1 / 60,
      spec,
      sight: { cueX: -1.35, cueZ: 0, dirX: 1, dirZ: 0, active: false },
      ballFocus: [0, spec.ballR, 0],
      shooterEye: [-1.8, 0.35, 0],
      playerPositions: [],
      ballsMoving: false,
    });
    const pose = inert.step(solveRefereeFullBodyIK(m, spec), 1 / 60, spec);
    view.applyPose(pose, { fade: 0, dt: 1 / 60 });
    const ov = ctrl.getVisualOverrides({
      left: [pose.leftHandSocketPos.x, pose.leftHandSocketPos.y, pose.leftHandSocketPos.z],
      right: [pose.rightHandSocketPos.x, pose.rightHandSocketPos.y, pose.rightHandSocketPos.z],
    });
    assert.equal(ov.has(RED_FIRST), false, 'untouched red ball must never receive visual override');
    ballsView.setVisualOverrides(ov);
    ballsView.sync(world, 1 / 60);
  }

  ctrl.enqueue(replaceTask);
  let sawHeld = false;
  for (let i = 0; i < 650 && ctrl.isBusy(); i++) {
    const m = ctrl.step({
      dt: 1 / 60,
      spec,
      sight: { cueX: -1.35, cueZ: 0, dirX: 1, dirZ: 0, active: false },
      ballFocus: [0, spec.ballR, 0],
      shooterEye: [-1.8, 0.35, 0],
      playerPositions: [],
      ballsMoving: false,
    });
    const pose = inert.step(solveRefereeFullBodyIK(m, spec), 1 / 60, spec);
    view.applyPose(pose, { fade: 0, dt: 1 / 60 });
    const ov = ctrl.getVisualOverrides({
      left: [pose.leftHandSocketPos.x, pose.leftHandSocketPos.y, pose.leftHandSocketPos.z],
      right: [pose.rightHandSocketPos.x, pose.rightHandSocketPos.y, pose.rightHandSocketPos.z],
    });
    for (const v of ov.values()) {
      if (v.mode === 'held') sawHeld = true;
    }
    ballsView.setVisualOverrides(ov);
    ballsView.sync(world, 1 / 60);
  }

  assert.equal(sawHeld, true, 'expected Dynamic Parenting held state during replace');
  assert.equal(ctrl.isBusy(), false);
  assert.equal(ctrl.getVisualOverrides().size, 0);
  view.dispose();
});
