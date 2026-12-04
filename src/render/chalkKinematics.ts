import * as THREE from 'three';

import {
  DEFAULT_LEFT_HAND_REST_RIG,
  FINGER_IDS,
  HAND_JOINT_NAMES,
  HAND_JOINT_PARENTS,
  solveBentArmIK,
} from './handKinematics.ts';
import type {
  ArmChainPose,
  FingerId,
  HandJointName,
  HandRestRig,
  SolvedHandPose,
  TransformFrame,
} from './handKinematics.ts';

export const CHALK_CUBE_SIZE = 0.023;

export interface ChalkPinchInput {
  /** 0..1 overall rub progress across the 3 swipes. */
  readonly rubPhase: number;
  /** 0..1 progress inside the current swipe arc. */
  readonly swipeProgress: number;
  /** 0, 1, or 2 discrete swipe index. */
  readonly swipeIndex: number;
  /** 0..1 instantaneous arc velocity. */
  readonly swipeSpeed: number;
  /** 0..1 viewmodel blend weight. */
  readonly blend: number;
  /** Minimum safe world-relative arm floor offset in handRoot local Y. */
  readonly armFloorY?: number;
}

export interface SolvedChalkHandPose {
  readonly hand: SolvedHandPose;
  readonly chalkCube: TransformFrame;
  readonly chalkFacePoint: THREE.Vector3;
}

type NonThumbFinger = 'index' | 'middle' | 'ring' | 'pinky';

interface FingerAngles {
  archFlex: number;
  mcpFlex: number;
  mcpSplay: number;
  pipFlex: number;
  dipOffset: number;
}

interface ThumbAngles {
  cmcFlex: number;
  cmcAbd: number;
  cmcPronTrim: number;
  mcpFlex: number;
  mcpAbd: number;
  ipFlex: number;
}

interface FingerMeta {
  readonly metacarpal: HandJointName;
  readonly proximal: HandJointName;
  readonly intermediate: HandJointName;
  readonly distal: HandJointName;
  readonly tip: HandJointName;
  readonly tipPadLocal: readonly [number, number, number];
  readonly nailLocal: readonly [number, number, number];
}

const NON_THUMB_FINGERS: readonly NonThumbFinger[] = ['index', 'middle', 'ring', 'pinky'];

const FINGER_META: Readonly<Record<NonThumbFinger, FingerMeta>> = {
  index: {
    metacarpal: 'index-finger-metacarpal',
    proximal: 'index-finger-phalanx-proximal',
    intermediate: 'index-finger-phalanx-intermediate',
    distal: 'index-finger-phalanx-distal',
    tip: 'index-finger-tip',
    tipPadLocal: [0, -0.0062, -0.0175],
    nailLocal: [-0.0001, 0.00405, -0.0138],
  },
  middle: {
    metacarpal: 'middle-finger-metacarpal',
    proximal: 'middle-finger-phalanx-proximal',
    intermediate: 'middle-finger-phalanx-intermediate',
    distal: 'middle-finger-phalanx-distal',
    tip: 'middle-finger-tip',
    tipPadLocal: [0, -0.0066, -0.0185],
    nailLocal: [0.0003, 0.00420, -0.0148],
  },
  ring: {
    metacarpal: 'ring-finger-metacarpal',
    proximal: 'ring-finger-phalanx-proximal',
    intermediate: 'ring-finger-phalanx-intermediate',
    distal: 'ring-finger-phalanx-distal',
    tip: 'ring-finger-tip',
    tipPadLocal: [0, -0.0064, -0.0175],
    nailLocal: [0.0001, 0.00462, -0.0142],
  },
  pinky: {
    metacarpal: 'pinky-finger-metacarpal',
    proximal: 'pinky-finger-phalanx-proximal',
    intermediate: 'pinky-finger-phalanx-intermediate',
    distal: 'pinky-finger-phalanx-distal',
    tip: 'pinky-finger-tip',
    tipPadLocal: [0, -0.0055, -0.0155],
    nailLocal: [-0.0001, 0.00405, -0.0124],
  },
};

const THUMB_PAD_LOCAL: readonly [number, number, number] = [0, -0.0072, -0.0155];
const THUMB_NAIL_LOCAL: readonly [number, number, number] = [0.0002, 0.00388, -0.0160];

const WRIST_BASE_QUAT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-1, 0, 0),
  ),
);

const SWIPE_HALF_AMPLITUDE = 0.013;
const SWIPE_RETURN_LIFT_X = 0.0042;
const SWIPE_ARC_BOW = 0.0020;

const SWIPE_CHORDS: readonly (readonly [number, number])[] = [
  [-0.82, 0.57],
  [-0.50, -0.87],
  [-0.94, 0.34],
];

