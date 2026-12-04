import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import {
  HAND_JOINT_NAMES,
  buildHandRestRigFromBones,
} from './handKinematics.ts';
import type { HandJointName, HandRestRig } from './handKinematics.ts';

export const LEFT_HAND_MODEL_URL = '/models/left-hand.glb';

export interface HandSkinTextures {
  readonly map: THREE.Texture | null;
  readonly normalMap: THREE.Texture | null;
  readonly bumpMap: THREE.Texture | null;
  readonly roughnessMap: THREE.Texture | null;
}

export interface RiggedLeftHandAsset {
  readonly armature: THREE.Group;
  readonly skinnedMesh: THREE.SkinnedMesh;
  readonly bonesByName: ReadonlyMap<HandJointName, THREE.Bone>;
  readonly restRig: HandRestRig;
  readonly textures: HandSkinTextures;
  dispose(): void;
}

interface BakedCanvases {
  readonly albedo: HTMLCanvasElement;
  readonly normal: HTMLCanvasElement;
  readonly roughness: HTMLCanvasElement;
}

interface ParsedHandTemplate {
  readonly baseGeometry: THREE.BufferGeometry;
  readonly jointOrder: readonly HandJointName[];
  readonly boneRestPositions: readonly THREE.Vector3[];
  readonly boneRestQuaternions: readonly THREE.Quaternion[];
  readonly boneRestScales: readonly THREE.Vector3[];
  readonly boneInverses: readonly THREE.Matrix4[];
  readonly bindMatrix: THREE.Matrix4;
  readonly canvases: BakedCanvases | null;
}

const GLOVED_JOINT_SET: ReadonlySet<string> = new Set([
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
]);

interface KnuckleSpec {
  readonly name: HandJointName;
  readonly radius: number;
  readonly dorsalCrease: number;
  readonly palmarCrease: number;
  readonly rings: 2 | 4;
}

const KNUCKLE_JOINTS: readonly KnuckleSpec[] = [
  { name: 'index-finger-phalanx-proximal', radius: 0.014, dorsalCrease: 0.56, palmarCrease: 0.72, rings: 2 },
  { name: 'index-finger-phalanx-intermediate', radius: 0.0112, dorsalCrease: 1.0, palmarCrease: 0.92, rings: 4 },
  { name: 'index-finger-phalanx-distal', radius: 0.0096, dorsalCrease: 0.78, palmarCrease: 0.78, rings: 4 },
  { name: 'middle-finger-phalanx-proximal', radius: 0.0142, dorsalCrease: 0.58, palmarCrease: 0.72, rings: 2 },
  { name: 'middle-finger-phalanx-intermediate', radius: 0.0116, dorsalCrease: 1.0, palmarCrease: 0.92, rings: 4 },
  { name: 'middle-finger-phalanx-distal', radius: 0.0098, dorsalCrease: 0.78, palmarCrease: 0.78, rings: 4 },
  { name: 'ring-finger-phalanx-proximal', radius: 0.0132, dorsalCrease: 0.54, palmarCrease: 0.68, rings: 2 },
  { name: 'ring-finger-phalanx-intermediate', radius: 0.0108, dorsalCrease: 0.94, palmarCrease: 0.88, rings: 4 },
  { name: 'ring-finger-phalanx-distal', radius: 0.0092, dorsalCrease: 0.74, palmarCrease: 0.74, rings: 4 },
  { name: 'pinky-finger-phalanx-proximal', radius: 0.0116, dorsalCrease: 0.48, palmarCrease: 0.62, rings: 2 },
  { name: 'pinky-finger-phalanx-intermediate', radius: 0.0096, dorsalCrease: 0.88, palmarCrease: 0.82, rings: 4 },
  { name: 'pinky-finger-phalanx-distal', radius: 0.0082, dorsalCrease: 0.68, palmarCrease: 0.68, rings: 4 },
  { name: 'thumb-phalanx-proximal', radius: 0.0136, dorsalCrease: 0.54, palmarCrease: 0.70, rings: 2 },
  { name: 'thumb-phalanx-distal', radius: 0.0112, dorsalCrease: 0.92, palmarCrease: 0.86, rings: 4 },
];

const TIP_JOINTS: readonly HandJointName[] = [
  'thumb-tip',
  'index-finger-tip',
  'middle-finger-tip',
  'ring-finger-tip',
  'pinky-finger-tip',
];

const CLEFT_PAIR_JOINTS: readonly (readonly [HandJointName, HandJointName, number])[] = [
  ['index-finger-phalanx-proximal', 'middle-finger-phalanx-proximal', 0.014],
  ['middle-finger-phalanx-proximal', 'ring-finger-phalanx-proximal', 0.014],
  ['ring-finger-phalanx-proximal', 'pinky-finger-phalanx-proximal', 0.012],
];

const WRIST_TO_HAND_QUAT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-1, 0, 0),
  ),
);

const templateCache = new Map<string, Promise<ParsedHandTemplate>>();

