import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CLIENT_MSG_ROLE_POLICY, Lobby, ROOM_TTL_MS } from '../server/lobby.ts';
import type { Conn, OnlineFrameEvent, OnlineMatchEvent, OnlineShotEvent } from '../server/lobby.ts';
import { EMOTE_COOLDOWN_MS } from '../shared/avatar.ts';
import type { SeatPresence } from '../shared/avatar.ts';
import { DEFAULT_CIGARETTE_ID } from '../shared/cigarettes.ts';
import { BAULK_X } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import { DEFAULT_CUE_BAG, resolveShotPhysics } from '../shared/equipment.ts';
import type { CueBagSpec } from '../shared/equipment.ts';
import { MAX_SHOT_SECONDS, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { World } from '../shared/physics.ts';
import { isCueStyleId, normalizeUsername } from '../shared/progression.ts';
import { MAX_SPECTATORS, PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, Pose, ServerMsg } from '../shared/protocol.ts';
import type { GameState } from '../shared/rules.ts';
import { computeTpa } from '../shared/telemetry.ts';

type Of<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

/** A connection that records what it is sent. */
class Peer implements Conn {
  readonly inbox: ServerMsg[] = [];
  closed = false;

  send(msg: ServerMsg): void {
    // What a real peer sees went over the wire as JSON.
    this.inbox.push(JSON.parse(JSON.stringify(msg)));
  }

  close(): void {
    this.closed = true;
  }

  /** Removes and returns the oldest message of the given type, discarding the ones before it. */
  take<T extends ServerMsg['t']>(t: T): Of<T> {
    while (this.inbox.length > 0) {
      const m = this.inbox.shift();
      if (m?.t === t) return m as Of<T>;
    }
    throw new Error(`no '${t}' message`);
  }
}

interface Table {
  lobby: Lobby;
  clock: { now: number };
  a: Peer;
  b: Peer;
  code: string;
  state: GameState;
  tokens: [string, string];
}

const say = (lobby: Lobby, peer: Peer, msg: ClientMsg): void => lobby.handle(peer, JSON.stringify(msg));

/** Two players seated at a fresh table. */
function table(): Table {
  const clock = { now: 1_000_000 };
  const lobby = new Lobby(() => clock.now);
  const a = new Peer();
  const b = new Peer();
  say(lobby, a, { t: 'create', v: PROTOCOL, name: ' Ann\u0007 ', bestOf: 3 });
  const made = a.take('room');
  assert.equal(made.role, 'player');
  say(lobby, b, { t: 'join', v: PROTOCOL, name: '小明', code: made.code.toLowerCase() });
  const forA = a.take('room');
  const forB = b.take('room');
  assert.equal(forB.role, 'player');
  assert.ok(forA.state && forB.state);
  assert.deepEqual(forA.state, forB.state);
  return { lobby, clock, a, b, code: made.code, state: forB.state, tokens: [made.token, forB.token] };
}

/** A soft stroke from the D straight up the table. */
function breakOff(s: GameState): ShotCmd {
  const cue: [number, number] = [BAULK_X - 0.1, 0.2];
  const xz = s.xz.slice();
  [xz[0], xz[1]] = cue;
  const el = minElevation(xz, s.on, 1, -0.07, 0, 0);
  return {
    shot: { dx: 1, dz: -0.07, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 2.5 },
    nominated: -1,
    cue,
  };
}

test('creating and joining a room seats two players and starts the match', () => {
  const lobby = new Lobby();
  const a = new Peer();
  say(lobby, a, { t: 'create', v: PROTOCOL, name: ' Ann\u0007 ', bestOf: 5 });
  const made = a.take('room');
  assert.match(made.code, /^[A-HJ-NP-Z2-9]{5}$/);
  assert.equal(made.seat, 0);
  assert.equal(made.bestOf, 5);
  assert.equal(made.state, null);
  assert.deepEqual(made.players, [
    { name: 'Ann', online: true, ready: false },
    { name: '', online: false, ready: false },
  ]);

  const b = new Peer();
  say(lobby, b, { t: 'join', v: PROTOCOL, name: '', code: ` ${made.code.toLowerCase()} ` });
  const joined = b.take('room');
  assert.equal(joined.seat, 1);
  assert.notEqual(joined.token, made.token);
  assert.deepEqual(
    joined.players.map((p) => p.name),
    ['Ann', 'Player 2'],
  );
  assert.ok(joined.state?.inHand);
  assert.deepEqual(a.take('room').state, joined.state);

  const c = new Peer();
  say(lobby, c, { t: 'join', v: PROTOCOL, name: 'Cy', code: made.code });
  assert.deepEqual(c.take('error'), { t: 'error', code: 'full' });
  say(lobby, c, { t: 'join', v: PROTOCOL, name: 'Cy', code: 'ZZZZZ' });
  assert.deepEqual(c.take('error'), { t: 'error', code: 'noRoom' });
  say(lobby, c, { t: 'create', v: PROTOCOL + 1, name: 'Cy', bestOf: 3 });
  assert.deepEqual(c.take('error'), { t: 'error', code: 'version' });
  say(lobby, c, { t: 'create', v: PROTOCOL, name: 'Cy', bestOf: 4 });
  assert.deepEqual(c.take('error'), { t: 'error', code: 'bad' });
});

test('junk does no harm', () => {
  const { lobby, a, state } = table();
  const stranger = new Peer();
  for (const raw of ['', 'null', '[1,2]', '{"t":"shoot"}', '{"t":7}', '{"t":"pose","p":{"m":1}}'])
    lobby.handle(stranger, raw);
  assert.ok(stranger.inbox.every((m) => m.t === 'error'));
  for (const raw of ['{"t":"shoot","cmd":{"shot":{}}}', '{"t":"decide","what":"cheat"}', '{"t":"next"}']) {
    lobby.handle(a, raw);
    assert.deepEqual(a.take('reject').state, state);
  }
  lobby.handle(a, '{"t":"dance"}');
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
});

test('a stroke is sent to both players with its result, and the room then waits for it to be watched', () => {
  const { lobby, clock, a, b, state } = table();
  const striker = state.turn === 0 ? a : b;
  const waiting = state.turn === 0 ? b : a;
  const cmd = breakOff(state);

  say(lobby, waiting, { t: 'shoot', cmd });
  assert.deepEqual(waiting.take('reject').state, state);

  say(lobby, striker, { t: 'shoot', cmd });
  const seen = waiting.take('shot');
  assert.deepEqual(striker.take('shot'), seen);
  assert.equal(seen.seat, state.turn);
  assert.deepEqual(seen.cmd, cmd);
  assert.equal(seen.result.state.shotNo, 1);
  assert.ok(seen.result.duration > 1);

  const next = seen.result.state;
  const mover = next.turn === 0 ? a : b;
  const again: ShotCmd = { ...breakOff(next), cue: next.inHand ? [BAULK_X - 0.1, 0.2] : null };
  say(lobby, mover, { t: 'shoot', cmd: again });
  assert.deepEqual(mover.take('reject').state, next, 'too soon: the first stroke is still running');
  clock.now += seen.result.duration * 1000;
  say(lobby, mover, { t: 'shoot', cmd: again });
  assert.equal(mover.take('shot').result.state.shotNo, 2);
});

test('poses are relayed to the opponent only, and only when well formed', () => {
  const { lobby, a, b } = table();
  const p: Pose = {
    m: 1,
    ex: 0,
    ey: 1.6,
    ez: 2,
    cx: -1,
    cz: 0.1,
    dx: 1,
    dz: 0,
    el: 0.05,
    oa: 0.1,
    ob: -0.2,
    pull: 0.08,
  };
  say(lobby, a, { t: 'pose', p });
  assert.deepEqual(b.take('pose'), { t: 'pose', seat: 0, p });
  assert.equal(a.inbox.length, 0);
  lobby.handle(a, JSON.stringify({ t: 'pose', p: { ...p, ex: 'left', extra: 1 } }));
  lobby.handle(a, JSON.stringify({ t: 'pose', p: { ...p, ey: 1e9 } }));
  assert.equal(b.inbox.length, 0);
  say(lobby, a, { t: 'ping', ts: 42 });
  assert.deepEqual(a.take('pong'), { t: 'pong', ts: 42 });
});

test('a player who drops out keeps the seat and comes back to the game as it stands', () => {
  const { lobby, a, b, code, state, tokens } = table();
  lobby.drop(b);
  assert.deepEqual(
    a.take('players').players.map((p) => p.online),
    [true, false],
  );

  const thief = new Peer();
  say(lobby, thief, { t: 'rejoin', v: PROTOCOL, code, token: tokens[0].replace(/.$/, 'x') });
  assert.deepEqual(thief.take('error'), { t: 'error', code: 'noRoom' });

  const b2 = new Peer();
  say(lobby, b2, { t: 'rejoin', v: PROTOCOL, code, token: tokens[1] });
  const back = b2.take('room');
  assert.equal(back.seat, 1);
  assert.deepEqual(back.state, state);
  assert.deepEqual(
    a.take('players').players.map((p) => p.online),
    [true, true],
  );

  // The same seat opened in a second tab takes over from the first.
  const b3 = new Peer();
  say(lobby, b3, { t: 'rejoin', v: PROTOCOL, code, token: tokens[1] });
  assert.ok(b2.closed);
  assert.equal(b3.take('room').seat, 1);
  lobby.drop(b2);
  assert.deepEqual(
    a.take('players').players.map((p) => p.online),
    [true, true],
    'the stale connection closing changes nothing',
  );
  assert.equal(a.inbox.length, 0);
});

test('conceding ends the frame; the next one starts when both players ask for it', () => {
  const { lobby, a, b } = table();
  say(lobby, a, { t: 'next' });
  a.take('reject');
  say(lobby, a, { t: 'concede' });
  const over = b.take('update');
  assert.deepEqual(over.calls, [{ k: 'frame', winner: 1 }]);
  assert.deepEqual(over.state.frames, [0, 1]);

  say(lobby, b, { t: 'next' });
  assert.deepEqual(
    a.take('players').players.map((p) => p.ready),
    [false, true],
  );
  assert.ok(!a.inbox.some((m) => m.t === 'frame'));
  say(lobby, a, { t: 'next' });
  const frame = a.take('frame');
  assert.equal(frame.state.frameNo, 2);
  assert.deepEqual(frame.state.frames, [0, 1]);
  assert.deepEqual(
    a.take('players').players.map((p) => p.ready),
    [false, false],
  );
  assert.deepEqual(b.take('frame'), frame);
});

test('rooms nobody is connected to are forgotten after a while', () => {
  const { lobby, clock, a, b, code, tokens } = table();
  lobby.drop(a);
  clock.now += ROOM_TTL_MS * 2;
  lobby.sweep();
  assert.equal(lobby.roomCount, 1, 'one player is still there');
  lobby.drop(b);
  clock.now += ROOM_TTL_MS - 1000;
  lobby.sweep();
  assert.equal(lobby.roomCount, 1);
  clock.now += 2000;
  lobby.sweep();
  assert.equal(lobby.roomCount, 0);
  const late = new Peer();
  say(lobby, late, { t: 'rejoin', v: PROTOCOL, code, token: tokens[0] });
  assert.deepEqual(late.take('error'), { t: 'error', code: 'noRoom' });
});

test('presence caching, loadout sync, and emote cooldown work alongside legacy pose messages', () => {
  const { lobby, clock, a, b, code, tokens } = table();
  const p: SeatPresence = {
    m: 'seated',
    x: -1.8,
    z: 0.9,
    yaw: 0.2,
    ey: 1.25,
    cx: -0.8,
    cz: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0,
    slot: 'seat_0',
    seq: 1,
  };
  say(lobby, a, { t: 'presence', p });
  assert.deepEqual(b.take('presence'), { t: 'presence', seat: 0, p });
  assert.equal(a.inbox.length, 0);

  say(lobby, b, { t: 'loadout', cueStyle: 'maple' });
  assert.equal(a.take('players').players[1].cueStyle, 'maple');
  assert.equal(b.take('players').players[1].cueStyle, 'maple');

  say(lobby, a, { t: 'emote', emote: 'applaud' });
  assert.deepEqual(a.take('emote'), { t: 'emote', seat: 0, emote: 'applaud', ts: clock.now, serverNow: clock.now });
  assert.deepEqual(b.take('emote'), { t: 'emote', seat: 0, emote: 'applaud', ts: clock.now, serverNow: clock.now });

  say(lobby, a, { t: 'emote', emote: 'hurry' });
  assert.equal(a.inbox.length, 0);
  clock.now += EMOTE_COOLDOWN_MS;
  say(lobby, a, { t: 'emote', emote: 'hurry' });
  assert.equal(b.take('emote').emote, 'hurry');

  const b2 = new Peer();
  say(lobby, b2, { t: 'rejoin', v: PROTOCOL, code, token: tokens[1] });
  const rejoined = b2.take('room');
  assert.deepEqual(rejoined.presences, [p, null]);
  assert.equal(rejoined.players[1].cueStyle, 'maple');
});

test('room validates tableTier, setupMode, handicap, and cueBag, computes handicapPlan, and stays bit-deterministic in Open Setup', () => {
  const clock = { now: 2_000_000 };
  const ratings: Record<string, number> = { Alice: 1300, Bob: 1000 };
  const lobby = new Lobby(() => clock.now, {
    resolvePlayerRating: (name) => ratings[name] ?? 1000,
  });

  const bad = new Peer();
  lobby.handle(bad, JSON.stringify({ t: 'create', v: PROTOCOL, name: 'Bad', bestOf: 3, tableTier: 'mythic' }));
  assert.deepEqual(bad.take('error'), { t: 'error', code: 'bad' });
  lobby.handle(bad, JSON.stringify({ t: 'create', v: PROTOCOL, name: 'Bad', bestOf: 3, setupMode: 'turbo' }));
  assert.deepEqual(bad.take('error'), { t: 'error', code: 'bad' });
  lobby.handle(bad, JSON.stringify({ t: 'create', v: PROTOCOL, name: 'Bad', bestOf: 3, handicap: 'yes' }));
  assert.deepEqual(bad.take('error'), { t: 'error', code: 'bad' });

  const aliceBag: CueBagSpec = {
    cueStyle: 'carbon',
    breakCue: 'carbon_breaker',
    tipId: 'kamui_pro',
    chalkId: 'taom_pro',
  };
  const a = new Peer();
  const b = new Peer();
  say(lobby, a, {
    t: 'create',
    v: PROTOCOL,
    name: 'Alice',
    bestOf: 3,
    variant: 'snooker',
    tableTier: 'pro',
    setupMode: 'open',
    handicap: true,
    cueBag: aliceBag,
  });
  const waiting = a.take('room');
  assert.equal(waiting.tableTier, 'pro');
  assert.equal(waiting.setupMode, 'open');
  assert.equal(waiting.handicap, true);
  assert.equal(waiting.handicapPlan, null);
  assert.deepEqual(waiting.seatBags, [aliceBag, { ...DEFAULT_CUE_BAG }]);

  // Bob sends a partially malformed cueBag; invalid fields fall back to DEFAULT_CUE_BAG.
  lobby.handle(
    b,
    JSON.stringify({
      t: 'join',
      v: PROTOCOL,
      name: 'Bob',
      code: waiting.code,
      cueBag: { cueStyle: 'rosewood', breakCue: 'bogus_break', tipId: 'soft_spin', chalkId: 123 },
    }),
  );
  const forA = a.take('room');
  const forB = b.take('room');
  assert.ok(forA.state && forB.state);
  assert.equal(forA.tableTier, 'pro');
  assert.equal(forA.setupMode, 'open');
  assert.equal(forA.handicap, true);
  assert.ok(forA.handicapPlan?.enabled);
  assert.equal(forA.handicapPlan.ratingDiff, 300);
  assert.deepEqual(forA.handicapPlan.startingScores, [0, 42]);
  assert.deepEqual(forA.state.scores, [0, 42]);
  assert.deepEqual(forA.handicapPlan, forB.handicapPlan);
  assert.deepEqual(forA.seatBags, [
    aliceBag,
    {
      cueStyle: 'rosewood',
      breakCue: DEFAULT_CUE_BAG.breakCue,
      tipId: 'soft_spin',
      chalkId: DEFAULT_CUE_BAG.chalkId,
    },
  ]);
  assert.deepEqual(forA.seatBags, forB.seatBags);

  // Execute a side-spin stroke and verify client-side replay with authoritative tableTier + seatBags matches hash bit-for-bit.
  const strikerSeat = forA.state.turn;
  const striker = strikerSeat === 0 ? a : b;
  const cue: [number, number] = [BAULK_X - 0.1, 0.18];
  const xz = forA.state.xz.slice();
  [xz[0], xz[1]] = cue;
  const el = minElevation(xz, forA.state.on, 1, -0.08, 0.35, -0.2);
  const cmd: ShotCmd = {
    shot: { dx: 1, dz: -0.08, ec: Math.cos(el), es: Math.sin(el), oa: 0.35, ob: -0.2, speed: 2.8 },
    nominated: -1,
    cue,
  };
  say(lobby, striker, { t: 'shoot', cmd });
  const shotMsg = a.take('shot');
  assert.deepEqual(b.take('shot'), shotMsg);

  const clientWorld = World.forVariant(forA.variant, forA.tableTier);
  const physics = resolveShotPhysics(forA.setupMode, forA.seatBags[strikerSeat], false);
  assert.ok(startShot(clientWorld, forA.state, cmd, physics));
  clientWorld.simulate(MAX_SHOT_SECONDS);
  assert.equal(clientWorld.hash(), shotMsg.result.hash, 'client Open Setup replay must match server hash bit-for-bit');

  const fixedClubWorld = World.forVariant(forA.variant, 'club');
  assert.ok(startShot(fixedClubWorld, forA.state, cmd));
  fixedClubWorld.simulate(MAX_SHOT_SECONDS);
  assert.notEqual(fixedClubWorld.hash(), shotMsg.result.hash, 'pro table + open bag physics must affect outcome');
});

test('Lobby emits authoritative shot telemetry, TPA, tableTier, handicap raceTargets, and chaseDelta via LobbyHooks', () => {
  const clock = { now: 3_000_000 };
  const shotEvents: OnlineShotEvent[] = [];
  const frameEvents: OnlineFrameEvent[] = [];
  const matchEvents: OnlineMatchEvent[] = [];
  const ratings: Record<string, number> = { Strong: 1250, Underdog: 1000 };

  const lobby = new Lobby(() => clock.now, {
    resolvePlayerRating: (name) => ratings[name] ?? 1000,
    onOnlineShot: (ev) => shotEvents.push(ev),
    onOnlineFrame: (ev) => frameEvents.push(ev),
    onOnlineMatch: (ev) => matchEvents.push(ev),
  });

  // 1) Chinese 8-Ball with handicap raceTargets (diff=250, bestOf=3 -> baseTarget=2, Strong needs 4, Underdog needs 2)
  const sA = new Peer();
  const sB = new Peer();
  say(lobby, sA, {
    t: 'create',
    v: PROTOCOL,
    name: 'Strong',
    bestOf: 3,
    variant: 'chinese8',
    tableTier: 'tour',
    handicap: true,
  });
  const c8Room = sA.take('room');
  say(lobby, sB, { t: 'join', v: PROTOCOL, name: 'Underdog', code: c8Room.code });
  const startA = sA.take('room');
  sB.take('room');
  assert.ok(startA.handicapPlan?.enabled);
  assert.deepEqual(startA.handicapPlan.raceTargets, [4, 2]);

  // Underdog wins 2 racks via Strong conceding -> match ends immediately for Underdog!
  say(lobby, sA, { t: 'concede' });
  sA.take('update');
  sB.take('update');
  assert.equal(frameEvents.length, 1);
  assert.equal(frameEvents[0].tableTier, 'tour');
  assert.equal(matchEvents.length, 0, 'match still ongoing after 1 rack');

  say(lobby, sA, { t: 'next' });
  say(lobby, sB, { t: 'next' });
  sA.take('frame');
  sB.take('frame');

  say(lobby, sA, { t: 'concede' });
  sA.take('update');
  sB.take('update');
  assert.equal(matchEvents.length, 1, 'Underdog reached raceTarget=2 and won the match');
  assert.equal(matchEvents[0].tableTier, 'tour');
  assert.equal(matchEvents[0].seats.find((s) => s.name === 'Underdog')?.won, true);

  // 2) Snooker shot telemetry + TPA accumulation into OnlineMatchEvent
  const p1 = new Peer();
  const p2 = new Peer();
  say(lobby, p1, { t: 'create', v: PROTOCOL, name: 'Alpha', bestOf: 1, variant: 'snooker', tableTier: 'pro' });
  const snCode = p1.take('room').code;
  say(lobby, p2, { t: 'join', v: PROTOCOL, name: 'Beta', code: snCode });
  const snRoom = p1.take('room');
  p2.take('room');
  assert.ok(snRoom.state);

  const strikerSeat = snRoom.state.turn;
  const strikerPeer = strikerSeat === 0 ? p1 : p2;
  const strikerName = strikerSeat === 0 ? 'Alpha' : 'Beta';
  say(lobby, strikerPeer, { t: 'shoot', cmd: breakOff(snRoom.state) });
  p1.take('shot');
  p2.take('shot');

  assert.equal(shotEvents.length, 1);
  const shotEv = shotEvents[0];
  assert.equal(shotEv.playerName, strikerName);
  assert.equal(shotEv.tableTier, 'pro');
  assert.ok(Array.isArray(shotEv.tags));
  assert.equal(typeof shotEv.longPotAttempt, 'boolean');
  assert.equal(typeof shotEv.safetyAttempt, 'boolean');
  assert.equal(typeof shotEv.tpaMade, 'number');
  assert.equal(typeof shotEv.tpaErrors, 'number');

  say(lobby, p2, { t: 'concede' });
  p1.take('update');
  p2.take('update');
  const snMatch = matchEvents[matchEvents.length - 1];
  assert.equal(snMatch.tableTier, 'pro');
  const strikerMatchSeat = snMatch.seats.find((s) => s.name === strikerName)!;
  assert.equal(strikerMatchSeat.matchTpa, Math.round(computeTpa(shotEv.tpaMade, shotEv.tpaErrors) * 1000));
  assert.equal(strikerMatchSeat.tableTier, 'pro');

  // 3) Chase 9-Ball emits non-zero zero-sum chaseDelta on frame & match
  const c1 = new Peer();
  const c2 = new Peer();
  say(lobby, c1, { t: 'create', v: PROTOCOL, name: 'ChaserA', bestOf: 1, variant: 'chase9', tableTier: 'club' });
  const chCode = c1.take('room').code;
  say(lobby, c2, { t: 'join', v: PROTOCOL, name: 'ChaserB', code: chCode });
  c1.take('room');
  c2.take('room');
  say(lobby, c1, { t: 'concede' });
  c1.take('update');
  c2.take('update');

  const chFrame = frameEvents[frameEvents.length - 1];
  const chMatch = matchEvents[matchEvents.length - 1];
  assert.equal(chFrame.variant, 'chase9');
  assert.ok(chFrame.seats.some((s) => s.chaseDelta > 0));
  assert.equal(
    chFrame.seats.reduce((sum, s) => sum + s.chaseDelta, 0),
    0,
  );
  assert.ok(chMatch.seats.some((s) => s.chaseDelta > 0));
  assert.equal(
    chMatch.seats.reduce((sum, s) => sum + s.chaseDelta, 0),
    0,
  );
});

test('Lobby enforces resolveAuthorizedSeatLoadout authorization hook and propagates seatMaintenance deterministically', () => {
  const clock = { now: 4_000_000 };
  const maintByName: Record<string, { chalkCondition: number; tipHealth: number }> = {
    WornPlayer: { chalkCondition: 10, tipHealth: 20 },
    FreshPlayer: { chalkCondition: 100, tipHealth: 100 },
  };
  const lobby = new Lobby(() => clock.now, {
    resolveAuthorizedSeatLoadout: (name, requested) => {
      if (name === 'FreshPlayer') {
        const bag = requested.cueBag ?? { ...DEFAULT_CUE_BAG };
        const style = requested.cueStyle ?? (isCueStyleId(bag.cueStyle) ? bag.cueStyle : 'classic');
        return {
          cueBag: { ...bag, cueStyle: style },
          cueStyle: style,
          cigaretteId: requested.cigaretteId ?? DEFAULT_CIGARETTE_ID,
        };
      }
      return {
        cueBag: { ...DEFAULT_CUE_BAG },
        cueStyle: 'classic',
        cigaretteId: DEFAULT_CIGARETTE_ID,
      };
    },
    resolvePlayerMaintenance: (name) => maintByName[name] ?? { chalkCondition: 100, tipHealth: 100 },
    onOnlineShot: (ev) => {
      const m = maintByName[ev.playerName];
      if (m) {
        m.chalkCondition = Math.max(0, m.chalkCondition - 2);
        m.tipHealth = Math.max(0, m.tipHealth - 1);
      }
    },
  });

  const p1 = new Peer();
  const p2 = new Peer();
  const forgedBag: CueBagSpec = {
    cueStyle: 'carbon',
    breakCue: 'carbon_breaker',
    tipId: 'kamui_pro',
    chalkId: 'taom_pro',
  };
  say(lobby, p1, {
    t: 'create',
    v: PROTOCOL,
    name: 'WornPlayer',
    bestOf: 1,
    variant: 'snooker',
    setupMode: 'open',
    cueBag: forgedBag,
  });
  const created = p1.take('room');
  assert.deepEqual(created.seatBags[0], DEFAULT_CUE_BAG, 'unauthorized cueBag must be sanitized by hook');
  assert.deepEqual(created.seatMaintenance?.[0], { chalkCondition: 10, tipHealth: 20 });

  say(lobby, p2, {
    t: 'join',
    v: PROTOCOL,
    name: 'FreshPlayer',
    code: created.code,
    cueBag: forgedBag,
  });
  const startA = p1.take('room');
  const startB = p2.take('room');
  assert.ok(startA.state && startB.state);
  assert.deepEqual(startA.seatBags, [DEFAULT_CUE_BAG, forgedBag]);
  assert.deepEqual(startA.seatMaintenance, [
    { chalkCondition: 10, tipHealth: 20 },
    { chalkCondition: 100, tipHealth: 100 },
  ]);

  const strikerSeat = startA.state.turn;
  const strikerPeer = strikerSeat === 0 ? p1 : p2;
  const cue: [number, number] = [BAULK_X - 0.1, 0.18];
  const xz = startA.state.xz.slice();
  [xz[0], xz[1]] = cue;
  const el = minElevation(xz, startA.state.on, 1, -0.08, 0.52, 0);
  const cmd: ShotCmd = {
    shot: { dx: 1, dz: -0.08, ec: Math.cos(el), es: Math.sin(el), oa: 0.52, ob: 0, speed: 3.0 },
    nominated: -1,
    cue,
  };
  say(lobby, strikerPeer, { t: 'shoot', cmd });
  const shotMsg = p1.take('shot');
  assert.deepEqual(p2.take('shot'), shotMsg);

  // Replay using shotMaintenance matches server result.hash bit-for-bit
  const clientWorld = World.forVariant(startA.variant, startA.tableTier);
  const physics = resolveShotPhysics(startA.setupMode, startA.seatBags[strikerSeat], false, shotMsg.shotMaintenance);
  assert.ok(startShot(clientWorld, startA.state, cmd, physics));
  clientWorld.simulate(MAX_SHOT_SECONDS);
  assert.equal(clientWorld.hash(), shotMsg.result.hash);
  assert.equal(
    shotMsg.seatMaintenance?.[strikerSeat].chalkCondition,
    (shotMsg.shotMaintenance?.chalkCondition ?? 100) - 2,
  );
});

test('spectating a waiting room transitions into the live match when seats fill', () => {
  const lobby = new Lobby();
  const host = new Peer();
  const guest = new Peer();
  const watcher = new Peer();

  say(lobby, host, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3 });
  const made = host.take('room');
  assert.equal(made.role, 'player');
  assert.deepEqual(made.spectators, []);

  say(lobby, watcher, { t: 'spectate', v: PROTOCOL, name: ' \u0007Scout ', code: ` ${made.code.toLowerCase()} ` });
  const waitRoom = watcher.take('room');
  assert.equal(waitRoom.role, 'spectator');
  assert.equal(waitRoom.seat, null);
  assert.equal(waitRoom.token, null);
  assert.equal(waitRoom.state, null);
  assert.deepEqual(waitRoom.spectators, [{ name: 'Scout' }]);
  assert.deepEqual(host.take('spectators').spectators, [{ name: 'Scout' }]);

  say(lobby, watcher, { t: 'shoot', cmd: breakOff(table().state) });
  const watcherReject = watcher.take('reject');
  assert.equal(watcherReject.state, null);
  assert.equal(watcherReject.shotClock, null);
  assert.equal(typeof watcherReject.serverNow, 'number');
  assert.ok(Number.isFinite(watcherReject.serverNow));

  say(lobby, guest, { t: 'join', v: PROTOCOL, name: 'Bob', code: made.code });
  const hostStart = host.take('room');
  const guestStart = guest.take('room');
  const watcherStart = watcher.take('room');
  assert.equal(watcherStart.role, 'spectator');
  assert.equal(watcherStart.seat, null);
  assert.equal(watcherStart.token, null);
  assert.ok(hostStart.state && guestStart.state && watcherStart.state);
  assert.deepEqual(watcherStart.state, hostStart.state);
  assert.deepEqual(watcherStart.spectators, [{ name: 'Scout' }]);
  assert.deepEqual(guestStart.spectators, [{ name: 'Scout' }]);
});

