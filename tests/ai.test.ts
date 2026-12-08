import assert from 'node:assert/strict';
import test from 'node:test';

import { BALL_D, BLACK, CUE, NUM_BALLS, RED_FIRST } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import { Match } from '../shared/match.ts';
import { defaultCuePlacement, makeRng, newFrame } from '../shared/rules.ts';
import { POCKETS, getTableGeometry } from '../shared/table.ts';
import { getVariant } from '../shared/variants.ts';
import type { GameVariant } from '../shared/variants.ts';
import { chooseAiDecision, chooseAiShot, createDrillState } from '../src/game/ai.ts';

test('AI produces a valid lawful break-off shot accepted by Match authority', () => {
  const match = new Match(3, 42);
  const seat = match.state.turn;
  const cmd = chooseAiShot(match.state, 'pro', makeRng(101));
  const res = match.shoot(seat, cmd);
  assert.ok(res !== null, 'Match.shoot must accept AI break-off command');
  assert.equal(
    res.calls.some((c) => c.k === 'foul'),
    false,
    'pro AI break-off should not foul',
  );
});

test('Pro AI reliably pots an open straight-in red', () => {
  const match = new Match(1, 77);
  const s = match.state;
  const seat = s.turn;
  s.on.fill(false);
  s.inHand = false;
  s.on[CUE] = true;
  s.on[RED_FIRST] = true;
  s.on[BLACK] = true;
  const pocket = POCKETS[0];
  s.xz[RED_FIRST * 2] = pocket.px - pocket.ux * 0.35;
  s.xz[RED_FIRST * 2 + 1] = pocket.pz - pocket.uz * 0.35;
  s.xz[0] = pocket.px - pocket.ux * 0.85;
  s.xz[1] = pocket.pz - pocket.uz * 0.85;
  s.xz[BLACK * 2] = 0;
  s.xz[BLACK * 2 + 1] = 0;

  const cmd = chooseAiShot(s, 'pro', makeRng(99));
  const res = match.shoot(seat, cmd);
  assert.ok(res !== null);
  assert.equal(
    res.calls.some((c) => c.k === 'pot'),
    true,
  );
  assert.equal(res.state.scores[seat], 1);
});

test('AI decision chooses replace after foul-and-miss when no pot is open', () => {
  const s = newFrame(12, 0, [0, 0], 1);
  s.inHand = false;
  s.on[CUE] = true;
  s.xz[0] = -1.6;
  s.xz[1] = 0.7;
  s.canPutBack = true;
  s.missed = true;
  const choice = chooseAiDecision(s, 'pro');
  assert.equal(choice, 'replace');
});

test('createDrillState builds valid lineup and colours drills with no overlapping balls', () => {
  const lineup = createDrillState('lineup', 5);
  assert.equal(lineup.on[CUE], true);
  assert.equal(lineup.inHand, false);
  for (let i = 0; i < NUM_BALLS; i++) {
    if (!lineup.on[i]) continue;
    for (let j = i + 1; j < NUM_BALLS; j++) {
      if (!lineup.on[j]) continue;
      const dist = Math.hypot(lineup.xz[i * 2] - lineup.xz[j * 2], lineup.xz[i * 2 + 1] - lineup.xz[j * 2 + 1]);
      assert.ok(dist > BALL_D + 0.01, `balls ${i} and ${j} must not overlap (dist=${dist})`);
    }
  }
  const colours = createDrillState('colours', 5);
  assert.equal(colours.phase, 'colours');
  assert.equal(colours.on[RED_FIRST], false);
  assert.equal(colours.on[BLACK], true);
});

test('AI produces valid legal break-off shots accepted by Match for chinese8, chase9, chase6, and chase4', () => {
  const poolVariants: readonly GameVariant[] = ['chinese8', 'chase9', 'chase6', 'chase4'];
  for (let idx = 0; idx < poolVariants.length; idx++) {
    const variant = poolVariants[idx];
    const match = new Match(3, 100 + idx * 17, { variant });
    const seat = match.state.turn;
    const cmd = chooseAiShot(match.state, 'pro', makeRng(200 + idx * 31));
    const res = match.shoot(seat, cmd);
    assert.ok(res !== null, `Match.shoot must accept AI break-off for ${variant}`);
    assert.equal(
      res.calls.some((c) => c.k === 'foul' || c.k === 'chaseFoul' || (c.k === 'chase' && c.kind === 'threeFouls')),
      false,
      `pro AI break-off for ${variant} should be legal (calls=${JSON.stringify(res.calls)})`,
    );
  }
});

