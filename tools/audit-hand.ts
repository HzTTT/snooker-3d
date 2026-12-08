import { performance } from 'node:perf_hooks';
import * as THREE from 'three';

import type { HandGestureId } from '../shared/progression.ts';
import type { BridgePosture } from '../shared/bridge.ts';
import {
  DEFAULT_LEFT_HAND_REST_RIG,
  EMPTY_FINGER_TAP_SAMPLE,
  FingerTapMotion,
  HAND_JOINT_PARENTS,
  solveHandSkeleton,
} from '../src/render/handKinematics.ts';
import type { HandJointName, SolvedHandPose } from '../src/render/handKinematics.ts';

const RAD2DEG = 180 / Math.PI;

interface AuditCase {
  readonly label: string;
  readonly posture: BridgePosture;
  readonly archHeight: number;
  readonly railSide: -1 | 0 | 1;
  readonly sideRailDist: number;
  readonly gesture: HandGestureId;
}

const CASES: readonly AuditCase[] = [
  {
    label: 'open-low',
    posture: 'open',
    archHeight: 0.018,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'classic-open',
  },
  {
    label: 'open-mid',
    posture: 'open',
    archHeight: 0.026,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'classic-open',
  },
  {
    label: 'closed-loop',
    posture: 'open',
    archHeight: 0.026,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'closed-loop',
  },
  {
    label: 'master-arch',
    posture: 'open',
    archHeight: 0.026,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'master-arch',
  },
  {
    label: 'elevated-72',
    posture: 'elevated',
    archHeight: 0.072,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'classic-open',
  },
  {
    label: 'elevated-81',
    posture: 'elevated',
    archHeight: 0.081,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'classic-open',
  },
  {
    label: 'rail-over',
    posture: 'rail-over',
    archHeight: 0.02,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'classic-open',
  },
  {
    label: 'rail-frozen',
    posture: 'rail-frozen',
    archHeight: 0.022,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'classic-open',
  },
  {
    label: 'rail-frz-53',
    posture: 'rail-frozen',
    archHeight: 0.053,
    railSide: 0,
    sideRailDist: Infinity,
    gesture: 'classic-open',
  },
  {
    label: 'rail-side-L',
    posture: 'rail-side',
    archHeight: 0.026,
    railSide: -1,
    sideRailDist: 0.045,
    gesture: 'classic-open',
  },
  {
    label: 'rail-side-R',
    posture: 'rail-side',
    archHeight: 0.026,
    railSide: 1,
    sideRailDist: 0.038,
    gesture: 'classic-open',
  },
];

const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;

function relativeDeltaEuler(
  solved: SolvedHandPose,
  joint: HandJointName,
): { flex: number; splay: number; roll: number } {
  const parent = HAND_JOINT_PARENTS[joint];
  if (!parent) return { flex: 0, splay: 0, roll: 0 };
  const expected = solved.quaternions[parent].clone().multiply(DEFAULT_LEFT_HAND_REST_RIG.localQuats[joint]);
  const deltaQ = expected.invert().multiply(solved.quaternions[joint]);
  const eu = new THREE.Euler().setFromQuaternion(deltaQ, 'YXZ');
  let x = eu.x;
  let y = eu.y;
  let z = eu.z;
  if (Math.abs(Math.abs(y) - Math.PI) < 0.05 && Math.abs(Math.abs(z) - Math.PI) < 0.05) {
    x = x >= 0 ? Math.PI - x : -Math.PI - x;
    y = 0;
    z = 0;
  }
  return { flex: x * RAD2DEG, splay: y * RAD2DEG, roll: z * RAD2DEG };
}

function segmentToSegmentDist(a0: THREE.Vector3, a1: THREE.Vector3, b0: THREE.Vector3, b1: THREE.Vector3): number {
  const u = a1.clone().sub(a0);
  const v = b1.clone().sub(b0);
  const w = a0.clone().sub(b0);
  const a = u.dot(u);
  const b = u.dot(v);
  const c = v.dot(v);
  const d = u.dot(w);
  const e = v.dot(w);
  const D = a * c - b * b;
  let sc: number;
  let sN: number;
  let sD = D;
  let tc: number;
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

  sc = Math.abs(sN) < 1e-10 ? 0 : sN / sD;
  tc = Math.abs(tN) < 1e-10 ? 0 : tN / tD;
  const dP = w.addScaledVector(u, sc).addScaledVector(v, -tc);
  return dP.length();
}

