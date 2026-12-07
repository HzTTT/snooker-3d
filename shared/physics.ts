import { CUE, GRAVITY, NUM_BALLS, PHYS, ROOM_HX, ROOM_HZ } from './constants.ts';
import { resolveTableSpec } from './equipment.ts';
import type { CuePhysicsProfile, TableTierId } from './equipment.ts';
import { SURF_BED, SURF_FLOOR, SURF_RAIL, getTableGeometry } from './table.ts';
import type { TableGeo } from './table.ts';
import { TABLE_SPECS, getVariant } from './variants.ts';
import type { GameVariant, TableSpec } from './variants.ts';

export const ST_REST = 0;
export const ST_MOVE = 1;
export const ST_AIR = 2;
export const ST_POTTED = 3;
export const ST_OFF = 4;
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

export type PocketSurface = 'jaw' | 'leather' | 'rim';

export interface SimEvent {
  t: number;
  kind: number;
  a: number;
  b: number;
  speed: number;
  x: number; y: number; z: number;
  oa?: number;
  ob?: number;
  es?: number;
  tanSpeed?: number;
  surface?: PocketSurface;
}

type SimEventMeta = Pick<SimEvent, 'oa' | 'ob' | 'es' | 'tanSpeed' | 'surface'>;

export interface Shot {
  dx: number; dz: number;
  ec: number; es: number;
  oa: number; ob: number;
  speed: number;
}

export interface PhysicsModifiers {
  pocketScale?: number;
  frictionScale?: number;
  restitutionScale?: number;
  windX?: number;
  windZ?: number;
}

export interface WorldSnapshot {
  pos: Float64Array; vel: Float64Array; ang: Float64Array; quat: Float64Array; state: Uint8Array;
  offTable: Uint8Array; jumped: Uint8Array; steps: number;
  modPocket: number; modFriction: number; modRestitution: number; modWindX: number; modWindZ: number;
}

const NEAR = 0.06;
const MAX_EVENTS = 64;
const SPAN_EPS = 1e-9;
const CUSHION_STEPS = 400;

const PEND_NONE = 0;
const PEND_BALLS = 1;
const PEND_CUSHION = 2;

export class World {
  readonly spec: TableSpec;
  readonly geo: TableGeo;
  readonly numBalls: number;
  readonly ballR: number;
  readonly ballM: number;
  readonly ballI: number;
  readonly d2: number;
  readonly rho: number;
  readonly pos: Float64Array;
  readonly vel: Float64Array;
  readonly ang: Float64Array;
  readonly quat: Float64Array;
  readonly state: Uint8Array;
  events: SimEvent[] = [];
  steps = 0;

  private readonly near: number;
  private readonly disp: Float64Array;
  private readonly offTable: Uint8Array;
  private readonly still: Uint16Array;
  private readonly jumped: Uint8Array;
  private pendKind = PEND_NONE;
  private pendA = 0;
  private pendB = 0;
  private pendNx = 0;
  private pendNz = 0;
  private pendPen = 0;
  private pendJaw = false;
  private modPocket = 1;
  private modFriction = 1;
  private modRestitution = 1;
  private modWindX = 0;
  private modWindZ = 0;

  constructor(spec: TableSpec = TABLE_SPECS.snooker12, numBalls = NUM_BALLS) {
    this.spec = spec;
    this.geo = getTableGeometry(spec);
    this.numBalls = numBalls;
    this.ballR = spec.ballR;
    this.ballM = spec.ballM;
    this.ballI = spec.ballI;
    this.d2 = 4 * spec.ballR * spec.ballR;
    this.rho = spec.ballR * spec.noseCos;
    this.near = NEAR > 2.5 * spec.ballR ? NEAR : 2.5 * spec.ballR;

    this.pos = new Float64Array(numBalls * 3);
    this.vel = new Float64Array(numBalls * 3);
    this.ang = new Float64Array(numBalls * 3);
    this.quat = new Float64Array(numBalls * 4);
    this.state = new Uint8Array(numBalls);
    this.disp = new Float64Array(numBalls * 3);
    this.offTable = new Uint8Array(numBalls);
    this.still = new Uint16Array(numBalls);
    this.jumped = new Uint8Array(numBalls);

    for (let i = 0; i < numBalls; i++) {
      this.quat[i * 4 + 3] = 1;
      this.state[i] = ST_GONE;
      this.pos[i * 3 + 1] = -10;
    }
  }

  static forVariant(variant: GameVariant, tableTier?: TableTierId): World {
    const v = getVariant(variant);
    return new World(resolveTableSpec(variant, tableTier ?? 'club'), v.numBalls);
  }

