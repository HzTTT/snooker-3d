import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  INITIAL_RATING,
  applyLoadoutPatch,
  applyProgressEvent,
  buildLeaderboard,
  computeUnlockSnapshot,
  createDefaultProfile,
  isAccessoryUnlocked,
  isCueUnlocked,
  isGestureUnlocked,
  normalizeUsername,
  parseLeaderboardScope,
  parseLoadoutPatch,
  parseLoginPayload,
  parseProgressEvent,
} from '../shared/progression.ts';
import type { NewlyUnlocked, UserKey, UserProfile } from '../shared/progression.ts';
import {
  ACTIVE_USER_STORAGE_KEY,
  AccountManager,
  RECENT_USERS_STORAGE_KEY,
  formatUnlockNotices,
} from '../src/game/account.ts';
import type { FetchLike, StorageLike } from '../src/game/account.ts';

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createMockApiBackend(now: () => number = () => 1_700_000_000_000): {
  profiles: Map<UserKey, UserProfile>;
  requests: Array<{ method: string; url: string }>;
  fetchImpl: FetchLike;
} {
  const profiles = new Map<UserKey, UserProfile>();
  const requests: Array<{ method: string; url: string }> = [];

  const fetchImpl: FetchLike = async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    requests.push({ method, url: input });
    const url = new URL(input, 'http://localhost');
    const parts = url.pathname.slice(1).split('/');
    const parsedBody: unknown =
      typeof init?.body === 'string' && init.body.length > 0 ? JSON.parse(init.body) : undefined;

    if (method === 'POST' && parts.length === 3 && parts[1] === 'auth' && parts[2] === 'login') {
      const normalized = parseLoginPayload(parsedBody);
      if (!normalized) return jsonResponse(400, { error: 'invalid_username' });
      const existing = profiles.get(normalized.key);
      const profile: UserProfile = existing
        ? { ...existing, username: normalized.username, updatedAt: now() }
        : createDefaultProfile(normalized, now());
      profiles.set(profile.key, profile);
      return jsonResponse(200, { profile, unlocks: computeUnlockSnapshot(profile) });
    }

    if (method === 'GET' && parts.length === 2 && parts[1] === 'leaderboard') {
      const scope = parseLeaderboardScope(url.searchParams.get('scope'));
      const rawViewer = url.searchParams.get('viewer');
      const viewer = rawViewer ? normalizeUsername(rawViewer) : null;
      return jsonResponse(200, buildLeaderboard(profiles.values(), scope, viewer?.key ?? null, 50));
    }

    if (method === 'GET' && parts.length === 3 && parts[1] === 'users') {
      const normalized = normalizeUsername(decodeURIComponent(parts[2]));
      const profile = normalized ? profiles.get(normalized.key) : undefined;
      if (!profile) return jsonResponse(404, { error: 'not_found' });
      return jsonResponse(200, { profile, unlocks: computeUnlockSnapshot(profile) });
    }

    if (method === 'PUT' && parts.length === 4 && parts[1] === 'users' && parts[3] === 'loadout') {
      const normalized = normalizeUsername(decodeURIComponent(parts[2]));
      const profile = normalized ? profiles.get(normalized.key) : undefined;
      if (!profile) return jsonResponse(404, { error: 'not_found' });
      const patch = parseLoadoutPatch(parsedBody);
      if (!patch) return jsonResponse(400, { error: 'invalid_loadout' });
      const applied = applyLoadoutPatch(profile, patch, now());
      if (!applied.ok) {
        return jsonResponse(applied.error === 'locked' ? 403 : 400, { error: applied.error, item: applied.item });
      }
      profiles.set(applied.profile.key, applied.profile);
      return jsonResponse(200, { profile: applied.profile, unlocks: applied.unlocks });
    }

    if (method === 'POST' && parts.length === 4 && parts[1] === 'users' && parts[3] === 'progress') {
      const normalized = normalizeUsername(decodeURIComponent(parts[2]));
      const profile = normalized ? profiles.get(normalized.key) : undefined;
      if (!profile) return jsonResponse(404, { error: 'not_found' });
      const event = parseProgressEvent(parsedBody);
      if (!event) return jsonResponse(400, { error: 'invalid_progress_event' });
      const res = applyProgressEvent(profile, event, now());
      profiles.set(res.profile.key, res.profile);
      return jsonResponse(200, res);
    }

    return jsonResponse(404, { error: 'not_found' });
  };

  return { profiles, requests, fetchImpl };
}

