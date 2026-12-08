import { DEFAULT_CIGARETTE_ID, isCigaretteBrandId } from '../cigarettes.ts';
import type { CigaretteBrandId } from '../cigarettes.ts';
import {
  DEFAULT_CUE_BAG,
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
} from '../equipment.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueBagSpec,
  CueTipId,
  RestStyleId,
} from '../equipment.ts';
import {
  ACHIEVEMENTS,
  BREAK_CUE_UNLOCKS,
  CHALK_UNLOCKS,
  CIGARETTE_UNLOCKS,
  CLOTH_UNLOCKS,
  CUE_STYLES,
  CUE_TIP_UNLOCKS,
  HAND_ACCESSORIES,
  HAND_GESTURES,
  REST_UNLOCKS,
  isCueStyleId,
  isHandAccessoryId,
  isHandGestureId,
} from './catalog.ts';
import { cloneEconomy, cloneRatingBook } from './rating.ts';
import {
  ACHIEVEMENT_TIER_RANK,
  DEFAULT_LOADOUT,
  PROFILE_SCHEMA_VERSION,
  SHOP_PRICES,
} from './types.ts';
import type {
  AchievementDef,
  AchievementId,
  AchievementStatus,
  AchievementTierName,
  AuthorizedSeatLoadout,
  CueStyleId,
  EquipmentUnlockDef,
  HandAccessoryId,
  HandGestureId,
  LoadoutPatchResult,
  NewlyUnlocked,
  SeatLoadoutRequest,
  UnlockItemStatus,
  UnlockSnapshot,
  UserEconomy,
  UserLoadout,
  UserProfile,
  UserStats,
} from './types.ts';

export function evaluateAchievementTier(
  def: AchievementDef,
  stats: UserStats,
  economy: UserEconomy,
): AchievementTierName {
  const val = Math.max(0, def.metric(stats, economy));
  if (def.singleTier) {
    return val >= def.tiers[0] ? 'gold' : 'none';
  }
  if (val >= def.tiers[2]) return 'gold';
  if (val >= def.tiers[1]) return 'silver';
  if (val >= def.tiers[0]) return 'bronze';
  return 'none';
}

export function maxTier(a: AchievementTierName, b: AchievementTierName): AchievementTierName {
  return ACHIEVEMENT_TIER_RANK[a] >= ACHIEVEMENT_TIER_RANK[b] ? a : b;
}

export function computeTierRewardDelta(
  def: AchievementDef,
  prevTier: AchievementTierName,
  nextTier: AchievementTierName,
): number {
  const prevRank = ACHIEVEMENT_TIER_RANK[prevTier];
  const nextRank = ACHIEVEMENT_TIER_RANK[nextTier];
  if (nextRank <= prevRank) return 0;
  let total = 0;
  for (let r = prevRank + 1; r <= nextRank; r++) {
    total += def.rewardChips[r - 1] ?? 0;
  }
  return total;
}

function evaluateEquipmentUnlocks<T extends string>(
  defs: readonly EquipmentUnlockDef<T>[],
  stats: UserStats,
  achievementCount: number,
  economy: UserEconomy,
): UnlockItemStatus<T>[] {
  return defs.map((def) => {
    const owned = def.shopKey !== undefined && economy.ownedItems.includes(def.shopKey);
    const shopPrice = def.shopKey !== undefined ? SHOP_PRICES[def.shopKey] : undefined;
    const progress = def.unlock.evaluate(stats, achievementCount, economy);
    const unlocked = owned || progress.unlocked;
    const item: UnlockItemStatus<T> = {
      id: def.id,
      unlocked,
      current: unlocked ? progress.target : progress.current,
      target: progress.target,
      description: def.unlock.description,
    };
    if (def.shopKey !== undefined) {
      item.shopKey = def.shopKey;
      item.shopPrice = shopPrice;
      item.owned = owned;
    }
    return item;
  });
}

