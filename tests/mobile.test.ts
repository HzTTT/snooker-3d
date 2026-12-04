import assert from 'node:assert/strict';
import test from 'node:test';

import { TABLE_SPECS } from '../shared/variants.ts';
import { computeCameraFraming } from '../src/game/camera.ts';
import { CanvasGestureController } from '../src/game/touchInput.ts';
import type { PointerContext, PointerSample } from '../src/game/touchInput.ts';
import { computeViewportProfile } from '../src/ui/viewport.ts';

function sample(
  pointerId: number,
  clientX: number,
  clientY: number,
  opts: Partial<Omit<PointerSample, 'pointerId' | 'clientX' | 'clientY'>> = {},
): PointerSample {
  return {
    pointerId,
    pointerType: opts.pointerType ?? 'touch',
    button: opts.button ?? 0,
    clientX,
    clientY,
    shiftKey: opts.shiftKey ?? false,
  };
}

test('computeViewportProfile classifies phone portrait, phone landscape, tablet, and desktop', () => {
  const phonePortrait = computeViewportProfile(390, 844, true, 5);
  assert.equal(phonePortrait.tier, 'phone-portrait');
  assert.equal(phonePortrait.compactHud, true);
  assert.equal(phonePortrait.touchCapable, true);
  assert.equal(phonePortrait.coarsePointer, true);
  assert.ok(Math.abs(phonePortrait.aspect - 390 / 844) < 1e-9);

  const phoneLandscape = computeViewportProfile(844, 390, true, 5);
  assert.equal(phoneLandscape.tier, 'phone-landscape');
  assert.equal(phoneLandscape.compactHud, true);
  assert.equal(phoneLandscape.touchCapable, true);

  const tablet = computeViewportProfile(768, 1024, true, 5);
  assert.equal(tablet.tier, 'tablet');
  assert.equal(tablet.compactHud, true);
  assert.equal(tablet.touchCapable, true);

  const desktop = computeViewportProfile(1280, 720, false, 0);
  assert.equal(desktop.tier, 'desktop');
  assert.equal(desktop.compactHud, false);
  assert.equal(desktop.touchCapable, false);
  assert.equal(desktop.coarsePointer, false);

  const touchDesktop = computeViewportProfile(1440, 900, false, 10);
  assert.equal(touchDesktop.tier, 'desktop');
  assert.equal(touchDesktop.compactHud, false);
  assert.equal(touchDesktop.touchCapable, true);

  const clamped = computeViewportProfile(0, -10, false, 0);
  assert.equal(clamped.width, 1);
  assert.equal(clamped.height, 1);
  assert.equal(clamped.aspect, 1);
});

