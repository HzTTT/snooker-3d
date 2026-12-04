import * as THREE from 'three';

import { BED_HEIGHT } from '../../shared/constants.ts';
import { CUE_LENGTH } from '../../shared/cue.ts';
import type { TableSpec } from '../../shared/variants.ts';
import type { ResolvedSeatMotion } from '../game/avatarMotion.ts';
import { computeBridgePlacement } from '../game/bridge.ts';
import type { BridgePlacement } from '../game/bridge.ts';
import { ARMCHAIR_SEAT_H, clampOutsideTable } from '../game/smartZones.ts';

export const HUMANOID_BONES = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'leftEye',
  'rightEye',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
] as const;

export type HumanoidBoneName = (typeof HUMANOID_BONES)[number];

export const HUMANOID_PARENTS: Readonly<Record<HumanoidBoneName, HumanoidBoneName | null>> = {
  hips: null,
  spine: 'hips',
  chest: 'spine',
  neck: 'chest',
  head: 'neck',
  leftEye: 'head',
  rightEye: 'head',
  leftShoulder: 'chest',
  leftUpperArm: 'leftShoulder',
  leftLowerArm: 'leftUpperArm',
  leftHand: 'leftLowerArm',
  rightShoulder: 'chest',
  rightUpperArm: 'rightShoulder',
  rightLowerArm: 'rightUpperArm',
  rightHand: 'rightLowerArm',
  leftUpperLeg: 'hips',
  leftLowerLeg: 'leftUpperLeg',
  leftFoot: 'leftLowerLeg',
  rightUpperLeg: 'hips',
  rightLowerLeg: 'rightUpperLeg',
  rightFoot: 'rightLowerLeg',
};

export const UPPER_BODY_MASK: ReadonlySet<HumanoidBoneName> = new Set<HumanoidBoneName>([
  'spine',
  'chest',
  'neck',
  'head',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
]);

export const AVATAR_DIMENSIONS = {
  floorY: -BED_HEIGHT,
  ankleHeight: 0.08,
  shinLen: 0.42,
  thighLen: 0.43,
  hipHalfWidth: 0.105,
  spineLen: 0.23,
  chestLen: 0.24,
  neckLen: 0.09,
  headRadius: 0.105,
  shoulderHalfWidth: 0.205,
  upperArmLen: 0.295,
  forearmLen: 0.265,
  handLen: 0.095,
} as const;

const HIP_TO_SPINE_Y = 0.07;
const CLAVICLE_ROOT_X = 0.045;
const CLAVICLE_LEN = AVATAR_DIMENSIONS.shoulderHalfWidth - CLAVICLE_ROOT_X;
const SHOULDER_CHEST_Y = AVATAR_DIMENSIONS.chestLen - 0.035;
const ANKLE_Y = AVATAR_DIMENSIONS.floorY + AVATAR_DIMENSIONS.ankleHeight;
const MAX_ARM_LEN = AVATAR_DIMENSIONS.upperArmLen + AVATAR_DIMENSIONS.forearmLen;
const MAX_LEG_LEN = AVATAR_DIMENSIONS.thighLen + AVATAR_DIMENSIONS.shinLen;

export const HUMANOID_LOCAL_OFFSETS: Readonly<Record<HumanoidBoneName, readonly [number, number, number]>> = {
  hips: [0, 0, 0],
  spine: [0, HIP_TO_SPINE_Y, 0],
  chest: [0, AVATAR_DIMENSIONS.spineLen, 0],
  neck: [0, AVATAR_DIMENSIONS.chestLen, 0],
  head: [0, AVATAR_DIMENSIONS.neckLen, 0],
  leftEye: [0.032, 0.095, 0.088],
  rightEye: [-0.032, 0.095, 0.088],
  leftShoulder: [CLAVICLE_ROOT_X, SHOULDER_CHEST_Y, 0.008],
  leftUpperArm: [CLAVICLE_LEN, 0, 0],
  leftLowerArm: [0, AVATAR_DIMENSIONS.upperArmLen, 0],
  leftHand: [0, AVATAR_DIMENSIONS.forearmLen, 0],
  rightShoulder: [-CLAVICLE_ROOT_X, SHOULDER_CHEST_Y, 0.008],
  rightUpperArm: [-CLAVICLE_LEN, 0, 0],
  rightLowerArm: [0, AVATAR_DIMENSIONS.upperArmLen, 0],
  rightHand: [0, AVATAR_DIMENSIONS.forearmLen, 0],
  leftUpperLeg: [AVATAR_DIMENSIONS.hipHalfWidth, 0, 0],
  leftLowerLeg: [0, AVATAR_DIMENSIONS.thighLen, 0],
  leftFoot: [0, AVATAR_DIMENSIONS.shinLen, 0],
  rightUpperLeg: [-AVATAR_DIMENSIONS.hipHalfWidth, 0, 0],
  rightLowerLeg: [0, AVATAR_DIMENSIONS.thighLen, 0],
  rightFoot: [0, AVATAR_DIMENSIONS.shinLen, 0],
};

export type PropSpaceId = 'aimSlide' | 'chalkUpright' | 'idleRest' | 'chairSide';

export interface PropSpaceWeights {
  readonly aimSlide: number;
  readonly chalkUpright: number;
  readonly idleRest: number;
  readonly chairSide: number;
}

export interface SolvedPropTransform {
  readonly pos: THREE.Vector3;
  readonly quat: THREE.Quaternion;
  readonly visible: boolean;
}

export interface SolvedAvatarPose {
  readonly rootPos: THREE.Vector3;
  readonly boneWorldPos: Readonly<Record<HumanoidBoneName, THREE.Vector3>>;
  readonly boneWorldQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>;
  readonly boneLocalQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>;
  readonly spinePitchRad: number;
  readonly propWeights: PropSpaceWeights;
  readonly cue: {
    readonly tipPos: THREE.Vector3;
    readonly dir: THREE.Vector3;
    readonly roll: number;
    readonly visible: boolean;
  };
  readonly chalkCube: SolvedPropTransform;
  readonly restProp: {
    readonly tipPos: THREE.Vector3;
    readonly dir: THREE.Vector3;
    readonly visible: boolean;
    readonly spider: boolean;
  };
}

export interface TwoBoneIKResult {
  readonly mid: THREE.Vector3;
  readonly end: THREE.Vector3;
  readonly reached: boolean;
}

export const DEFAULT_HALF_LIFE = 0.085;
const SPRING_HALF_LIFE_K = 1.6783469900166605;
const PROP_BLEND_TAU = 0.11;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOOK_MAX_YAW = 1.15;
const LOOK_MAX_PITCH = 0.55;

const _basisMat = new THREE.Matrix4();
const _tmpX = new THREE.Vector3();
const _tmpY = new THREE.Vector3();
const _tmpZ = new THREE.Vector3();
const _tmpOff = new THREE.Vector3();
const _tmpQ1 = new THREE.Quaternion();
const _tmpQ2 = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function quatFromYAndHintZ(axisY: THREE.Vector3, hintZ: THREE.Vector3, out = new THREE.Quaternion()): THREE.Quaternion {
  _tmpY.copy(axisY);
  if (_tmpY.lengthSq() < 1e-10) _tmpY.set(0, 1, 0);
  else _tmpY.normalize();

  _tmpZ.copy(hintZ).addScaledVector(_tmpY, -hintZ.dot(_tmpY));
  if (_tmpZ.lengthSq() < 1e-8) {
    if (Math.abs(_tmpY.y) < 0.9) _tmpZ.set(0, 1, 0);
    else _tmpZ.set(0, 0, 1);
    _tmpZ.addScaledVector(_tmpY, -_tmpZ.dot(_tmpY));
  }
  _tmpZ.normalize();
  _tmpX.crossVectors(_tmpY, _tmpZ).normalize();
  _tmpZ.crossVectors(_tmpX, _tmpY).normalize();
  _basisMat.makeBasis(_tmpX, _tmpY, _tmpZ);
  return out.setFromRotationMatrix(_basisMat).normalize();
}

function quatFromYAndHintX(axisY: THREE.Vector3, hintX: THREE.Vector3, out = new THREE.Quaternion()): THREE.Quaternion {
  _tmpY.copy(axisY);
  if (_tmpY.lengthSq() < 1e-10) _tmpY.set(0, 1, 0);
  else _tmpY.normalize();

  _tmpX.copy(hintX).addScaledVector(_tmpY, -hintX.dot(_tmpY));
  if (_tmpX.lengthSq() < 1e-8) {
    if (Math.abs(_tmpY.x) < 0.9) _tmpX.set(1, 0, 0);
    else _tmpX.set(0, 0, 1);
    _tmpX.addScaledVector(_tmpY, -_tmpX.dot(_tmpY));
  }
  _tmpX.normalize();
  _tmpZ.crossVectors(_tmpX, _tmpY).normalize();
  _tmpX.crossVectors(_tmpY, _tmpZ).normalize();
  _basisMat.makeBasis(_tmpX, _tmpY, _tmpZ);
  return out.setFromRotationMatrix(_basisMat).normalize();
}

function yawToBasis(yaw: number): { fwd: THREE.Vector3; left: THREE.Vector3; right: THREE.Vector3 } {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    fwd: new THREE.Vector3(c, 0, s),
    left: new THREE.Vector3(s, 0, -c),
    right: new THREE.Vector3(-s, 0, c),
  };
}

