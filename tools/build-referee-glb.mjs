#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(REPO_ROOT, 'public/models/referee-female.glb');

const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

const FLOOR_Y = -0.851;
const ANKLE_H = 0.085;
const SHIN_LEN = 0.435;
const THIGH_LEN = 0.445;
const HIP_Y = FLOOR_Y + ANKLE_H + SHIN_LEN + THIGH_LEN;
const HIP_HALF_W = 0.095;
const SPINE_TO_HIP = 0.068;
const SPINE_LEN = 0.225;
const CHEST_LEN = 0.235;
const NECK_LEN = 0.082;
const HEAD_R = 0.094;
const CLAVICLE_ROOT_X = 0.038;
const SHOULDER_HALF_W = 0.172;
const CLAVICLE_LEN = SHOULDER_HALF_W - CLAVICLE_ROOT_X;
const SHOULDER_CHEST_Y = CHEST_LEN - 0.032;
const UPPER_ARM_LEN = 0.320;
const FOREARM_LEN = 0.295;

const JOINT_DEFS = [
  { name: 'hips', parent: null, pos: [0, HIP_Y, 0] },
  { name: 'spine', parent: 'hips', pos: [0, SPINE_TO_HIP, 0] },
  { name: 'chest', parent: 'spine', pos: [0, SPINE_LEN, 0] },
  { name: 'neck', parent: 'chest', pos: [0, CHEST_LEN, 0] },
  { name: 'head', parent: 'neck', pos: [0, NECK_LEN, 0] },
  { name: 'leftEye', parent: 'head', pos: [0.029, 0.092, 0.078] },
  { name: 'rightEye', parent: 'head', pos: [-0.029, 0.092, 0.078] },
  { name: 'leftShoulder', parent: 'chest', pos: [CLAVICLE_ROOT_X, SHOULDER_CHEST_Y, 0.004] },
  { name: 'leftUpperArm', parent: 'leftShoulder', pos: [CLAVICLE_LEN, 0, 0] },
  { name: 'leftLowerArm', parent: 'leftUpperArm', pos: [0, -UPPER_ARM_LEN, 0] },
  { name: 'leftHand', parent: 'leftLowerArm', pos: [0, -FOREARM_LEN, 0] },
  { name: 'rightShoulder', parent: 'chest', pos: [-CLAVICLE_ROOT_X, SHOULDER_CHEST_Y, 0.004] },
  { name: 'rightUpperArm', parent: 'rightShoulder', pos: [-CLAVICLE_LEN, 0, 0] },
  { name: 'rightLowerArm', parent: 'rightUpperArm', pos: [0, -UPPER_ARM_LEN, 0] },
  { name: 'rightHand', parent: 'rightLowerArm', pos: [0, -FOREARM_LEN, 0] },
  { name: 'leftUpperLeg', parent: 'hips', pos: [HIP_HALF_W, 0, 0] },
  { name: 'leftLowerLeg', parent: 'leftUpperLeg', pos: [0, -THIGH_LEN, 0] },
  { name: 'leftFoot', parent: 'leftLowerLeg', pos: [0, -SHIN_LEN, 0] },
  { name: 'rightUpperLeg', parent: 'hips', pos: [-HIP_HALF_W, 0, 0] },
  { name: 'rightLowerLeg', parent: 'rightUpperLeg', pos: [0, -THIGH_LEN, 0] },
  { name: 'rightFoot', parent: 'rightLowerLeg', pos: [0, -SHIN_LEN, 0] },
  { name: 'hairPonytail0', parent: 'head', pos: [0, 0.115, -0.092] },
  { name: 'hairPonytail1', parent: 'hairPonytail0', pos: [0, -0.078, -0.042] },
  { name: 'hairPonytail2', parent: 'hairPonytail1', pos: [0, -0.088, -0.024] },
  { name: 'hairPonytail3', parent: 'hairPonytail2', pos: [0, -0.082, -0.012] },
  { name: 'hairBangL0', parent: 'head', pos: [0.068, 0.132, 0.028] },
  { name: 'hairBangL1', parent: 'hairBangL0', pos: [-0.004, -0.066, 0.006] },
  { name: 'hairBangR0', parent: 'head', pos: [-0.068, 0.132, 0.028] },
  { name: 'hairBangR1', parent: 'hairBangR0', pos: [0.004, -0.066, 0.006] },
  { name: 'vestHemL0', parent: 'hips', pos: [0.105, 0.035, 0.045] },
  { name: 'vestHemL1', parent: 'vestHemL0', pos: [0.015, -0.085, 0.012] },
  { name: 'vestHemR0', parent: 'hips', pos: [-0.105, 0.035, 0.045] },
  { name: 'vestHemR1', parent: 'vestHemR0', pos: [-0.015, -0.085, 0.012] },
  { name: 'vestHemBack0', parent: 'hips', pos: [0, 0.035, -0.095] },
  { name: 'vestHemBack1', parent: 'vestHemBack0', pos: [0, -0.09, -0.012] },
];

const JOINT_INDEX = new Map(JOINT_DEFS.map((j, i) => [j.name, i]));

function computeWorldPositions() {
  const world = [];
  for (let i = 0; i < JOINT_DEFS.length; i++) {
    const j = JOINT_DEFS[i];
    if (j.parent === null) {
      world.push(new THREE.Vector3(...j.pos));
    } else {
      const pIdx = JOINT_INDEX.get(j.parent);
      world.push(world[pIdx].clone().add(new THREE.Vector3(...j.pos)));
    }
  }
  return world;
}

const WORLD_JOINTS = computeWorldPositions();

