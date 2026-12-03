import * as THREE from 'three';

import { BALL_R, BAULK_X, HL, HW, NUM_BALLS, ROOM_HX, ROOM_HZ, TABLE_OUT } from '../../shared/constants.ts';
import { ST_AIR, ST_MOVE } from '../../shared/physics.ts';
import type { World } from '../../shared/physics.ts';
import type { Stage } from '../render/stage.ts';
import type { AimState } from './types.ts';

const ROOM_MARGIN = 0.42;
const TABLE_KEEP_X = HL + TABLE_OUT + 0.24;
const TABLE_KEEP_Z = HW + TABLE_OUT + 0.24;
const STAND_Y = 0.84;

export type CameraMode = 'menu' | 'walk' | 'down' | 'overhead' | 'place' | 'follow';

export class CameraRig {
  mode: CameraMode = 'menu';

  walkPos = new THREE.Vector3(-2.65, STAND_Y, 0.72);
  walkYaw = -0.25;
  walkPitch = -0.28;
  downDist = 1.18;
  downLift = 0.06;
  peekYaw = 0;
  peekLift = 0;
  peeking = false;

  private readonly pos = new THREE.Vector3(-2.9, 0.92, 0.95);
  private readonly look = new THREE.Vector3(0.2, 0, 0);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly desiredUp = new THREE.Vector3(0, 1, 0);
  private readonly shotOrigin = new THREE.Vector3();
  private readonly shotDir = new THREE.Vector3(1, 0, 0);
  private menuAngle = 2.65;
  private shotElapsed = 0;

  private readonly stage: Stage;

  constructor(stage: Stage) {
    this.stage = stage;
    this.stage.camera.position.copy(this.pos);
    this.stage.camera.lookAt(this.look);
  }

  snap(pos: THREE.Vector3, look: THREE.Vector3): void {
    this.pos.copy(pos);
    this.look.copy(look);
    this.stage.camera.position.copy(pos);
    this.stage.camera.lookAt(look);
  }

  /** Aligns the standing player position behind a cue ball looking along `yaw`. */
  standBehind(cx: number, cz: number, yaw: number): void {
    const dx = Math.cos(yaw);
    const dz = Math.sin(yaw);
    this.walkPos.set(cx - dx * 1.45, STAND_Y, cz - dz * 1.45);
    this.clampWalkPosition();
    this.walkYaw = Math.atan2(cz - this.walkPos.z, cx - this.walkPos.x);
    this.walkPitch = -0.34;
  }

  beginShotFollow(cx: number, cz: number, dx: number, dz: number): void {
    this.mode = 'follow';
    this.shotElapsed = 0;
    this.shotOrigin.set(cx, BALL_R, cz);
    this.shotDir.set(dx, 0, dz).normalize();
  }

  rotateWalk(dYaw: number, dPitch: number): void {
    this.walkYaw += dYaw;
    this.walkPitch = THREE.MathUtils.clamp(this.walkPitch + dPitch, -1.15, 0.45);
  }

  moveWalk(forward: number, right: number, dt: number): void {
    if (forward === 0 && right === 0) return;
    const speed = 2.35;
    const fx = Math.cos(this.walkYaw);
    const fz = Math.sin(this.walkYaw);
    const rx = -fz;
    const rz = fx;
    const len = Math.hypot(forward, right) || 1;
    this.walkPos.x += ((fx * forward + rx * right) / len) * speed * dt;
    this.walkPos.z += ((fz * forward + rz * right) / len) * speed * dt;
    this.clampWalkPosition();
  }

  adjustDownZoom(delta: number): void {
    this.downDist = THREE.MathUtils.clamp(this.downDist + delta, 0.72, 1.68);
  }

  adjustDownLift(delta: number): void {
    this.downLift = THREE.MathUtils.clamp(this.downLift + delta, -0.06, 0.54);
  }

  orbitPeek(dYaw: number, dLift: number): void {
    this.peeking = true;
    this.peekYaw = THREE.MathUtils.clamp(this.peekYaw + dYaw, -1.35, 1.35);
    this.peekLift = THREE.MathUtils.clamp(this.peekLift + dLift, -0.05, 0.75);
  }

  endPeek(): void {
    this.peeking = false;
  }

  resetDownView(): void {
    this.downLift = 0.06;
    this.peekYaw = 0;
    this.peekLift = 0;
    this.peeking = false;
  }

  getEyePosition(): [number, number, number] {
    return [this.pos.x, this.pos.y, this.pos.z];
  }

