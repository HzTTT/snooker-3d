import assert from 'node:assert/strict';
import test from 'node:test';

import type { SeatPresence } from '../shared/avatar.ts';
import { ROOM_HX, ROOM_HZ } from '../shared/constants.ts';
import { TABLE_SPECS } from '../shared/variants.ts';
import {
  AvatarMotionController,
  INTERP_DELAY_SEC,
  SnapshotBuffer,
  lerpAngle,
  wrapAngle,
} from '../src/game/avatarMotion.ts';
import {
  ARMCHAIR_SEAT_H,
  ARMCHAIR_XS,
  ARMCHAIR_Z,
  SIDE_TABLE_XS,
  SmartZoneAllocator,
  buildRoomSmartSlots,
  clampOutsideTable,
  isPointInSightlineCone,
} from '../src/game/smartZones.ts';

function makePresence(overrides: Partial<SeatPresence> = {}): SeatPresence {
  return {
    m: 'aiming',
    x: -2.2,
    z: 0.1,
    yaw: 0,
    ey: 0.25,
    cx: -1.2,
    cz: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0,
    ...overrides,
  };
}

test('buildRoomSmartSlots exposes canonical armchairs and valid perimeter slots across all table specs', () => {
  assert.deepEqual(ARMCHAIR_XS, [-1.55, 0, 1.55]);
  assert.equal(ARMCHAIR_Z, ROOM_HZ - 0.5);
  assert.deepEqual(SIDE_TABLE_XS, [-0.775, 0.775]);
  assert.equal(ARMCHAIR_SEAT_H, 0.46);

  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9, TABLE_SPECS.pool9]) {
    const slots = buildRoomSmartSlots(spec);
    const chairs = slots.filter((s) => s.kind === 'armchair');
    const stands = slots.filter((s) => s.kind === 'standing');

    assert.equal(chairs.length, 3);
    assert.equal(stands.length, 7);

    const ids = new Set(slots.map((s) => s.id));
    assert.equal(ids.size, slots.length);

    for (let i = 0; i < 3; i++) {
      assert.equal(chairs[i].id, `chair-${i}`);
      assert.equal(chairs[i].x, ARMCHAIR_XS[i]);
      assert.ok(Math.abs(chairs[i].z - (ARMCHAIR_Z - 0.04)) < 1e-9);
      assert.ok(Math.abs(chairs[i].yaw - (-Math.PI / 2)) < 1e-9);
      assert.equal(chairs[i].seatOffsetY, ARMCHAIR_SEAT_H);
    }

    const keepX = spec.hl + spec.tableOut + 0.48;
    const keepZ = spec.hw + spec.tableOut + 0.48;
    for (const s of stands) {
      assert.ok(Math.abs(s.x) <= ROOM_HX - 0.58 + 1e-9, `${s.id} inside X room bound`);
      assert.ok(Math.abs(s.z) <= ROOM_HZ - 0.58 + 1e-9, `${s.id} inside Z room bound`);
      assert.ok(
        Math.abs(s.x) >= keepX - 1e-9 || Math.abs(s.z) >= keepZ - 1e-9,
        `${s.id} strictly outside table keep-out`,
      );
      const fwdX = Math.cos(s.yaw);
      const fwdZ = Math.sin(s.yaw);
      const dotTowardCenter = fwdX * (-s.x) + fwdZ * (-s.z);
      assert.ok(dotTowardCenter > 0.99 * Math.hypot(s.x, s.z), `${s.id} faces table center`);
    }
  }
});

