import * as THREE from 'three';

import { BALL_R } from '../../shared/constants.ts';
import { CUE_BUTT_R, CUE_LENGTH, CUE_TIP_R } from '../../shared/cue.ts';
import { getCueStyle } from '../../shared/progression.ts';
import type { CueStyleId } from '../../shared/progression.ts';
import type { MaterialTier } from './engine.ts';
import { cueTexture } from './textures.ts';

const TIP_LEN = 0.007;
const FERRULE_LEN = 0.012;
const UP = new THREE.Vector3(0, 1, 0);

const radiusAt = (s: number): number => CUE_TIP_R + (CUE_BUTT_R - CUE_TIP_R) * (s / CUE_LENGTH);

interface CueMaterialSet {
  readonly shaft: THREE.Material;
  readonly ferrule: THREE.Material;
  readonly tip: THREE.Material;
  readonly chalk: THREE.Material;
  readonly texture: THREE.Texture;
}

function createCueMaterials(
  tier: MaterialTier,
  textureScale: 0.5 | 1,
  styleId: CueStyleId,
): CueMaterialSet {
  const visual = getCueStyle(styleId).visual;
  const texture = cueTexture(textureScale, styleId);
  const isCarbon = visual.pattern === 'carbon';
  const metallicFerrule = visual.ferruleMetalness > 0.4;

  if (tier === 'fast') {
    return {
      shaft: new THREE.MeshPhongMaterial({
        map: texture,
        specular: isCarbon ? 0x3a404a : 0x5a4636,
        shininess: isCarbon ? 34 : 70,
      }),
      ferrule: new THREE.MeshPhongMaterial({
        color: visual.ferruleColor,
        specular: metallicFerrule ? 0xffebb4 : 0xd8d4ca,
        shininess: Math.round(40 + (1 - visual.ferruleRoughness) * 90),
      }),
      tip: new THREE.MeshLambertMaterial({ color: 0x8a6a48 }),
      chalk: new THREE.MeshLambertMaterial({ color: visual.chalkColor }),
      texture,
    };
  }

  if (tier === 'standard') {
    return {
      shaft: new THREE.MeshStandardMaterial({
        map: texture,
        roughness: isCarbon ? 0.56 : 0.3,
        metalness: isCarbon ? 0.14 : 0,
        envMapIntensity: isCarbon ? 0.38 : 0.58,
      }),
      ferrule: new THREE.MeshStandardMaterial({
        color: visual.ferruleColor,
        metalness: visual.ferruleMetalness,
        roughness: visual.ferruleRoughness,
        envMapIntensity: metallicFerrule ? 0.6 : 0.34,
      }),
      tip: new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.9 }),
      chalk: new THREE.MeshStandardMaterial({ color: visual.chalkColor, roughness: 1 }),
      texture,
    };
  }

  return {
    shaft: new THREE.MeshPhysicalMaterial({
      map: texture,
      roughness: isCarbon ? 0.54 : 0.35,
      metalness: isCarbon ? 0.16 : 0,
      clearcoat: isCarbon ? 0.18 : 0.85,
      clearcoatRoughness: isCarbon ? 0.52 : 0.2,
      envMapIntensity: isCarbon ? 0.4 : 0.58,
    }),
    ferrule: new THREE.MeshStandardMaterial({
      color: visual.ferruleColor,
      metalness: visual.ferruleMetalness,
      roughness: visual.ferruleRoughness,
      envMapIntensity: metallicFerrule ? 0.6 : 0.34,
    }),
    tip: new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.9 }),
    chalk: new THREE.MeshStandardMaterial({ color: visual.chalkColor, roughness: 1 }),
    texture,
  };
}