const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpQ = new THREE.Quaternion();
const _tmpX = new THREE.Vector3();
const _tmpY = new THREE.Vector3();
const _tmpZ = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function sanitize01(v: number, fallback: number): number {
  return Number.isFinite(v) ? clamp(v, 0, 1) : fallback;
}

function deltaToQuat(flex: number, splay: number, roll: number, out: THREE.Quaternion): THREE.Quaternion {
  _tmpEuler.set(flex, splay, roll, 'YXZ');
  return out.setFromEuler(_tmpEuler);
}

function propagateStep(
  rig: HandRestRig,
  name: HandJointName,
  flex: number,
  splay: number,
  roll: number,
  positions: Record<HandJointName, THREE.Vector3>,
  quaternions: Record<HandJointName, THREE.Quaternion>,
): void {
  const parent = HAND_JOINT_PARENTS[name];
  if (!parent) return;
  const parentPos = positions[parent];
  const parentQuat = quaternions[parent];
  positions[name].copy(rig.localOffsets[name]).applyQuaternion(parentQuat).add(parentPos);
  deltaToQuat(flex, splay, roll, _tmpQ);
  quaternions[name].copy(parentQuat).multiply(rig.localQuats[name]).multiply(_tmpQ).normalize();
}

function transformLocalPoint(
  origin: THREE.Vector3,
  quat: THREE.Quaternion,
  localOffset: readonly [number, number, number],
): THREE.Vector3 {
  return new THREE.Vector3(localOffset[0], localOffset[1], localOffset[2])
    .applyQuaternion(quat)
    .add(origin);
}

function buildNailFrame(
  distalPos: THREE.Vector3,
  distalQuat: THREE.Quaternion,
  localOffset: readonly [number, number, number],
): TransformFrame {
  _tmpX.set(-1, 0, 0).applyQuaternion(distalQuat).normalize();
  _tmpY.set(0, 1, 0).applyQuaternion(distalQuat).normalize();
  _tmpZ.set(0, 0, -1).applyQuaternion(distalQuat).normalize();
  _tmpMat.makeBasis(_tmpX, _tmpY, _tmpZ);

  return {
    position: transformLocalPoint(distalPos, distalQuat, localOffset),
    quaternion: new THREE.Quaternion().setFromRotationMatrix(_tmpMat).normalize(),
  };
}

