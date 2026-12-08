import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { HUMANOID_BONES } from './humanoidSkeleton.ts';
import type { HumanoidBoneName } from './humanoidSkeleton.ts';
import { BODY_PSD_MORPH_NAMES } from './skinningShaders.ts';
import type { BodyPsdMorphName } from './skinningShaders.ts';

export type SolverConvention = 'referee' | 'avatar';

export interface SpringColliderDef {
  readonly boneName: string;
  readonly kind: 'sphere' | 'capsule';
  readonly offset: readonly [number, number, number];
  readonly tail?: readonly [number, number, number];
  readonly radius: number;
}

interface SpringJointDef {
  readonly boneName: string;
  readonly hitRadius: number;
  readonly stiffness: number;
  readonly gravityPower: number;
  readonly gravityDir: readonly [number, number, number];
  readonly dragForce: number;
}

interface SpringChainDef {
  readonly name: string;
  readonly centerBoneName: string | null;
  readonly colliders: readonly SpringColliderDef[];
  readonly joints: readonly SpringJointDef[];
}

interface RetargetBoneBinding {
  readonly bone: THREE.Bone;
  readonly restLocalPos: THREE.Vector3;
  readonly restLocalQuat: THREE.Quaternion;
  readonly bindWorldQuat: THREE.Quaternion;
  readonly solverToBindQuat: THREE.Quaternion;
}

interface MorphBinding {
  readonly mesh: THREE.SkinnedMesh;
  readonly index: number;
  readonly weight: number;
}

export type ExpressionChannelName =
  | 'blink'
  | 'smile'
  | 'attentive'
  | 'blinkLeft'
  | 'blinkRight'
  | 'browDown'
  | 'cheekSquint'
  | 'jawOpen';

export interface PbrTextureBundle {
  readonly map: THREE.Texture | null;
  readonly normalMap: THREE.Texture | null;
  readonly roughnessMap: THREE.Texture | null;
  readonly metalnessMap: THREE.Texture | null;
  readonly aoMap: THREE.Texture | null;
  readonly normalScale: THREE.Vector2;
  readonly aoMapIntensity: number;
  readonly alphaTest: number;
  readonly doubleSided: boolean;
}

export interface RiggedHumanoidAsset {
  readonly root: THREE.Group;
  readonly skinnedMeshes: readonly THREE.SkinnedMesh[];
  readonly meshTextures: ReadonlyMap<THREE.SkinnedMesh, PbrTextureBundle>;
  readonly humanoidBones: ReadonlyMap<HumanoidBoneName, RetargetBoneBinding>;
  readonly allBonesByName: ReadonlyMap<string, THREE.Bone>;
  readonly springChains: readonly SpringChainDef[];
  readonly expressions: Readonly<Record<ExpressionChannelName, readonly MorphBinding[]>>;
  readonly psdBindings: Readonly<
    Record<BodyPsdMorphName, readonly { readonly mesh: THREE.SkinnedMesh; readonly index: number }[]>
  >;
  dispose(): void;
}

interface ParsedMeshData {
  readonly name: string;
  readonly geometry: THREE.BufferGeometry;
  readonly materialName: string;
  readonly materialColor: number;
  readonly materialRoughness: number;
  readonly materialMetalness: number;
  readonly textures: PbrTextureBundle;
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

interface ParsedHumanoidTemplate {
  readonly nodes: readonly ParsedNodeDef[];
  readonly rootChildNames: readonly string[];
  readonly meshes: readonly ParsedMeshData[];
  readonly humanBoneNodeNames: Readonly<Partial<Record<HumanoidBoneName, string>>>;
  readonly springChains: readonly SpringChainDef[];
  readonly exprPresets: Readonly<
    Record<ExpressionChannelName, readonly { meshName: string; index: number; weight: number }[]>
  >;
  readonly psdPresets: Readonly<Record<BodyPsdMorphName, readonly { meshName: string; index: number }[]>>;
  readonly ownedTextures: readonly THREE.Texture[];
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

const EXPRESSION_CHANNELS: readonly ExpressionChannelName[] = [
  'blink',
  'smile',
  'attentive',
  'blinkLeft',
  'blinkRight',
  'browDown',
  'cheekSquint',
  'jawOpen',
];

const templateCache = new Map<string, Promise<ParsedHumanoidTemplate>>();

export function createNodeSafeGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    loader.register((parser) => ({
      name: 'headless-node-texture-stub',
      loadTexture(textureIndex: number) {
        const texDef = parser.json.textures?.[textureIndex];
        const imgDef = texDef && typeof texDef.source === 'number' ? parser.json.images?.[texDef.source] : null;
        const data = new Uint8Array([255, 255, 255, 255]);
        const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
        tex.name = imgDef?.name ?? `gltf_tex_${textureIndex}`;
        tex.userData.gltfTextureIndex = textureIndex;
        tex.userData.gltfImageName = imgDef?.name ?? '';
        tex.needsUpdate = true;
        return Promise.resolve(tex);
      },
    }));
  }
  return loader;
}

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

