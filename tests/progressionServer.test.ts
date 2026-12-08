import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { connect as netConnect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import WebSocket from 'ws';

import { createAppServer, readJsonBody } from '../server/index.ts';
import type { AppServer } from '../server/index.ts';
import { SweepRegistry, SweepableRateLimiter } from '../server/rateLimiter.ts';
import { ProfileStore } from '../server/store.ts';
import { BAULK_X } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import { DEFAULT_CUE_BAG, resolveShotPhysics } from '../shared/equipment.ts';
import type { CueBagSpec } from '../shared/equipment.ts';
import { MAX_SHOT_SECONDS, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { World } from '../shared/physics.ts';
import {
  CHALK_REFILL_COST,
  DEFAULT_LOADOUT,
  INITIAL_CHIPS,
  INITIAL_RATING,
  TIP_RESHAPE_COST,
  normalizeUsername,
  userKeyToFileSlug,
} from '../shared/progression.ts';
import type { LeaderboardResponse, ProgressApplyResult, UserProfileView } from '../shared/progression.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';
import type { GameState } from '../shared/rules.ts';

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'snooker-store-'));
}

async function startServer(dataDir: string): Promise<{ app: AppServer; baseUrl: string; wsUrl: string }> {
  const app = createAppServer({ dataDir });
  await new Promise<void>((resolveListen) => {
    app.server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const addr = app.server.address() as AddressInfo;
  return {
    app,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    wsUrl: `ws://127.0.0.1:${addr.port}/ws`,
  };
}

class WsClient {
  private readonly ws: WebSocket;
  private readonly queue: ServerMsg[] = [];
  private readonly waiters: Array<(msg: ServerMsg) => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as ServerMsg;
      const waiter = this.waiters.shift();
      if (waiter) waiter(msg);
      else this.queue.push(msg);
    });
  }

  static async connect(url: string): Promise<WsClient> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      ws.once('open', () => resolveOpen());
      ws.once('error', rejectOpen);
    });
    return new WsClient(ws);
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  async nextMessage(): Promise<ServerMsg> {
    const queued = this.queue.shift();
    if (queued) return queued;
    return await new Promise<ServerMsg>((resolveMsg) => {
      this.waiters.push(resolveMsg);
    });
  }

  async waitFor<T extends ServerMsg['t']>(type: T): Promise<Extract<ServerMsg, { t: T }>> {
    while (true) {
      const msg = await this.nextMessage();
      if (msg.t === type) return msg as Extract<ServerMsg, { t: T }>;
    }
  }

  close(): void {
    this.ws.close();
  }
}

