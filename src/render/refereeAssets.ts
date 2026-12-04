import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { HUMANOID_BONES } from './avatarKinematics.ts';
import type { HumanoidBoneName } from './avatarKinematics.ts';

export const REFEREE_MODEL_URL = '/models/referee-female.glb';

export interface SpringColliderDef {
  readonly boneName: string;
  readonly kind: 'sphere' | 'capsule';
  readonly offset: readonly [number, number, number];
  readonly tail?: readonly [number, number, number];
  readonly radius: number;
}

export interface SpringJointDef {
  readonly boneName: string;
  readonly hitRadius: number;
  readonly stiffness: number;
  readonly gravityPower: number;
  readonly gravityDir: readonly [number, number, number];
  readonly dragForce: number;
}

export interface SpringChainDef {
  readonly name: string;
  readonly centerBoneName: string | null;
  readonly colliders: readonly SpringColliderDef[];
  readonly joints: readonly SpringJointDef[];
}

export interface RetargetBoneBinding {
  readonly bone: THREE.Bone;
  readonly restLocalPos: THREE.Vector3;
  readonly restLocalQuat: THREE.Quaternion;
  readonly bindWorldQuat: THREE.Quaternion;
  readonly solverToBindQuat: THREE.Quaternion;
}

export interface MorphBinding {
  readonly mesh: THREE.SkinnedMesh;
  readonly index: number;
  readonly weight: number;
}

export interface RiggedRefereeAsset {
  readonly root: THREE.Group;
  readonly skinnedMeshes: readonly THREE.SkinnedMesh[];
  readonly humanoidBones: ReadonlyMap<HumanoidBoneName, RetargetBoneBinding>;
  readonly allBonesByName: ReadonlyMap<string, THREE.Bone>;
  readonly springChains: readonly SpringChainDef[];
  readonly expressions: {
    readonly blink: readonly MorphBinding[];
    readonly smile: readonly MorphBinding[];
    readonly attentive: readonly MorphBinding[];
  };
  dispose(): void;
}

interface ParsedMeshData {
  readonly name: string;
  readonly geometry: THREE.BufferGeometry;
  readonly materialName: string;
  readonly materialColor: number;
  readonly materialRoughness: number;
  readonly materialMetalness: number;
  readonly jointNames: readonly string[];
  readonly boneInverses: readonly THREE.Matrix4[];
  readonly bindMatrix: THREE.Matrix4;
  readonly morphNames: readonly string[];
}

interface ParsedNodeDef {
  readonly name: string;
  readonly parentName: string | null;
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  readonly scale: THREE.Vector3;
  readonly isBone: boolean;
}

interface ParsedRefereeTemplate {
  readonly nodes: readonly ParsedNodeDef[];
  readonly rootChildNames: readonly string[];
  readonly meshes: readonly ParsedMeshData[];
  readonly humanBoneNodeNames: Readonly<Partial<Record<HumanoidBoneName, string>>>;
  readonly springChains: readonly SpringChainDef[];
  readonly exprPresets: Readonly<Record<'blink' | 'smile' | 'attentive', readonly { meshName: string; index: number; weight: number }[]>>;
}

const SOLVER_LIMB_CHILD: Readonly<Partial<Record<HumanoidBoneName, HumanoidBoneName>>> = {
  leftUpperArm: 'leftLowerArm',
  leftLowerArm: 'leftHand',
  rightUpperArm: 'rightLowerArm',
  rightLowerArm: 'rightHand',
  leftUpperLeg: 'leftLowerLeg',
  leftLowerLeg: 'leftFoot',
  rightUpperLeg: 'rightLowerLeg',
  rightLowerLeg: 'rightFoot',
};

const templateCache = new Map<string, Promise<ParsedRefereeTemplate>>();

function inferHumanoidBoneName(nodeName: string): HumanoidBoneName | null {
  if ((HUMANOID_BONES as readonly string[]).includes(nodeName)) {
    return nodeName as HumanoidBoneName;
  }
  const normalized = nodeName.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  for (const hb of HUMANOID_BONES) {
    if (hb.toLowerCase() === normalized) return hb;
  }
  return null;
}

