import * as THREE from 'three';

import { BALL_R } from '../../shared/constants.ts';
import { CUE_BUTT_R, CUE_LENGTH, CUE_TIP_R, computeCueTipContact } from '../../shared/cue.ts';
import { getCueStyle } from '../../shared/progression.ts';
import type { CueStyleId } from '../../shared/progression.ts';
import { acquireCueSurfaceMaps } from './cueMaps.ts';
import type { MaterialTier } from './engine.ts';
import { clamp01 } from './kinematicsMath.ts';
import { applyCueShaderPatch } from './materials.ts';

export type CueLightingContext = 'room' | 'studio';

const TIP_LEN = 0.007;
const FERRULE_LEN = 0.012;
const TIP_CROWN_S = 0.0026;
const SHAFT_START = TIP_LEN + FERRULE_LEN;
const SHAFT_SPAN = CUE_LENGTH - SHAFT_START;
const RADIAL_SEGMENTS = 40;
const UP = new THREE.Vector3(0, 1, 0);

const radiusAt = (s: number): number => CUE_TIP_R + (CUE_BUTT_R - CUE_TIP_R) * (s / CUE_LENGTH);
const sFromVNorm = (vNorm: number): number => SHAFT_START + vNorm * SHAFT_SPAN;

function finalizeLatheTangents(geo: THREE.BufferGeometry): void {
  geo.computeTangents();
  const tan = geo.attributes.tangent;
  const nrm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  if (!tan || !nrm || !uv) return;

  for (let i = 0; i < tan.count; i++) {
    const tx = tan.getX(i);
    const ty = tan.getY(i);
    const tz = tan.getZ(i);
    const tw = tan.getW(i);
    if (
      Number.isFinite(tx)
      && Number.isFinite(ty)
      && Number.isFinite(tz)
      && Number.isFinite(tw)
      && Math.hypot(tx, ty, tz) > 0.5
    ) {
      continue;
    }
    const phi = uv.getX(i) * Math.PI * 2;
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    const nz = nrm.getZ(i);
    let fx = Math.cos(phi);
    let fy = 0;
    let fz = -Math.sin(phi);
    const dot = fx * nx + fy * ny + fz * nz;
    fx -= dot * nx;
    fy -= dot * ny;
    fz -= dot * nz;
    const len = Math.hypot(fx, fy, fz);
    if (len > 1e-6) {
      tan.setXYZW(i, fx / len, fy / len, fz / len, 1);
    } else {
      tan.setXYZW(i, 1, 0, 0, 1);
    }
  }
  tan.needsUpdate = true;
}

export interface CueGeometrySet {
  readonly shaftGeo: THREE.BufferGeometry;
  readonly ferruleGeo: THREE.BufferGeometry;
  readonly tipGeo: THREE.BufferGeometry;
  readonly domeGeo: THREE.BufferGeometry;
}