function hash3(x: number, y: number, z: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise3D(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = hash3(ix, iy, iz);
  const c100 = hash3(ix + 1, iy, iz);
  const c010 = hash3(ix, iy + 1, iz);
  const c110 = hash3(ix + 1, iy + 1, iz);
  const c001 = hash3(ix, iy, iz + 1);
  const c101 = hash3(ix + 1, iy, iz + 1);
  const c011 = hash3(ix, iy + 1, iz + 1);
  const c111 = hash3(ix + 1, iy + 1, iz + 1);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;

  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function buildGloveSplitGeometry(
  source: THREE.BufferGeometry,
  jointOrder: readonly string[],
): THREE.BufferGeometry {
  const geo = source.clone();
  const skinIndex = geo.getAttribute('skinIndex');
  const skinWeight = geo.getAttribute('skinWeight');
  const indexAttr = geo.getIndex();

  if (!skinIndex || !skinWeight || !indexAttr) {
    geo.clearGroups();
    const count = indexAttr ? indexAttr.count : geo.getAttribute('position').count;
    geo.addGroup(0, count, 0);
    geo.addGroup(count, 0, 1);
    return geo;
  }

  const glovedMask = jointOrder.map((name) => GLOVED_JOINT_SET.has(name));
  const rawIndices = indexAttr.array;
  const glovedTris: number[] = [];
  const bareTris: number[] = [];

  for (let i = 0; i < rawIndices.length; i += 3) {
    const a = rawIndices[i];
    const b = rawIndices[i + 1];
    const c = rawIndices[i + 2];

    let glovedWeight = 0;
    let bareWeight = 0;
    const triVerts = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const vi = triVerts[k];
      for (let slot = 0; slot < 4; slot++) {
        const j = Math.round(
          slot === 0
            ? skinIndex.getX(vi)
            : slot === 1
              ? skinIndex.getY(vi)
              : slot === 2
                ? skinIndex.getZ(vi)
                : skinIndex.getW(vi),
        );
        const w =
          slot === 0
            ? skinWeight.getX(vi)
            : slot === 1
              ? skinWeight.getY(vi)
              : slot === 2
                ? skinWeight.getZ(vi)
                : skinWeight.getW(vi);
        if (w <= 0) continue;
        if (glovedMask[j]) glovedWeight += w;
        else bareWeight += w;
      }
    }

    if (glovedWeight >= bareWeight) {
      glovedTris.push(a, b, c);
    } else {
      bareTris.push(a, b, c);
    }
  }

  const combined = new Uint16Array(glovedTris.length + bareTris.length);
  combined.set(glovedTris, 0);
  combined.set(bareTris, glovedTris.length);

  geo.setIndex(new THREE.BufferAttribute(combined, 1));
  geo.clearGroups();
  geo.addGroup(0, glovedTris.length, 0);
  geo.addGroup(glovedTris.length, bareTris.length, 1);
  return geo;
}

function bakeAnatomicalSkinCanvases(
  geo: THREE.BufferGeometry,
  jointOrder: readonly string[],
  boneRestPositions: readonly THREE.Vector3[],
  boneRestQuaternions: readonly THREE.Quaternion[],
): BakedCanvases | null {
  if (typeof document === 'undefined') return null;

  const size = 1024;
  const totalPixels = size * size;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d');

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const normalCtx = normalCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  if (!albedoCtx || !normalCtx || !roughCtx) return null;

  const posAttr = geo.getAttribute('position');
  const normAttr = geo.getAttribute('normal');
  const uvAttr = geo.getAttribute('uv');
  const idxAttr = geo.getIndex();
  if (!posAttr || !normAttr || !uvAttr || !idxAttr) return null;

  const wristIdx = jointOrder.indexOf('wrist');
  const wristPos = wristIdx >= 0 ? boneRestPositions[wristIdx] : new THREE.Vector3();
  const invWristQ = wristIdx >= 0 ? boneRestQuaternions[wristIdx].clone().invert() : new THREE.Quaternion();
  const toHandQ = WRIST_TO_HAND_QUAT.clone().multiply(invWristQ);

  const vCount = posAttr.count;
  const handPos = new Float32Array(vCount * 3);
  const handNorm = new Float32Array(vCount * 3);
  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  for (let i = 0; i < vCount; i++) {
    tmpV
      .set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i))
      .sub(wristPos)
      .applyQuaternion(toHandQ);
    handPos[i * 3] = tmpV.x;
    handPos[i * 3 + 1] = tmpV.y;
    handPos[i * 3 + 2] = tmpV.z;

    tmpN
      .set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i))
      .applyQuaternion(toHandQ)
      .normalize();
    handNorm[i * 3] = tmpN.x;
    handNorm[i * 3 + 1] = tmpN.y;
    handNorm[i * 3 + 2] = tmpN.z;
  }

  const jointPosMap = new Map<string, THREE.Vector3>();
  const jointFwdMap = new Map<string, THREE.Vector3>();
  const jointLatMap = new Map<string, THREE.Vector3>();
  const jointDorsalMap = new Map<string, THREE.Vector3>();
  for (let ji = 0; ji < jointOrder.length; ji++) {
    const jp = boneRestPositions[ji].clone().sub(wristPos).applyQuaternion(toHandQ);
    const jf = new THREE.Vector3(0, 0, -1).applyQuaternion(boneRestQuaternions[ji]).applyQuaternion(toHandQ).normalize();
    const jl = new THREE.Vector3(1, 0, 0).applyQuaternion(boneRestQuaternions[ji]).applyQuaternion(toHandQ).normalize();
    const jd = new THREE.Vector3(0, 1, 0).applyQuaternion(boneRestQuaternions[ji]).applyQuaternion(toHandQ).normalize();
    jointPosMap.set(jointOrder[ji], jp);
    jointFwdMap.set(jointOrder[ji], jf);
    jointLatMap.set(jointOrder[ji], jl);
    jointDorsalMap.set(jointOrder[ji], jd);
  }

  const knCount = KNUCKLE_JOINTS.length;
  const knX = new Float32Array(knCount);
  const knY = new Float32Array(knCount);
  const knZ = new Float32Array(knCount);
  const knFx = new Float32Array(knCount);
  const knFy = new Float32Array(knCount);
  const knFz = new Float32Array(knCount);
  const knLx = new Float32Array(knCount);
  const knLy = new Float32Array(knCount);
  const knLz = new Float32Array(knCount);
  const knDx = new Float32Array(knCount);
  const knDy = new Float32Array(knCount);
  const knDz = new Float32Array(knCount);
  const knR = new Float32Array(knCount);
  const knMaxDist = new Float32Array(knCount);
  const knDorsalCrease = new Float32Array(knCount);
  const knPalmarCrease = new Float32Array(knCount);
  const knRings = new Uint8Array(knCount);

  for (let k = 0; k < knCount; k++) {
    const spec = KNUCKLE_JOINTS[k];
    const p = jointPosMap.get(spec.name) ?? new THREE.Vector3();
    const f = jointFwdMap.get(spec.name) ?? new THREE.Vector3(1, 0, 0);
    const l = jointLatMap.get(spec.name) ?? new THREE.Vector3(0, 0, 1);
    const d = jointDorsalMap.get(spec.name) ?? new THREE.Vector3(0, 1, 0);
    knX[k] = p.x;
    knY[k] = p.y;
    knZ[k] = p.z;
    knFx[k] = f.x;
    knFy[k] = f.y;
    knFz[k] = f.z;
    knLx[k] = l.x;
    knLy[k] = l.y;
    knLz[k] = l.z;
    knDx[k] = d.x;
    knDy[k] = d.y;
    knDz[k] = d.z;
    knR[k] = spec.radius;
    knMaxDist[k] = spec.radius * 1.65;
    knDorsalCrease[k] = spec.dorsalCrease;
    knPalmarCrease[k] = spec.palmarCrease;
    knRings[k] = spec.rings;
  }

  const tipCount = TIP_JOINTS.length;
  const tipX = new Float32Array(tipCount);
  const tipY = new Float32Array(tipCount);
  const tipZ = new Float32Array(tipCount);
  for (let k = 0; k < tipCount; k++) {
    const tp = jointPosMap.get(TIP_JOINTS[k]) ?? new THREE.Vector3();
    tipX[k] = tp.x;
    tipY[k] = tp.y;
    tipZ[k] = tp.z;
  }

  const cleftX = new Float32Array(CLEFT_PAIR_JOINTS.length + 1);
  const cleftY = new Float32Array(CLEFT_PAIR_JOINTS.length + 1);
  const cleftZ = new Float32Array(CLEFT_PAIR_JOINTS.length + 1);
  const cleftRad = new Float32Array(CLEFT_PAIR_JOINTS.length + 1);
  for (let k = 0; k < CLEFT_PAIR_JOINTS.length; k++) {
    const [aName, bName, xOff] = CLEFT_PAIR_JOINTS[k];
    const pa = jointPosMap.get(aName) ?? new THREE.Vector3();
    const pb = jointPosMap.get(bName) ?? new THREE.Vector3();
    cleftX[k] = (pa.x + pb.x) * 0.5 + xOff;
    cleftY[k] = (pa.y + pb.y) * 0.5;
    cleftZ[k] = (pa.z + pb.z) * 0.5;
    cleftRad[k] = 0.0145;
  }
  {
    const tProx = jointPosMap.get('thumb-phalanx-proximal') ?? new THREE.Vector3(0.059, -0.034, 0.045);
    const iProx = jointPosMap.get('index-finger-phalanx-proximal') ?? new THREE.Vector3(0.092, -0.007, 0.024);
    const last = CLEFT_PAIR_JOINTS.length;
    cleftX[last] = tProx.x * 0.55 + iProx.x * 0.45 - 0.004;
    cleftY[last] = tProx.y * 0.5 + iProx.y * 0.5;
    cleftZ[last] = tProx.z * 0.52 + iProx.z * 0.48;
    cleftRad[last] = 0.022;
  }

  const tendonZ = [
    jointPosMap.get('pinky-finger-phalanx-proximal')?.z ?? -0.035,
    jointPosMap.get('ring-finger-phalanx-proximal')?.z ?? -0.017,
    jointPosMap.get('middle-finger-phalanx-proximal')?.z ?? 0.002,
    jointPosMap.get('index-finger-phalanx-proximal')?.z ?? 0.023,
  ];
  const cleftZLines = [
    (tendonZ[0] + tendonZ[1]) * 0.5,
    (tendonZ[1] + tendonZ[2]) * 0.5,
    (tendonZ[2] + tendonZ[3]) * 0.5,
  ];

  const aImg = albedoCtx.createImageData(size, size);
  const nImg = normalCtx.createImageData(size, size);
  const rImg = roughCtx.createImageData(size, size);
  const aBuf = aImg.data;
  const nBuf = nImg.data;
  const rBuf = rImg.data;
  const heightBuf = new Float32Array(totalPixels);
  const filled = new Uint8Array(totalPixels);

  for (let p = 0; p < totalPixels; p++) {
    const o = p * 4;
    aBuf[o] = 216;
    aBuf[o + 1] = 165;
    aBuf[o + 2] = 135;
    aBuf[o + 3] = 255;
    rBuf[o] = 160;
    rBuf[o + 1] = 160;
    rBuf[o + 2] = 160;
    rBuf[o + 3] = 255;
  }

  const indices = idxAttr.array;
  const scale = size - 1;

  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t];
    const i1 = indices[t + 1];
    const i2 = indices[t + 2];

    const u0 = uvAttr.getX(i0) * scale;
    const v0 = uvAttr.getY(i0) * scale;
    const u1 = uvAttr.getX(i1) * scale;
    const v1 = uvAttr.getY(i1) * scale;
    const u2 = uvAttr.getX(i2) * scale;
    const v2 = uvAttr.getY(i2) * scale;

    const area = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
    if (Math.abs(area) < 1e-6) continue;
    const invArea = 1 / area;

    const minX = Math.max(0, Math.floor(Math.min(u0, u1, u2)));
    const maxX = Math.min(size - 1, Math.ceil(Math.max(u0, u1, u2)));
    const minY = Math.max(0, Math.floor(Math.min(v0, v1, v2)));
    const maxY = Math.min(size - 1, Math.ceil(Math.max(v0, v1, v2)));

    const p0x = handPos[i0 * 3];
    const p0y = handPos[i0 * 3 + 1];
    const p0z = handPos[i0 * 3 + 2];
    const p1x = handPos[i1 * 3];
    const p1y = handPos[i1 * 3 + 1];
    const p1z = handPos[i1 * 3 + 2];
    const p2x = handPos[i2 * 3];
    const p2y = handPos[i2 * 3 + 1];
    const p2z = handPos[i2 * 3 + 2];

    const n0x = handNorm[i0 * 3];
    const n0y = handNorm[i0 * 3 + 1];
    const n0z = handNorm[i0 * 3 + 2];
    const n1x = handNorm[i1 * 3];
    const n1y = handNorm[i1 * 3 + 1];
    const n1z = handNorm[i1 * 3 + 2];
    const n2x = handNorm[i2 * 3];
    const n2y = handNorm[i2 * 3 + 1];
    const n2z = handNorm[i2 * 3 + 2];

    for (let py = minY; py <= maxY; py++) {
      const sy = py + 0.5;
      const rowOffset = py * size;
      for (let px = minX; px <= maxX; px++) {
        const sx = px + 0.5;
        const w0 = ((u1 - sx) * (v2 - sy) - (u2 - sx) * (v1 - sy)) * invArea;
        const w1 = ((u2 - sx) * (v0 - sy) - (u0 - sx) * (v2 - sy)) * invArea;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.002 || w1 < -0.002 || w2 < -0.002) continue;

        const wx = p0x * w0 + p1x * w1 + p2x * w2;
        const wy = p0y * w0 + p1y * w1 + p2y * w2;
        const wz = p0z * w0 + p1z * w1 + p2z * w2;

        let nx = n0x * w0 + n1x * w1 + n2x * w2;
        let ny = n0y * w0 + n1y * w1 + n2y * w2;
        let nz = n0z * w0 + n1z * w1 + n2z * w2;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        const dorsal = Math.max(0, ny);
        const palmar = Math.max(0, -ny);
        const lateralFacing = Math.max(0, 1 - Math.abs(ny) * 1.15);

        const lowNoise = valueNoise3D(wx * 36 + 3.1, wy * 36 + 1.7, wz * 36 + 2.4) - 0.5;
        const midNoise = valueNoise3D(wx * 125 + 7.4, wy * 125 + 5.2, wz * 125 + 9.1) - 0.5;
        const poreNoise = valueNoise3D(wx * 560 + 13.7, wy * 560 + 8.3, wz * 560 + 4.9) - 0.5;
        const fineGrain = valueNoise3D(wx * 1120 + 21.3, wy * 1120 + 14.8, wz * 1120 + 6.2) - 0.5;

        const warp = midNoise * 1.35;
        const latA = Math.abs(Math.sin(wx * 860 + wz * 620 + wy * 310 + warp));
        const latB = Math.abs(Math.sin(wx * 640 - wz * 840 + wy * 270 - warp));
        const skinLattice = (1 - Math.pow(Math.min(latA, latB), 0.55)) * 0.55;

        let knuckleBlush = 0;
        let dorsalCrease = 0;
        let palmarCrease = 0;
        let knucklePeak = 0;

        for (let k = 0; k < knCount; k++) {
          const dx = wx - knX[k];
          const maxD = knMaxDist[k];
          if (dx > maxD || dx < -maxD) continue;
          const dy = wy - knY[k];
          if (dy > maxD || dy < -maxD) continue;
          const dz = wz - knZ[k];
          if (dz > maxD || dz < -maxD) continue;

          const d2 = dx * dx + dy * dy + dz * dz;
          const r = knR[k];
          const r2 = r * r;
          if (d2 > r2 * 2.55) continue;

          const falloff = Math.exp(-d2 / (r2 * 0.72));
          if (falloff > knuckleBlush) knuckleBlush = falloff;

          const localDorsal = nx * knDx[k] + ny * knDy[k] + nz * knDz[k];
          const axial = dx * knFx[k] + dy * knFy[k] + dz * knFz[k];
          const lat = dx * knLx[k] + dy * knLy[k] + dz * knLz[k];

          if (localDorsal > 0.18) {
            const dMask = smoothstep(0.18, 0.68, localDorsal);
            if (falloff * dMask > knucklePeak) knucklePeak = falloff * dMask;
            const curvedAxial = axial - 0.15 * (lat * lat) / 0.0085;
            let bands: number;
            if (knRings[k] === 4) {
              const wCenter = Math.exp(-Math.pow(curvedAxial / 0.00082, 2));
              const wP1 = 0.84 * Math.exp(-Math.pow((curvedAxial - 0.00175) / 0.00074, 2));
              const wM1 = 0.78 * Math.exp(-Math.pow((curvedAxial + 0.00170) / 0.00074, 2));
              const wP2 = 0.44 * Math.exp(-Math.pow((curvedAxial - 0.00335) / 0.00070, 2));
              const wM2 = 0.38 * Math.exp(-Math.pow((curvedAxial + 0.00325) / 0.00070, 2));
              bands = wCenter + wP1 + wM1 + wP2 + wM2;
            } else {
              const wCenter = 0.85 * Math.exp(-Math.pow(curvedAxial / 0.00115, 2));
              const wP1 = 0.58 * Math.exp(-Math.pow((curvedAxial - 0.00245) / 0.00105, 2));
              const wM1 = 0.52 * Math.exp(-Math.pow((curvedAxial + 0.00235) / 0.00105, 2));
              bands = wCenter + wP1 + wM1;
            }
            const cVal = bands * falloff * knDorsalCrease[k] * dMask;
            if (cVal > dorsalCrease) dorsalCrease = cVal;
          }

          if (localDorsal < -0.20) {
            const pMask = smoothstep(0.20, 0.72, -localDorsal);
            const pLine0 = Math.exp(-Math.pow((axial + 0.0004) / 0.00072, 2));
            const pLine1 = 0.58 * Math.exp(-Math.pow((axial - 0.00135) / 0.00068, 2));
            const pVal = (pLine0 + pLine1) * falloff * knPalmarCrease[k] * pMask;
            if (pVal > palmarCrease) palmarCrease = pVal;
          }
        }

        if (palmar > 0.30 && wx > 0.014 && wx < 0.095) {
          const palmMask = smoothstep(0.30, 0.75, palmar) * smoothstep(0.014, 0.028, wx) * (1 - smoothstep(0.082, 0.095, wx));
          const heartDist = Math.abs(wx - (0.068 - 0.006 * smoothstep(-0.025, 0.025, wz)));
          const headDist = Math.abs(wx - (0.052 + 0.16 * (wz + 0.012)));
          const thenarDist = Math.abs(Math.hypot((wx - 0.036) * 1.08, wz - 0.034) - 0.028);
          const heart = Math.exp(-Math.pow(heartDist / 0.00125, 2)) * (1 - smoothstep(0.022, 0.034, wz));
          const head = Math.exp(-Math.pow(headDist / 0.00125, 2)) * (1 - smoothstep(-0.024, -0.036, -wz));
          const life = Math.exp(-Math.pow(thenarDist / 0.00135, 2)) * smoothstep(-0.004, 0.014, wz);
          const palmLine = Math.max(heart * 0.78, head * 0.68, life * 0.76) * palmMask;
          if (palmLine > palmarCrease) palmarCrease = palmLine;
        }

        const totalCrease = Math.max(dorsalCrease, palmarCrease * 0.92);

        let tipBlush = 0;
        for (let k = 0; k < tipCount; k++) {
          const dx = wx - tipX[k];
          if (dx > 0.024 || dx < -0.024) continue;
          const dy = wy - tipY[k];
          const dz = wz - tipZ[k];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < 0.00052) {
            const tb = Math.exp(-d2 / 0.00020);
            if (tb > tipBlush) tipBlush = tb;
          }
        }

        let cleftAO = 0;
        for (let k = 0; k < cleftX.length; k++) {
          const dx = wx - cleftX[k];
          const rad = cleftRad[k];
          if (dx > rad * 1.8 || dx < -rad * 1.8) continue;
          const dy = wy - cleftY[k];
          const dz = wz - cleftZ[k];
          const d2 = dx * dx + dy * dy + dz * dz;
          const r2 = rad * rad;
          if (d2 < r2 * 2.8) {
            const ao = Math.exp(-d2 / (r2 * 0.72));
            if (ao > cleftAO) cleftAO = ao;
          }
        }
        if (wx > 0.088 && wx < 0.145 && lateralFacing > 0.12) {
          const shaftSpan = smoothstep(0.088, 0.102, wx) * (1 - smoothstep(0.125, 0.145, wx));
          let sideProx = 0;
          for (let k = 0; k < cleftZLines.length; k++) {
            const dz = wz - cleftZLines[k];
            const g = Math.exp(-Math.pow(dz / 0.0052, 2));
            if (g > sideProx) sideProx = g;
          }
          const sideAO = sideProx * shaftSpan * lateralFacing * 0.65;
          if (sideAO > cleftAO) cleftAO = sideAO;
        }

        const metacarpalZone = smoothstep(0.012, 0.034, wx) * (1 - smoothstep(0.074, 0.096, wx));
        let tendonRidge = 0;
        const fanT = THREE.MathUtils.clamp((wx - 0.006) / 0.082, 0.25, 1.0);
        for (let k = 0; k < tendonZ.length; k++) {
          const dz = wz - tendonZ[k] * fanT;
          const g = Math.exp(-Math.pow(dz / 0.0044, 2));
          if (g > tendonRidge) tendonRidge = g;
        }
        const dorsalHand = metacarpalZone * smoothstep(0.32, 0.80, dorsal);
        const tendonShadow = dorsalHand * (1 - tendonRidge) * 0.52;

        let veinMask = 0;
        if (dorsalHand > 0.04 && wx < 0.076) {
          const v1 = Math.exp(-Math.pow((wz - (-0.011 + 0.0055 * Math.sin(wx * 56 + 0.4))) / 0.0020, 2));
          const v2 = Math.exp(-Math.pow((wz - (0.011 + 0.0048 * Math.cos(wx * 62 - 0.8))) / 0.0019, 2));
          const v3 = Math.exp(-Math.pow((wz - (-0.027 + 0.0042 * Math.sin(wx * 52 + 1.9))) / 0.0018, 2));
          veinMask = Math.max(v1, v2, v3) * dorsalHand * (1 - tendonRidge * 0.65) * smoothstep(-0.25, 0.35, lowNoise + 0.22);
        }

        const freckleRaw = Math.max(0, midNoise - 0.34) * smoothstep(0.35, 0.82, dorsal) * 2.1;
        const palmSoft = palmar * smoothstep(0.012, 0.055, wx) * (1 - smoothstep(0.095, 0.145, wx));
        const padSoft = palmar * tipBlush * 0.72;
        const wristShade = (1 - smoothstep(-0.004, 0.022, wx)) * 0.34;

        const rosy = knuckleBlush * (0.40 + 0.60 * dorsal) + tipBlush * 0.88;

        const sssOcc = cleftAO * 0.85 + totalCrease * 0.48;
        const r =
          218
          + lowNoise * 15
          + midNoise * 8
          + rosy * 18
          + (palmSoft + padSoft * 0.6) * 14
          + dorsalHand * tendonRidge * 9
          - tendonShadow * 7
          - veinMask * 13
          - sssOcc * 19
          - dorsalCrease * 12
          - freckleRaw * 12
          - wristShade * 6;
        const g =
          165
          + lowNoise * 11
          + midNoise * 6
          - rosy * 6.5
          + (palmSoft + padSoft * 0.6) * 13
          + dorsalHand * tendonRidge * 7
          - tendonShadow * 7
          - veinMask * 5
          - sssOcc * 31
          - dorsalCrease * 15
          - freckleRaw * 16
          - wristShade * 7;
        const b =
          134
          + lowNoise * 8.5
          + midNoise * 4.5
          - rosy * 8.5
          + (palmSoft + padSoft * 0.6) * 14
          + dorsalHand * tendonRidge * 5
          - tendonShadow * 6
          + veinMask * 5
          - sssOcc * 32
          - dorsalCrease * 13
          - freckleRaw * 15
          - wristShade * 7;

        const height =
          poreNoise * 0.22
          + fineGrain * 0.14
          + midNoise * 0.14
          - skinLattice * 0.24
          + dorsalHand * tendonRidge * 0.52
          - tendonShadow * 0.26
          + veinMask * 0.11
          - dorsalCrease * 0.92
          - palmarCrease * 0.82;

        const roughVal =
          162
          - knucklePeak * 34
          - tipBlush * 24
          - dorsalHand * tendonRidge * 20
          + tendonShadow * 10
          + totalCrease * 34
          + cleftAO * 24
          + skinLattice * 14
          - poreNoise * 14;

        const pIdx = rowOffset + px;
        const o = pIdx * 4;
        aBuf[o] = clampByte(r);
        aBuf[o + 1] = clampByte(g);
        aBuf[o + 2] = clampByte(b);
        aBuf[o + 3] = 255;

        heightBuf[pIdx] = height;

        const rv = clampByte(THREE.MathUtils.clamp(roughVal, 116, 206));
        rBuf[o] = rv;
        rBuf[o + 1] = rv;
        rBuf[o + 2] = rv;
        rBuf[o + 3] = 255;

        filled[pIdx] = 1;
      }
    }
  }

  let frontier: number[] = [];
  const inFrontier = new Uint8Array(totalPixels);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      if (filled[idx]) continue;
      const hasFilledNeighbor =
        (x > 0 && filled[idx - 1])
        || (x + 1 < size && filled[idx + 1])
        || (y > 0 && filled[idx - size])
        || (y + 1 < size && filled[idx + size]);
      if (hasFilledNeighbor) {
        frontier.push(idx);
        inFrontier[idx] = 1;
      }
    }
  }

  for (let pass = 0; pass < 8 && frontier.length > 0; pass++) {
    const nextFrontier: number[] = [];
    const newlyFilled: number[] = [];

    for (let f = 0; f < frontier.length; f++) {
      const idx = frontier[f];
      if (filled[idx]) continue;
      const x = idx % size;
      const y = (idx - x) / size;

      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sh = 0;
      let srough = 0;
      let count = 0;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= size) continue;
        const nRow = ny * size;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= size) continue;
          const nIdx = nRow + nx;
          if (!filled[nIdx]) continue;
          const no = nIdx * 4;
          sr += aBuf[no];
          sg += aBuf[no + 1];
          sb += aBuf[no + 2];
          sh += heightBuf[nIdx];
          srough += rBuf[no];
          count++;
        }
      }

      if (count > 0) {
        const o = idx * 4;
        aBuf[o] = Math.round(sr / count);
        aBuf[o + 1] = Math.round(sg / count);
        aBuf[o + 2] = Math.round(sb / count);
        heightBuf[idx] = sh / count;
        const rv = Math.round(srough / count);
        rBuf[o] = rv;
        rBuf[o + 1] = rv;
        rBuf[o + 2] = rv;
        newlyFilled.push(idx);
      }
    }

    for (let i = 0; i < newlyFilled.length; i++) {
      const idx = newlyFilled[i];
      filled[idx] = 1;
      const x = idx % size;
      const y = (idx - x) / size;
      if (x > 0 && !filled[idx - 1] && !inFrontier[idx - 1]) {
        inFrontier[idx - 1] = 1;
        nextFrontier.push(idx - 1);
      }
      if (x + 1 < size && !filled[idx + 1] && !inFrontier[idx + 1]) {
        inFrontier[idx + 1] = 1;
        nextFrontier.push(idx + 1);
      }
      if (y > 0 && !filled[idx - size] && !inFrontier[idx - size]) {
        inFrontier[idx - size] = 1;
        nextFrontier.push(idx - size);
      }
      if (y + 1 < size && !filled[idx + size] && !inFrontier[idx + size]) {
        inFrontier[idx + size] = 1;
        nextFrontier.push(idx + size);
      }
    }

    frontier = nextFrontier;
  }

  // 3x3 Sobel derivative on dilated heightfield -> true tangent-space normalMap (flipY = false: +x=+u=+T, +y=+v=+B)
  const normalStrength = 0.56;
  for (let y = 0; y < size; y++) {
    const ym1 = y > 0 ? y - 1 : 0;
    const yp1 = y + 1 < size ? y + 1 : size - 1;
    const rM1 = ym1 * size;
    const r0 = y * size;
    const rP1 = yp1 * size;

    for (let x = 0; x < size; x++) {
      const xm1 = x > 0 ? x - 1 : 0;
      const xp1 = x + 1 < size ? x + 1 : size - 1;

      const tl = heightBuf[rM1 + xm1];
      const tm = heightBuf[rM1 + x];
      const tr = heightBuf[rM1 + xp1];
      const ml = heightBuf[r0 + xm1];
      const mr = heightBuf[r0 + xp1];
      const bl = heightBuf[rP1 + xm1];
      const bm = heightBuf[rP1 + x];
      const br = heightBuf[rP1 + xp1];

      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bm + br) - (tl + 2 * tm + tr);

      let nx = -gx * normalStrength;
      let ny = -gy * normalStrength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const o = (r0 + x) * 4;
      nBuf[o] = clampByte(128 + nx * 127);
      nBuf[o + 1] = clampByte(128 + ny * 127);
      nBuf[o + 2] = clampByte(128 + nz * 127);
      nBuf[o + 3] = 255;
    }
  }

  albedoCtx.putImageData(aImg, 0, 0);
  normalCtx.putImageData(nImg, 0, 0);
  roughCtx.putImageData(rImg, 0, 0);

  return {
    albedo: albedoCanvas,
    normal: normalCanvas,
    roughness: roughCanvas,
  };
}