function parseSpringBoneExtension(json: any): SpringChainDef[] {
  const sb = json?.extensions?.VRMC_springBone;
  if (!sb || !Array.isArray(sb.springs)) return [];
  const nodes: any[] = Array.isArray(json.nodes) ? json.nodes : [];
  const rawColliders: any[] = Array.isArray(sb.colliders) ? sb.colliders : [];
  const rawGroups: any[] = Array.isArray(sb.colliderGroups) ? sb.colliderGroups : [];

  const parsedColliders: (SpringColliderDef | null)[] = rawColliders.map((c) => {
    const nodeName = nodes[c.node]?.name;
    if (!nodeName) return null;
    if (c.shape?.sphere) {
      return {
        boneName: nodeName,
        kind: 'sphere',
        offset: c.shape.sphere.offset ?? [0, 0, 0],
        radius: Number(c.shape.sphere.radius) || 0.05,
      };
    }
    if (c.shape?.capsule) {
      return {
        boneName: nodeName,
        kind: 'capsule',
        offset: c.shape.capsule.offset ?? [0, 0, 0],
        tail: c.shape.capsule.tail ?? [0, 0.1, 0],
        radius: Number(c.shape.capsule.radius) || 0.05,
      };
    }
    return null;
  });

  const chains: SpringChainDef[] = [];
  for (const sp of sb.springs) {
    const colList: SpringColliderDef[] = [];
    if (Array.isArray(sp.colliderGroups)) {
      for (const cgIdx of sp.colliderGroups) {
        const grp = rawGroups[cgIdx];
        if (!grp || !Array.isArray(grp.colliders)) continue;
        for (const cIdx of grp.colliders) {
          const col = parsedColliders[cIdx];
          if (col) colList.push(col);
        }
      }
    }
    const joints: SpringJointDef[] = [];
    if (Array.isArray(sp.joints)) {
      for (const j of sp.joints) {
        const bName = nodes[j.node]?.name;
        if (!bName) continue;
        joints.push({
          boneName: bName,
          hitRadius: Number(j.hitRadius) || 0.015,
          stiffness: Number(j.stiffness) || 0.8,
          gravityPower: Number(j.gravityPower) || 0.3,
          gravityDir: Array.isArray(j.gravityDir) ? j.gravityDir : [0, -1, 0],
          dragForce: Number(j.dragForce) || 0.45,
        });
      }
    }
    if (joints.length > 0) {
      chains.push({
        name: String(sp.name || `spring_${chains.length}`),
        centerBoneName: typeof sp.center === 'number' ? (nodes[sp.center]?.name ?? null) : null,
        colliders: colList,
        joints,
      });
    }
  }
  return chains;
}

