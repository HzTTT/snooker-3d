import type { UserKey } from '../branded.ts';
import { DEFAULT_CIGARETTE_ID } from '../cigarettes.ts';
import type { CigaretteBrandId } from '../cigarettes.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueBagSpec,
  CueTipId,
  RestStyleId,
  TableTierId,
} from '../equipment.ts';
import type { EtiquetteResolutionKind, FlukeReason, SportsmanshipState } from '../etiquette.ts';
import type { ExamGrade, ExamId, GhostId, TourEventId, TrophyId } from '../modes.ts';
import type { ShotTag } from '../telemetry.ts';
import type { GameVariant } from '../variants.ts';
import type {
  CueStyleId,
  CueVisualPattern,
  HandAccessoryId,
  HandGestureId,
  HandicapPlan,
} from './ids.ts';

export type {
  CueStyleId,
  CueVisualPattern,
  HandAccessoryId,
  HandGestureId,
  HandicapPlan,
  UserKey,
};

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

export interface RandomUsernameOptions {
  readonly rng?: () => number;
  readonly exclude?: string | readonly string[];
}
