import { CUE } from '../../../shared/constants.ts';
import type { TableTierId } from '../../../shared/equipment.ts';
import type { HandicapPlan } from '../../../shared/progression.ts';
import type { PlayerInfo, RoomRole } from '../../../shared/protocol.ts';
import type { World } from '../../../shared/physics.ts';
import { ballsOn, defaultCuePlacement, validCuePlacement } from '../../../shared/rules.ts';
import type { GameState } from '../../../shared/rules.ts';
import type { GameVariant, InHandZone, TableSpec, VariantSpec } from '../../../shared/variants.ts';
import type { SoundEngine } from '../../audio/sound.ts';
import type { Engine } from '../../render/engine.ts';
import type { Stage } from '../../render/stage.ts';
import type { BridgePosture, RestPreference } from '../bridge.ts';
import {
  deriveAimYawFromWalk,
  normalizeWatchStance,
  resolveAimEntryStance,
  resolveWatchReturnStance,
  resolveWatchStrokeStanceMode,
} from '../camera.ts';
import type { CameraRig } from '../camera.ts';
import type { ChalkMotion } from '../chalkMotion.ts';
import type { RefereeController } from '../refereeController.ts';
import type { FeatherMotion } from '../stroke.ts';
import type { CanvasGestureController, GestureAction } from '../touchInput.ts';
import type {
  AimState,
  GameMode,
  PlayPhase,
  Settings,
  SpectatorStance,
  Stance,
  TableStance,
  WaitStance,
} from '../types.ts';
import { pickSmartInitialYaw } from './aiming.ts';
import type { ChallengeController } from './challengeController.ts';
import { computeMatchWinner } from './sessionWiring.ts';
import type { StrokePlaybackController } from './strokePlayback.ts';

export interface StateTransitionHost {
  readonly engine: Engine;
  readonly stage: Stage;
  readonly cameraRig: CameraRig;
  readonly sound: SoundEngine;
  readonly feather: FeatherMotion;
  readonly chalkMotion: ChalkMotion;
  readonly referee: RefereeController;
  readonly gestures: CanvasGestureController;
  readonly challenges: ChallengeController;
  readonly strokePlayback: StrokePlaybackController;
  readonly aim: AimState;

  getWorld(): World;
  getSettings(): Settings;
  getVariant(): GameVariant;
  getPlayerCount(): number;
  getActiveTableTier(): TableTierId;
  getMode(): GameMode;
  getRole(): RoomRole;
  getSeat(): number | null;
  getBestOf(): number;
  getActiveHandicapPlan(): HandicapPlan | null;
  getPlayers(): readonly PlayerInfo[];
  getGame(): GameState | null;
  setGame(game: GameState | null): void;
  getPhase(): PlayPhase;
  setPhase(phase: PlayPhase): void;
  getSpectatorStance(): SpectatorStance;
  setSpectatorStance(s: SpectatorStance): void;
  getWaitStance(): WaitStance;
  setWaitStance(s: WaitStance): void;
  getLastPosture(): TableStance;
  setLastPosture(p: TableStance): void;
  setPreOverheadPosture(p: TableStance): void;
  setOptimisticChalk(v: number | null): void;
  setPlacedCue(pos: [number, number] | null): void;
  setChalkDustAccum(v: number): void;
  setIdleAimSeconds(v: number): void;
  setLastAimTrackKey(k: string): void;
  setFineAim(v: boolean): void;
  setLastPlaceShadowKey(k: string): void;
  setRestPreference(p: RestPreference): void;
  setCurrentBridgeState(posture: BridgePosture, railSide: -1 | 0 | 1, usingRest: boolean): void;
  setSpaceCharging(v: boolean): void;

  currentSpec(): VariantSpec;
  currentTableSpec(): TableSpec;
  currentInHandZone(): InHandZone;
  activeCueXZ(): [number, number];
  buildLayoutWithCue(): { xz: number[]; on: boolean[] } | null;
  maxActiveCueSpeed(): number;
  myChalkLevel(): number;
  myTipHealth(): number;
  isWatchingOtherStroke(seat: number, replay: boolean): boolean;
  setActiveVariant(variant: GameVariant, playerCount?: number, tableTier?: TableTierId): void;
  clearAllStrokeOverrides(): void;
  cancelRefereePresentation(): void;
  cancelChalk(): void;
  clearShiftPullState(): void;
  applyGestures(actions: readonly GestureAction[]): void;
  recomputeMinElevation(): void;
  maybeAutoChalk(threshold: number): void;
  updateWallScoreboard(): void;
  syncAvatarPool(): void;
  syncHud(): void;
}

