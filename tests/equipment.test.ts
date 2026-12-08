import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CHALK_INITIAL, chalkToMuTip } from '../shared/chalk.ts';
import { CUE, PHYS } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import {
  BREAK_CUE_DEFS,
  BREAK_CUE_IDS,
  CHALK_BRAND_DEFS,
  CHALK_BRAND_IDS,
  CLOTH_STYLE_DEFS,
  CLOTH_STYLE_IDS,
  CUE_TIP_DEFS,
  CUE_TIP_IDS,
  DEFAULT_CUE_BAG,
  FIXED_CUE_PHYSICS,
  FULL_CUE_MAINTENANCE,
  IDENTITY_MAINTENANCE_FACTORS,
  REST_STYLE_DEFS,
  REST_STYLE_IDS,
  SETUP_MODES,
  TABLE_TIERS,
  TABLE_TIER_DEFS,
  applyInFrameChalkToPhysics,
  applyMaintenanceToPhysics,
  composeEffectiveMuTip,
  computeMaintenanceFactors,
  computeTableTdf,
  getBreakCue,
  getChalkBrand,
  getClothStyle,
  getCueTip,
  getRestStyle,
  getSetupMode,
  getTableTier,
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
  isSetupMode,
  isTableTierId,
  resolveShotPhysics,
  resolveTableSpec,
} from '../shared/equipment.ts';
import type { CueBagSpec } from '../shared/equipment.ts';
import { MAX_SHOT_STEPS, Match, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { EV_MISCUE, ST_MOVE, World } from '../shared/physics.ts';
import type { Shot } from '../shared/physics.ts';
import { defaultCuePlacement } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { getTableGeometry } from '../shared/table.ts';
import { GAME_VARIANTS, VARIANTS, getVariant } from '../shared/variants.ts';

const level = (dx: number, dz: number, speed: number, oa = 0, ob = 0): Shot => ({
  dx,
  dz,
  ec: 1,
  es: 0,
  oa,
  ob,
  speed,
});

function strokeFor(
  s: GameState,
  dx: number,
  dz: number,
  speed: number,
  cue: [number, number] | null = null,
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
  return { shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa, ob, speed }, nominated: -1, cue };
}

test('equipment registries, type guards, and getters cover all ids cleanly', () => {
  for (const id of TABLE_TIERS) {
    assert.ok(isTableTierId(id));
    assert.equal(getTableTier(id), TABLE_TIER_DEFS[id]);
    assert.ok(TABLE_TIER_DEFS[id].label.length > 0);
  }
  assert.ok(!isTableTierId('masters'));

  for (const id of SETUP_MODES) {
    assert.ok(isSetupMode(id));
    assert.equal(getSetupMode(id).id, id);
  }
  assert.ok(!isSetupMode('ranked'));

  for (const id of BREAK_CUE_IDS) {
    assert.ok(isBreakCueId(id));
    assert.equal(getBreakCue(id), BREAK_CUE_DEFS[id]);
    assert.ok(BREAK_CUE_DEFS[id].label.length > 0);
  }
  assert.ok(!isBreakCueId('unknown'));

  for (const id of CUE_TIP_IDS) {
    assert.ok(isCueTipId(id));
    assert.equal(getCueTip(id), CUE_TIP_DEFS[id]);
  }
  assert.ok(!isCueTipId('ultra'));

  for (const id of CHALK_BRAND_IDS) {
    assert.ok(isChalkBrandId(id));
    assert.equal(getChalkBrand(id), CHALK_BRAND_DEFS[id]);
  }
  assert.ok(!isChalkBrandId('red'));

  for (const id of REST_STYLE_IDS) {
    assert.ok(isRestStyleId(id));
    assert.equal(getRestStyle(id), REST_STYLE_DEFS[id]);
  }
  assert.ok(!isRestStyleId('plastic'));

  for (const id of CLOTH_STYLE_IDS) {
    assert.ok(isClothStyleId(id));
    assert.equal(getClothStyle(id), CLOTH_STYLE_DEFS[id]);
  }
  assert.ok(!isClothStyleId('purple'));
});

