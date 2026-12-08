import * as THREE from 'three';

import { BED_HEIGHT } from '../../shared/constants.ts';
import type { TableSpec } from '../../shared/variants.ts';
import type { RefereeMotionState, TriangleStyle } from '../../shared/renderTypes.ts';
import { clampOutsideTable } from '../../shared/smartZones.ts';
import { HUMANOID_BONES, HUMANOID_PARENTS } from './humanoidSkeleton.ts';
import type { HumanoidBoneName } from './humanoidSkeleton.ts';
import { createEmptySampledClipPose, getActiveHumanoidClipLibrary } from './animationRetarget.ts';
import type { SampledClipPose } from './animationRetarget.ts';
import { evaluateStanceMotionWarp } from './humanoidAnimator.ts';
import type { FootLockLocomotionSolver } from './humanoidAnimator.ts';
import { clamp } from './kinematicsMath.ts';
import type { RiggedRefereeAsset, SpringColliderDef } from './refereeAssets.ts';

let _refVrmaSample: SampledClipPose | null = null;
const _refVrmaEuler = new THREE.Euler(0, 0, 0, 'YXZ');
function getRefVrmaSample(): SampledClipPose {
  if (!_refVrmaSample) _refVrmaSample = createEmptySampledClipPose();
  return _refVrmaSample;
}

export const REFEREE_DIMENSIONS = {
  floorY: -BED_HEIGHT,
  ankleHeight: 0.085,
  shinLen: 0.435,
  thighLen: 0.445,
  hipHalfWidth: 0.095,
  spineToHip: 0.068,
  spineLen: 0.225,
  chestLen: 0.235,
  neckLen: 0.082,
  headRadius: 0.094,
  clavicleRootX: 0.038,
  shoulderHalfWidth: 0.172,
  clavicleLen: 0.172 - 0.038,
  shoulderChestY: 0.235 - 0.032,
  upperArmLen: 0.32,
  forearmLen: 0.295,
  handPalmOffset: 0.075,
} as const;

const ANKLE_Y = REFEREE_DIMENSIONS.floorY + REFEREE_DIMENSIONS.ankleHeight;
const BASE_HIP_Y = ANKLE_Y + REFEREE_DIMENSIONS.shinLen + REFEREE_DIMENSIONS.thighLen;
const MAX_ARM_LEN = REFEREE_DIMENSIONS.upperArmLen + REFEREE_DIMENSIONS.forearmLen;
const MAX_LEG_LEN = REFEREE_DIMENSIONS.thighLen + REFEREE_DIMENSIONS.shinLen;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOOK_MAX_YAW = 1.05;
const LOOK_MAX_PITCH = 0.52;

export interface SolvedRefereePose {
  readonly rootPos: THREE.Vector3;
  readonly boneWorldPos: Readonly<Record<HumanoidBoneName, THREE.Vector3>>;
  readonly boneWorldQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>;
  readonly boneLocalQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>;
  readonly spinePitchRad: number;
  readonly leftHandSocketPos: THREE.Vector3;
  readonly rightHandSocketPos: THREE.Vector3;
  readonly triangleProp: {
    readonly visible: boolean;
    readonly style: TriangleStyle;
    readonly pos: THREE.Vector3;
    readonly quat: THREE.Quaternion;
  };
  readonly lookAngles: { readonly yaw: number; readonly pitch: number };
  readonly expressions: {
    readonly blink: number;
    readonly smile: number;
    readonly attentive: number;
    readonly blinkLeft?: number;
    readonly blinkRight?: number;
    readonly browDown?: number;
    readonly cheekSquint?: number;
    readonly jawOpen?: number;
  };
}

export interface RefereeGazeOverride {
  readonly headTarget: THREE.Vector3;
  readonly eyeTarget: THREE.Vector3;
  readonly expressions?: {
    readonly blink: number;
    readonly smile: number;
    readonly attentive: number;
    readonly blinkLeft?: number;
    readonly blinkRight?: number;
    readonly browDown?: number;
    readonly cheekSquint?: number;
    readonly jawOpen?: number;
  };
}

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

const _tmpX = new THREE.Vector3();
const _tmpY = new THREE.Vector3();
const _tmpZ = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();

function quatFromYAndHintZ(axisY: THREE.Vector3, hintZ: THREE.Vector3): THREE.Quaternion {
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
  return new THREE.Quaternion().setFromRotationMatrix(_basisMat).normalize();
}

function quatFromYAndHintX(axisY: THREE.Vector3, hintX: THREE.Vector3): THREE.Quaternion {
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
  return new THREE.Quaternion().setFromRotationMatrix(_basisMat).normalize();
}

function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  lenA: number,
  lenB: number,
  poleHint: THREE.Vector3,
): { mid: THREE.Vector3; end: THREE.Vector3; reached: boolean } {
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

function yawToBasis(yaw: number): { fwd: THREE.Vector3; left: THREE.Vector3; right: THREE.Vector3 } {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    fwd: new THREE.Vector3(c, 0, s),
    left: new THREE.Vector3(s, 0, -c),
    right: new THREE.Vector3(-s, 0, c),
  };
}

