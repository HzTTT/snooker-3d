import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { BridgeHandView } from '../src/render/bridgeHand.ts';
import { CHALK_CUBE_SIZE, solveChalkPinchSkeleton } from '../src/render/chalkKinematics.ts';
import {
  DEFAULT_LEFT_HAND_REST_RIG,
  FINGER_IDS,
  FOREARM_LEN,
  HAND_JOINT_NAMES,
  UPPER_ARM_LEN,
} from '../src/render/handKinematics.ts';

const THUMB_PAD_LOCAL = new THREE.Vector3(0, -0.0072, -0.0155);
const INDEX_PAD_LOCAL = new THREE.Vector3(0, -0.0062, -0.0175);
const MIDDLE_PAD_LOCAL = new THREE.Vector3(0, -0.0066, -0.0185);

function assertFiniteVec3(v: THREE.Vector3, label: string): void {
  assert.ok(
    Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z),
    `${label} must have finite components, got (${v.x}, ${v.y}, ${v.z})`,
  );
}

function assertUnitQuat(q: THREE.Quaternion, label: string): void {
  assert.ok(
    Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w),
    `${label} quaternion must be finite`,
  );
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  assert.ok(Math.abs(len - 1) < 1e-4, `${label} quaternion must be unit length, got ${len}`);
}

test('solveChalkPinchSkeleton outputs valid 25-joint transforms and accessory frames across swipe phases and indices', () => {
  const phases = [0, 0.25, 0.5, 0.75, 1.0];
  const indices = [0, 1, 2];

  for (const swipeIndex of indices) {
    for (const swipeProgress of phases) {
      const rubPhase = (swipeIndex + swipeProgress) / 3;
      const swipeSpeed = Math.sin(swipeProgress * Math.PI);
      const solved = solveChalkPinchSkeleton(DEFAULT_LEFT_HAND_REST_RIG, {
        rubPhase,
        swipeProgress,
        swipeIndex,
        swipeSpeed,
        blend: 1,
      });

      const tag = `swipe=${swipeIndex} p=${swipeProgress}`;
      for (const jointName of HAND_JOINT_NAMES) {
        assertFiniteVec3(solved.hand.positions[jointName], `${tag}.${jointName}`);
        assertUnitQuat(solved.hand.quaternions[jointName], `${tag}.${jointName}`);
      }

      assertFiniteVec3(solved.hand.wristFrame.position, `${tag}.wristFrame`);
      assertUnitQuat(solved.hand.wristFrame.quaternion, `${tag}.wristFrame`);
      assertFiniteVec3(solved.hand.ringFrame.position, `${tag}.ringFrame`);
      assertUnitQuat(solved.hand.ringFrame.quaternion, `${tag}.ringFrame`);
      assertFiniteVec3(solved.hand.cigaretteFrame.position, `${tag}.cigaretteFrame`);
      assertUnitQuat(solved.hand.cigaretteFrame.quaternion, `${tag}.cigaretteFrame`);

      for (const fingerId of FINGER_IDS) {
        assertFiniteVec3(solved.hand.nailFrames[fingerId].position, `${tag}.nail.${fingerId}`);
        assertUnitQuat(solved.hand.nailFrames[fingerId].quaternion, `${tag}.nail.${fingerId}`);
      }

      assertFiniteVec3(solved.chalkCube.position, `${tag}.chalkCube`);
      assertUnitQuat(solved.chalkCube.quaternion, `${tag}.chalkCube`);
      assertFiniteVec3(solved.chalkFacePoint, `${tag}.chalkFacePoint`);
    }
  }
});

