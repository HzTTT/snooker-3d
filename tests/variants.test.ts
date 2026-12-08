import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import {
  BALL_I,
  BALL_M,
  BALL_R,
  BAULK_X,
  CUE,
  D_RADIUS,
  HL,
  HW,
  NOSE_COS,
  NOSE_H,
  NOSE_SIN,
  TABLE_L,
  TABLE_OUT,
  TABLE_W,
} from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import { MAX_SHOT_STEPS, Match, isShotCmd, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { EV_BALL, EV_JUMP, EV_POT, ST_MOVE, ST_OFF, ST_POTTED, ST_REST, World } from '../shared/physics.ts';
import type { Shot } from '../shared/physics.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, Pose, ServerMsg } from '../shared/protocol.ts';
import {
  applyShot,
  ballsOn,
  defaultCuePlacement,
  newFrame,
  pointsRemaining,
  putBack,
  replaceBalls,
  respotPool,
  validCuePlacement,
} from '../shared/rules.ts';
import type { FoulReason, GameState, ShotOutcome } from '../shared/rules.ts';
import { CORNER, MIDDLE, getTableGeometry } from '../shared/table.ts';
import { GAME_VARIANTS, TABLE_SPECS, getVariant, isGameVariant } from '../shared/variants.ts';
import type { GameVariant } from '../shared/variants.ts';
import { outcome } from './helpers.ts';

type Of<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

class Peer implements Conn {
  readonly inbox: ServerMsg[] = [];
  closed = false;

  send(msg: ServerMsg): void {
    this.inbox.push(JSON.parse(JSON.stringify(msg)));
  }

  close(): void {
    this.closed = true;
  }

  take<T extends ServerMsg['t']>(t: T): Of<T> {
    while (this.inbox.length > 0) {
      const m = this.inbox.shift();
      if (m?.t === t) return m as Of<T>;
    }
    throw new Error(`no '${t}' message`);
  }
}

const say = (lobby: Lobby, peer: Peer, msg: ClientMsg): void => lobby.handle(peer, JSON.stringify(msg));
const level = (dx: number, dz: number, speed: number): Shot => ({ dx, dz, ec: 1, es: 0, oa: 0, ob: 0, speed });

function strokeFor(s: GameState, dx: number, dz: number, speed: number, cue: [number, number] | null = null): ShotCmd {
  const spec = getVariant(s.variant).table;
  const xz = s.xz.slice();
  const on = s.on.slice();
  if (cue) {
    xz[0] = cue[0];
    xz[1] = cue[1];
    on[CUE] = true;
  }
  const el = minElevation(xz, on, dx, dz, 0, 0, spec);
  return { shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed }, nominated: -1, cue };
}

function activeState(variant: GameVariant, playerCount = getVariant(variant).defaultPlayers): GameState {
  const s = newFrame(7, 0, new Array<number>(playerCount).fill(0), 1, { variant, playerCount });
  const [cx, cz] = defaultCuePlacement(s);
  s.xz[0] = cx;
  s.xz[1] = cz;
  s.on[CUE] = true;
  s.inHand = false;
  return s;
}

function poolOutcome(s: GameState, o: Partial<ShotOutcome>): ShotOutcome {
  return outcome(s, { cushionAfterFirstHit: true, breakRailCount: 0, ...o });
}

test('variant registry validates ids and preserves snooker table specs bit-for-bit', () => {
  for (const id of GAME_VARIANTS) {
    assert.ok(isGameVariant(id));
    const v = getVariant(id);
    assert.equal(v.id, id);
    assert.equal(v.balls.length, v.numBalls);
  }
  assert.ok(!isGameVariant('carom'));
  assert.ok(!isGameVariant(null));
  assert.equal(getVariant(undefined).id, 'snooker');

  const sn = TABLE_SPECS.snooker12;
  assert.equal(sn.length, TABLE_L);
  assert.equal(sn.width, TABLE_W);
  assert.equal(sn.hl, HL);
  assert.equal(sn.hw, HW);
  assert.equal(sn.ballR, BALL_R);
  assert.equal(sn.ballM, BALL_M);
  assert.equal(sn.ballI, BALL_I);
  assert.equal(sn.noseH, NOSE_H);
  assert.equal(sn.noseSin, NOSE_SIN);
  assert.equal(sn.noseCos, NOSE_COS);
  assert.equal(sn.tableOut, TABLE_OUT);
  assert.equal(sn.lineX, BAULK_X);
  assert.equal(sn.dRadius, D_RADIUS);
  assert.deepEqual(sn.corner, CORNER);
  assert.deepEqual(sn.middle, MIDDLE);
});

test('all variant racks fit strictly inside cushions with zero overlap and expected key ball spots', () => {
  for (const variant of GAME_VARIANTS) {
    const spec = getVariant(variant);
    const s = newFrame(123, 0, [0, 0], 1, { variant });
    assert.equal(s.xz.length, spec.numBalls * 2);
    assert.equal(s.on.length, spec.numBalls);
    assert.equal(s.on[CUE], false);
    assert.equal(s.inHand, true);

    const t = spec.table;
    for (let i = 1; i < spec.numBalls; i++) {
      assert.equal(s.on[i], true, `${variant} ball ${i} on`);
      const x = s.xz[i * 2];
      const z = s.xz[i * 2 + 1];
      assert.ok(Math.abs(x) < t.hl - t.ballR, `${variant} ball ${i} x=${x} inside`);
      assert.ok(Math.abs(z) < t.hw - t.ballR, `${variant} ball ${i} z=${z} inside`);
      for (let j = i + 1; j < spec.numBalls; j++) {
        const d = Math.hypot(s.xz[j * 2] - x, s.xz[j * 2 + 1] - z);
        assert.ok(d > 2 * t.ballR, `${variant} balls ${i} & ${j} overlap`);
      }
    }

    if (variant === 'chinese8') {
      const pitch = 2 * t.ballR + 6e-5;
      const rowStep = (pitch * Math.sqrt(3)) / 2;
      const footX = t.hl / 2;
      assert.ok(Math.abs(s.xz[8 * 2] - (footX + 2 * rowStep)) < 1e-4, '8-ball at center of triangle');
      assert.ok(Math.abs(s.xz[8 * 2 + 1]) < 1e-4);
      const backRow = Array.from({ length: 15 }, (_, k) => k + 1).filter(
        (b) => Math.abs(s.xz[b * 2] - (footX + 4 * rowStep)) < 1e-3,
      );
      backRow.sort((a, b) => s.xz[a * 2 + 1] - s.xz[b * 2 + 1]);
      assert.equal(backRow.length, 5);
      assert.ok(backRow[0] >= 1 && backRow[0] <= 7, 'bottom-left corner is solid');
      assert.ok(backRow[4] >= 9 && backRow[4] <= 15, 'bottom-right corner is stripe');
    } else if (variant === 'chase9' || variant === 'chase6' || variant === 'chase4') {
      const footX = t.hl / 2;
      assert.ok(Math.abs(s.xz[2] - footX) < 1e-4 && Math.abs(s.xz[3]) < 1e-4, `${variant} 1-ball at apex`);
      const money = spec.chase!.moneyBall;
      const pitch = 2 * t.ballR + 6e-5;
      const rowStep = (pitch * Math.sqrt(3)) / 2;
      assert.ok(Math.abs(s.xz[money * 2] - (footX + 2 * rowStep)) < 1e-4, `${variant} money ball on row 2`);
      assert.ok(Math.abs(s.xz[money * 2 + 1]) < 1e-4);
    }
  }
});

