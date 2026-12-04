import * as THREE from 'three';

import { ROOM_HX, ROOM_HZ } from '../../shared/constants.ts';
import { ST_AIR, ST_MOVE } from '../../shared/physics.ts';
import type { World } from '../../shared/physics.ts';
import { TABLE_SPECS } from '../../shared/variants.ts';
import type { InHandZone, TableSpec } from '../../shared/variants.ts';
import type { Stage } from '../render/stage.ts';
import { TROPHY_TABLE_R, TROPHY_TABLE_X, TROPHY_TABLE_Z } from './smartZones.ts';
import type { AimState, TableStance, WaitStance } from './types.ts';

const ROOM_MARGIN = 0.42;
const STAND_Y = 0.84;

export type CameraMode = 'menu' | 'walk' | 'down' | 'overhead' | 'place' | 'follow' | 'broadcast';

/** Normalizes any table stance selection into a valid non-hitting watch stance. */
export function normalizeWatchStance(stance: TableStance): WaitStance {
  if (stance === 'overhead') return 'overhead';
  if (stance === 'walk') return 'walk';
  return 'broadcast';
}

/** Resolves the watch stance when returning to a non-hitting phase after a shot or room sync. */
export function resolveWatchReturnStance(current: WaitStance, resetCamera: boolean): WaitStance {
  return resetCamera ? 'broadcast' : current;
}

/** Resolves the initial camera mode when another player begins a stroke. */
export function resolveWatchStrokeStartMode(watchStance: WaitStance): CameraMode {
  return watchStance;
}

/** Returns whether cue-ball impact should transition the camera into shot-follow mode. */
export function shouldStartStrokeFollow(params: {
  readonly currentMode: CameraMode;
  readonly isWatchingOther: boolean;
  readonly watchStance: WaitStance;
}): boolean {
  if (params.currentMode === 'overhead') return false;
  if (!params.isWatchingOther) return true;
  return params.watchStance === 'broadcast' && params.currentMode === 'broadcast';
}

/** Resolves the target camera mode when toggling watch stance mid-stroke. */
export function resolveWatchStrokeStanceMode(params: {
  readonly nextStance: WaitStance;
  readonly strokeFollowStarted: boolean;
  readonly hasStrokePreState: boolean;
}): CameraMode {
  if (params.nextStance === 'overhead' || params.nextStance === 'walk') {
    return params.nextStance;
  }
  return params.strokeFollowStarted && params.hasStrokePreState ? 'follow' : 'broadcast';
}

export interface BroadcastCameraParams {
  readonly cueX: number;
  readonly cueZ: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly hasAim: boolean;
  readonly spec: TableSpec;
}

export interface BroadcastCameraPose {
  readonly pos: [number, number, number];
  readonly look: [number, number, number];
}

export function computeBroadcastCamera(params: BroadcastCameraParams): BroadcastCameraPose {
  const { cueX, cueZ, dirX, dirZ, hasAim, spec } = params;
  const limX = ROOM_HX - ROOM_MARGIN;
  const limZ = ROOM_HZ - ROOM_MARGIN;

  if (!hasAim) {
    return {
      pos: [
        THREE.MathUtils.clamp(-spec.hl - 1.15, -limX, limX),
        1.08,
        THREE.MathUtils.clamp(spec.hw + 0.98, -limZ, limZ),
      ],
      look: [cueX * 0.35, 0.04, cueZ * 0.35],
    };
  }

  const len = Math.hypot(dirX, dirZ);
  const ux = len > 1e-6 ? dirX / len : 1;
  const uz = len > 1e-6 ? dirZ / len : 0;

  const shooterEstX = THREE.MathUtils.clamp(cueX - ux * 1.38 + uz * 0.18, -limX, limX);
  const shooterEstZ = THREE.MathUtils.clamp(cueZ - uz * 1.38 - ux * 0.18, -limZ, limZ);
  const shooterEstY = 0.60;

  const candidateSpecs: readonly (readonly [number, number, number, number])[] = [
    [2.02, 0.72, 0.86, 0],
    [2.02, -0.72, 0.86, 0],
    [1.82, 1.28, 0.92, 1],
    [1.82, -1.28, 0.92, 1],
    [1.35, 1.65, 0.98, 2],
    [1.35, -1.65, 0.98, 2],
  ];

  let bestPos: [number, number, number] = [
    THREE.MathUtils.clamp(cueX - ux * 2.02 - uz * 0.72, -limX, limX),
    0.86,
    THREE.MathUtils.clamp(cueZ - uz * 2.02 + ux * 0.72, -limZ, limZ),
  ];
  let bestScore = -Infinity;

  for (const [d, lat, h, tier] of candidateSpecs) {
    const rawX = cueX - ux * d - uz * lat;
    const rawZ = cueZ - uz * d + ux * lat;
    const cx = THREE.MathUtils.clamp(rawX, -limX, limX);
    const cz = THREE.MathUtils.clamp(rawZ, -limZ, limZ);
    const wallClear = Math.min(limX - Math.abs(rawX), limZ - Math.abs(rawZ));
    const shooterDist = Math.hypot(cx - shooterEstX, h - shooterEstY, cz - shooterEstZ);
    const clampedPenalty = Math.hypot(cx - rawX, cz - rawZ);
    const safeBonus = shooterDist >= 0.95 ? 10 : shooterDist * 10;
    const score = safeBonus - tier * 1.2 + Math.min(0.6, wallClear) * 0.5 - clampedPenalty * 1.5;
    if (score > bestScore) {
      bestScore = score;
      bestPos = [cx, h, cz];
    }
  }

  return {
    pos: bestPos,
    look: [
      cueX + ux * 0.95,
      spec.ballR + 0.02,
      cueZ + uz * 0.95,
    ],
  };
}