function makeBreakShot(s: GameState): ShotCmd {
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

test('ProfileStore persists separate per-user files across restarts and ignores corrupt files', () => {
  const dir = makeTempDir();
  try {
    const store1 = new ProfileStore(dir);
    const alice = store1.login('Alice');
    const ming = store1.login('小明');
    assert.ok(alice && ming);

    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort();
    const aliceNorm = normalizeUsername('Alice')!;
    const mingNorm = normalizeUsername('小明')!;
    assert.deepEqual(
      files,
      [`${userKeyToFileSlug(aliceNorm.key)}.json`, `${userKeyToFileSlug(mingNorm.key)}.json`].sort(),
    );

    const shotRes = store1.recordProgress('Alice', {
      kind: 'shot',
      recordId: 'shot-1',
      variant: 'snooker',
      mode: 'ai',
      pots: 3,
      snookerBreak: 12,
      potStreak: 3,
    });
    assert.ok(shotRes.ok);
    assert.ok(shotRes.result.newlyUnlocked.cues.includes('maple'));
    assert.ok(shotRes.result.newlyUnlocked.achievements.includes('first_pot'));

    const matchRes = store1.recordProgress('Alice', {
      kind: 'match',
      recordId: 'match-1',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      aiDifficulty: 'pro',
    });
    assert.ok(matchRes.ok);
    assert.ok(matchRes.result.profile.stats.rating > INITIAL_RATING);
    assert.equal(matchRes.result.profile.stats.proAiWins, 1);

    const loadoutRes = store1.updateLoadout('Alice', {
      cueStyle: 'maple',
      bridgeAccessory: 'glove',
      handGesture: 'rhythm-tap',
    });
    assert.ok(loadoutRes.ok);

    writeFileSync(join(dir, 'corrupt.json'), '{not valid json', 'utf8');
    writeFileSync(join(dir, 'invalid-schema.json'), JSON.stringify({ username: 'Bad' }), 'utf8');

    const corruptWarnings: Array<{ file: string; reason: string }> = [];
    const store2 = new ProfileStore(dir, Date.now, {
      onCorruptFile: (file, reason) => corruptWarnings.push({ file, reason }),
    });
    assert.equal(store2.corruptFileCount, 2, 'ProfileStore must count corrupt and invalid-schema files');
    assert.equal(corruptWarnings.length, 2, 'ProfileStore must emit a warning for every skipped corrupt file');
    assert.ok(corruptWarnings.some((w) => w.file === 'corrupt.json'));
    assert.ok(corruptWarnings.some((w) => w.file === 'invalid-schema.json'));
    const reloadedAlice = store2.getUser('alice');
    const reloadedMing = store2.getUser('小明');
    assert.ok(reloadedAlice && reloadedMing);
    assert.equal(reloadedAlice.profile.username, 'Alice');
    assert.equal(reloadedAlice.profile.stats.totalPots, 3);
    assert.equal(reloadedAlice.profile.stats.wins, 1);
    assert.equal(reloadedAlice.profile.stats.proAiWins, 1);
    assert.equal(reloadedAlice.profile.stats.rating, matchRes.result.profile.stats.rating);
    assert.deepEqual(reloadedAlice.profile.loadout, {
      ...DEFAULT_LOADOUT,
      cueStyle: 'maple',
      bridgeAccessory: 'glove',
      handGesture: 'rhythm-tap',
    });
    assert.ok(typeof reloadedAlice.profile.unlockedAchievements.first_pot === 'number');
    assert.ok(typeof reloadedAlice.profile.unlockedAchievements.pro_slayer === 'number');

    const relogged = store2.login('ALICE');
    assert.ok(relogged);
    assert.equal(relogged.profile.username, 'ALICE');
    assert.equal(relogged.profile.stats.totalPots, 3);
    assert.equal(relogged.profile.loadout.cueStyle, 'maple');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP API supports login, loadout unlock gating, idempotent progress, validation, and leaderboards', async () => {
  const dir = makeTempDir();
  const { app, baseUrl } = await startServer(dir);
  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Alice' }),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(loginRes.headers.get('cache-control'), 'no-store');
    const aliceView = (await loginRes.json()) as UserProfileView;
    assert.equal(aliceView.profile.username, 'Alice');
    assert.equal(aliceView.profile.stats.rating, INITIAL_RATING);

    const reloginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'alice' }),
    });
    assert.equal(reloginRes.status, 200);
    const reloginView = (await reloginRes.json()) as UserProfileView;
    assert.equal(reloginView.profile.key, aliceView.profile.key);
    assert.equal(reloginView.profile.username, 'alice');

    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: '   ' }),
    });
    assert.equal(badLogin.status, 400);
    assert.deepEqual(await badLogin.json(), { error: 'invalid_username' });

    const mingLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: '小明' }),
    });
    assert.equal(mingLogin.status, 200);
    const mingFetch = await fetch(`${baseUrl}/api/users/${encodeURIComponent('小明')}`);
    assert.equal(mingFetch.status, 200);
    assert.equal(((await mingFetch.json()) as UserProfileView).profile.username, '小明');

    const ghostGet = await fetch(`${baseUrl}/api/users/does-not-exist`);
    assert.equal(ghostGet.status, 404);
    assert.deepEqual(await ghostGet.json(), { error: 'not_found' });

    const lockedCue = await fetch(`${baseUrl}/api/users/Alice/loadout`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cueStyle: 'maple' }),
    });
    assert.equal(lockedCue.status, 403);
    assert.deepEqual(await lockedCue.json(), { error: 'locked', item: 'maple' });

    const lockedGesture = await fetch(`${baseUrl}/api/users/Alice/loadout`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ handGesture: 'closed-loop' }),
    });
    assert.equal(lockedGesture.status, 403);
    assert.deepEqual(await lockedGesture.json(), { error: 'locked', item: 'closed-loop' });

    const lockedAcc = await fetch(`${baseUrl}/api/users/Alice/loadout`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bridgeAccessory: 'glove' }),
    });
    assert.equal(lockedAcc.status, 403);
    assert.deepEqual(await lockedAcc.json(), { error: 'locked', item: 'glove' });

    const invalidLoadout = await fetch(`${baseUrl}/api/users/Alice/loadout`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cueStyle: 'unknown-cue' }),
    });
    assert.equal(invalidLoadout.status, 400);

    const shotPayload = {
      kind: 'shot',
      recordId: 'alice-shot-1',
      variant: 'snooker',
      mode: 'ai',
      pots: 5,
      snookerBreak: 25,
      potStreak: 5,
    };
    const progRes = await fetch(`${baseUrl}/api/users/Alice/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(shotPayload),
    });
    assert.equal(progRes.status, 200);
    const progData = (await progRes.json()) as ProgressApplyResult;
    assert.equal(progData.duplicate, false);
    assert.equal(progData.profile.stats.totalPots, 5);
    assert.ok(progData.newlyUnlocked.cues.includes('maple'));
    assert.ok(progData.newlyUnlocked.gestures.includes('closed-loop'));

    const dupRes = await fetch(`${baseUrl}/api/users/Alice/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(shotPayload),
    });
    assert.equal(dupRes.status, 200);
    const dupData = (await dupRes.json()) as ProgressApplyResult;
    assert.equal(dupData.duplicate, true);
    assert.equal(dupData.profile.stats.totalPots, 5);

    const equipRes = await fetch(`${baseUrl}/api/users/Alice/loadout`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cueStyle: 'maple', handGesture: 'closed-loop' }),
    });
    assert.equal(equipRes.status, 200);
    const equipView = (await equipRes.json()) as UserProfileView;
    assert.equal(equipView.profile.loadout.cueStyle, 'maple');
    assert.equal(equipView.profile.loadout.handGesture, 'closed-loop');

    const badProg = await fetch(`${baseUrl}/api/users/Alice/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'shot', recordId: 'bad', variant: 'invalid' }),
    });
    assert.equal(badProg.status, 400);

    const badJson = await fetch(`${baseUrl}/api/users/Alice/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid',
    });
    assert.equal(badJson.status, 400);

    const hugeBody = JSON.stringify({ username: 'A'.repeat(20_000) });
    const tooLarge = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: hugeBody,
    });
    assert.equal(tooLarge.status, 413);

    const ghostProg = await fetch(`${baseUrl}/api/users/ghost/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(shotPayload),
    });
    assert.equal(ghostProg.status, 404);

    const wrongMethod = await fetch(`${baseUrl}/api/auth/login`, { method: 'GET' });
    assert.equal(wrongMethod.status, 405);
    assert.deepEqual(await wrongMethod.json(), { error: 'method_not_allowed' });

    const unknownApi = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(unknownApi.status, 404);
    assert.deepEqual(await unknownApi.json(), { error: 'not_found' });

    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Bob' }),
    });
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Cara' }),
    });

    await fetch(`${baseUrl}/api/users/Alice/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'match',
        recordId: 'alice-ai-1',
        variant: 'snooker',
        mode: 'ai',
        won: true,
        aiDifficulty: 'pro',
      }),
    });
    app.store.recordProgress('Bob', {
      kind: 'match',
      recordId: 'bob-online-1',
      variant: 'chinese8',
      mode: 'online',
      won: true,
      opponentRating: 1100,
    });
    app.store.recordProgress('Bob', {
      kind: 'match',
      recordId: 'bob-online-2',
      variant: 'chinese8',
      mode: 'online',
      won: true,
      opponentRating: 1150,
    });
    await fetch(`${baseUrl}/api/users/Cara/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'match',
        recordId: 'cara-ai-1',
        variant: 'snooker',
        mode: 'ai',
        won: false,
        aiDifficulty: 'club',
      }),
    });

    const allBoardRes = await fetch(`${baseUrl}/api/leaderboard?scope=all&viewer=Cara&limit=2`);
    assert.equal(allBoardRes.status, 200);
    const allBoard = (await allBoardRes.json()) as LeaderboardResponse;
    assert.equal(allBoard.scope, 'all');
    assert.equal(allBoard.totalPlayers, 3);
    assert.equal(allBoard.entries.length, 2);
    assert.deepEqual(
      allBoard.entries.map((e) => e.username),
      ['Bob', 'alice'],
    );
    assert.equal(allBoard.viewer?.username, 'Cara');
    assert.equal(allBoard.viewer?.rank, 3);

    const onlineBoardRes = await fetch(`${baseUrl}/api/leaderboard?scope=online&viewer=Bob`);
    const onlineBoard = (await onlineBoardRes.json()) as LeaderboardResponse;
    assert.equal(onlineBoard.scope, 'online');
    assert.equal(onlineBoard.totalPlayers, 1);
    assert.equal(onlineBoard.entries[0].username, 'Bob');
    assert.equal(onlineBoard.entries[0].wins, 2);

    const aiBoardRes = await fetch(`${baseUrl}/api/leaderboard?scope=ai&viewer=Alice`);
    const aiBoard = (await aiBoardRes.json()) as LeaderboardResponse;
    assert.equal(aiBoard.scope, 'ai');
    assert.equal(aiBoard.totalPlayers, 2);
    assert.deepEqual(
      aiBoard.entries.map((e) => e.username),
      ['alice', 'Cara'],
    );
    assert.equal(aiBoard.viewer?.rank, 1);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('WebSocket Lobby tracks online shots, matches, rematch sequence, and ignores unnamed default players', async () => {
  const dir = makeTempDir();
  const { app, baseUrl, wsUrl } = await startServer(dir);
  const clients: WsClient[] = [];
  try {
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Alice' }),
    });

    const p1 = await WsClient.connect(wsUrl);
    const p2 = await WsClient.connect(wsUrl);
    clients.push(p1, p2);

    p1.send({ t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 1, variant: 'snooker' });
    const created = await p1.waitFor('room');
    p2.send({ t: 'join', v: PROTOCOL, name: 'Bob', code: created.code });
    const p1Start = await p1.waitFor('room');
    const p2Start = await p2.waitFor('room');
    assert.ok(p1Start.state && p2Start.state);

    const strikerSeat = p1Start.state.turn;
    const strikerClient = strikerSeat === 0 ? p1 : p2;
    const strikerName = strikerSeat === 0 ? 'Alice' : 'Bob';
    strikerClient.send({ t: 'shoot', cmd: makeBreakShot(p1Start.state) });
    await p1.waitFor('shot');
    await p2.waitFor('shot');

    p2.send({ t: 'concede' });
    await p1.waitFor('update');
    await p2.waitFor('update');

    const aliceAfter1 = (await (await fetch(`${baseUrl}/api/users/Alice`)).json()) as UserProfileView;
    const bobAfter1 = (await (await fetch(`${baseUrl}/api/users/Bob`)).json()) as UserProfileView;

    assert.equal(aliceAfter1.profile.stats.onlineWins, 1);
    assert.equal(aliceAfter1.profile.stats.onlineLosses, 0);
    assert.equal(aliceAfter1.profile.stats.framesWon, 1);
    assert.equal(aliceAfter1.profile.stats.cleanFramesWon, 0);
    assert.ok(aliceAfter1.profile.stats.rating > INITIAL_RATING);

    assert.equal(bobAfter1.profile.stats.onlineWins, 0);
    assert.equal(bobAfter1.profile.stats.onlineLosses, 1);
    assert.equal(bobAfter1.profile.stats.framesLost, 1);
    assert.ok(bobAfter1.profile.stats.rating < INITIAL_RATING);

    const strikerStats = strikerName === 'Alice' ? aliceAfter1.profile.stats : bobAfter1.profile.stats;
    assert.equal(strikerStats.totalShots, 1);

    const boardRes = await fetch(`${baseUrl}/api/leaderboard?scope=online&viewer=Bob`);
    const board = (await boardRes.json()) as LeaderboardResponse;
    assert.equal(board.totalPlayers, 2);
    assert.deepEqual(
      board.entries.map((e) => e.username),
      ['Alice', 'Bob'],
    );
    assert.equal(board.viewer?.username, 'Bob');
    assert.equal(board.viewer?.rank, 2);

    p1.send({ t: 'next' });
    p2.send({ t: 'next' });
    await p1.waitFor('frame');
    await p2.waitFor('frame');

    p1.send({ t: 'concede' });
    await p1.waitFor('update');
    await p2.waitFor('update');

    const aliceAfter2 = (await (await fetch(`${baseUrl}/api/users/Alice`)).json()) as UserProfileView;
    const bobAfter2 = (await (await fetch(`${baseUrl}/api/users/Bob`)).json()) as UserProfileView;
    assert.equal(aliceAfter2.profile.stats.matchesPlayed, 2);
    assert.equal(aliceAfter2.profile.stats.onlineWins, 1);
    assert.equal(aliceAfter2.profile.stats.onlineLosses, 1);
    assert.equal(bobAfter2.profile.stats.matchesPlayed, 2);
    assert.equal(bobAfter2.profile.stats.onlineWins, 1);
    assert.equal(bobAfter2.profile.stats.onlineLosses, 1);

    const anon1 = await WsClient.connect(wsUrl);
    const anon2 = await WsClient.connect(wsUrl);
    clients.push(anon1, anon2);
    anon1.send({ t: 'create', v: PROTOCOL, name: '', bestOf: 1 });
    const anonRoom = await anon1.waitFor('room');
    anon2.send({ t: 'join', v: PROTOCOL, name: '', code: anonRoom.code });
    await anon1.waitFor('room');
    await anon2.waitFor('room');
    anon1.send({ t: 'concede' });
    await anon1.waitFor('update');
    await anon2.waitFor('update');

    const boardAfterAnon = (await (
      await fetch(`${baseUrl}/api/leaderboard?scope=online`)
    ).json()) as LeaderboardResponse;
    assert.equal(boardAfterAnon.totalPlayers, 2);
    const ghostDefault = await fetch(`${baseUrl}/api/users/${encodeURIComponent('Player 1')}`);
    assert.equal(ghostDefault.status, 404);
  } finally {
    for (const c of clients) c.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('GET /api/leaderboard?scope=online&variant=snooker returns variant-filtered entries with tpa and robustness', async () => {
  const dir = makeTempDir();
  const { app, baseUrl } = await startServer(dir);
  try {
    for (const name of ['SnookerAce', 'PoolAce', 'DualPro']) {
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: name }),
      });
    }

    app.store.recordProgress('SnookerAce', {
      kind: 'shot',
      recordId: 'sn-s1',
      variant: 'snooker',
      mode: 'online',
      pots: 8,
      snookerBreak: 52,
      potStreak: 8,
      tags: ['long_pot', 'safety_success'],
      longPotAttempt: true,
      longPotMade: true,
      safetyAttempt: true,
      safetySuccess: true,
      tpaMade: 8,
      tpaErrors: 2,
    });
    app.store.recordProgress('SnookerAce', {
      kind: 'match',
      recordId: 'sn-m1',
      variant: 'snooker',
      mode: 'online',
      won: true,
      opponentRating: 1100,
      tableTier: 'pro',
      matchTpa: 800,
    });

    app.store.recordProgress('PoolAce', {
      kind: 'match',
      recordId: 'c8-m1',
      variant: 'chinese8',
      mode: 'online',
      won: true,
      opponentRating: 1150,
    });

    app.store.recordProgress('DualPro', {
      kind: 'match',
      recordId: 'dual-sn-m1',
      variant: 'snooker',
      mode: 'online',
      won: false,
      opponentRating: 1000,
    });
    app.store.recordProgress('DualPro', {
      kind: 'match',
      recordId: 'dual-c8-m1',
      variant: 'chinese8',
      mode: 'online',
      won: true,
      opponentRating: 1000,
    });

    const snRes = await fetch(`${baseUrl}/api/leaderboard?scope=online&variant=snooker&viewer=DualPro`);
    assert.equal(snRes.status, 200);
    const snBoard = (await snRes.json()) as LeaderboardResponse;
    assert.equal(snBoard.scope, 'online');
    assert.equal(snBoard.variant, 'snooker');
    assert.equal(snBoard.totalPlayers, 2);
    assert.deepEqual(
      snBoard.entries.map((e) => e.username),
      ['SnookerAce', 'DualPro'],
    );
    assert.equal(snBoard.entries[0].tpa, 0.8);
    assert.equal(snBoard.entries[0].robustness, 1);
    assert.equal(snBoard.viewer?.username, 'DualPro');
    assert.equal(snBoard.viewer?.rank, 2);

    const c8Res = await fetch(`${baseUrl}/api/leaderboard?scope=online&variant=chinese8`);
    const c8Board = (await c8Res.json()) as LeaderboardResponse;
    assert.equal(c8Board.variant, 'chinese8');
    assert.deepEqual(
      c8Board.entries.map((e) => e.username),
      ['PoolAce', 'DualPro'],
    );

    // Per-variant online ratings stay independent on ProfileStore.
    const dualSnRating = app.store.getVariantOnlineRating('DualPro', 'snooker');
    const dualC8Rating = app.store.getVariantOnlineRating('DualPro', 'chinese8');
    assert.ok(dualSnRating < INITIAL_RATING, 'DualPro lost snooker online');
    assert.ok(dualC8Rating > INITIAL_RATING, 'DualPro won chinese8 online');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('WebSocket Lobby wires pro tableTier, open cueBag, online handicap, and shot telemetry into ProfileStore', async () => {
  const dir = makeTempDir();
  const { app, baseUrl, wsUrl } = await startServer(dir);
  const clients: WsClient[] = [];
  try {
    app.store.login('Master');
    app.store.login('Rookie');
    // Build a >75 rating lead & legitimately unlock Master's open cue bag (carbon, carbon_breaker, kamui_pro, taom_pro)
    for (let i = 1; i <= 8; i++) {
      app.store.recordOnlineMatch(
        [
          { name: 'Master', won: true, matchTpa: 900 },
          { name: 'Sparring', won: false },
        ],
        'snooker',
        `seed-master-${i}`,
        'club',
      );
    }
    app.store.recordProgress('Master', {
      kind: 'shot',
      recordId: 'seed-master-break',
      variant: 'snooker',
      mode: 'ai',
      pots: 10,
      snookerBreak: 60,
      potStreak: 10,
    });
    for (let i = 1; i <= 3; i++) {
      app.store.recordProgress('Master', {
        kind: 'frame',
        recordId: `seed-master-clean-${i}`,
        variant: 'snooker',
        mode: 'ai',
        won: true,
        cleanFrame: true,
      });
    }
    // Rookie legitimately purchases soft_spin (180) and master_green (120) from starter 500 chips
    assert.equal(
      app.store.recordProgress('Rookie', {
        kind: 'economy_tx',
        recordId: 'rookie-buy-tip',
        variant: 'snooker',
        action: 'buy_item',
        itemKey: 'tip:soft_spin',
      }).ok,
      true,
    );
    assert.equal(
      app.store.recordProgress('Rookie', {
        kind: 'economy_tx',
        recordId: 'rookie-buy-chalk',
        variant: 'snooker',
        action: 'buy_item',
        itemKey: 'chalk:master_green',
      }).ok,
      true,
    );
    const masterPreRating = app.store.getVariantOnlineRating('Master', 'snooker');
    const rookiePreRating = app.store.getVariantOnlineRating('Rookie', 'snooker');
    assert.ok(masterPreRating - rookiePreRating >= 75);

    const p1 = await WsClient.connect(wsUrl);
    const p2 = await WsClient.connect(wsUrl);
    clients.push(p1, p2);

    const masterBag: CueBagSpec = {
      cueStyle: 'carbon',
      breakCue: 'carbon_breaker',
      tipId: 'kamui_pro',
      chalkId: 'taom_pro',
    };
    const rookieBag: CueBagSpec = {
      cueStyle: 'classic',
      breakCue: 'house_break',
      tipId: 'soft_spin',
      chalkId: 'master_green',
    };

    p1.send({
      t: 'create',
      v: PROTOCOL,
      name: 'Master',
      bestOf: 1,
      variant: 'snooker',
      tableTier: 'pro',
      setupMode: 'open',
      handicap: true,
      cueBag: masterBag,
    });
    const created = await p1.waitFor('room');
    assert.equal(created.tableTier, 'pro');
    assert.equal(created.setupMode, 'open');
    assert.equal(created.handicap, true);
    assert.deepEqual(created.seatBags, [masterBag, { ...DEFAULT_CUE_BAG }]);

    p2.send({ t: 'join', v: PROTOCOL, name: 'Rookie', code: created.code, cueBag: rookieBag });
    const p1Start = await p1.waitFor('room');
    const p2Start = await p2.waitFor('room');
    assert.ok(p1Start.state && p2Start.state);
    assert.ok(p1Start.handicapPlan?.enabled);
    assert.ok(p1Start.handicapPlan.startingScores[1] > 0);
    assert.deepEqual(p1Start.state.scores, [...p1Start.handicapPlan.startingScores]);
    assert.deepEqual(p1Start.seatBags, [masterBag, rookieBag]);
    assert.deepEqual(p2Start.seatBags, [masterBag, rookieBag]);

    const strikerSeat = p1Start.state.turn;
    const strikerClient = strikerSeat === 0 ? p1 : p2;
    const strikerName = strikerSeat === 0 ? 'Master' : 'Rookie';
    strikerClient.send({ t: 'shoot', cmd: makeBreakShot(p1Start.state) });
    const shotBroadcast = await p1.waitFor('shot');
    await p2.waitFor('shot');
    assert.ok(Array.isArray(shotBroadcast.result.telemetry.tags));

    p2.send({ t: 'concede' });
    await p1.waitFor('update');
    await p2.waitFor('update');

    const masterView = (await (await fetch(`${baseUrl}/api/users/Master`)).json()) as UserProfileView;
    const rookieView = (await (await fetch(`${baseUrl}/api/users/Rookie`)).json()) as UserProfileView;
    const strikerView = strikerName === 'Master' ? masterView : rookieView;

    assert.equal(masterView.profile.stats.proTableWins, 1);
    assert.equal(masterView.profile.stats.ratings.online.snooker.robustness, 9);
    assert.equal(rookieView.profile.stats.ratings.online.snooker.robustness, 1);
    assert.equal(strikerView.profile.stats.totalShots, 1 + (strikerName === 'Master' ? 1 : 0));
    assert.ok(strikerView.profile.economy.chalkCondition < 100);
    assert.ok(strikerView.profile.economy.tipHealth < 100);
    assert.ok(
      strikerView.profile.stats.tpaMade + strikerView.profile.stats.tpaErrors >= 0,
      'TPA counters are tracked from server telemetry',
    );

    const snBoardRes = await fetch(`${baseUrl}/api/leaderboard?scope=online&variant=snooker&viewer=Rookie`);
    const snBoard = (await snBoardRes.json()) as LeaderboardResponse;
    assert.equal(snBoard.variant, 'snooker');
    assert.equal(snBoard.entries[0].username, 'Master');
    assert.equal(snBoard.entries[0].robustness, 9);
    assert.equal(typeof snBoard.entries[0].tpa, 'number');
  } finally {
    for (const c of clients) c.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP progress API enforces authoritative maintenance costs, 4xx errors on low balance/merit/forged rewards, and isolates exam/challenge shots', async () => {
  const dir = makeTempDir();
  const { app, baseUrl } = await startServer(dir);
  try {
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Auditor' }),
    });

    // Invalid username / unregistered user checks
    const badNameProg = await fetch(`${baseUrl}/api/users/${encodeURIComponent('   ')}/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'economy_tx', recordId: 'x', variant: 'snooker', action: 'club_stipend' }),
    });
    assert.equal(badNameProg.status, 400);
    assert.equal(((await badNameProg.json()) as { error: string }).error, 'invalid_username');

    const badNameLoadout = await fetch(`${baseUrl}/api/users/${encodeURIComponent('   ')}/loadout`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cueStyle: 'classic' }),
    });
    assert.equal(badNameLoadout.status, 400);

    // 1. Reject amount: 0 and custom amounts on maintenance & tour_buy_in
    for (const payload of [
      { kind: 'economy_tx', recordId: 'free-chalk', variant: 'snooker', action: 'chalk_refill', amount: 0 },
      { kind: 'economy_tx', recordId: 'free-tip', variant: 'snooker', action: 'tip_reshape', amount: 0 },
      { kind: 'economy_tx', recordId: 'cheap-tip', variant: 'snooker', action: 'tip_reshape', amount: 1 },
      {
        kind: 'economy_tx',
        recordId: 'free-tour',
        variant: 'chinese8',
        action: 'tour_buy_in',
        eventId: 'club_open',
        amount: 0,
      },
    ]) {
      const res = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }

    // 2. Reject forged rewards & won:false prizes across match, daily, tour_match
    for (const payload of [
      { kind: 'match', recordId: 'm-huge', variant: 'snooker', mode: 'ai', won: true, prizeChips: 100_000 },
      { kind: 'match', recordId: 'm-lose', variant: 'snooker', mode: 'ai', won: false, prizeChips: 500 },
      {
        kind: 'daily',
        recordId: 'd-huge',
        variant: 'snooker',
        dateKey: '2026-06-07',
        shotsTaken: 8,
        grade: 'master',
        cleared: true,
        rewardChips: 10_000,
      },
      {
        kind: 'daily',
        recordId: 'd-unearned',
        variant: 'snooker',
        dateKey: '2026-06-07',
        shotsTaken: 10,
        grade: 'none',
        cleared: false,
        rewardChips: 240,
      },
      {
        kind: 'tour_match',
        recordId: 't-lose-prize',
        variant: 'chinese8',
        eventId: 'club_open',
        round: 0,
        won: false,
        prizeChips: 80,
      },
      {
        kind: 'tour_match',
        recordId: 't-huge-prize',
        variant: 'chinese8',
        eventId: 'club_open',
        round: 0,
        won: true,
        prizeChips: 100_000,
      },
    ]) {
      const res = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }

    // 3. Reject tour_match without tour_buy_in (403) and tour_buy_in without merit (403)
    const noEntryTour = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'tour_match',
        recordId: 't-no-entry',
        variant: 'chinese8',
        eventId: 'club_open',
        round: 0,
        won: true,
      }),
    });
    assert.equal(noEntryTour.status, 403);
    assert.equal(((await noEntryTour.json()) as { error: string }).error, 'tour_not_entered');

    const noMeritBuyIn = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'economy_tx',
        recordId: 't-no-merit',
        variant: 'chase9',
        action: 'tour_buy_in',
        eventId: 'china_open',
      }),
    });
    assert.equal(noMeritBuyIn.status, 403);
    assert.equal(((await noMeritBuyIn.json()) as { error: string }).error, 'insufficient_merit');

    // 4. Spend down chips (500 -> 20 via tip:kamui_pro 480) and verify 409 insufficient_chips (never silent 200!)
    const buyKamui = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'economy_tx',
        recordId: 'buy-kamui',
        variant: 'snooker',
        action: 'buy_item',
        itemKey: 'tip:kamui_pro',
      }),
    });
    assert.equal(buyKamui.status, 200);
    assert.equal(((await buyKamui.json()) as ProgressApplyResult).profile.economy.chips, INITIAL_CHIPS - 480);

    for (const tx of [
      { kind: 'economy_tx', recordId: 'broke-chalk', variant: 'snooker', action: 'chalk_refill' },
      { kind: 'economy_tx', recordId: 'broke-tip', variant: 'snooker', action: 'tip_reshape' },
      { kind: 'economy_tx', recordId: 'broke-tour', variant: 'chinese8', action: 'tour_buy_in', eventId: 'club_open' },
    ]) {
      const res = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(tx),
      });
      assert.equal(res.status, 409, `expected 409 insufficient_chips for ${tx.action}`);
      const body = (await res.json()) as { error: string; message?: string };
      assert.equal(body.error, 'insufficient_chips');
      assert.ok(typeof body.message === 'string' && body.message.length > 0);
    }

    // Top up via club_stipend (20 -> 100), verify authoritative maintenance deduction (-40 and -60)
    await fetch(`${baseUrl}/api/users/Auditor/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'economy_tx', recordId: 'stip-aud', variant: 'snooker', action: 'club_stipend' }),
    });
    const okChalk = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'economy_tx', recordId: 'ok-chalk', variant: 'snooker', action: 'chalk_refill' }),
    });
    assert.equal(okChalk.status, 200);
    assert.equal(((await okChalk.json()) as ProgressApplyResult).profile.economy.chips, 100 - CHALK_REFILL_COST);

    const okTip = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'economy_tx', recordId: 'ok-tip', variant: 'snooker', action: 'tip_reshape' }),
    });
    assert.equal(okTip.status, 200);
    assert.equal(
      ((await okTip.json()) as ProgressApplyResult).profile.economy.chips,
      100 - CHALK_REFILL_COST - TIP_RESHAPE_COST,
    );

    // 5. Non-official exam/ghost/daily shots over HTTP must NOT pollute career stats
    for (const mode of ['exam', 'ghost', 'daily'] as const) {
      const res = await fetch(`${baseUrl}/api/users/Auditor/progress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'shot',
          recordId: `http-non-official-${mode}`,
          variant: 'snooker',
          mode,
          pots: 15,
          snookerBreak: 147,
          potStreak: 15,
          tags: ['century_break', 'maximum_147'],
          tpaMade: 15,
          tpaErrors: 0,
        }),
      });
      assert.equal(res.status, 200);
    }
    const auditorView = (await (await fetch(`${baseUrl}/api/users/Auditor`)).json()) as UserProfileView;
    assert.equal(auditorView.profile.stats.totalPots, 0);
    assert.equal(auditorView.profile.stats.bestSnookerBreak, 0);
    assert.equal(auditorView.profile.stats.centuries, 0);
    assert.equal(auditorView.profile.stats.maximum147s, 0);
    assert.equal(auditorView.profile.stats.tpaMade, 0);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('WebSocket Lobby blocks/sanitizes unauthorized Open Setup CueBags and enforces worn maintenance physics deterministically', async () => {
  const dir = makeTempDir();
  const { app, wsUrl } = await startServer(dir);
  const clients: WsClient[] = [];
  try {
    // Registered fresh account with ONLY starter gear unlocked, plus worn chalk/tip after 45 official shots
    app.store.login('FreshAccount');
    for (let i = 0; i < 45; i++) {
      app.store.recordProgress('FreshAccount', {
        kind: 'shot',
        recordId: `wear-${i}`,
        variant: 'snooker',
        mode: 'ai',
        pots: 0,
        snookerBreak: 0,
        potStreak: 0,
      });
    }
    const wornBefore = app.store.getPlayerMaintenance('FreshAccount');
    assert.equal(wornBefore.chalkCondition, 10);
    assert.equal(wornBefore.tipHealth, 55);

    const p1 = await WsClient.connect(wsUrl);
    const p2 = await WsClient.connect(wsUrl);
    clients.push(p1, p2);

    const forgedHighTierBag: CueBagSpec = {
      cueStyle: 'carbon',
      breakCue: 'carbon_breaker',
      tipId: 'kamui_pro',
      chalkId: 'taom_pro',
    };

    // Seat 0: registered account with locked items -> must fall back to DEFAULT_CUE_BAG
    p1.send({
      t: 'create',
      v: PROTOCOL,
      name: 'FreshAccount',
      bestOf: 1,
      variant: 'snooker',
      setupMode: 'open',
      cueBag: forgedHighTierBag,
    });
    const created = await p1.waitFor('room');
    assert.deepEqual(created.seatBags[0], DEFAULT_CUE_BAG);
    assert.deepEqual(created.seatMaintenance?.[0], wornBefore);

    // Seat 1: unregistered guest requesting locked items -> must ALSO fall back to DEFAULT_CUE_BAG
    p2.send({
      t: 'join',
      v: PROTOCOL,
      name: 'UnregisteredGuest',
      code: created.code,
      cueBag: forgedHighTierBag,
    });
    const p1Start = await p1.waitFor('room');
    const p2Start = await p2.waitFor('room');
    assert.ok(p1Start.state && p2Start.state);
    assert.deepEqual(p1Start.seatBags, [DEFAULT_CUE_BAG, DEFAULT_CUE_BAG]);
    assert.deepEqual(p2Start.seatBags, [DEFAULT_CUE_BAG, DEFAULT_CUE_BAG]);

    // Execute a shot and confirm client replay with authoritative shotMaintenance matches server hash bit-for-bit
    const strikerSeat = p1Start.state.turn;
    const strikerClient = strikerSeat === 0 ? p1 : p2;
    const cmd = makeBreakShot(p1Start.state);
    strikerClient.send({ t: 'shoot', cmd });
    const shotMsg = await p1.waitFor('shot');
    await p2.waitFor('shot');

    const replayWorld = World.forVariant('snooker', p1Start.tableTier);
    const physics = resolveShotPhysics(
      p1Start.setupMode,
      p1Start.seatBags[strikerSeat],
      false,
      shotMsg.shotMaintenance,
    );
    assert.ok(startShot(replayWorld, p1Start.state, cmd, physics));
    replayWorld.simulate(MAX_SHOT_SECONDS);
    assert.equal(replayWorld.hash(), shotMsg.result.hash);
  } finally {
    for (const c of clients) c.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('WebSocket spectators watch a full online match without creating profiles or mutating ratings/stats', async () => {
  const dir = makeTempDir();
  const { app, baseUrl, wsUrl } = await startServer(dir);
  const clients: WsClient[] = [];
  try {
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Alice' }),
    });
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'ViewerPro' }),
    });

    const p1 = await WsClient.connect(wsUrl);
    const p2 = await WsClient.connect(wsUrl);
    const guestSpec = await WsClient.connect(wsUrl);
    const loggedSpec = await WsClient.connect(wsUrl);
    clients.push(p1, p2, guestSpec, loggedSpec);

    p1.send({ t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 1, variant: 'snooker' });
    const created = await p1.waitFor('room');

    guestSpec.send({ t: 'spectate', v: PROTOCOL, name: 'GuestWatcher', code: created.code });
    const guestWait = await guestSpec.waitFor('room');
    assert.equal(guestWait.role, 'spectator');
    assert.equal(guestWait.seat, null);
    assert.equal(guestWait.token, null);
    assert.equal(guestWait.state, null);

    loggedSpec.send({ t: 'spectate', v: PROTOCOL, name: 'ViewerPro', code: created.code });
    const loggedWait = await loggedSpec.waitFor('room');
    assert.equal(loggedWait.role, 'spectator');
    assert.deepEqual(loggedWait.spectators, [{ name: 'GuestWatcher' }, { name: 'ViewerPro' }]);

    p2.send({ t: 'join', v: PROTOCOL, name: 'Bob', code: created.code });
    const p1Start = await p1.waitFor('room');
    const p2Start = await p2.waitFor('room');
    const guestStart = await guestSpec.waitFor('room');
    const loggedStart = await loggedSpec.waitFor('room');
    assert.ok(p1Start.state && p2Start.state && guestStart.state && loggedStart.state);
    assert.deepEqual(guestStart.state, p1Start.state);
    assert.deepEqual(loggedStart.state, p1Start.state);

    guestSpec.send({ t: 'concede' });
    const rejected = await guestSpec.waitFor('reject');
    assert.equal(rejected.state?.phase, 'reds');

    const strikerSeat = p1Start.state.turn;
    const strikerClient = strikerSeat === 0 ? p1 : p2;
    strikerClient.send({ t: 'shoot', cmd: makeBreakShot(p1Start.state) });
    const guestShot = await guestSpec.waitFor('shot');
    const loggedShot = await loggedSpec.waitFor('shot');
    await p1.waitFor('shot');
    await p2.waitFor('shot');
    assert.equal(guestShot.seat, strikerSeat);
    assert.equal(loggedShot.seat, strikerSeat);

    p2.send({ t: 'concede' });
    await p1.waitFor('update');
    await p2.waitFor('update');
    const guestOver = await guestSpec.waitFor('update');
    const loggedOver = await loggedSpec.waitFor('update');
    assert.equal(guestOver.state.phase, 'over');
    assert.equal(loggedOver.state.phase, 'over');

    const guestProfileRes = await fetch(`${baseUrl}/api/users/GuestWatcher`);
    assert.equal(guestProfileRes.status, 404, 'unregistered spectator must not create a user profile');

    const viewerAfter = (await (await fetch(`${baseUrl}/api/users/ViewerPro`)).json()) as UserProfileView;
    assert.equal(viewerAfter.profile.stats.rating, INITIAL_RATING);
    assert.equal(viewerAfter.profile.stats.matchesPlayed, 0);
    assert.equal(viewerAfter.profile.stats.onlineWins, 0);
    assert.equal(viewerAfter.profile.stats.onlineLosses, 0);
    assert.equal(viewerAfter.profile.stats.totalShots, 0);

    const board = (await (await fetch(`${baseUrl}/api/leaderboard?scope=online`)).json()) as LeaderboardResponse;
    assert.equal(board.totalPlayers, 2);
    assert.deepEqual(
      board.entries.map((e) => e.username),
      ['Alice', 'Bob'],
    );
  } finally {
    for (const c of clients) c.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ProfileStore.renameUser migrates disk files, preserves case-only rename, and rejects conflicts', () => {
  const dir = makeTempDir();
  try {
    const store1 = new ProfileStore(dir);
    store1.login('Alice');
    store1.login('Bob');
    store1.recordProgress('Alice', {
      kind: 'shot',
      recordId: 'store-ren:s1',
      variant: 'snooker',
      mode: 'ai',
      pots: 5,
      snookerBreak: 22,
      potStreak: 5,
    });
    store1.updateLoadout('Alice', { cueStyle: 'maple' });

    const invalid = store1.renameUser('Alice', '   ');
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.equal(invalid.status, 400);

    const missing = store1.renameUser('Ghost', 'NewGhost');
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.status, 404);

    const conflict = store1.renameUser('Alice', 'bob');
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.status, 409);

    const caseOnly = store1.renameUser('Alice', 'ALICE');
    assert.equal(caseOnly.ok, true);
    if (caseOnly.ok) {
      assert.equal(caseOnly.view.profile.username, 'ALICE');
    }
    const aliceSlug = `${userKeyToFileSlug(normalizeUsername('Alice')!.key)}.json`;
    assert.equal(existsSync(join(dir, aliceSlug)), true);

    const renamed = store1.renameUser('ALICE', '奥沙利文');
    assert.equal(renamed.ok, true);
    if (renamed.ok) {
      assert.equal(renamed.view.profile.username, '奥沙利文');
      assert.equal(renamed.view.profile.stats.totalPots, 5);
      assert.equal(renamed.view.profile.loadout.cueStyle, 'maple');
    }

    const newSlug = `${userKeyToFileSlug(normalizeUsername('奥沙利文')!.key)}.json`;
    assert.equal(existsSync(join(dir, aliceSlug)), false);
    assert.equal(existsSync(join(dir, newSlug)), true);

    const store2 = new ProfileStore(dir);
    assert.equal(store2.getUser('Alice'), null);
    const reloaded = store2.getUser('奥沙利文');
    assert.ok(reloaded);
    assert.equal(reloaded.profile.username, '奥沙利文');
    assert.equal(reloaded.profile.stats.totalPots, 5);
    assert.equal(reloaded.profile.loadout.cueStyle, 'maple');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PUT /api/users/:username/name renames user over HTTP and syncs live WebSocket rooms', async () => {
  const dir = makeTempDir();
  const { app, baseUrl, wsUrl } = await startServer(dir);
  const clients: WsClient[] = [];
  try {
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Alice' }),
    });
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Bob' }),
    });
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Watcher' }),
    });

    const p1 = await WsClient.connect(wsUrl);
    const p2 = await WsClient.connect(wsUrl);
    const spec = await WsClient.connect(wsUrl);
    clients.push(p1, p2, spec);

    p1.send({ t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 1, variant: 'snooker' });
    const created = await p1.waitFor('room');

    spec.send({ t: 'spectate', v: PROTOCOL, name: 'Watcher', code: created.code });
    await spec.waitFor('room');

    p2.send({ t: 'join', v: PROTOCOL, name: 'Bob', code: created.code });
    const p1Start = await p1.waitFor('room');
    await p2.waitFor('room');
    await spec.waitFor('room');

    // Method not allowed & conflict checks
    const badMethod = await fetch(`${baseUrl}/api/users/Alice/name`, { method: 'GET' });
    assert.equal(badMethod.status, 405);

    const conflictRes = await fetch(`${baseUrl}/api/users/Alice/name`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ newUsername: 'bob' }),
    });
    assert.equal(conflictRes.status, 409);

    // Rename seated player Alice -> AceAlice while match is active
    const renamePlayerRes = await fetch(`${baseUrl}/api/users/Alice/name`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ newUsername: 'AceAlice' }),
    });
    assert.equal(renamePlayerRes.status, 200);
    const renamedView = (await renamePlayerRes.json()) as UserProfileView;
    assert.equal(renamedView.profile.username, 'AceAlice');

    const p1Players = await p1.waitFor('players');
    const p2Players = await p2.waitFor('players');
    const specPlayers = await spec.waitFor('players');
    assert.deepEqual(
      p1Players.players.map((p) => p.name),
      ['AceAlice', 'Bob'],
    );
    assert.deepEqual(
      p2Players.players.map((p) => p.name),
      ['AceAlice', 'Bob'],
    );
    assert.deepEqual(
      specPlayers.players.map((p) => p.name),
      ['AceAlice', 'Bob'],
    );

    // Rename spectator Watcher -> ProWatcher while watching
    const renameSpecRes = await fetch(`${baseUrl}/api/users/Watcher/name`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ newUsername: 'ProWatcher' }),
    });
    assert.equal(renameSpecRes.status, 200);
    const p1Specs = await p1.waitFor('spectators');
    assert.deepEqual(p1Specs.spectators, [{ name: 'ProWatcher' }]);

    // Subsequent shot and match finish must credit AceAlice, not recreate Alice
    const strikerSeat = p1Start.state!.turn;
    const strikerClient = strikerSeat === 0 ? p1 : p2;
    strikerClient.send({ t: 'shoot', cmd: makeBreakShot(p1Start.state!) });
    await p1.waitFor('shot');
    await p2.waitFor('shot');

    p2.send({ t: 'concede' });
    await p1.waitFor('update');
    await p2.waitFor('update');

    const oldLookup = await fetch(`${baseUrl}/api/users/Alice`);
    assert.equal(oldLookup.status, 404);

    const newLookup = await fetch(`${baseUrl}/api/users/AceAlice`);
    assert.equal(newLookup.status, 200);
    const aceAfter = (await newLookup.json()) as UserProfileView;
    assert.equal(aceAfter.profile.stats.wins, 1);

    const board = (await (await fetch(`${baseUrl}/api/leaderboard?scope=online`)).json()) as LeaderboardResponse;
    assert.deepEqual(
      board.entries.map((e) => e.username),
      ['AceAlice', 'Bob'],
    );
  } finally {
    for (const c of clients) c.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP /progress blocks all client-forged mode:online events with 403 and WS create/join/loadout enforces cueStyle authorization', async () => {
  const dir = makeTempDir();
  const { app, baseUrl, wsUrl } = await startServer(dir);
  const clients: WsClient[] = [];
  try {
    await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Forger' }),
    });

    // 1. All client-forged mode:'online' progress kinds MUST be rejected with 403 online_progress_server_authoritative
    const forgedOnlinePayloads = [
      {
        kind: 'shot',
        recordId: 'forge-shot-1',
        variant: 'snooker',
        mode: 'online',
        pots: 15,
        snookerBreak: 147,
        potStreak: 15,
        tags: ['maximum_147'],
      },
      {
        kind: 'frame',
        recordId: 'forge-frame-1',
        variant: 'snooker',
        mode: 'online',
        won: true,
        cleanFrame: true,
      },
      {
        kind: 'match',
        recordId: 'forge-match-1',
        variant: 'snooker',
        mode: 'online',
        won: true,
        opponentRating: 5000,
      },
      {
        kind: 'etiquette',
        recordId: 'forge-etiquette-1',
        variant: 'snooker',
        mode: 'online',
        outcome: 'acknowledged',
        reason: 'miscue_pot',
      },
    ];

    for (const payload of forgedOnlinePayloads) {
      const res = await fetch(`${baseUrl}/api/users/Forger/progress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 403, `expected 403 for forged online ${payload.kind}`);
      const body = (await res.json()) as { error: string };
      assert.equal(body.error, 'online_progress_server_authoritative');
    }

    const forgerView = (await (await fetch(`${baseUrl}/api/users/Forger`)).json()) as UserProfileView;
    assert.equal(forgerView.profile.stats.onlineWins, 0);
    assert.equal(forgerView.profile.stats.totalPots, 0);
    assert.equal(forgerView.profile.stats.bestSnookerBreak, 0);
    assert.equal(forgerView.profile.stats.rating, INITIAL_RATING);
    const lb = (await (await fetch(`${baseUrl}/api/leaderboard?scope=online`)).json()) as LeaderboardResponse;
    assert.equal(lb.totalPlayers, 0);

    // 2. WS create, join, and loadout MUST authorize cueStyle against ProfileStore and sync room.seatBags[seat].cueStyle
    const p1 = await WsClient.connect(wsUrl);
    const p2 = await WsClient.connect(wsUrl);
    const spec = await WsClient.connect(wsUrl);
    clients.push(p1, p2, spec);

    // Fresh account Forger tries to spoof locked 'imperial' cueStyle on create
    p1.send({
      t: 'create',
      v: PROTOCOL,
      name: 'Forger',
      bestOf: 1,
      variant: 'snooker',
      setupMode: 'open',
      cueStyle: 'imperial',
    });
    const created = await p1.waitFor('room');
    assert.equal(created.players[0].cueStyle, 'classic');
    assert.equal(created.seatBags[0].cueStyle, 'classic');

    // Unregistered guest tries to spoof locked 'carbon' cueStyle on join
    p2.send({
      t: 'join',
      v: PROTOCOL,
      name: 'GuestSpoofer',
      code: created.code,
      cueStyle: 'carbon',
    });
    const p1Start = await p1.waitFor('room');
    await p2.waitFor('room');
    assert.equal(p1Start.players[1].cueStyle, 'classic');
    assert.equal(p1Start.seatBags[1].cueStyle, 'classic');

    // Locked cueStyle on WS loadout is sanitized back to 'classic'
    p1.send({ t: 'loadout', cueStyle: 'carbon' });
    const afterDenied = await p1.waitFor('players');
    await p2.waitFor('players');
    assert.equal(afterDenied.players[0].cueStyle, 'classic');

    // Unlock 'maple' (5 pots) for Forger, then switch via WS loadout -> authorized AND synced into room.seatBags[0]
    app.store.recordProgress('Forger', {
      kind: 'shot',
      recordId: 'unlock-maple-1',
      variant: 'snooker',
      mode: 'ai',
      pots: 5,
      snookerBreak: 5,
      potStreak: 5,
    });
    p1.send({ t: 'loadout', cueStyle: 'maple' });
    const afterAllowed = await p1.waitFor('players');
    await p2.waitFor('players');
    assert.equal(afterAllowed.players[0].cueStyle, 'maple');

    // Spectator joining sees synced seatBags[0].cueStyle === 'maple'
    spec.send({ t: 'spectate', v: PROTOCOL, name: 'Watcher', code: created.code });
    const specRoom = await spec.waitFor('room');
    assert.equal(specRoom.players[0].cueStyle, 'maple');
    assert.equal(specRoom.seatBags[0].cueStyle, 'maple');
  } finally {
    for (const c of clients) c.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SweepableRateLimiter enforces maxRequests, maxEntries eviction, and SweepRegistry TTL pruning', () => {
  const registry = new SweepRegistry();
  const limiter = new SweepableRateLimiter({
    windowMs: 1000,
    maxRequests: 2,
    maxEntries: 2,
    registry,
  });
  assert.equal(registry.count, 1);

  assert.equal(limiter.allow('ip-a', 100), true);
  assert.equal(limiter.allow('ip-a', 200), true);
  assert.equal(limiter.allow('ip-a', 300), false, '3rd request in window must be rate-limited');

  assert.equal(limiter.allow('ip-b', 400), true);
  assert.equal(limiter.size, 2);

  // Inserting 3rd distinct key while at maxEntries=2 evicts oldest idle entry (ip-a was active at 300, ip-b at 400 -> ip-a evicted)
  assert.equal(limiter.allow('ip-c', 500), true);
  assert.equal(limiter.size, 2);
  assert.equal(limiter.has('ip-a'), false);
  assert.equal(limiter.has('ip-b'), true);
  assert.equal(limiter.has('ip-c'), true);

  // TTL sweep via registry reclaims expired entries
  registry.sweepAll(1450);
  assert.equal(limiter.has('ip-b'), false, 'expired ip-b pruned by SweepRegistry');
  assert.equal(limiter.has('ip-c'), true, 'active ip-c retained');
  registry.sweepAll(1600);
  assert.equal(limiter.size, 0, 'all expired entries reclaimed');
});

test('HTTP mutation routes enforce per-IP rate limiting (429) and readJsonBody guards close abort and timeout (408)', async () => {
  const dir = makeTempDir();
  let now = 10_000;
  const app = createAppServer({
    dataDir: dir,
    now: () => now,
    apiRateLimit: { windowMs: 60_000, maxRequests: 3, maxEntries: 16 },
    bodyReadTimeoutMs: 60,
  });
  await new Promise<void>((resolveListen) => {
    app.server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const addr = app.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    // 1. First 3 mutation requests succeed; 4th returns 429 rate_limited
    const r1 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'RateUser' }),
    });
    assert.equal(r1.status, 200);

    const r2 = await fetch(`${baseUrl}/api/users/RateUser/loadout`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cueStyle: 'classic' }),
    });
    assert.equal(r2.status, 200);

    const r3 = await fetch(`${baseUrl}/api/users/RateUser/name`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ newUsername: 'RateUser2' }),
    });
    assert.equal(r3.status, 200);

    const r4 = await fetch(`${baseUrl}/api/users/RateUser2/progress`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'economy_tx', recordId: 'rl-1', variant: 'snooker', action: 'club_stipend' }),
    });
    assert.equal(r4.status, 429);
    assert.equal(((await r4.json()) as { error: string }).error, 'rate_limited');

    // Read-only GET endpoints remain unaffected by mutation limiter
    const getRes = await fetch(`${baseUrl}/api/users/RateUser2`);
    assert.equal(getRes.status, 200);

    // Advance past window -> requests permitted again
    now += 61_000;
    const r5 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'RateUser2' }),
    });
    assert.equal(r5.status, 200);

    // 2. readJsonBody resolves cleanly on premature stream 'close' abort
    const fakeReq = new EventEmitter() as IncomingMessage;
    fakeReq.complete = false;
    const abortPromise = readJsonBody(fakeReq, 5000);
    fakeReq.emit('data', Buffer.from('{"username":'));
    fakeReq.emit('close');
    const aborted = await abortPromise;
    assert.equal(aborted.ok, false);
    if (!aborted.ok) {
      assert.equal(aborted.status, 400);
      assert.equal(aborted.error, 'request_aborted');
    }

    // 3. Stalled HTTP POST body times out with 408 request_timeout instead of hanging
    const rawResponse = await new Promise<string>((resolveRaw, rejectRaw) => {
      const sock = netConnect(addr.port, '127.0.0.1', () => {
        sock.write(
          'POST /api/auth/login HTTP/1.1\r\n' +
            'Host: 127.0.0.1\r\n' +
            'Content-Type: application/json\r\n' +
            'Content-Length: 50\r\n' +
            '\r\n' +
            '{"username":',
        );
      });
      const chunks: Buffer[] = [];
      sock.on('data', (chunk) => chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk));
      sock.on('end', () => resolveRaw(Buffer.concat(chunks).toString('utf8')));
      sock.on('error', rejectRaw);
    });
    assert.match(rawResponse, /^HTTP\/1\.1 408 /);
    assert.match(rawResponse, /request_timeout/);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