function disposeCueMaterials(set: CueMaterialSet): void {
  set.shaft.dispose();
  set.ferrule.dispose();
  set.tip.dispose();
  set.chalk.dispose();
  set.texture.dispose();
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
  blend: number;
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
  private readonly restTip = new THREE.Vector3();
  private readonly restDir = new THREE.Vector3();
  private readonly blendedTip = new THREE.Vector3();
  private readonly blendedDir = new THREE.Vector3();
  private readonly rollQuat = new THREE.Quaternion();
  private readonly bareTipColor = new THREE.Color(0x7e5f40);
  private readonly fullChalkColor = new THREE.Color();
  private readonly shaftMesh: THREE.Mesh;
  private readonly ferruleMesh: THREE.Mesh;
  private readonly tipMesh: THREE.Mesh;
  private readonly domeMesh: THREE.Mesh;
  private readonly geometries: readonly THREE.BufferGeometry[];
  private tier: MaterialTier;
  private textureScale: 0.5 | 1;
  private styleId: CueStyleId;
  private ownedMaterials: CueMaterialSet;
  private ballR = BALL_R;
  private chalkLevel = 1;

  constructor(
    tier: MaterialTier = 'physical',
    textureScale: 0.5 | 1 = 1,
    styleId: CueStyleId = 'classic',
  ) {
    this.tier = tier;
    this.textureScale = textureScale;
    this.styleId = styleId;
    this.ownedMaterials = createCueMaterials(tier, textureScale, styleId);

    const wood: THREE.Vector2[] = [];
    const start = TIP_LEN + FERRULE_LEN;
    const n = 48;
    // LatheGeometry assigns v=0 to the first point and CanvasTexture flipY maps canvas y=0 to v=1, so butt comes first.
    wood.push(new THREE.Vector2(0, -CUE_LENGTH), new THREE.Vector2(CUE_BUTT_R * 0.8, -CUE_LENGTH));
    for (let i = n; i >= 0; i--) {
      const s = start + ((CUE_LENGTH - 0.004 - start) * i) / n;
      wood.push(new THREE.Vector2(radiusAt(s), -s));
    }
    const shaftGeo = new THREE.LatheGeometry(wood, 24);
    const ferruleGeo = new THREE.CylinderGeometry(
      radiusAt(TIP_LEN),
      radiusAt(start),
      FERRULE_LEN,
      24,
      1,
      true,
    ).translate(0, -TIP_LEN - FERRULE_LEN / 2, 0);
    const tipGeo = new THREE.LatheGeometry([
      new THREE.Vector2(radiusAt(TIP_LEN), -TIP_LEN),
      new THREE.Vector2(CUE_TIP_R, -0.0026),
    ], 24);
    const domeGeo = new THREE.LatheGeometry([
      new THREE.Vector2(CUE_TIP_R, -0.0026),
      new THREE.Vector2(CUE_TIP_R * 0.86, -0.0011),
      new THREE.Vector2(CUE_TIP_R * 0.5, -0.0003),
      new THREE.Vector2(0, 0),
    ], 24);
    this.geometries = [shaftGeo, ferruleGeo, tipGeo, domeGeo];

    this.shaftMesh = new THREE.Mesh(shaftGeo, this.ownedMaterials.shaft);
    this.ferruleMesh = new THREE.Mesh(ferruleGeo, this.ownedMaterials.ferrule);
    this.tipMesh = new THREE.Mesh(tipGeo, this.ownedMaterials.tip);
    this.domeMesh = new THREE.Mesh(domeGeo, this.ownedMaterials.chalk);

    for (const m of [this.shaftMesh, this.ferruleMesh, this.tipMesh, this.domeMesh]) {
      m.castShadow = true;
      this.group.add(m);
    }
    this.applyChalkAppearance();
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

  getChalkLevel(): number {
    return this.chalkLevel;
  }

  getChalkColor(): number {
    return getCueStyle(this.styleId).visual.chalkColor;
  }

  setChalkLevel(level: number): void {
    const clamped = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
    this.chalkLevel = clamped;
    this.applyChalkAppearance();
  }

  applyQuality(tier: MaterialTier, textureScale: 0.5 | 1): void {
    if (this.tier === tier && this.textureScale === textureScale) return;
    this.tier = tier;
    this.textureScale = textureScale;
    this.rebuildMaterials();
  }

  getEnvMaterials(): THREE.MeshStandardMaterial[] {
    const out: THREE.MeshStandardMaterial[] = [];
    if (this.ownedMaterials.shaft instanceof THREE.MeshStandardMaterial) {
      out.push(this.ownedMaterials.shaft);
    }
    if (this.ownedMaterials.ferrule instanceof THREE.MeshStandardMaterial) {
      out.push(this.ownedMaterials.ferrule);
    }
    return out;
  }

  setBallRadius(r: number): void {
    this.ballR = r;
  }

  /** Addresses the cue ball as the physics does: see World.strike for the frame. */
  address(p: CuePose): void {
    this.computePose(p, this.tipPos, this.dir);
    this.group.position.copy(this.tipPos);
    this.group.quaternion.setFromUnitVectors(UP, this.dir);
    this.group.visible = true;
  }

  addressChalkViewmodel(
    camera: THREE.PerspectiveCamera,
    blend: number,
    cueRoll: number,
    restPose?: CuePose | null,
    minTipY = 0.09,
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

    if (restPose && b < 1) {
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
      blend: b,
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
    const ce = Math.cos(p.el), se = Math.sin(p.el);
    const oc = Math.sqrt(Math.max(0, 1 - p.oa * p.oa - p.ob * p.ob));
    outDir.set(ce * p.dx, -se, ce * p.dz).normalize();
    const r = this.ballR;
    const px = p.x + r * (-p.oa * p.dz + p.ob * se * p.dx - oc * outDir.x);
    const py = r + r * (p.ob * ce - oc * outDir.y) + (p.lift ?? 0);
    const pz = p.z + r * (p.oa * p.dx + p.ob * se * p.dz - oc * outDir.z);
    outTip.set(px - outDir.x * p.pull, py - outDir.y * p.pull, pz - outDir.z * p.pull);
  }

  private applyChalkAppearance(): void {
    const mat = this.ownedMaterials.chalk;
    this.fullChalkColor.setHex(getCueStyle(this.styleId).visual.chalkColor);
    const t = Math.pow(this.chalkLevel, 0.75);
    if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshLambertMaterial) {
      mat.color.copy(this.bareTipColor).lerp(this.fullChalkColor, t);
    }
    if (mat instanceof THREE.MeshStandardMaterial) {
      mat.roughness = 0.82 + 0.18 * t;
    }
  }

  private rebuildMaterials(): void {
    const prev = this.ownedMaterials;
    const next = createCueMaterials(this.tier, this.textureScale, this.styleId);
    this.ownedMaterials = next;
    this.shaftMesh.material = next.shaft;
    this.ferruleMesh.material = next.ferrule;
    this.tipMesh.material = next.tip;
    this.domeMesh.material = next.chalk;
    this.applyChalkAppearance();
    disposeCueMaterials(prev);
  }
}