const MATERIALS = [
  { name: 'skin', color: [0.89, 0.69, 0.57, 1], roughness: 0.60, metallic: 0.0 },
  { name: 'lip', color: [0.76, 0.34, 0.36, 1], roughness: 0.42, metallic: 0.0 },
  { name: 'eyeWhite', color: [0.96, 0.95, 0.93, 1], roughness: 0.14, metallic: 0.0 },
  { name: 'iris', color: [0.22, 0.31, 0.42, 1], roughness: 0.14, metallic: 0.0 },
  { name: 'pupil', color: [0.04, 0.04, 0.05, 1], roughness: 0.08, metallic: 0.0 },
  { name: 'hair', color: [0.09, 0.06, 0.05, 1], roughness: 0.46, metallic: 0.02 },
  { name: 'waistcoat', color: [0.08, 0.085, 0.10, 1], roughness: 0.78, metallic: 0.0 },
  { name: 'lapel', color: [0.04, 0.042, 0.052, 1], roughness: 0.34, metallic: 0.06 },
  { name: 'blouse', color: [0.95, 0.94, 0.91, 1], roughness: 0.80, metallic: 0.0 },
  { name: 'bowtie', color: [0.42, 0.07, 0.12, 1], roughness: 0.32, metallic: 0.06 },
  { name: 'trousers', color: [0.075, 0.078, 0.09, 1], roughness: 0.84, metallic: 0.0 },
  { name: 'shoes', color: [0.055, 0.05, 0.055, 1], roughness: 0.24, metallic: 0.08 },
  { name: 'glove', color: [0.94, 0.93, 0.90, 1], roughness: 0.88, metallic: 0.0 },
  { name: 'brass', color: [0.85, 0.69, 0.32, 1], roughness: 0.25, metallic: 0.88 },
];

const MAT_INDEX = new Map(MATERIALS.map((m, i) => [m.name, i]));

function makeBucketStore() {
  const buckets = new Map();
  for (const m of MATERIALS) {
    buckets.set(m.name, { positions: [], uvs: [], joints: [], weights: [], indices: [] });
  }
  return buckets;
}

function normalizeWeights(jIdx, wVal) {
  const acc = new Map();
  for (let i = 0; i < jIdx.length; i++) {
    const j = jIdx[i];
    const w = wVal[i];
    if (w <= 1e-6) continue;
    acc.set(j, (acc.get(j) ?? 0) + w);
  }
  const sorted = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  let sum = 0;
  for (const [, w] of sorted) sum += w;
  if (sum <= 1e-8) return { j: [0, 0, 0, 0], w: [1, 0, 0, 0] };
  const jOut = [0, 0, 0, 0];
  const wOut = [0, 0, 0, 0];
  for (let i = 0; i < sorted.length; i++) {
    jOut[i] = sorted[i][0];
    wOut[i] = sorted[i][1] / sum;
  }
  return { j: jOut, w: wOut };
}

function addSkinnedGeometry(buckets, matName, geo, skinFn) {
  const g = geo.index ? geo : geo.clone();
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  const bucket = buckets.get(matName);
  const baseVert = bucket.positions.length / 3;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    bucket.positions.push(v.x, v.y, v.z);
    if (uv) {
      bucket.uvs.push(uv.getX(i), uv.getY(i));
    } else {
      bucket.uvs.push(0.5, 0.5);
    }
    const raw = skinFn(v);
    const norm = normalizeWeights(raw.j, raw.w);
    bucket.joints.push(...norm.j);
    bucket.weights.push(...norm.w);
  }

  if (g.index) {
    const idx = g.index;
    for (let i = 0; i < idx.count; i++) {
      bucket.indices.push(baseVert + idx.getX(i));
    }
  } else {
    for (let i = 0; i < pos.count; i++) {
      bucket.indices.push(baseVert + i);
    }
  }
  geo.dispose();
  if (g !== geo) g.dispose();
}

function rigidSkin(jointName) {
  const ji = JOINT_INDEX.get(jointName);
  return () => ({ j: [ji], w: [1] });
}