function solveTorso(
  hipsPos: THREE.Vector3,
  hipsQuat: THREE.Quaternion,
  spinePitch: number,
  torsoTurnYaw: number,
  torsoRoll: number,
  pitchFwdDir: THREE.Vector3,
) {
  const pFwd = new THREE.Vector3(pitchFwdDir.x, 0, pitchFwdDir.z);
  if (pFwd.lengthSq() < 1e-8) pFwd.set(1, 0, 0);
  else pFwd.normalize();
  const pLeft = new THREE.Vector3(pFwd.z, 0, -pFwd.x);

  const spinePos = new THREE.Vector3(0, REFEREE_DIMENSIONS.spineToHip, 0).applyQuaternion(hipsQuat).add(hipsPos);

  const makeTilted = (pitch: number, yawOff: number, roll: number): THREE.Quaternion => {
    const cY = Math.cos(yawOff);
    const sY = Math.sin(yawOff);
    const cP = Math.cos(pitch);
    const sP = Math.sin(pitch);
    const yawedFwd = pFwd.clone().multiplyScalar(cY).addScaledVector(pLeft, -sY).normalize();
    const yawedLeft = pLeft.clone().multiplyScalar(cY).addScaledVector(pFwd, sY).normalize();
    const pitchedFwd = yawedFwd.clone().multiplyScalar(cP).addScaledVector(WORLD_UP, -sP).normalize();
    const upDir = WORLD_UP.clone()
      .multiplyScalar(cP)
      .addScaledVector(yawedFwd, sP)
      .addScaledVector(yawedLeft, Math.sin(roll) * 0.35)
      .normalize();
    return quatFromYAndHintZ(upDir, pitchedFwd);
  };

  const spineQuat = makeTilted(spinePitch * 0.78, torsoTurnYaw * 0.45, torsoRoll * 0.4);
  const chestPos = new THREE.Vector3(0, REFEREE_DIMENSIONS.spineLen, 0).applyQuaternion(spineQuat).add(spinePos);
  const chestQuat = makeTilted(spinePitch, torsoTurnYaw, torsoRoll);
  const neckPos = new THREE.Vector3(0, REFEREE_DIMENSIONS.chestLen, 0).applyQuaternion(chestQuat).add(chestPos);
  const neckQuat = chestQuat.clone();
  const headPos = new THREE.Vector3(0, REFEREE_DIMENSIONS.neckLen, 0).applyQuaternion(neckQuat).add(neckPos);
  const headQuat = neckQuat.clone();

  const leftShoulderPos = new THREE.Vector3(REFEREE_DIMENSIONS.clavicleRootX, REFEREE_DIMENSIONS.shoulderChestY, 0.004)
    .applyQuaternion(chestQuat)
    .add(chestPos);
  const rightShoulderPos = new THREE.Vector3(
    -REFEREE_DIMENSIONS.clavicleRootX,
    REFEREE_DIMENSIONS.shoulderChestY,
    0.004,
  )
    .applyQuaternion(chestQuat)
    .add(chestPos);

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
    rightShoulderPos,
  };
}

function adjustClavicle(
  chestQuat: THREE.Quaternion,
  shoulderPos: THREE.Vector3,
  isLeft: boolean,
  elevationRad: number,
  protractionRad: number,
): { shoulderQuat: THREE.Quaternion; upperArmPos: THREE.Vector3 } {
  const sign = isLeft ? 1 : -1;
  const euler = new THREE.Euler(0, -sign * protractionRad, sign * elevationRad, 'YXZ');
  const localQ = new THREE.Quaternion().setFromEuler(euler);
  const shoulderQuat = chestQuat.clone().multiply(localQ).normalize();
  const upperArmPos = new THREE.Vector3(sign * REFEREE_DIMENSIONS.clavicleLen, 0, 0)
    .applyQuaternion(shoulderQuat)
    .add(shoulderPos);
  return { shoulderQuat, upperArmPos };
}

function solveArm(
  shoulderPos: THREE.Vector3,
  targetPos: THREE.Vector3,
  poleHint: THREE.Vector3,
  outwardHint: THREE.Vector3,
  isLeft: boolean,
  spec: TableSpec,
  handFwdHint?: THREE.Vector3,
) {
  let activePole = poleHint.clone();
  let ik = solveTwoBoneIK(
    shoulderPos,
    targetPos,
    REFEREE_DIMENSIONS.upperArmLen,
    REFEREE_DIMENSIONS.forearmLen,
    activePole,
  );
  const railX = spec.hl + spec.tableOut + 0.04;
  const railZ = spec.hw + spec.tableOut + 0.04;
  if (Math.abs(ik.mid.x) < railX && Math.abs(ik.mid.z) < railZ && ik.mid.y < spec.railTopH + 0.06) {
    activePole = activePole.clone().addScaledVector(WORLD_UP, 1.35).normalize();
    ik = solveTwoBoneIK(
      shoulderPos,
      targetPos,
      REFEREE_DIMENSIONS.upperArmLen,
      REFEREE_DIMENSIONS.forearmLen,
      activePole,
    );
  }

  const upperDir = ik.mid.clone().sub(shoulderPos).normalize();
  const lowerDir = ik.end.clone().sub(ik.mid).normalize();
  const dorsalUp = WORLD_UP.clone().multiplyScalar(0.76).addScaledVector(outwardHint, 0.65).normalize();
  const anatomicalHintX = isLeft ? dorsalUp : dorsalUp.clone().negate();

  const upperArmQuat = quatFromYAndHintX(upperDir, anatomicalHintX);
  const lowerArmQuat = quatFromYAndHintX(lowerDir, anatomicalHintX);
  const handAxis = handFwdHint && handFwdHint.lengthSq() > 1e-6 ? handFwdHint.clone().normalize() : lowerDir;
  const handQuat = quatFromYAndHintX(handAxis, anatomicalHintX);

  return {
    upperArmQuat,
    lowerArmPos: ik.mid,
    lowerArmQuat,
    handPos: ik.end,
    handQuat,
  };
}

function solveLegClearOfTable(
  hipPos: THREE.Vector3,
  ankleTarget: THREE.Vector3,
  kneePole: THREE.Vector3,
  bodyRightX: THREE.Vector3,
  footFwdXZ: THREE.Vector3,
  spec: TableSpec,
) {
  const kx = spec.hl + spec.tableOut + 0.04;
  const kz = spec.hw + spec.tableOut + 0.04;
  let curAnkle = ankleTarget.clone();
  let curPole = kneePole.clone();

  const clampReach = (a: THREE.Vector3): THREE.Vector3 => {
    const [fx0, fz0] = clampOutsideTable(a.x, a.z, spec, 0.14);
    let fx = fx0;
    let fz = fz0;
    const fy = Math.max(ANKLE_Y, a.y);
    const dy = hipPos.y - fy;
    const maxR = MAX_LEG_LEN * 0.985;
    const maxH = Math.sqrt(Math.max(0.0025, maxR * maxR - dy * dy));
    const dx = fx - hipPos.x;
    const dz = fz - hipPos.z;
    const hd = Math.hypot(dx, dz);
    if (hd > maxH && hd > 1e-6) {
      fx = hipPos.x + (dx / hd) * maxH;
      fz = hipPos.z + (dz / hd) * maxH;
      [fx, fz] = clampOutsideTable(fx, fz, spec, 0.14);
    }
    return new THREE.Vector3(fx, fy, fz);
  };

  curAnkle = clampReach(curAnkle);
  let ik = solveTwoBoneIK(hipPos, curAnkle, REFEREE_DIMENSIONS.thighLen, REFEREE_DIMENSIONS.shinLen, curPole);

  for (let iter = 0; iter < 6; iter++) {
    const k = ik.mid;
    if (Math.abs(k.x) >= kx || Math.abs(k.z) >= kz) break;
    const penX = kx - Math.abs(k.x);
    const penZ = kz - Math.abs(k.z);
    let nx = 0;
    let nz = 0;
    if (Math.abs(hipPos.x) >= kx - 0.02 && Math.abs(hipPos.z) < kz) nx = hipPos.x >= 0 ? 1 : -1;
    else if (Math.abs(hipPos.z) >= kz - 0.02 && Math.abs(hipPos.x) < kx) nz = hipPos.z >= 0 ? 1 : -1;
    else if (penX <= penZ) nx = k.x >= 0 ? 1 : -1;
    else nz = k.z >= 0 ? 1 : -1;

    const push = Math.max(0.05, Math.min(penX, penZ) + 0.04);
    curPole = curPole
      .clone()
      .add(new THREE.Vector3(nx * 1.4, 0, nz * 1.4))
      .normalize();
    curAnkle = clampReach(new THREE.Vector3(curAnkle.x + nx * push, curAnkle.y, curAnkle.z + nz * push));
    ik = solveTwoBoneIK(hipPos, curAnkle, REFEREE_DIMENSIONS.thighLen, REFEREE_DIMENSIONS.shinLen, curPole);
  }

  const thighDir = ik.mid.clone().sub(hipPos).normalize();
  const shinDir = ik.end.clone().sub(ik.mid).normalize();
  return {
    upperLegQuat: quatFromYAndHintX(thighDir, bodyRightX),
    lowerLegPos: ik.mid,
    lowerLegQuat: quatFromYAndHintX(shinDir, bodyRightX),
    footPos: ik.end,
    footQuat: quatFromYAndHintZ(WORLD_UP, footFwdXZ),
  };
}

