import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  ACHIEVEMENTS,
  AI_TIER_RATING,
  CHALK_REFILL_COST,
  CUE_STYLES,
  DEFAULT_LOADOUT,
  FREE_CLUB_STIPEND_FLOOR,
  HAND_ACCESSORIES,
  HAND_GESTURES,
  INITIAL_CHIPS,
  INITIAL_RATING,
  INITIAL_RD,
  MAX_RECENT_RECORD_IDS,
  MEME_USERNAMES,
  MIN_RATING,
  MIN_RD,
  PROFILE_SCHEMA_VERSION,
  ROBUSTNESS_ESTABLISHED,
  SHOP_PRICES,
  TIP_RESHAPE_COST,
  applyLoadoutPatch,
  applyProgressEvent,
  buildLeaderboard,
  computeEloDelta,
  computeHandicap,
  computeRatingUpdate,
  computeUnlockSnapshot,
  createDefaultProfile,
  emptyNewlyUnlocked,
  generateRandomUsername,
  getAchievement,
  getCueStyle,
  getHandAccessory,
  getHandGesture,
  isAccessoryUnlocked,
  isBreakCueUnlocked,
  isChalkUnlocked,
  isClothUnlocked,
  isCueTipUnlocked,
  isCueUnlocked,
  isGestureUnlocked,
  isOfficialShotMode,
  isRestUnlocked,
  normalizeUsername,
  parseClientProgressEvent,
  parseClientProgressEventResult,
  parseLeaderboardScope,
  parseLeaderboardVariant,
  parseLoadoutPatch,
  parseLoginPayload,
  parseProgressEvent,
  parseStoredProfile,
  sanitizeCueBagForProfile,
  sanitizeLoadout,
  sanitizeSeatLoadoutForProfile,
  tryApplyProgressEvent,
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

test('MEME_USERNAMES contains 1,000 unique normalized usernames within NAME_MAX', () => {
  assert.equal(MEME_USERNAMES.length, 1000);
  const seenKeys = new Set<string>();
  for (const name of MEME_USERNAMES) {
    const norm = normalizeUsername(name);
    assert.ok(norm, `invalid meme username: ${name}`);
    assert.equal(norm.username, name);
    assert.ok(Array.from(name).length <= NAME_MAX, `username exceeds NAME_MAX: ${name}`);
    assert.equal(seenKeys.has(norm.key), false, `duplicate meme username key: ${name}`);
    seenKeys.add(norm.key);
  }
  assert.equal(seenKeys.size, 1000);
});

test('generateRandomUsername draws from MEME_USERNAMES and respects single/multi exclude and deterministic rng', () => {
  for (let i = 0; i < 40; i++) {
    const name = generateRandomUsername();
    assert.ok(MEME_USERNAMES.includes(name));
    assert.ok(Array.from(name).length <= NAME_MAX);
    assert.equal(normalizeUsername(name)?.username, name);
    assert.doesNotMatch(name, /^Player [1-3]$/i);
    assert.doesNotMatch(name, /^球手\d{6}$/);
  }

  assert.equal(generateRandomUsername({ rng: () => 0 }), MEME_USERNAMES[0]);
  assert.equal(generateRandomUsername({ rng: () => 0.5 }), MEME_USERNAMES[500]);
  assert.equal(generateRandomUsername({ rng: () => 1 - Number.EPSILON }), MEME_USERNAMES[999]);
  assert.equal(generateRandomUsername({ rng: () => Number.NaN }), MEME_USERNAMES[0]);
  assert.equal(generateRandomUsername({ rng: () => -0.25 }), MEME_USERNAMES[0]);
  assert.equal(generateRandomUsername({ rng: () => 2.5 }), MEME_USERNAMES[999]);

  const values = [0.25, 0.25, 0.75];
  let idx = 0;
  const seqRng = () => values[Math.min(idx++, values.length - 1)];
  const excluded = generateRandomUsername({ rng: () => 0.25 });
  assert.equal(excluded, MEME_USERNAMES[250]);
  const rerolled = generateRandomUsername({ rng: seqRng, exclude: `  ${excluded}  ` });
  assert.equal(rerolled, MEME_USERNAMES[750]);
  assert.notEqual(rerolled, excluded);

  const fallback = generateRandomUsername({ rng: () => 0, exclude: MEME_USERNAMES[0] });
  assert.equal(fallback, MEME_USERNAMES[1]);
  assert.notEqual(fallback, MEME_USERNAMES[0]);

  const wrapFallback = generateRandomUsername({ rng: () => 1, exclude: MEME_USERNAMES[999] });
  assert.equal(wrapFallback, MEME_USERNAMES[0]);

  const multiExcluded = generateRandomUsername({
    rng: () => 0,
    exclude: [MEME_USERNAMES[0], MEME_USERNAMES[1]],
  });
  assert.equal(multiExcluded, MEME_USERNAMES[2]);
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
});