function buildLoftedRingTube(rings, radialSegs = 24, closedCapBottom = true, closedCapTop = true) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const ringCount = rings.length;

  for (let r = 0; r < ringCount; r++) {
    const ring = rings[r];
    const vCoord = ringCount > 1 ? r / (ringCount - 1) : 0;
    for (let s = 0; s <= radialSegs; s++) {
      const uCoord = s / radialSegs;
      const theta = uCoord * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const rx = ring.rx * cos;
      let rz = ring.rz * sin;
      if (ring.frontFlatten && sin > 0) rz *= ring.frontFlatten;
      if (ring.bustBoost && sin > 0) {
        const lobe = Math.pow(Math.abs(cos), 1.4) * Math.sin(Math.min(Math.PI, Math.max(0, theta))) * 0.55;
        rz += ring.bustBoost * (0.45 + lobe);
      }
      positions.push(
        (ring.cx ?? 0) + rx,
        ring.y,
        (ring.cz ?? 0) + rz,
      );
      uvs.push(uCoord, vCoord);
    }
  }

  const stride = radialSegs + 1;
  for (let r = 0; r < ringCount - 1; r++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s;
      const d = c + 1;
      indices.push(a, c, d, a, d, b);
    }
  }

  if (closedCapBottom) {
    const first = rings[0];
    const centerIdx = positions.length / 3;
    positions.push(first.cx ?? 0, first.y, first.cz ?? 0);
    uvs.push(0.5, 0);
    for (let s = 0; s < radialSegs; s++) {
      indices.push(centerIdx, s, s + 1);
    }
  }

  if (closedCapTop) {
    const last = rings[ringCount - 1];
    const topStart = (ringCount - 1) * stride;
    const centerIdx = positions.length / 3;
    positions.push(last.cx ?? 0, last.y, last.cz ?? 0);
    uvs.push(0.5, 1);
    for (let s = 0; s < radialSegs; s++) {
      indices.push(centerIdx, topStart + s + 1, topStart + s);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function yBlendSkin(yBands) {
  return (v) => {
    const y = v.y;
    for (let i = 0; i < yBands.length - 1; i++) {
      const a = yBands[i];
      const b = yBands[i + 1];
      if (y <= a.y && i === 0) return { j: [a.joint], w: [1] };
      if (y >= a.y && y <= b.y) {
        const span = b.y - a.y;
        const t = span > 1e-6 ? (y - a.y) / span : 0;
        return { j: [a.joint, b.joint], w: [1 - t, t] };
      }
    }
    const last = yBands[yBands.length - 1];
    return { j: [last.joint], w: [1] };
  };
}

function buildTorsoAndOutfit(buckets) {
  const jHips = JOINT_INDEX.get('hips');
  const jSpine = JOINT_INDEX.get('spine');
  const jChest = JOINT_INDEX.get('chest');
  const jNeck = JOINT_INDEX.get('neck');

  const yHip = WORLD_JOINTS[jHips].y;
  const ySpine = WORLD_JOINTS[jSpine].y;
  const yChest = WORLD_JOINTS[jChest].y;
  const yNeck = WORLD_JOINTS[jNeck].y;
  const yHead = WORLD_JOINTS[JOINT_INDEX.get('head')].y;

  const torsoSkin = yBlendSkin([
    { y: yHip - 0.05, joint: jHips },
    { y: ySpine + 0.03, joint: jSpine },
    { y: yChest + 0.04, joint: jChest },
    { y: yNeck, joint: jChest },
  ]);

  const vestGeo = buildLoftedRingTube([
    { y: yHip - 0.045, rx: 0.168, rz: 0.118, cz: -0.004 },
    { y: yHip + 0.025, rx: 0.156, rz: 0.106, cz: -0.002 },
    { y: ySpine + 0.04, rx: 0.128, rz: 0.088, cz: 0.002 },
    { y: ySpine + 0.125, rx: 0.124, rz: 0.086, cz: 0.004 },
    { y: yChest + 0.045, rx: 0.148, rz: 0.098, cz: 0.006, bustBoost: 0.036 },
    { y: yChest + 0.115, rx: 0.160, rz: 0.102, cz: 0.005, bustBoost: 0.028 },
    { y: yNeck - 0.015, rx: 0.158, rz: 0.090, cz: 0.002 },
    { y: yNeck + 0.01, rx: 0.082, rz: 0.070, cz: 0.0 },
  ], 28, true, true);
  addSkinnedGeometry(buckets, 'waistcoat', vestGeo, torsoSkin);

  const placketGeo = buildLoftedRingTube([
    { y: yChest + 0.015, rx: 0.028, rz: 0.018, cz: 0.112 },
    { y: yChest + 0.075, rx: 0.044, rz: 0.020, cz: 0.114 },
    { y: yChest + 0.135, rx: 0.052, rz: 0.022, cz: 0.102 },
    { y: yNeck - 0.012, rx: 0.056, rz: 0.022, cz: 0.086 },
    { y: yNeck + 0.025, rx: 0.054, rz: 0.054, cz: 0.004 },
  ], 20, true, true);
  addSkinnedGeometry(buckets, 'blouse', placketGeo, torsoSkin);

  for (const side of [-1, 1]) {
    const lapelGeo = new THREE.BoxGeometry(0.026, 0.175, 0.022);
    lapelGeo.rotateZ(side * 0.22);
    lapelGeo.translate(side * 0.046, yChest + 0.12, 0.098);
    addSkinnedGeometry(buckets, 'lapel', lapelGeo, torsoSkin);
  }

  const bowL = new THREE.ConeGeometry(0.022, 0.042, 10);
  bowL.rotateZ(-Math.PI / 2);
  bowL.translate(-0.024, yNeck - 0.006, 0.088);
  addSkinnedGeometry(buckets, 'bowtie', bowL, rigidSkin('chest'));

  const bowR = new THREE.ConeGeometry(0.022, 0.042, 10);
  bowR.rotateZ(Math.PI / 2);
  bowR.translate(0.024, yNeck - 0.006, 0.088);
  addSkinnedGeometry(buckets, 'bowtie', bowR, rigidSkin('chest'));

  const bowKnot = new THREE.SphereGeometry(0.014, 10, 8);
  bowKnot.translate(0, yNeck - 0.006, 0.090);
  addSkinnedGeometry(buckets, 'bowtie', bowKnot, rigidSkin('chest'));

  for (let b = 0; b < 3; b++) {
    const btn = new THREE.CylinderGeometry(0.0075, 0.0075, 0.006, 12);
    btn.rotateX(Math.PI / 2);
    btn.translate(0, ySpine + 0.045 + b * 0.055, 0.094 + (b === 2 ? 0.012 : 0));
    addSkinnedGeometry(buckets, 'brass', btn, torsoSkin);
  }

  for (const [side, j0, j1] of [
    [1, JOINT_INDEX.get('vestHemL0'), JOINT_INDEX.get('vestHemL1')],
    [-1, JOINT_INDEX.get('vestHemR0'), JOINT_INDEX.get('vestHemR1')],
  ]) {
    const hemGeo = buildLoftedRingTube([
      { y: yHip - 0.095, rx: 0.044, rz: 0.028, cx: side * 0.096, cz: 0.038 },
      { y: yHip - 0.055, rx: 0.050, rz: 0.032, cx: side * 0.094, cz: 0.036 },
      { y: yHip - 0.015, rx: 0.054, rz: 0.035, cx: side * 0.092, cz: 0.034 },
    ], 14, true, true);
    addSkinnedGeometry(buckets, 'waistcoat', hemGeo, (v) => {
      const t = THREE.MathUtils.clamp((yHip - 0.015 - v.y) / 0.08, 0, 1);
      return { j: [jHips, j0, j1], w: [0.45 * (1 - t), 0.40, 0.15 + 0.35 * t] };
    });
  }

  const backHem = buildLoftedRingTube([
    { y: yHip - 0.135, rx: 0.125, rz: 0.028, cz: -0.095 },
    { y: yHip - 0.08, rx: 0.135, rz: 0.032, cz: -0.092 },
    { y: yHip - 0.02, rx: 0.142, rz: 0.035, cz: -0.088 },
  ], 16, true, true);
  const jBack0 = JOINT_INDEX.get('vestHemBack0');
  const jBack1 = JOINT_INDEX.get('vestHemBack1');
  addSkinnedGeometry(buckets, 'waistcoat', backHem, (v) => {
    const t = THREE.MathUtils.clamp((yHip - 0.02 - v.y) / 0.115, 0, 1);
    return { j: [jHips, jBack0, jBack1], w: [0.35 * (1 - t), 0.45, 0.2 + 0.35 * t] };
  });

  const neckGeo = buildLoftedRingTube([
    { y: yNeck - 0.015, rx: 0.050, rz: 0.048 },
    { y: yNeck + 0.04, rx: 0.044, rz: 0.044, cz: 0.004 },
    { y: yHead + 0.025, rx: 0.045, rz: 0.045, cz: 0.008 },
  ], 18, true, true);
  addSkinnedGeometry(buckets, 'skin', neckGeo, yBlendSkin([
    { y: yNeck, joint: jNeck },
    { y: yHead + 0.02, joint: JOINT_INDEX.get('head') },
  ]));
}

function buildArmsAndGloves(buckets) {
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? 1 : -1;
    const jSh = JOINT_INDEX.get(`${side}Shoulder`);
    const jUp = JOINT_INDEX.get(`${side}UpperArm`);
    const jLo = JOINT_INDEX.get(`${side}LowerArm`);
    const jHa = JOINT_INDEX.get(`${side}Hand`);

    const pSh = WORLD_JOINTS[jSh];
    const pUp = WORLD_JOINTS[jUp];
    const pLo = WORLD_JOINTS[jLo];
    const pHa = WORLD_JOINTS[jHa];

    const sleeveGeo = buildLoftedRingTube([
      { y: pUp.y - 0.11, cx: pUp.x, cz: pUp.z, rx: 0.046, rz: 0.046 },
      { y: pUp.y - 0.04, cx: pUp.x, cz: pUp.z, rx: 0.054, rz: 0.052 },
      { y: pUp.y + 0.032, cx: pUp.x - sign * 0.012, cz: pUp.z, rx: 0.056, rz: 0.052 },
    ], 18, true, true);
    addSkinnedGeometry(buckets, 'blouse', sleeveGeo, (v) => {
      const t = THREE.MathUtils.clamp((v.y - (pUp.y - 0.04)) / 0.07, 0, 1);
      return { j: [jUp, jSh], w: [1 - t * 0.45, t * 0.45] };
    });

    const armGeo = buildLoftedRingTube([
      { y: pHa.y + 0.002, cx: pHa.x, cz: pHa.z, rx: 0.025, rz: 0.022 },
      { y: pHa.y + 0.095, cx: pLo.x, cz: pLo.z, rx: 0.034, rz: 0.031 },
      { y: pLo.y - 0.01, cx: pLo.x, cz: pLo.z, rx: 0.039, rz: 0.037 },
      { y: pLo.y + 0.035, cx: pLo.x, cz: pLo.z, rx: 0.040, rz: 0.038 },
      { y: pUp.y - 0.095, cx: pUp.x, cz: pUp.z, rx: 0.043, rz: 0.041 },
    ], 18, true, true);
    addSkinnedGeometry(buckets, 'skin', armGeo, yBlendSkin([
      { y: pHa.y - 0.002, joint: jHa },
      { y: pHa.y + 0.022, joint: jLo },
      { y: pLo.y - 0.016, joint: jLo },
      { y: pLo.y + 0.016, joint: jUp },
    ]));

    const palmGeo = buildLoftedRingTube([
      { y: pHa.y - 0.074, cx: pHa.x, cz: pHa.z, rx: 0.031, rz: 0.013 },
      { y: pHa.y - 0.035, cx: pHa.x, cz: pHa.z, rx: 0.035, rz: 0.015 },
      { y: pHa.y + 0.018, cx: pHa.x, cz: pHa.z, rx: 0.030, rz: 0.026 },
    ], 16, true, true);
    addSkinnedGeometry(buckets, 'glove', palmGeo, rigidSkin(`${side}Hand`));

    for (let f = 0; f < 4; f++) {
      const fx = pHa.x + sign * (-0.022 + f * 0.0145);
      const len = f === 1 ? 0.068 : f === 2 ? 0.064 : f === 0 ? 0.060 : 0.050;
      const r = f === 3 ? 0.0062 : 0.0072;
      const fGeo = new THREE.CapsuleGeometry(r, len - 2 * r, 4, 8);
      fGeo.translate(fx, pHa.y - 0.072 - len * 0.45, pHa.z + 0.002);
      addSkinnedGeometry(buckets, 'glove', fGeo, rigidSkin(`${side}Hand`));
    }
    const thumbGeo = new THREE.CapsuleGeometry(0.008, 0.036, 4, 8);
    thumbGeo.rotateZ(sign * -0.45);
    thumbGeo.rotateX(0.28);
    thumbGeo.translate(pHa.x - sign * 0.034, pHa.y - 0.048, pHa.z + 0.014);
    addSkinnedGeometry(buckets, 'glove', thumbGeo, rigidSkin(`${side}Hand`));
  }
}

function buildLegsAndShoes(buckets) {
  const jHips = JOINT_INDEX.get('hips');
  const yHip = WORLD_JOINTS[jHips].y;

  const seatGeo = buildLoftedRingTube([
    { y: yHip - 0.09, rx: 0.158, rz: 0.106, cz: -0.008 },
    { y: yHip - 0.03, rx: 0.160, rz: 0.108, cz: -0.006 },
    { y: yHip + 0.02, rx: 0.152, rz: 0.102, cz: -0.002 },
  ], 24, true, true);
  addSkinnedGeometry(buckets, 'trousers', seatGeo, rigidSkin('hips'));

  for (const side of ['left', 'right']) {
    const jUp = JOINT_INDEX.get(`${side}UpperLeg`);
    const jLo = JOINT_INDEX.get(`${side}LowerLeg`);
    const jFt = JOINT_INDEX.get(`${side}Foot`);
    const pUp = WORLD_JOINTS[jUp];
    const pLo = WORLD_JOINTS[jLo];
    const pFt = WORLD_JOINTS[jFt];

    const legGeo = buildLoftedRingTube([
      { y: pFt.y + 0.015, cx: pFt.x, cz: pFt.z, rx: 0.045, rz: 0.046 },
      { y: pFt.y + 0.15, cx: pFt.x, cz: pFt.z, rx: 0.054, rz: 0.056, cz: -0.005 },
      { y: pLo.y - 0.10, cx: pLo.x, cz: pLo.z, rx: 0.060, rz: 0.062, cz: -0.005 },
      { y: pLo.y, cx: pLo.x, cz: pLo.z, rx: 0.058, rz: 0.060 },
      { y: pUp.y - 0.16, cx: pUp.x, cz: pUp.z, rx: 0.080, rz: 0.082 },
      { y: pUp.y - 0.01, cx: pUp.x, cz: pUp.z, rx: 0.092, rz: 0.096 },
    ], 20, true, true);
    addSkinnedGeometry(buckets, 'trousers', legGeo, yBlendSkin([
      { y: pFt.y + 0.02, joint: jFt },
      { y: pLo.y - 0.03, joint: jLo },
      { y: pLo.y + 0.035, joint: jUp },
      { y: pUp.y + 0.02, joint: jHips },
    ]));

    const footBottomY = FLOOR_Y + 0.003;
    const shoeUpper = buildLoftedRingTube([
      { y: footBottomY + 0.020, cx: pFt.x, cz: pFt.z + 0.052, rx: 0.040, rz: 0.112 },
      { y: footBottomY + 0.046, cx: pFt.x, cz: pFt.z + 0.036, rx: 0.038, rz: 0.088 },
      { y: pFt.y + 0.018, cx: pFt.x, cz: pFt.z + 0.004, rx: 0.036, rz: 0.046 },
    ], 16, true, true);
    addSkinnedGeometry(buckets, 'shoes', shoeUpper, rigidSkin(`${side}Foot`));

    const heel = new THREE.BoxGeometry(0.036, 0.024, 0.038);
    heel.translate(pFt.x, footBottomY + 0.012, pFt.z - 0.032);
    addSkinnedGeometry(buckets, 'shoes', heel, rigidSkin(`${side}Foot`));
  }
}

function buildHeadHairAndEyes(buckets) {
  const jHead = JOINT_INDEX.get('head');
  const pHead = WORLD_JOINTS[jHead];
  const hcY = pHead.y + 0.088;

  for (const side of ['left', 'right']) {
    const jEye = JOINT_INDEX.get(`${side}Eye`);
    const pEye = WORLD_JOINTS[jEye];

    const sclera = new THREE.SphereGeometry(0.0135, 16, 12);
    sclera.translate(pEye.x, pEye.y, pEye.z);
    addSkinnedGeometry(buckets, 'eyeWhite', sclera, rigidSkin(`${side}Eye`));

    const iris = new THREE.SphereGeometry(0.0084, 14, 10);
    iris.scale(1, 1, 0.45);
    iris.translate(pEye.x, pEye.y, pEye.z + 0.0102);
    addSkinnedGeometry(buckets, 'iris', iris, rigidSkin(`${side}Eye`));

    const pupil = new THREE.SphereGeometry(0.0042, 12, 8);
    pupil.scale(1, 1, 0.45);
    pupil.translate(pEye.x, pEye.y, pEye.z + 0.0128);
    addSkinnedGeometry(buckets, 'pupil', pupil, rigidSkin(`${side}Eye`));
  }

  const hairCrown = buildLoftedRingTube([
    { y: pHead.y + 0.012, cx: 0, cz: -0.028, rx: 0.076, rz: 0.072, frontFlatten: 0.25 },
    { y: pHead.y + 0.052, cx: 0, cz: -0.024, rx: 0.086, rz: 0.086, frontFlatten: 0.36 },
    { y: pHead.y + 0.102, cx: 0, cz: -0.018, rx: 0.090, rz: 0.096, frontFlatten: 0.50 },
    { y: pHead.y + 0.148, cx: 0, cz: -0.012, rx: 0.085, rz: 0.092, frontFlatten: 0.70 },
    { y: pHead.y + 0.178, cx: 0, cz: -0.008, rx: 0.064, rz: 0.072, frontFlatten: 0.82 },
    { y: pHead.y + 0.194, cx: 0, cz: -0.006, rx: 0.026, rz: 0.030 },
  ], 26, true, true);
  addSkinnedGeometry(buckets, 'hair', hairCrown, rigidSkin('head'));

  const chignon = new THREE.SphereGeometry(0.036, 16, 12);
  chignon.scale(1.12, 0.92, 0.78);
  chignon.translate(0, pHead.y + 0.112, -0.088);
  addSkinnedGeometry(buckets, 'hair', chignon, rigidSkin('head'));

  const tie = new THREE.TorusGeometry(0.025, 0.007, 10, 18);
  tie.rotateX(0.35);
  tie.translate(0, pHead.y + 0.115, -0.095);
  addSkinnedGeometry(buckets, 'bowtie', tie, rigidSkin('head'));

  const jP0 = JOINT_INDEX.get('hairPonytail0');
  const jP1 = JOINT_INDEX.get('hairPonytail1');
  const jP2 = JOINT_INDEX.get('hairPonytail2');
  const jP3 = JOINT_INDEX.get('hairPonytail3');
  const pP0 = WORLD_JOINTS[jP0];
  const pP1 = WORLD_JOINTS[jP1];
  const pP2 = WORLD_JOINTS[jP2];
  const pP3 = WORLD_JOINTS[jP3];

  const ponyGeo = buildLoftedRingTube([
    { y: pP3.y - 0.04, cx: 0, cz: pP3.z - 0.006, rx: 0.010, rz: 0.010 },
    { y: pP3.y, cx: 0, cz: pP3.z, rx: 0.024, rz: 0.024 },
    { y: pP2.y, cx: 0, cz: pP2.z, rx: 0.036, rz: 0.036 },
    { y: pP1.y, cx: 0, cz: pP1.z, rx: 0.042, rz: 0.040 },
    { y: pP0.y, cx: 0, cz: pP0.z, rx: 0.024, rz: 0.024 },
  ], 16, true, true);
  addSkinnedGeometry(buckets, 'hair', ponyGeo, yBlendSkin([
    { y: pP3.y, joint: jP3 },
    { y: pP2.y, joint: jP2 },
    { y: pP1.y, joint: jP1 },
    { y: pP0.y, joint: jP0 },
  ]));

  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    const jB0 = JOINT_INDEX.get(`hairBang${side}0`);
    const jB1 = JOINT_INDEX.get(`hairBang${side}1`);
    const pB0 = WORLD_JOINTS[jB0];
    const pB1 = WORLD_JOINTS[jB1];
    const bangGeo = buildLoftedRingTube([
      { y: pB1.y - 0.018, cx: pB1.x - sign * 0.002, cz: pB1.z + 0.002, rx: 0.005, rz: 0.007 },
      { y: (pB0.y + pB1.y) * 0.5, cx: (pB0.x + pB1.x) * 0.5 + sign * 0.003, cz: (pB0.z + pB1.z) * 0.5, rx: 0.009, rz: 0.012 },
      { y: pB0.y + 0.010, cx: pB0.x + sign * 0.002, cz: pB0.z - 0.006, rx: 0.011, rz: 0.015 },
    ], 12, true, true);
    addSkinnedGeometry(buckets, 'hair', bangGeo, yBlendSkin([
      { y: pB1.y, joint: jB1 },
      { y: pB0.y, joint: jB0 },
    ]));
  }

  for (const side of [-1, 1]) {
    const brow = new THREE.CapsuleGeometry(0.0032, 0.026, 4, 6);
    brow.rotateZ(Math.PI / 2 - side * 0.14);
    brow.translate(side * 0.030, hcY + 0.022, 0.088);
    addSkinnedGeometry(buckets, 'hair', brow, rigidSkin('head'));
  }

  const lips = new THREE.SphereGeometry(0.016, 14, 10);
  lips.scale(1.35, 0.42, 0.52);
  lips.translate(0, hcY - 0.038, 0.082);
  addSkinnedGeometry(buckets, 'lip', lips, rigidSkin('head'));
}