export function solveChalkPinchSkeleton(
  rig: HandRestRig = DEFAULT_LEFT_HAND_REST_RIG,
  input: ChalkPinchInput,
): SolvedChalkHandPose {
  const rubPhase = sanitize01(input.rubPhase, 0);
  const swipeProgress = sanitize01(input.swipeProgress, 0.5);
  const swipeSpeed = sanitize01(input.swipeSpeed, 0);
  const blend = sanitize01(input.blend, 1);
  const rawIdx = Number.isFinite(input.swipeIndex) ? Math.round(input.swipeIndex) : 0;
  const swipeIdx = ((rawIdx % 3) + 3) % 3;

  const s = (swipeProgress - 0.5) * 2;
  const contactPressure = (1 - s * s) * (0.65 + 0.35 * swipeSpeed);
  const [chordY, chordZ] = SWIPE_CHORDS[swipeIdx];
  const perpY = -chordZ;
  const perpZ = chordY;
  const rubDrift = (rubPhase - 0.5) * 0.08;

  const wristPitch = -0.15 + s * chordY * 0.12 + (swipeIdx - 1) * 0.04;
  const wristYaw = -1.15 + s * chordZ * 0.11 + rubDrift * 0.4;
  const wristRoll = 1.25 + s * 0.16 + (swipeIdx - 1) * 0.06;

  const gripTighten = contactPressure * 0.028;

  const thumb: ThumbAngles = {
    cmcFlex: -0.38 - gripTighten * 0.45,
    cmcAbd: -0.02,
    cmcPronTrim: -0.34,
    mcpFlex: -0.20 - gripTighten * 0.35,
    mcpAbd: 0.02,
    ipFlex: -0.22 - gripTighten * 0.4,
  };

  const fingers: Record<NonThumbFinger, FingerAngles> = {
    index: {
      archFlex: 0,
      mcpFlex: -0.18 - gripTighten * 0.35,
      mcpSplay: -0.04,
      pipFlex: -0.94 - gripTighten * 0.5,
      dipOffset: 0,
    },
    middle: {
      archFlex: 0,
      mcpFlex: -0.36 - gripTighten * 0.35,
      mcpSplay: -0.22,
      pipFlex: -1.10 - gripTighten * 0.5,
      dipOffset: 0,
    },
    ring: {
      archFlex: -0.16,
      mcpFlex: -1.18,
      mcpSplay: 0.04,
      pipFlex: -1.42,
      dipOffset: 0.02,
    },
    pinky: {
      archFlex: -0.26,
      mcpFlex: -1.26,
      mcpSplay: 0.08,
      pipFlex: -1.36,
      dipOffset: 0.02,
    },
  };

  const positions = {} as Record<HandJointName, THREE.Vector3>;
  const quaternions = {} as Record<HandJointName, THREE.Quaternion>;
  for (const name of HAND_JOINT_NAMES) {
    positions[name] = new THREE.Vector3();
    quaternions[name] = new THREE.Quaternion();
  }

  positions['wrist'].set(0, 0, 0);
  deltaToQuat(wristPitch, wristYaw, wristRoll, _tmpQ);
  quaternions['wrist'].copy(WRIST_BASE_QUAT).multiply(_tmpQ).normalize();

  const cmcPron = -0.32 * thumb.cmcFlex + thumb.cmcPronTrim;
  propagateStep(rig, 'thumb-metacarpal', thumb.cmcFlex, thumb.cmcAbd, cmcPron, positions, quaternions);
  propagateStep(rig, 'thumb-phalanx-proximal', thumb.mcpFlex, thumb.mcpAbd, 0, positions, quaternions);
  propagateStep(rig, 'thumb-phalanx-distal', thumb.ipFlex, 0, 0, positions, quaternions);
  propagateStep(rig, 'thumb-tip', 0, 0, 0, positions, quaternions);

  for (const id of NON_THUMB_FINGERS) {
    const meta = FINGER_META[id];
    const f = fingers[id];
    const dipFlex = clamp(f.pipFlex * 0.62 + f.dipOffset, -1.26, 0.12);
    propagateStep(rig, meta.metacarpal, f.archFlex, 0, f.archFlex * 0.25, positions, quaternions);
    propagateStep(rig, meta.proximal, f.mcpFlex, f.mcpSplay, 0, positions, quaternions);
    propagateStep(rig, meta.intermediate, f.pipFlex, 0, 0, positions, quaternions);
    propagateStep(rig, meta.distal, dipFlex, 0, 0, positions, quaternions);
    propagateStep(rig, meta.tip, 0, 0, 0, positions, quaternions);
  }

  const thumbPad = transformLocalPoint(
    positions['thumb-phalanx-distal'],
    quaternions['thumb-phalanx-distal'],
    THUMB_PAD_LOCAL,
  );
  const indexPad = transformLocalPoint(
    positions['index-finger-phalanx-distal'],
    quaternions['index-finger-phalanx-distal'],
    FINGER_META.index.tipPadLocal,
  );
  const middlePad = transformLocalPoint(
    positions['middle-finger-phalanx-distal'],
    quaternions['middle-finger-phalanx-distal'],
    FINGER_META.middle.tipPadLocal,
  );

  const fingerMid = new THREE.Vector3().addVectors(indexPad, middlePad).multiplyScalar(0.5);
  const cubeCenter = new THREE.Vector3().addVectors(thumbPad, fingerMid).multiplyScalar(0.5);

  const pinchAxis = new THREE.Vector3().subVectors(fingerMid, thumbPad);
  if (pinchAxis.lengthSq() < 1e-8) {
    pinchAxis.set(0, -1, 0);
  } else {
    pinchAxis.normalize();
  }

  const spanRaw = new THREE.Vector3().subVectors(indexPad, middlePad);
  const spanAxis = spanRaw.addScaledVector(pinchAxis, -spanRaw.dot(pinchAxis));
  if (spanAxis.lengthSq() < 1e-8) {
    spanAxis.set(0, 0, 1).addScaledVector(pinchAxis, -pinchAxis.z);
    if (spanAxis.lengthSq() < 1e-8) spanAxis.set(1, 0, 0);
  }
  spanAxis.normalize();

  const faceNormal = new THREE.Vector3().crossVectors(pinchAxis, spanAxis).normalize();
  const toWrist = new THREE.Vector3().subVectors(positions['wrist'], cubeCenter);
  if (faceNormal.dot(toWrist) > 0) {
    faceNormal.negate();
  }
  const cubeX = new THREE.Vector3().crossVectors(faceNormal, pinchAxis).normalize();
  const cubeQuat = new THREE.Quaternion()
    .setFromRotationMatrix(_tmpMat.makeBasis(cubeX, faceNormal, pinchAxis))
    .normalize();

  const chalkFacePoint = cubeCenter.clone().addScaledVector(faceNormal, CHALK_CUBE_SIZE * 0.5);

  const smoothBlend = blend * blend * (3 - 2 * blend);
  const retract = 1 - smoothBlend;
  const strokePos = s * SWIPE_HALF_AMPLITUDE;
  const bow = (1 - s * s) * SWIPE_ARC_BOW;
  const targetContact = new THREE.Vector3(
    SWIPE_RETURN_LIFT_X * s * s + retract * 0.028,
    chordY * strokePos + perpY * bow - retract * 0.016,
    chordZ * strokePos + perpZ * bow - retract * 0.044,
  );

  const shift = new THREE.Vector3().subVectors(targetContact, chalkFacePoint);
  for (const name of HAND_JOINT_NAMES) {
    positions[name].add(shift);
  }
  cubeCenter.add(shift);
  chalkFacePoint.add(shift);

  const wristPos = positions['wrist'];
  const wristQuat = quaternions['wrist'];
  const wristMountPos = new THREE.Vector3(-0.0011, -0.0008, 0.011)
    .applyQuaternion(wristQuat)
    .add(wristPos);

  const arm: ArmChainPose = solveBentArmIK({
    wrist: wristMountPos,
    posture: 'open',
    railSide: 0,
    sideRailDist: Infinity,
    archHeight: 0.055,
    reachDist: 0.24,
    armFloorY: input.armFloorY,
  });

  const wristFwd = arm.forearmDir.clone().negate().normalize();
  const wristDorsalHint = new THREE.Vector3(0, 1, 0).applyQuaternion(wristQuat);
  const wristRight = new THREE.Vector3().crossVectors(wristFwd, wristDorsalHint);
  if (wristRight.lengthSq() < 1e-6) wristRight.set(0, 0, 1);
  else wristRight.normalize();
  const wristUp = new THREE.Vector3().crossVectors(wristRight, wristFwd).normalize();
  const wristFrame: TransformFrame = {
    position: wristMountPos,
    quaternion: new THREE.Quaternion()
      .setFromRotationMatrix(_tmpMat.makeBasis(wristFwd, wristUp, wristRight))
      .normalize(),
  };

  const ringProxPos = positions['ring-finger-phalanx-proximal'];
  const ringInterPos = positions['ring-finger-phalanx-intermediate'];
  const ringProxQuat = quaternions['ring-finger-phalanx-proximal'];
  const ringAxis = new THREE.Vector3().subVectors(ringInterPos, ringProxPos).normalize();
  const ringDorsal = new THREE.Vector3(0, 1, 0).applyQuaternion(ringProxQuat).normalize();
  const ringSide = new THREE.Vector3().crossVectors(ringAxis, ringDorsal).normalize();
  ringDorsal.crossVectors(ringSide, ringAxis).normalize();
  const ringFrame: TransformFrame = {
    position: transformLocalPoint(ringProxPos, ringProxQuat, [0.0014, -0.0020, -0.0175]),
    quaternion: new THREE.Quaternion()
      .setFromRotationMatrix(_tmpMat.makeBasis(ringSide, ringAxis, ringDorsal))
      .normalize(),
  };

  const idxAnchor = new THREE.Vector3().lerpVectors(
    positions['index-finger-phalanx-proximal'],
    positions['index-finger-phalanx-intermediate'],
    0.44,
  );
  const midAnchor = new THREE.Vector3().lerpVectors(
    positions['middle-finger-phalanx-proximal'],
    positions['middle-finger-phalanx-intermediate'],
    0.44,
  );
  const cigPos = new THREE.Vector3().lerpVectors(idxAnchor, midAnchor, 0.52);
  const cigaretteFrame: TransformFrame = {
    position: cigPos,
    quaternion: new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0.68, 0.48, -0.55).normalize(),
    ),
  };

  const nailFrames = {} as Record<FingerId, TransformFrame>;
  for (const fingerId of FINGER_IDS) {
    if (fingerId === 'thumb') {
      nailFrames.thumb = buildNailFrame(
        positions['thumb-phalanx-distal'],
        quaternions['thumb-phalanx-distal'],
        THUMB_NAIL_LOCAL,
      );
    } else {
      const meta = FINGER_META[fingerId];
      nailFrames[fingerId] = buildNailFrame(
        positions[meta.distal],
        quaternions[meta.distal],
        meta.nailLocal,
      );
    }
  }

  const dof = {
    wristPos: [wristPos.x, wristPos.y, wristPos.z] as [number, number, number],
    wristPitch,
    wristYaw,
    wristRoll,
    thumb,
    fingers,
  };
  const psdWeights = [0.78, 0.72, clamp(0.55 + contactPressure * 0.45, 0, 1)] as const;

  const handPose = {
    postureKey: 'open' as const,
    dof,
    psdWeights,
    positions,
    quaternions,
    arm,
    wristFrame,
    ringFrame,
    cigaretteFrame,
    nailFrames,
  };

  return {
    hand: handPose,
    chalkCube: {
      position: cubeCenter,
      quaternion: cubeQuat,
    },
    chalkFacePoint,
  };
}