test('login normalizes usernames, rejects invalid names, tracks recent users, and restores sessions', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  let changes = 0;

  const manager = new AccountManager({
    fetchImpl: api.fetchImpl,
    storage,
    onChange: () => {
      changes += 1;
    },
  });

  const emptyRes = await manager.login('   ');
  assert.equal(emptyRes.ok, false);
  assert.equal(manager.isLoggedIn(), false);

  const longRes = await manager.login('12345678901234567');
  assert.equal(longRes.ok, false);
  assert.equal(manager.isLoggedIn(), false);

  const loginRes = await manager.login('  Ronnie   O  ');
  assert.equal(loginRes.ok, true);
  if (loginRes.ok) {
    assert.equal(loginRes.view.profile.username, 'Ronnie O');
  }
  assert.equal(manager.isLoggedIn(), true);
  assert.equal(manager.isOnlineMode(), true);
  assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), 'Ronnie O');
  assert.deepEqual(manager.getRecentUsers(), ['Ronnie O']);
  assert.ok(changes >= 1);

  for (let i = 1; i <= 9; i++) {
    const r = await manager.login(`PlayerA${i}`);
    assert.equal(r.ok, true);
  }
  assert.equal(manager.getRecentUsers().length, 8);
  assert.equal(manager.getRecentUsers()[0], 'PlayerA9');

  await manager.login('ronnie o');
  assert.equal(manager.getRecentUsers()[0], 'ronnie o');
  assert.equal(
    manager.getRecentUsers().filter((u) => u.toLowerCase() === 'ronnie o').length,
    1,
  );

  const restoredManager = new AccountManager({ fetchImpl: api.fetchImpl, storage });
  const restored = await restoredManager.restoreSession();
  assert.ok(restored);
  assert.equal(restored.profile.username, 'ronnie o');
  assert.equal(restoredManager.isLoggedIn(), true);
});

test('offline fallback supports login, progress recording, loadout updates, and local leaderboard', async () => {
  const storage = new MemoryStorage();
  const failingFetch: FetchLike = async () => {
    throw new Error('network unreachable');
  };
  const unlockEvents: NewlyUnlocked[] = [];

  const manager = new AccountManager({
    fetchImpl: failingFetch,
    storage,
    onUnlocks: (newly) => unlockEvents.push(newly),
  });

  const loginRes = await manager.login('OfflineCue');
  assert.equal(loginRes.ok, true);
  assert.equal(manager.isLoggedIn(), true);
  assert.equal(manager.isOnlineMode(), false);

  const shotRes = await manager.recordLocalProgress({
    kind: 'shot',
    recordId: 'off:s1',
    variant: 'snooker',
    mode: 'ai',
    pots: 3,
    snookerBreak: 12,
    potStreak: 3,
  });
  assert.ok(shotRes);
  assert.equal(shotRes.profile.stats.totalPots, 3);
  assert.equal(manager.isOnlineMode(), false);
  assert.equal(unlockEvents.length, 1);
  assert.ok(unlockEvents[0].achievements.includes('first_pot'));
  assert.ok(unlockEvents[0].cues.includes('maple'));

  const equipMaple = await manager.updateLoadout({ cueStyle: 'maple' });
  assert.equal(equipMaple.ok, true);
  assert.equal(manager.getUser()?.loadout.cueStyle, 'maple');

  const matchRes = await manager.recordLocalProgress({
    kind: 'match',
    recordId: 'off:m1',
    variant: 'snooker',
    mode: 'ai',
    won: true,
    aiDifficulty: 'club',
  });
  assert.ok(matchRes);
  assert.ok(matchRes.ratingDelta > 0);

  const lb = await manager.fetchLeaderboard('all');
  assert.equal(lb.totalPlayers, 1);
  assert.equal(lb.entries[0]?.username, 'OfflineCue');
  assert.equal(lb.viewer?.rank, 1);
  assert.equal(lb.viewer?.wins, 1);
});

