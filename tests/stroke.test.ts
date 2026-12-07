import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FeatherMotion,
  SHIFT_PULL_REST_PULL,
  ShiftPullStroke,
  StrokeMotion,
} from '../src/game/stroke.ts';
import type { StrokeFrame, StrokeStage } from '../src/game/stroke.ts';

function runMotion(motion: StrokeMotion, dt = 1 / 60): StrokeFrame[] {
  const frames: StrokeFrame[] = [];
  for (let i = 0; i < 600; i++) {
    const frame = motion.step(dt);
    frames.push(frame);
    if (frame.done) break;
  }
  return frames;
}

function uniqueStages(frames: StrokeFrame[]): StrokeStage[] {
  const order: StrokeStage[] = [];
  for (const frame of frames) {
    if (order[order.length - 1] !== frame.stage) {
      order.push(frame.stage);
    }
  }
  return order;
}

test('StrokeMotion progresses through all stages for both pre-drawn and non-drawn shots', () => {
  const expected: StrokeStage[] = ['backswing', 'deliver', 'followThrough', 'recover', 'done'];

  const drawn = new StrokeMotion({ speed: 3.0, startPull: 0.28, alreadyDrawn: true });
  const drawnFrames = runMotion(drawn);
  assert.deepEqual(uniqueStages(drawnFrames), expected);
  assert.ok(drawnFrames[0].pull >= 0.28 - 1e-6);

  const undrawn = new StrokeMotion({ speed: 3.0, startPull: 0.02, alreadyDrawn: false });
  const undrawnFrames = runMotion(undrawn);
  assert.deepEqual(uniqueStages(undrawnFrames), expected);

  const drawnBackswingCount = drawnFrames.filter((f) => f.stage === 'backswing').length;
  const undrawnBackswingCount = undrawnFrames.filter((f) => f.stage === 'backswing').length;
  assert.ok(undrawnBackswingCount > drawnBackswingCount);

  const deliverFrames = undrawnFrames.filter((f) => f.stage === 'deliver');
  for (let i = 1; i < deliverFrames.length; i++) {
    assert.ok(deliverFrames[i].pull < deliverFrames[i - 1].pull, 'deliver pull must decrease toward impact');
  }

  const followFrames = undrawnFrames.filter((f) => f.stage === 'followThrough');
  assert.ok(followFrames.some((f) => f.pull < -0.05));
  assert.ok(Math.max(...followFrames.map((f) => f.tipDip)) > 0.005);
  assert.ok(Math.max(...followFrames.map((f) => f.tipDip)) <= 0.014 + 1e-6);

  const recoverFrames = undrawnFrames.filter((f) => f.stage === 'recover');
  assert.ok(recoverFrames.every((f) => f.cueVisible && f.handVisible));
  assert.ok(recoverFrames[recoverFrames.length - 1].cueLift > recoverFrames[0].cueLift);
  assert.ok(recoverFrames[recoverFrames.length - 1].handLift > recoverFrames[0].handLift);

  const last = undrawnFrames[undrawnFrames.length - 1];
  assert.equal(last.stage, 'done');
  assert.equal(last.done, true);
  assert.equal(last.cueVisible, false);
  assert.equal(last.handVisible, false);
  assert.equal(last.cameraCanFollow, true);
});

test('StrokeMotion triggers impact strictly once at 60fps and under huge lag spikes', () => {
  const normal = new StrokeMotion({ speed: 2.4, startPull: 0.02, alreadyDrawn: false });
  const frames = runMotion(normal, 1 / 60);
  const impacts = frames.filter((f) => f.impactTriggered);
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0].stage, 'followThrough');

  const impactIndex = frames.indexOf(impacts[0]);
  assert.equal(frames[impactIndex - 1].stage, 'deliver');

  const afterDone = normal.step(0.1);
  assert.equal(afterDone.impactTriggered, false);
  assert.equal(afterDone.done, true);

  const lagShot = new StrokeMotion({ speed: 4.5, startPull: 0.02, alreadyDrawn: false });
  const jumped = lagShot.step(2.0);
  assert.equal(jumped.impactTriggered, true);
  assert.equal(jumped.stage, 'done');
  assert.equal(jumped.done, true);
  assert.equal(jumped.cueVisible, false);
  assert.equal(jumped.handVisible, false);
  assert.equal(jumped.cameraCanFollow, true);

  const followUp = lagShot.step(0.016);
  assert.equal(followUp.impactTriggered, false);
});

