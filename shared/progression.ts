import { isRed } from './constants.ts';
import {
  CIGARETTE_BRAND_IDS,
  DEFAULT_CIGARETTE_ID,
  getCigaretteBrand,
  isCigaretteBrandId,
} from './cigarettes.ts';
import type { CigaretteBrandId } from './cigarettes.ts';
import {
  BREAK_CUE_IDS,
  CHALK_BRAND_IDS,
  CLOTH_STYLE_IDS,
  CUE_TIP_IDS,
  DEFAULT_CUE_BAG,
  REST_STYLE_IDS,
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
  isTableTierId,
} from './equipment.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueBagSpec,
  CueTipId,
  RestStyleId,
  TableTierId,
} from './equipment.ts';
import {
  applyCleanMatchSportsmanship,
  applyEtiquetteOutcome,
  createDefaultSportsmanship,
  isFlukeReason,
  parseSportsmanshipState,
  sportsmanshipRewardMultiplier,
} from './etiquette.ts';
import type { EtiquetteResolutionKind, FlukeReason, SportsmanshipState } from './etiquette.ts';
import {
  EXAM_GRADE_RANK,
  EXAM_IDS,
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
} from './modes.ts';
import type { ExamGrade, ExamId, GhostId, TourEventId, TrophyId } from './modes.ts';
import { MEME_USERNAMES } from './memeNames.ts';
import { NAME_MAX } from './protocol.ts';
import { SHOT_TAGS, computeTpa } from './telemetry.ts';
import type { ShotTag } from './telemetry.ts';
import { GAME_VARIANTS, getVariant, isGameVariant } from './variants.ts';
import type { GameVariant } from './variants.ts';

export type UserKey = string & { readonly __brand: 'UserKey' };

export interface NormalizedUser {
  readonly username: string;
  readonly key: UserKey;
}

export const PROFILE_SCHEMA_VERSION = 2;
export const INITIAL_RATING = 1000;
export const MIN_RATING = 600;
export const INITIAL_RD = 220;
export const MIN_RD = 55;
export const MAX_RECENT_RECORD_IDS = 64;
export const INITIAL_CHIPS = 500;
export const FREE_CLUB_STIPEND_FLOOR = 100;
export const ROBUSTNESS_ESTABLISHED = 20;
export const CHALK_REFILL_COST = 40;
export const TIP_RESHAPE_COST = 60;

export type CueStyleId = 'classic' | 'maple' | 'rosewood' | 'carbon' | 'ivory' | 'imperial';
export type CueVisualPattern = 'ash4' | 'maple4' | 'rosewood4' | 'carbon' | 'ivory6' | 'imperial6';
export type HandGestureId = 'classic-open' | 'closed-loop' | 'rhythm-tap' | 'master-arch';
export type HandAccessoryId = 'none' | 'glove' | 'watch' | 'beads';

export type AchievementCategory = 'technique' | 'specialty' | 'comeback' | 'exam' | 'tour';
export type AchievementTierName = 'none' | 'bronze' | 'silver' | 'gold';

export const ACHIEVEMENT_TIER_RANK: Readonly<Record<AchievementTierName, number>> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
};

export type AchievementId =
  | 'first_pot'
  | 'long_shooter'
  | 'bank_artist'
  | 'plant_specialist'
  | 'screw_control'
  | 'tpa_precision'
  | 'break_25'
  | 'century_club'
  | 'maximum_147'
  | 'big_gold_hunter'
  | 'small_gold_closer'
  | 'golden_break_ace'
  | 'all_rounder'
  | 'kick_master'
  | 'snooker_architect'
  | 'respot_nerve'
  | 'snookers_comeback'
  | 'clean_frame'
  | 'exam_graduate'
  | 'ghost_buster'
  | 'daily_solver'
  | 'first_win'
  | 'pro_slayer'
  | 'tour_champion';

export type AiTier = 'club' | 'county' | 'pro';
export type MatchKind = 'ai' | 'online';
export type ClientMatchKind = Exclude<MatchKind, 'online'>;
export type ProgressMode = 'practice' | 'exam' | 'ghost' | 'daily' | 'ai' | 'tour' | 'online';
export type ClientProgressMode = Exclude<ProgressMode, 'online'>;
export type LeaderboardScope = 'all' | 'online' | 'ai';
export type LeaderboardVariant = GameVariant | 'all';

export const AI_TIER_RATING: Readonly<Record<AiTier, number>> = {
  club: 900,
  county: 1100,
  pro: 1350,
};

const SHOP_PRICE_TABLE = {
  'break:ash_power': 260,
  'break:phenolic_pro': 520,
  'break:carbon_breaker': 900,
  'tip:soft_spin': 180,
  'tip:hard_control': 220,
  'tip:kamui_pro': 480,
  'chalk:master_green': 120,
  'chalk:diamond_blue': 240,
  'chalk:taom_pro': 460,
  'rest:ebony_brass': 300,
  'rest:gold_spider': 680,
  'cloth:snookerGreen': 200,
  'cloth:chineseGreen': 200,
  'cloth:tourBlue': 360,
} as const;

export type ShopItemKey = keyof typeof SHOP_PRICE_TABLE;

export const SHOP_PRICES: Readonly<Record<ShopItemKey, number>> & Readonly<Record<string, number>> =
  SHOP_PRICE_TABLE;

export function isShopItemKey(value: unknown): value is ShopItemKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SHOP_PRICE_TABLE, value);
}

export interface DisciplineRating {
  rating: number;
  rd: number;
  robustness: number;
  wins: number;
  losses: number;
}

export interface RatingBook {
  online: Record<GameVariant, DisciplineRating>;
  ai: Record<GameVariant, DisciplineRating>;
}

export interface HandicapPlan {
  readonly enabled: boolean;
  readonly variant: GameVariant;
  readonly ratingDiff: number;
  readonly startingScores: readonly [number, number];
  readonly raceTargets: readonly [number, number];
  readonly description: string;
}

export interface ExamBestRecord {
  bestScore: number;
  bestGrade: ExamGrade;
  attempts: number;
  updatedAt: number;
}

export interface DailyCompletionRecord {
  shotsTaken: number;
  grade: ExamGrade;
  cleared: boolean;
  completedAt: number;
}

export interface ActiveTourEntry {
  eventId: TourEventId;
  nextRound: 0 | 1 | 2;
  enteredAt: number;
}

export interface UserEconomy {
  chips: number;
  lifetimeEarned: number;
  lifetimeSpent: number;
  orderOfMerit: number;
  chalkCondition: number;
  tipHealth: number;
  ownedItems: string[];
  trophies: TrophyId[];
  examBest: Partial<Record<ExamId, ExamBestRecord>>;
  ghostWinsById: Partial<Record<GhostId, number>>;
  dailyHistory: Record<string, DailyCompletionRecord>;
  activeTour?: ActiveTourEntry | null;
}

export interface UserStats {
  totalShots: number;
  totalPots: number;
  practiceShots: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  framesWon: number;
  framesLost: number;
  aiWins: number;
  aiLosses: number;
  onlineWins: number;
  onlineLosses: number;
  proAiWins: number;
  currentWinStreak: number;
  bestWinStreak: number;
  bestSnookerBreak: number;
  bestPotStreak: number;
  cleanFramesWon: number;
  bigGolds: number;
  smallGolds: number;
  goldenBreaks: number;
  centuries: number;
  maximum147s: number;
  totalClearances: number;
  bankPots: number;
  plantPots: number;
  longPotsMade: number;
  longPotAttempts: number;
  thinCutPots: number;
  kickEscapes: number;
  snookersLaid: number;
  snookersEscaped: number;
  powerScrews: number;
  respotBlackWins: number;
  comebackSnookerWins: number;
  freeBallPots: number;
  safetyAttempts: number;
  safetySuccesses: number;
  tpaMade: number;
  tpaErrors: number;
  bestMatchTpa: number;
  proTableWins: number;
  ghostWins: number;
  bestGhostStreak: number;
  dailyClears: number;
  tourTitles: number;
  variantsPlayed: GameVariant[];
  rating: number;
  ratings: RatingBook;
}

export interface UserLoadout {
  cueStyle: CueStyleId;
  breakCue: BreakCueId;
  tipId: CueTipId;
  chalkId: ChalkBrandId;
  restStyle: RestStyleId;
  clothStyle: ClothStyleId;
  bridgeAccessory: HandAccessoryId;
  handGesture: HandGestureId;
  cigaretteId?: CigaretteBrandId;
}

export const DEFAULT_LOADOUT: Readonly<UserLoadout> = {
  cueStyle: 'classic',
  breakCue: 'house_break',
  tipId: 'medium_standard',
  chalkId: 'club_blue',
  restStyle: 'brass_cross',
  clothStyle: 'variant_default',
  bridgeAccessory: 'none',
  handGesture: 'classic-open',
  cigaretteId: DEFAULT_CIGARETTE_ID,
};

export interface UserProfile {
  schemaVersion: number;
  key: UserKey;
  username: string;
  createdAt: number;
  updatedAt: number;
  stats: UserStats;
  economy: UserEconomy;
  unlockedAchievements: Partial<Record<AchievementId, number>>;
  achievementTiers: Partial<Record<AchievementId, AchievementTierName>>;
  loadout: UserLoadout;
  sportsmanship: SportsmanshipState;
  recentRecordIds: string[];
}

export interface UnlockProgress {
  readonly unlocked: boolean;
  readonly current: number;
  readonly target: number;
}

export interface UnlockCondition {
  readonly description: string;
  readonly evaluate: (stats: UserStats, achievementCount: number, economy?: UserEconomy) => UnlockProgress;
}

export interface CueShaftFinish {
  readonly roughness: number;
  readonly clearcoat: number;
  readonly clearcoatRoughness: number;
  readonly anisotropy: number;
  readonly fiberSheen: number;
  readonly fiberSheenColor: number;
}

export interface CueButtFinish {
  readonly roughness: number;
  readonly clearcoat: number;
  readonly clearcoatRoughness: number;
  readonly anisotropy: number;
}

export interface CueInlayMetal {
  readonly color: [number, number, number];
  readonly roughness: number;
  readonly metalness: number;
  readonly anisotropy: number;
}

/** RGB tuples use 0-255 sRGB; dark bases stay calibrated (>= 32 peak channel) to avoid black crush. */
export interface CueVisualSpec {
  readonly shaftBase: [number, number, number];
  readonly shaftGrain: [number, number, number];
  readonly buttBase: [number, number, number];
  readonly buttGrain: [number, number, number];
  readonly veneer: [number, number, number];
  readonly ferruleColor: number;
  readonly ferruleMetalness: number;
  readonly ferruleRoughness: number;
  readonly ferruleSheen: number;
  readonly chalkColor: number;
  readonly chalkDust: number;
  readonly pattern: CueVisualPattern;
  readonly shaftFinish: CueShaftFinish;
  readonly buttFinish: CueButtFinish;
  readonly inlayMetal: CueInlayMetal;
  readonly gripRange: readonly [number, number] | null;
}

export interface CueStyleDef {
  readonly id: CueStyleId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly visual: CueVisualSpec;
  readonly unlock: UnlockCondition;
}

export interface HandGestureDef {
  readonly id: HandGestureId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly unlock: UnlockCondition;
}

