import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CHALK_REFILL_COST,
  FREE_CLUB_STIPEND_FLOOR,
  INITIAL_CHIPS,
  INITIAL_RATING,
  MEME_USERNAMES,
  SHOP_PRICES,
  TIP_RESHAPE_COST,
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
  parseLeaderboardVariant,
  parseLoadoutPatch,
  parseLoginPayload,
  parseProgressEvent,
  parseRenamePayload,
  tryApplyProgressEvent,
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
      const variant = parseLeaderboardVariant(url.searchParams.get('variant'));
      const rawViewer = url.searchParams.get('viewer');
      const viewer = rawViewer ? normalizeUsername(rawViewer) : null;
      return jsonResponse(200, buildLeaderboard(profiles.values(), scope, viewer?.key ?? null, 50, variant));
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

    if (method === 'PUT' && parts.length === 4 && parts[1] === 'users' && parts[3] === 'name') {
      const normalized = normalizeUsername(decodeURIComponent(parts[2]));
      const existing = normalized ? profiles.get(normalized.key) : undefined;
      if (!existing) return jsonResponse(404, { error: 'not_found' });
      const nextNorm = parseRenamePayload(parsedBody);
      if (!nextNorm) return jsonResponse(400, { error: 'invalid_username' });
      if (nextNorm.key === existing.key) {
        const updated: UserProfile =
          nextNorm.username === existing.username
            ? existing
            : { ...existing, username: nextNorm.username, updatedAt: now() };
        profiles.set(updated.key, updated);
        return jsonResponse(200, { profile: updated, unlocks: computeUnlockSnapshot(updated) });
      }
      if (profiles.has(nextNorm.key)) {
        return jsonResponse(409, { error: 'username_taken', message: '该用户名已被占用，请换一个' });
      }
      const updated: UserProfile = {
        ...existing,
        key: nextNorm.key,
        username: nextNorm.username,
        updatedAt: now(),
      };
      profiles.delete(existing.key);
      profiles.set(updated.key, updated);
      return jsonResponse(200, { profile: updated, unlocks: computeUnlockSnapshot(updated) });
    }

    if (method === 'POST' && parts.length === 4 && parts[1] === 'users' && parts[3] === 'progress') {
      const normalized = normalizeUsername(decodeURIComponent(parts[2]));
      const profile = normalized ? profiles.get(normalized.key) : undefined;
      if (!profile) return jsonResponse(404, { error: 'not_found' });
      const event = parseProgressEvent(parsedBody);
      if (!event) return jsonResponse(400, { error: 'invalid_progress_event' });
      const applied = tryApplyProgressEvent(profile, event, now());
      if (!applied.ok) {
        return jsonResponse(applied.status, { error: applied.error, message: applied.message });
      }
      profiles.set(applied.result.profile.key, applied.result.profile);
      return jsonResponse(200, applied.result);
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
    mode: 'ai',
    pots: 3,
    snookerBreak: 10,
    potStreak: 3,
  });
  assert.ok(prog);
  assert.equal(unlockEvents.length, 1);
  assert.ok(unlockEvents[0].achievements.includes('first_pot'));
  assert.ok(unlockEvents[0].cues.includes('maple'));

  const notices = formatUnlockNotices(unlockEvents[0]);
  assert.ok(notices.some((n) => n.kind === 'achievement' && n.title === '进袋入门'));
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
    mode: 'ai',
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
  assert.ok(refreshed.newlyUnlocked.cues.includes('rosewood'));
  assert.ok(refreshed.newlyUnlocked.accessories.includes('glove'));
  assert.ok(refreshed.newlyUnlocked.cigarettes?.includes('liqun'));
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
  assert.ok(MEME_USERNAMES.includes(initialState.suggestedUsername));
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
  assert.ok(MEME_USERNAMES.includes(rerolled));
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
  assert.ok(MEME_USERNAMES.includes(cleanState.suggestedUsername));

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
  assert.ok(MEME_USERNAMES.includes(chosenName));

  const firstLogin = await manager.login(chosenName);
  assert.equal(firstLogin.ok, true);
  assert.equal(manager.getUser()?.username, chosenName);

  await manager.recordLocalProgress({
    kind: 'shot',
    recordId: 'auto-user:s1',
    variant: 'snooker',
    mode: 'ai',
    pots: 5,
    snookerBreak: 25,
    potStreak: 5,
  });
  assert.equal(isCueUnlocked(manager.getUnlocks(), 'maple'), true);
  assert.equal(isGestureUnlocked(manager.getUnlocks(), 'closed-loop'), true);

  manager.logout();

  const loggedOutState = manager.getAuthState();
  assert.equal(loggedOutState.status, 'unauthenticated');
  assert.ok(MEME_USERNAMES.includes(loggedOutState.suggestedUsername));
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