export function computeUnlockSnapshot(profile: UserProfile): UnlockSnapshot {
  const achievements: AchievementStatus[] = ACHIEVEMENTS.map((def) => {
    const rawVal = Math.max(0, def.metric(profile.stats, profile.economy));
    const computedTier = evaluateAchievementTier(def, profile.stats, profile.economy);
    const recordedAt = profile.unlockedAchievements[def.id];
    const persisted = typeof recordedAt === 'number';
    const recordedTier = profile.achievementTiers[def.id] ?? (persisted ? (def.singleTier ? 'gold' : 'bronze') : 'none');
    const tier = maxTier(computedTier, recordedTier);
    const unlocked = tier !== 'none';

    let target: number;
    let current: number;
    if (tier === 'none') {
      target = def.tiers[0];
      current = Math.min(rawVal, target);
    } else if (tier === 'bronze' && !def.singleTier) {
      target = def.tiers[1];
      current = Math.min(Math.max(rawVal, def.tiers[0]), target);
    } else if (tier === 'silver' && !def.singleTier) {
      target = def.tiers[2];
      current = Math.min(Math.max(rawVal, def.tiers[1]), target);
    } else {
      target = def.tiers[2];
      current = target;
    }

    return {
      id: def.id,
      title: def.title,
      description: def.description,
      category: def.category,
      tier,
      tiers: def.tiers,
      unlocked,
      unlockedAt: persisted ? recordedAt : null,
      current,
      target,
    };
  });

  let unlockedAchievementCount = 0;
  for (const achievement of achievements) {
    if (achievement.unlocked) unlockedAchievementCount += 1;
  }

  const cues: UnlockItemStatus<CueStyleId>[] = CUE_STYLES.map((def) => {
    const progress = def.unlock.evaluate(profile.stats, unlockedAchievementCount, profile.economy);
    return {
      id: def.id,
      unlocked: progress.unlocked,
      current: progress.current,
      target: progress.target,
      description: def.unlock.description,
    };
  });

  const breakCues = evaluateEquipmentUnlocks(
    BREAK_CUE_UNLOCKS,
    profile.stats,
    unlockedAchievementCount,
    profile.economy,
  );
  const tips = evaluateEquipmentUnlocks(
    CUE_TIP_UNLOCKS,
    profile.stats,
    unlockedAchievementCount,
    profile.economy,
  );
  const chalks = evaluateEquipmentUnlocks(
    CHALK_UNLOCKS,
    profile.stats,
    unlockedAchievementCount,
    profile.economy,
  );
  const rests = evaluateEquipmentUnlocks(
    REST_UNLOCKS,
    profile.stats,
    unlockedAchievementCount,
    profile.economy,
  );
  const cloths = evaluateEquipmentUnlocks(
    CLOTH_UNLOCKS,
    profile.stats,
    unlockedAchievementCount,
    profile.economy,
  );

  const gestures: UnlockItemStatus<HandGestureId>[] = HAND_GESTURES.map((def) => {
    const progress = def.unlock.evaluate(profile.stats, unlockedAchievementCount, profile.economy);
    return {
      id: def.id,
      unlocked: progress.unlocked,
      current: progress.current,
      target: progress.target,
      description: def.unlock.description,
    };
  });

  const accessories: UnlockItemStatus<HandAccessoryId>[] = HAND_ACCESSORIES.map((def) => {
    const progress = def.unlock.evaluate(profile.stats, unlockedAchievementCount, profile.economy);
    return {
      id: def.id,
      unlocked: progress.unlocked,
      current: progress.current,
      target: progress.target,
      description: def.unlock.description,
    };
  });

  const cigarettes: UnlockItemStatus<CigaretteBrandId>[] = evaluateEquipmentUnlocks(
    CIGARETTE_UNLOCKS,
    profile.stats,
    unlockedAchievementCount,
    profile.economy,
  );

  return {
    cues,
    breakCues,
    tips,
    chalks,
    rests,
    cloths,
    gestures,
    accessories,
    cigarettes,
    achievements,
    unlockedAchievementCount,
    totalAchievementCount: ACHIEVEMENTS.length,
  };
}

