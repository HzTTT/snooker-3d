import * as THREE from 'three';

import type { HandGestureId } from '../../shared/progression.ts';
import type { BridgeAccessoryId, BridgePosture } from '../game/bridge.ts';

export const MIN_ARCH_HEIGHT = 0.015;
export const MAX_ARCH_HEIGHT = 0.105;
export const SIDE_RAIL_LEDGE_H = 0.043;

export const FOREARM_LEN = 0.275;
export const UPPER_ARM_LEN = 0.315;
const MAX_ARM_REACH_RATIO = 0.945;
const MIN_ARM_REACH_LEN = 0.455;
const MAX_ARM_REACH_LEN = (FOREARM_LEN + UPPER_ARM_LEN) * MAX_ARM_REACH_RATIO;

export const HAND_JOINT_NAMES = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  'index-finger-metacarpal',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-metacarpal',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-metacarpal',
  'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal',
  'ring-finger-tip',
  'pinky-finger-metacarpal',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal',
  'pinky-finger-tip',
] as const;

export type HandJointName = (typeof HAND_JOINT_NAMES)[number];

export const HAND_JOINT_PARENTS: Readonly<Record<HandJointName, HandJointName | null>> = {
  'wrist': null,
  'thumb-metacarpal': 'wrist',
  'thumb-phalanx-proximal': 'thumb-metacarpal',
  'thumb-phalanx-distal': 'thumb-phalanx-proximal',
  'thumb-tip': 'thumb-phalanx-distal',
  'index-finger-metacarpal': 'wrist',
  'index-finger-phalanx-proximal': 'index-finger-metacarpal',
  'index-finger-phalanx-intermediate': 'index-finger-phalanx-proximal',
  'index-finger-phalanx-distal': 'index-finger-phalanx-intermediate',
  'index-finger-tip': 'index-finger-phalanx-distal',
  'middle-finger-metacarpal': 'wrist',
  'middle-finger-phalanx-proximal': 'middle-finger-metacarpal',
  'middle-finger-phalanx-intermediate': 'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-distal': 'middle-finger-phalanx-intermediate',
  'middle-finger-tip': 'middle-finger-phalanx-distal',
  'ring-finger-metacarpal': 'wrist',
  'ring-finger-phalanx-proximal': 'ring-finger-metacarpal',
  'ring-finger-phalanx-intermediate': 'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-distal': 'ring-finger-phalanx-intermediate',
  'ring-finger-tip': 'ring-finger-phalanx-distal',
  'pinky-finger-metacarpal': 'wrist',
  'pinky-finger-phalanx-proximal': 'pinky-finger-metacarpal',
  'pinky-finger-phalanx-intermediate': 'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-distal': 'pinky-finger-phalanx-intermediate',
  'pinky-finger-tip': 'pinky-finger-phalanx-distal',
};

export interface HandRestTransform {
  readonly position: readonly [number, number, number];
  readonly quaternion: readonly [number, number, number, number];
}

export interface HandRestRig {
  readonly restPositions: Readonly<Record<HandJointName, THREE.Vector3>>;
  readonly restQuaternions: Readonly<Record<HandJointName, THREE.Quaternion>>;
  readonly localOffsets: Readonly<Record<HandJointName, THREE.Vector3>>;
  readonly localQuats: Readonly<Record<HandJointName, THREE.Quaternion>>;
}

const DEFAULT_REST_TRANSFORMS: Readonly<Record<HandJointName, HandRestTransform>> = {
  'wrist': { position: [-0.0373242, 0.0559862, 0.0081139], quaternion: [-0.5, 0.4999999, 0.5000001, 0.5] },
  'thumb-metacarpal': { position: [-0.0181664, 0.0200278, -0.0199146], quaternion: [-0.4703247, -0.1282258, 0.2412998, 0.8391229] },
  'thumb-phalanx-proximal': { position: [-0.0030165, -0.0032324, -0.0368418], quaternion: [-0.4188999, -0.0301702, 0.2551364, 0.8709294] },
  'thumb-phalanx-distal': { position: [0.0063877, -0.027137, -0.0587986], quaternion: [-0.3419427, -0.1081819, 0.2115199, 0.9091926] },
  'thumb-tip': { position: [0.011588, -0.0356918, -0.0697847], quaternion: [-0.3449789, -0.112945, 0.2080985, 0.9082555] },
  'index-finger-metacarpal': { position: [-0.0318361, 0.0195827, -0.0013779], quaternion: [-0.4532654, 0.4435974, 0.5670295, 0.5255943] },
  'index-finger-phalanx-proximal': { position: [-0.0300077, -0.03601, -0.0154367], quaternion: [-0.5444236, 0.4722786, 0.4954669, 0.4848386] },
  'index-finger-phalanx-intermediate': { position: [-0.0267737, -0.0777682, -0.013908], quaternion: [-0.5382314, 0.4891959, 0.5052359, 0.4644685] },
  'index-finger-phalanx-distal': { position: [-0.0245551, -0.1019338, -0.0125777], quaternion: [-0.513785, 0.5400512, 0.4610531, 0.4814558] },
  'index-finger-tip': { position: [-0.025165, -0.1134312, -0.0113111], quaternion: [-0.5076467, 0.5416582, 0.4625136, 0.4847499] },
  'middle-finger-metacarpal': { position: [-0.0316177, 0.0268799, 0.0048548], quaternion: [-0.4757655, 0.5179136, 0.5362814, 0.4667066] },
  'middle-finger-phalanx-proximal': { position: [-0.034781, -0.0356604, 0.006388], quaternion: [-0.542233, 0.5000707, 0.5059326, 0.447152] },
  'middle-finger-phalanx-intermediate': { position: [-0.0303027, -0.0821293, 0.0107542], quaternion: [-0.5394282, 0.510322, 0.5058163, 0.4390199] },
  'middle-finger-phalanx-distal': { position: [-0.0275314, -0.1093694, 0.0137999], quaternion: [-0.4928462, 0.5860537, 0.4549646, 0.4545887] },
  'middle-finger-tip': { position: [-0.0285608, -0.1214215, 0.0154163], quaternion: [-0.4837683, 0.5799127, 0.4660278, 0.4609638] },
  'ring-finger-metacarpal': { position: [-0.0316177, 0.0289957, 0.0163798], quaternion: [-0.4902721, 0.5993519, 0.5189192, 0.3621235] },
  'ring-finger-phalanx-proximal': { position: [-0.0307949, -0.0287075, 0.0255792], quaternion: [-0.5533527, 0.5579478, 0.4862255, 0.3822039] },
  'ring-finger-phalanx-intermediate': { position: [-0.0264394, -0.0703282, 0.034875], quaternion: [-0.5413359, 0.5764594, 0.4967612, 0.3576007] },
  'ring-finger-phalanx-distal': { position: [-0.0231555, -0.0959017, 0.0413061], quaternion: [-0.5157425, 0.5801672, 0.5023487, 0.3808694] },
  'ring-finger-tip': { position: [-0.0223819, -0.1075859, 0.0436366], quaternion: [-0.5114534, 0.573781, 0.5038201, 0.3941524] },
  'pinky-finger-metacarpal': { position: [-0.0279043, 0.0219127, 0.0311125], quaternion: [-0.4727671, 0.6386725, 0.5336524, 0.2894887] },
  'pinky-finger-phalanx-proximal': { position: [-0.023633, -0.0179096, 0.043168], quaternion: [-0.5239799, 0.5875871, 0.516337, 0.33702] },
  'pinky-finger-phalanx-intermediate': { position: [-0.0192069, -0.0514167, 0.0504814], quaternion: [-0.5180792, 0.6274259, 0.4979428, 0.2999726] },
  'pinky-finger-phalanx-distal': { position: [-0.0163523, -0.070417, 0.0570688], quaternion: [-0.4820375, 0.621573, 0.5104834, 0.3474098] },
  'pinky-finger-tip': { position: [-0.0155625, -0.0819207, 0.060045], quaternion: [-0.47842, 0.6193712, 0.515121, 0.3494911] },
};

export function buildHandRestRigFromTransforms(
  transforms: Readonly<Record<HandJointName, HandRestTransform>>,
): HandRestRig {
  const restPositions = {} as Record<HandJointName, THREE.Vector3>;
  const restQuaternions = {} as Record<HandJointName, THREE.Quaternion>;
  const localOffsets = {} as Record<HandJointName, THREE.Vector3>;
  const localQuats = {} as Record<HandJointName, THREE.Quaternion>;

  for (const name of HAND_JOINT_NAMES) {
    const t = transforms[name];
    restPositions[name] = new THREE.Vector3(t.position[0], t.position[1], t.position[2]);
    restQuaternions[name] = new THREE.Quaternion(
      t.quaternion[0],
      t.quaternion[1],
      t.quaternion[2],
      t.quaternion[3],
    ).normalize();
  }

  for (const name of HAND_JOINT_NAMES) {
    const parent = HAND_JOINT_PARENTS[name];
    if (!parent) {
      localOffsets[name] = new THREE.Vector3();
      localQuats[name] = new THREE.Quaternion();
    } else {
      const invParentQ = restQuaternions[parent].clone().invert();
      localOffsets[name] = restPositions[name]
        .clone()
        .sub(restPositions[parent])
        .applyQuaternion(invParentQ);
      localQuats[name] = invParentQ.clone().multiply(restQuaternions[name]).normalize();
    }
  }

  return { restPositions, restQuaternions, localOffsets, localQuats };
}

