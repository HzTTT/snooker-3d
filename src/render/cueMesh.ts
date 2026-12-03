// A snooker cue: chalked leather tip, brass ferrule, ash shaft spliced into an ebony butt.
// The group's origin is the tip and its +y axis points the way the cue is aimed.

import * as THREE from 'three';

import { BALL_R } from '../../shared/constants.ts';
import { CUE_BUTT_R, CUE_LENGTH, CUE_TIP_R } from '../../shared/cue.ts';
import type { Materials } from './materials.ts';

const TIP_LEN = 0.007;
const FERRULE_LEN = 0.012;
const UP = new THREE.Vector3(0, 1, 0);

/** Radius of the cue at distance s from the tip. */
const radiusAt = (s: number): number => CUE_TIP_R + (CUE_BUTT_R - CUE_TIP_R) * (s / CUE_LENGTH);

export interface CuePose {
  /** Cue ball centre. */
  x: number; z: number;
  /** Horizontal aim (unit). */
  dx: number; dz: number;
  /** Elevation in radians, tip offset in ball radii, distance of the tip from the ball. */
  el: number; oa: number; ob: number; pull: number;
}

export class CueView {
  readonly group = new THREE.Group();
  private readonly dir = new THREE.Vector3();

  constructor(mat: Materials) {
    const wood: THREE.Vector2[] = [];
    const start = TIP_LEN + FERRULE_LEN;
    const n = 48;
    // Butt first, so that the texture's ferrule end (v = 1) lands at the tip and the surface faces outwards.
    wood.push(new THREE.Vector2(0, -CUE_LENGTH), new THREE.Vector2(CUE_BUTT_R * 0.8, -CUE_LENGTH));
    for (let i = n; i >= 0; i--) {
      const s = start + ((CUE_LENGTH - 0.004 - start) * i) / n;
      wood.push(new THREE.Vector2(radiusAt(s), -s));
    }
    const shaft = new THREE.Mesh(new THREE.LatheGeometry(wood, 24), mat.cueWood);
    const ferrule = new THREE.Mesh(
      new THREE.CylinderGeometry(radiusAt(TIP_LEN), radiusAt(start), FERRULE_LEN, 24, 1, true).translate(0, -TIP_LEN - FERRULE_LEN / 2, 0),
      mat.brass,
    );
    const tip = new THREE.Mesh(
      new THREE.LatheGeometry([
        new THREE.Vector2(radiusAt(TIP_LEN), -TIP_LEN), new THREE.Vector2(CUE_TIP_R, -0.0026),
      ], 24),
      mat.cueTip,
    );
    const dome = new THREE.Mesh(
      new THREE.LatheGeometry([
        new THREE.Vector2(CUE_TIP_R, -0.0026), new THREE.Vector2(CUE_TIP_R * 0.86, -0.0011),
        new THREE.Vector2(CUE_TIP_R * 0.5, -0.0003), new THREE.Vector2(0, 0),
      ], 24),
      mat.chalk,
    );
    for (const m of [shaft, ferrule, tip, dome]) {
      m.castShadow = true;
      this.group.add(m);
    }
    this.group.visible = false;
  }

  /** Addresses the cue ball as the physics does: see World.strike for the frame. */
  address(p: CuePose): void {
    const ce = Math.cos(p.el), se = Math.sin(p.el);
    const oc = Math.sqrt(Math.max(0, 1 - p.oa * p.oa - p.ob * p.ob));
    const d = this.dir.set(ce * p.dx, -se, ce * p.dz);
    // Contact point: right * oa + up * ob - d * oc, in ball radii from the centre.
    const px = p.x + BALL_R * (-p.oa * p.dz + p.ob * se * p.dx - oc * d.x);
    const py = BALL_R + BALL_R * (p.ob * ce - oc * d.y);
    const pz = p.z + BALL_R * (p.oa * p.dx + p.ob * se * p.dz - oc * d.z);
    this.group.position.set(px - d.x * p.pull, py - d.y * p.pull, pz - d.z * p.pull);
    this.group.quaternion.setFromUnitVectors(UP, d);
    this.group.visible = true;
  }

  /** Puts the tip at `tip`, pointing along the unit vector `dir`. */
  place(tip: THREE.Vector3, dir: THREE.Vector3): void {
    this.group.position.copy(tip);
    this.group.quaternion.setFromUnitVectors(UP, dir);
    this.group.visible = true;
  }

  hide(): void {
    this.group.visible = false;
  }
}
