import * as THREE from 'three';

import { EMOTE_COOLDOWN_MS, getEmoteDef, isEmoteId, poseToSeatPresence } from '../../shared/avatar.ts';
import type { AvatarActivity, EmoteEvent, EmoteId, SeatPresence } from '../../shared/avatar.ts';
import { getCardDef } from '../../shared/cards.ts';
import { CHALK_INITIAL, applyChalk, chalkMiscueOffset, chalkWarnOffset } from '../../shared/chalk.ts';
import { getCigaretteBrand, isCigaretteBrandId } from '../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import { BLACK, CUE, PHYS, RED_FIRST, YELLOW, isColour } from '../../shared/constants.ts';
import { MAX_ELEVATION, minElevation } from '../../shared/cue.ts';
import { CHALK_STOCK_INITIAL } from '../../shared/disruption.ts';
import type {
  DisruptionEvent,
  DisruptionKind,
  DisruptionSightline,
  SeatDisruptionState,
  SmokeAimTarget,
} from '../../shared/disruption.ts';
import {
  DEFAULT_CUE_BAG,
  FULL_CUE_MAINTENANCE,
  computeTableTdf,
  getBreakCue,
  getChalkBrand,
  getClothStyle,
  getCueTip,
  getRestStyle,
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
  isSetupMode,
  isTableTierId,
  resolveShotPhysics,
  resolveTableSpec,
} from '../../shared/equipment.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueMaintenanceState,
  CuePhysicsProfile,
  CueTipId,
  RestStyleId,
  SetupMode,
  TableTierId,
} from '../../shared/equipment.ts';
import type { EtiquetteResolutionEvent, PendingFlukeAck } from '../../shared/etiquette.ts';
import { MAX_SHOT_SECONDS, MIN_CUE_SPEED, startShot } from '../../shared/match.ts';
import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import {
  EXAM_GRADE_RANK,
  EXAM_IDS,
  advanceTourRun,
  applyGhostShotResult,
  createDailyChallenge,
  createExamStep,
  createGhostMatch,
  createTourRun,
  getExamDef,
  getGhostDef,
  getTourEvent,
  gradeDailyChallenge,
  gradeExamScore,
  scoreExamShot,
  todayUtcDateKey,
} from '../../shared/modes.ts';
import type { ExamGrade, ExamId, GhostId, TourEventId } from '../../shared/modes.ts';
import {
  CHALK_REFILL_COST,
  CUE_STYLES,
  DEFAULT_LOADOUT,
  FREE_CLUB_STIPEND_FLOOR,
  HAND_ACCESSORIES,
  SHOP_PRICES,
  TIP_RESHAPE_COST,
  emptyNewlyUnlocked,
  getCueStyle,
  getHandAccessory,
  isAccessoryUnlocked,
  isCueStyleId,
  isCueUnlocked,
  isHandGestureId,
  normalizeUsername,
  sanitizeLoadout,
} from '../../shared/progression.ts';
import type {
  CueStyleId,
  HandGestureId,
  HandicapPlan,
  LeaderboardScope,
  LeaderboardVariant,
  NewlyUnlocked,
  ProgressEvent,
  UserProfile,
} from '../../shared/progression.ts';
import type { PlayerInfo, Pose, RoomError, RoomRole, SpectatorInfo } from '../../shared/protocol.ts';
import { EV_MISCUE, EV_POT, ST_MOVE, ST_POTTED, World } from '../../shared/physics.ts';
import { ballsOn, defaultCuePlacement, newFrame, pointsRemaining, validCuePlacement } from '../../shared/rules.ts';
import type { Call, ChaseOutcomeKind, FoulReason, GameState } from '../../shared/rules.ts';
import {
  DEFAULT_SHOT_CLOCK_SEC,
  SHOT_CLOCK_URGENT_SEC,
  SHOT_CLOCK_WARNING_SEC,
  computeShotClockRemainingMs,
} from '../../shared/shotClock.ts';
import type { ShotClockSec, ShotClockState } from '../../shared/shotClock.ts';
import { buildTableGeometry } from '../../shared/table.ts';
import { SHOT_TAG_LABELS_ZH, computeTpa } from '../../shared/telemetry.ts';
import type { ShotTag, ShotTelemetry } from '../../shared/telemetry.ts';
import { VARIANTS, getVariant } from '../../shared/variants.ts';
import type { GameVariant, InHandZone, TableSpec, VariantSpec } from '../../shared/variants.ts';
import { SoundEngine, tableStyleForVariant } from '../audio/sound.ts';
import { getActiveHumanoidClipLibrary, loadHumanoidClipLibrary } from '../render/animationRetarget.ts';
import { SkeletonInertializer, solveAvatarKinematics } from '../render/avatarKinematics.ts';
import type { PropSpaceWeights } from '../render/avatarKinematics.ts';
import { MAX_AVATAR_SEATS, computeAvatarFade, shouldAvatarCastShadow } from '../render/avatarMesh.ts';
import type { CuePose } from '../render/cueMesh.ts';
import { Engine, QUALITY, detectRecommendedQuality } from '../render/engine.ts';
import type { QualityName } from '../render/engine.ts';
import { SaccadicGazeController } from '../render/facialGaze.ts';
import { FootLockLocomotionSolver } from '../render/humanoidAnimator.ts';
import { RefereePoseInertializer, solveRefereeFullBodyIK } from '../render/refereeKinematics.ts';
import { Stage } from '../render/stage.ts';
import type { TrophyRoomState } from '../render/stage.ts';
import { ChalkHud } from '../ui/chalkHud.ts';
import { Hud } from '../ui/hud.ts';
import { readViewportProfile } from '../ui/viewport.ts';
import type { ViewportProfile } from '../ui/viewport.ts';
import {
  AccountManager,
  formatLockedHint,
  formatUnlockNotices,
  hasNewlyUnlocked,
  mergeNewlyUnlocked,
} from './account.ts';
import { AvatarMotionController, wrapAngle } from './avatarMotion.ts';
import type { ResolvedSeatMotion } from './avatarMotion.ts';
import {
  BRIDGE_POSTURES,
  computeBridgePlacement,
  parseBridgeAccessory,
} from './bridge.ts';
import type { BridgeAccessoryId, BridgePlacement, BridgePosture, RestPreference } from './bridge.ts';
import {
  CameraRig,
  deriveAimYawFromWalk,
  normalizeWatchStance,
  resolveAimEntryStance,
  resolveWatchReturnStance,
  resolveWatchStrokeStanceMode,
  resolveWatchStrokeStartMode,
  shouldStartStrokeFollow,
} from './camera.ts';
import { ChalkMotion } from './chalkMotion.ts';
import type { ChalkFrame } from './chalkMotion.ts';
import { DisruptionController } from './disruptionController.ts';
import { FlukeApologyController, formatEtiquetteFeedback } from './flukeApology.ts';
import {
  canEnterAimDown,
  resolveInputContext,
} from './inputContexts.ts';
import type { InputContextKind } from './inputContexts.ts';
import { RefereeController } from './refereeController.ts';
import type { RefereeMotionState, RefereePhase } from './refereeController.ts';
import { buildPostShotTask, buildReplaceTask, buildRerackTask } from './refereeQueue.ts';
import {
  LocalSession, OnlineSession, clearSavedOnlineSeat, loadSavedOnlineSeat, renameSavedOnlineSeat,
} from './session.ts';
import type { GameSession, OnlineConnectAction, RoomSnapshot } from './session.ts';
import type { SightlineQuery } from './smartZones.ts';
import { FeatherMotion, ShiftPullStroke, StrokeMotion } from './stroke.ts';
import type { StrokeFrame, StrokeStage } from './stroke.ts';
import { CanvasGestureController } from './touchInput.ts';
import type { GestureAction, PointerContext, PointerSample } from './touchInput.ts';
import { DEFAULT_SETTINGS, isAiDisruptionLevel } from './types.ts';
import type {
  ActiveDailyState,
  ActiveExamState,
  ActiveGhostState,
  ActiveTourState,
  AiDifficulty,
  AimState,
  GameMode,
  MatchEndSummary,
  MatchTelemetrySummary,
  PlayPhase,
  PracticeDrill,
  ScreenState,
  Settings,
  ShotRecord,
  SpectatorStance,
  Stance,
  TableStance,
  WaitStance,
} from './types.ts';

const SETTINGS_KEY = 'snooker_settings_v1';

type OnlineStartRequest =
  | {
      kind: 'create';
      bestOf: number;
      variant?: GameVariant;
      playerCount?: number;
      tableTier?: TableTierId;
      setupMode?: SetupMode;
      handicap?: boolean;
      shotClockSec?: ShotClockSec;
    }
  | { kind: 'join'; code: string }
  | { kind: 'spectate'; code: string }
  | { kind: 'rejoin'; code: string; token: string };

const BRIDGE_POSTURE_CODE = new Map<BridgePosture, number>(
  BRIDGE_POSTURES.map((meta, index) => [meta.id, index]),
);

const FOUL_TEXT_ZH: Record<FoulReason, string> = {
  inOff: '母球落袋 (In-Off)',
  cueOff: '母球飞离球台',
  noHit: '未击中任何目标球',
  wrongBall: '首撞非目标球',
  wrongPot: '误进非目标球',
  jump: '非法跳球犯规',
  push: '推杆犯规 (Push Shot)',
  offTable: '目标球飞离球台',
  freeBallSnooker: '自由球后不得做斯诺克',
  threeMisses: '连续三次无遮挡空杆判负',
  noRail: '击球后无球碰库',
  breakFoul: '开球未满足碰库/进球要求',
  early8: '提前击落 8 号黑球判负',
  scratchOn8: '击打 8 号黑球犯规判负',
  threeFouls: '连续三次犯规判负',
  shotClock: '出杆超时犯规',
};

const CHASE_TITLE_ZH: Record<ChaseOutcomeKind, string> = {
  bigGold: 'BIG GOLD · 大金清台',
  goldenBall: 'GOLDEN BALL · 开球黄金球',
  smallGold: 'SMALL GOLD · 小金接清',
  standard: 'RACK WON · 普胜',
  threeFouls: '3 FOULS · 三连犯判胜',
};

const ERROR_TEXT_ZH: Record<RoomError | 'disconnected', string> = {
  noRoom: '房间不存在或已关闭',
  full: '房间人数已满',
  bad: '指令格式无效',
  version: '客户端版本不匹配，请刷新页面',
  disconnected: '联机连接已断开',
};

const EXAM_GRADE_ZH: Record<ExamGrade, string> = {
  none: '未通过',
  bronze: '铜牌认证',
  silver: '银牌认证',
  gold: '金牌认证',
  master: '大师认证',
};

const TAG_CALLOUT_PRIORITY: readonly ShotTag[] = [
  'maximum_147',
  'century_break',
  'golden_break',
  'big_gold',
  'small_gold',
  'respot_black_win',
  'comeback_snookers',
  'bank_shot',
  'plant_combo',
  'kick_escape',
  'snooker_laid',
  'power_screw',
  'thin_cut',
  'long_pot',
  'free_ball_pot',
];

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      quality: parsed.quality && parsed.quality in QUALITY ? parsed.quality : DEFAULT_SETTINGS.quality,
      qualityManual: parsed.qualityManual === true ? true : undefined,
      bridgeAccessory: parseBridgeAccessory(parsed.bridgeAccessory, DEFAULT_SETTINGS.bridgeAccessory),
      cueStyle: isCueStyleId(parsed.cueStyle) ? parsed.cueStyle : DEFAULT_SETTINGS.cueStyle,
      breakCue: isBreakCueId(parsed.breakCue) ? parsed.breakCue : DEFAULT_SETTINGS.breakCue,
      tipId: isCueTipId(parsed.tipId) ? parsed.tipId : DEFAULT_SETTINGS.tipId,
      chalkId: isChalkBrandId(parsed.chalkId) ? parsed.chalkId : DEFAULT_SETTINGS.chalkId,
      restStyle: isRestStyleId(parsed.restStyle) ? parsed.restStyle : DEFAULT_SETTINGS.restStyle,
      clothStyle: isClothStyleId(parsed.clothStyle) ? parsed.clothStyle : DEFAULT_SETTINGS.clothStyle,
      tableTier: isTableTierId(parsed.tableTier) ? parsed.tableTier : DEFAULT_SETTINGS.tableTier,
      setupMode: isSetupMode(parsed.setupMode) ? parsed.setupMode : DEFAULT_SETTINGS.setupMode,
      handGesture: isHandGestureId(parsed.handGesture) ? parsed.handGesture : DEFAULT_SETTINGS.handGesture,
      cigaretteId: isCigaretteBrandId(parsed.cigaretteId) ? parsed.cigaretteId : DEFAULT_SETTINGS.cigaretteId,
      volume: typeof parsed.volume === 'number' ? THREE.MathUtils.clamp(parsed.volume, 0, 1) : DEFAULT_SETTINGS.volume,
      ambience: typeof parsed.ambience === 'boolean' ? parsed.ambience : DEFAULT_SETTINGS.ambience,
      autoChalk: typeof parsed.autoChalk === 'boolean' ? parsed.autoChalk : DEFAULT_SETTINGS.autoChalk,
      muteOpponentEmotes:
        typeof parsed.muteOpponentEmotes === 'boolean'
          ? parsed.muteOpponentEmotes
          : DEFAULT_SETTINGS.muteOpponentEmotes,
      aiDisruptionLevel: isAiDisruptionLevel(parsed.aiDisruptionLevel)
        ? parsed.aiDisruptionLevel
        : DEFAULT_SETTINGS.aiDisruptionLevel,
      sensitivity: typeof parsed.sensitivity === 'number' ? THREE.MathUtils.clamp(parsed.sensitivity, 0.4, 2) : DEFAULT_SETTINGS.sensitivity,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    return;
  }
}