export function buildHandRestRigFromBones(
  bonesByName: ReadonlyMap<string, THREE.Object3D>,
): HandRestRig {
  const transforms = {} as Record<HandJointName, HandRestTransform>;
  for (const name of HAND_JOINT_NAMES) {
    const bone = bonesByName.get(name);
    if (bone) {
      const q = bone.quaternion.clone().normalize();
      transforms[name] = {
        position: [bone.position.x, bone.position.y, bone.position.z],
        quaternion: [q.x, q.y, q.z, q.w],
      };
    } else {
      transforms[name] = DEFAULT_REST_TRANSFORMS[name];
    }
  }
  return buildHandRestRigFromTransforms(transforms);
}

export const DEFAULT_LEFT_HAND_REST_RIG: HandRestRig = buildHandRestRigFromTransforms(DEFAULT_REST_TRANSFORMS);

/**
 * Pure det=+1 basis mapping WebXR wrist axes into `handRoot`:
 *   +X_wrist (radial / thumb side) -> +Z_handRoot (player's right)
 *   +Y_wrist (dorsal / back of hand) -> +Y_handRoot (up off baize)
 *   +Z_wrist (proximal / toward arm) -> -X_handRoot (back toward player)
 */
const WRIST_BASE_QUAT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-1, 0, 0),
  ),
);

export type FingerId = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';
export type NonThumbFingerId = 'index' | 'middle' | 'ring' | 'pinky';

export const FINGER_IDS: readonly FingerId[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];
export const NON_THUMB_FINGERS: readonly NonThumbFingerId[] = ['index', 'middle', 'ring', 'pinky'];

export type HandPostureKey =
  | 'open'
  | 'rail-over'
  | 'rail-frozen'
  | 'rail-side-left'
  | 'rail-side-right'
  | 'elevated';

export interface JointDelta {
  readonly flex: number;
  readonly splay: number;
  readonly roll: number;
}

export interface FingerPoseRecipe {
  readonly metacarpal: JointDelta;
  readonly proximal: JointDelta;
  readonly intermediate: JointDelta;
  readonly distal: JointDelta;
}

export interface ThumbPoseRecipe {
  readonly metacarpal: JointDelta;
  readonly proximal: JointDelta;
  readonly distal: JointDelta;
}

export type TapPatternId =
  | 'index-double-tap'
  | 'middle-ring-flick'
  | 'three-finger-ripple'
  | 'outer-finger-tap'
  | 'thumb-settle';

export interface PosturePoseRecipe {
  readonly wristOffsetLow: readonly [number, number, number];
  readonly wristOffsetHigh: readonly [number, number, number];
  readonly wristOrientLow: JointDelta;
  readonly wristOrientHigh: JointDelta;
  readonly archWristGain: number;
  readonly thumb: ThumbPoseRecipe;
  readonly thumbHigh: ThumbPoseRecipe;
  readonly fingers: Readonly<Record<NonThumbFingerId, FingerPoseRecipe>>;
  readonly indexLoopsOverCue: boolean;
  readonly allowedTapPatterns: readonly TapPatternId[];
  readonly tapAmplitudeScale: number;
}

const ZERO_DELTA: JointDelta = { flex: 0, splay: 0, roll: 0 };

function delta(flex: number, splay = 0, roll = 0): JointDelta {
  return { flex, splay, roll };
}

const OPEN_FINGERS: Readonly<Record<NonThumbFingerId, FingerPoseRecipe>> = {
  index: {
    metacarpal: delta(0.06, 0.02, 0.0),
    proximal: delta(0.43, 0.08, -0.02),
    intermediate: delta(-1.24, 0.0, 0.0),
    distal: delta(-0.28, 0.0, 0.0),
  },
  middle: {
    metacarpal: delta(0.05, 0.06, 0.0),
    proximal: delta(0.46, 0.24, 0.0),
    intermediate: delta(-1.28, 0.0, 0.0),
    distal: delta(-0.28, 0.0, 0.0),
  },
  ring: {
    metacarpal: delta(0.03, 0.10, -0.02),
    proximal: delta(0.30, 0.38, 0.02),
    intermediate: delta(-1.10, 0.0, 0.0),
    distal: delta(-0.28, 0.0, 0.0),
  },
  pinky: {
    metacarpal: delta(0.0, 0.14, -0.04),
    proximal: delta(0.20, 0.50, 0.04),
    intermediate: delta(-0.96, 0.0, 0.0),
    distal: delta(-0.26, 0.0, 0.0),
  },
};

const RAIL_OVER_FINGERS: Readonly<Record<NonThumbFingerId, FingerPoseRecipe>> = {
  index: {
    metacarpal: delta(0.05, 0.02, 0.0),
    proximal: delta(0.28, 0.08, -0.02),
    intermediate: delta(-1.02, 0.0, 0.0),
    distal: delta(-0.28, 0.0, 0.0),
  },
  middle: {
    metacarpal: delta(0.04, 0.06, 0.0),
    proximal: delta(0.30, 0.24, 0.0),
    intermediate: delta(-1.06, 0.0, 0.0),
    distal: delta(-0.28, 0.0, 0.0),
  },
  ring: {
    metacarpal: delta(0.02, 0.10, -0.02),
    proximal: delta(0.22, 0.36, 0.02),
    intermediate: delta(-0.96, 0.0, 0.0),
    distal: delta(-0.24, 0.0, 0.0),
  },
  pinky: {
    metacarpal: delta(0.0, 0.14, -0.04),
    proximal: delta(0.14, 0.46, 0.04),
    intermediate: delta(-0.82, 0.0, 0.0),
    distal: delta(-0.22, 0.0, 0.0),
  },
};

const RAIL_FROZEN_FINGERS: Readonly<Record<NonThumbFingerId, FingerPoseRecipe>> = {
  index: {
    metacarpal: delta(0.18, -0.06, -0.14),
    proximal: delta(0.32, -0.82, -0.36),
    intermediate: delta(-1.14, -0.16, -0.06),
    distal: delta(-0.74, -0.06, 0.0),
  },
  middle: {
    metacarpal: delta(0.05, 0.08, 0.0),
    proximal: delta(0.32, 0.28, 0.02),
    intermediate: delta(-1.12, 0.0, 0.0),
    distal: delta(-0.30, 0.0, 0.0),
  },
  ring: {
    metacarpal: delta(0.03, 0.12, -0.02),
    proximal: delta(0.24, 0.40, 0.04),
    intermediate: delta(-1.04, 0.0, 0.0),
    distal: delta(-0.28, 0.0, 0.0),
  },
  pinky: {
    metacarpal: delta(0.0, 0.16, -0.04),
    proximal: delta(0.18, 0.52, 0.05),
    intermediate: delta(-0.92, 0.0, 0.0),
    distal: delta(-0.24, 0.0, 0.0),
  },
};

const ELEVATED_FINGERS: Readonly<Record<NonThumbFingerId, FingerPoseRecipe>> = {
  index: {
    metacarpal: delta(0.0, 0.02, 0.0),
    proximal: delta(-0.18, 0.10, -0.02),
    intermediate: delta(-0.76, 0.0, 0.0),
    distal: delta(-0.26, 0.0, 0.0),
  },
  middle: {
    metacarpal: delta(-0.02, 0.06, 0.0),
    proximal: delta(-0.20, 0.22, 0.0),
    intermediate: delta(-0.78, 0.0, 0.0),
    distal: delta(-0.26, 0.0, 0.0),
  },
  ring: {
    metacarpal: delta(-0.04, 0.10, -0.02),
    proximal: delta(-0.24, 0.34, 0.02),
    intermediate: delta(-0.72, 0.0, 0.0),
    distal: delta(-0.24, 0.0, 0.0),
  },
  pinky: {
    metacarpal: delta(-0.06, 0.14, -0.04),
    proximal: delta(-0.28, 0.44, 0.04),
    intermediate: delta(-0.62, 0.0, 0.0),
    distal: delta(-0.20, 0.0, 0.0),
  },
};

const OPEN_THUMB_LOW: ThumbPoseRecipe = {
  metacarpal: delta(0.20, -0.08, -0.28),
  proximal: delta(-0.14, 0.26, 0.28),
  distal: delta(-0.62, 0.62, 0.0),
};

const OPEN_THUMB_HIGH: ThumbPoseRecipe = {
  metacarpal: delta(0.32, 0.72, -0.22),
  proximal: delta(-0.18, -0.10, 0.28),
  distal: delta(-0.60, 0.52, 0.0),
};