function pointToShaftSurfaceDist(pt: THREE.Vector3, shaftY: number, shaftR: number): number {
  return Math.hypot(pt.y - shaftY, pt.z) - shaftR;
}

function segToShaftAxisDist(a: THREE.Vector3, b: THREE.Vector3, shaftY: number): number {
  const ay = a.y - shaftY;
  const az = a.z;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const lenSq = dy * dy + dz * dz;
  const t = lenSq > 1e-10 ? THREE.MathUtils.clamp(-(ay * dy + az * dz) / lenSq, 0, 1) : 0;
  return Math.hypot(ay + dy * t, az + dz * t);
}

const MAX_ROM_VIOLATIONS = 0;
const MAX_PIP_DIP_ERR_DEG = 12.0;
const MAX_CLOSED_LOOP_GAP_MM = 5.0;
const MIN_INTER_FINGER_CLEAR_MM = 2.0;
const MAX_RAIL_SIDE_JUMP_MM = 10.0;
const MAX_TAP_PEAK_MCP_EXT_DEG = 5.0;
const MIN_MIDDLE_ENSLAVING_RATIO = 0.15;

interface CaseMetrics {
  label: string;
  romViolations: string[];
  nanViolations: number;
  maxPipDipMismatchDeg: number;
  vGrooveIndexGapMm: number;
  vGrooveThumbGapMm: number;
  closedLoopTipDistMm: number;
  minInterFingerClearMm: number;
  minShaftClearMm: number;
  palmShaftClearMm: number;
  maxTripodTipYmm: number;
}

function countPoseNaNs(solved: SolvedHandPose): number {
  let count = 0;
  for (const pos of Object.values(solved.positions)) {
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
      count++;
    }
  }
  for (const q of Object.values(solved.quaternions)) {
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y) || !Number.isFinite(q.z) || !Number.isFinite(q.w)) {
      count++;
    }
  }
  return count;
}

