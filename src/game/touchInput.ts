export interface PointerSample {
  pointerId: number;
  pointerType: string;
  button: number;
  clientX: number;
  clientY: number;
  altKey: boolean;
}

export type PointerContext =
  | { phase: 'place' }
  | { phase: 'aim'; stance: 'walk' | 'down' | 'overhead'; drawing?: boolean; fineAim?: boolean }
  | { phase: 'other' };

export type GestureAction =
  | { kind: 'place-commit'; x: number; y: number }
  | { kind: 'place-preview'; x: number; y: number; fromTouch: boolean }
  | { kind: 'place-tap'; x: number; y: number }
  | { kind: 'hover'; x: number; y: number }
  | { kind: 'aim-drag'; dx: number; dy: number; fine: boolean }
  | { kind: 'peek-drag'; dx: number; dy: number }
  | { kind: 'peek-end' }
  | { kind: 'overhead-aim'; x: number; y: number }
  | { kind: 'walk-look'; dx: number; dy: number }
  | { kind: 'walk-move'; forward: number; right: number }
  | { kind: 'down-zoom'; delta: number }
  | { kind: 'tap'; x: number; y: number; isTouch: boolean }
  | { kind: 'cancel-stroke' };

export type CanvasGestureMode = 'idle' | 'place' | 'aim' | 'peek' | 'overheadAim' | 'walk' | 'pinch' | 'pinchCooldown';

export interface WalkStickSnapshot {
  readonly active: boolean;
  readonly forward: number;
  readonly right: number;
  readonly normX: number;
  readonly normY: number;
}

export const JOYSTICK_DEADZONE = 0.14;

type WalkStickState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'active';
      readonly pointerId: number;
      readonly centerX: number;
      readonly centerY: number;
      readonly radius: number;
      readonly normX: number;
      readonly normY: number;
    };

const IDLE_STICK_SNAPSHOT: WalkStickSnapshot = {
  active: false,
  forward: 0,
  right: 0,
  normX: 0,
  normY: 0,
};

