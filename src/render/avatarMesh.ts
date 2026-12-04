import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import type { DisruptionKind, SeatDisruptionState } from '../../shared/disruption.ts';
import type { CueStyleId } from '../../shared/progression.ts';
import type { PlayerInfo } from '../../shared/protocol.ts';
import { isPointInSightlineCone } from '../game/smartZones.ts';
import type { SightlineQuery } from '../game/smartZones.ts';
import {
  AVATAR_DIMENSIONS,
  HUMANOID_BONES,
  REST_SHAFT_LEN,
  solveArmQuaternions,
} from './avatarKinematics.ts';
import type { HumanoidBoneName, SolvedAvatarPose } from './avatarKinematics.ts';
import { CueView } from './cueMesh.ts';
import {
  applyCigaretteBrand,
  applyCigaretteLength,
  buildBrandCigaretteGroup,
  disposeCigaretteProp,
} from './disruptionEffects.ts';
import type { CigarettePropHandles } from './disruptionEffects.ts';
import type { MaterialTier, QualityName } from './engine.ts';
import { labelTexture } from './textures.ts';

export const MAX_AVATAR_SEATS = 3;

const FADE_START_DIST = 0.68;
const FADE_END_DIST = 0.28;
const SIGHTLINE_MIN_FADE = 0.84;
const SHADOW_FADE_CUTOFF = 0.72;
const CHALK_CUBE_DIM = 0.023;
const CLAVICLE_LEN = AVATAR_DIMENSIONS.shoulderHalfWidth - 0.045;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

const _restY = new THREE.Vector3();
const _restZ = new THREE.Vector3();
const _restX = new THREE.Vector3();
const _restMat = new THREE.Matrix4();
const _ikFwd = new THREE.Vector3();
const _ikUp = new THREE.Vector3();
const _ikLeft = new THREE.Vector3();
const _ikTarget = new THREE.Vector3();
const _ikMouth = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikChalkOff = new THREE.Vector3();

export interface BayerFadeUniforms {
  uFade: { value: number };
}

const BAYER_DITHER_PARS = /* glsl */ `
uniform float uFade;
float avatarBayer4x4(vec2 fragCoord) {
  vec2 p = mod(floor(fragCoord), 4.0);
  int x = int(p.x);
  int y = int(p.y);
  vec4 row = y == 0 ? vec4(0.0, 8.0, 2.0, 10.0)
           : y == 1 ? vec4(12.0, 4.0, 14.0, 6.0)
           : y == 2 ? vec4(3.0, 11.0, 1.0, 9.0)
           : vec4(15.0, 7.0, 13.0, 5.0);
  float v = x == 0 ? row.x
          : x == 1 ? row.y
          : x == 2 ? row.z
          : row.w;
  return (v + 0.5) / 16.0;
}
`;

const BAYER_DITHER_DISCARD = /* glsl */ `
if (uFade > 0.001) {
  float bayerThreshold = avatarBayer4x4(gl_FragCoord.xy);
  if (uFade >= bayerThreshold) discard;
}
`;

export function applyBayerDitherShader<T extends THREE.Material>(
  mat: T,
  uniforms: BayerFadeUniforms,
  cacheTag: string,
): T {
  mat.transparent = false;
  mat.depthWrite = true;
  if (mat.userData.bayerDitherPatched === true) {
    return mat;
  }
  mat.userData.bayerDitherPatched = true;

  const prevCompile = mat.onBeforeCompile;
  const hasCustomPrevKey =
    typeof mat.customProgramCacheKey === 'function'
    && mat.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
  const prevKey = hasCustomPrevKey ? mat.customProgramCacheKey : null;

  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile?.call(mat, shader, renderer);
    shader.uniforms.uFade = uniforms.uFade;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BAYER_DITHER_PARS}`)
      .replace('#include <dithering_fragment>', `${BAYER_DITHER_DISCARD}\n#include <dithering_fragment>`);
  };

  mat.customProgramCacheKey = () => {
    const base = prevKey ? prevKey.call(mat) : '';
    return base ? `${base}|avatar-bayer-fade-v1-${cacheTag}` : `avatar-bayer-fade-v1-${cacheTag}`;
  };

  return mat;
}

export interface AvatarFadeParams {
  readonly hipsPos: readonly [number, number, number];
  readonly headPos: readonly [number, number, number];
  readonly cameraPos: readonly [number, number, number];
  readonly isActiveShooter: boolean;
  readonly activeSight: SightlineQuery | null;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function dist3(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function computeAvatarFade(params: AvatarFadeParams): number {
  const { hipsPos, headPos, cameraPos, isActiveShooter, activeSight } = params;
  const midTorsoPos: readonly [number, number, number] = [
    (hipsPos[0] + headPos[0]) * 0.5,
    (hipsPos[1] + headPos[1]) * 0.5,
    (hipsPos[2] + headPos[2]) * 0.5,
  ];
  const minDist = Math.min(
    dist3(cameraPos, headPos),
    dist3(cameraPos, hipsPos),
    dist3(cameraPos, midTorsoPos),
  );

  const t = clamp01((FADE_START_DIST - minDist) / (FADE_START_DIST - FADE_END_DIST));
  let fade = t * t * (3 - 2 * t);

  if (!isActiveShooter && activeSight && activeSight.active) {
    if (isPointInSightlineCone(hipsPos[0], hipsPos[2], activeSight)) {
      fade = Math.max(fade, SIGHTLINE_MIN_FADE);
    }
  }

  return clamp01(fade);
}

export function shouldAvatarCastShadow(quality: QualityName): boolean {
  return quality === 'high' || quality === 'ultra';
}

interface SeatPalette {
  readonly waistcoat: number;
  readonly waistcoatSheen: number;
  readonly lapel: number;
  readonly shirt: number;
  readonly bowtie: number;
  readonly trousers: number;
  readonly shoe: number;
  readonly brass: number;
  readonly skin: number;
  readonly lip: number;
  readonly hair: number;
  readonly iris: number;
}

const SEAT_PALETTES: readonly SeatPalette[] = [
  {
    waistcoat: 0x5c1420,
    waistcoatSheen: 0xa43448,
    lapel: 0x3a0b13,
    shirt: 0xf2ecdf,
    bowtie: 0x141d30,
    trousers: 0x1b1d22,
    shoe: 0x161212,
    brass: 0xd4aa4f,
    skin: 0xdcb092,
    lip: 0xb67b67,
    hair: 0x261a14,
    iris: 0x4d3522,
  },
  {
    waistcoat: 0x15233c,
    waistcoatSheen: 0x3b588c,
    lapel: 0x0d1628,
    shirt: 0xf7f7f5,
    bowtie: 0xb8923e,
    trousers: 0x16181c,
    shoe: 0x121215,
    brass: 0xd8be78,
    skin: 0xd29f7e,
    lip: 0xab715d,
    hair: 0x17171a,
    iris: 0x252c36,
  },
  {
    waistcoat: 0x114232,
    waistcoatSheen: 0x2d7d62,
    lapel: 0x09291f,
    shirt: 0xf3eee3,
    bowtie: 0x6b1724,
    trousers: 0x1a1c20,
    shoe: 0x1b1410,
    brass: 0xcfa248,
    skin: 0xc28966,
    lip: 0x9c624e,
    hair: 0x342117,
    iris: 0x3d281a,
  },
];

interface AvatarMaterialSet {
  readonly waistcoat: THREE.Material;
  readonly lapel: THREE.Material;
  readonly shirt: THREE.Material;
  readonly bowtie: THREE.Material;
  readonly trousers: THREE.Material;
  readonly shoe: THREE.Material;
  readonly brass: THREE.Material;
  readonly skin: THREE.Material;
  readonly lip: THREE.Material;
  readonly hair: THREE.Material;
  readonly eyeWhite: THREE.Material;
  readonly iris: THREE.Material;
  readonly pupil: THREE.Material;
  readonly chalkBody: THREE.Material;
  readonly chalkPaper: THREE.Material;
  readonly restBrass: THREE.Material;
  readonly restFoot: THREE.Material;
  readonly restWood: THREE.Material;
}

type AvatarMaterialSlot = keyof AvatarMaterialSet;

interface AvatarMeshBinding {
  readonly mesh: THREE.Mesh;
  readonly slot: AvatarMaterialSlot;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((raw) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    raw.dispose();
    return g;
  });
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge avatar geometry parts');
  }
  return merged;
}

function createContactShadowTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const n = 96;
  const c = document.createElement('canvas');
  c.width = n;
  c.height = n;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    const ny = ((y + 0.5) / n) * 2 - 1;
    for (let x = 0; x < n; x++) {
      const nx = ((x + 0.5) / n) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const t = clamp01((r - 0.14) / 0.82);
      const s = 1 - t * t * (3 - 2 * t);
      const i = (y * n + x) * 4;
      img.data[i] = 5;
      img.data[i + 1] = 5;
      img.data[i + 2] = 8;
      img.data[i + 3] = Math.round(255 * 0.64 * s * s);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createNameTagTexture(text: string): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  return labelTexture(text);
}

function createEmoteBadgeTexture(text: string): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.font = '700 50px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const width = Math.min(484, Math.max(196, ctx.measureText(text).width + 76));
  const x = 256 - width / 2;

  ctx.fillStyle = 'rgba(20, 16, 12, 0.84)';
  ctx.beginPath();
  ctx.roundRect(x, 18, width, 92, 46);
  ctx.fill();

  ctx.strokeStyle = 'rgba(232, 198, 114, 0.92)';
  ctx.lineWidth = 5;
  ctx.stroke();

  ctx.fillStyle = '#fae7b6';
  ctx.fillText(text, 256, 66, width - 48);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createAvatarMaterials(
  tier: MaterialTier,
  palette: SeatPalette,
  uniforms: BayerFadeUniforms,
  chalkHex: number,
): AvatarMaterialSet {
  const tag = (_name: string): string => tier;

  if (tier === 'fast') {
    return {
      waistcoat: applyBayerDitherShader(new THREE.MeshLambertMaterial({ color: palette.waistcoat }), uniforms, tag('cloth')),
      lapel: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: palette.lapel, specular: 0x2e2e34, shininess: 35 }), uniforms, tag('satin')),
      shirt: applyBayerDitherShader(new THREE.MeshLambertMaterial({ color: palette.shirt }), uniforms, tag('cloth')),
      bowtie: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: palette.bowtie, specular: 0x3c3a32, shininess: 48 }), uniforms, tag('satin')),
      trousers: applyBayerDitherShader(new THREE.MeshLambertMaterial({ color: palette.trousers }), uniforms, tag('cloth')),
      shoe: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: palette.shoe, specular: 0x484644, shininess: 68 }), uniforms, tag('leather')),
      brass: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: palette.brass, specular: 0xffeeb4, shininess: 110 }), uniforms, tag('metal')),
      skin: applyBayerDitherShader(new THREE.MeshLambertMaterial({ color: palette.skin }), uniforms, tag('skin')),
      lip: applyBayerDitherShader(new THREE.MeshLambertMaterial({ color: palette.lip }), uniforms, tag('skin')),
      hair: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: palette.hair, specular: 0x342c28, shininess: 26 }), uniforms, tag('hair')),
      eyeWhite: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: 0xf6f5f0, specular: 0x888888, shininess: 90 }), uniforms, tag('eye')),
      iris: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: palette.iris, specular: 0x777777, shininess: 100 }), uniforms, tag('eye')),
      pupil: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: 0x0b0b0d, specular: 0x999999, shininess: 120 }), uniforms, tag('eye')),
      chalkBody: applyBayerDitherShader(new THREE.MeshLambertMaterial({ color: chalkHex }), uniforms, tag('chalk')),
      chalkPaper: applyBayerDitherShader(new THREE.MeshLambertMaterial({ color: 0xebe4d4 }), uniforms, tag('chalk')),
      restBrass: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: 0xd4aa4e, specular: 0xffeeb4, shininess: 110 }), uniforms, tag('metal')),
      restFoot: applyBayerDitherShader(new THREE.MeshLambertMaterial({ color: 0x1b1c1f }), uniforms, tag('cloth')),
      restWood: applyBayerDitherShader(new THREE.MeshPhongMaterial({ color: 0xc99c66, specular: 0x4e3c2a, shininess: 45 }), uniforms, tag('wood')),
    };
  }

  if (tier === 'standard') {
    return {
      waistcoat: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.waistcoat, roughness: 0.86, metalness: 0.0, envMapIntensity: 0.25 }), uniforms, tag('cloth')),
      lapel: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.lapel, roughness: 0.42, metalness: 0.06, envMapIntensity: 0.45 }), uniforms, tag('satin')),
      shirt: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.shirt, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.22 }), uniforms, tag('cloth')),
      bowtie: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.bowtie, roughness: 0.36, metalness: 0.08, envMapIntensity: 0.52 }), uniforms, tag('satin')),
      trousers: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.trousers, roughness: 0.90, metalness: 0.0, envMapIntensity: 0.20 }), uniforms, tag('cloth')),
      shoe: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.shoe, roughness: 0.26, metalness: 0.08, envMapIntensity: 0.65 }), uniforms, tag('leather')),
      brass: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.brass, roughness: 0.28, metalness: 0.88, envMapIntensity: 0.72 }), uniforms, tag('metal')),
      skin: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.skin, roughness: 0.68, metalness: 0.0, envMapIntensity: 0.24 }), uniforms, tag('skin')),
      lip: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.lip, roughness: 0.56, metalness: 0.0, envMapIntensity: 0.24 }), uniforms, tag('skin')),
      hair: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.hair, roughness: 0.58, metalness: 0.02, envMapIntensity: 0.35 }), uniforms, tag('hair')),
      eyeWhite: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: 0xf6f5f0, roughness: 0.14, metalness: 0.0, envMapIntensity: 0.72 }), uniforms, tag('eye')),
      iris: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: palette.iris, roughness: 0.14, metalness: 0.0, envMapIntensity: 0.78 }), uniforms, tag('eye')),
      pupil: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.08, metalness: 0.0, envMapIntensity: 0.82 }), uniforms, tag('eye')),
      chalkBody: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: chalkHex, roughness: 0.96, metalness: 0.0, envMapIntensity: 0.16 }), uniforms, tag('chalk')),
      chalkPaper: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: 0xebe4d4, roughness: 0.84, metalness: 0.0, envMapIntensity: 0.18 }), uniforms, tag('chalk')),
      restBrass: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: 0xd4aa4e, roughness: 0.28, metalness: 0.88, envMapIntensity: 0.72 }), uniforms, tag('metal')),
      restFoot: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.82, metalness: 0.0, envMapIntensity: 0.20 }), uniforms, tag('cloth')),
      restWood: applyBayerDitherShader(new THREE.MeshStandardMaterial({ color: 0xc99c66, roughness: 0.44, metalness: 0.0, envMapIntensity: 0.42 }), uniforms, tag('wood')),
    };
  }

  return {
    waistcoat: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.waistcoat,
      roughness: 0.84,
      metalness: 0.0,
      sheen: 0.62,
      sheenColor: new THREE.Color(palette.waistcoatSheen),
      sheenRoughness: 0.56,
      envMapIntensity: 0.30,
    }), uniforms, tag('velvet')),
    lapel: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.lapel,
      roughness: 0.38,
      metalness: 0.05,
      sheen: 0.36,
      sheenColor: new THREE.Color(palette.waistcoatSheen),
      sheenRoughness: 0.35,
      envMapIntensity: 0.48,
    }), uniforms, tag('satin')),
    shirt: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.shirt,
      roughness: 0.86,
      metalness: 0.0,
      sheen: 0.22,
      sheenColor: new THREE.Color(0xffffff),
      sheenRoughness: 0.72,
      envMapIntensity: 0.24,
    }), uniforms, tag('cotton')),
    bowtie: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.bowtie,
      roughness: 0.32,
      metalness: 0.08,
      sheen: 0.45,
      sheenColor: new THREE.Color(0xf6ead0),
      sheenRoughness: 0.32,
      envMapIntensity: 0.56,
    }), uniforms, tag('satin')),
    trousers: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.trousers,
      roughness: 0.88,
      metalness: 0.0,
      sheen: 0.28,
      sheenColor: new THREE.Color(0x50545e),
      sheenRoughness: 0.68,
      envMapIntensity: 0.22,
    }), uniforms, tag('wool')),
    shoe: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.shoe,
      roughness: 0.24,
      metalness: 0.05,
      clearcoat: 0.58,
      clearcoatRoughness: 0.18,
      envMapIntensity: 0.72,
    }), uniforms, tag('leather')),
    brass: applyBayerDitherShader(new THREE.MeshStandardMaterial({
      color: palette.brass,
      roughness: 0.26,
      metalness: 0.90,
      envMapIntensity: 0.76,
    }), uniforms, tag('metal')),
    skin: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.skin,
      roughness: 0.64,
      metalness: 0.0,
      sheen: 0.16,
      sheenColor: new THREE.Color(0xffd8c2),
      sheenRoughness: 0.75,
      envMapIntensity: 0.26,
    }), uniforms, tag('skin')),
    lip: applyBayerDitherShader(new THREE.MeshStandardMaterial({
      color: palette.lip,
      roughness: 0.52,
      metalness: 0.0,
      envMapIntensity: 0.26,
    }), uniforms, tag('lip')),
    hair: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.hair,
      roughness: 0.54,
      metalness: 0.02,
      sheen: 0.26,
      sheenColor: new THREE.Color(0x6e5e54),
      sheenRoughness: 0.46,
      envMapIntensity: 0.38,
    }), uniforms, tag('hair')),
    eyeWhite: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: 0xf6f5f0,
      roughness: 0.12,
      metalness: 0.0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      envMapIntensity: 0.78,
    }), uniforms, tag('eye')),
    iris: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: palette.iris,
      roughness: 0.12,
      metalness: 0.0,
      clearcoat: 0.92,
      clearcoatRoughness: 0.06,
      envMapIntensity: 0.82,
    }), uniforms, tag('eye')),
    pupil: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: 0x0b0b0d,
      roughness: 0.06,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 0.88,
    }), uniforms, tag('eye')),
    chalkBody: applyBayerDitherShader(new THREE.MeshStandardMaterial({
      color: chalkHex,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.16,
    }), uniforms, tag('chalk')),
    chalkPaper: applyBayerDitherShader(new THREE.MeshStandardMaterial({
      color: 0xebe4d4,
      roughness: 0.84,
      metalness: 0.0,
      envMapIntensity: 0.18,
    }), uniforms, tag('chalk')),
    restBrass: applyBayerDitherShader(new THREE.MeshStandardMaterial({
      color: 0xd4aa4e,
      roughness: 0.26,
      metalness: 0.90,
      envMapIntensity: 0.76,
    }), uniforms, tag('metal')),
    restFoot: applyBayerDitherShader(new THREE.MeshStandardMaterial({
      color: 0x1b1c1f,
      roughness: 0.82,
      metalness: 0.0,
      envMapIntensity: 0.20,
    }), uniforms, tag('foot')),
    restWood: applyBayerDitherShader(new THREE.MeshPhysicalMaterial({
      color: 0xc99c66,
      roughness: 0.42,
      metalness: 0.0,
      clearcoat: 0.34,
      clearcoatRoughness: 0.28,
      envMapIntensity: 0.48,
    }), uniforms, tag('wood')),
  };
}

