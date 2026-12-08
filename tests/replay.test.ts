import assert from 'node:assert/strict';
import test from 'node:test';

import { canPlayCard } from '../shared/cards.ts';
import { CUE } from '../shared/constants.ts';
import type { CueBagSpec } from '../shared/equipment.ts';
import type { ShotCmd } from '../shared/match.ts';
import {
  MAX_REPLAY_ACTIONS,
  MAX_REPLAY_BYTES,
  MatchRecorder,
  REPLAY_VERSION,
  buildDesyncReport,
  parseRecording,
  replayRecording,
  serializeRecording,
  summarizePreState,
} from '../shared/replay.ts';
import type { MatchRecording, ReplayAction } from '../shared/replay.ts';
import { ballsOn, defaultCuePlacement } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { getVariant } from '../shared/variants.ts';
import { strokeFor } from './helpers.ts';

/** Builds a lawful shot aiming at a live target ball (or safely along +X/-Z if none). */
function aimedShot(
  state: GameState,
  opts?: { readonly speed?: number; readonly angleOffset?: number; readonly oa?: number; readonly ob?: number },
): ShotCmd {
  const cue = state.inHand ? defaultCuePlacement(state) : null;
  const cx = cue ? cue[0] : state.xz[CUE * 2];
  const cz = cue ? cue[1] : state.xz[CUE * 2 + 1];
  const targets = ballsOn(state);
  let dx = 1;
  let dz = 0.08;
  let nominated = -1;
  if (targets.length > 0) {
    const t = targets[0];
    dx = state.xz[t * 2] - cx;
    dz = state.xz[t * 2 + 1] - cz;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      dx /= len;
      dz /= len;
    } else {
      dx = 1;
      dz = 0;
    }
    nominated = t;
  }
  const offset = opts?.angleOffset ?? 0;
  if (offset !== 0) {
    const c = Math.cos(offset);
    const s = Math.sin(offset);
    const rx = dx * c - dz * s;
    const rz = dx * s + dz * c;
    dx = rx;
    dz = rz;
  }
  const maxSpeed = getVariant(state.variant).table.maxCueSpeed;
  const speed = Math.min(maxSpeed * 0.9, opts?.speed ?? 2.6);
  return strokeFor(state, dx, dz, speed, {
    cue,
    nominated,
    oa: opts?.oa ?? 0,
    ob: opts?.ob ?? 0,
    elevationOffset: 0.012,
  });
}

