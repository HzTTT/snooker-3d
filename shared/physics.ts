// Deterministic rigid-body simulation of snooker balls.
//
// Model
//  * Balls are rigid spheres with full 3D linear and angular velocity.
//  * On the bed a ball slides (Coulomb friction acting on the slip velocity of its contact point), then
//    rolls (rolling resistance), while spin about the vertical axis decays separately. Each step is
//    integrated in closed form, including the slide -> roll transition inside the step.
//  * Ball-ball impacts: Newton restitution along the line of centres plus Coulomb friction at the contact
//    point (gives throw and spin transfer). Time of impact is solved exactly inside the step.
//  * Ball-cushion impacts on the bed: the ball touches the rubber nose above its centre, so the cushion
//    presses it into the cloth. The impact is integrated numerically in impulse space with friction at
//    both the cushion and the bed contact, compression until the normal velocity vanishes and restitution
//    until e^2 of the compression work is returned (Mathavan, Jackson & Parkin 2010).
//  * Everything else (ball in the air, pocket slate edge, pocket leather, rail tops, floor) is a generic
//    sphere contact with restitution and friction, so balls drop into pockets, rattle in the jaws, hang
//    over the edge or leave the table according to the geometry in table.ts.
//  * The cue is a body of finite mass along its axis and a small effective end mass sideways; the tip
//    sticks to the ball. Solving that impact yields ball speed, spin and squirt in one go.
//
// Only + - * / and Math.sqrt are used on the simulation path: results are bit-identical on every engine.

import {
  BALL_I, BALL_M, BALL_R, BED_HEIGHT, CUE, GRAVITY, HL, HW, LEATHER_H, LEATHER_LIP, NOSE_COS, NOSE_H, NOSE_SIN,
  NUM_BALLS, PHYS, ROOM_HX, ROOM_HZ,
} from './constants.ts';
import { ARCS, POCKETS, SEGS, SURF_BED, SURF_FLOOR, SURF_RAIL, holeAt, surfaceAt } from './table.ts';

/** On the bed, motionless. */
export const ST_REST = 0;
/** On the bed: sliding, rolling or spinning. */
export const ST_MOVE = 1;
/** Not carried by the bed: in the air, dropping into a pocket, on a rail or on the floor. */
export const ST_AIR = 2;
/** In a pocket. */
export const ST_POTTED = 3;
/** Came to rest off the bed (on a rail or on the floor). */
export const ST_OFF = 4;
/** Not in play. */
export const ST_GONE = 5;

export const EV_STRIKE = 0;
export const EV_BALL = 1;
export const EV_CUSHION = 2;
export const EV_POT = 3;
export const EV_OFF = 4;
export const EV_BOUNCE = 5;
export const EV_POCKET = 6;
export const EV_JUMP = 7;
export const EV_MISCUE = 8;

export interface SimEvent {
  /** Simulation time in seconds since the world was created. */
  t: number;
  kind: number;
  /** Ball index; for EV_BALL the lower index. */
  a: number;
  /** Other ball (EV_BALL, EV_JUMP) or pocket id (EV_POT), else -1. */
  b: number;
  /** Closing speed of the impact in m/s. */
  speed: number;
  x: number; y: number; z: number;
}

export interface Shot {
  /** Horizontal aim direction (normalised by the engine). */
  dx: number; dz: number;
  /** Cosine and sine of the cue elevation above the horizontal. */
  ec: number; es: number;
  /** Tip offset from the centre of the ball in ball radii: + right, + up (seen along the cue). */
  oa: number; ob: number;
  /** Cue speed at impact, m/s. */
  speed: number;
}

export interface WorldSnapshot {
  pos: Float64Array; vel: Float64Array; ang: Float64Array; quat: Float64Array; state: Uint8Array;
  offTable: Uint8Array; steps: number;
}

const R = BALL_R;
const M = BALL_M;
const D2 = 4 * R * R;
/** Horizontal distance between a ball on the bed and the nose line at contact. */
const RHO = R * NOSE_COS;
const NEAR = 0.06;
const MAX_EVENTS = 64;
const SPAN_EPS = 1e-9;
const CUSHION_STEPS = 400;

const PEND_NONE = 0;
const PEND_BALLS = 1;
const PEND_CUSHION = 2;

export class World {
  readonly pos = new Float64Array(NUM_BALLS * 3);
  readonly vel = new Float64Array(NUM_BALLS * 3);
  readonly ang = new Float64Array(NUM_BALLS * 3);
  /** Orientation quaternions, x y z w. */
  readonly quat = new Float64Array(NUM_BALLS * 4);
  readonly state = new Uint8Array(NUM_BALLS);
  events: SimEvent[] = [];
  steps = 0;

  /** Mean velocity of each ball over the current step. */
  private readonly disp = new Float64Array(NUM_BALLS * 3);
  private readonly offTable = new Uint8Array(NUM_BALLS);
  private readonly still = new Uint16Array(NUM_BALLS);
  private readonly jumped = new Uint8Array(NUM_BALLS);
  private pendKind = PEND_NONE;
  private pendA = 0;
  private pendB = 0;
  private pendNx = 0;
  private pendNz = 0;
  private pendPen = 0;
  private pendJaw = false;

  constructor() {
    for (let i = 0; i < NUM_BALLS; i++) {
      this.quat[i * 4 + 3] = 1;
      this.state[i] = ST_GONE;
      this.pos[i * 3 + 1] = -10;
    }
  }

  get time(): number {
    return this.steps * PHYS.dt;
  }

  get moving(): boolean {
    for (let i = 0; i < NUM_BALLS; i++) {
      const s = this.state[i];
      if (s === ST_MOVE || s === ST_AIR) return true;
    }
    return false;
  }

