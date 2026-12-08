import type { GameVariant } from '../variants.ts';

export const CUE_STYLE_IDS = ['classic', 'maple', 'rosewood', 'carbon', 'ivory', 'imperial'] as const;
export type CueStyleId = (typeof CUE_STYLE_IDS)[number];

export type CueVisualPattern = 'ash4' | 'maple4' | 'rosewood4' | 'carbon' | 'ivory6' | 'imperial6';

export const HAND_GESTURE_IDS = ['classic-open', 'closed-loop', 'rhythm-tap', 'master-arch'] as const;
export type HandGestureId = (typeof HAND_GESTURE_IDS)[number];

export const HAND_ACCESSORY_IDS = ['none', 'glove', 'watch', 'beads'] as const;
export type HandAccessoryId = (typeof HAND_ACCESSORY_IDS)[number];

const CUE_STYLE_ID_SET: ReadonlySet<string> = new Set(CUE_STYLE_IDS);
const HAND_GESTURE_ID_SET: ReadonlySet<string> = new Set(HAND_GESTURE_IDS);
const HAND_ACCESSORY_ID_SET: ReadonlySet<string> = new Set(HAND_ACCESSORY_IDS);

export function isCueStyleId(value: unknown): value is CueStyleId {
  return typeof value === 'string' && CUE_STYLE_ID_SET.has(value);
}

export function isHandGestureId(value: unknown): value is HandGestureId {
  return typeof value === 'string' && HAND_GESTURE_ID_SET.has(value);
}

export function isHandAccessoryId(value: unknown): value is HandAccessoryId {
  return typeof value === 'string' && HAND_ACCESSORY_ID_SET.has(value);
}

export interface HandicapPlan {
  readonly enabled: boolean;
  readonly variant: GameVariant;
  readonly ratingDiff: number;
  readonly startingScores: readonly [number, number];
  readonly raceTargets: readonly [number, number];
  readonly description: string;
}
