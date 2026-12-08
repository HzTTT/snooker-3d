import assert from 'node:assert/strict';
import test from 'node:test';

import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import { Match } from '../shared/match.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, RoomMsg, ServerMsg } from '../shared/protocol.ts';
import { applyShotClockTimeout, ballsOn, newFrame } from '../shared/rules.ts';
import {
  DEFAULT_SHOT_CLOCK_SEC,
  computeShotClockRemainingMs,
  createShotClockState,
  isShotClockExpired,
  parseShotClockSec,
  parseShotClockState,
  rebaseShotClockToLocal,
} from '../shared/shotClock.ts';
import type { ShotClockState } from '../shared/shotClock.ts';
import { LocalSession } from '../src/game/session.ts';
import { DisruptionEffects } from '../src/render/disruptionEffects.ts';
import {
  validateAndConsumeDisruption,
  createSeatDisruptionStates,
  createInitialDrState,
} from '../shared/disruption.ts';
import { VARIANTS } from '../shared/variants.ts';
import { makeSeededRng } from './helpers.ts';

class Peer implements Conn {
  msgs: ServerMsg[] = [];
  closed = false;
  send(msg: ServerMsg): void {
    this.msgs.push(msg);
  }
  close(): void {
    this.closed = true;
  }
  last(): ServerMsg | undefined {
    return this.msgs[this.msgs.length - 1];
  }
  clear(): void {
    this.msgs.length = 0;
  }
}

const say = (lobby: Lobby, peer: Peer, msg: ClientMsg): void => lobby.handle(peer, JSON.stringify(msg));

test('shotClock helpers validate bounds, rebase server clock skew, and freeze pre-start playback', () => {
  assert.equal(parseShotClockSec(undefined), DEFAULT_SHOT_CLOCK_SEC);
  assert.equal(parseShotClockSec(20), 20);
  assert.equal(parseShotClockSec(0), 0);
  assert.equal(parseShotClockSec(999), DEFAULT_SHOT_CLOCK_SEC);

  assert.equal(createShotClockState(0, 10_000, 0), null);
  const clk = createShotClockState(1, 10_000, 25);
  assert.ok(clk);
  assert.equal(clk.deadlineAt, 35_000);
  assert.equal(computeShotClockRemainingMs(clk, 8_000), 25_000);
  assert.equal(computeShotClockRemainingMs(clk, 20_000), 15_000);
  assert.equal(isShotClockExpired(clk, 34_999), false);
  assert.equal(isShotClockExpired(clk, 35_000), true);

  const rebased = rebaseShotClockToLocal(clk, 12_000, 15_000);
  assert.ok(rebased);
  assert.equal(rebased.startedAt, 13_000);
  assert.equal(rebased.deadlineAt, 38_000);

  assert.equal(parseShotClockState({ seat: -1, startedAt: 1, deadlineAt: 2, durationMs: 1 }), null);
  assert.equal(parseShotClockState({ seat: 0, startedAt: 10, deadlineAt: 5, durationMs: 1000 }), null);
  assert.deepEqual(parseShotClockState(clk), clk);
});

