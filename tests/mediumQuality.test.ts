import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

import { TABLE_SPECS } from '../shared/variants.ts';
import { BallsView } from '../src/render/ballsMesh.ts';
import { disposeCueSurfaceMapCache } from '../src/render/cueMaps.ts';
import { CueView } from '../src/render/cueMesh.ts';
import { QUALITY } from '../src/render/engine.ts';
import { ballMaterial, createMaterials, disposeMaterials } from '../src/render/materials.ts';
import { buildRoom } from '../src/render/roomMesh.ts';
import { buildTable, disposeTable } from '../src/render/tableMesh.ts';
import { ballContactShadowTexture } from '../src/render/textures.ts';

function withFakeCanvas<T>(fn: () => T): T {
  const prevDoc = globalThis.document;
  const fakeDoc = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      let w = 0;
      let h = 0;
      let lastImage: { width: number; height: number; data: Uint8ClampedArray } | null = null;
      return {
        get width() { return w; },
        set width(val: number) { w = val; },
        get height() { return h; },
        set height(val: number) { h = val; },
        get _lastImage() { return lastImage; },
        getContext(kind: string) {
          if (kind !== '2d') return null;
          return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: 'left',
            textBaseline: 'alphabetic',
            createLinearGradient() {
              return { addColorStop() {} };
            },
            createRadialGradient() {
              return { addColorStop() {} };
            },
            createImageData(iw: number, ih: number) {
              return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
            },
            getImageData(sx: number, sy: number, iw: number, ih: number) {
              void sx;
              void sy;
              return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
            },
            putImageData(img: { width: number; height: number; data: Uint8ClampedArray }) {
              lastImage = img;
            },
            fillRect() {},
            strokeRect() {},
            beginPath() {},
            closePath() {},
            moveTo() {},
            lineTo() {},
            arc() {},
            quadraticCurveTo() {},
            bezierCurveTo() {},
            roundRect() {},
            fill() {},
            stroke() {},
            save() {},
            restore() {},
            translate() {},
            rotate() {},
            fillText() {},
            measureText(t: string) {
              return { width: t.length * 16 };
            },
          };
        },
      };
    },
  };
  Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true, writable: true });
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true, writable: true });
    }
  }
}

test('QUALITY.medium upgrades PMREM resolution while preserving zero-overhead render budgets', () => {
  const m = QUALITY.medium;
  assert.equal(m.pixelRatio, 1.0);
  assert.equal(m.samples, 0);
  assert.equal(m.bloom, false);
  assert.equal(m.shadow, 1024);
  assert.equal(m.shadowLamps, 1);
  assert.equal(m.activeLamps, 3);
  assert.equal(m.wallLights, false);
  assert.equal(m.materialTier, 'standard');
  assert.equal(m.textureScale, 0.5);
  assert.equal(m.envMapSize, 256);
});

test('standard (medium) materials use lightweight Lambert for matte surfaces, velvet cloth sheen, wall sconce Lambert, and brushed gold normals', () => {
  withFakeCanvas(() => {
    disposeCueSurfaceMapCache();
    const mats = createMaterials('standard', 0.5, 'snookerGreen');
    try {
      assert.ok(mats.bed instanceof THREE.MeshLambertMaterial, 'medium bed cloth should use per-fragment Lambert');
      assert.ok(mats.cushion instanceof THREE.MeshLambertMaterial, 'medium cushion cloth should use per-fragment Lambert');
      assert.ok(mats.bed.normalMap, 'medium bed cloth keeps normalMap');
      assert.equal(mats.bed.normalMap.anisotropy, 1, 'medium cloth normalMap avoids expensive grazing AF');
      assert.equal(mats.bed.map?.anisotropy, 4, 'medium cloth albedo keeps crisp 4x AF');

      const bedShader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: THREE.ShaderLib.lambert.vertexShader,
        fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
      };
      mats.bed.onBeforeCompile(
        bedShader as unknown as THREE.WebGLProgramParametersWithUniforms,
        {} as THREE.WebGLRenderer,
      );
      assert.ok('uClothSheen' in bedShader.uniforms);
      assert.ok(bedShader.fragmentShader.includes('railAO'), 'bed cloth includes zero-texture cushion undercut AO');
      assert.ok(bedShader.fragmentShader.includes('float velvet ='), 'bed cloth includes grazing velvet sheen');
      assert.ok(!bedShader.fragmentShader.includes('ballOcclusion'), 'medium bed avoids per-fragment 22-ball loop');
      assert.ok(!bedShader.fragmentShader.includes('texture2D(map, vWp.xz'), 'medium bed uses zero-texture macro variation');

      assert.ok(mats.carpet instanceof THREE.MeshLambertMaterial);
      assert.ok(mats.wallpaper instanceof THREE.MeshLambertMaterial);
      assert.ok(mats.panel instanceof THREE.MeshLambertMaterial);
      assert.ok(mats.plaster instanceof THREE.MeshLambertMaterial);
      assert.ok(mats.pocket instanceof THREE.MeshLambertMaterial);
      assert.ok(mats.upholstery instanceof THREE.MeshLambertMaterial);

      const wallShader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: THREE.ShaderLib.lambert.vertexShader,
        fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
      };
      mats.wallpaper.onBeforeCompile(
        wallShader as unknown as THREE.WebGLProgramParametersWithUniforms,
        {} as THREE.WebGLRenderer,
      );
      assert.equal(mats.wallpaper.customProgramCacheKey(), 'wallSconceLambert');
      assert.ok(wallShader.fragmentShader.includes('inversesqrt(d0)'));

      assert.ok(mats.joyGold instanceof THREE.MeshStandardMaterial);
      assert.ok(mats.joyGold.normalMap, 'joyGold must bind its generated brushed normalMap');
      assert.ok(mats.rail instanceof THREE.MeshStandardMaterial);
      assert.ok(mats.rail.roughness <= 0.25 && mats.rail.envMapIntensity >= 0.5);
    } finally {
      disposeMaterials(mats);
      disposeCueSurfaceMapCache();
    }
  });
});