  /** Puts every ball listed in `on` at rest on the bed at (xz[2i], xz[2i+1]); the others leave play. */
  setLayout(xz: ArrayLike<number>, on: ArrayLike<boolean | number>): void {
    for (let i = 0; i < NUM_BALLS; i++) {
      const k = i * 3;
      this.vel[k] = this.vel[k + 1] = this.vel[k + 2] = 0;
      this.ang[k] = this.ang[k + 1] = this.ang[k + 2] = 0;
      this.offTable[i] = 0;
      this.still[i] = 0;
      if (on[i]) {
        this.pos[k] = xz[i * 2];
        this.pos[k + 1] = R;
        this.pos[k + 2] = xz[i * 2 + 1];
        this.state[i] = ST_REST;
      } else {
        this.pos[k + 1] = -10;
        this.state[i] = ST_GONE;
      }
    }
  }

  save(): WorldSnapshot {
    return {
      pos: this.pos.slice(), vel: this.vel.slice(), ang: this.ang.slice(), quat: this.quat.slice(),
      state: this.state.slice(), offTable: this.offTable.slice(), steps: this.steps,
    };
  }

  restore(s: WorldSnapshot): void {
    this.pos.set(s.pos);
    this.vel.set(s.vel);
    this.ang.set(s.ang);
    this.quat.set(s.quat);
    this.state.set(s.state);
    this.offTable.set(s.offTable);
    this.steps = s.steps;
    this.still.fill(0);
    this.events.length = 0;
  }

  /** FNV-1a hash of all positions and states: equal hashes mean the simulations agree exactly. */
  hash(): number {
    const bytes = new Uint8Array(this.pos.buffer, this.pos.byteOffset, this.pos.byteLength);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
    for (let i = 0; i < NUM_BALLS; i++) h = Math.imul(h ^ this.state[i], 0x01000193);
    return h >>> 0;
  }

  // --- Cue strike --------------------------------------------------------------------------------

  /**
   * Strikes the cue ball. Returns false (and leaves the ball alone) when the cue ball is not at rest
   * on the bed. A tip offset outside the friction cone of the chalked tip is a miscue.
   */
  strike(shot: Shot): boolean {
    if (this.state[CUE] !== ST_REST) return false;
    const hl = Math.sqrt(shot.dx * shot.dx + shot.dz * shot.dz);
    const el = Math.sqrt(shot.ec * shot.ec + shot.es * shot.es);
    if (!(hl > 1e-9) || !(el > 1e-9)) return false;
    const ax = shot.dx / hl;
    const az = shot.dz / hl;
    const ec = Math.abs(shot.ec) / el;
    const es = Math.abs(shot.es) / el;
    let oa = shot.oa;
    let ob = shot.ob;
    const om = Math.sqrt(oa * oa + ob * ob);
    if (om > PHYS.maxOffset) {
      oa *= PHYS.maxOffset / om;
      ob *= PHYS.maxOffset / om;
    }
    const oc = Math.sqrt(1 - oa * oa - ob * ob);
    const v0 = Math.min(Math.max(shot.speed, 0), PHYS.maxCueSpeed);

    // Cue axis d (towards the ball, pointing down by the elevation), its "up" u and "right" s.
    const dx = ec * ax, dy = -es, dz = ec * az;
    const ux = es * ax, uy = ec, uz = es * az;
    const sx = -az, sz = ax;
    // Contact point relative to the ball centre.
    const rx = R * (oa * sx + ob * ux - oc * dx);
    const ry = R * (ob * uy - oc * dy);
    const rz = R * (oa * sz + ob * uz - oc * dz);

    // K J = (1 + e) v0 d, with K the sum of the inverse inertia of the ball at the contact point and
    // of the cue (full mass along its axis, end mass across it).
    const kb = 1 / M + (R * R) / BALL_I;
    const ke = 1 / PHYS.cueEndMass;
    const kd = 1 / PHYS.cueMass - ke;
    const a = kb + ke - (rx * rx) / BALL_I + kd * dx * dx;
    const d = kb + ke - (ry * ry) / BALL_I + kd * dy * dy;
    const f = kb + ke - (rz * rz) / BALL_I + kd * dz * dz;
    const b = -(rx * ry) / BALL_I + kd * dx * dy;
    const c = -(rx * rz) / BALL_I + kd * dx * dz;
    const e = -(ry * rz) / BALL_I + kd * dy * dz;
    const det = a * (d * f - e * e) - b * (b * f - c * e) + c * (b * e - c * d);
    const g = ((1 + PHYS.eTip) * v0) / det;
    let jx = g * ((d * f - e * e) * dx + (c * e - b * f) * dy + (b * e - c * d) * dz);
    let jy = g * ((c * e - b * f) * dx + (a * f - c * c) * dy + (b * c - a * e) * dz);
    let jz = g * ((b * e - c * d) * dx + (b * c - a * e) * dy + (a * d - b * b) * dz);

    // Friction cone of the tip: n points from the contact point into the ball.
    const nx = -rx / R, ny = -ry / R, nz = -rz / R;
    const jn = jx * nx + jy * ny + jz * nz;
    const tx = jx - jn * nx, ty = jy - jn * ny, tz = jz - jn * nz;
    const jt = Math.sqrt(tx * tx + ty * ty + tz * tz);
    const k = CUE * 3;
    let miscue = false;
    if (jt > PHYS.muTip * jn) {
      // The tip slips off: a weak glancing blow with sliding friction only.
      miscue = true;
      const jn2 = 0.45 * jn;
      const s = jt > 0 ? (PHYS.muTip * 0.5 * jn2) / jt : 0;
      jx = jn2 * nx + s * tx;
      jy = jn2 * ny + s * ty;
      jz = jn2 * nz + s * tz;
    }
    this.vel[k] = jx / M;
    this.vel[k + 1] = jy / M;
    this.vel[k + 2] = jz / M;
    this.ang[k] = (ry * jz - rz * jy) / BALL_I;
    this.ang[k + 1] = (rz * jx - rx * jz) / BALL_I;
    this.ang[k + 2] = (rx * jy - ry * jx) / BALL_I;
    this.state[CUE] = ST_MOVE;
    this.jumped.fill(0);
    this.settleVertical(CUE);
    const vx = this.vel[k], vy = this.vel[k + 1], vz = this.vel[k + 2];
    this.emit(miscue ? EV_MISCUE : EV_STRIKE, CUE, -1, Math.sqrt(vx * vx + vy * vy + vz * vz));
    return true;
  }

