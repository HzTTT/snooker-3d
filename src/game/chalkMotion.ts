export type ChalkStage = 'idle' | 'enter' | 'rubbing' | 'finish' | 'cancel';

export interface ChalkFrame {
  stage: ChalkStage;
  active: boolean;
  blend: number;
  rubPhase: number;
  swipeIndex: number;
  swipeProgress: number;
  swipeSpeed: number;
  cueRoll: number;
  sweetSpot: boolean;
  rhythmHit: boolean;
  commitDelta: number;
  justStartedSwipe: boolean;
  justFinishedTap: boolean;
}

export const ENTER_DURATION = 0.13;
export const RUB_DURATION = 0.56;
export const FINISH_DURATION = 0.13;
export const CANCEL_DURATION = 0.12;

const SWIPE_COUNT = 3;
const SWEET_SPOT_MIN = 0.25;
const SWEET_SPOT_MAX = 0.78;
const RHYTHM_SPEED_MULT = 1.48;
const RHYTHM_CANCEL_MULT = 1.15;
const CANCEL_CREDIT_THRESHOLD = 0.12;
const MAX_SCRUB_ADVANCE = 0.18;
const SCRUB_RHYTHM_THRESHOLD = 0.22;

const TWO_PI = Math.PI * 2;
const ENTER_END_ROLL = Math.PI * 0.08;
const RUB_ROLL_SPAN = Math.PI * 1.84;

