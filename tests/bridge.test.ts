import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BALL_R, CUSHION_W, HL, HW, NOSE_H, NUM_BALLS, RAIL_TOP_H, TABLE_OUT,
} from '../shared/constants.ts';
import { TABLE_SPECS } from '../shared/variants.ts';
import {
  BRIDGE_ACCESSORIES,
  BRIDGE_POSTURES,
  POSTURE_HYSTERESIS,
  computeBridgePlacement,
  createBridgeLocalSurfaceFn,
  getBridgeAccessoryMeta,
  getBridgePostureMeta,
  isBridgeAccessoryId,
  nextBridgeAccessory,
  parseBridgeAccessory,
  smoothTableSurfaceY,
  tableSurfaceY,
} from '../src/game/bridge.ts';
import type { BridgeAccessoryId, BridgePosture } from '../src/game/bridge.ts';

function makeEmptyLayout(): { xz: number[]; on: boolean[] } {
  return {
    xz: new Array<number>(NUM_BALLS * 2).fill(0),
    on: new Array<boolean>(NUM_BALLS).fill(false),
  };
}

test('bridge accessory registry lookup, cycling, and safe fallback parsing', () => {
  const expectedOrder: BridgeAccessoryId[] = ['none', 'cigarette', 'glove', 'watch', 'beads'];
  assert.deepEqual(
    BRIDGE_ACCESSORIES.map((item) => item.id),
    expectedOrder,
  );

  for (let i = 0; i < expectedOrder.length; i++) {
    const id = expectedOrder[i];
    assert.equal(isBridgeAccessoryId(id), true);
    const meta = getBridgeAccessoryMeta(id);
    assert.equal(meta.id, id);
    assert.ok(meta.label.length > 0);
    assert.ok(meta.shortLabel.length > 0);
    assert.equal(nextBridgeAccessory(id), expectedOrder[(i + 1) % expectedOrder.length]);
    assert.equal(parseBridgeAccessory(id, 'none'), id);
  }

  for (const invalid of [undefined, null, '', 'ring', 'CIGARETTE', 42, {}, []]) {
    assert.equal(isBridgeAccessoryId(invalid), false);
    assert.equal(parseBridgeAccessory(invalid), 'cigarette');
    assert.equal(parseBridgeAccessory(invalid, 'none'), 'none');
  }
});

test('bridge posture registry exposes all 7 postures with accurate rest flags', () => {
  const expected: readonly { id: BridgePosture; isRest: boolean }[] = [
    { id: 'open', isRest: false },
    { id: 'rail-over', isRest: false },
    { id: 'rail-frozen', isRest: false },
    { id: 'rail-side', isRest: false },
    { id: 'elevated', isRest: false },
    { id: 'rest', isRest: true },
    { id: 'rest-spider', isRest: true },
  ];

  assert.deepEqual(
    BRIDGE_POSTURES.map((item) => ({ id: item.id, isRest: item.isRest })),
    expected,
  );

  for (const item of expected) {
    const meta = getBridgePostureMeta(item.id);
    assert.equal(meta.id, item.id);
    assert.equal(meta.isRest, item.isRest);
    assert.ok(meta.label.length > 0);
  }
});

