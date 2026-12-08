import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { BLACK, CUE, PINK } from '../shared/constants.ts';
import { Match, startShot } from '../shared/match.ts';
import { EV_POT, World } from '../shared/physics.ts';
import { applyShot, defaultCuePlacement, newFrame, respot, respotPool } from '../shared/rules.ts';
import { buildTableGeometry } from '../shared/table.ts';
import { observeShot } from '../shared/telemetry.ts';
import { GAME_VARIANTS, getVariant } from '../shared/variants.ts';
import { RefereeController } from '../src/game/refereeController.ts';
import { buildPostShotTask, buildReplaceTask, buildRerackTask } from '../src/game/refereeQueue.ts';
import { planRefereePath } from '../src/game/refereeSmartObjects.ts';
import { TROPHY_TABLE_R, TROPHY_TABLE_X, TROPHY_TABLE_Z, isPointInSightlineCone } from '../shared/smartZones.ts';
import type { SightlineQuery } from '../shared/smartZones.ts';
import { HUMANOID_BONES } from '../src/render/avatarKinematics.ts';
import { RefereePoseInertializer, solveRefereeFullBodyIK } from '../src/render/refereeKinematics.ts';
import { RefereeView } from '../src/render/refereeMesh.ts';
import { BallsView } from '../src/render/ballsMesh.ts';

const GLB_PATH = path.resolve(process.cwd(), 'public/models/referee-female.glb');

function assertNoClip(
  x: number,
  z: number,
  hl: number,
  hw: number,
  tableOut: number,
  pad: number,
  label: string,
): void {
  const insideTable = Math.abs(x) < hl + tableOut + pad && Math.abs(z) < hw + tableOut + pad;
  assert.equal(insideTable, false, `${label} clipped table at (${x.toFixed(3)}, ${z.toFixed(3)})`);
  const dTrophy = Math.hypot(x - TROPHY_TABLE_X, z - TROPHY_TABLE_Z);
  assert.ok(dTrophy >= TROPHY_TABLE_R + 0.08, `${label} clipped trophy table (${dTrophy.toFixed(3)}m)`);
}