export function isCueUnlocked(snapshot: UnlockSnapshot, id: CueStyleId): boolean {
  return snapshot.cues.some((item) => item.id === id && item.unlocked);
}

export function isBreakCueUnlocked(snapshot: UnlockSnapshot, id: BreakCueId): boolean {
  return snapshot.breakCues.some((item) => item.id === id && item.unlocked);
}

export function isCueTipUnlocked(snapshot: UnlockSnapshot, id: CueTipId): boolean {
  return snapshot.tips.some((item) => item.id === id && item.unlocked);
}

export function isChalkUnlocked(snapshot: UnlockSnapshot, id: ChalkBrandId): boolean {
  return snapshot.chalks.some((item) => item.id === id && item.unlocked);
}

export function isRestUnlocked(snapshot: UnlockSnapshot, id: RestStyleId): boolean {
  return snapshot.rests.some((item) => item.id === id && item.unlocked);
}

export function isClothUnlocked(snapshot: UnlockSnapshot, id: ClothStyleId): boolean {
  return snapshot.cloths.some((item) => item.id === id && item.unlocked);
}

export function isGestureUnlocked(snapshot: UnlockSnapshot, id: HandGestureId): boolean {
  return snapshot.gestures.some((item) => item.id === id && item.unlocked);
}

export function isAccessoryUnlocked(snapshot: UnlockSnapshot, id: HandAccessoryId): boolean {
  return snapshot.accessories.some((item) => item.id === id && item.unlocked);
}

export function isCigaretteUnlocked(snapshot: UnlockSnapshot, id: CigaretteBrandId): boolean {
  return snapshot.cigarettes.some((item) => item.id === id && item.unlocked);
}

export function emptyNewlyUnlocked(): NewlyUnlocked {
  return {
    achievements: [],
    cues: [],
    breakCues: [],
    tips: [],
    chalks: [],
    rests: [],
    cloths: [],
    gestures: [],
    accessories: [],
    trophies: [],
    chipsDelta: 0,
  };
}

function newlyUnlockedIds<T extends string>(
  before: readonly { id: T; unlocked: boolean }[],
  after: readonly { id: T; unlocked: boolean }[],
): T[] {
  const prev = new Set<T>();
  for (const item of before) {
    if (item.unlocked) prev.add(item.id);
  }
  const gained: T[] = [];
  for (const item of after) {
    if (item.unlocked && !prev.has(item.id)) gained.push(item.id);
  }
  return gained;
}

function newlyUpgradedAchievements(
  before: readonly AchievementStatus[],
  after: readonly AchievementStatus[],
): AchievementId[] {
  const prevTier = new Map<AchievementId, number>();
  for (const item of before) {
    prevTier.set(item.id, ACHIEVEMENT_TIER_RANK[item.tier]);
  }
  const gained: AchievementId[] = [];
  for (const item of after) {
    const oldRank = prevTier.get(item.id) ?? 0;
    if (ACHIEVEMENT_TIER_RANK[item.tier] > oldRank) {
      gained.push(item.id);
    }
  }
  return gained;
}

export function diffUnlockSnapshots(before: UnlockSnapshot, after: UnlockSnapshot): NewlyUnlocked {
  const cigarettes = newlyUnlockedIds(before.cigarettes, after.cigarettes);
  return {
    achievements: newlyUpgradedAchievements(before.achievements, after.achievements),
    cues: newlyUnlockedIds(before.cues, after.cues),
    breakCues: newlyUnlockedIds(before.breakCues, after.breakCues),
    tips: newlyUnlockedIds(before.tips, after.tips),
    chalks: newlyUnlockedIds(before.chalks, after.chalks),
    rests: newlyUnlockedIds(before.rests, after.rests),
    cloths: newlyUnlockedIds(before.cloths, after.cloths),
    gestures: newlyUnlockedIds(before.gestures, after.gestures),
    accessories: newlyUnlockedIds(before.accessories, after.accessories),
    ...(cigarettes.length > 0 ? { cigarettes } : {}),
    trophies: [],
    chipsDelta: 0,
  };
}

