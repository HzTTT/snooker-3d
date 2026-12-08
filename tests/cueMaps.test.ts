import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

import { CUE_BUTT_R, CUE_LENGTH } from '../shared/cue.ts';
import { CUE_STYLES, getCueStyle } from '../shared/progression.ts';
import type { CueStyleId } from '../shared/progression.ts';
import {
  acquireCueSurfaceMaps,
  disposeCueSurfaceMapCache,
  generateCueFerruleBuffers,
  generateCueShaftBuffers,
  generateCueTipBuffers,
} from '../src/render/cueMaps.ts';
import type { CueMapScale } from '../src/render/cueMaps.ts';
import {
  CuePreviewBaker,
  PREVIEW_CAMERA_POS,
  PREVIEW_RADIAL_SCALE,
  acesFilmicTonemapAndSrgb,
  computeCuePreviewFrustum,
  computeCuePreviewRollAngle,
  flipRgbaRowsVertically,
  resolveCuePreviewConfig,
} from '../src/render/cuePreview.ts';

const ALL_STYLES: readonly CueStyleId[] = CUE_STYLES.map((s) => s.id);
const SCALES: readonly CueMapScale[] = [0.5, 1];

function rowMeanChannel(buf: Uint8ClampedArray, w: number, y: number, channel: number): number {
  let sum = 0;
  const base = y * w * 4 + channel;
  for (let x = 0; x < w; x++) sum += buf[base + x * 4];
  return sum / w;
}

function rowMinChannel(buf: Uint8ClampedArray, w: number, y: number, channel: number): number {
  let min = 255;
  const base = y * w * 4 + channel;
  for (let x = 0; x < w; x++) {
    const v = buf[base + x * 4];
    if (v < min) min = v;
  }
  return min;
}

function normalRmsDeviation(buf: Uint8ClampedArray, w: number, y0: number, y1: number): number {
  let sumSq = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const off = row + x * 4;
      const nx = (buf[off] - 128) / 127.5;
      const ny = (buf[off + 1] - 128) / 127.5;
      sumSq += nx * nx + ny * ny;
      count++;
    }
  }
  return Math.sqrt(sumSq / Math.max(1, count));
}

function assertAllAlpha255(buf: Uint8ClampedArray, label: string): void {
  for (let i = 3; i < buf.length; i += 4) {
    if (buf[i] !== 255) {
      assert.fail(`${label}: expected alpha 255 at byte ${i}, got ${buf[i]}`);
    }
  }
}

function assertValidUnitNormals(buf: Uint8ClampedArray, label: string): void {
  for (let i = 0; i < buf.length; i += 4) {
    const nx = (buf[i] / 255) * 2 - 1;
    const ny = (buf[i + 1] / 255) * 2 - 1;
    const nz = (buf[i + 2] / 255) * 2 - 1;
    if (buf[i + 2] <= 128) {
      assert.fail(`${label}: normal z must be > 128 at pixel ${i / 4}, got ${buf[i + 2]}`);
    }
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 0.96 && len < 1.04)) {
      assert.fail(`${label}: non-unit normal length ${len} at pixel ${i / 4}`);
    }
    if (buf[i + 3] !== 255) {
      assert.fail(`${label}: normal alpha must be 255 at pixel ${i / 4}`);
    }
  }
}

function assertValidAnisotropy(buf: Uint8ClampedArray, label: string): void {
  for (let i = 0; i < buf.length; i += 4) {
    const ar = buf[i];
    const ag = buf[i + 1];
    if (ar === 128 && ag === 128) {
      assert.fail(`${label}: forbidden (128,128) anisotropy at pixel ${i / 4}`);
    }
    const ax = (ar / 255) * 2 - 1;
    const ay = (ag / 255) * 2 - 1;
    const len = Math.hypot(ax, ay);
    if (!(len > 0.94 && len < 1.06)) {
      assert.fail(`${label}: anisotropy RG must be unit vector, len=${len} at pixel ${i / 4}`);
    }
  }
}

