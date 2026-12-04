import * as THREE from 'three';

import { getTableGeometry } from '../../shared/table.ts';
import { VARIANTS } from '../../shared/variants.ts';
import type { InHandZone, VariantSpec } from '../../shared/variants.ts';

const LIFT = 0.0018;
const TARGET_ZONE_Y = 0.0022;
const MAX_CHALK = 360;
const ZONE_INSET = 0.012;
const ZONE_BORDER_W = 0.01;
const POWDER_WHITE = new THREE.Color(0xffffff);

interface ChalkParticle {
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
  gravityScale: number;
}

function softDotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    g.addColorStop(0.45, 'rgba(255, 255, 255, 0.48)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function dZoneGeometry(dRadius: number): THREE.BufferGeometry {
  if (dRadius <= 0.001) return new THREE.BufferGeometry();
  const dShape = new THREE.Shape();
  dShape.absarc(0, 0, dRadius, Math.PI / 2, (3 * Math.PI) / 2, false);
  dShape.closePath();
  return new THREE.ShapeGeometry(dShape, 48).rotateX(-Math.PI / 2);
}

function rectFillGeometry(x0: number, x1: number, z0: number, z1: number): THREE.BufferGeometry {
  const w = Math.max(0.001, x1 - x0);
  const d = Math.max(0.001, z1 - z0);
  return new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
}

function rectFrameGeometry(x0: number, x1: number, z0: number, z1: number, borderW: number): THREE.BufferGeometry {
  const y0 = -z1;
  const y1 = -z0;
  const shape = new THREE.Shape();
  shape.moveTo(x0, y0);
  shape.lineTo(x1, y0);
  shape.lineTo(x1, y1);
  shape.lineTo(x0, y1);
  shape.closePath();
  const hole = new THREE.Path();
  const ix0 = x0 + borderW;
  const ix1 = x1 - borderW;
  const iy0 = y0 + borderW;
  const iy1 = y1 - borderW;
  if (ix1 > ix0 && iy1 > iy0) {
    hole.moveTo(ix0, iy0);
    hole.lineTo(ix0, iy1);
    hole.lineTo(ix1, iy1);
    hole.lineTo(ix1, iy0);
    hole.closePath();
    shape.holes.push(hole);
  }
  return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
}

export class TableEffects {
  readonly group = new THREE.Group();

  private variant: VariantSpec = VARIANTS.snooker;
  private readonly dZone: THREE.Mesh;
  private readonly kitchenZone = new THREE.Group();
  private readonly kitchenFill: THREE.Mesh;
  private readonly kitchenBorder: THREE.Mesh;
  private readonly anywhereZone: THREE.Mesh;
  private readonly placeBall: THREE.Mesh;
  private readonly placeRing: THREE.Mesh;
  private readonly placeRingMat: THREE.MeshBasicMaterial;
  private readonly placeBallMat: THREE.MeshPhongMaterial;

  private targetRingGeo: THREE.BufferGeometry;
  private targetRings: THREE.Mesh[] = [];
  private targetMats: THREE.MeshBasicMaterial[] = [];

  private readonly targetZoneGroup = new THREE.Group();
  private readonly targetZoneDiscMat: THREE.MeshBasicMaterial;
  private readonly targetZoneRingMat: THREE.MeshBasicMaterial;
  private readonly targetZoneInnerMat: THREE.MeshBasicMaterial;

  private readonly pocketRings: THREE.Mesh[] = [];
  private pocketTimers = new Float32Array(6);

  private readonly chalkPos = new Float32Array(MAX_CHALK * 3);
  private readonly chalkColors = new Float32Array(MAX_CHALK * 3);
  private readonly chalkAttr: THREE.BufferAttribute;
  private readonly chalkColorAttr: THREE.BufferAttribute;
  private readonly chalkMat: THREE.PointsMaterial;
  private readonly chalkPool: ChalkParticle[] = [];
  private readonly tmpChalkColor = new THREE.Color();
  private readonly aimGuidePos = new Float32Array(6);
  private readonly aimGuideAttr: THREE.BufferAttribute;
  private readonly aimGuideLine: THREE.Line;
  private defaultChalkColor = 0x5ea2e8;
  private chalkCursor = 0;
  private clock = 0;