test('pool tables pocket straight shots cleanly and break deterministically across replay and snapshots', () => {
  for (const variant of ['chinese8', 'chase9'] as const) {
    const spec = getVariant(variant);
    const geo = getTableGeometry(spec.table);

    for (const pocketId of [0, 4]) {
      const p = geo.pockets[pocketId];
      const w = World.forVariant(variant);
      const xz = new Array<number>(spec.numBalls * 2).fill(0);
      const on = new Array<boolean>(spec.numBalls).fill(false);
      xz[2] = p.px - p.ux * 0.3;
      xz[3] = p.pz - p.uz * 0.3;
      on[1] = true;
      w.setLayout(xz, on);
      w.vel[3] = 2.0 * p.ux;
      w.vel[5] = 2.0 * p.uz;
      w.ang[3] = (2.0 * p.uz) / spec.table.ballR;
      w.ang[5] = (-2.0 * p.ux) / spec.table.ballR;
      w.state[1] = ST_MOVE;
      w.simulate(25);
      assert.equal(w.state[1], ST_POTTED, `${variant} pocket ${pocketId}`);
      assert.equal(w.events.find((e) => e.kind === EV_POT)?.b, pocketId);
    }

    const s = newFrame(42, 0, [0, 0], 1, { variant });
    const [cx, cz] = defaultCuePlacement(s);
    s.xz[0] = cx;
    s.xz[1] = cz;
    s.on[CUE] = true;

    const w1 = World.forVariant(variant);
    w1.setLayout(s.xz, s.on);
    assert.ok(w1.strike(level(spec.table.hl / 2 - cx, -cz, 6.5)));
    w1.simulate(45);

    const w2 = World.forVariant(variant);
    w2.setLayout(s.xz, s.on);
    assert.ok(w2.strike(level(spec.table.hl / 2 - cx, -cz, 6.5)));
    for (let i = 0; i < 400; i++) w2.step();
    const snap = w2.save();
    w2.simulate(45);

    const w3 = World.forVariant(variant);
    w3.restore(snap);
    w3.simulate(45);

    assert.equal(w2.hash(), w1.hash(), `${variant} deterministic replay`);
    assert.equal(w3.hash(), w1.hash(), `${variant} snapshot restore`);
    assert.ok(w1.events.filter((e) => e.kind === EV_BALL).length >= 5, `${variant} break splits pack`);

    for (let i = 0; i < spec.numBalls; i++) {
      if (w1.state[i] !== ST_REST) {
        assert.ok(w1.state[i] === ST_POTTED || w1.state[i] === ST_OFF);
        continue;
      }
      assert.equal(w1.pos[i * 3 + 1], spec.table.ballR);
      for (let j = i + 1; j < spec.numBalls; j++) {
        if (w1.state[j] !== ST_REST) continue;
        const d = Math.hypot(w1.pos[j * 3] - w1.pos[i * 3], w1.pos[j * 3 + 2] - w1.pos[i * 3 + 2]);
        assert.ok(d >= 2 * spec.table.ballR - 1e-7);
      }
    }
  }
});

test('cue placement zones and pool respot behave properly including foot-rail fallback', () => {
  const s = newFrame(9, 0, [0, 0], 1, { variant: 'chinese8' });
  const t = getVariant('chinese8').table;
  assert.equal(s.inHandZone, 'kitchen');
  assert.ok(validCuePlacement(s, t.lineX, 0));
  assert.ok(validCuePlacement(s, t.lineX - 0.1, 0.2));
  assert.ok(!validCuePlacement(s, t.lineX + 0.01, 0), 'cannot place in front of headstring on break');
  assert.ok(!validCuePlacement(s, -t.hl + 0.005, 0), 'too close to head rail');

  s.inHandZone = 'anywhere';
  assert.ok(validCuePlacement(s, 0.2, 0.2), 'ball-in-hand anywhere allows center table');
  assert.ok(!validCuePlacement(s, s.xz[8 * 2], s.xz[8 * 2 + 1]), 'cannot overlap object ball');
  assert.ok(!validCuePlacement(s, t.hl - 0.005, 0), 'cannot overlap foot cushion');

  const clear = activeState('chase9');
  for (let i = 1; i <= 9; i++) clear.on[i] = false;
  respotPool(clear, [9]);
  assert.equal(clear.on[9], true);
  assert.equal(clear.xz[9 * 2], t.hl / 2);
  assert.equal(clear.xz[9 * 2 + 1], 0);

  clear.on[1] = true;
  clear.xz[2] = t.hl / 2;
  clear.xz[3] = 0;
  clear.on[9] = false;
  respotPool(clear, [9]);
  assert.ok(clear.xz[9 * 2] > t.hl / 2 + 2 * t.ballR - 1e-4, 'shifted toward foot rail when foot spot occupied');
  assert.equal(clear.xz[9 * 2 + 1], 0);

  const packed = activeState('chinese8');
  for (let i = 1; i <= 15; i++) packed.on[i] = false;
  let ball = 1;
  for (let x = t.hl / 2; x <= t.hl - t.ballR && ball <= 14; x += 2 * t.ballR + 0.002) {
    packed.on[ball] = true;
    packed.xz[ball * 2] = x;
    packed.xz[ball * 2 + 1] = 0;
    ball++;
  }
  respotPool(packed, [15]);
  assert.equal(packed.on[15], true);
  assert.ok(packed.xz[15 * 2] < t.hl / 2 - 2 * t.ballR + 1e-4, 'walks toward -x when foot side is full');
});

test('Chinese 8-Ball break rules: dry <4 rails foul, golden 8 win, foul break respots 8, legal open break', () => {
  const start = activeState('chinese8');

  const weakBreak = applyShot(start, -1, poolOutcome(start, { firstHit: 1, breakRailCount: 3 }));
  assert.deepEqual(weakBreak.calls, [
    { k: 'foul', pts: 0, reason: 'breakFoul', to: 1 },
    { k: 'inHand', zone: 'kitchen' },
  ]);
  assert.equal(weakBreak.state.turn, 1);
  assert.equal(weakBreak.state.inHand, true);
  assert.equal(weakBreak.state.inHandZone, 'kitchen');
  assert.equal(weakBreak.state.on[CUE], false);

  const otherBreakFouls: readonly (readonly [FoulReason, Partial<ShotOutcome>])[] = [
    ['inOff', { firstHit: 1, breakRailCount: 4, cuePotted: true }],
    ['cueOff', { firstHit: 1, breakRailCount: 4, cueOff: true }],
    ['push', { firstHit: 1, breakRailCount: 4, push: true }],
    ['offTable', { firstHit: 1, breakRailCount: 4, off: [3] }],
    ['noHit', { firstHit: -1, breakRailCount: 0 }],
  ];
  for (const [reason, patch] of otherBreakFouls) {
    const foul = applyShot(start, -1, poolOutcome(start, patch));
    assert.deepEqual(
      foul.calls,
      [
        { k: 'foul', pts: 0, reason, to: 1 },
        { k: 'inHand', zone: 'kitchen' },
      ],
      `break foul '${reason}' grants kitchen ball-in-hand`,
    );
    assert.equal(foul.state.turn, 1);
    assert.equal(foul.state.inHand, true);
    assert.equal(foul.state.inHandZone, 'kitchen');
    assert.equal(foul.state.on[CUE], false);
  }

  const legalDry = applyShot(start, -1, poolOutcome(start, { firstHit: 1, breakRailCount: 4 }));
  assert.deepEqual(legalDry.calls, []);
  assert.equal(legalDry.state.turn, 1);
  assert.deepEqual(legalDry.state.suits, ['open', 'open']);

  const legalPot = applyShot(start, -1, poolOutcome(start, { firstHit: 1, potted: [3], breakRailCount: 2 }));
  assert.deepEqual(legalPot.calls, [{ k: 'pot', ball: 3, pts: 1 }]);
  assert.equal(legalPot.state.turn, 0);
  assert.deepEqual(legalPot.state.suits, ['open', 'open'], 'table stays open after break pot');

  const golden8 = applyShot(start, -1, poolOutcome(start, { firstHit: 1, potted: [8], breakRailCount: 2 }));
  assert.equal(golden8.state.phase, 'over');
  assert.equal(golden8.state.winner, 0);
  assert.deepEqual(golden8.state.frames, [1, 0]);

  const scratch8 = applyShot(start, -1, poolOutcome(start, { firstHit: 1, potted: [8], cuePotted: true, off: [2] }));
  assert.equal(scratch8.state.phase, 'play');
  assert.equal(scratch8.state.on[8], true, '8 respots on foul break');
  assert.equal(scratch8.state.on[2], true, 'off-table non-8 respots on break');
  assert.equal(scratch8.state.on[CUE], false);
  assert.equal(scratch8.state.inHand, true);
  assert.equal(scratch8.state.inHandZone, 'kitchen');
  assert.equal(scratch8.calls[0].k, 'foul');
  assert.deepEqual(scratch8.calls[1], { k: 'inHand', zone: 'kitchen' });
});