test('CueVisualSpec obeys dielectric-conductor calibration and serializable declarative schema', () => {
  assert.equal(CUE_STYLES.length, 6);

  for (const style of CUE_STYLES) {
    const v = style.visual;
    const roundTrip = JSON.parse(JSON.stringify(v));
    assert.deepEqual(roundTrip, v, `${style.id}: visual spec must stay pure JSON data`);
    assert.deepEqual(
      Object.keys(v).sort(),
      [
        'buttBase',
        'buttFinish',
        'buttGrain',
        'chalkColor',
        'chalkDust',
        'ferruleColor',
        'ferruleMetalness',
        'ferruleRoughness',
        'ferruleSheen',
        'gripRange',
        'inlayMetal',
        'pattern',
        'shaftBase',
        'shaftFinish',
        'shaftGrain',
        'veneer',
      ],
      `${style.id}: CueVisualSpec should contain only calibrated physical visual fields`,
    );

    assert.ok(Math.max(...v.buttBase) >= 32, `${style.id}: buttBase peak sRGB < 32`);
    assert.ok(Math.max(...v.shaftBase) >= 32, `${style.id}: shaftBase peak sRGB < 32`);
    assert.ok(Math.max(...v.buttGrain) > Math.max(...v.buttBase), `${style.id}: buttGrain should lift over buttBase`);

    if (style.id === 'ivory') {
      assert.equal(v.ferruleMetalness, 0, 'ivory ferrule must be strictly dielectric');
      assert.ok(v.ferruleSheen > 0, 'ivory ferrule must carry subtle warm sheen');
    } else {
      assert.ok(v.ferruleMetalness >= 0.85, `${style.id}: metallic ferrule metalness must be >= 0.85`);
      assert.equal(v.ferruleSheen, 0, `${style.id}: metallic ferrule sheen should be 0`);
    }

    assert.ok(v.chalkDust >= 0.28 && v.chalkDust <= 0.42, `${style.id}: chalkDust out of range`);
    assert.ok(v.shaftFinish.roughness >= 0.3 && v.shaftFinish.roughness <= 0.44);
    assert.ok(v.buttFinish.roughness >= 0.12 && v.buttFinish.roughness <= 0.24);
    assert.ok(v.inlayMetal.metalness >= 0.9);
    assert.ok(v.inlayMetal.roughness >= 0.15 && v.inlayMetal.roughness <= 0.28);

    if (style.id === 'carbon') {
      assert.deepEqual(v.gripRange, [0.58, 0.85]);
    } else {
      assert.equal(v.gripRange, null);
    }
  }
});