export function sanitizeLoadoutWithUnlocks(profile: UserProfile, unlocks: UnlockSnapshot): UserLoadout {
  return {
    cueStyle:
      isCueStyleId(profile.loadout.cueStyle) && isCueUnlocked(unlocks, profile.loadout.cueStyle)
        ? profile.loadout.cueStyle
        : DEFAULT_LOADOUT.cueStyle,
    breakCue:
      isBreakCueId(profile.loadout.breakCue) && isBreakCueUnlocked(unlocks, profile.loadout.breakCue)
        ? profile.loadout.breakCue
        : DEFAULT_LOADOUT.breakCue,
    tipId:
      isCueTipId(profile.loadout.tipId) && isCueTipUnlocked(unlocks, profile.loadout.tipId)
        ? profile.loadout.tipId
        : DEFAULT_LOADOUT.tipId,
    chalkId:
      isChalkBrandId(profile.loadout.chalkId) && isChalkUnlocked(unlocks, profile.loadout.chalkId)
        ? profile.loadout.chalkId
        : DEFAULT_LOADOUT.chalkId,
    restStyle:
      isRestStyleId(profile.loadout.restStyle) && isRestUnlocked(unlocks, profile.loadout.restStyle)
        ? profile.loadout.restStyle
        : DEFAULT_LOADOUT.restStyle,
    clothStyle:
      isClothStyleId(profile.loadout.clothStyle) && isClothUnlocked(unlocks, profile.loadout.clothStyle)
        ? profile.loadout.clothStyle
        : DEFAULT_LOADOUT.clothStyle,
    bridgeAccessory:
      isHandAccessoryId(profile.loadout.bridgeAccessory) &&
      isAccessoryUnlocked(unlocks, profile.loadout.bridgeAccessory)
        ? profile.loadout.bridgeAccessory
        : DEFAULT_LOADOUT.bridgeAccessory,
    handGesture:
      isHandGestureId(profile.loadout.handGesture) && isGestureUnlocked(unlocks, profile.loadout.handGesture)
        ? profile.loadout.handGesture
        : DEFAULT_LOADOUT.handGesture,
    cigaretteId:
      isCigaretteBrandId(profile.loadout.cigaretteId) &&
      isCigaretteUnlocked(unlocks, profile.loadout.cigaretteId)
        ? profile.loadout.cigaretteId
        : DEFAULT_LOADOUT.cigaretteId,
  };
}

export function sanitizeLoadout(profile: UserProfile): UserLoadout {
  return sanitizeLoadoutWithUnlocks(profile, computeUnlockSnapshot(profile));
}

/**
 * Resolves an online CueBagSpec against a player's unlocked inventory.
 * Unregistered/guest players only get starter DEFAULT_CUE_BAG; locked items
 * requested by registered players safely fall back to their authorized loadout.
 */
export function sanitizeCueBagForProfile(
  profile: UserProfile | null,
  requested: CueBagSpec,
): CueBagSpec {
  if (!profile) return { ...DEFAULT_CUE_BAG };
  const unlocks = computeUnlockSnapshot(profile);
  const safeLoadout = sanitizeLoadoutWithUnlocks(profile, unlocks);
  return {
    cueStyle:
      isCueStyleId(requested.cueStyle) && isCueUnlocked(unlocks, requested.cueStyle)
        ? requested.cueStyle
        : safeLoadout.cueStyle,
    breakCue:
      isBreakCueId(requested.breakCue) && isBreakCueUnlocked(unlocks, requested.breakCue)
        ? requested.breakCue
        : safeLoadout.breakCue,
    tipId:
      isCueTipId(requested.tipId) && isCueTipUnlocked(unlocks, requested.tipId)
        ? requested.tipId
        : safeLoadout.tipId,
    chalkId:
      isChalkBrandId(requested.chalkId) && isChalkUnlocked(unlocks, requested.chalkId)
        ? requested.chalkId
        : safeLoadout.chalkId,
  };
}