export interface HandAccessoryDef {
  readonly id: HandAccessoryId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly unlock: UnlockCondition;
}

export interface EquipmentUnlockDef<T extends string> {
  readonly id: T;
  readonly shopKey?: ShopItemKey;
  readonly unlock: UnlockCondition;
}

export interface AchievementDef {
  readonly id: AchievementId;
  readonly title: string;
  readonly description: string;
  readonly category: AchievementCategory;
  readonly singleTier?: boolean;
  readonly tiers: readonly [number, number, number];
  readonly rewardChips: readonly [number, number, number];
  readonly metric: (stats: UserStats, economy: UserEconomy) => number;
  readonly unlock: UnlockCondition;
}

export interface UnlockItemStatus<T extends string> {
  id: T;
  unlocked: boolean;
  current: number;
  target: number;
  description: string;
  shopKey?: ShopItemKey;
  shopPrice?: number;
  owned?: boolean;
}

export interface AchievementStatus {
  id: AchievementId;
  title: string;
  description: string;
  category: AchievementCategory;
  tier: AchievementTierName;
  tiers: readonly [number, number, number];
  unlocked: boolean;
  unlockedAt: number | null;
  current: number;
  target: number;
}

export interface UnlockSnapshot {
  cues: UnlockItemStatus<CueStyleId>[];
  breakCues: UnlockItemStatus<BreakCueId>[];
  tips: UnlockItemStatus<CueTipId>[];
  chalks: UnlockItemStatus<ChalkBrandId>[];
  rests: UnlockItemStatus<RestStyleId>[];
  cloths: UnlockItemStatus<ClothStyleId>[];
  gestures: UnlockItemStatus<HandGestureId>[];
  accessories: UnlockItemStatus<HandAccessoryId>[];
  cigarettes: UnlockItemStatus<CigaretteBrandId>[];
  achievements: AchievementStatus[];
  unlockedAchievementCount: number;
  totalAchievementCount: number;
}

export interface UserProfileView {
  profile: UserProfile;
  unlocks: UnlockSnapshot;
}

export interface NewlyUnlocked {
  achievements: AchievementId[];
  cues: CueStyleId[];
  breakCues: BreakCueId[];
  tips: CueTipId[];
  chalks: ChalkBrandId[];
  rests: RestStyleId[];
  cloths: ClothStyleId[];
  gestures: HandGestureId[];
  accessories: HandAccessoryId[];
  cigarettes?: CigaretteBrandId[];
  trophies: TrophyId[];
  chipsDelta: number;
}

export type EconomyTxAction =
  | 'buy_item'
  | 'tour_buy_in'
  | 'chalk_refill'
  | 'tip_reshape'
  | 'club_stipend';

export type ProgressEvent =
  | {
      kind: 'shot';
      recordId: string;
      variant: GameVariant;
      mode: ProgressMode;
      pots: number;
      snookerBreak: number;
      potStreak: number;
      bigGold?: boolean;
      smallGold?: boolean;
      goldenBreak?: boolean;
      respotBlackWin?: boolean;
      totalClearance?: boolean;
      comebackSnookers?: boolean;
      tags?: readonly ShotTag[];
      longPotAttempt?: boolean;
      longPotMade?: boolean;
      safetyAttempt?: boolean;
      safetySuccess?: boolean;
      tpaMade?: number;
      tpaErrors?: number;
    }
  | {
      kind: 'frame';
      recordId: string;
      variant: GameVariant;
      mode: MatchKind | 'tour';
      won: boolean;
      cleanFrame: boolean;
      bigGold?: boolean;
      smallGold?: boolean;
      goldenBreak?: boolean;
      respotBlackWin?: boolean;
      totalClearance?: boolean;
      comebackSnookers?: boolean;
      chaseDelta?: number;
    }
  | {
      kind: 'match';
      recordId: string;
      variant: GameVariant;
      mode: MatchKind;
      won: boolean;
      opponentRating?: number;
      aiDifficulty?: AiTier;
      tableTier?: TableTierId;
      framesWon?: number;
      framesLost?: number;
      bestSnookerBreak?: number;
      bestPotStreak?: number;
      totalPots?: number;
      totalShots?: number;
      cleanFramesWon?: number;
      bigGolds?: number;
      smallGolds?: number;
      goldenBreaks?: number;
      matchTpa?: number;
      chaseDelta?: number;
      prizeChips?: number;
      hadFlukeSnub?: boolean;
    }
  | {
      kind: 'exam';
      recordId: string;
      variant: GameVariant;
      examId: ExamId;
      score: number;
      grade: ExamGrade;
    }
  | {
      kind: 'ghost';
      recordId: string;
      variant: GameVariant;
      ghostId: GhostId;
      won: boolean;
      playerRacks: number;
      ghostRacks: number;
      bestStreak: number;
      tableTier?: TableTierId;
    }
  | {
      kind: 'daily';
      recordId: string;
      variant: GameVariant;
      dateKey: string;
      shotsTaken: number;
      grade: ExamGrade;
      cleared: boolean;
      rewardChips?: number;
    }
  | {
      kind: 'tour_match';
      recordId: string;
      variant: GameVariant;
      eventId: TourEventId;
      round: 0 | 1 | 2;
      won: boolean;
      wonTitle?: boolean;
      opponentRating?: number;
      aiDifficulty?: AiTier;
      tableTier?: TableTierId;
      prizeChips?: number;
      meritGain?: number;
      trophyId?: TrophyId | null;
      hadFlukeSnub?: boolean;
    }
  | {
      kind: 'etiquette';
      recordId: string;
      variant: GameVariant;
      mode: MatchKind | 'tour';
      outcome: EtiquetteResolutionKind;
      reason: FlukeReason;
    }
  | {
      kind: 'economy_tx';
      recordId: string;
      variant: GameVariant;
      action: EconomyTxAction;
      itemKey?: string;
      eventId?: TourEventId;
      amount?: number;
    };

export type ClientProgressEvent =
  | (Omit<Extract<ProgressEvent, { kind: 'shot' }>, 'mode'> & { mode: ClientProgressMode })
  | (Omit<Extract<ProgressEvent, { kind: 'frame' }>, 'mode'> & { mode: ClientMatchKind | 'tour' })
  | (Omit<Extract<ProgressEvent, { kind: 'match' }>, 'mode'> & { mode: ClientMatchKind })
  | Extract<ProgressEvent, { kind: 'exam' }>
  | Extract<ProgressEvent, { kind: 'ghost' }>
  | Extract<ProgressEvent, { kind: 'daily' }>
  | Extract<ProgressEvent, { kind: 'tour_match' }>
  | (Omit<Extract<ProgressEvent, { kind: 'etiquette' }>, 'mode'> & { mode: ClientMatchKind | 'tour' })
  | Extract<ProgressEvent, { kind: 'economy_tx' }>;

export type ServerProgressEvent = ProgressEvent;

export type ClientProgressParseResult =
  | { readonly ok: true; readonly event: ClientProgressEvent }
  | { readonly ok: false; readonly reason: 'invalid_progress_event' | 'online_progress_server_authoritative' };

export interface SeatLoadoutRequest {
  readonly cueBag?: CueBagSpec;
  readonly cueStyle?: CueStyleId;
  readonly cigaretteId?: CigaretteBrandId;
}

export interface AuthorizedSeatLoadout {
  readonly cueBag: CueBagSpec;
  readonly cueStyle: CueStyleId;
  readonly cigaretteId: CigaretteBrandId;
}

export interface ProgressApplyResult {
  profile: UserProfile;
  unlocks: UnlockSnapshot;
  newlyUnlocked: NewlyUnlocked;
  ratingDelta: number;
  duplicate: boolean;
}

export type ProgressRejectReason =
  | 'invalid_amount'
  | 'invalid_reward'
  | 'invalid_progress_event'
  | 'insufficient_chips'
  | 'insufficient_merit'
  | 'already_owned'
  | 'tour_not_entered'
  | 'invalid_tour_round';

export interface ProgressValidationFailure {
  readonly ok: false;
  readonly status: 400 | 403 | 409;
  readonly error: ProgressRejectReason;
  readonly message: string;
}

export type ProgressValidationResult =
  | { readonly ok: true }
  | ProgressValidationFailure;

export type ProgressTryApplyResult =
  | { readonly ok: true; readonly result: ProgressApplyResult }
  | ProgressValidationFailure;

export type LoadoutPatchResult =
  | { ok: true; profile: UserProfile; unlocks: UnlockSnapshot }
  | { ok: false; error: 'invalid' | 'locked'; item?: string };

export interface LeaderboardEntry {
  rank: number;
  key: UserKey;
  username: string;
  rating: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  tpa: number;
  robustness: number;
  established: boolean;
  orderOfMerit: number;
  trophyCount: number;
  bestSnookerBreak: number;
  bestPotStreak: number;
  bestWinStreak: number;
  totalPots: number;
  achievementCount: number;
  cueStyle: CueStyleId;
  handGesture: HandGestureId;
  bridgeAccessory: HandAccessoryId;
  updatedAt: number;
}

export interface LeaderboardResponse {
  scope: LeaderboardScope;
  variant: LeaderboardVariant;
  totalPlayers: number;
  entries: LeaderboardEntry[];
  viewer: LeaderboardEntry | null;
}

interface UnlockBranch {
  readonly current: (stats: UserStats, achievementCount: number, economy?: UserEconomy) => number;
  readonly target: number;
}

function starterCondition(): UnlockCondition {
  return {
    description: '初始解锁',
    evaluate: () => ({ unlocked: true, current: 0, target: 0 }),
  };
}

function thresholdCondition(
  description: string,
  current: (stats: UserStats, achievementCount: number, economy?: UserEconomy) => number,
  target: number,
): UnlockCondition {
  return {
    description,
    evaluate: (stats, achievementCount, economy) => {
      const value = Math.max(0, current(stats, achievementCount, economy));
      return {
        unlocked: value >= target,
        current: Math.min(value, target),
        target,
      };
    },
  };
}

function anyOfCondition(description: string, branches: readonly [UnlockBranch, ...UnlockBranch[]]): UnlockCondition {
  return {
    description,
    evaluate: (stats, achievementCount, economy) => {
      let best: UnlockProgress | null = null;
      let bestRatio = -1;
      for (const branch of branches) {
        const value = Math.max(0, branch.current(stats, achievementCount, economy));
        if (value >= branch.target) {
          return { unlocked: true, current: branch.target, target: branch.target };
        }
        const ratio = branch.target > 0 ? value / branch.target : 0;
        if (ratio > bestRatio) {
          bestRatio = ratio;
          best = { unlocked: false, current: value, target: branch.target };
        }
      }
      return best ?? { unlocked: false, current: 0, target: branches[0].target };
    },
  };
}

function hasRankedPlay(s: UserStats): boolean {
  return s.totalShots > 0 || s.matchesPlayed > 0 || s.ghostWins > 0 || s.dailyClears > 0;
}

function countPassedExams(economy?: UserEconomy): number {
  if (!economy) return 0;
  let count = 0;
  for (const id of EXAM_IDS) {
    const rec = economy.examBest[id];
    if (rec && EXAM_GRADE_RANK[rec.bestGrade] >= EXAM_GRADE_RANK.bronze) {
      count += 1;
    }
  }
  return count;
}

