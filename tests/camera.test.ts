import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { World } from '../shared/physics.ts';
import { TABLE_SPECS } from '../shared/variants.ts';
import {
  CameraRig,
  computeStandingBehindPose,
  deriveAimYawFromWalk,
  normalizeWatchStance,
  resolveAimEntryStance,
  resolveWatchReturnStance,
  resolveWatchStrokeStanceMode,
  resolveWatchStrokeStartMode,
  shouldStartStrokeFollow,
} from '../src/game/camera.ts';
import type { CameraMode } from '../src/game/camera.ts';
import {
  canEnterAimDown,
  canStandUpFromAim,
  resolveInputContext,
} from '../src/game/inputContexts.ts';
import type { AimState, WaitStance } from '../src/game/types.ts';
import type { Stage } from '../src/render/stage.ts';

function makeMockStage(): Stage {
  const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.02, 40);
  return {
    camera,
    setCanopyVisible: () => {},
  } as unknown as Stage;
}

function makeAim(): AimState {
  return {
    yaw: 0,
    el: 0.04,
    minEl: 0.02,
    oa: 0,
    ob: 0,
    power: 1.9,
    nominated: -1,
  };
}

test('normalizeWatchStance maps table stances into valid non-hitting watch stances', () => {
  assert.equal(normalizeWatchStance('walk'), 'walk');
  assert.equal(normalizeWatchStance('overhead'), 'overhead');
  assert.equal(normalizeWatchStance('broadcast'), 'broadcast');
  assert.equal(normalizeWatchStance('down'), 'broadcast');
});

test('resolveWatchReturnStance defaults players to walk, spectators to broadcast, and preserves posture across turns', () => {
  assert.equal(resolveWatchReturnStance('walk', false, 'player'), 'walk');
  assert.equal(resolveWatchReturnStance('overhead', false, 'player'), 'overhead');
  assert.equal(resolveWatchReturnStance('broadcast', false, 'player'), 'broadcast');

  assert.equal(resolveWatchReturnStance('walk', true, 'player'), 'walk');
  assert.equal(resolveWatchReturnStance('overhead', true, 'player'), 'walk');
  assert.equal(resolveWatchReturnStance('broadcast', true, 'player'), 'walk');

  assert.equal(resolveWatchReturnStance('walk', true, 'spectator'), 'broadcast');
  assert.equal(resolveWatchReturnStance('walk', false, 'spectator'), 'walk');
});

test('resolveAimEntryStance keeps player in walk or overhead without forcing down', () => {
  assert.equal(resolveAimEntryStance('walk'), 'walk');
  assert.equal(resolveAimEntryStance('down'), 'walk');
  assert.equal(resolveAimEntryStance('broadcast'), 'walk');
  assert.equal(resolveAimEntryStance('overhead'), 'overhead');
});

test('resolveWatchStrokeStartMode keeps the active watch stance when another player starts a stroke', () => {
  assert.equal(resolveWatchStrokeStartMode('walk'), 'walk');
  assert.equal(resolveWatchStrokeStartMode('overhead'), 'overhead');
  assert.equal(resolveWatchStrokeStartMode('broadcast'), 'broadcast');
});

test('shouldStartStrokeFollow only enters follow for broadcast watchers or explicit down replays', () => {
  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'walk', isWatchingOther: true, watchStance: 'walk' }),
    false,
  );
  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'overhead', isWatchingOther: true, watchStance: 'overhead' }),
    false,
  );
  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'walk', isWatchingOther: true, watchStance: 'broadcast' }),
    false,
  );
  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'broadcast', isWatchingOther: true, watchStance: 'broadcast' }),
    true,
  );

  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'down', isWatchingOther: false, watchStance: 'walk', isReplay: false }),
    false,
  );
  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'down', isWatchingOther: false, watchStance: 'walk', isReplay: true }),
    true,
  );
  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'overhead', isWatchingOther: false, watchStance: 'walk', isReplay: true }),
    false,
  );
});

