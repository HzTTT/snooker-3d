import assert from 'node:assert/strict';
import test from 'node:test';

import { EMOTE_COOLDOWN_MS, parseSeatPresence } from '../shared/avatar.ts';
import type { EmoteEvent, SeatPresence } from '../shared/avatar.ts';
import { minElevation } from '../shared/cue.ts';
import { DEFAULT_CUE_BAG, resolveShotPhysics } from '../shared/equipment.ts';
import type { CueBagSpec } from '../shared/equipment.ts';
import { MAX_SHOT_SECONDS, startShot } from '../shared/match.ts';
import { applyGhostShotResult, createExamStep, createGhostMatch, scoreExamShot } from '../shared/modes.ts';
import { World } from '../shared/physics.ts';
import { computeHandicap } from '../shared/progression.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';
import { ballsOn, defaultCuePlacement, newFrame } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import type { PendingFlukeAck } from '../shared/etiquette.ts';
import type { ShotClockState } from '../shared/shotClock.ts';
import { getVariant } from '../shared/variants.ts';
import { FlukeApologyController } from '../src/game/flukeApology.ts';
import {
  AI_AIM_STEPS,
  AI_FEATHER_STEPS,
  AI_POSE_TICK_MS,
  AI_THINK_DELAY_MS,
  LocalSession,
  OnlineSession,
} from '../src/game/session.ts';
import type { RoomSnapshot } from '../src/game/session.ts';
import { makeSeededRng, sparseSnooker, strokeFor, withFakeCanvas } from './helpers.ts';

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
  assert.equal((roomSnap as RoomSnapshot).role, 'player');
  assert.equal((roomSnap as RoomSnapshot).seat, 0);
  assert.deepEqual((roomSnap as RoomSnapshot).spectators, []);
  assert.equal((roomSnap as RoomSnapshot).variant, 'chinese8');
  assert.equal((roomSnap as RoomSnapshot).playerCount, 2);
  assert.equal(session.role, 'player');
  assert.equal(session.seat, 0);
  assert.deepEqual(session.spectators, []);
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
    { variant: 'chase9', playerCount: 3, aiRand: makeSeededRng(301) },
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
    t.mock.timers.tick(AI_THINK_DELAY_MS + 20);
    for (let step = 0; step < AI_AIM_STEPS + AI_FEATHER_STEPS + 2; step++) {
      t.mock.timers.tick(AI_POSE_TICK_MS);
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
    { variant: 'snooker', localCueStyle: 'rosewood', aiRand: makeSeededRng(302) },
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
  t.mock.timers.tick(AI_THINK_DELAY_MS + 20);
  for (let i = 0; i < AI_AIM_STEPS + AI_FEATHER_STEPS + 2; i++) t.mock.timers.tick(AI_POSE_TICK_MS);

  assert.ok(aiPresences.some((e) => e.seat === 1 && e.p.m === 'feathering'));
  assert.ok(aiPresences.some((e) => e.seat === 1 && e.p.m === 'aiming'));
  session.dispose();
});

