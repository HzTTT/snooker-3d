import { DEFAULT_CIGARETTE_ID, isCigaretteBrandId } from '../cigarettes.ts';
import {
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
  isTableTierId,
} from '../equipment.ts';
import { isFlukeReason, parseSportsmanshipState } from '../etiquette.ts';
import {
  EXAM_GRADE_RANK,
  getDailyChallengeMeta,
  getExamDef,
  getGhostDef,
  getTourEvent,
  gradeDailyChallenge,
  gradeExamScore,
  isExamId,
  isGhostId,
  isTourEventId,
  isTrophyId,
} from '../modes.ts';
import type { ExamId, GhostId, TrophyId } from '../modes.ts';
import type { ShotTag } from '../telemetry.ts';
import { GAME_VARIANTS, isGameVariant } from '../variants.ts';
import type { GameVariant } from '../variants.ts';
import {
  ACHIEVEMENTS,
  LEGACY_ACHIEVEMENT_MAP,
  SHOT_TAG_SET,
  getAchievement,
  isAchievementId,
  isAchievementTierName,
  isAiTier,
  isCueStyleId,
  isEconomyTxAction,
  isExamGrade,
  isHandAccessoryId,
  isHandGestureId,
  isProgressMode,
} from './catalog.ts';
import {
  createDefaultEconomy,
  createEmptyRatingBook,
  normalizeUsername,
} from './rating.ts';
import {
  DEFAULT_LOADOUT,
  INITIAL_RATING,
  INITIAL_RD,
  MAX_RECENT_RECORD_IDS,
  MIN_RATING,
  MIN_RD,
  PROFILE_SCHEMA_VERSION,
  SHOP_PRICES,
} from './types.ts';
import type {
  AchievementId,
  AchievementTierName,
  ActiveTourEntry,
  ClientProgressEvent,
  ClientProgressParseResult,
  DailyCompletionRecord,
  DisciplineRating,
  ExamBestRecord,
  LeaderboardScope,
  LeaderboardVariant,
  MatchKind,
  NormalizedUser,
  ProgressEvent,
  RatingBook,
  UserEconomy,
  UserLoadout,
  UserProfile,
  UserStats,
} from './types.ts';
import { evaluateAchievementTier, maxTier, sanitizeLoadout } from './unlocks.ts';

const CONTROL_CHAR_ANY = /[\u0000-\u001f\u007f]/;
const RECORD_ID_MAX = 128;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegInt(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

function isSignedInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isValidRecordId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= RECORD_ID_MAX &&
    !CONTROL_CHAR_ANY.test(value)
  );
}

function isMatchKind(value: unknown): value is MatchKind {
  return value === 'ai' || value === 'online';
}

export function parseLeaderboardScope(raw: unknown): LeaderboardScope {
  if (raw === 'online' || raw === 'ai') return raw;
  return 'all';
}

export function parseLeaderboardVariant(raw: unknown): LeaderboardVariant {
  return isGameVariant(raw) ? raw : 'all';
}

export function parseLoginPayload(raw: unknown): NormalizedUser | null {
  if (!isRecord(raw)) return null;
  return normalizeUsername(raw.username);
}

export function parseRenamePayload(raw: unknown): NormalizedUser | null {
  if (!isRecord(raw)) return null;
  return normalizeUsername(raw.newUsername);
}

export function parseLoadoutPatch(raw: unknown): Partial<UserLoadout> | null {
  if (!isRecord(raw)) return null;
  const patch: Partial<UserLoadout> = {};
  let hasField = false;

  if (raw.cueStyle !== undefined) {
    if (!isCueStyleId(raw.cueStyle)) return null;
    patch.cueStyle = raw.cueStyle;
    hasField = true;
  }
  if (raw.breakCue !== undefined) {
    if (!isBreakCueId(raw.breakCue)) return null;
    patch.breakCue = raw.breakCue;
    hasField = true;
  }
  if (raw.tipId !== undefined) {
    if (!isCueTipId(raw.tipId)) return null;
    patch.tipId = raw.tipId;
    hasField = true;
  }
  if (raw.chalkId !== undefined) {
    if (!isChalkBrandId(raw.chalkId)) return null;
    patch.chalkId = raw.chalkId;
    hasField = true;
  }
  if (raw.restStyle !== undefined) {
    if (!isRestStyleId(raw.restStyle)) return null;
    patch.restStyle = raw.restStyle;
    hasField = true;
  }
  if (raw.clothStyle !== undefined) {
    if (!isClothStyleId(raw.clothStyle)) return null;
    patch.clothStyle = raw.clothStyle;
    hasField = true;
  }
  if (raw.bridgeAccessory !== undefined) {
    if (!isHandAccessoryId(raw.bridgeAccessory)) return null;
    patch.bridgeAccessory = raw.bridgeAccessory;
    hasField = true;
  }
  if (raw.handGesture !== undefined) {
    if (!isHandGestureId(raw.handGesture)) return null;
    patch.handGesture = raw.handGesture;
    hasField = true;
  }
  if (raw.cigaretteId !== undefined) {
    if (!isCigaretteBrandId(raw.cigaretteId)) return null;
    patch.cigaretteId = raw.cigaretteId;
    hasField = true;
  }

  return hasField ? patch : null;
}

