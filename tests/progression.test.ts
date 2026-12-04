import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ACHIEVEMENTS,
  AI_TIER_RATING,
  CUE_STYLES,
  DEFAULT_LOADOUT,
  HAND_ACCESSORIES,
  HAND_GESTURES,
  INITIAL_RATING,
  MAX_RECENT_RECORD_IDS,
  MIN_RATING,
  applyLoadoutPatch,
  applyProgressEvent,
  buildLeaderboard,
  computeEloDelta,
  computeUnlockSnapshot,
  createDefaultProfile,
  generateRandomUsername,
  getAchievement,
  getCueStyle,
  getHandAccessory,
  getHandGesture,
  isAccessoryUnlocked,
  isCueUnlocked,
  isGestureUnlocked,
  normalizeUsername,
  parseLeaderboardScope,
  parseLoadoutPatch,
  parseLoginPayload,
  parseProgressEvent,
  parseStoredProfile,
  sanitizeLoadout,
  userKeyToFileSlug,
} from '../shared/progression.ts';
import type { CueStyleId, HandAccessoryId, HandGestureId, UserProfile } from '../shared/progression.ts';
import { NAME_MAX } from '../shared/protocol.ts';

function mustUser(raw: string) {
  const normalized = normalizeUsername(raw);
  assert.ok(normalized, `expected valid username for ${JSON.stringify(raw)}`);
  return normalized;
}

test('normalizeUsername handles Chinese, whitespace, control characters, length limits, and case-insensitive keys', () => {
  const cn = mustUser('  丁俊晖  ');
  assert.equal(cn.username, '丁俊晖');
  assert.equal(cn.key, '丁俊晖');

  const spaced = mustUser('\u0007  Ronnie   \u0000O  ');
  assert.equal(spaced.username, 'Ronnie O');
  assert.equal(spaced.key, 'ronnie o');

  const a = mustUser('Alice');
  const b = mustUser('aLiCe');
  assert.equal(a.key, b.key);
  assert.equal(a.username, 'Alice');
  assert.equal(b.username, 'aLiCe');

  const exactAscii = 'a'.repeat(NAME_MAX);
  const exactCn = '球'.repeat(NAME_MAX);
  assert.equal(normalizeUsername(exactAscii)?.username, exactAscii);
  assert.equal(normalizeUsername(exactCn)?.username, exactCn);
  assert.equal(normalizeUsername('a'.repeat(NAME_MAX + 1)), null);
  assert.equal(normalizeUsername('球'.repeat(NAME_MAX + 1)), null);

  for (const invalid of ['', '   ', '\u0000\u0007\u001f\u007f', null, undefined, 42, {}, []]) {
    assert.equal(normalizeUsername(invalid), null);
  }
});

test('generateRandomUsername produces valid 6-digit player names and respects exclude and deterministic rng', () => {
  for (let i = 0; i < 40; i++) {
    const name = generateRandomUsername();
    assert.match(name, /^球手\d{6}$/);
    assert.ok(Array.from(name).length <= NAME_MAX);
    assert.equal(normalizeUsername(name)?.username, name);
    assert.doesNotMatch(name, /^Player [1-3]$/i);
  }

  assert.equal(generateRandomUsername({ rng: () => 0 }), '球手100000');
  assert.equal(generateRandomUsername({ rng: () => 0.5 }), '球手550000');
  assert.equal(generateRandomUsername({ rng: () => 1 - Number.EPSILON }), '球手999999');
  assert.equal(generateRandomUsername({ rng: () => Number.NaN }), '球手100000');
  assert.equal(generateRandomUsername({ rng: () => -0.25 }), '球手100000');
  assert.equal(generateRandomUsername({ rng: () => 2.5 }), '球手999999');

  const values = [0.25, 0.25, 0.75];
  let idx = 0;
  const seqRng = () => values[Math.min(idx++, values.length - 1)];
  const excluded = generateRandomUsername({ rng: () => 0.25 });
  assert.equal(excluded, '球手325000');
  const rerolled = generateRandomUsername({ rng: seqRng, exclude: `  ${excluded}  ` });
  assert.equal(rerolled, '球手775000');
  assert.notEqual(rerolled, excluded);

  const fallback = generateRandomUsername({ rng: () => 0, exclude: '球手100000' });
  assert.equal(fallback, '球手100001');
  assert.match(fallback, /^球手\d{6}$/);
  assert.notEqual(fallback, '球手100000');

  const wrapFallback = generateRandomUsername({ rng: () => 1, exclude: '球手999999' });
  assert.equal(wrapFallback, '球手100000');
});

