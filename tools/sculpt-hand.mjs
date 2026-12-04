#!/usr/bin/env node
/**
 * Deterministic 1-pass Loop Subdivision + Anatomical Micro-Sculpting for the MIT WebXR left hand GLB.
 *
 * Input:  pristine 2,314-tri WebXR generic left hand GLB (tools/assets/left-hand-base.glb)
 * Output: 9,256-tri sculpted, watertight, UV-seam-preserving 25-bone rigged GLB (public/models/left-hand.glb)
 *
 * Usage:
 *   node tools/sculpt-hand.mjs
 *   node tools/sculpt-hand.mjs --in path/to/base.glb --out path/to/out.glb
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_IN = path.join(REPO_ROOT, 'tools/assets/left-hand-base.glb');
const DEFAULT_OUT = path.join(REPO_ROOT, 'public/models/left-hand.glb');

const EXPECTED_BASE_TRIS = 2314;
const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

const WRIST_TO_HAND_QUAT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-1, 0, 0),
  ),
);

const FINGER_SPECS = [
  {
    id: 'index',
    metacarpal: 'index-finger-metacarpal',
    proximal: 'index-finger-phalanx-proximal',
    intermediate: 'index-finger-phalanx-intermediate',
    distal: 'index-finger-phalanx-distal',
    tip: 'index-finger-tip',
    nailZ: -0.0146,
    nailHalfW: 0.0042,
    nailHalfL: 0.0044,
    tipLen: 0.0211,
  },
  {
    id: 'middle',
    metacarpal: 'middle-finger-metacarpal',
    proximal: 'middle-finger-phalanx-proximal',
    intermediate: 'middle-finger-phalanx-intermediate',
    distal: 'middle-finger-phalanx-distal',
    tip: 'middle-finger-tip',
    nailZ: -0.0156,
    nailHalfW: 0.0044,
    nailHalfL: 0.0046,
    tipLen: 0.0220,
  },
  {
    id: 'ring',
    metacarpal: 'ring-finger-metacarpal',
    proximal: 'ring-finger-phalanx-proximal',
    intermediate: 'ring-finger-phalanx-intermediate',
    distal: 'ring-finger-phalanx-distal',
    tip: 'ring-finger-tip',
    nailZ: -0.0150,
    nailHalfW: 0.0040,
    nailHalfL: 0.0043,
    tipLen: 0.0219,
  },
  {
    id: 'pinky',
    metacarpal: 'pinky-finger-metacarpal',
    proximal: 'pinky-finger-phalanx-proximal',
    intermediate: 'pinky-finger-phalanx-intermediate',
    distal: 'pinky-finger-phalanx-distal',
    tip: 'pinky-finger-tip',
    nailZ: -0.0132,
    nailHalfW: 0.0034,
    nailHalfL: 0.0038,
    tipLen: 0.0215,
  },
];

const THUMB_SPEC = {
  id: 'thumb',
  metacarpal: 'thumb-metacarpal',
  proximal: 'thumb-phalanx-proximal',
  distal: 'thumb-phalanx-distal',
  tip: 'thumb-tip',
  nailZ: -0.0168,
  nailHalfW: 0.0054,
  nailHalfL: 0.0050,
  tipLen: 0.0248,
};

function parseArgs(argv) {
  let inPath = DEFAULT_IN;
  let outPath = DEFAULT_OUT;
  let force = false;
  const positional = [];

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--in' && i + 1 < argv.length) {
      inPath = path.resolve(argv[++i]);
    } else if (arg === '--out' && i + 1 < argv.length) {
      outPath = path.resolve(argv[++i]);
    } else if (arg === '--force') {
      force = true;
    } else if (!arg.startsWith('--')) {
      positional.push(path.resolve(arg));
    }
  }

  if (positional.length >= 1) inPath = positional[0];
  if (positional.length >= 2) outPath = positional[1];
  return { inPath, outPath, force };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function readGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  if (magic !== GLB_MAGIC || version !== GLB_VERSION) {
    throw new Error(`Invalid GLB header in ${filePath}`);
  }

  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== CHUNK_JSON) {
    throw new Error(`Expected JSON chunk in ${filePath}`);
  }
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  const binHeaderOffset = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binHeaderOffset);
  const binType = buf.readUInt32LE(binHeaderOffset + 4);
  if (binType !== CHUNK_BIN) {
    throw new Error(`Expected BIN chunk in ${filePath}`);
  }
  const bin = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);
  return { json, bin };
}

function readAccessor(json, bin, accessorIndex) {
  const acc = json.accessors[accessorIndex];
  const bv = json.bufferViews[acc.bufferView];
  const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const compCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const elemCount = acc.count * compCount;
  const bytesPerComp = acc.componentType === 5126 ? 4 : acc.componentType === 5123 ? 2 : 1;
  const slice = bin.buffer.slice(
    bin.byteOffset + byteOffset,
    bin.byteOffset + byteOffset + elemCount * bytesPerComp,
  );
  if (acc.componentType === 5126) return new Float32Array(slice);
  if (acc.componentType === 5123) return new Uint16Array(slice);
  if (acc.componentType === 5121) return new Uint8Array(slice);
  throw new Error(`Unsupported accessor componentType ${acc.componentType}`);
}

function mergeWeightedSkins(entries) {
  const map = new Map();
  for (const { joints, weights, factor } of entries) {
    if (factor === 0) continue;
    for (let s = 0; s < 4; s++) {
      const w = weights[s] * factor;
      if (w <= 1e-8) continue;
      const j = joints[s];
      map.set(j, (map.get(j) ?? 0) + w);
    }
  }

  const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  let sum = 0;
  for (const [, w] of sorted) sum += w;
  if (sum <= 1e-8) {
    return { joints: [0, 0, 0, 0], weights: [1, 0, 0, 0] };
  }

  const outJ = [0, 0, 0, 0];
  const outW = [0, 0, 0, 0];
  for (let s = 0; s < sorted.length; s++) {
    outJ[s] = sorted[s][0];
    outW[s] = sorted[s][1] / sum;
  }
  return { joints: outJ, weights: outW };
}

function loopSubdivide(positions, uvs, joints, weights, indices) {
  const origVCount = positions.length / 3;
  const origTCount = indices.length / 3;

  const weldKeyMap = new Map();
  const vToWeld = new Int32Array(origVCount);
  const weldPos = [];
  const weldSkin = [];

  for (let i = 0; i < origVCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;
    let w = weldKeyMap.get(key);
    if (w === undefined) {
      w = weldPos.length / 3;
      weldKeyMap.set(key, w);
      weldPos.push(x, y, z);
      weldSkin.push({
        joints: [joints[i * 4], joints[i * 4 + 1], joints[i * 4 + 2], joints[i * 4 + 3]],
        weights: [weights[i * 4], weights[i * 4 + 1], weights[i * 4 + 2], weights[i * 4 + 3]],
      });
    }
    vToWeld[i] = w;
  }

  const weldCount = weldPos.length / 3;
  const weldEdgeMap = new Map();
  const neighbors = Array.from({ length: weldCount }, () => new Set());
  const boundaryNeighbors = Array.from({ length: weldCount }, () => new Set());

  const makeKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  for (let t = 0; t < origTCount; t++) {
    const wa = vToWeld[indices[t * 3]];
    const wb = vToWeld[indices[t * 3 + 1]];
    const wc = vToWeld[indices[t * 3 + 2]];

    const triEdges = [
      [wa, wb, wc],
      [wb, wc, wa],
      [wc, wa, wb],
    ];
    for (const [u, v, opp] of triEdges) {
      neighbors[u].add(v);
      neighbors[v].add(u);
      const k = makeKey(u, v);
      let edge = weldEdgeMap.get(k);
      if (!edge) {
        edge = { u: Math.min(u, v), v: Math.max(u, v), opps: [] };
        weldEdgeMap.set(k, edge);
      }
      edge.opps.push(opp);
    }
  }

  for (const edge of weldEdgeMap.values()) {
    if (edge.opps.length === 1) {
      boundaryNeighbors[edge.u].add(edge.v);
      boundaryNeighbors[edge.v].add(edge.u);
    }
  }

  const nextWeldPos = new Float32Array((weldCount + weldEdgeMap.size) * 3);
  const nextWeldSkin = new Array(weldCount + weldEdgeMap.size);

  for (let w = 0; w < weldCount; w++) {
    const bNbs = [...boundaryNeighbors[w]];
    if (bNbs.length >= 2) {
      const b0 = bNbs[0];
      const b1 = bNbs[1];
      nextWeldPos[w * 3] = 0.75 * weldPos[w * 3] + 0.125 * (weldPos[b0 * 3] + weldPos[b1 * 3]);
      nextWeldPos[w * 3 + 1] = 0.75 * weldPos[w * 3 + 1] + 0.125 * (weldPos[b0 * 3 + 1] + weldPos[b1 * 3 + 1]);
      nextWeldPos[w * 3 + 2] = 0.75 * weldPos[w * 3 + 2] + 0.125 * (weldPos[b0 * 3 + 2] + weldPos[b1 * 3 + 2]);
      nextWeldSkin[w] = mergeWeightedSkins([
        { ...weldSkin[w], factor: 0.75 },
        { ...weldSkin[b0], factor: 0.125 },
        { ...weldSkin[b1], factor: 0.125 },
      ]);
      continue;
    }

    const nbs = [...neighbors[w]];
    const n = nbs.length;
    const beta = n === 3 ? 3 / 16 : (1 / n) * (5 / 8 - Math.pow(3 / 8 + 0.25 * Math.cos((2 * Math.PI) / n), 2));
    const selfW = 1 - n * beta;

    let px = selfW * weldPos[w * 3];
    let py = selfW * weldPos[w * 3 + 1];
    let pz = selfW * weldPos[w * 3 + 2];
    const skinEntries = [{ ...weldSkin[w], factor: selfW }];

    for (const nb of nbs) {
      px += beta * weldPos[nb * 3];
      py += beta * weldPos[nb * 3 + 1];
      pz += beta * weldPos[nb * 3 + 2];
      skinEntries.push({ ...weldSkin[nb], factor: beta });
    }

    nextWeldPos[w * 3] = px;
    nextWeldPos[w * 3 + 1] = py;
    nextWeldPos[w * 3 + 2] = pz;
    nextWeldSkin[w] = mergeWeightedSkins(skinEntries);
  }

  let nextWeldIdx = weldCount;
  const weldEdgeToNewWeld = new Map();

  for (const [k, edge] of weldEdgeMap.entries()) {
    const newW = nextWeldIdx++;
    weldEdgeToNewWeld.set(k, newW);
    const { u, v, opps } = edge;

    if (opps.length === 2) {
      const o0 = opps[0];
      const o1 = opps[1];
      nextWeldPos[newW * 3] = 0.375 * (weldPos[u * 3] + weldPos[v * 3]) + 0.125 * (weldPos[o0 * 3] + weldPos[o1 * 3]);
      nextWeldPos[newW * 3 + 1] =
        0.375 * (weldPos[u * 3 + 1] + weldPos[v * 3 + 1]) + 0.125 * (weldPos[o0 * 3 + 1] + weldPos[o1 * 3 + 1]);
      nextWeldPos[newW * 3 + 2] =
        0.375 * (weldPos[u * 3 + 2] + weldPos[v * 3 + 2]) + 0.125 * (weldPos[o0 * 3 + 2] + weldPos[o1 * 3 + 2]);
      nextWeldSkin[newW] = mergeWeightedSkins([
        { ...weldSkin[u], factor: 0.375 },
        { ...weldSkin[v], factor: 0.375 },
        { ...weldSkin[o0], factor: 0.125 },
        { ...weldSkin[o1], factor: 0.125 },
      ]);
    } else {
      nextWeldPos[newW * 3] = 0.5 * (weldPos[u * 3] + weldPos[v * 3]);
      nextWeldPos[newW * 3 + 1] = 0.5 * (weldPos[u * 3 + 1] + weldPos[v * 3 + 1]);
      nextWeldPos[newW * 3 + 2] = 0.5 * (weldPos[u * 3 + 2] + weldPos[v * 3 + 2]);
      nextWeldSkin[newW] = mergeWeightedSkins([
        { ...weldSkin[u], factor: 0.5 },
        { ...weldSkin[v], factor: 0.5 },
      ]);
    }
  }

  const outRawToWeld = [];
  const outUvs = [];

  for (let i = 0; i < origVCount; i++) {
    outRawToWeld.push(vToWeld[i]);
    outUvs.push(uvs[i * 2], uvs[i * 2 + 1]);
  }

  const rawEdgeMidMap = new Map();
  const getRawMidpoint = (i0, i1) => {
    const rk = makeKey(i0, i1);
    let midRaw = rawEdgeMidMap.get(rk);
    if (midRaw !== undefined) return midRaw;

    const wk = makeKey(vToWeld[i0], vToWeld[i1]);
    const midWeld = weldEdgeToNewWeld.get(wk);
    midRaw = outRawToWeld.length;
    rawEdgeMidMap.set(rk, midRaw);
    outRawToWeld.push(midWeld);
    outUvs.push(0.5 * (uvs[i0 * 2] + uvs[i1 * 2]), 0.5 * (uvs[i0 * 2 + 1] + uvs[i1 * 2 + 1]));
    return midRaw;
  };

  const outIndices = new Uint16Array(origTCount * 4 * 3);
  let cursor = 0;
  for (let t = 0; t < origTCount; t++) {
    const a = indices[t * 3];
    const b = indices[t * 3 + 1];
    const c = indices[t * 3 + 2];
    const mab = getRawMidpoint(a, b);
    const mbc = getRawMidpoint(b, c);
    const mca = getRawMidpoint(c, a);

    outIndices[cursor++] = a;
    outIndices[cursor++] = mab;
    outIndices[cursor++] = mca;

    outIndices[cursor++] = mab;
    outIndices[cursor++] = b;
    outIndices[cursor++] = mbc;

    outIndices[cursor++] = mca;
    outIndices[cursor++] = mbc;
    outIndices[cursor++] = c;

    outIndices[cursor++] = mab;
    outIndices[cursor++] = mbc;
    outIndices[cursor++] = mca;
  }

  return {
    weldCount: nextWeldIdx,
    weldPos: nextWeldPos,
    weldSkin: nextWeldSkin,
    rawToWeld: Int32Array.from(outRawToWeld),
    uvs: Float32Array.from(outUvs),
    indices: outIndices,
  };
}

function computeWeldedAngleNormals(weldCount, weldPos, rawToWeld, indices) {
  const weldNorm = new Float32Array(weldCount * 3);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const eAB = new THREE.Vector3();
  const eAC = new THREE.Vector3();
  const eBA = new THREE.Vector3();
  const eBC = new THREE.Vector3();
  const eCA = new THREE.Vector3();
  const eCB = new THREE.Vector3();
  const fn = new THREE.Vector3();

  for (let t = 0; t < indices.length; t += 3) {
    const wa = rawToWeld[indices[t]];
    const wb = rawToWeld[indices[t + 1]];
    const wc = rawToWeld[indices[t + 2]];

    vA.set(weldPos[wa * 3], weldPos[wa * 3 + 1], weldPos[wa * 3 + 2]);
    vB.set(weldPos[wb * 3], weldPos[wb * 3 + 1], weldPos[wb * 3 + 2]);
    vC.set(weldPos[wc * 3], weldPos[wc * 3 + 1], weldPos[wc * 3 + 2]);

    eAB.subVectors(vB, vA);
    eAC.subVectors(vC, vA);
    fn.crossVectors(eAB, eAC);
    const fnLen = fn.length();
    if (fnLen < 1e-12) continue;
    fn.divideScalar(fnLen);

    eBA.subVectors(vA, vB);
    eBC.subVectors(vC, vB);
    eCA.subVectors(vA, vC);
    eCB.subVectors(vB, vC);

    const angA = Math.acos(clamp(eAB.normalize().dot(eAC.normalize()), -1, 1));
    const angB = Math.acos(clamp(eBA.normalize().dot(eBC.normalize()), -1, 1));
    const angC = Math.acos(clamp(eCA.normalize().dot(eCB.normalize()), -1, 1));

    weldNorm[wa * 3] += fn.x * angA;
    weldNorm[wa * 3 + 1] += fn.y * angA;
    weldNorm[wa * 3 + 2] += fn.z * angA;

    weldNorm[wb * 3] += fn.x * angB;
    weldNorm[wb * 3 + 1] += fn.y * angB;
    weldNorm[wb * 3 + 2] += fn.z * angB;

    weldNorm[wc * 3] += fn.x * angC;
    weldNorm[wc * 3 + 1] += fn.y * angC;
    weldNorm[wc * 3 + 2] += fn.z * angC;
  }

  for (let w = 0; w < weldCount; w++) {
    const nx = weldNorm[w * 3];
    const ny = weldNorm[w * 3 + 1];
    const nz = weldNorm[w * 3 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    weldNorm[w * 3] = nx / len;
    weldNorm[w * 3 + 1] = ny / len;
    weldNorm[w * 3 + 2] = nz / len;
  }
  return weldNorm;
}

function weightSumForSet(skin, indexSet) {
  let sum = 0;
  for (let s = 0; s < 4; s++) {
    if (indexSet.has(skin.joints[s])) sum += skin.weights[s];
  }
  return sum;
}

function sculptHandAnatomy(subdiv, json) {
  const { weldCount, weldPos, weldSkin, rawToWeld, indices } = subdiv;
  const baseNorm = computeWeldedAngleNormals(weldCount, weldPos, rawToWeld, indices);

  const skinJoints = json.skins[0].joints;
  const jointNameToIdx = new Map();
  const jointPos = new Map();
  const jointQuat = new Map();
  const jointInvQuat = new Map();

  for (let i = 0; i < skinJoints.length; i++) {
    const node = json.nodes[skinJoints[i]];
    jointNameToIdx.set(node.name, i);
    const p = new THREE.Vector3(...(node.translation ?? [0, 0, 0]));
    const q = new THREE.Quaternion(...(node.rotation ?? [0, 0, 0, 1])).normalize();
    jointPos.set(node.name, p);
    jointQuat.set(node.name, q);
    jointInvQuat.set(node.name, q.clone().invert());
  }

  const wristPos = jointPos.get('wrist');
  const invWristQ = jointInvQuat.get('wrist');
  const toHandQ = WRIST_TO_HAND_QUAT.clone().multiply(invWristQ);
  const fromHandQ = toHandQ.clone().invert();

  const handDorsalWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(fromHandQ).normalize();

  const mcpHandPos = ['pinky', 'ring', 'middle', 'index'].map((id) => {
    const p = jointPos.get(`${id}-finger-phalanx-proximal`);
    return p.clone().sub(wristPos).applyQuaternion(toHandQ);
  });

  const dorsalHandJointSet = new Set([
    jointNameToIdx.get('wrist'),
    ...FINGER_SPECS.map((f) => jointNameToIdx.get(f.metacarpal)),
    ...FINGER_SPECS.map((f) => jointNameToIdx.get(f.proximal)),
  ]);

  const fingerSets = FINGER_SPECS.map((spec) => {
    const pProx = jointPos.get(spec.proximal);
    const pInter = jointPos.get(spec.intermediate);
    const pDist = jointPos.get(spec.distal);
    return {
      ...spec,
      allSet: new Set([
        jointNameToIdx.get(spec.proximal),
        jointNameToIdx.get(spec.intermediate),
        jointNameToIdx.get(spec.distal),
        jointNameToIdx.get(spec.tip),
      ]),
      mcpSet: new Set([
        jointNameToIdx.get(spec.metacarpal),
        jointNameToIdx.get(spec.proximal),
      ]),
      distalSet: new Set([
        jointNameToIdx.get(spec.distal),
        jointNameToIdx.get(spec.tip),
      ]),
      proxLen: pProx.distanceTo(pInter),
      interLen: pInter.distanceTo(pDist),
    };
  });

  const thumbAllSet = new Set([
    jointNameToIdx.get(THUMB_SPEC.proximal),
    jointNameToIdx.get(THUMB_SPEC.distal),
    jointNameToIdx.get(THUMB_SPEC.tip),
  ]);
  const thumbDistalSet = new Set([
    jointNameToIdx.get(THUMB_SPEC.distal),
    jointNameToIdx.get(THUMB_SPEC.tip),
  ]);
  const thumbProxLen = jointPos.get(THUMB_SPEC.proximal).distanceTo(jointPos.get(THUMB_SPEC.distal));

  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const hp = new THREE.Vector3();
  const hn = new THREE.Vector3();
  const lp = new THREE.Vector3();
  const ln = new THREE.Vector3();
  const disp = new THREE.Vector3();
  const localDisp = new THREE.Vector3();

  let maxDisp = 0;

  for (let w = 0; w < weldCount; w++) {
    p.set(weldPos[w * 3], weldPos[w * 3 + 1], weldPos[w * 3 + 2]);
    n.set(baseNorm[w * 3], baseNorm[w * 3 + 1], baseNorm[w * 3 + 2]);
    disp.set(0, 0, 0);

    hp.copy(p).sub(wristPos).applyQuaternion(toHandQ);
    hn.copy(n).applyQuaternion(toHandQ).normalize();

    // Preserve wrist seam boundary verbatim so DynamicBentArm joins flush.
    const wristMask = smoothstep(0.009, 0.022, hp.x);
    if (wristMask <= 1e-4) continue;

    const skin = weldSkin[w];

    const handBackW = smoothstep(0.35, 0.80, weightSumForSet(skin, dorsalHandJointSet));
    const metacarpalZone = smoothstep(0.015, 0.036, hp.x) * (1 - smoothstep(0.072, 0.094, hp.x));
    const dorsalMask = smoothstep(0.32, 0.78, hn.y);
    if (handBackW > 0.01 && metacarpalZone > 0.01 && dorsalMask > 0.01) {
      let tendonRidge = 0;
      const fanT = clamp((hp.x - 0.008) / 0.080, 0.24, 1.0);
      for (let k = 0; k < mcpHandPos.length; k++) {
        const tz = mcpHandPos[k].z * fanT;
        const dz = hp.z - tz;
        tendonRidge = Math.max(tendonRidge, Math.exp(-Math.pow(dz / 0.0042, 2)));
      }
      const env = handBackW * metacarpalZone * dorsalMask;
      const tendonDelta = (0.00045 * tendonRidge - 0.00025 * (1 - tendonRidge)) * env;
      disp.addScaledVector(handDorsalWorld, tendonDelta);
    }

    for (const f of fingerSets) {
      const fWeight = smoothstep(0.45, 0.85, weightSumForSet(skin, f.allSet));
      const mcpWeight = smoothstep(0.35, 0.78, weightSumForSet(skin, f.mcpSet));

      if (mcpWeight > 0.01) {
        const q = jointQuat.get(f.proximal);
        const invQ = jointInvQuat.get(f.proximal);
        lp.copy(p).sub(jointPos.get(f.proximal)).applyQuaternion(invQ);
        ln.copy(n).applyQuaternion(invQ).normalize();
        const dorsal = smoothstep(0.18, 0.75, ln.y);
        if (dorsal > 0.01) {
          const g = Math.exp(-Math.pow(lp.z / 0.0088, 2) - Math.pow(lp.x / 0.0072, 2));
          localDisp.set(0, 0.00055 * g * dorsal * mcpWeight, 0).applyQuaternion(q);
          disp.add(localDisp);
        }
      }

      if (fWeight <= 0.01) continue;

      {
        const q = jointQuat.get(f.proximal);
        const invQ = jointInvQuat.get(f.proximal);
        lp.copy(p).sub(jointPos.get(f.proximal)).applyQuaternion(invQ);
        const u = -lp.z / f.proxLen;
        if (u > 0.16 && u < 0.84) {
          const r = Math.hypot(lp.x, lp.y);
          if (r > 1e-4) {
            const wEnv = Math.pow(Math.sin(((u - 0.16) / 0.68) * Math.PI), 1.55) * fWeight;
            const latScale = -0.00045 * wEnv;
            const vertScale = (lp.y >= 0 ? -0.00032 : -0.00022) * wEnv;
            localDisp.set((lp.x / r) * latScale, (lp.y / r) * vertScale, 0).applyQuaternion(q);
            disp.add(localDisp);
          }
        }
      }

      {
        const q = jointQuat.get(f.intermediate);
        const invQ = jointInvQuat.get(f.intermediate);
        lp.copy(p).sub(jointPos.get(f.intermediate)).applyQuaternion(invQ);
        ln.copy(n).applyQuaternion(invQ).normalize();

        const pipG = Math.exp(-Math.pow(lp.z / 0.0066, 2));
        if (pipG > 0.02) {
          const dorsal = smoothstep(0.18, 0.74, ln.y);
          const lat = smoothstep(0.25, 0.82, Math.abs(ln.x));
          const xFlare = Math.sign(lp.x) * 0.00020 * pipG * lat * fWeight;
          const yBump = 0.00042 * pipG * dorsal * Math.exp(-Math.pow(lp.x / 0.0068, 2)) * fWeight;
          localDisp.set(xFlare, yBump, 0).applyQuaternion(q);
          disp.add(localDisp);
        }

        const u = -lp.z / f.interLen;
        if (u > 0.18 && u < 0.82) {
          const r = Math.hypot(lp.x, lp.y);
          if (r > 1e-4) {
            const wEnv = Math.pow(Math.sin(((u - 0.18) / 0.64) * Math.PI), 1.55) * fWeight;
            const latScale = -0.00042 * wEnv;
            const vertScale = (lp.y >= 0 ? -0.00030 : -0.00020) * wEnv;
            localDisp.set((lp.x / r) * latScale, (lp.y / r) * vertScale, 0).applyQuaternion(q);
            disp.add(localDisp);
          }
        }
      }

      const distW = smoothstep(0.35, 0.80, weightSumForSet(skin, f.distalSet));
      {
        const q = jointQuat.get(f.distal);
        const invQ = jointInvQuat.get(f.distal);
        lp.copy(p).sub(jointPos.get(f.distal)).applyQuaternion(invQ);
        ln.copy(n).applyQuaternion(invQ).normalize();

        const dipG = Math.exp(-Math.pow(lp.z / 0.0052, 2));
        if (dipG > 0.02) {
          const dorsal = smoothstep(0.20, 0.75, ln.y);
          const lat = smoothstep(0.30, 0.85, Math.abs(ln.x));
          localDisp
            .set(
              Math.sign(lp.x) * 0.00010 * dipG * lat * fWeight,
              0.00028 * dipG * dorsal * Math.exp(-Math.pow(lp.x / 0.0058, 2)) * fWeight,
              0,
            )
            .applyQuaternion(q);
          disp.add(localDisp);
        }

        if (distW > 0.01 && lp.z < -0.002) {
          const uTip = clamp(-lp.z / f.tipLen, 0, 1);

          const dorsal = smoothstep(0.28, 0.76, ln.y);
          if (dorsal > 0.01) {
            const sN = Math.abs(lp.x) / f.nailHalfW;
            const uN = (lp.z - f.nailZ) / f.nailHalfL;
            const bedMask =
              (1 - smoothstep(0.68, 1.04, sN)) * (1 - smoothstep(0.66, 1.06, Math.abs(uN)));
            const foldRim =
              Math.exp(-Math.pow((sN - 1.05) / 0.24, 2)) * (1 - smoothstep(0.85, 1.18, Math.abs(uN)));
            const nailDelta = (-0.00025 * bedMask + 0.00009 * foldRim) * dorsal * distW;
            localDisp.set(0, nailDelta, 0).applyQuaternion(q);
            disp.add(localDisp);
          }

          const volar = smoothstep(0.22, 0.75, -ln.y);
          if (volar > 0.01 && uTip > 0.28 && uTip < 0.94) {
            const padEnv = Math.pow(Math.sin(((uTip - 0.28) / 0.66) * Math.PI), 1.35);
            localDisp.set(0, -0.00035 * padEnv * volar * distW, 0).applyQuaternion(q);
            disp.add(localDisp);
          }

          if (uTip > 0.62) {
            const taper = smoothstep(0.62, 0.96, uTip) * 0.055 * distW;
            localDisp.set(-lp.x * taper, 0, 0).applyQuaternion(q);
            disp.add(localDisp);
          }
        }
      }
    }

    const thumbW = smoothstep(0.45, 0.85, weightSumForSet(skin, thumbAllSet));
    if (thumbW > 0.01) {
      {
        const q = jointQuat.get(THUMB_SPEC.proximal);
        const invQ = jointInvQuat.get(THUMB_SPEC.proximal);
        lp.copy(p).sub(jointPos.get(THUMB_SPEC.proximal)).applyQuaternion(invQ);
        ln.copy(n).applyQuaternion(invQ).normalize();

        const mcpG = Math.exp(-Math.pow(lp.z / 0.0085, 2) - Math.pow(lp.x / 0.0085, 2));
        const dorsal = smoothstep(0.20, 0.75, ln.y);
        if (mcpG > 0.02 && dorsal > 0.01) {
          localDisp.set(0, 0.00036 * mcpG * dorsal * thumbW, 0).applyQuaternion(q);
          disp.add(localDisp);
        }

        const u = -lp.z / thumbProxLen;
        if (u > 0.20 && u < 0.80) {
          const r = Math.hypot(lp.x, lp.y);
          if (r > 1e-4) {
            const wEnv = Math.pow(Math.sin(((u - 0.20) / 0.60) * Math.PI), 1.5) * thumbW;
            localDisp
              .set((lp.x / r) * -0.00034 * wEnv, (lp.y / r) * -0.00024 * wEnv, 0)
              .applyQuaternion(q);
            disp.add(localDisp);
          }
        }
      }

      const tDistW = smoothstep(0.35, 0.80, weightSumForSet(skin, thumbDistalSet));
      {
        const q = jointQuat.get(THUMB_SPEC.distal);
        const invQ = jointInvQuat.get(THUMB_SPEC.distal);
        lp.copy(p).sub(jointPos.get(THUMB_SPEC.distal)).applyQuaternion(invQ);
        ln.copy(n).applyQuaternion(invQ).normalize();

        const ipG = Math.exp(-Math.pow(lp.z / 0.0062, 2));
        const dorsal = smoothstep(0.22, 0.75, ln.y);
        if (ipG > 0.02 && dorsal > 0.01) {
          localDisp
            .set(0, 0.00030 * ipG * dorsal * Math.exp(-Math.pow(lp.x / 0.0075, 2)) * thumbW, 0)
            .applyQuaternion(q);
          disp.add(localDisp);
        }

        if (tDistW > 0.01 && lp.z < -0.003) {
          const uTip = clamp(-lp.z / THUMB_SPEC.tipLen, 0, 1);

          if (dorsal > 0.01) {
            const sN = Math.abs(lp.x) / THUMB_SPEC.nailHalfW;
            const uN = (lp.z - THUMB_SPEC.nailZ) / THUMB_SPEC.nailHalfL;
            const bedMask =
              (1 - smoothstep(0.68, 1.04, sN)) * (1 - smoothstep(0.66, 1.06, Math.abs(uN)));
            localDisp.set(0, -0.00024 * bedMask * dorsal * tDistW, 0).applyQuaternion(q);
            disp.add(localDisp);
          }

          const volar = smoothstep(0.22, 0.75, -ln.y);
          if (volar > 0.01 && uTip > 0.28 && uTip < 0.94) {
            const padEnv = Math.pow(Math.sin(((uTip - 0.28) / 0.66) * Math.PI), 1.35);
            localDisp.set(0, -0.00034 * padEnv * volar * tDistW, 0).applyQuaternion(q);
            disp.add(localDisp);
          }

          if (uTip > 0.66) {
            const taper = smoothstep(0.66, 0.96, uTip) * 0.045 * tDistW;
            localDisp.set(-lp.x * taper, 0, 0).applyQuaternion(q);
            disp.add(localDisp);
          }
        }
      }
    }

    disp.multiplyScalar(wristMask);
    const dLen = disp.length();
    if (dLen > 0.0011) {
      disp.multiplyScalar(0.0011 / dLen);
    }
    if (dLen > maxDisp) maxDisp = Math.min(dLen, 0.0011);

    weldPos[w * 3] += disp.x;
    weldPos[w * 3 + 1] += disp.y;
    weldPos[w * 3 + 2] += disp.z;
  }

  return { maxDispMm: maxDisp * 1000 };
}

function buildPoseCorrectiveTargets(subdiv, json, baseNorm) {
  const { weldCount, weldPos, weldSkin, rawToWeld } = subdiv;
  const skinJoints = json.skins[0].joints;
  const jointNameToIdx = new Map();
  const jointPos = new Map();
  const jointQuat = new Map();
  const jointInvQuat = new Map();

  for (let i = 0; i < skinJoints.length; i++) {
    const node = json.nodes[skinJoints[i]];
    jointNameToIdx.set(node.name, i);
    const p = new THREE.Vector3(...(node.translation ?? [0, 0, 0]));
    const q = new THREE.Quaternion(...(node.rotation ?? [0, 0, 0, 1])).normalize();
    jointPos.set(node.name, p);
    jointQuat.set(node.name, q);
    jointInvQuat.set(node.name, q.clone().invert());
  }

  const wristPos = jointPos.get('wrist');
  const invWristQ = jointInvQuat.get('wrist');
  const toHandQ = WRIST_TO_HAND_QUAT.clone().multiply(invWristQ);
  const fromHandQ = toHandQ.clone().invert();

  const fingerSets = FINGER_SPECS.map((spec) => ({
    ...spec,
    allSet: new Set([
      jointNameToIdx.get(spec.proximal),
      jointNameToIdx.get(spec.intermediate),
      jointNameToIdx.get(spec.distal),
      jointNameToIdx.get(spec.tip),
    ]),
    distalSet: new Set([
      jointNameToIdx.get(spec.distal),
      jointNameToIdx.get(spec.tip),
    ]),
  }));

  const thumbBaseSet = new Set([
    jointNameToIdx.get(THUMB_SPEC.metacarpal),
    jointNameToIdx.get(THUMB_SPEC.proximal),
    jointNameToIdx.get('index-finger-metacarpal'),
  ]);
  const thumbDistalSet = new Set([
    jointNameToIdx.get(THUMB_SPEC.distal),
    jointNameToIdx.get(THUMB_SPEC.tip),
  ]);
  const hypothenarSet = new Set([
    jointNameToIdx.get('wrist'),
    jointNameToIdx.get('pinky-finger-metacarpal'),
    jointNameToIdx.get('ring-finger-metacarpal'),
  ]);

  const pipWeld = new Float32Array(weldCount * 3);
  const thumbWeld = new Float32Array(weldCount * 3);
  const padWeld = new Float32Array(weldCount * 3);

  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const hp = new THREE.Vector3();
  const hn = new THREE.Vector3();
  const lp = new THREE.Vector3();
  const ln = new THREE.Vector3();
  const dPip = new THREE.Vector3();
  const dThumb = new THREE.Vector3();
  const dPad = new THREE.Vector3();
  const localDisp = new THREE.Vector3();

  for (let w = 0; w < weldCount; w++) {
    p.set(weldPos[w * 3], weldPos[w * 3 + 1], weldPos[w * 3 + 2]);
    n.set(baseNorm[w * 3], baseNorm[w * 3 + 1], baseNorm[w * 3 + 2]);
    hp.copy(p).sub(wristPos).applyQuaternion(toHandQ);
    hn.copy(n).applyQuaternion(toHandQ).normalize();

    const wristMask = smoothstep(0.012, 0.026, hp.x);
    if (wristMask <= 1e-4) continue;

    const skin = weldSkin[w];
    dPip.set(0, 0, 0);
    dThumb.set(0, 0, 0);
    dPad.set(0, 0, 0);

    for (const f of fingerSets) {
      const fW = smoothstep(0.42, 0.84, weightSumForSet(skin, f.allSet));
      if (fW > 0.01) {
        const qInter = jointQuat.get(f.intermediate);
        const invInter = jointInvQuat.get(f.intermediate);
        lp.copy(p).sub(jointPos.get(f.intermediate)).applyQuaternion(invInter);
        ln.copy(n).applyQuaternion(invInter).normalize();
        const pipG = Math.exp(-Math.pow(lp.z / 0.0068, 2));
        if (pipG > 0.02) {
          const dorsal = smoothstep(0.15, 0.72, ln.y);
          const volar = smoothstep(0.22, 0.78, -ln.y);
          const lat = smoothstep(0.25, 0.82, Math.abs(ln.x));
          const yDelta = (0.00058 * dorsal + 0.00042 * volar) * pipG * fW;
          const xDelta = Math.sign(lp.x) * 0.00022 * lat * pipG * fW;
          localDisp.set(xDelta, yDelta, 0).applyQuaternion(qInter);
          dPip.add(localDisp);
        }

        const qDist = jointQuat.get(f.distal);
        const invDist = jointInvQuat.get(f.distal);
        lp.copy(p).sub(jointPos.get(f.distal)).applyQuaternion(invDist);
        ln.copy(n).applyQuaternion(invDist).normalize();
        const dipG = Math.exp(-Math.pow(lp.z / 0.0054, 2));
        if (dipG > 0.02) {
          const dorsal = smoothstep(0.18, 0.74, ln.y);
          const volar = smoothstep(0.24, 0.78, -ln.y);
          localDisp.set(0, (0.00032 * dorsal + 0.00024 * volar) * dipG * fW, 0).applyQuaternion(qDist);
          dPip.add(localDisp);
        }

        const distW = smoothstep(0.35, 0.80, weightSumForSet(skin, f.distalSet));
        if (distW > 0.01 && lp.z < -0.004) {
          const uTip = clamp(-lp.z / f.tipLen, 0, 1);
          const volar = smoothstep(0.18, 0.74, -ln.y);
          const lat = smoothstep(0.25, 0.85, Math.abs(ln.x));
          if (uTip > 0.30 && uTip < 0.96) {
            const padEnv = Math.pow(Math.sin(((uTip - 0.30) / 0.66) * Math.PI), 1.2) * distW;
            localDisp
              .set(Math.sign(lp.x) * 0.00026 * lat * padEnv, 0.00048 * volar * padEnv, 0)
              .applyQuaternion(qDist);
            dPad.add(localDisp);
          }
        }
      }
    }

    const thBaseW = smoothstep(0.30, 0.78, weightSumForSet(skin, thumbBaseSet));
    if (thBaseW > 0.01) {
      const qMeta = jointQuat.get(THUMB_SPEC.metacarpal);
      const invMeta = jointInvQuat.get(THUMB_SPEC.metacarpal);
      lp.copy(p).sub(jointPos.get(THUMB_SPEC.metacarpal)).applyQuaternion(invMeta);
      ln.copy(n).applyQuaternion(invMeta).normalize();
      const thenarG = Math.exp(-Math.pow((lp.z + 0.018) / 0.018, 2) - Math.pow(lp.x / 0.018, 2));
      const volar = smoothstep(0.10, 0.72, -ln.y);
      if (thenarG > 0.02 && volar > 0.01) {
        localDisp.set(0, -0.00082 * thenarG * volar * thBaseW, 0).applyQuaternion(qMeta);
        dThumb.add(localDisp);
      }

      const webZone =
        smoothstep(0.028, 0.052, hp.x)
        * (1 - smoothstep(0.080, 0.102, hp.x))
        * smoothstep(0.006, 0.024, hp.z);
      const dorsalWeb = smoothstep(0.18, 0.75, hn.y);
      if (webZone > 0.02 && dorsalWeb > 0.01) {
        localDisp.set(0, 0.00068 * webZone * dorsalWeb * thBaseW, 0.00022 * webZone * thBaseW).applyQuaternion(fromHandQ);
        dThumb.add(localDisp);
      }
    }

    const tDistW = smoothstep(0.35, 0.80, weightSumForSet(skin, thumbDistalSet));
    if (tDistW > 0.01) {
      const qTD = jointQuat.get(THUMB_SPEC.distal);
      const invTD = jointInvQuat.get(THUMB_SPEC.distal);
      lp.copy(p).sub(jointPos.get(THUMB_SPEC.distal)).applyQuaternion(invTD);
      ln.copy(n).applyQuaternion(invTD).normalize();
      if (lp.z < -0.004) {
        const uTip = clamp(-lp.z / THUMB_SPEC.tipLen, 0, 1);
        const volar = smoothstep(0.18, 0.74, -ln.y);
        const lat = smoothstep(0.25, 0.85, Math.abs(ln.x));
        if (uTip > 0.28 && uTip < 0.96) {
          const padEnv = Math.pow(Math.sin(((uTip - 0.28) / 0.68) * Math.PI), 1.2) * tDistW;
          localDisp
            .set(Math.sign(lp.x) * 0.00024 * lat * padEnv, 0.00044 * volar * padEnv, 0)
            .applyQuaternion(qTD);
          dPad.add(localDisp);
        }
      }
    }

    const hypoW = smoothstep(0.35, 0.80, weightSumForSet(skin, hypothenarSet));
    if (hypoW > 0.01) {
      const hypoZone =
        smoothstep(0.014, 0.032, hp.x)
        * (1 - smoothstep(0.068, 0.090, hp.x))
        * smoothstep(-0.004, -0.022, hp.z);
      const bottomMask = smoothstep(0.25, 0.78, -hn.y);
      if (hypoZone > 0.02 && bottomMask > 0.01) {
        localDisp.set(0, 0.00055 * hypoZone * bottomMask * hypoW, -0.00022 * hypoZone * bottomMask * hypoW).applyQuaternion(fromHandQ);
        dPad.add(localDisp);
      }
    }

    const cap = (v) => {
      v.multiplyScalar(wristMask);
      const l = v.length();
      if (l > 0.0012) v.multiplyScalar(0.0012 / l);
    };
    cap(dPip);
    cap(dThumb);
    cap(dPad);

    pipWeld[w * 3] = dPip.x;
    pipWeld[w * 3 + 1] = dPip.y;
    pipWeld[w * 3 + 2] = dPip.z;

    thumbWeld[w * 3] = dThumb.x;
    thumbWeld[w * 3 + 1] = dThumb.y;
    thumbWeld[w * 3 + 2] = dThumb.z;

    padWeld[w * 3] = dPad.x;
    padWeld[w * 3 + 1] = dPad.y;
    padWeld[w * 3 + 2] = dPad.z;
  }

  const expand = (weldArr) => {
    const out = new Float32Array(rawToWeld.length * 3);
    for (let i = 0; i < rawToWeld.length; i++) {
      const w = rawToWeld[i];
      out[i * 3] = weldArr[w * 3];
      out[i * 3 + 1] = weldArr[w * 3 + 1];
      out[i * 3 + 2] = weldArr[w * 3 + 2];
    }
    return out;
  };

  return [
    { name: 'pip_flex_corrective', positions: expand(pipWeld) },
    { name: 'thumb_oppose_corrective', positions: expand(thumbWeld) },
    { name: 'pad_contact_corrective', positions: expand(padWeld) },
  ];
}

function pad4(buf, padByte) {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  const pad = Buffer.alloc(4 - rem, padByte);
  return Buffer.concat([buf, pad]);
}

function computeVec3MinMax(arr) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < arr.length; i += 3) {
    for (let c = 0; c < 3; c++) {
      const val = arr[i + c];
      if (val < min[c]) min[c] = val;
      if (val > max[c]) max[c] = val;
    }
  }
  return { min, max };
}

function buildGLB(srcJson, srcBin, outArrays) {
  const { positions, normals, uvs, joints, weights, indices, morphTargets = [] } = outArrays;
  const vCount = positions.length / 3;

  // Preserve original inverseBindMatrices bytes verbatim.
  const ibmAccessorIdx = srcJson.skins[0].inverseBindMatrices;
  const ibmAcc = srcJson.accessors[ibmAccessorIdx];
  const ibmBv = srcJson.bufferViews[ibmAcc.bufferView];
  const ibmStart = (ibmBv.byteOffset ?? 0) + (ibmAcc.byteOffset ?? 0);
  const ibmBytes = Buffer.from(srcBin.subarray(ibmStart, ibmStart + ibmAcc.count * 16 * 4));

  const chunks = [];
  const bufferViews = [];
  let offset = 0;

  function appendView(typedArrayOrBuf, target) {
    const raw = Buffer.isBuffer(typedArrayOrBuf)
      ? typedArrayOrBuf
      : Buffer.from(typedArrayOrBuf.buffer, typedArrayOrBuf.byteOffset, typedArrayOrBuf.byteLength);
    const padded = pad4(raw, 0x00);
    const bv = {
      buffer: 0,
      byteOffset: offset,
      byteLength: raw.length,
    };
    if (target !== undefined) bv.target = target;
    bufferViews.push(bv);
    chunks.push(padded);
    offset += padded.length;
    return bufferViews.length - 1;
  }

  const bvPos = appendView(positions, 34962);
  const bvNorm = appendView(normals, 34962);
  const bvUv = appendView(uvs, 34962);
  const bvJoints = appendView(joints, 34962);
  const bvWeights = appendView(weights, 34962);
  const bvIndices = appendView(indices, 34963);
  const bvIbm = appendView(ibmBytes, undefined);

  const { min: posMin, max: posMax } = computeVec3MinMax(positions);
  const accessors = [
    { bufferView: bvPos, componentType: 5126, count: vCount, type: 'VEC3', min: posMin, max: posMax },
    { bufferView: bvNorm, componentType: 5126, count: vCount, type: 'VEC3' },
    { bufferView: bvUv, componentType: 5126, count: vCount, type: 'VEC2' },
    { bufferView: bvJoints, componentType: 5121, count: vCount, type: 'VEC4' },
    { bufferView: bvWeights, componentType: 5126, count: vCount, type: 'VEC4' },
    { bufferView: bvIndices, componentType: 5123, count: indices.length, type: 'SCALAR' },
    { bufferView: bvIbm, componentType: 5126, count: ibmAcc.count, type: 'MAT4' },
  ];

  const primTargets = [];
  const targetNames = [];
  for (const mt of morphTargets) {
    const bvMt = appendView(mt.positions, 34962);
    const { min, max } = computeVec3MinMax(mt.positions);
    const accIdx = accessors.length;
    accessors.push({ bufferView: bvMt, componentType: 5126, count: vCount, type: 'VEC3', min, max });
    primTargets.push({ POSITION: accIdx });
    targetNames.push(mt.name);
  }

  const outJson = structuredClone(srcJson);
  outJson.asset = {
    version: '2.0',
    generator: 'tools/sculpt-hand.mjs (Loop subdivision + anatomical micro-sculpt + PSD morph targets)',
  };
  outJson.buffers = [{ byteLength: offset }];
  outJson.bufferViews = bufferViews;
  outJson.accessors = accessors;

  outJson.meshes[0].primitives[0].attributes = {
    POSITION: 0,
    NORMAL: 1,
    TEXCOORD_0: 2,
    JOINTS_0: 3,
    WEIGHTS_0: 4,
  };
  outJson.meshes[0].primitives[0].indices = 5;
  if (primTargets.length > 0) {
    outJson.meshes[0].primitives[0].targets = primTargets;
    outJson.meshes[0].weights = primTargets.map(() => 0);
    outJson.meshes[0].extras = { ...(outJson.meshes[0].extras ?? {}), targetNames };
  }
  outJson.skins[0].inverseBindMatrices = 6;

  const jsonBuf = pad4(Buffer.from(JSON.stringify(outJson), 'utf8'), 0x20);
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

  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
}

function validateOutput(arrays, subdiv) {
  const { positions, normals, uvs, joints, weights, indices } = arrays;
  const vCount = positions.length / 3;
  const tCount = indices.length / 3;

  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) throw new Error(`Non-finite position at ${i}`);
  }
  for (let i = 0; i < normals.length; i++) {
    if (!Number.isFinite(normals[i])) throw new Error(`Non-finite normal at ${i}`);
  }
  for (let i = 0; i < uvs.length; i++) {
    if (!Number.isFinite(uvs[i])) throw new Error(`Non-finite uv at ${i}`);
  }

  let maxWeightErr = 0;
  let maxNormErr = 0;
  for (let i = 0; i < vCount; i++) {
    const wSum = weights[i * 4] + weights[i * 4 + 1] + weights[i * 4 + 2] + weights[i * 4 + 3];
    maxWeightErr = Math.max(maxWeightErr, Math.abs(wSum - 1));
    for (let s = 0; s < 4; s++) {
      if (joints[i * 4 + s] >= 25) throw new Error(`Out-of-range joint index ${joints[i * 4 + s]}`);
    }
    const nLen = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]);
    maxNormErr = Math.max(maxNormErr, Math.abs(nLen - 1));
  }

  if (maxWeightErr > 1e-4) {
    throw new Error(`Skin weight sum error ${maxWeightErr} exceeded 1e-4`);
  }
  if (maxNormErr > 1e-3) {
    throw new Error(`Normal length error ${maxNormErr} exceeded 1e-3`);
  }

  const edgeCounts = new Map();
  for (let t = 0; t < tCount; t++) {
    const wa = subdiv.rawToWeld[indices[t * 3]];
    const wb = subdiv.rawToWeld[indices[t * 3 + 1]];
    const wc = subdiv.rawToWeld[indices[t * 3 + 2]];
    for (const [u, v] of [
      [wa, wb],
      [wb, wc],
      [wc, wa],
    ]) {
      const k = u < v ? `${u}_${v}` : `${v}_${u}`;
      edgeCounts.set(k, (edgeCounts.get(k) ?? 0) + 1);
    }
  }
  let nonManifold = 0;
  for (const cnt of edgeCounts.values()) {
    if (cnt !== 2) nonManifold++;
  }
  if (nonManifold > 0) {
    throw new Error(`Expected watertight manifold, found ${nonManifold} non-2-incident welded edges`);
  }

  return { vCount, tCount, weldedVerts: subdiv.weldCount, maxWeightErr, maxNormErr };
}

function main() {
  const { inPath, outPath, force } = parseArgs(process.argv);
  const { json, bin } = readGLB(inPath);

  const prim = json.meshes[0].primitives[0];
  const positions = readAccessor(json, bin, prim.attributes.POSITION);
  const uvs = readAccessor(json, bin, prim.attributes.TEXCOORD_0);
  const joints = readAccessor(json, bin, prim.attributes.JOINTS_0);
  const weights = readAccessor(json, bin, prim.attributes.WEIGHTS_0);
  const indices = readAccessor(json, bin, prim.indices);

  const origTris = indices.length / 3;
  if (!force && origTris !== EXPECTED_BASE_TRIS) {
    throw new Error(
      `Expected pristine ${EXPECTED_BASE_TRIS}-tri input GLB, got ${origTris} tris from ${inPath}. Pass --force to override.`,
    );
  }

  const subdiv = loopSubdivide(positions, uvs, joints, weights, indices);
  const sculptStats = sculptHandAnatomy(subdiv, json);
  const finalWeldNorm = computeWeldedAngleNormals(
    subdiv.weldCount,
    subdiv.weldPos,
    subdiv.rawToWeld,
    subdiv.indices,
  );

  const vCount = subdiv.rawToWeld.length;
  const outPositions = new Float32Array(vCount * 3);
  const outNormals = new Float32Array(vCount * 3);
  const outJoints = new Uint8Array(vCount * 4);
  const outWeights = new Float32Array(vCount * 4);

  for (let i = 0; i < vCount; i++) {
    const w = subdiv.rawToWeld[i];
    outPositions[i * 3] = subdiv.weldPos[w * 3];
    outPositions[i * 3 + 1] = subdiv.weldPos[w * 3 + 1];
    outPositions[i * 3 + 2] = subdiv.weldPos[w * 3 + 2];

    outNormals[i * 3] = finalWeldNorm[w * 3];
    outNormals[i * 3 + 1] = finalWeldNorm[w * 3 + 1];
    outNormals[i * 3 + 2] = finalWeldNorm[w * 3 + 2];

    const sk = subdiv.weldSkin[w];
    for (let s = 0; s < 4; s++) {
      outJoints[i * 4 + s] = sk.joints[s];
      outWeights[i * 4 + s] = sk.weights[s];
    }
  }

  const morphTargets = buildPoseCorrectiveTargets(subdiv, json, finalWeldNorm);
  for (const mt of morphTargets) {
    for (let i = 0; i < mt.positions.length; i++) {
      if (!Number.isFinite(mt.positions[i])) {
        throw new Error(`Non-finite morph delta in ${mt.name} at ${i}`);
      }
    }
  }

  const outArrays = {
    positions: outPositions,
    normals: outNormals,
    uvs: subdiv.uvs,
    joints: outJoints,
    weights: outWeights,
    indices: subdiv.indices,
    morphTargets,
  };

  const stats = validateOutput(outArrays, subdiv);
  const glbBuf = buildGLB(json, bin, outArrays);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, glbBuf);

  console.log(
    `Sculpted hand GLB written: ${path.relative(REPO_ROOT, outPath)} `
      + `(${stats.tCount} tris, ${stats.vCount} verts / ${stats.weldedVerts} welded, `
      + `${morphTargets.length} PSD morph targets, `
      + `${(glbBuf.length / 1024).toFixed(1)} KB, maxSculpt=${sculptStats.maxDispMm.toFixed(2)}mm, `
      + `maxWeightErr=${stats.maxWeightErr.toExponential(2)})`,
  );
}

main();
