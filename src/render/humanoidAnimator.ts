import * as THREE from 'three';

import type { TableSpec } from '../../shared/variants.ts';
import { clampOutsideTable } from '../../shared/smartZones.ts';
import {
  createEmptySampledClipPose,
  getActiveHumanoidClipLibrary,
} from './animationRetarget.ts';
import type { HumanoidClipLibrary, HumanoidClipName, SampledClipPose } from './animationRetarget.ts';
import { clamp } from './kinematicsMath.ts';

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

export interface FootLockResult {
  readonly leftFootTarget: THREE.Vector3;
  readonly rightFootTarget: THREE.Vector3;
  readonly leftPlantWeight: number;
  readonly rightPlantWeight: number;
  readonly hipBobY: number;
  readonly hipSwayLat: number;
  readonly torsoYawOverlay: number;
  readonly torsoPitchOverlay: number;
  readonly leftArmSwing: number;
  readonly rightArmSwing: number;
  readonly usedClip: HumanoidClipName | null;
}

export interface FootLockStepParams {
  readonly dt: number;
  readonly rootX: number;
  readonly rootZ: number;
  readonly yaw: number;
  readonly speed: number;
  readonly walkPhase: number;
  readonly ankleY: number;
  readonly stanceHalfWidth: number;
  readonly strideScale: number;
  readonly footLiftHeight: number;
  readonly clipName: HumanoidClipName;
  readonly tableMargin: number;
  readonly spec: TableSpec;
  readonly lib?: HumanoidClipLibrary | null;
}

/**
 * Synchronizes retargeted VRMA locomotion clips with ground travel via Root Motion
 * and pins planted stance feet in world space to eliminate foot sliding.
 */
export class FootLockLocomotionSolver {
  private initialized = false;
  private clipTime = 0;
  private prevRootX = 0;
  private prevRootZ = 0;
  private leftLocked = false;
  private rightLocked = false;
  private leftLockWeight = 0;
  private rightLockWeight = 0;
  private readonly leftAnchor = new THREE.Vector3();
  private readonly rightAnchor = new THREE.Vector3();
  private readonly sample: SampledClipPose = createEmptySampledClipPose();

  reset(): void {
    this.initialized = false;
    this.clipTime = 0;
    this.leftLocked = false;
    this.rightLocked = false;
    this.leftLockWeight = 0;
    this.rightLockWeight = 0;
  }