export function enterAimPhase(host: StateTransitionHost, state: GameState, resetCamera = false): void {
  const spec = host.currentSpec();
  const maxSpeed = host.maxActiveCueSpeed();
  const [cx, cz] = host.activeCueXZ();
  const initialYaw = pickSmartInitialYaw(state, cx, cz);
  host.aim.oa = 0;
  host.aim.ob = 0;
  host.aim.nominated = -1;
  host.aim.power =
    state.shotNo === 0
      ? spec.family === 'snooker'
        ? 2.5
        : Math.min(maxSpeed * 0.72, 5.4)
      : 1.9;
  host.aim.yaw = initialYaw;
  host.recomputeMinElevation();
  host.aim.el = Math.max(0.04, host.aim.minEl + 0.008);
  host.setRestPreference('auto');
  host.setCurrentBridgeState('open', 0, false);

  const aimStance = resetCamera ? 'walk' : resolveAimEntryStance(host.getLastPosture());
  host.setLastPosture(aimStance);
  host.setPhase({ kind: 'aim', stance: aimStance, drawing: false, pull: 0.02 });
  host.cameraRig.resetDownView();
  host.cameraRig.seedWalkIfNeeded(cx, cz, initialYaw, resetCamera);
  if (resetCamera || host.cameraRig.mode === 'menu') {
    host.cameraRig.mode = aimStance;
  } else {
    host.cameraRig.transitionTo(aimStance);
  }
  host.maybeAutoChalk(0.72);
  host.syncAvatarPool();
  host.syncHud();
}

