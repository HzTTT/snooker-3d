import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

import { HUMANOID_BONES, HUMANOID_PARENTS } from './humanoidSkeleton.ts';
import type { HumanoidBoneName } from './humanoidSkeleton.ts';
import { createNodeSafeGltfLoader } from './vrmHumanoidAsset.ts';

const HUMANOID_CLIPS_URL = '/models/animations/humanoid-clips.vrma';

export type HumanoidClipName =
  | 'walk_male'
  | 'walk_female'
  | 'idle_male'
  | 'idle_female'
  | 'strafe_left'
  | 'strafe_right'
  | 'step_into_stance'
  | 'feather_stroke'
  | 'deliver_stroke'
  | 'stand_up_staggered'
  | 'chalk_cue'
  | 'referee_reach_spot'
  | 'referee_place_ball';

export interface ClipMeta {
  readonly duration: number;
  readonly looping: boolean;
  readonly source: string;
  readonly rootTravelMeters: number;
  readonly avgSpeedMps: number;
  readonly hipsBaseY?: number;
  readonly leftFootPlantWindows?: readonly (readonly [number, number])[];
  readonly rightFootPlantWindows?: readonly (readonly [number, number])[];
  readonly warpAnchor?: string;
  readonly impactNormTime?: number;
  readonly apexPauseWindow?: readonly [number, number];
  readonly staggerOrder?: readonly string[];
}

interface ClipTrackQuat {
  readonly times: Float32Array;
  readonly values: Float32Array;
}

interface ClipTrackVec3 {
  readonly times: Float32Array;
  readonly values: Float32Array;
}

export interface RetargetedClipData {
  readonly name: HumanoidClipName;
  readonly duration: number;
  readonly clip: THREE.AnimationClip;
  readonly meta: ClipMeta;
  readonly hipsTranslation: ClipTrackVec3 | null;
  readonly restHipsPos: THREE.Vector3;
  readonly boneRotations: Readonly<Partial<Record<HumanoidBoneName, ClipTrackQuat>>>;
}

export interface SampledClipPose {
  readonly hipsOffset: THREE.Vector3;
  readonly boneLocalQuat: Record<HumanoidBoneName, THREE.Quaternion>;
  normalizedTime: number;
  leftFootPlanted: boolean;
  rightFootPlanted: boolean;
}

export function createEmptySampledClipPose(): SampledClipPose {
  const boneLocalQuat = {} as Record<HumanoidBoneName, THREE.Quaternion>;
  for (const name of HUMANOID_BONES) {
    boneLocalQuat[name] = new THREE.Quaternion();
  }
  return {
    hipsOffset: new THREE.Vector3(),
    boneLocalQuat,
    normalizedTime: 0,
    leftFootPlanted: false,
    rightFootPlanted: false,
  };
}

function findBracket(times: Float32Array, t: number): { lo: number; hi: number; u: number } {
  const n = times.length;
  if (n <= 1 || t <= times[0]) return { lo: 0, hi: 0, u: 0 };
  const last = n - 1;
  if (t >= times[last]) return { lo: last, hi: last, u: 0 };
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = times[hi] - times[lo];
  return { lo, hi, u: span > 1e-6 ? (t - times[lo]) / span : 0 };
}

const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();

function sampleQuatTrack(track: ClipTrackQuat, t: number, out: THREE.Quaternion): void {
  const { lo, hi, u } = findBracket(track.times, t);
  const v = track.values;
  _q0.set(v[lo * 4], v[lo * 4 + 1], v[lo * 4 + 2], v[lo * 4 + 3]).normalize();
  if (lo === hi || u <= 1e-6) {
    out.copy(_q0);
    return;
  }
  _q1.set(v[hi * 4], v[hi * 4 + 1], v[hi * 4 + 2], v[hi * 4 + 3]).normalize();
  out.copy(_q0).slerp(_q1, u).normalize();
}

function sampleVec3Track(track: ClipTrackVec3, t: number, rest: THREE.Vector3, out: THREE.Vector3): void {
  const { lo, hi, u } = findBracket(track.times, t);
  const v = track.values;
  const x0 = v[lo * 3];
  const y0 = v[lo * 3 + 1];
  const z0 = v[lo * 3 + 2];
  if (lo === hi || u <= 1e-6) {
    out.set(x0 - rest.x, y0 - rest.y, z0 - rest.z);
    return;
  }
  out.set(
    x0 + (v[hi * 3] - x0) * u - rest.x,
    y0 + (v[hi * 3 + 1] - y0) * u - rest.y,
    z0 + (v[hi * 3 + 2] - z0) * u - rest.z,
  );
}

function isInPlantWindow(u: number, windows?: readonly (readonly [number, number])[]): boolean {
  if (!windows || windows.length === 0) return false;
  for (const [start, end] of windows) {
    if (u >= start && u <= end) return true;
  }
  return false;
}