function parseHumanoidTemplateFromGltf(gltf: any): ParsedHumanoidTemplate {
  const json = gltf.parser?.json ?? {};
  const scene: THREE.Object3D = gltf.scene;
  scene.updateMatrixWorld(true);

  const nodes: ParsedNodeDef[] = [];
  const rootChildNames: string[] = [];
  const meshes: ParsedMeshData[] = [];
  const seenNames = new Set<string>();
  const ownedTextureSet = new Set<THREE.Texture>();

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
    if (geometry.attributes.uv && !geometry.attributes.uv1) {
      geometry.setAttribute('uv1', geometry.attributes.uv);
    }
    if (geometry.index && geometry.attributes.position && geometry.attributes.normal && geometry.attributes.uv) {
      try {
        geometry.computeTangents();
      } catch {
        // Non-manifold UV islands may skip tangents safely; Three.js falls back to dFdx/dFdy tangent basis
      }
    }

    const collectTex = (t: THREE.Texture | null | undefined): THREE.Texture | null => {
      if (!t) return null;
      ownedTextureSet.add(t);
      return t;
    };

    const textures: PbrTextureBundle = {
      map: collectTex(stdMat?.map),
      normalMap: collectTex(stdMat?.normalMap),
      roughnessMap: collectTex(stdMat?.roughnessMap),
      metalnessMap: collectTex(stdMat?.metalnessMap),
      aoMap: collectTex(stdMat?.aoMap),
      normalScale: stdMat?.normalScale ? stdMat.normalScale.clone() : new THREE.Vector2(1, 1),
      aoMapIntensity: typeof stdMat?.aoMapIntensity === 'number' ? stdMat.aoMapIntensity : 0.8,
      alphaTest: typeof stdMat?.alphaTest === 'number' ? stdMat.alphaTest : 0,
      doubleSided: stdMat?.side === THREE.DoubleSide,
    };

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
      textures,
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
    throw new Error('No SkinnedMesh found in VRM humanoid asset');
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

  const exprPresets = Object.fromEntries(
    EXPRESSION_CHANNELS.map((c) => [c, [] as { meshName: string; index: number; weight: number }[]]),
  ) as Record<ExpressionChannelName, { meshName: string; index: number; weight: number }[]>;

  const psdPresets = Object.fromEntries(
    BODY_PSD_MORPH_NAMES.map((c) => [c, [] as { meshName: string; index: number }[]]),
  ) as Record<BodyPsdMorphName, { meshName: string; index: number }[]>;

  for (const m of meshes) {
    m.morphNames.forEach((mName, idx) => {
      if ((BODY_PSD_MORPH_NAMES as readonly string[]).includes(mName)) {
        psdPresets[mName as BodyPsdMorphName].push({ meshName: m.name, index: idx });
        return;
      }
      const lower = mName.toLowerCase();
      if (lower === 'blink') exprPresets.blink.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower === 'blinkleft' || lower === 'blink_left')
        exprPresets.blinkLeft.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower === 'blinkright' || lower === 'blink_right')
        exprPresets.blinkRight.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower === 'smile' || lower === 'happy')
        exprPresets.smile.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower === 'attentive' || lower === 'neutral' || lower === 'relaxed')
        exprPresets.attentive.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower === 'browdown' || lower === 'angry' || lower === 'focus')
        exprPresets.browDown.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower === 'cheeksquint') exprPresets.cheekSquint.push({ meshName: m.name, index: idx, weight: 1 });
      else if (lower === 'jawopen' || lower === 'aa')
        exprPresets.jawOpen.push({ meshName: m.name, index: idx, weight: 1 });
    });
  }

  return {
    nodes,
    rootChildNames,
    meshes,
    humanBoneNodeNames,
    springChains,
    exprPresets,
    psdPresets,
    ownedTextures: Array.from(ownedTextureSet),
  };
}