export function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  lenA: number,
  lenB: number,
  poleHint: THREE.Vector3,
): TwoBoneIKResult {
  const diff = target.clone().sub(root);
  const rawDist = diff.length();
  const minDist = Math.abs(lenA - lenB) + 1e-4;
  const maxDist = lenA + lenB - 1e-4;
  const reached = rawDist <= lenA + lenB + 1e-4 && rawDist >= Math.abs(lenA - lenB) - 1e-4;
  const dist = clamp(rawDist, minDist, maxDist);

  const dir = rawDist > 1e-7 ? diff.multiplyScalar(1 / rawDist) : new THREE.Vector3(0, -1, 0);
  const cosAlpha = clamp((lenA * lenA + dist * dist - lenB * lenB) / (2 * lenA * dist), -1, 1);
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  const pole = poleHint.clone().addScaledVector(dir, -poleHint.dot(dir));
  if (pole.lengthSq() < 1e-8) {
    if (Math.abs(dir.y) < 0.9) pole.set(0, 1, 0);
    else pole.set(1, 0, 0);
    pole.addScaledVector(dir, -pole.dot(dir));
  }
  pole.normalize();

  const mid = root
    .clone()
    .addScaledVector(dir, lenA * cosAlpha)
    .addScaledVector(pole, lenA * sinAlpha);
  const end = root.clone().addScaledVector(dir, dist);

  return { mid, end, reached };
}

function computeForwardKinematics(
  rootPos: THREE.Vector3,
  boneLocalQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>,
): {
  boneWorldPos: Record<HumanoidBoneName, THREE.Vector3>;
  boneWorldQuat: Record<HumanoidBoneName, THREE.Quaternion>;
} {
  const boneWorldPos = {} as Record<HumanoidBoneName, THREE.Vector3>;
  const boneWorldQuat = {} as Record<HumanoidBoneName, THREE.Quaternion>;

  for (const name of HUMANOID_BONES) {
    const parent = HUMANOID_PARENTS[name];
    if (!parent) {
      boneWorldPos[name] = rootPos.clone();
      boneWorldQuat[name] = boneLocalQuat[name].clone().normalize();
    } else {
      const off = HUMANOID_LOCAL_OFFSETS[name];
      const pPos = boneWorldPos[parent];
      const pQuat = boneWorldQuat[parent];
      boneWorldPos[name] = _tmpOff.set(off[0], off[1], off[2]).applyQuaternion(pQuat).add(pPos).clone();
      boneWorldQuat[name] = pQuat.clone().multiply(boneLocalQuat[name]).normalize();
    }
  }

  return { boneWorldPos, boneWorldQuat };
}

function deriveLocalQuats(
  boneWorldQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>,
): Record<HumanoidBoneName, THREE.Quaternion> {
  const boneLocalQuat = {} as Record<HumanoidBoneName, THREE.Quaternion>;
  for (const name of HUMANOID_BONES) {
    const parent = HUMANOID_PARENTS[name];
    if (!parent) {
      boneLocalQuat[name] = boneWorldQuat[name].clone().normalize();
    } else {
      boneLocalQuat[name] = boneWorldQuat[parent].clone().invert().multiply(boneWorldQuat[name]).normalize();
    }
  }
  return boneLocalQuat;
}

function measureSpinePitch(chestQuat: THREE.Quaternion, refFwdXZ: THREE.Vector3): number {
  const chestUp = new THREE.Vector3(0, 1, 0).applyQuaternion(chestQuat);
  const fwd = new THREE.Vector3(refFwdXZ.x, 0, refFwdXZ.z);
  if (fwd.lengthSq() < 1e-8) fwd.set(1, 0, 0);
  else fwd.normalize();
  return Math.atan2(chestUp.dot(fwd), chestUp.y);
}

function blendPropWeights(
  targetId: PropSpaceId,
  prev: PropSpaceWeights | null | undefined,
  dt: number,
): PropSpaceWeights {
  const tgt: PropSpaceWeights = {
    aimSlide: targetId === 'aimSlide' ? 1 : 0,
    chalkUpright: targetId === 'chalkUpright' ? 1 : 0,
    idleRest: targetId === 'idleRest' ? 1 : 0,
    chairSide: targetId === 'chairSide' ? 1 : 0,
  };
  if (!prev || !(dt > 0) || !Number.isFinite(dt)) {
    return tgt;
  }
  const alpha = 1 - Math.exp(-clamp(dt, 0, 0.25) / PROP_BLEND_TAU);
  const aimSlide = prev.aimSlide + (tgt.aimSlide - prev.aimSlide) * alpha;
  const chalkUpright = prev.chalkUpright + (tgt.chalkUpright - prev.chalkUpright) * alpha;
  const idleRest = prev.idleRest + (tgt.idleRest - prev.idleRest) * alpha;
  const chairSide = prev.chairSide + (tgt.chairSide - prev.chairSide) * alpha;
  const sum = aimSlide + chalkUpright + idleRest + chairSide;
  if (sum <= 1e-8) return tgt;
  return {
    aimSlide: aimSlide / sum,
    chalkUpright: chalkUpright / sum,
    idleRest: idleRest / sum,
    chairSide: chairSide / sum,
  };
}

function computeCueAimFrame(
  motion: ResolvedSeatMotion,
  spec: TableSpec,
): { ax: number; az: number; cueTip: THREE.Vector3; cueDir: THREE.Vector3 } {
  const hl = Math.hypot(motion.aimDirX, motion.aimDirZ);
  const ax = hl > 1e-6 ? motion.aimDirX / hl : 1;
  const az = hl > 1e-6 ? motion.aimDirZ / hl : 0;
  const ce = Math.cos(motion.aimEl);
  const se = Math.sin(motion.aimEl);
  const oc = Math.sqrt(Math.max(0, 1 - motion.aimOa * motion.aimOa - motion.aimOb * motion.aimOb));
  const cueDir = new THREE.Vector3(ce * ax, -se, ce * az).normalize();

  const r = spec.ballR;
  const px = motion.aimCueX + r * (-motion.aimOa * az + motion.aimOb * se * ax - oc * cueDir.x);
  const py = r + r * (motion.aimOb * ce - oc * cueDir.y);
  const pz = motion.aimCueZ + r * (motion.aimOa * ax + motion.aimOb * se * az - oc * cueDir.z);
  const cueTip = new THREE.Vector3(
    px - cueDir.x * motion.pull,
    py - cueDir.y * motion.pull,
    pz - cueDir.z * motion.pull,
  );
  return { ax, az, cueTip, cueDir };
}

function clampFootToLegReach(
  hipPos: THREE.Vector3,
  footX: number,
  footZ: number,
  footY: number,
  spec: TableSpec,
  tableMargin: number,
): THREE.Vector3 {
  let [fx, fz] = clampOutsideTable(footX, footZ, spec, tableMargin);
  const dy = hipPos.y - footY;
  const maxReach = MAX_LEG_LEN * 0.975;
  const maxHoriz = Math.sqrt(Math.max(0.0025, maxReach * maxReach - dy * dy));
  const dx = fx - hipPos.x;
  const dz = fz - hipPos.z;
  const hDist = Math.hypot(dx, dz);
  if (hDist > maxHoriz && hDist > 1e-6) {
    const scale = maxHoriz / hDist;
    fx = hipPos.x + dx * scale;
    fz = hipPos.z + dz * scale;
    [fx, fz] = clampOutsideTable(fx, fz, spec, tableMargin);
  }
  return new THREE.Vector3(fx, Math.max(ANKLE_Y, footY), fz);
}

