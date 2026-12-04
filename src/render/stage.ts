import * as THREE from 'three';

import type { CueStyleId, HandGestureId } from '../../shared/progression.ts';
import { TABLE_SPECS, VARIANTS, getVariant } from '../../shared/variants.ts';
import type { GameVariant, VariantSpec } from '../../shared/variants.ts';
import { AvatarPool } from './avatarMesh.ts';
import { BallsView } from './ballsMesh.ts';
import { BridgeHandView } from './bridgeHand.ts';
import { disposeCueSurfaceMapCache } from './cueMaps.ts';
import { CueView } from './cueMesh.ts';
import { CuePreviewBaker } from './cuePreview.ts';
import type { CuePreviewMap } from './cuePreview.ts';
import { TableEffects } from './effects.ts';
import type { Engine, MaterialTier, Quality, QualityName } from './engine.ts';
import { createMaterials, disposeMaterials, setLightLevel, setVariantUniforms } from './materials.ts';
import type { Materials } from './materials.ts';
import { BED_RADIANCE, LAMP_H, buildRoom } from './roomMesh.ts';
import type { Room } from './roomMesh.ts';
import { buildTable, disposeTable } from './tableMesh.ts';
import { labelTexture } from './textures.ts';

function inferQualityName(q: Quality): QualityName {
  if (q.shadowLamps >= 4) return 'ultra';
  if (q.shadowLamps >= 2) return 'high';
  if (q.shadowLamps >= 1 || q.materialTier === 'standard') return 'medium';
  return 'low';
}

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(54, 1, 0.02, 40);
  readonly room: Room;
  readonly balls: BallsView;
  readonly cue: CueView;
  readonly rivalCue: CueView;
  readonly bridgeHand: BridgeHandView;
  readonly avatars: AvatarPool;
  readonly effects: TableEffects;
  readonly rivalTag: THREE.Sprite;
  private readonly engine: Engine;
  private variant: VariantSpec = VARIANTS.snooker;
  private tableGroup: THREE.Group;
  private materials: Materials;
  private materialTier: MaterialTier;
  private textureScale: 0.5 | 1;
  private envMaterials: THREE.MeshStandardMaterial[] = [];
  private environment: THREE.WebGLRenderTarget | null = null;
  private envSize = 0;
  private cuePreviewBaker: CuePreviewBaker | null = null;

  constructor(engine: Engine) {
    this.engine = engine;
    const q = engine.quality;
    this.materialTier = q.materialTier;
    this.textureScale = q.textureScale;
    setVariantUniforms(this.variant);
    this.materials = createMaterials(q.materialTier, q.textureScale, this.variant.table.clothTheme);
    this.balls = new BallsView(q.materialTier, this.variant, q.textureScale);
    this.effects = new TableEffects(this.variant);
    setLightLevel(BED_RADIANCE);
    this.room = buildRoom(this.materials);
    this.tableGroup = buildTable(this.materials, this.variant.table);
    this.cue = new CueView(this.materialTier, this.textureScale);
    this.rivalCue = new CueView(this.materialTier, this.textureScale);
    this.cue.setBallRadius(this.variant.table.ballR);
    this.rivalCue.setBallRadius(this.variant.table.ballR);
    this.bridgeHand = new BridgeHandView(q.materialTier);
    this.avatars = new AvatarPool(this.materialTier, this.textureScale, inferQualityName(q));
    this.avatars.setBallRadius(this.variant.table.ballR);
    this.rivalTag = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0.85 }));
    this.rivalTag.scale.set(0.34, 0.085, 1);
    this.rivalTag.visible = false;
    this.scene.background = new THREE.Color(0x040404);
    this.scene.add(
      this.room.group, this.tableGroup, this.balls.group, this.cue.group, this.rivalCue.group,
      this.bridgeHand.group, this.avatars.group, this.effects.group, this.rivalTag,
    );
    this.collectEnvMaterials();
    this.applyQuality();
  }

  private swapSceneMaterials(nextMaterials: Materials): void {
    const oldMaterials = this.materials;
    this.materials = nextMaterials;
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const key = obj.userData.matKey as keyof Materials | undefined;
        if (key && key in nextMaterials) {
          obj.material = nextMaterials[key];
        }
      }
    });
    disposeMaterials(oldMaterials);
  }

  setVariant(variantId: GameVariant): void {
    const spec = getVariant(variantId);
    setVariantUniforms(spec);
    if (spec.id === this.variant.id) return;

    const themeChanged = spec.table.clothTheme !== this.variant.table.clothTheme;
    this.variant = spec;

    if (themeChanged) {
      const nextMaterials = createMaterials(this.materialTier, this.textureScale, spec.table.clothTheme);
      this.swapSceneMaterials(nextMaterials);
    }

    this.scene.remove(this.tableGroup);
    disposeTable(this.tableGroup);
    this.tableGroup = buildTable(this.materials, spec.table);
    this.scene.add(this.tableGroup);

    this.balls.setVariant(spec, this.textureScale);
    this.cue.setBallRadius(spec.table.ballR);
    this.rivalCue.setBallRadius(spec.table.ballR);
    this.avatars.setBallRadius(spec.table.ballR);
    this.effects.setVariant(spec);

    const q = this.engine.quality;
    this.configureLights(q);
    this.collectEnvMaterials();
    if (q.envMapSize > 0) {
      this.captureEnvironment(q.envMapSize);
    } else {
      for (const m of this.envMaterials) {
        if (m.envMap !== null) {
          m.envMap = null;
          m.needsUpdate = true;
        }
      }
    }
    this.engine.markShadowsDirty();
  }

  setCanopyVisible(visible: boolean): void {
    this.room.canopy.visible = visible;
  }

  setCueStyle(styleId: CueStyleId): void {
    if (this.cue.getStyle() === styleId) return;
    this.cue.setStyle(styleId);
    this.collectEnvMaterials();
    const envTex = this.environment?.texture ?? null;
    for (const m of this.cue.getEnvMaterials()) {
      m.envMap = envTex;
      m.needsUpdate = true;
    }
  }

  getCuePreviews(): CuePreviewMap {
    return this.cuePreviewBaker?.getCached() ?? {};
  }

  ensureCuePreviews(): CuePreviewMap {
    this.cuePreviewBaker ??= new CuePreviewBaker(this.engine.renderer);
    return this.cuePreviewBaker.ensureAll(this.materialTier, this.textureScale);
  }

  invalidateCuePreviews(): void {
    this.cuePreviewBaker?.invalidate();
    disposeCueSurfaceMapCache();
    this.cue.refreshMaterials();
    this.rivalCue.refreshMaterials();
    this.avatars.refreshMaterials();
    const nextMaterials = createMaterials(this.materialTier, this.textureScale, this.variant.table.clothTheme);
    this.swapSceneMaterials(nextMaterials);
    this.collectEnvMaterials();
    const q = this.engine.quality;
    if (q.envMapSize > 0 && !this.engine.isContextLost) {
      this.captureEnvironment(q.envMapSize);
    } else {
      const envTex = this.environment?.texture ?? null;
      for (const m of this.envMaterials) {
        if (m.envMap !== envTex) {
          m.envMap = envTex;
          m.needsUpdate = true;
        }
      }
    }
  }

  setHandGesture(gestureId: HandGestureId): void {
    this.bridgeHand.setGesture(gestureId);
  }

  setRivalName(name: string): void {
    const material = this.rivalTag.material;
    material.map?.dispose();
    material.map = labelTexture(name);
    material.needsUpdate = true;
  }

  applyQuality(): void {
    const q = this.engine.quality;
    let materialsRebuilt = false;

    if (q.materialTier !== this.materialTier || q.textureScale !== this.textureScale) {
      this.materialTier = q.materialTier;
      this.textureScale = q.textureScale;
      const nextMaterials = createMaterials(q.materialTier, q.textureScale, this.variant.table.clothTheme);
      this.swapSceneMaterials(nextMaterials);
      this.balls.setTier(q.materialTier, q.textureScale);
      this.cue.applyQuality(q.materialTier, q.textureScale);
      this.rivalCue.applyQuality(q.materialTier, q.textureScale);
      this.bridgeHand.applyQuality(q.materialTier);
      this.cuePreviewBaker?.invalidate();
      materialsRebuilt = true;
    }

    this.avatars.applyQuality(q.materialTier, q.textureScale, inferQualityName(q));
    this.balls.setContactShadowsVisible(q.materialTier !== 'physical');
    this.collectEnvMaterials();
    this.configureLights(q);

    if (q.envMapSize === 0) {
      if (this.environment) {
        this.environment.dispose();
        this.environment = null;
      }
      this.envSize = 0;
      this.scene.environment = null;
      this.avatars.clearEnvMap();
      for (const m of this.envMaterials) {
        if (m.envMap !== null) {
          m.envMap = null;
          m.needsUpdate = true;
        }
      }
    } else if (this.envSize !== q.envMapSize || materialsRebuilt || !this.environment) {
      this.captureEnvironment(q.envMapSize);
    }

    this.engine.setup(this.scene, this.camera);
    this.engine.markShadowsDirty();
  }

  refreshAvatarEnvMaterials(): void {
    this.collectEnvMaterials();
    const envTex = this.envSize > 0 && this.environment ? this.environment.texture : null;
    for (const m of this.avatars.getEnvMaterials()) {
      if (m.envMap !== envTex) {
        m.envMap = envTex;
        m.needsUpdate = true;
      }
    }
  }

  private collectEnvMaterials(): void {
    const list: THREE.MeshStandardMaterial[] = [];
    for (const m of [
      this.materials.rail,
      this.materials.body,
      this.materials.joyGold,
      this.materials.joyBadge,
      this.materials.brass,
      this.materials.cueWood,
      ...this.balls.getEnvMaterials(),
      ...this.cue.getEnvMaterials(),
      ...this.rivalCue.getEnvMaterials(),
      ...this.bridgeHand.getEnvMaterials(),
      ...this.avatars.getEnvMaterials(),
    ]) {
      if (m instanceof THREE.MeshStandardMaterial) list.push(m);
    }
    this.envMaterials = list;
  }

  /** Adds/removes lights in the scene graph so Three.js compiles shaders for the exact active light count. */
  private configureLights(q: Quality): void {
    const { group, lamps, lampBasePos, lampBaseIntensity, wallLights, hemi } = this.room;
    const xScale = this.variant.table.hl / TABLE_SPECS.snooker12.hl;

    let activeOrder: number[];
    let overridePos: Record<number, readonly [number, number]> | null = null;
    let intensityScale = 1;
    let angle = 1.2;
    let shadowFar = 3.4;

    if (q.activeLamps >= 6) {
      activeOrder = [0, 5, 2, 3, 1, 4];
    } else if (q.activeLamps >= 3) {
      activeOrder = [2, 0, 5];
      overridePos = { 2: [0, 0], 0: [-1.35, 0], 5: [1.35, 0] };
      intensityScale = 1.62;
      angle = 1.34;
      shadowFar = 3.8;
    } else {
      activeOrder = [0, 5];
      overridePos = { 0: [-1.05, 0], 5: [1.05, 0] };
      intensityScale = 2.0;
      angle = 1.34;
      shadowFar = 3.8;
    }

    const activeSet = new Set(activeOrder);
    lamps.forEach((lamp, i) => {
      if (!activeSet.has(i)) {
        lamp.castShadow = false;
        lamp.shadow.map?.dispose();
        lamp.shadow.map = null;
        if (lamp.parent === group) group.remove(lamp, lamp.target);
        return;
      }

      if (lamp.parent !== group) group.add(lamp, lamp.target);
      const [bx, z] = overridePos?.[i] ?? lampBasePos[i];
      const x = bx * xScale;
      lamp.position.set(x, LAMP_H, z);
      lamp.target.position.set(x, 0, z);
      lamp.target.updateMatrixWorld();
      lamp.angle = angle;
      lamp.intensity = lampBaseIntensity[i] * intensityScale;

      const casts = q.shadow > 0 && activeOrder.indexOf(i) < q.shadowLamps;
      lamp.castShadow = casts;
      if (casts) {
        lamp.shadow.camera.far = shadowFar;
        lamp.shadow.camera.updateProjectionMatrix();
        if (lamp.shadow.mapSize.x !== q.shadow) {
          lamp.shadow.mapSize.set(q.shadow, q.shadow);
          lamp.shadow.map?.dispose();
          lamp.shadow.map = null;
        }
      } else if (lamp.shadow.map) {
        lamp.shadow.map.dispose();
        lamp.shadow.map = null;
      }
    });

    for (const light of wallLights) {
      if (q.wallLights) {
        if (light.parent !== group) group.add(light);
      } else if (light.parent === group) {
        group.remove(light);
      }
    }

    if (q.wallLights) {
      hemi.intensity = 1.15;
      hemi.color.setHex(0x888076);
      hemi.groundColor.setHex(0x3c2c20);
    } else {
      hemi.intensity = 1.55;
      hemi.color.setHex(0x9a8f82);
      hemi.groundColor.setHex(0x523b2a);
    }
  }

  private captureEnvironment(size: number): void {
    const pmrem = new THREE.PMREMGenerator(this.engine.renderer);
    const hidden = [
      this.balls.group,
      this.cue.group,
      this.rivalCue.group,
      this.bridgeHand.group,
      this.avatars.group,
      this.effects.group,
      this.rivalTag,
    ];
    const was = hidden.map((o) => o.visible);
    const canopyWas = this.room.canopy.visible;
    for (const o of hidden) o.visible = false;
    this.room.canopy.visible = true;
    this.materials.glow.color.setRGB(1, 0.94, 0.82).multiplyScalar(5.2);
    this.scene.environment = null;
    for (const m of this.envMaterials) {
      if (m.envMap !== null) {
        m.envMap = null;
        m.needsUpdate = true;
      }
    }
    let target: THREE.WebGLRenderTarget;
    try {
      target = pmrem.fromScene(this.scene, 0, 0.03, 30, { size, position: new THREE.Vector3(0, 0.16, 0) });
    } finally {
      pmrem.dispose();
      this.materials.glow.color.setRGB(1, 0.96, 0.88).multiplyScalar(1.38);
      this.room.canopy.visible = canopyWas;
      hidden.forEach((o, i) => {
        o.visible = was[i];
      });
    }
    this.environment?.dispose();
    this.environment = target;
    this.envSize = size;
    for (const m of this.envMaterials) {
      m.envMap = target.texture;
      m.needsUpdate = true;
    }
  }
}