test('snooker multi-shot & multi-frame recording replays bit-exact with chalk, maintenance, decide, timeout, and concede', () => {
  const bag0: CueBagSpec = {
    cueStyle: 'carbon',
    breakCue: 'carbon_breaker',
    tipId: 'kamui_pro',
    chalkId: 'taom_pro',
  };
  const bag1: CueBagSpec = {
    cueStyle: 'rosewood',
    breakCue: 'ash_power',
    tipId: 'soft_spin',
    chalkId: 'master_green',
  };
  const recorder = new MatchRecorder(3, 424242, {
    variant: 'snooker',
    tableTier: 'pro',
    setupMode: 'open',
    seatBags: [bag0, bag1],
    seatMaintenance: [
      { chalkCondition: 82, tipHealth: 91 },
      { chalkCondition: 74, tipHealth: 85 },
    ],
  });

  const liveHashes: number[] = [];

  // Shot 1: intentional miss (aim away from reds toward baulk cushion) so opponent gets putBack/replace options
  const s0 = recorder.state;
  const missCmd = aimedShot(s0, { speed: 1.1, angleOffset: Math.PI * 0.65 });
  const r1 = recorder.shoot(s0.turn, missCmd);
  assert.ok(r1, 'opening snooker shot should succeed');
  liveHashes.push(r1.hash);

  // Exercise decide('replace') if miss snapshot is available, or decide('putBack') if canPutBack
  if (recorder.state.missed && recorder.state.snapshot) {
    assert.ok(recorder.decide(recorder.state.turn, 'replace'), 'replace decision should succeed');
  } else if (recorder.state.canPutBack) {
    assert.ok(recorder.decide(recorder.state.turn, 'putBack'), 'putBack decision should succeed');
  }

  // Update seat maintenance and chalk before next shot
  recorder.setSeatMaintenance(recorder.state.turn, { chalkCondition: 65, tipHealth: 78 });
  assert.notEqual(recorder.chalk(recorder.state.turn, 0.4), null);

  // Shot 2: break toward the pack
  const r2 = recorder.shoot(recorder.state.turn, aimedShot(recorder.state, { speed: 2.8, oa: 0.08, ob: -0.05 }));
  assert.ok(r2);
  liveHashes.push(r2.hash);

  // Shot 3: another intentional foul/miss -> test decide('putBack') if available
  const r3 = recorder.shoot(
    recorder.state.turn,
    aimedShot(recorder.state, { speed: 0.9, angleOffset: Math.PI * 0.72 }),
  );
  assert.ok(r3);
  liveHashes.push(r3.hash);
  if (recorder.state.canPutBack) {
    assert.ok(recorder.decide(recorder.state.turn, 'putBack'));
  }

  // Trigger shotClockTimeout
  if (recorder.state.phase !== 'over') {
    assert.ok(recorder.shotClockTimeout(recorder.state.turn));
  }

  // Concede frame 1 and advance to frame 2
  if (recorder.state.phase !== 'over') {
    assert.ok(recorder.concede(recorder.state.turn));
  }
  assert.equal(recorder.state.phase, 'over');
  assert.ok(recorder.next(), 'next() should start frame 2');
  assert.equal(recorder.state.frameNo, 2);

  // Play two more shots in frame 2
  for (let i = 0; i < 2 && recorder.state.phase !== 'over'; i++) {
    const res = recorder.shoot(recorder.state.turn, aimedShot(recorder.state, { speed: 2.3 + i * 0.4 }));
    assert.ok(res);
    liveHashes.push(res.hash);
  }

  const rawJson = serializeRecording(recorder.toRecording());
  const parsed = parseRecording(rawJson);
  assert.ok(parsed !== null, 'serialized snooker recording must parse cleanly');
  assert.equal(parsed.version, REPLAY_VERSION);

  const replayed = replayRecording(parsed);
  assert.equal(replayed.ok, true, `snooker replay failed: ${replayed.error}`);
  assert.equal(replayed.error, null);
  assert.equal(replayed.failedAtIndex, null);
  assert.deepEqual(replayed.mismatches, []);
  assert.deepEqual(replayed.stepHashes, liveHashes, 'every shot hash must match bit-for-bit');
  assert.deepEqual(replayed.finalState, recorder.state, 'final GameState must match identically');
});

test('chinese8 multi-shot & multi-frame recording replays bit-exact after JSON round-trip', () => {
  const recorder = new MatchRecorder(3, 1337, {
    variant: 'chinese8',
    tableTier: 'tour',
    setupMode: 'fixed',
  });
  const liveHashes: number[] = [];

  // Break + follow-up shots
  for (let i = 0; i < 4 && recorder.state.phase !== 'over'; i++) {
    const speed = i === 0 ? 5.6 : 2.4 + (i % 2) * 0.7;
    if (i === 2) assert.notEqual(recorder.chalk(recorder.state.turn, 0.5), null);
    const res = recorder.shoot(
      recorder.state.turn,
      aimedShot(recorder.state, { speed, angleOffset: i === 0 ? 0.01 : 0.04 * (i - 1) }),
    );
    assert.ok(res);
    liveHashes.push(res.hash);
  }

  if (recorder.state.phase !== 'over') {
    assert.ok(recorder.timeout(recorder.state.turn));
    assert.ok(recorder.concede(recorder.state.turn));
  }
  assert.ok(recorder.next());
  assert.equal(recorder.state.frameNo, 2);

  // Two shots in frame 2
  for (let i = 0; i < 2 && recorder.state.phase !== 'over'; i++) {
    const res = recorder.shoot(recorder.state.turn, aimedShot(recorder.state, { speed: i === 0 ? 5.2 : 2.1 }));
    assert.ok(res);
    liveHashes.push(res.hash);
  }

  const parsed = parseRecording(recorder.serialize());
  assert.ok(parsed);
  const replayed = replayRecording(parsed);
  assert.equal(replayed.ok, true, `chinese8 replay failed: ${replayed.error}`);
  assert.deepEqual(replayed.stepHashes, liveHashes);
  assert.deepEqual(replayed.finalState, recorder.state);
});

