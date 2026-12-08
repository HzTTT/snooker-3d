#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as THREE from 'three';

const ROOT_DIR = process.cwd();
const CACHE_DIR = path.resolve(ROOT_DIR, 'tools/.asset-cache');
const PBR_OUT_DIR = path.join(CACHE_DIR, 'pbr');
const MODELS_DIR = path.resolve(ROOT_DIR, 'public/models');
const ANIMS_DIR = path.resolve(MODELS_DIR, 'animations');

const MAKEHUMAN_BASE_URL = 'https://raw.githubusercontent.com/ffunch/vrm-avatar-maker/main/web/assets/';
const RPM_ANIM_BASE_URL = 'https://raw.githubusercontent.com/readyplayerme/animation-library/master/';

const HUMANOID_BONES = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'leftEye',
  'rightEye',
  'leftShoulder',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightShoulder',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
];

const PLAYER_DIMS = {
  ankleHeight: 0.08,
  shinLen: 0.42,
  thighLen: 0.43,
  hipHalfWidth: 0.105,
  spineToHip: 0.07,
  spineLen: 0.23,
  chestLen: 0.24,
  neckLen: 0.09,
  clavicleRootX: 0.042,
  shoulderHalfWidth: 0.205,
  shoulderChestY: 0.205,
  upperArmLen: 0.295,
  forearmLen: 0.265,
  handLen: 0.095,
  eyeHalfWidth: 0.032,
  eyeY: 0.095,
  eyeZ: 0.082,
};

const REFEREE_DIMS = {
  ankleHeight: 0.085,
  shinLen: 0.435,
  thighLen: 0.445,
  hipHalfWidth: 0.095,
  spineToHip: 0.068,
  spineLen: 0.225,
  chestLen: 0.235,
  neckLen: 0.082,
  clavicleRootX: 0.038,
  shoulderHalfWidth: 0.172,
  shoulderChestY: 0.203,
  upperArmLen: 0.32,
  forearmLen: 0.295,
  handLen: 0.088,
  eyeHalfWidth: 0.03,
  eyeY: 0.092,
  eyeZ: 0.078,
};

const FLOAT = 5126;
const UINT = 5125;
const USHORT = 5123;

const TYPED = { f: Float32Array, I: Uint32Array, h: Int16Array, H: Uint16Array };

function viewOf(buffer, [offset, count, kind]) {
  return new TYPED[kind](buffer, offset, count);
}

function unplane(buffer, layout) {
  for (const [offset, count, , flag] of Object.values(layout)) {
    if (flag !== 'planes' && flag !== 'xyz') continue;
    const u8 = new Uint8Array(buffer, offset, count * 2);
    const copy = u8.slice();
    if (flag === 'planes') {
      for (let i = 0; i < count; i++) {
        u8[i * 2] = copy[i];
        u8[i * 2 + 1] = copy[count + i];
      }
    } else {
      const n = count / 3;
      for (let k = 0; k < 3; k++) {
        for (let i = 0; i < n; i++) {
          const from = k * n + i;
          const to = (i * 3 + k) * 2;
          u8[to] = copy[from];
          u8[to + 1] = copy[count + from];
        }
      }
    }
  }
  return buffer;
}

function sparseTarget(buffer, layout, name) {
  const gaps = viewOf(buffer, layout[`${name}:g`]);
  const idx = new Uint32Array(gaps.length);
  for (let i = 0, v = -1; i < gaps.length; i++) idx[i] = v += gaps[i];
  return { idx, d: viewOf(buffer, layout[`${name}:d`]) };
}

async function fetchCached(url, relPath) {
  const full = path.join(CACHE_DIR, relPath);
  if (fs.existsSync(full) && fs.statSync(full).size > 64) {
    return fs.readFileSync(full);
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(full, buf);
      return buf;
    } catch (err) {
      if (attempt === 4) throw err;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  throw new Error(`Failed to fetch ${url}`);
}

async function loadMakeHumanJson(rel) {
  const buf = await fetchCached(`${MAKEHUMAN_BASE_URL}${rel}`, path.join('mh', rel));
  return JSON.parse(buf.toString('utf8'));
}

async function loadMakeHumanBin(rel) {
  const gz = await fetchCached(`${MAKEHUMAN_BASE_URL}${rel}.gz`, path.join('mh', `${rel}.gz`));
  const raw = gz[0] === 0x1f && gz[1] === 0x8b ? zlib.gunzipSync(gz) : gz;
  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
}

async function loadMakeHumanBase() {
  const [baseInfo, baseBin, macroInfo, macroBin, rig, skinBin, faceInfo, faceBin] = await Promise.all([
    loadMakeHumanJson('base.json'),
    loadMakeHumanBin('base.bin'),
    loadMakeHumanJson('macros.json'),
    loadMakeHumanBin('macros.bin'),
    loadMakeHumanJson('rig.json'),
    loadMakeHumanBin('skin.bin'),
    loadMakeHumanJson('faces.json'),
    loadMakeHumanBin('faces.bin'),
  ]);
  for (const [bin, info] of [
    [baseBin, baseInfo],
    [macroBin, macroInfo],
    [skinBin, rig],
    [faceBin, faceInfo],
  ]) {
    unplane(bin, info.layout);
  }
  const N = baseInfo.vertexCount;
  const targets = {};
  for (const name of Object.keys(macroInfo.targets)) {
    if (macroInfo.layout[`${name}:g`]) {
      targets[name] = sparseTarget(macroBin, macroInfo.layout, name);
    }
  }
  const faceShapes = {};
  for (const name of Object.keys(faceInfo.targets)) {
    const { idx, d } = sparseTarget(faceBin, faceInfo.layout, name);
    const dense = new Float32Array(N * 3);
    const s = faceInfo.quant / baseInfo.unitsPerMeter;
    for (let i = 0; i < idx.length; i++) {
      for (let k = 0; k < 3; k++) dense[idx[i] * 3 + k] = d[i * 3 + k] * s;
    }
    faceShapes[name] = dense;
  }
  return {
    N,
    rig,
    targets,
    faceShapes,
    macro: macroInfo.macro,
    quant: macroInfo.quant,
    unitsPerMeter: baseInfo.unitsPerMeter,
    rest: viewOf(baseBin, baseInfo.layout.positions),
    body: {
      source: viewOf(baseBin, baseInfo.layout.source),
      uv: viewOf(baseBin, baseInfo.layout.uv),
      indices: viewOf(baseBin, baseInfo.layout.indices),
    },
    joints: viewOf(skinBin, rig.layout.joints),
    weights: viewOf(skinBin, rig.layout.weights),
  };
}

function macroComponents(base, name, value) {
  const out = [];
  for (const p of base.macro.macrotargets[name].parts) {
    if (value > p.lowest && value < p.highest) {
      const pct = (value - p.lowest) / (p.highest - p.lowest);
      if (p.low) out.push([p.low, 1 - pct]);
      if (p.high) out.push([p.high, pct]);
    }
  }
  return out;
}

function morphBody(base, body) {
  const c = Object.fromEntries(
    ['gender', 'age', 'muscle', 'weight'].map((k) => [k, macroComponents(base, k, body[k])]),
  );
  const sum = Object.values(body.race).reduce((a, b) => a + b, 0) || 1;
  const stack = [];
  for (const [r, rw] of Object.entries(body.race)) {
    if (rw / sum <= 0.0001) continue;
    for (const [a, aw] of c.age) {
      for (const [g, gw] of c.gender) {
        stack.push([`${r}-${g}-${a}`, (rw / sum) * gw * aw]);
      }
    }
  }
  for (const [g, gw] of c.gender) {
    for (const [a, aw] of c.age) {
      for (const [mu, mw] of c.muscle) {
        for (const [we, ww] of c.weight) {
          stack.push([`universal-${g}-${a}-${mu}-${we}`, gw * aw * mw * ww]);
        }
      }
    }
  }
  const out = new Float32Array(base.rest);
  for (const [name, w] of stack) {
    if (w <= 0.01 || !base.targets[name]) continue;
    const { idx, d } = base.targets[name];
    const s = w * base.quant;
    for (let i = 0; i < idx.length; i++) {
      const v = idx[i] * 3;
      out[v] += d[i * 3] * s;
      out[v + 1] += d[i * 3 + 1] * s;
      out[v + 2] += d[i * 3 + 2] * s;
    }
  }
  return out;
}

function itemSkin(baseJoints, baseWeights, refs, refWeights) {
  const n = refs.length / 3;
  const joints = new Uint16Array(n * 4);
  const weights = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    const acc = new Map();
    for (let r = 0; r < 3; r++) {
      const w = refWeights[v * 3 + r];
      const b = refs[v * 3 + r];
      if (!w) continue;
      for (let k = 0; k < 4; k++) {
        const bw = baseWeights[b * 4 + k];
        if (!bw) continue;
        const j = baseJoints[b * 4 + k];
        acc.set(j, (acc.get(j) ?? 0) + bw * w);
      }
    }
    const top = [...acc]
      .filter(([, w]) => w > 0.001)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    const total = top.reduce((s, [, w]) => s + w, 0) || 1;
    top.forEach(([j, w], k) => {
      joints[v * 4 + k] = j;
      weights[v * 4 + k] = w / total;
    });
    if (!top.length) weights[v * 4] = 1;
  }
  return { joints, weights };
}

function itemDeltas(baseDelta, refs, refWeights) {
  const n = refs.length / 3;
  const out = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) {
    for (let r = 0; r < 3; r++) {
      const w = refWeights[v * 3 + r];
      if (!w) continue;
      const b = refs[v * 3 + r] * 3;
      for (let k = 0; k < 3; k++) out[v * 3 + k] += w * baseDelta[b + k];
    }
  }
  return out;
}

async function loadMakeHumanItem(base, id) {
  const [info, bin] = await Promise.all([loadMakeHumanJson(`items/${id}.json`), loadMakeHumanBin(`items/${id}.bin`)]);
  const L = info.layout;
  unplane(bin, L);
  const item = {
    id,
    info,
    source: viewOf(bin, L.source),
    uv: viewOf(bin, L.uv),
    indices: viewOf(bin, L.indices),
    refs: viewOf(bin, L.refs),
    weights: viewOf(bin, L.weights),
    offsets: viewOf(bin, L.offsets),
    hides: viewOf(bin, L.delete),
  };
  item.skin = itemSkin(base.joints, base.weights, item.refs, item.weights);
  item.faceShapes = Object.fromEntries(
    Object.entries(base.faceShapes).map(([k, d]) => [k, itemDeltas(d, item.refs, item.weights)]),
  );
  return item;
}

function fitItem(item, current) {
  const out = new Float32Array(item.info.vertexCount * 3);
  const sc = item.info.scale;
  const axisScale = (axis, k) =>
    sc[axis] ? Math.abs(current[sc[axis][0] * 3 + k] - current[sc[axis][1] * 3 + k]) / sc[axis][2] : 1;
  const s = [axisScale('x', 0), axisScale('y', 1), axisScale('z', 2)];
  const { refs, weights: w, offsets: o } = item;
  for (let i = 0; i < item.info.vertexCount; i++) {
    const r0 = refs[i * 3] * 3;
    const r1 = refs[i * 3 + 1] * 3;
    const r2 = refs[i * 3 + 2] * 3;
    const w0 = w[i * 3];
    const w1 = w[i * 3 + 1];
    const w2 = w[i * 3 + 2];
    for (let k = 0; k < 3; k++) {
      out[i * 3 + k] = w0 * current[r0 + k] + w1 * current[r1 + k] + w2 * current[r2 + k] + o[i * 3 + k] * s[k];
    }
  }
  return out;
}

function fitRig(rig, current) {
  const pt = (end) => {
    const list = end.cube ? rig.cubes[end.cube] : end.mean;
    const p = new THREE.Vector3();
    for (const i of list) {
      p.x += current[i * 3];
      p.y += current[i * 3 + 1];
      p.z += current[i * 3 + 2];
    }
    return p.divideScalar(list.length);
  };
  return {
    heads: rig.bones.map((b) => pt(b.head)),
    tails: rig.bones.map((b) => pt(b.tail)),
  };
}

function buildTPoseMatrices(rig, heads, tails) {
  const matrices = rig.bones.map(() => new THREE.Matrix4());
  const index = Object.fromEntries(rig.bones.map((b, i) => [b.name, i]));
  for (const [side, sign] of [
    ['l', 1],
    ['r', -1],
  ]) {
    for (const part of ['upperarm', 'lowerarm', 'hand']) {
      const i = index[`${part}_${side}`];
      const h = heads[i].clone().applyMatrix4(matrices[i]);
      const t = tails[i].clone().applyMatrix4(matrices[i]);
      const q = new THREE.Quaternion().setFromUnitVectors(t.sub(h).normalize(), new THREE.Vector3(sign, 0, 0));
      const turn = new THREE.Matrix4()
        .makeTranslation(h.x, h.y, h.z)
        .multiply(new THREE.Matrix4().makeRotationFromQuaternion(q))
        .multiply(new THREE.Matrix4().makeTranslation(-h.x, -h.y, -h.z));
      const moved = rig.bones.map(() => false);
      rig.bones.forEach((b, j) => {
        moved[j] = j === i || (b.parent >= 0 && moved[b.parent]);
      });
      moved.forEach((m, j) => {
        if (m) matrices[j].premultiply(turn);
      });
    }
  }
  return matrices;
}