export const CUE_STYLES: readonly CueStyleDef[] = [
  {
    id: 'classic',
    label: '经典白蜡杆',
    shortLabel: '白蜡',
    subtitle: '传统英国白蜡前肢配乌木四插花',
    visual: {
      shaftBase: [222, 188, 128],
      shaftGrain: [164, 124, 72],
      buttBase: [36, 26, 22],
      buttGrain: [56, 40, 32],
      veneer: [186, 52, 36],
      ferruleColor: 0xd8b152,
      ferruleMetalness: 0.92,
      ferruleRoughness: 0.28,
      ferruleSheen: 0,
      chalkColor: 0x2f6fb8,
      chalkDust: 0.36,
      pattern: 'ash4',
      shaftFinish: {
        roughness: 0.38,
        clearcoat: 0.18,
        clearcoatRoughness: 0.42,
        anisotropy: 0.42,
        fiberSheen: 0.22,
        fiberSheenColor: 0xe6c896,
      },
      buttFinish: {
        roughness: 0.18,
        clearcoat: 0.94,
        clearcoatRoughness: 0.08,
        anisotropy: 0.28,
      },
      inlayMetal: {
        color: [216, 177, 82],
        roughness: 0.24,
        metalness: 0.92,
        anisotropy: 0.78,
      },
      gripRange: null,
    },
    unlock: starterCondition(),
  },
  {
    id: 'maple',
    label: '北美枫木杆',
    shortLabel: '枫木',
    subtitle: '高密度硬枫前肢配暖胡桃插花',
    visual: {
      shaftBase: [238, 218, 182],
      shaftGrain: [204, 174, 128],
      buttBase: [76, 44, 28],
      buttGrain: [112, 68, 40],
      veneer: [212, 166, 78],
      ferruleColor: 0xdbe0e8,
      ferruleMetalness: 0.90,
      ferruleRoughness: 0.24,
      ferruleSheen: 0,
      chalkColor: 0x2b7cc4,
      chalkDust: 0.34,
      pattern: 'maple4',
      shaftFinish: {
        roughness: 0.34,
        clearcoat: 0.22,
        clearcoatRoughness: 0.38,
        anisotropy: 0.56,
        fiberSheen: 0.34,
        fiberSheenColor: 0xf4e2c2,
      },
      buttFinish: {
        roughness: 0.16,
        clearcoat: 0.96,
        clearcoatRoughness: 0.07,
        anisotropy: 0.34,
      },
      inlayMetal: {
        color: [220, 226, 236],
        roughness: 0.22,
        metalness: 1.0,
        anisotropy: 0.82,
      },
      gripRange: null,
    },
    unlock: thresholdCondition('正式模式累计进袋 3 颗球', (s) => s.totalPots, 3),
  },
  {
    id: 'rosewood',
    label: '紫檀手作杆',
    shortLabel: '紫檀',
    subtitle: '蜜色白蜡配深红紫檀四尖手作',
    visual: {
      shaftBase: [226, 188, 128],
      shaftGrain: [174, 130, 74],
      buttBase: [78, 28, 30],
      buttGrain: [122, 42, 38],
      veneer: [218, 172, 82],
      ferruleColor: 0xe0b95a,
      ferruleMetalness: 0.94,
      ferruleRoughness: 0.22,
      ferruleSheen: 0,
      chalkColor: 0x265fa8,
      chalkDust: 0.38,
      pattern: 'rosewood4',
      shaftFinish: {
        roughness: 0.36,
        clearcoat: 0.20,
        clearcoatRoughness: 0.40,
        anisotropy: 0.46,
        fiberSheen: 0.26,
        fiberSheenColor: 0xebc890,
      },
      buttFinish: {
        roughness: 0.15,
        clearcoat: 0.98,
        clearcoatRoughness: 0.06,
        anisotropy: 0.36,
      },
      inlayMetal: {
        color: [230, 188, 92],
        roughness: 0.21,
        metalness: 1.0,
        anisotropy: 0.80,
      },
      gripRange: null,
    },
    unlock: thresholdCondition('赢下 1 场对战', (s) => s.wins, 1),
  },
  {
    id: 'carbon',
    label: '黑金碳纤杆',
    shortLabel: '碳纤',
    subtitle: '航空碳纤低偏前肢配熔金环饰',
    visual: {
      shaftBase: [38, 42, 48],
      shaftGrain: [74, 80, 90],
      buttBase: [32, 35, 42],
      buttGrain: [50, 55, 64],
      veneer: [242, 200, 92],
      ferruleColor: 0xe8c260,
      ferruleMetalness: 0.95,
      ferruleRoughness: 0.20,
      ferruleSheen: 0,
      chalkColor: 0x1e88b8,
      chalkDust: 0.30,
      pattern: 'carbon',
      shaftFinish: {
        roughness: 0.34,
        clearcoat: 0.62,
        clearcoatRoughness: 0.17,
        anisotropy: 0.88,
        fiberSheen: 0.18,
        fiberSheenColor: 0x8ea0b8,
      },
      buttFinish: {
        roughness: 0.22,
        clearcoat: 0.66,
        clearcoatRoughness: 0.16,
        anisotropy: 0.40,
      },
      inlayMetal: {
        color: [242, 200, 92],
        roughness: 0.19,
        metalness: 1.0,
        anisotropy: 0.84,
      },
      gripRange: [0.58, 0.85],
    },
    unlock: anyOfCondition('单杆 25 分或连进 4 球', [
      { current: (s) => s.bestSnookerBreak, target: 25 },
      { current: (s) => s.bestPotStreak, target: 4 },
    ]),
  },
  {
    id: 'ivory',
    label: '象牙大师杆',
    shortLabel: '象牙',
    subtitle: '象牙白镶嵌六尖黑檀大师藏品',
    visual: {
      shaftBase: [240, 232, 212],
      shaftGrain: [216, 202, 174],
      buttBase: [34, 32, 38],
      buttGrain: [54, 50, 60],
      veneer: [244, 236, 216],
      ferruleColor: 0xf2ead6,
      ferruleMetalness: 0,
      ferruleRoughness: 0.22,
      ferruleSheen: 0.26,
      chalkColor: 0x267c68,
      chalkDust: 0.40,
      pattern: 'ivory6',
      shaftFinish: {
        roughness: 0.33,
        clearcoat: 0.24,
        clearcoatRoughness: 0.36,
        anisotropy: 0.50,
        fiberSheen: 0.30,
        fiberSheenColor: 0xf7efe0,
      },
      buttFinish: {
        roughness: 0.14,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        anisotropy: 0.26,
      },
      inlayMetal: {
        color: [232, 192, 98],
        roughness: 0.18,
        metalness: 1.0,
        anisotropy: 0.78,
      },
      gripRange: null,
    },
    unlock: anyOfCondition('击败职业大师 AI 或累计 5 胜', [
      { current: (s) => s.proAiWins, target: 1 },
      { current: (s) => s.wins, target: 5 },
    ]),
  },
  {
    id: 'imperial',
    label: '御用紫金杆',
    shortLabel: '紫金',
    subtitle: '紫檀乌木配六尖红金插花与鎏金先角',
    visual: {
      shaftBase: [232, 200, 138],
      shaftGrain: [188, 146, 86],
      buttBase: [64, 28, 74],
      buttGrain: [98, 44, 110],
      veneer: [242, 198, 78],
      ferruleColor: 0xf2c858,
      ferruleMetalness: 0.96,
      ferruleRoughness: 0.16,
      ferruleSheen: 0,
      chalkColor: 0x3b58c8,
      chalkDust: 0.36,
      pattern: 'imperial6',
      shaftFinish: {
        roughness: 0.35,
        clearcoat: 0.22,
        clearcoatRoughness: 0.38,
        anisotropy: 0.48,
        fiberSheen: 0.28,
        fiberSheenColor: 0xf4d898,
      },
      buttFinish: {
        roughness: 0.14,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        anisotropy: 0.32,
      },
      inlayMetal: {
        color: [244, 202, 86],
        roughness: 0.18,
        metalness: 1.0,
        anisotropy: 0.82,
      },
      gripRange: null,
    },
    unlock: anyOfCondition('解锁 6 项成就或累计 10 胜', [
      { current: (_s, achievements) => achievements, target: 6 },
      { current: (s) => s.wins, target: 10 },
    ]),
  },
];

export const HAND_GESTURES: readonly HandGestureDef[] = [
  {
    id: 'classic-open',
    label: '经典开放手势',
    shortLabel: '开放',
    subtitle: '传统 V 字开放手架，视野清晰稳定',
    unlock: starterCondition(),
  },
  {
    id: 'closed-loop',
    label: '凤眼闭环手势',
    shortLabel: '凤眼',
    subtitle: '食指环扣球杆，大力出杆更稳固',
    unlock: thresholdCondition('正式模式累计进袋 5 颗球', (s) => s.totalPots, 5),
  },
  {
    id: 'rhythm-tap',
    label: '节拍轻敲手势',
    shortLabel: '节拍',
    subtitle: '瞄准间歇轻点节奏，沉着舒缓运杆',
    unlock: anyOfCondition('单杆 20 分或连进 3 球', [
      { current: (s) => s.bestSnookerBreak, target: 20 },
      { current: (s) => s.bestPotStreak, target: 3 },
    ]),
  },
  {
    id: 'master-arch',
    label: '大师高拱手势',
    shortLabel: '高拱',
    subtitle: '高拱指节与张开指托，拉高出杆架桥',
    unlock: thresholdCondition('累计赢下 3 场对战', (s) => s.wins, 3),
  },
];

export const HAND_ACCESSORIES: readonly HandAccessoryDef[] = [
  {
    id: 'none',
    label: '经典原手',
    shortLabel: '原手',
    subtitle: '自然原手直接贴合台呢架杆',
    unlock: starterCondition(),
  },
  {
    id: 'glove',
    label: '职业手套',
    shortLabel: '手套',
    subtitle: '三指莱卡顺滑手套，运杆顺畅无阻',
    unlock: thresholdCondition('完成 1 场对战', (s) => s.matchesPlayed, 1),
  },
  {
    id: 'beads',
    label: '沉香手串',
    shortLabel: '手串',
    subtitle: '十四颗沉香木手串配翡翠戒环',
    unlock: anyOfCondition('累计进袋 15 球或在正式局体验 2 种玩法', [
      { current: (s) => s.totalPots, target: 15 },
      { current: (s) => (hasRankedPlay(s) ? s.variantsPlayed.length : 0), target: 2 },
    ]),
  },
  {
    id: 'watch',
    label: '金表钻戒',
    shortLabel: '金表',
    subtitle: '皮带金表配祖母绿印章戒环',
    unlock: anyOfCondition('累计 5 胜或击败职业大师 AI', [
      { current: (s) => s.wins, target: 5 },
      { current: (s) => s.proAiWins, target: 1 },
    ]),
  },
];