export function applyAuthoritativeState(
  host: StateTransitionHost,
  state: GameState,
  resetCamera: boolean,
): void {
  if (state.variant !== host.getVariant() || state.playerCount !== host.getPlayerCount()) {
    host.setActiveVariant(state.variant, state.playerCount, host.getActiveTableTier());
  }
  const spec = host.currentSpec();
  const tableSpec = host.currentTableSpec();
  const settings = host.getSettings();
  const world = host.getWorld();
  host.setGame(state);
  host.setOptimisticChalk(null);
  host.setPlacedCue(null);
  host.feather.stop();
  if (resetCamera) {
    host.chalkMotion.stopImmediate();
    host.setChalkDustAccum(0);
  }
  host.strokePlayback.resetForIdle();
  host.clearAllStrokeOverrides();
  host.setIdleAimSeconds(0);
  host.setLastAimTrackKey('');
  host.cameraRig.setSightFocus(false);
  world.setLayout(state.xz, state.on);
  host.stage.balls.sync(world, 1 / 60);
  host.stage.cue.hide();
  host.stage.rivalCue.hide();
  host.stage.rivalTag.visible = false;
  host.stage.setCueStyle(settings.cueStyle);
  host.stage.setChalkBrand(settings.chalkId);
  host.stage.setRestStyle(settings.restStyle);
  host.stage.cue.setChalkLevel(host.myChalkLevel());
  host.stage.cue.setTipHealth(host.myTipHealth());
  host.stage.setHandGesture(settings.handGesture);
  host.stage.bridgeHand.setAccessory(settings.bridgeAccessory);
  host.stage.bridgeHand.hide();
  host.stage.effects.setPlacement(false, 0, 0, true);
  host.stage.effects.clearHighlights();
  host.challenges.syncExamTargetZone();
  host.sound.updateRoll(0);
  host.updateWallScoreboard();
  host.engine.markShadowsDirty();

  if (state.phase === 'over') {
    if (host.referee.isBusy()) host.cancelRefereePresentation();
    host.stage.balls.clearVisualOverrides();
    host.chalkMotion.stopImmediate();
    host.setChalkDustAccum(0);
    const matchWinner = computeMatchWinner(state, spec, host.getBestOf(), host.getActiveHandicapPlan());
    host.setPhase({ kind: 'frameOver', winner: state.winner, matchWinner });
    host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    host.cameraRig.mode = 'menu';
    host.syncAvatarPool();
    host.syncHud();
    return;
  }

  const players = host.getPlayers();
  if (host.getRole() === 'spectator') {
    if (players[state.turn]?.name) {
      host.stage.setRivalName(players[state.turn].name);
    }
    const nextStance: SpectatorStance = resolveWatchReturnStance(host.getSpectatorStance(), resetCamera, 'spectator');
    host.setSpectatorStance(nextStance);
    host.setPhase({ kind: 'spectate', stance: nextStance });
    const cueX = state.on[CUE] ? state.xz[0] : tableSpec.lineX;
    const cueZ = state.on[CUE] ? state.xz[1] : 0;
    host.cameraRig.seedWalkIfNeeded(cueX, cueZ, 0, resetCamera);
    host.cameraRig.setBroadcastTarget(cueX, cueZ, 1, 0, false);
    if (resetCamera || host.cameraRig.mode === 'menu') {
      host.cameraRig.mode = nextStance;
    } else {
      host.cameraRig.transitionTo(nextStance);
    }
    host.syncAvatarPool();
    host.syncHud();
    return;
  }

  const mode = host.getMode();
  const isMyTurn = state.turn === host.getSeat();
  if (!isMyTurn) {
    if (players[state.turn]?.name) {
      host.stage.setRivalName(players[state.turn].name);
    }
    const cueX = state.on[CUE] ? state.xz[0] : tableSpec.lineX;
    const cueZ = state.on[CUE] ? state.xz[1] : 0;
    const nextStance: WaitStance = resolveWatchReturnStance(host.getWaitStance(), resetCamera, 'player');
    host.setWaitStance(nextStance);
    host.setLastPosture(nextStance);
    host.setPhase({
      kind: 'wait',
      stance: nextStance,
      aiThinking: mode === 'ai' || mode === 'tour',
    });
    host.cameraRig.seedWalkIfNeeded(cueX, cueZ, 0, resetCamera);
    host.cameraRig.setBroadcastTarget(cueX, cueZ, 1, 0, false);
    if (resetCamera || host.cameraRig.mode === 'menu') {
      host.cameraRig.mode = nextStance;
    } else {
      host.cameraRig.transitionTo(nextStance);
    }
    host.syncAvatarPool();
    host.syncHud();
    return;
  }

  if (
    state.canPutBack &&
    mode !== 'practice' &&
    mode !== 'exam' &&
    mode !== 'ghost' &&
    mode !== 'daily'
  ) {
    host.chalkMotion.stopImmediate();
    host.setChalkDustAccum(0);
    host.setPhase({ kind: 'decide', canPutBack: state.canPutBack, missed: state.missed });
    host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    host.cameraRig.mode = 'overhead';
    host.syncAvatarPool();
    host.syncHud();
    return;
  }

  if (state.inHand) {
    host.chalkMotion.stopImmediate();
    host.setChalkDustAccum(0);
    const [dx, dz] = defaultCuePlacement(state);
    const valid = validCuePlacement(state, dx, dz);
    const zone = host.currentInHandZone();
    host.setFineAim(false);
    host.setLastPlaceShadowKey('');
    host.setPhase({ kind: 'place', x: dx, z: dz, valid });
    host.stage.effects.setPlacement(true, dx, dz, valid, zone);
    host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    host.cameraRig.mode = 'place';
    host.syncAvatarPool();
    host.syncHud();
    return;
  }

  enterAimPhase(host, state, resetCamera);
}

