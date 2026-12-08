import * as THREE from 'three';

import type { HumanoidBoneName } from './humanoidSkeleton.ts';
import { clamp01 } from './kinematicsMath.ts';
import { composeMaterialShader } from './shaderComposer.ts';

export interface DqsShaderOptions {
  readonly warmSkinSheen?: boolean;
  readonly cacheTag?: string;
}

export interface SkinSssShaderOptions {
  readonly strength?: number;
  readonly warmTint?: readonly [number, number, number];
  readonly bounceFill?: number;
  readonly cacheTag?: string;
}

export interface BodyPsdWeights {
  readonly hipDeepLean: number;
  readonly shoulderLeftFold: number;
  readonly shoulderRightFold: number;
  readonly elbowLeftBend: number;
  readonly elbowRightBend: number;
}

export const BODY_PSD_MORPH_NAMES = [
  'psd_hip_deep_lean',
  'psd_shoulder_left_fold',
  'psd_shoulder_right_fold',
  'psd_elbow_left_bend',
  'psd_elbow_right_bend',
] as const;

export type BodyPsdMorphName = (typeof BODY_PSD_MORPH_NAMES)[number];

const DQS_PARS_GLSL = `
#ifdef USE_SKINNING
vec4 dqsMatToQuat( const in mat3 m ) {
  float m00 = m[0][0], m10 = m[0][1], m20 = m[0][2];
  float m01 = m[1][0], m11 = m[1][1], m21 = m[1][2];
  float m02 = m[2][0], m12 = m[2][1], m22 = m[2][2];
  float tr = m00 + m11 + m22;
  vec4 q;
  if ( tr > 0.0 ) {
    float s = 2.0 * sqrt( max( tr + 1.0, 1e-8 ) );
    q = vec4( ( m21 - m12 ) / s, ( m02 - m20 ) / s, ( m10 - m01 ) / s, 0.25 * s );
  } else if ( m00 > m11 && m00 > m22 ) {
    float s = 2.0 * sqrt( max( 1.0 + m00 - m11 - m22, 1e-8 ) );
    q = vec4( 0.25 * s, ( m01 + m10 ) / s, ( m02 + m20 ) / s, ( m21 - m12 ) / s );
  } else if ( m11 > m22 ) {
    float s = 2.0 * sqrt( max( 1.0 + m11 - m00 - m22, 1e-8 ) );
    q = vec4( ( m01 + m10 ) / s, 0.25 * s, ( m12 + m21 ) / s, ( m02 - m20 ) / s );
  } else {
    float s = 2.0 * sqrt( max( 1.0 + m22 - m00 - m11, 1e-8 ) );
    q = vec4( ( m02 + m20 ) / s, ( m12 + m21 ) / s, 0.25 * s, ( m10 - m01 ) / s );
  }
  return normalize( q );
}

vec4 dqsDualPart( const in vec4 q, const in vec3 t ) {
  return 0.5 * vec4(
     t.x * q.w + t.y * q.z - t.z * q.y,
    -t.x * q.z + t.y * q.w + t.z * q.x,
     t.x * q.y - t.y * q.x + t.z * q.w,
    -t.x * q.x - t.y * q.y - t.z * q.z
  );
}

vec3 dqsRotate( const in vec4 q, const in vec3 v ) {
  return v + 2.0 * cross( q.xyz, cross( q.xyz, v ) + q.w * v );
}
#endif
`;

