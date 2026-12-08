import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  BALL_R,
  BAULK_X,
  BLACK,
  CUE,
  HL,
  HW,
  NUM_BALLS,
  PHYS,
  RED_FIRST,
  RED_LAST,
  SPOTS,
  YELLOW,
} from '../shared/constants.ts';
import { MAX_ELEVATION, cueClear, cueClearDir, minElevation } from '../shared/cue.ts';
import { MAX_SHOT_STEPS, Match, isShotCmd, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { World } from '../shared/physics.ts';
import { ballsOn, defaultCuePlacement, makeRng, newFrame, redsLeft } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';

/** A stroke from where the cue ball is (or from `cue` when in hand) in direction (dx, dz), cue as low as it goes. */
function stroke(
  s: GameState,
  dx: number,
  dz: number,
  speed: number,
  cue: [number, number] | null = null,
  nominated = -1,
  ob = 0,
): ShotCmd {
  const xz = s.xz.slice();
  if (cue) [xz[0], xz[1]] = cue;
  const el = minElevation(xz, s.on, dx, dz, 0, ob);
  return { shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob, speed }, nominated, cue };
}

/** A frame with just the cue ball, one red and the colours, seat 0 to play. */
function sparse(cue: [number, number], red: [number, number]): GameState {
  const s = newFrame(1, 0, [0, 0], 1);
  for (let i = RED_FIRST + 1; i <= RED_LAST; i++) s.on[i] = false;
  s.on[CUE] = true;
  [s.xz[0], s.xz[1]] = cue;
  [s.xz[2], s.xz[3]] = red;
  s.inHand = false;
  return s;
}

const D_PLACE: [number, number] = [BAULK_X - 0.1, 0.2];

test('commands from outside are checked for shape', () => {
  const good = stroke(newFrame(1, 0, [0, 0], 1), 1, 0, 2, D_PLACE);
  assert.ok(isShotCmd(good));
  assert.ok(isShotCmd(JSON.parse(JSON.stringify(good))));
  assert.ok(isShotCmd({ ...good, cue: null }));
  for (const bad of [
    null,
    7,
    'shoot',
    {},
    [],
    [good],
    { ...good, shot: null },
    { ...good, shot: [] },
    { ...good, shot: { ...good.shot, speed: '3' } },
    { ...good, shot: { ...good.shot, dx: Number.NaN } },
    { ...good, shot: { ...good.shot, dx: 0, dz: 0 } },
    { ...good, shot: { ...good.shot, dx: 1e-12, dz: 0 } },
    { ...good, shot: { ...good.shot, dx: 1e200, dz: 1e200 } },
    { ...good, shot: { ...good.shot, ec: 0, es: 0 } },
    { ...good, shot: { ...good.shot, ec: 0, es: 1e-12 } },
    { ...good, shot: { ...good.shot, ec: 1e200, es: 0 } },
    { ...good, nominated: 1.5 },
    { ...good, nominated: NUM_BALLS },
    { ...good, cue: [1] },
    { ...good, cue: [0, Number.POSITIVE_INFINITY] },
    { ...good, cue: 'D' },
  ]) {
    assert.ok(!isShotCmd(bad), JSON.stringify(bad));
  }
});

function stripJsComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

