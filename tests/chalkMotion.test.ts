import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CANCEL_DURATION,
  ChalkMotion,
  ENTER_DURATION,
  FINISH_DURATION,
  RUB_DURATION,
} from '../src/game/chalkMotion.ts';
import type { ChalkFrame, ChalkStage } from '../src/game/chalkMotion.ts';

function runToIdle(motion: ChalkMotion, dt = 1 / 60, maxSteps = 300): { frames: ChalkFrame[]; elapsed: number } {
  const frames: ChalkFrame[] = [];
  let elapsed = 0;
  for (let i = 0; i < maxSteps; i++) {
    elapsed += dt;
    const frame = motion.step(dt);
    frames.push(frame);
    if (!frame.active) break;
  }
  return { frames, elapsed };
}

function uniqueStages(frames: ChalkFrame[]): ChalkStage[] {
  const stages: ChalkStage[] = [];
  for (const frame of frames) {
    if (stages[stages.length - 1] !== frame.stage) {
      stages.push(frame.stage);
    }
  }
  return stages;
}

test('ChalkMotion standard run visits all stages in ~0.82s and commits strictly once', () => {
  const motion = new ChalkMotion();
  assert.equal(motion.active, false);
  assert.equal(motion.stage, 'idle');
  assert.equal(motion.cancelable, false);
  assert.equal(motion.rubbing, false);
  assert.equal(motion.sweetSpot, false);
  assert.equal(motion.rhythmHit, false);

  const idleFrame = motion.step(1 / 60);
  assert.equal(idleFrame.stage, 'idle');
  assert.equal(idleFrame.active, false);
  assert.equal(idleFrame.commitDelta, 0);

  assert.equal(motion.start(), true);
  assert.equal(motion.active, true);
  assert.equal(motion.stage, 'enter');
  assert.equal(motion.cancelable, true);
  assert.equal(motion.rubbing, false);
  assert.equal(motion.start(), false, 'start() rejects while already in enter');

  const dt = 1 / 120;
  const { frames, elapsed } = runToIdle(motion, dt);
  const expectedTotal = ENTER_DURATION + RUB_DURATION + FINISH_DURATION;
  assert.ok(Math.abs(expectedTotal - 0.82) < 1e-9);
  assert.ok(Math.abs(elapsed - expectedTotal) <= dt + 1e-6, `expected ~0.82s, got ${elapsed}`);
  assert.deepEqual(uniqueStages(frames), ['enter', 'rubbing', 'finish', 'idle']);

  const swipeStarts = frames.filter((f) => f.justStartedSwipe);
  assert.equal(swipeStarts.length, 3);
  assert.deepEqual(
    swipeStarts.map((f) => f.swipeIndex),
    [0, 1, 2],
  );

  const finishTaps = frames.filter((f) => f.justFinishedTap);
  assert.equal(finishTaps.length, 1);
  assert.equal(finishTaps[0].stage, 'finish');

  const commits = frames.filter((f) => f.commitDelta > 0);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].commitDelta, 1);

  const enterFrames = frames.filter((f) => f.stage === 'enter');
  assert.ok(enterFrames.length > 0);
  for (let i = 1; i < enterFrames.length; i++) {
    assert.ok(enterFrames[i].blend > enterFrames[i - 1].blend);
  }

  const rubFrames = frames.filter((f) => f.stage === 'rubbing');
  assert.ok(rubFrames.every((f) => f.blend === 1));
  assert.ok(Math.max(...rubFrames.map((f) => f.swipeSpeed)) > 0.98);
  assert.ok(Math.min(...rubFrames.map((f) => f.swipeSpeed)) < 0.15);
  for (let i = 1; i < rubFrames.length; i++) {
    assert.ok(rubFrames[i].cueRoll > rubFrames[i - 1].cueRoll, 'cueRoll advances continuously');
  }

  const finishFrames = frames.filter((f) => f.stage === 'finish');
  assert.ok(finishFrames.length > 0);
  for (let i = 1; i < finishFrames.length; i++) {
    assert.ok(finishFrames[i].blend < finishFrames[i - 1].blend);
  }

  const postIdle = motion.step(1 / 60);
  assert.equal(postIdle.stage, 'idle');
  assert.equal(postIdle.active, false);
  assert.equal(postIdle.blend, 0);
  assert.equal(postIdle.commitDelta, 0);
});