  get time(): number {
    return this.steps * PHYS.dt;
  }

  get moving(): boolean {
    for (let i = 0; i < this.numBalls; i++) {
      const s = this.state[i];
      if (s === ST_MOVE || s === ST_AIR) return true;
    }
    return false;
  }

  setModifiers(mods?: PhysicsModifiers): void {
    this.modPocket = mods?.pocketScale !== undefined && Number.isFinite(mods.pocketScale) && mods.pocketScale > 0 ? mods.pocketScale : 1;
    this.modFriction = mods?.frictionScale !== undefined && Number.isFinite(mods.frictionScale) && mods.frictionScale > 0 ? mods.frictionScale : 1;
    this.modRestitution = mods?.restitutionScale !== undefined && Number.isFinite(mods.restitutionScale) && mods.restitutionScale > 0 ? mods.restitutionScale : 1;
    this.modWindX = mods?.windX !== undefined && Number.isFinite(mods.windX) ? mods.windX : 0;
    this.modWindZ = mods?.windZ !== undefined && Number.isFinite(mods.windZ) ? mods.windZ : 0;
  }

  resetModifiers(): void {
    this.modPocket = 1;
    this.modFriction = 1;
    this.modRestitution = 1;
    this.modWindX = 0;
    this.modWindZ = 0;
  }