export const POSTURE_RECIPES: Readonly<Record<HandPostureKey, PosturePoseRecipe>> = {
  open: {
    wristOffsetLow: [-0.075, 0.026, -0.072],
    wristOffsetHigh: [-0.066, 0.078, -0.067],
    wristOrientLow: delta(0.11, -0.20, 0.08),
    wristOrientHigh: delta(-0.08, -0.18, 0.06),
    archWristGain: 0.86,
    thumb: OPEN_THUMB_LOW,
    thumbHigh: OPEN_THUMB_HIGH,
    fingers: OPEN_FINGERS,
    indexLoopsOverCue: false,
    allowedTapPatterns: ['index-double-tap', 'three-finger-ripple', 'middle-ring-flick', 'outer-finger-tap'],
    tapAmplitudeScale: 1.0,
  },
  'rail-over': {
    wristOffsetLow: [-0.075, 0.025, -0.072],
    wristOffsetHigh: [-0.068, 0.054, -0.068],
    wristOrientLow: delta(0.10, -0.20, 0.08),
    wristOrientHigh: delta(0.0, -0.18, 0.06),
    archWristGain: 0.84,
    thumb: OPEN_THUMB_LOW,
    thumbHigh: {
      metacarpal: delta(0.26, 0.34, -0.25),
      proximal: delta(-0.16, 0.08, 0.28),
      distal: delta(-0.60, 0.56, 0.0),
    },
    fingers: RAIL_OVER_FINGERS,
    indexLoopsOverCue: false,
    allowedTapPatterns: ['index-double-tap', 'middle-ring-flick', 'three-finger-ripple', 'outer-finger-tap'],
    tapAmplitudeScale: 0.88,
  },
  'rail-frozen': {
    wristOffsetLow: [-0.075, 0.026, -0.072],
    wristOffsetHigh: [-0.068, 0.054, -0.068],
    wristOrientLow: delta(0.12, -0.21, 0.08),
    wristOrientHigh: delta(0.02, -0.19, 0.06),
    archWristGain: 0.84,
    thumb: {
      metacarpal: delta(0.22, -0.10, -0.28),
      proximal: delta(-0.12, 0.26, 0.28),
      distal: delta(-0.60, 0.58, 0.0),
    },
    thumbHigh: {
      metacarpal: delta(0.28, 0.32, -0.25),
      proximal: delta(-0.16, 0.08, 0.28),
      distal: delta(-0.58, 0.54, 0.0),
    },
    fingers: RAIL_FROZEN_FINGERS,
    indexLoopsOverCue: true,
    allowedTapPatterns: ['outer-finger-tap'],
    tapAmplitudeScale: 0.85,
  },
  'rail-side-left': {
    wristOffsetLow: [-0.078, 0.030, -0.072],
    wristOffsetHigh: [-0.068, 0.076, -0.067],
    wristOrientLow: delta(0.10, -0.20, 0.02),
    wristOrientHigh: delta(-0.04, -0.18, 0.02),
    archWristGain: 0.86,
    thumb: {
      metacarpal: delta(0.20, -0.22, -0.28),
      proximal: delta(-0.14, 0.22, 0.28),
      distal: delta(-0.60, 0.58, 0.0),
    },
    thumbHigh: OPEN_THUMB_HIGH,
    fingers: {
      index: {
        metacarpal: delta(0.06, 0.02, 0.0),
        proximal: delta(0.32, 0.08, -0.02),
        intermediate: delta(-1.10, 0.0, 0.0),
        distal: delta(-0.30, 0.0, 0.0),
      },
      middle: {
        metacarpal: delta(0.04, 0.05, 0.0),
        proximal: delta(0.28, 0.20, 0.0),
        intermediate: delta(-1.04, 0.0, 0.0),
        distal: delta(-0.28, 0.0, 0.0),
      },
      ring: {
        metacarpal: delta(0.02, 0.08, 0.0),
        proximal: delta(0.20, 0.30, 0.02),
        intermediate: delta(-0.92, 0.0, 0.0),
        distal: delta(-0.24, 0.0, 0.0),
      },
      pinky: {
        metacarpal: delta(0.0, 0.10, -0.02),
        proximal: delta(0.14, 0.38, 0.04),
        intermediate: delta(-0.78, 0.0, 0.0),
        distal: delta(-0.20, 0.0, 0.0),
      },
    },
    indexLoopsOverCue: false,
    allowedTapPatterns: ['index-double-tap', 'middle-ring-flick', 'three-finger-ripple', 'outer-finger-tap'],
    tapAmplitudeScale: 0.88,
  },
  'rail-side-right': {
    wristOffsetLow: [-0.078, 0.026, -0.072],
    wristOffsetHigh: [-0.068, 0.076, -0.067],
    wristOrientLow: delta(0.11, -0.20, 0.08),
    wristOrientHigh: delta(-0.08, -0.18, 0.06),
    archWristGain: 0.86,
    thumb: {
      metacarpal: delta(0.16, -0.04, -0.28),
      proximal: delta(-0.16, 0.28, 0.28),
      distal: delta(-0.58, 0.56, 0.0),
    },
    thumbHigh: {
      metacarpal: delta(0.28, 0.70, -0.22),
      proximal: delta(-0.20, -0.08, 0.28),
      distal: delta(-0.58, 0.48, 0.0),
    },
    fingers: OPEN_FINGERS,
    indexLoopsOverCue: false,
    allowedTapPatterns: ['index-double-tap', 'three-finger-ripple', 'middle-ring-flick', 'outer-finger-tap'],
    tapAmplitudeScale: 0.94,
  },
  elevated: {
    wristOffsetLow: [-0.074, 0.048, -0.069],
    wristOffsetHigh: [-0.066, 0.088, -0.067],
    wristOrientLow: delta(0.0, -0.19, 0.08),
    wristOrientHigh: delta(-0.10, -0.18, 0.06),
    archWristGain: 0.88,
    thumb: OPEN_THUMB_LOW,
    thumbHigh: OPEN_THUMB_HIGH,
    fingers: ELEVATED_FINGERS,
    indexLoopsOverCue: false,
    allowedTapPatterns: ['outer-finger-tap', 'thumb-settle'],
    tapAmplitudeScale: 0.62,
  },
};

const CLOSED_LOOP_INDEX: FingerPoseRecipe = {
  metacarpal: delta(0.18, -0.06, -0.14),
  proximal: delta(0.32, -0.82, -0.36),
  intermediate: delta(-1.14, -0.16, -0.06),
  distal: delta(-0.74, -0.06, 0.0),
};

interface GestureTapCadence {
  readonly initialCooldown: number;
  readonly unbraceCooldown: number;
  readonly cooldownMin: number;
  readonly cooldownSpan: number;
  readonly amplitudeScale: number;
  readonly maxAmplitude: number;
}

interface GesturePoseModifier {
  readonly loopIndexOnOpen: boolean;
  readonly wristLiftY: number;
  readonly wristPitchDelta: number;
  readonly tripodSplay: Readonly<Record<'middle' | 'ring' | 'pinky', number>>;
  readonly thumbTargetYOffset: number;
  readonly thumbTargetZOffset: number;
}

interface GestureProfile {
  readonly tap: GestureTapCadence;
  readonly pose: GesturePoseModifier;
}

const ZERO_TRIPOD_SPLAY: Readonly<Record<'middle' | 'ring' | 'pinky', number>> = {
  middle: 0,
  ring: 0,
  pinky: 0,
};

const GESTURE_PROFILES: Readonly<Record<HandGestureId, GestureProfile>> = {
  'classic-open': {
    tap: {
      initialCooldown: 0.75,
      unbraceCooldown: 0.85,
      cooldownMin: 1.6,
      cooldownSpan: 1.4,
      amplitudeScale: 1,
      maxAmplitude: 1.25,
    },
    pose: {
      loopIndexOnOpen: false,
      wristLiftY: 0,
      wristPitchDelta: 0,
      tripodSplay: ZERO_TRIPOD_SPLAY,
      thumbTargetYOffset: 0,
      thumbTargetZOffset: 0,
    },
  },
  'closed-loop': {
    tap: {
      initialCooldown: 0.75,
      unbraceCooldown: 0.85,
      cooldownMin: 1.6,
      cooldownSpan: 1.4,
      amplitudeScale: 0.95,
      maxAmplitude: 1.25,
    },
    pose: {
      loopIndexOnOpen: true,
      wristLiftY: 0,
      wristPitchDelta: 0,
      tripodSplay: { middle: 0.04, ring: 0.04, pinky: 0.04 },
      thumbTargetYOffset: 0.0002,
      thumbTargetZOffset: 0.0016,
    },
  },
  'rhythm-tap': {
    tap: {
      initialCooldown: 0.65,
      unbraceCooldown: 0.65,
      cooldownMin: 1,
      cooldownSpan: 0.85,
      amplitudeScale: 1.22,
      maxAmplitude: 1.28,
    },
    pose: {
      loopIndexOnOpen: false,
      wristLiftY: 0,
      wristPitchDelta: 0,
      tripodSplay: ZERO_TRIPOD_SPLAY,
      thumbTargetYOffset: 0,
      thumbTargetZOffset: 0,
    },
  },
  'master-arch': {
    tap: {
      initialCooldown: 0.75,
      unbraceCooldown: 0.85,
      cooldownMin: 1.6,
      cooldownSpan: 1.4,
      amplitudeScale: 0.92,
      maxAmplitude: 1.25,
    },
    pose: {
      loopIndexOnOpen: false,
      wristLiftY: 0.008,
      wristPitchDelta: -0.055,
      tripodSplay: { middle: 0.045, ring: 0.085, pinky: 0.115 },
      thumbTargetYOffset: -0.0032,
      thumbTargetZOffset: 0.0028,
    },
  },
};

export function resolveHandPostureKey(posture: BridgePosture, railSide: -1 | 0 | 1): HandPostureKey {
  switch (posture) {
    case 'rail-over':
      return 'rail-over';
    case 'rail-frozen':
      return 'rail-frozen';
    case 'rail-side':
      return railSide === 1 ? 'rail-side-right' : 'rail-side-left';
    case 'elevated':
      return 'elevated';
    case 'open':
    case 'rest':
    case 'rest-spider':
    default:
      return 'open';
  }
}