test('applyShotClockTimeout enforces authoritative foul & ball-in-hand across snooker, eightBall, cards, and chase', () => {
  // 1. Snooker regular foul -> +4 pts to opponent and D-zone ball in hand
  const snooker = newFrame(11, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  const snkTimeout = applyShotClockTimeout(snooker);
  assert.ok(snkTimeout);
  assert.equal(snkTimeout.state.turn, 1);
  assert.equal(snkTimeout.state.scores[1], 4);
  assert.equal(snkTimeout.state.inHand, true);
  assert.equal(snkTimeout.state.inHandZone, 'd');
  assert.equal(snkTimeout.state.on[0], false);
  assert.ok(snkTimeout.calls.some((c) => c.k === 'foul' && c.reason === 'shotClock' && c.pts === 4));

  // 2. Snooker final black timeout ends frame immediately
  const respotBlack = { ...snooker, phase: 'respot' as const, scores: [50, 50], turn: 0 };
  const blackTimeout = applyShotClockTimeout(respotBlack);
  assert.ok(blackTimeout);
  assert.equal(blackTimeout.state.phase, 'over');
  assert.equal(blackTimeout.state.scores[1], 57);
  assert.equal(blackTimeout.state.winner, 1);

  // 2b. Snooker timeout after potting the last red (phase='reds', 0 reds left, onColour=true) transitions cleanly to colours/YELLOW
  const afterLastRed = { ...snooker, on: snooker.on.slice(), onColour: true, missCount: 2, turn: 0 };
  for (let i = 1; i <= 15; i++) afterLastRed.on[i] = false;
  const lastRedTimeout = applyShotClockTimeout(afterLastRed);
  assert.ok(lastRedTimeout);
  assert.equal(lastRedTimeout.state.phase, 'colours');
  assert.equal(lastRedTimeout.state.nextColour, 16);
  assert.equal(lastRedTimeout.state.onColour, false);
  assert.equal(lastRedTimeout.state.missCount, 0);
  assert.deepEqual(ballsOn(lastRedTimeout.state), [16]);

  // 3. Chinese 8-Ball break timeout -> kitchen inHand; post-break -> anywhere inHand
  const c8 = newFrame(12, 0, [0, 0], 1, { variant: 'chinese8', playerCount: 2 });
  const c8BreakTimeout = applyShotClockTimeout(c8);
  assert.ok(c8BreakTimeout);
  assert.equal(c8BreakTimeout.state.turn, 1);
  assert.equal(c8BreakTimeout.state.inHand, true);
  assert.equal(c8BreakTimeout.state.inHandZone, 'kitchen');
  const c8PlayTimeout = applyShotClockTimeout({ ...c8, shotNo: 3, inHand: false });
  assert.ok(c8PlayTimeout);
  assert.equal(c8PlayTimeout.state.inHandZone, 'anywhere');

  // 4. Cards mode timeout clears playedThisShot cleanly
  const cardsMatch = new Match(3, 19, { variant: 'cards', playerCount: 2 });
  const cardId = cardsMatch.state.cardState!.hands[0][0];
  cardsMatch.playCard(0, cardId);
  assert.equal(cardsMatch.state.cardState!.playedThisShot.length, 1);
  const cardsTimeout = cardsMatch.timeout(0);
  assert.ok(cardsTimeout);
  assert.equal(cardsTimeout.state.turn, 1);
  assert.equal(cardsTimeout.state.cardState!.playedThisShot.length, 0);

  // 5. 3P Chase9 break timeout -> kitchen; post-break -> anywhere; 3rd foul -> threeFouls frame loss
  const chaseMatch = new Match(3, 21, { variant: 'chase9', playerCount: 3 });
  const chaseBreakTimeout = applyShotClockTimeout(chaseMatch.state);
  assert.ok(chaseBreakTimeout);
  assert.equal(chaseBreakTimeout.state.inHandZone, 'kitchen');
  const chasePlayTimeout = applyShotClockTimeout({ ...chaseMatch.state, shotNo: 2, inHand: false });
  assert.ok(chasePlayTimeout);
  assert.equal(chasePlayTimeout.state.inHandZone, 'anywhere');
  const offender = chaseMatch.state.turn;
  chaseMatch.state.consecFouls[offender] = 2;
  const thirdFoul = chaseMatch.timeout(offender);
  assert.ok(thirdFoul);
  assert.equal(thirdFoul.state.phase, 'over');
  assert.equal(thirdFoul.state.lastChaseKind, 'threeFouls');
  assert.ok(thirdFoul.calls.some((c) => c.k === 'chase' && c.kind === 'threeFouls'));
});

test('Lobby drives server-authoritative shot clock across create, join, tick timeout, empty-room pause, and next frame', () => {
  let clockNow = 100_000;
  const lobby = new Lobby(() => clockNow);
  const p1 = new Peer();
  const p2 = new Peer();
  const spec = new Peer();

  // Reject invalid shotClockSec
  say(lobby, p1, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3, variant: 'chinese8', shotClockSec: 99 as 25 });
  assert.equal(p1.last()?.t, 'error');
  p1.clear();

  // Valid create with 20s shot clock
  say(lobby, p1, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3, variant: 'chinese8', shotClockSec: 20 });
  const createRoom = p1.last() as RoomMsg;
  assert.equal(createRoom.t, 'room');
  assert.equal(createRoom.shotClockSec, 20);
  assert.equal(createRoom.shotClock, null);

  say(lobby, spec, { t: 'spectate', v: PROTOCOL, name: 'Watcher', code: createRoom.code });
  say(lobby, p2, { t: 'join', v: PROTOCOL, name: 'Bob', code: createRoom.code });

  const startMsg = p1.msgs.findLast((m) => m.t === 'room') as RoomMsg;
  const specStart = spec.msgs.findLast((m) => m.t === 'room') as RoomMsg;
  assert.ok(startMsg.shotClock);
  assert.ok(specStart.shotClock);
  const initialTurn = startMsg.state!.turn;
  assert.equal(startMsg.shotClock.seat, initialTurn);
  assert.equal(startMsg.shotClock.durationMs, 20_000);
  assert.equal(startMsg.shotClock.deadlineAt, clockNow + 20_000);

  p1.clear();
  p2.clear();
  spec.clear();

  // Before deadline -> no timeout
  clockNow += 19_500;
  lobby.tick();
  assert.equal(p1.msgs.length, 0);

  // At deadline -> server emits authoritative timeout update and starts opponent clock
  clockNow += 600;
  lobby.tick();
  const update1 = p1.last();
  const update2 = p2.last();
  const updateSpec = spec.last();
  assert.equal(update1?.t, 'update');
  assert.equal(update2?.t, 'update');
  assert.equal(updateSpec?.t, 'update');
  if (update1?.t !== 'update') throw new Error('expected update');
  assert.equal(update1.state.turn, 1 - initialTurn);
  assert.equal(update1.state.inHand, true);
  assert.ok(update1.calls.some((c) => c.k === 'foul' && c.reason === 'shotClock'));
  assert.ok(update1.shotClock);
  assert.equal(update1.shotClock.seat, 1 - initialTurn);
  assert.equal(update1.shotClock.deadlineAt, clockNow + 20_000);

  // If all players drop, empty room pauses clock expiration, and rejoining shifts the deadline cleanly
  const p1Token = startMsg.token!;
  lobby.drop(p1);
  lobby.drop(p2);
  spec.clear();
  clockNow += 30_000;
  lobby.tick();
  assert.equal(spec.msgs.length, 0);

  const p1Rejoin = new Peer();
  say(lobby, p1Rejoin, { t: 'rejoin', v: PROTOCOL, code: createRoom.code, token: p1Token });
  const rejoinMsg = p1Rejoin.last() as RoomMsg;
  assert.equal(rejoinMsg.t, 'room');
  assert.ok(rejoinMsg.shotClock);
  assert.equal(rejoinMsg.shotClock.deadlineAt, clockNow + 20_000);
  // Immediate tick right after rejoin should NOT falsely time out the rejoining room
  p1Rejoin.clear();
  lobby.tick();
  assert.equal(p1Rejoin.msgs.length, 0);
});