export interface CameraFraming {
  fov: number;
  overheadRotate: boolean;
  overheadY: number;
  placeZoomScale: number;
}

export function computeCameraFraming(
  mode: CameraMode,
  aspect: number,
  spec: TableSpec,
  sightFocus: boolean,
): CameraFraming {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const baseOverheadY = Math.max(2.25, 2.95 * (spec.length / TABLE_SPECS.snooker12.length));

  if (safeAspect >= 1) {
    const fov =
      mode === 'down' ? (sightFocus ? 27 : 42)
      : mode === 'follow' ? 48
      : mode === 'broadcast' ? 50
      : 52;
    return {
      fov,
      overheadRotate: false,
      overheadY: baseOverheadY,
      placeZoomScale: 1,
    };
  }

  const invAspect = Math.min(2.25, 1 / Math.max(0.38, safeAspect));
  let fov: number;
  if (mode === 'down') {
    fov = sightFocus
      ? Math.min(46, Math.round(27 * Math.pow(invAspect, 0.58)))
      : Math.min(66, Math.round(42 * Math.pow(invAspect, 0.52)));
  } else if (mode === 'overhead') {
    fov = 52;
  } else {
    const baseFov = mode === 'follow' ? 48 : mode === 'broadcast' ? 50 : 52;
    fov = Math.min(68, Math.round(baseFov * Math.pow(invAspect, 0.42)));
  }

  const overheadRotate = safeAspect < 0.85;
  let overheadY = baseOverheadY;
  if (overheadRotate) {
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(52 * 0.5));
    const tanHalfH = tanHalfV * Math.max(0.35, safeAspect);
    const yForLength = ((spec.hl + spec.tableOut) * 1.28) / tanHalfV;
    const yForWidth = ((spec.hw + spec.tableOut) * 1.34) / tanHalfH;
    overheadY = Math.max(2.25, yForLength, yForWidth);
  }

  const placeZoomScale = overheadRotate
    ? Math.max(1, Math.min(1.42, 1 / Math.max(0.62, safeAspect * 1.25)))
    : 1;

  return { fov, overheadRotate, overheadY, placeZoomScale };
}

export class CameraRig {
  mode: CameraMode = 'menu';

  walkPos = new THREE.Vector3(-2.65, STAND_Y, 0.72);
  walkYaw = -0.25;
  walkPitch = -0.28;
  downDist = 0.94;
  downLift = 0.0;
  peekYaw = 0;
  peekLift = 0;
  peeking = false;
  sightFocus = false;

  private spec: TableSpec = TABLE_SPECS.snooker12;
  private aspect = 16 / 9;
  private currentFov = 52;
  private readonly pos = new THREE.Vector3(-2.9, 0.92, 0.95);
  private readonly look = new THREE.Vector3(0.2, 0, 0);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly desiredUp = new THREE.Vector3(0, 1, 0);
  private readonly shotOrigin = new THREE.Vector3();
  private readonly shotDir = new THREE.Vector3(1, 0, 0);
  private shotSideOffset = 0;
  private readonly broadcastCue = new THREE.Vector2(0, 0);
  private readonly broadcastDir = new THREE.Vector2(1, 0);
  private broadcastHasAim = false;
  private menuAngle = 2.65;
  private shotElapsed = 0;