function parseTemplateFromGltf(gltf: any): ParsedRefereeTemplate {
  const json = gltf.parser?.json ?? {};
  const scene: THREE.Object3D = gltf.scene;
  scene.updateMatrixWorld(true);

  const nodes: ParsedNodeDef[] = [];
  const rootChildNames: string[] = [];
  const meshes: ParsedMeshData[] = [];
  const seenNames = new Set<string>();

  const collectHierarchy = (obj: THREE.Object3D, parentName: string | null): void => {
    if (obj !== scene && !(obj instanceof THREE.SkinnedMesh)) {
      const name = obj.name || `node_${nodes.length}`;
      if (!seenNames.has(name)) {
        seenNames.add(name);
        nodes.push({
          name,
          parentName,
          position: obj.position.clone(),
          quaternion: obj.quaternion.clone().normalize(),
          scale: obj.scale.clone(),
          isBone: obj instanceof THREE.Bone,
        });
        if (parentName === null) rootChildNames.push(name);
      }
      for (const child of obj.children) {
        collectHierarchy(child, name);
      }
      return;
    }
    for (const child of obj.children) {
      collectHierarchy(child, obj === scene ? null : parentName);
    }
  };
  collectHierarchy(scene, null);

  scene.traverse((obj) => {
    if (!(obj instanceof THREE.SkinnedMesh)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const stdMat = mat as THREE.MeshStandardMaterial | undefined;
    const color = stdMat?.color ? stdMat.color.getHex() : 0xcccccc;
    const roughness = typeof stdMat?.roughness === 'number' ? stdMat.roughness : 0.7;
    const metalness = typeof stdMat?.metalness === 'number' ? stdMat.metalness : 0.0;
    const geometry = obj.geometry.clone();
    if (!geometry.attributes.normal) geometry.computeVertexNormals();

    const morphNames: string[] = [];
    if (obj.morphTargetDictionary) {
      for (const [k, idx] of Object.entries(obj.morphTargetDictionary)) {
        morphNames[idx] = k;
      }
    }

    meshes.push({
      name: obj.name || `mesh_${meshes.length}`,
      geometry,
      materialName: stdMat?.name || 'skin',
      materialColor: color,
      materialRoughness: roughness,
      materialMetalness: metalness,
      jointNames: obj.skeleton.bones.map((b) => b.name),
      boneInverses: obj.skeleton.boneInverses.map((m) => m.clone()),
      bindMatrix: obj.bindMatrix.clone(),
      morphNames,
    });

    obj.geometry.dispose();
    if (Array.isArray(obj.material)) {
      for (const m of obj.material) m.dispose();
    } else {
      obj.material?.dispose();
    }
  });

  if (meshes.length === 0) {
    throw new Error('No SkinnedMesh found in referee asset');
  }

  const humanBoneNodeNames: Partial<Record<HumanoidBoneName, string>> = {};
  const vrmBones = json?.extensions?.VRMC_vrm?.humanoid?.humanBones;
  const rawNodes: any[] = Array.isArray(json?.nodes) ? json.nodes : [];
  if (vrmBones && typeof vrmBones === 'object') {
    for (const hb of HUMANOID_BONES) {
      const entry = vrmBones[hb];
      if (entry && typeof entry.node === 'number' && rawNodes[entry.node]?.name) {
        humanBoneNodeNames[hb] = rawNodes[entry.node].name;
      }
    }
  }
  for (const n of nodes) {
    const inferred = inferHumanoidBoneName(n.name);
    if (inferred && !humanBoneNodeNames[inferred]) {
      humanBoneNodeNames[inferred] = n.name;
    }
  }

  const springChains = parseSpringBoneExtension(json);

  const exprPresets: Record<'blink' | 'smile' | 'attentive', { meshName: string; index: number; weight: number }[]> = {
    blink: [],
    smile: [],
    attentive: [],
  };
  for (const m of meshes) {
    m.morphNames.forEach((mName, idx) => {
      const lower = mName.toLowerCase();
      if (lower.includes('blink')) exprPresets.blink.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower.includes('smile') || lower.includes('happy')) exprPresets.smile.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower.includes('attentive') || lower.includes('neutral')) exprPresets.attentive.push({ meshName: m.name, index: idx, weight: 1 });
    });
  }

  return {
    nodes,
    rootChildNames,
    meshes,
    humanBoneNodeNames,
    springChains,
    exprPresets,
  };
}

function computeSolverToBindQuat(
  hb: HumanoidBoneName,
  bone: THREE.Bone,
  humanoidBonesByName: ReadonlyMap<HumanoidBoneName, THREE.Bone>,
  bindWorldQuat: THREE.Quaternion,
): THREE.Quaternion {
  const childHb = SOLVER_LIMB_CHILD[hb];
  if (childHb) {
    const childBone = humanoidBonesByName.get(childHb);
    if (childBone) {
      const pPos = new THREE.Vector3();
      const cPos = new THREE.Vector3();
      bone.getWorldPosition(pPos);
      childBone.getWorldPosition(cPos);
      const limbDir = cPos.sub(pPos);
      if (limbDir.lengthSq() > 1e-8) {
        limbDir.normalize();
        const hintX = new THREE.Vector3(1, 0, 0);
        if (Math.abs(limbDir.x) > 0.85) hintX.set(0, 0, 1);
        const xAxis = hintX.clone().addScaledVector(limbDir, -hintX.dot(limbDir)).normalize();
        const zAxis = new THREE.Vector3().crossVectors(xAxis, limbDir).normalize();
        const mat = new THREE.Matrix4().makeBasis(xAxis, limbDir, zAxis);
        const qSolverToLimb = new THREE.Quaternion().setFromRotationMatrix(mat).normalize();
        return qSolverToLimb.invert().multiply(bindWorldQuat).normalize();
      }
    }
  }
  if (hb === 'leftHand' || hb === 'rightHand') {
    const rotXPi = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    return rotXPi.multiply(bindWorldQuat).normalize();
  }
  return bindWorldQuat.clone();
}