test('generateCueShaftBuffers satisfies dimensions, alpha, ORM, clearcoat, normal, and anisotropy invariants', () => {
  for (const scale of SCALES) {
    const expectedW = scale === 1 ? 512 : 256;
    const expectedH = scale === 1 ? 1024 : 512;
    const expectedLen = expectedW * expectedH * 4;

    for (const styleId of ALL_STYLES) {
      const maps = generateCueShaftBuffers(styleId, scale, true);
      assert.equal(maps.width, expectedW);
      assert.equal(maps.height, expectedH);
      assert.equal(maps.albedo.length, expectedLen);
      assert.equal(maps.orm.length, expectedLen);
      assert.equal(maps.normal.length, expectedLen);
      const clearcoat = maps.clearcoat;
      const clearcoatNormal = maps.clearcoatNormal;
      const anisotropy = maps.anisotropy;
      assert.ok(clearcoat && clearcoat.length === expectedLen);
      assert.ok(clearcoatNormal && clearcoatNormal.length === expectedLen);
      assert.ok(anisotropy && anisotropy.length === expectedLen);

      assertAllAlpha255(maps.albedo, `${styleId}@${scale} albedo`);
      assertAllAlpha255(maps.orm, `${styleId}@${scale} orm`);
      assertAllAlpha255(clearcoat, `${styleId}@${scale} clearcoat`);
      assertAllAlpha255(anisotropy, `${styleId}@${scale} anisotropy`);
      assertValidUnitNormals(maps.normal, `${styleId}@${scale} normal`);
      assertValidUnitNormals(clearcoatNormal, `${styleId}@${scale} clearcoatNormal`);

      const yJoint = Math.round(0.495 * expectedH);
      const jointMetal = rowMeanChannel(maps.orm, expectedW, yJoint, 2);
      const jointCc = rowMeanChannel(clearcoat, expectedW, yJoint, 0);
      const jointAnisoX = rowMeanChannel(anisotropy, expectedW, yJoint, 0);
      const jointAnisoY = rowMeanChannel(anisotropy, expectedW, yJoint, 1);
      const jointAnisoB = rowMeanChannel(anisotropy, expectedW, yJoint, 2);
      assert.ok(jointMetal >= 240, `${styleId}@${scale}: joint collar metalness ${jointMetal} < 240`);
      assert.equal(jointCc, 0, `${styleId}@${scale}: bare metal joint collar must have clearcoat 0`);
      assert.ok(
        jointAnisoX >= 250 && Math.abs(jointAnisoY - 128) <= 2,
        `${styleId}@${scale}: collar anisotropy should be circumferential`,
      );
      assert.ok(jointAnisoB >= 180, `${styleId}@${scale}: collar anisotropy magnitude ${jointAnisoB} < 180`);

      const yShaft = Math.round(0.25 * expectedH);
      const yButt = Math.round((styleId === 'carbon' ? 0.92 : 0.78) * expectedH);
      const yBumper = Math.round(0.986 * expectedH);
      assert.equal(rowMeanChannel(maps.orm, expectedW, yShaft, 2), 0, `${styleId}@${scale}: shaft must be dielectric`);
      assert.equal(rowMeanChannel(maps.orm, expectedW, yButt, 2), 0, `${styleId}@${scale}: butt must be dielectric`);
      assert.equal(
        rowMeanChannel(maps.orm, expectedW, yBumper, 2),
        0,
        `${styleId}@${scale}: rubber bumper must be dielectric`,
      );

      const buttRough = rowMeanChannel(maps.orm, expectedW, yButt, 1);
      const bumperRough = rowMeanChannel(maps.orm, expectedW, yBumper, 1);
      assert.ok(
        bumperRough > buttRough + 100,
        `${styleId}@${scale}: bumper rough ${bumperRough} should exceed butt ${buttRough}`,
      );
      assert.equal(
        rowMeanChannel(clearcoat, expectedW, yBumper, 0),
        0,
        `${styleId}@${scale}: rubber bumper clearcoat must be 0`,
      );
      assert.equal(
        rowMeanChannel(anisotropy, expectedW, yBumper, 2),
        0,
        `${styleId}@${scale}: rubber bumper anisotropy B must be 0`,
      );

      if (styleId === 'carbon') {
        const yGrip = Math.round(0.71 * expectedH);
        const gripRough = rowMeanChannel(maps.orm, expectedW, yGrip, 1);
        assert.equal(rowMeanChannel(maps.orm, expectedW, yGrip, 2), 0, 'carbon grip must be dielectric');
        assert.equal(rowMeanChannel(clearcoat, expectedW, yGrip, 0), 0, 'carbon grip clearcoat must be 0');
        assert.equal(rowMeanChannel(anisotropy, expectedW, yGrip, 2), 0, 'carbon grip anisotropy B must be 0');
        assert.ok(gripRough > buttRough + 100, `carbon grip rough ${gripRough} must exceed butt ${buttRough}`);
      } else {
        const buttCc = rowMeanChannel(clearcoat, expectedW, yButt, 0);
        const shaftCc = rowMeanChannel(clearcoat, expectedW, yShaft, 0);
        assert.ok(buttCc >= 220, `${styleId}@${scale}: lacquered butt clearcoat ${buttCc} should be >= 220`);
        assert.ok(
          shaftCc >= 20 && shaftCc <= 70,
          `${styleId}@${scale}: satin shaft clearcoat ${shaftCc} out of satin range`,
        );
      }

      const yJointSeam = Math.round((styleId === 'carbon' ? 0.488 : 0.49) * expectedH);
      const yBumperSeam = Math.round(0.974 * expectedH);
      assert.ok(
        rowMinChannel(maps.orm, expectedW, yJointSeam, 0) < 220,
        `${styleId}@${scale}: joint seam AO should darken`,
      );
      assert.ok(
        rowMinChannel(maps.orm, expectedW, yBumperSeam, 0) < 220,
        `${styleId}@${scale}: bumper seam AO should darken`,
      );

      const yRegionStart = Math.round((styleId === 'carbon' ? 0.1 : 0.74) * expectedH);
      const yRegionEnd = Math.round((styleId === 'carbon' ? 0.4 : 0.82) * expectedH);
      const baseRms = normalRmsDeviation(maps.normal, expectedW, yRegionStart, yRegionEnd);
      const coatRms = normalRmsDeviation(clearcoatNormal, expectedW, yRegionStart, yRegionEnd);
      assert.ok(baseRms > 0.015, `${styleId}@${scale}: base normal should have relief, got ${baseRms}`);
      assert.ok(
        coatRms < baseRms * 0.15,
        `${styleId}@${scale}: clearcoatNormal (${coatRms}) must be smoother than normal (${baseRms})`,
      );

      const bumperCoatRms = normalRmsDeviation(
        clearcoatNormal,
        expectedW,
        Math.max(0, yBumperSeam - 3),
        Math.min(expectedH, yBumperSeam + 4),
      );
      assert.ok(bumperCoatRms > 0.01, `${styleId}@${scale}: clearcoatNormal should bevel at bumper seam`);

      assertValidAnisotropy(anisotropy, `${styleId}@${scale}`);
    }
  }

  const std = generateCueShaftBuffers('classic', 0.5, false);
  assert.equal(std.clearcoat, null);
  assert.equal(std.clearcoatNormal, null);
  assert.equal(std.anisotropy, null);
});

