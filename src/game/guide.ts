import { BALL_R, CUE, PHYS, isColour } from '../../shared/constants.ts';
import { EV_BALL, EV_CUSHION, EV_MISCUE, EV_OFF, EV_POCKET, EV_POT, ST_MOVE, World } from '../../shared/physics.ts';
import type { Shot } from '../../shared/physics.ts';
import { ballsOn } from '../../shared/rules.ts';
import type { GameState } from '../../shared/rules.ts';
import type { GuideData } from '../render/aimLine.ts';

const MAX_POINTS = 256;
const MAX_OBJ_POINTS = 128;
const SAMPLE_GAP_SQ = 0.012 * 0.012;
const MAX_SIM_STEPS = 1200;
const MAX_OBJ_DIST = 1.95;

export function isLegalTarget(state: GameState, nominated: number, ball: number): boolean {
  if (ball <= CUE || !state.on[ball]) return false;
  if (state.phase === 'reds' && state.onColour) {
    if (nominated > CUE && isColour(nominated)) return ball === nominated;
    return isColour(ball);
  }
  const onSet = ballsOn(state);
  if (state.freeBall) {
    if (nominated > CUE && !onSet.includes(nominated)) return ball === nominated;
    return true;
  }
  return onSet.includes(ball);
}

export class AimPredictor {
  private readonly world = new World();
  private readonly path = new Float32Array(MAX_POINTS * 2);
  private readonly objPath = new Float32Array(MAX_OBJ_POINTS * 2);

  predict(xz: ArrayLike<number>, on: ArrayLike<boolean>, shot: Shot): GuideData | null {
    if (!on[CUE]) return null;
    const probeShot: Shot = {
      ...shot,
      speed: Math.max(shot.speed, 1.55),
    };
    const w = this.world;
    w.setLayout(xz, on);
    w.events.length = 0;
    if (!w.strike(probeShot)) return null;

    const miscue = w.events.some((e) => e.kind === EV_MISCUE);
    let n = 0;
    let objN = 0;
    let lastX = w.pos[0];
    let lastZ = w.pos[2];
    this.path[0] = lastX;
    this.path[1] = lastZ;
    n = 1;

    let firstHit = -1;
    let ghost: [number, number] | null = null;
    let objAt: [number, number] | null = null;
    let objDir: [number, number] | null = null;
    let cueDir: [number, number] | null = null;

    let cushions = 0;
    let prevX = lastX;
    let prevZ = lastZ;

    for (let step = 0; step < MAX_SIM_STEPS && w.moving; step++) {
      prevX = w.pos[0];
      prevZ = w.pos[2];
      const evStart = w.events.length;
      w.step();

      let hitBall = -1;
      let stopped = false;
      for (let i = evStart; i < w.events.length; i++) {
        const ev = w.events[i];
        if (ev.kind === EV_BALL && ev.a === CUE && hitBall < 0) {
          hitBall = ev.b;
          break;
        }
        if (ev.kind === EV_POT || ev.kind === EV_OFF) {
          if (ev.a === CUE) stopped = true;
        }
        if ((ev.kind === EV_CUSHION || ev.kind === EV_POCKET) && ev.a === CUE) {
          cushions++;
          if (n < MAX_POINTS) {
            this.path[n * 2] = w.pos[0];
            this.path[n * 2 + 1] = w.pos[2];
            lastX = w.pos[0];
            lastZ = w.pos[2];
            n++;
          }
          if (cushions >= 2) stopped = true;
        }
      }

      if (hitBall >= 0) {
        firstHit = hitBall;
        const ox = xz[hitBall * 2];
        const oz = xz[hitBall * 2 + 1];
        objAt = [ox, oz];

        const ddx = prevX - ox;
        const ddz = prevZ - oz;
        const dist = Math.hypot(ddx, ddz);
        if (dist > 1e-6) {
          const gx = ox + (ddx / dist) * (2 * BALL_R);
          const gz = oz + (ddz / dist) * (2 * BALL_R);
          ghost = [gx, gz];
        } else {
          ghost = [w.pos[0], w.pos[2]];
        }

        if (n < MAX_POINTS) {
          this.path[n * 2] = ghost[0];
          this.path[n * 2 + 1] = ghost[1];
          n++;
        }

        const ovx = w.vel[hitBall * 3];
        const ovz = w.vel[hitBall * 3 + 2];
        const olen = Math.hypot(ovx, ovz);
        if (olen > 1e-4) objDir = [ovx / olen, ovz / olen];

        this.objPath[0] = ox;
        this.objPath[1] = oz;
        objN = 1;
        let lastOx = ox;
        let lastOz = oz;
        let objTraveled = 0;

        for (let k = 0; k < 600 && w.moving; k++) {
          const postEv = w.events.length;
          w.step();

          if (k === 27 && w.state[CUE] === ST_MOVE) {
            const cvx = w.vel[0];
            const cvz = w.vel[2];
            const clen = Math.hypot(cvx, cvz);
            if (clen > 0.04) cueDir = [cvx / clen, cvz / clen];
          }

          const curOx = w.pos[hitBall * 3];
          const curOz = w.pos[hitBall * 3 + 2];
          const seg = Math.hypot(curOx - lastOx, curOz - lastOz);
          if (seg >= 0.015 && objN < MAX_OBJ_POINTS - 1) {
            this.objPath[objN * 2] = curOx;
            this.objPath[objN * 2 + 1] = curOz;
            objTraveled += seg;
            lastOx = curOx;
            lastOz = curOz;
            objN++;
          }

          let objEnded = objTraveled >= MAX_OBJ_DIST || w.state[hitBall] !== ST_MOVE;
          for (let ei = postEv; ei < w.events.length; ei++) {
            const ev = w.events[ei];
            if (
              (ev.kind === EV_CUSHION || ev.kind === EV_POCKET || ev.kind === EV_POT || ev.kind === EV_OFF) &&
              ev.a === hitBall
            ) {
              objEnded = true;
            } else if (ev.kind === EV_BALL && (ev.a === hitBall || ev.b === hitBall) && k > 2) {
              objEnded = true;
            }
          }
          if (objEnded) {
            if (objN < MAX_OBJ_POINTS) {
              this.objPath[objN * 2] = curOx;
              this.objPath[objN * 2 + 1] = curOz;
              objN++;
            }
            if (k >= 27) break;
          }
        }
        if (!cueDir) {
          const cvx = w.vel[0];
          const cvz = w.vel[2];
          const clen = Math.hypot(cvx, cvz);
          if (clen > 0.04) cueDir = [cvx / clen, cvz / clen];
        }
        break;
      }

      const cx = w.pos[0];
      const cz = w.pos[2];
      const dx = cx - lastX;
      const dz = cz - lastZ;
      if (dx * dx + dz * dz >= SAMPLE_GAP_SQ && n < MAX_POINTS - 1) {
        this.path[n * 2] = cx;
        this.path[n * 2 + 1] = cz;
        lastX = cx;
        lastZ = cz;
        n++;
      }
      if (stopped || (cushions >= 1 && n > 60)) break;
    }

    if (firstHit < 0 && n < MAX_POINTS) {
      this.path[n * 2] = w.pos[0];
      this.path[n * 2 + 1] = w.pos[2];
      n++;
    }

    return {
      path: this.path,
      n,
      ghost,
      objAt,
      objDir,
      cueDir,
      objPath: this.objPath,
      objN,
      firstHit,
      miscue: miscue || Math.hypot(shot.oa, shot.ob) > PHYS.maxOffset * 0.92,
    };
  }
}