test('userKeyToFileSlug is deterministic lowercase UTF-8 hex and distinct for different keys', () => {
  const cnKey = mustUser('小明').key;
  const asciiKey = mustUser('xiao ming').key;
  const pathLikeKey = mustUser('../etc/passwd').key;

  const cnSlug = userKeyToFileSlug(cnKey);
  assert.match(cnSlug, /^[0-9a-f]+$/);
  assert.equal(cnSlug, userKeyToFileSlug(mustUser(' 小明 ').key));
  assert.equal(cnSlug, 'e5b08fe6988e');

  const slugs = new Set([cnSlug, userKeyToFileSlug(asciiKey), userKeyToFileSlug(pathLikeKey)]);
  assert.equal(slugs.size, 3);
  assert.match(userKeyToFileSlug(pathLikeKey), /^[0-9a-f]+$/);
});

test('default profile starts at rating 1000 with only starter cosmetics unlocked', () => {
  const profile = createDefaultProfile(mustUser('Starter'), 1_000);
  const unlocks = computeUnlockSnapshot(profile);

  assert.equal(profile.stats.rating, INITIAL_RATING);
  assert.deepEqual(profile.loadout, DEFAULT_LOADOUT);
  assert.equal(unlocks.unlockedAchievementCount, 0);
  assert.equal(unlocks.totalAchievementCount, ACHIEVEMENTS.length);

  assert.equal(CUE_STYLES.length, 6);
  assert.equal(HAND_GESTURES.length, 4);
  assert.deepEqual(
    HAND_ACCESSORIES.map((a) => a.id),
    ['none', 'glove', 'cigarette', 'beads', 'watch'],
  );
  assert.equal(ACHIEVEMENTS.length, 12);

  assert.deepEqual(
    unlocks.cues.filter((c) => c.unlocked).map((c) => c.id),
    ['classic'],
  );
  assert.deepEqual(
    unlocks.gestures.filter((g) => g.unlocked).map((g) => g.id),
    ['classic-open'],
  );
  assert.deepEqual(
    unlocks.accessories.filter((a) => a.unlocked).map((a) => a.id),
    ['none'],
  );
  assert.equal(getCueStyle('classic').shortLabel, '白蜡');
  assert.equal(getHandGesture('classic-open').shortLabel, '开放');
  assert.equal(getHandAccessory('none').shortLabel, '原手');
  assert.equal(getAchievement('first_pot').title, '首开记录');
});