test('computeBridgePlacement plants hand in the D and brings out auto-rest at table center', () => {
  const inTheD = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
  });

  assert.equal(inTheD.surfaceY, 0);
  assert.equal(inTheD.onRail, false);
  assert.equal(inTheD.raised, false);
  assert.equal(inTheD.usingRest, false);
  assert.equal(inTheD.posture, 'open');
  assert.equal(inTheD.railSide, 0);
  assert.equal(inTheD.sideRailDist, Infinity);
  assert.ok(inTheD.reachDist <= 0.54);
  assert.ok(Math.abs(inTheD.distFromContact - 0.23) < 1e-6);
  assert.ok(Math.abs(inTheD.yaw) < 1e-6);
  assert.ok(inTheD.archHeight >= 0.015 && inTheD.archHeight <= 0.045);
  assert.ok(inTheD.shaftY > BALL_R);
  assert.ok(inTheD.shaftRadius > 0.0048 && inTheD.shaftRadius < 0.0145);

  const center = computeBridgePlacement({
    cueX: 0,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
  });

  assert.equal(center.surfaceY, 0);
  assert.equal(center.onRail, false);
  assert.equal(center.raised, false);
  assert.equal(center.usingRest, true);
  assert.equal(center.posture, 'rest');
  assert.equal(center.railSide, 0);
  assert.equal(center.sideRailDist, Infinity);
  assert.ok(Math.abs(center.reachDist - HW) < 1e-6);
  assert.ok(Math.abs(center.distFromContact - 0.23) < 1e-6);
  assert.ok(center.x < -0.24 && center.x > -0.27);
  assert.ok(Math.abs(center.z) < 1e-6);
  assert.ok(Math.abs(center.yaw) < 1e-6);
  assert.ok(center.archHeight >= 0.015 && center.archHeight <= 0.045);
  assert.ok(center.shaftY > BALL_R);
  assert.ok(center.shaftRadius > 0.0048 && center.shaftRadius < 0.0145);

  const angled = computeBridgePlacement({
    cueX: 0.2,
    cueZ: -0.1,
    dx: 0,
    dz: 1,
    el: 0.04,
    oa: 0,
    ob: 0,
  });
  assert.ok(Math.abs(angled.yaw - Math.PI / 2) < 1e-6);
  assert.equal(angled.onRail, false);
  assert.equal(angled.usingRest, false);
  assert.equal(angled.posture, 'open');
  assert.ok(angled.reachDist <= 0.54);
});

test('computeBridgePlacement transitions smoothly onto cushion and rail without floating off-table', () => {
  assert.equal(tableSurfaceY(0, 0), 0);
  const midCushionY = tableSurfaceY(0, HW + CUSHION_W * 0.5);
  assert.ok(midCushionY > NOSE_H && midCushionY < RAIL_TOP_H);
  assert.equal(tableSurfaceY(0, HW + CUSHION_W + 0.05), RAIL_TOP_H);

  const nearSideRail = computeBridgePlacement({
    cueX: 0,
    cueZ: HW - BALL_R,
    dx: 0,
    dz: -1,
    el: 0.12,
    oa: 0,
    ob: 0,
  });

  const outSide = Math.max(Math.abs(nearSideRail.x) - HL, Math.abs(nearSideRail.z) - HW);
  assert.equal(nearSideRail.onRail, true);
  assert.equal(nearSideRail.usingRest, false);
  assert.equal(nearSideRail.posture, 'rail-frozen');
  assert.ok(nearSideRail.behindRailDist < 0.055);
  assert.ok(nearSideRail.surfaceY > 0 && nearSideRail.surfaceY <= RAIL_TOP_H);
  assert.ok(outSide <= TABLE_OUT - 0.025 + 1e-6, `bridge must not float past rail edge (out=${outSide})`);
  assert.ok(nearSideRail.distFromContact < 0.23 && nearSideRail.distFromContact >= 0.13);

  const nearEndRail = computeBridgePlacement({
    cueX: -HL + BALL_R,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.12,
    oa: 0,
    ob: 0,
  });
  const outEnd = Math.max(Math.abs(nearEndRail.x) - HL, Math.abs(nearEndRail.z) - HW);
  assert.equal(nearEndRail.onRail, true);
  assert.equal(nearEndRail.usingRest, false);
  assert.equal(nearEndRail.posture, 'rail-frozen');
  assert.ok(nearEndRail.behindRailDist < 0.055);
  assert.ok(nearEndRail.surfaceY > 0);
  assert.ok(outEnd <= TABLE_OUT - 0.025 + 1e-6, `bridge must stay on end rail (out=${outEnd})`);
});

