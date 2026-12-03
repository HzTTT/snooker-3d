// Aiming aid drawn on the cloth: the predicted path of the cue ball up to its first contact, the place
// it will be when it gets there, and (optionally) the way both balls leave.

import * as THREE from 'three';

import { BALL_R } from '../../shared/constants.ts';

const MAX_POINTS = 512;
const LIFT = 0.0016;

/** A flat ribbon along a polyline of (x, z) points. */
class Ribbon {
  readonly mesh: THREE.Mesh;
  private readonly position: THREE.BufferAttribute;
  private readonly width: number;

  constructor(width: number, opacity: number) {
    this.width = width;
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 2 * 3), 3);
    this.position.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    const index: number[] = [];
    for (let i = 0; i < MAX_POINTS - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geometry.setIndex(index);
    geometry.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** `xz` holds n points; an empty line hides the ribbon. */
  set(xz: ArrayLike<number>, n: number): void {
    const count = Math.min(n, MAX_POINTS);
    const a = this.position.array as Float32Array;
    for (let i = 0; i < count; i++) {
      const j = Math.min(i + 1, count - 1);
      const k = Math.max(i - 1, 0);
      let tx = xz[j * 2] - xz[k * 2], tz = xz[j * 2 + 1] - xz[k * 2 + 1];
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const ox = (-tz * this.width) / 2, oz = (tx * this.width) / 2;
      a.set([xz[i * 2] + ox, LIFT, xz[i * 2 + 1] + oz, xz[i * 2] - ox, LIFT, xz[i * 2 + 1] - oz], i * 6);
    }
    this.position.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, count > 1 ? (count - 1) * 6 : 0);
  }
  setColor(hex: number): void {
    (this.mesh.material as THREE.MeshBasicMaterial).color.setHex(hex);
  }
}

export interface GuideData {
  /** Cue ball path as x, z pairs. */
  path: ArrayLike<number>;
  n: number;
  /** Cue ball centre at the first contact with a ball. */
  ghost: readonly [number, number] | null;
  /** Unit directions in which the object ball and the cue ball leave the contact. */
  objDir: readonly [number, number] | null;
  cueDir: readonly [number, number] | null;
  /** Centre of the object ball at contact. */
  objAt: readonly [number, number] | null;
  /** First object ball hit along the predicted path, or -1. */
  firstHit?: number;
  /** True if tip offset exceeds chalk grip (miscue warning). */
  miscue?: boolean;
}

export class AimGuide {
  readonly group = new THREE.Group();
  private readonly path = new Ribbon(0.0042, 0.52);
  private readonly objLine = new Ribbon(0.0042, 0.44);
  private readonly cueLine = new Ribbon(0.003, 0.28);
  private readonly ghost: THREE.Mesh;

  constructor() {
    this.ghost = new THREE.Mesh(
      new THREE.RingGeometry(BALL_R - 0.0022, BALL_R, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.65, depthWrite: false, polygonOffset: true,
        polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      }),
    );
    this.ghost.renderOrder = 2;
    this.group.add(this.path.mesh, this.objLine.mesh, this.cueLine.mesh, this.ghost);
    this.group.visible = false;
  }

  /** level 0 hides the guide, 1 shows the path and the ghost ball, 2 adds the leaving directions. */
  update(data: GuideData | null, level: number, tone: 'ok' | 'warn' | 'miscue' = 'ok'): void {
    this.group.visible = data !== null && level > 0;
    if (!data || level === 0) return;
    const tint = tone === 'miscue' ? 0xf27070 : tone === 'warn' ? 0xf2bf66 : 0xfaf6ec;
    this.path.setColor(tint);
    this.objLine.setColor(tone === 'ok' ? 0xe8c97a : tint);
    this.cueLine.setColor(0xd8e6f5);
    (this.ghost.material as THREE.MeshBasicMaterial).color.setHex(tint);
    this.path.set(data.path, data.n);
    this.ghost.visible = data.ghost !== null;
    if (data.ghost) this.ghost.position.set(data.ghost[0], LIFT, data.ghost[1]);
    const stub = (line: Ribbon, from: readonly [number, number] | null, dir: readonly [number, number] | null, len: number): void => {
      if (level < 2 || !from || !dir) line.set([], 0);
      else line.set([from[0], from[1], from[0] + dir[0] * len, from[1] + dir[1] * len], 2);
    };
    stub(this.objLine, data.objAt, data.objDir, 0.52);
    stub(this.cueLine, data.ghost, data.cueDir, 0.34);
  }
}