function disposeAvatarMaterials(set: AvatarMaterialSet): void {
  for (const mat of Object.values(set) as THREE.Material[]) {
    mat.dispose();
  }
}

function mixHash(h: number, v: number): number {
  let out = (h ^ (v | 0)) >>> 0;
  out = Math.imul(out, 16777619) >>> 0;
  return out;
}

function hashPosQuantized(h: number, p: THREE.Vector3): number {
  let out = mixHash(h, Math.round(p.x * 100));
  out = mixHash(out, Math.round(p.y * 100));
  out = mixHash(out, Math.round(p.z * 100));
  return out;
}

function hashQuatQuantized(h: number, q: THREE.Quaternion): number {
  const sign = q.w < 0 ? -1 : 1;
  let out = mixHash(h, Math.round(q.x * sign * 28.65));
  out = mixHash(out, Math.round(q.y * sign * 28.65));
  out = mixHash(out, Math.round(q.z * sign * 28.65));
  out = mixHash(out, Math.round(q.w * sign * 28.65));
  return out;
}

function buildCrossRestHeadGeometry(): { brass: THREE.BufferGeometry; feet: THREE.BufferGeometry } {
  const armA = new RoundedBoxGeometry(0.088, 0.011, 0.014, 2, 0.0025).rotateY(0.04).rotateZ(0.54);
  const armB = new RoundedBoxGeometry(0.088, 0.011, 0.014, 2, 0.0025).rotateY(-0.04).rotateZ(-0.54);
  const hub = new THREE.CylinderGeometry(0.009, 0.009, 0.022, 12).translate(0, -0.006, 0);
  const cross = [
    armA.rotateX(Math.PI / 2).translate(0, 0, -0.008),
    armB.rotateX(Math.PI / 2).translate(0, 0, -0.008),
    hub,
  ];
  const feet = [
    new THREE.SphereGeometry(0.0065, 8, 6).translate(-0.036, 0, -0.031),
    new THREE.SphereGeometry(0.0065, 8, 6).translate(0.036, 0, -0.031),
  ];
  return { brass: mergeParts(cross), feet: mergeParts(feet) };
}

function buildSpiderRestHeadGeometry(): { brass: THREE.BufferGeometry; feet: THREE.BufferGeometry } {
  const brassParts: THREE.BufferGeometry[] = [
    new RoundedBoxGeometry(0.096, 0.010, 0.013, 2, 0.002).translate(0, 0, 0.002),
    new RoundedBoxGeometry(0.010, 0.010, 0.056, 2, 0.002).rotateY(0.10).translate(-0.046, 0, -0.026),
    new RoundedBoxGeometry(0.010, 0.010, 0.056, 2, 0.002).rotateY(-0.10).translate(0.046, 0, -0.026),
    new THREE.CylinderGeometry(0.008, 0.008, 0.024, 12).translate(0, -0.010, -0.004),
  ];
  for (const nx of [-0.030, 0, 0.030]) {
    brassParts.push(new THREE.BoxGeometry(0.006, 0.008, 0.009).translate(nx, 0, 0.009));
  }
  const feet = [
    new THREE.SphereGeometry(0.0068, 8, 6).translate(-0.049, 0, -0.054),
    new THREE.SphereGeometry(0.0068, 8, 6).translate(0.049, 0, -0.054),
  ];
  return { brass: mergeParts(brassParts), feet: mergeParts(feet) };
}

export interface AvatarPoseApplyOptions {
  readonly fade: number;
  readonly activeEmoteLabel: string | null;
  readonly dt: number;
}

export class AvatarWorldModel {
  readonly seat: number;
  readonly group = new THREE.Group();
  readonly bodyGroup = new THREE.Group();
  readonly cue: CueView;

  private readonly boneNodes = {} as Record<HumanoidBoneName, THREE.Group>;
  private readonly palette: SeatPalette;
  private readonly fadeUniforms: BayerFadeUniforms = { uFade: { value: 0 } };
  private readonly bindings: AvatarMeshBinding[] = [];
  private readonly shadowMeshes: THREE.Mesh[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly chalkGroup = new THREE.Group();
  private readonly restGroup = new THREE.Group();
  private readonly crossRestGroup = new THREE.Group();
  private readonly spiderRestGroup = new THREE.Group();
  private readonly contactShadow: THREE.Mesh;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;
  private readonly contactShadowTex: THREE.Texture | null;
  private readonly nameTag: THREE.Sprite;
  private readonly emoteBadge: THREE.Sprite;
  private readonly emoteTextureCache = new Map<string, THREE.Texture | null>();
  private cigaretteProp: CigarettePropHandles;

  private materials: AvatarMaterialSet;
  private tier: MaterialTier;
  private textureScale: 0.5 | 1;
  private quality: QualityName;
  private castShadowsAllowed: boolean;
  private effectiveCastShadow = false;
  private currentName = '';
  private currentEmoteLabel: string | null = null;
  private shadowSalt = 0;
  private currentEnvMap: THREE.Texture | null = null;
  private cigaretteRemainingRatio = 1;
  private cigaretteStubbedOut = false;
  private hasAuthoritativeCigState = false;
  private emberClock = 0;
  private disruptionAnimKind: DisruptionKind | null = null;
  private disruptionAnimElapsed = 0;
  private disruptionAnimDuration = 0;
  private disposed = false;

  constructor(
    seat: number,
    tier: MaterialTier = 'physical',
    textureScale: 0.5 | 1 = 1,
    quality: QualityName = 'high',
    cueStyle: CueStyleId = 'classic',
  ) {
    this.seat = seat;
    this.tier = tier;
    this.textureScale = textureScale;
    this.quality = quality;
    this.castShadowsAllowed = shouldAvatarCastShadow(quality);
    this.palette = SEAT_PALETTES[Math.abs(seat) % SEAT_PALETTES.length];

    this.group.name = `avatar-seat-${seat}`;
    this.bodyGroup.name = `avatar-body-${seat}`;
    this.group.add(this.bodyGroup);

    this.cue = new CueView(tier, textureScale, cueStyle, 'room', 1);
    this.materials = createAvatarMaterials(tier, this.palette, this.fadeUniforms, this.cue.getChalkColor());
    this.patchCueMaterials();
    this.group.add(this.cue.group);

    for (const name of HUMANOID_BONES) {
      const node = new THREE.Group();
      node.name = `bone-${name}`;
      this.boneNodes[name] = node;
      this.bodyGroup.add(node);
    }

    this.buildBodyMeshes();
    this.buildChalkProp();
    this.buildRestProp();

    this.cigaretteProp = buildBrandCigaretteGroup('hongtashan', tier);
    this.cigaretteProp.root.position.set(-0.012, 0.072, 0.016);
    this.cigaretteProp.root.rotation.set(Math.PI * 0.44, -0.18, 0.25);
    this.boneNodes.leftHand.add(this.cigaretteProp.root);
    this.patchCigaretteMaterials();

    this.contactShadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(0.68, 0.68).rotateX(-Math.PI / 2);
    this.geometries.push(shadowGeo);
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      color: 0x050508,
      map: this.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    this.contactShadow = new THREE.Mesh(shadowGeo, this.contactShadowMat);
    this.contactShadow.name = `avatar-contact-shadow-${seat}`;
    this.contactShadow.position.set(0, AVATAR_DIMENSIONS.floorY + 0.003, 0);
    this.contactShadow.renderOrder = 1;
    this.group.add(this.contactShadow);

    this.nameTag = new THREE.Sprite(
      new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0.88 }),
    );
    this.nameTag.name = `avatar-name-tag-${seat}`;
    this.nameTag.scale.set(0.29, 0.072, 1);
    this.nameTag.visible = false;
    this.group.add(this.nameTag);

