import * as THREE from 'three';

import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import { evaluateSmokePhase } from '../../shared/disruption.ts';
import {
  applyCigaretteBrand,
  applyCigaretteLength,
  buildBrandCigaretteGroup,
  disposeCigaretteProp,
} from './disruptionEffects.ts';
import type { CigarettePropHandles } from './disruptionEffects.ts';
import type { MaterialTier } from './engine.ts';

export interface SmokeViewmodelUpdateInput {
  camera: THREE.Camera;
  visible: boolean;
  brandId: CigaretteBrandId;
  lengthNorm: number;
  stubbedOut: boolean;
  smokeElapsedSec: number | null;
  aimingBlend: number;
  timeSec: number;
}

const MOUTH_IDLE_POS = new THREE.Vector3(-0.054, -0.048, -0.135);
const MOUTH_AIM_POS = new THREE.Vector3(-0.064, -0.048, -0.165);
const HAND_LOWER_OFFSET = new THREE.Vector3(-0.012, -0.004, -0.022);

const MOUTH_IDLE_EULER = new THREE.Euler(-Math.PI * 0.485, -0.16, 0.08, 'YXZ');
const HAND_LOWER_EULER = new THREE.Euler(-Math.PI * 0.34, -0.42, 0.24, 'YXZ');

const MOUTH_IDLE_QUAT = new THREE.Quaternion().setFromEuler(MOUTH_IDLE_EULER);
const HAND_LOWER_QUAT = new THREE.Quaternion().setFromEuler(HAND_LOWER_EULER);

export class SmokeViewmodel {
  readonly group = new THREE.Group();
  private materialTier: MaterialTier;
  private cigarette: CigarettePropHandles;
  private readonly fingerGroup = new THREE.Group();
  private skinMat: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly targetPos = new THREE.Vector3();
  private readonly targetQuat = new THREE.Quaternion();
  private readonly fingerOrigin = new THREE.Vector3(-0.18, -0.18, -0.16);
  private readonly pinchOffset = new THREE.Vector3(-0.012, -0.008, -0.018);
  private readonly pinchTarget = new THREE.Vector3();

  constructor(tier: MaterialTier = 'physical', brandId: CigaretteBrandId = 'hongtashan') {
    this.materialTier = tier;
    this.group.name = 'smoke-viewmodel';
    this.group.visible = false;

    this.cigarette = buildBrandCigaretteGroup(brandId, tier);
    this.cigarette.root.scale.setScalar(0.62);
    this.group.add(this.cigarette.root);

    this.skinMat =
      tier === 'fast'
        ? new THREE.MeshLambertMaterial({ color: 0xd4a484 })
        : new THREE.MeshStandardMaterial({ color: 0xd4a484, roughness: 0.72, metalness: 0.0 });
    this.buildFingers();
    this.group.add(this.fingerGroup);
  }

  private buildFingers(): void {
    this.fingerGroup.name = 'smoke-viewmodel-fingers';
    const indexGeo = new THREE.CapsuleGeometry(0.0072, 0.052, 6, 12);
    const middleGeo = new THREE.CapsuleGeometry(0.0070, 0.056, 6, 12);
    const palmGeo = new THREE.CapsuleGeometry(0.018, 0.068, 6, 12);
    this.geometries.push(indexGeo, middleGeo, palmGeo);

    const indexFinger = new THREE.Mesh(indexGeo, this.skinMat);
    indexFinger.position.set(0.006, 0.004, 0.012);
    indexFinger.rotation.set(-0.78, 0.16, 0.54);

    const middleFinger = new THREE.Mesh(middleGeo, this.skinMat);
    middleFinger.position.set(-0.006, -0.006, 0.016);
    middleFinger.rotation.set(-0.74, 0.22, 0.48);

    const palm = new THREE.Mesh(palmGeo, this.skinMat);
    palm.position.set(-0.022, -0.044, 0.036);
    palm.rotation.set(-0.55, 0.25, 0.52);

    this.fingerGroup.add(indexFinger, middleFinger, palm);
    this.fingerGroup.visible = false;
  }