test('spectators receive mid-match state, poses, chalk, shots, updates, frames, and presence without authority', () => {
  const { lobby, clock, a, b, code, state, tokens } = table();
  const s1 = new Peer();
  const s2 = new Peer();

  say(lobby, s1, { t: 'spectate', v: PROTOCOL + 1, name: 'Old', code });
  assert.deepEqual(s1.take('error'), { t: 'error', code: 'version' });
  say(lobby, s1, { t: 'spectate', v: PROTOCOL, name: 'Ghost', code: 'ZZZZZ' });
  assert.deepEqual(s1.take('error'), { t: 'error', code: 'noRoom' });

  say(lobby, s1, { t: 'spectate', v: PROTOCOL, name: '', code });
  const joined1 = s1.take('room');
  assert.equal(joined1.role, 'spectator');
  assert.equal(joined1.seat, null);
  assert.equal(joined1.token, null);
  assert.deepEqual(joined1.state, state);
  assert.deepEqual(joined1.spectators, [{ name: 'Spectator 1' }]);
  assert.deepEqual(a.take('spectators').spectators, [{ name: 'Spectator 1' }]);
  assert.deepEqual(b.take('spectators').spectators, [{ name: 'Spectator 1' }]);

  say(lobby, s2, { t: 'spectate', v: PROTOCOL, name: 'Camera', code });
  const joined2 = s2.take('room');
  assert.deepEqual(joined2.spectators, [{ name: 'Spectator 1' }, { name: 'Camera' }]);
  assert.deepEqual(s1.take('spectators').spectators, [{ name: 'Spectator 1' }, { name: 'Camera' }]);
  assert.deepEqual(a.take('spectators').spectators, [{ name: 'Spectator 1' }, { name: 'Camera' }]);
  assert.deepEqual(b.take('spectators').spectators, [{ name: 'Spectator 1' }, { name: 'Camera' }]);

  const p: Pose = { m: 1, ex: 0, ey: 1.5, ez: 1.9, cx: -1, cz: 0.1, dx: 1, dz: 0, el: 0.05, oa: 0, ob: 0, pull: 0.05 };
  say(lobby, s1, { t: 'pose', p });
  assert.equal(a.inbox.length, 0);
  assert.equal(b.inbox.length, 0);
  assert.equal(s2.inbox.length, 0);

  const cmd = breakOff(state);
  for (const forbidden of [
    { t: 'shoot', cmd },
    { t: 'decide', what: 'putBack' },
    { t: 'concede' },
    { t: 'chalk', amount: 0.5 },
    { t: 'next' },
  ] as ClientMsg[]) {
    say(lobby, s1, forbidden);
    assert.deepEqual(s1.take('reject').state, state);
  }
  lobby.handle(s1, '{"t":"dance"}');
  assert.deepEqual(s1.take('error'), { t: 'error', code: 'bad' });

  say(lobby, a, { t: 'pose', p });
  assert.deepEqual(b.take('pose'), { t: 'pose', seat: 0, p });
  assert.deepEqual(s1.take('pose'), { t: 'pose', seat: 0, p });
  assert.deepEqual(s2.take('pose'), { t: 'pose', seat: 0, p });

  say(lobby, a, { t: 'chalk', amount: 0.5 });
  assert.equal(a.take('chalk').seat, 0);
  assert.equal(b.take('chalk').seat, 0);
  assert.equal(s1.take('chalk').seat, 0);
  assert.equal(s2.take('chalk').seat, 0);

  const striker = state.turn === 0 ? a : b;
  say(lobby, striker, { t: 'shoot', cmd });
  const shotA = a.take('shot');
  b.take('shot');
  assert.deepEqual(s1.take('shot'), shotA);
  assert.deepEqual(s2.take('shot'), shotA);

  lobby.drop(b);
  assert.deepEqual(
    a.take('players').players.map((pl) => pl.online),
    [true, false],
  );
  assert.deepEqual(
    s1.take('players').players.map((pl) => pl.online),
    [true, false],
  );
  assert.deepEqual(
    s2.take('players').players.map((pl) => pl.online),
    [true, false],
  );

  const b2 = new Peer();
  say(lobby, b2, { t: 'rejoin', v: PROTOCOL, code, token: tokens[1] });
  const b2Room = b2.take('room');
  assert.deepEqual(b2Room.spectators, [{ name: 'Spectator 1' }, { name: 'Camera' }]);
  assert.deepEqual(
    a.take('players').players.map((pl) => pl.online),
    [true, true],
  );
  assert.deepEqual(
    s1.take('players').players.map((pl) => pl.online),
    [true, true],
  );
  assert.deepEqual(
    s2.take('players').players.map((pl) => pl.online),
    [true, true],
  );

  clock.now += shotA.result.duration * 1000;
  say(lobby, a, { t: 'concede' });
  const over = a.take('update');
  b2.take('update');
  assert.deepEqual(s1.take('update'), over);
  assert.deepEqual(s2.take('update'), over);

  say(lobby, s1, { t: 'next' });
  assert.deepEqual(s1.take('reject').state, over.state);

  say(lobby, a, { t: 'next' });
  a.take('players');
  b2.take('players');
  assert.deepEqual(
    s1.take('players').players.map((pl) => pl.ready),
    [true, false],
  );
  s2.take('players');

  say(lobby, b2, { t: 'next' });
  const nextFrame = a.take('frame');
  b2.take('frame');
  assert.deepEqual(s1.take('frame'), nextFrame);
  assert.deepEqual(s2.take('frame'), nextFrame);
  a.take('players');
  b2.take('players');
  s1.take('players');
  s2.take('players');

  lobby.drop(s2);
  assert.deepEqual(a.take('spectators').spectators, [{ name: 'Spectator 1' }]);
  assert.deepEqual(b2.take('spectators').spectators, [{ name: 'Spectator 1' }]);
  assert.deepEqual(s1.take('spectators').spectators, [{ name: 'Spectator 1' }]);
});