test('progressive unlock chain awards cues, gestures, accessories, achievements, and rating across gameplay', () => {
  let profile = createDefaultProfile(mustUser('Master'), 1_000);

  let step = applyProgressEvent(
    profile,
    {
      kind: 'shot',
      recordId: 'shot-1',
      variant: 'snooker',
      mode: 'practice',
      pots: 3,
      snookerBreak: 12,
      potStreak: 2,
    },
    2_000,
  );
  profile = step.profile;
  assert.equal(step.duplicate, false);
  assert.equal(step.ratingDelta, 0);
  assert.deepEqual(step.newlyUnlocked.achievements, ['first_pot']);
  assert.deepEqual(step.newlyUnlocked.cues, ['maple']);
  assert.deepEqual(step.newlyUnlocked.gestures, []);
  assert.deepEqual(step.newlyUnlocked.accessories, []);
  assert.equal(isCueUnlocked(step.unlocks, 'maple'), true);
  assert.equal(isGestureUnlocked(step.unlocks, 'closed-loop'), false);
  assert.equal(profile.unlockedAchievements.first_pot, 2_000);

  step = applyProgressEvent(
    profile,
    {
      kind: 'shot',
      recordId: 'shot-2',
      variant: 'snooker',
      mode: 'practice',
      pots: 2,
      snookerBreak: 14,
      potStreak: 2,
    },
    3_000,
  );
  profile = step.profile;
  assert.deepEqual(step.newlyUnlocked.gestures, ['closed-loop']);
  assert.deepEqual(step.newlyUnlocked.achievements, []);

  step = applyProgressEvent(
    profile,
    {
      kind: 'match',
      recordId: 'match-1',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      aiDifficulty: 'county',
    },
    4_000,
  );
  profile = step.profile;
  assert.equal(step.ratingDelta, computeEloDelta(INITIAL_RATING, AI_TIER_RATING.county, true));
  assert.equal(profile.stats.rating, INITIAL_RATING + step.ratingDelta);
  assert.deepEqual(step.newlyUnlocked.achievements, ['first_win']);
  assert.deepEqual(step.newlyUnlocked.cues, ['rosewood']);
  assert.deepEqual(step.newlyUnlocked.accessories, ['glove', 'cigarette']);

  step = applyProgressEvent(
    profile,
    {
      kind: 'match',
      recordId: 'match-2',
      variant: 'chinese8',
      mode: 'ai',
      won: true,
      aiDifficulty: 'pro',
    },
    5_000,
  );
  profile = step.profile;
  assert.equal(profile.stats.proAiWins, 1);
  assert.deepEqual(step.newlyUnlocked.achievements, ['pro_slayer']);
  assert.deepEqual(step.newlyUnlocked.cues, ['ivory']);
  assert.deepEqual(step.newlyUnlocked.accessories, ['beads', 'watch']);

  step = applyProgressEvent(
    profile,
    {
      kind: 'match',
      recordId: 'match-3',
      variant: 'chase9',
      mode: 'online',
      won: true,
      opponentRating: 1100,
    },
    6_000,
  );
  profile = step.profile;
  assert.equal(profile.stats.bestWinStreak, 3);
  assert.equal(profile.stats.onlineWins, 1);
  assert.deepEqual(step.newlyUnlocked.achievements, ['win_streak_3', 'online_victor', 'all_rounder']);
  assert.deepEqual(step.newlyUnlocked.gestures, ['master-arch']);
  assert.deepEqual(step.newlyUnlocked.cues, ['imperial']);
  assert.equal(step.unlocks.unlockedAchievementCount, 6);

  step = applyProgressEvent(
    profile,
    {
      kind: 'shot',
      recordId: 'shot-3',
      variant: 'snooker',
      mode: 'ai',
      pots: 1,
      snookerBreak: 28,
      potStreak: 4,
    },
    7_000,
  );
  profile = step.profile;
  assert.deepEqual(step.newlyUnlocked.achievements, ['break_25']);
  assert.deepEqual(step.newlyUnlocked.cues, ['carbon']);
  assert.deepEqual(step.newlyUnlocked.gestures, ['rhythm-tap']);

  step = applyProgressEvent(
    profile,
    {
      kind: 'frame',
      recordId: 'frame-1',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      cleanFrame: true,
    },
    8_000,
  );
  profile = step.profile;
  assert.deepEqual(step.newlyUnlocked.achievements, ['clean_frame']);
  assert.equal(profile.stats.cleanFramesWon, 1);

  step = applyProgressEvent(
    profile,
    {
      kind: 'match',
      recordId: 'match-4',
      variant: 'snooker',
      mode: 'ai',
      won: false,
      aiDifficulty: 'pro',
    },
    9_000,
  );
  assert.equal(step.profile.stats.currentWinStreak, 0);
  assert.equal(step.profile.stats.bestWinStreak, 3);
  assert.ok(step.ratingDelta < 0);
  assert.equal(
    step.unlocks.achievements.find((a) => a.id === 'win_streak_3')?.unlocked,
    true,
  );
});

test('computeEloDelta enforces minimum +8 on win and floors losses at MIN_RATING', () => {
  assert.equal(computeEloDelta(1000, 1000, true), 16);
  assert.equal(computeEloDelta(1000, 1000, false), -16);
  assert.equal(computeEloDelta(1800, 900, true), 8);
  assert.equal(computeEloDelta(1000, 1350, true), 28);
  assert.equal(computeEloDelta(605, 605, false), -5);
  assert.equal(Object.is(computeEloDelta(MIN_RATING, 1000, false), 0), true);
  assert.equal(Object.is(computeEloDelta(1000, 2400, false), 0), true);
});