export class SnookerApp {
  readonly engine: Engine;
  readonly stage: Stage;
  readonly cameraRig: CameraRig;
  world: World = World.forVariant('snooker');
  readonly sound = new SoundEngine();

  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;
  private readonly hud: Hud;
  private readonly chalkHud: ChalkHud;
  private readonly account: AccountManager;
  private readonly raycaster = new THREE.Raycaster();
  private readonly bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -VARIANTS.snooker.table.ballR);
  private readonly tmpVec = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();

  private settings: Settings;
  private variant: GameVariant = 'snooker';
  private playerCount = 2;
  private activeTableTier: TableTierId = 'club';
  private activeSetupMode: SetupMode = 'fixed';
  private activeHandicapPlan: HandicapPlan | null = null;
  private screen: ScreenState = 'menu';
  private mode: GameMode = 'ai';
  private aiDifficulty: AiDifficulty = 'club';
  private session: GameSession | null = null;
  private roomCode = '';
  private role: RoomRole = 'player';
  private seat: number | null = 0;
  private bestOf = 3;
  private players: PlayerInfo[] = [];
  private spectators: SpectatorInfo[] = [];
  private spectatorStance: SpectatorStance = 'broadcast';
  private waitStance: WaitStance = 'walk';
  private lastPosture: TableStance = 'walk';
  private preOverheadPosture: TableStance = 'walk';
  private pendingOnlineKind: OnlineConnectAction['kind'] | null = null;
  private game: GameState | null = null;
  private phase: PlayPhase = { kind: 'wait', stance: 'walk', aiThinking: false };
  private paused = false;
  private connection: 'connected' | 'connecting' | 'offline' = 'offline';
  private rttMs = 0;

  private activeExam: ActiveExamState | null = null;
  private activeExamSeed = 1;
  private activeGhost: ActiveGhostState | null = null;
  private pendingGhostNextGame: GameState | null = null;
  private activeDaily: ActiveDailyState | null = null;
  private activeTour: ActiveTourState | null = null;
  private activeTourSetupMode: SetupMode = 'fixed';

  private localSessionId = '';
  private localSessionSeq = 0;
  private localMatchSeq = 1;
  private localShotSeq = 0;
  private localPotStreak = 0;
  private localFrameFouls = 0;
  private readonly recordedLocalFrames = new Set<string>();
  private readonly recordedLocalMatches = new Set<number>();
  private lastMatchSummary: MatchEndSummary | null = null;

  private matchShots = 0;
  private matchPots = 0;
  private matchTpaMade = 0;
  private matchTpaErrors = 0;
  private matchLongAttempts = 0;
  private matchLongMade = 0;
  private matchSafetyAttempts = 0;
  private matchSafetySuccesses = 0;
  private matchHighlights: ShotTag[] = [];
  private matchChipsDelta = 0;
  private lastShotTags: ShotTag[] = [];

  private aim: AimState = {
    yaw: 0,
    el: 0.04,
    minEl: 0,
    oa: 0,
    ob: 0,
    power: 2.0,
    nominated: -1,
  };
  private placedCue: [number, number] | null = null;
  private hoveredBall = -1;
  private lastShot: ShotRecord | null = null;

  private readonly feather = new FeatherMotion();
  private readonly chalkMotion = new ChalkMotion();
  private chalkDustAccum = 0;
  private optimisticChalk: number | null = null;
  private lowChalkHintShown = false;
  private lastChalkHudSyncKey = '';
  private simAccum = 0;
  private strokeEventCursor = 0;
  private strokeMotion: StrokeMotion | null = null;
  private strokeBridgePlacement: BridgePlacement | null = null;
  private strokeImpacted = false;
  private strokeFollowStarted = false;
  private strokeStage: StrokeStage = 'done';
  private strokeStartPull = 0.02;
  private strokeAlreadyDrawn = false;
  private strokePreState: GameState | null = null;
  private strokePhysics: CuePhysicsProfile | null = null;
  private strokeElapsed = 0;
  private tourBuyInPending = false;
  private idleClock = 0;
  private bridgeShadowSalt = 0;
  private restPreference: RestPreference = 'auto';
  private strokeRestPreference: RestPreference = 'auto';
  private currentBridgePosture: BridgePosture = 'open';
  private currentBridgeRailSide: -1 | 0 | 1 = 0;
  private currentUsingRest = false;
  private hashMismatches = 0;

  private rivalPose: Pose | null = null;
  private dryWarnedThisDraw = false;

  private readonly avatarMotion = new AvatarMotionController();
  private readonly disruption = new DisruptionController();
  private smokeAimActive = false;
  private smokeAimPointer: { x: number; y: number } | null = null;
  private readonly smokeOriginVec = new THREE.Vector3();
  private readonly smokeDirVec = new THREE.Vector3();
  private readonly avatarInertializers: SkeletonInertializer[] = Array.from(
    { length: MAX_AVATAR_SEATS },
    () => new SkeletonInertializer(),
  );
  private readonly avatarLocomotionSolvers: FootLockLocomotionSolver[] = Array.from(
    { length: MAX_AVATAR_SEATS },
    () => new FootLockLocomotionSolver(),
  );
  private readonly avatarGazeControllers: SaccadicGazeController[] = Array.from(
    { length: MAX_AVATAR_SEATS },
    (_, i) => new SaccadicGazeController(i + 1),
  );
  private readonly avatarPropWeights: (PropSpaceWeights | undefined)[] = Array.from(
    { length: MAX_AVATAR_SEATS },
    () => undefined,
  );
  private readonly lastAvatarActivity: (AvatarActivity | null)[] = Array.from(
    { length: MAX_AVATAR_SEATS },
    () => null,
  );
  private readonly lastAvatarEmote: (EmoteId | null)[] = Array.from(
    { length: MAX_AVATAR_SEATS },
    () => null,
  );
  private readonly seatHasNativePresence = new Set<number>();
  private lastResolvedAvatars: readonly ResolvedSeatMotion[] = [];
  private lastAvatarFades: number[] = [];
  private presenceSeq = 0;
  private localEmoteCooldownUntil = 0;
  private emoteCooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly flukeApology = new FlukeApologyController();
  private activeShotClockSec: ShotClockSec = DEFAULT_SHOT_CLOCK_SEC;
  private activeShotClock: ShotClockState | null = null;
  private localClockPausedAt: number | null = null;
  private lastShotClockTickKey = '';
  private pendingEtiquetteReply = false;
  private localMatchHadFlukeSnub = false;
  private pendingLocalMatchEvent: Extract<ProgressEvent, { kind: 'match' | 'tour_match' }> | null = null;
  private lastLocalProgressPromise: Promise<void> = Promise.resolve();
  private lastAvatarShadowAt = 0;
  private lastAvatarShadowSalt = Number.NaN;
  private idleAimSeconds = 0;
  private lastAiIdleHurryAt = 0;
  private lastAimTrackKey = '';
  private lastLocalWalkX = Number.NaN;
  private lastLocalWalkZ = Number.NaN;
  private walkMoveHoldUntil = 0;

  private readonly referee = new RefereeController();
  private readonly refereeInertializer = new RefereePoseInertializer();
  private readonly refereeLocomotionSolver = new FootLockLocomotionSolver();
  private readonly refereeGazeController = new SaccadicGazeController(99);
  private lastRefereePhase: RefereePhase | null = null;
  private lastRefereeMotion: RefereeMotionState | null = null;
  private lastRefereeFade = 0;
  private lastRefereeShadowSalt = 0;
  private lastRefereeShadowAt = 0;
  private lastRefereeOverrideCount = 0;
  private lastStrokePotPockets = new Map<number, number>();
  private activePracticeDrill: PracticeDrill = 'standard';

  private keys = new Set<string>();
  private spaceCharging = false;
  private spaceDir = 1;
  private readonly shiftPull = new ShiftPullStroke();
  private lastPointerY: number | null = null;
  private lastShiftHudFrac = -1;
  private lastShiftHudCancel = false;
  private lastShiftHudCharged = false;
  private readonly gestures = new CanvasGestureController();
  private viewport: ViewportProfile = readViewportProfile();
  private fineAim = false;
  private lastPlaceShadowKey = '';

  private frames = 0;
  private lastRaf = 0;
  private qualityLocked = false;
  private lastCueShadowSig = Number.NaN;
  private perfWarmup = 12;
  private readonly perfSamples: number[] = [];

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none';
    this.settings = loadSettings();

    const params = new URLSearchParams(location.search);
    const qParam = params.get('q') as QualityName | null;
    if (qParam && qParam in QUALITY) {
      this.settings.quality = qParam;
      this.qualityLocked = true;
    } else if (this.settings.qualityManual === true) {
      this.qualityLocked = true;
    } else {
      this.settings.quality = detectRecommendedQuality();
      this.qualityLocked = false;
    }

    this.engine = new Engine(canvas, this.settings.quality !== 'low');
    this.engine.quality = QUALITY[this.settings.quality];
    this.stage = new Stage(this.engine);
    void this.stage.referee.ensureLoaded().then(() => this.stage.refreshAvatarEnvMaterials());
    void this.stage.avatars.ensureLoaded().then(() => this.stage.refreshAvatarEnvMaterials());
    void loadHumanoidClipLibrary().catch(() => {});
    this.settings = {
      ...this.settings,
      cueStyle: DEFAULT_LOADOUT.cueStyle,
      breakCue: DEFAULT_LOADOUT.breakCue,
      tipId: DEFAULT_LOADOUT.tipId,
      chalkId: DEFAULT_LOADOUT.chalkId,
      restStyle: DEFAULT_LOADOUT.restStyle,
      clothStyle: DEFAULT_LOADOUT.clothStyle,
      handGesture: DEFAULT_LOADOUT.handGesture,
      bridgeAccessory: DEFAULT_LOADOUT.bridgeAccessory,
      cigaretteId: DEFAULT_LOADOUT.cigaretteId ?? DEFAULT_SETTINGS.cigaretteId,
    };
    this.activeTableTier = this.settings.tableTier;
    this.activeSetupMode = this.settings.setupMode;
    this.uiRoot.classList.toggle('low-fx', !this.engine.quality.backdropBlur);
    this.cameraRig = new CameraRig(this.stage);
    this.applyViewportProfile(false);
    this.engine.setContextListener((lost) => {
      if (!lost) {
        this.stage.invalidateCuePreviews();
        this.syncHud();
      }
      this.hud.showToast(lost ? '图形上下文中断，正在恢复...' : '画面已恢复', 2600);
    });

    this.sound.setVolume(this.settings.volume);
    this.sound.setAmbience(this.settings.ambience);

    this.account = new AccountManager({
      onChange: () => this.handleAccountChange(),
      onUnlocks: (newly) => this.handleAccountUnlocks(newly),
    });

    this.applyLoadoutToStage();
    if (this.activeTableTier !== 'club') {
      this.world = World.forVariant(this.variant, this.activeTableTier);
      this.cameraRig.setTableSpec(this.currentTableSpec());
    }

    const watchParam = (params.get('watch') ?? '').trim().toUpperCase().slice(0, 5);
    const roomParam = (params.get('room') ?? '').trim().toUpperCase().slice(0, 5);
    const initialJoinCode = watchParam || roomParam;
    const initialPreferWatch = watchParam.length > 0;
    this.hud = new Hud(
      uiRoot,
      {
        onSelectVariant: (variant, playerCount) => {
          if (!this.account.isLoggedIn()) return;
          this.setActiveVariant(variant, playerCount, this.settings.tableTier);
          if (this.screen === 'menu') {
            this.setupShowcaseRack();
            this.syncHud();
          }
        },
        onLogin: async (username) => {
          const res = await this.account.login(username);
          if (res.ok) {
            this.sound.playUiTick();
            return { ok: true };
          }
          return { ok: false, error: res.error };
        },
        onRerollUsername: (exclude) => this.account.rerollSuggestedUsername(exclude),
        onRenameUsername: async (newUsername) => {
          const res = await this.account.renameUsername(newUsername);
          if (res.ok) {
            this.sound.playUiTick();
            renameSavedOnlineSeat(res.previousKey, res.view.profile.username);
            this.session?.renameLocalPlayer?.(res.view.profile.username);
            this.updateWallScoreboard();
            this.syncHud();
            return { ok: true, username: res.view.profile.username };
          }
          return { ok: false, error: res.message };
        },
        onLogout: () => {
          this.sound.playUiTick();
          clearSavedOnlineSeat();
          this.hud.closeHub();
          if (this.screen !== 'menu') {
            this.returnToMenu(false);
          }
          this.account.logout();
          this.hud.showToast('已退出账号，请重新登录', 1800);
        },
        onSelectCueStyle: (id) => this.selectCueStyle(id),
        onSelectBreakCue: (id) => this.selectBreakCue(id),
        onSelectCueTip: (id) => this.selectCueTip(id),
        onSelectChalkBrand: (id) => this.selectChalkBrand(id),
        onSelectRestStyle: (id) => this.selectRestStyle(id),
        onSelectClothStyle: (id) => this.selectClothStyle(id),
        onSelectHandGesture: (id) => this.selectHandGesture(id),
        onSelectBridgeAccessory: (id) => this.selectBridgeAccessory(id),
        onSelectCigarette: (id) => this.selectCigarette(id),
        onCycleCueStyle: () => this.cycleCueStyle(),
        onOpenArmory: () => this.syncHud(),
        onBuyShopItem: (itemKey) => this.buyShopItem(itemKey),
        onClaimStipend: () => this.claimClubStipend(),
        onRefillChalk: () => this.refillChalk(),
        onReshapeTip: () => this.reshapeTip(),
        onStartExam: (examId) => this.startExam(examId),
        onStartGhost: (ghostId, raceTo, tableTier, setupMode) =>
          this.startGhost(ghostId, raceTo, tableTier, setupMode),
        onStartDaily: () => this.startDailyChallenge(),
        onStartTour: (eventId, setupMode) => {
          void this.startTourEvent(eventId, setupMode);
        },
        onAdvanceTourRound: () => this.advanceTourRound(),
        onRetryChallenge: () => this.retryChallenge(),
        onFetchLeaderboard: (scope: LeaderboardScope, variant: LeaderboardVariant = 'all') =>
          this.account.fetchLeaderboard(scope, variant),
        onStartAi: (bestOf, diff, variant, playerCount, tableTier, setupMode, shotClockSec) =>
          this.startLocal('ai', bestOf, diff, 'standard', variant, playerCount, tableTier, setupMode, shotClockSec),
        onStartPractice: (drill, variant, playerCount, tableTier, setupMode) =>
          this.startLocal('practice', 1, 'club', drill, variant, playerCount, tableTier, setupMode, 0),
        onCreateOnline: (bestOf, variant, playerCount, tableTier, setupMode, handicap, shotClockSec) =>
          this.startOnline({
            kind: 'create',
            bestOf,
            variant,
            playerCount,
            tableTier,
            setupMode,
            handicap,
            shotClockSec,
          }),
        onJoinOnline: (code) => this.startOnline({ kind: 'join', code }),
        onSpectateOnline: (code) => this.startOnline({ kind: 'spectate', code }),
        onRejoinOnline: () => {
          const user = this.requireAuthenticatedUser();
          const saved = this.loadSavedOnlineSeatForUser(user);
          if (saved) this.startOnline({ kind: 'rejoin', code: saved.code, token: saved.token });
        },
        onLeaveToMenu: () => this.returnToMenu(),
        onSetStance: (stance) => this.setStance(stance),
        onTriggerEmote: (emote) => {
          this.triggerEmote(emote);
        },
        onTriggerSmoke: () => this.triggerDisruption('smoke'),
        onTriggerChalkDust: () => this.triggerDisruption('chalk_dust'),
        onAutoPlace: () => this.confirmAutoPlace(),
        onConfirmPlace: () => this.confirmCurrentPlacement(),
        onNominate: (ball) => this.setNominated(ball),
        onSetSpin: (oa, ob) => this.setSpin(oa, ob),
        onAdjustElevation: (delta) => this.adjustElevation(delta),
        onResetSpin: () => this.setSpin(0, 0),
        onNudgeAim: (delta) => this.nudgeAim(delta),
        onPowerPull: (frac) => this.handlePowerPull(frac),
        onPowerRelease: (frac) => this.handlePowerRelease(frac),
        onPowerCancel: () => this.cancelStroke(),
        onReplayLast: () => this.replayLastShot(),
        onUndoPractice: () => this.undoPractice(),
        onRerackPractice: (drill) => {
          if (this.phase.kind === 'stroke') return;
          this.activePracticeDrill = drill;
          this.cancelRefereePresentation();
          this.lastShot = null;
          this.localMatchSeq += 1;
          this.session?.rerack?.(drill);
        },
        onDecide: (choice) => this.handleFoulChoice(choice),
        onConcede: () => {
          this.setPausedState(false);
          this.syncHud();
          this.session?.concede();
        },
        onNextFrame: () => this.handleNextFrame(),
        onUpdateSettings: (patch) => this.updateSettings(patch),
        onCycleRestPreference: () => this.cycleRestPreference(),
        onCycleBridgeAccessory: () => this.cycleBridgeAccessory(),
        onToggleSightFocus: () => this.toggleSightFocus(),
        onToggleFineAim: () => this.toggleFineAim(),
        onFeather: () => this.triggerFeather(),
        onPlayCard: (cardId) => this.session?.playCard?.(cardId),
        onTogglePause: () => {
          if (!this.account.isLoggedIn()) return;
          if (this.screen === 'table') {
            this.setPausedState(!this.paused);
            this.syncHud();
          }
        },
      },
      initialJoinCode,
      initialPreferWatch,
    );

    this.chalkHud = new ChalkHud(uiRoot, {
      onChalkPress: () => this.triggerChalk(),
      onChalkScrub: (imp) => this.scrubChalk(imp),
      onToggleAutoChalk: () => {
        this.sound.playUiTick();
        this.updateSettings({ autoChalk: !this.settings.autoChalk });
      },
    });

    this.setupShowcaseRack();
    this.bindInputs();
    this.syncHud();
    void this.account.restoreSession();
    document.getElementById('boot')?.classList.add('done');

    this.lastRaf = performance.now();
    requestAnimationFrame(this.tick);
  }

  getDiagnostics(): Record<string, unknown> {
    const authState = this.account.getAuthState();
    const user = this.account.getUser();
    const unlocks = this.account.getUnlocks();
    let activeModeDetail: Record<string, unknown> | null = null;
    if (this.mode === 'exam' && this.activeExam) {
      activeModeDetail = {
        kind: 'exam',
        examId: this.activeExam.examId,
        stepIndex: this.activeExam.stepIndex,
        totalSteps: this.activeExam.totalSteps,
        score: this.activeExam.score,
        grade: this.activeExam.grade,
        finished: this.activeExam.finished,
      };
    } else if (this.mode === 'ghost' && this.activeGhost) {
      activeModeDetail = {
        kind: 'ghost',
        ghostId: this.activeGhost.ghost.ghostId,
        raceTo: this.activeGhost.ghost.raceTo,
        playerRacks: this.activeGhost.ghost.playerRacks,
        ghostRacks: this.activeGhost.ghost.ghostRacks,
        currentStreak: this.activeGhost.ghost.currentStreak,
        bestStreak: this.activeGhost.ghost.bestStreak,
        over: this.activeGhost.ghost.over,
      };
    } else if (this.mode === 'daily' && this.activeDaily) {
      activeModeDetail = {
        kind: 'daily',
        dateKey: this.activeDaily.spec.dateKey,
        shotsTaken: this.activeDaily.shotsTaken,
        parShots: this.activeDaily.spec.parShots,
        cleared: this.activeDaily.cleared,
        grade: this.activeDaily.grade,
        finished: this.activeDaily.finished,
      };
    } else if (this.mode === 'tour' && this.activeTour) {
      activeModeDetail = {
        kind: 'tour',
        eventId: this.activeTour.run.eventId,
        round: this.activeTour.run.round,
        completed: this.activeTour.run.completed,
        wonTitle: this.activeTour.run.wonTitle,
        totalPrizeEarned: this.activeTour.run.totalPrizeEarned,
      };
    }

    return {
      frames: this.frames,
      screen: this.screen,
      mode: this.mode,
      variant: this.variant,
      playerCount: this.playerCount,
      tableTier: this.activeTableTier,
      setupMode: this.activeSetupMode,
      clothStyle: this.settings.clothStyle,
      chalkId: this.settings.chalkId,
      restStyle: this.settings.restStyle,
      tdf: Number(computeTableTdf(this.currentTableSpec()).toFixed(3)),
      roomCode: this.roomCode,
      role: this.role,
      seat: this.seat,
      spectatorCount: this.spectators.length,
      cameraMode: this.cameraRig.mode,
      phase: this.phase.kind,
      scores: this.game?.scores ?? null,
      framesWon: this.game?.frames ?? null,
      turn: this.game?.turn ?? null,
      shotNo: this.game?.shotNo ?? null,
      inHand: this.game?.inHand ?? null,
      inHandZone: this.game?.inHandZone ?? null,
      suits: this.game?.suits ?? null,
      breakPts: this.game?.breakPts ?? 0,
      hashMismatches: this.hashMismatches,
      canopyVisible: this.stage.room.canopy.visible,
      worldHash: this.world.hash(),
      quality: this.settings.quality,
      materialTier: this.engine.quality.materialTier,
      authStatus: authState.status,
      user: user?.username ?? null,
      rating: user?.stats.rating ?? null,
      chips: user?.economy.chips ?? 0,
      orderOfMerit: user?.economy.orderOfMerit ?? 0,
      trophyCount: user?.economy.trophies.length ?? 0,
      activeModeDetail,
      lastShotTags: this.lastShotTags,
      cueStyle: this.settings.cueStyle,
      breakCue: this.settings.breakCue,
      tipId: this.settings.tipId,
      handGesture: this.settings.handGesture,
      bridgeAccessory: this.settings.bridgeAccessory,
      unlockedCues: unlocks.cues.filter((c) => c.unlocked).map((c) => c.id),
      unlockedGestures: unlocks.gestures.filter((g) => g.unlocked).map((g) => g.id),
      unlockedAccessories: unlocks.accessories.filter((a) => a.unlocked).map((a) => a.id),
      unlockedAchievements: unlocks.achievements.filter((a) => a.unlocked).map((a) => a.id),
      bridgePosture: this.currentBridgePosture,
      usingRest: this.currentUsingRest,
      restPreference: this.restPreference,
      bridgeVisible: this.stage.bridgeHand.isVisible(),
      strokeStage: this.strokeStage,
      sightFocus: this.cameraRig.sightFocus,
      cameraFov: this.cameraRig.getFov(),
      visibleAvatars: this.stage.avatars.getVisibleCount(),
      avatarActivities: Object.fromEntries(this.lastResolvedAvatars.map((r) => [r.seat, r.activity])),
      avatarFades: this.lastAvatarFades.slice(),
      refereeVisible: this.stage.referee.isVisible(),
      refereePhase: this.referee.getPhase(),
      refereeQueueLen: this.referee.getQueueLength(),
      refereeTaskKind: this.referee.getActiveTaskKind(),
      refereeAssetReady: this.stage.referee.isAssetLoaded(),
      vrmaLoaded: getActiveHumanoidClipLibrary() !== null,
      refereeFade: Number(this.lastRefereeFade.toFixed(3)),
      refereePos: this.lastRefereeMotion
        ? [Number(this.lastRefereeMotion.x.toFixed(3)), Number(this.lastRefereeMotion.z.toFixed(3))]
        : null,
      refereeOverrideCount: this.lastRefereeOverrideCount,
      activeEmotes: this.lastResolvedAvatars
        .filter((r) => r.activeEmote !== null && (r.seat === this.seat || !this.settings.muteOpponentEmotes))
        .map((r) => ({ seat: r.seat, emote: r.activeEmote!.emote })),
      activeActions: this.lastResolvedAvatars
        .filter((r) => r.activeAction !== null && (r.seat === this.seat || !this.settings.muteOpponentEmotes))
        .map((r) => ({
          seat: r.seat,
          kind: r.activeAction!.kind,
          elapsed: Number(r.activeAction!.elapsed.toFixed(3)),
          playerDirected: r.activeAction!.playerDirected,
        })),
      smokeViewmodelVisible: this.stage.smokeViewmodel.group.visible,
      smokeParticleCount: this.stage.disruption.getActiveParticleCount(),
      muteOpponentEmotes: this.settings.muteOpponentEmotes,
      aiDisruptionLevel: this.settings.aiDisruptionLevel,
      featherActive: this.feather.active,
      chalk: this.myChalkLevel(),
      chalkStock: this.myChalkStock(),
      disruption: this.disruption.getHudState({
        mode: this.mode,
        setupMode: this.activeSetupMode,
        screen: this.screen,
        role: this.role,
        seat: this.seat,
        game: this.game,
        phaseKind: this.phase.kind,
        equippedCigaretteId: this.settings.cigaretteId,
        nowMs: Date.now(),
        smokeAiming: this.smokeAimActive,
      }),
      chalkActive: this.chalkMotion.active,
      chalkStage: this.chalkMotion.stage,
      chalkSafeOffset: Number(chalkMiscueOffset(this.myChalkLevel(), this.currentSpec().table.ballM).toFixed(4)),
      tipHealth: Number(this.myTipHealth().toFixed(3)),
      inputContext: this.currentInputContext(),
      viewmodelActive: this.stage.isViewmodelActive(),
      cueViewmodelActive: this.stage.isCueViewmodelActive(),
      downBlend: Number(this.cameraRig.getDownBlend().toFixed(3)),
      walkPos: [
        Number(this.cameraRig.walkPos.x.toFixed(3)),
        Number(this.cameraRig.walkPos.y.toFixed(3)),
        Number(this.cameraRig.walkPos.z.toFixed(3)),
      ],
      autoChalk: this.settings.autoChalk,
      viewport: this.viewport.tier,
      touchCapable: this.viewport.touchCapable,
      fineAim: this.fineAim,
      shiftPullActive: this.shiftPull.active,
      flukePending: this.flukeApology.getPending(),
      sportsmanship: this.account.getUser()?.sportsmanship ?? null,
      shotClockSec: this.activeShotClockSec,
      shotClockRemainingSec: this.currentShotClockRemainingSec(),
      activeSmokeParticles: this.stage.disruption.getActiveParticleCount(),
      aspect: Number(this.stage.camera.aspect.toFixed(3)),
      fov: Number(this.cameraRig.getFov().toFixed(1)),
      drawCalls: this.engine.drawCalls,
      triangles: this.engine.triangles,
    };
  }

  /** Programmatic strike trigger used by automated tests or accessibility shortcuts. */
  fireCurrentAim(speedOverride?: number): boolean {
    if (!this.account.isLoggedIn() || this.phase.kind !== 'aim' || !this.game) return false;
    const speed = speedOverride ?? Math.max(MIN_CUE_SPEED + 0.1, this.aim.power);
    this.executeShot(speed);
    return true;
  }

  debugTriggerRefereeDemo(kind: 'respot' | 'replace' | 'rerack'): boolean {
    if (this.screen !== 'table' || !this.game) return false;
    const spec = this.currentTableSpec();
    const state = this.game;
    if (kind === 'rerack') {
      const task = buildRerackTask({ spec, variant: state.variant, nextState: state });
      if (!task) return false;
      this.referee.enqueue(task);
      return true;
    }
    if (kind === 'respot') {
      const ball = state.variant === 'snooker' ? 21 : Math.min(state.on.length - 1, 9);
      const sx = state.xz[ball * 2] ?? spec.hl * 0.5;
      const sz = state.xz[ball * 2 + 1] ?? 0;
      const settledPos = new Float64Array(this.world.pos);
      const settledState = new Uint8Array(this.world.state);
      settledState[ball] = ST_POTTED;
      const pockets = buildTableGeometry(spec).pockets;
      const pocket = pockets[pockets.length - 1] ?? pockets[0];
      const pocketId = pocket?.id ?? 0;
      settledPos[ball * 3] = pocket?.cx ?? sx;
      settledPos[ball * 3 + 2] = pocket?.cz ?? sz;
      const task = buildPostShotTask({
        spec,
        variant: state.variant,
        settledPos,
        settledState,
        nextState: state,
        calls: [{ k: 'respot' }],
        potPocketByBall: new Map([[ball, pocketId]]),
      });
      if (!task) return false;
      this.referee.enqueue(task);
      return true;
    }
    const prev = cloneStateShallow(state);
    for (let b = 1; b < Math.min(4, prev.on.length); b++) {
      prev.xz[b * 2] = (prev.xz[b * 2] ?? 0) - 0.18;
      prev.xz[b * 2 + 1] = (prev.xz[b * 2 + 1] ?? 0) + 0.12;
    }
    const task = buildReplaceTask({
      spec,
      prevState: prev,
      nextState: state,
      calls: [{ k: 'replaced' }],
    });
    if (!task) return false;
    this.referee.enqueue(task);
    return true;
  }

  debugCancelReferee(): void {
    this.cancelRefereePresentation();
  }

  private collectRefereeObstacles(cameraPos: readonly [number, number, number]): [number, number][] {
    const out: [number, number][] = [];
    for (const r of this.lastResolvedAvatars) {
      if (r.seat === this.seat && this.role === 'player') continue;
      out.push([r.x, r.z]);
    }
    if (this.role === 'player' && (this.cameraRig.mode === 'walk' || this.cameraRig.mode === 'down')) {
      out.push([cameraPos[0], cameraPos[2]]);
    }
    return out;
  }

  private computeActiveSightline(cueX: number, cueZ: number, activeSeat: number): SightlineQuery {
    if (this.phase.kind === 'aim') {
      return {
        cueX,
        cueZ,
        dirX: Math.cos(this.aim.yaw),
        dirZ: Math.sin(this.aim.yaw),
        active: this.phase.stance === 'down' || this.phase.drawing,
      };
    }
    if (this.phase.kind === 'stroke') {
      return {
        cueX,
        cueZ,
        dirX: this.phase.cmd.shot.dx,
        dirZ: this.phase.cmd.shot.dz,
        active: true,
      };
    }
    if (this.phase.kind === 'wait' || this.phase.kind === 'spectate') {
      const prevShooter = this.lastResolvedAvatars.find((r) => r.seat === activeSeat);
      const shooterAiming =
        prevShooter !== undefined &&
        (prevShooter.activity === 'aiming' ||
          prevShooter.activity === 'feathering' ||
          prevShooter.activity === 'stroking');
      return {
        cueX: shooterAiming ? prevShooter.aimCueX : cueX,
        cueZ: shooterAiming ? prevShooter.aimCueZ : cueZ,
        dirX: shooterAiming ? prevShooter.aimDirX : 1,
        dirZ: shooterAiming ? prevShooter.aimDirZ : 0,
        active: shooterAiming,
      };
    }
    return { cueX, cueZ, dirX: 1, dirZ: 0, active: false };
  }

  private resetRefereePresentation(): void {
    this.referee.reset(this.currentTableSpec());
    this.refereeInertializer.reset();
    this.refereeLocomotionSolver.reset();
    this.refereeGazeController.reset();
    this.stage.referee.resetPoseState();
    this.stage.referee.setVisible(false);
    this.stage.balls.clearVisualOverrides();
    this.lastRefereePhase = null;
    this.lastRefereeMotion = null;
    this.lastRefereeFade = 0;
    this.lastRefereeShadowSalt = 0;
    this.lastRefereeShadowAt = 0;
    this.lastRefereeOverrideCount = 0;
  }

  private cancelRefereePresentation(): void {
    const [cueX, cueZ] = this.activeCueXZ();
    const activeSeat = this.phase.kind === 'stroke' ? this.phase.seat : (this.game?.turn ?? 0);
    const activeSight = this.computeActiveSightline(cueX, cueZ, activeSeat);
    const obstacles = this.collectRefereeObstacles(this.cameraRig.getEyePosition());
    this.referee.cancelNow(activeSight, obstacles);
    this.stage.balls.clearVisualOverrides();
    this.lastRefereeOverrideCount = 0;
  }

  triggerEmote(emote: EmoteId): boolean {
    const etiquetteReply = emote === 'apologize' && this.flukeApology.isLocalPending(this.seat);
    if (
      this.screen !== 'table' ||
      this.isSoloMode() ||
      this.role !== 'player' ||
      !this.game ||
      !this.session ||
      this.paused ||
      this.hud.isHubOpen() ||
      (!etiquetteReply && (this.phase.kind === 'frameOver' || this.phase.kind === 'decide')) ||
      !isEmoteId(emote)
    ) {
      return false;
    }
    const now = performance.now();
    if (!etiquetteReply && now < this.localEmoteCooldownUntil) return false;
    if (!etiquetteReply) {
      this.localEmoteCooldownUntil = now + EMOTE_COOLDOWN_MS;
      this.scheduleEmoteCooldownSync();
    } else {
      this.pendingEtiquetteReply = true;
    }
    this.sound.playUiTick();
    this.session.sendEmote(emote);
    this.syncHud();
    return true;
  }

  debugTriggerSeatEmote(seat: number, emote: EmoteId): boolean {
    if (
      this.screen !== 'table' ||
      this.isSoloMode() ||
      !this.game ||
      !isEmoteId(emote) ||
      !Number.isInteger(seat) ||
      seat < 0 ||
      seat >= this.playerCount
    ) {
      return false;
    }
    this.handleEmoteEvent({ seat, emote, ts: Date.now() });
    return true;
  }

  setTableStance(stance: TableStance): void {
    this.setStance(stance);
  }

  setMuteOpponentEmotes(mute: boolean): void {
    this.updateSettings({ muteOpponentEmotes: mute });
  }

  private currentDisruptionSightline(): DisruptionSightline {
    if (!this.game) {
      return { cueX: 0, cueZ: 0, dirX: 1, dirZ: 0, active: false };
    }
    const [cx, cz] = this.activeCueXZ();
    const isMyTurn = this.seat !== null && this.game.turn === this.seat;
    if (isMyTurn) {
      return {
        cueX: cx,
        cueZ: cz,
        dirX: Math.cos(this.aim.yaw),
        dirZ: Math.sin(this.aim.yaw),
        active: this.phase.kind === 'aim',
      };
    }
    if (this.rivalPose) {
      return {
        cueX: this.rivalPose.cx,
        cueZ: this.rivalPose.cz,
        dirX: this.rivalPose.dx,
        dirZ: this.rivalPose.dz,
        active: true,
      };
    }
    return { cueX: cx, cueZ: cz, dirX: 1, dirZ: 0, active: false };
  }

  private canStartSmokeAim(allowAlreadyAiming = false): boolean {
    if (
      !this.account.isLoggedIn() ||
      this.paused ||
      this.screen !== 'table' ||
      this.hud.isHubOpen() ||
      this.role !== 'player' ||
      this.mode === 'exam' ||
      this.mode === 'ghost' ||
      this.mode === 'daily' ||
      !this.game ||
      !this.session?.disrupt ||
      this.game.phase === 'over' ||
      this.phase.kind === 'stroke' ||
      this.phase.kind === 'frameOver' ||
      this.phase.kind === 'decide'
    ) {
      return false;
    }
    if (this.mode !== 'practice' && this.seat !== null && this.game.turn === this.seat) {
      return false;
    }
    const hud = this.disruption.getHudState({
      mode: this.mode,
      setupMode: this.activeSetupMode,
      screen: this.screen,
      role: this.role,
      seat: this.seat,
      game: this.game,
      phaseKind: this.phase.kind,
      equippedCigaretteId: this.settings.cigaretteId,
      nowMs: Date.now(),
      smokeAiming: allowAlreadyAiming && this.smokeAimActive,
    });
    return hud.canSmoke;
  }

  private computeSmokeAimTarget(clientX?: number, clientY?: number): SmokeAimTarget {
    const spec = this.currentTableSpec();
    const camMode = this.cameraRig.mode;
    const isFirstPersonCam = camMode === 'walk' || camMode === 'down';
    if (isFirstPersonCam && this.role === 'player') {
      this.stage.smokeViewmodel.getMouthEmitterWorldPos(this.stage.camera, this.smokeOriginVec);
    } else if (this.seat !== null && this.stage.avatars.getMouthWorldPosition(this.seat, this.smokeOriginVec)) {
      this.smokeOriginVec.y = Math.max(0.18, this.smokeOriginVec.y);
    } else {
      this.smokeOriginVec.copy(this.stage.camera.position);
      this.smokeOriginVec.y = Math.max(0.25, this.smokeOriginVec.y - 0.12);
    }

    const rect = this.canvas.getBoundingClientRect();
    let ndcX = 0;
    let ndcY = 0;
    if (
      typeof clientX === 'number' &&
      typeof clientY === 'number' &&
      rect.width > 1 &&
      rect.height > 1
    ) {
      ndcX = THREE.MathUtils.clamp(((clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      ndcY = THREE.MathUtils.clamp(-((clientY - rect.top) / rect.height) * 2 + 1, -1, 1);
    }
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.stage.camera);
    const ray = this.raycaster.ray;
    const hit = ray.intersectPlane(this.bedPlane, this.tmpVec);
    let tx: number;
    let tz: number;
    if (hit && ray.origin.distanceTo(hit) <= 9.0) {
      tx = hit.x;
      tz = hit.z;
    } else {
      tx = this.smokeOriginVec.x + ray.direction.x * 2.2;
      tz = this.smokeOriginVec.z + ray.direction.z * 2.2;
    }

    const maxX = spec.hl + 0.05;
    const maxZ = spec.hw + 0.05;
    tx = THREE.MathUtils.clamp(tx, -maxX, maxX);
    tz = THREE.MathUtils.clamp(tz, -maxZ, maxZ);

    this.smokeDirVec.set(
      tx - this.smokeOriginVec.x,
      0.04 - this.smokeOriginVec.y,
      tz - this.smokeOriginVec.z,
    );
    if (this.smokeDirVec.lengthSq() < 1e-5) {
      this.smokeDirVec.set(Math.cos(this.cameraRig.walkYaw), -0.35, Math.sin(this.cameraRig.walkYaw));
    }
    this.smokeDirVec.normalize();

    return {
      originX: Number(this.smokeOriginVec.x.toFixed(4)),
      originY: Number(this.smokeOriginVec.y.toFixed(4)),
      originZ: Number(this.smokeOriginVec.z.toFixed(4)),
      dirX: Number(this.smokeDirVec.x.toFixed(4)),
      dirY: Number(this.smokeDirVec.y.toFixed(4)),
      dirZ: Number(this.smokeDirVec.z.toFixed(4)),
      targetX: Number(tx.toFixed(4)),
      targetZ: Number(tz.toFixed(4)),
    };
  }

  private enterSmokeAim(): boolean {
    if (!this.canStartSmokeAim(false)) return false;
    this.sound.unlock();
    this.sound.playUiTick();
    this.smokeAimActive = true;
    this.stage.disruption.setSmokeReticle(
      this.computeSmokeAimTarget(this.smokeAimPointer?.x, this.smokeAimPointer?.y),
    );
    this.syncHud();
    return true;
  }

  private cancelSmokeAim(silent = false): void {
    if (!this.smokeAimActive) return;
    this.smokeAimActive = false;
    this.stage.disruption.setSmokeReticle(null);
    if (!silent) {
      this.syncHud();
    }
  }

  private confirmSmokeAim(): boolean {
    if (!this.smokeAimActive) return false;
    if (!this.canStartSmokeAim(true) || !this.game || !this.session?.disrupt) {
      this.cancelSmokeAim(false);
      return false;
    }
    const aim = this.computeSmokeAimTarget(this.smokeAimPointer?.x, this.smokeAimPointer?.y);
    const sight = this.currentDisruptionSightline();
    const shooterSeat = this.game.turn;
    const shooterMotion = this.lastResolvedAvatars.find((r) => r.seat === shooterSeat);
    const shooterActivity =
      shooterSeat === this.seat && this.feather.active
        ? 'feathering'
        : shooterMotion?.activity;
    const actorSeat = this.seat ?? 0;

    this.smokeAimActive = false;
    this.stage.disruption.setSmokeReticle(null);
    this.disruption.startPredictedSmoke(actorSeat, performance.now() / 1000, this.avatarMotion, aim);
    const ok = this.session.disrupt(
      'smoke',
      undefined,
      undefined,
      sight,
      actorSeat,
      shooterActivity,
      aim,
    );
    if (!ok) {
      this.disruption.cancelPredictedSmoke(actorSeat, this.avatarMotion);
    }
    this.syncHud();
    return ok;
  }

  triggerDisruption(kind: DisruptionKind): boolean {
    if (kind === 'smoke') {
      return this.smokeAimActive ? this.confirmSmokeAim() : this.enterSmokeAim();
    }
    if (
      !this.account.isLoggedIn() ||
      this.paused ||
      this.screen !== 'table' ||
      this.hud.isHubOpen() ||
      this.role !== 'player' ||
      this.mode === 'exam' ||
      this.mode === 'ghost' ||
      this.mode === 'daily' ||
      !this.game ||
      !this.session?.disrupt ||
      this.game.phase === 'over' ||
      this.phase.kind === 'stroke' ||
      this.phase.kind === 'frameOver' ||
      this.phase.kind === 'decide'
    ) {
      return false;
    }
    if (this.mode !== 'practice' && this.seat !== null && this.game.turn === this.seat) {
      return false;
    }
    this.cancelSmokeAim(true);
    this.sound.unlock();
    const sight = this.currentDisruptionSightline();
    const shooterSeat = this.game.turn;
    const shooterMotion = this.lastResolvedAvatars.find((r) => r.seat === shooterSeat);
    const shooterActivity =
      shooterSeat === this.seat && this.feather.active
        ? 'feathering'
        : shooterMotion?.activity;
    const actorSeat = this.seat ?? 0;
    const preferredBall =
      this.hoveredBall > CUE && this.game.on[this.hoveredBall] ? this.hoveredBall : undefined;
    return this.session.disrupt(kind, preferredBall, undefined, sight, actorSeat, shooterActivity);
  }

  debugTriggerDisruption(seat: number, kind: DisruptionKind): boolean {
    if (!this.game || !this.session?.disrupt || this.screen !== 'table') return false;
    return this.session.disrupt(kind, undefined, undefined, this.currentDisruptionSightline(), seat, 'aiming');
  }

  triggerChalk(): boolean {
    if (
      !this.account.isLoggedIn() ||
      this.paused ||
      this.screen !== 'table' ||
      this.hud.isHubOpen() ||
      !this.game ||
      this.game.phase === 'over'
    ) {
      return false;
    }
    if (this.chalkMotion.active && this.chalkMotion.stage !== 'cancel') {
      const hit = this.chalkMotion.triggerRhythm();
      if (hit) {
        this.sound.playUiTick();
        this.syncHud();
      }
      return hit;
    }
    if (!this.canChalkInCurrentPhase()) return false;
    if (this.myChalkStock() <= 0) {
      this.hud.showToast('巧克块已磕光，本局无法再擦粉或抖粉！', 2200);
      return false;
    }
    this.feather.stop();
    this.sound.unlock();
    if (!this.chalkMotion.start()) return false;
    this.chalkDustAccum = 0;
    this.syncHud();
    return true;
  }

  private myChalkLevel(): number {
    if (this.seat === null) return CHALK_INITIAL;
    if (this.optimisticChalk !== null) return this.optimisticChalk;
    if (!this.game) return CHALK_INITIAL;
    const raw = this.game.chalk[this.seat];
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : CHALK_INITIAL;
  }

  private myChalkStock(): number {
    if (this.seat === null || !this.game) return CHALK_STOCK_INITIAL;
    const raw = this.game.chalkStock?.[this.seat];
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : CHALK_STOCK_INITIAL;
  }

  private myTipHealth(): number {
    const raw = this.account.getCueMaintenance().tipHealth;
    return typeof raw === 'number' && Number.isFinite(raw) ? THREE.MathUtils.clamp(raw / 100, 0, 1) : 1;
  }

  private currentInputContext(): InputContextKind {
    return resolveInputContext({
      screen: this.screen,
      phaseKind: this.phase.kind,
      cameraMode: this.cameraRig.mode,
    });
  }

  private canChalkInCurrentPhase(): boolean {
    if (this.role !== 'player' || !this.game || this.game.phase === 'over') return false;
    return (
      (this.phase.kind === 'aim' &&
        !this.phase.drawing &&
        (this.phase.stance === 'down' || this.phase.stance === 'walk')) ||
      (this.phase.kind === 'wait' && this.phase.stance === 'walk') ||
      (this.phase.kind === 'stroke' &&
        this.cameraRig.mode === 'walk' &&
        (this.strokeFollowStarted || this.isWatchingOtherStroke(this.phase.seat, this.phase.replay)))
    );
  }

  private commitChalk(delta: number): void {
    if (this.role !== 'player' || !this.session || !(delta > 0)) return;
    if (this.myChalkStock() <= 0) {
      this.hud.showToast('巧克块已磕光，本局无法再擦粉或抖粉！', 2200);
      return;
    }
    this.optimisticChalk = applyChalk(this.myChalkLevel(), delta);
    this.session.chalk(delta);
  }

  private scrubChalk(impulse: number): void {
    if (
      !this.account.isLoggedIn() ||
      this.paused ||
      this.screen !== 'table' ||
      this.hud.isHubOpen() ||
      !this.game ||
      this.game.phase === 'over'
    ) {
      return;
    }
    if (!this.chalkMotion.active || this.chalkMotion.stage === 'cancel') {
      if (!this.triggerChalk()) return;
    }
    const wasHit = this.chalkMotion.rhythmHit;
    const scrubbed = this.chalkMotion.scrub(impulse);
    if (scrubbed && !wasHit && this.chalkMotion.rhythmHit) {
      this.sound.playUiTick();
    }
  }

  private cancelChalk(): void {
    if (!this.chalkMotion.cancelable) return;
    const delta = this.chalkMotion.cancel();
    if (delta > 0) {
      this.commitChalk(delta);
    }
    this.syncHud();
  }

  private maybeAutoChalk(threshold: number): void {
    if (
      this.settings.autoChalk &&
      this.game &&
      this.game.phase !== 'over' &&
      this.myChalkStock() > 0 &&
      this.myChalkLevel() < threshold
    ) {
      this.commitChalk(1);
    }
  }

  private currentSpec(): VariantSpec {
    return getVariant(this.variant);
  }

  private currentTableSpec(): TableSpec {
    return resolveTableSpec(this.variant, this.activeTableTier);
  }

  private currentInHandZone(): InHandZone {
    const spec = this.currentSpec();
    return this.game?.inHandZone ?? (spec.table.marking === 'baulkD' ? 'd' : 'kitchen');
  }

  private resolvePhysicsForShot(
    state: GameState,
    seat: number,
    maintenanceOverride?: CueMaintenanceState,
  ): CuePhysicsProfile {
    const setupMode = this.session?.setupMode ?? this.activeSetupMode;
    const bag =
      this.session?.seatBags[seat] ?? (seat === this.seat ? this.account.getCueBag() : DEFAULT_CUE_BAG);
    const maintenance =
      maintenanceOverride ??
      this.session?.seatMaintenance[seat] ??
      (seat === this.seat ? this.account.getCueMaintenance() : FULL_CUE_MAINTENANCE);
    const isBreakShot = state.shotNo === 0 && getVariant(state.variant).family !== 'snooker';
    return resolveShotPhysics(setupMode, bag, isBreakShot, maintenance);
  }

  private maxActiveCueSpeed(): number {
    const baseMax = this.currentTableSpec().maxCueSpeed;
    if (!this.game || this.seat === null) return baseMax;
    const physics = this.resolvePhysicsForShot(this.game, this.seat);
    return physics.maxCueSpeedScale === 1 ? baseMax : baseMax * physics.maxCueSpeedScale;
  }

  private setActiveVariant(variant: GameVariant, playerCount?: number, tableTier?: TableTierId): void {
    const spec = getVariant(variant);
    const count =
      playerCount !== undefined && spec.supportedPlayers.includes(playerCount)
        ? playerCount
        : spec.defaultPlayers;
    const nextTier = tableTier ?? this.activeTableTier;
    const changed = variant !== this.variant || nextTier !== this.activeTableTier;
    this.variant = variant;
    this.playerCount = count;
    this.activeTableTier = nextTier;
    if (changed) {
      const tableSpec = resolveTableSpec(variant, nextTier);
      this.world = World.forVariant(variant, nextTier);
      this.bedPlane.constant = -tableSpec.ballR;
      this.stage.setTableConfig(variant, nextTier, this.settings.clothStyle);
      this.cameraRig.setTableSpec(tableSpec);
      this.sound.setTableStyle(tableStyleForVariant(variant));
    }
  }

  private buildTrophyRoomState(): TrophyRoomState {
    const user = this.account.getUser();
    const unlocks = this.account.getUnlocks();
    const unlockedCues = unlocks.cues.filter((c) => c.unlocked).map((c) => c.id);
    let passedExams = 0;
    let bestExamGrade: ExamGrade = 'none';
    if (user) {
      for (const id of EXAM_IDS) {
        const rec = user.economy.examBest[id];
        if (rec && EXAM_GRADE_RANK[rec.bestGrade] >= EXAM_GRADE_RANK.bronze) {
          passedExams += 1;
          if (EXAM_GRADE_RANK[rec.bestGrade] > EXAM_GRADE_RANK[bestExamGrade]) {
            bestExamGrade = rec.bestGrade;
          }
        }
      }
    }
    return {
      unlockedCues,
      trophies: user ? user.economy.trophies : [],
      bestSnookerBreak: user?.stats.bestSnookerBreak ?? 0,
      centuries: user?.stats.centuries ?? 0,
      maximum147s: user?.stats.maximum147s ?? 0,
      bigGolds: user?.stats.bigGolds ?? 0,
      passedExams,
      bestExamGrade,
      orderOfMerit: user?.economy.orderOfMerit ?? 0,
      username: user?.username ?? 'CLUB HOUSE',
    };
  }

  private syncExamTargetZone(): void {
    const z =
      this.mode === 'exam' && this.activeExam && !this.activeExam.finished
        ? this.activeExam.step.targetZone
        : undefined;
    if (z) {
      this.stage.effects.setTargetZone(true, z.x, z.z, z.r);
    } else {
      this.stage.effects.setTargetZone(false, 0, 0, 0);
    }
  }

  private clearModeStates(): void {
    this.activeExam = null;
    this.activeGhost = null;
    this.pendingGhostNextGame = null;
    this.activeDaily = null;
    this.activeTour = null;
    this.activeHandicapPlan = null;
    this.stage.effects.setTargetZone(false, 0, 0, 0);
  }

  private resetMatchTelemetry(): void {
    this.matchShots = 0;
    this.matchPots = 0;
    this.matchTpaMade = 0;
    this.matchTpaErrors = 0;
    this.matchLongAttempts = 0;
    this.matchLongMade = 0;
    this.matchSafetyAttempts = 0;
    this.matchSafetySuccesses = 0;
    this.matchHighlights = [];
    this.matchChipsDelta = 0;
    this.lastShotTags = [];
  }

  private buildMatchTelemetrySummary(): MatchTelemetrySummary {
    return {
      pots: this.matchPots,
      shots: this.matchShots,
      tpa: computeTpa(this.matchTpaMade, this.matchTpaErrors),
      tpaMade: this.matchTpaMade,
      tpaErrors: this.matchTpaErrors,
      longPotMade: this.matchLongMade,
      longPotAttempts: this.matchLongAttempts,
      safetySuccesses: this.matchSafetySuccesses,
      safetyAttempts: this.matchSafetyAttempts,
      highlights: this.matchHighlights.slice(0, 6),
      chipsDelta: this.matchChipsDelta,
    };
  }

  private setupShowcaseRack(): void {
    const rack = newFrame(147, 0, new Array<number>(this.playerCount).fill(0), 1, {
      variant: this.variant,
      playerCount: this.playerCount,
    });
    const [cx, cz] = defaultCuePlacement(rack);
    rack.xz[0] = cx;
    rack.xz[1] = cz;
    rack.on[CUE] = true;
    this.world.setLayout(rack.xz, rack.on);
    this.stage.balls.clearVisualOverrides();
    this.stage.balls.sync(this.world, 1 / 60);
    this.feather.stop();
    this.chalkMotion.stopImmediate();
    this.chalkDustAccum = 0;
    this.strokeMotion = null;
    this.strokeBridgePlacement = null;
    this.strokeImpacted = false;
    this.strokeFollowStarted = false;
    this.strokeStage = 'done';
    this.cameraRig.setSightFocus(false);
    this.stage.cue.hide();
    this.stage.rivalCue.hide();
    this.stage.setCueStyle(this.settings.cueStyle);
    this.stage.setChalkBrand(this.settings.chalkId);
    this.stage.setRestStyle(this.settings.restStyle);
    this.stage.cue.setChalkLevel(CHALK_INITIAL);
    this.stage.cue.setTipHealth(this.myTipHealth());
    this.stage.setHandGesture(this.settings.handGesture);
    this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
    this.stage.bridgeHand.hide();
    this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    this.stage.avatars.hideAll();
    this.resetRefereePresentation();
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.setTargetZone(false, 0, 0, 0);
    this.stage.effects.clearHighlights();
    this.stage.room.scoreboard.draw(null, getVariant(this.variant).shortNameEn);
    this.cameraRig.mode = 'menu';
    this.lastCueShadowSig = Number.NaN;
    this.lastPlaceShadowKey = '';
    this.engine.markShadowsDirty();
  }

  private applyViewportProfile(sync: boolean): void {
    const prev = this.viewport;
    const next = readViewportProfile();
    this.viewport = next;
    this.uiRoot.dataset.layout = next.tier;
    this.uiRoot.dataset.input = next.touchCapable ? 'touch' : 'mouse';
    this.cameraRig.setAspect(next.aspect);
    if (
      sync &&
      (prev.tier !== next.tier ||
        prev.touchCapable !== next.touchCapable ||
        prev.compactHud !== next.compactHud)
    ) {
      this.syncHud();
    }
  }

  private resetAvatars(playerCount = this.playerCount): void {
    this.avatarMotion.reset(playerCount);
    for (let i = 0; i < MAX_AVATAR_SEATS; i++) {
      this.avatarInertializers[i]?.reset();
      this.avatarLocomotionSolvers[i]?.reset();
      this.avatarGazeControllers[i]?.reset();
      this.avatarPropWeights[i] = undefined;
      this.lastAvatarActivity[i] = null;
      this.lastAvatarEmote[i] = null;
    }
    this.seatHasNativePresence.clear();
    this.lastResolvedAvatars = [];
    this.lastAvatarFades = [];
    this.lastAvatarShadowAt = 0;
    this.lastAvatarShadowSalt = Number.NaN;
    this.idleAimSeconds = 0;
    this.lastAiIdleHurryAt = 0;
    this.lastAimTrackKey = '';
    this.lastLocalWalkX = Number.NaN;
    this.lastLocalWalkZ = Number.NaN;
    this.walkMoveHoldUntil = 0;
  }

  private clearAllStrokeOverrides(): void {
    for (let i = 0; i < MAX_AVATAR_SEATS; i++) {
      this.avatarMotion.setStrokeOverride(i, null);
    }
  }

  private isSoloMode(): boolean {
    return (
      this.mode === 'practice' ||
      this.mode === 'exam' ||
      this.mode === 'ghost' ||
      this.mode === 'daily'
    );
  }

  private activeFirstPersonSeat(): number | null {
    return this.phase.kind === 'stroke' && this.phase.replay ? this.phase.seat : this.seat;
  }

  private isWatchingOtherStroke(seat: number, replay: boolean): boolean {
    return !replay && (this.role === 'spectator' || seat !== this.seat);
  }

  private syncAvatarPool(): void {
    if (this.screen !== 'table' || this.isSoloMode()) {
      this.stage.avatars.hideAll();
      return;
    }
    const seatBags = this.session?.seatBags ?? [];
    const effectivePlayers: PlayerInfo[] = this.players.map((p, i) => {
      const bag = seatBags[i];
      const bagCueStyle = bag && isCueStyleId(bag.cueStyle) ? bag.cueStyle : undefined;
      const cueStyle: CueStyleId =
        this.activeSetupMode === 'open'
          ? (bagCueStyle ?? p.cueStyle ?? 'classic')
          : (p.cueStyle ?? bagCueStyle ?? 'classic');
      return { ...p, cueStyle };
    });
    this.stage.avatars.syncPlayers(effectivePlayers, this.activeFirstPersonSeat());
    for (let i = 0; i < effectivePlayers.length; i++) {
      const bag = seatBags[i];
      const chalkColor = bag ? getChalkBrand(bag.chalkId).color : null;
      this.stage.avatars.setSeatChalkColor(i, chalkColor);
    }
    this.stage.refreshAvatarEnvMaterials();
    if (this.game) {
      for (let i = 0; i < this.game.chalk.length; i++) {
        this.stage.avatars.setSeatChalkLevel(i, this.game.chalk[i] ?? CHALK_INITIAL);
      }
    }
  }

  private scheduleEmoteCooldownSync(): void {
    if (this.emoteCooldownTimer !== null) {
      clearTimeout(this.emoteCooldownTimer);
      this.emoteCooldownTimer = null;
    }
    const waitMs = Math.max(0, this.localEmoteCooldownUntil - performance.now()) + 30;
    this.emoteCooldownTimer = setTimeout(() => {
      this.emoteCooldownTimer = null;
      this.syncHud();
    }, waitMs);
  }

  private isSeatHeadOnScreen(seat: number): boolean {
    const avatar = this.stage.avatars.getSeat(seat);
    if (!avatar || !avatar.isVisible()) return false;
    const head = avatar.getBoneNode('head').position;
    this.tmpVec.copy(head).project(this.stage.camera);
    return (
      Math.abs(this.tmpVec.x) <= 0.96 &&
      Math.abs(this.tmpVec.y) <= 0.96 &&
      this.tmpVec.z >= -1 &&
      this.tmpVec.z <= 1
    );
  }

  private handleEmoteEvent(ev: EmoteEvent): void {
    if (this.screen !== 'table') return;
    this.avatarMotion.triggerEmote(ev.seat, ev.emote);
    const def = getEmoteDef(ev.emote);
    if (ev.seat === this.seat) {
      const isEtiquetteReply = ev.emote === 'apologize' && this.pendingEtiquetteReply;
      if (ev.emote === 'apologize') {
        this.pendingEtiquetteReply = false;
      }
      if (!isEtiquetteReply) {
        this.localEmoteCooldownUntil = Math.max(this.localEmoteCooldownUntil, performance.now() + EMOTE_COOLDOWN_MS);
        this.scheduleEmoteCooldownSync();
        this.hud.showToast(`已发送表情：${def.labelZh}`, 1600);
      }
      this.syncHud();
      return;
    }
    if (!this.settings.muteOpponentEmotes || def.etiquette) {
      this.sound.playUiTick();
      if (!this.isSeatHeadOnScreen(ev.seat)) {
        const name = this.players[ev.seat]?.name || `Player ${ev.seat + 1}`;
        this.hud.showToast(`${name}：${def.labelZh}`, 1800);
      }
    }
  }

  private handleEtiquetteEvent(ev: EtiquetteResolutionEvent): void {
    if (this.screen !== 'table') return;
    this.flukeApology.clear();
    const isLocal = ev.seat === this.seat;
    if (isLocal && ev.kind === 'snubbed') {
      this.localMatchHadFlukeSnub = true;
    }
    if (ev.kind === 'snubbed' && ev.sanctionLevel !== 0) {
      this.sound.playCrowdSigh(ev.sanctionLevel);
    }
    const name = this.players[ev.seat]?.name || `Player ${ev.seat + 1}`;
    const feedback = formatEtiquetteFeedback(ev, name, isLocal);
    this.hud.showToast(feedback.message, feedback.durationMs);
    if ((this.mode === 'ai' || this.mode === 'tour') && isLocal && this.account.isLoggedIn()) {
      void this.recordLocalEvent({
        kind: 'etiquette',
        recordId: `${this.localSessionId}:m${this.localMatchSeq}:${ev.id}:${ev.kind}`,
        variant: this.variant,
        mode: this.mode,
        outcome: ev.kind,
        reason: ev.reason,
      });
      void this.flushPendingLocalMatchEvent();
    } else if (this.mode === 'online' && this.role === 'player' && this.account.isLoggedIn()) {
      if (this.phase.kind === 'frameOver' && this.phase.matchWinner >= 0) {
        void this.syncOnlineProfileAfterEvent(true, true);
      } else if (isLocal) {
        void this.account.refreshProfile().then(() => this.syncHud());
      }
    }
    this.syncHud();
  }

  private flushPendingLocalMatchEvent(): Promise<void> {
    const ev = this.pendingLocalMatchEvent;
    if (!ev) return Promise.resolve();
    this.pendingLocalMatchEvent = null;
    return this.recordLocalEvent(
      {
        ...ev,
        hadFlukeSnub: this.localMatchHadFlukeSnub,
      },
      true,
    );
  }

  private async flushPendingLocalProgress(): Promise<void> {
    this.session?.flushPendingFluke?.();
    if (this.pendingLocalMatchEvent) {
      if (this.flukeApology.getPending()) {
        this.localMatchHadFlukeSnub = true;
      }
      await this.flushPendingLocalMatchEvent();
    }
    await this.lastLocalProgressPromise;
  }

  private resetTransientState(): void {
    this.waitStance = 'walk';
    this.lastPosture = 'walk';
    this.preOverheadPosture = 'walk';
    this.activeShotClock = null;
    this.localClockPausedAt = null;
    this.lastShotClockTickKey = '';
    this.hud.setShotClockDisplay(null, false);
    this.phase = { kind: 'wait', stance: 'walk', aiThinking: false };
    this.cameraRig.resetWalkInitialized();
    this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    this.feather.stop();
    this.chalkMotion.stopImmediate();
    this.chalkDustAccum = 0;
    this.optimisticChalk = null;
    this.lowChalkHintShown = false;
    this.lastChalkHudSyncKey = '';
    this.strokePreState = null;
    this.strokeElapsed = 0;
    this.strokeMotion = null;
    this.strokeBridgePlacement = null;
    this.strokeImpacted = false;
    this.strokeFollowStarted = false;
    this.strokeStage = 'done';
    this.strokeStartPull = 0.02;
    this.strokeAlreadyDrawn = false;
    this.restPreference = 'auto';
    this.strokeRestPreference = 'auto';
    this.currentBridgePosture = 'open';
    this.currentBridgeRailSide = 0;
    this.currentUsingRest = false;
    this.simAccum = 0;
    this.rivalPose = null;
    this.presenceSeq = 0;
    this.localEmoteCooldownUntil = 0;
    this.pendingEtiquetteReply = false;
    this.flukeApology.clear();
    if (this.emoteCooldownTimer !== null) {
      clearTimeout(this.emoteCooldownTimer);
      this.emoteCooldownTimer = null;
    }
    this.smokeAimActive = false;
    this.smokeAimPointer = null;
    this.resetAvatars(this.playerCount);
    this.disruption.clearTransient(this.stage);
    this.stage.effects.clearChalkPool();
    this.placedCue = null;
    this.hoveredBall = -1;
    this.fineAim = false;
    this.lastPlaceShadowKey = '';
    this.spaceCharging = false;
    this.clearShiftPullState();
    this.applyGestureActions(this.gestures.reset());
    this.cameraRig.setSightFocus(false);
    this.stage.setHandGesture(this.settings.handGesture);
    this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
    this.stage.bridgeHand.hide();
    this.stage.avatars.hideAll();
    this.resetRefereePresentation();
    this.stage.rivalTag.visible = false;
    this.stage.rivalCue.hide();
    this.sound.updateRoll(0);
  }

  private handleAccountChange(): void {
    const user = this.account.getUser();
    const nextLoadout = user ? sanitizeLoadout(user) : DEFAULT_LOADOUT;
    const changed =
      this.settings.cueStyle !== nextLoadout.cueStyle ||
      this.settings.breakCue !== nextLoadout.breakCue ||
      this.settings.tipId !== nextLoadout.tipId ||
      this.settings.chalkId !== nextLoadout.chalkId ||
      this.settings.restStyle !== nextLoadout.restStyle ||
      this.settings.clothStyle !== nextLoadout.clothStyle ||
      this.settings.handGesture !== nextLoadout.handGesture ||
      this.settings.bridgeAccessory !== nextLoadout.bridgeAccessory ||
      this.settings.cigaretteId !== (nextLoadout.cigaretteId ?? DEFAULT_SETTINGS.cigaretteId);
    if (changed) {
      this.settings = {
        ...this.settings,
        cueStyle: nextLoadout.cueStyle,
        breakCue: nextLoadout.breakCue,
        tipId: nextLoadout.tipId,
        chalkId: nextLoadout.chalkId,
        restStyle: nextLoadout.restStyle,
        clothStyle: nextLoadout.clothStyle,
        handGesture: nextLoadout.handGesture,
        bridgeAccessory: nextLoadout.bridgeAccessory,
        cigaretteId: nextLoadout.cigaretteId ?? DEFAULT_SETTINGS.cigaretteId,
      };
      saveSettings(this.settings);
    }
    if (this.seat !== null) {
      this.session?.setSeatMaintenance?.(this.seat, this.account.getCueMaintenance());
      this.disruption.onLoadoutCigaretteChanged(this.seat, this.settings.cigaretteId, this.stage, this.seat);
    }
    this.applyLoadoutToStage();
    this.session?.sendLoadout?.(this.settings.cueStyle, this.settings.cigaretteId);
    this.syncHud();
  }

  private handleAccountUnlocks(newly: NewlyUnlocked): void {
    const notices = formatUnlockNotices(newly);
    if (notices.length === 0) return;
    this.sound.playApplause('polite');
    for (const notice of notices) {
      this.hud.showUnlockNotice(notice);
    }
  }

  private applyLoadoutToStage(): void {
    this.stage.setCueStyle(this.settings.cueStyle);
    this.stage.setChalkBrand(this.settings.chalkId);
    this.stage.setRestStyle(this.settings.restStyle);
    this.stage.setTableConfig(this.variant, this.activeTableTier, this.settings.clothStyle);
    if (this.phase.kind !== 'stroke' || this.phase.seat === this.seat) {
      this.stage.setHandGesture(this.settings.handGesture);
      this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
    }
    this.stage.syncTrophyRoom(this.buildTrophyRoomState());
    this.engine.markShadowsDirty();
  }

  private initLocalTracking(): void {
    this.localSessionSeq += 1;
    this.localSessionId = `local-${Date.now().toString(36)}-${this.localSessionSeq}`;
    this.localMatchSeq = 1;
    this.localShotSeq = 0;
    this.localPotStreak = 0;
    this.localFrameFouls = 0;
    this.localMatchHadFlukeSnub = false;
    this.pendingLocalMatchEvent = null;
    this.recordedLocalFrames.clear();
    this.recordedLocalMatches.clear();
    this.lastMatchSummary = null;
    this.lastShot = null;
    this.paused = false;
    this.resetMatchTelemetry();
  }

  private requireAuthenticatedUser(): UserProfile | null {
    return this.account.getUser();
  }

  private loadSavedOnlineSeatForUser(user: UserProfile | null) {
    if (!user) return null;
    const saved = loadSavedOnlineSeat();
    if (!saved) return null;
    return normalizeUsername(saved.name)?.key === user.key ? saved : null;
  }

  private startLocal(
    mode: 'practice' | 'ai',
    bestOf: number,
    difficulty: AiDifficulty,
    drill: PracticeDrill,
    variant: GameVariant = this.variant,
    playerCount: number = this.playerCount,
    tableTier: TableTierId = this.settings.tableTier,
    setupMode: SetupMode = this.settings.setupMode,
    shotClockSec?: ShotClockSec,
  ): void {
    const user = this.requireAuthenticatedUser();
    if (!user) return;
    this.sound.unlock();
    this.sound.playUiTick();
    this.clearModeStates();
    this.disposeSession();
    this.activeSetupMode = setupMode;
    this.activePracticeDrill = mode === 'practice' ? drill : 'standard';
    this.setActiveVariant(variant, playerCount, tableTier);
    this.resetTransientState();
    this.initLocalTracking();
    this.mode = mode;
    this.role = 'player';
    this.seat = 0;
    this.spectators = [];
    this.pendingOnlineKind = null;
    this.aiDifficulty = difficulty;
    const seatBags = Array.from({ length: this.playerCount }, (_, i) =>
      i === 0 ? this.account.getCueBag() : { ...DEFAULT_CUE_BAG },
    );
    const seatMaintenance = Array.from({ length: this.playerCount }, (_, i) =>
      i === 0 ? this.account.getCueMaintenance() : { ...FULL_CUE_MAINTENANCE },
    );
    this.session = new LocalSession(
      mode,
      user.username,
      bestOf,
      difficulty,
      drill,
      this.sessionCallbacks(),
      {
        variant: this.variant,
        playerCount: this.playerCount,
        localCueStyle: this.settings.cueStyle,
        localCigaretteId: this.settings.cigaretteId,
        tableTier: this.activeTableTier,
        setupMode: this.activeSetupMode,
        seatBags,
        seatMaintenance,
        shotClockSec: mode === 'ai' ? (shotClockSec ?? DEFAULT_SHOT_CLOCK_SEC) : 0,
        initialSportsmanship: mode === 'ai' ? user.sportsmanship : undefined,
      },
    );
  }

  private startExam(examId: ExamId): void {
    const user = this.requireAuthenticatedUser();
    if (!user) return;
    const def = getExamDef(examId);
    const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
    const step = createExamStep(examId, 0, seed);
    this.sound.unlock();
    this.sound.playUiTick();
    this.clearModeStates();
    this.disposeSession();
    this.activePracticeDrill = 'standard';
    this.resetTransientState();
    this.initLocalTracking();
    this.activeSetupMode = this.settings.setupMode;
    this.setActiveVariant(def.variant, 2, def.tableTier);
    this.mode = 'exam';
    this.role = 'player';
    this.seat = 0;
    this.spectators = [];
    this.pendingOnlineKind = null;
    this.activeExamSeed = seed;
    this.activeExam = {
      examId,
      stepIndex: 0,
      totalSteps: def.totalSteps,
      score: 0,
      step,
      lastFeedback: '',
      finished: false,
      grade: 'none',
    };
    this.session = new LocalSession(
      'practice',
      user.username,
      1,
      'club',
      'standard',
      this.sessionCallbacks(),
      {
        variant: def.variant,
        localCigaretteId: this.settings.cigaretteId,
        tableTier: def.tableTier,
        setupMode: this.activeSetupMode,
        seatBags: [this.account.getCueBag(), { ...DEFAULT_CUE_BAG }],
        seatMaintenance: [this.account.getCueMaintenance(), { ...FULL_CUE_MAINTENANCE }],
        initialState: step.state,
        customModeTag: 'exam',
        opponentNames: ['考官'],
      },
    );
    this.syncExamTargetZone();
    this.hud.showCallout({ title: def.title, subtitle: step.goalText, tone: 'gold' }, 2600);
  }

  private startGhost(
    ghostId: GhostId,
    raceTo: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
  ): void {
    const user = this.requireAuthenticatedUser();
    if (!user) return;
    const def = getGhostDef(ghostId);
    const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
    const { ghost, game } = createGhostMatch(ghostId, raceTo, tableTier, seed);
    this.sound.unlock();
    this.sound.playUiTick();
    this.clearModeStates();
    this.disposeSession();
    this.activePracticeDrill = 'standard';
    this.resetTransientState();
    this.initLocalTracking();
    this.activeSetupMode = setupMode;
    this.setActiveVariant(def.variant, 2, tableTier);
    this.mode = 'ghost';
    this.role = 'player';
    this.seat = 0;
    this.spectators = [];
    this.pendingOnlineKind = null;
    this.activeGhost = {
      ghost,
      lastFeedback: '开球后获得全场自由球，一杆清台即胜本盘！',
    };
    this.pendingGhostNextGame = null;
    this.session = new LocalSession(
      'practice',
      user.username,
      ghost.raceTo * 2 - 1,
      'club',
      'standard',
      this.sessionCallbacks(),
      {
        variant: def.variant,
        localCigaretteId: this.settings.cigaretteId,
        tableTier,
        setupMode,
        seatBags: [this.account.getCueBag(), { ...DEFAULT_CUE_BAG }],
        seatMaintenance: [this.account.getCueMaintenance(), { ...FULL_CUE_MAINTENANCE }],
        initialState: game,
        customModeTag: 'ghost',
        opponentNames: ['幽灵 (Ghost)'],
      },
    );
    this.hud.showCallout(
      { title: def.title, subtitle: `抢 ${ghost.raceTo} 盘 · 开球后全场自由球一杆清台`, tone: 'gold' },
      2500,
    );
  }

  private startDailyChallenge(): void {
    const user = this.requireAuthenticatedUser();
    if (!user) return;
    const spec = createDailyChallenge(todayUtcDateKey());
    this.sound.unlock();
    this.sound.playUiTick();
    this.clearModeStates();
    this.disposeSession();
    this.activePracticeDrill = 'standard';
    this.resetTransientState();
    this.initLocalTracking();
    this.activeSetupMode = this.settings.setupMode;
    this.setActiveVariant(spec.variant, 2, spec.tableTier);
    this.mode = 'daily';
    this.role = 'player';
    this.seat = 0;
    this.spectators = [];
    this.pendingOnlineKind = null;
    this.activeDaily = {
      spec,
      shotsTaken: 0,
      hadFoul: false,
      finished: false,
      cleared: false,
      grade: 'none',
    };
    this.session = new LocalSession(
      'practice',
      user.username,
      1,
      'club',
      'standard',
      this.sessionCallbacks(),
      {
        variant: spec.variant,
        localCigaretteId: this.settings.cigaretteId,
        tableTier: spec.tableTier,
        setupMode: this.activeSetupMode,
        seatBags: [this.account.getCueBag(), { ...DEFAULT_CUE_BAG }],
        seatMaintenance: [this.account.getCueMaintenance(), { ...FULL_CUE_MAINTENANCE }],
        initialState: spec.state,
        customModeTag: 'daily',
        opponentNames: ['每日标准'],
      },
    );
    this.hud.showCallout({ title: spec.title, subtitle: spec.subtitle, tone: 'gold' }, 2600);
  }

  private async startTourEvent(eventId: TourEventId, setupMode: SetupMode): Promise<void> {
    if (this.tourBuyInPending) return;
    this.tourBuyInPending = true;
    let shouldLaunch = false;
    try {
      await this.flushPendingLocalProgress();
      const user = this.requireAuthenticatedUser();
      if (!user) return;
      const ev = getTourEvent(eventId);
      if (user.economy.orderOfMerit < ev.minOrderOfMerit) {
        this.hud.showToast(`需要 ${ev.minOrderOfMerit} 奖金积分方可报名「${ev.title}」`, 2800);
        return;
      }
      if (ev.buyIn > 0 && user.economy.chips < ev.buyIn) {
        this.hud.showToast(
          `筹码不足（报名费 ${ev.buyIn} 筹码），可通过考级/幽灵赛/每日残局赚取或领取免费补贴`,
          3200,
        );
        return;
      }
      if (ev.buyIn > 0) {
        const buyInRes = await this.account.enterTourEvent(eventId);
        if (!buyInRes) {
          const reason = this.account.getLastProgressError();
          const msg =
            reason === 'insufficient_chips'
              ? `报名扣费失败：筹码不足（需 ${ev.buyIn} 筹码）`
              : reason === 'insufficient_merit'
                ? `报名失败：需要 ${ev.minOrderOfMerit} 奖金积分方可报名「${ev.title}」`
                : `报名「${ev.title}」未通过服务端校验，请稍后重试`;
          this.hud.showToast(msg, 3000);
          this.syncHud();
          return;
        }
      }
      shouldLaunch = true;
    } finally {
      this.tourBuyInPending = false;
    }
    if (!shouldLaunch) return;

    const run = createTourRun(eventId);
    this.activeTourSetupMode = setupMode;
    this.launchTourRound(run, setupMode);
  }

  private launchTourRound(run: ActiveTourState['run'], setupMode: SetupMode): void {
    const user = this.requireAuthenticatedUser();
    if (!user) return;
    const ev = getTourEvent(run.eventId);
    const opp = ev.opponents[run.round];
    this.sound.unlock();
    this.sound.playUiTick();
    this.clearModeStates();
    this.disposeSession();
    this.activeSetupMode = setupMode;
    this.activePracticeDrill = 'standard';
    this.setActiveVariant(ev.variant, 2, ev.tableTier);
    this.resetTransientState();
    this.initLocalTracking();
    this.mode = 'tour';
    this.role = 'player';
    this.seat = 0;
    this.spectators = [];
    this.pendingOnlineKind = null;
    this.aiDifficulty = opp.difficulty;
    this.activeTour = { run };
    this.session = new LocalSession(
      'ai',
      user.username,
      ev.bestOf,
      opp.difficulty,
      'standard',
      this.sessionCallbacks(),
      {
        variant: ev.variant,
        localCueStyle: this.settings.cueStyle,
        localCigaretteId: this.settings.cigaretteId,
        tableTier: ev.tableTier,
        setupMode,
        seatBags: [this.account.getCueBag(), { ...DEFAULT_CUE_BAG }],
        seatMaintenance: [this.account.getCueMaintenance(), { ...FULL_CUE_MAINTENANCE }],
        opponentNames: [opp.name],
        initialSportsmanship: user.sportsmanship,
      },
    );
    const roundTitle = run.round === 0 ? '1/4 决赛' : run.round === 1 ? '半决赛' : '冠军决赛';
    this.hud.showCallout(
      { title: `${ev.title} · ${roundTitle}`, subtitle: `对阵 ${opp.name} (${opp.styleTag})`, tone: 'gold' },
      2600,
    );
  }

  private advanceTourRound(): void {
    if (this.mode !== 'tour' || !this.activeTour || this.activeTour.run.completed) return;
    this.launchTourRound(this.activeTour.run, this.activeTourSetupMode);
  }

  private retryChallenge(): void {
    if (this.mode === 'exam' && this.activeExam) {
      this.startExam(this.activeExam.examId);
    } else if (this.mode === 'ghost' && this.activeGhost) {
      this.startGhost(
        this.activeGhost.ghost.ghostId,
        this.activeGhost.ghost.raceTo,
        this.activeGhost.ghost.tableTier,
        this.activeSetupMode,
      );
    } else if (this.mode === 'daily') {
      this.startDailyChallenge();
    } else if (this.mode === 'tour' && this.activeTour) {
      void this.startTourEvent(this.activeTour.run.eventId, this.activeTourSetupMode);
    }
  }

  private handleNextFrame(): void {
    if (this.mode === 'ghost' && this.activeGhost) {
      if (this.activeGhost.ghost.over) {
        this.retryChallenge();
        return;
      }
      this.lastMatchSummary = null;
      const g = this.activeGhost.ghost;
      let nextGame = this.pendingGhostNextGame;
      this.pendingGhostNextGame = null;
      if (!nextGame) {
        const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
        nextGame = newFrame(seed, 0, [g.playerRacks, g.ghostRacks], g.rackNo, {
          variant: getGhostDef(g.ghostId).variant,
          playerCount: 2,
        });
      }
      this.session?.replaceState?.(nextGame);
      this.hud.showCallout(
        {
          title: `幽灵赛 第 ${g.rackNo} 盘`,
          subtitle: `比分 你 ${g.playerRacks} : ${g.ghostRacks} 幽灵 (抢 ${g.raceTo})`,
          tone: 'gold',
        },
        1900,
      );
      return;
    }

    if (this.mode === 'tour' && this.activeTour) {
      if (this.phase.kind === 'frameOver' && this.phase.matchWinner >= 0) {
        if (!this.activeTour.run.completed) {
          this.session?.flushPendingFluke?.();
          void this.flushPendingLocalMatchEvent();
          this.advanceTourRound();
        } else {
          void this.startTourEvent(this.activeTour.run.eventId, this.activeTourSetupMode);
        }
        return;
      }
      this.lastMatchSummary = null;
      this.session?.next();
      return;
    }

    if (this.mode === 'exam' || this.mode === 'daily') {
      this.retryChallenge();
      return;
    }

    const wasAiRematch = this.mode === 'ai' && this.phase.kind === 'frameOver' && this.phase.matchWinner >= 0;
    const wasOnlineRematch = this.mode === 'online' && this.phase.kind === 'frameOver' && this.phase.matchWinner >= 0;
    this.lastMatchSummary = null;
    this.session?.next();
    if (wasAiRematch) {
      this.localMatchSeq += 1;
      this.localMatchHadFlukeSnub = false;
      this.pendingLocalMatchEvent = null;
      this.recordedLocalFrames.clear();
      this.resetMatchTelemetry();
      const latestSr = this.account.getUser()?.sportsmanship;
      if (latestSr) {
        this.session?.syncSportsmanship?.(latestSr);
      }
    } else if (wasOnlineRematch) {
      this.resetMatchTelemetry();
    }
  }

  private startOnline(request: OnlineStartRequest): void {
    const user = this.requireAuthenticatedUser();
    if (!user) return;
    this.sound.unlock();
    this.sound.playUiTick();
    this.clearModeStates();
    this.disposeSession();
    this.activePracticeDrill = 'standard';
    this.resetTransientState();
    this.resetMatchTelemetry();
    if (request.kind === 'create' && request.variant) {
      this.setActiveVariant(request.variant, request.playerCount, request.tableTier ?? this.settings.tableTier);
      this.activeSetupMode = request.setupMode ?? this.settings.setupMode;
    }
    this.mode = 'online';
    this.role = request.kind === 'spectate' ? 'spectator' : 'player';
    this.seat = request.kind === 'spectate' ? null : 0;
    this.spectators = [];
    this.spectatorStance = 'broadcast';
    this.pendingOnlineKind = request.kind;
    this.lastMatchSummary = null;
    this.lastShot = null;
    this.paused = false;
    const resolvedAction: OnlineConnectAction =
      request.kind === 'create' || request.kind === 'join'
        ? {
            ...request,
            name: user.username,
            cueBag: this.account.getCueBag(),
            cueStyle: this.settings.cueStyle,
            cigaretteId: this.settings.cigaretteId,
          }
        : { ...request, name: user.username };
    this.session = new OnlineSession(resolvedAction, this.sessionCallbacks());
  }

  private returnToMenu(playSound = true): void {
    if (playSound) this.sound.playUiTick();
    if (this.mode === 'online' && this.role === 'player') clearSavedOnlineSeat();
    this.clearModeStates();
    this.keys.clear();
    this.disposeSession();
    this.activePracticeDrill = 'standard';
    this.resetTransientState();
    this.activeSetupMode = this.settings.setupMode;
    this.setActiveVariant(this.variant, this.playerCount, this.settings.tableTier);
    this.screen = 'menu';
    this.role = 'player';
    this.seat = 0;
    this.roomCode = '';
    this.players = [];
    this.spectators = [];
    this.pendingOnlineKind = null;
    this.game = null;
    this.roomCode = '';
    this.players = [];
    this.connection = 'offline';
    this.rttMs = 0;
    this.paused = false;
    this.lastShot = null;
    this.lastMatchSummary = null;
    this.setupShowcaseRack();
    this.syncHud();
  }

  private disposeSession(): void {
    if (this.pendingLocalMatchEvent) {
      if (this.flukeApology.getPending()) {
        this.localMatchHadFlukeSnub = true;
      }
      this.flushPendingLocalMatchEvent();
    }
    this.flukeApology.clear();
    this.session?.dispose();
    this.session = null;
  }

  private pickRivalName(players: readonly PlayerInfo[], mySeat: number | null): string | null {
    if (this.game && (mySeat === null || this.game.turn !== mySeat) && players[this.game.turn]?.name) {
      return players[this.game.turn].name;
    }
    for (let i = 0; i < players.length; i++) {
      if ((mySeat === null || i !== mySeat) && players[i]?.name) return players[i].name;
    }
    return null;
  }

  private sessionCallbacks() {
    return {
      onRoom: (room: RoomSnapshot) => {
        this.activeSetupMode = room.setupMode;
        this.activeHandicapPlan = room.handicapPlan;
        this.setActiveVariant(room.variant, room.playerCount, room.tableTier);
        this.roomCode = room.code;
        this.role = room.role;
        this.seat = room.seat;
        this.bestOf = room.bestOf;
        this.players = room.players;
        this.spectators = room.spectators;
        this.pendingOnlineKind = null;
        if (this.mode !== 'practice') this.activePracticeDrill = 'standard';
        this.resetAvatars(room.playerCount);
        this.resetRefereePresentation();
        this.flukeApology.syncPending(room.pendingFluke ?? null, room.serverNow);
        this.activeShotClockSec = room.shotClockSec ?? 0;
        this.activeShotClock = room.shotClock ?? null;
        this.localClockPausedAt = null;
        this.lastShotClockTickKey = '';
        this.smokeAimActive = false;
        this.disruption.clearTransient(this.stage);
        this.stage.effects.clearChalkPool();
        this.disruption.syncStates(
          room.disruptionSeats,
          room.playerCount,
          room.players.map((p) => p.cigaretteId),
          this.stage,
          room.seat,
          room.setupMode,
        );
        if (room.presences) {
          const nowSec = performance.now() / 1000;
          for (let i = 0; i < room.presences.length; i++) {
            const p = room.presences[i];
            if (p) {
              this.seatHasNativePresence.add(i);
              this.avatarMotion.pushPresence(i, p, nowSec);
            }
          }
        }
        this.avatarMotion.clearAllActions();
        this.avatarMotion.syncLateJoinState(room.activeActions, room.activeEmotes, Date.now());
        const rivalName = this.pickRivalName(room.players, room.seat);
        if (rivalName) this.stage.setRivalName(rivalName);
        if (!room.state) {
          this.screen = 'lobby';
          this.game = null;
          this.setupShowcaseRack();
          this.syncHud();
          return;
        }
        this.screen = 'table';
        this.syncAvatarPool();
        this.applyAuthoritativeState(room.state, true);
        this.stepShotClock();
      },
      onPlayers: (players: PlayerInfo[]) => {
        const prevPlayers = this.players;
        this.players = players;
        for (let i = 0; i < players.length; i++) {
          const prev = prevPlayers[i];
          const next = players[i];
          if (next && (!prev || (!prev.online && next.online) || prev.name !== next.name)) {
            this.avatarMotion.resetSeatBuffer(i);
            this.seatHasNativePresence.delete(i);
          }
        }
        const rivalName = this.pickRivalName(players, this.seat);
        if (rivalName) this.stage.setRivalName(rivalName);
        this.disruption.syncStates(
          this.session?.getDisruptionStates?.(),
          this.playerCount,
          players.map((p) => p.cigaretteId),
          this.stage,
          this.seat,
          this.activeSetupMode,
        );
        this.syncAvatarPool();
        this.updateWallScoreboard();
        this.syncHud();
      },
      onSpectators: (spectators: SpectatorInfo[]) => {
        this.spectators = spectators;
        this.syncHud();
      },
      onFrame: (state: GameState) => {
        this.setActiveVariant(state.variant, state.playerCount, this.activeTableTier);
        this.screen = 'table';
        this.rivalPose = null;
        this.clearAllStrokeOverrides();
        this.smokeAimActive = false;
        this.avatarMotion.clearAllBuffers();
        this.avatarMotion.clearAllEmotes();
        this.avatarMotion.clearAllActions();
        this.flukeApology.clear();
        this.seatHasNativePresence.clear();
        this.stage.effects.clearChalkPool();
        this.disruption.resetFrame(
          state.playerCount,
          this.players.map((p) => p.cigaretteId),
          this.stage,
          this.seat,
          this.activeSetupMode,
        );
        this.idleAimSeconds = 0;
        this.lastAimTrackKey = '';
        this.localPotStreak = 0;
        this.localFrameFouls = 0;
        this.lastMatchSummary = null;
        this.resetRefereePresentation();
        this.syncAvatarPool();
        this.applyAuthoritativeState(state, true);
        if (this.mode === 'exam' || this.mode === 'ghost' || this.mode === 'daily') {
          return;
        }
        if (state.shotNo === 0 && !(this.mode === 'practice' && this.activePracticeDrill !== 'standard')) {
          const rerackTask = buildRerackTask({
            spec: this.currentTableSpec(),
            variant: state.variant,
            nextState: state,
          });
          if (rerackTask) this.referee.enqueue(rerackTask);
        }
        const spec = this.currentSpec();
        this.hud.showCallout(
          {
            title: spec.carryScores ? `RACK ${state.frameNo}` : `FRAME ${state.frameNo}`,
            subtitle: spec.carryScores ? '新盘开球' : '新局开球',
            tone: 'gold',
          },
          1800,
        );
      },
      onShot: (seat: number, cmd: ShotCmd, result: ShotResult, shotMaintenance?: CueMaintenanceState) => {
        this.cancelRefereePresentation();
        if (this.phase.kind === 'stroke' && !this.phase.replay) {
          this.game = this.phase.result.state;
        }
        const pre = this.game ? cloneStateShallow(this.game) : result.state;
        const physics = this.resolvePhysicsForShot(pre, seat, shotMaintenance);
        this.lastShot = { preState: pre, seat, cmd, result, physics };
        this.beginStrokePlayback(pre, seat, cmd, result, false, physics);
      },
      onUpdate: (state: GameState, calls: Call[]) => {
        const prevFrameNo = this.game?.frameNo ?? state.frameNo;
        const prevGame = this.game ? cloneStateShallow(this.game) : null;
        const hadShotClockTimeout = calls.some(
          (c) =>
            ((c.k === 'foul' || c.k === 'chaseFoul') && c.reason === 'shotClock') ||
            (c.k === 'chase' && c.kind === 'threeFouls'),
        );
        if (
          hadShotClockTimeout ||
          state.phase === 'over' ||
          (prevGame !== null && prevGame.turn !== state.turn)
        ) {
          this.cancelStroke();
          this.cancelRefereePresentation();
        }
        if (
          (this.mode === 'ai' || this.mode === 'tour') &&
          prevGame !== null &&
          prevGame.turn === this.seat &&
          hadShotClockTimeout
        ) {
          this.localFrameFouls += 1;
          this.localPotStreak = 0;
        }
        this.applyAuthoritativeState(state, false);
        if (
          prevGame &&
          calls.some((c) => c.k === 'replaced') &&
          this.mode !== 'exam' &&
          this.mode !== 'ghost' &&
          this.mode !== 'daily'
        ) {
          const replaceTask = buildReplaceTask({
            spec: this.currentTableSpec(),
            prevState: prevGame,
            nextState: state,
            calls,
          });
          if (replaceTask) this.referee.enqueue(replaceTask);
        }
        this.announceCalls(calls, state);
        if (state.phase === 'over') {
          const matchWinner = this.computeMatchWinner(state, this.currentSpec());
          const wasConceded = !hadShotClockTimeout;
          if (this.mode === 'online' && this.role === 'player') {
            if (matchWinner >= 0) {
              this.lastMatchSummary = mergeMatchSummary(this.lastMatchSummary, {
                ratingDelta: 0,
                newRating: null,
                newlyUnlocked: emptyNewlyUnlocked(),
                telemetry: this.buildMatchTelemetrySummary(),
              });
              this.syncHud();
            }
            void this.syncOnlineProfileAfterEvent(true, matchWinner >= 0);
          } else if (this.mode === 'tour') {
            this.finishTourOrAiFrame(prevFrameNo, state, matchWinner, wasConceded);
          } else if (this.mode === 'ai') {
            this.finishTourOrAiFrame(prevFrameNo, state, matchWinner, wasConceded);
          }
        }
      },
      onPose: (pose: Pose, seat?: number) => {
        if (seat !== undefined && this.game && seat !== this.game.turn) return;
        this.rivalPose = pose;
        if (seat !== undefined) {
          if (this.players[seat]?.name) {
            this.stage.setRivalName(this.players[seat].name);
          }
          if (!this.seatHasNativePresence.has(seat)) {
            this.avatarMotion.pushPresence(seat, poseToSeatPresence(pose), performance.now() / 1000);
          }
        }
      },
      onPresence: (seat: number, presence: SeatPresence) => {
        this.seatHasNativePresence.add(seat);
        this.avatarMotion.pushPresence(seat, presence, performance.now() / 1000);
      },
      onEmote: (ev: EmoteEvent) => {
        this.handleEmoteEvent(ev);
      },
      onFlukePending: (pending: PendingFlukeAck | null, serverNow?: number) => {
        this.flukeApology.syncPending(pending, serverNow, Date.now(), this.phase.kind === 'stroke');
        this.syncHud();
      },
      onEtiquette: (ev: EtiquetteResolutionEvent) => {
        this.handleEtiquetteEvent(ev);
      },
      onDisrupt: (event: DisruptionEvent, seatState: SeatDisruptionState, chalkStock?: number[]) => {
        if (this.game && Array.isArray(chalkStock)) {
          this.game = { ...this.game, chalkStock: chalkStock.slice() };
        }
        if (this.phase.kind === 'stroke' && !this.phase.replay && Array.isArray(chalkStock)) {
          this.phase.result.state.chalkStock = chalkStock.slice();
        }
        const actorName = this.players[event.seat]?.name;
        this.disruption.handleDisruptEvent(
          event,
          seatState,
          performance.now() / 1000,
          this.seat,
          this.avatarMotion,
          this.stage,
          this.sound,
          (msg, ms) => this.hud.showToast(msg, ms),
          actorName,
          this.settings.muteOpponentEmotes,
        );
        this.syncHud();
      },
      onDisruptRejected: (reason: string) => {
        this.disruption.cancelPredictedSmoke(this.seat, this.avatarMotion);
        const msg =
          reason === 'cigarette_finished'
            ? '本局香烟已抽完掐灭，下局再点一根'
            : reason === 'no_chalk_stock'
              ? '巧克块已磕光，本局无法再擦粉或抖粉！'
              : reason === 'shooter_turn'
                ? '当前是你击球回合，不可自我干扰'
                : reason === 'phase_locked'
                  ? '对手正在运杆出杆，暂停干扰'
                  : reason === 'dr_immune'
                    ? '对手短时间内已吃过烟雾，稍后再试'
                    : '当前无法执行干扰动作';
        this.hud.showToast(msg, 2200);
        this.syncHud();
      },
      onChalk: (seat: number, chalk: number, chalkStock?: number) => {
        if (this.game && seat >= 0 && seat < this.game.chalk.length) {
          const next = this.game.chalk.slice();
          next[seat] = chalk;
          const nextStock = this.game.chalkStock
            ? this.game.chalkStock.slice()
            : new Array<number>(this.game.chalk.length).fill(CHALK_STOCK_INITIAL);
          if (typeof chalkStock === 'number' && Number.isFinite(chalkStock)) {
            nextStock[seat] = chalkStock;
          }
          this.game = { ...this.game, chalk: next, chalkStock: nextStock };
        }
        if (this.phase.kind === 'stroke' && !this.phase.replay && seat >= 0 && seat < this.phase.result.state.chalk.length) {
          this.phase.result.state.chalk[seat] = chalk;
          if (typeof chalkStock === 'number' && Number.isFinite(chalkStock)) {
            const nextResultStock = this.phase.result.state.chalkStock
              ? this.phase.result.state.chalkStock.slice()
              : new Array<number>(this.phase.result.state.chalk.length).fill(CHALK_STOCK_INITIAL);
            if (seat < nextResultStock.length) {
              nextResultStock[seat] = chalkStock;
              this.phase.result.state.chalkStock = nextResultStock;
            }
          }
        }
        this.stage.avatars.setSeatChalkLevel(seat, chalk);
        if (this.seat !== null && seat === this.seat) {
          this.optimisticChalk = null;
          if (this.phase.kind !== 'stroke' || (this.phase.seat === this.seat && !this.phase.replay)) {
            this.stage.cue.setChalkLevel(this.myChalkLevel());
      this.stage.cue.setTipHealth(this.myTipHealth());
          }
        }
        this.syncHud();
      },
      onCardPlayed: (seat: number, cardId: string, state: GameState) => {
        this.game = state;
        if (this.phase.kind === 'stroke' && !this.phase.replay) {
          this.phase.result.state.cardState = state.cardState;
        }
        const def = getCardDef(cardId);
        const actor = this.players[seat]?.name || `玩家 ${seat + 1}`;
        if (def) {
          this.hud.showToast(`${actor} 打出「${def.nameZh}」· ${def.descZh}`, 2600);
        }
        this.syncHud();
      },
      onShotClock: (clock: ShotClockState | null) => {
        this.activeShotClock = clock;
        this.lastShotClockTickKey = '';
        this.stepShotClock();
      },
      onReject: (state: GameState | null) => {
        this.hud.showToast('当前指令被裁判拒绝，已同步最新球台');
        this.cancelRefereePresentation();
        this.stage.balls.clearVisualOverrides();
        if (state) this.applyAuthoritativeState(state, false);
      },
      onError: (code: RoomError | 'disconnected') => {
        let message = ERROR_TEXT_ZH[code] ?? '网络错误';
        if (code === 'full') {
          if (this.pendingOnlineKind === 'join') {
            message = '房间座位已满，可点击「观战」旁观';
          } else if (this.pendingOnlineKind === 'spectate' || this.role === 'spectator') {
            message = '房间观战席已满';
          }
        }
        this.pendingOnlineKind = null;
        this.hud.showToast(message, 3200);
        if (code === 'noRoom' || code === 'full') {
          this.returnToMenu();
        }
      },
      onConnection: (status: 'connected' | 'connecting' | 'offline', rttMs: number) => {
        this.connection = status;
        this.rttMs = rttMs;
        this.syncHud();
      },
    };
  }

  private computeMatchWinner(state: GameState, spec: VariantSpec): number {
    if (spec.carryScores) {
      if (state.phase !== 'over' || state.frameNo < this.bestOf) return -1;
      let max = -Infinity;
      let leader = -1;
      let tied = false;
      for (let i = 0; i < state.playerCount; i++) {
        const sc = state.scores[i] ?? 0;
        if (sc > max) {
          max = sc;
          leader = i;
          tied = false;
        } else if (sc === max) {
          tied = true;
        }
      }
      return tied ? -1 : leader;
    }
    const defaultNeed = Math.floor(this.bestOf / 2) + 1;
    const raceTargets = this.activeHandicapPlan?.enabled ? this.activeHandicapPlan.raceTargets : null;
    for (let i = 0; i < state.playerCount; i++) {
      const need = raceTargets?.[i] ?? defaultNeed;
      if ((state.frames[i] ?? 0) >= need) return i;
    }
    return -1;
  }

  private applyAuthoritativeState(state: GameState, resetCamera: boolean): void {
    if (state.variant !== this.variant || state.playerCount !== this.playerCount) {
      this.setActiveVariant(state.variant, state.playerCount, this.activeTableTier);
    }
    const spec = this.currentSpec();
    const tableSpec = this.currentTableSpec();
    this.game = state;
    this.optimisticChalk = null;
    this.placedCue = null;
    this.feather.stop();
    if (resetCamera) {
      this.chalkMotion.stopImmediate();
      this.chalkDustAccum = 0;
    }
    this.strokeMotion = null;
    this.strokeBridgePlacement = null;
    this.strokeImpacted = false;
    this.strokeFollowStarted = false;
    this.strokeStage = 'done';
    this.clearAllStrokeOverrides();
    this.idleAimSeconds = 0;
    this.lastAimTrackKey = '';
    this.cameraRig.setSightFocus(false);
    this.world.setLayout(state.xz, state.on);
    this.stage.balls.sync(this.world, 1 / 60);
    this.stage.cue.hide();
    this.stage.rivalCue.hide();
    this.stage.rivalTag.visible = false;
    this.stage.setCueStyle(this.settings.cueStyle);
    this.stage.setChalkBrand(this.settings.chalkId);
    this.stage.setRestStyle(this.settings.restStyle);
    this.stage.cue.setChalkLevel(this.myChalkLevel());
    this.stage.cue.setTipHealth(this.myTipHealth());
    this.stage.setHandGesture(this.settings.handGesture);
    this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
    this.stage.bridgeHand.hide();
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.clearHighlights();
    this.syncExamTargetZone();
    this.sound.updateRoll(0);
    this.updateWallScoreboard();
    this.engine.markShadowsDirty();

    if (state.phase === 'over') {
      if (this.referee.isBusy()) this.cancelRefereePresentation();
      this.stage.balls.clearVisualOverrides();
      this.chalkMotion.stopImmediate();
      this.chalkDustAccum = 0;
      const matchWinner = this.computeMatchWinner(state, spec);
      this.phase = { kind: 'frameOver', winner: state.winner, matchWinner };
      this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
      this.cameraRig.mode = 'menu';
      this.syncAvatarPool();
      this.syncHud();
      return;
    }

    if (this.role === 'spectator') {
      if (this.players[state.turn]?.name) {
        this.stage.setRivalName(this.players[state.turn].name);
      }
      const nextStance: SpectatorStance = resolveWatchReturnStance(this.spectatorStance, resetCamera, 'spectator');
      this.spectatorStance = nextStance;
      this.phase = { kind: 'spectate', stance: nextStance };
      const cueX = state.on[CUE] ? state.xz[0] : tableSpec.lineX;
      const cueZ = state.on[CUE] ? state.xz[1] : 0;
      this.cameraRig.seedWalkIfNeeded(cueX, cueZ, 0, resetCamera);
      this.cameraRig.setBroadcastTarget(cueX, cueZ, 1, 0, false);
      if (resetCamera || this.cameraRig.mode === 'menu') {
        this.cameraRig.mode = nextStance;
      } else {
        this.cameraRig.transitionTo(nextStance);
      }
      this.syncAvatarPool();
      this.syncHud();
      return;
    }

    const isMyTurn = state.turn === this.seat;
    if (!isMyTurn) {
      if (this.players[state.turn]?.name) {
        this.stage.setRivalName(this.players[state.turn].name);
      }
      const cueX = state.on[CUE] ? state.xz[0] : tableSpec.lineX;
      const cueZ = state.on[CUE] ? state.xz[1] : 0;
      const nextStance: WaitStance = resolveWatchReturnStance(this.waitStance, resetCamera, 'player');
      this.waitStance = nextStance;
      this.lastPosture = nextStance;
      this.phase = {
        kind: 'wait',
        stance: nextStance,
        aiThinking: this.mode === 'ai' || this.mode === 'tour',
      };
      this.cameraRig.seedWalkIfNeeded(cueX, cueZ, 0, resetCamera);
      this.cameraRig.setBroadcastTarget(cueX, cueZ, 1, 0, false);
      if (resetCamera || this.cameraRig.mode === 'menu') {
        this.cameraRig.mode = nextStance;
      } else {
        this.cameraRig.transitionTo(nextStance);
      }
      this.syncAvatarPool();
      this.syncHud();
      return;
    }

    if (
      state.canPutBack &&
      this.mode !== 'practice' &&
      this.mode !== 'exam' &&
      this.mode !== 'ghost' &&
      this.mode !== 'daily'
    ) {
      this.chalkMotion.stopImmediate();
      this.chalkDustAccum = 0;
      this.phase = { kind: 'decide', canPutBack: state.canPutBack, missed: state.missed };
      this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
      this.cameraRig.mode = 'overhead';
      this.syncAvatarPool();
      this.syncHud();
      return;
    }

    if (state.inHand) {
      this.chalkMotion.stopImmediate();
      this.chalkDustAccum = 0;
      const [dx, dz] = defaultCuePlacement(state);
      const valid = validCuePlacement(state, dx, dz);
      const zone = this.currentInHandZone();
      this.fineAim = false;
      this.lastPlaceShadowKey = '';
      this.phase = { kind: 'place', x: dx, z: dz, valid };
      this.stage.effects.setPlacement(true, dx, dz, valid, zone);
      this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
      this.cameraRig.mode = 'place';
      this.syncAvatarPool();
      this.syncHud();
      return;
    }

    this.enterAimPhase(state, resetCamera);
  }

  private enterAimPhase(state: GameState, resetCamera = false): void {
    const spec = this.currentSpec();
    const maxSpeed = this.maxActiveCueSpeed();
    const [cx, cz] = this.activeCueXZ();
    const initialYaw = this.pickSmartInitialYaw(state, cx, cz);
    this.aim.oa = 0;
    this.aim.ob = 0;
    this.aim.nominated = -1;
    this.aim.power =
      state.shotNo === 0
        ? spec.family === 'snooker'
          ? 2.5
          : Math.min(maxSpeed * 0.72, 5.4)
        : 1.9;
    this.aim.yaw = initialYaw;
    this.recomputeMinElevation();
    this.aim.el = Math.max(0.04, this.aim.minEl + 0.008);
    this.restPreference = 'auto';
    this.currentBridgePosture = 'open';
    this.currentBridgeRailSide = 0;
    this.currentUsingRest = false;

    const aimStance = resetCamera
      ? 'walk'
      : resolveAimEntryStance(this.lastPosture);
    this.lastPosture = aimStance;
    this.phase = { kind: 'aim', stance: aimStance, drawing: false, pull: 0.02 };
    this.cameraRig.resetDownView();
    this.cameraRig.seedWalkIfNeeded(cx, cz, initialYaw, resetCamera);
    if (resetCamera || this.cameraRig.mode === 'menu') {
      this.cameraRig.mode = aimStance;
    } else {
      this.cameraRig.transitionTo(aimStance);
    }
    this.maybeAutoChalk(0.72);
    this.syncAvatarPool();
    this.syncHud();
  }

  private pickSmartInitialYaw(state: GameState, cx: number, cz: number): number {
    if (state.shotNo === 0) {
      const spec = getVariant(state.variant);
      if (spec.family !== 'snooker') {
        return Math.atan2(-cz, spec.table.hl / 2 - cx);
      }
      return Math.atan2(0.08 - cz, 1.05 - cx);
    }
    const targets = ballsOn(state);
    let bestYaw = 0;
    let bestDist = Infinity;
    for (const b of targets) {
      const d = Math.hypot(state.xz[b * 2] - cx, state.xz[b * 2 + 1] - cz);
      if (d < bestDist) {
        bestDist = d;
        bestYaw = Math.atan2(state.xz[b * 2 + 1] - cz, state.xz[b * 2] - cx);
      }
    }
    return bestDist < Infinity ? bestYaw : Math.atan2(-cz, -cx);
  }

  private activeCueXZ(): [number, number] {
    if (this.phase.kind === 'stroke' && this.strokePreState) {
      if (this.strokePreState.inHand && this.phase.cmd.cue) return this.phase.cmd.cue;
      if (this.strokePreState.on[CUE]) return [this.strokePreState.xz[0], this.strokePreState.xz[1]];
    }
    if (this.placedCue) return this.placedCue;
    if (this.game && this.game.on[CUE]) return [this.game.xz[0], this.game.xz[1]];
    const t = this.currentTableSpec();
    return [t.lineX - 0.12, t.marking === 'baulkD' ? 0.14 : 0];
  }

  private buildLayoutWithCue(): { xz: number[]; on: boolean[] } | null {
    if (!this.game) return null;
    const xz = this.game.xz.slice();
    const on = this.game.on.slice();
    if (this.game.inHand && this.placedCue) {
      xz[0] = this.placedCue[0];
      xz[1] = this.placedCue[1];
      on[CUE] = true;
    }
    return { xz, on };
  }

  private recomputeMinElevation(): void {
    const layout = this.buildLayoutWithCue();
    if (!layout || !layout.on[CUE]) return;
    const dx = Math.cos(this.aim.yaw);
    const dz = Math.sin(this.aim.yaw);
    const prevEl = this.aim.el;
    this.aim.minEl = minElevation(layout.xz, layout.on, dx, dz, this.aim.oa, this.aim.ob, this.currentTableSpec());
    this.aim.el = THREE.MathUtils.clamp(Math.max(this.aim.el, this.aim.minEl + 0.006), 0.02, MAX_ELEVATION);
    if (Math.abs(this.aim.el - prevEl) > 0.008) this.syncHud();
  }

  private setStance(stance: TableStance): void {
    if (stance === 'overhead') {
      this.cancelChalk();
    }
    if (this.phase.kind === 'spectate') {
      const next = normalizeWatchStance(stance);
      if (next === 'overhead' && this.phase.stance !== 'overhead') {
        this.preOverheadPosture = this.phase.stance;
      }
      this.spectatorStance = next;
      this.phase = { kind: 'spectate', stance: next };
      this.cameraRig.transitionTo(next);
      this.syncHud();
      return;
    }
    if (this.phase.kind === 'aim') {
      const prevStance = this.phase.stance;
      const aimStance: Stance = stance === 'broadcast' ? 'down' : stance;
      this.feather.stop();
      if (aimStance !== 'down') this.cameraRig.setSightFocus(false);
      this.spaceCharging = false;
      this.clearShiftPullState();
      this.applyGestureActions(this.gestures.reset());

      if (aimStance === 'overhead' && prevStance !== 'overhead') {
        this.preOverheadPosture = prevStance;
      }

      if (aimStance === 'down' && prevStance !== 'down') {
        if (prevStance === 'walk') {
          const [cx, cz] = this.activeCueXZ();
          const layout = this.buildLayoutWithCue();
          const wp = this.cameraRig.walkPos;
          this.aim.yaw = deriveAimYawFromWalk({
            walkPos: [wp.x, wp.y, wp.z],
            walkYaw: this.cameraRig.walkYaw,
            walkPitch: this.cameraRig.walkPitch,
            cueX: cx,
            cueZ: cz,
            spec: this.currentTableSpec(),
            ballsXz: layout?.xz,
            ballsOn: layout?.on,
            legalTargets: this.game ? ballsOn(this.game) : undefined,
          });
          this.recomputeMinElevation();
          this.cameraRig.enterDownFromWalk(this.aim.yaw);
        } else {
          this.cameraRig.resetDownView();
          this.cameraRig.transitionTo('down');
        }
      } else if (aimStance === 'walk' && prevStance === 'down') {
        const [cx, cz] = this.activeCueXZ();
        this.cameraRig.exitDownToWalk(cx, cz, this.aim.yaw);
      } else if (aimStance !== prevStance) {
        this.cameraRig.transitionTo(aimStance);
      }

      this.lastPosture = aimStance;
      this.phase = { kind: 'aim', stance: aimStance, drawing: false, pull: 0.02 };
      this.syncHud();
    } else if (this.phase.kind === 'wait') {
      const next = normalizeWatchStance(stance);
      if (next !== 'walk') {
        this.cancelChalk();
      }
      if (next === 'overhead' && this.phase.stance !== 'overhead') {
        this.preOverheadPosture = this.phase.stance;
      }
      this.waitStance = next;
      this.lastPosture = next;
      this.phase = { ...this.phase, stance: next };
      this.cameraRig.transitionTo(next);
      this.syncHud();
    } else if (this.phase.kind === 'place') {
      const nextMode = stance === 'overhead' ? 'overhead' : 'place';
      this.cameraRig.transitionTo(nextMode);
      this.syncHud();
    } else if (this.phase.kind === 'stroke') {
      if (this.isWatchingOtherStroke(this.phase.seat, this.phase.replay)) {
        const next = normalizeWatchStance(stance);
        if (this.role === 'spectator') {
          this.spectatorStance = next;
        } else {
          this.waitStance = next;
        }
        const nextMode = resolveWatchStrokeStanceMode({
          nextStance: next,
          strokeFollowStarted: this.strokeFollowStarted,
          hasStrokePreState: this.strokePreState !== null,
        });
        if (nextMode === 'follow' && this.strokePreState) {
          const { cmd } = this.phase;
          const cx = this.strokePreState.inHand && cmd.cue ? cmd.cue[0] : this.strokePreState.xz[0];
          const cz = this.strokePreState.inHand && cmd.cue ? cmd.cue[1] : this.strokePreState.xz[1];
          this.cameraRig.beginShotFollow(cx, cz, cmd.shot.dx, cmd.shot.dz, 0.72);
        } else {
          this.cameraRig.transitionTo(nextMode);
        }
        this.syncHud();
        return;
      }
      if (stance === 'overhead') {
        this.cameraRig.transitionTo('overhead');
      } else if (stance === 'broadcast' && this.strokeFollowStarted && this.strokePreState) {
        const { cmd } = this.phase;
        const cx = this.strokePreState.inHand && cmd.cue ? cmd.cue[0] : this.strokePreState.xz[0];
        const cz = this.strokePreState.inHand && cmd.cue ? cmd.cue[1] : this.strokePreState.xz[1];
        this.cameraRig.beginShotFollow(cx, cz, cmd.shot.dx, cmd.shot.dz, 0);
      } else if (stance === 'walk' || this.strokeFollowStarted) {
        this.lastPosture = 'walk';
        this.waitStance = 'walk';
        this.cameraRig.transitionTo('walk');
      } else {
        this.cameraRig.mode = 'down';
      }
      this.syncHud();
    }
  }

  private triggerFeather(): void {
    if (this.phase.kind !== 'aim' || this.phase.drawing) return;
    this.cancelChalk();
    this.feather.start();
  }

  private toggleSightFocus(): void {
    if (this.phase.kind !== 'aim' || this.phase.stance !== 'down') return;
    this.sound.playUiTick();
    this.cameraRig.toggleSightFocus();
    this.syncHud();
  }

  private toggleFineAim(): void {
    if (this.phase.kind !== 'aim') return;
    this.sound.playUiTick();
    this.fineAim = !this.fineAim;
    this.syncHud();
  }

  private selectCueStyle(id: CueStyleId): void {
    if (!this.account.isLoggedIn()) return;
    const unlocks = this.account.getUnlocks();
    const status = unlocks.cues.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该球杆尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, cueStyle: id };
    saveSettings(this.settings);
    this.stage.setCueStyle(id);
    this.session?.sendLoadout?.(id);
    this.engine.markShadowsDirty();
    this.syncHud();
    void this.account.updateLoadout({ cueStyle: id });
  }

  private selectBreakCue(id: BreakCueId): void {
    const unlocks = this.account.getUnlocks();
    const status = unlocks.breakCues.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该冲球杆尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, breakCue: id };
    saveSettings(this.settings);
    this.syncHud();
    if (this.account.isLoggedIn()) {
      void this.account.updateLoadout({ breakCue: id });
    }
    this.hud.showToast(`冲球杆: ${getBreakCue(id).label}`, 1400);
  }

  private selectCueTip(id: CueTipId): void {
    const unlocks = this.account.getUnlocks();
    const status = unlocks.tips.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该皮头尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, tipId: id };
    saveSettings(this.settings);
    this.syncHud();
    if (this.account.isLoggedIn()) {
      void this.account.updateLoadout({ tipId: id });
    }
    this.hud.showToast(`球杆皮头: ${getCueTip(id).label}`, 1400);
  }

  private selectChalkBrand(id: ChalkBrandId): void {
    const unlocks = this.account.getUnlocks();
    const status = unlocks.chalks.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该巧克品牌尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, chalkId: id };
    saveSettings(this.settings);
    this.stage.setChalkBrand(id);
    this.engine.markShadowsDirty();
    this.syncHud();
    if (this.account.isLoggedIn()) {
      void this.account.updateLoadout({ chalkId: id });
    }
    this.hud.showToast(`巧克品牌: ${getChalkBrand(id).label}`, 1400);
  }

  private selectRestStyle(id: RestStyleId): void {
    const unlocks = this.account.getUnlocks();
    const status = unlocks.rests.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该架杆器尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, restStyle: id };
    saveSettings(this.settings);
    this.stage.setRestStyle(id);
    this.engine.markShadowsDirty();
    this.syncHud();
    if (this.account.isLoggedIn()) {
      void this.account.updateLoadout({ restStyle: id });
    }
    this.hud.showToast(`架杆器: ${getRestStyle(id).label}`, 1400);
  }

  private selectClothStyle(id: ClothStyleId): void {
    const unlocks = this.account.getUnlocks();
    const status = unlocks.cloths.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该台呢主题尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, clothStyle: id };
    saveSettings(this.settings);
    this.stage.setTableConfig(this.variant, this.activeTableTier, id);
    this.engine.markShadowsDirty();
    this.syncHud();
    if (this.account.isLoggedIn()) {
      void this.account.updateLoadout({ clothStyle: id });
    }
    this.hud.showToast(`台呢主题: ${getClothStyle(id).label}`, 1400);
  }

  private selectHandGesture(id: HandGestureId): void {
    if (!this.account.isLoggedIn()) return;
    const unlocks = this.account.getUnlocks();
    const status = unlocks.gestures.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该架杆手势尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, handGesture: id };
    saveSettings(this.settings);
    if (this.phase.kind !== 'stroke' || this.phase.seat === this.seat) {
      this.stage.setHandGesture(id);
      this.engine.markShadowsDirty();
    }
    this.syncHud();
    void this.account.updateLoadout({ handGesture: id });
  }

  private selectBridgeAccessory(id: BridgeAccessoryId): void {
    if (!this.account.isLoggedIn()) return;
    const unlocks = this.account.getUnlocks();
    const status = unlocks.accessories.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该手架装饰尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, bridgeAccessory: id };
    saveSettings(this.settings);
    if (this.phase.kind !== 'stroke' || this.phase.seat === this.seat) {
      this.stage.bridgeHand.setAccessory(id);
      this.engine.markShadowsDirty();
    }
    this.syncHud();
    void this.account.updateLoadout({ bridgeAccessory: id });
  }

  private selectCigarette(id: CigaretteBrandId): void {
    if (!this.account.isLoggedIn()) return;
    const unlocks = this.account.getUnlocks();
    const status = unlocks.cigarettes.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.hud.showToast(status ? formatLockedHint(status) : '该香烟藏品尚未解锁', 2600);
      return;
    }
    this.sound.playUiTick();
    this.settings = { ...this.settings, cigaretteId: id };
    saveSettings(this.settings);
    if (this.seat !== null) {
      this.disruption.onLoadoutCigaretteChanged(this.seat, id, this.stage, this.seat);
    }
    this.session?.sendLoadout?.(undefined, id);
    this.syncHud();
    void this.account.updateLoadout({ cigaretteId: id });
    const brand = getCigaretteBrand(id);
    this.hud.showToast(`已装备香烟: ${brand.label} (${brand.puffsPerFrame}口)`, 1600);
  }

  private async buyShopItem(itemKey: string): Promise<void> {
    const user = this.account.getUser();
    if (!user) {
      this.hud.showToast('请先登录账号再使用筹码购买装备', 2400);
      return;
    }
    const price = SHOP_PRICES[itemKey];
    if (price === undefined) return;
    if (user.economy.ownedItems.includes(itemKey)) {
      this.hud.showToast('你已拥有该装备', 1800);
      return;
    }
    if (user.economy.chips < price) {
      this.hud.showToast(`筹码不足（需 ${price}，当前 ${user.economy.chips}），完成考级/幽灵赛/对战可赚取筹码`, 2800);
      return;
    }
    const res = await this.account.buyShopItem(itemKey, this.variant);
    if (res && !res.duplicate) {
      this.sound.playUiTick();
      this.hud.showToast(`购买成功！已花费 ${price} 筹码解锁装备`, 2200);
      this.syncHud();
    } else if (!res) {
      this.hud.showToast('购买未通过服务端校验，请检查余额后重试', 2400);
      this.syncHud();
    }
  }

  private async claimClubStipend(): Promise<void> {
    const user = this.account.getUser();
    if (!user) {
      this.hud.showToast('请先登录账号', 2000);
      return;
    }
    if (user.economy.chips >= FREE_CLUB_STIPEND_FLOOR) {
      this.hud.showToast(`当前筹码充足（高于 ${FREE_CLUB_STIPEND_FLOOR} 时无需补贴）`, 2200);
      return;
    }
    const res = await this.account.claimClubStipend(this.variant);
    if (res) {
      this.sound.playUiTick();
      this.hud.showToast(`已领取免费补贴，筹码补足至 ${FREE_CLUB_STIPEND_FLOOR}`, 2200);
      this.syncHud();
    }
  }

  private async refillChalk(): Promise<void> {
    const user = this.account.getUser();
    if (!user) {
      this.hud.showToast('请先登录账号', 2000);
      return;
    }
    if (user.economy.chips < CHALK_REFILL_COST) {
      this.hud.showToast(`筹码不足（补充巧粉需要 ${CHALK_REFILL_COST} 筹码）`, 2200);
      return;
    }
    const res = await this.account.refillChalk(this.variant);
    if (res) {
      if (this.seat !== null) {
        this.session?.setSeatMaintenance?.(this.seat, this.account.getCueMaintenance());
      }
      this.stage.cue.setTipHealth(this.myTipHealth());
      this.sound.playUiTick();
      this.hud.showToast('巧克已补充至 100%', 1800);
      this.syncHud();
    } else {
      this.hud.showToast(`补充巧粉失败（需 ${CHALK_REFILL_COST} 筹码）`, 2200);
      this.syncHud();
    }
  }

  private async reshapeTip(): Promise<void> {
    const user = this.account.getUser();
    if (!user) {
      this.hud.showToast('请先登录账号', 2000);
      return;
    }
    if (user.economy.chips < TIP_RESHAPE_COST) {
      this.hud.showToast(`筹码不足（修整皮头需要 ${TIP_RESHAPE_COST} 筹码）`, 2200);
      return;
    }
    const res = await this.account.reshapeTip(this.variant);
    if (res) {
      if (this.seat !== null) {
        this.session?.setSeatMaintenance?.(this.seat, this.account.getCueMaintenance());
      }
      this.stage.cue.setTipHealth(this.myTipHealth());
      this.sound.playUiTick();
      this.hud.showToast('皮头已修整至 100%', 1800);
      this.syncHud();
    } else {
      this.hud.showToast(`修整皮头失败（需 ${TIP_RESHAPE_COST} 筹码）`, 2200);
      this.syncHud();
    }
  }

  private cycleCueStyle(): void {
    if (!this.account.isLoggedIn()) return;
    const unlocks = this.account.getUnlocks();
    const unlocked = CUE_STYLES.filter((item) => isCueUnlocked(unlocks, item.id));
    if (unlocked.length <= 1) {
      this.hud.showToast('当前仅解锁经典白蜡杆，进袋或获胜可解锁更多球杆', 2200);
      return;
    }
    const idx = unlocked.findIndex((item) => item.id === this.settings.cueStyle);
    const next = unlocked[(idx + 1) % unlocked.length];
    this.selectCueStyle(next.id);
    this.hud.showToast(`球杆外观: ${getCueStyle(next.id).label}`, 1400);
  }

  private cycleBridgeAccessory(): void {
    if (!this.account.isLoggedIn()) return;
    const unlocks = this.account.getUnlocks();
    const unlocked = HAND_ACCESSORIES.filter((item) => isAccessoryUnlocked(unlocks, item.id));
    if (unlocked.length <= 1) {
      this.hud.showToast('当前仅解锁经典原手，完成对局或成就可解锁更多手架', 2200);
      return;
    }
    const idx = unlocked.findIndex((item) => item.id === this.settings.bridgeAccessory);
    const next = unlocked[(idx + 1) % unlocked.length];
    this.selectBridgeAccessory(next.id);
    this.hud.showToast(`手架装饰: ${getHandAccessory(next.id).label}`, 1400);
  }

  private async syncOnlineProfileAfterEvent(_frameEnded: boolean, matchEnded: boolean): Promise<void> {
    if (!this.account.isLoggedIn()) return;
    const { view, newlyUnlocked, ratingDelta } = await this.account.refreshProfile();
    if (newlyUnlocked.chipsDelta !== 0) {
      this.matchChipsDelta += newlyUnlocked.chipsDelta;
    }
    if (
      matchEnded &&
      view &&
      this.screen === 'table' &&
      this.phase.kind === 'frameOver' &&
      this.phase.matchWinner >= 0
    ) {
      this.lastMatchSummary = mergeMatchSummary(this.lastMatchSummary, {
        ratingDelta,
        newRating: view.profile.stats.rating,
        newlyUnlocked,
        telemetry: this.buildMatchTelemetrySummary(),
      });
      this.syncHud();
    }
  }

  private recordLocalEvent(event: ProgressEvent, captureMatchSummary = false): Promise<void> {
    const task = this.runRecordLocalEvent(event, captureMatchSummary);
    this.lastLocalProgressPromise = this.lastLocalProgressPromise.then(
      () => task,
      () => task,
    );
    return task;
  }

  private async runRecordLocalEvent(event: ProgressEvent, captureMatchSummary = false): Promise<void> {
    const res = await this.account.recordLocalProgress(event);
    if (!res || res.duplicate) return;
    this.session?.syncSportsmanship?.(res.profile.sportsmanship);
    if (res.newlyUnlocked.chipsDelta !== 0) {
      this.matchChipsDelta += res.newlyUnlocked.chipsDelta;
    }
    if (
      this.screen === 'table' &&
      this.phase.kind === 'frameOver' &&
      this.phase.matchWinner >= 0 &&
      (captureMatchSummary || hasNewlyUnlocked(res.newlyUnlocked) || res.newlyUnlocked.chipsDelta !== 0)
    ) {
      const isRatedEvent = event.kind === 'match' || event.kind === 'tour_match';
      this.lastMatchSummary = mergeMatchSummary(this.lastMatchSummary, {
        ratingDelta: captureMatchSummary && isRatedEvent ? res.ratingDelta : 0,
        newRating: captureMatchSummary && isRatedEvent ? res.profile.stats.rating : null,
        newlyUnlocked: res.newlyUnlocked,
        telemetry: this.buildMatchTelemetrySummary(),
      });
      this.syncHud();
    }
  }

  private finishTourOrAiFrame(
    frameNo: number,
    state: GameState,
    matchWinner: number,
    conceded: boolean,
  ): void {
    const telemetrySummary = this.buildMatchTelemetrySummary();
    if (matchWinner >= 0) {
      this.lastMatchSummary = mergeMatchSummary(this.lastMatchSummary, {
        ratingDelta: 0,
        newRating: null,
        newlyUnlocked: emptyNewlyUnlocked(),
        telemetry: telemetrySummary,
      });
    }

    if (this.mode === 'tour' && this.activeTour) {
      const frameKey = `${this.localSessionId}:m${this.localMatchSeq}:f${frameNo}`;
      if (this.account.isLoggedIn() && !this.recordedLocalFrames.has(frameKey)) {
        this.recordedLocalFrames.add(frameKey);
        const wonFrame = state.winner === this.seat;
        void this.recordLocalEvent({
          kind: 'frame',
          recordId: frameKey,
          variant: state.variant,
          mode: 'tour',
          won: wonFrame,
          cleanFrame: !conceded && wonFrame && this.localFrameFouls === 0,
        });
      }

      if (matchWinner >= 0 && !this.recordedLocalMatches.has(this.localMatchSeq)) {
        this.recordedLocalMatches.add(this.localMatchSeq);
        const run = this.activeTour.run;
        const ev = getTourEvent(run.eventId);
        const opp = ev.opponents[run.round];
        const wonMatch = matchWinner === this.seat;
        const adv = advanceTourRun(run, wonMatch);
        this.activeTour = { run: adv.next };

        if (adv.next.wonTitle) {
          this.sound.playApplause('century');
          this.hud.showCallout(
            { title: `🏆 ${ev.title} 冠军！`, subtitle: `奖金 +${adv.prizeChips} 筹码 · 积分 +${adv.meritGain}`, tone: 'win' },
            3600,
          );
        } else if (wonMatch) {
          this.hud.showCallout(
            {
              title: `晋级${adv.next.round === 1 ? '半决赛' : '冠军决赛'}！`,
              subtitle: `本轮奖金 +${adv.prizeChips} 筹码 · 奖金积分 +${adv.meritGain}`,
              tone: 'win',
            },
            3000,
          );
        }

        if (this.account.isLoggedIn()) {
          const tourEvent: Extract<ProgressEvent, { kind: 'tour_match' }> = {
            kind: 'tour_match',
            recordId: `${this.localSessionId}:tour:${run.eventId}:r${run.round}:m${this.localMatchSeq}`,
            variant: state.variant,
            eventId: run.eventId,
            round: run.round,
            won: wonMatch,
            wonTitle: adv.next.wonTitle,
            opponentRating: opp.rating,
            aiDifficulty: opp.difficulty,
            tableTier: ev.tableTier,
            hadFlukeSnub: this.localMatchHadFlukeSnub,
          };
          if (this.flukeApology.getPending() !== null) {
            this.pendingLocalMatchEvent = tourEvent;
          } else {
            void this.recordLocalEvent(tourEvent, true);
          }
        }
        this.stage.syncTrophyRoom(this.buildTrophyRoomState());
        this.syncHud();
      }
      return;
    }

    if (!this.account.isLoggedIn()) {
      if (matchWinner >= 0) this.syncHud();
      return;
    }

    const frameKey = `${this.localSessionId}:m${this.localMatchSeq}:f${frameNo}`;
    if (!this.recordedLocalFrames.has(frameKey)) {
      this.recordedLocalFrames.add(frameKey);
      const wonFrame = state.winner === this.seat;
      void this.recordLocalEvent({
        kind: 'frame',
        recordId: frameKey,
        variant: state.variant,
        mode: 'ai',
        won: wonFrame,
        cleanFrame: !conceded && wonFrame && this.localFrameFouls === 0,
      });
    }
    if (matchWinner >= 0 && !this.recordedLocalMatches.has(this.localMatchSeq)) {
      this.recordedLocalMatches.add(this.localMatchSeq);
      const matchRecordId = `${this.localSessionId}:m${this.localMatchSeq}`;
      const matchTpa = Math.round(computeTpa(this.matchTpaMade, this.matchTpaErrors) * 1000);
      const matchEvent: Extract<ProgressEvent, { kind: 'match' }> = {
        kind: 'match',
        recordId: matchRecordId,
        variant: state.variant,
        mode: 'ai',
        won: matchWinner === this.seat,
        aiDifficulty: this.aiDifficulty,
        tableTier: this.activeTableTier,
        matchTpa,
        hadFlukeSnub: this.localMatchHadFlukeSnub,
      };
      if (this.flukeApology.getPending() !== null) {
        this.pendingLocalMatchEvent = matchEvent;
      } else {
        void this.recordLocalEvent(matchEvent, true);
      }
    }
  }

  private cycleRestPreference(): void {
    if (this.phase.kind !== 'aim') return;
    const next: RestPreference =
      this.restPreference === 'auto'
        ? 'rest'
        : this.restPreference === 'rest'
          ? 'hand'
          : 'auto';
    this.restPreference = next;
    this.sound.playUiTick();
    const toast =
      next === 'auto'
        ? '架杆模式: 自动判定 (远台自动出架杆器)'
        : next === 'rest'
          ? '架杆模式: 使用架杆器'
          : '架杆模式: 强制徒手手架';
    this.hud.showToast(toast, 1600);
    this.syncHud();
  }

  private confirmAutoPlace(): void {
    if (this.phase.kind !== 'place' || !this.game) return;
    const [x, z] = defaultCuePlacement(this.game);
    this.commitCuePlacement(x, z);
  }

  private confirmCurrentPlacement(): void {
    if (this.phase.kind !== 'place') return;
    if (this.phase.valid) {
      this.commitCuePlacement(this.phase.x, this.phase.z);
    } else {
      this.hud.showToast('当前位置不可摆球，请拖动至有效区域');
    }
  }

  private commitCuePlacement(x: number, z: number): void {
    if (!this.game || !validCuePlacement(this.game, x, z)) return;
    this.cancelRefereePresentation();
    this.sound.playUiTick();
    this.placedCue = [x, z];
    this.stage.effects.setPlacement(false, 0, 0, true);
    const layout = this.buildLayoutWithCue();
    if (layout) {
      this.world.setLayout(layout.xz, layout.on);
      this.stage.balls.sync(this.world, 1 / 60);
      this.engine.markShadowsDirty();
    }
    this.enterAimPhase(this.game);
  }

  private setNominated(ball: number): void {
    if (this.phase.kind !== 'aim' || !this.game || this.game.variant !== 'snooker') return;
    if (this.referee.isBusy()) this.cancelRefereePresentation();
    this.sound.playUiTick();
    this.aim.nominated = this.aim.nominated === ball ? -1 : ball;
    if (this.aim.nominated > 0 && this.game.on[this.aim.nominated]) {
      const [cx, cz] = this.activeCueXZ();
      this.aim.yaw = Math.atan2(this.game.xz[this.aim.nominated * 2 + 1] - cz, this.game.xz[this.aim.nominated * 2] - cx);
      this.recomputeMinElevation();
    }
    this.syncHud();
  }

  private setSpin(oa: number, ob: number): void {
    this.cancelChalk();
    const mag = Math.hypot(oa, ob);
    if (mag > PHYS.maxOffset) {
      oa = (oa / mag) * PHYS.maxOffset;
      ob = (ob / mag) * PHYS.maxOffset;
    }
    this.aim.oa = oa;
    this.aim.ob = ob;
    this.recomputeMinElevation();
    this.syncHud();
  }

  private adjustElevation(deltaRad: number): void {
    if (this.referee.isBusy() && this.phase.kind === 'aim') this.cancelRefereePresentation();
    this.aim.el = THREE.MathUtils.clamp(this.aim.el + deltaRad, Math.max(0.02, this.aim.minEl + 0.006), MAX_ELEVATION);
    this.syncHud();
  }

  private nudgeAim(deltaRad: number): void {
    if (this.phase.kind !== 'aim') return;
    if (this.referee.isBusy()) this.cancelRefereePresentation();
    this.aim.yaw += deltaRad;
    this.recomputeMinElevation();
  }

  private speedFromFrac(frac: number): number {
    const maxSpeed = this.maxActiveCueSpeed();
    const f = THREE.MathUtils.clamp(frac, 0, 1);
    return 0.14 + Math.pow(f, 1.35) * (maxSpeed - 0.14);
  }

  private handlePowerPull(frac: number): void {
    if (this.phase.kind !== 'aim') return;
    this.cancelRefereePresentation();
    this.cancelChalk();
    this.sound.unlock();
    this.feather.stop();
    this.spaceCharging = false;
    this.clearShiftPullState();
    const f = THREE.MathUtils.clamp(frac, 0, 1);
    this.aim.power = this.speedFromFrac(f);
    this.phase = { ...this.phase, drawing: true, pull: 0.02 + f * 0.36 };
    this.syncHud();
  }

  private handlePowerRelease(frac: number): void {
    if (this.phase.kind !== 'aim') return;
    const speed = this.speedFromFrac(frac);
    this.executeShot(speed);
  }

  private handleFoulChoice(choice: 'play' | 'putBack' | 'replace'): void {
    if (this.phase.kind !== 'decide' || !this.game) return;
    this.cancelRefereePresentation();
    this.sound.playUiTick();
    if (choice === 'play') {
      if (this.game.inHand) {
        this.chalkMotion.stopImmediate();
        this.chalkDustAccum = 0;
        const [dx, dz] = defaultCuePlacement(this.game);
        const valid = validCuePlacement(this.game, dx, dz);
        const zone = this.currentInHandZone();
        this.fineAim = false;
        this.lastPlaceShadowKey = '';
        this.phase = { kind: 'place', x: dx, z: dz, valid };
        this.stage.effects.setPlacement(true, dx, dz, valid, zone);
        this.cameraRig.mode = 'place';
      } else {
        this.enterAimPhase(this.game);
      }
      this.syncHud();
      return;
    }
    this.session?.decide(choice);
  }

  private executeShot(speed: number): void {
    if (this.phase.kind !== 'aim' || !this.game || !this.session) return;
    this.cancelRefereePresentation();
    this.cancelChalk();
    const maxSpeed = this.maxActiveCueSpeed();
    const mods = this.game.cardState?.pendingModifiers;
    const minAllowed = Math.max(MIN_CUE_SPEED + 0.04, mods?.minSpeed ?? 0);
    const maxAllowed = Math.min(maxSpeed, mods?.maxSpeed ?? maxSpeed);
    const clampedSpeed = THREE.MathUtils.clamp(speed, minAllowed, Math.min(maxSpeed, Math.max(minAllowed, maxAllowed)));
    this.feather.stop();
    this.fineAim = false;
    this.strokeStartPull = this.phase.pull;
    this.strokeAlreadyDrawn = this.phase.drawing && this.phase.pull > 0.035;
    this.strokeRestPreference = this.restPreference;
    const dx = Math.cos(this.aim.yaw);
    const dz = Math.sin(this.aim.yaw);
    this.recomputeMinElevation();
    const el = this.aim.el;
    const cmd: ShotCmd = {
      shot: {
        dx,
        dz,
        ec: Math.cos(el),
        es: Math.sin(el),
        oa: this.aim.oa,
        ob: this.aim.ob,
        speed: clampedSpeed,
      },
      nominated: this.game.variant === 'snooker' ? this.aim.nominated : -1,
      cue: this.game.inHand ? this.placedCue : null,
    };
    this.spaceCharging = false;
    this.clearShiftPullState();
    this.applyGestureActions(this.gestures.reset());
    this.stage.effects.clearHighlights();
    if (this.seat !== null) {
      this.session.setSeatMaintenance?.(this.seat, this.account.getCueMaintenance());
    }
    this.maybeAutoChalk(0.99);
    this.session.shoot(cmd);
  }

  private addressBridgeHand(placement: BridgePlacement, liftOffset: number, tension: number): void {
    this.stage.bridgeHand.address(placement, liftOffset, tension, this.currentSpec().table);
    const acc = this.stage.bridgeHand.getAccessory();
    const accCode = acc === 'none' ? 0 : acc === 'glove' ? 1 : acc === 'watch' ? 2 : 3;
    const postureCode = BRIDGE_POSTURE_CODE.get(placement.posture) ?? 0;
    const restBit = placement.usingRest ? 1 : 0;
    this.bridgeShadowSalt =
      placement.archHeight * 113.7 +
      liftOffset * 121.3 +
      tension * 127.1 +
      accCode * 131.9 +
      postureCode * 137.3 +
      restBit * 139.7 +
      placement.railSide * 149.3;
  }

  private applyStrokeFrame(cmd: ShotCmd, cx: number, cz: number, el: number, frame: StrokeFrame): void {
    const prevStage = this.strokeStage;
    this.strokeStage = frame.stage;
    const isFirstPersonStroke =
      this.phase.kind !== 'stroke' || this.phase.seat === this.seat || this.phase.replay;

    if (!isFirstPersonStroke && this.phase.kind === 'stroke') {
      this.stage.cue.hide();
      this.stage.bridgeHand.hide();
      if (frame.cueVisible) {
        this.avatarMotion.setStrokeOverride(this.phase.seat, {
          cx,
          cz,
          dx: cmd.shot.dx,
          dz: cmd.shot.dz,
          el: Math.max(0.005, el + frame.tipDip),
          oa: cmd.shot.oa,
          ob: cmd.shot.ob,
          pull: frame.pull,
          usingRest: this.strokeBridgePlacement?.usingRest ?? false,
          stage: frame.stage,
          wristCockRad: frame.wristCockRad,
          standUpCueLead: frame.standUpCueLead,
          standUpChestLead: frame.standUpChestLead,
          standUpHipLead: frame.standUpHipLead,
          standUpHeadLag: frame.standUpHeadLag,
          quietEyeLock: frame.quietEyeLock,
          cueLift: frame.cueLift,
          handLift: frame.handLift,
        });
      } else {
        if (prevStage !== 'done') {
          this.avatarMotion.resetSeatBuffer(this.phase.seat);
        }
        this.avatarMotion.setStrokeOverride(this.phase.seat, {
          cx,
          cz,
          dx: cmd.shot.dx,
          dz: cmd.shot.dz,
          el: Math.max(0.005, el),
          oa: 0,
          ob: 0,
          pull: 0,
          usingRest: this.strokeBridgePlacement?.usingRest ?? false,
          stage: 'done',
        });
      }
      return;
    }

    if (frame.cueVisible) {
      this.stage.cue.address({
        x: cx,
        z: cz,
        dx: cmd.shot.dx,
        dz: cmd.shot.dz,
        el: Math.max(0.005, el + frame.tipDip),
        oa: cmd.shot.oa,
        ob: cmd.shot.ob,
        pull: frame.pull,
        lift: frame.cueLift,
      });
    } else {
      this.stage.cue.hide();
    }

    if (frame.handVisible && this.strokeBridgePlacement) {
      const tension =
        frame.stage === 'deliver' ? 1
        : frame.stage === 'backswing' ? THREE.MathUtils.clamp((frame.pull - 0.02) / 0.34, 0.2, 0.85)
        : frame.stage === 'followThrough' ? 0.65
        : 0;
      this.addressBridgeHand(this.strokeBridgePlacement, frame.handLift, tension);
    } else {
      this.stage.bridgeHand.hide();
    }
  }

  private beginStrokePlayback(
    preState: GameState,
    seat: number,
    cmd: ShotCmd,
    result: ShotResult,
    replay: boolean,
    physicsOverride?: CuePhysicsProfile,
  ): void {
    if (preState.variant !== this.variant || preState.playerCount !== this.playerCount) {
      this.setActiveVariant(preState.variant, preState.playerCount, this.activeTableTier);
    }
    const spec = resolveTableSpec(preState.variant, this.activeTableTier);
    const physics = physicsOverride ?? this.resolvePhysicsForShot(preState, seat);
    this.strokePhysics = physics;
    const isFirstPersonStroke = seat === this.seat || replay;
    this.strokePreState = preState;
    this.strokeElapsed = 0;
    this.simAccum = 0;
    this.idleAimSeconds = 0;
    this.lastAimTrackKey = '';
    this.lastStrokePotPockets.clear();
    this.cancelRefereePresentation();
    this.feather.stop();
    this.chalkMotion.stopImmediate();
    this.chalkDustAccum = 0;
    this.rivalPose = null;
    this.clearAllStrokeOverrides();
    if (isFirstPersonStroke) {
      this.stage.cue.setChalkLevel(preState.chalk[seat] ?? CHALK_INITIAL);
      this.stage.cue.setTipHealth(this.myTipHealth());
    } else {
      this.stage.cue.hide();
      this.stage.bridgeHand.hide();
    }
    this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    this.stage.avatars.setSeatChalkLevel(seat, preState.chalk[seat] ?? CHALK_INITIAL);
    this.stage.rivalCue.hide();
    this.stage.rivalTag.visible = false;
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.clearHighlights();

    const preXz = preState.xz.slice();
    const preOn = preState.on.slice();
    if (preState.inHand && cmd.cue) {
      preXz[0] = cmd.cue[0];
      preXz[1] = cmd.cue[1];
      preOn[CUE] = true;
    }
    this.world.setLayout(preXz, preOn);
    this.stage.balls.sync(this.world, 1 / 60);

    const cx = preXz[0];
    const cz = preXz[1];
    const el = Math.atan2(cmd.shot.es, cmd.shot.ec);

    const alreadyDrawn = !replay && seat === this.seat && this.strokeAlreadyDrawn;
    const startPull = alreadyDrawn ? this.strokeStartPull : 0.02;
    this.strokeAlreadyDrawn = false;
    this.strokeStartPull = 0.02;

    this.strokeMotion = new StrokeMotion({
      speed: cmd.shot.speed,
      startPull,
      alreadyDrawn,
      maxCueSpeed: spec.maxCueSpeed * physics.maxCueSpeedScale,
    });
    this.strokeImpacted = false;
    this.strokeFollowStarted = false;
    this.strokeStage = 'backswing';
    this.strokeBridgePlacement = computeBridgePlacement({
      cueX: cx,
      cueZ: cz,
      dx: cmd.shot.dx,
      dz: cmd.shot.dz,
      el,
      oa: cmd.shot.oa,
      ob: cmd.shot.ob,
      xz: preXz,
      on: preOn,
      spec,
      restPreference: seat === this.seat ? this.strokeRestPreference : 'auto',
      previousPosture: {
        posture: this.currentBridgePosture,
        railSide: this.currentBridgeRailSide,
        usingRest: this.currentUsingRest,
      },
    });
    this.currentBridgePosture = this.strokeBridgePlacement.posture;
    this.currentBridgeRailSide = this.strokeBridgePlacement.railSide;
    this.currentUsingRest = this.strokeBridgePlacement.usingRest;
    if (isFirstPersonStroke) {
      this.stage.setHandGesture(seat === this.seat ? this.settings.handGesture : 'classic-open');
      this.stage.bridgeHand.setAccessory(seat === this.seat ? this.settings.bridgeAccessory : 'none');
    }

    this.phase = { kind: 'stroke', seat, cmd, result, replay };
    if (replay) {
      this.syncAvatarPool();
    }

    if (this.isWatchingOtherStroke(seat, replay)) {
      const watchStance = this.role === 'spectator' ? this.spectatorStance : this.waitStance;
      this.cameraRig.setSightFocus(false);
      this.cameraRig.setBroadcastTarget(cx, cz, cmd.shot.dx, cmd.shot.dz, true);
      this.cameraRig.transitionTo(resolveWatchStrokeStartMode(watchStance));
    } else if (this.cameraRig.mode !== 'overhead') {
      this.aim.yaw = Math.atan2(cmd.shot.dz, cmd.shot.dx);
      this.aim.el = el;
      this.aim.oa = cmd.shot.oa;
      this.aim.ob = cmd.shot.ob;
      this.cameraRig.endPeek();
      this.cameraRig.mode = 'down';
    }

    this.applyStrokeFrame(cmd, cx, cz, el, this.strokeMotion.step(0));
    this.engine.markShadowsDirty();
    this.syncHud();
  }

  private replayLastShot(): void {
    if (!this.lastShot || this.phase.kind === 'stroke') return;
    this.cancelRefereePresentation();
    this.sound.playUiTick();
    this.beginStrokePlayback(
      this.lastShot.preState,
      this.lastShot.seat,
      this.lastShot.cmd,
      this.lastShot.result,
      true,
      this.lastShot.physics,
    );
  }

  private undoPractice(): void {
    if (this.mode !== 'practice' || this.phase.kind === 'stroke') return;
    this.cancelRefereePresentation();
    if (this.session?.undo?.()) {
      this.lastShot = null;
      this.sound.playUiTick();
      this.hud.showToast('已撤销上一杆');
    }
  }

  private updateSettings(patch: Partial<Settings>): void {
    const {
      bridgeAccessory,
      cueStyle,
      breakCue,
      tipId,
      chalkId,
      restStyle,
      clothStyle,
      handGesture,
      cigaretteId,
      tableTier,
      setupMode,
      ...rest
    } = patch;
    const qualityChanged = rest.quality !== undefined && rest.quality !== this.settings.quality;
    if (rest.quality !== undefined) {
      this.qualityLocked = true;
      this.settings = { ...this.settings, ...rest, qualityManual: true };
    } else if (Object.keys(rest).length > 0) {
      this.settings = { ...this.settings, ...rest };
    }
    if (tableTier !== undefined && isTableTierId(tableTier)) {
      this.settings = { ...this.settings, tableTier };
      if (this.screen === 'menu') {
        this.setActiveVariant(this.variant, this.playerCount, tableTier);
        this.setupShowcaseRack();
      }
    }
    if (setupMode !== undefined && isSetupMode(setupMode)) {
      this.settings = { ...this.settings, setupMode };
      if (this.screen === 'menu') {
        this.activeSetupMode = setupMode;
      }
    }
    saveSettings(this.settings);

    if (qualityChanged) {
      this.engine.quality = QUALITY[this.settings.quality];
      this.stage.applyQuality();
      this.uiRoot.classList.toggle('low-fx', !this.engine.quality.backdropBlur);
    }
    this.sound.setVolume(this.settings.volume);
    this.sound.setAmbience(this.settings.ambience);

    if (bridgeAccessory !== undefined) this.selectBridgeAccessory(bridgeAccessory);
    if (cueStyle !== undefined) this.selectCueStyle(cueStyle);
    if (breakCue !== undefined) this.selectBreakCue(breakCue);
    if (tipId !== undefined) this.selectCueTip(tipId);
    if (chalkId !== undefined) this.selectChalkBrand(chalkId);
    if (restStyle !== undefined) this.selectRestStyle(restStyle);
    if (clothStyle !== undefined) this.selectClothStyle(clothStyle);
    if (handGesture !== undefined) this.selectHandGesture(handGesture);
    if (cigaretteId !== undefined) this.selectCigarette(cigaretteId);
    this.syncHud();
  }

  private drainPhysicsEvents(): void {
    this.camRight.set(1, 0, 0).applyQuaternion(this.stage.camera.quaternion);
    const camPos = this.stage.camera.position;
    const strokeShot = this.phase.kind === 'stroke' ? this.phase.cmd.shot : null;
    const strokeSeat = this.phase.kind === 'stroke' ? this.phase.seat : null;
    const shooterChalk =
      this.strokePreState && strokeSeat !== null
        ? (this.strokePreState.chalk[strokeSeat] ?? this.myChalkLevel())
        : this.game
          ? (this.game.chalk[this.game.turn] ?? this.myChalkLevel())
          : this.myChalkLevel();
    const tableStyle = tableStyleForVariant(this.strokePreState?.variant ?? this.variant);
    const shotEl = strokeShot ? Math.atan2(Math.abs(strokeShot.es), Math.abs(strokeShot.ec)) : undefined;

    for (let i = this.strokeEventCursor; i < this.world.events.length; i++) {
      const ev = this.world.events[i];
      this.tmpVec.set(ev.x - camPos.x, 0, ev.z - camPos.z);
      const dist = this.tmpVec.length() || 1;
      const pan = this.tmpVec.dot(this.camRight) / dist;
      this.sound.playEvent(ev, pan, {
        chalkLevel: shooterChalk,
        tableStyle,
        oa: ev.oa ?? strokeShot?.oa,
        ob: ev.ob ?? strokeShot?.ob,
        el: ev.es !== undefined ? Math.asin(Math.min(1, Math.max(0, ev.es))) : shotEl,
      });
      if (ev.kind === EV_POT) {
        this.stage.effects.flashPocket(ev.b);
        this.lastStrokePotPockets.set(ev.a, ev.b);
      }
    }
    this.strokeEventCursor = this.world.events.length;
  }

  private announceCalls(calls: Call[], state: GameState): boolean {
    if (calls.length === 0) return false;
    const pName = (s: number): string => this.players[s]?.name || `Player ${s + 1}`;
    const fmtSigned = (n: number): string => (n > 0 ? `+${n}` : String(n));

    for (const c of calls) {
      if (c.k === 'chase') {
        this.sound.playApplause(c.kind === 'bigGold' || c.kind === 'goldenBall' ? 'century' : 'polite');
        const deltaStr = c.deltas.map((d, i) => `${pName(i)} ${fmtSigned(d)}`).join(' · ');
        this.hud.showCallout(
          { title: CHASE_TITLE_ZH[c.kind], subtitle: `${pName(c.winner)} 胜 · ${deltaStr}`, tone: 'win' },
          3000,
        );
        return true;
      }
      if (c.k === 'chaseFoul') {
        this.hud.showCallout(
          {
            title: `FOUL · 追分犯规 (-${c.pts}/+${c.pts})`,
            subtitle: `${FOUL_TEXT_ZH[c.reason]} · ${pName(c.offender)} -${c.pts} / ${pName(c.to)} +${c.pts} · 自由球`,
            tone: 'foul',
          },
          2700,
        );
        return true;
      }
      if (c.k === 'frame') {
        this.sound.playApplause('century');
        this.hud.showCallout(
          { title: 'FRAME WON', subtitle: `${pName(c.winner)} 赢得本局`, tone: 'win' },
          2800,
        );
        return true;
      }
      if (c.k === 'respot') {
        this.hud.showCallout(
          { title: 'RE-SPOTTED BLACK', subtitle: '比分打平 · 争黑球加赛', tone: 'gold' },
          2600,
        );
        return true;
      }
      if (c.k === 'foul') {
        const miss = calls.some((x) => x.k === 'miss');
        const free = calls.some((x) => x.k === 'freeBall');
        const warn = calls.some((x) => x.k === 'warn');
        const inHandCall = calls.find((x): x is Extract<Call, { k: 'inHand' }> => x.k === 'inHand');
        const inHandText = inHandCall
          ? inHandCall.zone === 'kitchen'
            ? '对手获开球线后自由球'
            : inHandCall.zone === 'd'
              ? '对手获 D 区自由球'
              : '对手获全台自由球'
          : '';
        const title =
          c.pts > 0
            ? miss
              ? `FOUL & A MISS · ${c.pts}`
              : `FOUL · ${c.pts} POINTS`
            : 'FOUL · 犯规';
        const extra = [
          FOUL_TEXT_ZH[c.reason],
          free ? '自由球' : '',
          inHandText,
          warn ? '警告：连续两次空杆' : '',
        ]
          .filter(Boolean)
          .join(' · ');
        this.hud.showCallout({ title, subtitle: extra, tone: 'foul' }, 2600);
        return true;
      }
      if (c.k === 'suit') {
        const label = c.suit === 'solids' ? '全色球 (1-7)' : '花色球 (9-15)';
        this.hud.showCallout(
          {
            title: c.suit === 'solids' ? 'SOLIDS · 全色' : 'STRIPES · 花色',
            subtitle: `${pName(c.seat)} 锁定${label}`,
            tone: 'gold',
          },
          2200,
        );
        return true;
      }
      if (c.k === 'putBack') {
        this.hud.showCallout({ title: 'PUT BACK IN', subtitle: '对手要求从原地继续击球', tone: 'gold' }, 2000);
        return true;
      }
      if (c.k === 'replaced') {
        this.hud.showCallout({ title: 'BALLS REPLACED', subtitle: '裁判已将球形复位重打', tone: 'gold' }, 2000);
        return true;
      }
      if (c.k === 'inHand') {
        const sub =
          c.zone === 'anywhere'
            ? '可在台面任意位置摆放母球'
            : c.zone === 'kitchen'
              ? '请在开球线后摆放母球'
              : '请在 D 区摆放母球';
        this.hud.showCallout({ title: 'BALL IN HAND · 自由球', subtitle: sub, tone: 'gold' }, 2000);
        return true;
      }
      if (c.k === 'pot') {
        if (state.variant === 'snooker') {
          if (state.breakPts >= 100 && state.breakPts - c.pts < 100) {
            this.sound.playApplause('century');
            this.hud.showCallout({ title: `CENTURY BREAK · ${state.breakPts}`, subtitle: '单杆破百！', tone: 'win' }, 2800);
            return true;
          } else if (state.breakPts >= 50 && state.breakPts - c.pts < 50) {
            this.sound.playApplause('polite');
            this.hud.showCallout({ title: `HALF-CENTURY · ${state.breakPts}`, subtitle: '精彩 50+ 单杆！', tone: 'break' }, 2000);
            return true;
          } else if (state.breakPts >= 25 && state.breakPts % 25 < c.pts) {
            this.sound.playApplause('polite');
            this.hud.showCallout({ title: `BREAK ${state.breakPts}`, subtitle: `进球 +${c.pts}`, tone: 'break' }, 1500);
            return true;
          }
        } else if (state.breakPts >= 3) {
          this.sound.playApplause('polite');
          this.hud.showCallout({ title: `RUN OF ${state.breakPts}`, subtitle: `连续进球 ${state.breakPts} 颗！`, tone: 'break' }, 1500);
          return true;
        }
      }
    }
    return false;
  }

  private announceShotTagCallout(tel: ShotTelemetry, calls: readonly Call[], callShown: boolean): void {
    if (tel.tags.length === 0 || tel.fluke !== null) return;
    const hasFrameOrFoul = calls.some(
      (c) => c.k === 'foul' || c.k === 'chaseFoul' || c.k === 'frame' || c.k === 'chase' || c.k === 'respot',
    );
    if (hasFrameOrFoul) return;
    if (callShown && !tel.tags.includes('maximum_147')) return;

    for (const tag of TAG_CALLOUT_PRIORITY) {
      if (!tel.tags.includes(tag)) continue;
      const meta = SHOT_TAG_LABELS_ZH[tag];
      const isHighlightWin =
        tag === 'maximum_147' ||
        tag === 'century_break' ||
        tag === 'golden_break' ||
        tag === 'big_gold' ||
        tag === 'small_gold' ||
        tag === 'respot_black_win' ||
        tag === 'comeback_snookers';
      if (tag === 'maximum_147' || tag === 'century_break') {
        this.sound.playApplause('century');
      } else if (tag === 'bank_shot' || tag === 'plant_combo' || tag === 'long_pot' || tag === 'thin_cut') {
        this.sound.playApplause('polite');
      }
      this.hud.showCallout(
        {
          title: meta.title,
          subtitle: meta.subtitle,
          tone: isHighlightWin ? 'win' : 'break',
        },
        isHighlightWin ? 2800 : 1900,
      );
      return;
    }
  }

  private accumulatePlayerShotTelemetry(tel: ShotTelemetry): void {
    this.lastShotTags = tel.tags.slice();
    this.matchShots += 1;
    this.matchPots += tel.legalPots;
    this.matchTpaMade += tel.tpaMade;
    this.matchTpaErrors += tel.tpaErrors;
    if (tel.longPotAttempt) this.matchLongAttempts += 1;
    if (tel.longPotMade) this.matchLongMade += 1;
    if (tel.safetyAttempt) this.matchSafetyAttempts += 1;
    if (tel.safetySuccess) this.matchSafetySuccesses += 1;
    for (const tag of TAG_CALLOUT_PRIORITY) {
      if (tel.tags.includes(tag) && !this.matchHighlights.includes(tag)) {
        this.matchHighlights.push(tag);
      }
    }
  }

  private updateWallScoreboard(): void {
    if (!this.game) {
      this.stage.room.scoreboard.draw(null, getVariant(this.variant).shortNameEn);
      return;
    }
    const g = this.game;
    const spec = this.currentSpec();
    const names = Array.from({ length: g.playerCount }, (_, i) => this.players[i]?.name || `Player ${i + 1}`);
    const frames =
      this.mode === 'ghost' && this.activeGhost
        ? [this.activeGhost.ghost.playerRacks, this.activeGhost.ghost.ghostRacks]
        : this.mode === 'exam' && this.activeExam
          ? [this.activeExam.stepIndex + 1, this.activeExam.totalSteps]
          : Array.from({ length: g.playerCount }, (_, i) => g.frames[i] ?? 0);
    const points =
      this.mode === 'exam' && this.activeExam
        ? [this.activeExam.score, 100]
        : Array.from({ length: g.playerCount }, (_, i) => g.scores[i] ?? 0);
    const remaining = pointsRemaining(g);

    let title = spec.shortNameEn;
    let subtitle: string;
    let footerText: string;

    if (this.mode === 'exam' && this.activeExam) {
      title = 'PAT / BU EXAM';
      subtitle = `STEP ${this.activeExam.stepIndex + 1}/${this.activeExam.totalSteps} · SCORE ${this.activeExam.score}`;
      footerText = getExamDef(this.activeExam.examId).shortLabel;
    } else if (this.mode === 'ghost' && this.activeGhost) {
      title = 'PLAYING THE GHOST';
      subtitle = `RACE TO ${this.activeGhost.ghost.raceTo} · RACK ${this.activeGhost.ghost.rackNo}`;
      footerText = `STREAK  ${this.activeGhost.ghost.currentStreak}      BEST  ${this.activeGhost.ghost.bestStreak}`;
    } else if (this.mode === 'daily' && this.activeDaily) {
      title = 'DAILY CHALLENGE';
      subtitle = `${this.activeDaily.spec.dateKey} · PAR ${this.activeDaily.spec.parShots}`;
      footerText = `SHOTS  ${this.activeDaily.shotsTaken}      PAR  ${this.activeDaily.spec.parShots}`;
    } else if (spec.family === 'snooker') {
      subtitle =
        this.mode === 'tour' && this.activeTour
          ? `${getTourEvent(this.activeTour.run.eventId).shortLabel} · R${this.activeTour.run.round + 1} · BO${this.bestOf}`
          : `FRAME ${g.frameNo} · BEST OF ${this.bestOf}`;
      footerText = `BREAK  ${g.breakPts}      REMAINING  ${remaining}`;
    } else if (spec.family === 'eightBall') {
      subtitle =
        this.mode === 'tour' && this.activeTour
          ? `${getTourEvent(this.activeTour.run.eventId).shortLabel} · R${this.activeTour.run.round + 1} · BO${this.bestOf}`
          : `FRAME ${g.frameNo} · BEST OF ${this.bestOf}`;
      const suit = g.suits[g.turn] ?? 'open';
      const group = suit === 'open' ? 'OPEN TABLE' : suit === 'solids' ? 'SOLIDS 1-7' : 'STRIPES 9-15';
      footerText = `${group}      BALLS LEFT  ${remaining}`;
    } else {
      subtitle = `RACK ${g.frameNo}/${this.bestOf} · ${g.playerCount}P`;
      const lowest = ballsOn(g)[0];
      footerText = lowest ? `TARGET #${lowest}      RUN  ${g.breakPts}` : 'RACK COMPLETE';
    }

    this.stage.room.scoreboard.draw({
      names,
      frames,
      points,
      turn: g.phase === 'over' ? -1 : g.turn,
      breakPts: g.breakPts,
      frameNo: g.frameNo,
      bestOf: this.bestOf,
      remaining,
      title,
      subtitle,
      signedScores: spec.carryScores && this.mode !== 'ghost',
      footerText,
    });
  }

  private syncHud(): void {
    const authState = this.account.getAuthState();
    const user = this.account.getUser();
    const saved = this.loadSavedOnlineSeatForUser(user);
    const myChalk = this.myChalkLevel();
    const ballM = this.currentSpec().table.ballM;
    this.hud.render({
      screen: this.screen,
      mode: this.mode,
      variant: this.variant,
      playerCount: this.playerCount,
      tableTier: this.activeTableTier,
      setupMode: this.activeSetupMode,
      tableTdf: computeTableTdf(this.currentTableSpec()),
      maxCueSpeed: this.maxActiveCueSpeed(),
      handicapPlan: this.activeHandicapPlan,
      activeExam: this.activeExam,
      activeGhost: this.activeGhost,
      activeDaily: this.activeDaily,
      activeTour: this.activeTour,
      roomCode: this.roomCode,
      role: this.role,
      seat: this.seat,
      bestOf: this.bestOf,
      players: this.players,
      spectators: this.spectators,
      game: this.game,
      phase: this.phase,
      cameraMode: this.cameraRig.mode,
      sightFocus: this.cameraRig.sightFocus,
      aimEl: this.aim.el,
      aimOa: this.aim.oa,
      aimOb: this.aim.ob,
      aimMiscue: Math.hypot(this.aim.oa, this.aim.ob) > chalkWarnOffset(myChalk, ballM),
      nominated: this.aim.nominated,
      power: this.aim.power,
      drawing: this.phase.kind === 'aim' && this.phase.drawing,
      canReplay: this.lastShot !== null && this.phase.kind !== 'stroke',
      canUndo: this.mode === 'practice' && (this.game?.shotNo ?? 0) > 0 && this.phase.kind !== 'stroke',
      paused: this.paused,
      settings: this.settings,
      bridgePosture: this.currentBridgePosture,
      usingRest: this.currentUsingRest,
      restPreference: this.restPreference,
      connection: this.connection,
      rttMs: this.rttMs,
      savedRoomCode: saved?.code ?? null,
      initialJoinCode: '',
      viewport: this.viewport,
      fineAim: this.fineAim,
      shiftPullActive: this.shiftPull.active,
      shiftPullCancelZone: this.shiftPull.inCancelZone,
      shiftPullCharged: this.shiftPull.hasChargedEver,
      authState,
      user,
      unlocks: this.account.getUnlocks(),
      recentUsers: this.account.getRecentUsers(),
      accountOnline: this.account.isOnlineMode(),
      lastMatchSummary: this.lastMatchSummary,
      cuePreviews: this.hud.isArmoryOpen() ? this.stage.ensureCuePreviews() : this.stage.getCuePreviews(),
      emoteCooldownUntil: this.localEmoteCooldownUntil,
      flukePrompt: this.paused || this.hud.isHubOpen() ? null : this.flukeApology.getView(this.seat),
      disruption: this.disruption.getHudState({
        mode: this.mode,
        setupMode: this.activeSetupMode,
        screen: this.screen,
        role: this.role,
        seat: this.seat,
        game: this.game,
        phaseKind: this.phase.kind,
        equippedCigaretteId: this.settings.cigaretteId,
        nowMs: Date.now(),
        smokeAiming: this.smokeAimActive,
      }),
    });
    this.syncChalkHud();
  }

  private syncChalkHud(): void {
    const myChalk = this.myChalkLevel();
    const myStock = this.myChalkStock();
    const ballM = this.currentSpec().table.ballM;
    const safeOffset = chalkMiscueOffset(myChalk, ballM);
    const chalkActive = this.chalkMotion.active;
    const sweetSpot = this.chalkMotion.sweetSpot;
    const rhythmHit = this.chalkMotion.rhythmHit;
    this.lastChalkHudSyncKey = `${chalkActive ? 1 : 0}|${sweetSpot ? 1 : 0}|${rhythmHit ? 1 : 0}|${myStock.toFixed(2)}`;
    this.chalkHud.sync({
      screen: this.screen,
      canChalk: this.account.isLoggedIn() && this.canChalkInCurrentPhase() && myStock > 0,
      chalk: myChalk,
      safeOffset,
      chalkActive,
      sweetSpot,
      rhythmHit,
      autoChalk: this.settings.autoChalk,
      paused: this.paused,
      hubOpen: this.hud.isHubOpen(),
      touchUi: this.viewport.touchCapable || this.viewport.compactHud,
      chalkHex: `#${this.stage.cue.getChalkColor().toString(16).padStart(6, '0')}`,
    });
  }

  private pointerContext(): PointerContext {
    if (this.phase.kind === 'place') return { phase: 'place' };
    if (this.phase.kind === 'aim') {
      return { phase: 'aim', stance: this.phase.stance, drawing: this.phase.drawing };
    }
    return { phase: 'other' };
  }

  private applyGestureActions(actions: readonly GestureAction[], isTouchEvent = false): void {
    for (const action of actions) {
      switch (action.kind) {
        case 'cancel-stroke':
          this.cancelStroke();
          break;
        case 'place-commit':
          if (this.phase.kind === 'place') {
            this.cancelRefereePresentation();
            const hit = this.raycastCueZone(action.x, action.y);
            if (hit && hit.valid) {
              this.commitCuePlacement(hit.x, hit.z);
            }
          }
          break;
        case 'place-preview':
          if (action.fromTouch) this.hoveredBall = -1;
          if (this.phase.kind === 'place') {
            const prevValid = this.phase.valid;
            const hit = this.raycastCueZone(action.x, action.y);
            if (hit) {
              const zone = this.currentInHandZone();
              this.phase = { kind: 'place', x: hit.x, z: hit.z, valid: hit.valid };
              this.stage.effects.setPlacement(true, hit.x, hit.z, hit.valid, zone);
              if (action.fromTouch && prevValid !== hit.valid) {
                this.syncHud();
              }
            }
          }
          break;
        case 'place-tap':
          this.hoveredBall = -1;
          if (this.phase.kind === 'place') {
            if (this.referee.isBusy()) this.cancelRefereePresentation();
            const hit = this.raycastCueZone(action.x, action.y);
            if (hit) {
              const zone = this.currentInHandZone();
              this.phase = { kind: 'place', x: hit.x, z: hit.z, valid: hit.valid };
              this.stage.effects.setPlacement(true, hit.x, hit.z, hit.valid, zone);
              this.syncHud();
            }
          }
          break;
        case 'hover':
          if (this.phase.kind === 'aim') {
            this.hoveredBall = this.raycastBall(action.x, action.y, false);
          }
          break;
        case 'aim-drag':
          if (this.chalkMotion.cancelable) this.cancelChalk();
          if (this.referee.isBusy() && this.phase.kind === 'aim') this.cancelRefereePresentation();
          if (isTouchEvent) this.hoveredBall = -1;
          if (this.phase.kind === 'aim' && this.phase.stance === 'down') {
            const isFine = action.fine || this.fineAim;
            const mult = isFine ? 0.14 : 1;
            const fovScale =
              Math.tan(THREE.MathUtils.degToRad(this.cameraRig.getFov() * 0.5)) /
              Math.tan(THREE.MathUtils.degToRad(21));
            this.aim.yaw += action.dx * 0.0018 * this.settings.sensitivity * mult * fovScale;
            if (!isFine) {
              this.cameraRig.adjustDownLift(-action.dy * 0.0014);
            }
            this.recomputeMinElevation();
          }
          break;
        case 'peek-drag':
          if (this.phase.kind === 'aim') {
            this.cameraRig.orbitPeek(action.dx * 0.0045 * this.settings.sensitivity, -action.dy * 0.0022);
          }
          break;
        case 'peek-end':
          this.cameraRig.endPeek();
          break;
        case 'down-zoom':
          if (this.phase.kind === 'aim' && this.phase.stance === 'down') {
            this.cameraRig.adjustDownZoom(action.delta);
          }
          break;
        case 'overhead-aim':
          if (this.chalkMotion.cancelable) this.cancelChalk();
          if (this.referee.isBusy() && this.phase.kind === 'aim') this.cancelRefereePresentation();
          if (this.phase.kind === 'aim') {
            this.aimAtCursor(action.x, action.y);
          }
          break;
        case 'walk-look':
          if (this.cameraRig.mode === 'walk') {
            if (this.chalkMotion.cancelable) this.cancelChalk();
            this.cameraRig.rotateWalk(
              action.dx * 0.004 * this.settings.sensitivity,
              -action.dy * 0.003 * this.settings.sensitivity,
            );
          }
          break;
        case 'walk-move':
          if (this.cameraRig.mode === 'walk') {
            if (this.chalkMotion.cancelable) this.cancelChalk();
            this.cameraRig.panWalk(action.forward, action.right);
          }
          break;
        case 'tap':
          if (this.smokeAimActive) {
            this.smokeAimPointer = { x: action.x, y: action.y };
            this.confirmSmokeAim();
            break;
          }
          if (this.chalkMotion.rubbing) {
            if (this.chalkMotion.triggerRhythm()) {
              this.sound.playUiTick();
              this.syncHud();
            }
            break;
          }
          if (action.isTouch) this.hoveredBall = -1;
          if (this.phase.kind === 'aim') {
            const hitBall = this.raycastBall(action.x, action.y, action.isTouch);
            if (hitBall === CUE && this.phase.stance === 'walk') {
              this.setStance('down');
            } else if (hitBall > CUE && this.game) {
              if (this.referee.isBusy()) this.cancelRefereePresentation();
              if (
                this.game.variant === 'snooker' &&
                ((this.game.phase === 'reds' && this.game.onColour && isColour(hitBall)) || this.game.freeBall)
              ) {
                this.setNominated(hitBall);
              } else {
                const [cx, cz] = this.activeCueXZ();
                this.aim.yaw = Math.atan2(this.game.xz[hitBall * 2 + 1] - cz, this.game.xz[hitBall * 2] - cx);
                this.recomputeMinElevation();
              }
            }
          }
          break;
      }
    }
  }

  private bindInputs(): void {
    const handleViewportResize = (): void => {
      this.engine.resize();
      this.applyViewportProfile(true);
    };
    window.addEventListener('resize', handleViewportResize);
    window.addEventListener('orientationchange', handleViewportResize);
    window.visualViewport?.addEventListener('resize', handleViewportResize);

    document.addEventListener('visibilitychange', () => {
      this.sound.setSuspended(document.hidden);
      if (document.hidden) {
        this.keys.clear();
        if (this.shiftPull.active || this.spaceCharging) {
          this.cancelStroke();
        } else {
          this.applyGestureActions(this.gestures.reset());
        }
      }
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      if (this.shiftPull.active || this.spaceCharging) {
        this.cancelStroke();
      } else {
        this.applyGestureActions(this.gestures.reset());
      }
    });

    window.addEventListener(
      'pointermove',
      (ev) => {
        if (ev.pointerType !== 'touch') {
          this.lastPointerY = ev.clientY;
        }
        if (this.shiftPull.active) {
          this.shiftPull.updatePointer(ev.clientY, window.innerHeight);
        }
      },
      { passive: true },
    );

    window.addEventListener('pointerdown', (ev) => {
      if (this.shiftPull.active && ev.button === 2) {
        ev.preventDefault();
        this.cancelStroke();
      }
    });

    window.addEventListener('contextmenu', (ev) => {
      if (this.shiftPull.active) {
        ev.preventDefault();
        this.cancelStroke();
      }
    });

    const unlockAudio = (): void => this.sound.unlock();
    window.addEventListener('touchend', unlockAudio, { passive: true });
    window.addEventListener('pointerdown', unlockAudio, { passive: true });

    window.addEventListener('keydown', (ev) => {
      if ((ev.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (!this.account.isLoggedIn()) return;
      this.sound.unlock();
      const code = ev.code;
      this.keys.add(code);

      if (code === 'Escape') {
        if (this.hud.isHubOpen()) {
          this.hud.closeHub();
          return;
        }
        if (this.phase.kind === 'aim' && this.phase.drawing) {
          this.cancelStroke();
          return;
        }
        if (this.chalkMotion.cancelable) {
          this.cancelChalk();
          return;
        }
        if (this.smokeAimActive) {
          this.cancelSmokeAim();
          return;
        }
        if (this.screen === 'table') {
          this.setPausedState(!this.paused);
          this.syncHud();
        }
        return;
      }

      if (this.paused || this.screen !== 'table' || this.hud.isHubOpen()) return;

      if (code === 'AltLeft' || code === 'AltRight') {
        ev.preventDefault();
      }

      if (code === 'Tab' || code === 'KeyV') {
        ev.preventDefault();
        const isOver = this.cameraRig.mode === 'overhead';
        const isWatchPhase =
          this.role === 'spectator' ||
          this.phase.kind === 'wait' ||
          this.phase.kind === 'spectate' ||
          (this.phase.kind === 'stroke' && this.phase.seat !== this.seat && !this.phase.replay);
        const fallback: TableStance = isWatchPhase
          ? normalizeWatchStance(this.preOverheadPosture)
          : this.preOverheadPosture === 'broadcast'
            ? 'walk'
            : this.preOverheadPosture;
        this.setStance(isOver ? fallback : 'overhead');
        return;
      }
      if (code === 'Digit1') {
        this.setStance('walk');
        return;
      }
      if (code === 'Digit2') {
        const isWatchPhase =
          this.role === 'spectator' ||
          this.phase.kind === 'wait' ||
          this.phase.kind === 'spectate' ||
          (this.phase.kind === 'stroke' && this.phase.seat !== this.seat && !this.phase.replay);
        if (isWatchPhase) {
          this.setStance('broadcast');
        } else if (this.phase.kind === 'aim') {
          this.setStance(this.phase.stance === 'down' ? 'walk' : 'down');
        }
        return;
      }
      if (code === 'KeyE' && !ev.repeat && canEnterAimDown(this.phase.kind, this.cameraRig.mode)) {
        this.setStance('down');
        return;
      }
      const ctx = this.currentInputContext();
      if (code === 'Digit5' && !ev.repeat) {
        this.triggerEmote('hurry');
        return;
      }
      if (code === 'Digit6' && !ev.repeat) {
        this.triggerEmote('taunt');
        return;
      }
      if (code === 'Digit7' && !ev.repeat) {
        this.triggerEmote('applaud');
        return;
      }
      if (code === 'Digit8' && !ev.repeat) {
        this.triggerEmote('shrug');
        return;
      }
      if (code === 'Digit9' && !ev.repeat) {
        this.triggerEmote('apologize');
        return;
      }
      if (code === 'BracketLeft' && !ev.repeat) {
        this.triggerDisruption('smoke');
        return;
      }
      if (code === 'BracketRight' && !ev.repeat) {
        this.triggerDisruption('chalk_dust');
        return;
      }
      if (code === 'KeyR') {
        this.replayLastShot();
        return;
      }
      if (code === 'KeyZ') {
        this.undoPractice();
        return;
      }
      if (code === 'KeyX' && (ctx === 'aimDown' || ctx === 'overhead')) {
        this.setSpin(0, 0);
        return;
      }
      if (code === 'KeyF' && !ev.repeat && ctx === 'aimDown') {
        this.toggleSightFocus();
        return;
      }
      if (code === 'KeyC' && !ev.repeat && ctx === 'aimDown') {
        this.triggerFeather();
        return;
      }
      if (code === 'KeyT' && !ev.repeat) {
        this.triggerChalk();
        return;
      }
      if (code === 'KeyG' && !ev.repeat && (ctx === 'aimDown' || ctx === 'overhead')) {
        this.cycleRestPreference();
        return;
      }
      if (code === 'KeyH' && !ev.repeat) {
        this.cycleBridgeAccessory();
        return;
      }
      if (code === 'KeyB' && !ev.repeat) {
        this.cycleCueStyle();
        return;
      }
      if (code === 'Enter' && this.phase.kind === 'place') {
        this.confirmAutoPlace();
        return;
      }
      if (code === 'ShiftLeft' || code === 'ShiftRight') {
        if (
          !ev.repeat &&
          this.phase.kind === 'aim' &&
          (ctx === 'aimDown' || ctx === 'overhead') &&
          !this.phase.drawing &&
          !this.spaceCharging &&
          !this.shiftPull.active
        ) {
          if (this.referee.isBusy()) this.cancelRefereePresentation();
          this.cancelChalk();
          this.feather.stop();
          this.applyGestureActions(this.gestures.reset());
          this.shiftPull.begin(this.lastPointerY, window.innerHeight);
          this.aim.power = 0;
          this.phase = { ...this.phase, drawing: true, pull: 0.02 };
          this.setShiftPullCursor(true, false);
          this.lastShiftHudFrac = 0;
          this.lastShiftHudCancel = true;
          this.lastShiftHudCharged = false;
          this.syncHud();
        }
        return;
      }
      if (code === 'Space') {
        ev.preventDefault();
        if (this.phase.kind === 'aim') {
          if (canEnterAimDown(this.phase.kind, this.cameraRig.mode)) {
            if (!ev.repeat) {
              this.setStance('down');
            }
          } else if (
            (ctx === 'aimDown' || ctx === 'overhead') &&
            !this.spaceCharging &&
            !this.shiftPull.active &&
            !this.phase.drawing &&
            !ev.repeat
          ) {
            if (this.referee.isBusy()) this.cancelRefereePresentation();
            this.cancelChalk();
            this.feather.stop();
            this.spaceCharging = true;
            this.spaceDir = 1;
            this.aim.power = 0.25;
            this.phase = { ...this.phase, drawing: true, pull: 0.03 };
            this.syncHud();
          }
        }
      }
    });

    window.addEventListener('keyup', (ev) => {
      this.keys.delete(ev.code);
      if (!this.account.isLoggedIn()) return;
      if (
        (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') &&
        this.shiftPull.active &&
        !this.keys.has('ShiftLeft') &&
        !this.keys.has('ShiftRight')
      ) {
        if (this.phase.kind === 'aim' && !this.paused && this.screen === 'table' && !this.hud.isHubOpen()) {
          const released = this.shiftPull.release();
          this.clearShiftPullState();
          if (released.shouldFire) {
            this.executeShot(this.speedFromFrac(released.frac));
          } else {
            this.cancelStroke();
          }
        } else {
          this.clearShiftPullState();
          if (this.phase.kind === 'aim' && this.phase.drawing) {
            this.cancelStroke();
          }
        }
        return;
      }
      if (ev.code === 'Space' && this.spaceCharging && this.phase.kind === 'aim') {
        this.spaceCharging = false;
        this.executeShot(this.aim.power);
      }
    });

    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

    this.canvas.addEventListener('pointerdown', (ev) => {
      this.sound.unlock();
      if (!this.account.isLoggedIn() || this.paused || this.screen !== 'table' || this.hud.isHubOpen()) return;
      if (this.shiftPull.active) {
        if (ev.button === 2) {
          this.cancelStroke();
        }
        return;
      }
      if (ev.button === 2 && this.smokeAimActive) {
        this.cancelSmokeAim();
        return;
      }
      const isTouch = ev.pointerType !== 'mouse';
      if (isTouch) this.hoveredBall = -1;
      const actions = this.gestures.onDown(toPointerSample(ev), this.pointerContext());
      if (this.gestures.activeMode !== 'idle') {
        try {
          this.canvas.setPointerCapture(ev.pointerId);
        } catch {
        }
      }
      this.applyGestureActions(actions, isTouch);
    });

    this.canvas.addEventListener('pointermove', (ev) => {
      if (!this.account.isLoggedIn() || this.paused || this.screen !== 'table' || this.hud.isHubOpen()) return;
      if (this.shiftPull.active) {
        return;
      }
      if (this.smokeAimActive) {
        this.smokeAimPointer = { x: ev.clientX, y: ev.clientY };
      }
      const isTouch = ev.pointerType !== 'mouse';
      if (isTouch) this.hoveredBall = -1;
      this.applyGestureActions(this.gestures.onMove(toPointerSample(ev), this.pointerContext()), isTouch);
    });

    this.canvas.addEventListener('pointerup', (ev) => {
      if (this.canvas.hasPointerCapture(ev.pointerId)) {
        try {
          this.canvas.releasePointerCapture(ev.pointerId);
        } catch {
        }
      }
      if (!this.account.isLoggedIn()) {
        this.gestures.reset();
        return;
      }
      const isTouch = ev.pointerType !== 'mouse';
      if (isTouch) this.hoveredBall = -1;
      this.applyGestureActions(this.gestures.onUp(toPointerSample(ev), this.pointerContext()), isTouch);
    });

    const handlePointerCancel = (ev: PointerEvent): void => {
      if (this.canvas.hasPointerCapture(ev.pointerId)) {
        try {
          this.canvas.releasePointerCapture(ev.pointerId);
        } catch {
        }
      }
      this.applyGestureActions(this.gestures.onCancel(ev.pointerId), ev.pointerType !== 'mouse');
    };
    this.canvas.addEventListener('pointercancel', handlePointerCancel);
    this.canvas.addEventListener('lostpointercapture', handlePointerCancel);

    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        if (!this.account.isLoggedIn() || this.screen !== 'table' || this.paused || this.hud.isHubOpen()) return;
        if (this.phase.kind === 'aim' && this.phase.stance === 'down') {
          this.cameraRig.adjustDownZoom(ev.deltaY * 0.0008);
        }
      },
      { passive: true },
    );
  }

  private aimAtCursor(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.stage.camera);
    const hit = this.raycaster.ray.intersectPlane(this.bedPlane, this.tmpVec);
    if (!hit) return;
    const [cx, cz] = this.activeCueXZ();
    const dx = hit.x - cx;
    const dz = hit.z - cz;
    if (Math.hypot(dx, dz) < 0.015) return;
    this.aim.yaw = Math.atan2(dz, dx);
    this.recomputeMinElevation();
  }

  private setShiftPullCursor(active: boolean, charged: boolean): void {
    this.canvas.classList.toggle('is-shift-pulling', active);
    this.canvas.classList.toggle('is-shift-charged', active && charged);
  }

  private clearShiftPullState(): void {
    this.shiftPull.cancel();
    this.lastShiftHudFrac = -1;
    this.lastShiftHudCancel = false;
    this.lastShiftHudCharged = false;
    this.setShiftPullCursor(false, false);
  }

  private cancelStroke(): void {
    this.feather.stop();
    this.spaceCharging = false;
    this.clearShiftPullState();
    this.applyGestureActions(this.gestures.reset());
    if (this.phase.kind === 'aim') {
      this.phase = { ...this.phase, drawing: false, pull: 0.02 };
      this.syncHud();
    }
  }

  private raycastCueZone(clientX: number, clientY: number): { x: number; z: number; valid: boolean } | null {
    if (!this.game) return null;
    const t = this.currentTableSpec();
    const zone = this.currentInHandZone();
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.stage.camera);
    const hit = this.raycaster.ray.intersectPlane(this.bedPlane, this.tmpVec);
    if (!hit) return null;

    let x = hit.x;
    let z = hit.z;
    const margin = t.ballR + 0.004;
    if (zone === 'd') {
      x = Math.min(t.lineX, x);
      const dx = x - t.lineX;
      const r = Math.hypot(dx, z);
      if (r > t.dRadius - 0.0005) {
        const scale = (t.dRadius - 0.0005) / r;
        x = t.lineX + dx * scale;
        z = z * scale;
      }
    } else if (zone === 'kitchen') {
      x = THREE.MathUtils.clamp(x, -t.hl + margin, t.lineX);
      z = THREE.MathUtils.clamp(z, -t.hw + margin, t.hw - margin);
    } else {
      x = THREE.MathUtils.clamp(x, -t.hl + margin, t.hl - margin);
      z = THREE.MathUtils.clamp(z, -t.hw + margin, t.hw - margin);
    }
    return { x, z, valid: validCuePlacement(this.game, x, z) };
  }

  private raycastBall(clientX: number, clientY: number, isTouch = false): number {
    const layout = this.buildLayoutWithCue();
    if (!layout) return -1;
    const spec = this.currentSpec();
    const ballR = this.currentTableSpec().ballR;
    const hitRadiusSq = (ballR * (isTouch ? 2.15 : 1.45)) ** 2;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.stage.camera);
    const ray = this.raycaster.ray;
    let best = -1;
    let bestDist = Infinity;
    const center = new THREE.Vector3();
    for (let i = 0; i < spec.numBalls; i++) {
      if (!layout.on[i]) continue;
      center.set(layout.xz[i * 2], ballR, layout.xz[i * 2 + 1]);
      const d = ray.distanceSqToPoint(center);
      if (d <= hitRadiusSq) {
        const camD = center.distanceTo(ray.origin);
        if (camD < bestDist) {
          bestDist = camD;
          best = i;
        }
      }
    }
    return best;
  }

  private tick = (now: number): void => {
    const frameSec = (now - this.lastRaf) / 1000;
    const rawDt = Math.min(0.4, Math.max(0.001, frameSec));
    const dt = Math.min(0.05, rawDt);
    this.lastRaf = now;

    this.trackPerformance(frameSec);
    this.idleClock += dt;
    this.stepControls(dt);
    this.stepSimulation(rawDt);

    const [cx, cz] = this.activeCueXZ();
    const drawTension =
      this.phase.kind === 'aim' && this.phase.drawing
        ? THREE.MathUtils.clamp((this.phase.pull - 0.02) / 0.36, 0, 1)
        : 0;
    this.cameraRig.update(dt, cx, cz, this.aim, this.world, this.currentInHandZone(), drawTension);

    this.stepVisuals(dt);
    let localSmokeEmitterPos: { x: number; y: number; z: number } | null = null;
    if (this.screen === 'table' && this.role === 'player') {
      const camMode = this.cameraRig.mode;
      if (camMode === 'walk' || camMode === 'down') {
        const p = this.stage.smokeViewmodel.getMouthEmitterWorldPos(this.stage.camera, this.smokeOriginVec);
        localSmokeEmitterPos = { x: p.x, y: p.y, z: p.z };
      } else if (this.seat !== null) {
        const p = this.stage.avatars.getMouthWorldPosition(this.seat, this.smokeOriginVec);
        if (p) localSmokeEmitterPos = { x: p.x, y: p.y, z: p.z };
      }
    }
    this.disruption.update({
      dt,
      nowSec: now / 1000,
      mode: this.mode,
      screen: this.screen,
      game: this.game,
      localSeat: this.seat,
      phaseKind: this.phase.kind,
      isAimingIdle: this.phase.kind === 'aim' && !this.phase.drawing && !this.chalkMotion.active && !this.feather.active,
      sight: this.currentDisruptionSightline(),
      session: this.session,
      stage: this.stage,
      playerCount: this.playerCount,
      muteOpponentEmotes: this.settings.muteOpponentEmotes,
      aiDisruptionLevel: this.settings.aiDisruptionLevel,
      avatarMotion: this.avatarMotion,
      resolvedAvatars: this.lastResolvedAvatars,
      localSmokeEmitterPos,
      sound: this.sound,
      onToast: (msg, ms) => this.hud.showToast(msg, ms),
      onSyncHud: () => this.syncHud(),
    });
    this.stage.bridgeHand.update(dt);
    this.stage.effects.update(dt, this.stage.camera.position);
    this.stage.disruption.update(dt, this.stage.camera.position);
    this.stage.balls.sync(this.world, rawDt);
    this.stepShotClock();

    this.engine.render();
    this.frames++;
    requestAnimationFrame(this.tick);
  };

  private setPausedState(nextPaused: boolean): void {
    if (nextPaused && (this.shiftPull.active || this.spaceCharging)) {
      this.cancelStroke();
    }
    this.paused = nextPaused;
    this.localClockPausedAt = nextPaused && this.mode !== 'online' ? Date.now() : null;
    this.session?.setPaused?.(nextPaused);
  }

  private currentShotClockRemainingSec(): number | null {
    if (
      this.screen !== 'table' ||
      !this.game ||
      this.game.phase === 'over' ||
      (this.phase.kind === 'stroke' && !this.phase.replay) ||
      !this.activeShotClock
    ) {
      return null;
    }
    const nowMs =
      this.paused && this.mode !== 'online' && this.localClockPausedAt !== null
        ? this.localClockPausedAt
        : Date.now();
    const remMs = computeShotClockRemainingMs(this.activeShotClock, nowMs);
    if (remMs === null) return null;
    return Math.ceil(remMs / 1000);
  }

  private stepShotClock(): void {
    if (this.paused && this.mode !== 'online') return;
    const sec = this.currentShotClockRemainingSec();
    const isMyTurn =
      sec !== null &&
      this.role === 'player' &&
      this.seat !== null &&
      this.activeShotClock !== null &&
      this.activeShotClock.seat === this.seat;
    this.hud.setShotClockDisplay(sec, isMyTurn);
    if (sec === null || !isMyTurn || !this.activeShotClock) {
      this.lastShotClockTickKey = '';
      return;
    }
    const tickKey = `${this.activeShotClock.startedAt}|${sec}`;
    if (tickKey !== this.lastShotClockTickKey) {
      this.lastShotClockTickKey = tickKey;
      if (sec === SHOT_CLOCK_WARNING_SEC) {
        this.sound.playShotClockTick(false);
      } else if (sec <= SHOT_CLOCK_URGENT_SEC && sec >= 1) {
        this.sound.playShotClockTick(true);
      }
    }
  }

  private trackPerformance(frameSec: number): void {
    if (this.qualityLocked || this.settings.quality === 'low' || document.hidden) return;
    if (frameSec <= 0 || frameSec > 0.35) return;
    if (this.perfWarmup > 0) {
      this.perfWarmup--;
      return;
    }
    this.perfSamples.push(frameSec);
    if (this.perfSamples.length < 18) return;
    const sorted = this.perfSamples.slice().sort((a, b) => a - b);
    this.perfSamples.length = 0;
    const mid = sorted.length >> 1;
    const median = (sorted[mid - 1] + sorted[mid]) * 0.5;
    const slowLimit = this.viewport.coarsePointer ? 0.044 : 0.055;
    if (median <= slowLimit) return;

    const next: QualityName =
      this.settings.quality === 'ultra' ? 'high'
      : this.settings.quality === 'high' ? 'medium'
      : 'low';
    this.settings.quality = next;
    this.engine.quality = QUALITY[next];
    this.stage.applyQuality();
    this.uiRoot.classList.toggle('low-fx', !this.engine.quality.backdropBlur);
    this.perfWarmup = 12;
    this.syncHud();
    const label = next === 'low' ? '低画质' : next === 'medium' ? '中画质' : '高画质';
    this.hud.showToast(`检测到画面较卡顿，已自动切换为${label}`, 3200);
  }

  private computeCueShadowSig(): number {
    const c = this.stage.cue.group;
    const r = this.stage.rivalCue.group;
    const handVisible = this.stage.bridgeHand.isVisible();
    let sig = (c.visible ? 1 : 0) + (r.visible ? 2 : 0) + (handVisible ? 4 : 0);
    if (c.visible) {
      if (this.phase.kind === 'aim' && !this.chalkMotion.active) {
        sig += this.aim.yaw * 13.1 + this.aim.el * 17.3 + this.aim.oa * 23.7
          + this.aim.ob * 31.3 + this.phase.pull * 37.9;
      } else {
        sig += c.position.x * 13.1 + c.position.y * 17.3 + c.position.z * 23.7
          + c.quaternion.x * 31.3 + c.quaternion.y * 37.9 + c.quaternion.z * 41.1 + c.quaternion.w * 43.3;
      }
    }
    if (r.visible) {
      sig += r.position.x * 53.1 + r.position.y * 59.3 + r.position.z * 61.7
        + r.quaternion.x * 67.3 + r.quaternion.y * 71.9 + r.quaternion.z * 73.1 + r.quaternion.w * 79.3;
    }
    if (handVisible) {
      const handRoot = this.stage.bridgeHand.group.children[0];
      if (handRoot) {
        sig += handRoot.position.x * 83.1 + handRoot.position.y * 89.3 + handRoot.position.z * 97.7
          + handRoot.quaternion.x * 101.3 + handRoot.quaternion.y * 103.9
          + handRoot.quaternion.z * 107.1 + handRoot.quaternion.w * 109.3;
      }
      sig += this.bridgeShadowSalt
        + (BRIDGE_POSTURE_CODE.get(this.currentBridgePosture) ?? 0) * 151.1
        + (this.currentUsingRest ? 157.3 : 0)
        + this.stage.bridgeHand.getShadowSalt() * 163.7;
    }
    return sig;
  }

  private stepControls(dt: number): void {
    if (!this.account.isLoggedIn() || this.screen !== 'table' || this.paused || this.hud.isHubOpen()) return;

    if (
      this.chalkMotion.cancelable &&
      (this.keys.has('KeyW') ||
        this.keys.has('KeyA') ||
        this.keys.has('KeyS') ||
        this.keys.has('KeyD') ||
        this.keys.has('ArrowUp') ||
        this.keys.has('ArrowDown') ||
        this.keys.has('ArrowLeft') ||
        this.keys.has('ArrowRight'))
    ) {
      this.cancelChalk();
    }

    const altFine = this.keys.has('AltLeft') || this.keys.has('AltRight') || this.fineAim;
    const ctx = this.currentInputContext();

    if (ctx === 'walk') {
      const fwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
      const side = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      this.cameraRig.moveWalk(fwd, side, dt);
      return;
    }

    if (this.phase.kind === 'aim' && (ctx === 'aimDown' || ctx === 'overhead')) {
      if (this.shiftPull.active) {
        const snap = this.shiftPull.step(dt);
        this.aim.power = snap.frac > 0.001 ? this.speedFromFrac(snap.frac) : 0;
        this.phase = { ...this.phase, drawing: true, pull: snap.pull };
        this.setShiftPullCursor(true, !snap.inCancelZone);
        if (snap.milestoneCrossed !== null) {
          this.sound.playDrawTensionTick(snap.milestoneCrossed);
        }
        if (
          Math.abs(snap.frac - this.lastShiftHudFrac) > 0.002 ||
          snap.inCancelZone !== this.lastShiftHudCancel ||
          snap.hasCharged !== this.lastShiftHudCharged
        ) {
          this.lastShiftHudFrac = snap.frac;
          this.lastShiftHudCancel = snap.inCancelZone;
          this.lastShiftHudCharged = snap.hasCharged;
          this.syncHud();
        }
      }

      const turn = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      if (turn !== 0 && !this.shiftPull.active) {
        if (this.referee.isBusy()) this.cancelRefereePresentation();
        this.aim.yaw += turn * dt * (altFine ? 0.14 : 0.72);
        this.recomputeMinElevation();
      }

      const elDelta = (this.keys.has('KeyQ') ? 1 : 0) - (this.keys.has('KeyE') ? 1 : 0);
      if (elDelta !== 0) {
        if (this.referee.isBusy()) this.cancelRefereePresentation();
        this.adjustElevation(elDelta * dt * 0.75);
      }

      const spinX = (this.keys.has('KeyL') ? 1 : 0) - (this.keys.has('KeyJ') ? 1 : 0);
      const spinY = (this.keys.has('KeyI') ? 1 : 0) - (this.keys.has('KeyK') ? 1 : 0);
      if (spinX !== 0 || spinY !== 0) {
        this.setSpin(this.aim.oa + spinX * dt * 0.8, this.aim.ob + spinY * dt * 0.8);
      }

      if (this.spaceCharging) {
        const maxSpeed = this.maxActiveCueSpeed();
        const rate = maxSpeed * 0.55;
        this.aim.power += this.spaceDir * rate * dt;
        if (this.aim.power >= maxSpeed) {
          this.aim.power = maxSpeed;
          this.spaceDir = -1;
        } else if (this.aim.power <= 0.25) {
          this.aim.power = 0.25;
          this.spaceDir = 1;
        }
        const frac = this.aim.power / maxSpeed;
        this.phase = { ...this.phase, drawing: true, pull: 0.02 + frac * 0.36 };
        this.syncHud();
      }
    } else if (this.shiftPull.active) {
      this.cancelStroke();
    }
  }

  private recordShotProgress(preState: GameState, postState: GameState, tel: ShotTelemetry): void {
    if (tel.hadFoul) this.localFrameFouls += 1;
    const nextStreak = tel.legalPots > 0 && !tel.hadFoul ? this.localPotStreak + tel.legalPots : 0;
    this.localPotStreak = postState.turn === this.seat ? nextStreak : 0;
    this.accumulatePlayerShotTelemetry(tel);

    if (!this.account.isLoggedIn() || this.mode === 'online') return;
    if (this.mode === 'exam' || this.mode === 'ghost' || this.mode === 'daily') return;
    this.localShotSeq += 1;
    const recordId = `${this.localSessionId}:m${this.localMatchSeq}:f${preState.frameNo}:s${this.localShotSeq}`;
    void this.recordLocalEvent({
      kind: 'shot',
      recordId,
      variant: preState.variant,
      mode: this.mode,
      pots: tel.legalPots,
      snookerBreak: tel.snookerBreak,
      potStreak: nextStreak,
      tags: tel.tags,
      longPotAttempt: tel.longPotAttempt,
      longPotMade: tel.longPotMade,
      safetyAttempt: tel.safetyAttempt,
      safetySuccess: tel.safetySuccess,
      tpaMade: tel.tpaMade,
      tpaErrors: tel.tpaErrors,
      ...(tel.bigGold ? { bigGold: true } : {}),
      ...(tel.smallGold ? { smallGold: true } : {}),
      ...(tel.goldenBreak ? { goldenBreak: true } : {}),
      ...(tel.respotBlackWin ? { respotBlackWin: true } : {}),
      ...(tel.totalClearance ? { totalClearance: true } : {}),
      ...(tel.tags.includes('comeback_snookers') ? { comebackSnookers: true } : {}),
    });
  }

  private stepSimulation(dt: number): void {
    if (this.phase.kind !== 'stroke') return;
    const { seat, cmd, result, replay } = this.phase;
    if (!this.strokeMotion || !this.strokePreState) {
      this.stage.setHandGesture(this.settings.handGesture);
      this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
      this.stage.bridgeHand.hide();
      this.applyAuthoritativeState(result.state, false);
      return;
    }

    const preState = this.strokePreState;
    const spec = resolveTableSpec(preState.variant, this.activeTableTier);
    const cx = preState.inHand && cmd.cue ? cmd.cue[0] : preState.xz[0];
    const cz = preState.inHand && cmd.cue ? cmd.cue[1] : preState.xz[1];
    const el = Math.atan2(cmd.shot.es, cmd.shot.ec);

    this.strokeElapsed += dt;
    const frame = this.strokeMotion.step(Math.min(dt, 0.08));
    this.applyStrokeFrame(cmd, cx, cz, el, frame);

    if (frame.impactTriggered) {
      this.strokeImpacted = true;
      const physics = this.strokePhysics ?? this.resolvePhysicsForShot(preState, seat);
      const started = startShot(this.world, preState, cmd, physics);
      if (!started) {
        this.stage.setHandGesture(this.settings.handGesture);
        this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
        this.stage.bridgeHand.hide();
        this.applyAuthoritativeState(result.state, false);
        return;
      }
      this.simAccum = 0;
      this.strokeEventCursor = 0;
      this.drainPhysicsEvents();
      const miscue = this.world.events.some((e) => e.kind === EV_MISCUE);
      const impactChalkColor =
        seat === this.seat || replay
          ? this.stage.cue.getChalkColor()
          : (this.stage.avatars.getSeat(seat)?.cue.getChalkColor() ?? this.stage.cue.getChalkColor());
      this.stage.effects.burstChalk(
        cx,
        spec.ballR,
        cz,
        cmd.shot.dx,
        cmd.shot.dz,
        cmd.shot.speed,
        miscue,
        impactChalkColor,
      );
      const postChalk = result.state.chalk[seat] ?? preState.chalk[seat] ?? CHALK_INITIAL;
      this.stage.avatars.setSeatChalkLevel(seat, postChalk);
      if (seat === this.seat || replay) {
        this.stage.cue.setChalkLevel(postChalk);
      }
      if (
        miscue &&
        seat === this.seat &&
        !replay &&
        !this.lowChalkHintShown &&
        (preState.chalk[seat] ?? CHALK_INITIAL) < 0.65
      ) {
        this.lowChalkHintShown = true;
        this.hud.showToast('皮头巧粉不足发生滑杆，按 T 擦粉恢复咬合', 3400);
      }
    }

    if (!this.strokeFollowStarted && frame.cameraCanFollow) {
      this.strokeFollowStarted = true;
      this.cameraRig.setSightFocus(false);
      const isWatchingOther = this.isWatchingOtherStroke(seat, replay);
      const watchStance = this.role === 'spectator' ? this.spectatorStance : this.waitStance;
      if (!isWatchingOther && !replay && this.cameraRig.mode === 'down') {
        this.cameraRig.beginShotStandUp(cx, cz, cmd.shot.dx, cmd.shot.dz);
        this.lastPosture = 'walk';
        this.waitStance = 'walk';
        this.syncHud();
      } else if (
        shouldStartStrokeFollow({
          currentMode: this.cameraRig.mode,
          isWatchingOther,
          watchStance,
          isReplay: replay,
        })
      ) {
        const followSide = isWatchingOther ? 0.72 : 0;
        this.cameraRig.beginShotFollow(cx, cz, cmd.shot.dx, cmd.shot.dz, followSide);
        this.syncHud();
      }
    }

    if (this.strokeImpacted) {
      this.simAccum += dt;
      const maxStepsPerFrame = 420;
      let ran = 0;
      while (this.simAccum >= PHYS.dt && this.world.moving && ran < maxStepsPerFrame) {
        this.world.step();
        this.simAccum -= PHYS.dt;
        ran++;
      }
      this.drainPhysicsEvents();

      let totalSpeed = 0;
      for (let i = 0; i < this.world.numBalls; i++) {
        if (this.world.state[i] === ST_MOVE) {
          totalSpeed += Math.hypot(this.world.vel[i * 3], this.world.vel[i * 3 + 2]);
        }
      }
      this.sound.updateRoll(totalSpeed);
    }

    const isLocalStrokeVisual = seat === this.seat || replay;
    if (this.world.moving || (isLocalStrokeVisual && (frame.cueVisible || frame.handVisible))) {
      this.engine.markShadowsDirty();
    }

    if (
      this.strokeImpacted &&
      ((!this.world.moving && frame.cameraCanFollow) || this.strokeElapsed > MAX_SHOT_SECONDS + 1.5)
    ) {
      if (this.world.moving) this.world.simulate(MAX_SHOT_SECONDS);
      this.drainPhysicsEvents();
      this.sound.updateRoll(0);

      if (this.world.hash() !== result.hash) {
        this.hashMismatches++;
      }

      this.clearAllStrokeOverrides();
      this.stage.setHandGesture(this.settings.handGesture);
      this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
      this.stage.bridgeHand.hide();
      this.stage.cue.setChalkLevel(this.myChalkLevel());
      this.stage.cue.setTipHealth(this.myTipHealth());
      this.strokeMotion = null;
      this.strokeBridgePlacement = null;
      this.strokeStage = 'done';

      if (replay && this.game) {
        this.applyAuthoritativeState(this.game, false);
        return;
      }

      const tel = result.telemetry;
      if (seat === this.seat) {
        this.recordShotProgress(preState, result.state, tel);
      }

      if (this.mode === 'exam' && this.activeExam && !this.activeExam.finished) {
        this.handleExamShotDone(preState, result, tel);
        return;
      }

      if (this.mode === 'ghost' && this.activeGhost) {
        this.handleGhostShotDone(preState, result, tel);
        return;
      }

      if (this.mode === 'daily' && this.activeDaily && !this.activeDaily.finished) {
        this.handleDailyShotDone(result, tel);
        return;
      }

      const settledPos = new Float64Array(this.world.pos);
      const settledState = new Uint8Array(this.world.state);
      this.applyAuthoritativeState(result.state, false);
      if (result.state.phase === 'over') {
        if (this.referee.isBusy()) this.cancelRefereePresentation();
        this.stage.balls.clearVisualOverrides();
      } else {
        const postTask = buildPostShotTask({
          spec: this.currentTableSpec(),
          variant: result.state.variant,
          settledPos,
          settledState,
          nextState: result.state,
          calls: result.calls,
          potPocketByBall: this.lastStrokePotPockets,
        });
        if (postTask) this.referee.enqueue(postTask);
      }
      const callShown = this.announceCalls(result.calls, result.state);
      if (seat === this.seat) {
        this.announceShotTagCallout(tel, result.calls, callShown);
      }

      const frameEnded = result.state.phase === 'over';
      const matchWinner = frameEnded ? this.computeMatchWinner(result.state, this.currentSpec()) : -1;

      this.flukeApology.markPlaybackDone();
      this.session?.onShotPlaybackDone?.();

      if (this.mode === 'online') {
        if (this.role === 'player') {
          if (matchWinner >= 0) {
            this.lastMatchSummary = mergeMatchSummary(this.lastMatchSummary, {
              ratingDelta: 0,
              newRating: null,
              newlyUnlocked: emptyNewlyUnlocked(),
              telemetry: this.buildMatchTelemetrySummary(),
            });
            this.syncHud();
          }
          if (this.account.isLoggedIn() && (seat === this.seat || frameEnded)) {
            void this.syncOnlineProfileAfterEvent(frameEnded, matchWinner >= 0);
          }
        }
      } else if (this.mode === 'ai' || this.mode === 'tour') {
        if (frameEnded) {
          this.finishTourOrAiFrame(preState.frameNo, result.state, matchWinner, false);
        }
        if (seat === this.seat) {
          this.session?.triggerAiReaction?.(result.calls, seat);
        }
      }
    }
  }

  private handleExamShotDone(preState: GameState, result: ShotResult, tel: ShotTelemetry): void {
    const exam = this.activeExam!;
    const scored = scoreExamShot(exam.examId, exam.step, preState, result.state, tel);
    const isSingleCumulative = exam.step.kind === 'visit_break' || exam.step.kind === 'colours_clear';
    const nextScore = isSingleCumulative ? scored.points : exam.score + scored.points;

    if (!scored.stepDone) {
      this.activeExam = { ...exam, score: nextScore, lastFeedback: scored.summary };
      this.applyAuthoritativeState(result.state, false);
      const callShown = this.announceCalls(result.calls, result.state);
      this.announceShotTagCallout(tel, result.calls, callShown);
      this.hud.showToast(scored.summary, 1800);
      return;
    }

    if (exam.stepIndex + 1 < exam.totalSteps) {
      const nextIndex = exam.stepIndex + 1;
      const nextStep = createExamStep(exam.examId, nextIndex, this.activeExamSeed);
      this.activeExam = {
        ...exam,
        stepIndex: nextIndex,
        score: nextScore,
        step: nextStep,
        lastFeedback: scored.summary,
      };
      this.session?.replaceState?.(nextStep.state);
      this.hud.showCallout(
        {
          title: `第 ${exam.stepIndex + 1} 关 · +${scored.points} 分`,
          subtitle: scored.summary,
          tone: scored.points >= 15 ? 'win' : scored.points > 0 ? 'gold' : 'foul',
        },
        2200,
      );
      return;
    }

    const grade = gradeExamScore(exam.examId, nextScore);
    const passed = grade !== 'none';
    this.activeExam = {
      ...exam,
      score: nextScore,
      lastFeedback: scored.summary,
      finished: true,
      grade,
    };
    this.stage.effects.setTargetZone(false, 0, 0, 0);
    this.game = result.state;
    this.world.setLayout(result.state.xz, result.state.on);
    this.stage.balls.sync(this.world, 1 / 60);
    this.stage.cue.hide();
    this.stage.bridgeHand.hide();
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.clearHighlights();
    this.phase = { kind: 'frameOver', winner: passed ? 0 : 1, matchWinner: passed ? 0 : 1 };
    this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    this.cameraRig.mode = 'menu';
    this.lastMatchSummary = {
      ratingDelta: 0,
      newRating: null,
      newlyUnlocked: emptyNewlyUnlocked(),
      telemetry: this.buildMatchTelemetrySummary(),
    };
    this.updateWallScoreboard();

    if (this.account.isLoggedIn()) {
      void this.recordLocalEvent(
        {
          kind: 'exam',
          recordId: `${this.localSessionId}:exam:${exam.examId}:${this.localMatchSeq}`,
          variant: getExamDef(exam.examId).variant,
          examId: exam.examId,
          score: nextScore,
          grade,
        },
        true,
      );
    }

    if (passed) {
      this.sound.playApplause(grade === 'master' || grade === 'gold' ? 'century' : 'polite');
    }
    this.hud.showCallout(
      {
        title: passed ? `考级通过 · ${EXAM_GRADE_ZH[grade]}` : '考级未达标',
        subtitle: `总分 ${nextScore}/100 · ${scored.summary}`,
        tone: passed ? 'win' : 'foul',
      },
      2800,
    );
    this.syncHud();
  }

  private handleGhostShotDone(preState: GameState, result: ShotResult, tel: ShotTelemetry): void {
    const gRes = applyGhostShotResult(this.activeGhost!.ghost, preState, result.state, tel);
    this.activeGhost = { ghost: gRes.ghost, lastFeedback: gRes.message };

    if (gRes.rackOutcome === 'continue') {
      if (gRes.nextGame.inHand || result.state.turn !== 0) {
        this.session?.replaceState?.(gRes.nextGame);
        this.hud.showCallout({ title: '全场自由球！', subtitle: gRes.message, tone: 'gold' }, 2200);
      } else {
        this.applyAuthoritativeState(result.state, false);
        const callShown = this.announceCalls(result.calls, result.state);
        this.announceShotTagCallout(tel, result.calls, callShown);
      }
      return;
    }

    const playerWonRack = gRes.rackOutcome === 'player_won';
    this.pendingGhostNextGame = gRes.ghost.over ? null : gRes.nextGame;
    const endState = cloneStateShallow(result.state);
    endState.phase = 'over';
    endState.winner = playerWonRack ? 0 : 1;
    endState.frames = [gRes.ghost.playerRacks, gRes.ghost.ghostRacks];
    this.game = endState;
    this.world.setLayout(result.state.xz, result.state.on);
    this.stage.balls.sync(this.world, 1 / 60);
    this.stage.cue.hide();
    this.stage.bridgeHand.hide();
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.clearHighlights();
    const matchWinner = gRes.ghost.over ? (gRes.ghost.playerWon ? 0 : 1) : -1;
    this.phase = { kind: 'frameOver', winner: playerWonRack ? 0 : 1, matchWinner };
    this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    this.cameraRig.mode = 'menu';
    this.updateWallScoreboard();

    if (playerWonRack) {
      this.sound.playApplause(gRes.ghost.over ? 'century' : 'polite');
    }
    this.hud.showCallout(
      {
        title: playerWonRack ? '清台击败幽灵!' : '幽灵拿下本盘',
        subtitle: gRes.message,
        tone: playerWonRack ? 'win' : 'foul',
      },
      2600,
    );

    if (gRes.ghost.over) {
      this.lastMatchSummary = {
        ratingDelta: 0,
        newRating: null,
        newlyUnlocked: emptyNewlyUnlocked(),
        telemetry: this.buildMatchTelemetrySummary(),
      };
      if (this.account.isLoggedIn()) {
        void this.recordLocalEvent(
          {
            kind: 'ghost',
            recordId: `${this.localSessionId}:ghost:${gRes.ghost.ghostId}:${this.localMatchSeq}`,
            variant: getGhostDef(gRes.ghost.ghostId).variant,
            ghostId: gRes.ghost.ghostId,
            won: gRes.ghost.playerWon,
            playerRacks: gRes.ghost.playerRacks,
            ghostRacks: gRes.ghost.ghostRacks,
            bestStreak: gRes.ghost.bestStreak,
            tableTier: gRes.ghost.tableTier,
          },
          true,
        );
      }
    }
    this.syncHud();
  }

  private handleDailyShotDone(result: ShotResult, tel: ShotTelemetry): void {
    const daily = this.activeDaily!;
    const shotsTaken = daily.shotsTaken + 1;
    const hadFoul = daily.hadFoul || tel.hadFoul;
    const cleared = !hadFoul && result.state.phase === 'over' && result.state.winner === 0;
    const failed =
      hadFoul ||
      (result.state.phase === 'over' && result.state.winner !== 0) ||
      (!cleared && shotsTaken >= daily.spec.parShots + 3);

    if (cleared || failed) {
      const grade = gradeDailyChallenge(shotsTaken, daily.spec.parShots, cleared, hadFoul);
      this.activeDaily = {
        ...daily,
        shotsTaken,
        hadFoul,
        finished: true,
        cleared,
        grade,
      };
      this.game = result.state;
      this.world.setLayout(result.state.xz, result.state.on);
      this.stage.balls.sync(this.world, 1 / 60);
      this.stage.cue.hide();
      this.stage.bridgeHand.hide();
      this.stage.effects.setPlacement(false, 0, 0, true);
      this.stage.effects.clearHighlights();
      this.phase = { kind: 'frameOver', winner: cleared ? 0 : 1, matchWinner: cleared ? 0 : 1 };
      this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
      this.cameraRig.mode = 'menu';
      this.lastMatchSummary = {
        ratingDelta: 0,
        newRating: null,
        newlyUnlocked: emptyNewlyUnlocked(),
        telemetry: this.buildMatchTelemetrySummary(),
      };
      this.updateWallScoreboard();

      if (this.account.isLoggedIn()) {
        void this.recordLocalEvent(
          {
            kind: 'daily',
            recordId: `${this.localSessionId}:daily:${daily.spec.dateKey}:${this.localMatchSeq}`,
            variant: daily.spec.variant,
            dateKey: daily.spec.dateKey,
            shotsTaken,
            grade,
            cleared,
          },
          true,
        );
      }

      if (cleared) {
        this.sound.playApplause(grade === 'master' ? 'century' : 'polite');
      }
      this.hud.showCallout(
        {
          title: cleared ? `每日残局通关 · ${EXAM_GRADE_ZH[grade]}` : '每日残局挑战失败',
          subtitle: cleared
            ? `用杆 ${shotsTaken} / Par ${daily.spec.parShots}`
            : hadFoul
              ? '出现犯规，挑战结束'
              : `已达最大杆数 (${shotsTaken}/${daily.spec.parShots + 3})`,
          tone: cleared ? 'win' : 'foul',
        },
        2800,
      );
      this.syncHud();
      return;
    }

    this.activeDaily = { ...daily, shotsTaken, hadFoul };
    if (result.state.turn !== 0 && result.state.phase !== 'over') {
      const cont = cloneStateShallow(result.state);
      cont.turn = 0;
      cont.canPutBack = false;
      cont.missed = false;
      this.session?.replaceState?.(cont);
    } else {
      this.applyAuthoritativeState(result.state, false);
    }
    const callShown = this.announceCalls(result.calls, result.state);
    this.announceShotTagCallout(tel, result.calls, callShown);
  }

  private stepVisuals(dt: number): void {
    if (this.screen !== 'table' || !this.game) return;
    if (this.flukeApology.getPending()) {
      this.hud.syncFlukePrompt(this.paused || this.hud.isHubOpen() ? null : this.flukeApology.getView(this.seat));
    }

    const chalkFrozen = this.paused || this.hud.isHubOpen();
    let chalkFrame: ChalkFrame | null = null;
    const wasChalkActive = this.chalkMotion.active;
    if (wasChalkActive) {
      if (chalkFrozen) {
        chalkFrame = this.chalkMotion.peek();
      } else {
        chalkFrame = this.chalkMotion.step(dt);
        if (chalkFrame.commitDelta > 0) {
          this.commitChalk(chalkFrame.commitDelta);
        }
        if (chalkFrame.justStartedSwipe) {
          this.sound.playChalkSwipe(
            chalkFrame.rhythmHit ? 0.92 : 0.62 + chalkFrame.swipeIndex * 0.1,
            chalkFrame.swipeIndex,
            -0.12,
          );
        }
        if (chalkFrame.justFinishedTap) {
          this.sound.playChalkTap(chalkFrame.rhythmHit, -0.08);
        }
      }
    }
    const chalkActive = chalkFrame !== null && chalkFrame.active;
    const sway = { idleClock: this.idleClock, ...this.cameraRig.getWalkSway() };
    const downBlend = this.cameraRig.getDownBlend();

    const cigState = this.disruption.getLocalCigaretteState(
      this.seat,
      this.settings.cigaretteId,
      this.activeSetupMode,
    );
    const camMode = this.cameraRig.mode;
    const isChallengeMode =
      this.mode === 'exam' || this.mode === 'ghost' || this.mode === 'daily';
    const isFirstPersonCam = camMode === 'walk' || camMode === 'down';
    const isFollowingOwnShot =
      this.phase.kind === 'stroke' &&
      this.strokeFollowStarted &&
      !this.isWatchingOtherStroke(this.phase.seat, this.phase.replay);
    const showSmokeVm =
      this.screen === 'table' &&
      this.role === 'player' &&
      !isChallengeMode &&
      isFirstPersonCam &&
      !isFollowingOwnShot &&
      !cigState.stubbedOut &&
      cigState.lengthNorm > 0.05;
    const localAction = this.seat !== null ? this.avatarMotion.getActiveAction(this.seat) : null;
    const smokeElapsedSec = localAction?.kind === 'smoke' ? localAction.elapsed : null;
    this.stage.smokeViewmodel.update({
      camera: this.stage.camera,
      visible: showSmokeVm,
      brandId: cigState.brandId,
      lengthNorm: cigState.lengthNorm,
      stubbedOut: cigState.stubbedOut,
      smokeElapsedSec,
      aimingBlend: downBlend,
      timeSec: this.idleClock,
    });
    if (this.smokeAimActive) {
      if (this.paused || this.screen !== 'table' || this.hud.isHubOpen() || !this.canStartSmokeAim(true)) {
        this.cancelSmokeAim(false);
      } else {
        this.stage.disruption.setSmokeReticle(
          this.computeSmokeAimTarget(this.smokeAimPointer?.x, this.smokeAimPointer?.y),
        );
      }
    } else {
      this.stage.disruption.setSmokeReticle(null);
    }

    if (chalkActive && chalkFrame) {
      let restPose: CuePose | null = null;
      if (this.phase.kind === 'aim' && this.phase.stance === 'down') {
        const [cx, cz] = this.activeCueXZ();
        const dx = Math.cos(this.aim.yaw);
        const dz = Math.sin(this.aim.yaw);
        const breath = !this.phase.drawing && !this.feather.active ? Math.sin(this.idleClock * 2.1) * 0.0012 : 0;
        restPose = {
          x: cx,
          z: cz,
          dx,
          dz,
          el: this.aim.el,
          oa: this.aim.oa,
          ob: this.aim.ob,
          pull: this.phase.pull + breath,
          lift: 0,
        };
      }

      const baseChalk = this.myChalkLevel();
      const visualChalk =
        chalkFrame.stage === 'cancel'
          ? baseChalk
          : Math.min(1, baseChalk + chalkFrame.rubPhase * (1 - baseChalk));
      this.stage.cue.setChalkLevel(visualChalk);
      this.stage.cue.setTipHealth(this.myTipHealth());

      const carryRest =
        this.cameraRig.mode === 'walk'
          ? this.stage.cue.computeCarryViewmodelPose(this.stage.camera, sway)
          : null;
      const vm = this.stage.cue.addressChalkViewmodel(
        this.stage.camera,
        chalkFrame.blend,
        chalkFrame.cueRoll,
        carryRest ? null : restPose,
        0.09,
        carryRest,
      );
      this.stage.setFirstPersonViewmodelMode({ cue: true, hand: true, smoke: showSmokeVm, fovBlend: 0 });
      this.camRight.set(1, 0, 0).applyQuaternion(this.stage.camera.quaternion).normalize();
      this.camUp.set(0, 1, 0).applyQuaternion(this.stage.camera.quaternion).normalize();
      const chalkColor = this.stage.cue.getChalkColor();

      this.stage.bridgeHand.addressChalking({
        tipWorld: vm.tipWorld,
        axisWorld: vm.axisWorld,
        cameraRight: this.camRight,
        cameraUp: this.camUp,
        rubPhase: chalkFrame.rubPhase,
        swipeProgress: chalkFrame.swipeProgress,
        swipeIndex: chalkFrame.swipeIndex,
        swipeSpeed: chalkFrame.swipeSpeed,
        blend: chalkFrame.blend,
        chalkColor,
      });

      if (!chalkFrozen && chalkFrame.stage === 'rubbing') {
        this.chalkDustAccum += dt * chalkFrame.swipeSpeed * 26;
        if (this.chalkDustAccum >= 1) {
          const count = Math.min(4, Math.floor(this.chalkDustAccum));
          this.chalkDustAccum -= count;
          const dirSign = chalkFrame.swipeIndex % 2 === 0 ? 1 : -1;
          const sweepVel = (0.04 + chalkFrame.swipeSpeed * 0.08) * dirSign;
          this.stage.effects.emitChalkRub(
            vm.tipWorld.x,
            vm.tipWorld.y,
            vm.tipWorld.z,
            this.camRight.x * sweepVel,
            this.camUp.y * 0.03 + 0.015,
            this.camRight.z * sweepVel,
            chalkColor,
            count,
          );
        }
      }
      if (chalkFrame.justFinishedTap) {
        this.stage.effects.emitChalkRub(
          vm.tipWorld.x,
          vm.tipWorld.y,
          vm.tipWorld.z,
          this.camUp.x * 0.04,
          0.075,
          this.camUp.z * 0.04,
          chalkColor,
          8,
        );
      }

      this.engine.markShadowsDirty();

      const hudKey = `${chalkFrame.active ? 1 : 0}|${chalkFrame.sweetSpot ? 1 : 0}|${chalkFrame.rhythmHit ? 1 : 0}`;
      if (hudKey !== this.lastChalkHudSyncKey) {
        this.syncChalkHud();
      }
    } else if (wasChalkActive && !chalkActive) {
      this.stage.cue.setChalkLevel(this.myChalkLevel());
      this.stage.cue.setTipHealth(this.myTipHealth());
      this.chalkDustAccum = 0;
      this.syncHud();
    }

    if (this.phase.kind === 'aim') {
      if (!chalkActive && this.feather.active && !this.phase.drawing) {
        this.phase.pull = this.feather.step(dt) ?? 0.02;
      }
      const [cx, cz] = this.activeCueXZ();
      const dx = Math.cos(this.aim.yaw);
      const dz = Math.sin(this.aim.yaw);
      const layout = this.buildLayoutWithCue();
      if (!chalkActive) {
        const myChalk = this.myChalkLevel();
        const ballM = this.currentTableSpec().ballM;
        const warnOff = chalkWarnOffset(myChalk, ballM);
        const safeOff = chalkMiscueOffset(myChalk, ballM);
        const offsetMag = Math.hypot(this.aim.oa, this.aim.ob);
        const spinRisk01 = offsetMag > warnOff
          ? THREE.MathUtils.clamp((offsetMag - warnOff) / Math.max(0.03, safeOff - warnOff), 0, 1.35)
          : 0;
        const tension = this.phase.drawing ? THREE.MathUtils.clamp((this.phase.pull - 0.02) / 0.34, 0, 1) : 0;
        if (!this.phase.drawing) {
          this.dryWarnedThisDraw = false;
        } else if (spinRisk01 > 0 && this.phase.pull > 0.05 && !this.dryWarnedThisDraw) {
          this.dryWarnedThisDraw = true;
          this.sound.playDryTipWarn(Math.min(1, spinRisk01), 0);
        }
        const wobbleAmp = this.phase.drawing && spinRisk01 > 0 ? spinRisk01 * tension * 0.012 : 0;
        const slipOa = wobbleAmp > 0 ? Math.sin(this.idleClock * 38) * wobbleAmp : 0;
        const slipOb = wobbleAmp > 0 ? Math.cos(this.idleClock * 47) * wobbleAmp * 0.7 : 0;

        const breath = !this.phase.drawing && !this.feather.active ? Math.sin(this.idleClock * 2.1) * 0.0012 : 0;
        const tensionTremor =
          this.shiftPull.active && tension > 0.72
            ? Math.sin(this.idleClock * 52) * ((tension - 0.72) / 0.28) * 0.00055
            : 0;
        const tablePose: CuePose = {
          x: cx,
          z: cz,
          dx,
          dz,
          el: this.aim.el,
          oa: this.aim.oa + slipOa,
          ob: this.aim.ob + slipOb,
          pull: this.phase.pull + breath + tensionTremor,
          lift: 0,
        };

        if (this.cameraRig.mode === 'walk') {
          if (downBlend > 0.01) {
            this.stage.cue.addressBlendedCarryToTable(this.stage.camera, sway, tablePose, downBlend);
            this.stage.setFirstPersonViewmodelMode({ cue: downBlend < 0.85, hand: false, smoke: showSmokeVm, fovBlend: downBlend });
          } else {
            this.stage.cue.addressCarryViewmodel(this.stage.camera, sway);
            this.stage.setFirstPersonViewmodelMode({ cue: true, hand: false, smoke: showSmokeVm, fovBlend: 0 });
          }
          this.stage.bridgeHand.hide();
        } else if (this.cameraRig.mode === 'down') {
          if (downBlend < 0.99) {
            this.stage.cue.addressBlendedCarryToTable(this.stage.camera, sway, tablePose, downBlend);
            this.stage.setFirstPersonViewmodelMode({ cue: downBlend < 0.85, hand: false, smoke: showSmokeVm, fovBlend: downBlend });
          } else {
            this.stage.cue.address(tablePose);
            this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false, smoke: showSmokeVm, fovBlend: 1 });
          }

          if (downBlend >= 0.72) {
            const bridgePlacement = computeBridgePlacement({
              cueX: cx,
              cueZ: cz,
              dx,
              dz,
              el: this.aim.el,
              oa: this.aim.oa,
              ob: this.aim.ob,
              xz: layout?.xz,
              on: layout?.on,
              spec: this.currentTableSpec(),
              restPreference: this.restPreference,
              previousPosture: {
                posture: this.currentBridgePosture,
                railSide: this.currentBridgeRailSide,
                usingRest: this.currentUsingRest,
              },
            });
            this.addressBridgeHand(bridgePlacement, 0, tension);
            this.currentBridgeRailSide = bridgePlacement.railSide;
            if (
              bridgePlacement.posture !== this.currentBridgePosture ||
              bridgePlacement.usingRest !== this.currentUsingRest
            ) {
              this.currentBridgePosture = bridgePlacement.posture;
              this.currentUsingRest = bridgePlacement.usingRest;
              this.syncHud();
            }
          } else {
            this.stage.bridgeHand.hide();
          }
        } else {
          this.stage.cue.address(tablePose);
          this.stage.bridgeHand.hide();
          this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false, smoke: showSmokeVm });
        }
      }

      if (layout) {
        const candidates: number[] = [];
        if (this.game.variant === 'snooker') {
          const needNom = (this.game.phase === 'reds' && this.game.onColour) || this.game.freeBall;
          if (needNom) {
            for (let i = this.game.freeBall ? RED_FIRST : YELLOW; i <= BLACK; i++) {
              if (layout.on[i]) candidates.push(i);
            }
          }
          this.stage.effects.setBallHighlights(layout.xz, layout.on, candidates, this.aim.nominated, this.hoveredBall);
        } else {
          const legal = ballsOn(this.game);
          if (this.currentSpec().family === 'chase') {
            for (const b of legal) candidates.push(b);
          } else if (this.hoveredBall > CUE && legal.includes(this.hoveredBall)) {
            candidates.push(this.hoveredBall);
          }
          this.stage.effects.setBallHighlights(layout.xz, layout.on, candidates, -1, this.hoveredBall);
        }
      }

      if ((this.mode === 'ai' || this.mode === 'tour') && !chalkFrozen && !chalkActive && !this.phase.drawing) {
        const aimKey = `${this.game.shotNo}|${this.aim.yaw.toFixed(3)}|${this.aim.el.toFixed(3)}|${this.aim.oa.toFixed(2)}|${this.aim.ob.toFixed(2)}`;
        if (aimKey !== this.lastAimTrackKey) {
          this.lastAimTrackKey = aimKey;
          this.idleAimSeconds = 0;
        } else {
          this.idleAimSeconds += dt;
          if (this.idleAimSeconds >= 16) {
            const nowMs = performance.now();
            if (nowMs - this.lastAiIdleHurryAt >= 18_000 && this.playerCount >= 2) {
              let aiSeat = 1;
              for (let s = 1; s < this.playerCount; s++) {
                if (s !== this.game.turn) {
                  aiSeat = s;
                  break;
                }
              }
              this.lastAiIdleHurryAt = nowMs;
              this.idleAimSeconds = 0;
              this.handleEmoteEvent({ seat: aiSeat, emote: 'hurry', ts: Date.now() });
            }
          }
        }
      } else {
        this.idleAimSeconds = 0;
      }

      const isLocalTurn =
        this.role === 'player' &&
        (this.mode === 'practice' || (this.seat !== null && this.game.turn === this.seat));
      if (this.game.variant === 'cards' && isLocalTurn) {
        const sightScale = this.game.cardState?.pendingModifiers.aimSightScale ?? 1;
        this.stage.effects.setAimGuide(true, cx, cz, dx, dz, 0.85 * sightScale);
      } else {
        this.stage.effects.setAimGuide(false);
      }

      if (this.role === 'player' && this.seat !== null && !this.isSoloMode()) {
        const [ex, ey, ez] = this.cameraRig.getEyePosition();
        const chVal = chalkActive && chalkFrame ? Number(chalkFrame.rubPhase.toFixed(3)) : undefined;
        if (this.mode === 'online' && this.session) {
          this.session.sendPose({
            m: this.phase.stance === 'down' ? 1 : 0,
            ex,
            ey,
            ez,
            cx,
            cz,
            dx,
            dz,
            el: this.aim.el,
            oa: this.aim.oa,
            ob: this.aim.ob,
            pull: this.phase.pull,
            ...(chVal !== undefined ? { ch: chVal } : {}),
          });
        }
        const aimActivity: AvatarActivity = chalkActive
          ? 'chalking'
          : this.feather.active
            ? 'feathering'
            : this.phase.stance === 'down'
              ? 'aiming'
              : 'standing';
        const px =
          this.phase.stance === 'down'
            ? ex
            : this.phase.stance === 'walk'
              ? this.cameraRig.walkPos.x
              : cx - dx * 1.32;
        const pz =
          this.phase.stance === 'down'
            ? ez
            : this.phase.stance === 'walk'
              ? this.cameraRig.walkPos.z
              : cz - dz * 1.32;
        const pYaw = wrapAngle(this.phase.stance === 'walk' ? this.cameraRig.walkYaw : this.aim.yaw);
        const aimDx = this.phase.stance === 'walk' ? Number(Math.cos(pYaw).toFixed(4)) : dx;
        const aimDz = this.phase.stance === 'walk' ? Number(Math.sin(pYaw).toFixed(4)) : dz;
        const aimLp = Number(
          (this.phase.stance === 'down' ? -this.aim.el : this.cameraRig.walkPitch).toFixed(3),
        );
        const aimPresence: SeatPresence = {
          m: aimActivity,
          x: px,
          z: pz,
          yaw: pYaw,
          ey,
          cx,
          cz,
          dx: aimDx,
          dz: aimDz,
          el: this.aim.el,
          oa: this.aim.oa,
          ob: this.aim.ob,
          pull: this.phase.pull,
          lp: aimLp,
          hg: this.settings.handGesture,
          ...(chVal !== undefined ? { ch: chVal } : {}),
          ...(this.currentUsingRest ? { rest: true } : {}),
          seq: ++this.presenceSeq,
        };
        this.avatarMotion.pushPresence(this.seat, aimPresence, performance.now() / 1000);
        if (this.mode === 'online' && this.session) {
          this.session.sendPresence(aimPresence);
        }
      }
    } else {
      this.idleAimSeconds = 0;
      if (!chalkActive) {
        const showWalkCarry =
          this.role === 'player' &&
          this.cameraRig.mode === 'walk' &&
          (this.phase.kind === 'wait' ||
            (this.phase.kind === 'stroke' &&
              (this.isWatchingOtherStroke(this.phase.seat, this.phase.replay) ||
                (this.strokeFollowStarted && this.strokeStage === 'done'))));
        if (showWalkCarry) {
          this.stage.cue.addressCarryViewmodel(this.stage.camera, sway);
          this.stage.bridgeHand.hide();
          this.stage.setFirstPersonViewmodelMode({ cue: true, hand: false, smoke: showSmokeVm, fovBlend: 0 });
        } else if (this.phase.kind !== 'stroke') {
          this.stage.cue.hide();
          this.stage.bridgeHand.hide();
          this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false, smoke: showSmokeVm });
        } else {
          this.stage.setFirstPersonViewmodelMode({ cue: false, hand: false, smoke: showSmokeVm });
        }
        if (this.phase.kind !== 'stroke') {
          this.stage.effects.setAimGuide(false);
        }
      }

      if (this.role === 'player' && this.seat !== null && !this.isSoloMode()) {
        const walkX = this.cameraRig.walkPos.x;
        const walkZ = this.cameraRig.walkPos.z;
        const nowWalkMs = performance.now();
        const walkMovedRaw =
          Number.isFinite(this.lastLocalWalkX) &&
          Math.hypot(walkX - this.lastLocalWalkX, walkZ - this.lastLocalWalkZ) > 0.004;
        if (walkMovedRaw) this.walkMoveHoldUntil = nowWalkMs + 160;
        const walkMoved = walkMovedRaw || nowWalkMs < this.walkMoveHoldUntil;
        this.lastLocalWalkX = walkX;
        this.lastLocalWalkZ = walkZ;
        const lookYaw = wrapAngle(this.cameraRig.walkYaw);
        const lookDx = Number(Math.cos(lookYaw).toFixed(4));
        const lookDz = Number(Math.sin(lookYaw).toFixed(4));
        const lookPitch = Number(this.cameraRig.walkPitch.toFixed(3));
        const nowPresenceSec = nowWalkMs / 1000;

        if (
          this.phase.kind === 'wait' ||
          (this.phase.kind === 'stroke' && this.phase.seat !== this.seat && !this.phase.replay)
        ) {
          const [cx, cz] = this.activeCueXZ();
          const chVal = chalkActive && chalkFrame ? Number(chalkFrame.rubPhase.toFixed(3)) : undefined;
          const isWalkingView =
            this.phase.kind === 'wait' ? this.phase.stance === 'walk' : this.cameraRig.mode === 'walk';
          const waitActivity: AvatarActivity = chalkActive
            ? 'chalking'
            : isWalkingView
              ? walkMoved
                ? 'walking'
                : 'standing'
              : 'seated';
          const waitPresence: SeatPresence = {
            m: waitActivity,
            x: walkX,
            z: walkZ,
            yaw: lookYaw,
            ey: this.cameraRig.walkPos.y,
            cx,
            cz,
            dx: lookDx,
            dz: lookDz,
            el: 0.04,
            oa: 0,
            ob: 0,
            pull: 0,
            lp: lookPitch,
            hg: this.settings.handGesture,
            ...(chVal !== undefined ? { ch: chVal } : {}),
            seq: ++this.presenceSeq,
          };
          this.avatarMotion.pushPresence(this.seat, waitPresence, nowPresenceSec);
          if (this.mode === 'online' && this.session) {
            this.session.sendPresence(waitPresence);
          }
        } else if (this.phase.kind === 'place') {
          const placePresence: SeatPresence = {
            m: 'standing',
            x: walkX,
            z: walkZ,
            yaw: lookYaw,
            ey: this.cameraRig.walkPos.y,
            cx: this.phase.x,
            cz: this.phase.z,
            dx: lookDx,
            dz: lookDz,
            el: 0.04,
            oa: 0,
            ob: 0,
            pull: 0,
            lp: lookPitch,
            hg: this.settings.handGesture,
            seq: ++this.presenceSeq,
          };
          this.avatarMotion.pushPresence(this.seat, placePresence, nowPresenceSec);
          if (this.mode === 'online' && this.session) {
            this.session.sendPresence(placePresence);
          }
        }
      }
    }

    this.stage.rivalCue.hide();
    this.stage.rivalTag.visible = false;
    this.stepAvatars(dt);
    this.stepReferee(dt);

    if (this.phase.kind === 'place') {
      const placeKey = `${this.phase.x.toFixed(4)},${this.phase.z.toFixed(4)},${this.phase.valid ? 1 : 0}`;
      if (placeKey !== this.lastPlaceShadowKey) {
        this.lastPlaceShadowKey = placeKey;
        this.engine.markShadowsDirty();
      }
    } else {
      this.lastPlaceShadowKey = '';
      const cueSig = this.computeCueShadowSig();
      if (cueSig !== this.lastCueShadowSig) {
        this.lastCueShadowSig = cueSig;
        this.engine.markShadowsDirty();
      }
    }
  }

  private stepAvatars(dt: number): void {
    if (this.screen !== 'table' || !this.game || this.isSoloMode()) {
      if (this.screen === 'table' && this.game) {
        this.avatarMotion.stepActionsOnly(dt);
      }
      this.stage.avatars.hideAll();
      this.stage.balls.clearCuePreview();
      this.lastResolvedAvatars = [];
      this.lastAvatarFades = [];
      return;
    }

    const nowSec = performance.now() / 1000;
    const tableSpec = this.currentTableSpec();
    const [cueX, cueZ] = this.activeCueXZ();
    const activeSeat = this.phase.kind === 'stroke' ? this.phase.seat : this.game.turn;
    const activeSight = this.computeActiveSightline(cueX, cueZ, activeSeat);

    let focusX = cueX;
    let focusZ = cueZ;
    if (this.world.moving) {
      let sumX = 0;
      let sumZ = 0;
      let wSum = 0;
      for (let i = 0; i < this.world.numBalls; i++) {
        if (this.world.state[i] !== ST_MOVE) continue;
        const speed = Math.hypot(this.world.vel[i * 3], this.world.vel[i * 3 + 2]);
        const w = 0.25 + speed;
        sumX += this.world.pos[i * 3] * w;
        sumZ += this.world.pos[i * 3 + 2] * w;
        wSum += w;
      }
      if (wSum > 0) {
        focusX = sumX / wSum;
        focusZ = sumZ / wSum;
      }
    }
    const ballFocus: readonly [number, number, number] = [focusX, tableSpec.ballR, focusZ];

    const cameraPos = this.cameraRig.getEyePosition();
    let shooterEye: readonly [number, number, number];
    if (activeSeat === this.seat) {
      shooterEye = cameraPos;
    } else {
      const activeAvatar = this.stage.avatars.getSeat(activeSeat);
      if (activeAvatar && activeAvatar.isVisible()) {
        const headPos = activeAvatar.getBoneNode('head').position;
        shooterEye = [headPos.x, headPos.y + 0.08, headPos.z];
      } else {
        shooterEye = [cueX, 0.36, cueZ];
      }
    }

    const resolved = this.avatarMotion.step({
      dt,
      nowSec,
      playerCount: this.playerCount,
      activeSeat,
      localSeat: this.seat,
      spec: tableSpec,
      activeSight,
      ballFocus,
      shooterEye,
      muteOpponentEmotes: this.settings.muteOpponentEmotes,
    });
    this.lastResolvedAvatars = resolved;

    if (this.phase.kind === 'wait' || this.phase.kind === 'spectate') {
      const shooter = resolved.find((r) => r.seat === activeSeat);
      if (shooter) {
        const hasAim =
          shooter.activity === 'aiming' ||
          shooter.activity === 'feathering' ||
          shooter.activity === 'stroking';
        let bcX = cueX;
        let bcZ = cueZ;
        if (this.game.inHand && hasAim) {
          bcX = THREE.MathUtils.clamp(shooter.aimCueX, -tableSpec.hl + tableSpec.ballR, tableSpec.hl - tableSpec.ballR);
          bcZ = THREE.MathUtils.clamp(shooter.aimCueZ, -tableSpec.hw + tableSpec.ballR, tableSpec.hw - tableSpec.ballR);
          this.stage.balls.setCuePreview(bcX, bcZ);
        } else {
          this.stage.balls.clearCuePreview();
        }
        this.cameraRig.setBroadcastTarget(
          bcX,
          bcZ,
          shooter.aimDirX,
          shooter.aimDirZ,
          hasAim,
        );
      } else {
        this.stage.balls.clearCuePreview();
      }
    } else {
      this.stage.balls.clearCuePreview();
    }

    const fades = new Array<number>(this.playerCount).fill(0);
    const hiddenSeat = this.activeFirstPersonSeat();

    for (const motion of resolved) {
      const seatIdx = motion.seat;
      if (seatIdx === hiddenSeat) continue;

      const prevAct = this.lastAvatarActivity[seatIdx];
      const prevEmote = this.lastAvatarEmote[seatIdx];
      const curEmote = motion.activeEmote?.emote ?? null;
      const inertializer = this.avatarInertializers[seatIdx];
      if (inertializer && ((prevAct !== null && prevAct !== motion.activity) || prevEmote !== curEmote)) {
        inertializer.notifyTransition();
      }
      this.lastAvatarActivity[seatIdx] = motion.activity;
      this.lastAvatarEmote[seatIdx] = curEmote;

      const strokeBridge =
        this.phase.kind === 'stroke' && this.phase.seat === seatIdx && !this.phase.replay
          ? this.strokeBridgePlacement
          : null;
      const gazeCtrl = this.avatarGazeControllers[seatIdx];
      const cueBallGaze: readonly [number, number, number] = [motion.aimCueX, tableSpec.ballR, motion.aimCueZ];
      let objBallGaze: readonly [number, number, number] = [
        THREE.MathUtils.clamp(motion.aimCueX + motion.aimDirX * 1.15, -tableSpec.hl, tableSpec.hl),
        tableSpec.ballR,
        THREE.MathUtils.clamp(motion.aimCueZ + motion.aimDirZ * 1.15, -tableSpec.hw, tableSpec.hw),
      ];
      let bestRayT = Number.POSITIVE_INFINITY;
      const aimLen = Math.hypot(motion.aimDirX, motion.aimDirZ);
      if (aimLen > 1e-4) {
        const adx = motion.aimDirX / aimLen;
        const adz = motion.aimDirZ / aimLen;
        for (let bi = 1; bi < this.world.numBalls; bi++) {
          if (this.world.state[bi] === ST_POTTED) continue;
          const bx = this.world.pos[bi * 3];
          const bz = this.world.pos[bi * 3 + 2];
          const rx = bx - motion.aimCueX;
          const rz = bz - motion.aimCueZ;
          const along = rx * adx + rz * adz;
          if (along <= tableSpec.ballR * 1.5 || along >= bestRayT) continue;
          const perp = Math.abs(rx * -adz + rz * adx);
          if (perp <= tableSpec.ballR * 4.5) {
            bestRayT = along;
            objBallGaze = [bx, tableSpec.ballR, bz];
          }
        }
      }
      const preBackswingQuietEye =
        Boolean(motion.quietEyeLock)
        || (seatIdx === this.seat && this.shiftPull.active)
        || (motion.activity === 'feathering' && motion.pull > 0.05);
      const gazeOut = gazeCtrl.stepPlayer({
        dt,
        activity: motion.activity,
        cueBallPos: cueBallGaze,
        objectBallPos: objBallGaze,
        worldFocusPos: motion.gazeTarget,
        quietEyeLock: preBackswingQuietEye,
        emote: motion.activeEmote?.emote ?? null,
        emoteWeight: motion.activeEmote?.weight ?? 0,
      });

      const rawPose = solveAvatarKinematics(
        motion,
        tableSpec,
        strokeBridge,
        this.avatarPropWeights[seatIdx],
        dt,
        this.avatarLocomotionSolvers[seatIdx],
        { headTarget: gazeOut.headTarget, eyeTarget: gazeOut.eyeTarget },
      );
      this.avatarPropWeights[seatIdx] = rawPose.propWeights;

      const smoothPose = inertializer ? inertializer.step(rawPose, dt, tableSpec) : rawPose;
      const hips = smoothPose.boneWorldPos.hips;
      const head = smoothPose.boneWorldPos.head;
      const fade = computeAvatarFade({
        hipsPos: [hips.x, hips.y, hips.z],
        headPos: [head.x, head.y, head.z],
        cameraPos,
        isActiveShooter: seatIdx === activeSeat,
        activeSight,
      });
      fades[seatIdx] = Number(fade.toFixed(3));

      const activeEmoteLabel =
        motion.activeEmote && !this.settings.muteOpponentEmotes
          ? getEmoteDef(motion.activeEmote.emote).shortLabelZh
          : null;

      this.stage.avatars.applySeatPose(seatIdx, smoothPose, {
        fade,
        activeEmoteLabel,
        dt,
        expressions: gazeOut.expressions,
      });
    }

    this.lastAvatarFades = fades;

    if (shouldAvatarCastShadow(this.settings.quality)) {
      const avatarSalt = this.stage.avatars.getShadowSalt();
      if (avatarSalt !== this.lastAvatarShadowSalt) {
        const nowMs = performance.now();
        const isLiveStroke = this.phase.kind === 'stroke';
        if (isLiveStroke || nowMs - this.lastAvatarShadowAt >= 100) {
          this.lastAvatarShadowSalt = avatarSalt;
          this.lastAvatarShadowAt = nowMs;
          this.engine.markShadowsDirty();
        }
      }
    } else {
      this.lastAvatarShadowSalt = 0;
    }
  }

  private stepReferee(dt: number): void {
    const allowed =
      this.screen === 'table' &&
      this.game !== null &&
      this.mode !== 'exam' &&
      this.mode !== 'ghost' &&
      this.mode !== 'daily';
    if (!allowed || !this.game) {
      this.stage.referee.setVisible(false);
      this.stage.balls.clearVisualOverrides();
      this.lastRefereeOverrideCount = 0;
      this.lastRefereeShadowSalt = 0;
      this.lastRefereeShadowAt = 0;
      return;
    }

    this.stage.referee.setVisible(true);
    const tableSpec = this.currentTableSpec();
    const [cueX, cueZ] = this.activeCueXZ();
    const activeSeat = this.phase.kind === 'stroke' ? this.phase.seat : this.game.turn;
    const activeSight = this.computeActiveSightline(cueX, cueZ, activeSeat);

    let focusX = cueX;
    let focusZ = cueZ;
    if (this.world.moving) {
      let sumX = 0;
      let sumZ = 0;
      let wSum = 0;
      for (let i = 0; i < this.world.numBalls; i++) {
        if (this.world.state[i] !== ST_MOVE) continue;
        const speed = Math.hypot(this.world.vel[i * 3], this.world.vel[i * 3 + 2]);
        const w = 0.25 + speed;
        sumX += this.world.pos[i * 3] * w;
        sumZ += this.world.pos[i * 3 + 2] * w;
        wSum += w;
      }
      if (wSum > 0) {
        focusX = sumX / wSum;
        focusZ = sumZ / wSum;
      }
    }
    const ballFocus: readonly [number, number, number] = [focusX, tableSpec.ballR, focusZ];

    const cameraPos = this.cameraRig.getEyePosition();
    let shooterEye: readonly [number, number, number] = [cueX, 0.36, cueZ];
    if (activeSeat === this.seat) {
      shooterEye = cameraPos;
    } else {
      const activeAvatar = this.stage.avatars.getSeat(activeSeat);
      if (activeAvatar && activeAvatar.isVisible()) {
        const headPos = activeAvatar.getBoneNode('head').position;
        shooterEye = [headPos.x, headPos.y + 0.08, headPos.z];
      }
    }

    const playerPositions = this.collectRefereeObstacles(cameraPos);

    const motion = this.referee.step({
      dt,
      spec: tableSpec,
      sight: activeSight,
      ballFocus,
      shooterEye,
      playerPositions,
      ballsMoving: this.world.moving,
    });
    this.lastRefereeMotion = motion;

    if (this.lastRefereePhase !== null && this.lastRefereePhase !== motion.phase) {
      this.refereeInertializer.notifyTransition();
    }
    this.lastRefereePhase = motion.phase;

    const refGaze = this.refereeGazeController.stepReferee({
      dt,
      phase: motion.phase,
      baseGazeTarget: motion.gazeTarget,
      ballFocus,
      shooterEye,
      reachWeight: motion.reachWeight,
    });
    const rawPose = solveRefereeFullBodyIK(motion, tableSpec, this.refereeLocomotionSolver, dt, {
      headTarget: refGaze.headTarget,
      eyeTarget: refGaze.eyeTarget,
      expressions: refGaze.expressions,
    });
    const smoothPose = this.refereeInertializer.step(rawPose, dt, tableSpec);
    const hips = smoothPose.boneWorldPos.hips;
    const head = smoothPose.boneWorldPos.head;
    const fade = computeAvatarFade({
      hipsPos: [hips.x, hips.y, hips.z],
      headPos: [head.x, head.y, head.z],
      cameraPos,
      isActiveShooter: false,
      activeSight,
    });
    this.lastRefereeFade = fade;
    this.stage.referee.applyPose(smoothPose, { fade, dt });

    const overrides = this.referee.getVisualOverrides({
      left: [smoothPose.leftHandSocketPos.x, smoothPose.leftHandSocketPos.y, smoothPose.leftHandSocketPos.z],
      right: [smoothPose.rightHandSocketPos.x, smoothPose.rightHandSocketPos.y, smoothPose.rightHandSocketPos.z],
    });
    this.lastRefereeOverrideCount = overrides.size;
    if (overrides.size > 0) {
      this.stage.balls.setVisualOverrides(overrides);
    } else {
      this.stage.balls.clearVisualOverrides();
    }

    if (shouldAvatarCastShadow(this.settings.quality)) {
      const refSalt = this.stage.referee.getShadowSalt();
      if (refSalt !== this.lastRefereeShadowSalt) {
        const nowMs = performance.now();
        if (this.phase.kind === 'stroke' || nowMs - this.lastRefereeShadowAt >= 120) {
          this.lastRefereeShadowSalt = refSalt;
          this.lastRefereeShadowAt = nowMs;
          this.engine.markShadowsDirty();
        }
      }
    } else {
      this.lastRefereeShadowSalt = 0;
    }
  }
}

