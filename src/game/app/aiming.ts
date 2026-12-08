import * as THREE from 'three';

import type { EmoteId } from '../../../shared/avatar.ts';
import { CUE, isColour } from '../../../shared/constants.ts';
import type { DisruptionKind } from '../../../shared/disruption.ts';
import type { RoomRole } from '../../../shared/protocol.ts';
import { ballsOn, validCuePlacement } from '../../../shared/rules.ts';
import type { GameState } from '../../../shared/rules.ts';
import { getVariant } from '../../../shared/variants.ts';
import type { InHandZone, TableSpec, VariantSpec } from '../../../shared/variants.ts';
import type { SoundEngine } from '../../audio/sound.ts';
import type { Engine } from '../../render/engine.ts';
import type { Stage } from '../../render/stage.ts';
import type { Hud } from '../../ui/hud.ts';
import type { AccountManager } from '../account.ts';
import { normalizeWatchStance } from '../camera.ts';
import type { CameraRig } from '../camera.ts';
import type { ChalkMotion } from '../chalkMotion.ts';
import { canEnterAimDown } from '../inputContexts.ts';
import type { InputContextKind } from '../inputContexts.ts';
import type { RefereeController } from '../refereeController.ts';
import type { FeatherMotion, ShiftPullStroke } from '../stroke.ts';
import { computeTouchAimDelta } from '../touchInput.ts';
import type { CanvasGestureController, GestureAction, PointerContext } from '../touchInput.ts';
import type { AimState, PlayPhase, ScreenState, Settings, TableStance } from '../types.ts';
import { toPointerSample } from './settings.ts';

