import assert from 'node:assert/strict';
import test from 'node:test';

import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import {
  EMOTE_COOLDOWN_MS,
  EMOTE_DEFS,
  getEmoteDef,
  isAvatarActivity,
  isEmoteId,
  parseSeatPresence,
  poseToSeatPresence,
} from '../shared/avatar.ts';
import type { AvatarActivity, EmoteEvent, SeatPresence } from '../shared/avatar.ts';
import { makeSeededRng } from './helpers.ts';
import { CHALK_AI_THRESHOLD } from '../shared/chalk.ts';
import { DEFAULT_CUE_BAG } from '../shared/equipment.ts';
import { minElevation } from '../shared/cue.ts';
import type { ShotCmd } from '../shared/match.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, PlayerInfo, Pose, ServerMsg } from '../shared/protocol.ts';
import { ballsOn, defaultCuePlacement } from '../shared/rules.ts';
import type { Call, GameState } from '../shared/rules.ts';
import {
  AI_AIM_STEPS,
  AI_CHALK_STEPS,
  AI_CHALK_TICK_MS,
  AI_FEATHER_STEPS,
  AI_POSE_TICK_MS,
  AI_THINK_DELAY_MS,
  LocalSession,
  OnlineSession,
} from '../src/game/session.ts';
import type { RoomSnapshot } from '../src/game/session.ts';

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

function basePresence(overrides: Partial<SeatPresence> = {}): SeatPresence {
  return {
    m: 'standing',
    x: -1.4,
    z: 0.65,
    yaw: 0.35,
    ey: 1.62,
    cx: -0.9,
    cz: 0.1,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0.02,
    ...overrides,
  };
}

function makeShotCmd(
  s: GameState,
  dx: number,
  dz: number,
  speed: number,
  cue: [number, number] | null = null,
): ShotCmd {
  const xz = s.xz.slice();
  if (cue) [xz[0], xz[1]] = cue;
  const el = minElevation(xz, s.on, dx, dz, 0, 0);
  return { shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed }, nominated: -1, cue };
}

test('EMOTE_DEFS, type guards, and poseToSeatPresence preserve schema contracts', () => {
  assert.equal(EMOTE_COOLDOWN_MS, 3200);
  assert.deepEqual(
    EMOTE_DEFS.map((d) => d.id),
    ['hurry', 'taunt', 'applaud', 'shrug', 'apologize'],
  );
  assert.equal(getEmoteDef('hurry').labelZh, '催促出杆');
  assert.equal(getEmoteDef('taunt').shortLabelZh, '嘲讽');
  assert.equal(getEmoteDef('applaud').gazeTarget, 'ball');
  assert.equal(getEmoteDef('shrug').durationSec, 1.9);
  assert.equal(getEmoteDef('apologize').gazeTarget, 'opponent');
  assert.equal(getEmoteDef('apologize').etiquette, true);

  for (const id of ['hurry', 'taunt', 'applaud', 'shrug', 'apologize'] as const) {
    assert.equal(isEmoteId(id), true);
  }
  for (const bad of ['', 'wave', 'HURRY', null, 42, {}]) {
    assert.equal(isEmoteId(bad), false);
  }

  const activities: AvatarActivity[] = [
    'seated',
    'standing',
    'walking',
    'aiming',
    'chalking',
    'feathering',
    'stroking',
  ];
  for (const a of activities) assert.equal(isAvatarActivity(a), true);
  for (const bad of ['', 'idle', 'running', null, 1]) assert.equal(isAvatarActivity(bad), false);

  const aimingPose: Pose = {
    m: 1,
    ex: -1.5,
    ey: 0.34,
    ez: 0.25,
    cx: -0.9,
    cz: 0.1,
    dx: 0,
    dz: 1,
    el: 0.05,
    oa: 0.1,
    ob: -0.1,
    pull: 0.12,
  };
  const derivedAim = poseToSeatPresence(aimingPose);
  assert.equal(derivedAim.m, 'aiming');
  assert.equal(derivedAim.x, aimingPose.ex);
  assert.equal(derivedAim.z, aimingPose.ez);
  assert.equal(derivedAim.ey, aimingPose.ey);
  assert.ok(Math.abs(derivedAim.yaw - Math.PI / 2) < 1e-12);
  assert.equal('ch' in derivedAim, false);
  assert.deepEqual(parseSeatPresence(derivedAim), derivedAim);

  const standPose: Pose = { ...aimingPose, m: 0, ey: 1.62 };
  const derivedStand = poseToSeatPresence(standPose);
  assert.equal(derivedStand.m, 'standing');
  assert.equal(derivedStand.yaw, 0);

  const chalkPose: Pose = { ...aimingPose, m: 0, ch: 0.6 };
  const derivedChalk = poseToSeatPresence(chalkPose);
  assert.equal(derivedChalk.m, 'chalking');
  assert.equal(derivedChalk.yaw, 0);
  assert.equal(derivedChalk.ch, 0.6);

  const featherOverride = poseToSeatPresence(standPose, 'feathering');
  assert.equal(featherOverride.m, 'feathering');
  assert.ok(Math.abs(featherOverride.yaw - Math.PI / 2) < 1e-12);
});