test('resolveTableSpec caches singletons, tightens pockets club > tour > pro, and speeds up cloth roll', () => {
  for (const variant of GAME_VARIANTS) {
    const club = resolveTableSpec(variant, 'club');
    const tour = resolveTableSpec(variant, 'tour');
    const pro = resolveTableSpec(variant, 'pro');

    assert.equal(club, VARIANTS[variant].table, `${variant} club returns base spec directly`);
    assert.equal(club.muRoll, undefined);
    assert.equal(resolveTableSpec(variant, 'tour'), tour, `${variant} tour cached singleton`);
    assert.equal(resolveTableSpec(variant, 'pro'), pro, `${variant} pro cached singleton`);
    assert.equal(getTableGeometry(tour), getTableGeometry(resolveTableSpec(variant, 'tour')));
    assert.equal(getTableGeometry(pro), getTableGeometry(resolveTableSpec(variant, 'pro')));

    assert.ok(club.corner.throat > tour.corner.throat && tour.corner.throat > pro.corner.throat);
    assert.ok(club.middle.throat > tour.middle.throat && tour.middle.throat > pro.middle.throat);
    assert.ok(club.corner.jawR > tour.corner.jawR && tour.corner.jawR > pro.corner.jawR);
    assert.ok(club.middle.jawR > tour.middle.jawR && tour.middle.jawR > pro.middle.jawR);
    assert.equal(tour.muRoll, 0.0091);
    assert.equal(pro.muRoll, 0.0082);
  }

  const wClub = World.forVariant('snooker', 'club');
  const wPro = World.forVariant('snooker', 'pro');
  const xz = new Array<number>(wClub.numBalls * 2).fill(0);
  const on = new Array<boolean>(wClub.numBalls).fill(false);
  xz[0] = -1.2;
  on[CUE] = true;
  for (const w of [wClub, wPro]) {
    w.setLayout(xz, on);
    w.vel[0] = 0.5;
    w.ang[2] = -0.5 / w.ballR;
    w.state[CUE] = ST_MOVE;
    w.simulate(20);
  }
  assert.ok(
    wPro.pos[0] > wClub.pos[0] + 0.15,
    `faster pro cloth rolls further: pro=${wPro.pos[0]} vs club=${wClub.pos[0]}`,
  );
});

test('computeTableTdf strictly orders club < tour < pro and stays in realistic 0.85..1.35 range', () => {
  for (const variant of GAME_VARIANTS) {
    const tClub = computeTableTdf(resolveTableSpec(variant, 'club'));
    const tTour = computeTableTdf(resolveTableSpec(variant, 'tour'));
    const tPro = computeTableTdf(resolveTableSpec(variant, 'pro'));

    assert.ok(tClub < tTour && tTour < tPro, `${variant}: ${tClub} < ${tTour} < ${tPro}`);
    assert.ok(tClub >= 0.85 && tPro <= 1.35, `${variant} TDF range [${tClub}, ${tPro}]`);
  }
  assert.ok(
    computeTableTdf(resolveTableSpec('snooker', 'club')) > computeTableTdf(resolveTableSpec('chinese8', 'club')),
    '12ft snooker has higher TDF than 9ft pool at same tier',
  );
});

test('FIXED_CUE_PHYSICS is invariant in fixed mode and bit-for-bit identical to omitted physics', () => {
  const exoticBag: CueBagSpec = {
    cueStyle: 'carbon',
    breakCue: 'phenolic_pro',
    tipId: 'kamui_pro',
    chalkId: 'taom_pro',
  };
  assert.equal(resolveShotPhysics('fixed', exoticBag, false), FIXED_CUE_PHYSICS);
  assert.equal(resolveShotPhysics('fixed', exoticBag, true), FIXED_CUE_PHYSICS);

  const defaultOpen = resolveShotPhysics('open', DEFAULT_CUE_BAG, false);
  assert.deepEqual(defaultOpen, FIXED_CUE_PHYSICS);

  const wDefault = World.forVariant('snooker');
  const wFixed = World.forVariant('snooker');
  const xz = new Array<number>(wDefault.numBalls * 2).fill(0);
  const on = new Array<boolean>(wDefault.numBalls).fill(false);
  xz[0] = -0.4;
  xz[2] = 0.3;
  on[CUE] = true;
  on[1] = true;
  wDefault.setLayout(xz, on);
  wFixed.setLayout(xz, on);

  const shot = level(1, 0.02, 3.2, 0.35, -0.2);
  assert.ok(wDefault.strike(shot));
  assert.ok(wFixed.strike(shot, FIXED_CUE_PHYSICS));
  assert.deepEqual(Array.from(wDefault.vel), Array.from(wFixed.vel));
  assert.deepEqual(Array.from(wDefault.ang), Array.from(wFixed.ang));

  wDefault.simulate(25);
  wFixed.simulate(25);
  assert.equal(wDefault.hash(), wFixed.hash());
});

