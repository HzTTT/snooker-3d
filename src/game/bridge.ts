// Compatibility re-export shim for Wave 1 parallel edits (canonical module: shared/bridge.ts).

export {
  BRIDGE_ACCESSORIES,
  BRIDGE_POSTURES,
  POSTURE_HYSTERESIS,
  computeArmFloorY,
  computeBridgePlacement,
  createBridgeLocalSurfaceFn,
  getBridgeAccessoryMeta,
  getBridgePostureMeta,
  isBridgeAccessoryId,
  nextBridgeAccessory,
  parseBridgeAccessory,
  smoothTableSurfaceY,
  tableSurfaceY,
} from '../../shared/bridge.ts';
export type {
  BridgeAccessoryId,
  BridgeAccessoryMeta,
  BridgePlacement,
  BridgePosture,
  BridgePostureMemory,
  BridgePostureMeta,
  BridgeQuery,
  RestPreference,
} from '../../shared/bridge.ts';