test('parseSeatPresence validates all activities, boundaries, optional fields, and rejects malformed payloads', () => {
  const allActivities: AvatarActivity[] = [
    'seated',
    'standing',
    'walking',
    'aiming',
    'chalking',
    'feathering',
    'stroking',
  ];

  for (const m of allActivities) {
    const valid = basePresence({
      m,
      x: 3.9,
      z: -3.6,
      ch: m === 'chalking' ? 0.5 : 0,
      rest: m === 'aiming',
      slot: 'chair_A-1',
      seq: 1e9,
    });
    const parsed = parseSeatPresence({ ...valid, extraIgnored: 'nope' });
    assert.deepEqual(parsed, valid);
    assert.equal(Object.hasOwn(parsed, 'extraIgnored'), false);
  }

  assert.deepEqual(
    parseSeatPresence(basePresence({ ch: 1, seq: 0, slot: 'a'.repeat(32) })),
    basePresence({ ch: 1, seq: 0, slot: 'a'.repeat(32) }),
  );

  const invalidCases: unknown[] = [
    null,
    undefined,
    'standing',
    123,
    [],
    { ...basePresence(), m: 'dancing' },
    { ...basePresence(), x: Number.NaN },
    { ...basePresence(), z: Number.POSITIVE_INFINITY },
    { ...basePresence(), yaw: Number.NEGATIVE_INFINITY },
    { ...basePresence(), x: 99, z: 99 },
    { ...basePresence(), cx: 99, cz: 99 },
    { ...basePresence(), dx: 0, dz: 0 },
    { ...basePresence(), el: 99 },
    { ...basePresence(), oa: 99, ob: 99 },
    { ...basePresence(), pull: 99 },
    { ...basePresence(), ey: 100.001 },
    { ...basePresence(), cx: -100.001 },
    { ...basePresence(), pull: '0.1' },
    { ...basePresence(), ch: -0.001 },
    { ...basePresence(), ch: 1.001 },
    { ...basePresence(), ch: Number.NaN },
    { ...basePresence(), ch: '0.5' },
    { ...basePresence(), rest: 1 },
    { ...basePresence(), rest: 'true' },
    { ...basePresence(), slot: '' },
    { ...basePresence(), slot: 'a'.repeat(33) },
    { ...basePresence(), slot: 'chair 1' },
    { ...basePresence(), slot: 'chair/1' },
    { ...basePresence(), slot: 7 },
    { ...basePresence(), seq: -1 },
    { ...basePresence(), seq: 1.5 },
    { ...basePresence(), seq: 1e9 + 1 },
    { ...basePresence(), seq: Number.POSITIVE_INFINITY },
  ];

  for (const raw of invalidCases) {
    assert.equal(parseSeatPresence(raw), null, `expected invalid presence to be rejected: ${String(raw)}`);
  }
});