test('open mode carbon shaft produces measurably less squirt deflection than rosewood via World.strike', () => {
  const carbonPhysics = resolveShotPhysics('open', { ...DEFAULT_CUE_BAG, cueStyle: 'carbon' }, false);
  const rosewoodPhysics = resolveShotPhysics('open', { ...DEFAULT_CUE_BAG, cueStyle: 'rosewood' }, false);
  assert.ok(carbonPhysics.cueEndMass < rosewoodPhysics.cueEndMass);

  const measureSquirtAngle = (physics: typeof carbonPhysics): number => {
    const w = World.forVariant('snooker');
    const xz = new Array<number>(w.numBalls * 2).fill(0);
    const on = new Array<boolean>(w.numBalls).fill(false);
    on[CUE] = true;
    w.setLayout(xz, on);
    assert.ok(w.strike(level(1, 0, 3.5, 0.45, 0), physics));
    assert.ok(!w.events.some((e) => e.kind === EV_MISCUE), 'clean spin hit without miscue');
    return Math.abs(Math.atan2(w.vel[2], w.vel[0]));
  };

  const squirtCarbon = measureSquirtAngle(carbonPhysics);
  const squirtRosewood = measureSquirtAngle(rosewoodPhysics);
  assert.ok(squirtCarbon > 0 && squirtRosewood > 0);
  assert.ok(
    squirtCarbon < squirtRosewood * 0.82,
    `carbon squirt (${squirtCarbon.toFixed(5)} rad) should be much less than rosewood (${squirtRosewood.toFixed(5)} rad)`,
  );
});

test('open mode phenolic break cue produces higher break ball speed and tip/chalk sidegrades clamp cleanly', () => {
  const fixedBreak = resolveShotPhysics('fixed', DEFAULT_CUE_BAG, true);
  const phenolicBreak = resolveShotPhysics('open', { ...DEFAULT_CUE_BAG, breakCue: 'phenolic_pro' }, true);
  assert.ok(phenolicBreak.eTip > fixedBreak.eTip);
  assert.ok(phenolicBreak.muTip < fixedBreak.muTip);
  assert.ok(phenolicBreak.maxCueSpeedScale > 1);

  const strikeSpeed = (speed: number, physics: typeof fixedBreak): number => {
    const w = World.forVariant('chinese8');
    const xz = new Array<number>(w.numBalls * 2).fill(0);
    const on = new Array<boolean>(w.numBalls).fill(false);
    xz[0] = -0.65;
    on[CUE] = true;
    w.setLayout(xz, on);
    assert.ok(w.strike(level(1, 0, speed), physics));
    return Math.hypot(w.vel[0], w.vel[1], w.vel[2]);
  };

  const sameStrokeFixed = strikeSpeed(6.5, fixedBreak);
  const sameStrokePhenolic = strikeSpeed(6.5, phenolicBreak);
  assert.ok(
    sameStrokePhenolic > sameStrokeFixed * 1.05,
    `phenolic break faster at same stroke speed: ${sameStrokePhenolic} vs ${sameStrokeFixed}`,
  );

  const maxStrokeFixed = strikeSpeed(8.0, fixedBreak);
  const maxStrokePhenolic = strikeSpeed(8.0, phenolicBreak);
  assert.ok(
    maxStrokePhenolic > maxStrokeFixed * 1.12,
    `phenolic break faster at max scaled speed: ${maxStrokePhenolic} vs ${maxStrokeFixed}`,
  );

  const softTaom = resolveShotPhysics(
    'open',
    { cueStyle: 'carbon', breakCue: 'house_break', tipId: 'soft_spin', chalkId: 'taom_pro' },
    false,
  );
  const hardClub = resolveShotPhysics(
    'open',
    { cueStyle: 'rosewood', breakCue: 'phenolic_pro', tipId: 'hard_control', chalkId: 'club_blue' },
    true,
  );
  assert.ok(softTaom.muTip > hardClub.muTip);
  assert.ok(softTaom.muTip <= 0.82 && softTaom.muTip >= 0.45);
  assert.ok(hardClub.eTip <= 0.88 && hardClub.eTip >= 0.65);
  assert.ok(hardClub.cueMass >= 0.42 && hardClub.cueMass <= 0.65);
  assert.ok(softTaom.cueEndMass >= 0.0025 && softTaom.cueEndMass <= 0.008);
});

