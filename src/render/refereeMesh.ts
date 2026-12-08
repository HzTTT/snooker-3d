import * as THREE from 'three';

import { BED_HEIGHT } from '../../shared/constants.ts';
import type { TriangleStyle } from '../../shared/renderTypes.ts';
import { HUMANOID_BONES, HUMANOID_PARENTS } from './humanoidSkeleton.ts';
import type { HumanoidBoneName } from './humanoidSkeleton.ts';
import { applyBayerDitherShader, shouldAvatarCastShadow } from './avatarMesh.ts';
import type { BayerFadeUniforms } from './avatarMesh.ts';
import type { MaterialTier, QualityName } from './engine.ts';
import { SHADOW_FADE_CUTOFF } from './kinematicsMath.ts';
import { REFEREE_MODEL_URL, loadRiggedReferee, parseRefereeGlbBuffer } from './refereeAssets.ts';
import type { PbrTextureBundle, RiggedRefereeAsset } from './refereeAssets.ts';
import { SpringBoneSolver } from './refereeKinematics.ts';
import type { SolvedRefereePose } from './refereeKinematics.ts';
import {
  applyBodyPsdToMeshes,
  applyDualQuaternionSkinning,
  applySkinSubsurfaceShader,
  computeBodyPsdWeights,
  createDqsDepthMaterial,
} from './skinningShaders.ts';

const CONTACT_SHADOW_SIZE = 0.74;

interface MatSpec {
  readonly color: number;
  readonly texturedColor?: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly sheen?: number;
  readonly sheenColor?: number;
  readonly sheenRoughness?: number;
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
  readonly shininess?: number;
  readonly envMapIntensity: number;
}

