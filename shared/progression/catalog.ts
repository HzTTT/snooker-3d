import type { CigaretteBrandId } from '../cigarettes.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueTipId,
  RestStyleId,
} from '../equipment.ts';
import { EXAM_GRADE_RANK, EXAM_IDS } from '../modes.ts';
import type { ExamGrade } from '../modes.ts';
import { SHOT_TAGS } from '../telemetry.ts';
import { isCueStyleId, isHandAccessoryId, isHandGestureId } from './ids.ts';
import { createDefaultEconomy } from './rating.ts';
import type {
  AchievementCategory,
  AchievementDef,
  AchievementId,
  AchievementTierName,
  AiTier,
  CueStyleDef,
  CueStyleId,
  EconomyTxAction,
  EquipmentUnlockDef,
  HandAccessoryDef,
  HandAccessoryId,
  HandGestureDef,
  HandGestureId,
  ProgressMode,
  UnlockCondition,
  UnlockProgress,
  UserEconomy,
  UserStats,
} from './types.ts';

export { isCueStyleId, isHandAccessoryId, isHandGestureId };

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

export { SHOT_TAG_SET, LEGACY_ACHIEVEMENT_MAP };

export function isAchievementId(value: unknown): value is AchievementId {
  return typeof value === 'string' && ACHIEVEMENT_BY_ID.has(value);
}

export function isAchievementTierName(value: unknown): value is AchievementTierName {
  return value === 'none' || value === 'bronze' || value === 'silver' || value === 'gold';
}

export function isExamGrade(value: unknown): value is ExamGrade {
  return value === 'none' || value === 'bronze' || value === 'silver' || value === 'gold' || value === 'master';
}


export function isAiTier(value: unknown): value is AiTier {
  return value === 'club' || value === 'county' || value === 'pro';
}

export function isOfficialShotMode(mode: ProgressMode): boolean {
  return mode === 'ai' || mode === 'tour' || mode === 'online';
}

export function isProgressMode(value: unknown): value is ProgressMode {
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

export function isEconomyTxAction(value: unknown): value is EconomyTxAction {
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
