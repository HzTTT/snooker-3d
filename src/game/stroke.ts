import { PHYS } from '../../shared/constants.ts';
import { MIN_CUE_SPEED } from '../../shared/match.ts';

export type StrokeStage = 'backswing' | 'deliver' | 'followThrough' | 'recover' | 'done';

export interface StrokeConfig {
  speed: number;
  startPull: number;
  alreadyDrawn: boolean;
  maxCueSpeed?: number;
}

export interface StrokeFrame {
  stage: StrokeStage;
  pull: number;
  tipDip: number;
  handLift: number;
  cueLift: number;
  cueVisible: boolean;
  handVisible: boolean;
  impactTriggered: boolean;
  cameraCanFollow: boolean;
  done: boolean;
}

const MIN_PEAK_PULL = 0.09;
const MAX_PEAK_PULL = 0.36;
const DRAWN_PAUSE_DURATION = 0.055;
const MIN_DRAW_DURATION = 0.18;
const MAX_DRAW_DURATION = 0.28;
const APEX_PAUSE_DURATION = 0.05;
const SLOW_DELIVER_DURATION = 0.095;
const FAST_DELIVER_DURATION = 0.055;
const MIN_FOLLOW_DURATION = 0.13;
const MAX_FOLLOW_DURATION = 0.2;
const FOLLOW_HOLD_TAIL = 0.06;
const MIN_FOLLOW_DEPTH = 0.085;
const MAX_FOLLOW_DEPTH = 0.21;
const MAX_TIP_DIP = 0.014;
const CAMERA_FOLLOW_RATIO = 0.55;
const RECOVER_DURATION = 0.26;
const RECOVER_CUE_LIFT = 0.14;
const RECOVER_HAND_LIFT = 0.11;
const RECOVER_RETRACT = 0.075;

const FEATHER_DURATION = 0.95;
const FEATHER_MIN_PULL = 0.015;
const FEATHER_MAX_PULL = 0.135;
const FEATHER_REST_PULL = 0.02;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u;
}

