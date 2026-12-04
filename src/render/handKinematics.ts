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
  | 'closed-loop'
  | 'rail-over'
  | 'rail-frozen'
  | 'rail-side-left'
  | 'rail-side-right'
  | 'elevated';

export type LocalSurfaceHeightFn = (localX: number, localZ: number) => number;

export interface FingerAnatomicalDOF {
  archFlex: number;
  mcpFlex: number;
  mcpSplay: number;
  pipFlex: number;
  dipOffset: number;
}

export interface ThumbAnatomicalDOF {
  cmcFlex: number;
  cmcAbd: number;
  cmcPronTrim: number;
  mcpFlex: number;
  mcpAbd: number;
  ipFlex: number;
}

export interface AnatomicalHandDOF {
  wristPos: [number, number, number];
  wristPitch: number;
  wristYaw: number;
  wristRoll: number;
  thumb: ThumbAnatomicalDOF;
  fingers: Record<NonThumbFingerId, FingerAnatomicalDOF>;
}

export const PIP_DIP_COUPLING = 0.62;

export const HAND_ROM_LIMITS = {
  wristPitch: [-0.72, 0.44] as const,
  wristYaw: [-0.62, 0.36] as const,
  wristRoll: [-0.56, 0.78] as const,
  finger: {
    archFlex: {
      index: [0, 0] as const,
      middle: [0, 0] as const,
      ring: [-0.26, 0] as const,
      pinky: [-0.46, 0] as const,
    },
    mcpFlex: [-1.48, 0.255] as const,
    mcpSplay: [-0.34, 0.34] as const,
    pipFlex: [-1.62, 0] as const,
    dipFlex: [-1.26, 0.12] as const,
    dipOffset: [-0.16, 0.18] as const,
  },
  thumb: {
    cmcFlex: [-1.05, 0.72] as const,
    cmcAbd: [-0.42, 1.12] as const,
    cmcPronTrim: [-0.34, 0.42] as const,
    mcpFlex: [-1.02, 0.25] as const,
    mcpAbd: [-0.15, 0.15] as const,
    ipFlex: [-1.26, 0.32] as const,
  },
} as const;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function effectiveMcpSplay(mcpFlex: number, mcpSplay: number): number {
  const flexRatio = clamp(-mcpFlex / 1.48, 0, 1);
  const camMax = HAND_ROM_LIMITS.finger.mcpSplay[1] * (1 - 0.36 * flexRatio);
  return clamp(mcpSplay, -camMax, camMax);
}

function coupledDipFlex(pipFlex: number, dipOffset: number): number {
  const clampedOff = clamp(dipOffset, HAND_ROM_LIMITS.finger.dipOffset[0], HAND_ROM_LIMITS.finger.dipOffset[1]);
  return clamp(
    pipFlex * PIP_DIP_COUPLING + clampedOff,
    HAND_ROM_LIMITS.finger.dipFlex[0],
    HAND_ROM_LIMITS.finger.dipFlex[1],
  );
}

function clampAnatomicalDOF(dof: AnatomicalHandDOF): void {
  dof.wristPitch = clamp(dof.wristPitch, HAND_ROM_LIMITS.wristPitch[0], HAND_ROM_LIMITS.wristPitch[1]);
  dof.wristYaw = clamp(dof.wristYaw, HAND_ROM_LIMITS.wristYaw[0], HAND_ROM_LIMITS.wristYaw[1]);
  dof.wristRoll = clamp(dof.wristRoll, HAND_ROM_LIMITS.wristRoll[0], HAND_ROM_LIMITS.wristRoll[1]);

  const th = dof.thumb;
  th.cmcFlex = clamp(th.cmcFlex, HAND_ROM_LIMITS.thumb.cmcFlex[0], HAND_ROM_LIMITS.thumb.cmcFlex[1]);
  th.cmcAbd = clamp(th.cmcAbd, HAND_ROM_LIMITS.thumb.cmcAbd[0], HAND_ROM_LIMITS.thumb.cmcAbd[1]);
  th.cmcPronTrim = clamp(th.cmcPronTrim, HAND_ROM_LIMITS.thumb.cmcPronTrim[0], HAND_ROM_LIMITS.thumb.cmcPronTrim[1]);
  th.mcpFlex = clamp(th.mcpFlex, HAND_ROM_LIMITS.thumb.mcpFlex[0], HAND_ROM_LIMITS.thumb.mcpFlex[1]);
  th.mcpAbd = clamp(th.mcpAbd, HAND_ROM_LIMITS.thumb.mcpAbd[0], HAND_ROM_LIMITS.thumb.mcpAbd[1]);
  th.ipFlex = clamp(th.ipFlex, HAND_ROM_LIMITS.thumb.ipFlex[0], HAND_ROM_LIMITS.thumb.ipFlex[1]);

  for (const id of NON_THUMB_FINGERS) {
    const f = dof.fingers[id];
    const [aLo, aHi] = HAND_ROM_LIMITS.finger.archFlex[id];
    f.archFlex = clamp(f.archFlex, aLo, aHi);
    f.mcpFlex = clamp(f.mcpFlex, HAND_ROM_LIMITS.finger.mcpFlex[0], HAND_ROM_LIMITS.finger.mcpFlex[1]);
    f.mcpSplay = effectiveMcpSplay(f.mcpFlex, f.mcpSplay);
    f.pipFlex = clamp(f.pipFlex, HAND_ROM_LIMITS.finger.pipFlex[0], HAND_ROM_LIMITS.finger.pipFlex[1]);
    f.dipOffset = clamp(f.dipOffset, HAND_ROM_LIMITS.finger.dipOffset[0], HAND_ROM_LIMITS.finger.dipOffset[1]);
  }
}

function cloneDOF(src: AnatomicalHandDOF): AnatomicalHandDOF {
  return {
    wristPos: [src.wristPos[0], src.wristPos[1], src.wristPos[2]],
    wristPitch: src.wristPitch,
    wristYaw: src.wristYaw,
    wristRoll: src.wristRoll,
    thumb: { ...src.thumb },
    fingers: {
      index: { ...src.fingers.index },
      middle: { ...src.fingers.middle },
      ring: { ...src.fingers.ring },
      pinky: { ...src.fingers.pinky },
    },
  };
}

function makeFinger(
  mcpFlex: number,
  mcpSplay: number,
  pipFlex: number,
  dipOffset = 0,
  archFlex = 0,
): FingerAnatomicalDOF {
  return { archFlex, mcpFlex, mcpSplay, pipFlex, dipOffset };
}

interface CanonicalPosturePrior {
  readonly base: AnatomicalHandDOF;
  readonly archGainY: number;
  readonly archSynergy: number;
  readonly spreadSynergy: number;
  readonly loopIndexOverCue: boolean;
  readonly groundPalmHeel: boolean;
  readonly allowedTapPatterns: readonly TapPatternId[];
  readonly tapAmplitudeScale: number;
}

export type TapPatternId =
  | 'index-double-tap'
  | 'middle-ring-flick'
  | 'three-finger-ripple'
  | 'outer-finger-tap'
  | 'thumb-settle';

const CANONICAL_POSTURES: Readonly<Record<HandPostureKey, CanonicalPosturePrior>> = {
  open: {
    base: {
      wristPos: [-0.100, 0.029, -0.060],
      wristPitch: 0.15,
      wristYaw: -0.24,
      wristRoll: 0.18,
      thumb: {
        cmcFlex: -0.08,
        cmcAbd: 0.34,
        cmcPronTrim: -0.10,
        mcpFlex: -0.14,
        mcpAbd: 0.04,
        ipFlex: 0.10,
      },
      fingers: {
        index: makeFinger(-0.14, -0.04, -0.44, 0.05, 0),
        middle: makeFinger(-0.10, 0.05, -0.48, 0.05, 0),
        ring: makeFinger(-0.08, 0.12, -0.44, 0.04, -0.06),
        pinky: makeFinger(-0.06, 0.18, -0.36, 0.04, -0.12),
      },
    },
    archGainY: 0.86,
    archSynergy: 1.0,
    spreadSynergy: 0.0,
    loopIndexOverCue: false,
    groundPalmHeel: true,
    allowedTapPatterns: ['index-double-tap', 'three-finger-ripple', 'middle-ring-flick', 'outer-finger-tap'],
    tapAmplitudeScale: 1.0,
  },
  'closed-loop': {
    base: {
      wristPos: [-0.104, 0.030, -0.062],
      wristPitch: 0.24,
      wristYaw: -0.22,
      wristRoll: 0.28,
      thumb: {
        cmcFlex: -0.32,
        cmcAbd: 0.20,
        cmcPronTrim: -0.16,
        mcpFlex: -0.16,
        mcpAbd: 0.04,
        ipFlex: -0.14,
      },
      fingers: {
        index: makeFinger(-0.12, -0.24, -1.40, -0.06, 0),
        middle: makeFinger(-0.14, 0.08, -0.52, 0.05, 0),
        ring: makeFinger(-0.10, 0.15, -0.46, 0.05, -0.08),
        pinky: makeFinger(-0.06, 0.20, -0.38, 0.04, -0.14),
      },
    },
    archGainY: 0.80,
    archSynergy: 0.72,
    spreadSynergy: 0.15,
    loopIndexOverCue: true,
    groundPalmHeel: true,
    allowedTapPatterns: ['outer-finger-tap'],
    tapAmplitudeScale: 0.85,
  },
  'rail-over': {
    base: {
      wristPos: [-0.100, 0.029, -0.060],
      wristPitch: 0.15,
      wristYaw: -0.24,
      wristRoll: 0.18,
      thumb: {
        cmcFlex: -0.08,
        cmcAbd: 0.32,
        cmcPronTrim: -0.10,
        mcpFlex: -0.14,
        mcpAbd: 0.04,
        ipFlex: 0.10,
      },
      fingers: {
        index: makeFinger(-0.14, -0.04, -0.44, 0.05, 0),
        middle: makeFinger(-0.10, 0.05, -0.48, 0.05, 0),
        ring: makeFinger(-0.08, 0.12, -0.44, 0.04, -0.06),
        pinky: makeFinger(-0.06, 0.18, -0.36, 0.04, -0.12),
      },
    },
    archGainY: 0.80,
    archSynergy: 0.70,
    spreadSynergy: 0.0,
    loopIndexOverCue: false,
    groundPalmHeel: true,
    allowedTapPatterns: ['index-double-tap', 'middle-ring-flick', 'three-finger-ripple', 'outer-finger-tap'],
    tapAmplitudeScale: 0.86,
  },
  'rail-frozen': {
    base: {
      wristPos: [-0.104, 0.029, -0.062],
      wristPitch: 0.23,
      wristYaw: -0.22,
      wristRoll: 0.28,
      thumb: {
        cmcFlex: -0.32,
        cmcAbd: 0.18,
        cmcPronTrim: -0.16,
        mcpFlex: -0.16,
        mcpAbd: 0.04,
        ipFlex: -0.14,
      },
      fingers: {
        index: makeFinger(-0.12, -0.24, -1.40, -0.06, 0),
        middle: makeFinger(-0.14, 0.08, -0.50, 0.05, 0),
        ring: makeFinger(-0.10, 0.15, -0.44, 0.05, -0.08),
        pinky: makeFinger(-0.06, 0.20, -0.36, 0.04, -0.14),
      },
    },
    archGainY: 0.78,
    archSynergy: 0.64,
    spreadSynergy: 0.12,
    loopIndexOverCue: true,
    groundPalmHeel: true,
    allowedTapPatterns: ['outer-finger-tap'],
    tapAmplitudeScale: 0.82,
  },
  'rail-side-left': {
    base: {
      wristPos: [-0.102, 0.035, -0.068],
      wristPitch: 0.08,
      wristYaw: -0.22,
      wristRoll: -0.10,
      thumb: {
        cmcFlex: 0.04,
        cmcAbd: 0.42,
        cmcPronTrim: -0.12,
        mcpFlex: -0.14,
        mcpAbd: 0.05,
        ipFlex: 0.10,
      },
      fingers: {
        index: makeFinger(-0.12, -0.06, -0.46, 0.05, 0),
        middle: makeFinger(-0.04, 0.04, -0.42, 0.05, 0),
        ring: makeFinger(-0.02, 0.10, -0.36, 0.05, -0.06),
        pinky: makeFinger(-0.02, 0.16, -0.30, 0.04, -0.12),
      },
    },
    archGainY: 0.86,
    archSynergy: 0.90,
    spreadSynergy: -0.12,
    loopIndexOverCue: false,
    groundPalmHeel: false,
    allowedTapPatterns: ['index-double-tap', 'middle-ring-flick', 'three-finger-ripple', 'outer-finger-tap'],
    tapAmplitudeScale: 0.85,
  },
  'rail-side-right': {
    base: {
      wristPos: [-0.100, 0.027, -0.060],
      wristPitch: 0.14,
      wristYaw: -0.24,
      wristRoll: 0.18,
      thumb: {
        cmcFlex: -0.06,
        cmcAbd: 0.40,
        cmcPronTrim: -0.14,
        mcpFlex: -0.16,
        mcpAbd: 0.02,
        ipFlex: 0.08,
      },
      fingers: {
        index: makeFinger(-0.14, -0.04, -0.44, 0.05, 0),
        middle: makeFinger(-0.10, 0.05, -0.48, 0.05, 0),
        ring: makeFinger(-0.08, 0.12, -0.44, 0.04, -0.06),
        pinky: makeFinger(-0.06, 0.18, -0.36, 0.04, -0.12),
      },
    },
    archGainY: 0.86,
    archSynergy: 1.0,
    spreadSynergy: 0.0,
    loopIndexOverCue: false,
    groundPalmHeel: true,
    allowedTapPatterns: ['index-double-tap', 'three-finger-ripple', 'middle-ring-flick', 'outer-finger-tap'],
    tapAmplitudeScale: 0.92,
  },
  elevated: {
    base: {
      wristPos: [-0.096, 0.068, -0.058],
      wristPitch: -0.14,
      wristYaw: -0.22,
      wristRoll: 0.24,
      thumb: {
        cmcFlex: 0.02,
        cmcAbd: 0.62,
        cmcPronTrim: -0.10,
        mcpFlex: -0.14,
        mcpAbd: 0.04,
        ipFlex: 0.08,
      },
      fingers: {
        index: makeFinger(-0.60, -0.04, -0.18, 0.04, 0),
        middle: makeFinger(-0.62, 0.06, -0.16, 0.04, 0),
        ring: makeFinger(-0.56, 0.14, -0.16, 0.04, -0.08),
        pinky: makeFinger(-0.44, 0.22, -0.14, 0.03, -0.12),
      },
    },
    archGainY: 0.96,
    archSynergy: 1.0,
    spreadSynergy: 0.24,
    loopIndexOverCue: false,
    groundPalmHeel: false,
    allowedTapPatterns: ['outer-finger-tap', 'thumb-settle'],
    tapAmplitudeScale: 0.55,
  },
};