test('LocalSession supports tableTier, setupMode, seatBags, initialState, opponentNames, customModeTag, and replaceState for Exams', () => {
  let roomSnap: RoomSnapshot | null = null;
  let latest: GameState | null = null;
  let lastShotTurn = -1;
  let examStepResult: ReturnType<typeof scoreExamShot> | null = null;
  let frameEvents = 0;

  const step0 = createExamStep('snooker_lineup_exam', 0, 11);
  const customBag: CueBagSpec = {
    cueStyle: 'carbon',
    breakCue: 'carbon_breaker',
    tipId: 'kamui_pro',
    chalkId: 'taom_pro',
  };

  const session = new LocalSession(
    'practice',
    'Examinee',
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
        frameEvents += 1;
        latest = s;
      },
      onShot: (_seat, _cmd, res) => {
        lastShotTurn = res.state.turn;
        examStepResult = scoreExamShot('snooker_lineup_exam', step0, step0.state, res.state, res.telemetry);
        latest = res.state;
      },
      onUpdate: (s) => {
        latest = s;
      },
      onPose: () => {},
      onReject: () => assert.fail('exam shot should not be rejected'),
      onError: () => assert.fail('exam session should not error'),
    },
    {
      variant: 'snooker',
      tableTier: 'pro',
      setupMode: 'open',
      seatBags: [customBag, { ...DEFAULT_CUE_BAG }],
      initialState: step0.state,
      opponentNames: ['PAT 考官'],
      customModeTag: 'exam',
    },
  );

  assert.ok(roomSnap !== null);
  const snap = roomSnap as RoomSnapshot;
  assert.equal(snap.code, 'exam');
  assert.equal(snap.tableTier, 'pro');
  assert.equal(snap.setupMode, 'open');
  assert.equal(snap.handicap, false);
  assert.equal(snap.handicapPlan, null);
  assert.deepEqual(snap.seatBags, [customBag, { ...DEFAULT_CUE_BAG }]);
  assert.equal(session.tableTier, 'pro');
  assert.equal(session.setupMode, 'open');
  assert.equal(session.players[1].name, 'PAT 考官');
  assert.deepEqual(latest, step0.state);

  // Shoot deliberately away from all reds so the player misses: customModeTag must preserve post.turn=1 for scoreExamShot.
  const missEl = minElevation(step0.state.xz, step0.state.on, 0, 1, 0, 0, getVariant('snooker').table) + 0.01;
  session.shoot({
    shot: { dx: 0, dz: 1, ec: Math.cos(missEl), es: Math.sin(missEl), oa: 0, ob: 0, speed: 0.6 },
    nominated: -1,
    cue: null,
  });
  assert.equal(lastShotTurn, 1, 'custom mode must not clobber post.turn before exam scoring');
  assert.ok(examStepResult !== null && (examStepResult as { stepDone: boolean }).stepDone === true);
  assert.equal(session.undo(), false, 'undo is disabled in customModeTag sessions');

  // Advance to another custom step via replaceState.
  const escapeStep = createExamStep('snooker_escape_exam', 0, 22);
  session.replaceState(escapeStep.state);
  assert.equal(frameEvents, 1);
  assert.deepEqual(session.state, escapeStep.state);
  session.dispose();
});

test('LocalSession drives Playing the Ghost with Open Setup deterministic replay and replaceState', () => {
  const { ghost, game } = createGhostMatch('ghost4', 3, 'tour', 77);
  let latest: GameState | null = null;
  let lastResultHash = 0;
  let breakCmd: Parameters<LocalSession['shoot']>[0] | null = null;
  let afterBreak: ReturnType<typeof applyGhostShotResult> | null = null;

  const bag: CueBagSpec = {
    cueStyle: 'ivory',
    breakCue: 'phenolic_pro',
    tipId: 'hard_control',
    chalkId: 'taom_pro',
  };

  const session = new LocalSession(
    'practice',
    'Challenger',
    3,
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
      onShot: (_seat, _cmd, res) => {
        lastResultHash = res.hash;
        afterBreak = applyGhostShotResult(ghost, game, res.state, res.telemetry);
        latest = res.state;
      },
      onUpdate: (s) => {
        latest = s;
      },
      onPose: () => {},
      onReject: () => assert.fail('ghost break shot should not be rejected'),
      onError: () => assert.fail('ghost session should not error'),
    },
    {
      variant: 'chase4',
      tableTier: 'tour',
      setupMode: 'open',
      seatBags: [bag, { ...DEFAULT_CUE_BAG }],
      initialState: game,
      opponentNames: ['四球幽灵'],
      customModeTag: 'ghost',
    },
  );

  assert.ok(latest !== null);
  const spec = getVariant('chase4').table;
  const cue = defaultCuePlacement(game);
  const dx = spec.hl / 2 - cue[0];
  const dz = -cue[1];
  const xz = game.xz.slice();
  const on = game.on.slice();
  xz[0] = cue[0];
  xz[1] = cue[1];
  on[0] = true;
  const el = minElevation(xz, on, dx, dz, 0, 0, spec) + 0.01;
  breakCmd = {
    shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 5.5 },
    nominated: -1,
    cue,
  };
  session.shoot(breakCmd);

  // Verify Open Setup break cue physics + tour table tier produce bit-identical hash.
  const replayWorld = World.forVariant('chase4', 'tour');
  const breakPhysics = resolveShotPhysics('open', bag, true);
  assert.ok(startShot(replayWorld, game, breakCmd, breakPhysics));
  replayWorld.simulate(MAX_SHOT_SECONDS);
  assert.equal(replayWorld.hash(), lastResultHash);

  assert.ok(afterBreak !== null);
  const step = afterBreak as ReturnType<typeof applyGhostShotResult>;
  session.replaceState(step.nextGame);
  assert.deepEqual(session.state, step.nextGame);
  session.dispose();
});