function solveTorsoChain(
  rootPos: THREE.Vector3,
  hipsQuat: THREE.Quaternion,
  spinePitch: number,
  torsoTurnYaw: number,
  torsoRoll: number,
  pitchFwdDir: THREE.Vector3,
): {
  spinePos: THREE.Vector3;
  spineQuat: THREE.Quaternion;
  chestPos: THREE.Vector3;
  chestQuat: THREE.Quaternion;
  neckPos: THREE.Vector3;
  neckQuat: THREE.Quaternion;
  headPos: THREE.Vector3;
  headQuat: THREE.Quaternion;
  leftShoulderPos: THREE.Vector3;
  leftShoulderQuat: THREE.Quaternion;
  leftUpperArmPos: THREE.Vector3;
  rightShoulderPos: THREE.Vector3;
  rightShoulderQuat: THREE.Quaternion;
  rightUpperArmPos: THREE.Vector3;
} {
  const pFwd = new THREE.Vector3(pitchFwdDir.x, 0, pitchFwdDir.z);
  if (pFwd.lengthSq() < 1e-8) pFwd.set(1, 0, 0);
  else pFwd.normalize();
  const pLeft = new THREE.Vector3(pFwd.z, 0, -pFwd.x);

  const spinePos = new THREE.Vector3(0, HIP_TO_SPINE_Y, 0).applyQuaternion(hipsQuat).add(rootPos);

  const makeTiltedFrame = (pitch: number, yawOff: number, roll: number): THREE.Quaternion => {
    const cY = Math.cos(yawOff);
    const sY = Math.sin(yawOff);
    const yawedFwd = pFwd.clone().multiplyScalar(cY).addScaledVector(pLeft, -sY).normalize();
    const yawedLeft = pLeft.clone().multiplyScalar(cY).addScaledVector(pFwd, sY).normalize();
    const upDir = WORLD_UP.clone()
      .multiplyScalar(Math.cos(pitch))
      .addScaledVector(pFwd, Math.sin(pitch))
      .addScaledVector(yawedLeft, Math.sin(roll) * 0.5)
      .normalize();
    return quatFromYAndHintZ(upDir, yawedFwd);
  };

  const spineQuat = makeTiltedFrame(spinePitch * 0.45, torsoTurnYaw * 0.45, torsoRoll * 0.4);
  const chestPos = new THREE.Vector3(0, AVATAR_DIMENSIONS.spineLen, 0).applyQuaternion(spineQuat).add(spinePos);
  const chestQuat = makeTiltedFrame(spinePitch, torsoTurnYaw, torsoRoll);

  const neckPos = new THREE.Vector3(0, AVATAR_DIMENSIONS.chestLen, 0).applyQuaternion(chestQuat).add(chestPos);
  const neckQuat = chestQuat.clone();
  const headPos = new THREE.Vector3(0, AVATAR_DIMENSIONS.neckLen, 0).applyQuaternion(neckQuat).add(neckPos);
  const headQuat = neckQuat.clone();

  const leftShoulderPos = new THREE.Vector3(CLAVICLE_ROOT_X, SHOULDER_CHEST_Y, 0.008)
    .applyQuaternion(chestQuat)
    .add(chestPos);
  const rightShoulderPos = new THREE.Vector3(-CLAVICLE_ROOT_X, SHOULDER_CHEST_Y, 0.008)
    .applyQuaternion(chestQuat)
    .add(chestPos);
  const leftShoulderQuat = chestQuat.clone();
  const rightShoulderQuat = chestQuat.clone();
  const leftUpperArmPos = new THREE.Vector3(CLAVICLE_LEN, 0, 0)
    .applyQuaternion(leftShoulderQuat)
    .add(leftShoulderPos);
  const rightUpperArmPos = new THREE.Vector3(-CLAVICLE_LEN, 0, 0)
    .applyQuaternion(rightShoulderQuat)
    .add(rightShoulderPos);

  return {
    spinePos,
    spineQuat,
    chestPos,
    chestQuat,
    neckPos,
    neckQuat,
    headPos,
    headQuat,
    leftShoulderPos,
    leftShoulderQuat,
    leftUpperArmPos,
    rightShoulderPos,
    rightShoulderQuat,
    rightUpperArmPos,
  };
}

function applyClavicleAdjustment(
  chestQuat: THREE.Quaternion,
  shoulderPos: THREE.Vector3,
  isLeft: boolean,
  elevationRad: number,
  protractionRad: number,
): { shoulderQuat: THREE.Quaternion; upperArmPos: THREE.Vector3 } {
  const sign = isLeft ? 1 : -1;
  _tmpEuler.set(0, -sign * protractionRad, sign * elevationRad, 'YXZ');
  const localQ = _tmpQ1.setFromEuler(_tmpEuler);
  const shoulderQuat = chestQuat.clone().multiply(localQ).normalize();
  const upperArmPos = new THREE.Vector3(sign * CLAVICLE_LEN, 0, 0)
    .applyQuaternion(shoulderQuat)
    .add(shoulderPos);
  return { shoulderQuat, upperArmPos };
}

function solveArmQuaternions(
  shoulderPos: THREE.Vector3,
  targetPos: THREE.Vector3,
  poleHint: THREE.Vector3,
  handFwdHint?: THREE.Vector3,
): {
  upperArmQuat: THREE.Quaternion;
  lowerArmPos: THREE.Vector3;
  lowerArmQuat: THREE.Quaternion;
  handPos: THREE.Vector3;
  handQuat: THREE.Quaternion;
} {
  const ik = solveTwoBoneIK(
    shoulderPos,
    targetPos,
    AVATAR_DIMENSIONS.upperArmLen,
    AVATAR_DIMENSIONS.forearmLen,
    poleHint,
  );
  const upperDir = ik.mid.clone().sub(shoulderPos).normalize();
  const lowerDir = ik.end.clone().sub(ik.mid).normalize();
  const ab = ik.end.clone().sub(shoulderPos);
  if (ab.lengthSq() > 1e-8) ab.normalize();
  else ab.copy(upperDir);

  const orthoPole = poleHint.clone().addScaledVector(ab, -poleHint.dot(ab));
  if (orthoPole.lengthSq() < 1e-8) {
    if (Math.abs(ab.y) < 0.9) orthoPole.set(0, 1, 0);
    else orthoPole.set(1, 0, 0);
    orthoPole.addScaledVector(ab, -orthoPole.dot(ab));
  }
  orthoPole.normalize();
  const hingeX = new THREE.Vector3().crossVectors(ab, orthoPole).normalize();

  const upperArmQuat = quatFromYAndHintX(upperDir, hingeX);
  const lowerArmQuat = quatFromYAndHintX(lowerDir, hingeX);
  const handAxis = handFwdHint && handFwdHint.lengthSq() > 1e-6 ? handFwdHint.clone().normalize() : lowerDir;
  const handQuat = quatFromYAndHintX(handAxis, hingeX);

  return {
    upperArmQuat,
    lowerArmPos: ik.mid,
    lowerArmQuat,
    handPos: ik.end,
    handQuat,
  };
}

function solveLegQuaternions(
  hipPos: THREE.Vector3,
  anklePos: THREE.Vector3,
  kneePoleHint: THREE.Vector3,
  bodyRightX: THREE.Vector3,
  footFwdXZ: THREE.Vector3,
): {
  upperLegQuat: THREE.Quaternion;
  lowerLegPos: THREE.Vector3;
  lowerLegQuat: THREE.Quaternion;
  footPos: THREE.Vector3;
  footQuat: THREE.Quaternion;
} {
  const ik = solveTwoBoneIK(
    hipPos,
    anklePos,
    AVATAR_DIMENSIONS.thighLen,
    AVATAR_DIMENSIONS.shinLen,
    kneePoleHint,
  );
  const thighDir = ik.mid.clone().sub(hipPos).normalize();
  const shinDir = ik.end.clone().sub(ik.mid).normalize();

  const upperLegQuat = quatFromYAndHintX(thighDir, bodyRightX);
  const lowerLegQuat = quatFromYAndHintX(shinDir, bodyRightX);
  const footQuat = quatFromYAndHintZ(WORLD_UP, footFwdXZ);

  return {
    upperLegQuat,
    lowerLegPos: ik.mid,
    lowerLegQuat,
    footPos: ik.end,
    footQuat,
  };
}

function applyProceduralLookAt(
  boneWorldPos: Record<HumanoidBoneName, THREE.Vector3>,
  boneWorldQuat: Record<HumanoidBoneName, THREE.Quaternion>,
  gazeTarget: THREE.Vector3,
  baseNeckPitch: number,
  extraHeadRoll: number,
): void {
  const chestQuat = boneWorldQuat.chest;
  const neckPos = boneWorldPos.neck;
  const headEstPos = new THREE.Vector3(0, AVATAR_DIMENSIONS.neckLen + 0.08, 0)
    .applyQuaternion(chestQuat)
    .add(neckPos);

  const toTarget = gazeTarget.clone().sub(headEstPos);
  let yaw = 0;
  let pitch = 0;
  if (toTarget.lengthSq() > 1e-6) {
    const baseFrame = chestQuat.clone();
    if (Math.abs(baseNeckPitch) > 1e-6) {
      _tmpEuler.set(baseNeckPitch, 0, 0, 'YXZ');
      baseFrame.multiply(_tmpQ1.setFromEuler(_tmpEuler));
    }
    const localDir = toTarget.applyQuaternion(baseFrame.clone().invert()).normalize();
    yaw = clamp(Math.atan2(localDir.x, localDir.z), -LOOK_MAX_YAW, LOOK_MAX_YAW);
    const horiz = Math.hypot(localDir.x, localDir.z);
    pitch = clamp(Math.atan2(-localDir.y, horiz), -LOOK_MAX_PITCH, LOOK_MAX_PITCH);
  }

  _tmpEuler.set(pitch, yaw, 0, 'YXZ');
  const fullLook = new THREE.Quaternion().setFromEuler(_tmpEuler).normalize();
  const identQ = new THREE.Quaternion();
  const neckLook = identQ.clone().slerp(fullLook, 0.35).normalize();
  const headCumLook = identQ.clone().slerp(fullLook, 0.85).normalize();

  const neckBase = chestQuat.clone();
  if (Math.abs(baseNeckPitch) > 1e-6) {
    _tmpEuler.set(baseNeckPitch, 0, 0, 'YXZ');
    neckBase.multiply(_tmpQ1.setFromEuler(_tmpEuler)).normalize();
  }

  boneWorldQuat.neck = neckBase.clone().multiply(neckLook).normalize();
  boneWorldPos.head = new THREE.Vector3(0, AVATAR_DIMENSIONS.neckLen, 0)
    .applyQuaternion(boneWorldQuat.neck)
    .add(neckPos);

  boneWorldQuat.head = neckBase.clone().multiply(headCumLook).normalize();
  if (Math.abs(extraHeadRoll) > 1e-6) {
    _tmpEuler.set(0, 0, extraHeadRoll, 'YXZ');
    boneWorldQuat.head.multiply(_tmpQ1.setFromEuler(_tmpEuler)).normalize();
  }

  const eyeDelta = headCumLook.clone().invert().multiply(fullLook).normalize();
  boneWorldQuat.leftEye = boneWorldQuat.head.clone().multiply(eyeDelta).normalize();
  boneWorldQuat.rightEye = boneWorldQuat.head.clone().multiply(eyeDelta).normalize();
  boneWorldPos.leftEye = new THREE.Vector3(...HUMANOID_LOCAL_OFFSETS.leftEye)
    .applyQuaternion(boneWorldQuat.head)
    .add(boneWorldPos.head);
  boneWorldPos.rightEye = new THREE.Vector3(...HUMANOID_LOCAL_OFFSETS.rightEye)
    .applyQuaternion(boneWorldQuat.head)
    .add(boneWorldPos.head);
}