export function buildCueGeometries(radialScale = 1): CueGeometrySet {
  const rAt = (s: number): number => radiusAt(s) * radialScale;
  const rAtV = (vNorm: number, mult = 1): number => rAt(sFromVNorm(vNorm)) * mult;

  const wood: THREE.Vector2[] = [
    new THREE.Vector2(0, -CUE_LENGTH),
    new THREE.Vector2(0.58 * rAt(CUE_LENGTH - 0.0005), -CUE_LENGTH + 0.0005),
    new THREE.Vector2(0.86 * rAt(CUE_LENGTH - 0.0028), -CUE_LENGTH + 0.0028),
    new THREE.Vector2(rAtV(0.992, 0.95), -sFromVNorm(0.992)),
    new THREE.Vector2(rAtV(0.977, 0.955), -sFromVNorm(0.977)),
    new THREE.Vector2(rAtV(0.9745, 0.935), -sFromVNorm(0.9745)),
    new THREE.Vector2(rAtV(0.9725, 1.0), -sFromVNorm(0.9725)),
  ];

  const buttSamples = 16;
  for (let i = 1; i <= buttSamples; i++) {
    const vNorm = 0.9725 + ((0.506 - 0.9725) * i) / buttSamples;
    wood.push(new THREE.Vector2(rAtV(vNorm), -sFromVNorm(vNorm)));
  }

  wood.push(
    new THREE.Vector2(rAtV(0.505, 0.992), -sFromVNorm(0.505)),
    new THREE.Vector2(rAtV(0.502, 1.016), -sFromVNorm(0.502)),
    new THREE.Vector2(rAtV(0.495, 1.016), -sFromVNorm(0.495)),
    new THREE.Vector2(rAtV(0.490, 1.016), -sFromVNorm(0.490)),
    new THREE.Vector2(rAtV(0.487, 0.992), -sFromVNorm(0.487)),
    new THREE.Vector2(rAtV(0.485, 1.0), -sFromVNorm(0.485)),
  );

  const shaftSamples = 16;
  for (let i = 1; i <= shaftSamples; i++) {
    const vNorm = 0.485 + ((0.004 - 0.485) * i) / shaftSamples;
    wood.push(new THREE.Vector2(rAtV(vNorm), -sFromVNorm(vNorm)));
  }

  wood.push(new THREE.Vector2(0.985 * rAt(SHAFT_START), -SHAFT_START));

  const shaftGeo = new THREE.LatheGeometry(wood, RADIAL_SEGMENTS);
  const shaftPos = shaftGeo.attributes.position;
  const shaftUv = shaftGeo.attributes.uv;
  for (let i = 0; i < shaftPos.count; i++) {
    const s = -shaftPos.getY(i);
    shaftUv.setY(i, 1 - clamp01((s - SHAFT_START) / SHAFT_SPAN));
  }
  shaftUv.needsUpdate = true;
  finalizeLatheTangents(shaftGeo);

  const ferrulePts: THREE.Vector2[] = [
    new THREE.Vector2(0.985 * rAt(SHAFT_START), -SHAFT_START),
    new THREE.Vector2(1.004 * rAt(SHAFT_START - 0.0005), -(SHAFT_START - 0.0005)),
    new THREE.Vector2(1.004 * rAt(SHAFT_START - 0.0035), -(SHAFT_START - 0.0035)),
    new THREE.Vector2(1.004 * rAt(TIP_LEN + 0.0035), -(TIP_LEN + 0.0035)),
    new THREE.Vector2(1.004 * rAt(TIP_LEN + 0.0006), -(TIP_LEN + 0.0006)),
    new THREE.Vector2(0.985 * rAt(TIP_LEN), -TIP_LEN),
  ];
  const ferruleGeo = new THREE.LatheGeometry(ferrulePts, RADIAL_SEGMENTS);
  const ferrulePos = ferruleGeo.attributes.position;
  const ferruleUv = ferruleGeo.attributes.uv;
  for (let i = 0; i < ferrulePos.count; i++) {
    const s = -ferrulePos.getY(i);
    ferruleUv.setY(i, clamp01((SHAFT_START - s) / FERRULE_LEN));
  }
  ferruleUv.needsUpdate = true;
  finalizeLatheTangents(ferruleGeo);

  const tipShoulderS = TIP_LEN - 0.0004;
  const tipShoulderR = 1.005 * rAt(tipShoulderS);
  const tipRimR = CUE_TIP_R * radialScale;
  const tipPts: THREE.Vector2[] = [
    new THREE.Vector2(0.985 * rAt(TIP_LEN), -TIP_LEN),
    new THREE.Vector2(tipShoulderR, -tipShoulderS),
    new THREE.Vector2(0.5 * (tipShoulderR + tipRimR), -0.5 * (tipShoulderS + TIP_CROWN_S)),
    new THREE.Vector2(tipRimR, -TIP_CROWN_S),
  ];
  const tipGeo = new THREE.LatheGeometry(tipPts, RADIAL_SEGMENTS);
  const tipPos = tipGeo.attributes.position;
  const tipUv = tipGeo.attributes.uv;
  const tipSpan = TIP_LEN - TIP_CROWN_S;
  for (let i = 0; i < tipPos.count; i++) {
    const s = -tipPos.getY(i);
    tipUv.setY(i, clamp01((TIP_LEN - s) / tipSpan));
  }
  tipUv.needsUpdate = true;
  finalizeLatheTangents(tipGeo);

  const domePts: THREE.Vector2[] = [];
  const domeSteps = 5;
  for (let i = 0; i <= domeSteps; i++) {
    const theta = (i / domeSteps) * (Math.PI * 0.5);
    const r = i === domeSteps ? 0 : tipRimR * Math.cos(theta);
    const y = i === domeSteps ? 0 : -TIP_CROWN_S * (1 - Math.sin(theta));
    domePts.push(new THREE.Vector2(r, y));
  }
  const domeGeo = new THREE.LatheGeometry(domePts, RADIAL_SEGMENTS);
  const domePos = domeGeo.attributes.position;
  const domeUv = domeGeo.attributes.uv;
  for (let i = 0; i < domePos.count; i++) {
    const s = -domePos.getY(i);
    domeUv.setY(i, clamp01((TIP_CROWN_S - s) / TIP_CROWN_S));
  }
  domeUv.needsUpdate = true;
  finalizeLatheTangents(domeGeo);

  return { shaftGeo, ferruleGeo, tipGeo, domeGeo };
}

interface CueMaterialSet {
  readonly shaft: THREE.Material;
  readonly ferrule: THREE.Material;
  readonly tip: THREE.Material;
  readonly chalk: THREE.Material;
}

function rgbTupleToHex(rgb: readonly [number, number, number]): number {
  return ((rgb[0] & 255) << 16) | ((rgb[1] & 255) << 8) | (rgb[2] & 255);
}