function applyLookAt(
  boneWorldPos: Record<HumanoidBoneName, THREE.Vector3>,
  boneWorldQuat: Record<HumanoidBoneName, THREE.Quaternion>,
  gazePoint: THREE.Vector3,
  eyeGazePoint?: THREE.Vector3 | null,
): { yaw: number; pitch: number } {
  const headPos = boneWorldPos.head;
  const chestQuat = boneWorldQuat.chest;
  const eyeCenter = new THREE.Vector3(0, 0.092, 0.078).applyQuaternion(boneWorldQuat.head).add(headPos);
  const toTarget = gazePoint.clone().sub(eyeCenter);
  if (toTarget.lengthSq() < 1e-6) return { yaw: 0, pitch: 0 };
  toTarget.normalize();

  const chestInv = chestQuat.clone().invert();
  const localDir = toTarget.clone().applyQuaternion(chestInv).normalize();
  const yaw = clamp(Math.atan2(localDir.x, localDir.z), -LOOK_MAX_YAW, LOOK_MAX_YAW);
  const pitch = clamp(Math.asin(clamp(-localDir.y, -1, 1)), -LOOK_MAX_PITCH, LOOK_MAX_PITCH);

  const neckEuler = new THREE.Euler(pitch * 0.42, yaw * 0.42, 0, 'YXZ');
  const headEuler = new THREE.Euler(pitch * 0.46, yaw * 0.46, 0, 'YXZ');
  const eyeEuler = new THREE.Euler(pitch * 0.12, yaw * 0.12, 0, 'YXZ');

  boneWorldQuat.neck = chestQuat.clone().multiply(new THREE.Quaternion().setFromEuler(neckEuler)).normalize();
  boneWorldPos.head = new THREE.Vector3(0, REFEREE_DIMENSIONS.neckLen, 0)
    .applyQuaternion(boneWorldQuat.neck)
    .add(boneWorldPos.neck);
  boneWorldQuat.head = boneWorldQuat.neck.clone().multiply(new THREE.Quaternion().setFromEuler(headEuler)).normalize();

  let eyeQ: THREE.Quaternion;
  if (eyeGazePoint) {
    const toEye = eyeGazePoint.clone().sub(eyeCenter);
    if (toEye.lengthSq() > 1e-6) {
      const localEye = toEye.normalize().applyQuaternion(boneWorldQuat.head.clone().invert()).normalize();
      const eYaw = clamp(Math.atan2(localEye.x, localEye.z), -0.42, 0.42);
      const ePitch = clamp(Math.asin(clamp(-localEye.y, -1, 1)), -0.26, 0.26);
      eyeQ = boneWorldQuat.head
        .clone()
        .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(ePitch, eYaw, 0, 'YXZ')))
        .normalize();
    } else {
      eyeQ = boneWorldQuat.head.clone().multiply(new THREE.Quaternion().setFromEuler(eyeEuler)).normalize();
    }
  } else {
    eyeQ = boneWorldQuat.head.clone().multiply(new THREE.Quaternion().setFromEuler(eyeEuler)).normalize();
  }
  boneWorldPos.leftEye = new THREE.Vector3(0.029, 0.092, 0.078)
    .applyQuaternion(boneWorldQuat.head)
    .add(boneWorldPos.head);
  boneWorldPos.rightEye = new THREE.Vector3(-0.029, 0.092, 0.078)
    .applyQuaternion(boneWorldQuat.head)
    .add(boneWorldPos.head);
  boneWorldQuat.leftEye = eyeQ;
  boneWorldQuat.rightEye = eyeQ.clone();
  return { yaw, pitch };
}

function deriveLocalQuats(
  boneWorldQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>,
): Record<HumanoidBoneName, THREE.Quaternion> {
  const out = {} as Record<HumanoidBoneName, THREE.Quaternion>;
  for (const name of HUMANOID_BONES) {
    const parent = HUMANOID_PARENTS[name];
    out[name] = parent
      ? boneWorldQuat[parent].clone().invert().multiply(boneWorldQuat[name]).normalize()
      : boneWorldQuat[name].clone().normalize();
  }
  return out;
}