export class HumanoidClipLibrary {
  readonly clips: ReadonlyMap<HumanoidClipName, RetargetedClipData>;
  private readonly sourceRigRoot: THREE.Group;
  private readonly sourceSkeleton: THREE.Skeleton;

  constructor(
    clips: Map<HumanoidClipName, RetargetedClipData>,
    sourceRigRoot: THREE.Group,
    sourceSkeleton: THREE.Skeleton,
  ) {
    this.clips = clips;
    this.sourceRigRoot = sourceRigRoot;
    this.sourceSkeleton = sourceSkeleton;
  }

  has(name: HumanoidClipName): boolean {
    return this.clips.has(name);
  }

  get(name: HumanoidClipName): RetargetedClipData | null {
    return this.clips.get(name) ?? null;
  }

  getMeta(name: HumanoidClipName): ClipMeta | null {
    return this.clips.get(name)?.meta ?? null;
  }

  sampleClip(name: HumanoidClipName, timeSec: number, out: SampledClipPose): boolean {
    const data = this.clips.get(name);
    if (!data) return false;
    const dur = Math.max(1e-4, data.duration);
    const wrapped = data.meta.looping ? ((timeSec % dur) + dur) % dur : Math.max(0, Math.min(dur, timeSec));
    const u = wrapped / dur;
    out.normalizedTime = u;

    if (data.hipsTranslation) {
      sampleVec3Track(data.hipsTranslation, wrapped, data.restHipsPos, out.hipsOffset);
    } else {
      out.hipsOffset.set(0, 0, 0);
    }

    for (const bone of HUMANOID_BONES) {
      const tr = data.boneRotations[bone];
      if (tr) {
        sampleQuatTrack(tr, wrapped, out.boneLocalQuat[bone]);
      } else {
        out.boneLocalQuat[bone].identity();
      }
    }

    out.leftFootPlanted = isInPlantWindow(u, data.meta.leftFootPlantWindows);
    out.rightFootPlanted = isInPlantWindow(u, data.meta.rightFootPlantWindows);
    return true;
  }

  retargetClipToTarget(
    name: HumanoidClipName,
    target: THREE.SkinnedMesh | THREE.Object3D,
    targetBoneNames?: Readonly<Partial<Record<HumanoidBoneName, string>>>,
  ): THREE.AnimationClip | null {
    const data = this.clips.get(name);
    if (!data) return null;
    const names: Record<string, string> = {};
    for (const hb of HUMANOID_BONES) {
      const targetName = targetBoneNames?.[hb] ?? hb;
      names[targetName] = hb;
    }
    const sourceMesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    sourceMesh.add(this.sourceRigRoot.clone(true));
    const clonedBones: THREE.Bone[] = [];
    sourceMesh.traverse((o) => {
      if (o instanceof THREE.Bone) clonedBones.push(o);
    });
    const ownedSkeleton = clonedBones.length > 0 ? new THREE.Skeleton(clonedBones) : null;
    const skel = ownedSkeleton ?? this.sourceSkeleton;
    sourceMesh.bind(skel);
    sourceMesh.updateMatrixWorld(true);

    const retargeted = SkeletonUtils.retargetClip(target, sourceMesh, data.clip, {
      names,
      hip: targetBoneNames?.hips ?? 'hips',
      preserveBoneMatrix: true,
    });
    retargeted.name = `${name}_retargeted`;
    ownedSkeleton?.dispose();
    sourceMesh.geometry.dispose();
    (sourceMesh.material as THREE.Material).dispose();
    return retargeted;
  }
}

function buildSourceRigFromVrmaScene(
  scene: THREE.Object3D,
  boneMap: ReadonlyMap<string, HumanoidBoneName>,
): {
  root: THREE.Group;
  skeleton: THREE.Skeleton;
  restHipsPos: THREE.Vector3;
} {
  const root = new THREE.Group();
  root.name = 'VrmaSourceRig';
  const boneByName = new Map<HumanoidBoneName, THREE.Bone>();
  const worldRestPos = new Map<HumanoidBoneName, THREE.Vector3>();
  scene.updateMatrixWorld(true);

  scene.traverse((obj) => {
    const hb = boneMap.get(obj.name);
    if (hb) {
      const p = new THREE.Vector3();
      obj.getWorldPosition(p);
      worldRestPos.set(hb, p);
    }
  });

  for (const hb of HUMANOID_BONES) {
    const b = new THREE.Bone();
    b.name = hb;
    boneByName.set(hb, b);
  }
  for (const hb of HUMANOID_BONES) {
    const b = boneByName.get(hb)!;
    const parentHb = HUMANOID_PARENTS[hb];
    const cur = worldRestPos.get(hb) ?? new THREE.Vector3();
    if (parentHb) {
      const p = worldRestPos.get(parentHb) ?? new THREE.Vector3();
      b.position.copy(cur).sub(p);
      boneByName.get(parentHb)!.add(b);
    } else {
      b.position.copy(cur);
      root.add(b);
    }
  }
  root.updateMatrixWorld(true);
  const bones = HUMANOID_BONES.map((hb) => boneByName.get(hb)!);
  const skeleton = new THREE.Skeleton(bones);
  const restHipsPos = (worldRestPos.get('hips') ?? new THREE.Vector3(0, 0.93, 0)).clone();
  return { root, skeleton, restHipsPos };
}