function toPointerSample(ev: PointerEvent): PointerSample {
  return {
    pointerId: ev.pointerId,
    pointerType: ev.pointerType,
    button: ev.button,
    clientX: ev.clientX,
    clientY: ev.clientY,
    altKey: ev.altKey,
  };
}

function cloneStateShallow(s: GameState): GameState {
  return {
    ...s,
    xz: s.xz.slice(),
    on: s.on.slice(),
    scores: s.scores.slice(),
    frames: s.frames.slice(),
    suits: s.suits.slice(),
    consecFouls: s.consecFouls.slice(),
    lastDeltas: s.lastDeltas.slice(),
    chalk: s.chalk.slice(),
    snapshot: s.snapshot
      ? { ...s.snapshot, xz: s.snapshot.xz.slice(), on: s.snapshot.on.slice(), chalk: s.snapshot.chalk.slice() }
      : null,
  };
}

function mergeMatchSummary(prev: MatchEndSummary | null, next: MatchEndSummary): MatchEndSummary {
  if (!prev) return next;
  return {
    ratingDelta: prev.ratingDelta + next.ratingDelta,
    newRating: next.newRating ?? prev.newRating,
    newlyUnlocked: mergeNewlyUnlocked(prev.newlyUnlocked, next.newlyUnlocked),
    telemetry: next.telemetry ?? prev.telemetry,
  };
}