test('resolveWatchStrokeStanceMode supports mid-stroke switching before and after cue-ball impact', () => {
  assert.equal(
    resolveWatchStrokeStanceMode({
      nextStance: 'walk',
      strokeFollowStarted: false,
      hasStrokePreState: true,
    }),
    'walk',
  );
  assert.equal(
    resolveWatchStrokeStanceMode({
      nextStance: 'walk',
      strokeFollowStarted: true,
      hasStrokePreState: true,
    }),
    'walk',
  );
  assert.equal(
    resolveWatchStrokeStanceMode({
      nextStance: 'overhead',
      strokeFollowStarted: true,
      hasStrokePreState: true,
    }),
    'overhead',
  );
  assert.equal(
    resolveWatchStrokeStanceMode({
      nextStance: 'broadcast',
      strokeFollowStarted: false,
      hasStrokePreState: true,
    }),
    'broadcast',
  );
  assert.equal(
    resolveWatchStrokeStanceMode({
      nextStance: 'broadcast',
      strokeFollowStarted: true,
      hasStrokePreState: true,
    }),
    'follow',
  );
  assert.equal(
    resolveWatchStrokeStanceMode({
      nextStance: 'broadcast',
      strokeFollowStarted: true,
      hasStrokePreState: false,
    }),
    'broadcast',
  );
});

test('multi-shot waiting-player walk flow stays in walk across consecutive opponent shots and mid-stroke toggling', () => {
  let watchStance: WaitStance = 'broadcast';
  let cameraMode: CameraMode = 'broadcast';

  // Player enters walk while waiting for opponent
  watchStance = normalizeWatchStance('walk');
  cameraMode = watchStance;
  assert.equal(cameraMode, 'walk');

  // Opponent shot 1 starts and impacts cue ball -> remains walk
  cameraMode = resolveWatchStrokeStartMode(watchStance);
  assert.equal(cameraMode, 'walk');
  if (shouldStartStrokeFollow({ currentMode: cameraMode, isWatchingOther: true, watchStance })) {
    cameraMode = 'follow';
  }
  assert.equal(cameraMode, 'walk');

  // Opponent shot 1 finishes, still not our turn (resetCamera = false) -> stays walk
  watchStance = resolveWatchReturnStance(watchStance, false);
  cameraMode = watchStance;
  assert.equal(watchStance, 'walk');
  assert.equal(cameraMode, 'walk');

  // Opponent shot 2 starts -> remains walk, then user switches to broadcast after impact, then back to walk
  cameraMode = resolveWatchStrokeStartMode(watchStance);
  assert.equal(cameraMode, 'walk');
  watchStance = normalizeWatchStance('broadcast');
  cameraMode = resolveWatchStrokeStanceMode({
    nextStance: watchStance,
    strokeFollowStarted: true,
    hasStrokePreState: true,
  });
  assert.equal(cameraMode, 'follow');
  watchStance = normalizeWatchStance('walk');
  cameraMode = resolveWatchStrokeStanceMode({
    nextStance: watchStance,
    strokeFollowStarted: true,
    hasStrokePreState: true,
  });
  assert.equal(cameraMode, 'walk');

  // Opponent shot 2 finishes -> still walk
  watchStance = resolveWatchReturnStance(watchStance, false);
  cameraMode = watchStance;
  assert.equal(cameraMode, 'walk');
});

