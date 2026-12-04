import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import {
  CHALK_AI_THRESHOLD,
  CHALK_INITIAL,
  CHALK_MAX_MU,
  CHALK_MIN_MU,
  CHALK_WARN_RATIO,
  applyChalk,
  chalkMiscueOffset,
  chalkToMuTip,
  chalkWarnOffset,
  chalkWearForShot,
  consumeChalk,
  quantizeChalk,
  tipImpulseRatio,
} from '../shared/chalk.ts';
import { BAULK_X, CUE, PHYS } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import { MAX_SHOT_STEPS, Match, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { EV_MISCUE, EV_STRIKE, World } from '../shared/physics.ts';
import type { Shot } from '../shared/physics.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, Pose, ServerMsg } from '../shared/protocol.ts';
import { applyShot, ballsOn, defaultCuePlacement, newFrame, putBack, replaceBalls } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { TABLE_SPECS } from '../shared/variants.ts';
import { LocalSession } from '../src/game/session.ts';
import { layout } from './helpers.ts';

type Of<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

class Peer implements Conn {
  readonly inbox: ServerMsg[] = [];
  closed = false;

  send(msg: ServerMsg): void {
    this.inbox.push(JSON.parse(JSON.stringify(msg)));
  }

  close(): void {
    this.closed = true;
  }

  take<T extends ServerMsg['t']>(t: T): Of<T> {
    while (this.inbox.length > 0) {
      const m = this.inbox.shift();
      if (m?.t === t) return m as Of<T>;
    }
    throw new Error(`no '${t}' message`);
  }
}

const say = (lobby: Lobby, peer: Peer, msg: ClientMsg): void => lobby.handle(peer, JSON.stringify(msg));
const level = (dx: number, dz: number, speed: number, oa = 0, ob = 0): Shot => ({ dx, dz, ec: 1, es: 0, oa, ob, speed });
const hasEvent = (w: World, kind: number): boolean => w.events.some((e) => e.kind === kind);

function makeShotCmd(
  s: GameState,
  dx: number,
  dz: number,
  speed: number,
  cue: [number, number] | null = null,
  oa = 0,
  ob = 0,
  nominated = -1,
): ShotCmd {
  const xz = s.xz.slice();
  if (cue) [xz[0], xz[1]] = cue;
  const el = minElevation(xz, s.on, dx, dz, oa, ob);
  return { shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa, ob, speed }, nominated, cue };
}

function seatedTable(): { lobby: Lobby; a: Peer; b: Peer; state: GameState } {
  const lobby = new Lobby(() => 1_000_000);
  const a = new Peer();
  const b = new Peer();
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3 });
  const made = a.take('room');
  say(lobby, b, { t: 'join', v: PROTOCOL, name: 'Bob', code: made.code });
  const forA = a.take('room');
  const forB = b.take('room');
  assert.ok(forA.state && forB.state);
  return { lobby, a, b, state: forB.state };
}

test('full chalk matches PHYS.muTip and grips at 0.55R while bare tip miscues at 0.35R yet strikes center cleanly', () => {
  assert.equal(chalkToMuTip(1), PHYS.muTip);
  assert.equal(chalkToMuTip(1), CHALK_MAX_MU);
  assert.equal(chalkToMuTip(0), CHALK_MIN_MU);
  assert.equal(quantizeChalk(Number.NaN), 0);
  assert.equal(quantizeChalk(Number.POSITIVE_INFINITY), 0);
  assert.equal(quantizeChalk(-0.2), 0);
  assert.equal(quantizeChalk(1.5), 1);
  assert.equal(quantizeChalk(0.4567), 0.457);

  const fullSpin = layout([[CUE, -1, 0]]);
  assert.ok(fullSpin.strike(level(1, 0, 3, 0.55, 0), chalkToMuTip(1)));
  assert.ok(!hasEvent(fullSpin, EV_MISCUE), 'full chalk must not miscue at 0.55R');
  assert.ok(hasEvent(fullSpin, EV_STRIKE));

  const bareSpin = layout([[CUE, -1, 0]]);
  assert.ok(bareSpin.strike(level(1, 0, 3, 0.35, 0), chalkToMuTip(0)));
  assert.ok(hasEvent(bareSpin, EV_MISCUE), 'bare tip must miscue at 0.35R');

  const bareCenter = layout([[CUE, -1, 0]]);
  assert.ok(bareCenter.strike(level(1, 0, 3, 0, 0), chalkToMuTip(0)));
  assert.ok(!hasEvent(bareCenter, EV_MISCUE), 'bare tip still strikes cleanly at center');
  assert.ok(hasEvent(bareCenter, EV_STRIKE));
});