function applyPosturalSynergies(
  dof: AnatomicalHandDOF,
  archElevation: number,
  tripodSpread: number,
  fingerCurl: number,
  thumbOpposition: number,
  isLoop: boolean,
): void {
  dof.wristPos[1] += archElevation * (isLoop ? 0.064 : 0.046);
  dof.wristPos[0] += archElevation * 0.014;
  dof.wristPitch -= archElevation * (isLoop ? 0.08 : 0.24);
  dof.thumb.cmcAbd += archElevation * (isLoop ? 0.12 : 0.28);
  dof.thumb.cmcFlex += archElevation * 0.06;

  for (const id of NON_THUMB_FINGERS) {
    const f = dof.fingers[id];
    if (!(isLoop && id === 'index')) {
      f.mcpFlex -= archElevation * 0.44;
      f.pipFlex += archElevation * 0.24;
    }
    const spreadW = id === 'index' ? -0.04 : id === 'middle' ? 0.05 : id === 'ring' ? 0.09 : 0.12;
    f.mcpSplay += tripodSpread * spreadW;
    if (id === 'ring') f.archFlex -= tripodSpread * 0.05;
    if (id === 'pinky') f.archFlex -= tripodSpread * 0.09;

    if (!(isLoop && id === 'index')) {
      f.mcpFlex -= fingerCurl * 0.18;
      f.pipFlex -= fingerCurl * 0.34;
    }
  }

  dof.thumb.cmcFlex -= thumbOpposition * 0.28;
  dof.thumb.cmcAbd += thumbOpposition * 0.18;
  dof.thumb.mcpFlex -= thumbOpposition * 0.14;
  dof.thumb.ipFlex -= thumbOpposition * 0.20;
  clampAnatomicalDOF(dof);
}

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
  readonly spreadSynergy: number;
  readonly archLiftSynergy: number;
}

interface GestureProfile {
  readonly tap: GestureTapCadence;
  readonly pose: GesturePoseModifier;
}

const GESTURE_PROFILES: Readonly<Record<HandGestureId, GestureProfile>> = {
  'classic-open': {
    tap: {
      initialCooldown: 0.75,
      unbraceCooldown: 0.85,
      cooldownMin: 1.6,
      cooldownSpan: 1.4,
      amplitudeScale: 1.0,
      maxAmplitude: 0.21,
    },
    pose: {
      loopIndexOnOpen: false,
      wristLiftY: 0,
      wristPitchDelta: 0,
      spreadSynergy: 0,
      archLiftSynergy: 0,
    },
  },
  'closed-loop': {
    tap: {
      initialCooldown: 0.75,
      unbraceCooldown: 0.85,
      cooldownMin: 1.6,
      cooldownSpan: 1.4,
      amplitudeScale: 0.94,
      maxAmplitude: 0.20,
    },
    pose: {
      loopIndexOnOpen: true,
      wristLiftY: 0,
      wristPitchDelta: 0,
      spreadSynergy: 0.25,
      archLiftSynergy: 0,
    },
  },
  'rhythm-tap': {
    tap: {
      initialCooldown: 0.58,
      unbraceCooldown: 0.62,
      cooldownMin: 1.0,
      cooldownSpan: 0.82,
      amplitudeScale: 1.18,
      maxAmplitude: 0.23,
    },
    pose: {
      loopIndexOnOpen: false,
      wristLiftY: 0,
      wristPitchDelta: 0,
      spreadSynergy: 0,
      archLiftSynergy: 0,
    },
  },
  'master-arch': {
    tap: {
      initialCooldown: 0.75,
      unbraceCooldown: 0.85,
      cooldownMin: 1.6,
      cooldownSpan: 1.4,
      amplitudeScale: 0.90,
      maxAmplitude: 0.19,
    },
    pose: {
      loopIndexOnOpen: false,
      wristLiftY: 0.0088,
      wristPitchDelta: -0.06,
      spreadSynergy: 0.68,
      archLiftSynergy: 0.14,
    },
  },
};

