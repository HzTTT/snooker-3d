import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { TABLE_SPECS } from '../shared/variants.ts';
import type { ResolvedSeatMotion } from '../src/game/avatarMotion.ts';
import { StrokeMotion } from '../src/game/stroke.ts';
import { AVATAR_DIMENSIONS, solveAvatarKinematics } from '../src/render/avatarKinematics.ts';
import { SaccadicGazeController } from '../src/render/facialGaze.ts';

function makeAimMotion(overrides: Partial<ResolvedSeatMotion> = {}): ResolvedSeatMotion {
  return {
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
    ...overrides,
  };
}

test('StrokeMotion implements apex pause, dynamic Moving Hold, Quiet-Eye lock, and staggered overlapping stand-up', () => {
  const stroke = new StrokeMotion({ speed: 2.6, startPull: 0.02, alreadyDrawn: false });
  assert.ok(stroke.apexPauseDuration >= 0.06, `expected distinct apex pause >= 60ms, got ${stroke.apexPauseDuration}`);

  let sawApexPause = false;
  let sawMovingHold = false;
  let sawStaggerOrder = false;
  let apexQuietEye = false;
  let impactCount = 0;

  for (let i = 0; i < 120; i++) {
    const f = stroke.step(1 / 60);
    if (f.impactTriggered) impactCount++;
    if (f.subPhase === 'apexPause') {
      sawApexPause = true;
      apexQuietEye = f.quietEyeLock;
    }
    if (f.subPhase === 'movingHold') {
      sawMovingHold = true;
    }
    if (f.stage === 'recover' && f.standUpCueLead > 0.25 && f.standUpHeadLag < 0.85) {
      assert.ok(
        f.standUpCueLead >= f.standUpChestLead &&
          f.standUpChestLead >= f.standUpHipLead &&
          f.standUpHipLead >= f.standUpHeadLag,
        `stagger order broken: cue=${f.standUpCueLead.toFixed(3)} chest=${f.standUpChestLead.toFixed(3)} hip=${f.standUpHipLead.toFixed(3)} head=${f.standUpHeadLag.toFixed(3)}`,
      );
      sawStaggerOrder = true;
    }
    if (f.done) break;
  }

  assert.equal(impactCount, 1);
  assert.equal(sawApexPause, true, 'must exhibit backswing apexPause');
  assert.equal(apexQuietEye, true, 'quietEyeLock must stay active through apexPause');
  assert.equal(sawMovingHold, true, 'must exhibit post-follow-through Moving Hold');
  assert.equal(sawStaggerOrder, true, 'must exhibit staggered overlapping recover leads');
});

test('Right-arm fixed-axis pendulum solver keeps elbow in vertical cue plane with zero hip/foot slide across full stroke', () => {
  const spec = TABLE_SPECS.snooker12;
  const pulls = [0.34, 0.2, 0.08, 0, -0.08, -0.18];
  const basePose = solveAvatarKinematics(makeAimMotion({ activity: 'stroking', pull: 0 }), spec);
  const baseElbowZ = basePose.boneWorldPos.rightLowerArm.z;

  for (const pull of pulls) {
    const p = solveAvatarKinematics(makeAimMotion({ activity: 'stroking', pull }), spec);
    const upperLen = p.boneWorldPos.rightUpperArm.distanceTo(p.boneWorldPos.rightLowerArm);
    const foreLen = p.boneWorldPos.rightLowerArm.distanceTo(p.boneWorldPos.rightHand);
    assert.ok(Math.abs(upperLen - AVATAR_DIMENSIONS.upperArmLen) < 1e-4, `upper arm length drifted: ${upperLen}`);
    assert.ok(Math.abs(foreLen - AVATAR_DIMENSIONS.forearmLen) < 1e-4, `forearm length drifted: ${foreLen}`);
    assert.ok(
      p.boneWorldPos.rightLowerArm.y > p.boneWorldPos.rightHand.y + 0.15,
      `elbow must stay above wrist at pull=${pull}`,
    );
    // Lateral Z wobble out of vertical cue plane stays tiny (< 16mm) across full 52cm stroke sweep
    const lateralDrift = Math.abs(p.boneWorldPos.rightLowerArm.z - baseElbowZ);
    assert.ok(lateralDrift < 0.016, `elbow drifted laterally ${(lateralDrift * 1000).toFixed(1)}mm at pull=${pull}`);
    assert.ok(p.boneWorldPos.hips.distanceTo(basePose.boneWorldPos.hips) < 1e-5, 'hips must not slide during pull');
    assert.ok(p.boneWorldPos.leftFoot.distanceTo(basePose.boneWorldPos.leftFoot) < 1e-5, 'left foot must not slide');
    assert.ok(p.boneWorldPos.rightFoot.distanceTo(basePose.boneWorldPos.rightFoot) < 1e-5, 'right foot must not slide');
  }
});

test('SaccadicGazeController alternates cueBall <-> objectBall saccades with eye-before-head lead and enforces Quiet-Eye lock', () => {
  const ctrl = new SaccadicGazeController(2);
  const cueBall: readonly [number, number, number] = [-1.35, 0.026, 0];
  const objBall: readonly [number, number, number] = [0.45, 0.026, 0.12];
  const worldFocus: readonly [number, number, number] = [0, 0.026, 0];

  const seenModes = new Set<string>();
  let sawEyeLeadingHead = false;
  let sawBlinkInAim = false;

  for (let i = 0; i < 300; i++) {
    const out = ctrl.stepPlayer({
      dt: 1 / 60,
      activity: 'aiming',
      cueBallPos: cueBall,
      objectBallPos: objBall,
      worldFocusPos: worldFocus,
      quietEyeLock: false,
      emote: null,
      emoteWeight: 0,
    });
    seenModes.add(out.fixationMode);
    if (out.expressions.blink > 0.2) sawBlinkInAim = true;
    const activeTarget =
      out.fixationMode === 'objectBall' ? new THREE.Vector3(...objBall) : new THREE.Vector3(...cueBall);
    if (out.eyeTarget.distanceTo(activeTarget) + 0.08 < out.headTarget.distanceTo(activeTarget)) {
      sawEyeLeadingHead = true;
    }
  }

  assert.ok(
    seenModes.has('cueBall') && seenModes.has('objectBall'),
    `expected cueBall & objectBall saccades, got ${[...seenModes]}`,
  );
  assert.equal(sawEyeLeadingHead, true, 'eyes must snap ahead of head during saccades');
  assert.equal(sawBlinkInAim, true, 'spontaneous blinking must occur during extended aiming');

  // Quiet-Eye lock during delivery: zero blinking, locked to objectBall, focused brow/cheek squint
  for (let i = 0; i < 60; i++) {
    const out = ctrl.stepPlayer({
      dt: 1 / 60,
      activity: 'stroking',
      cueBallPos: cueBall,
      objectBallPos: objBall,
      worldFocusPos: worldFocus,
      quietEyeLock: true,
      emote: null,
      emoteWeight: 0,
    });
    assert.equal(out.fixationMode, 'quietEye');
    assert.equal(out.quietEyeActive, true);
    assert.equal(out.expressions.blink, 0, 'blinking must be suppressed during Quiet-Eye delivery');
    assert.ok(out.expressions.browDown >= 0.3 && out.expressions.cheekSquint >= 0.25);
  }
});
