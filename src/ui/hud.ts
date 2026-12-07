import { EMOTE_DEFS, isEmoteId } from '../../shared/avatar.ts';
import type { EmoteId } from '../../shared/avatar.ts';
import { canPlayCard, getCardDef } from '../../shared/cards.ts';
import type { CardCategory, CardRarity, CardState } from '../../shared/cards.ts';
import { CIGARETTE_BRANDS, isCigaretteBrandId } from '../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import { BALL_COLOR, BALL_VALUE, BLACK, PHYS, YELLOW } from '../../shared/constants.ts';
import { isHonorBadgeVisible } from '../../shared/etiquette.ts';
import {
  BREAK_CUE_IDS,
  CHALK_BRAND_IDS,
  CLOTH_STYLE_IDS,
  CUE_TIP_IDS,
  PLAYING_CUE_PHYSICS,
  REST_STYLE_IDS,
  SETUP_MODES,
  TABLE_TIERS,
  computeTableTdf,
  getBreakCue,
  getChalkBrand,
  getClothStyle,
  getCueTip,
  getRestStyle,
  getSetupMode,
  getTableTier,
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
  isSetupMode,
  isTableTierId,
  resolveTableSpec,
} from '../../shared/equipment.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueTipId,
  RestStyleId,
  SetupMode,
  TableTierId,
} from '../../shared/equipment.ts';
import {
  DEFAULT_SHOT_CLOCK_SEC,
  SHOT_CLOCK_OPTIONS,
  SHOT_CLOCK_URGENT_SEC,
  SHOT_CLOCK_WARNING_SEC,
  isShotClockSec,
} from '../../shared/shotClock.ts';
import type { ShotClockSec } from '../../shared/shotClock.ts';
import {
  EXAM_IDS,
  GHOST_IDS,
  TOUR_EVENT_IDS,
  TROPHY_IDS,
  createDailyChallenge,
  getExamDef,
  getGhostDef,
  getTourEvent,
  getTrophyDef,
  isExamId,
  isGhostId,
  isTourEventId,
  todayUtcDateKey,
} from '../../shared/modes.ts';
import type { DailyChallengeSpec, ExamGrade, ExamId, GhostId, TourEventId } from '../../shared/modes.ts';
import {
  ACHIEVEMENTS,
  ACHIEVEMENT_TIER_RANK,
  CHALK_REFILL_COST,
  CUE_STYLES,
  FREE_CLUB_STIPEND_FLOOR,
  HAND_ACCESSORIES,
  HAND_GESTURES,
  ROBUSTNESS_ESTABLISHED,
  TIP_RESHAPE_COST,
  isCueStyleId,
  isHandAccessoryId,
  isHandGestureId,
  parseLeaderboardVariant,
} from '../../shared/progression.ts';
import type {
  AchievementCategory,
  AchievementTierName,
  CueStyleId,
  HandGestureId,
  HandicapPlan,
  LeaderboardResponse,
  LeaderboardScope,
  LeaderboardVariant,
  UnlockItemStatus,
  UnlockSnapshot,
  UserProfile,
} from '../../shared/progression.ts';
import { BEST_OF, NAME_MAX } from '../../shared/protocol.ts';
import type { PlayerInfo, RoomRole, SpectatorInfo } from '../../shared/protocol.ts';
import { ballsOn, pointsRemaining } from '../../shared/rules.ts';
import type { ChaseOutcomeKind, GameState, Suit } from '../../shared/rules.ts';
import { SHOT_TAG_LABELS_ZH, computeTpa } from '../../shared/telemetry.ts';
import { MAX_PLAYERS, getVariant } from '../../shared/variants.ts';
import type { GameVariant, VariantSpec } from '../../shared/variants.ts';
import type { QualityName } from '../render/engine.ts';
import { formatUnlockNotices } from '../game/account.ts';
import type { AuthState, UnlockNotice } from '../game/account.ts';
import { getBridgePostureMeta } from '../game/bridge.ts';
import type { BridgeAccessoryId, BridgePosture, RestPreference } from '../game/bridge.ts';
import type { HudDisruptionState } from '../game/disruptionController.ts';
import type { CameraMode } from '../game/camera.ts';
import type { FlukePromptView } from '../game/flukeApology.ts';
import {
  AI_DISRUPTION_LEVELS,
  isAiDisruptionLevel,
} from '../game/types.ts';
import type {
  ActiveDailyState,
  ActiveExamState,
  ActiveGhostState,
  ActiveTourState,
  AiDifficulty,
  AiDisruptionLevel,
  Callout,
  GameMode,
  MatchEndSummary,
  MatchTelemetrySummary,
  PlayPhase,
  PracticeDrill,
  ScreenState,
  Settings,
  TableStance,
} from '../game/types.ts';
import { formatSportsmanshipBadgeHtml, mountFlukeBanner } from './flukeBanner.ts';
import type { FlukeBannerController } from './flukeBanner.ts';
import type { ViewportProfile } from './viewport.ts';

const BALL_LABEL_ZH: Record<number, string> = {
  16: '黄 2',
  17: '绿 3',
  18: '棕 4',
  19: '蓝 5',
  20: '粉 6',
  21: '黑 7',
};

const QUALITY_LABEL_ZH: Record<QualityName, string> = {
  low: '极速',
  medium: '流畅',
  high: '高清',
  ultra: '极致',
};

const AI_DISRUPTION_LABEL_ZH: Record<AiDisruptionLevel, string> = {
  off: '关闭',
  low: '偶尔',
  normal: '适中',
  high: '频繁',
};

const CHASE_KIND_ZH: Record<ChaseOutcomeKind, string> = {
  bigGold: '大金清台',
  goldenBall: '开球黄金球',
  smallGold: '小金接清',
  standard: '普胜',
  threeFouls: '三连犯判胜',
};

const ACHIEVEMENT_CATEGORY_ZH: Record<AchievementCategory, string> = {
  technique: '单杆技巧',
  specialty: '玩法专精',
  comeback: '残局逆转',
  exam: '考级认证',
  tour: '巡回赛荣誉',
};

const EXAM_GRADE_BADGE: Record<ExamGrade, { label: string; cls: string }> = {
  none: { label: '未达标', cls: 'grade-none' },
  bronze: { label: '铜牌', cls: 'grade-bronze' },
  silver: { label: '银牌', cls: 'grade-silver' },
  gold: { label: '金牌', cls: 'grade-gold' },
  master: { label: '大师', cls: 'grade-master' },
};

const LEADERBOARD_VARIANTS: readonly (readonly [LeaderboardVariant, string])[] = [
  ['all', '全部'],
  ['snooker', '斯诺克'],
  ['chinese8', '中式八球'],
  ['cards', '卡牌八球'],
  ['chase9', '九球追分'],
  ['chase6', '六球追分'],
  ['chase4', '四球追分'],
];

const UNLOCK_KIND_META: Record<UnlockNotice['kind'], { eyebrow: string; tag: string }> = {
  achievement: { eyebrow: 'ACHIEVEMENT UNLOCKED · 成就解锁', tag: '成就' },
  cue: { eyebrow: 'CUE UNLOCKED · 球杆解锁', tag: '球杆' },
  breakCue: { eyebrow: 'BREAK CUE UNLOCKED · 冲杆解锁', tag: '冲杆' },
  tip: { eyebrow: 'CUE TIP UNLOCKED · 皮头解锁', tag: '皮头' },
  chalk: { eyebrow: 'CHALK UNLOCKED · 巧克解锁', tag: '巧克' },
  rest: { eyebrow: 'REST UNLOCKED · 架杆解锁', tag: '架杆' },
  cloth: { eyebrow: 'CLOTH UNLOCKED · 台呢解锁', tag: '台呢' },
  gesture: { eyebrow: 'GESTURE UNLOCKED · 手势解锁', tag: '手势' },
  accessory: { eyebrow: 'ACCESSORY UNLOCKED · 手架解锁', tag: '手架' },
  cigarette: { eyebrow: 'CIGARETTE UNLOCKED · 香烟藏品解锁', tag: '香烟' },
  trophy: { eyebrow: 'TROPHY EARNED · 荣誉奖杯', tag: '奖杯' },
};

const ICONS = {
  trophy: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4a2 2 0 0 1-2-2V5h4"/><path d="M18 9h2a2 2 0 0 0 2-2V5h-4"/><path d="M6 4h12v6a6 6 0 0 1-12 0V4Z"/><path d="M12 16v4"/><path d="M8 20h8"/></svg>',
  sliders: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16"/><circle cx="9" cy="6" r="2"/><path d="M4 12h16"/><circle cx="15" cy="12" r="2"/><path d="M4 18h16"/><circle cx="11" cy="18" r="2"/></svg>',
  help: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .7c0 1.8-2.5 2.1-2.5 3.8"/><circle cx="12" cy="17.2" r="0.6" fill="currentColor"/></svg>',
  pause: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>',
  close: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  walk: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/></svg>',
  down: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3"/><path d="M12 19v3"/><path d="M2 12h3"/><path d="M19 12h3"/></svg>',
  broadcast: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3Z"/></svg>',
  overhead: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="8" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/></svg>',
  replay: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  undo: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  rerack: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4 4 19h16L12 4Z"/></svg>',
  rest: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18 19 6"/><path d="M12 11v8"/><path d="M8 19h8"/></svg>',
  focus: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V5h4"/><path d="M20 9V5h-4"/><path d="M4 15v4h4"/><path d="M20 15v4h-4"/><circle cx="12" cy="12" r="2.5"/></svg>',
  fine: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v8"/><path d="M8 12h8"/></svg>',
  feather: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16h16"/><path d="m16 12 4 4-4 4"/><path d="M8 8H4"/><path d="M14 8h-3"/></svg>',
  chevLeft: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  chevRight: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  check: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  spark: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v4"/><path d="M12 17v4"/><path d="M3 12h4"/><path d="M17 12h4"/><circle cx="12" cy="12" r="2.5"/></svg>',
  lock: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  spectate: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="3"/></svg>',
} as const;

type MenuTab = 'ai' | 'practice' | 'online' | 'tour' | 'challenge';
type DrawerTab = 'account' | 'armory' | 'achievements' | 'trophies' | 'leaderboard' | 'settings';
type AchFilter = 'all' | AchievementCategory;
type ChaseVariant = 'chase9' | 'chase6' | 'chase4';

function isDrawerTab(value: string | undefined): value is DrawerTab {
  return (
    value === 'account' ||
    value === 'armory' ||
    value === 'achievements' ||
    value === 'trophies' ||
    value === 'leaderboard' ||
    value === 'settings'
  );
}

function isChaseVariant(variant: GameVariant): variant is ChaseVariant {
  return variant === 'chase9' || variant === 'chase6' || variant === 'chase4';
}

const DRAWER_SHELL_HTML = `
  <div class="drawer-panel" role="dialog" aria-modal="true" aria-label="球厅档案与设置">
    <div class="drawer-header">
      <div>
        <div class="brand-eyebrow">CLUB ARCHIVE · 球厅档案</div>
        <h2>球厅中心</h2>
      </div>
      <div class="drawer-header-right">
        <div data-role="hub-user-slot"></div>
        <button class="ui-icon-btn" data-act="close-hub" aria-label="关闭">${ICONS.close}</button>
      </div>
    </div>
    <div class="hub-economy-strip" data-role="hub-economy-slot"></div>
    <div class="drawer-tabs-wrap">
      <div class="ui-seg-group" data-role="hub-tabs"></div>
    </div>
    <div class="drawer-body" data-role="hub-body"></div>
  </div>
`;

interface MiniBallSlot {
  readonly el: HTMLElement;
  readonly num: HTMLElement;
}

interface ChaseCellSlot {
  readonly root: HTMLElement;
  readonly name: HTMLElement;
  readonly wins: HTMLElement;
  readonly score: HTMLElement;
  readonly delta: HTMLElement;
}

interface HudNodes {
  readonly bannerLane: HTMLElement;
  readonly eventBanner: HTMLElement;
  readonly callout: HTMLElement;
  readonly calloutTitle: HTMLElement;
  readonly calloutSub: HTMLElement;
  readonly scorebug: HTMLElement;
  readonly sbDuel: HTMLElement;
  readonly sbP0: HTMLElement;
  readonly sbP0Name: HTMLElement;
  readonly sbP0Suit: HTMLElement;
  readonly sbS0: HTMLElement;
  readonly sbF0: HTMLElement;
  readonly sbBo: HTMLElement;
  readonly sbCenterSep: HTMLElement;
  readonly sbF1: HTMLElement;
  readonly sbS1: HTMLElement;
  readonly sbP1: HTMLElement;
  readonly sbP1Name: HTMLElement;
  readonly sbP1Suit: HTMLElement;
  readonly sbTargetDot: HTMLElement;
  readonly sbTargetBall: HTMLElement;
  readonly sbTargetBallNum: HTMLElement;
  readonly sbTargetLabel: HTMLElement;
  readonly sbBreakWrap: HTMLElement;
  readonly sbBreak: HTMLElement;
  readonly sbRemWrap: HTMLElement;
  readonly sbRemPrefix: HTMLElement;
  readonly sbRem: HTMLElement;
  readonly sbC8Strip: HTMLElement;
  readonly sbC8Balls: readonly MiniBallSlot[];
  readonly sbDuelSpec: HTMLElement;
  readonly sbDuelSpecCount: HTMLElement;
  readonly sbDuelClock: HTMLElement;
  readonly sbDuelClockVal: HTMLElement;
  readonly sbDuelNet: HTMLElement;
  readonly sbDuelNetDot: HTMLElement;
  readonly sbDuelNetMs: HTMLElement;
  readonly sbChase: HTMLElement;
  readonly sbChaseTag: HTMLElement;
  readonly sbChaseCells: readonly ChaseCellSlot[];
  readonly sbChaseBalls: readonly MiniBallSlot[];
  readonly sbChaseSpec: HTMLElement;
  readonly sbChaseSpecCount: HTMLElement;
  readonly sbChaseClock: HTMLElement;
  readonly sbChaseClockVal: HTMLElement;
  readonly sbChaseNet: HTMLElement;
  readonly sbChaseNetDot: HTMLElement;
  readonly sbChaseNetMs: HTMLElement;
  readonly stanceWalk: HTMLButtonElement;
  readonly stanceMid: HTMLButtonElement;
  readonly stanceOverhead: HTMLButtonElement;
  readonly toolbarUtils: HTMLElement;
  readonly btnReplay: HTMLButtonElement;
  readonly btnUndo: HTMLButtonElement;
  readonly btnRerack: HTMLButtonElement;
  readonly btnRetryChallenge: HTMLButtonElement;
  readonly btnRest: HTMLButtonElement;
  readonly restLabel: HTMLElement;
  readonly btnHelp: HTMLButtonElement;
  readonly emoteBar: HTMLElement;
  readonly emoteBtns: ReadonlyMap<EmoteId, HTMLButtonElement>;
  readonly btnMuteEmotes: HTMLButtonElement;
  readonly disruptBar: HTMLElement;
  readonly btnSmokeDisrupt: HTMLButtonElement;
  readonly smokeStickPaper: HTMLElement;
  readonly smokeStickEmber: HTMLElement;
  readonly smokeStickFilter: HTMLElement;
  readonly smokeStickBand: HTMLElement;
  readonly smokeLabel: HTMLElement;
  readonly smokeCount: HTMLElement;
  readonly btnChalkDust: HTMLButtonElement;
  readonly chalkDustPct: HTMLElement;
  readonly power: HTMLElement;
  readonly powerTrack: HTMLElement;
  readonly powerLabel: HTMLElement;
  readonly powerFill: HTMLElement;
  readonly powerKnob: HTMLElement;
  readonly powerVal: HTMLElement;
  readonly spin: HTMLElement;
  readonly spinPad: HTMLElement;
  readonly spinDot: HTMLElement;
  readonly spinFabDot: HTMLElement;
  readonly elevVal: HTMLElement;
  readonly spinFabElev: HTMLElement;
  readonly nomBar: HTMLElement;
  readonly nomLabel: HTMLElement;
  readonly nomBtns: ReadonlyMap<number, HTMLButtonElement>;
  readonly actionDock: HTMLElement;
  readonly btnConfirmPlace: HTMLButtonElement;
  readonly btnAutoPlace: HTMLButtonElement;
  readonly autoPlaceLabel: HTMLElement;
  readonly btnCancelStroke: HTMLButtonElement;
  readonly btnNudgeLeft: HTMLButtonElement;
  readonly btnFineAim: HTMLButtonElement;
  readonly btnSightFocus: HTMLButtonElement;
  readonly btnFeather: HTMLButtonElement;
  readonly btnNudgeRight: HTMLButtonElement;
  readonly btnEnterAim: HTMLButtonElement;
  readonly dockStatus: HTMLElement;
  readonly cardHud: HTMLElement;
  readonly cardStatus: HTMLElement;
  readonly cardHand: HTMLElement;
}

const ACHIEVEMENT_DEF_BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));

function drillsForVariant(variant: GameVariant): readonly (readonly [PracticeDrill, string])[] {
  if (variant === 'snooker') {
    return [
      ['standard', '标准 147'],
      ['lineup', '一字蛇彩'],
      ['colours', '六彩清台'],
    ];
  }
  if (variant === 'chinese8' || variant === 'cards') {
    return [
      ['standard', '标准开局'],
      ['endgame', '残局清台'],
    ];
  }
  return [
    ['standard', '标准开球'],
    ['endgame', '清台走位'],
  ];
}

function chasePlayersLabelZh(players: number): string {
  if (players === 4) return '四人';
  if (players === 3) return '三人';
  return '';
}

function brandMeta(variant: GameVariant, players: number): { eyebrow: string; title: string } {
  if (variant === 'snooker') {
    return { eyebrow: 'JOY GOLD LEG · 12FT', title: 'SNOOKER · 斯诺克' };
  }
  if (variant === 'chinese8') {
    return { eyebrow: 'JOY GOLD LEG Q8 · 9FT', title: 'CHINESE 8-BALL · 中式八球' };
  }
  if (variant === 'cards') {
    return { eyebrow: 'JOY GOLD LEG Q8 · 9FT · CARDS', title: 'CARDS 8-BALL · 卡牌八球' };
  }
  const labelZh = chasePlayersLabelZh(players);
  if (variant === 'chase9') {
    return {
      eyebrow: `JOY GOLD LEG Q8 · 9FT · ${players}P`,
      title: players >= 3 ? `${players}P CHASE · ${labelZh}九球追分` : '9-BALL CHASE · 九球追分',
    };
  }
  if (variant === 'chase6') {
    return {
      eyebrow: `JOY GOLD LEG Q8 · 9FT · ${players}P`,
      title: players >= 3 ? `${players}P CHASE · ${labelZh}六球追分` : '6-BALL CHASE · 六球追分',
    };
  }
  return {
    eyebrow: `JOY GOLD LEG Q8 · 9FT · ${players}P`,
    title: players >= 3 ? `${players}P CHASE · ${labelZh}四球追分` : '4-BALL CHASE · 四球追分',
  };
}

const CARD_CATEGORY_LABEL: Record<CardCategory, string> = {
  interfere: '干扰',
  assist: '解局',
  field: '场地',
  counter: '反制',
};

const CARD_RARITY_LABEL: Record<CardRarity, string> = {
  common: '普通',
  rare: '稀有',
  epic: '史诗',
};

function describeActiveModifiers(cs: CardState): string[] {
  const tags: string[] = [];
  if (cs.activeField) {
    const fDef = getCardDef(cs.activeField.cardId);
    tags.push(`${fDef?.nameZh ?? '场地'} (剩余${cs.activeField.remainingShots}杆)`);
  }
  const m = cs.pendingModifiers;
  if (m.pocketScale !== undefined && Math.abs(m.pocketScale - 1) > 0.01) {
    const pct = Math.round(m.pocketScale * 100);
    tags.push(m.pocketScale < 1 ? `袋口缩小 ${pct}%` : `袋口放大 ${pct}%`);
  }
  if (m.frictionScale !== undefined && Math.abs(m.frictionScale - 1) > 0.01) {
    tags.push(m.frictionScale < 1 ? '台面顺滑' : '台面高阻');
  }
  if (m.restitutionScale !== undefined && Math.abs(m.restitutionScale - 1) > 0.01) {
    tags.push(m.restitutionScale > 1 ? '库边高弹' : '库边吸能');
  }
  if ((m.windX !== undefined && m.windX !== 0) || (m.windZ !== undefined && m.windZ !== 0)) {
    tags.push('侧风');
  }
  if (m.spinScale !== undefined && Math.abs(m.spinScale - 1) > 0.01) {
    tags.push(m.spinScale < 1 ? '旋转受限' : '旋转增强');
  }
  if (m.forcedSpinX !== undefined && m.forcedSpinX !== 0) {
    tags.push(m.forcedSpinX < 0 ? '强制左塞' : '强制右塞');
  }
  if (m.minSpeed !== undefined) {
    tags.push(`最小力度 ${m.minSpeed.toFixed(1)}`);
  }
  if (m.maxSpeed !== undefined) {
    tags.push(`限速 ${m.maxSpeed.toFixed(1)}`);
  }
  if (m.aimSightScale !== undefined && Math.abs(m.aimSightScale - 1) > 0.01) {
    const pct = Math.round(m.aimSightScale * 100);
    tags.push(m.aimSightScale < 1 ? `瞄准缩短 ${pct}%` : `瞄准延长 ${pct}%`);
  }
  if (m.foulShield) tags.push('摔袋护盾');
  if (m.ghostFirstHit) tags.push('幽灵首触');
  if (m.mustBankFirst) tags.push('强制翻库');
  if (m.scoreDouble) tags.push('双倍得分');
  return tags;
}

function hexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