function createHeadlessCueMaterials(
  tier: MaterialTier,
  styleId: CueStyleId,
  lightingContext: CueLightingContext,
): CueMaterialSet {
  const visual = getCueStyle(styleId).visual;
  const isCarbon = visual.pattern === 'carbon';
  const metallicFerrule = visual.ferruleMetalness > 0.4;
  const isStudio = lightingContext === 'studio';
  const attenuateRoomIbl = !isStudio;
  const shaftHex = rgbTupleToHex(visual.shaftBase);
  const ferruleHex = visual.ferruleColor;
  const tipHex = 0x6c4c34;
  const chalkHex = visual.chalkColor;

  if (tier === 'fast') {
    return {
      shaft: new THREE.MeshPhongMaterial({
        color: shaftHex,
        specular: isCarbon ? 0x3a404a : 0x5a4636,
        shininess: isCarbon ? 34 : 70,
      }),
      ferrule: new THREE.MeshPhongMaterial({
        color: ferruleHex,
        specular: metallicFerrule ? 0xffebb4 : 0xd8d4ca,
        shininess: Math.round(40 + (1 - visual.ferruleRoughness) * 90),
      }),
      tip: new THREE.MeshLambertMaterial({ color: tipHex }),
      chalk: new THREE.MeshLambertMaterial({ color: chalkHex }),
    };
  }

  if (tier === 'standard') {
    return {
      shaft: applyCueShaderPatch(
        new THREE.MeshStandardMaterial({
          color: shaftHex,
          roughness: visual.shaftFinish.roughness,
          metalness: 0,
          envMapIntensity: isStudio ? 1.15 : 0.88,
        }),
        { attenuateRoomIbl },
      ),
      ferrule: applyCueShaderPatch(
        new THREE.MeshStandardMaterial({
          color: ferruleHex,
          roughness: visual.ferruleRoughness,
          metalness: visual.ferruleMetalness,
          envMapIntensity: isStudio ? 1.2 : 0.86,
        }),
        { attenuateRoomIbl },
      ),
      tip: applyCueShaderPatch(
        new THREE.MeshStandardMaterial({
          color: tipHex,
          roughness: 0.9,
          metalness: 0,
          envMapIntensity: isStudio ? 0.55 : 0.4,
        }),
        { attenuateRoomIbl },
      ),
      chalk: applyCueShaderPatch(
        new THREE.MeshStandardMaterial({
          color: chalkHex,
          roughness: 0.95,
          metalness: 0,
          envMapIntensity: isStudio ? 0.45 : 0.3,
        }),
        { attenuateRoomIbl },
      ),
    };
  }

  const ferrule = new THREE.MeshPhysicalMaterial({
    color: ferruleHex,
    roughness: visual.ferruleRoughness,
    metalness: visual.ferruleMetalness,
    envMapIntensity: isStudio ? 1.25 : 0.9,
  });
  if (metallicFerrule) {
    ferrule.anisotropy = 0.72;
  } else {
    ferrule.clearcoat = 0.42;
    ferrule.clearcoatRoughness = 0.16;
    ferrule.sheen = visual.ferruleSheen;
    ferrule.sheenColor = new THREE.Color(0xfff3d8);
    ferrule.sheenRoughness = 0.45;
  }

  return {
    shaft: applyCueShaderPatch(
      new THREE.MeshPhysicalMaterial({
        color: shaftHex,
        roughness: visual.shaftFinish.roughness,
        metalness: 0,
        clearcoat: visual.shaftFinish.clearcoat,
        clearcoatRoughness: visual.shaftFinish.clearcoatRoughness,
        envMapIntensity: isStudio ? 1.2 : 0.92,
      }),
      {
        attenuateRoomIbl,
        fiberSheen: visual.shaftFinish.fiberSheen,
        fiberSheenColor: visual.shaftFinish.fiberSheenColor,
      },
    ),
    ferrule: applyCueShaderPatch(ferrule, { attenuateRoomIbl }),
    tip: applyCueShaderPatch(
      new THREE.MeshStandardMaterial({
        color: tipHex,
        roughness: 0.9,
        metalness: 0,
        envMapIntensity: isStudio ? 0.55 : 0.4,
      }),
      { attenuateRoomIbl },
    ),
    chalk: applyCueShaderPatch(
      new THREE.MeshStandardMaterial({
        color: chalkHex,
        roughness: 0.95,
        metalness: 0,
        envMapIntensity: isStudio ? 0.45 : 0.3,
      }),
      { attenuateRoomIbl },
    ),
  };
}