  // --- Stepping ----------------------------------------------------------------------------------

  /** Advances the simulation by one fixed step. */
  step(): void {
    const dt = PHYS.dt;
    const { vel, state, disp } = this;
    let active = false;
    for (let i = 0; i < NUM_BALLS; i++) {
      const s = state[i];
      const k = i * 3;
      if (s === ST_MOVE) {
        this.evolveOnBed(i, dt);
        active = true;
      } else if (s === ST_AIR) {
        const vy0 = vel[k + 1];
        vel[k + 1] = vy0 - GRAVITY * dt;
        disp[k] = vel[k];
        disp[k + 1] = 0.5 * (vy0 + vel[k + 1]);
        disp[k + 2] = vel[k + 2];
        active = true;
      } else {
        disp[k] = disp[k + 1] = disp[k + 2] = 0;
      }
    }
    this.steps++;
    if (!active) return;

    let rem = dt;
    for (let iter = 0; iter < MAX_EVENTS; iter++) {
      const t = this.findEarliest(rem);
      if (t < 0) break;
      this.advance(t);
      rem -= t;
      this.resolvePending();
    }
    this.advance(rem);
    this.postStep(dt);
  }

  /** Steps until every ball is at rest or `maxSeconds` of simulated time have passed. */
  simulate(maxSeconds: number): number {
    const start = this.steps;
    const limit = Math.ceil(maxSeconds / PHYS.dt);
    while (this.moving && this.steps - start < limit) this.step();
    if (this.moving) this.halt();
    return (this.steps - start) * PHYS.dt;
  }

  /** Stops every ball where it is (used when a stroke exceeds its time limit). */
  halt(): void {
    for (let i = 0; i < NUM_BALLS; i++) {
      const k = i * 3;
      if (this.state[i] === ST_MOVE) this.state[i] = ST_REST;
      else if (this.state[i] === ST_AIR) {
        const x = this.pos[k], z = this.pos[k + 2];
        if (this.offTable[i]) this.state[i] = ST_OFF;
        else if (holeAt(x, z) >= 0) this.state[i] = ST_POTTED;
        else if (surfaceAt(x, z) === SURF_BED) {
          this.pos[k + 1] = R;
          this.state[i] = ST_REST;
        } else this.state[i] = ST_OFF;
      }
      this.vel[k] = this.vel[k + 1] = this.vel[k + 2] = 0;
      this.ang[k] = this.ang[k + 1] = this.ang[k + 2] = 0;
    }
  }

  private emit(kind: number, a: number, b: number, speed: number): void {
    const k = a * 3;
    this.events.push({
      t: this.steps * PHYS.dt, kind, a, b, speed,
      x: this.pos[k], y: this.pos[k + 1], z: this.pos[k + 2],
    });
  }

  /** Closed-form motion of a ball on the bed over dt: sliding, then rolling, plus vertical-spin decay. */
  private evolveOnBed(i: number, dt: number): void {
    const { vel, ang, disp } = this;
    const k = i * 3;
    let vx = vel[k], vz = vel[k + 2];
    let wx = ang[k], wy = ang[k + 1], wz = ang[k + 2];
    let px = 0, pz = 0;
    let rem = dt;

    // Slip velocity of the contact point.
    const ux = vx + R * wz;
    const uz = vz - R * wx;
    const us = Math.sqrt(ux * ux + uz * uz);
    if (us > 1e-9) {
      const mg = PHYS.muSlide * GRAVITY;
      const tSlide = us / (3.5 * mg);
      const t = tSlide < rem ? tSlide : rem;
      const ex = ux / us, ez = uz / us;
      const dvx = -mg * ex * t, dvz = -mg * ez * t;
      px += (vx + 0.5 * dvx) * t;
      pz += (vz + 0.5 * dvz) * t;
      vx += dvx;
      vz += dvz;
      const dw = ((2.5 * mg) / R) * t;
      wx += dw * ez;
      wz -= dw * ex;
      rem -= t;
      if (t === tSlide) {
        wx = vz / R;
        wz = -vx / R;
      }
    }
    if (rem > 0) {
      const sp = Math.sqrt(vx * vx + vz * vz);
      if (sp > 0) {
        const dec = PHYS.muRoll * GRAVITY;
        const tStop = sp / dec;
        if (tStop <= rem) {
          px += 0.5 * vx * tStop;
          pz += 0.5 * vz * tStop;
          vx = vz = 0;
          wx = wz = 0;
        } else {
          const f = (sp - dec * rem) / sp;
          px += 0.5 * vx * (1 + f) * rem;
          pz += 0.5 * vz * (1 + f) * rem;
          vx *= f;
          vz *= f;
          wx = vz / R;
          wz = -vx / R;
        }
      } else {
        wx = wz = 0;
      }
    }
    if (wy !== 0) {
      const d = PHYS.spinDecel * dt;
      wy = wy > d ? wy - d : wy < -d ? wy + d : 0;
    }
    vel[k] = vx;
    vel[k + 2] = vz;
    ang[k] = wx;
    ang[k + 1] = wy;
    ang[k + 2] = wz;
    disp[k] = px / dt;
    disp[k + 1] = 0;
    disp[k + 2] = pz / dt;
  }

