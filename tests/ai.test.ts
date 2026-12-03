import assert from 'node:assert/strict';
import test from 'node:test';

import { BALL_D, BLACK, CUE, NUM_BALLS, RED_FIRST } from '../shared/constants.ts';
import { Match } from '../shared/match.ts';
import { makeRng, newFrame } from '../shared/rules.ts';
import { POCKETS } from '../shared/table.ts';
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
  assert.equal(res.calls.some((c) => c.k === 'pot'), true);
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