test('carbon 2x2 twill encodes strictly orthogonal warp and weft fiber tows with strong anisotropy', () => {
  const maps = generateCueShaftBuffers('carbon', 1, true);
  assert.ok(maps.anisotropy);
  const w = maps.width;
  const h = maps.height;

  let warpCount = 0;
  let weftCount = 0;
  for (let y = Math.round(0.08 * h); y < Math.round(0.42 * h); y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const off = row + x * 4;
      const r = maps.anisotropy[off];
      const g = maps.anisotropy[off + 1];
      const b = maps.anisotropy[off + 2];
      if (Math.abs(r - 128) <= 2 && g >= 253 && b >= 180) warpCount++;
      if (r >= 253 && Math.abs(g - 128) <= 2 && b >= 180) weftCount++;
    }
  }
  const regionPixels = (Math.round(0.42 * h) - Math.round(0.08 * h)) * w;
  assert.ok(warpCount > regionPixels * 0.25, `expected substantial warp tows, got ${warpCount}/${regionPixels}`);
  assert.ok(weftCount > regionPixels * 0.25, `expected substantial weft tows, got ${weftCount}/${regionPixels}`);
});

test('ash4 volumetric wood grain varies along both u and v with distinct ring and pore contrast', () => {
  const maps = generateCueShaftBuffers('classic', 1, true);
  const w = maps.width;
  const h = maps.height;

  const yMid = Math.round(0.25 * h);
  let minU = 255;
  let maxU = 0;
  let minAo = 255;
  for (let x = 0; x < w; x++) {
    const off = (yMid * w + x) * 4;
    const lum = maps.albedo[off];
    if (lum < minU) minU = lum;
    if (lum > maxU) maxU = lum;
    if (maps.orm[off] < minAo) minAo = maps.orm[off];
  }
  assert.ok(maxU - minU >= 24, `expected ring/pore contrast around u, got range ${maxU - minU}`);
  assert.ok(minAo < 230, `expected open earlywood pore AO dip, got min AO ${minAo}`);

  let minV = 255;
  let maxV = 0;
  for (let y = Math.round(0.06 * h); y < Math.round(0.45 * h); y++) {
    const lum = maps.albedo[y * w * 4];
    if (lum < minV) minV = lum;
    if (lum > maxV) maxV = lum;
  }
  assert.ok(maxV - minV >= 24, `expected chevron arrow grain contrast along v, got range ${maxV - minV}`);
});

test('analytical SDF anti-aliasing produces smooth intermediate blended pixels across splice veneer boundaries', () => {
  const maps = generateCueShaftBuffers('classic', 1, true);
  const w = maps.width;
  const h = maps.height;

  const xFlank = Math.round(0.0625 * w);
  const yStart = Math.round(0.58 * h);
  const yEnd = Math.round(0.64 * h);

  let veneerPeak = -999;
  let intermediateCount = 0;
  const chromas: number[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    const off = (y * w + xFlank) * 4;
    const r = maps.albedo[off];
    const g = maps.albedo[off + 1];
    const b = maps.albedo[off + 2];
    const redDominance = r - g;
    chromas.push(redDominance);
    if (redDominance > veneerPeak) veneerPeak = redDominance;
    assert.ok(Math.max(r, g, b) >= 16);
  }
  assert.ok(veneerPeak > 90, `expected crimson veneer peak > 90, got ${veneerPeak}`);

  for (const c of chromas) {
    if (c > 48 && c < veneerPeak - 15) intermediateCount++;
  }
  assert.ok(
    intermediateCount >= 2,
    `expected smooth anti-aliased intermediate pixels at splice boundary, found ${intermediateCount}`,
  );
});

