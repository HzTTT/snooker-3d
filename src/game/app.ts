import * as THREE from 'three';

import {
  BALL_R, BAULK_X, BLACK, CUE, D_RADIUS, NUM_BALLS, PHYS, RED_FIRST, YELLOW, isColour,
} from '../../shared/constants.ts';
import { MAX_ELEVATION, minElevation } from '../../shared/cue.ts';
import { MAX_SHOT_SECONDS, MIN_CUE_SPEED, startShot } from '../../shared/match.ts';
import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import type { PlayerInfo, Pose, RoomError } from '../../shared/protocol.ts';
import { EV_MISCUE, EV_POT, ST_MOVE, World } from '../../shared/physics.ts';
import { ballsOn, defaultCuePlacement, newFrame, pointsRemaining, validCuePlacement } from '../../shared/rules.ts';
import type { Call, FoulReason, GameState } from '../../shared/rules.ts';
import { SoundEngine } from '../audio/sound.ts';
import { Engine, QUALITY } from '../render/engine.ts';
import type { QualityName } from '../render/engine.ts';
import { Stage } from '../render/stage.ts';
import { Hud } from '../ui/hud.ts';
import { CameraRig } from './camera.ts';
import { AimPredictor, isLegalTarget } from './guide.ts';
import {
  LocalSession, OnlineSession, clearSavedOnlineSeat, loadSavedOnlineSeat,
} from './session.ts';
import type { GameSession, RoomSnapshot } from './session.ts';
import { DEFAULT_SETTINGS } from './types.ts';
import type {
  AiDifficulty, AimState, GameMode, PlayPhase, PracticeDrill, ScreenState, Settings, ShotRecord, Stance,
} from './types.ts';

