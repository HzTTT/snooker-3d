import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BALL_M,
  BALL_R,
  BED_HEIGHT,
  CUE,
  GRAVITY,
  HL,
  HW,
  NOSE_COS,
  NUM_BALLS,
  PHYS,
  TABLE_OUT,
} from '../shared/constants.ts';
import {
  EV_BALL,
  EV_BOUNCE,
  EV_CUSHION,
  EV_JUMP,
  EV_MISCUE,
  EV_OFF,
  EV_POT,
  EV_STRIKE,
  ST_AIR,
  ST_MOVE,
  ST_OFF,
  ST_POTTED,
  ST_REST,
  World,
} from '../shared/physics.ts';
import type { Shot } from '../shared/physics.ts';
import { newFrame } from '../shared/rules.ts';
import { POCKETS } from '../shared/table.ts';
import { launch, layout, stepUntil } from './helpers.ts';

const R = BALL_R;
const level = (dx: number, dz: number, speed: number, oa = 0, ob = 0): Shot => ({
  dx,
  dz,
  ec: 1,
  es: 0,
  oa,
  ob,
  speed,
});
const speedOf = (w: World, i: number): number => Math.hypot(w.vel[i * 3], w.vel[i * 3 + 1], w.vel[i * 3 + 2]);
const hasEvent = (w: World, kind: number): boolean => w.events.some((e) => e.kind === kind);

/** Rolls ball 1 at pocket p along a line `angle` (degrees) off the pocket axis, `offset` beside its mouth point. */
function rollAtPocket(pocket: number, speed: number, offset = 0, angle = 0, roll = 1): World {
  const p = POCKETS[pocket];
  const a = (angle * Math.PI) / 180;
  const dx = p.ux * Math.cos(a) - p.uz * Math.sin(a),
    dz = p.ux * Math.sin(a) + p.uz * Math.cos(a);
  const w = layout([[1, p.px - dx * 0.35 - dz * offset, p.pz - dz * 0.35 + dx * offset]]);
  launch(w, 1, speed * dx, speed * dz, roll);
  w.simulate(40);
  return w;
}

/** A break-off from the D straight at the apex of the pack, passing the blue. */
function breakOff(speed: number): World {
  const s = newFrame(7, 0, [0, 0], 1);
  s.xz[0] = -1.15;
  s.xz[1] = 0.2;
  s.on[CUE] = true;
  const w = new World();
  w.setLayout(s.xz, s.on);
  assert.ok(w.strike(level(s.xz[2] - s.xz[0], s.xz[3] - s.xz[1], speed)));
  return w;
}

test('a rolling ball travels v^2 / (2 mu g) and stops', () => {
  const w = layout([[1, -1, 0.2]]);
  launch(w, 1, 0.5, 0);
  w.simulate(30);
  assert.equal(w.state[1], ST_REST);
  assert.ok(Math.abs(w.pos[3] + 1 - 0.25 / (2 * PHYS.muRoll * GRAVITY)) < 1e-4);
  assert.equal(w.pos[5], 0.2);
});

test('a sliding ball settles into rolling at 5/7 of its speed', () => {
  const w = layout([[1, -1, 0]]);
  launch(w, 1, 2, 0, 0);
  stepUntil(w, () => Math.abs(w.vel[3] + R * w.ang[5]) < 1e-12);
  assert.ok(Math.abs(w.vel[3] - 10 / 7) < 2e-3);
  assert.ok(Math.abs(w.time - 2 / (3.5 * PHYS.muSlide * GRAVITY)) < 2e-3);
});

test('a centre-ball strike transfers momentum from a cue of finite mass', () => {
  const w = layout([[CUE, -1, 0]]);
  assert.ok(w.strike(level(3, 4, 2)));
  const expected = ((1 + PHYS.eTip) * 2) / (1 + BALL_M / PHYS.cueMass);
  assert.ok(Math.abs(speedOf(w, CUE) - expected) < 1e-9);
  assert.ok(Math.abs(w.vel[0] / w.vel[2] - 0.75) < 1e-9);
  assert.ok(Math.hypot(w.ang[0], w.ang[1], w.ang[2]) < 1e-9);
  assert.ok(hasEvent(w, EV_STRIKE));
});

test('side spins the ball about the vertical and squirts it the other way', () => {
  const w = layout([[CUE, -1, 0]]);
  w.strike(level(1, 0, 3, 0.4));
  // Right-hand side seen along +x is +z: anticlockwise spin from above, deflection towards -z.
  assert.ok(w.ang[1] > 50);
  const squirt = (Math.atan2(-w.vel[2], w.vel[0]) * 180) / Math.PI;
  assert.ok(squirt > 0.3 && squirt < 3, `squirt ${squirt}`);
  const left = layout([[CUE, -1, 0]]);
  left.strike(level(1, 0, 3, -0.4));
  assert.equal(left.ang[1], -w.ang[1]);
  assert.equal(left.vel[2], -w.vel[2]);
});

