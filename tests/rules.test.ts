import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BALL_R,
  BAULK_X,
  BLACK,
  BLUE,
  BROWN,
  CUE,
  D_RADIUS,
  GREEN,
  NUM_BALLS,
  PINK,
  RED_FIRST,
  RED_LAST,
  SPOTS,
  YELLOW,
} from '../shared/constants.ts';
import {
  applyShot,
  ballsOn,
  defaultCuePlacement,
  isSnookered,
  newFrame,
  pointsRemaining,
  putBack,
  redsLeft,
  replaceBalls,
  respot,
  validCuePlacement,
} from '../shared/rules.ts';
import type { Call, GameState } from '../shared/rules.ts';
import { outcome } from './helpers.ts';

/** A frame under way: seat 0 to play, cue ball in the open beside the baulk colours. */
function frame(): GameState {
  const s = newFrame(11, 0, [0, 0], 1);
  s.xz[0] = -1.3;
  s.xz[1] = 0.45;
  s.on[CUE] = true;
  s.inHand = false;
  return s;
}

/** The same frame with only the colours from `next` upwards left. */
function coloursFrom(next: number, scores: [number, number]): GameState {
  const s = frame();
  for (let i = RED_FIRST; i < next; i++) s.on[i] = false;
  s.phase = 'colours';
  s.nextColour = next;
  s.scores = scores;
  return s;
}

const kinds = (calls: Call[]): string => calls.map((c) => c.k).join(' ');
const at = (s: GameState, ball: number): [number, number] => [s.xz[ball * 2], s.xz[ball * 2 + 1]];

test('a new frame has 147 on the table and the cue ball in hand', () => {
  const s = newFrame(3, 1, [2, 1], 4);
  assert.equal(pointsRemaining(s), 147);
  assert.equal(redsLeft(s.on), 15);
  assert.ok(s.inHand && !s.on[CUE]);
  assert.equal(s.turn, 1);
  assert.deepEqual(
    ballsOn(s),
    Array.from({ length: 15 }, (_, i) => i + RED_FIRST),
  );
  for (let i = RED_FIRST; i < NUM_BALLS; i++) {
    for (let j = i + 1; j < NUM_BALLS; j++) {
      const d = Math.hypot(s.xz[i * 2] - s.xz[j * 2], s.xz[i * 2 + 1] - s.xz[j * 2 + 1]);
      assert.ok(d > 2 * BALL_R, `balls ${i} and ${j} overlap`);
    }
  }
});

test('red then colour: the red scores one, the colour its value and goes back on its spot', () => {
  let { state, calls } = applyShot(frame(), -1, outcome(frame(), { firstHit: 3, potted: [3] }));
  assert.deepEqual(calls, [{ k: 'pot', ball: 3, pts: 1 }]);
  assert.deepEqual(state.scores, [1, 0]);
  assert.equal(state.turn, 0);
  assert.ok(state.onColour);
  assert.deepEqual(ballsOn(state), [YELLOW, GREEN, BROWN, BLUE, PINK, BLACK]);

  ({ state, calls } = applyShot(state, BLACK, outcome(state, { firstHit: BLACK, potted: [BLACK] })));
  assert.deepEqual(calls, [{ k: 'pot', ball: BLACK, pts: 7 }]);
  assert.deepEqual(state.scores, [8, 0]);
  assert.equal(state.breakPts, 8);
  assert.ok(state.on[BLACK] && !state.onColour);
  assert.deepEqual(at(state, BLACK), SPOTS[BLACK - YELLOW]);
  assert.equal(pointsRemaining(state), 14 * 8 + 27);
});

test('two reds in one stroke score two; a stroke that pots nothing ends the turn', () => {
  const two = applyShot(frame(), -1, outcome(frame(), { firstHit: 2, potted: [2, 9] }));
  assert.deepEqual(two.state.scores, [2, 0]);
  const none = applyShot(frame(), -1, outcome(frame(), { firstHit: 2 }));
  assert.equal(none.state.turn, 1);
  assert.deepEqual(none.calls, []);
  assert.ok(!none.state.canPutBack);
});

test('an undeclared colour is taken from the first ball struck', () => {
  const s = { ...frame(), onColour: true };
  const { state } = applyShot(s, -1, outcome(s, { firstHit: PINK, potted: [PINK] }));
  assert.deepEqual(state.scores, [6, 0]);
});

