import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import type { EmoteId } from '../shared/avatar.ts';
import { TABLE_SPECS } from '../shared/variants.ts';
import type { ResolvedSeatMotion } from '../src/game/avatarMotion.ts';
import { computeBridgePlacement } from '../shared/bridge.ts';
import { ARMCHAIR_SEAT_H, buildRoomSmartSlots } from '../shared/smartZones.ts';
import {
  AVATAR_DIMENSIONS,
  DEFAULT_HALF_LIFE,
  HUMANOID_BONES,
  HUMANOID_LOCAL_OFFSETS,
  HUMANOID_PARENTS,
  SkeletonInertializer,
  UPPER_BODY_MASK,
  solveAvatarKinematics,
  solveTwoBoneIK,
} from '../src/render/avatarKinematics.ts';
import type { SolvedAvatarPose } from '../src/render/avatarKinematics.ts';

function makeMotion(overrides: Partial<ResolvedSeatMotion> = {}): ResolvedSeatMotion {
  return {
    seat: 0,
    activity: 'standing',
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
    idleClock: 0.25,
    ...overrides,
  };
}

function assertPoseFiniteAndValid(pose: SolvedAvatarPose, label: string): void {
  assert.equal(HUMANOID_BONES.length, 21);
  for (const name of HUMANOID_BONES) {
    const pos = pose.boneWorldPos[name];
    const wq = pose.boneWorldQuat[name];
    const lq = pose.boneLocalQuat[name];
    assert.ok(pos !== undefined && wq !== undefined && lq !== undefined, `${label}: ${name} present`);
    assert.ok(
      Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z),
      `${label}: ${name} finite pos`,
    );
    assert.ok(Math.abs(wq.length() - 1) < 1e-4, `${label}: ${name} unit worldQuat`);
    assert.ok(Math.abs(lq.length() - 1) < 1e-4, `${label}: ${name} unit localQuat`);

    const parent = HUMANOID_PARENTS[name];
    if (parent) {
      const off = HUMANOID_LOCAL_OFFSETS[name];
      const expectedLen = Math.hypot(off[0], off[1], off[2]);
      const actualLen = pos.distanceTo(pose.boneWorldPos[parent]);
      assert.ok(
        Math.abs(actualLen - expectedLen) < 1e-4,
        `${label}: ${name} length conserved (${actualLen} vs ${expectedLen})`,
      );
    }
  }
  const weightSum =
    pose.propWeights.aimSlide + pose.propWeights.chalkUpright + pose.propWeights.idleRest + pose.propWeights.chairSide;
  assert.ok(Math.abs(weightSum - 1) < 1e-6, `${label}: propWeights sum to 1`);
}

test('solveTwoBoneIK conserves segment lengths, respects pole hint, and avoids NaNs on degenerate targets', () => {
  const root = new THREE.Vector3(0, 1, 0);
  const lenA = 0.295;
  const lenB = 0.265;
  const pole = new THREE.Vector3(0, 0, -1);

  const targets = [
    new THREE.Vector3(0.3, 0.8, 0.1),
    new THREE.Vector3(0, 1 - 0.55, 0),
    new THREE.Vector3(2.0, 1.0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 1, -0.35),
  ];

  for (const target of targets) {
    const res = solveTwoBoneIK(root, target, lenA, lenB, pole);
    assert.ok(Number.isFinite(res.mid.x) && Number.isFinite(res.mid.y) && Number.isFinite(res.mid.z));
    assert.ok(Number.isFinite(res.end.x) && Number.isFinite(res.end.y) && Number.isFinite(res.end.z));
    assert.ok(Math.abs(res.mid.distanceTo(root) - lenA) < 1e-4, 'lenA conserved');
    assert.ok(Math.abs(res.end.distanceTo(res.mid) - lenB) < 1e-4, 'lenB conserved');
  }

  const reachable = solveTwoBoneIK(root, new THREE.Vector3(0, 0.6, 0), lenA, lenB, new THREE.Vector3(0, 0, 1));
  assert.equal(reachable.reached, true);
  assert.ok(reachable.end.distanceTo(new THREE.Vector3(0, 0.6, 0)) < 1e-4);
  assert.ok(reachable.mid.z > 0.1, 'mid bends toward pole hint');

  const overstretched = solveTwoBoneIK(root, new THREE.Vector3(2.0, 1.0, 0), lenA, lenB, pole);
  assert.equal(overstretched.reached, false);
});