test('deriveAimYawFromWalk aligns behind ball when facing cue ball and projects gaze onto target ball when off-axis', () => {
  const spec = TABLE_SPECS.snooker12;
  const cueX = -1.0;
  const cueZ = 0.0;

  const yawBehind = deriveAimYawFromWalk({
    walkPos: [-2.4, 0.84, 0.0],
    walkYaw: 0.08,
    walkPitch: -0.32,
    cueX,
    cueZ,
    spec,
  });
  assert.ok(Math.abs(yawBehind - 0) < 1e-4, `expected 0 rad when behind ball, got ${yawBehind}`);

  const ballsXz = new Array<number>(44).fill(0);
  const ballsOn = new Array<boolean>(22).fill(false);
  ballsXz[0] = cueX;
  ballsXz[1] = cueZ;
  ballsOn[0] = true;
  ballsXz[2] = 0.8;
  ballsXz[3] = 0.4;
  ballsOn[1] = true;

  const standX = 0.2;
  const standY = 0.84;
  const standZ = -1.25;
  const dx = 0.76 - standX;
  const dy = spec.ballR - standY;
  const dz = 0.36 - standZ;
  const walkYaw = Math.atan2(dz, dx);
  const walkPitch = Math.atan2(dy, Math.hypot(dx, dz));

  const yawSide = deriveAimYawFromWalk({
    walkPos: [standX, standY, standZ],
    walkYaw,
    walkPitch,
    cueX,
    cueZ,
    spec,
    ballsXz,
    ballsOn,
    legalTargets: [1],
  });
  const expectedToRed = Math.atan2(0.4 - cueZ, 0.8 - cueX);
  assert.ok(Math.abs(yawSide - expectedToRed) < 1e-3, `expected ${expectedToRed}, got ${yawSide}`);

  const yawUpward = deriveAimYawFromWalk({
    walkPos: [0.0, 0.84, -1.25],
    walkYaw: Math.PI / 2,
    walkPitch: 0.2,
    cueX,
    cueZ,
    spec,
  });
  const expectedToCue = Math.atan2(cueZ - -1.25, cueX - 0.0);
  assert.ok(Math.abs(yawUpward - expectedToCue) < 1e-3, `expected fallback ${expectedToCue}, got ${yawUpward}`);
});

test('CameraRig ADS entry/exit preserves spatial continuity, ramps downBlend smoothly, and clears table rail', () => {
  const stage = makeMockStage();
  const rig = new CameraRig(stage);
  const spec = TABLE_SPECS.snooker12;
  const world = new World(spec);
  rig.setTableSpec(spec);

  const aim = makeAim();
  rig.seedWalkIfNeeded(-1.0, 0.0, 0, true);
  const initialPos = rig.walkPos.clone();

  rig.seedWalkIfNeeded(0.5, 0.5, 1.2, false);
  assert.equal(rig.walkPos.x, initialPos.x);
  assert.equal(rig.walkPos.z, initialPos.z);

  rig.mode = 'walk';
  rig.snap(rig.walkPos.clone(), new THREE.Vector3(-1.0, spec.ballR, 0));
  rig.walkPos.set(0.0, 0.84, -1.35);
  rig.walkYaw = Math.PI / 2;
  rig.walkPitch = -0.32;
  const savedWalkX = rig.walkPos.x;
  const savedWalkZ = rig.walkPos.z;
  const savedWalkYaw = rig.walkYaw;

  aim.yaw = 0.2;
  rig.enterDownFromWalk(aim.yaw);
  assert.equal(rig.mode, 'down');
  assert.equal(rig.isTransitioning(), true);
  assert.equal(rig.getDownBlend(), 0);

  for (let i = 0; i < 6; i++) {
    rig.update(0.035, -1.0, 0.0, aim, world, 'd');
  }
  const midBlend = rig.getDownBlend();
  assert.ok(midBlend > 0.1 && midBlend < 0.9, `expected mid downBlend in (0.1, 0.9), got ${midBlend}`);
  assert.ok(stage.camera.position.y >= 0.35, `expected rail-clearing arc height >= 0.35, got ${stage.camera.position.y}`);

  for (let i = 0; i < 12; i++) {
    rig.update(0.04, -1.0, 0.0, aim, world, 'd');
  }
  assert.equal(rig.isTransitioning(), false);
  assert.equal(rig.getDownBlend(), 1);

  rig.exitDownToWalk(-1.0, 0.0, aim.yaw + 0.05);
  assert.equal(rig.mode, 'walk');
  assert.ok(Math.abs(rig.walkPos.x - savedWalkX) < 1e-6);
  assert.ok(Math.abs(rig.walkPos.z - savedWalkZ) < 1e-6);
  assert.ok(Math.abs(rig.walkYaw - savedWalkYaw) < 1e-6);

  for (let i = 0; i < 12; i++) {
    rig.update(0.04, -1.0, 0.0, aim, world, 'd');
  }
  assert.equal(rig.getDownBlend(), 0);

  aim.yaw = 0.2;
  rig.enterDownFromWalk(aim.yaw);
  for (let i = 0; i < 14; i++) {
    rig.update(0.04, -1.0, 0.0, aim, world, 'd');
  }
  const rotatedYaw = Math.PI * 0.75;
  rig.exitDownToWalk(-1.0, 0.0, rotatedYaw);
  const expectedPose = computeStandingBehindPose(-1.0, 0.0, rotatedYaw, spec);
  assert.ok(Math.abs(rig.walkPos.x - expectedPose.x) < 1e-6);
  assert.ok(Math.abs(rig.walkPos.z - expectedPose.z) < 1e-6);
});