test('AccountManager handles full Cue Bag loadout updates, shop purchases, stipend floor, maintenance, and variant leaderboards', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  const unlockEvents: NewlyUnlocked[] = [];

  const manager = new AccountManager({
    fetchImpl: api.fetchImpl,
    storage,
    onUnlocks: (newly) => unlockEvents.push(newly),
  });

  await manager.login('Neil');
  assert.deepEqual(manager.getCueBag(), {
    cueStyle: 'classic',
    breakCue: 'house_break',
    tipId: 'medium_standard',
    chalkId: 'club_blue',
  });
  assert.equal(manager.getUser()?.economy.chips, INITIAL_CHIPS);

  const lockedBreak = await manager.updateLoadout({ breakCue: 'ash_power' });
  assert.equal(lockedBreak.ok, false);
  if (!lockedBreak.ok) assert.equal(lockedBreak.error, 'locked');

  assert.equal(await manager.buyShopItem('unknown:item'), null);

  const buyBreak = await manager.buyShopItem('break:ash_power');
  assert.ok(buyBreak && !buyBreak.duplicate);
  assert.equal(buyBreak.profile.economy.chips, INITIAL_CHIPS - SHOP_PRICES['break:ash_power']);
  assert.ok(buyBreak.newlyUnlocked.breakCues.includes('ash_power'));
  assert.ok(unlockEvents.some((ev) => ev.breakCues.includes('ash_power')));

  // Second purchase of an already-owned item is a safe no-op without extra spend.
  const buyBreakAgain = await manager.buyShopItem('break:ash_power');
  assert.equal(buyBreakAgain, null);
  assert.equal(manager.getUser()?.economy.chips, INITIAL_CHIPS - SHOP_PRICES['break:ash_power']);

  const equipBreak = await manager.updateLoadout({ breakCue: 'ash_power' });
  assert.equal(equipBreak.ok, true);
  assert.equal(manager.getCueBag().breakCue, 'ash_power');

  // Buy soft_spin tip (180 chips) -> 500 - 260 - 180 = 60 chips (< FREE_CLUB_STIPEND_FLOOR = 100).
  const buyTip = await manager.buyShopItem('tip:soft_spin');
  assert.ok(buyTip);
  assert.equal(buyTip.profile.economy.chips, 60);
  const equipTip = await manager.updateLoadout({ tipId: 'soft_spin' });
  assert.equal(equipTip.ok, true);
  assert.equal(manager.getCueBag().tipId, 'soft_spin');

  // Claim stipend floor -> tops up from 60 to 100; calling again keeps chips at 100.
  const stipend1 = await manager.claimClubStipend();
  assert.ok(stipend1);
  assert.equal(stipend1.profile.economy.chips, FREE_CLUB_STIPEND_FLOOR);
  const stipend2 = await manager.claimClubStipend();
  assert.ok(stipend2);
  assert.equal(stipend2.profile.economy.chips, FREE_CLUB_STIPEND_FLOOR);

  // Wear chalk and tip through official shots, then refill chalk and reshape tip.
  for (let i = 1; i <= 4; i++) {
    await manager.recordLocalProgress({
      kind: 'shot',
      recordId: `neil:wear:${i}`,
      variant: 'snooker',
      mode: 'ai',
      pots: 0,
      snookerBreak: 0,
      potStreak: 0,
    });
  }
  assert.equal(manager.getUser()?.economy.chalkCondition, 92);
  assert.equal(manager.getUser()?.economy.tipHealth, 96);

  const chalkRefilled = await manager.refillChalk();
  assert.ok(chalkRefilled);
  assert.equal(chalkRefilled.profile.economy.chalkCondition, 100);
  assert.equal(chalkRefilled.profile.economy.chips, FREE_CLUB_STIPEND_FLOOR - CHALK_REFILL_COST);

  const tipReshaped = await manager.reshapeTip();
  assert.ok(tipReshaped);
  assert.equal(tipReshaped.profile.economy.tipHealth, 100);
  assert.equal(
    tipReshaped.profile.economy.chips,
    FREE_CLUB_STIPEND_FLOOR - CHALK_REFILL_COST - TIP_RESHAPE_COST,
  );

  // Verify variant-scoped leaderboard query param and response.
  await manager.recordLocalProgress({
    kind: 'match',
    recordId: 'neil:m1',
    variant: 'snooker',
    mode: 'online',
    won: true,
    opponentRating: INITIAL_RATING,
  });
  const snLb = await manager.fetchLeaderboard('online', 'snooker');
  assert.equal(snLb.variant, 'snooker');
  assert.equal(snLb.entries.length, 1);
  assert.equal(snLb.entries[0].username, 'Neil');
  assert.ok(
    api.requests.some((r) => r.url.includes('/api/leaderboard?') && r.url.includes('variant=snooker')),
    'fetchLeaderboard must pass variant query param',
  );

  const c8Lb = await manager.fetchLeaderboard('online', 'chinese8');
  assert.equal(c8Lb.variant, 'chinese8');
  assert.equal(c8Lb.entries.length, 0);

  // Offline fallback also respects variant filtering.
  const offlineManager = new AccountManager({
    fetchImpl: async () => {
      throw new Error('offline');
    },
    storage,
  });
  await offlineManager.login('Neil');
  const offSn = await offlineManager.fetchLeaderboard('online', 'snooker');
  const offC8 = await offlineManager.fetchLeaderboard('online', 'chinese8');
  assert.equal(offSn.variant, 'snooker');
  assert.equal(offSn.entries.length, 1);
  assert.equal(offC8.variant, 'chinese8');
  assert.equal(offC8.entries.length, 0);
});

