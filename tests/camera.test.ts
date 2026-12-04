import assert from 'node:assert/strict';
import test from 'node:test';

import {
  normalizeWatchStance,
  resolveWatchReturnStance,
  resolveWatchStrokeStanceMode,
  resolveWatchStrokeStartMode,
  shouldStartStrokeFollow,
} from '../src/game/camera.ts';
import type { CameraMode } from '../src/game/camera.ts';
import type { WaitStance } from '../src/game/types.ts';

test('normalizeWatchStance maps table stances into valid non-hitting watch stances', () => {
  assert.equal(normalizeWatchStance('walk'), 'walk');
  assert.equal(normalizeWatchStance('overhead'), 'overhead');
  assert.equal(normalizeWatchStance('broadcast'), 'broadcast');
  assert.equal(normalizeWatchStance('down'), 'broadcast');
});

test('resolveWatchReturnStance preserves watch stance across opponent shots unless resetCamera is true', () => {
  assert.equal(resolveWatchReturnStance('walk', false), 'walk');
  assert.equal(resolveWatchReturnStance('overhead', false), 'overhead');
  assert.equal(resolveWatchReturnStance('broadcast', false), 'broadcast');

  assert.equal(resolveWatchReturnStance('walk', true), 'broadcast');
  assert.equal(resolveWatchReturnStance('overhead', true), 'broadcast');
  assert.equal(resolveWatchReturnStance('broadcast', true), 'broadcast');
});

test('resolveWatchStrokeStartMode keeps the active watch stance when another player starts a stroke', () => {
  assert.equal(resolveWatchStrokeStartMode('walk'), 'walk');
  assert.equal(resolveWatchStrokeStartMode('overhead'), 'overhead');
  assert.equal(resolveWatchStrokeStartMode('broadcast'), 'broadcast');
});

test('shouldStartStrokeFollow never hijacks walk or overhead when watching another player', () => {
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

  // Own shot / replay still transitions from down into follow, while overhead stays overhead
  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'down', isWatchingOther: false, watchStance: 'broadcast' }),
    true,
  );
  assert.equal(
    shouldStartStrokeFollow({ currentMode: 'overhead', isWatchingOther: false, watchStance: 'broadcast' }),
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
