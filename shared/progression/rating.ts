import { NAME_MAX } from '../constants.ts';
import { createDefaultSportsmanship } from '../etiquette.ts';
import { MEME_USERNAMES } from '../memeNames.ts';
import type { ExamId } from '../modes.ts';
import { GAME_VARIANTS, getVariant } from '../variants.ts';
import type { GameVariant } from '../variants.ts';
import {
  DEFAULT_LOADOUT,
  INITIAL_CHIPS,
  INITIAL_RATING,
  INITIAL_RD,
  MIN_RATING,
  MIN_RD,
  PROFILE_SCHEMA_VERSION,
} from './types.ts';
import type {
  DailyCompletionRecord,
  DisciplineRating,
  ExamBestRecord,
  HandicapPlan,
  NormalizedUser,
  RandomUsernameOptions,
  RatingBook,
  UserEconomy,
  UserKey,
  UserProfile,
  UserStats,
} from './types.ts';

const UTF8_ENCODER = new TextEncoder();
const CONTROL_CHARS_GLOBAL = /[\u0000-\u001f\u007f]/g;

const RANDOM_USERNAME_MAX_ATTEMPTS = 16;

function defaultRandomUnit(): number {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    cryptoObj.getRandomValues(buf);
    return buf[0] / 0x100000000;
  }
  return Math.random();
}

export function normalizeUsername(raw: unknown): NormalizedUser | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(CONTROL_CHARS_GLOBAL, '').trim().replace(/\s+/g, ' ');
  const length = Array.from(cleaned).length;
  if (length === 0 || length > NAME_MAX) return null;
  return {
    username: cleaned,
    key: cleaned.toLowerCase() as UserKey,
  };
}

function collectExcludedKeys(exclude?: string | readonly string[]): Set<UserKey> {
  const excludedKeys = new Set<UserKey>();
  if (exclude === undefined) return excludedKeys;
  const items = typeof exclude === 'string' ? [exclude] : exclude;
  for (const raw of items) {
    const normalized = normalizeUsername(raw);
    if (normalized) excludedKeys.add(normalized.key);
  }
  return excludedKeys;
}

export function generateRandomUsername(options?: RandomUsernameOptions): string {
  const pool = MEME_USERNAMES;
  const len = pool.length;
  const rng = options?.rng ?? defaultRandomUnit;
  const excludedKeys = collectExcludedKeys(options?.exclude);

  let index = 0;
  for (let attempt = 0; attempt < RANDOM_USERNAME_MAX_ATTEMPTS; attempt++) {
    const raw = rng();
    const unit = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
    index = Math.min(len - 1, Math.floor(unit * len));
    const candidate = pool[index];
    if (excludedKeys.size === 0 || !excludedKeys.has(candidate.toLowerCase() as UserKey)) {
      return candidate;
    }
  }

  for (let offset = 1; offset < len; offset++) {
    const candidate = pool[(index + offset) % len];
    if (!excludedKeys.has(candidate.toLowerCase() as UserKey)) {
      return candidate;
    }
  }
  return pool[(index + 1) % len];
}