test('solveChalkPinchSkeleton maintains ergonomic tripod pinch around the 23mm chalk cube', () => {
  const phases = [0, 0.25, 0.5, 0.75, 1.0];
  const indices = [0, 1, 2];

  for (const swipeIndex of indices) {
    for (const swipeProgress of phases) {
      const solved = solveChalkPinchSkeleton(DEFAULT_LEFT_HAND_REST_RIG, {
        rubPhase: (swipeIndex + swipeProgress) / 3,
        swipeProgress,
        swipeIndex,
        swipeSpeed: Math.sin(swipeProgress * Math.PI),
        blend: 1,
      });

      const { positions, quaternions } = solved.hand;
      const thumbPad = THUMB_PAD_LOCAL.clone()
        .applyQuaternion(quaternions['thumb-phalanx-distal'])
        .add(positions['thumb-phalanx-distal']);
      const indexPad = INDEX_PAD_LOCAL.clone()
        .applyQuaternion(quaternions['index-finger-phalanx-distal'])
        .add(positions['index-finger-phalanx-distal']);
      const middlePad = MIDDLE_PAD_LOCAL.clone()
        .applyQuaternion(quaternions['middle-finger-phalanx-distal'])
        .add(positions['middle-finger-phalanx-distal']);
      const fingerMid = new THREE.Vector3().addVectors(indexPad, middlePad).multiplyScalar(0.5);

      const pinchDist = thumbPad.distanceTo(fingerMid);
      assert.ok(
        pinchDist >= 0.015 && pinchDist <= 0.040,
        `swipe=${swipeIndex} p=${swipeProgress}: expected tripod pinch distance in [0.015, 0.040], got ${pinchDist.toFixed(4)}`,
      );
      assert.ok(
        pinchDist >= 0.020 && pinchDist <= 0.032,
        `swipe=${swipeIndex} p=${swipeProgress}: expected ergonomic 23mm pinch span in [0.020, 0.032], got ${pinchDist.toFixed(4)}`,
      );

      const expectedCenter = new THREE.Vector3().addVectors(thumbPad, fingerMid).multiplyScalar(0.5);
      const centerErr = solved.chalkCube.position.distanceTo(expectedCenter);
      assert.ok(
        centerErr < 1e-4,
        `chalk cube center must sit between thumb pad and index/middle midpoint, err=${centerErr.toFixed(6)}`,
      );

      const faceNormal = new THREE.Vector3(0, 1, 0).applyQuaternion(solved.chalkCube.quaternion);
      const expectedFace = solved.chalkCube.position.clone().addScaledVector(faceNormal, CHALK_CUBE_SIZE * 0.5);
      assert.ok(
        solved.chalkFacePoint.distanceTo(expectedFace) < 1e-5,
        `chalkFacePoint must sit on the +Y chalk contact face at half-cube offset`,
      );
      assert.ok(
        faceNormal.x < -0.5,
        `chalk contact face normal should point back toward cue tip (-X), got x=${faceNormal.x.toFixed(3)}`,
      );

      const half = CHALK_CUBE_SIZE * 0.5;
      const invCubeQ = solved.chalkCube.quaternion.clone().invert();
      for (const curledTip of ['ring-finger-tip', 'pinky-finger-tip'] as const) {
        const localTip = positions[curledTip].clone().sub(solved.chalkCube.position).applyQuaternion(invCubeQ);
        const outside =
          Math.abs(localTip.x) > half || Math.abs(localTip.y) > half || Math.abs(localTip.z) > half;
        assert.equal(outside, true, `${curledTip} must stay clear of chalk cube interior`);
      }
    }
  }
});

test('solveChalkPinchSkeleton sweeps chalkFacePoint dynamically across cue tip contact region', () => {
  const origin = new THREE.Vector3(0, 0, 0);

  for (const swipeIndex of [0, 1, 2]) {
    const start = solveChalkPinchSkeleton(DEFAULT_LEFT_HAND_REST_RIG, {
      rubPhase: swipeIndex / 3,
      swipeProgress: 0,
      swipeIndex,
      swipeSpeed: 0,
      blend: 1,
    });
    const mid = solveChalkPinchSkeleton(DEFAULT_LEFT_HAND_REST_RIG, {
      rubPhase: (swipeIndex + 0.5) / 3,
      swipeProgress: 0.5,
      swipeIndex,
      swipeSpeed: 1,
      blend: 1,
    });
    const end = solveChalkPinchSkeleton(DEFAULT_LEFT_HAND_REST_RIG, {
      rubPhase: (swipeIndex + 1) / 3,
      swipeProgress: 1,
      swipeIndex,
      swipeSpeed: 0,
      blend: 1,
    });

    const sweepDisp = start.chalkFacePoint.distanceTo(end.chalkFacePoint);
    assert.ok(
      sweepDisp > 0.015,
      `swipe=${swipeIndex}: expected chalkFacePoint sweep displacement > 0.015m, got ${sweepDisp.toFixed(4)}m`,
    );

    const midDistToOrigin = mid.chalkFacePoint.distanceTo(origin);
    assert.ok(
      midDistToOrigin < 0.012,
      `swipe=${swipeIndex}: expected mid-swipe chalkFacePoint within 0.012m of origin, got ${midDistToOrigin.toFixed(4)}m`,
    );

    assert.ok(
      start.chalkFacePoint.x > mid.chalkFacePoint.x + 0.001 && end.chalkFacePoint.x > mid.chalkFacePoint.x + 0.001,
      `swipe=${swipeIndex}: expected slight +X lift at swipe ends relative to mid-swipe contact`,
    );
  }

  const retracted = solveChalkPinchSkeleton(DEFAULT_LEFT_HAND_REST_RIG, {
    rubPhase: 0,
    swipeProgress: 0.5,
    swipeIndex: 0,
    swipeSpeed: 0,
    blend: 0,
  });
  assert.ok(
    retracted.chalkFacePoint.distanceTo(origin) > 0.02,
    `expected blend=0 to retract chalk cube away from cue tip origin`,
  );
});