test('default v2 profile starts at schemaVersion 2, 500 chips, 24 achievements across 5 categories, and starter gear only', () => {
  const profile = createDefaultProfile(mustUser('Starter'), 1_000);
  const unlocks = computeUnlockSnapshot(profile);

  assert.equal(profile.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(profile.stats.rating, INITIAL_RATING);
  assert.equal(profile.economy.chips, INITIAL_CHIPS);
  assert.equal(profile.economy.chalkCondition, 100);
  assert.equal(profile.economy.tipHealth, 100);
  assert.deepEqual(profile.loadout, DEFAULT_LOADOUT);
  assert.equal(unlocks.unlockedAchievementCount, 0);
  assert.equal(unlocks.totalAchievementCount, 24);
  assert.equal(ACHIEVEMENTS.length, 24);

  const byCat = new Map<string, number>();
  for (const a of ACHIEVEMENTS) {
    byCat.set(a.category, (byCat.get(a.category) ?? 0) + 1);
  }
  assert.equal(byCat.get('technique'), 6);
  assert.equal(byCat.get('specialty'), 7);
  assert.equal(byCat.get('comeback'), 5);
  assert.equal(byCat.get('exam'), 3);
  assert.equal(byCat.get('tour'), 3);

  assert.equal(CUE_STYLES.length, 6);
  assert.equal(HAND_GESTURES.length, 4);
  assert.equal(HAND_ACCESSORIES.length, 4);

  assert.deepEqual(
    unlocks.cues.filter((c) => c.unlocked).map((c) => c.id),
    ['classic'],
  );
  assert.deepEqual(
    unlocks.breakCues.filter((c) => c.unlocked).map((c) => c.id),
    ['house_break'],
  );
  assert.deepEqual(
    unlocks.tips.filter((c) => c.unlocked).map((c) => c.id),
    ['medium_standard'],
  );
  assert.deepEqual(
    unlocks.chalks.filter((c) => c.unlocked).map((c) => c.id),
    ['club_blue'],
  );
  assert.deepEqual(
    unlocks.rests.filter((c) => c.unlocked).map((c) => c.id),
    ['brass_cross'],
  );
  assert.deepEqual(
    unlocks.cloths.filter((c) => c.unlocked).map((c) => c.id),
    ['variant_default'],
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
  assert.equal(getAchievement('first_pot').title, '进袋入门');
});

test('mode-scoped integrity: free practice shots increment practiceShots ONLY and never farm stats, achievements, or gear', () => {
  let profile = createDefaultProfile(mustUser('PracticeOnly'), 1_000);

  for (const [i, variant] of (['snooker', 'chinese8', 'chase9'] as const).entries()) {
    const res = applyProgressEvent(
      profile,
      {
        kind: 'shot',
        recordId: `prac-${i}`,
        variant,
        mode: 'practice',
        pots: 15,
        snookerBreak: 147,
        potStreak: 12,
        bigGold: true,
        smallGold: true,
        goldenBreak: true,
        tags: ['bank_shot', 'long_pot', 'power_screw', 'maximum_147', 'century_break'],
        longPotAttempt: true,
        longPotMade: true,
        tpaMade: 15,
        tpaErrors: 0,
      },
      2_000 + i,
    );
    profile = res.profile;
    assert.equal(res.duplicate, false);
    assert.equal(res.ratingDelta, 0);
    assert.deepEqual(res.newlyUnlocked, emptyNewlyUnlocked());
  }

  assert.equal(profile.stats.practiceShots, 3);
  assert.deepEqual(profile.stats.variantsPlayed, ['snooker', 'chinese8', 'chase9']);
  assert.equal(profile.stats.totalShots, 0);
  assert.equal(profile.stats.totalPots, 0);
  assert.equal(profile.stats.bestSnookerBreak, 0);
  assert.equal(profile.stats.bestPotStreak, 0);
  assert.equal(profile.stats.bigGolds, 0);
  assert.equal(profile.stats.centuries, 0);
  assert.equal(profile.stats.maximum147s, 0);
  assert.equal(profile.stats.bankPots, 0);
  assert.equal(profile.stats.tpaMade, 0);
  assert.equal(profile.stats.tpaErrors, 0);
  assert.equal(profile.economy.chips, INITIAL_CHIPS);
  assert.deepEqual(profile.unlockedAchievements, {});

  const unlocks = computeUnlockSnapshot(profile);
  assert.equal(unlocks.unlockedAchievementCount, 0);
  assert.equal(isCueUnlocked(unlocks, 'maple'), false);
  assert.equal(isAccessoryUnlocked(unlocks, 'beads'), false);
});

test('v1 -> v2 profile migration preserves legacy stats, unlocks, and loadout without data loss', () => {
  const v1Raw = {
    key: 'ding',
    username: 'Ding',
    createdAt: 1_000,
    updatedAt: 9_000,
    stats: {
      totalShots: 60,
      totalPots: 30,
      matchesPlayed: 4,
      wins: 3,
      losses: 1,
      framesWon: 6,
      framesLost: 2,
      aiWins: 2,
      aiLosses: 1,
      onlineWins: 1,
      onlineLosses: 0,
      proAiWins: 1,
      currentWinStreak: 2,
      bestWinStreak: 3,
      bestSnookerBreak: 56,
      bestPotStreak: 6,
      cleanFramesWon: 1,
      bigGolds: 1,
      variantsPlayed: ['snooker', 'chinese8'],
      rating: 1094,
    },
    unlockedAchievements: {
      first_pot: 1_500,
      sharpshooter_20: 3_000,
      half_century: 5_000,
      win_streak_3: 6_000,
      veteran_5: 7_000,
      online_victor: 8_000,
      pro_slayer: 8_500,
    },
    loadout: {
      cueStyle: 'ivory',
      bridgeAccessory: 'watch',
      handGesture: 'rhythm-tap',
    },
    recentRecordIds: ['legacy-1', 'legacy-2'],
  };

  const migrated = parseStoredProfile(v1Raw);
  assert.ok(migrated, 'v1 profile must migrate cleanly to v2');
  assert.equal(migrated.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(migrated.stats.totalPots, 30);
  assert.equal(migrated.stats.proAiWins, 1);
  assert.equal(migrated.stats.bestSnookerBreak, 56);
  assert.equal(migrated.stats.rating, 1094);
  assert.equal(migrated.stats.practiceShots, 0);
  assert.equal(migrated.stats.ratings.online.snooker.rating, 1094);
  assert.equal(migrated.stats.ratings.online.snooker.wins, 1);
  assert.equal(migrated.stats.ratings.ai.snooker.wins, 2);
  assert.equal(migrated.economy.chips, INITIAL_CHIPS);

  // Legacy achievements mapped cleanly without error
  assert.equal(migrated.unlockedAchievements.first_pot, 1_500);
  assert.equal(migrated.achievementTiers.first_pot, 'silver');
  assert.equal(migrated.unlockedAchievements.break_25, 5_000);
  assert.equal(migrated.achievementTiers.break_25, 'silver');
  assert.equal(migrated.unlockedAchievements.first_win, 8_000);
  assert.equal(migrated.unlockedAchievements.pro_slayer, 8_500);

  // Legacy loadout preserved + new cue bag slots filled with defaults
  assert.deepEqual(migrated.loadout, {
    ...DEFAULT_LOADOUT,
    cueStyle: 'ivory',
    bridgeAccessory: 'watch',
    handGesture: 'rhythm-tap',
  });

  // Round-trip stability after migration
  const roundTripped = parseStoredProfile(JSON.parse(JSON.stringify(migrated)));
  assert.deepEqual(roundTripped, migrated);

  // Still rejects genuinely bogus achievement IDs
  assert.equal(parseStoredProfile({ ...v1Raw, unlockedAchievements: { bogus_id: 100 } }), null);
});

test('per-variant separated ratings, Glicko-2 RD/Robustness, club AI anti-farming, and computeHandicap', () => {
  // Glicko-2 RD decay and club AI anti-farming
  const fresh = { rating: 1000, rd: INITIAL_RD, robustness: 0, wins: 0, losses: 0 };
  const evenWin = computeRatingUpdate(fresh, 1000, true, false);
  assert.ok(evenWin.delta > 16, 'high initial RD scales K-factor above standard 16');
  assert.ok(evenWin.next.rd < INITIAL_RD);
  assert.equal(evenWin.next.robustness, 1);

  // RD floors cleanly at MIN_RD after many matches
  let r = fresh;
  for (let i = 0; i < 30; i++) {
    r = computeRatingUpdate(r, r.rating, i % 2 === 0, false).next;
  }
  assert.equal(r.rd, MIN_RD);
  assert.equal(r.robustness, 30);

  // Club AI anti-farming: 1600 player beating club AI (900) gets 0 delta (expected > 0.98)
  const grandmaster = { rating: 1600, rd: 70, robustness: 25, wins: 20, losses: 5 };
  const farmCheck = computeRatingUpdate(grandmaster, AI_TIER_RATING.club, true, true);
  assert.equal(farmCheck.delta, 0);
  assert.equal(farmCheck.next.rating, 1600);

  // Slightly closer 1420 vs 900 (expected ~0.952) capped to <= 1
  const highVsClub = computeRatingUpdate({ ...grandmaster, rating: 1420 }, AI_TIER_RATING.club, true, true);
  assert.ok(highVsClub.delta <= 1);

  // Loss floor at MIN_RATING
  const floorLoss = computeRatingUpdate(
    { rating: MIN_RATING, rd: 100, robustness: 5, wins: 0, losses: 5 },
    1000,
    false,
    false,
  );
  assert.equal(Object.is(floorLoss.delta, 0), true);
  assert.equal(floorLoss.next.rating, MIN_RATING);

  // Legacy computeEloDelta stays intact
  assert.equal(computeEloDelta(1000, 1000, true), 16);
  assert.equal(computeEloDelta(1000, 1000, false), -16);
  assert.equal(Object.is(computeEloDelta(MIN_RATING, 1000, false), 0), true);

  // Per-variant isolation in UserProfile
  let p = createDefaultProfile(mustUser('Specialist'), 1_000);
  p = applyProgressEvent(
    p,
    { kind: 'match', recordId: 'on-sn-1', variant: 'snooker', mode: 'online', won: true, opponentRating: 1100 },
    2_000,
  ).profile;
  assert.ok(p.stats.ratings.online.snooker.rating > INITIAL_RATING);
  assert.equal(p.stats.ratings.online.snooker.robustness, 1);
  assert.equal(p.stats.ratings.ai.snooker.rating, INITIAL_RATING);
  assert.equal(p.stats.ratings.online.chinese8.rating, INITIAL_RATING);

  // Handicapping across snooker, chinese8, chase9
  const evenPlan = computeHandicap(1050, 1010, 'snooker', 3);
  assert.equal(evenPlan.enabled, false);
  assert.deepEqual(evenPlan.startingScores, [0, 0]);
  assert.deepEqual(evenPlan.raceTargets, [2, 2]);

  const snookerHcp = computeHandicap(1250, 1000, 'snooker', 5);
  assert.equal(snookerHcp.enabled, true);
  assert.equal(snookerHcp.startingScores[0], 0);
  assert.ok(snookerHcp.startingScores[1] >= 28 && snookerHcp.startingScores[1] <= 49);

  const snookerRev = computeHandicap(950, 1200, 'snooker', 5);
  assert.ok(snookerRev.startingScores[0] >= 28);
  assert.equal(snookerRev.startingScores[1], 0);

  const c8Hcp = computeHandicap(1300, 1000, 'chinese8', 5);
  assert.equal(c8Hcp.enabled, true);
  assert.ok(c8Hcp.raceTargets[0] > c8Hcp.raceTargets[1]);
  assert.equal(c8Hcp.raceTargets[1], 3);

  const chaseHcp = computeHandicap(1250, 1000, 'chase9', 5);
  assert.equal(chaseHcp.enabled, true);
  assert.equal(chaseHcp.startingScores[0], 0);
  assert.ok(chaseHcp.startingScores[1] >= 8);
});

test('multi-tier achievements progress bronze -> silver -> gold and award chips automatically', () => {
  let profile = createDefaultProfile(mustUser('TierHunter'), 1_000);
  const startChips = profile.economy.chips;

  // 1 pot -> first_pot bronze (+40 chips)
  const s1 = applyProgressEvent(
    profile,
    { kind: 'shot', recordId: 'p1', variant: 'snooker', mode: 'ai', pots: 1, snookerBreak: 1, potStreak: 1 },
    2_000,
  );
  profile = s1.profile;
  assert.ok(s1.newlyUnlocked.achievements.includes('first_pot'));
  assert.equal(profile.achievementTiers.first_pot, 'bronze');
  assert.equal(s1.newlyUnlocked.chipsDelta, 40);
  assert.equal(profile.economy.chips, startChips + 40);

  // +24 pots (total 25) -> first_pot upgrades to silver (+100 chips)
  const s2 = applyProgressEvent(
    profile,
    { kind: 'shot', recordId: 'p2', variant: 'snooker', mode: 'ai', pots: 24, snookerBreak: 10, potStreak: 3 },
    3_000,
  );
  profile = s2.profile;
  assert.ok(s2.newlyUnlocked.achievements.includes('first_pot'));
  assert.equal(profile.achievementTiers.first_pot, 'silver');
  assert.equal(s2.newlyUnlocked.chipsDelta, 100);
  assert.equal(profile.economy.chips, startChips + 140);

  // +75 pots (total 100) -> first_pot upgrades to gold (+220 chips)
  const s3 = applyProgressEvent(
    profile,
    { kind: 'shot', recordId: 'p3', variant: 'snooker', mode: 'ai', pots: 75, snookerBreak: 10, potStreak: 3 },
    4_000,
  );
  profile = s3.profile;
  assert.ok(s3.newlyUnlocked.achievements.includes('first_pot'));
  assert.equal(profile.achievementTiers.first_pot, 'gold');
  assert.equal(s3.newlyUnlocked.chipsDelta, 220);
  assert.equal(profile.economy.chips, startChips + 360);

  // Single-tier feat: maximum_147 + century_break jumps straight to gold and pays 1500 + 150 + break_25 (60+150+320=530)
  const s147 = applyProgressEvent(
    profile,
    {
      kind: 'shot',
      recordId: 'p147',
      variant: 'snooker',
      mode: 'ai',
      pots: 1,
      snookerBreak: 147,
      potStreak: 15,
      tags: ['century_break', 'maximum_147'],
    },
    5_000,
  );
  profile = s147.profile;
  assert.ok(s147.newlyUnlocked.achievements.includes('maximum_147'));
  assert.ok(s147.newlyUnlocked.achievements.includes('century_club'));
  assert.ok(s147.newlyUnlocked.achievements.includes('break_25'));
  assert.equal(profile.achievementTiers.maximum_147, 'gold');
  assert.equal(profile.achievementTiers.break_25, 'gold');
  assert.equal(s147.newlyUnlocked.chipsDelta, 1500 + 150 + 60 + 150 + 320);

  // Match with 0.930 TPA unlocks tpa_precision straight to gold (80+180+380 = 640) + first_win bronze (60)
  const sTpa = applyProgressEvent(
    profile,
    {
      kind: 'match',
      recordId: 'm-tpa',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      aiDifficulty: 'club',
      matchTpa: 0.93,
    },
    6_000,
  );
  assert.ok(sTpa.newlyUnlocked.achievements.includes('tpa_precision'));
  assert.equal(sTpa.profile.achievementTiers.tpa_precision, 'gold');
  assert.equal(sTpa.profile.stats.bestMatchTpa, 930);
});

test('bankroll sources & sinks: exam/ghost/daily/tour rewards, shop buy_item, tour_buy_in, chalk/tip maintenance, and stipend floor', () => {
  let profile = createDefaultProfile(mustUser('Economist'), 1_000);
  assert.equal(profile.economy.chips, 500);

  // Buy break:ash_power (260 chips) from shop -> unlocks break cue immediately
  const buy = applyProgressEvent(
    profile,
    { kind: 'economy_tx', recordId: 'buy-ash', variant: 'chinese8', action: 'buy_item', itemKey: 'break:ash_power' },
    2_000,
  );
  profile = buy.profile;
  assert.equal(profile.economy.chips, 500 - SHOP_PRICES['break:ash_power']);
  assert.equal(profile.economy.lifetimeSpent, SHOP_PRICES['break:ash_power']);
  assert.ok(buy.newlyUnlocked.breakCues.includes('ash_power'));
  assert.equal(isBreakCueUnlocked(buy.unlocks, 'ash_power'), true);

  // Equip purchased break cue
  const eq = applyLoadoutPatch(profile, { breakCue: 'ash_power' }, 2_500);
  assert.equal(eq.ok, true);
  if (eq.ok) {
    profile = eq.profile;
    assert.equal(profile.loadout.breakCue, 'ash_power');
  }

  // Locked tip/cloth cannot be equipped before unlock/purchase
  assert.deepEqual(applyLoadoutPatch(profile, { tipId: 'kamui_pro' }), {
    ok: false,
    error: 'locked',
    item: 'kamui_pro',
  });
  assert.deepEqual(applyLoadoutPatch(profile, { clothStyle: 'tourBlue' }), {
    ok: false,
    error: 'locked',
    item: 'tourBlue',
  });

  // Wear chalk/tip via non-practice shot, then refill chalk & reshape tip
  profile = applyProgressEvent(
    profile,
    { kind: 'shot', recordId: 'wear-1', variant: 'chinese8', mode: 'ai', pots: 0, snookerBreak: 0, potStreak: 0 },
    3_000,
  ).profile;
  assert.equal(profile.economy.chalkCondition, 98);
  assert.equal(profile.economy.tipHealth, 99);

  const chipsBeforeMaint = profile.economy.chips;
  profile = applyProgressEvent(
    profile,
    { kind: 'economy_tx', recordId: 'refill-1', variant: 'chinese8', action: 'chalk_refill' },
    3_100,
  ).profile;
  profile = applyProgressEvent(
    profile,
    { kind: 'economy_tx', recordId: 'reshape-1', variant: 'chinese8', action: 'tip_reshape' },
    3_200,
  ).profile;
  assert.equal(profile.economy.chalkCondition, 100);
  assert.equal(profile.economy.tipHealth, 100);
  assert.equal(profile.economy.chips, chipsBeforeMaint - CHALK_REFILL_COST - TIP_RESHAPE_COST);

  // Tour buy-in (club_open = 100 chips) brings chips down to 40 (< FREE_CLUB_STIPEND_FLOOR = 100)
  profile = applyProgressEvent(
    profile,
    { kind: 'economy_tx', recordId: 'buyin-club', variant: 'chinese8', action: 'tour_buy_in', eventId: 'club_open' },
    3_300,
  ).profile;
  assert.equal(profile.economy.chips, 40);

  // Stipend tops up to FREE_CLUB_STIPEND_FLOOR (100) and cannot be farmed above 100
  const stip1 = applyProgressEvent(
    profile,
    { kind: 'economy_tx', recordId: 'stip-1', variant: 'chinese8', action: 'club_stipend' },
    3_400,
  );
  profile = stip1.profile;
  assert.equal(profile.economy.chips, FREE_CLUB_STIPEND_FLOOR);
  assert.equal(stip1.newlyUnlocked.chipsDelta, 60);

  const stip2 = applyProgressEvent(
    profile,
    { kind: 'economy_tx', recordId: 'stip-2', variant: 'chinese8', action: 'club_stipend' },
    3_500,
  );
  assert.equal(stip2.profile.economy.chips, FREE_CLUB_STIPEND_FLOOR);
  assert.equal(stip2.newlyUnlocked.chipsDelta, 0);

  // Exam incremental rewards + exam_graduate achievement (anti-farm on repeat same grade)
  const ex1 = applyProgressEvent(
    profile,
    { kind: 'exam', recordId: 'ex-1', variant: 'chinese8', examId: 'bu_straight_stop', score: 48, grade: 'bronze' },
    4_000,
  );
  profile = ex1.profile;
  assert.ok(ex1.newlyUnlocked.achievements.includes('exam_graduate'));
  assert.equal(ex1.newlyUnlocked.chipsDelta, 80 + 80); // exam bronze (80) + exam_graduate bronze (80)

  const exRepeat = applyProgressEvent(
    profile,
    { kind: 'exam', recordId: 'ex-2', variant: 'chinese8', examId: 'bu_straight_stop', score: 50, grade: 'bronze' },
    4_100,
  );
  profile = exRepeat.profile;
  assert.equal(exRepeat.newlyUnlocked.chipsDelta, 0);

  const exUpgrade = applyProgressEvent(
    profile,
    { kind: 'exam', recordId: 'ex-3', variant: 'chinese8', examId: 'bu_straight_stop', score: 84, grade: 'gold' },
    4_200,
  );
  profile = exUpgrade.profile;
  assert.equal(exUpgrade.newlyUnlocked.chipsDelta, 260 - 80); // gold (260) - bronze (80)

  // Ghost win awards chips & unlocks ghost_buster
  const gh = applyProgressEvent(
    profile,
    {
      kind: 'ghost',
      recordId: 'gh-1',
      variant: 'chase9',
      ghostId: 'ghost9',
      won: true,
      playerRacks: 7,
      ghostRacks: 4,
      bestStreak: 3,
      tableTier: 'pro',
    },
    5_000,
  );
  profile = gh.profile;
  assert.equal(profile.stats.ghostWins, 1);
  assert.equal(profile.stats.bestGhostStreak, 3);
  assert.equal(profile.stats.proTableWins, 1);
  assert.ok(gh.newlyUnlocked.achievements.includes('ghost_buster'));
  assert.ok(gh.newlyUnlocked.achievements.includes('pro_slayer'));
  assert.ok(gh.newlyUnlocked.cloths.includes('tourBlue'));
  assert.equal(isClothUnlocked(gh.unlocks, 'tourBlue'), true);

  // Daily first clear pays once per dateKey (anti-farm on second clear of same date)
  const d1 = applyProgressEvent(
    profile,
    {
      kind: 'daily',
      recordId: 'daily-1',
      variant: 'snooker',
      dateKey: '2026-06-07',
      shotsTaken: 8,
      grade: 'master',
      cleared: true,
      rewardChips: 240,
    },
    6_000,
  );
  profile = d1.profile;
  assert.equal(profile.stats.dailyClears, 1);
  assert.ok(d1.newlyUnlocked.achievements.includes('daily_solver'));
  assert.ok(d1.newlyUnlocked.achievements.includes('all_rounder'));
  assert.equal(d1.newlyUnlocked.chipsDelta, 240 + 80 + 80); // daily + daily_solver bronze + all_rounder bronze

  const d2 = applyProgressEvent(
    profile,
    {
      kind: 'daily',
      recordId: 'daily-2',
      variant: 'snooker',
      dateKey: '2026-06-07',
      shotsTaken: 7,
      grade: 'master',
      cleared: true,
      rewardChips: 240,
    },
    6_100,
  );
  profile = d2.profile;
  assert.equal(profile.stats.dailyClears, 1);
  assert.equal(d2.newlyUnlocked.chipsDelta, 0);

  // Tour progresses through rounds 0 -> 1 -> 2 after buyin-club, awarding prize, Order of Merit, trophy, tour_champion, and carbon_breaker + taom_pro
  profile = applyProgressEvent(
    profile,
    { kind: 'tour_match', recordId: 'tour-r0', variant: 'chinese8', eventId: 'club_open', round: 0, won: true },
    6_800,
  ).profile;
  profile = applyProgressEvent(
    profile,
    { kind: 'tour_match', recordId: 'tour-r1', variant: 'chinese8', eventId: 'club_open', round: 1, won: true },
    6_900,
  ).profile;
  const tourWin = applyProgressEvent(
    profile,
    {
      kind: 'tour_match',
      recordId: 'tour-final',
      variant: 'chinese8',
      eventId: 'club_open',
      round: 2,
      won: true,
      wonTitle: true,
    },
    7_000,
  );
  profile = tourWin.profile;
  assert.equal(profile.stats.tourTitles, 1);
  assert.deepEqual(profile.economy.trophies, ['club_cup']);
  assert.equal(profile.economy.orderOfMerit, 40 + 70 + 140);
  assert.equal(profile.economy.activeTour, null);
  assert.deepEqual(tourWin.newlyUnlocked.trophies, ['club_cup']);
  assert.ok(tourWin.newlyUnlocked.achievements.includes('tour_champion'));
  assert.equal(isBreakCueUnlocked(tourWin.unlocks, 'carbon_breaker'), true);
  assert.equal(isChalkUnlocked(tourWin.unlocks, 'taom_pro'), true);
  assert.equal(isCueTipUnlocked(tourWin.unlocks, 'medium_standard'), true);
  assert.equal(isRestUnlocked(tourWin.unlocks, 'brass_cross'), true);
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
  assert.ok(first.ratingDelta > 0);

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
  assert.deepEqual(replay.newlyUnlocked, emptyNewlyUnlocked());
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

test('applyLoadoutPatch enforces unlocks across all 8 slots and sanitizeLoadout falls back locked items', () => {
  const base = createDefaultProfile(mustUser('Armory'), 1_000);
  assert.deepEqual(applyLoadoutPatch(base, { cueStyle: 'maple' }), { ok: false, error: 'locked', item: 'maple' });
  assert.deepEqual(applyLoadoutPatch(base, { breakCue: 'ash_power' }), {
    ok: false,
    error: 'locked',
    item: 'ash_power',
  });
  assert.deepEqual(applyLoadoutPatch(base, { cueStyle: 'bogus' as CueStyleId }), {
    ok: false,
    error: 'invalid',
    item: 'bogus',
  });
  assert.deepEqual(applyLoadoutPatch(base, { handGesture: 'nope' as HandGestureId }), {
    ok: false,
    error: 'invalid',
    item: 'nope',
  });
  assert.deepEqual(applyLoadoutPatch(base, { bridgeAccessory: 'ring' as HandAccessoryId }), {
    ok: false,
    error: 'invalid',
    item: 'ring',
  });

  const tampered: UserProfile = {
    ...base,
    loadout: {
      cueStyle: 'imperial',
      breakCue: 'carbon_breaker',
      tipId: 'kamui_pro',
      chalkId: 'taom_pro',
      restStyle: 'gold_spider',
      clothStyle: 'tourBlue',
      bridgeAccessory: 'watch',
      handGesture: 'master-arch',
    },
  };
  assert.deepEqual(sanitizeLoadout(tampered), DEFAULT_LOADOUT);

  const unlocked = applyProgressEvent(
    base,
    {
      kind: 'match',
      recordId: 'u1',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      aiDifficulty: 'club',
      totalPots: 5,
    },
    2_000,
  ).profile;
  const equipped = applyLoadoutPatch(
    unlocked,
    { cueStyle: 'maple', handGesture: 'closed-loop', bridgeAccessory: 'glove' },
    3_000,
  );
  assert.equal(equipped.ok, true);
  if (equipped.ok) {
    assert.deepEqual(equipped.profile.loadout, {
      ...DEFAULT_LOADOUT,
      cueStyle: 'maple',
      handGesture: 'closed-loop',
      bridgeAccessory: 'glove',
    });
    assert.equal(isGestureUnlocked(equipped.unlocks, 'closed-loop'), true);
    assert.equal(isAccessoryUnlocked(equipped.unlocks, 'glove'), true);
  }

  const legacyWithCig = JSON.parse(JSON.stringify(unlocked)) as Record<string, unknown>;
  (legacyWithCig.loadout as Record<string, unknown>).bridgeAccessory = 'cigarette';
  const migrated = parseStoredProfile(legacyWithCig);
  assert.ok(migrated !== null);
  assert.equal(migrated.loadout.bridgeAccessory, 'none');
});

test('persisted achievement remains unlocked in computeUnlockSnapshot even if stats are adjusted downward', () => {
  const base = createDefaultProfile(mustUser('Veteran'), 1_000);
  const persisted: UserProfile = {
    ...base,
    unlockedAchievements: { first_win: 1_500 },
    achievementTiers: { first_win: 'bronze' },
  };
  const unlocks = computeUnlockSnapshot(persisted);
  const status = unlocks.achievements.find((a) => a.id === 'first_win');
  assert.ok(status);
  assert.equal(status.unlocked, true);
  assert.equal(status.tier, 'bronze');
  assert.equal(status.unlockedAt, 1_500);
  assert.equal(unlocks.unlockedAchievementCount, 1);
});

test('buildLeaderboard separates online vs AI ratings, filters per-variant, and reports TPA, robustness, merit, and trophies', () => {
  let aiGrinder = createDefaultProfile(mustUser('AiGrinder'), 1_000);
  for (let i = 0; i < 6; i++) {
    aiGrinder = applyProgressEvent(
      aiGrinder,
      { kind: 'match', recordId: `ag-${i}`, variant: 'snooker', mode: 'ai', won: true, aiDifficulty: 'pro' },
      2_000 + i,
    ).profile;
  }
  aiGrinder = applyProgressEvent(
    aiGrinder,
    { kind: 'match', recordId: 'ag-on-loss', variant: 'snooker', mode: 'online', won: false, opponentRating: 1000 },
    2_100,
  ).profile;
  aiGrinder = applyProgressEvent(
    aiGrinder,
    { kind: 'economy_tx', recordId: 'ag-buyin', variant: 'chinese8', action: 'tour_buy_in', eventId: 'club_open' },
    2_150,
  ).profile;
  for (const round of [0, 1, 2] as const) {
    aiGrinder = applyProgressEvent(
      aiGrinder,
      {
        kind: 'tour_match',
        recordId: `ag-tour-${round}`,
        variant: 'chinese8',
        eventId: 'club_open',
        round,
        won: true,
        wonTitle: round === 2,
      },
      2_200 + round,
    ).profile;
  }

  let onlinePro = createDefaultProfile(mustUser('OnlinePro'), 1_000);
  onlinePro = applyProgressEvent(
    onlinePro,
    {
      kind: 'shot',
      recordId: 'op-tpa',
      variant: 'chinese8',
      mode: 'online',
      pots: 9,
      snookerBreak: 0,
      potStreak: 9,
      tpaMade: 9,
      tpaErrors: 1,
    },
    2_900,
  ).profile;
  for (let i = 0; i < ROBUSTNESS_ESTABLISHED; i++) {
    onlinePro = applyProgressEvent(
      onlinePro,
      { kind: 'match', recordId: `op-${i}`, variant: 'chinese8', mode: 'online', won: true, opponentRating: 1050 },
      3_000 + i,
    ).profile;
  }

  const idle = createDefaultProfile(mustUser('Idle'), 1_000);
  const pool = [idle, aiGrinder, onlinePro];

  // Online scope isolates OnlinePro's online rating from AiGrinder's AI wins!
  const onlineAll = buildLeaderboard(pool, 'online', aiGrinder.key, 10, 'all');
  assert.equal(onlineAll.variant, 'all');
  assert.equal(onlineAll.totalPlayers, 2);
  assert.equal(onlineAll.entries[0].username, 'OnlinePro');
  assert.equal(onlineAll.entries[0].established, true);
  assert.equal(onlineAll.entries[0].robustness, ROBUSTNESS_ESTABLISHED);
  assert.equal(onlineAll.entries[0].tpa, 0.9);
  assert.equal(onlineAll.entries[1].username, 'AiGrinder');
  assert.ok(onlineAll.entries[1].rating < INITIAL_RATING, 'AI wins must never inflate online rating');
  assert.equal(onlineAll.entries[1].established, false);
  assert.equal(onlineAll.entries[1].trophyCount, 1);
  assert.equal(onlineAll.entries[1].orderOfMerit, 250);

  // Per-variant snooker online board only includes players who played snooker online
  const snookerOnline = buildLeaderboard(pool, 'online', onlinePro.key, 10, 'snooker');
  assert.equal(snookerOnline.variant, 'snooker');
  assert.equal(snookerOnline.totalPlayers, 1);
  assert.equal(snookerOnline.entries[0].username, 'AiGrinder');
  assert.equal(snookerOnline.viewer, null);

  // Per-variant chinese8 AI board only includes AiGrinder's tour match
  const c8Ai = buildLeaderboard(pool, 'ai', aiGrinder.key, 10, 'chinese8');
  assert.equal(c8Ai.totalPlayers, 1);
  assert.equal(c8Ai.entries[0].username, 'AiGrinder');
});

test('boundary parsers validate all v2 ProgressEvent kinds, loadout patches, variants, and stored profiles', () => {
  assert.equal(parseLoginPayload({ username: '  小王 ' })?.username, '小王');
  assert.equal(parseLoginPayload({ username: '' }), null);

  assert.deepEqual(parseLoadoutPatch({ cueStyle: 'carbon', breakCue: 'ash_power', clothStyle: 'tourBlue' }), {
    cueStyle: 'carbon',
    breakCue: 'ash_power',
    clothStyle: 'tourBlue',
  });
  assert.equal(parseLoadoutPatch({}), null);
  assert.equal(parseLoadoutPatch({ breakCue: 'invalid_break' }), null);

  assert.equal(parseLeaderboardScope('online'), 'online');
  assert.equal(parseLeaderboardScope('invalid'), 'all');
  assert.equal(parseLeaderboardVariant('snooker'), 'snooker');
  assert.equal(parseLeaderboardVariant('unknown'), 'all');

  assert.ok(
    parseProgressEvent({
      kind: 'shot',
      recordId: 's1',
      variant: 'snooker',
      mode: 'exam',
      pots: 2,
      snookerBreak: 15,
      potStreak: 2,
      tags: ['long_pot', 'power_screw'],
      tpaMade: 2,
      tpaErrors: 0,
    }),
  );
  assert.ok(
    parseProgressEvent({
      kind: 'exam',
      recordId: 'e1',
      variant: 'chinese8',
      examId: 'bu_straight_stop',
      score: 88,
      grade: 'gold',
    }),
  );
  assert.ok(
    parseProgressEvent({
      kind: 'ghost',
      recordId: 'g1',
      variant: 'chase9',
      ghostId: 'ghost9',
      won: true,
      playerRacks: 7,
      ghostRacks: 2,
      bestStreak: 4,
      tableTier: 'tour',
    }),
  );
  assert.ok(
    parseProgressEvent({
      kind: 'daily',
      recordId: 'd1',
      variant: 'snooker',
      dateKey: '2026-06-07',
      shotsTaken: 8,
      grade: 'master',
      cleared: true,
    }),
  );
  assert.ok(
    parseProgressEvent({
      kind: 'tour_match',
      recordId: 't1',
      variant: 'snooker',
      eventId: 'crucible_championship',
      round: 2,
      won: true,
      wonTitle: true,
    }),
  );
  assert.ok(
    parseProgressEvent({
      kind: 'economy_tx',
      recordId: 'tx1',
      variant: 'chinese8',
      action: 'buy_item',
      itemKey: 'cloth:tourBlue',
    }),
  );

  const invalidEvents: unknown[] = [
    null,
    {
      kind: 'shot',
      recordId: 'r',
      variant: 'snooker',
      mode: 'ai',
      pots: 1,
      snookerBreak: 1,
      potStreak: 1,
      tags: ['bogus_tag'],
    },
    { kind: 'exam', recordId: 'r', variant: 'snooker', examId: 'fake', score: 50, grade: 'bronze' },
    {
      kind: 'ghost',
      recordId: 'r',
      variant: 'chase9',
      ghostId: 'ghost10',
      won: true,
      playerRacks: 1,
      ghostRacks: 0,
      bestStreak: 1,
    },
    {
      kind: 'daily',
      recordId: 'r',
      variant: 'snooker',
      dateKey: 'bad-date',
      shotsTaken: 5,
      grade: 'gold',
      cleared: true,
    },
    { kind: 'tour_match', recordId: 'r', variant: 'snooker', eventId: 'club_open', round: 3, won: true },
    { kind: 'economy_tx', recordId: 'r', variant: 'snooker', action: 'buy_item', itemKey: 'nonexistent:item' },
    { kind: 'frame', recordId: 'r', variant: 'snooker', mode: 'practice', won: true, cleanFrame: false },
  ];
  for (const bad of invalidEvents) {
    assert.equal(parseProgressEvent(bad), null, `expected rejection for ${JSON.stringify(bad)}`);
  }

  // Round-trip v2 stored profile & corruption checks
  let progressed = applyProgressEvent(
    createDefaultProfile(mustUser('RoundTrip'), 10_000),
    { kind: 'economy_tx', recordId: 'rt-buyin', variant: 'chinese8', action: 'tour_buy_in', eventId: 'club_open' },
    15_000,
  ).profile;
  progressed = applyProgressEvent(
    progressed,
    {
      kind: 'tour_match',
      recordId: 'rt-tour-r0',
      variant: 'chinese8',
      eventId: 'club_open',
      round: 0,
      won: true,
    },
    20_000,
  ).profile;
  const serialized = JSON.parse(JSON.stringify(progressed));
  assert.deepEqual(parseStoredProfile(serialized), progressed);
  assert.equal(parseStoredProfile({ ...serialized, schemaVersion: 99 }), null);
  assert.equal(parseStoredProfile({ ...serialized, economy: { ...serialized.economy, chips: -5 } }), null);
  // Retired/unknown string loadout IDs gracefully fall back to DEFAULT_LOADOUT; non-string corrupt values still reject
  const retiredBreak = parseStoredProfile({ ...serialized, loadout: { ...serialized.loadout, breakCue: 'laser' } });
  assert.ok(retiredBreak !== null);
  assert.equal(retiredBreak.loadout.breakCue, DEFAULT_LOADOUT.breakCue);
  assert.equal(parseStoredProfile({ ...serialized, loadout: { ...serialized.loadout, breakCue: 123 } }), null);
  // examBest.bestScore > 100 is rejected consistently with parseProgressEvent
  assert.equal(
    parseStoredProfile({
      ...serialized,
      economy: {
        ...serialized.economy,
        examBest: {
          bu_straight_stop: { bestScore: 101, bestGrade: 'master', attempts: 1, updatedAt: 1000 },
        },
      },
    }),
    null,
  );
});

test('non-official exam/ghost/daily shots never pollute career stats, breaks, centuries, 147s, TPA, or gear unlocks', () => {
  assert.equal(isOfficialShotMode('ai'), true);
  assert.equal(isOfficialShotMode('tour'), true);
  assert.equal(isOfficialShotMode('online'), true);
  assert.equal(isOfficialShotMode('practice'), false);
  assert.equal(isOfficialShotMode('exam'), false);
  assert.equal(isOfficialShotMode('ghost'), false);
  assert.equal(isOfficialShotMode('daily'), false);

  let profile = createDefaultProfile(mustUser('ExamRunner'), 1_000);
  for (const [idx, mode] of (['exam', 'ghost', 'daily'] as const).entries()) {
    const res = applyProgressEvent(
      profile,
      {
        kind: 'shot',
        recordId: `non-official-${mode}-${idx}`,
        variant: 'snooker',
        mode,
        pots: 15,
        snookerBreak: 147,
        potStreak: 15,
        bigGold: true,
        smallGold: true,
        goldenBreak: true,
        tags: ['century_break', 'maximum_147', 'bank_shot', 'long_pot', 'power_screw'],
        longPotAttempt: true,
        longPotMade: true,
        safetyAttempt: true,
        safetySuccess: true,
        tpaMade: 15,
        tpaErrors: 0,
      },
      2_000 + idx,
    );
    profile = res.profile;
    assert.equal(res.duplicate, false);
    assert.deepEqual(res.newlyUnlocked, emptyNewlyUnlocked());
  }

  assert.equal(profile.stats.practiceShots, 0);
  assert.equal(profile.stats.totalShots, 0);
  assert.equal(profile.stats.totalPots, 0);
  assert.equal(profile.stats.bestSnookerBreak, 0);
  assert.equal(profile.stats.bestPotStreak, 0);
  assert.equal(profile.stats.centuries, 0);
  assert.equal(profile.stats.maximum147s, 0);
  assert.equal(profile.stats.tpaMade, 0);
  assert.equal(profile.stats.tpaErrors, 0);
  assert.equal(profile.stats.bankPots, 0);
  assert.equal(profile.stats.longPotsMade, 0);
  assert.equal(profile.stats.bigGolds, 0);
  assert.equal(profile.economy.chalkCondition, 100);
  assert.equal(profile.economy.tipHealth, 100);
  assert.deepEqual(profile.stats.variantsPlayed, []);
  assert.deepEqual(profile.unlockedAchievements, {});

  // Exam completion itself still records examBest and awards exam_graduate without polluting career pots/breaks.
  const examDone = applyProgressEvent(
    profile,
    {
      kind: 'exam',
      recordId: 'exam-done-1',
      variant: 'snooker',
      examId: 'snooker_lineup_exam',
      score: 96,
      grade: 'master',
    },
    5_000,
  );
  assert.equal(examDone.profile.economy.examBest.snooker_lineup_exam?.bestGrade, 'master');
  assert.ok(examDone.newlyUnlocked.achievements.includes('exam_graduate'));
  assert.equal(examDone.profile.stats.totalPots, 0);
  assert.equal(examDone.profile.stats.bestSnookerBreak, 0);
  assert.equal(examDone.profile.stats.tpaMade, 0);
});

test('authoritative progress validation rejects amount:0 maintenance, insufficient chips, forged rewards, won:false prizes, and unauthorized tour matches', () => {
  // Parser rejects amount:0 / custom amount on maintenance & tour_buy_in
  assert.equal(
    parseProgressEvent({ kind: 'economy_tx', recordId: 'r1', variant: 'snooker', action: 'chalk_refill', amount: 0 }),
    null,
  );
  assert.equal(
    parseProgressEvent({ kind: 'economy_tx', recordId: 'r2', variant: 'snooker', action: 'tip_reshape', amount: 0 }),
    null,
  );
  assert.equal(
    parseProgressEvent({ kind: 'economy_tx', recordId: 'r3', variant: 'snooker', action: 'chalk_refill', amount: 1 }),
    null,
  );
  assert.equal(
    parseProgressEvent({
      kind: 'economy_tx',
      recordId: 'r4',
      variant: 'chinese8',
      action: 'tour_buy_in',
      eventId: 'club_open',
      amount: 0,
    }),
    null,
  );
  assert.equal(
    parseProgressEvent({ kind: 'economy_tx', recordId: 'r5', variant: 'chinese8', action: 'tour_buy_in' }),
    null,
  );

  // Parser rejects forged high rewards & won:false prizes
  assert.equal(
    parseProgressEvent({
      kind: 'match',
      recordId: 'm1',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      prizeChips: 100_000,
    }),
    null,
  );
  assert.equal(
    parseProgressEvent({ kind: 'match', recordId: 'm2', variant: 'snooker', mode: 'ai', won: false, prizeChips: 500 }),
    null,
  );
  assert.equal(
    parseProgressEvent({
      kind: 'daily',
      recordId: 'd-forged',
      variant: 'snooker',
      dateKey: '2026-06-07',
      shotsTaken: 8,
      grade: 'master',
      cleared: true,
      rewardChips: 10_000,
    }),
    null,
  );
  assert.equal(
    parseProgressEvent({
      kind: 'daily',
      recordId: 'd-fail-reward',
      variant: 'snooker',
      dateKey: '2026-06-07',
      shotsTaken: 10,
      grade: 'none',
      cleared: false,
      rewardChips: 240,
    }),
    null,
  );
  assert.equal(
    parseProgressEvent({
      kind: 'tour_match',
      recordId: 't-lose-prize',
      variant: 'chinese8',
      eventId: 'club_open',
      round: 0,
      won: false,
      prizeChips: 80,
    }),
    null,
  );
  assert.equal(
    parseProgressEvent({
      kind: 'tour_match',
      recordId: 't-high-prize',
      variant: 'chinese8',
      eventId: 'club_open',
      round: 0,
      won: true,
      prizeChips: 100_000,
    }),
    null,
  );

  // Profile-level validation rejects insufficient chips, insufficient merit, missing buy-in, and skipped tour rounds
  const base = createDefaultProfile(mustUser('StrictAuth'), 1_000);
  const broke: UserProfile = {
    ...base,
    economy: { ...base.economy, chips: 20, chalkCondition: 10, tipHealth: 10 },
  };
  const chalkFail = tryApplyProgressEvent(
    broke,
    { kind: 'economy_tx', recordId: 'brk-c', variant: 'snooker', action: 'chalk_refill' },
    2_000,
  );
  assert.equal(chalkFail.ok, false);
  if (!chalkFail.ok) {
    assert.equal(chalkFail.status, 409);
    assert.equal(chalkFail.error, 'insufficient_chips');
  }

  const tipFail = tryApplyProgressEvent(
    broke,
    { kind: 'economy_tx', recordId: 'brk-t', variant: 'snooker', action: 'tip_reshape' },
    2_000,
  );
  assert.equal(tipFail.ok, false);
  if (!tipFail.ok) {
    assert.equal(tipFail.status, 409);
    assert.equal(tipFail.error, 'insufficient_chips');
  }

  const buyInBroke = tryApplyProgressEvent(
    broke,
    { kind: 'economy_tx', recordId: 'brk-b', variant: 'chinese8', action: 'tour_buy_in', eventId: 'club_open' },
    2_000,
  );
  assert.equal(buyInBroke.ok, false);
  if (!buyInBroke.ok) {
    assert.equal(buyInBroke.status, 409);
    assert.equal(buyInBroke.error, 'insufficient_chips');
  }

  const meritFail = tryApplyProgressEvent(
    base,
    { kind: 'economy_tx', recordId: 'merit-b', variant: 'chase9', action: 'tour_buy_in', eventId: 'china_open' },
    2_000,
  );
  assert.equal(meritFail.ok, false);
  if (!meritFail.ok) {
    assert.equal(meritFail.status, 403);
    assert.equal(meritFail.error, 'insufficient_merit');
  }

  const noBuyInTour = tryApplyProgressEvent(
    base,
    { kind: 'tour_match', recordId: 'tm-nobuyin', variant: 'chinese8', eventId: 'club_open', round: 0, won: true },
    2_000,
  );
  assert.equal(noBuyInTour.ok, false);
  if (!noBuyInTour.ok) {
    assert.equal(noBuyInTour.status, 403);
    assert.equal(noBuyInTour.error, 'tour_not_entered');
  }

  const entered = tryApplyProgressEvent(
    base,
    { kind: 'economy_tx', recordId: 'ok-buyin', variant: 'chinese8', action: 'tour_buy_in', eventId: 'club_open' },
    2_100,
  );
  assert.equal(entered.ok, true);
  if (entered.ok) {
    const skipRound = tryApplyProgressEvent(
      entered.result.profile,
      { kind: 'tour_match', recordId: 'tm-skip', variant: 'chinese8', eventId: 'club_open', round: 2, won: true },
      2_200,
    );
    assert.equal(skipRound.ok, false);
    if (!skipRound.ok) {
      assert.equal(skipRound.status, 403);
      assert.equal(skipRound.error, 'invalid_tour_round');
    }
  }

  // sanitizeCueBagForProfile blocks locked gear for guests and fresh profiles
  const lockedReq = {
    cueStyle: 'carbon',
    breakCue: 'carbon_breaker' as const,
    tipId: 'kamui_pro' as const,
    chalkId: 'taom_pro' as const,
  };
  assert.deepEqual(sanitizeCueBagForProfile(null, lockedReq), {
    cueStyle: 'classic',
    breakCue: 'house_break',
    tipId: 'medium_standard',
    chalkId: 'club_blue',
  });
  assert.deepEqual(sanitizeCueBagForProfile(base, lockedReq), {
    cueStyle: 'classic',
    breakCue: 'house_break',
    tipId: 'medium_standard',
    chalkId: 'club_blue',
  });

  // Unified sanitizeSeatLoadoutForProfile enforces cueStyle/cueBag/cigaretteId together and syncs cueBag.cueStyle
  const guestLoadout = sanitizeSeatLoadoutForProfile(null, {
    cueBag: lockedReq,
    cueStyle: 'imperial',
    cigaretteId: 'cohiba',
  });
  assert.equal(guestLoadout.cueStyle, 'classic');
  assert.equal(guestLoadout.cueBag.cueStyle, 'classic');
  assert.equal(guestLoadout.cigaretteId, 'hongtashan');

  const mapleUnlocked = applyProgressEvent(
    base,
    {
      kind: 'shot',
      recordId: 'unlock-maple-unit',
      variant: 'snooker',
      mode: 'ai',
      pots: 5,
      snookerBreak: 5,
      potStreak: 5,
    },
    2_300,
  ).profile;
  const authedLoadout = sanitizeSeatLoadoutForProfile(mapleUnlocked, {
    cueStyle: 'maple',
    cigaretteId: 'cohiba',
  });
  assert.equal(authedLoadout.cueStyle, 'maple');
  assert.equal(authedLoadout.cueBag.cueStyle, 'maple');
  assert.equal(authedLoadout.cigaretteId, 'hongtashan');

  // parseClientProgressEvent structurally rejects mode:'online' across all event kinds while accepting local modes
  for (const forged of [
    { kind: 'shot', recordId: 'c-on-shot', variant: 'snooker', mode: 'online', pots: 1, snookerBreak: 1, potStreak: 1 },
    { kind: 'frame', recordId: 'c-on-frame', variant: 'snooker', mode: 'online', won: true, cleanFrame: true },
    { kind: 'match', recordId: 'c-on-match', variant: 'snooker', mode: 'online', won: true, opponentRating: 1200 },
    {
      kind: 'etiquette',
      recordId: 'c-on-et',
      variant: 'snooker',
      mode: 'online',
      outcome: 'acknowledged',
      reason: 'miscue_pot',
    },
  ]) {
    assert.equal(parseClientProgressEvent(forged), null);
    const parsed = parseClientProgressEventResult(forged);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) assert.equal(parsed.reason, 'online_progress_server_authoritative');
  }
  assert.ok(
    parseClientProgressEvent({
      kind: 'match',
      recordId: 'c-ai-match',
      variant: 'snooker',
      mode: 'ai',
      won: true,
      aiDifficulty: 'club',
    }) !== null,
  );
});

test('frozen v1 and v2 golden profile fixtures migrate cleanly with missing variants and retired loadout IDs', () => {
  const fixtureDir = join(import.meta.dirname, 'fixtures');

  // 1. Frozen v1 legacy fixture
  const v1Raw = JSON.parse(readFileSync(join(fixtureDir, 'profile-v1-legacy.json'), 'utf8')) as unknown;
  const v1 = parseStoredProfile(v1Raw);
  assert.ok(v1 !== null, 'frozen v1 fixture must parse cleanly');
  assert.equal(v1.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(v1.username, 'LegacyV1Ace');
  assert.equal(v1.stats.totalPots, 88);
  assert.equal(v1.stats.bestSnookerBreak, 108);
  assert.equal(v1.loadout.bridgeAccessory, 'none', 'retired bridgeAccessory:cigarette falls back to none');
  assert.equal(v1.loadout.breakCue, DEFAULT_LOADOUT.breakCue);
  assert.equal(v1.stats.ratings.online.cards.rating, INITIAL_RATING);
  assert.equal(v1.stats.ratings.ai.cards.rating, INITIAL_RATING);
  assert.ok(v1.unlockedAchievements.break_25 !== undefined, 'legacy half_century maps to break_25');
  assert.ok(v1.unlockedAchievements.first_win !== undefined, 'legacy online_victor maps to first_win');

  // 2. Frozen v2 pre-cards fixture with missing ratings.cards and retired loadout IDs
  const v2Raw = JSON.parse(readFileSync(join(fixtureDir, 'profile-v2-pre-cards.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const v2 = parseStoredProfile(v2Raw);
  assert.ok(v2 !== null, 'frozen v2 pre-cards fixture must parse cleanly');
  assert.equal(v2.username, 'PreCardsPro');
  assert.equal(v2.economy.chips, 760);
  assert.equal(v2.economy.examBest.bu_straight_stop?.bestScore, 94);
  assert.equal(v2.stats.ratings.online.snooker.rating, 1164);
  assert.equal(v2.stats.ratings.online.cards.rating, INITIAL_RATING, 'missing cards rating defaults cleanly');
  assert.equal(v2.stats.ratings.ai.cards.rating, INITIAL_RATING);
  assert.equal(v2.loadout.cueStyle, DEFAULT_LOADOUT.cueStyle, 'retired cueStyle falls back to DEFAULT_LOADOUT');
  assert.equal(v2.loadout.restStyle, DEFAULT_LOADOUT.restStyle, 'retired restStyle falls back to DEFAULT_LOADOUT');
  assert.equal(v2.loadout.bridgeAccessory, DEFAULT_LOADOUT.bridgeAccessory);
  assert.equal(v2.loadout.cigaretteId, DEFAULT_LOADOUT.cigaretteId);
  assert.equal(v2.loadout.tipId, 'soft_spin', 'valid owned tipId preserved');
  assert.equal(v2.loadout.chalkId, 'master_green', 'valid owned chalkId preserved');

  // 3. Removing ANY variant key from ratings (not just 'cards') defaults cleanly via GAME_VARIANTS
  const partialRatings = JSON.parse(JSON.stringify(v2Raw)) as {
    stats: { ratings: { online: Record<string, unknown>; ai: Record<string, unknown> } };
  };
  delete partialRatings.stats.ratings.online.chase4;
  delete partialRatings.stats.ratings.ai.chase6;
  const migratedPartial = parseStoredProfile(partialRatings);
  assert.ok(migratedPartial !== null, 'missing arbitrary variant keys must default cleanly');
  assert.equal(migratedPartial.stats.ratings.online.chase4.rating, INITIAL_RATING);
  assert.equal(migratedPartial.stats.ratings.ai.chase6.rating, INITIAL_RATING);
});