export type TapPhase =
  | { readonly kind: 'idle'; readonly cooldown: number }
  | {
      readonly kind: 'tapping';
      readonly pattern: TapPatternId;
      readonly elapsed: number;
      readonly duration: number;
      readonly intensity: number;
    }
  | { readonly kind: 'braced' };

export interface FingerTapInput {
  readonly active: boolean;
  readonly posture: BridgePosture;
  readonly railSide?: -1 | 0 | 1;
  readonly accessory: BridgeAccessoryId;
  readonly tension: number;
  readonly gesture?: HandGestureId;
}

export interface FingerTapOffsets {
  readonly mcpFlex: number;
  readonly pipFlex: number;
  readonly dipFlex: number;
  readonly splay: number;
}

export interface FingerTapSample {
  readonly fingers: Readonly<Record<FingerId, FingerTapOffsets>>;
  readonly breathPhase: number;
  readonly wristBreathY: number;
  readonly wristBreathPitch: number;
  readonly activeAmount: number;
}

const ZERO_FINGER_OFFSETS: FingerTapOffsets = {
  mcpFlex: 0,
  pipFlex: 0,
  dipFlex: 0,
  splay: 0,
};

export const EMPTY_FINGER_TAP_SAMPLE: FingerTapSample = {
  fingers: {
    thumb: ZERO_FINGER_OFFSETS,
    index: ZERO_FINGER_OFFSETS,
    middle: ZERO_FINGER_OFFSETS,
    ring: ZERO_FINGER_OFFSETS,
    pinky: ZERO_FINGER_OFFSETS,
  },
  breathPhase: 0,
  wristBreathY: 0,
  wristBreathPitch: 0,
  activeAmount: 0,
};

const TAP_DURATIONS: Readonly<Record<TapPatternId, number>> = {
  'index-double-tap': 0.84,
  'middle-ring-flick': 0.78,
  'three-finger-ripple': 0.98,
  'outer-finger-tap': 0.80,
  'thumb-settle': 0.64,
};

const SAFE_RESTRICTED_PATTERNS: readonly TapPatternId[] = ['outer-finger-tap'];

function tapPulse(t: number, start: number, dur: number): number {
  if (t <= start || t >= start + dur) return 0;
  const u = (t - start) / dur;
  if (u < 0.38) {
    const k = u / 0.38;
    return Math.sin(k * Math.PI * 0.5);
  }
  const k = (u - 0.38) / 0.62;
  const s = 1 - k;
  return s * s * (3 - 2 * s);
}

interface MutableFingerOffsets {
  mcpFlex: number;
  pipFlex: number;
  dipFlex: number;
  splay: number;
}

function createMutableFingerMap(): Record<FingerId, MutableFingerOffsets> {
  return {
    thumb: { mcpFlex: 0, pipFlex: 0, dipFlex: 0, splay: 0 },
    index: { mcpFlex: 0, pipFlex: 0, dipFlex: 0, splay: 0 },
    middle: { mcpFlex: 0, pipFlex: 0, dipFlex: 0, splay: 0 },
    ring: { mcpFlex: 0, pipFlex: 0, dipFlex: 0, splay: 0 },
    pinky: { mcpFlex: 0, pipFlex: 0, dipFlex: 0, splay: 0 },
  };
}

function evaluateTapPattern(
  pattern: TapPatternId,
  elapsed: number,
  intensity: number,
  out: Record<FingerId, MutableFingerOffsets>,
): void {
  for (const id of FINGER_IDS) {
    const f = out[id];
    f.mcpFlex = 0;
    f.pipFlex = 0;
    f.dipFlex = 0;
    f.splay = 0;
  }

  switch (pattern) {
    case 'index-double-tap': {
      const p1 = tapPulse(elapsed, 0.0, 0.38);
      const p2 = tapPulse(elapsed, 0.42, 0.40) * 0.84;
      const env = Math.max(p1, p2) * intensity;
      out.index.mcpFlex = 0.42 * env;
      out.index.pipFlex = 0.32 * env;
      out.index.dipFlex = -0.06 * env;
      out.index.splay = 0.03 * env;
      out.middle.mcpFlex = 0.07 * env;
      out.middle.pipFlex = 0.05 * env;
      break;
    }
    case 'middle-ring-flick': {
      const pm = tapPulse(elapsed, 0.0, 0.42) * intensity;
      const pr = tapPulse(elapsed, 0.14, 0.44) * intensity;
      const pp = tapPulse(elapsed, 0.26, 0.38) * intensity;
      out.middle.mcpFlex = 0.42 * pm;
      out.middle.pipFlex = 0.32 * pm;
      out.middle.dipFlex = -0.06 * pm;
      out.ring.mcpFlex = 0.39 * pr;
      out.ring.pipFlex = 0.24 * pr;
      out.ring.dipFlex = -0.06 * pr;
      out.pinky.mcpFlex = 0.22 * pp;
      out.pinky.pipFlex = 0.12 * pp;
      break;
    }
    case 'three-finger-ripple': {
      const pPinky = tapPulse(elapsed, 0.0, 0.42) * intensity;
      const pRing = tapPulse(elapsed, 0.13, 0.44) * intensity;
      const pMid = tapPulse(elapsed, 0.27, 0.44) * intensity;
      const pIdx = tapPulse(elapsed, 0.42, 0.44) * intensity;
      out.pinky.mcpFlex = 0.44 * pPinky;
      out.pinky.pipFlex = 0.24 * pPinky;
      out.pinky.dipFlex = -0.06 * pPinky;
      out.ring.mcpFlex = 0.41 * pRing;
      out.ring.pipFlex = 0.26 * pRing;
      out.ring.dipFlex = -0.06 * pRing;
      out.middle.mcpFlex = 0.40 * pMid;
      out.middle.pipFlex = 0.30 * pMid;
      out.middle.dipFlex = -0.06 * pMid;
      out.index.mcpFlex = 0.40 * pIdx;
      out.index.pipFlex = 0.30 * pIdx;
      out.index.dipFlex = -0.06 * pIdx;
      break;
    }
    case 'outer-finger-tap': {
      const pRing1 = tapPulse(elapsed, 0.0, 0.36) * intensity;
      const pPinky1 = tapPulse(elapsed, 0.10, 0.38) * intensity;
      const pPinky2 = tapPulse(elapsed, 0.44, 0.34) * intensity * 0.80;
      const pRing2 = tapPulse(elapsed, 0.40, 0.34) * intensity * 0.74;
      const rEnv = Math.max(pRing1, pRing2);
      const pEnv = Math.max(pPinky1, pPinky2);
      out.ring.mcpFlex = 0.38 * rEnv;
      out.ring.pipFlex = 0.24 * rEnv;
      out.ring.dipFlex = -0.06 * rEnv;
      out.pinky.mcpFlex = 0.44 * pEnv;
      out.pinky.pipFlex = 0.24 * pEnv;
      out.pinky.dipFlex = -0.07 * pEnv;
      out.pinky.splay = 0.04 * pEnv;
      break;
    }
    case 'thumb-settle': {
      const pt = tapPulse(elapsed, 0.0, 0.50) * intensity;
      const pp = tapPulse(elapsed, 0.14, 0.44) * intensity;
      out.thumb.mcpFlex = 0.05 * pt;
      out.thumb.pipFlex = 0.04 * pt;
      out.thumb.splay = 0.04 * pt;
      out.ring.mcpFlex = 0.20 * pp;
      out.ring.pipFlex = 0.08 * pp;
      out.pinky.mcpFlex = 0.24 * pp;
      out.pinky.pipFlex = 0.09 * pp;
      break;
    }
  }
}

export class FingerTapMotion {
  private phase: TapPhase = { kind: 'idle', cooldown: 0.75 };
  private breathPhase = 0;
  private rngState = 0x5f3759df;
  private cycleIndex = 0;
  private lastGesture: HandGestureId = 'classic-open';
  private hasStepped = false;
  private readonly current = createMutableFingerMap();
  private readonly target = createMutableFingerMap();

  reset(): void {
    this.phase = { kind: 'idle', cooldown: 0.75 };
    this.breathPhase = 0;
    this.rngState = 0x5f3759df;
    this.cycleIndex = 0;
    this.lastGesture = 'classic-open';
    this.hasStepped = false;
    for (const id of FINGER_IDS) {
      const c = this.current[id];
      c.mcpFlex = 0;
      c.pipFlex = 0;
      c.dipFlex = 0;
      c.splay = 0;
    }
  }

  getState(): TapPhase {
    return this.phase;
  }