test('applyProgressEvent is idempotent on duplicate recordId, keeps input pure, and caps recentRecordIds at 64', () => {
  const initial = createDefaultProfile(mustUser('PurePlayer'), 1_000);
  const initialSnapshot = JSON.stringify(initial);

  const first = applyProgressEvent(
    initial,
    {
      kind: 'match',
      recordId: 'dup-match-1',
      variant: 'snooker',
      mode: 'online',
      won: true,
      opponentRating: 1000,
      totalPots: 4,
    },
    2_000,
  );

  assert.equal(JSON.stringify(initial), initialSnapshot);
  assert.equal(first.duplicate, false);
  assert.equal(first.profile.stats.wins, 1);
  assert.equal(first.profile.stats.totalPots, 4);
  assert.equal(first.ratingDelta, 16);

  const replay = applyProgressEvent(
    first.profile,
    {
      kind: 'match',
      recordId: 'dup-match-1',
      variant: 'snooker',
      mode: 'online',
      won: true,
      opponentRating: 1000,
      totalPots: 4,
    },
    3_000,
  );

  assert.equal(replay.duplicate, true);
  assert.equal(replay.ratingDelta, 0);
  assert.deepEqual(replay.newlyUnlocked, { achievements: [], cues: [], gestures: [], accessories: [] });
  assert.deepEqual(replay.profile, first.profile);

  let current = first.profile;
  for (let i = 0; i < MAX_RECENT_RECORD_IDS + 10; i++) {
    current = applyProgressEvent(
      current,
      {
        kind: 'shot',
        recordId: `rec-${i}`,
        variant: 'snooker',
        mode: 'practice',
        pots: 0,
        snookerBreak: 0,
        potStreak: 0,
      },
      4_000 + i,
    ).profile;
  }
  assert.equal(current.recentRecordIds.length, MAX_RECENT_RECORD_IDS);
  assert.equal(current.recentRecordIds[0], 'rec-10');
  assert.equal(current.recentRecordIds[MAX_RECENT_RECORD_IDS - 1], `rec-${MAX_RECENT_RECORD_IDS + 9}`);
});

test('applyLoadoutPatch enforces unlocks and rejects invalid IDs; sanitizeLoadout falls back locked items', () => {
  let profile = createDefaultProfile(mustUser('Armory'), 1_000);

  assert.deepEqual(applyLoadoutPatch(profile, { cueStyle: 'maple' }), {
    ok: false,
    error: 'locked',
    item: 'maple',
  });
  assert.deepEqual(applyLoadoutPatch(profile, { handGesture: 'closed-loop' }), {
    ok: false,
    error: 'locked',
    item: 'closed-loop',
  });
  assert.deepEqual(applyLoadoutPatch(profile, { bridgeAccessory: 'glove' }), {
    ok: false,
    error: 'locked',
    item: 'glove',
  });
  assert.deepEqual(applyLoadoutPatch(profile, { cueStyle: 'bogus' as CueStyleId }), {
    ok: false,
    error: 'invalid',
    item: 'bogus',
  });
  assert.deepEqual(applyLoadoutPatch(profile, { handGesture: 'nope' as HandGestureId }), {
    ok: false,
    error: 'invalid',
    item: 'nope',
  });
  assert.deepEqual(applyLoadoutPatch(profile, { bridgeAccessory: 'ring' as HandAccessoryId }), {
    ok: false,
    error: 'invalid',
    item: 'ring',
  });

  profile = applyProgressEvent(
    profile,
    {
      kind: 'match',
      recordId: 'unlock-armory',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      aiDifficulty: 'club',
      totalPots: 5,
    },
    2_000,
  ).profile;

  const equipped = applyLoadoutPatch(
    profile,
    { cueStyle: 'maple', handGesture: 'closed-loop', bridgeAccessory: 'cigarette' },
    3_000,
  );
  assert.equal(equipped.ok, true);
  assert.deepEqual(equipped.profile.loadout, {
    cueStyle: 'maple',
    handGesture: 'closed-loop',
    bridgeAccessory: 'cigarette',
  });
  assert.equal(isAccessoryUnlocked(equipped.unlocks, 'cigarette'), true);

  const tampered: UserProfile = {
    ...createDefaultProfile(mustUser('Tampered'), 1_000),
    loadout: { cueStyle: 'imperial', bridgeAccessory: 'watch', handGesture: 'master-arch' },
  };
  assert.deepEqual(sanitizeLoadout(tampered), DEFAULT_LOADOUT);
});

test('persisted achievement remains unlocked in computeUnlockSnapshot even if stats are adjusted downward', () => {
  const base = createDefaultProfile(mustUser('Veteran'), 1_000);
  const persisted: UserProfile = {
    ...base,
    unlockedAchievements: { first_win: 1_500 },
  };
  const unlocks = computeUnlockSnapshot(persisted);
  const status = unlocks.achievements.find((a) => a.id === 'first_win');
  assert.ok(status);
  assert.equal(status.unlocked, true);
  assert.equal(status.unlockedAt, 1_500);
  assert.equal(status.current, status.target);
  assert.equal(unlocks.unlockedAchievementCount, 1);
});