test('CanvasGestureController handles aim drag, shiftKey fine aim, and mouse vs touch tap thresholds', () => {
  const ctrl = new CanvasGestureController();
  const downCtx: PointerContext = { phase: 'aim', stance: 'down' };

  assert.deepEqual(
    ctrl.onMove(sample(1, 50, 50, { pointerType: 'mouse' }), downCtx),
    [{ kind: 'hover', x: 50, y: 50 }],
  );
  assert.deepEqual(ctrl.onMove(sample(2, 50, 50, { pointerType: 'touch' }), downCtx), []);

  assert.deepEqual(ctrl.onDown(sample(1, 100, 100, { pointerType: 'mouse', button: 0 }), downCtx), []);
  assert.equal(ctrl.activeMode, 'aim');
  assert.deepEqual(
    ctrl.onMove(sample(1, 118, 94, { pointerType: 'mouse', shiftKey: true }), downCtx),
    [{ kind: 'aim-drag', dx: 18, dy: -6, fine: true }],
  );
  assert.deepEqual(
    ctrl.onMove(sample(99, 200, 200, { pointerType: 'mouse' }), downCtx),
    [],
    'stray pointer must be ignored during active single-pointer gesture',
  );
  assert.deepEqual(
    ctrl.onMove(sample(1, 128, 94, { pointerType: 'mouse', shiftKey: false }), downCtx),
    [{ kind: 'aim-drag', dx: 10, dy: 0, fine: false }],
  );
  assert.deepEqual(ctrl.onUp(sample(1, 128, 94, { pointerType: 'mouse', button: 0 }), downCtx), []);
  assert.equal(ctrl.activeMode, 'idle');

  ctrl.onDown(sample(2, 100, 100, { pointerType: 'mouse', button: 0 }), downCtx);
  ctrl.onMove(sample(2, 105, 100, { pointerType: 'mouse' }), downCtx);
  assert.deepEqual(
    ctrl.onUp(sample(2, 105, 100, { pointerType: 'mouse', button: 0 }), downCtx),
    [{ kind: 'tap', x: 105, y: 100, isTouch: false }],
  );

  ctrl.onDown(sample(3, 100, 100, { pointerType: 'mouse', button: 0 }), downCtx);
  ctrl.onMove(sample(3, 110, 100, { pointerType: 'mouse' }), downCtx);
  assert.deepEqual(ctrl.onUp(sample(3, 110, 100, { pointerType: 'mouse', button: 0 }), downCtx), []);

  ctrl.onDown(sample(4, 100, 100, { pointerType: 'touch' }), downCtx);
  ctrl.onMove(sample(4, 110, 100, { pointerType: 'touch' }), downCtx);
  assert.deepEqual(
    ctrl.onUp(sample(4, 110, 100, { pointerType: 'touch' }), downCtx),
    [{ kind: 'tap', x: 110, y: 100, isTouch: true }],
  );

  ctrl.onDown(sample(5, 100, 100, { pointerType: 'touch' }), downCtx);
  ctrl.onMove(sample(5, 116, 100, { pointerType: 'touch' }), downCtx);
  assert.deepEqual(ctrl.onUp(sample(5, 116, 100, { pointerType: 'touch' }), downCtx), []);

  assert.deepEqual(
    ctrl.onDown(sample(6, 50, 50, { pointerType: 'mouse', button: 2 }), {
      phase: 'aim',
      stance: 'down',
      drawing: true,
    }),
    [{ kind: 'cancel-stroke' }],
  );
  assert.equal(ctrl.activeMode, 'idle');
});

test('CanvasGestureController handles multi-touch pinch, peek, walk-move, and pinchCooldown safely', () => {
  const ctrl = new CanvasGestureController();
  const downCtx: PointerContext = { phase: 'aim', stance: 'down' };

  ctrl.onDown(sample(1, 100, 200), downCtx);
  assert.equal(ctrl.activeMode, 'aim');
  assert.deepEqual(ctrl.onDown(sample(2, 200, 200), downCtx), []);
  assert.equal(ctrl.activeMode, 'pinch');

  assert.deepEqual(ctrl.onDown(sample(3, 150, 300), downCtx), []);
  assert.equal(ctrl.activeMode, 'pinch');
  assert.deepEqual(ctrl.onMove(sample(3, 180, 320), downCtx), []);

  const outActions = ctrl.onMove(sample(2, 250, 220), downCtx);
  const zoomOut = outActions.find((a) => a.kind === 'down-zoom');
  const peekOut = outActions.find((a) => a.kind === 'peek-drag');
  assert.ok(zoomOut && zoomOut.kind === 'down-zoom');
  assert.ok(zoomOut.delta < 0, 'pinch out must decrease downDist (negative delta)');
  assert.ok(peekOut && peekOut.kind === 'peek-drag');
  assert.ok(peekOut.dx > 0 && peekOut.dy > 0);

  const inActions = ctrl.onMove(sample(2, 160, 200), downCtx);
  const zoomIn = inActions.find((a) => a.kind === 'down-zoom');
  assert.ok(zoomIn && zoomIn.kind === 'down-zoom' && zoomIn.delta > 0);

  assert.deepEqual(ctrl.onUp(sample(2, 160, 200), downCtx), [{ kind: 'peek-end' }]);
  assert.equal(ctrl.activeMode, 'pinchCooldown');
  assert.deepEqual(ctrl.onMove(sample(1, 140, 210), downCtx), []);
  assert.deepEqual(ctrl.onUp(sample(1, 140, 210), downCtx), []);
  assert.equal(ctrl.activeMode, 'idle');

  const walkCtx: PointerContext = { phase: 'aim', stance: 'walk' };
  ctrl.onDown(sample(10, 100, 200), walkCtx);
  ctrl.onDown(sample(11, 200, 200), walkCtx);
  assert.equal(ctrl.activeMode, 'pinch');

  const walkActions = ctrl.onMove(sample(11, 240, 180), walkCtx);
  assert.equal(walkActions.length, 1);
  assert.equal(walkActions[0].kind, 'walk-move');
  if (walkActions[0].kind === 'walk-move') {
    assert.ok(walkActions[0].forward > 0);
    assert.ok(walkActions[0].right < 0);
  }
  assert.deepEqual(ctrl.onUp(sample(11, 240, 180), walkCtx), []);
  assert.equal(ctrl.activeMode, 'pinchCooldown');
  assert.deepEqual(ctrl.onUp(sample(10, 100, 200), walkCtx), []);
  assert.equal(ctrl.activeMode, 'idle');
});

