import { loadRiggedHumanoid, parseHumanoidGlbBuffer } from './vrmHumanoidAsset.ts';
import type { PbrTextureBundle, RiggedHumanoidAsset, SpringColliderDef } from './vrmHumanoidAsset.ts';

export const REFEREE_MODEL_URL = '/models/referee-female.glb';
export const PLAYER_MODEL_URL = '/models/player-humanoid.glb';

export type { PbrTextureBundle, SpringColliderDef };

export type RiggedRefereeAsset = RiggedHumanoidAsset;

export async function parseRefereeGlbBuffer(buffer: ArrayBuffer): Promise<RiggedRefereeAsset> {
  return parseHumanoidGlbBuffer(buffer, 'referee', 'RefereeAssetRoot');
}

export async function loadRiggedReferee(url: string = REFEREE_MODEL_URL): Promise<RiggedRefereeAsset> {
  return loadRiggedHumanoid(url, 'referee', 'RefereeAssetRoot');
}

export async function parsePlayerGlbBuffer(buffer: ArrayBuffer): Promise<RiggedHumanoidAsset> {
  return parseHumanoidGlbBuffer(buffer, 'avatar', 'PlayerAssetRoot');
}

export async function loadRiggedPlayer(url: string = PLAYER_MODEL_URL): Promise<RiggedHumanoidAsset> {
  return loadRiggedHumanoid(url, 'avatar', 'PlayerAssetRoot');
}