export const BREAK_CUE_UNLOCKS: readonly EquipmentUnlockDef<BreakCueId>[] = [
  { id: 'house_break', unlock: starterCondition() },
  {
    id: 'ash_power',
    shopKey: 'break:ash_power',
    unlock: anyOfCondition('累计进袋 15 球、累计 2 胜或商店购入', [
      { current: (s) => s.totalPots, target: 15 },
      { current: (s) => s.wins, target: 2 },
    ]),
  },
  {
    id: 'phenolic_pro',
    shopKey: 'break:phenolic_pro',
    unlock: anyOfCondition('完成 1 次大金、赢下 3 场幽灵赛或商店购入', [
      { current: (s) => s.bigGolds, target: 1 },
      { current: (s) => s.ghostWins, target: 3 },
    ]),
  },
  {
    id: 'carbon_breaker',
    shopKey: 'break:carbon_breaker',
    unlock: anyOfCondition('夺得 1 座巡回赛奖杯、累计 8 胜或商店购入', [
      { current: (s, _a, eco) => Math.max(s.tourTitles, eco?.trophies.length ?? 0), target: 1 },
      { current: (s) => s.wins, target: 8 },
    ]),
  },
];

export const CUE_TIP_UNLOCKS: readonly EquipmentUnlockDef<CueTipId>[] = [
  { id: 'medium_standard', unlock: starterCondition() },
  {
    id: 'soft_spin',
    shopKey: 'tip:soft_spin',
    unlock: anyOfCondition('完成 2 次强力拉杆、累计进袋 12 球或商店购入', [
      { current: (s) => s.powerScrews, target: 2 },
      { current: (s) => s.totalPots, target: 12 },
    ]),
  },
  {
    id: 'hard_control',
    shopKey: 'tip:hard_control',
    unlock: anyOfCondition('远台进袋 3 球、累计 2 胜或商店购入', [
      { current: (s) => s.longPotsMade, target: 3 },
      { current: (s) => s.wins, target: 2 },
    ]),
  },
  {
    id: 'kamui_pro',
    shopKey: 'tip:kamui_pro',
    unlock: anyOfCondition('单杆破 50、单场 TPA 达 0.850 或商店购入', [
      { current: (s) => s.bestSnookerBreak, target: 50 },
      { current: (s) => s.bestMatchTpa, target: 850 },
    ]),
  },
];

export const CHALK_UNLOCKS: readonly EquipmentUnlockDef<ChalkBrandId>[] = [
  { id: 'club_blue', unlock: starterCondition() },
  {
    id: 'master_green',
    shopKey: 'chalk:master_green',
    unlock: thresholdCondition('累计进袋 8 球或商店购入', (s) => s.totalPots, 8),
  },
  {
    id: 'diamond_blue',
    shopKey: 'chalk:diamond_blue',
    unlock: anyOfCondition('累计 3 胜、赢下 2 场幽灵赛或商店购入', [
      { current: (s) => s.wins, target: 3 },
      { current: (s) => s.ghostWins, target: 2 },
    ]),
  },
  {
    id: 'taom_pro',
    shopKey: 'chalk:taom_pro',
    unlock: anyOfCondition('零犯规清局 3 次、巡回赛夺冠或商店购入', [
      { current: (s) => s.cleanFramesWon, target: 3 },
      { current: (s, _a, eco) => Math.max(s.tourTitles, eco?.trophies.length ?? 0), target: 1 },
    ]),
  },
];

export const REST_UNLOCKS: readonly EquipmentUnlockDef<RestStyleId>[] = [
  { id: 'brass_cross', unlock: starterCondition() },
  {
    id: 'ebony_brass',
    shopKey: 'rest:ebony_brass',
    unlock: anyOfCondition('成功做斯诺克 3 次、累计 3 胜或商店购入', [
      { current: (s) => s.snookersLaid, target: 3 },
      { current: (s) => s.wins, target: 3 },
    ]),
  },
  {
    id: 'gold_spider',
    shopKey: 'rest:gold_spider',
    unlock: anyOfCondition('斩获 2 座奖杯、解锁 8 项成就或商店购入', [
      { current: (s, _a, eco) => Math.max(s.tourTitles, eco?.trophies.length ?? 0), target: 2 },
      { current: (_s, ach) => ach, target: 8 },
    ]),
  },
];

export const CLOTH_UNLOCKS: readonly EquipmentUnlockDef<ClothStyleId>[] = [
  { id: 'variant_default', unlock: starterCondition() },
  {
    id: 'snookerGreen',
    shopKey: 'cloth:snookerGreen',
    unlock: thresholdCondition(
      '正式对局累计进袋 10 球或商店购入',
      (s) => (s.variantsPlayed.includes('snooker') ? s.totalPots : 0),
      10,
    ),
  },
  {
    id: 'chineseGreen',
    shopKey: 'cloth:chineseGreen',
    unlock: thresholdCondition(
      '中式八球正式进袋 10 球或商店购入',
      (s) => (s.variantsPlayed.includes('chinese8') ? s.totalPots : 0),
      10,
    ),
  },
  {
    id: 'tourBlue',
    shopKey: 'cloth:tourBlue',
    unlock: anyOfCondition('巡回赛夺冠、职业紧袋取胜、累计 5 胜或商店购入', [
      { current: (s, _a, eco) => Math.max(s.tourTitles, eco?.trophies.length ?? 0), target: 1 },
      { current: (s) => s.proTableWins, target: 1 },
      { current: (s) => s.wins, target: 5 },
    ]),
  },
];

export const CIGARETTE_UNLOCKS: readonly EquipmentUnlockDef<CigaretteBrandId>[] = [
  { id: 'hongtashan', unlock: starterCondition() },
  {
    id: 'liqun',
    unlock: anyOfCondition('完成 1 场正式对局或累计进袋 10 球', [
      { current: (s) => s.matchesPlayed, target: 1 },
      { current: (s) => s.totalPots, target: 10 },
    ]),
  },
  {
    id: 'yuxi',
    unlock: anyOfCondition('累计赢下 2 场或单杆 25+ 分', [
      { current: (s) => s.wins, target: 2 },
      { current: (s) => s.bestSnookerBreak, target: 25 },
    ]),
  },
  {
    id: 'marlboro',
    unlock: anyOfCondition('远台进袋 3 球或体验 2 种正式玩法', [
      { current: (s) => s.longPotsMade, target: 3 },
      { current: (s) => (hasRankedPlay(s) ? s.variantsPlayed.length : 0), target: 2 },
    ]),
  },
  {
    id: 'furongwang',
    unlock: anyOfCondition('累计 4 胜或零封赢下 1 局（零失误）', [
      { current: (s) => s.wins, target: 4 },
      { current: (s) => s.cleanFramesWon, target: 1 },
    ]),
  },
  {
    id: 'zhonghua',
    unlock: anyOfCondition('累计 6 胜、完成 1 次大金/小金或单杆 50+', [
      { current: (s) => s.wins, target: 6 },
      { current: (s) => s.bigGolds + s.smallGolds, target: 1 },
      { current: (s) => s.bestSnookerBreak, target: 50 },
    ]),
  },
  {
    id: 'huanghelou',
    unlock: anyOfCondition('击败职业 AI、巡回赛夺冠或每日挑战通关 2 次', [
      { current: (s) => s.proAiWins, target: 1 },
      { current: (s, _a, eco) => Math.max(s.tourTitles, eco?.trophies.length ?? 0), target: 1 },
      { current: (s) => s.dailyClears, target: 2 },
    ]),
  },
  {
    id: 'cohiba',
    unlock: anyOfCondition('累计 10 胜、解锁 8 项成就或打出单杆破百', [
      { current: (s) => s.wins, target: 10 },
      { current: (_s, ach) => ach, target: 8 },
      { current: (s) => s.centuries + s.maximum147s, target: 1 },
    ]),
  },
];