test('Pro AI reliably pots an open target ball with ball-in-hand anywhere in chinese8 and chase9', () => {
  {
    const match = new Match(1, 55, { variant: 'chinese8' });
    const spec = getVariant('chinese8');
    const geo = getTableGeometry(spec.table);
    const s = match.state;
    const seat = s.turn;
    s.shotNo = 2;
    s.suits = seat === 0 ? ['solids', 'stripes'] : ['stripes', 'solids'];
    s.inHand = true;
    s.inHandZone = 'anywhere';
    s.on.fill(false);
    s.on[2] = true;
    s.on[8] = true;
    s.on[10] = true;
    const pocket = geo.pockets[0];
    s.xz[2 * 2] = pocket.px - pocket.ux * 0.34;
    s.xz[2 * 2 + 1] = pocket.pz - pocket.uz * 0.34;
    s.xz[8 * 2] = -0.6;
    s.xz[8 * 2 + 1] = -0.3;
    s.xz[10 * 2] = -0.2;
    s.xz[10 * 2 + 1] = 0.35;

    const cmd = chooseAiShot(s, 'pro', makeRng(77));
    assert.ok(cmd.cue !== null, 'AI must supply cue placement when inHand');
    const res = match.shoot(seat, cmd);
    assert.ok(res !== null, 'Match.shoot must accept chinese8 ball-in-hand shot');
    assert.equal(
      res.calls.some((c) => c.k === 'foul'),
      false,
    );
    assert.equal(res.state.on[2], false, 'ball 2 should be potted');
    assert.equal(res.state.turn, seat, 'potting own ball keeps turn');
  }

  {
    const match = new Match(1, 88, { variant: 'chase9', playerCount: 3 });
    const spec = getVariant('chase9');
    const geo = getTableGeometry(spec.table);
    const s = match.state;
    const seat = s.turn;
    s.shotNo = 2;
    s.inHand = true;
    s.inHandZone = 'anywhere';
    s.on.fill(false);
    s.on[1] = true;
    s.on[9] = true;
    const pocket = geo.pockets[1];
    s.xz[1 * 2] = pocket.px - pocket.ux * 0.32;
    s.xz[1 * 2 + 1] = pocket.pz - pocket.uz * 0.32;
    s.xz[9 * 2] = -0.5;
    s.xz[9 * 2 + 1] = 0.25;

    const cmd = chooseAiShot(s, 'pro', makeRng(123));
    assert.ok(cmd.cue !== null, 'AI must supply cue placement when inHand');
    const res = match.shoot(seat, cmd);
    assert.ok(res !== null, 'Match.shoot must accept chase9 ball-in-hand shot');
    assert.equal(
      res.calls.some((c) => c.k === 'chaseFoul'),
      false,
    );
    assert.equal(res.state.on[1], false, 'lowest ball 1 should be potted');
    assert.equal(res.state.turn, seat, 'potting lowest ball keeps turn');
  }
});

test('AI places cue ball inside kitchen after a chinese8 break foul and Match accepts it', () => {
  const spec = getVariant('chinese8');
  const t = spec.table;
  const match = new Match(3, 42, { variant: 'chinese8' });
  const breakCue = defaultCuePlacement(match.state);
  const dx = t.hl / 2 - breakCue[0];
  const dz = -breakCue[1];
  const xz = match.state.xz.slice();
  const on = match.state.on.slice();
  xz[0] = breakCue[0];
  xz[1] = breakCue[1];
  on[CUE] = true;
  const el = minElevation(xz, on, dx, dz, 0, 0, t);

  const breakRes = match.shoot(match.state.turn, {
    shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 1.8 },
    nominated: -1,
    cue: breakCue,
  });
  assert.ok(breakRes !== null, 'soft break shot must be accepted');
  assert.equal(breakRes.calls[0]?.k, 'foul');
  assert.equal(match.state.shotNo, 1);
  assert.equal(match.state.inHand, true);

  const seat = match.state.turn;
  const cmd = chooseAiShot(match.state, 'pro', makeRng(77));
  assert.ok(cmd.cue !== null, 'AI must supply cue placement when inHand');
  assert.ok(
    cmd.cue[0] <= t.lineX,
    `AI cue placement must be behind head string (x <= ${t.lineX}), got x=${cmd.cue[0]} (inHandZone=${match.state.inHandZone})`,
  );
  assert.equal(match.state.inHandZone, 'kitchen');

  const res = match.shoot(seat, cmd);
  assert.ok(res !== null, 'Match.shoot must accept AI kitchen placement after chinese8 break foul');
  assert.equal(
    res.calls.some((c) => c.k === 'foul'),
    false,
    'AI shot from kitchen after break foul should be legal',
  );
});

test('createDrillState supports endgame across chinese8 and chase variants with non-overlapping balls', () => {
  const c8 = createDrillState('endgame', 11, 'chinese8');
  assert.equal(c8.variant, 'chinese8');
  assert.deepEqual(c8.suits, ['solids', 'stripes']);
  assert.equal(c8.inHand, true);
  assert.equal(c8.inHandZone, 'anywhere');
  assert.equal(c8.shotNo, 1);
  assert.equal(c8.on[8], true);

  for (const variant of ['chinese8', 'chase9', 'chase6', 'chase4'] as const) {
    const spec = getVariant(variant);
    const t = spec.table;
    const st = createDrillState('endgame', 19, variant, variant === 'chinese8' ? 2 : 3);
    assert.equal(st.variant, variant);
    assert.equal(st.inHand, true);
    assert.equal(st.inHandZone, 'anywhere');
    assert.equal(st.shotNo, 1);
    for (let i = 1; i < spec.numBalls; i++) {
      if (!st.on[i]) continue;
      const x = st.xz[i * 2];
      const z = st.xz[i * 2 + 1];
      assert.ok(Math.abs(x) < t.hl - t.ballR, `${variant} ball ${i} inside x`);
      assert.ok(Math.abs(z) < t.hw - t.ballR, `${variant} ball ${i} inside z`);
      for (let j = i + 1; j < spec.numBalls; j++) {
        if (!st.on[j]) continue;
        const dist = Math.hypot(st.xz[j * 2] - x, st.xz[j * 2 + 1] - z);
        assert.ok(dist > 2 * t.ballR + 0.05, `${variant} balls ${i} & ${j} well separated`);
      }
    }
    assert.equal(chooseAiDecision(st, 'pro'), 'play');
  }
});
