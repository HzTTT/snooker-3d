import * as THREE from 'three';

import { getEmoteDef } from '../../../shared/avatar.ts';
import type { AvatarActivity, EmoteEvent, EmoteId, SeatPresence } from '../../../shared/avatar.ts';
import { chalkMiscueOffset, chalkWarnOffset } from '../../../shared/chalk.ts';
import { BLACK, CUE, RED_FIRST, YELLOW } from '../../../shared/constants.ts';
import type { SmokeAimTarget } from '../../../shared/disruption.ts';
import type { SetupMode } from '../../../shared/equipment.ts';
import { ST_MOVE, ST_POTTED } from '../../../shared/physics.ts';
import type { World } from '../../../shared/physics.ts';
import type { RoomRole } from '../../../shared/protocol.ts';
import { ballsOn, cloneGameState } from '../../../shared/rules.ts';
import type { GameState } from '../../../shared/rules.ts';
import { buildTableGeometry } from '../../../shared/table.ts';
import type { TableSpec, VariantSpec } from '../../../shared/variants.ts';
import type { SoundEngine } from '../../audio/sound.ts';
import { solveAvatarKinematics } from '../../render/avatarKinematics.ts';
import type { PropSpaceWeights, SkeletonInertializer } from '../../render/avatarKinematics.ts';
import { computeAvatarFade, shouldAvatarCastShadow } from '../../render/avatarMesh.ts';
import type { CuePose } from '../../render/cueMesh.ts';
import type { Engine } from '../../render/engine.ts';
import type { SaccadicGazeController } from '../../render/facialGaze.ts';
import type { FootLockLocomotionSolver } from '../../render/humanoidAnimator.ts';
import { solveRefereeFullBodyIK } from '../../render/refereeKinematics.ts';
import type { RefereePoseInertializer } from '../../render/refereeKinematics.ts';
import type { Stage } from '../../render/stage.ts';
import type { Hud } from '../../ui/hud.ts';
import { wrapAngle } from '../avatarMotion.ts';
import type { AvatarMotionController, ResolvedSeatMotion } from '../avatarMotion.ts';
import { computeBridgePlacement } from '../bridge.ts';
import type { BridgePlacement, BridgePosture, RestPreference } from '../bridge.ts';
import type { CameraRig } from '../camera.ts';
import type { ChalkFrame, ChalkMotion } from '../chalkMotion.ts';
import type { DisruptionController } from '../disruptionController.ts';
import type { FlukeApologyController } from '../flukeApology.ts';
import type { RefereeController, RefereeMotionState, RefereePhase } from '../refereeController.ts';
import { buildPostShotTask, buildReplaceTask, buildRerackTask } from '../refereeQueue.ts';
import type { GameSession } from '../session.ts';
import type { SightlineQuery } from '../smartZones.ts';
import type { FeatherMotion, ShiftPullStroke, StrokeStage } from '../stroke.ts';
import type { AimState, GameMode, PlayPhase, ScreenState, Settings } from '../types.ts';

export interface ScenePresentationHost {
  readonly canvas: HTMLCanvasElement;
  readonly engine: Engine;
  readonly stage: Stage;
  readonly cameraRig: CameraRig;
  readonly sound: SoundEngine;
  readonly hud: Hud;
  readonly raycaster: THREE.Raycaster;
  readonly bedPlane: THREE.Plane;
  readonly tmpVec: THREE.Vector3;
  readonly camRight: THREE.Vector3;
  readonly camUp: THREE.Vector3;
  readonly smokeOriginVec: THREE.Vector3;
  readonly smokeDirVec: THREE.Vector3;
  readonly aim: AimState;
  readonly feather: FeatherMotion;
  readonly chalkMotion: ChalkMotion;
  readonly avatarMotion: AvatarMotionController;
  readonly disruption: DisruptionController;
  readonly flukeApology: FlukeApologyController;
  readonly referee: RefereeController;
  readonly shiftPull: ShiftPullStroke;
  readonly avatarInertializers: readonly SkeletonInertializer[];
  readonly avatarLocomotionSolvers: readonly FootLockLocomotionSolver[];
  readonly avatarGazeControllers: readonly SaccadicGazeController[];
  readonly avatarPropWeights: (PropSpaceWeights | undefined)[];
  readonly lastAvatarActivity: (AvatarActivity | null)[];
  readonly lastAvatarEmote: (EmoteId | null)[];
  readonly refereeInertializer: RefereePoseInertializer;
  readonly refereeLocomotionSolver: FootLockLocomotionSolver;
  readonly refereeGazeController: SaccadicGazeController;

