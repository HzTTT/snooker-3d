import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import type { HandGestureId } from '../shared/progression.ts';
import type { BridgePosture } from '../shared/bridge.ts';
import {
  DEFAULT_LEFT_HAND_REST_RIG,
  EMPTY_FINGER_TAP_SAMPLE,
  FINGER_IDS,
  FOREARM_LEN,
  FingerTapMotion,
  HAND_JOINT_NAMES,
  HAND_JOINT_PARENTS,
  HandPoseInertializer,
  NON_THUMB_FINGERS,
  PIP_DIP_COUPLING,
  SIDE_RAIL_LEDGE_H,
  UPPER_ARM_LEN,
  applyTapOverlayToPose,
  solveBentArmIK,
  solveHandSkeleton,
} from '../src/render/handKinematics.ts';
import type { HandJointName, HandSolveInput, SolvedHandPose } from '../src/render/handKinematics.ts';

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

test('solveBentArmIK keeps elbow strictly bent, preserves segment lengths, and clears bed/rails across all postures', () => {
  const cases: readonly { posture: BridgePosture; railSide: -1 | 0 | 1; sideRailDist: number }[] = [
    { posture: 'open', railSide: 0, sideRailDist: Infinity },
    { posture: 'rail-over', railSide: 0, sideRailDist: Infinity },
    { posture: 'rail-frozen', railSide: 0, sideRailDist: Infinity },
    { posture: 'rail-side', railSide: -1, sideRailDist: 0.042 },
    { posture: 'rail-side', railSide: 1, sideRailDist: 0.036 },
    { posture: 'elevated', railSide: 0, sideRailDist: Infinity },
  ];
  const archHeights = [0.015, 0.028, 0.055, 0.085, 0.105];
  const reachDists = [0.15, 0.28, 0.42, 0.54];

  for (const c of cases) {
    for (const archHeight of archHeights) {
      for (const reachDist of reachDists) {
        const wrist = new THREE.Vector3(-0.086, Math.max(0.03, archHeight + 0.01), -0.075);
        const arm = solveBentArmIK({
          wrist,
          posture: c.posture,
          railSide: c.railSide,
          sideRailDist: c.sideRailDist,
          archHeight,
          reachDist,
        });

        assertFiniteVec3(arm.shoulder, `${c.posture} shoulder`);
        assertFiniteVec3(arm.elbow, `${c.posture} elbow`);
        assertFiniteVec3(arm.wrist, `${c.posture} wrist`);

        const elbowDeg = THREE.MathUtils.radToDeg(arm.elbowAngleRad);
        assert.ok(
          elbowDeg >= 95 && elbowDeg <= 155,
          `${c.posture} h=${archHeight} reach=${reachDist}: expected bent elbow in [95°, 155°], got ${elbowDeg.toFixed(2)}°`,
        );

        const actualForearm = arm.wrist.distanceTo(arm.elbow);
        const actualUpper = arm.elbow.distanceTo(arm.shoulder);
        assert.ok(
          Math.abs(actualForearm - FOREARM_LEN) < 1e-3,
          `forearm length mismatch: expected ${FOREARM_LEN}, got ${actualForearm}`,
        );
        assert.ok(
          Math.abs(actualUpper - UPPER_ARM_LEN) < 1e-3,
          `upper arm length mismatch: expected ${UPPER_ARM_LEN}, got ${actualUpper}`,
        );

        const vecA = new THREE.Vector3().subVectors(arm.wrist, arm.elbow).normalize();
        const vecB = new THREE.Vector3().subVectors(arm.shoulder, arm.elbow).normalize();
        const geomAngle = Math.acos(THREE.MathUtils.clamp(vecA.dot(vecB), -1, 1));
        assert.ok(
          Math.abs(geomAngle - arm.elbowAngleRad) < 1e-3,
          `geometric elbow angle ${geomAngle} disagrees with elbowAngleRad ${arm.elbowAngleRad}`,
        );

        assert.ok(arm.elbow.y > 0.025, `${c.posture} elbow dipped too low: y=${arm.elbow.y}`);

        if (c.posture === 'rail-side' && c.railSide === -1 && arm.elbow.z < -c.sideRailDist) {
          assert.ok(
            arm.elbow.y > SIDE_RAIL_LEDGE_H + 0.025,
            `left-rail elbow must clear rail ledge ${SIDE_RAIL_LEDGE_H}, got y=${arm.elbow.y}`,
          );
        }
      }
    }
  }
});

