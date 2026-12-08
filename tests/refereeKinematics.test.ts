import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';

import { BLUE, BROWN, PINK, YELLOW } from '../shared/constants.ts';
import { TABLE_SPECS } from '../shared/variants.ts';
import type { TableSpec } from '../shared/variants.ts';
import type { RefereeMotionState } from '../src/game/refereeController.ts';
import { buildRefereeSmartObjects, resolveTargetSmartObject } from '../src/game/refereeSmartObjects.ts';
import { HUMANOID_BONES } from '../src/render/avatarKinematics.ts';
import { parseRefereeGlbBuffer } from '../src/render/refereeAssets.ts';
import {
  REFEREE_DIMENSIONS,
  RefereePoseInertializer,
  SpringBoneSolver,
  solveRefereeFullBodyIK,
} from '../src/render/refereeKinematics.ts';

const GLB_PATH = path.resolve(process.cwd(), 'public/models/referee-female.glb');
const MIN_FOOT_Y = REFEREE_DIMENSIONS.floorY + REFEREE_DIMENSIONS.ankleHeight - 0.004;

function isInsideTable(x: number, z: number, spec: TableSpec, pad = 0): boolean {
  return Math.abs(x) < spec.hl + spec.tableOut + pad && Math.abs(z) < spec.hw + spec.tableOut + pad;
}

function makeState(overrides: Partial<RefereeMotionState>): RefereeMotionState {
  return {
    visible: true,
    phase: 'standby',
    phaseProgress: 0,
    activeTaskKind: null,
    x: 0,
    z: -1.65,
    yaw: Math.PI / 2,
    speed: 0,
    walkPhase: 0,
    reachHand: 'none',
    reachTarget: null,
    reachWeight: 0,
    triangleProp: { visible: false, style: 'triangle15', carryWeight: 0, worldPos: [0, 0, 0], yaw: 0 },
    gazeTarget: [0, 0.03, 0],
    expressions: { blink: 0, smile: 0.25, attentive: 0 },
    idleClock: 0.5,
    ...overrides,
  };
}

test('solveRefereeFullBodyIK avoids table clip, keeps finite joints, grounds feet, and reaches spots accurately', () => {
  const specs = [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9, TABLE_SPECS.pool9];
  for (const spec of specs) {
    const sideStandZ = -(spec.hw + spec.tableOut + 0.26);
    const spotTargetX = spec.spots[5]?.[0] ?? spec.hl * 0.5;
    const spotSmart = resolveTargetSmartObject(spotTargetX, 0, spec, [], 'spot-reach', 'left');
    const cases: RefereeMotionState[] = [
      makeState({ x: 0, z: sideStandZ, yaw: Math.PI / 2 }),
      makeState({ phase: 'walkToSource', x: -0.8, z: sideStandZ, yaw: 0, speed: 1.4, walkPhase: 1.1 }),
      makeState({
        phase: 'reachAndPlace',
        x: 0,
        z: sideStandZ,
        yaw: Math.PI / 2,
        reachHand: 'right',
        reachTarget: [0, spec.ballR, -spec.hw * 0.45],
        reachWeight: 1,
      }),
      makeState({
        phase: 'reachAndPlace',
        x: spotSmart.standPos[0],
        z: spotSmart.standPos[1],
        yaw: spotSmart.standYaw,
        reachHand: 'left',
        reachTarget: spotSmart.reachTarget,
        reachWeight: 1,
      }),
      makeState({
        phase: 'rackLower',
        x: spec.hl * 0.55,
        z: sideStandZ,
        yaw: Math.PI / 2,
        reachHand: 'both',
        reachTarget: [spec.hl * 0.55, spec.ballR, 0],
        reachWeight: 1,
        triangleProp: {
          visible: true,
          style: 'triangle15',
          carryWeight: 0.5,
          worldPos: [spec.hl * 0.55, 0.02, 0],
          yaw: 0,
        },
      }),
    ];

    for (const st of cases) {
      const pose = solveRefereeFullBodyIK(st, spec);
      for (const b of HUMANOID_BONES) {
        const p = pose.boneWorldPos[b];
        const q = pose.boneWorldQuat[b];
        assert.ok(
          Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z),
          `${spec.id} ${st.phase} ${b} non-finite pos`,
        );
        assert.ok(Math.abs(q.length() - 1) < 1e-4, `${spec.id} ${st.phase} ${b} non-unit quat`);
      }

      assert.equal(
        isInsideTable(pose.boneWorldPos.hips.x, pose.boneWorldPos.hips.z, spec, 0.12),
        false,
        `${spec.id} ${st.phase} hips clipped table`,
      );
      assert.equal(
        isInsideTable(pose.boneWorldPos.leftLowerLeg.x, pose.boneWorldPos.leftLowerLeg.z, spec, 0.02),
        false,
        `${spec.id} ${st.phase} left knee clipped table`,
      );
      assert.equal(
        isInsideTable(pose.boneWorldPos.rightLowerLeg.x, pose.boneWorldPos.rightLowerLeg.z, spec, 0.02),
        false,
        `${spec.id} ${st.phase} right knee clipped table`,
      );

      assert.ok(pose.boneWorldPos.leftFoot.y >= MIN_FOOT_Y, `${spec.id} leftFoot below floor`);
      assert.ok(pose.boneWorldPos.rightFoot.y >= MIN_FOOT_Y, `${spec.id} rightFoot below floor`);
      assert.ok(Math.abs(pose.lookAngles.yaw) <= 1.06 && Math.abs(pose.lookAngles.pitch) <= 0.53);

      if (st.reachWeight === 1 && st.reachTarget && st.reachHand === 'right') {
        const err = pose.rightHandSocketPos.distanceTo(new THREE.Vector3(...st.reachTarget));
        assert.ok(err < 0.008, `${spec.id} right reach error ${(err * 1000).toFixed(2)}mm exceeded 8mm`);
      }
      if (st.reachWeight === 1 && st.reachTarget && st.reachHand === 'left') {
        const err = pose.leftHandSocketPos.distanceTo(new THREE.Vector3(...st.reachTarget));
        assert.ok(err < 0.008, `${spec.id} left reach error ${(err * 1000).toFixed(2)}mm exceeded 8mm`);
      }
    }
  }
});