test('bare-hand vs usingRest postures conserve targets, pendulum elbow, and distinct spine pitch across table specs', () => {
  const minFootAllowed = AVATAR_DIMENSIONS.floorY + AVATAR_DIMENSIONS.ankleHeight - 0.004;

  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9, TABLE_SPECS.pool9]) {
    const bareMotion = makeMotion({
      activity: 'aiming',
      aimCueX: -spec.hl * 0.72,
      aimCueZ: -0.12,
      aimDirX: 1,
      aimDirZ: 0.06,
      aimEl: 0.04,
      usingRest: false,
    });
    const bpBare = computeBridgePlacement({
      cueX: bareMotion.aimCueX,
      cueZ: bareMotion.aimCueZ,
      dx: bareMotion.aimDirX,
      dz: bareMotion.aimDirZ,
      el: bareMotion.aimEl,
      oa: 0,
      ob: 0,
      spec,
      restPreference: 'hand',
    });
    const barePose = solveAvatarKinematics(bareMotion, spec, bpBare);
    assertPoseFiniteAndValid(barePose, `${spec.id} bare`);

    const bridgeTarget = new THREE.Vector3(bpBare.x, bpBare.surfaceY + bpBare.archHeight, bpBare.z);
    const gripTarget = barePose.cue.tipPos.clone().addScaledVector(barePose.cue.dir, -1.02);
    assert.ok(barePose.boneWorldPos.leftHand.distanceTo(bridgeTarget) * 1000 <= 15, `${spec.id} bridge <= 15mm`);
    assert.ok(barePose.boneWorldPos.rightHand.distanceTo(gripTarget) * 1000 <= 15, `${spec.id} grip <= 15mm`);
    assert.ok(
      barePose.boneWorldPos.rightLowerArm.y > barePose.boneWorldPos.rightHand.y + 0.15,
      `${spec.id} right elbow above grip hand`,
    );
    assert.equal(barePose.restProp.visible, false);

    const restMotion = makeMotion({
      activity: 'aiming',
      aimCueX: -0.35,
      aimCueZ: 0,
      aimDirX: 1,
      aimDirZ: 0,
      aimEl: 0.18,
      usingRest: true,
    });
    const restPose = solveAvatarKinematics(restMotion, spec);
    assertPoseFiniteAndValid(restPose, `${spec.id} rest`);
    assert.equal(restPose.restProp.visible, true);
    assert.equal(restPose.restProp.spider, true);
    assert.ok(restPose.spinePitchRad <= 0.46, `${spec.id} rest spine upright <= 0.46`);
    assert.ok(
      restPose.spinePitchRad < barePose.spinePitchRad - 0.22,
      `${spec.id} rest spine significantly more upright than bare-hand`,
    );

    for (const pose of [barePose, restPose]) {
      const minFootY = Math.min(pose.boneWorldPos.leftFoot.y, pose.boneWorldPos.rightFoot.y);
      assert.ok(minFootY >= minFootAllowed, `${spec.id} foot above floor`);
      for (const bone of ['hips', 'leftFoot', 'rightFoot'] as const) {
        const p = pose.boneWorldPos[bone];
        const inside = Math.abs(p.x) < spec.hl + spec.tableOut && Math.abs(p.z) < spec.hw + spec.tableOut;
        assert.equal(inside, false, `${spec.id} ${bone} outside table footprint`);
      }
    }
  }
});