function createCueMaterials(
  tier: MaterialTier,
  textureScale: 0.5 | 1,
  styleId: CueStyleId,
  lightingContext: CueLightingContext,
): CueMaterialSet {
  if (typeof document === 'undefined') {
    return createHeadlessCueMaterials(tier, styleId, lightingContext);
  }
  const visual = getCueStyle(styleId).visual;
  const mapScale: 0.5 | 1 = tier === 'fast' ? textureScale : 1;
  const maps = acquireCueSurfaceMaps(styleId, mapScale, tier === 'physical');
  const isCarbon = visual.pattern === 'carbon';
  const metallicFerrule = visual.ferruleMetalness > 0.4;
  const isStudio = lightingContext === 'studio';
  const attenuateRoomIbl = !isStudio;

  if (tier === 'fast') {
    return {
      shaft: new THREE.MeshPhongMaterial({
        map: maps.shaftAlbedo,
        normalMap: maps.shaftNormal,
        normalScale: new THREE.Vector2(0.6, 0.6),
        specular: isCarbon ? 0x3a404a : 0x5a4636,
        shininess: isCarbon ? 34 : 70,
      }),
      ferrule: new THREE.MeshPhongMaterial({
        map: maps.ferruleAlbedo,
        normalMap: maps.ferruleNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        specular: metallicFerrule ? 0xffebb4 : 0xd8d4ca,
        shininess: Math.round(40 + (1 - visual.ferruleRoughness) * 90),
      }),
      tip: new THREE.MeshLambertMaterial({ map: maps.tipAlbedo }),
      chalk: new THREE.MeshLambertMaterial({ map: maps.chalkDomeAlbedo }),
    };
  }

  if (tier === 'standard') {
    return {
      shaft: applyCueShaderPatch(
        new THREE.MeshStandardMaterial({
          map: maps.shaftAlbedo,
          aoMap: maps.shaftOrm,
          aoMapIntensity: 0.9,
          roughnessMap: maps.shaftOrm,
          roughness: 1.0,
          metalnessMap: maps.shaftOrm,
          metalness: 1.0,
          normalMap: maps.shaftNormal,
          normalScale: new THREE.Vector2(0.85, 0.85),
          envMapIntensity: isStudio ? 1.15 : 0.88,
        }),
        {
          attenuateRoomIbl,
          fiberSheen: visual.shaftFinish.fiberSheen,
          fiberSheenColor: visual.shaftFinish.fiberSheenColor,
        },
      ),
      ferrule: applyCueShaderPatch(
        new THREE.MeshStandardMaterial({
          map: maps.ferruleAlbedo,
          aoMap: maps.ferruleOrm,
          aoMapIntensity: 0.85,
          roughnessMap: maps.ferruleOrm,
          roughness: 1.0,
          metalnessMap: maps.ferruleOrm,
          metalness: 1.0,
          normalMap: maps.ferruleNormal,
          normalScale: new THREE.Vector2(0.55, 0.55),
          envMapIntensity: isStudio ? 1.2 : 0.86,
        }),
        { attenuateRoomIbl },
      ),
      tip: applyCueShaderPatch(
        new THREE.MeshStandardMaterial({
          map: maps.tipAlbedo,
          aoMap: maps.tipOrm,
          roughnessMap: maps.tipOrm,
          roughness: 1.0,
          metalness: 0,
          normalMap: maps.tipNormal,
          normalScale: new THREE.Vector2(0.8, 0.8),
          envMapIntensity: isStudio ? 0.55 : 0.4,
        }),
        { attenuateRoomIbl },
      ),
      chalk: applyCueShaderPatch(
        new THREE.MeshStandardMaterial({
          map: maps.chalkDomeAlbedo,
          aoMap: maps.chalkDomeOrm,
          roughnessMap: maps.chalkDomeOrm,
          roughness: 1.0,
          metalness: 0,
          normalMap: maps.chalkDomeNormal,
          normalScale: new THREE.Vector2(0.85, 0.85),
          envMapIntensity: isStudio ? 0.45 : 0.3,
        }),
        { attenuateRoomIbl },
      ),
    };
  }

  const ferrule = new THREE.MeshPhysicalMaterial({
    map: maps.ferruleAlbedo,
    aoMap: maps.ferruleOrm,
    aoMapIntensity: 0.85,
    roughnessMap: maps.ferruleOrm,
    roughness: 1.0,
    metalnessMap: maps.ferruleOrm,
    metalness: 1.0,
    normalMap: maps.ferruleNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    envMapIntensity: isStudio ? 1.25 : 0.9,
  });
  if (metallicFerrule) {
    ferrule.anisotropy = 0.72;
    ferrule.anisotropyRotation = 0;
  } else {
    ferrule.clearcoat = 0.42;
    ferrule.clearcoatRoughness = 0.16;
    ferrule.sheen = visual.ferruleSheen;
    ferrule.sheenColor = new THREE.Color(0xfff3d8);
    ferrule.sheenRoughness = 0.45;
  }

  return {
    shaft: applyCueShaderPatch(
      new THREE.MeshPhysicalMaterial({
        map: maps.shaftAlbedo,
        aoMap: maps.shaftOrm,
        aoMapIntensity: 0.9,
        roughnessMap: maps.shaftOrm,
        roughness: 1.0,
        metalnessMap: maps.shaftOrm,
        metalness: 1.0,
        normalMap: maps.shaftNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        clearcoat: 1.0,
        clearcoatMap: maps.shaftClearcoat,
        clearcoatRoughness: 1.0,
        clearcoatRoughnessMap: maps.shaftClearcoat,
        clearcoatNormalMap: maps.shaftClearcoatNormal,
        clearcoatNormalScale: new THREE.Vector2(0.55, 0.55),
        anisotropy: 1.0,
        anisotropyMap: maps.shaftAnisotropy,
        envMapIntensity: isStudio ? 1.2 : 0.92,
      }),
      {
        attenuateRoomIbl,
        fiberSheen: visual.shaftFinish.fiberSheen,
        fiberSheenColor: visual.shaftFinish.fiberSheenColor,
      },
    ),
    ferrule: applyCueShaderPatch(ferrule, { attenuateRoomIbl }),
    tip: applyCueShaderPatch(
      new THREE.MeshStandardMaterial({
        map: maps.tipAlbedo,
        aoMap: maps.tipOrm,
        roughnessMap: maps.tipOrm,
        roughness: 1.0,
        metalness: 0,
        normalMap: maps.tipNormal,
        normalScale: new THREE.Vector2(0.8, 0.8),
        envMapIntensity: isStudio ? 0.55 : 0.4,
      }),
      { attenuateRoomIbl },
    ),
    chalk: applyCueShaderPatch(
      new THREE.MeshStandardMaterial({
        map: maps.chalkDomeAlbedo,
        aoMap: maps.chalkDomeOrm,
        roughnessMap: maps.chalkDomeOrm,
        roughness: 1.0,
        metalness: 0,
        normalMap: maps.chalkDomeNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        envMapIntensity: isStudio ? 0.45 : 0.3,
      }),
      { attenuateRoomIbl },
    ),
  };
}