export function pickSmartInitialYaw(state: GameState, cx: number, cz: number): number {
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

export function raycastCueZone(params: {
  game: GameState | null;
  tableSpec: TableSpec;
  zone: InHandZone;
  canvas: HTMLCanvasElement;
  raycaster: THREE.Raycaster;
  bedPlane: THREE.Plane;
  tmpVec: THREE.Vector3;
  camera: THREE.Camera;
  clientX: number;
  clientY: number;
}): { x: number; z: number; valid: boolean } | null {
  const { game, tableSpec: t, zone, canvas, raycaster, bedPlane, tmpVec, camera, clientX, clientY } = params;
  if (!game) return null;
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.ray.intersectPlane(bedPlane, tmpVec);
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
  return { x, z, valid: validCuePlacement(game, x, z) };
}

export function raycastBall(params: {
  layout: { xz: number[]; on: boolean[] } | null;
  spec: VariantSpec;
  ballR: number;
  canvas: HTMLCanvasElement;
  raycaster: THREE.Raycaster;
  camera: THREE.Camera;
  clientX: number;
  clientY: number;
  isTouch?: boolean;
}): number {
  const { layout, spec, ballR, canvas, raycaster, camera, clientX, clientY, isTouch = false } = params;
  if (!layout) return -1;
  const hitRadiusSq = (ballR * (isTouch ? 2.15 : 1.45)) ** 2;
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );
  raycaster.setFromCamera(ndc, camera);
  const ray = raycaster.ray;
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

export function aimAtCursor(params: {
  canvas: HTMLCanvasElement;
  raycaster: THREE.Raycaster;
  bedPlane: THREE.Plane;
  tmpVec: THREE.Vector3;
  camera: THREE.Camera;
  cueXZ: readonly [number, number];
  aim: AimState;
  clientX: number;
  clientY: number;
  onChanged: () => void;
}): void {
  const { canvas, raycaster, bedPlane, tmpVec, camera, cueXZ, aim, clientX, clientY, onChanged } = params;
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.ray.intersectPlane(bedPlane, tmpVec);
  if (!hit) return;
  const [cx, cz] = cueXZ;
  const dx = hit.x - cx;
  const dz = hit.z - cz;
  if (Math.hypot(dx, dz) < 0.015) return;
  aim.yaw = Math.atan2(dz, dx);
  onChanged();
}

export interface InputAimHost {
  readonly canvas: HTMLCanvasElement;
  readonly engine: Engine;
  readonly stage: Stage;
  readonly cameraRig: CameraRig;
  readonly sound: SoundEngine;
  readonly hud: Hud;
  readonly account: AccountManager;
  readonly chalkMotion: ChalkMotion;
  readonly feather: FeatherMotion;
  readonly referee: RefereeController;
  readonly shiftPull: ShiftPullStroke;
  readonly gestures: CanvasGestureController;
  readonly keys: Set<string>;
  readonly aim: AimState;

  getSettings(): Settings;
  getScreen(): ScreenState;
  getRole(): RoomRole;
  getSeat(): number | null;
  getGame(): GameState | null;
  getPhase(): PlayPhase;
  setPhase(phase: PlayPhase): void;
  isPaused(): boolean;
  setPausedState(nextPaused: boolean): void;
  getPreOverheadPosture(): TableStance;
  isFineAim(): boolean;
  isSmokeAimActive(): boolean;
  setSmokeAimPointer(pointer: { x: number; y: number } | null): void;
  setHoveredBall(ball: number): void;
  isSpaceCharging(): boolean;
  setSpaceCharging(charging: boolean): void;
  getSpaceDir(): number;
  setSpaceDir(dir: number): void;
  getLastPointerY(): number | null;
  setLastPointerY(y: number | null): void;
  getLastShiftHudState(): { frac: number; cancel: boolean; charged: boolean };
  setLastShiftHudState(frac: number, cancel: boolean, charged: boolean): void;
  getTouchWalkInput(): { readonly forward: number; readonly right: number };
  clearTouchWalkInput(): void;

  applyViewportProfile(sync: boolean): void;
  pointerContext(): PointerContext;
  currentInputContext(): InputContextKind;
  currentInHandZone(): InHandZone;
  activeCueXZ(): [number, number];
  maxActiveCueSpeed(): number;
  speedFromFrac(frac: number): number;
  raycastCueZone(clientX: number, clientY: number): { x: number; z: number; valid: boolean } | null;
  raycastBall(clientX: number, clientY: number, isTouch?: boolean): number;
  aimAtCursor(clientX: number, clientY: number): void;
  commitCuePlacement(x: number, z: number): void;
  confirmAutoPlace(): void;
  cancelStroke(): void;
  cancelChalk(): void;
  cancelSmokeAim(silent?: boolean): void;
  confirmSmokeAim(): boolean;
  cancelRefereePresentation(): void;
  recomputeMinElevation(): void;
  setStance(stance: TableStance): void;
  setNominated(ball: number): void;
  setSpin(oa: number, ob: number): void;
  adjustElevation(deltaRad: number): void;
  toggleSightFocus(): void;
  triggerFeather(): void;
  triggerChalk(): boolean;
  triggerEmote(emote: EmoteId): boolean;
  triggerDisruption(kind: DisruptionKind): boolean;
  cycleRestPreference(): void;
  cycleBridgeAccessory(): void;
  cycleCueStyle(): void;
  replayLastShot(): void;
  undoPractice(): void;
  setShiftPullCursor(active: boolean, charged: boolean): void;
  clearShiftPullState(): void;
  executeShot(speed: number): void;
  syncHud(): void;
}

export function applyGestureActions(host: InputAimHost, actions: readonly GestureAction[], isTouchEvent = false): void {
  for (const action of actions) {
    switch (action.kind) {
      case 'cancel-stroke':
        host.cancelStroke();
        break;
      case 'place-commit': {
        const phase = host.getPhase();
        if (phase.kind === 'place') {
          host.cancelRefereePresentation();
          const hit = host.raycastCueZone(action.x, action.y);
          if (hit && hit.valid) {
            host.commitCuePlacement(hit.x, hit.z);
          }
        }
        break;
      }
      case 'place-preview': {
        if (action.fromTouch) host.setHoveredBall(-1);
        const phase = host.getPhase();
        if (phase.kind === 'place') {
          const prevValid = phase.valid;
          const hit = host.raycastCueZone(action.x, action.y);
          if (hit) {
            const zone = host.currentInHandZone();
            host.setPhase({ kind: 'place', x: hit.x, z: hit.z, valid: hit.valid });
            host.stage.effects.setPlacement(true, hit.x, hit.z, hit.valid, zone);
            if (action.fromTouch && prevValid !== hit.valid) {
              host.syncHud();
            }
          }
        }
        break;
      }
      case 'place-tap': {
        host.setHoveredBall(-1);
        const phase = host.getPhase();
        if (phase.kind === 'place') {
          if (host.referee.isBusy()) host.cancelRefereePresentation();
          const hit = host.raycastCueZone(action.x, action.y);
          if (hit) {
            const zone = host.currentInHandZone();
            host.setPhase({ kind: 'place', x: hit.x, z: hit.z, valid: hit.valid });
            host.stage.effects.setPlacement(true, hit.x, hit.z, hit.valid, zone);
            host.syncHud();
          }
        }
        break;
      }
      case 'hover':
        if (host.getPhase().kind === 'aim') {
          host.setHoveredBall(host.raycastBall(action.x, action.y, false));
        }
        break;
      case 'aim-drag': {
        if (host.chalkMotion.cancelable) host.cancelChalk();
        const phase = host.getPhase();
        if (host.referee.isBusy() && phase.kind === 'aim') host.cancelRefereePresentation();
        if (isTouchEvent) host.setHoveredBall(-1);
        const isFine = action.fine || host.isFineAim();
        if (phase.kind === 'aim' && (phase.stance === 'down' || (phase.stance === 'overhead' && isFine))) {
          const delta = computeTouchAimDelta({
            dx: action.dx,
            dy: action.dy,
            sensitivity: host.getSettings().sensitivity,
            fovDeg: host.cameraRig.getFov(),
            fine: isFine,
            isTouch: isTouchEvent,
          });
          host.aim.yaw += delta.yawDelta;
          if (phase.stance === 'down' && delta.liftDelta !== 0) {
            host.cameraRig.adjustDownLift(delta.liftDelta);
          }
          host.recomputeMinElevation();
        }
        break;
      }
      case 'peek-drag':
        if (host.getPhase().kind === 'aim') {
          host.cameraRig.orbitPeek(action.dx * 0.0045 * host.getSettings().sensitivity, -action.dy * 0.0022);
        }
        break;
      case 'peek-end':
        host.cameraRig.endPeek();
        break;
      case 'down-zoom': {
        const phase = host.getPhase();
        if (phase.kind === 'aim' && phase.stance === 'down') {
          host.cameraRig.adjustDownZoom(action.delta);
        }
        break;
      }
      case 'overhead-aim': {
        if (host.chalkMotion.cancelable) host.cancelChalk();
        const phase = host.getPhase();
        if (host.referee.isBusy() && phase.kind === 'aim') host.cancelRefereePresentation();
        if (phase.kind === 'aim') {
          host.aimAtCursor(action.x, action.y);
        }
        break;
      }
      case 'walk-look':
        if (host.cameraRig.mode === 'walk') {
          if (host.chalkMotion.cancelable) host.cancelChalk();
          const sens = host.getSettings().sensitivity;
          host.cameraRig.rotateWalk(action.dx * 0.004 * sens, -action.dy * 0.003 * sens);
        }
        break;
      case 'walk-move':
        if (host.cameraRig.mode === 'walk') {
          if (host.chalkMotion.cancelable) host.cancelChalk();
          host.cameraRig.panWalk(action.forward, action.right);
        }
        break;
      case 'tap': {
        if (host.isSmokeAimActive()) {
          host.setSmokeAimPointer({ x: action.x, y: action.y });
          host.confirmSmokeAim();
          break;
        }
        if (host.chalkMotion.rubbing) {
          if (host.chalkMotion.triggerRhythm()) {
            host.sound.playUiTick();
            host.syncHud();
          }
          break;
        }
        if (action.isTouch) host.setHoveredBall(-1);
        const phase = host.getPhase();
        if (phase.kind === 'aim') {
          const hitBall = host.raycastBall(action.x, action.y, action.isTouch);
          const game = host.getGame();
          if (hitBall === CUE && phase.stance === 'walk') {
            host.setStance('down');
          } else if (hitBall > CUE && game) {
            if (host.referee.isBusy()) host.cancelRefereePresentation();
            if (
              game.variant === 'snooker' &&
              ((game.phase === 'reds' && game.onColour && isColour(hitBall)) || game.freeBall)
            ) {
              host.setNominated(hitBall);
            } else {
              const [cx, cz] = host.activeCueXZ();
              host.aim.yaw = Math.atan2(game.xz[hitBall * 2 + 1] - cz, game.xz[hitBall * 2] - cx);
              host.recomputeMinElevation();
            }
          }
        }
        break;
      }
    }
  }
}

export function bindAppInputs(host: InputAimHost): void {
  const handleViewportResize = (): void => {
    host.engine.resize();
    host.applyViewportProfile(true);
  };
  window.addEventListener('resize', handleViewportResize);
  window.addEventListener('orientationchange', handleViewportResize);
  window.visualViewport?.addEventListener('resize', handleViewportResize);

  document.addEventListener('visibilitychange', () => {
    host.sound.setSuspended(document.hidden);
    if (document.hidden) {
      host.keys.clear();
      host.clearTouchWalkInput();
      if (host.shiftPull.active || host.isSpaceCharging()) {
        host.cancelStroke();
      } else {
        applyGestureActions(host, host.gestures.reset());
      }
    }
  });

  window.addEventListener('blur', () => {
    host.keys.clear();
    host.clearTouchWalkInput();
    if (host.shiftPull.active || host.isSpaceCharging()) {
      host.cancelStroke();
    } else {
      applyGestureActions(host, host.gestures.reset());
    }
  });

  window.addEventListener(
    'pointermove',
    (ev) => {
      if (ev.pointerType !== 'touch') {
        host.setLastPointerY(ev.clientY);
      }
      if (host.shiftPull.active) {
        host.shiftPull.updatePointer(ev.clientY, window.innerHeight);
      }
    },
    { passive: true },
  );

  window.addEventListener('pointerdown', (ev) => {
    if (host.shiftPull.active && ev.button === 2) {
      ev.preventDefault();
      host.cancelStroke();
    }
  });

  window.addEventListener('contextmenu', (ev) => {
    if (host.shiftPull.active) {
      ev.preventDefault();
      host.cancelStroke();
    }
  });

  const unlockAudio = (): void => host.sound.unlock();
  window.addEventListener('touchend', unlockAudio, { passive: true });
  window.addEventListener('pointerdown', unlockAudio, { passive: true });

  window.addEventListener('keydown', (ev) => {
    if ((ev.target as HTMLElement | null)?.tagName === 'INPUT') return;
    if (!host.account.isLoggedIn()) return;
    host.sound.unlock();
    const code = ev.code;
    host.keys.add(code);

    const phase = host.getPhase();
    if (code === 'Escape') {
      if (host.hud.isHubOpen()) {
        host.hud.closeHub();
        return;
      }
      if (phase.kind === 'aim' && phase.drawing) {
        host.cancelStroke();
        return;
      }
      if (host.chalkMotion.cancelable) {
        host.cancelChalk();
        return;
      }
      if (host.isSmokeAimActive()) {
        host.cancelSmokeAim();
        return;
      }
      if (host.getScreen() === 'table') {
        host.setPausedState(!host.isPaused());
        host.syncHud();
      }
      return;
    }

    if (host.isPaused() || host.getScreen() !== 'table' || host.hud.isHubOpen()) return;

    if (code === 'AltLeft' || code === 'AltRight') {
      ev.preventDefault();
    }

    if (code === 'Tab' || code === 'KeyV') {
      ev.preventDefault();
      const isOver = host.cameraRig.mode === 'overhead';
      const isWatchPhase =
        host.getRole() === 'spectator' ||
        phase.kind === 'wait' ||
        phase.kind === 'spectate' ||
        (phase.kind === 'stroke' && phase.seat !== host.getSeat() && !phase.replay);
      const preOverhead = host.getPreOverheadPosture();
      const fallback: TableStance = isWatchPhase
        ? normalizeWatchStance(preOverhead)
        : preOverhead === 'broadcast'
          ? 'walk'
          : preOverhead;
      host.setStance(isOver ? fallback : 'overhead');
      return;
    }
    if (code === 'Digit1') {
      host.setStance('walk');
      return;
    }
    if (code === 'Digit2') {
      const isWatchPhase =
        host.getRole() === 'spectator' ||
        phase.kind === 'wait' ||
        phase.kind === 'spectate' ||
        (phase.kind === 'stroke' && phase.seat !== host.getSeat() && !phase.replay);
      if (isWatchPhase) {
        host.setStance('broadcast');
      } else if (phase.kind === 'aim') {
        host.setStance(phase.stance === 'down' ? 'walk' : 'down');
      }
      return;
    }
    if (code === 'KeyE' && !ev.repeat && canEnterAimDown(phase.kind, host.cameraRig.mode)) {
      host.setStance('down');
      return;
    }
    const ctx = host.currentInputContext();
    if (code === 'Digit5' && !ev.repeat) {
      host.triggerEmote('hurry');
      return;
    }
    if (code === 'Digit6' && !ev.repeat) {
      host.triggerEmote('taunt');
      return;
    }
    if (code === 'Digit7' && !ev.repeat) {
      host.triggerEmote('applaud');
      return;
    }
    if (code === 'Digit8' && !ev.repeat) {
      host.triggerEmote('shrug');
      return;
    }
    if (code === 'Digit9' && !ev.repeat) {
      host.triggerEmote('apologize');
      return;
    }
    if (code === 'BracketLeft' && !ev.repeat) {
      host.triggerDisruption('smoke');
      return;
    }
    if (code === 'BracketRight' && !ev.repeat) {
      host.triggerDisruption('chalk_dust');
      return;
    }
    if (code === 'KeyR') {
      host.replayLastShot();
      return;
    }
    if (code === 'KeyZ') {
      host.undoPractice();
      return;
    }
    if (code === 'KeyX' && (ctx === 'aimDown' || ctx === 'overhead')) {
      host.setSpin(0, 0);
      return;
    }
    if (code === 'KeyF' && !ev.repeat && ctx === 'aimDown') {
      host.toggleSightFocus();
      return;
    }
    if (code === 'KeyC' && !ev.repeat && ctx === 'aimDown') {
      host.triggerFeather();
      return;
    }
    if (code === 'KeyT' && !ev.repeat) {
      host.triggerChalk();
      return;
    }
    if (code === 'KeyG' && !ev.repeat && (ctx === 'aimDown' || ctx === 'overhead')) {
      host.cycleRestPreference();
      return;
    }
    if (code === 'KeyH' && !ev.repeat) {
      host.cycleBridgeAccessory();
      return;
    }
    if (code === 'KeyB' && !ev.repeat) {
      host.cycleCueStyle();
      return;
    }
    if (code === 'Enter' && phase.kind === 'place') {
      host.confirmAutoPlace();
      return;
    }
    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      if (
        !ev.repeat &&
        phase.kind === 'aim' &&
        (ctx === 'aimDown' || ctx === 'overhead') &&
        !phase.drawing &&
        !host.isSpaceCharging() &&
        !host.shiftPull.active
      ) {
        if (host.referee.isBusy()) host.cancelRefereePresentation();
        host.cancelChalk();
        host.feather.stop();
        applyGestureActions(host, host.gestures.reset());
        host.shiftPull.begin(host.getLastPointerY(), window.innerHeight);
        host.aim.power = 0;
        host.setPhase({ ...phase, drawing: true, pull: 0.02 });
        host.setShiftPullCursor(true, false);
        host.setLastShiftHudState(0, true, false);
        host.syncHud();
      }
      return;
    }
    if (code === 'Space') {
      ev.preventDefault();
      if (phase.kind === 'aim') {
        if (canEnterAimDown(phase.kind, host.cameraRig.mode)) {
          if (!ev.repeat) {
            host.setStance('down');
          }
        } else if (
          (ctx === 'aimDown' || ctx === 'overhead') &&
          !host.isSpaceCharging() &&
          !host.shiftPull.active &&
          !phase.drawing &&
          !ev.repeat
        ) {
          if (host.referee.isBusy()) host.cancelRefereePresentation();
          host.cancelChalk();
          host.feather.stop();
          host.setSpaceCharging(true);
          host.setSpaceDir(1);
          host.aim.power = 0.25;
          host.setPhase({ ...phase, drawing: true, pull: 0.03 });
          host.syncHud();
        }
      }
    }
  });

  window.addEventListener('keyup', (ev) => {
    host.keys.delete(ev.code);
    if (!host.account.isLoggedIn()) return;
    const phase = host.getPhase();
    if (
      (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') &&
      host.shiftPull.active &&
      !host.keys.has('ShiftLeft') &&
      !host.keys.has('ShiftRight')
    ) {
      if (phase.kind === 'aim' && !host.isPaused() && host.getScreen() === 'table' && !host.hud.isHubOpen()) {
        const released = host.shiftPull.release();
        host.clearShiftPullState();
        if (released.shouldFire) {
          host.executeShot(host.speedFromFrac(released.frac));
        } else {
          host.cancelStroke();
        }
      } else {
        host.clearShiftPullState();
        if (phase.kind === 'aim' && phase.drawing) {
          host.cancelStroke();
        }
      }
      return;
    }
    if (ev.code === 'Space' && host.isSpaceCharging() && phase.kind === 'aim') {
      host.setSpaceCharging(false);
      host.executeShot(host.aim.power);
    }
  });

  host.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  host.canvas.addEventListener('pointerdown', (ev) => {
    host.sound.unlock();
    if (!host.account.isLoggedIn() || host.isPaused() || host.getScreen() !== 'table' || host.hud.isHubOpen()) return;
    if (host.shiftPull.active) {
      if (ev.button === 2) {
        host.cancelStroke();
      }
      return;
    }
    if (ev.button === 2 && host.isSmokeAimActive()) {
      host.cancelSmokeAim();
      return;
    }
    const isTouch = ev.pointerType !== 'mouse';
    if (isTouch) host.setHoveredBall(-1);
    const actions = host.gestures.onDown(toPointerSample(ev), host.pointerContext());
    if (host.gestures.activeMode !== 'idle') {
      try {
        host.canvas.setPointerCapture(ev.pointerId);
      } catch {}
    }
    applyGestureActions(host, actions, isTouch);
  });

  host.canvas.addEventListener('pointermove', (ev) => {
    if (!host.account.isLoggedIn() || host.isPaused() || host.getScreen() !== 'table' || host.hud.isHubOpen()) return;
    if (host.shiftPull.active) {
      return;
    }
    if (host.isSmokeAimActive()) {
      host.setSmokeAimPointer({ x: ev.clientX, y: ev.clientY });
    }
    const isTouch = ev.pointerType !== 'mouse';
    if (isTouch) host.setHoveredBall(-1);
    applyGestureActions(host, host.gestures.onMove(toPointerSample(ev), host.pointerContext()), isTouch);
  });

  host.canvas.addEventListener('pointerup', (ev) => {
    if (host.canvas.hasPointerCapture(ev.pointerId)) {
      try {
        host.canvas.releasePointerCapture(ev.pointerId);
      } catch {}
    }
    if (!host.account.isLoggedIn()) {
      host.gestures.reset();
      return;
    }
    const isTouch = ev.pointerType !== 'mouse';
    if (isTouch) host.setHoveredBall(-1);
    applyGestureActions(host, host.gestures.onUp(toPointerSample(ev), host.pointerContext()), isTouch);
  });

  const handlePointerCancel = (ev: PointerEvent): void => {
    if (host.canvas.hasPointerCapture(ev.pointerId)) {
      try {
        host.canvas.releasePointerCapture(ev.pointerId);
      } catch {}
    }
    applyGestureActions(host, host.gestures.onCancel(ev.pointerId), ev.pointerType !== 'mouse');
  };
  host.canvas.addEventListener('pointercancel', handlePointerCancel);
  host.canvas.addEventListener('lostpointercapture', handlePointerCancel);

  host.canvas.addEventListener(
    'wheel',
    (ev) => {
      if (!host.account.isLoggedIn() || host.getScreen() !== 'table' || host.isPaused() || host.hud.isHubOpen()) return;
      const phase = host.getPhase();
      if (phase.kind === 'aim' && phase.stance === 'down') {
        host.cameraRig.adjustDownZoom(ev.deltaY * 0.0008);
      }
    },
    { passive: true },
  );
}

export function stepAimControls(host: InputAimHost, dt: number): void {
  if (!host.account.isLoggedIn() || host.getScreen() !== 'table' || host.isPaused() || host.hud.isHubOpen()) return;

  const touchWalk = host.getTouchWalkInput();
  const hasTouchWalk = Math.hypot(touchWalk.forward, touchWalk.right) > 0.01;

  if (
    host.chalkMotion.cancelable &&
    (hasTouchWalk ||
      host.keys.has('KeyW') ||
      host.keys.has('KeyA') ||
      host.keys.has('KeyS') ||
      host.keys.has('KeyD') ||
      host.keys.has('ArrowUp') ||
      host.keys.has('ArrowDown') ||
      host.keys.has('ArrowLeft') ||
      host.keys.has('ArrowRight'))
  ) {
    host.cancelChalk();
  }

  const altFine = host.keys.has('AltLeft') || host.keys.has('AltRight') || host.isFineAim();
  const ctx = host.currentInputContext();

  if (ctx === 'walk') {
    const keyFwd =
      (host.keys.has('KeyW') || host.keys.has('ArrowUp') ? 1 : 0) -
      (host.keys.has('KeyS') || host.keys.has('ArrowDown') ? 1 : 0);
    const keySide =
      (host.keys.has('KeyD') || host.keys.has('ArrowRight') ? 1 : 0) -
      (host.keys.has('KeyA') || host.keys.has('ArrowLeft') ? 1 : 0);
    host.cameraRig.moveWalk(keyFwd + touchWalk.forward, keySide + touchWalk.right, dt);
    return;
  }

  if (hasTouchWalk) {
    host.clearTouchWalkInput();
  }

  let phase = host.getPhase();
  if (phase.kind === 'aim' && (ctx === 'aimDown' || ctx === 'overhead')) {
    if (host.shiftPull.active) {
      const snap = host.shiftPull.step(dt);
      host.aim.power = snap.frac > 0.001 ? host.speedFromFrac(snap.frac) : 0;
      phase = { ...phase, drawing: true, pull: snap.pull };
      host.setPhase(phase);
      host.setShiftPullCursor(true, !snap.inCancelZone);
      if (snap.milestoneCrossed !== null) {
        host.sound.playDrawTensionTick(snap.milestoneCrossed);
      }
      const prevShift = host.getLastShiftHudState();
      if (
        Math.abs(snap.frac - prevShift.frac) > 0.002 ||
        snap.inCancelZone !== prevShift.cancel ||
        snap.hasCharged !== prevShift.charged
      ) {
        host.setLastShiftHudState(snap.frac, snap.inCancelZone, snap.hasCharged);
        host.syncHud();
      }
    }

    const turn =
      (host.keys.has('KeyD') || host.keys.has('ArrowRight') ? 1 : 0) -
      (host.keys.has('KeyA') || host.keys.has('ArrowLeft') ? 1 : 0);
    if (turn !== 0 && !host.shiftPull.active) {
      if (host.referee.isBusy()) host.cancelRefereePresentation();
      host.aim.yaw += turn * dt * (altFine ? 0.14 : 0.72);
      host.recomputeMinElevation();
    }

    const elDelta = (host.keys.has('KeyQ') ? 1 : 0) - (host.keys.has('KeyE') ? 1 : 0);
    if (elDelta !== 0) {
      if (host.referee.isBusy()) host.cancelRefereePresentation();
      host.adjustElevation(elDelta * dt * 0.75);
    }

    const spinX = (host.keys.has('KeyL') ? 1 : 0) - (host.keys.has('KeyJ') ? 1 : 0);
    const spinY = (host.keys.has('KeyI') ? 1 : 0) - (host.keys.has('KeyK') ? 1 : 0);
    if (spinX !== 0 || spinY !== 0) {
      host.setSpin(host.aim.oa + spinX * dt * 0.8, host.aim.ob + spinY * dt * 0.8);
    }

    if (host.isSpaceCharging()) {
      const maxSpeed = host.maxActiveCueSpeed();
      const rate = maxSpeed * 0.55;
      let spaceDir = host.getSpaceDir();
      host.aim.power += spaceDir * rate * dt;
      if (host.aim.power >= maxSpeed) {
        host.aim.power = maxSpeed;
        spaceDir = -1;
        host.setSpaceDir(spaceDir);
      } else if (host.aim.power <= 0.25) {
        host.aim.power = 0.25;
        spaceDir = 1;
        host.setSpaceDir(spaceDir);
      }
      const frac = host.aim.power / maxSpeed;
      const curPhase = host.getPhase();
      if (curPhase.kind === 'aim') {
        host.setPhase({ ...curPhase, drawing: true, pull: 0.02 + frac * 0.36 });
      }
      host.syncHud();
    }
  } else if (host.shiftPull.active) {
    host.cancelStroke();
  }
}