test('CanvasGestureController pointercancel resets stuck aim, peek, and pinch cleanly to idle', () => {
  const ctrl = new CanvasGestureController();
  const downCtx: PointerContext = { phase: 'aim', stance: 'down' };

  ctrl.onDown(sample(1, 100, 100), downCtx);
  assert.equal(ctrl.activeMode, 'aim');
  assert.deepEqual(ctrl.onCancel(1), []);
  assert.equal(ctrl.activeMode, 'idle');

  ctrl.onDown(sample(2, 100, 100, { pointerType: 'mouse', button: 2 }), downCtx);
  assert.equal(ctrl.activeMode, 'peek');
  assert.deepEqual(ctrl.onCancel(2), [{ kind: 'peek-end' }]);
  assert.equal(ctrl.activeMode, 'idle');

  ctrl.onDown(sample(3, 100, 200), downCtx);
  ctrl.onDown(sample(4, 200, 200), downCtx);
  assert.equal(ctrl.activeMode, 'pinch');
  assert.deepEqual(ctrl.onCancel(3), [{ kind: 'peek-end' }]);
  assert.equal(ctrl.activeMode, 'idle');
  assert.deepEqual(ctrl.onMove(sample(4, 220, 210), downCtx), []);
  assert.deepEqual(ctrl.onUp(sample(4, 220, 210), downCtx), []);
});

test('CanvasGestureController separates mouse instant commit from touch preview + tap in place mode', () => {
  const ctrl = new CanvasGestureController();
  const placeCtx: PointerContext = { phase: 'place' };

  assert.deepEqual(
    ctrl.onMove(sample(1, 80, 90, { pointerType: 'mouse' }), placeCtx),
    [{ kind: 'place-preview', x: 80, y: 90, fromTouch: false }],
  );
  assert.deepEqual(
    ctrl.onDown(sample(1, 80, 90, { pointerType: 'mouse', button: 0 }), placeCtx),
    [{ kind: 'place-commit', x: 80, y: 90 }],
  );
  assert.equal(ctrl.activeMode, 'idle');

  assert.deepEqual(
    ctrl.onDown(sample(2, 120, 140, { pointerType: 'touch' }), placeCtx),
    [{ kind: 'place-preview', x: 120, y: 140, fromTouch: true }],
  );
  assert.equal(ctrl.activeMode, 'place');
  assert.deepEqual(
    ctrl.onMove(sample(2, 124, 142, { pointerType: 'touch' }), placeCtx),
    [{ kind: 'place-preview', x: 124, y: 142, fromTouch: true }],
  );
  assert.deepEqual(
    ctrl.onUp(sample(2, 124, 142, { pointerType: 'touch' }), placeCtx),
    [{ kind: 'place-tap', x: 124, y: 142 }],
  );
  assert.equal(ctrl.activeMode, 'idle');

  assert.deepEqual(
    ctrl.onDown(sample(3, 100, 100, { pointerType: 'touch' }), placeCtx),
    [{ kind: 'place-preview', x: 100, y: 100, fromTouch: true }],
  );
  assert.deepEqual(
    ctrl.onMove(sample(3, 140, 100, { pointerType: 'touch' }), placeCtx),
    [{ kind: 'place-preview', x: 140, y: 100, fromTouch: true }],
  );
  assert.deepEqual(ctrl.onUp(sample(3, 140, 100, { pointerType: 'touch' }), placeCtx), []);
  assert.equal(ctrl.activeMode, 'idle');
});