function auditCase(cfg: AuditCase): CaseMetrics {
  const sr = 0.0053;
  const solved = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    {
      posture: cfg.posture,
      archHeight: cfg.archHeight,
      shaftRadius: sr,
      railSide: cfg.railSide,
      sideRailDist: cfg.sideRailDist,
      tension: 0,
      gesture: cfg.gesture,
    },
    EMPTY_FINGER_TAP_SAMPLE,
  );

  const violations: string[] = [];
  let maxPipDipMismatchDeg = 0;

  for (const f of FINGERS) {
    const mcp = relativeDeltaEuler(solved, `${f}-finger-phalanx-proximal` as HandJointName);
    const pip = relativeDeltaEuler(solved, `${f}-finger-phalanx-intermediate` as HandJointName);
    const dip = relativeDeltaEuler(solved, `${f}-finger-phalanx-distal` as HandJointName);

    if (mcp.flex > 16 || mcp.flex < -90) violations.push(`${f}.MCP.flex=${mcp.flex.toFixed(1)}°`);
    if (Math.abs(mcp.splay) > 21) violations.push(`${f}.MCP.splay=${mcp.splay.toFixed(1)}°`);
    if (Math.abs(mcp.roll) > 3) violations.push(`${f}.MCP.roll=${mcp.roll.toFixed(1)}°`);

    if (pip.flex > 2 || pip.flex < -100) violations.push(`${f}.PIP.flex=${pip.flex.toFixed(1)}°`);
    if (Math.abs(pip.splay) > 1.5) violations.push(`${f}.PIP.splay=${pip.splay.toFixed(1)}°`);
    if (Math.abs(pip.roll) > 1.5) violations.push(`${f}.PIP.roll=${pip.roll.toFixed(1)}°`);

    if (dip.flex > 12 || dip.flex < -80) violations.push(`${f}.DIP.flex=${dip.flex.toFixed(1)}°`);
    if (Math.abs(dip.splay) > 1.5) violations.push(`${f}.DIP.splay=${dip.splay.toFixed(1)}°`);
    if (Math.abs(dip.roll) > 1.5) violations.push(`${f}.DIP.roll=${dip.roll.toFixed(1)}°`);

    const expectedDip = pip.flex * 0.62;
    maxPipDipMismatchDeg = Math.max(maxPipDipMismatchDeg, Math.abs(dip.flex - expectedDip));
  }

  const thMcp = relativeDeltaEuler(solved, 'thumb-phalanx-proximal');
  const thIp = relativeDeltaEuler(solved, 'thumb-phalanx-distal');
  if (thMcp.flex > 18 || thMcp.flex < -65) violations.push(`thumb.MCP.flex=${thMcp.flex.toFixed(1)}°`);
  if (Math.abs(thMcp.splay) > 12) violations.push(`thumb.MCP.splay=${thMcp.splay.toFixed(1)}°`);
  if (Math.abs(thMcp.roll) > 6) violations.push(`thumb.MCP.roll=${thMcp.roll.toFixed(1)}°`);
  if (thIp.flex > 22 || thIp.flex < -80) violations.push(`thumb.IP.flex=${thIp.flex.toFixed(1)}°`);
  if (Math.abs(thIp.splay) > 1.5) violations.push(`thumb.IP.splay=${thIp.splay.toFixed(1)}°`);
  if (Math.abs(thIp.roll) > 1.5) violations.push(`thumb.IP.roll=${thIp.roll.toFixed(1)}°`);

  const shaftCenterY = cfg.archHeight + sr;
  const idxProx = solved.positions['index-finger-phalanx-proximal'];
  const idxInt = solved.positions['index-finger-phalanx-intermediate'];
  const idxDist = solved.positions['index-finger-phalanx-distal'];
  const idxTip = solved.positions['index-finger-tip'];
  const thProx = solved.positions['thumb-phalanx-proximal'];
  const thDist = solved.positions['thumb-phalanx-distal'];
  const thTip = solved.positions['thumb-tip'];

  const idxFingerR = 0.0085;
  const thFingerR = 0.0092;
  const vGrooveIndexGapMm = (segToShaftAxisDist(idxProx, idxInt, shaftCenterY) - sr - idxFingerR) * 1000;
  const vGrooveThumbGapMm = (segToShaftAxisDist(thProx, thTip, shaftCenterY) - sr - thFingerR) * 1000;

  const indexPad = new THREE.Vector3(0, -0.0062, -0.0175)
    .applyQuaternion(solved.quaternions['index-finger-phalanx-distal'])
    .add(idxDist);
  const thumbPad = new THREE.Vector3(0, -0.007, -0.016)
    .applyQuaternion(solved.quaternions['thumb-phalanx-distal'])
    .add(thDist);
  const closedLoopTipDistMm = Math.min(indexPad.distanceTo(thumbPad), idxTip.distanceTo(thTip)) * 1000;

  const caps: readonly { finger: string; a: THREE.Vector3; b: THREE.Vector3; r: number }[] = [
    { finger: 'index', a: idxProx, b: idxInt, r: 0.008 },
    { finger: 'index', a: idxInt, b: idxDist, r: 0.0068 },
    { finger: 'index', a: idxDist, b: idxTip, r: 0.006 },
    {
      finger: 'middle',
      a: solved.positions['middle-finger-phalanx-proximal'],
      b: solved.positions['middle-finger-phalanx-intermediate'],
      r: 0.0082,
    },
    {
      finger: 'middle',
      a: solved.positions['middle-finger-phalanx-intermediate'],
      b: solved.positions['middle-finger-phalanx-distal'],
      r: 0.007,
    },
    {
      finger: 'middle',
      a: solved.positions['middle-finger-phalanx-distal'],
      b: solved.positions['middle-finger-tip'],
      r: 0.0062,
    },
    {
      finger: 'ring',
      a: solved.positions['ring-finger-phalanx-proximal'],
      b: solved.positions['ring-finger-phalanx-intermediate'],
      r: 0.0076,
    },
    {
      finger: 'ring',
      a: solved.positions['ring-finger-phalanx-intermediate'],
      b: solved.positions['ring-finger-phalanx-distal'],
      r: 0.0065,
    },
    {
      finger: 'ring',
      a: solved.positions['ring-finger-phalanx-distal'],
      b: solved.positions['ring-finger-tip'],
      r: 0.0058,
    },
    {
      finger: 'pinky',
      a: solved.positions['pinky-finger-phalanx-proximal'],
      b: solved.positions['pinky-finger-phalanx-intermediate'],
      r: 0.0068,
    },
    {
      finger: 'pinky',
      a: solved.positions['pinky-finger-phalanx-intermediate'],
      b: solved.positions['pinky-finger-phalanx-distal'],
      r: 0.0058,
    },
    {
      finger: 'pinky',
      a: solved.positions['pinky-finger-phalanx-distal'],
      b: solved.positions['pinky-finger-tip'],
      r: 0.0052,
    },
  ];

  let minInterFingerClearMm = Infinity;
  for (let i = 0; i < caps.length; i++) {
    for (let j = i + 1; j < caps.length; j++) {
      if (caps[i].finger === caps[j].finger) continue;
      if (i % 3 === 0 && j % 3 === 0) continue;
      const d = segmentToSegmentDist(caps[i].a, caps[i].b, caps[j].a, caps[j].b) - (caps[i].r + caps[j].r);
      if (d * 1000 < minInterFingerClearMm) minInterFingerClearMm = d * 1000;
    }
  }

  let minShaftClearMm = Infinity;
  for (const c of caps) {
    const clear = (segToShaftAxisDist(c.a, c.b, shaftCenterY) - sr - c.r) * 1000;
    if (clear < minShaftClearMm) minShaftClearMm = clear;
  }
  minShaftClearMm = Math.min(minShaftClearMm, (pointToShaftSurfaceDist(thTip, shaftCenterY, sr) - 0.006) * 1000);

  const wristP = solved.positions['wrist'];
  const idxMetaP = solved.positions['index-finger-metacarpal'];
  const thMetaP = solved.positions['thumb-metacarpal'];
  const palmShaftClearMm = Math.min(
    (segToShaftAxisDist(wristP, idxMetaP, shaftCenterY) - sr - 0.018) * 1000,
    (segToShaftAxisDist(idxMetaP, idxProx, shaftCenterY) - sr - 0.014) * 1000,
    (segToShaftAxisDist(thMetaP, thProx, shaftCenterY) - sr - 0.014) * 1000,
  );

  const isLoopCase = cfg.gesture === 'closed-loop' || cfg.posture === 'rail-frozen';
  const tripodIds: readonly HandJointName[] = isLoopCase
    ? ['middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip']
    : ['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'];
  let maxTripodTipYmm = 0;
  for (const k of tripodIds) {
    maxTripodTipYmm = Math.max(maxTripodTipYmm, solved.positions[k].y * 1000);
  }

  const nanViolations = countPoseNaNs(solved);

  return {
    label: cfg.label,
    romViolations: violations,
    nanViolations,
    maxPipDipMismatchDeg,
    vGrooveIndexGapMm,
    vGrooveThumbGapMm,
    closedLoopTipDistMm,
    minInterFingerClearMm,
    minShaftClearMm,
    palmShaftClearMm,
    maxTripodTipYmm,
  };
}