test('progressive unlock flow gates locked loadouts and triggers unlock notices', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  const unlockEvents: NewlyUnlocked[] = [];

  const manager = new AccountManager({
    fetchImpl: api.fetchImpl,
    storage,
    onUnlocks: (newly) => unlockEvents.push(newly),
  });

  const unauthStarter = await manager.updateLoadout({
    cueStyle: 'classic',
    handGesture: 'classic-open',
    bridgeAccessory: 'none',
  });
  assert.equal(unauthStarter.ok, false);
  if (!unauthStarter.ok) {
    assert.equal(unauthStarter.error, 'unauthenticated');
  }
  const unauthLocked = await manager.updateLoadout({ cueStyle: 'maple' });
  assert.equal(unauthLocked.ok, false);
  if (!unauthLocked.ok) {
    assert.equal(unauthLocked.error, 'unauthenticated');
  }

  await manager.login('Judd');
  const lockedBefore = await manager.updateLoadout({ cueStyle: 'maple' });
  assert.equal(lockedBefore.ok, false);
  if (!lockedBefore.ok) {
    assert.equal(lockedBefore.error, 'locked');
  }

  const prog = await manager.recordLocalProgress({
    kind: 'shot',
    recordId: 'judd:s1',
    variant: 'snooker',
    mode: 'practice',
    pots: 3,
    snookerBreak: 10,
    potStreak: 3,
  });
  assert.ok(prog);
  assert.equal(unlockEvents.length, 1);
  assert.ok(unlockEvents[0].achievements.includes('first_pot'));
  assert.ok(unlockEvents[0].cues.includes('maple'));

  const notices = formatUnlockNotices(unlockEvents[0]);
  assert.ok(notices.some((n) => n.kind === 'achievement' && n.title === '首开记录'));
  assert.ok(notices.some((n) => n.kind === 'cue' && n.title === '北美枫木杆'));

  const equipMaple = await manager.updateLoadout({ cueStyle: 'maple' });
  assert.equal(equipMaple.ok, true);
  assert.equal(manager.getUser()?.loadout.cueStyle, 'maple');

  const equipImperial = await manager.updateLoadout({ cueStyle: 'imperial' });
  assert.equal(equipImperial.ok, false);
  if (!equipImperial.ok) {
    assert.equal(equipImperial.error, 'locked');
  }
  assert.equal(manager.getUser()?.loadout.cueStyle, 'maple');
});

test('recordLocalProgress recovers from server 404 by re-logging in once and retrying', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  const manager = new AccountManager({ fetchImpl: api.fetchImpl, storage });

  await manager.login('Ding');
  api.profiles.clear();

  const res = await manager.recordLocalProgress({
    kind: 'shot',
    recordId: 'ding:s1',
    variant: 'snooker',
    mode: 'practice',
    pots: 2,
    snookerBreak: 8,
    potStreak: 2,
  });
  assert.ok(res);
  assert.equal(res.profile.stats.totalPots, 2);
  assert.equal(manager.isOnlineMode(), true);
  assert.equal(api.profiles.size, 1);
});