export function solveAvatarKinematics(
  motion: ResolvedSeatMotion,
  spec: TableSpec,
  bridge?: BridgePlacement | null,
  prevPropWeights?: PropSpaceWeights | null,
  dt = 0,
): SolvedAvatarPose {
  const isShooting =
    motion.activity === 'aiming'
    || motion.activity === 'feathering'
    || motion.activity === 'stroking';
  const isChalking = motion.activity === 'chalking';
  const isSeated = motion.activity === 'seated';
  const isWalking = motion.activity === 'walking';

  const boneWorldPos = {} as Record<HumanoidBoneName, THREE.Vector3>;
  const boneWorldQuat = {} as Record<HumanoidBoneName, THREE.Quaternion>;

  const { ax, az, cueTip: aimCueTip, cueDir: aimCueDir } = computeCueAimFrame(motion, spec);
  const emote = !isShooting && !isChalking ? motion.activeEmote : null;
  const emoteWeight = emote ? clamp(emote.weight, 0, 1) : 0;

  let rootPos = new THREE.Vector3();
  let refFwdXZ = new THREE.Vector3(Math.cos(motion.yaw), 0, Math.sin(motion.yaw));
  let baseNeckPitch = 0;
  let extraHeadRoll = 0;
  let gazePoint = new THREE.Vector3(motion.gazeTarget[0], motion.gazeTarget[1], motion.gazeTarget[2]);

  let restPropVisible = false;
  let restPropSpider = false;
  let restTipPos = new THREE.Vector3();
  let restDir = new THREE.Vector3(ax, 0, az).normalize();

  let chalkVisible = false;
  let chalkPos = new THREE.Vector3();
  let chalkQuat = new THREE.Quaternion();

  let targetPropSpace: PropSpaceId = 'idleRest';
  let cueRoll = 0;
  let cueVisible = true;

  let chalkTipAnchor = new THREE.Vector3();
  let chalkDirAnchor = new THREE.Vector3(0, 1, 0);
  let idleTipAnchor = new THREE.Vector3();
  let idleDirAnchor = new THREE.Vector3(0, 1, 0);
  let chairTipAnchor = new THREE.Vector3();
  let chairDirAnchor = new THREE.Vector3(0, 1, 0);

  if (isShooting) {
    targetPropSpace = 'aimSlide';
    const aimYaw = Math.atan2(az, ax);
    const { fwd: aimFwd, left: aimLeft, right: aimRight } = yawToBasis(aimYaw);
    refFwdXZ = aimFwd;
    gazePoint = aimCueTip.clone().addScaledVector(aimCueDir, 1.45);

    const bp =
      bridge
      ?? computeBridgePlacement({
        cueX: motion.aimCueX,
        cueZ: motion.aimCueZ,
        dx: ax,
        dz: az,
        el: motion.aimEl,
        oa: motion.aimOa,
        ob: motion.aimOb,
        spec,
        restPreference: motion.usingRest ? 'rest' : 'hand',
      });

    const bridgeTarget = new THREE.Vector3(bp.x, bp.surfaceY + bp.archHeight, bp.z);
    const useRest = motion.usingRest;

    if (!useRest) {
      let gripDist = clamp(1.02, 0.78, 1.38);
      let gripTarget = aimCueTip.clone().addScaledVector(aimCueDir, -gripDist);

      const idealBack = clamp(0.76 + 0.28 * motion.pull, 0.72, 0.90);
      let [hx, hz] = clampOutsideTable(
        bridgeTarget.x - ax * idealBack + az * 0.14,
        bridgeTarget.z - az * idealBack - ax * 0.14,
        spec,
        0.145,
      );
      const horizToBridge = Math.hypot(bridgeTarget.x - hx, bridgeTarget.z - hz);
      let hipsY = clamp(-0.01 - 0.12 * Math.max(0, horizToBridge - 0.74), -0.10, 0.01);
      let spinePitch = clamp(
        0.84 + 0.42 * (horizToBridge - 0.74) - 0.26 * clamp(motion.aimEl, 0, 0.35),
        0.74,
        1.08,
      );
      let leftProtract = 0.12;
      let rightProtract = 0.04;
      const stanceTurn = 0.38;

      let hipsQuat = quatFromYAndHintZ(WORLD_UP, yawToBasis(aimYaw + 0.20).fwd);
      let torso = solveTorsoChain(
        new THREE.Vector3(hx, hipsY, hz),
        hipsQuat,
        spinePitch,
        stanceTurn,
        0,
        aimFwd,
      );
      let leftClav = applyClavicleAdjustment(torso.chestQuat, torso.leftShoulderPos, true, -0.05, leftProtract);
      let rightClav = applyClavicleAdjustment(torso.chestQuat, torso.rightShoulderPos, false, 0.04, rightProtract);

      for (let iter = 0; iter < 5; iter++) {
        const distL = leftClav.upperArmPos.distanceTo(bridgeTarget);
        const distR = rightClav.upperArmPos.distanceTo(gripTarget);
        if (distL <= MAX_ARM_LEN - 0.012 && distR <= MAX_ARM_LEN - 0.012) break;

        if (distL > MAX_ARM_LEN - 0.012) {
          spinePitch = Math.min(1.14, spinePitch + 0.08);
          leftProtract = Math.min(0.32, leftProtract + 0.08);
          hipsY = Math.max(-0.14, hipsY - 0.03);
          const pullFrac = Math.min(0.12, distL - (MAX_ARM_LEN - 0.02));
          const toBx = bridgeTarget.x - hx;
          const toBz = bridgeTarget.z - hz;
          const bLen = Math.hypot(toBx, toBz);
          if (bLen > 1e-4) {
            [hx, hz] = clampOutsideTable(
              hx + (toBx / bLen) * pullFrac,
              hz + (toBz / bLen) * pullFrac,
              spec,
              0.145,
            );
          }
        }
        if (distR > MAX_ARM_LEN - 0.012) {
          rightProtract = Math.min(0.24, rightProtract + 0.08);
          const toGx = gripTarget.x - hx;
          const toGz = gripTarget.z - hz;
          const gLen = Math.hypot(toGx, toGz);
          if (gLen > 1e-4) {
            const shift = Math.min(0.08, distR - (MAX_ARM_LEN - 0.02));
            [hx, hz] = clampOutsideTable(hx + (toGx / gLen) * shift, hz + (toGz / gLen) * shift, spec, 0.145);
          }
        }

        torso = solveTorsoChain(
          new THREE.Vector3(hx, hipsY, hz),
          hipsQuat,
          spinePitch,
          stanceTurn,
          0,
          aimFwd,
        );
        leftClav = applyClavicleAdjustment(torso.chestQuat, torso.leftShoulderPos, true, -0.05, leftProtract);
        rightClav = applyClavicleAdjustment(torso.chestQuat, torso.rightShoulderPos, false, 0.04, rightProtract);
      }

      if (rightClav.upperArmPos.distanceTo(gripTarget) > MAX_ARM_LEN - 0.004) {
        const projS = clamp(
          aimCueTip.clone().sub(rightClav.upperArmPos).dot(aimCueDir),
          0.78,
          1.38,
        );
        gripDist = projS;
        gripTarget = aimCueTip.clone().addScaledVector(aimCueDir, -gripDist);
      }

      rootPos = new THREE.Vector3(hx, hipsY, hz);
      baseNeckPitch = -clamp(spinePitch * 0.42, 0.25, 0.48);

      boneWorldPos.hips = rootPos.clone();
      boneWorldQuat.hips = hipsQuat;
      boneWorldPos.spine = torso.spinePos;
      boneWorldQuat.spine = torso.spineQuat;
      boneWorldPos.chest = torso.chestPos;
      boneWorldQuat.chest = torso.chestQuat;
      boneWorldPos.neck = torso.neckPos;
      boneWorldQuat.neck = torso.neckQuat;
      boneWorldPos.head = torso.headPos;
      boneWorldQuat.head = torso.headQuat;
      boneWorldPos.leftShoulder = torso.leftShoulderPos;
      boneWorldQuat.leftShoulder = leftClav.shoulderQuat;
      boneWorldPos.leftUpperArm = leftClav.upperArmPos;
      boneWorldPos.rightShoulder = torso.rightShoulderPos;
      boneWorldQuat.rightShoulder = rightClav.shoulderQuat;
      boneWorldPos.rightUpperArm = rightClav.upperArmPos;

      const leftElbowPole = aimLeft.clone().multiplyScalar(0.75).addScaledVector(aimFwd, -0.45).addScaledVector(WORLD_UP, -0.22);
      const rightElbowPole = WORLD_UP.clone().multiplyScalar(0.92).addScaledVector(aimFwd, -0.35).addScaledVector(aimRight, 0.16);

      const leftArm = solveArmQuaternions(leftClav.upperArmPos, bridgeTarget, leftElbowPole, aimFwd);
      const rightArm = solveArmQuaternions(rightClav.upperArmPos, gripTarget, rightElbowPole, aimCueDir);

      boneWorldQuat.leftUpperArm = leftArm.upperArmQuat;
      boneWorldPos.leftLowerArm = leftArm.lowerArmPos;
      boneWorldQuat.leftLowerArm = leftArm.lowerArmQuat;
      boneWorldPos.leftHand = leftArm.handPos;
      boneWorldQuat.leftHand = leftArm.handQuat;

      boneWorldQuat.rightUpperArm = rightArm.upperArmQuat;
      boneWorldPos.rightLowerArm = rightArm.lowerArmPos;
      boneWorldQuat.rightLowerArm = rightArm.lowerArmQuat;
      boneWorldPos.rightHand = rightArm.handPos;
      boneWorldQuat.rightHand = rightArm.handQuat;

      const leftHipPos = new THREE.Vector3(AVATAR_DIMENSIONS.hipHalfWidth, 0, 0).applyQuaternion(hipsQuat).add(rootPos);
      const rightHipPos = new THREE.Vector3(-AVATAR_DIMENSIONS.hipHalfWidth, 0, 0).applyQuaternion(hipsQuat).add(rootPos);
      boneWorldPos.leftUpperLeg = leftHipPos;
      boneWorldPos.rightUpperLeg = rightHipPos;

      const leftFootTarget = clampFootToLegReach(
        leftHipPos,
        rootPos.x + aimFwd.x * 0.22 + aimLeft.x * 0.22,
        rootPos.z + aimFwd.z * 0.22 + aimLeft.z * 0.22,
        ANKLE_Y,
        spec,
        0.09,
      );
      const rightFootTarget = clampFootToLegReach(
        rightHipPos,
        rootPos.x - aimFwd.x * 0.22 + aimRight.x * 0.18,
        rootPos.z - aimFwd.z * 0.22 + aimRight.z * 0.18,
        ANKLE_Y,
        spec,
        0.09,
      );

      const hipsBasis = yawToBasis(aimYaw + 0.20);
      const leftLeg = solveLegQuaternions(leftHipPos, leftFootTarget, aimFwd, hipsBasis.right, aimFwd);
      const rightLeg = solveLegQuaternions(rightHipPos, rightFootTarget, hipsBasis.fwd, hipsBasis.right, hipsBasis.fwd);

      boneWorldQuat.leftUpperLeg = leftLeg.upperLegQuat;
      boneWorldPos.leftLowerLeg = leftLeg.lowerLegPos;
      boneWorldQuat.leftLowerLeg = leftLeg.lowerLegQuat;
      boneWorldPos.leftFoot = leftLeg.footPos;
      boneWorldQuat.leftFoot = leftLeg.footQuat;

      boneWorldQuat.rightUpperLeg = rightLeg.upperLegQuat;
      boneWorldPos.rightLowerLeg = rightLeg.lowerLegPos;
      boneWorldQuat.rightLowerLeg = rightLeg.lowerLegQuat;
      boneWorldPos.rightFoot = rightLeg.footPos;
      boneWorldQuat.rightFoot = rightLeg.footQuat;
    } else {
      restPropVisible = true;
      restPropSpider = bp.posture === 'rest-spider';
      restTipPos = bridgeTarget.clone();

      const sAng = 0.08;
      const rAx = ax * Math.cos(sAng) - az * Math.sin(sAng);
      const rAz = ax * Math.sin(sAng) + az * Math.cos(sAng);
      const restEl = Math.max(0.06, motion.aimEl * 0.65);
      restDir = new THREE.Vector3(Math.cos(restEl) * rAx, -Math.sin(restEl), Math.cos(restEl) * rAz).normalize();

      const buttAnchor = aimCueTip.clone().addScaledVector(aimCueDir, -1.24);
      const [hx, hz] = clampOutsideTable(
        buttAnchor.x - ax * 0.20 + az * 0.14,
        buttAnchor.z - az * 0.20 - ax * 0.14,
        spec,
        0.16,
      );
      const hipsY = 0.03;
      rootPos = new THREE.Vector3(hx, hipsY, hz);

      const spinePitch = clamp(0.32 + 0.06 * clamp(bp.reachDist - 0.5, 0, 0.6), 0.28, 0.42);
      const stanceTurn = 0.22;
      const hipsQuat = quatFromYAndHintZ(WORLD_UP, yawToBasis(aimYaw + 0.14).fwd);
      const torso = solveTorsoChain(rootPos, hipsQuat, spinePitch, stanceTurn, 0, aimFwd);
      const leftClav = applyClavicleAdjustment(torso.chestQuat, torso.leftShoulderPos, true, 0.02, 0.08);
      const rightClav = applyClavicleAdjustment(torso.chestQuat, torso.rightShoulderPos, false, 0.08, 0.06);

      baseNeckPitch = -spinePitch * 0.35;

      boneWorldPos.hips = rootPos.clone();
      boneWorldQuat.hips = hipsQuat;
      boneWorldPos.spine = torso.spinePos;
      boneWorldQuat.spine = torso.spineQuat;
      boneWorldPos.chest = torso.chestPos;
      boneWorldQuat.chest = torso.chestQuat;
      boneWorldPos.neck = torso.neckPos;
      boneWorldQuat.neck = torso.neckQuat;
      boneWorldPos.head = torso.headPos;
      boneWorldQuat.head = torso.headQuat;
      boneWorldPos.leftShoulder = torso.leftShoulderPos;
      boneWorldQuat.leftShoulder = leftClav.shoulderQuat;
      boneWorldPos.leftUpperArm = leftClav.upperArmPos;
      boneWorldPos.rightShoulder = torso.rightShoulderPos;
      boneWorldQuat.rightShoulder = rightClav.shoulderQuat;
      boneWorldPos.rightUpperArm = rightClav.upperArmPos;

      const projRestS = clamp(
        restTipPos.clone().sub(leftClav.upperArmPos).dot(restDir) + 0.22,
        0.92,
        1.88,
      );
      let leftTarget = restTipPos.clone().addScaledVector(restDir, -projRestS);
      if (leftTarget.distanceTo(leftClav.upperArmPos) > MAX_ARM_LEN - 0.03) {
        const dirL = leftTarget.clone().sub(leftClav.upperArmPos).normalize();
        leftTarget = leftClav.upperArmPos.clone().addScaledVector(dirL, MAX_ARM_LEN - 0.04);
      }

      const projGripS = clamp(
        aimCueTip.clone().sub(rightClav.upperArmPos).dot(aimCueDir) + 0.16,
        0.96,
        1.38,
      );
      let rightTarget = aimCueTip.clone().addScaledVector(aimCueDir, -projGripS);
      rightTarget.y = Math.max(rightTarget.y, 0.06);
      if (rightTarget.distanceTo(rightClav.upperArmPos) > MAX_ARM_LEN - 0.025) {
        const dirR = rightTarget.clone().sub(rightClav.upperArmPos).normalize();
        rightTarget = rightClav.upperArmPos.clone().addScaledVector(dirR, MAX_ARM_LEN - 0.03);
      }

      const leftElbowPole = aimLeft.clone().multiplyScalar(0.65).addScaledVector(aimFwd, -0.55).addScaledVector(WORLD_UP, -0.35);
      const rightElbowPole = WORLD_UP.clone().multiplyScalar(0.85).addScaledVector(aimFwd, -0.45).addScaledVector(aimRight, 0.28);

      const leftArm = solveArmQuaternions(leftClav.upperArmPos, leftTarget, leftElbowPole, restDir);
      const rightArm = solveArmQuaternions(rightClav.upperArmPos, rightTarget, rightElbowPole, aimCueDir);

      boneWorldQuat.leftUpperArm = leftArm.upperArmQuat;
      boneWorldPos.leftLowerArm = leftArm.lowerArmPos;
      boneWorldQuat.leftLowerArm = leftArm.lowerArmQuat;
      boneWorldPos.leftHand = leftArm.handPos;
      boneWorldQuat.leftHand = leftArm.handQuat;

      boneWorldQuat.rightUpperArm = rightArm.upperArmQuat;
      boneWorldPos.rightLowerArm = rightArm.lowerArmPos;
      boneWorldQuat.rightLowerArm = rightArm.lowerArmQuat;
      boneWorldPos.rightHand = rightArm.handPos;
      boneWorldQuat.rightHand = rightArm.handQuat;

      const leftHipPos = new THREE.Vector3(AVATAR_DIMENSIONS.hipHalfWidth, 0, 0).applyQuaternion(hipsQuat).add(rootPos);
      const rightHipPos = new THREE.Vector3(-AVATAR_DIMENSIONS.hipHalfWidth, 0, 0).applyQuaternion(hipsQuat).add(rootPos);
      boneWorldPos.leftUpperLeg = leftHipPos;
      boneWorldPos.rightUpperLeg = rightHipPos;

      const leftFootTarget = clampFootToLegReach(
        leftHipPos,
        rootPos.x + aimFwd.x * 0.14 + aimLeft.x * 0.18,
        rootPos.z + aimFwd.z * 0.14 + aimLeft.z * 0.18,
        ANKLE_Y,
        spec,
        0.10,
      );
      const rightFootTarget = clampFootToLegReach(
        rightHipPos,
        rootPos.x - aimFwd.x * 0.16 + aimRight.x * 0.16,
        rootPos.z - aimFwd.z * 0.16 + aimRight.z * 0.16,
        ANKLE_Y,
        spec,
        0.10,
      );

      const hipsBasis = yawToBasis(aimYaw + 0.14);
      const leftLeg = solveLegQuaternions(leftHipPos, leftFootTarget, aimFwd, hipsBasis.right, aimFwd);
      const rightLeg = solveLegQuaternions(rightHipPos, rightFootTarget, hipsBasis.fwd, hipsBasis.right, hipsBasis.fwd);

      boneWorldQuat.leftUpperLeg = leftLeg.upperLegQuat;
      boneWorldPos.leftLowerLeg = leftLeg.lowerLegPos;
      boneWorldQuat.leftLowerLeg = leftLeg.lowerLegQuat;
      boneWorldPos.leftFoot = leftLeg.footPos;
      boneWorldQuat.leftFoot = leftLeg.footQuat;

      boneWorldQuat.rightUpperLeg = rightLeg.upperLegQuat;
      boneWorldPos.rightLowerLeg = rightLeg.lowerLegPos;
      boneWorldQuat.rightLowerLeg = rightLeg.lowerLegQuat;
      boneWorldPos.rightFoot = rightLeg.footPos;
      boneWorldQuat.rightFoot = rightLeg.footQuat;
    }

    idleTipAnchor = boneWorldPos.rightHand.clone().add(new THREE.Vector3(0, 0.72, 0));
    idleDirAnchor = WORLD_UP.clone();
    chalkTipAnchor = aimCueTip.clone();
    chalkDirAnchor = aimCueDir.clone();
    chairTipAnchor = idleTipAnchor.clone();
    chairDirAnchor = WORLD_UP.clone();
  } else {
    const { fwd, left, right } = yawToBasis(motion.yaw);
    refFwdXZ = fwd;

    const [safeX, safeZ] = clampOutsideTable(motion.x, motion.z, spec, 0.16);
    const breath = Math.sin(motion.idleClock * 1.45);
    const walkBob = isWalking ? Math.abs(Math.sin(motion.walkPhase)) * 0.016 : 0;

    let hipsY: number;
    let baseSpinePitch: number;
    if (isSeated) {
      const seatOff = motion.slotSeatY > 0 ? motion.slotSeatY : ARMCHAIR_SEAT_H;
      hipsY = AVATAR_DIMENSIONS.floorY + seatOff;
      baseSpinePitch = -0.08 + breath * 0.01;
      targetPropSpace = 'chairSide';
    } else if (isChalking) {
      hipsY = 0.032;
      baseSpinePitch = 0.11;
      targetPropSpace = 'chalkUpright';
    } else {
      hipsY = 0.034 + walkBob;
      baseSpinePitch = (isWalking ? 0.06 : 0.02) + breath * 0.012;
      targetPropSpace = 'idleRest';
    }

    rootPos = new THREE.Vector3(safeX, hipsY, safeZ);
    const hipsQuat = quatFromYAndHintZ(WORLD_UP, fwd);

    let emoteSpineDelta = 0;
    let emoteTorsoRoll = 0;
    let leftShElev = 0;
    let rightShElev = 0;
    if (emote && emoteWeight > 0) {
      const p = emote.phase;
      if (emote.emote === 'hurry') {
        emoteSpineDelta = 0.08 * emoteWeight;
      } else if (emote.emote === 'taunt') {
        emoteSpineDelta = -0.11 * emoteWeight;
        emoteTorsoRoll = 0.07 * Math.sin(p * Math.PI * 2) * emoteWeight;
        extraHeadRoll = 0.18 * Math.sin(p * Math.PI * 2) * emoteWeight;
      } else if (emote.emote === 'applaud') {
        emoteSpineDelta = 0.05 * emoteWeight;
      } else if (emote.emote === 'shrug') {
        emoteSpineDelta = -0.04 * emoteWeight;
        leftShElev = 0.24 * emoteWeight;
        rightShElev = 0.24 * emoteWeight;
        extraHeadRoll = 0.20 * emoteWeight;
      }
    }

    const spinePitch = baseSpinePitch + emoteSpineDelta;
    const torso = solveTorsoChain(rootPos, hipsQuat, spinePitch, 0, emoteTorsoRoll, fwd);
    const leftClav = applyClavicleAdjustment(torso.chestQuat, torso.leftShoulderPos, true, leftShElev, 0);
    const rightClav = applyClavicleAdjustment(torso.chestQuat, torso.rightShoulderPos, false, rightShElev, 0);

    boneWorldPos.hips = rootPos.clone();
    boneWorldQuat.hips = hipsQuat;
    boneWorldPos.spine = torso.spinePos;
    boneWorldQuat.spine = torso.spineQuat;
    boneWorldPos.chest = torso.chestPos;
    boneWorldQuat.chest = torso.chestQuat;
    boneWorldPos.neck = torso.neckPos;
    boneWorldQuat.neck = torso.neckQuat;
    boneWorldPos.head = torso.headPos;
    boneWorldQuat.head = torso.headQuat;
    boneWorldPos.leftShoulder = torso.leftShoulderPos;
    boneWorldQuat.leftShoulder = leftClav.shoulderQuat;
    boneWorldPos.leftUpperArm = leftClav.upperArmPos;
    boneWorldPos.rightShoulder = torso.rightShoulderPos;
    boneWorldQuat.rightShoulder = rightClav.shoulderQuat;
    boneWorldPos.rightUpperArm = rightClav.upperArmPos;

    const leftHipPos = new THREE.Vector3(AVATAR_DIMENSIONS.hipHalfWidth, 0, 0).applyQuaternion(hipsQuat).add(rootPos);
    const rightHipPos = new THREE.Vector3(-AVATAR_DIMENSIONS.hipHalfWidth, 0, 0).applyQuaternion(hipsQuat).add(rootPos);
    boneWorldPos.leftUpperLeg = leftHipPos;
    boneWorldPos.rightUpperLeg = rightHipPos;

    let leftFootTarget: THREE.Vector3;
    let rightFootTarget: THREE.Vector3;
    let kneePole = fwd.clone();

    if (isSeated) {
      kneePole = fwd.clone().addScaledVector(WORLD_UP, 0.28).normalize();
      leftFootTarget = clampFootToLegReach(
        leftHipPos,
        rootPos.x + fwd.x * 0.44 + left.x * 0.14,
        rootPos.z + fwd.z * 0.44 + left.z * 0.14,
        ANKLE_Y,
        spec,
        0.10,
      );
      rightFootTarget = clampFootToLegReach(
        rightHipPos,
        rootPos.x + fwd.x * 0.44 + right.x * 0.14,
        rootPos.z + fwd.z * 0.44 + right.z * 0.14,
        ANKLE_Y,
        spec,
        0.10,
      );
    } else if (isWalking) {
      const strideScale = clamp(motion.speed / 1.8, 0.2, 1.0);
      const stride = 0.22 * strideScale;
      const lOff = Math.sin(motion.walkPhase) * stride;
      const rOff = -lOff;
      const lLift = Math.max(0, Math.cos(motion.walkPhase)) * 0.055 * strideScale;
      const rLift = Math.max(0, -Math.cos(motion.walkPhase)) * 0.055 * strideScale;
      leftFootTarget = clampFootToLegReach(
        leftHipPos,
        rootPos.x + fwd.x * lOff + left.x * 0.12,
        rootPos.z + fwd.z * lOff + left.z * 0.12,
        ANKLE_Y + lLift,
        spec,
        0.10,
      );
      rightFootTarget = clampFootToLegReach(
        rightHipPos,
        rootPos.x + fwd.x * rOff + right.x * 0.12,
        rootPos.z + fwd.z * rOff + right.z * 0.12,
        ANKLE_Y + rLift,
        spec,
        0.10,
      );
    } else {
      leftFootTarget = clampFootToLegReach(
        leftHipPos,
        rootPos.x + fwd.x * 0.05 + left.x * 0.14,
        rootPos.z + fwd.z * 0.05 + left.z * 0.14,
        ANKLE_Y,
        spec,
        0.10,
      );
      rightFootTarget = clampFootToLegReach(
        rightHipPos,
        rootPos.x - fwd.x * 0.05 + right.x * 0.14,
        rootPos.z - fwd.z * 0.05 + right.z * 0.14,
        ANKLE_Y,
        spec,
        0.10,
      );
    }

    const leftLeg = solveLegQuaternions(leftHipPos, leftFootTarget, kneePole, right, fwd);
    const rightLeg = solveLegQuaternions(rightHipPos, rightFootTarget, kneePole, right, fwd);

    boneWorldQuat.leftUpperLeg = leftLeg.upperLegQuat;
    boneWorldPos.leftLowerLeg = leftLeg.lowerLegPos;
    boneWorldQuat.leftLowerLeg = leftLeg.lowerLegQuat;
    boneWorldPos.leftFoot = leftLeg.footPos;
    boneWorldQuat.leftFoot = leftLeg.footQuat;

    boneWorldQuat.rightUpperLeg = rightLeg.upperLegQuat;
    boneWorldPos.rightLowerLeg = rightLeg.lowerLegPos;
    boneWorldQuat.rightLowerLeg = rightLeg.lowerLegQuat;
    boneWorldPos.rightFoot = rightLeg.footPos;
    boneWorldQuat.rightFoot = rightLeg.footQuat;

    const chairButt = new THREE.Vector3(
      rootPos.x + fwd.x * 0.24 + right.x * 0.34,
      AVATAR_DIMENSIONS.floorY + 0.015,
      rootPos.z + fwd.z * 0.24 + right.z * 0.34,
    );
    chairDirAnchor = WORLD_UP.clone()
      .multiplyScalar(0.97)
      .addScaledVector(fwd, -0.22)
      .addScaledVector(left, 0.08)
      .normalize();
    chairTipAnchor = chairButt.clone().addScaledVector(chairDirAnchor, CUE_LENGTH);

    const idleButtY = isWalking ? AVATAR_DIMENSIONS.floorY + 0.14 : AVATAR_DIMENSIONS.floorY + 0.015;
    const idleButt = new THREE.Vector3(
      rootPos.x + fwd.x * 0.16 + right.x * 0.29,
      idleButtY,
      rootPos.z + fwd.z * 0.16 + right.z * 0.29,
    );
    idleDirAnchor = WORLD_UP.clone()
      .multiplyScalar(0.985)
      .addScaledVector(fwd, isWalking ? 0.14 : -0.10)
      .addScaledVector(left, 0.05)
      .normalize();
    idleTipAnchor = idleButt.clone().addScaledVector(idleDirAnchor, CUE_LENGTH);

    const chalkTip = torso.chestPos
      .clone()
      .addScaledVector(fwd, 0.34)
      .addScaledVector(left, 0.05)
      .addScaledVector(WORLD_UP, 0.12);
    chalkDirAnchor = WORLD_UP.clone()
      .multiplyScalar(0.76)
      .addScaledVector(left, 0.44)
      .addScaledVector(fwd, 0.48)
      .normalize();
    chalkTipAnchor = chalkTip;

    let baseLeftHandTarget: THREE.Vector3;
    let baseRightHandTarget: THREE.Vector3;
    let leftElbowPole = left.clone().multiplyScalar(0.65).addScaledVector(fwd, -0.60).addScaledVector(WORLD_UP, -0.35);
    let rightElbowPole = right.clone().multiplyScalar(0.65).addScaledVector(fwd, -0.60).addScaledVector(WORLD_UP, -0.35);

    if (isChalking) {
      chalkVisible = true;
      cueRoll = motion.chalkPhase * Math.PI * 2;
      const rub = Math.sin(motion.chalkPhase * Math.PI * 6) * 0.018;
      baseRightHandTarget = chalkTip.clone().addScaledVector(chalkDirAnchor, -0.38);
      baseLeftHandTarget = chalkTip
        .clone()
        .addScaledVector(chalkDirAnchor, 0.018)
        .addScaledVector(right, rub);
      chalkPos = baseLeftHandTarget.clone();
      chalkQuat = quatFromYAndHintZ(chalkDirAnchor, fwd);
      leftElbowPole = left.clone().multiplyScalar(0.75).addScaledVector(WORLD_UP, -0.55).addScaledVector(fwd, -0.30);
      rightElbowPole = right.clone().multiplyScalar(0.75).addScaledVector(WORLD_UP, -0.55).addScaledVector(fwd, -0.30);
    } else if (isSeated) {
      baseLeftHandTarget = rootPos
        .clone()
        .addScaledVector(fwd, 0.28)
        .addScaledVector(left, 0.28)
        .addScaledVector(WORLD_UP, 0.09);
      baseRightHandTarget = chairButt.clone().addScaledVector(chairDirAnchor, 0.72);
    } else {
      const armSwing = isWalking ? Math.sin(motion.walkPhase) * 0.14 : breath * 0.014;
      baseLeftHandTarget = leftClav.upperArmPos
        .clone()
        .addScaledVector(WORLD_UP, -0.49)
        .addScaledVector(fwd, 0.07 - armSwing)
        .addScaledVector(left, 0.06);
      baseRightHandTarget = idleButt.clone().addScaledVector(idleDirAnchor, 0.92);
    }

    let leftHandTarget = baseLeftHandTarget.clone();
    let rightHandTarget = baseRightHandTarget.clone();

    if (emote && emoteWeight > 0) {
      const p = emote.phase;
      const chest = torso.chestPos;
      let emoteLeft = baseLeftHandTarget.clone();
      let emoteRight = baseRightHandTarget.clone();

      if (emote.emote === 'hurry') {
        emoteLeft = chest
          .clone()
          .addScaledVector(fwd, 0.34)
          .addScaledVector(left, 0.07)
          .addScaledVector(WORLD_UP, 0.12);
        const tapLift = 0.04 + Math.abs(Math.sin(p * Math.PI * 6)) * 0.048;
        emoteRight = emoteLeft
          .clone()
          .addScaledVector(WORLD_UP, tapLift)
          .addScaledVector(right, 0.03);
        leftElbowPole = left.clone().multiplyScalar(0.65).addScaledVector(WORLD_UP, -0.70);
        rightElbowPole = right.clone().multiplyScalar(0.65).addScaledVector(WORLD_UP, -0.55);
      } else if (emote.emote === 'taunt') {
        const wave = Math.sin(p * Math.PI * 4) * 0.085;
        emoteLeft = chest
          .clone()
          .addScaledVector(fwd, 0.28)
          .addScaledVector(left, 0.28 + wave)
          .addScaledVector(WORLD_UP, 0.17);
        emoteRight = chest
          .clone()
          .addScaledVector(fwd, 0.28)
          .addScaledVector(right, 0.28 - wave)
          .addScaledVector(WORLD_UP, 0.17);
        leftElbowPole = left.clone().multiplyScalar(0.65).addScaledVector(WORLD_UP, -0.72);
        rightElbowPole = right.clone().multiplyScalar(0.65).addScaledVector(WORLD_UP, -0.72);
      } else if (emote.emote === 'applaud') {
        const sep = 0.022 + Math.abs(Math.sin(p * Math.PI * 6)) * 0.095;
        const center = chest
          .clone()
          .addScaledVector(fwd, 0.33)
          .addScaledVector(WORLD_UP, 0.09);
        emoteLeft = center.clone().addScaledVector(left, sep);
        emoteRight = center.clone().addScaledVector(right, sep);
        leftElbowPole = left.clone().multiplyScalar(0.70).addScaledVector(WORLD_UP, -0.68);
        rightElbowPole = right.clone().multiplyScalar(0.70).addScaledVector(WORLD_UP, -0.68);
      } else if (emote.emote === 'shrug') {
        emoteLeft = chest
          .clone()
          .addScaledVector(fwd, 0.20)
          .addScaledVector(left, 0.34)
          .addScaledVector(WORLD_UP, 0.08);
        emoteRight = chest
          .clone()
          .addScaledVector(fwd, 0.20)
          .addScaledVector(right, 0.34)
          .addScaledVector(WORLD_UP, 0.08);
        leftElbowPole = left.clone().multiplyScalar(0.55).addScaledVector(WORLD_UP, -0.82);
        rightElbowPole = right.clone().multiplyScalar(0.55).addScaledVector(WORLD_UP, -0.82);
      }

      leftHandTarget.lerp(emoteLeft, emoteWeight);
      rightHandTarget.lerp(emoteRight, emoteWeight);
      if (isSeated) {
        targetPropSpace = 'chairSide';
      } else {
        targetPropSpace = 'idleRest';
      }
    }

    const leftArm = solveArmQuaternions(leftClav.upperArmPos, leftHandTarget, leftElbowPole);
    const rightArm = solveArmQuaternions(rightClav.upperArmPos, rightHandTarget, rightElbowPole);

    boneWorldQuat.leftUpperArm = leftArm.upperArmQuat;
    boneWorldPos.leftLowerArm = leftArm.lowerArmPos;
    boneWorldQuat.leftLowerArm = leftArm.lowerArmQuat;
    boneWorldPos.leftHand = leftArm.handPos;
    boneWorldQuat.leftHand = leftArm.handQuat;

    boneWorldQuat.rightUpperArm = rightArm.upperArmQuat;
    boneWorldPos.rightLowerArm = rightArm.lowerArmPos;
    boneWorldQuat.rightLowerArm = rightArm.lowerArmQuat;
    boneWorldPos.rightHand = rightArm.handPos;
    boneWorldQuat.rightHand = rightArm.handQuat;

    if (isChalking) {
      chalkPos = leftArm.handPos.clone();
    }
  }

  applyProceduralLookAt(boneWorldPos, boneWorldQuat, gazePoint, baseNeckPitch, extraHeadRoll);

  const boneLocalQuat = deriveLocalQuats(boneWorldQuat);
  const fk = computeForwardKinematics(rootPos, boneLocalQuat);

  const propWeights = blendPropWeights(targetPropSpace, prevPropWeights, dt);
  const cueTipPos = new THREE.Vector3()
    .addScaledVector(aimCueTip, propWeights.aimSlide)
    .addScaledVector(chalkTipAnchor, propWeights.chalkUpright)
    .addScaledVector(idleTipAnchor, propWeights.idleRest)
    .addScaledVector(chairTipAnchor, propWeights.chairSide);
  const cueDir = new THREE.Vector3()
    .addScaledVector(aimCueDir, propWeights.aimSlide)
    .addScaledVector(chalkDirAnchor, propWeights.chalkUpright)
    .addScaledVector(idleDirAnchor, propWeights.idleRest)
    .addScaledVector(chairDirAnchor, propWeights.chairSide);
  if (cueDir.lengthSq() < 1e-8) cueDir.copy(WORLD_UP);
  else cueDir.normalize();

  const spinePitchRad = measureSpinePitch(fk.boneWorldQuat.chest, refFwdXZ);

  return {
    rootPos: rootPos.clone(),
    boneWorldPos: fk.boneWorldPos,
    boneWorldQuat: fk.boneWorldQuat,
    boneLocalQuat,
    spinePitchRad,
    propWeights,
    cue: {
      tipPos: cueTipPos,
      dir: cueDir,
      roll: cueRoll,
      visible: cueVisible,
    },
    chalkCube: {
      pos: chalkPos,
      quat: chalkQuat,
      visible: chalkVisible,
    },
    restProp: {
      tipPos: restTipPos,
      dir: restDir,
      visible: restPropVisible,
      spider: restPropSpider,
    },
  };
}

