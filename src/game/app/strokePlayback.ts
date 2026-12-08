import * as THREE from 'three';

import { CHALK_INITIAL } from '../../../shared/chalk.ts';
import { CUE, PHYS } from '../../../shared/constants.ts';
import { resolveTableSpec } from '../../../shared/equipment.ts';
import type { CuePhysicsProfile, TableTierId } from '../../../shared/equipment.ts';
import { MAX_SHOT_SECONDS, startShot } from '../../../shared/match.ts';
import type { ShotCmd, ShotResult } from '../../../shared/match.ts';
import { EV_MISCUE, EV_POT, ST_MOVE } from '../../../shared/physics.ts';
import type { World } from '../../../shared/physics.ts';
import { emptyNewlyUnlocked } from '../../../shared/progression.ts';
import type { HandicapPlan } from '../../../shared/progression.ts';
import type { RoomRole } from '../../../shared/protocol.ts';
import type { Call, GameState } from '../../../shared/rules.ts';
import type { ShotTelemetry } from '../../../shared/telemetry.ts';
import type { GameVariant, TableSpec, VariantSpec } from '../../../shared/variants.ts';
import { tableStyleForVariant } from '../../audio/sound.ts';
import type { SoundEngine } from '../../audio/sound.ts';
import type { Engine } from '../../render/engine.ts';
import type { Stage } from '../../render/stage.ts';
import type { Hud } from '../../ui/hud.ts';
import type { AccountManager } from '../account.ts';
import type { AvatarMotionController } from '../avatarMotion.ts';
import { computeBridgePlacement } from '../../../shared/bridge.ts';
import type { BridgePlacement, BridgePosture, RestPreference } from '../../../shared/bridge.ts';
import { resolveWatchStrokeStartMode, shouldStartStrokeFollow } from '../camera.ts';
import type { CameraRig } from '../camera.ts';
import type { ChalkMotion } from '../chalkMotion.ts';
import type { FlukeApologyController } from '../flukeApology.ts';
import type { RefereeController } from '../refereeController.ts';
import { buildPostShotTask } from '../refereeQueue.ts';
import type { GameSession } from '../session.ts';
import { type FeatherMotion, StrokeMotion } from '../stroke.ts';
import type { StrokeFrame, StrokeStage } from '../stroke.ts';
import type {
  AimState,
  GameMode,
  MatchEndSummary,
  MatchTelemetrySummary,
  PlayPhase,
  Settings,
  SpectatorStance,
  TableStance,
  WaitStance,
} from '../types.ts';
import type { ChallengeController } from './challengeController.ts';
import type { DesyncDiagnosticsTracker } from './diagnostics.ts';
import { computeMatchWinner } from './sessionWiring.ts';
import { mergeMatchSummary } from './settings.ts';

export interface StrokePlaybackHost {
  readonly engine: Engine;
  readonly stage: Stage;
  readonly cameraRig: CameraRig;
  readonly sound: SoundEngine;
  readonly hud: Hud;
  readonly account: AccountManager;
  readonly feather: FeatherMotion;
  readonly chalkMotion: ChalkMotion;
  readonly avatarMotion: AvatarMotionController;
  readonly flukeApology: FlukeApologyController;
  readonly referee: RefereeController;
  readonly challenges: ChallengeController;
  readonly desyncTracker: DesyncDiagnosticsTracker;
  readonly aim: AimState;
  readonly camRight: THREE.Vector3;
  readonly tmpVec: THREE.Vector3;

