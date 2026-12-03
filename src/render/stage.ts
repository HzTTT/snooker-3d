// The whole scene: room, table, balls, the two cues and the aiming aid, plus the environment map that
// is captured from the room itself so that the balls reflect the lamps over the table.

import * as THREE from 'three';

import { AimGuide } from './aimLine.ts';
import { BallsView } from './ballsMesh.ts';
import { CueView } from './cueMesh.ts';
import { TableEffects } from './effects.ts';
import type { Engine } from './engine.ts';
import { createMaterials, setLightLevel } from './materials.ts';
import { BED_RADIANCE, buildRoom } from './roomMesh.ts';
import type { Room } from './roomMesh.ts';
import { buildTable } from './tableMesh.ts';
import { labelTexture } from './textures.ts';

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(54, 1, 0.02, 40);
  readonly room: Room;
  readonly balls = new BallsView();
  readonly cue: CueView;
  readonly rivalCue: CueView;
  readonly guide = new AimGuide();
  readonly effects = new TableEffects();
  /** Name of the opponent, floating where they stand. */
  readonly rivalTag: THREE.Sprite;
  private readonly engine: Engine;
  private readonly glowMat: THREE.MeshBasicMaterial;
  /** One generator for the lifetime of the stage: disposing it would also free the maps it made. */
  private readonly pmrem: THREE.PMREMGenerator;
  private environment: THREE.WebGLRenderTarget | null = null;

  constructor(engine: Engine) {
    this.engine = engine;
    this.pmrem = new THREE.PMREMGenerator(engine.renderer);
    const materials = createMaterials();
    this.glowMat = materials.glow;
    setLightLevel(BED_RADIANCE);
    this.room = buildRoom(materials);
    this.cue = new CueView(materials);
    this.rivalCue = new CueView(materials);
    this.rivalTag = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0.85 }));
    this.rivalTag.scale.set(0.34, 0.085, 1);
    this.rivalTag.visible = false;
    this.scene.background = new THREE.Color(0x040404);
    this.scene.add(
      this.room.group, buildTable(materials), this.balls.group, this.cue.group, this.rivalCue.group, this.guide.group,
      this.effects.group, this.rivalTag,
    );
    // The camera is in the scene so that things can be attached to it.
    this.scene.add(this.camera);
    this.applyQuality();
  }

  setCanopyVisible(visible: boolean): void {
    this.room.canopy.visible = visible;
  }

  setRivalName(name: string): void {
    const material = this.rivalTag.material;
    material.map?.dispose();
    material.map = labelTexture(name);
    material.needsUpdate = true;
  }

  /** Applies the shadow settings of the engine's quality and re-captures the reflections. */
  applyQuality(): void {
    const q = this.engine.quality;
    this.room.lamps.forEach((lamp, i) => {
      // With fewer shadows than lamps, keep the ones spread furthest apart.
      const order = [0, 5, 2, 3, 1, 4];
      lamp.castShadow = order.indexOf(i) < q.shadowLamps;
      if (lamp.shadow.mapSize.x !== q.shadow) {
        lamp.shadow.mapSize.set(q.shadow, q.shadow);
        lamp.shadow.map?.dispose();
        lamp.shadow.map = null;
      }
    });
    this.captureEnvironment();
    this.engine.setup(this.scene, this.camera);
  }

  /** Renders the empty room from just above the bed into the map that lights and mirrors everything. */
  private captureEnvironment(): void {
    const hidden = [this.balls.group, this.cue.group, this.rivalCue.group, this.guide.group, this.effects.group, this.rivalTag];
    const was = hidden.map((o) => o.visible);
    const canopyWas = this.room.canopy.visible;
    for (const o of hidden) o.visible = false;
    this.room.canopy.visible = true;
    this.glowMat.color.setRGB(1, 0.94, 0.82).multiplyScalar(5.2);
    this.scene.environment = null;
    const target = this.pmrem.fromScene(this.scene, 0, 0.03, 30, { size: 512, position: new THREE.Vector3(0, 0.16, 0) });
    this.glowMat.color.setRGB(1, 0.96, 0.88).multiplyScalar(1.38);
    this.room.canopy.visible = canopyWas;
    this.environment?.dispose();
    this.environment = target;
    this.scene.environment = target.texture;
    hidden.forEach((o, i) => {
      o.visible = was[i];
    });
  }
}