export function solveRefereeFullBodyIK(
  state: RefereeMotionState,
  spec: TableSpec,
  locomotionSolver?: FootLockLocomotionSolver | null,
  dt = 0,
  gazeOverride?: RefereeGazeOverride | null,
): SolvedRefereePose {
  const boneWorldPos = {} as Record<HumanoidBoneName, THREE.Vector3>;
  const boneWorldQuat = {} as Record<HumanoidBoneName, THREE.Quaternion>;

  const { fwd, left, right } = yawToBasis(state.yaw);
  const walkAmt = clamp(state.speed / 1.45, 0, 1);
  const stride = state.walkPhase;
  const reachBlend = smoothstep01(state.reachWeight);

  const [safeHx, safeHz] = clampOutsideTable(state.x, state.z, spec, 0.16);
  if (walkAmt <= 0.02 && locomotionSolver) {
    locomotionSolver.reset();
  }
  const footLock =
    walkAmt > 0.02 && locomotionSolver
      ? locomotionSolver.step({
          dt,
          rootX: safeHx,
          rootZ: safeHz,
          yaw: state.yaw,
          speed: state.speed,
          walkPhase: state.walkPhase,
          ankleY: ANKLE_Y,
          stanceHalfWidth: REFEREE_DIMENSIONS.hipHalfWidth + 0.015,
          strideScale: 0.24,
          footLiftHeight: 0.065,
          clipName: 'walk_female',
          tableMargin: 0.1,
          spec,
        })
      : null;

  const clipLib = getActiveHumanoidClipLibrary();
  let vrmaRefPitchOverlay = 0;
  let vrmaRefHipOverlay = 0;
  if (clipLib && walkAmt <= 0.02) {
    const refClip =
      state.phase === 'reachAndPlace' || state.phase === 'rackSettle'
        ? 'referee_place_ball'
        : state.phase === 'reachAndPick' || state.phase === 'rackLower'
          ? 'referee_reach_spot'
          : 'idle_female';
    const refClipData = clipLib.get(refClip);
    if (refClipData) {
      const tClip = refClip === 'idle_female' ? state.idleClock : clamp(reachBlend, 0, 1) * refClipData.duration;
      const refSample = getRefVrmaSample();
      if (clipLib.sampleClip(refClip, tClip, refSample)) {
        _refVrmaEuler.setFromQuaternion(refSample.boneLocalQuat.chest, 'YXZ');
        vrmaRefPitchOverlay = clamp(_refVrmaEuler.x * 0.04, -0.02, 0.02);
        vrmaRefHipOverlay = clamp(refSample.hipsOffset.y * 0.12, -0.004, 0.004);
      }
    }
  }

  let hx = safeHx;
  let hz = safeHz;
  let hipsY =
    BASE_HIP_Y +
    (footLock
      ? footLock.hipBobY
      : walkAmt > 0.02
        ? Math.abs(Math.sin(stride)) * 0.018 * walkAmt
        : Math.sin(state.idleClock * 1.4) * 0.003 + vrmaRefHipOverlay);
  let spinePitch =
    0.035 + 0.03 * walkAmt + (footLock ? Math.max(0, footLock.torsoPitchOverlay * 0.5) : vrmaRefPitchOverlay);
  let torsoTurnYaw = footLock ? footLock.torsoYawOverlay * (1 - reachBlend) : 0;
  const torsoRoll = 0;
  let leftProtract = 0.04;
  let rightProtract = 0.04;
  const leftElev = -0.06;
  const rightElev = -0.06;

  const hipsQuat = quatFromYAndHintZ(WORLD_UP, fwd);

  const isRackReach = state.phase === 'rackLower' || state.phase === 'rackSettle' || state.phase === 'rackLift';
  const reachHand = state.reachHand;

  const reachHandDir = fwd.clone().multiplyScalar(0.68).addScaledVector(WORLD_UP, -0.73).normalize();
  let leftTarget: THREE.Vector3 | null = null;
  let rightTarget: THREE.Vector3 | null = null;

  if (reachBlend > 0.01 && state.reachTarget) {
    const rt = new THREE.Vector3(state.reachTarget[0], state.reachTarget[1], state.reachTarget[2]);
    if (isRackReach || reachHand === 'both') {
      const span = spec.ballR * 5.6;
      leftTarget = rt.clone().addScaledVector(left, span).addScaledVector(WORLD_UP, 0.045);
      rightTarget = rt.clone().addScaledVector(right, span).addScaledVector(WORLD_UP, 0.045);
    } else if (reachHand === 'left') {
      leftTarget = rt.clone().addScaledVector(reachHandDir, -REFEREE_DIMENSIONS.handPalmOffset);
    } else if (reachHand === 'right') {
      rightTarget = rt.clone().addScaledVector(reachHandDir, -REFEREE_DIMENSIONS.handPalmOffset);
    }
  }

  let torso = solveTorso(new THREE.Vector3(hx, hipsY, hz), hipsQuat, spinePitch, torsoTurnYaw, torsoRoll, fwd);
  let leftClav = adjustClavicle(torso.chestQuat, torso.leftShoulderPos, true, leftElev, leftProtract);
  let rightClav = adjustClavicle(torso.chestQuat, torso.rightShoulderPos, false, rightElev, rightProtract);

  if (reachBlend > 0.01 && (leftTarget || rightTarget)) {
    const activeTarget =
      leftTarget && rightTarget
        ? leftTarget.clone().add(rightTarget).multiplyScalar(0.5)
        : (leftTarget ?? rightTarget)!;
    const horizDist = Math.hypot(activeTarget.x - hx, activeTarget.z - hz);
    spinePitch = clamp(0.16 + Math.max(0, horizDist - 0.34) * 1.15, 0.16, 1.05) * reachBlend;
    if (leftTarget && !rightTarget) torsoTurnYaw = 0.32 * reachBlend;
    else if (rightTarget && !leftTarget) torsoTurnYaw = -0.32 * reachBlend;

    for (let iter = 0; iter < 14; iter++) {
      torso = solveTorso(new THREE.Vector3(hx, hipsY, hz), hipsQuat, spinePitch, torsoTurnYaw, torsoRoll, fwd);
      leftClav = adjustClavicle(torso.chestQuat, torso.leftShoulderPos, true, leftElev, leftProtract);
      rightClav = adjustClavicle(torso.chestQuat, torso.rightShoulderPos, false, rightElev, rightProtract);

      const errL = leftTarget ? leftClav.upperArmPos.distanceTo(leftTarget) - (MAX_ARM_LEN - 0.008) : -1;
      const errR = rightTarget ? rightClav.upperArmPos.distanceTo(rightTarget) - (MAX_ARM_LEN - 0.008) : -1;
      const maxOver = Math.max(errL, errR);
      if (maxOver <= 0) break;

      spinePitch = Math.min(1.42, spinePitch + 0.085);
      if (leftTarget && !rightTarget) torsoTurnYaw = clamp(torsoTurnYaw + 0.035, -0.52, 0.52);
      else if (rightTarget && !leftTarget) torsoTurnYaw = clamp(torsoTurnYaw - 0.035, -0.52, 0.52);
      if (leftTarget) leftProtract = Math.min(0.5, leftProtract + 0.06);
      if (rightTarget) rightProtract = Math.min(0.5, rightProtract + 0.06);
      hipsY = Math.max(BASE_HIP_Y - 0.09, hipsY - 0.015);

      const toX = activeTarget.x - hx;
      const toZ = activeTarget.z - hz;
      const toLen = Math.hypot(toX, toZ);
      if (toLen > 1e-4) {
        const pull = Math.min(0.12, maxOver * 1.15);
        const warped = evaluateStanceMotionWarp({
          startPos: [hx, hz],
          startYaw: state.yaw,
          targetPos: [hx + (toX / toLen) * pull, hz + (toZ / toLen) * pull],
          targetYaw: state.yaw,
          progress: 1,
          spec,
          tableMargin: 0.125,
        });
        hx = warped.x;
        hz = warped.z;
      }
      const reqChestClear = spec.railTopH + 0.14;
      if (torso.chestPos.y < reqChestClear) {
        hipsY = Math.min(BASE_HIP_Y + 0.02, hipsY + (reqChestClear - torso.chestPos.y));
      }
    }
    torso = solveTorso(new THREE.Vector3(hx, hipsY, hz), hipsQuat, spinePitch, torsoTurnYaw, torsoRoll, fwd);
    const reqChestClear = spec.railTopH + 0.14;
    if (torso.chestPos.y < reqChestClear) {
      hipsY = Math.min(BASE_HIP_Y + 0.02, hipsY + (reqChestClear - torso.chestPos.y));
      torso = solveTorso(new THREE.Vector3(hx, hipsY, hz), hipsQuat, spinePitch, torsoTurnYaw, torsoRoll, fwd);
    }
    leftClav = adjustClavicle(torso.chestQuat, torso.leftShoulderPos, true, leftElev, leftProtract);
    rightClav = adjustClavicle(torso.chestQuat, torso.rightShoulderPos, false, rightElev, rightProtract);
  }

  const rootPos = new THREE.Vector3(hx, hipsY, hz);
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

  const swingL = footLock ? -footLock.rightArmSwing * 1.15 : Math.sin(stride) * 0.18 * walkAmt;
  const swingR = footLock ? -footLock.leftArmSwing * 1.15 : -Math.sin(stride) * 0.18 * walkAmt;

  const restLeftHand = leftClav.upperArmPos
    .clone()
    .addScaledVector(WORLD_UP, -(REFEREE_DIMENSIONS.upperArmLen + REFEREE_DIMENSIONS.forearmLen - 0.035))
    .addScaledVector(left, 0.025)
    .addScaledVector(fwd, 0.045 + swingR);
  const restRightHand = rightClav.upperArmPos
    .clone()
    .addScaledVector(WORLD_UP, -(REFEREE_DIMENSIONS.upperArmLen + REFEREE_DIMENSIONS.forearmLen - 0.035))
    .addScaledVector(right, 0.025)
    .addScaledVector(fwd, 0.045 + swingL);

  const isBallCarryOrReach =
    state.phase === 'carryToTarget' || state.phase === 'reachAndPick' || state.phase === 'reachAndPlace';
  if (isBallCarryOrReach && reachHand !== 'none') {
    const carryWaistY =
      state.phase === 'carryToTarget'
        ? Math.max(hipsY + 0.03, spec.railTopH + 0.11)
        : Math.max(leftClav.upperArmPos.y - 0.3, spec.railTopH + 0.14);
    const carryFwd = state.phase === 'carryToTarget' ? 0.24 : 0.2;
    if (reachHand === 'left' || reachHand === 'both') {
      restLeftHand
        .copy(leftClav.upperArmPos)
        .addScaledVector(left, 0.03)
        .addScaledVector(fwd, carryFwd)
        .setY(carryWaistY);
    }
    if (reachHand === 'right' || reachHand === 'both') {
      restRightHand
        .copy(rightClav.upperArmPos)
        .addScaledVector(right, 0.03)
        .addScaledVector(fwd, carryFwd)
        .setY(carryWaistY);
    }
  }

  if (state.triangleProp.visible && state.triangleProp.carryWeight > 0.05 && !isRackReach) {
    const cw = clamp(state.triangleProp.carryWeight, 0, 1);
    const sideCarry = rightClav.upperArmPos
      .clone()
      .addScaledVector(WORLD_UP, -0.36)
      .addScaledVector(right, 0.09)
      .addScaledVector(fwd, 0.16);
    restRightHand.lerp(sideCarry, cw);
  }

  const counterbalanceL = leftClav.upperArmPos
    .clone()
    .addScaledVector(WORLD_UP, -0.44)
    .addScaledVector(left, 0.08)
    .addScaledVector(fwd, -0.14);
  const counterbalanceR = rightClav.upperArmPos
    .clone()
    .addScaledVector(WORLD_UP, -0.44)
    .addScaledVector(right, 0.08)
    .addScaledVector(fwd, -0.14);

  const arcLift =
    (isBallCarryOrReach || isRackReach) && reachBlend > 0.05 && reachBlend < 0.96
      ? Math.sin(Math.PI * reachBlend) * 0.12
      : 0;
  const finalLeftHand = leftTarget
    ? restLeftHand.clone().lerp(leftTarget, reachBlend).addScaledVector(WORLD_UP, arcLift)
    : rightTarget
      ? restLeftHand.clone().lerp(counterbalanceL, reachBlend * 0.7)
      : restLeftHand;
  const finalRightHand = rightTarget
    ? restRightHand.clone().lerp(rightTarget, reachBlend).addScaledVector(WORLD_UP, arcLift)
    : leftTarget
      ? restRightHand.clone().lerp(counterbalanceR, reachBlend * 0.7)
      : restRightHand;

  const elbowSide = reachBlend > 0.05 ? 0.5 : 0.3;
  const elbowUp = reachBlend > 0.05 ? -0.12 : -0.06;
  const leftElbowPole = left
    .clone()
    .multiplyScalar(elbowSide)
    .addScaledVector(fwd, -0.78)
    .addScaledVector(WORLD_UP, elbowUp);
  const rightElbowPole = right
    .clone()
    .multiplyScalar(elbowSide)
    .addScaledVector(fwd, -0.78)
    .addScaledVector(WORLD_UP, elbowUp);
  const leftHandHint = leftTarget
    ? isRackReach
      ? fwd.clone().multiplyScalar(0.32).addScaledVector(WORLD_UP, -0.95).normalize()
      : reachHandDir
    : undefined;
  const rightHandHint = rightTarget
    ? isRackReach
      ? fwd.clone().multiplyScalar(0.32).addScaledVector(WORLD_UP, -0.95).normalize()
      : reachHandDir
    : undefined;

  const leftArm = solveArm(leftClav.upperArmPos, finalLeftHand, leftElbowPole, left, true, spec, leftHandHint);
  const rightArm = solveArm(rightClav.upperArmPos, finalRightHand, rightElbowPole, right, false, spec, rightHandHint);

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

  const leftHipPos = new THREE.Vector3(REFEREE_DIMENSIONS.hipHalfWidth, 0, 0).applyQuaternion(hipsQuat).add(rootPos);
  const rightHipPos = new THREE.Vector3(-REFEREE_DIMENSIONS.hipHalfWidth, 0, 0).applyQuaternion(hipsQuat).add(rootPos);
  boneWorldPos.leftUpperLeg = leftHipPos;
  boneWorldPos.rightUpperLeg = rightHipPos;

  const strideLen = 0.24 * walkAmt;
  const liftL = Math.max(0, Math.sin(stride)) * 0.065 * walkAmt;
  const liftR = Math.max(0, -Math.sin(stride)) * 0.065 * walkAmt;

  const leftAnkleTarget =
    footLock && reachBlend < 0.05
      ? footLock.leftFootTarget.clone()
      : leftHipPos
          .clone()
          .setY(ANKLE_Y + liftL)
          .addScaledVector(fwd, Math.sin(stride) * strideLen - 0.04 * reachBlend)
          .addScaledVector(left, 0.015);
  const rightAnkleTarget =
    footLock && reachBlend < 0.05
      ? footLock.rightFootTarget.clone()
      : rightHipPos
          .clone()
          .setY(ANKLE_Y + liftR)
          .addScaledVector(fwd, -Math.sin(stride) * strideLen - 0.04 * reachBlend)
          .addScaledVector(right, 0.015);

  const leftKneePole = fwd.clone().addScaledVector(left, 0.14).normalize();
  const rightKneePole = fwd.clone().addScaledVector(right, 0.14).normalize();
  const leftLeg = solveLegClearOfTable(leftHipPos, leftAnkleTarget, leftKneePole, left, fwd, spec);
  const rightLeg = solveLegClearOfTable(rightHipPos, rightAnkleTarget, rightKneePole, left, fwd, spec);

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

  const gazeVec = gazeOverride
    ? gazeOverride.headTarget
    : new THREE.Vector3(state.gazeTarget[0], state.gazeTarget[1], state.gazeTarget[2]);
  const lookAngles = applyLookAt(boneWorldPos, boneWorldQuat, gazeVec, gazeOverride?.eyeTarget ?? null);
  const boneLocalQuat = deriveLocalQuats(boneWorldQuat);

  const leftHandSocketPos = new THREE.Vector3(0, REFEREE_DIMENSIONS.handPalmOffset, 0)
    .applyQuaternion(boneWorldQuat.leftHand)
    .add(boneWorldPos.leftHand);
  const rightHandSocketPos = new THREE.Vector3(0, REFEREE_DIMENSIONS.handPalmOffset, 0)
    .applyQuaternion(boneWorldQuat.rightHand)
    .add(boneWorldPos.rightHand);

  let triPos = new THREE.Vector3(
    state.triangleProp.worldPos[0],
    state.triangleProp.worldPos[1],
    state.triangleProp.worldPos[2],
  );
  let triQuat = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, state.triangleProp.yaw);
  if (state.triangleProp.visible && state.triangleProp.carryWeight > 0.02 && !isRackReach) {
    const handTriPos = rightHandSocketPos.clone().addScaledVector(WORLD_UP, -0.05);
    const handTriQuat = new THREE.Quaternion()
      .setFromAxisAngle(fwd, Math.PI * 0.42)
      .premultiply(new THREE.Quaternion().setFromAxisAngle(WORLD_UP, state.yaw));
    const cw = clamp(state.triangleProp.carryWeight, 0, 1);
    triPos = triPos.lerp(handTriPos, cw);
    triQuat = triQuat.slerp(handTriQuat, cw);
  }

  return {
    rootPos,
    boneWorldPos,
    boneWorldQuat,
    boneLocalQuat,
    spinePitchRad: spinePitch,
    leftHandSocketPos,
    rightHandSocketPos,
    triangleProp: {
      visible: state.triangleProp.visible,
      style: state.triangleProp.style,
      pos: triPos,
      quat: triQuat,
    },
    lookAngles,
    expressions: gazeOverride?.expressions ?? state.expressions,
  };
}