export function applyTableStance(host: StateTransitionHost, stance: TableStance): void {
  if (stance === 'overhead') {
    host.cancelChalk();
  }
  const phase = host.getPhase();
  if (phase.kind === 'spectate') {
    const next = normalizeWatchStance(stance);
    if (next === 'overhead' && phase.stance !== 'overhead') {
      host.setPreOverheadPosture(phase.stance);
    }
    host.setSpectatorStance(next);
    host.setPhase({ kind: 'spectate', stance: next });
    host.cameraRig.transitionTo(next);
    host.syncHud();
    return;
  }
  if (phase.kind === 'aim') {
    const prevStance = phase.stance;
    const aimStance: Stance = stance === 'broadcast' ? 'down' : stance;
    host.feather.stop();
    if (aimStance !== 'down') host.cameraRig.setSightFocus(false);
    host.setSpaceCharging(false);
    host.clearShiftPullState();
    host.applyGestures(host.gestures.reset());

    if (aimStance === 'overhead' && prevStance !== 'overhead') {
      host.setPreOverheadPosture(prevStance);
    }

    if (aimStance === 'down' && prevStance !== 'down') {
      if (prevStance === 'walk') {
        const [cx, cz] = host.activeCueXZ();
        const layout = host.buildLayoutWithCue();
        const wp = host.cameraRig.walkPos;
        const game = host.getGame();
        host.aim.yaw = deriveAimYawFromWalk({
          walkPos: [wp.x, wp.y, wp.z],
          walkYaw: host.cameraRig.walkYaw,
          walkPitch: host.cameraRig.walkPitch,
          cueX: cx,
          cueZ: cz,
          spec: host.currentTableSpec(),
          ballsXz: layout?.xz,
          ballsOn: layout?.on,
          legalTargets: game ? ballsOn(game) : undefined,
        });
        host.recomputeMinElevation();
        host.cameraRig.enterDownFromWalk(host.aim.yaw);
      } else {
        host.cameraRig.resetDownView();
        host.cameraRig.transitionTo('down');
      }
    } else if (aimStance === 'walk' && prevStance === 'down') {
      const [cx, cz] = host.activeCueXZ();
      host.cameraRig.exitDownToWalk(cx, cz, host.aim.yaw);
    } else if (aimStance !== prevStance) {
      host.cameraRig.transitionTo(aimStance);
    }

    host.setLastPosture(aimStance);
    host.setPhase({ kind: 'aim', stance: aimStance, drawing: false, pull: 0.02 });
    host.syncHud();
  } else if (phase.kind === 'wait') {
    const next = normalizeWatchStance(stance);
    if (next !== 'walk') {
      host.cancelChalk();
    }
    if (next === 'overhead' && phase.stance !== 'overhead') {
      host.setPreOverheadPosture(phase.stance);
    }
    host.setWaitStance(next);
    host.setLastPosture(next);
    host.setPhase({ ...phase, stance: next });
    host.cameraRig.transitionTo(next);
    host.syncHud();
  } else if (phase.kind === 'place') {
    const nextMode = stance === 'overhead' ? 'overhead' : 'place';
    host.cameraRig.transitionTo(nextMode);
    host.syncHud();
  } else if (phase.kind === 'stroke') {
    const strokeFollowStarted = host.strokePlayback.strokeFollowStarted;
    const strokePreState = host.strokePlayback.strokePreState;
    if (host.isWatchingOtherStroke(phase.seat, phase.replay)) {
      const next = normalizeWatchStance(stance);
      if (host.getRole() === 'spectator') {
        host.setSpectatorStance(next);
      } else {
        host.setWaitStance(next);
      }
      const nextMode = resolveWatchStrokeStanceMode({
        nextStance: next,
        strokeFollowStarted,
        hasStrokePreState: strokePreState !== null,
      });
      if (nextMode === 'follow' && strokePreState) {
        const { cmd } = phase;
        const cx = strokePreState.inHand && cmd.cue ? cmd.cue[0] : strokePreState.xz[0];
        const cz = strokePreState.inHand && cmd.cue ? cmd.cue[1] : strokePreState.xz[1];
        host.cameraRig.beginShotFollow(cx, cz, cmd.shot.dx, cmd.shot.dz, 0.72);
      } else {
        host.cameraRig.transitionTo(nextMode);
      }
      host.syncHud();
      return;
    }
    if (stance === 'overhead') {
      host.cameraRig.transitionTo('overhead');
    } else if (stance === 'broadcast' && strokeFollowStarted && strokePreState) {
      const { cmd } = phase;
      const cx = strokePreState.inHand && cmd.cue ? cmd.cue[0] : strokePreState.xz[0];
      const cz = strokePreState.inHand && cmd.cue ? cmd.cue[1] : strokePreState.xz[1];
      host.cameraRig.beginShotFollow(cx, cz, cmd.shot.dx, cmd.shot.dz, 0);
    } else if (stance === 'walk' || strokeFollowStarted) {
      host.setLastPosture('walk');
      host.setWaitStance('walk');
      host.cameraRig.transitionTo('walk');
    } else {
      host.cameraRig.mode = 'down';
    }
    host.syncHud();
  }
}