test('solveChalkPinchSkeleton bent arm IK preserves segment lengths and stays non-degenerate across phases and armFloorY', () => {
  const phases = [0, 0.25, 0.5, 0.75, 1.0];
  const floorHeights = [undefined, 0, 0.05, 0.08];

  for (const armFloorY of floorHeights) {
    for (const swipeIndex of [0, 1, 2]) {
      for (const swipeProgress of phases) {
        const solved = solveChalkPinchSkeleton(DEFAULT_LEFT_HAND_REST_RIG, {
          rubPhase: (swipeIndex + swipeProgress) / 3,
          swipeProgress,
          swipeIndex,
          swipeSpeed: Math.sin(swipeProgress * Math.PI),
          blend: 1,
          armFloorY,
        });
        const { arm } = solved.hand;

        assertFiniteVec3(arm.shoulder, 'arm.shoulder');
        assertFiniteVec3(arm.elbow, 'arm.elbow');
        assertFiniteVec3(arm.wrist, 'arm.wrist');

        const forearmLen = arm.wrist.distanceTo(arm.elbow);
        const upperArmLen = arm.elbow.distanceTo(arm.shoulder);
        assert.ok(
          Math.abs(forearmLen - FOREARM_LEN) < 1e-3,
          `forearm length mismatch: expected ${FOREARM_LEN}, got ${forearmLen}`,
        );
        assert.ok(
          Math.abs(upperArmLen - UPPER_ARM_LEN) < 1e-3,
          `upper arm length mismatch: expected ${UPPER_ARM_LEN}, got ${upperArmLen}`,
        );

        const elbowDeg = THREE.MathUtils.radToDeg(arm.elbowAngleRad);
        assert.ok(
          elbowDeg >= 95 && elbowDeg <= 155,
          `expected bent elbow in [95°, 155°], got ${elbowDeg.toFixed(2)}°`,
        );

        const vecA = new THREE.Vector3().subVectors(arm.wrist, arm.elbow).normalize();
        const vecB = new THREE.Vector3().subVectors(arm.shoulder, arm.elbow).normalize();
        const geomAngle = Math.acos(THREE.MathUtils.clamp(vecA.dot(vecB), -1, 1));
        assert.ok(
          Math.abs(geomAngle - arm.elbowAngleRad) < 1e-3,
          `geometric elbow angle ${geomAngle} disagrees with elbowAngleRad ${arm.elbowAngleRad}`,
        );

        if (armFloorY !== undefined && armFloorY > 0.01) {
          assert.ok(
            arm.elbow.y > armFloorY + 0.038,
            `expected elbow.y > ${armFloorY + 0.038}, got ${arm.elbow.y.toFixed(4)}`,
          );
        }
      }
    }
  }
});