test('Chinese 8-Ball open table, suit claim, group play, early 8, scratch on 8, and legal 8 win', () => {
  let s = activeState('chinese8');
  s.shotNo = 1;

  const hit8Open = applyShot(s, -1, poolOutcome(s, { firstHit: 8 }));
  assert.deepEqual(hit8Open.calls[0], { k: 'foul', pts: 0, reason: 'wrongBall', to: 1 });
  assert.equal(hit8Open.state.inHandZone, 'anywhere');
  assert.equal(putBack(hit8Open.state), null);
  assert.equal(replaceBalls(hit8Open.state), null);

  const early8Open = applyShot(s, -1, poolOutcome(s, { firstHit: 1, potted: [8] }));
  assert.equal(early8Open.state.phase, 'over');
  assert.equal(early8Open.state.winner, 1);
  assert.deepEqual(early8Open.calls[0], { k: 'foul', pts: 0, reason: 'early8', to: 1 });

  const noRailOpen = applyShot(s, -1, poolOutcome(s, { firstHit: 2, cushionAfterFirstHit: false }));
  assert.deepEqual(noRailOpen.calls[0], { k: 'foul', pts: 0, reason: 'noRail', to: 1 });

  const claimed = applyShot(s, -1, poolOutcome(s, { firstHit: 11, potted: [11] }));
  assert.deepEqual(claimed.calls, [
    { k: 'pot', ball: 11, pts: 1 },
    { k: 'suit', seat: 0, suit: 'stripes' },
  ]);
  assert.deepEqual(claimed.state.suits, ['stripes', 'solids']);
  assert.deepEqual(claimed.state.scores, [1, 0]);
  assert.equal(claimed.state.turn, 0);
  assert.ok(ballsOn(claimed.state).every((b) => b >= 9 && b <= 15));

  s = claimed.state;
  const wrongGroup = applyShot(s, -1, poolOutcome(s, { firstHit: 2 }));
  assert.deepEqual(wrongGroup.calls[0], { k: 'foul', pts: 0, reason: 'wrongBall', to: 1 });

  const potOnlyOpp = applyShot(s, -1, poolOutcome(s, { firstHit: 9, potted: [2] }));
  assert.equal(potOnlyOpp.state.turn, 1, 'potting only opponent ball passes turn');
  assert.deepEqual(potOnlyOpp.state.scores, [1, 1]);

  const early8Group = applyShot(s, -1, poolOutcome(s, { firstHit: 9, potted: [9, 8] }));
  assert.equal(early8Group.state.phase, 'over');
  assert.equal(early8Group.state.winner, 1);
  assert.deepEqual(early8Group.calls[0], { k: 'foul', pts: 0, reason: 'early8', to: 1 });

  const onEight = activeState('chinese8');
  onEight.shotNo = 8;
  onEight.suits = ['solids', 'stripes'];
  for (let b = 1; b <= 7; b++) onEight.on[b] = false;
  assert.deepEqual(ballsOn(onEight), [8]);

  const regularFoulOn8 = applyShot(onEight, -1, poolOutcome(onEight, { firstHit: 8, cuePotted: true }));
  assert.equal(regularFoulOn8.state.phase, 'play', 'scratch without potting 8 is ball-in-hand, not loss');
  assert.equal(regularFoulOn8.state.inHandZone, 'anywhere');

  const scratchOn8 = applyShot(onEight, -1, poolOutcome(onEight, { firstHit: 8, potted: [8], cuePotted: true }));
  assert.equal(scratchOn8.state.phase, 'over');
  assert.equal(scratchOn8.state.winner, 1);
  assert.deepEqual(scratchOn8.calls[0], { k: 'foul', pts: 0, reason: 'scratchOn8', to: 1 });

  const win8 = applyShot(onEight, -1, poolOutcome(onEight, { firstHit: 8, potted: [8] }));
  assert.equal(win8.state.phase, 'over');
  assert.equal(win8.state.winner, 0);
  assert.deepEqual(win8.state.scores, [8, 0]);
  assert.deepEqual(win8.state.frames, [1, 0]);
  assert.equal(pointsRemaining(win8.state), 0);
});

test('Match.shoot enforces kitchen cue placement after a Chinese 8-Ball break foul and anywhere on later fouls', () => {
  const m = new Match(3, 42, { variant: 'chinese8' });
  const t = m.spec.table;
  const breakCue = defaultCuePlacement(m.state);
  const footX = t.hl / 2;

  const res = m.shoot(m.state.turn, strokeFor(m.state, footX - breakCue[0], -breakCue[1], 1.8, breakCue));
  assert.ok(res, 'soft break shot accepted');
  assert.equal(res.calls[0]?.k, 'foul');
  assert.equal(res.state.shotNo, 1);
  assert.equal(res.state.inHand, true);
  assert.equal(res.state.inHandZone, 'kitchen');

  assert.equal(
    m.shoot(res.state.turn, strokeFor(res.state, 1, 0, 2, [t.lineX + 0.05, 0])),
    null,
    'placement outside head string must be rejected after break foul',
  );

  const kitchenCue: [number, number] = [t.lineX - 0.05, 0];
  assert.ok(kitchenCue[0] <= t.lineX);
  const afterKitchen = m.shoot(res.state.turn, strokeFor(res.state, -1, 0, 1.0, kitchenCue));
  assert.ok(afterKitchen, 'legal placement behind head string must be accepted');
  assert.equal(afterKitchen.state.shotNo, 2);
  assert.equal(afterKitchen.calls[0]?.k, 'foul');
  assert.equal(afterKitchen.state.inHand, true);
  assert.equal(afterKitchen.state.inHandZone, 'anywhere');
  assert.deepEqual(afterKitchen.calls[1], { k: 'inHand', zone: 'anywhere' });
  assert.ok(
    validCuePlacement(afterKitchen.state, t.lineX + 0.05, 0),
    'subsequent foul on shotNo >= 1 allows placement anywhere on table',
  );
});

