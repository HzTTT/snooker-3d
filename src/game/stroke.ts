import { PHYS } from '../../shared/constants.ts';
import { MIN_CUE_SPEED } from '../../shared/match.ts';

export type StrokeStage = 'backswing' | 'deliver' | 'followThrough' | 'recover' | 'done';

export type StrokeSubPhase =
  | 'draw'
  | 'apexPause'
  | 'deliver'
  | 'followDrive'
  | 'movingHold'
  | 'staggerStandUp'
  | 'done';

export interface StrokeConfig {
  speed: number;
  startPull: number;
  alreadyDrawn: boolean;
  maxCueSpeed?: number;
}

export interface StrokeFrame {
  stage: StrokeStage;
  subPhase: StrokeSubPhase;
  pull: number;
  tipDip: number;
  handLift: number;
  cueLift: number;
  cueVisible: boolean;
  handVisible: boolean;
  impactTriggered: boolean;
  cameraCanFollow: boolean;
  done: boolean;
  apexPauseProgress: number;
  movingHoldOffset: number;
  wristCockRad: number;
  standUpCueLead: number;
  standUpChestLead: number;
  standUpHipLead: number;
  standUpHeadLag: number;
  quietEyeLock: boolean;
}

const MIN_PEAK_PULL = 0.09;
const MAX_PEAK_PULL = 0.36;
const DRAWN_PAUSE_DURATION = 0.065;
const MIN_DRAW_DURATION = 0.18;
const MAX_DRAW_DURATION = 0.28;
const APEX_PAUSE_DURATION = 0.075;
const SLOW_DELIVER_DURATION = 0.095;
const FAST_DELIVER_DURATION = 0.055;
const MIN_FOLLOW_DURATION = 0.15;
const MAX_FOLLOW_DURATION = 0.22;
const FOLLOW_HOLD_TAIL = 0.075;
const MIN_FOLLOW_DEPTH = 0.085;
const MAX_FOLLOW_DEPTH = 0.21;
const MAX_TIP_DIP = 0.014;
const CAMERA_FOLLOW_RATIO = 0.55;
const RECOVER_DURATION = 0.32;
const RECOVER_CUE_LIFT = 0.14;
const RECOVER_HAND_LIFT = 0.11;
const RECOVER_RETRACT = 0.075;

const FEATHER_DURATION = 0.95;
const FEATHER_MIN_PULL = 0.015;
const FEATHER_MAX_PULL = 0.135;
const FEATHER_REST_PULL = 0.02;

export const SHIFT_PULL_CANCEL_FRAC = 0.06;
export const SHIFT_PULL_REST_PULL = 0.02;
export const SHIFT_PULL_MAX_EXTRA = 0.36;

export interface ShiftPullFrame {
  active: boolean;
  frac: number;
  targetFrac: number;
  pull: number;
  inCancelZone: boolean;
  hasCharged: boolean;
  milestoneCrossed: number | null;
}