const REFEREE_MAT_SPECS: Readonly<Record<string, MatSpec>> = {
  waistcoat: {
    color: 0x222630,
    texturedColor: 0xffffff,
    roughness: 0.82,
    metalness: 0.0,
    sheen: 0.48,
    sheenColor: 0x626b80,
    sheenRoughness: 0.56,
    shininess: 22,
    envMapIntensity: 0.3,
  },
  lapel: {
    color: 0x101218,
    texturedColor: 0x303440,
    roughness: 0.34,
    metalness: 0.06,
    sheen: 0.42,
    sheenColor: 0x6b7488,
    sheenRoughness: 0.34,
    shininess: 52,
    envMapIntensity: 0.48,
  },
  blouse: {
    color: 0xe6e2da,
    texturedColor: 0xe2ded6,
    roughness: 0.84,
    metalness: 0.0,
    sheen: 0.1,
    sheenColor: 0xe8e4dc,
    sheenRoughness: 0.78,
    shininess: 14,
    envMapIntensity: 0.18,
  },
  collarTie: {
    color: 0xe6e2da,
    texturedColor: 0xffffff,
    roughness: 0.72,
    metalness: 0.0,
    sheen: 0.14,
    sheenColor: 0xe8e4dc,
    sheenRoughness: 0.62,
    shininess: 32,
    envMapIntensity: 0.24,
  },
  bowtie: {
    color: 0x7c1524,
    texturedColor: 0x8e1b2c,
    roughness: 0.32,
    metalness: 0.06,
    sheen: 0.46,
    sheenColor: 0xd45a6c,
    sheenRoughness: 0.3,
    shininess: 56,
    envMapIntensity: 0.5,
  },
  trousers: {
    color: 0x1c1e26,
    texturedColor: 0xffffff,
    roughness: 0.84,
    metalness: 0.0,
    sheen: 0.3,
    sheenColor: 0x525868,
    sheenRoughness: 0.64,
    shininess: 16,
    envMapIntensity: 0.24,
  },
  shoes: {
    color: 0x121014,
    texturedColor: 0xffffff,
    roughness: 0.28,
    metalness: 0.06,
    clearcoat: 0.45,
    clearcoatRoughness: 0.22,
    shininess: 78,
    envMapIntensity: 0.62,
  },
  glove: {
    color: 0xe4e0d8,
    texturedColor: 0xe6e2da,
    roughness: 0.86,
    metalness: 0.0,
    sheen: 0.14,
    sheenColor: 0xeae6de,
    sheenRoughness: 0.78,
    shininess: 12,
    envMapIntensity: 0.18,
  },
  skin: {
    color: 0xedc1a3,
    texturedColor: 0xffffff,
    roughness: 0.6,
    metalness: 0.0,
    sheen: 0.2,
    sheenColor: 0xffcbb0,
    sheenRoughness: 0.72,
    shininess: 16,
    envMapIntensity: 0.24,
  },
  lip: {
    color: 0xc95a62,
    texturedColor: 0xffffff,
    roughness: 0.4,
    metalness: 0.0,
    shininess: 40,
    envMapIntensity: 0.32,
  },
  hair: {
    color: 0x241612,
    texturedColor: 0xffffff,
    roughness: 0.68,
    metalness: 0.0,
    sheen: 0.14,
    sheenColor: 0x6c4e3e,
    sheenRoughness: 0.62,
    shininess: 24,
    envMapIntensity: 0.24,
  },
  eye: {
    color: 0xf6f5f0,
    texturedColor: 0xffffff,
    roughness: 0.12,
    metalness: 0.0,
    clearcoat: 0.78,
    clearcoatRoughness: 0.08,
    shininess: 96,
    envMapIntensity: 0.42,
  },
  eyebrow: {
    color: 0x241612,
    texturedColor: 0x3b2a22,
    roughness: 0.7,
    metalness: 0.0,
    shininess: 14,
    envMapIntensity: 0.2,
  },
  eyelash: {
    color: 0x16100e,
    texturedColor: 0x221815,
    roughness: 0.6,
    metalness: 0.0,
    shininess: 18,
    envMapIntensity: 0.2,
  },
  eyeWhite: { color: 0xf6f5f0, roughness: 0.14, metalness: 0.0, shininess: 90, envMapIntensity: 0.72 },
  iris: { color: 0x39506b, roughness: 0.14, metalness: 0.0, shininess: 100, envMapIntensity: 0.78 },
  pupil: { color: 0x0a0a0c, roughness: 0.08, metalness: 0.0, shininess: 120, envMapIntensity: 0.82 },
  brass: { color: 0xd9b052, roughness: 0.25, metalness: 0.88, shininess: 110, envMapIntensity: 0.76 },
  rackWood: { color: 0x4d2817, roughness: 0.38, metalness: 0.04, shininess: 54, envMapIntensity: 0.45 },
};