test('Chinese 8-Ball jump shots: legal across break/open/group/8-ball, other fouls still apply, and live Match jump succeeds', async (t) => {
  await t.test('applyShot permits legal jump shots on break, open table, and group play', () => {
    const start = activeState('chinese8');

    const breakDry = applyShot(start, -1, poolOutcome(start, { firstHit: 1, breakRailCount: 4, jump: true }));
    assert.deepEqual(breakDry.calls, []);
    assert.equal(breakDry.state.turn, 1);
    assert.equal(breakDry.state.inHand, false);

    const breakPot = applyShot(
      start,
      -1,
      poolOutcome(start, { firstHit: 1, potted: [3], breakRailCount: 2, jump: true }),
    );
    assert.deepEqual(breakPot.calls, [{ k: 'pot', ball: 3, pts: 1 }]);
    assert.equal(breakPot.state.turn, 0);
    assert.equal(breakPot.state.inHand, false);
    assert.deepEqual(breakPot.state.suits, ['open', 'open']);

    const open = activeState('chinese8');
    open.shotNo = 1;
    const claimed = applyShot(open, -1, poolOutcome(open, { firstHit: 2, potted: [2], jump: true }));
    assert.deepEqual(claimed.calls, [
      { k: 'pot', ball: 2, pts: 1 },
      { k: 'suit', seat: 0, suit: 'solids' },
    ]);
    assert.deepEqual(claimed.state.suits, ['solids', 'stripes']);
    assert.equal(claimed.state.turn, 0);
    assert.equal(claimed.state.inHand, false);

    const groupPot = applyShot(claimed.state, -1, poolOutcome(claimed.state, { firstHit: 3, potted: [3], jump: true }));
    assert.deepEqual(groupPot.calls, [{ k: 'pot', ball: 3, pts: 1 }]);
    assert.equal(groupPot.state.turn, 0);
    assert.equal(groupPot.state.inHand, false);
  });

  await t.test('applyShot permits legal jump shot potting the 8-ball to win cleanly', () => {
    const onEight = activeState('chinese8');
    onEight.shotNo = 8;
    onEight.suits = ['solids', 'stripes'];
    for (let b = 1; b <= 7; b++) onEight.on[b] = false;

    const win8 = applyShot(onEight, -1, poolOutcome(onEight, { firstHit: 8, potted: [8], jump: true }));
    assert.equal(win8.state.phase, 'over');
    assert.deepEqual(win8.calls, [
      { k: 'pot', ball: 8, pts: 1 },
      { k: 'frame', winner: 0 },
    ]);
    assert.equal(win8.state.winner, 0);
    assert.deepEqual(win8.state.frames, [1, 0]);
  });

  await t.test('applyShot still calls cueOff, offTable, noHit, wrongBall, and noRail fouls during a jump shot', () => {
    const group = activeState('chinese8');
    group.shotNo = 2;
    group.suits = ['solids', 'stripes'];

    const cases: readonly (readonly [FoulReason, Partial<ShotOutcome>])[] = [
      ['cueOff', { firstHit: 3, jump: true, cueOff: true }],
      ['offTable', { firstHit: 3, jump: true, off: [3] }],
      ['noHit', { firstHit: -1, jump: true }],
      ['wrongBall', { firstHit: 9, jump: true }],
      ['noRail', { firstHit: 3, jump: true, cushionAfterFirstHit: false }],
    ];
    for (const [reason, patch] of cases) {
      const foul = applyShot(group, -1, poolOutcome(group, patch));
      assert.deepEqual(
        foul.calls,
        [
          { k: 'foul', pts: 0, reason, to: 1 },
          { k: 'inHand', zone: 'anywhere' },
        ],
        `jump combined with ${reason} must still be called as '${reason}'`,
      );
      assert.equal(foul.state.turn, 1);
      assert.equal(foul.state.inHand, true);
      assert.equal(foul.state.inHandZone, 'anywhere');
    }
  });

  await t.test(
    'end-to-end Match jump shot clears obstructing stripe ball 9 and strikes solid ball 1 with zero fouls',
    () => {
      const spec = getVariant('chinese8');
      const s = activeState('chinese8');
      s.shotNo = 1;
      s.suits = ['solids', 'stripes'];
      s.turn = 0;
      s.on.fill(false);
      s.on[CUE] = true;
      s.on[1] = true;
      s.on[8] = true;
      s.on[9] = true;
      s.xz[0] = -0.8;
      s.xz[1] = 0;
      s.xz[9 * 2] = -0.55;
      s.xz[9 * 2 + 1] = 0;
      s.xz[1 * 2] = 0.7;
      s.xz[1 * 2 + 1] = 0;
      s.xz[8 * 2] = -0.5;
      s.xz[8 * 2 + 1] = 0.4;

      const elev = (40 * Math.PI) / 180;
      const jumpCmd: ShotCmd = {
        shot: { dx: 1, dz: 0, ec: Math.cos(elev), es: Math.sin(elev), oa: 0, ob: 0, speed: 2.8 },
        nominated: -1,
        cue: null,
      };

      const probe = World.forVariant('chinese8');
      assert.ok(startShot(probe, s, jumpCmd), 'steeply elevated jump command is physically valid');
      let maxYOverObs = 0;
      while (probe.moving) {
        probe.step();
        if (Math.abs(probe.pos[0] - -0.55) < 0.015 && probe.pos[1] > maxYOverObs) {
          maxYOverObs = probe.pos[1];
        }
      }
      assert.ok(
        maxYOverObs > 3 * spec.table.ballR,
        `cue ball must clear obstructing ball 9 vertically (y=${maxYOverObs}, need >${3 * spec.table.ballR})`,
      );
      assert.ok(
        probe.events.some((ev) => ev.kind === EV_JUMP && ev.b === 9),
        'physics trajectory must register a jump over ball 9',
      );
      assert.ok(
        !probe.events.some((ev) => ev.kind === EV_BALL && (ev.a === 9 || ev.b === 9)),
        'cue ball must not contact obstructing ball 9',
      );
      assert.ok(
        probe.events.some((ev) => ev.kind === EV_BALL && ev.a === CUE && ev.b === 1),
        'cue ball must strike solid target ball 1',
      );
      assert.equal(probe.state[CUE], ST_REST, 'cue ball remains on table');
      assert.equal(probe.state[1], ST_REST, 'target ball 1 remains on table');

      const m = new Match(3, 7, { variant: 'chinese8' });
      m.state = s;
      const res = m.shoot(0, jumpCmd);
      assert.ok(res, 'Match.shoot accepts jump shot');
      assert.deepEqual(
        [res.state.xz[9 * 2], res.state.xz[9 * 2 + 1]],
        [-0.55, 0],
        'obstructing stripe ball 9 remains stationary',
      );
      assert.ok(
        Math.hypot(res.state.xz[1 * 2] - 0.7, res.state.xz[1 * 2 + 1]) > 0.1,
        'solid target ball 1 moves after being struck',
      );
      assert.equal(res.state.on[1], true);
      assert.deepEqual(res.calls, [], 'legal jump shot in Chinese 8-Ball produces zero fouls');
      assert.equal(res.state.inHand, false);
      assert.equal(res.state.on[CUE], true);
      assert.equal(res.state.turn, 1);
    },
  );
});