test('OnlineSession sends extended create/join options and hydrates authoritative RoomSnapshot fields', () => {
  const prevWs = globalThis.WebSocket;
  const prevLocation = (globalThis as { location?: unknown }).location;
  const sent: ClientMsg[] = [];
  let activeMockWs: MockWebSocket | null = null;

  class MockWebSocket {
    static readonly OPEN = 1;
    readonly url: string;
    readyState = MockWebSocket.OPEN;
    private readonly listeners = new Map<string, Array<(ev: unknown) => void>>();

    constructor(url: string) {
      this.url = url;
      activeMockWs = this;
    }

    addEventListener(type: string, fn: (ev: unknown) => void): void {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }

    send(data: string): void {
      sent.push(JSON.parse(data) as ClientMsg);
    }

    close(): void {
      this.readyState = 3;
    }

    emit(type: string, ev: unknown = {}): void {
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }
  }

  Object.defineProperty(globalThis, 'WebSocket', { value: MockWebSocket, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'location', {
    value: { protocol: 'http:', host: '127.0.0.1:8787' },
    configurable: true,
    writable: true,
  });

  try {
    const createBag: CueBagSpec = {
      cueStyle: 'carbon',
      breakCue: 'carbon_breaker',
      tipId: 'kamui_pro',
      chalkId: 'taom_pro',
    };
    const joinBag: CueBagSpec = {
      cueStyle: 'maple',
      breakCue: 'ash_power',
      tipId: 'soft_spin',
      chalkId: 'diamond_blue',
    };
    const rooms: RoomSnapshot[] = [];

    const createSession = new OnlineSession(
      {
        kind: 'create',
        name: 'Host',
        bestOf: 3,
        variant: 'snooker',
        tableTier: 'pro',
        setupMode: 'open',
        handicap: true,
        cueBag: createBag,
      },
      {
        onRoom: (r) => rooms.push(r),
        onPlayers: () => {},
        onFrame: () => {},
        onShot: () => {},
        onUpdate: () => {},
        onPose: () => {},
        onReject: () => {},
        onError: () => {},
      },
    );

    assert.ok(activeMockWs !== null);
    (activeMockWs as MockWebSocket).emit('open');
    assert.deepEqual(sent[0], {
      t: 'create',
      v: PROTOCOL,
      name: 'Host',
      bestOf: 3,
      variant: 'snooker',
      tableTier: 'pro',
      setupMode: 'open',
      handicap: true,
      cueBag: createBag,
    });

    const plan = computeHandicap(1300, 1000, 'snooker', 3);
    const roomMsg: ServerMsg = {
      t: 'room',
      code: 'ABCDE',
      role: 'player',
      seat: 0,
      token: 'tok-host',
      bestOf: 3,
      variant: 'snooker',
      playerCount: 2,
      tableTier: 'pro',
      setupMode: 'open',
      handicap: true,
      handicapPlan: plan,
      seatBags: [createBag, joinBag],
      players: [
        { name: 'Host', online: true, ready: false },
        { name: 'Guest', online: true, ready: false },
      ],
      spectators: [],
      state: null,
    };
    (activeMockWs as MockWebSocket).emit('message', { data: JSON.stringify(roomMsg) });

    assert.equal(rooms.length, 1);
    assert.equal(createSession.tableTier, 'pro');
    assert.equal(createSession.setupMode, 'open');
    assert.deepEqual(createSession.handicapPlan, plan);
    assert.deepEqual(createSession.seatBags, [createBag, joinBag]);
    assert.deepEqual(rooms[0].seatBags, [createBag, joinBag]);
    assert.deepEqual(rooms[0].handicapPlan, plan);
    createSession.dispose();

    const joinSession = new OnlineSession(
      { kind: 'join', name: 'Guest', code: 'ABCDE', cueBag: joinBag },
      {
        onRoom: () => {},
        onPlayers: () => {},
        onFrame: () => {},
        onShot: () => {},
        onUpdate: () => {},
        onPose: () => {},
        onReject: () => {},
        onError: () => {},
      },
    );
    (activeMockWs as MockWebSocket).emit('open');
    assert.deepEqual(sent[1], {
      t: 'join',
      v: PROTOCOL,
      name: 'Guest',
      code: 'ABCDE',
      cueBag: joinBag,
    });
    joinSession.dispose();
  } finally {
    Object.defineProperty(globalThis, 'WebSocket', { value: prevWs, configurable: true, writable: true });
    if (prevLocation === undefined) {
      delete (globalThis as { location?: unknown }).location;
    } else {
      Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true, writable: true });
    }
  }
});