test('computeBridgePlacement raises archHeight with cue elevation and clamps safely', () => {
  const flat = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: 0.03,
    oa: 0,
    ob: 0,
  });
  const elevated = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: 0.22,
    oa: 0,
    ob: 0,
  });
  const steep = computeBridgePlacement({
    cueX: 0,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.9,
    oa: 0,
    ob: 0,
  });

  assert.ok(elevated.archHeight > flat.archHeight);
  assert.equal(flat.raised, false);
  assert.equal(flat.posture, 'open');
  assert.equal(elevated.raised, true);
  assert.equal(elevated.usingRest, false);
  assert.equal(elevated.posture, 'elevated');
  assert.equal(steep.raised, true);
  assert.equal(steep.usingRest, true);
  assert.equal(steep.posture, 'rest-spider');
  assert.ok(steep.archHeight <= 0.105 + 1e-9);
});

test('computeBridgePlacement shifts around obstructing ball and raises when tightly surrounded', () => {
  const singleBlocker = makeEmptyLayout();
  singleBlocker.on[0] = true;
  singleBlocker.xz[0] = 0;
  singleBlocker.xz[1] = 0;
  singleBlocker.on[1] = true;
  singleBlocker.xz[2] = -0.256;
  singleBlocker.xz[3] = 0;

  const shifted = computeBridgePlacement({
    cueX: 0,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    xz: singleBlocker.xz,
    on: singleBlocker.on,
  });

  assert.notEqual(shifted.distFromContact, 0.23);
  const distToBlocker = Math.hypot(shifted.x - singleBlocker.xz[2], shifted.z - singleBlocker.xz[3]);
  assert.ok(distToBlocker >= 0.068 - 1e-6, `shifted bridge should clear blocker (dist=${distToBlocker})`);
  assert.equal(shifted.raised, false);
  assert.equal(shifted.usingRest, true);
  assert.equal(shifted.posture, 'rest');

  singleBlocker.on[1] = false;
  const ignoredInactive = computeBridgePlacement({
    cueX: 0,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    xz: singleBlocker.xz,
    on: singleBlocker.on,
  });
  assert.ok(Math.abs(ignoredInactive.distFromContact - 0.23) < 1e-6);

  const crowded = makeEmptyLayout();
  crowded.on[0] = true;
  const blockerXs = [-0.19, -0.25, -0.31, -0.37];
  blockerXs.forEach((bx, idx) => {
    const k = idx + 1;
    crowded.on[k] = true;
    crowded.xz[k * 2] = bx;
    crowded.xz[k * 2 + 1] = 0;
  });

  const tightRest = computeBridgePlacement({
    cueX: 0,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    xz: crowded.xz,
    on: crowded.on,
  });
  assert.equal(tightRest.raised, true);
  assert.equal(tightRest.usingRest, true);
  assert.equal(tightRest.posture, 'rest-spider');

  const tightHand = computeBridgePlacement({
    cueX: 0,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    xz: crowded.xz,
    on: crowded.on,
    restPreference: 'hand',
  });
  assert.equal(tightHand.raised, true);
  assert.equal(tightHand.usingRest, false);
  assert.equal(tightHand.posture, 'elevated');
});