test('Lobby relays off-turn presence in 2P and 3P rooms, hydrates on rejoin, and clears on next frame', () => {
  const clock = { now: 2_000_000 };
  const lobby = new Lobby(() => clock.now);

  const a = new Peer();
  const b = new Peer();
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3 });
  const made = a.take('room');
  assert.equal(made.role, 'player');
  assert.equal('presences' in made, false, 'empty presence cache should be omitted');

  say(lobby, b, { t: 'join', v: PROTOCOL, name: 'Bob', code: made.code });
  const aRoom = a.take('room');
  const bRoom = b.take('room');
  assert.equal(bRoom.role, 'player');
  assert.ok(aRoom.state && bRoom.state);

  const waitingSeat = 1 - aRoom.state.turn;
  const waitingPeer = waitingSeat === 0 ? a : b;
  const activePeer = waitingSeat === 0 ? b : a;
  const offTurnPresence = basePresence({ m: 'seated', slot: 'seat_west', seq: 4 });
  const expectedRelayed = { ...offTurnPresence, seq: 1 };

  say(lobby, waitingPeer, { t: 'presence', p: offTurnPresence });
  assert.deepEqual(activePeer.take('presence'), { t: 'presence', seat: waitingSeat, p: expectedRelayed });
  assert.equal(waitingPeer.inbox.length, 0, 'presence must not echo back to sender');

  say(lobby, waitingPeer, { t: 'presence', p: { ...offTurnPresence, seq: 1e9 } });
  const normalizedSeq = activePeer.take('presence');
  assert.equal(normalizedSeq.p.seq, 2, 'server enforces monotonic seq and blocks client seq=1e9 lockout');

  lobby.handle(waitingPeer, JSON.stringify({ t: 'presence', p: { ...offTurnPresence, x: 999 } }));
  lobby.handle(waitingPeer, JSON.stringify({ t: 'presence', p: { ...offTurnPresence, m: 'flying' } }));
  assert.equal(activePeer.inbox.length, 0, 'malformed presence must be silently dropped');
  assert.equal(waitingPeer.inbox.length, 0, 'malformed presence must not emit error');

  const reconnected = new Peer();
  const activeToken = waitingSeat === 0 ? bRoom.token : made.token;
  say(lobby, reconnected, { t: 'rejoin', v: PROTOCOL, code: made.code.toLowerCase(), token: activeToken });
  const hydrated = reconnected.take('room');
  assert.ok(Array.isArray(hydrated.presences));
  assert.deepEqual(hydrated.presences[waitingSeat], { ...offTurnPresence, seq: 2 });
  assert.equal(hydrated.presences[1 - waitingSeat], null);

  const currentA = waitingSeat === 0 ? a : reconnected;
  const currentB = waitingSeat === 0 ? reconnected : b;
  say(lobby, currentA, { t: 'concede' });
  currentA.take('update');
  currentB.take('update');
  say(lobby, currentA, { t: 'next' });
  say(lobby, currentB, { t: 'next' });
  currentA.take('frame');
  currentB.take('frame');

  const afterReset = new Peer();
  say(lobby, afterReset, { t: 'rejoin', v: PROTOCOL, code: made.code, token: made.token });
  assert.equal('presences' in afterReset.take('room'), false, 'new frame clears cached presences');

  const p0 = new Peer();
  const p1 = new Peer();
  const p2 = new Peer();
  say(lobby, p0, { t: 'create', v: PROTOCOL, name: 'P0', bestOf: 3, variant: 'chase9', playerCount: 3 });
  const r3 = p0.take('room');
  say(lobby, p1, { t: 'join', v: PROTOCOL, name: 'P1', code: r3.code });
  const p1Room = p1.take('room');
  assert.equal(p1Room.role, 'player');
  p0.take('players');
  p1.take('players');
  say(lobby, p2, { t: 'join', v: PROTOCOL, name: 'P2', code: r3.code });
  p0.take('room');
  p1.take('room');
  p2.take('room');

  const walkP2 = basePresence({ m: 'walking', x: 1.9, z: -0.4, seq: 11 });
  const chalkP0 = basePresence({ m: 'chalking', ch: 0.72, seq: 3 });
  const expectedWalkP2 = { ...walkP2, seq: 1 };
  const expectedChalkP0 = { ...chalkP0, seq: 1 };
  say(lobby, p2, { t: 'presence', p: walkP2 });
  assert.deepEqual(p0.take('presence'), { t: 'presence', seat: 2, p: expectedWalkP2 });
  assert.deepEqual(p1.take('presence'), { t: 'presence', seat: 2, p: expectedWalkP2 });
  assert.equal(p2.inbox.length, 0);

  say(lobby, p0, { t: 'presence', p: chalkP0 });
  assert.deepEqual(p1.take('presence'), { t: 'presence', seat: 0, p: expectedChalkP0 });
  assert.deepEqual(p2.take('presence'), { t: 'presence', seat: 0, p: expectedChalkP0 });

  const p1Back = new Peer();
  say(lobby, p1Back, { t: 'rejoin', v: PROTOCOL, code: r3.code, token: p1Room.token });
  const p1Hydrated = p1Back.take('room');
  assert.deepEqual(p1Hydrated.presences, [expectedChalkP0, null, expectedWalkP2]);
});