test('LocalSession.renameLocalPlayer updates seat 0 display name and emits onPlayers', () => {
  const playerSnapshots: string[][] = [];
  const session = new LocalSession(
    'ai',
    'OldPlayer',
    1,
    'club',
    'standard',
    {
      onRoom: () => {},
      onPlayers: (players) => {
        playerSnapshots.push(players.map((p) => p.name));
      },
      onFrame: () => {},
      onShot: () => {},
      onUpdate: () => {},
      onPose: () => {},
      onReject: () => {},
      onError: () => {},
    },
    { aiRand: makeSeededRng(303) },
  );

  assert.equal(session.players[0].name, 'OldPlayer');
  session.renameLocalPlayer('  NewPlayer  ');
  assert.equal(session.players[0].name, 'NewPlayer');
  assert.equal(playerSnapshots.length, 1);
  assert.equal(playerSnapshots[0][0], 'NewPlayer');

  // Unchanged normalized name should not re-emit onPlayers
  session.renameLocalPlayer('NewPlayer');
  assert.equal(playerSnapshots.length, 1);
  session.dispose();
});

test('LocalSession supports 4-player chase9 AI mode with 4 distinct names, 3 distinct AI cue styles, and lawful turns from seats 1/2/3', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });

  let roomSnap: RoomSnapshot | null = null;
  let latest: GameState | null = null;
  const shotSeats: number[] = [];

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
      onPose: () => {},
      onReject: () => assert.fail('valid 4P shot should not be rejected'),
      onError: () => assert.fail('4P AI session should not error'),
    },
    { variant: 'chase9', playerCount: 4, aiRand: makeSeededRng(304) },
  );

  assert.ok(roomSnap !== null);
  assert.equal((roomSnap as RoomSnapshot).playerCount, 4);
  assert.equal(session.players.length, 4);
  assert.equal(new Set(session.players.map((p) => p.name)).size, 4, 'all 4 players have distinct names');
  assert.equal(new Set(session.players.slice(1).map((p) => p.cueStyle)).size, 3, '3 AI seats have distinct cue styles');
  assert.ok(latest !== null);
  assert.equal((latest as GameState).scores.length, 4);

  const s0: GameState = latest;
  const cue = defaultCuePlacement(s0);
  session.shoot({
    shot: { dx: 0, dz: 1, ec: Math.cos(0.05), es: Math.sin(0.05), oa: 0, ob: 0, speed: 1.0 },
    nominated: -1,
    cue,
  });
  assert.equal(shotSeats[0], 0);
  assert.equal((latest as GameState).turn, 1);

  for (
    let guard = 0;
    guard < 28 && !(shotSeats.includes(1) && shotSeats.includes(2) && shotSeats.includes(3));
    guard++
  ) {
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
    t.mock.timers.tick(AI_THINK_DELAY_MS + 20);
    for (let step = 0; step < AI_AIM_STEPS + AI_FEATHER_STEPS + 2; step++) {
      t.mock.timers.tick(AI_POSE_TICK_MS);
    }
  }

  assert.ok(shotSeats.includes(1), `AI seat 1 must play (shotSeats=${JSON.stringify(shotSeats)})`);
  assert.ok(shotSeats.includes(2), `AI seat 2 must play (shotSeats=${JSON.stringify(shotSeats)})`);
  assert.ok(shotSeats.includes(3), `AI seat 3 must play (shotSeats=${JSON.stringify(shotSeats)})`);
  assert.equal((latest as GameState).scores.length, 4);
  assert.equal(
    (latest as GameState).scores.reduce((a, b) => a + b, 0),
    0,
    '4P chase9 scores must stay zero-sum',
  );
  session.dispose();
});