test('resolveInputContext and ADS entry/exit guards partition walk, aimDown, overhead, place, and watch', () => {
  assert.equal(resolveInputContext({ screen: 'menu', phaseKind: 'aim', cameraMode: 'walk' }), 'menu');
  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'frameOver', cameraMode: 'walk' }), 'menu');
  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'decide', cameraMode: 'overhead' }), 'menu');
  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'place', cameraMode: 'place' }), 'place');
  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'place', cameraMode: 'overhead' }), 'overhead');

  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'aim', cameraMode: 'walk' }), 'walk');
  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'wait', cameraMode: 'walk' }), 'walk');
  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'stroke', cameraMode: 'walk' }), 'walk');

  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'aim', cameraMode: 'down' }), 'aimDown');
  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'aim', cameraMode: 'overhead' }), 'overhead');
  assert.equal(resolveInputContext({ screen: 'table', phaseKind: 'wait', cameraMode: 'broadcast' }), 'watch');

  assert.equal(canEnterAimDown('aim', 'walk'), true);
  assert.equal(canEnterAimDown('aim', 'down'), false);
  assert.equal(canEnterAimDown('wait', 'walk'), false);

  assert.equal(canStandUpFromAim('aim', 'down'), true);
  assert.equal(canStandUpFromAim('aim', 'walk'), false);
  assert.equal(canStandUpFromAim('stroke', 'down'), false);
});

test('CameraRig.update draws down camera back strictly along aim sightline with drawTension and relaxes cleanly', () => {
  const stage = makeMockStage();
  const rig = new CameraRig(stage);
  const spec = TABLE_SPECS.snooker12;
  const world = new World(spec);
  rig.setTableSpec(spec);

  const aim = makeAim();
  aim.yaw = 0;
  rig.mode = 'down';
  rig.snap(new THREE.Vector3(-1.8, 0.25, 0), new THREE.Vector3(0.45, spec.ballR, 0));

  for (let i = 0; i < 40; i++) {
    rig.update(0.04, -1.0, 0.0, aim, world, 'd', 0);
  }
  const restPos = stage.camera.position.clone();

  for (let i = 0; i < 40; i++) {
    rig.update(0.04, -1.0, 0.0, aim, world, 'd', 1);
  }
  const drawnPos = stage.camera.position.clone();

  const backShift = restPos.x - drawnPos.x;
  assert.ok(backShift > 0.04 && backShift < 0.06, `expected ~0.048m backward draw, got ${backShift}`);
  assert.ok(Math.abs(drawnPos.z - restPos.z) < 1e-6, 'draw-back must have zero lateral drift');

  for (let i = 0; i < 40; i++) {
    rig.update(0.04, -1.0, 0.0, aim, world, 'd', 0);
  }
  assert.ok(Math.abs(stage.camera.position.x - restPos.x) < 1e-3);
});