test('computeBridgePlacement classifies all 7 postures across snooker12 and chinese8_9', () => {
  const cases = [
    {
      spec: TABLE_SPECS.snooker12,
      openCueX: -1.048,
      openCueZ: 0.14,
      centerCueX: 0,
      centerCueZ: 0,
    },
    {
      spec: TABLE_SPECS.chinese8_9,
      openCueX: -0.62,
      openCueZ: 0.12,
      centerCueX: 0.05,
      centerCueZ: 0,
    },
  ];

  for (const cfg of cases) {
    const { spec } = cfg;

    const openShot = computeBridgePlacement({
      cueX: cfg.openCueX,
      cueZ: cfg.openCueZ,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      spec,
    });
    assert.equal(openShot.posture, 'open');
    assert.equal(openShot.usingRest, false);
    assert.equal(openShot.onRail, false);
    assert.equal(openShot.railSide, 0);
    assert.equal(openShot.sideRailDist, Infinity);
    assert.ok(openShot.reachDist <= 0.54);

    const railFrozen = computeBridgePlacement({
      cueX: -spec.hl + spec.ballR + 0.004,
      cueZ: 0,
      dx: 1,
      dz: 0,
      el: 0.08,
      oa: 0,
      ob: 0,
      spec,
    });
    assert.equal(railFrozen.posture, 'rail-frozen');
    assert.equal(railFrozen.onRail, true);
    assert.equal(railFrozen.usingRest, false);
    assert.equal(railFrozen.railSide, 0);
    assert.equal(railFrozen.sideRailDist, Infinity);
    assert.ok(railFrozen.behindRailDist < 0.055);
    assert.ok(railFrozen.distFromContact <= 0.145 + 1e-6 && railFrozen.distFromContact >= 0.13);

    const railOver = computeBridgePlacement({
      cueX: -spec.hl + 0.14,
      cueZ: 0,
      dx: 1,
      dz: 0,
      el: 0.06,
      oa: 0,
      ob: 0,
      spec,
    });
    assert.equal(railOver.posture, 'rail-over');
    assert.equal(railOver.onRail, true);
    assert.equal(railOver.usingRest, false);
    assert.equal(railOver.railSide, 0);
    assert.equal(railOver.sideRailDist, Infinity);
    assert.ok(railOver.behindRailDist >= 0.055);

    const leftSide = computeBridgePlacement({
      cueX: 0,
      cueZ: -spec.hw + 0.05,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      spec,
    });
    assert.equal(leftSide.posture, 'rail-side');
    assert.equal(leftSide.railSide, -1);
    assert.ok(Math.abs(leftSide.sideRailDist - 0.05) < 1e-5);
    assert.equal(leftSide.onRail, false);
    assert.equal(leftSide.usingRest, false);

    const rightSide = computeBridgePlacement({
      cueX: 0,
      cueZ: spec.hw - 0.04,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      spec,
    });
    assert.equal(rightSide.posture, 'rail-side');
    assert.equal(rightSide.railSide, 1);
    assert.ok(Math.abs(rightSide.sideRailDist - 0.04) < 1e-5);
    assert.equal(rightSide.onRail, false);
    assert.equal(rightSide.usingRest, false);

    const rotatedRightSide = computeBridgePlacement({
      cueX: 0,
      cueZ: -spec.hw + 0.04,
      dx: -1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      spec,
    });
    assert.equal(rotatedRightSide.posture, 'rail-side');
    assert.equal(rotatedRightSide.railSide, 1);
    assert.ok(Math.abs(rotatedRightSide.sideRailDist - 0.04) < 1e-5);

    const behindBlocker = makeEmptyLayout();
    behindBlocker.on[0] = true;
    behindBlocker.xz[0] = cfg.openCueX;
    behindBlocker.xz[1] = cfg.openCueZ;
    behindBlocker.on[1] = true;
    behindBlocker.xz[2] = cfg.openCueX - 0.14;
    behindBlocker.xz[3] = cfg.openCueZ;

    const elevated = computeBridgePlacement({
      cueX: cfg.openCueX,
      cueZ: cfg.openCueZ,
      dx: 1,
      dz: 0,
      el: 0.22,
      oa: 0,
      ob: 0,
      xz: behindBlocker.xz,
      on: behindBlocker.on,
      spec,
    });
    assert.equal(elevated.posture, 'elevated');
    assert.equal(elevated.usingRest, false);
    assert.equal(elevated.raised, true);
    assert.equal(elevated.railSide, 0);
    assert.equal(elevated.sideRailDist, Infinity);

    const rest = computeBridgePlacement({
      cueX: cfg.centerCueX,
      cueZ: cfg.centerCueZ,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      spec,
    });
    assert.equal(rest.posture, 'rest');
    assert.equal(rest.usingRest, true);
    assert.ok(rest.reachDist > 0.54);
    assert.equal(rest.railSide, 0);
    assert.equal(rest.sideRailDist, Infinity);

    const centerBlocker = makeEmptyLayout();
    centerBlocker.on[0] = true;
    centerBlocker.xz[0] = cfg.centerCueX;
    centerBlocker.xz[1] = cfg.centerCueZ;
    centerBlocker.on[1] = true;
    centerBlocker.xz[2] = cfg.centerCueX - 0.14;
    centerBlocker.xz[3] = cfg.centerCueZ;

    const restSpider = computeBridgePlacement({
      cueX: cfg.centerCueX,
      cueZ: cfg.centerCueZ,
      dx: 1,
      dz: 0,
      el: 0.22,
      oa: 0,
      ob: 0,
      xz: centerBlocker.xz,
      on: centerBlocker.on,
      spec,
    });
    assert.equal(restSpider.posture, 'rest-spider');
    assert.equal(restSpider.usingRest, true);
    assert.equal(restSpider.raised, true);
    assert.equal(restSpider.railSide, 0);
    assert.equal(restSpider.sideRailDist, Infinity);
  }
});