function skinPositions(positions, joints, weights, matrices) {
  const out = new Float32Array(positions.length);
  const e = matrices.map((m) => m.elements);
  for (let v = 0; v < positions.length / 3; v++) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    let ox = 0;
    let oy = 0;
    let oz = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights[v * 4 + k];
      if (!w) continue;
      const m = e[joints[v * 4 + k]];
      ox += w * (m[0] * x + m[4] * y + m[8] * z + m[12]);
      oy += w * (m[1] * x + m[5] * y + m[9] * z + m[13]);
      oz += w * (m[2] * x + m[6] * y + m[10] * z + m[14]);
    }
    out[v * 3] = ox;
    out[v * 3 + 1] = oy;
    out[v * 3 + 2] = oz;
  }
  return out;
}

function smoothNormals(positions, source, indices) {
  const acc = new Float32Array(positions.length);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < indices.length; i += 3) {
    const ia = source[indices[i]] * 3;
    const ib = source[indices[i + 1]] * 3;
    const ic = source[indices[i + 2]] * 3;
    a.fromArray(positions, ia);
    b.fromArray(positions, ib).sub(a);
    c.fromArray(positions, ic).sub(a);
    b.cross(c);
    for (const v of [ia, ib, ic]) {
      acc[v] += b.x;
      acc[v + 1] += b.y;
      acc[v + 2] += b.z;
    }
  }
  for (let v = 0; v < acc.length; v += 3) {
    const l = Math.hypot(acc[v], acc[v + 1], acc[v + 2]);
    if (l > 1e-8) {
      acc[v] /= l;
      acc[v + 1] /= l;
      acc[v + 2] /= l;
    } else {
      acc[v + 1] = 1;
    }
  }
  return acc;
}

function buildTargetHumanoidHeads(dims) {
  const hipsY = dims.ankleHeight + dims.shinLen + dims.thighLen;
  const spineY = hipsY + dims.spineToHip;
  const chestY = spineY + dims.spineLen;
  const neckY = chestY + dims.chestLen;
  const headY = neckY + dims.neckLen;
  const shoulderY = chestY + dims.shoulderChestY;
  const clavX = dims.clavicleRootX;
  const upperArmX = dims.shoulderHalfWidth;
  const lowerArmX = upperArmX + dims.upperArmLen;
  const handX = lowerArmX + dims.forearmLen;
  return {
    hips: new THREE.Vector3(0, hipsY, 0),
    spine: new THREE.Vector3(0, spineY, 0),
    chest: new THREE.Vector3(0, chestY, 0),
    neck: new THREE.Vector3(0, neckY, 0),
    head: new THREE.Vector3(0, headY, 0),
    leftEye: new THREE.Vector3(dims.eyeHalfWidth, headY + dims.eyeY, dims.eyeZ),
    rightEye: new THREE.Vector3(-dims.eyeHalfWidth, headY + dims.eyeY, dims.eyeZ),
    leftShoulder: new THREE.Vector3(clavX, shoulderY, 0.006),
    leftUpperArm: new THREE.Vector3(upperArmX, shoulderY, 0.006),
    leftLowerArm: new THREE.Vector3(lowerArmX, shoulderY, 0.006),
    leftHand: new THREE.Vector3(handX, shoulderY, 0.006),
    rightShoulder: new THREE.Vector3(-clavX, shoulderY, 0.006),
    rightUpperArm: new THREE.Vector3(-upperArmX, shoulderY, 0.006),
    rightLowerArm: new THREE.Vector3(-lowerArmX, shoulderY, 0.006),
    rightHand: new THREE.Vector3(-handX, shoulderY, 0.006),
    leftUpperLeg: new THREE.Vector3(dims.hipHalfWidth, hipsY, 0),
    leftLowerLeg: new THREE.Vector3(dims.hipHalfWidth, dims.ankleHeight + dims.shinLen, 0),
    leftFoot: new THREE.Vector3(dims.hipHalfWidth, dims.ankleHeight, 0),
    rightUpperLeg: new THREE.Vector3(-dims.hipHalfWidth, hipsY, 0),
    rightLowerLeg: new THREE.Vector3(-dims.hipHalfWidth, dims.ankleHeight + dims.shinLen, 0),
    rightFoot: new THREE.Vector3(-dims.hipHalfWidth, dims.ankleHeight, 0),
  };
}

function buildCanonicalRigAndWarp(baseRig, rawHeadsM, dims) {
  const mhByName = Object.fromEntries(baseRig.bones.map((b, i) => [b.name, i]));
  const vrmToMh = {
    hips: 'pelvis',
    spine: 'spine_01',
    chest: 'spine_02',
    neck: 'neck_01',
    head: 'head',
    leftEye: 'eye_l',
    rightEye: 'eye_r',
    leftShoulder: 'clavicle_l',
    leftUpperArm: 'upperarm_l',
    leftLowerArm: 'lowerarm_l',
    leftHand: 'hand_l',
    rightShoulder: 'clavicle_r',
    rightUpperArm: 'upperarm_r',
    rightLowerArm: 'lowerarm_r',
    rightHand: 'hand_r',
    leftUpperLeg: 'thigh_l',
    leftLowerLeg: 'calf_l',
    leftFoot: 'foot_l',
    rightUpperLeg: 'thigh_r',
    rightLowerLeg: 'calf_r',
    rightFoot: 'foot_r',
  };
  const targetHeads = buildTargetHumanoidHeads(dims);

  // Align each MakeHuman bone cleanly to canonical solver proportions
  const srcHeads = baseRig.bones.map((b, i) => rawHeadsM[i].clone());
  const mhHipsY = srcHeads[mhByName.pelvis].y;
  const mhFootY = Math.min(srcHeads[mhByName.foot_l].y, srcHeads[mhByName.foot_r].y);
  const globalScale = (targetHeads.hips.y - dims.ankleHeight) / Math.max(0.3, mhHipsY - mhFootY);

  const dstHeads = baseRig.bones.map((b, i) => {
    const p = srcHeads[i].clone();
    return new THREE.Vector3(p.x * globalScale, (p.y - mhFootY) * globalScale + dims.ankleHeight, p.z * globalScale);
  });

  for (const hb of HUMANOID_BONES) {
    if (hb === 'head' || hb === 'leftEye' || hb === 'rightEye') continue;
    const mhIdx = mhByName[vrmToMh[hb]];
    if (mhIdx !== undefined) {
      dstHeads[mhIdx] = targetHeads[hb].clone();
    }
  }

  // Align MakeHuman's skull rigidly so sculpted eye sockets & eyeballs land exactly on targetHeads.leftEye/rightEye
  const mhHeadIdx = mhByName.head;
  const mhEyeLIdx = mhByName.eye_l;
  const mhEyeRIdx = mhByName.eye_r;
  const srcEyeMid = srcHeads[mhEyeLIdx].clone().add(srcHeads[mhEyeRIdx]).multiplyScalar(0.5);
  const tgtEyeMid = targetHeads.leftEye.clone().add(targetHeads.rightEye).multiplyScalar(0.5);
  dstHeads[mhHeadIdx] = tgtEyeMid.clone().sub(srcEyeMid.clone().sub(srcHeads[mhHeadIdx]).multiplyScalar(globalScale));
  dstHeads[mhEyeLIdx] = tgtEyeMid.clone().add(srcHeads[mhEyeLIdx].clone().sub(srcEyeMid).multiplyScalar(globalScale));
  dstHeads[mhEyeRIdx] = tgtEyeMid.clone().add(srcHeads[mhEyeRIdx].clone().sub(srcEyeMid).multiplyScalar(globalScale));
  targetHeads.leftEye.copy(dstHeads[mhEyeLIdx]);
  targetHeads.rightEye.copy(dstHeads[mhEyeRIdx]);

  // Keep upperChest midway between chest and neck, and shift finger/toe/descendant bones rigidly with their parent
  const upperChestIdx = mhByName.spine_03;
  if (upperChestIdx !== undefined) {
    dstHeads[upperChestIdx] = targetHeads.chest.clone().lerp(targetHeads.neck, 0.55);
  }
  for (let i = 0; i < baseRig.bones.length; i++) {
    const b = baseRig.bones[i];
    if (Object.values(vrmToMh).includes(b.name) || b.name === 'spine_03' || b.name === 'Root') continue;
    if (b.parent >= 0) {
      const localOffset = srcHeads[i].clone().sub(srcHeads[b.parent]).multiplyScalar(globalScale);
      dstHeads[i] = dstHeads[b.parent].clone().add(localOffset);
    }
  }
  dstHeads[0].set(0, 0, 0);

  // Per-bone affine warp matrices: map source head to dst head + axial scale toward child
  const childByMh = new Map();
  const preferredChild = {
    pelvis: 'spine_01',
    spine_01: 'spine_02',
    spine_02: 'neck_01',
    spine_03: 'neck_01',
    neck_01: 'head',
    clavicle_l: 'upperarm_l',
    upperarm_l: 'lowerarm_l',
    lowerarm_l: 'hand_l',
    clavicle_r: 'upperarm_r',
    upperarm_r: 'lowerarm_r',
    lowerarm_r: 'hand_r',
    thigh_l: 'calf_l',
    calf_l: 'foot_l',
    thigh_r: 'calf_r',
    calf_r: 'foot_r',
  };
  for (const [pName, cName] of Object.entries(preferredChild)) {
    if (mhByName[pName] !== undefined && mhByName[cName] !== undefined) {
      childByMh.set(mhByName[pName], mhByName[cName]);
    }
  }

  const warpMatrices = baseRig.bones.map((b, i) => {
    const sH = srcHeads[i];
    const dH = dstHeads[i];
    let sx = globalScale;
    let sy = globalScale;
    let sz = globalScale;
    const cIdx = childByMh.get(i);
    if (cIdx !== undefined) {
      const sVec = srcHeads[cIdx].clone().sub(sH);
      const dVec = dstHeads[cIdx].clone().sub(dH);
      const sLen = sVec.length();
      const dLen = dVec.length();
      if (sLen > 1e-4 && dLen > 1e-4) {
        const axial = dLen / sLen;
        if (Math.abs(sVec.x) >= Math.abs(sVec.y) && Math.abs(sVec.x) >= Math.abs(sVec.z)) {
          sx = axial;
        } else if (Math.abs(sVec.y) >= Math.abs(sVec.z)) {
          sy = axial;
        } else {
          sz = axial;
        }
      }
    }
    return new THREE.Matrix4()
      .makeTranslation(dH.x, dH.y, dH.z)
      .multiply(new THREE.Matrix4().makeScale(sx, sy, sz))
      .multiply(new THREE.Matrix4().makeTranslation(-sH.x, -sH.y, -sH.z));
  });

  // Share the exact rigid skull warp across head, eye_l, and eye_r so eyeballs stay concentric inside eyelids
  warpMatrices[mhEyeLIdx].copy(warpMatrices[mhHeadIdx]);
  warpMatrices[mhEyeRIdx].copy(warpMatrices[mhHeadIdx]);

  // Build compacted canonical VRM 1.0 export skeleton:
  // 21 HUMANOID_BONES first (exact hierarchy matching HUMANOID_PARENTS), plus toes and finger bones.
  const exportBones = [];
  const exportIndexByName = new Map();
  const addBone = (name, parentName, head) => {
    const parent = parentName === null ? -1 : exportIndexByName.get(parentName);
    const idx = exportBones.length;
    exportBones.push({ name, parent, head: head.clone() });
    exportIndexByName.set(name, idx);
    return idx;
  };

  addBone('hips', null, targetHeads.hips);
  addBone('spine', 'hips', targetHeads.spine);
  addBone('chest', 'spine', targetHeads.chest);
  addBone('neck', 'chest', targetHeads.neck);
  addBone('head', 'neck', targetHeads.head);
  addBone('leftEye', 'head', targetHeads.leftEye);
  addBone('rightEye', 'head', targetHeads.rightEye);
  addBone('leftShoulder', 'chest', targetHeads.leftShoulder);
  addBone('leftUpperArm', 'leftShoulder', targetHeads.leftUpperArm);
  addBone('leftLowerArm', 'leftUpperArm', targetHeads.leftLowerArm);
  addBone('leftHand', 'leftLowerArm', targetHeads.leftHand);
  addBone('rightShoulder', 'chest', targetHeads.rightShoulder);
  addBone('rightUpperArm', 'rightShoulder', targetHeads.rightUpperArm);
  addBone('rightLowerArm', 'rightUpperArm', targetHeads.rightLowerArm);
  addBone('rightHand', 'rightLowerArm', targetHeads.rightHand);
  addBone('leftUpperLeg', 'hips', targetHeads.leftUpperLeg);
  addBone('leftLowerLeg', 'leftUpperLeg', targetHeads.leftLowerLeg);
  addBone('leftFoot', 'leftLowerLeg', targetHeads.leftFoot);
  addBone('rightUpperLeg', 'hips', targetHeads.rightUpperLeg);
  addBone('rightLowerLeg', 'rightUpperLeg', targetHeads.rightLowerLeg);
  addBone('rightFoot', 'rightLowerLeg', targetHeads.rightFoot);

  // Add toes and finger chains from MakeHuman so hands/feet stay richly articulated
  const extraMap = [
    ['ball_l', 'leftToes', 'leftFoot'],
    ['ball_r', 'rightToes', 'rightFoot'],
    ['thumb_01_l', 'leftThumbMetacarpal', 'leftHand'],
    ['thumb_02_l', 'leftThumbProximal', 'leftThumbMetacarpal'],
    ['thumb_03_l', 'leftThumbDistal', 'leftThumbProximal'],
    ['index_01_l', 'leftIndexProximal', 'leftHand'],
    ['index_02_l', 'leftIndexIntermediate', 'leftIndexProximal'],
    ['index_03_l', 'leftIndexDistal', 'leftIndexIntermediate'],
    ['middle_01_l', 'leftMiddleProximal', 'leftHand'],
    ['middle_02_l', 'leftMiddleIntermediate', 'leftMiddleProximal'],
    ['middle_03_l', 'leftMiddleDistal', 'leftMiddleIntermediate'],
    ['ring_01_l', 'leftRingProximal', 'leftHand'],
    ['ring_02_l', 'leftRingIntermediate', 'leftRingProximal'],
    ['ring_03_l', 'leftRingDistal', 'leftRingIntermediate'],
    ['pinky_01_l', 'leftLittleProximal', 'leftHand'],
    ['pinky_02_l', 'leftLittleIntermediate', 'leftLittleProximal'],
    ['pinky_03_l', 'leftLittleDistal', 'leftLittleIntermediate'],
    ['thumb_01_r', 'rightThumbMetacarpal', 'rightHand'],
    ['thumb_02_r', 'rightThumbProximal', 'rightThumbMetacarpal'],
    ['thumb_03_r', 'rightThumbDistal', 'rightThumbProximal'],
    ['index_01_r', 'rightIndexProximal', 'rightHand'],
    ['index_02_r', 'rightIndexIntermediate', 'rightIndexProximal'],
    ['index_03_r', 'rightIndexDistal', 'rightIndexIntermediate'],
    ['middle_01_r', 'rightMiddleProximal', 'rightHand'],
    ['middle_02_r', 'rightMiddleIntermediate', 'rightMiddleProximal'],
    ['middle_03_r', 'rightMiddleDistal', 'rightMiddleIntermediate'],
    ['ring_01_r', 'rightRingProximal', 'rightHand'],
    ['ring_02_r', 'rightRingIntermediate', 'rightRingProximal'],
    ['ring_03_r', 'rightRingDistal', 'rightRingIntermediate'],
    ['pinky_01_r', 'rightLittleProximal', 'rightHand'],
    ['pinky_02_r', 'rightLittleIntermediate', 'rightLittleProximal'],
    ['pinky_03_r', 'rightLittleDistal', 'rightLittleIntermediate'],
  ];
  for (const [mhName, vrmName, parentVrm] of extraMap) {
    const mhIdx = mhByName[mhName];
    if (mhIdx !== undefined) {
      addBone(vrmName, parentVrm, dstHeads[mhIdx]);
    }
  }

  // Remap MakeHuman 55-bone indices -> exportBones indices (folding Root->hips and spine_03->chest)
  const mhToExport = new Uint16Array(baseRig.bones.length);
  for (let i = 0; i < baseRig.bones.length; i++) {
    const name = baseRig.bones[i].name;
    let targetName = 'hips';
    if (name === 'Root' || name === 'pelvis') targetName = 'hips';
    else if (name === 'spine_01') targetName = 'spine';
    else if (name === 'spine_02' || name === 'spine_03') targetName = 'chest';
    else {
      for (const [vrmName, mhName] of Object.entries(vrmToMh)) {
        if (mhName === name) targetName = vrmName;
      }
      for (const [mhName, vrmName] of extraMap) {
        if (mhName === name) targetName = vrmName;
      }
    }
    mhToExport[i] = exportIndexByName.get(targetName) ?? 0;
  }

  return { exportBones, exportIndexByName, warpMatrices, mhToExport, globalScale, targetHeads };
}