test('walking stride, chalking, and multi-parent prop space weights behave cleanly across transitions', () => {
  const spec = TABLE_SPECS.snooker12;
  const minFootAllowed = AVATAR_DIMENSIONS.floorY + AVATAR_DIMENSIONS.ankleHeight - 0.004;

  for (let k = 0; k < 12; k++) {
    const walkPose = solveAvatarKinematics(
      makeMotion({
        activity: 'walking',
        x: -2.85,
        z: -0.6 + k * 0.1,
        yaw: Math.PI / 2,
        speed: 1.8,
        walkPhase: k * 0.55,
      }),
      spec,
    );
    assertPoseFiniteAndValid(walkPose, `walk-${k}`);
    assert.ok(Math.min(walkPose.boneWorldPos.leftFoot.y, walkPose.boneWorldPos.rightFoot.y) >= minFootAllowed);
  }

  const chalkA = solveAvatarKinematics(makeMotion({ activity: 'chalking', chalkPhase: 0.08 }), spec);
  const chalkB = solveAvatarKinematics(makeMotion({ activity: 'chalking', chalkPhase: 0.25 }), spec);
  assertPoseFiniteAndValid(chalkA, 'chalkA');
  assertPoseFiniteAndValid(chalkB, 'chalkB');
  assert.equal(chalkA.chalkCube.visible, true);
  assert.notEqual(chalkA.cue.roll, chalkB.cue.roll);
  assert.ok(chalkA.boneWorldPos.leftHand.distanceTo(chalkB.boneWorldPos.leftHand) > 0.01, 'chalk hand rubs laterally');
  assert.ok(
    chalkA.chalkCube.pos.distanceTo(chalkA.cue.tipPos) <= 0.036,
    `chalk cube rubs close to cue tip (got ${(chalkA.chalkCube.pos.distanceTo(chalkA.cue.tipPos) * 1000).toFixed(1)}mm)`,
  );
  assert.ok(
    chalkB.chalkCube.pos.distanceTo(chalkB.cue.tipPos) <= 0.036,
    `chalk cube rubs close to cue tip at peak rub (got ${(chalkB.chalkCube.pos.distanceTo(chalkB.cue.tipPos) * 1000).toFixed(1)}mm)`,
  );
  const chalkPalmOffset = new THREE.Vector3(0, 0.052, 0.006);
  const inert = new SkeletonInertializer();
  const sitPose = solveAvatarKinematics(makeMotion({ activity: 'seated' }), spec);
  inert.step(sitPose, 1 / 60);
  inert.notifyTransition();
  const midChalkSmooth = inert.step(chalkA, 1 / 60);
  const smoothPalm = chalkPalmOffset
    .clone()
    .applyQuaternion(midChalkSmooth.boneWorldQuat.leftHand)
    .add(midChalkSmooth.boneWorldPos.leftHand);
  assert.ok(
    midChalkSmooth.chalkCube.pos.distanceTo(smoothPalm) <= 0.005,
    'inertialized chalk cube stays locked in left hand palm during transition',
  );

  const aimPose = solveAvatarKinematics(makeMotion({ activity: 'aiming' }), spec);
  assert.equal(aimPose.propWeights.aimSlide, 1);

  const midTransition = solveAvatarKinematics(
    makeMotion({ activity: 'chalking', chalkPhase: 0.2 }),
    spec,
    null,
    aimPose.propWeights,
    0.08,
  );
  assertPoseFiniteAndValid(midTransition, 'mid-prop-transition');
  assert.ok(midTransition.propWeights.aimSlide > 0.1 && midTransition.propWeights.aimSlide < 0.9);
  assert.ok(midTransition.propWeights.chalkUpright > 0.1 && midTransition.propWeights.chalkUpright < 0.9);
});