test('ChalkMotion cancel() returns proportional credit mid-rub, 0 during enter, and never double-commits', () => {
  const early = new ChalkMotion();
  early.start();
  const enterFrame = early.step(ENTER_DURATION * 0.5);
  assert.equal(enterFrame.stage, 'enter');
  assert.equal(early.cancelable, true);
  assert.equal(early.rubbing, false);
  assert.ok(enterFrame.blend > 0 && enterFrame.blend < 1);

  const enterCredit = early.cancel();
  assert.equal(enterCredit, 0);
  assert.equal(early.stage, 'cancel');
  assert.equal(early.cancelable, false);
  assert.equal(early.rubbing, false);
  assert.equal(early.cancel(), 0, 'repeated cancel returns 0');

  const earlyCancelRun = runToIdle(early, 1 / 120);
  assert.deepEqual(uniqueStages(earlyCancelRun.frames), ['cancel', 'idle']);
  assert.ok(earlyCancelRun.frames.every((f) => f.commitDelta === 0));
  assert.ok(earlyCancelRun.elapsed <= CANCEL_DURATION + 1 / 120 + 1e-6);

  const mid = new ChalkMotion();
  mid.start();
  mid.step(ENTER_DURATION + RUB_DURATION * 0.5);
  assert.equal(mid.stage, 'rubbing');
  assert.equal(mid.cancelable, true);
  assert.equal(mid.rubbing, true);
  assert.equal(mid.start(), false, 'start() rejects while rubbing');

  const credit = mid.cancel();
  assert.ok(credit > 0.45 && credit < 0.55, `expected ~0.5 credit, got ${credit}`);
  assert.equal(mid.stage, 'cancel');
  assert.equal(mid.cancelable, false);
  assert.equal(mid.rubbing, false);

  const cancelRun = runToIdle(mid, 1 / 120);
  assert.deepEqual(uniqueStages(cancelRun.frames), ['cancel', 'idle']);
  const cancelFrames = cancelRun.frames.filter((f) => f.stage === 'cancel');
  assert.ok(cancelFrames.length > 2);
  for (let i = 1; i < cancelFrames.length; i++) {
    assert.ok(cancelFrames[i].blend < cancelFrames[i - 1].blend, 'blend decays smoothly to 0');
  }
  assert.equal(cancelRun.frames[cancelRun.frames.length - 1].blend, 0);
  assert.ok(cancelRun.frames.every((f) => f.commitDelta === 0));

  const tinyRub = new ChalkMotion();
  tinyRub.start();
  tinyRub.step(ENTER_DURATION + RUB_DURATION * 0.08);
  assert.equal(tinyRub.stage, 'rubbing');
  assert.equal(tinyRub.cancel(), 0, 'cancel at rubPhase <= 0.12 yields 0 credit');

  assert.equal(tinyRub.start(), true, 'can restart immediately from cancel stage');
  assert.equal(tinyRub.stage, 'enter');
  tinyRub.stopImmediate();
  assert.equal(tinyRub.stage, 'idle');
  assert.equal(tinyRub.active, false);
  assert.equal(tinyRub.step(1 / 60).commitDelta, 0);
});

test('ChalkMotion triggerRhythm() accelerates in sweet spot and has no penalty outside sweet spot', () => {
  const dt = 1 / 120;

  const standard = new ChalkMotion();
  standard.start();
  const standardRun = runToIdle(standard, dt);

  const missed = new ChalkMotion();
  missed.start();
  let sawEarlyMiss = false;
  let sawLateMiss = false;
  let missedElapsed = 0;
  for (let i = 0; i < 300; i++) {
    missedElapsed += dt;
    const f = missed.step(dt);
    if (f.stage === 'enter') {
      assert.equal(missed.triggerRhythm(), false);
    } else if (f.stage === 'rubbing' && f.rubPhase < 0.25 && !sawEarlyMiss) {
      assert.equal(f.sweetSpot, false);
      assert.equal(missed.triggerRhythm(), false);
      sawEarlyMiss = true;
    } else if (f.stage === 'rubbing' && f.rubPhase > 0.78 && !sawLateMiss) {
      assert.equal(f.sweetSpot, false);
      assert.equal(missed.triggerRhythm(), false);
      sawLateMiss = true;
    }
    if (!f.active) break;
  }
  assert.equal(sawEarlyMiss, true);
  assert.equal(sawLateMiss, true);
  assert.equal(missed.rhythmHit, false);
  assert.ok(
    Math.abs(missedElapsed - standardRun.elapsed) < 1e-9,
    'miss outside sweet spot must incur zero delay/jam penalty',
  );

  const boosted = new ChalkMotion();
  boosted.start();
  const boostedFrames: ChalkFrame[] = [];
  let boostedElapsed = 0;
  let triggered = false;
  for (let i = 0; i < 300; i++) {
    boostedElapsed += dt;
    const f = boosted.step(dt);
    boostedFrames.push(f);
    if (!triggered && f.sweetSpot) {
      assert.equal(boosted.triggerRhythm(), true);
      assert.equal(boosted.rhythmHit, true);
      assert.equal(boosted.triggerRhythm(), false, 'second rhythm press is a no-op');
      triggered = true;
    }
    if (!f.active) break;
  }

  assert.equal(triggered, true);
  assert.ok(
    boostedElapsed < standardRun.elapsed - 0.1,
    `rhythm run (${boostedElapsed.toFixed(3)}s) must finish noticeably faster than standard (${standardRun.elapsed.toFixed(3)}s)`,
  );
  assert.equal(boostedFrames.filter((f) => f.justFinishedTap).length, 1);
  assert.equal(boostedFrames.filter((f) => f.commitDelta > 0).length, 1);
  assert.equal(boostedFrames.find((f) => f.commitDelta > 0)?.commitDelta, 1);
});