test('chase9 (3P) and chase4 (4P) multi-frame recordings replay bit-exact with carried zero-sum scores', () => {
  for (const cfg of [
    { variant: 'chase9' as const, playerCount: 3, seed: 9001 },
    { variant: 'chase4' as const, playerCount: 4, seed: 4004 },
  ]) {
    const recorder = new MatchRecorder(3, cfg.seed, {
      variant: cfg.variant,
      playerCount: cfg.playerCount,
      tableTier: 'club',
    });
    const liveHashes: number[] = [];

    for (let frame = 0; frame < 2; frame++) {
      for (let i = 0; i < 3 && recorder.state.phase !== 'over'; i++) {
        const res = recorder.shoot(
          recorder.state.turn,
          aimedShot(recorder.state, { speed: i === 0 ? 5.4 : 2.2, angleOffset: i * 0.03 }),
        );
        assert.ok(res);
        liveHashes.push(res.hash);
      }
      if (recorder.state.phase !== 'over') {
        assert.ok(recorder.timeout(recorder.state.turn));
      }
      if (recorder.state.phase !== 'over') {
        assert.ok(recorder.concede(recorder.state.turn));
      }
      if (frame === 0) {
        assert.ok(recorder.next());
        assert.equal(recorder.state.frameNo, 2);
      }
    }

    assert.equal(
      recorder.state.scores.reduce((a, b) => a + b, 0),
      0,
      `${cfg.variant} scores must remain zero-sum`,
    );

    const parsed = parseRecording(serializeRecording(recorder.toRecording()));
    assert.ok(parsed);
    const replayed = replayRecording(parsed);
    assert.equal(replayed.ok, true, `${cfg.variant} replay failed: ${replayed.error}`);
    assert.deepEqual(replayed.stepHashes, liveHashes);
    assert.deepEqual(replayed.finalState, recorder.state);
  }
});

test('cards variant multi-shot recording with play_card modifiers replays bit-exact across frames', () => {
  const recorder = new MatchRecorder(3, 7777, {
    variant: 'cards',
    tableTier: 'club',
    setupMode: 'fixed',
  });
  const liveHashes: number[] = [];
  let cardsPlayed = 0;

  for (let i = 0; i < 6 && recorder.state.phase !== 'over'; i++) {
    const cs = recorder.state.cardState;
    assert.ok(cs, 'cards variant must maintain cardState');
    // Try playing a legal card from either seat before the shot
    for (let seat = 0; seat < recorder.state.playerCount; seat++) {
      const playable = cs.hands[seat].find((id) => canPlayCard(cs, seat, recorder.state.turn, id));
      if (playable) {
        assert.ok(recorder.playCard(seat, playable));
        cardsPlayed++;
        break;
      }
    }
    const res = recorder.shoot(
      recorder.state.turn,
      aimedShot(recorder.state, { speed: i === 0 ? 5.0 : 2.4, angleOffset: i * 0.02 }),
    );
    assert.ok(res);
    liveHashes.push(res.hash);
  }

  assert.ok(cardsPlayed >= 1, 'must have played at least one card during cards match');

  if (recorder.state.phase !== 'over') {
    assert.ok(recorder.concede(recorder.state.turn));
  }
  assert.ok(recorder.next());
  const nextFrameShot = recorder.shoot(recorder.state.turn, aimedShot(recorder.state, { speed: 4.8 }));
  assert.ok(nextFrameShot);
  liveHashes.push(nextFrameShot.hash);

  const parsed = parseRecording(recorder.serialize());
  assert.ok(parsed);
  const replayed = replayRecording(parsed);
  assert.equal(replayed.ok, true, `cards replay failed: ${replayed.error}`);
  assert.deepEqual(replayed.stepHashes, liveHashes);
  assert.deepEqual(replayed.finalState, recorder.state);
});