function createRefereeMaterial(
  name: string,
  tier: MaterialTier,
  uniforms: BayerFadeUniforms,
  textures: PbrTextureBundle | null,
  skinned: boolean,
): THREE.Material {
  const spec = REFEREE_MAT_SPECS[name] ?? REFEREE_MAT_SPECS.waistcoat;
  const hasMap = Boolean(textures?.map);
  const color = hasMap ? (spec.texturedColor ?? 0xffffff) : spec.color;
  const side = textures?.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  const alphaTest = textures?.alphaTest ?? 0;
  const isSkin = name === 'skin';

  let mat: THREE.Material;
  if (tier === 'fast') {
    mat =
      spec.metalness > 0.3 || (spec.shininess ?? 0) >= 34
        ? new THREE.MeshPhongMaterial({
            color,
            map: textures?.map ?? null,
            specular: spec.metalness > 0.3 ? 0xffeeb4 : 0x3a3a3e,
            shininess: spec.shininess ?? 42,
            alphaTest,
            side,
          })
        : new THREE.MeshLambertMaterial({
            color,
            map: textures?.map ?? null,
            alphaTest,
            side,
          });
  } else if (tier === 'standard' || (spec.sheen === undefined && spec.clearcoat === undefined)) {
    mat = new THREE.MeshStandardMaterial({
      color,
      map: textures?.map ?? null,
      normalMap: textures?.normalMap ?? null,
      normalScale: textures?.normalScale.clone() ?? new THREE.Vector2(1, 1),
      roughnessMap: textures?.roughnessMap ?? null,
      metalnessMap: textures?.metalnessMap ?? null,
      aoMap: textures?.aoMap ?? null,
      aoMapIntensity: textures?.aoMapIntensity ?? 0.75,
      roughness: textures?.roughnessMap ? 1.0 : spec.roughness,
      metalness: spec.metalness,
      envMapIntensity: spec.envMapIntensity,
      alphaTest,
      side,
    });
  } else {
    mat = new THREE.MeshPhysicalMaterial({
      color,
      map: textures?.map ?? null,
      normalMap: textures?.normalMap ?? null,
      normalScale: textures?.normalScale.clone() ?? new THREE.Vector2(1, 1),
      roughnessMap: textures?.roughnessMap ?? null,
      metalnessMap: textures?.metalnessMap ?? null,
      aoMap: textures?.aoMap ?? null,
      aoMapIntensity: textures?.aoMapIntensity ?? 0.75,
      roughness: textures?.roughnessMap ? 1.0 : spec.roughness,
      metalness: spec.metalness,
      envMapIntensity: spec.envMapIntensity,
      sheen: spec.sheen ?? 0,
      sheenColor: new THREE.Color(spec.sheenColor ?? 0xffffff),
      sheenRoughness: spec.sheenRoughness ?? 0.6,
      clearcoat: spec.clearcoat ?? 0,
      clearcoatRoughness: spec.clearcoatRoughness ?? 0.25,
      alphaTest,
      side,
    });
  }

  if (skinned) {
    applyDualQuaternionSkinning(mat, { cacheTag: `ref-${tier}` });
  }
  if (isSkin && tier === 'physical') {
    applySkinSubsurfaceShader(mat, {
      strength: 0.44,
      warmTint: [1.0, 0.44, 0.29],
      bounceFill: 0.17,
      cacheTag: 'ref-skin',
    });
  }
  return applyBayerDitherShader(mat, uniforms, tier);
}