test('chalkMiscueOffset matches actual World.strike miscue boundary across chalk levels and ball masses', () => {
  const levels = [1.0, 0.5, 0.15, 0.0];
  const eps = 5e-4;

  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9]) {
    let prevOff = Infinity;
    for (const c of levels) {
      const boundary = chalkMiscueOffset(c, spec.ballM);
      assert.ok(boundary > 0 && boundary < PHYS.maxOffset, `boundary ${boundary} in (0, maxOffset)`);
      assert.ok(boundary < prevOff, 'lower chalk must shrink miscue-free offset');
      prevOff = boundary;
      assert.equal(chalkWarnOffset(c, spec.ballM), boundary * CHALK_WARN_RATIO);
      assert.ok(tipImpulseRatio(boundary, spec.ballM) <= chalkToMuTip(c));

      const mu = chalkToMuTip(c);
      const insideOff = boundary - eps;
      const outsideOff = boundary + eps;

      const wInside = new World(spec, 2);
      wInside.setLayout([-0.5, 0, 0.5, 0], [true, true]);
      assert.ok(wInside.strike(level(1, 0, 3, insideOff * 0.8, insideOff * 0.6), mu));
      assert.ok(
        !hasEvent(wInside, EV_MISCUE),
        `expected clean strike inside boundary for ${spec.id} chalk=${c} off=${insideOff}`,
      );

      const wOutside = new World(spec, 2);
      wOutside.setLayout([-0.5, 0, 0.5, 0], [true, true]);
      assert.ok(wOutside.strike(level(1, 0, 3, outsideOff * 0.8, outsideOff * 0.6), mu));
      assert.ok(
        hasEvent(wOutside, EV_MISCUE),
        `expected EV_MISCUE outside boundary for ${spec.id} chalk=${c} off=${outsideOff}`,
      );
    }
  }
});

test('heavy spin and high speed wear chalk much faster than gentle center shots, and miscue adds scuff wear', () => {
  const maxV = TABLE_SPECS.snooker12.maxCueSpeed;
  const gentleCenter = chalkWearForShot(0, 0, 0.6, maxV, false);
  const heavySpinFast = chalkWearForShot(0.45, -0.35, maxV, maxV, false);
  const heavyMiscue = chalkWearForShot(0.45, -0.35, maxV, maxV, true);

  assert.ok(gentleCenter > 0.01 && gentleCenter < 0.03);
  assert.ok(heavySpinFast > gentleCenter * 8, `heavy (${heavySpinFast}) >> gentle (${gentleCenter})`);
  assert.ok(Math.abs(heavyMiscue - heavySpinFast - 0.18) < 1e-12, 'miscue adds 0.18 scuff wear');

  assert.equal(consumeChalk(1, 0.1234), 0.877);
  assert.equal(consumeChalk(0.05, 0.5), 0);
  assert.equal(applyChalk(0.4, 0.25), 0.65);
  assert.equal(applyChalk(0.85, 0.5), 1);

  const s0 = newFrame(1, 0, [0, 0], 1);
  assert.deepEqual(s0.chalk, [CHALK_INITIAL, CHALK_INITIAL]);

  // Verify snooker foul-and-miss snapshot restores chalk on replaceBalls, while putBack keeps post-shot chalk.
  const missed = applyShot(s0, -1, {
    firstHit: -1,
    potted: [],
    cuePotted: false,
    cueOff: false,
    off: [],
    jump: false,
    push: false,
    touchingOn: -1,
    xz: s0.xz.slice(),
    on: s0.on.slice(),
    chalkWear: 0.25,
  }).state;
  assert.equal(missed.chalk[0], 0.75);
  assert.equal(missed.chalk[1], 1);

  const pb = putBack(missed);
  assert.ok(pb);
  assert.deepEqual(pb.state.chalk, [0.75, 1]);

  const rep = replaceBalls(missed);
  assert.ok(rep);
  assert.deepEqual(rep.state.chalk, [1, 1]);
});

