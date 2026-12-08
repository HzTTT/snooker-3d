import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

import { CUE_BUTT_R, CUE_LENGTH, CUE_TIP_R } from '../shared/cue.ts';
import { acquireCueSurfaceMaps, disposeCueSurfaceMapCache, isSharedCueTexture } from '../src/render/cueMaps.ts';
import { CueView, buildCueGeometries } from '../src/render/cueMesh.ts';
import { applyCueShaderPatch, disposeMaterials } from '../src/render/materials.ts';
import type { Materials } from '../src/render/materials.ts';

const TIP_LEN = 0.007;
const FERRULE_LEN = 0.012;
const TIP_CROWN_S = 0.0026;
const SHAFT_START = TIP_LEN + FERRULE_LEN;
const SHAFT_SPAN = CUE_LENGTH - SHAFT_START;

const radiusAt = (s: number): number => CUE_TIP_R + (CUE_BUTT_R - CUE_TIP_R) * (s / CUE_LENGTH);

function assertFiniteGeometry(geo: THREE.BufferGeometry, label: string): void {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  const tan = geo.attributes.tangent;
  assert.ok(pos && pos.count > 0, `${label}: missing position`);
  assert.ok(nrm && nrm.count === pos.count, `${label}: missing normal`);
  assert.ok(uv && uv.count === pos.count, `${label}: missing uv`);
  assert.ok(tan && tan.count === pos.count, `${label}: missing tangent`);

  for (let i = 0; i < pos.count; i++) {
    assert.ok(
      Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)),
      `${label}: non-finite position at ${i}`,
    );
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    const nz = nrm.getZ(i);
    assert.ok(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz), `${label}: non-finite normal at ${i}`);
    const nLen = Math.hypot(nx, ny, nz);
    assert.ok(nLen > 0.96 && nLen < 1.04, `${label}: non-unit normal (${nLen}) at ${i}`);

    const u = uv.getX(i);
    const v = uv.getY(i);
    assert.ok(Number.isFinite(u) && Number.isFinite(v), `${label}: non-finite uv at ${i}`);
    assert.ok(v >= -1e-6 && v <= 1 + 1e-6, `${label}: uv.v out of [0,1] (${v}) at ${i}`);

    const tx = tan.getX(i);
    const ty = tan.getY(i);
    const tz = tan.getZ(i);
    const tw = tan.getW(i);
    assert.ok(
      Number.isFinite(tx) && Number.isFinite(ty) && Number.isFinite(tz) && Number.isFinite(tw),
      `${label}: non-finite tangent at ${i}`,
    );
    const tLen = Math.hypot(tx, ty, tz);
    assert.ok(tLen > 0.96 && tLen < 1.04, `${label}: non-unit tangent (${tLen}) at ${i}`);
    assert.ok(Math.abs(tw) === 1, `${label}: unexpected tangent w (${tw}) at ${i}`);
  }
}

function nearestVertexByVNorm(
  geo: THREE.BufferGeometry,
  targetVNorm: number,
): {
  s: number;
  r: number;
  v: number;
  vNorm: number;
} {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const s = -pos.getY(i);
    const vNorm = (s - SHAFT_START) / SHAFT_SPAN;
    const d = Math.abs(vNorm - targetVNorm);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  const s = -pos.getY(bestIdx);
  return {
    s,
    r: Math.hypot(pos.getX(bestIdx), pos.getZ(bestIdx)),
    v: uv.getY(bestIdx),
    vNorm: (s - SHAFT_START) / SHAFT_SPAN,
  };
}