test('BridgeHandView addressChalking anchors handRoot, shows chalk cube, preserves pose across update(dt), and cleans up on address/hide', () => {
  const view = new BridgeHandView('standard');
  try {
    const handRoot = view.group.children[0] as THREE.Group;
    const handVisualGroup = handRoot.children[0] as THREE.Group;
    const chalkCubeGroup = handVisualGroup.children[4] as THREE.Group;

    assert.equal(view.isVisible(), false, 'view must start hidden');
    assert.equal(chalkCubeGroup.visible, false, 'chalk cube must start hidden');

    const tipWorld = new THREE.Vector3(0.25, 0.96, -0.18);
    const axisWorld = new THREE.Vector3(0.6, 0.5, -0.62).normalize();
    const cameraRight = new THREE.Vector3(1, 0, 0);
    const cameraUp = new THREE.Vector3(0, 1, 0);

    const saltBefore = view.getShadowSalt();
    view.addressChalking({
      tipWorld,
      axisWorld,
      cameraRight,
      cameraUp,
      rubPhase: 0.16,
      swipeProgress: 0.5,
      swipeIndex: 0,
      swipeSpeed: 1,
      blend: 1,
      chalkColor: 0x34824f,
    });

    assert.equal(view.isVisible(), true, 'view must be visible during chalking');
    assert.equal(handRoot.visible, true, 'handRoot must be visible during chalking');
    assert.equal(chalkCubeGroup.visible, true, 'chalkCubeGroup must be visible during chalking');
    assert.ok(
      handRoot.position.distanceTo(tipWorld) < 1e-6,
      'handRoot must anchor to tipWorld',
    );
    assertUnitQuat(handRoot.quaternion, 'handRoot.quaternion');
    assert.notEqual(view.getShadowSalt(), saltBefore, 'addressChalking must bump shadow salt');

    const cubePosBeforeUpdate = chalkCubeGroup.position.clone();
    const cubeQuatBeforeUpdate = chalkCubeGroup.quaternion.clone();
    view.update(1 / 60);
    view.update(1 / 60);
    assert.ok(
      chalkCubeGroup.position.distanceTo(cubePosBeforeUpdate) < 1e-6,
      'update(dt) must not overwrite chalking pose while chalkingMode is active',
    );
    assert.ok(
      chalkCubeGroup.quaternion.angleTo(cubeQuatBeforeUpdate) < 1e-6,
      'update(dt) must preserve chalk cube orientation while chalkingMode is active',
    );

    const bodyMesh = chalkCubeGroup.children[0] as THREE.Mesh;
    const wellMesh = chalkCubeGroup.children[1] as THREE.Mesh;
    const wrapMesh = chalkCubeGroup.children[2] as THREE.Mesh;
    for (const mesh of [bodyMesh, wellMesh, wrapMesh]) {
      const posAttr = mesh.geometry.getAttribute('position');
      const normAttr = mesh.geometry.getAttribute('normal');
      assert.ok(posAttr && posAttr.count > 0, 'chalk cube mesh must have vertices');
      assert.ok(normAttr && normAttr.count === posAttr.count, 'chalk cube mesh must have vertex normals');
      for (let i = 0; i < normAttr.count; i++) {
        assert.ok(
          Number.isFinite(normAttr.getX(i)) && Number.isFinite(normAttr.getY(i)) && Number.isFinite(normAttr.getZ(i)),
          'chalk cube vertex normals must be finite',
        );
      }
    }
    const wellNorm = wellMesh.geometry.getAttribute('normal');
    for (let i = 0; i < wellNorm.count; i++) {
      assert.ok(wellNorm.getY(i) > 0.3, `concave chalk well normals must face +Y, got ${wellNorm.getY(i)}`);
    }

    const bodyMat = bodyMesh.material as THREE.MeshStandardMaterial;
    assert.equal(bodyMat.color.getHex(), 0x34824f, 'chalk cube color must update from input.chalkColor');

    view.applyQuality('fast');
    const fastMat = (chalkCubeGroup.children[0] as THREE.Mesh).material as THREE.MeshLambertMaterial;
    assert.equal(fastMat.color.getHex(), 0x34824f, 'applyQuality must preserve chalkColor');

    view.address(
      {
        x: 0.1,
        z: 0.2,
        yaw: 0.3,
        surfaceY: 0,
        shaftY: 0.0333,
        archHeight: 0.028,
        shaftRadius: 0.0053,
        distFromContact: 0.23,
        onRail: false,
        raised: false,
        posture: 'open',
        usingRest: false,
        railSide: 0,
        sideRailDist: Infinity,
        behindRailDist: Infinity,
        reachDist: 0.28,
      },
      0,
      0,
    );
    assert.equal(chalkCubeGroup.visible, false, 'address() must hide chalkCubeGroup');

    view.setAccessory('cigarette');
    const cigaretteGroup = handVisualGroup.children[3] as THREE.Group;
    assert.equal(cigaretteGroup.visible, true, 'cigarette should be visible in bridge mode');

    view.addressChalking({
      tipWorld,
      axisWorld: new THREE.Vector3(0, 1, 0),
      cameraRight,
      cameraUp,
      rubPhase: 0.8,
      swipeProgress: 0.8,
      swipeIndex: 2,
      swipeSpeed: 0.6,
      blend: 1,
      chalkColor: 0x2f7fb8,
    });
    assert.equal(chalkCubeGroup.visible, true);
    assert.equal(cigaretteGroup.visible, false, 'cigarette must hide during chalking');
    assertUnitQuat(handRoot.quaternion, 'handRoot.quaternion with vertical axisWorld');

    view.hide();
    assert.equal(view.isVisible(), false, 'hide() must hide view');
    assert.equal(chalkCubeGroup.visible, false, 'hide() must hide chalkCubeGroup');

    view.address(
      {
        x: 0.1,
        z: 0.2,
        yaw: 0.3,
        surfaceY: 0,
        shaftY: 0.0333,
        archHeight: 0.028,
        shaftRadius: 0.0053,
        distFromContact: 0.23,
        onRail: false,
        raised: false,
        posture: 'open',
        usingRest: false,
        railSide: 0,
        sideRailDist: Infinity,
        behindRailDist: Infinity,
        reachDist: 0.28,
      },
      0,
      0,
    );
    assert.equal(cigaretteGroup.visible, true, 'cigarette must restore when returning to bridge mode after hide()');
    assert.equal(chalkCubeGroup.visible, false);
  } finally {
    view.dispose();
  }
});
