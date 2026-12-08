import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';

import { TABLE_SPECS } from '../shared/variants.ts';
import { HUMANOID_BONES } from '../src/render/avatarKinematics.ts';
import type { MaterialTier, QualityName } from '../src/render/engine.ts';
import { solveRefereeFullBodyIK } from '../src/render/refereeKinematics.ts';
import { RefereeView } from '../src/render/refereeMesh.ts';

const GLB_PATH = path.resolve(process.cwd(), 'public/models/referee-female.glb');

test('RefereeView loads real skinned GLB, retargets bones accurately, toggles SpringBone & shadows across tiers', async () => {
  const raw = fs.readFileSync(GLB_PATH);
  const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);

  const standPose = solveRefereeFullBodyIK(
    {
      visible: true,
      phase: 'standby',
      phaseProgress: 0,
      activeTaskKind: null,
      x: 0,
      z: -1.65,
      yaw: Math.PI / 2,
      speed: 0,
      walkPhase: 0,
      reachHand: 'none',
      reachTarget: null,
      reachWeight: 0,
      triangleProp: { visible: false, style: 'triangle15', carryWeight: 0, worldPos: [0, 0, 0], yaw: 0 },
      gazeTarget: [0, 0.03, 0],
      expressions: { blink: 0, smile: 0.25, attentive: 0 },
      idleClock: 0.4,
    },
    TABLE_SPECS.snooker12,
  );

  const reachPose = solveRefereeFullBodyIK(
    {
      visible: true,
      phase: 'reachAndPlace',
      phaseProgress: 0.6,
      activeTaskKind: 'respot',
      x: 0.85,
      z: -1.42,
      yaw: Math.PI / 2,
      speed: 0,
      walkPhase: 0,
      reachHand: 'right',
      reachTarget: [0.88, 0.02625, -0.15],
      reachWeight: 1,
      triangleProp: { visible: true, style: 'diamond9', carryWeight: 0, worldPos: [0.88, 0.002, 0], yaw: 0 },
      gazeTarget: [0.88, 0.02625, -0.15],
      expressions: { blink: 0.5, smile: 0, attentive: 0.8 },
      idleClock: 1.0,
    },
    TABLE_SPECS.snooker12,
  );

  const tiers: readonly { tier: MaterialTier; quality: QualityName; spring: boolean; shadow: boolean; env: boolean }[] =
    [
      { tier: 'fast', quality: 'low', spring: false, shadow: false, env: false },
      { tier: 'standard', quality: 'medium', spring: true, shadow: false, env: true },
      { tier: 'physical', quality: 'high', spring: true, shadow: true, env: true },
      { tier: 'physical', quality: 'ultra', spring: true, shadow: true, env: true },
    ];

  for (const tc of tiers) {
    const view = new RefereeView(tc.tier, 1, tc.quality);
    try {
      await view.loadFromBuffer(ab);
      assert.equal(view.isAssetLoaded(), true);
      assert.equal(view.isSpringEnabled(), tc.spring);

      view.setVisible(true);
      view.setBallRadius(TABLE_SPECS.snooker12.ballR);
      view.applyPose(standPose, { fade: 0, dt: 1 / 60 });

      for (const bName of HUMANOID_BONES) {
        const skinnedPos = view.getBoneWorldPosition(bName);
        assert.ok(skinnedPos, `missing bone ${bName} in skinned rig`);
        const solverPos = standPose.boneWorldPos[bName];
        const diff = skinnedPos.distanceTo(solverPos);
        assert.ok(diff < 0.015, `${tc.tier}/${tc.quality} stand ${bName} mismatch: ${(diff * 1000).toFixed(2)}mm`);
      }
      for (const legBone of [
        'leftUpperLeg',
        'leftLowerLeg',
        'leftFoot',
        'rightUpperLeg',
        'rightLowerLeg',
        'rightFoot',
      ] as const) {
        const lq = view.getBoneLocalQuaternion(legBone)!;
        assert.ok(
          Math.abs(lq.y) < 0.15,
          `${tc.tier}/${tc.quality} stand ${legBone} unexpected Y twist: ${lq.y.toFixed(3)}`,
        );
      }

      view.applyPose(reachPose, { fade: 0, dt: 1 / 60 });
      for (const bName of ['hips', 'spine', 'chest', 'head', 'rightUpperArm', 'rightLowerArm', 'rightHand'] as const) {
        const skinnedPos = view.getBoneWorldPosition(bName)!;
        const solverPos = reachPose.boneWorldPos[bName];
        const diff = skinnedPos.distanceTo(solverPos);
        assert.ok(diff < 0.02, `${tc.tier}/${tc.quality} reach ${bName} mismatch: ${(diff * 1000).toFixed(2)}mm`);
      }

      if (tc.shadow) {
        assert.notEqual(view.getShadowSalt(), 0);
        view.applyPose(reachPose, { fade: 0.85, dt: 1 / 60 });
        assert.equal(view.getShadowSalt(), 0, 'shadow should disable above fade cutoff');
      } else {
        assert.equal(view.getShadowSalt(), 0);
      }

      assert.equal(view.getEnvMaterials().length > 0, tc.env);
      const dummyTex = new THREE.Texture();
      view.setEnvMap(dummyTex);
      if (tc.env) {
        assert.ok(view.getEnvMaterials().every((m) => m.envMap === dummyTex));
      }
      view.clearEnvMap();
      assert.ok(view.getEnvMaterials().every((m) => m.envMap === null));
      dummyTex.dispose();

      const skinnedKeys = new Set<string>();
      view.group.traverse((obj) => {
        if (obj instanceof THREE.SkinnedMesh && obj.material instanceof THREE.Material) {
          skinnedKeys.add(obj.material.customProgramCacheKey());
        }
      });
      assert.ok(
        skinnedKeys.size <= 2,
        `${tc.tier}/${tc.quality} referee skinned shader cache keys must stay bounded (got ${skinnedKeys.size}: ${[...skinnedKeys].join(', ')})`,
      );

      if (tc.shadow) {
        view.applyPose(reachPose, { fade: 0, dt: 1 / 60 });
        view.applyQuality(tc.tier, 1, tc.quality);
        view.group.traverse((obj) => {
          if (obj instanceof THREE.SkinnedMesh && obj.userData.skipShadowCast === true) {
            assert.equal(
              obj.castShadow,
              false,
              `${tc.quality} applyQuality must keep alpha-card ${obj.name} skipShadowCast`,
            );
          }
        });
      }
    } finally {
      view.dispose();
    }
  }
});