function remapSkinWeights(joints, weights, mhToExport) {
  const vCount = joints.length / 4;
  const outJ = new Uint16Array(joints.length);
  const outW = new Float32Array(weights.length);
  for (let v = 0; v < vCount; v++) {
    const acc = new Map();
    for (let k = 0; k < 4; k++) {
      const w = weights[v * 4 + k];
      if (w <= 1e-6) continue;
      const ej = mhToExport[joints[v * 4 + k]];
      acc.set(ej, (acc.get(ej) ?? 0) + w);
    }
    const sorted = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = sorted.reduce((s, [, w]) => s + w, 0) || 1;
    for (let k = 0; k < sorted.length; k++) {
      outJ[v * 4 + k] = sorted[k][0];
      outW[v * 4 + k] = sorted[k][1] / total;
    }
    if (!sorted.length) {
      outJ[v * 4] = 0;
      outW[v * 4] = 1;
    }
  }
  return { joints: outJ, weights: outW };
}

function computeBodyPsdMorphs(positions, targetHeads) {
  const n = positions.length / 3;
  const hipDeepLean = new Float32Array(n * 3);
  const shoulderLeft = new Float32Array(n * 3);
  const shoulderRight = new Float32Array(n * 3);
  const elbowLeft = new Float32Array(n * 3);
  const elbowRight = new Float32Array(n * 3);

  const hips = targetHeads.hips;
  const lSh = targetHeads.leftUpperArm;
  const rSh = targetHeads.rightUpperArm;
  const lEl = targetHeads.leftLowerArm;
  const rEl = targetHeads.rightLowerArm;

  for (let i = 0; i < n; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];

    // 1. Deep snooker forward hip lean corrective (preserves pelvic/waistcoat drape & avoids crease pinch)
    {
      const dx = x - hips.x;
      const dy = y - (hips.y - 0.02);
      const dz = z - hips.z;
      const d2 = (dx / 0.24) ** 2 + (dy / 0.16) ** 2 + (dz / 0.19) ** 2;
      if (d2 < 3.5) {
        const g = Math.exp(-d2 * 1.4);
        if (dz >= 0) {
          // Anterior hip crease: push gently forward & upward to eliminate self-folding
          hipDeepLean[i * 3 + 1] = 0.0085 * g;
          hipDeepLean[i * 3 + 2] = 0.0095 * g;
        } else {
          // Posterior gluteal / waistcoat back fullness
          hipDeepLean[i * 3 + 2] = -0.0105 * g;
          hipDeepLean[i * 3] = Math.sign(dx) * 0.004 * g;
        }
      }
    }

    // 2. Shoulder fold correctives (deltoid cap volume + axillary armpit pinch relief)
    for (const [sh, sign, arr] of [
      [lSh, 1, shoulderLeft],
      [rSh, -1, shoulderRight],
    ]) {
      const dx = x - sh.x;
      const dy = y - sh.y;
      const dz = z - sh.z;
      const d2 = (dx / 0.12) ** 2 + (dy / 0.11) ** 2 + (dz / 0.11) ** 2;
      if (d2 < 3.5) {
        const g = Math.exp(-d2 * 1.6);
        if (dy >= -0.015) {
          // Deltoid cap preservation
          arr[i * 3] = sign * 0.0065 * g;
          arr[i * 3 + 1] = 0.0055 * g;
        } else {
          // Axillary fold anti-collapse
          arr[i * 3] = sign * 0.005 * g;
          arr[i * 3 + 1] = -0.004 * g;
          arr[i * 3 + 2] = 0.0065 * g;
        }
      }
    }

    // 3. Elbow bend correctives (olecranon protrusion + antecubital crease anti-pinch)
    for (const [el, arr] of [
      [lEl, elbowLeft],
      [rEl, elbowRight],
    ]) {
      const dx = x - el.x;
      const dy = y - el.y;
      const dz = z - el.z;
      const d2 = (dx / 0.095) ** 2 + (dy / 0.08) ** 2 + (dz / 0.085) ** 2;
      if (d2 < 3.5) {
        const g = Math.exp(-d2 * 1.8);
        if (dz < 0) {
          // Dorsal olecranon volume preservation
          arr[i * 3 + 2] = -0.007 * g;
        } else {
          // Inner elbow crease anti-pinch expansion
          arr[i * 3 + 1] = Math.sign(dy || 1) * 0.0045 * g;
          arr[i * 3 + 2] = 0.0055 * g;
        }
      }
    }
  }

  return {
    psd_hip_deep_lean: hipDeepLean,
    psd_shoulder_left_fold: shoulderLeft,
    psd_shoulder_right_fold: shoulderRight,
    psd_elbow_left_bend: elbowLeft,
    psd_elbow_right_bend: elbowRight,
  };
}

function buildFacialExpressionDeltas(faceShapes, scaleFactor) {
  const n = faceShapes.eyeBlinkLeft.length;
  const combine = (pairs) => {
    const out = new Float32Array(n);
    for (const [key, w] of pairs) {
      const src = faceShapes[key];
      if (!src) continue;
      for (let i = 0; i < n; i++) out[i] += src[i] * w * scaleFactor;
    }
    return out;
  };
  return {
    blink: combine([
      ['eyeBlinkLeft', 1.0],
      ['eyeBlinkRight', 1.0],
    ]),
    smile: combine([
      ['mouthSmileLeft', 0.85],
      ['mouthSmileRight', 0.85],
      ['cheekSquintLeft', 0.45],
      ['cheekSquintRight', 0.45],
    ]),
    attentive: combine([
      ['browInnerUp', 0.32],
      ['eyeWideLeft', 0.25],
      ['eyeWideRight', 0.25],
    ]),
    blinkLeft: combine([['eyeBlinkLeft', 1.0]]),
    blinkRight: combine([['eyeBlinkRight', 1.0]]),
    browDown: combine([
      ['browDownLeft', 0.9],
      ['browDownRight', 0.9],
      ['eyeSquintLeft', 0.35],
      ['eyeSquintRight', 0.35],
    ]),
    cheekSquint: combine([
      ['cheekSquintLeft', 0.85],
      ['cheekSquintRight', 0.85],
      ['eyeSquintLeft', 0.45],
      ['eyeSquintRight', 0.45],
    ]),
    jawOpen: combine([['jawOpen', 0.7]]),
  };
}

function splitMeshByTriangles(meshObj, classifyTri) {
  const buckets = new Map();
  const { positions, source, indices } = meshObj;
  for (let i = 0; i < indices.length; i += 3) {
    const r0 = indices[i];
    const r1 = indices[i + 1];
    const r2 = indices[i + 2];
    const s0 = source[r0] * 3;
    const s1 = source[r1] * 3;
    const s2 = source[r2] * 3;
    const cx = (positions[s0] + positions[s1] + positions[s2]) / 3;
    const cy = (positions[s0 + 1] + positions[s1 + 1] + positions[s2 + 1]) / 3;
    const cz = (positions[s0 + 2] + positions[s1 + 2] + positions[s2 + 2]) / 3;
    const u = (meshObj.uv[r0 * 2] + meshObj.uv[r1 * 2] + meshObj.uv[r2 * 2]) / 3;
    const v = 1 - (meshObj.uv[r0 * 2 + 1] + meshObj.uv[r1 * 2 + 1] + meshObj.uv[r2 * 2 + 1]) / 3;
    const key = classifyTri(cx, cy, cz, u, v);
    if (!key) continue;
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
    }
    arr.push(r0, r1, r2);
  }

  const out = new Map();
  for (const [key, triIndices] of buckets) {
    const remapRender = new Map();
    const newSource = [];
    const newUv = [];
    const newIndices = new Uint32Array(triIndices.length);
    for (let i = 0; i < triIndices.length; i++) {
      const oldR = triIndices[i];
      let newR = remapRender.get(oldR);
      if (newR === undefined) {
        newR = newSource.length;
        remapRender.set(oldR, newR);
        newSource.push(source[oldR]);
        newUv.push(meshObj.uv[oldR * 2], meshObj.uv[oldR * 2 + 1]);
      }
      newIndices[i] = newR;
    }
    out.set(key, {
      ...meshObj,
      source: new Uint32Array(newSource),
      uv: new Float32Array(newUv),
      indices: newIndices,
    });
  }
  return out;
}