test('Match replays deterministically with tableTier, open CueBag, scaled break speed, and handicap options', () => {
  const bag0: CueBagSpec = {
    cueStyle: 'carbon',
    breakCue: 'phenolic_pro',
    tipId: 'kamui_pro',
    chalkId: 'taom_pro',
  };
  const bag1: CueBagSpec = {
    cueStyle: 'rosewood',
    breakCue: 'ash_power',
    tipId: 'soft_spin',
    chalkId: 'master_green',
  };

  const m = new Match(5, 101, {
    variant: 'chinese8',
    tableTier: 'pro',
    setupMode: 'open',
    seatBags: [bag0, bag1],
    raceTargets: [3, 2],
  });
  const cur = m.state;
  const breakerSeat = cur.turn;
  const physics = m.resolvePhysicsFor(breakerSeat, true);
  assert.ok(physics.maxCueSpeedScale > 1);

  const cue = defaultCuePlacement(cur);
  const footX = m.spec.table.hl / 2;
  const fastSpeed = m.spec.table.maxCueSpeed * 1.02;
  const cmd = strokeFor(cur, footX - cue[0], -cue[1], fastSpeed, cue);

  const fixedWorld = World.forVariant('chinese8', 'pro');
  assert.equal(startShot(fixedWorld, cur, cmd, FIXED_CUE_PHYSICS), null, 'fixed mode rejects > maxCueSpeed');

  const res = m.shoot(breakerSeat, cmd);
  assert.ok(res, 'open break cue accepts scaled break speed');

  const replayWorld = World.forVariant('chinese8', 'pro');
  const wireState: GameState = JSON.parse(JSON.stringify(cur));
  const wireCmd: ShotCmd = JSON.parse(JSON.stringify(cmd));
  assert.ok(startShot(replayWorld, wireState, wireCmd, physics));
  let steps = 0;
  while (replayWorld.moving && steps < MAX_SHOT_STEPS) {
    replayWorld.step();
    steps++;
  }
  assert.equal(replayWorld.hash(), res.hash, 'deterministic replay matches under pro tier + open cue bag');
  assert.equal(steps * PHYS.dt, res.duration);

  const hMatch = new Match(5, 55, {
    variant: 'snooker',
    startingScores: [21, 0],
    raceTargets: [3, 2],
  });
  assert.deepEqual(hMatch.state.scores, [21, 0], 'startingScores handicap applied on frame 1');
  hMatch.concede(0);
  assert.deepEqual(hMatch.state.frames, [0, 1]);
  assert.equal(hMatch.winner, -1);
  const frame2 = hMatch.next();
  assert.ok(frame2);
  assert.deepEqual(frame2.scores, [21, 0], 'startingScores handicap persists on frame 2');
  hMatch.concede(0);
  assert.deepEqual(hMatch.state.frames, [0, 2]);
  assert.equal(hMatch.winner, 1, 'raceTargets lets seat 1 win at 2 frames');
});