test('StrokeMotion scales peakPull and follow-through depth with shot speed', () => {
  const soft = new StrokeMotion({ speed: 0.4, startPull: 0.02, alreadyDrawn: false });
  const hard = new StrokeMotion({ speed: 5.8, startPull: 0.02, alreadyDrawn: false });

  const softFrames = runMotion(soft);
  const hardFrames = runMotion(hard);

  const softMaxPull = Math.max(...softFrames.map((f) => f.pull));
  const hardMaxPull = Math.max(...hardFrames.map((f) => f.pull));
  const softMinPull = Math.min(...softFrames.map((f) => f.pull));
  const hardMinPull = Math.min(...hardFrames.map((f) => f.pull));

  assert.ok(hard.peakPull > soft.peakPull);
  assert.ok(hardMaxPull > softMaxPull + 0.15);
  assert.ok(hardMinPull < softMinPull - 0.05);
  assert.ok(softMinPull <= -0.08);
  assert.ok(hardMinPull <= -0.19);
});

test('StrokeMotion keeps camera down through impact and allows follow only after follow-through', () => {
  const motion = new StrokeMotion({ speed: 3.2, startPull: 0.22, alreadyDrawn: true });
  const frames = runMotion(motion, 1 / 120);

  const impactIndex = frames.findIndex((f) => f.impactTriggered);
  assert.ok(impactIndex > 0);

  for (let i = 0; i <= impactIndex; i++) {
    assert.equal(frames[i].cameraCanFollow, false, `camera must stay down at frame ${i}`);
  }

  const firstFollowIndex = frames.findIndex((f) => f.cameraCanFollow);
  assert.ok(firstFollowIndex > impactIndex);
  assert.equal(frames[firstFollowIndex].stage, 'followThrough');

  for (let i = firstFollowIndex; i < frames.length; i++) {
    assert.equal(frames[i].cameraCanFollow, true);
  }
});

test('FeatherMotion runs smooth sinusoidal practice strokes and stops cleanly', () => {
  const feather = new FeatherMotion();
  assert.equal(feather.active, false);
  assert.equal(feather.step(0.016), null);

  feather.start();
  assert.equal(feather.active, true);

  const pulls: number[] = [];
  let finishedPull: number | null = null;
  for (let i = 0; i < 120; i++) {
    const val = feather.step(1 / 60);
    if (val === null) break;
    if (!feather.active) {
      finishedPull = val;
      break;
    }
    pulls.push(val);
  }

  assert.equal(feather.active, false);
  assert.equal(finishedPull, 0.02);
  assert.equal(feather.step(1 / 60), null);

  assert.ok(pulls.length >= 50 && pulls.length <= 65);
  assert.ok(Math.min(...pulls) >= 0.015 - 1e-6);
  assert.ok(Math.max(...pulls) <= 0.135 + 1e-6);
  assert.ok(Math.max(...pulls) > 0.13);

  let peaks = 0;
  for (let i = 1; i < pulls.length - 1; i++) {
    if (pulls[i] > pulls[i - 1] && pulls[i] >= pulls[i + 1] && pulls[i] > 0.12) {
      peaks++;
    }
  }
  assert.equal(peaks, 2);

  feather.start();
  assert.equal(feather.active, true);
  const midPull = feather.step(0.2);
  assert.ok(midPull !== null && midPull > 0.05);
  feather.stop();
  assert.equal(feather.active, false);
  assert.equal(feather.step(0.016), null);
});