function createContactShadowTex(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const n = 64;
  const c = document.createElement('canvas');
  c.width = n;
  c.height = n;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    const ny = ((y + 0.5) / n) * 2 - 1;
    for (let x = 0; x < n; x++) {
      const nx = ((x + 0.5) / n) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const t = Math.min(1, Math.max(0, (r - 0.14) / 0.82));
      const s = 1 - t * t * (3 - 2 * t);
      const i = (y * n + x) * 4;
      img.data[i] = 5;
      img.data[i + 1] = 5;
      img.data[i + 2] = 8;
      img.data[i + 3] = Math.round(255 * 0.58 * s * s);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildTriangleGeometry(style: TriangleStyle, ballR: number): THREE.BufferGeometry {
  const pitch = 2 * ballR + 0.0005;
  const rowStep = (pitch * Math.sqrt(3)) / 2;
  const barW = Math.max(0.011, ballR * 0.42);
  const barH = Math.max(0.026, ballR * 1.15);

  let verts: [number, number][];
  if (style === 'diamond9' || style === 'diamond4') {
    const halfLen = style === 'diamond9' ? rowStep * 2 + ballR * 1.45 : rowStep * 1.5 + ballR * 1.35;
    const halfLat = style === 'diamond9' ? pitch * 1.55 + ballR * 0.9 : pitch * 1.05 + ballR * 0.85;
    verts = [
      [-halfLen, 0],
      [0, halfLat],
      [halfLen, 0],
      [0, -halfLat],
    ];
  } else {
    const rows = style === 'triangle15' ? 5 : 3;
    const apexX = -((rows - 1) * rowStep) * 0.5 - ballR * 1.45;
    const baseX = (rows - 1) * rowStep * 0.5 + ballR * 1.35;
    const halfLat = (rows - 1) * pitch * 0.5 + ballR * 1.45;
    verts = [
      [apexX, 0],
      [baseX, -halfLat],
      [baseX, halfLat],
    ];
  }

  const shape = new THREE.Shape();
  shape.moveTo(verts[0][0], verts[0][1]);
  for (let i = 1; i < verts.length; i++) shape.lineTo(verts[i][0], verts[i][1]);
  shape.closePath();

  const holeScale = 1 - barW / Math.max(0.06, ballR * 3.5);
  const hole = new THREE.Path();
  hole.moveTo(verts[0][0] * holeScale, verts[0][1] * holeScale);
  for (let i = 1; i < verts.length; i++) {
    hole.lineTo(verts[i][0] * holeScale, verts[i][1] * holeScale);
  }
  hole.closePath();
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: barH,
    bevelEnabled: true,
    bevelThickness: 0.002,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, barH, 0);
  geo.computeVertexNormals();
  return geo;
}

export interface RefereeApplyOptions {
  readonly fade: number;
  readonly dt: number;
}

export class RefereeView {
  readonly group = new THREE.Group();
  private readonly fadeUniforms: BayerFadeUniforms = { uFade: { value: 0 } };
  private readonly bodyMount = new THREE.Group();
  private readonly triangleGroup = new THREE.Group();
  private readonly triangleMeshes = new Map<TriangleStyle, THREE.Mesh>();
  private readonly contactShadow: THREE.Mesh;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;
  private readonly contactShadowTex: THREE.Texture | null;
  private readonly dqsDepthMaterial = applyBayerDitherShader(
    createDqsDepthMaterial('referee-depth'),
    this.fadeUniforms,
    'depth',
  );

  private tier: MaterialTier;
  private quality: QualityName;
  private castShadowsAllowed: boolean;
  private effectiveCastShadow = false;
  private ballR = 0.02625;
  private currentEnvMap: THREE.Texture | null = null;

  private asset: RiggedRefereeAsset | null = null;
  private springSolver: SpringBoneSolver | null = null;
  private assetMaterials: THREE.Material[] = [];
  private rackWoodMat: THREE.Material;
  private loadingPromise: Promise<void> | null = null;
  private fallbackMesh: THREE.Mesh;
  private shadowSalt = 0;
  private disposed = false;

  constructor(tier: MaterialTier = 'physical', _textureScale: 0.5 | 1 = 1, quality: QualityName = 'high') {
    this.group.name = 'referee';
    this.group.visible = false;
    this.tier = tier;
    this.quality = quality;
    this.castShadowsAllowed = shouldAvatarCastShadow(quality);

    this.group.add(this.bodyMount);
    this.group.add(this.triangleGroup);

    this.rackWoodMat = createRefereeMaterial('rackWood', tier, this.fadeUniforms, null, false);
    this.rebuildTriangleMeshes();

    const fallbackGeo = new THREE.CapsuleGeometry(0.11, 0.9, 6, 12);
    const fallbackMat = createRefereeMaterial('waistcoat', tier, this.fadeUniforms, null, false);
    this.fallbackMesh = new THREE.Mesh(fallbackGeo, fallbackMat);
    this.fallbackMesh.position.set(0, -BED_HEIGHT + 0.85, 0);
    this.bodyMount.add(this.fallbackMesh);

    this.contactShadowTex = createContactShadowTex();
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.62,
      color: 0x050508,
    });
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(CONTACT_SHADOW_SIZE, CONTACT_SHADOW_SIZE).rotateX(-Math.PI / 2),
      this.contactShadowMat,
    );
    this.contactShadow.position.y = -BED_HEIGHT + 0.002;
    this.contactShadow.renderOrder = 1;
    this.group.add(this.contactShadow);
  }

  private rebuildTriangleMeshes(): void {
    for (const m of this.triangleMeshes.values()) {
      this.triangleGroup.remove(m);
      m.geometry.dispose();
    }
    this.triangleMeshes.clear();
    const styles: readonly TriangleStyle[] = ['triangle15', 'diamond9', 'triangle6', 'diamond4'];
    for (const style of styles) {
      const geo = buildTriangleGeometry(style, this.ballR);
      const mesh = new THREE.Mesh(geo, this.rackWoodMat);
      mesh.castShadow = this.effectiveCastShadow;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.triangleMeshes.set(style, mesh);
      this.triangleGroup.add(mesh);
    }
  }

  private bindAsset(nextAsset: RiggedRefereeAsset): void {
    if (this.disposed) {
      nextAsset.dispose();
      return;
    }
    if (this.asset) {
      this.bodyMount.remove(this.asset.root);
      this.asset.dispose();
    }
    this.fallbackMesh.visible = false;
    this.asset = nextAsset;
    this.springSolver = new SpringBoneSolver(nextAsset);
    this.springSolver.reset(nextAsset.root);
    this.bodyMount.add(nextAsset.root);
    this.rebuildAssetMaterials();
  }

  private rebuildAssetMaterials(): void {
    if (!this.asset) return;
    for (const m of this.assetMaterials) m.dispose();
    this.assetMaterials = [];
    const byKey = new Map<string, THREE.Material>();

    for (const mesh of this.asset.skinnedMeshes) {
      const matName = String(mesh.userData.vrmMaterialName || mesh.userData.refereeMaterialName || 'waistcoat');
      const texBundle = this.asset.meshTextures.get(mesh) ?? null;
      const cacheKey = `${matName}|${texBundle?.map?.uuid ?? 'none'}|${texBundle?.alphaTest ?? 0}`;
      let mat = byKey.get(cacheKey);
      if (!mat) {
        mat = createRefereeMaterial(matName, this.tier, this.fadeUniforms, texBundle, true);
        if (mat instanceof THREE.MeshStandardMaterial && this.currentEnvMap && this.tier !== 'fast') {
          mat.envMap = this.currentEnvMap;
          mat.needsUpdate = true;
        }
        byKey.set(cacheKey, mat);
        this.assetMaterials.push(mat);
      }
      mesh.material = mat;
      mesh.customDepthMaterial = this.dqsDepthMaterial;
      const isAlphaCard = (texBundle?.alphaTest ?? 0) > 0;
      mesh.userData.skipShadowCast = isAlphaCard;
      mesh.castShadow = this.effectiveCastShadow && !isAlphaCard;
      mesh.receiveShadow = true;
    }
  }

  ensureLoaded(url: string = REFEREE_MODEL_URL): Promise<void> {
    if (this.asset) return Promise.resolve();
    if (!this.loadingPromise) {
      this.loadingPromise = loadRiggedReferee(url)
        .then((asset) => {
          this.bindAsset(asset);
        })
        .catch(() => {
          this.loadingPromise = null;
        });
    }
    return this.loadingPromise;
  }

  async loadFromBuffer(buffer: ArrayBuffer): Promise<void> {
    const asset = await parseRefereeGlbBuffer(buffer);
    this.bindAsset(asset);
  }

  isAssetLoaded(): boolean {
    return this.asset !== null;
  }

  getSkinnedMeshes(): readonly THREE.SkinnedMesh[] {
    return this.asset?.skinnedMeshes ?? [];
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
    if (!visible) {
      this.shadowSalt = 0;
    }
  }

  isVisible(): boolean {
    return this.group.visible;
  }

  setBallRadius(ballR: number): void {
    if (!(ballR > 0) || Math.abs(ballR - this.ballR) < 1e-6) return;
    this.ballR = ballR;
    this.rebuildTriangleMeshes();
  }

  applyPose(pose: SolvedRefereePose, options: RefereeApplyOptions): void {
    const fade = Math.min(1, Math.max(0, options.fade));
    this.fadeUniforms.uFade.value = fade;

    const wantShadow = this.castShadowsAllowed && fade <= SHADOW_FADE_CUTOFF;
    if (wantShadow !== this.effectiveCastShadow) {
      this.effectiveCastShadow = wantShadow;
      if (this.asset) {
        for (const m of this.asset.skinnedMeshes) {
          m.castShadow = wantShadow && m.userData.skipShadowCast !== true;
        }
      }
      for (const m of this.triangleMeshes.values()) m.castShadow = wantShadow;
      this.fallbackMesh.castShadow = wantShadow;
    }

    this.contactShadow.position.set(pose.rootPos.x, -BED_HEIGHT + 0.002, pose.rootPos.z);
    this.contactShadowMat.opacity = 0.62 * (1 - fade);
    this.contactShadow.visible = fade < 0.96;

    if (this.asset) {
      const worldQ = {} as Record<HumanoidBoneName, THREE.Quaternion>;
      for (const name of HUMANOID_BONES) {
        const binding = this.asset.humanoidBones.get(name);
        if (!binding) continue;
        const targetW = pose.boneWorldQuat[name].clone().multiply(binding.solverToBindQuat).normalize();
        worldQ[name] = targetW;
        const parentName = HUMANOID_PARENTS[name];
        if (!parentName) {
          binding.bone.position.copy(pose.rootPos);
          binding.bone.quaternion.copy(targetW);
        } else {
          const parentW = worldQ[parentName] ?? pose.boneWorldQuat[parentName];
          binding.bone.position.copy(binding.restLocalPos);
          binding.bone.quaternion.copy(parentW).invert().multiply(targetW).normalize();
        }
      }

      const applyExpr = (
        list: readonly { mesh: THREE.SkinnedMesh; index: number; weight: number }[],
        val: number,
      ): void => {
        for (const b of list) {
          if (b.mesh.morphTargetInfluences && b.index < b.mesh.morphTargetInfluences.length) {
            b.mesh.morphTargetInfluences[b.index] = val * b.weight;
          }
        }
      };
      applyExpr(this.asset.expressions.blink, pose.expressions.blink);
      applyExpr(this.asset.expressions.smile, pose.expressions.smile);
      applyExpr(this.asset.expressions.attentive, pose.expressions.attentive);
      const exprExtra = pose.expressions as Partial<
        Record<'browDown' | 'cheekSquint' | 'blinkLeft' | 'blinkRight' | 'jawOpen', number>
      >;
      if (exprExtra.browDown !== undefined) applyExpr(this.asset.expressions.browDown, exprExtra.browDown);
      if (exprExtra.cheekSquint !== undefined) applyExpr(this.asset.expressions.cheekSquint, exprExtra.cheekSquint);
      if (exprExtra.blinkLeft !== undefined) applyExpr(this.asset.expressions.blinkLeft, exprExtra.blinkLeft);
      if (exprExtra.blinkRight !== undefined) applyExpr(this.asset.expressions.blinkRight, exprExtra.blinkRight);

      applyBodyPsdToMeshes(this.asset.psdBindings, computeBodyPsdWeights(pose));

      this.asset.root.updateMatrixWorld(true);
      this.springSolver?.step(this.asset.root, options.dt, this.quality !== 'low');
    } else {
      this.fallbackMesh.position.set(pose.rootPos.x, -BED_HEIGHT + 0.85, pose.rootPos.z);
      this.fallbackMesh.quaternion.copy(pose.boneWorldQuat.hips);
    }

    this.triangleGroup.visible = pose.triangleProp.visible;
    if (pose.triangleProp.visible) {
      this.triangleGroup.position.copy(pose.triangleProp.pos);
      this.triangleGroup.quaternion.copy(pose.triangleProp.quat);
      for (const [style, mesh] of this.triangleMeshes) {
        mesh.visible = style === pose.triangleProp.style;
      }
    }

    const r = pose.rootPos;
    const h = pose.boneWorldPos.head;
    const lh = pose.boneWorldPos.leftHand;
    const rh = pose.boneWorldPos.rightHand;
    const raw =
      (Math.round(r.x * 50) * 73856093) ^
      (Math.round(r.z * 50) * 19349663) ^
      (Math.round(h.x * 50) * 83492791) ^
      (Math.round((lh.x + rh.x) * 50) * 2971215073) ^
      (pose.triangleProp.visible ? 131071 : 0);
    this.shadowSalt = this.effectiveCastShadow ? raw >>> 0 || 1 : 0;
  }

  getBoneWorldPosition(name: HumanoidBoneName, out = new THREE.Vector3()): THREE.Vector3 | null {
    const b = this.asset?.humanoidBones.get(name)?.bone;
    if (!b) return null;
    this.asset!.root.updateMatrixWorld(true);
    return b.getWorldPosition(out);
  }

  getBoneLocalQuaternion(name: HumanoidBoneName, out = new THREE.Quaternion()): THREE.Quaternion | null {
    const b = this.asset?.humanoidBones.get(name)?.bone;
    return b ? out.copy(b.quaternion) : null;
  }

  getShadowSalt(): number {
    return this.group.visible ? this.shadowSalt : 0;
  }

  getQuality(): QualityName {
    return this.quality;
  }

  isSpringEnabled(): boolean {
    return this.quality !== 'low';
  }

  resetPoseState(): void {
    this.shadowSalt = 0;
    this.springSolver?.invalidate();
  }

  applyQuality(tier: MaterialTier, _textureScale: 0.5 | 1, quality: QualityName): void {
    this.quality = quality;
    this.castShadowsAllowed = shouldAvatarCastShadow(quality);
    if (tier !== this.tier) {
      this.tier = tier;
      const oldWood = this.rackWoodMat;
      this.rackWoodMat = createRefereeMaterial('rackWood', tier, this.fadeUniforms, null, false);
      for (const m of this.triangleMeshes.values()) m.material = this.rackWoodMat;
      oldWood.dispose();

      const oldFb = this.fallbackMesh.material as THREE.Material;
      this.fallbackMesh.material = createRefereeMaterial('waistcoat', tier, this.fadeUniforms, null, false);
      oldFb.dispose();

      this.rebuildAssetMaterials();
    }
    const wantShadow = this.castShadowsAllowed && this.fadeUniforms.uFade.value <= SHADOW_FADE_CUTOFF;
    this.effectiveCastShadow = wantShadow;
    if (this.asset) {
      for (const m of this.asset.skinnedMeshes) {
        m.castShadow = wantShadow && m.userData.skipShadowCast !== true;
      }
    }
    for (const m of this.triangleMeshes.values()) m.castShadow = wantShadow;
    this.fallbackMesh.castShadow = wantShadow;
    if (!wantShadow) this.shadowSalt = 0;
    if (quality === 'low' && this.asset && this.springSolver) {
      this.springSolver.step(this.asset.root, 0, false);
    }
  }

  getEnvMaterials(): THREE.MeshStandardMaterial[] {
    if (this.tier === 'fast') return [];
    const out: THREE.MeshStandardMaterial[] = [];
    for (const m of this.assetMaterials) {
      if (m instanceof THREE.MeshStandardMaterial) out.push(m);
    }
    if (this.rackWoodMat instanceof THREE.MeshStandardMaterial) out.push(this.rackWoodMat);
    return out;
  }

  setEnvMap(tex: THREE.Texture | null): void {
    this.currentEnvMap = tex;
    for (const m of this.getEnvMaterials()) {
      if (m.envMap !== tex) {
        m.envMap = tex;
        m.needsUpdate = true;
      }
    }
  }

  clearEnvMap(): void {
    this.setEnvMap(null);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.asset) {
      this.asset.dispose();
      this.asset = null;
    }
    for (const m of this.assetMaterials) m.dispose();
    this.assetMaterials = [];
    this.dqsDepthMaterial.dispose();
    for (const m of this.triangleMeshes.values()) m.geometry.dispose();
    this.triangleMeshes.clear();
    this.rackWoodMat.dispose();
    this.fallbackMesh.geometry.dispose();
    (this.fallbackMesh.material as THREE.Material).dispose();
    this.contactShadow.geometry.dispose();
    this.contactShadowMat.dispose();
    this.contactShadowTex?.dispose();
  }
}