test('layered upper-body emotes modify arms without moving seated hips or lower-body bones', () => {
  const spec = TABLE_SPECS.snooker12;
  const chair = buildRoomSmartSlots(spec).find((s) => s.id === 'chair-0')!;
  const baseMotion = makeMotion({
    activity: 'seated',
    x: chair.x,
    z: chair.z,
    yaw: chair.yaw,
    slotKind: 'armchair',
    slotSeatY: ARMCHAIR_SEAT_H,
  });
  const basePose = solveAvatarKinematics(baseMotion, spec);
  assertPoseFiniteAndValid(basePose, 'seated-base');

  const lowerBones = HUMANOID_BONES.filter((b) => !UPPER_BODY_MASK.has(b) && b !== 'leftEye' && b !== 'rightEye');
  assert.ok(lowerBones.includes('hips'));
  assert.ok(lowerBones.includes('leftFoot'));
  assert.ok(lowerBones.includes('rightFoot'));

  for (const emoteId of ['hurry', 'taunt', 'applaud', 'shrug'] as readonly EmoteId[]) {
    const emotePose = solveAvatarKinematics(
      makeMotion({
        ...baseMotion,
        activeEmote: { emote: emoteId, elapsed: 0.7, duration: 2.0, weight: 1.0, phase: 0.35 },
      }),
      spec,
    );
    assertPoseFiniteAndValid(emotePose, `seated-${emoteId}`);

    for (const lb of lowerBones) {
      assert.ok(
        emotePose.boneWorldPos[lb].distanceTo(basePose.boneWorldPos[lb]) < 1e-6,
        `${emoteId}: lower bone ${lb} unaffected`,
      );
      assert.ok(
        emotePose.boneWorldQuat[lb].angleTo(basePose.boneWorldQuat[lb]) < 1e-6,
        `${emoteId}: lower bone ${lb} orientation unaffected`,
      );
    }

    const leftHandShift = emotePose.boneWorldPos.leftHand.distanceTo(basePose.boneWorldPos.leftHand);
    const rightHandShift = emotePose.boneWorldPos.rightHand.distanceTo(basePose.boneWorldPos.rightHand);
    assert.ok(
      leftHandShift > 0.12 && rightHandShift > 0.12,
      `${emoteId}: visibly animates both arms (L=${leftHandShift.toFixed(3)}, R=${rightHandShift.toFixed(3)})`,
    );
  }

  const apolPoseA = solveAvatarKinematics(
    makeMotion({
      ...baseMotion,
      activeEmote: { emote: 'apologize', elapsed: 0.5, duration: 2.0, weight: 1.0, phase: 0.125 },
    }),
    spec,
  );
  const apolPoseB = solveAvatarKinematics(
    makeMotion({
      ...baseMotion,
      activeEmote: { emote: 'apologize', elapsed: 0.75, duration: 2.0, weight: 1.0, phase: 0.375 },
    }),
    spec,
  );
  assertPoseFiniteAndValid(apolPoseA, 'seated-apologize-a');
  assertPoseFiniteAndValid(apolPoseB, 'seated-apologize-b');
  for (const lb of lowerBones) {
    assert.ok(apolPoseA.boneWorldPos[lb].distanceTo(basePose.boneWorldPos[lb]) < 1e-6);
  }
  assert.ok(apolPoseA.boneWorldPos.leftHand.y > apolPoseA.boneWorldPos.chest.y + 0.12, 'apologize raises left hand');
  assert.ok(
    apolPoseA.boneWorldPos.leftHand.distanceTo(apolPoseB.boneWorldPos.leftHand) > 0.08,
    'apologize waves across phase',
  );
  assert.ok(
    apolPoseA.boneWorldPos.rightHand.distanceTo(basePose.boneWorldPos.rightHand) < 0.06,
    'apologize keeps right hand relaxed',
  );
});