const DQS_BASE_GLSL = `
#ifdef USE_SKINNING
  mat4 boneMatX = getBoneMatrix( skinIndex.x );
  mat4 boneMatY = getBoneMatrix( skinIndex.y );
  mat4 boneMatZ = getBoneMatrix( skinIndex.z );
  mat4 boneMatW = getBoneMatrix( skinIndex.w );

  vec4 dqsQ0 = dqsMatToQuat( mat3( boneMatX ) );
  vec4 dqsQ1 = dqsMatToQuat( mat3( boneMatY ) );
  vec4 dqsQ2 = dqsMatToQuat( mat3( boneMatZ ) );
  vec4 dqsQ3 = dqsMatToQuat( mat3( boneMatW ) );

  vec4 dqsRef = dqsQ0;
  float dqsMaxW = skinWeight.x;
  if ( skinWeight.y > dqsMaxW ) { dqsMaxW = skinWeight.y; dqsRef = dqsQ1; }
  if ( skinWeight.z > dqsMaxW ) { dqsMaxW = skinWeight.z; dqsRef = dqsQ2; }
  if ( skinWeight.w > dqsMaxW ) { dqsRef = dqsQ3; }

  float dqsS0 = dot( dqsQ0, dqsRef ) < 0.0 ? -1.0 : 1.0;
  float dqsS1 = dot( dqsQ1, dqsRef ) < 0.0 ? -1.0 : 1.0;
  float dqsS2 = dot( dqsQ2, dqsRef ) < 0.0 ? -1.0 : 1.0;
  float dqsS3 = dot( dqsQ3, dqsRef ) < 0.0 ? -1.0 : 1.0;

  vec4 dqsD0 = dqsDualPart( dqsQ0, boneMatX[3].xyz );
  vec4 dqsD1 = dqsDualPart( dqsQ1, boneMatY[3].xyz );
  vec4 dqsD2 = dqsDualPart( dqsQ2, boneMatZ[3].xyz );
  vec4 dqsD3 = dqsDualPart( dqsQ3, boneMatW[3].xyz );

  vec4 dqsQB = dqsQ0 * ( skinWeight.x * dqsS0 )
             + dqsQ1 * ( skinWeight.y * dqsS1 )
             + dqsQ2 * ( skinWeight.z * dqsS2 )
             + dqsQ3 * ( skinWeight.w * dqsS3 );
  vec4 dqsDB = dqsD0 * ( skinWeight.x * dqsS0 )
             + dqsD1 * ( skinWeight.y * dqsS1 )
             + dqsD2 * ( skinWeight.z * dqsS2 )
             + dqsD3 * ( skinWeight.w * dqsS3 );

  float dqsInvLen = inversesqrt( max( dot( dqsQB, dqsQB ), 1e-12 ) );
  vec4 dqsQ = dqsQB * dqsInvLen;
  vec4 dqsD = dqsDB * dqsInvLen;
  dqsD -= dqsQ * dot( dqsQ, dqsD );
  vec3 dqsT = 2.0 * ( dqsQ.w * dqsD.xyz - dqsD.w * dqsQ.xyz + cross( dqsQ.xyz, dqsD.xyz ) );
#endif
`;

const DQS_NORMAL_GLSL = `
#ifdef USE_SKINNING
  vec3 dqsBindNormal = ( bindMatrix * vec4( objectNormal, 0.0 ) ).xyz;
  objectNormal = ( bindMatrixInverse * vec4( dqsRotate( dqsQ, dqsBindNormal ), 0.0 ) ).xyz;
  #ifdef USE_TANGENT
    vec3 dqsBindTangent = ( bindMatrix * vec4( objectTangent, 0.0 ) ).xyz;
    objectTangent = ( bindMatrixInverse * vec4( dqsRotate( dqsQ, dqsBindTangent ), 0.0 ) ).xyz;
  #endif
#endif
`;

const DQS_VERTEX_GLSL = `
#ifdef USE_SKINNING
  vec3 dqsBindPos = ( bindMatrix * vec4( transformed, 1.0 ) ).xyz;
  vec3 dqsSkinned = dqsRotate( dqsQ, dqsBindPos ) + dqsT;
  transformed = ( bindMatrixInverse * vec4( dqsSkinned, 1.0 ) ).xyz;
#endif
`;

