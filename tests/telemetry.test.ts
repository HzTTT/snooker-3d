import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BALL_R, BLACK, CUE, HL, HW, PINK, RED_FIRST, SPOTS, YELLOW,
} from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import { MAX_SHOT_SECONDS, Match, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { World } from '../shared/physics.ts';
import { applyShot, newFrame } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { getTableGeometry } from '../shared/table.ts';
import {
  SHOT_TAGS, SHOT_TAG_LABELS_ZH, classifyShotTelemetry, computeTpa, isTargetSnookered, observeShot,
} from '../shared/telemetry.ts';
import { getVariant } from '../shared/variants.ts';
import { outcome } from './helpers.ts';

function strokeFor(
  s: GameState,
  dx: number,
  dz: number,
  speed: number,
  cue: [number, number] | null = null,
  nominated = -1,
  oa = 0,
  ob = 0,
): ShotCmd {
  const spec = getVariant(s.variant).table;
  const xz = s.xz.slice();
  const on = s.on.slice();
  if (cue) {
    xz[0] = cue[0];
    xz[1] = cue[1];
    on[CUE] = true;
  }
  const el = minElevation(xz, on, dx, dz, oa, ob, spec);
  return { shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa, ob, speed }, nominated, cue };
}

function sparseSnooker(balls: readonly (readonly [number, number, number])[]): GameState {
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

function runPhysicsShot(state: GameState, cmd: ShotCmd, context?: { trailedNeedingSnookers?: boolean }) {
  const world = World.forVariant(state.variant);
  const pre = startShot(world, state, cmd);
  assert.ok(pre, 'startShot accepted');
  world.simulate(MAX_SHOT_SECONDS);
  const seen = observeShot(world, pre, cmd.nominated);
  const { state: post, calls } = applyShot(pre, seen.nominated, seen.outcome);
  const telemetry = classifyShotTelemetry(
    pre,
    cmd,
    seen.raw,
    seen.outcome,
    post,
    calls,
    world.geo,
    context,
  );
  return { pre, post, calls, seen, telemetry };
}

test('SHOT_TAG_LABELS_ZH provides Chinese titles and subtitles for every ShotTag', () => {
  for (const tag of SHOT_TAGS) {
    const label = SHOT_TAG_LABELS_ZH[tag];
    assert.ok(label, `label exists for ${tag}`);
    assert.ok(label.title.length > 0 && label.subtitle.length > 0);
  }
});

test('real physics: bank/double pot off cushion triggers bank_shot', () => {
  const redX = 0.20;
  const redZ = -0.45;
  const bounceZ = -(HW - BALL_R * 0.916);
  const mirrorZ = 2 * bounceZ - HW;
  const dx = -0.10 - redX;
  const dz = mirrorZ - redZ;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const cueX = redX - ux * 0.28;
  const cueZ = redZ - uz * 0.28;

  const s = sparseSnooker([
    [CUE, cueX, cueZ],
    [1, redX, redZ],
    [BLACK, SPOTS[BLACK - YELLOW][0], SPOTS[BLACK - YELLOW][1]],
  ]);
  const cmd = strokeFor(s, ux, uz, 3.4);
  const { telemetry, seen } = runPhysicsShot(s, cmd);

  assert.equal(telemetry.hadFoul, false);
  assert.equal(telemetry.legalPots, 1);
  assert.deepEqual(seen.raw.pottedCushionBeforePot, [1]);
  assert.equal(seen.raw.pottedPockets[1], 4);
  assert.ok(telemetry.tags.includes('bank_shot'), `expected bank_shot, got ${telemetry.tags}`);
  assert.ok(!telemetry.tags.includes('thin_cut'), 'bank shot should not falsely trigger thin_cut');
});

test('real physics: plant/combo pot triggers plant_combo', () => {
  const s = sparseSnooker([
    [CUE, 0, 0.30],
    [1, 0, 0.67],
    [2, 0, 0.76],
    [BLACK, SPOTS[BLACK - YELLOW][0], SPOTS[BLACK - YELLOW][1]],
  ]);
  const cmd = strokeFor(s, 0, 1, 2.0);
  const { telemetry, seen } = runPhysicsShot(s, cmd);

  assert.equal(telemetry.hadFoul, false);
  assert.ok(telemetry.legalPots >= 1);
  assert.equal(seen.outcome.firstHit, 1);
  assert.ok(seen.raw.pottedPlantBalls.includes(2), `expected ball 2 in plant list: ${seen.raw.pottedPlantBalls}`);
  assert.ok(telemetry.tags.includes('plant_combo'), `expected plant_combo, got ${telemetry.tags}`);
});

test('real physics: long pot triggers long_pot and missed long pot records longPotAttempt', () => {
  const sq = Math.SQRT1_2;
  const redX = HL - sq * 0.80;
  const redZ = HW - sq * 0.80;
  const cueX = HL - sq * 2.00;
  const cueZ = HW - sq * 2.00;

  const s = sparseSnooker([
    [CUE, cueX, cueZ],
    [1, redX, redZ],
    [BLACK, -0.5, -0.5],
  ]);
  const made = runPhysicsShot(s, strokeFor(s, 1, 1, 2.8, null, -1, 0, -0.25));
  assert.equal(made.telemetry.hadFoul, false);
  assert.equal(made.telemetry.legalPots, 1);
  assert.ok(made.telemetry.potDistanceM >= 1.9, `potDistanceM=${made.telemetry.potDistanceM}`);
  assert.equal(made.telemetry.longPotAttempt, true);
  assert.equal(made.telemetry.longPotMade, true);
  assert.ok(made.telemetry.tags.includes('long_pot'));
  assert.equal(made.telemetry.tpaMade, 1);
  assert.equal(made.telemetry.tpaErrors, 0);

  const missAngle = Math.PI / 4 + 0.032;
  const missed = runPhysicsShot(s, strokeFor(s, Math.cos(missAngle), Math.sin(missAngle), 2.8));
  assert.equal(missed.telemetry.legalPots, 0);
  assert.equal(missed.telemetry.longPotAttempt, true);
  assert.equal(missed.telemetry.longPotMade, false);
  assert.ok(!missed.telemetry.tags.includes('long_pot'));
  assert.equal(missed.telemetry.tpaErrors, 1);
});

test('real physics: thin cut pot >= 52 degrees triggers thin_cut', () => {
  const redX = 0;
  const redZ = 0.58;
  const ghostX = redX;
  const ghostZ = redZ - 2 * BALL_R;
  const cutRad = (60 * Math.PI) / 180;
  const dirX = Math.sin(cutRad);
  const dirZ = Math.cos(cutRad);
  const cueX = ghostX - dirX * 0.45;
  const cueZ = ghostZ - dirZ * 0.45;

  const s = sparseSnooker([
    [CUE, cueX, cueZ],
    [1, redX, redZ],
    [BLACK, -0.8, -0.5],
  ]);
  const { telemetry } = runPhysicsShot(s, strokeFor(s, dirX, dirZ, 2.7));

  assert.equal(telemetry.hadFoul, false);
  assert.equal(telemetry.legalPots, 1);
  assert.ok(telemetry.cutAngleDeg >= 55 && telemetry.cutAngleDeg <= 65, `cutAngleDeg=${telemetry.cutAngleDeg}`);
  assert.ok(telemetry.tags.includes('thin_cut'), `expected thin_cut, got ${telemetry.tags}`);
});

test('real physics: kick escape from snooker triggers snooker_escaped and kick_escape', () => {
  const s = sparseSnooker([
    [CUE, 0.20, 0.40],
    [YELLOW, 0.55, 0.40],
    [1, 0.90, 0.40],
  ]);
  assert.equal(isTargetSnookered(s), true);

  const cmd = strokeFor(s, 0.60 - 0.20, HW - 0.40, 2.2);
  const { telemetry, seen } = runPhysicsShot(s, cmd);

  assert.equal(seen.raw.wasSnookered, true);
  assert.ok(seen.raw.cueCushionsBeforeFirstHit >= 1);
  assert.equal(telemetry.hadFoul, false);
  assert.equal(seen.outcome.firstHit, 1);
  assert.ok(telemetry.tags.includes('snooker_escaped'));
  assert.ok(telemetry.tags.includes('kick_escape'));
});

test('real physics: laying a snooker triggers snooker_laid and safety_success in snooker and chase9', () => {
  const s = sparseSnooker([
    [CUE, -0.55, 0.10],
    [1, -0.20, 0.10],
    [YELLOW, 0.0, 0.0],
  ]);
  const cmd = strokeFor(s, 0.35, -0.048, 0.55);
  const { telemetry, post } = runPhysicsShot(s, cmd);

  assert.equal(telemetry.hadFoul, false);
  assert.equal(telemetry.legalPots, 0);
  assert.equal(post.turn, 1);
  assert.equal(isTargetSnookered(post), true, 'post state leaves opponent snookered behind yellow');
  assert.ok(telemetry.tags.includes('snooker_laid'), `expected snooker_laid, got ${telemetry.tags}`);
  assert.equal(telemetry.safetyAttempt, true);
  assert.equal(telemetry.safetySuccess, true);
  assert.ok(telemetry.tags.includes('safety_success'));
  assert.equal(telemetry.tpaErrors, 0);

  const pool = newFrame(1, 0, [0, 0], 1, { variant: 'chase9' });
  pool.on.fill(false);
  pool.inHand = false;
  pool.shotNo = 3;
  pool.on[CUE] = true;
  pool.on[1] = true;
  pool.on[9] = true;
  pool.xz[0] = -0.50;
  pool.xz[1] = 0.0;
  pool.xz[9 * 2] = 0.0;
  pool.xz[9 * 2 + 1] = 0.0;
  pool.xz[1 * 2] = 0.50;
  pool.xz[1 * 2 + 1] = 0.0;
  assert.equal(isTargetSnookered(pool), true, 'chase9 center-to-center obstructed by 9-ball is snookered');
  pool.xz[9 * 2 + 1] = 0.20;
  assert.equal(isTargetSnookered(pool), false, 'chase9 unobstructed 1-ball is not snookered');
});

test('real physics: power screw draw back triggers power_screw', () => {
  const s = sparseSnooker([
    [CUE, 0, 0.45],
    [1, 0, HW - 0.04],
    [BLACK, -0.8, -0.5],
  ]);
  const cmd = strokeFor(s, 0, 1, 2.6, null, -1, 0, -0.45);
  const { telemetry, seen } = runPhysicsShot(s, cmd);

  assert.equal(telemetry.hadFoul, false);
  assert.equal(telemetry.legalPots, 1);
  assert.equal(seen.raw.cueOnPost, true);
  assert.ok(
    seen.raw.cuePostZ - seen.raw.firstHitPreZ <= -0.22,
    `cue pulled back from ${seen.raw.firstHitPreZ} to ${seen.raw.cuePostZ}`,
  );
  assert.ok(telemetry.tags.includes('power_screw'), `expected power_screw, got ${telemetry.tags}`);
});

test('real physics: re-spotted black win triggers respot_black_win', () => {
  const [bx, bz] = SPOTS[BLACK - YELLOW];
  const p0x = HL;
  const p0z = HW;
  const dx = p0x - bx;
  const dz = p0z - bz;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;

  const s = sparseSnooker([
    [CUE, bx - ux * 0.40, bz - uz * 0.40],
    [BLACK, bx, bz],
  ]);
  s.phase = 'respot';
  s.nextColour = BLACK;
  s.scores = [54, 54];

  const { telemetry, post } = runPhysicsShot(s, strokeFor(s, ux, uz, 2.2));
  assert.equal(post.phase, 'over');
  assert.equal(post.winner, 0);
  assert.equal(telemetry.respotBlackWin, true);
  assert.ok(telemetry.tags.includes('respot_black_win'));
});

test('computeTpa handles zero denominator and accumulates made / errors accurately', () => {
  assert.equal(computeTpa(0, 0), 0);
  assert.equal(computeTpa(5, 0), 1);
  assert.equal(computeTpa(0, 4), 0);
  assert.equal(computeTpa(9, 1), 0.9);
  assert.equal(computeTpa(3, 1), 0.75);
});

test('chase goldenBreak, bigGold/break_and_run, smallGold and snooker milestones classify accurately', () => {
  const chaseGeo = getTableGeometry(getVariant('chase4').table);
  const emptyRaw = {
    miscued: false,
    cueCushionsBeforeFirstHit: 0,
    pottedPockets: { 4: 0 },
    pottedCushionBeforePot: [] as number[],
    pottedPlantBalls: [] as number[],
    cuePreX: -0.5,
    cuePreZ: 0,
    cuePostX: 0,
    cuePostZ: 0,
    cueOnPost: true,
    firstHitPreX: 0.4,
    firstHitPreZ: 0,
    wasSnookered: false,
  };
  const dummyCmd: ShotCmd = {
    shot: { dx: 1, dz: 0, ec: 1, es: 0, oa: 0, ob: 0, speed: 3.5 },
    nominated: -1,
    cue: null,
  };

  const cGoldenPre = newFrame(1, 0, [0, 0], 1, { variant: 'chase4', playerCount: 2 });
  cGoldenPre.inHand = false;
  cGoldenPre.on[CUE] = true;
  const oGold = outcome(cGoldenPre, { firstHit: 1, potted: [4], cushionAfterFirstHit: true, breakRailCount: 2 });
  const rGold = applyShot(cGoldenPre, -1, oGold);
  const tGold = classifyShotTelemetry(cGoldenPre, dummyCmd, emptyRaw, oGold, rGold.state, rGold.calls, chaseGeo);
  assert.equal(tGold.goldenBreak, true);
  assert.ok(tGold.tags.includes('golden_break'));

  const cBigPre = newFrame(1, 0, [0, 0], 1, { variant: 'chase4', playerCount: 2 });
  cBigPre.inHand = false;
  cBigPre.on[CUE] = true;
  cBigPre.shotNo = 3;
  cBigPre.on[1] = false;
  cBigPre.on[2] = false;
  cBigPre.on[3] = false;
  cBigPre.breakPts = 3;
  const oBig = outcome(cBigPre, { firstHit: 4, potted: [4], cushionAfterFirstHit: true });
  const rBig = applyShot(cBigPre, -1, oBig);
  const tBig = classifyShotTelemetry(cBigPre, dummyCmd, emptyRaw, oBig, rBig.state, rBig.calls, chaseGeo);
  assert.equal(tBig.bigGold, true);
  assert.ok(tBig.tags.includes('big_gold'));
  assert.ok(tBig.tags.includes('break_and_run'));

  const cSmallPre = newFrame(1, 0, [0, 0], 1, { variant: 'chase4', playerCount: 2 });
  cSmallPre.inHand = false;
  cSmallPre.on[CUE] = true;
  cSmallPre.shotNo = 4;
  cSmallPre.turn = 1;
  cSmallPre.breaker = 0;
  cSmallPre.turnChanges = 1;
  cSmallPre.on[1] = false;
  cSmallPre.on[2] = false;
  cSmallPre.on[3] = false;
  cSmallPre.breakPts = 3;
  const oSmall = outcome(cSmallPre, { firstHit: 4, potted: [4], cushionAfterFirstHit: true });
  const rSmall = applyShot(cSmallPre, -1, oSmall);
  const tSmall = classifyShotTelemetry(cSmallPre, dummyCmd, emptyRaw, oSmall, rSmall.state, rSmall.calls, chaseGeo);
  assert.equal(tSmall.smallGold, true);
  assert.ok(tSmall.tags.includes('small_gold'));

  const snookerGeo = getTableGeometry(getVariant('snooker').table);
  const maxPre = sparseSnooker([[CUE, 0, 0], [BLACK, 1.46, 0]]);
  maxPre.phase = 'colours';
  maxPre.nextColour = BLACK;
  maxPre.breakPts = 140;
  maxPre.scores = [140, 0];
  const oMax = outcome(maxPre, { firstHit: BLACK, potted: [BLACK] });
  const rMax = applyShot(maxPre, BLACK, oMax);
  const tMax = classifyShotTelemetry(
    maxPre,
    dummyCmd,
    { ...emptyRaw, pottedPockets: { [BLACK]: 0 } },
    oMax,
    rMax.state,
    rMax.calls,
    snookerGeo,
  );
  assert.equal(tMax.snookerBreak, 147);
  assert.equal(tMax.totalClearance, true);
  assert.ok(tMax.tags.includes('maximum_147'));
  assert.ok(tMax.tags.includes('total_clearance'));
  assert.ok(!tMax.tags.includes('century_break'), 'century_break only fires when crossing 100');

  const centPre = sparseSnooker([[CUE, 0, 0], [BLACK, 1.46, 0]]);
  centPre.phase = 'reds';
  centPre.onColour = true;
  centPre.on[RED_FIRST] = true;
  centPre.breakPts = 96;
  centPre.scores = [96, 0];
  const oCent = outcome(centPre, { firstHit: BLACK, potted: [BLACK] });
  const rCent = applyShot(centPre, BLACK, oCent);
  const tCent = classifyShotTelemetry(
    centPre,
    dummyCmd,
    { ...emptyRaw, pottedPockets: { [BLACK]: 0 } },
    oCent,
    rCent.state,
    rCent.calls,
    snookerGeo,
  );
  assert.ok(tCent.tags.includes('century_break'));
});

test('Match tracks trailedNeedingSnookers across shots and tags comeback_snookers on frame win', () => {
  const m = new Match(1, 13, { variant: 'snooker' });
  const [bx, bz] = SPOTS[BLACK - YELLOW];
  const dx = HL - bx;
  const dz = HW - bz;
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;

  const s = sparseSnooker([
    [CUE, -0.4, 0.0],
    [PINK, 0, HW - 0.05],
    [BLACK, bx, bz],
  ]);
  s.phase = 'colours';
  s.nextColour = PINK;
  s.turn = 1;
  s.scores = [10, 26];
  m.state = s;

  const foul = m.shoot(1, strokeFor(s, -1, 0, 1.0));
  assert.ok(foul);
  assert.equal(foul.state.phase, 'colours');
  assert.deepEqual(foul.state.scores, [16, 26]);
  assert.equal(foul.state.turn, 0);

  const onPink = m.state;
  onPink.xz[0] = 0;
  onPink.xz[1] = 0.55;
  onPink.on[CUE] = true;
  onPink.inHand = false;
  const potPink = m.shoot(0, strokeFor(onPink, 0, 1, 1.6, null, PINK, 0, -0.2));
  assert.ok(potPink);
  assert.equal(potPink.state.phase, 'colours');
  assert.equal(potPink.state.nextColour, BLACK);
  assert.deepEqual(potPink.state.scores, [22, 26]);

  const onBlack = m.state;
  onBlack.xz[0] = bx - ux * 0.35;
  onBlack.xz[1] = bz - uz * 0.35;
  onBlack.on[CUE] = true;
  onBlack.inHand = false;
  const win = m.shoot(0, strokeFor(onBlack, ux, uz, 2.2, null, BLACK, 0, -0.2));
  assert.ok(win);
  assert.equal(win.state.phase, 'over');
  assert.equal(win.state.winner, 0);
  assert.deepEqual(win.state.scores, [29, 26]);
  assert.ok(
    win.telemetry.tags.includes('comeback_snookers'),
    `expected comeback_snookers, got ${win.telemetry.tags}`,
  );
});

test('real physics: free ball pot triggers free_ball_pot', () => {
  const s = sparseSnooker([
    [CUE, 0, 0.50],
    [YELLOW, 0, HW - 0.05],
    [1, -0.9, -0.5],
  ]);
  s.freeBall = true;
  const { telemetry } = runPhysicsShot(s, strokeFor(s, 0, 1, 1.8, null, YELLOW, 0, -0.25));
  assert.equal(telemetry.hadFoul, false);
  assert.equal(telemetry.legalPots, 1);
  assert.ok(telemetry.tags.includes('free_ball_pot'), `expected free_ball_pot, got ${telemetry.tags}`);
});

test('chinese8 goldenBreak, bigGold/break_and_run, and smallGold classify accurately', () => {
  const geo = getTableGeometry(getVariant('chinese8').table);
  const baseRaw = {
    miscued: false,
    cueCushionsBeforeFirstHit: 0,
    pottedPockets: { 8: 0 },
    pottedCushionBeforePot: [] as number[],
    pottedPlantBalls: [] as number[],
    cuePreX: -0.5,
    cuePreZ: 0,
    cuePostX: 0,
    cuePostZ: 0,
    cueOnPost: true,
    firstHitPreX: 0.4,
    firstHitPreZ: 0,
    wasSnookered: false,
  };
  const cmd: ShotCmd = {
    shot: { dx: 1, dz: 0, ec: 1, es: 0, oa: 0, ob: 0, speed: 3.5 },
    nominated: -1,
    cue: null,
  };

  const gPre = newFrame(1, 0, [0, 0], 1, { variant: 'chinese8' });
  gPre.inHand = false;
  gPre.on[CUE] = true;
  const gOut = outcome(gPre, { firstHit: 1, potted: [8], cushionAfterFirstHit: true, breakRailCount: 4 });
  const gRes = applyShot(gPre, -1, gOut);
  const gTel = classifyShotTelemetry(gPre, cmd, baseRaw, gOut, gRes.state, gRes.calls, geo);
  assert.equal(gTel.goldenBreak, true);
  assert.ok(gTel.tags.includes('golden_break'));

  const bPre = newFrame(1, 0, [0, 0], 1, { variant: 'chinese8' });
  bPre.inHand = false;
  bPre.on[CUE] = true;
  bPre.shotNo = 7;
  bPre.breaker = 0;
  bPre.turn = 0;
  bPre.turnChanges = 0;
  bPre.suits = ['solids', 'stripes'];
  for (let b = 1; b <= 7; b++) bPre.on[b] = false;
  bPre.breakPts = 7;
  const bOut = outcome(bPre, { firstHit: 8, potted: [8], cushionAfterFirstHit: true });
  const bRes = applyShot(bPre, -1, bOut);
  const bTel = classifyShotTelemetry(bPre, cmd, baseRaw, bOut, bRes.state, bRes.calls, geo);
  assert.equal(bTel.bigGold, true);
  assert.ok(bTel.tags.includes('big_gold'));
  assert.ok(bTel.tags.includes('break_and_run'));

  const sPre = newFrame(1, 0, [0, 0], 1, { variant: 'chinese8' });
  sPre.inHand = false;
  sPre.on[CUE] = true;
  sPre.shotNo = 8;
  sPre.breaker = 0;
  sPre.turn = 1;
  sPre.turnChanges = 1;
  sPre.suits = ['stripes', 'solids'];
  for (let b = 1; b <= 7; b++) sPre.on[b] = false;
  sPre.breakPts = 7;
  const sOut = outcome(sPre, { firstHit: 8, potted: [8], cushionAfterFirstHit: true });
  const sRes = applyShot(sPre, -1, sOut);
  const sTel = classifyShotTelemetry(sPre, cmd, baseRaw, sOut, sRes.state, sRes.calls, geo);
  assert.equal(sTel.smallGold, true);
  assert.ok(sTel.tags.includes('small_gold'));
});
