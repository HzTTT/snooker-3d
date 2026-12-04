import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Lobby, ROOM_TTL_MS } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import { BAULK_X } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import type { ShotCmd } from '../shared/match.ts';
import { MAX_SPECTATORS, PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, Pose, ServerMsg } from '../shared/protocol.ts';
import type { GameState } from '../shared/rules.ts';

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
  return { shot: { dx: 1, dz: -0.07, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 2.5 }, nominated: -1, cue };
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
  assert.deepEqual(made.players, [{ name: 'Ann', online: true, ready: false }, { name: '', online: false, ready: false }]);

  const b = new Peer();
  say(lobby, b, { t: 'join', v: PROTOCOL, name: '', code: ` ${made.code.toLowerCase()} ` });
  const joined = b.take('room');
  assert.equal(joined.seat, 1);
  assert.notEqual(joined.token, made.token);
  assert.deepEqual(joined.players.map((p) => p.name), ['Ann', 'Player 2']);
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
  for (const raw of ['', 'null', '[1,2]', '{"t":"shoot"}', '{"t":7}', '{"t":"pose","p":{"m":1}}']) lobby.handle(stranger, raw);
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
  const p: Pose = { m: 1, ex: 0, ey: 1.6, ez: 2, cx: -1, cz: 0.1, dx: 1, dz: 0, el: 0.05, oa: 0.1, ob: -0.2, pull: 0.08 };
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
  assert.deepEqual(a.take('players').players.map((p) => p.online), [true, false]);

  const thief = new Peer();
  say(lobby, thief, { t: 'rejoin', v: PROTOCOL, code, token: tokens[0].replace(/.$/, 'x') });
  assert.deepEqual(thief.take('error'), { t: 'error', code: 'noRoom' });

  const b2 = new Peer();
  say(lobby, b2, { t: 'rejoin', v: PROTOCOL, code, token: tokens[1] });
  const back = b2.take('room');
  assert.equal(back.seat, 1);
  assert.deepEqual(back.state, state);
  assert.deepEqual(a.take('players').players.map((p) => p.online), [true, true]);

  // The same seat opened in a second tab takes over from the first.
  const b3 = new Peer();
  say(lobby, b3, { t: 'rejoin', v: PROTOCOL, code, token: tokens[1] });
  assert.ok(b2.closed);
  assert.equal(b3.take('room').seat, 1);
  lobby.drop(b2);
  assert.deepEqual(a.take('players').players.map((p) => p.online), [true, true], 'the stale connection closing changes nothing');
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
  assert.deepEqual(a.take('players').players.map((p) => p.ready), [false, true]);
  assert.ok(!a.inbox.some((m) => m.t === 'frame'));
  say(lobby, a, { t: 'next' });
  const frame = a.take('frame');
  assert.equal(frame.state.frameNo, 2);
  assert.deepEqual(frame.state.frames, [0, 1]);
  assert.deepEqual(a.take('players').players.map((p) => p.ready), [false, false]);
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
  assert.deepEqual(watcher.take('reject'), { t: 'reject', state: null });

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
  assert.deepEqual(a.take('players').players.map((pl) => pl.online), [true, false]);
  assert.deepEqual(s1.take('players').players.map((pl) => pl.online), [true, false]);
  assert.deepEqual(s2.take('players').players.map((pl) => pl.online), [true, false]);

  const b2 = new Peer();
  say(lobby, b2, { t: 'rejoin', v: PROTOCOL, code, token: tokens[1] });
  const b2Room = b2.take('room');
  assert.deepEqual(b2Room.spectators, [{ name: 'Spectator 1' }, { name: 'Camera' }]);
  assert.deepEqual(a.take('players').players.map((pl) => pl.online), [true, true]);
  assert.deepEqual(s1.take('players').players.map((pl) => pl.online), [true, true]);
  assert.deepEqual(s2.take('players').players.map((pl) => pl.online), [true, true]);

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
  assert.deepEqual(s1.take('players').players.map((pl) => pl.ready), [true, false]);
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
