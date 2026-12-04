import { BALL_COLOR, BALL_VALUE, BLACK, PHYS, YELLOW } from '../../shared/constants.ts';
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
  getCueStyle,
  getHandAccessory,
  getHandGesture,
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
import { BEST_OF } from '../../shared/protocol.ts';
import type { PlayerInfo } from '../../shared/protocol.ts';
import { ballsOn, pointsRemaining } from '../../shared/rules.ts';
import type { ChaseOutcomeKind, GameState, Suit } from '../../shared/rules.ts';
import { SHOT_TAG_LABELS_ZH, computeTpa } from '../../shared/telemetry.ts';
import { getVariant } from '../../shared/variants.ts';
import type { GameVariant, VariantSpec } from '../../shared/variants.ts';
import type { QualityName } from '../render/engine.ts';
import { formatUnlockNotices } from '../game/account.ts';
import type { UnlockNotice } from '../game/account.ts';
import { getBridgePostureMeta } from '../game/bridge.ts';
import type { BridgeAccessoryId, BridgePosture, RestPreference } from '../game/bridge.ts';
import type { CameraMode } from '../game/camera.ts';
import type {
  ActiveDailyState,
  ActiveExamState,
  ActiveGhostState,
  ActiveTourState,
  AiDifficulty,
  Callout,
  GameMode,
  MatchEndSummary,
  MatchTelemetrySummary,
  PlayPhase,
  PracticeDrill,
  ScreenState,
  Settings,
  Stance,
} from '../game/types.ts';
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
  trophy: { eyebrow: 'TROPHY EARNED · 荣誉奖杯', tag: '奖杯' },
};

type MenuTab = 'ai' | 'practice' | 'online' | 'tour' | 'challenge';
type HubTab = 'armory' | 'achievements' | 'trophies' | 'leaderboard';
type AchFilter = 'all' | AchievementCategory;

const HUB_SHELL_HTML = `
  <div class="hub-card">
    <div class="hub-header">
      <div>
        <div class="brand-eyebrow">CLUB ARCHIVE · 球厅档案</div>
        <h2>球厅档案与荣耀</h2>
      </div>
      <div class="hub-header-right">
        <div data-role="hub-user-slot"></div>
        <button class="mini-btn hub-close-btn" data-act="close-hub">关闭 [Esc]</button>
      </div>
    </div>
    <div class="hub-economy-strip" data-role="hub-economy-slot"></div>
    <div class="hub-tabs" data-role="hub-tabs"></div>
    <div class="hub-body" data-role="hub-body"></div>
  </div>
`;

type MenuPresetId = 'snooker' | 'chinese8' | 'chase9' | 'chase3p' | 'chase6' | 'chase4';

interface MenuPreset {
  readonly id: MenuPresetId;
  readonly variant: GameVariant;
  readonly players: number | null;
  readonly title: string;
  readonly meta: string;
}

const MENU_PRESETS: readonly MenuPreset[] = [
  { id: 'snooker', variant: 'snooker', players: 2, title: '斯诺克', meta: '12FT · 22球' },
  { id: 'chinese8', variant: 'chinese8', players: 2, title: '中式八球', meta: '9FT · 黑八' },
  { id: 'chase9', variant: 'chase9', players: 2, title: '九球追分', meta: '1-9号 · 追分' },
  { id: 'chase3p', variant: 'chase9', players: 3, title: '三人追分', meta: '3人轮转 · 追分' },
  { id: 'chase6', variant: 'chase6', players: null, title: '六球追分', meta: '1-6号 · 快局' },
  { id: 'chase4', variant: 'chase4', players: null, title: '四球追分', meta: '1-4号 · 极速' },
];

const ACHIEVEMENT_DEF_BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));

function drillsForVariant(variant: GameVariant): readonly (readonly [PracticeDrill, string])[] {
  if (variant === 'snooker') {
    return [
      ['standard', '标准 147 开局'],
      ['lineup', '一字蛇彩练习'],
      ['colours', '六彩清台'],
    ];
  }
  if (variant === 'chinese8') {
    return [
      ['standard', '标准黑八开局'],
      ['endgame', '残局清台练习'],
    ];
  }
  return [
    ['standard', '标准开球局'],
    ['endgame', '清台走位练习'],
  ];
}