function parseHumanoidClipLibraryFromGltf(gltf: any): HumanoidClipLibrary {
  const json = gltf.parser?.json ?? {};
  const vrmaBones = json?.extensions?.VRMC_vrm_animation?.humanoid?.humanBones ?? {};
  const rawNodes: any[] = Array.isArray(json?.nodes) ? json.nodes : [];
  const nodeNameToHumanoid = new Map<string, HumanoidBoneName>();

  for (const hb of HUMANOID_BONES) {
    const entry = vrmaBones[hb];
    if (entry && typeof entry.node === 'number' && rawNodes[entry.node]?.name) {
      nodeNameToHumanoid.set(rawNodes[entry.node].name, hb);
    }
    nodeNameToHumanoid.set(hb, hb);
  }

  const { root, skeleton, restHipsPos } = buildSourceRigFromVrmaScene(gltf.scene, nodeNameToHumanoid);
  const rawMeta: Record<string, Partial<ClipMeta>> = json?.extras?.clipMeta ?? {};
  const clips = new Map<HumanoidClipName, RetargetedClipData>();

  for (const animClip of (gltf.animations ?? []) as THREE.AnimationClip[]) {
    const name = animClip.name as HumanoidClipName;
    const boneRotations: Partial<Record<HumanoidBoneName, ClipTrackQuat>> = {};
    let hipsTranslation: ClipTrackVec3 | null = null;

    for (const track of animClip.tracks) {
      const dotIdx = track.name.lastIndexOf('.');
      if (dotIdx <= 0) continue;
      const rawNodeName = track.name.slice(0, dotIdx);
      const prop = track.name.slice(dotIdx + 1);
      const hb = nodeNameToHumanoid.get(rawNodeName);
      if (!hb) continue;

      const times = new Float32Array(track.times);
      const values = new Float32Array(track.values);
      if (prop === 'quaternion') {
        boneRotations[hb] = { times, values };
      } else if (prop === 'position' && hb === 'hips') {
        hipsTranslation = { times, values };
      }
    }

    const m = rawMeta[name] ?? {};
    const meta: ClipMeta = {
      duration: m.duration ?? animClip.duration,
      looping:
        m.looping ??
        (name.startsWith('walk') ||
          name.startsWith('idle') ||
          name.startsWith('strafe') ||
          name === 'chalk_cue' ||
          name === 'feather_stroke'),
      source: m.source ?? 'vrma',
      rootTravelMeters: m.rootTravelMeters ?? 0,
      avgSpeedMps: m.avgSpeedMps ?? 0,
      hipsBaseY: m.hipsBaseY,
      leftFootPlantWindows: m.leftFootPlantWindows,
      rightFootPlantWindows: m.rightFootPlantWindows,
      warpAnchor: m.warpAnchor,
      impactNormTime: m.impactNormTime,
      apexPauseWindow: m.apexPauseWindow,
      staggerOrder: m.staggerOrder,
    };

    clips.set(name, {
      name,
      duration: animClip.duration,
      clip: animClip,
      meta,
      hipsTranslation,
      restHipsPos: restHipsPos.clone(),
      boneRotations,
    });
  }

  return new HumanoidClipLibrary(clips, root, skeleton);
}

let cachedLibraryPromise: Promise<HumanoidClipLibrary> | null = null;
let activeLibrary: HumanoidClipLibrary | null = null;

export function setActiveHumanoidClipLibrary(lib: HumanoidClipLibrary | null): void {
  activeLibrary = lib;
}

export function getActiveHumanoidClipLibrary(): HumanoidClipLibrary | null {
  return activeLibrary;
}

export async function parseHumanoidClipLibraryBuffer(buffer: ArrayBuffer): Promise<HumanoidClipLibrary> {
  const loader = createNodeSafeGltfLoader();
  const gltf = await new Promise<any>((resolve, reject) => {
    loader.parse(buffer, '', resolve, reject);
  });
  return parseHumanoidClipLibraryFromGltf(gltf);
}

export async function loadHumanoidClipLibrary(url: string = HUMANOID_CLIPS_URL): Promise<HumanoidClipLibrary> {
  if (!cachedLibraryPromise) {
    cachedLibraryPromise = createNodeSafeGltfLoader()
      .loadAsync(url)
      .then((gltf) => {
        const lib = parseHumanoidClipLibraryFromGltf(gltf);
        activeLibrary = lib;
        return lib;
      })
      .catch((err) => {
        cachedLibraryPromise = null;
        throw err;
      });
  }
  return cachedLibraryPromise;
}
