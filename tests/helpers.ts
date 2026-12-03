import { BALL_R, NUM_BALLS } from '../shared/constants.ts';
import { ST_MOVE, World } from '../shared/physics.ts';
import type { GameState, ShotOutcome } from '../shared/rules.ts';

/** A world with just the listed balls, [index, x, z], at rest on the bed. */
export function layout(balls: readonly (readonly [number, number, number])[]): World {
  const w = new World();
  const xz = new Array<number>(NUM_BALLS * 2).fill(0);
  const on = new Array<boolean>(NUM_BALLS).fill(false);
  for (const [i, x, z] of balls) {
    xz[i * 2] = x;
    xz[i * 2 + 1] = z;
    on[i] = true;
  }
  w.setLayout(xz, on);
  return w;
}

/** Sets ball i moving with velocity (vx, vz) and `roll` times the spin of natural rolling. */
export function launch(w: World, i: number, vx: number, vz: number, roll = 1): void {
  w.vel[i * 3] = vx;
  w.vel[i * 3 + 2] = vz;
  w.ang[i * 3] = (roll * vz) / BALL_R;
  w.ang[i * 3 + 2] = (-roll * vx) / BALL_R;
  w.state[i] = ST_MOVE;
}

/** Steps until `done()` holds; fails after `maxSteps`. */
export function stepUntil(w: World, done: () => boolean, maxSteps = 60000): void {
  for (let n = 0; n < maxSteps; n++) {
    if (done()) return;
    w.step();
  }
  throw new Error('condition not reached');
}

/** Outcome of a stroke on `s` in which the listed things happened and nothing else moved. */
export function outcome(s: GameState, o: Partial<ShotOutcome>): ShotOutcome {
  const on = s.on.slice();
  on[0] = true;
  for (const b of [...(o.potted ?? []), ...(o.off ?? [])]) on[b] = false;
  if (o.cuePotted || o.cueOff) on[0] = false;
  return {
    firstHit: -1, potted: [], cuePotted: false, cueOff: false, off: [], jump: false, push: false, touchingOn: -1,
    xz: s.xz.slice(), on, ...o,
  };
}