test('replayRecording detects tampered expectedHash, physics command mutation, and illegal actions', () => {
  const recorder = new MatchRecorder(1, 555, { variant: 'snooker' });
  for (let i = 0; i < 3 && recorder.state.phase !== 'over'; i++) {
    const res = recorder.shoot(recorder.state.turn, aimedShot(recorder.state, { speed: 2.2 + i * 0.3 }));
    assert.ok(res);
  }
  const clean = recorder.toRecording();
  assert.equal(clean.actions.length, 3);

  // 1. Corrupt expectedHash on action index 1 and action index 2
  const tamperedHashes: MatchRecording = {
    ...clean,
    actions: clean.actions.map((act, idx) =>
      act.t === 'shoot' && idx >= 1 ? { ...act, expectedHash: ((act.expectedHash ?? 0) ^ 0xdeadbeef) >>> 0 } : act,
    ),
  };
  const hashRes = replayRecording(tamperedHashes);
  assert.equal(hashRes.ok, false);
  assert.equal(hashRes.failedAtIndex, 1);
  assert.equal(hashRes.mismatches.length, 2);
  assert.equal(hashRes.mismatches[0].actionIndex, 1);
  assert.equal(hashRes.mismatches[0].shotIndex, 1);
  assert.equal(hashRes.mismatches[1].actionIndex, 2);
  assert.equal(hashRes.stepHashes.length, 3);
  assert.match(hashRes.error ?? '', /hash mismatch/);

  // 2. Slightly mutate shot speed on action 0 while keeping original expectedHash -> physics divergence caught
  const act0 = clean.actions[0];
  assert.equal(act0.t, 'shoot');
  const mutatedAct0: ReplayAction = {
    ...act0,
    cmd: {
      ...act0.cmd,
      shot: { ...act0.cmd.shot, speed: act0.cmd.shot.speed + 0.05 },
    },
  };
  const singleMutatedRes = replayRecording({ ...clean, actions: [mutatedAct0] });
  assert.equal(singleMutatedRes.ok, false);
  assert.equal(singleMutatedRes.failedAtIndex, 0);
  assert.equal(singleMutatedRes.mismatches.length, 1);
  assert.equal(singleMutatedRes.mismatches[0].actionIndex, 0);

  const tamperedCmd: MatchRecording = {
    ...clean,
    actions: [mutatedAct0, ...clean.actions.slice(1)],
  };
  const cmdRes = replayRecording(tamperedCmd);
  assert.equal(cmdRes.ok, false);
  assert.ok(cmdRes.mismatches.length >= 1);
  assert.equal(cmdRes.mismatches[0].actionIndex, 0);

  // 3. Illegal action: wrong seat shooting at index 0
  const wrongSeatAction: ReplayAction = {
    ...act0,
    seat: 1 - act0.seat,
  };
  const illegalRes = replayRecording({ ...clean, actions: [wrongSeatAction] });
  assert.equal(illegalRes.ok, false);
  assert.equal(illegalRes.failedAtIndex, 0);
  assert.match(illegalRes.error ?? '', /shoot rejected/);

  // 4. Illegal action: next while frame is still active
  const prematureNext = replayRecording({ ...clean, actions: [{ t: 'next' }] });
  assert.equal(prematureNext.ok, false);
  assert.equal(prematureNext.failedAtIndex, 0);
  assert.match(prematureNext.error ?? '', /next rejected/);

  // 5. Invalid recording structure passed directly to replayRecording never throws
  const invalidRes = replayRecording({ version: 2 } as unknown as MatchRecording);
  assert.equal(invalidRes.ok, false);
  assert.equal(invalidRes.finalState, null);
  assert.equal(invalidRes.failedAtIndex, null);
});