function addRefereeSpringBones(exportBones, exportIndexByName, hairMesh, targetHeads) {
  const headIdx = exportIndexByName.get('head');
  const neckIdx = exportIndexByName.get('neck');
  const chestIdx = exportIndexByName.get('chest');
  const spineIdx = exportIndexByName.get('spine');
  const headPos = targetHeads.head;

  // 6 canonical spring chains: PonytailCenter, PonytailLeft, PonytailRight, LeftBang, RightBang, BlazerHemBack
  const chainDefs = [
    {
      name: 'PonytailCenter',
      parent: headIdx,
      origin: new THREE.Vector3(0, headPos.y + 0.08, headPos.z - 0.095),
      step: new THREE.Vector3(0, -0.062, -0.022),
      count: 4,
      stiffness: 0.72,
      gravityPower: 0.34,
      dragForce: 0.44,
    },
    {
      name: 'PonytailLeft',
      parent: headIdx,
      origin: new THREE.Vector3(0.032, headPos.y + 0.072, headPos.z - 0.09),
      step: new THREE.Vector3(0.008, -0.058, -0.018),
      count: 3,
      stiffness: 0.78,
      gravityPower: 0.3,
      dragForce: 0.46,
    },
    {
      name: 'PonytailRight',
      parent: headIdx,
      origin: new THREE.Vector3(-0.032, headPos.y + 0.072, headPos.z - 0.09),
      step: new THREE.Vector3(-0.008, -0.058, -0.018),
      count: 3,
      stiffness: 0.78,
      gravityPower: 0.3,
      dragForce: 0.46,
    },
    {
      name: 'LeftBang',
      parent: headIdx,
      origin: new THREE.Vector3(0.068, headPos.y + 0.11, headPos.z + 0.055),
      step: new THREE.Vector3(0.006, -0.052, 0.008),
      count: 2,
      stiffness: 1.05,
      gravityPower: 0.22,
      dragForce: 0.52,
    },
    {
      name: 'RightBang',
      parent: headIdx,
      origin: new THREE.Vector3(-0.068, headPos.y + 0.11, headPos.z + 0.055),
      step: new THREE.Vector3(-0.006, -0.052, 0.008),
      count: 2,
      stiffness: 1.05,
      gravityPower: 0.22,
      dragForce: 0.52,
    },
    {
      name: 'BlazerHemBack',
      parent: spineIdx,
      origin: new THREE.Vector3(0, targetHeads.hips.y - 0.01, -0.105),
      step: new THREE.Vector3(0, -0.065, -0.008),
      count: 2,
      stiffness: 1.25,
      gravityPower: 0.18,
      dragForce: 0.55,
    },
  ];

  const createdChains = [];
  for (const def of chainDefs) {
    const indices = [];
    let parent = def.parent;
    for (let k = 0; k < def.count; k++) {
      const pos = def.origin.clone().addScaledVector(def.step, k);
      const idx = exportBones.length;
      const bName = `${def.name}_${k}`;
      exportBones.push({ name: bName, parent, head: pos });
      exportIndexByName.set(bName, idx);
      indices.push(idx);
      parent = idx;
    }
    createdChains.push({ ...def, indices });
  }

  // Re-weight hanging ponytail vertices on hairMesh smoothly onto the Ponytail spring bones
  const pos = hairMesh.positions;
  const outJ = new Uint16Array(hairMesh.joints);
  const outW = new Float32Array(hairMesh.weights);
  const ponyCenter = createdChains[0].indices;
  const ponyLeft = createdChains[1].indices;
  const ponyRight = createdChains[2].indices;
  const leftBang = createdChains[3].indices;
  const rightBang = createdChains[4].indices;

  for (let i = 0; i < pos.length / 3; i++) {
    const vx = pos[i * 3];
    const vy = pos[i * 3 + 1];
    const vz = pos[i * 3 + 2];
    if (vz < headPos.z - 0.085 && vy < headPos.y + 0.11) {
      const drop = Math.max(0, headPos.y + 0.11 - vy);
      const swayBlend = Math.min(1, drop / 0.09);
      if (swayBlend > 0.05) {
        const chain = vx > 0.025 ? ponyLeft : vx < -0.025 ? ponyRight : ponyCenter;
        const seg = Math.min(chain.length - 1, Math.floor(drop / 0.062));
        const boneA = chain[seg];
        outJ[i * 4] = headIdx;
        outW[i * 4] = 1 - swayBlend;
        outJ[i * 4 + 1] = boneA;
        outW[i * 4 + 1] = swayBlend;
        outJ[i * 4 + 2] = 0;
        outW[i * 4 + 2] = 0;
        outJ[i * 4 + 3] = 0;
        outW[i * 4 + 3] = 0;
      }
    } else if (vz > headPos.z + 0.03 && vy < headPos.y + 0.1 && Math.abs(vx) > 0.045) {
      const drop = Math.max(0, headPos.y + 0.1 - vy);
      const swayBlend = Math.min(0.65, drop / 0.1);
      if (swayBlend > 0.05) {
        const chain = vx > 0 ? leftBang : rightBang;
        outJ[i * 4] = headIdx;
        outW[i * 4] = 1 - swayBlend;
        outJ[i * 4 + 1] = chain[0];
        outW[i * 4 + 1] = swayBlend;
        outJ[i * 4 + 2] = 0;
        outW[i * 4 + 2] = 0;
        outJ[i * 4 + 3] = 0;
        outW[i * 4 + 3] = 0;
      }
    }
  }
  hairMesh.joints = outJ;
  hairMesh.weights = outW;

  const colliders = [
    { node: headIdx, shape: { sphere: { offset: [0, 0.095, 0.005], radius: 0.096 } } },
    { node: neckIdx, shape: { capsule: { offset: [0, 0, 0], tail: [0, 0.08, 0], radius: 0.052 } } },
    { node: chestIdx, shape: { capsule: { offset: [0, 0.02, -0.01], tail: [0, 0.21, -0.01], radius: 0.125 } } },
    { node: spineIdx, shape: { sphere: { offset: [0, 0.1, -0.01], radius: 0.12 } } },
    { node: exportIndexByName.get('leftShoulder'), shape: { sphere: { offset: [0.05, 0, 0], radius: 0.072 } } },
    { node: exportIndexByName.get('rightShoulder'), shape: { sphere: { offset: [-0.05, 0, 0], radius: 0.072 } } },
  ];

  const colliderGroups = [
    { name: 'HeadNeckUpper', colliders: [0, 1, 2, 4, 5] },
    { name: 'TorsoLower', colliders: [2, 3] },
  ];

  const springs = createdChains.map((c) => ({
    name: c.name,
    joints: c.indices.map((node, idx) => ({
      node,
      hitRadius: 0.016,
      stiffness: c.stiffness * (1 - idx * 0.1),
      gravityPower: c.gravityPower,
      gravityDir: [0, -1, 0],
      dragForce: c.dragForce,
    })),
    colliderGroups: c.name === 'BlazerHemBack' ? [1] : [0],
    center: exportIndexByName.get('hips'),
  }));

  return {
    specVersion: '1.0',
    colliders,
    colliderGroups,
    springs,
  };
}

class GlbBuilder {
  constructor(json) {
    this.json = json;
    this.parts = [];
    this.length = 0;
  }

  view(bytes, target) {
    const pad = (-this.length % 4) & 3;
    if (pad) {
      this.parts.push(new Uint8Array(pad));
      this.length += pad;
    }
    const u8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.parts.push(u8);
    const view = { buffer: 0, byteOffset: this.length, byteLength: u8.byteLength };
    if (target) view.target = target;
    this.length += u8.byteLength;
    return this.json.bufferViews.push(view) - 1;
  }

  accessor(array, type, componentType, { target, minmax } = {}) {
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const acc = { bufferView: this.view(array, target), componentType, count: array.length / size, type };
    if (minmax) {
      acc.min = Array(size).fill(Infinity);
      acc.max = Array(size).fill(-Infinity);
      for (let i = 0; i < array.length; i += size) {
        for (let k = 0; k < size; k++) {
          const v = array[i + k];
          if (v < acc.min[k]) acc.min[k] = v;
          if (v > acc.max[k]) acc.max[k] = v;
        }
      }
    }
    return this.json.accessors.push(acc) - 1;
  }

  sparseVec3(count, indices, values) {
    const min = [0, 0, 0];
    const max = [0, 0, 0];
    for (let i = 0; i < values.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (values[i + k] < min[k]) min[k] = values[i + k];
        if (values[i + k] > max[k]) max[k] = values[i + k];
      }
    }
    return (
      this.json.accessors.push({
        componentType: FLOAT,
        count,
        type: 'VEC3',
        min,
        max,
        sparse: {
          count: indices.length,
          indices: { bufferView: this.view(indices), componentType: UINT },
          values: { bufferView: this.view(values) },
        },
      }) - 1
    );
  }

  toBuffer() {
    const binPad = (-this.length % 4) & 3;
    if (binPad) {
      this.parts.push(new Uint8Array(binPad));
      this.length += binPad;
    }
    this.json.buffers = [{ byteLength: this.length }];
    let jsonBytes = Buffer.from(JSON.stringify(this.json), 'utf8');
    const jsonPad = (-jsonBytes.length % 4) & 3;
    if (jsonPad) {
      jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]);
    }
    const total = 12 + 8 + jsonBytes.length + 8 + this.length;
    const out = Buffer.alloc(total);
    out.writeUInt32LE(0x46546c67, 0);
    out.writeUInt32LE(2, 4);
    out.writeUInt32LE(total, 8);
    out.writeUInt32LE(jsonBytes.length, 12);
    out.writeUInt32LE(0x4e4f534a, 16);
    jsonBytes.copy(out, 20);
    const binHeaderOff = 20 + jsonBytes.length;
    out.writeUInt32LE(this.length, binHeaderOff);
    out.writeUInt32LE(0x004e4942, binHeaderOff + 4);
    let cursor = binHeaderOff + 8;
    for (const part of this.parts) {
      Buffer.from(part.buffer, part.byteOffset, part.byteLength).copy(out, cursor);
      cursor += part.byteLength;
    }
    return out;
  }
}

function writeVrmGlb({ bones, meshes, expressions, meta, springBone = null }) {
  const json = {
    asset: { version: '2.0', generator: 'snooker-digital-human-compiler-v1' },
    extensionsUsed: ['VRMC_vrm'],
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    skins: [],
    accessors: [],
    bufferViews: [],
  };
  const glb = new GlbBuilder(json);
  const imageCache = new Map();

  const addTexture = (filePath, mimeType = 'image/jpeg') => {
    if (!filePath) return undefined;
    if (imageCache.has(filePath)) return imageCache.get(filePath);
    const bytes = fs.readFileSync(filePath);
    const imgIdx = json.images.push({ bufferView: glb.view(bytes), mimeType, name: path.basename(filePath) }) - 1;
    const texIdx = json.textures.push({ source: imgIdx, sampler: 0 }) - 1;
    imageCache.set(filePath, texIdx);
    return texIdx;
  };

  bones.forEach((b) => {
    const p = b.parent >= 0 ? bones[b.parent].head : new THREE.Vector3();
    json.nodes.push({
      name: b.name,
      translation: [b.head.x - p.x, b.head.y - p.y, b.head.z - p.z],
    });
  });
  bones.forEach((b, i) => {
    if (b.parent >= 0) {
      const parentNode = json.nodes[b.parent];
      if (!parentNode.children) parentNode.children = [];
      parentNode.children.push(i);
    }
  });

  const ibm = new Float32Array(bones.length * 16);
  bones.forEach((b, i) => {
    ibm.set(new THREE.Matrix4().makeTranslation(-b.head.x, -b.head.y, -b.head.z).elements, i * 16);
  });
  json.skins.push({
    joints: bones.map((_, i) => i),
    inverseBindMatrices: glb.accessor(ibm, 'MAT4', FLOAT),
    skeleton: 0,
  });
  json.scenes[0].nodes.push(0);

  for (const m of meshes) {
    const n = m.source.length;
    const pos = new Float32Array(n * 3);
    const nor = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const jnt = new Uint16Array(n * 4);
    const wgt = new Float32Array(n * 4);
    const uvRepeat = m.uvRepeat ?? 1;
    for (let r = 0; r < n; r++) {
      const s = m.source[r];
      for (let k = 0; k < 3; k++) {
        pos[r * 3 + k] = m.positions[s * 3 + k];
        nor[r * 3 + k] = m.normals[s * 3 + k];
      }
      for (let k = 0; k < 4; k++) {
        jnt[r * 4 + k] = m.joints[s * 4 + k];
        wgt[r * 4 + k] = m.weights[s * 4 + k];
      }
      uv[r * 2] = m.uv[r * 2] * uvRepeat;
      uv[r * 2 + 1] = (1 - m.uv[r * 2 + 1]) * uvRepeat;
    }

    const material = {
      name: m.materialName,
      doubleSided: Boolean(m.doubleSided),
      alphaMode: m.alphaMode ?? 'OPAQUE',
      pbrMetallicRoughness: {
        baseColorFactor: m.baseColorFactor ?? [1, 1, 1, 1],
        metallicFactor: m.metallicFactor ?? 0,
        roughnessFactor: m.roughnessFactor ?? 0.72,
      },
    };
    if (material.alphaMode === 'MASK') material.alphaCutoff = m.alphaCutoff ?? 0.45;
    if (m.textures?.albedo) {
      const idx = addTexture(m.textures.albedo, m.textures.albedoMime ?? 'image/jpeg');
      material.pbrMetallicRoughness.baseColorTexture = { index: idx };
    }
    if (m.textures?.normal) {
      const idx = addTexture(m.textures.normal, 'image/jpeg');
      material.normalTexture = { index: idx, scale: m.normalScale ?? 1.0 };
    }
    if (m.textures?.mr) {
      const idx = addTexture(m.textures.mr, 'image/jpeg');
      material.pbrMetallicRoughness.metallicRoughnessTexture = { index: idx };
      material.pbrMetallicRoughness.roughnessFactor = 1.0;
    }
    if (m.textures?.ao) {
      const idx = addTexture(m.textures.ao, 'image/jpeg');
      material.occlusionTexture = { index: idx, strength: m.aoStrength ?? 0.85 };
    }

    const matIdx = json.materials.push(material) - 1;
    const primitive = {
      attributes: {
        POSITION: glb.accessor(pos, 'VEC3', FLOAT, { target: 34962, minmax: true }),
        NORMAL: glb.accessor(nor, 'VEC3', FLOAT, { target: 34962 }),
        TEXCOORD_0: glb.accessor(uv, 'VEC2', FLOAT, { target: 34962 }),
        JOINTS_0: glb.accessor(jnt, 'VEC4', USHORT, { target: 34962 }),
        WEIGHTS_0: glb.accessor(wgt, 'VEC4', FLOAT, { target: 34962 }),
      },
      indices: glb.accessor(new Uint32Array(m.indices), 'SCALAR', UINT, { target: 34963 }),
      material: matIdx,
    };

    m.targetNames = [];
    for (const [tName, deltas] of Object.entries(m.morphs ?? {})) {
      const idx = [];
      const val = [];
      for (let r = 0; r < n; r++) {
        const s = m.source[r] * 3;
        const dx = deltas[s];
        const dy = deltas[s + 1];
        const dz = deltas[s + 2];
        if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6 || Math.abs(dz) > 1e-6) {
          idx.push(r);
          val.push(dx, dy, dz);
        }
      }
      if (!idx.length && !m.keepEmptyMorphs) continue;
      if (!idx.length) {
        idx.push(0);
        val.push(0, 0, 0);
      }
      if (!primitive.targets) primitive.targets = [];
      primitive.targets.push({
        POSITION: glb.sparseVec3(n, new Uint32Array(idx), new Float32Array(val)),
      });
      m.targetNames.push(tName);
    }

    const meshDef = { name: m.name, primitives: [primitive] };
    if (m.targetNames.length) {
      meshDef.weights = m.targetNames.map(() => 0);
      meshDef.extras = { targetNames: m.targetNames };
    }
    const meshIdx = json.meshes.push(meshDef) - 1;
    m.node = json.nodes.push({ name: m.name, mesh: meshIdx, skin: 0 }) - 1;
    json.scenes[0].nodes.push(m.node);
  }

  const byName = Object.fromEntries(bones.map((b, i) => [b.name, i]));
  const humanBones = {};
  for (const b of bones) {
    if (
      HUMANOID_BONES.includes(b.name) ||
      b.name.endsWith('Toes') ||
      b.name.includes('Thumb') ||
      b.name.includes('Index') ||
      b.name.includes('Middle') ||
      b.name.includes('Ring') ||
      b.name.includes('Little')
    ) {
      humanBones[b.name] = { node: byName[b.name] };
    }
  }

  const preset = {};
  for (const [exprName, morphName] of Object.entries(expressions)) {
    const binds = [];
    for (const m of meshes) {
      const idx = m.targetNames.indexOf(morphName);
      if (idx >= 0) binds.push({ node: m.node, index: idx, weight: 1.0 });
    }
    preset[exprName] = {
      isBinary: false,
      overrideBlink: 'none',
      overrideLookAt: 'none',
      overrideMouth: 'none',
      morphTargetBinds: binds,
    };
  }

  const leftEyeHead = bones[byName.leftEye].head;
  const rightEyeHead = bones[byName.rightEye].head;
  const headHead = bones[byName.head].head;
  const eyeMid = leftEyeHead.clone().add(rightEyeHead).multiplyScalar(0.5).sub(headHead);

  json.extensions = {
    VRMC_vrm: {
      specVersion: '1.0',
      meta: {
        name: meta.name,
        version: '1.0',
        authors: ['MakeHuman CC0 Community', 'Snooker 3D Digital Human Pipeline'],
        licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        avatarPermission: 'everyone',
        commercialUsage: 'personalNonProfit',
      },
      humanoid: { humanBones },
      expressions: { preset },
      lookAt: {
        type: 'bone',
        offsetFromHeadBone: [eyeMid.x, eyeMid.y, eyeMid.z],
        rangeMapHorizontalInner: { inputMaxValue: 40, outputScale: 24 },
        rangeMapHorizontalOuter: { inputMaxValue: 40, outputScale: 28 },
        rangeMapVerticalDown: { inputMaxValue: 30, outputScale: 16 },
        rangeMapVerticalUp: { inputMaxValue: 30, outputScale: 14 },
      },
    },
  };
  if (springBone) {
    json.extensions.VRMC_springBone = springBone;
    json.extensionsUsed.push('VRMC_springBone');
  }

  return glb.toBuffer();
}