test('ShiftPullStroke arms with initial or deferred anchor, ratchets upward drift, and applies weighted tension', () => {
  const sp = new ShiftPullStroke();
  assert.equal(sp.active, false);
  assert.deepEqual(sp.release(), { shouldFire: false, frac: 0 });

  // Deferred anchor when pointer position is unknown on Shift press
  sp.begin(null, 800);
  assert.equal(sp.active, true);
  assert.equal(sp.inCancelZone, true);
  assert.equal(sp.hasChargedEver, false);
  sp.updatePointer(300, 800);
  assert.equal(sp.targetFracValue, 0);

  // Upward mouse drift before charging ratchets the anchor upward without dead slack
  sp.updatePointer(250, 800);
  assert.equal(sp.targetFracValue, 0);
  sp.updatePointer(386, 800); // deltaY = 136 out of 272px -> 0.5
  assert.ok(Math.abs(sp.targetFracValue - 0.5) < 1e-6);
  assert.equal(sp.hasChargedEver, true);
  assert.equal(sp.inCancelZone, false);

  // Weighted follow converges smoothly and emits 25% and 50% milestones once
  const milestones: number[] = [];
  for (let i = 0; i < 45; i++) {
    const f = sp.step(1 / 60);
    if (f.milestoneCrossed !== null) milestones.push(f.milestoneCrossed);
  }
  assert.deepEqual(milestones, [0.25, 0.5]);
  assert.ok(Math.abs(sp.frac - 0.5) < 1e-3);

  // Pushing back slightly then pulling forward again still behaves smoothly
  sp.updatePointer(340, 800);
  for (let i = 0; i < 20; i++) sp.step(1 / 60);
  sp.updatePointer(530, 800);
  const fullMilestones: number[] = [];
  for (let i = 0; i < 60; i++) {
    const f = sp.step(1 / 60);
    if (f.milestoneCrossed !== null) fullMilestones.push(f.milestoneCrossed);
  }
  assert.ok(fullMilestones.includes(0.75));
  assert.ok(fullMilestones.includes(1));
  assert.ok(Math.abs(sp.frac - 1) < 1e-3);

  const rel = sp.release();
  assert.equal(rel.shouldFire, true);
  assert.equal(rel.frac, 1);
  assert.equal(sp.active, false);
});

test('ShiftPullStroke clamps travel near viewport bottom and cancels cleanly in deadzone or pushback', () => {
  const sp = new ShiftPullStroke();

  // Near-bottom cursor (y=680 in 720px viewport) still reaches 100% within available space
  sp.begin(680, 720);
  sp.updatePointer(780, 720);
  assert.equal(sp.targetFracValue, 1);
  const fullRelease = sp.release();
  assert.equal(fullRelease.shouldFire, true);
  assert.equal(fullRelease.frac, 1);

  // Quick Shift tap with no pull cancels
  sp.begin(300, 800);
  assert.deepEqual(sp.release(), { shouldFire: false, frac: 0 });
  assert.equal(sp.active, false);

  // Pull back then push all the way back into cancel zone cancels on release
  sp.begin(300, 800);
  sp.updatePointer(450, 800);
  assert.equal(sp.hasChargedEver, true);
  assert.equal(sp.inCancelZone, false);
  sp.updatePointer(305, 800);
  assert.equal(sp.hasChargedEver, true);
  assert.equal(sp.inCancelZone, true);
  assert.deepEqual(sp.release(), { shouldFire: false, frac: 0 });

  // Explicit cancel resets state completely
  sp.begin(300, 800);
  sp.updatePointer(450, 800);
  sp.step(0.1);
  sp.cancel();
  assert.equal(sp.active, false);
  assert.equal(sp.frac, 0);
  assert.equal(sp.step(0.016).pull, SHIFT_PULL_REST_PULL);
});