    this.emoteBadge = new THREE.Sprite(
      new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0.95 }),
    );
    this.emoteBadge.name = `avatar-emote-badge-${seat}`;
    this.emoteBadge.scale.set(0.42, 0.105, 1);
    this.emoteBadge.visible = false;
    this.group.add(this.emoteBadge);

    this.applyShadowCasting(this.castShadowsAllowed);
    this.group.visible = false;
  }

  private addMesh(
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    slot: AvatarMaterialSlot,
    castsShadow = true,
  ): THREE.Mesh {
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, this.materials[slot]);
    mesh.receiveShadow = true;
    mesh.castShadow = castsShadow && this.castShadowsAllowed;
    parent.add(mesh);
    this.bindings.push({ mesh, slot });
    if (castsShadow) {
      this.shadowMeshes.push(mesh);
    }
    return mesh;
  }

  private buildBodyMeshes(): void {
    const dim = AVATAR_DIMENSIONS;

    this.addMesh(
      this.boneNodes.hips,
      mergeParts([
        new THREE.CylinderGeometry(0.136, 0.130, 0.144, 18)
          .scale(1.11, 1, 0.74)
          .translate(0, 0.002, 0),
        new THREE.SphereGeometry(1, 16, 10)
          .scale(0.150, 0.052, 0.100)
          .translate(0, 0.064, 0),
      ]),
      'trousers',
    );
    this.addMesh(
      this.boneNodes.hips,
      new THREE.CylinderGeometry(0.140, 0.140, 0.026, 18)
        .scale(1.12, 1, 0.75)
        .translate(0, 0.062, 0),
      'lapel',
    );
    this.addMesh(
      this.boneNodes.hips,
      new RoundedBoxGeometry(0.036, 0.030, 0.012, 2, 0.003).translate(0, 0.062, 0.104),
      'brass',
      false,
    );

    this.addMesh(
      this.boneNodes.spine,
      mergeParts([
        new THREE.CylinderGeometry(0.148, 0.139, dim.spineLen + 0.030, 18)
          .scale(1.12, 1, 0.74)
          .translate(0, dim.spineLen * 0.5, 0),
        new THREE.SphereGeometry(1, 16, 10)
          .scale(0.156, 0.050, 0.104)
          .translate(0, 0.004, 0),
        new THREE.SphereGeometry(1, 16, 12)
          .scale(0.162, 0.066, 0.098)
          .translate(0, dim.spineLen, 0),
        new RoundedBoxGeometry(0.068, 0.036, 0.014, 2, 0.004).rotateZ(0.22).translate(0.044, 0.006, 0.095),
        new RoundedBoxGeometry(0.068, 0.036, 0.014, 2, 0.004).rotateZ(-0.22).translate(-0.044, 0.006, 0.095),
      ]),
      'waistcoat',
    );
    this.addMesh(
      this.boneNodes.spine,
      mergeParts([
        new THREE.BoxGeometry(0.064, 0.011, 0.008).rotateY(0.34).translate(0.088, 0.068, 0.092),
        new THREE.BoxGeometry(0.064, 0.011, 0.008).rotateY(-0.34).translate(-0.088, 0.068, 0.092),
      ]),
      'lapel',
      false,
    );
    this.addMesh(
      this.boneNodes.spine,
      mergeParts([
        new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 8).rotateX(Math.PI / 2).translate(0, 0.048, 0.107),
        new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 8).rotateX(Math.PI / 2).translate(0, 0.118, 0.109),
        new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 8).rotateX(Math.PI / 2).translate(0, 0.188, 0.111),
      ]),
      'brass',
      false,
    );

    this.addMesh(
      this.boneNodes.chest,
      mergeParts([
        new THREE.CylinderGeometry(0.172, 0.149, dim.chestLen + 0.044, 18)
          .scale(1.12, 1, 0.73)
          .translate(0, dim.chestLen * 0.48 - 0.016, 0),
        new THREE.SphereGeometry(1, 16, 10)
          .scale(0.166, 0.054, 0.109)
          .translate(0, -0.014, 0),
        new THREE.SphereGeometry(1, 16, 12)
          .scale(0.192, 0.050, 0.122)
          .translate(0, dim.chestLen - 0.022, 0),
      ]),
      'waistcoat',
    );
    this.addMesh(
      this.boneNodes.chest,
      new THREE.CylinderGeometry(0.062, 0.010, 0.148, 4)
        .rotateY(Math.PI / 4)
        .scale(1.26, 1, 0.22)
        .rotateX(-0.07)
        .translate(0, 0.174, 0.125),
      'shirt',
      false,
    );
    this.addMesh(
      this.boneNodes.chest,
      mergeParts([
        new RoundedBoxGeometry(0.026, 0.150, 0.014, 2, 0.004)
          .rotateZ(-0.34)
          .rotateY(0.18)
          .translate(0.044, 0.174, 0.129),
        new RoundedBoxGeometry(0.026, 0.150, 0.014, 2, 0.004)
          .rotateZ(0.34)
          .rotateY(-0.18)
          .translate(-0.044, 0.174, 0.129),
      ]),
      'lapel',
      false,
    );
    this.addMesh(
      this.boneNodes.chest,
      mergeParts([
        new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 8).rotateX(Math.PI / 2).translate(0, 0.032, 0.122),
        new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 8).rotateX(Math.PI / 2).translate(0, 0.088, 0.126),
      ]),
      'brass',
      false,
    );

    this.addMesh(
      this.boneNodes.neck,
      new THREE.CylinderGeometry(0.046, 0.055, dim.neckLen + 0.024, 14).translate(0, dim.neckLen * 0.48 + 0.006, 0),
      'skin',
    );
    this.addMesh(
      this.boneNodes.neck,
      new THREE.CylinderGeometry(0.060, 0.068, 0.042, 16).translate(0, 0.022, 0.002),
      'shirt',
      false,
    );
    this.addMesh(
      this.boneNodes.neck,
      mergeParts([
        new RoundedBoxGeometry(0.016, 0.016, 0.014, 2, 0.003).translate(0, 0.022, 0.066),
        new RoundedBoxGeometry(0.038, 0.024, 0.011, 2, 0.004).rotateY(-0.22).translate(0.024, 0.022, 0.063),
        new RoundedBoxGeometry(0.038, 0.024, 0.011, 2, 0.004).rotateY(0.22).translate(-0.024, 0.022, 0.063),
      ]),
      'bowtie',
      false,
    );

    const headProfile = [
      new THREE.Vector2(0.0, 0.014),
      new THREE.Vector2(0.028, 0.017),
      new THREE.Vector2(0.049, 0.026),
      new THREE.Vector2(0.065, 0.040),
      new THREE.Vector2(0.076, 0.058),
      new THREE.Vector2(0.084, 0.076),
      new THREE.Vector2(0.0895, 0.095),
      new THREE.Vector2(0.091, 0.118),
      new THREE.Vector2(0.090, 0.142),
      new THREE.Vector2(0.083, 0.164),
      new THREE.Vector2(0.069, 0.181),
      new THREE.Vector2(0.046, 0.192),
      new THREE.Vector2(0.021, 0.1968),
      new THREE.Vector2(0.0, 0.198),
    ];
    this.addMesh(
      this.boneNodes.head,
      mergeParts([
        new THREE.LatheGeometry(headProfile, 24).scale(0.94, 1.0, 1.04).translate(0, 0, 0.0015),
        new THREE.CylinderGeometry(0.0055, 0.0095, 0.028, 8).rotateX(0.28).translate(0, 0.077, 0.0905),
        new THREE.SphereGeometry(0.0082, 10, 8).scale(1.06, 0.85, 0.95).translate(0, 0.066, 0.095),
        new THREE.SphereGeometry(1, 10, 8).scale(0.012, 0.024, 0.016).translate(0.081, 0.088, -0.006),
        new THREE.SphereGeometry(1, 10, 8).scale(0.012, 0.024, 0.016).translate(-0.081, 0.088, -0.006),
        new RoundedBoxGeometry(0.022, 0.0064, 0.010, 2, 0.0026)
          .rotateZ(-0.08)
          .rotateY(0.24)
          .translate(0.032, 0.095 + 0.0065, 0.088 + 0.004),
        new RoundedBoxGeometry(0.022, 0.0064, 0.010, 2, 0.0026)
          .rotateZ(0.08)
          .rotateY(-0.24)
          .translate(-0.032, 0.095 + 0.0065, 0.088 + 0.004),
      ]),
      'skin',
    );
    this.addMesh(
      this.boneNodes.head,
      new RoundedBoxGeometry(0.030, 0.0062, 0.008, 2, 0.0024).translate(0, 0.042, 0.071),
      'lip',
      false,
    );
    this.addMesh(
      this.boneNodes.head,
      mergeParts([
        new THREE.SphereGeometry(1, 18, 14).scale(0.091, 0.084, 0.099).translate(0, 0.142, -0.007),
        new THREE.SphereGeometry(1, 16, 12).scale(0.085, 0.072, 0.068).translate(0, 0.110, -0.020),
        new THREE.SphereGeometry(1, 12, 10).scale(0.068, 0.028, 0.054).translate(0.012, 0.188, 0.036),
        new RoundedBoxGeometry(0.014, 0.032, 0.022, 2, 0.004).translate(0.080, 0.108, 0.008),
        new RoundedBoxGeometry(0.014, 0.032, 0.022, 2, 0.004).translate(-0.080, 0.108, 0.008),
        new RoundedBoxGeometry(0.016, 0.0046, 0.006, 2, 0.002).rotateZ(0.10).rotateY(0.22).translate(0.025, 0.1145, 0.0915),
        new RoundedBoxGeometry(0.015, 0.0042, 0.006, 2, 0.002).rotateZ(-0.16).rotateY(0.42).translate(0.039, 0.1135, 0.0865),
        new RoundedBoxGeometry(0.016, 0.0046, 0.006, 2, 0.002).rotateZ(-0.10).rotateY(-0.22).translate(-0.025, 0.1145, 0.0915),
        new RoundedBoxGeometry(0.015, 0.0042, 0.006, 2, 0.002).rotateZ(0.16).rotateY(-0.42).translate(-0.039, 0.1135, 0.0865),
      ]),
      'hair',
    );

    for (const eyeBone of ['leftEye', 'rightEye'] as const) {
      const node = this.boneNodes[eyeBone];
      this.addMesh(node, new THREE.SphereGeometry(0.0098, 12, 10).translate(0, 0, -0.008), 'eyeWhite', false);
      this.addMesh(node, new THREE.SphereGeometry(0.0056, 10, 8).scale(1, 1, 0.48).translate(0, 0, 0.0012), 'iris', false);
      this.addMesh(node, new THREE.SphereGeometry(0.0031, 8, 6).scale(1, 1, 0.52).translate(0, 0, 0.0032), 'pupil', false);
    }

    for (const side of [
      { sign: 1, shoulder: 'leftShoulder', upper: 'leftUpperArm', lower: 'leftLowerArm', hand: 'leftHand' },
      { sign: -1, shoulder: 'rightShoulder', upper: 'rightUpperArm', lower: 'rightLowerArm', hand: 'rightHand' },
    ] as const) {
      this.addMesh(
        this.boneNodes[side.shoulder],
        mergeParts([
          new THREE.CylinderGeometry(0.046, 0.052, CLAVICLE_LEN * 0.88, 12)
            .rotateZ(-side.sign * Math.PI * 0.5)
            .translate(side.sign * CLAVICLE_LEN * 0.44, 0.004, -0.002),
          new THREE.SphereGeometry(1, 12, 10)
            .scale(0.036, 0.052, 0.058)
            .translate(side.sign * (CLAVICLE_LEN * 0.85), 0.004, -0.002),
        ]),
        'waistcoat',
      );
      this.addMesh(
        this.boneNodes[side.shoulder],
        new THREE.SphereGeometry(0.047, 12, 10).translate(side.sign * (CLAVICLE_LEN - 0.004), -0.003, 0),
        'shirt',
      );

      this.addMesh(
        this.boneNodes[side.upper],
        mergeParts([
          new THREE.SphereGeometry(0.045, 12, 10),
          new THREE.CylinderGeometry(0.040, 0.046, dim.upperArmLen, 14).translate(0, dim.upperArmLen * 0.5, 0),
          new THREE.SphereGeometry(0.041, 12, 10).translate(0, dim.upperArmLen, 0),
        ]),
        'shirt',
      );

      this.addMesh(
        this.boneNodes[side.lower],
        mergeParts([
          new THREE.SphereGeometry(0.039, 12, 10),
          new THREE.CylinderGeometry(0.033, 0.039, dim.forearmLen - 0.036, 14)
            .translate(0, (dim.forearmLen - 0.036) * 0.5, 0),
          new THREE.CylinderGeometry(0.0365, 0.0355, 0.038, 12).translate(0, dim.forearmLen - 0.028, 0),
        ]),
        'shirt',
      );
      this.addMesh(
        this.boneNodes[side.lower],
        new THREE.SphereGeometry(0.005, 8, 6).translate(side.sign * 0.036, dim.forearmLen - 0.026, 0),
        'brass',
        false,
      );
      this.addMesh(
        this.boneNodes[side.lower],
        new THREE.CylinderGeometry(0.026, 0.028, 0.024, 10).translate(0, dim.forearmLen - 0.006, 0),
        'skin',
        false,
      );

      this.addMesh(
        this.boneNodes[side.hand],
        mergeParts([
          new RoundedBoxGeometry(0.058, 0.062, 0.024, 2, 0.008).translate(0, 0.032, 0),
          new RoundedBoxGeometry(0.050, 0.042, 0.018, 2, 0.006).translate(0, 0.076, 0.002),
          new RoundedBoxGeometry(0.018, 0.034, 0.018, 2, 0.006)
            .rotateZ(-side.sign * 0.35)
            .translate(side.sign * 0.032, 0.042, 0.010),
        ]),
        'skin',
      );
    }

    for (const side of [
      { upper: 'leftUpperLeg', lower: 'leftLowerLeg', foot: 'leftFoot' },
      { upper: 'rightUpperLeg', lower: 'rightLowerLeg', foot: 'rightFoot' },
    ] as const) {
      this.addMesh(
        this.boneNodes[side.upper],
        mergeParts([
          new THREE.SphereGeometry(0.080, 12, 10),
          new THREE.CylinderGeometry(0.058, 0.080, dim.thighLen, 14).translate(0, dim.thighLen * 0.5, 0),
          new THREE.SphereGeometry(0.058, 12, 10).translate(0, dim.thighLen, 0),
        ]),
        'trousers',
      );

      this.addMesh(
        this.boneNodes[side.lower],
        mergeParts([
          new THREE.CylinderGeometry(0.043, 0.057, dim.shinLen - 0.008, 14).translate(0, (dim.shinLen - 0.008) * 0.5, 0),
          new THREE.CylinderGeometry(0.046, 0.046, 0.024, 14).translate(0, dim.shinLen - 0.016, 0),
        ]),
        'trousers',
      );

      this.addMesh(
        this.boneNodes[side.foot],
        mergeParts([
          new RoundedBoxGeometry(0.092, 0.020, 0.236, 2, 0.005).translate(0, -dim.ankleHeight + 0.010, 0.066),
          new RoundedBoxGeometry(0.086, 0.060, 0.114, 3, 0.016).translate(0, -dim.ankleHeight + 0.046, 0.008),
          new RoundedBoxGeometry(0.080, 0.038, 0.132, 3, 0.014).translate(0, -dim.ankleHeight + 0.034, 0.116),
        ]),
        'shoe',
      );
    }
  }

  private buildChalkProp(): void {
    this.chalkGroup.name = `avatar-chalk-${this.seat}`;
    this.addMesh(
      this.chalkGroup,
      new RoundedBoxGeometry(CHALK_CUBE_DIM, CHALK_CUBE_DIM * 0.90, CHALK_CUBE_DIM, 2, 0.0018),
      'chalkPaper',
      false,
    );
    this.addMesh(
      this.chalkGroup,
      mergeParts([
        new THREE.BoxGeometry(CHALK_CUBE_DIM * 0.88, 0.0032, CHALK_CUBE_DIM * 0.88)
          .translate(0, -CHALK_CUBE_DIM * 0.45, 0),
        new THREE.BoxGeometry(CHALK_CUBE_DIM * 0.84, 0.0024, CHALK_CUBE_DIM * 0.84)
          .translate(0, CHALK_CUBE_DIM * 0.45, 0),
      ]),
      'chalkBody',
      false,
    );
    this.chalkGroup.visible = false;
    this.group.add(this.chalkGroup);
  }

  private buildRestProp(): void {
    this.restGroup.name = `avatar-rest-${this.seat}`;
    this.addMesh(
      this.restGroup,
      new THREE.CylinderGeometry(0.0052, 0.0086, REST_SHAFT_LEN, 12).translate(0, -REST_SHAFT_LEN * 0.5, 0),
      'restWood',
      true,
    );
    this.addMesh(
      this.restGroup,
      new THREE.CylinderGeometry(0.0064, 0.0060, 0.026, 12).translate(0, -0.020, 0),
      'restBrass',
      false,
    );

    const cross = buildCrossRestHeadGeometry();
    this.addMesh(this.crossRestGroup, cross.brass, 'restBrass', true);
    this.addMesh(this.crossRestGroup, cross.feet, 'restFoot', false);
    this.restGroup.add(this.crossRestGroup);

    const spider = buildSpiderRestHeadGeometry();
    this.addMesh(this.spiderRestGroup, spider.brass, 'restBrass', true);
    this.addMesh(this.spiderRestGroup, spider.feet, 'restFoot', false);
    this.spiderRestGroup.visible = false;
    this.restGroup.add(this.spiderRestGroup);

    this.restGroup.visible = false;
    this.group.add(this.restGroup);
  }

  private patchCigaretteMaterials(): void {
    const p = this.cigaretteProp;
    const mats: THREE.Material[] = [
      p.filterMat,
      p.bandMat,
      p.paperMat,
      p.charMat,
      p.ashMat,
      p.emberOuterMat,
      p.emberCoreMat,
    ];
    for (let i = 0; i < mats.length; i++) {
      applyBayerDitherShader(mats[i], this.fadeUniforms, `cig-${this.tier}-${i}`);
      if (this.currentEnvMap && mats[i] instanceof THREE.MeshStandardMaterial) {
        const std = mats[i] as THREE.MeshStandardMaterial;
        std.envMap = this.currentEnvMap;
        std.needsUpdate = true;
      }
    }
  }

  private rebuildCigarettePropForTier(tier: MaterialTier): void {
    const prev = this.cigaretteProp;
    const next = buildBrandCigaretteGroup(prev.brandId, tier);
    next.root.position.copy(prev.root.position);
    next.root.rotation.copy(prev.root.rotation);
    next.root.visible = prev.root.visible;
    prev.root.parent?.remove(prev.root);
    this.boneNodes.leftHand.add(next.root);
    this.cigaretteProp = next;
    disposeCigaretteProp(prev);
    this.patchCigaretteMaterials();
    applyCigaretteLength(
      this.cigaretteProp,
      this.cigaretteRemainingRatio,
      !this.cigaretteStubbedOut,
      1,
    );
  }

  private patchCueMaterials(): void {
    const mats = this.cue.getMaterials();
    for (let i = 0; i < mats.length; i++) {
      applyBayerDitherShader(mats[i], this.fadeUniforms, `cue-${this.tier}-${i}`);
      if (this.currentEnvMap && mats[i] instanceof THREE.MeshStandardMaterial) {
        const std = mats[i] as THREE.MeshStandardMaterial;
        std.envMap = this.currentEnvMap;
        std.needsUpdate = true;
      }
    }
  }

  private syncChalkMaterialTint(): void {
    const chalkHex = this.cue.getChalkColor();
    const mat = this.materials.chalkBody;
    if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshLambertMaterial) {
      mat.color.setHex(chalkHex);
    }
  }

  private applyShadowCasting(cast: boolean): void {
    if (this.effectiveCastShadow === cast) return;
    this.effectiveCastShadow = cast;
    for (const mesh of this.shadowMeshes) {
      mesh.castShadow = cast;
    }
    this.cue.setCastShadow(cast);
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
    if (!visible) {
      this.shadowSalt = 0;
    }
  }

  isVisible(): boolean {
    return this.group.visible;
  }

  setName(name: string): void {
    const clean = name.trim();
    if (clean === this.currentName) return;
    this.currentName = clean;
    const mat = this.nameTag.material;
    mat.map?.dispose();
    mat.map = clean.length > 0 ? createNameTagTexture(clean) : null;
    mat.needsUpdate = true;
    this.nameTag.visible = clean.length > 0 && clamp01(1 - this.fadeUniforms.uFade.value * 1.8) * 0.88 > 0.02;
  }

  getName(): string {
    return this.currentName;
  }

  setCueStyle(styleId: CueStyleId): void {
    if (this.cue.getStyle() === styleId) return;
    this.captureCurrentEnvMap();
    this.cue.setStyle(styleId);
    this.patchCueMaterials();
    this.syncChalkMaterialTint();
  }

  setCigaretteState(state: Pick<SeatDisruptionState, 'cigaretteId' | 'puffsRemaining' | 'puffsTotal' | 'stubbedOut'>): void {
    this.hasAuthoritativeCigState = true;
    if (this.cigaretteProp.brandId !== state.cigaretteId) {
      applyCigaretteBrand(this.cigaretteProp, state.cigaretteId);
    }
    this.cigaretteRemainingRatio = state.puffsTotal > 0 ? state.puffsRemaining / state.puffsTotal : 1;
    this.cigaretteStubbedOut = state.stubbedOut;
    this.cigaretteProp.root.visible = !state.stubbedOut;
    applyCigaretteLength(this.cigaretteProp, this.cigaretteRemainingRatio, !state.stubbedOut, 1);
  }

  setCigaretteBrandFallback(brandId: CigaretteBrandId): void {
    if (this.hasAuthoritativeCigState && (this.cigaretteStubbedOut || this.cigaretteRemainingRatio < 0.999)) {
      return;
    }
    if (this.cigaretteProp.brandId !== brandId) {
      applyCigaretteBrand(this.cigaretteProp, brandId);
    }
  }

  triggerDisruptionAnim(kind: DisruptionKind, durationSec: number): void {
    this.disruptionAnimKind = kind;
    this.disruptionAnimElapsed = 0;
    this.disruptionAnimDuration = Math.max(0.8, durationSec);
  }

  getCueStyle(): CueStyleId {
    return this.cue.getStyle();
  }

  setChalkLevel(chalk: number): void {
    this.cue.setChalkLevel(chalk);
  }

  setChalkColor(hexColor?: number | null): void {
    this.cue.setChalkColor(hexColor);
    this.syncChalkMaterialTint();
  }

  setBallRadius(ballR: number): void {
    this.cue.setBallRadius(ballR);
  }

  getQuality(): QualityName {
    return this.quality;
  }

  isCastingShadows(): boolean {
    return this.effectiveCastShadow;
  }

  getFadeValue(): number {
    return this.fadeUniforms.uFade.value;
  }

  getBoneNode(name: HumanoidBoneName): THREE.Group {
    return this.boneNodes[name];
  }

  getShadowSalt(): number {
    return this.shadowSalt;
  }

  private captureCurrentEnvMap(): void {
    for (const mat of Object.values(this.materials) as THREE.Material[]) {
      if (mat instanceof THREE.MeshStandardMaterial && mat.envMap) {
        this.currentEnvMap = mat.envMap;
        return;
      }
    }
    for (const mat of this.cue.getEnvMaterials()) {
      if (mat.envMap) {
        this.currentEnvMap = mat.envMap;
        return;
      }
    }
  }

  applyQuality(tier: MaterialTier, textureScale: 0.5 | 1, quality: QualityName): void {
    this.quality = quality;
    this.castShadowsAllowed = shouldAvatarCastShadow(quality);

    if (tier !== this.tier || textureScale !== this.textureScale) {
      this.captureCurrentEnvMap();
      this.tier = tier;
      this.textureScale = textureScale;
      this.cue.applyQuality(tier, textureScale);
      const prev = this.materials;
      const next = createAvatarMaterials(tier, this.palette, this.fadeUniforms, this.cue.getChalkColor());
      this.materials = next;
      for (const binding of this.bindings) {
        binding.mesh.material = next[binding.slot];
      }
      disposeAvatarMaterials(prev);
      this.patchCueMaterials();
      this.rebuildCigarettePropForTier(tier);
      if (this.currentEnvMap) {
        for (const mat of this.getEnvMaterials()) {
          mat.envMap = this.currentEnvMap;
          mat.needsUpdate = true;
        }
      }
    }

    const fade = this.fadeUniforms.uFade.value;
    this.applyShadowCasting(this.castShadowsAllowed && fade <= SHADOW_FADE_CUTOFF);
  }

  clearEnvMap(): void {
    this.currentEnvMap = null;
    for (const mat of this.getEnvMaterials()) {
      if (mat.envMap !== null) {
        mat.envMap = null;
        mat.needsUpdate = true;
      }
    }
  }

  refreshMaterials(): void {
    this.captureCurrentEnvMap();
    this.cue.refreshMaterials();
    this.patchCueMaterials();
  }

  getEnvMaterials(): THREE.MeshStandardMaterial[] {
    const out: THREE.MeshStandardMaterial[] = [];
    for (const mat of Object.values(this.materials) as THREE.Material[]) {
      if (mat instanceof THREE.MeshStandardMaterial) {
        out.push(mat);
      }
    }
    for (const mat of this.cue.getEnvMaterials()) {
      out.push(mat);
    }
    for (const mat of [
      this.cigaretteProp.filterMat,
      this.cigaretteProp.bandMat,
      this.cigaretteProp.paperMat,
    ]) {
      if (mat instanceof THREE.MeshStandardMaterial) {
        out.push(mat);
      }
    }
    return out;
  }

  applyPose(pose: SolvedAvatarPose, options: AvatarPoseApplyOptions): void {
    const fade = clamp01(Number.isFinite(options.fade) ? options.fade : 0);
    this.fadeUniforms.uFade.value = fade;
    const safeDt = Number.isFinite(options.dt) && options.dt > 0 ? Math.min(0.1, options.dt) : 0;
    this.emberClock += safeDt;

    for (const name of HUMANOID_BONES) {
      const node = this.boneNodes[name];
      node.position.copy(pose.boneWorldPos[name]);
      node.quaternion.copy(pose.boneWorldQuat[name]);
    }

    let chalkDustShowing = false;
    if (this.disruptionAnimKind !== null) {
      this.disruptionAnimElapsed += safeDt;
      const u = this.disruptionAnimElapsed / Math.max(0.01, this.disruptionAnimDuration);
      if (u >= 1) {
        this.disruptionAnimKind = null;
      } else if (this.disruptionAnimKind === 'smoke') {
        const ramp = u < 0.25 ? u / 0.25 : u < 0.68 ? 1 : (1 - u) / 0.32;
        const w = ramp * ramp * (3 - 2 * ramp);
        const headQuat = this.boneNodes.head.quaternion;
        _ikFwd.set(0, 0, 1).applyQuaternion(headQuat).normalize();
        _ikUp.set(0, 1, 0).applyQuaternion(headQuat).normalize();
        _ikLeft.set(1, 0, 0).applyQuaternion(headQuat).normalize();
        _ikMouth
          .copy(this.boneNodes.head.position)
          .addScaledVector(_ikFwd, 0.145)
          .addScaledVector(_ikUp, 0.008)
          .addScaledVector(_ikLeft, 0.042);
        _ikTarget.copy(pose.boneWorldPos.leftHand).lerp(_ikMouth, w);
        _ikPole
          .copy(_ikLeft)
          .multiplyScalar(0.72)
          .addScaledVector(_ikFwd, -0.38)
          .addScaledVector(WORLD_UP, -0.42);
        const leftArm = solveArmQuaternions(
          this.boneNodes.leftUpperArm.position,
          _ikTarget,
          _ikPole,
        );
        this.boneNodes.leftUpperArm.quaternion.copy(leftArm.upperArmQuat);
        this.boneNodes.leftLowerArm.position.copy(leftArm.lowerArmPos);
        this.boneNodes.leftLowerArm.quaternion.copy(leftArm.lowerArmQuat);
        this.boneNodes.leftHand.position.copy(leftArm.handPos);
        this.boneNodes.leftHand.quaternion.copy(leftArm.handQuat);
        this.boneNodes.head.rotateX(-0.14 * w);
      } else {
        const ramp = u < 0.18 ? u / 0.18 : u < 0.82 ? 1 : (1 - u) / 0.18;
        const w = ramp * ramp * (3 - 2 * ramp);
        const rub = Math.sin(u * Math.PI * 10);
        const chestQuat = this.boneNodes.chest.quaternion;
        _ikFwd.set(0, 0, 1).applyQuaternion(chestQuat).normalize();
        _ikLeft.set(1, 0, 0).applyQuaternion(chestQuat).normalize();
        _ikMouth
          .copy(this.boneNodes.chest.position)
          .addScaledVector(_ikFwd, 0.34)
          .addScaledVector(_ikLeft, 0.10 + 0.018 * rub)
          .addScaledVector(WORLD_UP, -0.08 + 0.052 * rub);
        _ikTarget.copy(pose.boneWorldPos.leftHand).lerp(_ikMouth, w);
        _ikPole
          .copy(_ikLeft)
          .multiplyScalar(0.75)
          .addScaledVector(_ikFwd, -0.42)
          .addScaledVector(WORLD_UP, -0.48);
        const leftArm = solveArmQuaternions(
          this.boneNodes.leftUpperArm.position,
          _ikTarget,
          _ikPole,
        );
        this.boneNodes.leftUpperArm.quaternion.copy(leftArm.upperArmQuat);
        this.boneNodes.leftLowerArm.position.copy(leftArm.lowerArmPos);
        this.boneNodes.leftLowerArm.quaternion.copy(leftArm.lowerArmQuat);
        this.boneNodes.leftHand.position.copy(leftArm.handPos);
        this.boneNodes.leftHand.quaternion.copy(leftArm.handQuat);

        if (fade < 0.995) {
          _ikChalkOff.set(0.012, 0.068, 0.022).applyQuaternion(leftArm.handQuat).add(leftArm.handPos);
          this.chalkGroup.position.copy(_ikChalkOff);
          this.chalkGroup.quaternion.copy(leftArm.handQuat);
          this.chalkGroup.visible = true;
          chalkDustShowing = true;
        }
      }
    }

    const isCueingPose = pose.cue.visible && pose.cue.dir.y <= 0.72;
    this.cigaretteProp.root.visible =
      !this.cigaretteStubbedOut &&
      !pose.chalkCube.visible &&
      !pose.restProp.visible &&
      this.disruptionAnimKind !== 'chalk_dust' &&
      !isCueingPose &&
      fade < 0.96;
    if (this.cigaretteProp.root.visible) {
      const puffBoost = this.disruptionAnimKind === 'smoke' ? 0.35 : 0;
      const emberPulse =
        0.86 +
        puffBoost +
        0.22 * Math.sin((this.disruptionAnimKind === 'smoke' ? this.emberClock * 12 : this.emberClock * 4.2) + this.seat);
      applyCigaretteLength(this.cigaretteProp, this.cigaretteRemainingRatio, true, emberPulse);
    }

    this.cue.setWorldTransform(
      pose.cue.tipPos,
      pose.cue.dir,
      pose.cue.roll,
      pose.cue.visible && fade < 0.995,
    );

    if (pose.chalkCube.visible && fade < 0.995) {
      this.chalkGroup.position.copy(pose.chalkCube.pos);
      this.chalkGroup.quaternion.copy(pose.chalkCube.quat);
      this.chalkGroup.visible = true;
    } else if (!chalkDustShowing) {
      this.chalkGroup.visible = false;
    }

    if (pose.restProp.visible && fade < 0.995) {
      this.restGroup.position.copy(pose.restProp.tipPos);
      _restY.copy(pose.restProp.dir);
      if (_restY.lengthSq() < 1e-8) _restY.set(1, 0, 0);
      else _restY.normalize();
      _restZ.copy(WORLD_UP).addScaledVector(_restY, -WORLD_UP.dot(_restY));
      if (_restZ.lengthSq() < 1e-8) _restZ.set(0, 0, 1);
      _restZ.normalize();
      _restX.crossVectors(_restY, _restZ).normalize();
      _restZ.crossVectors(_restX, _restY).normalize();
      _restMat.makeBasis(_restX, _restY, _restZ);
      this.restGroup.quaternion.setFromRotationMatrix(_restMat).normalize();
      this.crossRestGroup.visible = !pose.restProp.spider;
      this.spiderRestGroup.visible = pose.restProp.spider;
      this.restGroup.visible = true;
    } else {
      this.restGroup.visible = false;
    }

    const hips = pose.boneWorldPos.hips;
    this.contactShadow.position.set(hips.x, AVATAR_DIMENSIONS.floorY + 0.003, hips.z);
    const shadowAlpha = 0.55 * (1 - fade);
    this.contactShadowMat.opacity = shadowAlpha;
    this.contactShadow.visible = shadowAlpha > 0.01;

    const head = pose.boneWorldPos.head;
    const nameOpacity = clamp01(1 - fade * 1.8) * 0.88;
    this.nameTag.position.set(head.x, head.y + 0.28, head.z);
    this.nameTag.material.opacity = nameOpacity;
    this.nameTag.visible = this.currentName.length > 0 && nameOpacity > 0.02;

    const emoteLabel = options.activeEmoteLabel && options.activeEmoteLabel.trim().length > 0
      ? options.activeEmoteLabel.trim()
      : null;
    if (emoteLabel !== this.currentEmoteLabel) {
      this.currentEmoteLabel = emoteLabel;
      const mat = this.emoteBadge.material;
      if (emoteLabel) {
        let tex = this.emoteTextureCache.get(emoteLabel);
        if (tex === undefined) {
          tex = createEmoteBadgeTexture(emoteLabel);
          this.emoteTextureCache.set(emoteLabel, tex);
        }
        mat.map = tex;
      } else {
        mat.map = null;
      }
      mat.needsUpdate = true;
    }
    const emoteOpacity = clamp01(1 - fade * 1.5);
    this.emoteBadge.position.set(head.x, head.y + 0.41, head.z);
    this.emoteBadge.material.opacity = emoteOpacity;
    this.emoteBadge.visible = emoteLabel !== null && emoteOpacity > 0.02;

    const castNow = this.castShadowsAllowed && fade <= SHADOW_FADE_CUTOFF;
    this.applyShadowCasting(castNow);

    if (!this.group.visible || !castNow) {
      this.shadowSalt = 0;
    } else {
      let h = 2166136261 >>> 0;
      h = hashPosQuantized(h, pose.boneWorldPos.hips);
      h = hashQuatQuantized(h, pose.boneWorldQuat.hips);
      h = hashPosQuantized(h, pose.boneWorldPos.chest);
      h = hashQuatQuantized(h, pose.boneWorldQuat.chest);
      h = hashPosQuantized(h, pose.boneWorldPos.head);
      h = hashPosQuantized(h, pose.boneWorldPos.leftHand);
      h = hashPosQuantized(h, pose.boneWorldPos.rightHand);
      h = hashPosQuantized(h, pose.boneWorldPos.leftFoot);
      h = hashPosQuantized(h, pose.boneWorldPos.rightFoot);
      if (pose.cue.visible) {
        h = hashPosQuantized(h, pose.cue.tipPos);
        h = mixHash(h, Math.round(pose.cue.dir.x * 28.65));
        h = mixHash(h, Math.round(pose.cue.dir.y * 28.65));
        h = mixHash(h, Math.round(pose.cue.dir.z * 28.65));
      }
      if (pose.restProp.visible) {
        h = hashPosQuantized(h, pose.restProp.tipPos);
      }
      this.shadowSalt = h;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cue.dispose();
    disposeCigaretteProp(this.cigaretteProp);
    disposeAvatarMaterials(this.materials);
    for (const geo of this.geometries) {
      geo.dispose();
    }
    this.contactShadowMat.dispose();
    this.contactShadowTex?.dispose();
    this.nameTag.material.map?.dispose();
    this.nameTag.material.dispose();
    for (const tex of this.emoteTextureCache.values()) {
      tex?.dispose();
    }
    this.emoteTextureCache.clear();
    this.emoteBadge.material.map = null;
    this.emoteBadge.material.dispose();
  }
}