function makeTieredAchievement(spec: {
  id: AchievementId;
  title: string;
  description: string;
  category: AchievementCategory;
  singleTier?: boolean;
  tiers: readonly [number, number, number];
  rewardChips: readonly [number, number, number];
  metric: (stats: UserStats, economy: UserEconomy) => number;
}): AchievementDef {
  return {
    ...spec,
    unlock: thresholdCondition(
      spec.description,
      (s, _ach, eco) => spec.metric(s, eco ?? createDefaultEconomy()),
      spec.tiers[0],
    ),
  };
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  makeTieredAchievement({
    id: 'first_pot',
    title: '进袋入门',
    description: '正式模式累计进袋 1 / 25 / 100 颗球',
    category: 'technique',
    tiers: [1, 25, 100],
    rewardChips: [40, 100, 220],
    metric: (s) => s.totalPots,
  }),
  makeTieredAchievement({
    id: 'long_shooter',
    title: '长台狙击',
    description: '远台长球精准入袋 1 / 5 / 20 次',
    category: 'technique',
    tiers: [1, 5, 20],
    rewardChips: [50, 120, 260],
    metric: (s) => s.longPotsMade,
  }),
  makeTieredAchievement({
    id: 'bank_artist',
    title: '翻袋大师',
    description: '借库翻袋入袋 1 / 3 / 10 次',
    category: 'technique',
    tiers: [1, 3, 10],
    rewardChips: [60, 140, 300],
    metric: (s) => s.bankPots,
  }),
  makeTieredAchievement({
    id: 'plant_specialist',
    title: '传球巧手',
    description: '借力传球组合进袋 1 / 3 / 10 次',
    category: 'technique',
    tiers: [1, 3, 10],
    rewardChips: [60, 140, 300],
    metric: (s) => s.plantPots,
  }),
  makeTieredAchievement({
    id: 'screw_control',
    title: '拉杆走位',
    description: '强力低杆拉球进袋 1 / 5 / 15 次',
    category: 'technique',
    tiers: [1, 5, 15],
    rewardChips: [50, 120, 260],
    metric: (s) => s.powerScrews,
  }),
  makeTieredAchievement({
    id: 'tpa_precision',
    title: '大师效率',
    description: '单场综合击球效率 TPA 达到 0.750 / 0.850 / 0.920',
    category: 'technique',
    tiers: [750, 850, 920],
    rewardChips: [80, 180, 380],
    metric: (s) => s.bestMatchTpa,
  }),

  makeTieredAchievement({
    id: 'break_25',
    title: '流畅单杆',
    description: '斯诺克单杆 25 / 50 / 75 分（或连进 4 / 6 / 9 球）',
    category: 'specialty',
    tiers: [25, 50, 75],
    rewardChips: [60, 150, 320],
    metric: (s) =>
      Math.max(
        s.bestSnookerBreak,
        s.bestPotStreak >= 9 ? 75 : s.bestPotStreak >= 6 ? 50 : s.bestPotStreak >= 4 ? 25 : 0,
      ),
  }),
  makeTieredAchievement({
    id: 'century_club',
    title: '单杆破百',
    description: '斯诺克单杆突破 100 分 1 / 3 / 10 次',
    category: 'specialty',
    tiers: [1, 3, 10],
    rewardChips: [150, 320, 700],
    metric: (s) => s.centuries,
  }),
  makeTieredAchievement({
    id: 'maximum_147',
    title: '传奇 147',
    description: '打出斯诺克单杆满分 147',
    category: 'specialty',
    singleTier: true,
    tiers: [1, 1, 1],
    rewardChips: [0, 0, 1500],
    metric: (s) => s.maximum147s,
  }),
  makeTieredAchievement({
    id: 'big_gold_hunter',
    title: '大金收割',
    description: '开球炸清大金 1 / 3 / 10 次',
    category: 'specialty',
    tiers: [1, 3, 10],
    rewardChips: [90, 200, 450],
    metric: (s) => s.bigGolds,
  }),
  makeTieredAchievement({
    id: 'small_gold_closer',
    title: '小金接清',
    description: '接手一杆清台小金 1 / 3 / 10 次',
    category: 'specialty',
    tiers: [1, 3, 10],
    rewardChips: [80, 180, 400],
    metric: (s) => s.smallGolds,
  }),
  makeTieredAchievement({
    id: 'golden_break_ace',
    title: '开球黄金球',
    description: '开球一击打进制胜黄金球',
    category: 'specialty',
    singleTier: true,
    tiers: [1, 1, 1],
    rewardChips: [0, 0, 300],
    metric: (s) => s.goldenBreaks,
  }),
  makeTieredAchievement({
    id: 'all_rounder',
    title: '全能球手',
    description: '在正式对局中体验 3 / 4 / 5 种不同台球玩法',
    category: 'specialty',
    tiers: [3, 4, 5],
    rewardChips: [80, 120, 260],
    metric: (s) => (hasRankedPlay(s) ? s.variantsPlayed.length : 0),
  }),

  makeTieredAchievement({
    id: 'kick_master',
    title: '借库解球',
    description: '障碍困局中借库合法解球 1 / 3 / 10 次',
    category: 'comeback',
    tiers: [1, 3, 10],
    rewardChips: [60, 140, 300],
    metric: (s) => s.kickEscapes,
  }),
  makeTieredAchievement({
    id: 'snooker_architect',
    title: '斯诺克大师',
    description: '精准防守做出有效斯诺克 1 / 5 / 15 次',
    category: 'comeback',
    tiers: [1, 5, 15],
    rewardChips: [60, 150, 320],
    metric: (s) => s.snookersLaid,
  }),
  makeTieredAchievement({
    id: 'respot_nerve',
    title: '争黑大心脏',
    description: '平分重置黑球决胜一击拿下胜局',
    category: 'comeback',
    singleTier: true,
    tiers: [1, 1, 1],
    rewardChips: [0, 0, 350],
    metric: (s) => s.respotBlackWins,
  }),
  makeTieredAchievement({
    id: 'snookers_comeback',
    title: '超分绝境翻盘',
    description: '在对手超分需要做斯诺克的绝境下逆转赢下该局',
    category: 'comeback',
    singleTier: true,
    tiers: [1, 1, 1],
    rewardChips: [0, 0, 450],
    metric: (s) => s.comebackSnookerWins,
  }),
  makeTieredAchievement({
    id: 'clean_frame',
    title: '零犯规清局',
    description: '整局零犯规赢下对战 1 / 5 / 15 局',
    category: 'comeback',
    tiers: [1, 5, 15],
    rewardChips: [70, 160, 360],
    metric: (s) => s.cleanFramesWon,
  }),

  makeTieredAchievement({
    id: 'exam_graduate',
    title: '考级达人',
    description: '通过 1 / 3 / 6 项 PAT/BU 能力考级认证',
    category: 'exam',
    tiers: [1, 3, 6],
    rewardChips: [80, 180, 420],
    metric: (_s, eco) => countPassedExams(eco),
  }),
  makeTieredAchievement({
    id: 'ghost_buster',
    title: '幽灵克星',
    description: '在幽灵赛中击败幽灵 1 / 5 / 15 场',
    category: 'exam',
    tiers: [1, 5, 15],
    rewardChips: [80, 180, 400],
    metric: (s) => s.ghostWins,
  }),
  makeTieredAchievement({
    id: 'daily_solver',
    title: '每日残局手',
    description: '累计通关 1 / 3 / 7 次每日残局挑战',
    category: 'exam',
    tiers: [1, 3, 7],
    rewardChips: [80, 180, 400],
    metric: (s) => s.dailyClears,
  }),

  makeTieredAchievement({
    id: 'first_win',
    title: '对战常胜',
    description: '累计赢下 1 / 5 / 20 场正式对战',
    category: 'tour',
    tiers: [1, 5, 20],
    rewardChips: [60, 160, 380],
    metric: (s) => s.wins,
  }),
  makeTieredAchievement({
    id: 'pro_slayer',
    title: '斩落大师',
    description: '击败职业大师 AI 或在职业紧袋赛台取胜 1 / 3 / 10 场',
    category: 'tour',
    tiers: [1, 3, 10],
    rewardChips: [120, 260, 560],
    metric: (s) => s.proAiWins + s.proTableWins,
  }),
  makeTieredAchievement({
    id: 'tour_champion',
    title: '巡回赛冠军',
    description: '在生涯巡回赛夺得 1 / 2 / 4 座冠军奖杯',
    category: 'tour',
    tiers: [1, 2, 4],
    rewardChips: [200, 450, 1000],
    metric: (s, eco) => Math.max(s.tourTitles, eco.trophies.length),
  }),
];

const CUE_STYLE_BY_ID = new Map<string, CueStyleDef>(CUE_STYLES.map((def) => [def.id, def]));
const HAND_GESTURE_BY_ID = new Map<string, HandGestureDef>(HAND_GESTURES.map((def) => [def.id, def]));
const HAND_ACCESSORY_BY_ID = new Map<string, HandAccessoryDef>(HAND_ACCESSORIES.map((def) => [def.id, def]));
const ACHIEVEMENT_BY_ID = new Map<string, AchievementDef>(ACHIEVEMENTS.map((def) => [def.id, def]));
const SHOT_TAG_SET = new Set<string>(SHOT_TAGS);

const LEGACY_ACHIEVEMENT_MAP: Readonly<
  Record<string, { targetId: AchievementId | null; minTier?: AchievementTierName }>
> = {
  sharpshooter_20: { targetId: 'first_pot', minTier: 'bronze' },
  century_pots: { targetId: 'first_pot', minTier: 'gold' },
  half_century: { targetId: 'break_25', minTier: 'silver' },
  win_streak_3: { targetId: null },
  veteran_5: { targetId: null },
  online_victor: { targetId: 'first_win', minTier: 'bronze' },
};

const UTF8_ENCODER = new TextEncoder();
const CONTROL_CHARS_GLOBAL = /[\u0000-\u001f\u007f]/g;
const CONTROL_CHAR_ANY = /[\u0000-\u001f\u007f]/;
const RECORD_ID_MAX = 128;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isCueStyleId(value: unknown): value is CueStyleId {
  return typeof value === 'string' && CUE_STYLE_BY_ID.has(value);
}

export function isHandGestureId(value: unknown): value is HandGestureId {
  return typeof value === 'string' && HAND_GESTURE_BY_ID.has(value);
}

export function isHandAccessoryId(value: unknown): value is HandAccessoryId {
  return typeof value === 'string' && HAND_ACCESSORY_BY_ID.has(value);
}

export function isAchievementId(value: unknown): value is AchievementId {
  return typeof value === 'string' && ACHIEVEMENT_BY_ID.has(value);
}

export function isAchievementTierName(value: unknown): value is AchievementTierName {
  return value === 'none' || value === 'bronze' || value === 'silver' || value === 'gold';
}

export function isExamGrade(value: unknown): value is ExamGrade {
  return value === 'none' || value === 'bronze' || value === 'silver' || value === 'gold' || value === 'master';
}

function isAiTier(value: unknown): value is AiTier {
  return value === 'club' || value === 'county' || value === 'pro';
}

export function isOfficialShotMode(mode: ProgressMode): boolean {
  return mode === 'ai' || mode === 'tour' || mode === 'online';
}

function isProgressMode(value: unknown): value is ProgressMode {
  return (
    value === 'practice' ||
    value === 'exam' ||
    value === 'ghost' ||
    value === 'daily' ||
    value === 'ai' ||
    value === 'tour' ||
    value === 'online'
  );
}

function isEconomyTxAction(value: unknown): value is EconomyTxAction {
  return (
    value === 'buy_item' ||
    value === 'tour_buy_in' ||
    value === 'chalk_refill' ||
    value === 'tip_reshape' ||
    value === 'club_stipend'
  );
}

export function getCueStyle(id: CueStyleId): CueStyleDef {
  return CUE_STYLE_BY_ID.get(id) ?? CUE_STYLES[0];
}

export function getHandGesture(id: HandGestureId): HandGestureDef {
  return HAND_GESTURE_BY_ID.get(id) ?? HAND_GESTURES[0];
}

export function getHandAccessory(id: HandAccessoryId): HandAccessoryDef {
  return HAND_ACCESSORY_BY_ID.get(id) ?? HAND_ACCESSORIES[0];
}

export function getAchievement(id: AchievementId): AchievementDef {
  return ACHIEVEMENT_BY_ID.get(id) ?? ACHIEVEMENTS[0];
}

export { MEME_USERNAMES };

export interface RandomUsernameOptions {
  readonly rng?: () => number;
  readonly exclude?: string | readonly string[];
}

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