test('FingerTapMotion triggers expressive tap within 2s, settles back to rest, and braces rapidly on tension', () => {
  const motion = new FingerTapMotion();
  const dt = 1 / 60;

  let sawTapping = false;
  let peakMcpFlex = 0;

  for (let i = 0; i < 120; i++) {
    const sample = motion.step(dt, {
      active: true,
      posture: 'open',
      accessory: 'none',
      tension: 0,
    });
    if (motion.getState().kind === 'tapping') {
      sawTapping = true;
    }
    for (const id of FINGER_IDS) {
      peakMcpFlex = Math.max(peakMcpFlex, sample.fingers[id].mcpFlex);
    }
  }

  assert.equal(sawTapping, true, 'expected tapping cycle to trigger within 2 seconds of idle aiming');
  assert.ok(peakMcpFlex > 0.1, `expected finger extension > 0.10 rad during tap, got ${peakMcpFlex.toFixed(4)}`);

  let settledToIdle = false;
  let restMaxOffset = Infinity;
  for (let i = 0; i < 120; i++) {
    const sample = motion.step(dt, {
      active: true,
      posture: 'open',
      accessory: 'none',
      tension: 0,
    });
    if (motion.getState().kind === 'idle') {
      let maxOff = 0;
      for (const id of FINGER_IDS) {
        maxOff = Math.max(
          maxOff,
          Math.abs(sample.fingers[id].mcpFlex),
          Math.abs(sample.fingers[id].pipFlex),
          Math.abs(sample.fingers[id].dipFlex),
        );
      }
      restMaxOffset = maxOff;
      if (maxOff < 0.005) {
        settledToIdle = true;
        break;
      }
    }
  }
  assert.equal(settledToIdle, true, `expected tap to settle cleanly back to rest, residual=${restMaxOffset}`);

  motion.reset();
  let peakBeforeBrace = 0;
  for (let i = 0; i < 95; i++) {
    const sample = motion.step(dt, {
      active: true,
      posture: 'open',
      accessory: 'none',
      tension: 0,
    });
    peakBeforeBrace = Math.max(peakBeforeBrace, sample.fingers.index.mcpFlex);
    if (peakBeforeBrace > 0.15) break;
  }
  assert.ok(peakBeforeBrace > 0.15, 'expected active tap prior to bracing test');

  const firstBraced = motion.step(dt, {
    active: true,
    posture: 'open',
    accessory: 'none',
    tension: 0.25,
  });
  assert.equal(motion.getState().kind, 'braced', 'raising tension > 0.1 must immediately transition to braced');
  assert.equal(firstBraced.wristBreathY, 0, 'braced hand must halt idle breathing drift');

  let finalMax = Infinity;
  for (let i = 0; i < 14; i++) {
    const sample = motion.step(dt, {
      active: true,
      posture: 'open',
      accessory: 'none',
      tension: 0.35,
    });
    assert.equal(motion.getState().kind, 'braced');
    let maxOff = 0;
    for (const id of FINGER_IDS) {
      maxOff = Math.max(
        maxOff,
        Math.abs(sample.fingers[id].mcpFlex),
        Math.abs(sample.fingers[id].pipFlex),
        Math.abs(sample.fingers[id].dipFlex),
      );
    }
    finalMax = maxOff;
  }
  assert.ok(
    finalMax < 0.005,
    `expected braced tap offsets to damp below 0.005 within 0.25s, got ${finalMax.toFixed(5)}`,
  );
});

test('FingerTapMotion keeps index locked on rail-frozen while animating outer fingers', () => {
  const dt = 1 / 60;

  const frozenMotion = new FingerTapMotion();
  let frozenOuterPeak = 0;
  for (let i = 0; i < 240; i++) {
    const sample = frozenMotion.step(dt, {
      active: true,
      posture: 'rail-frozen',
      accessory: 'none',
      tension: 0,
    });
    assert.equal(sample.fingers.index.mcpFlex, 0, 'rail-frozen index mcpFlex must stay strictly 0');
    assert.equal(sample.fingers.index.pipFlex, 0, 'rail-frozen index pipFlex must stay strictly 0');
    assert.equal(sample.fingers.index.dipFlex, 0, 'rail-frozen index dipFlex must stay strictly 0');
    frozenOuterPeak = Math.max(frozenOuterPeak, sample.fingers.ring.mcpFlex, sample.fingers.pinky.mcpFlex);
  }
  assert.ok(
    frozenOuterPeak > 0.1,
    `expected outer fingers to animate on rail-frozen, got peak ${frozenOuterPeak.toFixed(4)}`,
  );
});

test('solveHandSkeleton outputs valid 25-joint transforms across all postures, frames cue V-groove, and lifts fingertip on tap', () => {
  const postureConfigs: readonly {
    label: string;
    posture: BridgePosture;
    archHeight: number;
    railSide: -1 | 0 | 1;
    sideRailDist: number;
  }[] = [
    { label: 'open', posture: 'open', archHeight: 0.026, railSide: 0, sideRailDist: Infinity },
    { label: 'rail-over', posture: 'rail-over', archHeight: 0.02, railSide: 0, sideRailDist: Infinity },
    { label: 'rail-frozen', posture: 'rail-frozen', archHeight: 0.022, railSide: 0, sideRailDist: Infinity },
    { label: 'rail-side-left', posture: 'rail-side', archHeight: 0.026, railSide: -1, sideRailDist: 0.045 },
    { label: 'rail-side-right', posture: 'rail-side', archHeight: 0.026, railSide: 1, sideRailDist: 0.038 },
    { label: 'elevated', posture: 'elevated', archHeight: 0.072, railSide: 0, sideRailDist: Infinity },
  ];

  for (const cfg of postureConfigs) {
    const solved = solveHandSkeleton(
      DEFAULT_LEFT_HAND_REST_RIG,
      {
        posture: cfg.posture,
        archHeight: cfg.archHeight,
        shaftRadius: 0.0053,
        railSide: cfg.railSide,
        sideRailDist: cfg.sideRailDist,
        tension: 0,
      },
      EMPTY_FINGER_TAP_SAMPLE,
    );

    for (const jointName of HAND_JOINT_NAMES) {
      assertFiniteVec3(solved.positions[jointName], `${cfg.label}.${jointName}`);
      assertUnitQuat(solved.quaternions[jointName], `${cfg.label}.${jointName}`);
    }

    assertFiniteVec3(solved.wristFrame.position, `${cfg.label}.wristFrame`);
    assertUnitQuat(solved.wristFrame.quaternion, `${cfg.label}.wristFrame`);
    assertFiniteVec3(solved.ringFrame.position, `${cfg.label}.ringFrame`);
    assertUnitQuat(solved.ringFrame.quaternion, `${cfg.label}.ringFrame`);
    for (const fingerId of FINGER_IDS) {
      assertFiniteVec3(solved.nailFrames[fingerId].position, `${cfg.label}.nail.${fingerId}`);
      assertUnitQuat(solved.nailFrames[fingerId].quaternion, `${cfg.label}.nail.${fingerId}`);
    }

    const groundedTips =
      cfg.posture === 'rail-frozen'
        ? (['middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'] as const)
        : (['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'] as const);
    for (const tip of groundedTips) {
      assert.ok(solved.positions[tip].y >= 0, `${cfg.label} ${tip} dipped below floor: y=${solved.positions[tip].y}`);
    }
  }

  const openRest = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    {
      posture: 'open',
      archHeight: 0.025,
      shaftRadius: 0.0053,
      railSide: 0,
      sideRailDist: Infinity,
      tension: 0,
    },
    EMPTY_FINGER_TAP_SAMPLE,
  );
  assert.ok(
    openRest.positions['index-finger-phalanx-proximal'].z < 0,
    `open bridge index proximal should sit left (-Z) of cue, got z=${openRest.positions['index-finger-phalanx-proximal'].z}`,
  );
  assert.ok(
    openRest.positions['thumb-phalanx-distal'].z > 0,
    `open bridge thumb distal should sit right (+Z) of cue, got z=${openRest.positions['thumb-phalanx-distal'].z}`,
  );

  const motion = new FingerTapMotion();
  let maxIndexTipLift = 0;
  let maxWristDrift = 0;
  for (let i = 0; i < 120; i++) {
    const sample = motion.step(1 / 60, {
      active: true,
      posture: 'open',
      accessory: 'none',
      tension: 0,
    });
    const posed = solveHandSkeleton(
      DEFAULT_LEFT_HAND_REST_RIG,
      {
        posture: 'open',
        archHeight: 0.025,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
      },
      sample,
    );
    const dy = posed.positions['index-finger-tip'].y - openRest.positions['index-finger-tip'].y;
    const wristDrift = posed.positions['wrist'].distanceTo(openRest.positions['wrist']);
    maxIndexTipLift = Math.max(maxIndexTipLift, dy);
    maxWristDrift = Math.max(maxWristDrift, wristDrift);
  }

  assert.ok(
    maxIndexTipLift > 0.008,
    `expected index-double-tap to lift fingertip > 0.008m, got ${maxIndexTipLift.toFixed(4)}m`,
  );
  assert.ok(
    maxWristDrift < 0.002,
    `expected wrist to remain anchored (< 0.002m drift) during tap, got ${maxWristDrift.toFixed(5)}m`,
  );
});

