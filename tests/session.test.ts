import assert from 'node:assert/strict';
import test from 'node:test';

import { EMOTE_COOLDOWN_MS, parseSeatPresence } from '../shared/avatar.ts';
import type { EmoteEvent, SeatPresence } from '../shared/avatar.ts';
import { minElevation } from '../shared/cue.ts';
import { ballsOn, defaultCuePlacement } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { getVariant } from '../shared/variants.ts';
import { LocalSession } from '../src/game/session.ts';
import type { RoomSnapshot } from '../src/game/session.ts';

test('LocalSession practice mode allows shooting, keeps turn on seat 0, and supports undo/rerack', () => {
  let latest: GameState | null = null;
  let shots = 0;

  const session = new LocalSession('practice', 'Tester', 1, 'club', 'standard', {
    onRoom: (r) => {
      latest = r.state;
    },
    onPlayers: () => {},
    onFrame: (s) => {
      latest = s;
    },
    onShot: (_seat, _cmd, res) => {
      shots++;
      latest = res.state;
    },
    onUpdate: (s) => {
      latest = s;
    },
    onPose: () => {},
    onReject: () => assert.fail('practice shot should not be rejected'),
    onError: () => assert.fail('practice should not error'),
  });

  assert.ok(latest !== null);
  const startState: GameState = latest;
  const cue = defaultCuePlacement(startState);
  session.shoot({
    shot: { dx: 1, dz: 0, ec: Math.cos(0.05), es: Math.sin(0.05), oa: 0, ob: 0, speed: 2.2 },
    nominated: -1,
    cue,
  });

  assert.equal(shots, 1);
  assert.ok(latest !== null);
  assert.equal((latest as GameState).turn, 0, 'practice keeps turn on player');
  assert.equal((latest as GameState).shotNo, 1);

  assert.equal(session.undo(), true);
  assert.equal((latest as GameState).shotNo, 0);

  session.rerack('colours');
  assert.equal((latest as GameState).phase, 'colours');
  session.next();
  assert.equal((latest as GameState).phase, 'colours', 'next() preserves active practice drill');
  session.dispose();
});

test('LocalSession supports chinese8 practice mode with undo, endgame rerack, and continuous seat 0 turns', () => {
  let roomSnap: RoomSnapshot | null = null;
  let latest: GameState | null = null;
  let shots = 0;

  const session = new LocalSession(
    'practice',
    'EightBaller',
    1,
    'club',
    'standard',
    {
      onRoom: (r) => {
        roomSnap = r;
        latest = r.state;
      },
      onPlayers: () => {},
      onFrame: (s) => {
        latest = s;
      },
      onShot: (_seat, _cmd, res) => {
        shots++;
        latest = res.state;
      },
      onUpdate: (s) => {
        latest = s;
      },
      onPose: () => {},
      onReject: () => assert.fail('chinese8 practice shot should not be rejected'),
      onError: () => assert.fail('chinese8 practice should not error'),
    },
    { variant: 'chinese8' },
  );

  assert.ok(roomSnap !== null);
  assert.equal((roomSnap as RoomSnapshot).variant, 'chinese8');
  assert.equal((roomSnap as RoomSnapshot).playerCount, 2);
  assert.equal(session.variant, 'chinese8');
  assert.equal(session.playerCount, 2);
  assert.ok(latest !== null);
  assert.equal((latest as GameState).variant, 'chinese8');
  assert.equal((latest as GameState).inHandZone, 'kitchen');

  const startState: GameState = latest;
  const spec = getVariant('chinese8').table;
  const cue = defaultCuePlacement(startState);
  const dx = spec.hl / 2 - cue[0];
  const dz = -cue[1];
  const xz = startState.xz.slice();
  const on = startState.on.slice();
  xz[0] = cue[0];
  xz[1] = cue[1];
  on[0] = true;
  const el = minElevation(xz, on, dx, dz, 0, 0, spec) + 0.01;
  session.shoot({
    shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 5.5 },
    nominated: -1,
    cue,
  });

  assert.equal(shots, 1);
  assert.equal((latest as GameState).turn, 0, 'practice keeps turn on player');
  assert.equal((latest as GameState).shotNo, 1);

  assert.equal(session.undo(), true);
  assert.equal((latest as GameState).shotNo, 0);
  assert.equal((latest as GameState).variant, 'chinese8');

  session.rerack('endgame');
  assert.equal((latest as GameState).variant, 'chinese8');
  assert.equal((latest as GameState).inHandZone, 'anywhere');
  assert.deepEqual((latest as GameState).suits, ['solids', 'stripes']);
  session.next();
  assert.equal((latest as GameState).variant, 'chinese8');
  assert.equal((latest as GameState).inHandZone, 'anywhere', 'next() preserves chinese8 endgame drill');
  session.dispose();
});