test('parseRecording strictly rejects malformed, non-finite, array-as-object, bad-version, and oversized inputs', () => {
  const recorder = new MatchRecorder(1, 101, { variant: 'snooker' });
  const r = recorder.shoot(recorder.state.turn, aimedShot(recorder.state, { speed: 2.0 }));
  assert.ok(r);
  const valid = recorder.toRecording();
  const validAction = valid.actions[0];
  assert.equal(validAction.t, 'shoot');

  // Valid baseline passes
  assert.ok(parseRecording(valid) !== null);
  assert.ok(parseRecording(serializeRecording(valid)) !== null);

  // Oversized raw string rejected
  assert.equal(parseRecording('x'.repeat(MAX_REPLAY_BYTES + 1)), null);
  assert.equal(parseRecording(''), null);
  assert.equal(parseRecording('{not json'), null);

  // Oversized actions array rejected
  const tooMany = {
    ...valid,
    actions: new Array(MAX_REPLAY_ACTIONS + 1).fill({ t: 'next' }),
  };
  assert.equal(parseRecording(tooMany), null);

  const invalidCases: unknown[] = [
    null,
    undefined,
    42,
    true,
    [],
    new Date(),
    { ...valid, version: 0 },
    { ...valid, version: 2 },
    { ...valid, version: '1' },
    { ...valid, bestOf: 0 },
    { ...valid, bestOf: -1 },
    { ...valid, bestOf: 1.5 },
    { ...valid, bestOf: Number.NaN },
    { ...valid, bestOf: Number.POSITIVE_INFINITY },
    { ...valid, seed: Number.NaN },
    { ...valid, seed: 1.25 },
    { ...valid, seed: Number.POSITIVE_INFINITY },
    { ...valid, options: [] },
    { ...valid, options: null },
    { ...valid, options: { variant: 'pool8' } },
    { ...valid, options: { variant: 'snooker', playerCount: 3 } },
    { ...valid, options: { variant: 'snooker', tableTier: 'platinum' } },
    { ...valid, options: { variant: 'snooker', setupMode: 'chaos' } },
    { ...valid, options: { seatBags: 'not-array' } },
    { ...valid, options: { seatBags: [[]] } },
    {
      ...valid,
      options: {
        seatBags: [{ cueStyle: 'bogus', breakCue: 'house_break', tipId: 'medium_standard', chalkId: 'club_blue' }],
      },
    },
    { ...valid, options: { seatMaintenance: [{ chalkCondition: Number.NaN, tipHealth: 100 }] } },
    { ...valid, options: { seatMaintenance: [{ chalkCondition: 101, tipHealth: 100 }] } },
    { ...valid, options: { startingScores: [Number.POSITIVE_INFINITY, 0] } },
    { ...valid, options: { raceTargets: [0, 2] } },
    { ...valid, options: { infiniteChalkStock: 'yes' } },
    { ...valid, actions: 'not-array' },
    { ...valid, actions: [null] },
    { ...valid, actions: [[]] },
    { ...valid, actions: [{ t: 'unknown' }] },
    { ...valid, actions: [{ ...validAction, seat: -1 }] },
    { ...valid, actions: [{ ...validAction, seat: 2 }] },
    { ...valid, actions: [{ ...validAction, seat: 0.5 }] },
    { ...valid, actions: [{ ...validAction, expectedHash: -1 }] },
    { ...valid, actions: [{ ...validAction, expectedHash: 1.5 }] },
    { ...valid, actions: [{ ...validAction, expectedHash: 0x1_0000_0000 }] },
    { ...valid, actions: [{ ...validAction, cmd: [] }] },
    {
      ...valid,
      actions: [
        {
          ...validAction,
          cmd: { ...validAction.cmd, shot: { ...validAction.cmd.shot, dx: 0, dz: 0 } },
        },
      ],
    },
    {
      ...valid,
      actions: [
        {
          ...validAction,
          cmd: { ...validAction.cmd, shot: { ...validAction.cmd.shot, speed: Number.NaN } },
        },
      ],
    },
    { ...valid, actions: [{ t: 'decide', seat: 0, what: 'cheat' }] },
    { ...valid, actions: [{ t: 'chalk', seat: 0, amount: 0 }] },
    { ...valid, actions: [{ t: 'chalk', seat: 0, amount: 1.5 }] },
    { ...valid, actions: [{ t: 'chalk', seat: 0, amount: Number.NaN }] },
    { ...valid, actions: [{ t: 'play_card', seat: 0, cardId: '' }] },
    { ...valid, actions: [{ t: 'play_card', seat: 0, cardId: 'a'.repeat(65) }] },
    { ...valid, actions: [{ t: 'setSeatMaintenance', seat: 0, maintenance: [] }] },
    { ...valid, actions: [{ t: 'setSeatMaintenance', seat: 0, maintenance: { chalkCondition: -5 } }] },
    { ...valid, actions: [{ t: 'setSeatMaintenance', seat: 0, maintenance: { tipHealth: Number.POSITIVE_INFINITY } }] },
    { ...valid, actions: [{ t: 'shotClockTimeout', seat: 9 }] },
  ];

  for (let i = 0; i < invalidCases.length; i++) {
    assert.equal(parseRecording(invalidCases[i]), null, `invalidCase[${i}] must be rejected`);
  }
});