  setLayout(xz: ArrayLike<number>, on: ArrayLike<boolean | number>): void {
    this.resetModifiers();
    const r = this.ballR;
    for (let i = 0; i < this.numBalls; i++) {
      const k = i * 3;
      this.vel[k] = this.vel[k + 1] = this.vel[k + 2] = 0;
      this.ang[k] = this.ang[k + 1] = this.ang[k + 2] = 0;
      this.offTable[i] = 0;
      this.still[i] = 0;
      if (on[i]) {
        this.pos[k] = xz[i * 2];
        this.pos[k + 1] = r;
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
      state: this.state.slice(), offTable: this.offTable.slice(), jumped: this.jumped.slice(), steps: this.steps,
      modPocket: this.modPocket, modFriction: this.modFriction, modRestitution: this.modRestitution,
      modWindX: this.modWindX, modWindZ: this.modWindZ,
    };
  }

  restore(s: WorldSnapshot): void {
    this.pos.set(s.pos);
    this.vel.set(s.vel);
    this.ang.set(s.ang);
    this.quat.set(s.quat);
    this.state.set(s.state);
    this.offTable.set(s.offTable);
    this.jumped.set(s.jumped);
    this.steps = s.steps;
    this.modPocket = s.modPocket;
    this.modFriction = s.modFriction;
    this.modRestitution = s.modRestitution;
    this.modWindX = s.modWindX;
    this.modWindZ = s.modWindZ;
    this.still.fill(0);
    this.events.length = 0;
  }

  hash(): number {
    const bytes = new Uint8Array(this.pos.buffer, this.pos.byteOffset, this.pos.byteLength);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
    for (let i = 0; i < this.numBalls; i++) h = Math.imul(h ^ this.state[i], 0x01000193);
    return h >>> 0;
  }

  strike(shot: Shot, physicsOrMuTip?: Partial<CuePhysicsProfile> | number): boolean {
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
    const physics = typeof physicsOrMuTip === 'number' ? undefined : physicsOrMuTip;
    const cueMass = physics?.cueMass ?? PHYS.cueMass;
    const cueEndMass = physics?.cueEndMass ?? PHYS.cueEndMass;
    const eTip = physics?.eTip ?? PHYS.eTip;
    const muTip = typeof physicsOrMuTip === 'number' ? physicsOrMuTip : (physics?.muTip ?? PHYS.muTip);
    const maxSpeedScale = physics?.maxCueSpeedScale ?? 1;
    const maxSpeed = maxSpeedScale === 1 ? this.spec.maxCueSpeed : this.spec.maxCueSpeed * maxSpeedScale;
    const v0 = Math.min(Math.max(shot.speed, 0), maxSpeed);

    const r = this.ballR;
    const m = this.ballM;
    const bi = this.ballI;

    const dx = ec * ax, dy = -es, dz = ec * az;
    const ux = es * ax, uy = ec, uz = es * az;
    const sx = -az, sz = ax;
    const rx = r * (oa * sx + ob * ux - oc * dx);
    const ry = r * (ob * uy - oc * dy);
    const rz = r * (oa * sz + ob * uz - oc * dz);

    const kb = 1 / m + (r * r) / bi;
    const ke = 1 / cueEndMass;
    const kd = 1 / cueMass - ke;
    const a = kb + ke - (rx * rx) / bi + kd * dx * dx;
    const d = kb + ke - (ry * ry) / bi + kd * dy * dy;
    const f = kb + ke - (rz * rz) / bi + kd * dz * dz;
    const b = -(rx * ry) / bi + kd * dx * dy;
    const c = -(rx * rz) / bi + kd * dx * dz;
    const e = -(ry * rz) / bi + kd * dy * dz;
    const det = a * (d * f - e * e) - b * (b * f - c * e) + c * (b * e - c * d);
    const g = ((1 + eTip) * v0) / det;
    let jx = g * ((d * f - e * e) * dx + (c * e - b * f) * dy + (b * e - c * d) * dz);
    let jy = g * ((c * e - b * f) * dx + (a * f - c * c) * dy + (b * c - a * e) * dz);
    let jz = g * ((b * e - c * d) * dx + (b * c - a * e) * dy + (a * d - b * b) * dz);

    const nx = -rx / r, ny = -ry / r, nz = -rz / r;
    const jn = jx * nx + jy * ny + jz * nz;
    const tx = jx - jn * nx, ty = jy - jn * ny, tz = jz - jn * nz;
    const jt = Math.sqrt(tx * tx + ty * ty + tz * tz);
    const tipMu = Number.isFinite(muTip) && muTip > 0 ? muTip : PHYS.muTip;
    const k = CUE * 3;
    let miscue = false;
    if (jt > tipMu * jn) {
      miscue = true;
      const jn2 = 0.45 * jn;
      const s = jt > 0 ? (tipMu * 0.5 * jn2) / jt : 0;
      jx = jn2 * nx + s * tx;
      jy = jn2 * ny + s * ty;
      jz = jn2 * nz + s * tz;
    }
    this.vel[k] = jx / m;
    this.vel[k + 1] = jy / m;
    this.vel[k + 2] = jz / m;
    this.ang[k] = (ry * jz - rz * jy) / bi;
    this.ang[k + 1] = (rz * jx - rx * jz) / bi;
    this.ang[k + 2] = (rx * jy - ry * jx) / bi;
    this.state[CUE] = ST_MOVE;
    this.jumped.fill(0);
    this.settleVertical(CUE);
    const vx = this.vel[k], vy = this.vel[k + 1], vz = this.vel[k + 2];
    this.emit(miscue ? EV_MISCUE : EV_STRIKE, CUE, -1, Math.sqrt(vx * vx + vy * vy + vz * vz), { oa, ob, es });
    return true;
  }

  step(): void {
    const dt = PHYS.dt;
    const { vel, state, disp, numBalls } = this;
    let active = false;
    for (let i = 0; i < numBalls; i++) {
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

  simulate(maxSeconds: number): number {
    const start = this.steps;
    const limit = Math.ceil(maxSeconds / PHYS.dt);
    while (this.moving && this.steps - start < limit) this.step();
    if (this.moving) this.halt();
    return (this.steps - start) * PHYS.dt;
  }

  halt(): void {
    const { geo, ballR, numBalls } = this;
    for (let i = 0; i < numBalls; i++) {
      const k = i * 3;
      if (this.state[i] === ST_MOVE) this.state[i] = ST_REST;
      else if (this.state[i] === ST_AIR) {
        const x = this.pos[k], z = this.pos[k + 2];
        if (this.offTable[i]) this.state[i] = ST_OFF;
        else if (this.holeAt(x, z) >= 0) this.state[i] = ST_POTTED;
        else if (geo.surfaceAt(x, z) === SURF_BED) {
          this.pos[k + 1] = ballR;
          this.state[i] = ST_REST;
        } else this.state[i] = ST_OFF;
      }
      this.vel[k] = this.vel[k + 1] = this.vel[k + 2] = 0;
      this.ang[k] = this.ang[k + 1] = this.ang[k + 2] = 0;
    }
  }

  private emit(kind: number, a: number, b: number, speed: number, meta?: SimEventMeta): void {
    const k = a * 3;
    const ev: SimEvent = {
      t: this.steps * PHYS.dt, kind, a, b, speed,
      x: this.pos[k], y: this.pos[k + 1], z: this.pos[k + 2],
    };
    if (meta) {
      if (meta.oa !== undefined) ev.oa = meta.oa;
      if (meta.ob !== undefined) ev.ob = meta.ob;
      if (meta.es !== undefined) ev.es = meta.es;
      if (meta.tanSpeed !== undefined) ev.tanSpeed = meta.tanSpeed;
      if (meta.surface !== undefined) ev.surface = meta.surface;
    }
    this.events.push(ev);
  }

  private evolveOnBed(i: number, dt: number): void {
    const { vel, ang, disp, ballR: r } = this;
    const k = i * 3;
    let vx = vel[k], vz = vel[k + 2];
    let wx = ang[k], wy = ang[k + 1], wz = ang[k + 2];
    let px = 0, pz = 0;
    let rem = dt;

    const ux = vx + r * wz;
    const uz = vz - r * wx;
    const us = Math.sqrt(ux * ux + uz * uz);
    if (us > 1e-9) {
      const mg = this.modFriction === 1 ? PHYS.muSlide * GRAVITY : PHYS.muSlide * GRAVITY * this.modFriction;
      const tSlide = us / (3.5 * mg);
      const t = tSlide < rem ? tSlide : rem;
      const ex = ux / us, ez = uz / us;
      const dvx = -mg * ex * t, dvz = -mg * ez * t;
      px += (vx + 0.5 * dvx) * t;
      pz += (vz + 0.5 * dvz) * t;
      vx += dvx;
      vz += dvz;
      const dw = ((2.5 * mg) / r) * t;
      wx += dw * ez;
      wz -= dw * ex;
      rem -= t;
      if (t === tSlide) {
        wx = vz / r;
        wz = -vx / r;
      }
    }
    if (rem > 0) {
      const sp = Math.sqrt(vx * vx + vz * vz);
      if (sp > 0) {
        const muRoll = this.spec.muRoll ?? PHYS.muRoll;
        const dec = this.modFriction === 1 ? muRoll * GRAVITY : muRoll * GRAVITY * this.modFriction;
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
          wx = vz / r;
          wz = -vx / r;
        }
      } else {
        wx = wz = 0;
      }
    }
    if (wy !== 0) {
      const d = PHYS.spinDecel * dt;
      wy = wy > d ? wy - d : wy < -d ? wy + d : 0;
    }
    if ((this.modWindX !== 0 || this.modWindZ !== 0) && (vx !== 0 || vz !== 0)) {
      vx += this.modWindX * 0.2 * dt;
      vz += this.modWindZ * 0.2 * dt;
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
    const len = this.numBalls * 3;
    for (let k = 0; k < len; k++) pos[k] += disp[k] * t;
  }

  private findEarliest(rem: number): number {
    const { pos, disp, state, numBalls, d2, rho, near } = this;
    const { hl, hw } = this.spec;
    const { segs, arcs } = this.geo;
    let best = rem;
    this.pendKind = PEND_NONE;

    for (let i = 0; i < numBalls - 1; i++) {
      const si = state[i];
      if (si > ST_AIR) continue;
      const ki = i * 3;
      for (let j = i + 1; j < numBalls; j++) {
        const sj = state[j];
        if (sj > ST_AIR || (si === ST_REST && sj === ST_REST)) continue;
        const kj = j * 3;
        const px = pos[kj] - pos[ki], py = pos[kj + 1] - pos[ki + 1], pz = pos[kj + 2] - pos[ki + 2];
        const wx = disp[kj] - disp[ki], wy = disp[kj + 1] - disp[ki + 1], wz = disp[kj + 2] - disp[ki + 2];
        const b = px * wx + py * wy + pz * wz;
        if (b >= 0) continue;
        const c = px * px + py * py + pz * pz - d2;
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

    for (let i = 0; i < numBalls; i++) {
      if (state[i] !== ST_MOVE) continue;
      const k = i * 3;
      const x = pos[k], z = pos[k + 2];
      if (x < hl - near && x > near - hl && z < hw - near && z > near - hw) continue;
      const wx = disp[k], wz = disp[k + 2];
      if (wx === 0 && wz === 0) continue;

      for (let s = 0; s < segs.length; s++) {
        const g = segs[s];
        const vn = wx * g.nx + wz * g.nz;
        if (vn >= 0) continue;
        const sd = (x - g.ax) * g.nx + (z - g.az) * g.nz;
        let t = 0;
        if (sd > rho) t = (sd - rho) / -vn;
        else if (sd < rho - 0.012) continue;
        if (t > best) continue;
        const u = (x + wx * t - g.ax) * g.tx + (z + wz * t - g.az) * g.tz;
        if (u < -SPAN_EPS || u > g.len + SPAN_EPS) continue;
        if (t < best || this.pendKind === PEND_NONE) {
          best = t;
          this.pendKind = PEND_CUSHION;
          this.pendA = i;
          this.pendNx = g.nx;
          this.pendNz = g.nz;
          this.pendPen = sd < rho ? rho - sd : 0;
          this.pendJaw = !g.nose;
        }
      }

      for (let s = 0; s < arcs.length; s++) {
        const g = arcs[s];
        const dx = x - g.cx, dz = z - g.cz;
        const b = dx * wx + dz * wz;
        if (b >= 0) continue;
        const rr = g.r + rho;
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
      const tanSpeed = Math.abs(vel[k] * -this.pendNz + vel[k + 2] * this.pendNx);
      const speed = this.cushionImpact(i, this.pendNx, this.pendNz, this.pendJaw);
      pos[k] += this.pendNx * this.pendPen;
      pos[k + 2] += this.pendNz * this.pendPen;
      disp[k] = vel[k];
      disp[k + 2] = vel[k + 2];
      if (speed > 0.02) {
        this.emit(
          this.pendJaw ? EV_POCKET : EV_CUSHION,
          i,
          -1,
          speed,
          this.pendJaw ? { tanSpeed, surface: 'jaw' } : { tanSpeed },
        );
      }
    }
  }

  private collideBalls(i: number, j: number): void {
    const { pos, vel, ang, state, ballR: r, ballM: m, ballI: bi } = this;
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

    const sx = ang[ki] + ang[kj], sy = ang[ki + 1] + ang[kj + 1], sz = ang[ki + 2] + ang[kj + 2];
    const ux = rvx + r * (sy * nz - sz * ny) - vn * nx;
    const uy = rvy + r * (sz * nx - sx * nz) - vn * ny;
    const uz = rvz + r * (sx * ny - sy * nx) - vn * nz;
    const ut = Math.sqrt(ux * ux + uy * uy + uz * uz);
    const eBall = this.modRestitution === 1 ? PHYS.eBall : Math.min(0.99, Math.max(0.1, PHYS.eBall * this.modRestitution));
    const jn = 0.5 * (1 + eBall) * m * vn;
    let jx = -jn * nx, jy = -jn * ny, jz = -jn * nz;
    if (ut > 1e-12) {
      const x = PHYS.muBallC * ut;
      const mu = PHYS.muBallA + PHYS.muBallB / (1 + x + 0.5 * x * x + (x * x * x) / 6);
      const need = (m * ut) / 7;
      const jt = (mu * jn < need ? mu * jn : need) / ut;
      jx -= jt * ux;
      jy -= jt * uy;
      jz -= jt * uz;
    }
    vel[ki] += jx / m;
    vel[ki + 1] += jy / m;
    vel[ki + 2] += jz / m;
    vel[kj] -= jx / m;
    vel[kj + 1] -= jy / m;
    vel[kj + 2] -= jz / m;
    const f = r / bi;
    const dwx = f * (ny * jz - nz * jy), dwy = f * (nz * jx - nx * jz), dwz = f * (nx * jy - ny * jx);
    ang[ki] += dwx;
    ang[ki + 1] += dwy;
    ang[ki + 2] += dwz;
    ang[kj] += dwx;
    ang[kj + 1] += dwy;
    ang[kj + 2] += dwz;
    if (state[i] === ST_REST) state[i] = ST_MOVE;
    if (state[j] === ST_REST) state[j] = ST_MOVE;
    this.emit(EV_BALL, i, j, vn, { tanSpeed: ut });
  }

  private settleVertical(i: number): void {
    const { vel, state } = this;
    if (state[i] !== ST_MOVE) return;
    const k = i * 3;
    if (vel[k + 1] < -PHYS.vSettle) this.contact(i, 0, 1, 0, PHYS.eBed, PHYS.muBed);
    if (vel[k + 1] > PHYS.vSettle) state[i] = ST_AIR;
    else vel[k + 1] = 0;
  }

  private contact(i: number, nx: number, ny: number, nz: number, e: number, mu: number): number {
    const { vel, ang, ballR: r, ballM: m, ballI: bi } = this;
    const k = i * 3;
    const wx = ang[k], wy = ang[k + 1], wz = ang[k + 2];
    const cx = vel[k] - r * (wy * nz - wz * ny);
    const cy = vel[k + 1] - r * (wz * nx - wx * nz);
    const cz = vel[k + 2] - r * (wx * ny - wy * nx);
    const vn = cx * nx + cy * ny + cz * nz;
    if (vn >= 0) return 0;
    const jn = -(1 + (-vn < PHYS.vSettle ? 0 : e)) * m * vn;
    const ux = cx - vn * nx, uy = cy - vn * ny, uz = cz - vn * nz;
    const ut = Math.sqrt(ux * ux + uy * uy + uz * uz);
    let jx = jn * nx, jy = jn * ny, jz = jn * nz;
    if (ut > 1e-12) {
      const need = (2 * m * ut) / 7;
      const jt = (mu * jn < need ? mu * jn : need) / ut;
      jx -= jt * ux;
      jy -= jt * uy;
      jz -= jt * uz;
    }
    vel[k] += jx / m;
    vel[k + 1] += jy / m;
    vel[k + 2] += jz / m;
    const f = -r / bi;
    ang[k] += f * (ny * jz - nz * jy);
    ang[k + 1] += f * (nz * jx - nx * jz);
    ang[k + 2] += f * (nx * jy - ny * jx);
    return -vn;
  }

  private cushionImpact(i: number, nx: number, nz: number, jaw: boolean): number {
    const { vel, ang, ballR: r, ballM: m, ballI: bi } = this;
    const { noseSin: s, noseCos: c } = this.spec;
    const k = i * 3;
    const tx = -nz, tz = nx;
    let vn = vel[k] * nx + vel[k + 2] * nz;
    let vt = vel[k] * tx + vel[k + 2] * tz;
    if (vn >= 0) return 0;
    let wn = ang[k] * nx + ang[k + 2] * nz;
    let wt = ang[k] * tx + ang[k + 2] * tz;
    let wy = ang[k + 1];
    const vIn = -vn;
    const dP = (m * vIn) / (c * CUSHION_STEPS);
    const stick = (2 * m) / 7;
    const baseE = jaw ? PHYS.eJaw : PHYS.eCushion;
    const eRest = this.modRestitution === 1 ? baseE : Math.min(0.99, Math.max(0.1, baseE * this.modRestitution));
    const muWall = jaw ? PHYS.muJaw : PHYS.muCushion;
    const target = eRest * eRest;
    let wc = 0, wr = 0;
    let compressing = true;

    for (let iter = 0; iter < CUSHION_STEPS * 12; iter++) {
      const uIt = vt + r * (s * wn + c * wy);
      const uI2 = s * vn - r * wt;
      const uCn = vn + r * wt;
      const uCt = vt - r * wn;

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

      const dvn = (c * dP + s * fI2 + gn) / m;
      const dvt = (fIt + gt) / m;
      const dwn = (r * (s * fIt - gt)) / bi;
      const dwy = (r * c * fIt) / bi;
      const dwt = (r * (gn - fI2)) / bi;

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
    const { pos, vel, ang, quat, state, numBalls, ballR: r, d2, geo } = this;
    const { hl, hw } = this.spec;

    for (let i = 0; i < numBalls; i++) {
      const s = state[i];
      const k = i * 3;
      if (s === ST_MOVE) {
        const x = pos[k], z = pos[k + 2];
        if ((x > hl || x < -hl || z > hw || z < -hw) && this.holeAt(x, z) >= 0) {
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

    for (let i = 0; i < numBalls - 1; i++) {
      if (state[i] > ST_AIR) continue;
      const ki = i * 3;
      for (let j = i + 1; j < numBalls; j++) {
        if (state[j] > ST_AIR || (state[i] === ST_REST && state[j] === ST_REST)) continue;
        const kj = j * 3;
        const dx = pos[kj] - pos[ki], dy = pos[kj + 1] - pos[ki + 1], dz = pos[kj + 2] - pos[ki + 2];
        const dist2 = dx * dx + dy * dy + dz * dz;
        if (dist2 >= d2 || dist2 < 1e-18) continue;
        const d = Math.sqrt(dist2);
        const push = (0.5 * (2 * r - d)) / d;
        const onBedI = state[i] !== ST_AIR, onBedJ = state[j] !== ST_AIR;
        pos[ki] -= dx * push;
        pos[ki + 2] -= dz * push;
        pos[kj] += dx * push;
        pos[kj + 2] += dz * push;
        if (!onBedI) pos[ki + 1] -= dy * push;
        if (!onBedJ) pos[kj + 1] += dy * push;
      }
    }

    if (state[CUE] === ST_AIR && !this.offTable[CUE] && pos[CUE * 3 + 1] > 1.2 * r) {
      const cx = pos[0], cy = pos[1], cz = pos[2];
      for (let j = 1; j < numBalls; j++) {
        if (state[j] > ST_MOVE || this.jumped[j]) continue;
        const dx = pos[j * 3] - cx, dz = pos[j * 3 + 2] - cz;
        if (dx * dx + dz * dz < 0.96 * d2 && cy > pos[j * 3 + 1] + 0.2 * r) {
          this.jumped[j] = 1;
          this.emit(EV_JUMP, CUE, j, 0);
        }
      }
    }

    const h = 0.5 * dt;
    for (let i = 0; i < numBalls; i++) {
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

  private airContacts(i: number, dt: number): void {
    const { pos, vel, state, ballR: r, geo, near } = this;
    const { hl, hw, noseH, bedHeight } = this.spec;
    const { segs, arcs } = geo;
    const k = i * 3;

    if (this.offTable[i]) {
      const floorY = r - bedHeight;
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
      if (pos[k] > ROOM_HX - r) {
        this.contact(i, -1, 0, 0, PHYS.eFloor, PHYS.muFloor);
        pos[k] = ROOM_HX - r;
      } else if (pos[k] < r - ROOM_HX) {
        this.contact(i, 1, 0, 0, PHYS.eFloor, PHYS.muFloor);
        pos[k] = r - ROOM_HX;
      }
      if (pos[k + 2] > ROOM_HZ - r) {
        this.contact(i, 0, 0, -1, PHYS.eFloor, PHYS.muFloor);
        pos[k + 2] = ROOM_HZ - r;
      } else if (pos[k + 2] < r - ROOM_HZ) {
        this.contact(i, 0, 0, 1, PHYS.eFloor, PHYS.muFloor);
        pos[k + 2] = r - ROOM_HZ;
      }
      return;
    }

    const x0 = pos[k], z0 = pos[k + 2];
    if (pos[k + 1] < noseH + r && (x0 > hl - near || x0 < near - hl || z0 > hw - near || z0 < near - hw)) {
      for (let s = 0; s < segs.length; s++) {
        const g = segs[s];
        const x = pos[k], z = pos[k + 2];
        const sd = (x - g.ax) * g.nx + (z - g.az) * g.nz;
        if (sd < 0 || sd >= r) continue;
        const u = (x - g.ax) * g.tx + (z - g.az) * g.tz;
        if (u < 0 || u > g.len) continue;
        this.noseContact(i, sd, g.nx, g.nz);
      }
      for (let s = 0; s < arcs.length; s++) {
        const g = arcs[s];
        const qx = pos[k] - g.cx, qz = pos[k + 2] - g.cz;
        const ql = Math.sqrt(qx * qx + qz * qz);
        const sd = ql - g.r;
        if (sd < 0 || sd >= r) continue;
        if (g.d0x * qz - g.d0z * qx < 0 || qx * g.d1z - qz * g.d1x < 0) continue;
        this.noseContact(i, sd, qx / ql, qz / ql);
      }
    }

    const x = pos[k], z = pos[k + 2];
    const h = this.holeAt(x, z);
    if (h >= 0) {
      this.pocketContacts(i, h);
      return;
    }
    const surf = geo.surfaceAt(x, z);
    if (surf === SURF_FLOOR) {
      this.offTable[i] = 1;
      this.still[i] = 0;
      this.emit(EV_OFF, i, -1, 0);
    } else if (surf === SURF_BED) {
      if (pos[k + 1] < r) {
        const sp = this.contact(i, 0, 1, 0, PHYS.eBed, PHYS.muBed);
        pos[k + 1] = r;
        if (vel[k + 1] < PHYS.vSettle) {
          vel[k + 1] = 0;
          state[i] = ST_MOVE;
        }
        if (sp > 0.15) this.emit(EV_BOUNCE, i, -1, sp);
      }
    } else if (surf === SURF_RAIL && pos[k + 1] < noseH + r) {
      const sp = this.contact(i, 0, 1, 0, PHYS.eRailTop, PHYS.muRailTop);
      pos[k + 1] = noseH + r;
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

  private noseContact(i: number, sd: number, nx: number, nz: number): void {
    const { pos, ballR: r } = this;
    const { noseH } = this.spec;
    const k = i * 3;
    const dy = pos[k + 1] - noseH;
    const d2 = sd * sd + dy * dy;
    if (d2 >= r * r || d2 < 1e-18) return;
    const d = Math.sqrt(d2);
    const ex = (sd * nx) / d, ey = dy / d, ez = (sd * nz) / d;
    const sp = this.contact(i, ex, ey, ez, PHYS.eNoseAir, PHYS.muNoseAir);
    const pen = r - d;
    pos[k] += ex * pen;
    pos[k + 1] += ey * pen;
    pos[k + 2] += ez * pen;
    if (sp > 0.1) this.emit(EV_CUSHION, i, -1, sp);
  }

  private holeAt(x: number, z: number): number {
    if (this.modPocket === 1) return this.geo.holeAt(x, z);
    const pockets = this.geo.pockets;
    for (let i = 0; i < pockets.length; i++) {
      const p = pockets[i];
      const dx = x - p.cx, dz = z - p.cz;
      const rHole = p.rHole * this.modPocket;
      if (dx * dx + dz * dz < rHole * rHole && this.geo.pocketOpen(p, x, z)) return i;
    }
    return -1;
  }

  private pocketContacts(i: number, h: number): void {
    const { pos, vel, ang, state, ballR: r } = this;
    const { leatherH, leatherLip, potDepth } = this.spec;
    const k = i * 3;
    const p = this.geo.pockets[h];
    const rWall = this.modPocket === 1 ? p.rWall : p.rWall * this.modPocket;
    const rHole = this.modPocket === 1 ? p.rHole : p.rHole * this.modPocket;
    let dx = pos[k] - p.cx, dz = pos[k + 2] - p.cz;
    let d = Math.sqrt(dx * dx + dz * dz);

    if (d > 1e-9 && dx * p.ux + dz * p.uz > 0) {
      const g = rWall - d;
      const dy = pos[k + 1] - leatherH;
      const d2 = g * g + dy * dy;
      if (d2 < r * r && d2 > 1e-18) {
        const d3 = Math.sqrt(d2);
        const f = g / (d * d3);
        const nx = -dx * f, ny = dy / d3, nz = -dz * f;
        const sp = this.contact(i, nx, ny, nz, PHYS.eLeather, PHYS.muLeather);
        const pen = r - d3;
        pos[k] += nx * pen;
        pos[k + 1] += ny * pen;
        pos[k + 2] += nz * pen;
        if (sp > 0.15) this.emit(EV_POCKET, i, h, sp, { surface: 'leather' });
        dx = pos[k] - p.cx;
        dz = pos[k + 2] - p.cz;
        d = Math.sqrt(dx * dx + dz * dz);
      }
      const lim = rWall + leatherLip - r;
      if (d > lim && pos[k + 1] < leatherH) {
        const nx = -dx / d, nz = -dz / d;
        const sp = this.contact(i, nx, 0, nz, PHYS.eLeather, PHYS.muLeather);
        pos[k] += nx * (d - lim);
        pos[k + 2] += nz * (d - lim);
        if (sp > 0.15) this.emit(EV_POCKET, i, h, sp, { surface: 'leather' });
        dx = pos[k] - p.cx;
        dz = pos[k + 2] - p.cz;
        d = Math.sqrt(dx * dx + dz * dz);
      }
    }

    const y = pos[k + 1];
    if (d > 1e-9) {
      const gap = rHole - d;
      if (y >= 0) {
        const d2 = gap * gap + y * y;
        if (d2 < r * r && d2 > 1e-18) {
          const d3 = Math.sqrt(d2);
          const nx = (-dx / d) * (gap / d3), ny = y / d3, nz = (-dz / d) * (gap / d3);
          const sp = this.contact(i, nx, ny, nz, PHYS.eRim, PHYS.muRim);
          const pen = r - d3;
          pos[k] += nx * pen;
          pos[k + 1] += ny * pen;
          pos[k + 2] += nz * pen;
          if (sp > 0.25) this.emit(EV_POCKET, i, h, sp, { surface: 'rim' });
        }
      } else if (gap < r) {
        const nx = -dx / d, nz = -dz / d;
        const sp = this.contact(i, nx, 0, nz, PHYS.eLeather, PHYS.muLeather);
        pos[k] += nx * (r - gap);
        pos[k + 2] += nz * (r - gap);
        if (sp > 0.25) this.emit(EV_POCKET, i, h, sp, { surface: 'leather' });
      }
    }

    if (pos[k + 1] < -potDepth) {
      const potSpeed = Math.sqrt(vel[k] * vel[k] + vel[k + 1] * vel[k + 1] + vel[k + 2] * vel[k + 2]);
      const tanSpeed = Math.sqrt(vel[k] * vel[k] + vel[k + 2] * vel[k + 2]);
      state[i] = ST_POTTED;
      vel[k] = vel[k + 1] = vel[k + 2] = 0;
      ang[k] = ang[k + 1] = ang[k + 2] = 0;
      this.emit(EV_POT, i, h, potSpeed, { tanSpeed });
    }
  }
}