test('Chase-Score 9/6/4 rules: break thresholds, golden ball, big gold, small gold, standard 3P payout, fouls and 3-foul loss', () => {
  for (const [variant, minRails, money] of [
    ['chase9', 4, 9],
    ['chase6', 3, 6],
    ['chase4', 2, 4],
  ] as const) {
    const s = activeState(variant, 3);
    assert.deepEqual(ballsOn(s), [1]);

    const shortBreak = applyShot(s, -1, poolOutcome(s, { firstHit: 1, breakRailCount: minRails - 1 }));
    assert.equal(shortBreak.calls[0].k, 'chaseFoul');
    if (shortBreak.calls[0].k === 'chaseFoul') {
      assert.equal(shortBreak.calls[0].reason, 'breakFoul');
      assert.equal(shortBreak.calls[0].offender, 0);
      assert.equal(shortBreak.calls[0].to, 1);
      assert.equal(shortBreak.calls[0].pts, 1);
    }
    assert.deepEqual(shortBreak.state.scores, [-1, 1, 0]);
    assert.equal(shortBreak.state.inHandZone, 'anywhere');

    const okBreak = applyShot(s, -1, poolOutcome(s, { firstHit: 1, breakRailCount: minRails }));
    assert.deepEqual(okBreak.calls, []);
    assert.equal(okBreak.state.turn, 1);

    const gold = applyShot(s, -1, poolOutcome(s, { firstHit: 1, potted: [money] }));
    assert.equal(gold.state.phase, 'over');
    assert.equal(gold.state.lastChaseKind, 'goldenBall');
    assert.deepEqual(gold.state.lastDeltas, [20, -10, -10]);
    assert.deepEqual(gold.state.scores, [20, -10, -10]);
    assert.equal(
      gold.state.scores.reduce((a, b) => a + b, 0),
      0,
    );
  }

  const s2 = activeState('chase9', 2);
  const g2 = applyShot(s2, -1, poolOutcome(s2, { firstHit: 1, potted: [9] }));
  assert.deepEqual(g2.state.scores, [10, -10]);

  let big = activeState('chase4', 3);
  big = applyShot(big, -1, poolOutcome(big, { firstHit: 1, potted: [1, 2, 3] })).state;
  assert.equal(big.turn, 0);
  assert.equal(big.turnChanges, 0);
  assert.deepEqual(ballsOn(big), [4]);
  const bigWin = applyShot(big, -1, poolOutcome(big, { firstHit: 4, potted: [4] }));
  assert.equal(bigWin.state.lastChaseKind, 'bigGold');
  assert.deepEqual(bigWin.state.scores, [20, -10, -10]);

  let small = activeState('chase4', 3);
  small = applyShot(small, -1, poolOutcome(small, { firstHit: 1, breakRailCount: 2 })).state;
  assert.equal(small.turn, 1);
  assert.equal(small.turnChanges, 1);
  small = applyShot(small, -1, poolOutcome(small, { firstHit: 1, potted: [1, 2, 3] })).state;
  const smallWin = applyShot(small, -1, poolOutcome(small, { firstHit: 4, potted: [4] }));
  assert.equal(smallWin.state.lastChaseKind, 'smallGold');
  assert.deepEqual(smallWin.state.scores, [-7, 14, -7]);

  let notSmall = activeState('chase6', 3);
  notSmall = applyShot(notSmall, -1, poolOutcome(notSmall, { firstHit: 1, potted: [1, 2, 3] })).state;
  notSmall = applyShot(notSmall, -1, poolOutcome(notSmall, { firstHit: 4 })).state;
  assert.equal(notSmall.turn, 1);
  assert.equal(notSmall.turnChanges, 1);
  notSmall = applyShot(notSmall, -1, poolOutcome(notSmall, { firstHit: 4, potted: [4, 5] })).state;
  const stdInstead = applyShot(notSmall, -1, poolOutcome(notSmall, { firstHit: 6, potted: [6] }));
  assert.equal(stdInstead.state.lastChaseKind, 'standard');
  assert.deepEqual(stdInstead.state.scores, [-4, 4, 0]);

  for (const winner of [0, 1, 2]) {
    const st = activeState('chase4', 3);
    st.shotNo = 4;
    st.turn = winner;
    st.turnChanges = 3;
    st.on[1] = false;
    st.on[2] = false;
    st.on[3] = false;
    const res = applyShot(st, -1, poolOutcome(st, { firstHit: 4, potted: [4] }));
    const prevSeat = (winner + 2) % 3;
    const expected = [0, 0, 0];
    expected[winner] = 4;
    expected[prevSeat] = -4;
    assert.deepEqual(res.state.scores, expected, `3P standard win by seat ${winner}`);
    assert.equal(res.state.lastChaseKind, 'standard');
  }

  let f = activeState('chase6', 3);
  f.shotNo = 2;
  const f1 = applyShot(f, -1, poolOutcome(f, { firstHit: 2, potted: [6], off: [3] }));
  assert.equal(f1.state.on[6], true, 'money ball respots on foul');
  assert.equal(f1.state.on[3], true, 'off-table ball respots on foul');
  assert.deepEqual(f1.state.scores, [-1, 1, 0]);
  assert.deepEqual(f1.state.consecFouls, [1, 0, 0]);

  f = f1.state;
  f.turn = 0;
  f = applyShot(f, -1, poolOutcome(f, { firstHit: 2 })).state;
  assert.deepEqual(f.consecFouls, [2, 0, 0]);
  f.turn = 0;
  const reset = applyShot(f, -1, poolOutcome(f, { firstHit: 1 }));
  assert.deepEqual(reset.state.consecFouls, [0, 0, 0], 'fair shot resets consecutive fouls');

  f = reset.state;
  for (let k = 0; k < 2; k++) {
    f.turn = 0;
    f = applyShot(f, -1, poolOutcome(f, { firstHit: 2 })).state;
  }
  f.turn = 0;
  const third = applyShot(f, -1, poolOutcome(f, { firstHit: 2 }));
  assert.equal(third.state.phase, 'over');
  assert.equal(third.state.winner, 1);
  assert.equal(third.state.lastChaseKind, 'threeFouls');
  assert.deepEqual(third.state.lastDeltas, [-4, 4, 0]);
  assert.equal(
    third.state.scores.reduce((a, b) => a + b, 0),
    0,
  );
});

test('3P Chase-Score Match carries scores, lets winner break next, plays tiebreak rack, and stays zero-sum', () => {
  assert.throws(() => new Match(3, 1, { variant: 'chinese8', playerCount: 3 }), RangeError);
  const m = new Match(3, 19, { variant: 'chase4', playerCount: 3 });
  assert.equal(m.playerCount, 3);
  assert.equal(m.spec.id, 'chase4');
  assert.equal(m.state.scores.length, 3);
  assert.equal(m.winner, -1);

  const r1 = m.concede(0);
  assert.ok(r1);
  assert.deepEqual(r1.state.scores, [-4, 4, 0]);
  assert.equal(r1.state.winner, 1);
  assert.equal(m.winner, -1);

  const rack2 = m.next();
  assert.ok(rack2);
  assert.equal(rack2.frameNo, 2);
  assert.equal(rack2.turn, 1, 'rack winner breaks next');
  assert.deepEqual(rack2.scores, [-4, 4, 0], 'scores carry over');
  assert.equal(
    rack2.scores.reduce((a, b) => a + b, 0),
    0,
  );

  m.concede(1);
  assert.deepEqual(m.state.scores, [-4, 0, 4]);
  const rack3 = m.next();
  assert.ok(rack3);
  assert.equal(rack3.turn, 2);

  m.concede(2);
  assert.deepEqual(m.state.scores, [0, 0, 0]);
  assert.equal(m.winner, -1, 'tied top score triggers tiebreak rack');

  const tiebreak = m.next();
  assert.ok(tiebreak);
  assert.equal(tiebreak.frameNo, 4);
  assert.equal(tiebreak.turn, 0);

  m.concede(1);
  assert.deepEqual(m.state.scores, [0, -4, 4]);
  assert.equal(m.winner, 2);

  const rematch = m.next();
  assert.ok(rematch);
  assert.equal(rematch.frameNo, 1);
  assert.deepEqual(rematch.scores, [0, 0, 0]);
  assert.deepEqual(rematch.frames, [0, 0, 0]);
});