test('ferrule and tip buffers generate chalk dusting, dielectric vs metal ferrules, laminated bands, and deterministic output', () => {
  for (const styleId of ALL_STYLES) {
    const visual = getCueStyle(styleId).visual;
    const ferrule = generateCueFerruleBuffers(styleId);
    const tip = generateCueTipBuffers(styleId);

    assert.equal(ferrule.width, 128);
    assert.equal(ferrule.height, 64);
    assert.equal(ferrule.albedo.length, 128 * 64 * 4);
    assert.equal(ferrule.orm.length, 128 * 64 * 4);
    assert.equal(ferrule.normal.length, 128 * 64 * 4);
    assertAllAlpha255(ferrule.albedo, `${styleId} ferrule albedo`);
    assertAllAlpha255(ferrule.orm, `${styleId} ferrule orm`);
    assertValidUnitNormals(ferrule.normal, `${styleId} ferrule normal`);

    const frontRough = rowMeanChannel(ferrule.orm, ferrule.width, 1, 1);
    const cleanRough = rowMeanChannel(ferrule.orm, ferrule.width, 48, 1);
    assert.ok(
      frontRough > cleanRough + 45,
      `${styleId}: ferrule tip-edge chalk dusting roughness (${frontRough}) must exceed clean body (${cleanRough})`,
    );

    const frontR = rowMeanChannel(ferrule.albedo, ferrule.width, 1, 0);
    const frontB = rowMeanChannel(ferrule.albedo, ferrule.width, 1, 2);
    const cleanR = rowMeanChannel(ferrule.albedo, ferrule.width, 48, 0);
    const cleanB = rowMeanChannel(ferrule.albedo, ferrule.width, 48, 2);
    const colorShift = Math.hypot(frontR - cleanR, frontB - cleanB);
    assert.ok(colorShift > 18, `${styleId}: ferrule chalk dusting should visibly tint tip edge (shift=${colorShift})`);

    const cleanMetal = rowMeanChannel(ferrule.orm, ferrule.width, 48, 2);
    if (styleId === 'ivory') {
      assert.equal(cleanMetal, 0, 'ivory ferrule must have 0 metalness everywhere');
      assert.equal(rowMeanChannel(ferrule.orm, ferrule.width, 1, 2), 0);
    } else {
      assert.ok(
        cleanMetal >= Math.round(visual.ferruleMetalness * 255) - 2,
        `${styleId}: metallic ferrule body metalness`,
      );
    }

    assert.equal(tip.width, 128);
    assert.equal(tip.height, 64);
    assert.equal(tip.domeWidth, 128);
    assert.equal(tip.domeHeight, 128);
    assertAllAlpha255(tip.albedo, `${styleId} tip albedo`);
    assertAllAlpha255(tip.orm, `${styleId} tip orm`);
    assertValidUnitNormals(tip.normal, `${styleId} tip normal`);
    assertAllAlpha255(tip.domeAlbedo, `${styleId} dome albedo`);
    assertAllAlpha255(tip.domeOrm, `${styleId} dome orm`);
    assertValidUnitNormals(tip.domeNormal, `${styleId} dome normal`);

    assert.equal(rowMeanChannel(tip.orm, tip.width, 36, 2), 0);
    const leatherRough = rowMeanChannel(tip.orm, tip.width, 36, 1);
    assert.ok(
      leatherRough >= 205 && leatherRough <= 245,
      `${styleId}: leather rough ${leatherRough} out of 0.80..0.96 range`,
    );

    let minBandLum = 255;
    let maxBandLum = 0;
    for (let y = 24; y < 60; y++) {
      const lum = rowMeanChannel(tip.albedo, tip.width, y, 0);
      if (lum < minBandLum) minBandLum = lum;
      if (lum > maxBandLum) maxBandLum = lum;
    }
    assert.ok(
      maxBandLum - minBandLum >= 22,
      `${styleId}: expected distinct laminated tip bands, diff=${maxBandLum - minBandLum}`,
    );

    assert.equal(rowMeanChannel(tip.domeOrm, tip.domeWidth, 32, 2), 0);
    const domeRough = rowMeanChannel(tip.domeOrm, tip.domeWidth, 32, 1);
    assert.ok(domeRough >= 230, `${styleId}: chalk dome roughness ${domeRough} should be powdery matte (>= 230)`);
    const domeChalkR = rowMeanChannel(tip.domeAlbedo, tip.domeWidth, 16, 0);
    const domeChalkB = rowMeanChannel(tip.domeAlbedo, tip.domeWidth, 16, 2);
    assert.ok(
      domeChalkB > domeChalkR,
      `${styleId}: chalk dome should show cool chalk pigment (B=${domeChalkB}, R=${domeChalkR})`,
    );
  }

  const a = generateCueShaftBuffers('imperial', 0.5, true);
  const b = generateCueShaftBuffers('imperial', 0.5, true);
  assert.deepEqual(a.albedo, b.albedo);
  assert.deepEqual(a.orm, b.orm);
  assert.deepEqual(a.normal, b.normal);
  assert.deepEqual(a.clearcoat, b.clearcoat);
  assert.deepEqual(a.clearcoatNormal, b.clearcoatNormal);
  assert.deepEqual(a.anisotropy, b.anisotropy);
});