test('Lobby syncs cueStyle loadout on create, join, and loadout updates and enforces emote cooldown', () => {
  const clock = { now: 5_000_000 };
  const lobby = new Lobby(() => clock.now);
  const a = new Peer();
  const b = new Peer();

  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3, cueStyle: 'carbon' });
  const made = a.take('room');
  assert.equal(made.players[0].cueStyle, 'carbon');
  assert.equal('cueStyle' in made.players[1], false);

  say(lobby, b, { t: 'join', v: PROTOCOL, name: 'Bob', code: made.code, cueStyle: 'imperial' });
  const startA = a.take('room');
  const startB = b.take('room');
  assert.deepEqual(
    startA.players.map((p) => p.cueStyle),
    ['carbon', 'imperial'],
  );
  assert.deepEqual(startB.players, startA.players);

  say(lobby, b, { t: 'loadout', cueStyle: 'rosewood' });
  assert.deepEqual(
    a.take('players').players.map((p) => p.cueStyle),
    ['carbon', 'rosewood'],
  );
  assert.deepEqual(
    b.take('players').players.map((p) => p.cueStyle),
    ['carbon', 'rosewood'],
  );

  lobby.handle(a, JSON.stringify({ t: 'loadout', cueStyle: 'laser-cue' }));
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
  assert.equal(b.inbox.length, 0);

  lobby.handle(a, JSON.stringify({ t: 'emote', emote: 'dab' }));
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
  assert.equal(b.inbox.length, 0);

  say(lobby, a, { t: 'emote', emote: 'hurry' });
  assert.deepEqual(a.take('emote'), { t: 'emote', seat: 0, emote: 'hurry', ts: 5_000_000, serverNow: 5_000_000 });
  assert.deepEqual(b.take('emote'), { t: 'emote', seat: 0, emote: 'hurry', ts: 5_000_000, serverNow: 5_000_000 });

  clock.now += EMOTE_COOLDOWN_MS - 1;
  say(lobby, a, { t: 'emote', emote: 'taunt' });
  assert.equal(a.inbox.length, 0, 'emote inside cooldown must be silently dropped');
  assert.equal(b.inbox.length, 0);

  say(lobby, b, { t: 'emote', emote: 'applaud' });
  assert.deepEqual(a.take('emote'), { t: 'emote', seat: 1, emote: 'applaud', ts: clock.now, serverNow: clock.now });
  assert.deepEqual(b.take('emote'), { t: 'emote', seat: 1, emote: 'applaud', ts: clock.now, serverNow: clock.now });

  clock.now += 1;
  say(lobby, a, { t: 'emote', emote: 'shrug' });
  assert.deepEqual(a.take('emote'), {
    t: 'emote',
    seat: 0,
    emote: 'shrug',
    ts: 5_000_000 + EMOTE_COOLDOWN_MS,
    serverNow: 5_000_000 + EMOTE_COOLDOWN_MS,
  });
  assert.deepEqual(b.take('emote'), {
    t: 'emote',
    seat: 0,
    emote: 'shrug',
    ts: 5_000_000 + EMOTE_COOLDOWN_MS,
    serverNow: 5_000_000 + EMOTE_COOLDOWN_MS,
  });
});