function createTexturesFromCanvases(canvases: BakedCanvases | null): HandSkinTextures {
  if (!canvases) {
    return { map: null, normalMap: null, bumpMap: null, roughnessMap: null };
  }

  const map = new THREE.CanvasTexture(canvases.albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.needsUpdate = true;

  const normalMap = new THREE.CanvasTexture(canvases.normal);
  normalMap.flipY = false;
  normalMap.wrapS = THREE.ClampToEdgeWrapping;
  normalMap.wrapT = THREE.ClampToEdgeWrapping;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(canvases.roughness);
  roughnessMap.flipY = false;
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.needsUpdate = true;

  return { map, normalMap, bumpMap: null, roughnessMap };
}

async function loadTemplate(url: string): Promise<ParsedHandTemplate> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);

  let sourceMesh: THREE.SkinnedMesh | null = null;
  gltf.scene.traverse((obj) => {
    if (!sourceMesh && obj instanceof THREE.SkinnedMesh) {
      sourceMesh = obj;
    }
  });

  if (!sourceMesh) {
    throw new Error(`No SkinnedMesh found in ${url}`);
  }

  const mesh = sourceMesh as THREE.SkinnedMesh;
  const skeleton = mesh.skeleton;
  const jointOrder = skeleton.bones.map((bone) => bone.name as HandJointName);
  const boneRestPositions = skeleton.bones.map((bone) => bone.position.clone());
  const boneRestQuaternions = skeleton.bones.map((bone) => bone.quaternion.clone().normalize());
  const boneRestScales = skeleton.bones.map((bone) => bone.scale.clone());
  const boneInverses = skeleton.boneInverses.map((m) => m.clone());
  const bindMatrix = mesh.bindMatrix.clone();

  const baseGeometry = buildGloveSplitGeometry(mesh.geometry, jointOrder);
  baseGeometry.computeTangents();
  const canvases = bakeAnatomicalSkinCanvases(
    baseGeometry,
    jointOrder,
    boneRestPositions,
    boneRestQuaternions,
  );

  mesh.geometry.dispose();
  if (Array.isArray(mesh.material)) {
    for (const m of mesh.material) m.dispose();
  } else {
    mesh.material.dispose();
  }

  return {
    baseGeometry,
    jointOrder,
    boneRestPositions,
    boneRestQuaternions,
    boneRestScales,
    boneInverses,
    bindMatrix,
    canvases,
  };
}