test('chalkCondition and tipHealth measurably affect miscue tolerance, ball speed, squirt deflection, and compose with in-frame chalk ratio', () => {
  // Identity at 100/100 or omitted maintenance
  assert.equal(computeMaintenanceFactors(undefined), IDENTITY_MAINTENANCE_FACTORS);
  assert.equal(computeMaintenanceFactors(FULL_CUE_MAINTENANCE), IDENTITY_MAINTENANCE_FACTORS);
  assert.equal(applyMaintenanceToPhysics(FIXED_CUE_PHYSICS, FULL_CUE_MAINTENANCE), FIXED_CUE_PHYSICS);
  assert.equal(resolveShotPhysics('fixed', DEFAULT_CUE_BAG, false, FULL_CUE_MAINTENANCE), FIXED_CUE_PHYSICS);

  // Degraded chalkCondition lowers muTip and triggers miscue at heavy English where fresh chalk holds cleanly
  const freshPhys = resolveShotPhysics('fixed', DEFAULT_CUE_BAG, false, { chalkCondition: 100, tipHealth: 100 });
  const dryChalkPhys = resolveShotPhysics('fixed', DEFAULT_CUE_BAG, false, { chalkCondition: 0, tipHealth: 100 });
  assert.ok(dryChalkPhys.muTip < freshPhys.muTip * 0.8);

  const strikeWith = (shot: Shot, physics: typeof freshPhys) => {
    const w = World.forVariant('snooker');
    const xz = new Array<number>(w.numBalls * 2).fill(0);
    const on = new Array<boolean>(w.numBalls).fill(false);
    on[CUE] = true;
    w.setLayout(xz, on);
    assert.ok(w.strike(shot, physics));
    return {
      miscued: w.events.some((e) => e.kind === EV_MISCUE),
      speed: Math.hypot(w.vel[0], w.vel[1], w.vel[2]),
      squirtRad: Math.abs(Math.atan2(w.vel[2], w.vel[0])),
    };
  };

  const heavyEnglish = level(1, 0, 3.2, 0.56, 0);
  assert.equal(strikeWith(heavyEnglish, freshPhys).miscued, false, 'fresh chalk grips 0.56 side English cleanly');
  assert.equal(strikeWith(heavyEnglish, dryChalkPhys).miscued, true, 'depleted chalk miscues at 0.56 side English');

  // Degraded tipHealth lowers muTip & eTip (ball speed) and raises cueEndMass (more squirt deflection)
  const wornTipPhys = resolveShotPhysics('open', { ...DEFAULT_CUE_BAG, cueStyle: 'carbon' }, false, {
    chalkCondition: 100,
    tipHealth: 0,
  });
  const freshCarbonPhys = resolveShotPhysics('open', { ...DEFAULT_CUE_BAG, cueStyle: 'carbon' }, false, {
    chalkCondition: 100,
    tipHealth: 100,
  });
  assert.ok(wornTipPhys.muTip < freshCarbonPhys.muTip);
  assert.ok(wornTipPhys.eTip < freshCarbonPhys.eTip);
  assert.ok(wornTipPhys.cueEndMass > freshCarbonPhys.cueEndMass);

  const centerHitFresh = strikeWith(level(1, 0, 3.5, 0, 0), freshCarbonPhys);
  const centerHitWorn = strikeWith(level(1, 0, 3.5, 0, 0), wornTipPhys);
  assert.ok(centerHitWorn.speed < centerHitFresh.speed * 0.97, 'worn tip transfers less speed');

  const spinHitFresh = strikeWith(level(1, 0, 3.2, 0.4, 0), freshCarbonPhys);
  const spinHitWorn = strikeWith(level(1, 0, 3.2, 0.4, 0), wornTipPhys);
  assert.equal(spinHitFresh.miscued, false);
  assert.equal(spinHitWorn.miscued, false);
  assert.ok(
    spinHitWorn.squirtRad > spinHitFresh.squirtRad * 1.1,
    `worn tip increases squirt (${spinHitWorn.squirtRad.toFixed(5)} vs ${spinHitFresh.squirtRad.toFixed(5)})`,
  );

  // Composes cleanly with per-frame dynamic chalk ratio (Stage 2 shared/chalk.ts integration hook)
  const muFresh = composeEffectiveMuTip(PHYS.muTip, { chalkCondition: 80, tipHealth: 90 }, 1);
  const muInFrameWorn = composeEffectiveMuTip(PHYS.muTip, { chalkCondition: 80, tipHealth: 90 }, 0.65);
  assert.ok(muInFrameWorn < muFresh && muInFrameWorn >= 0.24);

  // Match honors seatMaintenance deterministically and replays bit-for-bit
  const mFresh = new Match(3, 88, {
    variant: 'snooker',
    setupMode: 'fixed',
    seatMaintenance: [
      { chalkCondition: 100, tipHealth: 100 },
      { chalkCondition: 100, tipHealth: 100 },
    ],
  });
  const mWorn = new Match(3, 88, {
    variant: 'snooker',
    setupMode: 'fixed',
    seatMaintenance: [
      { chalkCondition: 0, tipHealth: 0 },
      { chalkCondition: 0, tipHealth: 0 },
    ],
  });
  const turn = mFresh.state.turn;
  const cue = defaultCuePlacement(mFresh.state);
  const cmd = strokeFor(mFresh.state, 1, -0.05, 3.0, cue, 0.52, 0);
  const resFresh = mFresh.shoot(turn, cmd);
  const resWorn = mWorn.shoot(turn, cmd);
  assert.ok(resFresh && resWorn);
  assert.equal(resFresh.telemetry.miscued, false);
  assert.equal(resWorn.telemetry.miscued, true);
  assert.notEqual(resFresh.hash, resWorn.hash);
});