function convertWebpToPng(srcPath, dstPath) {
  execFileSync(
    'python3',
    [
      '-c',
      'from PIL import Image; import sys; Image.open(sys.argv[1]).convert("RGBA").save(sys.argv[2], "PNG", optimize=True)',
      srcPath,
      dstPath,
    ],
    { stdio: 'pipe' },
  );
  return dstPath;
}

function parseGlbRaw(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binOff);
  const bin = buf.subarray(binOff + 8, binOff + 8 + binLen);
  return { json, bin };
}

function readGlbAccessor(json, bin, idx) {
  const acc = json.accessors[idx];
  const bv = json.bufferViews[acc.bufferView];
  const byteOff = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const compCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const out = new Float32Array(acc.count * compCount);
  const stride = bv.byteStride ?? compCount * 4;
  for (let i = 0; i < acc.count; i++) {
    for (let k = 0; k < compCount; k++) {
      out[i * compCount + k] = bin.readFloatLE(byteOff + i * stride + k * 4);
    }
  }
  return out;
}

const RPM_TO_VRM_BONE = {
  Hips: 'hips',
  Spine: 'spine',
  Spine1: 'chest',
  Neck: 'neck',
  Head: 'head',
  LeftEye: 'leftEye',
  RightEye: 'rightEye',
  LeftShoulder: 'leftShoulder',
  LeftArm: 'leftUpperArm',
  LeftForeArm: 'leftLowerArm',
  LeftHand: 'leftHand',
  RightShoulder: 'rightShoulder',
  RightArm: 'rightUpperArm',
  RightForeArm: 'rightLowerArm',
  RightHand: 'rightHand',
  LeftUpLeg: 'leftUpperLeg',
  LeftLeg: 'leftLowerLeg',
  LeftFoot: 'leftFoot',
  RightUpLeg: 'rightUpperLeg',
  RightLeg: 'rightLowerLeg',
  RightFoot: 'rightFoot',
};

function extractRpmMocapClip(buf, clipName, isLocomotion) {
  const { json, bin } = parseGlbRaw(buf);
  const anim = json.animations[0];
  const nodes = json.nodes;

  // Build world rest quaternions of RPM armature so animation rotations convert cleanly into VRM T-pose deltas
  const parentOf = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => {
    for (const c of n.children ?? []) parentOf[c] = i;
  });
  const localRestQ = nodes.map((n) => {
    const r = n.rotation ?? [0, 0, 0, 1];
    return new THREE.Quaternion(r[0], r[1], r[2], r[3]).normalize();
  });
  const localRestT = nodes.map((n) => {
    const t = n.translation ?? [0, 0, 0];
    return new THREE.Vector3(t[0], t[1], t[2]);
  });
  const worldRestQ = nodes.map(() => new THREE.Quaternion());
  const computeWorldQ = (idx) => {
    const p = parentOf[idx];
    if (p < 0) return localRestQ[idx].clone();
    return computeWorldQ(p).multiply(localRestQ[idx]).normalize();
  };
  for (let i = 0; i < nodes.length; i++) worldRestQ[i] = computeWorldQ(i);

  const byNodeAndPath = new Map();
  let duration = 0;
  for (const ch of anim.channels) {
    const nodeIdx = ch.target.node;
    const nodeName = nodes[nodeIdx]?.name;
    const samp = anim.samplers[ch.sampler];
    const times = readGlbAccessor(json, bin, samp.input);
    const values = readGlbAccessor(json, bin, samp.output);
    duration = Math.max(duration, times[times.length - 1] ?? 0);
    byNodeAndPath.set(`${nodeName}:${ch.target.path}`, { nodeIdx, times, values });
  }

  // Sample onto clean 30fps grid (trim first & last frame slightly for seamless cycle on locomotion)
  const fps = 30;
  const sampleCount = Math.max(8, Math.round(duration * fps) + 1);
  const timesOut = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    timesOut[i] = (i / (sampleCount - 1)) * duration;
  }

  const sampleVec3 = (track, t) => {
    const { times, values } = track;
    if (t <= times[0]) return new THREE.Vector3(values[0], values[1], values[2]);
    const last = times.length - 1;
    if (t >= times[last]) return new THREE.Vector3(values[last * 3], values[last * 3 + 1], values[last * 3 + 2]);
    let hi = 1;
    while (hi < last && times[hi] < t) hi++;
    const lo = hi - 1;
    const u = (t - times[lo]) / Math.max(1e-6, times[hi] - times[lo]);
    return new THREE.Vector3(
      values[lo * 3] + (values[hi * 3] - values[lo * 3]) * u,
      values[lo * 3 + 1] + (values[hi * 3 + 1] - values[lo * 3 + 1]) * u,
      values[lo * 3 + 2] + (values[hi * 3 + 2] - values[lo * 3 + 2]) * u,
    );
  };

  const sampleQuat = (track, t) => {
    const { times, values } = track;
    const q0 = new THREE.Quaternion();
    const q1 = new THREE.Quaternion();
    if (t <= times[0]) return q0.set(values[0], values[1], values[2], values[3]).normalize();
    const last = times.length - 1;
    if (t >= times[last])
      return q0.set(values[last * 4], values[last * 4 + 1], values[last * 4 + 2], values[last * 4 + 3]).normalize();
    let hi = 1;
    while (hi < last && times[hi] < t) hi++;
    const lo = hi - 1;
    const u = (t - times[lo]) / Math.max(1e-6, times[hi] - times[lo]);
    q0.set(values[lo * 4], values[lo * 4 + 1], values[lo * 4 + 2], values[lo * 4 + 3]).normalize();
    q1.set(values[hi * 4], values[hi * 4 + 1], values[hi * 4 + 2], values[hi * 4 + 3]).normalize();
    return q0.slerp(q1, u).normalize();
  };

  // Convert RPM bone local rotation -> VRM 1.0 T-pose normalized local rotation delta:
  // q_vrm_local = worldRestQ[parent] * q_anim_local * inv(localRestQ[node]) * inv(worldRestQ[parent])
  // Wait: in VRM 1.0 rest pose, all bones have identity world rotation, so the world-axis delta
  // of bone local rotation is: q_vrm = W_parent * q_anim * inv(q_rest_local) * inv(W_parent).
  const boneTracks = {};
  const spine2Track = byNodeAndPath.get('Spine2:rotation');

  for (const [rpmName, vrmName] of Object.entries(RPM_TO_VRM_BONE)) {
    const tr = byNodeAndPath.get(`${rpmName}:rotation`);
    if (!tr) continue;
    const nodeIdx = tr.nodeIdx;
    const pIdx = parentOf[nodeIdx];
    const wParent = pIdx >= 0 ? worldRestQ[pIdx] : new THREE.Quaternion();
    const wParentInv = wParent.clone().invert();
    const restLocalInv = localRestQ[nodeIdx].clone().invert();

    const vals = new Float32Array(sampleCount * 4);
    for (let i = 0; i < sampleCount; i++) {
      const qAnim = sampleQuat(tr, timesOut[i]);
      const qVrm = wParent.clone().multiply(qAnim).multiply(restLocalInv).multiply(wParentInv).normalize();
      // Fold Spine2 delta gently into chest so upper-spine rotation isn't lost
      if (rpmName === 'Spine1' && spine2Track) {
        const s2Idx = spine2Track.nodeIdx;
        const s2P = parentOf[s2Idx] >= 0 ? worldRestQ[parentOf[s2Idx]] : new THREE.Quaternion();
        const s2RestInv = localRestQ[s2Idx].clone().invert();
        const qS2 = sampleQuat(spine2Track, timesOut[i]);
        const qS2Vrm = s2P.clone().multiply(qS2).multiply(s2RestInv).multiply(s2P.clone().invert()).normalize();
        qVrm.multiply(qS2Vrm).normalize();
      }
      if (i > 0) {
        const dot =
          vals[(i - 1) * 4] * qVrm.x +
          vals[(i - 1) * 4 + 1] * qVrm.y +
          vals[(i - 1) * 4 + 2] * qVrm.z +
          vals[(i - 1) * 4 + 3] * qVrm.w;
        if (dot < 0) qVrm.set(-qVrm.x, -qVrm.y, -qVrm.z, -qVrm.w);
      }
      vals[i * 4] = qVrm.x;
      vals[i * 4 + 1] = qVrm.y;
      vals[i * 4 + 2] = qVrm.z;
      vals[i * 4 + 3] = qVrm.w;
    }
    boneTracks[vrmName] = vals;
  }

  // Extract hips translation & true root motion velocity + foot plant windows
  const hipsPosTrack = byNodeAndPath.get('Hips:translation');
  const hipsPosOut = new Float32Array(sampleCount * 3);
  let totalRootTravel = 0;
  let hipsBaseY = 0.93;
  if (hipsPosTrack) {
    const pStart = sampleVec3(hipsPosTrack, timesOut[0]);
    const pEnd = sampleVec3(hipsPosTrack, timesOut[sampleCount - 1]);
    const totalDx = pEnd.x - pStart.x;
    const totalDz = pEnd.z - pStart.z;
    totalRootTravel = Math.hypot(totalDx, totalDz);
    let ySum = 0;
    for (let i = 0; i < sampleCount; i++) {
      const p = sampleVec3(hipsPosTrack, timesOut[i]);
      ySum += p.y;
      const frac = i / (sampleCount - 1);
      // Store in-place hips oscillation (x sway, y bob, z surge) while rootTravel lives in clipMeta
      hipsPosOut[i * 3] = p.x - (pStart.x + totalDx * frac);
      hipsPosOut[i * 3 + 1] = p.y;
      hipsPosOut[i * 3 + 2] = isLocomotion ? p.z - (pStart.z + totalDz * frac) : p.z - pStart.z;
    }
    hipsBaseY = ySum / sampleCount;
    for (let i = 0; i < sampleCount; i++) {
      hipsPosOut[i * 3 + 1] -= hipsBaseY;
    }
  }

  // Detect foot plant windows via simplified FK on left/right leg pitch
  const leftPlant = [];
  const rightPlant = [];
  if (
    isLocomotion &&
    boneTracks.leftUpperLeg &&
    boneTracks.leftLowerLeg &&
    boneTracks.rightUpperLeg &&
    boneTracks.rightLowerLeg
  ) {
    const computeFootY = (upperTrack, lowerTrack, idx) => {
      const qU = new THREE.Quaternion(
        upperTrack[idx * 4],
        upperTrack[idx * 4 + 1],
        upperTrack[idx * 4 + 2],
        upperTrack[idx * 4 + 3],
      );
      const qL = new THREE.Quaternion(
        lowerTrack[idx * 4],
        lowerTrack[idx * 4 + 1],
        lowerTrack[idx * 4 + 2],
        lowerTrack[idx * 4 + 3],
      );
      const thigh = new THREE.Vector3(0, -0.43, 0).applyQuaternion(qU);
      const shin = new THREE.Vector3(0, -0.42, 0).applyQuaternion(qU.clone().multiply(qL));
      return hipsPosOut[idx * 3 + 1] + thigh.y + shin.y;
    };
    const lYs = Array.from({ length: sampleCount }, (_, i) =>
      computeFootY(boneTracks.leftUpperLeg, boneTracks.leftLowerLeg, i),
    );
    const rYs = Array.from({ length: sampleCount }, (_, i) =>
      computeFootY(boneTracks.rightUpperLeg, boneTracks.rightLowerLeg, i),
    );
    const lMin = Math.min(...lYs);
    const rMin = Math.min(...rYs);
    const extractWindows = (ys, minVal) => {
      const wins = [];
      let start = -1;
      for (let i = 0; i < ys.length; i++) {
        const planted = ys[i] <= minVal + 0.022;
        if (planted && start < 0) start = i / (ys.length - 1);
        if (!planted && start >= 0) {
          wins.push([Number(start.toFixed(3)), Number(((i - 1) / (ys.length - 1)).toFixed(3))]);
          start = -1;
        }
      }
      if (start >= 0) wins.push([Number(start.toFixed(3)), 1.0]);
      return wins;
    };
    leftPlant.push(...extractWindows(lYs, lMin));
    rightPlant.push(...extractWindows(rYs, rMin));
  }

  return {
    name: clipName,
    duration,
    times: timesOut,
    hipsTranslation: hipsPosOut,
    rotations: boneTracks,
    meta: {
      looping: true,
      source: 'readyplayerme/animation-library',
      rootTravelMeters: Number(totalRootTravel.toFixed(4)),
      avgSpeedMps: Number((totalRootTravel / Math.max(duration, 1e-3)).toFixed(4)),
      hipsBaseY: Number(hipsBaseY.toFixed(4)),
      leftFootPlantWindows: leftPlant,
      rightFootPlantWindows: rightPlant,
    },
  };
}

