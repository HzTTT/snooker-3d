import * as THREE from 'three';

import { BLACK, RED_FIRST, YELLOW, isRed } from '../../shared/constants.ts';
import { ST_GONE, ST_POTTED } from '../../shared/physics.ts';
import type { World } from '../../shared/physics.ts';
import { makeRng } from '../../shared/rules.ts';
import { MAX_BALLS, VARIANTS } from '../../shared/variants.ts';
import type { VariantSpec } from '../../shared/variants.ts';
import type { MaterialTier } from './engine.ts';
import { ballData, ballMaterial, poolBallMaterial } from './materials.ts';
import { ballContactShadowTexture, poolBallTexture } from './textures.ts';

/** How far a potted ball drops into the pocket before it is out of sight, and how fast. */
const SINK_DEPTH = 0.05;
const SINK_SPEED = 0.45;

export interface BallVisualOverride {
  readonly mode: 'hidden' | 'held' | 'worldPos';
  readonly hand?: 'left' | 'right';
  readonly pos?: readonly [number, number, number];
  readonly suppressShadow: boolean;
}

export class BallsView {
  readonly group = new THREE.Group();
  private meshes: THREE.Mesh[] = [];
  /** Rest orientation of each ball, so that the maker's marks do not all line up. */
  private readonly base: THREE.Quaternion[] = [];
  /** Distance a potted ball has sunk; -1 while the ball is in play. */
  private readonly sink = new Float32Array(MAX_BALLS).fill(-1);
  private readonly q = new THREE.Quaternion();
  private readonly shadowMat4 = new THREE.Matrix4();
  private readonly zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private sphereGeo: THREE.SphereGeometry;
  private shadowGeo: THREE.BufferGeometry;
  private contactShadows: THREE.InstancedMesh;
  private contactShadowsVisible: boolean;
  private tier: MaterialTier;
  private variant: VariantSpec = VARIANTS.snooker;
  private textureScale: 0.5 | 1 = 1;
  private materials: THREE.Material[] = [];
  private cuePreview: [number, number] | null = null;
  private visualOverrides: ReadonlyMap<number, BallVisualOverride> | null = null;

