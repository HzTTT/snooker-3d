import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BLACK, BLUE, BROWN, CUE, GREEN, PINK, YELLOW } from '../shared/constants.ts';
import { MAX_SHOT_SECONDS, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import {
  EXAM_DEFS,
  EXAM_GRADE_RANK,
  EXAM_IDS,
  GHOST_DEFS,
  GHOST_IDS,
  TOUR_EVENT_DEFS,
  TOUR_EVENT_IDS,
  TROPHY_DEFS,
  TROPHY_IDS,
  advanceTourRun,
  applyGhostShotResult,
  createDailyChallenge,
  createExamStep,
  createGhostMatch,
  createTourRun,
  getExamDef,
  getGhostDef,
  getTourEvent,
  getTrophyDef,
  gradeDailyChallenge,
  gradeExamScore,
  isExamId,
  isGhostId,
  isTourEventId,
  isTrophyId,
  scoreExamShot,
  todayUtcDateKey,
} from '../shared/modes.ts';
import { World } from '../shared/physics.ts';
import { applyShot, cloneGameState, isSnookered, newFrame } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { classifyShotTelemetry, observeShot } from '../shared/telemetry.ts';
import type { ShotTelemetry } from '../shared/telemetry.ts';
import { getVariant } from '../shared/variants.ts';

function assertValidTableLayout(state: GameState, context: string): void {
  const spec = getVariant(state.variant);
  const { hl, hw, ballR } = spec.table;
  const active: number[] = [];
  for (let i = 0; i < spec.numBalls; i++) {
    if (!state.on[i]) continue;
    const x = state.xz[i * 2];
    const z = state.xz[i * 2 + 1];
    assert.ok(Number.isFinite(x) && Number.isFinite(z), `${context}: ball ${i} finite`);
    assert.ok(
      Math.abs(x) < hl - ballR - 1e-4,
      `${context}: ball ${i} x=${x} inside ±${hl - ballR}`,
    );
    assert.ok(
      Math.abs(z) < hw - ballR - 1e-4,
      `${context}: ball ${i} z=${z} inside ±${hw - ballR}`,
    );
    active.push(i);
  }
  const minDist = 2 * ballR;
  for (let a = 0; a < active.length; a++) {
    for (let b = a + 1; b < active.length; b++) {
      const i = active[a];
      const j = active[b];
      const d = Math.hypot(
        state.xz[i * 2] - state.xz[j * 2],
        state.xz[i * 2 + 1] - state.xz[j * 2 + 1],
      );
      assert.ok(d > minDist, `${context}: balls ${i} & ${j} overlap (d=${d}, min=${minDist})`);
    }
  }
}

function makeTelemetry(overrides: Partial<ShotTelemetry> = {}): ShotTelemetry {
  return {
    legalPots: 0,
    hadFoul: false,
    miscued: false,
    snookerBreak: 0,
    tags: [],
    longPotAttempt: false,
    longPotMade: false,
    safetyAttempt: false,
    safetySuccess: false,
    tpaMade: 0,
    tpaErrors: 0,
    cutAngleDeg: 0,
    potDistanceM: 0,
    bigGold: false,
    smallGold: false,
    goldenBreak: false,
    respotBlackWin: false,
    totalClearance: false,
    fluke: null,
    ...overrides,
  };
}

test('all 6 PAT/BU exams have valid registries, non-overlapping layouts, and true snookers for escape exam', () => {
  assert.equal(EXAM_IDS.length, 6);
  assert.deepEqual(EXAM_GRADE_RANK, { none: 0, bronze: 1, silver: 2, gold: 3, master: 4 });

  for (const id of EXAM_IDS) {
    assert.equal(isExamId(id), true);
    const def = getExamDef(id);
    assert.equal(def, EXAM_DEFS[id]);
    assert.ok(def.totalSteps >= 1);
    assert.ok(def.thresholds.bronze < def.thresholds.silver);
    assert.ok(def.thresholds.silver < def.thresholds.gold);
    assert.ok(def.thresholds.gold < def.thresholds.master);
    assert.ok(def.rewardChips.bronze < def.rewardChips.silver);
    assert.ok(def.rewardChips.silver < def.rewardChips.gold);
    assert.ok(def.rewardChips.gold < def.rewardChips.master);

    const spec = getVariant(def.variant);
    for (let stepIdx = 0; stepIdx < def.totalSteps; stepIdx++) {
      const step = createExamStep(id, stepIdx, 42);
      assert.equal(step.state.variant, def.variant);
      assert.ok(step.goalText.length > 0);
      assertValidTableLayout(step.state, `${id}#${stepIdx}`);
      if (step.targetZone) {
        assert.ok(Math.abs(step.targetZone.x) < spec.table.hl);
        assert.ok(Math.abs(step.targetZone.z) < spec.table.hw);
        assert.ok(step.targetZone.r > 0);
      }
      if (id === 'snooker_escape_exam') {
        assert.equal(step.kind, 'escape');
        assert.equal(
          isSnookered(step.state),
          true,
          `snooker_escape_exam step ${stepIdx} must start genuinely snookered`,
        );
      }
    }
  }

  assert.equal(isExamId('not_an_exam'), false);
  assert.equal(isExamId(null), false);
});

test('snooker_colours_exam allows potting all 6 colours through final black for 27 pts (100/100 master)', () => {
  const step = createExamStep('snooker_colours_exam', 0, 7);
  let state = step.state;
  const order = [YELLOW, GREEN, BROWN, BLUE, PINK, BLACK];

  for (let i = 0; i < order.length; i++) {
    const ball = order[i];
    const nextOn = state.on.slice();
    nextOn[CUE] = true;
    nextOn[ball] = false;
    const nextXz = state.xz.slice();
    nextXz[0] = -0.5;
    nextXz[1] = 0.1;

    const { state: post } = applyShot(state, ball, {
      firstHit: ball,
      potted: [ball],
      cuePotted: false,
      cueOff: false,
      off: [],
      jump: false,
      push: false,
      touchingOn: -1,
      xz: nextXz,
      on: nextOn,
    });
    const scored = scoreExamShot(
      'snooker_colours_exam',
      step,
      state,
      post,
      makeTelemetry({ legalPots: 1, snookerBreak: post.breakPts }),
    );
    if (i < order.length - 1) {
      assert.equal(post.phase, 'colours', `frame must stay open after potting ball ${ball}`);
      assert.equal(scored.stepDone, false);
    } else {
      assert.equal(post.phase, 'over');
      assert.equal(post.scores[0], 27);
      assert.equal(scored.stepDone, true);
      assert.equal(scored.points, 100);
      assert.equal(gradeExamScore('snooker_colours_exam', scored.points), 'master');
    }
    state = post;
  }
});

test('scoreExamShot and gradeExamScore score pot_zone, pool_cut_rail, visit_break, colours, and escape accurately', () => {
  // 1. pot_zone: bu_straight_stop
  const stopStep = createExamStep('bu_straight_stop', 0, 1);
  const zone = stopStep.targetZone!;

  const postMiss = { ...stopStep.state, xz: stopStep.state.xz.slice(), on: stopStep.state.on.slice() };
  assert.equal(
    scoreExamShot('bu_straight_stop', stopStep, stopStep.state, postMiss, makeTelemetry({ legalPots: 0 })).points,
    0,
  );
  assert.equal(
    scoreExamShot(
      'bu_straight_stop',
      stopStep,
      stopStep.state,
      postMiss,
      makeTelemetry({ legalPots: 1, hadFoul: true }),
    ).points,
    0,
  );

  const postOutside = { ...stopStep.state, xz: stopStep.state.xz.slice(), on: stopStep.state.on.slice() };
  postOutside.xz[0] = -0.9;
  postOutside.xz[1] = -0.3;
  postOutside.on[CUE] = true;
  postOutside.on[1] = false;
  const outRes = scoreExamShot(
    'bu_straight_stop',
    stopStep,
    stopStep.state,
    postOutside,
    makeTelemetry({ legalPots: 1 }),
  );
  assert.equal(outRes.stepDone, true);
  assert.equal(outRes.points, 10);

  const postBullseye = { ...postOutside, xz: postOutside.xz.slice() };
  postBullseye.xz[0] = zone.x;
  postBullseye.xz[1] = zone.z;
  const bullRes = scoreExamShot(
    'bu_straight_stop',
    stopStep,
    stopStep.state,
    postBullseye,
    makeTelemetry({ legalPots: 1 }),
  );
  assert.equal(bullRes.stepDone, true);
  assert.equal(bullRes.points, 20);

  // 2. pool_cut_rail_exam: thin_cut / bank_shot earns +10 skill bonus even outside zone
  const cutStep = createExamStep('pool_cut_rail_exam', 1, 1);
  const postCut = { ...cutStep.state, xz: cutStep.state.xz.slice(), on: cutStep.state.on.slice() };
  postCut.xz[0] = -0.9;
  postCut.xz[1] = -0.4;
  postCut.on[1] = false;
  assert.equal(
    scoreExamShot(
      'pool_cut_rail_exam',
      cutStep,
      cutStep.state,
      postCut,
      makeTelemetry({ legalPots: 1, tags: ['thin_cut'] }),
    ).points,
    20,
  );
  assert.equal(
    scoreExamShot(
      'pool_cut_rail_exam',
      cutStep,
      cutStep.state,
      postCut,
      makeTelemetry({ legalPots: 1, tags: ['bank_shot'] }),
    ).points,
    20,
  );

  // 3. visit_break: snooker_lineup_exam preserves pre.breakPts on miss/end
  const lineupStep = createExamStep('snooker_lineup_exam', 0, 1);
  const preBreak = { ...lineupStep.state, breakPts: 48, turn: 0 };
  const postContinue = { ...preBreak, breakPts: 55, turn: 0 };
  const contRes = scoreExamShot(
    'snooker_lineup_exam',
    lineupStep,
    preBreak,
    postContinue,
    makeTelemetry({ legalPots: 1, snookerBreak: 55 }),
  );
  assert.equal(contRes.stepDone, false);
  assert.equal(contRes.points, 55);

  const postEnd = { ...preBreak, breakPts: 0, turn: 1 };
  const endRes = scoreExamShot(
    'snooker_lineup_exam',
    lineupStep,
    preBreak,
    postEnd,
    makeTelemetry({ legalPots: 0 }),
  );
  assert.equal(endRes.stepDone, true);
  assert.equal(endRes.points, 48);
  assert.equal(gradeExamScore('snooker_lineup_exam', 24), 'none');
  assert.equal(gradeExamScore('snooker_lineup_exam', 25), 'bronze');
  assert.equal(gradeExamScore('snooker_lineup_exam', 45), 'silver');
  assert.equal(gradeExamScore('snooker_lineup_exam', 70), 'gold');
  assert.equal(gradeExamScore('snooker_lineup_exam', 95), 'master');

  // 4. escape: snooker_escape_exam
  const escStep = createExamStep('snooker_escape_exam', 0, 1);
  assert.equal(
    scoreExamShot('snooker_escape_exam', escStep, escStep.state, escStep.state, makeTelemetry({ hadFoul: true })).points,
    0,
  );
  assert.equal(
    scoreExamShot('snooker_escape_exam', escStep, escStep.state, escStep.state, makeTelemetry()).points,
    14,
  );
  assert.equal(
    scoreExamShot(
      'snooker_escape_exam',
      escStep,
      escStep.state,
      escStep.state,
      makeTelemetry({ tags: ['kick_escape'] }),
    ).points,
    18,
  );
  assert.equal(
    scoreExamShot(
      'snooker_escape_exam',
      escStep,
      escStep.state,
      escStep.state,
      makeTelemetry({ tags: ['kick_escape', 'snooker_laid'] }),
    ).points,
    20,
  );
});

test('Chinese 8-Ball exam steps initialize clean [0, 0] scoreboard scores while keeping valid solids/stripes rules', () => {
  for (const examId of ['bu_straight_stop', 'bu_draw_follow'] as const) {
    const def = getExamDef(examId);
    for (let i = 0; i < def.totalSteps; i++) {
      const step = createExamStep(examId, i, 7);
      assert.deepEqual(step.state.scores, [0, 0], `${examId} step ${i} must start at [0, 0], not [6, 6]`);
      assert.deepEqual(step.state.suits, ['solids', 'stripes']);
      assert.equal(step.state.on[1], true);
    }
  }
});

test('real physics stop-shot on bu_straight_stop step 0 pots cleanly and scores into targetZone', () => {
  const step = createExamStep('bu_straight_stop', 0, 11);
  const world = World.forVariant('chinese8', 'tour');
  const dx = step.state.xz[1 * 2] - step.state.xz[0];
  const dz = step.state.xz[1 * 2 + 1] - step.state.xz[1];
  const len = Math.hypot(dx, dz);
  const cmd: ShotCmd = {
    shot: { dx: dx / len, dz: dz / len, ec: 1, es: 0, oa: 0, ob: -0.25, speed: 2.1 },
    nominated: -1,
    cue: null,
  };
  const pre = startShot(world, step.state, cmd);
  assert.ok(pre, 'straight stop exam shot must be legal');
  world.simulate(MAX_SHOT_SECONDS);
  const seen = observeShot(world, pre, -1);
  const { state: post, calls } = applyShot(pre, seen.nominated, seen.outcome);
  const telemetry = classifyShotTelemetry(pre, cmd, seen.raw, seen.outcome, post, calls, world.geo);
  const scored = scoreExamShot('bu_straight_stop', step, pre, post, telemetry);
  assert.equal(telemetry.hadFoul, false);
  assert.equal(telemetry.legalPots, 1);
  assert.equal(scored.stepDone, true);
  assert.ok(scored.points >= 16, `expected crisp stop shot inside zone (>=16), got ${scored.points}`);
});

test('Playing the Ghost handles break -> ball-in-hand anywhere -> runout win vs miss -> ghost win & race completion', () => {
  assert.equal(GHOST_IDS.length, 4);
  for (const id of GHOST_IDS) {
    assert.equal(isGhostId(id), true);
    assert.equal(getGhostDef(id), GHOST_DEFS[id]);
  }
  assert.equal(isGhostId('ghost10'), false);

  const init = createGhostMatch('ghost9', 2, 'tour', 101);
  assert.equal(init.ghost.raceTo, 2);
  assert.equal(init.ghost.rackNo, 1);
  assert.equal(init.ghost.afterBreak, false);
  assert.equal(init.game.variant, 'chase9');
  assertValidTableLayout(init.game, 'ghost9 initial rack');

  // Break foul -> ghost wins rack 1 immediately
  const postBreakFoul: GameState = { ...init.game, shotNo: 1, turn: 1 };
  const foulRes = applyGhostShotResult(
    init.ghost,
    init.game,
    postBreakFoul,
    makeTelemetry({ hadFoul: true }),
  );
  assert.equal(foulRes.rackOutcome, 'ghost_won');
  assert.equal(foulRes.ghost.ghostRacks, 1);
  assert.equal(foulRes.ghost.playerRacks, 0);
  assert.equal(foulRes.ghost.rackNo, 2);
  assert.equal(foulRes.ghost.over, false);
  assert.equal(foulRes.nextGame.shotNo, 0);

  // Rack 2: dry legal break (even though post.turn switched to 1) -> grants ball-in-hand anywhere!
  const postDryBreak: GameState = {
    ...foulRes.nextGame,
    shotNo: 1,
    turn: 1,
    inHand: false,
    inHandZone: 'kitchen',
    on: foulRes.nextGame.on.map((_, idx) => idx === CUE || foulRes.nextGame.on[idx]),
  };
  const breakRes = applyGhostShotResult(
    foulRes.ghost,
    foulRes.nextGame,
    postDryBreak,
    makeTelemetry({ legalPots: 0, hadFoul: false }),
  );
  assert.equal(breakRes.rackOutcome, 'continue');
  assert.equal(breakRes.ghost.afterBreak, true);
  assert.equal(breakRes.nextGame.inHand, true);
  assert.equal(breakRes.nextGame.inHandZone, 'anywhere');
  assert.equal(breakRes.nextGame.turn, 0);
  assert.equal(breakRes.nextGame.on[CUE], false);

  // Post-break legal pot keeps turn = 0
  const postMidPot: GameState = { ...breakRes.nextGame, shotNo: 2, turn: 0, inHand: false };
  const midRes = applyGhostShotResult(
    breakRes.ghost,
    breakRes.nextGame,
    postMidPot,
    makeTelemetry({ legalPots: 1 }),
  );
  assert.equal(midRes.rackOutcome, 'continue');
  assert.equal(midRes.nextGame.turn, 0);

  // Runout clearance -> player wins rack 2
  const postClear: GameState = { ...midRes.nextGame, shotNo: 6, phase: 'over', winner: 0 };
  const winRack2 = applyGhostShotResult(
    midRes.ghost,
    midRes.nextGame,
    postClear,
    makeTelemetry({ legalPots: 1 }),
  );
  assert.equal(winRack2.rackOutcome, 'player_won');
  assert.equal(winRack2.ghost.playerRacks, 1);
  assert.equal(winRack2.ghost.currentStreak, 1);
  assert.equal(winRack2.ghost.bestStreak, 1);
  assert.equal(winRack2.ghost.rackNo, 3);
  assert.equal(winRack2.ghost.over, false);

  // Rack 3: golden break wins match 2-1!
  const postGolden: GameState = { ...winRack2.nextGame, shotNo: 1, phase: 'over', winner: 0 };
  const goldenRes = applyGhostShotResult(
    winRack2.ghost,
    winRack2.nextGame,
    postGolden,
    makeTelemetry({ legalPots: 1, goldenBreak: true }),
  );
  assert.equal(goldenRes.rackOutcome, 'player_won');
  assert.equal(goldenRes.ghost.playerRacks, 2);
  assert.equal(goldenRes.ghost.bestStreak, 2);
  assert.equal(goldenRes.ghost.over, true);
  assert.equal(goldenRes.ghost.playerWon, true);

  // Separate check: post-break miss awards rack to ghost
  const fresh = createGhostMatch('ghost4', 1, 'club', 55);
  const afterBreak = applyGhostShotResult(
    fresh.ghost,
    fresh.game,
    { ...fresh.game, shotNo: 1, turn: 1 },
    makeTelemetry({ legalPots: 0 }),
  );
  const missRes = applyGhostShotResult(
    afterBreak.ghost,
    afterBreak.nextGame,
    { ...afterBreak.nextGame, shotNo: 2, turn: 1 },
    makeTelemetry({ legalPots: 0 }),
  );
  assert.equal(missRes.rackOutcome, 'ghost_won');
  assert.equal(missRes.ghost.over, true);
  assert.equal(missRes.ghost.playerWon, false);
});

test('Daily Deterministic Challenge produces identical layouts per dateKey, rotates variants cleanly, and grades par', () => {
  assert.equal(todayUtcDateKey(Date.UTC(2026, 4, 15, 23, 59, 59)), '2026-05-15');
  assert.equal(todayUtcDateKey(Date.UTC(2026, 4, 16, 0, 0, 0)), '2026-05-16');

  const a1 = createDailyChallenge('2026-06-01');
  const a2 = createDailyChallenge('2026-06-01');
  const b = createDailyChallenge('2026-06-02');
  assert.deepEqual(a1, a2);
  assert.notEqual(a1.seed, b.seed);

  const seenVariants = new Set<string>();
  for (let day = 1; day <= 30; day++) {
    const key = `2026-07-${String(day).padStart(2, '0')}`;
    const spec = createDailyChallenge(key);
    seenVariants.add(spec.variant);
    assert.ok(spec.parShots >= 5);
    assert.ok(spec.rewardChips >= 200);
    assertValidTableLayout(spec.state, `daily ${key}`);
  }
  assert.deepEqual([...seenVariants].sort(), ['chase9', 'chinese8', 'snooker']);

  assert.equal(gradeDailyChallenge(5, 5, false, false), 'none');
  assert.equal(gradeDailyChallenge(4, 5, true, false), 'master');
  assert.equal(gradeDailyChallenge(5, 5, true, false), 'master');
  assert.equal(gradeDailyChallenge(7, 5, true, false), 'gold');
  assert.equal(gradeDailyChallenge(5, 5, true, true), 'silver');
  assert.equal(gradeDailyChallenge(9, 5, true, false), 'silver');
  assert.equal(gradeDailyChallenge(10, 5, true, false), 'bronze');
});

test('Order of Merit Career Tour progresses 3 rounds, awards prizes/merit/trophy, and handles elimination', () => {
  assert.equal(TOUR_EVENT_IDS.length, 4);
  assert.equal(TROPHY_IDS.length, 4);

  let prevBuyIn = -1;
  let prevMerit = -1;
  for (const id of TOUR_EVENT_IDS) {
    assert.equal(isTourEventId(id), true);
    const ev = getTourEvent(id);
    assert.equal(ev, TOUR_EVENT_DEFS[id]);
    assert.equal(isTrophyId(ev.trophyId), true);
    assert.equal(getTrophyDef(ev.trophyId), TROPHY_DEFS[ev.trophyId]);
    assert.ok(ev.buyIn > prevBuyIn);
    assert.ok(ev.minOrderOfMerit >= prevMerit);
    prevBuyIn = ev.buyIn;
    prevMerit = ev.minOrderOfMerit;
  }
  assert.equal(isTourEventId('unknown_open'), false);
  assert.equal(isTrophyId('fake_cup'), false);

  // Full championship win across 3 rounds
  const ev = getTourEvent('club_open');
  let run = createTourRun('club_open');
  assert.equal(run.round, 0);
  assert.equal(run.completed, false);

  const r1 = advanceTourRun(run, true);
  assert.equal(r1.prizeChips, ev.roundPrizes[0]);
  assert.equal(r1.meritGain, ev.roundMerit[0]);
  assert.equal(r1.trophyAwarded, null);
  assert.equal(r1.next.round, 1);
  assert.equal(r1.next.completed, false);

  const r2 = advanceTourRun(r1.next, true);
  assert.equal(r2.prizeChips, ev.roundPrizes[1]);
  assert.equal(r2.meritGain, ev.roundMerit[1]);
  assert.equal(r2.trophyAwarded, null);
  assert.equal(r2.next.round, 2);
  assert.equal(r2.next.completed, false);

  const r3 = advanceTourRun(r2.next, true);
  assert.equal(r3.prizeChips, ev.roundPrizes[2]);
  assert.equal(r3.meritGain, ev.roundMerit[2]);
  assert.equal(r3.trophyAwarded, 'club_cup');
  assert.equal(r3.next.completed, true);
  assert.equal(r3.next.wonTitle, true);
  assert.equal(r3.next.totalPrizeEarned, ev.roundPrizes[0] + ev.roundPrizes[1] + ev.roundPrizes[2]);
  assert.equal(r3.next.totalMeritEarned, ev.roundMerit[0] + ev.roundMerit[1] + ev.roundMerit[2]);

  // Further calls after completion are no-ops
  const r4 = advanceTourRun(r3.next, true);
  assert.equal(r4.prizeChips, 0);
  assert.equal(r4.meritGain, 0);
  assert.equal(r4.trophyAwarded, null);
  assert.deepEqual(r4.next, r3.next);

  // Elimination in round 1
  const run2 = createTourRun('crucible_championship');
  const winR0 = advanceTourRun(run2, true);
  const loseR1 = advanceTourRun(winR0.next, false);
  assert.equal(loseR1.prizeChips, 0);
  assert.equal(loseR1.meritGain, 0);
  assert.equal(loseR1.trophyAwarded, null);
  assert.equal(loseR1.next.completed, true);
  assert.equal(loseR1.next.wonTitle, false);
});

test('canonical cloneGameState deep-clones chalkStock, cardState, and snapshot without aliasing', () => {
  const original = newFrame(99, 0, [0, 0], 1, { variant: 'cards', playerCount: 2 });
  assert.ok(original.cardState !== undefined);
  assert.ok(original.chalkStock !== undefined);
  original.snapshot = {
    xz: original.xz.slice(),
    on: original.on.slice(),
    inHand: true,
    phase: 'play',
    onColour: false,
    nextColour: 0,
    freeBall: false,
    chalk: [1, 1],
  };

  const copy = cloneGameState(original);
  assert.deepEqual(copy, original);

  copy.chalkStock![0] = 0.25;
  copy.cardState!.hands[0].push('mutated_card');
  copy.cardState!.deck.pop();
  copy.cardState!.pendingModifiers.windX = 2.5;
  copy.snapshot!.chalk[0] = 0.1;

  assert.equal(original.chalkStock![0], 1);
  assert.equal(original.cardState!.hands[0].includes('mutated_card'), false);
  assert.equal(original.cardState!.deck.length, copy.cardState!.deck.length + 1);
  assert.equal(original.cardState!.pendingModifiers.windX, undefined);
  assert.equal(original.snapshot!.chalk[0], 1);
});