test('ChalkMotion scrub() advances rub progress, emits swipe boundaries, activates rhythm polish, and never overshoots or double-commits', () => {
  const motion = new ChalkMotion();
  assert.equal(motion.scrub(0.5), false, 'scrub rejected while idle');

  motion.start();
  motion.step(ENTER_DURATION * 0.5);
  assert.equal(motion.scrub(0.5), false, 'scrub rejected during enter');

  const enterRub = motion.step(ENTER_DURATION * 0.5 + 0.005);
  assert.equal(enterRub.stage, 'rubbing');
  assert.equal(motion.cancelable, true);
  assert.equal(motion.rubbing, true);
  assert.equal(motion.scrub(0), false);
  assert.equal(motion.scrub(Number.NaN), false);

  const beforePhase = enterRub.rubPhase;
  assert.equal(motion.scrub(1.0), true);
  const afterOne = motion.step(0);
  const deltaOne = afterOne.rubPhase - beforePhase;
  assert.ok(deltaOne > 0 && deltaOne <= 0.18 + 1e-9, `single scrub delta must be <= 0.18, got ${deltaOne}`);
  assert.equal(motion.rhythmHit, false, 'single scrub (0.18) stays below 0.22 cumulative threshold');

  assert.equal(motion.scrub(0.5), true);
  assert.equal(motion.rhythmHit, true, 'cumulative scrub >= 0.22 activates rhythm polish');

  for (let i = 0; i < 10; i++) {
    motion.scrub(1.0);
  }
  const peekedBeforeFinish = motion.peek();
  assert.equal(peekedBeforeFinish.stage, 'rubbing');
  assert.equal(peekedBeforeFinish.commitDelta, 0);
  assert.equal(peekedBeforeFinish.justStartedSwipe, false);
  assert.equal(peekedBeforeFinish.justFinishedTap, false);

  const frames: ChalkFrame[] = [];
  for (let i = 0; i < 60; i++) {
    const f = motion.step(1 / 60);
    assert.ok(f.rubPhase >= 0 && f.rubPhase <= 1);
    if (f.stage === 'finish') {
      assert.equal(motion.cancelable, false);
      assert.equal(motion.rubbing, false);
    }
    frames.push(f);
    if (!f.active) break;
  }

  assert.equal(frames[0].justStartedSwipe, true, 'scrubbing directly to >= 1 from swipe 0 must emit justStartedSwipe');
  assert.equal(frames[0].swipeIndex, 2);
  assert.equal(frames.filter((f) => f.justStartedSwipe).length, 1);
  const commits = frames.filter((f) => f.commitDelta > 0);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].commitDelta, 1);
  assert.equal(frames.filter((f) => f.justFinishedTap).length, 1);
  assert.equal(motion.stage, 'idle');
  assert.equal(motion.step(1 / 60).commitDelta, 0);

  const fromSwipeOne = new ChalkMotion();
  fromSwipeOne.start();
  fromSwipeOne.step(ENTER_DURATION + RUB_DURATION * 0.4);
  assert.equal(fromSwipeOne.stage, 'rubbing');
  assert.equal(fromSwipeOne.peek().swipeIndex, 1);
  for (let i = 0; i < 6; i++) {
    fromSwipeOne.scrub(1.0);
  }
  const finishStep = fromSwipeOne.step(1 / 60);
  assert.equal(finishStep.stage, 'finish');
  assert.equal(finishStep.justStartedSwipe, true, 'scrubbing directly to >= 1 from swipe 1 must emit justStartedSwipe');
  assert.equal(finishStep.swipeIndex, 2);
  assert.equal(finishStep.justFinishedTap, true);
  assert.equal(finishStep.commitDelta, 1);
});

test('ChalkMotion handles huge dt spikes cleanly without getting stuck or double-committing', () => {
  const fromStart = new ChalkMotion();
  fromStart.start();
  const jumped = fromStart.step(2.0);
  assert.equal(jumped.stage, 'idle');
  assert.equal(jumped.active, false);
  assert.equal(jumped.blend, 0);
  assert.equal(jumped.commitDelta, 1);
  assert.equal(jumped.justFinishedTap, true);

  const followUp = fromStart.step(1 / 60);
  assert.equal(followUp.stage, 'idle');
  assert.equal(followUp.active, false);
  assert.equal(followUp.commitDelta, 0);
  assert.equal(followUp.justFinishedTap, false);

  const fromMidRub = new ChalkMotion();
  fromMidRub.start();
  fromMidRub.step(ENTER_DURATION + RUB_DURATION * 0.4);
  assert.equal(fromMidRub.stage, 'rubbing');
  const midJump = fromMidRub.step(2.0);
  assert.equal(midJump.stage, 'idle');
  assert.equal(midJump.active, false);
  assert.equal(midJump.commitDelta, 1);
  assert.equal(fromMidRub.step(2.0).commitDelta, 0);
});