export function userKeyToFileSlug(key: UserKey): string {
  const bytes = UTF8_ENCODER.encode(key);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function createEmptyDisciplineRating(rating = INITIAL_RATING): DisciplineRating {
  return {
    rating,
    rd: INITIAL_RD,
    robustness: 0,
    wins: 0,
    losses: 0,
  };
}

export function createEmptyRatingBook(seedRating = INITIAL_RATING): RatingBook {
  const makeSide = (): Record<GameVariant, DisciplineRating> =>
    Object.fromEntries(
      GAME_VARIANTS.map((variant) => [variant, createEmptyDisciplineRating(seedRating)]),
    ) as Record<GameVariant, DisciplineRating>;
  return {
    online: makeSide(),
    ai: makeSide(),
  };
}


export function cloneRatingBook(book: RatingBook): RatingBook {
  const cloneSide = (side: Record<GameVariant, DisciplineRating>): Record<GameVariant, DisciplineRating> =>
    Object.fromEntries(
      GAME_VARIANTS.map((variant) => [variant, { ...side[variant] }]),
    ) as Record<GameVariant, DisciplineRating>;
  return {
    online: cloneSide(book.online),
    ai: cloneSide(book.ai),
  };
}

export function createDefaultEconomy(): UserEconomy {
  return {
    chips: INITIAL_CHIPS,
    lifetimeEarned: 0,
    lifetimeSpent: 0,
    orderOfMerit: 0,
    chalkCondition: 100,
    tipHealth: 100,
    ownedItems: [],
    trophies: [],
    examBest: {},
    ghostWinsById: {},
    dailyHistory: {},
    activeTour: null,
  };
}


export function cloneEconomy(economy: UserEconomy): UserEconomy {
  const examBest: Partial<Record<ExamId, ExamBestRecord>> = {};
  for (const [k, v] of Object.entries(economy.examBest)) {
    if (v) examBest[k as ExamId] = { ...v };
  }
  const dailyHistory: Record<string, DailyCompletionRecord> = {};
  for (const [k, v] of Object.entries(economy.dailyHistory)) {
    dailyHistory[k] = { ...v };
  }
  return {
    chips: economy.chips,
    lifetimeEarned: economy.lifetimeEarned,
    lifetimeSpent: economy.lifetimeSpent,
    orderOfMerit: economy.orderOfMerit,
    chalkCondition: economy.chalkCondition,
    tipHealth: economy.tipHealth,
    ownedItems: economy.ownedItems.slice(),
    trophies: economy.trophies.slice(),
    examBest,
    ghostWinsById: { ...economy.ghostWinsById },
    dailyHistory,
    activeTour: economy.activeTour ? { ...economy.activeTour } : null,
  };
}

function createEmptyStats(): UserStats {
  return {
    totalShots: 0,
    totalPots: 0,
    practiceShots: 0,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    framesWon: 0,
    framesLost: 0,
    aiWins: 0,
    aiLosses: 0,
    onlineWins: 0,
    onlineLosses: 0,
    proAiWins: 0,
    currentWinStreak: 0,
    bestWinStreak: 0,
    bestSnookerBreak: 0,
    bestPotStreak: 0,
    cleanFramesWon: 0,
    bigGolds: 0,
    smallGolds: 0,
    goldenBreaks: 0,
    centuries: 0,
    maximum147s: 0,
    totalClearances: 0,
    bankPots: 0,
    plantPots: 0,
    longPotsMade: 0,
    longPotAttempts: 0,
    thinCutPots: 0,
    kickEscapes: 0,
    snookersLaid: 0,
    snookersEscaped: 0,
    powerScrews: 0,
    respotBlackWins: 0,
    comebackSnookerWins: 0,
    freeBallPots: 0,
    safetyAttempts: 0,
    safetySuccesses: 0,
    tpaMade: 0,
    tpaErrors: 0,
    bestMatchTpa: 0,
    proTableWins: 0,
    ghostWins: 0,
    bestGhostStreak: 0,
    dailyClears: 0,
    tourTitles: 0,
    variantsPlayed: [],
    rating: INITIAL_RATING,
    ratings: createEmptyRatingBook(),
  };
}

export function createDefaultProfile(normalized: NormalizedUser, now: number = Date.now()): UserProfile {
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    key: normalized.key,
    username: normalized.username,
    createdAt: now,
    updatedAt: now,
    stats: createEmptyStats(),
    economy: createDefaultEconomy(),
    unlockedAchievements: {},
    achievementTiers: {},
    loadout: { ...DEFAULT_LOADOUT },
    sportsmanship: createDefaultSportsmanship(),
    recentRecordIds: [],
  };
}

export function computeEloDelta(
  playerRating: number,
  opponentRating: number,
  won: boolean,
  kFactor = 32,
): number {
  const expected = 1 / (1 + 10 ** ((opponentRating - playerRating) / 400));
  const raw = Math.round(kFactor * ((won ? 1 : 0) - expected));
  if (won) {
    return Math.max(8, raw);
  }
  const minAllowedDelta = Math.min(0, MIN_RATING - playerRating);
  const clamped = Math.max(minAllowedDelta, Math.min(0, raw));
  return clamped === 0 ? 0 : clamped;
}

