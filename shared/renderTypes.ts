// Shared render/motion contract types decouple UI, game controllers, and 3D renderers.

import type { AvatarActivity, EmoteId } from './avatar.ts';
import type { DisruptionKind } from './disruption.ts';
import type { HandGestureId } from './progression/types.ts';
import type { SmartSlotKind } from './smartZones.ts';

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';
export type MaterialTier = 'fast' | 'standard' | 'physical';

export interface ActiveEmoteState {
  readonly emote: EmoteId;
  readonly elapsed: number;
  readonly duration: number;
  readonly weight: number;
  readonly phase: number;
}

export interface ResolvedSeatAction {
  readonly kind: DisruptionKind;
  readonly elapsed: number;
  readonly duration: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly playerDirected: boolean;
  readonly seed: number;
  readonly predicted?: boolean;
}

export interface ResolvedSeatMotion {
  readonly seat: number;
  readonly activity: AvatarActivity;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly speed: number;
  readonly walkPhase: number;
  readonly aimCueX: number;
  readonly aimCueZ: number;
  readonly aimDirX: number;
  readonly aimDirZ: number;
  readonly aimEl: number;
  readonly aimOa: number;
  readonly aimOb: number;
  readonly pull: number;
  readonly chalkPhase: number;
  readonly usingRest: boolean;
  readonly slotKind: SmartSlotKind | null;
  readonly slotSeatY: number;
  readonly activeEmote: ActiveEmoteState | null;
  readonly activeAction?: ResolvedSeatAction | null;
  readonly lookPitch?: number;
  readonly handGesture?: HandGestureId;
  readonly gazeTarget: readonly [number, number, number];
  readonly idleClock: number;
  readonly wristCockRad?: number;
  readonly standUpCueLead?: number;
  readonly standUpChestLead?: number;
  readonly standUpHipLead?: number;
  readonly standUpHeadLag?: number;
  readonly quietEyeLock?: boolean;
  readonly cueLift?: number;
  readonly handLift?: number;
}

export type TriangleStyle = 'triangle15' | 'diamond9' | 'triangle6' | 'diamond4';

type RefereeTaskKind = 'respot' | 'respotPool' | 'replace' | 'rerack';

export type RefereePhase =
  | 'standby'
  | 'walkToSource'
  | 'reachAndPick'
  | 'carryToTarget'
  | 'reachAndPlace'
  | 'rackLower'
  | 'rackSettle'
  | 'rackLift'
  | 'retreat';

export interface RefereeMotionState {
  readonly visible: boolean;
  readonly phase: RefereePhase;
  readonly phaseProgress: number;
  readonly activeTaskKind: RefereeTaskKind | null;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly speed: number;
  readonly walkPhase: number;
  readonly reachHand: 'left' | 'right' | 'both' | 'none';
  readonly reachTarget: readonly [number, number, number] | null;
  readonly reachWeight: number;
  readonly triangleProp: {
    readonly visible: boolean;
    readonly style: TriangleStyle;
    readonly carryWeight: number;
    readonly worldPos: readonly [number, number, number];
    readonly yaw: number;
  };
  readonly gazeTarget: readonly [number, number, number];
  readonly expressions: {
    readonly blink: number;
    readonly smile: number;
    readonly attentive: number;
  };
  readonly idleClock: number;
}