test('computeCameraFraming preserves exact landscape framing and compensates portrait FOV and overhead fit', () => {
  const snooker = TABLE_SPECS.snooker12;
  const landscapeAspect = 1280 / 720;

  const downLandscape = computeCameraFraming('down', landscapeAspect, snooker, false);
  assert.equal(downLandscape.fov, 42);
  assert.equal(downLandscape.overheadRotate, false);
  assert.equal(downLandscape.overheadY, 2.95);
  assert.equal(downLandscape.placeZoomScale, 1);

  assert.equal(computeCameraFraming('down', landscapeAspect, snooker, true).fov, 27);
  assert.equal(computeCameraFraming('follow', landscapeAspect, snooker, false).fov, 48);
  assert.equal(computeCameraFraming('broadcast', landscapeAspect, snooker, false).fov, 50);
  assert.equal(computeCameraFraming('broadcast', landscapeAspect, snooker, false).overheadRotate, false);
  assert.equal(computeCameraFraming('overhead', landscapeAspect, snooker, false).fov, 52);

  const portraitAspect = 390 / 844;
  const downPortrait = computeCameraFraming('down', portraitAspect, snooker, false);
  assert.ok(downPortrait.fov > 50 && downPortrait.fov <= 66, `expected portrait down FOV in (50, 66], got ${downPortrait.fov}`);
  assert.ok(downPortrait.placeZoomScale > 1 && downPortrait.placeZoomScale <= 1.42);

  const broadcastPortrait = computeCameraFraming('broadcast', portraitAspect, snooker, false);
  assert.ok(
    broadcastPortrait.fov > 50 && broadcastPortrait.fov <= 68,
    `expected portrait broadcast FOV in (50, 68], got ${broadcastPortrait.fov}`,
  );

  const focusPortrait = computeCameraFraming('down', portraitAspect, snooker, true);
  assert.ok(focusPortrait.fov > 27 && focusPortrait.fov <= 46);

  const overheadPortrait = computeCameraFraming('overhead', portraitAspect, snooker, false);
  assert.equal(overheadPortrait.fov, 52);
  assert.equal(overheadPortrait.overheadRotate, true);

  const tanHalfV = Math.tan(((overheadPortrait.fov * 0.5) * Math.PI) / 180);
  const tanHalfH = tanHalfV * portraitAspect;
  const visibleHalfLength = overheadPortrait.overheadY * tanHalfV;
  const visibleHalfWidth = overheadPortrait.overheadY * tanHalfH;
  const outerHalfLength = snooker.hl + snooker.tableOut;
  const outerHalfWidth = snooker.hw + snooker.tableOut;

  assert.ok(
    visibleHalfLength >= outerHalfLength * 1.27,
    `portrait overhead vertical half-span ${visibleHalfLength} must cover outer half-length ${outerHalfLength} with margin`,
  );
  assert.ok(
    visibleHalfWidth >= outerHalfWidth * 1.33,
    `portrait overhead horizontal half-span ${visibleHalfWidth} must cover outer half-width ${outerHalfWidth} with margin`,
  );
});