function parseOptionalBool(value: unknown): boolean | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === 'boolean' ? value : null;
}

export function parseProgressEvent(raw: unknown): ProgressEvent | null {
  if (!isRecord(raw)) return null;
  if (!isValidRecordId(raw.recordId)) return null;
  if (!isGameVariant(raw.variant)) return null;

  if (raw.kind === 'shot') {
    if (!isProgressMode(raw.mode)) return null;
    if (!isNonNegInt(raw.pots, 100)) return null;
    if (!isNonNegInt(raw.snookerBreak, 200)) return null;
    if (!isNonNegInt(raw.potStreak, 100)) return null;

    const event: Extract<ProgressEvent, { kind: 'shot' }> = {
      kind: 'shot',
      recordId: raw.recordId,
      variant: raw.variant,
      mode: raw.mode,
      pots: raw.pots,
      snookerBreak: raw.snookerBreak,
      potStreak: raw.potStreak,
    };

    const boolFields = [
      'bigGold',
      'smallGold',
      'goldenBreak',
      'respotBlackWin',
      'totalClearance',
      'comebackSnookers',
      'longPotAttempt',
      'longPotMade',
      'safetyAttempt',
      'safetySuccess',
    ] as const;
    for (const field of boolFields) {
      const parsed = parseOptionalBool(raw[field]);
      if (parsed === null) return null;
      if (parsed !== undefined) event[field] = parsed;
    }

    if (raw.tags !== undefined) {
      if (!Array.isArray(raw.tags) || raw.tags.length > 24) return null;
      const tags: ShotTag[] = [];
      for (const t of raw.tags) {
        if (typeof t !== 'string' || !SHOT_TAG_SET.has(t)) return null;
        tags.push(t as ShotTag);
      }
      event.tags = tags;
    }
    if (raw.tpaMade !== undefined) {
      if (!isNonNegInt(raw.tpaMade, 100)) return null;
      event.tpaMade = raw.tpaMade;
    }
    if (raw.tpaErrors !== undefined) {
      if (!isNonNegInt(raw.tpaErrors, 100)) return null;
      event.tpaErrors = raw.tpaErrors;
    }
    return event;
  }

  if (raw.kind === 'frame') {
    if (!isMatchKind(raw.mode) && raw.mode !== 'tour') return null;
    if (typeof raw.won !== 'boolean' || typeof raw.cleanFrame !== 'boolean') return null;
    const event: Extract<ProgressEvent, { kind: 'frame' }> = {
      kind: 'frame',
      recordId: raw.recordId,
      variant: raw.variant,
      mode: raw.mode,
      won: raw.won,
      cleanFrame: raw.cleanFrame,
    };
    const boolFields = [
      'bigGold',
      'smallGold',
      'goldenBreak',
      'respotBlackWin',
      'totalClearance',
      'comebackSnookers',
    ] as const;
    for (const field of boolFields) {
      const parsed = parseOptionalBool(raw[field]);
      if (parsed === null) return null;
      if (parsed !== undefined) event[field] = parsed;
    }
    if (raw.chaseDelta !== undefined) {
      if (!isSignedInt(raw.chaseDelta, -500, 500)) return null;
      event.chaseDelta = raw.chaseDelta;
    }
    return event;
  }

  if (raw.kind === 'match') {
    if (!isMatchKind(raw.mode)) return null;
    if (typeof raw.won !== 'boolean') return null;
    const event: Extract<ProgressEvent, { kind: 'match' }> = {
      kind: 'match',
      recordId: raw.recordId,
      variant: raw.variant,
      mode: raw.mode,
      won: raw.won,
    };

    if (raw.opponentRating !== undefined) {
      if (
        typeof raw.opponentRating !== 'number' ||
        !Number.isFinite(raw.opponentRating) ||
        raw.opponentRating < 100 ||
        raw.opponentRating > 5000
      ) {
        return null;
      }
      event.opponentRating = raw.opponentRating;
    }
    if (raw.aiDifficulty !== undefined) {
      if (!isAiTier(raw.aiDifficulty)) return null;
      event.aiDifficulty = raw.aiDifficulty;
    }
    if (raw.tableTier !== undefined) {
      if (!isTableTierId(raw.tableTier)) return null;
      event.tableTier = raw.tableTier;
    }
    if (raw.framesWon !== undefined) {
      if (!isNonNegInt(raw.framesWon, 50)) return null;
      event.framesWon = raw.framesWon;
    }
    if (raw.framesLost !== undefined) {
      if (!isNonNegInt(raw.framesLost, 50)) return null;
      event.framesLost = raw.framesLost;
    }
    if (raw.bestSnookerBreak !== undefined) {
      if (!isNonNegInt(raw.bestSnookerBreak, 200)) return null;
      event.bestSnookerBreak = raw.bestSnookerBreak;
    }
    if (raw.bestPotStreak !== undefined) {
      if (!isNonNegInt(raw.bestPotStreak, 100)) return null;
      event.bestPotStreak = raw.bestPotStreak;
    }
    if (raw.totalPots !== undefined) {
      if (!isNonNegInt(raw.totalPots, 1000)) return null;
      event.totalPots = raw.totalPots;
    }
    if (raw.totalShots !== undefined) {
      if (!isNonNegInt(raw.totalShots, 5000)) return null;
      event.totalShots = raw.totalShots;
    }
    if (raw.cleanFramesWon !== undefined) {
      if (!isNonNegInt(raw.cleanFramesWon, 50)) return null;
      event.cleanFramesWon = raw.cleanFramesWon;
    }
    if (raw.bigGolds !== undefined) {
      if (!isNonNegInt(raw.bigGolds, 50)) return null;
      event.bigGolds = raw.bigGolds;
    }
    if (raw.smallGolds !== undefined) {
      if (!isNonNegInt(raw.smallGolds, 50)) return null;
      event.smallGolds = raw.smallGolds;
    }
    if (raw.goldenBreaks !== undefined) {
      if (!isNonNegInt(raw.goldenBreaks, 50)) return null;
      event.goldenBreaks = raw.goldenBreaks;
    }
    if (raw.matchTpa !== undefined) {
      if (typeof raw.matchTpa !== 'number' || !Number.isFinite(raw.matchTpa) || raw.matchTpa < 0 || raw.matchTpa > 1000) {
        return null;
      }
      event.matchTpa = raw.matchTpa;
    }
    if (raw.chaseDelta !== undefined) {
      if (!isSignedInt(raw.chaseDelta, -5000, 5000)) return null;
      event.chaseDelta = raw.chaseDelta;
    }
    if (raw.prizeChips !== undefined) {
      if (!isNonNegInt(raw.prizeChips, 0)) return null;
      event.prizeChips = raw.prizeChips;
    }
    if (raw.hadFlukeSnub !== undefined) {
      if (typeof raw.hadFlukeSnub !== 'boolean') return null;
      event.hadFlukeSnub = raw.hadFlukeSnub;
    }
    return event;
  }

  if (raw.kind === 'exam') {
    if (!isExamId(raw.examId)) return null;
    if (!isNonNegInt(raw.score, 100)) return null;
    if (!isExamGrade(raw.grade)) return null;
    const def = getExamDef(raw.examId);
    if (raw.variant !== def.variant) return null;
    if (raw.grade !== gradeExamScore(raw.examId, raw.score)) return null;
    return {
      kind: 'exam',
      recordId: raw.recordId,
      variant: raw.variant,
      examId: raw.examId,
      score: raw.score,
      grade: raw.grade,
    };
  }

  if (raw.kind === 'ghost') {
    if (!isGhostId(raw.ghostId)) return null;
    if (raw.variant !== getGhostDef(raw.ghostId).variant) return null;
    if (typeof raw.won !== 'boolean') return null;
    if (!isNonNegInt(raw.playerRacks, 100)) return null;
    if (!isNonNegInt(raw.ghostRacks, 100)) return null;
    if (!isNonNegInt(raw.bestStreak, 100)) return null;
    const event: Extract<ProgressEvent, { kind: 'ghost' }> = {
      kind: 'ghost',
      recordId: raw.recordId,
      variant: raw.variant,
      ghostId: raw.ghostId,
      won: raw.won,
      playerRacks: raw.playerRacks,
      ghostRacks: raw.ghostRacks,
      bestStreak: raw.bestStreak,
    };
    if (raw.tableTier !== undefined) {
      if (!isTableTierId(raw.tableTier)) return null;
      event.tableTier = raw.tableTier;
    }
    return event;
  }

  if (raw.kind === 'daily') {
    if (typeof raw.dateKey !== 'string' || !DATE_KEY_RE.test(raw.dateKey)) return null;
    if (!isNonNegInt(raw.shotsTaken, 500)) return null;
    if (!isExamGrade(raw.grade)) return null;
    if (typeof raw.cleared !== 'boolean') return null;
    const meta = getDailyChallengeMeta(raw.dateKey);
    if (raw.variant !== meta.variant) return null;
    if (!raw.cleared) {
      if (raw.grade !== 'none') return null;
    } else {
      const bestPossible = gradeDailyChallenge(raw.shotsTaken, meta.parShots, true, false);
      if (EXAM_GRADE_RANK[raw.grade] > EXAM_GRADE_RANK[bestPossible]) return null;
    }
    const event: Extract<ProgressEvent, { kind: 'daily' }> = {
      kind: 'daily',
      recordId: raw.recordId,
      variant: raw.variant,
      dateKey: raw.dateKey,
      shotsTaken: raw.shotsTaken,
      grade: raw.grade,
      cleared: raw.cleared,
    };
    if (raw.rewardChips !== undefined) {
      if (!isNonNegInt(raw.rewardChips, meta.rewardChips)) return null;
      if (!raw.cleared && raw.rewardChips > 0) return null;
      if (raw.cleared && raw.rewardChips !== meta.rewardChips) return null;
      event.rewardChips = raw.rewardChips;
    }
    return event;
  }

  if (raw.kind === 'tour_match') {
    if (!isTourEventId(raw.eventId)) return null;
    if (raw.round !== 0 && raw.round !== 1 && raw.round !== 2) return null;
    if (typeof raw.won !== 'boolean') return null;
    const ev = getTourEvent(raw.eventId);
    if (raw.variant !== ev.variant) return null;
    const event: Extract<ProgressEvent, { kind: 'tour_match' }> = {
      kind: 'tour_match',
      recordId: raw.recordId,
      variant: raw.variant,
      eventId: raw.eventId,
      round: raw.round,
      won: raw.won,
    };
    if (raw.wonTitle !== undefined) {
      if (typeof raw.wonTitle !== 'boolean') return null;
      if (raw.wonTitle && (!raw.won || raw.round !== 2)) return null;
      event.wonTitle = raw.wonTitle;
    }
    if (raw.opponentRating !== undefined) {
      if (
        typeof raw.opponentRating !== 'number' ||
        !Number.isFinite(raw.opponentRating) ||
        raw.opponentRating < 100 ||
        raw.opponentRating > 5000
      ) {
        return null;
      }
      event.opponentRating = raw.opponentRating;
    }
    if (raw.aiDifficulty !== undefined) {
      if (!isAiTier(raw.aiDifficulty)) return null;
      event.aiDifficulty = raw.aiDifficulty;
    }
    if (raw.tableTier !== undefined) {
      if (!isTableTierId(raw.tableTier)) return null;
      event.tableTier = raw.tableTier;
    }
    if (raw.prizeChips !== undefined) {
      const expectedPrize = raw.won ? ev.roundPrizes[raw.round] : 0;
      if (!isNonNegInt(raw.prizeChips, expectedPrize) || raw.prizeChips !== expectedPrize) return null;
      event.prizeChips = raw.prizeChips;
    }
    if (raw.meritGain !== undefined) {
      const expectedMerit = raw.won ? ev.roundMerit[raw.round] : 0;
      if (!isNonNegInt(raw.meritGain, expectedMerit) || raw.meritGain !== expectedMerit) return null;
      event.meritGain = raw.meritGain;
    }
    if (raw.trophyId !== undefined && raw.trophyId !== null) {
      if (!isTrophyId(raw.trophyId)) return null;
      if (!raw.won || raw.round !== 2 || raw.trophyId !== ev.trophyId) return null;
      event.trophyId = raw.trophyId;
    }
    if (raw.hadFlukeSnub !== undefined) {
      if (typeof raw.hadFlukeSnub !== 'boolean') return null;
      event.hadFlukeSnub = raw.hadFlukeSnub;
    }
    return event;
  }

  if (raw.kind === 'etiquette') {
    if (!isMatchKind(raw.mode) && raw.mode !== 'tour') return null;
    if (raw.outcome !== 'acknowledged' && raw.outcome !== 'snubbed') return null;
    if (!isFlukeReason(raw.reason)) return null;
    return {
      kind: 'etiquette',
      recordId: raw.recordId,
      variant: raw.variant,
      mode: raw.mode,
      outcome: raw.outcome,
      reason: raw.reason,
    };
  }

  if (raw.kind === 'economy_tx') {
    if (!isEconomyTxAction(raw.action)) return null;
    const event: Extract<ProgressEvent, { kind: 'economy_tx' }> = {
      kind: 'economy_tx',
      recordId: raw.recordId,
      variant: raw.variant,
      action: raw.action,
    };
    if (raw.action === 'buy_item') {
      if (typeof raw.itemKey !== 'string' || !(raw.itemKey in SHOP_PRICES)) return null;
      if (raw.amount !== undefined) return null;
      event.itemKey = raw.itemKey;
    } else if (raw.action === 'tour_buy_in') {
      if (!isTourEventId(raw.eventId)) return null;
      const ev = getTourEvent(raw.eventId);
      if (raw.amount !== undefined && raw.amount !== ev.buyIn) return null;
      event.eventId = raw.eventId;
    } else {
      if (raw.amount !== undefined) return null;
      if (raw.itemKey !== undefined) {
        if (typeof raw.itemKey !== 'string' || !(raw.itemKey in SHOP_PRICES)) return null;
        event.itemKey = raw.itemKey;
      }
      if (raw.eventId !== undefined) {
        if (!isTourEventId(raw.eventId)) return null;
        event.eventId = raw.eventId;
      }
    }
    return event;
  }

  return null;
}