export function resolveHandPostureKey(
  posture: BridgePosture,
  railSide: -1 | 0 | 1,
  gesture: HandGestureId = 'classic-open',
  accessory: BridgeAccessoryId = 'none',
): HandPostureKey {
  if (posture === 'open' && gesture === 'closed-loop' && accessory !== 'cigarette') {
    return 'closed-loop';
  }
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

const ENSLAVING_MATRIX: Readonly<Record<NonThumbFingerId, Readonly<Record<NonThumbFingerId, number>>>> = {
  index: { index: 1.0, middle: 0.22, ring: 0.06, pinky: 0.02 },
  middle: { index: 0.18, middle: 1.0, ring: 0.30, pinky: 0.09 },
  ring: { index: 0.05, middle: 0.26, ring: 1.0, pinky: 0.36 },
  pinky: { index: 0.02, middle: 0.08, ring: 0.30, pinky: 1.0 },
};

function tapImpulseEnvelope(t: number, start: number, dur: number): number {
  if (t <= start || t >= start + dur) return 0;
  const u = (t - start) / dur;
  if (u < 0.36) {
    const k = u / 0.36;
    return k * k * (3 - 2 * k);
  }
  const k = (u - 0.36) / 0.64;
  const s = 1 - k;
  return s * s * s;
}

interface SpringScalar {
  pos: number;
  vel: number;
}

function stepCriticalSpring(state: SpringScalar, target: number, halfLife: number, dt: number): void {
  if (dt <= 0) return;
  const y = (4 * 0.6931471805599453) / Math.max(1e-4, halfLife);
  const j0 = state.pos - target;
  const j1 = state.vel + j0 * y;
  const eydt = Math.exp(-y * dt);
  state.pos = eydt * (j0 + j1 * dt) + target;
  state.vel = eydt * (state.vel - j1 * y * dt);
  if (Math.abs(state.pos - target) < 1e-5 && Math.abs(state.vel) < 1e-4) {
    state.pos = target;
    state.vel = 0;
  }
}

interface MutableFingerSpring {
  mcp: SpringScalar;
  pip: SpringScalar;
  dip: SpringScalar;
  splay: SpringScalar;
}

function createSpringMap(): Record<FingerId, MutableFingerSpring> {
  const make = (): MutableFingerSpring => ({
    mcp: { pos: 0, vel: 0 },
    pip: { pos: 0, vel: 0 },
    dip: { pos: 0, vel: 0 },
    splay: { pos: 0, vel: 0 },
  });
  return { thumb: make(), index: make(), middle: make(), ring: make(), pinky: make() };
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
  const rawDrive: Record<NonThumbFingerId, number> = { index: 0, middle: 0, ring: 0, pinky: 0 };
  let thumbDrive = 0;

  switch (pattern) {
    case 'index-double-tap': {
      const p1 = tapImpulseEnvelope(elapsed, 0.0, 0.36);
      const p2 = tapImpulseEnvelope(elapsed, 0.40, 0.38) * 0.84;
      rawDrive.index = Math.max(p1, p2) * intensity;
      break;
    }
    case 'middle-ring-flick': {
      rawDrive.middle = tapImpulseEnvelope(elapsed, 0.0, 0.40) * intensity;
      rawDrive.ring = tapImpulseEnvelope(elapsed, 0.14, 0.42) * intensity * 0.88;
      rawDrive.pinky = tapImpulseEnvelope(elapsed, 0.28, 0.36) * intensity * 0.52;
      break;
    }
    case 'three-finger-ripple': {
      rawDrive.pinky = tapImpulseEnvelope(elapsed, 0.0, 0.40) * intensity;
      rawDrive.ring = tapImpulseEnvelope(elapsed, 0.13, 0.42) * intensity * 0.94;
      rawDrive.middle = tapImpulseEnvelope(elapsed, 0.27, 0.42) * intensity * 0.90;
      rawDrive.index = tapImpulseEnvelope(elapsed, 0.41, 0.42) * intensity * 0.88;
      break;
    }
    case 'outer-finger-tap': {
      const r1 = tapImpulseEnvelope(elapsed, 0.0, 0.34);
      const p1 = tapImpulseEnvelope(elapsed, 0.10, 0.36);
      const r2 = tapImpulseEnvelope(elapsed, 0.40, 0.32) * 0.74;
      const p2 = tapImpulseEnvelope(elapsed, 0.44, 0.32) * 0.82;
      rawDrive.ring = Math.max(r1, r2) * intensity * 0.92;
      rawDrive.pinky = Math.max(p1, p2) * intensity;
      break;
    }
    case 'thumb-settle': {
      thumbDrive = tapImpulseEnvelope(elapsed, 0.0, 0.48) * intensity;
      rawDrive.pinky = tapImpulseEnvelope(elapsed, 0.14, 0.42) * intensity * 0.65;
      break;
    }
  }

  out.thumb.mcpFlex = 0.22 * thumbDrive;
  out.thumb.pipFlex = 0.16 * thumbDrive;
  out.thumb.dipFlex = 0;
  out.thumb.splay = 0.14 * thumbDrive;

  for (const dst of NON_THUMB_FINGERS) {
    let enslaved = 0;
    for (const src of NON_THUMB_FINGERS) {
      enslaved = Math.max(enslaved, rawDrive[src] * ENSLAVING_MATRIX[src][dst]);
    }
    const clamped = Math.min(0.24, enslaved);
    out[dst].mcpFlex = clamped;
    out[dst].pipFlex = clamped * 0.85;
    out[dst].dipFlex = clamped * 0.85 * PIP_DIP_COUPLING;
    out[dst].splay = dst === 'pinky' ? clamped * 0.12 : dst === 'index' ? clamped * 0.06 : 0;
  }
}

export class FingerTapMotion {
  private phase: TapPhase = { kind: 'idle', cooldown: 0.75 };
  private breathPhase = 0;
  private rngState = 0x5f3759df;
  private cycleIndex = 0;
  private lastGesture: HandGestureId = 'classic-open';
  private hasStepped = false;
  private readonly springs = createSpringMap();
  private readonly target = createMutableFingerMap();

  reset(): void {
    this.phase = { kind: 'idle', cooldown: 0.75 };
    this.breathPhase = 0;
    this.rngState = 0x5f3759df;
    this.cycleIndex = 0;
    this.lastGesture = 'classic-open';
    this.hasStepped = false;
    for (const id of FINGER_IDS) {
      const s = this.springs[id];
      s.mcp.pos = s.mcp.vel = 0;
      s.pip.pos = s.pip.vel = 0;
      s.dip.pos = s.dip.vel = 0;
      s.splay.pos = s.splay.vel = 0;
    }
  }

  getState(): TapPhase {
    return this.phase;
  }

  step(dt: number, input: FingerTapInput): FingerTapSample {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const gesture = input.gesture ?? 'classic-open';
    const gestureProfile = GESTURE_PROFILES[gesture];
    const tapCadence = gestureProfile.tap;
    const postureKey = resolveHandPostureKey(input.posture, input.railSide ?? 0, gesture, input.accessory);
    const prior = CANONICAL_POSTURES[postureKey];
    const isClosedLoop = postureKey === 'closed-loop';
    const isRestricted = input.posture === 'rail-frozen' || input.accessory === 'cigarette' || isClosedLoop;
    const allowedPatterns = isRestricted ? SAFE_RESTRICTED_PATTERNS : prior.allowedTapPatterns;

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
          const rawIntensity = (0.18 + this.nextRand() * 0.025) * prior.tapAmplitudeScale * tapCadence.amplitudeScale;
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
      this.clearFingerTarget(this.target.index);
    }
    if (input.accessory === 'cigarette') {
      this.clearFingerTarget(this.target.index);
      this.clearFingerTarget(this.target.middle);
    }

    const halfLife = braced ? 0.042 : 0.055;
    let maxMag = 0;

    for (const id of FINGER_IDS) {
      const s = this.springs[id];
      const t = this.target[id];
      stepCriticalSpring(s.mcp, t.mcpFlex, halfLife, safeDt);
      stepCriticalSpring(s.pip, t.pipFlex, halfLife, safeDt);
      stepCriticalSpring(s.dip, t.dipFlex, halfLife, safeDt);
      stepCriticalSpring(s.splay, t.splay, halfLife, safeDt);

      if (s.mcp.pos < 0) {
        s.mcp.pos = 0;
        s.mcp.vel = 0;
      }
      if (s.pip.pos < 0) {
        s.pip.pos = 0;
        s.pip.vel = 0;
      }
      if (s.dip.pos < 0) {
        s.dip.pos = 0;
        s.dip.vel = 0;
      }

      if (Math.abs(s.mcp.pos) < 1e-4 && Math.abs(s.mcp.vel) < 1e-3) s.mcp.pos = 0;
      if (Math.abs(s.pip.pos) < 1e-4 && Math.abs(s.pip.vel) < 1e-3) s.pip.pos = 0;
      if (Math.abs(s.dip.pos) < 1e-4 && Math.abs(s.dip.vel) < 1e-3) s.dip.pos = 0;
      if (Math.abs(s.splay.pos) < 1e-4 && Math.abs(s.splay.vel) < 1e-3) s.splay.pos = 0;

      maxMag = Math.max(maxMag, Math.abs(s.mcp.pos), Math.abs(s.pip.pos), Math.abs(s.splay.pos));
    }

    if (input.posture === 'rail-frozen' || isClosedLoop) {
      this.zeroSpring(this.springs.index);
    }
    if (input.accessory === 'cigarette') {
      this.zeroSpring(this.springs.index);
      this.zeroSpring(this.springs.middle);
    }

    const breathScale = braced ? 0 : 1 - clamp(input.tension / 0.06, 0, 1);
    const breathWave = Math.sin(this.breathPhase);

    return {
      fingers: {
        thumb: this.readSpring(this.springs.thumb),
        index: this.readSpring(this.springs.index),
        middle: this.readSpring(this.springs.middle),
        ring: this.readSpring(this.springs.ring),
        pinky: this.readSpring(this.springs.pinky),
      },
      breathPhase: this.breathPhase,
      wristBreathY: breathWave * 0.00032 * breathScale,
      wristBreathPitch: Math.sin(this.breathPhase * 0.7 + 0.6) * 0.0026 * breathScale,
      activeAmount: clamp(maxMag / 0.16, 0, 1),
    };
  }

  private readSpring(s: MutableFingerSpring): FingerTapOffsets {
    return {
      mcpFlex: s.mcp.pos,
      pipFlex: s.pip.pos,
      dipFlex: s.dip.pos,
      splay: s.splay.pos,
    };
  }

  private zeroSpring(s: MutableFingerSpring): void {
    s.mcp.pos = s.mcp.vel = 0;
    s.pip.pos = s.pip.vel = 0;
    s.dip.pos = s.dip.vel = 0;
    s.splay.pos = s.splay.vel = 0;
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
      this.clearFingerTarget(this.target[id]);
    }
  }

  private clearFingerTarget(f: MutableFingerOffsets): void {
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
  const reachT = clamp(((input.reachDist ?? 0.28) - 0.15) / (0.54 - 0.15), 0, 1);
  const archT = clamp(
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
  const clampedDist = clamp(dist, MIN_ARM_REACH_LEN, MAX_ARM_REACH_LEN);
  shoulder.copy(wrist).addScaledVector(toShoulder, clampedDist);

  const l1 = FOREARM_LEN;
  const l2 = UPPER_ARM_LEN;
  const cosAlpha = clamp(
    (l1 * l1 + clampedDist * clampedDist - l2 * l2) / (2 * l1 * clampedDist),
    -1,
    1,
  );
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
  const cosElbow = clamp(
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
      const reqUp = clamp((minElbowY - baseY) / (radius * Math.max(0.15, upPerp.y)), -0.95, 0.985);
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
  readonly localSurfaceY?: LocalSurfaceHeightFn;
}

export interface SolvedHandPose {
  readonly postureKey: HandPostureKey;
  readonly dof: AnatomicalHandDOF;
  readonly psdWeights: readonly [number, number, number];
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
  readonly tipPadLocal: readonly [number, number, number];
  readonly nailLocal: readonly [number, number, number];
  readonly proxRadius: number;
  readonly interRadius: number;
  readonly distalRadius: number;
}

const FINGER_CHAINS: Readonly<Record<NonThumbFingerId, FingerJointChain>> = {
  index: {
    metacarpal: 'index-finger-metacarpal',
    proximal: 'index-finger-phalanx-proximal',
    intermediate: 'index-finger-phalanx-intermediate',
    distal: 'index-finger-phalanx-distal',
    tip: 'index-finger-tip',
    tipPadLocal: [0, -0.0062, -0.0175],
    nailLocal: [-0.0001, 0.00405, -0.0138],
    proxRadius: 0.0082,
    interRadius: 0.0070,
    distalRadius: 0.0060,
  },
  middle: {
    metacarpal: 'middle-finger-metacarpal',
    proximal: 'middle-finger-phalanx-proximal',
    intermediate: 'middle-finger-phalanx-intermediate',
    distal: 'middle-finger-phalanx-distal',
    tip: 'middle-finger-tip',
    tipPadLocal: [0, -0.0066, -0.0185],
    nailLocal: [0.0003, 0.00420, -0.0148],
    proxRadius: 0.0084,
    interRadius: 0.0072,
    distalRadius: 0.0062,
  },
  ring: {
    metacarpal: 'ring-finger-metacarpal',
    proximal: 'ring-finger-phalanx-proximal',
    intermediate: 'ring-finger-phalanx-intermediate',
    distal: 'ring-finger-phalanx-distal',
    tip: 'ring-finger-tip',
    tipPadLocal: [0, -0.0064, -0.0175],
    nailLocal: [0.0001, 0.00462, -0.0142],
    proxRadius: 0.0078,
    interRadius: 0.0066,
    distalRadius: 0.0058,
  },
  pinky: {
    metacarpal: 'pinky-finger-metacarpal',
    proximal: 'pinky-finger-phalanx-proximal',
    intermediate: 'pinky-finger-phalanx-intermediate',
    distal: 'pinky-finger-phalanx-distal',
    tip: 'pinky-finger-tip',
    tipPadLocal: [0, -0.0055, -0.0155],
    nailLocal: [-0.0001, 0.00405, -0.0124],
    proxRadius: 0.0070,
    interRadius: 0.0060,
    distalRadius: 0.0052,
  },
};

const THUMB_NAIL_LOCAL: readonly [number, number, number] = [0.0002, 0.00388, -0.0160];
const THUMB_PAD_LOCAL: readonly [number, number, number] = [0, -0.0072, -0.0155];
const THUMB_GROOVE_LOCAL: readonly [number, number, number] = [-0.002, -0.002, -0.012];
const INDEX_GROOVE_LOCAL: readonly [number, number, number] = [0.0085, 0.001, -0.016];
const PALM_HEEL_ULNAR_LOCAL: readonly [number, number, number] = [-0.014, -0.030, -0.026];
const PALM_HEEL_BASE_LOCAL: readonly [number, number, number] = [0.020, -0.032, -0.030];
const THENAR_PAD_LOCAL: readonly [number, number, number] = [0.0, -0.028, -0.018];

const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpQ = new THREE.Quaternion();
const _tmpX = new THREE.Vector3();
const _tmpY = new THREE.Vector3();
const _tmpZ = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();
const _tmpA = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpC = new THREE.Vector3();
const _tmpD = new THREE.Vector3();

function deltaToQuat(flex: number, splay: number, roll: number, out: THREE.Quaternion): THREE.Quaternion {
  _tmpEuler.set(flex, splay, roll, 'YXZ');
  return out.setFromEuler(_tmpEuler);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function defaultLocalSurfaceY(input: HandSolveInput): LocalSurfaceHeightFn {
  if (input.localSurfaceY) return input.localSurfaceY;
  if (input.posture === 'rail-side' && Number.isFinite(input.sideRailDist)) {
    const wall = Math.max(0.022, input.sideRailDist);
    const side = input.railSide;
    return (_lx: number, lz: number): number => {
      const penetration = side === -1 ? -lz - wall : side === 1 ? lz - wall : -1;
      if (penetration <= -0.020) return 0;
      const ramp = smoothstep(-0.020, 0.036, penetration);
      return SIDE_RAIL_LEDGE_H * ramp;
    };
  }
  return () => 0;
}

function createZeroPoseBuffers(): {
  positions: Record<HandJointName, THREE.Vector3>;
  quaternions: Record<HandJointName, THREE.Quaternion>;
} {
  const positions = {} as Record<HandJointName, THREE.Vector3>;
  const quaternions = {} as Record<HandJointName, THREE.Quaternion>;
  for (const name of HAND_JOINT_NAMES) {
    positions[name] = new THREE.Vector3();
    quaternions[name] = new THREE.Quaternion();
  }
  return { positions, quaternions };
}

function propagateStep(
  rig: HandRestRig,
  parentPos: THREE.Vector3,
  parentQuat: THREE.Quaternion,
  name: HandJointName,
  flex: number,
  splay: number,
  roll: number,
  outPos: Record<HandJointName, THREE.Vector3>,
  outQuat: Record<HandJointName, THREE.Quaternion>,
): void {
  const pos = outPos[name];
  const quat = outQuat[name];
  pos.copy(rig.localOffsets[name]).applyQuaternion(parentQuat).add(parentPos);
  deltaToQuat(flex, splay, roll, _tmpQ);
  quat.copy(parentQuat).multiply(rig.localQuats[name]).multiply(_tmpQ).normalize();
}

function evaluateWristFK(
  dof: AnatomicalHandDOF,
  outPos: Record<HandJointName, THREE.Vector3>,
  outQuat: Record<HandJointName, THREE.Quaternion>,
): void {
  outPos['wrist'].set(dof.wristPos[0], dof.wristPos[1], dof.wristPos[2]);
  deltaToQuat(dof.wristPitch, dof.wristYaw, dof.wristRoll, _tmpQ);
  outQuat['wrist'].copy(WRIST_BASE_QUAT).multiply(_tmpQ).normalize();
}

function evaluateThumbFK(
  rig: HandRestRig,
  dof: AnatomicalHandDOF,
  outPos: Record<HandJointName, THREE.Vector3>,
  outQuat: Record<HandJointName, THREE.Quaternion>,
): void {
  const th = dof.thumb;
  const cmcPron = -0.32 * th.cmcFlex + th.cmcPronTrim;
  propagateStep(rig, outPos['wrist'], outQuat['wrist'], 'thumb-metacarpal', th.cmcFlex, th.cmcAbd, cmcPron, outPos, outQuat);
  propagateStep(rig, outPos['thumb-metacarpal'], outQuat['thumb-metacarpal'], 'thumb-phalanx-proximal', th.mcpFlex, th.mcpAbd, 0, outPos, outQuat);
  propagateStep(rig, outPos['thumb-phalanx-proximal'], outQuat['thumb-phalanx-proximal'], 'thumb-phalanx-distal', th.ipFlex, 0, 0, outPos, outQuat);
  propagateStep(rig, outPos['thumb-phalanx-distal'], outQuat['thumb-phalanx-distal'], 'thumb-tip', 0, 0, 0, outPos, outQuat);
}

function evaluateFingerFK(
  rig: HandRestRig,
  dof: AnatomicalHandDOF,
  fingerId: NonThumbFingerId,
  outPos: Record<HandJointName, THREE.Vector3>,
  outQuat: Record<HandJointName, THREE.Quaternion>,
): void {
  const chain = FINGER_CHAINS[fingerId];
  const f = dof.fingers[fingerId];
  const effSplay = effectiveMcpSplay(f.mcpFlex, f.mcpSplay);
  const dipFlex = coupledDipFlex(f.pipFlex, f.dipOffset);
  propagateStep(rig, outPos['wrist'], outQuat['wrist'], chain.metacarpal, f.archFlex, 0, f.archFlex * 0.25, outPos, outQuat);
  propagateStep(rig, outPos[chain.metacarpal], outQuat[chain.metacarpal], chain.proximal, f.mcpFlex, effSplay, 0, outPos, outQuat);
  propagateStep(rig, outPos[chain.proximal], outQuat[chain.proximal], chain.intermediate, f.pipFlex, 0, 0, outPos, outQuat);
  propagateStep(rig, outPos[chain.intermediate], outQuat[chain.intermediate], chain.distal, dipFlex, 0, 0, outPos, outQuat);
  propagateStep(rig, outPos[chain.distal], outQuat[chain.distal], chain.tip, 0, 0, 0, outPos, outQuat);
}

function evaluateFullFK(
  rig: HandRestRig,
  dof: AnatomicalHandDOF,
  outPos: Record<HandJointName, THREE.Vector3>,
  outQuat: Record<HandJointName, THREE.Quaternion>,
): void {
  evaluateWristFK(dof, outPos, outQuat);
  evaluateThumbFK(rig, dof, outPos, outQuat);
  for (const id of NON_THUMB_FINGERS) {
    evaluateFingerFK(rig, dof, id, outPos, outQuat);
  }
}

function transformLocalPoint(
  origin: THREE.Vector3,
  quat: THREE.Quaternion,
  localOffset: readonly [number, number, number],
  out: THREE.Vector3,
): THREE.Vector3 {
  return out
    .set(localOffset[0], localOffset[1], localOffset[2])
    .applyQuaternion(quat)
    .add(origin);
}

function segToShaftAxisDist(a: THREE.Vector3, b: THREE.Vector3, shaftCenterY: number): number {
  const ay = a.y - shaftCenterY;
  const az = a.z;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const lenSq = dy * dy + dz * dz;
  const t = lenSq > 1e-10 ? clamp(-(ay * dy + az * dz) / lenSq, 0, 1) : 0;
  return Math.hypot(ay + dy * t, az + dz * t);
}

function segmentToSegmentDist(a0: THREE.Vector3, a1: THREE.Vector3, b0: THREE.Vector3, b1: THREE.Vector3): number {
  const ux = a1.x - a0.x;
  const uy = a1.y - a0.y;
  const uz = a1.z - a0.z;
  const vx = b1.x - b0.x;
  const vy = b1.y - b0.y;
  const vz = b1.z - b0.z;
  const wx = a0.x - b0.x;
  const wy = a0.y - b0.y;
  const wz = a0.z - b0.z;
  const a = ux * ux + uy * uy + uz * uz;
  const b = ux * vx + uy * vy + uz * vz;
  const c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz;
  const e = vx * wx + vy * wy + vz * wz;
  const D = a * c - b * b;

  let sN: number;
  let sD = D;
  let tN: number;
  let tD = D;

  if (D < 1e-10) {
    sN = 0;
    sD = 1;
    tN = e;
    tD = c;
  } else {
    sN = b * e - c * d;
    tN = a * e - b * d;
    if (sN < 0) {
      sN = 0;
      tN = e;
      tD = c;
    } else if (sN > sD) {
      sN = sD;
      tN = e + b;
      tD = c;
    }
  }

  if (tN < 0) {
    tN = 0;
    if (-d < 0) sN = 0;
    else if (-d > a) sN = sD;
    else {
      sN = -d;
      sD = a;
    }
  } else if (tN > tD) {
    tN = tD;
    if (-d + b < 0) sN = 0;
    else if (-d + b > a) sN = sD;
    else {
      sN = -d + b;
      sD = a;
    }
  }

  const sc = Math.abs(sN) < 1e-10 ? 0 : sN / sD;
  const tc = Math.abs(tN) < 1e-10 ? 0 : tN / tD;
  const dx = wx + sc * ux - tc * vx;
  const dy = wy + sc * uy - tc * vy;
  const dz = wz + sc * uz - tc * vz;
  return Math.hypot(dx, dy, dz);
}

const _lmM = new Float64Array(16 * 16);
const _lmRhs = new Float64Array(16);

function solveLinearSPD(A: Float64Array, b: Float64Array, n: number, out: Float64Array): boolean {
  const M = _lmM;
  const rhs = _lmRhs;
  for (let i = 0; i < n * n; i++) M[i] = A[i];
  for (let i = 0; i < n; i++) rhs[i] = b[i];

  for (let i = 0; i < n; i++) {
    let pivot = i;
    let maxVal = Math.abs(M[i * n + i]);
    for (let r = i + 1; r < n; r++) {
      const v = Math.abs(M[r * n + i]);
      if (v > maxVal) {
        maxVal = v;
        pivot = r;
      }
    }
    if (maxVal < 1e-12) return false;
    if (pivot !== i) {
      for (let c = i; c < n; c++) {
        const tmp = M[i * n + c];
        M[i * n + c] = M[pivot * n + c];
        M[pivot * n + c] = tmp;
      }
      const tr = rhs[i];
      rhs[i] = rhs[pivot];
      rhs[pivot] = tr;
    }

    const diag = M[i * n + i];
    for (let r = i + 1; r < n; r++) {
      const factor = M[r * n + i] / diag;
      if (Math.abs(factor) < 1e-14) continue;
      for (let c = i + 1; c < n; c++) {
        M[r * n + c] -= factor * M[i * n + c];
      }
      rhs[r] -= factor * rhs[i];
    }
  }

  for (let i = n - 1; i >= 0; i--) {
    let sum = rhs[i];
    for (let c = i + 1; c < n; c++) {
      sum -= M[i * n + c] * out[c];
    }
    out[i] = sum / M[i * n + i];
    if (!Number.isFinite(out[i])) return false;
  }
  return true;
}

const _lmR0 = new Float64Array(48);
const _lmR1 = new Float64Array(48);
const _lmQTry = new Float64Array(16);
const _lmJ = new Float64Array(48 * 16);
const _lmH = new Float64Array(16 * 16);
const _lmG = new Float64Array(16);
const _lmStep = new Float64Array(16);

function runProjectedLM(
  q: Float64Array,
  lo: Float64Array,
  hi: Float64Array,
  evalResiduals: (vars: Float64Array, out: Float64Array, dirtyCol: number) => number,
  restoreCol: (vars: Float64Array, col: number) => void,
  groupLastCols: readonly number[],
  iterations: number,
  eps: number,
  initialLambda = 1e-2,
): void {
  const n = q.length;
  const r0 = _lmR0;
  const r1 = _lmR1;
  const qTry = _lmQTry;
  const J = _lmJ;
  const H = _lmH;
  const g = _lmG;
  const step = _lmStep;

  let lambda = initialLambda;
  let m = evalResiduals(q, r0, -1);
  let cost = 0;
  for (let k = 0; k < m; k++) cost += r0[k] * r0[k];

  for (let iter = 0; iter < iterations; iter++) {
    if (cost < 1e-8) break;

    let grpIdx = 0;
    for (let j = 0; j < n; j++) {
      const orig = q[j];
      const delta = orig + eps <= hi[j] ? eps : -eps;
      q[j] = clamp(orig + delta, lo[j], hi[j]);
      const actual = q[j] - orig;
      if (Math.abs(actual) < 1e-9) {
        for (let k = 0; k < m; k++) J[k * n + j] = 0;
      } else {
        evalResiduals(q, r1, j);
        const inv = 1 / actual;
        for (let k = 0; k < m; k++) {
          J[k * n + j] = (r1[k] - r0[k]) * inv;
        }
      }
      q[j] = orig;
      if (grpIdx < groupLastCols.length && j === groupLastCols[grpIdx]) {
        restoreCol(q, j);
        grpIdx++;
      }
    }

    for (let i = 0; i < n * n; i++) H[i] = 0;
    for (let i = 0; i < n; i++) g[i] = 0;
    for (let k = 0; k < m; k++) {
      const rk = r0[k];
      const row = k * n;
      for (let i = 0; i < n; i++) {
        const ji = J[row + i];
        if (ji === 0) continue;
        g[i] -= ji * rk;
        for (let j = i; j < n; j++) {
          H[i * n + j] += ji * J[row + j];
        }
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) {
        H[i * n + j] = H[j * n + i];
      }
      H[i * n + i] += lambda * (1 + H[i * n + i]);
    }

    if (!solveLinearSPD(H, g, n, step)) {
      lambda *= 10;
      continue;
    }

    let accepted = false;
    let bestGain = 0;
    for (const alpha of [1.0, 0.5, 0.25]) {
      for (let i = 0; i < n; i++) {
        qTry[i] = clamp(q[i] + step[i] * alpha, lo[i], hi[i]);
      }
      const mTry = evalResiduals(qTry, r1, -1);
      let nextCost = 0;
      for (let k = 0; k < mTry; k++) nextCost += r1[k] * r1[k];
      if (nextCost < cost) {
        bestGain = (cost - nextCost) / Math.max(cost, 1e-9);
        for (let i = 0; i < n; i++) q[i] = qTry[i];
        for (let k = 0; k < mTry; k++) r0[k] = r1[k];
        m = mTry;
        cost = nextCost;
        lambda = Math.max(1e-5, lambda * 0.45);
        accepted = true;
        break;
      }
    }
    if (!accepted) {
      restoreCol(q, -1);
      lambda = Math.min(1e4, lambda * 6);
    } else if (bestGain < 1.5e-3 && iter >= 2) {
      break;
    }
  }
}

function solveBridgeCoreIK(
  rig: HandRestRig,
  dof: AnatomicalHandDOF,
  prior: AnatomicalHandDOF,
  postureKey: HandPostureKey,
  archHeight: number,
  shaftRadius: number,
  isLoop: boolean,
  groundPalmHeel: boolean,
  palmLiftY: number,
  rightWallDist: number,
  surfaceY: LocalSurfaceHeightFn,
  posBuf: Record<HandJointName, THREE.Vector3>,
  quatBuf: Record<HandJointName, THREE.Quaternion>,
): void {
  const n = 16;
  const q = new Float64Array(n);
  const qPrior = new Float64Array(n);
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);

  const pack = (src: AnatomicalHandDOF, dst: Float64Array): void => {
    dst[0] = src.wristPos[0];
    dst[1] = src.wristPos[1];
    dst[2] = src.wristPos[2];
    dst[3] = src.wristPitch;
    dst[4] = src.wristYaw;
    dst[5] = src.wristRoll;
    dst[6] = src.thumb.cmcFlex;
    dst[7] = src.thumb.cmcAbd;
    dst[8] = src.thumb.cmcPronTrim;
    dst[9] = src.thumb.mcpFlex;
    dst[10] = src.thumb.mcpAbd;
    dst[11] = src.thumb.ipFlex;
    dst[12] = src.fingers.index.mcpFlex;
    dst[13] = src.fingers.index.mcpSplay;
    dst[14] = src.fingers.index.pipFlex;
    dst[15] = src.fingers.index.dipOffset;
  };

  const unpack = (src: Float64Array, dst: AnatomicalHandDOF): void => {
    dst.wristPos[0] = src[0];
    dst.wristPos[1] = src[1];
    dst.wristPos[2] = src[2];
    dst.wristPitch = src[3];
    dst.wristYaw = src[4];
    dst.wristRoll = src[5];
    dst.thumb.cmcFlex = src[6];
    dst.thumb.cmcAbd = src[7];
    dst.thumb.cmcPronTrim = src[8];
    dst.thumb.mcpFlex = src[9];
    dst.thumb.mcpAbd = src[10];
    dst.thumb.ipFlex = src[11];
    dst.fingers.index.mcpFlex = src[12];
    dst.fingers.index.mcpSplay = src[13];
    dst.fingers.index.pipFlex = src[14];
    dst.fingers.index.dipOffset = src[15];
  };

  pack(dof, q);
  pack(prior, qPrior);

  lo[0] = prior.wristPos[0] - 0.028; hi[0] = prior.wristPos[0] + 0.028;
  lo[1] = Math.max(0.027, prior.wristPos[1] - 0.026); hi[1] = prior.wristPos[1] + 0.036;
  lo[2] = prior.wristPos[2] - 0.028; hi[2] = prior.wristPos[2] + 0.024;
  lo[3] = HAND_ROM_LIMITS.wristPitch[0]; hi[3] = HAND_ROM_LIMITS.wristPitch[1];
  lo[4] = HAND_ROM_LIMITS.wristYaw[0]; hi[4] = HAND_ROM_LIMITS.wristYaw[1];
  lo[5] = isLoop ? 0.08 : HAND_ROM_LIMITS.wristRoll[0];
  hi[5] = isLoop ? 0.36 : 0.34;
  lo[6] = HAND_ROM_LIMITS.thumb.cmcFlex[0]; hi[6] = HAND_ROM_LIMITS.thumb.cmcFlex[1];
  lo[7] = HAND_ROM_LIMITS.thumb.cmcAbd[0]; hi[7] = HAND_ROM_LIMITS.thumb.cmcAbd[1];
  lo[8] = HAND_ROM_LIMITS.thumb.cmcPronTrim[0]; hi[8] = HAND_ROM_LIMITS.thumb.cmcPronTrim[1];
  lo[9] = HAND_ROM_LIMITS.thumb.mcpFlex[0]; hi[9] = HAND_ROM_LIMITS.thumb.mcpFlex[1];
  lo[10] = HAND_ROM_LIMITS.thumb.mcpAbd[0]; hi[10] = HAND_ROM_LIMITS.thumb.mcpAbd[1];
  lo[11] = HAND_ROM_LIMITS.thumb.ipFlex[0]; hi[11] = HAND_ROM_LIMITS.thumb.ipFlex[1];
  lo[12] = HAND_ROM_LIMITS.finger.mcpFlex[0]; hi[12] = HAND_ROM_LIMITS.finger.mcpFlex[1];
  lo[13] = HAND_ROM_LIMITS.finger.mcpSplay[0]; hi[13] = HAND_ROM_LIMITS.finger.mcpSplay[1];
  lo[14] = HAND_ROM_LIMITS.finger.pipFlex[0]; hi[14] = HAND_ROM_LIMITS.finger.pipFlex[1];
  lo[15] = HAND_ROM_LIMITS.finger.dipOffset[0]; hi[15] = HAND_ROM_LIMITS.finger.dipOffset[1];

  const shaftCenterY = archHeight + shaftRadius;
  const idxChain = FINGER_CHAINS.index;
  const idxR = idxChain.proxRadius;
  const thR = 0.0114;
  const priorWeights = [
    10, 6, 8,
    0.55, 0.55, 0.65,
    0.22, 0.16, 0.45, 0.28, 0.90, 0.30,
    0.26, 0.45, 0.18, 0.80,
  ];
  const rightRailLimitZ = Number.isFinite(rightWallDist) ? rightWallDist - 0.008 : Infinity;

  const evalResiduals = (vars: Float64Array, out: Float64Array, dirtyCol: number): number => {
    unpack(vars, dof);
    if (dirtyCol < 0 || dirtyCol < 6) {
      evaluateWristFK(dof, posBuf, quatBuf);
      evaluateThumbFK(rig, dof, posBuf, quatBuf);
      evaluateFingerFK(rig, dof, 'index', posBuf, quatBuf);
    } else if (dirtyCol < 12) {
      evaluateThumbFK(rig, dof, posBuf, quatBuf);
    } else {
      evaluateFingerFK(rig, dof, 'index', posBuf, quatBuf);
    }

    let k = 0;

    for (let i = 0; i < n; i++) {
      out[k++] = (vars[i] - qPrior[i]) * priorWeights[i];
    }

    const heelUlnar = transformLocalPoint(posBuf['wrist'], quatBuf['wrist'], PALM_HEEL_ULNAR_LOCAL, _tmpA);
    const heelUlnarFloor = surfaceY(heelUlnar.x, heelUlnar.z);
    if (heelUlnar.y < heelUlnarFloor) {
      out[k++] = (heelUlnarFloor - heelUlnar.y) * 95;
    } else if (groundPalmHeel && archHeight < 0.044) {
      const targetClear = Math.max(0.0005, (archHeight - 0.022) * 0.42) + palmLiftY;
      out[k++] = (heelUlnar.y - (heelUlnarFloor + targetClear)) * (palmLiftY > 0.002 ? 42 : 18);
    } else {
      out[k++] = 0;
    }

    const heelBase = transformLocalPoint(posBuf['wrist'], quatBuf['wrist'], PALM_HEEL_BASE_LOCAL, _tmpB);
    const heelBaseFloor = surfaceY(heelBase.x, heelBase.z);
    out[k++] = heelBase.y < heelBaseFloor ? (heelBaseFloor - heelBase.y) * 95 : 0;

    const thenarPad = transformLocalPoint(posBuf['thumb-metacarpal'], quatBuf['thumb-metacarpal'], THENAR_PAD_LOCAL, _tmpC);
    const thenarFloor = surfaceY(thenarPad.x, thenarPad.z);
    out[k++] = thenarPad.y < thenarFloor ? (thenarFloor - thenarPad.y) * 95 : 0;

    const wristPos = posBuf['wrist'];
    const thMeta = posBuf['thumb-metacarpal'];
    const idxMeta = posBuf['index-finger-metacarpal'];
    const idxProx = posBuf['index-finger-phalanx-proximal'];
    const idxInt = posBuf['index-finger-phalanx-intermediate'];
    const idxDist = posBuf['index-finger-phalanx-distal'];
    const idxTip = posBuf['index-finger-tip'];
    const thProx = posBuf['thumb-phalanx-proximal'];
    const thDist = posBuf['thumb-phalanx-distal'];
    const thTip = posBuf['thumb-tip'];

    const dWristShaft = segToShaftAxisDist(wristPos, idxMeta, shaftCenterY);
    const minWristShaft = shaftRadius + 0.022;
    out[k++] = dWristShaft < minWristShaft ? (minWristShaft - dWristShaft) * 165 : 0;

    const dIdxMetaShaft = segToShaftAxisDist(idxMeta, idxProx, shaftCenterY);
    const minIdxMetaShaft = shaftRadius + (isLoop ? 0.0170 : 0.0190);
    out[k++] = dIdxMetaShaft < minIdxMetaShaft ? (minIdxMetaShaft - dIdxMetaShaft) * 185 : 0;

    const dThMetaShaft = segToShaftAxisDist(thMeta, thProx, shaftCenterY);
    const minThMetaShaft = shaftRadius + (isLoop ? 0.0185 : 0.0180);
    out[k++] = dThMetaShaft < minThMetaShaft ? (minThMetaShaft - dThMetaShaft) * 210 : 0;

    const idxPad = transformLocalPoint(idxDist, quatBuf['index-finger-phalanx-distal'], idxChain.tipPadLocal, _tmpA);
    const thPad = transformLocalPoint(thDist, quatBuf['thumb-phalanx-distal'], THUMB_PAD_LOCAL, _tmpB);
    const idxFloor = surfaceY(idxPad.x, idxPad.z);
    const thFloor = surfaceY(thPad.x, thPad.z);

    if (isLoop) {
      out[k++] = (idxPad.x - thPad.x) * 195;
      out[k++] = (idxPad.y - thPad.y) * 195;
      out[k++] = (idxPad.z - thPad.z) * 195;

      const desiredArchY = shaftCenterY + shaftRadius + idxChain.interRadius + 0.0055;
      out[k++] = idxInt.y < desiredArchY ? (desiredArchY - idxInt.y) * 150 : (idxInt.y - desiredArchY) * 14;
      out[k++] = (idxInt.z - 0.002) * 52;
      out[k++] = idxInt.x * 18;

      const dIdxProxShaft = segToShaftAxisDist(idxProx, idxInt, shaftCenterY);
      const minProxClear = shaftRadius + idxR + 0.0018;
      out[k++] = dIdxProxShaft < minProxClear ? (minProxClear - dIdxProxShaft) * 185 : 0;

      const dIdxIntShaft = segToShaftAxisDist(idxInt, idxDist, shaftCenterY);
      const minIntClear = shaftRadius + idxChain.interRadius + 0.0018;
      out[k++] = dIdxIntShaft < minIntClear ? (minIntClear - dIdxIntShaft) * 185 : 0;

      const dIdxDistShaft = segToShaftAxisDist(idxDist, idxTip, shaftCenterY);
      const minDistClear = shaftRadius + idxChain.distalRadius + 0.0018;
      out[k++] = dIdxDistShaft < minDistClear ? (minDistClear - dIdxDistShaft) * 185 : 0;

      const dThShaft = segToShaftAxisDist(thProx, thTip, shaftCenterY);
      const minThClear = shaftRadius + thR + 0.0032;
      out[k++] = dThShaft < minThClear ? (minThClear - dThShaft) * 220 : (dThShaft - (minThClear + 0.0025)) * 16;

      const maxThProxY = Math.max(0.011, shaftCenterY - shaftRadius - 0.011);
      out[k++] = thProx.y > maxThProxY ? (thProx.y - maxThProxY) * 175 : 0;

      const targetThY = Math.max(thFloor + 0.018, archHeight + 0.0022);
      out[k++] = (thDist.y - targetThY) * 76;
      const targetThZ = shaftRadius + 0.0142;
      out[k++] = (thDist.z - targetThZ) * 78;
      out[k++] = idxTip.z < shaftRadius + 0.0025 ? (shaftRadius + 0.0025 - idxTip.z) * 150 : 0;
      out[k++] = thPad.y < thFloor + 0.008 ? (thFloor + 0.008 - thPad.y) * 115 : 0;
      out[k++] = thDist.x * 16;
      out[k++] = idxTip.y < archHeight + 0.0014 ? (archHeight + 0.0014 - idxTip.y) * 135 : 0;
    } else {
      const idxContactY = Math.min(idxPad.y, idxTip.y - 0.0038);
      const idxPadWeight = postureKey === 'elevated' ? 165 : 125;
      out[k++] = (idxContactY - (idxFloor + 0.0005)) * idxPadWeight;

      const idxGroove = transformLocalPoint(idxProx, quatBuf['index-finger-phalanx-proximal'], INDEX_GROOVE_LOCAL, _tmpC);
      const targetIdxZ = -(shaftRadius + (postureKey === 'rail-side-left' ? 0.0032 : 0.0022));
      const targetIdxY = archHeight + shaftRadius * (postureKey === 'elevated' ? -0.10 : 0.15);
      out[k++] = (idxGroove.z - targetIdxZ) * 88;
      out[k++] = (idxGroove.y - targetIdxY) * (postureKey === 'elevated' ? 38 : 52);
      out[k++] = idxGroove.x * 24;

      const thGroove = transformLocalPoint(thDist, quatBuf['thumb-phalanx-distal'], THUMB_GROOVE_LOCAL, _tmpD);
      const desiredThZ = Math.min(shaftRadius + thR + 0.0010, rightRailLimitZ - 0.006);
      const desiredThY = Math.max(thFloor + 0.009, archHeight + shaftRadius * 0.25);
      out[k++] = (thGroove.z - desiredThZ) * 86;
      out[k++] = (thGroove.y - desiredThY) * 76;
      out[k++] = (thGroove.x - 0.002) * 32;

      const dIdxShaft = Math.min(
        segToShaftAxisDist(idxProx, idxInt, shaftCenterY) - (shaftRadius + idxR + 0.0014),
        segToShaftAxisDist(idxInt, idxDist, shaftCenterY) - (shaftRadius + idxChain.interRadius + 0.0014),
      );
      out[k++] = dIdxShaft < 0 ? -dIdxShaft * 180 : 0;

      const dThShaft = segToShaftAxisDist(thProx, thTip, shaftCenterY) - (shaftRadius + thR + 0.0010);
      out[k++] = dThShaft < 0 ? -dThShaft * 185 : 0;

      out[k++] = thPad.y < thFloor + 0.005 ? (thFloor + 0.005 - thPad.y) * 110 : 0;
      out[k++] = thTip.y < thFloor + 0.006 ? (thFloor + 0.006 - thTip.y) * 110 : 0;

      const thExcessZ = thTip.z - (shaftRadius + 0.022);
      out[k++] = thExcessZ > 0 ? thExcessZ * 55 : 0;

      const idxInterFloor = surfaceY(idxInt.x, idxInt.z) + idxChain.interRadius + 0.002;
      out[k++] = idxInt.y < idxInterFloor ? (idxInterFloor - idxInt.y) * 95 : 0;

      const thIdxDist = segmentToSegmentDist(thProx, thTip, idxProx, idxInt) - (thR + idxR - 0.0015);
      out[k++] = thIdxDist < 0 ? -thIdxDist * 90 : 0;

      if (postureKey === 'rail-side-right' && Number.isFinite(rightRailLimitZ)) {
        out[k++] = thTip.z > rightRailLimitZ ? (thTip.z - rightRailLimitZ) * 130 : 0;
      } else {
        out[k++] = 0;
      }
      out[k++] = idxTip.z > -shaftRadius - 0.006 ? (idxTip.z - (-shaftRadius - 0.006)) * 85 : 0;
    }

    return k;
  };

  const restoreCoreCol = (vars: Float64Array, col: number): void => {
    unpack(vars, dof);
    if (col < 0 || col < 6) {
      evaluateWristFK(dof, posBuf, quatBuf);
      evaluateThumbFK(rig, dof, posBuf, quatBuf);
      evaluateFingerFK(rig, dof, 'index', posBuf, quatBuf);
    } else if (col < 12) {
      evaluateThumbFK(rig, dof, posBuf, quatBuf);
    } else {
      evaluateFingerFK(rig, dof, 'index', posBuf, quatBuf);
    }
  };

  runProjectedLM(q, lo, hi, evalResiduals, restoreCoreCol, [5, 11, 15], isLoop ? 11 : 9, 2e-4, 1.5e-2);
  unpack(q, dof);
  clampAnatomicalDOF(dof);
  evaluateWristFK(dof, posBuf, quatBuf);
  evaluateThumbFK(rig, dof, posBuf, quatBuf);
  evaluateFingerFK(rig, dof, 'index', posBuf, quatBuf);
}

function solveTripodFingersIK(
  rig: HandRestRig,
  dof: AnatomicalHandDOF,
  prior: AnatomicalHandDOF,
  archHeight: number,
  shaftRadius: number,
  isLoop: boolean,
  surfaceY: LocalSurfaceHeightFn,
  posBuf: Record<HandJointName, THREE.Vector3>,
  quatBuf: Record<HandJointName, THREE.Quaternion>,
): void {
  const n = 14;
  const q = new Float64Array(n);
  const qPrior = new Float64Array(n);
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);

  const pack = (src: AnatomicalHandDOF, dst: Float64Array): void => {
    dst[0] = src.fingers.middle.mcpFlex;
    dst[1] = src.fingers.middle.mcpSplay;
    dst[2] = src.fingers.middle.pipFlex;
    dst[3] = src.fingers.middle.dipOffset;
    dst[4] = src.fingers.ring.archFlex;
    dst[5] = src.fingers.ring.mcpFlex;
    dst[6] = src.fingers.ring.mcpSplay;
    dst[7] = src.fingers.ring.pipFlex;
    dst[8] = src.fingers.ring.dipOffset;
    dst[9] = src.fingers.pinky.archFlex;
    dst[10] = src.fingers.pinky.mcpFlex;
    dst[11] = src.fingers.pinky.mcpSplay;
    dst[12] = src.fingers.pinky.pipFlex;
    dst[13] = src.fingers.pinky.dipOffset;
  };

  const unpack = (src: Float64Array, dst: AnatomicalHandDOF): void => {
    dst.fingers.middle.mcpFlex = src[0];
    dst.fingers.middle.mcpSplay = src[1];
    dst.fingers.middle.pipFlex = src[2];
    dst.fingers.middle.dipOffset = src[3];
    dst.fingers.ring.archFlex = src[4];
    dst.fingers.ring.mcpFlex = src[5];
    dst.fingers.ring.mcpSplay = src[6];
    dst.fingers.ring.pipFlex = src[7];
    dst.fingers.ring.dipOffset = src[8];
    dst.fingers.pinky.archFlex = src[9];
    dst.fingers.pinky.mcpFlex = src[10];
    dst.fingers.pinky.mcpSplay = src[11];
    dst.fingers.pinky.pipFlex = src[12];
    dst.fingers.pinky.dipOffset = src[13];
  };

  pack(dof, q);
  pack(prior, qPrior);

  const fLim = HAND_ROM_LIMITS.finger;
  const maxDownFlex = isLoop ? fLim.mcpFlex[0] : -1.16;
  const mcpFlexBounds: readonly [number, number] = [maxDownFlex, fLim.mcpFlex[1]];
  const pinkyFlexBounds: readonly [number, number] = [isLoop ? fLim.mcpFlex[0] : -0.96, fLim.mcpFlex[1]];
  const bounds: readonly (readonly [number, number])[] = [
    mcpFlexBounds, fLim.mcpSplay, fLim.pipFlex, fLim.dipOffset,
    fLim.archFlex.ring, mcpFlexBounds, fLim.mcpSplay, fLim.pipFlex, fLim.dipOffset,
    fLim.archFlex.pinky, pinkyFlexBounds, fLim.mcpSplay, fLim.pipFlex, fLim.dipOffset,
  ];
  for (let i = 0; i < n; i++) {
    lo[i] = bounds[i][0];
    hi[i] = bounds[i][1];
  }

  const priorWeights = [
    0.35, 0.70, 0.22, 0.85,
    0.90, 0.35, 0.70, 0.22, 0.85,
    0.90, 0.35, 0.70, 0.22, 0.85,
  ];

  const shaftCenterY = archHeight + shaftRadius;
  const tripodFingers: readonly ('middle' | 'ring' | 'pinky')[] = ['middle', 'ring', 'pinky'];
  const idxProx = posBuf['index-finger-phalanx-proximal'];
  const idxInt = posBuf['index-finger-phalanx-intermediate'];
  const idxDist = posBuf['index-finger-phalanx-distal'];
  const idxTip = posBuf['index-finger-tip'];

  const evalResiduals = (vars: Float64Array, out: Float64Array, dirtyCol: number): number => {
    unpack(vars, dof);
    if (dirtyCol < 0) {
      evaluateFingerFK(rig, dof, 'middle', posBuf, quatBuf);
      evaluateFingerFK(rig, dof, 'ring', posBuf, quatBuf);
      evaluateFingerFK(rig, dof, 'pinky', posBuf, quatBuf);
    } else if (dirtyCol < 4) {
      evaluateFingerFK(rig, dof, 'middle', posBuf, quatBuf);
    } else if (dirtyCol < 9) {
      evaluateFingerFK(rig, dof, 'ring', posBuf, quatBuf);
    } else {
      evaluateFingerFK(rig, dof, 'pinky', posBuf, quatBuf);
    }

    let k = 0;
    for (let i = 0; i < n; i++) {
      out[k++] = (vars[i] - qPrior[i]) * priorWeights[i];
    }

    for (const id of tripodFingers) {
      const chain = FINGER_CHAINS[id];
      const pProx = posBuf[chain.proximal];
      const pInt = posBuf[chain.intermediate];
      const pDist = posBuf[chain.distal];
      const pTip = posBuf[chain.tip];

      const pad = transformLocalPoint(pDist, quatBuf[chain.distal], chain.tipPadLocal, _tmpA);
      const padFloor = surfaceY(pad.x, pad.z);
      const contactY = Math.min(pad.y, pTip.y - 0.0038);
      out[k++] = (contactY - (padFloor + 0.0005)) * 125;

      const intFloor = surfaceY(pInt.x, pInt.z) + chain.interRadius + 0.002;
      out[k++] = pInt.y < intFloor ? (intFloor - pInt.y) * 95 : 0;

      const dShaft = Math.min(
        segToShaftAxisDist(pProx, pInt, shaftCenterY) - (shaftRadius + chain.proxRadius + 0.002),
        segToShaftAxisDist(pInt, pDist, shaftCenterY) - (shaftRadius + chain.interRadius + 0.002),
        segToShaftAxisDist(pDist, pTip, shaftCenterY) - (shaftRadius + chain.distalRadius + 0.002),
      );
      out[k++] = dShaft < 0 ? -dShaft * 130 : 0;
    }

    const pairs: readonly (readonly [NonThumbFingerId, NonThumbFingerId])[] = [
      ['index', 'middle'],
      ['middle', 'ring'],
      ['ring', 'pinky'],
    ];
    for (const [fA, fB] of pairs) {
      const cA = FINGER_CHAINS[fA];
      const cB = FINGER_CHAINS[fB];
      const aInt = fA === 'index' ? idxInt : posBuf[cA.intermediate];
      const aDist = fA === 'index' ? idxDist : posBuf[cA.distal];
      const aTip = fA === 'index' ? idxTip : posBuf[cA.tip];
      const bInt = posBuf[cB.intermediate];
      const bDist = posBuf[cB.distal];
      const bTip = posBuf[cB.tip];

      const clearInt = segmentToSegmentDist(aInt, aDist, bInt, bDist) - (cA.interRadius + cB.interRadius + 0.0015);
      const clearDist = segmentToSegmentDist(aDist, aTip, bDist, bTip) - (cA.distalRadius + cB.distalRadius + 0.0015);
      const minClear = Math.min(clearInt, clearDist);
      out[k++] = minClear < 0 ? -minClear * 145 : 0;
    }

    if (!isLoop) {
      out[k++] = (dof.fingers.middle.pipFlex - dof.fingers.index.pipFlex) * 0.14;
    } else {
      out[k++] = 0;
    }
    out[k++] = (dof.fingers.ring.pipFlex - dof.fingers.middle.pipFlex) * 0.18;
    out[k++] = (dof.fingers.pinky.pipFlex - dof.fingers.ring.pipFlex) * 0.18;

    void idxProx;
    return k;
  };

  const restoreTripodCol = (vars: Float64Array, col: number): void => {
    unpack(vars, dof);
    if (col < 0) {
      evaluateFingerFK(rig, dof, 'middle', posBuf, quatBuf);
      evaluateFingerFK(rig, dof, 'ring', posBuf, quatBuf);
      evaluateFingerFK(rig, dof, 'pinky', posBuf, quatBuf);
    } else if (col < 4) {
      evaluateFingerFK(rig, dof, 'middle', posBuf, quatBuf);
    } else if (col < 9) {
      evaluateFingerFK(rig, dof, 'ring', posBuf, quatBuf);
    } else {
      evaluateFingerFK(rig, dof, 'pinky', posBuf, quatBuf);
    }
  };

  runProjectedLM(q, lo, hi, evalResiduals, restoreTripodCol, [3, 8, 13], 8, 2e-4, 2e-2);
  unpack(q, dof);
  clampAnatomicalDOF(dof);
  evaluateFingerFK(rig, dof, 'middle', posBuf, quatBuf);
  evaluateFingerFK(rig, dof, 'ring', posBuf, quatBuf);
  evaluateFingerFK(rig, dof, 'pinky', posBuf, quatBuf);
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

function deriveAccessoryAndArmFrames(
  positions: Readonly<Record<HandJointName, THREE.Vector3>>,
  quaternions: Readonly<Record<HandJointName, THREE.Quaternion>>,
  input: HandSolveInput,
  indexLoopsOverCue: boolean,
  isLeftRail: boolean,
): {
  arm: ArmChainPose;
  wristFrame: TransformFrame;
  ringFrame: TransformFrame;
  cigaretteFrame: TransformFrame;
  nailFrames: Record<FingerId, TransformFrame>;
} {
  const wristPos = positions['wrist'];
  const wristQuat = quaternions['wrist'];

  const wristMountPos = new THREE.Vector3(-0.0011, -0.0008, 0.011)
    .applyQuaternion(wristQuat)
    .add(wristPos);

  const arm = solveBentArmIK({
    wrist: wristMountPos,
    posture: input.posture,
    railSide: input.railSide,
    sideRailDist: input.sideRailDist,
    archHeight: clamp(input.archHeight, MIN_ARCH_HEIGHT, MAX_ARCH_HEIGHT),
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
    position: wristMountPos,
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
    thumb: buildNailFrame(positions['thumb-phalanx-distal'], quaternions['thumb-phalanx-distal'], THUMB_NAIL_LOCAL),
    index: buildNailFrame(positions['index-finger-phalanx-distal'], quaternions['index-finger-phalanx-distal'], FINGER_CHAINS.index.nailLocal),
    middle: buildNailFrame(positions['middle-finger-phalanx-distal'], quaternions['middle-finger-phalanx-distal'], FINGER_CHAINS.middle.nailLocal),
    ring: buildNailFrame(positions['ring-finger-phalanx-distal'], quaternions['ring-finger-phalanx-distal'], FINGER_CHAINS.ring.nailLocal),
    pinky: buildNailFrame(positions['pinky-finger-phalanx-distal'], quaternions['pinky-finger-phalanx-distal'], FINGER_CHAINS.pinky.nailLocal),
  };

  return { arm, wristFrame, ringFrame, cigaretteFrame, nailFrames };
}

function computePsdWeights(dof: AnatomicalHandDOF, tension: number): readonly [number, number, number] {
  const avgPip =
    (-dof.fingers.index.pipFlex - dof.fingers.middle.pipFlex - dof.fingers.ring.pipFlex - dof.fingers.pinky.pipFlex)
    * 0.25;
  const pipWeight = clamp((avgPip - 0.28) / 1.05, 0, 1);
  const thumbOppose = clamp((dof.thumb.cmcAbd - 0.15) * 0.8 + Math.max(0, -dof.thumb.cmcFlex) * 0.9, 0, 1);
  const padContact = clamp(0.45 + tension * 0.55, 0, 1);
  return [pipWeight, thumbOppose, padContact];
}

function applyTapAndFloorGuard(
  rig: HandRestRig,
  dof: AnatomicalHandDOF,
  input: HandSolveInput,
  tap: FingerTapSample,
  postureKey: HandPostureKey,
  isLoop: boolean,
  isLeftRail: boolean,
  surfaceY: LocalSurfaceHeightFn,
  positions: Record<HandJointName, THREE.Vector3>,
  quaternions: Record<HandJointName, THREE.Quaternion>,
  forceFK: boolean,
): SolvedHandPose {
  const hasTap = tap.activeAmount > 1e-4 || tap.wristBreathY !== 0 || tap.wristBreathPitch !== 0;
  if (hasTap) {
    dof.wristPos[1] += tap.wristBreathY;
    dof.wristPitch = clamp(
      dof.wristPitch + tap.wristBreathPitch,
      HAND_ROM_LIMITS.wristPitch[0],
      HAND_ROM_LIMITS.wristPitch[1],
    );
    for (const id of NON_THUMB_FINGERS) {
      if (isLoop && id === 'index') continue;
      const tf = tap.fingers[id];
      if (tf.mcpFlex === 0 && tf.pipFlex === 0 && tf.splay === 0) continue;
      const f = dof.fingers[id];
      f.mcpFlex = clamp(f.mcpFlex + tf.mcpFlex, HAND_ROM_LIMITS.finger.mcpFlex[0], HAND_ROM_LIMITS.finger.mcpFlex[1]);
      f.pipFlex = clamp(f.pipFlex + tf.pipFlex, HAND_ROM_LIMITS.finger.pipFlex[0], HAND_ROM_LIMITS.finger.pipFlex[1]);
      f.mcpSplay = effectiveMcpSplay(f.mcpFlex, f.mcpSplay + tf.splay);
    }
    const tt = tap.fingers.thumb;
    if (tt.mcpFlex !== 0 || tt.splay !== 0) {
      dof.thumb.cmcAbd = clamp(dof.thumb.cmcAbd + tt.splay * 0.4, HAND_ROM_LIMITS.thumb.cmcAbd[0], HAND_ROM_LIMITS.thumb.cmcAbd[1]);
      dof.thumb.mcpFlex = clamp(dof.thumb.mcpFlex + tt.mcpFlex * 0.3, HAND_ROM_LIMITS.thumb.mcpFlex[0], HAND_ROM_LIMITS.thumb.mcpFlex[1]);
    }
    clampAnatomicalDOF(dof);
    evaluateFullFK(rig, dof, positions, quaternions);
  } else if (forceFK) {
    evaluateFullFK(rig, dof, positions, quaternions);
  }

  for (const id of NON_THUMB_FINGERS) {
    if (isLoop && id === 'index') continue;
    const chain = FINGER_CHAINS[id];
    const pad = transformLocalPoint(positions[chain.distal], quaternions[chain.distal], chain.tipPadLocal, _tmpA);
    const tipP = positions[chain.tip];
    const fl = surfaceY(pad.x, pad.z);
    const contactY = Math.min(pad.y, tipP.y - 0.0035);
    if (contactY < fl) {
      const deficit = fl - contactY;
      dof.fingers[id].mcpFlex = clamp(
        dof.fingers[id].mcpFlex + clamp(deficit / 0.068, 0, 0.28),
        HAND_ROM_LIMITS.finger.mcpFlex[0],
        HAND_ROM_LIMITS.finger.mcpFlex[1],
      );
      evaluateFingerFK(rig, dof, id, positions, quaternions);
    }
  }

  const tension = clamp(input.tension, 0, 1);
  const derived = deriveAccessoryAndArmFrames(positions, quaternions, input, isLoop, isLeftRail);
  const psdWeights = computePsdWeights(dof, tension);

  return {
    postureKey,
    dof,
    psdWeights,
    positions,
    quaternions,
    ...derived,
  };
}

export function applyTapOverlayToPose(
  rig: HandRestRig,
  basePose: SolvedHandPose,
  input: HandSolveInput,
  tap: FingerTapSample,
): SolvedHandPose {
  const dof = cloneDOF(basePose.dof);
  const postureKey = basePose.postureKey;
  const isLoop = CANONICAL_POSTURES[postureKey].loopIndexOverCue;
  const isLeftRail = postureKey === 'rail-side-left';
  const surfaceY = defaultLocalSurfaceY(input);
  const { positions, quaternions } = createZeroPoseBuffers();
  return applyTapAndFloorGuard(rig, dof, input, tap, postureKey, isLoop, isLeftRail, surfaceY, positions, quaternions, true);
}

export function solveHandSkeleton(
  rig: HandRestRig,
  input: HandSolveInput,
  tap: FingerTapSample = EMPTY_FINGER_TAP_SAMPLE,
): SolvedHandPose {
  const h = clamp(input.archHeight, MIN_ARCH_HEIGHT, MAX_ARCH_HEIGHT);
  const sr = input.shaftRadius;
  const tension = clamp(input.tension, 0, 1);
  const raiseT = (h - MIN_ARCH_HEIGHT) / (MAX_ARCH_HEIGHT - MIN_ARCH_HEIGHT);
  const gesture = input.gesture ?? 'classic-open';
  const accessory = input.accessory ?? 'none';
  const postureKey = resolveHandPostureKey(input.posture, input.railSide, gesture, accessory);
  const canonical = CANONICAL_POSTURES[postureKey];
  const gesturePose = GESTURE_PROFILES[gesture].pose;
  const isFreeHandPosture =
    input.posture === 'open' || input.posture === 'elevated' || input.posture === 'rail-side';
  const applyGesturePose = gesturePose.loopIndexOnOpen ? postureKey === 'closed-loop' : isFreeHandPosture;
  const isLoop = canonical.loopIndexOverCue;
  const surfaceY = defaultLocalSurfaceY(input);
  const isLeftRail = postureKey === 'rail-side-left';
  const isRightRail = postureKey === 'rail-side-right';

  const prior = cloneDOF(canonical.base);
  const archSynergyAmp = raiseT * canonical.archSynergy + (applyGesturePose ? gesturePose.archLiftSynergy : 0);
  const spreadSynergyAmp = canonical.spreadSynergy + (applyGesturePose ? gesturePose.spreadSynergy : 0);
  applyPosturalSynergies(prior, archSynergyAmp, spreadSynergyAmp, 0, isLoop ? 0.35 : 0.0, isLoop);

  const braceDrop = tension * 0.0008;
  if (isLoop) {
    prior.wristPos[1] = Math.max(0.029, h + 0.004) - braceDrop;
  } else if (postureKey === 'elevated') {
    prior.wristPos[1] = clamp(h + 0.002, 0.046, 0.084) - braceDrop;
  } else {
    prior.wristPos[1] = Math.max(0.025, prior.wristPos[1] * 0.55 + (h * canonical.archGainY + 0.008) * 0.45) - braceDrop;
  }
  prior.wristPos[2] -= (sr - 0.0053);

  if (isLeftRail && Number.isFinite(input.sideRailDist)) {
    const climb = smoothstep(0.095, 0.036, Math.max(0.024, input.sideRailDist));
    prior.wristPos[1] = Math.max(prior.wristPos[1], THREE.MathUtils.lerp(0.030, SIDE_RAIL_LEDGE_H + 0.004, climb));
    prior.wristRoll -= 0.24 * climb;
  }

  if (applyGesturePose && gesturePose.wristLiftY > 0) {
    const lowArchScale = 0.5 + 0.5 * smoothstep(0.014, 0.022, h);
    prior.wristPos[1] = Math.min(MAX_ARCH_HEIGHT + 0.014, prior.wristPos[1] + gesturePose.wristLiftY * lowArchScale);
  }
  if (applyGesturePose && gesturePose.wristPitchDelta !== 0) {
    prior.wristPitch += gesturePose.wristPitchDelta;
  }
  clampAnatomicalDOF(prior);

  const dof = cloneDOF(prior);
  const { positions, quaternions } = createZeroPoseBuffers();
  const rightWallDist = isRightRail ? Math.max(0.024, input.sideRailDist) : Infinity;

  const palmLiftY = applyGesturePose && gesturePose.wristLiftY > 0
    ? gesturePose.wristLiftY * (0.5 + 0.5 * smoothstep(0.014, 0.022, h))
    : 0;

  solveBridgeCoreIK(
    rig,
    dof,
    prior,
    postureKey,
    h,
    sr,
    isLoop,
    canonical.groundPalmHeel,
    palmLiftY,
    rightWallDist,
    surfaceY,
    positions,
    quaternions,
  );

  solveTripodFingersIK(
    rig,
    dof,
    prior,
    h,
    sr,
    isLoop,
    surfaceY,
    positions,
    quaternions,
  );

  return applyTapAndFloorGuard(rig, dof, input, tap, postureKey, isLoop, isLeftRail, surfaceY, positions, quaternions, false);
}

interface JointInertialState {
  posOff: THREE.Vector3;
  posVel: THREE.Vector3;
  rotOff: THREE.Vector3;
  rotVel: THREE.Vector3;
  curPos: THREE.Vector3;
  curQuat: THREE.Quaternion;
}

const _qDelta = new THREE.Quaternion();
const _qAxis = new THREE.Vector3();

function quatToRotVec(q: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
  let w = q.w;
  let x = q.x;
  let y = q.y;
  let z = q.z;
  if (w < 0) {
    w = -w;
    x = -x;
    y = -y;
    z = -z;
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
  const y = (4 * 0.6931471805599453) / Math.max(1e-4, halfLife);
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

export class HandPoseInertializer {
  private initialized = false;
  private lastPostureKey: HandPostureKey | null = null;
  private activeHalfLife = 0.032;
  private transitionRemaining = 0;
  private targetPose: SolvedHandPose | null = null;
  private targetInput: HandSolveInput | null = null;
  private readonly joints = {} as Record<HandJointName, JointInertialState>;
  private readonly psdSprings: [SpringScalar, SpringScalar, SpringScalar] = [
    { pos: 0, vel: 0 },
    { pos: 0, vel: 0 },
    { pos: 0, vel: 0 },
  ];

  constructor() {
    for (const name of HAND_JOINT_NAMES) {
      this.joints[name] = {
        posOff: new THREE.Vector3(),
        posVel: new THREE.Vector3(),
        rotOff: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        curPos: new THREE.Vector3(),
        curQuat: new THREE.Quaternion(),
      };
    }
  }

  reset(): void {
    this.initialized = false;
    this.lastPostureKey = null;
    this.activeHalfLife = 0.032;
    this.transitionRemaining = 0;
    this.targetPose = null;
    this.targetInput = null;
    for (const name of HAND_JOINT_NAMES) {
      const j = this.joints[name];
      j.posOff.set(0, 0, 0);
      j.posVel.set(0, 0, 0);
      j.rotOff.set(0, 0, 0);
      j.rotVel.set(0, 0, 0);
    }
    for (const s of this.psdSprings) {
      s.pos = 0;
      s.vel = 0;
    }
  }

  compensateRootShiftY(deltaRootY: number): void {
    if (!this.initialized || Math.abs(deltaRootY) < 1e-7) return;
    for (const name of HAND_JOINT_NAMES) {
      this.joints[name].curPos.y -= deltaRootY;
    }
  }

  updateTarget(pose: SolvedHandPose, input: HandSolveInput, snap = false): void {
    const postureChanged = this.lastPostureKey !== null && this.lastPostureKey !== pose.postureKey;
    this.lastPostureKey = pose.postureKey;
    this.targetPose = pose;
    this.targetInput = input;

    if (!this.initialized || snap) {
      for (const name of HAND_JOINT_NAMES) {
        const j = this.joints[name];
        j.curPos.copy(pose.positions[name]);
        j.curQuat.copy(pose.quaternions[name]);
        j.posOff.set(0, 0, 0);
        j.posVel.set(0, 0, 0);
        j.rotOff.set(0, 0, 0);
        j.rotVel.set(0, 0, 0);
      }
      for (let i = 0; i < 3; i++) {
        this.psdSprings[i].pos = pose.psdWeights[i];
        this.psdSprings[i].vel = 0;
      }
      this.initialized = true;
      this.activeHalfLife = 0.032;
      this.transitionRemaining = 0;
      return;
    }

    if (postureChanged) {
      this.activeHalfLife = 0.088;
      this.transitionRemaining = 0.36;
    } else if (this.transitionRemaining <= 0 || this.isSettled()) {
      this.activeHalfLife = 0.032;
      this.transitionRemaining = 0;
    }

    for (const name of HAND_JOINT_NAMES) {
      const j = this.joints[name];
      j.posOff.subVectors(j.curPos, pose.positions[name]);
      _qDelta.copy(pose.quaternions[name]).invert().premultiply(j.curQuat).normalize();
      quatToRotVec(_qDelta, j.rotOff);
    }
  }

  setTarget(pose: SolvedHandPose, input: HandSolveInput, snap = false): SolvedHandPose {
    const wasUninitialized = !this.initialized;
    this.updateTarget(pose, input, snap);
    if (wasUninitialized || snap) {
      return pose;
    }
    return this.buildOutput();
  }

  step(dt: number): SolvedHandPose | null {
    if (!this.initialized || !this.targetPose || !this.targetInput) return null;
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    if (safeDt > 0) {
      if (this.transitionRemaining > 0) {
        this.transitionRemaining = Math.max(0, this.transitionRemaining - safeDt);
        if (this.transitionRemaining <= 0) {
          this.activeHalfLife = 0.032;
        }
      }
      for (const name of HAND_JOINT_NAMES) {
        const j = this.joints[name];
        decaySpringVec3(j.posOff, j.posVel, this.activeHalfLife, safeDt);
        decaySpringVec3(j.rotOff, j.rotVel, this.activeHalfLife, safeDt);
        j.curPos.copy(this.targetPose.positions[name]).add(j.posOff);
        rotVecToQuat(j.rotOff, _qDelta);
        j.curQuat.copy(_qDelta).multiply(this.targetPose.quaternions[name]).normalize();
      }
      for (let i = 0; i < 3; i++) {
        stepCriticalSpring(this.psdSprings[i], this.targetPose.psdWeights[i], this.activeHalfLife, safeDt);
      }
    }
    return this.buildOutput();
  }

  isSettled(): boolean {
    if (!this.initialized) return true;
    for (const name of HAND_JOINT_NAMES) {
      const j = this.joints[name];
      if (j.posOff.lengthSq() > 1e-8 || j.rotOff.lengthSq() > 1e-6) return false;
    }
    return true;
  }

  private buildOutput(): SolvedHandPose {
    const target = this.targetPose!;
    const input = this.targetInput!;
    const positions = {} as Record<HandJointName, THREE.Vector3>;
    const quaternions = {} as Record<HandJointName, THREE.Quaternion>;
    for (const name of HAND_JOINT_NAMES) {
      positions[name] = this.joints[name].curPos.clone();
      quaternions[name] = this.joints[name].curQuat.clone();
    }
    const isLoop = target.postureKey === 'closed-loop' || target.postureKey === 'rail-frozen';
    const isLeftRail = target.postureKey === 'rail-side-left';
    const derived = deriveAccessoryAndArmFrames(positions, quaternions, input, isLoop, isLeftRail);
    void _qAxis;
    return {
      postureKey: target.postureKey,
      dof: target.dof,
      psdWeights: [this.psdSprings[0].pos, this.psdSprings[1].pos, this.psdSprings[2].pos],
      positions,
      quaternions,
      ...derived,
    };
  }
}