export function applyDualQuaternionSkinning<T extends THREE.Material>(
  mat: T,
  options: boolean | DqsShaderOptions = false,
): T {
  const opts: DqsShaderOptions = typeof options === 'boolean' ? { warmSkinSheen: options } : options;
  if (mat.userData.dqsSkinningPatched) return mat;
  mat.userData.dqsSkinningPatched = true;

  const warmSkinSheen = Boolean(opts.warmSkinSheen);
  return composeMaterialShader(mat, {
    patchId: 'dual-quat-skinning',
    glslKey: { kind: 'dqs', warmSkinSheen },
    apply: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <skinning_pars_vertex>', `#include <skinning_pars_vertex>\n${DQS_PARS_GLSL}`)
        .replace('#include <skinbase_vertex>', DQS_BASE_GLSL)
        .replace('#include <skinnormal_vertex>', DQS_NORMAL_GLSL)
        .replace('#include <skinning_vertex>', DQS_VERTEX_GLSL);
      if (warmSkinSheen) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
        {
          float skinNdotV = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
          float skinRim = pow(1.0 - skinNdotV, 2.6);
          vec3 skinLit = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
          reflectedLight.directDiffuse += skinLit * vec3(1.0, 0.75, 0.64) * (skinRim * 0.34);
        }`,
        );
      }
    },
  });
}

export function createDqsDepthMaterial(cacheTag = 'depth'): THREE.MeshDepthMaterial {
  return applyDualQuaternionSkinning(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), {
    cacheTag,
  });
}

export function applySkinSubsurfaceShader<T extends THREE.Material>(mat: T, options: SkinSssShaderOptions = {}): T {
  if (mat.userData.skinSssPatched) return mat;
  mat.userData.skinSssPatched = true;

  const strength = options.strength ?? 0.42;
  const tint = options.warmTint ?? [1.0, 0.44, 0.28];
  const bounceFill = options.bounceFill ?? 0.16;

  return composeMaterialShader(mat, {
    patchId: 'skin-sss',
    glslKey: { kind: 'skinSss' },
    apply: (shader) => {
      shader.uniforms.uSkinSssStrength = { value: strength };
      shader.uniforms.uSkinSssTint = { value: new THREE.Vector3(tint[0], tint[1], tint[2]) };
      shader.uniforms.uSkinBounceFill = { value: bounceFill };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
        varying vec3 vSssWorldNormal;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
        vSssWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
        uniform float uSkinSssStrength;
        uniform vec3 uSkinSssTint;
        uniform float uSkinBounceFill;
        varying vec3 vSssWorldNormal;`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
        {
          vec3 sssAlb = diffuseColor.rgb;
          float sssNdotV = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
          float directLuma = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float indirectLuma = dot(reflectedLight.indirectDiffuse, vec3(0.299, 0.587, 0.114));
          float terminatorBand = smoothstep(0.01, 0.24, directLuma) * (1.0 - smoothstep(0.18, 0.65, directLuma));
          float wrapScatter = (0.35 + 0.65 * terminatorBand) * uSkinSssStrength;
          vec3 scatterColor = sssAlb * uSkinSssTint;
          reflectedLight.directDiffuse += scatterColor * (directLuma * 0.42 + indirectLuma * 0.32) * wrapScatter;

          vec3 wN = normalize(vSssWorldNormal);
          float downFacing = clamp(-wN.y * 0.65 + 0.35, 0.0, 1.0);
          float shadowCrush = 1.0 - smoothstep(0.02, 0.26, directLuma + indirectLuma);
          vec3 tableBounceTint = vec3(1.0, 0.88, 0.76);
          reflectedLight.indirectDiffuse += sssAlb * tableBounceTint * uSkinBounceFill * (0.45 * downFacing + 0.55 * shadowCrush);

          float skinFresnel = pow(1.0 - sssNdotV, 2.8);
          reflectedLight.directDiffuse += scatterColor * (0.20 * skinFresnel * uSkinSssStrength) * (directLuma + indirectLuma + 0.12);
        }`,
        );
    },
  });
}

const _psdA = new THREE.Vector3();
const _psdB = new THREE.Vector3();
const _psdQ = new THREE.Quaternion();

function computeJointBendRad(parentPos: THREE.Vector3, jointPos: THREE.Vector3, childPos: THREE.Vector3): number {
  _psdA.subVectors(jointPos, parentPos);
  _psdB.subVectors(childPos, jointPos);
  const lenA = _psdA.length();
  const lenB = _psdB.length();
  if (lenA < 1e-5 || lenB < 1e-5) return 0;
  const cosAngle = Math.max(-1, Math.min(1, _psdA.dot(_psdB) / (lenA * lenB)));
  return Math.acos(cosAngle);
}

function computeShoulderFoldWeight(
  chestQuat: THREE.Quaternion,
  upperArmPos: THREE.Vector3,
  lowerArmPos: THREE.Vector3,
  isLeft: boolean,
): number {
  _psdA.subVectors(lowerArmPos, upperArmPos);
  if (_psdA.lengthSq() < 1e-6) return 0;
  _psdA.normalize();
  _psdQ.copy(chestQuat).invert();
  _psdA.applyQuaternion(_psdQ);
  // In chest local space, T-pose left arm is (+1,0,0), right arm is (-1,0,0), forward is (+Z), down is (-Y)
  const sideRestX = isLeft ? 1 : -1;
  const awayFromRest = 1 - Math.max(-1, Math.min(1, _psdA.x * sideRestX));
  const forwardReach = Math.max(0, _psdA.z);
  const adduct = Math.max(0, -_psdA.x * sideRestX);
  return clamp01((awayFromRest - 0.35) * 0.55 + forwardReach * 0.45 + adduct * 0.35);
}

export function computeBodyPsdWeights(pose: {
  readonly spinePitchRad: number;
  readonly boneWorldPos: Readonly<Record<HumanoidBoneName, THREE.Vector3>>;
  readonly boneWorldQuat: Readonly<Record<HumanoidBoneName, THREE.Quaternion>>;
}): BodyPsdWeights {
  const pos = pose.boneWorldPos;
  const hipDeepLean = clamp01((pose.spinePitchRad - 0.38) / 0.68);
  const shoulderLeftFold = computeShoulderFoldWeight(
    pose.boneWorldQuat.chest,
    pos.leftUpperArm,
    pos.leftLowerArm,
    true,
  );
  const shoulderRightFold = computeShoulderFoldWeight(
    pose.boneWorldQuat.chest,
    pos.rightUpperArm,
    pos.rightLowerArm,
    false,
  );

  const lElbowRad = computeJointBendRad(pos.leftUpperArm, pos.leftLowerArm, pos.leftHand);
  const rElbowRad = computeJointBendRad(pos.rightUpperArm, pos.rightLowerArm, pos.rightHand);
  const elbowLeftBend = clamp01((lElbowRad - 0.55) / 1.15);
  const elbowRightBend = clamp01((rElbowRad - 0.55) / 1.15);

  return {
    hipDeepLean,
    shoulderLeftFold,
    shoulderRightFold,
    elbowLeftBend,
    elbowRightBend,
  };
}

export function applyBodyPsdToMeshes(
  bindings: Readonly<Record<BodyPsdMorphName, readonly { readonly mesh: THREE.SkinnedMesh; readonly index: number }[]>>,
  weights: BodyPsdWeights,
): void {
  const map: Readonly<Record<BodyPsdMorphName, number>> = {
    psd_hip_deep_lean: weights.hipDeepLean,
    psd_shoulder_left_fold: weights.shoulderLeftFold,
    psd_shoulder_right_fold: weights.shoulderRightFold,
    psd_elbow_left_bend: weights.elbowLeftBend,
    psd_elbow_right_bend: weights.elbowRightBend,
  };
  for (const name of BODY_PSD_MORPH_NAMES) {
    const w = map[name];
    for (const b of bindings[name]) {
      const inf = b.mesh.morphTargetInfluences;
      if (inf && b.index < inf.length) {
        inf[b.index] = w;
      }
    }
  }
}