function easeInOutCubic(t: number): number {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export class StrokeMotion {
  readonly peakPull: number;
  readonly followDepth: number;
  readonly impactTime: number;
  readonly totalDuration: number;

  private readonly startPull: number;
  private readonly alreadyDrawn: boolean;
  private readonly drawDuration: number;
  private readonly backswingDuration: number;
  private readonly deliverDuration: number;
  private readonly followDuration: number;
  private readonly followEnd: number;

  private elapsed = 0;
  private hasImpacted = false;

  constructor(config: StrokeConfig) {
    const maxCueSpeed =
      config.maxCueSpeed !== undefined && Number.isFinite(config.maxCueSpeed) && config.maxCueSpeed > MIN_CUE_SPEED
        ? config.maxCueSpeed
        : PHYS.maxCueSpeed;
    const speedNorm = clamp(
      (config.speed - MIN_CUE_SPEED) / (maxCueSpeed - MIN_CUE_SPEED),
      0,
      1,
    );
    this.startPull = Number.isFinite(config.startPull) ? Math.max(0, config.startPull) : FEATHER_REST_PULL;
    this.alreadyDrawn = config.alreadyDrawn;

    const scaledPeak = lerp(MIN_PEAK_PULL, MAX_PEAK_PULL, speedNorm);
    this.peakPull = this.alreadyDrawn ? Math.max(scaledPeak, this.startPull) : scaledPeak;
    this.followDepth = lerp(MIN_FOLLOW_DEPTH, MAX_FOLLOW_DEPTH, speedNorm);

    if (this.alreadyDrawn) {
      this.drawDuration = 0;
      this.backswingDuration = DRAWN_PAUSE_DURATION;
    } else {
      this.drawDuration = lerp(MIN_DRAW_DURATION, MAX_DRAW_DURATION, speedNorm);
      this.backswingDuration = this.drawDuration + APEX_PAUSE_DURATION;
    }

    this.deliverDuration = lerp(SLOW_DELIVER_DURATION, FAST_DELIVER_DURATION, speedNorm);
    this.followDuration = lerp(MIN_FOLLOW_DURATION, MAX_FOLLOW_DURATION, speedNorm);
    this.impactTime = this.backswingDuration + this.deliverDuration;
    this.followEnd = this.impactTime + this.followDuration;
    this.totalDuration = this.followEnd + RECOVER_DURATION;
  }

  step(dt: number): StrokeFrame {
    if (Number.isFinite(dt) && dt > 0) {
      this.elapsed += dt;
    }

    let impactTriggered = false;
    if (!this.hasImpacted && this.elapsed >= this.impactTime) {
      this.hasImpacted = true;
      impactTriggered = true;
    }

    if (this.elapsed < this.backswingDuration) {
      const pull = this.alreadyDrawn
        ? lerp(this.startPull, this.peakPull, easeOutCubic(this.elapsed / this.backswingDuration))
        : this.elapsed < this.drawDuration
          ? lerp(this.startPull, this.peakPull, easeOutCubic(this.elapsed / this.drawDuration))
          : this.peakPull;

      return {
        stage: 'backswing',
        pull,
        tipDip: 0,
        handLift: 0,
        cueLift: 0,
        cueVisible: true,
        handVisible: true,
        impactTriggered,
        cameraCanFollow: false,
        done: false,
      };
    }

    if (this.elapsed < this.impactTime) {
      const u = (this.elapsed - this.backswingDuration) / this.deliverDuration;
      return {
        stage: 'deliver',
        pull: this.peakPull * (1 - easeInCubic(u)),
        tipDip: 0,
        handLift: 0,
        cueLift: 0,
        cueVisible: true,
        handVisible: true,
        impactTriggered,
        cameraCanFollow: false,
        done: false,
      };
    }

    if (this.elapsed < this.followEnd) {
      const localT = this.elapsed - this.impactTime;
      const progress = localT / this.followDuration;
      const moveDuration = Math.max(0.01, this.followDuration - FOLLOW_HOLD_TAIL);
      const moveProgress = clamp(localT / moveDuration, 0, 1);
      const pull = -this.followDepth * easeOutCubic(moveProgress);
      const dipProgress = clamp((progress - 0.35) / 0.65, 0, 1);
      const tipDip = MAX_TIP_DIP * easeInOutCubic(dipProgress);

      return {
        stage: 'followThrough',
        pull,
        tipDip,
        handLift: 0,
        cueLift: 0,
        cueVisible: true,
        handVisible: true,
        impactTriggered,
        cameraCanFollow: progress >= CAMERA_FOLLOW_RATIO,
        done: false,
      };
    }

    if (this.elapsed < this.totalDuration) {
      const u = (this.elapsed - this.followEnd) / RECOVER_DURATION;
      const eased = easeInOutCubic(u);
      return {
        stage: 'recover',
        pull: -this.followDepth + RECOVER_RETRACT * eased,
        tipDip: MAX_TIP_DIP * (1 - eased),
        handLift: RECOVER_HAND_LIFT * eased,
        cueLift: RECOVER_CUE_LIFT * eased,
        cueVisible: true,
        handVisible: true,
        impactTriggered,
        cameraCanFollow: true,
        done: false,
      };
    }

    return {
      stage: 'done',
      pull: -this.followDepth + RECOVER_RETRACT,
      tipDip: 0,
      handLift: RECOVER_HAND_LIFT,
      cueLift: RECOVER_CUE_LIFT,
      cueVisible: false,
      handVisible: false,
      impactTriggered,
      cameraCanFollow: true,
      done: true,
    };
  }
}

export class FeatherMotion {
  private isActive = false;
  private elapsed = 0;

  get active(): boolean {
    return this.isActive;
  }

  start(): void {
    this.isActive = true;
    this.elapsed = 0;
  }

  stop(): void {
    this.isActive = false;
    this.elapsed = 0;
  }

  step(dt: number): number | null {
    if (!this.isActive) return null;
    if (Number.isFinite(dt) && dt > 0) {
      this.elapsed += dt;
    }
    if (this.elapsed >= FEATHER_DURATION) {
      this.isActive = false;
      this.elapsed = 0;
      return FEATHER_REST_PULL;
    }
    const u = this.elapsed / FEATHER_DURATION;
    const wave = 0.5 * (1 - Math.cos(u * Math.PI * 4));
    return FEATHER_MIN_PULL + (FEATHER_MAX_PULL - FEATHER_MIN_PULL) * wave;
  }
}