test('acquireCueSurfaceMaps configures Three.js texture color spaces, wrapping, caching, and disposal', () => {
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
    disposeCueSurfaceMapCache();
    const mapsA = acquireCueSurfaceMaps('classic', 0.5, true);
    const mapsB = acquireCueSurfaceMaps('classic', 0.5, true);
    assert.strictEqual(mapsA, mapsB, 'same style/scale/mode should hit cache');

    const mapsStd = acquireCueSurfaceMaps('classic', 0.5, false);
    assert.notStrictEqual(mapsStd, mapsA);
    assert.equal(mapsStd.shaftClearcoat, null);
    assert.equal(mapsStd.shaftClearcoatNormal, null);
    assert.equal(mapsStd.shaftAnisotropy, null);

    for (const tex of [mapsA.shaftAlbedo, mapsA.ferruleAlbedo, mapsA.tipAlbedo, mapsA.chalkDomeAlbedo]) {
      assert.equal(tex.colorSpace, THREE.SRGBColorSpace);
      assert.equal(tex.wrapS, THREE.RepeatWrapping);
      assert.equal(tex.wrapT, THREE.ClampToEdgeWrapping);
      assert.equal(tex.anisotropy, 8);
      assert.equal(tex.generateMipmaps, true);
    }
    for (const tex of [
      mapsA.shaftOrm,
      mapsA.shaftNormal,
      mapsA.shaftClearcoat,
      mapsA.shaftClearcoatNormal,
      mapsA.shaftAnisotropy,
      mapsA.ferruleOrm,
      mapsA.ferruleNormal,
      mapsA.tipOrm,
      mapsA.tipNormal,
      mapsA.chalkDomeOrm,
      mapsA.chalkDomeNormal,
    ]) {
      assert.ok(tex);
      assert.equal(tex.colorSpace, THREE.NoColorSpace);
      assert.equal(tex.wrapS, THREE.RepeatWrapping);
      assert.equal(tex.wrapT, THREE.ClampToEdgeWrapping);
      assert.equal(tex.anisotropy, 8);
    }

    disposeCueSurfaceMapCache();
    const mapsC = acquireCueSurfaceMaps('classic', 0.5, true);
    assert.notStrictEqual(mapsC, mapsA, 'cache should clear on disposeCueSurfaceMapCache');
    disposeCueSurfaceMapCache();
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true, writable: true });
    }
  }
});