test('top and bottom give follow and screw', () => {
  const top = layout([[CUE, -1, 0]]);
  top.strike(level(1, 0, 2, 0, 0.4));
  // Rolling forward along +x means negative spin about z.
  assert.ok(top.ang[2] < 0);
  const bottom = layout([[CUE, -1, 0]]);
  bottom.strike(level(1, 0, 2, 0, -0.4));
  assert.ok(bottom.ang[2] > 0);
});

test('a tip offset beyond the grip of the chalk is a miscue', () => {
  const struck = (offset: number): World => {
    const w = layout([[CUE, -1, 0]]);
    w.strike(level(1, 0, 3, offset * 0.8, offset * 0.6));
    return w;
  };
  assert.ok(!hasEvent(struck(0.55), EV_MISCUE));
  const miscue = struck(PHYS.maxOffset);
  assert.ok(hasEvent(miscue, EV_MISCUE));
  assert.ok(speedOf(miscue, CUE) < 0.6 * speedOf(struck(0.55), CUE), 'a miscue is a weak, glancing blow');
});

test('a stun shot stops the cue ball dead; follow runs through; screw comes back', () => {
  const run = (roll: number, gap: number): World => {
    const w = layout([
      [CUE, -2 * R - gap, 0],
      [1, 0, 0],
    ]);
    launch(w, CUE, 2, 0, roll);
    stepUntil(w, () => hasEvent(w, EV_BALL));
    return w;
  };
  const stun = run(0, 0.002);
  assert.ok(Math.abs(stun.vel[3] - (1 + PHYS.eBall)) < 0.01, 'object ball takes (1 + e) / 2 of the speed');
  assert.ok(Math.abs(stun.vel[0] - (1 - PHYS.eBall)) < 0.01);
  stepUntil(stun, () => stun.state[CUE] === ST_REST);
  assert.ok(Math.abs(stun.pos[0] + 2 * R) < 0.012, 'stun: cue ball stays at the contact point');

  const follow = run(1, 0.25);
  follow.simulate(30);
  assert.ok(follow.pos[0] > 0.2, 'follow: cue ball runs through');

  const screw = run(-1, 0.25);
  screw.simulate(30);
  assert.ok(screw.pos[0] < -0.5, 'screw: cue ball comes back');
});

test('a cut shot sends the object ball along the line of centres, thrown slightly by friction', () => {
  // Half-ball hit: the line of centres makes -30 degrees with the cue ball's path.
  const w = layout([
    [CUE, -0.2, R],
    [1, 0, 0],
  ]);
  launch(w, CUE, 2, 0, 0);
  stepUntil(w, () => hasEvent(w, EV_BALL));
  const obj = (Math.atan2(w.vel[5], w.vel[3]) * 180) / Math.PI;
  assert.ok(obj > -30 && obj < -25, `object ball direction ${obj}`);
  const cue = (Math.atan2(w.vel[2], w.vel[0]) * 180) / Math.PI;
  assert.ok(cue > 55 && cue < 62, `cue ball direction ${cue}`);
  // Momentum is conserved by the impact.
  assert.ok(Math.abs(w.vel[2] + w.vel[5]) < 1e-9);
});

test('a ball rebounds from a cushion along the normal, losing speed', () => {
  const w = layout([[1, 1.2, 0.3]]);
  launch(w, 1, 1.5, 0);
  stepUntil(w, () => hasEvent(w, EV_CUSHION));
  const hit = w.events.find((e) => e.kind === EV_CUSHION);
  assert.ok(Math.abs(hit!.x - (HL - R * NOSE_COS)) < 2e-3, 'contact where the ball meets the nose');
  const vIn = Math.sqrt(1.5 * 1.5 - 2 * PHYS.muRoll * GRAVITY * (HL - R * NOSE_COS - 1.2));
  assert.ok(Math.abs(hit!.speed - vIn) < 1e-3);
  assert.ok(w.vel[3] < -0.6 * vIn && w.vel[3] > -0.97 * vIn, `rebound ${w.vel[3] / vIn}`);
  assert.equal(w.vel[5], 0);
  w.simulate(30);
  assert.equal(w.pos[5], 0.3);
  assert.ok(w.pos[3] < 1.2);
});