function cloneRatingBook(book: RatingBook): RatingBook {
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

function cloneEconomy(economy: UserEconomy): UserEconomy {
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

function evaluateAchievementTier(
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

function maxTier(a: AchievementTierName, b: AchievementTierName): AchievementTierName {
  return ACHIEVEMENT_TIER_RANK[a] >= ACHIEVEMENT_TIER_RANK[b] ? a : b;
}

function computeTierRewardDelta(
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

export function summarizeShotTelemetry(
  variant: GameVariant,
  seat: number,
  preBreakPts: number,
  state: { phase: string; winner: number; turnChanges: number; breaker: number; breakPts: number },
  calls: readonly { k: string; ball?: number; pts?: number; kind?: string }[],
): { pots: number; hadFoul: boolean; snookerBreak: number; bigGold: boolean } {
  const hadFoul = calls.some(
    (c) => c.k === 'foul' || c.k === 'chaseFoul' || (c.k === 'chase' && c.kind === 'threeFouls'),
  );
  let pots = 0;
  if (!hadFoul) {
    if (variant === 'snooker') {
      for (const c of calls) {
        if (c.k === 'pot') {
          pots += c.ball !== undefined && isRed(c.ball) ? (c.pts ?? 1) : 1;
        }
      }
    } else if (state.breakPts > preBreakPts) {
      pots = state.breakPts - preBreakPts;
    }
  }
  const bigGold =
    calls.some((c) => c.k === 'chase' && c.kind === 'bigGold') ||
    (getVariant(variant).family === 'eightBall' &&
      state.phase === 'over' &&
      state.winner === seat &&
      state.turnChanges === 0 &&
      state.breaker === seat);
  return {
    pots,
    hadFoul,
    snookerBreak: variant === 'snooker' ? state.breakPts : 0,
    bigGold,
  };
}

function normalizeTpaPermille(rawTpa: number): number {
  if (!Number.isFinite(rawTpa) || rawTpa <= 0) return 0;
  if (rawTpa <= 1) return Math.min(1000, Math.round(rawTpa * 1000));
  return Math.min(1000, Math.round(rawTpa));
}

function examGradeReward(examId: ExamId, grade: ExamGrade): number {
  if (grade === 'none') return 0;
  return getExamDef(examId).rewardChips[grade];
}

export function validateProgressEventForProfile(
  profile: UserProfile,
  event: ProgressEvent,
): ProgressValidationResult {
  switch (event.kind) {
    case 'match': {
      if (event.prizeChips !== undefined && event.prizeChips > 0) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_reward',
          message: '普通对战不支持客户端自定义奖金筹码',
        };
      }
      return { ok: true };
    }

    case 'exam': {
      const def = getExamDef(event.examId);
      if (event.variant !== def.variant || event.score < 0 || event.score > 100) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_progress_event',
          message: '考级成绩或玩法与题目不匹配',
        };
      }
      if (event.grade !== gradeExamScore(event.examId, event.score)) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_reward',
          message: '考级评级与分数不符',
        };
      }
      return { ok: true };
    }

    case 'ghost': {
      const def = getGhostDef(event.ghostId);
      if (event.variant !== def.variant) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_progress_event',
          message: '幽灵赛玩法配置不匹配',
        };
      }
      return { ok: true };
    }

    case 'daily': {
      const meta = getDailyChallengeMeta(event.dateKey);
      if (event.variant !== meta.variant) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_progress_event',
          message: '每日残局玩法与当日题目不匹配',
        };
      }
      if (!event.cleared) {
        if (event.grade !== 'none') {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '未通关每日残局不可获得评级',
          };
        }
        if (event.rewardChips !== undefined && event.rewardChips > 0) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '未通关每日残局不可领取奖励',
          };
        }
      } else {
        const bestPossible = gradeDailyChallenge(event.shotsTaken, meta.parShots, true, false);
        if (EXAM_GRADE_RANK[event.grade] > EXAM_GRADE_RANK[bestPossible]) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '每日残局评级超出用杆对应上限',
          };
        }
        if (event.rewardChips !== undefined && event.rewardChips !== meta.rewardChips) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '每日残局奖励金额不合法',
          };
        }
      }
      return { ok: true };
    }

    case 'tour_match': {
      const ev = getTourEvent(event.eventId);
      if (event.variant !== ev.variant) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_progress_event',
          message: '巡回赛玩法与赛事定义不匹配',
        };
      }
      if (!event.won) {
        if (
          (event.prizeChips !== undefined && event.prizeChips > 0) ||
          (event.meritGain !== undefined && event.meritGain > 0) ||
          event.wonTitle === true ||
          (event.trophyId !== undefined && event.trophyId !== null)
        ) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '败场不可领取胜场奖金、积分或奖杯',
          };
        }
      } else {
        const authPrize = ev.roundPrizes[event.round];
        const authMerit = ev.roundMerit[event.round];
        if (event.prizeChips !== undefined && event.prizeChips !== authPrize) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '巡回赛奖金金额与权威配置不符',
          };
        }
        if (event.meritGain !== undefined && event.meritGain !== authMerit) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '巡回赛积分与权威配置不符',
          };
        }
        if (event.wonTitle === true && event.round !== 2) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '非决赛轮不可授予冠军头衔',
          };
        }
        if (
          event.trophyId !== undefined &&
          event.trophyId !== null &&
          (event.round !== 2 || event.trophyId !== ev.trophyId)
        ) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '奖杯与赛事或轮次不匹配',
          };
        }
      }
      if (profile.economy.orderOfMerit < ev.minOrderOfMerit) {
        return {
          ok: false,
          status: 403,
          error: 'insufficient_merit',
          message: `需要至少 ${ev.minOrderOfMerit} 奖金积分方可参与「${ev.title}」`,
        };
      }
      const active = profile.economy.activeTour ?? null;
      if (!active || active.eventId !== event.eventId) {
        return {
          ok: false,
          status: 403,
          error: 'tour_not_entered',
          message: `尚未完成「${ev.title}」报名缴费`,
        };
      }
      if (active.nextRound !== event.round) {
        return {
          ok: false,
          status: 403,
          error: 'invalid_tour_round',
          message: `当前巡回赛应进行第 ${active.nextRound + 1} 轮`,
        };
      }
      return { ok: true };
    }

    case 'economy_tx': {
      switch (event.action) {
        case 'buy_item': {
          if (event.amount !== undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '商店购买不可自定义金额',
            };
          }
          const itemKey = event.itemKey;
          const price = itemKey !== undefined ? SHOP_PRICES[itemKey] : undefined;
          if (itemKey === undefined || price === undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_progress_event',
              message: '未知商品编号',
            };
          }
          if (profile.economy.ownedItems.includes(itemKey)) {
            return {
              ok: false,
              status: 409,
              error: 'already_owned',
              message: '已拥有该装备',
            };
          }
          if (profile.economy.chips < price) {
            return {
              ok: false,
              status: 409,
              error: 'insufficient_chips',
              message: `筹码不足，购买需要 ${price} 筹码`,
            };
          }
          return { ok: true };
        }

        case 'tour_buy_in': {
          if (!event.eventId || !isTourEventId(event.eventId)) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_progress_event',
              message: '缺少有效的巡回赛赛事编号',
            };
          }
          const ev = getTourEvent(event.eventId);
          if (event.amount !== undefined && event.amount !== ev.buyIn) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '报名费金额与权威赛事配置不符',
            };
          }
          if (profile.economy.orderOfMerit < ev.minOrderOfMerit) {
            return {
              ok: false,
              status: 403,
              error: 'insufficient_merit',
              message: `需要至少 ${ev.minOrderOfMerit} 奖金积分方可报名「${ev.title}」`,
            };
          }
          if (profile.economy.chips < ev.buyIn) {
            return {
              ok: false,
              status: 409,
              error: 'insufficient_chips',
              message: `筹码不足，报名「${ev.title}」需要 ${ev.buyIn} 筹码`,
            };
          }
          return { ok: true };
        }

        case 'chalk_refill': {
          if (event.amount !== undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '巧粉补充费用由服务端权威固定，禁止自定义金额',
            };
          }
          if (profile.economy.chips < CHALK_REFILL_COST) {
            return {
              ok: false,
              status: 409,
              error: 'insufficient_chips',
              message: `筹码不足，补充巧粉需要 ${CHALK_REFILL_COST} 筹码`,
            };
          }
          return { ok: true };
        }

        case 'tip_reshape': {
          if (event.amount !== undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '皮头修整费用由服务端权威固定，禁止自定义金额',
            };
          }
          if (profile.economy.chips < TIP_RESHAPE_COST) {
            return {
              ok: false,
              status: 409,
              error: 'insufficient_chips',
              message: `筹码不足，修整皮头需要 ${TIP_RESHAPE_COST} 筹码`,
            };
          }
          return { ok: true };
        }

        case 'club_stipend': {
          if (event.amount !== undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '球房补贴金额由服务端固定',
            };
          }
          return { ok: true };
        }
      }
    }

    case 'etiquette': {
      if (event.mode === 'tour') {
        const active = profile.economy.activeTour ?? null;
        if (!active || getTourEvent(active.eventId).variant !== event.variant) {
          return {
            ok: false,
            status: 403,
            error: 'tour_not_entered',
            message: '尚未报名当前巡回赛，无法记录礼仪事件',
          };
        }
      }
      return { ok: true };
    }

    default:
      return { ok: true };
  }
}