test('computeBridgePlacement honors restPreference overrides and forearm corridor auto-rest', () => {
  const autoInD = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    restPreference: 'auto',
  });
  assert.equal(autoInD.usingRest, false);
  assert.equal(autoInD.posture, 'open');

  const forcedRestInD = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    restPreference: 'rest',
  });
  assert.equal(forcedRestInD.usingRest, true);
  assert.equal(forcedRestInD.posture, 'rest');

  const forcedSpiderInD = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: 0.22,
    oa: 0,
    ob: 0,
    restPreference: 'rest',
  });
  assert.equal(forcedSpiderInD.usingRest, true);
  assert.equal(forcedSpiderInD.posture, 'rest-spider');

  const forcedHandCenter = computeBridgePlacement({
    cueX: 0,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    restPreference: 'hand',
  });
  assert.equal(forcedHandCenter.usingRest, false);
  assert.equal(forcedHandCenter.posture, 'open');

  const forcedHandCenterC8 = computeBridgePlacement({
    cueX: 0.05,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    spec: TABLE_SPECS.chinese8_9,
    restPreference: 'hand',
  });
  assert.equal(forcedHandCenterC8.usingRest, false);
  assert.equal(forcedHandCenterC8.posture, 'open');

  const railWithAuto = computeBridgePlacement({
    cueX: -HL + BALL_R + 0.004,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.08,
    oa: 0,
    ob: 0,
    restPreference: 'auto',
  });
  assert.equal(railWithAuto.onRail, true);
  assert.equal(railWithAuto.usingRest, false);
  assert.equal(railWithAuto.posture, 'rail-frozen');

  const forearmLayout = makeEmptyLayout();
  forearmLayout.on[0] = true;
  forearmLayout.xz[0] = -1.048;
  forearmLayout.xz[1] = 0.14;
  forearmLayout.on[1] = true;
  forearmLayout.xz[2] = autoInD.x - 0.21;
  forearmLayout.xz[3] = autoInD.z - 0.145;

  const forearmAutoRest = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    xz: forearmLayout.xz,
    on: forearmLayout.on,
    restPreference: 'auto',
  });
  assert.ok(forearmAutoRest.reachDist > 0.36 && forearmAutoRest.reachDist <= 0.54);
  assert.equal(forearmAutoRest.usingRest, true);
  assert.equal(forearmAutoRest.posture, 'rest');

  const forearmHandOverride = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    xz: forearmLayout.xz,
    on: forearmLayout.on,
    restPreference: 'hand',
  });
  assert.equal(forearmHandOverride.usingRest, false);
  assert.equal(forearmHandOverride.posture, 'open');
});