export function computeRatingUpdate(
  current: DisciplineRating,
  opponentRating: number,
  won: boolean,
  isAi: boolean,
): { next: DisciplineRating; delta: number } {
  const expected = 1 / (1 + 10 ** ((opponentRating - current.rating) / 400));
  const k = Math.round(16 + (current.rd / INITIAL_RD) * 28);
  let delta = Math.round(k * ((won ? 1 : 0) - expected));

  if (won) {
    if (isAi) {
      if (expected >= 0.92) {
        delta = expected >= 0.96 ? 0 : Math.min(1, Math.max(0, delta));
      } else {
        delta = Math.max(1, delta);
      }
    } else {
      delta = Math.max(1, delta);
    }
  } else {
    const minAllowedDelta = Math.min(0, MIN_RATING - current.rating);
    delta = Math.max(minAllowedDelta, Math.min(0, delta));
    if (delta === 0) delta = 0;
  }

  const nextRating = Math.max(MIN_RATING, current.rating + delta);
  const nextRd = Math.max(MIN_RD, Math.round(current.rd * 0.92));

  return {
    next: {
      rating: nextRating,
      rd: nextRd,
      robustness: current.robustness + 1,
      wins: current.wins + (won ? 1 : 0),
      losses: current.losses + (won ? 0 : 1),
    },
    delta,
  };
}

export function computeHandicap(
  ratingA: number,
  ratingB: number,
  variant: GameVariant,
  baseBestOf: number,
): HandicapPlan {
  const diff = Math.round(ratingA - ratingB);
  const absDiff = Math.abs(diff);
  const baseTarget = Math.max(1, Math.floor(baseBestOf / 2) + 1);

  if (absDiff < 75) {
    return {
      enabled: false,
      variant,
      ratingDiff: diff,
      startingScores: [0, 0],
      raceTargets: [baseTarget, baseTarget],
      description: '双方等级分接近，采用平打无让分规则',
    };
  }

  if (variant === 'snooker') {
    const headStart = Math.min(49, Math.max(7, Math.round((absDiff / 100) * 14)));
    const startingScores: readonly [number, number] = diff > 0 ? [0, headStart] : [headStart, 0];
    return {
      enabled: true,
      variant,
      ratingDiff: diff,
      startingScores,
      raceTargets: [baseTarget, baseTarget],
      description:
        diff > 0
          ? `斯诺克让分：受让方（B）每局开局领先 +${headStart} 分`
          : `斯诺克让分：受让方（A）每局开局领先 +${headStart} 分`,
    };
  }

  if (getVariant(variant).family === 'eightBall') {
    const extraRacks = Math.min(3, Math.max(1, Math.floor(absDiff / 120)));
    const raceTargets: readonly [number, number] =
      diff > 0 ? [baseTarget + extraRacks, baseTarget] : [baseTarget, baseTarget + extraRacks];
    const label = variant === 'cards' ? '卡牌八球让局' : '中式八球让局';
    return {
      enabled: true,
      variant,
      ratingDiff: diff,
      startingScores: [0, 0],
      raceTargets,
      description:
        diff > 0
          ? `${label}：A 需抢 ${raceTargets[0]} 局，B 只需抢 ${raceTargets[1]} 局`
          : `${label}：A 只需抢 ${raceTargets[0]} 局，B 需抢 ${raceTargets[1]} 局`,
    };
  }

  const chaseHeadStart = Math.min(16, Math.max(2, Math.round((absDiff / 100) * 4)));
  const startingScores: readonly [number, number] = diff > 0 ? [0, chaseHeadStart] : [chaseHeadStart, 0];
  return {
    enabled: true,
    variant,
    ratingDiff: diff,
    startingScores,
    raceTargets: [baseTarget, baseTarget],
    description:
      diff > 0
        ? `追分让分：受让方（B）开局领先 +${chaseHeadStart} 追分`
        : `追分让分：受让方（A）开局领先 +${chaseHeadStart} 追分`,
  };
}