export function tryApplyProgressEvent(
  profile: UserProfile,
  event: ProgressEvent,
  now: number = Date.now(),
): ProgressTryApplyResult {
  if (profile.recentRecordIds.includes(event.recordId)) {
    return {
      ok: true,
      result: {
        profile,
        unlocks: computeUnlockSnapshot(profile),
        newlyUnlocked: emptyNewlyUnlocked(),
        ratingDelta: 0,
        duplicate: true,
      },
    };
  }

  const validation = validateProgressEventForProfile(profile, event);
  if (!validation.ok) return validation;

  const beforeUnlocks = computeUnlockSnapshot(profile);
  const chipsBefore = profile.economy.chips;
  const trophiesBefore = new Set<TrophyId>(profile.economy.trophies);

  const isNonOfficialShot = event.kind === 'shot' && !isOfficialShotMode(event.mode);
  const recordVariant = !(isNonOfficialShot && event.mode !== 'practice');
  const nextVariants =
    recordVariant && !profile.stats.variantsPlayed.includes(event.variant)
      ? [...profile.stats.variantsPlayed, event.variant]
      : profile.stats.variantsPlayed.slice();

  const nextStats: UserStats = {
    ...profile.stats,
    variantsPlayed: nextVariants,
    ratings: cloneRatingBook(profile.stats.ratings),
  };
  const nextEconomy = cloneEconomy(profile.economy);
  const nextSportsmanship: SportsmanshipState = { ...profile.sportsmanship };
  const nextRecentRecordIds = [...profile.recentRecordIds, event.recordId].slice(-MAX_RECENT_RECORD_IDS);

  if (isNonOfficialShot) {
    if (event.mode === 'practice') {
      nextStats.practiceShots += 1;
    }
    const nextProfile: UserProfile = {
      schemaVersion: PROFILE_SCHEMA_VERSION,
      key: profile.key,
      username: profile.username,
      createdAt: profile.createdAt,
      updatedAt: now,
      stats: nextStats,
      economy: nextEconomy,
      unlockedAchievements: { ...profile.unlockedAchievements },
      achievementTiers: { ...profile.achievementTiers },
      loadout: { ...profile.loadout },
      sportsmanship: nextSportsmanship,
      recentRecordIds: nextRecentRecordIds,
    };
    return {
      ok: true,
      result: {
        profile: nextProfile,
        unlocks: computeUnlockSnapshot(nextProfile),
        newlyUnlocked: emptyNewlyUnlocked(),
        ratingDelta: 0,
        duplicate: false,
      },
    };
  }

  let ratingDelta = 0;

  switch (event.kind) {
    case 'shot': {
      nextStats.totalShots += 1;
      nextStats.totalPots += event.pots;
      nextStats.bestSnookerBreak = Math.max(nextStats.bestSnookerBreak, event.snookerBreak);
      nextStats.bestPotStreak = Math.max(nextStats.bestPotStreak, event.potStreak);

      nextEconomy.chalkCondition = Math.max(0, nextEconomy.chalkCondition - 2);
      nextEconomy.tipHealth = Math.max(0, nextEconomy.tipHealth - 1);

      const tagSet = new Set<ShotTag>(event.tags ?? []);
      if (event.bigGold || tagSet.has('big_gold')) nextStats.bigGolds += 1;
      if (event.smallGold || tagSet.has('small_gold')) nextStats.smallGolds += 1;
      if (event.goldenBreak || tagSet.has('golden_break')) nextStats.goldenBreaks += 1;
      if (event.respotBlackWin || tagSet.has('respot_black_win')) nextStats.respotBlackWins += 1;
      if (event.totalClearance || tagSet.has('total_clearance')) nextStats.totalClearances += 1;
      if (event.comebackSnookers || tagSet.has('comeback_snookers')) nextStats.comebackSnookerWins += 1;

      if (tagSet.has('century_break')) nextStats.centuries += 1;
      if (tagSet.has('maximum_147')) nextStats.maximum147s += 1;
      if (tagSet.has('bank_shot')) nextStats.bankPots += 1;
      if (tagSet.has('plant_combo')) nextStats.plantPots += 1;
      if (tagSet.has('thin_cut')) nextStats.thinCutPots += 1;
      if (tagSet.has('kick_escape')) nextStats.kickEscapes += 1;
      if (tagSet.has('snooker_laid')) nextStats.snookersLaid += 1;
      if (tagSet.has('snooker_escaped')) nextStats.snookersEscaped += 1;
      if (tagSet.has('power_screw')) nextStats.powerScrews += 1;
      if (tagSet.has('free_ball_pot')) nextStats.freeBallPots += 1;

      if (event.longPotMade || tagSet.has('long_pot')) {
        nextStats.longPotsMade += 1;
        nextStats.longPotAttempts += 1;
      } else if (event.longPotAttempt) {
        nextStats.longPotAttempts += 1;
      }

      if (event.safetySuccess || tagSet.has('safety_success')) {
        nextStats.safetySuccesses += 1;
        nextStats.safetyAttempts += 1;
      } else if (event.safetyAttempt) {
        nextStats.safetyAttempts += 1;
      }

      if (event.tpaMade !== undefined) nextStats.tpaMade += event.tpaMade;
      if (event.tpaErrors !== undefined) nextStats.tpaErrors += event.tpaErrors;
      break;
    }

    case 'frame': {
      if (event.won) {
        nextStats.framesWon += 1;
        if (event.cleanFrame) nextStats.cleanFramesWon += 1;
      } else {
        nextStats.framesLost += 1;
      }
      if (event.bigGold) nextStats.bigGolds += 1;
      if (event.smallGold) nextStats.smallGolds += 1;
      if (event.goldenBreak) nextStats.goldenBreaks += 1;
      if (event.respotBlackWin) nextStats.respotBlackWins += 1;
      if (event.totalClearance) nextStats.totalClearances += 1;
      if (event.comebackSnookers) nextStats.comebackSnookerWins += 1;
      break;
    }

    case 'match': {
      nextStats.matchesPlayed += 1;
      if (event.won) {
        nextStats.wins += 1;
        nextStats.currentWinStreak += 1;
        nextStats.bestWinStreak = Math.max(nextStats.bestWinStreak, nextStats.currentWinStreak);
        if (event.mode === 'ai') {
          nextStats.aiWins += 1;
          if (event.aiDifficulty === 'pro') nextStats.proAiWins += 1;
        } else {
          nextStats.onlineWins += 1;
        }
        if (event.tableTier === 'pro') nextStats.proTableWins += 1;
      } else {
        nextStats.losses += 1;
        nextStats.currentWinStreak = 0;
        if (event.mode === 'ai') {
          nextStats.aiLosses += 1;
        } else {
          nextStats.onlineLosses += 1;
        }
      }

      if (event.framesWon !== undefined) nextStats.framesWon += event.framesWon;
      if (event.framesLost !== undefined) nextStats.framesLost += event.framesLost;
      if (event.bestSnookerBreak !== undefined) {
        nextStats.bestSnookerBreak = Math.max(nextStats.bestSnookerBreak, event.bestSnookerBreak);
      }
      if (event.bestPotStreak !== undefined) {
        nextStats.bestPotStreak = Math.max(nextStats.bestPotStreak, event.bestPotStreak);
      }
      if (event.totalPots !== undefined) nextStats.totalPots += event.totalPots;
      if (event.totalShots !== undefined) nextStats.totalShots += event.totalShots;
      if (event.cleanFramesWon !== undefined) nextStats.cleanFramesWon += event.cleanFramesWon;
      if (event.bigGolds !== undefined) nextStats.bigGolds += event.bigGolds;
      if (event.smallGolds !== undefined) nextStats.smallGolds += event.smallGolds;
      if (event.goldenBreaks !== undefined) nextStats.goldenBreaks += event.goldenBreaks;
      if (event.matchTpa !== undefined) {
        nextStats.bestMatchTpa = Math.max(nextStats.bestMatchTpa, normalizeTpaPermille(event.matchTpa));
      }

      const isAi = event.mode === 'ai';
      const opponentRating =
        event.opponentRating ?? (isAi && event.aiDifficulty ? AI_TIER_RATING[event.aiDifficulty] : INITIAL_RATING);
      const side = isAi ? nextStats.ratings.ai : nextStats.ratings.online;
      const update = computeRatingUpdate(side[event.variant], opponentRating, event.won, isAi);
      side[event.variant] = update.next;
      ratingDelta = update.delta;
      nextStats.rating = Math.max(MIN_RATING, nextStats.rating + ratingDelta);
      Object.assign(nextSportsmanship, applyCleanMatchSportsmanship(nextSportsmanship, Boolean(event.hadFlukeSnub)));
      break;
    }

    case 'exam': {
      const authGrade = gradeExamScore(event.examId, event.score);
      const prev = nextEconomy.examBest[event.examId];
      const prevGrade: ExamGrade = prev?.bestGrade ?? 'none';
      const bestGrade: ExamGrade =
        EXAM_GRADE_RANK[authGrade] >= EXAM_GRADE_RANK[prevGrade] ? authGrade : prevGrade;
      nextEconomy.examBest[event.examId] = {
        bestScore: Math.max(prev?.bestScore ?? 0, event.score),
        bestGrade,
        attempts: (prev?.attempts ?? 0) + 1,
        updatedAt: now,
      };
      const prevReward = examGradeReward(event.examId, prevGrade);
      const newReward = examGradeReward(event.examId, bestGrade);
      const gain = Math.max(0, newReward - prevReward);
      if (gain > 0) {
        nextEconomy.chips += gain;
        nextEconomy.lifetimeEarned += gain;
      }
      break;
    }

    case 'ghost': {
      nextStats.bestGhostStreak = Math.max(nextStats.bestGhostStreak, event.bestStreak);
      if (event.won) {
        nextStats.ghostWins += 1;
        nextEconomy.ghostWinsById[event.ghostId] = (nextEconomy.ghostWinsById[event.ghostId] ?? 0) + 1;
        if (event.tableTier === 'pro') nextStats.proTableWins += 1;
        const reward = getGhostDef(event.ghostId).rewardChipsPerWin;
        nextEconomy.chips += reward;
        nextEconomy.lifetimeEarned += reward;
      }
      break;
    }

    case 'daily': {
      const meta = getDailyChallengeMeta(event.dateKey);
      const prev = nextEconomy.dailyHistory[event.dateKey];
      const firstClear = event.cleared && !prev?.cleared;
      if (firstClear) {
        nextStats.dailyClears += 1;
        const reward = meta.rewardChips;
        if (reward > 0) {
          nextEconomy.chips += reward;
          nextEconomy.lifetimeEarned += reward;
        }
      }
      const prevBestGrade: ExamGrade = prev?.grade ?? 'none';
      const bestGrade =
        EXAM_GRADE_RANK[event.grade] >= EXAM_GRADE_RANK[prevBestGrade] ? event.grade : prevBestGrade;
      nextEconomy.dailyHistory[event.dateKey] = {
        shotsTaken:
          prev && prev.cleared
            ? event.cleared
              ? Math.min(prev.shotsTaken, event.shotsTaken)
              : prev.shotsTaken
            : event.shotsTaken,
        grade: bestGrade,
        cleared: Boolean(prev?.cleared || event.cleared),
        completedAt: prev?.cleared ? prev.completedAt : now,
      };
      break;
    }

    case 'tour_match': {
      const ev = getTourEvent(event.eventId);
      const opp = ev.opponents[event.round];
      const aiDifficulty = opp.difficulty;
      const opponentRating = opp.rating;
      const tableTier = ev.tableTier;

      nextStats.matchesPlayed += 1;
      if (event.won) {
        nextStats.wins += 1;
        nextStats.aiWins += 1;
        nextStats.currentWinStreak += 1;
        nextStats.bestWinStreak = Math.max(nextStats.bestWinStreak, nextStats.currentWinStreak);
        if (aiDifficulty === 'pro') nextStats.proAiWins += 1;
        if (tableTier === 'pro') nextStats.proTableWins += 1;

        const prize = Math.round(ev.roundPrizes[event.round] * sportsmanshipRewardMultiplier(nextSportsmanship));
        const merit = ev.roundMerit[event.round];
        if (prize > 0) {
          nextEconomy.chips += prize;
          nextEconomy.lifetimeEarned += prize;
        }
        if (merit > 0) {
          nextEconomy.orderOfMerit += merit;
        }

        if (event.round === 2) {
          nextStats.tourTitles += 1;
          if (!nextEconomy.trophies.includes(ev.trophyId)) {
            nextEconomy.trophies.push(ev.trophyId);
          }
          nextEconomy.activeTour = null;
        } else {
          nextEconomy.activeTour = {
            eventId: ev.id,
            nextRound: (event.round + 1) as 0 | 1 | 2,
            enteredAt: nextEconomy.activeTour?.enteredAt ?? now,
          };
        }
      } else {
        nextStats.losses += 1;
        nextStats.aiLosses += 1;
        nextStats.currentWinStreak = 0;
        nextEconomy.activeTour = null;
      }

      const update = computeRatingUpdate(nextStats.ratings.ai[ev.variant], opponentRating, event.won, true);
      nextStats.ratings.ai[ev.variant] = update.next;
      ratingDelta = update.delta;
      nextStats.rating = Math.max(MIN_RATING, nextStats.rating + ratingDelta);
      Object.assign(nextSportsmanship, applyCleanMatchSportsmanship(nextSportsmanship, Boolean(event.hadFlukeSnub)));
      break;
    }

    case 'etiquette': {
      const updated = applyEtiquetteOutcome(nextSportsmanship, event.outcome);
      Object.assign(nextSportsmanship, updated.next);
      break;
    }

    case 'economy_tx': {
      switch (event.action) {
        case 'buy_item': {
          const itemKey = event.itemKey!;
          const price = SHOP_PRICES[itemKey];
          nextEconomy.chips -= price;
          nextEconomy.lifetimeSpent += price;
          nextEconomy.ownedItems.push(itemKey);
          break;
        }
        case 'tour_buy_in': {
          const ev = getTourEvent(event.eventId!);
          nextEconomy.chips -= ev.buyIn;
          nextEconomy.lifetimeSpent += ev.buyIn;
          nextEconomy.activeTour = {
            eventId: ev.id,
            nextRound: 0,
            enteredAt: now,
          };
          break;
        }
        case 'chalk_refill': {
          nextEconomy.chips -= CHALK_REFILL_COST;
          nextEconomy.lifetimeSpent += CHALK_REFILL_COST;
          nextEconomy.chalkCondition = 100;
          break;
        }
        case 'tip_reshape': {
          nextEconomy.chips -= TIP_RESHAPE_COST;
          nextEconomy.lifetimeSpent += TIP_RESHAPE_COST;
          nextEconomy.tipHealth = 100;
          break;
        }
        case 'club_stipend': {
          if (nextEconomy.chips < FREE_CLUB_STIPEND_FLOOR) {
            const topUp = FREE_CLUB_STIPEND_FLOOR - nextEconomy.chips;
            nextEconomy.chips = FREE_CLUB_STIPEND_FLOOR;
            nextEconomy.lifetimeEarned += topUp;
          }
          break;
        }
      }
      break;
    }
  }

  const nextUnlockedAchievements: Partial<Record<AchievementId, number>> = {
    ...profile.unlockedAchievements,
  };
  const nextAchievementTiers: Partial<Record<AchievementId, AchievementTierName>> = {
    ...profile.achievementTiers,
  };

  for (const def of ACHIEVEMENTS) {
    const prevRecordedAt = nextUnlockedAchievements[def.id];
    const prevTier: AchievementTierName =
      nextAchievementTiers[def.id] ??
      (typeof prevRecordedAt === 'number' ? (def.singleTier ? 'gold' : 'bronze') : 'none');
    const computedTier = evaluateAchievementTier(def, nextStats, nextEconomy);
    if (ACHIEVEMENT_TIER_RANK[computedTier] > ACHIEVEMENT_TIER_RANK[prevTier]) {
      if (prevRecordedAt === undefined) {
        nextUnlockedAchievements[def.id] = now;
      }
      nextAchievementTiers[def.id] = computedTier;
      const reward = Math.round(
        computeTierRewardDelta(def, prevTier, computedTier) * sportsmanshipRewardMultiplier(nextSportsmanship),
      );
      if (reward > 0) {
        nextEconomy.chips += reward;
        nextEconomy.lifetimeEarned += reward;
      }
    }
  }

  const nextProfile: UserProfile = {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    key: profile.key,
    username: profile.username,
    createdAt: profile.createdAt,
    updatedAt: now,
    stats: nextStats,
    economy: nextEconomy,
    unlockedAchievements: nextUnlockedAchievements,
    achievementTiers: nextAchievementTiers,
    loadout: { ...profile.loadout },
    sportsmanship: nextSportsmanship,
    recentRecordIds: nextRecentRecordIds,
  };

  const afterUnlocks = computeUnlockSnapshot(nextProfile);
  const newlyUnlocked = diffUnlockSnapshots(beforeUnlocks, afterUnlocks);
  newlyUnlocked.trophies = nextEconomy.trophies.filter((t) => !trophiesBefore.has(t));
  newlyUnlocked.chipsDelta = nextEconomy.chips - chipsBefore;

  return {
    ok: true,
    result: {
      profile: nextProfile,
      unlocks: afterUnlocks,
      newlyUnlocked,
      ratingDelta,
      duplicate: false,
    },
  };
}