function measureRailSideStepJumpMm(): { maxJumpMm: number; nanViolations: number } {
  let maxJumpMm = 0;
  let nanViolations = 0;
  let prev: SolvedHandPose | null = null;
  for (let d = 0.026; d <= 0.104; d += 0.001) {
    const cur = solveHandSkeleton(
      DEFAULT_LEFT_HAND_REST_RIG,
      {
        posture: 'rail-side',
        archHeight: 0.026,
        shaftRadius: 0.0053,
        railSide: -1,
        sideRailDist: d,
        tension: 0,
      },
      EMPTY_FINGER_TAP_SAMPLE,
    );
    nanViolations += countPoseNaNs(cur);
    if (prev) {
      for (const f of FINGERS) {
        const k = `${f}-finger-tip` as HandJointName;
        const jump = Math.abs(cur.positions[k].y - prev.positions[k].y) * 1000;
        if (jump > maxJumpMm) maxJumpMm = jump;
      }
    }
    prev = cur;
  }
  return { maxJumpMm, nanViolations };
}

function measureTapPeakMcpDeg(): { maxMcpDeg: number; middleFollowRatio: number; nanViolations: number } {
  const m = new FingerTapMotion();
  const base = solveHandSkeleton(
    DEFAULT_LEFT_HAND_REST_RIG,
    {
      posture: 'open',
      archHeight: 0.026,
      shaftRadius: 0.0053,
      railSide: 0,
      sideRailDist: Infinity,
      tension: 0,
      gesture: 'rhythm-tap',
    },
    EMPTY_FINGER_TAP_SAMPLE,
  );
  let maxMcpDeg = -Infinity;
  let peakIdxLift = 0;
  let midLiftAtPeak = 0;
  let nanViolations = countPoseNaNs(base);
  for (let i = 0; i < 180; i++) {
    const sp = m.step(1 / 60, { active: true, posture: 'open', accessory: 'none', tension: 0, gesture: 'rhythm-tap' });
    const s = solveHandSkeleton(
      DEFAULT_LEFT_HAND_REST_RIG,
      {
        posture: 'open',
        archHeight: 0.026,
        shaftRadius: 0.0053,
        railSide: 0,
        sideRailDist: Infinity,
        tension: 0,
        gesture: 'rhythm-tap',
      },
      sp,
    );
    nanViolations += countPoseNaNs(s);
    for (const f of FINGERS) {
      const mcp = relativeDeltaEuler(s, `${f}-finger-phalanx-proximal` as HandJointName);
      if (mcp.flex > maxMcpDeg) maxMcpDeg = mcp.flex;
    }
    const idxLift = s.positions['index-finger-tip'].y - base.positions['index-finger-tip'].y;
    const midLift = s.positions['middle-finger-tip'].y - base.positions['middle-finger-tip'].y;
    if (idxLift > peakIdxLift) {
      peakIdxLift = idxLift;
      midLiftAtPeak = midLift;
    }
  }
  return { maxMcpDeg, middleFollowRatio: peakIdxLift > 1e-4 ? midLiftAtPeak / peakIdxLift : 0, nanViolations };
}