  getWorld(): World;
  getSettings(): Settings;
  getMode(): GameMode;
  getVariant(): GameVariant;
  getPlayerCount(): number;
  getActiveTableTier(): TableTierId;
  getBestOf(): number;
  getActiveHandicapPlan(): HandicapPlan | null;
  getRoomCode(): string;
  getRole(): RoomRole;
  getSeat(): number | null;
  getGame(): GameState | null;
  getPhase(): PlayPhase;
  setPhase(phase: PlayPhase): void;
  getSession(): GameSession | null;
  getSpectatorStance(): SpectatorStance;
  getWaitStance(): WaitStance;
  setWaitStance(stance: WaitStance): void;
  setLastPosture(posture: TableStance): void;
  setRivalPose(pose: null): void;
  setIdleAimSeconds(sec: number): void;
  setLastAimTrackKey(key: string): void;
  setChalkDustAccum(v: number): void;
  isLowChalkHintShown(): boolean;
  setLowChalkHintShown(v: boolean): void;
  getCurrentBridgePosture(): BridgePosture;
  setCurrentBridgePosture(p: BridgePosture): void;
  getCurrentBridgeRailSide(): -1 | 0 | 1;
  setCurrentBridgeRailSide(s: -1 | 0 | 1): void;
  getCurrentUsingRest(): boolean;
  setCurrentUsingRest(v: boolean): void;
  getLastMatchSummary(): MatchEndSummary | null;
  setLastMatchSummary(summary: MatchEndSummary | null): void;

  currentSpec(): VariantSpec;
  currentTableSpec(): TableSpec;
  myChalkLevel(): number;
  myTipHealth(): number;
  isWatchingOtherStroke(seat: number, replay: boolean): boolean;
  setActiveVariant(variant: GameVariant, playerCount?: number, tableTier?: TableTierId): void;
  resolvePhysicsForShot(state: GameState, seat: number): CuePhysicsProfile;
  cancelRefereePresentation(): void;
  clearAllStrokeOverrides(): void;
  addressBridgeHand(placement: BridgePlacement, liftOffset: number, tension: number): void;
  syncAvatarPool(): void;
  applyAuthoritativeState(state: GameState, resetCamera: boolean): void;
  recordShotProgress(preState: GameState, postState: GameState, tel: ShotTelemetry): void;
  announceCalls(calls: Call[], state: GameState): boolean;
  announceShotTagCallout(tel: ShotTelemetry, calls: readonly Call[], callShown: boolean): void;
  buildMatchTelemetrySummary(): MatchTelemetrySummary;
  syncOnlineProfileAfterEvent(frameEnded: boolean, matchEnded: boolean): Promise<void>;
  syncHud(): void;
}

export class StrokePlaybackController {
  simAccum = 0;
  strokeEventCursor = 0;
  strokeMotion: StrokeMotion | null = null;
  strokeBridgePlacement: BridgePlacement | null = null;
  strokeImpacted = false;
  strokeFollowStarted = false;
  strokeStage: StrokeStage = 'done';
  strokeStartPull = 0.02;
  strokeAlreadyDrawn = false;
  strokePreState: GameState | null = null;
  strokePhysics: CuePhysicsProfile | null = null;
  strokeElapsed = 0;
  strokeRestPreference: RestPreference = 'auto';
  readonly lastStrokePotPockets = new Map<number, number>();

  private readonly host: StrokePlaybackHost;

  constructor(host: StrokePlaybackHost) {
    this.host = host;
  }

  resetForIdle(): void {
    this.strokeMotion = null;
    this.strokeBridgePlacement = null;
    this.strokeImpacted = false;
    this.strokeFollowStarted = false;
    this.strokeStage = 'done';
  }

  resetFull(): void {
    this.strokePreState = null;
    this.strokeElapsed = 0;
    this.strokeMotion = null;
    this.strokeBridgePlacement = null;
    this.strokeImpacted = false;
    this.strokeFollowStarted = false;
    this.strokeStage = 'done';
    this.strokeStartPull = 0.02;
    this.strokeAlreadyDrawn = false;
    this.strokeRestPreference = 'auto';
    this.simAccum = 0;
  }

  prepareShotStart(pull: number, drawing: boolean, restPreference: RestPreference): void {
    this.strokeStartPull = pull;
    this.strokeAlreadyDrawn = drawing && pull > 0.035;
    this.strokeRestPreference = restPreference;
  }