  private advance(t: number): void {
    if (t <= 0) return;
    const { pos, disp } = this;
    for (let k = 0; k < NUM_BALLS * 3; k++) pos[k] += disp[k] * t;
  }

  /** Earliest impact within the next `rem` seconds; -1 if there is none. Fills the pending event. */
  private findEarliest(rem: number): number {
    const { pos, disp, state } = this;
    let best = rem;
    this.pendKind = PEND_NONE;

    for (let i = 0; i < NUM_BALLS - 1; i++) {
      const si = state[i];
      if (si > ST_AIR) continue;
      const ki = i * 3;
      for (let j = i + 1; j < NUM_BALLS; j++) {
        const sj = state[j];
        if (sj > ST_AIR || (si === ST_REST && sj === ST_REST)) continue;
        const kj = j * 3;
        const px = pos[kj] - pos[ki], py = pos[kj + 1] - pos[ki + 1], pz = pos[kj + 2] - pos[ki + 2];
        const wx = disp[kj] - disp[ki], wy = disp[kj + 1] - disp[ki + 1], wz = disp[kj + 2] - disp[ki + 2];
        const b = px * wx + py * wy + pz * wz;
        if (b >= 0) continue;
        const c = px * px + py * py + pz * pz - D2;
        let t = 0;
        if (c > 0) {
          const a = wx * wx + wy * wy + wz * wz;
          const disc = b * b - a * c;
          if (disc < 0) continue;
          t = (-b - Math.sqrt(disc)) / a;
        }
        if (t < best || (this.pendKind === PEND_NONE && t <= best)) {
          best = t;
          this.pendKind = PEND_BALLS;
          this.pendA = i;
          this.pendB = j;
        }
      }
    }

    for (let i = 0; i < NUM_BALLS; i++) {
      if (state[i] !== ST_MOVE) continue;
      const k = i * 3;
      const x = pos[k], z = pos[k + 2];
      if (x < HL - NEAR && x > NEAR - HL && z < HW - NEAR && z > NEAR - HW) continue;
      const wx = disp[k], wz = disp[k + 2];
      if (wx === 0 && wz === 0) continue;

      for (let s = 0; s < SEGS.length; s++) {
        const g = SEGS[s];
        const vn = wx * g.nx + wz * g.nz;
        if (vn >= 0) continue;
        const sd = (x - g.ax) * g.nx + (z - g.az) * g.nz;
        let t = 0;
        if (sd > RHO) t = (sd - RHO) / -vn;
        else if (sd < RHO - 0.012) continue;
        if (t > best) continue;
        const u = (x + wx * t - g.ax) * g.tx + (z + wz * t - g.az) * g.tz;
        if (u < -SPAN_EPS || u > g.len + SPAN_EPS) continue;
        if (t < best || this.pendKind === PEND_NONE) {
          best = t;
          this.pendKind = PEND_CUSHION;
          this.pendA = i;
          this.pendNx = g.nx;
          this.pendNz = g.nz;
          this.pendPen = sd < RHO ? RHO - sd : 0;
          this.pendJaw = !g.nose;
        }
      }

      for (let s = 0; s < ARCS.length; s++) {
        const g = ARCS[s];
        const dx = x - g.cx, dz = z - g.cz;
        const b = dx * wx + dz * wz;
        if (b >= 0) continue;
        const rr = g.r + RHO;
        const c = dx * dx + dz * dz - rr * rr;
        let t = 0;
        if (c > 0) {
          const a = wx * wx + wz * wz;
          const disc = b * b - a * c;
          if (disc < 0) continue;
          t = (-b - Math.sqrt(disc)) / a;
          if (t > best) continue;
        }
        const qx = dx + wx * t, qz = dz + wz * t;
        const ql = Math.sqrt(qx * qx + qz * qz);
        if (ql < rr - 0.012) continue;
        const tol = SPAN_EPS * ql;
        if (g.d0x * qz - g.d0z * qx < -tol || qx * g.d1z - qz * g.d1x < -tol) continue;
        if (t < best || this.pendKind === PEND_NONE) {
          best = t;
          this.pendKind = PEND_CUSHION;
          this.pendA = i;
          this.pendNx = qx / ql;
          this.pendNz = qz / ql;
          this.pendPen = ql < rr ? rr - ql : 0;
          this.pendJaw = true;
        }
      }
    }
    return this.pendKind === PEND_NONE ? -1 : best;
  }

  private resolvePending(): void {
    const { vel, disp, pos } = this;
    if (this.pendKind === PEND_BALLS) {
      const i = this.pendA, j = this.pendB;
      this.collideBalls(i, j);
      for (const b of [i, j]) {
        const k = b * 3;
        this.settleVertical(b);
        disp[k] = vel[k];
        disp[k + 1] = vel[k + 1];
        disp[k + 2] = vel[k + 2];
      }
    } else if (this.pendKind === PEND_CUSHION) {
      const i = this.pendA;
      const k = i * 3;
      const speed = this.cushionImpact(i, this.pendNx, this.pendNz, this.pendJaw);
      pos[k] += this.pendNx * this.pendPen;
      pos[k + 2] += this.pendNz * this.pendPen;
      disp[k] = vel[k];
      disp[k + 2] = vel[k + 2];
      if (speed > 0.02) this.emit(this.pendJaw ? EV_POCKET : EV_CUSHION, i, -1, speed);
    }
  }

