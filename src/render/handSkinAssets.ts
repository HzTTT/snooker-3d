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
  readonly bump: HTMLCanvasElement;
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

const KNUCKLE_JOINTS: readonly { readonly name: HandJointName; readonly radius: number; readonly crease: number }[] = [
  { name: 'index-finger-phalanx-proximal', radius: 0.014, crease: 0.55 },
  { name: 'index-finger-phalanx-intermediate', radius: 0.011, crease: 0.95 },
  { name: 'index-finger-phalanx-distal', radius: 0.0095, crease: 0.72 },
  { name: 'middle-finger-phalanx-proximal', radius: 0.014, crease: 0.58 },
  { name: 'middle-finger-phalanx-intermediate', radius: 0.0115, crease: 0.95 },
  { name: 'middle-finger-phalanx-distal', radius: 0.0095, crease: 0.72 },
  { name: 'ring-finger-phalanx-proximal', radius: 0.013, crease: 0.52 },
  { name: 'ring-finger-phalanx-intermediate', radius: 0.0108, crease: 0.90 },
  { name: 'ring-finger-phalanx-distal', radius: 0.009, crease: 0.68 },
  { name: 'pinky-finger-phalanx-proximal', radius: 0.0115, crease: 0.45 },
  { name: 'pinky-finger-phalanx-intermediate', radius: 0.0095, crease: 0.85 },
  { name: 'pinky-finger-phalanx-distal', radius: 0.008, crease: 0.62 },
  { name: 'thumb-phalanx-proximal', radius: 0.0135, crease: 0.50 },
  { name: 'thumb-phalanx-distal', radius: 0.011, crease: 0.88 },
];