/**
 * Resolves an online cigarette brand against a player's unlocked inventory.
 * Unregistered/guest or unowned requests safely fall back to starter 'hongtashan'
 * or the player's own authorized cigarette loadout.
 */
export function sanitizeCigaretteForProfile(
  profile: UserProfile | null,
  requested?: CigaretteBrandId,
): CigaretteBrandId {
  if (!profile) return DEFAULT_CIGARETTE_ID;
  const unlocks = computeUnlockSnapshot(profile);
  const safeLoadout = sanitizeLoadoutWithUnlocks(profile, unlocks);
  if (isCigaretteBrandId(requested) && isCigaretteUnlocked(unlocks, requested)) {
    return requested;
  }
  return safeLoadout.cigaretteId ?? DEFAULT_CIGARETTE_ID;
}

/**
 * Unified server-side authorization for an online seat's cueBag, cueStyle, and cigaretteId.
 * Ensures every cosmetic/equipment field is checked against profile unlocks in one place and
 * keeps cueStyle synchronized with cueBag.cueStyle.
 */
export function sanitizeSeatLoadoutForProfile(
  profile: UserProfile | null,
  requested: SeatLoadoutRequest,
): AuthorizedSeatLoadout {
  if (!profile) {
    return {
      cueBag: { ...DEFAULT_CUE_BAG },
      cueStyle: DEFAULT_LOADOUT.cueStyle,
      cigaretteId: DEFAULT_CIGARETTE_ID,
    };
  }
  const unlocks = computeUnlockSnapshot(profile);
  const safeLoadout = sanitizeLoadoutWithUnlocks(profile, unlocks);

  const rawBag = requested.cueBag;
  const bagCueStyle: CueStyleId =
    rawBag && isCueStyleId(rawBag.cueStyle) && isCueUnlocked(unlocks, rawBag.cueStyle)
      ? rawBag.cueStyle
      : safeLoadout.cueStyle;

  const cueStyle: CueStyleId =
    requested.cueStyle !== undefined
      ? isCueStyleId(requested.cueStyle) && isCueUnlocked(unlocks, requested.cueStyle)
        ? requested.cueStyle
        : safeLoadout.cueStyle
      : bagCueStyle;

  const cueBag: CueBagSpec = {
    cueStyle,
    breakCue:
      rawBag && isBreakCueId(rawBag.breakCue) && isBreakCueUnlocked(unlocks, rawBag.breakCue)
        ? rawBag.breakCue
        : safeLoadout.breakCue,
    tipId:
      rawBag && isCueTipId(rawBag.tipId) && isCueTipUnlocked(unlocks, rawBag.tipId)
        ? rawBag.tipId
        : safeLoadout.tipId,
    chalkId:
      rawBag && isChalkBrandId(rawBag.chalkId) && isChalkUnlocked(unlocks, rawBag.chalkId)
        ? rawBag.chalkId
        : safeLoadout.chalkId,
  };

  const cigaretteId: CigaretteBrandId =
    isCigaretteBrandId(requested.cigaretteId) && isCigaretteUnlocked(unlocks, requested.cigaretteId)
      ? requested.cigaretteId
      : (safeLoadout.cigaretteId ?? DEFAULT_CIGARETTE_ID);

  return { cueBag, cueStyle, cigaretteId };
}