  /** Impact between two balls: restitution along the line of centres, Coulomb friction across it. */
  private collideBalls(i: number, j: number): void {
    const { pos, vel, ang, state } = this;
    const ki = i * 3, kj = j * 3;
    let nx = pos[kj] - pos[ki], ny = pos[kj + 1] - pos[ki + 1], nz = pos[kj + 2] - pos[ki + 2];
    const dist = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (dist < 1e-12) return;
    nx /= dist;
    ny /= dist;
    nz /= dist;
    const rvx = vel[ki] - vel[kj], rvy = vel[ki + 1] - vel[kj + 1], rvz = vel[ki + 2] - vel[kj + 2];
    const vn = rvx * nx + rvy * ny + rvz * nz;
    if (vn <= 0) return;

    // Relative velocity of the two surfaces at the contact point: v_rel + R (w_i + w_j) x n.
    const sx = ang[ki] + ang[kj], sy = ang[ki + 1] + ang[kj + 1], sz = ang[ki + 2] + ang[kj + 2];
    const ux = rvx + R * (sy * nz - sz * ny) - vn * nx;
    const uy = rvy + R * (sz * nx - sx * nz) - vn * ny;
    const uz = rvz + R * (sx * ny - sy * nx) - vn * nz;
    const ut = Math.sqrt(ux * ux + uy * uy + uz * uz);
    const jn = 0.5 * (1 + PHYS.eBall) * M * vn;
    let jx = -jn * nx, jy = -jn * ny, jz = -jn * nz;
    if (ut > 1e-12) {
      const x = PHYS.muBallC * ut;
      const mu = PHYS.muBallA + PHYS.muBallB / (1 + x + 0.5 * x * x + (x * x * x) / 6);
      const need = (M * ut) / 7;
      const jt = (mu * jn < need ? mu * jn : need) / ut;
      jx -= jt * ux;
      jy -= jt * uy;
      jz -= jt * uz;
    }
    vel[ki] += jx / M;
    vel[ki + 1] += jy / M;
    vel[ki + 2] += jz / M;
    vel[kj] -= jx / M;
    vel[kj + 1] -= jy / M;
    vel[kj + 2] -= jz / M;
    // Both balls receive the same change of angular velocity: (R n) x J / I.
    const f = R / BALL_I;
    const dwx = f * (ny * jz - nz * jy), dwy = f * (nz * jx - nx * jz), dwz = f * (nx * jy - ny * jx);
    ang[ki] += dwx;
    ang[ki + 1] += dwy;
    ang[ki + 2] += dwz;
    ang[kj] += dwx;
    ang[kj + 1] += dwy;
    ang[kj + 2] += dwz;
    if (state[i] === ST_REST) state[i] = ST_MOVE;
    if (state[j] === ST_REST) state[j] = ST_MOVE;
    this.emit(EV_BALL, i, j, vn);
  }

  /** A ball on the bed that picked up vertical velocity either leaves the cloth or is stopped by it. */
  private settleVertical(i: number): void {
    const { vel, state } = this;
    if (state[i] !== ST_MOVE) return;
    const k = i * 3;
    if (vel[k + 1] < -PHYS.vSettle) this.contact(i, 0, 1, 0, PHYS.eBed, PHYS.muBed);
    if (vel[k + 1] > PHYS.vSettle) state[i] = ST_AIR;
    else vel[k + 1] = 0;
  }

  /**
   * Generic impact of ball i against an immovable surface with unit normal n (surface -> ball).
   * Returns the closing speed, 0 if the ball was not approaching.
   */
  private contact(i: number, nx: number, ny: number, nz: number, e: number, mu: number): number {
    const { vel, ang } = this;
    const k = i * 3;
    const wx = ang[k], wy = ang[k + 1], wz = ang[k + 2];
    // Velocity of the contact point: v + w x (-R n).
    const cx = vel[k] - R * (wy * nz - wz * ny);
    const cy = vel[k + 1] - R * (wz * nx - wx * nz);
    const cz = vel[k + 2] - R * (wx * ny - wy * nx);
    const vn = cx * nx + cy * ny + cz * nz;
    if (vn >= 0) return 0;
    const jn = -(1 + (-vn < PHYS.vSettle ? 0 : e)) * M * vn;
    const ux = cx - vn * nx, uy = cy - vn * ny, uz = cz - vn * nz;
    const ut = Math.sqrt(ux * ux + uy * uy + uz * uz);
    let jx = jn * nx, jy = jn * ny, jz = jn * nz;
    if (ut > 1e-12) {
      const need = (2 * M * ut) / 7;
      const jt = (mu * jn < need ? mu * jn : need) / ut;
      jx -= jt * ux;
      jy -= jt * uy;
      jz -= jt * uz;
    }
    vel[k] += jx / M;
    vel[k + 1] += jy / M;
    vel[k + 2] += jz / M;
    const f = -R / BALL_I;
    ang[k] += f * (ny * jz - nz * jy);
    ang[k + 1] += f * (nz * jx - nx * jz);
    ang[k + 2] += f * (nx * jy - ny * jx);
    return -vn;
  }