  applyQuality(tier: MaterialTier): void {
    if (this.materialTier === tier) return;
    this.materialTier = tier;
    const prevBrand = this.cigarette.brandId;
    this.group.remove(this.cigarette.root);
    disposeCigaretteProp(this.cigarette);
    this.cigarette = buildBrandCigaretteGroup(prevBrand, tier);
    this.cigarette.root.scale.setScalar(0.62);
    this.group.add(this.cigarette.root);

    const prevSkin = this.skinMat;
    this.skinMat =
      tier === 'fast'
        ? new THREE.MeshLambertMaterial({ color: 0xd4a484 })
        : new THREE.MeshStandardMaterial({ color: 0xd4a484, roughness: 0.72, metalness: 0.0 });
    for (const child of this.fingerGroup.children) {
      if (child instanceof THREE.Mesh) {
        child.material = this.skinMat;
      }
    }
    prevSkin.dispose();
  }

  getEnvMaterials(): THREE.MeshStandardMaterial[] {
    const out: THREE.MeshStandardMaterial[] = [];
    if (this.cigarette.bandMat instanceof THREE.MeshStandardMaterial) out.push(this.cigarette.bandMat);
    if (this.skinMat instanceof THREE.MeshStandardMaterial) out.push(this.skinMat);
    return out;
  }

  update(input: SmokeViewmodelUpdateInput): void {
    const { camera, visible, brandId, lengthNorm, stubbedOut, smokeElapsedSec, aimingBlend, timeSec } = input;
    if (!visible || stubbedOut || lengthNorm <= 0.05) {
      this.group.visible = false;
      this.fingerGroup.visible = false;
      return;
    }

    this.group.visible = true;
    this.group.position.copy(camera.position);
    this.group.quaternion.copy(camera.quaternion);

    applyCigaretteBrand(this.cigarette, brandId);

    const phase = smokeElapsedSec !== null ? evaluateSmokePhase(smokeElapsedSec) : null;
    const inhaling = phase ? phase.inhaleGlow > 0.08 : false;
    const emberGlow = phase ? Math.max(0.18, phase.inhaleGlow) : 0.16 + 0.05 * Math.sin(timeSec * 2.1);
    applyCigaretteLength(this.cigarette, lengthNorm, inhaling, emberGlow);

    const aimT = Math.min(1, Math.max(0, aimingBlend));
    this.targetPos.copy(MOUTH_IDLE_POS).lerp(MOUTH_AIM_POS, aimT);
    this.targetPos.y += Math.sin(timeSec * 1.9) * 0.0012;
    this.targetPos.x += Math.cos(timeSec * 1.4) * 0.0008;
    this.targetQuat.copy(MOUTH_IDLE_QUAT);

    if (phase && phase.totalT > 0 && phase.totalT < 1) {
      const cigHandT = phase.cigInHandWeight;
      this.targetPos.addScaledVector(HAND_LOWER_OFFSET, cigHandT);
      this.targetQuat.slerp(HAND_LOWER_QUAT, cigHandT);

      const handPresence = Math.max(phase.handToMouthWeight, phase.handLowerHoldWeight);
      if (handPresence > 0.02) {
        this.fingerGroup.visible = true;
        this.pinchTarget.copy(this.targetPos).add(this.pinchOffset);
        this.fingerGroup.position.copy(this.fingerOrigin).lerp(this.pinchTarget, handPresence);
        this.fingerGroup.quaternion.copy(this.targetQuat);
      } else {
        this.fingerGroup.visible = false;
      }
    } else {
      this.fingerGroup.visible = false;
    }

    this.cigarette.root.position.copy(this.targetPos);
    this.cigarette.root.quaternion.copy(this.targetQuat);
    this.group.updateMatrixWorld(true);
  }

  getMouthEmitterWorldPos(camera: THREE.Camera, out = new THREE.Vector3()): THREE.Vector3 {
    out.set(-0.045, -0.048, -0.22).applyQuaternion(camera.quaternion).add(camera.position);
    return out;
  }

  dispose(): void {
    this.group.remove(this.cigarette.root);
    disposeCigaretteProp(this.cigarette);
    for (const g of this.geometries) g.dispose();
    this.skinMat.dispose();
  }
}