test('solveHandSkeleton handles all HandGestureId values with closed-loop curl and master-arch lift', () => {
  const gestures: readonly HandGestureId[] = ['classic-open', 'closed-loop', 'rhythm-tap', 'master-arch'];
  const postures: readonly {
    label: string;
    posture: BridgePosture;
    archHeight: number;
    railSide: -1 | 0 | 1;
    sideRailDist: number;
  }[] = [
    { label: 'open', posture: 'open', archHeight: 0.026, railSide: 0, sideRailDist: Infinity },
    { label: 'elevated', posture: 'elevated', archHeight: 0.072, railSide: 0, sideRailDist: Infinity },
    { label: 'rail-over', posture: 'rail-over', archHeight: 0.02, railSide: 0, sideRailDist: Infinity },
    { label: 'rail-frozen', posture: 'rail-frozen', archHeight: 0.022, railSide: 0, sideRailDist: Infinity },
    { label: 'rail-side-left', posture: 'rail-side', archHeight: 0.026, railSide: -1, sideRailDist: 0.045 },
    { label: 'rail-side-right', posture: 'rail-side', archHeight: 0.026, railSide: 1, sideRailDist: 0.038 },
  ];

  for (const gesture of gestures) {
    for (const cfg of postures) {
      const solved = solveHandSkeleton(
        DEFAULT_LEFT_HAND_REST_RIG,
        {
          posture: cfg.posture,
          archHeight: cfg.archHeight,
          shaftRadius: 0.0053,
          railSide: cfg.railSide,
          sideRailDist: cfg.sideRailDist,
          tension: 0,
          gesture,
        },
        EMPTY_FINGER_TAP_SAMPLE,
      );

      for (const jointName of HAND_JOINT_NAMES) {
        assertFiniteVec3(solved.positions[jointName], `${gesture}.${cfg.label}.${jointName}`);
        assertUnitQuat(solved.quaternions[jointName], `${gesture}.${cfg.label}.${jointName}`);
      }

      const elbowDeg = THREE.MathUtils.radToDeg(solved.arm.elbowAngleRad);
      assert.ok(
        elbowDeg >= 95 && elbowDeg <= 155,
        `${gesture}.${cfg.label} elbow angle must stay in [95, 155], got ${elbowDeg.toFixed(2)}`,
      );
      assert.ok(
        solved.arm.elbow.y > 0.025,
        `${gesture}.${cfg.label} elbow must clear bed, got y=${solved.arm.elbow.y}`,
      );
      if (cfg.posture === 'rail-side' && cfg.railSide === -1 && solved.arm.elbow.z < -cfg.sideRailDist) {
        assert.ok(
          solved.arm.elbow.y > SIDE_RAIL_LEDGE_H + 0.025,
          `${gesture}.${cfg.label} elbow must clear side rail ledge, got y=${solved.arm.elbow.y}`,
        );
      }

      const indexLoops = cfg.posture === 'rail-frozen' || (gesture === 'closed-loop' && cfg.posture === 'open');
      const groundedTips = indexLoops
        ? (['middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'] as const)
        : (['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'] as const);
      for (const tip of groundedTips) {
        assert.ok(
          solved.positions[tip].y >= 0,
          `${gesture}.${cfg.label} ${tip} dipped below floor: y=${solved.positions[tip].y}`,
        );
      }
    }
  }

  const baseInput = {
    posture: 'open' as const,
    archHeight: 0.026,
    shaftRadius: 0.0053,
    railSide: 0 as const,
    sideRailDist: Infinity,
    tension: 0,
  };

  const classicOpen = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    { ...baseInput, gesture: 'classic-open' },
    EMPTY_FINGER_TAP_SAMPLE,
  );
  const closedLoop = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    { ...baseInput, gesture: 'closed-loop' },
    EMPTY_FINGER_TAP_SAMPLE,
  );
  const closedLoopWithGlove = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    { ...baseInput, gesture: 'closed-loop', accessory: 'glove' },
    EMPTY_FINGER_TAP_SAMPLE,
  );
  const masterArchOpen = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    { ...baseInput, gesture: 'master-arch' },
    EMPTY_FINGER_TAP_SAMPLE,
  );

  assert.ok(
    closedLoop.positions['index-finger-phalanx-intermediate'].y > baseInput.archHeight + baseInput.shaftRadius + 0.008,
    `closed-loop index intermediate must clear cue shaft, got y=${closedLoop.positions['index-finger-phalanx-intermediate'].y}`,
  );
  assert.ok(
    closedLoop.positions['index-finger-tip'].z > 0 && classicOpen.positions['index-finger-tip'].z < 0,
    `closed-loop index tip must curl across cue to +Z side, got closed=${closedLoop.positions['index-finger-tip'].z}, classic=${classicOpen.positions['index-finger-tip'].z}`,
  );
  assert.ok(
    closedLoop.positions['index-finger-tip'].y > classicOpen.positions['index-finger-tip'].y + 0.015,
    `closed-loop index tip must lift over cue compared to classic-open`,
  );
  assert.ok(
    closedLoopWithGlove.positions['index-finger-tip'].z > 0,
    `closed-loop with glove must keep closed-loop finger posture, got z=${closedLoopWithGlove.positions['index-finger-tip'].z}`,
  );

  const wristLift = masterArchOpen.positions['wrist'].y - classicOpen.positions['wrist'].y;
  assert.ok(
    wristLift >= 0.006 && wristLift <= 0.012,
    `master-arch must raise wrist Y by ~0.008m relative to classic-open, got ${wristLift.toFixed(5)}m`,
  );
  assert.ok(
    masterArchOpen.positions['pinky-finger-tip'].z < classicOpen.positions['pinky-finger-tip'].z,
    `master-arch must widen outer tripod splay relative to classic-open`,
  );

  const railClassic = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    { ...baseInput, posture: 'rail-over', gesture: 'classic-open' },
    EMPTY_FINGER_TAP_SAMPLE,
  );
  const railMaster = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    { ...baseInput, posture: 'rail-over', gesture: 'master-arch' },
    EMPTY_FINGER_TAP_SAMPLE,
  );
  assert.ok(
    Math.abs(railMaster.positions['wrist'].y - railClassic.positions['wrist'].y) < 1e-6,
    `master-arch must not alter on-rail wrist height`,
  );
});