test('applyInFrameChalkToPhysics composes shared/chalk.ts wear with Open Setup CueBag and career maintenance bit-deterministically', () => {
  // Exact 0-ULP parity with chalkToMuTip for default fixed physics
  for (const lvl of [0, 0.25, 0.5, 0.75, 1]) {
    assert.equal(applyInFrameChalkToPhysics(undefined, lvl).muTip, chalkToMuTip(lvl));
    assert.equal(applyInFrameChalkToPhysics(FIXED_CUE_PHYSICS, lvl).muTip, chalkToMuTip(lvl));
  }

  // Open Setup premium chalk/tip + partial career maintenance + partial in-frame chalk compose monotonically
  const proBag: CueBagSpec = {
    cueStyle: 'carbon',
    breakCue: 'carbon_breaker',
    tipId: 'kamui_pro',
    chalkId: 'taom_pro',
  };
  const freshBase = resolveShotPhysics('open', proBag, false, { chalkCondition: 100, tipHealth: 100 });
  const wornBase = resolveShotPhysics('open', proBag, false, { chalkCondition: 40, tipHealth: 60 });
  assert.ok(freshBase.muTip > FIXED_CUE_PHYSICS.muTip);
  assert.ok(wornBase.muTip < freshBase.muTip);

  const freshFullChalk = applyInFrameChalkToPhysics(freshBase, CHALK_INITIAL);
  const freshLowChalk = applyInFrameChalkToPhysics(freshBase, 0.25);
  const wornLowChalk = applyInFrameChalkToPhysics(wornBase, 0.25);
  assert.equal(freshFullChalk.muTip, freshBase.muTip);
  assert.ok(freshLowChalk.muTip < freshFullChalk.muTip);
  assert.ok(wornLowChalk.muTip < freshLowChalk.muTip);
  assert.ok(wornLowChalk.muTip >= 0.24);

  // Live Match with Open Setup + worn career maintenance + reduced in-frame chalk replays bit-for-bit
  const match = new Match(3, 2026, {
    variant: 'snooker',
    setupMode: 'open',
    seatBags: [proBag, { ...DEFAULT_CUE_BAG }],
    seatMaintenance: [
      { chalkCondition: 40, tipHealth: 60 },
      { chalkCondition: 100, tipHealth: 100 },
    ],
  });
  const striker = match.state.turn;
  match.state.chalk[striker] = 0.25;
  const preState: GameState = JSON.parse(JSON.stringify(match.state));
  const cue = defaultCuePlacement(match.state);
  const cmd = strokeFor(match.state, 1, -0.04, 2.8, cue, 0.42, 0);
  const res = match.shoot(striker, cmd);
  assert.ok(res);
  assert.ok(res.state.chalk[striker] < 0.25, 'in-frame chalk still wears down on strike');

  const replayWorld = World.forVariant('snooker');
  const basePhysics = match.resolvePhysicsFor(striker, false);
  assert.ok(startShot(replayWorld, preState, cmd, basePhysics));
  let steps = 0;
  while (replayWorld.moving && steps < MAX_SHOT_STEPS) {
    replayWorld.step();
    steps++;
  }
  assert.equal(replayWorld.hash(), res.hash, 'fused chalk + maintenance + open CueBag replays bit-for-bit');

  // Re-chalking restores in-frame chalk cleanly
  const refilled = match.chalk(striker, 1);
  assert.equal(refilled, 1);
});