test('side changes the angle a ball leaves a cushion at', () => {
  // Ball rolling towards +x and +z into the top cushion; angle measured from the normal once it rolls again.
  const rebound = (spin: number): number => {
    const w = layout([[1, 1.2, -0.75]]);
    launch(w, 1, 1.4, 1.4);
    w.ang[4] = spin;
    stepUntil(w, () => hasEvent(w, EV_CUSHION));
    stepUntil(w, () => Math.hypot(w.vel[3] + R * w.ang[5], w.vel[5] - R * w.ang[3]) < 1e-9);
    assert.equal(w.events.filter((e) => e.kind === EV_CUSHION).length, 1);
    return (Math.atan2(w.vel[5], -w.vel[3]) * 180) / Math.PI;
  };
  // Positive spin about the vertical drives the ball along the cushion in its direction of travel.
  const angles = [-90, -45, 0, 45, 90, 135].map(rebound);
  for (let i = 1; i < angles.length; i++) assert.ok(angles[i] >= angles[i - 1] - 1e-9, angles.join(' '));
  assert.ok(angles[2] > 35 && angles[2] < 60, `plain rebound ${angles[2]}`);
  assert.ok(angles[4] - angles[2] > 8, `running side widens the angle: ${angles.join(' ')}`);
});

test('balls played straight into a pocket drop at any speed, with any spin', () => {
  for (const pocket of [0, 1, 2, 3, 4, 5]) {
    for (const speed of [0.4, 1, 2, 3.5, 5, 6.5, 8]) {
      for (const roll of speed < 1 ? [1] : [1, 0, -1]) {
        const w = rollAtPocket(pocket, speed, 0, 0, roll);
        assert.equal(w.state[1], ST_POTTED, `pocket ${pocket} speed ${speed} roll ${roll}`);
        assert.equal(w.events.find((e) => e.kind === EV_POT)?.b, pocket);
      }
    }
  }
});

test('pockets take a ball that is a little off line and refuse one that is well off', () => {
  for (const pocket of [0, 4]) {
    for (const speed of [0.8, 2.5]) {
      for (const offset of [-0.015, 0.015]) {
        assert.equal(rollAtPocket(pocket, speed, offset).state[1], ST_POTTED, `pocket ${pocket} offset ${offset}`);
      }
      for (const offset of [-0.07, 0.07]) {
        const w = rollAtPocket(pocket, speed, offset);
        assert.notEqual(w.events.find((e) => e.kind === EV_POT)?.b, pocket, `pocket ${pocket} offset ${offset}`);
      }
    }
  }
});

test('corner pocket accepts angled jaw-grazing shots cleanly at playing speed', () => {
  for (const speed of [1.5, 3.0]) {
    for (const offset of [-0.01, 0, 0.015, 0.025]) {
      assert.equal(rollAtPocket(0, speed, offset, 25).state[1], ST_POTTED, `speed ${speed} offset ${offset}`);
    }
  }
});

test('a ball rolled along a cushion goes into the corner pocket', () => {
  for (const speed of [0.6, 1.5, 3]) {
    const w = layout([[1, 0.8, HW - R * NOSE_COS - 1e-6]]);
    launch(w, 1, speed, 0);
    w.simulate(40);
    assert.equal(w.state[1], ST_POTTED, `speed ${speed}`);
  }
});

test('a ball stays on the lip of a pocket and falls once it is over the edge', () => {
  const p = POCKETS[0];
  const edge = p.k - p.rHole;
  const at = (axial: number): World => {
    const w = layout([[1, p.px + p.ux * axial, p.pz + p.uz * axial]]);
    launch(w, 1, 1e-4 * p.ux, 1e-4 * p.uz);
    w.simulate(10);
    return w;
  };
  assert.equal(at(edge - 0.002).state[1], ST_REST);
  assert.equal(at(edge + 0.002).state[1], ST_POTTED);
});

test('the simulation is deterministic and resumable', () => {
  const a = breakOff(4);
  a.simulate(60);
  const b = breakOff(4);
  for (let i = 0; i < 700; i++) b.step();
  const snap = b.save();
  b.simulate(60);
  assert.equal(b.hash(), a.hash());
  assert.equal(b.steps, a.steps);
  const c = new World();
  c.restore(snap);
  c.simulate(60);
  assert.equal(c.hash(), a.hash());
  assert.notEqual(breakOff(4.001).simulate(60) && breakOff(4.001).hash(), a.hash());
});