function disposeCueMaterials(set: CueMaterialSet): void {
  set.shaft.dispose();
  set.ferrule.dispose();
  set.tip.dispose();
  set.chalk.dispose();
}

export interface CuePose {
  /** Cue ball centre. */
  x: number; z: number;
  /** Horizontal aim (unit). */
  dx: number; dz: number;
  /** Elevation in radians, tip offset in ball radii, distance of the tip from the ball. */
  el: number; oa: number; ob: number; pull: number;
  lift?: number;
}

export interface ChalkViewmodelPose {
  tipWorld: THREE.Vector3;
  axisWorld: THREE.Vector3;
}

export interface CarrySwayInput {
  readonly idleClock: number;
  readonly walkPhase: number;
  readonly walkSpeed: number;
  readonly pitch: number;
}

export class CueView {
  readonly group = new THREE.Group();
  private readonly dir = new THREE.Vector3();
  private readonly tipPos = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camQuat = new THREE.Quaternion();
  private readonly camRight = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();
  private readonly camForward = new THREE.Vector3();
  private readonly targetTip = new THREE.Vector3();
  private readonly targetDir = new THREE.Vector3();
  private readonly carryTip = new THREE.Vector3();
  private readonly carryDir = new THREE.Vector3();
  private readonly restTip = new THREE.Vector3();
  private readonly restDir = new THREE.Vector3();
  private readonly blendedTip = new THREE.Vector3();
  private readonly blendedDir = new THREE.Vector3();
  private readonly rollQuat = new THREE.Quaternion();
  private readonly bareTipTint = new THREE.Color(0x9c8670);
  private readonly glazedTipTint = new THREE.Color(0x463122);
  private readonly workingBareTint = new THREE.Color();
  private readonly fullChalkTint = new THREE.Color(0xffffff);
  private readonly overrideChalkTint = new THREE.Color(0xffffff);
  private readonly freshTipMapTint = new THREE.Color(0xffffff);
  private readonly wornTipMapTint = new THREE.Color(0x8c705a);
  private readonly freshTipHeadlessTint = new THREE.Color(0x6c4c34);
  private readonly wornTipHeadlessTint = new THREE.Color(0x3b2618);
  private readonly shaftMesh: THREE.Mesh;
  private readonly ferruleMesh: THREE.Mesh;
  private readonly tipMesh: THREE.Mesh;
  private readonly domeMesh: THREE.Mesh;
  private readonly geometries: readonly THREE.BufferGeometry[];
  private readonly lightingContext: CueLightingContext;
  private tier: MaterialTier;
  private textureScale: 0.5 | 1;
  private styleId: CueStyleId;
  private chalkColorOverride: number | null = null;
  private ownedMaterials: CueMaterialSet;
  private ballR = BALL_R;
  private chalkLevel = 1;
  private tipHealth = 1;