test('OnlineSession ignores stale socket close/message after reconnect and clears pingTimer before re-opening', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100_000 });

  const prevWs = globalThis.WebSocket;
  const prevLocation = (globalThis as { location?: unknown }).location;
  const sockets: TrackedWebSocket[] = [];

  class TrackedWebSocket {
    static readonly OPEN = 1;
    readonly url: string;
    readonly sent: ClientMsg[] = [];
    readyState = TrackedWebSocket.OPEN;
    private readonly listeners = new Map<string, Array<(ev: unknown) => void>>();

    constructor(url: string) {
      this.url = url;
      sockets.push(this);
    }

    addEventListener(type: string, fn: (ev: unknown) => void): void {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }

    send(data: string): void {
      this.sent.push(JSON.parse(data) as ClientMsg);
    }

    close(): void {
      this.readyState = 3;
    }

    emit(type: string, ev: unknown = {}): void {
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }
  }

  Object.defineProperty(globalThis, 'WebSocket', { value: TrackedWebSocket, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'location', {
    value: { protocol: 'http:', host: '127.0.0.1:8787' },
    configurable: true,
    writable: true,
  });

  const connEvents: Array<'connected' | 'connecting' | 'offline'> = [];
  const errors: string[] = [];

  try {
    const session = new OnlineSession(
      { kind: 'create', name: 'Host', bestOf: 3, variant: 'snooker' },
      {
        onRoom: () => {},
        onPlayers: () => {},
        onFrame: () => {},
        onShot: () => {},
        onUpdate: () => {},
        onPose: () => {},
        onReject: () => {},
        onError: (code) => errors.push(code),
        onConnection: (status) => connEvents.push(status),
      },
    );

    assert.equal(sockets.length, 1);
    const ws0 = sockets[0];
    ws0.emit('open');
    const roomMsg: ServerMsg = {
      t: 'room',
      code: 'ABCDE',
      role: 'player',
      seat: 0,
      token: 'tok-host',
      bestOf: 3,
      variant: 'snooker',
      playerCount: 2,
      tableTier: 'club',
      setupMode: 'fixed',
      handicap: false,
      handicapPlan: null,
      seatBags: [{ ...DEFAULT_CUE_BAG }, { ...DEFAULT_CUE_BAG }],
      players: [{ name: 'Host', online: true, ready: false }],
      spectators: [],
      state: null,
    };
    ws0.emit('message', { data: JSON.stringify(roomMsg) });

    // Disconnect ws0 -> schedules reconnect after 600ms
    ws0.emit('close', { code: 1006 });
    t.mock.timers.tick(600);
    assert.equal(sockets.length, 2, 'reconnect must create a new WebSocket');

    const ws1 = sockets[1];
    ws1.emit('open');
    assert.equal(ws1.sent[0]?.t, 'rejoin');

    // Re-emitting open on active socket must NOT leak a second ping interval
    ws1.emit('open');

    connEvents.length = 0;
    errors.length = 0;

    // Late/stale close + stale error message from ws0 must be ignored completely
    ws0.emit('message', { data: JSON.stringify({ t: 'error', code: 'noRoom' } satisfies ServerMsg) });
    ws0.emit('close', { code: 1006 });

    assert.deepEqual(errors, [], 'stale socket message must be ignored');
    assert.deepEqual(connEvents, [], 'stale socket close must not mark active session offline');

    // Active socket pingTimer must still fire exactly once per 10s, with no duplicate reconnect socket created
    t.mock.timers.tick(10_000);
    const pingsAfter10s = ws1.sent.filter((m) => m.t === 'ping');
    assert.equal(pingsAfter10s.length, 1, 'active socket pingTimer must stay intact with exactly 1 ping per 10s');
    assert.equal(sockets.length, 2, 'stale socket close must not schedule a duplicate reconnect');

    session.dispose();
  } finally {
    Object.defineProperty(globalThis, 'WebSocket', { value: prevWs, configurable: true, writable: true });
    if (prevLocation === undefined) {
      delete (globalThis as { location?: unknown }).location;
    } else {
      Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true, writable: true });
    }
  }
});