test('standard (medium) ball shader applies phenolic F0, tube-lamp highlight widening, and foot occlusion without ball loops', () => {
  withFakeCanvas(() => {
    const mat = ballMaterial(0, 'standard');
    try {
      assert.ok(mat instanceof THREE.MeshStandardMaterial);
      assert.equal(mat.roughness, 0.055);
      const shader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      };
      mat.onBeforeCompile(
        shader as unknown as THREE.WebGLProgramParametersWithUniforms,
        {} as THREE.WebGLRenderer,
      );
      assert.ok(shader.fragmentShader.includes('material.specularColorBlended = vec3(0.052)'));
      assert.ok(shader.fragmentShader.includes('material.roughness = max(polish, 0.2)'));
      assert.ok(shader.fragmentShader.includes('float foot = smoothstep'));
      assert.ok(!shader.fragmentShader.includes('traceBalls'), 'medium ball shader must not run 22-ball raytrace loop');
      assert.ok(!shader.fragmentShader.includes('ballOcclusion'), 'medium ball shader must not run 22-ball occlusion loop');
    } finally {
      mat.dispose();
    }
  });
});

test('ballContactShadowTexture bakes neutral linear Quilez occlusion with pure white edges for multiply blending', () => {
  withFakeCanvas(() => {
    const tex = ballContactShadowTexture();
    try {
      assert.equal(tex.colorSpace, THREE.NoColorSpace);
      assert.equal(tex.anisotropy, 1);
      const canvas = tex.image as unknown as { _lastImage: { width: number; height: number; data: Uint8ClampedArray } };
      const { width, height, data } = canvas._lastImage;
      const centerIdx = ((height >> 1) * width + (width >> 1)) * 4;
      const cornerIdx = 0;

      assert.ok(data[centerIdx] < 90, `center multiplier should be dark (<90), got ${data[centerIdx]}`);
      assert.equal(data[centerIdx], data[centerIdx + 1], 'contact shadow must be neutral grey (R===G)');
      assert.equal(data[centerIdx], data[centerIdx + 2], 'contact shadow must be neutral grey (R===B)');
      assert.equal(data[centerIdx + 3], 255);

      assert.equal(data[cornerIdx], 255, 'quad corner must be exact 255 for seamless Multiply blending');
      assert.equal(data[cornerIdx + 1], 255);
      assert.equal(data[cornerIdx + 2], 255);
      assert.equal(data[cornerIdx + 3], 255);
    } finally {
      tex.dispose();
    }
  });
});

test('standard CueView enables shaft fiberSheen and high-res hero textures, and table/room expose shadow pruning metadata', () => {
  withFakeCanvas(() => {
    disposeCueSurfaceMapCache();
    const cue = new CueView('standard', 0.5, 'classic', 'room');
    const mats = createMaterials('standard', 0.5, 'snookerGreen');
    const table = buildTable(mats, TABLE_SPECS.snooker12);
    const room = buildRoom(mats);
    const balls = new BallsView('standard');
    try {
      const envMats = cue.getEnvMaterials();
      assert.equal(envMats[0].customProgramCacheKey(), 'cue_1_1', 'standard cue shaft enables fiberSheen');
      assert.equal(envMats[1].customProgramCacheKey(), 'cue_1_0', 'standard cue ferrule keeps clean key');
      const shaftMap = envMats[0].map as THREE.CanvasTexture;
      assert.equal((shaftMap.image as { width: number }).width, 512, 'hero cue shaft uses crisp 512px width in medium');

      const underTagged: string[] = [];
      table.traverse((o) => {
        if (o instanceof THREE.Mesh && o.userData.underTableShadow === true) {
          underTagged.push(String(o.userData.matKey));
        }
      });
      assert.deepEqual(underTagged.sort(), ['body', 'darkMetal', 'joyGold']);
      assert.ok(room.staticShadowReceivers.length >= 6, 'room tracks static shadow receivers for single-lamp pruning');
      assert.ok(balls.getEnvMaterials().length > 0);
    } finally {
      cue.dispose();
      disposeTable(table);
      disposeMaterials(mats);
      disposeCueSurfaceMapCache();
    }
  });
});