  getWorld(): World;
  getSettings(): Settings;
  getScreen(): ScreenState;
  getMode(): GameMode;
  getRole(): RoomRole;
  getSeat(): number | null;
  getPlayerCount(): number;
  getActiveSetupMode(): SetupMode;
  getGame(): GameState | null;
  getPhase(): PlayPhase;
  getSession(): GameSession | null;
  isPaused(): boolean;
  getIdleClock(): number;
  getHoveredBall(): number;
  isStrokeFollowStarted(): boolean;
  getStrokeStage(): StrokeStage;
  getStrokeBridgePlacement(): BridgePlacement | null;
  isSmokeAimActive(): boolean;
  getSmokeAimPointer(): { x: number; y: number } | null;
  getChalkDustAccum(): number;
  setChalkDustAccum(v: number): void;
  getLastChalkHudSyncKey(): string;
  isDryWarnedThisDraw(): boolean;
  setDryWarnedThisDraw(v: boolean): void;
  getRestPreference(): RestPreference;
  getCurrentBridgePosture(): BridgePosture;
  setCurrentBridgePosture(p: BridgePosture): void;
  getCurrentBridgeRailSide(): -1 | 0 | 1;
  setCurrentBridgeRailSide(s: -1 | 0 | 1): void;
  getCurrentUsingRest(): boolean;
  setCurrentUsingRest(v: boolean): void;
  getIdleAimSeconds(): number;
  setIdleAimSeconds(v: number): void;
  getLastAimTrackKey(): string;
  setLastAimTrackKey(k: string): void;
  getLastAiIdleHurryAt(): number;
  setLastAiIdleHurryAt(ts: number): void;
  nextPresenceSeq(): number;
  getLastLocalWalk(): { x: number; z: number; holdUntil: number };
  setLastLocalWalk(x: number, z: number, holdUntil: number): void;
  getLastPlaceShadowKey(): string;
  setLastPlaceShadowKey(key: string): void;
  getLastCueShadowSig(): number;
  setLastCueShadowSig(sig: number): void;
  getLastResolvedAvatars(): readonly ResolvedSeatMotion[];
  setLastResolvedAvatars(resolved: readonly ResolvedSeatMotion[]): void;
  setLastAvatarFades(fades: number[]): void;
  getLastAvatarShadowState(): { salt: number; at: number };
  setLastAvatarShadowState(salt: number, at: number): void;
  getLastRefereePhase(): RefereePhase | null;
  setLastRefereePhase(phase: RefereePhase | null): void;
  setLastRefereeMotion(motion: RefereeMotionState | null): void;
  setLastRefereeFade(fade: number): void;
  setLastRefereeOverrideCount(count: number): void;
  getLastRefereeShadowState(): { salt: number; at: number };
  setLastRefereeShadowState(salt: number, at: number): void;

  currentSpec(): VariantSpec;
  currentTableSpec(): TableSpec;
  activeCueXZ(): [number, number];
  buildLayoutWithCue(): { xz: number[]; on: boolean[] } | null;
  myChalkLevel(): number;
  myTipHealth(): number;
  isSoloMode(): boolean;
  activeFirstPersonSeat(): number | null;
  isWatchingOtherStroke(seat: number, replay: boolean): boolean;
  canStartSmokeAim(allowAlreadyAiming?: boolean): boolean;
  cancelSmokeAim(silent?: boolean): void;
  commitChalk(delta: number): void;
  addressBridgeHand(placement: BridgePlacement, liftOffset: number, tension: number): void;
  handleEmoteEvent(ev: EmoteEvent): void;
  computeActiveSightline(cueX: number, cueZ: number, activeSeat: number): SightlineQuery;
  collectRefereeObstacles(cameraPos: readonly [number, number, number]): [number, number][];
  computeCueShadowSig(): number;
  syncHud(): void;
  syncChalkHud(): void;
}