const TIP_JOINTS: readonly HandJointName[] = [
  'thumb-tip',
  'index-finger-tip',
  'middle-finger-tip',
  'ring-finger-tip',
  'pinky-finger-tip',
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

  const size = 512;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  if (!albedoCtx || !bumpCtx || !roughCtx) return null;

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
  for (let ji = 0; ji < jointOrder.length; ji++) {
    const jp = boneRestPositions[ji].clone().sub(wristPos).applyQuaternion(toHandQ);
    const jf = new THREE.Vector3(0, 0, -1).applyQuaternion(boneRestQuaternions[ji]).applyQuaternion(toHandQ).normalize();
    jointPosMap.set(jointOrder[ji], jp);
    jointFwdMap.set(jointOrder[ji], jf);
  }

  const knuckles = KNUCKLE_JOINTS.map((k) => ({
    pos: jointPosMap.get(k.name) ?? new THREE.Vector3(),
    fwd: jointFwdMap.get(k.name) ?? new THREE.Vector3(1, 0, 0),
    radius: k.radius,
    crease: k.crease,
  }));

  const tips = TIP_JOINTS.map((name) => jointPosMap.get(name) ?? new THREE.Vector3());

  const tendonZ = [
    jointPosMap.get('pinky-finger-phalanx-proximal')?.z ?? -0.035,
    jointPosMap.get('ring-finger-phalanx-proximal')?.z ?? -0.017,
    jointPosMap.get('middle-finger-phalanx-proximal')?.z ?? 0.002,
    jointPosMap.get('index-finger-phalanx-proximal')?.z ?? 0.023,
  ];

  const aImg = albedoCtx.createImageData(size, size);
  const bImg = bumpCtx.createImageData(size, size);
  const rImg = roughCtx.createImageData(size, size);
  const aBuf = aImg.data;
  const bBuf = bImg.data;
  const rBuf = rImg.data;
  const filled = new Uint8Array(size * size);

  for (let p = 0; p < size * size; p++) {
    const o = p * 4;
    aBuf[o] = 214;
    aBuf[o + 1] = 165;
    aBuf[o + 2] = 136;
    aBuf[o + 3] = 255;
    bBuf[o] = 128;
    bBuf[o + 1] = 128;
    bBuf[o + 2] = 128;
    bBuf[o + 3] = 255;
    rBuf[o] = 176;
    rBuf[o + 1] = 176;
    rBuf[o + 2] = 176;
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

        const lowNoise = valueNoise3D(wx * 38 + 3.1, wy * 38 + 1.7, wz * 38 + 2.4) - 0.5;
        const midNoise = valueNoise3D(wx * 130 + 7.4, wy * 130 + 5.2, wz * 130 + 9.1) - 0.5;
        const poreNoise = valueNoise3D(wx * 520 + 13.7, wy * 520 + 8.3, wz * 520 + 4.9) - 0.5;
        const microGrain = valueNoise3D(wx * 940 + 21.3, wy * 940 + 14.8, wz * 940 + 6.2) - 0.5;

        let knuckleBlush = 0;
        let creaseDepth = 0;
        for (let k = 0; k < knuckles.length; k++) {
          const kn = knuckles[k];
          const dx = wx - kn.pos.x;
          const dy = wy - kn.pos.y;
          const dz = wz - kn.pos.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          const r2 = kn.radius * kn.radius;
          if (d2 > r2 * 2.4) continue;

          const falloff = Math.exp(-d2 / (r2 * 0.70));
          knuckleBlush = Math.max(knuckleBlush, falloff);

          if (dorsal > 0.20) {
            const axial = dx * kn.fwd.x + dy * kn.fwd.y + dz * kn.fwd.z;
            const c0 = Math.exp(-Math.pow(axial / 0.00125, 2));
            const c1 = 0.72 * Math.exp(-Math.pow((axial - 0.0023) / 0.0010, 2));
            const c2 = 0.62 * Math.exp(-Math.pow((axial + 0.0022) / 0.0010, 2));
            creaseDepth = Math.max(creaseDepth, (c0 + c1 + c2) * falloff * kn.crease * smoothstep(0.20, 0.68, dorsal));
          }
        }

        let tipBlush = 0;
        for (let k = 0; k < tips.length; k++) {
          const tp = tips[k];
          const d2 = (wx - tp.x) ** 2 + (wy - tp.y) ** 2 + (wz - tp.z) ** 2;
          if (d2 < 0.00048) {
            tipBlush = Math.max(tipBlush, Math.exp(-d2 / 0.00019));
          }
        }

        const metacarpalZone = smoothstep(0.012, 0.034, wx) * (1 - smoothstep(0.072, 0.095, wx));
        let tendonRidge = 0;
        for (let k = 0; k < tendonZ.length; k++) {
          const dz = wz - tendonZ[k] * THREE.MathUtils.clamp((wx - 0.006) / 0.082, 0.25, 1.0);
          tendonRidge = Math.max(tendonRidge, Math.exp(-Math.pow(dz / 0.0048, 2)));
        }
        const dorsalHand = metacarpalZone * smoothstep(0.35, 0.82, dorsal);
        const tendonShadow = dorsalHand * (1 - tendonRidge) * 0.55;
        const veinValley = dorsalHand * (1 - tendonRidge) * Math.max(0, lowNoise + 0.36);

        const palmSoft = palmar * smoothstep(0.012, 0.055, wx) * (1 - smoothstep(0.088, 0.12, wx));
        const wristShade = (1 - smoothstep(-0.004, 0.022, wx)) * 0.38;

        const rosy = knuckleBlush * (0.42 + 0.58 * dorsal) + tipBlush * 0.86;
        const r =
          217
          + lowNoise * 16
          + midNoise * 8
          + rosy * 19
          + palmSoft * 13
          + dorsalHand * tendonRidge * 9
          - tendonShadow * 8
          - veinValley * 14
          - creaseDepth * 23
          - wristShade * 6;
        const g =
          164
          + lowNoise * 12
          + midNoise * 6
          - rosy * 7
          + palmSoft * 13
          + dorsalHand * tendonRidge * 7
          - tendonShadow * 7
          - veinValley * 7
          - creaseDepth * 26
          - wristShade * 7;
        const b =
          133
          + lowNoise * 9
          + midNoise * 5
          - rosy * 9
          + palmSoft * 14
          + dorsalHand * tendonRidge * 5
          - tendonShadow * 6
          + veinValley * 4
          - creaseDepth * 22
          - wristShade * 7;

        const bumpVal =
          128
          + poreNoise * 38
          + microGrain * 22
          + midNoise * 16
          + dorsalHand * tendonRidge * 24
          - tendonShadow * 14
          - creaseDepth * 68;

        const roughVal =
          182
          - knuckleBlush * dorsal * 34
          - tipBlush * 22
          - dorsalHand * tendonRidge * 18
          + tendonShadow * 10
          + creaseDepth * 42
          - poreNoise * 18;

        const pIdx = py * size + px;
        const o = pIdx * 4;
        aBuf[o] = clampByte(r);
        aBuf[o + 1] = clampByte(g);
        aBuf[o + 2] = clampByte(b);
        aBuf[o + 3] = 255;

        const bv = clampByte(bumpVal);
        bBuf[o] = bv;
        bBuf[o + 1] = bv;
        bBuf[o + 2] = bv;
        bBuf[o + 3] = 255;

        const rv = clampByte(roughVal);
        rBuf[o] = rv;
        rBuf[o + 1] = rv;
        rBuf[o + 2] = rv;
        rBuf[o + 3] = 255;

        filled[pIdx] = 1;
      }
    }
  }

  const nextFilled = new Uint8Array(filled);
  for (let pass = 0; pass < 6; pass++) {
    nextFilled.set(filled);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        if (filled[idx]) continue;

        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sbump = 0;
        let srough = 0;
        let count = 0;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= size) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= size) continue;
            const nIdx = ny * size + nx;
            if (!filled[nIdx]) continue;
            const no = nIdx * 4;
            sr += aBuf[no];
            sg += aBuf[no + 1];
            sb += aBuf[no + 2];
            sbump += bBuf[no];
            srough += rBuf[no];
            count++;
          }
        }

        if (count > 0) {
          const o = idx * 4;
          aBuf[o] = Math.round(sr / count);
          aBuf[o + 1] = Math.round(sg / count);
          aBuf[o + 2] = Math.round(sb / count);
          const bv = Math.round(sbump / count);
          bBuf[o] = bv;
          bBuf[o + 1] = bv;
          bBuf[o + 2] = bv;
          const rv = Math.round(srough / count);
          rBuf[o] = rv;
          rBuf[o + 1] = rv;
          rBuf[o + 2] = rv;
          nextFilled[idx] = 1;
        }
      }
    }
    filled.set(nextFilled);
  }

  albedoCtx.putImageData(aImg, 0, 0);
  bumpCtx.putImageData(bImg, 0, 0);
  roughCtx.putImageData(rImg, 0, 0);

  return {
    albedo: albedoCanvas,
    bump: bumpCanvas,
    roughness: roughCanvas,
  };
}

function createTexturesFromCanvases(canvases: BakedCanvases | null): HandSkinTextures {
  if (!canvases) {
    return { map: null, bumpMap: null, roughnessMap: null };
  }

  const map = new THREE.CanvasTexture(canvases.albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(canvases.bump);
  bumpMap.flipY = false;
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(canvases.roughness);
  roughnessMap.flipY = false;
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.needsUpdate = true;

  return { map, bumpMap, roughnessMap };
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
      textures.bumpMap?.dispose();
      textures.roughnessMap?.dispose();
    },
  };
}

/**
 * Loads the rigged WebXR left hand GLB (cached across calls), splits its geometry into
 * gloved/bare material groups, bakes UV-aligned anatomical skin textures, and returns
 * an independently disposable SkinnedMesh instance.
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
