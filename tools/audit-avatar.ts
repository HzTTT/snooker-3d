import * as THREE from 'three';

import { TABLE_SPECS } from '../shared/variants.ts';
import type { TableSpec } from '../shared/variants.ts';
import type { ResolvedSeatMotion } from '../src/game/avatarMotion.ts';
import { computeBridgePlacement } from '../shared/bridge.ts';
import {
  ARMCHAIR_SEAT_H,
  SmartZoneAllocator,
  buildRoomSmartSlots,
  isPointInSightlineCone,
} from '../shared/smartZones.ts';
import {
  AVATAR_DIMENSIONS,
  HUMANOID_BONES,
  SkeletonInertializer,
  solveAvatarKinematics,
} from '../src/render/avatarKinematics.ts';
import type { SolvedAvatarPose } from '../src/render/avatarKinematics.ts';

const RAD2DEG = 180 / Math.PI;
const MIN_ALLOWED_FOOT_Y = AVATAR_DIMENSIONS.floorY + AVATAR_DIMENSIONS.ankleHeight - 0.004;

function makeMotion(overrides: Partial<ResolvedSeatMotion>): ResolvedSeatMotion {
  return {
    seat: 0,
    activity: 'standing',
    x: -2.6,
    z: 0,
    yaw: 0,
    speed: 0,
    walkPhase: 0,
    aimCueX: -1.35,
    aimCueZ: 0,
    aimDirX: 1,
    aimDirZ: 0,
    aimEl: 0.04,
    aimOa: 0,
    aimOb: 0,
    pull: 0,
    chalkPhase: 0,
    usingRest: false,
    slotKind: null,
    slotSeatY: 0,
    activeEmote: null,
    gazeTarget: [0, 0.03, 0],
    idleClock: 0.5,
    ...overrides,
  };
}

function isInsideTableFootprint(x: number, z: number, spec: TableSpec): boolean {
  return Math.abs(x) < spec.hl + spec.tableOut && Math.abs(z) < spec.hw + spec.tableOut;
}

function allBonesFinite(pose: SolvedAvatarPose): boolean {
  for (const name of HUMANOID_BONES) {
    const p = pose.boneWorldPos[name];
    const q = pose.boneWorldQuat[name];
    const lq = pose.boneLocalQuat[name];
    if (
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      !Number.isFinite(p.z) ||
      !Number.isFinite(q.x) ||
      !Number.isFinite(q.y) ||
      !Number.isFinite(q.z) ||
      !Number.isFinite(q.w) ||
      !Number.isFinite(lq.x) ||
      !Number.isFinite(lq.y) ||
      !Number.isFinite(lq.z) ||
      !Number.isFinite(lq.w)
    ) {
      return false;
    }
  }
  return Number.isFinite(pose.spinePitchRad);
}

interface PoseAuditCase {
  readonly id: number;
  readonly label: string;
  readonly spec: TableSpec;
  readonly motion: ResolvedSeatMotion;
  readonly bareHand: boolean;
  readonly isRest: boolean;
}

const chair0Snooker = buildRoomSmartSlots(TABLE_SPECS.snooker12).find((s) => s.id === 'chair-0')!;
const standNorthPool = buildRoomSmartSlots(TABLE_SPECS.pool9).find((s) => s.id === 'stand-north-c')!;