test('OnlineSession update rebases pendingFluke against skewed serverNow and room avoids double callbacks', (t) => {
  const localNow = 100_000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: localNow });

  const prevWs = globalThis.WebSocket;
  const prevLocation = (globalThis as { location?: unknown }).location;
  let activeWs: SkewMockWebSocket | null = null;

  class SkewMockWebSocket {
    static readonly OPEN = 1;
    readyState = SkewMockWebSocket.OPEN;
    private readonly listeners = new Map<string, Array<(ev: unknown) => void>>();

    constructor(_url: string) {
      activeWs = this;
    }

    addEventListener(type: string, fn: (ev: unknown) => void): void {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }

    send(_data: string): void {}

    close(): void {
      this.readyState = 3;
    }

    emit(type: string, ev: unknown = {}): void {
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }
  }

  Object.defineProperty(globalThis, 'WebSocket', { value: SkewMockWebSocket, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'location', {
    value: { protocol: 'http:', host: '127.0.0.1:8787' },
    configurable: true,
    writable: true,
  });

  const flukeCtrl = new FlukeApologyController();
  const flukeCallbacks: Array<{ pending: PendingFlukeAck | null; serverNow: number | undefined }> = [];
  const shotClockCallbacks: Array<ShotClockState | null> = [];
  let roomCount = 0;

  try {
    const session = new OnlineSession(
      { kind: 'join', name: 'Guest', code: 'ABCDE' },
      {
        onRoom: (r) => {
          roomCount++;
          flukeCtrl.syncPending(r.pendingFluke ?? null, r.serverNow, Date.now());
        },
        onPlayers: () => {},
        onFrame: () => {},
        onShot: () => {},
        onUpdate: () => {},
        onPose: () => {},
        onFlukePending: (pending, serverNow) => {
          flukeCallbacks.push({ pending, serverNow });
          flukeCtrl.syncPending(pending, serverNow, Date.now());
        },
        onShotClock: (clk) => {
          shotClockCallbacks.push(clk);
        },
        onReject: () => {},
        onError: () => {},
      },
    );

    assert.ok(activeWs !== null);
    const ws = activeWs as SkewMockWebSocket;
    ws.emit('open');

    const frameState = newFrame(7, 0, [0, 0], 1);
    const roomMsg: ServerMsg = {
      t: 'room',
      code: 'ABCDE',
      role: 'player',
      seat: 0,
      token: 'tok-guest',
      bestOf: 3,
      variant: 'snooker',
      playerCount: 2,
      tableTier: 'club',
      setupMode: 'fixed',
      handicap: false,
      handicapPlan: null,
      seatBags: [{ ...DEFAULT_CUE_BAG }, { ...DEFAULT_CUE_BAG }],
      players: [
        { name: 'Guest', online: true, ready: false },
        { name: 'Host', online: true, ready: false },
      ],
      spectators: [],
      state: frameState,
      serverNow: localNow,
    };
    ws.emit('message', { data: JSON.stringify(roomMsg) });
    assert.equal(roomCount, 1);
    assert.equal(flukeCallbacks.length, 0, 'case room must not redundantly fire onFlukePending after onRoom');
    assert.equal(shotClockCallbacks.length, 0, 'case room must not redundantly fire onShotClock after onRoom');

    // Server clock is +60s ahead of client clock; case 'update' must forward msg.serverNow
    const skewedServerNow = localNow + 60_000;
    const pendingFluke: PendingFlukeAck = {
      id: 'srv:f1:s3',
      seat: 0,
      reason: 'wrong_pocket',
      openedAt: skewedServerNow - 1_000,
      deadlineAt: skewedServerNow + 7_000,
      frameOver: false,
    };
    const updateMsg: ServerMsg = {
      t: 'update',
      state: frameState,
      calls: [],
      pendingFluke,
      serverNow: skewedServerNow,
    };
    ws.emit('message', { data: JSON.stringify(updateMsg) });

    assert.equal(flukeCallbacks.length, 1);
    assert.equal(flukeCallbacks[0].serverNow, skewedServerNow, 'case update must pass msg.serverNow to onFlukePending');
    const view = flukeCtrl.getView(0, localNow);
    assert.ok(view !== null, 'FlukeApologyController must keep prompt visible under +60s server clock skew');
    assert.equal(view.id, 'srv:f1:s3');
    assert.equal(view.remainingMs, 7_000);

    session.dispose();
  } finally {
    Object.defineProperty(globalThis, 'WebSocket', { value: prevWs, configurable: true, writable: true });
    if (prevLocation === undefined) {
      delete (globalThis as { location?: unknown }).location;
    } else {
      Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true, writable: true });
    }
  }
});

