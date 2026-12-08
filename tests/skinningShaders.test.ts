import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { TABLE_SPECS } from '../shared/variants.ts';
import { solveAvatarKinematics } from '../src/render/avatarKinematics.ts';
import { applyBayerDitherShader } from '../src/render/avatarMesh.ts';
import {
  applyDualQuaternionSkinning,
  applySkinSubsurfaceShader,
  computeBodyPsdWeights,
  createDqsDepthMaterial,
} from '../src/render/skinningShaders.ts';

test('DQS, Skin SSS, and Bayer Dither shaders chain cleanly with deterministic cache keys and non-colliding GLSL', () => {
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff });
  const fadeUniforms = { uFade: { value: 0.25 } };

  applyDualQuaternionSkinning(mat, { cacheTag: 'char' });
  applySkinSubsurfaceShader(mat, { strength: 0.44, bounceFill: 0.16, cacheTag: 'high' });
  applyBayerDitherShader(mat, fadeUniforms, 'physical');

  const key = mat.customProgramCacheKey();
  assert.ok(key.includes('dqs_0'), `cache key missing DQS segment: ${key}`);
  assert.ok(key.includes('skinSss'), `cache key missing SSS segment: ${key}`);
  assert.ok(key.includes('bayer_physical'), `cache key missing Bayer segment: ${key}`);
  assert.equal(mat.transparent, false);
  assert.equal(mat.depthWrite, true);

  const mockShader: any = {
    uniforms: {},
    vertexShader: `
      #include <common>
      #include <skinning_pars_vertex>
      void main() {
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <skinning_vertex>
        #include <worldpos_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      void main() {
        #include <lights_fragment_end>
        #include <dithering_fragment>
      }
    `,
  };
  mat.onBeforeCompile(mockShader, {} as THREE.WebGLRenderer);

  assert.ok(mockShader.vertexShader.includes('dqsMatToQuat'), 'DQS helper missing from vertex shader');
  assert.ok(mockShader.vertexShader.includes('vSssWorldNormal'), 'SSS normal varying missing from vertex shader');
  assert.ok(mockShader.fragmentShader.includes('uSkinSssStrength'), 'SSS uniform missing from fragment shader');
  assert.ok(mockShader.fragmentShader.includes('uSkinBounceFill'), 'SSS bounce fill missing from fragment shader');
  assert.ok(mockShader.fragmentShader.includes('avatarBayer4x4'), 'Bayer discard missing from fragment shader');
  assert.equal(mockShader.uniforms.uFade, fadeUniforms.uFade);

  const depthMat = applyBayerDitherShader(createDqsDepthMaterial('unit-depth'), fadeUniforms, 'depth');
  assert.equal(depthMat.customProgramCacheKey(), 'dqs_0|bayer_depth');
  const depthShader: any = {
    uniforms: {},
    vertexShader:
      '#include <skinning_pars_vertex>\n#include <skinbase_vertex>\n#include <skinnormal_vertex>\n#include <skinning_vertex>',
    fragmentShader: '#include <common>\n#include <alphatest_fragment>',
  };
  depthMat.onBeforeCompile(depthShader, {} as THREE.WebGLRenderer);
  assert.ok(depthShader.vertexShader.includes('dqsRotate'), 'DQS depth material missing DQS vertex patch');
  assert.ok(depthShader.fragmentShader.includes('avatarBayer4x4'), 'DQS depth material missing Bayer fade discard');

  mat.dispose();
  depthMat.dispose();
});

test('computeBodyPsdWeights increases monotonically from upright standing to deep snooker aiming lean and elbow flexion', () => {
  const spec = TABLE_SPECS.snooker12;
  const standing = solveAvatarKinematics(
    {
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
    },
    spec,
  );
  const aimAddress = solveAvatarKinematics(
    {
      seat: 0,
      activity: 'aiming',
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
    },
    spec,
  );
  const aimFollowThrough = solveAvatarKinematics(
    {
      seat: 0,
      activity: 'stroking',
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
      pull: -0.18,
      chalkPhase: 0,
      usingRest: false,
      slotKind: null,
      slotSeatY: 0,
      activeEmote: null,
      gazeTarget: [0, 0.03, 0],
      idleClock: 0.5,
    },
    spec,
  );

  const standPsd = computeBodyPsdWeights(standing);
  const aimPsd = computeBodyPsdWeights(aimAddress);
  const followPsd = computeBodyPsdWeights(aimFollowThrough);

  assert.ok(standPsd.hipDeepLean < 0.1, `standing hipDeepLean should be near 0, got ${standPsd.hipDeepLean}`);
  assert.ok(aimPsd.hipDeepLean > 0.6, `aiming hipDeepLean should activate strongly, got ${aimPsd.hipDeepLean}`);
  assert.ok(
    aimPsd.elbowRightBend > standPsd.elbowRightBend,
    'address aim should flex right elbow PSD more than standing',
  );
  assert.ok(
    followPsd.elbowRightBend >= aimPsd.elbowRightBend,
    'follow-through should flex right elbow PSD at least as much as address',
  );
  assert.ok(
    aimPsd.shoulderLeftFold > 0.3,
    `aiming left shoulder reach should activate PSD, got ${aimPsd.shoulderLeftFold}`,
  );
  for (const v of [...Object.values(aimPsd), ...Object.values(followPsd)]) {
    assert.ok(v >= 0 && v <= 1 && Number.isFinite(v), `PSD weight out of [0,1]: ${v}`);
  }
});