interface SpringJointRuntime {
  readonly bone: THREE.Bone;
  readonly parentBone: THREE.Object3D;
  readonly restLocalQuat: THREE.Quaternion;
  readonly restLocalDir: THREE.Vector3;
  readonly boneLength: number;
  readonly hitRadius: number;
  readonly stiffness: number;
  readonly gravityPower: number;
  readonly gravityDir: THREE.Vector3;
  readonly dragForce: number;
  readonly prevTail: THREE.Vector3;
  readonly curTail: THREE.Vector3;
}

interface SpringChainRuntime {
  readonly centerObj: THREE.Object3D;
  readonly colliders: readonly {
    readonly obj: THREE.Object3D;
    readonly def: SpringColliderDef;
  }[];
  readonly joints: readonly SpringJointRuntime[];
}

export class SpringBoneSolver {
  private readonly chains: SpringChainRuntime[] = [];
  private initialized = false;

  constructor(asset: RiggedRefereeAsset) {
    for (const chain of asset.springChains) {
      const centerObj = (chain.centerBoneName && asset.allBonesByName.get(chain.centerBoneName)) || asset.root;
      const colliders: { obj: THREE.Object3D; def: SpringColliderDef }[] = [];
      for (const c of chain.colliders) {
        const obj = asset.allBonesByName.get(c.boneName);
        if (obj) colliders.push({ obj, def: c });
      }
      const joints: SpringJointRuntime[] = [];
      for (let i = 0; i < chain.joints.length; i++) {
        const jd = chain.joints[i];
        const bone = asset.allBonesByName.get(jd.boneName);
        if (!bone || !bone.parent) continue;
        const nextBone =
          i + 1 < chain.joints.length
            ? asset.allBonesByName.get(chain.joints[i + 1].boneName)
            : bone.children.find((ch) => ch instanceof THREE.Bone);
        const restLocalDir = nextBone ? nextBone.position.clone() : new THREE.Vector3(0, -0.075, 0);
        const boneLength = Math.max(0.03, restLocalDir.length());
        restLocalDir.normalize();

        joints.push({
          bone,
          parentBone: bone.parent,
          restLocalQuat: bone.quaternion.clone().normalize(),
          restLocalDir,
          boneLength,
          hitRadius: jd.hitRadius,
          stiffness: jd.stiffness,
          gravityPower: jd.gravityPower,
          gravityDir: new THREE.Vector3(...jd.gravityDir).normalize(),
          dragForce: clamp(jd.dragForce, 0.05, 0.95),
          prevTail: new THREE.Vector3(),
          curTail: new THREE.Vector3(),
        });
      }
      if (joints.length > 0) {
        this.chains.push({ centerObj, colliders, joints });
      }
    }
  }