const POSE_CASES: readonly PoseAuditCase[] = [
  {
    id: 1,
    label: 'snooker12 aim bare',
    spec: TABLE_SPECS.snooker12,
    motion: makeMotion({ activity: 'aiming', aimCueX: -1.35, aimCueZ: -0.15, aimDirX: 1, aimDirZ: 0.08, aimEl: 0.04 }),
    bareHand: true,
    isRest: false,
  },
  {
    id: 2,
    label: 'chinese8_9 aim bare',
    spec: TABLE_SPECS.chinese8_9,
    motion: makeMotion({ activity: 'aiming', aimCueX: -0.92, aimCueZ: 0.12, aimDirX: 1, aimDirZ: -0.1, aimEl: 0.04 }),
    bareHand: true,
    isRest: false,
  },
  {
    id: 3,
    label: 'pool9 aim bare',
    spec: TABLE_SPECS.pool9,
    motion: makeMotion({ activity: 'aiming', aimCueX: 0.85, aimCueZ: -0.35, aimDirX: -0.8, aimDirZ: 0.6, aimEl: 0.05 }),
    bareHand: true,
    isRest: false,
  },
  {
    id: 4,
    label: 'snooker12 elevated',
    spec: TABLE_SPECS.snooker12,
    motion: makeMotion({ activity: 'aiming', aimCueX: -1.42, aimCueZ: 0.05, aimDirX: 1, aimDirZ: 0, aimEl: 0.22 }),
    bareHand: true,
    isRest: false,
  },
  {
    id: 5,
    label: 'snooker12 feathering',
    spec: TABLE_SPECS.snooker12,
    motion: makeMotion({
      activity: 'feathering',
      aimCueX: -1.35,
      aimCueZ: 0,
      aimDirX: 1,
      aimDirZ: 0,
      aimEl: 0.04,
      pull: 0.09,
    }),
    bareHand: true,
    isRest: false,
  },
  {
    id: 6,
    label: 'snooker12 stroking',
    spec: TABLE_SPECS.snooker12,
    motion: makeMotion({
      activity: 'stroking',
      aimCueX: -1.35,
      aimCueZ: 0,
      aimDirX: 1,
      aimDirZ: 0,
      aimEl: 0.04,
      pull: 0.16,
    }),
    bareHand: true,
    isRest: false,
  },
  {
    id: 7,
    label: 'snooker12 rest cross',
    spec: TABLE_SPECS.snooker12,
    motion: makeMotion({
      activity: 'aiming',
      aimCueX: -0.42,
      aimCueZ: 0.05,
      aimDirX: 1,
      aimDirZ: 0,
      aimEl: 0.04,
      usingRest: true,
    }),
    bareHand: false,
    isRest: true,
  },
  {
    id: 8,
    label: 'snooker12 rest spider',
    spec: TABLE_SPECS.snooker12,
    motion: makeMotion({
      activity: 'aiming',
      aimCueX: -0.45,
      aimCueZ: 0.0,
      aimDirX: 1,
      aimDirZ: 0,
      aimEl: 0.18,
      usingRest: true,
    }),
    bareHand: false,
    isRest: true,
  },
  {
    id: 9,
    label: 'chinese8_9 chalking',
    spec: TABLE_SPECS.chinese8_9,
    motion: makeMotion({ activity: 'chalking', x: -2.25, z: 0.4, yaw: 0.1, chalkPhase: 0.35 }),
    bareHand: false,
    isRest: false,
  },
  {
    id: 10,
    label: 'snooker12 seated',
    spec: TABLE_SPECS.snooker12,
    motion: makeMotion({
      activity: 'seated',
      x: chair0Snooker.x,
      z: chair0Snooker.z,
      yaw: chair0Snooker.yaw,
      slotKind: 'armchair',
      slotSeatY: ARMCHAIR_SEAT_H,
    }),
    bareHand: false,
    isRest: false,
  },
  {
    id: 11,
    label: 'pool9 standing',
    spec: TABLE_SPECS.pool9,
    motion: makeMotion({
      activity: 'standing',
      x: standNorthPool.x,
      z: standNorthPool.z,
      yaw: standNorthPool.yaw,
      slotKind: 'standing',
      slotSeatY: 0,
    }),
    bareHand: false,
    isRest: false,
  },
  {
    id: 12,
    label: 'snooker12 seat+hurry',
    spec: TABLE_SPECS.snooker12,
    motion: makeMotion({
      activity: 'seated',
      x: chair0Snooker.x,
      z: chair0Snooker.z,
      yaw: chair0Snooker.yaw,
      slotKind: 'armchair',
      slotSeatY: ARMCHAIR_SEAT_H,
      activeEmote: { emote: 'hurry', elapsed: 0.95, duration: 2.1, weight: 1, phase: 0.45 },
      gazeTarget: [-2.1, 0.4, 0],
    }),
    bareHand: false,
    isRest: false,
  },
  {
    id: 13,
    label: 'chinese8_9 std+taunt',
    spec: TABLE_SPECS.chinese8_9,
    motion: makeMotion({
      activity: 'standing',
      x: -2.85,
      z: -1.25,
      yaw: Math.atan2(1.25, 2.85),
      slotKind: 'standing',
      slotSeatY: 0,
      activeEmote: { emote: 'taunt', elapsed: 0.8, duration: 2.3, weight: 1, phase: 0.35 },
      gazeTarget: [-1.8, 0.4, 0.2],
    }),
    bareHand: false,
    isRest: false,
  },
];