  constructor(
    tier: MaterialTier = 'physical',
    textureScale: 0.5 | 1 = 1,
    styleId: CueStyleId = 'classic',
    lightingContext: CueLightingContext = 'room',
    radialScale = 1,
  ) {
    this.tier = tier;
    this.textureScale = textureScale;
    this.styleId = styleId;
    this.lightingContext = lightingContext;
    this.ownedMaterials = createCueMaterials(tier, textureScale, styleId, lightingContext);

    const { shaftGeo, ferruleGeo, tipGeo, domeGeo } = buildCueGeometries(radialScale);
    this.geometries = [shaftGeo, ferruleGeo, tipGeo, domeGeo];

    this.shaftMesh = new THREE.Mesh(shaftGeo, this.ownedMaterials.shaft);
    this.ferruleMesh = new THREE.Mesh(ferruleGeo, this.ownedMaterials.ferrule);
    this.tipMesh = new THREE.Mesh(tipGeo, this.ownedMaterials.tip);
    this.domeMesh = new THREE.Mesh(domeGeo, this.ownedMaterials.chalk);

    for (const m of [this.shaftMesh, this.ferruleMesh, this.tipMesh, this.domeMesh]) {
      m.castShadow = true;
      this.group.add(m);
    }
    this.applyTipSurfaceAppearance();
    this.group.visible = false;
  }

  getStyle(): CueStyleId {
    return this.styleId;
  }

  setStyle(styleId: CueStyleId): void {
    if (this.styleId === styleId) return;
    this.styleId = styleId;
    this.rebuildMaterials();
  }

  setChalkColor(hexColor?: number | null): void {
    const next = typeof hexColor === 'number' && Number.isFinite(hexColor) ? hexColor : null;
    if (this.chalkColorOverride === next) return;
    this.chalkColorOverride = next;
    this.applyTipSurfaceAppearance();
  }

  getChalkColor(): number {
    return this.chalkColorOverride ?? getCueStyle(this.styleId).visual.chalkColor;
  }

  setChalkLevel(level: number): void {
    const clamped = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
    this.chalkLevel = clamped;
    this.applyTipSurfaceAppearance();
  }

  setTipHealth(health01: number): void {
    const clamped = Number.isFinite(health01) ? Math.min(1, Math.max(0, health01)) : 1;
    this.tipHealth = clamped;
    this.applyTipSurfaceAppearance();
  }

  getTipHealth(): number {
    return this.tipHealth;
  }

  applyQuality(tier: MaterialTier, textureScale: 0.5 | 1): void {
    if (this.tier === tier && this.textureScale === textureScale) return;
    this.tier = tier;
    this.textureScale = textureScale;
    this.rebuildMaterials();
  }

  refreshMaterials(): void {
    this.rebuildMaterials();
  }

  getEnvMaterials(): THREE.MeshStandardMaterial[] {
    const out: THREE.MeshStandardMaterial[] = [];
    for (const m of [
      this.ownedMaterials.shaft,
      this.ownedMaterials.ferrule,
      this.ownedMaterials.tip,
      this.ownedMaterials.chalk,
    ]) {
      if (m instanceof THREE.MeshStandardMaterial) out.push(m);
    }
    return out;
  }

  getMaterials(): readonly THREE.Material[] {
    return [
      this.ownedMaterials.shaft,
      this.ownedMaterials.ferrule,
      this.ownedMaterials.tip,
      this.ownedMaterials.chalk,
    ];
  }

  setCastShadow(cast: boolean): void {
    this.shaftMesh.castShadow = cast;
    this.ferruleMesh.castShadow = cast;
    this.tipMesh.castShadow = cast;
    this.domeMesh.castShadow = cast;
  }

  setBallRadius(r: number): void {
    this.ballR = r;
  }

  /** Places the cue directly from a world-space tip position and unit shaft direction (butt -> tip). */
  setWorldTransform(tipPos: THREE.Vector3, dir: THREE.Vector3, roll = 0, visible = true): void {
    if (!visible) {
      this.group.visible = false;
      return;
    }
    this.dir.copy(dir);
    if (this.dir.lengthSq() < 1e-8) {
      this.dir.copy(UP);
    } else {
      this.dir.normalize();
    }
    this.group.position.copy(tipPos);
    this.group.quaternion.setFromUnitVectors(UP, this.dir);
    if (Number.isFinite(roll) && roll !== 0) {
      this.rollQuat.setFromAxisAngle(UP, roll);
      this.group.quaternion.multiply(this.rollQuat);
    }
    this.group.visible = true;
  }

  /** Addresses the cue ball as the physics does: see World.strike for the frame. */
  address(p: CuePose): void {
    this.computePose(p, this.tipPos, this.dir);
    this.group.position.copy(this.tipPos);
    this.group.quaternion.setFromUnitVectors(UP, this.dir);
    this.group.visible = true;
  }