test('LocalSession supports 3-player chase9 AI mode where both AI seats 1 and 2 play lawful turns', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });

  let roomSnap: RoomSnapshot | null = null;
  let latest: GameState | null = null;
  const shotSeats: number[] = [];
  const poseSeats = new Set<number>();

  const session = new LocalSession(
    'ai',
    'Hero',
    3,
    'club',
    'standard',
    {
      onRoom: (r) => {
        roomSnap = r;
        latest = r.state;
      },
      onPlayers: () => {},
      onFrame: (s) => {
        latest = s;
      },
      onShot: (seat, _cmd, res) => {
        shotSeats.push(seat);
        latest = res.state;
      },
      onUpdate: (s) => {
        latest = s;
      },
      onPose: (_pose, seat) => {
        if (seat !== undefined) poseSeats.add(seat);
      },
      onReject: () => assert.fail('valid 3P shot should not be rejected'),
      onError: () => assert.fail('3P AI session should not error'),
    },
    { variant: 'chase9', playerCount: 3 },
  );

  assert.ok(roomSnap !== null);
  assert.equal((roomSnap as RoomSnapshot).variant, 'chase9');
  assert.equal((roomSnap as RoomSnapshot).playerCount, 3);
  assert.equal(session.players.length, 3);
  assert.notEqual(session.players[1].name, session.players[2].name, 'AI seats should have distinct names');
  assert.ok(latest !== null);
  assert.equal((latest as GameState).scores.length, 3);
  assert.equal((latest as GameState).turn, 0);

  const s0: GameState = latest;
  const cue = defaultCuePlacement(s0);
  session.shoot({
    shot: { dx: 0, dz: 1, ec: Math.cos(0.05), es: Math.sin(0.05), oa: 0, ob: 0, speed: 1.0 },
    nominated: -1,
    cue,
  });
  assert.equal(shotSeats[0], 0);
  assert.equal((latest as GameState).turn, 1);
  assert.equal((latest as GameState).scores.length, 3);

  for (let guard = 0; guard < 18 && !(shotSeats.includes(1) && shotSeats.includes(2)); guard++) {
    const cur = latest as GameState;
    if (cur.phase === 'over') {
      session.next();
      if ((latest as GameState).turn === 0) {
        const nextCue = defaultCuePlacement(latest as GameState);
        session.shoot({
          shot: { dx: 0, dz: 1, ec: Math.cos(0.05), es: Math.sin(0.05), oa: 0, ob: 0, speed: 1.0 },
          nominated: -1,
          cue: nextCue,
        });
      }
    } else if (cur.turn === 0) {
      session.shoot({
        shot: { dx: 0, dz: 1, ec: Math.cos(0.05), es: Math.sin(0.05), oa: 0, ob: 0, speed: 1.0 },
        nominated: -1,
        cue: cur.inHand ? defaultCuePlacement(cur) : null,
      });
    }
    session.onShotPlaybackDone();
    t.mock.timers.tick(500);
    for (let step = 0; step < 14; step++) {
      t.mock.timers.tick(65);
    }
  }

  assert.ok(shotSeats.includes(1), `AI seat 1 must take a turn (shotSeats=${JSON.stringify(shotSeats)})`);
  assert.ok(shotSeats.includes(2), `AI seat 2 must take a turn (shotSeats=${JSON.stringify(shotSeats)})`);
  assert.ok(poseSeats.has(1), 'AI seat 1 must emit pose with seat=1');
  assert.ok(poseSeats.has(2), 'AI seat 2 must emit pose with seat=2');
  assert.equal((latest as GameState).scores.length, 3);
  assert.equal(
    (latest as GameState).scores.reduce((a, b) => a + b, 0),
    0,
    '3P chase9 scores must stay zero-sum',
  );
  session.dispose();
});

test('LocalSession emits AI presence with distinct cueStyles and enforces local loadout/emote parity', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });

  let latest: GameState | null = null;
  const aiPresences: Array<{ seat: number; p: SeatPresence }> = [];
  const emotes: EmoteEvent[] = [];
  let latestPlayers: RoomSnapshot['players'] = [];

  const session = new LocalSession(
    'ai',
    'Hero',
    1,
    'pro',
    'standard',
    {
      onRoom: (r) => {
        latest = r.state;
        latestPlayers = r.players;
      },
      onPlayers: (players) => {
        latestPlayers = players;
      },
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
      onPresence: (seat, p) => {
        assert.deepEqual(parseSeatPresence(p), p);
        aiPresences.push({ seat, p });
      },
      onEmote: (ev) => {
        emotes.push(ev);
      },
      onReject: () => assert.fail('unexpected reject'),
      onError: () => assert.fail('unexpected error'),
    },
    { variant: 'snooker', localCueStyle: 'rosewood' },
  );

  assert.equal(latestPlayers[0].cueStyle, 'rosewood');
  assert.equal(latestPlayers[1].cueStyle, 'ivory');

  session.sendLoadout('carbon');
  assert.equal(latestPlayers[0].cueStyle, 'carbon');

  session.sendEmote('shrug');
  session.sendEmote('taunt');
  assert.equal(emotes.length, 1);
  assert.equal(emotes[0].emote, 'shrug');
  t.mock.timers.tick(EMOTE_COOLDOWN_MS);
  session.sendEmote('taunt');
  assert.equal(emotes.length, 2);
  assert.equal(emotes[1].emote, 'taunt');

  assert.ok(latest !== null);
  const s0: GameState = latest;
  const cue = defaultCuePlacement(s0);
  const target = ballsOn(s0)[0] ?? 1;
  const rawDx = s0.xz[target * 2] - cue[0];
  const rawDz = s0.xz[target * 2 + 1] - cue[1];
  const len = Math.hypot(rawDx, rawDz) || 1;
  const dx = rawDx / len;
  const dz = rawDz / len;
  const xz = s0.xz.slice();
  xz[0] = cue[0];
  xz[1] = cue[1];
  const el = minElevation(xz, s0.on, dx, dz, 0, 0) + 0.01;
  session.shoot({
    shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 0.72 },
    nominated: -1,
    cue,
  });
  assert.equal(session.state.turn, 1, 'gentle pack touch must pass turn cleanly to AI seat 1');
  session.onShotPlaybackDone();
  t.mock.timers.tick(500);
  for (let i = 0; i < 14; i++) t.mock.timers.tick(65);

  assert.ok(aiPresences.some((e) => e.seat === 1 && e.p.m === 'feathering'));
  assert.ok(aiPresences.some((e) => e.seat === 1 && e.p.m === 'aiming'));
  session.dispose();
});