  /**
   * Impact of a ball on the bed with a cushion nose whose horizontal normal (cushion -> table) is n.
   * Works in the frame (n, y, t = n x y). The cushion touches the ball at r_I = R (-cos, sin, 0), the
   * bed at r_C = (0, -R, 0); both contacts carry Coulomb friction and the bed supplies whatever normal
   * impulse keeps the ball on the cloth. Returns the incoming normal speed.
   */
  private cushionImpact(i: number, nx: number, nz: number, jaw: boolean): number {
    const { vel, ang } = this;
    const k = i * 3;
    const tx = -nz, tz = nx;
    let vn = vel[k] * nx + vel[k + 2] * nz;
    let vt = vel[k] * tx + vel[k + 2] * tz;
    if (vn >= 0) return 0;
    let wn = ang[k] * nx + ang[k + 2] * nz;
    let wt = ang[k] * tx + ang[k + 2] * tz;
    let wy = ang[k + 1];
    const s = NOSE_SIN, c = NOSE_COS;
    const vIn = -vn;
    const dP = (M * vIn) / (c * CUSHION_STEPS);
    const stick = (2 * M) / 7;
    const eRest = jaw ? PHYS.eJaw : PHYS.eCushion;
    const muWall = jaw ? PHYS.muJaw : PHYS.muCushion;
    const target = eRest * eRest;
    let wc = 0, wr = 0;
    let compressing = true;

    for (let iter = 0; iter < CUSHION_STEPS * 12; iter++) {
      // Slip at the cushion (in its tangent plane: along t and along e2 = (sin, cos, 0)) and at the bed.
      const uIt = vt + R * (s * wn + c * wy);
      const uI2 = s * vn - R * wt;
      const uCn = vn + R * wt;
      const uCt = vt - R * wn;

      let fIt = 0, fI2 = 0;
      const magI = Math.sqrt(uIt * uIt + uI2 * uI2);
      if (magI > 1e-12) {
        const need = stick * magI;
        const lim = muWall * dP;
        const fI = (lim < need ? lim : need) / magI;
        fIt = -fI * uIt;
        fI2 = -fI * uI2;
      }
      let dPC = s * dP - c * fI2;
      if (dPC < 0) dPC = 0;
      let gn = 0, gt = 0;
      const magC = Math.sqrt(uCn * uCn + uCt * uCt);
      if (magC > 1e-12) {
        const need = stick * magC;
        const lim = PHYS.muSlide * dPC;
        const fC = (lim < need ? lim : need) / magC;
        gn = -fC * uCn;
        gt = -fC * uCt;
      }

      const dvn = (c * dP + s * fI2 + gn) / M;
      const dvt = (fIt + gt) / M;
      const dwn = (R * (s * fIt - gt)) / BALL_I;
      const dwy = (R * c * fIt) / BALL_I;
      const dwt = (R * (gn - fI2)) / BALL_I;

      // Fraction of this increment to apply (1 except on the very last one). Within an increment the
      // normal velocity is linear in the impulse, so the work is quadratic in the fraction.
      let frac = 1;
      let done = false;
      const vn1 = vn + dvn;
      if (compressing) {
        if (vn1 >= 0) {
          const f = dvn > 0 ? -vn / dvn : 1;
          wc += dP * f * c * (-vn * 0.5);
          compressing = false;
          const dw = dP * (1 - f) * c * (vn1 * 0.5);
          if (wr + dw >= target * wc) {
            frac = f + Math.sqrt((2 * (target * wc - wr)) / (c * dP * dvn));
            done = true;
          } else wr += dw;
        } else {
          wc += dP * c * (-(vn + vn1) * 0.5);
        }
      } else {
        const dw = dP * c * ((vn + vn1) * 0.5);
        if (wr + dw >= target * wc) {
          const need = (target * wc - wr) / (c * dP);
          frac = dvn > 1e-15 ? (Math.sqrt(vn * vn + 2 * dvn * need) - vn) / dvn : need / vn;
          done = true;
        } else wr += dw;
      }
      vn += dvn * frac;
      vt += dvt * frac;
      wn += dwn * frac;
      wy += dwy * frac;
      wt += dwt * frac;
      if (done) break;
    }

    vel[k] = vn * nx + vt * tx;
    vel[k + 2] = vn * nz + vt * tz;
    ang[k] = wn * nx + wt * tx;
    ang[k + 1] = wy;
    ang[k + 2] = wn * nz + wt * tz;
    return vIn;
  }

  private postStep(dt: number): void {
    const { pos, vel, ang, quat, state } = this;

    for (let i = 0; i < NUM_BALLS; i++) {
      const s = state[i];
      const k = i * 3;
      if (s === ST_MOVE) {
        const x = pos[k], z = pos[k + 2];
        if ((x > HL || x < -HL || z > HW || z < -HW) && holeAt(x, z) >= 0) {
          state[i] = ST_AIR;
        } else if (
          vel[k] === 0 && vel[k + 2] === 0 && ang[k] === 0 && ang[k + 1] === 0 && ang[k + 2] === 0
        ) {
          state[i] = ST_REST;
        }
      } else if (s === ST_AIR) {
        this.airContacts(i, dt);
      }
    }

    // Safety net: separate balls that ended the step overlapping.
    for (let i = 0; i < NUM_BALLS - 1; i++) {
      if (state[i] > ST_AIR) continue;
      const ki = i * 3;
      for (let j = i + 1; j < NUM_BALLS; j++) {
        if (state[j] > ST_AIR || (state[i] === ST_REST && state[j] === ST_REST)) continue;
        const kj = j * 3;
        const dx = pos[kj] - pos[ki], dy = pos[kj + 1] - pos[ki + 1], dz = pos[kj + 2] - pos[ki + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= D2 || d2 < 1e-18) continue;
        const d = Math.sqrt(d2);
        const push = (0.5 * (2 * R - d)) / d;
        const onBedI = state[i] !== ST_AIR, onBedJ = state[j] !== ST_AIR;
        pos[ki] -= dx * push;
        pos[ki + 2] -= dz * push;
        pos[kj] += dx * push;
        pos[kj + 2] += dz * push;
        if (!onBedI) pos[ki + 1] -= dy * push;
        if (!onBedJ) pos[kj + 1] += dy * push;
      }
    }

    // The cue ball passing over another ball (jump shot).
    if (state[CUE] === ST_AIR && !this.offTable[CUE] && pos[CUE * 3 + 1] > 1.2 * R) {
      const cx = pos[0], cy = pos[1], cz = pos[2];
      for (let j = 1; j < NUM_BALLS; j++) {
        if (state[j] > ST_MOVE || this.jumped[j]) continue;
        const dx = pos[j * 3] - cx, dz = pos[j * 3 + 2] - cz;
        if (dx * dx + dz * dz < 0.96 * D2 && cy > pos[j * 3 + 1] + 0.2 * R) {
          this.jumped[j] = 1;
          this.emit(EV_JUMP, CUE, j, 0);
        }
      }
    }

    // Orientation.
    const h = 0.5 * dt;
    for (let i = 0; i < NUM_BALLS; i++) {
      if (state[i] !== ST_MOVE && state[i] !== ST_AIR) continue;
      const k = i * 3, q = i * 4;
      const wx = ang[k], wy = ang[k + 1], wz = ang[k + 2];
      if (wx === 0 && wy === 0 && wz === 0) continue;
      const qx = quat[q], qy = quat[q + 1], qz = quat[q + 2], qw = quat[q + 3];
      const ax = qx + h * (wx * qw + wy * qz - wz * qy);
      const ay = qy + h * (wy * qw + wz * qx - wx * qz);
      const az = qz + h * (wz * qw + wx * qy - wy * qx);
      const aw = qw - h * (wx * qx + wy * qy + wz * qz);
      const l = Math.sqrt(ax * ax + ay * ay + az * az + aw * aw);
      quat[q] = ax / l;
      quat[q + 1] = ay / l;
      quat[q + 2] = az / l;
      quat[q + 3] = aw / l;
    }
  }