export interface ShiftPullRelease {
  shouldFire: boolean;
  frac: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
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
  readonly apexPauseDuration: number;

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
      this.apexPauseDuration = DRAWN_PAUSE_DURATION;
      this.backswingDuration = DRAWN_PAUSE_DURATION;
    } else {
      this.drawDuration = lerp(MIN_DRAW_DURATION, MAX_DRAW_DURATION, speedNorm);
      this.apexPauseDuration = APEX_PAUSE_DURATION;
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
      const inApexPause = this.alreadyDrawn || this.elapsed >= this.drawDuration;
      const apexPauseProgress = inApexPause
        ? clamp((this.elapsed - this.drawDuration) / Math.max(1e-4, this.apexPauseDuration), 0, 1)
        : 0;
      const movingHoldOffset = inApexPause ? Math.sin(apexPauseProgress * Math.PI) * 0.0018 : 0;
      const pull = this.alreadyDrawn
        ? lerp(this.startPull, this.peakPull, easeOutCubic(apexPauseProgress)) + movingHoldOffset
        : this.elapsed < this.drawDuration
          ? lerp(this.startPull, this.peakPull, easeOutCubic(this.elapsed / this.drawDuration))
          : this.peakPull + movingHoldOffset;
      const drawRatio = this.peakPull > 1e-4 ? clamp(pull / this.peakPull, 0, 1) : 1;

      return {
        stage: 'backswing',
        subPhase: inApexPause ? 'apexPause' : 'draw',
        pull,
        tipDip: 0,
        handLift: 0,
        cueLift: 0,
        cueVisible: true,
        handVisible: true,
        impactTriggered,
        cameraCanFollow: false,
        done: false,
        apexPauseProgress,
        movingHoldOffset,
        wristCockRad: 0.085 * drawRatio,
        standUpCueLead: 0,
        standUpChestLead: 0,
        standUpHipLead: 0,
        standUpHeadLag: 0,
        quietEyeLock: true,
      };
    }

    if (this.elapsed < this.impactTime) {
      const u = (this.elapsed - this.backswingDuration) / this.deliverDuration;
      const accel = easeInCubic(u);
      return {
        stage: 'deliver',
        subPhase: 'deliver',
        pull: this.peakPull * (1 - accel),
        tipDip: 0,
        handLift: 0,
        cueLift: 0,
        cueVisible: true,
        handVisible: true,
        impactTriggered,
        cameraCanFollow: false,
        done: false,
        apexPauseProgress: 1,
        movingHoldOffset: 0,
        wristCockRad: 0.085 * (1 - accel),
        standUpCueLead: 0,
        standUpChestLead: 0,
        standUpHipLead: 0,
        standUpHeadLag: 0,
        quietEyeLock: true,
      };
    }

    if (this.elapsed < this.followEnd) {
      const localT = this.elapsed - this.impactTime;
      const progress = localT / this.followDuration;
      const moveDuration = Math.max(0.01, this.followDuration - FOLLOW_HOLD_TAIL);
      const inMovingHold = localT >= moveDuration;
      const moveProgress = clamp(localT / moveDuration, 0, 1);
      const holdU = inMovingHold ? clamp((localT - moveDuration) / Math.max(1e-4, FOLLOW_HOLD_TAIL), 0, 1) : 0;
      const movingHoldOffset = inMovingHold ? -Math.sin(holdU * Math.PI) * 0.0022 : 0;
      const pull = -this.followDepth * easeOutCubic(moveProgress) + movingHoldOffset;
      const dipProgress = clamp((progress - 0.35) / 0.65, 0, 1);
      const tipDip = MAX_TIP_DIP * easeInOutCubic(dipProgress);

      return {
        stage: 'followThrough',
        subPhase: inMovingHold ? 'movingHold' : 'followDrive',
        pull,
        tipDip,
        handLift: 0,
        cueLift: 0,
        cueVisible: true,
        handVisible: true,
        impactTriggered,
        cameraCanFollow: progress >= CAMERA_FOLLOW_RATIO,
        done: false,
        apexPauseProgress: 0,
        movingHoldOffset,
        wristCockRad: -0.14 * easeOutCubic(moveProgress),
        standUpCueLead: 0,
        standUpChestLead: 0,
        standUpHipLead: 0,
        standUpHeadLag: 0,
        quietEyeLock: progress < CAMERA_FOLLOW_RATIO,
      };
    }

    if (this.elapsed < this.totalDuration) {
      const u = (this.elapsed - this.followEnd) / RECOVER_DURATION;
      const standUpCueLead = smoothstep01(u / 0.62);
      const standUpChestLead = smoothstep01((u - 0.14) / 0.68);
      const standUpHipLead = smoothstep01((u - 0.28) / 0.72);
      const standUpHeadLag = smoothstep01((u - 0.42) / 0.58);
      const eased = easeInOutCubic(u);

      return {
        stage: 'recover',
        subPhase: 'staggerStandUp',
        pull: -this.followDepth + RECOVER_RETRACT * standUpCueLead,
        tipDip: MAX_TIP_DIP * (1 - standUpCueLead),
        handLift: RECOVER_HAND_LIFT * standUpCueLead,
        cueLift: RECOVER_CUE_LIFT * eased,
        cueVisible: true,
        handVisible: true,
        impactTriggered,
        cameraCanFollow: true,
        done: false,
        apexPauseProgress: 0,
        movingHoldOffset: 0,
        wristCockRad: -0.14 * (1 - standUpCueLead),
        standUpCueLead,
        standUpChestLead,
        standUpHipLead,
        standUpHeadLag,
        quietEyeLock: false,
      };
    }

    return {
      stage: 'done',
      subPhase: 'done',
      pull: -this.followDepth + RECOVER_RETRACT,
      tipDip: 0,
      handLift: RECOVER_HAND_LIFT,
      cueLift: RECOVER_CUE_LIFT,
      cueVisible: false,
      handVisible: false,
      impactTriggered,
      cameraCanFollow: true,
      done: true,
      apexPauseProgress: 0,
      movingHoldOffset: 0,
      wristCockRad: 0,
      standUpCueLead: 1,
      standUpChestLead: 1,
      standUpHipLead: 1,
      standUpHeadLag: 1,
      quietEyeLock: false,
    };
  }
}

export class FeatherMotion {
  private isActive = false;
  private elapsed = 0;

  get active(): boolean {
    return this.isActive;
  }