  invalidate(): void {
    this.initialized = false;
  }

  reset(assetRoot: THREE.Object3D): void {
    for (const ch of this.chains) {
      for (const j of ch.joints) {
        j.bone.quaternion.copy(j.restLocalQuat);
      }
    }
    assetRoot.updateMatrixWorld(true);
    for (const ch of this.chains) {
      for (const j of ch.joints) {
        const tailWorld = j.restLocalDir.clone().multiplyScalar(j.boneLength);
        j.bone.localToWorld(tailWorld);
        j.prevTail.copy(tailWorld);
        j.curTail.copy(tailWorld);
      }
    }
    this.initialized = true;
  }

  step(assetRoot: THREE.Object3D, dt: number, enabled: boolean): void {
    if (!enabled) {
      for (const ch of this.chains) {
        for (const j of ch.joints) {
          j.bone.quaternion.copy(j.restLocalQuat);
        }
      }
      this.initialized = false;
      return;
    }

    if (!this.initialized) {
      this.reset(assetRoot);
      return;
    }

    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.033);
    if (safeDt <= 1e-6) return;

    assetRoot.updateMatrixWorld(true);
    const parentWorldQuat = new THREE.Quaternion();
    const headPos = new THREE.Vector3();
    const restWorldDir = new THREE.Vector3();
    const nextTail = new THREE.Vector3();
    const colA = new THREE.Vector3();
    const colB = new THREE.Vector3();
    const closest = new THREE.Vector3();
    const diff = new THREE.Vector3();
    const rotWorld = new THREE.Quaternion();
    const parentInv = new THREE.Quaternion();
    const targetWorldQuat = new THREE.Quaternion();
    const clampAxis = new THREE.Vector3();

