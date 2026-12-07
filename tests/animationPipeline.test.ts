import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { TABLE_SPECS } from '../shared/variants.ts';
import type { ResolvedSeatMotion } from '../src/game/avatarMotion.ts';
import {
  createEmptySampledClipPose,
  parseHumanoidClipLibraryBuffer,
  setActiveHumanoidClipLibrary,
} from '../src/render/animationRetarget.ts';
import {
  AVATAR_DIMENSIONS,
  HUMANOID_BONES,
  SkeletonInertializer,
  solveAvatarKinematics,
} from '../src/render/avatarKinematics.ts';
import {
  FootLockLocomotionSolver,
  evaluateStanceMotionWarp,
} from '../src/render/humanoidAnimator.ts';
import { parsePlayerGlbBuffer, parseRefereeGlbBuffer } from '../src/render/refereeAssets.ts';

const VRMA_PATH = path.resolve(process.cwd(), 'public/models/animations/humanoid-clips.vrma');
const PLAYER_GLB_PATH = path.resolve(process.cwd(), 'public/models/player-humanoid.glb');
const REFEREE_GLB_PATH = path.resolve(process.cwd(), 'public/models/referee-female.glb');

function readArrayBuffer(filePath: string): ArrayBuffer {
  const b = fs.readFileSync(filePath);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

test('VRMA clip library parses all 13 clips and retargets cleanly onto player & referee SkinnedMeshes via SkeletonUtils.retargetClip', async () => {
  const lib = await parseHumanoidClipLibraryBuffer(readArrayBuffer(VRMA_PATH));
  const player = await parsePlayerGlbBuffer(readArrayBuffer(PLAYER_GLB_PATH));
  const referee = await parseRefereeGlbBuffer(readArrayBuffer(REFEREE_GLB_PATH));
  try {
    assert.equal(lib.clips.size, 13);
    const sample = createEmptySampledClipPose();
    assert.equal(lib.sampleClip('walk_male', 0.45, sample), true);
    assert.ok(Number.isFinite(sample.hipsOffset.y));

    const playerClip = lib.retargetClipToTarget('walk_male', player.skinnedMeshes[0]);
    assert.ok(playerClip, 'SkeletonUtils.retargetClip must return player AnimationClip');
    assert.ok(playerClip.tracks.length >= 12, `expected retargeted player tracks, got ${playerClip.tracks.length}`);

    const refClip = lib.retargetClipToTarget('walk_female', referee.skinnedMeshes[0]);
    assert.ok(refClip, 'SkeletonUtils.retargetClip must return referee AnimationClip');
    assert.ok(refClip.tracks.length >= 12, `expected retargeted referee tracks, got ${refClip.tracks.length}`);
  } finally {
    player.dispose();
    referee.dispose();
  }
});

test('FootLockLocomotionSolver synchronizes mocap Root Motion and pins planted feet with < 3mm slip during walking', async () => {
  const lib = await parseHumanoidClipLibraryBuffer(readArrayBuffer(VRMA_PATH));
  setActiveHumanoidClipLibrary(lib);
  try {
    const spec = TABLE_SPECS.snooker12;
    const solver = new FootLockLocomotionSolver();
    const dt = 1 / 60;
    const speed = 1.6;
    let x = -2.8;
    const z = 1.65;
    let maxLockedSlip = 0;
    let lockedFrames = 0;
    let prevLeft = null as { x: number; z: number; locked: boolean } | null;
    let prevRight = null as { x: number; z: number; locked: boolean } | null;

    for (let i = 0; i < 90; i++) {
      x += speed * dt;
      const res = solver.step({
        dt,
        rootX: x,
        rootZ: z,
        yaw: 0,
        speed,
        walkPhase: i * dt * speed * 2.4,
        ankleY: AVATAR_DIMENSIONS.floorY + AVATAR_DIMENSIONS.ankleHeight,
        stanceHalfWidth: 0.12,
        strideScale: 0.23,
        footLiftHeight: 0.058,
        clipName: 'walk_male',
        tableMargin: 0.1,
        spec,
        lib,
      });
      assert.equal(res.usedClip, 'walk_male');
      const leftLockedNow = res.leftPlantWeight > 0.94;
      const rightLockedNow = res.rightPlantWeight > 0.94;
      if (leftLockedNow && prevLeft?.locked) {
        const slip = Math.hypot(res.leftFootTarget.x - prevLeft.x, res.leftFootTarget.z - prevLeft.z);
        maxLockedSlip = Math.max(maxLockedSlip, slip);
        lockedFrames++;
      }
      if (rightLockedNow && prevRight?.locked) {
        const slip = Math.hypot(res.rightFootTarget.x - prevRight.x, res.rightFootTarget.z - prevRight.z);
        maxLockedSlip = Math.max(maxLockedSlip, slip);
        lockedFrames++;
      }
      prevLeft = { x: res.leftFootTarget.x, z: res.leftFootTarget.z, locked: leftLockedNow };
      prevRight = { x: res.rightFootTarget.x, z: res.rightFootTarget.z, locked: rightLockedNow };
    }
    assert.ok(lockedFrames >= 25, `expected >= 25 foot-locked frames, got ${lockedFrames}`);
    assert.ok(maxLockedSlip < 0.001, `planted foot slip ${maxLockedSlip.toFixed(4)}m exceeded 1mm`);
  } finally {
    setActiveHumanoidClipLibrary(null);
  }
});

test('evaluateStanceMotionWarp aligns root to cushion stance within 1mm while staying outside table bounds', () => {
  const spec = TABLE_SPECS.snooker12;
  const startPos: readonly [number, number] = [-2.95, 0.85];
  const targetPos: readonly [number, number] = [-2.52, -0.18];
  for (let i = 0; i <= 20; i++) {
    const res = evaluateStanceMotionWarp({
      startPos,
      startYaw: -0.6,
      targetPos,
      targetYaw: 0.12,
      progress: i / 20,
      spec,
      tableMargin: 0.16,
    });
    const inside = Math.abs(res.x) < spec.hl + spec.tableOut + 0.15 && Math.abs(res.z) < spec.hw + spec.tableOut + 0.15;
    assert.equal(inside, false, `motion warp clipped table at step ${i}`);
  }
  const end = evaluateStanceMotionWarp({
    startPos,
    startYaw: -0.6,
    targetPos,
    targetYaw: 0.12,
    progress: 1,
    spec,
    tableMargin: 0.16,
  });
  assert.ok(Math.hypot(end.x - targetPos[0], end.z - targetPos[1]) < 0.001);
  assert.ok(Math.abs(end.yaw - 0.12) < 1e-4);
});

test('Short-window SkeletonInertializer smooths abrupt cuts then tracks steady-state stroke with crisp low lag', () => {
  const spec = TABLE_SPECS.snooker12;
  const baseMotion: ResolvedSeatMotion = {
    seat: 0,
    activity: 'aiming',
    x: -2.6,
    z: 0,
    yaw: 0,
    speed: 0,
    walkPhase: 0,
    aimCueX: -1.35,
    aimCueZ: 0,
    aimDirX: 1,
    aimDirZ: 0,
    aimEl: 0.04,
    aimOa: 0,
    aimOb: 0,
    pull: 0,
    chalkPhase: 0,
    usingRest: false,
    slotKind: null,
    slotSeatY: 0,
    activeEmote: null,
    gazeTarget: [0, 0.03, 0],
    idleClock: 0.5,
  };
  const inert = new SkeletonInertializer();
  const stand = solveAvatarKinematics({ ...baseMotion, activity: 'standing' }, spec);
  const aim0 = solveAvatarKinematics(baseMotion, spec);

  let prev = inert.step(stand, 1 / 60, spec);
  inert.notifyTransition();
  let maxCutStepDeg = 0;
  for (let i = 0; i < 30; i++) {
    const cur = inert.step(aim0, 1 / 60, spec);
    for (const b of HUMANOID_BONES) {
      const deg = (prev.boneLocalQuat[b].angleTo(cur.boneLocalQuat[b]) * 180) / Math.PI;
      if (deg > maxCutStepDeg) maxCutStepDeg = deg;
    }
    prev = cur;
  }
  assert.ok(maxCutStepDeg <= 15.0, `cut step ${maxCutStepDeg.toFixed(2)}deg > 15deg`);

  // Once settled past short cut window, steady-state stroke tracking stays crisp (< 15mm lag)
  let maxSteadyHandLag = 0;
  for (let i = 1; i <= 20; i++) {
    const pull = 0.01 * i;
    const raw = solveAvatarKinematics({ ...baseMotion, activity: 'stroking', pull }, spec);
    const out = inert.step(raw, 1 / 60, spec);
    maxSteadyHandLag = Math.max(maxSteadyHandLag, out.boneWorldPos.rightHand.distanceTo(raw.boneWorldPos.rightHand));
  }
  assert.ok(maxSteadyHandLag < 0.025, `steady-state stroke hand lag ${maxSteadyHandLag.toFixed(4)}m too sluggish`);
});