test('procedural look-at clamps extreme yaw and pitch within anatomical limits', () => {
  const spec = TABLE_SPECS.pool9;
  const extremeTargets: readonly (readonly [number, number, number])[] = [
    [-6.0, 0.5, 0.05],
    [-2.6, 5.0, 0.0],
    [-2.6, -4.0, 0.0],
    [-2.6, 0.5, 4.0],
  ];

  for (const target of extremeTargets) {
    const pose = solveAvatarKinematics(
      makeMotion({ activity: 'standing', x: -2.6, z: 0, yaw: 0, gazeTarget: target }),
      spec,
    );
    assertPoseFiniteAndValid(pose, `look-${target.join(',')}`);

    const totalRelQ = pose.boneWorldQuat.chest.clone().invert().multiply(pose.boneWorldQuat.leftEye).normalize();
    const euler = new THREE.Euler().setFromQuaternion(totalRelQ, 'YXZ');
    assert.ok(Math.abs(euler.y) <= 1.16, `yaw clamped <= 1.15 (got ${euler.y})`);
    assert.ok(Math.abs(euler.x) <= 0.56, `pitch clamped <= 0.55 (got ${euler.x})`);
  }
});

test('SkeletonInertializer guarantees pop-free continuity, bone length preservation, and convergence', () => {
  assert.equal(DEFAULT_HALF_LIFE, 0.085);
  const spec = TABLE_SPECS.snooker12;
  const chair = buildRoomSmartSlots(spec).find((s) => s.id === 'chair-1')!;

  const tauntPose = solveAvatarKinematics(
    makeMotion({
      activity: 'seated',
      x: chair.x,
      z: chair.z,
      yaw: chair.yaw,
      slotKind: 'armchair',
      slotSeatY: ARMCHAIR_SEAT_H,
      activeEmote: { emote: 'taunt', elapsed: 0.8, duration: 2.3, weight: 1, phase: 0.35 },
    }),
    spec,
  );
  const aimPose = solveAvatarKinematics(
    makeMotion({ activity: 'aiming', aimCueX: -1.35, aimCueZ: 0, aimDirX: 1, aimDirZ: 0 }),
    spec,
  );
  const chalkPose = solveAvatarKinematics(
    makeMotion({ activity: 'chalking', x: -2.5, z: 0.2, yaw: 0.2, chalkPhase: 0.4 }),
    spec,
  );

  const inert = new SkeletonInertializer();
  let prev = inert.step(tauntPose, 1 / 60);
  inert.notifyTransition();

  let maxStepDeg = 0;
  for (let i = 0; i < 60; i++) {
    const cur = inert.step(aimPose, 1 / 60);
    assertPoseFiniteAndValid(cur, `taunt->aim-${i}`);
    for (const b of HUMANOID_BONES) {
      const deg = prev.boneLocalQuat[b].angleTo(cur.boneLocalQuat[b]) * (180 / Math.PI);
      if (deg > maxStepDeg) maxStepDeg = deg;
    }
    prev = cur;
  }
  assert.ok(maxStepDeg <= 15, `taunt->aim max step ${maxStepDeg.toFixed(2)} deg <= 15`);

  for (let i = 0; i < 90; i++) {
    prev = inert.step(aimPose, 1 / 60);
  }
  assert.ok(prev.rootPos.distanceTo(aimPose.rootPos) < 0.005, 'rootPos converged to target');
  assert.ok(prev.boneLocalQuat.chest.angleTo(aimPose.boneLocalQuat.chest) < 0.01, 'chest converged');

  inert.notifyTransition();
  let maxChalkStepDeg = 0;
  for (let i = 0; i < 60; i++) {
    const cur = inert.step(chalkPose, 1 / 60);
    assertPoseFiniteAndValid(cur, `aim->chalk-${i}`);
    for (const b of HUMANOID_BONES) {
      const deg = prev.boneLocalQuat[b].angleTo(cur.boneLocalQuat[b]) * (180 / Math.PI);
      if (deg > maxChalkStepDeg) maxChalkStepDeg = deg;
    }
    prev = cur;
  }
  assert.ok(maxChalkStepDeg <= 15, `aim->chalk max step ${maxChalkStepDeg.toFixed(2)} deg <= 15`);

  inert.reset();
  const snapped = inert.step(tauntPose, 1 / 60);
  assert.ok(snapped.rootPos.distanceTo(tauntPose.rootPos) < 1e-6, 'reset snaps cleanly');
});