function buildBasisQuat(xHint: THREE.Vector3, yDir: THREE.Vector3): THREE.Quaternion {
  const y = yDir.clone().normalize();
  const x = xHint.clone().addScaledVector(y, -xHint.dot(y));
  if (x.lengthSq() < 1e-8) {
    x.set(0, 0, 1).addScaledVector(y, -y.z);
  }
  x.normalize();
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)).normalize();
}

function computeSolverToBindQuat(
  hb: HumanoidBoneName,
  bone: THREE.Bone,
  humanoidBonesByName: ReadonlyMap<HumanoidBoneName, THREE.Bone>,
  bindWorldQuat: THREE.Quaternion,
  convention: SolverConvention,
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
        const isArm =
          hb === 'leftUpperArm' || hb === 'leftLowerArm' || hb === 'rightUpperArm' || hb === 'rightLowerArm';
        const isLeftArm = hb === 'leftUpperArm' || hb === 'leftLowerArm';
        let hintX: THREE.Vector3;
        if (isArm) {
          // T-pose arms extend along +-X with dorsal/back-of-hand +Y, thumb +Z
          if (Math.abs(limbDir.x) > 0.7) {
            hintX = new THREE.Vector3(0, isLeftArm ? 1 : -1, 0);
          } else {
            hintX = new THREE.Vector3(1, 0, 0);
          }
        } else {
          // Legs: refereeKinematics passes body left (+X), avatarKinematics passes body right (-X)
          hintX = new THREE.Vector3(convention === 'avatar' ? -1 : 1, 0, 0);
        }
        const qSolverToLimb = buildBasisQuat(hintX, limbDir);
        return qSolverToLimb.invert().multiply(bindWorldQuat).normalize();
      }
    }
  }
  if (hb === 'leftHand' || hb === 'rightHand') {
    const isLeft = hb === 'leftHand';
    const parentArm = humanoidBonesByName.get(isLeft ? 'leftLowerArm' : 'rightLowerArm');
    const handDir = new THREE.Vector3(isLeft ? 1 : -1, 0, 0);
    if (parentArm) {
      const pPos = new THREE.Vector3();
      const hPos = new THREE.Vector3();
      parentArm.getWorldPosition(pPos);
      bone.getWorldPosition(hPos);
      const d = hPos.sub(pPos);
      if (d.lengthSq() > 1e-8) handDir.copy(d.normalize());
    }
    if (Math.abs(handDir.x) > 0.7) {
      const qSolverToHand = buildBasisQuat(new THREE.Vector3(0, isLeft ? 1 : -1, 0), handDir);
      return qSolverToHand.invert().multiply(bindWorldQuat).normalize();
    }
    const rotXPi = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    return rotXPi.multiply(bindWorldQuat).normalize();
  }
  return bindWorldQuat.clone();
}

