// The twenty-two balls, driven straight from the simulation's positions and orientations.

import * as THREE from 'three';

import { BALL_R, NUM_BALLS } from '../../shared/constants.ts';
import { ST_GONE, ST_POTTED } from '../../shared/physics.ts';
import type { World } from '../../shared/physics.ts';
import { makeRng } from '../../shared/rules.ts';
import { ballData, ballMaterial } from './materials.ts';

/** How far a potted ball drops into the pocket before it is out of sight, and how fast. */
const SINK_DEPTH = 0.05;
const SINK_SPEED = 0.45;

export class BallsView {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];
  /** Rest orientation of each ball, so that the maker's marks do not all line up. */
  private readonly base: THREE.Quaternion[] = [];
  /** Distance a potted ball has sunk; -1 while the ball is in play. */
  private readonly sink = new Float32Array(NUM_BALLS).fill(-1);
  private readonly q = new THREE.Quaternion();

  constructor() {
    const geometry = new THREE.SphereGeometry(BALL_R, 64, 40);
    const rand = makeRng(97);
    for (let i = 0; i < NUM_BALLS; i++) {
      const mesh = new THREE.Mesh(geometry, ballMaterial(i));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.meshes.push(mesh);
      this.group.add(mesh);
      this.base.push(new THREE.Quaternion(rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize());
    }
  }

  /** Copies the state of the simulation into the meshes and the shader data. */
  sync(world: World, dt: number): void {
    const { pos, quat, state } = world;
    for (let i = 0; i < NUM_BALLS; i++) {
      const mesh = this.meshes[i];
      const s = state[i];
      let y = pos[i * 3 + 1];
      let shown = s !== ST_GONE;
      if (s === ST_POTTED) {
        this.sink[i] = this.sink[i] < 0 ? 0 : this.sink[i] + SINK_SPEED * dt;
        y -= this.sink[i];
        shown = this.sink[i] < SINK_DEPTH;
      } else {
        this.sink[i] = -1;
      }
      mesh.visible = shown;
      ballData[i * 4 + 3] = shown ? BALL_R : 0;
      if (!shown) continue;
      mesh.position.set(pos[i * 3], y, pos[i * 3 + 2]);
      this.q.set(quat[i * 4], quat[i * 4 + 1], quat[i * 4 + 2], quat[i * 4 + 3]);
      mesh.quaternion.multiplyQuaternions(this.q, this.base[i]);
      ballData[i * 4] = pos[i * 3];
      ballData[i * 4 + 1] = y;
      ballData[i * 4 + 2] = pos[i * 3 + 2];
    }
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }
}