function quatToRotVec(q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
  let x = q.x;
  let y = q.y;
  let z = q.z;
  let w = q.w;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const sinHalf = Math.hypot(x, y, z);
  if (sinHalf < 1e-7) {
    return out.set(x * 2, y * 2, z * 2);
  }
  const angle = 2 * Math.atan2(sinHalf, w);
  const scale = angle / sinHalf;
  return out.set(x * scale, y * scale, z * scale);
}

function rotVecToQuat(v: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const angle = v.length();
  if (angle < 1e-7) {
    return out.set(v.x * 0.5, v.y * 0.5, v.z * 0.5, 1).normalize();
  }
  const half = angle * 0.5;
  const s = Math.sin(half) / angle;
  return out.set(v.x * s, v.y * s, v.z * s, Math.cos(half)).normalize();
}

function decaySpringVec3(off: THREE.Vector3, vel: THREE.Vector3, halfLife: number, dt: number): void {
  const y = SPRING_HALF_LIFE_K / Math.max(1e-4, halfLife);
  const eydt = Math.exp(-y * dt);

  const j1x = vel.x + off.x * y;
  const j1y = vel.y + off.y * y;
  const j1z = vel.z + off.z * y;

  off.x = eydt * (off.x + j1x * dt);
  off.y = eydt * (off.y + j1y * dt);
  off.z = eydt * (off.z + j1z * dt);

  vel.x = eydt * (vel.x - j1x * y * dt);
  vel.y = eydt * (vel.y - j1y * y * dt);
  vel.z = eydt * (vel.z - j1z * y * dt);
}