  computeCarryViewmodelPose(
    camera: THREE.PerspectiveCamera,
    sway: CarrySwayInput,
    outTip?: THREE.Vector3,
    outDir?: THREE.Vector3,
  ): ChalkViewmodelPose {
    camera.updateMatrixWorld();
    camera.getWorldPosition(this.camPos);
    camera.getWorldQuaternion(this.camQuat);

    this.camRight.set(1, 0, 0).applyQuaternion(this.camQuat).normalize();
    this.camUp.set(0, 1, 0).applyQuaternion(this.camQuat).normalize();
    this.camForward.set(0, 0, -1).applyQuaternion(this.camQuat).normalize();

    const speed01 = clamp01(sway.walkSpeed / 2.35);
    const bobX = Math.sin(sway.walkPhase) * 0.0065 * speed01;
    const bobY = Math.cos(sway.walkPhase * 2) * 0.0045 * speed01 + Math.sin(sway.idleClock * 1.9) * 0.0018;
    const inspectPull = clamp01((-sway.pitch - 0.50) / 0.55);

    const forward = 0.36 - inspectPull * 0.055;
    const right = 0.095 - inspectPull * 0.03 + bobX;
    const up = -0.068 + inspectPull * 0.015 + bobY;

    const tipDest = outTip ?? new THREE.Vector3();
    tipDest
      .copy(this.camPos)
      .addScaledVector(this.camForward, forward)
      .addScaledVector(this.camRight, right)
      .addScaledVector(this.camUp, up);

    const dirDest = outDir ?? new THREE.Vector3();
    dirDest
      .set(0, 0, 0)
      .addScaledVector(this.camUp, 0.76)
      .addScaledVector(this.camRight, -0.46)
      .addScaledVector(this.camForward, -(0.45 + inspectPull * 0.12))
      .normalize();

    return {
      tipWorld: tipDest,
      axisWorld: dirDest,
    };
  }

  addressCarryViewmodel(camera: THREE.PerspectiveCamera, sway: CarrySwayInput): ChalkViewmodelPose {
    this.computeCarryViewmodelPose(camera, sway, this.carryTip, this.carryDir);
    this.group.position.copy(this.carryTip);
    this.group.quaternion.setFromUnitVectors(UP, this.carryDir);
    this.group.visible = true;
    return {
      tipWorld: this.carryTip.clone(),
      axisWorld: this.carryDir.clone(),
    };
  }

  addressBlendedCarryToTable(
    camera: THREE.PerspectiveCamera,
    sway: CarrySwayInput,
    tablePose: CuePose,
    downBlend: number,
  ): void {
    const u = clamp01(downBlend);
    const t = u * u * (3 - 2 * u);
    this.computeCarryViewmodelPose(camera, sway, this.carryTip, this.carryDir);
    this.computePose(tablePose, this.tipPos, this.dir);
    this.blendedTip.lerpVectors(this.carryTip, this.tipPos, t);
    this.blendedDir.lerpVectors(this.carryDir, this.dir, t);
    if (this.blendedDir.lengthSq() < 1e-6) {
      this.blendedDir.copy(this.dir);
    }
    this.blendedDir.normalize();
    this.group.position.copy(this.blendedTip);
    this.group.quaternion.setFromUnitVectors(UP, this.blendedDir);
    this.group.visible = true;
  }

  addressChalkViewmodel(
    camera: THREE.PerspectiveCamera,
    blend: number,
    cueRoll: number,
    restPose?: CuePose | null,
    minTipY = 0.09,
    restWorldPose?: ChalkViewmodelPose | null,
  ): ChalkViewmodelPose {
    const b = Number.isFinite(blend) ? Math.min(1, Math.max(0, blend)) : 0;
    camera.updateMatrixWorld();
    camera.getWorldPosition(this.camPos);
    camera.getWorldQuaternion(this.camQuat);

    this.camRight.set(1, 0, 0).applyQuaternion(this.camQuat).normalize();
    this.camUp.set(0, 1, 0).applyQuaternion(this.camQuat).normalize();
    this.camForward.set(0, 0, -1).applyQuaternion(this.camQuat).normalize();

    this.targetTip
      .copy(this.camPos)
      .addScaledVector(this.camForward, 0.34)
      .addScaledVector(this.camRight, -0.045)
      .addScaledVector(this.camUp, -0.095);
    if (this.targetTip.y < minTipY) {
      this.targetTip.y = minTipY;
    }

    this.targetDir
      .set(0, 0, 0)
      .addScaledVector(this.camForward, 0.42)
      .addScaledVector(this.camRight, -0.62)
      .addScaledVector(this.camUp, 0.66)
      .normalize();

    if (restWorldPose && b < 1) {
      this.blendedTip.lerpVectors(restWorldPose.tipWorld, this.targetTip, b);
      this.blendedDir.lerpVectors(restWorldPose.axisWorld, this.targetDir, b);
      if (this.blendedDir.lengthSq() < 1e-6) {
        this.blendedDir.copy(this.camUp);
      }
      this.blendedDir.normalize();
    } else if (restPose && b < 1) {
      this.computePose(restPose, this.restTip, this.restDir);
      this.blendedTip.lerpVectors(this.restTip, this.targetTip, b);
      this.blendedDir.lerpVectors(this.restDir, this.targetDir, b);
      if (this.blendedDir.lengthSq() < 1e-6) {
        this.blendedDir.copy(this.camUp);
      }
      this.blendedDir.normalize();
    } else if (b < 1) {
      this.blendedTip.copy(this.targetTip).addScaledVector(this.camUp, -0.18 * (1 - b));
      this.blendedDir.copy(this.targetDir);
    } else {
      this.blendedTip.copy(this.targetTip);
      this.blendedDir.copy(this.targetDir);
    }

    this.group.position.copy(this.blendedTip);
    this.group.quaternion.setFromUnitVectors(UP, this.blendedDir);
    if (Number.isFinite(cueRoll) && cueRoll !== 0) {
      this.rollQuat.setFromAxisAngle(UP, cueRoll);
      this.group.quaternion.multiply(this.rollQuat);
    }
    this.group.visible = true;

    return {
      tipWorld: this.blendedTip.clone(),
      axisWorld: this.blendedDir.clone(),
    };
  }

