import assert from 'node:assert/strict';
import test from 'node:test';

import type { ShotCmd } from '../shared/match.ts';
import { newFrame } from '../shared/rules.ts';
import {
  DESYNC_DIAGNOSTICS_ENDPOINT,
  DesyncDiagnosticsTracker,
  MAX_DESYNC_REPORTS,
  summarizePreState,
} from '../src/game/app/diagnostics.ts';
import type { DesyncWirePayload } from '../src/game/app/diagnostics.ts';

function makeCmd(overrides: Partial<ShotCmd> = {}): ShotCmd {
  return {
    shot: {
      dx: 0.6,
      dz: -0.8,
      ec: 1,
      es: 0,
      oa: 0.004,
      ob: -0.006,
      speed: 2.35,
    },
    nominated: 0,
    cue: [0.12, -0.45],
    ...overrides,
  };
}

test('summarizePreState counts active balls and returns cloned scores', () => {
  const preState = newFrame(1001, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  preState.scores = [28, 14];
  preState.on[1] = false;
  preState.on[2] = false;

  const summary = summarizePreState(preState);
  assert.equal(summary.phase, preState.phase);
  assert.equal(summary.turn, preState.turn);
  assert.deepEqual(summary.scores, [28, 14]);
  assert.equal(summary.onCount, preState.on.filter(Boolean).length);

  preState.scores[0] = 999;
  assert.deepEqual(summary.scores, [28, 14], 'scores array in summary must be cloned');
});

test('DesyncDiagnosticsTracker enforces bounded ring buffer cap (default 16 and custom)', () => {
  const preState = newFrame(4242, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  const tracker = new DesyncDiagnosticsTracker({
    fetchFn: null,
    warn: () => {},
    now: () => 1730000000000,
  });
  assert.equal(tracker.maxReports, MAX_DESYNC_REPORTS);
  assert.equal(MAX_DESYNC_REPORTS, 16);

  for (let i = 1; i <= 20; i++) {
    tracker.record({
      variant: 'snooker',
      mode: 'online',
      roomCode: 'AB34Z',
      seat: i % 2,
      shotNo: i,
      expectedHash: 1000 + i,
      actualHash: 2000 + i,
      seed: 4242 + i,
      cmd: makeCmd(),
      preState,
    });
  }

  assert.equal(tracker.count, 20);
  const buffered = tracker.reports();
  assert.equal(buffered.length, 16);
  assert.equal(buffered[0].shotNo, 5, 'oldest 4 reports must be evicted');
  assert.equal(buffered[15].shotNo, 20);
  assert.equal(tracker.last()?.shotNo, 20);

  const customCap = new DesyncDiagnosticsTracker({
    maxReports: 3,
    fetchFn: null,
    warn: () => {},
  });
  for (let i = 0; i < 5; i++) {
    customCap.record({
      variant: 'chinese8',
      mode: 'ai',
      seat: 0,
      shotNo: i,
      expectedHash: i,
      actualHash: i + 1,
      cmd: makeCmd(),
      preState,
    });
  }
  assert.equal(customCap.count, 5);
  assert.deepEqual(
    customCap.reports().map((r) => r.shotNo),
    [2, 3, 4],
  );

  const invalidCap = new DesyncDiagnosticsTracker({ maxReports: 0, fetchFn: null, warn: () => {} });
  assert.equal(invalidCap.maxReports, MAX_DESYNC_REPORTS);
});

test('DesyncDiagnosticsTracker sends exact wire payload via POST /api/diagnostics/desync and isolates local snapshots', () => {
  const preState = newFrame(7777, 0, [0, 0], 1, { variant: 'cards', playerCount: 2 });
  preState.turn = 1;
  preState.scores = [40, 12];
  preState.on[1] = false;
  const originalCardHand0 = preState.cardState ? preState.cardState.hands[0].slice() : [];

  const cmd = makeCmd({ nominated: 5 });
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  const warnCalls: Array<{ message: string; payload: DesyncWirePayload }> = [];

  const tracker = new DesyncDiagnosticsTracker({
    fetchFn: (url, init) => {
      fetchCalls.push({ url, init });
      return Promise.resolve({ ok: true, status: 202 });
    },
    warn: (message, payload) => {
      warnCalls.push({ message, payload });
    },
    now: () => 1730001234567,
  });

  const report = tracker.record({
    variant: 'cards',
    mode: 'online',
    roomCode: '  XY98K  ',
    seat: 1,
    shotNo: 7.9,
    expectedHash: 0x11223344,
    actualHash: 0x55667788,
    seed: 7777,
    cmd,
    preState,
  });

  assert.equal(tracker.count, 1);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, DESYNC_DIAGNOSTICS_ENDPOINT);
  assert.equal(fetchCalls[0].init?.method, 'POST');
  assert.deepEqual(fetchCalls[0].init?.headers, { 'Content-Type': 'application/json' });

  const wireBody = JSON.parse(String(fetchCalls[0].init?.body)) as Record<string, unknown>;
  assert.deepEqual(wireBody, {
    variant: 'cards',
    mode: 'online',
    roomCode: 'XY98K',
    seat: 1,
    shotNo: 7,
    expectedHash: 0x11223344,
    actualHash: 0x55667788,
    seed: 7777,
    cmd: {
      shot: { dx: 0.6, dz: -0.8, ec: 1, es: 0, oa: 0.004, ob: -0.006, speed: 2.35 },
      nominated: 5,
      cue: [0.12, -0.45],
    },
    preStateSummary: {
      phase: preState.phase,
      turn: 1,
      scores: [40, 12],
      onCount: preState.on.filter(Boolean).length,
    },
    clientTs: 1730001234567,
  });
  assert.equal('preState' in wireBody, false, 'full preState must remain local-only and omitted from wire payload');

  assert.equal(warnCalls.length, 1);
  assert.match(warnCalls[0].message, /desync/i);
  assert.deepEqual(warnCalls[0].payload, wireBody);

  assert.deepEqual(tracker.lastWireSummary(), wireBody);
  assert.equal(report.preState.variant, 'cards');

  // Mutating original preState / cmd after recording must not corrupt the stored local snapshot.
  preState.scores[0] = 999;
  preState.on[2] = false;
  if (preState.cardState) {
    preState.cardState.hands[0].pop();
  }
  cmd.shot.speed = 9.99;
  if (cmd.cue) cmd.cue[0] = 99;

  const stored = tracker.last();
  assert.ok(stored);
  assert.deepEqual(stored.preState.scores, [40, 12]);
  assert.equal(stored.preState.on[2], true);
  if (stored.preState.cardState) {
    assert.deepEqual(stored.preState.cardState.hands[0], originalCardHand0);
  }
  assert.equal(stored.cmd.shot.speed, 2.35);
  assert.deepEqual(stored.cmd.cue, [0.12, -0.45]);

  // Blank roomCode is omitted, oversized roomCode is trimmed to 16 chars, negative shotNo clamps to 0.
  tracker.record({
    variant: 'snooker',
    mode: 'practice',
    roomCode: '   ',
    seat: null,
    shotNo: -5,
    expectedHash: 1,
    actualHash: 2,
    cmd: makeCmd({ cue: null }),
    preState,
  });
  const secondBody = JSON.parse(String(fetchCalls[1].init?.body)) as Record<string, unknown>;
  assert.equal('roomCode' in secondBody, false);
  assert.equal('seed' in secondBody, false);
  assert.equal(secondBody.shotNo, 0);
  assert.equal(secondBody.seat, null);

  tracker.reset();
  assert.equal(tracker.count, 0);
  assert.equal(tracker.last(), null);
  assert.equal(tracker.lastWireSummary(), null);
  assert.deepEqual(tracker.reports(), []);
});

test('DesyncDiagnosticsTracker falls back to globalThis.fetch when fetchFn is not overridden', () => {
  const preState = newFrame(55, 0, [0, 0], 1, { variant: 'chinese8', playerCount: 2 });
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method?: string }> = [];

  Object.defineProperty(globalThis, 'fetch', {
    value: (input: string, init?: RequestInit) => {
      calls.push({ url: input, method: init?.method });
      return Promise.resolve({ ok: true, status: 202 });
    },
    configurable: true,
    writable: true,
  });

  try {
    const tracker = new DesyncDiagnosticsTracker({ warn: () => {}, now: () => 1730002000000 });
    tracker.record({
      variant: 'chinese8',
      mode: 'online',
      roomCode: 'RM777',
      seat: 0,
      shotNo: 2,
      expectedHash: 111,
      actualHash: 222,
      cmd: makeCmd(),
      preState,
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { url: '/api/diagnostics/desync', method: 'POST' });
  } finally {
    Object.defineProperty(globalThis, 'fetch', {
      value: originalFetch,
      configurable: true,
      writable: true,
    });
  }
});

test('DesyncDiagnosticsTracker is resilient to missing fetch, sync throws, async rejections, and warn throws', async () => {
  const preState = newFrame(909, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  const unhandled: unknown[] = [];
  const onUnhandled = (err: unknown): void => {
    unhandled.push(err);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const noFetchTracker = new DesyncDiagnosticsTracker({
      fetchFn: null,
      warn: () => {
        throw new Error('console.warn unavailable');
      },
    });
    assert.doesNotThrow(() => {
      noFetchTracker.record({
        variant: 'snooker',
        mode: 'ai',
        seat: 0,
        shotNo: 1,
        expectedHash: 10,
        actualHash: 20,
        cmd: makeCmd(),
        preState,
      });
    });
    assert.equal(noFetchTracker.count, 1);
    assert.equal(noFetchTracker.last()?.expectedHash, 10);

    const syncThrowTracker = new DesyncDiagnosticsTracker({
      fetchFn: () => {
        throw new Error('network stack offline');
      },
      warn: () => {},
    });
    assert.doesNotThrow(() => {
      syncThrowTracker.record({
        variant: 'snooker',
        mode: 'online',
        roomCode: 'OFF01',
        seat: 0,
        shotNo: 2,
        expectedHash: 30,
        actualHash: 40,
        cmd: makeCmd(),
        preState,
      });
    });
    assert.equal(syncThrowTracker.count, 1);

    const asyncRejectTracker = new DesyncDiagnosticsTracker({
      fetchFn: () => Promise.reject(new Error('503 Service Unavailable')),
      warn: () => {},
    });
    assert.doesNotThrow(() => {
      asyncRejectTracker.record({
        variant: 'snooker',
        mode: 'online',
        roomCode: 'ERR53',
        seat: 1,
        shotNo: 3,
        expectedHash: 50,
        actualHash: 60,
        cmd: makeCmd(),
        preState,
      });
    });
    assert.equal(asyncRejectTracker.count, 1);

    // Flush microtasks to verify the rejected promise was caught internally.
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(unhandled.length, 0, 'rejected diagnostics POST must never emit unhandledRejection');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