const SETTINGS_KEY = 'snooker_settings_v1';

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
      guideLevel: parsed.guideLevel === 0 || parsed.guideLevel === 1 || parsed.guideLevel === 2 ? parsed.guideLevel : DEFAULT_SETTINGS.guideLevel,
      volume: typeof parsed.volume === 'number' ? THREE.MathUtils.clamp(parsed.volume, 0, 1) : DEFAULT_SETTINGS.volume,
      ambience: typeof parsed.ambience === 'boolean' ? parsed.ambience : DEFAULT_SETTINGS.ambience,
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
  readonly world = new World();
  readonly sound = new SoundEngine();

  private readonly canvas: HTMLCanvasElement;
  private readonly hud: Hud;
  private readonly predictor = new AimPredictor();
  private readonly raycaster = new THREE.Raycaster();
  private readonly bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BALL_R);
  private readonly tmpVec = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();

  private settings: Settings;
  private screen: ScreenState = 'menu';
  private mode: GameMode = 'ai';
  private session: GameSession | null = null;
  private roomCode = '';
  private seat = 0;
  private bestOf = 3;
  private players: PlayerInfo[] = [];
  private game: GameState | null = null;
  private phase: PlayPhase = { kind: 'wait', stance: 'walk', aiThinking: false };
  private paused = false;
  private connection: 'connected' | 'connecting' | 'offline' = 'offline';
  private rttMs = 0;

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
  private guideDirty = true;
  private lastGuideMiscue = false;
  private lastShot: ShotRecord | null = null;

  private simAccum = 0;
  private strokeEventCursor = 0;
  private strokeFollowAnim = 0;
  private strokePreState: GameState | null = null;
  private strokeElapsed = 0;
  private hashMismatches = 0;

  private rivalPose: Pose | null = null;
  private rivalPoseFresh = 0;

  private keys = new Set<string>();
  private spaceCharging = false;
  private spaceDir = 1;
  private pointerMode: 'none' | 'aim' | 'peek' | 'overheadAim' | 'walk' = 'none';
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerLastX = 0;
  private pointerLastY = 0;

  private frames = 0;
  private lastRaf = 0;

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none';
    this.settings = loadSettings();

    const params = new URLSearchParams(location.search);
    const qParam = params.get('q') as QualityName | null;
    if (qParam && qParam in QUALITY) this.settings.quality = qParam;

    this.engine = new Engine(canvas);
    this.engine.quality = QUALITY[this.settings.quality];
    this.stage = new Stage(this.engine);
    this.cameraRig = new CameraRig(this.stage);

    this.sound.setVolume(this.settings.volume);
    this.sound.setAmbience(this.settings.ambience);

    const initialJoinCode = (params.get('room') ?? '').trim().toUpperCase().slice(0, 5);
    this.hud = new Hud(
      uiRoot,
      {
        onStartAi: (name, bestOf, diff) => this.startLocal('ai', name, bestOf, diff, 'standard'),
        onStartPractice: (name, drill) => this.startLocal('practice', name, 1, 'club', drill),
        onCreateOnline: (name, bestOf) => this.startOnline({ kind: 'create', name, bestOf }),
        onJoinOnline: (name, code) => this.startOnline({ kind: 'join', name, code }),
        onRejoinOnline: () => {
          const saved = loadSavedOnlineSeat();
          if (saved) this.startOnline({ kind: 'rejoin', code: saved.code, token: saved.token, name: saved.name });
        },
        onLeaveToMenu: () => this.returnToMenu(),
        onSetStance: (stance) => this.setStance(stance),
        onAutoPlace: () => this.confirmAutoPlace(),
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
          this.session?.rerack?.(drill);
        },
        onDecide: (choice) => this.handleFoulChoice(choice),
        onConcede: () => {
          this.paused = false;
          this.syncHud();
          this.session?.concede();
        },
        onNextFrame: () => this.session?.next(),
        onUpdateSettings: (patch) => this.updateSettings(patch),
        onTogglePause: () => {
          if (this.screen === 'table') {
            this.paused = !this.paused;
            this.syncHud();
          }
        },
      },
      initialJoinCode,
    );

    this.setupShowcaseRack();
    this.bindInputs();
    this.syncHud();
    document.getElementById('boot')?.classList.add('done');

    this.lastRaf = performance.now();
    requestAnimationFrame(this.tick);
  }

  getDiagnostics(): Record<string, unknown> {
    return {
      frames: this.frames,
      screen: this.screen,
      mode: this.mode,
      roomCode: this.roomCode,
      seat: this.seat,
      phase: this.phase.kind,
      scores: this.game?.scores ?? null,
      framesWon: this.game?.frames ?? null,
      turn: this.game?.turn ?? null,
      shotNo: this.game?.shotNo ?? null,
      inHand: this.game?.inHand ?? null,
      breakPts: this.game?.breakPts ?? 0,
      hashMismatches: this.hashMismatches,
      canopyVisible: this.stage.room.canopy.visible,
      worldHash: this.world.hash(),
    };
  }

  /** Programmatic strike trigger used by automated tests or accessibility shortcuts. */
  fireCurrentAim(speedOverride?: number): boolean {
    if (this.phase.kind !== 'aim' || !this.game) return false;
    const speed = speedOverride ?? Math.max(MIN_CUE_SPEED + 0.1, this.aim.power);
    this.executeShot(speed);
    return true;
  }

  private setupShowcaseRack(): void {
    const rack = newFrame(147, 0, [0, 0], 1);
    const [cx, cz] = defaultCuePlacement(rack);
    rack.xz[0] = cx;
    rack.xz[1] = cz;
    rack.on[CUE] = true;
    this.world.setLayout(rack.xz, rack.on);
    this.stage.balls.sync(this.world, 1 / 60);
    this.stage.cue.hide();
    this.stage.rivalCue.hide();
    this.stage.guide.update(null, 0);
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.clearHighlights();
    this.stage.room.scoreboard.draw(null);
    this.cameraRig.mode = 'menu';
  }

  private resetTransientState(): void {
    this.phase = { kind: 'wait', stance: 'walk', aiThinking: false };
    this.strokePreState = null;
    this.strokeElapsed = 0;
    this.strokeFollowAnim = 0;
    this.simAccum = 0;
    this.rivalPose = null;
    this.rivalPoseFresh = 0;
    this.placedCue = null;
    this.spaceCharging = false;
    this.pointerMode = 'none';
    this.stage.rivalTag.visible = false;
    this.stage.rivalCue.hide();
    this.sound.updateRoll(0);
  }

  private startLocal(
    mode: 'practice' | 'ai',
    playerName: string,
    bestOf: number,
    difficulty: AiDifficulty,
    drill: PracticeDrill,
  ): void {
    this.sound.unlock();
    this.sound.playUiTick();
    this.disposeSession();
    this.resetTransientState();
    this.mode = mode;
    this.lastShot = null;
    this.paused = false;
    this.session = new LocalSession(mode, playerName, bestOf, difficulty, drill, this.sessionCallbacks());
  }

  private startOnline(
    action:
      | { kind: 'create'; name: string; bestOf: number }
      | { kind: 'join'; name: string; code: string }
      | { kind: 'rejoin'; code: string; token: string; name?: string },
  ): void {
    this.sound.unlock();
    this.sound.playUiTick();
    this.disposeSession();
    this.resetTransientState();
    this.mode = 'online';
    this.lastShot = null;
    this.paused = false;
    this.session = new OnlineSession(action, this.sessionCallbacks());
  }

  private returnToMenu(): void {
    this.sound.playUiTick();
    if (this.mode === 'online') clearSavedOnlineSeat();
    this.disposeSession();
    this.resetTransientState();
    this.screen = 'menu';
    this.game = null;
    this.paused = false;
    this.lastShot = null;
    this.setupShowcaseRack();
    this.syncHud();
  }

  private disposeSession(): void {
    this.session?.dispose();
    this.session = null;
  }

  private sessionCallbacks() {
    return {
      onRoom: (room: RoomSnapshot) => {
        this.roomCode = room.code;
        this.seat = room.seat;
        this.bestOf = room.bestOf;
        this.players = room.players;
        const rival = room.players[1 - room.seat];
        if (rival?.name) this.stage.setRivalName(rival.name);
        if (!room.state) {
          this.screen = 'lobby';
          this.game = null;
          this.cameraRig.mode = 'menu';
          this.syncHud();
          return;
        }
        this.screen = 'table';
        this.applyAuthoritativeState(room.state, true);
      },
      onPlayers: (players: PlayerInfo[]) => {
        this.players = players;
        const rival = players[1 - this.seat];
        if (rival?.name) this.stage.setRivalName(rival.name);
        this.updateWallScoreboard();
        this.syncHud();
      },
      onFrame: (state: GameState) => {
        this.screen = 'table';
        this.rivalPose = null;
        this.applyAuthoritativeState(state, true);
        this.hud.showCallout({ title: `FRAME ${state.frameNo}`, subtitle: '新局开球', tone: 'gold' }, 1800);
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
        this.applyAuthoritativeState(state, false);
        this.announceCalls(calls, state);
      },
      onPose: (pose: Pose) => {
        this.rivalPose = pose;
        this.rivalPoseFresh = 3.0;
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

  private applyAuthoritativeState(state: GameState, resetCamera: boolean): void {
    this.game = state;
    this.placedCue = null;
    this.world.setLayout(state.xz, state.on);
    this.stage.balls.sync(this.world, 1 / 60);
    this.stage.cue.hide();
    this.stage.rivalCue.hide();
    this.stage.guide.update(null, 0);
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.clearHighlights();
    this.sound.updateRoll(0);
    this.updateWallScoreboard();

    if (state.phase === 'over') {
      const need = Math.floor(this.bestOf / 2) + 1;
      const matchWinner = state.frames[0] >= need ? 0 : state.frames[1] >= need ? 1 : -1;
      this.phase = { kind: 'frameOver', winner: state.winner, matchWinner };
      this.cameraRig.mode = 'menu';
      this.syncHud();
      return;
    }

    const isMyTurn = state.turn === this.seat;
    if (!isMyTurn) {
      this.phase = { kind: 'wait', stance: 'walk', aiThinking: this.mode === 'ai' };
      if (resetCamera) {
        this.cameraRig.standBehind(state.on[CUE] ? state.xz[0] : BAULK_X, state.on[CUE] ? state.xz[1] : 0, 0);
      }
      this.cameraRig.mode = 'walk';
      this.syncHud();
      return;
    }

    if (state.canPutBack && this.mode !== 'practice') {
      this.phase = { kind: 'decide', canPutBack: state.canPutBack, missed: state.missed };
      this.cameraRig.mode = 'overhead';
      this.syncHud();
      return;
    }

    if (state.inHand) {
      const [dx, dz] = defaultCuePlacement(state);
      this.phase = { kind: 'place', x: dx, z: dz, valid: validCuePlacement(state, dx, dz) };
      this.stage.effects.setPlacement(true, dx, dz, true);
      this.cameraRig.mode = 'place';
      this.syncHud();
      return;
    }

    this.enterAimPhase(state);
  }

  private enterAimPhase(state: GameState): void {
    const [cx, cz] = this.activeCueXZ();
    this.aim.oa = 0;
    this.aim.ob = 0;
    this.aim.nominated = -1;
    this.aim.power = state.shotNo === 0 ? 2.5 : 1.9;
    this.aim.yaw = this.pickSmartInitialYaw(state, cx, cz);
    this.recomputeMinElevation();
    this.aim.el = Math.max(0.04, this.aim.minEl + 0.008);
    this.phase = { kind: 'aim', stance: 'down', drawing: false, pull: 0.02 };
    this.cameraRig.resetDownView();
    this.cameraRig.standBehind(cx, cz, this.aim.yaw);
    this.cameraRig.mode = 'down';
    this.guideDirty = true;
    this.syncHud();
  }

  private pickSmartInitialYaw(state: GameState, cx: number, cz: number): number {
    if (state.shotNo === 0) {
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
    if (this.placedCue) return this.placedCue;
    if (this.game && this.game.on[CUE]) return [this.game.xz[0], this.game.xz[1]];
    return [BAULK_X - 0.12, 0.14];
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
    this.aim.minEl = minElevation(layout.xz, layout.on, dx, dz, this.aim.oa, this.aim.ob);
    this.aim.el = THREE.MathUtils.clamp(Math.max(this.aim.el, this.aim.minEl + 0.006), 0.02, MAX_ELEVATION);
    if (Math.abs(this.aim.el - prevEl) > 0.008) this.syncHud();
  }

  private setStance(stance: Stance): void {
    if (this.phase.kind === 'aim') {
      this.phase = { kind: 'aim', stance, drawing: false, pull: 0.02 };
      this.spaceCharging = false;
      this.pointerMode = 'none';
      if (stance === 'walk') {
        const [cx, cz] = this.activeCueXZ();
        this.cameraRig.standBehind(cx, cz, this.aim.yaw);
      }
      this.cameraRig.mode = stance;
      this.syncHud();
    } else if (this.phase.kind === 'wait') {
      const next = stance === 'overhead' ? 'overhead' : 'walk';
      this.phase = { ...this.phase, stance: next };
      this.cameraRig.mode = next;
      this.syncHud();
    } else if (this.phase.kind === 'place') {
      this.cameraRig.mode = stance === 'overhead' ? 'overhead' : 'place';
      this.syncHud();
    } else if (this.phase.kind === 'stroke') {
      this.cameraRig.mode = stance === 'overhead' ? 'overhead' : 'follow';
      this.syncHud();
    }
  }

  private confirmAutoPlace(): void {
    if (this.phase.kind !== 'place' || !this.game) return;
    const [x, z] = defaultCuePlacement(this.game);
    this.commitCuePlacement(x, z);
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
    }
    this.enterAimPhase(this.game);
  }

  private setNominated(ball: number): void {
    if (this.phase.kind !== 'aim' || !this.game) return;
    this.sound.playUiTick();
    this.aim.nominated = this.aim.nominated === ball ? -1 : ball;
    if (this.aim.nominated > 0 && this.game.on[this.aim.nominated]) {
      const [cx, cz] = this.activeCueXZ();
      this.aim.yaw = Math.atan2(this.game.xz[this.aim.nominated * 2 + 1] - cz, this.game.xz[this.aim.nominated * 2] - cx);
      this.recomputeMinElevation();
    }
    this.guideDirty = true;
    this.syncHud();
  }

  private setSpin(oa: number, ob: number): void {
    const mag = Math.hypot(oa, ob);
    if (mag > PHYS.maxOffset) {
      oa = (oa / mag) * PHYS.maxOffset;
      ob = (ob / mag) * PHYS.maxOffset;
    }
    this.aim.oa = oa;
    this.aim.ob = ob;
    this.recomputeMinElevation();
    this.guideDirty = true;
    this.syncHud();
  }

  private adjustElevation(deltaRad: number): void {
    this.aim.el = THREE.MathUtils.clamp(this.aim.el + deltaRad, Math.max(0.02, this.aim.minEl + 0.006), MAX_ELEVATION);
    this.guideDirty = true;
    this.syncHud();
  }

  private nudgeAim(deltaRad: number): void {
    if (this.phase.kind !== 'aim') return;
    this.aim.yaw += deltaRad;
    this.recomputeMinElevation();
    this.guideDirty = true;
  }

  private speedFromFrac(frac: number): number {
    const f = THREE.MathUtils.clamp(frac, 0, 1);
    return 0.14 + Math.pow(f, 1.35) * (PHYS.maxCueSpeed - 0.14);
  }

  private handlePowerPull(frac: number): void {
    if (this.phase.kind !== 'aim') return;
    this.sound.unlock();
    const f = THREE.MathUtils.clamp(frac, 0, 1);
    this.aim.power = this.speedFromFrac(f);
    this.phase = { ...this.phase, drawing: true, pull: 0.02 + f * 0.36 };
    this.guideDirty = true;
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
        const [dx, dz] = defaultCuePlacement(this.game);
        this.phase = { kind: 'place', x: dx, z: dz, valid: validCuePlacement(this.game, dx, dz) };
        this.stage.effects.setPlacement(true, dx, dz, true);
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
    const clampedSpeed = THREE.MathUtils.clamp(speed, MIN_CUE_SPEED + 0.04, PHYS.maxCueSpeed);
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
      nominated: this.aim.nominated,
      cue: this.game.inHand ? this.placedCue : null,
    };
    this.spaceCharging = false;
    this.pointerMode = 'none';
    this.stage.guide.update(null, 0);
    this.stage.effects.clearHighlights();
    this.session.shoot(cmd);
  }

  private beginStrokePlayback(preState: GameState, seat: number, cmd: ShotCmd, result: ShotResult, replay: boolean): void {
    this.strokePreState = preState;
    this.strokeElapsed = 0;
    this.simAccum = 0;
    this.strokeFollowAnim = 0.085;
    this.rivalPose = null;
    this.stage.rivalCue.hide();
    this.stage.guide.update(null, 0);
    this.stage.effects.setPlacement(false, 0, 0, true);
    this.stage.effects.clearHighlights();

    const started = startShot(this.world, preState, cmd);
    if (!started) {
      this.applyAuthoritativeState(result.state, false);
      return;
    }
    this.strokeEventCursor = 0;
    this.drainPhysicsEvents();

    const cx = preState.inHand && cmd.cue ? cmd.cue[0] : preState.xz[0];
    const cz = preState.inHand && cmd.cue ? cmd.cue[1] : preState.xz[1];
    const miscue = this.world.events.some((e) => e.kind === EV_MISCUE);
    this.stage.effects.burstChalk(cx, BALL_R, cz, cmd.shot.dx, cmd.shot.dz, cmd.shot.speed, miscue);

    const el = Math.atan2(cmd.shot.es, cmd.shot.ec);
    this.stage.cue.address({
      x: cx,
      z: cz,
      dx: cmd.shot.dx,
      dz: cmd.shot.dz,
      el,
      oa: cmd.shot.oa,
      ob: cmd.shot.ob,
      pull: 0.08,
    });

    this.phase = { kind: 'stroke', seat, cmd, result, replay };
    this.cameraRig.beginShotFollow(cx, cz, cmd.shot.dx, cmd.shot.dz);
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
    const qualityChanged = patch.quality !== undefined && patch.quality !== this.settings.quality;
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);

    if (qualityChanged) {
      this.engine.quality = QUALITY[this.settings.quality];
      this.stage.applyQuality();
    }
    this.sound.setVolume(this.settings.volume);
    this.sound.setAmbience(this.settings.ambience);
    this.guideDirty = true;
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

    for (const c of calls) {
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
        const title = miss ? `FOUL & A MISS · ${c.pts}` : `FOUL · ${c.pts} POINTS`;
        const extra = [
          FOUL_TEXT_ZH[c.reason],
          free ? '自由球' : '',
          warn ? '警告：连续两次空杆' : '',
        ]
          .filter(Boolean)
          .join(' · ');
        this.hud.showCallout({ title, subtitle: extra, tone: 'foul' }, 2600);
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
      if (c.k === 'pot') {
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
      }
    }
  }

  private updateWallScoreboard(): void {
    if (!this.game) {
      this.stage.room.scoreboard.draw(null);
      return;
    }
    this.stage.room.scoreboard.draw({
      names: [this.players[0]?.name || 'Player 1', this.players[1]?.name || 'Player 2'],
      frames: [this.game.frames[0], this.game.frames[1]],
      points: [this.game.scores[0], this.game.scores[1]],
      turn: this.game.phase === 'over' ? -1 : this.game.turn,
      breakPts: this.game.breakPts,
      frameNo: this.game.frameNo,
      bestOf: this.bestOf,
      remaining: pointsRemaining(this.game),
    });
  }

  private syncHud(): void {
    const saved = loadSavedOnlineSeat();
    this.hud.render({
      screen: this.screen,
      mode: this.mode,
      roomCode: this.roomCode,
      seat: this.seat,
      bestOf: this.bestOf,
      players: this.players,
      game: this.game,
      phase: this.phase,
      cameraMode: this.cameraRig.mode,
      aimEl: this.aim.el,
      aimOa: this.aim.oa,
      aimOb: this.aim.ob,
      aimMiscue: this.lastGuideMiscue,
      nominated: this.aim.nominated,
      power: this.aim.power,
      drawing: this.phase.kind === 'aim' && this.phase.drawing,
      canReplay: this.lastShot !== null && this.phase.kind !== 'stroke',
      canUndo: this.mode === 'practice' && (this.game?.shotNo ?? 0) > 0 && this.phase.kind !== 'stroke',
      paused: this.paused,
      settings: this.settings,
      connection: this.connection,
      rttMs: this.rttMs,
      savedRoomCode: saved?.code ?? null,
      initialJoinCode: '',
    });
  }

  private bindInputs(): void {
    window.addEventListener('resize', () => this.engine.resize());

    window.addEventListener('keydown', (ev) => {
      if ((ev.target as HTMLElement | null)?.tagName === 'INPUT') return;
      this.sound.unlock();
      const code = ev.code;
      this.keys.add(code);

      if (code === 'Escape') {
        if (this.phase.kind === 'aim' && this.phase.drawing) {
          this.cancelStroke();
          return;
        }
        if (this.screen === 'table') {
          this.paused = !this.paused;
          this.syncHud();
        }
        return;
      }

      if (this.paused || this.screen !== 'table') return;

      if (code === 'Tab' || code === 'KeyV') {
        ev.preventDefault();
        const isOver = this.cameraRig.mode === 'overhead';
        this.setStance(isOver ? (this.phase.kind === 'aim' ? 'down' : 'walk') : 'overhead');
        return;
      }
      if (code === 'Digit1') {
        this.setStance('walk');
        return;
      }
      if (code === 'Digit2') {
        this.setStance('down');
        return;
      }
      if (code === 'KeyG') {
        this.updateSettings({ guideLevel: ((this.settings.guideLevel + 1) % 3) as 0 | 1 | 2 });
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
      if (this.paused || this.screen !== 'table') return;

      if (ev.button === 2 && this.phase.kind === 'aim' && this.phase.drawing) {
        this.cancelStroke();
        return;
      }

      if (this.phase.kind === 'place' && ev.button === 0) {
        const hit = this.raycastDZone(ev.clientX, ev.clientY);
        if (hit && hit.valid) {
          this.commitCuePlacement(hit.x, hit.z);
        }
        return;
      }

      this.pointerStartX = ev.clientX;
      this.pointerStartY = ev.clientY;
      this.pointerLastX = ev.clientX;
      this.pointerLastY = ev.clientY;
      this.canvas.setPointerCapture(ev.pointerId);

      if (this.phase.kind === 'aim' && this.phase.stance === 'down') {
        if (ev.button === 2) {
          this.pointerMode = 'peek';
        } else if (ev.button === 0) {
          this.pointerMode = 'aim';
        }
      } else if (this.phase.kind === 'aim' && this.phase.stance === 'overhead') {
        if (ev.button === 0) {
          this.pointerMode = 'overheadAim';
          this.aimAtCursor(ev.clientX, ev.clientY);
        } else {
          this.pointerMode = 'none';
        }
      } else {
        this.pointerMode = 'walk';
      }
    });

    this.canvas.addEventListener('pointermove', (ev) => {
      if (this.paused || this.screen !== 'table') return;

      if (this.phase.kind === 'place') {
        const hit = this.raycastDZone(ev.clientX, ev.clientY);
        if (hit) {
          this.phase = { kind: 'place', x: hit.x, z: hit.z, valid: hit.valid };
          this.stage.effects.setPlacement(true, hit.x, hit.z, hit.valid);
        }
        return;
      }

      if (this.pointerMode === 'none') {
        if (this.phase.kind === 'aim') {
          this.hoveredBall = this.raycastBall(ev.clientX, ev.clientY);
        }
        return;
      }

      const dx = ev.clientX - this.pointerLastX;
      const dy = ev.clientY - this.pointerLastY;
      this.pointerLastX = ev.clientX;
      this.pointerLastY = ev.clientY;

      if (this.pointerMode === 'aim' && this.phase.kind === 'aim') {
        const fine = ev.shiftKey ? 0.14 : 1;
        this.aim.yaw += dx * 0.0018 * this.settings.sensitivity * fine;
        if (!ev.shiftKey) {
          this.cameraRig.adjustDownLift(-dy * 0.0014);
        }
        this.recomputeMinElevation();
        this.guideDirty = true;
      } else if (this.pointerMode === 'peek' && this.phase.kind === 'aim') {
        this.cameraRig.orbitPeek(dx * 0.0045 * this.settings.sensitivity, -dy * 0.0022);
      } else if (this.pointerMode === 'overheadAim' && this.phase.kind === 'aim') {
        this.aimAtCursor(ev.clientX, ev.clientY);
      } else if (this.pointerMode === 'walk') {
        this.cameraRig.rotateWalk(dx * 0.004 * this.settings.sensitivity, -dy * 0.003 * this.settings.sensitivity);
      }
    });

    this.canvas.addEventListener('pointerup', (ev) => {
      if (this.canvas.hasPointerCapture(ev.pointerId)) {
        this.canvas.releasePointerCapture(ev.pointerId);
      }
      const moved = Math.hypot(ev.clientX - this.pointerStartX, ev.clientY - this.pointerStartY);

      if (this.pointerMode === 'peek') {
        this.cameraRig.endPeek();
      } else if (moved < 7 && ev.button === 0 && this.phase.kind === 'aim') {
        const hitBall = this.raycastBall(ev.clientX, ev.clientY);
        if (hitBall === CUE && this.phase.stance === 'walk') {
          this.setStance('down');
        } else if (hitBall > CUE && this.game) {
          if ((this.game.phase === 'reds' && this.game.onColour && isColour(hitBall)) || this.game.freeBall) {
            this.setNominated(hitBall);
          } else {
            const [cx, cz] = this.activeCueXZ();
            this.aim.yaw = Math.atan2(this.game.xz[hitBall * 2 + 1] - cz, this.game.xz[hitBall * 2] - cx);
            this.recomputeMinElevation();
            this.guideDirty = true;
          }
        }
      }
      this.pointerMode = 'none';
    });

    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        if (this.screen !== 'table' || this.paused) return;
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
    this.guideDirty = true;
  }

  private cancelStroke(): void {
    this.spaceCharging = false;
    this.pointerMode = 'none';
    if (this.phase.kind === 'aim') {
      this.phase = { ...this.phase, drawing: false, pull: 0.02 };
      this.syncHud();
    }
  }

  private raycastDZone(clientX: number, clientY: number): { x: number; z: number; valid: boolean } | null {
    if (!this.game) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.stage.camera);
    const hit = this.raycaster.ray.intersectPlane(this.bedPlane, this.tmpVec);
    if (!hit) return null;
    let x = Math.min(BAULK_X, hit.x);
    let z = hit.z;
    const dx = x - BAULK_X;
    const r = Math.hypot(dx, z);
    if (r > D_RADIUS - 0.0005) {
      const scale = (D_RADIUS - 0.0005) / r;
      x = BAULK_X + dx * scale;
      z = z * scale;
    }
    return { x, z, valid: validCuePlacement(this.game, x, z) };
  }

  private raycastBall(clientX: number, clientY: number): number {
    const layout = this.buildLayoutWithCue();
    if (!layout) return -1;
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
    for (let i = 0; i < NUM_BALLS; i++) {
      if (!layout.on[i]) continue;
      center.set(layout.xz[i * 2], BALL_R, layout.xz[i * 2 + 1]);
      const d = ray.distanceSqToPoint(center);
      if (d <= (BALL_R * 1.45) ** 2) {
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
    const rawDt = Math.min(0.4, Math.max(0.001, (now - this.lastRaf) / 1000));
    const dt = Math.min(0.05, rawDt);
    this.lastRaf = now;

    this.stepControls(dt);
    this.stepSimulation(rawDt);
    this.stepVisuals(dt);

    const [cx, cz] = this.activeCueXZ();
    this.cameraRig.update(dt, cx, cz, this.aim, this.world);
    this.stage.effects.update(dt);
    this.stage.balls.sync(this.world, rawDt);

    this.engine.render();
    this.frames++;
    requestAnimationFrame(this.tick);
  };

  private stepControls(dt: number): void {
    if (this.screen !== 'table' || this.paused) return;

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
          this.guideDirty = true;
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
        const rate = 3.2;
        this.aim.power += this.spaceDir * rate * dt;
        if (this.aim.power >= PHYS.maxCueSpeed) {
          this.aim.power = PHYS.maxCueSpeed;
          this.spaceDir = -1;
        } else if (this.aim.power <= 0.25) {
          this.aim.power = 0.25;
          this.spaceDir = 1;
        }
        const frac = this.aim.power / PHYS.maxCueSpeed;
        this.phase = { ...this.phase, drawing: true, pull: 0.02 + frac * 0.36 };
        this.guideDirty = true;
        this.syncHud();
      }
    }
  }

  private stepSimulation(dt: number): void {
    if (this.phase.kind !== 'stroke') return;
    const { cmd, result, replay } = this.phase;

    this.strokeElapsed += dt;
    if (this.strokeFollowAnim > 0) {
      this.strokeFollowAnim = Math.max(0, this.strokeFollowAnim - dt);
      const frac = 1 - this.strokeFollowAnim / 0.085;
      const cx = this.strokePreState?.inHand && cmd.cue ? cmd.cue[0] : (this.strokePreState?.xz[0] ?? 0);
      const cz = this.strokePreState?.inHand && cmd.cue ? cmd.cue[1] : (this.strokePreState?.xz[1] ?? 0);
      const el = Math.atan2(cmd.shot.es, cmd.shot.ec);
      this.stage.cue.address({
        x: cx,
        z: cz,
        dx: cmd.shot.dx,
        dz: cmd.shot.dz,
        el,
        oa: cmd.shot.oa,
        ob: cmd.shot.ob,
        pull: THREE.MathUtils.lerp(0.08, -0.09, frac),
      });
    } else {
      this.stage.cue.hide();
    }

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
    for (let i = 0; i < NUM_BALLS; i++) {
      if (this.world.state[i] === ST_MOVE) {
        totalSpeed += Math.hypot(this.world.vel[i * 3], this.world.vel[i * 3 + 2]);
      }
    }
    this.sound.updateRoll(totalSpeed);

    if (!this.world.moving || this.strokeElapsed > MAX_SHOT_SECONDS + 1) {
      if (this.world.moving) this.world.simulate(MAX_SHOT_SECONDS);
      this.drainPhysicsEvents();
      this.sound.updateRoll(0);

      if (this.world.hash() !== result.hash) {
        this.hashMismatches++;
      }

      if (replay && this.game) {
        this.applyAuthoritativeState(this.game, false);
        return;
      }

      this.applyAuthoritativeState(result.state, false);
      this.announceCalls(result.calls, result.state);
      this.session?.onShotPlaybackDone?.();
    }
  }

  private stepVisuals(dt: number): void {
    if (this.screen !== 'table' || !this.game) return;

    if (this.phase.kind === 'aim') {
      const [cx, cz] = this.activeCueXZ();
      const dx = Math.cos(this.aim.yaw);
      const dz = Math.sin(this.aim.yaw);
      this.stage.cue.address({
        x: cx,
        z: cz,
        dx,
        dz,
        el: this.aim.el,
        oa: this.aim.oa,
        ob: this.aim.ob,
        pull: this.phase.pull,
      });

      const layout = this.buildLayoutWithCue();
      if (layout) {
        const needNom = (this.game.phase === 'reds' && this.game.onColour) || this.game.freeBall;
        const candidates: number[] = [];
        if (needNom) {
          for (let i = this.game.freeBall ? RED_FIRST : YELLOW; i <= BLACK; i++) {
            if (layout.on[i]) candidates.push(i);
          }
        }
        this.stage.effects.setBallHighlights(layout.xz, layout.on, candidates, this.aim.nominated, this.hoveredBall);

        if (this.guideDirty) {
          this.guideDirty = false;
          const prevMiscue = this.lastGuideMiscue;
          if (this.settings.guideLevel > 0) {
            const data = this.predictor.predict(layout.xz, layout.on, {
              dx,
              dz,
              ec: Math.cos(this.aim.el),
              es: Math.sin(this.aim.el),
              oa: this.aim.oa,
              ob: this.aim.ob,
              speed: this.aim.power,
            });
            this.lastGuideMiscue = Boolean(data?.miscue);
            const firstHit = data?.firstHit ?? -1;
            const tone = data?.miscue
              ? 'miscue'
              : firstHit > 0 && !isLegalTarget(this.game, this.aim.nominated, firstHit)
                ? 'warn'
                : 'ok';
            this.stage.guide.update(data, this.settings.guideLevel, tone);
          } else {
            this.lastGuideMiscue = Math.hypot(this.aim.oa, this.aim.ob) > PHYS.maxOffset * 0.92;
            this.stage.guide.update(null, 0);
          }
          if (this.lastGuideMiscue !== prevMiscue) this.syncHud();
        }
      }

      if (this.mode === 'online' && this.session) {
        const [ex, ey, ez] = this.cameraRig.getEyePosition();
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
        });
      }
    } else if (this.phase.kind !== 'stroke') {
      this.stage.cue.hide();
      this.stage.guide.update(null, 0);
    }

    if (this.rivalPose && this.rivalPoseFresh > 0 && this.phase.kind === 'wait') {
      this.rivalPoseFresh = Math.max(0, this.rivalPoseFresh - dt);
      const p = this.rivalPose;
      if (p.m >= 0.5) {
        this.stage.rivalCue.address({
          x: p.cx,
          z: p.cz,
          dx: p.dx,
          dz: p.dz,
          el: p.el,
          oa: p.oa,
          ob: p.ob,
          pull: p.pull,
        });
      } else {
        this.stage.rivalCue.hide();
      }
      this.stage.rivalTag.visible = true;
      this.stage.rivalTag.position.set(p.ex, p.ey + 0.36, p.ez);
    } else {
      this.stage.rivalCue.hide();
      this.stage.rivalTag.visible = false;
    }
  }
}

function cloneStateShallow(s: GameState): GameState {
  return {
    ...s,
    xz: s.xz.slice(),
    on: s.on.slice(),
    scores: [s.scores[0], s.scores[1]],
    frames: [s.frames[0], s.frames[1]],
    snapshot: s.snapshot ? { ...s.snapshot, xz: s.snapshot.xz.slice(), on: s.snapshot.on.slice() } : null,
  };
}