test('spectator cap enforces full, spectator drop never starts room TTL, and sweep clears lingering spectators', () => {
  const { lobby, clock, a, b, code } = table();
  const watchers: Peer[] = [];
  for (let i = 0; i < MAX_SPECTATORS; i++) {
    const w = new Peer();
    say(lobby, w, { t: 'spectate', v: PROTOCOL, name: `W${i + 1}`, code });
    const joined = w.take('room');
    assert.equal(joined.role, 'spectator');
    assert.equal(joined.spectators.length, i + 1);
    watchers.push(w);
  }

  const overflow = new Peer();
  say(lobby, overflow, { t: 'spectate', v: PROTOCOL, name: 'Overflow', code });
  assert.deepEqual(overflow.take('error'), { t: 'error', code: 'full' });

  lobby.drop(watchers.pop()!);
  clock.now += ROOM_TTL_MS * 2;
  lobby.sweep();
  assert.equal(lobby.roomCount, 1, 'dropping a spectator must not expire an active room');

  lobby.drop(a);
  lobby.drop(b);
  clock.now += ROOM_TTL_MS - 1000;
  lobby.sweep();
  assert.equal(lobby.roomCount, 1);

  clock.now += 2000;
  lobby.sweep();
  assert.equal(lobby.roomCount, 0, 'rooms with only spectators still expire after all seated players leave');

  for (const w of watchers) {
    assert.deepEqual(w.take('error'), { t: 'error', code: 'noRoom' });
    say(lobby, w, { t: 'concede' });
    assert.deepEqual(w.take('error'), { t: 'error', code: 'noRoom' });
  }
});

