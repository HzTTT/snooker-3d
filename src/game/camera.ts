import * as THREE from 'three';

import { ROOM_HX, ROOM_HZ } from '../../shared/constants.ts';
import { ST_AIR, ST_MOVE } from '../../shared/physics.ts';
import type { World } from '../../shared/physics.ts';
import { TABLE_SPECS } from '../../shared/variants.ts';
import type { InHandZone, TableSpec } from '../../shared/variants.ts';
export interface CameraStagePort {
  readonly camera: THREE.PerspectiveCamera;
  setCanopyVisible(visible: boolean): void;
}
import { TROPHY_TABLE_R, TROPHY_TABLE_X, TROPHY_TABLE_Z } from '../../shared/smartZones.ts';
import type { AimState, TableStance, WaitStance } from './types.ts';

const ROOM_MARGIN = 0.42;
const STAND_Y = 0.84;
const WALK_SPEED = 2.35;

export type CameraMode = 'menu' | 'walk' | 'down' | 'overhead' | 'place' | 'follow' | 'broadcast';

export interface StandingPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch: number;
}

export interface WalkAimDerivationParams {
  readonly walkPos: readonly [number, number, number];
  readonly walkYaw: number;
  readonly walkPitch: number;
  readonly cueX: number;
  readonly cueZ: number;
  readonly spec: TableSpec;
  readonly ballsXz?: readonly number[];
  readonly ballsOn?: readonly boolean[];
  readonly legalTargets?: readonly number[];
}

export interface WalkSwayState {
  readonly walkSpeed: number;
  readonly walkPhase: number;
  readonly pitch: number;
}

interface CameraTransitionState {
  active: boolean;
  elapsed: number;
  duration: number;
  fromPos: THREE.Vector3;
  fromLook: THREE.Vector3;
  fromUp: THREE.Vector3;
  fromFov: number;
  fromMode: CameraMode;
  toMode: CameraMode;
}

interface PreAimWalkSnapshot {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly entryAimYaw: number;
}

function wrapAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function segmentIntersectsRectXZ(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  hx: number,
  hz: number,
): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (x0 < -hx || x0 > hx) return false;
  } else {
    let tx1 = (-hx - x0) / dx;
    let tx2 = (hx - x0) / dx;
    if (tx1 > tx2) {
      const tmp = tx1;
      tx1 = tx2;
      tx2 = tmp;
    }
    tMin = Math.max(tMin, tx1);
    tMax = Math.min(tMax, tx2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-8) {
    if (z0 < -hz || z0 > hz) return false;
  } else {
    let tz1 = (-hz - z0) / dz;
    let tz2 = (hz - z0) / dz;
    if (tz1 > tz2) {
      const tmp = tz1;
      tz1 = tz2;
      tz2 = tmp;
    }
    tMin = Math.max(tMin, tz1);
    tMax = Math.min(tMax, tz2);
    if (tMin > tMax) return false;
  }

  return tMax >= tMin;
}

function clampStandingXZ(x: number, z: number, spec: TableSpec): [number, number] {
  const tableKeepX = spec.hl + spec.tableOut + 0.24;
  const tableKeepZ = spec.hw + spec.tableOut + 0.24;
  let cx = THREE.MathUtils.clamp(x, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN);
  let cz = THREE.MathUtils.clamp(z, -ROOM_HZ + ROOM_MARGIN, ROOM_HZ - ROOM_MARGIN);

  if (Math.abs(cx) < tableKeepX && Math.abs(cz) < tableKeepZ) {
    const dx = tableKeepX - Math.abs(cx);
    const dz = tableKeepZ - Math.abs(cz);
    if (dx < dz) {
      cx = Math.sign(cx || -1) * tableKeepX;
    } else {
      cz = Math.sign(cz || 1) * tableKeepZ;
    }
  }

  const trophyClear = TROPHY_TABLE_R + 0.24;
  const tdx = cx - TROPHY_TABLE_X;
  const tdz = cz - TROPHY_TABLE_Z;
  const tDist = Math.hypot(tdx, tdz);
  if (tDist < trophyClear) {
    if (tDist > 1e-6) {
      cx = THREE.MathUtils.clamp(
        TROPHY_TABLE_X + (tdx / tDist) * trophyClear,
        -ROOM_HX + ROOM_MARGIN,
        ROOM_HX - ROOM_MARGIN,
      );
      cz = THREE.MathUtils.clamp(
        TROPHY_TABLE_Z + (tdz / tDist) * trophyClear,
        -ROOM_HZ + ROOM_MARGIN,
        ROOM_HZ - ROOM_MARGIN,
      );
    } else {
      cz = TROPHY_TABLE_Z + trophyClear;
    }
  }

  return [cx, cz];
}

