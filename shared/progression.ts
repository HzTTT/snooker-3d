import { isRed } from './constants.ts';
import { NAME_MAX } from './protocol.ts';
import { GAME_VARIANTS, isGameVariant } from './variants.ts';
import type { GameVariant } from './variants.ts';

export type UserKey = string & { readonly __brand: 'UserKey' };

export interface NormalizedUser {
  readonly username: string;
  readonly key: UserKey;
}

export type CueStyleId = 'classic' | 'maple' | 'rosewood' | 'carbon' | 'ivory' | 'imperial';
export type CueVisualPattern = 'ash4' | 'maple4' | 'rosewood4' | 'carbon' | 'ivory6' | 'imperial6';
export type HandGestureId = 'classic-open' | 'closed-loop' | 'rhythm-tap' | 'master-arch';
export type HandAccessoryId = 'none' | 'cigarette' | 'glove' | 'watch' | 'beads';
export type AchievementId =
  | 'first_pot'
  | 'sharpshooter_20'
  | 'century_pots'
  | 'break_25'
  | 'half_century'
  | 'first_win'
  | 'win_streak_3'
  | 'veteran_5'
  | 'pro_slayer'
  | 'online_victor'
  | 'all_rounder'
  | 'clean_frame';
export type AchievementCategory = 'skill' | 'break' | 'versus' | 'mastery';
export type AiTier = 'club' | 'county' | 'pro';
export type MatchKind = 'ai' | 'online';
export type LeaderboardScope = 'all' | 'online' | 'ai';

export const INITIAL_RATING = 1000;
export const MIN_RATING = 600;
export const MAX_RECENT_RECORD_IDS = 64;
export const AI_TIER_RATING: Readonly<Record<AiTier, number>> = {
  club: 900,
  county: 1100,
  pro: 1350,
};

export interface UserStats {
  totalShots: number;
  totalPots: number;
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
  variantsPlayed: GameVariant[];
  rating: number;
}

export interface UserLoadout {
  cueStyle: CueStyleId;
  bridgeAccessory: HandAccessoryId;
  handGesture: HandGestureId;
}

export const DEFAULT_LOADOUT: Readonly<UserLoadout> = {
  cueStyle: 'classic',
  bridgeAccessory: 'none',
  handGesture: 'classic-open',
};

export interface UserProfile {
  key: UserKey;
  username: string;
  createdAt: number;
  updatedAt: number;
  stats: UserStats;
  unlockedAchievements: Partial<Record<AchievementId, number>>;
  loadout: UserLoadout;
  recentRecordIds: string[];
}

export interface UnlockProgress {
  readonly unlocked: boolean;
  readonly current: number;
  readonly target: number;
}

export interface UnlockCondition {
  readonly description: string;
  readonly evaluate: (stats: UserStats, achievementCount: number) => UnlockProgress;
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

export interface AchievementDef {
  readonly id: AchievementId;
  readonly title: string;
  readonly description: string;
  readonly category: AchievementCategory;
  readonly unlock: UnlockCondition;
}

export interface UnlockItemStatus<T extends string> {
  id: T;
  unlocked: boolean;
  current: number;
  target: number;
  description: string;
}

export interface AchievementStatus {
  id: AchievementId;
  title: string;
  description: string;
  category: AchievementCategory;
  unlocked: boolean;
  unlockedAt: number | null;
  current: number;
  target: number;
}

export interface UnlockSnapshot {
  cues: UnlockItemStatus<CueStyleId>[];
  gestures: UnlockItemStatus<HandGestureId>[];
  accessories: UnlockItemStatus<HandAccessoryId>[];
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
  gestures: HandGestureId[];
  accessories: HandAccessoryId[];
}

export type ProgressEvent =
  | {
      kind: 'shot';
      recordId: string;
      variant: GameVariant;
      mode: 'practice' | 'ai' | 'online';
      pots: number;
      snookerBreak: number;
      potStreak: number;
      bigGold?: boolean;
    }
  | {
      kind: 'frame';
      recordId: string;
      variant: GameVariant;
      mode: MatchKind;
      won: boolean;
      cleanFrame: boolean;
      bigGold?: boolean;
    }
  | {
      kind: 'match';
      recordId: string;
      variant: GameVariant;
      mode: MatchKind;
      won: boolean;
      opponentRating?: number;
      aiDifficulty?: AiTier;
      framesWon?: number;
      framesLost?: number;
      bestSnookerBreak?: number;
      bestPotStreak?: number;
      totalPots?: number;
      totalShots?: number;
      cleanFramesWon?: number;
      bigGolds?: number;
    };

export interface ProgressApplyResult {
  profile: UserProfile;
  unlocks: UnlockSnapshot;
  newlyUnlocked: NewlyUnlocked;
  ratingDelta: number;
  duplicate: boolean;
}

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
  totalPlayers: number;
  entries: LeaderboardEntry[];
  viewer: LeaderboardEntry | null;
}