  step(dt: number, input: FingerTapInput): FingerTapSample {
    const safeDt = THREE.MathUtils.clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const gesture = input.gesture ?? 'classic-open';
    const gestureProfile = GESTURE_PROFILES[gesture];
    const tapCadence = gestureProfile.tap;
    const postureKey = resolveHandPostureKey(input.posture, input.railSide ?? 0);
    const recipe = POSTURE_RECIPES[postureKey];
    const isClosedLoop =
      gestureProfile.pose.loopIndexOnOpen && input.posture === 'open' && input.accessory !== 'cigarette';
    const isRestricted = input.posture === 'rail-frozen' || input.accessory === 'cigarette' || isClosedLoop;
    const allowedPatterns = isRestricted ? SAFE_RESTRICTED_PATTERNS : recipe.allowedTapPatterns;

    if (!this.hasStepped || gesture !== this.lastGesture) {
      if (this.phase.kind === 'idle') {
        this.phase = { kind: 'idle', cooldown: Math.min(this.phase.cooldown, tapCadence.initialCooldown) };
      }
      this.lastGesture = gesture;
      this.hasStepped = true;
    }

    const braced = !input.active || input.tension > 0.06;

    if (input.active && safeDt > 0) {
      this.breathPhase += safeDt * 1.65;
    }

    if (braced) {
      this.phase = { kind: 'braced' };
      this.zeroTarget();
    } else {
      if (this.phase.kind === 'braced') {
        this.phase = { kind: 'idle', cooldown: tapCadence.unbraceCooldown };
      }

      if (this.phase.kind === 'idle') {
        const nextCooldown = this.phase.cooldown - safeDt;
        if (nextCooldown <= 0) {
          const pattern = this.pickPattern(allowedPatterns);
          const rawIntensity = (0.88 + this.nextRand() * 0.22) * recipe.tapAmplitudeScale * tapCadence.amplitudeScale;
          const intensity = Math.min(tapCadence.maxAmplitude, rawIntensity);
          const duration = TAP_DURATIONS[pattern];
          this.phase = {
            kind: 'tapping',
            pattern,
            elapsed: 0,
            duration,
            intensity,
          };
          evaluateTapPattern(pattern, 0, intensity, this.target);
        } else {
          this.phase = { kind: 'idle', cooldown: nextCooldown };
          this.zeroTarget();
        }
      } else {
        if (!allowedPatterns.includes(this.phase.pattern)) {
          this.phase = { kind: 'idle', cooldown: Math.min(0.65, tapCadence.initialCooldown) };
          this.zeroTarget();
        } else {
          const nextElapsed = this.phase.elapsed + safeDt;
          if (nextElapsed >= this.phase.duration) {
            const nextCooldown = tapCadence.cooldownMin + this.nextRand() * tapCadence.cooldownSpan;
            this.phase = { kind: 'idle', cooldown: nextCooldown };
            this.zeroTarget();
          } else {
            this.phase = {
              kind: 'tapping',
              pattern: this.phase.pattern,
              elapsed: nextElapsed,
              duration: this.phase.duration,
              intensity: this.phase.intensity,
            };
            evaluateTapPattern(this.phase.pattern, nextElapsed, this.phase.intensity, this.target);
          }
        }
      }
    }

    if (input.posture === 'rail-frozen' || isClosedLoop) {
      this.clearFinger(this.target.index);
    }
    if (input.accessory === 'cigarette') {
      this.clearFinger(this.target.index);
      this.clearFinger(this.target.middle);
    }

    const rate = braced ? 32 : 28;
    const blend = safeDt > 0 ? 1 - Math.exp(-rate * safeDt) : 1;
    let maxMag = 0;

    for (const id of FINGER_IDS) {
      const c = this.current[id];
      const t = this.target[id];
      c.mcpFlex = THREE.MathUtils.lerp(c.mcpFlex, t.mcpFlex, blend);
      c.pipFlex = THREE.MathUtils.lerp(c.pipFlex, t.pipFlex, blend);
      c.dipFlex = THREE.MathUtils.lerp(c.dipFlex, t.dipFlex, blend);
      c.splay = THREE.MathUtils.lerp(c.splay, t.splay, blend);
      if (Math.abs(c.mcpFlex) < 1e-4) c.mcpFlex = 0;
      if (Math.abs(c.pipFlex) < 1e-4) c.pipFlex = 0;
      if (Math.abs(c.dipFlex) < 1e-4) c.dipFlex = 0;
      if (Math.abs(c.splay) < 1e-4) c.splay = 0;
      maxMag = Math.max(maxMag, Math.abs(c.mcpFlex), Math.abs(c.pipFlex), Math.abs(c.splay));
    }

    if (input.posture === 'rail-frozen' || isClosedLoop) {
      this.clearFinger(this.current.index);
    }
    if (input.accessory === 'cigarette') {
      this.clearFinger(this.current.index);
      this.clearFinger(this.current.middle);
    }

    const breathScale = braced ? 0 : 1 - THREE.MathUtils.clamp(input.tension / 0.06, 0, 1);
    const breathWave = Math.sin(this.breathPhase);

    return {
      fingers: {
        thumb: { ...this.current.thumb },
        index: { ...this.current.index },
        middle: { ...this.current.middle },
        ring: { ...this.current.ring },
        pinky: { ...this.current.pinky },
      },
      breathPhase: this.breathPhase,
      wristBreathY: breathWave * 0.00038 * breathScale,
      wristBreathPitch: Math.sin(this.breathPhase * 0.7 + 0.6) * 0.0032 * breathScale,
      activeAmount: THREE.MathUtils.clamp(maxMag / 0.25, 0, 1),
    };
  }

  private pickPattern(allowed: readonly TapPatternId[]): TapPatternId {
    if (allowed.length === 1) return allowed[0];
    if (this.cycleIndex === 0) {
      this.cycleIndex++;
      return allowed[0];
    }
    const idx = Math.floor(this.nextRand() * allowed.length) % allowed.length;
    this.cycleIndex++;
    return allowed[idx];
  }

  private nextRand(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 0x100000000;
  }

  private zeroTarget(): void {
    for (const id of FINGER_IDS) {
      this.clearFinger(this.target[id]);
    }
  }

  private clearFinger(f: MutableFingerOffsets): void {
    f.mcpFlex = 0;
    f.pipFlex = 0;
    f.dipFlex = 0;
    f.splay = 0;
  }
}

export interface ArmIKInput {
  readonly wrist: THREE.Vector3;
  readonly posture: BridgePosture;
  readonly railSide: -1 | 0 | 1;
  readonly sideRailDist: number;
  readonly archHeight: number;
  readonly reachDist?: number;
  readonly armFloorY?: number;
}

export interface ArmChainPose {
  readonly shoulder: THREE.Vector3;
  readonly elbow: THREE.Vector3;
  readonly wrist: THREE.Vector3;
  readonly elbowAngleRad: number;
  readonly forearmDir: THREE.Vector3;
  readonly upperArmDir: THREE.Vector3;
  readonly elbowOutward: THREE.Vector3;
}

export function solveBentArmIK(input: ArmIKInput): ArmChainPose {
  const wrist = input.wrist.clone();
  const reachT = THREE.MathUtils.clamp(((input.reachDist ?? 0.28) - 0.15) / (0.54 - 0.15), 0, 1);
  const archT = THREE.MathUtils.clamp(
    (input.archHeight - MIN_ARCH_HEIGHT) / (MAX_ARCH_HEIGHT - MIN_ARCH_HEIGHT),
    0,
    1,
  );
  const isLeftRail = input.posture === 'rail-side' && input.railSide === -1;
  const isElevated = input.posture === 'elevated';
  const isOnRail = input.posture === 'rail-over' || input.posture === 'rail-frozen';
  const armFloorY = Math.max(0, Number.isFinite(input.armFloorY ?? 0) ? (input.armFloorY ?? 0) : 0);
  const floorMinElbowY = armFloorY > 0.01 ? Math.max(0.058, armFloorY + 0.056) : 0.058;

  const baseShoulderY = Math.max(
    wrist.y + 0.142,
    0.184 + archT * 0.036 + (isOnRail ? 0.010 : 0) + (isLeftRail ? 0.024 : 0),
  );
  const shoulderY = armFloorY > 0.01
    ? Math.max(floorMinElbowY + 0.085, baseShoulderY)
    : baseShoulderY;
  const shoulderLiftExtra = Math.max(0, shoulderY - baseShoulderY);
  const shoulderX =
    wrist.x - THREE.MathUtils.lerp(0.455, 0.485, reachT) + (isElevated ? 0.014 : 0) + shoulderLiftExtra * 0.35;
  const shoulderZ = Math.min(wrist.z - 0.14, -THREE.MathUtils.lerp(0.255, 0.240, reachT));

  const shoulder = new THREE.Vector3(shoulderX, shoulderY, shoulderZ);

  const toShoulder = new THREE.Vector3().subVectors(shoulder, wrist);
  let dist = toShoulder.length();
  if (dist < 1e-6) {
    toShoulder.set(-0.88, 0.30, -0.36).normalize();
    dist = MIN_ARM_REACH_LEN;
  } else {
    toShoulder.divideScalar(dist);
  }
  const clampedDist = THREE.MathUtils.clamp(dist, MIN_ARM_REACH_LEN, MAX_ARM_REACH_LEN);
  shoulder.copy(wrist).addScaledVector(toShoulder, clampedDist);

  const l1 = FOREARM_LEN;
  const l2 = UPPER_ARM_LEN;
  const cosAlpha = THREE.MathUtils.clamp(
    (l1 * l1 + clampedDist * clampedDist - l2 * l2) / (2 * l1 * clampedDist),
    -1,
    1,
  );
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
  const cosElbow = THREE.MathUtils.clamp(
    (l1 * l1 + l2 * l2 - clampedDist * clampedDist) / (2 * l1 * l2),
    -1,
    1,
  );
  const elbowAngleRad = Math.acos(cosElbow);

  const pole = new THREE.Vector3(-0.06, isLeftRail ? -0.10 : -0.74, -0.67).normalize();
  const basePole = pole.clone().addScaledVector(toShoulder, -pole.dot(toShoulder));
  if (basePole.lengthSq() < 1e-6) {
    basePole.set(0, -0.74, -0.67).addScaledVector(toShoulder, toShoulder.y * 0.74 + toShoulder.z * 0.67);
  }
  basePole.normalize();

  const elbow = new THREE.Vector3()
    .copy(wrist)
    .addScaledVector(toShoulder, l1 * cosAlpha)
    .addScaledVector(basePole, l1 * sinAlpha);

  let minElbowY = floorMinElbowY;
  if (isLeftRail && Number.isFinite(input.sideRailDist)) {
    const railWallZ = -Math.max(0.022, input.sideRailDist);
    if (elbow.z < railWallZ + 0.045) {
      minElbowY = Math.max(minElbowY, SIDE_RAIL_LEDGE_H + 0.042);
    }
  }

  const elbowOutward = basePole.clone();
  if (elbow.y < minElbowY) {
    const upPerp = new THREE.Vector3(0, 1, 0).addScaledVector(toShoulder, -toShoulder.y);
    if (upPerp.lengthSq() > 1e-6) {
      upPerp.normalize();
      const sidePerp = new THREE.Vector3().crossVectors(upPerp, toShoulder).normalize();
      if (sidePerp.z > 0) sidePerp.negate();
      const baseY = wrist.y + toShoulder.y * (l1 * cosAlpha);
      const radius = Math.max(1e-5, l1 * sinAlpha);
      const reqUp = THREE.MathUtils.clamp((minElbowY - baseY) / (radius * Math.max(0.15, upPerp.y)), -0.95, 0.985);
      const remSide = Math.sqrt(Math.max(0, 1 - reqUp * reqUp));
      elbowOutward
        .copy(sidePerp)
        .multiplyScalar(remSide)
        .addScaledVector(upPerp, reqUp)
        .normalize();
      elbow
        .copy(wrist)
        .addScaledVector(toShoulder, l1 * cosAlpha)
        .addScaledVector(elbowOutward, l1 * sinAlpha);
    }
  }

  const forearmDir = new THREE.Vector3().subVectors(elbow, wrist).normalize();
  const upperArmDir = new THREE.Vector3().subVectors(shoulder, elbow).normalize();

  return {
    shoulder,
    elbow,
    wrist,
    elbowAngleRad,
    forearmDir,
    upperArmDir,
    elbowOutward,
  };
}