function computeStickSnapshot(normX: number, normY: number): WalkStickSnapshot {
  const safeX = Number.isFinite(normX) ? normX : 0;
  const safeY = Number.isFinite(normY) ? normY : 0;
  const mag = Math.hypot(safeX, safeY);
  if (mag <= JOYSTICK_DEADZONE) {
    return {
      active: true,
      forward: 0,
      right: 0,
      normX: safeX || 0,
      normY: safeY || 0,
    };
  }
  const clampedMag = Math.min(1, mag);
  const scaled = (clampedMag - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
  const gain = scaled * (0.45 + 0.55 * scaled);
  const forward = (-safeY / mag) * gain;
  const right = (safeX / mag) * gain;
  return {
    active: true,
    forward: forward || 0,
    right: right || 0,
    normX: safeX || 0,
    normY: safeY || 0,
  };
}

export class VirtualJoystickController {
  private state: WalkStickState = { kind: 'idle' };

  get snapshot(): WalkStickSnapshot {
    if (this.state.kind === 'idle') return IDLE_STICK_SNAPSHOT;
    return computeStickSnapshot(this.state.normX, this.state.normY);
  }

  onDown(
    pointerId: number,
    clientX: number,
    clientY: number,
    centerX: number,
    centerY: number,
    radius: number,
  ): WalkStickSnapshot {
    if (this.state.kind === 'active' && this.state.pointerId !== pointerId) {
      return this.snapshot;
    }
    const safeRadius = Number.isFinite(radius) ? Math.max(16, radius) : 16;
    const { normX, normY } = this.projectToUnitCircle(clientX, clientY, centerX, centerY, safeRadius);
    this.state = {
      kind: 'active',
      pointerId,
      centerX,
      centerY,
      radius: safeRadius,
      normX,
      normY,
    };
    return computeStickSnapshot(normX, normY);
  }

  onMove(pointerId: number, clientX: number, clientY: number): WalkStickSnapshot | null {
    if (this.state.kind !== 'active' || this.state.pointerId !== pointerId) {
      return null;
    }
    const { normX, normY } = this.projectToUnitCircle(
      clientX,
      clientY,
      this.state.centerX,
      this.state.centerY,
      this.state.radius,
    );
    this.state = {
      ...this.state,
      normX,
      normY,
    };
    return computeStickSnapshot(normX, normY);
  }

  onEnd(pointerId: number): WalkStickSnapshot | null {
    if (this.state.kind !== 'active' || this.state.pointerId !== pointerId) {
      return null;
    }
    this.state = { kind: 'idle' };
    return IDLE_STICK_SNAPSHOT;
  }

  reset(): WalkStickSnapshot {
    this.state = { kind: 'idle' };
    return IDLE_STICK_SNAPSHOT;
  }

  private projectToUnitCircle(
    clientX: number,
    clientY: number,
    centerX: number,
    centerY: number,
    safeRadius: number,
  ): { normX: number; normY: number } {
    const rawX = Number.isFinite(clientX) && Number.isFinite(centerX) ? (clientX - centerX) / safeRadius : 0;
    const rawY = Number.isFinite(clientY) && Number.isFinite(centerY) ? (clientY - centerY) / safeRadius : 0;
    const rawMag = Math.hypot(rawX, rawY);
    if (rawMag > 1) {
      return { normX: rawX / rawMag, normY: rawY / rawMag };
    }
    return { normX: rawX || 0, normY: rawY || 0 };
  }
}

export interface PowerPullInput {
  readonly startX: number;
  readonly startY: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly trackHeight: number;
  readonly viewportHeight: number;
  readonly bottomMargin?: number;
  readonly cancelFrac?: number;
  readonly cancelSwipeX?: number;
}

export interface PowerPullState {
  readonly frac: number;
  readonly inCancelZone: boolean;
  readonly pulledAway: boolean;
}

export function computePowerPullState(input: PowerPullInput): PowerPullState {
  const bottomMargin = input.bottomMargin ?? 18;
  const cancelFrac = input.cancelFrac ?? 0.06;
  const cancelSwipeX = input.cancelSwipeX ?? 88;
  const availableDown = Math.max(56, input.viewportHeight - input.startY - bottomMargin);
  const preferredTravel = Math.max(72, input.trackHeight * 0.86);
  const travel = Math.max(56, Math.min(preferredTravel, availableDown));
  const rawFrac = Math.min(1, Math.max(0, (input.clientY - input.startY) / travel));
  const pulledAway = Math.abs(input.clientX - input.startX) >= cancelSwipeX;
  const inCancelZone = pulledAway || rawFrac <= cancelFrac;
  return {
    frac: pulledAway ? 0 : rawFrac,
    inCancelZone,
    pulledAway,
  };
}

export interface AimDragInput {
  readonly dx: number;
  readonly dy: number;
  readonly sensitivity: number;
  readonly fovDeg: number;
  readonly fine: boolean;
  readonly isTouch: boolean;
}

export interface AimDragOutput {
  readonly yawDelta: number;
  readonly liftDelta: number;
}

const BASE_DOWN_HALF_FOV_TAN = Math.tan((21 * Math.PI) / 180);

export function computeTouchAimDelta(input: AimDragInput): AimDragOutput {
  const { dx, dy, sensitivity, fovDeg, fine, isTouch } = input;
  const rawFovScale = Math.tan((fovDeg * 0.5 * Math.PI) / 180) / BASE_DOWN_HALF_FOV_TAN;

  if (!isTouch) {
    const mult = fine ? 0.14 : 1;
    const yawDelta = dx * 0.0018 * sensitivity * mult * rawFovScale;
    const liftDelta = fine ? 0 : -dy * 0.0014;
    return {
      yawDelta: yawDelta || 0,
      liftDelta: liftDelta || 0,
    };
  }

  const fovScale = Math.min(1.12, Math.max(0.75, rawFovScale));
  const mult = fine ? 0.12 : 1;
  const speedFactor = fine ? 1 : Math.min(1.28, 0.42 + Math.min(Math.abs(dx), 28) * 0.031);
  const yawDelta = dx * 0.0018 * sensitivity * mult * speedFactor * fovScale;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  const liftDelta = !fine && absDy >= 2.5 && absDy > absDx * 1.45 ? -dy * 0.0011 : 0;
  return {
    yawDelta: yawDelta || 0,
    liftDelta: liftDelta || 0,
  };
}

interface ActivePointer {
  pointerId: number;
  pointerType: string;
  button: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  maxDist: number;
}

type CanvasGesture =
  | { kind: 'idle' }
  | { kind: 'place'; pointerId: number; isTouch: boolean; moved: boolean }
  | { kind: 'aim'; pointerId: number; isTouch: boolean }
  | { kind: 'peek'; pointerId: number }
  | { kind: 'overheadAim'; pointerId: number; isTouch: boolean }
  | { kind: 'walk'; pointerId: number; isTouch: boolean }
  | {
      kind: 'pinch';
      p1: number;
      p2: number;
      startDist: number;
      startMidX: number;
      startMidY: number;
      lastDist: number;
      lastMidX: number;
      lastMidY: number;
      wasPeeking: boolean;
    }
  | { kind: 'pinchCooldown' };

const PLACE_DRAG_THRESHOLD = 10;
const TOUCH_TAP_THRESHOLD = 14;
const MOUSE_TAP_THRESHOLD = 7;

function createActivePointer(ev: PointerSample): ActivePointer {
  return {
    pointerId: ev.pointerId,
    pointerType: ev.pointerType,
    button: ev.button,
    startX: ev.clientX,
    startY: ev.clientY,
    lastX: ev.clientX,
    lastY: ev.clientY,
    maxDist: 0,
  };
}

export class CanvasGestureController {
  private readonly pointers = new Map<number, ActivePointer>();
  private gesture: CanvasGesture = { kind: 'idle' };

  get activeMode(): CanvasGestureMode {
    return this.gesture.kind;
  }

  onDown(ev: PointerSample, ctx: PointerContext): GestureAction[] {
    const isTouch = ev.pointerType !== 'mouse';

    if (ctx.phase === 'aim' && ctx.drawing && ev.button === 2) {
      return [{ kind: 'cancel-stroke' }];
    }

    if (ctx.phase === 'place') {
      if (!isTouch) {
        if (ev.button === 0) {
          return [{ kind: 'place-commit', x: ev.clientX, y: ev.clientY }];
        }
        return [];
      }
      if (this.pointers.size > 0) return [];
      this.pointers.set(ev.pointerId, createActivePointer(ev));
      this.gesture = { kind: 'place', pointerId: ev.pointerId, isTouch: true, moved: false };
      return [{ kind: 'place-preview', x: ev.clientX, y: ev.clientY, fromTouch: true }];
    }

    if (!this.pointers.has(ev.pointerId) && this.pointers.size >= 2) {
      return [];
    }

    if (this.pointers.size === 0 && !isTouch) {
      if (ctx.phase === 'aim' && ctx.stance === 'overhead' && ev.button !== 0) {
        return [];
      }
      if (ctx.phase === 'aim' && ctx.stance === 'down' && ev.button !== 0 && ev.button !== 2) {
        return [];
      }
    }

    this.pointers.set(ev.pointerId, createActivePointer(ev));

    if (this.pointers.size === 2) {
      const iter = this.pointers.values();
      const first = iter.next().value as ActivePointer;
      const second = iter.next().value as ActivePointer;
      const lastDist = Math.hypot(second.lastX - first.lastX, second.lastY - first.lastY);
      const lastMidX = (first.lastX + second.lastX) * 0.5;
      const lastMidY = (first.lastY + second.lastY) * 0.5;
      const wasPeeking = this.gesture.kind === 'peek';
      this.gesture = {
        kind: 'pinch',
        p1: first.pointerId,
        p2: second.pointerId,
        startDist: lastDist,
        startMidX: lastMidX,
        startMidY: lastMidY,
        lastDist,
        lastMidX,
        lastMidY,
        wasPeeking,
      };
      return [];
    }

    if (ctx.phase === 'aim' && ctx.stance === 'down') {
      if (ev.button === 2) {
        this.gesture = { kind: 'peek', pointerId: ev.pointerId };
      } else {
        this.gesture = { kind: 'aim', pointerId: ev.pointerId, isTouch };
      }
      return [];
    }

    if (ctx.phase === 'aim' && ctx.stance === 'overhead') {
      if (ctx.fineAim) {
        this.gesture = { kind: 'aim', pointerId: ev.pointerId, isTouch };
        return [];
      }
      this.gesture = { kind: 'overheadAim', pointerId: ev.pointerId, isTouch };
      return [{ kind: 'overhead-aim', x: ev.clientX, y: ev.clientY }];
    }

    this.gesture = { kind: 'walk', pointerId: ev.pointerId, isTouch };
    return [];
  }

  onMove(ev: PointerSample, ctx: PointerContext): GestureAction[] {
    const isTouch = ev.pointerType !== 'mouse';

    if (this.gesture.kind === 'idle') {
      if (isTouch) return [];
      if (ctx.phase === 'place') {
        return [{ kind: 'place-preview', x: ev.clientX, y: ev.clientY, fromTouch: false }];
      }
      return [{ kind: 'hover', x: ev.clientX, y: ev.clientY }];
    }

    if (this.gesture.kind === 'pinchCooldown') {
      const p = this.pointers.get(ev.pointerId);
      if (p) {
        p.lastX = ev.clientX;
        p.lastY = ev.clientY;
      }
      return [];
    }

    if (this.gesture.kind === 'pinch') {
      if (ev.pointerId !== this.gesture.p1 && ev.pointerId !== this.gesture.p2) {
        return [];
      }
      const movedPtr = this.pointers.get(ev.pointerId);
      if (!movedPtr) return [];
      movedPtr.lastX = ev.clientX;
      movedPtr.lastY = ev.clientY;

      const p1 = this.pointers.get(this.gesture.p1);
      const p2 = this.pointers.get(this.gesture.p2);
      if (!p1 || !p2) {
        return this.reset();
      }

      const dist = Math.hypot(p2.lastX - p1.lastX, p2.lastY - p1.lastY);
      const midX = (p1.lastX + p2.lastX) * 0.5;
      const midY = (p1.lastY + p2.lastY) * 0.5;
      const lastDist = this.gesture.lastDist;
      const midDx = midX - this.gesture.lastMidX;
      const midDy = midY - this.gesture.lastMidY;

      this.gesture.lastDist = dist;
      this.gesture.lastMidX = midX;
      this.gesture.lastMidY = midY;

      if (ctx.phase === 'aim' && ctx.stance === 'down') {
        const actions: GestureAction[] = [];
        const zoomDelta = (lastDist - dist) * 0.0032;
        if (zoomDelta !== 0) {
          actions.push({ kind: 'down-zoom', delta: zoomDelta });
        }
        const midMove = Math.hypot(midDx, midDy);
        const cumMidMove = Math.hypot(midX - this.gesture.startMidX, midY - this.gesture.startMidY);
        const cumDistDelta = Math.abs(dist - this.gesture.startDist);
        // Cumulative displacement separates axial 2-finger pan from pure radial pinch,
        // since single-pointer events always satisfy midMove >= 0.5 * distDelta.
        if (midMove > 0 && (this.gesture.wasPeeking || (cumMidMove >= 1.5 && cumMidMove > cumDistDelta * 0.51))) {
          this.gesture.wasPeeking = true;
          actions.push({ kind: 'peek-drag', dx: midDx, dy: midDy });
        }
        return actions;
      }

      if (ctx.phase === 'other' || (ctx.phase === 'aim' && ctx.stance === 'walk')) {
        const forward = (dist - lastDist) * 0.012 - midDy * 0.008;
        const right = -midDx * 0.008;
        if (forward !== 0 || right !== 0) {
          return [{ kind: 'walk-move', forward, right }];
        }
      }

      return [];
    }

    if (ev.pointerId !== this.gesture.pointerId) {
      return [];
    }
    const ptr = this.pointers.get(ev.pointerId);
    if (!ptr) return [];

    const dx = ev.clientX - ptr.lastX;
    const dy = ev.clientY - ptr.lastY;
    ptr.lastX = ev.clientX;
    ptr.lastY = ev.clientY;
    ptr.maxDist = Math.max(ptr.maxDist, Math.hypot(ev.clientX - ptr.startX, ev.clientY - ptr.startY));

    switch (this.gesture.kind) {
      case 'place':
        if (ptr.maxDist >= PLACE_DRAG_THRESHOLD) {
          this.gesture.moved = true;
        }
        return [{ kind: 'place-preview', x: ev.clientX, y: ev.clientY, fromTouch: this.gesture.isTouch }];
      case 'aim':
        return [{ kind: 'aim-drag', dx, dy, fine: ev.altKey || (ctx.phase === 'aim' && Boolean(ctx.fineAim)) }];
      case 'peek':
        return [{ kind: 'peek-drag', dx, dy }];
      case 'overheadAim':
        return [{ kind: 'overhead-aim', x: ev.clientX, y: ev.clientY }];
      case 'walk':
        return [{ kind: 'walk-look', dx, dy }];
    }
  }

  onUp(ev: PointerSample, ctx: PointerContext): GestureAction[] {
    const ptr = this.pointers.get(ev.pointerId);
    this.pointers.delete(ev.pointerId);

    switch (this.gesture.kind) {
      case 'idle':
        return [];
      case 'pinch': {
        if (ev.pointerId !== this.gesture.p1 && ev.pointerId !== this.gesture.p2) {
          return [];
        }
        const actions: GestureAction[] = [];
        if ((ctx.phase === 'aim' && ctx.stance === 'down') || this.gesture.wasPeeking) {
          actions.push({ kind: 'peek-end' });
        }
        this.gesture = this.pointers.size > 0 ? { kind: 'pinchCooldown' } : { kind: 'idle' };
        return actions;
      }
      case 'pinchCooldown':
        if (this.pointers.size === 0) {
          this.gesture = { kind: 'idle' };
        }
        return [];
      case 'peek':
        if (ev.pointerId !== this.gesture.pointerId) return [];
        this.gesture = { kind: 'idle' };
        return [{ kind: 'peek-end' }];
      case 'place': {
        if (ev.pointerId !== this.gesture.pointerId) return [];
        const finalDist = ptr ? Math.max(ptr.maxDist, Math.hypot(ev.clientX - ptr.startX, ev.clientY - ptr.startY)) : 0;
        const moved = this.gesture.moved || finalDist >= PLACE_DRAG_THRESHOLD;
        this.gesture = { kind: 'idle' };
        return moved ? [] : [{ kind: 'place-tap', x: ev.clientX, y: ev.clientY }];
      }
      case 'aim':
      case 'overheadAim':
      case 'walk': {
        if (ev.pointerId !== this.gesture.pointerId) return [];
        const isTouch = this.gesture.isTouch;
        const threshold = isTouch ? TOUCH_TAP_THRESHOLD : MOUSE_TAP_THRESHOLD;
        const moved = ptr
          ? Math.max(ptr.maxDist, Math.hypot(ev.clientX - ptr.startX, ev.clientY - ptr.startY))
          : Infinity;
        this.gesture = { kind: 'idle' };
        if (moved < threshold && ev.button === 0) {
          return [{ kind: 'tap', x: ev.clientX, y: ev.clientY, isTouch }];
        }
        return [];
      }
    }
  }

  onCancel(pointerId: number): GestureAction[] {
    switch (this.gesture.kind) {
      case 'idle':
        this.pointers.delete(pointerId);
        return [];
      case 'pinch':
        if (pointerId !== this.gesture.p1 && pointerId !== this.gesture.p2) {
          this.pointers.delete(pointerId);
          return [];
        }
        this.pointers.clear();
        this.gesture = { kind: 'idle' };
        return [{ kind: 'peek-end' }];
      case 'pinchCooldown':
        this.pointers.delete(pointerId);
        if (this.pointers.size === 0) {
          this.gesture = { kind: 'idle' };
        }
        return [];
      case 'peek':
        this.pointers.delete(pointerId);
        if (pointerId !== this.gesture.pointerId) return [];
        this.gesture = { kind: 'idle' };
        return [{ kind: 'peek-end' }];
      case 'place':
      case 'aim':
      case 'overheadAim':
      case 'walk':
        this.pointers.delete(pointerId);
        if (pointerId !== this.gesture.pointerId) return [];
        this.gesture = { kind: 'idle' };
        return [];
    }
  }

  reset(): GestureAction[] {
    const needsPeekEnd = this.gesture.kind === 'peek' || this.gesture.kind === 'pinch';
    this.pointers.clear();
    this.gesture = { kind: 'idle' };
    return needsPeekEnd ? [{ kind: 'peek-end' }] : [];
  }
}