  /** Contacts of a ball that is not carried by the bed. */
  private airContacts(i: number, dt: number): void {
    const { pos, vel, state } = this;
    const k = i * 3;

    if (this.offTable[i]) {
      const floorY = R - BED_HEIGHT;
      if (pos[k + 1] < floorY) {
        const sp = this.contact(i, 0, 1, 0, PHYS.eFloor, PHYS.muFloor);
        pos[k + 1] = floorY;
        if (vel[k + 1] < PHYS.vSettle) vel[k + 1] = 0;
        if (sp > 0.3) this.emit(EV_BOUNCE, i, -1, sp);
        this.rollingDrag(i, PHYS.rollFloor * GRAVITY * dt);
        const v2 = vel[k] * vel[k] + vel[k + 1] * vel[k + 1] + vel[k + 2] * vel[k + 2];
        if (v2 < 1e-4) {
          if (++this.still[i] > 150) this.park(i);
        } else this.still[i] = 0;
      }
      if (pos[k] > ROOM_HX - R) {
        this.contact(i, -1, 0, 0, PHYS.eFloor, PHYS.muFloor);
        pos[k] = ROOM_HX - R;
      } else if (pos[k] < R - ROOM_HX) {
        this.contact(i, 1, 0, 0, PHYS.eFloor, PHYS.muFloor);
        pos[k] = R - ROOM_HX;
      }
      if (pos[k + 2] > ROOM_HZ - R) {
        this.contact(i, 0, 0, -1, PHYS.eFloor, PHYS.muFloor);
        pos[k + 2] = ROOM_HZ - R;
      } else if (pos[k + 2] < R - ROOM_HZ) {
        this.contact(i, 0, 0, 1, PHYS.eFloor, PHYS.muFloor);
        pos[k + 2] = R - ROOM_HZ;
      }
      return;
    }

    // Rubber noses: a horizontal edge at nose height.
    const x0 = pos[k], z0 = pos[k + 2];
    if (pos[k + 1] < NOSE_H + R && (x0 > HL - NEAR || x0 < NEAR - HL || z0 > HW - NEAR || z0 < NEAR - HW)) {
      for (let s = 0; s < SEGS.length; s++) {
        const g = SEGS[s];
        const x = pos[k], z = pos[k + 2];
        const sd = (x - g.ax) * g.nx + (z - g.az) * g.nz;
        if (sd < 0 || sd >= R) continue;
        const u = (x - g.ax) * g.tx + (z - g.az) * g.tz;
        if (u < 0 || u > g.len) continue;
        this.noseContact(i, sd, g.nx, g.nz);
      }
      for (let s = 0; s < ARCS.length; s++) {
        const g = ARCS[s];
        const qx = pos[k] - g.cx, qz = pos[k + 2] - g.cz;
        const ql = Math.sqrt(qx * qx + qz * qz);
        const sd = ql - g.r;
        if (sd < 0 || sd >= R) continue;
        if (g.d0x * qz - g.d0z * qx < 0 || qx * g.d1z - qz * g.d1x < 0) continue;
        this.noseContact(i, sd, qx / ql, qz / ql);
      }
    }

    const x = pos[k], z = pos[k + 2];
    const h = holeAt(x, z);
    if (h >= 0) {
      this.pocketContacts(i, h);
      return;
    }
    const surf = surfaceAt(x, z);
    if (surf === SURF_FLOOR) {
      this.offTable[i] = 1;
      this.still[i] = 0;
      this.emit(EV_OFF, i, -1, 0);
    } else if (surf === SURF_BED) {
      if (pos[k + 1] < R) {
        const sp = this.contact(i, 0, 1, 0, PHYS.eBed, PHYS.muBed);
        pos[k + 1] = R;
        if (vel[k + 1] < PHYS.vSettle) {
          vel[k + 1] = 0;
          state[i] = ST_MOVE;
        }
        if (sp > 0.15) this.emit(EV_BOUNCE, i, -1, sp);
      }
    } else if (surf === SURF_RAIL && pos[k + 1] < NOSE_H + R) {
      const sp = this.contact(i, 0, 1, 0, PHYS.eRailTop, PHYS.muRailTop);
      pos[k + 1] = NOSE_H + R;
      if (vel[k + 1] < PHYS.vSettle) vel[k + 1] = 0;
      if (sp > 0.15) this.emit(EV_BOUNCE, i, -1, sp);
      this.rollingDrag(i, PHYS.rollFloor * GRAVITY * dt);
      const v2 = vel[k] * vel[k] + vel[k + 2] * vel[k + 2];
      if (v2 < 1e-4) {
        if (++this.still[i] > 150) {
          this.emit(EV_OFF, i, -1, 0);
          this.park(i);
        }
      } else this.still[i] = 0;
    }
  }