    for (const ch of this.chains) {
      for (const j of ch.joints) {
        j.parentBone.getWorldQuaternion(parentWorldQuat);
        j.bone.getWorldPosition(headPos);

        const inertia = j.curTail
          .clone()
          .sub(j.prevTail)
          .multiplyScalar(1 - j.dragForce);
        restWorldDir.copy(j.restLocalDir).applyQuaternion(j.restLocalQuat).applyQuaternion(parentWorldQuat).normalize();
        const stiffnessForce = restWorldDir.clone().multiplyScalar(j.stiffness * safeDt);
        const gravityForce = j.gravityDir.clone().multiplyScalar(j.gravityPower * safeDt);

        nextTail.copy(j.curTail).add(inertia).add(stiffnessForce).add(gravityForce);
        const dir = nextTail.clone().sub(headPos);
        if (dir.lengthSq() < 1e-8) dir.copy(restWorldDir);
        else dir.normalize();
        nextTail.copy(headPos).addScaledVector(dir, j.boneLength);

        for (const col of ch.colliders) {
          colA.set(col.def.offset[0], col.def.offset[1], col.def.offset[2]);
          col.obj.localToWorld(colA);
          const minR = col.def.radius + j.hitRadius;
          if (col.def.kind === 'sphere' || !col.def.tail) {
            diff.subVectors(nextTail, colA);
            const d = diff.length();
            if (d < minR && d > 1e-6) {
              nextTail.copy(colA).addScaledVector(diff, minR / d);
            }
          } else {
            colB.set(col.def.tail[0], col.def.tail[1], col.def.tail[2]);
            col.obj.localToWorld(colB);
            const seg = colB.clone().sub(colA);
            const segLenSq = seg.lengthSq();
            const proj = segLenSq > 1e-8 ? clamp(nextTail.clone().sub(colA).dot(seg) / segLenSq, 0, 1) : 0;
            closest.copy(colA).addScaledVector(seg, proj);
            diff.subVectors(nextTail, closest);
            const d = diff.length();
            if (d < minR && d > 1e-6) {
              nextTail.copy(closest).addScaledVector(diff, minR / d);
            }
          }
        }

        const finalDir = nextTail.clone().sub(headPos);
        if (finalDir.lengthSq() < 1e-8) finalDir.copy(restWorldDir);
        else finalDir.normalize();

        const maxAngle = j.stiffness >= 0.85 ? 0.35 : 0.75;
        if (restWorldDir.dot(finalDir) < Math.cos(maxAngle)) {
          clampAxis.crossVectors(restWorldDir, finalDir);
          if (clampAxis.lengthSq() > 1e-8) {
            clampAxis.normalize();
            finalDir.copy(restWorldDir).applyAxisAngle(clampAxis, maxAngle).normalize();
          } else {
            finalDir.copy(restWorldDir);
          }
        }
        nextTail.copy(headPos).addScaledVector(finalDir, j.boneLength);

        j.prevTail.copy(j.curTail);
        j.curTail.copy(nextTail);

        rotWorld.setFromUnitVectors(restWorldDir, finalDir);
        targetWorldQuat.copy(rotWorld).multiply(parentWorldQuat).multiply(j.restLocalQuat).normalize();
        parentInv.copy(parentWorldQuat).invert();
        j.bone.quaternion.copy(parentInv).multiply(targetWorldQuat).normalize();
        j.bone.updateMatrixWorld(true);
      }
    }
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  getChainCount(): number {
    return this.chains.length;
  }
}

const REFEREE_LOCAL_OFFSETS: Readonly<Record<HumanoidBoneName, readonly [number, number, number]>> = {
  hips: [0, 0, 0],
  spine: [0, REFEREE_DIMENSIONS.spineToHip, 0],
  chest: [0, REFEREE_DIMENSIONS.spineLen, 0],
  neck: [0, REFEREE_DIMENSIONS.chestLen, 0],
  head: [0, REFEREE_DIMENSIONS.neckLen, 0],
  leftEye: [0.029, 0.092, 0.078],
  rightEye: [-0.029, 0.092, 0.078],
  leftShoulder: [REFEREE_DIMENSIONS.clavicleRootX, REFEREE_DIMENSIONS.shoulderChestY, 0.004],
  leftUpperArm: [REFEREE_DIMENSIONS.clavicleLen, 0, 0],
  leftLowerArm: [0, REFEREE_DIMENSIONS.upperArmLen, 0],
  leftHand: [0, REFEREE_DIMENSIONS.forearmLen, 0],
  rightShoulder: [-REFEREE_DIMENSIONS.clavicleRootX, REFEREE_DIMENSIONS.shoulderChestY, 0.004],
  rightUpperArm: [-REFEREE_DIMENSIONS.clavicleLen, 0, 0],
  rightLowerArm: [0, REFEREE_DIMENSIONS.upperArmLen, 0],
  rightHand: [0, REFEREE_DIMENSIONS.forearmLen, 0],
  leftUpperLeg: [REFEREE_DIMENSIONS.hipHalfWidth, 0, 0],
  leftLowerLeg: [0, REFEREE_DIMENSIONS.thighLen, 0],
  leftFoot: [0, REFEREE_DIMENSIONS.shinLen, 0],
  rightUpperLeg: [-REFEREE_DIMENSIONS.hipHalfWidth, 0, 0],
  rightLowerLeg: [0, REFEREE_DIMENSIONS.thighLen, 0],
  rightFoot: [0, REFEREE_DIMENSIONS.shinLen, 0],
};