export function instantiateRefereeTemplate(template: ParsedRefereeTemplate): RiggedRefereeAsset {
  const root = new THREE.Group();
  root.name = 'RefereeAssetRoot';

  const objectsByName = new Map<string, THREE.Object3D>();
  const allBonesByName = new Map<string, THREE.Bone>();

  for (const nd of template.nodes) {
    const obj = nd.isBone ? new THREE.Bone() : new THREE.Group();
    obj.name = nd.name;
    obj.position.copy(nd.position);
    obj.quaternion.copy(nd.quaternion);
    obj.scale.copy(nd.scale);
    objectsByName.set(nd.name, obj);
    if (obj instanceof THREE.Bone) {
      allBonesByName.set(nd.name, obj);
    }
  }

  for (const nd of template.nodes) {
    const obj = objectsByName.get(nd.name)!;
    if (nd.parentName && objectsByName.has(nd.parentName)) {
      objectsByName.get(nd.parentName)!.add(obj);
    } else {
      root.add(obj);
    }
  }

  root.updateMatrixWorld(true);

  const rawHumanoidBones = new Map<HumanoidBoneName, THREE.Bone>();
  for (const hb of HUMANOID_BONES) {
    const nodeName = template.humanBoneNodeNames[hb];
    if (nodeName && allBonesByName.has(nodeName)) {
      rawHumanoidBones.set(hb, allBonesByName.get(nodeName)!);
    }
  }

  const humanoidBones = new Map<HumanoidBoneName, RetargetBoneBinding>();
  for (const [hb, bone] of rawHumanoidBones) {
    const bindWorldQuat = new THREE.Quaternion();
    bone.getWorldQuaternion(bindWorldQuat).normalize();
    const solverToBindQuat = computeSolverToBindQuat(hb, bone, rawHumanoidBones, bindWorldQuat);
    humanoidBones.set(hb, {
      bone,
      restLocalPos: bone.position.clone(),
      restLocalQuat: bone.quaternion.clone().normalize(),
      bindWorldQuat,
      solverToBindQuat,
    });
  }

  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const meshesByName = new Map<string, THREE.SkinnedMesh>();
  const skeletons: THREE.Skeleton[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  for (const md of template.meshes) {
    const geo = md.geometry.clone();
    geometries.push(geo);
    const mat = new THREE.MeshStandardMaterial({
      name: md.materialName,
      color: md.materialColor,
      roughness: md.materialRoughness,
      metalness: md.materialMetalness,
    });
    materials.push(mat);

    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.name = md.name;
    mesh.userData.refereeMaterialName = md.materialName;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const bones = md.jointNames.map((jn) => allBonesByName.get(jn) ?? new THREE.Bone());
    const skeleton = new THREE.Skeleton(
      bones,
      md.boneInverses.map((m) => m.clone()),
    );
    skeletons.push(skeleton);
    mesh.bind(skeleton, md.bindMatrix.clone());
    root.add(mesh);
    skinnedMeshes.push(mesh);
    meshesByName.set(md.name, mesh);
  }

  const resolveExpr = (
    items: readonly { meshName: string; index: number; weight: number }[],
  ): MorphBinding[] => {
    const out: MorphBinding[] = [];
    for (const item of items) {
      const m = meshesByName.get(item.meshName);
      if (m) out.push({ mesh: m, index: item.index, weight: item.weight });
    }
    return out;
  };

  let disposed = false;
  return {
    root,
    skinnedMeshes,
    humanoidBones,
    allBonesByName,
    springChains: template.springChains,
    expressions: {
      blink: resolveExpr(template.exprPresets.blink),
      smile: resolveExpr(template.exprPresets.smile),
      attentive: resolveExpr(template.exprPresets.attentive),
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const s of skeletons) s.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

export async function loadRefereeTemplate(url: string = REFEREE_MODEL_URL): Promise<ParsedRefereeTemplate> {
  let promise = templateCache.get(url);
  if (!promise) {
    promise = new GLTFLoader().loadAsync(url).then(parseTemplateFromGltf).catch((err) => {
      templateCache.delete(url);
      throw err;
    });
    templateCache.set(url, promise);
  }
  return promise;
}

export async function parseRefereeGlbBuffer(buffer: ArrayBuffer): Promise<RiggedRefereeAsset> {
  const loader = new GLTFLoader();
  const gltf = await new Promise<any>((resolve, reject) => {
    loader.parse(buffer, '', resolve, reject);
  });
  const template = parseTemplateFromGltf(gltf);
  return instantiateRefereeTemplate(template);
}

export async function loadRiggedReferee(url: string = REFEREE_MODEL_URL): Promise<RiggedRefereeAsset> {
  const template = await loadRefereeTemplate(url);
  return instantiateRefereeTemplate(template);
}