export function isOnlineProgressEvent(event: ProgressEvent): boolean {
  return 'mode' in event && event.mode === 'online';
}

export function parseClientProgressEventResult(raw: unknown): ClientProgressParseResult {
  const parsed = parseProgressEvent(raw);
  if (!parsed) {
    return { ok: false, reason: 'invalid_progress_event' };
  }
  if (isOnlineProgressEvent(parsed)) {
    return { ok: false, reason: 'online_progress_server_authoritative' };
  }
  return { ok: true, event: parsed as ClientProgressEvent };
}

export function parseClientProgressEvent(raw: unknown): ClientProgressEvent | null {
  const parsed = parseClientProgressEventResult(raw);
  return parsed.ok ? parsed.event : null;
}

const STAT_MAX = 10_000_000;

function parseOptionalNonNegInt(value: unknown, max: number, fallback = 0): number | null {
  if (value === undefined) return fallback;
  return isNonNegInt(value, max) ? value : null;
}

function parseDisciplineRating(raw: unknown): DisciplineRating | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.rating !== 'number' ||
    !Number.isInteger(raw.rating) ||
    raw.rating < MIN_RATING ||
    raw.rating > 10_000 ||
    typeof raw.rd !== 'number' ||
    !Number.isInteger(raw.rd) ||
    raw.rd < MIN_RD ||
    raw.rd > 500 ||
    !isNonNegInt(raw.robustness, STAT_MAX) ||
    !isNonNegInt(raw.wins, STAT_MAX) ||
    !isNonNegInt(raw.losses, STAT_MAX)
  ) {
    return null;
  }
  return {
    rating: raw.rating,
    rd: raw.rd,
    robustness: raw.robustness,
    wins: raw.wins,
    losses: raw.losses,
  };
}