test('FingerTapMotion locks index on closed-loop and triggers brisker cadence on rhythm-tap', () => {
  const dt = 1 / 60;

  const closedLoopMotion = new FingerTapMotion();
  let closedOuterPeak = 0;
  for (let i = 0; i < 240; i++) {
    const sample = closedLoopMotion.step(dt, {
      active: true,
      posture: 'open',
      accessory: 'none',
      tension: 0,
      gesture: 'closed-loop',
    });
    assert.equal(sample.fingers.index.mcpFlex, 0, 'closed-loop index mcpFlex must stay strictly 0');
    assert.equal(sample.fingers.index.pipFlex, 0, 'closed-loop index pipFlex must stay strictly 0');
    assert.equal(sample.fingers.index.dipFlex, 0, 'closed-loop index dipFlex must stay strictly 0');
    closedOuterPeak = Math.max(closedOuterPeak, sample.fingers.ring.mcpFlex, sample.fingers.pinky.mcpFlex);
  }
  assert.ok(
    closedOuterPeak > 0.1,
    `expected outer fingers to animate on closed-loop, got peak ${closedOuterPeak.toFixed(4)}`,
  );

  const measureCadence = (gesture: HandGestureId) => {
    const motion = new FingerTapMotion();
    let cycles = 0;
    let firstTapAt = Infinity;
    let peakFlex = 0;
    let prevKind = motion.getState().kind;
    for (let i = 0; i < 900; i++) {
      const sample = motion.step(dt, {
        active: true,
        posture: 'open',
        accessory: 'none',
        tension: 0,
        gesture,
      });
      const kind = motion.getState().kind;
      if (kind === 'tapping' && prevKind !== 'tapping') {
        cycles++;
        if (!Number.isFinite(firstTapAt)) firstTapAt = (i + 1) * dt;
      }
      prevKind = kind;
      for (const id of FINGER_IDS) {
        peakFlex = Math.max(peakFlex, Math.abs(sample.fingers[id].mcpFlex));
      }
    }
    return { cycles, firstTapAt, peakFlex };
  };

  const classic = measureCadence('classic-open');
  const rhythm = measureCadence('rhythm-tap');

  assert.ok(
    rhythm.firstTapAt < classic.firstTapAt,
    `rhythm-tap must start sooner than classic-open (${rhythm.firstTapAt.toFixed(3)}s vs ${classic.firstTapAt.toFixed(3)}s)`,
  );
  assert.ok(
    rhythm.cycles > classic.cycles,
    `rhythm-tap must trigger more tap cycles than classic-open (${rhythm.cycles} vs ${classic.cycles})`,
  );
  assert.ok(
    rhythm.peakFlex > classic.peakFlex && rhythm.peakFlex < 0.65,
    `rhythm-tap peak flex must exceed classic-open while staying bounded (rhythm=${rhythm.peakFlex.toFixed(4)}, classic=${classic.peakFlex.toFixed(4)})`,
  );
});