test('buildLeaderboard ranks across all, online, and ai scopes with tie-breaking and viewer rank outside limit', () => {
  let aiFarmer = createDefaultProfile(mustUser('AiFarmer'), 1_000);
  for (let i = 0; i < 4; i++) {
    aiFarmer = applyProgressEvent(
      aiFarmer,
      {
        kind: 'match',
        recordId: `af-${i}`,
        variant: 'snooker',
        mode: 'ai',
        won: true,
        aiDifficulty: 'pro',
      },
      2_000 + i,
    ).profile;
  }
  aiFarmer = applyProgressEvent(
    aiFarmer,
    {
      kind: 'match',
      recordId: 'af-online-loss',
      variant: 'snooker',
      mode: 'online',
      won: false,
      opponentRating: 1000,
    },
    2_100,
  ).profile;

  let onlineAce = createDefaultProfile(mustUser('OnlineAce'), 1_000);
  for (let i = 0; i < 2; i++) {
    onlineAce = applyProgressEvent(
      onlineAce,
      {
        kind: 'match',
        recordId: `oa-${i}`,
        variant: 'chinese8',
        mode: 'online',
        won: true,
        opponentRating: 1000,
      },
      3_000 + i,
    ).profile;
  }

  let tieAlpha = createDefaultProfile(mustUser('Alpha'), 1_000);
  tieAlpha = applyProgressEvent(
    tieAlpha,
    {
      kind: 'match',
      recordId: 'ta-1',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      aiDifficulty: 'club',
      bestSnookerBreak: 30,
    },
    4_000,
  ).profile;

  let tieBeta = createDefaultProfile(mustUser('Beta'), 1_000);
  tieBeta = applyProgressEvent(
    tieBeta,
    {
      kind: 'match',
      recordId: 'tb-1',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      aiDifficulty: 'club',
      bestSnookerBreak: 15,
    },
    4_000,
  ).profile;

  const idlePlayer = createDefaultProfile(mustUser('Idle'), 1_000);
  const pool = [idlePlayer, tieBeta, tieAlpha, onlineAce, aiFarmer];

  const allBoard = buildLeaderboard(pool, 'all', tieBeta.key, 2);
  assert.equal(allBoard.scope, 'all');
  assert.equal(allBoard.totalPlayers, 4);
  assert.deepEqual(
    allBoard.entries.map((e) => [e.rank, e.username]),
    [
      [1, 'AiFarmer'],
      [2, 'OnlineAce'],
    ],
  );
  assert.equal(allBoard.viewer?.username, 'Beta');
  assert.equal(allBoard.viewer?.rank, 4);

  const onlineBoard = buildLeaderboard(pool, 'online', idlePlayer.key, 10);
  assert.equal(onlineBoard.totalPlayers, 2);
  assert.deepEqual(
    onlineBoard.entries.map((e) => [e.rank, e.username, e.wins, e.losses]),
    [
      [1, 'OnlineAce', 2, 0],
      [2, 'AiFarmer', 0, 1],
    ],
  );
  assert.equal(onlineBoard.viewer, null);

  const aiBoard = buildLeaderboard(pool, 'ai', tieAlpha.key, 10);
  assert.equal(aiBoard.totalPlayers, 3);
  assert.deepEqual(
    aiBoard.entries.map((e) => [e.rank, e.username]),
    [
      [1, 'AiFarmer'],
      [2, 'Alpha'],
      [3, 'Beta'],
    ],
  );
  assert.equal(aiBoard.viewer?.rank, 2);
});