export function computeSmokeAimTarget(
  host: ScenePresentationHost,
  clientX?: number,
  clientY?: number,
): SmokeAimTarget {
  const spec = host.currentTableSpec();
  const camMode = host.cameraRig.mode;
  const isFirstPersonCam = camMode === 'walk' || camMode === 'down';
  const seat = host.getSeat();
  if (isFirstPersonCam && host.getRole() === 'player') {
    host.stage.smokeViewmodel.getMouthEmitterWorldPos(host.stage.camera, host.smokeOriginVec);
  } else if (seat !== null && host.stage.avatars.getMouthWorldPosition(seat, host.smokeOriginVec)) {
    host.smokeOriginVec.y = Math.max(0.18, host.smokeOriginVec.y);
  } else {
    host.smokeOriginVec.copy(host.stage.camera.position);
    host.smokeOriginVec.y = Math.max(0.25, host.smokeOriginVec.y - 0.12);
  }

  const rect = host.canvas.getBoundingClientRect();
  let ndcX = 0;
  let ndcY = 0;
  if (typeof clientX === 'number' && typeof clientY === 'number' && rect.width > 1 && rect.height > 1) {
    ndcX = THREE.MathUtils.clamp(((clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    ndcY = THREE.MathUtils.clamp(-((clientY - rect.top) / rect.height) * 2 + 1, -1, 1);
  }
  host.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), host.stage.camera);
  const ray = host.raycaster.ray;
  const hit = ray.intersectPlane(host.bedPlane, host.tmpVec);
  let tx: number;
  let tz: number;
  if (hit && ray.origin.distanceTo(hit) <= 9.0) {
    tx = hit.x;
    tz = hit.z;
  } else {
    tx = host.smokeOriginVec.x + ray.direction.x * 2.2;
    tz = host.smokeOriginVec.z + ray.direction.z * 2.2;
  }

  const maxX = spec.hl + 0.05;
  const maxZ = spec.hw + 0.05;
  tx = THREE.MathUtils.clamp(tx, -maxX, maxX);
  tz = THREE.MathUtils.clamp(tz, -maxZ, maxZ);

  host.smokeDirVec.set(
    tx - host.smokeOriginVec.x,
    0.04 - host.smokeOriginVec.y,
    tz - host.smokeOriginVec.z,
  );
  if (host.smokeDirVec.lengthSq() < 1e-5) {
    host.smokeDirVec.set(Math.cos(host.cameraRig.walkYaw), -0.35, Math.sin(host.cameraRig.walkYaw));
  }
  host.smokeDirVec.normalize();

  return {
    originX: Number(host.smokeOriginVec.x.toFixed(4)),
    originY: Number(host.smokeOriginVec.y.toFixed(4)),
    originZ: Number(host.smokeOriginVec.z.toFixed(4)),
    dirX: Number(host.smokeDirVec.x.toFixed(4)),
    dirY: Number(host.smokeDirVec.y.toFixed(4)),
    dirZ: Number(host.smokeDirVec.z.toFixed(4)),
    targetX: Number(tx.toFixed(4)),
    targetZ: Number(tz.toFixed(4)),
  };
}

export function triggerRefereeDemo(
  host: ScenePresentationHost,
  kind: 'respot' | 'replace' | 'rerack',
): boolean {
  const state = host.getGame();
  if (host.getScreen() !== 'table' || !state) return false;
  const spec = host.currentTableSpec();
  if (kind === 'rerack') {
    const task = buildRerackTask({ spec, variant: state.variant, nextState: state });
    if (!task) return false;
    host.referee.enqueue(task);
    return true;
  }
  if (kind === 'respot') {
    const world = host.getWorld();
    const ball = state.variant === 'snooker' ? 21 : Math.min(state.on.length - 1, 9);
    const sx = state.xz[ball * 2] ?? spec.hl * 0.5;
    const sz = state.xz[ball * 2 + 1] ?? 0;
    const settledPos = new Float64Array(world.pos);
    const settledState = new Uint8Array(world.state);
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
    host.referee.enqueue(task);
    return true;
  }
  const prev = cloneGameState(state);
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
  host.referee.enqueue(task);
  return true;
}

function computeMovingBallFocus(world: World, cueX: number, cueZ: number, ballR: number): readonly [number, number, number] {
  let focusX = cueX;
  let focusZ = cueZ;
  if (world.moving) {
    let sumX = 0;
    let sumZ = 0;
    let wSum = 0;
    for (let i = 0; i < world.numBalls; i++) {
      if (world.state[i] !== ST_MOVE) continue;
      const speed = Math.hypot(world.vel[i * 3], world.vel[i * 3 + 2]);
      const w = 0.25 + speed;
      sumX += world.pos[i * 3] * w;
      sumZ += world.pos[i * 3 + 2] * w;
      wSum += w;
    }
    if (wSum > 0) {
      focusX = sumX / wSum;
      focusZ = sumZ / wSum;
    }
  }
  return [focusX, ballR, focusZ];
}

export function stepTableVisuals(host: ScenePresentationHost, dt: number): void {
  const game = host.getGame();
  if (host.getScreen() !== 'table' || !game) return;
  const paused = host.isPaused();
  const seat = host.getSeat();
  if (host.flukeApology.getPending()) {
    host.hud.syncFlukePrompt(paused || host.hud.isHubOpen() ? null : host.flukeApology.getView(seat));
  }

  const chalkFrozen = paused || host.hud.isHubOpen();
  let chalkFrame: ChalkFrame | null = null;
  const wasChalkActive = host.chalkMotion.active;
  if (wasChalkActive) {
    if (chalkFrozen) {
      chalkFrame = host.chalkMotion.peek();
    } else {
      chalkFrame = host.chalkMotion.step(dt);
      if (chalkFrame.commitDelta > 0) {
        host.commitChalk(chalkFrame.commitDelta);
      }
      if (chalkFrame.justStartedSwipe) {
        host.sound.playChalkSwipe(
          chalkFrame.rhythmHit ? 0.92 : 0.62 + chalkFrame.swipeIndex * 0.1,
          chalkFrame.swipeIndex,
          -0.12,
        );
      }
      if (chalkFrame.justFinishedTap) {
        host.sound.playChalkTap(chalkFrame.rhythmHit, -0.08);
      }
    }
  }
  const chalkActive = chalkFrame !== null && chalkFrame.active;
  const idleClock = host.getIdleClock();
  const sway = { idleClock, ...host.cameraRig.getWalkSway() };
  const downBlend = host.cameraRig.getDownBlend();
  const settings = host.getSettings();
  const mode = host.getMode();
  const role = host.getRole();
  const phase = host.getPhase();

  const cigState = host.disruption.getLocalCigaretteState(seat, settings.cigaretteId, host.getActiveSetupMode());
  const camMode = host.cameraRig.mode;
  const isChallengeMode = mode === 'exam' || mode === 'ghost' || mode === 'daily';
  const isFirstPersonCam = camMode === 'walk' || camMode === 'down';
  const isFollowingOwnShot =
    phase.kind === 'stroke' &&
    host.isStrokeFollowStarted() &&
    !host.isWatchingOtherStroke(phase.seat, phase.replay);
  const showSmokeVm =
    host.getScreen() === 'table' &&
    role === 'player' &&
    !isChallengeMode &&
    isFirstPersonCam &&
    !isFollowingOwnShot &&
    !cigState.stubbedOut &&
    cigState.lengthNorm > 0.05;
  const localAction = seat !== null ? host.avatarMotion.getActiveAction(seat) : null;
  const smokeElapsedSec = localAction?.kind === 'smoke' ? localAction.elapsed : null;
  host.stage.smokeViewmodel.update({
    camera: host.stage.camera,
    visible: showSmokeVm,
    brandId: cigState.brandId,
    lengthNorm: cigState.lengthNorm,
    stubbedOut: cigState.stubbedOut,
    smokeElapsedSec,
    aimingBlend: downBlend,
    timeSec: idleClock,
  });
  if (host.isSmokeAimActive()) {
    if (paused || host.getScreen() !== 'table' || host.hud.isHubOpen() || !host.canStartSmokeAim(true)) {
      host.cancelSmokeAim(false);
    } else {
      const ptr = host.getSmokeAimPointer();
      host.stage.disruption.setSmokeReticle(computeSmokeAimTarget(host, ptr?.x, ptr?.y));
    }
  } else {
    host.stage.disruption.setSmokeReticle(null);
  }

  if (chalkActive && chalkFrame) {
    let restPose: CuePose | null = null;
    if (phase.kind === 'aim' && phase.stance === 'down') {
      const [cx, cz] = host.activeCueXZ();
      const dx = Math.cos(host.aim.yaw);
      const dz = Math.sin(host.aim.yaw);
      const breath = !phase.drawing && !host.feather.active ? Math.sin(idleClock * 2.1) * 0.0012 : 0;
      restPose = {
        x: cx,
        z: cz,
        dx,
        dz,
        el: host.aim.el,
        oa: host.aim.oa,
        ob: host.aim.ob,
        pull: phase.pull + breath,
        lift: 0,
      };
    }

    const baseChalk = host.myChalkLevel();
    const visualChalk =
      chalkFrame.stage === 'cancel' ? baseChalk : Math.min(1, baseChalk + chalkFrame.rubPhase * (1 - baseChalk));
    host.stage.cue.setChalkLevel(visualChalk);
    host.stage.cue.setTipHealth(host.myTipHealth());

    const carryRest =
      host.cameraRig.mode === 'walk'
        ? host.stage.cue.computeCarryViewmodelPose(host.stage.camera, sway)
        : null;
    const vm = host.stage.cue.addressChalkViewmodel(
      host.stage.camera,
      chalkFrame.blend,
      chalkFrame.cueRoll,
      carryRest ? null : restPose,
      0.09,
      carryRest,
    );
    host.stage.setFirstPersonViewmodelMode({ cue: true, hand: true, smoke: showSmokeVm, fovBlend: 0 });
    host.camRight.set(1, 0, 0).applyQuaternion(host.stage.camera.quaternion).normalize();
    host.camUp.set(0, 1, 0).applyQuaternion(host.stage.camera.quaternion).normalize();
    const chalkColor = host.stage.cue.getChalkColor();

    host.stage.bridgeHand.addressChalking({
      tipWorld: vm.tipWorld,
      axisWorld: vm.axisWorld,
      cameraRight: host.camRight,
      cameraUp: host.camUp,
      rubPhase: chalkFrame.rubPhase,
      swipeProgress: chalkFrame.swipeProgress,
      swipeIndex: chalkFrame.swipeIndex,
      swipeSpeed: chalkFrame.swipeSpeed,
      blend: chalkFrame.blend,
      chalkColor,
    });

    if (!chalkFrozen && chalkFrame.stage === 'rubbing') {
      const nextAccum = host.getChalkDustAccum() + dt * chalkFrame.swipeSpeed * 26;
      if (nextAccum >= 1) {
        const count = Math.min(4, Math.floor(nextAccum));
        host.setChalkDustAccum(nextAccum - count);
        const dirSign = chalkFrame.swipeIndex % 2 === 0 ? 1 : -1;
        const sweepVel = (0.04 + chalkFrame.swipeSpeed * 0.08) * dirSign;
        host.stage.effects.emitChalkRub(
          vm.tipWorld.x,
          vm.tipWorld.y,
          vm.tipWorld.z,
          host.camRight.x * sweepVel,
          host.camUp.y * 0.03 + 0.015,
          host.camRight.z * sweepVel,
          chalkColor,
          count,
        );
      } else {
        host.setChalkDustAccum(nextAccum);
      }
    }
    if (chalkFrame.justFinishedTap) {
      host.stage.effects.emitChalkRub(
        vm.tipWorld.x,
        vm.tipWorld.y,
        vm.tipWorld.z,
        host.camUp.x * 0.04,
        0.075,
        host.camUp.z * 0.04,
        chalkColor,
        8,
      );
    }

    host.engine.markShadowsDirty();

    const hudKey = `${chalkFrame.active ? 1 : 0}|${chalkFrame.sweetSpot ? 1 : 0}|${chalkFrame.rhythmHit ? 1 : 0}`;
    if (hudKey !== host.getLastChalkHudSyncKey()) {
      host.syncChalkHud();
    }
  } else if (wasChalkActive && !chalkActive) {
    host.stage.cue.setChalkLevel(host.myChalkLevel());
    host.stage.cue.setTipHealth(host.myTipHealth());
    host.setChalkDustAccum(0);
    host.syncHud();
  }

  if (phase.kind === 'aim') {
    if (!chalkActive && host.feather.active && !phase.drawing) {
      phase.pull = host.feather.step(dt) ?? 0.02;
    }
    const [cx, cz] = host.activeCueXZ();
    const dx = Math.cos(host.aim.yaw);
    const dz = Math.sin(host.aim.yaw);
    const layout = host.buildLayoutWithCue();
    if (!chalkActive) {
      const myChalk = host.myChalkLevel();
      const ballM = host.currentTableSpec().ballM;
      const warnOff = chalkWarnOffset(myChalk, ballM);
      const safeOff = chalkMiscueOffset(myChalk, ballM);
      const offsetMag = Math.hypot(host.aim.oa, host.aim.ob);
      const spinRisk01 =
        offsetMag > warnOff
          ? THREE.MathUtils.clamp((offsetMag - warnOff) / Math.max(0.03, safeOff - warnOff), 0, 1.35)
          : 0;
      const tension = phase.drawing ? THREE.MathUtils.clamp((phase.pull - 0.02) / 0.34, 0, 1) : 0;
      if (!phase.drawing) {
        host.setDryWarnedThisDraw(false);
      } else if (spinRisk01 > 0 && phase.pull > 0.05 && !host.isDryWarnedThisDraw()) {
        host.setDryWarnedThisDraw(true);
        host.sound.playDryTipWarn(Math.min(1, spinRisk01), 0);
      }
      const wobbleAmp = phase.drawing && spinRisk01 > 0 ? spinRisk01 * tension * 0.012 : 0;
      const slipOa = wobbleAmp > 0 ? Math.sin(idleClock * 38) * wobbleAmp : 0;
      const slipOb = wobbleAmp > 0 ? Math.cos(idleClock * 47) * wobbleAmp * 0.7 : 0;

      const breath = !phase.drawing && !host.feather.active ? Math.sin(idleClock * 2.1) * 0.0012 : 0;
      const tensionTremor =
        host.shiftPull.active && tension > 0.72
          ? Math.sin(idleClock * 52) * ((tension - 0.72) / 0.28) * 0.00055
          : 0;
      const tablePose: CuePose = {
        x: cx,
        z: cz,
        dx,
        dz,
        el: host.aim.el,
        oa: host.aim.oa + slipOa,
        ob: host.aim.ob + slipOb,
        pull: phase.pull + breath + tensionTremor,
        lift: 0,
      };

      if (host.cameraRig.mode === 'walk') {
        if (downBlend > 0.01) {
          host.stage.cue.addressBlendedCarryToTable(host.stage.camera, sway, tablePose, downBlend);
          host.stage.setFirstPersonViewmodelMode({
            cue: downBlend < 0.85,
            hand: false,
            smoke: showSmokeVm,
            fovBlend: downBlend,
          });
        } else {
          host.stage.cue.addressCarryViewmodel(host.stage.camera, sway);
          host.stage.setFirstPersonViewmodelMode({ cue: true, hand: false, smoke: showSmokeVm, fovBlend: 0 });
        }
        host.stage.bridgeHand.hide();
      } else if (host.cameraRig.mode === 'down') {
        if (downBlend < 0.99) {
          host.stage.cue.addressBlendedCarryToTable(host.stage.camera, sway, tablePose, downBlend);
          host.stage.setFirstPersonViewmodelMode({
            cue: downBlend < 0.85,
            hand: false,
            smoke: showSmokeVm,
            fovBlend: downBlend,
          });
        } else {
          host.stage.cue.address(tablePose);
          host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false, smoke: showSmokeVm, fovBlend: 1 });
        }

        if (downBlend >= 0.72) {
          const bridgePlacement = computeBridgePlacement({
            cueX: cx,
            cueZ: cz,
            dx,
            dz,
            el: host.aim.el,
            oa: host.aim.oa,
            ob: host.aim.ob,
            xz: layout?.xz,
            on: layout?.on,
            spec: host.currentTableSpec(),
            restPreference: host.getRestPreference(),
            previousPosture: {
              posture: host.getCurrentBridgePosture(),
              railSide: host.getCurrentBridgeRailSide(),
              usingRest: host.getCurrentUsingRest(),
            },
          });
          host.addressBridgeHand(bridgePlacement, 0, tension);
          host.setCurrentBridgeRailSide(bridgePlacement.railSide);
          if (
            bridgePlacement.posture !== host.getCurrentBridgePosture() ||
            bridgePlacement.usingRest !== host.getCurrentUsingRest()
          ) {
            host.setCurrentBridgePosture(bridgePlacement.posture);
            host.setCurrentUsingRest(bridgePlacement.usingRest);
            host.syncHud();
          }
        } else {
          host.stage.bridgeHand.hide();
        }
      } else {
        host.stage.cue.address(tablePose);
        host.stage.bridgeHand.hide();
        host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false, smoke: showSmokeVm });
      }
    }

    const hoveredBall = host.getHoveredBall();
    if (layout) {
      const candidates: number[] = [];
      if (game.variant === 'snooker') {
        const needNom = (game.phase === 'reds' && game.onColour) || game.freeBall;
        if (needNom) {
          for (let i = game.freeBall ? RED_FIRST : YELLOW; i <= BLACK; i++) {
            if (layout.on[i]) candidates.push(i);
          }
        }
        host.stage.effects.setBallHighlights(layout.xz, layout.on, candidates, host.aim.nominated, hoveredBall);
      } else {
        const legal = ballsOn(game);
        if (host.currentSpec().family === 'chase') {
          for (const b of legal) candidates.push(b);
        } else if (hoveredBall > CUE && legal.includes(hoveredBall)) {
          candidates.push(hoveredBall);
        }
        host.stage.effects.setBallHighlights(layout.xz, layout.on, candidates, -1, hoveredBall);
      }
    }

    if ((mode === 'ai' || mode === 'tour') && !chalkFrozen && !chalkActive && !phase.drawing) {
      const aimKey = `${game.shotNo}|${host.aim.yaw.toFixed(3)}|${host.aim.el.toFixed(3)}|${host.aim.oa.toFixed(2)}|${host.aim.ob.toFixed(2)}`;
      if (aimKey !== host.getLastAimTrackKey()) {
        host.setLastAimTrackKey(aimKey);
        host.setIdleAimSeconds(0);
      } else {
        const nextIdle = host.getIdleAimSeconds() + dt;
        host.setIdleAimSeconds(nextIdle);
        if (nextIdle >= 16) {
          const nowMs = performance.now();
          const playerCount = host.getPlayerCount();
          if (nowMs - host.getLastAiIdleHurryAt() >= 18_000 && playerCount >= 2) {
            let aiSeat = 1;
            for (let s = 1; s < playerCount; s++) {
              if (s !== game.turn) {
                aiSeat = s;
                break;
              }
            }
            host.setLastAiIdleHurryAt(nowMs);
            host.setIdleAimSeconds(0);
            host.handleEmoteEvent({ seat: aiSeat, emote: 'hurry', ts: Date.now() });
          }
        }
      }
    } else {
      host.setIdleAimSeconds(0);
    }

    const isLocalTurn = role === 'player' && (mode === 'practice' || (seat !== null && game.turn === seat));
    if (game.variant === 'cards' && isLocalTurn) {
      const sightScale = game.cardState?.pendingModifiers.aimSightScale ?? 1;
      host.stage.effects.setAimGuide(true, cx, cz, dx, dz, 0.85 * sightScale);
    } else {
      host.stage.effects.setAimGuide(false);
    }

    if (role === 'player' && seat !== null && !host.isSoloMode()) {
      const [ex, ey, ez] = host.cameraRig.getEyePosition();
      const chVal = chalkActive && chalkFrame ? Number(chalkFrame.rubPhase.toFixed(3)) : undefined;
      const session = host.getSession();
      if (mode === 'online' && session) {
        session.sendPose({
          m: phase.stance === 'down' ? 1 : 0,
          ex,
          ey,
          ez,
          cx,
          cz,
          dx,
          dz,
          el: host.aim.el,
          oa: host.aim.oa,
          ob: host.aim.ob,
          pull: phase.pull,
          ...(chVal !== undefined ? { ch: chVal } : {}),
        });
      }
      const aimActivity: AvatarActivity = chalkActive
        ? 'chalking'
        : host.feather.active
          ? 'feathering'
          : phase.stance === 'down'
            ? 'aiming'
            : 'standing';
      const px =
        phase.stance === 'down'
          ? ex
          : phase.stance === 'walk'
            ? host.cameraRig.walkPos.x
            : cx - dx * 1.32;
      const pz =
        phase.stance === 'down'
          ? ez
          : phase.stance === 'walk'
            ? host.cameraRig.walkPos.z
            : cz - dz * 1.32;
      const pYaw = wrapAngle(phase.stance === 'walk' ? host.cameraRig.walkYaw : host.aim.yaw);
      const aimDx = phase.stance === 'walk' ? Number(Math.cos(pYaw).toFixed(4)) : dx;
      const aimDz = phase.stance === 'walk' ? Number(Math.sin(pYaw).toFixed(4)) : dz;
      const aimLp = Number((phase.stance === 'down' ? -host.aim.el : host.cameraRig.walkPitch).toFixed(3));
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
        el: host.aim.el,
        oa: host.aim.oa,
        ob: host.aim.ob,
        pull: phase.pull,
        lp: aimLp,
        hg: settings.handGesture,
        ...(chVal !== undefined ? { ch: chVal } : {}),
        ...(host.getCurrentUsingRest() ? { rest: true } : {}),
        seq: host.nextPresenceSeq(),
      };
      host.avatarMotion.pushPresence(seat, aimPresence, performance.now() / 1000);
      if (mode === 'online' && session) {
        session.sendPresence(aimPresence);
      }
    }
  } else {
    host.setIdleAimSeconds(0);
    if (!chalkActive) {
      const showWalkCarry =
        role === 'player' &&
        host.cameraRig.mode === 'walk' &&
        (phase.kind === 'wait' ||
          (phase.kind === 'stroke' &&
            (host.isWatchingOtherStroke(phase.seat, phase.replay) ||
              (host.isStrokeFollowStarted() && host.getStrokeStage() === 'done'))));
      if (showWalkCarry) {
        host.stage.cue.addressCarryViewmodel(host.stage.camera, sway);
        host.stage.bridgeHand.hide();
        host.stage.setFirstPersonViewmodelMode({ cue: true, hand: false, smoke: showSmokeVm, fovBlend: 0 });
      } else if (phase.kind !== 'stroke') {
        host.stage.cue.hide();
        host.stage.bridgeHand.hide();
        host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false, smoke: showSmokeVm });
      } else {
        host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false, smoke: showSmokeVm });
      }
      if (phase.kind !== 'stroke') {
        host.stage.effects.setAimGuide(false);
      }
    }

    if (role === 'player' && seat !== null && !host.isSoloMode()) {
      const walkX = host.cameraRig.walkPos.x;
      const walkZ = host.cameraRig.walkPos.z;
      const nowWalkMs = performance.now();
      const prevWalk = host.getLastLocalWalk();
      const walkMovedRaw =
        Number.isFinite(prevWalk.x) && Math.hypot(walkX - prevWalk.x, walkZ - prevWalk.z) > 0.004;
      const holdUntil = walkMovedRaw ? nowWalkMs + 160 : prevWalk.holdUntil;
      const walkMoved = walkMovedRaw || nowWalkMs < holdUntil;
      host.setLastLocalWalk(walkX, walkZ, holdUntil);
      const lookYaw = wrapAngle(host.cameraRig.walkYaw);
      const lookDx = Number(Math.cos(lookYaw).toFixed(4));
      const lookDz = Number(Math.sin(lookYaw).toFixed(4));
      const lookPitch = Number(host.cameraRig.walkPitch.toFixed(3));
      const nowPresenceSec = nowWalkMs / 1000;
      const session = host.getSession();

      if (phase.kind === 'wait' || (phase.kind === 'stroke' && phase.seat !== seat && !phase.replay)) {
        const [cx, cz] = host.activeCueXZ();
        const chVal = chalkActive && chalkFrame ? Number(chalkFrame.rubPhase.toFixed(3)) : undefined;
        const isWalkingView = phase.kind === 'wait' ? phase.stance === 'walk' : host.cameraRig.mode === 'walk';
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
          ey: host.cameraRig.walkPos.y,
          cx,
          cz,
          dx: lookDx,
          dz: lookDz,
          el: 0.04,
          oa: 0,
          ob: 0,
          pull: 0,
          lp: lookPitch,
          hg: settings.handGesture,
          ...(chVal !== undefined ? { ch: chVal } : {}),
          seq: host.nextPresenceSeq(),
        };
        host.avatarMotion.pushPresence(seat, waitPresence, nowPresenceSec);
        if (mode === 'online' && session) {
          session.sendPresence(waitPresence);
        }
      } else if (phase.kind === 'place') {
        const placePresence: SeatPresence = {
          m: 'standing',
          x: walkX,
          z: walkZ,
          yaw: lookYaw,
          ey: host.cameraRig.walkPos.y,
          cx: phase.x,
          cz: phase.z,
          dx: lookDx,
          dz: lookDz,
          el: 0.04,
          oa: 0,
          ob: 0,
          pull: 0,
          lp: lookPitch,
          hg: settings.handGesture,
          seq: host.nextPresenceSeq(),
        };
        host.avatarMotion.pushPresence(seat, placePresence, nowPresenceSec);
        if (mode === 'online' && session) {
          session.sendPresence(placePresence);
        }
      }
    }
  }

  host.stage.rivalCue.hide();
  host.stage.rivalTag.visible = false;
  stepAvatarPresentation(host, dt);
  stepRefereePresentation(host, dt);

  if (phase.kind === 'place') {
    const placeKey = `${phase.x.toFixed(4)},${phase.z.toFixed(4)},${phase.valid ? 1 : 0}`;
    if (placeKey !== host.getLastPlaceShadowKey()) {
      host.setLastPlaceShadowKey(placeKey);
      host.engine.markShadowsDirty();
    }
  } else {
    host.setLastPlaceShadowKey('');
    const cueSig = host.computeCueShadowSig();
    if (cueSig !== host.getLastCueShadowSig()) {
      host.setLastCueShadowSig(cueSig);
      host.engine.markShadowsDirty();
    }
  }
}

