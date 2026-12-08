import * as THREE from 'three';

import { EMOTE_COOLDOWN_MS, getEmoteDef, isEmoteId } from '../../shared/avatar.ts';
import type { AvatarActivity, EmoteEvent, EmoteId } from '../../shared/avatar.ts';
import { CHALK_INITIAL, applyChalk, chalkMiscueOffset } from '../../shared/chalk.ts';
import { CUE, PHYS } from '../../shared/constants.ts';
import { MAX_ELEVATION, minElevation } from '../../shared/cue.ts';
import { CHALK_STOCK_INITIAL } from '../../shared/disruption.ts';
import type { DisruptionKind, DisruptionSightline } from '../../shared/disruption.ts';
import {
  DEFAULT_CUE_BAG,
  FULL_CUE_MAINTENANCE,
  getChalkBrand,
  isSetupMode,
  isTableTierId,
  resolveShotPhysics,
  resolveTableSpec,
} from '../../shared/equipment.ts';
import type { CueMaintenanceState, CuePhysicsProfile, SetupMode, TableTierId } from '../../shared/equipment.ts';
import type { EtiquetteResolutionEvent } from '../../shared/etiquette.ts';
import { MIN_CUE_SPEED } from '../../shared/match.ts';
import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import { isCueStyleId, normalizeUsername } from '../../shared/progression.ts';
import type {
  CueStyleId,
  HandicapPlan,
  LeaderboardScope,
  LeaderboardVariant,
  ProgressEvent,
  UserProfile,
} from '../../shared/progression.ts';
import type { PlayerInfo, Pose, RoomRole, SpectatorInfo } from '../../shared/protocol.ts';
import { World } from '../../shared/physics.ts';
import { defaultCuePlacement, newFrame, validCuePlacement } from '../../shared/rules.ts';
import type { Call, GameState } from '../../shared/rules.ts';
import {
  DEFAULT_SHOT_CLOCK_SEC,
  SHOT_CLOCK_URGENT_SEC,
  SHOT_CLOCK_WARNING_SEC,
  computeShotClockRemainingMs,
} from '../../shared/shotClock.ts';
import type { ShotClockSec, ShotClockState } from '../../shared/shotClock.ts';
import { computeTpa } from '../../shared/telemetry.ts';
import type { ShotTag, ShotTelemetry } from '../../shared/telemetry.ts';
import { VARIANTS, getVariant } from '../../shared/variants.ts';
import type { GameVariant, InHandZone, TableSpec, VariantSpec } from '../../shared/variants.ts';
import { SoundEngine, tableStyleForVariant } from '../audio/sound.ts';
import { getActiveHumanoidClipLibrary, loadHumanoidClipLibrary } from '../render/animationRetarget.ts';
import { SkeletonInertializer } from '../render/avatarKinematics.ts';
import type { PropSpaceWeights } from '../render/avatarKinematics.ts';
import { MAX_AVATAR_SEATS } from '../render/avatarMesh.ts';
import { Engine, QUALITY } from '../render/engine.ts';
import type { QualityName } from '../render/engine.ts';
import { SaccadicGazeController } from '../render/facialGaze.ts';
import { FootLockLocomotionSolver } from '../render/humanoidAnimator.ts';
import { RefereePoseInertializer } from '../render/refereeKinematics.ts';
import { Stage } from '../render/stage.ts';
import { ChalkHud } from '../ui/chalkHud.ts';
import { Hud } from '../ui/hud.ts';
import { readViewportProfile } from '../ui/viewport.ts';
import type { ViewportProfile } from '../ui/viewport.ts';
import { AccountManager, hasNewlyUnlocked } from './account.ts';
import { AvatarMotionController } from './avatarMotion.ts';
import type { ResolvedSeatMotion } from './avatarMotion.ts';
import type { BridgePlacement, BridgePosture, RestPreference } from '../../shared/bridge.ts';
import { CameraRig } from './camera.ts';
import { ChalkMotion } from './chalkMotion.ts';
import { DisruptionController } from './disruptionController.ts';
import { FlukeApologyController, formatEtiquetteFeedback } from './flukeApology.ts';
import { resolveInputContext } from './inputContexts.ts';
import type { InputContextKind } from './inputContexts.ts';
import { RefereeController } from './refereeController.ts';
import type { RefereeMotionState, RefereePhase } from './refereeController.ts';
import {
  LocalSession,
  OnlineSession,
  clearSavedOnlineSeat,
  loadSavedOnlineSeat,
  renameSavedOnlineSeat,
} from './session.ts';
import type { GameSession, OnlineConnectAction, SessionCallbacks } from './session.ts';
import type { SightlineQuery } from '../../shared/smartZones.ts';
import { FeatherMotion, ShiftPullStroke } from './stroke.ts';
import { CanvasGestureController } from './touchInput.ts';
import type { PointerContext } from './touchInput.ts';
import type {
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
  TableStance,
  WaitStance,
} from './types.ts';
import {
  aimAtCursor as computeAimAtCursor,
  applyGestureActions,
  bindAppInputs,
  raycastBall as computeRaycastBall,
  raycastCueZone as computeRaycastCueZone,
  stepAimControls,
} from './app/aiming.ts';
import type { InputAimHost } from './app/aiming.ts';
import { ChallengeController } from './app/challengeController.ts';
import { DesyncDiagnosticsTracker, buildAppDiagnostics } from './app/diagnostics.ts';
import type { DesyncReport } from './app/diagnostics.ts';
import {
  announceCalls as emitCalls,
  announceShotTagCallout as emitShotTagCallout,
  buildHudState,
  updateWallScoreboard as drawWallScoreboard,
} from './app/hudStateBuilder.ts';
import { LoadoutController } from './app/loadoutController.ts';
import {
  computeSmokeAimTarget as computeSmokeTarget,
  stepTableVisuals,
  triggerRefereeDemo,
} from './app/scenePresentation.ts';
import type { ScenePresentationHost } from './app/scenePresentation.ts';
import { computeMatchWinner, createSessionCallbacks } from './app/sessionWiring.ts';
import {
  BRIDGE_POSTURE_CODE,
  TAG_CALLOUT_PRIORITY,
  applyDefaultLoadoutToSettings,
  loadSettings,
  mergeMatchSummary,
  parseAppUrlParams,
  resolveInitialQuality,
  saveSettings,
} from './app/settings.ts';
import type { OnlineStartRequest } from './app/settings.ts';
import {
  applyAuthoritativeState as transitionAuthoritativeState,
  applyTableStance as transitionTableStance,
  enterAimPhase as transitionEnterAimPhase,
} from './app/stateTransitions.ts';
import type { StateTransitionHost } from './app/stateTransitions.ts';
import { StrokePlaybackController } from './app/strokePlayback.ts';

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
  private readonly desyncTracker = new DesyncDiagnosticsTracker();
  private readonly challenges: ChallengeController;
  private readonly loadouts: LoadoutController;
  private readonly strokePlayback: StrokePlaybackController;
  private readonly transitionHost: StateTransitionHost;
  private readonly inputHost: InputAimHost;
  private readonly presentationHost: ScenePresentationHost;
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
  private idleClock = 0;
  private bridgeShadowSalt = 0;
  private restPreference: RestPreference = 'auto';
  private currentBridgePosture: BridgePosture = 'open';
  private currentBridgeRailSide: -1 | 0 | 1 = 0;
  private currentUsingRest = false;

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
  private readonly lastAvatarActivity: (AvatarActivity | null)[] = Array.from({ length: MAX_AVATAR_SEATS }, () => null);
  private readonly lastAvatarEmote: (EmoteId | null)[] = Array.from({ length: MAX_AVATAR_SEATS }, () => null);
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
  private touchWalkInput: { readonly forward: number; readonly right: number } = { forward: 0, right: 0 };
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

    const loaded = loadSettings();
    const urlParams = parseAppUrlParams();
    const resolvedQ = resolveInitialQuality(loaded, urlParams.quality);
    this.qualityLocked = resolvedQ.qualityLocked;
    this.settings = { ...loaded, quality: resolvedQ.quality };

    this.engine = new Engine(canvas, this.settings.quality !== 'low');
    this.engine.quality = QUALITY[this.settings.quality];
    this.stage = new Stage(this.engine);
    void this.stage.referee.ensureLoaded().then(() => this.stage.refreshAvatarEnvMaterials());
    void this.stage.avatars.ensureLoaded().then(() => this.stage.refreshAvatarEnvMaterials());
    void loadHumanoidClipLibrary().catch(() => {});
    this.settings = applyDefaultLoadoutToSettings(this.settings);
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
      onChange: () => this.loadouts.handleAccountChange(),
      onUnlocks: (newly) => this.loadouts.handleAccountUnlocks(newly),
    });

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
        onSelectCueStyle: (id) => this.loadouts.selectCueStyle(id),
        onSelectBreakCue: (id) => this.loadouts.selectBreakCue(id),
        onSelectCueTip: (id) => this.loadouts.selectCueTip(id),
        onSelectChalkBrand: (id) => this.loadouts.selectChalkBrand(id),
        onSelectRestStyle: (id) => this.loadouts.selectRestStyle(id),
        onSelectClothStyle: (id) => this.loadouts.selectClothStyle(id),
        onSelectHandGesture: (id) => this.loadouts.selectHandGesture(id),
        onSelectBridgeAccessory: (id) => this.loadouts.selectBridgeAccessory(id),
        onSelectCigarette: (id) => this.loadouts.selectCigarette(id),
        onCycleCueStyle: () => this.loadouts.cycleCueStyle(),
        onOpenArmory: () => this.syncHud(),
        onBuyShopItem: (itemKey) => this.loadouts.buyShopItem(itemKey),
        onClaimStipend: () => this.loadouts.claimClubStipend(),
        onRefillChalk: () => this.loadouts.refillChalk(),
        onReshapeTip: () => this.loadouts.reshapeTip(),
        onStartExam: (examId) => this.challenges.startExam(examId),
        onStartGhost: (ghostId, raceTo, tableTier, setupMode) =>
          this.challenges.startGhost(ghostId, raceTo, tableTier, setupMode),
        onStartDaily: () => this.challenges.startDailyChallenge(),
        onStartTour: (eventId, setupMode) => {
          void this.challenges.startTourEvent(eventId, setupMode);
        },
        onAdvanceTourRound: () => this.challenges.advanceTourRound(),
        onRetryChallenge: () => this.challenges.retryChallenge(),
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
        onCancelSmokeAim: () => this.cancelSmokeAim(false),
        onTriggerChalkDust: () => this.triggerDisruption('chalk_dust'),
        onWalkMove: (forward, right) => {
          this.touchWalkInput = { forward, right };
        },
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
        onCycleBridgeAccessory: () => this.loadouts.cycleBridgeAccessory(),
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
      urlParams.initialJoinCode,
      urlParams.initialPreferWatch,
    );

    this.chalkHud = new ChalkHud(uiRoot, {
      onChalkPress: () => this.triggerChalk(),
      onChalkScrub: (imp) => this.scrubChalk(imp),
      onToggleAutoChalk: () => {
        this.sound.playUiTick();
        this.updateSettings({ autoChalk: !this.settings.autoChalk });
      },
    });

    this.loadouts = this.createLoadoutController();
    this.challenges = this.createChallengeController();
    this.strokePlayback = this.createStrokePlaybackController();
    this.transitionHost = this.createStateTransitionHost();
    this.inputHost = this.createInputHost();
    this.presentationHost = this.createPresentationHost();

    this.loadouts.applyLoadoutToStage();
    if (this.activeTableTier !== 'club') {
      this.world = World.forVariant(this.variant, this.activeTableTier);
      this.cameraRig.setTableSpec(this.currentTableSpec());
    }

    this.setupShowcaseRack();
    bindAppInputs(this.inputHost);
    this.syncHud();
    void this.account.restoreSession();
    document.getElementById('boot')?.classList.add('done');

    this.lastRaf = performance.now();
    requestAnimationFrame(this.tick);
  }

  getDesyncCount(): number {
    return this.desyncTracker.count;
  }

  getLastDesync(): DesyncReport | null {
    return this.desyncTracker.last();
  }

  getDesyncReports(): readonly DesyncReport[] {
    return this.desyncTracker.reports();
  }

  getDiagnostics(): Record<string, unknown> {
    return buildAppDiagnostics({
      account: this.account,
      frames: this.frames,
      screen: this.screen,
      mode: this.mode,
      variant: this.variant,
      playerCount: this.playerCount,
      activeTableTier: this.activeTableTier,
      activeSetupMode: this.activeSetupMode,
      settings: this.settings,
      tableSpec: this.currentTableSpec(),
      roomCode: this.roomCode,
      role: this.role,
      seat: this.seat,
      spectators: this.spectators,
      cameraRig: this.cameraRig,
      phase: this.phase,
      game: this.game,
      desyncTracker: this.desyncTracker,
      stage: this.stage,
      worldHash: this.world.hash(),
      engine: this.engine,
      activeModeDetail: this.challenges.getActiveModeDetail(this.mode),
      lastShotTags: this.lastShotTags,
      currentBridgePosture: this.currentBridgePosture,
      currentUsingRest: this.currentUsingRest,
      restPreference: this.restPreference,
      strokeStage: this.strokePlayback.strokeStage,
      lastResolvedAvatars: this.lastResolvedAvatars,
      lastAvatarFades: this.lastAvatarFades,
      referee: this.referee,
      vrmaLoaded: getActiveHumanoidClipLibrary() !== null,
      lastRefereeFade: this.lastRefereeFade,
      lastRefereeMotion: this.lastRefereeMotion,
      lastRefereeOverrideCount: this.lastRefereeOverrideCount,
      feather: this.feather,
      myChalkLevel: this.myChalkLevel(),
      myChalkStock: this.myChalkStock(),
      myTipHealth: this.myTipHealth(),
      disruption: this.disruption,
      smokeAimActive: this.smokeAimActive,
      chalkMotion: this.chalkMotion,
      ballM: this.currentSpec().table.ballM,
      inputContext: this.currentInputContext(),
      viewport: this.viewport,
      fineAim: this.fineAim,
      shiftPull: this.shiftPull,
      flukeApology: this.flukeApology,
      activeShotClockSec: this.activeShotClockSec,
      shotClockRemainingSec: this.currentShotClockRemainingSec(),
    });
  }

  /** Programmatic strike trigger used by automated tests or accessibility shortcuts. */
  fireCurrentAim(speedOverride?: number): boolean {
    if (!this.account.isLoggedIn() || this.phase.kind !== 'aim' || !this.game) return false;
    const speed = speedOverride ?? Math.max(MIN_CUE_SPEED + 0.1, this.aim.power);
    this.executeShot(speed);
    return true;
  }

  debugTriggerRefereeDemo(kind: 'respot' | 'replace' | 'rerack'): boolean {
    return triggerRefereeDemo(this.presentationHost, kind);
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

  private enterSmokeAim(): boolean {
    if (!this.canStartSmokeAim(false)) return false;
    this.sound.unlock();
    this.sound.playUiTick();
    this.smokeAimActive = true;
    this.stage.disruption.setSmokeReticle(
      computeSmokeTarget(this.presentationHost, this.smokeAimPointer?.x, this.smokeAimPointer?.y),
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
    const aim = computeSmokeTarget(this.presentationHost, this.smokeAimPointer?.x, this.smokeAimPointer?.y);
    const sight = this.currentDisruptionSightline();
    const shooterSeat = this.game.turn;
    const shooterMotion = this.lastResolvedAvatars.find((r) => r.seat === shooterSeat);
    const shooterActivity = shooterSeat === this.seat && this.feather.active ? 'feathering' : shooterMotion?.activity;
    const actorSeat = this.seat ?? 0;

    this.smokeAimActive = false;
    this.stage.disruption.setSmokeReticle(null);
    this.disruption.startPredictedSmoke(actorSeat, performance.now() / 1000, this.avatarMotion, aim);
    const ok = this.session.disrupt('smoke', undefined, undefined, sight, actorSeat, shooterActivity, aim);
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
    const shooterActivity = shooterSeat === this.seat && this.feather.active ? 'feathering' : shooterMotion?.activity;
    const actorSeat = this.seat ?? 0;
    const preferredBall = this.hoveredBall > CUE && this.game.on[this.hoveredBall] ? this.hoveredBall : undefined;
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
        (this.strokePlayback.strokeFollowStarted || this.isWatchingOtherStroke(this.phase.seat, this.phase.replay)))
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
    const bag = this.session?.seatBags[seat] ?? (seat === this.seat ? this.account.getCueBag() : DEFAULT_CUE_BAG);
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
      playerCount !== undefined && spec.supportedPlayers.includes(playerCount) ? playerCount : spec.defaultPlayers;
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

  private clearModeStates(): void {
    this.challenges.clear();
    this.activeHandicapPlan = null;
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
    this.strokePlayback.resetForIdle();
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
      (prev.tier !== next.tier || prev.touchCapable !== next.touchCapable || prev.compactHud !== next.compactHud)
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
    this.clearTouchWalkInput();
  }

  private clearTouchWalkInput(): void {
    this.touchWalkInput = { forward: 0, right: 0 };
  }

  private clearAllStrokeOverrides(): void {
    for (let i = 0; i < MAX_AVATAR_SEATS; i++) {
      this.avatarMotion.setStrokeOverride(i, null);
    }
  }

  private isSoloMode(): boolean {
    return this.mode === 'practice' || this.mode === 'exam' || this.mode === 'ghost' || this.mode === 'daily';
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
      Math.abs(this.tmpVec.x) <= 0.96 && Math.abs(this.tmpVec.y) <= 0.96 && this.tmpVec.z >= -1 && this.tmpVec.z <= 1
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
    this.strokePlayback.resetFull();
    this.restPreference = 'auto';
    this.currentBridgePosture = 'open';
    this.currentBridgeRailSide = 0;
    this.currentUsingRest = false;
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
    applyGestureActions(this.inputHost, this.gestures.reset());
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
    this.session = new LocalSession(mode, user.username, bestOf, difficulty, drill, this.sessionCallbacks(), {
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
    });
  }

  private handleNextFrame(): void {
    if (this.challenges.handleNextFrame()) return;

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
    this.clearTouchWalkInput();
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

  private sessionCallbacks(): SessionCallbacks {
    return createSessionCallbacks({
      stage: this.stage,
      sound: this.sound,
      hud: this.hud,
      avatarMotion: this.avatarMotion,
      disruption: this.disruption,
      flukeApology: this.flukeApology,
      referee: this.referee,
      seatHasNativePresence: this.seatHasNativePresence,
      getSettings: () => this.settings,
      getMode: () => this.mode,
      getRole: () => this.role,
      setRole: (role) => {
        this.role = role;
      },
      getSeat: () => this.seat,
      setSeat: (seat) => {
        this.seat = seat;
      },
      getPlayerCount: () => this.playerCount,
      getActiveTableTier: () => this.activeTableTier,
      getActiveSetupMode: () => this.activeSetupMode,
      setActiveSetupMode: (mode) => {
        this.activeSetupMode = mode;
      },
      setActiveHandicapPlan: (plan) => {
        this.activeHandicapPlan = plan;
      },
      setRoomCode: (code) => {
        this.roomCode = code;
      },
      setBestOf: (bestOf) => {
        this.bestOf = bestOf;
      },
      getPlayers: () => this.players,
      setPlayers: (players) => {
        this.players = players;
      },
      setSpectators: (spectators) => {
        this.spectators = spectators;
      },
      getPendingOnlineKind: () => this.pendingOnlineKind,
      setPendingOnlineKind: (kind) => {
        this.pendingOnlineKind = kind;
      },
      getActivePracticeDrill: () => this.activePracticeDrill,
      setActivePracticeDrill: (drill) => {
        this.activePracticeDrill = drill;
      },
      setScreen: (screen) => {
        this.screen = screen;
      },
      getGame: () => this.game,
      setGame: (game) => {
        this.game = game;
      },
      getPhase: () => this.phase,
      getSession: () => this.session,
      setActiveShotClockSec: (sec) => {
        this.activeShotClockSec = sec;
      },
      setActiveShotClock: (clock) => {
        this.activeShotClock = clock;
      },
      setLocalClockPausedAt: (ts) => {
        this.localClockPausedAt = ts;
      },
      setLastShotClockTickKey: (key) => {
        this.lastShotClockTickKey = key;
      },
      setSmokeAimActive: (active) => {
        this.smokeAimActive = active;
      },
      setRivalPose: (pose) => {
        this.rivalPose = pose;
      },
      setIdleAimSeconds: (sec) => {
        this.idleAimSeconds = sec;
      },
      setLastAimTrackKey: (key) => {
        this.lastAimTrackKey = key;
      },
      setLocalPotStreak: (streak) => {
        this.localPotStreak = streak;
      },
      incrementLocalFrameFouls: () => {
        this.localFrameFouls += 1;
      },
      setLocalFrameFouls: (fouls) => {
        this.localFrameFouls = fouls;
      },
      getLastMatchSummary: () => this.lastMatchSummary,
      setLastMatchSummary: (summary) => {
        this.lastMatchSummary = summary;
      },
      setLastShot: (record) => {
        this.lastShot = record;
      },
      setOptimisticChalk: (level) => {
        this.optimisticChalk = level;
      },
      setConnection: (status, rttMs) => {
        this.connection = status;
        this.rttMs = rttMs;
      },
      currentSpec: () => this.currentSpec(),
      currentTableSpec: () => this.currentTableSpec(),
      myChalkLevel: () => this.myChalkLevel(),
      myTipHealth: () => this.myTipHealth(),
      setActiveVariant: (variant, playerCount, tableTier) => this.setActiveVariant(variant, playerCount, tableTier),
      resetAvatars: (playerCount) => this.resetAvatars(playerCount),
      resetRefereePresentation: () => this.resetRefereePresentation(),
      cancelRefereePresentation: () => this.cancelRefereePresentation(),
      clearAllStrokeOverrides: () => this.clearAllStrokeOverrides(),
      setupShowcaseRack: () => this.setupShowcaseRack(),
      syncAvatarPool: () => this.syncAvatarPool(),
      applyAuthoritativeState: (state, resetCamera) => this.applyAuthoritativeState(state, resetCamera),
      stepShotClock: () => this.stepShotClock(),
      updateWallScoreboard: () => this.updateWallScoreboard(),
      syncHud: () => this.syncHud(),
      resolvePhysicsForShot: (state, seat, maint) => this.resolvePhysicsForShot(state, seat, maint),
      beginStrokePlayback: (pre, seat, cmd, result, replay, physics) =>
        this.beginStrokePlayback(pre, seat, cmd, result, replay, physics),
      cancelStroke: () => this.cancelStroke(),
      announceCalls: (calls, state) => this.announceCalls(calls, state),
      computeMatchWinner: (state, spec) => computeMatchWinner(state, spec, this.bestOf, this.activeHandicapPlan),
      buildMatchTelemetrySummary: () => this.buildMatchTelemetrySummary(),
      syncOnlineProfileAfterEvent: (frameEnded, matchEnded) => this.syncOnlineProfileAfterEvent(frameEnded, matchEnded),
      finishTourOrAiFrame: (frameNo, state, matchWinner, conceded) =>
        this.challenges.finishTourOrAiFrame(frameNo, state, matchWinner, conceded),
      handleEmoteEvent: (ev) => this.handleEmoteEvent(ev),
      handleEtiquetteEvent: (ev) => this.handleEtiquetteEvent(ev),
      returnToMenu: (playSound) => this.returnToMenu(playSound),
    });
  }

  private applyAuthoritativeState(state: GameState, resetCamera: boolean): void {
    transitionAuthoritativeState(this.transitionHost, state, resetCamera);
  }

  private enterAimPhase(state: GameState, resetCamera = false): void {
    transitionEnterAimPhase(this.transitionHost, state, resetCamera);
  }

  private activeCueXZ(): [number, number] {
    const strokePreState = this.strokePlayback.strokePreState;
    if (this.phase.kind === 'stroke' && strokePreState) {
      if (strokePreState.inHand && this.phase.cmd.cue) return this.phase.cmd.cue;
      if (strokePreState.on[CUE]) return [strokePreState.xz[0], strokePreState.xz[1]];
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
    transitionTableStance(this.transitionHost, stance);
    if (this.cameraRig.mode !== 'walk') {
      this.clearTouchWalkInput();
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

  private cycleRestPreference(): void {
    if (this.phase.kind !== 'aim') return;
    const next: RestPreference =
      this.restPreference === 'auto' ? 'rest' : this.restPreference === 'rest' ? 'hand' : 'auto';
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
      this.aim.yaw = Math.atan2(
        this.game.xz[this.aim.nominated * 2 + 1] - cz,
        this.game.xz[this.aim.nominated * 2] - cx,
      );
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
    this.strokePlayback.prepareShotStart(this.phase.pull, this.phase.drawing, this.restPreference);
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
    applyGestureActions(this.inputHost, this.gestures.reset());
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

  private beginStrokePlayback(
    preState: GameState,
    seat: number,
    cmd: ShotCmd,
    result: ShotResult,
    replay: boolean,
    physicsOverride?: CuePhysicsProfile,
  ): void {
    this.strokePlayback.beginStrokePlayback(preState, seat, cmd, result, replay, physicsOverride);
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

    if (bridgeAccessory !== undefined) this.loadouts.selectBridgeAccessory(bridgeAccessory);
    if (cueStyle !== undefined) this.loadouts.selectCueStyle(cueStyle);
    if (breakCue !== undefined) this.loadouts.selectBreakCue(breakCue);
    if (tipId !== undefined) this.loadouts.selectCueTip(tipId);
    if (chalkId !== undefined) this.loadouts.selectChalkBrand(chalkId);
    if (restStyle !== undefined) this.loadouts.selectRestStyle(restStyle);
    if (clothStyle !== undefined) this.loadouts.selectClothStyle(clothStyle);
    if (handGesture !== undefined) this.loadouts.selectHandGesture(handGesture);
    if (cigaretteId !== undefined) this.loadouts.selectCigarette(cigaretteId);
    this.syncHud();
  }

  private announceCalls(calls: Call[], state: GameState): boolean {
    return emitCalls(calls, state, this.players, this.sound, this.hud);
  }

  private announceShotTagCallout(tel: ShotTelemetry, calls: readonly Call[], callShown: boolean): void {
    emitShotTagCallout(tel, calls, callShown, this.sound, this.hud);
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
    drawWallScoreboard(this.stage, {
      game: this.game,
      variant: this.variant,
      spec: this.currentSpec(),
      mode: this.mode,
      bestOf: this.bestOf,
      players: this.players,
      activeExam: this.challenges.activeExam,
      activeGhost: this.challenges.activeGhost,
      activeDaily: this.challenges.activeDaily,
      activeTour: this.challenges.activeTour,
    });
  }

  private syncHud(): void {
    const user = this.account.getUser();
    const saved = this.loadSavedOnlineSeatForUser(user);
    this.hud.render(
      buildHudState({
        screen: this.screen,
        mode: this.mode,
        variant: this.variant,
        playerCount: this.playerCount,
        activeTableTier: this.activeTableTier,
        activeSetupMode: this.activeSetupMode,
        tableSpec: this.currentTableSpec(),
        ballM: this.currentSpec().table.ballM,
        maxCueSpeed: this.maxActiveCueSpeed(),
        activeHandicapPlan: this.activeHandicapPlan,
        activeExam: this.challenges.activeExam,
        activeGhost: this.challenges.activeGhost,
        activeDaily: this.challenges.activeDaily,
        activeTour: this.challenges.activeTour,
        roomCode: this.roomCode,
        role: this.role,
        seat: this.seat,
        bestOf: this.bestOf,
        players: this.players,
        spectators: this.spectators,
        game: this.game,
        phase: this.phase,
        cameraRig: this.cameraRig,
        aim: this.aim,
        myChalkLevel: this.myChalkLevel(),
        hasLastShot: this.lastShot !== null,
        paused: this.paused,
        settings: this.settings,
        currentBridgePosture: this.currentBridgePosture,
        currentUsingRest: this.currentUsingRest,
        restPreference: this.restPreference,
        connection: this.connection,
        rttMs: this.rttMs,
        savedRoomCode: saved?.code ?? null,
        viewport: this.viewport,
        fineAim: this.fineAim,
        shiftPull: this.shiftPull,
        account: this.account,
        lastMatchSummary: this.lastMatchSummary,
        hud: this.hud,
        stage: this.stage,
        localEmoteCooldownUntil: this.localEmoteCooldownUntil,
        flukeApology: this.flukeApology,
        disruption: this.disruption,
        smokeAimActive: this.smokeAimActive,
      }),
    );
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
      return { phase: 'aim', stance: this.phase.stance, drawing: this.phase.drawing, fineAim: this.fineAim };
    }
    return { phase: 'other' };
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
    applyGestureActions(this.inputHost, this.gestures.reset());
    if (this.phase.kind === 'aim') {
      this.phase = { ...this.phase, drawing: false, pull: 0.02 };
      this.syncHud();
    }
  }

  private tick = (now: number): void => {
    const frameSec = (now - this.lastRaf) / 1000;
    const rawDt = Math.min(0.4, Math.max(0.001, frameSec));
    const dt = Math.min(0.05, rawDt);
    this.lastRaf = now;

    this.trackPerformance(frameSec);
    this.idleClock += dt;
    stepAimControls(this.inputHost, dt);
    this.strokePlayback.stepSimulation(rawDt);

    const [cx, cz] = this.activeCueXZ();
    const drawTension =
      this.phase.kind === 'aim' && this.phase.drawing
        ? THREE.MathUtils.clamp((this.phase.pull - 0.02) / 0.36, 0, 1)
        : 0;
    this.cameraRig.update(dt, cx, cz, this.aim, this.world, this.currentInHandZone(), drawTension);

    stepTableVisuals(this.presentationHost, dt);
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
      isAimingIdle:
        this.phase.kind === 'aim' && !this.phase.drawing && !this.chalkMotion.active && !this.feather.active,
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
    if (nextPaused) {
      this.clearTouchWalkInput();
      if (this.shiftPull.active || this.spaceCharging) {
        this.cancelStroke();
      }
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
      this.paused && this.mode !== 'online' && this.localClockPausedAt !== null ? this.localClockPausedAt : Date.now();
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
      this.settings.quality === 'ultra' ? 'high' : this.settings.quality === 'high' ? 'medium' : 'low';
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
        sig +=
          this.aim.yaw * 13.1 + this.aim.el * 17.3 + this.aim.oa * 23.7 + this.aim.ob * 31.3 + this.phase.pull * 37.9;
      } else {
        sig +=
          c.position.x * 13.1 +
          c.position.y * 17.3 +
          c.position.z * 23.7 +
          c.quaternion.x * 31.3 +
          c.quaternion.y * 37.9 +
          c.quaternion.z * 41.1 +
          c.quaternion.w * 43.3;
      }
    }
    if (r.visible) {
      sig +=
        r.position.x * 53.1 +
        r.position.y * 59.3 +
        r.position.z * 61.7 +
        r.quaternion.x * 67.3 +
        r.quaternion.y * 71.9 +
        r.quaternion.z * 73.1 +
        r.quaternion.w * 79.3;
    }
    if (handVisible) {
      const handRoot = this.stage.bridgeHand.group.children[0];
      if (handRoot) {
        sig +=
          handRoot.position.x * 83.1 +
          handRoot.position.y * 89.3 +
          handRoot.position.z * 97.7 +
          handRoot.quaternion.x * 101.3 +
          handRoot.quaternion.y * 103.9 +
          handRoot.quaternion.z * 107.1 +
          handRoot.quaternion.w * 109.3;
      }
      sig +=
        this.bridgeShadowSalt +
        (BRIDGE_POSTURE_CODE.get(this.currentBridgePosture) ?? 0) * 151.1 +
        (this.currentUsingRest ? 157.3 : 0) +
        this.stage.bridgeHand.getShadowSalt() * 163.7;
    }
    return sig;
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

  private createStrokePlaybackController(): StrokePlaybackController {
    return new StrokePlaybackController({
      engine: this.engine,
      stage: this.stage,
      cameraRig: this.cameraRig,
      sound: this.sound,
      hud: this.hud,
      account: this.account,
      feather: this.feather,
      chalkMotion: this.chalkMotion,
      avatarMotion: this.avatarMotion,
      flukeApology: this.flukeApology,
      referee: this.referee,
      challenges: this.challenges,
      desyncTracker: this.desyncTracker,
      aim: this.aim,
      camRight: this.camRight,
      tmpVec: this.tmpVec,
      getWorld: () => this.world,
      getSettings: () => this.settings,
      getMode: () => this.mode,
      getVariant: () => this.variant,
      getPlayerCount: () => this.playerCount,
      getActiveTableTier: () => this.activeTableTier,
      getBestOf: () => this.bestOf,
      getActiveHandicapPlan: () => this.activeHandicapPlan,
      getRoomCode: () => this.roomCode,
      getRole: () => this.role,
      getSeat: () => this.seat,
      getGame: () => this.game,
      getPhase: () => this.phase,
      setPhase: (phase) => {
        this.phase = phase;
      },
      getSession: () => this.session,
      getSpectatorStance: () => this.spectatorStance,
      getWaitStance: () => this.waitStance,
      setWaitStance: (stance) => {
        this.waitStance = stance;
      },
      setLastPosture: (posture) => {
        this.lastPosture = posture;
      },
      setRivalPose: (pose) => {
        this.rivalPose = pose;
      },
      setIdleAimSeconds: (sec) => {
        this.idleAimSeconds = sec;
      },
      setLastAimTrackKey: (key) => {
        this.lastAimTrackKey = key;
      },
      setChalkDustAccum: (v) => {
        this.chalkDustAccum = v;
      },
      isLowChalkHintShown: () => this.lowChalkHintShown,
      setLowChalkHintShown: (v) => {
        this.lowChalkHintShown = v;
      },
      getCurrentBridgePosture: () => this.currentBridgePosture,
      setCurrentBridgePosture: (p) => {
        this.currentBridgePosture = p;
      },
      getCurrentBridgeRailSide: () => this.currentBridgeRailSide,
      setCurrentBridgeRailSide: (s) => {
        this.currentBridgeRailSide = s;
      },
      getCurrentUsingRest: () => this.currentUsingRest,
      setCurrentUsingRest: (v) => {
        this.currentUsingRest = v;
      },
      getLastMatchSummary: () => this.lastMatchSummary,
      setLastMatchSummary: (summary) => {
        this.lastMatchSummary = summary;
      },
      currentSpec: () => this.currentSpec(),
      currentTableSpec: () => this.currentTableSpec(),
      myChalkLevel: () => this.myChalkLevel(),
      myTipHealth: () => this.myTipHealth(),
      isWatchingOtherStroke: (seat, replay) => this.isWatchingOtherStroke(seat, replay),
      setActiveVariant: (variant, count, tier) => this.setActiveVariant(variant, count, tier),
      resolvePhysicsForShot: (state, seat) => this.resolvePhysicsForShot(state, seat),
      cancelRefereePresentation: () => this.cancelRefereePresentation(),
      clearAllStrokeOverrides: () => this.clearAllStrokeOverrides(),
      addressBridgeHand: (placement, lift, tension) => this.addressBridgeHand(placement, lift, tension),
      syncAvatarPool: () => this.syncAvatarPool(),
      applyAuthoritativeState: (state, resetCamera) => this.applyAuthoritativeState(state, resetCamera),
      recordShotProgress: (pre, post, tel) => this.recordShotProgress(pre, post, tel),
      announceCalls: (calls, state) => this.announceCalls(calls, state),
      announceShotTagCallout: (tel, calls, shown) => this.announceShotTagCallout(tel, calls, shown),
      buildMatchTelemetrySummary: () => this.buildMatchTelemetrySummary(),
      syncOnlineProfileAfterEvent: (frameEnded, matchEnded) => this.syncOnlineProfileAfterEvent(frameEnded, matchEnded),
      syncHud: () => this.syncHud(),
    });
  }

  private createStateTransitionHost(): StateTransitionHost {
    return {
      engine: this.engine,
      stage: this.stage,
      cameraRig: this.cameraRig,
      sound: this.sound,
      feather: this.feather,
      chalkMotion: this.chalkMotion,
      referee: this.referee,
      gestures: this.gestures,
      challenges: this.challenges,
      strokePlayback: this.strokePlayback,
      aim: this.aim,
      getWorld: () => this.world,
      getSettings: () => this.settings,
      getVariant: () => this.variant,
      getPlayerCount: () => this.playerCount,
      getActiveTableTier: () => this.activeTableTier,
      getMode: () => this.mode,
      getRole: () => this.role,
      getSeat: () => this.seat,
      getBestOf: () => this.bestOf,
      getActiveHandicapPlan: () => this.activeHandicapPlan,
      getPlayers: () => this.players,
      getGame: () => this.game,
      setGame: (game) => {
        this.game = game;
      },
      getPhase: () => this.phase,
      setPhase: (phase) => {
        this.phase = phase;
      },
      getSpectatorStance: () => this.spectatorStance,
      setSpectatorStance: (s) => {
        this.spectatorStance = s;
      },
      getWaitStance: () => this.waitStance,
      setWaitStance: (s) => {
        this.waitStance = s;
      },
      getLastPosture: () => this.lastPosture,
      setLastPosture: (p) => {
        this.lastPosture = p;
      },
      setPreOverheadPosture: (p) => {
        this.preOverheadPosture = p;
      },
      setOptimisticChalk: (v) => {
        this.optimisticChalk = v;
      },
      setPlacedCue: (pos) => {
        this.placedCue = pos;
      },
      setChalkDustAccum: (v) => {
        this.chalkDustAccum = v;
      },
      setIdleAimSeconds: (v) => {
        this.idleAimSeconds = v;
      },
      setLastAimTrackKey: (k) => {
        this.lastAimTrackKey = k;
      },
      setFineAim: (v) => {
        this.fineAim = v;
      },
      setLastPlaceShadowKey: (k) => {
        this.lastPlaceShadowKey = k;
      },
      setRestPreference: (p) => {
        this.restPreference = p;
      },
      setCurrentBridgeState: (posture, railSide, usingRest) => {
        this.currentBridgePosture = posture;
        this.currentBridgeRailSide = railSide;
        this.currentUsingRest = usingRest;
      },
      setSpaceCharging: (v) => {
        this.spaceCharging = v;
      },
      currentSpec: () => this.currentSpec(),
      currentTableSpec: () => this.currentTableSpec(),
      currentInHandZone: () => this.currentInHandZone(),
      activeCueXZ: () => this.activeCueXZ(),
      buildLayoutWithCue: () => this.buildLayoutWithCue(),
      maxActiveCueSpeed: () => this.maxActiveCueSpeed(),
      myChalkLevel: () => this.myChalkLevel(),
      myTipHealth: () => this.myTipHealth(),
      isWatchingOtherStroke: (seat, replay) => this.isWatchingOtherStroke(seat, replay),
      setActiveVariant: (variant, count, tier) => this.setActiveVariant(variant, count, tier),
      clearAllStrokeOverrides: () => this.clearAllStrokeOverrides(),
      cancelRefereePresentation: () => this.cancelRefereePresentation(),
      cancelChalk: () => this.cancelChalk(),
      clearShiftPullState: () => this.clearShiftPullState(),
      applyGestures: (actions) => applyGestureActions(this.inputHost, actions),
      recomputeMinElevation: () => this.recomputeMinElevation(),
      maybeAutoChalk: (threshold) => this.maybeAutoChalk(threshold),
      updateWallScoreboard: () => this.updateWallScoreboard(),
      syncAvatarPool: () => this.syncAvatarPool(),
      syncHud: () => this.syncHud(),
    };
  }

  private createLoadoutController(): LoadoutController {
    return new LoadoutController({
      account: this.account,
      sound: this.sound,
      hud: this.hud,
      stage: this.stage,
      engine: this.engine,
      disruption: this.disruption,
      getSettings: () => this.settings,
      setSettings: (next) => {
        this.settings = next;
      },
      getVariant: () => this.variant,
      getActiveTableTier: () => this.activeTableTier,
      getPhase: () => this.phase,
      getSeat: () => this.seat,
      getSession: () => this.session,
      myTipHealth: () => this.myTipHealth(),
      syncHud: () => this.syncHud(),
    });
  }

  private createChallengeController(): ChallengeController {
    return new ChallengeController({
      account: this.account,
      sound: this.sound,
      hud: this.hud,
      stage: this.stage,
      cameraRig: this.cameraRig,
      flukeApology: this.flukeApology,
      getWorld: () => this.world,
      getSettings: () => this.settings,
      getMode: () => this.mode,
      setMode: (mode) => {
        this.mode = mode;
      },
      setRole: (role) => {
        this.role = role;
      },
      getSeat: () => this.seat,
      setSeat: (seat) => {
        this.seat = seat;
      },
      setSpectators: (spectators) => {
        this.spectators = spectators;
      },
      setPendingOnlineKind: (kind) => {
        this.pendingOnlineKind = kind;
      },
      getActiveTableTier: () => this.activeTableTier,
      getActiveSetupMode: () => this.activeSetupMode,
      setActiveSetupMode: (mode) => {
        this.activeSetupMode = mode;
      },
      setActivePracticeDrill: (drill) => {
        this.activePracticeDrill = drill;
      },
      getAiDifficulty: () => this.aiDifficulty,
      setAiDifficulty: (diff) => {
        this.aiDifficulty = diff;
      },
      getSession: () => this.session,
      setSession: (session) => {
        this.session = session;
      },
      getPhase: () => this.phase,
      setPhase: (phase) => {
        this.phase = phase;
      },
      setGame: (game) => {
        this.game = game;
      },
      getLastMatchSummary: () => this.lastMatchSummary,
      setLastMatchSummary: (summary) => {
        this.lastMatchSummary = summary;
      },
      getLocalSessionId: () => this.localSessionId,
      getLocalMatchSeq: () => this.localMatchSeq,
      getLocalFrameFouls: () => this.localFrameFouls,
      getLocalMatchHadFlukeSnub: () => this.localMatchHadFlukeSnub,
      getRecordedLocalFrames: () => this.recordedLocalFrames,
      getRecordedLocalMatches: () => this.recordedLocalMatches,
      getMatchTpaCounts: () => ({ made: this.matchTpaMade, errors: this.matchTpaErrors }),
      setPendingLocalMatchEvent: (ev) => {
        this.pendingLocalMatchEvent = ev;
      },
      requireAuthenticatedUser: () => this.requireAuthenticatedUser(),
      clearModeStates: () => this.clearModeStates(),
      disposeSession: () => this.disposeSession(),
      resetTransientState: () => this.resetTransientState(),
      initLocalTracking: () => this.initLocalTracking(),
      setActiveVariant: (variant, playerCount, tableTier) => this.setActiveVariant(variant, playerCount, tableTier),
      createSessionCallbacks: () => this.sessionCallbacks(),
      flushPendingLocalProgress: () => this.flushPendingLocalProgress(),
      flushPendingLocalMatchEvent: () => this.flushPendingLocalMatchEvent(),
      applyAuthoritativeState: (state, resetCamera) => this.applyAuthoritativeState(state, resetCamera),
      announceCalls: (calls, state) => this.announceCalls(calls, state),
      announceShotTagCallout: (tel, calls, callShown) => this.announceShotTagCallout(tel, calls, callShown),
      buildMatchTelemetrySummary: () => this.buildMatchTelemetrySummary(),
      buildTrophyRoomState: () => this.loadouts.buildTrophyRoomState(),
      updateWallScoreboard: () => this.updateWallScoreboard(),
      recordLocalEvent: (event, capture) => this.recordLocalEvent(event, capture),
      syncHud: () => this.syncHud(),
    });
  }

  private createInputHost(): InputAimHost {
    return {
      canvas: this.canvas,
      engine: this.engine,
      stage: this.stage,
      cameraRig: this.cameraRig,
      sound: this.sound,
      hud: this.hud,
      account: this.account,
      chalkMotion: this.chalkMotion,
      feather: this.feather,
      referee: this.referee,
      shiftPull: this.shiftPull,
      gestures: this.gestures,
      keys: this.keys,
      aim: this.aim,
      getSettings: () => this.settings,
      getScreen: () => this.screen,
      getRole: () => this.role,
      getSeat: () => this.seat,
      getGame: () => this.game,
      getPhase: () => this.phase,
      setPhase: (phase) => {
        this.phase = phase;
      },
      isPaused: () => this.paused,
      setPausedState: (next) => this.setPausedState(next),
      getPreOverheadPosture: () => this.preOverheadPosture,
      isFineAim: () => this.fineAim,
      isSmokeAimActive: () => this.smokeAimActive,
      setSmokeAimPointer: (ptr) => {
        this.smokeAimPointer = ptr;
      },
      setHoveredBall: (ball) => {
        this.hoveredBall = ball;
      },
      isSpaceCharging: () => this.spaceCharging,
      setSpaceCharging: (charging) => {
        this.spaceCharging = charging;
      },
      getSpaceDir: () => this.spaceDir,
      setSpaceDir: (dir) => {
        this.spaceDir = dir;
      },
      getLastPointerY: () => this.lastPointerY,
      setLastPointerY: (y) => {
        this.lastPointerY = y;
      },
      getLastShiftHudState: () => ({
        frac: this.lastShiftHudFrac,
        cancel: this.lastShiftHudCancel,
        charged: this.lastShiftHudCharged,
      }),
      setLastShiftHudState: (frac, cancel, charged) => {
        this.lastShiftHudFrac = frac;
        this.lastShiftHudCancel = cancel;
        this.lastShiftHudCharged = charged;
      },
      getTouchWalkInput: () => this.touchWalkInput,
      clearTouchWalkInput: () => this.clearTouchWalkInput(),
      applyViewportProfile: (sync) => this.applyViewportProfile(sync),
      pointerContext: () => this.pointerContext(),
      currentInputContext: () => this.currentInputContext(),
      currentInHandZone: () => this.currentInHandZone(),
      activeCueXZ: () => this.activeCueXZ(),
      maxActiveCueSpeed: () => this.maxActiveCueSpeed(),
      speedFromFrac: (frac) => this.speedFromFrac(frac),
      raycastCueZone: (x, y) =>
        computeRaycastCueZone({
          game: this.game,
          tableSpec: this.currentTableSpec(),
          zone: this.currentInHandZone(),
          canvas: this.canvas,
          raycaster: this.raycaster,
          bedPlane: this.bedPlane,
          tmpVec: this.tmpVec,
          camera: this.stage.camera,
          clientX: x,
          clientY: y,
        }),
      raycastBall: (x, y, isTouch) =>
        computeRaycastBall({
          layout: this.buildLayoutWithCue(),
          spec: this.currentSpec(),
          ballR: this.currentTableSpec().ballR,
          canvas: this.canvas,
          raycaster: this.raycaster,
          camera: this.stage.camera,
          clientX: x,
          clientY: y,
          isTouch,
        }),
      aimAtCursor: (x, y) =>
        computeAimAtCursor({
          canvas: this.canvas,
          raycaster: this.raycaster,
          bedPlane: this.bedPlane,
          tmpVec: this.tmpVec,
          camera: this.stage.camera,
          cueXZ: this.activeCueXZ(),
          aim: this.aim,
          clientX: x,
          clientY: y,
          onChanged: () => this.recomputeMinElevation(),
        }),
      commitCuePlacement: (x, z) => this.commitCuePlacement(x, z),
      confirmAutoPlace: () => this.confirmAutoPlace(),
      cancelStroke: () => this.cancelStroke(),
      cancelChalk: () => this.cancelChalk(),
      cancelSmokeAim: (silent) => this.cancelSmokeAim(silent),
      confirmSmokeAim: () => this.confirmSmokeAim(),
      cancelRefereePresentation: () => this.cancelRefereePresentation(),
      recomputeMinElevation: () => this.recomputeMinElevation(),
      setStance: (stance) => this.setStance(stance),
      setNominated: (ball) => this.setNominated(ball),
      setSpin: (oa, ob) => this.setSpin(oa, ob),
      adjustElevation: (delta) => this.adjustElevation(delta),
      toggleSightFocus: () => this.toggleSightFocus(),
      triggerFeather: () => this.triggerFeather(),
      triggerChalk: () => this.triggerChalk(),
      triggerEmote: (emote) => this.triggerEmote(emote),
      triggerDisruption: (kind) => this.triggerDisruption(kind),
      cycleRestPreference: () => this.cycleRestPreference(),
      cycleBridgeAccessory: () => this.loadouts.cycleBridgeAccessory(),
      cycleCueStyle: () => this.loadouts.cycleCueStyle(),
      replayLastShot: () => this.replayLastShot(),
      undoPractice: () => this.undoPractice(),
      setShiftPullCursor: (active, charged) => this.setShiftPullCursor(active, charged),
      clearShiftPullState: () => this.clearShiftPullState(),
      executeShot: (speed) => this.executeShot(speed),
      syncHud: () => this.syncHud(),
    };
  }

  private createPresentationHost(): ScenePresentationHost {
    return {
      canvas: this.canvas,
      engine: this.engine,
      stage: this.stage,
      cameraRig: this.cameraRig,
      sound: this.sound,
      hud: this.hud,
      raycaster: this.raycaster,
      bedPlane: this.bedPlane,
      tmpVec: this.tmpVec,
      camRight: this.camRight,
      camUp: this.camUp,
      smokeOriginVec: this.smokeOriginVec,
      smokeDirVec: this.smokeDirVec,
      aim: this.aim,
      feather: this.feather,
      chalkMotion: this.chalkMotion,
      avatarMotion: this.avatarMotion,
      disruption: this.disruption,
      flukeApology: this.flukeApology,
      referee: this.referee,
      shiftPull: this.shiftPull,
      avatarInertializers: this.avatarInertializers,
      avatarLocomotionSolvers: this.avatarLocomotionSolvers,
      avatarGazeControllers: this.avatarGazeControllers,
      avatarPropWeights: this.avatarPropWeights,
      lastAvatarActivity: this.lastAvatarActivity,
      lastAvatarEmote: this.lastAvatarEmote,
      refereeInertializer: this.refereeInertializer,
      refereeLocomotionSolver: this.refereeLocomotionSolver,
      refereeGazeController: this.refereeGazeController,
      getWorld: () => this.world,
      getSettings: () => this.settings,
      getScreen: () => this.screen,
      getMode: () => this.mode,
      getRole: () => this.role,
      getSeat: () => this.seat,
      getPlayerCount: () => this.playerCount,
      getActiveSetupMode: () => this.activeSetupMode,
      getGame: () => this.game,
      getPhase: () => this.phase,
      getSession: () => this.session,
      isPaused: () => this.paused,
      getIdleClock: () => this.idleClock,
      getHoveredBall: () => this.hoveredBall,
      isStrokeFollowStarted: () => this.strokePlayback.strokeFollowStarted,
      getStrokeStage: () => this.strokePlayback.strokeStage,
      getStrokeBridgePlacement: () => this.strokePlayback.strokeBridgePlacement,
      isSmokeAimActive: () => this.smokeAimActive,
      getSmokeAimPointer: () => this.smokeAimPointer,
      getChalkDustAccum: () => this.chalkDustAccum,
      setChalkDustAccum: (v) => {
        this.chalkDustAccum = v;
      },
      getLastChalkHudSyncKey: () => this.lastChalkHudSyncKey,
      isDryWarnedThisDraw: () => this.dryWarnedThisDraw,
      setDryWarnedThisDraw: (v) => {
        this.dryWarnedThisDraw = v;
      },
      getRestPreference: () => this.restPreference,
      getCurrentBridgePosture: () => this.currentBridgePosture,
      setCurrentBridgePosture: (p) => {
        this.currentBridgePosture = p;
      },
      getCurrentBridgeRailSide: () => this.currentBridgeRailSide,
      setCurrentBridgeRailSide: (s) => {
        this.currentBridgeRailSide = s;
      },
      getCurrentUsingRest: () => this.currentUsingRest,
      setCurrentUsingRest: (v) => {
        this.currentUsingRest = v;
      },
      getIdleAimSeconds: () => this.idleAimSeconds,
      setIdleAimSeconds: (v) => {
        this.idleAimSeconds = v;
      },
      getLastAimTrackKey: () => this.lastAimTrackKey,
      setLastAimTrackKey: (k) => {
        this.lastAimTrackKey = k;
      },
      getLastAiIdleHurryAt: () => this.lastAiIdleHurryAt,
      setLastAiIdleHurryAt: (ts) => {
        this.lastAiIdleHurryAt = ts;
      },
      nextPresenceSeq: () => ++this.presenceSeq,
      getLastLocalWalk: () => ({
        x: this.lastLocalWalkX,
        z: this.lastLocalWalkZ,
        holdUntil: this.walkMoveHoldUntil,
      }),
      setLastLocalWalk: (x, z, holdUntil) => {
        this.lastLocalWalkX = x;
        this.lastLocalWalkZ = z;
        this.walkMoveHoldUntil = holdUntil;
      },
      getLastPlaceShadowKey: () => this.lastPlaceShadowKey,
      setLastPlaceShadowKey: (key) => {
        this.lastPlaceShadowKey = key;
      },
      getLastCueShadowSig: () => this.lastCueShadowSig,
      setLastCueShadowSig: (sig) => {
        this.lastCueShadowSig = sig;
      },
      getLastResolvedAvatars: () => this.lastResolvedAvatars,
      setLastResolvedAvatars: (resolved) => {
        this.lastResolvedAvatars = resolved;
      },
      setLastAvatarFades: (fades) => {
        this.lastAvatarFades = fades;
      },
      getLastAvatarShadowState: () => ({ salt: this.lastAvatarShadowSalt, at: this.lastAvatarShadowAt }),
      setLastAvatarShadowState: (salt, at) => {
        this.lastAvatarShadowSalt = salt;
        this.lastAvatarShadowAt = at;
      },
      getLastRefereePhase: () => this.lastRefereePhase,
      setLastRefereePhase: (phase) => {
        this.lastRefereePhase = phase;
      },
      setLastRefereeMotion: (motion) => {
        this.lastRefereeMotion = motion;
      },
      setLastRefereeFade: (fade) => {
        this.lastRefereeFade = fade;
      },
      setLastRefereeOverrideCount: (count) => {
        this.lastRefereeOverrideCount = count;
      },
      getLastRefereeShadowState: () => ({ salt: this.lastRefereeShadowSalt, at: this.lastRefereeShadowAt }),
      setLastRefereeShadowState: (salt, at) => {
        this.lastRefereeShadowSalt = salt;
        this.lastRefereeShadowAt = at;
      },
      currentSpec: () => this.currentSpec(),
      currentTableSpec: () => this.currentTableSpec(),
      activeCueXZ: () => this.activeCueXZ(),
      buildLayoutWithCue: () => this.buildLayoutWithCue(),
      myChalkLevel: () => this.myChalkLevel(),
      myTipHealth: () => this.myTipHealth(),
      isSoloMode: () => this.isSoloMode(),
      activeFirstPersonSeat: () => this.activeFirstPersonSeat(),
      isWatchingOtherStroke: (seat, replay) => this.isWatchingOtherStroke(seat, replay),
      canStartSmokeAim: (allow) => this.canStartSmokeAim(allow),
      cancelSmokeAim: (silent) => this.cancelSmokeAim(silent),
      commitChalk: (delta) => this.commitChalk(delta),
      addressBridgeHand: (placement, lift, tension) => this.addressBridgeHand(placement, lift, tension),
      handleEmoteEvent: (ev) => this.handleEmoteEvent(ev),
      computeActiveSightline: (cx, cz, seat) => this.computeActiveSightline(cx, cz, seat),
      collectRefereeObstacles: (camPos) => this.collectRefereeObstacles(camPos),
      computeCueShadowSig: () => this.computeCueShadowSig(),
      syncHud: () => this.syncHud(),
      syncChalkHud: () => this.syncChalkHud(),
    };
  }
}