test('boundary parsers reject malformed data and round-trip valid stored profiles cleanly', () => {
  assert.equal(parseLoginPayload({ username: '  小王 ' })?.username, '小王');
  assert.equal(parseLoginPayload({ username: '' }), null);
  assert.equal(parseLoginPayload('小王'), null);
  assert.equal(parseLoginPayload(null), null);

  assert.deepEqual(parseLoadoutPatch({ cueStyle: 'carbon' }), { cueStyle: 'carbon' });
  assert.deepEqual(
    parseLoadoutPatch({ cueStyle: 'classic', handGesture: 'master-arch', bridgeAccessory: 'watch' }),
    { cueStyle: 'classic', handGesture: 'master-arch', bridgeAccessory: 'watch' },
  );
  assert.equal(parseLoadoutPatch({}), null);
  assert.equal(parseLoadoutPatch([]), null);
  assert.equal(parseLoadoutPatch({ cueStyle: 'unknown' }), null);

  assert.equal(parseLeaderboardScope('online'), 'online');
  assert.equal(parseLeaderboardScope('ai'), 'ai');
  assert.equal(parseLeaderboardScope('all'), 'all');
  assert.equal(parseLeaderboardScope('invalid'), 'all');
  assert.equal(parseLeaderboardScope(null), 'all');

  const validShot = parseProgressEvent({
    kind: 'shot',
    recordId: 'r-1',
    variant: 'snooker',
    mode: 'practice',
    pots: 2,
    snookerBreak: 15,
    potStreak: 2,
  });
  assert.ok(validShot && validShot.kind === 'shot');

  const validMatch = parseProgressEvent({
    kind: 'match',
    recordId: 'r-2',
    variant: 'chase9',
    mode: 'ai',
    won: true,
    aiDifficulty: 'pro',
    framesWon: 2,
    framesLost: 1,
    bigGolds: 1,
  });
  assert.ok(validMatch && validMatch.kind === 'match');

  const invalidEvents: unknown[] = [
    null,
    [],
    { kind: 'shot', recordId: '', variant: 'snooker', mode: 'practice', pots: 1, snookerBreak: 1, potStreak: 1 },
    { kind: 'shot', recordId: 'a\u0007b', variant: 'snooker', mode: 'practice', pots: 1, snookerBreak: 1, potStreak: 1 },
    { kind: 'shot', recordId: 'c\u0000d', variant: 'snooker', mode: 'practice', pots: 1, snookerBreak: 1, potStreak: 1 },
    { kind: 'shot', recordId: 'x'.repeat(129), variant: 'snooker', mode: 'practice', pots: 1, snookerBreak: 1, potStreak: 1 },
    { kind: 'shot', recordId: 'r', variant: 'pool8', mode: 'practice', pots: 1, snookerBreak: 1, potStreak: 1 },
    { kind: 'shot', recordId: 'r', variant: 'snooker', mode: 'practice', pots: -1, snookerBreak: 1, potStreak: 1 },
    { kind: 'shot', recordId: 'r', variant: 'snooker', mode: 'practice', pots: 1.5, snookerBreak: 1, potStreak: 1 },
    { kind: 'frame', recordId: 'r', variant: 'snooker', mode: 'practice', won: true, cleanFrame: false },
    { kind: 'match', recordId: 'r', variant: 'snooker', mode: 'ai', won: true, aiDifficulty: 'god' },
    { kind: 'match', recordId: 'r', variant: 'snooker', mode: 'ai', won: true, opponentRating: -10 },
    { kind: 'bogus', recordId: 'r', variant: 'snooker' },
  ];
  for (const bad of invalidEvents) {
    assert.equal(parseProgressEvent(bad), null, `expected rejection for ${JSON.stringify(bad)}`);
  }

  let progressed = createDefaultProfile(mustUser('RoundTrip'), 10_000);
  progressed = applyProgressEvent(
    progressed,
    {
      kind: 'match',
      recordId: 'rt-1',
      variant: 'chinese8',
      mode: 'ai',
      won: true,
      aiDifficulty: 'pro',
      totalPots: 6,
      totalShots: 10,
      bestPotStreak: 4,
    },
    20_000,
  ).profile;
  const equipped = applyLoadoutPatch(
    progressed,
    { cueStyle: 'ivory', handGesture: 'rhythm-tap', bridgeAccessory: 'watch' },
    21_000,
  );
  assert.equal(equipped.ok, true);

  const serialized = JSON.parse(JSON.stringify(equipped.profile));
  const parsed = parseStoredProfile(serialized);
  assert.deepEqual(parsed, equipped.profile);

  assert.equal(parseStoredProfile(null), null);
  assert.equal(parseStoredProfile({ ...serialized, key: 'wrong' }), null);
  assert.equal(parseStoredProfile({ ...serialized, stats: { ...serialized.stats, wins: -1 } }), null);
  assert.equal(parseStoredProfile({ ...serialized, stats: { ...serialized.stats, rating: MIN_RATING - 1 } }), null);
  assert.equal(
    parseStoredProfile({ ...serialized, stats: { ...serialized.stats, variantsPlayed: ['invalid'] } }),
    null,
  );
  assert.equal(parseStoredProfile({ ...serialized, unlockedAchievements: { bogus: 100 } }), null);
  assert.equal(
    parseStoredProfile({ ...serialized, loadout: { ...serialized.loadout, cueStyle: 'laser' } }),
    null,
  );
});