test('LocalSession enables 25s shot clock for AI, disables for practice, and shifts deadline on pause', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 50_000 });

  let receivedClock: ShotClockState | null = null;
  const clockUpdates: Array<ShotClockState | null> = [];
  const timeoutUpdates: Array<{ calls: ReadonlyArray<{ k: string; reason?: string }> }> = [];
  const aiSession = new LocalSession(
    'ai',
    'Player1',
    3,
    'club',
    'standard',
    {
      onRoom: (room) => {
        receivedClock = room.shotClock ?? null;
      },
      onPlayers: () => {},
      onFrame: () => {},
      onShot: () => {},
      onUpdate: (_state, calls) => {
        timeoutUpdates.push({ calls });
      },
      onPose: () => {},
      onShotClock: (clk) => {
        receivedClock = clk;
        clockUpdates.push(clk);
      },
      onReject: () => {},
      onError: () => {},
    },
    { variant: 'snooker', aiRand: makeSeededRng(101) },
  );
  assert.equal(aiSession.shotClockSec, DEFAULT_SHOT_CLOCK_SEC);
  assert.ok(receivedClock !== null, 'initial AI shot clock must be active');
  const initialClock: ShotClockState = receivedClock;
  assert.equal(initialClock.startedAt, 50_000);
  assert.equal(initialClock.deadlineAt, 50_000 + DEFAULT_SHOT_CLOCK_SEC * 1000);

  t.mock.timers.tick(5_000);
  assert.equal(timeoutUpdates.length, 0, 'clock must not expire before 25s');

  aiSession.setPaused(true);
  t.mock.timers.tick(30_000);
  assert.equal(timeoutUpdates.length, 0, 'paused shot clock must not expire even after 30s');

  aiSession.setPaused(false);
  assert.ok(clockUpdates.length >= 1, 'unpausing after elapsed time must emit shifted shotClock');
  const shiftedClock = receivedClock as ShotClockState;
  assert.equal(shiftedClock.startedAt, initialClock.startedAt + 30_000);
  assert.equal(shiftedClock.deadlineAt, initialClock.deadlineAt + 30_000);

  t.mock.timers.tick(19_000);
  assert.equal(timeoutUpdates.length, 0, 'shifted clock must still have ~1s left after 24s active time');

  t.mock.timers.tick(1_500);
  assert.equal(timeoutUpdates.length, 1, 'shot clock must expire once shifted deadline passes');
  assert.ok(
    timeoutUpdates[0].calls.some((c) => c.k === 'foul' && c.reason === 'shotClock'),
    'expired local shot clock must emit shotClock foul call',
  );
  aiSession.dispose();

  let practiceClock: ShotClockState | null | 'unset' = 'unset';
  const practiceSession = new LocalSession(
    'practice',
    'Player1',
    1,
    'club',
    'standard',
    {
      onRoom: (room) => {
        practiceClock = room.shotClock ?? null;
      },
      onPlayers: () => {},
      onFrame: () => {},
      onShot: () => {},
      onUpdate: () => {},
      onPose: () => {},
      onReject: () => {},
      onError: () => {},
    },
    { variant: 'snooker', rng: makeSeededRng(102) },
  );
  assert.equal(practiceSession.shotClockSec, 0);
  assert.equal(practiceClock, null);
  practiceSession.dispose();
});

