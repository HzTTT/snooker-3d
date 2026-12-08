import * as THREE from 'three';

import { getChalkBrand, getClothStyle, resolveTableSpec } from '../../shared/equipment.ts';
import type { ChalkBrandId, ClothStyleId, RestStyleId, TableTierId } from '../../shared/equipment.ts';
import type { CueStyleId, HandGestureId } from '../../shared/progression.ts';
import { TABLE_SPECS, VARIANTS, getVariant } from '../../shared/variants.ts';
import type { ClothTheme, GameVariant, TableSpec, VariantSpec } from '../../shared/variants.ts';
import { AvatarPool } from './avatarMesh.ts';
import { BallsView } from './ballsMesh.ts';
import { BridgeHandView } from './bridgeHand.ts';
import { disposeCueSurfaceMapCache } from './cueMaps.ts';
import { CueView } from './cueMesh.ts';
import { CuePreviewBaker } from './cuePreview.ts';
import type { CuePreviewMap } from './cuePreview.ts';
import { DisruptionEffects } from './disruptionEffects.ts';
import { TableEffects } from './effects.ts';
import { VIEWMODEL_LAYER } from './engine.ts';
import type { Engine, MaterialTier, Quality, QualityName } from './engine.ts';
import { createMaterials, disposeMaterials, setLightLevel, setVariantUniforms } from './materials.ts';
import type { Materials } from './materials.ts';
import { RefereeView } from './refereeMesh.ts';
import { BED_RADIANCE, LAMP_H, buildRoom } from './roomMesh.ts';
import type { Room, TrophyRoomState } from './roomMesh.ts';
import { SmokeViewmodel } from './smokeViewmodel.ts';
import { buildTable, disposeTable, setTableChalkColor } from './tableMesh.ts';
import { labelTexture } from './textures.ts';