test('isPointInSightlineCone and clampOutsideTable enforce geometric corridors and room bounds', () => {
  const sight = { cueX: -1.0, cueZ: 0, dirX: 1, dirZ: 0, active: true };
  assert.equal(isPointInSightlineCone(1.0, 0.2, sight), true);
  assert.equal(isPointInSightlineCone(1.0, 1.5, sight), false);
  assert.equal(isPointInSightlineCone(-2.0, 0.4, sight), true);
  assert.equal(isPointInSightlineCone(-2.0, 1.1, sight), false);
  assert.equal(isPointInSightlineCone(-3.5, 0, sight), false);
  assert.equal(isPointInSightlineCone(1.0, 0.2, { ...sight, active: false }), false);

  const spec = TABLE_SPECS.snooker12;
  const [px, pz] = clampOutsideTable(0.2, 0.4, spec, 0.14);
  const keepX = spec.hl + spec.tableOut + 0.14;
  const keepZ = spec.hw + spec.tableOut + 0.14;
  assert.ok(Math.abs(px) >= keepX - 1e-9 || Math.abs(pz) >= keepZ - 1e-9);
  assert.ok(Math.abs(px) <= ROOM_HX - 0.36 + 1e-9);
  assert.ok(Math.abs(pz) <= ROOM_HZ - 0.36 + 1e-9);

  const [rx, rz] = clampOutsideTable(99, -99, spec, 0.14);
  assert.ok(Math.abs(rx - (ROOM_HX - 0.36)) < 1e-9);
  assert.ok(Math.abs(rz - (-(ROOM_HZ - 0.36))) < 1e-9);
});

test('SmartZoneAllocator assigns distinct safe slots in 3P, evicts sightline intrusions, and preserves hysteresis', () => {
  const spec = TABLE_SPECS.snooker12;
  const allocator = new SmartZoneAllocator();

  assert.equal(allocator.getSlotById('chair-1', spec)?.id, 'chair-1');
  assert.equal(allocator.getSlotById('nonexistent', spec), null);

  const idleSight = { cueX: -1.0, cueZ: 0, dirX: 1, dirZ: 0, active: false };
  const idleAssigned = allocator.assignOffTurnSlots({
    playerCount: 3,
    activeSeat: 0,
    spec,
    sight: idleSight,
  });
  assert.equal(idleAssigned.size, 2);
  const s1Chair = idleAssigned.get(1)!;
  const s2Chair = idleAssigned.get(2)!;
  assert.notEqual(s1Chair.id, s2Chair.id);
  assert.equal(s1Chair.kind, 'armchair');
  assert.equal(s2Chair.kind, 'armchair');

  const southSight = {
    cueX: s1Chair.x,
    cueZ: 0.2,
    dirX: 0,
    dirZ: 1,
    active: true,
  };
  assert.equal(isPointInSightlineCone(s1Chair.x, s1Chair.z, southSight), true);
  const evicted = allocator.assignOffTurnSlots({
    playerCount: 3,
    activeSeat: 0,
    spec,
    sight: southSight,
  });
  const s1Evicted = evicted.get(1)!;
  const s2Evicted = evicted.get(2)!;
  assert.notEqual(s1Evicted.id, s1Chair.id, 'evicted from sightline-blocked chair');
  assert.notEqual(s1Evicted.id, s2Evicted.id);
  assert.equal(isPointInSightlineCone(s1Evicted.x, s1Evicted.z, southSight), false);
  assert.equal(isPointInSightlineCone(s2Evicted.x, s2Evicted.z, southSight), false);

  allocator.reset();
  const safeSight = { cueX: -1.0, cueZ: 0, dirX: 1, dirZ: 0, active: true };
  const initial = allocator.assignOffTurnSlots({
    playerCount: 3,
    activeSeat: 0,
    spec,
    sight: safeSight,
  });
  const s1Initial = initial.get(1)!;
  const s2Initial = initial.get(2)!;
  assert.notEqual(s1Initial.id, s2Initial.id);

  const nudgedSight = { cueX: -1.0, cueZ: 0.05, dirX: 0.995, dirZ: 0.06, active: true };
  const afterNudge = allocator.assignOffTurnSlots({
    playerCount: 3,
    activeSeat: 0,
    spec,
    sight: nudgedSight,
  });
  assert.equal(afterNudge.get(1)!.id, s1Initial.id, 'hysteresis keeps seat 1 in same safe slot');
  assert.equal(afterNudge.get(2)!.id, s2Initial.id, 'hysteresis keeps seat 2 in same safe slot');

  allocator.reset();
  for (const tableSpec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9, TABLE_SPECS.pool9]) {
    for (let deg = 0; deg < 360; deg += 15) {
      const rad = (deg * Math.PI) / 180;
      const sweepSight = { cueX: 0, cueZ: 0, dirX: Math.cos(rad), dirZ: Math.sin(rad), active: true };
      const map = allocator.assignOffTurnSlots({
        playerCount: 3,
        activeSeat: 1,
        spec: tableSpec,
        sight: sweepSight,
      });
      assert.equal(map.size, 2);
      const a = map.get(0)!;
      const b = map.get(2)!;
      assert.notEqual(a.id, b.id);
      assert.equal(isPointInSightlineCone(a.x, a.z, sweepSight), false);
      assert.equal(isPointInSightlineCone(b.x, b.z, sweepSight), false);
    }
  }
});