interface BoneSpringState {
  readonly rotOff: THREE.Vector3;
  readonly rotVel: THREE.Vector3;
  readonly curQuat: THREE.Quaternion;
}

export class SkeletonInertializer {
  private initialized = false;
  private activeHalfLife = DEFAULT_HALF_LIFE;
  private transitionRemaining = 0;

  private readonly curRootPos = new THREE.Vector3();
  private readonly rootOff = new THREE.Vector3();
  private readonly rootVel = new THREE.Vector3();

  private readonly curCueTip = new THREE.Vector3();
  private readonly cueTipOff = new THREE.Vector3();
  private readonly cueTipVel = new THREE.Vector3();

  private readonly curCueDir = new THREE.Vector3(0, 1, 0);
  private readonly cueDirOff = new THREE.Vector3();
  private readonly cueDirVel = new THREE.Vector3();

  private readonly bones = {} as Record<HumanoidBoneName, BoneSpringState>;

  constructor() {
    for (const name of HUMANOID_BONES) {
      this.bones[name] = {
        rotOff: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        curQuat: new THREE.Quaternion(),
      };
    }
  }

  reset(): void {
    this.initialized = false;
    this.activeHalfLife = DEFAULT_HALF_LIFE;
    this.transitionRemaining = 0;
    this.curRootPos.set(0, 0, 0);
    this.rootOff.set(0, 0, 0);
    this.rootVel.set(0, 0, 0);
    this.curCueTip.set(0, 0, 0);
    this.cueTipOff.set(0, 0, 0);
    this.cueTipVel.set(0, 0, 0);
    this.curCueDir.set(0, 1, 0);
    this.cueDirOff.set(0, 0, 0);
    this.cueDirVel.set(0, 0, 0);
    for (const name of HUMANOID_BONES) {
      const b = this.bones[name];
      b.rotOff.set(0, 0, 0);
      b.rotVel.set(0, 0, 0);
      b.curQuat.identity();
    }
  }