test('formatUnlockNotices covers all 10 reward kinds and refreshProfile diffs trophies and chipsDelta', async () => {
  const allKinds: NewlyUnlocked = {
    achievements: ['first_pot'],
    cues: ['maple'],
    breakCues: ['ash_power'],
    tips: ['kamui_pro'],
    chalks: ['taom_pro'],
    rests: ['gold_spider'],
    cloths: ['tourBlue'],
    gestures: ['closed-loop'],
    accessories: ['glove'],
    trophies: ['crucible_trophy'],
    chipsDelta: 2500,
  };
  const notices = formatUnlockNotices(allKinds);
  assert.equal(notices.length, 10);
  const kinds = new Set(notices.map((n) => n.kind));
  for (const expected of [
    'achievement',
    'trophy',
    'cue',
    'breakCue',
    'tip',
    'chalk',
    'rest',
    'cloth',
    'gesture',
    'accessory',
  ] as const) {
    assert.ok(kinds.has(expected), `missing notice for kind ${expected}`);
  }
  for (const notice of notices) {
    assert.ok(notice.title.length > 0 && notice.subtitle.length > 0);
  }

  // Verify refreshProfile captures server-side trophy awards and chipsDelta.
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  const unlockEvents: NewlyUnlocked[] = [];
  const manager = new AccountManager({
    fetchImpl: api.fetchImpl,
    storage,
    onUnlocks: (newly) => unlockEvents.push(newly),
  });

  await manager.login('Ronnie');
  const norm = normalizeUsername('Ronnie')!;
  const serverProfile = api.profiles.get(norm.key)!;
  let progressed: UserProfile = {
    ...serverProfile,
    economy: { ...serverProfile.economy, chips: 2000, orderOfMerit: 1500 },
  };
  progressed = applyProgressEvent(
    progressed,
    {
      kind: 'economy_tx',
      recordId: 'tour:crucible:buyin',
      variant: 'snooker',
      action: 'tour_buy_in',
      eventId: 'crucible_championship',
    },
    1_700_000_005_000,
  ).profile;
  for (const round of [0, 1, 2] as const) {
    progressed = applyProgressEvent(
      progressed,
      {
        kind: 'tour_match',
        recordId: `tour:crucible:r${round}`,
        variant: 'snooker',
        eventId: 'crucible_championship',
        round,
        won: true,
        wonTitle: round === 2,
      },
      1_700_000_008_000 + round * 1_000,
    ).profile;
  }
  api.profiles.set(norm.key, progressed);

  const refreshed = await manager.refreshProfile();
  assert.ok(refreshed.view);
  assert.ok(refreshed.newlyUnlocked.trophies.includes('crucible_trophy'));
  assert.ok(refreshed.newlyUnlocked.chipsDelta > 0);
  assert.equal(unlockEvents.length, 1);
  assert.ok(unlockEvents[0].trophies.includes('crucible_trophy'));
});