export function applyProgressEvent(
  profile: UserProfile,
  event: ProgressEvent,
  now: number = Date.now(),
): ProgressApplyResult {
  const applied = tryApplyProgressEvent(profile, event, now);
  if (applied.ok) return applied.result;
  return {
    profile,
    unlocks: computeUnlockSnapshot(profile),
    newlyUnlocked: emptyNewlyUnlocked(),
    ratingDelta: 0,
    duplicate: false,
  };
}

function sanitizeLoadoutWithUnlocks(profile: UserProfile, unlocks: UnlockSnapshot): UserLoadout {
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

function summarizeRatingSide(
  side: Record<GameVariant, DisciplineRating>,
  fallbackWins: number,
  fallbackLosses: number,
): { rating: number; matchesPlayed: number; wins: number; losses: number; robustness: number } {
  let wins = 0;
  let losses = 0;
  let robustness = 0;
  let weightedSum = 0;
  for (const v of GAME_VARIANTS) {
    const b = side[v];
    const played = b.wins + b.losses;
    wins += b.wins;
    losses += b.losses;
    robustness += b.robustness;
    if (played > 0) {
      weightedSum += b.rating * Math.max(1, b.robustness);
    }
  }
  const matchesPlayed = wins + losses;
  if (matchesPlayed === 0) {
    const fbMatches = fallbackWins + fallbackLosses;
    return {
      rating: INITIAL_RATING,
      matchesPlayed: fbMatches,
      wins: fallbackWins,
      losses: fallbackLosses,
      robustness: fbMatches,
    };
  }
  const rating = robustness > 0 ? Math.round(weightedSum / robustness) : INITIAL_RATING;
  return { rating, matchesPlayed, wins, losses, robustness };
}

function scopedRecord(
  stats: UserStats,
  scope: LeaderboardScope,
  variant: LeaderboardVariant,
): { rating: number; matchesPlayed: number; wins: number; losses: number; robustness: number } {
  if (variant !== 'all') {
    const on = stats.ratings.online[variant];
    const ai = stats.ratings.ai[variant];
    if (scope === 'online') {
      return {
        rating: on.rating,
        matchesPlayed: on.wins + on.losses,
        wins: on.wins,
        losses: on.losses,
        robustness: on.robustness,
      };
    }
    if (scope === 'ai') {
      return {
        rating: ai.rating,
        matchesPlayed: ai.wins + ai.losses,
        wins: ai.wins,
        losses: ai.losses,
        robustness: ai.robustness,
      };
    }
    const onPlayed = on.wins + on.losses;
    const aiPlayed = ai.wins + ai.losses;
    const wins = on.wins + ai.wins;
    const losses = on.losses + ai.losses;
    const robustness = on.robustness + ai.robustness;
    let rating = INITIAL_RATING;
    if (onPlayed > 0 && aiPlayed > 0) {
      rating = Math.round((on.rating * on.robustness + ai.rating * ai.robustness) / Math.max(1, robustness));
    } else if (onPlayed > 0) {
      rating = on.rating;
    } else if (aiPlayed > 0) {
      rating = ai.rating;
    }
    return { rating, matchesPlayed: wins + losses, wins, losses, robustness };
  }

  if (scope === 'online') {
    return summarizeRatingSide(stats.ratings.online, stats.onlineWins, stats.onlineLosses);
  }
  if (scope === 'ai') {
    return summarizeRatingSide(stats.ratings.ai, stats.aiWins, stats.aiLosses);
  }
  let robustness = 0;
  for (const v of GAME_VARIANTS) {
    robustness += stats.ratings.online[v].robustness + stats.ratings.ai[v].robustness;
  }
  return {
    rating: stats.rating,
    matchesPlayed: stats.matchesPlayed,
    wins: stats.wins,
    losses: stats.losses,
    robustness: Math.max(robustness, stats.matchesPlayed),
  };
}

function compareLeaderboardEntries(a: LeaderboardEntry, b: LeaderboardEntry): number {
  if (b.rating !== a.rating) return b.rating - a.rating;
  if (b.wins !== a.wins) return b.wins - a.wins;
  if (b.winRate !== a.winRate) return b.winRate - a.winRate;
  if (b.tpa !== a.tpa) return b.tpa - a.tpa;
  if (b.bestSnookerBreak !== a.bestSnookerBreak) return b.bestSnookerBreak - a.bestSnookerBreak;
  if (b.totalPots !== a.totalPots) return b.totalPots - a.totalPots;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

export function buildLeaderboard(
  profiles: Iterable<UserProfile>,
  scope: LeaderboardScope,
  viewerKey: UserKey | null = null,
  limit = 50,
  variant: LeaderboardVariant = 'all',
): LeaderboardResponse {
  const rawEntries: LeaderboardEntry[] = [];

  for (const profile of profiles) {
    const rec = scopedRecord(profile.stats, scope, variant);
    if (rec.matchesPlayed <= 0) continue;
    const unlocks = computeUnlockSnapshot(profile);
    const loadout = sanitizeLoadoutWithUnlocks(profile, unlocks);
    rawEntries.push({
      rank: 0,
      key: profile.key,
      username: profile.username,
      rating: rec.rating,
      matchesPlayed: rec.matchesPlayed,
      wins: rec.wins,
      losses: rec.losses,
      winRate: rec.wins / rec.matchesPlayed,
      tpa: computeTpa(profile.stats.tpaMade, profile.stats.tpaErrors),
      robustness: rec.robustness,
      established: rec.robustness >= ROBUSTNESS_ESTABLISHED,
      orderOfMerit: profile.economy.orderOfMerit,
      trophyCount: profile.economy.trophies.length,
      bestSnookerBreak: profile.stats.bestSnookerBreak,
      bestPotStreak: profile.stats.bestPotStreak,
      bestWinStreak: profile.stats.bestWinStreak,
      totalPots: profile.stats.totalPots,
      achievementCount: unlocks.unlockedAchievementCount,
      cueStyle: loadout.cueStyle,
      handGesture: loadout.handGesture,
      bridgeAccessory: loadout.bridgeAccessory,
      updatedAt: profile.updatedAt,
    });
  }

  rawEntries.sort(compareLeaderboardEntries);

  let viewer: LeaderboardEntry | null = null;
  for (let i = 0; i < rawEntries.length; i++) {
    rawEntries[i].rank = i + 1;
    if (viewerKey !== null && rawEntries[i].key === viewerKey) {
      viewer = rawEntries[i];
    }
  }

  const cappedLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 50;

  return {
    scope,
    variant,
    totalPlayers: rawEntries.length,
    entries: rawEntries.slice(0, cappedLimit),
    viewer,
  };
}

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
    } else if (v !== 'cards') {
      return null;
    }
    if (rawAi !== undefined) {
      const ai = parseDisciplineRating(rawAi);
      if (!ai) return null;
      book.ai[v] = ai;
    } else if (v !== 'cards') {
      return null;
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
      !isNonNegInt(v.bestScore, 200) ||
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
  const rawAccessory = raw.loadout.bridgeAccessory === 'cigarette' ? 'none' : raw.loadout.bridgeAccessory;
  if (
    !isCueStyleId(raw.loadout.cueStyle) ||
    !isHandAccessoryId(rawAccessory) ||
    !isHandGestureId(raw.loadout.handGesture)
  ) {
    return null;
  }
  const breakCue =
    raw.loadout.breakCue === undefined
      ? DEFAULT_LOADOUT.breakCue
      : isBreakCueId(raw.loadout.breakCue)
        ? raw.loadout.breakCue
        : null;
  const tipId =
    raw.loadout.tipId === undefined
      ? DEFAULT_LOADOUT.tipId
      : isCueTipId(raw.loadout.tipId)
        ? raw.loadout.tipId
        : null;
  const chalkId =
    raw.loadout.chalkId === undefined
      ? DEFAULT_LOADOUT.chalkId
      : isChalkBrandId(raw.loadout.chalkId)
        ? raw.loadout.chalkId
        : null;
  const restStyle =
    raw.loadout.restStyle === undefined
      ? DEFAULT_LOADOUT.restStyle
      : isRestStyleId(raw.loadout.restStyle)
        ? raw.loadout.restStyle
        : null;
  const clothStyle =
    raw.loadout.clothStyle === undefined
      ? DEFAULT_LOADOUT.clothStyle
      : isClothStyleId(raw.loadout.clothStyle)
        ? raw.loadout.clothStyle
        : null;
  const cigaretteId =
    raw.loadout.cigaretteId === undefined
      ? DEFAULT_LOADOUT.cigaretteId
      : isCigaretteBrandId(raw.loadout.cigaretteId)
        ? raw.loadout.cigaretteId
        : null;

  if (!breakCue || !tipId || !chalkId || !restStyle || !clothStyle || !cigaretteId) return null;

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
      cueStyle: raw.loadout.cueStyle,
      breakCue,
      tipId,
      chalkId,
      restStyle,
      clothStyle,
      bridgeAccessory: rawAccessory,
      handGesture: raw.loadout.handGesture,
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

export {
  BREAK_CUE_IDS,
  CHALK_BRAND_IDS,
  CIGARETTE_BRAND_IDS,
  CLOTH_STYLE_IDS,
  CUE_TIP_IDS,
  REST_STYLE_IDS,
  getCigaretteBrand,
  isCigaretteBrandId,
};