function defaultTransitionDuration(fromMode: CameraMode, toMode: CameraMode): number {
  if (fromMode === 'walk' && toMode === 'down') return 0.42;
  if (fromMode === 'down' && toMode === 'walk') return 0.36;
  if (
    (fromMode === 'walk' && toMode === 'overhead')
    || (fromMode === 'overhead' && toMode === 'walk')
  ) {
    return 0.38;
  }
  return 0.30;
}

/** Normalizes any table stance selection into a valid non-hitting watch stance. */
export function normalizeWatchStance(stance: TableStance): WaitStance {
  if (stance === 'overhead') return 'overhead';
  if (stance === 'walk') return 'walk';
  return 'broadcast';
}

/** Resolves the watch stance when returning to a non-hitting phase after a shot or room sync. */
export function resolveWatchReturnStance(
  current: WaitStance,
  resetCamera: boolean,
  role: 'player' | 'spectator' = 'player',
): WaitStance {
  if (!resetCamera) return current;
  return role === 'spectator' ? 'broadcast' : 'walk';
}

/** Resolves the initial stance when a player's aim turn begins without forcing down. */
export function resolveAimEntryStance(currentPosture: TableStance): 'walk' | 'overhead' {
  return currentPosture === 'overhead' ? 'overhead' : 'walk';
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
  readonly isReplay?: boolean;
}): boolean {
  if (params.currentMode === 'overhead' || params.currentMode === 'walk') return false;
  if (!params.isWatchingOther) {
    return params.isReplay === true && params.currentMode === 'down';
  }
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

/** Computes a valid standing pose behind the cue ball along `yaw`. */
export function computeStandingBehindPose(
  cx: number,
  cz: number,
  yaw: number,
  spec: TableSpec,
): StandingPose {
  const dx = Math.cos(yaw);
  const dz = Math.sin(yaw);
  const [x, z] = clampStandingXZ(cx - dx * 1.45, cz - dz * 1.45, spec);
  return {
    x,
    y: STAND_Y,
    z,
    yaw: Math.atan2(cz - z, cx - x),
    pitch: -0.34,
  };
}

/** Derives the initial cue aim yaw from the player's current standing position and gaze ray. */
export function deriveAimYawFromWalk(params: WalkAimDerivationParams): number {
  const { walkPos, walkYaw, walkPitch, cueX, cueZ, spec, ballsXz, ballsOn, legalTargets } = params;
  const toCueX = cueX - walkPos[0];
  const toCueZ = cueZ - walkPos[2];
  const toCueLen = Math.hypot(toCueX, toCueZ);
  const toCueYaw = toCueLen > 1e-6 ? Math.atan2(toCueZ, toCueX) : walkYaw;

  const lookX = Math.cos(walkYaw);
  const lookZ = Math.sin(walkYaw);
  const alignDot = toCueLen > 1e-4
    ? (toCueX / toCueLen) * lookX + (toCueZ / toCueLen) * lookZ
    : 1;

  const cp = Math.cos(walkPitch);
  const rayDirX = lookX * cp;
  const rayDirY = Math.sin(walkPitch);
  const rayDirZ = lookZ * cp;
  if (rayDirY < -0.02) {
    const t = (spec.ballR - walkPos[1]) / rayDirY;
    if (t > 0) {
      let hx = THREE.MathUtils.clamp(walkPos[0] + rayDirX * t, -spec.hl, spec.hl);
      let hz = THREE.MathUtils.clamp(walkPos[2] + rayDirZ * t, -spec.hw, spec.hw);
      let snappedToBall = false;
      if (ballsXz && ballsOn && legalTargets) {
        let bestDist = 0.18;
        let bestX = hx;
        let bestZ = hz;
        for (const b of legalTargets) {
          if (!ballsOn[b]) continue;
          const bx = ballsXz[b * 2];
          const bz = ballsXz[b * 2 + 1];
          const d = Math.hypot(bx - hx, bz - hz);
          if (d < bestDist) {
            bestDist = d;
            bestX = bx;
            bestZ = bz;
            snappedToBall = true;
          }
        }
        hx = bestX;
        hz = bestZ;
      }
      const cueToHitX = hx - cueX;
      const cueToHitZ = hz - cueZ;
      const cueToHitDist = Math.hypot(cueToHitX, cueToHitZ);
      if (snappedToBall && cueToHitDist > 1e-3) {
        return Math.atan2(cueToHitZ, cueToHitX);
      }
      const hitBehindCue = cueToHitX * (walkPos[0] - cueX) + cueToHitZ * (walkPos[2] - cueZ) > 0;
      if (alignDot >= 0.85 || cueToHitDist <= 0.18 || (hitBehindCue && alignDot > 0.3)) {
        return toCueYaw;
      }
      if (cueToHitDist > 0.18) {
        return Math.atan2(cueToHitZ, cueToHitX);
      }
    }
  }

  return toCueYaw;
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
  private walkInitialized = false;
  private walkSpeed = 0;
  private walkPhase = 0;
  private walkMoved = false;
  private downBlend = 0;
  private drawBack = 0;
  private preAimWalk: PreAimWalkSnapshot | null = null;
  private readonly transition: CameraTransitionState = {
    active: false,
    elapsed: 0,
    duration: 0.3,
    fromPos: new THREE.Vector3(),
    fromLook: new THREE.Vector3(),
    fromUp: new THREE.Vector3(0, 1, 0),
    fromFov: 52,
    fromMode: 'menu',
    toMode: 'menu',
  };

  private readonly stage: CameraStagePort;

  constructor(stage: CameraStagePort) {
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
    this.transition.active = false;
    this.downBlend = this.mode === 'down' ? 1 : 0;
    this.pos.copy(pos);
    this.look.copy(look);
    this.stage.camera.position.copy(pos);
    this.stage.camera.lookAt(look);
  }

  /** Aligns the standing player position behind a cue ball looking along `yaw`. */
  standBehind(cx: number, cz: number, yaw: number): void {
    const pose = computeStandingBehindPose(cx, cz, yaw, this.spec);
    this.walkPos.set(pose.x, pose.y, pose.z);
    this.walkYaw = pose.yaw;
    this.walkPitch = pose.pitch;
  }

  resetWalkInitialized(): void {
    this.walkInitialized = false;
    this.preAimWalk = null;
    this.transition.active = false;
    this.downBlend = 0;
    this.walkSpeed = 0;
  }

  seedWalkIfNeeded(cx: number, cz: number, yaw: number, force = false): void {
    if (!force && this.walkInitialized) return;
    this.standBehind(cx, cz, yaw);
    this.walkInitialized = true;
  }

  transitionTo(nextMode: CameraMode, durationSec?: number): void {
    if (nextMode === this.mode) return;
    this.transition.fromPos.copy(this.pos);
    this.transition.fromLook.copy(this.look);
    this.transition.fromUp.copy(this.up).normalize();
    this.transition.fromFov = this.currentFov;
    this.transition.fromMode = this.mode;
    this.transition.toMode = nextMode;
    this.transition.elapsed = 0;
    this.transition.duration = durationSec ?? defaultTransitionDuration(this.mode, nextMode);
    this.transition.active = true;
    this.mode = nextMode;
  }

  enterDownFromWalk(entryAimYaw: number): void {
    this.preAimWalk = {
      x: this.walkPos.x,
      z: this.walkPos.z,
      yaw: this.walkYaw,
      pitch: this.walkPitch,
      entryAimYaw,
    };
    this.resetDownView();
    this.transitionTo('down', 0.42);
  }

  exitDownToWalk(cx: number, cz: number, currentAimYaw: number): void {
    if (
      this.preAimWalk
      && Math.abs(wrapAngleRad(currentAimYaw - this.preAimWalk.entryAimYaw)) < 0.25
    ) {
      this.walkPos.set(this.preAimWalk.x, STAND_Y, this.preAimWalk.z);
      this.clampWalkPosition();
      this.walkYaw = this.preAimWalk.yaw;
      this.walkPitch = this.preAimWalk.pitch;
    } else {
      this.standBehind(cx, cz, currentAimYaw);
    }
    this.walkInitialized = true;
    this.preAimWalk = null;
    this.transitionTo('walk', 0.36);
  }

  beginShotStandUp(cx: number, cz: number, dx: number, dz: number): void {
    const yaw = Math.hypot(dx, dz) > 1e-6 ? Math.atan2(dz, dx) : this.walkYaw;
    const pose = computeStandingBehindPose(cx, cz, yaw, this.spec);
    this.walkPos.set(pose.x, pose.y, pose.z);
    this.walkYaw = pose.yaw;
    this.walkPitch = -0.26;
    this.walkInitialized = true;
    this.preAimWalk = null;
    this.setSightFocus(false);
    this.transitionTo('walk', 0.55);
  }

  getDownBlend(): number {
    return this.downBlend;
  }

  getWalkSway(): WalkSwayState {
    return {
      walkSpeed: this.walkSpeed,
      walkPhase: this.walkPhase,
      pitch: this.walkPitch,
    };
  }

  isTransitioning(): boolean {
    return this.transition.active;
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
    const fx = Math.cos(this.walkYaw);
    const fz = Math.sin(this.walkYaw);
    const rx = -fz;
    const rz = fx;
    const len = Math.hypot(forward, right) || 1;
    const step = WALK_SPEED * dt;
    this.walkPos.x += ((fx * forward + rx * right) / len) * step;
    this.walkPos.z += ((fz * forward + rz * right) / len) * step;
    this.clampWalkPosition();
    this.walkMoved = true;
    this.walkSpeed = WALK_SPEED;
    this.walkPhase += Math.max(0, step) * 2.4;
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
    const dist = Math.hypot(forwardMeters, rightMeters);
    this.walkMoved = true;
    this.walkSpeed = Math.min(WALK_SPEED, dist * 18);
    this.walkPhase += dist * 2.4;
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
    this.drawBack = 0;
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
    drawTension = 0,
  ): void {
    const safeDt = Math.min(dt, 0.05);
    if (this.stage.camera.aspect > 0 && Number.isFinite(this.stage.camera.aspect)) {
      this.aspect = this.stage.camera.aspect;
    }
    const spec = this.spec;
    const framing = computeCameraFraming(this.mode, this.aspect, spec, this.sightFocus);
    let lerpRate = 10;
    this.desiredUp.set(0, 1, 0);
    if (this.mode !== 'down') {
      this.drawBack *= Math.exp(-12 * safeDt);
    }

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
        const targetDraw = Number.isFinite(drawTension) ? THREE.MathUtils.clamp(drawTension, 0, 1) : 0;
        const drawRate = 1 - Math.exp(-12 * safeDt);
        this.drawBack += (targetDraw - this.drawBack) * drawRate;
        const dist =
          baseDist
          + elevFactor * 0.22
          + this.downLift * 0.45
          + this.peekLift * 0.35
          + this.drawBack * 0.048;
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

    if (!this.walkMoved) {
      this.walkSpeed *= Math.exp(-12 * safeDt);
      if (this.walkSpeed < 0.01) this.walkSpeed = 0;
    }
    this.walkMoved = false;

    if (this.transition.active) {
      this.transition.elapsed += safeDt;
      const rawT = this.transition.duration > 1e-6
        ? Math.min(1, this.transition.elapsed / this.transition.duration)
        : 1;
      const isEaseOut =
        this.transition.fromMode === 'down' && this.transition.toMode === 'walk';
      const ease = isEaseOut
        ? 1 - Math.pow(1 - rawT, 3)
        : rawT < 0.5
          ? 4 * rawT * rawT * rawT
          : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

      this.pos.lerpVectors(this.transition.fromPos, this.desiredPos, ease);
      this.look.lerpVectors(this.transition.fromLook, this.desiredLook, ease);
      this.up.lerpVectors(this.transition.fromUp, this.desiredUp, ease).normalize();
      this.currentFov = THREE.MathUtils.lerp(this.transition.fromFov, framing.fov, ease);

      const isWalkDownArc =
        (this.transition.fromMode === 'walk' && this.transition.toMode === 'down')
        || (this.transition.fromMode === 'down' && this.transition.toMode === 'walk');
      if (
        isWalkDownArc
        && segmentIntersectsRectXZ(
          this.transition.fromPos.x,
          this.transition.fromPos.z,
          this.desiredPos.x,
          this.desiredPos.z,
          spec.hl + spec.tableOut,
          spec.hw + spec.tableOut,
        )
      ) {
        this.pos.y = Math.max(this.pos.y, 0.36 + 0.32 * Math.sin(Math.PI * rawT));
      }

      if (this.transition.fromMode === 'walk' && this.transition.toMode === 'down') {
        this.downBlend = ease;
      } else if (this.transition.fromMode === 'down' && this.transition.toMode === 'walk') {
        this.downBlend = 1 - ease;
      } else {
        this.downBlend = this.mode === 'down' ? 1 : 0;
      }

      if (rawT >= 1) {
        this.transition.active = false;
        this.downBlend = this.mode === 'down' ? 1 : 0;
      }
    } else {
      const alpha = 1 - Math.exp(-lerpRate * safeDt);
      this.pos.lerp(this.desiredPos, alpha);
      this.look.lerp(this.desiredLook, alpha);
      this.up.lerp(this.desiredUp, alpha).normalize();

      const targetFov = framing.fov;
      this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-10 * safeDt));
      this.downBlend = this.mode === 'down' ? 1 : 0;
    }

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
    const [cx, cz] = clampStandingXZ(this.walkPos.x, this.walkPos.z, this.spec);
    this.walkPos.x = cx;
    this.walkPos.z = cz;
    this.walkPos.y = STAND_Y;
  }
}