export function stepAvatarPresentation(host: ScenePresentationHost, dt: number): void {
  const game = host.getGame();
  if (host.getScreen() !== 'table' || !game || host.isSoloMode()) {
    if (host.getScreen() === 'table' && game) {
      host.avatarMotion.stepActionsOnly(dt);
    }
    host.stage.avatars.hideAll();
    host.stage.balls.clearCuePreview();
    host.setLastResolvedAvatars([]);
    host.setLastAvatarFades([]);
    return;
  }

  const nowSec = performance.now() / 1000;
  const tableSpec = host.currentTableSpec();
  const [cueX, cueZ] = host.activeCueXZ();
  const phase = host.getPhase();
  const seat = host.getSeat();
  const playerCount = host.getPlayerCount();
  const settings = host.getSettings();
  const world = host.getWorld();
  const activeSeat = phase.kind === 'stroke' ? phase.seat : game.turn;
  const activeSight = host.computeActiveSightline(cueX, cueZ, activeSeat);
  const ballFocus = computeMovingBallFocus(world, cueX, cueZ, tableSpec.ballR);

  const cameraPos = host.cameraRig.getEyePosition();
  let shooterEye: readonly [number, number, number];
  if (activeSeat === seat) {
    shooterEye = cameraPos;
  } else {
    const activeAvatar = host.stage.avatars.getSeat(activeSeat);
    if (activeAvatar && activeAvatar.isVisible()) {
      const headPos = activeAvatar.getBoneNode('head').position;
      shooterEye = [headPos.x, headPos.y + 0.08, headPos.z];
    } else {
      shooterEye = [cueX, 0.36, cueZ];
    }
  }

  const resolved = host.avatarMotion.step({
    dt,
    nowSec,
    playerCount,
    activeSeat,
    localSeat: seat,
    spec: tableSpec,
    activeSight,
    ballFocus,
    shooterEye,
    muteOpponentEmotes: settings.muteOpponentEmotes,
  });
  host.setLastResolvedAvatars(resolved);

  if (phase.kind === 'wait' || phase.kind === 'spectate') {
    const shooter = resolved.find((r) => r.seat === activeSeat);
    if (shooter) {
      const hasAim =
        shooter.activity === 'aiming' ||
        shooter.activity === 'feathering' ||
        shooter.activity === 'stroking';
      let bcX = cueX;
      let bcZ = cueZ;
      if (game.inHand && hasAim) {
        bcX = THREE.MathUtils.clamp(shooter.aimCueX, -tableSpec.hl + tableSpec.ballR, tableSpec.hl - tableSpec.ballR);
        bcZ = THREE.MathUtils.clamp(shooter.aimCueZ, -tableSpec.hw + tableSpec.ballR, tableSpec.hw - tableSpec.ballR);
        host.stage.balls.setCuePreview(bcX, bcZ);
      } else {
        host.stage.balls.clearCuePreview();
      }
      host.cameraRig.setBroadcastTarget(bcX, bcZ, shooter.aimDirX, shooter.aimDirZ, hasAim);
    } else {
      host.stage.balls.clearCuePreview();
    }
  } else {
    host.stage.balls.clearCuePreview();
  }

  const fades = new Array<number>(playerCount).fill(0);
  const hiddenSeat = host.activeFirstPersonSeat();

  for (const motion of resolved) {
    const seatIdx = motion.seat;
    if (seatIdx === hiddenSeat) continue;

    const prevAct = host.lastAvatarActivity[seatIdx];
    const prevEmote = host.lastAvatarEmote[seatIdx];
    const curEmote = motion.activeEmote?.emote ?? null;
    const inertializer = host.avatarInertializers[seatIdx];
    if (inertializer && ((prevAct !== null && prevAct !== motion.activity) || prevEmote !== curEmote)) {
      inertializer.notifyTransition();
    }
    host.lastAvatarActivity[seatIdx] = motion.activity;
    host.lastAvatarEmote[seatIdx] = curEmote;

    const strokeBridge =
      phase.kind === 'stroke' && phase.seat === seatIdx && !phase.replay
        ? host.getStrokeBridgePlacement()
        : null;
    const gazeCtrl = host.avatarGazeControllers[seatIdx];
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
      for (let bi = 1; bi < world.numBalls; bi++) {
        if (world.state[bi] === ST_POTTED) continue;
        const bx = world.pos[bi * 3];
        const bz = world.pos[bi * 3 + 2];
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
      Boolean(motion.quietEyeLock) ||
      (seatIdx === seat && host.shiftPull.active) ||
      (motion.activity === 'feathering' && motion.pull > 0.05);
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
      host.avatarPropWeights[seatIdx],
      dt,
      host.avatarLocomotionSolvers[seatIdx],
      { headTarget: gazeOut.headTarget, eyeTarget: gazeOut.eyeTarget },
    );
    host.avatarPropWeights[seatIdx] = rawPose.propWeights;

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
      motion.activeEmote && !settings.muteOpponentEmotes
        ? getEmoteDef(motion.activeEmote.emote).shortLabelZh
        : null;

    host.stage.avatars.applySeatPose(seatIdx, smoothPose, {
      fade,
      activeEmoteLabel,
      dt,
      expressions: gazeOut.expressions,
    });
  }

  host.setLastAvatarFades(fades);

  if (shouldAvatarCastShadow(settings.quality)) {
    const avatarSalt = host.stage.avatars.getShadowSalt();
    const prevShadow = host.getLastAvatarShadowState();
    if (avatarSalt !== prevShadow.salt) {
      const nowMs = performance.now();
      const isLiveStroke = phase.kind === 'stroke';
      if (isLiveStroke || nowMs - prevShadow.at >= 100) {
        host.setLastAvatarShadowState(avatarSalt, nowMs);
        host.engine.markShadowsDirty();
      }
    }
  } else {
    host.setLastAvatarShadowState(0, host.getLastAvatarShadowState().at);
  }
}