  notifyTransition(halfLife = DEFAULT_HALF_LIFE): void {
    const safeHl = Number.isFinite(halfLife) ? clamp(halfLife, 0.04, 0.35) : DEFAULT_HALF_LIFE;
    this.activeHalfLife = Math.max(this.activeHalfLife, safeHl);
    this.transitionRemaining = Math.max(this.transitionRemaining, safeHl * 4.5);
  }

  step(target: SolvedAvatarPose, dt: number): SolvedAvatarPose {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);

    if (!this.initialized) {
      this.curRootPos.copy(target.rootPos);
      this.rootOff.set(0, 0, 0);
      this.rootVel.set(0, 0, 0);
      this.curCueTip.copy(target.cue.tipPos);
      this.cueTipOff.set(0, 0, 0);
      this.cueTipVel.set(0, 0, 0);
      this.curCueDir.copy(target.cue.dir).normalize();
      this.cueDirOff.set(0, 0, 0);
      this.cueDirVel.set(0, 0, 0);
      for (const name of HUMANOID_BONES) {
        const b = this.bones[name];
        b.curQuat.copy(target.boneLocalQuat[name]).normalize();
        b.rotOff.set(0, 0, 0);
        b.rotVel.set(0, 0, 0);
      }
      this.initialized = true;
      return target;
    }

