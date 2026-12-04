export interface PointerSample {
  pointerId: number;
  pointerType: string;
  button: number;
  clientX: number;
  clientY: number;
  shiftKey: boolean;
}

export type PointerContext =
  | { phase: 'place' }
  | { phase: 'aim'; stance: 'walk' | 'down' | 'overhead'; drawing?: boolean }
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

export type CanvasGestureMode =
  | 'idle'
  | 'place'
  | 'aim'
  | 'peek'
  | 'overheadAim'
  | 'walk'
  | 'pinch'
  | 'pinchCooldown';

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
        if (midDx !== 0 || midDy !== 0) {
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
        return [{ kind: 'aim-drag', dx, dy, fine: ev.shiftKey }];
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
        const finalDist = ptr
          ? Math.max(ptr.maxDist, Math.hypot(ev.clientX - ptr.startX, ev.clientY - ptr.startY))
          : 0;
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