  private readonly stage: Stage;

  constructor(stage: Stage) {
    this.stage = stage;
    if (this.stage.camera.aspect > 0 && Number.isFinite(this.stage.camera.aspect)) {
      this.aspect = this.stage.camera.aspect;
    }
    this.stage.camera.fov = this.currentFov;
    this.stage.camera.updateProjectionMatrix();
    this.stage.camera.position.copy(this.pos);
    this.stage.camera.lookAt(this.look);
  }

  setAspect(aspect: number): void {
    if (aspect > 0 && Number.isFinite(aspect)) {
      this.aspect = aspect;
      if (Math.abs(this.stage.camera.aspect - aspect) > 1e-6) {
        this.stage.camera.aspect = aspect;
        this.stage.camera.updateProjectionMatrix();
      }
    }
  }

  setTableSpec(spec: TableSpec): void {
    this.spec = spec;
    this.clampWalkPosition();
  }

  snap(pos: THREE.Vector3, look: THREE.Vector3): void {
    this.pos.copy(pos);
    this.look.copy(look);
    this.stage.camera.position.copy(pos);
    this.stage.camera.lookAt(look);
  }

  /** Aligns the standing player position behind a cue ball looking along `yaw`. */
  standBehind(cx: number, cz: number, yaw: number): void {
    const dx = Math.cos(yaw);
    const dz = Math.sin(yaw);
    this.walkPos.set(cx - dx * 1.45, STAND_Y, cz - dz * 1.45);
    this.clampWalkPosition();
    this.walkYaw = Math.atan2(cz - this.walkPos.z, cx - this.walkPos.x);
    this.walkPitch = -0.34;
  }

  beginShotFollow(cx: number, cz: number, dx: number, dz: number, sideOffset = 0): void {
    this.mode = 'follow';
    this.shotElapsed = 0;
    this.shotOrigin.set(cx, this.spec.ballR, cz);
    this.shotDir.set(dx, 0, dz);
    if (this.shotDir.lengthSq() > 1e-12) {
      this.shotDir.normalize();
    } else {
      this.shotDir.set(1, 0, 0);
    }

    const mag = Number.isFinite(sideOffset) ? Math.abs(sideOffset) : 0;
    if (mag > 0.01) {
      const limX = ROOM_HX - ROOM_MARGIN;
      const limZ = ROOM_HZ - ROOM_MARGIN;
      const baseX = cx - this.shotDir.x * 2.02;
      const baseZ = cz - this.shotDir.z * 2.02;
      const rightX = baseX - this.shotDir.z * mag;
      const rightZ = baseZ + this.shotDir.x * mag;
      const leftX = baseX + this.shotDir.z * mag;
      const leftZ = baseZ - this.shotDir.x * mag;
      const rightClear = Math.min(limX - Math.abs(rightX), limZ - Math.abs(rightZ));
      const leftClear = Math.min(limX - Math.abs(leftX), limZ - Math.abs(leftZ));
      this.shotSideOffset = rightClear >= leftClear ? mag : -mag;
    } else {
      this.shotSideOffset = 0;
    }
  }

  setBroadcastTarget(cx: number, cz: number, dx: number, dz: number, hasAim: boolean): void {
    this.broadcastCue.set(
      Number.isFinite(cx) ? cx : 0,
      Number.isFinite(cz) ? cz : 0,
    );
    const len = Math.hypot(dx, dz);
    if (len > 1e-6 && Number.isFinite(len)) {
      this.broadcastDir.set(dx / len, dz / len);
    }
    this.broadcastHasAim = hasAim && len > 1e-6 && Number.isFinite(len);
  }

  rotateWalk(dYaw: number, dPitch: number): void {
    this.walkYaw += dYaw;
    this.walkPitch = THREE.MathUtils.clamp(this.walkPitch + dPitch, -1.15, 0.45);
  }

  moveWalk(forward: number, right: number, dt: number): void {
    if (forward === 0 && right === 0) return;
    const speed = 2.35;
    const fx = Math.cos(this.walkYaw);
    const fz = Math.sin(this.walkYaw);
    const rx = -fz;
    const rz = fx;
    const len = Math.hypot(forward, right) || 1;
    this.walkPos.x += ((fx * forward + rx * right) / len) * speed * dt;
    this.walkPos.z += ((fz * forward + rz * right) / len) * speed * dt;
    this.clampWalkPosition();
  }