test('solveBentArmIK and solveHandSkeleton lift bent elbow strictly above armFloorY + 0.038 while preserving segment lengths and bend angle', () => {
  const postures: readonly { posture: BridgePosture; railSide: -1 | 0 | 1; sideRailDist: number }[] = [
    { posture: 'open', railSide: 0, sideRailDist: Infinity },
    { posture: 'rail-over', railSide: 0, sideRailDist: Infinity },
    { posture: 'rail-frozen', railSide: 0, sideRailDist: Infinity },
    { posture: 'rail-side', railSide: -1, sideRailDist: 0.045 },
    { posture: 'rail-side', railSide: 1, sideRailDist: 0.038 },
    { posture: 'elevated', railSide: 0, sideRailDist: Infinity },
  ];
  const armFloorHeights = [0.0425, 0.044, 0.0525, 0.0572, 0.075];
  const archHeights = [0.015, 0.028, 0.068];
  const reachDists = [0.16, 0.32, 0.52];

  for (const cfg of postures) {
    for (const armFloorY of armFloorHeights) {
      for (const archHeight of archHeights) {
        for (const reachDist of reachDists) {
          const wrist = new THREE.Vector3(-0.082, Math.max(0.028, archHeight + 0.008), -0.072);
          const arm = solveBentArmIK({
            wrist,
            posture: cfg.posture,
            railSide: cfg.railSide,
            sideRailDist: cfg.sideRailDist,
            archHeight,
            reachDist,
            armFloorY,
          });

          assert.ok(
            arm.elbow.y > armFloorY + 0.038,
            `${cfg.posture} floor=${armFloorY} h=${archHeight} reach=${reachDist}: expected elbow.y > ${armFloorY + 0.038}, got ${arm.elbow.y.toFixed(4)}`,
          );

          const elbowDeg = THREE.MathUtils.radToDeg(arm.elbowAngleRad);
          assert.ok(
            elbowDeg >= 95 && elbowDeg <= 155,
            `${cfg.posture} floor=${armFloorY}: expected bent elbow in [95°, 155°], got ${elbowDeg.toFixed(2)}°`,
          );

          const actualForearm = arm.wrist.distanceTo(arm.elbow);
          const actualUpper = arm.elbow.distanceTo(arm.shoulder);
          assert.ok(
            Math.abs(actualForearm - FOREARM_LEN) < 1e-3,
            `forearm length mismatch under armFloorY=${armFloorY}: got ${actualForearm}`,
          );
          assert.ok(
            Math.abs(actualUpper - UPPER_ARM_LEN) < 1e-3,
            `upper arm length mismatch under armFloorY=${armFloorY}: got ${actualUpper}`,
          );
        }
      }
    }
  }

  const solvedWithBallFloor = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    {
      posture: 'open',
      archHeight: 0.024,
      shaftRadius: 0.0053,
      railSide: 0,
      sideRailDist: Infinity,
      tension: 0,
      armFloorY: 0.0572,
    },
    EMPTY_FINGER_TAP_SAMPLE,
  );
  assert.ok(
    solvedWithBallFloor.arm.elbow.y > 0.0572 + 0.038,
    `solveHandSkeleton must lift elbow over Chinese 8-ball height, got y=${solvedWithBallFloor.arm.elbow.y.toFixed(4)}`,
  );
});

const RAD2DEG = 180 / Math.PI;

function relativeJointAnglesDeg(
  solved: SolvedHandPose,
  joint: HandJointName,
): { flex: number; splay: number; roll: number } {
  const parent = HAND_JOINT_PARENTS[joint];
  if (!parent) return { flex: 0, splay: 0, roll: 0 };
  const expected = solved.quaternions[parent].clone().multiply(DEFAULT_LEFT_HAND_REST_RIG.localQuats[joint]);
  const deltaQ = expected.invert().multiply(solved.quaternions[joint]);
  const eu = new THREE.Euler().setFromQuaternion(deltaQ, 'YXZ');
  let x = eu.x;
  let y = eu.y;
  let z = eu.z;
  if (Math.abs(Math.abs(y) - Math.PI) < 0.05 && Math.abs(Math.abs(z) - Math.PI) < 0.05) {
    x = x >= 0 ? Math.PI - x : -Math.PI - x;
    y = 0;
    z = 0;
  }
  return { flex: x * RAD2DEG, splay: y * RAD2DEG, roll: z * RAD2DEG };
}

function segmentToShaftAxisDist(a: THREE.Vector3, b: THREE.Vector3, shaftCenterY: number): number {
  const ay = a.y - shaftCenterY;
  const az = a.z;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const lenSq = dy * dy + dz * dz;
  const t = lenSq > 1e-10 ? THREE.MathUtils.clamp(-(ay * dy + az * dz) / lenSq, 0, 1) : 0;
  return Math.hypot(ay + dy * t, az + dz * t);
}

function segmentToSegmentDist(a0: THREE.Vector3, a1: THREE.Vector3, b0: THREE.Vector3, b1: THREE.Vector3): number {
  const u = a1.clone().sub(a0);
  const v = b1.clone().sub(b0);
  const w = a0.clone().sub(b0);
  const a = u.dot(u);
  const b = u.dot(v);
  const c = v.dot(v);
  const d = u.dot(w);
  const e = v.dot(w);
  const D = a * c - b * b;
  let sN: number;
  let sD = D;
  let tN: number;
  let tD = D;
  if (D < 1e-10) {
    sN = 0;
    sD = 1;
    tN = e;
    tD = c;
  } else {
    sN = b * e - c * d;
    tN = a * e - b * d;
    if (sN < 0) {
      sN = 0;
      tN = e;
      tD = c;
    } else if (sN > sD) {
      sN = sD;
      tN = e + b;
      tD = c;
    }
  }
  if (tN < 0) {
    tN = 0;
    if (-d < 0) sN = 0;
    else if (-d > a) sN = sD;
    else {
      sN = -d;
      sD = a;
    }
  } else if (tN > tD) {
    tN = tD;
    if (-d + b < 0) sN = 0;
    else if (-d + b > a) sN = sD;
    else {
      sN = -d + b;
      sD = a;
    }
  }
  const sc = Math.abs(sN) < 1e-10 ? 0 : sN / sD;
  const tc = Math.abs(tN) < 1e-10 ? 0 : tN / tD;
  return w.addScaledVector(u, sc).addScaledVector(v, -tc).length();
}