export function stepRefereePresentation(host: ScenePresentationHost, dt: number): void {
  const game = host.getGame();
  const mode = host.getMode();
  const allowed =
    host.getScreen() === 'table' &&
    game !== null &&
    mode !== 'exam' &&
    mode !== 'ghost' &&
    mode !== 'daily';
  if (!allowed || !game) {
    host.stage.referee.setVisible(false);
    host.stage.balls.clearVisualOverrides();
    host.setLastRefereeOverrideCount(0);
    host.setLastRefereeShadowState(0, 0);
    return;
  }

  host.stage.referee.setVisible(true);
  const tableSpec = host.currentTableSpec();
  const [cueX, cueZ] = host.activeCueXZ();
  const phase = host.getPhase();
  const world = host.getWorld();
  const activeSeat = phase.kind === 'stroke' ? phase.seat : game.turn;
  const activeSight = host.computeActiveSightline(cueX, cueZ, activeSeat);
  const ballFocus = computeMovingBallFocus(world, cueX, cueZ, tableSpec.ballR);

  const cameraPos = host.cameraRig.getEyePosition();
  let shooterEye: readonly [number, number, number] = [cueX, 0.36, cueZ];
  if (activeSeat === host.getSeat()) {
    shooterEye = cameraPos;
  } else {
    const activeAvatar = host.stage.avatars.getSeat(activeSeat);
    if (activeAvatar && activeAvatar.isVisible()) {
      const headPos = activeAvatar.getBoneNode('head').position;
      shooterEye = [headPos.x, headPos.y + 0.08, headPos.z];
    }
  }

  const playerPositions = host.collectRefereeObstacles(cameraPos);

  const motion = host.referee.step({
    dt,
    spec: tableSpec,
    sight: activeSight,
    ballFocus,
    shooterEye,
    playerPositions,
    ballsMoving: world.moving,
  });
  host.setLastRefereeMotion(motion);

  const prevRefPhase = host.getLastRefereePhase();
  if (prevRefPhase !== null && prevRefPhase !== motion.phase) {
    host.refereeInertializer.notifyTransition();
  }
  host.setLastRefereePhase(motion.phase);

  const refGaze = host.refereeGazeController.stepReferee({
    dt,
    phase: motion.phase,
    baseGazeTarget: motion.gazeTarget,
    ballFocus,
    shooterEye,
    reachWeight: motion.reachWeight,
  });
  const rawPose = solveRefereeFullBodyIK(motion, tableSpec, host.refereeLocomotionSolver, dt, {
    headTarget: refGaze.headTarget,
    eyeTarget: refGaze.eyeTarget,
    expressions: refGaze.expressions,
  });
  const smoothPose = host.refereeInertializer.step(rawPose, dt, tableSpec);
  const hips = smoothPose.boneWorldPos.hips;
  const head = smoothPose.boneWorldPos.head;
  const fade = computeAvatarFade({
    hipsPos: [hips.x, hips.y, hips.z],
    headPos: [head.x, head.y, head.z],
    cameraPos,
    isActiveShooter: false,
    activeSight,
  });
  host.setLastRefereeFade(fade);
  host.stage.referee.applyPose(smoothPose, { fade, dt });

  const overrides = host.referee.getVisualOverrides({
    left: [smoothPose.leftHandSocketPos.x, smoothPose.leftHandSocketPos.y, smoothPose.leftHandSocketPos.z],
    right: [smoothPose.rightHandSocketPos.x, smoothPose.rightHandSocketPos.y, smoothPose.rightHandSocketPos.z],
  });
  host.setLastRefereeOverrideCount(overrides.size);
  if (overrides.size > 0) {
    host.stage.balls.setVisualOverrides(overrides);
  } else {
    host.stage.balls.clearVisualOverrides();
  }

  if (shouldAvatarCastShadow(host.getSettings().quality)) {
    const refSalt = host.stage.referee.getShadowSalt();
    const prevRefShadow = host.getLastRefereeShadowState();
    if (refSalt !== prevRefShadow.salt) {
      const nowMs = performance.now();
      if (phase.kind === 'stroke' || nowMs - prevRefShadow.at >= 120) {
        host.setLastRefereeShadowState(refSalt, nowMs);
        host.engine.markShadowsDirty();
      }
    }
  } else {
    host.setLastRefereeShadowState(0, host.getLastRefereeShadowState().at);
  }
}