test('CuePreviewBaker pure config, frustum framing, splice/diamond roll orientation, tonemapping, and row flip', () => {
  const hi = resolveCuePreviewConfig('physical', 1);
  assert.deepEqual(hi, { width: 800, height: 112, previewTier: 'physical', previewScale: 1, envSize: 256 });

  const med = resolveCuePreviewConfig('standard', 0.5);
  assert.deepEqual(med, { width: 640, height: 90, previewTier: 'standard', previewScale: 0.5, envSize: 128 });

  const low = resolveCuePreviewConfig('fast', 0.5);
  assert.deepEqual(low, { width: 512, height: 72, previewTier: 'standard', previewScale: 0.5, envSize: 64 });

  for (const cfg of [hi, med, low]) {
    const f = computeCuePreviewFrustum(cfg.width, cfg.height);
    assert.ok(Math.abs(f.halfW - CUE_LENGTH * 0.525) < 1e-6);
    assert.equal(f.left, -f.halfW);
    assert.equal(f.right, f.halfW);
    assert.equal(f.top, f.halfH);
    assert.equal(f.bottom, -f.halfH);
    assert.ok(f.halfH > CUE_BUTT_R * PREVIEW_RADIAL_SCALE * 1.8, 'vertical frustum must leave room for drop-shadow');
  }

  const camDir = new THREE.Vector3(PREVIEW_CAMERA_POS[0], PREVIEW_CAMERA_POS[1], PREVIEW_CAMERA_POS[2]).normalize();

  const cases: readonly { pattern: 'ash4' | 'maple4' | 'rosewood4' | 'ivory6' | 'imperial6'; uPeak: number }[] = [
    { pattern: 'ash4', uPeak: 1 / 8 },
    { pattern: 'maple4', uPeak: 1 / 8 },
    { pattern: 'rosewood4', uPeak: 1 / 8 },
    { pattern: 'ivory6', uPeak: 1 / 12 },
    { pattern: 'imperial6', uPeak: 1 / 12 },
  ];

  for (const c of cases) {
    const pivot = new THREE.Group();
    pivot.rotation.z = -Math.PI / 2;
    pivot.position.set(CUE_LENGTH * 0.5, 0, 0);

    const cueGroup = new THREE.Group();
    cueGroup.rotation.y = computeCuePreviewRollAngle(c.pattern);
    pivot.add(cueGroup);
    pivot.updateMatrixWorld(true);

    const tipWorld = new THREE.Vector3(0, 0, 0).applyMatrix4(cueGroup.matrixWorld);
    const buttWorld = new THREE.Vector3(0, -CUE_LENGTH, 0).applyMatrix4(cueGroup.matrixWorld);
    assert.ok(Math.abs(tipWorld.x - CUE_LENGTH * 0.5) < 1e-6, `${c.pattern}: tip must be on right`);
    assert.ok(Math.abs(buttWorld.x + CUE_LENGTH * 0.5) < 1e-6, `${c.pattern}: butt must be on left`);

    const phi = c.uPeak * Math.PI * 2;
    const peakNormal = new THREE.Vector3(Math.sin(phi), 0, Math.cos(phi)).transformDirection(cueGroup.matrixWorld);
    assert.ok(
      peakNormal.dot(camDir) > 0.99999,
      `${c.pattern}: splice/diamond peak normal must face studio camera (dot=${peakNormal.dot(camDir)})`,
    );
  }

  assert.deepEqual(acesFilmicTonemapAndSrgb(0, 0, 0, 0), [0, 0, 0, 0]);
  const full = acesFilmicTonemapAndSrgb(0.45, 0.32, 0.18, 1.0);
  const half = acesFilmicTonemapAndSrgb(0.45 * 0.5, 0.32 * 0.5, 0.18 * 0.5, 0.5);
  assert.ok(
    Math.abs(full[0] - half[0]) < 1e-6 && Math.abs(full[1] - half[1]) < 1e-6 && Math.abs(full[2] - half[2]) < 1e-6,
  );
  assert.equal(half[3], 0.5);

  const gray = acesFilmicTonemapAndSrgb(0.5, 0.5, 0.5, 1.0);
  assert.ok(
    Math.abs(gray[0] - gray[1]) < 1e-3 && Math.abs(gray[1] - gray[2]) < 1e-3,
    'ACESFilmic preserves neutral gray',
  );

  const bright = acesFilmicTonemapAndSrgb(12.0, 12.0, 12.0, 1.0);
  assert.ok(bright[0] > 0.92 && bright[0] <= 1.0);

  const src = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160]);
  const dst = new Uint8ClampedArray(16);
  flipRgbaRowsVertically(src, dst, 2, 2);
  assert.deepEqual(Array.from(dst), [90, 100, 110, 120, 130, 140, 150, 160, 10, 20, 30, 40, 50, 60, 70, 80]);

  const lostRenderer = {
    getContext: () => ({ isContextLost: () => true }),
  } as unknown as THREE.WebGLRenderer;
  const baker = new CuePreviewBaker(lostRenderer);
  assert.deepEqual(baker.getCached(), {});
  assert.deepEqual(baker.ensureAll('physical', 1), {});
  baker.invalidate();
  assert.deepEqual(baker.getCached(), {});
  baker.dispose();
  assert.deepEqual(baker.ensureAll('physical', 1), {});
});