test('refreshProfile diffs server unlocks and ratingDelta after online match wins', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  const unlockEvents: NewlyUnlocked[] = [];

  const manager = new AccountManager({
    fetchImpl: api.fetchImpl,
    storage,
    onUnlocks: (newly) => unlockEvents.push(newly),
  });

  await manager.login('Selby');
  const norm = normalizeUsername('Selby')!;
  const serverProfile = api.profiles.get(norm.key)!;

  const afterMatch = applyProgressEvent(
    serverProfile,
    {
      kind: 'match',
      recordId: 'online:ROOM1:m1',
      variant: 'snooker',
      mode: 'online',
      won: true,
      opponentRating: INITIAL_RATING,
    },
    1_700_000_005_000,
  );
  api.profiles.set(norm.key, afterMatch.profile);

  const refreshed = await manager.refreshProfile();
  assert.ok(refreshed.view);
  assert.equal(refreshed.ratingDelta, afterMatch.ratingDelta);
  assert.ok(refreshed.ratingDelta > 0);
  assert.ok(refreshed.newlyUnlocked.achievements.includes('first_win'));
  assert.ok(refreshed.newlyUnlocked.achievements.includes('online_victor'));
  assert.ok(refreshed.newlyUnlocked.cues.includes('rosewood'));
  assert.ok(refreshed.newlyUnlocked.accessories.includes('glove'));
  assert.ok(refreshed.newlyUnlocked.accessories.includes('cigarette'));
  assert.equal(unlockEvents.length, 1);
  assert.deepEqual(unlockEvents[0], refreshed.newlyUnlocked);
});

test('unauthenticated initialization, reroll, restoreSession, and corrupt storage handling enforce mandatory login', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  let changes = 0;

  const seq = [0.1, 0.6];
  let idx = 0;
  const manager = new AccountManager({
    fetchImpl: api.fetchImpl,
    storage,
    rng: () => seq[Math.min(idx++, seq.length - 1)],
    onChange: () => {
      changes += 1;
    },
  });

  const initialState = manager.getAuthState();
  assert.equal(initialState.status, 'unauthenticated');
  assert.match(initialState.suggestedUsername, /^球手\d{6}$/);
  assert.equal(manager.isLoggedIn(), false);
  assert.equal(manager.getUser(), null);
  assert.equal(manager.isOnlineMode(), false);
  assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), null);
  assert.equal(api.requests.length, 0);

  const emptyRestore = await manager.restoreSession();
  assert.equal(emptyRestore, null);
  assert.equal(changes, 0);
  const afterRestoreState = manager.getAuthState();
  assert.equal(afterRestoreState.status, 'unauthenticated');
  assert.equal(afterRestoreState.suggestedUsername, initialState.suggestedUsername);

  const rerolled = manager.rerollSuggestedUsername();
  assert.match(rerolled, /^球手\d{6}$/);
  assert.notEqual(rerolled, initialState.suggestedUsername);
  assert.equal(changes, 1);
  const afterReroll = manager.getAuthState();
  assert.equal(afterReroll.status, 'unauthenticated');
  assert.equal(afterReroll.suggestedUsername, rerolled);

  const corruptStorage = new MemoryStorage();
  corruptStorage.setItem(ACTIVE_USER_STORAGE_KEY, '   \u0000  ');
  const cleanManager = new AccountManager({ fetchImpl: api.fetchImpl, storage: corruptStorage });
  assert.equal(corruptStorage.getItem(ACTIVE_USER_STORAGE_KEY), null);
  const cleanState = cleanManager.getAuthState();
  assert.equal(cleanState.status, 'unauthenticated');
  assert.match(cleanState.suggestedUsername, /^球手\d{6}$/);

  const validStorage = new MemoryStorage();
  validStorage.setItem(ACTIVE_USER_STORAGE_KEY, '  Mark Williams  ');
  const restoringManager = new AccountManager({ fetchImpl: api.fetchImpl, storage: validStorage });
  const restoringState = restoringManager.getAuthState();
  assert.equal(restoringState.status, 'restoring');
  assert.equal(restoringState.username, 'Mark Williams');
  assert.equal(restoringManager.isLoggedIn(), false);
  const restored = await restoringManager.restoreSession();
  assert.ok(restored);
  assert.equal(restoringManager.getAuthState().status, 'authenticated');
  assert.equal(restoringManager.getUser()?.username, 'Mark Williams');

  const rejectingStorage = new MemoryStorage();
  rejectingStorage.setItem(ACTIVE_USER_STORAGE_KEY, 'RejectedUser');
  let rejectChanges = 0;
  const rejectManager = new AccountManager({
    fetchImpl: async () => jsonResponse(400, { error: 'invalid_username' }),
    storage: rejectingStorage,
    onChange: () => {
      rejectChanges += 1;
    },
  });
  assert.equal(rejectManager.getAuthState().status, 'restoring');
  const failedRestore = await rejectManager.restoreSession();
  assert.equal(failedRestore, null);
  assert.equal(rejectingStorage.getItem(ACTIVE_USER_STORAGE_KEY), null);
  assert.equal(rejectManager.getAuthState().status, 'unauthenticated');
  assert.equal(rejectChanges, 1);
});

