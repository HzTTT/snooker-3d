import assert from 'node:assert/strict';

import { BALL_R, CUE, NUM_BALLS } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import type { ShotCmd } from '../shared/match.ts';
import { ST_MOVE, World } from '../shared/physics.ts';
import { newFrame } from '../shared/rules.ts';
import type { GameState, ShotOutcome } from '../shared/rules.ts';
import { getVariant } from '../shared/variants.ts';

/** Deterministic Mulberry32 PRNG returning values in [0, 1). */
export function makeSeededRng(seed = 1): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
    firstHit: -1,
    potted: [],
    cuePotted: false,
    cueOff: false,
    off: [],
    jump: false,
    push: false,
    touchingOn: -1,
    xz: s.xz.slice(),
    on,
    ...o,
  };
}

export interface StrokeForOptions {
  readonly cue?: [number, number] | null;
  readonly nominated?: number;
  readonly oa?: number;
  readonly ob?: number;
  readonly elevationOffset?: number;
}

/** Builds a lawful ShotCmd with minimum-clearance elevation for `s`. */
export function strokeFor(s: GameState, dx: number, dz: number, speed: number, opts?: StrokeForOptions): ShotCmd {
  const spec = getVariant(s.variant).table;
  const cue = opts?.cue ?? null;
  const nominated = opts?.nominated ?? -1;
  const oa = opts?.oa ?? 0;
  const ob = opts?.ob ?? 0;
  const xz = s.xz.slice();
  const on = s.on.slice();
  if (cue) {
    xz[0] = cue[0];
    xz[1] = cue[1];
    on[CUE] = true;
  }
  const el = minElevation(xz, on, dx, dz, oa, ob, spec) + (opts?.elevationOffset ?? 0);
  return {
    shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa, ob, speed },
    nominated,
    cue,
  };
}

/** Builds a mid-frame snooker GameState with only the listed `[id, x, z]` balls on the bed. */
export function sparseSnooker(balls: readonly (readonly [number, number, number])[]): GameState {
  const s = newFrame(1, 0, [0, 0], 1);
  s.on.fill(false);
  s.inHand = false;
  s.shotNo = 2;
  for (const [id, x, z] of balls) {
    s.on[id] = true;
    s.xz[id * 2] = x;
    s.xz[id * 2 + 1] = z;
  }
  return s;
}

/** Runs `fn` with a headless 2D `<canvas>` document stub and restores `globalThis.document` in `finally`. */
export function withFakeCanvas<T>(fn: () => T): T {
  const prevDoc = globalThis.document;
  const fakeDoc = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      let w = 0;
      let h = 0;
      let lastImage: { width: number; height: number; data: Uint8ClampedArray } | null = null;
      return {
        get width() {
          return w;
        },
        set width(val: number) {
          w = val;
        },
        get height() {
          return h;
        },
        set height(val: number) {
          h = val;
        },
        get _lastImage() {
          return lastImage;
        },
        getContext(kind: string) {
          if (kind !== '2d') return null;
          return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: 'left',
            textBaseline: 'alphabetic',
            createLinearGradient() {
              return { addColorStop() {} };
            },
            createRadialGradient() {
              return { addColorStop() {} };
            },
            createImageData(iw: number, ih: number) {
              return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
            },
            getImageData(_sx: number, _sy: number, iw: number, ih: number) {
              return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
            },
            putImageData(img: { width: number; height: number; data: Uint8ClampedArray }) {
              lastImage = img;
            },
            fillRect() {},
            strokeRect() {},
            beginPath() {},
            closePath() {},
            moveTo() {},
            lineTo() {},
            arc() {},
            quadraticCurveTo() {},
            bezierCurveTo() {},
            roundRect() {},
            fill() {},
            stroke() {},
            save() {},
            restore() {},
            translate() {},
            rotate() {},
            fillText() {},
            measureText(t: string) {
              return { width: t.length * 16 };
            },
          };
        },
      };
    },
  };
  Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true, writable: true });
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true, writable: true });
    }
  }
}