export function applyLoadoutPatch(
  profile: UserProfile,
  patch: Partial<UserLoadout>,
  now: number = Date.now(),
): LoadoutPatchResult {
  const unlocks = computeUnlockSnapshot(profile);

  if (patch.cueStyle !== undefined) {
    if (!isCueStyleId(patch.cueStyle)) return { ok: false, error: 'invalid', item: String(patch.cueStyle) };
    if (!isCueUnlocked(unlocks, patch.cueStyle)) return { ok: false, error: 'locked', item: patch.cueStyle };
  }
  if (patch.breakCue !== undefined) {
    if (!isBreakCueId(patch.breakCue)) return { ok: false, error: 'invalid', item: String(patch.breakCue) };
    if (!isBreakCueUnlocked(unlocks, patch.breakCue)) return { ok: false, error: 'locked', item: patch.breakCue };
  }
  if (patch.tipId !== undefined) {
    if (!isCueTipId(patch.tipId)) return { ok: false, error: 'invalid', item: String(patch.tipId) };
    if (!isCueTipUnlocked(unlocks, patch.tipId)) return { ok: false, error: 'locked', item: patch.tipId };
  }
  if (patch.chalkId !== undefined) {
    if (!isChalkBrandId(patch.chalkId)) return { ok: false, error: 'invalid', item: String(patch.chalkId) };
    if (!isChalkUnlocked(unlocks, patch.chalkId)) return { ok: false, error: 'locked', item: patch.chalkId };
  }
  if (patch.restStyle !== undefined) {
    if (!isRestStyleId(patch.restStyle)) return { ok: false, error: 'invalid', item: String(patch.restStyle) };
    if (!isRestUnlocked(unlocks, patch.restStyle)) return { ok: false, error: 'locked', item: patch.restStyle };
  }
  if (patch.clothStyle !== undefined) {
    if (!isClothStyleId(patch.clothStyle)) return { ok: false, error: 'invalid', item: String(patch.clothStyle) };
    if (!isClothUnlocked(unlocks, patch.clothStyle)) return { ok: false, error: 'locked', item: patch.clothStyle };
  }
  if (patch.bridgeAccessory !== undefined) {
    if (!isHandAccessoryId(patch.bridgeAccessory)) {
      return { ok: false, error: 'invalid', item: String(patch.bridgeAccessory) };
    }
    if (!isAccessoryUnlocked(unlocks, patch.bridgeAccessory)) {
      return { ok: false, error: 'locked', item: patch.bridgeAccessory };
    }
  }
  if (patch.handGesture !== undefined) {
    if (!isHandGestureId(patch.handGesture)) {
      return { ok: false, error: 'invalid', item: String(patch.handGesture) };
    }
    if (!isGestureUnlocked(unlocks, patch.handGesture)) {
      return { ok: false, error: 'locked', item: patch.handGesture };
    }
  }
  if (patch.cigaretteId !== undefined) {
    if (!isCigaretteBrandId(patch.cigaretteId)) {
      return { ok: false, error: 'invalid', item: String(patch.cigaretteId) };
    }
    if (!isCigaretteUnlocked(unlocks, patch.cigaretteId)) {
      return { ok: false, error: 'locked', item: patch.cigaretteId };
    }
  }

  const baseLoadout = sanitizeLoadoutWithUnlocks(profile, unlocks);
  const nextLoadout: UserLoadout = {
    cueStyle: patch.cueStyle ?? baseLoadout.cueStyle,
    breakCue: patch.breakCue ?? baseLoadout.breakCue,
    tipId: patch.tipId ?? baseLoadout.tipId,
    chalkId: patch.chalkId ?? baseLoadout.chalkId,
    restStyle: patch.restStyle ?? baseLoadout.restStyle,
    clothStyle: patch.clothStyle ?? baseLoadout.clothStyle,
    bridgeAccessory: patch.bridgeAccessory ?? baseLoadout.bridgeAccessory,
    handGesture: patch.handGesture ?? baseLoadout.handGesture,
    cigaretteId: patch.cigaretteId ?? baseLoadout.cigaretteId,
  };

  const nextProfile: UserProfile = {
    ...profile,
    schemaVersion: PROFILE_SCHEMA_VERSION,
    updatedAt: now,
    stats: {
      ...profile.stats,
      variantsPlayed: profile.stats.variantsPlayed.slice(),
      ratings: cloneRatingBook(profile.stats.ratings),
    },
    economy: cloneEconomy(profile.economy),
    unlockedAchievements: { ...profile.unlockedAchievements },
    achievementTiers: { ...profile.achievementTiers },
    loadout: nextLoadout,
    recentRecordIds: profile.recentRecordIds.slice(),
  };

  return { ok: true, profile: nextProfile, unlocks };
}