  get progress(): number {
    return this.isActive ? clamp(this.elapsed / FEATHER_DURATION, 0, 1) : 0;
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
    const cyclePhase = (u * 2) % 1;
    const warped = Math.pow(cyclePhase, 0.88);
    const wave = Math.pow(0.5 * (1 - Math.cos(warped * Math.PI * 2)), 0.72);
    return FEATHER_MIN_PULL + (FEATHER_MAX_PULL - FEATHER_MIN_PULL) * wave;
  }
}

function computeShiftPullTravelPx(anchorY: number, viewportHeight: number): number {
  const safeH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 720;
  const preferred = clamp(safeH * 0.34, 180, 320);
  const available = Math.max(96, safeH - anchorY - 16);
  return clamp(Math.min(preferred, available), 96, 320);
}

export class ShiftPullStroke {
  private isActive = false;
  private anchorY: number | null = null;
  private travelPx = 240;
  private targetFrac = 0;
  private currentFrac = 0;
  private hasCharged = false;
  private lastMilestone = 0;

  get active(): boolean {
    return this.isActive;
  }

  get frac(): number {
    return this.currentFrac;
  }

  get targetFracValue(): number {
    return this.targetFrac;
  }

  get inCancelZone(): boolean {
    return this.targetFrac <= SHIFT_PULL_CANCEL_FRAC;
  }

  get hasChargedEver(): boolean {
    return this.hasCharged;
  }

  begin(initialY: number | null, viewportHeight: number): void {
    this.isActive = true;
    this.targetFrac = 0;
    this.currentFrac = 0;
    this.hasCharged = false;
    this.lastMilestone = 0;
    if (initialY !== null && Number.isFinite(initialY)) {
      this.anchorY = initialY;
      this.travelPx = computeShiftPullTravelPx(initialY, viewportHeight);
    } else {
      this.anchorY = null;
      const safeH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 720;
      this.travelPx = clamp(safeH * 0.34, 180, 320);
    }
  }

  updatePointer(clientY: number, viewportHeight: number): void {
    if (!this.isActive || !Number.isFinite(clientY)) return;
    if (this.anchorY === null) {
      this.anchorY = clientY;
      this.travelPx = computeShiftPullTravelPx(clientY, viewportHeight);
      return;
    }
    if (clientY < this.anchorY && !this.hasCharged) {
      this.anchorY = clientY;
      this.travelPx = computeShiftPullTravelPx(clientY, viewportHeight);
    }
    const deltaY = Math.max(0, clientY - this.anchorY);
    this.targetFrac = clamp(deltaY / this.travelPx, 0, 1);
    if (this.targetFrac > SHIFT_PULL_CANCEL_FRAC) {
      this.hasCharged = true;
    }
  }

  step(dt: number): ShiftPullFrame {
    if (!this.isActive) {
      return {
        active: false,
        frac: 0,
        targetFrac: 0,
        pull: SHIFT_PULL_REST_PULL,
        inCancelZone: true,
        hasCharged: false,
        milestoneCrossed: null,
      };
    }
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const rate = lerp(28, 16, this.currentFrac);
    const alpha = safeDt > 0 ? 1 - Math.exp(-rate * safeDt) : 0;
    this.currentFrac += (this.targetFrac - this.currentFrac) * alpha;
    if (Math.abs(this.targetFrac - this.currentFrac) < 1e-4) {
      this.currentFrac = this.targetFrac;
    }

    const bucket = Math.floor(this.currentFrac * 4 + 1e-6);
    let milestoneCrossed: number | null = null;
    if (bucket > this.lastMilestone) {
      milestoneCrossed = bucket / 4;
      this.lastMilestone = bucket;
    } else if (bucket < this.lastMilestone) {
      this.lastMilestone = bucket;
    }

    return {
      active: true,
      frac: this.currentFrac,
      targetFrac: this.targetFrac,
      pull: SHIFT_PULL_REST_PULL + this.currentFrac * SHIFT_PULL_MAX_EXTRA,
      inCancelZone: this.targetFrac <= SHIFT_PULL_CANCEL_FRAC,
      hasCharged: this.hasCharged,
      milestoneCrossed,
    };
  }

  release(): ShiftPullRelease {
    if (!this.isActive) {
      return { shouldFire: false, frac: 0 };
    }
    const finalFrac = clamp(this.targetFrac, 0, 1);
    this.cancel();
    if (finalFrac <= SHIFT_PULL_CANCEL_FRAC) {
      return { shouldFire: false, frac: 0 };
    }
    return { shouldFire: true, frac: finalFrac };
  }

  cancel(): void {
    this.isActive = false;
    this.anchorY = null;
    this.travelPx = 240;
    this.targetFrac = 0;
    this.currentFrac = 0;
    this.hasCharged = false;
    this.lastMilestone = 0;
  }
}