  hide(): void {
    this.group.visible = false;
  }

  dispose(): void {
    for (const geo of this.geometries) {
      geo.dispose();
    }
    disposeCueMaterials(this.ownedMaterials);
  }

  private computePose(p: CuePose, outTip: THREE.Vector3, outDir: THREE.Vector3): void {
    const ce = Math.cos(p.el);
    const se = Math.sin(p.el);
    const contact = computeCueTipContact(p.x, p.z, p.dx, p.dz, ce, se, p.oa, p.ob, this.ballR);
    if (contact) {
      outDir.set(contact.dirX, contact.dirY, contact.dirZ);
      const py = contact.py + (p.lift ?? 0);
      outTip.set(
        contact.px - contact.dirX * p.pull,
        py - contact.dirY * p.pull,
        contact.pz - contact.dirZ * p.pull,
      );
      return;
    }
    outDir.set(1, 0, 0);
    outTip.set(p.x - this.ballR - p.pull, this.ballR + (p.lift ?? 0), p.z);
  }

  private applyTipSurfaceAppearance(): void {
    const wear = 1 - this.tipHealth;
    const domeScaleY = 1 - wear * 0.56;
    const tipRadial = 1 + wear * 0.14;
    const tipScaleY = 1 - wear * 0.12;

    this.tipMesh.scale.set(tipRadial, tipScaleY, tipRadial);
    this.tipMesh.position.y = -TIP_LEN * (1 - tipScaleY);
    const tipTopY = -TIP_LEN + (TIP_LEN - TIP_CROWN_S) * tipScaleY;
    this.domeMesh.scale.set(tipRadial, domeScaleY, tipRadial);
    this.domeMesh.position.y = tipTopY - (-TIP_CROWN_S) * domeScaleY;

    const chalkVis = Math.pow(this.chalkLevel, 0.75) * (1 - wear * 0.28);
    const styleDefault = getCueStyle(this.styleId).visual.chalkColor;
    const fullTint = this.chalkColorOverride !== null && this.chalkColorOverride !== styleDefault
      ? this.overrideChalkTint.setHex(this.chalkColorOverride).lerp(this.fullChalkTint, 0.35)
      : this.fullChalkTint;

    this.workingBareTint.copy(this.bareTipTint).lerp(this.glazedTipTint, wear);

    const isStudio = this.lightingContext === 'studio';
    const chalkMat = this.ownedMaterials.chalk;
    if (chalkMat instanceof THREE.MeshStandardMaterial || chalkMat instanceof THREE.MeshLambertMaterial) {
      chalkMat.color.copy(this.workingBareTint).lerp(fullTint, chalkVis);
    }
    if (chalkMat instanceof THREE.MeshStandardMaterial) {
      chalkMat.roughness = THREE.MathUtils.lerp(0.92 - wear * 0.56, 0.96 - wear * 0.14, chalkVis);
      chalkMat.envMapIntensity = (isStudio ? 0.5 : 0.32) + wear * (1 - chalkVis) * 0.75;
    }

    const tipMat = this.ownedMaterials.tip;
    if (tipMat instanceof THREE.MeshStandardMaterial || tipMat instanceof THREE.MeshLambertMaterial) {
      if (tipMat.map) {
        tipMat.color.copy(this.freshTipMapTint).lerp(this.wornTipMapTint, wear);
      } else {
        tipMat.color.copy(this.freshTipHeadlessTint).lerp(this.wornTipHeadlessTint, wear);
      }
    }
    if (tipMat instanceof THREE.MeshStandardMaterial) {
      tipMat.roughness = THREE.MathUtils.lerp(0.9, 0.46, wear);
      tipMat.envMapIntensity = (isStudio ? 0.55 : 0.4) + 0.45 * wear;
    }
  }

  private rebuildMaterials(): void {
    const prev = this.ownedMaterials;
    const next = createCueMaterials(this.tier, this.textureScale, this.styleId, this.lightingContext);
    this.ownedMaterials = next;
    this.shaftMesh.material = next.shaft;
    this.ferruleMesh.material = next.ferrule;
    this.tipMesh.material = next.tip;
    this.domeMesh.material = next.chalk;
    this.applyTipSurfaceAppearance();
    disposeCueMaterials(prev);
  }
}