test('fouls are worth four, or the value of the highest ball involved', () => {
  const s = frame();
  const foul = (nominated: number, o: Parameters<typeof outcome>[1]): Call => {
    const r = applyShot(s, nominated, outcome(s, o));
    assert.equal(r.state.turn, 1);
    assert.ok(r.state.canPutBack);
    assert.equal(r.calls[0].k, 'foul');
    return r.calls[0];
  };
  assert.deepEqual(foul(-1, {}), { k: 'foul', pts: 4, reason: 'noHit', to: 1 });
  assert.deepEqual(foul(-1, { firstHit: BLACK }), { k: 'foul', pts: 7, reason: 'wrongBall', to: 1 });
  assert.deepEqual(foul(-1, { firstHit: 1, potted: [BLUE] }), { k: 'foul', pts: 5, reason: 'wrongPot', to: 1 });
  assert.deepEqual(foul(-1, { firstHit: 1, cuePotted: true }), { k: 'foul', pts: 4, reason: 'inOff', to: 1 });
  assert.deepEqual(foul(-1, { firstHit: 1, off: [PINK] }), { k: 'foul', pts: 6, reason: 'offTable', to: 1 });
  assert.deepEqual(foul(-1, { firstHit: 1, jump: true }), { k: 'foul', pts: 4, reason: 'jump', to: 1 });
  assert.deepEqual(foul(-1, { firstHit: 1, push: true }), { k: 'foul', pts: 4, reason: 'push', to: 1 });

  const onColour = { ...s, onColour: true };
  const wrong = applyShot(onColour, BLUE, outcome(onColour, { firstHit: PINK }));
  assert.deepEqual(wrong.calls[0], { k: 'foul', pts: 6, reason: 'wrongBall', to: 1 });
  const red = applyShot(onColour, BLACK, outcome(onColour, { firstHit: BLACK, potted: [BLACK, 4] }));
  assert.deepEqual(red.calls[0], { k: 'foul', pts: 7, reason: 'wrongPot', to: 1 });
  assert.ok(red.state.on[BLACK] && !red.state.on[4], 'the colour comes back, the red stays down');
});

test('going in-off leaves the cue ball in hand and respots a colour that went down with it', () => {
  const s = frame();
  const { state } = applyShot(s, -1, outcome(s, { firstHit: 1, potted: [GREEN], cuePotted: true }));
  assert.ok(state.inHand && !state.on[CUE]);
  assert.ok(state.on[GREEN]);
  assert.deepEqual(state.scores, [0, 4]);
});

test('after the last red and its colour the colours go in order and stay down', () => {
  let s = frame();
  for (let i = RED_FIRST + 1; i <= RED_LAST; i++) s.on[i] = false;
  ({ state: s } = applyShot(s, -1, outcome(s, { firstHit: 1, potted: [1] })));
  assert.equal(s.phase, 'reds');
  ({ state: s } = applyShot(s, BLUE, outcome(s, { firstHit: BLUE, potted: [BLUE] })));
  assert.equal(s.phase, 'colours');
  assert.ok(s.on[BLUE]);
  assert.deepEqual(ballsOn(s), [YELLOW]);
  assert.equal(pointsRemaining(s), 27);
  ({ state: s } = applyShot(s, -1, outcome(s, { firstHit: YELLOW, potted: [YELLOW] })));
  assert.ok(!s.on[YELLOW]);
  assert.deepEqual(ballsOn(s), [GREEN]);
  assert.deepEqual(s.scores, [8, 0]);
  const foul = applyShot(s, -1, outcome(s, { firstHit: GREEN, potted: [GREEN, BLACK] }));
  assert.deepEqual(foul.calls[0], { k: 'foul', pts: 7, reason: 'wrongPot', to: 1 });
  assert.ok(foul.state.on[BLACK] && foul.state.on[GREEN], 'both go back after a foul');
  assert.deepEqual(ballsOn(foul.state), [GREEN]);
});

test('the frame ends on the final black, or as soon as it cannot change the result', () => {
  const pot = applyShot(
    coloursFrom(BLACK, [40, 44]),
    -1,
    outcome(coloursFrom(BLACK, [40, 44]), { firstHit: BLACK, potted: [BLACK] }),
  );
  assert.equal(kinds(pot.calls), 'pot frame');
  assert.equal(pot.state.winner, 0);
  assert.deepEqual(pot.state.frames, [1, 0]);
  assert.equal(pot.state.phase, 'over');

  const foul = applyShot(coloursFrom(BLACK, [40, 44]), -1, outcome(coloursFrom(BLACK, [40, 44]), {}));
  assert.equal(kinds(foul.calls), 'foul frame');
  assert.equal(foul.state.winner, 1);

  const pink = coloursFrom(PINK, [30, 50]);
  const early = applyShot(pink, -1, outcome(pink, { firstHit: PINK, potted: [PINK] }));
  assert.equal(kinds(early.calls), 'pot frame');
  assert.equal(early.state.winner, 1, 'fourteen behind with only the black left');

  const live = coloursFrom(PINK, [40, 50]);
  assert.equal(applyShot(live, -1, outcome(live, { firstHit: PINK, potted: [PINK] })).state.phase, 'colours');
});