function buildFaceMeshWithMorphTargets() {
  const jHead = JOINT_INDEX.get('head');
  const pHead = WORLD_JOINTS[jHead];
  const hcY = pHead.y + 0.088;

  const headGeo = new THREE.SphereGeometry(HEAD_R, 36, 26);
  const pos = headGeo.attributes.position;
  const v = new THREE.Vector3();
  const basePositions = new Float32Array(pos.count * 3);
  const blinkDelta = new Float32Array(pos.count * 3);
  const smileDelta = new Float32Array(pos.count * 3);
  const attentiveDelta = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.x *= 0.87;
    v.y *= 1.08;
    v.z *= 0.96;

    if (v.y < 0) {
      const chinT = THREE.MathUtils.clamp(-v.y / (HEAD_R * 1.08), 0, 1);
      v.x *= 1 - 0.24 * Math.pow(chinT, 1.35);
      v.z *= 1 - 0.12 * Math.pow(chinT, 1.5);
    }
    if (v.z > 0.02) {
      const noseW = Math.exp(-Math.pow(v.x / 0.014, 2)) * Math.exp(-Math.pow((v.y + 0.008) / 0.022, 2));
      v.z += 0.016 * noseW;
      for (const ex of [-0.029, 0.029]) {
        const sock = Math.exp(-Math.pow((v.x - ex) / 0.019, 2)) * Math.exp(-Math.pow((v.y - 0.004) / 0.014, 2));
        v.z -= 0.009 * sock;
      }
      for (const cx of [-0.044, 0.044]) {
        const cheek = Math.exp(-Math.pow((v.x - cx) / 0.022, 2)) * Math.exp(-Math.pow((v.y + 0.014) / 0.020, 2));
        v.z += 0.005 * cheek;
      }
    }

    const wx = v.x;
    const wy = hcY + v.y;
    const wz = v.z + 0.006;
    basePositions[i * 3] = wx;
    basePositions[i * 3 + 1] = wy;
    basePositions[i * 3 + 2] = wz;

    if (v.z > 0.03) {
      for (const ex of [-0.029, 0.029]) {
        const eyeMask = Math.exp(-Math.pow((v.x - ex) / 0.020, 2)) * Math.exp(-Math.pow((v.y - 0.009) / 0.013, 2));
        if (eyeMask > 0.02) {
          blinkDelta[i * 3 + 1] = -0.012 * eyeMask;
          blinkDelta[i * 3 + 2] = 0.011 * eyeMask;
        }
      }
      const cornerMask =
        (Math.exp(-Math.pow((v.x - 0.022) / 0.016, 2)) + Math.exp(-Math.pow((v.x + 0.022) / 0.016, 2)))
        * Math.exp(-Math.pow((v.y + 0.036) / 0.018, 2));
      smileDelta[i * 3 + 1] = 0.0055 * cornerMask;
      smileDelta[i * 3 + 2] = 0.003 * cornerMask;

      const browMask = Math.exp(-Math.pow(v.x / 0.042, 2)) * Math.exp(-Math.pow((v.y - 0.024) / 0.014, 2));
      attentiveDelta[i * 3 + 1] = -0.0032 * browMask;
      attentiveDelta[i * 3 + 2] = 0.002 * browMask;
    }
  }

  const uv = headGeo.attributes.uv;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = uv.getX(i);
    uvs[i * 2 + 1] = uv.getY(i);
  }
  const indices = new Uint16Array(headGeo.index.array);
  headGeo.setAttribute('position', new THREE.Float32BufferAttribute(basePositions, 3));
  headGeo.computeVertexNormals();
  const normals = new Float32Array(headGeo.attributes.normal.array);

  const joints = new Uint16Array(pos.count * 4);
  const weights = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    joints[i * 4] = jHead;
    weights[i * 4] = 1;
  }
  headGeo.dispose();

  return {
    positions: basePositions,
    normals,
    uvs,
    joints,
    weights,
    indices,
    morphTargets: [
      { name: 'blink', positions: blinkDelta },
      { name: 'smile', positions: smileDelta },
      { name: 'attentive', positions: attentiveDelta },
    ],
  };
}