function measureTransitionMaxStepDeg(fromPose: SolvedAvatarPose, toPose: SolvedAvatarPose, spec: TableSpec): number {
  const inertializer = new SkeletonInertializer();
  let prev = fromPose;
  for (let i = 0; i < 10; i++) {
    prev = inertializer.step(fromPose, 1 / 60, spec);
  }
  inertializer.notifyTransition();
  let maxStepDeg = 0;
  for (let frame = 0; frame < 45; frame++) {
    const cur = inertializer.step(toPose, 1 / 60, spec);
    for (const name of HUMANOID_BONES) {
      const localStep = prev.boneLocalQuat[name].angleTo(cur.boneLocalQuat[name]) * RAD2DEG;
      if (localStep > maxStepDeg) maxStepDeg = localStep;
    }
    prev = cur;
  }
  return maxStepDeg;
}

function runAudit(): void {
  let floorViolations = 0;
  let tableClipViolations = 0;
  let nanViolations = 0;
  let maxBareHandBridgeErrMm = 0;
  let maxBareHandGripErrMm = 0;
  let minBareHandSpinePitch = Infinity;
  let maxRestSpinePitch = -Infinity;

  const solvedById = new Map<number, SolvedAvatarPose>();

  console.log('=== Avatar Kinematics & Staging Audit (14 Canonical Scenarios) ===');
  console.log(
    [
      'ID'.padEnd(3),
      'Scenario'.padEnd(22),
      'MinFootY'.padStart(9),
      'TableClip'.padStart(10),
      'SpineRad'.padStart(9),
      'BridgeMm'.padStart(9),
      'GripMm'.padStart(8),
      'Status'.padStart(8),
    ].join(' | '),
  );
  console.log('-'.repeat(94));

  for (const c of POSE_CASES) {
    const bp =
      c.bareHand || c.isRest
        ? computeBridgePlacement({
            cueX: c.motion.aimCueX,
            cueZ: c.motion.aimCueZ,
            dx: c.motion.aimDirX,
            dz: c.motion.aimDirZ,
            el: c.motion.aimEl,
            oa: c.motion.aimOa,
            ob: c.motion.aimOb,
            spec: c.spec,
            restPreference: c.isRest ? 'rest' : 'hand',
          })
        : null;

    const pose = solveAvatarKinematics(c.motion, c.spec, bp);
    solvedById.set(c.id, pose);

    const finite = allBonesFinite(pose);
    if (!finite) nanViolations++;

    const minFootY = Math.min(pose.boneWorldPos.leftFoot.y, pose.boneWorldPos.rightFoot.y);
    const floorBad = minFootY < MIN_ALLOWED_FOOT_Y;
    if (floorBad) floorViolations++;

    const clipHips = isInsideTableFootprint(pose.boneWorldPos.hips.x, pose.boneWorldPos.hips.z, c.spec);
    const clipL = isInsideTableFootprint(pose.boneWorldPos.leftFoot.x, pose.boneWorldPos.leftFoot.z, c.spec);
    const clipR = isInsideTableFootprint(pose.boneWorldPos.rightFoot.x, pose.boneWorldPos.rightFoot.z, c.spec);
    const clipKL = isInsideTableFootprint(pose.boneWorldPos.leftLowerLeg.x, pose.boneWorldPos.leftLowerLeg.z, c.spec);
    const clipKR = isInsideTableFootprint(pose.boneWorldPos.rightLowerLeg.x, pose.boneWorldPos.rightLowerLeg.z, c.spec);
    const tableClip = clipHips || clipL || clipR || clipKL || clipKR;
    if (tableClip) tableClipViolations++;

    let bridgeErrMm = 0;
    let gripErrMm = 0;
    if (c.bareHand && bp) {
      const bridgeTarget = new THREE.Vector3(bp.x, bp.surfaceY + bp.archHeight, bp.z);
      bridgeErrMm = pose.boneWorldPos.leftHand.distanceTo(bridgeTarget) * 1000;
      const gripTarget = pose.cue.tipPos.clone().addScaledVector(pose.cue.dir, -1.02);
      gripErrMm = pose.boneWorldPos.rightHand.distanceTo(gripTarget) * 1000;
      if (bridgeErrMm > maxBareHandBridgeErrMm) maxBareHandBridgeErrMm = bridgeErrMm;
      if (gripErrMm > maxBareHandGripErrMm) maxBareHandGripErrMm = gripErrMm;
      if (pose.spinePitchRad < minBareHandSpinePitch) minBareHandSpinePitch = pose.spinePitchRad;
    }

    if (c.isRest) {
      if (pose.spinePitchRad > maxRestSpinePitch) maxRestSpinePitch = pose.spinePitchRad;
    }

    const rowOk = finite && !floorBad && !tableClip && (!c.bareHand || (bridgeErrMm <= 15 && gripErrMm <= 15));

    console.log(
      [
        String(c.id).padEnd(3),
        c.label.padEnd(22),
        minFootY.toFixed(4).padStart(9),
        (tableClip ? 'CLIP' : 'ok').padStart(10),
        pose.spinePitchRad.toFixed(3).padStart(9),
        (c.bareHand ? bridgeErrMm.toFixed(2) : '-').padStart(9),
        (c.bareHand ? gripErrMm.toFixed(2) : '-').padStart(8),
        (rowOk ? 'PASS' : 'FAIL').padStart(8),
      ].join(' | '),
    );
  }

  let duplicateSlots = 0;
  let sightlineViolations = 0;
  let totalSmartZoneChecks = 0;

  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9, TABLE_SPECS.pool9]) {
    const allocator = new SmartZoneAllocator();
    for (let deg = 0; deg < 360; deg += 10) {
      const rad = (deg * Math.PI) / 180;
      const sight = {
        cueX: Math.cos(rad) * -0.45,
        cueZ: Math.sin(rad) * -0.25,
        dirX: Math.cos(rad),
        dirZ: Math.sin(rad),
        active: true,
      };
      for (let activeSeat = 0; activeSeat < 3; activeSeat++) {
        const assigned = allocator.assignOffTurnSlots({
          playerCount: 3,
          activeSeat,
          spec,
          sight,
        });
        totalSmartZoneChecks++;
        const seen = new Set<string>();
        for (const [, slot] of assigned) {
          if (seen.has(slot.id)) duplicateSlots++;
          seen.add(slot.id);
          if (isPointInSightlineCone(slot.x, slot.z, sight)) sightlineViolations++;
        }
        if (assigned.size !== 2) duplicateSlots++;
      }
    }
  }

  const tauntPose = solvedById.get(13)!;
  const aimPose = solvedById.get(1)!;
  const chalkPose = solvedById.get(9)!;
  const stepTauntToAim = measureTransitionMaxStepDeg(tauntPose, aimPose, TABLE_SPECS.snooker12);
  const stepAimToChalk = measureTransitionMaxStepDeg(aimPose, chalkPose, TABLE_SPECS.chinese8_9);
  const maxInterruptStepDeg = Math.max(stepTauntToAim, stepAimToChalk);

  const chalkTipErrMm = chalkPose.chalkCube.pos.distanceTo(chalkPose.cue.tipPos) * 1000;
  const row14Ok = duplicateSlots === 0 && sightlineViolations === 0 && maxInterruptStepDeg <= 15 && chalkTipErrMm <= 36;
  console.log(
    [
      '14'.padEnd(3),
      '3P zones + transitions'.padEnd(22),
      '-'.padStart(9),
      `dup:${duplicateSlots}/sl:${sightlineViolations}`.padStart(10),
      `${maxInterruptStepDeg.toFixed(2)}d`.padStart(9),
      '-'.padStart(9),
      '-'.padStart(8),
      (row14Ok ? 'PASS' : 'FAIL').padStart(8),
    ].join(' | '),
  );
  console.log('-'.repeat(94));

  const restMargin = minBareHandSpinePitch - maxRestSpinePitch;
  console.log(`Summary (${totalSmartZoneChecks} 3P zone checks):`);
  console.log(`  floorViolations       = ${floorViolations} (req: 0)`);
  console.log(`  tableClipViolations   = ${tableClipViolations} (req: 0)`);
  console.log(`  nanViolations         = ${nanViolations} (req: 0)`);
  console.log(`  maxBareHandBridgeErr  = ${maxBareHandBridgeErrMm.toFixed(2)} mm (req: <= 15.00 mm)`);
  console.log(`  maxBareHandGripErr    = ${maxBareHandGripErrMm.toFixed(2)} mm (req: <= 15.00 mm)`);
  console.log(`  chalkCubeTipErr       = ${chalkTipErrMm.toFixed(2)} mm (req: <= 36.00 mm)`);
  console.log(
    `  spinePitch distinction: rest=${maxRestSpinePitch.toFixed(3)} rad vs bare=${minBareHandSpinePitch.toFixed(3)} rad (diff=${restMargin.toFixed(3)} rad, req: > 0.220)`,
  );
  console.log(
    `  maxInterruptStepDeg   = ${maxInterruptStepDeg.toFixed(2)} deg (taunt->aim: ${stepTauntToAim.toFixed(2)}, aim->chalk: ${stepAimToChalk.toFixed(2)}, req: <= 15.00)`,
  );
  console.log(
    `  3P SmartZone          = duplicateSlots:${duplicateSlots}, sightlineViolations:${sightlineViolations} (req: 0/0)`,
  );

  const failures: string[] = [];
  if (floorViolations > 0) failures.push(`floorViolations=${floorViolations}`);
  if (tableClipViolations > 0) failures.push(`tableClipViolations=${tableClipViolations}`);
  if (nanViolations > 0) failures.push(`nanViolations=${nanViolations}`);
  if (maxBareHandBridgeErrMm > 15) failures.push(`bareHandBridgeErrMm=${maxBareHandBridgeErrMm.toFixed(2)}`);
  if (maxBareHandGripErrMm > 15) failures.push(`bareHandGripErrMm=${maxBareHandGripErrMm.toFixed(2)}`);
  if (chalkTipErrMm > 36) failures.push(`chalkTipErrMm=${chalkTipErrMm.toFixed(2)}`);
  if (!(maxRestSpinePitch < minBareHandSpinePitch - 0.22)) {
    failures.push(
      `restSpinePitch=${maxRestSpinePitch.toFixed(3)} not < bare=${minBareHandSpinePitch.toFixed(3)} - 0.22`,
    );
  }
  if (maxInterruptStepDeg > 15) failures.push(`maxInterruptStepDeg=${maxInterruptStepDeg.toFixed(2)}`);
  if (duplicateSlots > 0) failures.push(`duplicateSlots=${duplicateSlots}`);
  if (sightlineViolations > 0) failures.push(`sightlineViolations=${sightlineViolations}`);

  if (failures.length > 0) {
    console.error(`AUDIT FAILED: ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log('AUDIT PASSED: all invariants satisfied.');
}

runAudit();