test('spectators receive initial and live presence/emote/loadout relays while being blocked from sending them', () => {
  const { lobby, clock, a, b, code, state } = table();
  const initialPresence: SeatPresence = {
    m: 'standing',
    x: -1.6,
    z: 0.8,
    yaw: 0.4,
    ey: 1.62,
    cx: -0.9,
    cz: 0.1,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0,
    seq: 1,
  };
  say(lobby, a, { t: 'presence', p: initialPresence });
  b.take('presence');

  const spectator = new Peer();
  say(lobby, spectator, { t: 'spectate', v: PROTOCOL, name: 'Observer', code });
  const roomSnap = spectator.take('room');
  assert.equal(roomSnap.role, 'spectator');
  assert.equal(roomSnap.seat, null);
  assert.deepEqual(roomSnap.presences, [initialPresence, null]);
  a.take('spectators');
  b.take('spectators');

  const livePresence: SeatPresence = { ...initialPresence, m: 'aiming', pull: 0.12, seq: 2 };
  say(lobby, b, { t: 'presence', p: livePresence });
  assert.deepEqual(a.take('presence'), { t: 'presence', seat: 1, p: { ...livePresence, seq: 1 } });
  assert.deepEqual(spectator.take('presence'), { t: 'presence', seat: 1, p: { ...livePresence, seq: 1 } });

  say(lobby, a, { t: 'emote', emote: 'applaud' });
  a.take('emote');
  b.take('emote');
  assert.deepEqual(spectator.take('emote'), {
    t: 'emote',
    seat: 0,
    emote: 'applaud',
    ts: clock.now,
    serverNow: clock.now,
  });

  say(lobby, b, { t: 'loadout', cueStyle: 'carbon' });
  a.take('players');
  b.take('players');
  assert.equal(spectator.take('players').players[1].cueStyle, 'carbon');

  say(lobby, spectator, { t: 'presence', p: livePresence });
  assert.equal(a.inbox.length, 0);
  assert.equal(b.inbox.length, 0);
  assert.equal(spectator.inbox.length, 0);

  say(lobby, spectator, { t: 'emote', emote: 'taunt' });
  assert.deepEqual(spectator.take('reject').state, state);
  assert.equal(a.inbox.length, 0);
  assert.equal(b.inbox.length, 0);

  say(lobby, spectator, { t: 'loadout', cueStyle: 'imperial' });
  assert.deepEqual(spectator.take('reject').state, state);
  assert.equal(a.inbox.length, 0);
  assert.equal(b.inbox.length, 0);
});