test('LocalSession assigns distinct AI cueStyles, supports sendLoadout, and enforces local sendEmote cooldown', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });

  const cases = [
    ['club', ['maple', 'rosewood']],
    ['county', ['rosewood', 'carbon']],
    ['pro', ['ivory', 'imperial']],
  ] as const;

  for (const [difficulty, expectedAiCues] of cases) {
    const playersUpdates: PlayerInfo[][] = [];
    const emotes: EmoteEvent[] = [];

    const session = new LocalSession(
      'ai',
      'Hero',
      3,
      difficulty,
      'standard',
      {
        onRoom: () => {},
        onPlayers: (players) => {
          playersUpdates.push(players);
        },
        onFrame: () => {},
        onShot: () => {},
        onUpdate: () => {},
        onPose: () => {},
        onEmote: (ev) => {
          emotes.push(ev);
        },
        onReject: () => {},
        onError: () => assert.fail('unexpected error'),
      },
      { variant: 'chase9', playerCount: 3, localCueStyle: 'classic', aiRand: makeSeededRng(301) },
    );

    assert.deepEqual(
      session.players.map((p) => p.cueStyle),
      ['classic', expectedAiCues[0], expectedAiCues[1]],
    );

    session.sendLoadout('imperial');
    assert.equal(session.players[0].cueStyle, 'imperial');
    assert.equal(playersUpdates.length, 1);
    assert.equal(playersUpdates[0][0].cueStyle, 'imperial');

    session.sendEmote('hurry');
    assert.equal(emotes.length, 1);
    assert.equal(emotes[0].seat, 0);
    assert.equal(emotes[0].emote, 'hurry');

    t.mock.timers.tick(EMOTE_COOLDOWN_MS - 10);
    session.sendEmote('taunt');
    assert.equal(emotes.length, 1, 'local sendEmote must respect EMOTE_COOLDOWN_MS');

    t.mock.timers.tick(10);
    session.sendEmote('applaud');
    assert.equal(emotes.length, 2);
    assert.equal(emotes[1].emote, 'applaud');

    session.dispose();
  }
});