test('RefereePoseInertializer smooths abrupt transitions without table penetration or NaN', () => {
  const spec = TABLE_SPECS.snooker12;
  const sideZ = -(spec.hw + spec.tableOut + 0.28);
  const stand = solveRefereeFullBodyIK(makeState({ x: 0, z: sideZ, yaw: Math.PI / 2 }), spec);
  const reach = solveRefereeFullBodyIK(
    makeState({
      phase: 'reachAndPlace',
      x: 0.4,
      z: sideZ,
      yaw: Math.PI / 2,
      reachHand: 'right',
      reachTarget: [0.4, spec.ballR, -0.2],
      reachWeight: 1,
    }),
    spec,
  );

  const inert = new RefereePoseInertializer();
  inert.step(stand, 1 / 60, spec);
  inert.notifyTransition();

  for (let i = 0; i < 30; i++) {
    const out = inert.step(reach, 1 / 60, spec);
    assert.equal(isInsideTable(out.rootPos.x, out.rootPos.z, spec, 0.12), false);
    assert.ok(out.boneWorldPos.leftFoot.y >= MIN_FOOT_Y);
    assert.ok(out.boneWorldPos.rightFoot.y >= MIN_FOOT_Y);
  }
});

test('SpringBoneSolver handles dt=0, lag spikes, and low-quality disable cleanly', async () => {
  const raw = fs.readFileSync(GLB_PATH);
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const asset = await parseRefereeGlbBuffer(ab);
  try {
    const solver = new SpringBoneSolver(asset);
    assert.equal(solver.getChainCount(), 6);
    solver.reset(asset.root);

    solver.step(asset.root, 0, true);
    solver.step(asset.root, 0.5, true);
    for (let i = 0; i < 20; i++) {
      asset.root.position.x = Math.sin(i * 0.25) * 0.15;
      solver.step(asset.root, 1 / 60, true);
    }

    for (const bone of asset.allBonesByName.values()) {
      const q = bone.quaternion;
      assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w));
      assert.ok(Math.abs(q.length() - 1) < 1e-4);
    }

    solver.step(asset.root, 1 / 60, false);
    assert.equal(solver.isInitialized(), false);
    solver.step(asset.root, 1 / 60, true);
    assert.equal(solver.isInitialized(), true);
    solver.invalidate();
    assert.equal(solver.isInitialized(), false);
  } finally {
    asset.dispose();
  }
});

test('carryToTarget keeps upright torso (<12deg) and Blue/Pink/Brown/rackZone reach clears rails', () => {
  const spec = TABLE_SPECS.snooker12;

  const carryPose = solveRefereeFullBodyIK(
    makeState({
      phase: 'carryToTarget',
      speed: 1.5,
      walkPhase: 1.1,
      reachHand: 'right',
      reachTarget: null,
      reachWeight: 0,
    }),
    spec,
  );
  const carryDeg = (carryPose.spinePitchRad * 180) / Math.PI;
  assert.ok(carryDeg < 12, `carryToTarget leaned ${carryDeg.toFixed(1)}deg (>= 12deg)`);

  for (const [label, idx] of [
    ['Brown', BROWN],
    ['Blue', BLUE],
    ['Pink', PINK],
  ] as const) {
    const [tx, tz] = spec.spots[idx - YELLOW];
    const so = resolveTargetSmartObject(tx, tz, spec, []);
    const pose = solveRefereeFullBodyIK(
      makeState({
        phase: 'reachAndPlace',
        x: so.standPos[0],
        z: so.standPos[1],
        yaw: so.standYaw,
        reachHand: so.hand,
        reachTarget: [tx, spec.ballR, tz],
        reachWeight: 1,
      }),
      spec,
    );
    const sock = so.hand === 'left' ? pose.leftHandSocketPos : pose.rightHandSocketPos;
    const err = sock.distanceTo(new THREE.Vector3(tx, spec.ballR, tz));
    assert.ok(err < 0.08, `${label} spot reach error ${(err * 1000).toFixed(1)}mm exceeded 80mm`);
    assert.ok(pose.boneWorldPos.chest.y >= spec.railTopH + 0.12, `${label} chest clipped rail`);
  }

  const rack = buildRefereeSmartObjects(spec).find((o) => o.kind === 'rackZone')!;
  const rackPose = solveRefereeFullBodyIK(
    makeState({
      phase: 'rackSettle',
      x: rack.standPos[0],
      z: rack.standPos[1],
      yaw: rack.standYaw,
      reachHand: 'both',
      reachTarget: rack.reachTarget,
      reachWeight: 1,
    }),
    spec,
  );
  const midHands = rackPose.leftHandSocketPos.clone().add(rackPose.rightHandSocketPos).multiplyScalar(0.5);
  const rackErr = midHands.distanceTo(new THREE.Vector3(...rack.reachTarget));
  assert.ok(rackErr < 0.04, `rackZone error ${(rackErr * 1000).toFixed(1)}mm exceeded 40mm`);
  assert.ok(rackPose.boneWorldPos.chest.y >= spec.railTopH + 0.12, 'rackZone chest clipped rail');
});