async function runAudit(): Promise<void> {
  const raw = fs.readFileSync(GLB_PATH);
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);

  const view = new RefereeView('physical', 1, 'high');
  await view.loadFromBuffer(ab);
  assert.equal(view.isAssetLoaded(), true, 'referee GLB failed to load');

  const sightClear: SightlineQuery = { cueX: -1.35, cueZ: 0, dirX: 1, dirZ: 0, active: false };
  const sightActive: SightlineQuery = { cueX: -1.35, cueZ: 0, dirX: 1, dirZ: 0, active: true };

  let totalSimulatedFrames = 0;

  for (const variant of GAME_VARIANTS) {
    const vSpec = getVariant(variant);
    const spec = vSpec.table;
    view.setBallRadius(spec.ballR);

    const frameState = newFrame(77, 0, [0, 0], 1, { variant });
    const worldA = World.forVariant(variant);
    worldA.setLayout(frameState.xz, frameState.on);
    const hashBefore = worldA.hash();

    const ctrl = new RefereeController(spec);
    const inert = new RefereePoseInertializer();
    const ballsView = new BallsView('physical', vSpec, 1);

    const rerackTask = buildRerackTask({ spec, variant, nextState: frameState });
    assert.ok(rerackTask, `${variant} rerack task missing`);
    ctrl.enqueue(rerackTask);

    let stepCount = 0;
    while ((ctrl.isBusy() || stepCount < 10) && stepCount < 1200) {
      const m = ctrl.step({
        dt: 1 / 60,
        spec,
        sight: sightClear,
        ballFocus: [0, spec.ballR, 0],
        shooterEye: [-1.8, 0.35, 0],
        playerPositions: [[-2.4, 0.8]],
        ballsMoving: false,
      });
      const rawPose = solveRefereeFullBodyIK(m, spec);
      const smooth = inert.step(rawPose, 1 / 60, spec);
      view.applyPose(smooth, { fade: 0, dt: 1 / 60 });
      const ov = ctrl.getVisualOverrides({
        left: [smooth.leftHandSocketPos.x, smooth.leftHandSocketPos.y, smooth.leftHandSocketPos.z],
        right: [smooth.rightHandSocketPos.x, smooth.rightHandSocketPos.y, smooth.rightHandSocketPos.z],
      });
      ballsView.setVisualOverrides(ov);
      ballsView.sync(worldA, 1 / 60);

      for (const b of HUMANOID_BONES) {
        const p = smooth.boneWorldPos[b];
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), `${variant} ${b} NaN`);
      }
      if (m.phase === 'carryToTarget') {
        const pitchDeg = (rawPose.spinePitchRad * 180) / Math.PI;
        assert.ok(pitchDeg < 12, `${variant} carryToTarget spine pitch ${pitchDeg.toFixed(1)}deg >= 12deg`);
      }
      assertNoClip(smooth.rootPos.x, smooth.rootPos.z, spec.hl, spec.hw, spec.tableOut, 0.12, `${variant} rerack`);

      stepCount++;
      totalSimulatedFrames++;
    }
    assert.equal(ctrl.isBusy(), false, `${variant} rerack did not finish in 10s`);
    assert.equal(ctrl.getVisualOverrides().size, 0, `${variant} leftover overrides`);
    assert.equal(worldA.hash(), hashBefore, `${variant} world hash mutated by referee presentation`);

    const cornerPath = planRefereePath(
      [-(spec.hl + spec.tableOut + 0.32), -(spec.hw + spec.tableOut + 0.32)],
      [spec.hl + spec.tableOut + 0.32, spec.hw + spec.tableOut + 0.32],
      spec,
      sightActive,
      [[-2.2, 0]],
    );
    assert.ok(cornerPath.length >= 2, `${variant} perimeter path missing waypoints`);
    for (const [px, pz] of cornerPath) {
      assertNoClip(px, pz, spec.hl, spec.hw, spec.tableOut, 0.18, `${variant} nav waypoint`);
    }
  }

  const snookerSpec = getVariant('snooker').table;
  const occState = newFrame(19, 0, [0, 0], 1, { variant: 'snooker' });
  const preReplace = { ...occState, xz: occState.xz.slice(), on: occState.on.slice() };
  occState.xz[PINK * 2] = occState.xz[BLACK * 2];
  occState.xz[PINK * 2 + 1] = occState.xz[BLACK * 2 + 1];
  occState.on[BLACK] = false;
  respot(occState, [BLACK]);
  assert.ok(occState.on[BLACK]);

  const pockets = buildTableGeometry(snookerSpec).pockets;
  const potSetup = newFrame(33, 0, [0, 0], 1, { variant: 'snooker' });
  potSetup.inHand = false;
  potSetup.onColour = true;
  potSetup.nextColour = BLACK;
  const corner = pockets.find((p) => p.px > 0 && p.pz < 0)!;
  const bX = corner.cx - 0.16;
  const bZ = corner.cz + 0.16;
  const dLen = Math.hypot(corner.cx - bX, corner.cz - bZ);
  const dirX = (corner.cx - bX) / dLen;
  const dirZ = (corner.cz - bZ) / dLen;
  potSetup.xz[BLACK * 2] = bX;
  potSetup.xz[BLACK * 2 + 1] = bZ;
  potSetup.xz[CUE * 2] = bX - dirX * 0.24;
  potSetup.xz[CUE * 2 + 1] = bZ - dirZ * 0.24;
  potSetup.on[CUE] = true;

  const potCmd = {
    shot: { dx: dirX, dz: dirZ, ec: Math.cos(0.04), es: Math.sin(0.04), oa: 0, ob: 0, speed: 2.2 },
    nominated: BLACK,
    cue: null,
  };
  const potWorld = World.forVariant('snooker');
  assert.ok(startShot(potWorld, potSetup, potCmd));
  potWorld.simulate(6);
  const potMap = new Map<number, number>();
  for (const ev of potWorld.events) {
    if (ev.kind === EV_POT) potMap.set(ev.a, ev.b);
  }
  assert.ok(potMap.has(BLACK), 'real World.events EV_POT missing BLACK');
  const seen = observeShot(potWorld, potSetup, BLACK, potCmd.shot);
  const potApplied = applyShot(potSetup, seen.nominated, seen.outcome);

  const respotTask = buildPostShotTask({
    spec: snookerSpec,
    variant: 'snooker',
    settledPos: potWorld.pos,
    settledState: potWorld.state,
    nextState: potApplied.state,
    calls: potApplied.calls,
    potPocketByBall: potMap,
  });
  assert.ok(respotTask && respotTask.kind === 'respot');
  assert.equal(respotTask.moves.length, 1);
  assert.equal(respotTask.moves[0].ball, BLACK);

  const ctrl = new RefereeController(snookerSpec);
  ctrl.enqueue(respotTask);
  for (let i = 0; i < 45; i++) {
    ctrl.step({
      dt: 1 / 60,
      spec: snookerSpec,
      sight: sightClear,
      ballFocus: [0, snookerSpec.ballR, 0],
      shooterEye: [-1.8, 0.35, 0],
      playerPositions: [],
      ballsMoving: false,
    });
  }
  ctrl.cancelNow();
  assert.equal(ctrl.getVisualOverrides().size, 0, 'cancelNow left overrides');
  assert.equal(ctrl.getQueueLength(), 0, 'cancelNow left queue items');

  const evictStart = ctrl.step({
    dt: 1 / 60,
    spec: snookerSpec,
    sight: { cueX: -1.4, cueZ: -0.2, dirX: 1, dirZ: 0, active: false },
    ballFocus: [0, snookerSpec.ballR, 0],
    shooterEye: [-1.4, 0.35, -0.2],
    playerPositions: [],
    ballsMoving: false,
  });
  const intrudeSight: SightlineQuery = {
    cueX: evictStart.x - 1.2,
    cueZ: evictStart.z,
    dirX: 1,
    dirZ: 0,
    active: true,
  };
  let evicted = evictStart;
  for (let i = 0; i < 240; i++) {
    evicted = ctrl.step({
      dt: 1 / 60,
      spec: snookerSpec,
      sight: intrudeSight,
      ballFocus: [0, snookerSpec.ballR, 0],
      shooterEye: [intrudeSight.cueX, 0.35, intrudeSight.cueZ],
      playerPositions: [],
      ballsMoving: false,
    });
  }
  assert.equal(isPointInSightlineCone(evicted.x, evicted.z, intrudeSight), false, 'referee remained in sightline cone');

  const m1 = new Match(3, 42, { variant: 'chase9' });
  const m2 = new Match(3, 42, { variant: 'chase9' });
  const cuePos = defaultCuePlacement(m1.state);
  const el = 0.04;
  const res1 = m1.shoot(m1.state.turn, {
    shot: { dx: 1, dz: 0, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 3.5 },
    nominated: -1,
    cue: cuePos,
  });
  const res2 = m2.shoot(m2.state.turn, {
    shot: { dx: 1, dz: 0, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 3.5 },
    nominated: -1,
    cue: cuePos,
  });
  assert.ok(res1 && res2);
  assert.equal(res1.hash, res2.hash);

  const poolSpec = getVariant('chase9').table;
  const poolCorner = buildTableGeometry(poolSpec).pockets.find((p) => p.px < 0 && p.pz < 0)!;
  const poolSetup = newFrame(11, 0, [0, 0], 1, { variant: 'chase9' });
  poolSetup.inHand = false;
  const pBx = poolCorner.cx + 0.16;
  const pBz = poolCorner.cz + 0.16;
  const pLen = Math.hypot(poolCorner.cx - pBx, poolCorner.cz - pBz);
  const pDx = (poolCorner.cx - pBx) / pLen;
  const pDz = (poolCorner.cz - pBz) / pLen;
  poolSetup.xz[9 * 2] = pBx;
  poolSetup.xz[9 * 2 + 1] = pBz;
  poolSetup.xz[CUE * 2] = pBx - pDx * 0.24;
  poolSetup.xz[CUE * 2 + 1] = pBz - pDz * 0.24;
  poolSetup.on[CUE] = true;
  const poolWorld = World.forVariant('chase9');
  const poolCmd = {
    shot: { dx: pDx, dz: pDz, ec: Math.cos(0.04), es: Math.sin(0.04), oa: 0, ob: 0, speed: 2.2 },
    nominated: -1,
    cue: null,
  };
  assert.ok(startShot(poolWorld, poolSetup, poolCmd));
  poolWorld.simulate(6);
  const poolMap = new Map<number, number>();
  for (const ev of poolWorld.events) {
    if (ev.kind === EV_POT) poolMap.set(ev.a, ev.b);
  }
  poolSetup.on[9] = false;
  respotPool(poolSetup, [9]);
  assert.ok(poolSetup.on[9]);
  const poolTask = buildPostShotTask({
    spec: poolSpec,
    variant: 'chase9',
    settledPos: poolWorld.pos,
    settledState: poolWorld.state,
    nextState: poolSetup,
    calls: [],
    potPocketByBall: poolMap,
  });
  assert.ok(poolTask && poolTask.kind === 'respotPool');

  const repTask = buildReplaceTask({
    spec: snookerSpec,
    prevState: preReplace,
    nextState: occState,
    calls: [{ k: 'replaced' }],
  });
  assert.ok(repTask && repTask.kind === 'replace');

  view.dispose();
  console.log(
    `Referee audit PASSED: ${GAME_VARIANTS.length} variants, ${totalSimulatedFrames} simulated frames, ` +
      `zero clip/NaN, sightline eviction, cancel window, and deterministic Match hash=${res1.hash}.`,
  );
}

runAudit().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