test('LocalSession AI emits timed chalking presence before onChalk, then feathering/aiming presence before onShot, and cleans up on dispose', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });

  let latest: GameState | null = null;
  type TimelineEntry =
    | { kind: 'presence'; seat: number; presence: SeatPresence }
    | { kind: 'chalk'; seat: number; chalk: number }
    | { kind: 'shot'; seat: number };

  let recording = false;
  const timeline: TimelineEntry[] = [];
  let chalkDone = false;

  const session = new LocalSession(
    'ai',
    'Human',
    1,
    'club',
    'standard',
    {
      onRoom: (r) => {
        latest = r.state;
      },
      onPlayers: () => {},
      onFrame: (s) => {
        latest = s;
      },
      onShot: (seat, _cmd, res) => {
        latest = res.state;
        if (recording && seat === 1) {
          timeline.push({ kind: 'shot', seat });
        }
      },
      onUpdate: (s) => {
        latest = s;
      },
      onPose: () => {},
      onPresence: (seat, presence) => {
        assert.deepEqual(parseSeatPresence(presence), presence, 'AI presence must pass parseSeatPresence');
        if (recording && seat === 1) {
          timeline.push({ kind: 'presence', seat, presence });
        }
      },
      onChalk: (seat, chalk) => {
        if (seat === 1) {
          chalkDone = true;
          if (recording) timeline.push({ kind: 'chalk', seat, chalk });
        }
      },
      onReject: () => assert.fail('AI test shot should not be rejected'),
      onError: () => assert.fail('AI test should not error'),
    },
    { variant: 'snooker', aiRand: makeSeededRng(302) },
  );

  assert.ok(latest !== null);

  for (let guard = 0; guard < 40 && !chalkDone; guard++) {
    const cur: GameState = latest;
    if (cur.phase === 'over') break;
    if (cur.turn === 0) {
      if (cur.canPutBack) {
        session.decide('putBack');
      } else {
        const placement = cur.inHand ? defaultCuePlacement(cur) : null;
        const from = placement ?? [cur.xz[0], cur.xz[1]];
        const on = ballsOn(cur);
        const target = on[0] ?? 1;
        const dx = cur.xz[target * 2] - from[0];
        const dz = cur.xz[target * 2 + 1] - from[1];
        session.shoot(makeShotCmd(cur, dx, dz, 0.8, placement));
      }
    }

    const nextState: GameState = latest;
    const expectAiChalk = nextState.phase !== 'over' && nextState.turn === 1 && nextState.chalk[1] < CHALK_AI_THRESHOLD;
    if (expectAiChalk) {
      recording = true;
      timeline.length = 0;
    }

    session.onShotPlaybackDone();
    t.mock.timers.tick(AI_THINK_DELAY_MS + 20);
    if (expectAiChalk) {
      for (let step = 0; step < AI_CHALK_STEPS + 1; step++) {
        t.mock.timers.tick(AI_CHALK_TICK_MS);
      }
    }
    const poseSteps = AI_AIM_STEPS + AI_FEATHER_STEPS + 1;
    for (let step = 0; step < poseSteps; step++) {
      t.mock.timers.tick(AI_POSE_TICK_MS);
    }
  }

  assert.equal(chalkDone, true, 'AI must reach chalking threshold and chalk');

  const chalkIdx = timeline.findIndex((e) => e.kind === 'chalk');
  const shotIdx = timeline.findIndex((e) => e.kind === 'shot');
  assert.ok(chalkIdx > 0, 'chalking presence ticks must precede onChalk');
  assert.ok(shotIdx > chalkIdx, 'aiming/feathering presence ticks must precede onShot');

  const beforeChalk = timeline.slice(0, chalkIdx);
  assert.equal(beforeChalk.length, 8, 'AI chalking emits 8 timed ticks');
  const chValues: number[] = [];
  let prevSeq = 0;
  for (const entry of beforeChalk) {
    assert.equal(entry.kind, 'presence');
    assert.equal(entry.presence.m, 'chalking');
    assert.ok(typeof entry.presence.ch === 'number');
    chValues.push(entry.presence.ch);
    assert.ok((entry.presence.seq ?? 0) > prevSeq);
    prevSeq = entry.presence.seq ?? 0;
  }
  assert.equal(chValues[0], 0.08);
  assert.equal(chValues[chValues.length - 1], 1);
  for (let i = 1; i < chValues.length; i++) {
    assert.ok(chValues[i] > chValues[i - 1], 'ch must increase monotonically during chalking');
  }

  const betweenChalkAndShot = timeline.slice(chalkIdx + 1, shotIdx);
  assert.equal(betweenChalkAndShot.length, AI_AIM_STEPS + AI_FEATHER_STEPS);
  const activities = betweenChalkAndShot.map((e) => (e.kind === 'presence' ? e.presence.m : ''));
  assert.ok(activities.includes('aiming'), 'AI emits aiming presence first so opponent can observe and disrupt');
  assert.ok(activities.includes('feathering'), 'AI emits feathering presence right before striking');
  const firstFeather = activities.indexOf('feathering');
  assert.equal(firstFeather, AI_AIM_STEPS);
  assert.ok(
    activities.slice(0, firstFeather).every((a) => a === 'aiming') &&
      activities.slice(firstFeather).every((a) => a === 'feathering'),
    'AI transitions cleanly from aiming to feathering',
  );
  for (const entry of betweenChalkAndShot) {
    assert.equal(entry.kind, 'presence');
    assert.ok((entry.presence.seq ?? 0) > prevSeq);
    prevSeq = entry.presence.seq ?? 0;
  }

  const beforeDisposeCount = timeline.length;
  session.dispose();
  t.mock.timers.tick(3000);
  assert.equal(timeline.length, beforeDisposeCount, 'dispose must cancel all AI timers cleanly');
});

test('LocalSession AI reactions emit taunt/shrug on human foul, applaud on big break/run, respect cooldown, and cancel on dispose', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });

  const emotes: EmoteEvent[] = [];
  const session = new LocalSession(
    'ai',
    'Human',
    1,
    'county',
    'standard',
    {
      onRoom: () => {},
      onPlayers: () => {},
      onFrame: () => {},
      onShot: () => {},
      onUpdate: () => {},
      onPose: () => {},
      onEmote: (ev) => {
        emotes.push(ev);
      },
      onReject: () => {},
      onError: () => assert.fail('unexpected error'),
    },
    { variant: 'chinese8', aiRand: makeSeededRng(303) },
  );

  const foulCalls: Call[] = [{ k: 'foul', pts: 0, reason: 'noHit', to: 1 }];
  session.triggerAiReaction(foulCalls, 0);
  t.mock.timers.tick(400);
  assert.equal(emotes.length, 1);
  assert.equal(emotes[0].seat, 1);
  assert.ok(emotes[0].emote === 'taunt' || emotes[0].emote === 'shrug');

  const potRunCalls: Call[] = [
    { k: 'pot', ball: 1, pts: 1 },
    { k: 'pot', ball: 2, pts: 1 },
    { k: 'pot', ball: 3, pts: 1 },
  ];
  session.triggerAiReaction(potRunCalls, 0);
  t.mock.timers.tick(400);
  assert.equal(emotes.length, 1, 'AI reaction respects EMOTE_COOLDOWN_MS');

  t.mock.timers.tick(EMOTE_COOLDOWN_MS);
  session.triggerAiReaction(potRunCalls, 0);
  t.mock.timers.tick(400);
  assert.equal(emotes.length, 2);
  assert.equal(emotes[1].seat, 1);
  assert.equal(emotes[1].emote, 'applaud');

  t.mock.timers.tick(EMOTE_COOLDOWN_MS);
  session.triggerAiReaction(foulCalls, 0);
  session.dispose();
  t.mock.timers.tick(1000);
  assert.equal(emotes.length, 2, 'dispose must cancel pending AI reaction timer');
});