const t0 = performance.now();
const results = CASES.map(auditCase);
const solveMs = (performance.now() - t0) / CASES.length;
const railStats = measureRailSideStepJumpMm();
const tapStats = measureTapPeakMcpDeg();

console.log('=== HAND ANATOMY & CONTACT AUDIT ===');
const failures: string[] = [];
let totalRomViolations = 0;
let totalNanViolations = railStats.nanViolations + tapStats.nanViolations;

for (const r of results) {
  const isLoop = r.label === 'closed-loop' || r.label.startsWith('rail-fr');
  totalRomViolations += r.romViolations.length;
  totalNanViolations += r.nanViolations;
  console.log(
    `${r.label.padEnd(12)} | ROM_viol=${String(r.romViolations.length).padStart(2)} | ` +
      `PIP-DIP_err=${r.maxPipDipMismatchDeg.toFixed(1).padStart(4)}° | ` +
      `V_idx=${r.vGrooveIndexGapMm.toFixed(1).padStart(5)}mm V_th=${r.vGrooveThumbGapMm.toFixed(1).padStart(5)}mm | ` +
      (isLoop ? `loopGap=${r.closedLoopTipDistMm.toFixed(1).padStart(5)}mm | ` : '              | ') +
      `fingerClear=${r.minInterFingerClearMm.toFixed(1).padStart(5)}mm | ` +
      `shaftClear=${r.minShaftClearMm.toFixed(1).padStart(5)}mm | ` +
      `palmClear=${r.palmShaftClearMm.toFixed(1).padStart(5)}mm | ` +
      `tipY=${r.maxTripodTipYmm.toFixed(1).padStart(4)}mm`,
  );
  if (r.romViolations.length > MAX_ROM_VIOLATIONS) {
    console.log(`   -> violations: ${r.romViolations.join(', ')}`);
    failures.push(`${r.label}: ROM_viol=${r.romViolations.length} (req: ${MAX_ROM_VIOLATIONS})`);
  }
  if (!Number.isFinite(r.maxPipDipMismatchDeg) || r.maxPipDipMismatchDeg > MAX_PIP_DIP_ERR_DEG) {
    failures.push(
      `${r.label}: PIP-DIP_err=${r.maxPipDipMismatchDeg.toFixed(1)}° (req: <= ${MAX_PIP_DIP_ERR_DEG.toFixed(1)}°)`,
    );
  }
  if (isLoop && (!Number.isFinite(r.closedLoopTipDistMm) || r.closedLoopTipDistMm >= MAX_CLOSED_LOOP_GAP_MM)) {
    failures.push(
      `${r.label}: loopGap=${r.closedLoopTipDistMm.toFixed(1)}mm (req: < ${MAX_CLOSED_LOOP_GAP_MM.toFixed(1)}mm)`,
    );
  }
  if (!Number.isFinite(r.minInterFingerClearMm) || r.minInterFingerClearMm < MIN_INTER_FINGER_CLEAR_MM) {
    failures.push(
      `${r.label}: fingerClear=${r.minInterFingerClearMm.toFixed(1)}mm (req: >= ${MIN_INTER_FINGER_CLEAR_MM.toFixed(1)}mm)`,
    );
  }
}

