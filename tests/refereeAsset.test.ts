import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';

import { HUMANOID_BONES } from '../src/render/avatarKinematics.ts';
import { BODY_PSD_MORPH_NAMES } from '../src/render/skinningShaders.ts';
import { createNodeSafeGltfLoader } from '../src/render/vrmHumanoidAsset.ts';

const REFEREE_GLB_PATH = path.resolve(process.cwd(), 'public/models/referee-female.glb');
const PLAYER_GLB_PATH = path.resolve(process.cwd(), 'public/models/player-humanoid.glb');
const VRMA_PATH = path.resolve(process.cwd(), 'public/models/animations/humanoid-clips.vrma');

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

function assertNormalizedSkinAndNonDegenerateMesh(json: any, bin: Buffer): void {
  const jointCount = json.skins[0].joints.length;
  for (const mesh of json.meshes) {
    for (const prim of mesh.primitives) {
      const wAcc = json.accessors[prim.attributes.WEIGHTS_0];
      const jAcc = json.accessors[prim.attributes.JOINTS_0];
      const pAcc = json.accessors[prim.attributes.POSITION];
      const nAcc = json.accessors[prim.attributes.NORMAL];
      const wBv = json.bufferViews[wAcc.bufferView];
      const jBv = json.bufferViews[jAcc.bufferView];
      const pBv = json.bufferViews[pAcc.bufferView];
      const nBv = json.bufferViews[nAcc.bufferView];
      const wArr = new Float32Array(bin.buffer, bin.byteOffset + wBv.byteOffset, wAcc.count * 4);
      const jArr = new Uint16Array(bin.buffer, bin.byteOffset + jBv.byteOffset, jAcc.count * 4);
      const pArr = new Float32Array(bin.buffer, bin.byteOffset + pBv.byteOffset, pAcc.count * 3);
      const nArr = new Float32Array(bin.buffer, bin.byteOffset + nBv.byteOffset, nAcc.count * 3);

      for (let i = 0; i < wAcc.count; i++) {
        const sum = wArr[i * 4] + wArr[i * 4 + 1] + wArr[i * 4 + 2] + wArr[i * 4 + 3];
        assert.ok(Math.abs(sum - 1) < 1e-4, `${mesh.name} vertex ${i} weights sum=${sum}`);
        for (let k = 0; k < 4; k++) {
          assert.ok(jArr[i * 4 + k] < jointCount, `${mesh.name} joint index out of range`);
        }
        assert.ok(
          Number.isFinite(pArr[i * 3]) && Number.isFinite(pArr[i * 3 + 1]) && Number.isFinite(pArr[i * 3 + 2]),
          `${mesh.name} non-finite vertex position`,
        );
        const nLen = Math.hypot(nArr[i * 3], nArr[i * 3 + 1], nArr[i * 3 + 2]);
        assert.ok(nLen > 0.5 && nLen < 1.5, `${mesh.name} degenerate normal len=${nLen}`);
      }
    }
  }
}

test('referee-female.glb satisfies VRM 1.0 humanoid, springBone, PBR maps, PSD morphs, and facial blendshapes', async () => {
  const raw = fs.readFileSync(REFEREE_GLB_PATH);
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
  for (const expr of ['blink', 'smile', 'attentive', 'browDown', 'cheekSquint']) {
    assert.ok(faceMesh.extras?.targetNames?.includes(expr), `RefereeFaceMesh missing morph ${expr}`);
  }

  const blazerMesh = json.meshes.find((m: any) => m.name === 'RefereeBlazerMesh');
  assert.ok(blazerMesh, 'RefereeBlazerMesh missing');
  for (const psd of BODY_PSD_MORPH_NAMES) {
    assert.ok(blazerMesh.extras?.targetNames?.includes(psd), `RefereeBlazerMesh missing PSD ${psd}`);
  }

  const skinMat = json.materials.find((m: any) => m.name === 'skin');
  assert.ok(skinMat?.pbrMetallicRoughness?.baseColorTexture !== undefined, 'referee skin missing baseColorTexture');
  assert.ok(skinMat?.normalTexture !== undefined, 'referee skin missing normalTexture');
  assert.ok(skinMat?.pbrMetallicRoughness?.metallicRoughnessTexture !== undefined, 'referee skin missing roughnessMap');
  assert.ok(skinMat?.occlusionTexture !== undefined, 'referee skin missing aoMap');

  assertNormalizedSkinAndNonDegenerateMesh(json, bin);

  const loader = createNodeSafeGltfLoader();
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const gltf = await new Promise<any>((resolve, reject) => {
    loader.parse(ab, '', resolve, reject);
  });

  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  gltf.scene.traverse((obj: THREE.Object3D) => {
    if (obj instanceof THREE.SkinnedMesh) skinnedMeshes.push(obj);
  });
  assert.ok(skinnedMeshes.length >= 6, `expected skinned meshes, got ${skinnedMeshes.length}`);
  const faceSkinned = skinnedMeshes.find((m) => m.morphTargetDictionary && 'blink' in m.morphTargetDictionary);
  assert.ok(faceSkinned, 'face SkinnedMesh with blink morphTarget missing');
  assert.ok(faceSkinned.skeleton.bones.length >= 33, 'skeleton missing spring bones');
});