    this.rootOff.subVectors(this.curRootPos, target.rootPos);
    this.cueTipOff.subVectors(this.curCueTip, target.cue.tipPos);
    this.cueDirOff.subVectors(this.curCueDir, target.cue.dir);

    let maxRotAngle = 0;
    for (const name of HUMANOID_BONES) {
      const b = this.bones[name];
      _tmpQ1.copy(target.boneLocalQuat[name]).invert().premultiply(b.curQuat).normalize();
      quatToRotVec(_tmpQ1, b.rotOff);
      const ang = b.rotOff.length();
      if (ang > maxRotAngle) maxRotAngle = ang;
    }

    if (maxRotAngle > 0.45 && this.transitionRemaining <= 0) {
      this.notifyTransition(DEFAULT_HALF_LIFE);
    }

    if (safeDt > 0) {
      if (this.transitionRemaining > 0) {
        this.transitionRemaining = Math.max(0, this.transitionRemaining - safeDt);
        if (this.transitionRemaining <= 0) {
          this.activeHalfLife = DEFAULT_HALF_LIFE;
        }
      }

      const posHalfLife = Math.max(this.activeHalfLife, Math.min(0.22, this.rootOff.length() * 0.04));
      decaySpringVec3(this.rootOff, this.rootVel, posHalfLife, safeDt);
      this.curRootPos.copy(target.rootPos).add(this.rootOff);

      decaySpringVec3(this.cueTipOff, this.cueTipVel, posHalfLife, safeDt);
      this.curCueTip.copy(target.cue.tipPos).add(this.cueTipOff);

      decaySpringVec3(this.cueDirOff, this.cueDirVel, this.activeHalfLife, safeDt);
      this.curCueDir.copy(target.cue.dir).add(this.cueDirOff);
      if (this.curCueDir.lengthSq() < 1e-8) this.curCueDir.copy(target.cue.dir);
      else this.curCueDir.normalize();

      for (const name of HUMANOID_BONES) {
        const b = this.bones[name];
        const ang = b.rotOff.length();
        const boneHalfLife = Math.max(this.activeHalfLife, ang * 0.095);
        decaySpringVec3(b.rotOff, b.rotVel, boneHalfLife, safeDt);
        rotVecToQuat(b.rotOff, _tmpQ2);
        b.curQuat.copy(_tmpQ2).multiply(target.boneLocalQuat[name]).normalize();
      }
    }

    const boneLocalQuat = {} as Record<HumanoidBoneName, THREE.Quaternion>;
    for (const name of HUMANOID_BONES) {
      boneLocalQuat[name] = this.bones[name].curQuat.clone();
    }
    const fk = computeForwardKinematics(this.curRootPos, boneLocalQuat);

    const hipsFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(fk.boneWorldQuat.hips);
    const spinePitchRad = measureSpinePitch(fk.boneWorldQuat.chest, hipsFwd);

    return {
      rootPos: this.curRootPos.clone(),
      boneWorldPos: fk.boneWorldPos,
      boneWorldQuat: fk.boneWorldQuat,
      boneLocalQuat,
      spinePitchRad,
      propWeights: target.propWeights,
      cue: {
        tipPos: this.curCueTip.clone(),
        dir: this.curCueDir.clone(),
        roll: target.cue.roll,
        visible: target.cue.visible,
      },
      chalkCube: {
        pos: target.chalkCube.pos.clone(),
        quat: target.chalkCube.quat.clone(),
        visible: target.chalkCube.visible,
      },
      restProp: {
        tipPos: target.restProp.tipPos.clone(),
        dir: target.restProp.dir.clone(),
        visible: target.restProp.visible,
        spider: target.restProp.spider,
      },
    };
  }
}