test('Match enforces live cushion-after-contact, touching-ball away to rail, and deterministic pool replay', () => {
  const mNoRail = new Match(3, 7, { variant: 'chase4', playerCount: 2 });
  const s = activeState('chase4', 2);
  s.shotNo = 1;
  s.on.fill(false);
  s.on[CUE] = true;
  s.on[1] = true;
  s.on[4] = true;
  s.xz[0] = -0.3;
  s.xz[1] = 0;
  s.xz[2] = 0;
  s.xz[3] = 0;
  s.xz[8] = -0.8;
  s.xz[9] = 0.4;
  mNoRail.state = s;

  const soft = mNoRail.shoot(0, strokeFor(s, 1, 0, 0.35));
  assert.ok(soft);
  assert.equal(soft.calls[0].k, 'chaseFoul');
  if (soft.calls[0].k === 'chaseFoul') assert.equal(soft.calls[0].reason, 'noRail');

  const mTouch = new Match(3, 7, { variant: 'chase4', playerCount: 2 });
  const st = activeState('chase4', 2);
  const r = getVariant('chase4').table.ballR;
  st.shotNo = 1;
  st.on.fill(false);
  st.on[CUE] = true;
  st.on[1] = true;
  st.on[4] = true;
  st.xz[0] = -0.35;
  st.xz[1] = 0;
  st.xz[2] = -0.35 + 2 * r + 0.00005;
  st.xz[3] = 0;
  st.xz[8] = -0.8;
  st.xz[9] = -0.3;
  mTouch.state = st;

  const away = mTouch.shoot(0, strokeFor(st, 0, 1, 1.8));
  assert.ok(away);
  assert.deepEqual(away.calls, [], 'playing away from touching lowest ball to a cushion is legal');
  assert.equal(away.state.turn, 1);

  for (const variant of ['chinese8', 'chase9'] as const) {
    const m = new Match(3, 77, { variant });
    const world = World.forVariant(variant);
    const cur = m.state;
    const cue = defaultCuePlacement(cur);
    const footX = m.spec.table.hl / 2;
    const cmd = strokeFor(cur, footX - cue[0], -cue[1], 5.5, cue);
    const res = m.shoot(cur.turn, cmd);
    assert.ok(res, `${variant} break accepted`);

    const wireState: GameState = JSON.parse(JSON.stringify(cur));
    const wireCmd: ShotCmd = JSON.parse(JSON.stringify(cmd));
    assert.ok(startShot(world, wireState, wireCmd));
    let steps = 0;
    while (world.moving && steps < MAX_SHOT_STEPS) {
      world.step();
      steps++;
    }
    assert.equal(world.hash(), res.hash, `${variant} wire replay hash matches`);
  }
});

test('3-player Lobby handles creation, incremental joins, pose broadcast, rejoin, all-ready next, and validation', () => {
  const clock = { now: 1_000_000 };
  const lobby = new Lobby(() => clock.now);
  const a = new Peer();
  const b = new Peer();
  const c = new Peer();
  const d = new Peer();

  lobby.handle(a, JSON.stringify({ t: 'create', v: PROTOCOL, name: 'A', bestOf: 3, variant: 'carom' }));
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'A', bestOf: 3, variant: 'snooker', playerCount: 3 });
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'A', bestOf: 3, variant: 'chinese8', playerCount: 3 });
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'A', bestOf: 3, variant: 'snooker', playerCount: 4 });
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'A', bestOf: 3, variant: 'chinese8', playerCount: 4 });
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'A', bestOf: 3, variant: 'cards', playerCount: 4 });
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });
  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'A', bestOf: 3, variant: 'chase9', playerCount: 5 });
  assert.deepEqual(a.take('error'), { t: 'error', code: 'bad' });

  say(lobby, a, { t: 'create', v: PROTOCOL, name: '甲', bestOf: 3, variant: 'chase9', playerCount: 3 });
  const rA0 = a.take('room');
  assert.equal(rA0.variant, 'chase9');
  assert.equal(rA0.playerCount, 3);
  assert.equal(rA0.seat, 0);
  assert.equal(rA0.state, null);
  assert.equal(rA0.players.length, 3);

  say(lobby, b, { t: 'join', v: PROTOCOL, name: '乙', code: rA0.code });
  const rB0 = b.take('room');
  assert.equal(rB0.seat, 1);
  assert.equal(rB0.state, null);
  assert.equal(rB0.variant, 'chase9');
  assert.equal(rB0.playerCount, 3);
  const pAfterB = a.take('players');
  assert.deepEqual(
    pAfterB.players.map((p) => p.name),
    ['甲', '乙', ''],
  );
  assert.equal(b.take('players').players.length, 3);

  say(lobby, c, { t: 'join', v: PROTOCOL, name: '丙', code: rA0.code });
  const rA1 = a.take('room');
  const rB1 = b.take('room');
  const rC1 = c.take('room');
  assert.ok(rA1.state && rB1.state && rC1.state);
  assert.deepEqual(rA1.state, rB1.state);
  assert.deepEqual(rA1.state, rC1.state);
  assert.equal(rC1.seat, 2);
  assert.equal(rC1.state.variant, 'chase9');
  assert.equal(rC1.state.playerCount, 3);

  say(lobby, d, { t: 'join', v: PROTOCOL, name: '丁', code: rA0.code });
  assert.deepEqual(d.take('error'), { t: 'error', code: 'full' });

  const pose: Pose = {
    m: 1,
    ex: 0,
    ey: 1.5,
    ez: 1.8,
    cx: -0.6,
    cz: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0.05,
  };
  say(lobby, b, { t: 'pose', p: pose });
  assert.deepEqual(a.take('pose'), { t: 'pose', seat: 1, p: pose });
  assert.deepEqual(c.take('pose'), { t: 'pose', seat: 1, p: pose });
  assert.equal(b.inbox.length, 0);

  const strikerPeer = [a, b, c][rA1.state.turn];
  const badNom = strokeFor(rA1.state, 1, 0, 2, defaultCuePlacement(rA1.state));
  badNom.nominated = 10;
  assert.equal(isShotCmd(badNom, 10), false);
  say(lobby, strikerPeer, { t: 'shoot', cmd: badNom });
  assert.equal(strikerPeer.take('reject').state?.shotNo, 0);

  lobby.drop(c);
  assert.deepEqual(
    a.take('players').players.map((p) => p.online),
    [true, true, false],
  );
  assert.deepEqual(
    b.take('players').players.map((p) => p.online),
    [true, true, false],
  );
  const c2 = new Peer();
  say(lobby, c2, { t: 'rejoin', v: PROTOCOL, code: rA0.code, token: rC1.token });
  assert.equal(c2.take('room').seat, 2);
  assert.deepEqual(
    a.take('players').players.map((p) => p.online),
    [true, true, true],
  );
  assert.deepEqual(
    b.take('players').players.map((p) => p.online),
    [true, true, true],
  );

  say(lobby, a, { t: 'concede' });
  a.take('update');
  b.take('update');
  c2.take('update');

  say(lobby, a, { t: 'next' });
  a.take('players');
  b.take('players');
  c2.take('players');
  assert.ok(!a.inbox.some((m) => m.t === 'frame'));

  say(lobby, b, { t: 'next' });
  a.take('players');
  b.take('players');
  c2.take('players');
  assert.ok(!a.inbox.some((m) => m.t === 'frame'));

  say(lobby, c2, { t: 'next' });
  const fA = a.take('frame');
  const fB = b.take('frame');
  const fC = c2.take('frame');
  assert.equal(fA.state.frameNo, 2);
  assert.deepEqual(fA.state, fB.state);
  assert.deepEqual(fA.state, fC.state);
  assert.deepEqual(
    a.take('players').players.map((p) => p.ready),
    [false, false, false],
  );
});