test('player-humanoid.glb satisfies VRM 1.0 humanoid, PBR maps, PSD morphs, facial blendshapes, and continuous skinning', async () => {
  const raw = fs.readFileSync(PLAYER_GLB_PATH);
  const { json, bin } = parseGlbChunks(raw);

  const vrm = json.extensions?.VRMC_vrm;
  assert.ok(vrm, 'VRMC_vrm extension missing');
  assert.equal(vrm.specVersion, '1.0');
  for (const boneName of HUMANOID_BONES) {
    assert.ok(vrm.humanoid?.humanBones?.[boneName], `player VRMC_vrm.humanoid missing ${boneName}`);
  }

  const faceMesh = json.meshes.find((m: any) => m.name === 'PlayerFaceMesh');
  assert.ok(faceMesh, 'PlayerFaceMesh missing');
  for (const expr of ['blink', 'smile', 'attentive', 'blinkLeft', 'blinkRight', 'browDown', 'cheekSquint']) {
    assert.ok(faceMesh.extras?.targetNames?.includes(expr), `PlayerFaceMesh missing morph ${expr}`);
  }

  const waistcoatMesh = json.meshes.find((m: any) => m.name === 'PlayerWaistcoatMesh');
  assert.ok(waistcoatMesh, 'PlayerWaistcoatMesh missing');
  for (const psd of BODY_PSD_MORPH_NAMES) {
    assert.ok(waistcoatMesh.extras?.targetNames?.includes(psd), `PlayerWaistcoatMesh missing PSD ${psd}`);
  }

  for (const matName of ['skin', 'waistcoat', 'shirt', 'trousers']) {
    const mat = json.materials.find((m: any) => m.name === matName);
    assert.ok(mat?.pbrMetallicRoughness?.baseColorTexture !== undefined, `${matName} missing baseColorTexture`);
    assert.ok(mat?.normalTexture !== undefined, `${matName} missing normalTexture`);
    assert.ok(mat?.pbrMetallicRoughness?.metallicRoughnessTexture !== undefined, `${matName} missing roughnessMap`);
    assert.ok(mat?.occlusionTexture !== undefined, `${matName} missing aoMap`);
  }

  assertNormalizedSkinAndNonDegenerateMesh(json, bin);
});

test('humanoid-clips.vrma provides VRMC_vrm_animation clips with real mocap root motion and snooker actions', () => {
  const raw = fs.readFileSync(VRMA_PATH);
  const { json } = parseGlbChunks(raw);
  const vrma = json.extensions?.VRMC_vrm_animation;
  assert.ok(vrma, 'VRMC_vrm_animation extension missing');
  assert.equal(vrma.specVersion, '1.0');
  for (const boneName of HUMANOID_BONES) {
    assert.ok(vrma.humanoid?.humanBones?.[boneName], `VRMA missing bone ${boneName}`);
  }
  const clipNames = new Set((json.animations ?? []).map((a: any) => a.name));
  for (const req of [
    'walk_male',
    'walk_female',
    'idle_male',
    'idle_female',
    'step_into_stance',
    'feather_stroke',
    'deliver_stroke',
    'stand_up_staggered',
    'chalk_cue',
    'referee_reach_spot',
    'referee_place_ball',
  ]) {
    assert.ok(clipNames.has(req), `VRMA missing clip ${req}`);
  }
  assert.ok(json.extras?.clipMeta?.walk_male?.rootTravelMeters > 1.5, 'walk_male missing real root travel');
  assert.ok(json.extras?.clipMeta?.walk_female?.rootTravelMeters > 1.5, 'walk_female missing real root travel');
});