  applyStrokeFrame(cmd: ShotCmd, cx: number, cz: number, el: number, frame: StrokeFrame): void {
    const prevStage = this.strokeStage;
    this.strokeStage = frame.stage;
    const phase = this.host.getPhase();
    const mySeat = this.host.getSeat();
    const isFirstPersonStroke = phase.kind !== 'stroke' || phase.seat === mySeat || phase.replay;

    if (!isFirstPersonStroke && phase.kind === 'stroke') {
      this.host.stage.cue.hide();
      this.host.stage.bridgeHand.hide();
      if (frame.cueVisible) {
        this.host.avatarMotion.setStrokeOverride(phase.seat, {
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
          this.host.avatarMotion.resetSeatBuffer(phase.seat);
        }
        this.host.avatarMotion.setStrokeOverride(phase.seat, {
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
      this.host.stage.cue.address({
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
      this.host.stage.cue.hide();
    }

    if (frame.handVisible && this.strokeBridgePlacement) {
      const tension =
        frame.stage === 'deliver'
          ? 1
          : frame.stage === 'backswing'
            ? THREE.MathUtils.clamp((frame.pull - 0.02) / 0.34, 0.2, 0.85)
            : frame.stage === 'followThrough'
              ? 0.65
              : 0;
      this.host.addressBridgeHand(this.strokeBridgePlacement, frame.handLift, tension);
    } else {
      this.host.stage.bridgeHand.hide();
    }
  }

  beginStrokePlayback(
    preState: GameState,
    seat: number,
    cmd: ShotCmd,
    result: ShotResult,
    replay: boolean,
    physicsOverride?: CuePhysicsProfile,
  ): void {
    const activeTier = this.host.getActiveTableTier();
    if (preState.variant !== this.host.getVariant() || preState.playerCount !== this.host.getPlayerCount()) {
      this.host.setActiveVariant(preState.variant, preState.playerCount, activeTier);
    }
    const spec = resolveTableSpec(preState.variant, activeTier);
    const physics = physicsOverride ?? this.host.resolvePhysicsForShot(preState, seat);
    this.strokePhysics = physics;
    const mySeat = this.host.getSeat();
    const settings = this.host.getSettings();
    const isFirstPersonStroke = seat === mySeat || replay;
    this.strokePreState = preState;
    this.strokeElapsed = 0;
    this.simAccum = 0;
    this.host.setIdleAimSeconds(0);
    this.host.setLastAimTrackKey('');
    this.lastStrokePotPockets.clear();
    this.host.cancelRefereePresentation();
    this.host.feather.stop();
    this.host.chalkMotion.stopImmediate();
    this.host.setChalkDustAccum(0);
    this.host.setRivalPose(null);
    this.host.clearAllStrokeOverrides();
    if (isFirstPersonStroke) {
      this.host.stage.cue.setChalkLevel(preState.chalk[seat] ?? CHALK_INITIAL);
      this.host.stage.cue.setTipHealth(this.host.myTipHealth());
    } else {
      this.host.stage.cue.hide();
      this.host.stage.bridgeHand.hide();
    }
    this.host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    this.host.stage.avatars.setSeatChalkLevel(seat, preState.chalk[seat] ?? CHALK_INITIAL);
    this.host.stage.rivalCue.hide();
    this.host.stage.rivalTag.visible = false;
    this.host.stage.effects.setPlacement(false, 0, 0, true);
    this.host.stage.effects.clearHighlights();

    const preXz = preState.xz.slice();
    const preOn = preState.on.slice();
    if (preState.inHand && cmd.cue) {
      preXz[0] = cmd.cue[0];
      preXz[1] = cmd.cue[1];
      preOn[CUE] = true;
    }
    const world = this.host.getWorld();
    world.setLayout(preXz, preOn);
    this.host.stage.balls.sync(world, 1 / 60);

    const cx = preXz[0];
    const cz = preXz[1];
    const el = Math.atan2(cmd.shot.es, cmd.shot.ec);

    const alreadyDrawn = !replay && seat === mySeat && this.strokeAlreadyDrawn;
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
      restPreference: seat === mySeat ? this.strokeRestPreference : 'auto',
      previousPosture: {
        posture: this.host.getCurrentBridgePosture(),
        railSide: this.host.getCurrentBridgeRailSide(),
        usingRest: this.host.getCurrentUsingRest(),
      },
    });
    this.host.setCurrentBridgePosture(this.strokeBridgePlacement.posture);
    this.host.setCurrentBridgeRailSide(this.strokeBridgePlacement.railSide);
    this.host.setCurrentUsingRest(this.strokeBridgePlacement.usingRest);
    if (isFirstPersonStroke) {
      this.host.stage.setHandGesture(seat === mySeat ? settings.handGesture : 'classic-open');
      this.host.stage.bridgeHand.setAccessory(seat === mySeat ? settings.bridgeAccessory : 'none');
    }

    this.host.setPhase({ kind: 'stroke', seat, cmd, result, replay });
    if (replay) {
      this.host.syncAvatarPool();
    }

    if (this.host.isWatchingOtherStroke(seat, replay)) {
      const watchStance =
        this.host.getRole() === 'spectator' ? this.host.getSpectatorStance() : this.host.getWaitStance();
      this.host.cameraRig.setSightFocus(false);
      this.host.cameraRig.setBroadcastTarget(cx, cz, cmd.shot.dx, cmd.shot.dz, true);
      this.host.cameraRig.transitionTo(resolveWatchStrokeStartMode(watchStance));
    } else if (this.host.cameraRig.mode !== 'overhead') {
      this.host.aim.yaw = Math.atan2(cmd.shot.dz, cmd.shot.dx);
      this.host.aim.el = el;
      this.host.aim.oa = cmd.shot.oa;
      this.host.aim.ob = cmd.shot.ob;
      this.host.cameraRig.endPeek();
      this.host.cameraRig.mode = 'down';
    }

    this.applyStrokeFrame(cmd, cx, cz, el, this.strokeMotion.step(0));
    this.host.engine.markShadowsDirty();
    this.host.syncHud();
  }

  drainPhysicsEvents(): void {
    this.host.camRight.set(1, 0, 0).applyQuaternion(this.host.stage.camera.quaternion);
    const camPos = this.host.stage.camera.position;
    const phase = this.host.getPhase();
    const game = this.host.getGame();
    const world = this.host.getWorld();
    const strokeShot = phase.kind === 'stroke' ? phase.cmd.shot : null;
    const strokeSeat = phase.kind === 'stroke' ? phase.seat : null;
    const shooterChalk =
      this.strokePreState && strokeSeat !== null
        ? (this.strokePreState.chalk[strokeSeat] ?? this.host.myChalkLevel())
        : game
          ? (game.chalk[game.turn] ?? this.host.myChalkLevel())
          : this.host.myChalkLevel();
    const tableStyle = tableStyleForVariant(this.strokePreState?.variant ?? this.host.getVariant());
    const shotEl = strokeShot ? Math.atan2(Math.abs(strokeShot.es), Math.abs(strokeShot.ec)) : undefined;

    for (let i = this.strokeEventCursor; i < world.events.length; i++) {
      const ev = world.events[i];
      this.host.tmpVec.set(ev.x - camPos.x, 0, ev.z - camPos.z);
      const dist = this.host.tmpVec.length() || 1;
      const pan = this.host.tmpVec.dot(this.host.camRight) / dist;
      this.host.sound.playEvent(ev, pan, {
        chalkLevel: shooterChalk,
        tableStyle,
        oa: ev.oa ?? strokeShot?.oa,
        ob: ev.ob ?? strokeShot?.ob,
        el: ev.es !== undefined ? Math.asin(Math.min(1, Math.max(0, ev.es))) : shotEl,
      });
      if (ev.kind === EV_POT) {
        this.host.stage.effects.flashPocket(ev.b);
        this.lastStrokePotPockets.set(ev.a, ev.b);
      }
    }
    this.strokeEventCursor = world.events.length;
  }

  stepSimulation(dt: number): void {
    const phase = this.host.getPhase();
    if (phase.kind !== 'stroke') return;
    const { seat, cmd, result, replay } = phase;
    const settings = this.host.getSettings();
    if (!this.strokeMotion || !this.strokePreState) {
      this.host.stage.setHandGesture(settings.handGesture);
      this.host.stage.bridgeHand.setAccessory(settings.bridgeAccessory);
      this.host.stage.bridgeHand.hide();
      this.host.applyAuthoritativeState(result.state, false);
      return;
    }

    const preState = this.strokePreState;
    const world = this.host.getWorld();
    const mySeat = this.host.getSeat();
    const spec = resolveTableSpec(preState.variant, this.host.getActiveTableTier());
    const cx = preState.inHand && cmd.cue ? cmd.cue[0] : preState.xz[0];
    const cz = preState.inHand && cmd.cue ? cmd.cue[1] : preState.xz[1];
    const el = Math.atan2(cmd.shot.es, cmd.shot.ec);

    this.strokeElapsed += dt;
    const frame = this.strokeMotion.step(Math.min(dt, 0.08));
    this.applyStrokeFrame(cmd, cx, cz, el, frame);

    if (frame.impactTriggered) {
      this.strokeImpacted = true;
      const physics = this.strokePhysics ?? this.host.resolvePhysicsForShot(preState, seat);
      const started = startShot(world, preState, cmd, physics);
      if (!started) {
        this.host.stage.setHandGesture(settings.handGesture);
        this.host.stage.bridgeHand.setAccessory(settings.bridgeAccessory);
        this.host.stage.bridgeHand.hide();
        this.host.applyAuthoritativeState(result.state, false);
        return;
      }
      this.simAccum = 0;
      this.strokeEventCursor = 0;
      this.drainPhysicsEvents();
      const miscue = world.events.some((e) => e.kind === EV_MISCUE);
      const impactChalkColor =
        seat === mySeat || replay
          ? this.host.stage.cue.getChalkColor()
          : (this.host.stage.avatars.getSeat(seat)?.cue.getChalkColor() ?? this.host.stage.cue.getChalkColor());
      this.host.stage.effects.burstChalk(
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
      this.host.stage.avatars.setSeatChalkLevel(seat, postChalk);
      if (seat === mySeat || replay) {
        this.host.stage.cue.setChalkLevel(postChalk);
      }
      if (
        miscue &&
        seat === mySeat &&
        !replay &&
        !this.host.isLowChalkHintShown() &&
        (preState.chalk[seat] ?? CHALK_INITIAL) < 0.65
      ) {
        this.host.setLowChalkHintShown(true);
        this.host.hud.showToast('皮头巧粉不足发生滑杆，按 T 擦粉恢复咬合', 3400);
      }
    }

    if (!this.strokeFollowStarted && frame.cameraCanFollow) {
      this.strokeFollowStarted = true;
      this.host.cameraRig.setSightFocus(false);
      const isWatchingOther = this.host.isWatchingOtherStroke(seat, replay);
      const watchStance =
        this.host.getRole() === 'spectator' ? this.host.getSpectatorStance() : this.host.getWaitStance();
      if (!isWatchingOther && !replay && this.host.cameraRig.mode === 'down') {
        this.host.cameraRig.beginShotStandUp(cx, cz, cmd.shot.dx, cmd.shot.dz);
        this.host.setLastPosture('walk');
        this.host.setWaitStance('walk');
        this.host.syncHud();
      } else if (
        shouldStartStrokeFollow({
          currentMode: this.host.cameraRig.mode,
          isWatchingOther,
          watchStance,
          isReplay: replay,
        })
      ) {
        const followSide = isWatchingOther ? 0.72 : 0;
        this.host.cameraRig.beginShotFollow(cx, cz, cmd.shot.dx, cmd.shot.dz, followSide);
        this.host.syncHud();
      }
    }

    if (this.strokeImpacted) {
      this.simAccum += dt;
      const maxStepsPerFrame = 420;
      let ran = 0;
      while (this.simAccum >= PHYS.dt && world.moving && ran < maxStepsPerFrame) {
        world.step();
        this.simAccum -= PHYS.dt;
        ran++;
      }
      this.drainPhysicsEvents();

      let totalSpeed = 0;
      for (let i = 0; i < world.numBalls; i++) {
        if (world.state[i] === ST_MOVE) {
          totalSpeed += Math.hypot(world.vel[i * 3], world.vel[i * 3 + 2]);
        }
      }
      this.host.sound.updateRoll(totalSpeed);
    }

    const isLocalStrokeVisual = seat === mySeat || replay;
    if (world.moving || (isLocalStrokeVisual && (frame.cueVisible || frame.handVisible))) {
      this.host.engine.markShadowsDirty();
    }

    if (
      this.strokeImpacted &&
      ((!world.moving && frame.cameraCanFollow) || this.strokeElapsed > MAX_SHOT_SECONDS + 1.5)
    ) {
      if (world.moving) world.simulate(MAX_SHOT_SECONDS);
      this.drainPhysicsEvents();
      this.host.sound.updateRoll(0);

      const actualHash = world.hash();
      if (actualHash !== result.hash) {
        this.host.desyncTracker.record({
          variant: preState.variant,
          mode: this.host.getMode(),
          roomCode: this.host.getRoomCode() || undefined,
          seat,
          shotNo: preState.shotNo,
          expectedHash: result.hash,
          actualHash,
          seed: preState.seed,
          cmd,
          preState,
        });
      }

      this.host.clearAllStrokeOverrides();
      this.host.stage.setHandGesture(settings.handGesture);
      this.host.stage.bridgeHand.setAccessory(settings.bridgeAccessory);
      this.host.stage.bridgeHand.hide();
      this.host.stage.cue.setChalkLevel(this.host.myChalkLevel());
      this.host.stage.cue.setTipHealth(this.host.myTipHealth());
      this.strokeMotion = null;
      this.strokeBridgePlacement = null;
      this.strokeStage = 'done';

      const curGame = this.host.getGame();
      if (replay && curGame) {
        this.host.applyAuthoritativeState(curGame, false);
        return;
      }

      const tel = result.telemetry;
      if (seat === mySeat) {
        this.host.recordShotProgress(preState, result.state, tel);
      }

      const mode = this.host.getMode();
      if (mode === 'exam' && this.host.challenges.activeExam && !this.host.challenges.activeExam.finished) {
        this.host.challenges.handleExamShotDone(preState, result, tel);
        return;
      }

      if (mode === 'ghost' && this.host.challenges.activeGhost) {
        this.host.challenges.handleGhostShotDone(preState, result, tel);
        return;
      }

      if (mode === 'daily' && this.host.challenges.activeDaily && !this.host.challenges.activeDaily.finished) {
        this.host.challenges.handleDailyShotDone(result, tel);
        return;
      }

      const settledPos = new Float64Array(world.pos);
      const settledState = new Uint8Array(world.state);
      this.host.applyAuthoritativeState(result.state, false);
      if (result.state.phase === 'over') {
        if (this.host.referee.isBusy()) this.host.cancelRefereePresentation();
        this.host.stage.balls.clearVisualOverrides();
      } else {
        const postTask = buildPostShotTask({
          spec: this.host.currentTableSpec(),
          variant: result.state.variant,
          settledPos,
          settledState,
          nextState: result.state,
          calls: result.calls,
          potPocketByBall: this.lastStrokePotPockets,
        });
        if (postTask) this.host.referee.enqueue(postTask);
      }
      const callShown = this.host.announceCalls(result.calls, result.state);
      if (seat === mySeat) {
        this.host.announceShotTagCallout(tel, result.calls, callShown);
      }

      const frameEnded = result.state.phase === 'over';
      const matchWinner = frameEnded
        ? computeMatchWinner(
            result.state,
            this.host.currentSpec(),
            this.host.getBestOf(),
            this.host.getActiveHandicapPlan(),
          )
        : -1;

      this.host.flukeApology.markPlaybackDone();
      this.host.getSession()?.onShotPlaybackDone?.();

      if (mode === 'online') {
        if (this.host.getRole() === 'player') {
          if (matchWinner >= 0) {
            this.host.setLastMatchSummary(
              mergeMatchSummary(this.host.getLastMatchSummary(), {
                ratingDelta: 0,
                newRating: null,
                newlyUnlocked: emptyNewlyUnlocked(),
                telemetry: this.host.buildMatchTelemetrySummary(),
              }),
            );
            this.host.syncHud();
          }
          if (this.host.account.isLoggedIn() && (seat === mySeat || frameEnded)) {
            void this.host.syncOnlineProfileAfterEvent(frameEnded, matchWinner >= 0);
          }
        }
      } else if (mode === 'ai' || mode === 'tour') {
        if (frameEnded) {
          this.host.challenges.finishTourOrAiFrame(preState.frameNo, result.state, matchWinner, false);
        }
        if (seat === mySeat) {
          this.host.getSession()?.triggerAiReaction?.(result.calls, seat);
        }
      }
    }
  }
}