test('OnlineSession throttles same-activity presence, flushes activity changes immediately, and forwards room/presence/emote/loadout', () => {
  const sent: ClientMsg[] = [];
  const listeners = new Map<string, Array<(ev: unknown) => void>>();

  class FakeWebSocket {
    static readonly OPEN = 1;
    readyState = 1;
    constructor(_url: string) {}
    addEventListener(type: string, fn: (ev: unknown) => void): void {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    }
    send(raw: string): void {
      sent.push(JSON.parse(raw) as ClientMsg);
    }
    close(): void {
      this.readyState = 3;
    }
  }

  const prevWS = globalThis.WebSocket;
  const prevLoc = (globalThis as Record<string, unknown>).location;
  const prevPerfNow = performance.now;
  let fakeNow = 1000;

  (globalThis as Record<string, unknown>).WebSocket = FakeWebSocket;
  (globalThis as Record<string, unknown>).location = { protocol: 'http:', host: 'localhost:3000' };
  performance.now = () => fakeNow;

  const rooms: RoomSnapshot[] = [];
  const presences: Array<{ seat: number; p: SeatPresence }> = [];
  const emotes: EmoteEvent[] = [];

  let session: OnlineSession | null = null;
  try {
    session = new OnlineSession(
      { kind: 'create', name: 'Alice', bestOf: 3, variant: 'snooker', cueStyle: 'ivory' },
      {
        onRoom: (r) => rooms.push(r),
        onPlayers: () => {},
        onFrame: () => {},
        onShot: () => {},
        onUpdate: () => {},
        onPose: () => {},
        onPresence: (seat, p) => presences.push({ seat, p }),
        onEmote: (ev) => emotes.push(ev),
        onReject: () => {},
        onError: () => {},
      },
    );

    for (const fn of listeners.get('open') ?? []) fn({});
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], {
      t: 'create',
      v: PROTOCOL,
      name: 'Alice',
      bestOf: 3,
      variant: 'snooker',
      cueStyle: 'ivory',
    });

    const pWalk1 = basePresence({ m: 'walking', x: -1.1, seq: 1 });
    const pWalk2 = basePresence({ m: 'walking', x: -1.0, seq: 2 });
    const pChalk = basePresence({ m: 'chalking', ch: 0.5, seq: 3 });
    const pChalk2 = basePresence({ m: 'chalking', ch: 0.7, seq: 4 });

    session.sendPresence(pWalk1);
    fakeNow += 20;
    session.sendPresence(pWalk2);
    fakeNow += 10;
    session.sendPresence(pChalk);
    fakeNow += 70;
    session.sendPresence(pChalk2);

    const sentPresences = sent.filter((m): m is Extract<ClientMsg, { t: 'presence' }> => m.t === 'presence');
    assert.deepEqual(
      sentPresences.map((m) => m.p.seq),
      [1, 3, 4],
      'same-activity within 65ms is throttled, activity transitions flush immediately, and >65ms flushes again',
    );

    session.sendEmote('applaud');
    session.sendLoadout('carbon');
    assert.deepEqual(sent[sent.length - 2], { t: 'emote', emote: 'applaud' });
    assert.deepEqual(sent[sent.length - 1], { t: 'loadout', cueStyle: 'carbon' });

    const emitServer = (msg: ServerMsg): void => {
      for (const fn of listeners.get('message') ?? []) fn({ data: JSON.stringify(msg) });
    };

    const cached = basePresence({ m: 'seated', slot: 'chair_1' });
    emitServer({
      t: 'room',
      role: 'player',
      code: 'ABCDE',
      seat: 0,
      token: 'tok',
      bestOf: 3,
      variant: 'snooker',
      playerCount: 2,
      tableTier: 'club',
      setupMode: 'fixed',
      handicap: false,
      handicapPlan: null,
      seatBags: [{ ...DEFAULT_CUE_BAG }, { ...DEFAULT_CUE_BAG }],
      players: [
        { name: 'Alice', online: true, ready: false, cueStyle: 'ivory' },
        { name: 'Bob', online: true, ready: false, cueStyle: 'maple' },
      ],
      spectators: [],
      state: null,
      presences: [null, cached],
    });
    assert.equal(rooms.length, 1);
    assert.deepEqual(rooms[0].presences, [null, cached]);

    emitServer({ t: 'presence', seat: 1, p: pChalk });
    assert.deepEqual(presences, [{ seat: 1, p: pChalk }]);

    emitServer({ t: 'emote', seat: 1, emote: 'hurry', ts: 42_000, serverNow: 42_000 });
    assert.deepEqual(emotes, [{ seat: 1, emote: 'hurry', ts: 42_000 }]);

    session.dispose();
  } finally {
    session?.dispose();
    (globalThis as Record<string, unknown>).WebSocket = prevWS;
    if (prevLoc === undefined) {
      delete (globalThis as Record<string, unknown>).location;
    } else {
      (globalThis as Record<string, unknown>).location = prevLoc;
    }
    performance.now = prevPerfNow;
  }
});