test('SnapshotBuffer interpolates with 100ms delay, wraps yaw shortest-arc, clamps extrapolation, and drops stale seq', () => {
  assert.equal(INTERP_DELAY_SEC, 0.10);
  assert.ok(Math.abs(Math.abs(lerpAngle(3.0, -3.0, 0.5)) - Math.PI) < 1e-6);
  assert.ok(Math.abs(wrapAngle(3 * Math.PI) - Math.PI) < 1e-6);

  const buf = new SnapshotBuffer();
  assert.equal(buf.sample(1.0), null);
  assert.equal(buf.latest(), null);

  buf.push(
    makePresence({ x: -2.0, z: 0.0, yaw: 3.0, dx: 1, dz: 0, pull: 0.0, ch: 0.2, seq: 10 }),
    1.0,
  );
  assert.equal(buf.count, 1);
  assert.equal(buf.sample(1.5)?.x, -2.0);

  buf.push(
    makePresence({ x: -1.0, z: 1.0, yaw: -3.0, dx: 0, dz: 1, pull: 0.2, ch: 0.8, seq: 11 }),
    1.2,
  );
  assert.equal(buf.count, 2);

  buf.push(makePresence({ x: 99, seq: 9 }), 1.25);
  assert.equal(buf.count, 2, 'stale lower seq ignored');
  assert.equal(buf.latest()?.seq, 11);

  const mid = buf.sample(1.2);
  assert.ok(mid !== null);
  assert.ok(Math.abs(mid.x - (-1.5)) < 1e-6, 'renderTime=1.10 interpolates midpoint x');
  assert.ok(Math.abs(mid.z - 0.5) < 1e-6);
  assert.ok(Math.abs(mid.pull - 0.1) < 1e-6);
  assert.ok(Math.abs((mid.ch ?? 0) - 0.5) < 1e-6);
  assert.ok(Math.abs(Math.hypot(mid.dx, mid.dz) - 1) < 1e-6, 're-normalizes aim dir');
  assert.ok(Math.abs(Math.abs(mid.yaw) - Math.PI) < 1e-6, 'shortest-arc yaw across +/-pi');

  const extrapShort = buf.sample(1.34);
  const extrapLong = buf.sample(2.0);
  assert.ok(extrapShort !== null && extrapLong !== null);
  assert.ok(extrapShort.x > -1.0 && extrapShort.x < -0.5);
  assert.ok(Math.abs(extrapLong.x - (-1.0 + (1.0 / 0.2) * 0.08)) < 1e-6, 'extrapolation capped at 0.08s');

  for (let i = 12; i < 40; i++) {
    buf.push(makePresence({ x: i * 0.1, seq: i }), 1.2 + (i - 11) * 0.05);
  }
  assert.equal(buf.count, 16, 'history bounded to 16 frames');

  buf.clear();
  assert.equal(buf.count, 0);
  assert.equal(buf.sample(2.0), null);
});