test('AccountManager blocks guest/unfunded tour buy-in without offline bypass and exposes cueMaintenance', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  const manager = new AccountManager({ fetchImpl: api.fetchImpl, storage });

  // Guest cannot enter paid tour events (including club_open)
  assert.equal(await manager.enterTourEvent('club_open'), null);
  assert.equal(manager.getLastProgressError(), 'login_required');
  assert.deepEqual(manager.getCueMaintenance(), { chalkCondition: 100, tipHealth: 100 });

  await manager.login('TourApplicant');
  // Lacks merit for china_open -> server 403 must NOT fall back to offline success
  assert.equal(await manager.enterTourEvent('china_open'), null);
  assert.equal(manager.getLastProgressError(), 'insufficient_merit');
  assert.equal(manager.isOnlineMode(), true);
  assert.equal(manager.getUser()?.economy.chips, INITIAL_CHIPS);

  // Spend chips down below club_open buy-in (100) and below chalk refill cost (40)
  const norm = normalizeUsername('TourApplicant')!;
  const p = api.profiles.get(norm.key)!;
  api.profiles.set(norm.key, {
    ...p,
    economy: { ...p.economy, chips: 20, chalkCondition: 50, tipHealth: 60 },
  });
  await manager.refreshProfile();
  assert.deepEqual(manager.getCueMaintenance(), { chalkCondition: 50, tipHealth: 60 });

  assert.equal(await manager.enterTourEvent('club_open'), null);
  assert.equal(manager.getLastProgressError(), 'insufficient_chips');
  assert.equal(manager.getUser()?.economy.chips, 20);

  assert.equal(await manager.refillChalk(), null);
  assert.equal(manager.getLastProgressError(), 'insufficient_chips');
  assert.equal(manager.getUser()?.economy.chalkCondition, 50);

  assert.equal(await manager.reshapeTip(), null);
  assert.equal(manager.getLastProgressError(), 'insufficient_chips');
  assert.equal(manager.getUser()?.economy.tipHealth, 60);

  // After claiming stipend (chips = 100), club_open buy-in succeeds on server
  await manager.claimClubStipend();
  const entered = await manager.enterTourEvent('club_open');
  assert.ok(entered);
  assert.equal(entered.profile.economy.chips, 0);
  assert.equal(entered.profile.economy.activeTour?.eventId, 'club_open');
  assert.equal(entered.profile.economy.activeTour?.nextRound, 0);
});