test('enhanced smoke plume maintains dense coverage and remains active well past 7 seconds', () => {
  const frame = newFrame(77, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  const seats = createSeatDisruptionStates(2, ['hongtashan', 'cohiba'], 'fixed');
  const res = validateAndConsumeDisruption({
    seat: 1,
    kind: 'smoke',
    seatStates: seats,
    drState: createInitialDrState(0),
    shooterSeat: 0,
    shooterActivity: 'aiming',
    phaseOver: false,
    chalkStock: 1,
    chalkColorHex: 0x5ea2e8,
    xz: frame.xz,
    on: frame.on,
    spec: VARIANTS.snooker.table,
    sight: { cueX: -1.1, cueZ: 0, dirX: 1, dirZ: 0, active: true },
    nowMs: 50_000,
    setupMode: 'fixed',
  });
  assert.equal(res.ok, true);
  if (!res.ok) throw new Error('expected ok');
  assert.ok(res.event.durationSec >= 9.5);
  assert.ok(res.event.opticalDepthCap >= 1.0);

  const fx = new DisruptionEffects();
  fx.spawnSmokePlume(res.event, 'fixed');
  assert.equal(fx.getActiveParticleCount(), 56);

  // Advance 6.5s -> should still be strongly active inside the plateau phase
  for (let i = 0; i < 65; i++) fx.update(0.1);
  assert.ok(
    fx.getActiveParticleCount() >= 45,
    `expected >= 45 active particles at 6.5s, got ${fx.getActiveParticleCount()}`,
  );

  // Advance another 8s -> all particles should have cleanly dissipated
  for (let i = 0; i < 80; i++) fx.update(0.1);
  assert.equal(fx.getActiveParticleCount(), 0);
  fx.dispose();
});

test('4-player chase9 shot-clock timeout wraps seat 3 -> seat 0, stays zero-sum, and enforces 3-foul loss', () => {
  const m = new Match(3, 41, { variant: 'chase9', playerCount: 4 });
  m.state.turn = 3;
  m.state.shotNo = 4;
  m.state.inHand = false;

  const t1 = m.timeout(3);
  assert.ok(t1);
  assert.equal(t1.state.turn, 0, 'timeout wraps seat 3 -> seat 0');
  assert.deepEqual(t1.state.scores, [1, 0, 0, -1]);
  assert.equal(
    t1.state.scores.reduce((a, b) => a + b, 0),
    0,
  );

  m.state.turn = 3;
  const t2 = m.timeout(3);
  assert.ok(t2);
  assert.deepEqual(t2.state.scores, [2, 0, 0, -2]);

  m.state.turn = 3;
  const t3 = m.timeout(3);
  assert.ok(t3);
  assert.equal(t3.state.phase, 'over');
  assert.equal(t3.state.winner, 0);
  assert.equal(t3.state.lastChaseKind, 'threeFouls');
  assert.deepEqual(t3.state.lastDeltas, [4, 0, 0, -4]);
  assert.deepEqual(t3.state.scores, [6, 0, 0, -6]);
  assert.equal(
    t3.state.scores.reduce((a, b) => a + b, 0),
    0,
  );
});