function eulerQ(rx, ry, rz) {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')).normalize();
}

function buildAuthoredVrmaClip(name, duration, looping, keyframeFn, metaExtra = {}) {
  const fps = 30;
  const sampleCount = Math.max(8, Math.round(duration * fps) + 1);
  const times = new Float32Array(sampleCount);
  const hipsTranslation = new Float32Array(sampleCount * 3);
  const rotations = {};
  const activeBones = new Set();
  const samples = [];
  for (let i = 0; i < sampleCount; i++) {
    const u = i / (sampleCount - 1);
    times[i] = u * duration;
    const frame = keyframeFn(u, times[i]);
    samples.push(frame);
    if (frame.hipsOffset) {
      hipsTranslation[i * 3] = frame.hipsOffset[0];
      hipsTranslation[i * 3 + 1] = frame.hipsOffset[1];
      hipsTranslation[i * 3 + 2] = frame.hipsOffset[2];
    }
    for (const b of Object.keys(frame.bones ?? {})) activeBones.add(b);
  }
  for (const b of activeBones) {
    const arr = new Float32Array(sampleCount * 4);
    for (let i = 0; i < sampleCount; i++) {
      const q = samples[i].bones?.[b] ?? new THREE.Quaternion();
      if (i > 0) {
        const dot =
          arr[(i - 1) * 4] * q.x + arr[(i - 1) * 4 + 1] * q.y + arr[(i - 1) * 4 + 2] * q.z + arr[(i - 1) * 4 + 3] * q.w;
        if (dot < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      }
      arr[i * 4] = q.x;
      arr[i * 4 + 1] = q.y;
      arr[i * 4 + 2] = q.z;
      arr[i * 4 + 3] = q.w;
    }
    rotations[b] = arr;
  }
  return {
    name,
    duration,
    times,
    hipsTranslation,
    rotations,
    meta: { looping, source: 'authored-snooker-vrma', rootTravelMeters: 0, avgSpeedMps: 0, ...metaExtra },
  };
}

function smoothstep01(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

function buildSnookerAuthoredClips() {
  const stepIntoStance = buildAuthoredVrmaClip(
    'step_into_stance',
    0.72,
    false,
    (u) => {
      const stepU = smoothstep01(u / 0.42);
      const dropU = smoothstep01((u - 0.14) / 0.72);
      const settleU = smoothstep01((u - 0.65) / 0.35);
      const hipDrop = -0.095 * dropU;
      const spinePitch = 0.88 * dropU;
      return {
        hipsOffset: [0.025 * stepU, hipDrop, 0.08 * stepU],
        bones: {
          hips: eulerQ(0.08 * dropU, -0.22 * stepU, -0.04 * dropU),
          spine: eulerQ(spinePitch * 0.42, 0.1 * dropU, 0),
          chest: eulerQ(spinePitch * 0.58, 0.14 * dropU, 0.04 * dropU),
          neck: eulerQ(-spinePitch * 0.62, -0.05 * dropU, 0),
          head: eulerQ(-spinePitch * 0.32 + 0.04 * settleU, 0, 0),
          leftUpperLeg: eulerQ(-0.34 * stepU - 0.16 * dropU, 0.06 * stepU, 0.05),
          leftLowerLeg: eulerQ(0.38 * stepU + 0.18 * dropU, 0, 0),
          rightUpperLeg: eulerQ(0.18 * stepU + 0.08 * dropU, -0.08 * stepU, -0.06),
          rightLowerLeg: eulerQ(0.14 * dropU, 0, 0),
          leftUpperArm: eulerQ(0, -0.82 * dropU, -1.05 * (1 - dropU) - 0.25 * dropU),
          leftLowerArm: eulerQ(0, -0.25 * dropU, 0),
          rightUpperArm: eulerQ(0.22 * dropU, 0.42 * dropU, 1.05 * (1 - dropU) + 0.48 * dropU),
          rightLowerArm: eulerQ(-1.15 * dropU, 0, 0),
        },
      };
    },
    { warpAnchor: 'cue_stance', rootTravelMeters: 0.12 },
  );

  const featherStroke = buildAuthoredVrmaClip(
    'feather_stroke',
    0.95,
    true,
    (u) => {
      const wave = 0.5 * (1 - Math.cos(u * Math.PI * 4));
      const breath = Math.sin(u * Math.PI * 2) * 0.012;
      const elbowSwing = (wave - 0.35) * 0.34;
      return {
        hipsOffset: [0, -0.095 + breath * 0.25, 0],
        bones: {
          spine: eulerQ(0.36 + breath, 0.09, 0),
          chest: eulerQ(0.5 + breath * 1.4, 0.12, 0.03),
          neck: eulerQ(-0.54 - breath, -0.04, 0),
          head: eulerQ(-0.28, 0, 0),
          rightShoulder: eulerQ(0, -0.04 * wave, 0.03 * wave),
          rightUpperArm: eulerQ(0.24, 0.46, 0.48),
          rightLowerArm: eulerQ(-1.18 + elbowSwing, 0, 0),
          rightHand: eulerQ(-elbowSwing * 0.35, 0, 0),
        },
      };
    },
    { quietEyePhase: [0.65, 1.0] },
  );

  const deliverStroke = buildAuthoredVrmaClip(
    'deliver_stroke',
    0.78,
    false,
    (u) => {
      // 0..0.34 backswing draw, 0.34..0.46 quiet apex pause, 0.46..0.56 acceleration to impact, 0.56..1.0 follow-through hold
      let swing = 0;
      let wristDrop = 0;
      let shoulderRetract = 0;
      if (u < 0.34) {
        const a = smoothstep01(u / 0.34);
        swing = 0.48 * a;
        shoulderRetract = 0.08 * a;
      } else if (u < 0.46) {
        // Apex pause with micro moving-hold deceleration
        const p = (u - 0.34) / 0.12;
        swing = 0.48 + 0.012 * Math.sin(p * Math.PI);
        shoulderRetract = 0.08;
      } else if (u < 0.58) {
        const d = (u - 0.46) / 0.12;
        const accel = d * d * d;
        swing = 0.48 - 0.86 * accel;
        shoulderRetract = 0.08 * (1 - accel);
      } else {
        const f = smoothstep01((u - 0.58) / 0.24);
        swing = -0.38 - 0.14 * f;
        wristDrop = 0.18 * f;
      }
      return {
        hipsOffset: [0, -0.095, 0],
        bones: {
          spine: eulerQ(0.37, 0.09, 0),
          chest: eulerQ(0.51, 0.12, 0.03),
          neck: eulerQ(-0.55, -0.04, 0),
          head: eulerQ(-0.29, 0, 0),
          rightShoulder: eulerQ(0, -shoulderRetract, shoulderRetract * 0.35),
          rightUpperArm: eulerQ(0.24, 0.46, 0.48),
          rightLowerArm: eulerQ(-1.18 + swing, 0, 0),
          rightHand: eulerQ(-swing * 0.28 + wristDrop, 0, 0),
        },
      };
    },
    { impactNormTime: 0.56, apexPauseWindow: [0.34, 0.46] },
  );

  const standUpStaggered = buildAuthoredVrmaClip(
    'stand_up_staggered',
    0.68,
    false,
    (u) => {
      // Overlapping staggered stand-up: head tracks ball first, arms lift next, chest rises, hips straighten last
      const headLead = smoothstep01(u / 0.48);
      const armLead = smoothstep01((u - 0.08) / 0.52);
      const chestLead = smoothstep01((u - 0.18) / 0.58);
      const hipLead = smoothstep01((u - 0.28) / 0.68);
      const spinePitch = 0.88 * (1 - chestLead);
      return {
        hipsOffset: [0, -0.095 * (1 - hipLead), -0.04 * hipLead],
        bones: {
          hips: eulerQ(0.08 * (1 - hipLead), -0.22 * (1 - hipLead), 0),
          spine: eulerQ(spinePitch * 0.44, 0.1 * (1 - chestLead), 0),
          chest: eulerQ(spinePitch * 0.56, 0.14 * (1 - chestLead), 0),
          neck: eulerQ(-spinePitch * 0.52 + 0.12 * headLead * (1 - hipLead), 0, 0),
          head: eulerQ(-spinePitch * 0.25 + 0.1 * headLead * (1 - hipLead), 0, 0),
          leftUpperArm: eulerQ(0.15 * armLead, -0.78 * (1 - armLead), -0.25 * (1 - armLead) - 1.15 * armLead),
          rightUpperArm: eulerQ(0.24 * (1 - armLead), 0.42 * (1 - armLead), 0.48 * (1 - armLead) + 1.12 * armLead),
          rightLowerArm: eulerQ(-1.15 * (1 - armLead) - 0.35 * armLead, 0, 0),
          leftUpperLeg: eulerQ(-0.42 * (1 - hipLead), 0, 0),
          leftLowerLeg: eulerQ(0.46 * (1 - hipLead), 0, 0),
        },
      };
    },
    { staggerOrder: ['head', 'arms', 'chest', 'hips'] },
  );

  const chalkCue = buildAuthoredVrmaClip('chalk_cue', 1.2, true, (u) => {
    const brush = Math.sin(u * Math.PI * 6);
    const sway = Math.sin(u * Math.PI * 2);
    return {
      hipsOffset: [0.012 * sway, -0.01 + 0.004 * Math.abs(sway), 0],
      bones: {
        hips: eulerQ(0, -0.14 + 0.03 * sway, 0.02 * sway),
        spine: eulerQ(0.07, 0.06, -0.02 * sway),
        chest: eulerQ(0.08, 0.08, 0),
        neck: eulerQ(0.22, -0.04, 0),
        head: eulerQ(0.18, 0, 0),
        leftUpperArm: eulerQ(0.45, -0.52, -0.78),
        leftLowerArm: eulerQ(-1.12, 0.15 + 0.18 * brush, 0),
        leftHand: eulerQ(0.12 * brush, 0, 0.16 * brush),
        rightUpperArm: eulerQ(0.25, 0.32, 0.88),
        rightLowerArm: eulerQ(-0.78, -0.12 * brush, 0),
      },
    };
  });

  const refereeReachSpot = buildAuthoredVrmaClip(
    'referee_reach_spot',
    0.65,
    false,
    (u) => {
      const w = smoothstep01(u);
      return {
        hipsOffset: [0, -0.055 * w, 0.04 * w],
        bones: {
          hips: eulerQ(0.06 * w, 0.1 * w, 0),
          spine: eulerQ(0.32 * w, 0.08 * w, 0),
          chest: eulerQ(0.44 * w, 0.1 * w, 0),
          neck: eulerQ(-0.28 * w, -0.06 * w, 0),
          head: eulerQ(-0.18 * w, 0, 0),
          leftUpperArm: eulerQ(0.24 * w, -0.18 * w, -1.18 + 0.25 * w),
          rightUpperArm: eulerQ(0.65 * w, 0.28 * w, 1.18 - 0.85 * w),
          rightLowerArm: eulerQ(-0.42 * w, 0, 0),
          leftUpperLeg: eulerQ(-0.22 * w, 0, 0),
          leftLowerLeg: eulerQ(0.26 * w, 0, 0),
        },
      };
    },
    { warpAnchor: 'ball_spot' },
  );

  const refereePlaceBall = buildAuthoredVrmaClip(
    'referee_place_ball',
    0.55,
    false,
    (u) => {
      const down = u < 0.45 ? smoothstep01(u / 0.45) : u < 0.65 ? 1 : 1 - smoothstep01((u - 0.65) / 0.35);
      return {
        hipsOffset: [0, -0.055 - 0.025 * down, 0.04 + 0.02 * down],
        bones: {
          spine: eulerQ(0.32 + 0.12 * down, 0.08, 0),
          chest: eulerQ(0.44 + 0.14 * down, 0.1, 0),
          neck: eulerQ(-0.28 - 0.08 * down, -0.06, 0),
          rightUpperArm: eulerQ(0.65 + 0.24 * down, 0.28, 0.33 - 0.12 * down),
          rightLowerArm: eulerQ(-0.42 + 0.2 * down, 0, 0),
          rightHand: eulerQ(0.16 * down, 0, 0),
        },
      };
    },
    { warpAnchor: 'ball_spot', placeHoldWindow: [0.45, 0.65] },
  );

  return [stepIntoStance, featherStroke, deliverStroke, standUpStaggered, chalkCue, refereeReachSpot, refereePlaceBall];
}

function writeVrmaGlb(clips) {
  const restHeads = buildTargetHumanoidHeads(PLAYER_DIMS);
  const parents = {
    hips: null,
    spine: 'hips',
    chest: 'spine',
    neck: 'chest',
    head: 'neck',
    leftEye: 'head',
    rightEye: 'head',
    leftShoulder: 'chest',
    leftUpperArm: 'leftShoulder',
    leftLowerArm: 'leftUpperArm',
    leftHand: 'leftLowerArm',
    rightShoulder: 'chest',
    rightUpperArm: 'rightShoulder',
    rightLowerArm: 'rightUpperArm',
    rightHand: 'rightLowerArm',
    leftUpperLeg: 'hips',
    leftLowerLeg: 'leftUpperLeg',
    leftFoot: 'leftLowerLeg',
    rightUpperLeg: 'hips',
    rightLowerLeg: 'rightUpperLeg',
    rightFoot: 'rightLowerLeg',
  };

  const json = {
    asset: { version: '2.0', generator: 'snooker-vrma-compiler-v1' },
    extensionsUsed: ['VRMC_vrm_animation'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [],
    animations: [],
    accessors: [],
    bufferViews: [],
    extensions: {
      VRMC_vrm_animation: {
        specVersion: '1.0',
        humanoid: { humanBones: {} },
      },
    },
    extras: { clipMeta: {} },
  };
  const glb = new GlbBuilder(json);

  const nodeIdxByBone = {};
  HUMANOID_BONES.forEach((b, i) => {
    nodeIdxByBone[b] = i;
    const pName = parents[b];
    const pHead = pName ? restHeads[pName] : new THREE.Vector3();
    const cur = restHeads[b];
    json.nodes.push({
      name: b,
      translation: [cur.x - pHead.x, cur.y - pHead.y, cur.z - pHead.z],
    });
    json.extensions.VRMC_vrm_animation.humanoid.humanBones[b] = { node: i };
  });
  HUMANOID_BONES.forEach((b, i) => {
    const pName = parents[b];
    if (pName) {
      const parentNode = json.nodes[nodeIdxByBone[pName]];
      if (!parentNode.children) parentNode.children = [];
      parentNode.children.push(i);
    }
  });

  for (const clip of clips) {
    const inputAcc = glb.accessor(clip.times, 'SCALAR', FLOAT, { minmax: true });
    const channels = [];
    const samplers = [];

    if (clip.hipsTranslation) {
      const restHips = restHeads.hips;
      const absHips = new Float32Array(clip.hipsTranslation.length);
      for (let i = 0; i < clip.times.length; i++) {
        absHips[i * 3] = restHips.x + clip.hipsTranslation[i * 3];
        absHips[i * 3 + 1] = restHips.y + clip.hipsTranslation[i * 3 + 1];
        absHips[i * 3 + 2] = restHips.z + clip.hipsTranslation[i * 3 + 2];
      }
      const outAcc = glb.accessor(absHips, 'VEC3', FLOAT);
      const sIdx = samplers.push({ input: inputAcc, interpolation: 'LINEAR', output: outAcc }) - 1;
      channels.push({ sampler: sIdx, target: { node: nodeIdxByBone.hips, path: 'translation' } });
    }

    for (const [bName, qArr] of Object.entries(clip.rotations)) {
      const node = nodeIdxByBone[bName];
      if (node === undefined) continue;
      const outAcc = glb.accessor(qArr, 'VEC4', FLOAT);
      const sIdx = samplers.push({ input: inputAcc, interpolation: 'LINEAR', output: outAcc }) - 1;
      channels.push({ sampler: sIdx, target: { node, path: 'rotation' } });
    }

    json.animations.push({ name: clip.name, channels, samplers });
    json.extras.clipMeta[clip.name] = { duration: Number(clip.duration.toFixed(4)), ...clip.meta };
  }

  return glb.toBuffer();
}

async function buildCharacterGlb({
  base,
  suitItem,
  shoesItem,
  eyesItem,
  hairItem,
  eyebrowItem,
  eyelashItem,
  eyebrowPng,
  eyelashPng,
  eyeTexPath,
  pbrMaps,
  bodySliders,
  dims,
  isReferee,
  outPath,
}) {
  const morphed = morphBody(base, bodySliders);
  const { heads, tails } = fitRig(base.rig, morphed);
  const tPoseMats = buildTPoseMatrices(base.rig, heads, tails);

  // Convert decimeters -> meters
  const dmToM = 1 / base.unitsPerMeter;
  const rawHeadsM = heads.map((h, i) => h.clone().applyMatrix4(tPoseMats[i]).multiplyScalar(dmToM));
  const { exportBones, exportIndexByName, warpMatrices, mhToExport, globalScale, targetHeads } =
    buildCanonicalRigAndWarp(base.rig, rawHeadsM, dims);

  const combinedMats = base.rig.bones.map((_, i) =>
    warpMatrices[i]
      .clone()
      .multiply(new THREE.Matrix4().makeScale(dmToM, dmToM, dmToM))
      .multiply(tPoseMats[i]),
  );

  // Build visible body (culling triangles hidden by suit)
  const hidden = new Uint8Array(base.N);
  for (const v of suitItem.hides) hidden[v] = 1;
  const bodyIndices = [];
  for (let i = 0; i < base.body.indices.length; i += 3) {
    const a = base.body.indices[i];
    const b = base.body.indices[i + 1];
    const c = base.body.indices[i + 2];
    if (!hidden[base.body.source[a]] && !hidden[base.body.source[b]] && !hidden[base.body.source[c]]) {
      bodyIndices.push(a, b, c);
    }
  }

  const bodyPos = skinPositions(morphed, base.joints, base.weights, combinedMats);
  const bodySkin = remapSkinWeights(base.joints, base.weights, mhToExport);
  const bodyNormals = smoothNormals(bodyPos, base.body.source, bodyIndices);
  const bodyFacialMorphs = buildFacialExpressionDeltas(base.faceShapes, globalScale);

  const bodyMeshBase = {
    positions: bodyPos,
    normals: bodyNormals,
    source: base.body.source,
    uv: base.body.uv,
    indices: new Uint32Array(bodyIndices),
    joints: bodySkin.joints,
    weights: bodySkin.weights,
  };

  const neckCutY = targetHeads.neck.y - 0.08;
  const handCutX = Math.abs(targetHeads.leftHand.x) - 0.045;
  const bodyParts = splitMeshByTriangles(bodyMeshBase, (cx, cy) => {
    if (cy >= neckCutY && Math.abs(cx) < 0.16) return 'head';
    if (Math.abs(cx) >= handCutX) return 'hands';
    return null;
  });

  const suitFit = fitItem(suitItem, morphed);
  const suitPos = skinPositions(suitFit, suitItem.skin.joints, suitItem.skin.weights, combinedMats);
  if (isReferee) {
    const waistCenterY = targetHeads.hips.y + 0.14;
    const chestTopY = targetHeads.chest.y + 0.08;
    for (let i = 0; i < suitPos.length / 3; i++) {
      const x = suitPos[i * 3];
      const y = suitPos[i * 3 + 1];
      const z = suitPos[i * 3 + 2];
      if (
        Math.abs(x) < Math.abs(targetHeads.leftUpperArm.x) + 0.02 &&
        y > targetHeads.hips.y - 0.06 &&
        y < chestTopY + 0.12
      ) {
        const wy = (y - waistCenterY) / 0.16;
        const waistDart = Math.exp(-wy * wy);
        suitPos[i * 3] = x * (1 - 0.14 * waistDart);
        suitPos[i * 3 + 2] = z * (1 - 0.11 * waistDart);
      }
    }
  }
  const suitSkin = remapSkinWeights(suitItem.skin.joints, suitItem.skin.weights, mhToExport);
  const suitNormals = smoothNormals(suitPos, suitItem.source, suitItem.indices);
  const suitPsd = computeBodyPsdMorphs(suitPos, targetHeads);

  const suitMeshBase = {
    positions: suitPos,
    normals: suitNormals,
    source: suitItem.source,
    uv: suitItem.uv,
    indices: suitItem.indices,
    joints: suitSkin.joints,
    weights: suitSkin.weights,
  };

  const suitParts = splitMeshByTriangles(suitMeshBase, (cx, _cy, _cz, u, v) => {
    if (v > 0.465 && u < 0.745) return 'trousers';
    if (u > 0.34 && u < 0.505 && v < 0.195 && Math.abs(cx) < 0.088) return 'collarTie';
    if (u > 0.32 && u < 0.395 && v >= 0.105 && v < 0.462) return isReferee ? 'blouse' : 'shirt';
    if ((u > 0.715 && v < 0.465) || (u > 0.745 && v > 0.7) || (u > 0.23 && u < 0.325 && v < 0.115)) {
      return isReferee ? 'waistcoat' : 'shirt';
    }
    return 'waistcoat';
  });

  // Fit & warp dedicated MakeHuman Oxford dress shoes (shoes03)
  const shoesFit = fitItem(shoesItem, morphed);
  const shoesPos = skinPositions(shoesFit, shoesItem.skin.joints, shoesItem.skin.weights, combinedMats);
  const shoesSkin = remapSkinWeights(shoesItem.skin.joints, shoesItem.skin.weights, mhToExport);
  const shoesNormals = smoothNormals(shoesPos, shoesItem.source, shoesItem.indices);
  suitParts.set('shoes', {
    positions: shoesPos,
    normals: shoesNormals,
    source: shoesItem.source,
    uv: shoesItem.uv,
    indices: shoesItem.indices,
    joints: shoesSkin.joints,
    weights: shoesSkin.weights,
  });

  // Fit & warp eyes (skin strictly 100% to leftEye / rightEye so saccadic look-at rotates eyeballs cleanly!)
  const eyesFit = fitItem(eyesItem, morphed);
  const eyesPos = skinPositions(eyesFit, eyesItem.skin.joints, eyesItem.skin.weights, combinedMats);
  const eyesNormals = smoothNormals(eyesPos, eyesItem.source, eyesItem.indices);
  const eyeJoints = new Uint16Array((eyesPos.length / 3) * 4);
  const eyeWeights = new Float32Array((eyesPos.length / 3) * 4);
  const lEyeIdx = exportIndexByName.get('leftEye');
  const rEyeIdx = exportIndexByName.get('rightEye');
  for (let i = 0; i < eyesPos.length / 3; i++) {
    eyeJoints[i * 4] = eyesPos[i * 3] >= 0 ? lEyeIdx : rEyeIdx;
    eyeWeights[i * 4] = 1.0;
  }

  // Fit & warp hair
  const hairFit = fitItem(hairItem, morphed);
  const hairPos = skinPositions(hairFit, hairItem.skin.joints, hairItem.skin.weights, combinedMats);
  const hairSkin = remapSkinWeights(hairItem.skin.joints, hairItem.skin.weights, mhToExport);
  const hairNormals = smoothNormals(hairPos, hairItem.source, hairItem.indices);
  const hairMeshObj = {
    name: isReferee ? 'RefereeHairMesh' : 'PlayerHairMesh',
    materialName: 'hair',
    positions: hairPos,
    normals: hairNormals,
    source: hairItem.source,
    uv: hairItem.uv,
    indices: hairItem.indices,
    joints: hairSkin.joints,
    weights: hairSkin.weights,
    doubleSided: true,
    textures: isReferee ? pbrMaps.refereeHair : pbrMaps.playerHair,
    normalScale: 0.35,
    aoStrength: 0.7,
  };

  let springBone = null;
  if (isReferee) {
    springBone = addRefereeSpringBones(exportBones, exportIndexByName, hairMeshObj, targetHeads);
  }

  // Fit eyebrows & eyelashes (carrying facial morphs so brows furrow and lashes close with blink!)
  const browFit = fitItem(eyebrowItem, morphed);
  const browPos = skinPositions(browFit, eyebrowItem.skin.joints, eyebrowItem.skin.weights, combinedMats);
  const browSkin = remapSkinWeights(eyebrowItem.skin.joints, eyebrowItem.skin.weights, mhToExport);
  const browNormals = smoothNormals(browPos, eyebrowItem.source, eyebrowItem.indices);
  const browMorphs = buildFacialExpressionDeltas(eyebrowItem.faceShapes, globalScale);

  const skinMaps = isReferee ? pbrMaps.refereeSkin : pbrMaps.playerSkin;
  const meshes = [];

  const facePart = bodyParts.get('head');
  meshes.push({
    name: isReferee ? 'RefereeFaceMesh' : 'PlayerFaceMesh',
    materialName: 'skin',
    ...facePart,
    textures: skinMaps,
    normalScale: isReferee ? 0.58 : 0.72,
    aoStrength: 0.7,
    morphs: bodyFacialMorphs,
    keepEmptyMorphs: true,
  });

  const handsPart = bodyParts.get('hands');
  if (handsPart) {
    meshes.push({
      name: isReferee ? 'RefereeGlovesMesh' : 'PlayerHandsMesh',
      materialName: isReferee ? 'glove' : 'skin',
      ...handsPart,
      textures: isReferee ? pbrMaps.glove : skinMaps,
      uvRepeat: isReferee ? 5 : 1,
      normalScale: isReferee ? 0.65 : 0.65,
      aoStrength: 0.65,
    });
  }

  const suitConfigs = isReferee
    ? [
        ['waistcoat', 'waistcoat', 'RefereeBlazerMesh', pbrMaps.refereeBlazer, 4.5, 0.85, [1, 1, 1, 1]],
        ['blouse', 'blouse', 'RefereeBlouseMesh', pbrMaps.shirt, 4.5, 0.52, [1, 1, 1, 1]],
        ['collarTie', 'collarTie', 'RefereeBowtieMesh', pbrMaps.refereeCollarTie, 1.0, 0.55, [1, 1, 1, 1]],
        ['trousers', 'trousers', 'RefereeTrousersMesh', pbrMaps.trousers, 4.5, 0.85, [1, 1, 1, 1]],
        ['shoes', 'shoes', 'RefereeShoesMesh', pbrMaps.shoes, 1.0, 0.6, [1, 1, 1, 1]],
      ]
    : [
        ['waistcoat', 'waistcoat', 'PlayerWaistcoatMesh', pbrMaps.waistcoat, 4.5, 0.88, [1, 1, 1, 1]],
        ['shirt', 'shirt', 'PlayerShirtMesh', pbrMaps.shirt, 4.5, 0.55, [1, 1, 1, 1]],
        ['collarTie', 'collarTie', 'PlayerBowtieMesh', pbrMaps.playerCollarTie, 1.0, 0.55, [1, 1, 1, 1]],
        ['trousers', 'trousers', 'PlayerTrousersMesh', pbrMaps.trousers, 4.5, 0.85, [1, 1, 1, 1]],
        ['shoes', 'shoes', 'PlayerShoesMesh', pbrMaps.shoes, 1.0, 0.6, [1, 1, 1, 1]],
      ];

  for (const [bucketKey, matName, meshName, texSet, uvRep, nScale, baseCol] of suitConfigs) {
    const part = suitParts.get(bucketKey);
    if (!part) continue;
    const attachPsd =
      bucketKey === 'waistcoat' || bucketKey === 'shirt' || bucketKey === 'blouse' || bucketKey === 'trousers';
    meshes.push({
      name: meshName,
      materialName: matName,
      ...part,
      textures: texSet,
      uvRepeat: uvRep,
      normalScale: nScale,
      aoStrength: 0.8,
      baseColorFactor: baseCol,
      doubleSided:
        bucketKey === 'waistcoat' || bucketKey === 'shirt' || bucketKey === 'blouse' || bucketKey === 'collarTie',
      morphs: attachPsd ? suitPsd : undefined,
      keepEmptyMorphs: attachPsd,
    });
  }

  meshes.push({
    name: isReferee ? 'RefereeEyesMesh' : 'PlayerEyesMesh',
    materialName: 'eye',
    positions: eyesPos,
    normals: eyesNormals,
    source: eyesItem.source,
    uv: eyesItem.uv,
    indices: eyesItem.indices,
    joints: eyeJoints,
    weights: eyeWeights,
    textures: { albedo: eyeTexPath },
    roughnessFactor: 0.08,
    metallicFactor: 0.0,
  });

  meshes.push(hairMeshObj);

  meshes.push({
    name: isReferee ? 'RefereeEyebrowsMesh' : 'PlayerEyebrowsMesh',
    materialName: 'eyebrow',
    positions: browPos,
    normals: browNormals,
    source: eyebrowItem.source,
    uv: eyebrowItem.uv,
    indices: eyebrowItem.indices,
    joints: browSkin.joints,
    weights: browSkin.weights,
    alphaMode: 'MASK',
    alphaCutoff: 0.35,
    doubleSided: true,
    textures: { albedo: eyebrowPng, albedoMime: 'image/png' },
    roughnessFactor: 0.65,
    morphs: { browDown: browMorphs.browDown, attentive: browMorphs.attentive },
  });

  if (eyelashItem && eyelashPng) {
    const lashFit = fitItem(eyelashItem, morphed);
    const lashPos = skinPositions(lashFit, eyelashItem.skin.joints, eyelashItem.skin.weights, combinedMats);
    const lashSkin = remapSkinWeights(eyelashItem.skin.joints, eyelashItem.skin.weights, mhToExport);
    const lashNormals = smoothNormals(lashPos, eyelashItem.source, eyelashItem.indices);
    const lashMorphs = buildFacialExpressionDeltas(eyelashItem.faceShapes, globalScale);
    meshes.push({
      name: isReferee ? 'RefereeEyelashesMesh' : 'PlayerEyelashesMesh',
      materialName: 'eyelash',
      positions: lashPos,
      normals: lashNormals,
      source: eyelashItem.source,
      uv: eyelashItem.uv,
      indices: eyelashItem.indices,
      joints: lashSkin.joints,
      weights: lashSkin.weights,
      alphaMode: 'MASK',
      alphaCutoff: 0.48,
      doubleSided: true,
      textures: { albedo: eyelashPng, albedoMime: 'image/png' },
      roughnessFactor: 0.55,
      morphs: { blink: lashMorphs.blink, blinkLeft: lashMorphs.blinkLeft, blinkRight: lashMorphs.blinkRight },
    });
  }

  const glbBuf = writeVrmGlb({
    bones: exportBones,
    meshes,
    expressions: {
      blink: 'blink',
      blinkLeft: 'blinkLeft',
      blinkRight: 'blinkRight',
      happy: 'smile',
      relaxed: 'attentive',
      angry: 'browDown',
      aa: 'jawOpen',
    },
    meta: { name: isReferee ? 'Snooker Female Referee VRM 1.0' : 'Snooker Player VRM 1.0' },
    springBone,
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, glbBuf);
  const totalTris = meshes.reduce((s, m) => s + m.indices.length / 3, 0);
  console.log(
    `Wrote ${path.relative(ROOT_DIR, outPath)}: ${(glbBuf.length / 1024).toFixed(1)} KB, ` +
      `${exportBones.length} bones, ${meshes.length} skinned meshes, ${totalTris} tris`,
  );
}

async function main() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(PBR_OUT_DIR, { recursive: true });
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  fs.mkdirSync(ANIMS_DIR, { recursive: true });

  console.log('1/4 Loading MakeHuman CC0 base meshes and items...');
  const base = await loadMakeHumanBase();
  const [suitItem, shoesItem, eyesItem, maleHair, femaleHair, maleBrow, femaleBrow, eyelashItem] = await Promise.all([
    loadMakeHumanItem(base, 'male_elegantsuit01'),
    loadMakeHumanItem(base, 'shoes03'),
    loadMakeHumanItem(base, 'low-poly'),
    loadMakeHumanItem(base, 'short01'),
    loadMakeHumanItem(base, 'ponytail01'),
    loadMakeHumanItem(base, 'eyebrow002'),
    loadMakeHumanItem(base, 'eyebrow004'),
    loadMakeHumanItem(base, 'eyelashes01'),
  ]);

  console.log('2/4 Fetching textures & baking UV-aligned glTF 2.0 PBR maps...');
  const texFiles = [
    ['textures/skin_young_asian_male.jpg', 'tex/skin_male.jpg'],
    ['textures/skin_young_caucasian_female.jpg', 'tex/skin_female.jpg'],
    ['textures/male_elegantsuit01.jpg', 'tex/male_elegantsuit01.jpg'],
    ['textures/shoes03.jpg', 'tex/shoes03.jpg'],
    ['textures/eye_brown.jpg', 'tex/eye_brown.jpg'],
    ['textures/eye_bluegreen.jpg', 'tex/eye_bluegreen.jpg'],
    ['textures/eyebrow002.webp', 'tex/eyebrow002.webp'],
    ['textures/eyebrow004.webp', 'tex/eyebrow004.webp'],
    ['textures/eyelashes01.webp', 'tex/eyelashes01.webp'],
    ['masks/mask_lips.png', 'tex/mask_lips.png'],
  ];
  await Promise.all(texFiles.map(([src, dst]) => fetchCached(`${MAKEHUMAN_BASE_URL}${src}`, dst)));

  const maleBrowPng = convertWebpToPng(
    path.join(CACHE_DIR, 'tex/eyebrow002.webp'),
    path.join(PBR_OUT_DIR, 'eyebrow002.png'),
  );
  const femaleBrowPng = convertWebpToPng(
    path.join(CACHE_DIR, 'tex/eyebrow004.webp'),
    path.join(PBR_OUT_DIR, 'eyebrow004.png'),
  );
  const eyelashPng = convertWebpToPng(
    path.join(CACHE_DIR, 'tex/eyelashes01.webp'),
    path.join(PBR_OUT_DIR, 'eyelashes01.png'),
  );

  const pbrCfg = {
    outDir: PBR_OUT_DIR,
    playerSkinSrc: path.join(CACHE_DIR, 'tex/skin_male.jpg'),
    refereeSkinSrc: path.join(CACHE_DIR, 'tex/skin_female.jpg'),
    suitSrc: path.join(CACHE_DIR, 'tex/male_elegantsuit01.jpg'),
    shoesSrc: path.join(CACHE_DIR, 'tex/shoes03.jpg'),
    maskLips: path.join(CACHE_DIR, 'tex/mask_lips.png'),
  };
  const pbrMaps = JSON.parse(
    execFileSync('python3', [path.resolve(ROOT_DIR, 'tools/bake-character-pbr.py'), JSON.stringify(pbrCfg)], {
      encoding: 'utf8',
    }),
  );

  console.log('3/4 Compiling VRM 1.0 skinned player-humanoid.glb & referee-female.glb...');
  await buildCharacterGlb({
    base,
    suitItem,
    shoesItem,
    eyesItem,
    hairItem: maleHair,
    eyebrowItem: maleBrow,
    eyelashItem,
    eyebrowPng: maleBrowPng,
    eyelashPng,
    eyeTexPath: path.join(CACHE_DIR, 'tex/eye_brown.jpg'),
    pbrMaps,
    bodySliders: {
      gender: 1.0,
      age: 0.54,
      muscle: 0.58,
      weight: 0.5,
      race: { asian: 0.65, caucasian: 0.35, african: 0 },
    },
    dims: PLAYER_DIMS,
    isReferee: false,
    outPath: path.join(MODELS_DIR, 'player-humanoid.glb'),
  });

  await buildCharacterGlb({
    base,
    suitItem,
    shoesItem,
    eyesItem,
    hairItem: femaleHair,
    eyebrowItem: femaleBrow,
    eyelashItem,
    eyebrowPng: femaleBrowPng,
    eyelashPng,
    eyeTexPath: path.join(CACHE_DIR, 'tex/eye_bluegreen.jpg'),
    pbrMaps,
    bodySliders: {
      gender: 0.0,
      age: 0.5,
      muscle: 0.44,
      weight: 0.44,
      race: { caucasian: 0.72, asian: 0.28, african: 0 },
    },
    dims: REFEREE_DIMS,
    isReferee: true,
    outPath: path.join(MODELS_DIR, 'referee-female.glb'),
  });

  console.log('4/4 Fetching real mocap clips & compiling humanoid-clips.vrma...');
  const rpmSpecs = [
    ['masculine/glb/locomotion/M_Walk_001.glb', 'rpm/M_Walk_001.glb', 'walk_male', true],
    ['feminine/glb/locomotion/F_Walk_002.glb', 'rpm/F_Walk_002.glb', 'walk_female', true],
    ['masculine/glb/idle/M_Standing_Idle_001.glb', 'rpm/M_Standing_Idle_001.glb', 'idle_male', false],
    ['feminine/glb/idle/F_Standing_Idle_001.glb', 'rpm/F_Standing_Idle_001.glb', 'idle_female', false],
    ['masculine/glb/locomotion/M_Walk_Strafe_Left_002.glb', 'rpm/M_Walk_Strafe_Left_002.glb', 'strafe_left', true],
    ['masculine/glb/locomotion/M_Walk_Strafe_Right_002.glb', 'rpm/M_Walk_Strafe_Right_002.glb', 'strafe_right', true],
  ];
  const rpmBufs = await Promise.all(
    rpmSpecs.map(([relUrl, cacheRel]) => fetchCached(`${RPM_ANIM_BASE_URL}${relUrl}`, cacheRel)),
  );
  const mocapClips = rpmSpecs.map(([, , clipName, isLoco], i) => extractRpmMocapClip(rpmBufs[i], clipName, isLoco));
  const authoredClips = buildSnookerAuthoredClips();
  const allClips = [...mocapClips, ...authoredClips];
  const vrmaBuf = writeVrmaGlb(allClips);
  const vrmaPath = path.join(ANIMS_DIR, 'humanoid-clips.vrma');
  fs.writeFileSync(vrmaPath, vrmaBuf);
  console.log(
    `Wrote ${path.relative(ROOT_DIR, vrmaPath)}: ${(vrmaBuf.length / 1024).toFixed(1)} KB, ${allClips.length} VRM 1.0 clips`,
  );

  const licenseMd = `# Digital Human Assets Attribution

- **Base Humanoid Meshes, Formal Attire, Hair, Eyebrows, Eyes, Facial Blendshapes, Skin Textures**:
  Derived from the MakeHuman Community CC0 asset library via [ffunch/vrm-avatar-maker](https://github.com/ffunch/vrm-avatar-maker) (CC0 1.0 Universal Public Domain Dedication).
- **Locomotion & Idle Motion-Capture Clips** (\`walk_male\`, \`walk_female\`, \`idle_male\`, \`idle_female\`, \`strafe_left\`, \`strafe_right\`):
  Derived from [readyplayerme/animation-library](https://github.com/readyplayerme/animation-library) (retargeted to VRM 1.0 \`VRMC_vrm_animation\` format).
- **Compiled Assets**:
  - \`public/models/player-humanoid.glb\`
  - \`public/models/referee-female.glb\`
  - \`public/models/animations/humanoid-clips.vrma\`
- **Reproducible Compiler**:
  Run \`node tools/build-digital-human-assets.mjs\` to regenerate all assets deterministically.
`;
  fs.writeFileSync(path.join(MODELS_DIR, 'LICENSE-digital-human.md'), licenseMd, 'utf8');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