test('AvatarMotionController handles muteOpponentEmotes, turn-start emote interrupt, gaze switching, and sightline eviction', () => {
  const spec = TABLE_SPECS.chinese8_9;
  const ctrl = new AvatarMotionController();
  ctrl.reset(3);

  const ballFocus: readonly [number, number, number] = [0.2, 0.03, 0.1];
  const shooterEye: readonly [number, number, number] = [-1.8, 0.42, 0.0];
  const sight = { cueX: -0.9, cueZ: 0, dirX: 1, dirZ: 0, active: true };

  ctrl.triggerEmote(1, 'hurry');
  ctrl.triggerEmote(2, 'applaud');

  ctrl.step({
    dt: 0.1,
    nowSec: 0.9,
    playerCount: 3,
    activeSeat: 0,
    localSeat: 0,
    spec,
    activeSight: sight,
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  const unmuted = ctrl.step({
    dt: 0.1,
    nowSec: 1.0,
    playerCount: 3,
    activeSeat: 0,
    localSeat: 0,
    spec,
    activeSight: sight,
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });

  assert.equal(unmuted[1].activeEmote?.emote, 'hurry');
  assert.ok((unmuted[1].activeEmote?.weight ?? 0) > 0.9);
  assert.deepEqual(unmuted[1].gazeTarget, shooterEye, 'hurry gazes at shooter');
  assert.equal(unmuted[2].activeEmote?.emote, 'applaud');
  assert.deepEqual(unmuted[2].gazeTarget, ballFocus, 'applaud gazes at ball');

  const muted = ctrl.step({
    dt: 0.05,
    nowSec: 1.05,
    playerCount: 3,
    activeSeat: 0,
    localSeat: 0,
    spec,
    activeSight: sight,
    ballFocus,
    shooterEye,
    muteOpponentEmotes: true,
  });
  assert.equal(muted[1].activeEmote, null, 'opponent emote suppressed when muted');
  assert.equal(muted[2].activeEmote, null, 'opponent emote suppressed when muted');
  assert.deepEqual(muted[1].gazeTarget, ballFocus, 'muted opponent falls back to ballFocus');

  ctrl.triggerEmote(1, 'apologize');
  const apolMuted = ctrl.step({
    dt: 0.15,
    nowSec: 1.2,
    playerCount: 3,
    activeSeat: 0,
    localSeat: 0,
    spec,
    activeSight: sight,
    ballFocus,
    shooterEye,
    muteOpponentEmotes: true,
  });
  assert.equal(apolMuted[1].activeEmote?.emote, 'apologize', 'etiquette emote bypasses muteOpponentEmotes');
  assert.ok(Math.abs(apolMuted[1].gazeTarget[0] - apolMuted[2].x) < 1e-6, 'apologize gazes at opponent seat');
  assert.ok(Math.abs(apolMuted[1].gazeTarget[2] - apolMuted[2].z) < 1e-6);

  ctrl.triggerEmote(1, 'taunt');
  const turnSwitch = ctrl.step({
    dt: 0.05,
    nowSec: 1.1,
    playerCount: 3,
    activeSeat: 1,
    localSeat: 0,
    spec,
    activeSight: sight,
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(turnSwitch[1].activeEmote, null, 'active shooter interrupts interruptible emote');

  ctrl.setStrokeOverride(1, {
    cx: -0.9,
    cz: 0,
    dx: 1,
    dz: 0,
    el: 0.05,
    oa: 0.1,
    ob: 0.05,
    pull: 0.19,
    usingRest: false,
    stage: 'backswing',
  });
  const strokeStep = ctrl.step({
    dt: 0.016,
    nowSec: 1.116,
    playerCount: 3,
    activeSeat: 1,
    localSeat: 0,
    spec,
    activeSight: sight,
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(strokeStep[1].activity, 'stroking');
  assert.equal(strokeStep[1].pull, 0.19);
  ctrl.setStrokeOverride(1, null);

  ctrl.pushPresence(
    2,
    makePresence({ m: 'standing', x: 1.8, z: 0.05, yaw: Math.PI, seq: 1 }),
    1.1,
  );
  assert.equal(isPointInSightlineCone(1.8, 0.05, sight), true);
  let lastSeat2 = strokeStep[2];
  for (let i = 0; i < 180; i++) {
    const out = ctrl.step({
      dt: 1 / 30,
      nowSec: 1.2 + i / 30,
      playerCount: 3,
      activeSeat: 1,
      localSeat: 0,
      spec,
      activeSight: sight,
      ballFocus,
      shooterEye,
      muteOpponentEmotes: false,
    });
    lastSeat2 = out[2];
    const insideTable =
      Math.abs(lastSeat2.x) < spec.hl + spec.tableOut
      && Math.abs(lastSeat2.z) < spec.hw + spec.tableOut;
    assert.equal(insideTable, false, 'steering never crosses inside table footprint');
  }
  assert.equal(
    isPointInSightlineCone(lastSeat2.x, lastSeat2.z, sight),
    false,
    'griefer in sightline cone is steered to a safe SmartSlot',
  );

  ctrl.triggerEmote(2, 'taunt');
  ctrl.pushPresence(
    2,
    makePresence({ m: 'chalking', x: -2.4, z: -1.9, yaw: 0.4, ch: 0.45, seq: 2 }),
    7.4,
  );
  let chalkOut = lastSeat2;
  for (let i = 0; i < 120; i++) {
    const out = ctrl.step({
      dt: 1 / 30,
      nowSec: 7.5 + i / 30,
      playerCount: 3,
      activeSeat: 1,
      localSeat: 0,
      spec,
      activeSight: sight,
      ballFocus,
      shooterEye,
      muteOpponentEmotes: false,
    });
    chalkOut = out[2];
    if (chalkOut.activity === 'chalking') break;
  }
  assert.equal(chalkOut.activity, 'chalking');
  assert.equal(chalkOut.activeEmote, null, 'chalking interrupts active interruptible emote');
});

test('SmartZoneAllocator favors safe forward-peripheral slots when sight is active', () => {
  const spec = TABLE_SPECS.snooker12;
  const allocator = new SmartZoneAllocator();

  const breakSight = { cueX: -1.16, cueZ: 0.14, dirX: 1, dirZ: 0, active: true };
  const assignedBreak = allocator.assignOffTurnSlots({
    playerCount: 2,
    activeSeat: 1,
    spec,
    sight: breakSight,
  });
  const seat0Break = assignedBreak.get(0)!;
  assert.equal(isPointInSightlineCone(seat0Break.x, seat0Break.z, breakSight), false);
  assert.ok(
    seat0Break.id === 'stand-top-l' || seat0Break.id === 'stand-top-r',
    `off-turn seat 0 stages across table in aiming FOV on +x break (got ${seat0Break.id})`,
  );

  allocator.reset();
  const southSight = { cueX: 0, cueZ: -0.25, dirX: 0, dirZ: 1, active: true };
  const assignedSouth = allocator.assignOffTurnSlots({
    playerCount: 2,
    activeSeat: 1,
    spec,
    sight: southSight,
  });
  const seat0South = assignedSouth.get(0)!;
  assert.equal(isPointInSightlineCone(seat0South.x, seat0South.z, southSight), false);
  assert.equal(seat0South.kind, 'armchair', 'shooting south keeps off-turn seat in peripheral armchair');

  allocator.reset();
  const northSight = { cueX: 0, cueZ: 0.25, dirX: 0, dirZ: -1, active: true };
  const assignedNorth = allocator.assignOffTurnSlots({
    playerCount: 2,
    activeSeat: 0,
    spec,
    sight: northSight,
  });
  const seat1North = assignedNorth.get(1)!;
  assert.equal(isPointInSightlineCone(seat1North.x, seat1North.z, northSight), false);
  assert.equal(seat1North.kind, 'standing', 'shooting north without peripheral armchairs stages opponent across table');
  assert.ok(seat1North.z < northSight.cueZ - 0.5, 'across-table slot lies forward of shooter');

  allocator.reset();
  const forcedChair = allocator.assignOffTurnSlots({
    playerCount: 2,
    activeSeat: 0,
    spec,
    sight: northSight,
    preferredKinds: { 1: 'armchair' },
  });
  assert.equal(forcedChair.get(1)!.kind, 'armchair', 'explicit preferredKinds armchair is respected');
});

test('QA regressions: narrow-strip pathing, dt=0/NaN no-teleport, reconnect seq reset, burst extrap cap, 180-deg aim arc, 3P separation, and active-seat live emotes', () => {
  const spec = TABLE_SPECS.snooker12;
  const ballFocus: readonly [number, number, number] = [0, 0.03, 0];
  const shooterEye: readonly [number, number, number] = [-2.0, 0.4, 0];

  const navCtrl = new AvatarMotionController();
  navCtrl.reset(2);
  const railX = -(spec.hl + spec.tableOut + 0.14);
  navCtrl.pushPresence(0, makePresence({ m: 'standing', x: railX, z: 0, yaw: 0, seq: 1 }), 1.0);
  let out = navCtrl.step({
    dt: 0.05,
    nowSec: 1.0,
    playerCount: 2,
    activeSeat: 0,
    localSeat: 1,
    spec,
    activeSight: { cueX: 0, cueZ: 0, dirX: 1, dirZ: 0, active: false },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  const oppositeX = spec.hl + spec.tableOut + 0.25;
  navCtrl.pushPresence(0, makePresence({ m: 'standing', x: oppositeX, z: 0, yaw: Math.PI, seq: 2 }), 1.1);
  navCtrl.pushPresence(0, makePresence({ m: 'standing', x: oppositeX, z: 0, yaw: Math.PI, seq: 3 }), 1.25);
  for (let i = 1; i <= 70; i++) {
    out = navCtrl.step({
      dt: 0.05,
      nowSec: 1.1 + i * 0.05,
      playerCount: 2,
      activeSeat: 0,
      localSeat: 1,
      spec,
      activeSight: { cueX: 0, cueZ: 0, dirX: 1, dirZ: 0, active: false },
      ballFocus,
      shooterEye,
      muteOpponentEmotes: false,
    });
    if (Math.hypot(out[0].x - oppositeX, out[0].z) < 0.1) break;
  }
  assert.ok(
    Math.hypot(out[0].x - oppositeX, out[0].z) < 0.15,
    `cross-table navigation from 0.14m rail strip must converge (ended at ${out[0].x.toFixed(2)}, ${out[0].z.toFixed(2)})`,
  );

  const prevX = out[0].x;
  const prevZ = out[0].z;
  navCtrl.pushPresence(0, makePresence({ m: 'standing', x: railX, z: 0.5, yaw: 0, seq: 3 }), 10.0);
  const zeroDt = navCtrl.step({
    dt: 0,
    nowSec: 10.1,
    playerCount: 2,
    activeSeat: 0,
    localSeat: 1,
    spec,
    activeSight: { cueX: 0, cueZ: 0, dirX: 1, dirZ: 0, active: false },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(zeroDt[0].x, prevX, 'dt=0 must not teleport x');
  assert.equal(zeroDt[0].z, prevZ, 'dt=0 must not teleport z');
  const nanDt = navCtrl.step({
    dt: Number.NaN,
    nowSec: 10.15,
    playerCount: 2,
    activeSeat: 0,
    localSeat: 1,
    spec,
    activeSight: { cueX: 0, cueZ: 0, dirX: 1, dirZ: 0, active: false },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(nanDt[0].x, prevX, 'NaN dt must not teleport x');
  assert.equal(nanDt[0].z, prevZ, 'NaN dt must not teleport z');

  const buf = new SnapshotBuffer();
  buf.push(makePresence({ x: -2.0, z: 0, dx: 1, dz: 0.01, seq: 1000 }), 1.0);
  buf.push(makePresence({ x: -1.8, z: 0.2, dx: -1, dz: 0.01, seq: 1001 }), 1.0081);
  const burstExtrap = buf.sample(1.3);
  assert.ok(burstExtrap !== null);
  assert.ok(Math.abs(burstExtrap.x - (-1.8)) < 1e-6, '8.1ms burst packet must not extrapolate 11x');

  buf.clear();
  buf.push(makePresence({ x: -2.0, z: 0, dx: 1, dz: 0.01, seq: 1 }), 1.0);
  buf.push(makePresence({ x: -2.0, z: 0, dx: -1, dz: 0.01, seq: 2 }), 1.2);
  const mid180 = buf.sample(1.2);
  assert.ok(mid180 !== null);
  assert.ok(Math.abs(mid180.dz) > 0.95, '180-deg aim flip interpolates along unit arc without collapsing through zero');

  buf.push(makePresence({ x: -1.5, z: 0.5, seq: 1000 }), 2.0);
  buf.push(makePresence({ x: -0.5, z: 0.9, seq: 1 }), 2.2);
  assert.equal(buf.latest()?.seq, 1, 'reconnect seq=1 after seq=1000 automatically resets SnapshotBuffer');

  const sepCtrl = new AvatarMotionController();
  sepCtrl.reset(3);
  sepCtrl.pushPresence(1, makePresence({ m: 'standing', x: -2.6, z: -1.8, yaw: 0.3, seq: 1 }), 1.0);
  sepCtrl.pushPresence(2, makePresence({ m: 'standing', x: -2.6, z: -1.8, yaw: 0.3, seq: 1 }), 1.0);
  let sepOut = sepCtrl.step({
    dt: 0.05,
    nowSec: 1.0,
    playerCount: 3,
    activeSeat: 0,
    localSeat: 0,
    spec,
    activeSight: { cueX: -1.0, cueZ: 0, dirX: 1, dirZ: 0, active: false },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  const sepDist = Math.hypot(sepOut[1].x - sepOut[2].x, sepOut[1].z - sepOut[2].z);
  assert.ok(sepDist >= 0.60, `3P remote free-acting opponents must separate (got ${sepDist.toFixed(3)}m)`);

  sepCtrl.triggerEmote(0, 'applaud');
  sepOut = sepCtrl.step({
    dt: 0.05,
    nowSec: 1.05,
    playerCount: 3,
    activeSeat: 0,
    localSeat: 1,
    spec,
    activeSight: { cueX: -1.0, cueZ: 0, dirX: 1, dirZ: 0, active: true },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(sepOut[0].activeEmote?.emote, 'applaud', 'active shooter live emote is preserved for opponents');

  sepCtrl.pushPresence(0, makePresence({ m: 'aiming', x: -2.5, z: 0, seq: 1 }), 1.0);
  const staleActive = sepCtrl.step({
    dt: 0.05,
    nowSec: 10.0,
    playerCount: 3,
    activeSeat: 0,
    localSeat: 1,
    spec,
    activeSight: { cueX: -1.0, cueZ: 0, dirX: 1, dirZ: 0, active: false },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(staleActive[0].activity, 'standing', 'stale active presence (>4s) falls back cleanly instead of locking');

  const postStrokeCtrl = new AvatarMotionController();
  postStrokeCtrl.reset(2);
  postStrokeCtrl.setStrokeOverride(1, {
    cx: -0.6,
    cz: 0.1,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0.22,
    usingRest: true,
    stage: 'deliver',
  });
  const midStroke = postStrokeCtrl.step({
    dt: 0.05,
    nowSec: 1.0,
    playerCount: 2,
    activeSeat: 1,
    localSeat: 0,
    spec,
    activeSight: { cueX: -0.6, cueZ: 0.1, dirX: 1, dirZ: 0, active: true },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(midStroke[1].activity, 'stroking');
  assert.equal(midStroke[1].usingRest, true);

  postStrokeCtrl.setStrokeOverride(1, {
    cx: -0.6,
    cz: 0.1,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0,
    usingRest: true,
    stage: 'done',
  });
  const postStroke = postStrokeCtrl.step({
    dt: 0.05,
    nowSec: 1.05,
    playerCount: 2,
    activeSeat: 1,
    localSeat: 0,
    spec,
    activeSight: { cueX: -0.6, cueZ: 0.1, dirX: 1, dirZ: 0, active: true },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(postStroke[1].activity, 'standing', 'post-stroke ball roll must stand upright instead of reverting to crouch aim');
  assert.equal(postStroke[1].usingRest, false, 'post-stroke standing clears active rest prop');
  assert.ok(Math.abs(postStroke[1].x - midStroke[1].x) < 1e-4, 'post-stroke standing keeps rest stance distance without stepping forward');

  const syncCtrl = new AvatarMotionController();
  syncCtrl.reset(2);
  syncCtrl.pushPresence(1, makePresence({ m: 'standing', x: 2.2, z: -0.4, dx: 0, dz: 1, lp: -0.42, hg: 'closed-loop', seq: 1 }), 10.0);
  syncCtrl.pushPresence(1, makePresence({ m: 'standing', x: 2.2, z: -0.4, dx: 0, dz: 1, lp: -0.22, hg: 'closed-loop', seq: 2 }), 10.2);
  syncCtrl.syncLateJoinState(
    [
      null,
      {
        kind: 'smoke',
        startedAtMs: 9_800,
        durationSec: 2.05,
        originX: 2.2,
        originY: 0.72,
        originZ: -0.4,
        dirX: -0.9,
        dirY: -0.35,
        dirZ: 0.25,
        targetX: 0.2,
        targetZ: 0.1,
        standX: 2.2,
        standZ: -0.4,
        standYaw: 2.8,
        playerDirected: true,
        cigaretteId: 'hongtashan',
        chalkColorHex: 0,
        seed: 42,
      },
    ],
    [null, { seat: 1, emote: 'applaud', ts: 9_500 }],
    10_300,
  );

  const syncedOut = syncCtrl.step({
    dt: 0.05,
    nowSec: 10.2,
    playerCount: 2,
    activeSeat: 0,
    localSeat: 0,
    spec,
    activeSight: { cueX: -1.0, cueZ: 0, dirX: 1, dirZ: 0, active: false },
    ballFocus,
    shooterEye,
    muteOpponentEmotes: false,
  });
  assert.equal(syncedOut[1].handGesture, 'closed-loop');
  assert.ok(Math.abs((syncedOut[1].lookPitch ?? 0) - (-0.32)) < 0.08, 'lookPitch interpolates cleanly');
  assert.equal(syncedOut[1].activeAction?.kind, 'smoke');
  assert.ok((syncedOut[1].activeAction?.elapsed ?? 0) >= 0.5);
  assert.equal(syncedOut[1].activeEmote?.emote, 'applaud');

  syncCtrl.triggerAction(
    0,
    {
      kind: 'smoke',
      startedAtMs: 10_200,
      durationSec: 2.05,
      originX: -2.2,
      originY: 0.72,
      originZ: 0,
      dirX: 1,
      dirY: -0.3,
      dirZ: 0,
      targetX: 0,
      targetZ: 0,
      standX: -2.2,
      standZ: 0,
      standYaw: 0,
      playerDirected: true,
      cigaretteId: 'hongtashan',
      chalkColorHex: 0,
      seed: 1,
    },
    0.1,
    true,
  );
  assert.equal(syncCtrl.getActiveAction(0)?.predicted, true);
  syncCtrl.cancelPredictedAction(0);
  assert.equal(syncCtrl.getActiveAction(0), null);
});

test('SmartZoneAllocator assigns 3 distinct safe off-turn slots across all 4 active seats and aiming angles', () => {
  const allocator = new SmartZoneAllocator();
  for (const spec of [TABLE_SPECS.pool9, TABLE_SPECS.chinese8_9]) {
    for (let activeSeat = 0; activeSeat < 4; activeSeat++) {
      allocator.reset();
      for (let deg = 0; deg < 360; deg += 30) {
        const rad = (deg * Math.PI) / 180;
        const sight = { cueX: 0, cueZ: 0, dirX: Math.cos(rad), dirZ: Math.sin(rad), active: true };
        const map = allocator.assignOffTurnSlots({
          playerCount: 4,
          activeSeat,
          spec,
          sight,
        });
        assert.equal(map.size, 3, '4P match must assign 3 off-turn slots');
        const usedIds = new Set<string>();
        for (let s = 0; s < 4; s++) {
          if (s === activeSeat) {
            assert.equal(map.has(s), false);
            continue;
          }
          const slot = map.get(s)!;
          assert.ok(slot, `seat ${s} assigned a slot`);
          assert.equal(usedIds.has(slot.id), false, `no duplicate slot ${slot.id}`);
          usedIds.add(slot.id);
          assert.equal(isPointInSightlineCone(slot.x, slot.z, sight), false, `slot ${slot.id} avoids sightline`);
        }
      }
    }
  }
});