interface UnlockBranch {
  readonly current: (stats: UserStats, achievementCount: number) => number;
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
  current: (stats: UserStats, achievementCount: number) => number,
  target: number,
): UnlockCondition {
  return {
    description,
    evaluate: (stats, achievementCount) => {
      const value = Math.max(0, current(stats, achievementCount));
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
    evaluate: (stats, achievementCount) => {
      let best: UnlockProgress | null = null;
      let bestRatio = -1;
      for (const branch of branches) {
        const value = Math.max(0, branch.current(stats, achievementCount));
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
    unlock: thresholdCondition('累计进袋 3 颗球', (s) => s.totalPots, 3),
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
    unlock: thresholdCondition('累计进袋 5 颗球', (s) => s.totalPots, 5),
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
    id: 'cigarette',
    label: '指间香烟',
    shortLabel: '香烟',
    subtitle: '老派球房风范，青烟袅袅从容出杆',
    unlock: thresholdCondition('赢下 1 场对战', (s) => s.wins, 1),
  },
  {
    id: 'beads',
    label: '沉香手串',
    shortLabel: '手串',
    subtitle: '十四颗沉香木手串配翡翠戒环',
    unlock: anyOfCondition('累计进袋 15 球或体验 2 种玩法', [
      { current: (s) => s.totalPots, target: 15 },
      { current: (s) => s.variantsPlayed.length, target: 2 },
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

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    id: 'first_pot',
    title: '首开记录',
    description: '累计进袋 1 颗球',
    category: 'skill',
    unlock: thresholdCondition('累计进袋 1 颗球', (s) => s.totalPots, 1),
  },
  {
    id: 'sharpshooter_20',
    title: '准星初成',
    description: '累计进袋 20 颗球',
    category: 'skill',
    unlock: thresholdCondition('累计进袋 20 颗球', (s) => s.totalPots, 20),
  },
  {
    id: 'century_pots',
    title: '百球猎手',
    description: '累计进袋 100 颗球',
    category: 'skill',
    unlock: thresholdCondition('累计进袋 100 颗球', (s) => s.totalPots, 100),
  },
  {
    id: 'break_25',
    title: '流畅连击',
    description: '单杆 25 分或连进 4 球',
    category: 'break',
    unlock: anyOfCondition('单杆 25 分或连进 4 球', [
      { current: (s) => s.bestSnookerBreak, target: 25 },
      { current: (s) => s.bestPotStreak, target: 4 },
    ]),
  },
  {
    id: 'half_century',
    title: '单杆破五十',
    description: '单杆 50 分或连进 6 球',
    category: 'break',
    unlock: anyOfCondition('单杆 50 分或连进 6 球', [
      { current: (s) => s.bestSnookerBreak, target: 50 },
      { current: (s) => s.bestPotStreak, target: 6 },
    ]),
  },
  {
    id: 'first_win',
    title: '首胜到手',
    description: '赢下 1 场对战',
    category: 'versus',
    unlock: thresholdCondition('赢下 1 场对战', (s) => s.wins, 1),
  },
  {
    id: 'win_streak_3',
    title: '三连胜气势',
    description: '达成对战 3 连胜',
    category: 'versus',
    unlock: thresholdCondition('达成对战 3 连胜', (s) => s.bestWinStreak, 3),
  },
  {
    id: 'veteran_5',
    title: '球厅常客',
    description: '累计完成 5 场对战',
    category: 'versus',
    unlock: thresholdCondition('累计完成 5 场对战', (s) => s.matchesPlayed, 5),
  },
  {
    id: 'pro_slayer',
    title: '斩落大师',
    description: '击败职业大师难度 AI',
    category: 'mastery',
    unlock: thresholdCondition('击败职业大师难度 AI', (s) => s.proAiWins, 1),
  },
  {
    id: 'online_victor',
    title: '联机称雄',
    description: '赢下 1 场在线联机对战',
    category: 'versus',
    unlock: thresholdCondition('赢下 1 场在线联机对战', (s) => s.onlineWins, 1),
  },
  {
    id: 'all_rounder',
    title: '全能球手',
    description: '体验 3 种不同的台球玩法',
    category: 'mastery',
    unlock: thresholdCondition('体验 3 种不同的台球玩法', (s) => s.variantsPlayed.length, 3),
  },
  {
    id: 'clean_frame',
    title: '零失误清局',
    description: '零犯规赢下 1 局对战',
    category: 'mastery',
    unlock: thresholdCondition('零犯规赢下 1 局对战', (s) => s.cleanFramesWon, 1),
  },
];

const CUE_STYLE_BY_ID = new Map<string, CueStyleDef>(CUE_STYLES.map((def) => [def.id, def]));
const HAND_GESTURE_BY_ID = new Map<string, HandGestureDef>(HAND_GESTURES.map((def) => [def.id, def]));
const HAND_ACCESSORY_BY_ID = new Map<string, HandAccessoryDef>(HAND_ACCESSORIES.map((def) => [def.id, def]));
const ACHIEVEMENT_BY_ID = new Map<string, AchievementDef>(ACHIEVEMENTS.map((def) => [def.id, def]));

const UTF8_ENCODER = new TextEncoder();
const CONTROL_CHARS_GLOBAL = /[\u0000-\u001f\u007f]/g;
const CONTROL_CHAR_ANY = /[\u0000-\u001f\u007f]/;
const RECORD_ID_MAX = 128;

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

function isAiTier(value: unknown): value is AiTier {
  return value === 'club' || value === 'county' || value === 'pro';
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

export interface RandomUsernameOptions {
  readonly rng?: () => number;
  readonly exclude?: string;
}

const RANDOM_USERNAME_PREFIX = '球手';
const RANDOM_USERNAME_MIN = 100_000;
const RANDOM_USERNAME_SPAN = 900_000;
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

export function generateRandomUsername(options?: RandomUsernameOptions): string {
  const rng = options?.rng ?? defaultRandomUnit;
  const excludeKey = options?.exclude !== undefined ? (normalizeUsername(options.exclude)?.key ?? null) : null;
  let digits = RANDOM_USERNAME_MIN;
  for (let attempt = 0; attempt < RANDOM_USERNAME_MAX_ATTEMPTS; attempt++) {
    const raw = rng();
    const unit = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
    digits = RANDOM_USERNAME_MIN + Math.min(RANDOM_USERNAME_SPAN - 1, Math.floor(unit * RANDOM_USERNAME_SPAN));
    const candidate = `${RANDOM_USERNAME_PREFIX}${digits}`;
    if (!excludeKey || candidate.toLowerCase() !== excludeKey) {
      return candidate;
    }
  }
  const fallbackDigits = RANDOM_USERNAME_MIN + ((digits - RANDOM_USERNAME_MIN + 1) % RANDOM_USERNAME_SPAN);
  return `${RANDOM_USERNAME_PREFIX}${fallbackDigits}`;
}

export function userKeyToFileSlug(key: UserKey): string {
  const bytes = UTF8_ENCODER.encode(key);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function createEmptyStats(): UserStats {
  return {
    totalShots: 0,
    totalPots: 0,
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
    variantsPlayed: [],
    rating: INITIAL_RATING,
  };
}

export function createDefaultProfile(normalized: NormalizedUser, now: number = Date.now()): UserProfile {
  return {
    key: normalized.key,
    username: normalized.username,
    createdAt: now,
    updatedAt: now,
    stats: createEmptyStats(),
    unlockedAchievements: {},
    loadout: { ...DEFAULT_LOADOUT },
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

export function computeUnlockSnapshot(profile: UserProfile): UnlockSnapshot {
  const achievements: AchievementStatus[] = ACHIEVEMENTS.map((def) => {
    const progress = def.unlock.evaluate(profile.stats, 0);
    const recordedAt = profile.unlockedAchievements[def.id];
    const persisted = typeof recordedAt === 'number';
    const unlocked = persisted || progress.unlocked;
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      category: def.category,
      unlocked,
      unlockedAt: persisted ? recordedAt : null,
      current: unlocked ? progress.target : progress.current,
      target: progress.target,
    };
  });

  let unlockedAchievementCount = 0;
  for (const achievement of achievements) {
    if (achievement.unlocked) unlockedAchievementCount += 1;
  }

  const cues: UnlockItemStatus<CueStyleId>[] = CUE_STYLES.map((def) => {
    const progress = def.unlock.evaluate(profile.stats, unlockedAchievementCount);
    return {
      id: def.id,
      unlocked: progress.unlocked,
      current: progress.current,
      target: progress.target,
      description: def.unlock.description,
    };
  });

  const gestures: UnlockItemStatus<HandGestureId>[] = HAND_GESTURES.map((def) => {
    const progress = def.unlock.evaluate(profile.stats, unlockedAchievementCount);
    return {
      id: def.id,
      unlocked: progress.unlocked,
      current: progress.current,
      target: progress.target,
      description: def.unlock.description,
    };
  });

  const accessories: UnlockItemStatus<HandAccessoryId>[] = HAND_ACCESSORIES.map((def) => {
    const progress = def.unlock.evaluate(profile.stats, unlockedAchievementCount);
    return {
      id: def.id,
      unlocked: progress.unlocked,
      current: progress.current,
      target: progress.target,
      description: def.unlock.description,
    };
  });

  return {
    cues,
    gestures,
    accessories,
    achievements,
    unlockedAchievementCount,
    totalAchievementCount: ACHIEVEMENTS.length,
  };
}

export function isCueUnlocked(snapshot: UnlockSnapshot, id: CueStyleId): boolean {
  return snapshot.cues.some((item) => item.id === id && item.unlocked);
}

export function isGestureUnlocked(snapshot: UnlockSnapshot, id: HandGestureId): boolean {
  return snapshot.gestures.some((item) => item.id === id && item.unlocked);
}

export function isAccessoryUnlocked(snapshot: UnlockSnapshot, id: HandAccessoryId): boolean {
  return snapshot.accessories.some((item) => item.id === id && item.unlocked);
}

export function emptyNewlyUnlocked(): NewlyUnlocked {
  return {
    achievements: [],
    cues: [],
    gestures: [],
    accessories: [],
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

export function diffUnlockSnapshots(before: UnlockSnapshot, after: UnlockSnapshot): NewlyUnlocked {
  return {
    achievements: newlyUnlockedIds(before.achievements, after.achievements),
    cues: newlyUnlockedIds(before.cues, after.cues),
    gestures: newlyUnlockedIds(before.gestures, after.gestures),
    accessories: newlyUnlockedIds(before.accessories, after.accessories),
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
    (variant === 'chinese8' &&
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

export function applyProgressEvent(
  profile: UserProfile,
  event: ProgressEvent,
  now: number = Date.now(),
): ProgressApplyResult {
  if (profile.recentRecordIds.includes(event.recordId)) {
    return {
      profile,
      unlocks: computeUnlockSnapshot(profile),
      newlyUnlocked: emptyNewlyUnlocked(),
      ratingDelta: 0,
      duplicate: true,
    };
  }

  const beforeUnlocks = computeUnlockSnapshot(profile);
  const nextVariants = profile.stats.variantsPlayed.includes(event.variant)
    ? profile.stats.variantsPlayed.slice()
    : [...profile.stats.variantsPlayed, event.variant];

  const nextStats: UserStats = {
    ...profile.stats,
    variantsPlayed: nextVariants,
  };

  let ratingDelta = 0;

  switch (event.kind) {
    case 'shot': {
      nextStats.totalShots += 1;
      nextStats.totalPots += event.pots;
      nextStats.bestSnookerBreak = Math.max(nextStats.bestSnookerBreak, event.snookerBreak);
      nextStats.bestPotStreak = Math.max(nextStats.bestPotStreak, event.potStreak);
      if (event.bigGold) nextStats.bigGolds += 1;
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

      const opponentRating =
        event.opponentRating ??
        (event.mode === 'ai' && event.aiDifficulty ? AI_TIER_RATING[event.aiDifficulty] : INITIAL_RATING);
      ratingDelta = computeEloDelta(nextStats.rating, opponentRating, event.won);
      nextStats.rating = Math.max(MIN_RATING, nextStats.rating + ratingDelta);
      break;
    }
  }

  const nextUnlockedAchievements: Partial<Record<AchievementId, number>> = {
    ...profile.unlockedAchievements,
  };
  for (const def of ACHIEVEMENTS) {
    if (nextUnlockedAchievements[def.id] === undefined && def.unlock.evaluate(nextStats, 0).unlocked) {
      nextUnlockedAchievements[def.id] = now;
    }
  }

  const nextRecentRecordIds = [...profile.recentRecordIds, event.recordId].slice(-MAX_RECENT_RECORD_IDS);

  const nextProfile: UserProfile = {
    key: profile.key,
    username: profile.username,
    createdAt: profile.createdAt,
    updatedAt: now,
    stats: nextStats,
    unlockedAchievements: nextUnlockedAchievements,
    loadout: { ...profile.loadout },
    recentRecordIds: nextRecentRecordIds,
  };

  const afterUnlocks = computeUnlockSnapshot(nextProfile);
  const newlyUnlocked = diffUnlockSnapshots(beforeUnlocks, afterUnlocks);

  return {
    profile: nextProfile,
    unlocks: afterUnlocks,
    newlyUnlocked,
    ratingDelta,
    duplicate: false,
  };
}

function sanitizeLoadoutWithUnlocks(profile: UserProfile, unlocks: UnlockSnapshot): UserLoadout {
  return {
    cueStyle:
      isCueStyleId(profile.loadout.cueStyle) && isCueUnlocked(unlocks, profile.loadout.cueStyle)
        ? profile.loadout.cueStyle
        : DEFAULT_LOADOUT.cueStyle,
    bridgeAccessory:
      isHandAccessoryId(profile.loadout.bridgeAccessory) &&
      isAccessoryUnlocked(unlocks, profile.loadout.bridgeAccessory)
        ? profile.loadout.bridgeAccessory
        : DEFAULT_LOADOUT.bridgeAccessory,
    handGesture:
      isHandGestureId(profile.loadout.handGesture) && isGestureUnlocked(unlocks, profile.loadout.handGesture)
        ? profile.loadout.handGesture
        : DEFAULT_LOADOUT.handGesture,
  };
}

export function sanitizeLoadout(profile: UserProfile): UserLoadout {
  return sanitizeLoadoutWithUnlocks(profile, computeUnlockSnapshot(profile));
}

export function applyLoadoutPatch(
  profile: UserProfile,
  patch: Partial<UserLoadout>,
  now: number = Date.now(),
): LoadoutPatchResult {
  const unlocks = computeUnlockSnapshot(profile);

  if (patch.cueStyle !== undefined) {
    if (!isCueStyleId(patch.cueStyle)) {
      return { ok: false, error: 'invalid', item: String(patch.cueStyle) };
    }
    if (!isCueUnlocked(unlocks, patch.cueStyle)) {
      return { ok: false, error: 'locked', item: patch.cueStyle };
    }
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

  const baseLoadout = sanitizeLoadoutWithUnlocks(profile, unlocks);
  const nextLoadout: UserLoadout = {
    cueStyle: patch.cueStyle ?? baseLoadout.cueStyle,
    bridgeAccessory: patch.bridgeAccessory ?? baseLoadout.bridgeAccessory,
    handGesture: patch.handGesture ?? baseLoadout.handGesture,
  };

  const nextProfile: UserProfile = {
    ...profile,
    updatedAt: now,
    stats: {
      ...profile.stats,
      variantsPlayed: profile.stats.variantsPlayed.slice(),
    },
    unlockedAchievements: { ...profile.unlockedAchievements },
    loadout: nextLoadout,
    recentRecordIds: profile.recentRecordIds.slice(),
  };

  return { ok: true, profile: nextProfile, unlocks };
}

function scopedRecord(
  stats: UserStats,
  scope: LeaderboardScope,
): { matchesPlayed: number; wins: number; losses: number } {
  switch (scope) {
    case 'online': {
      const wins = stats.onlineWins;
      const losses = stats.onlineLosses;
      return { matchesPlayed: wins + losses, wins, losses };
    }
    case 'ai': {
      const wins = stats.aiWins;
      const losses = stats.aiLosses;
      return { matchesPlayed: wins + losses, wins, losses };
    }
    case 'all':
      return { matchesPlayed: stats.matchesPlayed, wins: stats.wins, losses: stats.losses };
  }
}

function compareLeaderboardEntries(
  a: LeaderboardEntry,
  b: LeaderboardEntry,
  scope: LeaderboardScope,
): number {
  if (scope === 'all') {
    if (b.rating !== a.rating) return b.rating - a.rating;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.winRate !== a.winRate) return b.winRate - a.winRate;
  } else {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.winRate !== a.winRate) return b.winRate - a.winRate;
    if (b.rating !== a.rating) return b.rating - a.rating;
  }
  if (b.bestSnookerBreak !== a.bestSnookerBreak) return b.bestSnookerBreak - a.bestSnookerBreak;
  if (b.totalPots !== a.totalPots) return b.totalPots - a.totalPots;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

export function buildLeaderboard(
  profiles: Iterable<UserProfile>,
  scope: LeaderboardScope,
  viewerKey: UserKey | null = null,
  limit = 50,
): LeaderboardResponse {
  const rawEntries: LeaderboardEntry[] = [];

  for (const profile of profiles) {
    const rec = scopedRecord(profile.stats, scope);
    if (rec.matchesPlayed <= 0) continue;
    const unlocks = computeUnlockSnapshot(profile);
    const loadout = sanitizeLoadoutWithUnlocks(profile, unlocks);
    rawEntries.push({
      rank: 0,
      key: profile.key,
      username: profile.username,
      rating: profile.stats.rating,
      matchesPlayed: rec.matchesPlayed,
      wins: rec.wins,
      losses: rec.losses,
      winRate: rec.wins / rec.matchesPlayed,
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

  rawEntries.sort((a, b) => compareLeaderboardEntries(a, b, scope));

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

export function parseLoginPayload(raw: unknown): NormalizedUser | null {
  if (!isRecord(raw)) return null;
  return normalizeUsername(raw.username);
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

  return hasField ? patch : null;
}

export function parseProgressEvent(raw: unknown): ProgressEvent | null {
  if (!isRecord(raw)) return null;
  if (!isValidRecordId(raw.recordId)) return null;
  if (!isGameVariant(raw.variant)) return null;

  if (raw.kind === 'shot') {
    if (raw.mode !== 'practice' && raw.mode !== 'ai' && raw.mode !== 'online') return null;
    if (!isNonNegInt(raw.pots, 100)) return null;
    if (!isNonNegInt(raw.snookerBreak, 200)) return null;
    if (!isNonNegInt(raw.potStreak, 100)) return null;
    if (raw.bigGold !== undefined && typeof raw.bigGold !== 'boolean') return null;
    const event: Extract<ProgressEvent, { kind: 'shot' }> = {
      kind: 'shot',
      recordId: raw.recordId,
      variant: raw.variant,
      mode: raw.mode,
      pots: raw.pots,
      snookerBreak: raw.snookerBreak,
      potStreak: raw.potStreak,
    };
    if (raw.bigGold !== undefined) event.bigGold = raw.bigGold;
    return event;
  }

  if (raw.kind === 'frame') {
    if (!isMatchKind(raw.mode)) return null;
    if (typeof raw.won !== 'boolean' || typeof raw.cleanFrame !== 'boolean') return null;
    if (raw.bigGold !== undefined && typeof raw.bigGold !== 'boolean') return null;
    const event: Extract<ProgressEvent, { kind: 'frame' }> = {
      kind: 'frame',
      recordId: raw.recordId,
      variant: raw.variant,
      mode: raw.mode,
      won: raw.won,
      cleanFrame: raw.cleanFrame,
    };
    if (raw.bigGold !== undefined) event.bigGold = raw.bigGold;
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
    return event;
  }

  return null;
}

const STAT_MAX = 10_000_000;

export function parseStoredProfile(raw: unknown): UserProfile | null {
  if (!isRecord(raw)) return null;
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
    s.rating > 10000
  ) {
    return null;
  }

  if (!Array.isArray(s.variantsPlayed) || s.variantsPlayed.length > GAME_VARIANTS.length) return null;
  const variantsPlayed: GameVariant[] = [];
  for (const variant of s.variantsPlayed) {
    if (!isGameVariant(variant)) return null;
    if (!variantsPlayed.includes(variant)) variantsPlayed.push(variant);
  }

  if (!isRecord(raw.unlockedAchievements)) return null;
  const unlockedAchievements: Partial<Record<AchievementId, number>> = {};
  for (const [id, ts] of Object.entries(raw.unlockedAchievements)) {
    if (ts === undefined) continue;
    if (!isAchievementId(id)) return null;
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) return null;
    unlockedAchievements[id] = ts;
  }

  if (!isRecord(raw.loadout)) return null;
  if (
    !isCueStyleId(raw.loadout.cueStyle) ||
    !isHandAccessoryId(raw.loadout.bridgeAccessory) ||
    !isHandGestureId(raw.loadout.handGesture)
  ) {
    return null;
  }

  if (!Array.isArray(raw.recentRecordIds)) return null;
  const recentRecordIds: string[] = [];
  for (const id of raw.recentRecordIds) {
    if (!isValidRecordId(id)) return null;
    recentRecordIds.push(id);
  }

  const candidate: UserProfile = {
    key: normalized.key,
    username: normalized.username,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    stats: {
      totalShots: s.totalShots,
      totalPots: s.totalPots,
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
      variantsPlayed,
      rating: s.rating,
    },
    unlockedAchievements,
    loadout: {
      cueStyle: raw.loadout.cueStyle,
      bridgeAccessory: raw.loadout.bridgeAccessory,
      handGesture: raw.loadout.handGesture,
    },
    recentRecordIds: recentRecordIds.slice(-MAX_RECENT_RECORD_IDS),
  };

  return {
    ...candidate,
    loadout: sanitizeLoadout(candidate),
  };
}
