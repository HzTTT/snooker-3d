import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import type { HandGestureId } from '../shared/progression.ts';
import type { BridgePosture } from '../src/game/bridge.ts';
import {
  DEFAULT_LEFT_HAND_REST_RIG,
  EMPTY_FINGER_TAP_SAMPLE,
  FINGER_IDS,
  FOREARM_LEN,
  FingerTapMotion,
  HAND_JOINT_NAMES,
  SIDE_RAIL_LEDGE_H,
  UPPER_ARM_LEN,
  solveBentArmIK,
  solveHandSkeleton,
} from '../src/render/handKinematics.ts';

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
        const wrist = new THREE.Vector3(-0.086, Math.max(0.030, archHeight + 0.010), -0.075);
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

        assert.ok(
          arm.elbow.y > 0.025,
          `${c.posture} elbow dipped too low: y=${arm.elbow.y}`,
        );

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
  assert.ok(peakMcpFlex > 0.10, `expected finger extension > 0.10 rad during tap, got ${peakMcpFlex.toFixed(4)}`);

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

test('FingerTapMotion keeps index locked on rail-frozen and index+middle locked on cigarette while animating outer fingers', () => {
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
    frozenOuterPeak > 0.10,
    `expected outer fingers to animate on rail-frozen, got peak ${frozenOuterPeak.toFixed(4)}`,
  );

  const cigMotion = new FingerTapMotion();
  let cigOuterPeak = 0;
  for (let i = 0; i < 240; i++) {
    const sample = cigMotion.step(dt, {
      active: true,
      posture: 'open',
      accessory: 'cigarette',
      tension: 0,
    });
    assert.equal(sample.fingers.index.mcpFlex, 0, 'cigarette index mcpFlex must stay strictly 0');
    assert.equal(sample.fingers.middle.mcpFlex, 0, 'cigarette middle mcpFlex must stay strictly 0');
    cigOuterPeak = Math.max(cigOuterPeak, sample.fingers.ring.mcpFlex, sample.fingers.pinky.mcpFlex);
  }
  assert.ok(
    cigOuterPeak > 0.10,
    `expected outer fingers to animate with cigarette accessory, got peak ${cigOuterPeak.toFixed(4)}`,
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
    { label: 'rail-over', posture: 'rail-over', archHeight: 0.020, railSide: 0, sideRailDist: Infinity },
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
    assertFiniteVec3(solved.cigaretteFrame.position, `${cfg.label}.cigaretteFrame`);
    assertUnitQuat(solved.cigaretteFrame.quaternion, `${cfg.label}.cigaretteFrame`);
    for (const fingerId of FINGER_IDS) {
      assertFiniteVec3(solved.nailFrames[fingerId].position, `${cfg.label}.nail.${fingerId}`);
      assertUnitQuat(solved.nailFrames[fingerId].quaternion, `${cfg.label}.nail.${fingerId}`);
    }

    const groundedTips =
      cfg.posture === 'rail-frozen'
        ? (['middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'] as const)
        : (['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'] as const);
    for (const tip of groundedTips) {
      assert.ok(
        solved.positions[tip].y >= 0,
        `${cfg.label} ${tip} dipped below floor: y=${solved.positions[tip].y}`,
      );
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
    { label: 'rail-over', posture: 'rail-over', archHeight: 0.020, railSide: 0, sideRailDist: Infinity },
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
  const closedLoopWithCig = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    { ...baseInput, gesture: 'closed-loop', accessory: 'cigarette' },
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
    closedLoopWithCig.positions['index-finger-tip'].z < 0,
    `closed-loop with cigarette must stay in open-bridge non-looping pose, got z=${closedLoopWithCig.positions['index-finger-tip'].z}`,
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