console.log(
  `rail-side-L max 1mm-step tip Y jump: ${railStats.maxJumpMm.toFixed(2)}mm (req: < ${MAX_RAIL_SIDE_JUMP_MM.toFixed(1)}mm)`,
);
console.log(
  `tap peak MCP ext: ${tapStats.maxMcpDeg.toFixed(1)}° (req: < ${MAX_TAP_PEAK_MCP_EXT_DEG.toFixed(1)}°) | ` +
    `middle enslaving ratio: ${(tapStats.middleFollowRatio * 100).toFixed(1)}% (req: >= ${(MIN_MIDDLE_ENSLAVING_RATIO * 100).toFixed(0)}%)`,
);
console.log(
  `total ROM_viol=${totalRomViolations}, NaN_viol=${totalNanViolations}, avg solveHandSkeleton time: ${solveMs.toFixed(3)}ms/pose`,
);

if (totalNanViolations > 0) {
  failures.push(`nanViolations=${totalNanViolations} (req: 0)`);
}
if (!Number.isFinite(railStats.maxJumpMm) || railStats.maxJumpMm >= MAX_RAIL_SIDE_JUMP_MM) {
  failures.push(`railJumpMm=${railStats.maxJumpMm.toFixed(2)}mm (req: < ${MAX_RAIL_SIDE_JUMP_MM.toFixed(1)}mm)`);
}
if (!Number.isFinite(tapStats.maxMcpDeg) || tapStats.maxMcpDeg >= MAX_TAP_PEAK_MCP_EXT_DEG) {
  failures.push(`tapPeakMcpDeg=${tapStats.maxMcpDeg.toFixed(1)}° (req: < ${MAX_TAP_PEAK_MCP_EXT_DEG.toFixed(1)}°)`);
}
if (!Number.isFinite(tapStats.middleFollowRatio) || tapStats.middleFollowRatio < MIN_MIDDLE_ENSLAVING_RATIO) {
  failures.push(
    `middleFollowRatio=${(tapStats.middleFollowRatio * 100).toFixed(1)}% (req: >= ${(MIN_MIDDLE_ENSLAVING_RATIO * 100).toFixed(0)}%)`,
  );
}

if (failures.length > 0) {
  console.error(`HAND AUDIT FAILED (${failures.length}): ${failures.join('; ')}`);
  process.exitCode = 1;
} else {
  console.log('HAND AUDIT PASSED: all invariants satisfied.');
}