  update(dt: number, cueX: number, cueZ: number, aim: AimState, world: World): void {
    const safeDt = Math.min(dt, 0.05);
    let lerpRate = 10;
    this.desiredUp.set(0, 1, 0);

    switch (this.mode) {
      case 'menu': {
        this.menuAngle += safeDt * 0.12;
        this.desiredPos.set(
          Math.cos(this.menuAngle) * 3.05,
          0.74 + Math.sin(this.menuAngle * 0.7) * 0.06,
          Math.sin(this.menuAngle) * 2.15,
        );
        this.desiredLook.set(0.18, 0.04, 0);
        lerpRate = 3.5;
        break;
      }
      case 'walk': {
        this.desiredPos.copy(this.walkPos);
        const cp = Math.cos(this.walkPitch);
        this.desiredLook.set(
          this.walkPos.x + Math.cos(this.walkYaw) * cp * 2.2,
          this.walkPos.y + Math.sin(this.walkPitch) * 2.2,
          this.walkPos.z + Math.sin(this.walkYaw) * cp * 2.2,
        );
        lerpRate = 16;
        break;
      }
      case 'down': {
        if (!this.peeking) {
          const back = 1 - Math.exp(-10 * safeDt);
          this.peekYaw *= 1 - back;
          this.peekLift *= 1 - back;
        }
        const viewYaw = aim.yaw + this.peekYaw;
        const dx = Math.cos(viewYaw);
        const dz = Math.sin(viewYaw);
        const aimDx = Math.cos(aim.yaw);
        const aimDz = Math.sin(aim.yaw);
        const dist = this.downDist + this.downLift * 0.45 + this.peekLift * 0.35;
        const eyeY = 0.23 + this.downLift + this.peekLift + Math.sin(aim.el) * 0.52 + (this.downDist - 1.15) * 0.08;
        this.desiredPos.set(
          THREE.MathUtils.clamp(cueX - dx * dist, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN),
          THREE.MathUtils.clamp(eyeY, 0.16, 1.05),
          THREE.MathUtils.clamp(cueZ - dz * dist, -ROOM_HZ + ROOM_MARGIN, ROOM_HZ - ROOM_MARGIN),
        );
        this.desiredLook.set(cueX + aimDx * 0.96, BALL_R + 0.012, cueZ + aimDz * 0.96);
        lerpRate = 18;
        break;
      }
      case 'overhead': {
        this.desiredPos.set(0, 2.95, 0.001);
        this.desiredLook.set(0, 0, 0);
        this.desiredUp.set(0, 0, -1);
        lerpRate = 14;
        break;
      }
      case 'place': {
        this.desiredPos.set(-2.38, 0.96, 0.001);
        this.desiredLook.set(BAULK_X - 0.04, 0, 0);
        lerpRate = 10;
        break;
      }
      case 'follow': {
        this.shotElapsed += safeDt;
        let sumX = 0;
        let sumZ = 0;
        let wSum = 0;
        for (let i = 0; i < NUM_BALLS; i++) {
          const st = world.state[i];
          if (st !== ST_MOVE && st !== ST_AIR) continue;
          const speed = Math.hypot(world.vel[i * 3], world.vel[i * 3 + 2]);
          const weight = 0.3 + speed;
          sumX += world.pos[i * 3] * weight;
          sumZ += world.pos[i * 3 + 2] * weight;
          wSum += weight;
        }
        const focusX = wSum > 0 ? sumX / wSum : this.shotOrigin.x + this.shotDir.x * 0.7;
        const focusZ = wSum > 0 ? sumZ / wSum : this.shotOrigin.z + this.shotDir.z * 0.7;
        const lift = Math.min(1, this.shotElapsed / 0.65);
        const back = 1.35 + lift * 0.72;
        const height = 0.32 + lift * 0.68;
        this.desiredPos.set(
          THREE.MathUtils.clamp(this.shotOrigin.x - this.shotDir.x * back, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN),
          height,
          THREE.MathUtils.clamp(this.shotOrigin.z - this.shotDir.z * back, -ROOM_HZ + ROOM_MARGIN, ROOM_HZ - ROOM_MARGIN),
        );
        this.desiredLook.set(
          THREE.MathUtils.lerp(this.shotOrigin.x + this.shotDir.x * 0.85, focusX, lift * 0.75),
          0.02,
          THREE.MathUtils.lerp(this.shotOrigin.z + this.shotDir.z * 0.85, focusZ, lift * 0.75),
        );
        lerpRate = 4.2;
        break;
      }
    }

    const alpha = 1 - Math.exp(-lerpRate * safeDt);
    this.pos.lerp(this.desiredPos, alpha);
    this.look.lerp(this.desiredLook, alpha);
    this.up.lerp(this.desiredUp, alpha).normalize();

    this.stage.setCanopyVisible(this.pos.y < 1.02 && this.mode !== 'overhead');

    this.stage.camera.up.copy(this.up);
    this.stage.camera.position.copy(this.pos);
    this.stage.camera.lookAt(this.look);
  }

  private clampWalkPosition(): void {
    this.walkPos.x = THREE.MathUtils.clamp(this.walkPos.x, -ROOM_HX + ROOM_MARGIN, ROOM_HX - ROOM_MARGIN);
    this.walkPos.z = THREE.MathUtils.clamp(this.walkPos.z, -ROOM_HZ + ROOM_MARGIN, ROOM_HZ - ROOM_MARGIN);
    this.walkPos.y = STAND_Y;

    if (Math.abs(this.walkPos.x) < TABLE_KEEP_X && Math.abs(this.walkPos.z) < TABLE_KEEP_Z) {
      const dx = TABLE_KEEP_X - Math.abs(this.walkPos.x);
      const dz = TABLE_KEEP_Z - Math.abs(this.walkPos.z);
      if (dx < dz) {
        this.walkPos.x = Math.sign(this.walkPos.x || -1) * TABLE_KEEP_X;
      } else {
        this.walkPos.z = Math.sign(this.walkPos.z || 1) * TABLE_KEEP_Z;
      }
    }
  }
}