test('computeBridgePlacement computes obstacle-aware armFloorY for rails, balls, and clear bed across snooker12 and chinese8_9', () => {
  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9]) {
    const clearBed = computeBridgePlacement({
      cueX: 0.25,
      cueZ: 0.20,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      spec,
      restPreference: 'hand',
    });
    assert.equal(clearBed.surfaceY, 0);
    assert.equal(clearBed.armFloorY, 0, `${spec.id} clear bed should have armFloorY === 0`);

    const nearLeftRail = computeBridgePlacement({
      cueX: 0.15,
      cueZ: -spec.hw + 0.16,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      spec,
      restPreference: 'hand',
    });
    assert.equal(nearLeftRail.surfaceY, 0);
    assert.ok(
      (nearLeftRail.armFloorY ?? 0) >= spec.railTopH - 1e-6,
      `${spec.id} side rail under arm should raise armFloorY to railTopH (${spec.railTopH}), got ${nearLeftRail.armFloorY}`,
    );

    const nearEndRail = computeBridgePlacement({
      cueX: -spec.hl + 0.50,
      cueZ: 0.10,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      spec,
      restPreference: 'hand',
    });
    assert.equal(nearEndRail.surfaceY, 0);
    assert.ok(
      (nearEndRail.armFloorY ?? 0) >= spec.railTopH - 1e-6,
      `${spec.id} end rail under arm should raise armFloorY to railTopH (${spec.railTopH}), got ${nearEndRail.armFloorY}`,
    );

    const ballLayout = makeEmptyLayout();
    ballLayout.on[0] = true;
    ballLayout.xz[0] = 0.25;
    ballLayout.xz[1] = 0.20;
    ballLayout.on[1] = true;
    ballLayout.xz[2] = clearBed.x - 0.28;
    ballLayout.xz[3] = clearBed.z - 0.20;

    const ballUnderArm = computeBridgePlacement({
      cueX: 0.25,
      cueZ: 0.20,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      xz: ballLayout.xz,
      on: ballLayout.on,
      spec,
      restPreference: 'hand',
    });
    assert.equal(ballUnderArm.surfaceY, 0);
    assert.ok(
      Math.abs((ballUnderArm.armFloorY ?? 0) - 2 * spec.ballR) < 1e-6,
      `${spec.id} ball under arm should set armFloorY = 2*ballR (${2 * spec.ballR}), got ${ballUnderArm.armFloorY}`,
    );

    const onRailShot = computeBridgePlacement({
      cueX: -spec.hl + spec.ballR + 0.004,
      cueZ: 0,
      dx: 1,
      dz: 0,
      el: 0.08,
      oa: 0,
      ob: 0,
      spec,
    });
    assert.equal(onRailShot.onRail, true);
    assert.ok(
      (onRailShot.armFloorY ?? 0) <= spec.railTopH - onRailShot.surfaceY + 1e-6,
      `${spec.id} on-rail armFloorY must be relative to surfaceY`,
    );
  }
});