test('buildDesyncReport & summarizePreState match wire contract and defensively clone inputs', () => {
  const recorder = new MatchRecorder(3, 888, { variant: 'chinese8' });
  const preState = recorder.state;
  const cmd = aimedShot(preState, { speed: 4.0 });

  const summary = summarizePreState(preState);
  assert.deepEqual(summary, {
    phase: preState.phase,
    turn: preState.turn,
    scores: [0, 0],
    onCount: 15, // 15 object balls on table, cue ball in hand
  });

  const report = buildDesyncReport({
    preState,
    mode: 'online',
    roomCode: 'ABCDE',
    seat: 1,
    expectedHash: 0x12345678,
    actualHash: 0x87654321,
    cmd,
    clientTs: 1_700_000_000_000,
  });

  assert.equal(report.variant, 'chinese8');
  assert.equal(report.mode, 'online');
  assert.equal(report.roomCode, 'ABCDE');
  assert.equal(report.seat, 1);
  assert.equal(report.shotNo, 0);
  assert.equal(report.expectedHash, 0x12345678);
  assert.equal(report.actualHash, 0x87654321);
  assert.equal(report.seed, preState.seed);
  assert.deepEqual(report.cmd, cmd);
  assert.deepEqual(report.preStateSummary, summary);
  assert.equal(report.clientTs, 1_700_000_000_000);

  // Mutating caller's cmd or preState must not mutate report
  cmd.shot.speed = 0.1;
  if (cmd.cue) cmd.cue[0] = 99;
  preState.scores[0] = 999;
  assert.notEqual(report.cmd?.shot.speed, 0.1);
  assert.equal(report.preStateSummary.scores[0], 0);

  // Optional fields omitted cleanly when absent
  const minimal = buildDesyncReport({
    preState,
    mode: 'ai',
    expectedHash: 1,
    actualHash: 2,
    clientTs: 12345,
  });
  assert.equal('roomCode' in minimal, false);
  assert.equal('seat' in minimal, false);
  assert.equal('cmd' in minimal, false);
});