function assertPoseAnatomicalROM(solved: SolvedHandPose, label: string): void {
  for (const f of NON_THUMB_FINGERS) {
    const mcp = relativeJointAnglesDeg(solved, `${f}-finger-phalanx-proximal` as HandJointName);
    const pip = relativeJointAnglesDeg(solved, `${f}-finger-phalanx-intermediate` as HandJointName);
    const dip = relativeJointAnglesDeg(solved, `${f}-finger-phalanx-distal` as HandJointName);

    assert.ok(mcp.flex >= -88 && mcp.flex <= 15.5, `${label} ${f}.MCP.flex out of ROM: ${mcp.flex.toFixed(1)}°`);
    assert.ok(Math.abs(mcp.splay) <= 20.5, `${label} ${f}.MCP.splay out of ROM: ${mcp.splay.toFixed(1)}°`);
    assert.ok(Math.abs(mcp.roll) <= 2.5, `${label} ${f}.MCP.roll must stay near zero: ${mcp.roll.toFixed(1)}°`);

    assert.ok(pip.flex >= -96 && pip.flex <= 1.5, `${label} ${f}.PIP.flex out of ROM: ${pip.flex.toFixed(1)}°`);
    assert.ok(
      Math.abs(pip.splay) <= 1.5 && Math.abs(pip.roll) <= 1.5,
      `${label} ${f}.PIP must be 1-DOF hinge, got splay=${pip.splay.toFixed(1)}° roll=${pip.roll.toFixed(1)}°`,
    );

    assert.ok(dip.flex >= -75 && dip.flex <= 12, `${label} ${f}.DIP.flex out of ROM: ${dip.flex.toFixed(1)}°`);
    assert.ok(
      Math.abs(dip.splay) <= 1.5 && Math.abs(dip.roll) <= 1.5,
      `${label} ${f}.DIP must be 1-DOF hinge, got splay=${dip.splay.toFixed(1)}° roll=${dip.roll.toFixed(1)}°`,
    );

    const couplingErr = Math.abs(dip.flex - pip.flex * PIP_DIP_COUPLING);
    assert.ok(
      couplingErr <= 14.0,
      `${label} ${f} PIP-DIP coupling mismatch too large: pip=${pip.flex.toFixed(1)}° dip=${dip.flex.toFixed(1)}° err=${couplingErr.toFixed(1)}°`,
    );
  }

  const thMcp = relativeJointAnglesDeg(solved, 'thumb-phalanx-proximal');
  const thIp = relativeJointAnglesDeg(solved, 'thumb-phalanx-distal');
  assert.ok(thMcp.flex >= -62 && thMcp.flex <= 16, `${label} thumb.MCP.flex out of ROM: ${thMcp.flex.toFixed(1)}°`);
  assert.ok(
    Math.abs(thMcp.splay) <= 10.5 && Math.abs(thMcp.roll) <= 3.0,
    `${label} thumb.MCP splay/roll out of ROM: splay=${thMcp.splay.toFixed(1)}° roll=${thMcp.roll.toFixed(1)}°`,
  );
  assert.ok(thIp.flex >= -75 && thIp.flex <= 20, `${label} thumb.IP.flex out of ROM: ${thIp.flex.toFixed(1)}°`);
  assert.ok(
    Math.abs(thIp.splay) <= 1.5 && Math.abs(thIp.roll) <= 1.5,
    `${label} thumb.IP must be 1-DOF hinge, got splay=${thIp.splay.toFixed(1)}° roll=${thIp.roll.toFixed(1)}°`,
  );
}