function computeRefereeFK(
  rootPos: THREE.Vector3,
  boneLocalQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>,
): {
  boneWorldPos: Record<HumanoidBoneName, THREE.Vector3>;
  boneWorldQuat: Record<HumanoidBoneName, THREE.Quaternion>;
} {
  const boneWorldPos = {} as Record<HumanoidBoneName, THREE.Vector3>;
  const boneWorldQuat = {} as Record<HumanoidBoneName, THREE.Quaternion>;
  const tmpOff = new THREE.Vector3();

  for (const name of HUMANOID_BONES) {
    const parent = HUMANOID_PARENTS[name];
    if (!parent) {
      boneWorldPos[name] = rootPos.clone();
      boneWorldQuat[name] = boneLocalQuat[name].clone().normalize();
    } else {
      const off = REFEREE_LOCAL_OFFSETS[name];
      const pPos = boneWorldPos[parent];
      const pQuat = boneWorldQuat[parent];
      boneWorldPos[name] = tmpOff.set(off[0], off[1], off[2]).applyQuaternion(pQuat).add(pPos).clone();
      boneWorldQuat[name] = pQuat.clone().multiply(boneLocalQuat[name]).normalize();
    }
  }
  return { boneWorldPos, boneWorldQuat };
}

export class RefereePoseInertializer {
  private initialized = false;
  private halfLife = 0.075;
  private transitionRemaining = 0;
  private readonly curRootPos = new THREE.Vector3();
  private readonly curQuats = {} as Record<HumanoidBoneName, THREE.Quaternion>;

  constructor() {
    for (const name of HUMANOID_BONES) {
      this.curQuats[name] = new THREE.Quaternion();
    }
  }

  reset(): void {
    this.initialized = false;
    this.halfLife = 0.075;
    this.transitionRemaining = 0;
    this.curRootPos.set(0, 0, 0);
    for (const name of HUMANOID_BONES) {
      this.curQuats[name].identity();
    }
  }

  notifyTransition(halfLife = 0.085): void {
    const safeHl = Number.isFinite(halfLife) ? clamp(halfLife, 0.04, 0.28) : 0.085;
    this.halfLife = Math.max(this.halfLife, safeHl);
    this.transitionRemaining = Math.max(this.transitionRemaining, clamp(safeHl * 2.2, 0.08, 0.22));
  }

  step(target: SolvedRefereePose, dt: number, spec?: TableSpec): SolvedRefereePose {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.05);
    if (!this.initialized) {
      this.curRootPos.copy(target.rootPos);
      for (const name of HUMANOID_BONES) {
        this.curQuats[name].copy(target.boneLocalQuat[name]).normalize();
      }
      this.initialized = true;
      return target;
    }

    if (safeDt > 0) {
      if (this.transitionRemaining > 0) {
        this.transitionRemaining = Math.max(0, this.transitionRemaining - safeDt);
        if (this.transitionRemaining <= 0) this.halfLife = 0.075;
      }
      const rootDist = this.curRootPos.distanceTo(target.rootPos);
      const effHalfLife = this.transitionRemaining > 0 || rootDist > 0.04 ? this.halfLife : 0.016;
      const alpha = 1 - Math.exp((-safeDt * Math.LN2) / Math.max(0.012, effHalfLife));
      this.curRootPos.lerp(target.rootPos, alpha);
      if (spec) {
        const [sx, sz] = clampOutsideTable(this.curRootPos.x, this.curRootPos.z, spec, 0.125);
        this.curRootPos.x = sx;
        this.curRootPos.z = sz;
      }
      for (const name of HUMANOID_BONES) {
        this.curQuats[name].slerp(target.boneLocalQuat[name], alpha).normalize();
      }
    }

    const boneLocalQuat = {} as Record<HumanoidBoneName, THREE.Quaternion>;
    for (const name of HUMANOID_BONES) {
      boneLocalQuat[name] = this.curQuats[name].clone();
    }
    const fk = computeRefereeFK(this.curRootPos, boneLocalQuat);
    const minFootY = Math.min(fk.boneWorldPos.leftFoot.y, fk.boneWorldPos.rightFoot.y);
    if (minFootY < ANKLE_Y) {
      const liftY = ANKLE_Y - minFootY;
      this.curRootPos.y += liftY;
      for (const name of HUMANOID_BONES) {
        fk.boneWorldPos[name].y += liftY;
      }
    }

    const leftHandSocketPos = new THREE.Vector3(0, REFEREE_DIMENSIONS.handPalmOffset, 0)
      .applyQuaternion(fk.boneWorldQuat.leftHand)
      .add(fk.boneWorldPos.leftHand);
    const rightHandSocketPos = new THREE.Vector3(0, REFEREE_DIMENSIONS.handPalmOffset, 0)
      .applyQuaternion(fk.boneWorldQuat.rightHand)
      .add(fk.boneWorldPos.rightHand);

    const chestUp = new THREE.Vector3(0, 1, 0).applyQuaternion(fk.boneWorldQuat.chest);
    const hipsFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(fk.boneWorldQuat.hips);
    hipsFwd.y = 0;
    if (hipsFwd.lengthSq() < 1e-8) hipsFwd.set(1, 0, 0);
    else hipsFwd.normalize();
    const smoothSpinePitchRad = Math.atan2(chestUp.dot(hipsFwd), Math.max(1e-4, chestUp.y));

    return {
      rootPos: this.curRootPos.clone(),
      boneWorldPos: fk.boneWorldPos,
      boneWorldQuat: fk.boneWorldQuat,
      boneLocalQuat,
      spinePitchRad: smoothSpinePitchRad,
      leftHandSocketPos,
      rightHandSocketPos,
      triangleProp: target.triangleProp,
      lookAngles: target.lookAngles,
      expressions: target.expressions,
    };
  }
}