function instantiateHumanoidTemplate(
  template: ParsedHumanoidTemplate,
  convention: SolverConvention = 'referee',
  rootName = 'VrmHumanoidRoot',
  disposeTemplateOnDispose = false,
): RiggedHumanoidAsset {
  const root = new THREE.Group();
  root.name = rootName;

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
    const solverToBindQuat = computeSolverToBindQuat(hb, bone, rawHumanoidBones, bindWorldQuat, convention);
    humanoidBones.set(hb, {
      bone,
      restLocalPos: bone.position.clone(),
      restLocalQuat: bone.quaternion.clone().normalize(),
      bindWorldQuat,
      solverToBindQuat,
    });
  }

  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const meshTextures = new Map<THREE.SkinnedMesh, PbrTextureBundle>();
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
      map: md.textures.map,
      normalMap: md.textures.normalMap,
      normalScale: md.textures.normalScale.clone(),
      roughnessMap: md.textures.roughnessMap,
      metalnessMap: md.textures.metalnessMap,
      aoMap: md.textures.aoMap,
      aoMapIntensity: md.textures.aoMapIntensity,
      alphaTest: md.textures.alphaTest,
      side: md.textures.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    materials.push(mat);

    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.name = md.name;
    mesh.userData.vrmMaterialName = md.materialName;
    mesh.userData.refereeMaterialName = md.materialName;
    if (md.morphNames.length > 0) {
      mesh.updateMorphTargets();
      const dict: Record<string, number> = {};
      for (let i = 0; i < md.morphNames.length; i++) {
        const mName = md.morphNames[i];
        if (mName) dict[mName] = i;
      }
      mesh.morphTargetDictionary = dict;
      if (!mesh.morphTargetInfluences || mesh.morphTargetInfluences.length !== md.morphNames.length) {
        mesh.morphTargetInfluences = new Array(md.morphNames.length).fill(0);
      }
    }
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
    meshTextures.set(mesh, md.textures);
    meshesByName.set(md.name, mesh);
  }

  const expressions = {} as Record<ExpressionChannelName, MorphBinding[]>;
  for (const ch of EXPRESSION_CHANNELS) {
    const list: MorphBinding[] = [];
    for (const item of template.exprPresets[ch]) {
      const m = meshesByName.get(item.meshName);
      if (m) list.push({ mesh: m, index: item.index, weight: item.weight });
    }
    expressions[ch] = list;
  }

  const psdBindings = {} as Record<BodyPsdMorphName, { mesh: THREE.SkinnedMesh; index: number }[]>;
  for (const pName of BODY_PSD_MORPH_NAMES) {
    const list: { mesh: THREE.SkinnedMesh; index: number }[] = [];
    for (const item of template.psdPresets[pName]) {
      const m = meshesByName.get(item.meshName);
      if (m) list.push({ mesh: m, index: item.index });
    }
    psdBindings[pName] = list;
  }

  let disposed = false;
  return {
    root,
    skinnedMeshes,
    meshTextures,
    humanoidBones,
    allBonesByName,
    springChains: template.springChains,
    expressions,
    psdBindings,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const s of skeletons) s.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      if (disposeTemplateOnDispose) {
        for (const md of template.meshes) md.geometry.dispose();
        for (const t of template.ownedTextures) t.dispose();
      }
    },
  };
}

async function loadHumanoidTemplate(url: string): Promise<ParsedHumanoidTemplate> {
  let promise = templateCache.get(url);
  if (!promise) {
    promise = createNodeSafeGltfLoader()
      .loadAsync(url)
      .then(parseHumanoidTemplateFromGltf)
      .catch((err) => {
        templateCache.delete(url);
        throw err;
      });
    templateCache.set(url, promise);
  }
  return promise;
}

export async function parseHumanoidGlbBuffer(
  buffer: ArrayBuffer,
  convention: SolverConvention = 'referee',
  rootName = 'VrmHumanoidRoot',
): Promise<RiggedHumanoidAsset> {
  const loader = createNodeSafeGltfLoader();
  const gltf = await new Promise<any>((resolve, reject) => {
    loader.parse(buffer, '', resolve, reject);
  });
  const template = parseHumanoidTemplateFromGltf(gltf);
  return instantiateHumanoidTemplate(template, convention, rootName, true);
}

export async function loadRiggedHumanoid(
  url: string,
  convention: SolverConvention = 'referee',
  rootName = 'VrmHumanoidRoot',
): Promise<RiggedHumanoidAsset> {
  const template = await loadHumanoidTemplate(url);
  return instantiateHumanoidTemplate(template, convention, rootName);
}
