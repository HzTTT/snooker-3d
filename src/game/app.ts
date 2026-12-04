import * as THREE from 'three';

import { EMOTE_COOLDOWN_MS, getEmoteDef, isEmoteId, poseToSeatPresence } from '../../shared/avatar.ts';
import type { AvatarActivity, EmoteEvent, EmoteId, SeatPresence } from '../../shared/avatar.ts';
import { CHALK_INITIAL, applyChalk, chalkMiscueOffset, chalkWarnOffset } from '../../shared/chalk.ts';
import { BLACK, CUE, PHYS, RED_FIRST, YELLOW, isColour } from '../../shared/constants.ts';
import { MAX_ELEVATION, minElevation } from '../../shared/cue.ts';
import { MAX_SHOT_SECONDS, MIN_CUE_SPEED, startShot } from '../../shared/match.ts';
import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import {
  CUE_STYLES,
  DEFAULT_LOADOUT,
  HAND_ACCESSORIES,
  getCueStyle,
  getHandAccessory,
  isAccessoryUnlocked,
  isCueStyleId,
  isCueUnlocked,
  isHandGestureId,
  sanitizeLoadout,
  summarizeShotTelemetry,
} from '../../shared/progression.ts';
import type {
  CueStyleId,
  HandGestureId,
  LeaderboardScope,
  NewlyUnlocked,
  ProgressEvent,
} from '../../shared/progression.ts';
import type { PlayerInfo, Pose, RoomError } from '../../shared/protocol.ts';
import { EV_MISCUE, EV_POT, ST_MOVE, World } from '../../shared/physics.ts';
import { ballsOn, defaultCuePlacement, newFrame, pointsRemaining, validCuePlacement } from '../../shared/rules.ts';
import type { Call, ChaseOutcomeKind, FoulReason, GameState } from '../../shared/rules.ts';
import { VARIANTS, getVariant } from '../../shared/variants.ts';
import type { GameVariant, InHandZone, VariantSpec } from '../../shared/variants.ts';
import { SoundEngine } from '../audio/sound.ts';
import { SkeletonInertializer, solveAvatarKinematics } from '../render/avatarKinematics.ts';
import type { PropSpaceWeights } from '../render/avatarKinematics.ts';
import { MAX_AVATAR_SEATS, computeAvatarFade, shouldAvatarCastShadow } from '../render/avatarMesh.ts';
import type { CuePose } from '../render/cueMesh.ts';
import { Engine, QUALITY, detectRecommendedQuality } from '../render/engine.ts';
import type { QualityName } from '../render/engine.ts';
import { Stage } from '../render/stage.ts';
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
import { CameraRig } from './camera.ts';
import { ChalkMotion } from './chalkMotion.ts';
import type { ChalkFrame } from './chalkMotion.ts';
import {
  LocalSession, OnlineSession, clearSavedOnlineSeat, loadSavedOnlineSeat,
} from './session.ts';
import type { GameSession, OnlineConnectAction, RoomSnapshot } from './session.ts';
import type { SightlineQuery } from './smartZones.ts';
import { FeatherMotion, StrokeMotion } from './stroke.ts';
import type { StrokeFrame, StrokeStage } from './stroke.ts';
import { CanvasGestureController } from './touchInput.ts';
import type { GestureAction, PointerContext, PointerSample } from './touchInput.ts';
import { DEFAULT_SETTINGS } from './types.ts';
import type {
  AiDifficulty, AimState, GameMode, MatchEndSummary, PlayPhase, PracticeDrill, ScreenState, Settings, ShotRecord, Stance, TableStance, WaitStance,
} from './types.ts';