  constructor(spec: VariantSpec = VARIANTS.snooker) {
    this.variant = spec;
    const { table } = spec;
    const geo = getTableGeometry(table);

    this.dZone = new THREE.Mesh(
      dZoneGeometry(table.dRadius),
      new THREE.MeshBasicMaterial({
        color: 0xe6c87a, transparent: true, opacity: 0.085, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }),
    );
    this.dZone.position.set(table.lineX, LIFT, 0);
    this.dZone.visible = false;
    this.dZone.renderOrder = 1;

    this.kitchenFill = new THREE.Mesh(
      rectFillGeometry(-table.hl + ZONE_INSET, table.lineX, -table.hw + ZONE_INSET, table.hw - ZONE_INSET),
      new THREE.MeshBasicMaterial({
        color: 0xe6c87a, transparent: true, opacity: 0.065, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }),
    );
    this.kitchenFill.renderOrder = 1;
    this.kitchenBorder = new THREE.Mesh(
      rectFrameGeometry(-table.hl + ZONE_INSET, table.lineX, -table.hw + ZONE_INSET, table.hw - ZONE_INSET, ZONE_BORDER_W),
      new THREE.MeshBasicMaterial({
        color: 0xe8c97a, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      }),
    );
    this.kitchenBorder.renderOrder = 2;
    this.kitchenZone.position.set(0, LIFT, 0);
    this.kitchenZone.add(this.kitchenFill, this.kitchenBorder);
    this.kitchenZone.visible = false;

    this.anywhereZone = new THREE.Mesh(
      rectFrameGeometry(
        -table.hl + ZONE_INSET, table.hl - ZONE_INSET, -table.hw + ZONE_INSET, table.hw - ZONE_INSET, ZONE_BORDER_W,
      ),
      new THREE.MeshBasicMaterial({
        color: 0x7ce6b0, transparent: true, opacity: 0.36, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      }),
    );
    this.anywhereZone.position.set(0, LIFT, 0);
    this.anywhereZone.visible = false;
    this.anywhereZone.renderOrder = 2;

    this.placeBallMat = new THREE.MeshPhongMaterial({
      color: 0xf4efe1, specular: 0xe6e0d4, shininess: 120, transparent: true, opacity: 0.82,
    });
    this.placeBall = new THREE.Mesh(new THREE.SphereGeometry(table.ballR, 28, 18), this.placeBallMat);
    this.placeBall.visible = false;

    this.placeRingMat = new THREE.MeshBasicMaterial({
      color: 0x62e69a, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide,
    });
    this.placeRing = new THREE.Mesh(
      new THREE.RingGeometry(table.ballR * 1.15, table.ballR * 1.48, 48).rotateX(-Math.PI / 2),
      this.placeRingMat,
    );
    this.placeRing.visible = false;
    this.placeRing.renderOrder = 3;

    this.group.add(this.dZone, this.kitchenZone, this.anywhereZone, this.placeBall, this.placeRing);

    this.targetZoneDiscMat = new THREE.MeshBasicMaterial({
      color: 0xf2c85b,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const targetZoneDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2),
      this.targetZoneDiscMat,
    );
    targetZoneDisc.renderOrder = 2;

    this.targetZoneRingMat = new THREE.MeshBasicMaterial({
      color: 0xffe082,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const targetZoneRing = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.0, 64).rotateX(-Math.PI / 2),
      this.targetZoneRingMat,
    );
    targetZoneRing.renderOrder = 3;

    this.targetZoneInnerMat = new THREE.MeshBasicMaterial({
      color: 0xffe9a6,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const targetZoneInner = new THREE.Mesh(
      new THREE.RingGeometry(0.30, 0.35, 48).rotateX(-Math.PI / 2),
      this.targetZoneInnerMat,
    );
    targetZoneInner.renderOrder = 3;

    this.targetZoneGroup.name = 'examTargetZone';
    this.targetZoneGroup.position.set(0, TARGET_ZONE_Y, 0);
    this.targetZoneGroup.add(targetZoneDisc, targetZoneRing, targetZoneInner);
    this.targetZoneGroup.visible = false;
    this.group.add(this.targetZoneGroup);

    this.targetRingGeo = new THREE.RingGeometry(table.ballR * 1.16, table.ballR * 1.42, 40).rotateX(-Math.PI / 2);
    this.buildTargetRings(spec.numBalls);

    const aimGeo = new THREE.BufferGeometry();
    this.aimGuideAttr = new THREE.BufferAttribute(this.aimGuidePos, 3);
    this.aimGuideAttr.setUsage(THREE.DynamicDrawUsage);
    aimGeo.setAttribute('position', this.aimGuideAttr);
    this.aimGuideLine = new THREE.Line(
      aimGeo,
      new THREE.LineBasicMaterial({ color: 0xe8c97a, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    this.aimGuideLine.visible = false;
    this.aimGuideLine.renderOrder = 4;
    this.aimGuideLine.frustumCulled = false;
    this.group.add(this.aimGuideLine);

    const pocketGeo = new THREE.RingGeometry(0.032, 0.056, 32).rotateX(-Math.PI / 2);
    this.pocketTimers = new Float32Array(geo.pockets.length);
    for (const p of geo.pockets) {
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
      this.chalkPool.push({ life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, r: 0, g: 0, b: 0, gravityScale: 1 });
      this.chalkPos[i * 3 + 1] = -10;
    }
    const chalkGeo = new THREE.BufferGeometry();
    this.chalkAttr = new THREE.BufferAttribute(this.chalkPos, 3);
    this.chalkAttr.setUsage(THREE.DynamicDrawUsage);
    chalkGeo.setAttribute('position', this.chalkAttr);
    this.chalkColorAttr = new THREE.BufferAttribute(this.chalkColors, 3);
    this.chalkColorAttr.setUsage(THREE.DynamicDrawUsage);
    chalkGeo.setAttribute('color', this.chalkColorAttr);
    this.chalkMat = new THREE.PointsMaterial({
      size: 0.026,
      map: softDotTexture(),
      transparent: true,
      opacity: 0.52,
      vertexColors: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const chalkPoints = new THREE.Points(chalkGeo, this.chalkMat);
    chalkPoints.frustumCulled = false;
    chalkPoints.renderOrder = 4;
    this.group.add(chalkPoints);
  }

  private buildTargetRings(count: number): void {
    for (const ring of this.targetRings) this.group.remove(ring);
    for (const mat of this.targetMats) mat.dispose();
    this.targetRings = [];
    this.targetMats = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe8c97a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(this.targetRingGeo, mat);
      ring.visible = false;
      ring.renderOrder = 3;
      this.targetRings.push(ring);
      this.targetMats.push(mat);
      this.group.add(ring);
    }
  }

  setVariant(spec: VariantSpec): void {
    this.variant = spec;
    const { table } = spec;
    const geo = getTableGeometry(table);

    this.dZone.geometry.dispose();
    this.dZone.geometry = dZoneGeometry(table.dRadius);
    this.dZone.position.set(table.lineX, LIFT, 0);
    this.dZone.visible = false;

    this.kitchenFill.geometry.dispose();
    this.kitchenFill.geometry = rectFillGeometry(
      -table.hl + ZONE_INSET, table.lineX, -table.hw + ZONE_INSET, table.hw - ZONE_INSET,
    );
    this.kitchenBorder.geometry.dispose();
    this.kitchenBorder.geometry = rectFrameGeometry(
      -table.hl + ZONE_INSET, table.lineX, -table.hw + ZONE_INSET, table.hw - ZONE_INSET, ZONE_BORDER_W,
    );
    this.kitchenZone.visible = false;

    this.anywhereZone.geometry.dispose();
    this.anywhereZone.geometry = rectFrameGeometry(
      -table.hl + ZONE_INSET, table.hl - ZONE_INSET, -table.hw + ZONE_INSET, table.hw - ZONE_INSET, ZONE_BORDER_W,
    );
    this.anywhereZone.visible = false;

    this.placeBall.geometry.dispose();
    this.placeBall.geometry = new THREE.SphereGeometry(table.ballR, 28, 18);
    this.placeBall.visible = false;

    this.placeRing.geometry.dispose();
    this.placeRing.geometry = new THREE.RingGeometry(table.ballR * 1.15, table.ballR * 1.48, 48).rotateX(-Math.PI / 2);
    this.placeRing.visible = false;
    this.targetZoneGroup.visible = false;

    this.targetRingGeo.dispose();
    this.targetRingGeo = new THREE.RingGeometry(table.ballR * 1.16, table.ballR * 1.42, 40).rotateX(-Math.PI / 2);
    this.buildTargetRings(spec.numBalls);
    this.aimGuideLine.visible = false;

    this.pocketTimers.fill(0);
    for (let i = 0; i < this.pocketRings.length && i < geo.pockets.length; i++) {
      const p = geo.pockets[i];
      this.pocketRings[i].position.set(p.cx, LIFT, p.cz);
      this.pocketRings[i].visible = false;
    }
  }

  setPlacement(active: boolean, x: number, z: number, valid: boolean, zone: InHandZone = 'd'): void {
    this.dZone.visible = active && zone === 'd' && this.variant.table.dRadius > 0.001;
    this.kitchenZone.visible = active && zone === 'kitchen';
    this.anywhereZone.visible = active && zone === 'anywhere';
    this.placeBall.visible = active;
    this.placeRing.visible = active;
    if (!active) return;
    this.placeBall.position.set(x, this.variant.table.ballR, z);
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
    const activeHover = candidates.length > 0 ? hovered : -1;
    for (let i = 0; i < this.targetRings.length; i++) {
      const ring = this.targetRings[i];
      const mat = this.targetMats[i];
      if (i >= on.length || !on[i] || (!candidateSet.has(i) && i !== selected && i !== activeHover)) {
        ring.visible = false;
        continue;
      }
      ring.visible = true;
      ring.position.set(xz[i * 2], LIFT, xz[i * 2 + 1]);
      if (i === selected) {
        mat.color.setHex(0xf3d485);
        mat.opacity = 0.85;
      } else if (i === activeHover) {
        mat.color.setHex(0xffffff);
        mat.opacity = 0.72;
      } else {
        mat.color.setHex(0xc9a65b);
        mat.opacity = 0.28;
      }
    }
  }

  setAimGuide(active: boolean, cx = 0, cz = 0, dx = 1, dz = 0, length = 0): void {
    const show = active && length > 0.01;
    this.aimGuideLine.visible = show;
    if (!show) return;
    const y = LIFT * 1.5;
    this.aimGuidePos[0] = cx;
    this.aimGuidePos[1] = y;
    this.aimGuidePos[2] = cz;
    this.aimGuidePos[3] = cx + dx * length;
    this.aimGuidePos[4] = y;
    this.aimGuidePos[5] = cz + dz * length;
    this.aimGuideAttr.needsUpdate = true;
  }

  clearHighlights(): void {
    for (const r of this.targetRings) r.visible = false;
    this.aimGuideLine.visible = false;
  }

  setChalkColor(hexColor: number): void {
    this.defaultChalkColor = hexColor;
  }

  setTargetZone(visible: boolean, x: number, z: number, radius: number): void {
    if (!visible || !Number.isFinite(radius) || radius <= 0.001) {
      this.targetZoneGroup.visible = false;
      return;
    }
    this.targetZoneGroup.position.set(x, TARGET_ZONE_Y, z);
    this.targetZoneGroup.scale.set(radius, 1, radius);
    this.targetZoneGroup.visible = true;
  }

  private setPowderTint(colorHex: number): void {
    this.tmpChalkColor.setHex(colorHex).lerp(POWDER_WHITE, 0.28);
  }

  burstChalk(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    power: number,
    miscue: boolean,
    colorHex = this.defaultChalkColor,
  ): void {
    const count = miscue ? 26 : Math.min(20, Math.max(6, Math.round(6 + power * 3)));
    const spread = miscue ? 0.42 : 0.16;
    this.setPowderTint(colorHex);
    for (let i = 0; i < count; i++) {
      const idx = this.chalkCursor;
      this.chalkCursor = (this.chalkCursor + 1) % MAX_CHALK;
      const p = this.chalkPool[idx];
      const angle = Math.random() * Math.PI * 2;
      const rad = Math.random() * spread;
      const spd = (0.12 + Math.random() * 0.35) * (miscue ? 1.5 : 0.7 + power * 0.14);
      const shade = 0.88 + Math.random() * 0.18;
      this.chalkPos[idx * 3] = x + (Math.random() - 0.5) * 0.012;
      this.chalkPos[idx * 3 + 1] = y + (Math.random() - 0.5) * 0.008;
      this.chalkPos[idx * 3 + 2] = z + (Math.random() - 0.5) * 0.012;
      p.vx = dx * spd * 0.45 + Math.cos(angle) * rad;
      p.vy = 0.06 + Math.random() * (miscue ? 0.32 : 0.16);
      p.vz = dz * spd * 0.45 + Math.sin(angle) * rad;
      p.r = Math.min(1, this.tmpChalkColor.r * shade);
      p.g = Math.min(1, this.tmpChalkColor.g * shade);
      p.b = Math.min(1, this.tmpChalkColor.b * shade);
      p.maxLife = 0.35 + Math.random() * 0.45;
      p.life = p.maxLife;
      p.gravityScale = 1;
      this.chalkColors[idx * 3] = p.r;
      this.chalkColors[idx * 3 + 1] = p.g;
      this.chalkColors[idx * 3 + 2] = p.b;
    }
    this.chalkAttr.needsUpdate = true;
    this.chalkColorAttr.needsUpdate = true;
  }

  emitChalkRub(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    count = 5,
  ): void {
    const n = Math.max(0, Math.floor(count));
    if (n === 0) return;
    this.setPowderTint(colorHex);
    for (let i = 0; i < n; i++) {
      const idx = this.chalkCursor;
      this.chalkCursor = (this.chalkCursor + 1) % MAX_CHALK;
      const p = this.chalkPool[idx];
      const angle = Math.random() * Math.PI * 2;
      const rad = 0.012 + Math.random() * 0.04;
      const inherit = 0.35 + Math.random() * 0.3;
      const shade = 0.85 + Math.random() * 0.2;
      this.chalkPos[idx * 3] = x + (Math.random() - 0.5) * 0.014;
      this.chalkPos[idx * 3 + 1] = y + (Math.random() - 0.5) * 0.012;
      this.chalkPos[idx * 3 + 2] = z + (Math.random() - 0.5) * 0.014;
      p.vx = vx * inherit + Math.cos(angle) * rad;
      p.vy = vy * inherit - 0.015 + Math.random() * 0.045;
      p.vz = vz * inherit + Math.sin(angle) * rad;
      p.r = Math.min(1, this.tmpChalkColor.r * shade);
      p.g = Math.min(1, this.tmpChalkColor.g * shade);
      p.b = Math.min(1, this.tmpChalkColor.b * shade);
      p.maxLife = 0.45 + Math.random() * 0.4;
      p.life = p.maxLife;
      p.gravityScale = 1;
      this.chalkColors[idx * 3] = p.r;
      this.chalkColors[idx * 3 + 1] = p.g;
      this.chalkColors[idx * 3 + 2] = p.b;
    }
    this.chalkAttr.needsUpdate = true;
    this.chalkColorAttr.needsUpdate = true;
  }

  emitPocketChalkCloud(
    x: number,
    y: number,
    z: number,
    colorHex: number = this.defaultChalkColor,
    count = 72,
    durationScale = 1,
  ): void {
    const n = Math.max(0, Math.min(MAX_CHALK, Math.floor(count)));
    if (n === 0) return;
    const durScale = Math.max(0.45, Math.min(1.2, durationScale));
    this.setPowderTint(colorHex);
    for (let i = 0; i < n; i++) {
      const idx = this.chalkCursor;
      this.chalkCursor = (this.chalkCursor + 1) % MAX_CHALK;
      const p = this.chalkPool[idx];
      const angle = Math.random() * Math.PI * 2;
      const offsetR = Math.random() * 0.12;
      const spd = 0.025 + Math.random() * 0.07;
      const shade = 0.62 + Math.random() * 0.25;
      this.chalkPos[idx * 3] = x + Math.cos(angle) * offsetR;
      this.chalkPos[idx * 3 + 1] = y + 0.016 + Math.random() * 0.115;
      this.chalkPos[idx * 3 + 2] = z + Math.sin(angle) * offsetR;
      p.vx = Math.cos(angle) * spd;
      p.vy = 0.015 + Math.random() * 0.036;
      p.vz = Math.sin(angle) * spd;
      p.r = Math.min(1, this.tmpChalkColor.r * shade);
      p.g = Math.min(1, this.tmpChalkColor.g * shade);
      p.b = Math.min(1, this.tmpChalkColor.b * shade);
      p.maxLife = (2.15 + Math.random() * 0.75) * durScale;
      p.life = p.maxLife;
      p.gravityScale = 0.14;
      this.chalkColors[idx * 3] = p.r;
      this.chalkColors[idx * 3 + 1] = p.g;
      this.chalkColors[idx * 3 + 2] = p.b;
    }
    this.chalkAttr.needsUpdate = true;
    this.chalkColorAttr.needsUpdate = true;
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
    if (this.targetZoneGroup.visible) {
      const wave = 0.5 + 0.5 * Math.sin(this.clock * 3.6);
      this.targetZoneDiscMat.opacity = 0.13 + 0.07 * wave;
      this.targetZoneRingMat.opacity = 0.76 + 0.18 * wave;
      this.targetZoneInnerMat.opacity = 0.36 + 0.18 * wave;
    }
    for (let i = 0; i < this.targetRings.length; i++) {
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
        this.chalkColors[i * 3] = 0;
        this.chalkColors[i * 3 + 1] = 0;
        this.chalkColors[i * 3 + 2] = 0;
      } else {
        this.chalkPos[i * 3] += p.vx * dt;
        this.chalkPos[i * 3 + 1] = Math.max(0.005, this.chalkPos[i * 3 + 1] + p.vy * dt);
        this.chalkPos[i * 3 + 2] += p.vz * dt;
        p.vx *= drag;
        p.vy = p.vy * drag - 0.15 * p.gravityScale * dt;
        p.vz *= drag;
        const fade = Math.max(0, p.life / p.maxLife);
        this.chalkColors[i * 3] = p.r * fade;
        this.chalkColors[i * 3 + 1] = p.g * fade;
        this.chalkColors[i * 3 + 2] = p.b * fade;
      }
      anyChalk = true;
    }
    if (anyChalk) {
      this.chalkAttr.needsUpdate = true;
      this.chalkColorAttr.needsUpdate = true;
    }
  }
}