export interface TransformFrame {
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
}

export interface HandSolveInput {
  readonly posture: BridgePosture;
  readonly archHeight: number;
  readonly shaftRadius: number;
  readonly railSide: -1 | 0 | 1;
  readonly sideRailDist: number;
  readonly tension: number;
  readonly reachDist?: number;
  readonly armFloorY?: number;
  readonly gesture?: HandGestureId;
  readonly accessory?: BridgeAccessoryId;
}

export interface SolvedHandPose {
  readonly postureKey: HandPostureKey;
  readonly positions: Readonly<Record<HandJointName, THREE.Vector3>>;
  readonly quaternions: Readonly<Record<HandJointName, THREE.Quaternion>>;
  readonly arm: ArmChainPose;
  readonly wristFrame: TransformFrame;
  readonly ringFrame: TransformFrame;
  readonly cigaretteFrame: TransformFrame;
  readonly nailFrames: Readonly<Record<FingerId, TransformFrame>>;
}

interface FingerJointChain {
  readonly metacarpal: HandJointName;
  readonly proximal: HandJointName;
  readonly intermediate: HandJointName;
  readonly distal: HandJointName;
  readonly tip: HandJointName;
  /** Local-space pad contact point on the distal phalanx mesh (measured from left-hand.glb). */
  readonly tipPadLocal: readonly [number, number, number];
  /** Local-space dorsal nail anchor on the distal phalanx mesh (measured from left-hand.glb). */
  readonly nailLocal: readonly [number, number, number];
}

const FINGER_CHAINS: Readonly<Record<NonThumbFingerId, FingerJointChain>> = {
  index: {
    metacarpal: 'index-finger-metacarpal',
    proximal: 'index-finger-phalanx-proximal',
    intermediate: 'index-finger-phalanx-intermediate',
    distal: 'index-finger-phalanx-distal',
    tip: 'index-finger-tip',
    tipPadLocal: [0, -0.0062, -0.0175],
    nailLocal: [-0.0001, 0.00440, -0.0146],
  },
  middle: {
    metacarpal: 'middle-finger-metacarpal',
    proximal: 'middle-finger-phalanx-proximal',
    intermediate: 'middle-finger-phalanx-intermediate',
    distal: 'middle-finger-phalanx-distal',
    tip: 'middle-finger-tip',
    tipPadLocal: [0, -0.0066, -0.0185],
    nailLocal: [0.0003, 0.00456, -0.0156],
  },
  ring: {
    metacarpal: 'ring-finger-metacarpal',
    proximal: 'ring-finger-phalanx-proximal',
    intermediate: 'ring-finger-phalanx-intermediate',
    distal: 'ring-finger-phalanx-distal',
    tip: 'ring-finger-tip',
    tipPadLocal: [0, -0.0064, -0.0175],
    nailLocal: [0.0001, 0.00498, -0.0150],
  },
  pinky: {
    metacarpal: 'pinky-finger-metacarpal',
    proximal: 'pinky-finger-phalanx-proximal',
    intermediate: 'pinky-finger-phalanx-intermediate',
    distal: 'pinky-finger-phalanx-distal',
    tip: 'pinky-finger-tip',
    tipPadLocal: [0, -0.0055, -0.0155],
    nailLocal: [-0.0001, 0.00440, -0.0132],
  },
};

const THUMB_NAIL_LOCAL: readonly [number, number, number] = [0.0002, 0.00418, -0.0168];

const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpQ = new THREE.Quaternion();
const _tmpV = new THREE.Vector3();
const _tmpX = new THREE.Vector3();
const _tmpY = new THREE.Vector3();
const _tmpZ = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();

function lerpDelta(a: JointDelta, b: JointDelta, t: number): JointDelta {
  return {
    flex: THREE.MathUtils.lerp(a.flex, b.flex, t),
    splay: THREE.MathUtils.lerp(a.splay, b.splay, t),
    roll: THREE.MathUtils.lerp(a.roll, b.roll, t),
  };
}