test('simulation-critical shared modules contain zero transcendentals, **, or Date.now', () => {
  const simFiles = [
    'shared/constants.ts',
    'shared/cue.ts',
    'shared/match.ts',
    'shared/chalk.ts',
    'shared/cards.ts',
    'shared/physics.ts',
    'shared/rules.ts',
    'shared/equipment.ts',
  ];
  const banned = /\bMath\.(?:sin|cos|tan|atan|atan2|acos|asin|exp|log|pow|hypot|random)\b|\*\*|\bDate\.now\b/g;

  for (const rel of simFiles) {
    const code = stripJsComments(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
    const hits = code.match(banned);
    assert.equal(hits, null, `${rel} violated IEEE-754 simulation constraint: ${hits?.join(', ')}`);
  }

  // Also check buildTableGeometry section of shared/table.ts (before render-only sampleArc).
  const tableSrc = readFileSync(new URL('../shared/table.ts', import.meta.url), 'utf8');
  const sampleIdx = tableSrc.indexOf('function sampleArc');
  assert.ok(sampleIdx > 0, 'expected sampleArc boundary in shared/table.ts');
  const tableSimCode = stripJsComments(tableSrc.slice(0, sampleIdx));
  const tableHits = tableSimCode.match(banned);
  assert.equal(
    tableHits,
    null,
    `shared/table.ts geometry section violated IEEE-754 constraint: ${tableHits?.join(', ')}`,
  );
});

test('cueClearDir and cueClear agree across angles/obstacles and startShot enforces elevation and spin bounds algebraically', () => {
  const s = sparse([-HL + 0.08, 0], [-HL + 0.08 - 0.14, 0.02]);
  const angles = [0, 0.05, 0.25, 0.6, 1.0, MAX_ELEVATION];
  for (const elev of angles) {
    const viaAngle = cueClear(s.xz, s.on, 1, 0.15, 0.12, -0.08, elev);
    const viaDir = cueClearDir(s.xz, s.on, 1, 0.15, 0.12, -0.08, Math.cos(elev), Math.sin(elev));
    assert.equal(viaAngle, viaDir, `mismatch at elev=${elev}`);
  }
  assert.equal(cueClearDir(s.xz, s.on, 0, 0, 0, 0, 1, 0), false);
  assert.equal(cueClearDir(s.xz, s.on, 1, 0, 0, 0, 0, 0), false);

  const minEl = minElevation(s.xz, s.on, 1, 0, 0, 0);
  assert.ok(minEl > 0 && minEl <= MAX_ELEVATION);
  assert.equal(cueClear(s.xz, s.on, 1, 0, 0, 0, minEl), true);

  // startShot rejects elevation > MAX_ELEVATION and clamps card-amplified spin algebraically.
  const world = new World();
  const overElev = MAX_ELEVATION + 0.01;
  assert.equal(
    startShot(world, s, {
      shot: { dx: 1, dz: 0, ec: Math.cos(overElev), es: Math.sin(overElev), oa: 0, ob: 0, speed: 1.5 },
      nominated: -1,
      cue: null,
    }),
    null,
    'elevation beyond MAX_ELEVATION must be rejected',
  );

  const m = new Match(3, 17, { variant: 'cards', playerCount: 2 });
  m.state.inHand = false;
  m.state.on[CUE] = true;
  m.state.xz[0] = -0.3;
  m.state.xz[1] = 0;
  m.state.cardState!.pendingModifiers = { spinScale: 1.5, forcedSpinX: 2.2 };
  const cardWorld = World.forVariant('cards');
  const elCard = minElevation(m.state.xz, m.state.on, 1, 0, 0.4, 0.35, cardWorld.spec) + 0.02;
  const started = startShot(cardWorld, m.state, {
    shot: { dx: 1, dz: 0, ec: Math.cos(elCard), es: Math.sin(elCard), oa: 0.4, ob: 0.35, speed: 2.2 },
    nominated: -1,
    cue: null,
  });
  assert.ok(started, 'card-modified shot with clamped spin must strike cleanly');
  const strikeEv = cardWorld.events[0];
  assert.ok(strikeEv && strikeEv.oa !== undefined && strikeEv.ob !== undefined);
  const clampedR = Math.sqrt(strikeEv.oa * strikeEv.oa + strikeEv.ob * strikeEv.ob);
  assert.ok(clampedR <= PHYS.maxOffset + 1e-12, `spin offset must clamp to maxOffset, got ${clampedR}`);
});

test('only the striker may play, from the D when in hand, with a cue that fits', () => {
  const m = new Match(3, 42);
  const seat = m.state.turn;
  const before = m.state;
  const good = stroke(before, 1, -0.08, 3, D_PLACE);
  assert.equal(m.shoot(1 - seat, good), null);
  assert.equal(m.shoot(seat, { ...good, cue: null }), null, 'no placement');
  assert.equal(m.shoot(seat, { ...good, cue: [0.3, 0] }), null, 'outside the D');
  assert.equal(m.shoot(seat, { ...good, shot: { ...good.shot, speed: 0 } }), null, 'no speed');
  assert.equal(m.shoot(seat, { ...good, shot: { ...good.shot, oa: 0.9 } }), null, 'tip off the ball');
  assert.equal(m.shoot(seat, { ...good, shot: { ...good.shot, ec: 1, es: 0 } }), null, 'cue through the baulk cushion');
  assert.equal(m.state, before, 'refused strokes change nothing');

  const result = m.shoot(seat, good);
  assert.ok(result);
  assert.equal(m.state, result.state);
  assert.equal(result.state.shotNo, 1);
  assert.ok(result.duration > 1 && result.duration < 45);
  assert.ok(!result.state.inHand || !result.state.on[CUE]);
});

test("a client replaying the command over the wire ends in exactly the authority's position", () => {
  const m = new Match(1, 9);
  const world = new World();
  for (let n = 0; n < 6 && m.state.phase !== 'over'; n++) {
    const s = m.state;
    const cue = s.inHand ? defaultCuePlacement(s) : null;
    const from = cue ?? [s.xz[0], s.xz[1]];
    const target = ballsOn(s)[n % ballsOn(s).length];
    const cmd = stroke(
      s,
      s.xz[target * 2] - from[0] + 0.004 * n,
      s.xz[target * 2 + 1] - from[1],
      2 + n * 0.7,
      cue,
      target,
    );
    const result = m.shoot(s.turn, cmd);
    assert.ok(result, `stroke ${n}`);

    const wireState: GameState = JSON.parse(JSON.stringify(s));
    const wireCmd: ShotCmd = JSON.parse(JSON.stringify(cmd));
    assert.ok(startShot(world, wireState, wireCmd));
    const start = world.steps;
    while (world.moving && world.steps - start < MAX_SHOT_STEPS) world.step();
    assert.equal(world.hash(), result.hash, `stroke ${n}`);
    assert.equal((world.steps - start) * PHYS.dt, result.duration);
    for (let i = 0; i < NUM_BALLS; i++) {
      if (!result.state.on[i] || (i >= YELLOW && result.state.xz[i * 2] === SPOTS[i - YELLOW][0])) continue;
      assert.equal(result.state.xz[i * 2], world.pos[i * 3]);
      assert.equal(result.state.xz[i * 2 + 1], world.pos[i * 3 + 2]);
    }
  }
});

test('a ball on that touches the cue ball counts as struck when played away from, and is a push when played into', () => {
  const touching = (): Match => {
    const m = new Match(1, 5);
    m.state = sparse([0, 0.3], [2 * BALL_R + 0.00005, 0.3]);
    return m;
  };
  const away = touching().shoot(0, stroke(sparse([0, 0.3], [2 * BALL_R + 0.00005, 0.3]), -0.2, 1, 1));
  assert.ok(away);
  assert.deepEqual(away.calls, []);
  assert.equal(away.state.turn, 1);
  assert.deepEqual([away.state.xz[2], away.state.xz[3]], [2 * BALL_R + 0.00005, 0.3], 'the red has not moved');

  const into = touching().shoot(0, stroke(sparse([0, 0.3], [2 * BALL_R + 0.00005, 0.3]), 1, 0.3, 1));
  assert.ok(into);
  assert.deepEqual(into.calls[0], { k: 'foul', pts: 4, reason: 'push', to: 1 });

  // A clear gap is an ordinary stroke.
  const apart = new Match(1, 5);
  apart.state = sparse([0, 0.3], [2 * BALL_R + 0.002, 0.3]);
  const fair = apart.shoot(0, stroke(apart.state, 1, 0, 1));
  assert.ok(fair);
  assert.deepEqual(fair.calls, []);
});

test('potting the only red, then playing a colour, moves on to the colours in order', () => {
  const m = new Match(1, 5);
  // Red hanging over the middle pocket, cue ball straight behind it, played with screw so it does not follow in.
  m.state = sparse([0, 0.55], [0, HW - 0.03]);
  let r = m.shoot(0, stroke(m.state, 0, 1, 1.5, null, -1, -0.4));
  assert.ok(r);
  assert.deepEqual(r.calls, [{ k: 'pot', ball: 1, pts: 1 }]);
  assert.ok(r.state.onColour && r.state.turn === 0);
  assert.ok(r.state.xz[1] < HW - 0.03 - 2 * BALL_R - 0.02, `the cue ball came back from the red: ${r.state.xz[1]}`);
  const s = r.state;
  r = m.shoot(0, stroke(s, s.xz[BLACK * 2] - s.xz[0], s.xz[BLACK * 2 + 1] - s.xz[1], 1.5, null, BLACK));
  assert.ok(r);
  assert.ok(!r.calls.some((c) => c.k === 'foul'));
  assert.equal(r.state.phase, 'colours');
  assert.deepEqual(ballsOn(r.state), [YELLOW]);
});

test('the striker decides after a foul; conceding gives the frame; frames add up to the match', () => {
  const m = new Match(3, 77);
  const first = m.state.turn;
  assert.equal(m.decide(first, 'putBack'), null, 'nothing to decide');
  const foul = m.shoot(first, stroke(m.state, -1, 0, 0.5, D_PLACE));
  assert.ok(foul);
  assert.equal(foul.calls[0].k, 'foul');
  assert.equal(m.decide(first, 'putBack'), null, "not the offender's choice");
  const ruling = m.decide(1 - first, 'putBack');
  assert.ok(ruling);
  assert.equal(m.state.turn, first);

  assert.equal(m.next(), null, 'frame still in progress');
  assert.ok(m.concede(0));
  assert.deepEqual(m.state.frames, [0, 1]);
  assert.equal(m.concede(1), null, 'frame already over');
  assert.equal(m.winner, -1);
  const second = m.next();
  assert.ok(second);
  assert.equal(second.frameNo, 2);
  assert.equal(second.turn, 1 - first, 'the break alternates');
  assert.deepEqual(second.scores, [0, 0]);
  m.concede(0);
  assert.equal(m.winner, 1);
  const rematch = m.next();
  assert.ok(rematch);
  assert.deepEqual(rematch.frames, [0, 0]);
  assert.equal(rematch.frameNo, 1);
});

test('hundreds of strokes of mixed quality keep the table lawful', () => {
  const rand = makeRng(2026);
  const m = new Match(9, 31);
  let strokes = 0;
  let pots = 0;
  let fouls = 0;
  let frames = 0;
  for (let n = 0; n < 500; n++) {
    const s = m.state;
    if (s.phase === 'over') {
      frames++;
      assert.ok(m.next());
      continue;
    }
    if (s.canPutBack && rand() < 0.3) {
      assert.ok(m.decide(s.turn, s.missed && rand() < 0.5 ? 'replace' : 'putBack'));
      continue;
    }
    const cue = s.inHand ? defaultCuePlacement(s) : null;
    const from = cue ?? [s.xz[0], s.xz[1]];
    const on = ballsOn(s);
    const target = on[Math.floor(rand() * on.length)];
    const angle =
      Math.atan2(s.xz[target * 2 + 1] - from[1], s.xz[target * 2] - from[0]) +
      (rand() - 0.5) * (rand() < 0.2 ? 2 : 0.04);
    const cmd = stroke(
      s,
      Math.cos(angle),
      Math.sin(angle),
      0.4 + rand() * rand() * 5.6,
      cue,
      rand() < 0.5 ? target : -1,
    );
    cmd.shot.oa = (rand() - 0.5) * 0.6;
    cmd.shot.ob = (rand() - 0.5) * 0.6;
    const el = minElevation(
      cue ? [cue[0], cue[1], ...s.xz.slice(2)] : s.xz,
      s.on,
      cmd.shot.dx,
      cmd.shot.dz,
      cmd.shot.oa,
      cmd.shot.ob,
    );
    cmd.shot.ec = Math.cos(el);
    cmd.shot.es = Math.sin(el);
    const r = m.shoot(s.turn, cmd);
    assert.ok(r, `stroke ${n} refused`);
    strokes++;
    for (const c of r.calls) {
      if (c.k === 'pot') pots++;
      else if (c.k === 'foul') fouls++;
    }

    const t = r.state;
    assert.ok(t.scores[0] >= s.scores[0] && t.scores[1] >= s.scores[1]);
    assert.ok(redsLeft(t.on) <= redsLeft(s.on));
    if (t.phase !== 'over') assert.equal(t.inHand, !t.on[CUE], 'cue ball is on the bed or in hand');
    if (t.phase === 'reds') for (let c = YELLOW; c <= BLACK; c++) assert.ok(t.on[c], `colour ${c} missing`);
    for (let i = 0; i < NUM_BALLS; i++) {
      if (!t.on[i]) continue;
      assert.ok(Number.isFinite(t.xz[i * 2]) && Number.isFinite(t.xz[i * 2 + 1]));
      assert.ok(Math.max(Math.abs(t.xz[i * 2]) - HL, Math.abs(t.xz[i * 2 + 1]) - HW) < 0.14, `ball ${i} off the bed`);
      for (let j = i + 1; j < NUM_BALLS; j++) {
        if (!t.on[j]) continue;
        const d = Math.hypot(t.xz[i * 2] - t.xz[j * 2], t.xz[i * 2 + 1] - t.xz[j * 2 + 1]);
        assert.ok(d > 2 * BALL_R - 1e-7, `stroke ${n}: balls ${i} and ${j} overlap by ${2 * BALL_R - d}`);
      }
    }
  }
  assert.ok(
    strokes > 300 && pots > 10 && fouls > 10,
    `${strokes} strokes, ${pots} pots, ${fouls} fouls, ${frames} frames`,
  );
  for (let i = RED_FIRST; i <= RED_LAST; i++) assert.equal(typeof m.state.on[i], 'boolean');
});