  panWalk(forwardMeters: number, rightMeters: number): void {
    if (forwardMeters === 0 && rightMeters === 0) return;
    const fx = Math.cos(this.walkYaw);
    const fz = Math.sin(this.walkYaw);
    const rx = -fz;
    const rz = fx;
    this.walkPos.x += fx * forwardMeters + rx * rightMeters;
    this.walkPos.z += fz * forwardMeters + rz * rightMeters;
    this.clampWalkPosition();
  }

  adjustDownZoom(delta: number): void {
    this.downDist = THREE.MathUtils.clamp(this.downDist + delta, 0.62, 1.55);
  }

  adjustDownLift(delta: number): void {
    this.downLift = THREE.MathUtils.clamp(this.downLift + delta, -0.035, 0.52);
  }

  setSightFocus(on: boolean): void {
    this.sightFocus = on;
  }

  toggleSightFocus(): boolean {
    this.sightFocus = !this.sightFocus;
    return this.sightFocus;
  }

  getFov(): number {
    return this.currentFov;
  }

  orbitPeek(dYaw: number, dLift: number): void {
    this.peeking = true;
    this.peekYaw = THREE.MathUtils.clamp(this.peekYaw + dYaw, -1.35, 1.35);
    this.peekLift = THREE.MathUtils.clamp(this.peekLift + dLift, -0.05, 0.75);
  }

  endPeek(): void {
    this.peeking = false;
  }

  resetDownView(): void {
    this.downLift = 0;
    this.peekYaw = 0;
    this.peekLift = 0;
    this.peeking = false;
    this.sightFocus = false;
  }

  getEyePosition(): [number, number, number] {
    return [this.pos.x, this.pos.y, this.pos.z];
  }