function formatSigned(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

function formatSignedFloat(n: number, digits = 2): string {
  if (n > 0) return `+${n.toFixed(digits)}`;
  return n.toFixed(digits);
}

function updateSuitBadge(el: HTMLElement, suit: Suit | null): void {
  if (suit === null) {
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden', 'solid', 'stripe', 'open');
  if (suit === 'solids') {
    el.classList.add('solid');
    el.textContent = '全色';
  } else if (suit === 'stripes') {
    el.classList.add('stripe');
    el.textContent = '花色';
  } else {
    el.classList.add('open');
    el.textContent = '自由';
  }
}

function updateMiniBall(
  slot: MiniBallSlot,
  spec: VariantSpec,
  ballNum: number,
  flags: { potted?: boolean; target?: boolean; money?: boolean } = {},
): void {
  const b = spec.balls[ballNum];
  if (!b) {
    slot.el.classList.add('hidden');
    return;
  }
  slot.el.classList.remove('hidden');
  slot.el.classList.toggle('stripe', b.pattern === 'stripe');
  slot.el.classList.toggle('solid', b.pattern !== 'stripe');
  slot.el.classList.toggle('is-potted', Boolean(flags.potted));
  slot.el.classList.toggle('is-target', Boolean(flags.target));
  slot.el.classList.toggle('is-money', Boolean(flags.money));
  slot.el.style.setProperty('--ball-c', hexCss(b.color));
  slot.num.textContent = String(b.number);
}

export interface HudActions {
  onSelectVariant(variant: GameVariant, playerCount: number): void;
  onLogin(username: string): Promise<{ ok: true } | { ok: false; error: string }>;
  onRerollUsername(exclude?: string | readonly string[]): string;
  onRenameUsername(newUsername: string): Promise<{ ok: true; username: string } | { ok: false; error: string }>;
  onLogout(): void;
  onSelectCueStyle(id: CueStyleId): void;
  onSelectBreakCue(id: BreakCueId): void;
  onSelectCueTip(id: CueTipId): void;
  onSelectChalkBrand(id: ChalkBrandId): void;
  onSelectRestStyle(id: RestStyleId): void;
  onSelectClothStyle(id: ClothStyleId): void;
  onSelectHandGesture(id: HandGestureId): void;
  onSelectBridgeAccessory(id: BridgeAccessoryId): void;
  onSelectCigarette(id: CigaretteBrandId): void;
  onCycleCueStyle(): void;
  onOpenArmory?: () => void;
  onBuyShopItem(itemKey: string): Promise<void>;
  onClaimStipend(): Promise<void>;
  onRefillChalk(): Promise<void>;
  onReshapeTip(): Promise<void>;
  onStartExam(examId: ExamId): void;
  onStartGhost(ghostId: GhostId, raceTo: number, tableTier: TableTierId, setupMode: SetupMode): void;
  onStartDaily(): void;
  onStartTour(eventId: TourEventId, setupMode: SetupMode): void;
  onAdvanceTourRound(): void;
  onRetryChallenge(): void;
  onFetchLeaderboard(scope: LeaderboardScope, variant: LeaderboardVariant): Promise<LeaderboardResponse>;
  onStartAi(
    bestOf: number,
    difficulty: AiDifficulty,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
    shotClockSec?: ShotClockSec,
  ): void;
  onStartPractice(
    drill: PracticeDrill,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
  ): void;
  onCreateOnline(
    bestOf: number,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
    handicap: boolean,
    shotClockSec?: ShotClockSec,
  ): void;
  onJoinOnline(code: string): void;
  onSpectateOnline(code: string): void;
  onRejoinOnline(): void;
  onLeaveToMenu(): void;
  onSetStance(stance: TableStance): void;
  onTriggerEmote(emote: EmoteId): void;
  onTriggerSmoke(): void;
  onTriggerChalkDust(): void;
  onAutoPlace(): void;
  onConfirmPlace(): void;
  onNominate(ball: number): void;
  onSetSpin(oa: number, ob: number): void;
  onAdjustElevation(deltaRad: number): void;
  onResetSpin(): void;
  onNudgeAim(deltaRad: number): void;
  onPowerPull(frac: number): void;
  onPowerRelease(frac: number): void;
  onPowerCancel(): void;
  onReplayLast(): void;
  onUndoPractice(): void;
  onRerackPractice(drill: PracticeDrill): void;
  onDecide(choice: 'play' | 'putBack' | 'replace'): void;
  onConcede(): void;
  onNextFrame(): void;
  onUpdateSettings(patch: Partial<Settings>): void;
  onCycleRestPreference(): void;
  onCycleBridgeAccessory(): void;
  onToggleSightFocus(): void;
  onToggleFineAim(): void;
  onFeather(): void;
  onPlayCard(cardId: string): void;
  onTogglePause(): void;
}

export interface HudState {
  screen: ScreenState;
  mode: GameMode;
  variant: GameVariant;
  playerCount: number;
  tableTier: TableTierId;
  setupMode: SetupMode;
  tableTdf: number;
  maxCueSpeed: number;
  handicapPlan: HandicapPlan | null;
  activeExam: ActiveExamState | null;
  activeGhost: ActiveGhostState | null;
  activeDaily: ActiveDailyState | null;
  activeTour: ActiveTourState | null;
  roomCode: string;
  role: RoomRole;
  seat: number | null;
  bestOf: number;
  players: PlayerInfo[];
  spectators: SpectatorInfo[];
  game: GameState | null;
  phase: PlayPhase;
  cameraMode: CameraMode;
  sightFocus: boolean;
  fineAim: boolean;
  viewport: ViewportProfile;
  aimEl: number;
  aimOa: number;
  aimOb: number;
  aimMiscue: boolean;
  nominated: number;
  power: number;
  drawing: boolean;
  shiftPullActive: boolean;
  shiftPullCancelZone: boolean;
  shiftPullCharged: boolean;
  canReplay: boolean;
  canUndo: boolean;
  paused: boolean;
  settings: Settings;
  bridgePosture: BridgePosture;
  usingRest: boolean;
  restPreference: RestPreference;
  connection: 'connected' | 'connecting' | 'offline';
  rttMs: number;
  savedRoomCode: string | null;
  initialJoinCode: string;
  authState: AuthState;
  user: UserProfile | null;
  unlocks: UnlockSnapshot;
  recentUsers: readonly string[];
  accountOnline: boolean;
  lastMatchSummary: MatchEndSummary | null;
  cuePreviews: Readonly<Partial<Record<CueStyleId, string>>>;
  emoteCooldownUntil: number;
  flukePrompt: FlukePromptView | null;
  disruption: HudDisruptionState;
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;

  private selectedVariant: GameVariant = 'snooker';
  private selectedPlayers = 2;
  private lastChaseVariant: ChaseVariant = 'chase9';
  private lastChasePlayers = 2;
  private menuTab: MenuTab = 'ai';
  private selectedBestOf = 3;
  private selectedDiff: AiDifficulty = 'county';
  private selectedDrill: PracticeDrill = 'standard';
  private selectedTableTier: TableTierId = 'club';
  private selectedSetupMode: SetupMode = 'fixed';
  private selectedShotClockSec: ShotClockSec = DEFAULT_SHOT_CLOCK_SEC;
  private onlineHandicap = false;
  private selectedGhostId: GhostId = 'ghost9';
  private selectedGhostRace = 5;
  private joinCode = '';
  private preferWatch = false;

  private readonly menuEl: HTMLElement;
  private readonly lobbyEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly helpEl: HTMLElement;
  private readonly pauseEl: HTMLElement;
  private readonly decideEl: HTMLElement;
  private readonly overEl: HTMLElement;
  private readonly hubEl: HTMLElement;
  private readonly authGateEl: HTMLElement;
  private readonly unlockStackEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly flukeBanner: FlukeBannerController;
  private readonly nodes: HudNodes;

  private hubTab: DrawerTab | null = null;
  private lastRenderedHubTab: DrawerTab | null = null;
  private lastHubBodyKey = '';
  private achFilter: AchFilter = 'all';
  private helpOpen = false;
  private lastHelpKey = '';
  private lastCardHudKey = '';
  private leaderboardScope: LeaderboardScope = 'all';
  private leaderboardVariant: LeaderboardVariant = 'all';
  private leaderboardData: LeaderboardResponse | null = null;
  private leaderboardLoading = false;
  private leaderboardReqSeq = 0;
  private cachedDailySpec: DailyChallengeSpec | null = null;
  private lastSuggestedUsername = '';
  private lastAuthGateKey = '';
  private loginDraft = '';
  private loginError = '';
  private loginPending = false;
  private renameOpen = false;
  private renameDraft = '';
  private renameError = '';
  private renamePending = false;
  private lastState: HudState | null = null;

  private calloutTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private spinDragging = false;
  private spinPointerId: number | null = null;
  private spinExpanded = false;
  private powerDragging = false;
  private powerPointerId: number | null = null;
  private powerStartY = 0;
  private powerFrac = 0;
  private holdDelayTimer: ReturnType<typeof setTimeout> | null = null;
  private holdRepeatTimer: ReturnType<typeof setInterval> | null = null;
  private holdPointerId: number | null = null;
  private holdAction: string | null = null;
  private holdFired = false;
  private suppressHoldClickAct: string | null = null;
  private suppressHoldClickUntil = 0;
  private lastRoomKey = '';
  private lastPauseKey = '';
  private currentAmbience = true;
  private currentMuteOpponentEmotes = false;
  private stanceMidMode: 'down' | 'broadcast' = 'down';
  private readonly htmlCache = new WeakMap<HTMLElement, string>();

  constructor(root: HTMLElement, actions: HudActions, initialJoinCode: string, initialPreferWatch = false) {
    this.root = root;
    this.actions = actions;
    this.joinCode = initialJoinCode;
    this.preferWatch = initialPreferWatch;
    if (initialJoinCode) this.menuTab = 'online';

    const c8SlotsHtml = Array.from({ length: 7 }, (_, i) =>
      `<span class="mini-ball hidden" data-c8-slot="${i}"><span></span></span>`,
    ).join('');

    const chaseCellSlotsHtml = Array.from({ length: MAX_PLAYERS }, (_, i) => `
      <div class="chase-cell" data-chase-cell="${i}">
        <span class="turn-pip"></span>
        <span class="chase-name"></span>
        <span class="chase-wins"></span>
        <span class="chase-score"></span>
        <span class="chase-delta hidden"></span>
      </div>
    `).join('');

    const chaseBallSlotsHtml = Array.from({ length: 9 }, (_, i) =>
      `<span class="mini-ball hidden" data-chase-ball="${i}"><span>${i + 1}</span></span>`,
    ).join('');

    const nomBtnsHtml = Array.from({ length: BLACK - YELLOW + 1 }, (_, idx) => {
      const b = YELLOW + idx;
      return `<button class="ui-ghost" data-nom="${b}"><i class="ball-dot" style="background:${hexCss(BALL_COLOR[b])}"></i><span>${BALL_LABEL_ZH[b]}</span></button>`;
    }).join('');

    const emoteBtnsHtml = EMOTE_DEFS.map(
      (def, idx) =>
        `<button class="ui-seg emote-btn" data-emote="${def.id}" data-tip="${def.labelZh} (${idx + 5})" data-tip-pos="top">${def.shortLabelZh}</button>`,
    ).join('');

    this.root.innerHTML = `
      <div class="vignette"></div>
      <div class="menu-screen interactive" data-role="menu"></div>
      <div class="modal-backdrop interactive hidden" data-role="lobby"></div>
      <div class="hud-stage hidden" data-role="hud" data-declutter="none">
        <div class="hud-scrim-top"></div>
        <div class="hud-scrim-bottom"></div>

        <div class="hud-toolbar interactive" data-role="toolbar">
          <div class="ui-seg-group stance-group">
            <button class="ui-seg" data-stance="walk" data-tip="站立环视 (1)" data-tip-pos="bottom">${ICONS.walk}<span>环视</span></button>
            <button class="ui-seg" data-role="stance-mid" data-stance="down" data-tip="伏身瞄准 (2 切换)" data-tip-pos="bottom">${ICONS.down}<span>瞄准</span></button>
            <button class="ui-seg" data-stance="overhead" data-tip="俯视全局 (Tab)" data-tip-pos="bottom">${ICONS.overhead}<span>俯视</span></button>
          </div>
          <div class="toolbar-utils hidden" data-role="toolbar-utils">
            <button class="ui-ghost hidden" data-act="replay" data-tip="回放上一杆 (R)" data-tip-pos="bottom">${ICONS.replay}<span>回放</span></button>
            <button class="ui-ghost hidden" data-act="undo" data-tip="撤销上一杆 (Z)" data-tip-pos="bottom">${ICONS.undo}<span>撤销</span></button>
            <button class="ui-ghost hidden" data-act="rerack" data-tip="重新摆球" data-tip-pos="bottom">${ICONS.rerack}<span>重摆</span></button>
            <button class="ui-ghost hidden" data-act="retry-challenge" data-tip="重新开始当前挑战" data-tip-pos="bottom">${ICONS.rerack}<span>重开</span></button>
          </div>
        </div>

        <div class="scorebug" data-role="scorebug">
          <div class="sb-duel" data-role="sb-duel">
            <div class="sb-duel-core">
              <div class="sb-player" data-role="sb-p0">
                <span class="turn-pip"></span>
                <span class="sb-name" data-role="sb-p0-name"></span>
                <span class="suit-badge hidden" data-role="sb-p0-suit"></span>
              </div>
              <div class="sb-points" data-role="sb-s0">0</div>
              <div class="sb-center" data-role="sb-center"><span data-role="sb-f0">0</span><span class="sb-bo" data-role="sb-bo"> · BO3 · </span><span class="sb-center-sep" data-role="sb-center-sep">-</span><span data-role="sb-f1">0</span></div>
              <div class="sb-points" data-role="sb-s1">0</div>
              <div class="sb-player right" data-role="sb-p1">
                <span class="suit-badge hidden" data-role="sb-p1-suit"></span>
                <span class="sb-name" data-role="sb-p1-name"></span>
                <span class="turn-pip"></span>
              </div>
            </div>
            <span class="sb-divider" aria-hidden="true"></span>
            <div class="sb-tele">
              <span class="sb-tele-item">
                <i class="ball-dot" data-role="sb-target-dot"></i>
                <span class="mini-ball hidden" data-role="sb-target-ball"><span>8</span></span>
                <strong data-role="sb-target-label"></strong>
              </span>
              <span class="sb-tele-item hidden" data-role="sb-break-wrap">
                <span>杆</span><strong data-role="sb-break">0</strong>
              </span>
              <span class="sb-tele-item" data-role="sb-rem-wrap">
                <span data-role="sb-rem-prefix">余</span><strong data-role="sb-rem">0</strong>
              </span>
              <span class="ball-strip hidden" data-role="sb-c8-strip">${c8SlotsHtml}</span>
              <span class="sb-clock hidden" data-role="sb-duel-clock" title="出杆限时倒计时">
                <strong data-role="sb-duel-clock-val">25s</strong>
              </span>
              <span class="sb-spec hidden" data-role="sb-duel-spec">
                ${ICONS.spectate}
                <span data-role="sb-duel-spec-count">0</span>
              </span>
              <span class="sb-net hidden" data-role="sb-duel-net">
                <i class="dot" data-role="sb-duel-net-dot"></i>
                <span data-role="sb-duel-net-ms"></span>
              </span>
            </div>
          </div>

          <div class="sb-chase hidden" data-role="sb-chase">
            <span class="sb-chase-tag" data-role="sb-chase-tag">追分</span>
            <div class="sb-chase-cells">${chaseCellSlotsHtml}</div>
            <span class="sb-divider" aria-hidden="true"></span>
            <span class="ball-strip" data-role="sb-chase-balls">${chaseBallSlotsHtml}</span>
            <span class="sb-clock hidden" data-role="sb-chase-clock" title="出杆限时倒计时">
              <strong data-role="sb-chase-clock-val">25s</strong>
            </span>
            <span class="sb-spec hidden" data-role="sb-chase-spec">
              ${ICONS.spectate}
              <span data-role="sb-chase-spec-count">0</span>
            </span>
            <span class="sb-net hidden" data-role="sb-chase-net">
              <i class="dot" data-role="sb-chase-net-dot"></i>
              <span data-role="sb-chase-net-ms"></span>
            </span>
          </div>
        </div>

        <div class="hud-topright interactive" data-role="topright">
          <button class="ui-ghost hidden" data-act="cycle-rest" data-tip="切换手架/架杆器 (G)" data-tip-pos="bottom">
            ${ICONS.rest}<span class="rest-toggle-text" data-role="rest-label"></span>
          </button>
          <button class="ui-icon-btn" data-act="toggle-help" aria-label="操作与规则说明" data-tip="操作与规则" data-tip-pos="bottom">${ICONS.help}</button>
          <button class="ui-icon-btn" data-act="pause" aria-label="暂停与设置" data-tip="暂停与设置 (Esc)" data-tip-pos="bottom">${ICONS.pause}</button>
        </div>

        <div class="hud-banner-lane" data-role="banner-lane">
          <div class="event-banner" data-role="event-banner" data-tone="gold"></div>
          <div class="callout" data-role="callout" data-tone="gold">
            <div class="callout-title" data-role="callout-title"></div>
            <div class="callout-sub" data-role="callout-sub"></div>
          </div>
        </div>

        <div class="power-rail interactive hidden" data-role="power">
          <div class="power-label" data-role="power-label">拉杆</div>
          <div class="power-track" data-role="power-track">
            <div class="power-tick" style="top:25%"></div>
            <div class="power-tick" style="top:50%"></div>
            <div class="power-tick" style="top:75%"></div>
            <div class="power-fill" data-role="power-fill"></div>
            <div class="power-knob" data-role="power-knob"></div>
          </div>
          <div class="power-val" data-role="power-val">0.0</div>
        </div>

        <div class="disrupt-bar interactive hidden" data-role="disrupt-bar">
          <button class="ui-seg disrupt-smoke-btn" data-act="trigger-smoke" data-tip="点击进入吐烟选向，再用鼠标选定方向后吐烟 ([)" data-tip-pos="top">
            <span class="cig-stick" aria-hidden="true">
              <span class="cig-filter" data-role="smoke-filter"></span>
              <span class="cig-band" data-role="smoke-band"></span>
              <span class="cig-paper" data-role="smoke-paper"></span>
              <span class="cig-ember" data-role="smoke-ember"></span>
            </span>
            <span class="disrupt-label" data-role="smoke-label">红塔山</span>
            <span class="disrupt-count" data-role="smoke-count">7/7</span>
            <span class="disrupt-key">[</span>
          </button>
          <span class="disrupt-divider" aria-hidden="true"></span>
          <button class="ui-seg disrupt-chalk-btn" data-act="trigger-chalk-dust" data-tip="走到袋口狂磕巧克块抖出蓝粉雾（与擦粉共用余量，用完不可擦粉）(])" data-tip-pos="top">
            <span class="chalk-dust-dot" aria-hidden="true"></span>
            <span>抖蓝粉</span>
            <span class="disrupt-count" data-role="chalk-dust-pct">100%</span>
            <span class="disrupt-key">]</span>
          </button>
        </div>

        <div class="emote-bar interactive hidden" data-role="emote-bar">
          ${emoteBtnsHtml}
          <span class="emote-divider" aria-hidden="true"></span>
          <button class="ui-seg emote-mute-btn" data-act="toggle-mute-emotes" data-tip="屏蔽或显示对手表情" data-tip-pos="top">屏蔽</button>
        </div>

        <div class="hud-bottom">
          <div class="nom-bar interactive hidden" data-role="nombar">
            <span class="nom-label" data-role="nom-label">指定彩球</span>
            ${nomBtnsHtml}
          </div>
          <div class="card-hud interactive hidden" data-role="card-hud">
            <div class="card-status-row" data-role="card-status"></div>
            <div class="card-hand-row" data-role="card-hand"></div>
          </div>
          <div class="action-dock interactive hidden" data-role="action-dock">
            <button class="ui-btn ui-btn--primary ui-btn--sm hidden" data-act="confirm-place">${ICONS.check}<span>确认摆球</span></button>
            <button class="ui-ghost hidden" data-act="auto-place" data-tip="自动摆球 (Enter)" data-tip-pos="top">${ICONS.spark}<span data-role="auto-place-label">标准开球位</span></button>
            <button class="ui-ghost ui-ghost--danger hidden" data-act="cancel-stroke" data-tip="取消出杆 (Esc / 右键)" data-tip-pos="top">${ICONS.close}<span>取消出杆</span></button>
            <button class="ui-icon-btn hidden" data-act="nudge-left" aria-label="向左微调" data-tip="向左微调" data-tip-pos="top">${ICONS.chevLeft}</button>
            <button class="ui-ghost hidden" data-act="fine-aim" data-tip="慢速精调 (Alt)" data-tip-pos="top">${ICONS.fine}<span>精调</span></button>
            <button class="ui-ghost hidden" data-act="sight-focus" data-tip="贴杆聚焦 (F)" data-tip-pos="top">${ICONS.focus}<span>聚焦</span></button>
            <button class="ui-ghost hidden" data-act="feather" data-tip="试杆预演 (C)" data-tip-pos="top">${ICONS.feather}<span>试杆</span></button>
            <button class="ui-icon-btn hidden" data-act="nudge-right" aria-label="向右微调" data-tip="向右微调" data-tip-pos="top">${ICONS.chevRight}</button>
            <button class="ui-btn ui-btn--primary ui-btn--sm hidden" data-stance="down" data-role="enter-aim" data-tip="伏身瞄准 (2 / Space / E)" data-tip-pos="top">${ICONS.down}<span>伏身瞄准</span></button>
            <span class="dock-status hidden" data-role="dock-status"></span>
          </div>
        </div>

        <div class="spin-widget interactive hidden" data-role="spin">
          <button class="ui-icon-btn ui-icon-btn--round spin-fab" data-act="toggle-spin" aria-label="调整击球点与仰角" data-tip="击球点与仰角 (IJKL / QE)" data-tip-pos="left">
            <span class="spin-fab-ball">
              <span class="spin-fab-dot" data-role="spin-fab-dot" style="left:50%;top:50%"></span>
            </span>
            <span class="spin-fab-elev" data-role="spin-fab-elev">3°</span>
          </button>
          <div class="spin-popover" data-role="spin-popover">
            <div class="spin-title">
              <span>击球点 SPIN</span>
              <div class="spin-title-actions">
                <button class="ui-ghost" data-act="reset-spin" data-tip="重置中心球 (X)">归中</button>
                <button class="ui-icon-btn" data-act="toggle-spin" aria-label="收起">${ICONS.close}</button>
              </div>
            </div>
            <div class="spin-pad" data-role="spin-pad">
              <div class="spin-safe"></div>
              <div class="spin-cross-h"></div>
              <div class="spin-cross-v"></div>
              <div class="spin-dot" data-role="spin-dot" style="left:50%;top:50%"></div>
            </div>
            <div class="elev-row">
              <button class="ui-icon-btn" data-act="el-down" aria-label="降低仰角" data-tip="降低仰角 (E)">−</button>
              <span data-role="elev-val">仰角 3°</span>
              <button class="ui-icon-btn" data-act="el-up" aria-label="抬高仰角" data-tip="抬高仰角 (Q)">+</button>
            </div>
          </div>
        </div>
      </div>

      <div class="help-popover interactive hidden" data-role="help-popover"></div>
      <div class="modal-backdrop interactive hidden" data-role="decide"></div>
      <div class="modal-backdrop interactive hidden" data-role="over"></div>
      <div class="modal-backdrop interactive hidden" data-role="pause"></div>
      <div class="drawer-backdrop interactive hidden" data-role="hub"></div>
      <div class="modal-backdrop auth-gate-backdrop interactive hidden" data-role="auth-gate"></div>
      <div class="unlock-stack" data-role="unlock-stack"></div>
      <div class="toast" data-role="toast"></div>
    `;

    this.menuEl = this.q('[data-role="menu"]');
    this.lobbyEl = this.q('[data-role="lobby"]');
    this.hudEl = this.q('[data-role="hud"]');
    this.helpEl = this.q('[data-role="help-popover"]');
    this.pauseEl = this.q('[data-role="pause"]');
    this.decideEl = this.q('[data-role="decide"]');
    this.overEl = this.q('[data-role="over"]');
    this.hubEl = this.q('[data-role="hub"]');
    this.authGateEl = this.q('[data-role="auth-gate"]');
    this.unlockStackEl = this.q('[data-role="unlock-stack"]');
    this.toastEl = this.q('[data-role="toast"]');

    const sbC8Balls: MiniBallSlot[] = [];
    for (let i = 0; i < 7; i++) {
      const el = this.q(`[data-c8-slot="${i}"]`);
      const num = el.querySelector<HTMLElement>('span');
      if (!num) throw new Error(`Missing c8 ball span ${i}`);
      sbC8Balls.push({ el, num });
    }

    const sbChaseCells: ChaseCellSlot[] = [];
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const rootEl = this.q(`[data-chase-cell="${i}"]`);
      const name = rootEl.querySelector<HTMLElement>('.chase-name');
      const wins = rootEl.querySelector<HTMLElement>('.chase-wins');
      const score = rootEl.querySelector<HTMLElement>('.chase-score');
      const delta = rootEl.querySelector<HTMLElement>('.chase-delta');
      if (!name || !wins || !score || !delta) throw new Error(`Missing chase cell slot ${i}`);
      sbChaseCells.push({ root: rootEl, name, wins, score, delta });
    }

    const sbChaseBalls: MiniBallSlot[] = [];
    for (let i = 0; i < 9; i++) {
      const el = this.q(`[data-chase-ball="${i}"]`);
      const num = el.querySelector<HTMLElement>('span');
      if (!num) throw new Error(`Missing chase ball span ${i}`);
      sbChaseBalls.push({ el, num });
    }

    const nomBtns = new Map<number, HTMLButtonElement>();
    for (let c = YELLOW; c <= BLACK; c++) {
      nomBtns.set(c, this.qb(`[data-role="nombar"] button[data-nom="${c}"]`));
    }

    const emoteBtns = new Map<EmoteId, HTMLButtonElement>();
    for (const def of EMOTE_DEFS) {
      emoteBtns.set(def.id, this.qb(`[data-role="emote-bar"] button[data-emote="${def.id}"]`));
    }

    const targetBall = this.q('[data-role="sb-target-ball"]');
    const targetBallNum = targetBall.querySelector<HTMLElement>('span');
    if (!targetBallNum) throw new Error('Missing target ball num span');

    this.nodes = {
      bannerLane: this.q('[data-role="banner-lane"]'),
      eventBanner: this.q('[data-role="event-banner"]'),
      callout: this.q('[data-role="callout"]'),
      calloutTitle: this.q('[data-role="callout-title"]'),
      calloutSub: this.q('[data-role="callout-sub"]'),
      scorebug: this.q('[data-role="scorebug"]'),
      sbDuel: this.q('[data-role="sb-duel"]'),
      sbP0: this.q('[data-role="sb-p0"]'),
      sbP0Name: this.q('[data-role="sb-p0-name"]'),
      sbP0Suit: this.q('[data-role="sb-p0-suit"]'),
      sbS0: this.q('[data-role="sb-s0"]'),
      sbF0: this.q('[data-role="sb-f0"]'),
      sbBo: this.q('[data-role="sb-bo"]'),
      sbCenterSep: this.q('[data-role="sb-center-sep"]'),
      sbF1: this.q('[data-role="sb-f1"]'),
      sbS1: this.q('[data-role="sb-s1"]'),
      sbP1: this.q('[data-role="sb-p1"]'),
      sbP1Name: this.q('[data-role="sb-p1-name"]'),
      sbP1Suit: this.q('[data-role="sb-p1-suit"]'),
      sbTargetDot: this.q('[data-role="sb-target-dot"]'),
      sbTargetBall: targetBall,
      sbTargetBallNum: targetBallNum,
      sbTargetLabel: this.q('[data-role="sb-target-label"]'),
      sbBreakWrap: this.q('[data-role="sb-break-wrap"]'),
      sbBreak: this.q('[data-role="sb-break"]'),
      sbRemWrap: this.q('[data-role="sb-rem-wrap"]'),
      sbRemPrefix: this.q('[data-role="sb-rem-prefix"]'),
      sbRem: this.q('[data-role="sb-rem"]'),
      sbC8Strip: this.q('[data-role="sb-c8-strip"]'),
      sbC8Balls,
      sbDuelSpec: this.q('[data-role="sb-duel-spec"]'),
      sbDuelSpecCount: this.q('[data-role="sb-duel-spec-count"]'),
      sbDuelClock: this.q('[data-role="sb-duel-clock"]'),
      sbDuelClockVal: this.q('[data-role="sb-duel-clock-val"]'),
      sbDuelNet: this.q('[data-role="sb-duel-net"]'),
      sbDuelNetDot: this.q('[data-role="sb-duel-net-dot"]'),
      sbDuelNetMs: this.q('[data-role="sb-duel-net-ms"]'),
      sbChase: this.q('[data-role="sb-chase"]'),
      sbChaseTag: this.q('[data-role="sb-chase-tag"]'),
      sbChaseCells,
      sbChaseBalls,
      sbChaseSpec: this.q('[data-role="sb-chase-spec"]'),
      sbChaseSpecCount: this.q('[data-role="sb-chase-spec-count"]'),
      sbChaseClock: this.q('[data-role="sb-chase-clock"]'),
      sbChaseClockVal: this.q('[data-role="sb-chase-clock-val"]'),
      sbChaseNet: this.q('[data-role="sb-chase-net"]'),
      sbChaseNetDot: this.q('[data-role="sb-chase-net-dot"]'),
      sbChaseNetMs: this.q('[data-role="sb-chase-net-ms"]'),
      stanceWalk: this.qb('[data-role="toolbar"] button[data-stance="walk"]'),
      stanceMid: this.qb('[data-role="toolbar"] button[data-role="stance-mid"]'),
      stanceOverhead: this.qb('[data-role="toolbar"] button[data-stance="overhead"]'),
      toolbarUtils: this.q('[data-role="toolbar-utils"]'),
      btnReplay: this.qb('[data-role="toolbar"] button[data-act="replay"]'),
      btnUndo: this.qb('[data-role="toolbar"] button[data-act="undo"]'),
      btnRerack: this.qb('[data-role="toolbar"] button[data-act="rerack"]'),
      btnRetryChallenge: this.qb('[data-role="toolbar"] button[data-act="retry-challenge"]'),
      btnRest: this.qb('[data-role="topright"] button[data-act="cycle-rest"]'),
      restLabel: this.q('[data-role="rest-label"]'),
      btnHelp: this.qb('[data-role="topright"] button[data-act="toggle-help"]'),
      emoteBar: this.q('[data-role="emote-bar"]'),
      emoteBtns,
      btnMuteEmotes: this.qb('[data-role="emote-bar"] button[data-act="toggle-mute-emotes"]'),
      disruptBar: this.q('[data-role="disrupt-bar"]'),
      btnSmokeDisrupt: this.qb('[data-role="disrupt-bar"] button[data-act="trigger-smoke"]'),
      smokeStickPaper: this.q('[data-role="smoke-paper"]'),
      smokeStickEmber: this.q('[data-role="smoke-ember"]'),
      smokeStickFilter: this.q('[data-role="smoke-filter"]'),
      smokeStickBand: this.q('[data-role="smoke-band"]'),
      smokeLabel: this.q('[data-role="smoke-label"]'),
      smokeCount: this.q('[data-role="smoke-count"]'),
      btnChalkDust: this.qb('[data-role="disrupt-bar"] button[data-act="trigger-chalk-dust"]'),
      chalkDustPct: this.q('[data-role="chalk-dust-pct"]'),
      power: this.q('[data-role="power"]'),
      powerTrack: this.q('[data-role="power-track"]'),
      powerLabel: this.q('[data-role="power-label"]'),
      powerFill: this.q('[data-role="power-fill"]'),
      powerKnob: this.q('[data-role="power-knob"]'),
      powerVal: this.q('[data-role="power-val"]'),
      spin: this.q('[data-role="spin"]'),
      spinPad: this.q('[data-role="spin-pad"]'),
      spinDot: this.q('[data-role="spin-dot"]'),
      spinFabDot: this.q('[data-role="spin-fab-dot"]'),
      elevVal: this.q('[data-role="elev-val"]'),
      spinFabElev: this.q('[data-role="spin-fab-elev"]'),
      nomBar: this.q('[data-role="nombar"]'),
      nomLabel: this.q('[data-role="nom-label"]'),
      nomBtns,
      actionDock: this.q('[data-role="action-dock"]'),
      btnConfirmPlace: this.qb('[data-role="action-dock"] button[data-act="confirm-place"]'),
      btnAutoPlace: this.qb('[data-role="action-dock"] button[data-act="auto-place"]'),
      autoPlaceLabel: this.q('[data-role="auto-place-label"]'),
      btnCancelStroke: this.qb('[data-role="action-dock"] button[data-act="cancel-stroke"]'),
      btnNudgeLeft: this.qb('[data-role="action-dock"] button[data-act="nudge-left"]'),
      btnFineAim: this.qb('[data-role="action-dock"] button[data-act="fine-aim"]'),
      btnSightFocus: this.qb('[data-role="action-dock"] button[data-act="sight-focus"]'),
      btnFeather: this.qb('[data-role="action-dock"] button[data-act="feather"]'),
      btnNudgeRight: this.qb('[data-role="action-dock"] button[data-act="nudge-right"]'),
      btnEnterAim: this.qb('[data-role="action-dock"] button[data-role="enter-aim"]'),
      dockStatus: this.q('[data-role="dock-status"]'),
      cardHud: this.q('[data-role="card-hud"]'),
      cardStatus: this.q('[data-role="card-status"]'),
      cardHand: this.q('[data-role="card-hand"]'),
    };

    this.bindSpinPad();
    this.bindPowerBar();
    this.bindGlobalClicks();
    this.flukeBanner = mountFlukeBanner(this.root, () => this.actions.onTriggerEmote('apologize'));
  }

  syncFlukePrompt(view: FlukePromptView | null): void {
    this.flukeBanner.update(view);
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`Missing HUD element: ${sel}`);
    return el;
  }

  private qb(sel: string): HTMLButtonElement {
    const el = this.root.querySelector<HTMLButtonElement>(sel);
    if (!el) throw new Error(`Missing HUD button: ${sel}`);
    return el;
  }

  private setHtml(el: HTMLElement, html: string): void {
    if (this.htmlCache.get(el) === html) return;
    this.htmlCache.set(el, html);
    el.innerHTML = html;
  }

  private getTodayDailySpec(): DailyChallengeSpec {
    const key = todayUtcDateKey();
    if (!this.cachedDailySpec || this.cachedDailySpec.dateKey !== key) {
      this.cachedDailySpec = createDailyChallenge(key);
    }
    return this.cachedDailySpec;
  }

  showCallout(c: Callout, durationMs = 2400): void {
    this.nodes.calloutTitle.textContent = c.title;
    this.nodes.calloutSub.textContent = c.subtitle;
    this.nodes.callout.dataset.tone = c.tone;
    this.nodes.callout.classList.add('is-visible');
    this.nodes.bannerLane.classList.add('has-callout');
    if (this.calloutTimer !== null) clearTimeout(this.calloutTimer);
    this.calloutTimer = setTimeout(() => {
      this.nodes.callout.classList.remove('is-visible');
      this.nodes.bannerLane.classList.remove('has-callout');
    }, durationMs);
  }

  showToast(text: string, durationMs = 2200): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, durationMs);
  }

  showUnlockNotice(notice: UnlockNotice): void {
    const meta = UNLOCK_KIND_META[notice.kind];
    const toast = document.createElement('div');
    toast.className = `unlock-toast kind-${notice.kind}`;

    const eyebrow = document.createElement('div');
    eyebrow.className = 'unlock-eyebrow';
    eyebrow.textContent = meta.eyebrow;

    const title = document.createElement('div');
    title.className = 'unlock-title';
    title.textContent = notice.title;

    const sub = document.createElement('div');
    sub.className = 'unlock-sub';
    sub.textContent = notice.subtitle;

    toast.append(eyebrow, title, sub);
    this.unlockStackEl.appendChild(toast);

    while (this.unlockStackEl.childElementCount > 4) {
      this.unlockStackEl.firstElementChild?.remove();
    }

    requestAnimationFrame(() => {
      toast.classList.add('show');
    });

    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 320);
    }, 3600);
  }

  isHubOpen(): boolean {
    return this.hubTab !== null || this.helpOpen;
  }

  isArmoryOpen(): boolean {
    return this.hubTab === 'armory';
  }

  closeHub(): void {
    if (this.hubTab !== null) {
      this.hubTab = null;
      this.lastRenderedHubTab = null;
      this.lastHubBodyKey = '';
      this.renameOpen = false;
      this.renameDraft = '';
      this.renameError = '';
      this.hubEl.classList.add('hidden');
      this.setHtml(this.hubEl, '');
    }
    if (this.helpOpen) {
      this.closeHelp();
    }
  }

  private closeHelp(): void {
    if (!this.helpOpen) return;
    this.helpOpen = false;
    this.lastHelpKey = '';
    this.helpEl.classList.add('hidden');
    this.nodes.btnHelp.classList.remove('is-active');
    if (document.activeElement === this.nodes.btnHelp) {
      this.nodes.btnHelp.blur();
    }
  }

  private toggleHelp(): void {
    if (this.helpOpen) {
      this.closeHelp();
      return;
    }
    if (this.hubTab !== null) {
      this.hubTab = null;
      this.lastRenderedHubTab = null;
      this.lastHubBodyKey = '';
      this.hubEl.classList.add('hidden');
      this.setHtml(this.hubEl, '');
    }
    this.spinExpanded = false;
    this.nodes.spin.classList.remove('is-expanded');
    this.helpOpen = true;
    this.nodes.btnHelp.classList.add('is-active');
    if (this.lastState) {
      this.renderHelpPopover(this.lastState);
    }
  }

  private openHub(tab: DrawerTab): void {
    this.closeHelp();
    if (tab !== 'account') {
      this.renameOpen = false;
      this.renameDraft = '';
      this.renameError = '';
    }
    this.hubTab = tab;
    if (tab === 'leaderboard') {
      void this.loadLeaderboard(this.leaderboardScope, this.leaderboardVariant);
    }
    if (tab === 'armory') {
      this.actions.onOpenArmory?.();
    }
    if (this.lastState && this.lastRenderedHubTab !== tab) {
      this.renderHubModal(this.lastState);
    }
  }

  private async loadLeaderboard(scope: LeaderboardScope, variant: LeaderboardVariant = this.leaderboardVariant): Promise<void> {
    this.leaderboardScope = scope;
    this.leaderboardVariant = variant;
    this.leaderboardLoading = true;
    const reqId = ++this.leaderboardReqSeq;
    if (this.lastState && this.hubTab === 'leaderboard') {
      this.renderHubModal(this.lastState);
    }
    try {
      const data = await this.actions.onFetchLeaderboard(scope, variant);
      if (reqId !== this.leaderboardReqSeq) return;
      this.leaderboardData = data;
    } finally {
      if (reqId === this.leaderboardReqSeq) {
        this.leaderboardLoading = false;
        if (this.lastState && this.hubTab === 'leaderboard') {
          this.renderHubModal(this.lastState);
        }
      }
    }
  }

  private async submitLogin(rawUsername: string): Promise<void> {
    if (this.loginPending) return;
    this.loginPending = true;
    this.loginError = '';
    const submitBtn = this.authGateEl.querySelector<HTMLButtonElement>('button[data-act="login"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '登录中...';
    }
    try {
      const res = await this.actions.onLogin(rawUsername);
      if (res.ok) {
        this.loginDraft = '';
        this.loginError = '';
        const name = this.lastState?.user?.username ?? rawUsername.trim();
        this.showToast(`欢迎进入球厅 · ${name}`, 2000);
        if (this.hubTab === 'leaderboard') {
          void this.loadLeaderboard(this.leaderboardScope, this.leaderboardVariant);
        }
      } else {
        this.loginError = res.error;
        const errEl = this.authGateEl.querySelector<HTMLElement>('[data-role="login-error"]');
        if (errEl) {
          errEl.textContent = res.error;
          errEl.classList.remove('hidden');
        }
      }
    } finally {
      this.loginPending = false;
      const btn = this.authGateEl.querySelector<HTMLButtonElement>('button[data-act="login"]');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '登录进入球厅';
      }
    }
  }

  private openRenameEditor(): void {
    if (this.renamePending) return;
    this.renameOpen = true;
    this.renameDraft = this.lastState?.user?.username ?? '';
    this.renameError = '';
    if (this.lastState && this.hubTab === 'account') {
      this.renderHubModal(this.lastState);
      const input = this.hubEl.querySelector<HTMLInputElement>('input[data-input="rename-username"]');
      if (input) {
        input.value = this.renameDraft;
        input.focus();
        input.select();
      }
    }
  }

  private closeRenameEditor(): void {
    if (this.renamePending) return;
    this.renameOpen = false;
    this.renameDraft = '';
    this.renameError = '';
    if (this.lastState && this.hubTab === 'account') {
      this.renderHubModal(this.lastState);
    }
  }

  private async submitRename(rawUsername: string): Promise<void> {
    if (this.renamePending) return;
    this.renamePending = true;
    this.renameDraft = rawUsername;
    this.renameError = '';
    if (this.lastState && this.hubTab === 'account') {
      this.renderHubModal(this.lastState);
    }
    try {
      const res = await this.actions.onRenameUsername(rawUsername);
      if (res.ok) {
        this.renameOpen = false;
        this.renameDraft = '';
        this.renameError = '';
        this.leaderboardData = null;
        this.showToast(`游戏名已修改为 ${res.username}`, 2200);
      } else {
        this.renameOpen = true;
        this.renameError = res.error;
        const errEl = this.hubEl.querySelector<HTMLElement>('[data-role="rename-error"]');
        if (errEl) {
          errEl.textContent = res.error;
          errEl.classList.remove('hidden');
        }
      }
    } finally {
      this.renamePending = false;
      if (this.lastState && this.hubTab === 'account') {
        this.renderHubModal(this.lastState);
        if (this.renameOpen) {
          const input = this.hubEl.querySelector<HTMLInputElement>('input[data-input="rename-username"]');
          if (input) {
            input.value = this.renameDraft;
            input.focus();
          }
          const errEl = this.hubEl.querySelector<HTMLElement>('[data-role="rename-error"]');
          if (errEl && this.renameError) {
            errEl.textContent = this.renameError;
            errEl.classList.remove('hidden');
          }
        }
      }
    }
  }

  render(st: HudState): void {
    this.lastState = st;
    this.syncSettingsMirror(st.settings);

    if (st.authState.status !== 'authenticated') {
      this.spinExpanded = false;
      this.stopHoldRepeat();
      this.closeHub();
      this.menuEl.classList.add('hidden');
      if (this.menuEl.childElementCount > 0) {
        this.menuEl.innerHTML = '';
        this.lastRoomKey = '';
      }
      this.lobbyEl.classList.add('hidden');
      this.setHtml(this.lobbyEl, '');
      this.hudEl.classList.add('hidden');
      this.hudEl.dataset.declutter = 'none';
      this.pauseEl.classList.add('hidden');
      if (this.pauseEl.childElementCount > 0) {
        this.pauseEl.innerHTML = '';
        this.lastPauseKey = '';
      }
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      this.syncFlukePrompt(null);
      this.authGateEl.classList.remove('hidden');
      this.renderAuthGate(st);
      return;
    }

    this.authGateEl.classList.add('hidden');
    this.setHtml(this.authGateEl, '');
    this.lastAuthGateKey = '';
    this.lastSuggestedUsername = '';
    this.loginDraft = '';
    this.loginError = '';

    if (st.screen !== 'table' || st.paused || st.phase.kind !== 'aim' || st.drawing) {
      this.spinExpanded = false;
    }
    if (st.screen !== 'table' || st.paused) {
      this.closeHelp();
    }
    const powerActive =
      st.screen === 'table' &&
      !st.paused &&
      st.phase.kind === 'aim' &&
      (st.phase.stance === 'down' || st.phase.stance === 'overhead');
    if (st.screen !== 'table' || st.paused || st.phase.kind !== 'aim') {
      this.stopHoldRepeat();
    }
    if (!powerActive && (this.powerDragging || this.powerPointerId !== null)) {
      const activeId = this.powerPointerId;
      this.powerDragging = false;
      this.powerPointerId = null;
      this.powerFrac = 0;
      if (activeId !== null && this.nodes.power.hasPointerCapture(activeId)) {
        try {
          this.nodes.power.releasePointerCapture(activeId);
        } catch {
        }
      }
    }

    this.menuEl.classList.toggle('hidden', st.screen !== 'menu');
    this.lobbyEl.classList.toggle('hidden', st.screen !== 'lobby');
    this.hudEl.classList.toggle('hidden', st.screen !== 'table');

    if (st.screen === 'menu') {
      this.hudEl.dataset.declutter = 'none';
      if (this.selectedVariant !== st.variant || this.selectedPlayers !== st.playerCount) {
        this.selectedVariant = st.variant;
        this.selectedPlayers = st.playerCount;
        if (isChaseVariant(st.variant)) {
          this.lastChaseVariant = st.variant;
          this.lastChasePlayers = st.playerCount;
        }
        this.ensureValidDrill();
      }
      this.selectedTableTier = st.settings.tableTier;
      this.selectedSetupMode = st.settings.setupMode;
      this.renderMenu(st);
      this.setHtml(this.lobbyEl, '');
      this.pauseEl.innerHTML = '';
      this.lastPauseKey = '';
      this.pauseEl.classList.add('hidden');
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      this.syncFlukePrompt(null);
      this.setShotClockDisplay(null, false);
      this.renderHubModal(st);
      return;
    }

    if (this.menuEl.childElementCount > 0) {
      this.menuEl.innerHTML = '';
      this.lastRoomKey = '';
    }

    if (st.screen === 'lobby') {
      this.hudEl.dataset.declutter = 'none';
      this.renderLobby(st);
      this.pauseEl.innerHTML = '';
      this.lastPauseKey = '';
      this.pauseEl.classList.add('hidden');
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      this.syncFlukePrompt(null);
      this.setShotClockDisplay(null, false);
      this.renderHubModal(st);
      return;
    }

    this.setHtml(this.lobbyEl, '');
    this.renderTableHud(st);
    this.renderHelpPopover(st);
    this.renderDecideModal(st);
    this.renderFrameOverModal(st);
    this.renderPauseModal(st);
    this.renderHubModal(st);
  }

  private renderAuthGate(st: HudState): void {
    const auth = st.authState;
    if (auth.status === 'restoring') {
      const key = `restoring|${auth.username}`;
      if (key === this.lastAuthGateKey && this.authGateEl.childElementCount > 0) return;
      this.lastAuthGateKey = key;
      this.setHtml(
        this.authGateEl,
        `
          <div class="modal-card auth-gate-card auth-gate-card--restoring" role="dialog" aria-modal="true" aria-label="球手登录">
            <div class="brand-eyebrow">CLUB ENTRY · 球厅入场</div>
            <h2>正在恢复登录</h2>
            <p class="modal-desc">正在连接球手 ${escapeHtml(auth.username)}...</p>
          </div>
        `,
      );
      return;
    }

    if (auth.status !== 'unauthenticated') return;

    const suggestedChanged = auth.suggestedUsername !== this.lastSuggestedUsername;
    if (suggestedChanged) {
      this.lastSuggestedUsername = auth.suggestedUsername;
      this.loginDraft = auth.suggestedUsername;
    }

    const key = [
      'unauthenticated',
      this.joinCode,
      this.preferWatch ? '1' : '0',
      this.loginPending ? '1' : '0',
      st.recentUsers.join(','),
    ].join('|');

    if (key === this.lastAuthGateKey && this.authGateEl.childElementCount > 0) {
      if (suggestedChanged) {
        const input = this.authGateEl.querySelector<HTMLInputElement>('input[data-input="login-username"]');
        if (input) input.value = this.loginDraft;
      }
      return;
    }
    this.lastAuthGateKey = key;

    const inviteHtml = this.joinCode
      ? `<div class="auth-invite-pill">登录后将${this.preferWatch ? '观战' : '加入'}房间 <strong>${escapeHtml(this.joinCode)}</strong></div>`
      : '';

    const recentHtml =
      st.recentUsers.length > 0
        ? `<div class="recent-row">
             <span class="recent-label">最近登录</span>
             ${st.recentUsers
               .map(
                 (name) =>
                   `<button type="button" class="ui-ghost" data-act="quick-login" data-username="${escapeAttr(name)}">${escapeHtml(name)}</button>`,
               )
               .join('')}
           </div>`
        : '';

    this.setHtml(
      this.authGateEl,
      `
        <div class="modal-card auth-gate-card" role="dialog" aria-modal="true" aria-label="球手登录">
          <div class="brand-eyebrow">CLUB ENTRY · 球厅入场</div>
          <h2>登录球手账号</h2>
          ${inviteHtml}
          <p class="modal-desc">已为你生成默认随机用户名，可直接登录或自行修改；下次输入相同用户名即可登录并同步战绩。</p>
          <div class="auth-input-row">
            <input
              class="text-input"
              data-input="login-username"
              maxlength="16"
              autocomplete="username"
              value="${escapeAttr(this.loginDraft)}"
              placeholder="输入 1-16 位用户名"
            />
            <button type="button" class="ui-ghost auth-reroll-btn" data-act="reroll-username" title="换一个随机用户名">
              ${ICONS.replay}<span>换一个</span>
            </button>
          </div>
          <div class="login-error ${this.loginError ? '' : 'hidden'}" data-role="login-error">${escapeHtml(this.loginError)}</div>
          <div class="modal-actions">
            <button type="button" class="ui-btn ui-btn--primary ui-btn--block" data-act="login" ${this.loginPending ? 'disabled' : ''}>
              ${this.loginPending ? '登录中...' : '登录进入球厅'}
            </button>
          </div>
          ${recentHtml}
        </div>
      `,
    );
  }

  private ensureValidDrill(): void {
    const valid = drillsForVariant(this.selectedVariant);
    if (!valid.some(([id]) => id === this.selectedDrill)) {
      this.selectedDrill = 'standard';
    }
  }

  private lastShotClockKey = '';

  setShotClockDisplay(remainingSec: number | null, isMyTurn: boolean): void {
    const key = remainingSec === null ? 'off' : `${remainingSec}|${isMyTurn ? 1 : 0}`;
    if (key === this.lastShotClockKey) return;
    this.lastShotClockKey = key;
    const n = this.nodes;
    const visible = remainingSec !== null;
    const warn = visible && remainingSec <= SHOT_CLOCK_WARNING_SEC && remainingSec > SHOT_CLOCK_URGENT_SEC;
    const urgent = visible && remainingSec <= SHOT_CLOCK_URGENT_SEC;
    const text = visible ? `${remainingSec}s` : '';
    for (const [wrap, val] of [
      [n.sbDuelClock, n.sbDuelClockVal],
      [n.sbChaseClock, n.sbChaseClockVal],
    ] as const) {
      wrap.classList.toggle('hidden', !visible);
      if (visible) {
        val.textContent = text;
        wrap.classList.toggle('is-warn', warn);
        wrap.classList.toggle('is-urgent', urgent);
        wrap.classList.toggle('is-mine', isMyTurn);
      } else {
        wrap.classList.remove('is-warn', 'is-urgent', 'is-mine');
      }
    }
  }

  private renderTierAndSetupRows(variant: GameVariant, showHandicap = false, showShotClock = false): string {
    const tierPills = TABLE_TIERS.map((tier) => {
      const def = getTableTier(tier);
      const tdf = computeTableTdf(resolveTableSpec(variant, tier)).toFixed(2);
      return `<button class="pill tier-pill ${this.selectedTableTier === tier ? 'active' : ''}" data-tier="${tier}" title="${escapeAttr(def.subtitle)}">
        <span>${def.shortLabel}</span><small>TDF ${tdf}</small>
      </button>`;
    }).join('');

    const setupPills = SETUP_MODES.map((m) => {
      const def = getSetupMode(m);
      return `<button class="pill ${this.selectedSetupMode === m ? 'active' : ''}" data-setup="${m}" title="${escapeAttr(def.subtitle)}">${def.shortLabel}</button>`;
    }).join('');

    const shotClockHtml = showShotClock
      ? `<div class="field compact-field">
           <label>出杆限时 (Shot Clock)</label>
           <div class="pill-row compact-pills">
             ${SHOT_CLOCK_OPTIONS.map((sec) => {
               const label = sec === 0 ? '不限时' : `${sec}秒`;
               return `<button class="pill ${this.selectedShotClockSec === sec ? 'active' : ''}" data-shotclock="${sec}">${label}</button>`;
             }).join('')}
           </div>
         </div>`
      : '';

    const handicapHtml = showHandicap
      ? `<div class="field compact-field">
           <label>实力让局 / 让分 (Handicap)</label>
           <div class="pill-row">
             <button class="pill ${!this.onlineHandicap ? 'active' : ''}" data-handicap="off">平打对决</button>
             <button class="pill ${this.onlineHandicap ? 'active' : ''}" data-handicap="on" ${this.selectedPlayers > 2 ? 'disabled title="让分仅支持双人对战"' : ''}>按积分让分</button>
           </div>
         </div>`
      : '';

    return `
      <div class="tier-setup-grid">
        <div class="field compact-field">
          <label>球台难度 (TDF)</label>
          <div class="pill-row compact-pills">${tierPills}</div>
        </div>
        <div class="field compact-field">
          <label>器材配置</label>
          <div class="pill-row compact-pills">${setupPills}</div>
        </div>
      </div>
      ${shotClockHtml}
      ${handicapHtml}
    `;
  }

  private renderMenu(st: HudState): void {
    const savedRoomCode = st.savedRoomCode;
    const quality = st.settings.quality;
    const user = st.user;
    const unlocks = st.unlocks;
    const spec = getVariant(this.selectedVariant);
    const todaySpec = this.getTodayDailySpec();
    const todayRec = user?.economy.dailyHistory[todaySpec.dateKey];
    const examSig = user
      ? EXAM_IDS.map((id) => `${user.economy.examBest[id]?.bestScore ?? 0}:${user.economy.examBest[id]?.bestGrade ?? ''}`).join(',')
      : '';
    const hasJoinCode = this.joinCode.trim().length === 5;
    const key = [
      this.selectedVariant,
      this.selectedPlayers,
      this.menuTab,
      this.selectedBestOf,
      this.selectedDiff,
      this.selectedDrill,
      this.selectedTableTier,
      this.selectedSetupMode,
      this.selectedShotClockSec,
      this.onlineHandicap ? '1' : '0',
      this.selectedGhostId,
      this.selectedGhostRace,
      savedRoomCode ?? '',
      quality,
      user?.key ?? '',
      user?.username ?? '',
      user?.stats.rating ?? 0,
      user?.sportsmanship.rating ?? 0,
      user?.sportsmanship.recentSnubStreak ?? 0,
      user?.stats.wins ?? 0,
      user?.stats.losses ?? 0,
      user?.economy.chips ?? 0,
      user?.economy.orderOfMerit ?? 0,
      user?.economy.trophies.join(',') ?? '',
      todayRec?.cleared ? `1:${todayRec.grade}:${todayRec.shotsTaken}` : '0',
      examSig,
      st.settings.cueStyle,
      st.settings.handGesture,
      st.settings.bridgeAccessory,
      st.settings.cigaretteId,
      st.settings.clothStyle,
      st.settings.aiDisruptionLevel,
      unlocks.unlockedAchievementCount,
      unlocks.totalAchievementCount,
      hasJoinCode ? '1' : '0',
      this.preferWatch ? '1' : '0',
    ].join('|');
    if (key === this.lastRoomKey && this.menuEl.children.length > 0) return;
    this.lastRoomKey = key;

    const brand = brandMeta(this.selectedVariant, this.selectedPlayers);
    const drills = drillsForVariant(this.selectedVariant);
    const isChase = spec.carryScores;
    const isMultiPlayer = this.selectedPlayers > 2;
    const trophyCount = user?.economy.trophies.length ?? 0;

    const accountCornerHtml = user
      ? `<button class="ui-ghost menu-corner-btn" data-act="open-drawer" data-drawer="account">
           <span class="corner-avatar">${escapeHtml(Array.from(user.username)[0]?.toUpperCase() ?? 'P')}</span>
           <span class="corner-label">${escapeHtml(user.username)}</span>
           <span class="corner-meta">${user.stats.rating} · ${formatSportsmanshipBadgeHtml(user.sportsmanship)} · 💰${user.economy.chips}</span>
         </button>`
      : '';

    const rejoinHtml = savedRoomCode
      ? `<div class="rejoin-strip">
           <span>未结束联机房间 <strong>${escapeHtml(savedRoomCode)}</strong></span>
           <button class="ui-btn ui-btn--sm ui-btn--primary" data-act="rejoin">立即重连</button>
         </div>`
      : '';

    const boButtons = BEST_OF.map(
      (n) =>
        `<button class="ui-seg ${this.selectedBestOf === n ? 'is-active' : ''}" data-bo="${n}">${
          isChase ? `${n}局` : `BO${n}`
        }</button>`,
    ).join('');

    const aiStartLabel =
      this.selectedVariant === 'snooker'
        ? '开始斯诺克对局'
        : isMultiPlayer
          ? `开始${chasePlayersLabelZh(this.selectedPlayers)}${spec.nameZh}`
          : `开始${spec.nameZh}`;

    const createOnlineLabel = isMultiPlayer
      ? `创建 ${this.selectedPlayers} 人追分房间`
      : this.selectedVariant === 'snooker'
        ? '创建联机房间'
        : `创建${spec.nameZh}房间`;

    const chasePlayerButtons = (isChase ? spec.supportedPlayers : getVariant(this.lastChaseVariant).supportedPlayers)
      .map(
        (count) =>
          `<button class="ui-seg ${this.selectedPlayers === count ? 'is-active' : ''}" data-players="${count}">${count}人</button>`,
      )
      .join('');

    let controlsHtml = '';
    if (this.menuTab === 'ai') {
      controlsHtml = `
        <div class="ui-seg-group">
          ${(['club', 'county', 'pro'] as const)
            .map(
              (d) =>
                `<button class="ui-seg ${this.selectedDiff === d ? 'is-active' : ''}" data-diff="${d}">${
                  d === 'club' ? '俱乐部' : d === 'county' ? '郡级职业' : this.selectedVariant === 'snooker' ? '克鲁斯堡大师' : '职业大师'
                }</button>`,
            )
            .join('')}
        </div>
        <div class="ui-seg-group">${boButtons}</div>
        ${this.renderTierAndSetupRows(this.selectedVariant, false, true)}
        <div class="field compact-field">
          <label>AI 吐烟干扰</label>
          <div class="pill-row compact-pills">
            ${AI_DISRUPTION_LEVELS.map(
              (lvl) =>
                `<button class="pill ${st.settings.aiDisruptionLevel === lvl ? 'active' : ''}" data-ai-disrupt="${lvl}">${AI_DISRUPTION_LABEL_ZH[lvl]}</button>`,
            ).join('')}
          </div>
        </div>
        <button class="ui-btn ui-btn--primary ui-btn--block" data-act="start-ai">${aiStartLabel}</button>
      `;
    } else if (this.menuTab === 'practice') {
      controlsHtml = `
        <div class="ui-seg-group">
          ${drills
            .map(
              ([id, label]) =>
                `<button class="ui-seg ${this.selectedDrill === id ? 'is-active' : ''}" data-drill="${id}">${label}</button>`,
            )
            .join('')}
        </div>
        ${this.renderTierAndSetupRows(this.selectedVariant, false, false)}
        <button class="ui-btn ui-btn--primary ui-btn--block" data-act="start-practice">开始${spec.nameZh}练习</button>
      `;
    } else if (this.menuTab === 'online') {
      const primaryJoin = hasJoinCode && !this.preferWatch;
      const primaryWatch = hasJoinCode && this.preferWatch;
      controlsHtml = `
        <div class="ui-seg-group">${boButtons}</div>
        ${this.renderTierAndSetupRows(this.selectedVariant, true, true)}
        <button class="ui-btn ${hasJoinCode ? '' : 'ui-btn--primary'} ui-btn--block" data-act="create-online">${createOnlineLabel}</button>
        <div class="online-join-row">
          <input class="text-input code-input" data-input="code" maxlength="5" value="${escapeAttr(this.joinCode)}" placeholder="5位房间码" />
          <button class="ui-btn ${primaryJoin ? 'ui-btn--primary' : ''}" data-act="join-online">加入房间</button>
          <button class="ui-btn ${primaryWatch ? 'ui-btn--primary' : ''}" data-act="spectate-online">${ICONS.spectate}<span>观战</span></button>
        </div>
      `;
    } else if (this.menuTab === 'tour') {
      const chips = user?.economy.chips ?? 0;
      const merit = user?.economy.orderOfMerit ?? 0;
      const showStipend = Boolean(user && chips < FREE_CLUB_STIPEND_FLOOR);
      const setupPills = SETUP_MODES.map((m) => {
        const def = getSetupMode(m);
        return `<button class="pill ${this.selectedSetupMode === m ? 'active' : ''}" data-setup="${m}">${def.label}</button>`;
      }).join('');

      const eventCards = TOUR_EVENT_IDS.map((id) => {
        const ev = getTourEvent(id);
        const trophy = getTrophyDef(ev.trophyId);
        const tier = getTableTier(ev.tableTier);
        const tdf = computeTableTdf(resolveTableSpec(ev.variant, ev.tableTier)).toFixed(2);
        const totalPrize = ev.roundPrizes[0] + ev.roundPrizes[1] + ev.roundPrizes[2];
        const earned = Boolean(user?.economy.trophies.includes(ev.trophyId));
        const lockedByMerit = ev.minOrderOfMerit > 0 && merit < ev.minOrderOfMerit;
        const variantZh = getVariant(ev.variant).nameZh;

        return `
          <div class="tour-card ${earned ? 'won' : ''} ${lockedByMerit ? 'locked' : ''}">
            <div class="tour-card-top">
              <div>
                <div class="tour-title">${ev.title} ${earned ? '<span class="trophy-won-pill">已夺冠</span>' : ''}</div>
                <div class="tour-meta">${variantZh} · BO${ev.bestOf} · ${tier.shortLabel} (TDF ${tdf})</div>
              </div>
              <span class="trophy-chip" style="--trophy-c:${trophy.accentHex}">${trophy.shortLabel}</span>
            </div>
            <div class="tour-card-bot">
              <div class="tour-reqs">
                <span>报名费 <strong>${ev.buyIn}</strong></span>
                <span>总奖金 <strong>${totalPrize}</strong></span>
                ${ev.minOrderOfMerit > 0 ? `<span class="${lockedByMerit ? 'req-miss' : ''}">门槛 ${ev.minOrderOfMerit} 积分</span>` : '<span>无门槛</span>'}
              </div>
              <button class="ui-btn ui-btn--sm ${lockedByMerit ? 'is-locked' : 'ui-btn--primary'}" data-start-tour="${ev.id}">
                ${lockedByMerit ? '未达积分' : '报名参赛'}
              </button>
            </div>
          </div>
        `;
      }).join('');

      controlsHtml = `
        <div class="tour-bankroll">
          <span>筹码 <strong>${chips}</strong></span>
          <span>奖金积分 <strong>${merit}</strong></span>
          <span>奖杯 <strong>${trophyCount}/${TROPHY_IDS.length}</strong></span>
          ${showStipend ? '<button class="ui-btn ui-btn--sm ui-btn--primary" data-act="claim-stipend">领免费补贴</button>' : ''}
        </div>
        <div class="field compact-field">
          <label>巡回赛器材配置</label>
          <div class="pill-row">${setupPills}</div>
        </div>
        <div class="tour-list">${eventCards}</div>
      `;
    } else {
      const dailyTier = getTableTier(todaySpec.tableTier);
      const dailyVariantZh = getVariant(todaySpec.variant).nameZh;
      const dailyBadge = todayRec?.cleared
        ? `<span class="grade-badge ${EXAM_GRADE_BADGE[todayRec.grade].cls}">已通关 · ${EXAM_GRADE_BADGE[todayRec.grade].label} (${todayRec.shotsTaken}杆)</span>`
        : `<span class="grade-badge grade-none">今日未通关</span>`;

      const ghostDef = getGhostDef(this.selectedGhostId);
      const ghostWins = user?.economy.ghostWinsById[this.selectedGhostId] ?? 0;
      const ghostPills = GHOST_IDS.map((gid) => {
        const g = getGhostDef(gid);
        return `<button class="pill ${this.selectedGhostId === gid ? 'active' : ''}" data-ghost="${gid}">${g.shortLabel}</button>`;
      }).join('');
      const ghostRacePills = [3, 5, 7]
        .map(
          (r) =>
            `<button class="pill ${this.selectedGhostRace === r ? 'active' : ''}" data-ghost-race="${r}">抢${r}</button>`,
        )
        .join('');
      const ghostTierPills = TABLE_TIERS.map((tier) => {
        const def = getTableTier(tier);
        return `<button class="pill ${this.selectedTableTier === tier ? 'active' : ''}" data-tier="${tier}">${def.shortLabel}</button>`;
      }).join('');

      const examCards = EXAM_IDS.map((eid) => {
        const ex = getExamDef(eid);
        const rec = user?.economy.examBest[eid];
        const grade: ExamGrade = rec?.bestGrade ?? 'none';
        const gBadge = EXAM_GRADE_BADGE[grade];
        const tier = getTableTier(ex.tableTier);
        return `
          <div class="exam-card ${grade !== 'none' ? 'passed' : ''}">
            <div class="exam-card-head">
              <span class="exam-card-title">${ex.shortLabel}</span>
              <span class="grade-badge ${gBadge.cls}">${rec ? `${gBadge.label} ${rec.bestScore}` : '未考'}</span>
            </div>
            <div class="exam-card-meta">${getVariant(ex.variant).nameZh} · ${tier.shortLabel}</div>
            <button class="ui-btn ui-btn--sm ui-btn--primary" data-start-exam="${ex.id}">参加考级</button>
          </div>
        `;
      }).join('');

      controlsHtml = `
        <div class="challenge-stack">
          <div class="challenge-card daily-card">
            <div class="challenge-head">
              <div>
                <div class="challenge-eyebrow">DAILY CHALLENGE · ${todaySpec.dateKey}</div>
                <div class="challenge-title">每日确定性残局</div>
              </div>
              ${dailyBadge}
            </div>
            <div class="challenge-meta">${dailyVariantZh} · ${dailyTier.shortLabel} · 标准杆 ${todaySpec.parShots} 杆 · 奖励 ${todaySpec.rewardChips} 筹码</div>
            <button class="ui-btn ui-btn--sm ui-btn--primary ui-btn--block" data-act="start-daily">开始今日挑战</button>
          </div>

          <div class="challenge-card ghost-card">
            <div class="challenge-head">
              <div>
                <div class="challenge-eyebrow">PLAYING THE GHOST</div>
                <div class="challenge-title">打幽灵清台赛</div>
              </div>
              <span class="challenge-stat">胜场 ${ghostWins} · 胜奖 ${ghostDef.rewardChipsPerWin} 筹码</span>
            </div>
            <div class="pill-row compact-pills">${ghostPills}</div>
            <div class="ghost-sub-controls">
              <div class="pill-row compact-pills">${ghostRacePills}</div>
              <div class="pill-row compact-pills">${ghostTierPills}</div>
            </div>
            <button class="ui-btn ui-btn--sm ui-btn--primary ui-btn--block" data-act="start-ghost">迎战${ghostDef.shortLabel}</button>
          </div>

          <div class="challenge-card exam-panel">
            <div class="challenge-head">
              <div>
                <div class="challenge-eyebrow">PAT / BU CERTIFICATION</div>
                <div class="challenge-title">PAT / BU 考级认证</div>
              </div>
              <span class="challenge-stat">6 项专项考核</span>
            </div>
            <div class="exam-grid">${examCards}</div>
          </div>
        </div>
      `;
    }

    const showVariantSelector = this.menuTab === 'ai' || this.menuTab === 'practice' || this.menuTab === 'online';
    const isWideMenu = this.menuTab === 'tour' || this.menuTab === 'challenge';

    this.menuEl.innerHTML = `
      <div class="menu-topbar">
        <div class="menu-brand">
          <div class="brand-eyebrow">${brand.eyebrow}</div>
          <h1 class="brand-title">${brand.title}</h1>
        </div>
        <div class="menu-corners">
          ${accountCornerHtml}
          <button class="ui-ghost menu-corner-btn" data-act="open-hub" data-hub="armory">
            ${ICONS.trophy}
            <span class="corner-label">馆藏</span>
            <span class="corner-meta">${unlocks.unlockedAchievementCount}/${unlocks.totalAchievementCount}</span>
          </button>
          <button class="ui-ghost menu-corner-btn" data-act="open-hub" data-hub="trophies">
            <span class="corner-label">荣誉</span>
            <span class="corner-meta">${trophyCount}/${TROPHY_IDS.length}</span>
          </button>
          <button class="ui-ghost menu-corner-btn" data-act="open-drawer" data-drawer="settings">
            ${ICONS.sliders}
            <span class="corner-label">${QUALITY_LABEL_ZH[quality]}</span>
          </button>
        </div>
      </div>

      <div class="menu-launch ${isWideMenu ? 'is-wide' : ''}">
        ${rejoinHtml}
        ${
          showVariantSelector
            ? `<div class="ui-seg-group menu-family-group">
                 <button class="ui-seg ${this.selectedVariant === 'snooker' ? 'is-active' : ''}" data-preset="snooker">斯诺克</button>
                 <button class="ui-seg ${this.selectedVariant === 'chinese8' ? 'is-active' : ''}" data-preset="chinese8">中式八球</button>
                 <button class="ui-seg ${this.selectedVariant === 'cards' ? 'is-active' : ''}" data-preset="cards">卡牌八球</button>
                 <button class="ui-seg ${isChase ? 'is-active' : ''}" data-family="chase">追分</button>
               </div>
               <div class="chase-subrow ${isChase ? '' : 'hidden'}" data-role="chase-options">
                 <div class="ui-seg-group">
                   <button class="ui-seg ${this.selectedVariant === 'chase9' ? 'is-active' : ''}" data-preset="chase9">9球</button>
                   <button class="ui-seg ${this.selectedVariant === 'chase6' ? 'is-active' : ''}" data-preset="chase6">6球</button>
                   <button class="ui-seg ${this.selectedVariant === 'chase4' ? 'is-active' : ''}" data-preset="chase4">4球</button>
                 </div>
                 <div class="ui-seg-group">
                   ${chasePlayerButtons}
                 </div>
               </div>`
            : ''
        }
        <div class="ui-seg-group">
          <button class="ui-seg ${this.menuTab === 'ai' ? 'is-active' : ''}" data-tab="ai">对战 AI</button>
          <button class="ui-seg ${this.menuTab === 'practice' ? 'is-active' : ''}" data-tab="practice">练习</button>
          <button class="ui-seg ${this.menuTab === 'online' ? 'is-active' : ''}" data-tab="online">${isMultiPlayer ? `${chasePlayersLabelZh(this.selectedPlayers)}联机` : '联机'}</button>
          <button class="ui-seg ${this.menuTab === 'tour' ? 'is-active' : ''}" data-tab="tour">巡回赛</button>
          <button class="ui-seg ${this.menuTab === 'challenge' ? 'is-active' : ''}" data-tab="challenge">考级挑战</button>
        </div>
        <div class="menu-controls">${controlsHtml}</div>
      </div>
    `;
  }

  private renderLobby(st: HudState): void {
    const spec = getVariant(st.variant);
    const tier = getTableTier(st.tableTier);
    const matchTag = spec.carryScores ? `共 ${st.bestOf} 局` : `BEST OF ${st.bestOf}`;
    const setupTag = st.setupMode === 'open' ? '开放球包' : '统一器材';
    const isSpectator = st.role === 'spectator';
    const seatRows: string[] = [];
    for (let i = 0; i < st.playerCount; i++) {
      const p = st.players[i];
      const online = Boolean(p?.online);
      const label = p?.name || (i === 0 ? '房主' : '等待对手入座...');
      seatRows.push(`
        <div class="seat-row">
          <span><i class="dot ${online ? 'online' : ''}"></i><span class="seat-tag">${i + 1}号位</span>${escapeHtml(label)}</span>
          <span style="color: ${online ? 'var(--brass-bright)' : 'var(--muted)'}">${online ? '已入座' : '空位'}</span>
        </div>
      `);
    }

    const handicapLine = st.handicapPlan?.enabled
      ? `<div class="handicap-banner">${escapeHtml(st.handicapPlan.description)}</div>`
      : '';

    const spectatorStripHtml =
      st.spectators.length > 0
        ? `<div class="spectator-strip">
             <span class="spectator-strip-label">${ICONS.spectate}<span>观战席 (${st.spectators.length})</span></span>
             <span class="spectator-strip-names">${st.spectators.map((s) => escapeHtml(s.name)).join(' · ')}</span>
           </div>`
        : '';

    const eyebrowBase = `${spec.nameZh} · ${st.playerCount}人 · ${matchTag} · ${tier.shortLabel} (TDF ${st.tableTdf.toFixed(2)}) · ${setupTag}`;
    const eyebrow = isSpectator ? `观战席 · ${eyebrowBase}` : eyebrowBase;

    const desc = isSpectator
      ? `你正在观战席等候，${st.playerCount}位球手全部入座后将自动进入球台观战。`
      : `将房间码或邀请链接发送给好友，${st.playerCount}位球手全部入座后立即开局。`;

    const actionsHtml = isSpectator
      ? `
          <button class="ui-btn ui-btn--primary ui-btn--block" data-act="copy-watch">复制观战链接</button>
          <button class="ui-btn ui-btn--block" data-act="leave-menu">退出观战</button>
        `
      : `
          <button class="ui-btn ui-btn--primary ui-btn--block" data-act="copy-invite">复制邀请链接</button>
          <button class="ui-btn ui-btn--block" data-act="copy-watch">复制观战链接</button>
          <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
        `;

    this.setHtml(this.lobbyEl, `
      <div class="lobby-card">
        <div class="brand-eyebrow">${eyebrow}</div>
        <div class="room-code">${escapeHtml(st.roomCode || '-----')}</div>
        <p class="modal-desc">${desc}</p>
        ${handicapLine}
        <div class="seat-list">${seatRows.join('')}</div>
        ${spectatorStripHtml}
        <div class="modal-actions">${actionsHtml}</div>
      </div>
    `);
  }

  private renderTableHud(st: HudState): void {
    const g = st.game;
    if (!g) return;
    const spec = getVariant(g.variant);
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    const n = this.nodes;

    this.hudEl.dataset.declutter = st.drawing ? 'drawing' : st.sightFocus ? 'focus' : 'none';

    const isChallengeMode = st.mode === 'exam' || st.mode === 'ghost' || st.mode === 'daily';
    const isChase = spec.family === 'chase' && !isChallengeMode;
    n.sbDuel.classList.toggle('hidden', isChase);
    n.sbChase.classList.toggle('hidden', !isChase);

    const onlineMode = st.mode === 'online';
    const isSpectator = st.role === 'spectator';
    const isConnected = st.connection === 'connected';
    const rttLabel = `${st.rttMs}ms`;
    const showSpecPill = onlineMode && (st.spectators.length > 0 || isSpectator);
    const specTooltip =
      st.spectators.length > 0
        ? `观战 (${st.spectators.length}): ${st.spectators.map((s) => s.name).join('、')}`
        : '观战中';

    let bannerText = '';
    let bannerTone: 'gold' | 'warn' | 'foul' = 'gold';

    if (!isChase) {
      n.sbDuelSpec.classList.toggle('hidden', !showSpecPill);
      if (showSpecPill) {
        n.sbDuelSpec.classList.toggle('is-spectating', isSpectator);
        n.sbDuelSpecCount.textContent = String(st.spectators.length);
        n.sbDuelSpec.title = specTooltip;
      }

      n.sbDuelNet.classList.toggle('hidden', !onlineMode);
      if (onlineMode) {
        n.sbDuelNetDot.classList.toggle('online', isConnected);
        n.sbDuelNetMs.textContent = rttLabel;
      }

      if (st.mode === 'exam' && st.activeExam) {
        const ex = st.activeExam;
        const def = getExamDef(ex.examId);
        n.sbP0.classList.toggle('is-active', !ex.finished);
        n.sbP1.classList.remove('is-active');
        n.sbP0Name.textContent = st.players[0]?.name || '考生';
        n.sbP1Name.textContent = def.shortLabel;
        n.sbS0.textContent = String(ex.score);
        n.sbS1.textContent = '100';
        n.sbF0.textContent = '';
        n.sbCenterSep.classList.add('hidden');
        n.sbBo.textContent = `考级 ${ex.stepIndex + 1}/${ex.totalSteps}`;
        n.sbF1.textContent = '';
        updateSuitBadge(n.sbP0Suit, null);
        updateSuitBadge(n.sbP1Suit, null);
        bannerText = ex.step.goalText;
        bannerTone = 'gold';

        if (spec.family === 'snooker') {
          const targetInfo = describeTarget(g, st.nominated);
          n.sbTargetDot.classList.remove('hidden');
          n.sbTargetDot.style.background = targetInfo.color;
          n.sbTargetBall.classList.add('hidden');
          n.sbTargetLabel.textContent = targetInfo.label;
          n.sbBreakWrap.classList.toggle('hidden', g.breakPts <= 0);
          if (g.breakPts > 0) n.sbBreak.textContent = String(g.breakPts);
          n.sbRemWrap.classList.remove('hidden');
          n.sbRemPrefix.textContent = '余';
          n.sbRem.textContent = String(pointsRemaining(g));
          n.sbC8Strip.classList.add('hidden');
        } else {
          const targets = ballsOn(g);
          const lowest = targets[0] ?? -1;
          n.sbTargetDot.classList.add('hidden');
          n.sbBreakWrap.classList.add('hidden');
          n.sbRemWrap.classList.add('hidden');
          if (lowest > 0) {
            updateMiniBall({ el: n.sbTargetBall, num: n.sbTargetBallNum }, spec, lowest, { target: true });
            n.sbTargetLabel.textContent = `${lowest}号`;
          } else {
            n.sbTargetBall.classList.add('hidden');
            n.sbTargetLabel.textContent = '完成';
          }
          n.sbC8Strip.classList.toggle('hidden', targets.length <= 1);
          for (let i = 0; i < 7; i++) {
            const slot = n.sbC8Balls[i];
            if (i < targets.length) {
              updateMiniBall(slot, spec, targets[i], { target: targets[i] === lowest });
            } else {
              slot.el.classList.add('hidden');
            }
          }
        }
      } else if (st.mode === 'daily' && st.activeDaily) {
        const d = st.activeDaily;
        n.sbP0.classList.toggle('is-active', !d.finished);
        n.sbP1.classList.remove('is-active');
        n.sbP0Name.textContent = st.players[0]?.name || '挑战者';
        n.sbP1Name.textContent = '标准杆';
        n.sbS0.textContent = String(d.shotsTaken);
        n.sbS1.textContent = String(d.spec.parShots);
        n.sbF0.textContent = '';
        n.sbCenterSep.classList.add('hidden');
        n.sbBo.textContent = `每日残局 · PAR ${d.spec.parShots}`;
        n.sbF1.textContent = '';
        updateSuitBadge(n.sbP0Suit, null);
        updateSuitBadge(n.sbP1Suit, null);
        bannerText = `每日残局 · 第 ${d.shotsTaken} 杆 / Par ${d.spec.parShots}`;
        bannerTone = 'gold';

        if (spec.family === 'snooker') {
          const targetInfo = describeTarget(g, st.nominated);
          n.sbTargetDot.classList.remove('hidden');
          n.sbTargetDot.style.background = targetInfo.color;
          n.sbTargetBall.classList.add('hidden');
          n.sbTargetLabel.textContent = targetInfo.label;
          n.sbBreakWrap.classList.add('hidden');
          n.sbRemWrap.classList.remove('hidden');
          n.sbRemPrefix.textContent = '余';
          n.sbRem.textContent = String(pointsRemaining(g));
          n.sbC8Strip.classList.add('hidden');
        } else {
          const targets = ballsOn(g);
          const lowest = targets[0] ?? -1;
          n.sbTargetDot.classList.add('hidden');
          n.sbBreakWrap.classList.add('hidden');
          n.sbRemWrap.classList.add('hidden');
          if (lowest > 0) {
            updateMiniBall({ el: n.sbTargetBall, num: n.sbTargetBallNum }, spec, lowest, { target: true });
            n.sbTargetLabel.textContent = `${lowest}号`;
          } else {
            n.sbTargetBall.classList.add('hidden');
            n.sbTargetLabel.textContent = '清台';
          }
          n.sbC8Strip.classList.toggle('hidden', targets.length <= 1);
          for (let i = 0; i < 7; i++) {
            const slot = n.sbC8Balls[i];
            if (i < targets.length) {
              updateMiniBall(slot, spec, targets[i], { target: targets[i] === lowest });
            } else {
              slot.el.classList.add('hidden');
            }
          }
        }
      } else if (st.mode === 'ghost' && st.activeGhost) {
        const gh = st.activeGhost.ghost;
        n.sbP0.classList.toggle('is-active', !gh.over);
        n.sbP1.classList.remove('is-active');
        n.sbP0Name.textContent = st.players[0]?.name || '挑战者';
        n.sbP1Name.textContent = '幽灵 (Ghost)';
        n.sbS0.textContent = String(gh.playerRacks);
        n.sbS1.textContent = String(gh.ghostRacks);
        n.sbF0.textContent = '';
        n.sbCenterSep.classList.add('hidden');
        n.sbBo.textContent = `GHOST · 抢${gh.raceTo}`;
        n.sbF1.textContent = '';
        updateSuitBadge(n.sbP0Suit, null);
        updateSuitBadge(n.sbP1Suit, null);
        if (gh.currentStreak > 0) {
          bannerText = `打幽灵 · 当前连清 ${gh.currentStreak} 盘`;
          bannerTone = 'gold';
        }
        const targets = ballsOn(g);
        const lowest = targets[0] ?? -1;
        n.sbTargetDot.classList.add('hidden');
        n.sbBreakWrap.classList.add('hidden');
        n.sbRemWrap.classList.add('hidden');
        if (lowest > 0) {
          updateMiniBall({ el: n.sbTargetBall, num: n.sbTargetBallNum }, spec, lowest, { target: true });
          n.sbTargetLabel.textContent = `${lowest}号`;
        } else {
          n.sbTargetBall.classList.add('hidden');
          n.sbTargetLabel.textContent = '本盘结束';
        }
        n.sbC8Strip.classList.toggle('hidden', targets.length <= 1);
        for (let i = 0; i < 7; i++) {
          const slot = n.sbC8Balls[i];
          if (i < targets.length) {
            updateMiniBall(slot, spec, targets[i], { target: targets[i] === lowest });
          } else {
            slot.el.classList.add('hidden');
          }
        }
      } else {
        const p0 = st.players[0]?.name || 'Player 1';
        const p1 = st.players[1]?.name || 'Player 2';
        n.sbP0.classList.toggle('is-active', g.turn === 0 && g.phase !== 'over');
        n.sbP1.classList.toggle('is-active', g.turn === 1 && g.phase !== 'over');
        n.sbP0Name.textContent = p0;
        n.sbP1Name.textContent = p1;
        n.sbS0.textContent = String(g.scores[0]);
        n.sbS1.textContent = String(g.scores[1]);
        n.sbF0.textContent = String(g.frames[0]);
        n.sbCenterSep.classList.remove('hidden');
        n.sbBo.textContent = ` · BO${st.bestOf} · `;
        n.sbF1.textContent = String(g.frames[1]);

        if (spec.family === 'snooker') {
          updateSuitBadge(n.sbP0Suit, null);
          updateSuitBadge(n.sbP1Suit, null);

          const targetInfo = describeTarget(g, st.nominated);
          n.sbTargetDot.classList.remove('hidden');
          n.sbTargetDot.style.background = targetInfo.color;
          n.sbTargetBall.classList.add('hidden');
          n.sbTargetLabel.textContent = targetInfo.label;

          n.sbBreakWrap.classList.toggle('hidden', g.breakPts <= 0);
          if (g.breakPts > 0) n.sbBreak.textContent = String(g.breakPts);

          const rem = pointsRemaining(g);
          n.sbRemWrap.classList.remove('hidden');
          n.sbRemPrefix.textContent = '余';
          n.sbRem.textContent = String(rem);
          n.sbC8Strip.classList.add('hidden');

          const diff = Math.abs(g.scores[0] - g.scores[1]);
          if (g.phase !== 'over' && g.freeBall) {
            bannerText = '自由球权 · 可指定任意彩球';
            bannerTone = 'gold';
          } else if (g.phase !== 'over' && diff > rem) {
            bannerText = `需做斯诺克 · 差 ${diff - rem} 分`;
            bannerTone = 'warn';
          }
        } else {
          updateSuitBadge(n.sbP0Suit, g.suits[0] ?? 'open');
          updateSuitBadge(n.sbP1Suit, g.suits[1] ?? 'open');
          n.sbBreakWrap.classList.add('hidden');
          n.sbTargetDot.classList.add('hidden');

          const activeSuit = g.suits[g.turn] ?? 'open';
          if (g.phase === 'over') {
            n.sbTargetBall.classList.add('hidden');
            n.sbTargetLabel.textContent = '本局结束';
            n.sbRemWrap.classList.add('hidden');
            n.sbC8Strip.classList.add('hidden');
          } else if (activeSuit === 'open') {
            n.sbTargetBall.classList.add('hidden');
            n.sbTargetLabel.textContent = '自由球';
            n.sbRemWrap.classList.remove('hidden');
            n.sbRemPrefix.textContent = '余';
            n.sbRem.textContent = `${pointsRemaining(g)}球`;
            n.sbC8Strip.classList.add('hidden');
          } else {
            const rangeStart = activeSuit === 'solids' ? 1 : 9;
            const rangeEnd = activeSuit === 'solids' ? 7 : 15;
            const left: number[] = [];
            for (let b = rangeStart; b <= rangeEnd; b++) {
              if (g.on[b]) left.push(b);
            }
            if (left.length === 0) {
              updateMiniBall({ el: n.sbTargetBall, num: n.sbTargetBallNum }, spec, 8, { target: true });
              n.sbTargetLabel.textContent = '黑8';
              n.sbRemWrap.classList.add('hidden');
              n.sbC8Strip.classList.add('hidden');
            } else {
              n.sbTargetBall.classList.add('hidden');
              n.sbTargetLabel.textContent = activeSuit === 'solids' ? '全色' : '花色';
              n.sbRemWrap.classList.add('hidden');
              n.sbC8Strip.classList.remove('hidden');
              for (let i = 0; i < 7; i++) {
                const slot = n.sbC8Balls[i];
                if (i < left.length) {
                  updateMiniBall(slot, spec, left[i]);
                } else {
                  slot.el.classList.add('hidden');
                }
              }
            }
          }
        }
      }
    } else {
      const cfg = spec.chase!;
      n.sbChase.dataset.players = String(g.playerCount);
      n.sbChaseTag.textContent = `追分 R${g.frameNo}/${st.bestOf}`;

      for (let i = 0; i < MAX_PLAYERS; i++) {
        const cell = n.sbChaseCells[i];
        if (i >= g.playerCount) {
          cell.root.classList.add('hidden');
          continue;
        }
        cell.root.classList.remove('hidden');
        cell.root.classList.toggle('is-active', g.turn === i && g.phase !== 'over');
        cell.name.textContent = st.players[i]?.name || `Player ${i + 1}`;
        const wins = g.frames[i] ?? 0;
        cell.wins.classList.toggle('hidden', wins <= 0);
        if (wins > 0) cell.wins.textContent = `胜${wins}`;
        const score = g.scores[i] ?? 0;
        cell.score.textContent = formatSigned(score);
        cell.score.classList.toggle('pos', score > 0);
        cell.score.classList.toggle('neg', score < 0);

        const delta = g.lastDeltas[i] ?? 0;
        cell.delta.classList.toggle('hidden', delta === 0);
        if (delta !== 0) {
          cell.delta.textContent = formatSigned(delta);
          cell.delta.classList.toggle('pos', delta > 0);
          cell.delta.classList.toggle('neg', delta < 0);
        }
      }

      const lowest = ballsOn(g)[0] ?? -1;
      for (let i = 0; i < 9; i++) {
        const b = i + 1;
        const slot = n.sbChaseBalls[i];
        if (b > cfg.objectCount) {
          slot.el.classList.add('hidden');
          continue;
        }
        updateMiniBall(slot, spec, b, {
          potted: !g.on[b],
          target: b === lowest,
          money: b === cfg.moneyBall,
        });
      }

      n.sbChaseSpec.classList.toggle('hidden', !showSpecPill);
      if (showSpecPill) {
        n.sbChaseSpec.classList.toggle('is-spectating', isSpectator);
        n.sbChaseSpecCount.textContent = String(st.spectators.length);
        n.sbChaseSpec.title = specTooltip;
      }

      n.sbChaseNet.classList.toggle('hidden', !onlineMode);
      if (onlineMode) {
        n.sbChaseNetDot.classList.toggle('online', isConnected);
        n.sbChaseNetMs.textContent = rttLabel;
      }

      const consec = g.consecFouls[g.turn] ?? 0;
      if (g.phase !== 'over' && consec > 0) {
        bannerText = `连犯 ${consec}/3 · 三连犯判负`;
        bannerTone = 'foul';
      }
    }

    if (!bannerText && st.mode === 'tour' && st.activeTour && g.phase !== 'over') {
      const ev = getTourEvent(st.activeTour.run.eventId);
      const roundLabel =
        st.activeTour.run.round === 0
          ? '1/4 决赛'
          : st.activeTour.run.round === 1
            ? '半决赛'
            : '冠军决赛';
      bannerText = `${ev.title} · ${roundLabel}`;
      bannerTone = 'gold';
    }

    if (st.phase.kind === 'place') {
      const zone = g.inHandZone ?? (spec.table.marking === 'baulkD' ? 'd' : 'kitchen');
      bannerText = zone === 'd' ? 'D区摆球' : zone === 'kitchen' ? '开球线后摆球' : '全台自由球';
      bannerTone = 'gold';
    }

    n.eventBanner.textContent = bannerText;
    n.eventBanner.dataset.tone = bannerTone;
    n.eventBanner.classList.toggle('is-visible', bannerText.length > 0);

    const useBroadcastStance =
      isSpectator ||
      st.phase.kind === 'wait' ||
      (st.phase.kind === 'stroke' && st.phase.seat !== st.seat && !st.phase.replay);
    const nextMidMode: 'down' | 'broadcast' = useBroadcastStance ? 'broadcast' : 'down';
    if (this.stanceMidMode !== nextMidMode) {
      this.stanceMidMode = nextMidMode;
      n.stanceMid.dataset.stance = nextMidMode;
      n.stanceMid.dataset.tip = nextMidMode === 'broadcast' ? '导播视角 (2)' : '伏身瞄准 (2 切换)';
      n.stanceMid.innerHTML =
        nextMidMode === 'broadcast' ? `${ICONS.broadcast}<span>导播</span>` : `${ICONS.down}<span>瞄准</span>`;
    }
    n.stanceWalk.classList.toggle('is-active', st.cameraMode === 'walk');
    n.stanceMid.classList.toggle(
      'is-active',
      nextMidMode === 'broadcast'
        ? st.cameraMode === 'broadcast' || st.cameraMode === 'follow'
        : st.cameraMode === 'down',
    );
    n.stanceOverhead.classList.toggle('is-active', st.cameraMode === 'overhead');

    const isSoloMode =
      st.mode === 'practice' || st.mode === 'exam' || st.mode === 'ghost' || st.mode === 'daily';
    const showEmoteBar =
      !isSoloMode &&
      !isSpectator &&
      st.phase.kind !== 'frameOver' &&
      st.phase.kind !== 'decide' &&
      !st.sightFocus;
    n.emoteBar.classList.toggle('hidden', !showEmoteBar);
    if (showEmoteBar) {
      const onCooldown = performance.now() < st.emoteCooldownUntil;
      const flukePending = Boolean(st.flukePrompt?.activeForLocal);
      for (const [id, btn] of n.emoteBtns.entries()) {
        const isApolPending = id === 'apologize' && flukePending;
        btn.disabled = onCooldown && !isApolPending;
        btn.classList.toggle('is-active', isApolPending);
      }
      const muted = st.settings.muteOpponentEmotes;
      n.btnMuteEmotes.classList.toggle('is-active', muted);
      n.btnMuteEmotes.textContent = muted ? '已屏蔽' : '屏蔽';
    }
    this.syncFlukePrompt(st.paused || this.isHubOpen() ? null : st.flukePrompt);

    const d = st.disruption;
    const showDisruptBar = d.visible && !st.sightFocus;
    n.disruptBar.classList.toggle('hidden', !showDisruptBar);
    n.disruptBar.classList.toggle('with-emote', showEmoteBar);
    if (showDisruptBar) {
      const brand = CIGARETTE_BRANDS.find((b) => b.id === d.cigaretteId) ?? CIGARETTE_BRANDS[0];
      const frac = d.puffsTotal > 0 ? Math.max(0.08, d.puffsRemaining / d.puffsTotal) : 0.08;
      n.smokeStickFilter.style.background = `#${brand.filterColor.toString(16).padStart(6, '0')}`;
      n.smokeStickBand.style.background = `#${brand.bandColor.toString(16).padStart(6, '0')}`;
      n.smokeStickPaper.style.background = `#${brand.paperColor.toString(16).padStart(6, '0')}`;
      n.smokeStickPaper.style.width = d.stubbedOut ? '2px' : `${Math.round(frac * 24)}px`;
      n.smokeStickEmber.classList.toggle('is-out', d.stubbedOut);
      n.btnSmokeDisrupt.classList.toggle('is-stubbed', d.stubbedOut);
      n.btnSmokeDisrupt.classList.toggle('is-active', Boolean(d.smokeAiming));
      n.btnSmokeDisrupt.disabled = !d.canSmoke && !d.smokeAiming;
      n.smokeLabel.textContent = d.smokeAiming
        ? '点击确认吐烟'
        : d.stubbedOut
          ? `${d.brandShortLabel}·已掐灭`
          : d.brandShortLabel;
      n.smokeCount.textContent = d.smokeAiming ? 'Esc取消' : `${d.puffsRemaining}/${d.puffsTotal}`;

      const stockPct = Math.round(d.chalkStock * 100);
      n.btnChalkDust.disabled = !d.canDustChalk;
      n.btnChalkDust.classList.toggle('is-empty', stockPct <= 0);
      n.chalkDustPct.textContent = stockPct <= 0 ? '已磕光' : `${stockPct}%`;
    }

    const showPracticeUtils = st.mode === 'practice';
    const hasAnyUtil = st.canReplay || showPracticeUtils || isChallengeMode;
    n.toolbarUtils.classList.toggle('hidden', !hasAnyUtil);
    n.btnReplay.classList.toggle('hidden', !st.canReplay);
    n.btnUndo.classList.toggle('hidden', !showPracticeUtils);
    n.btnUndo.disabled = !st.canUndo;
    n.btnRerack.classList.toggle('hidden', !showPracticeUtils);
    n.btnRetryChallenge.classList.toggle('hidden', !isChallengeMode);

    const showAimControls =
      st.phase.kind === 'aim' && (st.phase.stance === 'down' || st.phase.stance === 'overhead');
    n.btnRest.classList.toggle('hidden', !showAimControls);
    if (showAimControls) {
      const postureMeta = getBridgePostureMeta(st.bridgePosture);
      const lockSuffix =
        st.restPreference === 'auto' ? '' : st.restPreference === 'rest' ? ' · 架杆' : ' · 徒手';
      n.restLabel.textContent = `${postureMeta.label}${lockSuffix}`;
      n.btnRest.classList.toggle('is-active', st.usingRest);
    }
    n.btnHelp.classList.toggle('is-active', this.helpOpen);

    const showPower = showAimControls;
    n.power.classList.toggle('hidden', !showPower);
    n.power.classList.toggle('is-active', st.drawing);
    const maxCueSpeed = st.maxCueSpeed || spec.table.maxCueSpeed;
    const pct = st.drawing ? Math.min(100, Math.max(0, (st.power / maxCueSpeed) * 100)) : 0;
    const railCancelZone = st.drawing && this.powerDragging && this.powerFrac <= 0.06;
    const shiftCancelZone = st.drawing && st.shiftPullActive && st.shiftPullCancelZone && st.shiftPullCharged;
    const shiftArming = st.drawing && st.shiftPullActive && !st.shiftPullCharged && st.shiftPullCancelZone;
    const cancelZone = railCancelZone || shiftCancelZone;
    n.power.classList.toggle('is-cancel', cancelZone);
    n.powerLabel.textContent = cancelZone ? '取消' : shiftArming ? '后拉' : st.drawing ? '松手' : '拉杆';
    n.powerFill.style.height = `${pct.toFixed(1)}%`;
    n.powerKnob.style.top = `${pct.toFixed(1)}%`;
    n.powerVal.textContent = st.drawing ? `${st.power.toFixed(1)}m/s` : '0.0';

    n.spin.classList.toggle('hidden', !showAimControls);
    n.spin.classList.toggle('is-expanded', this.spinExpanded);
    const sx = `${(50 + (st.aimOa / 1) * 42).toFixed(1)}%`;
    const sy = `${(50 - (st.aimOb / 1) * 42).toFixed(1)}%`;
    n.spinDot.style.left = sx;
    n.spinDot.style.top = sy;
    n.spinDot.classList.toggle('warn', st.aimMiscue);
    n.spinFabDot.style.left = sx;
    n.spinFabDot.style.top = sy;
    n.spinFabDot.classList.toggle('warn', st.aimMiscue);
    const deg = Math.round((st.aimEl * 180) / Math.PI);
    n.elevVal.textContent = `仰角 ${deg}°`;
    n.spinFabElev.textContent = `${deg}°`;

    const isSnooker = g.variant === 'snooker';
    const needColourNom = isSnooker && st.phase.kind === 'aim' && g.phase === 'reds' && g.onColour;
    const needFreeNom = isSnooker && st.phase.kind === 'aim' && g.freeBall;
    const showNom = needColourNom || needFreeNom;
    n.nomBar.classList.toggle('hidden', !showNom);
    if (showNom) {
      n.nomLabel.textContent = needFreeNom ? '自由球指定' : '指定彩球';
      for (let c = YELLOW; c <= BLACK; c++) {
        const btn = n.nomBtns.get(c);
        if (!btn) continue;
        btn.classList.toggle('hidden', !g.on[c]);
        btn.classList.toggle('is-active', st.nominated === c);
      }
    }

    const phase = st.phase;
    const isPlace = phase.kind === 'place';
    const isAim = phase.kind === 'aim';
    const isAimDrawing = isAim && st.drawing;
    const isAimDown = isAim && !st.drawing && phase.stance === 'down';
    const isAimOver = isAim && !st.drawing && phase.stance === 'overhead';
    const isAimWalk = isAim && !st.drawing && phase.stance === 'walk';

    n.btnConfirmPlace.classList.toggle('hidden', !(isPlace && touchUi));
    if (isPlace) {
      n.btnConfirmPlace.disabled = !phase.valid;
      const zone = g.inHandZone ?? (spec.table.marking === 'baulkD' ? 'd' : 'kitchen');
      n.autoPlaceLabel.textContent =
        g.shotNo === 0 && zone !== 'anywhere'
          ? '标准开球位'
          : zone === 'kitchen'
            ? '线后摆球'
            : '智能摆球';
    }
    n.btnAutoPlace.classList.toggle('hidden', !isPlace);

    n.btnCancelStroke.classList.toggle('hidden', !isAimDrawing);
    n.btnNudgeLeft.classList.toggle('hidden', !(isAimDown || isAimOver));
    n.btnFineAim.classList.toggle('hidden', !(isAimDown || isAimOver));
    n.btnFineAim.classList.toggle('is-active', st.fineAim);
    n.btnSightFocus.classList.toggle('hidden', !isAimDown);
    n.btnSightFocus.classList.toggle('is-active', st.sightFocus);
    n.btnFeather.classList.toggle('hidden', !isAimDown);
    n.btnNudgeRight.classList.toggle('hidden', !(isAimDown || isAimOver));
    n.btnEnterAim.classList.toggle('hidden', !isAimWalk);

    let statusText = '';
    if (phase.kind === 'stroke' && phase.replay) {
      statusText = '回放中';
    } else if (isSpectator) {
      if (phase.kind === 'stroke') {
        const strikerName = st.players[phase.seat]?.name || `Player ${phase.seat + 1}`;
        statusText = `观战中 · ${strikerName} 出杆`;
      } else if (phase.kind === 'spectate') {
        const activeName = st.players[g.turn]?.name || `Player ${g.turn + 1}`;
        statusText = g.inHand ? `观战中 · ${activeName} 摆球中` : `观战中 · 轮到 ${activeName} 击球`;
      }
    } else if (phase.kind === 'wait' && phase.aiThinking) {
      statusText = '对手思考中…';
    }
    n.dockStatus.classList.toggle('hidden', statusText.length === 0);
    if (statusText) n.dockStatus.textContent = statusText;

    const dockVisible = isPlace || isAim || statusText.length > 0;
    n.actionDock.classList.toggle('hidden', !dockVisible);

    this.renderCardHud(st);
  }

  private renderCardHud(st: HudState): void {
    const g = st.game;
    const n = this.nodes;
    if (!g || g.variant !== 'cards' || !g.cardState) {
      n.cardHud.classList.add('hidden');
      this.lastCardHudKey = '';
      return;
    }
    n.cardHud.classList.remove('hidden');

    const cs = g.cardState;
    const localSeat = st.mode === 'practice' ? g.turn : (st.seat ?? 0);
    const key = [
      g.turn,
      g.phase,
      st.phase.kind,
      st.mode,
      st.role,
      localSeat,
      JSON.stringify(cs.hands),
      JSON.stringify(cs.playedThisShot),
      JSON.stringify(cs.activeField),
      JSON.stringify(cs.pendingModifiers),
    ].join('|');
    if (key === this.lastCardHudKey) return;
    this.lastCardHudKey = key;

    const modTags = describeActiveModifiers(cs);
    const modsHtml = modTags.length > 0
      ? modTags.map((t) => `<span class="card-mod-pill">${escapeHtml(t)}</span>`).join('')
      : '<span class="card-mod-pill is-idle">无生效效果</span>';

    const oppSeat = cs.hands.length > 1 ? (localSeat + 1) % cs.hands.length : -1;
    let oppHtml = '';
    if (oppSeat >= 0) {
      const oppHand = cs.hands[oppSeat] ?? [];
      if (st.mode === 'practice') {
        const oppNames = oppHand.map((id) => escapeHtml(getCardDef(id)?.nameZh ?? id)).join(' / ');
        oppHtml = `<span class="card-opp-badge">对手手牌 ${oppHand.length}${oppNames ? ` (${oppNames})` : ''}</span>`;
      } else {
        oppHtml = `<span class="card-opp-badge">对手手牌 ${oppHand.length}</span>`;
      }
    }
    n.cardStatus.innerHTML = `${modsHtml}${oppHtml}`;

    if (st.role === 'spectator') {
      n.cardHand.innerHTML = '<span class="card-spectate-note">观战视角 · 卡牌八球对局中</span>';
      return;
    }

    const hand = cs.hands[localSeat] ?? [];
    if (hand.length === 0) {
      n.cardHand.innerHTML = '<span class="card-spectate-note">当前无手牌</span>';
      return;
    }

    n.cardHand.innerHTML = hand
      .map((cardId) => {
        const def = getCardDef(cardId);
        if (!def) return '';
        const playable = g.phase !== 'over' && st.phase.kind !== 'stroke' && canPlayCard(cs, localSeat, g.turn, cardId);
        return `
          <button class="card-item card-cat--${def.category} card-rar--${def.rarity}" data-play-card="${escapeAttr(cardId)}" ${playable ? '' : 'disabled'}>
            <div class="card-item-head">
              <span class="card-cat">${CARD_CATEGORY_LABEL[def.category]}</span>
              <span class="card-rar">${CARD_RARITY_LABEL[def.rarity]}</span>
            </div>
            <div class="card-item-name">${escapeHtml(def.nameZh)}</div>
            <div class="card-item-desc">${escapeHtml(def.descZh)}</div>
          </button>
        `;
      })
      .join('');
  }

  private renderHelpPopover(st: HudState): void {
    if (!this.helpOpen || !st.game) {
      this.helpEl.classList.add('hidden');
      return;
    }
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    const variant = st.game.variant;
    const key = `${variant}|${touchUi ? '1' : '0'}|${st.role}`;
    this.helpEl.classList.remove('hidden');
    if (key === this.lastHelpKey && this.helpEl.childElementCount > 0) return;
    this.lastHelpKey = key;

    const spec = getVariant(variant);
    const controlsHtml =
      st.role === 'spectator'
        ? touchUi
          ? `
            <span class="kbd">顶部视角</span><span>切换环视 / 导播视角 / 俯视全局</span>
            <span class="kbd">单指拖拽</span><span>环视模式下自由转动观赛视角</span>
            <span class="kbd">双指捏合</span><span>环视模式下在球厅内走动缩放</span>
            <span class="kbd">回放按钮</span><span>重看上一杆精彩击球过程</span>
          `
          : `
            <span class="kbd">1 / 2 / Tab</span><span>切换环视 / 导播视角 / 俯视全局</span>
            <span class="kbd">W A S D / 拖拽</span><span>环视模式下在球厅内自由漫游与观察</span>
            <span class="kbd">R</span><span>回放上一杆击球过程</span>
            <span class="kbd">Esc</span><span>打开暂停菜单与复制观战链接</span>
          `
        : touchUi
          ? `
            <span class="kbd">环视走位</span><span>默认站立持杆自由漫游，直接观察皮头磨损与巧粉覆盖</span>
            <span class="kbd">伏身瞄准</span><span>点击伏身瞄准或轻点母球，从当前视线平滑伏身入位</span>
            <span class="kbd">单指拖拽</span><span>环视转动视角；伏身调线；俯视点击或拖动球台瞄准</span>
            <span class="kbd">双指捏合</span><span>缩放镜头与侧看袋口；环视模式双指走动</span>
            <span class="kbd">左侧拉杆</span><span>下拉蓄力松开出杆，推回顶部或点取消</span>
            <span class="kbd">右下白球</span><span>展开调整击球点加塞与球杆仰角</span>
            <span class="kbd">精调 / 聚焦</span><span>慢速微调瞄准或贴杆收窄视野</span>
            <span class="kbd">吐烟 / 抖蓝粉</span><span>回合外轻遮目标球或袋口（抖粉共擦粉余量）</span>
            <span class="kbd">拖动摆球</span><span>自由球时拖动预览，点确认落位</span>
          `
          : `
            <span class="kbd">W A S D / 拖拽</span><span>默认站立持杆环视漫游，直接查看皮头磨损与巧粉，按 T 随时擦粉</span>
            <span class="kbd">2 / Space / E</span><span>从当前站位与视线伏身切入瞄准；再按 1 或 2 起身回到站立</span>
            <span class="kbd">左键拖拽 / A D</span><span>伏身瞄准与视线高度 (按住 Alt 精调)</span>
            <span class="kbd">右键拖拽</span><span>围绕母球侧身观察袋口，松开回正</span>
            <span class="kbd">Shift + 鼠标后拉</span><span>按住 Shift 向下拉动鼠标蓄力，松开 Shift 出杆；推回起点或右键 / Esc 取消</span>
            <span class="kbd">拉杆 / Space</span><span>拖动左侧拉杆或长按 Space 蓄力松开出杆，右键或 Esc 取消</span>
            <span class="kbd">F / C</span><span>贴杆聚焦瞄准 / 试杆预演节奏</span>
            <span class="kbd">G</span><span>切换手架 / 架杆器（自动 · 架杆 · 徒手）</span>
            <span class="kbd">I J K L / X</span><span>调整高低杆与左右塞 / 归中</span>
            <span class="kbd">Q / E</span><span>伏身时抬高 / 降低球杆仰角</span>
            <span class="kbd">1 / 2 / Tab</span><span>站立环视 / 伏身瞄准（等待时手动切导播）/ 俯视全局</span>
            <span class="kbd">5 - 9</span><span>发送表情（催促 / 嘲讽 / 鼓掌 / 摊手 / 摆手致歉）</span>
            <span class="kbd">[ / ]</span><span>回合外干扰：目标球旁吐浓烟 / 袋口抖蓝粉</span>
            <span class="kbd">R / Z</span><span>回放上一杆 / 练习模式撤销</span>
          `;

    let rulesHtml = '';
    if (spec.family === 'snooker') {
      rulesHtml = `
        <ul class="rules-list">
          <li>红球 (1分) 与彩球 (黄2 绿3 棕4 蓝5 粉6 黑7) 交替击打，红球清完后按黄→黑顺序清台。</li>
          <li>对手犯规造成斯诺克可获得自由球权，可指定任意彩球作红球击打。</li>
          <li>分差大于台面剩余分数时需通过斯诺克迫使对手犯规追分。</li>
        </ul>
      `;
    } else if (spec.family === 'eightBall') {
      rulesHtml = `
        <ul class="rules-list">
          <li>开球后为自由球状态，合法打进全色 (1-7) 或花色 (9-15) 后确定各自花色组。</li>
          <li>清空本组目标球后击落 8 号黑球获胜；提前落 8 或击打 8 号犯规直接判负。</li>
          <li>开球犯规由对手在开球线后摆球，其余犯规对手获全台自由球；合法跳球不判犯规，跳出球台仍算犯规。</li>
          ${variant === 'cards' ? '<li>卡牌八球：每杆出杆前双方各可打出 1 张手牌（干扰 / 解局 / 场地 / 反制）；进球后由对手补牌，手牌上限 3 张。</li>' : ''}
        </ul>
      `;
    } else {
      const cfg = spec.chase!;
      rulesHtml = `
        <ul class="rules-list">
          <li>按台面最小号球顺序击打 1–${cfg.objectCount} 号球，合法击落 ${cfg.moneyBall} 号决胜球即胜出本盘。</li>
          <li>开球须满足至少 ${cfg.breakMinRails} 颗球碰库或进球；犯规由对手获全台自由球。</li>
          <li>连续 3 次犯规直接判负本盘。</li>
        </ul>
        <div class="rules-payout">
          赔率：普胜收上家 +${cfg.winPts} · 小金接清每人 +${cfg.smallGoldPts} · 大金清台每人 +${cfg.bigGoldPts} · 犯规付下家 -${cfg.foulPts}
        </div>
      `;
    }

    this.setHtml(this.helpEl, `
      <div class="help-head">
        <h3>${spec.nameZh} · 操作与规则</h3>
        <button class="ui-icon-btn" data-act="toggle-help" aria-label="关闭说明">${ICONS.close}</button>
      </div>
      <div class="help-section">
        <div class="help-section-title">${touchUi ? '触控操作' : '键鼠操作'}</div>
        <div class="controls-grid">${controlsHtml}</div>
      </div>
      <div class="help-section">
        <div class="help-section-title">当前玩法规则</div>
        ${rulesHtml}
      </div>
    `);
  }

  private renderDecideModal(st: HudState): void {
    if (st.phase.kind !== 'decide') {
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      return;
    }
    this.decideEl.classList.remove('hidden');
    const { canPutBack, missed } = st.phase;
    this.setHtml(this.decideEl, `
      <div class="modal-card">
        <h2>对手犯规 · 裁判裁决</h2>
        <p class="modal-desc">
          ${missed ? '对手未击中目标球，裁判宣判犯规并空杆 (Foul and a Miss)。你可以选择自己打、让对手原地续打，或将球复位让对手重打。' : '对手犯规。你可以从当前球形继续击球，或要求对手继续击打。'}
        </p>
        <div class="modal-actions">
          <button class="ui-btn ui-btn--primary ui-btn--block" data-decide="play">自己从此处击球</button>
          ${canPutBack ? '<button class="ui-btn ui-btn--block" data-decide="putBack">让对手从此处续打 (Put Back)</button>' : ''}
          ${missed ? '<button class="ui-btn ui-btn--block" data-decide="replace">球形复位让对手重打 (Replace)</button>' : ''}
        </div>
      </div>
    `);
  }

  private renderFrameOverModal(st: HudState): void {
    if (st.phase.kind !== 'frameOver' || !st.game) {
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      return;
    }
    this.overEl.classList.remove('hidden');
    const g = st.game;
    const spec = getVariant(g.variant);
    const matchOver = st.phase.matchWinner >= 0;
    const isSpectator = st.role === 'spectator';
    const matchSummaryHtml = matchOver && !isSpectator ? renderMatchSummaryHtml(st.lastMatchSummary) : '';

    if (st.mode === 'exam' && st.activeExam) {
      const ex = st.activeExam;
      const def = getExamDef(ex.examId);
      const badge = EXAM_GRADE_BADGE[ex.grade];
      this.setHtml(this.overEl, `
        <div class="modal-card" style="text-align:center">
          <div class="brand-eyebrow">PAT / BU EXAM · ${escapeHtml(def.title)}</div>
          <h2><span class="grade-badge lg ${badge.cls}">${badge.label}</span> 总分 ${ex.score} / 100</h2>
          <p class="modal-desc">${escapeHtml(ex.lastFeedback || def.subtitle)}</p>
          ${matchSummaryHtml}
          <div class="modal-actions">
            <button class="ui-btn ui-btn--primary ui-btn--block" data-act="retry-challenge">重新考级</button>
            <button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="trophies">查看荣誉与考级</button>
            <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
          </div>
        </div>
      `);
      return;
    }

    if (st.mode === 'daily' && st.activeDaily) {
      const d = st.activeDaily;
      const badge = EXAM_GRADE_BADGE[d.grade];
      this.setHtml(this.overEl, `
        <div class="modal-card" style="text-align:center">
          <div class="brand-eyebrow">DAILY CHALLENGE · ${d.spec.dateKey}</div>
          <h2>${d.cleared ? `残局通关 · <span class="grade-badge lg ${badge.cls}">${badge.label}</span>` : '残局挑战未过关'}</h2>
          <p class="modal-desc">用杆 ${d.shotsTaken} 杆 / 标准杆 ${d.spec.parShots} 杆${d.hadFoul ? ' · 出现犯规' : ''}</p>
          ${matchSummaryHtml}
          <div class="modal-actions">
            <button class="ui-btn ui-btn--primary ui-btn--block" data-act="retry-challenge">再次挑战</button>
            <button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="trophies">查看荣誉档案</button>
            <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
          </div>
        </div>
      `);
      return;
    }

    if (st.mode === 'ghost' && st.activeGhost) {
      const gh = st.activeGhost.ghost;
      const def = getGhostDef(gh.ghostId);
      const title = gh.over
        ? gh.playerWon
          ? '击败幽灵夺胜！'
          : '幽灵赢下本场对决'
        : st.phase.winner === 0
          ? '清台击败幽灵！'
          : '幽灵拿下本盘';
      this.setHtml(this.overEl, `
        <div class="modal-card" style="text-align:center">
          <div class="brand-eyebrow">PLAYING THE GHOST · ${escapeHtml(def.title)}</div>
          <h2>${title}</h2>
          <p class="modal-desc">总比分 你 ${gh.playerRacks} : ${gh.ghostRacks} 幽灵 (抢 ${gh.raceTo}) · 最高连清 ${gh.bestStreak}<br/>${escapeHtml(st.activeGhost.lastFeedback)}</p>
          ${gh.over ? matchSummaryHtml : ''}
          <div class="modal-actions">
            ${
              gh.over
                ? `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="retry-challenge">再战幽灵 (Rematch)</button>`
                : `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="next-frame">继续下一盘 (Next Rack)</button>`
            }
            ${st.canReplay ? `<button class="ui-btn ui-btn--block" data-act="replay">回放上一杆</button>` : ''}
            <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
          </div>
        </div>
      `);
      return;
    }

    if (st.mode === 'tour' && st.activeTour && matchOver) {
      const run = st.activeTour.run;
      const ev = getTourEvent(run.eventId);
      const nextRoundLabel = run.round === 1 ? '半决赛' : '冠军决赛';
      const title = run.wonTitle
        ? `🏆 夺得「${ev.title}」冠军！`
        : !run.completed
          ? `晋级${nextRoundLabel}！`
          : `止步本轮 · ${ev.title}`;
      this.setHtml(this.overEl, `
        <div class="modal-card" style="text-align:center">
          <div class="brand-eyebrow">CAREER TOUR · ${escapeHtml(ev.title)}</div>
          <h2>${escapeHtml(title)}</h2>
          <p class="modal-desc">本次巡回赛累计获得 <strong>+${run.totalPrizeEarned}</strong> 筹码 · <strong>+${run.totalMeritEarned}</strong> 奖金积分</p>
          ${matchSummaryHtml}
          <div class="modal-actions">
            ${
              !run.completed
                ? `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="advance-tour">晋级下一轮 (${nextRoundLabel})</button>`
                : `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="retry-challenge">重新报名该赛事</button>`
            }
            <button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="trophies">查看荣誉室</button>
            ${st.canReplay ? `<button class="ui-btn ui-btn--block" data-act="replay">回放决胜一杆</button>` : ''}
            <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
          </div>
        </div>
      `);
      return;
    }

    const winnerName = st.players[st.phase.winner]?.name || `Player ${st.phase.winner + 1}`;
    const matchWinnerName = matchOver
      ? st.players[st.phase.matchWinner]?.name || `Player ${st.phase.matchWinner + 1}`
      : winnerName;
    const myReady = st.mode === 'online' && st.seat !== null && Boolean(st.players[st.seat]?.ready);
    const readyCount = st.players.filter((p) => p.ready).length;
    const readyLabel = `已准备 ${readyCount}/${st.playerCount}，等待确认...`;
    if (spec.family === 'chase') {
      const kindLabel = g.lastChaseKind ? CHASE_KIND_ZH[g.lastChaseKind] : '本盘结算';
      const rows: string[] = [];
      for (let i = 0; i < g.playerCount; i++) {
        const name = st.players[i]?.name || `Player ${i + 1}`;
        const delta = g.lastDeltas[i] ?? 0;
        const total = g.scores[i] ?? 0;
        const isWin = i === st.phase.winner;
        rows.push(`
          <div class="chase-sum-row ${isWin ? 'winner' : ''}">
            <span class="chase-sum-name">${escapeHtml(name)} <small>胜${g.frames[i] ?? 0}</small></span>
            <span class="chase-sum-delta ${delta > 0 ? 'pos' : delta < 0 ? 'neg' : ''}">${formatSigned(delta)}</span>
            <span class="chase-sum-total ${total > 0 ? 'pos' : total < 0 ? 'neg' : ''}">总分 ${formatSigned(total)}</span>
          </div>
        `);
      }

      const onlineDescHtml = isSpectator
        ? `<p class="modal-desc">观战中 · 等待球手准备下一局 (${readyCount}/${st.playerCount})</p>`
        : st.mode === 'online'
          ? `<p class="modal-desc">联机准备进度：已准备 ${readyCount}/${st.playerCount}</p>`
          : '';

      this.setHtml(this.overEl, `
        <div class="modal-card" style="text-align:center">
          <div class="brand-eyebrow">${matchOver ? `MATCH COMPLETE · ${spec.nameZh}结算` : `RACK ${g.frameNo}/${st.bestOf} · ${kindLabel}`}</div>
          <h2>${escapeHtml(matchOver ? matchWinnerName : winnerName)} ${matchOver ? '总分夺冠' : `获胜 (${kindLabel})`}</h2>
          <div class="chase-summary">${rows.join('')}</div>
          ${matchSummaryHtml}
          ${onlineDescHtml}
          <div class="modal-actions">
            ${
              isSpectator
                ? ''
                : `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="next-frame" ${myReady ? 'disabled' : ''}>
                     ${myReady ? readyLabel : matchOver ? '再来一场' : '开始下一盘'}
                   </button>`
            }
            ${matchOver ? '<button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="leaderboard">查看排行榜</button>' : ''}
            ${st.canReplay ? '<button class="ui-btn ui-btn--block" data-act="replay">回放决胜一杆</button>' : ''}
            <button class="ui-btn ui-btn--block" data-act="leave-menu">${isSpectator ? '退出观战' : '返回主菜单'}</button>
          </div>
        </div>
      `);
      return;
    }

    const scoreText =
      spec.family === 'eightBall'
        ? `本局进球 ${g.scores[0]} : ${g.scores[1]} · 总局分 (${g.frames[0]} : ${g.frames[1]})`
        : `本局比分 ${g.scores[0]} : ${g.scores[1]} · 总局分 (${g.frames[0]} : ${g.frames[1]})`;

    this.setHtml(this.overEl, `
      <div class="modal-card" style="text-align:center">
        <div class="brand-eyebrow">${matchOver ? 'MATCH COMPLETE · 比赛结束' : `FRAME ${g.frameNo} COMPLETE`}</div>
        <h2>${escapeHtml(matchOver ? matchWinnerName : winnerName)} 获胜</h2>
        <p class="modal-desc">${scoreText}</p>
        ${isSpectator ? `<p class="modal-desc">观战中 · 等待球手准备下一局 (${readyCount}/${st.playerCount})</p>` : ''}
        ${matchSummaryHtml}
        <div class="modal-actions">
          ${
            isSpectator
              ? ''
              : `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="next-frame" ${myReady ? 'disabled' : ''}>
                   ${myReady ? readyLabel : matchOver ? '再来一场' : '开始下一局'}
                 </button>`
          }
          ${matchOver ? '<button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="leaderboard">查看排行榜</button>' : ''}
          ${st.canReplay ? '<button class="ui-btn ui-btn--block" data-act="replay">回放决胜一杆</button>' : ''}
          <button class="ui-btn ui-btn--block" data-act="leave-menu">${isSpectator ? '退出观战' : '返回主菜单'}</button>
        </div>
      </div>
    `);
  }

  private renderPauseModal(st: HudState): void {
    if (!st.paused) {
      this.pauseEl.classList.add('hidden');
      if (this.pauseEl.childElementCount > 0) this.pauseEl.innerHTML = '';
      this.lastPauseKey = '';
      return;
    }
    this.pauseEl.classList.remove('hidden');
    const s = st.settings;
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    const isSpectator = st.role === 'spectator';
    const pauseKey = [
      s.quality,
      s.ambience ? '1' : '0',
      s.muteOpponentEmotes ? '1' : '0',
      s.aiDisruptionLevel,
      st.mode,
      st.role,
      st.roomCode,
      st.spectators.length,
      st.game?.phase === 'over' ? '1' : '0',
      touchUi ? '1' : '0',
    ].join('|');

    if (pauseKey !== this.lastPauseKey || this.pauseEl.childElementCount === 0) {
      this.lastPauseKey = pauseKey;
      const isChallengeMode = st.mode === 'exam' || st.mode === 'ghost' || st.mode === 'daily';
      const canConcede =
        !isSpectator && (st.mode === 'ai' || st.mode === 'online' || st.mode === 'tour') && st.game?.phase !== 'over';
      const roomStripHtml =
        st.mode === 'online' && st.roomCode
          ? `<div class="pause-room-strip">
               <div class="pause-room-meta">
                 <span>房间码 <strong>${escapeHtml(st.roomCode)}</strong></span>
                 <span>观战 <strong>${st.spectators.length}</strong></span>
               </div>
               <button class="ui-ghost" data-act="copy-watch">${ICONS.spectate}<span>复制观战链接</span></button>
             </div>`
          : '';
      this.pauseEl.innerHTML = `
        <div class="modal-card">
          <h2>暂停与设置</h2>
          ${roomStripHtml}
          <div class="setting-row">
            <span>画质预设</span>
            <div class="ui-seg-group setting-quality-group">
              ${(['low', 'medium', 'high', 'ultra'] as QualityName[])
                .map(
                  (q) =>
                    `<button class="ui-seg ${s.quality === q ? 'is-active' : ''}" data-q="${q}">${QUALITY_LABEL_ZH[q]}</button>`,
                )
                .join('')}
            </div>
          </div>
          <div class="setting-row">
            <span>主音量 (<span data-role="vol-val">${Math.round(s.volume * 100)}</span>%)</span>
            <input type="range" min="0" max="100" value="${Math.round(s.volume * 100)}" data-range="volume" />
          </div>
          <div class="setting-row">
            <span>球厅环境音</span>
            <button class="ui-ghost ${s.ambience ? 'is-active' : ''}" data-act="toggle-ambience">${s.ambience ? '已开启' : '已关闭'}</button>
          </div>
          <div class="setting-row">
            <span>屏蔽对手表情</span>
            <button class="ui-ghost ${s.muteOpponentEmotes ? 'is-active' : ''}" data-act="toggle-mute-emotes">${s.muteOpponentEmotes ? '已开启' : '已关闭'}</button>
          </div>
          <div class="setting-row">
            <span>AI 吐烟干扰</span>
            <div class="ui-seg-group">
              ${AI_DISRUPTION_LEVELS.map(
                (lvl) =>
                  `<button class="ui-seg ${s.aiDisruptionLevel === lvl ? 'is-active' : ''}" data-ai-disrupt="${lvl}">${AI_DISRUPTION_LABEL_ZH[lvl]}</button>`,
              ).join('')}
            </div>
          </div>
          <div class="setting-row">
            <span>${touchUi ? '触控灵敏度' : '鼠标灵敏度'} (<span data-role="sens-val">${s.sensitivity.toFixed(1)}</span>x)</span>
            <input type="range" min="4" max="20" value="${Math.round(s.sensitivity * 10)}" data-range="sens" />
          </div>
          <div class="modal-actions">
            <button class="ui-btn ui-btn--primary ui-btn--block" data-act="pause">${isSpectator ? '继续观战' : '继续游戏'}</button>
            <button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="armory">馆藏 / 成就 / 荣誉 / 排行</button>
            ${isChallengeMode ? '<button class="ui-btn ui-btn--block" data-act="retry-challenge">重开当前挑战</button>' : ''}
            ${canConcede ? '<button class="ui-btn ui-btn--danger ui-btn--block" data-act="concede">认输本局</button>' : ''}
            <button class="ui-btn ui-btn--block" data-act="leave-menu">${isSpectator ? '退出观战' : '返回主菜单'}</button>
          </div>
        </div>
      `;
    }

    this.syncRangeInputs(this.pauseEl, s);
  }

  private syncRangeInputs(container: HTMLElement, s: Settings): void {
    const volVal = Math.round(s.volume * 100);
    const volLabel = container.querySelector<HTMLElement>('[data-role="vol-val"]');
    if (volLabel) volLabel.textContent = String(volVal);
    const volInput = container.querySelector<HTMLInputElement>('input[data-range="volume"]');
    if (volInput && document.activeElement !== volInput) {
      volInput.value = String(volVal);
    }

    const sensLabel = container.querySelector<HTMLElement>('[data-role="sens-val"]');
    if (sensLabel) sensLabel.textContent = s.sensitivity.toFixed(1);
    const sensInput = container.querySelector<HTMLInputElement>('input[data-range="sens"]');
    if (sensInput && document.activeElement !== sensInput) {
      sensInput.value = String(Math.round(s.sensitivity * 10));
    }
  }

  private renderHubModal(st: HudState): void {
    if (this.hubTab === null) {
      this.lastRenderedHubTab = null;
      this.lastHubBodyKey = '';
      this.hubEl.classList.add('hidden');
      this.setHtml(this.hubEl, '');
      return;
    }

    this.hubEl.classList.remove('hidden');
    if (!this.hubEl.querySelector('.drawer-panel')) {
      this.htmlCache.delete(this.hubEl);
      this.setHtml(this.hubEl, DRAWER_SHELL_HTML);
    }

    const userSlot = this.hubEl.querySelector<HTMLElement>('[data-role="hub-user-slot"]');
    const ecoSlot = this.hubEl.querySelector<HTMLElement>('[data-role="hub-economy-slot"]');
    const tabsEl = this.hubEl.querySelector<HTMLElement>('[data-role="hub-tabs"]');
    const bodyEl = this.hubEl.querySelector<HTMLElement>('[data-role="hub-body"]');
    if (!userSlot || !ecoSlot || !tabsEl || !bodyEl) return;

    const user = st.user;
    const unlocks = st.unlocks;

    const userPillHtml = user
      ? `<div class="drawer-user-badge">
           <span>${escapeHtml(user.username)}</span>
           <span class="drawer-user-rating">${user.stats.rating}</span>
           ${formatSportsmanshipBadgeHtml(user.sportsmanship)}
         </div>`
      : '';

    const ecoStripHtml = user
      ? `<div class="hub-eco-left">
           <span>筹码 <strong>${user.economy.chips}</strong></span>
           <span>奖金积分 <strong>${user.economy.orderOfMerit}</strong></span>
           <span>巧粉 <strong>${user.economy.chalkCondition}%</strong></span>
           <span>皮头 <strong>${user.economy.tipHealth}%</strong></span>
         </div>
         <div class="hub-eco-actions">
           <button class="ui-ghost" data-act="refill-chalk">补充巧粉 -${CHALK_REFILL_COST}</button>
           <button class="ui-ghost" data-act="reshape-tip">修整皮头 -${TIP_RESHAPE_COST}</button>
           ${
             user.economy.chips < FREE_CLUB_STIPEND_FLOOR
               ? `<button class="ui-btn ui-btn--sm ui-btn--primary" data-act="claim-stipend">领免费补贴</button>`
               : ''
           }
         </div>`
      : '';

    const tabsHtml = `
      <button class="ui-seg ${this.hubTab === 'account' ? 'is-active' : ''}" data-hub-tab="account">账号</button>
      <button class="ui-seg ${this.hubTab === 'armory' ? 'is-active' : ''}" data-hub-tab="armory">球杆包</button>
      <button class="ui-seg ${this.hubTab === 'achievements' ? 'is-active' : ''}" data-hub-tab="achievements">成就 ${unlocks.unlockedAchievementCount}/${unlocks.totalAchievementCount}</button>
      <button class="ui-seg ${this.hubTab === 'trophies' ? 'is-active' : ''}" data-hub-tab="trophies">荣誉</button>
      <button class="ui-seg ${this.hubTab === 'leaderboard' ? 'is-active' : ''}" data-hub-tab="leaderboard">排行</button>
      <button class="ui-seg ${this.hubTab === 'settings' ? 'is-active' : ''}" data-hub-tab="settings">设置</button>
    `;

    this.setHtml(userSlot, userPillHtml);
    this.setHtml(ecoSlot, ecoStripHtml);
    this.setHtml(tabsEl, tabsHtml);

    const tabChanged = this.lastRenderedHubTab !== this.hubTab;

    if (this.hubTab === 'settings') {
      const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
      const bodyKey = `settings|${st.settings.quality}|${st.settings.ambience ? '1' : '0'}|${st.settings.muteOpponentEmotes ? '1' : '0'}|${st.settings.aiDisruptionLevel}|${touchUi ? '1' : '0'}`;
      if (tabChanged || bodyKey !== this.lastHubBodyKey) {
        this.lastHubBodyKey = bodyKey;
        this.setHtml(bodyEl, this.renderSettingsTab(st));
        if (tabChanged) bodyEl.scrollTop = 0;
      }
      this.syncRangeInputs(bodyEl, st.settings);
      this.lastRenderedHubTab = this.hubTab;
      return;
    }

    if (this.hubTab === 'account') {
      const bodyKey = [
        'account',
        user?.key ?? '',
        user?.username ?? '',
        user?.stats.rating ?? 0,
        user?.sportsmanship.rating ?? 0,
        user?.sportsmanship.recentSnubStreak ?? 0,
        user?.stats.wins ?? 0,
        user?.stats.losses ?? 0,
        user?.stats.totalPots ?? 0,
        user?.stats.bestSnookerBreak ?? 0,
        user?.economy.chips ?? 0,
        user?.economy.orderOfMerit ?? 0,
        user?.economy.trophies.length ?? 0,
        unlocks.unlockedAchievementCount,
        st.accountOnline ? '1' : '0',
        this.renameOpen ? '1' : '0',
        this.renamePending ? '1' : '0',
      ].join('|');
      if (tabChanged || bodyKey !== this.lastHubBodyKey) {
        this.lastHubBodyKey = bodyKey;
        this.setHtml(bodyEl, this.renderAccountTab(st));
        if (tabChanged) bodyEl.scrollTop = 0;
      }
      this.lastRenderedHubTab = this.hubTab;
      return;
    }

    let bodyHtml = '';
    if (this.hubTab === 'armory') {
      bodyHtml = this.renderArmoryTab(st);
    } else if (this.hubTab === 'achievements') {
      bodyHtml = this.renderAchievementsTab(st);
    } else if (this.hubTab === 'trophies') {
      bodyHtml = this.renderTrophiesTab(st);
    } else {
      bodyHtml = this.renderLeaderboardTab(st);
    }

    const prevScrollTop = !tabChanged && this.htmlCache.get(bodyEl) !== bodyHtml ? bodyEl.scrollTop : 0;
    this.lastHubBodyKey = '';
    this.setHtml(bodyEl, bodyHtml);
    bodyEl.scrollTop = tabChanged ? 0 : prevScrollTop;
    this.lastRenderedHubTab = this.hubTab;
  }

  private renderShopActionHtml(
    equipped: boolean,
    unlocked: boolean,
    equipAttr: string,
    status: UnlockItemStatus<string> | undefined,
    chips: number,
    loggedIn: boolean,
  ): string {
    if (equipped) return '<span class="status-badge equipped">已装备</span>';
    if (unlocked) return `<button class="ui-btn ui-btn--primary ui-btn--sm" ${equipAttr}>装备</button>`;
    return status?.shopKey && status.shopPrice !== undefined
      ? `<button class="ui-btn ui-btn--sm shop-buy-btn ${loggedIn && chips >= status.shopPrice ? 'can-afford' : ''}" data-buy-item="${status.shopKey}">购买 (${status.shopPrice} 筹码)</button>`
      : `<button class="ui-btn ui-btn--sm is-locked" ${equipAttr}>${ICONS.lock}<span>未解锁</span></button>`;
  }

  private renderAccountTab(st: HudState): string {
    const user = st.user;
    if (!user) return '';
    const unlocks = st.unlocks;

    const renameBoxHtml = this.renameOpen
      ? `
        <div class="account-rename-box">
          <div class="account-rename-row">
            <input
              class="text-input"
              data-input="rename-username"
              maxlength="${NAME_MAX}"
              autocomplete="off"
              value="${escapeAttr(this.renameDraft)}"
              placeholder="输入 1-${NAME_MAX} 位新游戏名"
              ${this.renamePending ? 'disabled' : ''}
            />
            <button
              type="button"
              class="ui-ghost account-rename-reroll-btn"
              data-act="reroll-rename"
              title="随机一个有梗游戏名"
              ${this.renamePending ? 'disabled' : ''}
            >
              ${ICONS.replay}<span>随机</span>
            </button>
            <button type="button" class="ui-btn ui-btn--primary ui-btn--sm" data-act="submit-rename" ${this.renamePending ? 'disabled' : ''}>
              ${this.renamePending ? '保存中...' : '保存'}
            </button>
            <button type="button" class="ui-ghost ui-btn--sm" data-act="cancel-rename" ${this.renamePending ? 'disabled' : ''}>取消</button>
          </div>
          <div class="account-rename-hint">改名后保留全部战绩、筹码、装备与成就；下次登录请使用新游戏名</div>
          <div class="login-error ${this.renameError ? '' : 'hidden'}" data-role="rename-error">${escapeHtml(this.renameError)}</div>
        </div>
      `
      : '';

    return `
      <div class="account-card">
        <div class="account-profile">
          <div class="account-avatar">${escapeHtml(Array.from(user.username)[0]?.toUpperCase() ?? 'P')}</div>
          <div>
            <div class="account-name-line">
              <span class="account-name">${escapeHtml(user.username)}</span>
              <span class="account-tag">${st.accountOnline ? '云端同步' : '本地缓存'}</span>
              <button type="button" class="ui-ghost account-rename-toggle" data-act="toggle-rename">${this.renameOpen ? '收起' : '改名'}</button>
            </div>
          </div>
        </div>
        ${renameBoxHtml}
        <div class="account-stats-grid">
          <div class="stat-tile"><span>对战积分</span><strong>${user.stats.rating}</strong></div>
          <div class="stat-tile"><span>体育精神</span><strong>${user.sportsmanship.tier} · ${user.sportsmanship.rating}${isHonorBadgeVisible(user.sportsmanship) ? ' ★' : ''}</strong></div>
          <div class="stat-tile"><span>筹码</span><strong>${user.economy.chips}</strong></div>
          <div class="stat-tile"><span>奖金积分</span><strong>${user.economy.orderOfMerit}</strong></div>
          <div class="stat-tile"><span>胜 / 负</span><strong>${user.stats.wins} / ${user.stats.losses}</strong></div>
          <div class="stat-tile"><span>成就解锁</span><strong>${unlocks.unlockedAchievementCount}/${unlocks.totalAchievementCount}</strong></div>
          <div class="stat-tile"><span>奖杯陈列</span><strong>${user.economy.trophies.length}/${TROPHY_IDS.length}</strong></div>
          <div class="stat-tile"><span>累计进球</span><strong>${user.stats.totalPots}</strong></div>
          <div class="stat-tile"><span>最高单杆</span><strong>${user.stats.bestSnookerBreak}</strong></div>
          <div class="stat-tile"><span>最长连进</span><strong>${user.stats.bestPotStreak}</strong></div>
        </div>
        <div class="account-remember-row">
          <span>下次输入此用户名即可登录</span>
          <button type="button" class="ui-ghost" data-act="copy-username">复制用户名</button>
        </div>
        <button type="button" class="ui-btn ui-btn--danger ui-btn--block" data-act="logout">切换账号</button>
      </div>
    `;
  }

  private renderSettingsTab(st: HudState): string {
    const s = st.settings;
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    return `
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>画面与操控</h3>
          <span>实时生效</span>
        </div>
        <div class="setting-row">
          <span>画面画质</span>
          <div class="ui-seg-group setting-quality-group">
            ${(['low', 'medium', 'high', 'ultra'] as QualityName[])
              .map(
                (q) =>
                  `<button class="ui-seg ${s.quality === q ? 'is-active' : ''}" data-q="${q}">${QUALITY_LABEL_ZH[q]}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="setting-row">
          <span>主音量 (<span data-role="vol-val">${Math.round(s.volume * 100)}</span>%)</span>
          <input type="range" min="0" max="100" value="${Math.round(s.volume * 100)}" data-range="volume" />
        </div>
        <div class="setting-row">
          <span>球厅环境音</span>
          <button class="ui-ghost ${s.ambience ? 'is-active' : ''}" data-act="toggle-ambience">${s.ambience ? '已开启' : '已关闭'}</button>
        </div>
        <div class="setting-row">
          <span>屏蔽对手表情</span>
          <button class="ui-ghost ${s.muteOpponentEmotes ? 'is-active' : ''}" data-act="toggle-mute-emotes">${s.muteOpponentEmotes ? '已开启' : '已关闭'}</button>
        </div>
        <div class="setting-row">
          <span>AI 吐烟干扰</span>
          <div class="ui-seg-group">
            ${AI_DISRUPTION_LEVELS.map(
              (lvl) =>
                `<button class="ui-seg ${s.aiDisruptionLevel === lvl ? 'is-active' : ''}" data-ai-disrupt="${lvl}">${AI_DISRUPTION_LABEL_ZH[lvl]}</button>`,
            ).join('')}
          </div>
        </div>
        <div class="setting-row">
          <span>${touchUi ? '触控灵敏度' : '鼠标灵敏度'} (<span data-role="sens-val">${s.sensitivity.toFixed(1)}</span>x)</span>
          <input type="range" min="4" max="20" value="${Math.round(s.sensitivity * 10)}" data-range="sens" />
        </div>
      </div>
    `;
  }

  private renderArmoryTab(st: HudState): string {
    const unlocks = st.unlocks;
    const chips = st.user?.economy.chips ?? 0;
    const loggedIn = Boolean(st.user);

    const cueStatusMap = new Map(unlocks.cues.map((c) => [c.id, c]));
    const breakStatusMap = new Map(unlocks.breakCues.map((c) => [c.id, c]));
    const tipStatusMap = new Map(unlocks.tips.map((c) => [c.id, c]));
    const chalkStatusMap = new Map(unlocks.chalks.map((c) => [c.id, c]));
    const restStatusMap = new Map(unlocks.rests.map((c) => [c.id, c]));
    const clothStatusMap = new Map(unlocks.cloths.map((c) => [c.id, c]));
    const gestureStatusMap = new Map(unlocks.gestures.map((g) => [g.id, g]));
    const accStatusMap = new Map(unlocks.accessories.map((a) => [a.id, a]));
    const cigStatusMap = new Map(unlocks.cigarettes.map((c) => [c.id, c]));

    const cueCards = CUE_STYLES.map((cue) => {
      const status = cueStatusMap.get(cue.id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.cueStyle === cue.id;
      const phys = PLAYING_CUE_PHYSICS[cue.id] ?? PLAYING_CUE_PHYSICS.classic;
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-cue="${cue.id}"`,
        status,
        chips,
        loggedIn,
      );

      const previewUrl = st.cuePreviews[cue.id];
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="cue-preview">
            ${previewUrl
              ? `<img class="cue-preview-img" src="${previewUrl}" alt="${escapeAttr(cue.label)}" draggable="false" />`
              : '<div class="cue-preview-placeholder" aria-hidden="true"></div>'}
          </div>
          <div class="armory-head">
            <div>
              <div class="armory-title">${cue.label}</div>
              <div class="armory-sub">${cue.subtitle}</div>
              <div class="phys-badges">
                <span class="phys-pill">杆重 ${phys.cueMass.toFixed(2)}kg</span>
                <span class="phys-pill ${phys.cueEndMass <= 0.004 ? 'accent' : ''}">低偏 ${phys.cueEndMass.toFixed(4)}</span>
              </div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const breakCards = BREAK_CUE_IDS.map((id) => {
      const item = getBreakCue(id);
      const status = breakStatusMap.get(id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.breakCue === id;
      const spdPct = Math.round((item.maxCueSpeedScale - 1) * 100);
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-break="${id}"`,
        status,
        chips,
        loggedIn,
      );
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="armory-head">
            <div>
              <div class="armory-title"><span class="swatch-dot" style="background:${item.accentHex}"></span>${item.label}</div>
              <div class="armory-sub">${item.subtitle}</div>
              <div class="phys-badges">
                <span class="phys-pill accent">高弹 ${item.eTip.toFixed(2)}</span>
                <span class="phys-pill">冲速 +${spdPct}%</span>
                <span class="phys-pill">偏移 ${item.cueEndMass.toFixed(4)}</span>
              </div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const tipCards = CUE_TIP_IDS.map((id) => {
      const item = getCueTip(id);
      const status = tipStatusMap.get(id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.tipId === id;
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-tip="${id}"`,
        status,
        chips,
        loggedIn,
      );
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="armory-head">
            <div>
              <div class="armory-title"><span class="swatch-dot" style="background:${item.colorHex}"></span>${item.label}</div>
              <div class="armory-sub">${item.subtitle}</div>
              <div class="phys-badges">
                <span class="phys-pill">弹性 ${formatSignedFloat(item.eTipDelta, 2)}</span>
                <span class="phys-pill accent">抓球 ${formatSignedFloat(item.muTipDelta, 2)}</span>
                ${item.endMassFactor < 1 ? `<span class="phys-pill accent">低偏 -${Math.round((1 - item.endMassFactor) * 100)}%</span>` : ''}
              </div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const chalkCards = CHALK_BRAND_IDS.map((id) => {
      const item = getChalkBrand(id);
      const status = chalkStatusMap.get(id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.chalkId === id;
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-chalk="${id}"`,
        status,
        chips,
        loggedIn,
      );
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="armory-head">
            <div>
              <div class="armory-title"><span class="swatch-dot square" style="background:${item.colorHex}"></span>${item.label}</div>
              <div class="armory-sub">${item.subtitle}</div>
              <div class="phys-badges">
                <span class="phys-pill accent">抓球 +${item.muTipDelta.toFixed(3)}</span>
              </div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const restCards = REST_STYLE_IDS.map((id) => {
      const item = getRestStyle(id);
      const status = restStatusMap.get(id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.restStyle === id;
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-rest="${id}"`,
        status,
        chips,
        loggedIn,
      );
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="armory-head">
            <div>
              <div class="armory-title"><span class="swatch-dot" style="background:${item.accentHex}"></span>${item.label}</div>
              <div class="armory-sub">${item.subtitle}</div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const clothCards = CLOTH_STYLE_IDS.map((id) => {
      const item = getClothStyle(id);
      const status = clothStatusMap.get(id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.clothStyle === id;
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-cloth="${id}"`,
        status,
        chips,
        loggedIn,
      );
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="cloth-swatch-bar" style="background:${item.previewHex}"></div>
          <div class="armory-head">
            <div>
              <div class="armory-title">${item.label}</div>
              <div class="armory-sub">${item.subtitle}</div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const gestureCards = HAND_GESTURES.map((gesture) => {
      const status = gestureStatusMap.get(gesture.id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.handGesture === gesture.id;
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-gesture="${gesture.id}"`,
        status,
        chips,
        loggedIn,
      );
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="armory-head">
            <div>
              <div class="armory-title"><span class="armory-tag">${gesture.shortLabel}</span>${gesture.label}</div>
              <div class="armory-sub">${gesture.subtitle}</div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const accCards = HAND_ACCESSORIES.map((acc) => {
      const status = accStatusMap.get(acc.id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.bridgeAccessory === acc.id;
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-accessory="${acc.id}"`,
        status,
        chips,
        loggedIn,
      );
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="armory-head">
            <div>
              <div class="armory-title"><span class="armory-tag">${acc.shortLabel}</span>${acc.label}</div>
              <div class="armory-sub">${acc.subtitle}</div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const cigCards = CIGARETTE_BRANDS.map((cig) => {
      const status = cigStatusMap.get(cig.id);
      const unlocked = Boolean(status?.unlocked);
      const equipped = st.settings.cigaretteId === cig.id;
      const actionHtml = this.renderShopActionHtml(
        equipped,
        unlocked,
        `data-equip-cigarette="${cig.id}"`,
        status,
        chips,
        loggedIn,
      );
      const filterHex = `#${cig.filterColor.toString(16).padStart(6, '0')}`;
      const bandHex = `#${cig.bandColor.toString(16).padStart(6, '0')}`;
      const paperHex = `#${cig.paperColor.toString(16).padStart(6, '0')}`;
      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="cig-swatch" aria-hidden="true">
            <span class="cig-swatch-stick">
              <span class="cig-filter" style="background:${filterHex}"></span>
              <span class="cig-band" style="background:${bandHex}"></span>
              <span class="cig-paper" style="background:${paperHex};width:34px"></span>
              <span class="cig-ember"></span>
            </span>
            <span class="cig-smoke-badge" style="border-color:${cig.smoke.primaryHex};color:${cig.smoke.primaryHex}">${cig.smoke.styleLabelZh}</span>
          </div>
          <div class="armory-head">
            <div>
              <div class="armory-title"><span class="armory-tag">耐抽 ${cig.puffsPerFrame} 口</span>${cig.label}</div>
              <div class="armory-sub">${cig.subtitle}</div>
            </div>
            ${actionHtml}
          </div>
          ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
        </div>
      `;
    }).join('');

    const countUnlocked = (arr: readonly { unlocked: boolean }[]) => arr.filter((x) => x.unlocked).length;

    return `
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>香烟藏品 (Cigarettes · 耐抽口数与烟雾风格各异，仅限奖励解锁)</h3>
          <span>已解锁 ${countUnlocked(unlocks.cigarettes)} / ${CIGARETTE_BRANDS.length}</span>
        </div>
        <div class="armory-grid">${cigCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>主战球杆 (Playing Cue)</h3>
          <span>已解锁 ${countUnlocked(unlocks.cues)} / ${CUE_STYLES.length}</span>
        </div>
        <div class="armory-grid">${cueCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>冲球杆 (Break Cue · 开放球包生效)</h3>
          <span>已解锁 ${countUnlocked(unlocks.breakCues)} / ${BREAK_CUE_IDS.length}</span>
        </div>
        <div class="armory-grid">${breakCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>球杆皮头 (Cue Tip · 物理微调)</h3>
          <span>已解锁 ${countUnlocked(unlocks.tips)} / ${CUE_TIP_IDS.length}</span>
        </div>
        <div class="armory-grid">${tipCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>巧克品牌 (Chalk · 3D台边与粉尘实时变色)</h3>
          <span>已解锁 ${countUnlocked(unlocks.chalks)} / ${CHALK_BRAND_IDS.length}</span>
        </div>
        <div class="armory-grid">${chalkCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>架杆器外观 (Rest Style)</h3>
          <span>已解锁 ${countUnlocked(unlocks.rests)} / ${REST_STYLE_IDS.length}</span>
        </div>
        <div class="armory-grid">${restCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>球厅台呢主题 (Cloth Theme)</h3>
          <span>已解锁 ${countUnlocked(unlocks.cloths)} / ${CLOTH_STYLE_IDS.length}</span>
        </div>
        <div class="armory-grid">${clothCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>架杆手势</h3>
          <span>已解锁 ${countUnlocked(unlocks.gestures)} / ${HAND_GESTURES.length}</span>
        </div>
        <div class="armory-grid">${gestureCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>手部配饰</h3>
          <span>已解锁 ${countUnlocked(unlocks.accessories)} / ${HAND_ACCESSORIES.length}</span>
        </div>
        <div class="armory-grid">${accCards}</div>
      </div>
    `;
  }

  private renderAchievementsTab(st: HudState): string {
    const unlocks = st.unlocks;
    const pct =
      unlocks.totalAchievementCount > 0
        ? Math.round((unlocks.unlockedAchievementCount / unlocks.totalAchievementCount) * 100)
        : 0;
    const stats = st.user?.stats;
    const eco = st.user?.economy;
    const careerTpa = stats ? computeTpa(stats.tpaMade, stats.tpaErrors) : 0;
    const potRate = stats && stats.totalShots > 0 ? Math.round((stats.totalPots / stats.totalShots) * 100) : 0;

    const careerHtml = stats && eco
      ? `<div class="career-strip">
           <span>生涯 TPA <strong>${careerTpa > 0 ? careerTpa.toFixed(3) : '—'}</strong></span>
           <span>进袋率 <strong>${stats.totalShots > 0 ? `${potRate}%` : '—'}</strong></span>
           <span>最高单杆 <strong>${stats.bestSnookerBreak}</strong></span>
           <span>大金 / 小金 <strong>${stats.bigGolds} / ${stats.smallGolds}</strong></span>
           <span>长台 <strong>${stats.longPotsMade}/${stats.longPotAttempts}</strong></span>
           <span>奖杯 <strong>${eco.trophies.length}/${TROPHY_IDS.length}</strong></span>
         </div>`
      : '';

    const filters: readonly (readonly [AchFilter, string])[] = [
      ['all', '全部'],
      ['technique', '单杆技巧'],
      ['specialty', '玩法专精'],
      ['comeback', '残局逆转'],
      ['exam', '考级认证'],
      ['tour', '巡回赛荣誉'],
    ];
    const filterBarHtml = `
      <div class="ach-filter-bar">
        ${filters
          .map(
            ([cat, label]) =>
              `<button class="mini-btn ${this.achFilter === cat ? 'btn-primary' : ''}" data-ach-cat="${cat}">${label}</button>`,
          )
          .join('')}
      </div>
    `;

    const visibleAchievements =
      this.achFilter === 'all'
        ? unlocks.achievements
        : unlocks.achievements.filter((a) => a.category === this.achFilter);

    const cardsHtml = visibleAchievements
      .map((ach) => {
        const def = ACHIEVEMENT_DEF_BY_ID.get(ach.id);
        const rank = ACHIEVEMENT_TIER_RANK[ach.tier];
        const achPct =
          ach.tier === 'gold'
            ? 100
            : ach.target > 0
              ? Math.min(100, Math.round((ach.current / ach.target) * 100))
              : 0;
        const pipsHtml = def?.singleTier
          ? `<span class="tier-pips"><i class="tier-pip gold ${rank >= 3 ? 'lit' : ''}" title="金星成就"></i></span>`
          : `<span class="tier-pips">
               <i class="tier-pip bronze ${rank >= 1 ? 'lit' : ''}" title="铜级"></i>
               <i class="tier-pip silver ${rank >= 2 ? 'lit' : ''}" title="银级"></i>
               <i class="tier-pip gold ${rank >= 3 ? 'lit' : ''}" title="金级"></i>
             </span>`;
        const rewardChip = def
          ? def.singleTier
            ? def.rewardChips[2]
            : rank < 3
              ? def.rewardChips[rank]
              : def.rewardChips[2]
          : 0;
        const rewardTag =
          rewardChip > 0
            ? `<span class="ach-reward">${rank >= 3 ? '满级奖励' : `+${rewardChip} 筹码`}</span>`
            : '';

        return `
          <div class="ach-card ${ach.unlocked ? 'unlocked' : ''} tier-${ach.tier}">
            <div class="ach-top">
              <span class="ach-cat cat-${ach.category}">${ACHIEVEMENT_CATEGORY_ZH[ach.category]}</span>
              <div class="ach-top-right">
                ${pipsHtml}
                ${
                  ach.tier === 'gold'
                    ? '<span class="ach-stamp">满级</span>'
                    : `<span class="ach-count">${ach.current} / ${ach.target}</span>`
                }
              </div>
            </div>
            <div class="ach-title-row">
              <span class="ach-title">${ach.title}</span>
              ${rewardTag}
            </div>
            <div class="ach-desc">${ach.description}</div>
            <div class="progress-track">
              <div class="progress-fill ${ach.tier === 'gold' ? 'complete' : ''}" style="width:${achPct}%"></div>
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <div class="ach-summary">
        <div class="ach-summary-head">
          <div>
            <span class="ach-summary-label">成就完成度</span>
            <strong class="ach-summary-val">${unlocks.unlockedAchievementCount} / ${unlocks.totalAchievementCount}</strong>
          </div>
          <span class="ach-summary-pct">${pct}%</span>
        </div>
        <div class="progress-track lg">
          <div class="progress-fill complete" style="width:${pct}%"></div>
        </div>
        ${careerHtml}
      </div>
      ${filterBarHtml}
      <div class="ach-grid">${cardsHtml}</div>
    `;
  }

  private renderTrophiesTab(st: HudState): string {
    const user = st.user;
    const eco = user?.economy;
    const stats = user?.stats;
    const trophiesEarned = new Set(eco?.trophies ?? []);

    const trophyCards = TROPHY_IDS.map((tid) => {
      const def = getTrophyDef(tid);
      const earned = trophiesEarned.has(tid);
      return `
        <div class="trophy-card ${earned ? 'earned' : 'locked'}" style="--trophy-c:${def.accentHex}">
          <div class="trophy-crest">${earned ? '🏆' : '◇'}</div>
          <div class="trophy-info">
            <div class="trophy-title">${def.title}</div>
            <div class="trophy-sub">${def.subtitle}</div>
          </div>
          <span class="status-badge ${earned ? 'equipped' : 'muted'}">${earned ? '已陈列' : '未获得'}</span>
        </div>
      `;
    }).join('');

    const examCards = EXAM_IDS.map((eid) => {
      const def = getExamDef(eid);
      const rec = eco?.examBest[eid];
      const grade: ExamGrade = rec?.bestGrade ?? 'none';
      const badge = EXAM_GRADE_BADGE[grade];
      return `
        <div class="trophy-exam-card ${grade !== 'none' ? 'passed' : ''}">
          <div class="trophy-exam-head">
            <span class="trophy-exam-title">${def.title}</span>
            <span class="grade-badge ${badge.cls}">${badge.label}</span>
          </div>
          <div class="trophy-exam-meta">
            <span>最高分 <strong>${rec?.bestScore ?? 0}</strong>/100</span>
            <span>参加 ${rec?.attempts ?? 0} 次</span>
            <button class="mini-btn" data-start-exam="${eid}">去考级</button>
          </div>
        </div>
      `;
    }).join('');

    const todayKey = todayUtcDateKey();
    const todayRec = eco?.dailyHistory[todayKey];
    const ghostBreakdown = GHOST_IDS.map((gid) => {
      const g = getGhostDef(gid);
      const wins = eco?.ghostWinsById[gid] ?? 0;
      return `<span>${g.shortLabel} <strong>${wins}胜</strong></span>`;
    }).join('');

    return `
      <div class="diegetic-note">
        已解锁球杆、单杆破百/大金铭牌、PAT/BU 考级证书与巡回赛奖杯会实时陈列在 3D 球厅墙面与奖杯柜中，切至「环视 [1]」视角即可近距离欣赏。
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>巡回赛冠军奖杯墙</h3>
          <span>已获 ${trophiesEarned.size} / ${TROPHY_IDS.length} · 奖金积分 ${eco?.orderOfMerit ?? 0}</span>
        </div>
        <div class="trophy-grid">${trophyCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>PAT / BU 考级认证档案</h3>
          <span>6 项认证</span>
        </div>
        <div class="trophy-exam-grid">${examCards}</div>
      </div>
      <div class="drawer-section">
        <div class="drawer-section-head">
          <h3>幽灵赛 &amp; 每日残局记录</h3>
          <span>幽灵总胜 ${stats?.ghostWins ?? 0} · 每日通关 ${stats?.dailyClears ?? 0}</span>
        </div>
        <div class="records-card">
          <div class="records-row">
            <span class="records-label">幽灵赛战绩</span>
            <div class="records-vals">
              <span>最高连清 <strong>${stats?.bestGhostStreak ?? 0}</strong></span>
              ${ghostBreakdown}
            </div>
          </div>
          <div class="records-row">
            <span class="records-label">今日残局 (${todayKey})</span>
            <div class="records-vals">
              ${
                todayRec?.cleared
                  ? `<span class="grade-badge ${EXAM_GRADE_BADGE[todayRec.grade].cls}">${EXAM_GRADE_BADGE[todayRec.grade].label} · ${todayRec.shotsTaken} 杆通关</span>`
                  : '<span>尚未通关今日残局</span>'
              }
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderLeaderboardTab(st: HudState): string {
    const data = this.leaderboardData;
    const scope = this.leaderboardScope;
    const variant = this.leaderboardVariant;
    const viewerKey = st.user?.key ?? null;

    const toolbarHtml = `
      <div class="lb-toolbar">
        <div class="ui-seg-group lb-scopes">
          <button class="ui-seg ${scope === 'all' ? 'is-active' : ''}" data-lb-scope="all">综合榜</button>
          <button class="ui-seg ${scope === 'online' ? 'is-active' : ''}" data-lb-scope="online">联机榜</button>
          <button class="ui-seg ${scope === 'ai' ? 'is-active' : ''}" data-lb-scope="ai">人机榜</button>
        </div>
        <div class="lb-toolbar-right">
          ${data ? `<span class="lb-total">共 ${data.totalPlayers} 位</span>` : ''}
          <button class="ui-ghost" data-act="refresh-lb" ${this.leaderboardLoading ? 'disabled' : ''}>${this.leaderboardLoading ? '加载中' : '刷新'}</button>
        </div>
      </div>
      <div class="lb-variants">
        ${LEADERBOARD_VARIANTS.map(
          ([v, label]) =>
            `<button class="mini-btn ${variant === v ? 'btn-primary' : ''}" data-lb-variant="${v}">${label}</button>`,
        ).join('')}
      </div>
    `;

    let viewerBannerHtml = '';
    if (st.user && data) {
      if (data.viewer) {
        const v = data.viewer;
        const estBadge = v.established
          ? '<span class="est-badge established">已定级</span>'
          : `<span class="est-badge provisional">定级中 ${v.robustness}/${ROBUSTNESS_ESTABLISHED}</span>`;
        viewerBannerHtml = `
          <div class="lb-viewer-banner">
            <span class="rank-badge ${v.rank <= 3 ? `rank-${v.rank}` : ''}">#${v.rank}</span>
            <strong class="lb-viewer-name">${escapeHtml(v.username)}</strong>
            ${estBadge}
            <span>积分 <strong>${v.rating}</strong></span>
            <span>${v.wins}胜 ${v.losses}负</span>
            <span>TPA <strong>${v.tpa > 0 ? v.tpa.toFixed(3) : '—'}</strong></span>
            <span>奖杯 <strong>${v.trophyCount}</strong></span>
          </div>
        `;
      } else {
        viewerBannerHtml = `
          <div class="lb-viewer-banner unranked">
            <span>当前账号 <strong>${escapeHtml(st.user.username)}</strong> 暂无该榜单对战记录，完成 1 场对应玩法对战即可上榜</span>
          </div>
        `;
      }
    }

    if (this.leaderboardLoading && !data) {
      return `${toolbarHtml}<div class="lb-empty">正在读取最新排行榜...</div>`;
    }

    if (!data || data.entries.length === 0) {
      return `
        ${toolbarHtml}
        ${viewerBannerHtml}
        <div class="lb-empty">暂无对战上榜记录，完成一场人机、巡回赛或联机对战即可登榜。</div>
      `;
    }

    const rowsHtml = data.entries
      .map((entry) => {
        const isMe = viewerKey !== null && entry.key === viewerKey;
        const rankCls = entry.rank <= 3 ? `rank-${entry.rank}` : '';
        const estBadge = entry.established
          ? '<span class="est-badge established">已定级</span>'
          : `<span class="est-badge provisional">定级中 ${entry.robustness}/${ROBUSTNESS_ESTABLISHED}</span>`;
        return `
          <tr class="${isMe ? 'is-viewer' : ''}">
            <td><span class="rank-badge ${rankCls}">${entry.rank}</span></td>
            <td class="lb-name-cell">
              <span>${escapeHtml(entry.username)}</span>
              ${isMe ? '<span class="me-tag">我</span>' : ''}
              ${estBadge}
            </td>
            <td class="lb-rating">${entry.rating}</td>
            <td>${entry.wins} / ${entry.losses} (${Math.round(entry.winRate * 100)}%)</td>
            <td>${entry.tpa > 0 ? entry.tpa.toFixed(3) : '—'}</td>
            <td>🏆 ${entry.trophyCount}</td>
            <td>${entry.bestSnookerBreak} / ${entry.bestPotStreak}</td>
          </tr>
        `;
      })
      .join('');

    return `
      ${toolbarHtml}
      ${viewerBannerHtml}
      <div class="lb-table-wrap">
        <table class="lb-table">
          <thead>
            <tr>
              <th>排名</th>
              <th>球手 / 定级</th>
              <th>积分</th>
              <th>战绩</th>
              <th>TPA</th>
              <th>奖杯</th>
              <th>单杆 / 连进</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  private bindSpinPad(): void {
    const pad = this.nodes.spinPad;
    const updateFromEvent = (ev: PointerEvent): void => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const r = rect.width * 0.42;
      let oa = (ev.clientX - cx) / r;
      let ob = -(ev.clientY - cy) / r;
      const mag = Math.hypot(oa, ob);
      if (mag > PHYS.maxOffset) {
        oa = (oa / mag) * PHYS.maxOffset;
        ob = (ob / mag) * PHYS.maxOffset;
      }
      this.actions.onSetSpin(oa, ob);
    };
    const endSpin = (ev: PointerEvent): void => {
      if (this.spinPointerId !== ev.pointerId) return;
      this.spinDragging = false;
      this.spinPointerId = null;
      pad.classList.remove('dragging');
      if (pad.hasPointerCapture(ev.pointerId)) {
        try {
          pad.releasePointerCapture(ev.pointerId);
        } catch {
        }
      }
    };
    pad.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (this.spinPointerId !== null) return;
      ev.stopPropagation();
      this.spinDragging = true;
      this.spinPointerId = ev.pointerId;
      pad.classList.add('dragging');
      try {
        pad.setPointerCapture(ev.pointerId);
      } catch {
      }
      updateFromEvent(ev);
    });
    pad.addEventListener('pointermove', (ev) => {
      if (!this.spinDragging || this.spinPointerId !== ev.pointerId) return;
      ev.stopPropagation();
      updateFromEvent(ev);
    });
    pad.addEventListener('pointerup', endSpin);
    pad.addEventListener('pointercancel', endSpin);
    pad.addEventListener('lostpointercapture', endSpin);
    pad.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      this.actions.onResetSpin();
    });
  }

  private bindPowerBar(): void {
    const bar = this.nodes.power;
    const track = this.nodes.powerTrack;
    const calcFrac = (clientY: number): number => {
      const rect = track.getBoundingClientRect();
      const travel = Math.max(84, Math.min(rect.height * 0.85, Math.max(84, window.innerHeight - this.powerStartY - 18)));
      return Math.min(1, Math.max(0, (clientY - this.powerStartY) / travel));
    };

    const cancelActivePower = (pointerId?: number): void => {
      if (!this.powerDragging) return;
      if (pointerId !== undefined && this.powerPointerId !== null && pointerId !== this.powerPointerId) return;
      const activeId = this.powerPointerId;
      this.powerDragging = false;
      this.powerPointerId = null;
      this.powerFrac = 0;
      if (activeId !== null && bar.hasPointerCapture(activeId)) {
        try {
          bar.releasePointerCapture(activeId);
        } catch {
        }
      }
      this.actions.onPowerCancel();
    };

    bar.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      cancelActivePower();
    });

    bar.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2) {
        cancelActivePower();
        return;
      }
      if (ev.button !== 0 || this.powerPointerId !== null) return;
      ev.stopPropagation();
      this.powerDragging = true;
      this.powerPointerId = ev.pointerId;
      this.powerStartY = ev.clientY;
      this.powerFrac = 0;
      try {
        bar.setPointerCapture(ev.pointerId);
      } catch {
      }
      this.actions.onPowerPull(0);
    });

    bar.addEventListener('pointermove', (ev) => {
      if (!this.powerDragging || this.powerPointerId !== ev.pointerId) return;
      ev.stopPropagation();
      this.powerFrac = calcFrac(ev.clientY);
      this.actions.onPowerPull(this.powerFrac);
    });

    bar.addEventListener('pointerup', (ev) => {
      if (!this.powerDragging || this.powerPointerId !== ev.pointerId) return;
      ev.stopPropagation();
      const finalFrac = this.powerFrac;
      this.powerDragging = false;
      this.powerPointerId = null;
      this.powerFrac = 0;
      if (bar.hasPointerCapture(ev.pointerId)) {
        try {
          bar.releasePointerCapture(ev.pointerId);
        } catch {
        }
      }
      if (finalFrac > 0.06) this.actions.onPowerRelease(finalFrac);
      else this.actions.onPowerCancel();
    });

    bar.addEventListener('pointercancel', (ev) => cancelActivePower(ev.pointerId));
    bar.addEventListener('lostpointercapture', (ev) => cancelActivePower(ev.pointerId));
  }

  private fireRepeatableAction(act: string): void {
    switch (act) {
      case 'el-up':
        this.actions.onAdjustElevation((4 * Math.PI) / 180);
        break;
      case 'el-down':
        this.actions.onAdjustElevation((-4 * Math.PI) / 180);
        break;
      case 'nudge-left':
        this.actions.onNudgeAim((-0.12 * Math.PI) / 180);
        break;
      case 'nudge-right':
        this.actions.onNudgeAim((0.12 * Math.PI) / 180);
        break;
    }
  }

  private stopHoldRepeat(pointerId?: number): void {
    if (pointerId !== undefined && this.holdPointerId !== null && pointerId !== this.holdPointerId) {
      return;
    }
    if (this.holdDelayTimer !== null) {
      clearTimeout(this.holdDelayTimer);
      this.holdDelayTimer = null;
    }
    if (this.holdRepeatTimer !== null) {
      clearInterval(this.holdRepeatTimer);
      this.holdRepeatTimer = null;
    }
    if (this.holdFired && this.holdAction) {
      this.suppressHoldClickAct = this.holdAction;
      this.suppressHoldClickUntil = performance.now() + 400;
    }
    this.holdPointerId = null;
    this.holdAction = null;
    this.holdFired = false;
  }

  private copyTextWithFallback(text: string, code: string, label = '邀请链接'): void {
    const fallbackCopy = (): boolean => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    };

    if (window.isSecureContext && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => this.showToast(`${label}已复制 (${code})`),
        () => {
          const ok = fallbackCopy();
          this.showToast(ok ? `${label}已复制 (${code})` : `复制失败，请手动复制 ${code}`, 2800);
        },
      );
      return;
    }
    const ok = fallbackCopy();
    this.showToast(ok ? `${label}已复制 (${code})` : `复制失败，请手动复制 ${code}`, 2800);
  }

  private bindGlobalClicks(): void {
    const repeatableActs = new Set(['nudge-left', 'nudge-right', 'el-up', 'el-down']);

    window.addEventListener('pointerdown', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (this.spinExpanded && (!target || !target.closest('[data-role="spin"]'))) {
        this.spinExpanded = false;
        this.nodes.spin.classList.remove('is-expanded');
      }
      if (
        this.helpOpen &&
        (!target || (!target.closest('[data-role="help-popover"]') && !target.closest('[data-act="toggle-help"]')))
      ) {
        this.closeHelp();
      }
    });

    this.root.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
      const act = btn?.dataset.act;
      if (!btn || !act || !repeatableActs.has(act) || btn.disabled) return;
      this.stopHoldRepeat();
      this.suppressHoldClickAct = null;
      this.holdPointerId = ev.pointerId;
      this.holdAction = act;
      this.holdFired = false;
      this.holdDelayTimer = setTimeout(() => {
        this.holdDelayTimer = null;
        this.holdFired = true;
        this.fireRepeatableAction(act);
        this.holdRepeatTimer = setInterval(() => {
          this.fireRepeatableAction(act);
        }, 65);
      }, 240);
    });

    window.addEventListener('pointerup', (ev) => this.stopHoldRepeat(ev.pointerId));
    window.addEventListener('pointercancel', (ev) => this.stopHoldRepeat(ev.pointerId));
    window.addEventListener('blur', () => this.stopHoldRepeat());
    this.root.addEventListener('lostpointercapture', (ev) => this.stopHoldRepeat(ev.pointerId));

    this.hubEl.addEventListener('click', (ev) => {
      if (ev.target === this.hubEl) {
        this.closeHub();
      }
    });

    this.root.addEventListener('keydown', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (ev.key === 'Escape') {
        if (this.lastState && this.lastState.authState.status !== 'authenticated') {
          return;
        }
        if (this.renameOpen && !this.renamePending) {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeRenameEditor();
          return;
        }
        if (this.isHubOpen()) {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeHub();
        }
        return;
      }
      if (target?.dataset.input === 'login-username' && ev.key === 'Enter') {
        ev.preventDefault();
        this.loginDraft = target.value;
        void this.submitLogin(this.loginDraft);
      } else if (target?.dataset.input === 'rename-username' && ev.key === 'Enter') {
        ev.preventDefault();
        this.renameDraft = target.value;
        void this.submitRename(this.renameDraft);
      }
    });

    this.root.addEventListener('input', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (!target) return;
      if (target.dataset.input === 'login-username') {
        this.loginDraft = target.value;
        if (this.loginError) {
          this.loginError = '';
          const errEl = this.authGateEl.querySelector<HTMLElement>('[data-role="login-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
        }
      } else if (target.dataset.input === 'rename-username') {
        this.renameDraft = target.value;
        if (this.renameError) {
          this.renameError = '';
          const errEl = this.hubEl.querySelector<HTMLElement>('[data-role="rename-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
        }
      } else if (target.dataset.input === 'code') {
        this.joinCode = target.value.toUpperCase();
        target.value = this.joinCode;
        const hasCode = this.joinCode.trim().length === 5;
        this.menuEl
          .querySelector<HTMLElement>('button[data-act="create-online"]')
          ?.classList.toggle('ui-btn--primary', !hasCode);
        this.menuEl
          .querySelector<HTMLElement>('button[data-act="join-online"]')
          ?.classList.toggle('ui-btn--primary', hasCode && !this.preferWatch);
        this.menuEl
          .querySelector<HTMLElement>('button[data-act="spectate-online"]')
          ?.classList.toggle('ui-btn--primary', hasCode && this.preferWatch);
      } else if (target.dataset.range === 'volume') {
        this.actions.onUpdateSettings({ volume: Number(target.value) / 100 });
      } else if (target.dataset.range === 'sens') {
        this.actions.onUpdateSettings({ sensitivity: Number(target.value) / 10 });
      }
    });

    this.root.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('button');
      if (!btn) return;
      ev.stopPropagation();

      if (
        btn.dataset.act &&
        btn.dataset.act === this.suppressHoldClickAct &&
        performance.now() < this.suppressHoldClickUntil
      ) {
        this.suppressHoldClickAct = null;
        return;
      }

      if (btn.dataset.family === 'chase') {
        this.selectedVariant = this.lastChaseVariant;
        this.selectedPlayers = this.lastChasePlayers;
        this.ensureValidDrill();
        this.lastRoomKey = '';
        this.actions.onSelectVariant(this.selectedVariant, this.selectedPlayers);
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }

      if (btn.dataset.preset) {
        const preset = btn.dataset.preset;
        if (
          preset === 'snooker' ||
          preset === 'chinese8' ||
          preset === 'cards' ||
          preset === 'chase9' ||
          preset === 'chase6' ||
          preset === 'chase4'
        ) {
          const spec = getVariant(preset);
          this.selectedVariant = preset;
          if (isChaseVariant(preset)) {
            this.lastChaseVariant = preset;
            if (!spec.supportedPlayers.includes(this.selectedPlayers)) {
              this.selectedPlayers = this.lastChasePlayers;
            }
          } else {
            this.selectedPlayers = spec.defaultPlayers;
          }
          if (this.selectedPlayers > 2) this.onlineHandicap = false;
          this.ensureValidDrill();
          this.lastRoomKey = '';
          this.actions.onSelectVariant(this.selectedVariant, this.selectedPlayers);
          if (this.lastState) this.renderMenu(this.lastState);
        }
        return;
      }

      if (btn.dataset.players) {
        const spec = getVariant(this.selectedVariant);
        const count = Number(btn.dataset.players);
        if (spec.supportedPlayers.includes(count)) {
          this.selectedPlayers = count;
          if (count > 2) this.onlineHandicap = false;
          if (isChaseVariant(this.selectedVariant)) {
            this.lastChasePlayers = count;
          }
          this.lastRoomKey = '';
          this.actions.onSelectVariant(this.selectedVariant, this.selectedPlayers);
          if (this.lastState) this.renderMenu(this.lastState);
        }
        return;
      }

      if (btn.dataset.tab) {
        const tab = btn.dataset.tab;
        if (tab === 'ai' || tab === 'practice' || tab === 'online' || tab === 'tour' || tab === 'challenge') {
          this.menuTab = tab;
          this.lastRoomKey = '';
          if (this.lastState) this.renderMenu(this.lastState);
        }
        return;
      }
      if (btn.dataset.tier && isTableTierId(btn.dataset.tier)) {
        this.selectedTableTier = btn.dataset.tier;
        this.lastRoomKey = '';
        this.actions.onUpdateSettings({ tableTier: btn.dataset.tier });
        return;
      }
      if (btn.dataset.setup && isSetupMode(btn.dataset.setup)) {
        this.selectedSetupMode = btn.dataset.setup;
        this.lastRoomKey = '';
        this.actions.onUpdateSettings({ setupMode: btn.dataset.setup });
        return;
      }
      if (btn.dataset.shotclock !== undefined) {
        const parsed = Number(btn.dataset.shotclock);
        if (isShotClockSec(parsed)) {
          this.selectedShotClockSec = parsed;
          this.lastRoomKey = '';
          if (this.lastState) this.renderMenu(this.lastState);
        }
        return;
      }
      if (btn.dataset.handicap) {
        this.onlineHandicap = btn.dataset.handicap === 'on' && this.selectedPlayers === 2;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.ghost && isGhostId(btn.dataset.ghost)) {
        this.selectedGhostId = btn.dataset.ghost;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.ghostRace) {
        this.selectedGhostRace = Number(btn.dataset.ghostRace) || 5;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.startTour && isTourEventId(btn.dataset.startTour)) {
        this.closeHub();
        this.actions.onStartTour(btn.dataset.startTour, this.selectedSetupMode);
        return;
      }
      if (btn.dataset.startExam && isExamId(btn.dataset.startExam)) {
        this.closeHub();
        this.actions.onStartExam(btn.dataset.startExam);
        return;
      }
      if (btn.dataset.buyItem) {
        void this.actions.onBuyShopItem(btn.dataset.buyItem);
        return;
      }
      if (btn.dataset.bo) {
        this.selectedBestOf = Number(btn.dataset.bo);
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.diff) {
        this.selectedDiff = btn.dataset.diff as AiDifficulty;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.drill) {
        this.selectedDrill = btn.dataset.drill as PracticeDrill;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.hubTab && isDrawerTab(btn.dataset.hubTab)) {
        this.openHub(btn.dataset.hubTab);
        return;
      }
      if (btn.dataset.achCat) {
        const cat = btn.dataset.achCat;
        if (
          cat === 'all' ||
          cat === 'technique' ||
          cat === 'specialty' ||
          cat === 'comeback' ||
          cat === 'exam' ||
          cat === 'tour'
        ) {
          this.achFilter = cat;
          if (this.lastState && this.hubTab === 'achievements') this.renderHubModal(this.lastState);
        }
        return;
      }
      if (btn.dataset.lbScope) {
        const scope = btn.dataset.lbScope;
        if (scope === 'all' || scope === 'online' || scope === 'ai') {
          void this.loadLeaderboard(scope, this.leaderboardVariant);
        }
        return;
      }
      if (btn.dataset.lbVariant) {
        const variant = parseLeaderboardVariant(btn.dataset.lbVariant);
        void this.loadLeaderboard(this.leaderboardScope, variant);
        return;
      }
      if (btn.dataset.equipCue && isCueStyleId(btn.dataset.equipCue)) {
        this.actions.onSelectCueStyle(btn.dataset.equipCue);
        return;
      }
      if (btn.dataset.equipBreak && isBreakCueId(btn.dataset.equipBreak)) {
        this.actions.onSelectBreakCue(btn.dataset.equipBreak);
        return;
      }
      if (btn.dataset.equipTip && isCueTipId(btn.dataset.equipTip)) {
        this.actions.onSelectCueTip(btn.dataset.equipTip);
        return;
      }
      if (btn.dataset.equipChalk && isChalkBrandId(btn.dataset.equipChalk)) {
        this.actions.onSelectChalkBrand(btn.dataset.equipChalk);
        return;
      }
      if (btn.dataset.equipRest && isRestStyleId(btn.dataset.equipRest)) {
        this.actions.onSelectRestStyle(btn.dataset.equipRest);
        return;
      }
      if (btn.dataset.equipCloth && isClothStyleId(btn.dataset.equipCloth)) {
        this.actions.onSelectClothStyle(btn.dataset.equipCloth);
        return;
      }
      if (btn.dataset.equipGesture && isHandGestureId(btn.dataset.equipGesture)) {
        this.actions.onSelectHandGesture(btn.dataset.equipGesture);
        return;
      }
      if (btn.dataset.equipAccessory && isHandAccessoryId(btn.dataset.equipAccessory)) {
        this.actions.onSelectBridgeAccessory(btn.dataset.equipAccessory);
        return;
      }
      if (btn.dataset.equipCigarette && isCigaretteBrandId(btn.dataset.equipCigarette)) {
        this.actions.onSelectCigarette(btn.dataset.equipCigarette);
        return;
      }
      if (btn.dataset.cue && isCueStyleId(btn.dataset.cue)) {
        this.actions.onSelectCueStyle(btn.dataset.cue);
        return;
      }
      if (btn.dataset.cloth && isClothStyleId(btn.dataset.cloth)) {
        this.actions.onSelectClothStyle(btn.dataset.cloth);
        return;
      }
      if (btn.dataset.gesture && isHandGestureId(btn.dataset.gesture)) {
        this.actions.onSelectHandGesture(btn.dataset.gesture);
        return;
      }
      if (btn.dataset.bridge && isHandAccessoryId(btn.dataset.bridge)) {
        this.actions.onSelectBridgeAccessory(btn.dataset.bridge);
        return;
      }
      if (btn.dataset.stance) {
        this.actions.onSetStance(btn.dataset.stance as TableStance);
        return;
      }
      if (btn.dataset.emote && isEmoteId(btn.dataset.emote)) {
        this.actions.onTriggerEmote(btn.dataset.emote);
        return;
      }
      if (btn.dataset.nom) {
        this.actions.onNominate(Number(btn.dataset.nom));
        return;
      }
      if (btn.dataset.playCard) {
        this.actions.onPlayCard(btn.dataset.playCard);
        return;
      }
      if (btn.dataset.decide) {
        this.actions.onDecide(btn.dataset.decide as 'play' | 'putBack' | 'replace');
        return;
      }
      if (btn.dataset.q) {
        this.actions.onUpdateSettings({ quality: btn.dataset.q as QualityName });
        return;
      }
      if (btn.dataset.aiDisrupt && isAiDisruptionLevel(btn.dataset.aiDisrupt)) {
        this.actions.onUpdateSettings({ aiDisruptionLevel: btn.dataset.aiDisrupt });
        return;
      }

      switch (btn.dataset.act) {
        case 'login': {
          const input = this.authGateEl.querySelector<HTMLInputElement>('input[data-input="login-username"]');
          const raw = input ? input.value : this.loginDraft;
          this.loginDraft = raw;
          void this.submitLogin(raw);
          break;
        }
        case 'reroll-username': {
          const input = this.authGateEl.querySelector<HTMLInputElement>('input[data-input="login-username"]');
          const currentDraft = input ? input.value : this.loginDraft;
          const next = this.actions.onRerollUsername(currentDraft);
          this.lastSuggestedUsername = next;
          this.loginDraft = next;
          this.loginError = '';
          if (input) input.value = next;
          const errEl = this.authGateEl.querySelector<HTMLElement>('[data-role="login-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
          break;
        }
        case 'reroll-rename': {
          if (this.renamePending) break;
          const input = this.hubEl.querySelector<HTMLInputElement>('input[data-input="rename-username"]');
          const currentDraft = input ? input.value : this.renameDraft;
          const next = this.actions.onRerollUsername(currentDraft);
          this.renameDraft = next;
          this.renameError = '';
          if (input) {
            input.value = next;
            input.focus();
          }
          const errEl = this.hubEl.querySelector<HTMLElement>('[data-role="rename-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
          break;
        }
        case 'quick-login':
          if (btn.dataset.username) {
            void this.submitLogin(btn.dataset.username);
          }
          break;
        case 'copy-username': {
          const username = this.lastState?.user?.username;
          if (!username) break;
          this.copyTextWithFallback(username, username, '用户名');
          break;
        }
        case 'toggle-rename':
          if (this.renameOpen) {
            this.closeRenameEditor();
          } else {
            this.openRenameEditor();
          }
          break;
        case 'submit-rename': {
          const input = this.hubEl.querySelector<HTMLInputElement>('input[data-input="rename-username"]');
          const raw = input ? input.value : this.renameDraft;
          this.renameDraft = raw;
          void this.submitRename(raw);
          break;
        }
        case 'cancel-rename':
          this.closeRenameEditor();
          break;
        case 'logout':
          this.lastSuggestedUsername = '';
          this.loginDraft = '';
          this.loginError = '';
          this.renameOpen = false;
          this.renameDraft = '';
          this.renameError = '';
          this.renamePending = false;
          this.actions.onLogout();
          break;
        case 'open-drawer': {
          const tab = isDrawerTab(btn.dataset.drawer) ? btn.dataset.drawer : 'account';
          this.openHub(tab);
          break;
        }
        case 'open-hub': {
          const tab = isDrawerTab(btn.dataset.hub) ? btn.dataset.hub : 'armory';
          this.openHub(tab);
          break;
        }
        case 'close-hub':
          this.closeHub();
          break;
        case 'toggle-help':
          this.toggleHelp();
          break;
        case 'refresh-lb':
          void this.loadLeaderboard(this.leaderboardScope, this.leaderboardVariant);
          break;
        case 'claim-stipend':
          void this.actions.onClaimStipend();
          break;
        case 'refill-chalk':
          void this.actions.onRefillChalk();
          break;
        case 'reshape-tip':
          void this.actions.onReshapeTip();
          break;
        case 'start-daily':
          this.closeHub();
          this.actions.onStartDaily();
          break;
        case 'start-ghost':
          this.closeHub();
          this.actions.onStartGhost(
            this.selectedGhostId,
            this.selectedGhostRace,
            this.selectedTableTier,
            this.selectedSetupMode,
          );
          break;
        case 'advance-tour':
          this.actions.onAdvanceTourRound();
          break;
        case 'retry-challenge':
          this.actions.onRetryChallenge();
          break;
        case 'start-ai':
          this.actions.onStartAi(
            this.selectedBestOf,
            this.selectedDiff,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
            this.selectedShotClockSec,
          );
          break;
        case 'start-practice':
          this.actions.onStartPractice(
            this.selectedDrill,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
          );
          break;
        case 'create-online':
          this.actions.onCreateOnline(
            this.selectedBestOf,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
            this.onlineHandicap && this.selectedPlayers === 2,
            this.selectedShotClockSec,
          );
          break;
        case 'join-online': {
          const code = this.joinCode.trim().toUpperCase();
          if (code.length !== 5) {
            this.showToast('请输入 5 位房间码');
            return;
          }
          this.actions.onJoinOnline(code);
          break;
        }
        case 'spectate-online': {
          const code = this.joinCode.trim().toUpperCase();
          if (code.length !== 5) {
            this.showToast('请输入 5 位房间码');
            return;
          }
          this.actions.onSpectateOnline(code);
          break;
        }
        case 'rejoin':
        case 'rejoin-online':
          this.actions.onRejoinOnline();
          break;
        case 'copy-invite': {
          const code = this.lastState?.roomCode || this.lobbyEl.querySelector('.room-code')?.textContent?.trim() || '';
          if (!code) break;
          const url = `${location.origin}${location.pathname}?room=${code}`;
          this.copyTextWithFallback(url, code, '邀请链接');
          break;
        }
        case 'copy-watch': {
          const code = this.lastState?.roomCode || this.lobbyEl.querySelector('.room-code')?.textContent?.trim() || '';
          if (!code) break;
          const url = `${location.origin}${location.pathname}?watch=${code}`;
          this.copyTextWithFallback(url, code, '观战链接');
          break;
        }
        case 'leave-menu':
          this.closeHub();
          this.lastRoomKey = '';
          this.actions.onLeaveToMenu();
          break;
        case 'auto-place':
          this.actions.onAutoPlace();
          break;
        case 'confirm-place':
          this.actions.onConfirmPlace();
          break;
        case 'toggle-spin':
          this.spinExpanded = !this.spinExpanded;
          if (this.spinExpanded) this.closeHelp();
          this.nodes.spin.classList.toggle('is-expanded', this.spinExpanded);
          break;
        case 'fine-aim':
          this.actions.onToggleFineAim();
          break;
        case 'cancel-stroke':
          this.actions.onPowerCancel();
          break;
        case 'reset-spin':
          this.actions.onResetSpin();
          break;
        case 'el-up':
        case 'el-down':
        case 'nudge-left':
        case 'nudge-right':
          this.fireRepeatableAction(btn.dataset.act);
          break;
        case 'replay':
          this.actions.onReplayLast();
          break;
        case 'undo':
          this.actions.onUndoPractice();
          break;
        case 'rerack':
          this.actions.onRerackPractice(this.selectedDrill);
          break;
        case 'toggle-ambience':
          this.actions.onUpdateSettings({ ambience: !this.currentAmbience });
          break;
        case 'toggle-mute-emotes':
          this.actions.onUpdateSettings({ muteOpponentEmotes: !this.currentMuteOpponentEmotes });
          break;
        case 'trigger-smoke':
          this.actions.onTriggerSmoke();
          break;
        case 'trigger-chalk-dust':
          this.actions.onTriggerChalkDust();
          break;
        case 'cycle-rest':
          this.actions.onCycleRestPreference();
          break;
        case 'sight-focus':
          this.actions.onToggleSightFocus();
          break;
        case 'feather':
          this.actions.onFeather();
          break;
        case 'pause':
          this.actions.onTogglePause();
          break;
        case 'concede':
          this.actions.onConcede();
          break;
        case 'next-frame':
          this.actions.onNextFrame();
          break;
      }
    });
  }

  syncSettingsMirror(s: Settings): void {
    this.currentAmbience = s.ambience;
    this.currentMuteOpponentEmotes = s.muteOpponentEmotes;
  }
}

function renderUnlockProgressHtml(status: UnlockItemStatus<string>): string {
  const pct = status.target > 0 ? Math.min(100, Math.round((status.current / status.target) * 100)) : 0;
  return `
    <div class="armory-progress">
      <div class="armory-progress-meta">
        <span>${escapeHtml(status.description)}</span>
        <span>${status.current} / ${status.target}</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>
    </div>
  `;
}

function renderProStatCardHtml(tel: MatchTelemetrySummary | undefined): string {
  if (!tel || tel.shots === 0) return '';
  const potRate = tel.shots > 0 ? `${Math.round((tel.pots / tel.shots) * 100)}%` : '—';
  const longStr =
    tel.longPotAttempts > 0
      ? `${tel.longPotMade}/${tel.longPotAttempts} (${Math.round((tel.longPotMade / tel.longPotAttempts) * 100)}%)`
      : '—';
  const safeStr =
    tel.safetyAttempts > 0
      ? `${tel.safetySuccesses}/${tel.safetyAttempts} (${Math.round((tel.safetySuccesses / tel.safetyAttempts) * 100)}%)`
      : '—';
  const tagsHtml =
    tel.highlights.length > 0
      ? `<div class="pro-tag-row">
           ${tel.highlights
             .map((t) => `<span class="pro-shot-tag">${escapeHtml(SHOT_TAG_LABELS_ZH[t].title)}</span>`)
             .join('')}
         </div>`
      : '';
  const chipsHtml =
    tel.chipsDelta !== 0
      ? `<div class="pro-chips-delta ${tel.chipsDelta > 0 ? 'pos' : 'neg'}">筹码变动 ${formatSigned(tel.chipsDelta)}</div>`
      : '';
  return `
    <div class="pro-stat-card">
      <div class="pro-stat-grid">
        <div class="pro-stat-cell"><span>TPA</span><strong>${tel.tpa.toFixed(3)}</strong></div>
        <div class="pro-stat-cell"><span>进袋率</span><strong>${potRate}</strong><small>${tel.pots}/${tel.shots}</small></div>
        <div class="pro-stat-cell"><span>长台率</span><strong>${longStr}</strong></div>
        <div class="pro-stat-cell"><span>安全球</span><strong>${safeStr}</strong></div>
      </div>
      ${chipsHtml}
      ${tagsHtml}
    </div>
  `;
}

function renderMatchSummaryHtml(summary: MatchEndSummary | null): string {
  if (!summary) return '';
  const notices = formatUnlockNotices(summary.newlyUnlocked);
  const hasRating = summary.newRating !== null;
  const proStatHtml = renderProStatCardHtml(summary.telemetry);
  if (!hasRating && notices.length === 0 && !proStatHtml) return '';

  const ratingHtml = hasRating
    ? `<div class="match-rating-row">
         <span>对战积分</span>
         <span class="match-rating-delta ${summary.ratingDelta >= 0 ? 'pos' : 'neg'}">${formatSigned(summary.ratingDelta)}</span>
         <span class="match-rating-arrow">→</span>
         <strong class="match-rating-val">${summary.newRating}</strong>
       </div>`
    : '';

  const unlocksHtml =
    notices.length > 0
      ? `<div class="match-unlock-list">
           ${notices
             .map(
               (n) =>
                 `<span class="match-unlock-pill"><em>${UNLOCK_KIND_META[n.kind].tag}</em>${escapeHtml(n.title)}</span>`,
             )
             .join('')}
         </div>`
      : '';

  return `<div class="match-summary-card">${ratingHtml}${proStatHtml}${unlocksHtml}</div>`;
}

function describeTarget(g: GameState, nominated: number): { label: string; color: string } {
  if (g.phase === 'over') return { label: '本局结束', color: '#c9a65b' };
  if (g.freeBall) {
    if (nominated > 0) return { label: `自由球 ${BALL_LABEL_ZH[nominated] ?? '红球'}`, color: hexCss(BALL_COLOR[nominated]) };
    return { label: '自由球', color: '#ecd28e' };
  }
  if (g.phase === 'reds' && !g.onColour) return { label: '红球', color: hexCss(BALL_COLOR[1]) };
  if (g.phase === 'reds' && g.onColour) {
    if (nominated >= YELLOW && nominated <= BLACK) {
      return { label: `${BALL_LABEL_ZH[nominated]}`, color: hexCss(BALL_COLOR[nominated]) };
    }
    return { label: '彩球', color: '#ecd28e' };
  }
  const c = g.nextColour;
  return {
    label: `${BALL_LABEL_ZH[c] ?? `彩球 (${BALL_VALUE[c]})`}`,
    color: hexCss(BALL_COLOR[c] ?? 0x0b0b0d),
  };
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
  );
}

function escapeAttr(text: string): string {
  return escapeHtml(text);
}