test('3-player chase9 Lobby supports spectators across waiting, all-seat poses/shots, and non-blocking next readiness', () => {
  const clock = { now: 1_000_000 };
  const lobby = new Lobby(() => clock.now);
  const a = new Peer();
  const b = new Peer();
  const c = new Peer();
  const spec = new Peer();

  say(lobby, a, { t: 'create', v: PROTOCOL, name: '甲', bestOf: 3, variant: 'chase9', playerCount: 3 });
  const rA0 = a.take('room');
  assert.equal(rA0.role, 'player');

  say(lobby, spec, { t: 'spectate', v: PROTOCOL, name: '观赛员', code: rA0.code });
  const specWait = spec.take('room');
  assert.equal(specWait.role, 'spectator');
  assert.equal(specWait.seat, null);
  assert.equal(specWait.variant, 'chase9');
  assert.equal(specWait.playerCount, 3);
  assert.equal(specWait.state, null);
  assert.deepEqual(a.take('spectators').spectators, [{ name: '观赛员' }]);

  say(lobby, b, { t: 'join', v: PROTOCOL, name: '乙', code: rA0.code });
  b.take('room');
  a.take('players');
  b.take('players');
  assert.deepEqual(
    spec.take('players').players.map((p) => p.name),
    ['甲', '乙', ''],
  );

  say(lobby, c, { t: 'join', v: PROTOCOL, name: '丙', code: rA0.code });
  const rA1 = a.take('room');
  b.take('room');
  c.take('room');
  const specStart = spec.take('room');
  assert.equal(specStart.role, 'spectator');
  assert.ok(rA1.state && specStart.state);
  assert.deepEqual(specStart.state, rA1.state);

  const pose: Pose = {
    m: 1,
    ex: 0,
    ey: 1.5,
    ez: 1.8,
    cx: -0.6,
    cz: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0.05,
  };
  for (const [seatIdx, peer] of [a, b, c].entries()) {
    say(lobby, peer, { t: 'pose', p: pose });
    assert.deepEqual(spec.take('pose'), { t: 'pose', seat: seatIdx, p: pose });
  }
  a.inbox.length = 0;
  b.inbox.length = 0;
  c.inbox.length = 0;

  const strikerSeat = rA1.state.turn;
  const strikerPeer = [a, b, c][strikerSeat];
  const breakCmd = strokeFor(rA1.state, 1, 0, 2.2, defaultCuePlacement(rA1.state));
  say(lobby, strikerPeer, { t: 'shoot', cmd: breakCmd });
  const shotSeen = spec.take('shot');
  assert.equal(shotSeen.seat, strikerSeat);
  assert.equal(shotSeen.result.state.shotNo, 1);

  say(lobby, a, { t: 'concede' });
  const over = spec.take('update');
  assert.equal(over.state.phase, 'over');

  say(lobby, spec, { t: 'next' });
  assert.equal(spec.take('reject').state?.phase, 'over');

  say(lobby, a, { t: 'next' });
  say(lobby, b, { t: 'next' });
  assert.ok(!spec.inbox.some((m) => m.t === 'frame'));
  say(lobby, c, { t: 'next' });

  const rack2 = spec.take('frame');
  assert.equal(rack2.state.frameNo, 2);
  assert.equal(rack2.state.playerCount, 3);
});

test('JOY Gold Leg unifies 9ft table specs and drops firm pocket shots cleanly with impact speed', () => {
  const c8 = TABLE_SPECS.chinese8_9;
  const p9 = TABLE_SPECS.pool9;
  assert.equal(c8.legCount, 6);
  assert.equal(p9.legCount, 6);
  assert.equal(c8.clothTheme, 'chineseGreen');
  assert.equal(p9.clothTheme, 'chineseGreen');
  assert.equal(p9.maxCueSpeed, c8.maxCueSpeed);
  assert.deepEqual(p9.corner, c8.corner);
  assert.deepEqual(p9.middle, c8.middle);

  for (const variant of ['chinese8', 'chase9'] as const) {
    const spec = getVariant(variant);
    const geo = getTableGeometry(spec.table);
    for (const pocketId of [0, 4]) {
      const p = geo.pockets[pocketId];
      for (const angleDeg of [0, 15, 25]) {
        const rad = (angleDeg * Math.PI) / 180;
        const dx = p.ux * Math.cos(rad) - p.uz * Math.sin(rad);
        const dz = p.ux * Math.sin(rad) + p.uz * Math.cos(rad);
        for (const speed of [1.2, 3.5, 6.5]) {
          const w = World.forVariant(variant);
          const xz = new Array<number>(spec.numBalls * 2).fill(0);
          const on = new Array<boolean>(spec.numBalls).fill(false);
          xz[2] = p.px - dx * 0.35;
          xz[3] = p.pz - dz * 0.35;
          on[1] = true;
          w.setLayout(xz, on);
          w.vel[3] = speed * dx;
          w.vel[5] = speed * dz;
          w.ang[3] = (speed * dz) / spec.table.ballR;
          w.ang[5] = (-speed * dx) / spec.table.ballR;
          w.state[1] = ST_MOVE;
          w.simulate(25);
          assert.equal(w.state[1], ST_POTTED, `${variant} pocket ${pocketId} @ ${angleDeg}deg ${speed}m/s`);
          const potEv = w.events.find((e) => e.kind === EV_POT);
          assert.ok(potEv && potEv.b === pocketId && potEv.speed > 0.2, `${variant} EV_POT captures drop speed`);
        }
      }
    }
  }
});

