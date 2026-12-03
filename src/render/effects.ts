import * as THREE from 'three';

import { BALL_R, BAULK_X, D_RADIUS, NUM_BALLS } from '../../shared/constants.ts';
import { POCKETS } from '../../shared/table.ts';

const LIFT = 0.0018;
const MAX_CHALK = 96;

interface ChalkParticle {
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
}

function softDotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(210, 232, 255, 0.95)');
    g.addColorStop(0.45, 'rgba(155, 198, 240, 0.45)');
    g.addColorStop(1, 'rgba(120, 175, 230, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class TableEffects {
  readonly group = new THREE.Group();

  private readonly dZone: THREE.Mesh;
  private readonly placeBall: THREE.Mesh;
  private readonly placeRing: THREE.Mesh;
  private readonly placeRingMat: THREE.MeshBasicMaterial;
  private readonly placeBallMat: THREE.MeshPhysicalMaterial;

  private readonly targetRings: THREE.Mesh[] = [];
  private readonly targetMats: THREE.MeshBasicMaterial[] = [];

  private readonly pocketRings: THREE.Mesh[] = [];
  private readonly pocketTimers = new Float32Array(POCKETS.length);

  private readonly chalkPos = new Float32Array(MAX_CHALK * 3);
  private readonly chalkAttr: THREE.BufferAttribute;
  private readonly chalkMat: THREE.PointsMaterial;
  private readonly chalkPool: ChalkParticle[] = [];
  private chalkCursor = 0;
  private clock = 0;

  constructor() {
    const dShape = new THREE.Shape();
    dShape.absarc(0, 0, D_RADIUS, Math.PI / 2, (3 * Math.PI) / 2, false);
    dShape.closePath();
    this.dZone = new THREE.Mesh(
      new THREE.ShapeGeometry(dShape, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xe6c87a, transparent: true, opacity: 0.085, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }),
    );
    this.dZone.position.set(BAULK_X, LIFT, 0);
    this.dZone.visible = false;
    this.dZone.renderOrder = 1;

    this.placeBallMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4efe1, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.82,
    });
    this.placeBall = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 36, 24), this.placeBallMat);
    this.placeBall.visible = false;

    this.placeRingMat = new THREE.MeshBasicMaterial({
      color: 0x62e69a, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide,
    });
    this.placeRing = new THREE.Mesh(
      new THREE.RingGeometry(BALL_R * 1.15, BALL_R * 1.48, 48).rotateX(-Math.PI / 2),
      this.placeRingMat,
    );
    this.placeRing.visible = false;
    this.placeRing.renderOrder = 3;

    this.group.add(this.dZone, this.placeBall, this.placeRing);

    const ringGeo = new THREE.RingGeometry(BALL_R * 1.16, BALL_R * 1.42, 40).rotateX(-Math.PI / 2);
    for (let i = 0; i < NUM_BALLS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe8c97a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.visible = false;
      ring.renderOrder = 3;
      this.targetRings.push(ring);
      this.targetMats.push(mat);
      this.group.add(ring);
    }

    const pocketGeo = new THREE.RingGeometry(0.032, 0.056, 32).rotateX(-Math.PI / 2);
    for (const p of POCKETS) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf0d284, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(pocketGeo, mat);
      ring.position.set(p.cx, LIFT, p.cz);
      ring.visible = false;
      ring.renderOrder = 3;
      this.pocketRings.push(ring);
      this.group.add(ring);
    }

    for (let i = 0; i < MAX_CHALK; i++) {
      this.chalkPool.push({ life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0 });
      this.chalkPos[i * 3 + 1] = -10;
    }
    const chalkGeo = new THREE.BufferGeometry();
    this.chalkAttr = new THREE.BufferAttribute(this.chalkPos, 3);
    this.chalkAttr.setUsage(THREE.DynamicDrawUsage);
    chalkGeo.setAttribute('position', this.chalkAttr);
    this.chalkMat = new THREE.PointsMaterial({
      size: 0.026,
      map: softDotTexture(),
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const chalkPoints = new THREE.Points(chalkGeo, this.chalkMat);
    chalkPoints.frustumCulled = false;
    chalkPoints.renderOrder = 4;
    this.group.add(chalkPoints);
  }

  setPlacement(active: boolean, x: number, z: number, valid: boolean): void {
    this.dZone.visible = active;
    this.placeBall.visible = active;
    this.placeRing.visible = active;
    if (!active) return;
    this.placeBall.position.set(x, BALL_R, z);
    this.placeRing.position.set(x, LIFT, z);
    this.placeBallMat.color.setHex(valid ? 0xf4efe1 : 0xe06060);
    this.placeRingMat.color.setHex(valid ? 0x62e69a : 0xe85555);
  }

  setBallHighlights(
    xz: ArrayLike<number>,
    on: ArrayLike<boolean>,
    candidates: readonly number[],
    selected: number,
    hovered: number,
  ): void {
    const candidateSet = new Set(candidates);
    for (let i = 0; i < NUM_BALLS; i++) {
      const ring = this.targetRings[i];
      const mat = this.targetMats[i];
      if (!on[i] || (!candidateSet.has(i) && i !== selected && i !== hovered)) {
        ring.visible = false;
        continue;
      }
      ring.visible = true;
      ring.position.set(xz[i * 2], LIFT, xz[i * 2 + 1]);
      if (i === selected) {
        mat.color.setHex(0xf3d485);
        mat.opacity = 0.85;
      } else if (i === hovered) {
        mat.color.setHex(0xffffff);
        mat.opacity = 0.72;
      } else {
        mat.color.setHex(0xc9a65b);
        mat.opacity = 0.28;
      }
    }
  }

  clearHighlights(): void {
    for (const r of this.targetRings) r.visible = false;
  }

  burstChalk(x: number, y: number, z: number, dx: number, dz: number, power: number, miscue: boolean): void {
    const count = miscue ? 26 : Math.min(20, Math.max(6, Math.round(6 + power * 3)));
    const spread = miscue ? 0.42 : 0.16;
    for (let i = 0; i < count; i++) {
      const idx = this.chalkCursor;
      this.chalkCursor = (this.chalkCursor + 1) % MAX_CHALK;
      const p = this.chalkPool[idx];
      const angle = Math.random() * Math.PI * 2;
      const rad = Math.random() * spread;
      const spd = (0.12 + Math.random() * 0.35) * (miscue ? 1.5 : 0.7 + power * 0.14);
      this.chalkPos[idx * 3] = x + (Math.random() - 0.5) * 0.012;
      this.chalkPos[idx * 3 + 1] = y + (Math.random() - 0.5) * 0.008;
      this.chalkPos[idx * 3 + 2] = z + (Math.random() - 0.5) * 0.012;
      p.vx = dx * spd * 0.45 + Math.cos(angle) * rad;
      p.vy = 0.06 + Math.random() * (miscue ? 0.32 : 0.16);
      p.vz = dz * spd * 0.45 + Math.sin(angle) * rad;
      p.maxLife = 0.35 + Math.random() * 0.45;
      p.life = p.maxLife;
    }
    this.chalkAttr.needsUpdate = true;
  }

  flashPocket(pocketId: number): void {
    if (pocketId >= 0 && pocketId < this.pocketTimers.length) {
      this.pocketTimers[pocketId] = 0.65;
    }
  }

  update(dt: number): void {
    this.clock += dt;
    const pulse = 1 + 0.08 * Math.sin(this.clock * 4.5);
    if (this.placeRing.visible) this.placeRing.scale.setScalar(pulse);
    for (let i = 0; i < NUM_BALLS; i++) {
      if (this.targetRings[i].visible) this.targetRings[i].scale.setScalar(pulse);
    }

    for (let i = 0; i < this.pocketTimers.length; i++) {
      const t = this.pocketTimers[i];
      const ring = this.pocketRings[i];
      if (t <= 0) {
        ring.visible = false;
        continue;
      }
      const next = Math.max(0, t - dt);
      this.pocketTimers[i] = next;
      const frac = next / 0.65;
      ring.visible = next > 0;
      ring.scale.setScalar(1 + (1 - frac) * 0.6);
      (ring.material as THREE.MeshBasicMaterial).opacity = frac * 0.65;
    }

    let anyChalk = false;
    const drag = Math.exp(-3.4 * dt);
    for (let i = 0; i < MAX_CHALK; i++) {
      const p = this.chalkPool[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        this.chalkPos[i * 3 + 1] = -10;
      } else {
        this.chalkPos[i * 3] += p.vx * dt;
        this.chalkPos[i * 3 + 1] = Math.max(0.005, this.chalkPos[i * 3 + 1] + p.vy * dt);
        this.chalkPos[i * 3 + 2] += p.vz * dt;
        p.vx *= drag;
        p.vy = p.vy * drag - 0.15 * dt;
        p.vz *= drag;
      }
      anyChalk = true;
    }
    if (anyChalk) this.chalkAttr.needsUpdate = true;
  }
}