test('logout clears active session, ignores unauthenticated actions, and re-entering generated username restores profile', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();

  const manager = new AccountManager({ fetchImpl: api.fetchImpl, storage });
  const initialState = manager.getAuthState();
  assert.equal(initialState.status, 'unauthenticated');
  const chosenName = initialState.suggestedUsername;
  assert.match(chosenName, /^球手\d{6}$/);

  const firstLogin = await manager.login(chosenName);
  assert.equal(firstLogin.ok, true);
  assert.equal(manager.getUser()?.username, chosenName);

  await manager.recordLocalProgress({
    kind: 'shot',
    recordId: 'auto-user:s1',
    variant: 'snooker',
    mode: 'practice',
    pots: 5,
    snookerBreak: 25,
    potStreak: 5,
  });
  assert.equal(isCueUnlocked(manager.getUnlocks(), 'maple'), true);
  assert.equal(isGestureUnlocked(manager.getUnlocks(), 'closed-loop'), true);

  manager.logout();

  const loggedOutState = manager.getAuthState();
  assert.equal(loggedOutState.status, 'unauthenticated');
  assert.match(loggedOutState.suggestedUsername, /^球手\d{6}$/);
  assert.notEqual(loggedOutState.suggestedUsername, chosenName);
  assert.equal(manager.isLoggedIn(), false);
  assert.equal(manager.getUser(), null);
  assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), null);
  assert.deepEqual(manager.getRecentUsers(), [chosenName]);
  assert.ok(storage.getItem(RECENT_USERS_STORAGE_KEY)?.includes(chosenName));

  const starterUnlocks = manager.getUnlocks();
  assert.equal(isCueUnlocked(starterUnlocks, 'classic'), true);
  assert.equal(isCueUnlocked(starterUnlocks, 'maple'), false);
  assert.equal(isGestureUnlocked(starterUnlocks, 'classic-open'), true);
  assert.equal(isGestureUnlocked(starterUnlocks, 'closed-loop'), false);
  assert.equal(isAccessoryUnlocked(starterUnlocks, 'none'), true);
  assert.equal(isAccessoryUnlocked(starterUnlocks, 'glove'), false);

  const reqCountBefore = api.requests.length;
  const unauthProgress = await manager.recordLocalProgress({
    kind: 'shot',
    recordId: 'unauth:s1',
    variant: 'snooker',
    mode: 'practice',
    pots: 4,
    snookerBreak: 15,
    potStreak: 4,
  });
  assert.equal(unauthProgress, null);
  const unauthLoadout = await manager.updateLoadout({ cueStyle: 'classic' });
  assert.equal(unauthLoadout.ok, false);
  if (!unauthLoadout.ok) {
    assert.equal(unauthLoadout.error, 'unauthenticated');
  }
  assert.equal(api.requests.length, reqCountBefore);

  const relogin = await manager.login(chosenName);
  assert.equal(relogin.ok, true);
  assert.equal(manager.getAuthState().status, 'authenticated');
  assert.equal(manager.getUser()?.username, chosenName);
  assert.equal(manager.getUser()?.stats.totalPots, 5);
  assert.equal(manager.getUser()?.stats.bestSnookerBreak, 25);
  assert.equal(isCueUnlocked(manager.getUnlocks(), 'maple'), true);
  assert.equal(isGestureUnlocked(manager.getUnlocks(), 'closed-loop'), true);
});