test('Lobby releases pre-match vacant seats, blocks self-join ghosting, clears presence on drop, and ignores pre-match presence/emotes', () => {
  const clock = { now: 3_000_000 };
  const lobby = new Lobby(() => clock.now);

  const a = new Peer();
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'Host', bestOf: 3, variant: 'chase9', playerCount: 3 });
  const created = a.take('room');
  assert.equal(created.seat, 0);
  assert.equal(created.state, null);

  say(lobby, a, { t: 'join', v: PROTOCOL, name: 'Ghost', code: created.code });
  assert.equal(a.take('error').code, 'bad', 'same connection cannot self-join its own room');

  say(lobby, a, { t: 'presence', p: basePresence({ m: 'chalking', ch: 0.5 }) });
  say(lobby, a, { t: 'emote', emote: 'hurry' });
  assert.equal(a.inbox.length, 0, 'pre-match lobby ignores presence and emotes');

  const b = new Peer();
  say(lobby, b, { t: 'join', v: PROTOCOL, name: 'Bob', code: created.code });
  assert.equal(b.take('room').seat, 1);
  a.take('players');
  b.take('players');

  lobby.drop(b);
  const afterDrop = a.take('players');
  assert.equal(afterDrop.players[1].online, false);

  const c = new Peer();
  say(lobby, c, { t: 'join', v: PROTOCOL, name: 'Carol', code: created.code });
  assert.equal(c.take('room').seat, 1, 'released pre-match seat 1 is cleanly reused instead of skipping to seat 2');
  assert.equal(a.take('players').players.filter((p) => p.online).length, 2);

  const d = new Peer();
  say(lobby, d, { t: 'join', v: PROTOCOL, name: 'Dave', code: created.code });
  const startA = a.take('room');
  assert.equal(startA.role, 'player');
  assert.ok(startA.state !== null, 'match starts only when all 3 seats have live connections');
  assert.equal('presences' in startA, false, 'fresh match has clean presence cache');

  say(lobby, c, { t: 'presence', p: basePresence({ m: 'chalking', ch: 0.4, seq: 1 }) });
  a.take('presence');
  lobby.drop(c);
  const rejoinA = new Peer();
  say(lobby, rejoinA, { t: 'rejoin', v: PROTOCOL, code: created.code.toLowerCase(), token: startA.token });
  const hydrated = rejoinA.take('room');
  assert.equal(hydrated.presences?.[1] ?? null, null, 'dropping clears stale presence from room snapshot');
});