function brandMeta(variant: GameVariant, players: number): {
  eyebrow: string;
  title: string;
  sub: string;
  footer: string;
} {
  if (variant === 'snooker') {
    return {
      eyebrow: 'JOY Gold Leg · 乔氏金腿 12FT 旗舰台',
      title: 'SNOOKER · 斯诺克',
      sub: '乔氏钢库响袋手感 · 第一人称 3D 确定性物理引擎 · 完整斯诺克规则',
      footer: 'JOY 金腿 · WPBSA',
    };
  }
  if (variant === 'chinese8') {
    return {
      eyebrow: 'JOY Gold Leg Q8 · 乔氏金腿 9FT 赛台',
      title: 'CHINESE 8-BALL · 中式八球',
      sub: '乔氏金腿钢库响袋 · 全色与花色对决 · 自由球规则',
      footer: 'JOY 金腿 Q8 · 中式八球',
    };
  }
  if (variant === 'chase9' && players === 3) {
    return {
      eyebrow: 'JOY Gold Leg Q8 · 乔氏金腿 9FT 赛台',
      title: '3P CHASE · 三人追分',
      sub: '同款乔氏金腿打感 · 1-9号清台 · 普胜4 / 小金7 / 大金10',
      footer: 'JOY 金腿 Q8 · 三人追分',
    };
  }
  if (variant === 'chase9') {
    return {
      eyebrow: 'JOY Gold Leg Q8 · 乔氏金腿 9FT 赛台',
      title: '9-BALL CHASE · 九球追分',
      sub: '同款乔氏金腿钢库响袋 · 1-9号顺序清台 · 支持双人/三人追分',
      footer: 'JOY 金腿 Q8 · 九球追分',
    };
  }
  if (variant === 'chase6') {
    return {
      eyebrow: `JOY Gold Leg Q8 · 乔氏金腿 9FT${players === 3 ? ' · 3P' : ''}`,
      title: '6-BALL CHASE · 六球追分',
      sub: `同款乔氏金腿打感 · 1-6号紧凑快局 · ${players}人追分`,
      footer: 'JOY 金腿 Q8 · 六球追分',
    };
  }
  return {
    eyebrow: `JOY Gold Leg Q8 · 乔氏金腿 9FT${players === 3 ? ' · 3P' : ''}`,
    title: '4-BALL CHASE · 四球追分',
    sub: `同款乔氏金腿打感 · 1-4号极速追分 · ${players}人追分`,
    footer: 'JOY 金腿 Q8 · 四球追分',
  };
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

function renderSuitBadge(suit: Suit): string {
  if (suit === 'solids') return '<span class="suit-badge solid">全色 1-7</span>';
  if (suit === 'stripes') return '<span class="suit-badge stripe">花色 9-15</span>';
  return '<span class="suit-badge open">自由球</span>';
}

function renderMiniBall(spec: VariantSpec, ballNum: number, extraClass = ''): string {
  const b = spec.balls[ballNum];
  if (!b) return '';
  const patternCls = b.pattern === 'stripe' ? 'stripe' : 'solid';
  const darkText = b.number === 1 || b.pattern === 'stripe' ? ' dark-num' : '';
  return `<span class="mini-ball ${patternCls}${darkText}${extraClass ? ` ${extraClass}` : ''}" style="--ball-c:${hexCss(b.color)}"><span>${b.number}</span></span>`;
}

export interface HudActions {
  onSelectVariant(variant: GameVariant, playerCount: number): void;
  onLogin(username: string): Promise<{ ok: true } | { ok: false; error: string }>;
  onLogout(): void;
  onSelectCueStyle(id: CueStyleId): void;
  onSelectBreakCue(id: BreakCueId): void;
  onSelectCueTip(id: CueTipId): void;
  onSelectChalkBrand(id: ChalkBrandId): void;
  onSelectRestStyle(id: RestStyleId): void;
  onSelectClothStyle(id: ClothStyleId): void;
  onSelectHandGesture(id: HandGestureId): void;
  onSelectBridgeAccessory(id: BridgeAccessoryId): void;
  onCycleCueStyle(): void;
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
    name: string,
    bestOf: number,
    difficulty: AiDifficulty,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
  ): void;
  onStartPractice(
    name: string,
    drill: PracticeDrill,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
  ): void;
  onCreateOnline(
    name: string,
    bestOf: number,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
    handicap: boolean,
  ): void;
  onJoinOnline(name: string, code: string): void;
  onRejoinOnline(): void;
  onLeaveToMenu(): void;
  onSetStance(stance: Stance): void;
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
  seat: number;
  bestOf: number;
  players: PlayerInfo[];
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
  user: UserProfile | null;
  unlocks: UnlockSnapshot;
  recentUsers: readonly string[];
  accountOnline: boolean;
  lastMatchSummary: MatchEndSummary | null;
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;

  private selectedVariant: GameVariant = 'snooker';
  private selectedPlayers = 2;
  private menuTab: MenuTab = 'ai';
  private selectedBestOf = 3;
  private selectedDiff: AiDifficulty = 'county';
  private selectedDrill: PracticeDrill = 'standard';
  private selectedTableTier: TableTierId = 'club';
  private selectedSetupMode: SetupMode = 'fixed';
  private onlineHandicap = false;
  private selectedGhostId: GhostId = 'ghost9';
  private selectedGhostRace = 5;
  private playerName = 'Player 1';
  private joinCode = '';

  private readonly menuEl: HTMLElement;
  private readonly lobbyEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly pauseEl: HTMLElement;
  private readonly decideEl: HTMLElement;
  private readonly overEl: HTMLElement;
  private readonly hubEl: HTMLElement;
  private readonly unlockStackEl: HTMLElement;
  private readonly calloutEl: HTMLElement;
  private readonly toastEl: HTMLElement;

  private hubTab: HubTab | null = null;
  private lastRenderedHubTab: HubTab | null = null;
  private achFilter: AchFilter = 'all';
  private leaderboardScope: LeaderboardScope = 'all';
  private leaderboardVariant: LeaderboardVariant = 'all';
  private leaderboardData: LeaderboardResponse | null = null;
  private leaderboardLoading = false;
  private leaderboardReqSeq = 0;
  private cachedDailySpec: DailyChallengeSpec | null = null;
  private loginDraft = '';
  private loginError = '';
  private loginPending = false;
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
  private readonly htmlCache = new WeakMap<HTMLElement, string>();

  constructor(root: HTMLElement, actions: HudActions, initialJoinCode: string) {
    this.root = root;
    this.actions = actions;
    this.joinCode = initialJoinCode;
    if (initialJoinCode) this.menuTab = 'online';

    try {
      const saved = localStorage.getItem('snooker_player_name');
      if (saved) this.playerName = saved;
    } catch {
      this.playerName = 'Player 1';
    }

    this.root.innerHTML = `
      <div class="vignette"></div>
      <div class="menu-screen interactive" data-role="menu"></div>
      <div class="lobby-screen interactive hidden" data-role="lobby"></div>
      <div class="hidden" data-role="hud">
        <div class="hud-header" data-role="header">
          <div class="hud-toolbar interactive" data-role="toolbar"></div>
          <div class="hud-top">
            <div class="scorebug" data-role="scorebug"></div>
            <div class="sub-strip" data-role="substrip"></div>
          </div>
          <div class="hud-topright interactive" data-role="topright"></div>
        </div>
        <div class="power-gauge interactive" data-role="power">
          <div class="power-label" data-role="power-label">下拉出杆</div>
          <div class="power-track" data-role="power-track">
            <div class="power-tick" style="top:25%"></div>
            <div class="power-tick" style="top:50%"></div>
            <div class="power-tick" style="top:75%"></div>
            <div class="power-fill" data-role="power-fill"></div>
            <div class="power-knob" data-role="power-knob"></div>
          </div>
          <div class="power-val" data-role="power-val">0.0m/s</div>
        </div>
        <div class="hud-bottom">
          <div class="nom-bar interactive hidden" data-role="nombar"></div>
          <div class="hint-bar interactive" data-role="hintbar"></div>
        </div>
        <div class="spin-widget interactive" data-role="spin">
          <button class="spin-fab" data-act="toggle-spin" aria-label="调整击球点与仰角">
            <span class="spin-fab-ball">
              <span class="spin-fab-dot" data-role="spin-fab-dot" style="left:50%;top:50%"></span>
            </span>
            <span class="spin-fab-elev" data-role="spin-fab-elev">3°</span>
          </button>
          <div class="spin-popover" data-role="spin-popover">
            <div class="spin-title">
              <span>击球点 SPIN</span>
              <div class="spin-title-actions">
                <button class="mini-btn" data-act="reset-spin" title="重置中心球 [X]">归中</button>
                <button class="mini-btn spin-close" data-act="toggle-spin">完成</button>
              </div>
            </div>
            <div class="spin-pad" data-role="spin-pad">
              <div class="spin-safe"></div>
              <div class="spin-cross-h"></div>
              <div class="spin-cross-v"></div>
              <div class="spin-dot" data-role="spin-dot" style="left:50%;top:50%"></div>
            </div>
            <div class="elev-row">
              <button class="mini-btn" data-act="el-down">−</button>
              <span data-role="elev-val">仰角 3°</span>
              <button class="mini-btn" data-act="el-up">+</button>
            </div>
          </div>
        </div>
      </div>
      <div class="callout" data-role="callout">
        <div class="callout-title" data-role="callout-title"></div>
        <div class="callout-sub" data-role="callout-sub"></div>
      </div>
      <div class="modal-backdrop interactive hidden" data-role="decide"></div>
      <div class="modal-backdrop interactive hidden" data-role="over"></div>
      <div class="modal-backdrop interactive hidden" data-role="pause"></div>
      <div class="modal-backdrop hub-backdrop interactive hidden" data-role="hub"></div>
      <div class="unlock-stack" data-role="unlock-stack"></div>
      <div class="toast" data-role="toast"></div>
    `;

    this.menuEl = this.q('[data-role="menu"]');
    this.lobbyEl = this.q('[data-role="lobby"]');
    this.hudEl = this.q('[data-role="hud"]');
    this.pauseEl = this.q('[data-role="pause"]');
    this.decideEl = this.q('[data-role="decide"]');
    this.overEl = this.q('[data-role="over"]');
    this.hubEl = this.q('[data-role="hub"]');
    this.unlockStackEl = this.q('[data-role="unlock-stack"]');
    this.calloutEl = this.q('[data-role="callout"]');
    this.toastEl = this.q('[data-role="toast"]');

    this.bindSpinPad();
    this.bindPowerBar();
    this.bindGlobalClicks();
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`Missing HUD element: ${sel}`);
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
    this.q('[data-role="callout-title"]').textContent = c.title;
    this.q('[data-role="callout-sub"]').textContent = c.subtitle;
    this.calloutEl.className = `callout show ${c.tone}`;
    if (this.calloutTimer !== null) clearTimeout(this.calloutTimer);
    this.calloutTimer = setTimeout(() => {
      this.calloutEl.classList.remove('show');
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
    return this.hubTab !== null;
  }

  closeHub(): void {
    if (this.hubTab === null) return;
    this.hubTab = null;
    this.lastRenderedHubTab = null;
    this.hubEl.classList.add('hidden');
    this.setHtml(this.hubEl, '');
  }

  private openHub(tab: HubTab): void {
    this.hubTab = tab;
    if (tab === 'leaderboard') {
      void this.loadLeaderboard(this.leaderboardScope, this.leaderboardVariant);
    }
    if (this.lastState) {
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
    const submitBtn = this.menuEl.querySelector<HTMLButtonElement>('button[data-act="login"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '登录中';
    }
    try {
      const res = await this.actions.onLogin(rawUsername);
      if (res.ok) {
        this.loginDraft = '';
        this.loginError = '';
        const name = this.lastState?.user?.username ?? rawUsername.trim();
        this.showToast(`欢迎回到球厅 · ${name}`, 2000);
        if (this.hubTab === 'leaderboard') {
          void this.loadLeaderboard(this.leaderboardScope, this.leaderboardVariant);
        }
      } else {
        this.loginError = res.error;
        const errEl = this.menuEl.querySelector<HTMLElement>('[data-role="login-error"]');
        if (errEl) {
          errEl.textContent = res.error;
          errEl.classList.remove('hidden');
        } else if (this.lastState && this.lastState.screen === 'menu') {
          this.lastRoomKey = '';
          this.renderMenu(this.lastState);
        }
      }
    } finally {
      this.loginPending = false;
      const btn = this.menuEl.querySelector<HTMLButtonElement>('button[data-act="login"]');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '登录';
      }
    }
  }

  render(st: HudState): void {
    this.lastState = st;
    this.syncSettingsMirror(st.settings);

    if (st.screen !== 'table' || st.paused || st.phase.kind !== 'aim' || st.drawing) {
      this.spinExpanded = false;
    }
    if (st.screen !== 'table' || st.paused || st.phase.kind !== 'aim') {
      this.stopHoldRepeat();
    }

    this.menuEl.classList.toggle('hidden', st.screen !== 'menu');
    this.lobbyEl.classList.toggle('hidden', st.screen !== 'lobby');
    this.hudEl.classList.toggle('hidden', st.screen !== 'table');

    if (st.screen === 'menu') {
      if (this.selectedVariant !== st.variant || this.selectedPlayers !== st.playerCount) {
        this.selectedVariant = st.variant;
        this.selectedPlayers = st.playerCount;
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
      this.renderHubModal(st);
      return;
    }

    this.loginError = '';
    if (this.menuEl.childElementCount > 0) {
      this.menuEl.innerHTML = '';
      this.lastRoomKey = '';
    }

    if (st.screen === 'lobby') {
      this.renderLobby(st);
      this.pauseEl.innerHTML = '';
      this.lastPauseKey = '';
      this.pauseEl.classList.add('hidden');
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      this.renderHubModal(st);
      return;
    }

    this.setHtml(this.lobbyEl, '');
    this.renderTableHud(st);
    this.renderDecideModal(st);
    this.renderFrameOverModal(st);
    this.renderPauseModal(st);
    this.renderHubModal(st);
  }

  private ensureValidDrill(): void {
    const valid = drillsForVariant(this.selectedVariant);
    if (!valid.some(([id]) => id === this.selectedDrill)) {
      this.selectedDrill = 'standard';
    }
  }

  private isPresetActive(preset: MenuPreset): boolean {
    if (preset.id === 'chase3p') return this.selectedVariant === 'chase9' && this.selectedPlayers === 3;
    if (preset.id === 'chase9') return this.selectedVariant === 'chase9' && this.selectedPlayers === 2;
    return this.selectedVariant === preset.variant;
  }

  private renderTierAndSetupRows(variant: GameVariant, showHandicap = false): string {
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
      ${handicapHtml}
    `;
  }

  private renderMenu(st: HudState): void {
    const savedRoomCode = st.savedRoomCode;
    const quality = st.settings.quality;
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    const user = st.user;
    const unlocks = st.unlocks;
    const spec = getVariant(this.selectedVariant);
    const todaySpec = this.getTodayDailySpec();
    const todayRec = user?.economy.dailyHistory[todaySpec.dateKey];
    const examSig = user
      ? EXAM_IDS.map((id) => `${user.economy.examBest[id]?.bestScore ?? 0}:${user.economy.examBest[id]?.bestGrade ?? ''}`).join(',')
      : '';
    const key = [
      this.selectedVariant,
      this.selectedPlayers,
      this.menuTab,
      this.selectedBestOf,
      this.selectedDiff,
      this.selectedDrill,
      this.selectedTableTier,
      this.selectedSetupMode,
      this.onlineHandicap ? '1' : '0',
      this.selectedGhostId,
      this.selectedGhostRace,
      savedRoomCode ?? '',
      quality,
      touchUi ? '1' : '0',
      user?.key ?? '',
      user?.username ?? '',
      user?.stats.rating ?? 0,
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
      st.settings.clothStyle,
      unlocks.unlockedAchievementCount,
      st.recentUsers.join(','),
      st.accountOnline ? '1' : '0',
    ].join('|');
    if (key === this.lastRoomKey && this.menuEl.children.length > 0) return;
    this.lastRoomKey = key;

    const brand = brandMeta(this.selectedVariant, this.selectedPlayers);
    const drills = drillsForVariant(this.selectedVariant);
    const isChase = spec.carryScores;
    const isThreePlayer = this.selectedPlayers === 3;
    const cueMeta = getCueStyle(st.settings.cueStyle);
    const clothMeta = getClothStyle(st.settings.clothStyle);
    const trophyCount = user?.economy.trophies.length ?? 0;

    const accountCardHtml = user
      ? `<div class="account-card logged-in">
           <div class="account-profile-row">
             <div class="account-avatar">${escapeHtml(Array.from(user.username)[0]?.toUpperCase() ?? 'P')}</div>
             <div class="account-info">
               <div class="account-name-line">
                 <span class="account-name">${escapeHtml(user.username)}</span>
                 ${!st.accountOnline ? '<span class="account-mode-tag">本地缓存</span>' : ''}
               </div>
               <div class="account-stats-line">
                 <span>积分 <strong>${user.stats.rating}</strong></span>
                 <span>筹码 <strong>${user.economy.chips}</strong></span>
                 <span>奖金分 <strong>${user.economy.orderOfMerit}</strong></span>
                 <span>${user.stats.wins}胜 ${user.stats.losses}负</span>
               </div>
             </div>
             <button class="mini-btn" data-act="logout">切换账号</button>
           </div>
         </div>`
      : `<div class="account-card">
           <div class="account-strip-head">
             <span class="account-eyebrow">球手登录 · 输入用户名即刻开打</span>
             <span class="account-guest-tag">游客模式</span>
           </div>
           <div class="login-row">
             <input
               class="text-input login-input"
               data-input="login-username"
               maxlength="16"
               placeholder="输入用户名直接登录"
               value="${escapeAttr(this.loginDraft)}"
             />
             <button class="btn btn-primary btn-sm login-submit" data-act="login" ${this.loginPending ? 'disabled' : ''}>
               ${this.loginPending ? '登录中' : '登录'}
             </button>
           </div>
           <div class="login-error ${this.loginError ? '' : 'hidden'}" data-role="login-error">${escapeHtml(this.loginError)}</div>
           ${
             st.recentUsers.length > 0
               ? `<div class="recent-row">
                    <span class="recent-label">最近登录:</span>
                    ${st.recentUsers
                      .map(
                        (name) =>
                          `<button class="recent-chip" data-act="quick-login" data-username="${escapeAttr(name)}">${escapeHtml(name)}</button>`,
                      )
                      .join('')}
                  </div>`
               : ''
           }
         </div>`;

    const clubNavHtml = `
      <div class="club-nav club-nav-4">
        <button class="club-nav-btn" data-act="open-hub" data-hub="armory">
          <span class="club-nav-title">球杆包</span>
          <span class="club-meta">${cueMeta.shortLabel} · ${clothMeta.shortLabel}</span>
        </button>
        <button class="club-nav-btn" data-act="open-hub" data-hub="achievements">
          <span class="club-nav-title">成就殿堂</span>
          <span class="club-meta">${unlocks.unlockedAchievementCount}/${unlocks.totalAchievementCount}</span>
        </button>
        <button class="club-nav-btn" data-act="open-hub" data-hub="trophies">
          <span class="club-nav-title">荣誉考级</span>
          <span class="club-meta">奖杯 ${trophyCount}/${TROPHY_IDS.length}</span>
        </button>
        <button class="club-nav-btn" data-act="open-hub" data-hub="leaderboard">
          <span class="club-nav-title">排行榜</span>
          <span class="club-meta">${user ? `积分 ${user.stats.rating}` : '查看榜单'}</span>
        </button>
      </div>
    `;

    const rejoinHtml = savedRoomCode
      ? `<div class="rejoin-bar">
           <span>检测到未结束的联机房间 <strong>${savedRoomCode}</strong></span>
           <button class="btn btn-sm" data-act="rejoin">立即重连</button>
         </div>`
      : '';

    const showPresets = this.menuTab === 'ai' || this.menuTab === 'practice' || this.menuTab === 'online';
    const presetGridHtml = showPresets
      ? `
      <div class="field preset-field">
        <label>玩法选择</label>
        <div class="preset-grid">
          ${MENU_PRESETS.map(
            (p) =>
              `<button class="preset-card ${this.isPresetActive(p) ? 'active' : ''}" data-preset="${p.id}">
                <span class="preset-name">${p.title}</span>
                <span class="preset-meta">${p.meta}</span>
              </button>`,
          ).join('')}
        </div>
      </div>
    `
      : '';

    const playersRowHtml =
      showPresets && spec.supportedPlayers.length > 1
        ? `<div class="field players-field">
             <label>对局人数</label>
             <div class="pill-row">
               ${spec.supportedPlayers
                 .map(
                   (n) =>
                     `<button class="pill ${this.selectedPlayers === n ? 'active' : ''}" data-players="${n}">${
                       n === 3 ? '3人追分' : '2人对战'
                     }</button>`,
                 )
                 .join('')}
             </div>
           </div>`
        : '';

    const boLabel = isChase ? '局数 (总盘数)' : '赛制 (抢局)';
    const boPills = BEST_OF.map(
      (n) =>
        `<button class="pill ${this.selectedBestOf === n ? 'active' : ''}" data-bo="${n}">${
          isChase ? `${n}局` : `BO${n}`
        }</button>`,
    ).join('');

    const aiStartLabel =
      this.selectedVariant === 'snooker'
        ? '进入克鲁斯堡球厅 · 开始对局'
        : isThreePlayer
          ? `进入球厅 · 开始三人${this.selectedVariant === 'chase9' ? '追分' : spec.nameZh}`
          : `进入球厅 · 开始${spec.nameZh}`;

    const onlineTabLabel = isThreePlayer ? '三人联机' : '联机对战';
    const createOnlineLabel = isThreePlayer
      ? '创建 3 人追分房间'
      : this.selectedVariant === 'snooker'
        ? '创建联机房间'
        : `创建${spec.nameZh}房间`;

    const playerNameFieldHtml = user
      ? `<div class="active-player-pill">
           <span>当前出战账号</span>
           <strong>${escapeHtml(user.username)}</strong>
         </div>`
      : `<div class="field">
           <label>球手昵称</label>
           <input class="text-input" data-input="name" maxlength="16" value="${escapeAttr(this.playerName)}" placeholder="输入你的名字" />
         </div>`;

    let bodyHtml = '';
    if (this.menuTab === 'ai') {
      bodyHtml = `
        ${playerNameFieldHtml}
        <div class="field">
          <label>${isThreePlayer ? 'AI 对手水平 (2位电脑)' : 'AI 对手水平'}</label>
          <div class="pill-row">
            ${(['club', 'county', 'pro'] as const)
              .map(
                (d) =>
                  `<button class="pill ${this.selectedDiff === d ? 'active' : ''}" data-diff="${d}">${
                    d === 'club'
                      ? '俱乐部'
                      : d === 'county'
                        ? '郡级职业'
                        : this.selectedVariant === 'snooker'
                          ? '克鲁斯堡大师'
                          : '职业大师'
                  }</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="field">
          <label>${boLabel}</label>
          <div class="pill-row">${boPills}</div>
        </div>
        ${this.renderTierAndSetupRows(this.selectedVariant, false)}
        <button class="btn btn-primary" data-act="start-ai">${aiStartLabel}</button>
      `;
    } else if (this.menuTab === 'practice') {
      bodyHtml = `
        <div class="practice-badge">自由练习 · 支持撤销 · 不计成就与排行</div>
        <div class="field">
          <label>练习球型预设</label>
          <div class="pill-row">
            ${drills
              .map(
                ([id, label]) =>
                  `<button class="pill ${this.selectedDrill === id ? 'active' : ''}" data-drill="${id}">${label}</button>`,
              )
              .join('')}
          </div>
        </div>
        ${this.renderTierAndSetupRows(this.selectedVariant, false)}
        <p class="modal-desc" style="margin: 4px 0 10px;">${
          touchUi
            ? '自由练球支持随时撤销上一杆、重放击球轨迹与切换球型预设。'
            : '自由练球支持随时撤销上一杆 (Z)、重放击球轨迹 (R) 与切换球型预设。'
        }</p>
        <button class="btn btn-primary" data-act="start-practice">开始${spec.nameZh}练习</button>
      `;
    } else if (this.menuTab === 'online') {
      bodyHtml = `
        ${playerNameFieldHtml}
        <div class="field">
          <label>${isThreePlayer ? '创建 3 人房间 · 总盘数' : isChase ? '创建追分房间 · 总盘数' : '创建双人房间 · 赛制'}</label>
          <div class="pill-row">${boPills}</div>
        </div>
        ${this.renderTierAndSetupRows(this.selectedVariant, true)}
        <button class="btn btn-primary" data-act="create-online">${createOnlineLabel}</button>
        <div class="divider">或加入好友房间</div>
        <div class="split-row">
          <input class="text-input code-input" data-input="code" maxlength="5" value="${escapeAttr(this.joinCode)}" placeholder="5位房间码" />
          <button class="btn" data-act="join-online">加入房间</button>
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
              <button class="mini-btn ${lockedByMerit ? 'locked-btn' : 'btn-primary'}" data-start-tour="${ev.id}">
                ${lockedByMerit ? '未达积分' : '报名参赛'}
              </button>
            </div>
          </div>
        `;
      }).join('');

      bodyHtml = `
        <div class="tour-bankroll">
          <span>筹码 <strong>${user ? chips : '游客'}</strong></span>
          <span>奖金积分 <strong>${merit}</strong></span>
          <span>奖杯 <strong>${trophyCount}/${TROPHY_IDS.length}</strong></span>
          ${showStipend ? '<button class="mini-btn btn-primary" data-act="claim-stipend">领免费补贴</button>' : ''}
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
            <button class="mini-btn btn-primary" data-start-exam="${ex.id}">参加考级</button>
          </div>
        `;
      }).join('');

      bodyHtml = `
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
            <button class="btn btn-primary btn-sm" data-act="start-daily">开始今日挑战</button>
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
            <button class="btn btn-primary btn-sm" data-act="start-ghost">迎战${ghostDef.shortLabel}</button>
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

    this.menuEl.innerHTML = `
      <div class="menu-panel">
        <div class="brand-eyebrow">${brand.eyebrow}</div>
        <h1 class="brand-title">${brand.title}</h1>
        <p class="brand-sub">${brand.sub}</p>
        ${accountCardHtml}
        ${clubNavHtml}
        ${rejoinHtml}
        <div class="mode-tabs mode-tabs-5">
          <button class="mode-tab ${this.menuTab === 'ai' ? 'active' : ''}" data-tab="ai">对战 AI</button>
          <button class="mode-tab ${this.menuTab === 'practice' ? 'active' : ''}" data-tab="practice">单人练习</button>
          <button class="mode-tab ${this.menuTab === 'online' ? 'active' : ''}" data-tab="online">${onlineTabLabel}</button>
          <button class="mode-tab ${this.menuTab === 'tour' ? 'active' : ''}" data-tab="tour">巡回赛</button>
          <button class="mode-tab ${this.menuTab === 'challenge' ? 'active' : ''}" data-tab="challenge">考级挑战</button>
        </div>
        ${presetGridHtml}
        ${playersRowHtml}
        ${bodyHtml}
        <div class="menu-quality">
          <span>画面画质</span>
          <div class="pill-row">
            ${(['low', 'medium', 'high', 'ultra'] as QualityName[])
              .map(
                (q) =>
                  `<button class="mini-btn ${quality === q ? 'btn-primary' : ''}" data-q="${q}">${QUALITY_LABEL_ZH[q]}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="menu-footer">
          <span>${touchUi ? '贴杆真实瞄准 · 双指缩放侧看 · 下拉出杆' : '贴杆真实瞄准 · Shift 精调 · Tab 俯视'}</span>
          <span>${brand.footer}</span>
        </div>
      </div>
    `;
  }

  private renderLobby(st: HudState): void {
    const spec = getVariant(st.variant);
    const tier = getTableTier(st.tableTier);
    const matchTag = spec.carryScores ? `共 ${st.bestOf} 局` : `BEST OF ${st.bestOf}`;
    const setupTag = st.setupMode === 'open' ? '开放球包' : '统一器材';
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

    this.setHtml(this.lobbyEl, `
      <div class="lobby-card">
        <div class="brand-eyebrow">${spec.nameZh} · ${st.playerCount}人 · ${matchTag} · ${tier.shortLabel} (TDF ${st.tableTdf.toFixed(2)}) · ${setupTag}</div>
        <div class="room-code">${st.roomCode || '-----'}</div>
        <p class="modal-desc">将房间码或邀请链接发送给好友，${st.playerCount}位球手全部入座后立即开局。</p>
        ${handicapLine}
        <div class="seat-list">${seatRows.join('')}</div>
        <div class="modal-actions">
          <button class="btn btn-primary" data-act="copy-invite">复制邀请链接</button>
          <button class="btn" data-act="leave-menu">返回主菜单</button>
        </div>
      </div>
    `);
  }

  private renderModeContextTags(st: HudState): string {
    if (st.mode === 'exam' && st.activeExam) {
      const ex = st.activeExam;
      return `<span class="mode-ctx-pill exam">考级 第 ${ex.stepIndex + 1}/${ex.totalSteps} 关 · 得分 <strong>${ex.score}</strong></span><span class="mode-goal-text">${escapeHtml(ex.step.goalText)}</span>`;
    }
    if (st.mode === 'ghost' && st.activeGhost) {
      const g = st.activeGhost.ghost;
      return `<span class="mode-ctx-pill ghost">打幽灵 · 你 <strong>${g.playerRacks}</strong> : <strong>${g.ghostRacks}</strong> 幽灵 (抢${g.raceTo}) · 连清 ${g.currentStreak}</span>`;
    }
    if (st.mode === 'daily' && st.activeDaily) {
      const d = st.activeDaily;
      return `<span class="mode-ctx-pill daily">每日残局 · 第 <strong>${d.shotsTaken}</strong> 杆 / Par ${d.spec.parShots}</span>`;
    }
    if (st.mode === 'tour' && st.activeTour) {
      const ev = getTourEvent(st.activeTour.run.eventId);
      const roundLabel =
        st.activeTour.run.round === 0
          ? '1/4 决赛'
          : st.activeTour.run.round === 1
            ? '半决赛'
            : '冠军决赛';
      return `<span class="mode-ctx-pill tour">${escapeHtml(ev.title)} · ${roundLabel}</span>`;
    }
    if (st.mode === 'online') {
      const setupLabel = st.setupMode === 'open' ? 'Open' : 'Fixed';
      const hc = st.handicapPlan?.enabled
        ? ` · <em title="${escapeAttr(st.handicapPlan.description)}">让分生效</em>`
        : '';
      return `<span class="mode-ctx-pill meta">${setupLabel} · TDF ${st.tableTdf.toFixed(2)}${hc}</span>`;
    }
    if (st.mode === 'ai' && (st.tableTier !== 'club' || st.setupMode !== 'fixed')) {
      return `<span class="mode-ctx-pill meta">${st.setupMode === 'open' ? '开放球包' : '统一器材'} · TDF ${st.tableTdf.toFixed(2)}</span>`;
    }
    return '';
  }

  private renderTableHud(st: HudState): void {
    const g = st.game;
    if (!g) return;
    const spec = getVariant(g.variant);
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    const netTag =
      st.mode === 'online'
        ? `<span><i class="dot ${st.connection === 'connected' ? 'online' : ''}"></i>${st.rttMs}ms</span>`
        : '';
    const modeCtxHtml = this.renderModeContextTags(st);

    const scorebugEl = this.q('[data-role="scorebug"]');
    scorebugEl.classList.toggle('chinese8', spec.family === 'eightBall' && st.mode !== 'exam' && st.mode !== 'daily');
    scorebugEl.classList.toggle('chase', spec.family === 'chase' && st.mode !== 'ghost' && st.mode !== 'exam' && st.mode !== 'daily');
    scorebugEl.classList.toggle('players-3', spec.family === 'chase' && g.playerCount === 3 && st.mode !== 'exam' && st.mode !== 'daily');

    if (st.mode === 'exam' && st.activeExam) {
      const ex = st.activeExam;
      const def = getExamDef(ex.examId);
      const p0 = st.players[0]?.name || '考生';
      scorebugEl.classList.remove('chinese8', 'chase', 'players-3');
      this.setHtml(scorebugEl, `
        <div class="sb-player active">
          <span class="turn-pip"></span><span class="sb-name">${escapeHtml(p0)}</span>
        </div>
        <div class="sb-points">${ex.score}</div>
        <div class="sb-center">考级 · ${ex.stepIndex + 1}/${ex.totalSteps}</div>
        <div class="sb-points">100</div>
        <div class="sb-player right">
          <span class="sb-name">${escapeHtml(def.shortLabel)}</span><span class="turn-pip"></span>
        </div>
      `);
      if (spec.family === 'snooker') {
        const rem = pointsRemaining(g);
        const targetInfo = describeTarget(g, st.nominated);
        this.setHtml(this.q('[data-role="substrip"]'), `
          ${modeCtxHtml}
          <span>单杆 <strong>${g.breakPts}</strong></span>
          <span>台面剩余 <strong>${rem}</strong></span>
          <span>目标 <i class="ball-dot" style="background:${targetInfo.color}"></i><strong>${targetInfo.label}</strong></span>
        `);
      } else {
        const targets = ballsOn(g);
        const lowest = targets[0] ?? -1;
        const ballIcons = targets.slice(0, 9).map((b) => renderMiniBall(spec, b, b === lowest ? 'target' : '')).join('');
        this.setHtml(this.q('[data-role="substrip"]'), `
          ${modeCtxHtml}
          ${ballIcons ? `<span class="ball-strip">${ballIcons}</span>` : ''}
        `);
      }
    } else if (st.mode === 'daily' && st.activeDaily) {
      const d = st.activeDaily;
      const p0 = st.players[0]?.name || '挑战者';
      scorebugEl.classList.remove('chinese8', 'chase', 'players-3');
      this.setHtml(scorebugEl, `
        <div class="sb-player active">
          <span class="turn-pip"></span><span class="sb-name">${escapeHtml(p0)}</span>
        </div>
        <div class="sb-points">${d.shotsTaken}</div>
        <div class="sb-center">每日残局 · PAR ${d.spec.parShots}</div>
        <div class="sb-points">${d.spec.parShots}</div>
        <div class="sb-player right">
          <span class="sb-name">标准杆</span><span class="turn-pip"></span>
        </div>
      `);
      if (spec.family === 'snooker') {
        const rem = pointsRemaining(g);
        const targetInfo = describeTarget(g, st.nominated);
        this.setHtml(this.q('[data-role="substrip"]'), `
          ${modeCtxHtml}
          <span>台面剩余 <strong>${rem}</strong></span>
          <span>目标 <i class="ball-dot" style="background:${targetInfo.color}"></i><strong>${targetInfo.label}</strong></span>
        `);
      } else {
        const targets = ballsOn(g);
        const lowest = targets[0] ?? -1;
        const ballIcons = targets.slice(0, 9).map((b) => renderMiniBall(spec, b, b === lowest ? 'target' : '')).join('');
        this.setHtml(this.q('[data-role="substrip"]'), `
          ${modeCtxHtml}
          ${ballIcons ? `<span class="ball-strip">${ballIcons}</span>` : ''}
        `);
      }
    } else if (st.mode === 'ghost' && st.activeGhost) {
      const gh = st.activeGhost.ghost;
      const p0 = st.players[0]?.name || '挑战者';
      scorebugEl.classList.remove('chinese8', 'chase', 'players-3');
      this.setHtml(scorebugEl, `
        <div class="sb-player active">
          <span class="turn-pip"></span><span class="sb-name">${escapeHtml(p0)}</span>
        </div>
        <div class="sb-points">${gh.playerRacks}</div>
        <div class="sb-center">GHOST · 抢${gh.raceTo}</div>
        <div class="sb-points">${gh.ghostRacks}</div>
        <div class="sb-player right">
          <span class="sb-name">幽灵 (Ghost)</span><span class="turn-pip"></span>
        </div>
      `);
      const targets = ballsOn(g);
      const lowest = targets[0] ?? -1;
      const ballIcons = targets.slice(0, 9).map((b) => renderMiniBall(spec, b, b === lowest ? 'target' : '')).join('');
      this.setHtml(this.q('[data-role="substrip"]'), `
        ${modeCtxHtml}
        ${ballIcons ? `<span class="ball-strip">${ballIcons}</span>` : ''}
      `);
    } else if (spec.family === 'snooker') {
      const p0 = st.players[0]?.name || 'Player 1';
      const p1 = st.players[1]?.name || 'Player 2';
      const rem = pointsRemaining(g);
      const diff = Math.abs(g.scores[0] - g.scores[1]);
      const needSnookers = g.phase !== 'over' && diff > rem && st.mode !== 'exam' && st.mode !== 'daily';

      this.setHtml(scorebugEl, `
        <div class="sb-player ${g.turn === 0 ? 'active' : ''}">
          <span class="turn-pip"></span><span class="sb-name">${escapeHtml(p0)}</span>
        </div>
        <div class="sb-points">${g.scores[0]}</div>
        <div class="sb-center">(${g.frames[0]}) · BO${st.bestOf} · (${g.frames[1]})</div>
        <div class="sb-points">${g.scores[1]}</div>
        <div class="sb-player right ${g.turn === 1 ? 'active' : ''}">
          <span class="sb-name">${escapeHtml(p1)}</span><span class="turn-pip"></span>
        </div>
      `);

      const targetInfo = describeTarget(g, st.nominated);
      this.setHtml(this.q('[data-role="substrip"]'), `
        ${modeCtxHtml}
        <span>单杆 <strong>${g.breakPts}</strong></span>
        <span>台面剩余 <strong>${rem}</strong></span>
        <span>目标 <i class="ball-dot" style="background:${targetInfo.color}"></i><strong>${targetInfo.label}</strong></span>
        ${needSnookers ? `<span class="snooker-tag">需做斯诺克 (${diff - rem})</span>` : ''}
        ${netTag}
      `);
    } else if (spec.family === 'eightBall') {
      const p0 = st.players[0]?.name || 'Player 1';
      const p1 = st.players[1]?.name || 'Player 2';
      const s0 = g.suits[0] ?? 'open';
      const s1 = g.suits[1] ?? 'open';

      this.setHtml(scorebugEl, `
        <div class="sb-player ${g.turn === 0 ? 'active' : ''}">
          <span class="turn-pip"></span>
          <span class="sb-name">${escapeHtml(p0)}</span>
          ${renderSuitBadge(s0)}
        </div>
        <div class="sb-points">${g.scores[0]}</div>
        <div class="sb-center">(${g.frames[0]}) · BO${st.bestOf} · (${g.frames[1]})</div>
        <div class="sb-points">${g.scores[1]}</div>
        <div class="sb-player right ${g.turn === 1 ? 'active' : ''}">
          ${renderSuitBadge(s1)}
          <span class="sb-name">${escapeHtml(p1)}</span>
          <span class="turn-pip"></span>
        </div>
      `);

      const activeSuit = g.suits[g.turn] ?? 'open';
      let targetHtml = '';
      let stripHtml = '';
      if (g.phase === 'over') {
        targetHtml = '<span>目标 <strong>本局结束</strong></span>';
      } else if (activeSuit === 'open') {
        targetHtml = '<span>目标 <strong>自由球 (全色/花色)</strong></span>';
        const rem = pointsRemaining(g);
        stripHtml = `<span>台面剩余 <strong>${rem}</strong> 球</span>`;
      } else {
        const rangeStart = activeSuit === 'solids' ? 1 : 9;
        const rangeEnd = activeSuit === 'solids' ? 7 : 15;
        const left: number[] = [];
        for (let b = rangeStart; b <= rangeEnd; b++) {
          if (g.on[b]) left.push(b);
        }
        if (left.length === 0) {
          targetHtml = `<span>目标 ${renderMiniBall(spec, 8, 'target')}<strong>8号黑球</strong></span>`;
        } else {
          targetHtml = `<span>目标 <strong>${activeSuit === 'solids' ? '全色 1-7' : '花色 9-15'}</strong></span>`;
          stripHtml = `<span class="ball-strip">${left.map((b) => renderMiniBall(spec, b)).join('')}</span>`;
        }
      }

      this.setHtml(this.q('[data-role="substrip"]'), `
        ${modeCtxHtml}
        ${targetHtml}
        ${stripHtml}
        ${netTag}
      `);
    } else {
      const cfg = spec.chase!;
      const cards: string[] = [];
      for (let i = 0; i < g.playerCount; i++) {
        const name = st.players[i]?.name || `Player ${i + 1}`;
        const score = g.scores[i] ?? 0;
        const delta = g.lastDeltas[i] ?? 0;
        const scoreCls = score > 0 ? 'pos' : score < 0 ? 'neg' : '';
        const deltaHtml =
          delta !== 0
            ? `<span class="chase-delta ${delta > 0 ? 'pos' : 'neg'}">${formatSigned(delta)}</span>`
            : '';
        cards.push(`
          <div class="chase-card ${g.turn === i && g.phase !== 'over' ? 'active' : ''}">
            <div class="chase-top">
              <span class="turn-pip"></span>
              <span class="chase-name">${escapeHtml(name)}</span>
              <span class="chase-wins">胜${g.frames[i] ?? 0}</span>
            </div>
            <div class="chase-bot">
              <span class="chase-score ${scoreCls}">${formatSigned(score)}</span>
              ${deltaHtml}
            </div>
          </div>
        `);
      }

      const chaseHeader = g.playerCount === 3 ? `三人追分 · ${spec.nameZh}` : `追分 · ${spec.nameZh}`;
      this.setHtml(scorebugEl, `
        <div class="chase-head">
          <span>${chaseHeader}</span>
          <span>第 ${g.frameNo}/${st.bestOf} 局</span>
        </div>
        <div class="chase-players">${cards.join('')}</div>
      `);

      const lowest = ballsOn(g)[0] ?? -1;
      const ballIcons: string[] = [];
      for (let b = 1; b <= cfg.objectCount; b++) {
        const cls: string[] = [];
        if (!g.on[b]) cls.push('potted');
        if (b === lowest) cls.push('target');
        if (b === cfg.moneyBall) cls.push('money');
        ballIcons.push(renderMiniBall(spec, b, cls.join(' ')));
      }
      const consec = g.consecFouls[g.turn] ?? 0;
      const foulTag = consec > 0 ? `<span class="foul-warn">连犯 ${consec}/3</span>` : '';
      const hideChasePayout = st.mode === 'exam' || st.mode === 'ghost' || st.mode === 'daily';
      this.setHtml(this.q('[data-role="substrip"]'), `
        ${modeCtxHtml}
        <span>目标 <strong>${lowest > 0 ? `${lowest}号球` : '本盘结束'}</strong></span>
        <span class="ball-strip">${ballIcons.join('')}</span>
        ${hideChasePayout ? '' : `<span class="payout-tag">普胜${cfg.winPts} · 小金${cfg.smallGoldPts} · 大金${cfg.bigGoldPts} · 犯规${cfg.foulPts}</span>`}
        ${foulTag}
        ${netTag}
      `);
    }

    const isChallengeMode = st.mode === 'exam' || st.mode === 'ghost' || st.mode === 'daily';
    const extraBtns = [
      st.canReplay ? `<button class="chip" data-act="replay">${touchUi ? '回放' : '回放 [R]'}</button>` : '',
      st.mode === 'practice'
        ? `<button class="chip" data-act="undo" ${st.canUndo ? '' : 'disabled'}>${touchUi ? '撤销' : '撤销 [Z]'}</button>`
        : '',
      st.mode === 'practice' ? `<button class="chip" data-act="rerack">重摆</button>` : '',
      isChallengeMode ? `<button class="chip" data-act="retry-challenge">重开挑战</button>` : '',
    ].filter(Boolean);
    this.setHtml(this.q('[data-role="toolbar"]'), `
      <div class="hud-row">
        <button class="chip ${st.cameraMode === 'walk' ? 'active' : ''}" data-stance="walk">${touchUi ? '环视' : '环视 [1]'}</button>
        <button class="chip ${st.cameraMode === 'down' ? 'active' : ''}" data-stance="down">${touchUi ? '瞄准' : '瞄准 [2]'}</button>
        <button class="chip ${st.cameraMode === 'overhead' ? 'active' : ''}" data-stance="overhead">${touchUi ? '俯视' : '俯视 [Tab]'}</button>
      </div>
      ${extraBtns.length > 0 ? `<div class="hud-row">${extraBtns.join('')}</div>` : ''}
    `);

    const bridgeMeta = getHandAccessory(st.settings.bridgeAccessory);
    const cueMeta = getCueStyle(st.settings.cueStyle);
    const postureMeta = getBridgePostureMeta(st.bridgePosture);
    const restModeHint =
      st.restPreference === 'auto' ? '' : st.restPreference === 'rest' ? ' · 锁架杆' : ' · 锁徒手';
    const postureChip =
      st.phase.kind === 'aim'
        ? `<button class="chip ${st.usingRest ? 'active' : ''}" data-act="cycle-rest" title="切换自动/架杆器/徒手 [G]">${postureMeta.label}${restModeHint}${touchUi ? '' : ' [G]'}</button>`
        : '';
    this.setHtml(this.q('[data-role="topright"]'), `
      <div class="hud-row">
        ${postureChip}
        <button class="chip" data-act="pause">${touchUi ? '设置' : '设置 [Esc]'}</button>
      </div>
      <div class="hud-row hide-narrow">
        <button class="chip" data-act="cycle-bridge" title="切换已解锁手架装饰 [H]">手架: ${bridgeMeta.shortLabel}${touchUi ? '' : ' [H]'}</button>
        <button class="chip" data-act="cycle-cue" title="切换已解锁球杆外观 [B]">球杆: ${cueMeta.shortLabel}${touchUi ? '' : ' [B]'}</button>
      </div>
    `);

    const powerWrap = this.q('[data-role="power"]');
    const showPower = st.phase.kind === 'aim' && (st.phase.stance === 'down' || st.phase.stance === 'overhead');
    powerWrap.classList.toggle('hidden', !showPower);
    powerWrap.classList.toggle('active', st.drawing);
    const maxCueSpeed = st.maxCueSpeed || spec.table.maxCueSpeed;
    const pct = st.drawing ? Math.min(100, Math.max(0, (st.power / maxCueSpeed) * 100)) : 0;
    const cancelZone = st.drawing && this.powerDragging && this.powerFrac <= 0.06;
    powerWrap.classList.toggle('cancel', cancelZone);
    this.q('[data-role="power-label"]').textContent = cancelZone ? '松开取消' : st.drawing ? '松开出杆' : '下拉出杆';
    this.q('[data-role="power-fill"]').style.height = `${pct.toFixed(1)}%`;
    this.q('[data-role="power-knob"]').style.top = `${pct.toFixed(1)}%`;
    this.q('[data-role="power-val"]').textContent = st.drawing ? `${st.power.toFixed(1)}m/s` : '拉杆';

    const spinWrap = this.q('[data-role="spin"]');
    spinWrap.classList.toggle('hidden', st.phase.kind !== 'aim');
    spinWrap.classList.toggle('expanded', this.spinExpanded);
    const dot = this.q('[data-role="spin-dot"]');
    const fabDot = this.q('[data-role="spin-fab-dot"]');
    const sx = `${(50 + (st.aimOa / 1) * 42).toFixed(1)}%`;
    const sy = `${(50 - (st.aimOb / 1) * 42).toFixed(1)}%`;
    dot.style.left = sx;
    dot.style.top = sy;
    dot.classList.toggle('warn', st.aimMiscue);
    fabDot.style.left = sx;
    fabDot.style.top = sy;
    fabDot.classList.toggle('warn', st.aimMiscue);
    const deg = Math.round((st.aimEl * 180) / Math.PI);
    this.q('[data-role="elev-val"]').textContent = `仰角 ${deg}°`;
    this.q('[data-role="spin-fab-elev"]').textContent = `${deg}°`;

    const nomBar = this.q('[data-role="nombar"]');
    const isSnooker = g.variant === 'snooker';
    const needColourNom = isSnooker && st.phase.kind === 'aim' && g.phase === 'reds' && g.onColour;
    const needFreeNom = isSnooker && st.phase.kind === 'aim' && g.freeBall;
    if (needColourNom || needFreeNom) {
      nomBar.classList.remove('hidden');
      const balls: number[] = [];
      for (let c = YELLOW; c <= BLACK; c++) if (g.on[c]) balls.push(c);
      this.setHtml(nomBar, `
        <span class="nom-label">${needFreeNom ? '自由球指定' : '指定彩球'}</span>
        ${balls
          .map(
            (b) =>
              `<button class="nom-btn ${st.nominated === b ? 'active' : ''}" data-nom="${b}">
                <i class="ball-dot" style="background:${hexCss(BALL_COLOR[b])}"></i>${BALL_LABEL_ZH[b]}
              </button>`,
          )
          .join('')}
      `);
    } else {
      nomBar.classList.add('hidden');
      this.setHtml(nomBar, '');
    }

    const hint = this.q('[data-role="hintbar"]');
    if (st.phase.kind === 'place') {
      const zone = g.inHandZone ?? (spec.table.marking === 'baulkD' ? 'd' : 'kitchen');
      if (touchUi) {
        this.setHtml(hint, `
          <span>拖动球台预览摆位</span>
          <button class="mini-btn btn-primary" data-act="confirm-place" ${st.phase.valid ? '' : 'disabled'}>确认摆球</button>
          <button class="mini-btn" data-act="auto-place">${zone === 'anywhere' ? '智能摆球' : '标准开球位'}</button>
        `);
      } else if (zone === 'd') {
        this.setHtml(hint, `
          <span>移动鼠标在 D 区摆放母球 · 左键确认 · <span class="kbd">Tab</span> 俯视精摆</span>
          <button class="mini-btn" data-act="auto-place">标准开球位 [Enter]</button>
        `);
      } else if (zone === 'kitchen') {
        this.setHtml(hint, `
          <span>移动鼠标在开球线后摆放母球 · 左键确认 · <span class="kbd">Tab</span> 俯视精摆</span>
          <button class="mini-btn" data-act="auto-place">标准开球位 [Enter]</button>
        `);
      } else {
        this.setHtml(hint, `
          <span>自由球权：移动鼠标在台面任意位置摆放母球 · 左键确认</span>
          <button class="mini-btn" data-act="auto-place">智能摆球 [Enter]</button>
        `);
      }
    } else if (st.phase.kind === 'aim') {
      if (touchUi) {
        if (st.drawing) {
          this.setHtml(hint, `
            <span>下拉蓄力 · 松开出杆</span>
            <button class="mini-btn btn-danger-mini" data-act="cancel-stroke">取消</button>
          `);
        } else if (st.phase.stance === 'down') {
          this.setHtml(hint, `
            <button class="mini-btn" data-act="nudge-left" aria-label="向左微调">◂</button>
            <button class="mini-btn ${st.fineAim ? 'active' : ''}" data-act="fine-aim">精调</button>
            <button class="mini-btn ${st.sightFocus ? 'active' : ''}" data-act="sight-focus">聚焦</button>
            <button class="mini-btn" data-act="feather">试杆</button>
            <button class="mini-btn" data-act="nudge-right" aria-label="向右微调">▸</button>
          `);
        } else if (st.phase.stance === 'overhead') {
          this.setHtml(hint, `
            <button class="mini-btn" data-act="nudge-left" aria-label="向左微调">◂</button>
            <button class="mini-btn ${st.fineAim ? 'active' : ''}" data-act="fine-aim">精调</button>
            <span>点击球台瞄准</span>
            <button class="mini-btn" data-act="nudge-right" aria-label="向右微调">▸</button>
          `);
        } else {
          this.setHtml(hint, `
            <span>单指环视 · 双指走动</span>
            <button class="mini-btn btn-primary" data-stance="down">伏身瞄准</button>
          `);
        }
      } else if (st.phase.stance === 'down') {
        this.setHtml(hint, st.drawing
          ? `<span>向下拉动调力度 · 松开即出杆 · 推回顶部或 <span class="kbd">右键</span> / <span class="kbd">Esc</span> 取消</span>`
          : `<button class="mini-btn" data-act="nudge-left">◂ 微调</button>
             <button class="mini-btn ${st.sightFocus ? 'active' : ''}" data-act="sight-focus" title="贴杆聚焦 [F]">贴杆聚焦 [F]</button>
             <button class="mini-btn" data-act="feather" title="预演试杆 [C]">试杆 [C]</button>
             <span>左键拖瞄准/抬视线 (<span class="kbd">Shift</span> 精调) · 右键侧看袋口 · 左侧拉杆或 <span class="kbd">Space</span> 出杆</span>
             <button class="mini-btn" data-act="nudge-right">微调 ▸</button>`);
      } else if (st.phase.stance === 'walk') {
        this.setHtml(hint, `<span><span class="kbd">WASD</span> 走动 · 拖拽环视 · 点击母球或按 <span class="kbd">Space</span> / <span class="kbd">2</span> 伏身瞄准</span>`);
      } else {
        this.setHtml(hint, `
          <button class="mini-btn" data-act="nudge-left">◂ 微调</button>
          <span>俯视直接点击/拖动球台瞄准 · 左侧拉杆或 <span class="kbd">Space</span> 出杆 · <span class="kbd">Tab</span> 回伏身</span>
          <button class="mini-btn" data-act="nudge-right">微调 ▸</button>
        `);
      }
    } else if (st.phase.kind === 'stroke') {
      if (touchUi) {
        this.setHtml(hint, st.phase.replay
          ? `<span>精彩回放中 · 点左上角切换俯视</span>`
          : `<span>球体运行中 · 点左上角切换俯视</span>`);
      } else {
        this.setHtml(hint, st.phase.replay
          ? `<span>精彩回放中 · <span class="kbd">Tab</span> 切换俯视</span>`
          : `<span>球体运行中 · <span class="kbd">Tab</span> 切换俯视视角</span>`);
      }
    } else if (st.phase.kind === 'wait') {
      if (touchUi) {
        this.setHtml(hint, st.phase.aiThinking
          ? `<span>对手正在观察球台与瞄准...</span>`
          : `<span>等待对手击球 · 单指环视 / 双指走动</span>`);
      } else {
        this.setHtml(hint, st.phase.aiThinking
          ? `<span>对手正在观察球台与瞄准...</span>`
          : `<span>等待对手击球 · <span class="kbd">WASD</span> 自由观看</span>`);
      }
    } else {
      this.setHtml(hint, '');
    }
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
          <button class="btn btn-primary" data-decide="play">自己从此处击球</button>
          ${canPutBack ? `<button class="btn" data-decide="putBack">让对手从此处续打 (Put Back)</button>` : ''}
          ${missed ? `<button class="btn" data-decide="replace">球形复位让对手重打 (Replace)</button>` : ''}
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
    const matchSummaryHtml = matchOver ? renderMatchSummaryHtml(st.lastMatchSummary) : '';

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
            <button class="btn btn-primary" data-act="retry-challenge">重新考级</button>
            <button class="btn" data-act="open-hub" data-hub="trophies">查看荣誉与考级</button>
            <button class="btn" data-act="leave-menu">返回主菜单</button>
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
            <button class="btn btn-primary" data-act="retry-challenge">再次挑战</button>
            <button class="btn" data-act="open-hub" data-hub="trophies">查看荣誉档案</button>
            <button class="btn" data-act="leave-menu">返回主菜单</button>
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
                ? `<button class="btn btn-primary" data-act="retry-challenge">再战幽灵 (Rematch)</button>`
                : `<button class="btn btn-primary" data-act="next-frame">继续下一盘 (Next Rack)</button>`
            }
            ${st.canReplay ? `<button class="btn" data-act="replay">回放上一杆</button>` : ''}
            <button class="btn" data-act="leave-menu">返回主菜单</button>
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
                ? `<button class="btn btn-primary" data-act="advance-tour">晋级下一轮 (${nextRoundLabel})</button>`
                : `<button class="btn btn-primary" data-act="retry-challenge">重新报名该赛事</button>`
            }
            <button class="btn" data-act="open-hub" data-hub="trophies">查看荣誉室</button>
            ${st.canReplay ? `<button class="btn" data-act="replay">回放决胜一杆</button>` : ''}
            <button class="btn" data-act="leave-menu">返回主菜单</button>
          </div>
        </div>
      `);
      return;
    }

    const winnerName = st.players[st.phase.winner]?.name || `Player ${st.phase.winner + 1}`;
    const matchWinnerName = matchOver
      ? st.players[st.phase.matchWinner]?.name || `Player ${st.phase.matchWinner + 1}`
      : winnerName;
    const myReady = st.mode === 'online' && Boolean(st.players[st.seat]?.ready);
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

      this.setHtml(this.overEl, `
        <div class="modal-card" style="text-align:center">
          <div class="brand-eyebrow">${matchOver ? `MATCH COMPLETE · ${spec.nameZh}结算` : `RACK ${g.frameNo}/${st.bestOf} · ${kindLabel}`}</div>
          <h2>${escapeHtml(matchOver ? matchWinnerName : winnerName)} ${matchOver ? '总分夺冠' : `获胜 (${kindLabel})`}</h2>
          <div class="chase-summary">${rows.join('')}</div>
          ${matchSummaryHtml}
          ${st.mode === 'online' ? `<p class="modal-desc" style="margin-bottom:12px;">联机准备进度：已准备 ${readyCount}/${st.playerCount}</p>` : ''}
          <div class="modal-actions">
            <button class="btn btn-primary" data-act="next-frame" ${myReady ? 'disabled' : ''}>
              ${myReady ? readyLabel : matchOver ? '再来一场 (Rematch)' : '开始下一盘 (Next Rack)'}
            </button>
            ${matchOver ? `<button class="btn" data-act="open-hub" data-hub="leaderboard">查看排行榜</button>` : ''}
            ${st.canReplay ? `<button class="btn" data-act="replay">回放决胜一杆</button>` : ''}
            <button class="btn" data-act="leave-menu">返回主菜单</button>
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
        ${matchSummaryHtml}
        <div class="modal-actions">
          <button class="btn btn-primary" data-act="next-frame" ${myReady ? 'disabled' : ''}>
            ${myReady ? readyLabel : matchOver ? '再来一场 (Rematch)' : '开始下一局 (Next Frame)'}
          </button>
          ${matchOver ? `<button class="btn" data-act="open-hub" data-hub="leaderboard">查看排行榜</button>` : ''}
          ${st.canReplay ? `<button class="btn" data-act="replay">回放决胜一杆</button>` : ''}
          <button class="btn" data-act="leave-menu">返回主菜单</button>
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
    const unlockSig = [
      st.unlocks.cues.map((c) => (c.unlocked ? '1' : '0')).join(''),
      st.unlocks.gestures.map((g) => (g.unlocked ? '1' : '0')).join(''),
      st.unlocks.accessories.map((a) => (a.unlocked ? '1' : '0')).join(''),
      st.unlocks.cloths.map((c) => (c.unlocked ? '1' : '0')).join(''),
    ].join(':');
    const pauseKey = [
      st.paused ? '1' : '0',
      s.quality,
      s.cueStyle,
      s.clothStyle,
      s.handGesture,
      s.bridgeAccessory,
      s.ambience ? '1' : '0',
      st.mode,
      st.game?.phase === 'over' ? '1' : '0',
      touchUi ? '1' : '0',
      unlockSig,
    ].join('|');

    if (pauseKey !== this.lastPauseKey || this.pauseEl.childElementCount === 0) {
      this.lastPauseKey = pauseKey;
      const cueStatusMap = new Map(st.unlocks.cues.map((c) => [c.id, c]));
      const gestureStatusMap = new Map(st.unlocks.gestures.map((g) => [g.id, g]));
      const accStatusMap = new Map(st.unlocks.accessories.map((a) => [a.id, a]));
      const clothStatusMap = new Map(st.unlocks.cloths.map((c) => [c.id, c]));

      const controlsHtml = touchUi
        ? `
          <span><span class="kbd">单指拖拽</span></span><span>伏身瞄准与调视线；俯视点击或拖动球台瞄准</span>
          <span><span class="kbd">双指捏合 / 拖动</span></span><span>缩放镜头与侧看袋口；环视模式双指走动</span>
          <span><span class="kbd">左侧拉杆</span></span><span>下拉蓄力松开出杆，推回顶部或点取消</span>
          <span><span class="kbd">右下角白球</span></span><span>展开调整击球点加塞与球杆仰角</span>
          <span><span class="kbd">精调 / 聚焦</span></span><span>慢速精调瞄准或贴杆收窄视野，长按微调</span>
          <span><span class="kbd">拖动摆球</span></span><span>自由球时拖动预览，点「确认摆球」落位</span>
        `
        : `
          <span><span class="kbd">左键拖拽 / A D</span></span><span>水平瞄准，上下调视线高度 (按住 Shift 精调)</span>
          <span><span class="kbd">右键拖拽</span></span><span>围绕母球侧身观察袋口，松开回正</span>
          <span><span class="kbd">左侧拉杆 / Space</span></span><span>下拉蓄力松开出杆，推回顶部或 Esc 取消</span>
          <span><span class="kbd">F / C / G</span></span><span>贴杆聚焦 / 预演试杆 / 切换手架与架杆器</span>
          <span><span class="kbd">H / B</span></span><span>切换已解锁手架装饰 / 已解锁球杆</span>
          <span><span class="kbd">I J K L / Q E</span></span><span>调节加塞高低杆 (X 归中) / 抬降球杆仰角</span>
          <span><span class="kbd">1 / 2 / Tab / R</span></span><span>环视 / 瞄准 / 俯视全局 / 回放上一杆</span>
        `;

      const cuePills = CUE_STYLES.map((item) => {
        const status = cueStatusMap.get(item.id);
        const locked = !status?.unlocked;
        const tip = locked && status ? `未解锁: ${status.description} (${status.current}/${status.target})` : item.label;
        return `<button class="mini-btn ${s.cueStyle === item.id ? 'btn-primary' : ''} ${locked ? 'locked' : ''}" data-cue="${item.id}" title="${escapeAttr(tip)}">${locked ? '<i class="lock-icon"></i>' : ''}${item.shortLabel}</button>`;
      }).join('');

      const clothPills = CLOTH_STYLE_IDS.map((id) => {
        const item = getClothStyle(id);
        const status = clothStatusMap.get(id);
        const locked = !status?.unlocked;
        const tip = locked && status ? `未解锁: ${status.description}` : item.label;
        return `<button class="mini-btn ${s.clothStyle === id ? 'btn-primary' : ''} ${locked ? 'locked' : ''}" data-cloth="${id}" title="${escapeAttr(tip)}">${locked ? '<i class="lock-icon"></i>' : ''}${item.shortLabel}</button>`;
      }).join('');

      const gesturePills = HAND_GESTURES.map((item) => {
        const status = gestureStatusMap.get(item.id);
        const locked = !status?.unlocked;
        const tip = locked && status ? `未解锁: ${status.description} (${status.current}/${status.target})` : item.label;
        return `<button class="mini-btn ${s.handGesture === item.id ? 'btn-primary' : ''} ${locked ? 'locked' : ''}" data-gesture="${item.id}" title="${escapeAttr(tip)}">${locked ? '<i class="lock-icon"></i>' : ''}${item.shortLabel}</button>`;
      }).join('');

      const accPills = HAND_ACCESSORIES.map((item) => {
        const status = accStatusMap.get(item.id);
        const locked = !status?.unlocked;
        const tip = locked && status ? `未解锁: ${status.description} (${status.current}/${status.target})` : item.label;
        return `<button class="mini-btn ${s.bridgeAccessory === item.id ? 'btn-primary' : ''} ${locked ? 'locked' : ''}" data-bridge="${item.id}" title="${escapeAttr(tip)}">${locked ? '<i class="lock-icon"></i>' : ''}${item.shortLabel}</button>`;
      }).join('');

      const canConcede = (st.mode === 'ai' || st.mode === 'online' || st.mode === 'tour') && st.game?.phase !== 'over';
      const isChallengeMode = st.mode === 'exam' || st.mode === 'ghost' || st.mode === 'daily';

      this.pauseEl.innerHTML = `
        <div class="modal-card">
          <h2>设置与菜单</h2>
          <div class="setting-row">
            <span>画质预设</span>
            <div class="pill-row quality-pills">
              ${(['low', 'medium', 'high', 'ultra'] as QualityName[])
                .map(
                  (q) =>
                    `<button class="mini-btn ${s.quality === q ? 'btn-primary' : ''}" data-q="${q}">${QUALITY_LABEL_ZH[q]}</button>`,
                )
                .join('')}
            </div>
          </div>
          <div class="setting-row">
            <span>球杆外观</span>
            <div class="pill-row loadout-pills">${cuePills}</div>
          </div>
          <div class="setting-row">
            <span>台呢主题</span>
            <div class="pill-row loadout-pills">${clothPills}</div>
          </div>
          <div class="setting-row">
            <span>架杆手势</span>
            <div class="pill-row loadout-pills">${gesturePills}</div>
          </div>
          <div class="setting-row">
            <span>手架装饰</span>
            <div class="pill-row bridge-pills">${accPills}</div>
          </div>
          <div class="setting-row">
            <span>主音量 (<span data-role="vol-val">${Math.round(s.volume * 100)}</span>%)</span>
            <input type="range" min="0" max="100" value="${Math.round(s.volume * 100)}" data-range="volume" />
          </div>
          <div class="setting-row">
            <span>球厅环境音</span>
            <button class="mini-btn" data-act="toggle-ambience">${s.ambience ? '已开启' : '已关闭'}</button>
          </div>
          <div class="setting-row">
            <span>${touchUi ? '触控灵敏度' : '鼠标灵敏度'} (<span data-role="sens-val">${s.sensitivity.toFixed(1)}</span>x)</span>
            <input type="range" min="4" max="20" value="${Math.round(s.sensitivity * 10)}" data-range="sens" />
          </div>
          <div class="controls-grid">${controlsHtml}</div>
          <div class="modal-actions">
            <button class="btn btn-primary" data-act="pause">继续游戏</button>
            <button class="btn" data-act="open-hub" data-hub="armory">球杆包 / 成就 / 荣誉 / 排行</button>
            ${isChallengeMode ? `<button class="btn" data-act="retry-challenge">重开当前挑战</button>` : ''}
            ${canConcede ? `<button class="btn btn-danger" data-act="concede">认输本局 (Concede)</button>` : ''}
            <button class="btn" data-act="leave-menu">返回主菜单</button>
          </div>
        </div>
      `;
    }

    const volVal = Math.round(s.volume * 100);
    const volLabel = this.pauseEl.querySelector<HTMLElement>('[data-role="vol-val"]');
    if (volLabel) volLabel.textContent = String(volVal);
    const volInput = this.pauseEl.querySelector<HTMLInputElement>('input[data-range="volume"]');
    if (volInput && document.activeElement !== volInput) {
      volInput.value = String(volVal);
    }

    const sensLabel = this.pauseEl.querySelector<HTMLElement>('[data-role="sens-val"]');
    if (sensLabel) sensLabel.textContent = s.sensitivity.toFixed(1);
    const sensInput = this.pauseEl.querySelector<HTMLInputElement>('input[data-range="sens"]');
    if (sensInput && document.activeElement !== sensInput) {
      sensInput.value = String(Math.round(s.sensitivity * 10));
    }
  }

  private renderHubModal(st: HudState): void {
    if (this.hubTab === null) {
      this.lastRenderedHubTab = null;
      this.hubEl.classList.add('hidden');
      this.setHtml(this.hubEl, '');
      return;
    }

    this.hubEl.classList.remove('hidden');
    if (!this.hubEl.querySelector('.hub-card')) {
      this.htmlCache.delete(this.hubEl);
      this.setHtml(this.hubEl, HUB_SHELL_HTML);
    }

    const userSlot = this.hubEl.querySelector<HTMLElement>('[data-role="hub-user-slot"]');
    const ecoSlot = this.hubEl.querySelector<HTMLElement>('[data-role="hub-economy-slot"]');
    const tabsEl = this.hubEl.querySelector<HTMLElement>('[data-role="hub-tabs"]');
    const bodyEl = this.hubEl.querySelector<HTMLElement>('[data-role="hub-body"]');
    if (!userSlot || !ecoSlot || !tabsEl || !bodyEl) return;

    const user = st.user;
    const unlocks = st.unlocks;

    const userPillHtml = user
      ? `<div class="hub-user-badge">
           <span class="hub-user-name">${escapeHtml(user.username)}</span>
           <span class="hub-user-rating">积分 ${user.stats.rating}</span>
         </div>`
      : `<div class="hub-user-badge guest">
           <span>游客预览</span>
           ${st.screen === 'menu' ? '<button class="mini-btn btn-primary" data-act="jump-login">去登录</button>' : ''}
         </div>`;

    const ecoStripHtml = user
      ? `<div class="hub-eco-left">
           <span>筹码 <strong>${user.economy.chips}</strong></span>
           <span>奖金积分 <strong>${user.economy.orderOfMerit}</strong></span>
           <span>巧粉 <strong>${user.economy.chalkCondition}%</strong></span>
           <span>皮头 <strong>${user.economy.tipHealth}%</strong></span>
         </div>
         <div class="hub-eco-actions">
           <button class="mini-btn" data-act="refill-chalk">补充巧粉 -${CHALK_REFILL_COST}</button>
           <button class="mini-btn" data-act="reshape-tip">修整皮头 -${TIP_RESHAPE_COST}</button>
           ${
             user.economy.chips < FREE_CLUB_STIPEND_FLOOR
               ? `<button class="mini-btn btn-primary" data-act="claim-stipend">领免费补贴</button>`
               : ''
           }
         </div>`
      : `<div class="hub-eco-left"><span class="guest-eco-hint">登录账号即可管理 8 槽位球杆包、使用筹码购置装备并永久陈列 3D 球厅荣誉。</span></div>`;

    const tabsHtml = `
      <button class="hub-tab ${this.hubTab === 'armory' ? 'active' : ''}" data-hub-tab="armory">球杆包与球厅</button>
      <button class="hub-tab ${this.hubTab === 'achievements' ? 'active' : ''}" data-hub-tab="achievements">成就殿堂 (${unlocks.unlockedAchievementCount}/${unlocks.totalAchievementCount})</button>
      <button class="hub-tab ${this.hubTab === 'trophies' ? 'active' : ''}" data-hub-tab="trophies">荣誉室与考级</button>
      <button class="hub-tab ${this.hubTab === 'leaderboard' ? 'active' : ''}" data-hub-tab="leaderboard">对战排行榜</button>
    `;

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

    this.setHtml(userSlot, userPillHtml);
    this.setHtml(ecoSlot, ecoStripHtml);
    this.setHtml(tabsEl, tabsHtml);

    const tabChanged = this.lastRenderedHubTab !== this.hubTab;
    const bodyChanged = this.htmlCache.get(bodyEl) !== bodyHtml;
    const prevScrollTop = !tabChanged && bodyChanged ? bodyEl.scrollTop : 0;
    this.setHtml(bodyEl, bodyHtml);
    if (tabChanged) {
      bodyEl.scrollTop = 0;
    } else if (bodyChanged) {
      bodyEl.scrollTop = prevScrollTop;
    }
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
    if (unlocked) return `<button class="mini-btn btn-primary" ${equipAttr}>装备</button>`;
    const buyBtn =
      status?.shopKey && status.shopPrice !== undefined
        ? `<button class="mini-btn shop-buy-btn ${loggedIn && chips >= status.shopPrice ? 'can-afford' : ''}" data-buy-item="${status.shopKey}">购买 (${status.shopPrice} 筹码)</button>`
        : `<button class="mini-btn locked-btn" ${equipAttr}><i class="lock-icon"></i>未解锁</button>`;
    return buyBtn;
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

      return `
        <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
          <div class="cue-preview" aria-hidden="true">
            <span class="cue-preview-body" style="background:${cue.visual.previewGradient}"></span>
            <span class="cue-preview-ferrule" style="background:${cue.visual.ferruleHex}"></span>
            <span class="cue-preview-tip" style="background:${cue.visual.chalkHex}"></span>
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

    const countUnlocked = (arr: readonly { unlocked: boolean }[]) => arr.filter((x) => x.unlocked).length;

    return `
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>主战球杆 (Playing Cue)</h3>
          <span>已解锁 ${countUnlocked(unlocks.cues)} / ${CUE_STYLES.length}</span>
        </div>
        <div class="armory-grid">${cueCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>冲球杆 (Break Cue · 开放球包生效)</h3>
          <span>已解锁 ${countUnlocked(unlocks.breakCues)} / ${BREAK_CUE_IDS.length}</span>
        </div>
        <div class="armory-grid">${breakCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>球杆皮头 (Cue Tip · 物理微调)</h3>
          <span>已解锁 ${countUnlocked(unlocks.tips)} / ${CUE_TIP_IDS.length}</span>
        </div>
        <div class="armory-grid">${tipCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>巧克品牌 (Chalk · 3D台边与粉尘实时变色)</h3>
          <span>已解锁 ${countUnlocked(unlocks.chalks)} / ${CHALK_BRAND_IDS.length}</span>
        </div>
        <div class="armory-grid">${chalkCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>架杆器外观 (Rest Style)</h3>
          <span>已解锁 ${countUnlocked(unlocks.rests)} / ${REST_STYLE_IDS.length}</span>
        </div>
        <div class="armory-grid">${restCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>球厅台呢主题 (Cloth Theme)</h3>
          <span>已解锁 ${countUnlocked(unlocks.cloths)} / ${CLOTH_STYLE_IDS.length}</span>
        </div>
        <div class="armory-grid">${clothCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>架杆手势</h3>
          <span>已解锁 ${countUnlocked(unlocks.gestures)} / ${HAND_GESTURES.length}</span>
        </div>
        <div class="armory-grid">${gestureCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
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
      : '<div class="career-strip guest-note">登录账号后，正式对战、考级、幽灵赛与每日残局成绩将永久累计并解锁阶梯成就与筹码奖励。</div>';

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
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>巡回赛冠军奖杯墙</h3>
          <span>已获 ${trophiesEarned.size} / ${TROPHY_IDS.length} · 奖金积分 ${eco?.orderOfMerit ?? 0}</span>
        </div>
        <div class="trophy-grid">${trophyCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
          <h3>PAT / BU 考级认证档案</h3>
          <span>6 项认证</span>
        </div>
        <div class="trophy-exam-grid">${examCards}</div>
      </div>
      <div class="hub-section">
        <div class="hub-section-head">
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
        <div class="lb-scopes">
          <button class="mini-btn ${scope === 'all' ? 'btn-primary' : ''}" data-lb-scope="all">综合榜</button>
          <button class="mini-btn ${scope === 'online' ? 'btn-primary' : ''}" data-lb-scope="online">联机榜</button>
          <button class="mini-btn ${scope === 'ai' ? 'btn-primary' : ''}" data-lb-scope="ai">人机榜</button>
        </div>
        <div class="lb-toolbar-right">
          ${data ? `<span class="lb-total">共 ${data.totalPlayers} 位上榜球手</span>` : ''}
          <button class="mini-btn" data-act="refresh-lb" ${this.leaderboardLoading ? 'disabled' : ''}>${this.leaderboardLoading ? '加载中' : '刷新'}</button>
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
      return `${toolbarHtml}<div class="lb-empty lb-loading">正在读取最新排行榜...</div>`;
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
    const pad = this.q('[data-role="spin-pad"]');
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
    const bar = this.q('[data-role="power"]');
    const track = this.q('[data-role="power-track"]');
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

  private copyTextWithFallback(text: string, code: string): void {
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
        () => this.showToast(`邀请链接已复制 (${code})`),
        () => {
          const ok = fallbackCopy();
          this.showToast(ok ? `邀请链接已复制 (${code})` : `复制失败，请手动分享房间码 ${code}`, 2800);
        },
      );
      return;
    }
    const ok = fallbackCopy();
    this.showToast(ok ? `邀请链接已复制 (${code})` : `复制失败，请手动分享房间码 ${code}`, 2800);
  }

  private bindGlobalClicks(): void {
    const repeatableActs = new Set(['nudge-left', 'nudge-right', 'el-up', 'el-down']);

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
      if (target?.dataset.input === 'login-username' && ev.key === 'Enter') {
        ev.preventDefault();
        void this.submitLogin(this.loginDraft);
      }
    });

    this.root.addEventListener('input', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (!target) return;
      if (target.dataset.input === 'login-username') {
        this.loginDraft = target.value;
        if (this.loginError) {
          this.loginError = '';
          const errEl = this.menuEl.querySelector<HTMLElement>('[data-role="login-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
        }
      } else if (target.dataset.input === 'name') {
        this.playerName = target.value;
        try {
          localStorage.setItem('snooker_player_name', this.playerName);
        } catch {
          return;
        }
      } else if (target.dataset.input === 'code') {
        this.joinCode = target.value.toUpperCase();
        target.value = this.joinCode;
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

      if (btn.dataset.preset) {
        const preset = MENU_PRESETS.find((p) => p.id === btn.dataset.preset);
        if (preset) {
          const spec = getVariant(preset.variant);
          this.selectedVariant = preset.variant;
          if (preset.players !== null) {
            this.selectedPlayers = preset.players;
          } else if (!spec.supportedPlayers.includes(this.selectedPlayers)) {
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
      if (btn.dataset.hubTab) {
        const tab = btn.dataset.hubTab;
        if (tab === 'armory' || tab === 'achievements' || tab === 'trophies' || tab === 'leaderboard') {
          this.openHub(tab);
        }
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
        this.actions.onSetStance(btn.dataset.stance as Stance);
        return;
      }
      if (btn.dataset.nom) {
        this.actions.onNominate(Number(btn.dataset.nom));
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

      switch (btn.dataset.act) {
        case 'login':
          void this.submitLogin(this.loginDraft);
          break;
        case 'quick-login':
          if (btn.dataset.username) {
            void this.submitLogin(btn.dataset.username);
          }
          break;
        case 'logout':
          this.loginDraft = '';
          this.loginError = '';
          this.actions.onLogout();
          break;
        case 'open-hub': {
          const target = btn.dataset.hub;
          const tab: HubTab =
            target === 'achievements' || target === 'trophies' || target === 'leaderboard'
              ? target
              : 'armory';
          this.openHub(tab);
          break;
        }
        case 'close-hub':
          this.closeHub();
          break;
        case 'jump-login': {
          this.closeHub();
          const input = this.menuEl.querySelector<HTMLInputElement>('input[data-input="login-username"]');
          input?.focus();
          break;
        }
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
            this.playerName.trim() || 'Player 1',
            this.selectedBestOf,
            this.selectedDiff,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
          );
          break;
        case 'start-practice':
          this.actions.onStartPractice(
            this.playerName.trim() || 'Player 1',
            this.selectedDrill,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
          );
          break;
        case 'create-online':
          this.actions.onCreateOnline(
            this.playerName.trim() || 'Player 1',
            this.selectedBestOf,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
            this.onlineHandicap && this.selectedPlayers === 2,
          );
          break;
        case 'join-online': {
          const code = this.joinCode.trim().toUpperCase();
          if (code.length !== 5) {
            this.showToast('请输入 5 位房间码');
            return;
          }
          this.actions.onJoinOnline(this.playerName.trim() || 'Player 1', code);
          break;
        }
        case 'rejoin':
        case 'rejoin-online':
          this.actions.onRejoinOnline();
          break;
        case 'copy-invite': {
          const code = this.lobbyEl.querySelector('.room-code')?.textContent?.trim() ?? '';
          const url = `${location.origin}${location.pathname}?room=${code}`;
          this.copyTextWithFallback(url, code);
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
          this.q('[data-role="spin"]').classList.toggle('expanded', this.spinExpanded);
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
        case 'cycle-rest':
          this.actions.onCycleRestPreference();
          break;
        case 'cycle-bridge':
          this.actions.onCycleBridgeAccessory();
          break;
        case 'cycle-cue':
          this.actions.onCycleCueStyle();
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

  private currentAmbience = true;

  syncSettingsMirror(s: Settings): void {
    this.currentAmbience = s.ambience;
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
    if (nominated > 0) return { label: `自由球 (${BALL_LABEL_ZH[nominated] ?? '红球'})`, color: hexCss(BALL_COLOR[nominated]) };
    return { label: '自由球 (任意球)', color: '#ecd28e' };
  }
  if (g.phase === 'reds' && !g.onColour) return { label: '红球 (1)', color: hexCss(BALL_COLOR[1]) };
  if (g.phase === 'reds' && g.onColour) {
    if (nominated >= YELLOW && nominated <= BLACK) {
      return { label: `${BALL_LABEL_ZH[nominated]}`, color: hexCss(BALL_COLOR[nominated]) };
    }
    return { label: '任意彩球', color: '#ecd28e' };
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
