import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { TABLE_SPECS } from '../shared/variants.ts';
import { CameraRig, computeCameraFraming } from '../src/game/camera.ts';
import {
  CanvasGestureController,
  JOYSTICK_DEADZONE,
  VirtualJoystickController,
  computePowerPullState,
  computeTouchAimDelta,
} from '../src/game/touchInput.ts';
import type {
  AimDragInput,
  AimDragOutput,
  PointerContext,
  PointerSample,
  PowerPullInput,
  PowerPullState,
  WalkStickSnapshot,
} from '../src/game/touchInput.ts';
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
    altKey: opts.altKey ?? false,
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

test('CanvasGestureController handles aim drag, altKey fine aim, and mouse vs touch tap thresholds', () => {
  const ctrl = new CanvasGestureController();
  const downCtx: PointerContext = { phase: 'aim', stance: 'down' };

  assert.deepEqual(ctrl.onMove(sample(1, 50, 50, { pointerType: 'mouse' }), downCtx), [
    { kind: 'hover', x: 50, y: 50 },
  ]);
  assert.deepEqual(ctrl.onMove(sample(2, 50, 50, { pointerType: 'touch' }), downCtx), []);

  assert.deepEqual(ctrl.onDown(sample(1, 100, 100, { pointerType: 'mouse', button: 0 }), downCtx), []);
  assert.equal(ctrl.activeMode, 'aim');
  assert.deepEqual(ctrl.onMove(sample(1, 118, 94, { pointerType: 'mouse', altKey: true }), downCtx), [
    { kind: 'aim-drag', dx: 18, dy: -6, fine: true },
  ]);
  assert.deepEqual(
    ctrl.onMove(sample(99, 200, 200, { pointerType: 'mouse' }), downCtx),
    [],
    'stray pointer must be ignored during active single-pointer gesture',
  );
  assert.deepEqual(ctrl.onMove(sample(1, 128, 94, { pointerType: 'mouse', altKey: false }), downCtx), [
    { kind: 'aim-drag', dx: 10, dy: 0, fine: false },
  ]);
  assert.deepEqual(ctrl.onUp(sample(1, 128, 94, { pointerType: 'mouse', button: 0 }), downCtx), []);
  assert.equal(ctrl.activeMode, 'idle');

  ctrl.onDown(sample(2, 100, 100, { pointerType: 'mouse', button: 0 }), downCtx);
  ctrl.onMove(sample(2, 105, 100, { pointerType: 'mouse' }), downCtx);
  assert.deepEqual(ctrl.onUp(sample(2, 105, 100, { pointerType: 'mouse', button: 0 }), downCtx), [
    { kind: 'tap', x: 105, y: 100, isTouch: false },
  ]);

  ctrl.onDown(sample(3, 100, 100, { pointerType: 'mouse', button: 0 }), downCtx);
  ctrl.onMove(sample(3, 110, 100, { pointerType: 'mouse' }), downCtx);
  assert.deepEqual(ctrl.onUp(sample(3, 110, 100, { pointerType: 'mouse', button: 0 }), downCtx), []);

  ctrl.onDown(sample(4, 100, 100, { pointerType: 'touch' }), downCtx);
  ctrl.onMove(sample(4, 110, 100, { pointerType: 'touch' }), downCtx);
  assert.deepEqual(ctrl.onUp(sample(4, 110, 100, { pointerType: 'touch' }), downCtx), [
    { kind: 'tap', x: 110, y: 100, isTouch: true },
  ]);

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

  assert.deepEqual(ctrl.onMove(sample(1, 80, 90, { pointerType: 'mouse' }), placeCtx), [
    { kind: 'place-preview', x: 80, y: 90, fromTouch: false },
  ]);
  assert.deepEqual(ctrl.onDown(sample(1, 80, 90, { pointerType: 'mouse', button: 0 }), placeCtx), [
    { kind: 'place-commit', x: 80, y: 90 },
  ]);
  assert.equal(ctrl.activeMode, 'idle');

  assert.deepEqual(ctrl.onDown(sample(2, 120, 140, { pointerType: 'touch' }), placeCtx), [
    { kind: 'place-preview', x: 120, y: 140, fromTouch: true },
  ]);
  assert.equal(ctrl.activeMode, 'place');
  assert.deepEqual(ctrl.onMove(sample(2, 124, 142, { pointerType: 'touch' }), placeCtx), [
    { kind: 'place-preview', x: 124, y: 142, fromTouch: true },
  ]);
  assert.deepEqual(ctrl.onUp(sample(2, 124, 142, { pointerType: 'touch' }), placeCtx), [
    { kind: 'place-tap', x: 124, y: 142 },
  ]);
  assert.equal(ctrl.activeMode, 'idle');

  assert.deepEqual(ctrl.onDown(sample(3, 100, 100, { pointerType: 'touch' }), placeCtx), [
    { kind: 'place-preview', x: 100, y: 100, fromTouch: true },
  ]);
  assert.deepEqual(ctrl.onMove(sample(3, 140, 100, { pointerType: 'touch' }), placeCtx), [
    { kind: 'place-preview', x: 140, y: 100, fromTouch: true },
  ]);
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
  assert.ok(
    downPortrait.fov > 50 && downPortrait.fov <= 66,
    `expected portrait down FOV in (50, 66], got ${downPortrait.fov}`,
  );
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

  const tanHalfV = Math.tan((overheadPortrait.fov * 0.5 * Math.PI) / 180);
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

test('VirtualJoystickController maps directions, enforces deadzone, clamps rim, and isolates pointers', () => {
  const stick = new VirtualJoystickController();
  const initial: WalkStickSnapshot = stick.snapshot;
  assert.deepEqual(initial, { active: false, forward: 0, right: 0, normX: 0, normY: 0 });

  const deadzoneDisp = 50 * JOYSTICK_DEADZONE * 0.5;
  const insideDeadzone = stick.onDown(1, 100 + deadzoneDisp, 200, 100, 200, 50);
  assert.equal(insideDeadzone.active, true);
  assert.equal(insideDeadzone.forward, 0);
  assert.equal(insideDeadzone.right, 0);
  assert.ok(insideDeadzone.normX > 0 && insideDeadzone.normX < JOYSTICK_DEADZONE);

  const upFull = stick.onMove(1, 100, 150)!;
  assert.equal(upFull.active, true);
  assert.ok(Math.abs(upFull.forward - 1) < 1e-9, `up must map to +1 forward, got ${upFull.forward}`);
  assert.equal(upFull.right, 0);
  assert.equal(upFull.normY, -1);

  const upHalf = stick.onMove(1, 100, 175)!;
  assert.ok(
    upHalf.forward > 0 && upHalf.forward < 0.45,
    `half displacement should apply precision curve (< 0.45), got ${upHalf.forward}`,
  );

  const downFull = stick.onMove(1, 100, 250)!;
  assert.ok(Math.abs(downFull.forward + 1) < 1e-9);
  assert.equal(downFull.right, 0);

  const rightFull = stick.onMove(1, 150, 200)!;
  assert.equal(rightFull.forward, 0);
  assert.ok(Math.abs(rightFull.right - 1) < 1e-9);

  const leftOutside = stick.onMove(1, -40, 200)!;
  assert.equal(leftOutside.normX, -1);
  assert.equal(leftOutside.normY, 0);
  assert.ok(Math.abs(leftOutside.right + 1) < 1e-9);

  const diagOutside = stick.onMove(1, 300, 0)!;
  assert.ok(Math.abs(Math.hypot(diagOutside.normX, diagOutside.normY) - 1) < 1e-9);
  assert.ok(Math.abs(Math.hypot(diagOutside.forward, diagOutside.right) - 1) < 1e-9);
  assert.ok(diagOutside.forward > 0 && diagOutside.right > 0);

  const strayDown = stick.onDown(2, 100, 200, 100, 200, 50);
  assert.deepEqual(strayDown, diagOutside);
  assert.equal(stick.onMove(2, 100, 260), null);
  assert.equal(stick.onEnd(2), null);
  assert.equal(stick.snapshot.active, true);

  const ended = stick.onEnd(1);
  assert.deepEqual(ended, { active: false, forward: 0, right: 0, normX: 0, normY: 0 });
  assert.deepEqual(stick.snapshot, { active: false, forward: 0, right: 0, normX: 0, normY: 0 });

  stick.onDown(3, 100, 150, 100, 200, 50);
  assert.equal(stick.snapshot.active, true);
  assert.deepEqual(stick.reset(), { active: false, forward: 0, right: 0, normX: 0, normY: 0 });
});

test('computePowerPullState adapts to short landscape edges and supports top + horizontal swipe cancel', () => {
  const base: PowerPullInput = {
    startX: 30,
    startY: 120,
    clientX: 30,
    clientY: 120,
    trackHeight: 200,
    viewportHeight: 844,
  };
  const atTop: PowerPullState = computePowerPullState(base);
  assert.equal(atTop.frac, 0);
  assert.equal(atTop.inCancelZone, true);
  assert.equal(atTop.pulledAway, false);

  const midPull = computePowerPullState({ ...base, clientY: 120 + 86 });
  assert.ok(Math.abs(midPull.frac - 0.5) < 1e-9, `expected 0.5 frac, got ${midPull.frac}`);
  assert.equal(midPull.inCancelZone, false);
  assert.equal(midPull.pulledAway, false);

  const landscapeBottom = computePowerPullState({
    startX: 30,
    startY: 300,
    clientX: 30,
    clientY: 372,
    trackHeight: 140,
    viewportHeight: 390,
  });
  assert.equal(landscapeBottom.frac, 1);
  assert.equal(landscapeBottom.inCancelZone, false);
  assert.equal(landscapeBottom.pulledAway, false);

  const swipedAway = computePowerPullState({
    ...base,
    clientX: 30 + 92,
    clientY: 260,
  });
  assert.equal(swipedAway.pulledAway, true);
  assert.equal(swipedAway.inCancelZone, true);
  assert.equal(swipedAway.frac, 0);
});

test('computeTouchAimDelta keeps desktop parity, caps portrait FOV jitter, curves touch speed, and axis-locks lift', () => {
  const desktopInput: AimDragInput = {
    dx: 10,
    dy: -8,
    sensitivity: 1.2,
    fovDeg: 42,
    fine: false,
    isTouch: false,
  };
  const desktopOut: AimDragOutput = computeTouchAimDelta(desktopInput);
  assert.ok(Math.abs(desktopOut.yawDelta - 10 * 0.0018 * 1.2) < 1e-12);
  assert.ok(Math.abs(desktopOut.liftDelta - 8 * 0.0014) < 1e-12);

  const desktopFine = computeTouchAimDelta({ ...desktopInput, fine: true });
  assert.ok(Math.abs(desktopFine.yawDelta - 10 * 0.0018 * 1.2 * 0.14) < 1e-12);
  assert.equal(desktopFine.liftDelta, 0);

  const touchPortrait = computeTouchAimDelta({
    dx: 4,
    dy: 0,
    sensitivity: 1,
    fovDeg: 60,
    fine: false,
    isTouch: true,
  });
  const desktopPortrait = computeTouchAimDelta({
    dx: 4,
    dy: 0,
    sensitivity: 1,
    fovDeg: 60,
    fine: false,
    isTouch: false,
  });
  assert.ok(
    touchPortrait.yawDelta < desktopPortrait.yawDelta * 0.5,
    `portrait small touch nudge (${touchPortrait.yawDelta}) must be strongly damped vs desktop (${desktopPortrait.yawDelta})`,
  );

  const slowTouch = computeTouchAimDelta({ dx: 2, dy: 0, sensitivity: 1, fovDeg: 42, fine: false, isTouch: true });
  const fastTouch = computeTouchAimDelta({ dx: 30, dy: 0, sensitivity: 1, fovDeg: 42, fine: false, isTouch: true });
  assert.ok(fastTouch.yawDelta / 30 > (slowTouch.yawDelta / 2) * 2.2);

  const horizontalSweep = computeTouchAimDelta({
    dx: 14,
    dy: 7,
    sensitivity: 1,
    fovDeg: 58,
    fine: false,
    isTouch: true,
  });
  assert.equal(horizontalSweep.liftDelta, 0);

  const verticalLift = computeTouchAimDelta({
    dx: 1,
    dy: -10,
    sensitivity: 1,
    fovDeg: 58,
    fine: false,
    isTouch: true,
  });
  assert.ok(Math.abs(verticalLift.liftDelta - 10 * 0.0011) < 1e-12);

  const touchFineSmall = computeTouchAimDelta({
    dx: 2,
    dy: -20,
    sensitivity: 1,
    fovDeg: 58,
    fine: true,
    isTouch: true,
  });
  const touchFineLarge = computeTouchAimDelta({
    dx: 20,
    dy: -20,
    sensitivity: 1,
    fovDeg: 58,
    fine: true,
    isTouch: true,
  });
  assert.equal(touchFineSmall.liftDelta, 0);
  assert.equal(touchFineLarge.liftDelta, 0);
  assert.ok(Math.abs(touchFineLarge.yawDelta - touchFineSmall.yawDelta * 10) < 1e-12);
});

test('CanvasGestureController supports overhead fineAim drag + tap and keeps pure down pinch steady', () => {
  const ctrl = new CanvasGestureController();
  const overFineCtx: PointerContext = { phase: 'aim', stance: 'overhead', fineAim: true };

  assert.deepEqual(ctrl.onDown(sample(1, 200, 300), overFineCtx), []);
  assert.equal(ctrl.activeMode, 'aim');
  assert.deepEqual(ctrl.onMove(sample(1, 224, 305), overFineCtx), [{ kind: 'aim-drag', dx: 24, dy: 5, fine: true }]);
  assert.deepEqual(ctrl.onUp(sample(1, 224, 305), overFineCtx), []);
  assert.equal(ctrl.activeMode, 'idle');

  assert.deepEqual(ctrl.onDown(sample(2, 200, 300), overFineCtx), []);
  assert.deepEqual(ctrl.onUp(sample(2, 204, 302), overFineCtx), [{ kind: 'tap', x: 204, y: 302, isTouch: true }]);

  const overNormalCtx: PointerContext = { phase: 'aim', stance: 'overhead', fineAim: false };
  assert.deepEqual(ctrl.onDown(sample(3, 180, 260), overNormalCtx), [{ kind: 'overhead-aim', x: 180, y: 260 }]);
  assert.equal(ctrl.activeMode, 'overheadAim');
  ctrl.onUp(sample(3, 180, 260), overNormalCtx);

  const downCtx: PointerContext = { phase: 'aim', stance: 'down' };
  ctrl.onDown(sample(10, 100, 200), downCtx);
  ctrl.onDown(sample(11, 200, 200), downCtx);
  const pinchStep1 = ctrl.onMove(sample(10, 80, 200), downCtx);
  const pinchStep2 = ctrl.onMove(sample(11, 220, 200), downCtx);
  assert.equal(
    pinchStep1.some((a) => a.kind === 'peek-drag'),
    false,
    'pure radial pinch step 1 must not trigger peek-drag',
  );
  assert.equal(
    pinchStep2.some((a) => a.kind === 'peek-drag'),
    false,
    'pure radial pinch step 2 must not trigger peek-drag',
  );
  assert.ok(pinchStep1.some((a) => a.kind === 'down-zoom'));
  assert.ok(pinchStep2.some((a) => a.kind === 'down-zoom'));
  ctrl.onUp(sample(11, 220, 200), downCtx);
  ctrl.onUp(sample(10, 80, 200), downCtx);
});

test('CameraRig.moveWalk scales smoothly for analog stick input while keeping keyboard diagonal normalized', () => {
  const makeRig = (): CameraRig => {
    const camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.05, 50);
    const rig = new CameraRig({ camera, setCanopyVisible: () => {} });
    rig.mode = 'walk';
    rig.walkPos.set(-2.8, 0.84, 1.8);
    rig.walkYaw = 0;
    return rig;
  };

  const fullRig = makeRig();
  fullRig.moveWalk(1, 0, 0.1);
  const fullDist = Math.hypot(fullRig.walkPos.x - -2.8, fullRig.walkPos.z - 1.8);

  const halfRig = makeRig();
  halfRig.moveWalk(0.5, 0, 0.1);
  const halfDist = Math.hypot(halfRig.walkPos.x - -2.8, halfRig.walkPos.z - 1.8);

  const diagRig = makeRig();
  diagRig.moveWalk(1, 1, 0.1);
  const diagDist = Math.hypot(diagRig.walkPos.x - -2.8, diagRig.walkPos.z - 1.8);

  assert.ok(Math.abs(halfDist - fullDist * 0.5) < 1e-6, `expected half analog step (${halfDist} vs ${fullDist * 0.5})`);
  assert.ok(Math.abs(halfRig.getWalkSway().walkSpeed - fullRig.getWalkSway().walkSpeed * 0.5) < 1e-6);
  assert.ok(
    Math.abs(diagDist - fullDist) < 1e-6,
    `expected diagonal keyboard speed normalized (${diagDist} vs ${fullDist})`,
  );
});
