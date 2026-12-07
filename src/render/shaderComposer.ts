import * as THREE from 'three';

import type { MaterialTier } from './engine.ts';

/**
 * Closed set of material shader patch identifiers.
 * Each patchId is idempotent per THREE.Material instance.
 */
export type ShaderPatchId =
  | 'cloth-fast-markings'
  | 'cloth-standard'
  | 'cloth-physical'
  | 'ball-standard'
  | 'ball-physical'
  | 'lit-ibl'
  | 'cue-surface'
  | 'wall-sconce-lambert'
  | 'bayer-dither'
  | 'dual-quat-skinning'
  | 'skin-sss';

/**
 * Closed structured union describing GLSL-affecting shader variants.
 * Arbitrary part names, instance IDs, or loop indices are intentionally unrepresentable
 * so identical GLSL always shares one compiled WebGL program cache key.
 */
export type GlslKeySpec =
  | { readonly kind: 'clothFast'; readonly markings: true }
  | { readonly kind: 'clothStd'; readonly markings: boolean }
  | { readonly kind: 'clothPhys'; readonly markings: boolean }
  | { readonly kind: 'ballStd' }
  | { readonly kind: 'ballPhys' }
  | { readonly kind: 'lit'; readonly dampDown: boolean }
  | { readonly kind: 'cue'; readonly attenuateIbl: boolean; readonly fiberSheen: boolean }
  | { readonly kind: 'wallSconceLambert' }
  | { readonly kind: 'bayerDither'; readonly tier: MaterialTier | 'depth' }
  | { readonly kind: 'dqs'; readonly warmSkinSheen: boolean }
  | { readonly kind: 'skinSss' };

export interface MaterialShaderPatch {
  readonly patchId: ShaderPatchId;
  readonly glslKey: GlslKeySpec;
  readonly apply: (
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ) => void;
}

export const SHADER_COMPOSER_PATCHES_USERDATA_KEY = '__shaderComposerPatches';

const appliedPatchesByMaterial = new WeakMap<THREE.Material, Set<ShaderPatchId>>();

export function formatGlslKey(spec: GlslKeySpec): string {
  switch (spec.kind) {
    case 'clothFast':
      return 'clothFast1';
    case 'clothStd':
      return `clothStd${spec.markings ? 1 : 0}`;
    case 'clothPhys':
      return `cloth${spec.markings ? 1 : 0}`;
    case 'ballStd':
      return 'ballStd';
    case 'ballPhys':
      return 'ball';
    case 'lit':
      return spec.dampDown ? 'litClamp' : 'lit';
    case 'cue':
      return `cue_${spec.attenuateIbl ? 1 : 0}_${spec.fiberSheen ? 1 : 0}`;
    case 'wallSconceLambert':
      return 'wallSconceLambert';
    case 'bayerDither':
      return `bayer_${spec.tier}`;
    case 'dqs':
      return `dqs_${spec.warmSkinSheen ? 1 : 0}`;
    case 'skinSss':
      return 'skinSss';
  }
}

export function getAppliedShaderPatches(mat: THREE.Material): readonly ShaderPatchId[] {
  const applied = appliedPatchesByMaterial.get(mat);
  return applied ? [...applied] : [];
}

/**
 * Composes a shader patch onto a Three.js material without clobbering prior
 * `onBeforeCompile` hooks or `customProgramCacheKey` values, enforcing per-patchId
 * idempotency and closed structured GLSL cache keys.
 */
export function composeMaterialShader<T extends THREE.Material>(
  mat: T,
  patch: MaterialShaderPatch,
): T {
  let applied = appliedPatchesByMaterial.get(mat);
  if (!applied) {
    applied = new Set<ShaderPatchId>();
    appliedPatchesByMaterial.set(mat, applied);
  }
  if (applied.has(patch.patchId)) {
    return mat;
  }
  applied.add(patch.patchId);
  mat.userData[SHADER_COMPOSER_PATCHES_USERDATA_KEY] = [...applied];

  const hasPrevCompile = mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
  const prevCompile = hasPrevCompile ? mat.onBeforeCompile : null;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) {
      prevCompile.call(mat, shader, renderer);
    }
    patch.apply(shader, renderer);
  };

  const key = formatGlslKey(patch.glslKey);
  const hasPrevKey = mat.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
  const prevKeyFn = hasPrevKey ? mat.customProgramCacheKey : null;
  mat.customProgramCacheKey = () => {
    const prev = prevKeyFn ? prevKeyFn.call(mat) : '';
    return prev ? `${prev}|${key}` : key;
  };

  mat.needsUpdate = true;
  return mat;
}