function parseRatingBook(raw: unknown): RatingBook | null {
  if (!isRecord(raw) || !isRecord(raw.online) || !isRecord(raw.ai)) return null;
  const book = createEmptyRatingBook();
  for (const v of GAME_VARIANTS) {
    const rawOn = raw.online[v];
    const rawAi = raw.ai[v];
    if (rawOn !== undefined) {
      const on = parseDisciplineRating(rawOn);
      if (!on) return null;
      book.online[v] = on;
    }
    if (rawAi !== undefined) {
      const ai = parseDisciplineRating(rawAi);
      if (!ai) return null;
      book.ai[v] = ai;
    }
  }
  return book;
}

function seedRatingBookFromV1(
  rating: number,
  variantsPlayed: readonly GameVariant[],
  onlineWins: number,
  onlineLosses: number,
  aiWins: number,
  aiLosses: number,
): RatingBook {
  const book = createEmptyRatingBook(INITIAL_RATING);
  const primaryVariant: GameVariant = variantsPlayed[0] ?? 'snooker';
  const onlineMatches = onlineWins + onlineLosses;
  if (onlineMatches > 0) {
    book.online[primaryVariant] = {
      rating,
      rd: Math.max(MIN_RD, Math.round(INITIAL_RD * 0.92 ** onlineMatches)),
      robustness: onlineMatches,
      wins: onlineWins,
      losses: onlineLosses,
    };
  }
  const aiMatches = aiWins + aiLosses;
  if (aiMatches > 0) {
    book.ai[primaryVariant] = {
      rating,
      rd: Math.max(MIN_RD, Math.round(INITIAL_RD * 0.92 ** aiMatches)),
      robustness: aiMatches,
      wins: aiWins,
      losses: aiLosses,
    };
  }
  return book;
}

