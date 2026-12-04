import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { HUMANOID_BONES } from '../src/render/avatarKinematics.ts';

const GLB_PATH = path.resolve(process.cwd(), 'public/models/referee-female.glb');

function parseGlbChunks(buf: Buffer): { json: any; bin: Buffer } {
  assert.equal(buf.readUInt32LE(0), 0x46546c67, 'GLB magic mismatch');
  assert.equal(buf.readUInt32LE(4), 2, 'GLB version must be 2');
  const jsonLen = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4e4f534a, 'JSON chunk magic mismatch');
  const jsonStr = buf.subarray(20, 20 + jsonLen).toString('utf8');
  const binOff = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binOff);
  assert.equal(buf.readUInt32LE(binOff + 4), 0x004e4942, 'BIN chunk magic mismatch');
  const bin = buf.subarray(binOff + 8, binOff + 8 + binLen);
  return { json: JSON.parse(jsonStr), bin };
}

test('referee-female.glb satisfies VRM 1.0 humanoid, springBone, morph targets, and normalized skinning', async () => {
  const raw = fs.readFileSync(GLB_PATH);
  const { json, bin } = parseGlbChunks(raw);

  const vrm = json.extensions?.VRMC_vrm;
  assert.ok(vrm, 'VRMC_vrm extension missing');
  assert.equal(vrm.specVersion, '1.0');
  for (const boneName of HUMANOID_BONES) {
    assert.ok(vrm.humanoid?.humanBones?.[boneName], `VRMC_vrm.humanoid missing ${boneName}`);
  }

  const springBone = json.extensions?.VRMC_springBone;
  assert.ok(springBone, 'VRMC_springBone extension missing');
  assert.ok(Array.isArray(springBone.springs) && springBone.springs.length >= 6);
  assert.ok(Array.isArray(springBone.colliders) && springBone.colliders.length >= 5);

  const faceMesh = json.meshes.find((m: any) => m.name === 'RefereeFaceMesh');
  assert.ok(faceMesh, 'RefereeFaceMesh missing');
  assert.deepEqual(faceMesh.extras?.targetNames, ['blink', 'smile', 'attentive']);

  const jointCount = json.skins[0].joints.length;
  for (const mesh of json.meshes) {
    for (const prim of mesh.primitives) {
      const wAcc = json.accessors[prim.attributes.WEIGHTS_0];
      const jAcc = json.accessors[prim.attributes.JOINTS_0];
      const wBv = json.bufferViews[wAcc.bufferView];
      const jBv = json.bufferViews[jAcc.bufferView];
      const wArr = new Float32Array(bin.buffer, bin.byteOffset + wBv.byteOffset, wAcc.count * 4);
      const jArr = new Uint16Array(bin.buffer, bin.byteOffset + jBv.byteOffset, jAcc.count * 4);
      for (let i = 0; i < wAcc.count; i++) {
        const sum = wArr[i * 4] + wArr[i * 4 + 1] + wArr[i * 4 + 2] + wArr[i * 4 + 3];
        assert.ok(Math.abs(sum - 1) < 1e-4, `vertex ${i} weights sum=${sum}`);
        for (let k = 0; k < 4; k++) {
          assert.ok(jArr[i * 4 + k] < jointCount, `joint index out of range`);
        }
      }
    }
  }

  const loader = new GLTFLoader();
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const gltf = await new Promise<any>((resolve, reject) => {
    loader.parse(ab, '', resolve, reject);
  });

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const cross = new THREE.Vector3();
  for (const mesh of json.meshes) {
    for (let pi = 0; pi < mesh.primitives.length; pi++) {
      const prim = mesh.primitives[pi];
      const pAcc = json.accessors[prim.attributes.POSITION];
      const iAcc = json.accessors[prim.indices];
      const pBv = json.bufferViews[pAcc.bufferView];
      const iBv = json.bufferViews[iAcc.bufferView];
      const pArr = new Float32Array(bin.buffer, bin.byteOffset + pBv.byteOffset, pAcc.count * 3);
      const iArr = iAcc.componentType === 5125
        ? new Uint32Array(bin.buffer, bin.byteOffset + iBv.byteOffset, iAcc.count)
        : new Uint16Array(bin.buffer, bin.byteOffset + iBv.byteOffset, iAcc.count);
      let signedVolume = 0;
      for (let t = 0; t < iArr.length; t += 3) {
        const i0 = iArr[t] * 3;
        const i1 = iArr[t + 1] * 3;
        const i2 = iArr[t + 2] * 3;
        v0.set(pArr[i0], pArr[i0 + 1], pArr[i0 + 2]);
        v1.set(pArr[i1], pArr[i1 + 1], pArr[i1 + 2]);
        v2.set(pArr[i2], pArr[i2 + 1], pArr[i2 + 2]);
        cross.crossVectors(v1, v2);
        signedVolume += v0.dot(cross) / 6;
      }
      assert.ok(
        signedVolume > 0,
        `${mesh.name}[${pi}] winding inverted or open: signedVolume=${signedVolume}`,
      );
    }
  }

  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  gltf.scene.traverse((obj: THREE.Object3D) => {
    if (obj instanceof THREE.SkinnedMesh) {
      skinnedMeshes.push(obj);
    }
  });
  assert.ok(skinnedMeshes.length >= 2, `expected multiple SkinnedMesh primitives, got ${skinnedMeshes.length}`);
  const faceSkinned = skinnedMeshes.find((m) => m.morphTargetDictionary && 'blink' in m.morphTargetDictionary);
  assert.ok(faceSkinned, 'face SkinnedMesh with blink morphTarget missing');
  assert.ok(faceSkinned.skeleton.bones.length >= 33, 'skeleton missing spring bones');
});
