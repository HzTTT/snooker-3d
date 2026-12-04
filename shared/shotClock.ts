export const DEFAULT_SHOT_CLOCK_SEC = 25;
export const SHOT_CLOCK_OPTIONS = [0, 20, 25, 35] as const;
export type ShotClockSec = (typeof SHOT_CLOCK_OPTIONS)[number];
export const SHOT_CLOCK_WARNING_SEC = 10;
export const SHOT_CLOCK_URGENT_SEC = 5;
export const SHOT_CLOCK_POST_SHOT_GRACE_MS = 500;

export interface ShotClockState {
  readonly seat: number;
  readonly startedAt: number;
  readonly deadlineAt: number;
  readonly durationMs: number;
}

export function isShotClockSec(v: unknown): v is ShotClockSec {
  return v === 0 || v === 20 || v === 25 || v === 35;
}

export function parseShotClockSec(v: unknown, fallback: ShotClockSec = DEFAULT_SHOT_CLOCK_SEC): ShotClockSec {
  return isShotClockSec(v) ? v : fallback;
}

export function createShotClockState(
  seat: number,
  startedAt: number,
  clockSec: ShotClockSec,
): ShotClockState | null {
  if (clockSec <= 0 || !Number.isInteger(seat) || seat < 0 || !Number.isFinite(startedAt)) {
    return null;
  }
  const durationMs = clockSec * 1000;
  return {
    seat,
    startedAt,
    deadlineAt: startedAt + durationMs,
    durationMs,
  };
}

export function parseShotClockState(v: unknown): ShotClockState | null {
  if (!v || typeof v !== 'object') return null;
  const raw = v as Record<string, unknown>;
  if (
    typeof raw.seat !== 'number' ||
    !Number.isInteger(raw.seat) ||
    raw.seat < 0 ||
    typeof raw.startedAt !== 'number' ||
    !Number.isFinite(raw.startedAt) ||
    typeof raw.deadlineAt !== 'number' ||
    !Number.isFinite(raw.deadlineAt) ||
    typeof raw.durationMs !== 'number' ||
    !Number.isFinite(raw.durationMs) ||
    raw.durationMs <= 0 ||
    raw.deadlineAt <= raw.startedAt
  ) {
    return null;
  }
  return {
    seat: raw.seat,
    startedAt: raw.startedAt,
    deadlineAt: raw.deadlineAt,
    durationMs: raw.durationMs,
  };
}

export function rebaseShotClockToLocal(
  clock: ShotClockState | null | undefined,
  serverNow?: number,
  localNow: number = Date.now(),
): ShotClockState | null {
  if (!clock) return null;
  if (typeof serverNow !== 'number' || !Number.isFinite(serverNow)) {
    return { ...clock };
  }
  const offset = localNow - serverNow;
  return {
    seat: clock.seat,
    startedAt: clock.startedAt + offset,
    deadlineAt: clock.deadlineAt + offset,
    durationMs: clock.durationMs,
  };
}

export function computeShotClockRemainingMs(clock: ShotClockState | null, nowMs: number): number | null {
  if (!clock || !Number.isFinite(nowMs)) return null;
  if (nowMs < clock.startedAt) return clock.durationMs;
  return Math.max(0, clock.deadlineAt - nowMs);
}

export function isShotClockExpired(clock: ShotClockState | null, nowMs: number): boolean {
  return clock !== null && Number.isFinite(nowMs) && nowMs >= clock.deadlineAt;
}