test('level scores after the final black bring it back for a shoot-out', () => {
  const s = coloursFrom(BLACK, [50, 57]);
  const { state, calls } = applyShot(s, -1, outcome(s, { firstHit: BLACK, potted: [BLACK] }));
  assert.equal(kinds(calls), 'pot respot');
  assert.equal(state.phase, 'respot');
  assert.ok(state.inHand && state.on[BLACK] && !state.on[CUE]);
  assert.equal(pointsRemaining(state), 7);
  const decider = applyShot(state, -1, outcome(state, { firstHit: BLACK, cuePotted: true }));
  assert.equal(decider.state.phase, 'over');
  assert.equal(decider.state.winner, 1 - state.turn);
});

test('a colour whose spot is taken goes on the highest free spot, else as near its own as it can', () => {
  // A red on the black spot and the pink away from its own: the black goes on the pink spot.
  const s = frame();
  s.on[BLACK] = false;
  s.xz[2] = SPOTS[BLACK - YELLOW][0] + 0.01;
  s.xz[3] = 0.004;
  s.xz[PINK * 2] = 0.5;
  s.xz[PINK * 2 + 1] = 0.5;
  respot(s, [BLACK]);
  assert.deepEqual(at(s, BLACK), SPOTS[PINK - YELLOW]);

  // Every spot covered by a red: the blue goes as close to its spot as possible towards the top cushion.
  const u = frame();
  for (let c = YELLOW; c <= BLACK; c++) {
    u.on[c] = false;
    [u.xz[(c - YELLOW + 1) * 2], u.xz[(c - YELLOW + 1) * 2 + 1]] = SPOTS[c - YELLOW];
  }
  respot(u, [BLUE]);
  const [x, z] = at(u, BLUE);
  assert.equal(z, 0);
  assert.ok(x > 2 * BALL_R && x < 2 * BALL_R + 0.001, `blue at ${x}`);
});

test('two colours down together: each takes its own spot when it can', () => {
  const s = frame();
  s.on[PINK] = false;
  s.on[BLACK] = false;
  respot(s, [PINK, BLACK]);
  assert.deepEqual(at(s, PINK), SPOTS[PINK - YELLOW]);
  assert.deepEqual(at(s, BLACK), SPOTS[BLACK - YELLOW]);
});

test('the cue ball may only be placed in the D, clear of other balls', () => {
  const s = newFrame(5, 0, [0, 0], 1);
  assert.ok(validCuePlacement(s, BAULK_X - 0.1, 0.1));
  assert.ok(validCuePlacement(s, BAULK_X, 0.2));
  assert.ok(!validCuePlacement(s, BAULK_X + 0.01, 0.1), 'beyond the baulk line');
  assert.ok(!validCuePlacement(s, BAULK_X - 0.25, 0.25), 'outside the semicircle');
  assert.ok(!validCuePlacement(s, BAULK_X, BALL_R), 'on top of the brown');
  assert.ok(!validCuePlacement(s, Number.NaN, 0));
  const [x, z] = defaultCuePlacement(s);
  assert.ok(validCuePlacement(s, x, z));
  // Reds scattered over the usual place: another lawful one is found.
  s.xz[2] = x;
  s.xz[3] = z;
  const [x2, z2] = defaultCuePlacement(s);
  assert.ok(validCuePlacement(s, x2, z2));
  assert.ok(Math.hypot(x2 - x, z2 - z) < 0.09);
});

test('snookered means no ball on can be hit on both edges past the balls that are not on', () => {
  const s = frame();
  assert.ok(!isSnookered(s));
  // Straight behind the brown, with every red in line beyond it.
  s.xz[0] = -1.5;
  s.xz[1] = 0;
  assert.ok(isSnookered(s));
  // Reds do not snooker a player who is on reds, colours do not snooker one who is on any colour.
  s.onColour = true;
  assert.ok(!isSnookered(s));
  // In hand: only snookered if it is so from the whole of the D.
  const hand = { ...frame(), inHand: true };
  hand.on[CUE] = false;
  assert.ok(!isSnookered(hand));
});