function deltaToQuat(flex: number, splay: number, roll: number, out: THREE.Quaternion): THREE.Quaternion {
  _tmpEuler.set(flex, splay, roll, 'YXZ');
  return out.setFromEuler(_tmpEuler);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function propagateChain(
  rig: HandRestRig,
  parentPos: THREE.Vector3,
  parentQuat: THREE.Quaternion,
  joints: readonly HandJointName[],
  deltas: readonly JointDelta[],
  outPos: Record<HandJointName, THREE.Vector3>,
  outQuat: Record<HandJointName, THREE.Quaternion>,
): void {
  let pPos = parentPos;
  let pQuat = parentQuat;
  for (let i = 0; i < joints.length; i++) {
    const name = joints[i];
    const d = deltas[i];
    const pos = outPos[name] ?? new THREE.Vector3();
    const quat = outQuat[name] ?? new THREE.Quaternion();
    pos.copy(rig.localOffsets[name]).applyQuaternion(pQuat).add(pPos);
    deltaToQuat(d.flex, d.splay, d.roll, _tmpQ);
    quat.copy(pQuat).multiply(rig.localQuats[name]).multiply(_tmpQ).normalize();
    outPos[name] = pos;
    outQuat[name] = quat;
    pPos = pos;
    pQuat = quat;
  }
}

function sampleDistalPadPoint(
  distalPos: THREE.Vector3,
  distalQuat: THREE.Quaternion,
  localOffset: readonly [number, number, number],
  out: THREE.Vector3,
): THREE.Vector3 {
  return out
    .set(localOffset[0], localOffset[1], localOffset[2])
    .applyQuaternion(distalQuat)
    .add(distalPos);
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

  const position = new THREE.Vector3(localOffset[0], localOffset[1], localOffset[2])
    .applyQuaternion(distalQuat)
    .add(distalPos);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(_tmpMat).normalize();
  return { position, quaternion };
}

function minLoopClearanceToShaft(
  positions: Readonly<Record<HandJointName, THREE.Vector3>>,
  shaftCenterY: number,
  shaftRadius: number,
): number {
  const segs: readonly [HandJointName, HandJointName][] = [
    ['index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate'],
    ['index-finger-phalanx-intermediate', 'index-finger-phalanx-distal'],
    ['index-finger-phalanx-distal', 'index-finger-tip'],
  ];
  let minClear = Infinity;
  for (const [aName, bName] of segs) {
    const a = positions[aName];
    const b = positions[bName];
    const ay = a.y - shaftCenterY;
    const az = a.z;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const lenSq = dy * dy + dz * dz;
    const t = lenSq > 1e-10 ? THREE.MathUtils.clamp(-(ay * dy + az * dz) / lenSq, 0, 1) : 0;
    const cy = ay + dy * t;
    const cz = az + dz * t;
    const clear = Math.hypot(cy, cz) - shaftRadius;
    if (clear < minClear) minClear = clear;
  }
  return minClear;
}

export function solveHandSkeleton(
  rig: HandRestRig,
  input: HandSolveInput,
  tap: FingerTapSample = EMPTY_FINGER_TAP_SAMPLE,
): SolvedHandPose {
  const h = THREE.MathUtils.clamp(input.archHeight, MIN_ARCH_HEIGHT, MAX_ARCH_HEIGHT);
  const sr = input.shaftRadius;
  const tension = THREE.MathUtils.clamp(input.tension, 0, 1);
  const raiseT = (h - MIN_ARCH_HEIGHT) / (MAX_ARCH_HEIGHT - MIN_ARCH_HEIGHT);
  const postureKey = resolveHandPostureKey(input.posture, input.railSide);
  const recipe = POSTURE_RECIPES[postureKey];
  const gesturePose = GESTURE_PROFILES[input.gesture ?? 'classic-open'].pose;
  const closedLoopActive =
    gesturePose.loopIndexOnOpen && input.posture === 'open' && input.accessory !== 'cigarette';
  const isFreeHandPosture =
    input.posture === 'open' || input.posture === 'elevated' || input.posture === 'rail-side';
  const applyGesturePose = gesturePose.loopIndexOnOpen ? closedLoopActive : isFreeHandPosture;
  const indexLoopsOverCue = recipe.indexLoopsOverCue || closedLoopActive;
  const wallDist = Math.max(0.024, Number.isFinite(input.sideRailDist) ? input.sideRailDist : 1);
  const braceDrop = tension * 0.0009;

  let wristX = THREE.MathUtils.lerp(recipe.wristOffsetLow[0], recipe.wristOffsetHigh[0], raiseT);
  let wristY = THREE.MathUtils.lerp(recipe.wristOffsetLow[1], recipe.wristOffsetHigh[1], raiseT);
  let wristZ = THREE.MathUtils.lerp(recipe.wristOffsetLow[2], recipe.wristOffsetHigh[2], raiseT) - (sr - 0.0053);

  const minWristY = postureKey === 'rail-over' ? 0.024 : 0.025;
  const targetArchWristY = h * recipe.archWristGain + 0.008;
  wristY = Math.max(wristY * 0.35 + targetArchWristY * 0.65, minWristY) - braceDrop + tap.wristBreathY;

  let wristOrient = lerpDelta(recipe.wristOrientLow, recipe.wristOrientHigh, raiseT);

  const isLeftRail = postureKey === 'rail-side-left';
  const isRightRail = postureKey === 'rail-side-right';
  if (isLeftRail) {
    const wristClimb = smoothstep(0.088, 0.036, wallDist);
    wristY = Math.max(wristY, THREE.MathUtils.lerp(0.034, SIDE_RAIL_LEDGE_H + 0.010, wristClimb));
    wristOrient = {
      flex: wristOrient.flex - 0.04 * wristClimb,
      splay: wristOrient.splay + 0.02 * wristClimb,
      roll: wristOrient.roll - 0.32 * wristClimb,
    };
  }

  if (applyGesturePose && gesturePose.wristLiftY > 0) {
    const lowArchLiftScale = 0.5 + 0.5 * smoothstep(0.014, 0.022, h);
    wristY = Math.min(MAX_ARCH_HEIGHT + 0.012, wristY + gesturePose.wristLiftY * lowArchLiftScale);
  }
  if (applyGesturePose && gesturePose.wristPitchDelta !== 0) {
    wristOrient = {
      flex: wristOrient.flex + gesturePose.wristPitchDelta,
      splay: wristOrient.splay,
      roll: wristOrient.roll,
    };
  }

  const positions = {} as Record<HandJointName, THREE.Vector3>;
  const quaternions = {} as Record<HandJointName, THREE.Quaternion>;

  const wristPos = new THREE.Vector3(wristX, wristY, wristZ);
  deltaToQuat(wristOrient.flex + tap.wristBreathPitch, wristOrient.splay, wristOrient.roll, _tmpQ);
  const wristQuat = WRIST_BASE_QUAT.clone().multiply(_tmpQ).normalize();

  positions['wrist'] = wristPos;
  quaternions['wrist'] = wristQuat;

  for (const fingerId of NON_THUMB_FINGERS) {
    const chain = FINGER_CHAINS[fingerId];
    const isLoopIndex = indexLoopsOverCue && fingerId === 'index';
    const rawRecipe = closedLoopActive && fingerId === 'index' ? CLOSED_LOOP_INDEX : recipe.fingers[fingerId];
    const gestureSplay = applyGesturePose && fingerId !== 'index' ? gesturePose.tripodSplay[fingerId] : 0;
    const baseRecipe: FingerPoseRecipe =
      gestureSplay !== 0
        ? {
            metacarpal: rawRecipe.metacarpal,
            proximal: delta(
              rawRecipe.proximal.flex,
              rawRecipe.proximal.splay + gestureSplay,
              rawRecipe.proximal.roll,
            ),
            intermediate: rawRecipe.intermediate,
            distal: rawRecipe.distal,
          }
        : rawRecipe;
    const tapF = tap.fingers[fingerId];
    const joints: readonly HandJointName[] = [
      chain.metacarpal,
      chain.proximal,
      chain.intermediate,
      chain.distal,
      chain.tip,
    ];

    let floorY = 0;
    let splayTrim = 0;
    if (isLeftRail && !isLoopIndex) {
      propagateChain(
        rig,
        wristPos,
        wristQuat,
        joints,
        [baseRecipe.metacarpal, baseRecipe.proximal, baseRecipe.intermediate, baseRecipe.distal, ZERO_DELTA],
        positions,
        quaternions,
      );
      const probeTip = sampleDistalPadPoint(
        positions[chain.distal],
        quaternions[chain.distal],
        chain.tipPadLocal,
        _tmpV,
      );
      if (probeTip.z < -wallDist + 0.008) {
        if (fingerId === 'index' && wallDist > sr + 0.024) {
          splayTrim = -0.10;
        } else {
          floorY = SIDE_RAIL_LEDGE_H;
        }
      }
    }

    let groundAdjust = 0;
    if (!isLoopIndex) {
      let lo = -1.20;
      let hi = 0.90;
      for (let iter = 0; iter < 12; iter++) {
        const mid = (lo + hi) * 0.5;
        propagateChain(
          rig,
          wristPos,
          wristQuat,
          joints,
          [
            baseRecipe.metacarpal,
            delta(baseRecipe.proximal.flex + mid * 0.30, baseRecipe.proximal.splay + splayTrim, baseRecipe.proximal.roll),
            delta(baseRecipe.intermediate.flex + mid * 0.55, baseRecipe.intermediate.splay, baseRecipe.intermediate.roll),
            delta(baseRecipe.distal.flex + mid * 0.15, baseRecipe.distal.splay, baseRecipe.distal.roll),
            ZERO_DELTA,
          ],
          positions,
          quaternions,
        );
        const padPt = sampleDistalPadPoint(
          positions[chain.distal],
          quaternions[chain.distal],
          chain.tipPadLocal,
          _tmpV,
        );
        if (padPt.y < floorY + 0.0006) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      groundAdjust = (lo + hi) * 0.5;
    }

    const finalProxFlex = baseRecipe.proximal.flex + groundAdjust * 0.30 + tapF.mcpFlex;
    const finalInterFlex = baseRecipe.intermediate.flex + groundAdjust * 0.55 + tapF.pipFlex;
    const finalDistFlex = baseRecipe.distal.flex + groundAdjust * 0.15 + tapF.dipFlex;

    propagateChain(
      rig,
      wristPos,
      wristQuat,
      joints,
      [
        baseRecipe.metacarpal,
        delta(finalProxFlex, baseRecipe.proximal.splay + splayTrim + tapF.splay, baseRecipe.proximal.roll),
        delta(finalInterFlex, baseRecipe.intermediate.splay, baseRecipe.intermediate.roll),
        delta(finalDistFlex, baseRecipe.distal.splay, baseRecipe.distal.roll),
        ZERO_DELTA,
      ],
      positions,
      quaternions,
    );

    if (closedLoopActive && isLoopIndex) {
      const shaftCenterY = h + sr;
      const minClearance = 0.009;
      for (let liftStep = 1; liftStep <= 8; liftStep++) {
        const clear = minLoopClearanceToShaft(positions, shaftCenterY, sr);
        const archAbove = positions['index-finger-phalanx-intermediate'].y >= shaftCenterY + minClearance;
        const tipAboveCloth = positions['index-finger-tip'].y >= 0.006;
        if (clear >= minClearance && archAbove && tipAboveCloth) break;
        const lift = liftStep * 0.06;
        propagateChain(
          rig,
          wristPos,
          wristQuat,
          joints,
          [
            baseRecipe.metacarpal,
            delta(finalProxFlex + lift, baseRecipe.proximal.splay + splayTrim + tapF.splay, baseRecipe.proximal.roll),
            delta(finalInterFlex + lift * 0.25, baseRecipe.intermediate.splay, baseRecipe.intermediate.roll),
            delta(finalDistFlex, baseRecipe.distal.splay, baseRecipe.distal.roll),
            ZERO_DELTA,
          ],
          positions,
          quaternions,
        );
      }
    }

    if (!isLoopIndex) {
      const padPt = sampleDistalPadPoint(
        positions[chain.distal],
        quaternions[chain.distal],
        chain.tipPadLocal,
        _tmpV,
      );
      if (padPt.y < floorY) {
        const deficit = floorY - padPt.y;
        const liftFlex = THREE.MathUtils.clamp(deficit / 0.065, 0, 0.45);
        propagateChain(
          rig,
          wristPos,
          wristQuat,
          joints,
          [
            baseRecipe.metacarpal,
            delta(finalProxFlex + liftFlex, baseRecipe.proximal.splay + splayTrim + tapF.splay, baseRecipe.proximal.roll),
            delta(finalInterFlex, baseRecipe.intermediate.splay, baseRecipe.intermediate.roll),
            delta(finalDistFlex, baseRecipe.distal.splay, baseRecipe.distal.roll),
            ZERO_DELTA,
          ],
          positions,
          quaternions,
        );
      }
    }
  }

  const thumbRecipe: ThumbPoseRecipe = {
    metacarpal: lerpDelta(recipe.thumb.metacarpal, recipe.thumbHigh.metacarpal, raiseT),
    proximal: lerpDelta(recipe.thumb.proximal, recipe.thumbHigh.proximal, raiseT),
    distal: lerpDelta(recipe.thumb.distal, recipe.thumbHigh.distal, raiseT),
  };

  const tapThumb = tap.fingers.thumb;
  const thumbJoints: readonly HandJointName[] = [
    'thumb-metacarpal',
    'thumb-phalanx-proximal',
    'thumb-phalanx-distal',
    'thumb-tip',
  ];

  const lowArchClearExtra = (1 - smoothstep(0.015, 0.025, h)) * 0.0028;
  const targetThumbY = THREE.MathUtils.clamp(
    h
      - (
        postureKey === 'elevated'
          ? 0.0078
          : postureKey === 'rail-side-left'
            ? 0.0124
            : postureKey === 'rail-frozen'
              ? 0.0072 + lowArchClearExtra
              : 0.0068 + lowArchClearExtra
      )
      + (applyGesturePose ? gesturePose.thumbTargetYOffset : 0),
    0.0040,
    h - 0.0045,
  );
  let targetThumbZ = sr + 0.0156 + (applyGesturePose ? gesturePose.thumbTargetZOffset : 0);
  if (isRightRail) {
    targetThumbZ = Math.max(sr + 0.0144, Math.min(targetThumbZ, wallDist - 0.0100));
  } else if (indexLoopsOverCue) {
    targetThumbZ = Math.max(targetThumbZ, sr + 0.0168);
  }

  let thumbSplayAdj = 0;
  let thumbFlexAdj = 0;

  const evalThumbAt = (flexAdj: number, splayAdj: number): void => {
    propagateChain(
      rig,
      wristPos,
      wristQuat,
      thumbJoints,
      [
        delta(
          thumbRecipe.metacarpal.flex + flexAdj * 0.68 + tapThumb.mcpFlex,
          thumbRecipe.metacarpal.splay + splayAdj * 0.55 + tapThumb.splay,
          thumbRecipe.metacarpal.roll,
        ),
        delta(
          thumbRecipe.proximal.flex + flexAdj * 0.32 + tapThumb.pipFlex,
          thumbRecipe.proximal.splay + splayAdj * 0.45,
          thumbRecipe.proximal.roll,
        ),
        thumbRecipe.distal,
        ZERO_DELTA,
      ],
      positions,
      quaternions,
    );
  };

  for (let outer = 0; outer < 3; outer++) {
    let sLo = -0.78;
    let sHi = 0.65;
    for (let iter = 0; iter < 8; iter++) {
      const mid = (sLo + sHi) * 0.5;
      evalThumbAt(thumbFlexAdj, mid);
      if (positions['thumb-phalanx-distal'].y < targetThumbY) {
        sLo = mid;
      } else {
        sHi = mid;
      }
    }
    thumbSplayAdj = (sLo + sHi) * 0.5;

    let fLo = -0.45;
    let fHi = 0.45;
    for (let iter = 0; iter < 8; iter++) {
      const mid = (fLo + fHi) * 0.5;
      evalThumbAt(mid, thumbSplayAdj);
      if (positions['thumb-phalanx-distal'].z < targetThumbZ) {
        fLo = mid;
      } else {
        fHi = mid;
      }
    }
    thumbFlexAdj = (fLo + fHi) * 0.5;
  }

  evalThumbAt(thumbFlexAdj, thumbSplayAdj);

  // Guard against proximal thumb tissue rising into the cue shaft (e.g. high-wrist master-arch at low arch)
  const shaftCenterY = h + sr;
  const minThumbProxClear = sr + 0.0136;
  for (let guard = 0; guard < 8; guard++) {
    const a = positions['thumb-phalanx-proximal'];
    const b = positions['thumb-phalanx-distal'];
    const ay = a.y - shaftCenterY;
    const az = a.z;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const lenSq = dy * dy + dz * dz;
    const t = lenSq > 1e-10 ? THREE.MathUtils.clamp(-(ay * dy + az * dz) / lenSq, 0, 1) : 0;
    const distToShaft = Math.hypot(ay + dy * t, az + dz * t);
    if (distToShaft >= minThumbProxClear) break;
    if (positions['thumb-tip'].y < 0.0075 || positions['thumb-phalanx-distal'].y < 0.0075) break;
    thumbSplayAdj -= 0.035;
    evalThumbAt(thumbFlexAdj, thumbSplayAdj);
  }

  const wristMountPos = new THREE.Vector3(-0.0011, -0.0008, 0.011)
    .applyQuaternion(wristQuat)
    .add(wristPos);

  const arm = solveBentArmIK({
    wrist: wristMountPos,
    posture: input.posture,
    railSide: input.railSide,
    sideRailDist: input.sideRailDist,
    archHeight: h,
    reachDist: input.reachDist,
    armFloorY: input.armFloorY,
  });

  const wristFwd = arm.forearmDir.clone().negate().normalize();
  const wristDorsalHint = new THREE.Vector3(0, 1, 0).applyQuaternion(wristQuat);
  const wristRight = new THREE.Vector3().crossVectors(wristFwd, wristDorsalHint);
  if (wristRight.lengthSq() < 1e-6) wristRight.set(0, 0, 1);
  else wristRight.normalize();
  const wristUp = new THREE.Vector3().crossVectors(wristRight, wristFwd).normalize();
  const wristFrameQuat = new THREE.Quaternion()
    .setFromRotationMatrix(_tmpMat.makeBasis(wristFwd, wristUp, wristRight))
    .normalize();
  const wristFrame: TransformFrame = {
    position: wristMountPos.clone(),
    quaternion: wristFrameQuat,
  };

  const ringProxPos = positions['ring-finger-phalanx-proximal'];
  const ringInterPos = positions['ring-finger-phalanx-intermediate'];
  const ringProxQuat = quaternions['ring-finger-phalanx-proximal'];
  const ringAxis = new THREE.Vector3().subVectors(ringInterPos, ringProxPos).normalize();
  const ringDorsal = new THREE.Vector3(0, 1, 0).applyQuaternion(ringProxQuat).normalize();
  const ringSide = new THREE.Vector3().crossVectors(ringAxis, ringDorsal).normalize();
  ringDorsal.crossVectors(ringSide, ringAxis).normalize();
  const ringPos = new THREE.Vector3(0.0014, -0.0020, -0.0175)
    .applyQuaternion(ringProxQuat)
    .add(ringProxPos);
  const ringFrame: TransformFrame = {
    position: ringPos,
    quaternion: new THREE.Quaternion()
      .setFromRotationMatrix(_tmpMat.makeBasis(ringSide, ringAxis, ringDorsal))
      .normalize(),
  };

  const idxProx = positions['index-finger-phalanx-proximal'];
  const idxInter = positions['index-finger-phalanx-intermediate'];
  const midProx = positions['middle-finger-phalanx-proximal'];
  const midInter = positions['middle-finger-phalanx-intermediate'];

  const cigBlend = indexLoopsOverCue ? 0.26 : 0.44;
  const idxAnchor = new THREE.Vector3().lerpVectors(idxProx, idxInter, cigBlend);
  const midAnchor = new THREE.Vector3().lerpVectors(midProx, midInter, cigBlend);
  const cigPos = new THREE.Vector3().lerpVectors(idxAnchor, midAnchor, 0.52);
  cigPos.y += indexLoopsOverCue ? 0.006 : 0.0045;

  const cigDir = indexLoopsOverCue
    ? new THREE.Vector3(0.32, 0.64, -0.70).normalize()
    : isLeftRail
      ? new THREE.Vector3(0.64, 0.66, -0.39).normalize()
      : new THREE.Vector3(0.68, 0.48, -0.55).normalize();
  const cigaretteFrame: TransformFrame = {
    position: cigPos,
    quaternion: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), cigDir),
  };

  const nailFrames: Record<FingerId, TransformFrame> = {
    thumb: buildNailFrame(
      positions['thumb-phalanx-distal'],
      quaternions['thumb-phalanx-distal'],
      THUMB_NAIL_LOCAL,
    ),
    index: buildNailFrame(
      positions['index-finger-phalanx-distal'],
      quaternions['index-finger-phalanx-distal'],
      FINGER_CHAINS.index.nailLocal,
    ),
    middle: buildNailFrame(
      positions['middle-finger-phalanx-distal'],
      quaternions['middle-finger-phalanx-distal'],
      FINGER_CHAINS.middle.nailLocal,
    ),
    ring: buildNailFrame(
      positions['ring-finger-phalanx-distal'],
      quaternions['ring-finger-phalanx-distal'],
      FINGER_CHAINS.ring.nailLocal,
    ),
    pinky: buildNailFrame(
      positions['pinky-finger-phalanx-distal'],
      quaternions['pinky-finger-phalanx-distal'],
      FINGER_CHAINS.pinky.nailLocal,
    ),
  };

  return {
    postureKey,
    positions,
    quaternions,
    arm,
    wristFrame,
    ringFrame,
    cigaretteFrame,
    nailFrames,
  };
}