function instantiateFromTemplate(template: ParsedHandTemplate): RiggedLeftHandAsset {
  const armature = new THREE.Group();
  armature.name = 'BridgeLeftHandArmature';

  const bones: THREE.Bone[] = [];
  const bonesByName = new Map<HandJointName, THREE.Bone>();

  for (let i = 0; i < template.jointOrder.length; i++) {
    const name = template.jointOrder[i];
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.copy(template.boneRestPositions[i]);
    bone.quaternion.copy(template.boneRestQuaternions[i]);
    bone.scale.copy(template.boneRestScales[i]);
    armature.add(bone);
    bones.push(bone);
    if ((HAND_JOINT_NAMES as readonly string[]).includes(name)) {
      bonesByName.set(name, bone);
    }
  }

  const geometry = template.baseGeometry.clone();
  const placeholderMat = new THREE.MeshStandardMaterial({ color: 0xd9a482, roughness: 0.68 });
  const skinnedMesh = new THREE.SkinnedMesh(geometry, placeholderMat);
  skinnedMesh.name = 'BridgeLeftHandMesh';
  skinnedMesh.castShadow = true;
  skinnedMesh.receiveShadow = true;
  skinnedMesh.frustumCulled = false;

  const skeleton = new THREE.Skeleton(
    bones,
    template.boneInverses.map((m) => m.clone()),
  );
  skinnedMesh.bind(skeleton, template.bindMatrix.clone());
  armature.add(skinnedMesh);

  const restRig = buildHandRestRigFromBones(bonesByName);
  const textures = createTexturesFromCanvases(template.canvases);

  let disposed = false;
  return {
    armature,
    skinnedMesh,
    bonesByName,
    restRig,
    textures,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      geometry.dispose();
      placeholderMat.dispose();
      skeleton.dispose();
      textures.map?.dispose();
      textures.normalMap?.dispose();
      textures.bumpMap?.dispose();
      textures.roughnessMap?.dispose();
    },
  };
}

/**
 * Loads the rigged WebXR left hand GLB (cached across calls), splits its geometry into
 * gloved/bare material groups, computes vertex tangents, bakes 1024x1024 UV-aligned
 * tangent-space normal/albedo/roughness skin textures, and returns an independently
 * disposable SkinnedMesh instance.
 */
export async function loadRiggedLeftHand(url: string = LEFT_HAND_MODEL_URL): Promise<RiggedLeftHandAsset> {
  let promise = templateCache.get(url);
  if (!promise) {
    promise = loadTemplate(url).catch((err) => {
      templateCache.delete(url);
      throw err;
    });
    templateCache.set(url, promise);
  }
  const template = await promise;
  return instantiateFromTemplate(template);
}