test('4-player Chase-Score 9/6/4 rules and Match: goldenBall, bigGold, smallGold, standard wins, fouls, 3-foul, concede, carry, tiebreak', () => {
  for (const [variant, minRails, money] of [
    ['chase9', 4, 9],
    ['chase6', 3, 6],
    ['chase4', 2, 4],
  ] as const) {
    assert.ok(getVariant(variant).supportedPlayers.includes(4));
    const s = activeState(variant, 4);
    assert.equal(s.scores.length, 4);
    assert.deepEqual(ballsOn(s), [1]);

    const shortBreak = applyShot(s, -1, poolOutcome(s, { firstHit: 1, breakRailCount: minRails - 1 }));
    assert.equal(shortBreak.calls[0].k, 'chaseFoul');
    assert.deepEqual(shortBreak.state.scores, [-1, 1, 0, 0]);
    assert.equal(shortBreak.state.turn, 1);

    const gold = applyShot(s, -1, poolOutcome(s, { firstHit: 1, potted: [money] }));
    assert.equal(gold.state.phase, 'over');
    assert.equal(gold.state.lastChaseKind, 'goldenBall');
    assert.deepEqual(gold.state.lastDeltas, [30, -10, -10, -10]);
    assert.deepEqual(gold.state.scores, [30, -10, -10, -10]);
    assert.equal(
      gold.state.scores.reduce((a, b) => a + b, 0),
      0,
    );
  }

  let big = activeState('chase4', 4);
  big = applyShot(big, -1, poolOutcome(big, { firstHit: 1, potted: [1, 2, 3] })).state;
  const bigWin = applyShot(big, -1, poolOutcome(big, { firstHit: 4, potted: [4] }));
  assert.equal(bigWin.state.lastChaseKind, 'bigGold');
  assert.deepEqual(bigWin.state.scores, [30, -10, -10, -10]);
  assert.equal(
    bigWin.state.scores.reduce((a, b) => a + b, 0),
    0,
  );

  let small = activeState('chase4', 4);
  small = applyShot(small, -1, poolOutcome(small, { firstHit: 1, breakRailCount: 2 })).state;
  assert.equal(small.turn, 1);
  small = applyShot(small, -1, poolOutcome(small, { firstHit: 1, potted: [1, 2, 3] })).state;
  const smallWin = applyShot(small, -1, poolOutcome(small, { firstHit: 4, potted: [4] }));
  assert.equal(smallWin.state.lastChaseKind, 'smallGold');
  assert.deepEqual(smallWin.state.scores, [-7, 21, -7, -7]);
  assert.equal(
    smallWin.state.scores.reduce((a, b) => a + b, 0),
    0,
  );

  for (const winner of [0, 1, 2, 3]) {
    const st = activeState('chase4', 4);
    st.shotNo = 4;
    st.turn = winner;
    st.turnChanges = 4;
    st.on[1] = false;
    st.on[2] = false;
    st.on[3] = false;
    const res = applyShot(st, -1, poolOutcome(st, { firstHit: 4, potted: [4] }));
    const upstream = (winner + 3) % 4;
    const expected = [0, 0, 0, 0];
    expected[winner] = 4;
    expected[upstream] = -4;
    assert.deepEqual(res.state.scores, expected, `4P standard win by seat ${winner}`);
    assert.equal(res.state.lastChaseKind, 'standard');
    assert.equal(
      res.state.scores.reduce((a, b) => a + b, 0),
      0,
    );
  }

  let foulState = activeState('chase6', 4);
  foulState.shotNo = 3;
  foulState.turn = 3;
  const foulRes = applyShot(foulState, -1, poolOutcome(foulState, { firstHit: 2 }));
  assert.deepEqual(foulRes.state.scores, [1, 0, 0, -1]);
  assert.equal(foulRes.state.turn, 0, 'foul wraps from seat 3 to seat 0');

  foulState = foulRes.state;
  foulState.turn = 3;
  foulState = applyShot(foulState, -1, poolOutcome(foulState, { firstHit: 2 })).state;
  foulState.turn = 3;
  const threeFoul = applyShot(foulState, -1, poolOutcome(foulState, { firstHit: 2 }));
  assert.equal(threeFoul.state.phase, 'over');
  assert.equal(threeFoul.state.winner, 0);
  assert.equal(threeFoul.state.lastChaseKind, 'threeFouls');
  assert.deepEqual(threeFoul.state.lastDeltas, [4, 0, 0, -4]);
  assert.equal(
    threeFoul.state.scores.reduce((a, b) => a + b, 0),
    0,
  );

  const m = new Match(3, 29, { variant: 'chase9', playerCount: 4 });
  assert.equal(m.playerCount, 4);
  assert.equal(m.state.scores.length, 4);

  const r1 = m.concede(0);
  assert.ok(r1);
  assert.deepEqual(r1.state.scores, [-4, 4, 0, 0]);
  assert.equal(r1.state.winner, 1);

  const rack2 = m.next();
  assert.ok(rack2);
  assert.equal(rack2.frameNo, 2);
  assert.equal(rack2.turn, 1, 'rack winner breaks next');
  assert.deepEqual(rack2.scores, [-4, 4, 0, 0], 'scores carry across racks');

  m.concede(1);
  assert.deepEqual(m.state.scores, [-4, 0, 4, 0]);
  const rack3 = m.next();
  assert.ok(rack3);
  assert.equal(rack3.turn, 2);

  m.concede(0);
  assert.deepEqual(m.state.scores, [-8, 4, 4, 0]);
  assert.equal(m.winner, -1, 'two of four tied for 1st triggers tiebreak rack');

  const tb = m.next();
  assert.ok(tb);
  assert.equal(tb.frameNo, 4);
  m.concede(1);
  assert.deepEqual(m.state.scores, [-8, 0, 8, 0]);
  assert.equal(m.winner, 2);
  assert.equal(
    m.state.scores.reduce((a, b) => a + b, 0),
    0,
  );
});

test('4-player Chase Lobby handles 1..4 joins, 5th full reject, pose/presence broadcast, and spectator non-blocking next', () => {
  const clock = { now: 1_000_000 };
  const lobby = new Lobby(() => clock.now);
  const p0 = new Peer();
  const p1 = new Peer();
  const p2 = new Peer();
  const p3 = new Peer();
  const p4 = new Peer();
  const spec = new Peer();

  say(lobby, p0, { t: 'create', v: PROTOCOL, name: '甲', bestOf: 3, variant: 'chase9', playerCount: 4 });
  const r0 = p0.take('room');
  assert.equal(r0.variant, 'chase9');
  assert.equal(r0.playerCount, 4);
  assert.equal(r0.players.length, 4);
  assert.equal(r0.state, null);

  say(lobby, spec, { t: 'spectate', v: PROTOCOL, name: '观赛员', code: r0.code });
  assert.equal(spec.take('room').state, null);

  say(lobby, p1, { t: 'join', v: PROTOCOL, name: '乙', code: r0.code });
  assert.equal(p1.take('room').state, null);

  say(lobby, p2, { t: 'join', v: PROTOCOL, name: '丙', code: r0.code });
  assert.equal(p2.take('room').state, null);
  p0.inbox.length = 0;
  p1.inbox.length = 0;
  p2.inbox.length = 0;
  spec.inbox.length = 0;

  say(lobby, p3, { t: 'join', v: PROTOCOL, name: '丁', code: r0.code });
  const s0 = p0.take('room');
  const s1 = p1.take('room');
  const s2 = p2.take('room');
  const s3 = p3.take('room');
  const sSpec = spec.take('room');
  assert.ok(s0.state && s1.state && s2.state && s3.state && sSpec.state);
  assert.equal(s3.seat, 3);
  assert.equal(s0.state.playerCount, 4);
  assert.deepEqual(sSpec.state, s0.state);

  say(lobby, p4, { t: 'join', v: PROTOCOL, name: '戊', code: r0.code });
  assert.deepEqual(p4.take('error'), { t: 'error', code: 'full' });

  const pose: Pose = {
    m: 1,
    ex: 0,
    ey: 1.5,
    ez: 1.8,
    cx: -0.6,
    cz: 0,
    dx: 1,
    dz: 0,
    el: 0.04,
    oa: 0,
    ob: 0,
    pull: 0.05,
  };
  say(lobby, p1, { t: 'pose', p: pose });
  assert.deepEqual(p0.take('pose'), { t: 'pose', seat: 1, p: pose });
  assert.deepEqual(p2.take('pose'), { t: 'pose', seat: 1, p: pose });
  assert.deepEqual(p3.take('pose'), { t: 'pose', seat: 1, p: pose });
  assert.deepEqual(spec.take('pose'), { t: 'pose', seat: 1, p: pose });
  assert.equal(p1.inbox.length, 0);

  say(lobby, p0, {
    t: 'presence',
    p: {
      m: 'standing',
      x: -2.1,
      z: 0.4,
      yaw: 0.2,
      ey: 1.5,
      cx: -0.6,
      cz: 0,
      dx: 1,
      dz: 0,
      el: 0.04,
      oa: 0,
      ob: 0,
      pull: 0,
    },
  });
  assert.equal(p1.take('presence').seat, 0);
  assert.equal(p2.take('presence').seat, 0);
  assert.equal(p3.take('presence').seat, 0);
  assert.equal(spec.take('presence').seat, 0);

  say(lobby, p0, { t: 'concede' });
  assert.equal(spec.take('update').state.phase, 'over');

  say(lobby, p0, { t: 'next' });
  say(lobby, p1, { t: 'next' });
  say(lobby, p2, { t: 'next' });
  assert.ok(!spec.inbox.some((m) => m.t === 'frame'), 'rack waits until all 4 players ready');

  say(lobby, p3, { t: 'next' });
  const rack2 = spec.take('frame');
  assert.equal(rack2.state.frameNo, 2);
  assert.equal(rack2.state.playerCount, 4);
});