  step(params: FootLockStepParams): FootLockResult {
    const lib = params.lib ?? getActiveHumanoidClipLibrary();
    const safeDt = Number.isFinite(params.dt) && params.dt > 0 ? Math.min(0.08, params.dt) : 0;

    if (!this.initialized) {
      this.prevRootX = params.rootX;
      this.prevRootZ = params.rootZ;
      this.initialized = true;
    }

    const travel = Math.hypot(params.rootX - this.prevRootX, params.rootZ - this.prevRootZ);
    this.prevRootX = params.rootX;
    this.prevRootZ = params.rootZ;

    if (travel > 0.65) {
      this.leftLocked = false;
      this.rightLocked = false;
      this.leftLockWeight = 0;
      this.rightLockWeight = 0;
    }

    const c = Math.cos(params.yaw);
    const s = Math.sin(params.yaw);
    const fwdX = c;
    const fwdZ = s;
    const leftX = s;
    const leftZ = -c;

    const meta = lib?.getMeta(params.clipName) ?? null;
    const avgSpeed = meta && meta.avgSpeedMps > 0.2 ? meta.avgSpeedMps : 1.55;
    const effectiveSpeed = safeDt > 0 ? Math.max(params.speed, travel / safeDt) : params.speed;
    if (effectiveSpeed > 0.04 && safeDt > 0) {
      const rootRate = clamp(effectiveSpeed / avgSpeed, 0.25, 1.85);
      this.clipTime += safeDt * rootRate;
    } else if (meta && meta.duration > 0) {
      this.clipTime = ((params.walkPhase / (Math.PI * 2)) % 1 + 1) % 1 * meta.duration;
    }

    let usedClip: HumanoidClipName | null = null;
    let hipBobY = 0;
    let hipSwayLat = 0;
    let torsoYawOverlay = 0;
    let torsoPitchOverlay = 0;
    let leftArmSwing = 0;
    let rightArmSwing = 0;
    let leftPlantedNow = false;
    let rightPlantedNow = false;
    let leftStrideOffset = 0;
    let rightStrideOffset = 0;
    let leftLift = 0;
    let rightLift = 0;

    const walkFactor = clamp(params.speed / 1.55, 0, 1);

    if (lib && lib.sampleClip(params.clipName, this.clipTime, this.sample)) {
      usedClip = params.clipName;
      const sample = this.sample;
      hipBobY = clamp(sample.hipsOffset.y, -0.045, 0.035) * walkFactor;
      hipSwayLat = clamp(sample.hipsOffset.x, -0.035, 0.035) * walkFactor;

      const lThigh = new THREE.Vector3(0, -0.43, 0).applyQuaternion(sample.boneLocalQuat.leftUpperLeg);
      const lShin = new THREE.Vector3(0, -0.42, 0).applyQuaternion(
        sample.boneLocalQuat.leftUpperLeg.clone().multiply(sample.boneLocalQuat.leftLowerLeg),
      );
      const rThigh = new THREE.Vector3(0, -0.43, 0).applyQuaternion(sample.boneLocalQuat.rightUpperLeg);
      const rShin = new THREE.Vector3(0, -0.42, 0).applyQuaternion(
        sample.boneLocalQuat.rightUpperLeg.clone().multiply(sample.boneLocalQuat.rightLowerLeg),
      );

      const maxSwing = params.strideScale * clamp(0.28 + walkFactor * 0.72, 0.25, 1.15);
      leftStrideOffset = clamp((lThigh.z + lShin.z) * 0.85, -maxSwing, maxSwing);
      rightStrideOffset = clamp((rThigh.z + rShin.z) * 0.85, -maxSwing, maxSwing);

      const lRawLift = Math.max(0, (lThigh.y + lShin.y) + 0.845);
      const rRawLift = Math.max(0, (rThigh.y + rShin.y) + 0.845);
      leftLift = clamp(lRawLift * 1.15, 0, params.footLiftHeight) * walkFactor;
      rightLift = clamp(rRawLift * 1.15, 0, params.footLiftHeight) * walkFactor;

      leftPlantedNow = sample.leftFootPlanted || leftLift < 0.008;
      rightPlantedNow = sample.rightFootPlanted || rightLift < 0.008;

      const chestEuler = new THREE.Euler().setFromQuaternion(sample.boneLocalQuat.chest, 'YXZ');
      torsoYawOverlay = clamp(chestEuler.y, -0.22, 0.22) * walkFactor;
      torsoPitchOverlay = clamp(chestEuler.x, -0.08, 0.14) * walkFactor;
      leftArmSwing = clamp(-leftStrideOffset * 0.52, -0.15, 0.15);
      rightArmSwing = clamp(-rightStrideOffset * 0.52, -0.15, 0.15);
    } else {
      const sPhase = Math.sin(params.walkPhase);
      const cPhase = Math.cos(params.walkPhase);
      const stride = params.strideScale * clamp(params.speed / 1.8, 0.2, 1.0);
      leftStrideOffset = sPhase * stride;
      rightStrideOffset = -sPhase * stride;
      leftLift = Math.max(0, cPhase) * params.footLiftHeight * walkFactor;
      rightLift = Math.max(0, -cPhase) * params.footLiftHeight * walkFactor;
      hipBobY = -Math.abs(sPhase) * 0.016 * walkFactor;
      hipSwayLat = sPhase * 0.012 * walkFactor;
      torsoYawOverlay = -sPhase * 0.08 * walkFactor;
      leftArmSwing = -sPhase * 0.13 * walkFactor;
      rightArmSwing = sPhase * 0.13 * walkFactor;
      leftPlantedNow = leftLift < 0.008;
      rightPlantedNow = rightLift < 0.008;
    }

    const computeFootPos = (sideSign: 1 | -1, strideOff: number, liftY: number): THREE.Vector3 => {
      const rawX = params.rootX + leftX * (sideSign * params.stanceHalfWidth) + fwdX * strideOff;
      const rawZ = params.rootZ + leftZ * (sideSign * params.stanceHalfWidth) + fwdZ * strideOff;
      const [sx, sz] = clampOutsideTable(rawX, rawZ, params.spec, params.tableMargin);
      return new THREE.Vector3(sx, params.ankleY + liftY, sz);
    };

    const leftKin = computeFootPos(1, leftStrideOffset, leftLift);
    const rightKin = computeFootPos(-1, rightStrideOffset, rightLift);

    const releaseRate = safeDt > 0 ? 1 - Math.exp(-safeDt / 0.036) : 1;
    const maxAnchorReach = Math.max(0.42, params.strideScale * 1.9);

    const updateLock = (
      planted: boolean,
      kin: THREE.Vector3,
      wasLocked: boolean,
      weight: number,
      anchor: THREE.Vector3,
    ): { locked: boolean; weight: number; out: THREE.Vector3 } => {
      if (params.speed < 0.04 || safeDt === 0) {
        return { locked: false, weight: 0, out: kin };
      }
      let locked = wasLocked;
      let nextW = weight;
      const distFromRoot = Math.hypot(anchor.x - params.rootX, anchor.z - params.rootZ);
      if (planted && (!locked || distFromRoot > maxAnchorReach)) {
        anchor.set(kin.x, params.ankleY, kin.z);
        locked = true;
      } else if (!planted) {
        locked = false;
      }

      if (locked) {
        nextW = 1;
      } else {
        nextW += (0 - nextW) * releaseRate;
      }
      if (nextW < 0.01) {
        return { locked, weight: 0, out: kin };
      }
      const [ax, az] = clampOutsideTable(anchor.x, anchor.z, params.spec, params.tableMargin);
      anchor.x = ax;
      anchor.z = az;
      const out = kin.clone().lerp(anchor, nextW);
      out.y = Math.max(params.ankleY, out.y);
      return { locked, weight: nextW, out };
    };

    const lRes = updateLock(leftPlantedNow, leftKin, this.leftLocked, this.leftLockWeight, this.leftAnchor);
    const rRes = updateLock(rightPlantedNow, rightKin, this.rightLocked, this.rightLockWeight, this.rightAnchor);
    this.leftLocked = lRes.locked;
    this.leftLockWeight = lRes.weight;
    this.rightLocked = rRes.locked;
    this.rightLockWeight = rRes.weight;

    return {
      leftFootTarget: lRes.out,
      rightFootTarget: rRes.out,
      leftPlantWeight: lRes.weight,
      rightPlantWeight: rRes.weight,
      hipBobY,
      hipSwayLat,
      torsoYawOverlay,
      torsoPitchOverlay,
      leftArmSwing,
      rightArmSwing,
      usedClip,
    };
  }
}