test('Lobby.renameUser updates seated players and spectators in active rooms and broadcasts changes', () => {
  const { lobby, a, b, code } = table();
  const s = new Peer();
  say(lobby, s, { t: 'spectate', v: PROTOCOL, name: 'Watcher', code });
  s.take('room');
  a.take('spectators');
  b.take('spectators');

  lobby.renameUser(normalizeUsername('Ann')!.key, 'AnnPro');
  assert.deepEqual(
    a.take('players').players.map((p) => p.name),
    ['AnnPro', '小明'],
  );
  assert.deepEqual(
    b.take('players').players.map((p) => p.name),
    ['AnnPro', '小明'],
  );
  assert.deepEqual(
    s.take('players').players.map((p) => p.name),
    ['AnnPro', '小明'],
  );

  lobby.renameUser(normalizeUsername('Watcher')!.key, 'WatcherPro');
  assert.deepEqual(a.take('spectators').spectators, [{ name: 'WatcherPro' }]);
  assert.deepEqual(b.take('spectators').spectators, [{ name: 'WatcherPro' }]);
  assert.deepEqual(s.take('spectators').spectators, [{ name: 'WatcherPro' }]);
});

test('Lobby lifecycle resets clear busyUntil/activeActions/activeEmotes on concede/next, reset pre-match drop slots, and sync clocks on disrupt', () => {
  // 1. Pre-match drop clears disruptionSeats/presenceSeq/activeActions/activeEmotes for departed seat
  const clock = { now: 1_000_000 };
  const lobby = new Lobby(() => clock.now);
  const p0 = new Peer();
  const p1 = new Peer();
  const spec = new Peer();

  say(lobby, p0, {
    t: 'create',
    v: PROTOCOL,
    name: 'Host',
    bestOf: 3,
    variant: 'chase9',
    playerCount: 3,
    setupMode: 'open',
    cigaretteId: 'hongtashan',
  });
  const created = p0.take('room');
  say(lobby, p1, { t: 'join', v: PROTOCOL, name: 'Leaver', code: created.code, cigaretteId: 'cohiba' });
  p1.take('room');
  p0.take('players');
  p1.take('players');

  lobby.drop(p1);
  p0.take('players');

  say(lobby, spec, { t: 'spectate', v: PROTOCOL, name: 'Watch', code: created.code });
  const specWait = spec.take('room');
  assert.equal(
    specWait.disruptionSeats?.[1]?.cigaretteId,
    DEFAULT_CIGARETTE_ID,
    'pre-match drop must reset departed seat disruptionSeats back to default cigarette',
  );
  assert.equal(specWait.disruptionSeats?.[1]?.puffsTotal, 7);

  // 2. Long shot sets busyUntil; immediate concede + next MUST reset busyUntil = 0 and clear activeEmotes/activeActions
  const t2 = table();
  const striker = t2.state.turn === 0 ? t2.a : t2.b;
  const nonShooter = t2.state.turn === 0 ? t2.b : t2.a;
  say(t2.lobby, nonShooter, { t: 'emote', emote: 'applaud' });
  t2.a.take('emote');
  t2.b.take('emote');
  say(t2.lobby, nonShooter, { t: 'disrupt', kind: 'smoke' });
  t2.a.take('disrupt');
  t2.b.take('disrupt');

  // Fire a break shot which pushes room.busyUntil into the future
  say(t2.lobby, striker, { t: 'shoot', cmd: breakOff(t2.state) });
  const shot = t2.a.take('shot');
  t2.b.take('shot');
  assert.ok(shot.result.duration > 1);

  // Immediately concede without advancing clock -> busyUntil, activeActions, activeEmotes must clear
  say(t2.lobby, t2.a, { t: 'concede' });
  t2.a.take('update');
  t2.b.take('update');

  const lateSpec = new Peer();
  say(t2.lobby, lateSpec, { t: 'spectate', v: PROTOCOL, name: 'PostConcede', code: t2.code });
  const postConcedeRoom = lateSpec.take('room');
  assert.equal(postConcedeRoom.activeActions, undefined, 'concede clears activeActions');
  assert.equal(postConcedeRoom.activeEmotes, undefined, 'concede clears activeEmotes');

  // Immediately start next frame without advancing clock -> opening break shot must NOT be blocked by stale busyUntil
  say(t2.lobby, t2.a, { t: 'next' });
  say(t2.lobby, t2.b, { t: 'next' });
  const frame2 = t2.a.take('frame');
  t2.b.take('frame');
  const nextStriker = frame2.state.turn === 0 ? t2.a : t2.b;
  say(t2.lobby, nextStriker, { t: 'shoot', cmd: breakOff(frame2.state) });
  const breakShot2 = nextStriker.take('shot');
  assert.equal(
    breakShot2.result.state.shotNo,
    1,
    'next frame opening shot succeeds immediately without stale busyUntil',
  );

  // 3. Exhaustive CLIENT_MSG_ROLE_POLICY check
  assert.equal(CLIENT_MSG_ROLE_POLICY.ping, 'any');
  assert.equal(CLIENT_MSG_ROLE_POLICY.disrupt, 'seated');
  assert.equal(CLIENT_MSG_ROLE_POLICY.play_card, 'seated');
  assert.equal(CLIENT_MSG_ROLE_POLICY.loadout, 'seated');

  // 4. disrupt invokes shot-clock expiry consistently when deadline has passed
  const clock3 = { now: 5_000_000 };
  const lobby3 = new Lobby(() => clock3.now);
  const c0 = new Peer();
  const c1 = new Peer();
  say(lobby3, c0, { t: 'create', v: PROTOCOL, name: 'ClockA', bestOf: 1, shotClockSec: 20 });
  const cr0 = c0.take('room');
  say(lobby3, c1, { t: 'join', v: PROTOCOL, name: 'ClockB', code: cr0.code });
  const crStart = c0.take('room');
  c1.take('room');
  assert.ok(crStart.shotClock !== null && crStart.shotClock !== undefined);
  const waitingPeer = crStart.state!.turn === 0 ? c1 : c0;
  clock3.now = crStart.shotClock.deadlineAt + 500;
  say(lobby3, waitingPeer, { t: 'disrupt', kind: 'smoke' });
  const timeoutUpdate = c0.take('update');
  assert.ok(timeoutUpdate.calls.some((c) => c.k === 'foul' && c.reason === 'shotClock'));
});

