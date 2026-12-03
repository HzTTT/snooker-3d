import assert from 'node:assert/strict';
import test from 'node:test';

import { defaultCuePlacement } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { LocalSession } from '../src/game/session.ts';

test('LocalSession practice mode allows shooting, keeps turn on seat 0, and supports undo/rerack', () => {
  let latest: GameState | null = null;
  let shots = 0;

  const session = new LocalSession('practice', 'Tester', 1, 'club', 'standard', {
    onRoom: (r) => {
      latest = r.state;
    },
    onPlayers: () => {},
    onFrame: (s) => {
      latest = s;
    },
    onShot: (_seat, _cmd, res) => {
      shots++;
      latest = res.state;
    },
    onUpdate: (s) => {
      latest = s;
    },
    onPose: () => {},
    onReject: () => assert.fail('practice shot should not be rejected'),
    onError: () => assert.fail('practice should not error'),
  });

  assert.ok(latest !== null);
  const startState: GameState = latest;
  const cue = defaultCuePlacement(startState);
  session.shoot({
    shot: { dx: 1, dz: 0, ec: Math.cos(0.05), es: Math.sin(0.05), oa: 0, ob: 0, speed: 2.2 },
    nominated: -1,
    cue,
  });

  assert.equal(shots, 1);
  assert.ok(latest !== null);
  assert.equal((latest as GameState).turn, 0, 'practice keeps turn on player');
  assert.equal((latest as GameState).shotNo, 1);

  assert.equal(session.undo(), true);
  assert.equal((latest as GameState).shotNo, 0);

  session.rerack('colours');
  assert.equal((latest as GameState).phase, 'colours');
  session.next();
  assert.equal((latest as GameState).phase, 'colours', 'next() preserves active practice drill');
  session.dispose();
});