function parseStoredEconomy(raw: unknown): UserEconomy | null {
  if (raw === undefined) return createDefaultEconomy();
  if (!isRecord(raw)) return null;

  if (
    !isNonNegInt(raw.chips, STAT_MAX) ||
    !isNonNegInt(raw.lifetimeEarned, STAT_MAX) ||
    !isNonNegInt(raw.lifetimeSpent, STAT_MAX) ||
    !isNonNegInt(raw.orderOfMerit, STAT_MAX) ||
    !isNonNegInt(raw.chalkCondition, 100) ||
    !isNonNegInt(raw.tipHealth, 100)
  ) {
    return null;
  }

  if (!Array.isArray(raw.ownedItems)) return null;
  const ownedItems: string[] = [];
  for (const item of raw.ownedItems) {
    if (typeof item !== 'string' || !(item in SHOP_PRICES)) return null;
    if (!ownedItems.includes(item)) ownedItems.push(item);
  }

  if (!Array.isArray(raw.trophies)) return null;
  const trophies: TrophyId[] = [];
  for (const t of raw.trophies) {
    if (!isTrophyId(t)) return null;
    if (!trophies.includes(t)) trophies.push(t);
  }

  if (!isRecord(raw.examBest)) return null;
  const examBest: Partial<Record<ExamId, ExamBestRecord>> = {};
  for (const [k, v] of Object.entries(raw.examBest)) {
    if (v === undefined) continue;
    if (!isExamId(k) || !isRecord(v)) return null;
    if (
      !isNonNegInt(v.bestScore, 100) ||
      !isExamGrade(v.bestGrade) ||
      !isNonNegInt(v.attempts, STAT_MAX) ||
      typeof v.updatedAt !== 'number' ||
      !Number.isFinite(v.updatedAt) ||
      v.updatedAt < 0
    ) {
      return null;
    }
    examBest[k] = {
      bestScore: v.bestScore,
      bestGrade: v.bestGrade,
      attempts: v.attempts,
      updatedAt: v.updatedAt,
    };
  }

  if (!isRecord(raw.ghostWinsById)) return null;
  const ghostWinsById: Partial<Record<GhostId, number>> = {};
  for (const [k, v] of Object.entries(raw.ghostWinsById)) {
    if (v === undefined) continue;
    if (!isGhostId(k) || !isNonNegInt(v, STAT_MAX)) return null;
    ghostWinsById[k] = v;
  }

  if (!isRecord(raw.dailyHistory)) return null;
  const dailyHistory: Record<string, DailyCompletionRecord> = {};
  for (const [k, v] of Object.entries(raw.dailyHistory)) {
    if (v === undefined) continue;
    if (!DATE_KEY_RE.test(k) || !isRecord(v)) return null;
    if (
      !isNonNegInt(v.shotsTaken, 500) ||
      !isExamGrade(v.grade) ||
      typeof v.cleared !== 'boolean' ||
      typeof v.completedAt !== 'number' ||
      !Number.isFinite(v.completedAt) ||
      v.completedAt < 0
    ) {
      return null;
    }
    dailyHistory[k] = {
      shotsTaken: v.shotsTaken,
      grade: v.grade,
      cleared: v.cleared,
      completedAt: v.completedAt,
    };
  }

  let activeTour: ActiveTourEntry | null = null;
  if (raw.activeTour !== undefined && raw.activeTour !== null) {
    if (!isRecord(raw.activeTour)) return null;
    if (
      !isTourEventId(raw.activeTour.eventId) ||
      (raw.activeTour.nextRound !== 0 && raw.activeTour.nextRound !== 1 && raw.activeTour.nextRound !== 2) ||
      typeof raw.activeTour.enteredAt !== 'number' ||
      !Number.isFinite(raw.activeTour.enteredAt) ||
      raw.activeTour.enteredAt < 0
    ) {
      return null;
    }
    activeTour = {
      eventId: raw.activeTour.eventId,
      nextRound: raw.activeTour.nextRound,
      enteredAt: raw.activeTour.enteredAt,
    };
  }

  return {
    chips: raw.chips,
    lifetimeEarned: raw.lifetimeEarned,
    lifetimeSpent: raw.lifetimeSpent,
    orderOfMerit: raw.orderOfMerit,
    chalkCondition: raw.chalkCondition,
    tipHealth: raw.tipHealth,
    ownedItems,
    trophies,
    examBest,
    ghostWinsById,
    dailyHistory,
    activeTour,
  };
}