type ChalkState =
  | { readonly stage: 'idle' }
  | {
      readonly stage: 'enter';
      elapsed: number;
      startBlend: number;
      startRoll: number;
    }
  | {
      readonly stage: 'rubbing';
      rubPhase: number;
      rhythmHit: boolean;
      scrubAccum: number;
      lastEmittedSwipe: number;
      pendingSwipe: boolean;
    }
  | {
      readonly stage: 'finish';
      elapsed: number;
      rhythmHit: boolean;
    }
  | {
      readonly stage: 'cancel';
      elapsed: number;
      startBlend: number;
      startRoll: number;
      targetRoll: number;
      rubPhase: number;
      rhythmHit: boolean;
    };

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >= 1 ? 1 : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeInOutCubic(t: number): number {
  const u = clamp01(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function roundCredit(value: number): number {
  return Math.round(clamp01(value) * 1000) / 1000;
}

function nearestTwoPi(angle: number): number {
  return Math.round(angle / TWO_PI) * TWO_PI;
}

function wrapSignedAngle(angle: number): number {
  const mod = ((angle % TWO_PI) + TWO_PI) % TWO_PI;
  return mod > Math.PI ? mod - TWO_PI : mod;
}

function computeBlend(state: ChalkState): number {
  switch (state.stage) {
    case 'idle':
      return 0;
    case 'enter':
      return lerp(state.startBlend, 1, easeOutCubic(state.elapsed / ENTER_DURATION));
    case 'rubbing':
      return 1;
    case 'finish':
      return 1 - easeInOutCubic(state.elapsed / FINISH_DURATION);
    case 'cancel':
      return state.startBlend * (1 - easeOutCubic(state.elapsed / CANCEL_DURATION));
  }
}

function computeRoll(state: ChalkState): number {
  switch (state.stage) {
    case 'idle':
      return 0;
    case 'enter':
      return lerp(state.startRoll, ENTER_END_ROLL, easeInOutCubic(state.elapsed / ENTER_DURATION));
    case 'rubbing':
      return ENTER_END_ROLL + state.rubPhase * RUB_ROLL_SPAN;
    case 'finish':
      return lerp(ENTER_END_ROLL + RUB_ROLL_SPAN, TWO_PI, easeOutCubic(state.elapsed / FINISH_DURATION));
    case 'cancel':
      return lerp(state.startRoll, state.targetRoll, easeOutCubic(state.elapsed / CANCEL_DURATION));
  }
}

function swipeMetrics(rubPhase: number): { swipeIndex: number; swipeProgress: number } {
  const p = clamp01(rubPhase);
  if (p >= 1) {
    return { swipeIndex: SWIPE_COUNT - 1, swipeProgress: 1 };
  }
  const scaled = p * SWIPE_COUNT;
  const swipeIndex = Math.min(SWIPE_COUNT - 1, Math.floor(scaled));
  return { swipeIndex, swipeProgress: clamp01(scaled - swipeIndex) };
}

export class ChalkMotion {
  private state: ChalkState = { stage: 'idle' };

  get active(): boolean {
    return this.state.stage !== 'idle';
  }

  get stage(): ChalkStage {
    return this.state.stage;
  }

  get cancelable(): boolean {
    return this.state.stage === 'enter' || this.state.stage === 'rubbing';
  }

  get rubbing(): boolean {
    return this.state.stage === 'rubbing';
  }

  get sweetSpot(): boolean {
    return (
      this.state.stage === 'rubbing' &&
      !this.state.rhythmHit &&
      this.state.rubPhase >= SWEET_SPOT_MIN &&
      this.state.rubPhase <= SWEET_SPOT_MAX
    );
  }

  get rhythmHit(): boolean {
    switch (this.state.stage) {
      case 'rubbing':
      case 'finish':
      case 'cancel':
        return this.state.rhythmHit;
      default:
        return false;
    }
  }

  start(): boolean {
    if (this.state.stage !== 'idle' && this.state.stage !== 'cancel') {
      return false;
    }
    const startBlend = this.state.stage === 'cancel' ? computeBlend(this.state) : 0;
    const startRoll = this.state.stage === 'cancel' ? wrapSignedAngle(computeRoll(this.state)) : 0;
    this.state = {
      stage: 'enter',
      elapsed: 0,
      startBlend,
      startRoll,
    };
    return true;
  }

  triggerRhythm(): boolean {
    if (this.state.stage !== 'rubbing') return false;
    if (this.state.rhythmHit) return false;
    if (this.state.rubPhase < SWEET_SPOT_MIN || this.state.rubPhase > SWEET_SPOT_MAX) {
      return false;
    }
    this.state.rhythmHit = true;
    return true;
  }

  scrub(impulse: number): boolean {
    if (this.state.stage !== 'rubbing') return false;
    if (!Number.isFinite(impulse) || impulse <= 0) return false;
    if (this.state.rubPhase >= 1) return false;

    const advance = clamp01(impulse) * MAX_SCRUB_ADVANCE;
    if (advance <= 0) return false;

    this.state.rubPhase = clamp01(this.state.rubPhase + advance);
    this.state.scrubAccum += advance;
    if (!this.state.rhythmHit && this.state.scrubAccum >= SCRUB_RHYTHM_THRESHOLD) {
      this.state.rhythmHit = true;
    }
    const { swipeIndex } = swipeMetrics(this.state.rubPhase);
    if (swipeIndex > this.state.lastEmittedSwipe) {
      this.state.pendingSwipe = true;
    }
    return true;
  }

  cancel(): number {
    if (this.state.stage === 'enter') {
      const startBlend = computeBlend(this.state);
      const startRoll = computeRoll(this.state);
      this.state = {
        stage: 'cancel',
        elapsed: 0,
        startBlend,
        startRoll,
        targetRoll: nearestTwoPi(startRoll),
        rubPhase: 0,
        rhythmHit: false,
      };
      return 0;
    }

    if (this.state.stage === 'rubbing') {
      const s = this.state;
      const credit =
        s.rubPhase > CANCEL_CREDIT_THRESHOLD
          ? roundCredit(Math.min(1, s.rubPhase * (s.rhythmHit ? RHYTHM_CANCEL_MULT : 1)))
          : 0;
      const startRoll = computeRoll(s);
      this.state = {
        stage: 'cancel',
        elapsed: 0,
        startBlend: 1,
        startRoll,
        targetRoll: nearestTwoPi(startRoll),
        rubPhase: s.rubPhase,
        rhythmHit: s.rhythmHit,
      };
      return credit;
    }

    return 0;
  }

  stopImmediate(): void {
    this.state = { stage: 'idle' };
  }

  peek(): ChalkFrame {
    return this.buildFrame(0, false, false, false);
  }

  step(dt: number): ChalkFrame {
    let remaining = Number.isFinite(dt) && dt > 0 ? dt : 0;
    let commitDelta = 0;
    let justStartedSwipe = false;
    let justFinishedTap = false;
    let committedRhythm = false;

    while (true) {
      const s = this.state;
      if (s.stage === 'idle') break;

      if (s.stage === 'enter') {
        const needed = ENTER_DURATION - s.elapsed;
        if (remaining >= needed) {
          remaining -= needed;
          this.state = {
            stage: 'rubbing',
            rubPhase: 0,
            rhythmHit: false,
            scrubAccum: 0,
            lastEmittedSwipe: -1,
            pendingSwipe: false,
          };
          continue;
        }
        s.elapsed += remaining;
        remaining = 0;
        break;
      }

      if (s.stage === 'rubbing') {
        if (s.lastEmittedSwipe < 0) {
          s.lastEmittedSwipe = 0;
          s.pendingSwipe = false;
          justStartedSwipe = true;
        }

        if (s.rubPhase >= 1) {
          if (s.pendingSwipe || SWIPE_COUNT - 1 > s.lastEmittedSwipe) {
            s.lastEmittedSwipe = SWIPE_COUNT - 1;
            s.pendingSwipe = false;
            justStartedSwipe = true;
          }
          commitDelta = 1;
          committedRhythm = s.rhythmHit;
          justFinishedTap = true;
          this.state = {
            stage: 'finish',
            elapsed: 0,
            rhythmHit: s.rhythmHit,
          };
          continue;
        }

        if (remaining <= 0) {
          const { swipeIndex } = swipeMetrics(s.rubPhase);
          if (s.pendingSwipe || swipeIndex > s.lastEmittedSwipe) {
            s.lastEmittedSwipe = Math.max(s.lastEmittedSwipe, swipeIndex);
            s.pendingSwipe = false;
            justStartedSwipe = true;
          }
          break;
        }

        const rate = (s.rhythmHit ? RHYTHM_SPEED_MULT : 1) / RUB_DURATION;
        const timeNeeded = (1 - s.rubPhase) / rate;

        if (remaining >= timeNeeded) {
          remaining -= timeNeeded;
          s.rubPhase = 1;
          if (s.pendingSwipe || SWIPE_COUNT - 1 > s.lastEmittedSwipe) {
            s.lastEmittedSwipe = SWIPE_COUNT - 1;
            s.pendingSwipe = false;
            justStartedSwipe = true;
          }
          commitDelta = 1;
          committedRhythm = s.rhythmHit;
          justFinishedTap = true;
          this.state = {
            stage: 'finish',
            elapsed: 0,
            rhythmHit: s.rhythmHit,
          };
          continue;
        }

        s.rubPhase = clamp01(s.rubPhase + remaining * rate);
        remaining = 0;
        const { swipeIndex } = swipeMetrics(s.rubPhase);
        if (s.pendingSwipe || swipeIndex > s.lastEmittedSwipe) {
          s.lastEmittedSwipe = Math.max(s.lastEmittedSwipe, swipeIndex);
          s.pendingSwipe = false;
          justStartedSwipe = true;
        }
        break;
      }

      if (s.stage === 'finish') {
        const needed = FINISH_DURATION - s.elapsed;
        if (remaining >= needed) {
          remaining -= needed;
          this.state = { stage: 'idle' };
          continue;
        }
        s.elapsed += remaining;
        remaining = 0;
        break;
      }

      const needed = CANCEL_DURATION - s.elapsed;
      if (remaining >= needed) {
        remaining -= needed;
        this.state = { stage: 'idle' };
        continue;
      }
      s.elapsed += remaining;
      remaining = 0;
      break;
    }

    return this.buildFrame(commitDelta, justStartedSwipe, justFinishedTap, committedRhythm);
  }

  private buildFrame(
    commitDelta: number,
    justStartedSwipe: boolean,
    justFinishedTap: boolean,
    committedRhythm: boolean,
  ): ChalkFrame {
    const s = this.state;
    switch (s.stage) {
      case 'idle':
        return {
          stage: 'idle',
          active: false,
          blend: 0,
          rubPhase: 0,
          swipeIndex: 0,
          swipeProgress: 0,
          swipeSpeed: 0,
          cueRoll: 0,
          sweetSpot: false,
          rhythmHit: commitDelta > 0 ? committedRhythm : false,
          commitDelta,
          justStartedSwipe,
          justFinishedTap,
        };
      case 'enter':
        return {
          stage: 'enter',
          active: true,
          blend: computeBlend(s),
          rubPhase: 0,
          swipeIndex: 0,
          swipeProgress: 0,
          swipeSpeed: 0,
          cueRoll: computeRoll(s),
          sweetSpot: false,
          rhythmHit: false,
          commitDelta,
          justStartedSwipe,
          justFinishedTap,
        };
      case 'rubbing': {
        const { swipeIndex, swipeProgress } = swipeMetrics(s.rubPhase);
        return {
          stage: 'rubbing',
          active: true,
          blend: 1,
          rubPhase: s.rubPhase,
          swipeIndex,
          swipeProgress,
          swipeSpeed: Math.sin(swipeProgress * Math.PI),
          cueRoll: computeRoll(s),
          sweetSpot: !s.rhythmHit && s.rubPhase >= SWEET_SPOT_MIN && s.rubPhase <= SWEET_SPOT_MAX,
          rhythmHit: s.rhythmHit,
          commitDelta,
          justStartedSwipe,
          justFinishedTap,
        };
      }
      case 'finish':
        return {
          stage: 'finish',
          active: true,
          blend: computeBlend(s),
          rubPhase: 1,
          swipeIndex: SWIPE_COUNT - 1,
          swipeProgress: 1,
          swipeSpeed: 0,
          cueRoll: computeRoll(s),
          sweetSpot: false,
          rhythmHit: s.rhythmHit,
          commitDelta,
          justStartedSwipe,
          justFinishedTap,
        };
      case 'cancel': {
        const { swipeIndex, swipeProgress } = swipeMetrics(s.rubPhase);
        return {
          stage: 'cancel',
          active: true,
          blend: computeBlend(s),
          rubPhase: s.rubPhase,
          swipeIndex,
          swipeProgress,
          swipeSpeed: 0,
          cueRoll: computeRoll(s),
          sweetSpot: false,
          rhythmHit: s.rhythmHit,
          commitDelta,
          justStartedSwipe,
          justFinishedTap,
        };
      }
    }
  }
}