test('a foul that leaves a snooker gives a free ball worth the ball on', () => {
  const s = frame();
  const xz = s.xz.slice();
  xz[0] = -1.5;
  xz[1] = 0;
  const foul = applyShot(s, -1, outcome(s, { firstHit: BROWN, xz }));
  assert.equal(kinds(foul.calls), 'foul miss freeBall');
  assert.ok(foul.state.freeBall);
  assert.equal(foul.state.turn, 1);

  const free = applyShot(foul.state, BROWN, outcome(foul.state, { firstHit: BROWN, potted: [BROWN] }));
  assert.deepEqual(free.calls, [{ k: 'pot', ball: BROWN, pts: 1 }]);
  assert.deepEqual(free.state.scores, [0, 5]);
  assert.ok(free.state.on[BROWN] && free.state.onColour && !free.state.freeBall);

  const notFirst = applyShot(foul.state, BROWN, outcome(foul.state, { firstHit: 1 }));
  assert.deepEqual(notFirst.calls[0], { k: 'foul', pts: 4, reason: 'wrongBall', to: 0 });

  // Nothing declared: a red struck first is simply a red, a colour struck first is the free ball.
  assert.deepEqual(applyShot(foul.state, -1, outcome(foul.state, { firstHit: 1 })).calls, []);
  assert.deepEqual(applyShot(foul.state, -1, outcome(foul.state, { firstHit: GREEN })).calls, []);

  const behind = applyShot(foul.state, BROWN, outcome(foul.state, { firstHit: BROWN }));
  assert.deepEqual(behind.calls[0], { k: 'foul', pts: 4, reason: 'freeBallSnooker', to: 0 });
});

test('foul and a miss: the balls can be put back, and the third miss with a ball in full view loses the frame', () => {
  const s = frame();
  const moved = s.xz.slice();
  moved[0] = 0.4;
  moved[1] = -0.6;
  let r = applyShot(s, -1, outcome(s, { xz: moved }));
  assert.equal(kinds(r.calls), 'foul miss');
  assert.ok(r.state.missed);
  assert.equal(r.state.missCount, 1);

  const again = putBack(r.state);
  assert.ok(again);
  assert.equal(again.state.turn, 0);
  assert.deepEqual(at(again.state, CUE), [0.4, -0.6]);
  assert.equal(again.state.missCount, 0);
  assert.equal(putBack(again.state), null);

  let back = replaceBalls(r.state);
  assert.ok(back);
  assert.equal(back.state.turn, 0);
  assert.deepEqual(back.state.xz, s.xz);
  assert.deepEqual(back.state.scores, [0, 4]);
  assert.equal(replaceBalls(back.state), null);

  r = applyShot(back.state, -1, outcome(back.state, { xz: moved }));
  assert.equal(kinds(r.calls), 'foul miss warn');
  back = replaceBalls(r.state);
  assert.ok(back);
  r = applyShot(back.state, -1, outcome(back.state, { xz: moved }));
  assert.equal(kinds(r.calls), 'foul miss foul frame');
  assert.equal(r.state.winner, 1);
  assert.deepEqual(r.state.scores, [0, 12]);
});

test('misses do not add up once the other player has taken a stroke, and are not called when snookers are needed', () => {
  const s = frame();
  let r = applyShot(s, -1, outcome(s, {}));
  assert.equal(r.state.missCount, 1);
  r = applyShot(r.state, -1, outcome(r.state, {}));
  assert.equal(r.state.missCount, 1, 'the opponent played on and missed in turn');

  const late = coloursFrom(PINK, [10, 40]);
  const none = applyShot(late, -1, outcome(late, {}));
  assert.equal(kinds(none.calls), 'foul');
  assert.ok(!none.state.missed && none.state.canPutBack);
  assert.equal(replaceBalls(none.state), null);
});

test('replacing the balls after a miss from in hand gives the cue ball back to the hand', () => {
  const s = newFrame(2, 0, [0, 0], 1);
  const placed = { ...s, xz: s.xz.slice(), on: s.on.slice() };
  placed.xz[0] = BAULK_X - 0.1;
  placed.xz[1] = -D_RADIUS / 2;
  placed.on[CUE] = true;
  const r = applyShot(placed, -1, outcome(placed, {}));
  assert.ok(r.state.missed);
  const back = replaceBalls(r.state);
  assert.ok(back && back.state.inHand && !back.state.on[CUE]);
});