export type { TrophyRoomState } from './roomMesh.ts';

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
  readonly referee: RefereeView;
  readonly effects: TableEffects;
  readonly disruption: DisruptionEffects;
  readonly smokeViewmodel: SmokeViewmodel;
  readonly rivalTag: THREE.Sprite;
  private readonly engine: Engine;
  private variant: VariantSpec = VARIANTS.snooker;
  private tableTier: TableTierId = 'club';
  private clothStyle: ClothStyleId = 'variant_default';
  private activeTableSpec: TableSpec = VARIANTS.snooker.table;
  private activeClothTheme: ClothTheme = VARIANTS.snooker.table.clothTheme;
  private chalkBrand: ChalkBrandId = 'club_blue';
  private trophyRoomState: TrophyRoomState | null = null;
  private tableGroup: THREE.Group;
  private materials: Materials;
  private materialTier: MaterialTier;
  private textureScale: 0.5 | 1;
  private envMaterials: THREE.MeshStandardMaterial[] = [];
  private environment: THREE.WebGLRenderTarget | null = null;
  private envSize = 0;
  private cuePreviewBaker: CuePreviewBaker | null = null;
  private viewmodelCueLayer = false;
  private viewmodelHandLayer = false;
  private viewmodelSmokeLayer = false;
  private viewmodelActive = false;

  constructor(engine: Engine) {
    this.engine = engine;
    const q = engine.quality;
    this.materialTier = q.materialTier;
    this.textureScale = q.textureScale;
    setVariantUniforms(this.variant);
    this.materials = createMaterials(q.materialTier, q.textureScale, this.activeClothTheme);
    this.balls = new BallsView(q.materialTier, this.variant, q.textureScale);
    this.effects = new TableEffects(this.variant);
    this.disruption = new DisruptionEffects();
    this.smokeViewmodel = new SmokeViewmodel(this.materialTier);
    setLightLevel(BED_RADIANCE);
    this.room = buildRoom(this.materials, this.textureScale);
    this.tableGroup = buildTable(this.materials, this.activeTableSpec, getChalkBrand(this.chalkBrand).color);
    this.cue = new CueView(this.materialTier, this.textureScale);
    this.rivalCue = new CueView(this.materialTier, this.textureScale);
    this.cue.setBallRadius(this.activeTableSpec.ballR);
    this.rivalCue.setBallRadius(this.activeTableSpec.ballR);
    this.bridgeHand = new BridgeHandView(q.materialTier);
    this.avatars = new AvatarPool(this.materialTier, this.textureScale, inferQualityName(q));
    this.avatars.setBallRadius(this.variant.table.ballR);
    this.referee = new RefereeView(this.materialTier, this.textureScale, inferQualityName(q));
    this.referee.setBallRadius(this.variant.table.ballR);
    this.rivalTag = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0.85 }));
    this.rivalTag.scale.set(0.34, 0.085, 1);
    this.rivalTag.visible = false;
    this.scene.background = new THREE.Color(0x040404);
    this.scene.add(
      this.room.group,
      this.tableGroup,
      this.balls.group,
      this.cue.group,
      this.rivalCue.group,
      this.bridgeHand.group,
      this.avatars.group,
      this.referee.group,
      this.effects.group,
      this.disruption.group,
      this.smokeViewmodel.group,
      this.rivalTag,
    );
    this.collectEnvMaterials();
    this.engine.onResize((dpr) => {
      this.disruption.setPixelRatio(dpr);
      this.effects.setPixelRatio(dpr);
    });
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
    this.setTableConfig(variantId, this.tableTier, this.clothStyle);
  }

  setTableConfig(variantId: GameVariant, tableTier: TableTierId, clothStyle: ClothStyleId): void {
    const baseVariant = getVariant(variantId);
    const nextTableSpec = resolveTableSpec(variantId, tableTier);
    const nextClothTheme = getClothStyle(clothStyle).clothTheme ?? nextTableSpec.clothTheme;
    const effectiveVariant: VariantSpec =
      nextTableSpec === baseVariant.table ? baseVariant : { ...baseVariant, table: nextTableSpec };

    const variantChanged = baseVariant.id !== this.variant.id;
    const specChanged = nextTableSpec !== this.activeTableSpec || tableTier !== this.tableTier;
    const themeChanged = nextClothTheme !== this.activeClothTheme;

    this.tableTier = tableTier;
    this.clothStyle = clothStyle;
    setVariantUniforms(effectiveVariant);

    if (!variantChanged && !specChanged && !themeChanged) return;

    this.variant = effectiveVariant;
    this.activeTableSpec = nextTableSpec;
    this.activeClothTheme = nextClothTheme;

    if (themeChanged) {
      const nextMaterials = createMaterials(this.materialTier, this.textureScale, nextClothTheme);
      this.swapSceneMaterials(nextMaterials);
    }

    const q = this.engine.quality;
    if (variantChanged || specChanged) {
      this.scene.remove(this.tableGroup);
      disposeTable(this.tableGroup);
      this.tableGroup = buildTable(this.materials, nextTableSpec, getChalkBrand(this.chalkBrand).color);
      this.scene.add(this.tableGroup);

      if (variantChanged) {
        this.balls.setVariant(effectiveVariant, this.textureScale);
        this.cue.setBallRadius(nextTableSpec.ballR);
        this.rivalCue.setBallRadius(nextTableSpec.ballR);
        this.avatars.setBallRadius(nextTableSpec.ballR);
        this.referee.setBallRadius(nextTableSpec.ballR);
      }
      this.effects.setVariant(effectiveVariant);
      this.configureLights(q);
    }

    this.collectEnvMaterials();
    if (q.envMapSize > 0) {
      this.captureEnvironment(q.envMapSize);
    } else {
      this.referee.clearEnvMap();
      this.avatars.clearEnvMap();
      for (const m of this.envMaterials) {
        if (m.envMap !== null) {
          m.envMap = null;
          m.needsUpdate = true;
        }
      }
    }
    this.engine.markShadowsDirty();
  }

  setChalkBrand(chalkId: ChalkBrandId): void {
    this.chalkBrand = chalkId;
    const color = getChalkBrand(chalkId).color;
    this.cue.setChalkColor(color);
    setTableChalkColor(this.tableGroup, color);
    this.effects.setChalkColor(color);
  }

  setRestStyle(restStyle: RestStyleId): void {
    this.bridgeHand.setRestStyle(restStyle);
  }

  syncTrophyRoom(state: TrophyRoomState | null): void {
    this.trophyRoomState = state;
    const prevVersion = this.room.getTrophyVersion();
    this.room.updateTrophyRoom(state, this.textureScale);
    if (this.room.getTrophyVersion() !== prevVersion) {
      this.collectEnvMaterials();
      const envTex = this.environment?.texture ?? null;
      for (const m of this.room.getEnvMaterials()) {
        if (m.envMap !== envTex) {
          m.envMap = envTex;
          m.needsUpdate = true;
        }
      }
      this.engine.markShadowsDirty();
    }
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
    this.room.refreshRackCues(this.textureScale);
    const nextMaterials = createMaterials(this.materialTier, this.textureScale, this.activeClothTheme);
    this.swapSceneMaterials(nextMaterials);
    this.collectEnvMaterials();
    const q = this.engine.quality;
    if (q.envMapSize > 0 && !this.engine.isContextLost) {
      this.captureEnvironment(q.envMapSize);
    } else {
      const envTex = this.environment?.texture ?? null;
      this.avatars.setEnvMap(envTex);
      this.referee.setEnvMap(envTex);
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

  setFirstPersonViewmodelMode(opts: { cue: boolean; hand: boolean; smoke?: boolean; fovBlend?: number }): void {
    const cueLayer = opts.cue ? VIEWMODEL_LAYER : 0;
    const handLayer = opts.hand ? VIEWMODEL_LAYER : 0;
    const smokeActive = opts.smoke === true;
    const smokeLayer = smokeActive ? VIEWMODEL_LAYER : 0;
    if (opts.cue !== this.viewmodelCueLayer) {
      this.viewmodelCueLayer = opts.cue;
      this.cue.group.traverse((obj) => {
        obj.layers.set(cueLayer);
      });
      this.cue.setCastShadow(!opts.cue);
    }
    if (opts.hand !== this.viewmodelHandLayer || opts.hand) {
      this.viewmodelHandLayer = opts.hand;
      this.bridgeHand.group.traverse((obj) => {
        if (obj.layers.mask !== 1 << handLayer) {
          obj.layers.set(handLayer);
        }
      });
    }
    if (smokeActive !== this.viewmodelSmokeLayer || smokeActive) {
      this.viewmodelSmokeLayer = smokeActive;
      this.smokeViewmodel.group.traverse((obj) => {
        if (obj.layers.mask !== 1 << smokeLayer) {
          obj.layers.set(smokeLayer);
        }
      });
    }
    this.viewmodelActive = opts.cue || opts.hand || smokeActive;
    this.engine.setViewmodelState(this.viewmodelActive, opts.fovBlend ?? 0);
  }

  isViewmodelActive(): boolean {
    return this.viewmodelActive;
  }

  isCueViewmodelActive(): boolean {
    return this.viewmodelCueLayer;
  }

  private enableViewmodelLighting(): void {
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Light) {
        obj.layers.enable(VIEWMODEL_LAYER);
      }
    });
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
      const textureScaleChanged = q.textureScale !== this.textureScale;
      this.materialTier = q.materialTier;
      this.textureScale = q.textureScale;
      const nextMaterials = createMaterials(q.materialTier, q.textureScale, this.activeClothTheme);
      this.swapSceneMaterials(nextMaterials);
      this.balls.setTier(q.materialTier, q.textureScale);
      this.cue.applyQuality(q.materialTier, q.textureScale);
      this.rivalCue.applyQuality(q.materialTier, q.textureScale);
      this.bridgeHand.applyQuality(q.materialTier);
      if (textureScaleChanged) {
        this.room.updateTrophyRoom(this.trophyRoomState, this.textureScale);
      }
      this.cuePreviewBaker?.invalidate();
      materialsRebuilt = true;
    }

    this.disruption.applyQuality(q.materialTier);
    this.smokeViewmodel.applyQuality(q.materialTier);
    this.avatars.applyQuality(q.materialTier, q.textureScale, inferQualityName(q));
    this.referee.applyQuality(q.materialTier, q.textureScale, inferQualityName(q));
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
      this.referee.clearEnvMap();
      for (const m of this.envMaterials) {
        if (m.envMap !== null) {
          m.envMap = null;
          m.needsUpdate = true;
        }
      }
    } else if (this.envSize !== q.envMapSize || materialsRebuilt || !this.environment) {
      this.captureEnvironment(q.envMapSize);
    } else {
      this.refreshAvatarEnvMaterials();
    }

    this.engine.setup(this.scene, this.camera);
    const pr = this.engine.renderer?.getPixelRatio?.() ?? q.pixelRatio;
    this.disruption.setPixelRatio(pr);
    this.effects.setPixelRatio(pr);
    this.engine.markShadowsDirty();
  }

  refreshAvatarEnvMaterials(): void {
    this.collectEnvMaterials();
    const envTex = this.envSize > 0 && this.environment ? this.environment.texture : null;
    this.avatars.setEnvMap(envTex);
    this.referee.setEnvMap(envTex);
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
      ...this.room.getEnvMaterials(),
      ...this.balls.getEnvMaterials(),
      ...this.cue.getEnvMaterials(),
      ...this.rivalCue.getEnvMaterials(),
      ...this.bridgeHand.getEnvMaterials(),
      ...this.avatars.getEnvMaterials(),
      ...this.referee.getEnvMaterials(),
      ...this.disruption.getEnvMaterials(),
      ...this.smokeViewmodel.getEnvMaterials(),
    ]) {
      if (m instanceof THREE.MeshStandardMaterial) list.push(m);
    }
    this.envMaterials = list;
  }

  /** Adds/removes lights in the scene graph so Three.js compiles shaders for the exact active light count. */
  private configureLights(q: Quality): void {
    const { group, lamps, lampBasePos, lampBaseIntensity, wallLights, facialFill, hemi, staticShadowReceivers } =
      this.room;
    const xScale = this.variant.table.hl / TABLE_SPECS.snooker12.hl;

    let activeOrder: number[];
    let overridePos: Record<number, readonly [number, number]> | null = null;
    let intensityScale = 1;
    let angle = 1.2;
    let penumbra = 0.55;
    let shadowFar = 3.4;

    if (q.activeLamps >= 6) {
      activeOrder = [0, 5, 2, 3, 1, 4];
    } else if (q.activeLamps >= 3) {
      activeOrder = [2, 0, 5];
      overridePos = { 2: [0, 0], 0: [-1.45, 0], 5: [1.45, 0] };
      intensityScale = 1.74;
      angle = 1.34;
      penumbra = 0.68;
      shadowFar = 3.8;
    } else {
      activeOrder = [0, 5];
      overridePos = { 0: [-1.05, 0], 5: [1.05, 0] };
      intensityScale = 2.0;
      angle = 1.34;
      shadowFar = 3.8;
    }

    const activeSet = new Set(activeOrder);
    const singleTableShadow = q.shadowLamps === 1;
    const mapW = q.shadow;
    const mapH = singleTableShadow ? Math.max(256, q.shadow >> 1) : q.shadow;
    const singleHalfZ = this.variant.table.hw + this.variant.table.tableOut + 0.09;
    const singleHalfX = this.variant.table.hl + this.variant.table.tableOut + 0.12;
    const singleAspect = mapW > 0 && mapH > 0 ? mapW / mapH : 2;
    const singleReqHalfV = Math.max(Math.atan(singleHalfZ / LAMP_H), Math.atan(singleHalfX / singleAspect / LAMP_H));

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
      lamp.penumbra = penumbra;
      lamp.intensity = lampBaseIntensity[i] * intensityScale;

      const casts = q.shadow > 0 && activeOrder.indexOf(i) < q.shadowLamps;
      lamp.castShadow = casts;
      if (casts) {
        if (singleTableShadow) {
          lamp.shadow.camera.up.set(0, 0, 1);
          lamp.shadow.focus = Math.min(1, singleReqHalfV / angle);
          lamp.shadow.aspect = 1;
          lamp.shadow.camera.near = 0.35;
          lamp.shadow.camera.far = 2.0;
          lamp.shadow.bias = -0.0002;
          lamp.shadow.normalBias = 0.0022;
          lamp.shadow.radius = 2.2;
        } else {
          lamp.shadow.camera.up.set(0, 1, 0);
          lamp.shadow.focus = 1;
          lamp.shadow.aspect = 1;
          lamp.shadow.camera.near = 0.25;
          lamp.shadow.camera.far = shadowFar;
          lamp.shadow.bias = -0.00035;
          lamp.shadow.normalBias = 0.0062;
          lamp.shadow.radius = 3.0;
        }
        lamp.shadow.camera.updateProjectionMatrix();
        if (lamp.shadow.mapSize.x !== mapW || lamp.shadow.mapSize.y !== mapH) {
          lamp.shadow.mapSize.set(mapW, mapH);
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
      if (facialFill.parent !== group) group.add(facialFill);
      facialFill.intensity = q.shadowLamps >= 4 ? 0.56 : 0.52;
    } else if (facialFill.parent === group) {
      group.remove(facialFill);
    }

    const fullRoomShadows = q.shadowLamps > 1;
    for (const m of staticShadowReceivers) {
      m.receiveShadow = fullRoomShadows;
    }
    this.tableGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.userData.underTableShadow === true) {
        obj.castShadow = fullRoomShadows;
      }
    });

    if (q.wallLights) {
      hemi.intensity = 1.18;
      hemi.color.setHex(0x8c847a);
      hemi.groundColor.setHex(0x4e4234);
    } else if (q.materialTier !== 'fast') {
      hemi.intensity = 1.24;
      hemi.color.setHex(0x90887e);
      hemi.groundColor.setHex(0x46392c);
    } else {
      hemi.intensity = 1.55;
      hemi.color.setHex(0x9a8f82);
      hemi.groundColor.setHex(0x523b2a);
    }
    this.enableViewmodelLighting();
  }

  private captureEnvironment(size: number): void {
    const pmrem = new THREE.PMREMGenerator(this.engine.renderer);
    const hidden = [
      this.balls.group,
      this.cue.group,
      this.rivalCue.group,
      this.bridgeHand.group,
      this.avatars.group,
      this.referee.group,
      this.effects.group,
      this.disruption.group,
      this.smokeViewmodel.group,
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
    this.avatars.clearEnvMap();
    this.referee.clearEnvMap();
    this.environment?.dispose();
    this.environment = target;
    this.envSize = size;
    this.avatars.setEnvMap(target.texture);
    this.referee.setEnvMap(target.texture);
    for (const m of this.envMaterials) {
      m.envMap = target.texture;
      m.needsUpdate = true;
    }
  }

  dispose(): void {
    this.disruption.dispose();
    this.smokeViewmodel.dispose();
    this.avatars.dispose();
    this.referee.dispose();
    this.environment?.dispose();
    this.cuePreviewBaker?.dispose();
    this.rivalTag.material.map?.dispose();
    this.rivalTag.material.dispose();
  }
}