  private park(i: number): void {
    const k = i * 3;
    this.state[i] = ST_OFF;
    this.vel[k] = this.vel[k + 1] = this.vel[k + 2] = 0;
    this.ang[k] = this.ang[k + 1] = this.ang[k + 2] = 0;
  }

  /** Rolling resistance for a ball rolling on a rail or on the floor. */
  private rollingDrag(i: number, dec: number): void {
    const { vel, ang } = this;
    const k = i * 3;
    const sp = Math.sqrt(vel[k] * vel[k] + vel[k + 2] * vel[k + 2]);
    const f = sp > dec ? (sp - dec) / sp : 0;
    vel[k] *= f;
    vel[k + 2] *= f;
    ang[k] *= f;
    ang[k + 1] *= f;
    ang[k + 2] *= f;
  }

  /** Airborne ball against the nose edge, `sd` being its horizontal distance from the nose (0..R). */
  private noseContact(i: number, sd: number, nx: number, nz: number): void {
    const { pos } = this;
    const k = i * 3;
    const dy = pos[k + 1] - NOSE_H;
    const d2 = sd * sd + dy * dy;
    if (d2 >= R * R || d2 < 1e-18) return;
    const d = Math.sqrt(d2);
    const ex = (sd * nx) / d, ey = dy / d, ez = (sd * nz) / d;
    const sp = this.contact(i, ex, ey, ez, PHYS.eNoseAir, PHYS.muNoseAir);
    const pen = R - d;
    pos[k] += ex * pen;
    pos[k + 1] += ey * pen;
    pos[k + 2] += ez * pen;
    if (sp > 0.1) this.emit(EV_CUSHION, i, -1, sp);
  }

  /** Ball over the slate hole of pocket h: leather at the back, slate edge, cup below the bed. */
  private pocketContacts(i: number, h: number): void {
    const { pos, vel, ang, state } = this;
    const k = i * 3;
    const p = POCKETS[h];
    let dx = pos[k] - p.cx, dz = pos[k + 2] - p.cz;
    let d = Math.sqrt(dx * dx + dz * dz);

    // Back of the pocket. The padded leather overhangs the opening, so a ball driven into it meets the
    // lower edge of the roll above its own centre and is thrown downwards; underneath, the leather is a
    // wall set back from that edge.
    if (d > 1e-9 && dx * p.ux + dz * p.uz > 0) {
      const g = p.rWall - d;
      const dy = pos[k + 1] - LEATHER_H;
      const d2 = g * g + dy * dy;
      if (d2 < R * R && d2 > 1e-18) {
        const d3 = Math.sqrt(d2);
        const f = g / (d * d3);
        const nx = -dx * f, ny = dy / d3, nz = -dz * f;
        const sp = this.contact(i, nx, ny, nz, PHYS.eLeather, PHYS.muLeather);
        const pen = R - d3;
        pos[k] += nx * pen;
        pos[k + 1] += ny * pen;
        pos[k + 2] += nz * pen;
        if (sp > 0.15) this.emit(EV_POCKET, i, h, sp);
        dx = pos[k] - p.cx;
        dz = pos[k + 2] - p.cz;
        d = Math.sqrt(dx * dx + dz * dz);
      }
      const lim = p.rWall + LEATHER_LIP - R;
      if (d > lim && pos[k + 1] < LEATHER_H) {
        const nx = -dx / d, nz = -dz / d;
        const sp = this.contact(i, nx, 0, nz, PHYS.eLeather, PHYS.muLeather);
        pos[k] += nx * (d - lim);
        pos[k + 2] += nz * (d - lim);
        if (sp > 0.15) this.emit(EV_POCKET, i, h, sp);
        dx = pos[k] - p.cx;
        dz = pos[k + 2] - p.cz;
        d = Math.sqrt(dx * dx + dz * dz);
      }
    }

    const y = pos[k + 1];
    if (d > 1e-9) {
      const gap = p.rHole - d;
      if (y >= 0) {
        // Slate edge: the closest point of the rim circle lies radially outwards at bed level.
        const d2 = gap * gap + y * y;
        if (d2 < R * R && d2 > 1e-18) {
          const d3 = Math.sqrt(d2);
          const nx = (-dx / d) * (gap / d3), ny = y / d3, nz = (-dz / d) * (gap / d3);
          const sp = this.contact(i, nx, ny, nz, PHYS.eRim, PHYS.muRim);
          const pen = R - d3;
          pos[k] += nx * pen;
          pos[k + 1] += ny * pen;
          pos[k + 2] += nz * pen;
          if (sp > 0.25) this.emit(EV_POCKET, i, h, sp);
        }
      } else if (gap < R) {
        const nx = -dx / d, nz = -dz / d;
        const sp = this.contact(i, nx, 0, nz, PHYS.eLeather, PHYS.muLeather);
        pos[k] += nx * (R - gap);
        pos[k + 2] += nz * (R - gap);
        if (sp > 0.25) this.emit(EV_POCKET, i, h, sp);
      }
    }

    if (pos[k + 1] < -PHYS.potDepth) {
      state[i] = ST_POTTED;
      vel[k] = vel[k + 1] = vel[k + 2] = 0;
      ang[k] = ang[k + 1] = ang[k + 2] = 0;
      this.emit(EV_POT, i, h, 0);
    }
  }
}