  update(
    dt: number,
    cueX: number,
    cueZ: number,
    aim: AimState,
    world: World,
    inHandZone: InHandZone = 'd',
  ): void {
    const safeDt = Math.min(dt, 0.05);
    if (this.stage.camera.aspect > 0 && Number.isFinite(this.stage.camera.aspect)) {
      this.aspect = this.stage.camera.aspect;
    }
    const spec = this.spec;
    const framing = computeCameraFraming(this.mode, this.aspect, spec, this.sightFocus);
    let lerpRate = 10;
    this.desiredUp.set(0, 1, 0);

    switch (this.mode) {
      case 'menu': {
        this.menuAngle += safeDt * 0.12;
        const rx = spec.hl + 1.26;
        const rz = spec.hw + 1.26;
        this.desiredPos.set(
          Math.cos(this.menuAngle) * rx,
          0.74 + Math.sin(this.menuAngle * 0.7) * 0.06,
          Math.sin(this.menuAngle) * rz,
        );
        this.desiredLook.set(0.18 * (spec.hl / TABLE_SPECS.snooker12.hl), 0.04, 0);
        lerpRate = 3.5;
        break;
      }
      case 'walk': {
        this.desiredPos.copy(this.walkPos);
        const cp = Math.cos(this.walkPitch);
        this.desiredLook.set(
          this.walkPos.x + Math.cos(this.walkYaw) * cp * 2.2,
          this.walkPos.y + Math.sin(this.walkPitch) * 2.2,
          this.walkPos.z + Math.sin(this.walkYaw) * cp * 2.2,
        );
        lerpRate = 16;
        break;
      }
      case 'down': {
        if (!this.peeking) {
          const back = 1 - Math.exp(-10 * safeDt);
          this.peekYaw *= 1 - back;
          this.peekLift *= 1 - back;
        }
        const viewYaw = aim.yaw + this.peekYaw;
        const dx = Math.cos(viewYaw);
        const dz = Math.sin(viewYaw);
        const aimDx = Math.cos(aim.yaw);
        const aimDz = Math.sin(aim.yaw);
        const oc = Math.sqrt(Math.max(0, 1 - aim.oa * aim.oa - aim.ob * aim.ob));
        const contactY = spec.ballR + spec.ballR * (aim.ob * Math.cos(aim.el) + oc * Math.sin(aim.el));
        const elevFactor = THREE.MathUtils.clamp((aim.el - 0.06) / 0.34, 0, 1);
        const baseDist = this.sightFocus ? Math.min(this.downDist, 0.84) : this.downDist;
        const dist =
          baseDist
          + elevFactor * 0.22
          + this.downLift * 0.45
          + this.peekLift * 0.35;
        const shaftY = contactY + Math.sin(aim.el) * dist;
        const chinClear = this.sightFocus ? 0.068 : 0.092;
        const rx = -aimDz;
        const rz = aimDx;
        const sideShift = aim.oa * spec.ballR * 0.45;
        const minEyeY = Math.max(0.11, shaftY + 0.048);
        const eyeY = THREE.MathUtils.clamp(
          shaftY + chinClear + this.downLift + this.peekLift,
          minEyeY,
          Math.max(1.05, minEyeY),
        );
        const lookAhead = THREE.MathUtils.lerp(1.45, 0.38, elevFactor);
        this.desiredPos.set(
          THREE.MathUtils.clamp(cueX + rx * sideShift - dx * dist, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN),
          eyeY,
          THREE.MathUtils.clamp(cueZ + rz * sideShift - dz * dist, -ROOM_HZ + ROOM_MARGIN, ROOM_HZ - ROOM_MARGIN),
        );
        this.desiredLook.set(
          cueX + rx * sideShift + aimDx * lookAhead,
          spec.ballR + 0.004,
          cueZ + rz * sideShift + aimDz * lookAhead,
        );
        lerpRate = 18;
        break;
      }
      case 'overhead': {
        this.desiredPos.set(0, framing.overheadY, 0.001);
        this.desiredLook.set(0, 0, 0);
        this.desiredUp.set(framing.overheadRotate ? 1 : 0, 0, framing.overheadRotate ? 0 : -1);
        lerpRate = 14;
        break;
      }
      case 'place': {
        if (inHandZone === 'anywhere') {
          if (framing.overheadRotate) {
            this.desiredPos.set(0, framing.overheadY, 0.001);
            this.desiredLook.set(0, 0, 0);
            this.desiredUp.set(1, 0, 0);
          } else {
            this.desiredPos.set(0, Math.max(2.1, spec.length * 0.8), spec.hw + 0.75);
            this.desiredLook.set(0, 0, 0);
          }
        } else if (inHandZone === 'kitchen') {
          const lookX = spec.lineX * 0.55;
          const s = framing.placeZoomScale;
          this.desiredPos.set(
            THREE.MathUtils.clamp(lookX + (-spec.hl - 0.68 - lookX) * s, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN),
            0.92 * s,
            0.001,
          );
          this.desiredLook.set(lookX, 0, 0);
        } else {
          const lookX = spec.lineX - 0.04;
          const s = framing.placeZoomScale;
          this.desiredPos.set(
            THREE.MathUtils.clamp(lookX + (-spec.hl - 0.5955 - lookX) * s, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN),
            0.96 * s,
            0.001,
          );
          this.desiredLook.set(lookX, 0, 0);
        }
        lerpRate = 10;
        break;
      }
      case 'follow': {
        this.shotElapsed += safeDt;
        let sumX = 0;
        let sumZ = 0;
        let wSum = 0;
        for (let i = 0; i < world.numBalls; i++) {
          const st = world.state[i];
          if (st !== ST_MOVE && st !== ST_AIR) continue;
          const speed = Math.hypot(world.vel[i * 3], world.vel[i * 3 + 2]);
          const weight = 0.3 + speed;
          sumX += world.pos[i * 3] * weight;
          sumZ += world.pos[i * 3 + 2] * weight;
          wSum += weight;
        }
        const focusX = wSum > 0 ? sumX / wSum : this.shotOrigin.x + this.shotDir.x * 0.7;
        const focusZ = wSum > 0 ? sumZ / wSum : this.shotOrigin.z + this.shotDir.z * 0.7;
        const lift = Math.min(1, this.shotElapsed / 0.65);
        const hasSideOffset = Math.abs(this.shotSideOffset) > 0.01;
        const back = hasSideOffset ? 2.02 + lift * 0.55 : 1.35 + lift * 0.72;
        const height = hasSideOffset ? 0.86 + lift * 0.44 : 0.32 + lift * 0.68;
        const sideMag = Math.abs(this.shotSideOffset);
        const lateral = hasSideOffset
          ? Math.sign(this.shotSideOffset) * THREE.MathUtils.lerp(sideMag, Math.min(sideMag, 0.45), lift)
          : 0;
        const camX = this.shotOrigin.x - this.shotDir.x * back - this.shotDir.z * lateral;
        const camZ = this.shotOrigin.z - this.shotDir.z * back + this.shotDir.x * lateral;
        this.desiredPos.set(
          THREE.MathUtils.clamp(camX, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN),
          height,
          THREE.MathUtils.clamp(camZ, -ROOM_HZ + ROOM_MARGIN, ROOM_HZ - ROOM_MARGIN),
        );
        this.desiredLook.set(
          THREE.MathUtils.lerp(this.shotOrigin.x + this.shotDir.x * 0.85, focusX, lift * 0.75),
          0.02,
          THREE.MathUtils.lerp(this.shotOrigin.z + this.shotDir.z * 0.85, focusZ, lift * 0.75),
        );
        lerpRate = 4.2;
        break;
      }
      case 'broadcast': {
        const bc = computeBroadcastCamera({
          cueX: this.broadcastHasAim ? this.broadcastCue.x : cueX,
          cueZ: this.broadcastHasAim ? this.broadcastCue.y : cueZ,
          dirX: this.broadcastDir.x,
          dirZ: this.broadcastDir.y,
          hasAim: this.broadcastHasAim,
          spec,
        });
        this.desiredPos.set(bc.pos[0], bc.pos[1], bc.pos[2]);
        this.desiredLook.set(bc.look[0], bc.look[1], bc.look[2]);
        lerpRate = this.broadcastHasAim ? 9.0 : 6.0;
        break;
      }
    }

    const alpha = 1 - Math.exp(-lerpRate * safeDt);
    this.pos.lerp(this.desiredPos, alpha);
    this.look.lerp(this.desiredLook, alpha);
    this.up.lerp(this.desiredUp, alpha).normalize();

    const targetFov = framing.fov;
    this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-10 * safeDt));
    if (Math.abs(this.stage.camera.fov - this.currentFov) > 0.01) {
      this.stage.camera.fov = this.currentFov;
      this.stage.camera.updateProjectionMatrix();
    }

    this.stage.setCanopyVisible(this.pos.y < 1.02 && this.mode !== 'overhead');

    this.stage.camera.up.copy(this.up);
    this.stage.camera.position.copy(this.pos);
    this.stage.camera.lookAt(this.look);
  }

  private clampWalkPosition(): void {
    const tableKeepX = this.spec.hl + this.spec.tableOut + 0.24;
    const tableKeepZ = this.spec.hw + this.spec.tableOut + 0.24;
    this.walkPos.x = THREE.MathUtils.clamp(this.walkPos.x, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN);
    this.walkPos.z = THREE.MathUtils.clamp(this.walkPos.z, -ROOM_HZ + ROOM_MARGIN, ROOM_HZ - ROOM_MARGIN);
    this.walkPos.y = STAND_Y;

    if (Math.abs(this.walkPos.x) < tableKeepX && Math.abs(this.walkPos.z) < tableKeepZ) {
      const dx = tableKeepX - Math.abs(this.walkPos.x);
      const dz = tableKeepZ - Math.abs(this.walkPos.z);
      if (dx < dz) {
        this.walkPos.x = Math.sign(this.walkPos.x || -1) * tableKeepX;
      } else {
        this.walkPos.z = Math.sign(this.walkPos.z || 1) * tableKeepZ;
      }
    }

    const trophyClear = TROPHY_TABLE_R + 0.24;
    const tdx = this.walkPos.x - TROPHY_TABLE_X;
    const tdz = this.walkPos.z - TROPHY_TABLE_Z;
    const tDist = Math.hypot(tdx, tdz);
    if (tDist < trophyClear) {
      if (tDist > 1e-6) {
        this.walkPos.x = THREE.MathUtils.clamp(
          TROPHY_TABLE_X + (tdx / tDist) * trophyClear,
          -ROOM_HX + ROOM_MARGIN,
          ROOM_HX - ROOM_MARGIN,
        );
        this.walkPos.z = THREE.MathUtils.clamp(
          TROPHY_TABLE_Z + (tdz / tDist) * trophyClear,
          -ROOM_HZ + ROOM_MARGIN,
          ROOM_HZ - ROOM_MARGIN,
        );
      } else {
        this.walkPos.z = TROPHY_TABLE_Z + trophyClear;
      }
    }
  }
}