const SETTINGS_KEY = 'snooker_settings_v1';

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
      handGesture: isHandGestureId(parsed.handGesture) ? parsed.handGesture : DEFAULT_SETTINGS.handGesture,
      volume: typeof parsed.volume === 'number' ? THREE.MathUtils.clamp(parsed.volume, 0, 1) : DEFAULT_SETTINGS.volume,
      ambience: typeof parsed.ambience === 'boolean' ? parsed.ambience : DEFAULT_SETTINGS.ambience,
      autoChalk: typeof parsed.autoChalk === 'boolean' ? parsed.autoChalk : DEFAULT_SETTINGS.autoChalk,
      muteOpponentEmotes:
        typeof parsed.muteOpponentEmotes === 'boolean'
          ? parsed.muteOpponentEmotes
          : DEFAULT_SETTINGS.muteOpponentEmotes,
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
  private screen: ScreenState = 'menu';
  private mode: GameMode = 'ai';
  private aiDifficulty: AiDifficulty = 'club';
  private session: GameSession | null = null;
  private roomCode = '';
  private seat = 0;
  private bestOf = 3;
  private players: PlayerInfo[] = [];
  private game: GameState | null = null;
  private phase: PlayPhase = { kind: 'wait', stance: 'broadcast', aiThinking: false };
  private paused = false;
  private connection: 'connected' | 'connecting' | 'offline' = 'offline';
  private rttMs = 0;

  private localSessionId = '';
  private localSessionSeq = 0;
  private localMatchSeq = 1;
  private localPotStreak = 0;
  private localFrameFouls = 0;
  private readonly recordedLocalFrames = new Set<string>();
  private readonly recordedLocalMatches = new Set<number>();
  private lastMatchSummary: MatchEndSummary | null = null;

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
  private strokeElapsed = 0;
  private idleClock = 0;
  private bridgeShadowSalt = 0;
  private restPreference: RestPreference = 'auto';
  private strokeRestPreference: RestPreference = 'auto';
  private currentBridgePosture: BridgePosture = 'open';
  private currentBridgeRailSide: -1 | 0 | 1 = 0;
  private currentUsingRest = false;
  private hashMismatches = 0;

  private rivalPose: Pose | null = null;
  private rivalPoseFresh = 0;

  private readonly avatarMotion = new AvatarMotionController();
  private readonly avatarInertializers: SkeletonInertializer[] = [
    new SkeletonInertializer(),
    new SkeletonInertializer(),
    new SkeletonInertializer(),
  ];
  private readonly avatarPropWeights: (PropSpaceWeights | undefined)[] = [undefined, undefined, undefined];
  private readonly lastAvatarActivity: (AvatarActivity | null)[] = [null, null, null];
  private readonly lastAvatarEmote: (EmoteId | null)[] = [null, null, null];
  private readonly seatHasNativePresence = new Set<number>();
  private lastResolvedAvatars: readonly ResolvedSeatMotion[] = [];
  private lastAvatarFades: number[] = [];
  private presenceSeq = 0;
  private localEmoteCooldownUntil = 0;
  private emoteCooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private lastAvatarShadowAt = 0;
  private lastAvatarShadowSalt = Number.NaN;
  private idleAimSeconds = 0;
  private lastAiIdleHurryAt = 0;
  private lastAimTrackKey = '';
  private lastLocalWalkX = Number.NaN;
  private lastLocalWalkZ = Number.NaN;
  private walkMoveHoldUntil = 0;

  private keys = new Set<string>();
  private spaceCharging = false;
  private spaceDir = 1;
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
    this.settings = {
      ...this.settings,
      cueStyle: DEFAULT_LOADOUT.cueStyle,
      handGesture: DEFAULT_LOADOUT.handGesture,
      bridgeAccessory: DEFAULT_LOADOUT.bridgeAccessory,
    };
    this.stage.setCueStyle(this.settings.cueStyle);
    this.stage.setHandGesture(this.settings.handGesture);
    this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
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

    const initialJoinCode = (params.get('room') ?? '').trim().toUpperCase().slice(0, 5);
    this.hud = new Hud(
      uiRoot,
      {
        onSelectVariant: (variant, playerCount) => {
          this.setActiveVariant(variant, playerCount);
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
        onLogout: () => {
          this.sound.playUiTick();
          this.account.logout();
          this.hud.showToast('已切换为游客模式', 1800);
        },
        onSelectCueStyle: (id) => this.selectCueStyle(id),
        onSelectHandGesture: (id) => this.selectHandGesture(id),
        onSelectBridgeAccessory: (id) => this.selectBridgeAccessory(id),
        onCycleCueStyle: () => this.cycleCueStyle(),
        onOpenArmory: () => this.syncHud(),
        onFetchLeaderboard: (scope: LeaderboardScope) => this.account.fetchLeaderboard(scope),
        onStartAi: (name, bestOf, diff, variant, playerCount) =>
          this.startLocal('ai', name, bestOf, diff, 'standard', variant, playerCount),
        onStartPractice: (name, drill, variant, playerCount) =>
          this.startLocal('practice', name, 1, 'club', drill, variant, playerCount),
        onCreateOnline: (name, bestOf, variant, playerCount) =>
          this.startOnline({ kind: 'create', name, bestOf, variant, playerCount }),
        onJoinOnline: (name, code) => this.startOnline({ kind: 'join', name, code }),
        onRejoinOnline: () => {
          const saved = loadSavedOnlineSeat();
          if (saved) this.startOnline({ kind: 'rejoin', code: saved.code, token: saved.token, name: saved.name });
        },
        onLeaveToMenu: () => this.returnToMenu(),
        onSetStance: (stance) => this.setStance(stance),
        onTriggerEmote: (emote) => {
          this.triggerEmote(emote);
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
          this.lastShot = null;
          this.localMatchSeq += 1;
          this.session?.rerack?.(drill);
        },
        onDecide: (choice) => this.handleFoulChoice(choice),
        onConcede: () => {
          this.paused = false;
          this.syncHud();
          this.session?.concede();
        },
        onNextFrame: () => {
          if (this.mode === 'ai' && this.phase.kind === 'frameOver' && this.phase.matchWinner >= 0) {
            this.localMatchSeq += 1;
            this.recordedLocalFrames.clear();
          }
          this.lastMatchSummary = null;
          this.session?.next();
        },
        onUpdateSettings: (patch) => this.updateSettings(patch),
        onCycleRestPreference: () => this.cycleRestPreference(),
        onCycleBridgeAccessory: () => this.cycleBridgeAccessory(),
        onToggleSightFocus: () => this.toggleSightFocus(),
        onToggleFineAim: () => this.toggleFineAim(),
        onFeather: () => this.triggerFeather(),
        onTogglePause: () => {
          if (this.screen === 'table') {
            this.paused = !this.paused;
            this.syncHud();
          }
        },
      },
      initialJoinCode,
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
    const user = this.account.getUser();
    const unlocks = this.account.getUnlocks();
    return {
      frames: this.frames,
      screen: this.screen,
      mode: this.mode,
      variant: this.variant,
      playerCount: this.playerCount,
      roomCode: this.roomCode,
      seat: this.seat,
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
      user: user?.username ?? null,
      rating: user?.stats.rating ?? null,
      cueStyle: this.settings.cueStyle,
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
      cameraMode: this.cameraRig.mode,
      cameraFov: this.cameraRig.getFov(),
      visibleAvatars: this.stage.avatars.getVisibleCount(),
      avatarActivities: Object.fromEntries(this.lastResolvedAvatars.map((r) => [r.seat, r.activity])),
      avatarFades: this.lastAvatarFades.slice(),
      activeEmotes: this.lastResolvedAvatars
        .filter((r) => r.activeEmote !== null && (r.seat === this.seat || !this.settings.muteOpponentEmotes))
        .map((r) => ({ seat: r.seat, emote: r.activeEmote!.emote })),
      muteOpponentEmotes: this.settings.muteOpponentEmotes,
      featherActive: this.feather.active,
      chalk: this.myChalkLevel(),
      chalkActive: this.chalkMotion.active,
      chalkStage: this.chalkMotion.stage,
      chalkSafeOffset: Number(chalkMiscueOffset(this.myChalkLevel(), this.currentSpec().table.ballM).toFixed(4)),
      autoChalk: this.settings.autoChalk,
      viewport: this.viewport.tier,
      touchCapable: this.viewport.touchCapable,
      fineAim: this.fineAim,
      aspect: Number(this.stage.camera.aspect.toFixed(3)),
      fov: Number(this.cameraRig.getFov().toFixed(1)),
      drawCalls: this.engine.drawCalls,
      triangles: this.engine.triangles,
    };
  }

  /** Programmatic strike trigger used by automated tests or accessibility shortcuts. */
  fireCurrentAim(speedOverride?: number): boolean {
    if (this.phase.kind !== 'aim' || !this.game) return false;
    const speed = speedOverride ?? Math.max(MIN_CUE_SPEED + 0.1, this.aim.power);
    this.executeShot(speed);
    return true;
  }

  triggerEmote(emote: EmoteId): boolean {
    if (
      this.screen !== 'table' ||
      this.mode === 'practice' ||
      !this.game ||
      !this.session ||
      this.paused ||
      this.hud.isHubOpen() ||
      this.phase.kind === 'frameOver' ||
      this.phase.kind === 'decide' ||
      !isEmoteId(emote)
    ) {
      return false;
    }
    const now = performance.now();
    if (now < this.localEmoteCooldownUntil) return false;
    this.localEmoteCooldownUntil = now + EMOTE_COOLDOWN_MS;
    this.scheduleEmoteCooldownSync();
    this.sound.playUiTick();
    this.session.sendEmote(emote);
    this.syncHud();
    return true;
  }

  debugTriggerSeatEmote(seat: number, emote: EmoteId): boolean {
    if (
      this.screen !== 'table' ||
      this.mode === 'practice' ||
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

  triggerChalk(): boolean {
    if (this.paused || this.screen !== 'table' || this.hud.isHubOpen() || !this.game || this.game.phase === 'over') {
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
    this.feather.stop();
    this.sound.unlock();
    if (!this.chalkMotion.start()) return false;
    this.chalkDustAccum = 0;
    this.syncHud();
    return true;
  }

  private myChalkLevel(): number {
    if (this.optimisticChalk !== null) return this.optimisticChalk;
    if (!this.game) return CHALK_INITIAL;
    const raw = this.game.chalk[this.seat];
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : CHALK_INITIAL;
  }

  private canChalkInCurrentPhase(): boolean {
    if (!this.game || this.game.phase === 'over') return false;
    return (
      (this.phase.kind === 'aim' &&
        !this.phase.drawing &&
        (this.phase.stance === 'down' || this.phase.stance === 'walk')) ||
      (this.phase.kind === 'wait' && this.phase.stance === 'walk')
    );
  }

  private commitChalk(delta: number): void {
    if (!this.session || !(delta > 0)) return;
    this.optimisticChalk = applyChalk(this.myChalkLevel(), delta);
    this.session.chalk(delta);
  }

  private scrubChalk(impulse: number): void {
    if (this.paused || this.screen !== 'table' || this.hud.isHubOpen() || !this.game || this.game.phase === 'over') {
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
    if (this.settings.autoChalk && this.game && this.game.phase !== 'over' && this.myChalkLevel() < threshold) {
      this.commitChalk(1);
    }
  }

  private currentSpec(): VariantSpec {
    return getVariant(this.variant);
  }

  private currentInHandZone(): InHandZone {
    const spec = this.currentSpec();
    return this.game?.inHandZone ?? (spec.table.marking === 'baulkD' ? 'd' : 'kitchen');
  }

  private setActiveVariant(variant: GameVariant, playerCount?: number): void {
    const spec = getVariant(variant);
    const count =
      playerCount !== undefined && spec.supportedPlayers.includes(playerCount)
        ? playerCount
        : spec.defaultPlayers;
    const changed = variant !== this.variant;
    this.variant = variant;
    this.playerCount = count;
    if (changed) {
      this.world = World.forVariant(variant);
      this.bedPlane.constant = -spec.table.ballR;
      this.stage.setVariant(variant);
      this.cameraRig.setTableSpec(spec.table);
    }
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
    this.stage.cue.setChalkLevel(CHALK_INITIAL);
    this.stage.setHandGesture(this.settings.handGesture);
    this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
    this.stage.bridgeHand.hide();
    this.stage.avatars.hideAll();
    this.stage.effects.setPlacement(false, 0, 0, true);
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

  private activeFirstPersonSeat(): number {
    return this.phase.kind === 'stroke' && this.phase.replay ? this.phase.seat : this.seat;
  }

  private syncAvatarPool(): void {
    if (this.screen !== 'table' || this.mode === 'practice') {
      this.stage.avatars.hideAll();
      return;
    }
    this.stage.avatars.syncPlayers(this.players, this.activeFirstPersonSeat());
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
      this.localEmoteCooldownUntil = Math.max(this.localEmoteCooldownUntil, performance.now() + EMOTE_COOLDOWN_MS);
      this.scheduleEmoteCooldownSync();
      this.hud.showToast(`已发送表情：${def.labelZh}`, 1600);
      this.syncHud();
      return;
    }
    if (!this.settings.muteOpponentEmotes) {
      this.sound.playUiTick();
      if (!this.isSeatHeadOnScreen(ev.seat)) {
        const name = this.players[ev.seat]?.name || `Player ${ev.seat + 1}`;
        this.hud.showToast(`${name}：${def.labelZh}`, 1800);
      }
    }
  }

  private resetTransientState(): void {
    this.phase = { kind: 'wait', stance: 'broadcast', aiThinking: false };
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
    this.rivalPoseFresh = 0;
    this.presenceSeq = 0;
    this.localEmoteCooldownUntil = 0;
    if (this.emoteCooldownTimer !== null) {
      clearTimeout(this.emoteCooldownTimer);
      this.emoteCooldownTimer = null;
    }
    this.resetAvatars(this.playerCount);
    this.placedCue = null;
    this.hoveredBall = -1;
    this.fineAim = false;
    this.lastPlaceShadowKey = '';
    this.spaceCharging = false;
    this.applyGestureActions(this.gestures.reset());
    this.cameraRig.setSightFocus(false);
    this.stage.setHandGesture(this.settings.handGesture);
    this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
    this.stage.bridgeHand.hide();
    this.stage.avatars.hideAll();
    this.stage.rivalTag.visible = false;
    this.stage.rivalCue.hide();
    this.sound.updateRoll(0);
  }

  private handleAccountChange(): void {
    const user = this.account.getUser();
    const nextLoadout = user ? sanitizeLoadout(user) : DEFAULT_LOADOUT;
    const changed =
      this.settings.cueStyle !== nextLoadout.cueStyle ||
      this.settings.handGesture !== nextLoadout.handGesture ||
      this.settings.bridgeAccessory !== nextLoadout.bridgeAccessory;
    if (changed) {
      this.settings = {
        ...this.settings,
        cueStyle: nextLoadout.cueStyle,
        handGesture: nextLoadout.handGesture,
        bridgeAccessory: nextLoadout.bridgeAccessory,
      };
      saveSettings(this.settings);
    }
    this.applyLoadoutToStage();
    this.session?.sendLoadout?.(this.settings.cueStyle);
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
    if (this.phase.kind !== 'stroke' || this.phase.seat === this.seat) {
      this.stage.setHandGesture(this.settings.handGesture);
      this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
    }
    this.engine.markShadowsDirty();
  }

  private startLocal(
    mode: 'practice' | 'ai',
    playerName: string,
    bestOf: number,
    difficulty: AiDifficulty,
    drill: PracticeDrill,
    variant: GameVariant = this.variant,
    playerCount: number = this.playerCount,
  ): void {
    this.sound.unlock();
    this.sound.playUiTick();
    this.disposeSession();
    this.resetTransientState();
    this.setActiveVariant(variant, playerCount);
    this.mode = mode;
    this.aiDifficulty = difficulty;
    this.localSessionSeq += 1;
    this.localSessionId = `local-${Date.now().toString(36)}-${this.localSessionSeq}`;
    this.localMatchSeq = 1;
    this.localPotStreak = 0;
    this.localFrameFouls = 0;
    this.recordedLocalFrames.clear();
    this.recordedLocalMatches.clear();
    this.lastMatchSummary = null;
    this.lastShot = null;
    this.paused = false;
    const activeName = this.account.getUser()?.username ?? playerName;
    this.session = new LocalSession(
      mode,
      activeName,
      bestOf,
      difficulty,
      drill,
      this.sessionCallbacks(),
      { variant: this.variant, playerCount: this.playerCount, localCueStyle: this.settings.cueStyle },
    );
  }

  private startOnline(action: OnlineConnectAction): void {
    this.sound.unlock();
    this.sound.playUiTick();
    this.disposeSession();
    this.resetTransientState();
    if (action.kind === 'create' && action.variant) {
      this.setActiveVariant(action.variant, action.playerCount);
    }
    this.mode = 'online';
    this.lastMatchSummary = null;
    this.lastShot = null;
    this.paused = false;
    const activeUser = this.account.getUser();
    const resolvedAction: OnlineConnectAction =
      action.kind === 'rejoin'
        ? action
        : {
            ...action,
            name: activeUser ? activeUser.username : action.name,
            cueStyle: action.cueStyle ?? this.settings.cueStyle,
          };
    this.session = new OnlineSession(resolvedAction, this.sessionCallbacks());
  }

  private returnToMenu(): void {
    this.sound.playUiTick();
    if (this.mode === 'online') clearSavedOnlineSeat();
    this.disposeSession();
    this.resetTransientState();
    this.screen = 'menu';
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
    this.session?.dispose();
    this.session = null;
  }

  private pickRivalName(players: readonly PlayerInfo[], mySeat: number): string | null {
    if (this.game && this.game.turn !== mySeat && players[this.game.turn]?.name) {
      return players[this.game.turn].name;
    }
    for (let i = 0; i < players.length; i++) {
      if (i !== mySeat && players[i]?.name) return players[i].name;
    }
    return null;
  }

  private sessionCallbacks() {
    return {
      onRoom: (room: RoomSnapshot) => {
        this.setActiveVariant(room.variant, room.playerCount);
        this.roomCode = room.code;
        this.seat = room.seat;
        this.bestOf = room.bestOf;
        this.players = room.players;
        this.resetAvatars(room.playerCount);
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
        this.syncAvatarPool();
        this.updateWallScoreboard();
        this.syncHud();
      },
      onFrame: (state: GameState) => {
        this.setActiveVariant(state.variant, state.playerCount);
        this.screen = 'table';
        this.rivalPose = null;
        this.clearAllStrokeOverrides();
        this.avatarMotion.clearAllBuffers();
        this.avatarMotion.clearAllEmotes();
        this.seatHasNativePresence.clear();
        this.idleAimSeconds = 0;
        this.lastAimTrackKey = '';
        this.localPotStreak = 0;
        this.localFrameFouls = 0;
        this.lastMatchSummary = null;
        this.syncAvatarPool();
        this.applyAuthoritativeState(state, true);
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
      onShot: (seat: number, cmd: ShotCmd, result: ShotResult) => {
        if (this.phase.kind === 'stroke' && !this.phase.replay) {
          this.game = this.phase.result.state;
        }
        const pre = this.game ? cloneStateShallow(this.game) : result.state;
        this.lastShot = { preState: pre, seat, cmd, result };
        this.beginStrokePlayback(pre, seat, cmd, result, false);
      },
      onUpdate: (state: GameState, calls: Call[]) => {
        const prevFrameNo = this.game?.frameNo ?? state.frameNo;
        this.applyAuthoritativeState(state, false);
        this.announceCalls(calls, state);
        if (state.phase === 'over') {
          const matchWinner = this.computeMatchWinner(state, this.currentSpec());
          if (this.mode === 'online') {
            void this.syncOnlineProfileAfterEvent(true, matchWinner >= 0);
          } else if (this.mode === 'ai' && this.account.isLoggedIn()) {
            this.recordLocalFrameAndMatch(prevFrameNo, state, matchWinner, {
              conceded: true,
              bigGold: false,
            });
          }
        }
      },
      onPose: (pose: Pose, seat?: number) => {
        this.rivalPose = pose;
        this.rivalPoseFresh = 3.0;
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
      onChalk: (seat: number, chalk: number) => {
        if (this.game && seat >= 0 && seat < this.game.chalk.length) {
          const next = this.game.chalk.slice();
          next[seat] = chalk;
          this.game = { ...this.game, chalk: next };
        }
        if (this.phase.kind === 'stroke' && !this.phase.replay && seat >= 0 && seat < this.phase.result.state.chalk.length) {
          this.phase.result.state.chalk[seat] = chalk;
        }
        this.stage.avatars.setSeatChalkLevel(seat, chalk);
        if (seat === this.seat) {
          this.optimisticChalk = null;
          if (this.phase.kind !== 'stroke' || (this.phase.seat === this.seat && !this.phase.replay)) {
            this.stage.cue.setChalkLevel(this.myChalkLevel());
          }
        }
        this.syncHud();
      },
      onReject: (state: GameState | null) => {
        this.hud.showToast('当前指令被裁判拒绝，已同步最新球台');
        if (state) this.applyAuthoritativeState(state, false);
      },
      onError: (code: RoomError | 'disconnected') => {
        this.hud.showToast(ERROR_TEXT_ZH[code] ?? '网络错误', 3200);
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
    const need = Math.floor(this.bestOf / 2) + 1;
    for (let i = 0; i < state.playerCount; i++) {
      if ((state.frames[i] ?? 0) >= need) return i;
    }
    return -1;
  }

  private applyAuthoritativeState(state: GameState, resetCamera: boolean): void {
    if (state.variant !== this.variant || state.playerCount !== this.playerCount) {
      this.setActiveVariant(state.variant, state.playerCount);
    }
    const spec = this.currentSpec();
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
    this.stage.cue.setChalkLevel(this.myChalkLevel());
    this.stage.setHandGesture(this.settings.handGesture);
    this.stage.bridgeHand.setAccessory(this.settings.bridgeAccessory);
    this.stage.bridgeHand.hide();
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.clearHighlights();
    this.sound.updateRoll(0);
    this.updateWallScoreboard();
    this.engine.markShadowsDirty();

    if (state.phase === 'over') {
      this.chalkMotion.stopImmediate();
      this.chalkDustAccum = 0;
      const matchWinner = this.computeMatchWinner(state, spec);
      this.phase = { kind: 'frameOver', winner: state.winner, matchWinner };
      this.cameraRig.mode = 'menu';
      this.syncAvatarPool();
      this.syncHud();
      return;
    }

    const isMyTurn = state.turn === this.seat;
    if (!isMyTurn) {
      if (this.players[state.turn]?.name) {
        this.stage.setRivalName(this.players[state.turn].name);
      }
      const cueX = state.on[CUE] ? state.xz[0] : spec.table.lineX;
      const cueZ = state.on[CUE] ? state.xz[1] : 0;
      this.phase = { kind: 'wait', stance: 'broadcast', aiThinking: this.mode === 'ai' };
      if (resetCamera) {
        this.cameraRig.standBehind(cueX, cueZ, 0);
      }
      this.cameraRig.setBroadcastTarget(cueX, cueZ, 1, 0, false);
      this.cameraRig.mode = 'broadcast';
      this.syncAvatarPool();
      this.syncHud();
      return;
    }

    if (state.canPutBack && this.mode !== 'practice') {
      this.chalkMotion.stopImmediate();
      this.chalkDustAccum = 0;
      this.phase = { kind: 'decide', canPutBack: state.canPutBack, missed: state.missed };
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
      this.cameraRig.mode = 'place';
      this.syncAvatarPool();
      this.syncHud();
      return;
    }

    this.enterAimPhase(state);
  }

  private enterAimPhase(state: GameState): void {
    const spec = this.currentSpec();
    const [cx, cz] = this.activeCueXZ();
    this.aim.oa = 0;
    this.aim.ob = 0;
    this.aim.nominated = -1;
    this.aim.power =
      state.shotNo === 0
        ? spec.family === 'snooker'
          ? 2.5
          : Math.min(spec.table.maxCueSpeed * 0.72, 5.2)
        : 1.9;
    this.aim.yaw = this.pickSmartInitialYaw(state, cx, cz);
    this.recomputeMinElevation();
    this.aim.el = Math.max(0.04, this.aim.minEl + 0.008);
    this.restPreference = 'auto';
    this.currentBridgePosture = 'open';
    this.currentBridgeRailSide = 0;
    this.currentUsingRest = false;
    this.phase = { kind: 'aim', stance: 'down', drawing: false, pull: 0.02 };
    this.cameraRig.resetDownView();
    this.cameraRig.standBehind(cx, cz, this.aim.yaw);
    this.cameraRig.mode = 'down';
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
    const t = this.currentSpec().table;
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
    this.aim.minEl = minElevation(layout.xz, layout.on, dx, dz, this.aim.oa, this.aim.ob, this.currentSpec().table);
    this.aim.el = THREE.MathUtils.clamp(Math.max(this.aim.el, this.aim.minEl + 0.006), 0.02, MAX_ELEVATION);
    if (Math.abs(this.aim.el - prevEl) > 0.008) this.syncHud();
  }

  private setStance(stance: TableStance): void {
    if (stance === 'overhead') {
      this.cancelChalk();
    }
    if (this.phase.kind === 'aim') {
      const aimStance: Stance = stance === 'broadcast' ? 'down' : stance;
      this.feather.stop();
      if (aimStance !== 'down') this.cameraRig.setSightFocus(false);
      this.phase = { kind: 'aim', stance: aimStance, drawing: false, pull: 0.02 };
      this.spaceCharging = false;
      this.applyGestureActions(this.gestures.reset());
      if (aimStance === 'walk') {
        const [cx, cz] = this.activeCueXZ();
        this.cameraRig.standBehind(cx, cz, this.aim.yaw);
      }
      this.cameraRig.mode = aimStance;
      this.syncHud();
    } else if (this.phase.kind === 'wait') {
      const next: WaitStance =
        stance === 'overhead' ? 'overhead' : stance === 'walk' ? 'walk' : 'broadcast';
      if (next !== 'walk') {
        this.cancelChalk();
      }
      this.phase = { ...this.phase, stance: next };
      this.cameraRig.mode = next;
      this.syncHud();
    } else if (this.phase.kind === 'place') {
      this.cameraRig.mode = stance === 'overhead' ? 'overhead' : 'place';
      this.syncHud();
    } else if (this.phase.kind === 'stroke') {
      if (stance === 'overhead') {
        this.cameraRig.mode = 'overhead';
      } else if (this.strokeFollowStarted && this.strokePreState) {
        const { cmd } = this.phase;
        const cx = this.strokePreState.inHand && cmd.cue ? cmd.cue[0] : this.strokePreState.xz[0];
        const cz = this.strokePreState.inHand && cmd.cue ? cmd.cue[1] : this.strokePreState.xz[1];
        const followSide = this.phase.seat !== this.seat && !this.phase.replay ? 0.72 : 0;
        this.cameraRig.beginShotFollow(cx, cz, cmd.shot.dx, cmd.shot.dz, followSide);
      } else if (this.phase.seat === this.seat || this.phase.replay) {
        this.cameraRig.mode = 'down';
      } else {
        this.cameraRig.mode = stance === 'walk' ? 'walk' : 'broadcast';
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
    if (this.account.isLoggedIn()) {
      void this.account.updateLoadout({ cueStyle: id });
    }
  }

  private selectHandGesture(id: HandGestureId): void {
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
    if (this.account.isLoggedIn()) {
      void this.account.updateLoadout({ handGesture: id });
    }
  }

  private selectBridgeAccessory(id: BridgeAccessoryId): void {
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
    if (this.account.isLoggedIn()) {
      void this.account.updateLoadout({ bridgeAccessory: id });
    }
  }

  private cycleCueStyle(): void {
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
      });
      this.syncHud();
    }
  }

  private async recordLocalEvent(event: ProgressEvent, captureMatchSummary = false): Promise<void> {
    const res = await this.account.recordLocalProgress(event);
    if (!res || res.duplicate) return;
    if (
      this.screen === 'table' &&
      this.phase.kind === 'frameOver' &&
      this.phase.matchWinner >= 0 &&
      (captureMatchSummary || hasNewlyUnlocked(res.newlyUnlocked))
    ) {
      this.lastMatchSummary = mergeMatchSummary(this.lastMatchSummary, {
        ratingDelta: captureMatchSummary ? res.ratingDelta : 0,
        newRating: res.profile.stats.rating,
        newlyUnlocked: res.newlyUnlocked,
      });
      this.syncHud();
    }
  }

  private recordLocalFrameAndMatch(
    frameNo: number,
    state: GameState,
    matchWinner: number,
    options: { conceded: boolean; bigGold: boolean },
  ): void {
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
        cleanFrame: !options.conceded && wonFrame && this.localFrameFouls === 0,
        bigGold: wonFrame && options.bigGold,
      });
    }
    if (matchWinner >= 0 && !this.recordedLocalMatches.has(this.localMatchSeq)) {
      this.recordedLocalMatches.add(this.localMatchSeq);
      const matchRecordId = `${this.localSessionId}:m${this.localMatchSeq}`;
      void this.recordLocalEvent(
        {
          kind: 'match',
          recordId: matchRecordId,
          variant: state.variant,
          mode: 'ai',
          won: matchWinner === this.seat,
          aiDifficulty: this.aiDifficulty,
        },
        true,
      );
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
    this.aim.el = THREE.MathUtils.clamp(this.aim.el + deltaRad, Math.max(0.02, this.aim.minEl + 0.006), MAX_ELEVATION);
    this.syncHud();
  }

  private nudgeAim(deltaRad: number): void {
    if (this.phase.kind !== 'aim') return;
    this.aim.yaw += deltaRad;
    this.recomputeMinElevation();
  }

  private speedFromFrac(frac: number): number {
    const maxSpeed = this.currentSpec().table.maxCueSpeed;
    const f = THREE.MathUtils.clamp(frac, 0, 1);
    return 0.14 + Math.pow(f, 1.35) * (maxSpeed - 0.14);
  }

  private handlePowerPull(frac: number): void {
    if (this.phase.kind !== 'aim') return;
    this.cancelChalk();
    this.sound.unlock();
    this.feather.stop();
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
    this.cancelChalk();
    const maxSpeed = this.currentSpec().table.maxCueSpeed;
    const clampedSpeed = THREE.MathUtils.clamp(speed, MIN_CUE_SPEED + 0.04, maxSpeed);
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
    this.applyGestureActions(this.gestures.reset());
    this.stage.effects.clearHighlights();
    this.maybeAutoChalk(0.99);
    this.session.shoot(cmd);
  }

  private addressBridgeHand(placement: BridgePlacement, liftOffset: number, tension: number): void {
    this.stage.bridgeHand.address(placement, liftOffset, tension, this.currentSpec().table);
    const acc = this.stage.bridgeHand.getAccessory();
    const accCode = acc === 'none' ? 0 : acc === 'cigarette' ? 1 : acc === 'glove' ? 2 : acc === 'watch' ? 3 : 4;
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

  private beginStrokePlayback(preState: GameState, seat: number, cmd: ShotCmd, result: ShotResult, replay: boolean): void {
    if (preState.variant !== this.variant || preState.playerCount !== this.playerCount) {
      this.setActiveVariant(preState.variant, preState.playerCount);
    }
    const spec = getVariant(preState.variant).table;
    const isFirstPersonStroke = seat === this.seat || replay;
    this.strokePreState = preState;
    this.strokeElapsed = 0;
    this.simAccum = 0;
    this.idleAimSeconds = 0;
    this.lastAimTrackKey = '';
    this.feather.stop();
    this.chalkMotion.stopImmediate();
    this.chalkDustAccum = 0;
    this.rivalPose = null;
    this.clearAllStrokeOverrides();
    if (isFirstPersonStroke) {
      this.stage.cue.setChalkLevel(preState.chalk[seat] ?? CHALK_INITIAL);
    } else {
      this.stage.cue.hide();
      this.stage.bridgeHand.hide();
    }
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
      maxCueSpeed: spec.maxCueSpeed,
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

    if (this.cameraRig.mode !== 'overhead') {
      if (isFirstPersonStroke) {
        this.aim.yaw = Math.atan2(cmd.shot.dz, cmd.shot.dx);
        this.aim.el = el;
        this.aim.oa = cmd.shot.oa;
        this.aim.ob = cmd.shot.ob;
        this.cameraRig.endPeek();
        this.cameraRig.mode = 'down';
      } else {
        this.cameraRig.setSightFocus(false);
        this.cameraRig.setBroadcastTarget(cx, cz, cmd.shot.dx, cmd.shot.dz, true);
        if (this.cameraRig.mode !== 'walk') {
          this.cameraRig.mode = 'broadcast';
        }
      }
    }

    this.applyStrokeFrame(cmd, cx, cz, el, this.strokeMotion.step(0));
    this.engine.markShadowsDirty();
    this.syncHud();
  }

  private replayLastShot(): void {
    if (!this.lastShot || this.phase.kind === 'stroke') return;
    this.sound.playUiTick();
    this.beginStrokePlayback(
      this.lastShot.preState,
      this.lastShot.seat,
      this.lastShot.cmd,
      this.lastShot.result,
      true,
    );
  }

  private undoPractice(): void {
    if (this.mode !== 'practice' || this.phase.kind === 'stroke') return;
    if (this.session?.undo?.()) {
      this.lastShot = null;
      this.sound.playUiTick();
      this.hud.showToast('已撤销上一杆');
    }
  }

  private updateSettings(patch: Partial<Settings>): void {
    const { bridgeAccessory, cueStyle, handGesture, ...rest } = patch;
    const qualityChanged = rest.quality !== undefined && rest.quality !== this.settings.quality;
    if (rest.quality !== undefined) {
      this.qualityLocked = true;
      this.settings = { ...this.settings, ...rest, qualityManual: true };
    } else if (Object.keys(rest).length > 0) {
      this.settings = { ...this.settings, ...rest };
    }
    saveSettings(this.settings);

    if (qualityChanged) {
      this.engine.quality = QUALITY[this.settings.quality];
      this.stage.applyQuality();
      this.uiRoot.classList.toggle('low-fx', !this.engine.quality.backdropBlur);
    }
    this.sound.setVolume(this.settings.volume);
    this.sound.setAmbience(this.settings.ambience);

    if (bridgeAccessory !== undefined) {
      this.selectBridgeAccessory(bridgeAccessory);
    }
    if (cueStyle !== undefined) {
      this.selectCueStyle(cueStyle);
    }
    if (handGesture !== undefined) {
      this.selectHandGesture(handGesture);
    }
    this.syncHud();
  }

  private drainPhysicsEvents(): void {
    this.camRight.set(1, 0, 0).applyQuaternion(this.stage.camera.quaternion);
    const camPos = this.stage.camera.position;

    for (let i = this.strokeEventCursor; i < this.world.events.length; i++) {
      const ev = this.world.events[i];
      this.tmpVec.set(ev.x - camPos.x, 0, ev.z - camPos.z);
      const dist = this.tmpVec.length() || 1;
      const pan = this.tmpVec.dot(this.camRight) / dist;
      this.sound.playEvent(ev, pan);
      if (ev.kind === EV_POT) this.stage.effects.flashPocket(ev.b);
    }
    this.strokeEventCursor = this.world.events.length;
  }

  private announceCalls(calls: Call[], state: GameState): void {
    if (calls.length === 0) return;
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
        return;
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
        return;
      }
      if (c.k === 'frame') {
        this.sound.playApplause('century');
        this.hud.showCallout(
          { title: 'FRAME WON', subtitle: `${pName(c.winner)} 赢得本局`, tone: 'win' },
          2800,
        );
        return;
      }
      if (c.k === 'respot') {
        this.hud.showCallout(
          { title: 'RE-SPOTTED BLACK', subtitle: '比分打平 · 争黑球加赛', tone: 'gold' },
          2600,
        );
        return;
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
        return;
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
        return;
      }
      if (c.k === 'putBack') {
        this.hud.showCallout({ title: 'PUT BACK IN', subtitle: '对手要求从原地继续击球', tone: 'gold' }, 2000);
        return;
      }
      if (c.k === 'replaced') {
        this.hud.showCallout({ title: 'BALLS REPLACED', subtitle: '裁判已将球形复位重打', tone: 'gold' }, 2000);
        return;
      }
      if (c.k === 'inHand') {
        const sub =
          c.zone === 'anywhere'
            ? '可在台面任意位置摆放母球'
            : c.zone === 'kitchen'
              ? '请在开球线后摆放母球'
              : '请在 D 区摆放母球';
        this.hud.showCallout({ title: 'BALL IN HAND · 自由球', subtitle: sub, tone: 'gold' }, 2000);
        return;
      }
      if (c.k === 'pot') {
        if (state.variant === 'snooker') {
          if (state.breakPts >= 100 && state.breakPts - c.pts < 100) {
            this.sound.playApplause('century');
            this.hud.showCallout({ title: `CENTURY BREAK · ${state.breakPts}`, subtitle: '单杆破百！', tone: 'win' }, 2800);
          } else if (state.breakPts >= 50 && state.breakPts - c.pts < 50) {
            this.sound.playApplause('polite');
            this.hud.showCallout({ title: `HALF-CENTURY · ${state.breakPts}`, subtitle: '精彩 50+ 单杆！', tone: 'break' }, 2000);
          } else if (state.breakPts >= 25 && state.breakPts % 25 < c.pts) {
            this.sound.playApplause('polite');
            this.hud.showCallout({ title: `BREAK ${state.breakPts}`, subtitle: `进球 +${c.pts}`, tone: 'break' }, 1500);
          }
        } else if (state.breakPts >= 3) {
          this.sound.playApplause('polite');
          this.hud.showCallout({ title: `RUN OF ${state.breakPts}`, subtitle: `连续进球 ${state.breakPts} 颗！`, tone: 'break' }, 1500);
        }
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
    const frames = Array.from({ length: g.playerCount }, (_, i) => g.frames[i] ?? 0);
    const points = Array.from({ length: g.playerCount }, (_, i) => g.scores[i] ?? 0);
    const remaining = pointsRemaining(g);

    let subtitle: string;
    let footerText: string;
    if (spec.family === 'snooker') {
      subtitle = `FRAME ${g.frameNo} · BEST OF ${this.bestOf}`;
      footerText = `BREAK  ${g.breakPts}      REMAINING  ${remaining}`;
    } else if (spec.family === 'eightBall') {
      subtitle = `FRAME ${g.frameNo} · BEST OF ${this.bestOf}`;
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
      title: spec.shortNameEn,
      subtitle,
      signedScores: spec.carryScores,
      footerText,
    });
  }

  private syncHud(): void {
    const saved = loadSavedOnlineSeat();
    const myChalk = this.myChalkLevel();
    const ballM = this.currentSpec().table.ballM;
    this.hud.render({
      screen: this.screen,
      mode: this.mode,
      variant: this.variant,
      playerCount: this.playerCount,
      roomCode: this.roomCode,
      seat: this.seat,
      bestOf: this.bestOf,
      players: this.players,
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
      user: this.account.getUser(),
      unlocks: this.account.getUnlocks(),
      recentUsers: this.account.getRecentUsers(),
      accountOnline: this.account.isOnlineMode(),
      lastMatchSummary: this.lastMatchSummary,
      cuePreviews: this.hud.isArmoryOpen() ? this.stage.ensureCuePreviews() : this.stage.getCuePreviews(),
      emoteCooldownUntil: this.localEmoteCooldownUntil,
    });
    this.syncChalkHud();
  }

  private syncChalkHud(): void {
    const myChalk = this.myChalkLevel();
    const ballM = this.currentSpec().table.ballM;
    const safeOffset = chalkMiscueOffset(myChalk, ballM);
    const chalkActive = this.chalkMotion.active;
    const sweetSpot = this.chalkMotion.sweetSpot;
    const rhythmHit = this.chalkMotion.rhythmHit;
    this.lastChalkHudSyncKey = `${chalkActive ? 1 : 0}|${sweetSpot ? 1 : 0}|${rhythmHit ? 1 : 0}`;
    this.chalkHud.sync({
      screen: this.screen,
      canChalk: this.canChalkInCurrentPhase(),
      chalk: myChalk,
      safeOffset,
      chalkActive,
      sweetSpot,
      rhythmHit,
      autoChalk: this.settings.autoChalk,
      paused: this.paused,
      hubOpen: this.hud.isHubOpen(),
      touchUi: this.viewport.touchCapable || this.viewport.compactHud,
      chalkHex: `#${getCueStyle(this.settings.cueStyle).visual.chalkColor.toString(16).padStart(6, '0')}`,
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
          if (isTouchEvent) this.hoveredBall = -1;
          if (this.phase.kind === 'aim') {
            const isFine = action.fine || this.fineAim;
            const mult = isFine ? 0.14 : 1;
            this.aim.yaw += action.dx * 0.0018 * this.settings.sensitivity * mult;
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
          if (this.phase.kind === 'aim') {
            this.aimAtCursor(action.x, action.y);
          }
          break;
        case 'walk-look':
          if (this.chalkMotion.cancelable) this.cancelChalk();
          this.cameraRig.rotateWalk(
            action.dx * 0.004 * this.settings.sensitivity,
            -action.dy * 0.003 * this.settings.sensitivity,
          );
          break;
        case 'walk-move':
          if (this.chalkMotion.cancelable) this.cancelChalk();
          this.cameraRig.panWalk(action.forward, action.right);
          break;
        case 'tap':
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
        this.applyGestureActions(this.gestures.reset());
      }
    });

    const unlockAudio = (): void => this.sound.unlock();
    window.addEventListener('touchend', unlockAudio, { passive: true });
    window.addEventListener('pointerdown', unlockAudio, { passive: true });

    window.addEventListener('keydown', (ev) => {
      if ((ev.target as HTMLElement | null)?.tagName === 'INPUT') return;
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
        if (this.screen === 'table') {
          this.paused = !this.paused;
          this.syncHud();
        }
        return;
      }

      if (this.paused || this.screen !== 'table' || this.hud.isHubOpen()) return;

      if (code === 'Tab' || code === 'KeyV') {
        ev.preventDefault();
        const isOver = this.cameraRig.mode === 'overhead';
        const isWatchPhase =
          this.phase.kind === 'wait' ||
          (this.phase.kind === 'stroke' && this.phase.seat !== this.seat && !this.phase.replay);
        const fallback: TableStance =
          this.phase.kind === 'aim'
            ? 'down'
            : isWatchPhase
              ? 'broadcast'
              : 'walk';
        this.setStance(isOver ? fallback : 'overhead');
        return;
      }
      if (code === 'Digit1') {
        this.setStance('walk');
        return;
      }
      if (code === 'Digit2') {
        const isWatchPhase =
          this.phase.kind === 'wait' ||
          (this.phase.kind === 'stroke' && this.phase.seat !== this.seat && !this.phase.replay);
        this.setStance(isWatchPhase ? 'broadcast' : 'down');
        return;
      }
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
      if (code === 'KeyR') {
        this.replayLastShot();
        return;
      }
      if (code === 'KeyZ') {
        this.undoPractice();
        return;
      }
      if (code === 'KeyX') {
        this.setSpin(0, 0);
        return;
      }
      if (code === 'KeyF' && !ev.repeat) {
        this.toggleSightFocus();
        return;
      }
      if (code === 'KeyC' && !ev.repeat) {
        this.triggerFeather();
        return;
      }
      if (code === 'KeyT' && !ev.repeat) {
        this.triggerChalk();
        return;
      }
      if (code === 'KeyG' && !ev.repeat && this.phase.kind === 'aim') {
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
      if (code === 'Space') {
        ev.preventDefault();
        if (this.phase.kind === 'aim') {
          if (this.phase.stance === 'walk') {
            this.setStance('down');
          } else if (!this.spaceCharging && !ev.repeat) {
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
      if (ev.code === 'Space' && this.spaceCharging && this.phase.kind === 'aim') {
        this.spaceCharging = false;
        this.executeShot(this.aim.power);
      }
    });

    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

    this.canvas.addEventListener('pointerdown', (ev) => {
      this.sound.unlock();
      if (this.paused || this.screen !== 'table' || this.hud.isHubOpen()) return;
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
      if (this.paused || this.screen !== 'table' || this.hud.isHubOpen()) return;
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
        if (this.screen !== 'table' || this.paused || this.hud.isHubOpen()) return;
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

  private cancelStroke(): void {
    this.feather.stop();
    this.spaceCharging = false;
    this.applyGestureActions(this.gestures.reset());
    if (this.phase.kind === 'aim') {
      this.phase = { ...this.phase, drawing: false, pull: 0.02 };
      this.syncHud();
    }
  }

  private raycastCueZone(clientX: number, clientY: number): { x: number; z: number; valid: boolean } | null {
    if (!this.game) return null;
    const t = this.currentSpec().table;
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
    const ballR = spec.table.ballR;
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
    this.cameraRig.update(dt, cx, cz, this.aim, this.world, this.currentInHandZone());

    this.stepVisuals(dt);
    this.stage.bridgeHand.update(dt);
    this.stage.effects.update(dt);
    this.stage.balls.sync(this.world, rawDt);

    this.engine.render();
    this.frames++;
    requestAnimationFrame(this.tick);
  };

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
    if (this.screen !== 'table' || this.paused || this.hud.isHubOpen()) return;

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

    const shift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    if (this.cameraRig.mode === 'walk') {
      const fwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
      const side = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      this.cameraRig.moveWalk(fwd, side, dt);
    }

    if (this.phase.kind === 'aim') {
      if (this.phase.stance === 'down' || this.phase.stance === 'overhead') {
        const turn = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
        if (turn !== 0) {
          this.aim.yaw += turn * dt * (shift ? 0.14 : 0.72);
          this.recomputeMinElevation();
        }
      }

      const elDelta = (this.keys.has('KeyQ') ? 1 : 0) - (this.keys.has('KeyE') ? 1 : 0);
      if (elDelta !== 0) {
        this.adjustElevation(elDelta * dt * 0.75);
      }

      const spinX = (this.keys.has('KeyL') ? 1 : 0) - (this.keys.has('KeyJ') ? 1 : 0);
      const spinY = (this.keys.has('KeyI') ? 1 : 0) - (this.keys.has('KeyK') ? 1 : 0);
      if (spinX !== 0 || spinY !== 0) {
        this.setSpin(this.aim.oa + spinX * dt * 0.8, this.aim.ob + spinY * dt * 0.8);
      }

      if (this.spaceCharging) {
        const maxSpeed = this.currentSpec().table.maxCueSpeed;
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
    }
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
    const spec = getVariant(preState.variant).table;
    const cx = preState.inHand && cmd.cue ? cmd.cue[0] : preState.xz[0];
    const cz = preState.inHand && cmd.cue ? cmd.cue[1] : preState.xz[1];
    const el = Math.atan2(cmd.shot.es, cmd.shot.ec);

    this.strokeElapsed += dt;
    const frame = this.strokeMotion.step(Math.min(dt, 0.08));
    this.applyStrokeFrame(cmd, cx, cz, el, frame);

    if (frame.impactTriggered) {
      this.strokeImpacted = true;
      const started = startShot(this.world, preState, cmd);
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
      if (this.cameraRig.mode !== 'overhead') {
        const followSide = seat !== this.seat && !replay ? 0.72 : 0;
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
      this.strokeMotion = null;
      this.strokeBridgePlacement = null;
      this.strokeStage = 'done';

      if (replay && this.game) {
        this.applyAuthoritativeState(this.game, false);
        return;
      }

      this.applyAuthoritativeState(result.state, false);
      this.announceCalls(result.calls, result.state);

      const frameEnded = result.state.phase === 'over';
      const matchWinner = frameEnded ? this.computeMatchWinner(result.state, this.currentSpec()) : -1;

      if (this.mode === 'online') {
        if (this.account.isLoggedIn() && (seat === this.seat || frameEnded)) {
          void this.syncOnlineProfileAfterEvent(frameEnded, matchWinner >= 0);
        }
      } else if (this.mode === 'practice' || this.mode === 'ai') {
        const telemetry =
          seat === this.seat
            ? summarizeShotTelemetry(preState.variant, this.seat, preState.breakPts, result.state, result.calls)
            : null;
        if (telemetry) {
          if (telemetry.hadFoul) this.localFrameFouls += 1;
          const nextStreak = telemetry.pots > 0 && !telemetry.hadFoul ? this.localPotStreak + telemetry.pots : 0;
          this.localPotStreak = result.state.turn === this.seat ? nextStreak : 0;
          if (this.account.isLoggedIn()) {
            void this.recordLocalEvent({
              kind: 'shot',
              recordId: `${this.localSessionId}:m${this.localMatchSeq}:f${preState.frameNo}:s${result.state.shotNo}`,
              variant: preState.variant,
              mode: this.mode,
              pots: telemetry.pots,
              snookerBreak: telemetry.snookerBreak,
              potStreak: nextStreak,
              ...(this.mode === 'practice' && telemetry.bigGold ? { bigGold: true } : {}),
            });
          }
        }
        if (this.mode === 'ai' && frameEnded && this.account.isLoggedIn()) {
          this.recordLocalFrameAndMatch(preState.frameNo, result.state, matchWinner, {
            conceded: false,
            bigGold: telemetry?.bigGold ?? false,
          });
        }
        if (this.mode === 'ai' && seat === this.seat) {
          this.session?.triggerAiReaction?.(result.calls, seat);
        }
      }

      this.session?.onShotPlaybackDone?.();
    }
  }

  private stepVisuals(dt: number): void {
    if (this.screen !== 'table' || !this.game) return;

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

    if (chalkActive && chalkFrame) {
      let restPose: CuePose | null = null;
      if (this.phase.kind === 'aim' && (this.phase.stance === 'down' || this.phase.stance === 'walk')) {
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

      const vm = this.stage.cue.addressChalkViewmodel(
        this.stage.camera,
        chalkFrame.blend,
        chalkFrame.cueRoll,
        restPose,
        0.09,
      );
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
        const breath = !this.phase.drawing && !this.feather.active ? Math.sin(this.idleClock * 2.1) * 0.0012 : 0;
        this.stage.cue.address({
          x: cx,
          z: cz,
          dx,
          dz,
          el: this.aim.el,
          oa: this.aim.oa,
          ob: this.aim.ob,
          pull: this.phase.pull + breath,
          lift: 0,
        });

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
          spec: this.currentSpec().table,
          restPreference: this.restPreference,
          previousPosture: {
            posture: this.currentBridgePosture,
            railSide: this.currentBridgeRailSide,
            usingRest: this.currentUsingRest,
          },
        });
        const tension = this.phase.drawing ? THREE.MathUtils.clamp((this.phase.pull - 0.02) / 0.34, 0, 1) : 0;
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

      if (this.mode === 'ai' && !chalkFrozen && !chalkActive && !this.phase.drawing) {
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

      if (this.mode === 'online' && this.session) {
        const [ex, ey, ez] = this.cameraRig.getEyePosition();
        const chVal = chalkActive && chalkFrame ? Number(chalkFrame.rubPhase.toFixed(3)) : undefined;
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
        this.session.sendPresence({
          m: aimActivity,
          x: px,
          z: pz,
          yaw: pYaw,
          ey,
          cx,
          cz,
          dx,
          dz,
          el: this.aim.el,
          oa: this.aim.oa,
          ob: this.aim.ob,
          pull: this.phase.pull,
          ...(chVal !== undefined ? { ch: chVal } : {}),
          ...(this.currentUsingRest ? { rest: true } : {}),
          seq: ++this.presenceSeq,
        });
      }
    } else {
      this.idleAimSeconds = 0;
      if (this.phase.kind !== 'stroke' && !chalkActive) {
        this.stage.cue.hide();
        this.stage.bridgeHand.hide();
      }

      if (this.mode === 'online' && this.session) {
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

        if (this.phase.kind === 'wait') {
          const [ex, ey, ez] = this.cameraRig.getEyePosition();
          const [cx, cz] = this.activeCueXZ();
          const chVal = chalkActive && chalkFrame ? Number(chalkFrame.rubPhase.toFixed(3)) : undefined;
          const waitActivity: AvatarActivity = chalkActive
            ? 'chalking'
            : this.phase.stance === 'walk'
              ? walkMoved
                ? 'walking'
                : 'standing'
              : 'seated';
          const px = this.phase.stance === 'walk' ? ex : walkX;
          const pz = this.phase.stance === 'walk' ? ez : walkZ;
          const pey = this.phase.stance === 'walk' ? ey : this.cameraRig.walkPos.y;
          this.session.sendPresence({
            m: waitActivity,
            x: px,
            z: pz,
            yaw: wrapAngle(this.cameraRig.walkYaw),
            ey: pey,
            cx,
            cz,
            dx: 1,
            dz: 0,
            el: 0.04,
            oa: 0,
            ob: 0,
            pull: 0,
            ...(chVal !== undefined ? { ch: chVal } : {}),
            seq: ++this.presenceSeq,
          });
        } else if (this.phase.kind === 'place') {
          this.session.sendPresence({
            m: 'standing',
            x: walkX,
            z: walkZ,
            yaw: wrapAngle(this.cameraRig.walkYaw),
            ey: this.cameraRig.walkPos.y,
            cx: this.phase.x,
            cz: this.phase.z,
            dx: 1,
            dz: 0,
            el: 0.04,
            oa: 0,
            ob: 0,
            pull: 0,
            seq: ++this.presenceSeq,
          });
        }
      }
    }

    this.stage.rivalCue.hide();
    this.stage.rivalTag.visible = false;
    this.stepAvatars(dt);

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
    if (this.screen !== 'table' || !this.game || this.mode === 'practice') {
      this.stage.avatars.hideAll();
      this.stage.balls.clearCuePreview();
      this.lastResolvedAvatars = [];
      this.lastAvatarFades = [];
      return;
    }

    const nowSec = performance.now() / 1000;
    const tableSpec = this.currentSpec().table;
    const [cueX, cueZ] = this.activeCueXZ();
    const activeSeat = this.phase.kind === 'stroke' ? this.phase.seat : this.game.turn;

    let activeSight: SightlineQuery;
    if (this.phase.kind === 'aim') {
      activeSight = {
        cueX,
        cueZ,
        dirX: Math.cos(this.aim.yaw),
        dirZ: Math.sin(this.aim.yaw),
        active: this.phase.stance === 'down' || this.phase.drawing,
      };
    } else if (this.phase.kind === 'stroke') {
      activeSight = {
        cueX,
        cueZ,
        dirX: this.phase.cmd.shot.dx,
        dirZ: this.phase.cmd.shot.dz,
        active: true,
      };
    } else if (this.phase.kind === 'wait') {
      const prevShooter = this.lastResolvedAvatars.find((r) => r.seat === activeSeat);
      const shooterAiming =
        prevShooter !== undefined &&
        (prevShooter.activity === 'aiming' ||
          prevShooter.activity === 'feathering' ||
          prevShooter.activity === 'stroking');
      activeSight = {
        cueX: shooterAiming ? prevShooter.aimCueX : cueX,
        cueZ: shooterAiming ? prevShooter.aimCueZ : cueZ,
        dirX: shooterAiming ? prevShooter.aimDirX : 1,
        dirZ: shooterAiming ? prevShooter.aimDirZ : 0,
        active: shooterAiming,
      };
    } else {
      activeSight = { cueX, cueZ, dirX: 1, dirZ: 0, active: false };
    }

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

    if (this.phase.kind === 'wait') {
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
      const rawPose = solveAvatarKinematics(
        motion,
        tableSpec,
        strokeBridge,
        this.avatarPropWeights[seatIdx],
        dt,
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
}

function toPointerSample(ev: PointerEvent): PointerSample {
  return {
    pointerId: ev.pointerId,
    pointerType: ev.pointerType,
    button: ev.button,
    clientX: ev.clientX,
    clientY: ev.clientY,
    shiftKey: ev.shiftKey,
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
  };
}