export function parseStoredProfile(raw: unknown): UserProfile | null {
  if (!isRecord(raw)) return null;
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1 && raw.schemaVersion !== PROFILE_SCHEMA_VERSION) {
    return null;
  }

  const normalized = normalizeUsername(raw.username);
  if (!normalized) return null;
  if (raw.key !== normalized.key) return null;

  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt) || raw.createdAt < 0) return null;
  if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt) || raw.updatedAt < 0) return null;

  if (!isRecord(raw.stats)) return null;
  const s = raw.stats;
  if (
    !isNonNegInt(s.totalShots, STAT_MAX) ||
    !isNonNegInt(s.totalPots, STAT_MAX) ||
    !isNonNegInt(s.matchesPlayed, STAT_MAX) ||
    !isNonNegInt(s.wins, STAT_MAX) ||
    !isNonNegInt(s.losses, STAT_MAX) ||
    !isNonNegInt(s.framesWon, STAT_MAX) ||
    !isNonNegInt(s.framesLost, STAT_MAX) ||
    !isNonNegInt(s.aiWins, STAT_MAX) ||
    !isNonNegInt(s.aiLosses, STAT_MAX) ||
    !isNonNegInt(s.onlineWins, STAT_MAX) ||
    !isNonNegInt(s.onlineLosses, STAT_MAX) ||
    !isNonNegInt(s.proAiWins, STAT_MAX) ||
    !isNonNegInt(s.currentWinStreak, STAT_MAX) ||
    !isNonNegInt(s.bestWinStreak, STAT_MAX) ||
    !isNonNegInt(s.bestSnookerBreak, 1000) ||
    !isNonNegInt(s.bestPotStreak, 1000) ||
    !isNonNegInt(s.cleanFramesWon, STAT_MAX) ||
    !isNonNegInt(s.bigGolds, STAT_MAX) ||
    typeof s.rating !== 'number' ||
    !Number.isInteger(s.rating) ||
    s.rating < MIN_RATING ||
    s.rating > 10_000
  ) {
    return null;
  }

  if (!Array.isArray(s.variantsPlayed) || s.variantsPlayed.length > GAME_VARIANTS.length) return null;
  const variantsPlayed: GameVariant[] = [];
  for (const variant of s.variantsPlayed) {
    if (!isGameVariant(variant)) return null;
    if (!variantsPlayed.includes(variant)) variantsPlayed.push(variant);
  }

  const practiceShots = parseOptionalNonNegInt(s.practiceShots, STAT_MAX);
  const smallGolds = parseOptionalNonNegInt(s.smallGolds, STAT_MAX);
  const goldenBreaks = parseOptionalNonNegInt(s.goldenBreaks, STAT_MAX);
  const centuries = parseOptionalNonNegInt(s.centuries, STAT_MAX);
  const maximum147s = parseOptionalNonNegInt(s.maximum147s, STAT_MAX);
  const totalClearances = parseOptionalNonNegInt(s.totalClearances, STAT_MAX);
  const bankPots = parseOptionalNonNegInt(s.bankPots, STAT_MAX);
  const plantPots = parseOptionalNonNegInt(s.plantPots, STAT_MAX);
  const longPotsMade = parseOptionalNonNegInt(s.longPotsMade, STAT_MAX);
  const longPotAttempts = parseOptionalNonNegInt(s.longPotAttempts, STAT_MAX);
  const thinCutPots = parseOptionalNonNegInt(s.thinCutPots, STAT_MAX);
  const kickEscapes = parseOptionalNonNegInt(s.kickEscapes, STAT_MAX);
  const snookersLaid = parseOptionalNonNegInt(s.snookersLaid, STAT_MAX);
  const snookersEscaped = parseOptionalNonNegInt(s.snookersEscaped, STAT_MAX);
  const powerScrews = parseOptionalNonNegInt(s.powerScrews, STAT_MAX);
  const respotBlackWins = parseOptionalNonNegInt(s.respotBlackWins, STAT_MAX);
  const comebackSnookerWins = parseOptionalNonNegInt(s.comebackSnookerWins, STAT_MAX);
  const freeBallPots = parseOptionalNonNegInt(s.freeBallPots, STAT_MAX);
  const safetyAttempts = parseOptionalNonNegInt(s.safetyAttempts, STAT_MAX);
  const safetySuccesses = parseOptionalNonNegInt(s.safetySuccesses, STAT_MAX);
  const tpaMade = parseOptionalNonNegInt(s.tpaMade, STAT_MAX);
  const tpaErrors = parseOptionalNonNegInt(s.tpaErrors, STAT_MAX);
  const bestMatchTpa = parseOptionalNonNegInt(s.bestMatchTpa, 1000);
  const proTableWins = parseOptionalNonNegInt(s.proTableWins, STAT_MAX);
  const ghostWins = parseOptionalNonNegInt(s.ghostWins, STAT_MAX);
  const bestGhostStreak = parseOptionalNonNegInt(s.bestGhostStreak, STAT_MAX);
  const dailyClears = parseOptionalNonNegInt(s.dailyClears, STAT_MAX);
  const tourTitles = parseOptionalNonNegInt(s.tourTitles, STAT_MAX);

  if (
    practiceShots === null ||
    smallGolds === null ||
    goldenBreaks === null ||
    centuries === null ||
    maximum147s === null ||
    totalClearances === null ||
    bankPots === null ||
    plantPots === null ||
    longPotsMade === null ||
    longPotAttempts === null ||
    thinCutPots === null ||
    kickEscapes === null ||
    snookersLaid === null ||
    snookersEscaped === null ||
    powerScrews === null ||
    respotBlackWins === null ||
    comebackSnookerWins === null ||
    freeBallPots === null ||
    safetyAttempts === null ||
    safetySuccesses === null ||
    tpaMade === null ||
    tpaErrors === null ||
    bestMatchTpa === null ||
    proTableWins === null ||
    ghostWins === null ||
    bestGhostStreak === null ||
    dailyClears === null ||
    tourTitles === null
  ) {
    return null;
  }

  const ratings =
    s.ratings !== undefined
      ? parseRatingBook(s.ratings)
      : seedRatingBookFromV1(s.rating, variantsPlayed, s.onlineWins, s.onlineLosses, s.aiWins, s.aiLosses);
  if (!ratings) return null;

  const economy = parseStoredEconomy(raw.economy);
  if (!economy) return null;

  if (!isRecord(raw.unlockedAchievements)) return null;
  const unlockedAchievements: Partial<Record<AchievementId, number>> = {};
  const achievementTiers: Partial<Record<AchievementId, AchievementTierName>> = {};

  for (const [id, ts] of Object.entries(raw.unlockedAchievements)) {
    if (ts === undefined) continue;
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) return null;

    if (isAchievementId(id)) {
      const existing = unlockedAchievements[id];
      unlockedAchievements[id] = existing !== undefined ? Math.min(existing, ts) : ts;
      const def = getAchievement(id);
      const baseTier: AchievementTierName = def.singleTier ? 'gold' : 'bronze';
      achievementTiers[id] = maxTier(achievementTiers[id] ?? 'none', baseTier);
    } else if (id in LEGACY_ACHIEVEMENT_MAP) {
      const mapped = LEGACY_ACHIEVEMENT_MAP[id];
      if (mapped.targetId) {
        const existing = unlockedAchievements[mapped.targetId];
        unlockedAchievements[mapped.targetId] = existing !== undefined ? Math.min(existing, ts) : ts;
        if (mapped.minTier) {
          achievementTiers[mapped.targetId] = maxTier(achievementTiers[mapped.targetId] ?? 'none', mapped.minTier);
        }
      }
    } else {
      return null;
    }
  }

  if (raw.achievementTiers !== undefined) {
    if (!isRecord(raw.achievementTiers)) return null;
    for (const [id, tier] of Object.entries(raw.achievementTiers)) {
      if (tier === undefined) continue;
      if (!isAchievementId(id) || !isAchievementTierName(tier)) return null;
      if (tier !== 'none') {
        achievementTiers[id] = maxTier(achievementTiers[id] ?? 'none', tier);
      }
    }
  }

  if (!isRecord(raw.loadout)) return null;
  const parseStoredLoadoutSlot = <T extends string>(
    value: unknown,
    guard: (v: unknown) => v is T,
    fallback: T,
  ): T | null => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string') return null;
    return guard(value) ? value : fallback;
  };
  const cueStyle = parseStoredLoadoutSlot(raw.loadout.cueStyle, isCueStyleId, DEFAULT_LOADOUT.cueStyle);
  const bridgeAccessory = parseStoredLoadoutSlot(
    raw.loadout.bridgeAccessory,
    isHandAccessoryId,
    DEFAULT_LOADOUT.bridgeAccessory,
  );
  const handGesture = parseStoredLoadoutSlot(
    raw.loadout.handGesture,
    isHandGestureId,
    DEFAULT_LOADOUT.handGesture,
  );
  const breakCue = parseStoredLoadoutSlot(raw.loadout.breakCue, isBreakCueId, DEFAULT_LOADOUT.breakCue);
  const tipId = parseStoredLoadoutSlot(raw.loadout.tipId, isCueTipId, DEFAULT_LOADOUT.tipId);
  const chalkId = parseStoredLoadoutSlot(raw.loadout.chalkId, isChalkBrandId, DEFAULT_LOADOUT.chalkId);
  const restStyle = parseStoredLoadoutSlot(raw.loadout.restStyle, isRestStyleId, DEFAULT_LOADOUT.restStyle);
  const clothStyle = parseStoredLoadoutSlot(raw.loadout.clothStyle, isClothStyleId, DEFAULT_LOADOUT.clothStyle);
  const cigaretteId = parseStoredLoadoutSlot(
    raw.loadout.cigaretteId,
    isCigaretteBrandId,
    DEFAULT_LOADOUT.cigaretteId ?? DEFAULT_CIGARETTE_ID,
  );

  if (
    !cueStyle ||
    !bridgeAccessory ||
    !handGesture ||
    !breakCue ||
    !tipId ||
    !chalkId ||
    !restStyle ||
    !clothStyle ||
    !cigaretteId
  ) {
    return null;
  }

  if (!Array.isArray(raw.recentRecordIds)) return null;
  const recentRecordIds: string[] = [];
  for (const id of raw.recentRecordIds) {
    if (!isValidRecordId(id)) return null;
    recentRecordIds.push(id);
  }

  const parsedStats: UserStats = {
    totalShots: s.totalShots,
    totalPots: s.totalPots,
    practiceShots,
    matchesPlayed: s.matchesPlayed,
    wins: s.wins,
    losses: s.losses,
    framesWon: s.framesWon,
    framesLost: s.framesLost,
    aiWins: s.aiWins,
    aiLosses: s.aiLosses,
    onlineWins: s.onlineWins,
    onlineLosses: s.onlineLosses,
    proAiWins: s.proAiWins,
    currentWinStreak: s.currentWinStreak,
    bestWinStreak: s.bestWinStreak,
    bestSnookerBreak: s.bestSnookerBreak,
    bestPotStreak: s.bestPotStreak,
    cleanFramesWon: s.cleanFramesWon,
    bigGolds: s.bigGolds,
    smallGolds,
    goldenBreaks,
    centuries,
    maximum147s,
    totalClearances,
    bankPots,
    plantPots,
    longPotsMade,
    longPotAttempts,
    thinCutPots,
    kickEscapes,
    snookersLaid,
    snookersEscaped,
    powerScrews,
    respotBlackWins,
    comebackSnookerWins,
    freeBallPots,
    safetyAttempts,
    safetySuccesses,
    tpaMade,
    tpaErrors,
    bestMatchTpa,
    proTableWins,
    ghostWins,
    bestGhostStreak,
    dailyClears,
    tourTitles,
    variantsPlayed,
    rating: s.rating,
    ratings,
  };

  for (const def of ACHIEVEMENTS) {
    if (unlockedAchievements[def.id] !== undefined) {
      const computed = evaluateAchievementTier(def, parsedStats, economy);
      achievementTiers[def.id] = maxTier(achievementTiers[def.id] ?? 'bronze', computed);
    }
  }

  const sportsmanship = parseSportsmanshipState(raw.sportsmanship);
  if (!sportsmanship) return null;

  const candidate: UserProfile = {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    key: normalized.key,
    username: normalized.username,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    stats: parsedStats,
    economy,
    unlockedAchievements,
    achievementTiers,
    loadout: {
      cueStyle,
      breakCue,
      tipId,
      chalkId,
      restStyle,
      clothStyle,
      bridgeAccessory,
      handGesture,
      cigaretteId,
    },
    sportsmanship,
    recentRecordIds: recentRecordIds.slice(-MAX_RECENT_RECORD_IDS),
  };

  return {
    ...candidate,
    loadout: sanitizeLoadout(candidate),
  };
}