test('Match.chalk validates bounds/phase, applies partial chalk, and preserves deterministic wire replay hash', () => {
  const m = new Match(3, 17);
  const first = m.state.turn;
  const other = 1 - first;

  // Invalid bounds and seat values return null and leave state unchanged.
  const before = m.state;
  for (const badAmount of [0, -0.1, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(m.chalk(first, badAmount), null);
  }
  for (const badSeat of [-1, 2, 0.5, Number.NaN]) {
    assert.equal(m.chalk(badSeat, 0.5), null);
  }
  assert.equal(m.state, before);

  // Shoot with heavy spin to wear striker's chalk.
  const cue: [number, number] = [BAULK_X - 0.1, 0.18];
  const spinCmd = makeShotCmd(m.state, 1, -0.05, 5.2, cue, 0.45, -0.25);
  const preShot1 = JSON.parse(JSON.stringify(m.state)) as GameState;
  const r1 = m.shoot(first, spinCmd);
  assert.ok(r1);
  assert.ok(r1.state.chalk[first] < 0.85, `expected noticeable chalk wear, got ${r1.state.chalk[first]}`);
  assert.equal(r1.state.chalk[other], 1, 'non-striker chalk unchanged');

  // Replay shot 1 over wire JSON and confirm bit-identical world hash.
  const clientWorld = new World();
  assert.ok(startShot(clientWorld, preShot1, JSON.parse(JSON.stringify(spinCmd)) as ShotCmd));
  let start = clientWorld.steps;
  while (clientWorld.moving && clientWorld.steps - start < MAX_SHOT_STEPS) clientWorld.step();
  assert.equal(clientWorld.hash(), r1.hash);

  // Partial re-chalk increases coverage by exact quantized delta without changing turn.
  const worn = m.state.chalk[first];
  const turnBeforeChalk = m.state.turn;
  const partiallyChalked = m.chalk(first, 0.1);
  assert.equal(partiallyChalked, applyChalk(worn, 0.1));
  assert.equal(m.state.chalk[first], partiallyChalked);
  assert.equal(m.state.turn, turnBeforeChalk);

  // Compare worn tip (0.0 -> miscues at 0.4R) vs re-chalked tip (1.0 -> clean strike at 0.4R) with exact wire replay.
  const mBare = new Match(1, 99);
  const active = mBare.state.turn;
  mBare.state = { ...mBare.state, chalk: mBare.state.chalk.map((_, i) => (i === active ? 0 : 1)) };
  const probeCmd = makeShotCmd(mBare.state, 1, 0, 3.0, [BAULK_X - 0.1, 0.15], 0.4, 0);
  const preBare = JSON.parse(JSON.stringify(mBare.state)) as GameState;
  const resBare = mBare.shoot(active, probeCmd);
  assert.ok(resBare);

  const replayBare = new World();
  assert.ok(startShot(replayBare, preBare, JSON.parse(JSON.stringify(probeCmd)) as ShotCmd));
  assert.ok(hasEvent(replayBare, EV_MISCUE), 'bare tip should miscue during client replay');
  start = replayBare.steps;
  while (replayBare.moving && replayBare.steps - start < MAX_SHOT_STEPS) replayBare.step();
  assert.equal(replayBare.hash(), resBare.hash, 'worn-tip replay must match authority hash bit-for-bit');

  const mChalked = new Match(1, 99);
  mChalked.state = { ...mChalked.state, chalk: mChalked.state.chalk.map((_, i) => (i === active ? 0 : 1)) };
  assert.equal(mChalked.chalk(active, 1), 1);
  const preChalked = JSON.parse(JSON.stringify(mChalked.state)) as GameState;
  const resChalked = mChalked.shoot(active, probeCmd);
  assert.ok(resChalked);

  const replayChalked = new World();
  assert.ok(startShot(replayChalked, preChalked, JSON.parse(JSON.stringify(probeCmd)) as ShotCmd));
  assert.ok(!hasEvent(replayChalked, EV_MISCUE), 're-chalked tip should strike cleanly');
  start = replayChalked.steps;
  while (replayChalked.moving && replayChalked.steps - start < MAX_SHOT_STEPS) replayChalked.step();
  assert.equal(replayChalked.hash(), resChalked.hash, 're-chalked replay must match authority hash bit-for-bit');
  assert.notEqual(resBare.hash, resChalked.hash, 'chalk level must materially change shot physics');

  // Cannot chalk after frame is over.
  assert.ok(m.concede(first));
  assert.equal(m.chalk(first, 0.5), null);
});

test('Lobby validates chalk messages, broadcasts updates without interrupting turns, and filters Pose.ch', () => {
  const { lobby, a, b, state } = seatedTable();
  const strikerSeat = state.turn;
  const waitingSeat = 1 - strikerSeat;
  const striker = strikerSeat === 0 ? a : b;
  const waiting = waitingSeat === 0 ? a : b;

  // Reject malformed amounts with error 'bad'.
  for (const raw of [
    JSON.stringify({ t: 'chalk', amount: 0 }),
    JSON.stringify({ t: 'chalk', amount: -1 }),
    JSON.stringify({ t: 'chalk', amount: 1.5 }),
    '{"t":"chalk","amount":null}',
    '{"t":"chalk","amount":"0.5"}',
    '{"t":"chalk"}',
  ]) {
    lobby.handle(striker, raw);
    assert.deepEqual(striker.take('error'), { t: 'error', code: 'bad' });
  }
  assert.equal(waiting.inbox.length, 0);

  // Fire a spin shot so striker loses chalk, then chalk from both seats without interrupting turn.
  const cmd = makeShotCmd(state, 1, -0.06, 4.5, [BAULK_X - 0.1, 0.18], 0.42, 0.2);
  say(lobby, striker, { t: 'shoot', cmd });
  const shotMsg = striker.take('shot');
  waiting.take('shot');
  const worn = shotMsg.result.state.chalk[strikerSeat];
  assert.ok(worn < 1);
  const turnAfterShot = shotMsg.result.state.turn;

  // Striker (now possibly waiting) sends partial chalk — accepted even during busyUntil and broadcast to both peers.
  say(lobby, striker, { t: 'chalk', amount: 0.15 });
  const expected = applyChalk(worn, 0.15);
  assert.deepEqual(striker.take('chalk'), { t: 'chalk', seat: strikerSeat, chalk: expected });
  assert.deepEqual(waiting.take('chalk'), { t: 'chalk', seat: strikerSeat, chalk: expected });

  // Non-striker chalking also broadcasts cleanly without changing turn state.
  say(lobby, waiting, { t: 'chalk', amount: 0.5 });
  assert.deepEqual(striker.take('chalk'), { t: 'chalk', seat: waitingSeat, chalk: 1 });
  assert.deepEqual(waiting.take('chalk'), { t: 'chalk', seat: waitingSeat, chalk: 1 });

  // Verify turn did not change by conceding and seeing chalk rejected when frame is over.
  assert.equal(shotMsg.result.state.turn, turnAfterShot);
  say(lobby, a, { t: 'concede' });
  a.take('update');
  b.take('update');
  say(lobby, a, { t: 'chalk', amount: 0.5 });
  const rej = a.take('reject');
  assert.equal(rej.state?.phase, 'over');

  // Verify Pose.ch relay rules: [0, 1] accepted, omitted accepted without ch, out-of-range/non-number dropped.
  const basePose: Pose = { m: 1, ex: 0, ey: 1.5, ez: 2, cx: -1, cz: 0, dx: 1, dz: 0, el: 0.04, oa: 0, ob: 0, pull: 0.05 };
  say(lobby, a, { t: 'pose', p: basePose });
  const plainPose = b.take('pose');
  assert.deepEqual(plainPose, { t: 'pose', seat: 0, p: basePose });
  assert.equal('ch' in plainPose.p, false);

  for (const validCh of [0, 0.45, 1]) {
    say(lobby, a, { t: 'pose', p: { ...basePose, ch: validCh } });
    assert.deepEqual(b.take('pose'), { t: 'pose', seat: 0, p: { ...basePose, ch: validCh } });
  }

  for (const badCh of [-0.01, 1.01, Number.NaN, '0.5', null]) {
    lobby.handle(a, JSON.stringify({ t: 'pose', p: { ...basePose, ch: badCh } }));
  }
  assert.equal(b.inbox.length, 0, 'invalid Pose.ch values must be dropped');
});

test('LocalSession practice undo restores pre-shot chalk and AI auto-chalks below CHALK_AI_THRESHOLD', (t) => {
  // Part 1: practice mode undo & manual chalk.
  let latest: GameState | null = null;
  const chalkEvents: Array<{ seat: number; chalk: number }> = [];

  const practice = new LocalSession('practice', 'Practitioner', 1, 'club', 'standard', {
    onRoom: (r) => {
      latest = r.state;
    },
    onPlayers: () => {},
    onFrame: (s) => {
      latest = s;
    },
    onShot: (_seat, _cmd, res) => {
      latest = res.state;
    },
    onUpdate: (s) => {
      latest = s;
    },
    onPose: () => {},
    onChalk: (seat, chalk) => {
      chalkEvents.push({ seat, chalk });
    },
    onReject: () => assert.fail('practice shot should not be rejected'),
    onError: () => assert.fail('practice should not error'),
  });

  assert.ok(latest !== null);
  const s0: GameState = latest;
  assert.deepEqual(s0.chalk, [1, 1]);

  const cue = defaultCuePlacement(s0);
  practice.shoot(makeShotCmd(s0, 1, 0, 5.0, cue, 0.4, -0.3));
  const afterShot: GameState = latest;
  assert.ok(afterShot.chalk[0] < 0.85, `expected wear after spin shot, got ${afterShot.chalk[0]}`);

  assert.equal(practice.undo(), true);
  assert.equal((latest as GameState).chalk[0], 1, 'undo must restore pre-shot chalk');

  // Re-shoot, then manually chalk via session.chalk().
  practice.shoot(makeShotCmd(latest as GameState, 1, 0, 5.0, defaultCuePlacement(latest as GameState), 0.4, -0.3));
  const wornVal = (latest as GameState).chalk[0];
  assert.ok(wornVal < 1);
  practice.chalk(0.1);
  const expectedPartial = applyChalk(wornVal, 0.1);
  assert.equal(practice.state.chalk[0], expectedPartial);
  assert.deepEqual(chalkEvents, [{ seat: 0, chalk: expectedPartial }]);
  practice.dispose();

  // Part 2: AI auto-chalk when below CHALK_AI_THRESHOLD.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let aiLatest: GameState | null = null;
  const aiChalks: Array<{ seat: number; chalk: number; preChalk: number }> = [];
  let aiShots = 0;

  const aiSession = new LocalSession(
    'ai',
    'Human',
    1,
    'club',
    'standard',
    {
      onRoom: (r) => {
        aiLatest = r.state;
      },
      onPlayers: () => {},
      onFrame: (s) => {
        aiLatest = s;
      },
      onShot: (seat, _cmd, res) => {
        if (seat === 1) aiShots++;
        aiLatest = res.state;
      },
      onUpdate: (s) => {
        aiLatest = s;
      },
      onPose: () => {},
      onChalk: (seat, chalk) => {
        aiChalks.push({ seat, chalk, preChalk: aiLatest?.chalk[seat] ?? -1 });
      },
      onReject: () => assert.fail('AI session shot should not be rejected'),
      onError: () => assert.fail('AI session should not error'),
    },
    { variant: 'snooker' },
  );

  assert.ok(aiLatest !== null);

  // Drive turns until AI wears chalk below CHALK_AI_THRESHOLD and triggers auto-chalk on its next turn.
  for (let guard = 0; guard < 40 && aiChalks.length === 0; guard++) {
    const cur: GameState = aiLatest;
    if (cur.phase === 'over') break;
    if (cur.turn === 0) {
      if (cur.canPutBack) {
        aiSession.decide('putBack');
        aiSession.onShotPlaybackDone();
      } else {
        const placement = cur.inHand ? defaultCuePlacement(cur) : null;
        const from = placement ?? [cur.xz[0], cur.xz[1]];
        const on = ballsOn(cur);
        const target = on[0] ?? 1;
        const dx = cur.xz[target * 2] - from[0];
        const dz = cur.xz[target * 2 + 1] - from[1];
        aiSession.shoot(makeShotCmd(cur, dx, dz, 0.8, placement));
        aiSession.onShotPlaybackDone();
      }
    } else {
      aiSession.onShotPlaybackDone();
    }
    t.mock.timers.tick(500);
    for (let step = 0; step < 14; step++) {
      t.mock.timers.tick(65);
    }
  }

  assert.ok(aiShots > 0, 'AI must have taken shots');
  assert.ok(aiChalks.length >= 1, `AI should auto-chalk once below ${CHALK_AI_THRESHOLD} (aiShots=${aiShots})`);
  assert.equal(aiChalks[0].seat, 1);
  assert.equal(aiChalks[0].chalk, 1);
  assert.ok(
    aiChalks[0].preChalk < CHALK_AI_THRESHOLD,
    `AI should only auto-chalk below ${CHALK_AI_THRESHOLD}, preChalk was ${aiChalks[0].preChalk}`,
  );
  aiSession.dispose();
});