test('LocalSession uses injected rng/aiRand for deterministic frame & rerack seeds and enforces challenge capabilities', () => {
  const mkCallbacks = (onState: (s: GameState) => void, onRejectReason?: (r: string) => void) => ({
    onRoom: (r: RoomSnapshot) => {
      if (r.state) onState(r.state);
    },
    onPlayers: () => {},
    onFrame: (s: GameState) => onState(s),
    onShot: () => {},
    onUpdate: () => {},
    onPose: () => {},
    onDisruptRejected: (reason: string) => onRejectReason?.(reason),
    onReject: () => {},
    onError: () => {},
  });

  let stateA: GameState | null = null;
  let stateB: GameState | null = null;
  const sA = new LocalSession(
    'practice',
    'P',
    1,
    'club',
    'standard',
    mkCallbacks((s) => {
      stateA = s;
    }),
    {
      variant: 'chinese8',
      rng: makeSeededRng(777),
    },
  );
  const sB = new LocalSession(
    'practice',
    'P',
    1,
    'club',
    'standard',
    mkCallbacks((s) => {
      stateB = s;
    }),
    {
      variant: 'chinese8',
      aiRand: makeSeededRng(777),
    },
  );
  assert.deepEqual(stateA, stateB, 'identical injected rng/aiRand must produce identical initial break racks');

  sA.rerack('standard');
  sB.rerack('standard');
  assert.deepEqual(stateA, stateB, 'identical injected rng/aiRand must produce identical rerack layouts');
  sA.dispose();
  sB.dispose();

  const rejectReasons: string[] = [];
  const examStep = createExamStep('snooker_lineup_exam', 0, 11);
  const examSession = new LocalSession(
    'practice',
    'Examinee',
    1,
    'club',
    'standard',
    mkCallbacks(
      () => {},
      (r) => rejectReasons.push(r),
    ),
    {
      variant: 'snooker',
      initialState: examStep.state,
      customModeTag: 'exam',
      rng: makeSeededRng(778),
    },
  );
  assert.equal(examSession.shotClockSec, 0);
  assert.equal(examSession.disrupt('smoke'), false, 'challenge mode must disallow disruption');
  assert.deepEqual(rejectReasons, ['mode_disabled']);
  examSession.dispose();
});

test('shared test helpers (strokeFor, sparseSnooker, withFakeCanvas, makeSeededRng) behave reliably', () => {
  const r1 = makeSeededRng(12345);
  const r2 = makeSeededRng(12345);
  const seq1 = [r1(), r1(), r1(), r1()];
  const seq2 = [r2(), r2(), r2(), r2()];
  assert.deepEqual(seq1, seq2);
  for (const v of seq1) assert.ok(v >= 0 && v < 1);

  const sparse = sparseSnooker([
    [0, -0.5, 0],
    [1, 0.2, 0],
  ]);
  assert.equal(sparse.on[0], true);
  assert.equal(sparse.on[1], true);
  assert.equal(sparse.on[2], false);
  const cmd = strokeFor(sparse, 1, 0, 2.0);
  const world = World.forVariant('snooker');
  assert.ok(startShot(world, sparse, cmd), 'strokeFor must produce a lawful ShotCmd accepted by startShot');

  const prevDoc = globalThis.document;
  const imgWidth = withFakeCanvas(() => {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    assert.ok(ctx);
    const img = ctx.createImageData(64, 32);
    ctx.putImageData(img, 0, 0);
    return img.width;
  });
  assert.equal(imgWidth, 64);
  assert.equal(globalThis.document, prevDoc, 'withFakeCanvas must restore globalThis.document');

  assert.throws(() =>
    withFakeCanvas(() => {
      throw new Error('boom');
    }),
  );
  assert.equal(globalThis.document, prevDoc, 'withFakeCanvas must restore globalThis.document on throw');
});
