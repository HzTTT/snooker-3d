import assert from 'node:assert/strict';
import test from 'node:test';

import { BLACK, CUE, RED_FIRST } from '../shared/constants.ts';
import { defaultCuePlacement, newFrame } from '../shared/rules.ts';
import { AimPredictor, isLegalTarget } from '../src/game/guide.ts';

test('AimPredictor traces a straight shot onto an object ball and computes leaving directions', () => {
  const predictor = new AimPredictor();
  const s = newFrame(11, 0, [0, 0], 1);
  s.on.fill(false);
  s.on[CUE] = true;
  s.on[RED_FIRST] = true;
  s.xz[0] = -0.5;
  s.xz[1] = 0;
  s.xz[RED_FIRST * 2] = 0.2;
  s.xz[RED_FIRST * 2 + 1] = 0.02;

  const data = predictor.predict(s.xz, s.on, {
    dx: 1,
    dz: 0,
    ec: 1,
    es: 0,
    oa: 0,
    ob: 0,
    speed: 2.2,
  });

  assert.ok(data !== null);
  assert.equal(data.firstHit, RED_FIRST);
  assert.ok(data.ghost !== null);
  assert.ok(data.objAt !== null);
  assert.ok(data.objDir !== null);
  assert.ok(data.objDir[0] > 0.7, 'object ball leaves roughly along +x');
  assert.ok(data.objDir[1] > 0.1, 'cut sends object ball toward +z');
  assert.equal(data.miscue, false);
});

test('AimPredictor flags miscue risk near extreme tip offset', () => {
  const predictor = new AimPredictor();
  const s = newFrame(19, 0, [0, 0], 1);
  const [cx, cz] = defaultCuePlacement(s);
  s.xz[0] = cx;
  s.xz[1] = cz;
  s.on[CUE] = true;

  const data = predictor.predict(s.xz, s.on, {
    dx: 1,
    dz: 0,
    ec: 1,
    es: 0,
    oa: 0.64,
    ob: 0,
    speed: 2.0,
  });

  assert.ok(data !== null);
  assert.equal(data.miscue, true);
});

test('isLegalTarget respects reds, colours, and nomination rules', () => {
  const s = newFrame(23, 0, [0, 0], 1);
  assert.equal(isLegalTarget(s, -1, RED_FIRST), true);
  assert.equal(isLegalTarget(s, -1, BLACK), false);

  s.onColour = true;
  assert.equal(isLegalTarget(s, -1, RED_FIRST), false);
  assert.equal(isLegalTarget(s, -1, BLACK), true);
  assert.equal(isLegalTarget(s, BLACK, 16), false);
  assert.equal(isLegalTarget(s, BLACK, BLACK), true);
});