test('Lobby hardens cleanPose, ping, play_card, disrupt args and attaches finite serverNow to every timestamped message', () => {
  const { lobby, clock, a, b, code, state } = table();

  // 1. cleanPose rejects arrays and normalizes (dx, dz) to unit length
  const arrayPose = Object.assign([], {
    m: 1,
    ex: 0,
    ey: 1.5,
    ez: 1.8,
    cx: -0.5,
    cz: 0.1,
    dx: 1,
    dz: 0,
    el: 0.05,
    oa: 0,
    ob: 0,
    pull: 0.05,
  });
  lobby.handle(a, JSON.stringify({ t: 'pose', p: arrayPose }));
  assert.equal(b.inbox.length, 0, 'array pose must be dropped');

  const unnormalizedPose: Pose = {
    m: 1,
    ex: 0,
    ey: 1.5,
    ez: 1.8,
    cx: -0.5,
    cz: 0.1,
    dx: 1.5,
    dz: 2.0,
    el: 0.05,
    oa: 0,
    ob: 0,
    pull: 0.05,
  };
  say(lobby, a, { t: 'pose', p: unnormalizedPose });
  const relayedPose = b.take('pose');
  assert.ok(Math.abs(Math.hypot(relayedPose.p.dx, relayedPose.p.dz) - 1) < 1e-6, 'pose direction normalized to unit');
  assert.ok(Math.abs(relayedPose.p.dx - 0.6) < 1e-6);
  assert.ok(Math.abs(relayedPose.p.dz - 0.8) < 1e-6);

  // 2. ping ignores non-finite ts (JSON cannot encode NaN/Infinity directly, test valid finite vs non-number/null)
  lobby.handle(a, JSON.stringify({ t: 'ping', ts: null }));
  lobby.handle(a, JSON.stringify({ t: 'ping', ts: '123' }));
  assert.equal(a.inbox.length, 0);
  say(lobby, a, { t: 'ping', ts: 1234 });
  assert.deepEqual(a.take('pong'), { t: 'pong', ts: 1234 });

  // 3. play_card rejects oversized cardId > 64 chars with 'bad'
  lobby.handle(a, JSON.stringify({ t: 'play_card', cardId: 'x'.repeat(65) }));
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });

  // 4. disrupt rejects invalid targetBall / pocketId types/bounds with 'bad' instead of silently coercing
  for (const badDisrupt of [
    { t: 'disrupt', kind: 'smoke', targetBall: '1' },
    { t: 'disrupt', kind: 'smoke', targetBall: 1.5 },
    { t: 'disrupt', kind: 'smoke', targetBall: -1 },
    { t: 'disrupt', kind: 'smoke', targetBall: 999 },
    { t: 'disrupt', kind: 'chalk_dust', pocketId: 'top' },
    { t: 'disrupt', kind: 'chalk_dust', pocketId: 2.5 },
    { t: 'disrupt', kind: 'chalk_dust', pocketId: -1 },
    { t: 'disrupt', kind: 'chalk_dust', pocketId: 99 },
  ]) {
    lobby.handle(a, JSON.stringify(badDisrupt));
    assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' }, `expected bad for ${JSON.stringify(badDisrupt)}`);
  }

  // 5. Every timestamped Lobby message attaches finite serverNow matching clock.now
  const striker = state.turn === 0 ? a : b;
  const nonShooter = state.turn === 0 ? b : a;

  say(lobby, nonShooter, { t: 'emote', emote: 'applaud' });
  const emoteMsg = a.take('emote');
  b.take('emote');
  assert.equal(emoteMsg.serverNow, clock.now);

  say(lobby, nonShooter, { t: 'disrupt', kind: 'smoke' });
  const disruptMsg = a.take('disrupt');
  b.take('disrupt');
  assert.equal(disruptMsg.serverNow, clock.now);

  // Reject from non-shooter attempting shot carries finite serverNow
  say(lobby, nonShooter, { t: 'shoot', cmd: breakOff(state) });
  const rejectMsg = nonShooter.take('reject');
  assert.equal(rejectMsg.serverNow, clock.now);

  // Shot carries finite serverNow
  say(lobby, striker, { t: 'shoot', cmd: breakOff(state) });
  const shotMsg = a.take('shot');
  b.take('shot');
  assert.equal(shotMsg.serverNow, clock.now);

  // Concede update carries finite serverNow
  clock.now += 500;
  say(lobby, a, { t: 'concede' });
  const updateMsg = a.take('update');
  b.take('update');
  assert.equal(updateMsg.serverNow, clock.now);

  // Next frame carries finite serverNow
  clock.now += 500;
  say(lobby, a, { t: 'next' });
  say(lobby, b, { t: 'next' });
  const frameMsg = a.take('frame');
  b.take('frame');
  assert.equal(frameMsg.serverNow, clock.now);

  // Room message (spectator join) carries finite serverNow
  const spec = new Peer();
  say(lobby, spec, { t: 'spectate', v: PROTOCOL, name: 'TimeWatch', code });
  const roomMsg = spec.take('room');
  assert.equal(roomMsg.serverNow, clock.now);
});