function computeVec3MinMax(arr) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < arr.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const val = arr[i + k];
      if (val < min[k]) min[k] = val;
      if (val > max[k]) max[k] = val;
    }
  }
  return { min, max };
}

function pad4(buf, padByte) {
  const rem = buf.length & 3;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, padByte)]);
}

function buildGLB() {
  const buckets = makeBucketStore();
  buildTorsoAndOutfit(buckets);
  buildArmsAndGloves(buckets);
  buildLegsAndShoes(buckets);
  buildHeadHairAndEyes(buckets);
  const face = buildFaceMeshWithMorphTargets();

  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  let offset = 0;

  function appendView(typedArray, target) {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const padded = pad4(raw, 0x00);
    const bv = { buffer: 0, byteOffset: offset, byteLength: raw.length };
    if (target !== undefined) bv.target = target;
    bufferViews.push(bv);
    chunks.push(padded);
    offset += padded.length;
    return bufferViews.length - 1;
  }

  function addAccessor(bv, componentType, count, type, minMax) {
    const acc = { bufferView: bv, componentType, count, type };
    if (minMax) {
      acc.min = minMax.min;
      acc.max = minMax.max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  }

  const ibmArray = new Float32Array(JOINT_DEFS.length * 16);
  const m = new THREE.Matrix4();
  for (let i = 0; i < JOINT_DEFS.length; i++) {
    const wp = WORLD_JOINTS[i];
    m.makeTranslation(-wp.x, -wp.y, -wp.z);
    ibmArray.set(m.elements, i * 16);
  }
  const bvIbm = appendView(ibmArray, undefined);
  const accIbm = addAccessor(bvIbm, 5126, JOINT_DEFS.length, 'MAT4');

  const bodyPrimitives = [];
  for (const mat of MATERIALS) {
    const b = buckets.get(mat.name);
    if (b.indices.length === 0) continue;

    const posArr = new Float32Array(b.positions);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    g.setIndex(b.indices);
    g.computeVertexNormals();
    const normArr = new Float32Array(g.attributes.normal.array);
    g.dispose();

    const uvArr = new Float32Array(b.uvs);
    const jointArr = new Uint16Array(b.joints);
    const weightArr = new Float32Array(b.weights);
    const idxArr = new Uint16Array(b.indices);

    const vCount = posArr.length / 3;
    const accPos = addAccessor(appendView(posArr, 34962), 5126, vCount, 'VEC3', computeVec3MinMax(posArr));
    const accNorm = addAccessor(appendView(normArr, 34962), 5126, vCount, 'VEC3');
    const accUv = addAccessor(appendView(uvArr, 34962), 5126, vCount, 'VEC2');
    const accJoints = addAccessor(appendView(jointArr, 34962), 5123, vCount, 'VEC4');
    const accWeights = addAccessor(appendView(weightArr, 34962), 5126, vCount, 'VEC4');
    const accIdx = addAccessor(appendView(idxArr, 34963), 5123, idxArr.length, 'SCALAR');

    bodyPrimitives.push({
      attributes: {
        POSITION: accPos,
        NORMAL: accNorm,
        TEXCOORD_0: accUv,
        JOINTS_0: accJoints,
        WEIGHTS_0: accWeights,
      },
      indices: accIdx,
      material: MAT_INDEX.get(mat.name),
    });
  }

  // Face primitive with morph targets on its own Mesh (glTF 2.0 requires matching targets across primitives in a mesh)
  const faceVCount = face.positions.length / 3;
  const fPos = addAccessor(appendView(face.positions, 34962), 5126, faceVCount, 'VEC3', computeVec3MinMax(face.positions));
  const fNorm = addAccessor(appendView(face.normals, 34962), 5126, faceVCount, 'VEC3');
  const fUv = addAccessor(appendView(face.uvs, 34962), 5126, faceVCount, 'VEC2');
  const fJoints = addAccessor(appendView(face.joints, 34962), 5123, faceVCount, 'VEC4');
  const fWeights = addAccessor(appendView(face.weights, 34962), 5126, faceVCount, 'VEC4');
  const fIdx = addAccessor(appendView(face.indices, 34963), 5123, face.indices.length, 'SCALAR');

  const faceTargets = [];
  const targetNames = [];
  for (const mt of face.morphTargets) {
    const accMt = addAccessor(appendView(mt.positions, 34962), 5126, faceVCount, 'VEC3', computeVec3MinMax(mt.positions));
    faceTargets.push({ POSITION: accMt });
    targetNames.push(mt.name);
  }

  const nodes = [{ name: 'RefereeArmature', children: [1] }];
  const jointNodeOffset = 1;
  const childrenByParent = new Map();
  for (let i = 0; i < JOINT_DEFS.length; i++) childrenByParent.set(i, []);
  for (let i = 0; i < JOINT_DEFS.length; i++) {
    const pName = JOINT_DEFS[i].parent;
    if (pName !== null) {
      childrenByParent.get(JOINT_INDEX.get(pName)).push(jointNodeOffset + i);
    }
  }
  for (let i = 0; i < JOINT_DEFS.length; i++) {
    const j = JOINT_DEFS[i];
    const node = {
      name: j.name,
      translation: j.pos,
    };
    const kids = childrenByParent.get(i);
    if (kids.length > 0) node.children = kids;
    nodes.push(node);
  }
  const bodyNodeIdx = nodes.length;
  nodes.push({ name: 'RefereeOutfit', mesh: 0, skin: 0 });
  const faceNodeIdx = nodes.length;
  nodes.push({ name: 'RefereeFace', mesh: 1, skin: 0 });
  nodes[0].children.push(bodyNodeIdx, faceNodeIdx);

  const skinJoints = JOINT_DEFS.map((_, i) => jointNodeOffset + i);
  const humanBones = {};
  for (let i = 0; i < 21; i++) {
    humanBones[JOINT_DEFS[i].name] = { node: jointNodeOffset + i };
  }

  const jNode = (name) => jointNodeOffset + JOINT_INDEX.get(name);
  const colliders = [
    { node: jNode('head'), shape: { sphere: { offset: [0, 0.088, 0.0], radius: 0.086 } } },
    { node: jNode('neck'), shape: { capsule: { offset: [0, 0, 0], radius: 0.052, tail: [0, NECK_LEN, 0] } } },
    { node: jNode('chest'), shape: { capsule: { offset: [0, 0.04, 0], radius: 0.132, tail: [0, CHEST_LEN - 0.04, 0] } } },
    { node: jNode('leftShoulder'), shape: { sphere: { offset: [0.09, 0, 0], radius: 0.064 } } },
    { node: jNode('rightShoulder'), shape: { sphere: { offset: [-0.09, 0, 0], radius: 0.064 } } },
    { node: jNode('hips'), shape: { capsule: { offset: [-0.055, 0, 0], radius: 0.105, tail: [0.055, 0, 0] } } },
  ];
  const colliderGroups = [
    { name: 'UpperBodyColliders', colliders: [0, 1, 2, 3, 4] },
    { name: 'PelvisColliders', colliders: [5] },
  ];

  const springs = [
    {
      name: 'Ponytail',
      center: jNode('head'),
      colliderGroups: [0],
      joints: [
        { node: jNode('hairPonytail0'), hitRadius: 0.022, stiffness: 0.72, gravityPower: 0.36, gravityDir: [0, -1, 0], dragForce: 0.42 },
        { node: jNode('hairPonytail1'), hitRadius: 0.024, stiffness: 0.56, gravityPower: 0.42, gravityDir: [0, -1, 0], dragForce: 0.40 },
        { node: jNode('hairPonytail2'), hitRadius: 0.022, stiffness: 0.42, gravityPower: 0.46, gravityDir: [0, -1, 0], dragForce: 0.38 },
        { node: jNode('hairPonytail3'), hitRadius: 0.018, stiffness: 0.30, gravityPower: 0.48, gravityDir: [0, -1, 0], dragForce: 0.35 },
      ],
    },
    {
      name: 'LeftBang',
      center: jNode('head'),
      colliderGroups: [],
      joints: [
        { node: jNode('hairBangL0'), hitRadius: 0.010, stiffness: 1.05, gravityPower: 0.24, gravityDir: [0, -1, 0], dragForce: 0.52 },
        { node: jNode('hairBangL1'), hitRadius: 0.010, stiffness: 0.90, gravityPower: 0.28, gravityDir: [0, -1, 0], dragForce: 0.50 },
      ],
    },
    {
      name: 'RightBang',
      center: jNode('head'),
      colliderGroups: [],
      joints: [
        { node: jNode('hairBangR0'), hitRadius: 0.010, stiffness: 1.05, gravityPower: 0.24, gravityDir: [0, -1, 0], dragForce: 0.52 },
        { node: jNode('hairBangR1'), hitRadius: 0.010, stiffness: 0.90, gravityPower: 0.28, gravityDir: [0, -1, 0], dragForce: 0.50 },
      ],
    },
    {
      name: 'VestHemL',
      center: jNode('hips'),
      colliderGroups: [1],
      joints: [
        { node: jNode('vestHemL0'), hitRadius: 0.018, stiffness: 1.15, gravityPower: 0.32, gravityDir: [0, -1, 0], dragForce: 0.55 },
        { node: jNode('vestHemL1'), hitRadius: 0.016, stiffness: 0.95, gravityPower: 0.36, gravityDir: [0, -1, 0], dragForce: 0.52 },
      ],
    },
    {
      name: 'VestHemR',
      center: jNode('hips'),
      colliderGroups: [1],
      joints: [
        { node: jNode('vestHemR0'), hitRadius: 0.018, stiffness: 1.15, gravityPower: 0.32, gravityDir: [0, -1, 0], dragForce: 0.55 },
        { node: jNode('vestHemR1'), hitRadius: 0.016, stiffness: 0.95, gravityPower: 0.36, gravityDir: [0, -1, 0], dragForce: 0.52 },
      ],
    },
    {
      name: 'VestHemBack',
      center: jNode('hips'),
      colliderGroups: [1],
      joints: [
        { node: jNode('vestHemBack0'), hitRadius: 0.020, stiffness: 1.10, gravityPower: 0.34, gravityDir: [0, -1, 0], dragForce: 0.54 },
        { node: jNode('vestHemBack1'), hitRadius: 0.018, stiffness: 0.90, gravityPower: 0.38, gravityDir: [0, -1, 0], dragForce: 0.52 },
      ],
    },
  ];

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'tools/build-referee-glb.mjs (Skinned Female Snooker Referee VRM 1.0)',
    },
    extensionsUsed: ['VRMC_vrm', 'VRMC_springBone'],
    scene: 0,
    scenes: [{ name: 'RefereeScene', nodes: [0] }],
    nodes,
    materials: MATERIALS.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: m.color,
        roughnessFactor: m.roughness,
        metallicFactor: m.metallic,
      },
    })),
    meshes: [
      {
        name: 'RefereeOutfitMesh',
        primitives: bodyPrimitives,
      },
      {
        name: 'RefereeFaceMesh',
        primitives: [
          {
            attributes: {
              POSITION: fPos,
              NORMAL: fNorm,
              TEXCOORD_0: fUv,
              JOINTS_0: fJoints,
              WEIGHTS_0: fWeights,
            },
            indices: fIdx,
            material: MAT_INDEX.get('skin'),
            targets: faceTargets,
          },
        ],
        weights: [0, 0, 0],
        extras: { targetNames },
      },
    ],
    skins: [
      {
        name: 'RefereeSkeleton',
        skeleton: jNode('hips'),
        joints: skinJoints,
        inverseBindMatrices: accIbm,
      },
    ],
    buffers: [{ byteLength: offset }],
    bufferViews,
    accessors,
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: {
          name: 'Snooker Female Referee',
          version: '1.0.0',
          authors: ['snooker-first-person'],
          licenseUrl: 'https://vrm.dev/licenses/1.0/',
          avatarPermission: 'onlyAuthor',
          commercialUsage: 'personalNonCommercial',
        },
        humanoid: {
          humanBones,
        },
        lookAt: {
          offsetFromHeadBone: [0, 0.092, 0.078],
          type: 'bone',
          rangeMapHorizontalInner: { inputMaxValue: 90, outputScale: 10 },
          rangeMapHorizontalOuter: { inputMaxValue: 90, outputScale: 10 },
          rangeMapVerticalDown: { inputMaxValue: 90, outputScale: 10 },
          rangeMapVerticalUp: { inputMaxValue: 90, outputScale: 10 },
        },
        expressions: {
          preset: {
            blink: {
              isBinary: false,
              morphTargetBinds: [{ node: faceNodeIdx, index: 0, weight: 1 }],
            },
            happy: {
              isBinary: false,
              morphTargetBinds: [{ node: faceNodeIdx, index: 1, weight: 1 }],
            },
            neutral: {
              isBinary: false,
              morphTargetBinds: [{ node: faceNodeIdx, index: 2, weight: 1 }],
            },
          },
        },
      },
      VRMC_springBone: {
        specVersion: '1.0',
        colliders,
        colliderGroups,
        springs,
      },
    },
  };

  const jsonBuf = pad4(Buffer.from(JSON.stringify(gltfJson), 'utf8'), 0x20);
  const binBuf = Buffer.concat(chunks);
  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;

  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(GLB_VERSION, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(CHUNK_JSON, 4);

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuf.length, 0);
  binHeader.writeUInt32LE(CHUNK_BIN, 4);

  return {
    glb: Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]),
    stats: {
      joints: JOINT_DEFS.length,
      bodyPrimitives: bodyPrimitives.length,
      springs: springs.length,
      colliders: colliders.length,
    },
  };
}

function main() {
  const outIdx = process.argv.indexOf('--out');
  const outPath = outIdx >= 0 && process.argv[outIdx + 1]
    ? path.resolve(process.argv[outIdx + 1])
    : DEFAULT_OUT;
  const { glb, stats } = buildGLB();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, glb);
  console.log(
    `Built female referee GLB: ${path.relative(REPO_ROOT, outPath)} `
      + `(${(glb.length / 1024).toFixed(1)} KB, ${stats.joints} joints, `
      + `${stats.bodyPrimitives} body materials, ${stats.springs} spring chains, ${stats.colliders} colliders)`,
  );
}

main();