test('a break-off leaves every ball at rest, apart, and inside the cushions', () => {
  for (const speed of [1.5, 3, 4.5, 6]) {
    const w = breakOff(speed);
    let fastest = 0;
    const v0 = speedOf(w, CUE);
    while (w.moving) {
      w.step();
      for (let i = 0; i < NUM_BALLS; i++) {
        if (w.state[i] === ST_MOVE) fastest = Math.max(fastest, speedOf(w, i));
      }
      assert.ok(w.steps < 60000, 'comes to rest');
    }
    assert.ok(fastest <= v0 + 1e-9, 'no ball ever moves faster than the cue ball did');
    assert.ok(w.events.filter((e) => e.kind === EV_BALL).length >= 10, 'the pack is split');
    for (let i = 0; i < NUM_BALLS; i++) {
      for (let k = i * 3; k < i * 3 + 3; k++) assert.ok(Number.isFinite(w.pos[k]));
      if (w.state[i] !== ST_REST) {
        assert.ok(w.state[i] === ST_POTTED || w.state[i] === ST_OFF, `ball ${i} state ${w.state[i]}`);
        continue;
      }
      assert.equal(w.pos[i * 3 + 1], R);
      const out = Math.max(Math.abs(w.pos[i * 3]) - HL, Math.abs(w.pos[i * 3 + 2]) - HW);
      assert.ok(out < 0.14, `ball ${i} lies ${out} beyond the cushion line`);
      for (let j = i + 1; j < NUM_BALLS; j++) {
        if (w.state[j] !== ST_REST) continue;
        const d = Math.hypot(w.pos[j * 3] - w.pos[i * 3], w.pos[j * 3 + 2] - w.pos[i * 3 + 2]);
        assert.ok(d >= 2 * R - 1e-7, `balls ${i} and ${j} overlap by ${2 * R - d}`);
      }
    }
  }
});

test('nothing tunnels at full speed', () => {
  for (const angle of [5, 30, 60, 85]) {
    const a = (angle * Math.PI) / 180;
    const w = layout([[1, 0.3, 0.1]]);
    launch(w, 1, 8.2 * Math.cos(a), 8.2 * Math.sin(a));
    for (let i = 0; i < 3000; i++) {
      w.step();
      if (w.state[1] !== ST_MOVE) break;
      const out = Math.max(Math.abs(w.pos[3]) - HL, Math.abs(w.pos[5]) - HW);
      assert.ok(out < 0.14, `angle ${angle}: ball ${out} beyond the cushion line`);
    }
  }
  const w = layout([
    [CUE, 0, 0],
    [1, 2 * R + 0.004, 0],
    [2, 4 * R + 0.0045, 0],
  ]);
  launch(w, CUE, 8.2, 0);
  for (let i = 0; i < 5; i++) w.step();
  assert.ok(w.pos[0] < w.pos[3] - 2 * R + 1e-9 && w.pos[3] < w.pos[6] - 2 * R + 1e-9, 'order is kept');
  assert.ok(w.vel[6] > 7, 'the impulse runs down the line');
});

test('a steeply raised cue makes the cue ball jump over a ball', () => {
  const e = (38 * Math.PI) / 180;
  const w = layout([
    [CUE, -0.79, 0],
    [1, -0.49, 0],
  ]);
  w.strike({ dx: 1, dz: 0, ec: Math.cos(e), es: Math.sin(e), oa: 0, ob: 0, speed: 5 });
  assert.equal(w.state[CUE], ST_AIR);
  stepUntil(w, () => hasEvent(w, EV_BOUNCE));
  assert.ok(hasEvent(w, EV_JUMP), 'cue ball passed over the red');
  assert.ok(!hasEvent(w, EV_BALL), 'without touching it');
  assert.ok(w.pos[0] > -0.49 + 2 * R, 'and landed beyond it');
  assert.equal(w.state[1], ST_REST);
});

test('a ball driven over the rail lands on the floor and is off the table', () => {
  const w = layout([[1, 1.2, 0]]);
  launch(w, 1, 4, 0);
  w.vel[4] = 2.2;
  w.state[1] = ST_AIR;
  w.simulate(40);
  assert.equal(w.state[1], ST_OFF);
  assert.ok(hasEvent(w, EV_OFF));
  assert.ok(w.pos[3] > HL + TABLE_OUT);
  assert.ok(Math.abs(w.pos[4] - (R - BED_HEIGHT)) < 1e-9);
});

test('World.save() and restore() preserve active card physics modifiers and jumped state bit-for-bit', () => {
  const mods = { pocketScale: 1.25, frictionScale: 0.72, restitutionScale: 1.12, windX: 0.18, windZ: -0.14 };

  const a = breakOff(3.8);
  a.setModifiers(mods);
  a.simulate(60);

  const b = breakOff(3.8);
  b.setModifiers(mods);
  for (let i = 0; i < 400; i++) b.step();
  const snap = b.save();
  assert.equal(snap.modPocket, mods.pocketScale);
  assert.equal(snap.modFriction, mods.frictionScale);
  assert.equal(snap.modRestitution, mods.restitutionScale);
  assert.equal(snap.modWindX, mods.windX);
  assert.equal(snap.modWindZ, mods.windZ);

  const restored = new World();
  restored.restore(snap);
  restored.simulate(60);
  assert.equal(restored.hash(), a.hash(), 'restored world must reproduce modified physics bit-for-bit');
  assert.equal(restored.steps, a.steps);
});
