// Compatibility re-export shim for Wave 1 parallel edits (canonical module: shared/smartZones.ts).

export {
  ARMCHAIR_SEAT_H,
  ARMCHAIR_XS,
  ARMCHAIR_Z,
  SIDE_TABLE_XS,
  SIDE_TABLE_Z,
  SmartZoneAllocator,
  TROPHY_TABLE_R,
  TROPHY_TABLE_X,
  TROPHY_TABLE_Z,
  buildRoomSmartSlots,
  clampOutsideTable,
  isPointInSightlineCone,
  sightlineClearance,
} from '../../shared/smartZones.ts';
export type {
  AssignOffTurnSlotsParams,
  SightlineQuery,
  SmartSlot,
  SmartSlotKind,
} from '../../shared/smartZones.ts';