test('anatomical ROM limits and PIP-DIP coupling hold across all postures, gestures, and tap peaks', () => {
  const cases: readonly { label: string; input: HandSolveInput }[] = [
    {
      label: 'open-low',
      input: {
        posture: 'open',
        archHeight: 0.018,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'open-mid',
      input: {
        posture: 'open',
        archHeight: 0.026,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'closed-loop',
      input: {
        posture: 'open',
        archHeight: 0.026,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'closed-loop',
      },
    },
    {
      label: 'master-arch',
      input: {
        posture: 'open',
        archHeight: 0.026,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'master-arch',
      },
    },
    {
      label: 'elevated-72',
      input: {
        posture: 'elevated',
        archHeight: 0.072,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'elevated-81',
      input: {
        posture: 'elevated',
        archHeight: 0.081,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'rail-over',
      input: {
        posture: 'rail-over',
        archHeight: 0.02,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'rail-frozen-22',
      input: {
        posture: 'rail-frozen',
        archHeight: 0.022,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'rail-frozen-53',
      input: {
        posture: 'rail-frozen',
        archHeight: 0.053,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'rail-side-L',
      input: {
        posture: 'rail-side',
        archHeight: 0.026,
        shaftRadius: 0.0053,
        railSide: -1,
        sideRailDist: 0.045,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'rail-side-R',
      input: {
        posture: 'rail-side',
        archHeight: 0.026,
        shaftRadius: 0.0053,
        railSide: 1,
        sideRailDist: 0.038,
        tension: 0,
        gesture: 'classic-open',
      },
    },
  ];

  for (const c of cases) {
    const solved = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, c.input, EMPTY_FINGER_TAP_SAMPLE);
    assertPoseAnatomicalROM(solved, c.label);
  }

  const tapInput: HandSolveInput = {
    posture: 'open',
    archHeight: 0.026,
    shaftRadius: 0.0053,
    railSide: 0,
    sideRailDist: Infinity,
    tension: 0,
    gesture: 'rhythm-tap',
  };
  const basePose = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, tapInput, EMPTY_FINGER_TAP_SAMPLE);
  const motion = new FingerTapMotion();
  let peakIdxLift = 0;
  let midLiftAtPeak = 0;
  for (let i = 0; i < 180; i++) {
    const sample = motion.step(1 / 60, {
      active: true,
      posture: 'open',
      accessory: 'none',
      tension: 0,
      gesture: 'rhythm-tap',
    });
    const posed = applyTapOverlayToPose(DEFAULT_LEFT_HAND_REST_RIG, basePose, tapInput, sample);
    if (i % 6 === 0) assertPoseAnatomicalROM(posed, `rhythm-tap@${i}`);
    const idxLift = posed.positions['index-finger-tip'].y - basePose.positions['index-finger-tip'].y;
    const midLift = posed.positions['middle-finger-tip'].y - basePose.positions['middle-finger-tip'].y;
    if (idxLift > peakIdxLift) {
      peakIdxLift = idxLift;
      midLiftAtPeak = midLift;
    }
  }

  assert.ok(
    peakIdxLift > 0.008,
    `rhythm-tap must produce visible index lift, got ${(peakIdxLift * 1000).toFixed(2)}mm`,
  );
  const enslavingRatio = midLiftAtPeak / peakIdxLift;
  assert.ok(
    enslavingRatio >= 0.08 && enslavingRatio <= 0.65,
    `middle finger enslaving ratio must stay biomechanical [8%, 65%], got ${(enslavingRatio * 100).toFixed(1)}%`,
  );
});

test('contact regression: open V-groove gap, closed-loop < 5mm closure, zero inter-finger penetration, and grounded elevated tripod', () => {
  const sr = 0.0053;
  const openCases: readonly { label: string; input: HandSolveInput }[] = [
    {
      label: 'open-low',
      input: {
        posture: 'open',
        archHeight: 0.018,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'open-mid',
      input: {
        posture: 'open',
        archHeight: 0.026,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'master-arch',
      input: {
        posture: 'open',
        archHeight: 0.026,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'master-arch',
      },
    },
    {
      label: 'rail-over',
      input: {
        posture: 'rail-over',
        archHeight: 0.02,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'rail-side-R',
      input: {
        posture: 'rail-side',
        archHeight: 0.026,
        shaftRadius: sr,
        railSide: 1,
        sideRailDist: 0.038,
        tension: 0,
        gesture: 'classic-open',
      },
    },
  ];

  for (const c of openCases) {
    const s = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, c.input, EMPTY_FINGER_TAP_SAMPLE);
    const shaftY = c.input.archHeight + sr;
    const idxGapMm =
      (segmentToShaftAxisDist(
        s.positions['index-finger-phalanx-proximal'],
        s.positions['index-finger-phalanx-intermediate'],
        shaftY,
      ) -
        sr -
        0.0085) *
      1000;
    const thGapMm =
      (segmentToShaftAxisDist(s.positions['thumb-phalanx-proximal'], s.positions['thumb-tip'], shaftY) - sr - 0.0092) *
      1000;
    assert.ok(
      idxGapMm >= -1.5 && idxGapMm <= 5.0,
      `${c.label} V-groove index gap out of bounds: ${idxGapMm.toFixed(2)}mm`,
    );
    assert.ok(
      thGapMm >= -1.5 && thGapMm <= 5.0,
      `${c.label} V-groove thumb gap out of bounds: ${thGapMm.toFixed(2)}mm`,
    );
  }

  const loopCases: readonly { label: string; input: HandSolveInput }[] = [
    {
      label: 'closed-loop',
      input: {
        posture: 'open',
        archHeight: 0.026,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'closed-loop',
      },
    },
    {
      label: 'rail-frozen-22',
      input: {
        posture: 'rail-frozen',
        archHeight: 0.022,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'rail-frozen-53',
      input: {
        posture: 'rail-frozen',
        archHeight: 0.053,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
  ];

  for (const c of loopCases) {
    const s = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, c.input, EMPTY_FINGER_TAP_SAMPLE);
    const idxPad = new THREE.Vector3(0, -0.0062, -0.0175)
      .applyQuaternion(s.quaternions['index-finger-phalanx-distal'])
      .add(s.positions['index-finger-phalanx-distal']);
    const thPad = new THREE.Vector3(0, -0.0072, -0.0155)
      .applyQuaternion(s.quaternions['thumb-phalanx-distal'])
      .add(s.positions['thumb-phalanx-distal']);
    const gapMm =
      Math.min(idxPad.distanceTo(thPad), s.positions['index-finger-tip'].distanceTo(s.positions['thumb-tip'])) * 1000;
    assert.ok(gapMm < 5.0, `${c.label} closed-loop clasp gap must be < 5mm, got ${gapMm.toFixed(2)}mm`);

    const shaftTopY = c.input.archHeight + sr * 2;
    assert.ok(
      s.positions['index-finger-phalanx-intermediate'].y > shaftTopY + 0.004,
      `${c.label} index PIP must arch cleanly above cue shaft top (${(shaftTopY * 1000).toFixed(1)}mm), got ${(s.positions['index-finger-phalanx-intermediate'].y * 1000).toFixed(1)}mm`,
    );
  }

  const allCases: readonly { label: string; input: HandSolveInput }[] = [
    ...openCases,
    ...loopCases,
    {
      label: 'elevated-72',
      input: {
        posture: 'elevated',
        archHeight: 0.072,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'elevated-81',
      input: {
        posture: 'elevated',
        archHeight: 0.081,
        shaftRadius: sr,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'classic-open',
      },
    },
    {
      label: 'rail-side-L',
      input: {
        posture: 'rail-side',
        archHeight: 0.026,
        shaftRadius: sr,
        railSide: -1,
        sideRailDist: 0.045,
        tension: 0,
        gesture: 'classic-open',
      },
    },
  ];

  for (const c of allCases) {
    const s = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, c.input, EMPTY_FINGER_TAP_SAMPLE);
    const caps = [
      {
        f: 'index',
        a: s.positions['index-finger-phalanx-intermediate'],
        b: s.positions['index-finger-phalanx-distal'],
        r: 0.0068,
      },
      { f: 'index', a: s.positions['index-finger-phalanx-distal'], b: s.positions['index-finger-tip'], r: 0.006 },
      {
        f: 'middle',
        a: s.positions['middle-finger-phalanx-intermediate'],
        b: s.positions['middle-finger-phalanx-distal'],
        r: 0.007,
      },
      { f: 'middle', a: s.positions['middle-finger-phalanx-distal'], b: s.positions['middle-finger-tip'], r: 0.0062 },
      {
        f: 'ring',
        a: s.positions['ring-finger-phalanx-intermediate'],
        b: s.positions['ring-finger-phalanx-distal'],
        r: 0.0065,
      },
      { f: 'ring', a: s.positions['ring-finger-phalanx-distal'], b: s.positions['ring-finger-tip'], r: 0.0058 },
      {
        f: 'pinky',
        a: s.positions['pinky-finger-phalanx-intermediate'],
        b: s.positions['pinky-finger-phalanx-distal'],
        r: 0.0058,
      },
      { f: 'pinky', a: s.positions['pinky-finger-phalanx-distal'], b: s.positions['pinky-finger-tip'], r: 0.0052 },
    ];
    for (let i = 0; i < caps.length; i++) {
      for (let j = i + 1; j < caps.length; j++) {
        if (caps[i].f === caps[j].f) continue;
        const clearMm =
          (segmentToSegmentDist(caps[i].a, caps[i].b, caps[j].a, caps[j].b) - (caps[i].r + caps[j].r)) * 1000;
        assert.ok(
          clearMm >= 0,
          `${c.label} inter-finger self-penetration between ${caps[i].f} and ${caps[j].f}: ${clearMm.toFixed(2)}mm`,
        );
      }
    }

    if (c.input.posture === 'elevated') {
      for (const f of NON_THUMB_FINGERS) {
        const tipY = s.positions[`${f}-finger-tip` as HandJointName].y;
        assert.ok(
          tipY >= 0 && tipY < 0.015,
          `${c.label} ${f} tip must stay planted on baize, got y=${(tipY * 1000).toFixed(1)}mm`,
        );
      }
    }
  }
});

test('rail-side-left sweep has no height discontinuity and HandPoseInertializer transitions smoothly without snapping', () => {
  let maxStepJumpMm = 0;
  let prevPose: SolvedHandPose | null = null;
  for (let d = 0.026; d <= 0.104; d += 0.001) {
    const cur = solveHandSkeleton(
      DEFAULT_LEFT_HAND_REST_RIG,
      { posture: 'rail-side', archHeight: 0.026, shaftRadius: 0.0053, railSide: -1, sideRailDist: d, tension: 0 },
      EMPTY_FINGER_TAP_SAMPLE,
    );
    if (prevPose) {
      for (const f of NON_THUMB_FINGERS) {
        const k = `${f}-finger-tip` as HandJointName;
        const jumpMm = Math.abs(cur.positions[k].y - prevPose.positions[k].y) * 1000;
        if (jumpMm > maxStepJumpMm) maxStepJumpMm = jumpMm;
      }
    }
    prevPose = cur;
  }
  assert.ok(
    maxStepJumpMm < 12.0,
    `rail-side-left 1mm sweep must stay continuous (< 12mm/step), got ${maxStepJumpMm.toFixed(2)}mm`,
  );

  const openInput: HandSolveInput = {
    posture: 'open',
    archHeight: 0.026,
    shaftRadius: 0.0053,
    railSide: 0,
    sideRailDist: Infinity,
    tension: 0,
    gesture: 'classic-open',
  };
  const loopInput: HandSolveInput = { ...openInput, gesture: 'closed-loop' };
  const elevInput: HandSolveInput = {
    posture: 'elevated',
    archHeight: 0.072,
    shaftRadius: 0.0053,
    railSide: 0,
    sideRailDist: Infinity,
    tension: 0,
    gesture: 'classic-open',
  };

  const openPose = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, openInput, EMPTY_FINGER_TAP_SAMPLE);
  const loopPose = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, loopInput, EMPTY_FINGER_TAP_SAMPLE);
  const elevPose = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, elevInput, EMPTY_FINGER_TAP_SAMPLE);

  const inertializer = new HandPoseInertializer();
  const initial = inertializer.setTarget(openPose, openInput, true);
  assert.ok(initial.positions['index-finger-tip'].distanceTo(openPose.positions['index-finger-tip']) < 1e-6);

  const onSwitch = inertializer.setTarget(loopPose, loopInput, false);
  const switchJumpMm = onSwitch.positions['index-finger-tip'].distanceTo(openPose.positions['index-finger-tip']) * 1000;
  assert.ok(switchJumpMm < 0.5, `posture switch must not teleport on frame 0, got ${switchJumpMm.toFixed(3)}mm`);

  let cur = onSwitch;
  let maxFrameStepMm = 0;
  for (let i = 0; i < 30; i++) {
    const next = inertializer.step(1 / 60)!;
    const stepMm = next.positions['index-finger-tip'].distanceTo(cur.positions['index-finger-tip']) * 1000;
    if (stepMm > maxFrameStepMm) maxFrameStepMm = stepMm;
    cur = next;
  }
  const finalErrMm = cur.positions['index-finger-tip'].distanceTo(loopPose.positions['index-finger-tip']) * 1000;
  assert.ok(
    maxFrameStepMm < 14.0,
    `inertializer per-frame velocity must stay smooth, got ${maxFrameStepMm.toFixed(2)}mm/frame`,
  );
  assert.ok(finalErrMm < 1.5, `inertializer must converge within 0.5s, remaining err=${finalErrMm.toFixed(2)}mm`);

  const onElevSwitch = inertializer.setTarget(elevPose, elevInput, false);
  assert.ok(
    onElevSwitch.positions['wrist'].distanceTo(cur.positions['wrist']) < 1e-4,
    'second posture switch must preserve continuity from current pose',
  );
  for (let i = 0; i < 35; i++) cur = inertializer.step(1 / 60)!;
  assert.ok(
    cur.positions['wrist'].distanceTo(elevPose.positions['wrist']) * 1000 < 1.5,
    'second posture switch must converge smoothly to elevated target',
  );

  const preWorldWristY = cur.positions['wrist'].y;
  const surfaceStepY = 0.0365;
  inertializer.compensateRootShiftY(surfaceStepY);
  const railOverInput: HandSolveInput = {
    posture: 'rail-over',
    archHeight: 0.02,
    shaftRadius: 0.0053,
    railSide: 0,
    sideRailDist: Infinity,
    tension: 0,
    gesture: 'classic-open',
  };
  const railOverPose = solveHandSkeleton(DEFAULT_LEFT_HAND_REST_RIG, railOverInput, EMPTY_FINGER_TAP_SAMPLE);
  const afterStep = inertializer.setTarget(railOverPose, railOverInput, false);
  const postWorldWristY = surfaceStepY + afterStep.positions['wrist'].y;
  assert.ok(
    Math.abs(postWorldWristY - preWorldWristY) * 1000 < 0.5,
    `root surfaceY step must not spike world wrist Y, got delta=${(Math.abs(postWorldWristY - preWorldWristY) * 1000).toFixed(3)}mm`,
  );
});