export class AvatarPool {
  readonly group = new THREE.Group();
  private readonly seats: readonly AvatarWorldModel[];
  private playerCount = 0;
  private localSeat: number | null = null;

  constructor(
    tier: MaterialTier = 'physical',
    textureScale: 0.5 | 1 = 1,
    quality: QualityName = 'high',
  ) {
    this.group.name = 'avatars';
    const slots: AvatarWorldModel[] = [];
    for (let seat = 0; seat < MAX_AVATAR_SEATS; seat++) {
      const avatar = new AvatarWorldModel(seat, tier, textureScale, quality);
      slots.push(avatar);
      this.group.add(avatar.group);
    }
    this.seats = slots;
  }

  getSeat(seat: number): AvatarWorldModel | null {
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.seats.length) return null;
    return this.seats[seat];
  }

  syncPlayers(players: readonly PlayerInfo[], localSeat: number | null): void {
    this.playerCount = Math.min(players.length, this.seats.length);
    this.localSeat = localSeat;

    for (let seat = 0; seat < this.seats.length; seat++) {
      const slot = this.seats[seat];
      if (seat < this.playerCount) {
        const info = players[seat];
        slot.setName(info.name);
        slot.setCueStyle(info.cueStyle ?? 'classic');
        if (info.cigaretteId) {
          slot.setCigaretteBrandFallback(info.cigaretteId);
        }
        slot.setVisible(info.online && (localSeat === null || seat !== localSeat));
      } else {
        slot.setVisible(false);
      }
    }
  }

  setSeatChalkLevel(seat: number, chalk: number): void {
    this.getSeat(seat)?.setChalkLevel(chalk);
  }

  setSeatChalkColor(seat: number, hexColor?: number | null): void {
    this.getSeat(seat)?.setChalkColor(hexColor);
  }

  setSeatCigaretteState(
    seat: number,
    state: Pick<SeatDisruptionState, 'cigaretteId' | 'puffsRemaining' | 'puffsTotal' | 'stubbedOut'>,
  ): void {
    this.getSeat(seat)?.setCigaretteState(state);
  }

  triggerDisruptionAnim(seat: number, kind: DisruptionKind, durationSec: number): void {
    this.getSeat(seat)?.triggerDisruptionAnim(kind, durationSec);
  }

  setSeatVisible(seat: number, visible: boolean): void {
    this.getSeat(seat)?.setVisible(visible);
  }

  hideAll(): void {
    for (const slot of this.seats) {
      slot.setVisible(false);
    }
  }

  setAllVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  applySeatPose(seat: number, pose: SolvedAvatarPose, options: AvatarPoseApplyOptions): void {
    this.getSeat(seat)?.applyPose(pose, options);
  }

  setBallRadius(ballR: number): void {
    for (const slot of this.seats) {
      slot.setBallRadius(ballR);
    }
  }

  applyQuality(tier: MaterialTier, textureScale: 0.5 | 1, quality: QualityName): void {
    for (const slot of this.seats) {
      slot.applyQuality(tier, textureScale, quality);
    }
  }

  clearEnvMap(): void {
    for (const slot of this.seats) {
      slot.clearEnvMap();
    }
  }

  refreshMaterials(): void {
    for (const slot of this.seats) {
      slot.refreshMaterials();
    }
  }

  getEnvMaterials(): THREE.MeshStandardMaterial[] {
    const out: THREE.MeshStandardMaterial[] = [];
    for (const slot of this.seats) {
      for (const mat of slot.getEnvMaterials()) {
        out.push(mat);
      }
    }
    return out;
  }

  getShadowSalt(): number {
    if (!this.group.visible) return 0;
    let h = 2166136261 >>> 0;
    let anyActive = false;
    for (const slot of this.seats) {
      const salt = slot.getShadowSalt();
      if (salt !== 0) {
        anyActive = true;
        h = mixHash(h, salt);
      }
    }
    return anyActive ? h : 0;
  }

  getVisibleCount(): number {
    if (!this.group.visible) return 0;
    let count = 0;
    for (const slot of this.seats) {
      if (slot.isVisible()) count++;
    }
    return count;
  }

  getLocalSeat(): number | null {
    return this.localSeat;
  }

  getPlayerCount(): number {
    return this.playerCount;
  }

  dispose(): void {
    for (const slot of this.seats) {
      slot.dispose();
    }
  }
}