test('computeBridgePlacement hysteresis eliminates posture chatter at rail-side, rail-frozen, elevated, and rest boundaries', () => {
  const spec = TABLE_SPECS.snooker12;

  const sideBandDist = 0.5 * (POSTURE_HYSTERESIS.leftSideRailEnter + POSTURE_HYSTERESIS.leftSideRailExit);
  const fromOpen = computeBridgePlacement({
    cueX: -0.9,
    cueZ: -spec.hw + sideBandDist,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'open', railSide: 0, usingRest: false },
  });
  const fromSide = computeBridgePlacement({
    cueX: -0.9,
    cueZ: -spec.hw + sideBandDist,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'rail-side', railSide: -1, usingRest: false },
  });
  const pastExit = computeBridgePlacement({
    cueX: -0.9,
    cueZ: -spec.hw + POSTURE_HYSTERESIS.leftSideRailExit + 0.01,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'rail-side', railSide: -1, usingRest: false },
  });
  assert.equal(fromOpen.posture, 'open');
  assert.equal(fromSide.posture, 'rail-side');
  assert.equal(fromSide.railSide, -1);
  assert.equal(pastExit.posture, 'open');

  const archBandEl = 0.092;
  const openAtElevBand = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: archBandEl,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'open', railSide: 0, usingRest: false },
  });
  const elevAtElevBand = computeBridgePlacement({
    cueX: -1.048,
    cueZ: 0.14,
    dx: 1,
    dz: 0,
    el: archBandEl,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'elevated', railSide: 0, usingRest: false },
  });
  assert.ok(
    openAtElevBand.archHeight > POSTURE_HYSTERESIS.raisedArchExit
      && openAtElevBand.archHeight < POSTURE_HYSTERESIS.raisedArchEnter,
    `test elevation must place archHeight inside hysteresis band, got ${openAtElevBand.archHeight}`,
  );
  assert.equal(openAtElevBand.posture, 'open');
  assert.equal(elevAtElevBand.posture, 'elevated');

  const frozenCueX = -spec.hl + spec.ballR + 0.060;
  const overAtFrozenBand = computeBridgePlacement({
    cueX: frozenCueX,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.08,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'rail-over', railSide: 0, usingRest: false },
  });
  const frozenAtFrozenBand = computeBridgePlacement({
    cueX: frozenCueX,
    cueZ: 0,
    dx: 1,
    dz: 0,
    el: 0.08,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'rail-frozen', railSide: 0, usingRest: false },
  });
  assert.equal(overAtFrozenBand.posture, 'rail-over');
  assert.equal(frozenAtFrozenBand.posture, 'rail-frozen');

  const restBandZ = -spec.hw + 0.525;
  const handAtRestBand = computeBridgePlacement({
    cueX: 0,
    cueZ: restBandZ,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'open', railSide: 0, usingRest: false },
  });
  const restAtRestBand = computeBridgePlacement({
    cueX: 0,
    cueZ: restBandZ,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    spec,
    previousPosture: { posture: 'rest', railSide: 0, usingRest: true },
  });
  assert.equal(handAtRestBand.usingRest, false);
  assert.equal(restAtRestBand.usingRest, true);
});

test('smoothTableSurfaceY and createBridgeLocalSurfaceFn vary continuously across cushion nose without cliffs', () => {
  const spec = TABLE_SPECS.snooker12;
  assert.equal(smoothTableSurfaceY(0, 0, spec), 0);
  assert.ok(Math.abs(smoothTableSurfaceY(0, spec.hw + spec.cushionW + 0.02, spec) - spec.railTopH) < 1e-6);

  const placement = computeBridgePlacement({
    cueX: -0.6,
    cueZ: -spec.hw + 0.05,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    spec,
  });
  const localSurf = createBridgeLocalSurfaceFn(placement, spec);
  assert.equal(localSurf(0, 0), 0);

  let prevY = localSurf(0, 0);
  let maxDeltaMm = 0;
  for (let lz = 0; lz >= -0.14; lz -= 0.001) {
    const y = localSurf(0, lz);
    const deltaMm = Math.abs(y - prevY) * 1000;
    if (deltaMm > maxDeltaMm) maxDeltaMm = deltaMm;
    prevY = y;
  }
  assert.ok(maxDeltaMm < 3.5, `local surface must ramp smoothly across cushion lip (< 3.5mm per 1mm step), got ${maxDeltaMm.toFixed(2)}mm`);
  assert.ok(localSurf(0, -0.13) > spec.noseH * 0.9, 'far outer finger over side cushion must see full cushion height');
});