function withFakeCanvas<T>(fn: () => T): T {
  const prevDoc = globalThis.document;
  const fakeDoc = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      let w = 0;
      let h = 0;
      return {
        get width() {
          return w;
        },
        set width(val: number) {
          w = val;
        },
        get height() {
          return h;
        },
        set height(val: number) {
          h = val;
        },
        getContext(kind: string) {
          if (kind !== '2d') return null;
          return {
            createImageData(iw: number, ih: number) {
              return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
            },
            putImageData() {},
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

test('buildCueGeometries validates finite attributes, radial scaling, physical UV alignment, and profile steps', () => {
  const maxRadii: number[] = [];

  for (const radialScale of [1, 2.2]) {
    const { shaftGeo, ferruleGeo, tipGeo, domeGeo } = buildCueGeometries(radialScale);
    try {
      assertFiniteGeometry(shaftGeo, `shaft@${radialScale}`);
      assertFiniteGeometry(ferruleGeo, `ferrule@${radialScale}`);
      assertFiniteGeometry(tipGeo, `tip@${radialScale}`);
      assertFiniteGeometry(domeGeo, `dome@${radialScale}`);

      shaftGeo.computeBoundingBox();
      ferruleGeo.computeBoundingBox();
      tipGeo.computeBoundingBox();
      domeGeo.computeBoundingBox();

      assert.ok(shaftGeo.boundingBox);
      assert.ok(ferruleGeo.boundingBox);
      assert.ok(tipGeo.boundingBox);
      assert.ok(domeGeo.boundingBox);

      assert.ok(Math.abs(shaftGeo.boundingBox.min.y - -CUE_LENGTH) < 1e-6);
      assert.ok(Math.abs(shaftGeo.boundingBox.max.y - -SHAFT_START) < 1e-6);
      assert.ok(Math.abs(ferruleGeo.boundingBox.min.y - -SHAFT_START) < 1e-6);
      assert.ok(Math.abs(ferruleGeo.boundingBox.max.y - -TIP_LEN) < 1e-6);
      assert.ok(Math.abs(tipGeo.boundingBox.min.y - -TIP_LEN) < 1e-6);
      assert.ok(Math.abs(tipGeo.boundingBox.max.y - -TIP_CROWN_S) < 1e-6);
      assert.ok(Math.abs(domeGeo.boundingBox.min.y - -TIP_CROWN_S) < 1e-6);
      assert.ok(Math.abs(domeGeo.boundingBox.max.y - 0) < 1e-6);

      maxRadii.push(Math.max(Math.abs(shaftGeo.boundingBox.max.x), Math.abs(shaftGeo.boundingBox.max.z)));

      const shaftPos = shaftGeo.attributes.position;
      const shaftUv = shaftGeo.attributes.uv;
      for (let i = 0; i < shaftPos.count; i++) {
        const s = -shaftPos.getY(i);
        const expectedV = 1 - Math.min(1, Math.max(0, (s - SHAFT_START) / SHAFT_SPAN));
        assert.ok(
          Math.abs(shaftUv.getY(i) - expectedV) < 1e-5,
          `shaft@${radialScale} v mismatch at vertex ${i}: got ${shaftUv.getY(i)}, expected ${expectedV}`,
        );
      }

      const bumper = nearestVertexByVNorm(shaftGeo, 0.974);
      assert.ok(Math.abs(bumper.vNorm - 0.974) < 0.002, `bumper vNorm too far: ${bumper.vNorm}`);
      assert.ok(Math.abs(bumper.v - (1 - bumper.vNorm)) < 1e-5);
      const buttBaseR = radiusAt(bumper.s) * radialScale;
      assert.ok(
        bumper.r < buttBaseR * 0.96,
        `bumper groove radius ${bumper.r} must be recessed below butt baseline ${buttBaseR}`,
      );

      const collar = nearestVertexByVNorm(shaftGeo, 0.495);
      assert.ok(
        Math.abs(collar.vNorm - 0.495) < 1e-5,
        `expected vertex at joint collar vNorm=0.495, got ${collar.vNorm}`,
      );
      assert.ok(Math.abs(collar.v - (1 - 0.495)) < 1e-5);
      const collarBaseR = radiusAt(collar.s) * radialScale;
      assert.ok(
        collar.r > collarBaseR * 1.01,
        `joint collar radius ${collar.r} must sit proud of interpolated baseline ${collarBaseR}`,
      );

      const shoulder = nearestVertexByVNorm(shaftGeo, 0);
      assert.ok(Math.abs(shoulder.vNorm) < 1e-6);
      assert.ok(Math.abs(shoulder.v - 1) < 1e-5);
      assert.ok(shoulder.r < radiusAt(SHAFT_START) * radialScale);

      const checkLinearV = (geo: THREE.BufferGeometry, sBottom: number, sTop: number, name: string): void => {
        const pos = geo.attributes.position;
        const uv = geo.attributes.uv;
        const span = sBottom - sTop;
        for (let i = 0; i < pos.count; i++) {
          const s = -pos.getY(i);
          const expected = Math.min(1, Math.max(0, (sBottom - s) / span));
          assert.ok(
            Math.abs(uv.getY(i) - expected) < 1e-5,
            `${name}@${radialScale} v mismatch at ${i}: got ${uv.getY(i)}, expected ${expected}`,
          );
        }
      };

      checkLinearV(ferruleGeo, SHAFT_START, TIP_LEN, 'ferrule');
      checkLinearV(tipGeo, TIP_LEN, TIP_CROWN_S, 'tip');
      checkLinearV(domeGeo, TIP_CROWN_S, 0, 'dome');
    } finally {
      shaftGeo.dispose();
      ferruleGeo.dispose();
      tipGeo.dispose();
      domeGeo.dispose();
    }
  }

  assert.ok(
    Math.abs(maxRadii[1] / maxRadii[0] - 2.2) < 1e-4,
    `radialScale 2.2 ratio mismatch: ${maxRadii[1] / maxRadii[0]}`,
  );
});

test('applyCueShaderPatch produces deterministic cache keys and shader injections for all mode combinations', () => {
  const cases = [
    { attenuateRoomIbl: false, fiberSheen: 0, key: 'cue_0_0', wantIbl: false, wantFiber: false },
    {
      attenuateRoomIbl: false,
      fiberSheen: 0.28,
      fiberSheenColor: 0xf4d898,
      key: 'cue_0_1',
      wantIbl: false,
      wantFiber: true,
    },
    { attenuateRoomIbl: true, fiberSheen: 0, key: 'cue_1_0', wantIbl: true, wantFiber: false },
    {
      attenuateRoomIbl: true,
      fiberSheen: 0.22,
      fiberSheenColor: 0xe6c896,
      key: 'cue_1_1',
      wantIbl: true,
      wantFiber: true,
    },
  ] as const;

  for (const c of cases) {
    const mat = applyCueShaderPatch(new THREE.MeshPhysicalMaterial(), {
      attenuateRoomIbl: c.attenuateRoomIbl,
      fiberSheen: c.fiberSheen,
      fiberSheenColor: 'fiberSheenColor' in c ? c.fiberSheenColor : undefined,
    });
    assert.equal(mat.customProgramCacheKey(), c.key);

    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);

    assert.equal('uAmbient' in shader.uniforms, c.wantIbl);
    assert.equal(shader.fragmentShader.includes('iblIrradiance *= uAmbient;'), c.wantIbl);
    assert.equal(shader.fragmentShader.includes('outgoingLight = min(outgoingLight, vec3(12.0));'), c.wantIbl);

    assert.equal('uFiberSheen' in shader.uniforms, c.wantFiber);
    assert.equal('uFiberSheenColor' in shader.uniforms, c.wantFiber);
    assert.equal(shader.vertexShader.includes('varying vec3 vCueAxisV;'), c.wantFiber);
    assert.equal(
      shader.vertexShader.includes('vCueAxisV = normalize((modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);'),
      c.wantFiber,
    );
    assert.equal(
      shader.fragmentShader.includes('reflectedLight.directSpecular += litEnergy * uFiberSheenColor'),
      c.wantFiber,
    );
    if (c.wantFiber) {
      assert.equal(shader.uniforms.uFiberSheen.value, c.fiberSheen);
      assert.ok(shader.uniforms.uFiberSheenColor.value instanceof THREE.Color);
    }

    mat.dispose();
  }
});

test('disposeMaterials and CueView never dispose shared cached cue textures', () => {
  withFakeCanvas(() => {
    disposeCueSurfaceMapCache();
    const maps = acquireCueSurfaceMaps('classic', 0.5, true);
    const sharedTextures: THREE.Texture[] = [
      maps.shaftAlbedo,
      maps.shaftOrm,
      maps.shaftNormal,
      maps.shaftClearcoat!,
      maps.shaftClearcoatNormal!,
      maps.shaftAnisotropy!,
      maps.ferruleAlbedo,
      maps.ferruleOrm,
      maps.ferruleNormal,
      maps.tipAlbedo,
      maps.tipOrm,
      maps.tipNormal,
      maps.chalkDomeAlbedo,
      maps.chalkDomeOrm,
      maps.chalkDomeNormal,
    ];

    let sharedDisposeCalls = 0;
    for (const tex of sharedTextures) {
      assert.equal(isSharedCueTexture(tex), true);
      const origDispose = tex.dispose.bind(tex);
      tex.dispose = () => {
        sharedDisposeCalls++;
        origDispose();
      };
    }

    const privateTex = new THREE.Texture();
    assert.equal(isSharedCueTexture(privateTex), false);
    let privateDisposeCalls = 0;
    const origPrivateDispose = privateTex.dispose.bind(privateTex);
    privateTex.dispose = () => {
      privateDisposeCalls++;
      origPrivateDispose();
    };

    const dummyMat = new THREE.MeshBasicMaterial();
    const cueWoodMat = new THREE.MeshPhysicalMaterial({
      map: maps.shaftAlbedo,
      aoMap: maps.shaftOrm,
      roughnessMap: maps.shaftOrm,
      metalnessMap: maps.shaftOrm,
      normalMap: maps.shaftNormal,
      clearcoatMap: maps.shaftClearcoat,
      clearcoatRoughnessMap: maps.shaftClearcoat,
      clearcoatNormalMap: maps.shaftClearcoatNormal,
      anisotropyMap: maps.shaftAnisotropy,
    });
    const privateMat = new THREE.MeshStandardMaterial({ map: privateTex });
    const mockMaterials: Materials = {
      bed: privateMat,
      cushion: dummyMat,
      rail: dummyMat,
      body: dummyMat,
      joyGold: dummyMat,
      joyBadge: dummyMat,
      brass: dummyMat,
      leather: dummyMat,
      pocket: dummyMat,
      carpet: dummyMat,
      wallpaper: dummyMat,
      panel: dummyMat,
      plaster: dummyMat,
      darkMetal: dummyMat,
      glow: dummyMat,
      shade: dummyMat,
      upholstery: dummyMat,
      cueWood: cueWoodMat,
      cueTip: dummyMat,
      chalk: dummyMat,
    };

    disposeMaterials(mockMaterials);
    assert.equal(privateDisposeCalls, 1, 'private non-shared textures must be disposed');
    assert.equal(sharedDisposeCalls, 0, 'shared cached cue textures must never be disposed by disposeMaterials');

    const roomCue = new CueView('physical', 0.5, 'classic', 'room', 1);
    const roomEnvMats = roomCue.getEnvMaterials();
    assert.equal(roomEnvMats.length, 4, 'physical CueView should expose all 4 MeshStandardMaterials for envMap');
    assert.equal(roomEnvMats[0].customProgramCacheKey(), 'cue_1_1');
    assert.equal(roomEnvMats[1].customProgramCacheKey(), 'cue_1_0');
    assert.equal(roomEnvMats[2].customProgramCacheKey(), 'cue_1_0');
    assert.equal(roomEnvMats[3].customProgramCacheKey(), 'cue_1_0');

    const studioCue = new CueView('physical', 0.5, 'ivory', 'studio', 2.2);
    const studioEnvMats = studioCue.getEnvMaterials();
    assert.equal(studioEnvMats.length, 4);
    assert.equal(studioEnvMats[0].customProgramCacheKey(), 'cue_0_1');
    assert.equal(studioEnvMats[1].customProgramCacheKey(), 'cue_0_0');
    const ivoryFerrule = studioEnvMats[1] as THREE.MeshPhysicalMaterial;
    assert.ok(
      ivoryFerrule.sheen > 0 && ivoryFerrule.clearcoat > 0,
      'ivory ferrule should use dielectric sheen + clearcoat',
    );

    roomCue.setStyle('carbon');
    roomCue.applyQuality('standard', 0.5);
    assert.equal(roomCue.getEnvMaterials().length, 4);
    roomCue.applyQuality('fast', 0.5);
    assert.equal(roomCue.getEnvMaterials().length, 0);

    roomCue.dispose();
    studioCue.dispose();
    assert.equal(sharedDisposeCalls, 0, 'CueView rebuild/dispose must never dispose shared cached cue textures');

    disposeCueSurfaceMapCache();
    assert.equal(sharedDisposeCalls, sharedTextures.length, 'disposeCueSurfaceMapCache should dispose cached textures');
  });
});

test('CueView tipHealth and chalkLevel drive diegetic dome/tip geometry and glazed leather materials across all tiers', () => {
  for (const tier of ['fast', 'standard', 'physical'] as const) {
    const cue = new CueView(tier, 1, 'classic', 'room', 1);
    const tipMesh = cue.group.children[2] as THREE.Mesh;
    const domeMesh = cue.group.children[3] as THREE.Mesh;
    const [, , tipMat, domeMat] = cue.getMaterials();

    cue.setChalkLevel(0);
    cue.setTipHealth(1);
    assert.equal(cue.getTipHealth(), 1);
    assert.equal(domeMesh.scale.y, 1);
    assert.equal(tipMesh.scale.x, 1);
    const freshRoughness = domeMat instanceof THREE.MeshStandardMaterial ? domeMat.roughness : null;
    const freshTipRoughness = tipMat instanceof THREE.MeshStandardMaterial ? tipMat.roughness : null;
    const freshDomeLuma =
      domeMat instanceof THREE.MeshStandardMaterial || domeMat instanceof THREE.MeshLambertMaterial
        ? domeMat.color.r + domeMat.color.g + domeMat.color.b
        : 0;

    cue.setTipHealth(0);
    assert.equal(cue.getTipHealth(), 0);
    assert.ok(domeMesh.scale.y < 0.5, `${tier}: worn dome must flatten, got ${domeMesh.scale.y}`);
    assert.ok(tipMesh.scale.x > 1.1, `${tier}: worn tip must mushroom radially, got ${tipMesh.scale.x}`);

    const tipTopY = -TIP_LEN + (TIP_LEN - TIP_CROWN_S) * tipMesh.scale.y;
    const domeBaseY = domeMesh.position.y + -TIP_CROWN_S * domeMesh.scale.y;
    assert.ok(Math.abs(domeBaseY - tipTopY) < 1e-6, `${tier}: dome base must stay flush on tip top`);

    if (domeMat instanceof THREE.MeshStandardMaterial && freshRoughness !== null) {
      assert.ok(domeMat.roughness < freshRoughness - 0.3, `${tier}: worn dry dome must glaze`);
    }
    if (tipMat instanceof THREE.MeshStandardMaterial && freshTipRoughness !== null) {
      assert.ok(tipMat.roughness < freshTipRoughness - 0.3, `${tier}: worn tip leather must burnish`);
    }
    if (domeMat instanceof THREE.MeshStandardMaterial || domeMat instanceof THREE.MeshLambertMaterial) {
      const wornDomeLuma = domeMat.color.r + domeMat.color.g + domeMat.color.b;
      assert.ok(wornDomeLuma < freshDomeLuma, `${tier}: worn bare tip must darken`);
    }

    cue.dispose();
  }
});

test('CueView addressCarryViewmodel and addressBlendedCarryToTable frame tip in front of camera and blend smoothly', () => {
  const cue = new CueView('standard', 1, 'classic', 'room', 1);
  const camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.02, 40);
  camera.position.set(-2.2, 0.84, 0);
  camera.lookAt(0, 0.026, 0);
  camera.updateMatrixWorld();

  const sway = { idleClock: 0.4, walkPhase: 1.1, walkSpeed: 1.2, pitch: -0.34 };
  const carry = cue.addressCarryViewmodel(camera, sway);
  assert.equal(cue.group.visible, true);

  const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  const toTip = new THREE.Vector3().subVectors(carry.tipWorld, camera.position);
  assert.ok(toTip.dot(camForward) > 0.2 && toTip.dot(camForward) < 0.6, 'carry tip must sit in near foreground');
  assert.ok(carry.axisWorld.dot(camForward) < -0.2, 'carry tip crown must angle toward the camera');

  const ndc = carry.tipWorld.clone().project(camera);
  assert.ok(
    Math.abs(ndc.x) < 0.9 && Math.abs(ndc.y) < 0.9,
    `carry tip must stay inside viewport NDC: (${ndc.x}, ${ndc.y})`,
  );

  const tablePose = { x: -0.5, z: 0, dx: 1, dz: 0, el: 0.04, oa: 0, ob: 0, pull: 0.02 };
  cue.address(tablePose);
  const tableTip = cue.group.position.clone();

  cue.addressBlendedCarryToTable(camera, sway, tablePose, 0);
  assert.ok(cue.group.position.distanceTo(carry.tipWorld) < 1e-5);

  cue.addressBlendedCarryToTable(camera, sway, tablePose, 0.5);
  const midDistToCarry = cue.group.position.distanceTo(carry.tipWorld);
  const midDistToTable = cue.group.position.distanceTo(tableTip);
  assert.ok(
    midDistToCarry > 0.1 && midDistToTable > 0.1,
    'midpoint blend must lie strictly between carry and table pose',
  );

  cue.addressBlendedCarryToTable(camera, sway, tablePose, 1);
  assert.ok(cue.group.position.distanceTo(tableTip) < 1e-5);

  cue.dispose();
});