test('AccountManager renameUsername preserves progress online, replaces recent/local state, and enforces validation & conflicts', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  const manager = new AccountManager({ fetchImpl: api.fetchImpl, storage });

  const guestRename = await manager.renameUsername('NewName');
  assert.equal(guestRename.ok, false);
  if (!guestRename.ok) assert.equal(guestRename.error, 'unauthenticated');

  await manager.login('OtherPlayer');
  await manager.login('OldName');
  await manager.recordLocalProgress({
    kind: 'shot',
    recordId: 'ren:s1',
    variant: 'snooker',
    mode: 'ai',
    pots: 4,
    snookerBreak: 18,
    potStreak: 4,
  });
  await manager.updateLoadout({ cueStyle: 'maple' });

  const invalidRes = await manager.renameUsername('   ');
  assert.equal(invalidRes.ok, false);
  if (!invalidRes.ok) assert.equal(invalidRes.error, 'invalid');

  const unchangedRes = await manager.renameUsername('OldName');
  assert.equal(unchangedRes.ok, false);
  if (!unchangedRes.ok) assert.equal(unchangedRes.error, 'unchanged');

  const takenRes = await manager.renameUsername('otherplayer');
  assert.equal(takenRes.ok, false);
  if (!takenRes.ok) assert.equal(takenRes.error, 'taken');

  // Case-only rename updates display casing while keeping same profile key
  const caseRes = await manager.renameUsername('oldname');
  assert.equal(caseRes.ok, true);
  if (caseRes.ok) {
    assert.equal(caseRes.view.profile.username, 'oldname');
    assert.equal(caseRes.view.profile.stats.totalPots, 4);
  }

  // Queue a shot right before rename to verify progressChain ordering
  const queuedShot = manager.recordLocalProgress({
    kind: 'shot',
    recordId: 'ren:s2',
    variant: 'snooker',
    mode: 'ai',
    pots: 2,
    snookerBreak: 8,
    potStreak: 2,
  });
  const chipsBefore = manager.getUser()!.economy.chips;
  const renameRes = await manager.renameUsername('  星辰球手  ');
  await queuedShot;
  assert.equal(renameRes.ok, true);
  if (renameRes.ok) {
    assert.equal(renameRes.previousUsername, 'oldname');
    assert.equal(renameRes.view.profile.username, '星辰球手');
    assert.equal(renameRes.view.profile.stats.totalPots, 6);
    assert.equal(renameRes.view.profile.loadout.cueStyle, 'maple');
    assert.equal(renameRes.view.profile.economy.chips, chipsBefore);
  }

  assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), '星辰球手');
  assert.equal(manager.getRecentUsers()[0], '星辰球手');
  assert.equal(
    manager.getRecentUsers().some((u) => u.toLowerCase() === 'oldname'),
    false,
  );
  assert.equal(api.profiles.has(normalizeUsername('oldname')!.key), false);
  assert.equal(api.profiles.get(normalizeUsername('星辰球手')!.key)?.stats.totalPots, 6);

  const restored = new AccountManager({ fetchImpl: api.fetchImpl, storage });
  const view = await restored.restoreSession();
  assert.ok(view);
  assert.equal(view.profile.username, '星辰球手');
  assert.equal(view.profile.stats.totalPots, 6);
});

test('AccountManager renameUsername works offline without leaving duplicate local leaderboard entries', async () => {
  const storage = new MemoryStorage();
  const failingFetch: FetchLike = async () => {
    throw new Error('network unreachable');
  };
  const manager = new AccountManager({ fetchImpl: failingFetch, storage });

  await manager.login('LocalA');
  await manager.recordLocalProgress({
    kind: 'match',
    recordId: 'off-ren:ma1',
    variant: 'snooker',
    mode: 'ai',
    won: false,
    aiDifficulty: 'club',
  });
  await manager.login('LocalB');
  await manager.recordLocalProgress({
    kind: 'match',
    recordId: 'off-ren:m1',
    variant: 'snooker',
    mode: 'ai',
    won: true,
    aiDifficulty: 'club',
  });

  const conflictRes = await manager.renameUsername('locala');
  assert.equal(conflictRes.ok, false);
  if (!conflictRes.ok) assert.equal(conflictRes.error, 'taken');

  const renameRes = await manager.renameUsername('LocalRenamed');
  assert.equal(renameRes.ok, true);
  assert.equal(manager.getUser()?.username, 'LocalRenamed');
  assert.equal(storage.getItem(ACTIVE_USER_STORAGE_KEY), 'LocalRenamed');

  const lb = await manager.fetchLeaderboard('all');
  assert.deepEqual(
    lb.entries.map((e) => e.username).sort(),
    ['LocalA', 'LocalRenamed'],
  );
  assert.equal(lb.viewer?.username, 'LocalRenamed');
  assert.equal(lb.viewer?.wins, 1);
});

test('AccountManager rerollSuggestedUsername while authenticated excludes profile name and current draft without mutating authState', async () => {
  const storage = new MemoryStorage();
  const api = createMockApiBackend();
  let changes = 0;
  const manager = new AccountManager({
    fetchImpl: api.fetchImpl,
    storage,
    rng: () => 0,
    onChange: () => {
      changes += 1;
    },
  });

  await manager.login(MEME_USERNAMES[0]);
  const authBefore = manager.getAuthState();
  const changesBefore = changes;

  const draft = MEME_USERNAMES[1];
  const rolled = manager.rerollSuggestedUsername(draft);
  assert.ok(MEME_USERNAMES.includes(rolled));
  assert.equal(rolled, MEME_USERNAMES[2]);
  assert.notEqual(rolled, MEME_USERNAMES[0]);
  assert.notEqual(rolled, draft);
  assert.equal(manager.getAuthState(), authBefore);
  assert.equal(changes, changesBefore);
});