  constructor(tier: MaterialTier = 'physical', variant: VariantSpec = VARIANTS.snooker, textureScale: 0.5 | 1 = 1) {
    this.tier = tier;
    this.variant = variant;
    this.textureScale = textureScale;
    this.contactShadowsVisible = tier !== 'physical';

    const rand = makeRng(97);
    for (let i = 0; i < MAX_BALLS; i++) {
      this.base.push(new THREE.Quaternion(rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize());
    }

    this.shadowMat = new THREE.MeshBasicMaterial({
      map: typeof document !== 'undefined' ? ballContactShadowTexture() : null,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcColorFactor,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.sphereGeo = new THREE.SphereGeometry(variant.table.ballR, 28, 18);
    this.shadowGeo = new THREE.PlaneGeometry(variant.table.ballR * 3.6, variant.table.ballR * 3.6).rotateX(
      -Math.PI / 2,
    );
    this.contactShadows = this.createContactShadows(variant.numBalls);
    this.rebuildMeshes();
  }

  private createContactShadows(count: number): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(this.shadowGeo, this.shadowMat, count);
    inst.frustumCulled = false;
    inst.renderOrder = 1;
    inst.visible = this.contactShadowsVisible;
    for (let i = 0; i < count; i++) inst.setMatrixAt(i, this.zeroMat4);
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
    return inst;
  }

  private createTierMaterials(
    tier: MaterialTier,
    spec: VariantSpec,
    textureScale: 0.5 | 1,
  ): { unique: THREE.Material[]; byBall: THREE.Material[] } {
    if (typeof document === 'undefined') {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const byBall = new Array<THREE.Material>(spec.numBalls).fill(mat);
      return { unique: [mat], byBall };
    }
    if (spec.family === 'snooker') {
      const cueMat = ballMaterial(0, tier);
      const redMat = ballMaterial(RED_FIRST, tier);
      const colourMats: THREE.Material[] = [];
      for (let i = YELLOW; i <= BLACK; i++) colourMats.push(ballMaterial(i, tier));
      const unique = [cueMat, redMat, ...colourMats];
      const byBall: THREE.Material[] = new Array(spec.numBalls);
      for (let i = 0; i < spec.numBalls; i++) {
        byBall[i] = i === 0 ? cueMat : isRed(i) ? redMat : colourMats[i - YELLOW];
      }
      return { unique, byBall };
    }

    const poolScale: 0.5 | 1 = tier === 'fast' ? textureScale : 1;
    const unique: THREE.Material[] = [];
    const byBall: THREE.Material[] = new Array(spec.numBalls);
    for (let i = 0; i < spec.numBalls; i++) {
      const map = poolBallTexture(spec.balls[i], poolScale);
      const mat = poolBallMaterial(tier, map);
      unique.push(mat);
      byBall[i] = mat;
    }
    return { unique, byBall };
  }

  private rebuildMeshes(): void {
    const { unique, byBall } = this.createTierMaterials(this.tier, this.variant, this.textureScale);
    this.materials = unique;
    this.meshes = [];
    for (let i = 0; i < this.variant.numBalls; i++) {
      const mesh = new THREE.Mesh(this.sphereGeo, byBall[i]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  setVariant(spec: VariantSpec, textureScale?: 0.5 | 1): void {
    this.variant = spec;
    if (textureScale !== undefined) this.textureScale = textureScale;

    for (const mesh of this.meshes) this.group.remove(mesh);
    this.meshes = [];
    for (const m of this.materials) m.dispose();
    this.materials = [];

    this.sphereGeo.dispose();
    this.sphereGeo = new THREE.SphereGeometry(spec.table.ballR, 28, 18);

    this.group.remove(this.contactShadows);
    this.contactShadows.dispose();
    this.shadowGeo.dispose();
    this.shadowGeo = new THREE.PlaneGeometry(spec.table.ballR * 3.6, spec.table.ballR * 3.6).rotateX(-Math.PI / 2);
    this.contactShadows = this.createContactShadows(spec.numBalls);

    this.rebuildMeshes();
    this.clearVisualOverrides();
    this.sink.fill(-1);
    for (let i = spec.numBalls; i < MAX_BALLS; i++) {
      ballData[i * 4 + 3] = 0;
    }
  }

  getEnvMaterials(): THREE.Material[] {
    return this.tier === 'fast' ? [] : this.materials.slice();
  }

  setTier(tier: MaterialTier, textureScale: 0.5 | 1 = this.textureScale): THREE.Material[] {
    const scaleChanged = textureScale !== this.textureScale && this.variant.family !== 'snooker';
    if (tier === this.tier && !scaleChanged) {
      this.textureScale = textureScale;
      return this.getEnvMaterials();
    }
    for (const m of this.materials) m.dispose();
    this.tier = tier;
    this.textureScale = textureScale;
    const { unique, byBall } = this.createTierMaterials(tier, this.variant, textureScale);
    this.materials = unique;
    for (let i = 0; i < this.meshes.length; i++) {
      this.meshes[i].material = byBall[i];
    }
    return this.getEnvMaterials();
  }

  setContactShadowsVisible(visible: boolean): void {
    this.contactShadowsVisible = visible;
    this.contactShadows.visible = visible;
  }

  sync(world: World, dt: number): void {
    const { pos, quat, state } = world;
    const { ballR, hl, hw } = this.variant.table;
    const count = Math.min(this.meshes.length, world.numBalls);
    for (let i = 0; i < count; i++) {
      const mesh = this.meshes[i];
      const ov = this.visualOverrides?.get(i);
      if (ov) {
        this.sink[i] = -1;
        if (ov.mode === 'hidden' || !ov.pos) {
          mesh.visible = false;
          ballData[i * 4 + 3] = 0;
          this.contactShadows.setMatrixAt(i, this.zeroMat4);
          continue;
        }
        const [ox, oy, oz] = ov.pos;
        mesh.visible = true;
        mesh.position.set(ox, oy, oz);
        mesh.quaternion.copy(this.base[i]);
        ballData[i * 4] = ox;
        ballData[i * 4 + 1] = oy;
        ballData[i * 4 + 2] = oz;
        ballData[i * 4 + 3] = ballR;
        const onBed =
          !ov.suppressShadow && oy >= ballR - 0.004 && Math.abs(ox) <= hl + 0.14 && Math.abs(oz) <= hw + 0.14;
        const lift = Math.max(0, oy - ballR);
        if (!onBed || lift > 0.15) {
          this.contactShadows.setMatrixAt(i, this.zeroMat4);
        } else {
          const scale = Math.max(0.25, 1 - lift * 4.5);
          this.shadowMat4.makeScale(scale, 1, scale).setPosition(ox, 0.0008, oz);
          this.contactShadows.setMatrixAt(i, this.shadowMat4);
        }
        continue;
      }

      const s = state[i];
      const x = pos[i * 3];
      let y = pos[i * 3 + 1];
      const z = pos[i * 3 + 2];
      let shown = s !== ST_GONE;
      if (s === ST_POTTED) {
        this.sink[i] = this.sink[i] < 0 ? 0 : this.sink[i] + SINK_SPEED * dt;
        y -= this.sink[i];
        shown = this.sink[i] < SINK_DEPTH;
      } else {
        this.sink[i] = -1;
      }
      mesh.visible = shown;
      ballData[i * 4 + 3] = shown ? ballR : 0;
      if (!shown) {
        this.contactShadows.setMatrixAt(i, this.zeroMat4);
        continue;
      }
      mesh.position.set(x, y, z);
      this.q.set(quat[i * 4], quat[i * 4 + 1], quat[i * 4 + 2], quat[i * 4 + 3]);
      mesh.quaternion.multiplyQuaternions(this.q, this.base[i]);
      ballData[i * 4] = x;
      ballData[i * 4 + 1] = y;
      ballData[i * 4 + 2] = z;

      const onBed = s !== ST_POTTED && y >= ballR - 0.004 && Math.abs(x) <= hl + 0.14 && Math.abs(z) <= hw + 0.14;
      const lift = Math.max(0, y - ballR);
      if (!onBed || lift > 0.15) {
        this.contactShadows.setMatrixAt(i, this.zeroMat4);
      } else {
        const scale = Math.max(0.25, 1 - lift * 4.5);
        this.shadowMat4.makeScale(scale, 1, scale).setPosition(x, 0.0008, z);
        this.contactShadows.setMatrixAt(i, this.shadowMat4);
      }
    }
    for (let i = count; i < this.meshes.length; i++) {
      this.meshes[i].visible = false;
      this.contactShadows.setMatrixAt(i, this.zeroMat4);
    }
    for (let i = count; i < MAX_BALLS; i++) {
      ballData[i * 4 + 3] = 0;
    }
    if (this.cuePreview && this.meshes[0] && !this.visualOverrides?.has(0)) {
      const [px, pz] = this.cuePreview;
      const cueMesh = this.meshes[0];
      cueMesh.visible = true;
      cueMesh.position.set(px, ballR, pz);
      ballData[0] = px;
      ballData[1] = ballR;
      ballData[2] = pz;
      ballData[3] = ballR;
      this.shadowMat4.makeScale(1, 1, 1).setPosition(px, 0.0008, pz);
      this.contactShadows.setMatrixAt(0, this.shadowMat4);
    }
    this.contactShadows.instanceMatrix.needsUpdate = true;
  }

  setVisualOverrides(overrides: ReadonlyMap<number, BallVisualOverride> | null): void {
    this.visualOverrides = overrides && overrides.size > 0 ? overrides : null;
  }

  clearVisualOverrides(): void {
    this.visualOverrides = null;
  }

  setCuePreview(x: number, z: number): void {
    const { ballR, hl, hw } = this.variant.table;
    const px = THREE.MathUtils.clamp(x, -hl + ballR, hl - ballR);
    const pz = THREE.MathUtils.clamp(z, -hw + ballR, hw - ballR);
    this.cuePreview = [px, pz];
  }

  clearCuePreview(): void {
    this.cuePreview = null;
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }
}