export interface StanceMotionWarpInput {
  readonly startPos: readonly [number, number];
  readonly startYaw: number;
  readonly targetPos: readonly [number, number];
  readonly targetYaw: number;
  readonly progress: number;
  readonly spec: TableSpec;
  readonly tableMargin: number;
}

export interface StanceMotionWarpResult {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly spinePitchScale: number;
  readonly hipDropOffset: number;
}

function wrapAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

/**
 * Motion Warping for stance entry & cushion alignment: maps clip progress [0..1]
 * onto exact target world coordinates and yaw while keeping root strictly outside table.
 */
export function evaluateStanceMotionWarp(input: StanceMotionWarpInput): StanceMotionWarpResult {
  const u = smoothstep01(input.progress);
  const rawX = input.startPos[0] + (input.targetPos[0] - input.startPos[0]) * u;
  const rawZ = input.startPos[1] + (input.targetPos[1] - input.startPos[1]) * u;
  const [x, z] = clampOutsideTable(rawX, rawZ, input.spec, input.tableMargin);
  const dYaw = wrapAngle(input.targetYaw - input.startYaw);
  const yaw = input.startYaw + dYaw * u;
  const dropU = smoothstep01((input.progress - 0.14) / 0.86);
  return {
    x,
    z,
    yaw,
    spinePitchScale: dropU,
    hipDropOffset: -0.08 * dropU,
  };
}