test('QA regressions: zero knee clip, zero pull foot slide, rest shaft/feet bounds, seated armrest/cue clearance, chalk thigh clearance, inertializer table clamp, and full walk stride', () => {
  const minFootY = AVATAR_DIMENSIONS.floorY + AVATAR_DIMENSIONS.ankleHeight - 0.004;

  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9]) {
    const tableX = spec.hl + spec.tableOut;
    const tableZ = spec.hw + spec.tableOut;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const cueX = -dx * (spec.hl * 0.72);
      const cueZ = -dz * (spec.hw * 0.72);
      const pose = solveAvatarKinematics(
        makeMotion({ activity: 'aiming', aimCueX: cueX, aimCueZ: cueZ, aimDirX: dx, aimDirZ: dz, aimEl: 0.04 }),
        spec,
      );
      for (const knee of [pose.boneWorldPos.leftLowerLeg, pose.boneWorldPos.rightLowerLeg]) {
        const inside = Math.abs(knee.x) < tableX && Math.abs(knee.z) < tableZ;
        assert.equal(inside, false, `${spec.id} angle=${k}: knee must not clip inside table frame`);
      }
    }
  }

  const spec = TABLE_SPECS.snooker12;
  const p0 = solveAvatarKinematics(makeMotion({ activity: 'aiming', pull: 0 }), spec);
  const p1 = solveAvatarKinematics(makeMotion({ activity: 'stroking', pull: 0.36 }), spec);
  assert.ok(p0.boneWorldPos.hips.distanceTo(p1.boneWorldPos.hips) < 1e-5, 'hips stay planted during backswing pull');
  assert.ok(
    p0.boneWorldPos.leftFoot.distanceTo(p1.boneWorldPos.leftFoot) < 1e-5,
    'left foot stays planted during pull',
  );
  assert.ok(
    p0.boneWorldPos.rightFoot.distanceTo(p1.boneWorldPos.rightFoot) < 1e-5,
    'right foot stays planted during pull',
  );

  const restPose = solveAvatarKinematics(
    makeMotion({
      activity: 'aiming',
      aimCueX: 0.2,
      aimCueZ: 0.1,
      aimDirX: 1,
      aimDirZ: 0,
      aimEl: 0.04,
      usingRest: true,
    }),
    spec,
  );
  const restGripS = restPose.restProp.tipPos.clone().sub(restPose.boneWorldPos.leftHand).dot(restPose.restProp.dir);
  assert.ok(restGripS > 0.4 && restGripS <= 1.55, `rest grip s=${restGripS.toFixed(3)}m must lie on 1.55m shaft`);
  assert.ok(restPose.restProp.tipPos.y >= 0.036, 'cross rest tip height keeps rubber feet above cloth');

  const chair = buildRoomSmartSlots(spec).find((s) => s.id === 'chair-0')!;
  const seatedPose = solveAvatarKinematics(
    makeMotion({
      activity: 'seated',
      x: chair.x,
      z: chair.z,
      yaw: chair.yaw,
      slotKind: 'armchair',
      slotSeatY: ARMCHAIR_SEAT_H,
    }),
    spec,
  );
  assert.ok(
    seatedPose.boneWorldPos.hips.y >= AVATAR_DIMENSIONS.floorY + ARMCHAIR_SEAT_H + 0.07,
    'seated hips sit on top of cushion',
  );
  assert.ok(
    seatedPose.boneWorldPos.leftHand.y >= AVATAR_DIMENSIONS.floorY + 0.69,
    'seated left hand clears armrest top',
  );
  const chairCueButt = seatedPose.cue.tipPos.clone().addScaledVector(seatedPose.cue.dir, -1.45);
  const chairFwdDist = Math.abs(chairCueButt.z - chair.z);
  assert.ok(chairFwdDist >= 0.36, 'seated cue butt sits clear in front of armchair armrest');

  const chalkPose = solveAvatarKinematics(
    makeMotion({ activity: 'chalking', x: -2.6, z: 0, yaw: 0, chalkPhase: 0.4 }),
    spec,
  );
  const chalkMidShaft = chalkPose.cue.tipPos.clone().addScaledVector(chalkPose.cue.dir, -0.75);
  const rightThighMid = chalkPose.boneWorldPos.rightUpperLeg.clone().lerp(chalkPose.boneWorldPos.rightLowerLeg, 0.5);
  assert.ok(
    chalkMidShaft.distanceTo(rightThighMid) >= 0.14,
    `chalking cue shaft must clear right thigh (dist=${chalkMidShaft.distanceTo(rightThighMid).toFixed(3)}m)`,
  );

  const inert = new SkeletonInertializer();
  const west = solveAvatarKinematics(makeMotion({ activity: 'standing', x: -2.8, z: 0, yaw: 0 }), spec);
  const east = solveAvatarKinematics(makeMotion({ activity: 'standing', x: 2.8, z: 0, yaw: Math.PI }), spec);
  inert.step(west, 1 / 60, spec);
  inert.notifyTransition();
  for (let i = 0; i < 40; i++) {
    const mid = inert.step(east, 1 / 60, spec);
    const inTable =
      Math.abs(mid.rootPos.x) < spec.hl + spec.tableOut && Math.abs(mid.rootPos.z) < spec.hw + spec.tableOut;
    assert.equal(inTable, false, `inertializer root must stay outside table at frame ${i}`);
    assert.ok(Math.min(mid.boneWorldPos.leftFoot.y, mid.boneWorldPos.rightFoot.y) >= minFootY);
  }

  const walkA = solveAvatarKinematics(
    makeMotion({ activity: 'walking', x: -2.85, z: 0, yaw: Math.PI / 2, speed: 1.8, walkPhase: Math.PI / 2 }),
    spec,
  );
  const strideSpan = Math.hypot(
    walkA.boneWorldPos.leftFoot.z - walkA.boneWorldPos.rightFoot.z,
    walkA.boneWorldPos.leftFoot.x - walkA.boneWorldPos.rightFoot.x,
  );
  assert.ok(strideSpan >= 0.36, `walking stride span ${strideSpan.toFixed(3)}m must not collapse to mincing steps`);

  const walkSmoke = solveAvatarKinematics(
    makeMotion({
      activity: 'walking',
      x: -2.85,
      z: 0,
      yaw: Math.PI / 2,
      speed: 1.8,
      walkPhase: Math.PI / 2,
      activeAction: {
        kind: 'smoke',
        elapsed: 1.3,
        duration: 2.35,
        originX: -2.85,
        originY: 0.75,
        originZ: 0,
        dirX: 0.8,
        dirY: -0.35,
        dirZ: 0.2,
        targetX: 0.1,
        targetZ: 0.1,
        playerDirected: true,
        seed: 5,
      },
    }),
    spec,
  );
  assert.ok(
    walkSmoke.boneWorldPos.leftFoot.distanceTo(walkA.boneWorldPos.leftFoot) < 1e-4,
    'layered smoking action must preserve lower-body walking stride',
  );
  assert.ok(walkSmoke.cigarette.spaceWeightHand > 0.9, 'smoking exhale transfers cigarette to hand while walking');

  for (const useRest of [false, true]) {
    const aimPose = solveAvatarKinematics(
      makeMotion({ activity: 'aiming', aimCueX: 0.2, aimCueZ: 0.1, aimDirX: 1, aimDirZ: 0, usingRest: useRest }),
      spec,
    );
    assert.equal(aimPose.cigarette.spaceWeightHand, 0);
    assert.ok(
      aimPose.cigarette.pos.distanceTo(aimPose.mouthSocketPos) < 1e-5,
      'mouth cigarette stays mounted while aiming/bridging',
    );
  }
});
