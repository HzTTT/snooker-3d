import * as THREE from 'three';

import { getRestStyle } from '../../shared/equipment.ts';
import type { RestStyleId } from '../../shared/equipment.ts';
import { getCigaretteBrand } from '../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import type { HandGestureId } from '../../shared/progression.ts';
import { TABLE_SPECS } from '../../shared/variants.ts';
import type { TableSpec } from '../../shared/variants.ts';
import { createBridgeLocalSurfaceFn } from '../game/bridge.ts';
import type { BridgeAccessoryId, BridgePlacement, BridgePosture } from '../game/bridge.ts';
import {
  CHALK_CUBE_SIZE,
  solveChalkPinchSkeleton,
} from './chalkKinematics.ts';
import type { MaterialTier } from './engine.ts';
import {
  DEFAULT_LEFT_HAND_REST_RIG,
  EMPTY_FINGER_TAP_SAMPLE,
  FINGER_IDS,
  FingerTapMotion,
  HAND_JOINT_NAMES,
  HandPoseInertializer,
  MAX_ARCH_HEIGHT,
  MIN_ARCH_HEIGHT,
  applyTapOverlayToPose,
  solveHandSkeleton,
} from './handKinematics.ts';
import type {
  ArmChainPose,
  FingerId,
  FingerTapSample,
  HandRestRig,
  HandSolveInput,
  SolvedHandPose,
  TransformFrame,
} from './handKinematics.ts';
import { loadRiggedLeftHand } from './handSkinAssets.ts';
import type { HandSkinTextures, RiggedLeftHandAsset } from './handSkinAssets.ts';

const SMOKE_POOL_SIZE = 36;
const SMOKE_SPAWN_INTERVAL = 0.056;

const CROSS_REST_REF_H = 0.0322;
const SPIDER_REST_REF_H = 0.0550;
const REST_SHAFT_LEN = 1.62;

const WRIST_LOFT_RINGS = 8;
const WRIST_LOFT_RADIAL = 20;

const SLEEVE_FOREARM_SEGS = 9;
const SLEEVE_ELBOW_SEGS = 10;
const SLEEVE_ELBOW_OPAQUE_SEGS = 4;
const SLEEVE_ELBOW_FADE_SEGS = SLEEVE_ELBOW_SEGS - SLEEVE_ELBOW_OPAQUE_SEGS;
const SLEEVE_OPAQUE_RINGS = SLEEVE_FOREARM_SEGS + SLEEVE_ELBOW_OPAQUE_SEGS + 1;
const SLEEVE_UPPER_FADE_SEGS = 12;
const SLEEVE_FADE_SEGS = SLEEVE_ELBOW_FADE_SEGS + SLEEVE_UPPER_FADE_SEGS;
const SLEEVE_FADE_RINGS = SLEEVE_FADE_SEGS + 1;
const SLEEVE_TOTAL_SPINE_RINGS = SLEEVE_FOREARM_SEGS + SLEEVE_ELBOW_SEGS + SLEEVE_UPPER_FADE_SEGS + 1;
const SLEEVE_RADIAL = 24;

interface HandMaterials {
  handSkin: THREE.Material;
  wristSkin: THREE.Material;
  nail: THREE.Material;
  sleeve: THREE.Material;
  sleeveInnerBack: THREE.Material;
  sleeveFade: THREE.Material;
  sleeveFadeBack: THREE.Material;
  sleeveInner: THREE.Material;
  cuff: THREE.Material;
  gold: THREE.Material;
  gloveLycra: THREE.Material;
  gloveTrim: THREE.Material;
  leather: THREE.Material;
  watchDial: THREE.Material;
  watchHand: THREE.Material;
  watchCrystal: THREE.Material;
  emerald: THREE.Material;
  rosewood: THREE.Material;
  crimsonBead: THREE.Material;
  beadCord: THREE.Material;
  jade: THREE.Material;
  cigFilter: THREE.Material;
  cigBand: THREE.Material;
  cigPaper: THREE.Material;
  cigChar: THREE.Material;
  cigAsh: THREE.Material;
  cigEmberOuter: THREE.MeshBasicMaterial;
  cigEmberCore: THREE.MeshBasicMaterial;
  restBrass: THREE.Material;
  restFoot: THREE.Material;
  restWood: THREE.Material;
  restButt: THREE.Material;
  chalkBody: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;
  chalkWell: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;
  chalkPaper: THREE.Material;
}

export interface ChalkHandPoseInput {
  tipWorld: THREE.Vector3;
  axisWorld: THREE.Vector3;
  cameraRight: THREE.Vector3;
  cameraUp: THREE.Vector3;
  rubPhase: number;
  swipeProgress: number;
  swipeIndex: number;
  swipeSpeed: number;
  blend: number;
  chalkColor: number;
}

type MaterialSlot = keyof HandMaterials;

interface MaterialBinding {
  readonly mesh: THREE.Mesh;
  readonly baseSlot: MaterialSlot;
  readonly gloveSlot?: MaterialSlot;
}

interface SmokePuff {
  readonly sprite: THREE.Sprite;
  readonly material: THREE.SpriteMaterial;
  active: boolean;
  age: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  phase1: number;
  phase2: number;
  freq1: number;
  freq2: number;
  startScale: number;
  endScale: number;
  rotSpeed: number;
  maxOpacity: number;
}

const NAIL_SCALES: Readonly<Record<FingerId, readonly [number, number, number]>> = {
  thumb: [0.0054, 0.0015, 0.0050],
  index: [0.0042, 0.0013, 0.0044],
  middle: [0.0044, 0.0014, 0.0046],
  ring: [0.0040, 0.0013, 0.0043],
  pinky: [0.0034, 0.0011, 0.0038],
};

interface WoolClothTextures {
  readonly bumpMap: THREE.Texture | null;
  readonly roughnessMap: THREE.Texture | null;
}

const EMPTY_WOOL_TEXTURES: WoolClothTextures = {
  bumpMap: null,
  roughnessMap: null,
};

interface NailTextures {
  readonly map: THREE.Texture | null;
  readonly bumpMap: THREE.Texture | null;
  readonly roughnessMap: THREE.Texture | null;
}

const EMPTY_NAIL_TEXTURES: NailTextures = {
  map: null,
  bumpMap: null,
  roughnessMap: null,
};

const GLOVED_FINGERS: ReadonlySet<FingerId> = new Set(['thumb', 'index', 'middle']);

const EMPTY_SKIN_TEXTURES: HandSkinTextures = {
  map: null,
  normalMap: null,
  bumpMap: null,
  roughnessMap: null,
};

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a + (a - b - c + d) * ux) * uy;
}

function createRestWoodTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const w = 128;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const buf = img.data;
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const chevron = 0.64 + 0.08 * Math.abs(((u * 4) % 1) - 0.5) * 2;
      const grain =
        (valueNoise2D(u * 20, v * 48) - 0.5) * 18
        + Math.sin((v * 34 + valueNoise2D(u * 8, v * 12) * 2.5) * Math.PI) * 7;

      let r: number;
      let g: number;
      let b: number;
      if (v > chevron + 0.008) {
        r = 74 + grain * 0.45;
        g = 32 + grain * 0.30;
        b = 18 + grain * 0.22;
      } else if (v > chevron - 0.006) {
        r = 212;
        g = 178;
        b = 112;
      } else {
        r = 214 + grain * 0.75;
        g = 176 + grain * 0.65;
        b = 122 + grain * 0.52;
      }

      const idx = (y * w + x) * 4;
      buf[idx] = THREE.MathUtils.clamp(Math.round(r), 0, 255);
      buf[idx + 1] = THREE.MathUtils.clamp(Math.round(g), 0, 255);
      buf[idx + 2] = THREE.MathUtils.clamp(Math.round(b), 0, 255);
      buf[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createSmokeTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([220, 224, 232, 0]);
    const fallback = new THREE.DataTexture(data, 1, 1);
    fallback.needsUpdate = true;
    return fallback;
  }
  const size = 128;
  const half = size * 0.5;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const drawWispyLobe = (
      cx: number,
      cy: number,
      radius: number,
      peakAlpha: number,
      scaleX: number,
      scaleY: number,
      angle: number,
    ): void => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.scale(scaleX, scaleY);
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      grad.addColorStop(0, `rgba(228, 232, 240, ${peakAlpha})`);
      grad.addColorStop(0.32, `rgba(214, 220, 230, ${peakAlpha * 0.52})`);
      grad.addColorStop(0.64, `rgba(198, 206, 218, ${peakAlpha * 0.14})`);
      grad.addColorStop(0.88, `rgba(188, 196, 208, ${peakAlpha * 0.02})`);
      grad.addColorStop(1, 'rgba(185, 192, 204, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
      ctx.restore();
    };
    drawWispyLobe(53, 52, 29, 0.34, 1.15, 0.78, -0.45);
    drawWispyLobe(75, 70, 28, 0.30, 1.18, 0.74, 0.55);
    drawWispyLobe(72, 54, 24, 0.24, 1.12, 0.72, -0.70);
    drawWispyLobe(55, 73, 25, 0.22, 1.08, 0.80, -0.35);

    ctx.globalCompositeOperation = 'destination-in';
    const mask = ctx.createRadialGradient(half, half, 0, half, half, half * 0.85);
    mask.addColorStop(0, 'rgba(255, 255, 255, 1)');
    mask.addColorStop(0.58, 'rgba(255, 255, 255, 0.92)');
    mask.addColorStop(0.82, 'rgba(255, 255, 255, 0.22)');
    mask.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWoolClothTextures(): WoolClothTextures {
  if (typeof document === 'undefined') return EMPTY_WOOL_TEXTURES;
  const size = 128;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');
  if (!bumpCtx || !roughCtx) return EMPTY_WOOL_TEXTURES;

  const bImg = bumpCtx.createImageData(size, size);
  const rImg = roughCtx.createImageData(size, size);
  const bBuf = bImg.data;
  const rBuf = rImg.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const twill = Math.sin(((x + y) / 4.0) * Math.PI * 2) * 0.55
        + Math.sin(((x - y * 0.5) / 8.0) * Math.PI * 2) * 0.25;
      const warp = Math.sin((x / 2.0) * Math.PI * 2) * 0.35;
      const weft = Math.sin((y / 2.0) * Math.PI * 2) * 0.35;
      const slub = (valueNoise2D(x * 0.16, y * 0.16) - 0.5) * 0.9
        + (valueNoise2D(x * 0.55 + 7.1, y * 0.55 + 3.4) - 0.5) * 0.5;

      const bVal = THREE.MathUtils.clamp(Math.round(128 + (twill + warp * 0.45 + weft * 0.45) * 34 + slub * 26), 0, 255);
      const rVal = THREE.MathUtils.clamp(Math.round(224 - twill * 14 - slub * 16), 196, 246);

      const o = (y * size + x) * 4;
      bBuf[o] = bVal;
      bBuf[o + 1] = bVal;
      bBuf[o + 2] = bVal;
      bBuf[o + 3] = 255;

      rBuf[o] = rVal;
      rBuf[o + 1] = rVal;
      rBuf[o + 2] = rVal;
      rBuf[o + 3] = 255;
    }
  }
  bumpCtx.putImageData(bImg, 0, 0);
  roughCtx.putImageData(rImg, 0, 0);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(5, 6);
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(5, 6);
  roughnessMap.needsUpdate = true;

  return { bumpMap, roughnessMap };
}

function createSleeveFadeAlphaMap(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const w = 16;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const buf = img.data;
  const solidEnd = SLEEVE_ELBOW_FADE_SEGS / SLEEVE_FADE_SEGS + 0.04;
  const fadeEnd = 0.96;
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    let alpha: number;
    if (v <= solidEnd) {
      alpha = 1;
    } else if (v >= fadeEnd) {
      alpha = 0;
    } else {
      const u = (v - solidEnd) / (fadeEnd - solidEnd);
      alpha = Math.pow(0.5 * (1 + Math.cos(u * Math.PI)), 1.45);
    }
    const aByte = THREE.MathUtils.clamp(Math.round(alpha * 255), 0, 255);
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      buf[o] = aByte;
      buf[o + 1] = aByte;
      buf[o + 2] = aByte;
      buf[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createFingernailTextures(): NailTextures {
  if (typeof document === 'undefined') return EMPTY_NAIL_TEXTURES;
  const size = 256;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');

  if (!albedoCtx || !bumpCtx || !roughCtx) return EMPTY_NAIL_TEXTURES;

  const aImg = albedoCtx.createImageData(size, size);
  const bImg = bumpCtx.createImageData(size, size);
  const rImg = roughCtx.createImageData(size, size);
  const aBuf = aImg.data;
  const bBuf = bImg.data;
  const rBuf = rImg.data;

  const smoothstep01 = (e0: number, e1: number, x: number): number => {
    const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const s = (u - 0.5) * 2;
      const absS = Math.abs(s);

      const ridgeFine = Math.sin(u * Math.PI * 56) * 0.45 + Math.sin(u * Math.PI * 118 + 1.1) * 0.25;
      const ridgeNoise = (valueNoise2D(u * 42 + 2.1, v * 7 + 1.3) - 0.5) * 1.1;
      const striation = ridgeFine * 0.55 + ridgeNoise * 0.65;

      const lunulaTop = 0.275 - 0.125 * s * s;
      const lunulaMask = smoothstep01(0.055, 0.115, v) * (1 - smoothstep01(lunulaTop - 0.055, lunulaTop + 0.025, v));

      const cuticleMask = 1 - smoothstep01(0.03, 0.115, v);

      const smileY = 0.78 + 0.055 * s * s;
      const tipMask = smoothstep01(smileY - 0.035, smileY + 0.045, v);
      const smileBand = Math.exp(-Math.pow((v - (smileY - 0.035)) / 0.045, 2));

      let r = 229 + striation * 4 - absS * absS * 12 + smileBand * 8;
      let g = 175 + striation * 3 - absS * absS * 14 - smileBand * 6;
      let b = 158 + striation * 2.5 - absS * absS * 12 - smileBand * 5;

      const lBlend = lunulaMask * 0.68;
      r = THREE.MathUtils.lerp(r, 244, lBlend);
      g = THREE.MathUtils.lerp(g, 229, lBlend);
      b = THREE.MathUtils.lerp(b, 217, lBlend);

      const cBlend = cuticleMask * 0.72;
      r = THREE.MathUtils.lerp(r, 212, cBlend);
      g = THREE.MathUtils.lerp(g, 148, cBlend);
      b = THREE.MathUtils.lerp(b, 130, cBlend);

      const tBlend = tipMask * 0.90;
      r = THREE.MathUtils.lerp(r, 242 + striation * 2.5, tBlend);
      g = THREE.MathUtils.lerp(g, 234 + striation * 2.0, tBlend);
      b = THREE.MathUtils.lerp(b, 220 + striation * 1.8, tBlend);

      const edgeShade = smoothstep01(0.76, 1.0, absS) * 14;
      r -= edgeShade;
      g -= edgeShade * 1.15;
      b -= edgeShade * 1.05;

      const bumpVal = 128 + striation * 26 - cuticleMask * 22 + smileBand * 6;
      const roughVal = 54 + cuticleMask * 82 + tipMask * 34 + absS * absS * 18 - striation * 6;

      const o = (y * size + x) * 4;
      aBuf[o] = THREE.MathUtils.clamp(Math.round(r), 0, 255);
      aBuf[o + 1] = THREE.MathUtils.clamp(Math.round(g), 0, 255);
      aBuf[o + 2] = THREE.MathUtils.clamp(Math.round(b), 0, 255);
      aBuf[o + 3] = 255;

      const bv = THREE.MathUtils.clamp(Math.round(bumpVal), 0, 255);
      bBuf[o] = bv;
      bBuf[o + 1] = bv;
      bBuf[o + 2] = bv;
      bBuf[o + 3] = 255;

      const rv = THREE.MathUtils.clamp(Math.round(roughVal), 36, 170);
      rBuf[o] = rv;
      rBuf[o + 1] = rv;
      rBuf[o + 2] = rv;
      rBuf[o + 3] = 255;
    }
  }

  albedoCtx.putImageData(aImg, 0, 0);
  bumpCtx.putImageData(bImg, 0, 0);
  roughCtx.putImageData(rImg, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.flipY = false;
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.flipY = false;
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.needsUpdate = true;

  return { map, bumpMap, roughnessMap };
}

function createCottonCuffTextures(): WoolClothTextures {
  if (typeof document === 'undefined') return EMPTY_WOOL_TEXTURES;
  const size = 128;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');
  if (!bumpCtx || !roughCtx) return EMPTY_WOOL_TEXTURES;

  const bImg = bumpCtx.createImageData(size, size);
  const rImg = roughCtx.createImageData(size, size);
  const bBuf = bImg.data;
  const rBuf = rImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    const nearEdge = Math.exp(-Math.pow((v - 0.14) / 0.016, 2));
    for (let x = 0; x < size; x++) {
      const warp = Math.sin((x / 2.0) * Math.PI * 2) * 0.45;
      const weft = Math.sin((y / 2.0) * Math.PI * 2) * 0.45;
      const basket = Math.sin(((x + y) / 4.0) * Math.PI * 2) * 0.25;
      const grain = (valueNoise2D(x * 0.35 + 1.9, y * 0.35 + 4.2) - 0.5) * 0.35;
      const stitchDash = Math.max(0, Math.sin((x / 6.0) * Math.PI * 2));
      const stitch = nearEdge * (stitchDash * 0.9 - 0.35);

      const bVal = THREE.MathUtils.clamp(Math.round(128 + (warp + weft + basket) * 20 + grain * 18 + stitch * 44), 0, 255);
      const rVal = THREE.MathUtils.clamp(Math.round(208 - (warp + weft) * 8 - grain * 12 - stitch * 16), 178, 232);

      const o = (y * size + x) * 4;
      bBuf[o] = bVal;
      bBuf[o + 1] = bVal;
      bBuf[o + 2] = bVal;
      bBuf[o + 3] = 255;

      rBuf[o] = rVal;
      rBuf[o + 1] = rVal;
      rBuf[o + 2] = rVal;
      rBuf[o + 3] = 255;
    }
  }
  bumpCtx.putImageData(bImg, 0, 0);
  roughCtx.putImageData(rImg, 0, 0);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.flipY = false;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.repeat.set(4, 1);
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.flipY = false;
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.repeat.set(4, 1);
  roughnessMap.needsUpdate = true;

  return { bumpMap, roughnessMap };
}

function createChalkLabelTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ece6d8';
  ctx.fillRect(0, 0, size, size);

  const img = ctx.getImageData(0, 0, size, size);
  const buf = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const grain = (valueNoise2D(x * 0.42 + 1.3, y * 0.42 + 2.7) - 0.5) * 14;
      const o = (y * size + x) * 4;
      buf[o] = THREE.MathUtils.clamp(Math.round(buf[o] + grain), 0, 255);
      buf[o + 1] = THREE.MathUtils.clamp(Math.round(buf[o + 1] + grain * 0.95), 0, 255);
      buf[o + 2] = THREE.MathUtils.clamp(Math.round(buf[o + 2] + grain * 0.9), 0, 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  ctx.fillStyle = '#1b2b3a';
  ctx.fillRect(0, 8, size, 10);
  ctx.fillRect(0, size - 18, size, 10);

  ctx.strokeStyle = '#b4924b';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 24, size - 20, size - 48);

  ctx.fillStyle = '#1b2b3a';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, 36);
  ctx.lineTo(size * 0.68, size * 0.5);
  ctx.lineTo(size * 0.5, size - 36);
  ctx.lineTo(size * 0.32, size * 0.5);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ece6d8';
  ctx.beginPath();
  ctx.arc(size * 0.5, size * 0.5, 11, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#b4924b';
  ctx.beginPath();
  ctx.arc(size * 0.5, size * 0.5, 5, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const HAND_SKIN_NORMAL_SCALE = 0.26;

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

function applyDualQuaternionSkinning<T extends THREE.Material>(mat: T, warmSkinSheen = false): T {
  mat.customProgramCacheKey = () => (warmSkinSheen ? 'dqs-skinning-v1-sheen' : 'dqs-skinning-v1');
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <skinning_pars_vertex>', `#include <skinning_pars_vertex>\n${DQS_PARS_GLSL}`)
      .replace('#include <skinbase_vertex>', DQS_BASE_GLSL)
      .replace('#include <skinnormal_vertex>', DQS_NORMAL_GLSL)
      .replace('#include <skinning_vertex>', DQS_VERTEX_GLSL);
    if (warmSkinSheen) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        {
          float skinNdotV = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
          float skinRim = pow(1.0 - skinNdotV, 2.6);
          vec3 skinLit = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
          reflectedLight.directDiffuse += skinLit * vec3(1.0, 0.75, 0.64) * (skinRim * 0.34);
        }`,
      );
    }
  };
  return mat;
}

function createHandMaterials(
  tier: MaterialTier,
  skinTex: HandSkinTextures,
  restWoodTex: THREE.Texture | null,
  woolTex: WoolClothTextures,
  sleeveFadeAlphaMap: THREE.Texture | null,
  nailTex: NailTextures,
  cuffTex: WoolClothTextures,
  chalkLabelTex: THREE.Texture | null,
  chalkColorHex: number,
): HandMaterials {
  const chalkWellColor = new THREE.Color(chalkColorHex).multiplyScalar(0.70);
  const chalkPaperColor = chalkLabelTex ? 0xffffff : 0xe8e2d4;
  const cigEmberOuter = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.85, 0.42, 0.08),
  });
  const cigEmberCore = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.25, 0.72, 0.16),
  });

  const handSkinColor = skinTex.map ? 0xffffff : 0xd5a082;
  const wristSkinColor = 0xcfa083;
  const nailColor = nailTex.map ? 0xffffff : 0xe8c9b8;
  const woodColor = restWoodTex ? 0xffffff : 0xc89a64;

  if (tier === 'fast') {
    return {
      handSkin: applyDualQuaternionSkinning(new THREE.MeshLambertMaterial({ color: handSkinColor, map: skinTex.map })),
      wristSkin: new THREE.MeshLambertMaterial({ color: wristSkinColor }),
      nail: new THREE.MeshPhongMaterial({ color: nailColor, map: nailTex.map, specular: 0x6a5a52, shininess: 68 }),
      sleeve: new THREE.MeshLambertMaterial({ color: 0x1d2026 }),
      sleeveInnerBack: new THREE.MeshLambertMaterial({ color: 0x0f1116, side: THREE.BackSide }),
      sleeveFade: new THREE.MeshLambertMaterial({
        color: 0x1d2026,
        alphaMap: sleeveFadeAlphaMap,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
      sleeveFadeBack: new THREE.MeshLambertMaterial({
        color: 0x101218,
        alphaMap: sleeveFadeAlphaMap,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
      }),
      sleeveInner: new THREE.MeshLambertMaterial({ color: 0x0b0c0e, side: THREE.DoubleSide }),
      cuff: new THREE.MeshLambertMaterial({ color: 0xf0eadc }),
      gold: new THREE.MeshPhongMaterial({ color: 0xdab258, specular: 0xfff3cc, shininess: 118 }),
      gloveLycra: applyDualQuaternionSkinning(new THREE.MeshLambertMaterial({ color: 0x1b1e24 })),
      gloveTrim: new THREE.MeshPhongMaterial({ color: 0x15864c, specular: 0x264836, shininess: 32 }),
      leather: new THREE.MeshPhongMaterial({ color: 0x331d11, specular: 0x2a1c14, shininess: 24 }),
      watchDial: new THREE.MeshLambertMaterial({ color: 0xf4ede0 }),
      watchHand: new THREE.MeshPhongMaterial({ color: 0x1b1e26, specular: 0x606878, shininess: 65 }),
      watchCrystal: new THREE.MeshPhongMaterial({
        color: 0xffffff,
        specular: 0xffffff,
        shininess: 140,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      }),
      emerald: new THREE.MeshPhongMaterial({ color: 0x0f8a48, specular: 0xb8ffd4, shininess: 130 }),
      rosewood: new THREE.MeshPhongMaterial({ color: 0x3f1b0f, specular: 0x7a4832, shininess: 68 }),
      crimsonBead: new THREE.MeshPhongMaterial({ color: 0x941b23, specular: 0xe08080, shininess: 85 }),
      beadCord: new THREE.MeshLambertMaterial({ color: 0x1a120e }),
      jade: new THREE.MeshPhongMaterial({ color: 0x1c9b5e, specular: 0xb6f8d4, shininess: 125 }),
      cigFilter: new THREE.MeshLambertMaterial({ color: 0xc98a4b }),
      cigBand: new THREE.MeshLambertMaterial({ color: 0xc9a24b }),
      cigPaper: new THREE.MeshLambertMaterial({ color: 0xf0ebe2 }),
      cigChar: new THREE.MeshLambertMaterial({ color: 0x242120 }),
      cigAsh: new THREE.MeshLambertMaterial({ color: 0x5c5a57 }),
      cigEmberOuter,
      cigEmberCore,
      restBrass: new THREE.MeshPhongMaterial({ color: 0xd5ae54, specular: 0xfff3cc, shininess: 124 }),
      restFoot: new THREE.MeshLambertMaterial({ color: 0x151619 }),
      restWood: new THREE.MeshPhongMaterial({ color: woodColor, map: restWoodTex, specular: 0x564230, shininess: 58 }),
      restButt: new THREE.MeshPhongMaterial({ color: 0x161210, specular: 0x382e28, shininess: 32 }),
      chalkBody: new THREE.MeshLambertMaterial({ color: chalkColorHex }),
      chalkWell: new THREE.MeshLambertMaterial({ color: chalkWellColor }),
      chalkPaper: new THREE.MeshLambertMaterial({ color: chalkPaperColor, map: chalkLabelTex }),
    };
  }

  if (tier === 'standard') {
    return {
      handSkin: applyDualQuaternionSkinning(new THREE.MeshStandardMaterial({
        color: handSkinColor,
        map: skinTex.map,
        normalMap: skinTex.normalMap,
        normalScale: new THREE.Vector2(HAND_SKIN_NORMAL_SCALE, HAND_SKIN_NORMAL_SCALE),
        roughnessMap: skinTex.roughnessMap,
        roughness: skinTex.roughnessMap ? 0.94 : 0.64,
        metalness: 0,
      }), true),
      wristSkin: new THREE.MeshStandardMaterial({
        color: wristSkinColor,
        roughness: 0.72,
        metalness: 0,
      }),
      nail: new THREE.MeshStandardMaterial({
        color: nailColor,
        map: nailTex.map,
        bumpMap: nailTex.bumpMap,
        bumpScale: 0.00035,
        roughnessMap: nailTex.roughnessMap,
        roughness: nailTex.roughnessMap ? 0.92 : 0.22,
        metalness: 0,
        envMapIntensity: 0.55,
      }),
      sleeve: new THREE.MeshLambertMaterial({
        color: 0x20232b,
        bumpMap: woolTex.bumpMap,
        bumpScale: 0.0014,
      }),
      sleeveInnerBack: new THREE.MeshLambertMaterial({
        color: 0x0f1116,
        side: THREE.BackSide,
      }),
      sleeveFade: new THREE.MeshLambertMaterial({
        color: 0x20232b,
        bumpMap: woolTex.bumpMap,
        bumpScale: 0.0014,
        alphaMap: sleeveFadeAlphaMap,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
      sleeveFadeBack: new THREE.MeshLambertMaterial({
        color: 0x101218,
        alphaMap: sleeveFadeAlphaMap,
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
      }),
      sleeveInner: new THREE.MeshLambertMaterial({
        color: 0x0b0c0e,
        side: THREE.DoubleSide,
      }),
      cuff: new THREE.MeshLambertMaterial({
        color: 0xf0eadc,
        bumpMap: cuffTex.bumpMap,
        bumpScale: 0.00065,
      }),
      gold: new THREE.MeshStandardMaterial({
        color: 0xdab258,
        metalness: 0.93,
        roughness: 0.22,
        envMapIntensity: 0.72,
      }),
      gloveLycra: applyDualQuaternionSkinning(new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.85, metalness: 0.04 })),
      gloveTrim: new THREE.MeshStandardMaterial({ color: 0x15864c, roughness: 0.58, metalness: 0.06 }),
      leather: new THREE.MeshStandardMaterial({ color: 0x331d11, roughness: 0.60, metalness: 0 }),
      watchDial: new THREE.MeshStandardMaterial({ color: 0xf4ede0, roughness: 0.48, metalness: 0 }),
      watchHand: new THREE.MeshStandardMaterial({ color: 0x1b1e26, metalness: 0.65, roughness: 0.28 }),
      watchCrystal: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.08,
        metalness: 0.1,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        envMapIntensity: 0.9,
      }),
      emerald: new THREE.MeshStandardMaterial({
        color: 0x0f8a48,
        roughness: 0.14,
        metalness: 0.08,
        envMapIntensity: 0.78,
      }),
      rosewood: new THREE.MeshStandardMaterial({
        color: 0x3f1b0f,
        roughness: 0.28,
        metalness: 0.02,
        envMapIntensity: 0.42,
      }),
      crimsonBead: new THREE.MeshStandardMaterial({
        color: 0x941b23,
        roughness: 0.24,
        metalness: 0.04,
        envMapIntensity: 0.48,
      }),
      beadCord: new THREE.MeshStandardMaterial({ color: 0x1a120e, roughness: 0.9, metalness: 0 }),
      jade: new THREE.MeshStandardMaterial({
        color: 0x1c9b5e,
        roughness: 0.14,
        metalness: 0.02,
        envMapIntensity: 0.65,
      }),
      cigFilter: new THREE.MeshStandardMaterial({ color: 0xc98a4b, roughness: 0.88, metalness: 0 }),
      cigBand: new THREE.MeshStandardMaterial({ color: 0xc9a24b, roughness: 0.32, metalness: 0.76 }),
      cigPaper: new THREE.MeshStandardMaterial({ color: 0xf0ebe2, roughness: 0.94, metalness: 0 }),
      cigChar: new THREE.MeshStandardMaterial({ color: 0x242120, roughness: 0.96, metalness: 0 }),
      cigAsh: new THREE.MeshStandardMaterial({ color: 0x5c5a57, roughness: 0.96, metalness: 0 }),
      cigEmberOuter,
      cigEmberCore,
      restBrass: new THREE.MeshStandardMaterial({
        color: 0xd6b058,
        metalness: 0.94,
        roughness: 0.22,
        envMapIntensity: 0.82,
      }),
      restFoot: new THREE.MeshStandardMaterial({ color: 0x151619, roughness: 0.94, metalness: 0 }),
      restWood: new THREE.MeshStandardMaterial({
        color: woodColor,
        map: restWoodTex,
        roughness: 0.32,
        metalness: 0.02,
        envMapIntensity: 0.56,
      }),
      restButt: new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.72, metalness: 0.04 }),
      chalkBody: new THREE.MeshLambertMaterial({ color: chalkColorHex }),
      chalkWell: new THREE.MeshLambertMaterial({ color: chalkWellColor }),
      chalkPaper: new THREE.MeshLambertMaterial({
        color: chalkPaperColor,
        map: chalkLabelTex,
      }),
    };
  }

  return {
    handSkin: applyDualQuaternionSkinning(new THREE.MeshPhysicalMaterial({
      color: handSkinColor,
      map: skinTex.map,
      normalMap: skinTex.normalMap,
      normalScale: new THREE.Vector2(HAND_SKIN_NORMAL_SCALE, HAND_SKIN_NORMAL_SCALE),
      roughnessMap: skinTex.roughnessMap,
      roughness: skinTex.roughnessMap ? 0.92 : 0.64,
      metalness: 0,
      clearcoat: 0.08,
      clearcoatRoughness: 0.44,
      sheen: 0.34,
      sheenRoughness: 0.72,
      sheenColor: new THREE.Color(0xffbfa3),
    })),
    wristSkin: new THREE.MeshPhysicalMaterial({
      color: wristSkinColor,
      roughness: 0.72,
      metalness: 0,
      sheen: 0.24,
      sheenRoughness: 0.82,
      sheenColor: new THREE.Color(0xffbfa3),
    }),
    nail: new THREE.MeshPhysicalMaterial({
      color: nailColor,
      map: nailTex.map,
      bumpMap: nailTex.bumpMap,
      bumpScale: 0.00038,
      roughnessMap: nailTex.roughnessMap,
      roughness: nailTex.roughnessMap ? 0.92 : 0.24,
      metalness: 0,
      clearcoat: 0.72,
      clearcoatRoughness: 0.16,
    }),
    sleeve: new THREE.MeshPhysicalMaterial({
      color: 0x1e2128,
      bumpMap: woolTex.bumpMap,
      bumpScale: 0.0014,
      roughnessMap: woolTex.roughnessMap,
      roughness: woolTex.roughnessMap ? 1.0 : 0.88,
      metalness: 0,
      sheen: 0.32,
      sheenRoughness: 0.78,
      sheenColor: new THREE.Color(0x464e5c),
    }),
    sleeveInnerBack: new THREE.MeshStandardMaterial({
      color: 0x0f1116,
      roughness: 0.96,
      metalness: 0,
      side: THREE.BackSide,
    }),
    sleeveFade: new THREE.MeshPhysicalMaterial({
      color: 0x1e2128,
      bumpMap: woolTex.bumpMap,
      bumpScale: 0.0014,
      roughnessMap: woolTex.roughnessMap,
      roughness: woolTex.roughnessMap ? 1.0 : 0.88,
      metalness: 0,
      sheen: 0.32,
      sheenRoughness: 0.78,
      sheenColor: new THREE.Color(0x464e5c),
      alphaMap: sleeveFadeAlphaMap,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    }),
    sleeveFadeBack: new THREE.MeshStandardMaterial({
      color: 0x101218,
      roughness: 0.96,
      metalness: 0,
      alphaMap: sleeveFadeAlphaMap,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
    }),
    sleeveInner: new THREE.MeshStandardMaterial({
      color: 0x0b0c0e,
      roughness: 0.96,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
    cuff: new THREE.MeshPhysicalMaterial({
      color: 0xf0eadc,
      bumpMap: cuffTex.bumpMap,
      bumpScale: 0.0007,
      roughnessMap: cuffTex.roughnessMap,
      roughness: cuffTex.roughnessMap ? 1.0 : 0.82,
      metalness: 0,
      sheen: 0.16,
      sheenRoughness: 0.78,
      sheenColor: new THREE.Color(0xfffaf0),
    }),
    gold: new THREE.MeshPhysicalMaterial({
      color: 0xdab258,
      metalness: 0.94,
      roughness: 0.20,
      clearcoat: 0.25,
      clearcoatRoughness: 0.16,
      envMapIntensity: 0.76,
    }),
    gloveLycra: applyDualQuaternionSkinning(new THREE.MeshPhysicalMaterial({
      color: 0x1b1e24,
      roughness: 0.84,
      metalness: 0.04,
      sheen: 0.22,
      sheenRoughness: 0.74,
      sheenColor: new THREE.Color(0x3a404a),
    })),
    gloveTrim: new THREE.MeshStandardMaterial({ color: 0x15864c, roughness: 0.56, metalness: 0.06 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x331d11, roughness: 0.58, metalness: 0 }),
    watchDial: new THREE.MeshStandardMaterial({ color: 0xf4ede0, roughness: 0.46, metalness: 0 }),
    watchHand: new THREE.MeshStandardMaterial({ color: 0x1b1e26, metalness: 0.68, roughness: 0.26 }),
    watchCrystal: new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.06,
      metalness: 0.05,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      envMapIntensity: 0.92,
    }),
    emerald: new THREE.MeshPhysicalMaterial({
      color: 0x0f8a48,
      roughness: 0.12,
      metalness: 0.08,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      envMapIntensity: 0.8,
    }),
    rosewood: new THREE.MeshPhysicalMaterial({
      color: 0x3f1b0f,
      roughness: 0.26,
      metalness: 0.02,
      clearcoat: 0.55,
      clearcoatRoughness: 0.18,
      envMapIntensity: 0.45,
    }),
    crimsonBead: new THREE.MeshPhysicalMaterial({
      color: 0x941b23,
      roughness: 0.24,
      metalness: 0.04,
      clearcoat: 0.6,
      clearcoatRoughness: 0.16,
      envMapIntensity: 0.5,
    }),
    beadCord: new THREE.MeshStandardMaterial({ color: 0x1a120e, roughness: 0.9, metalness: 0 }),
    jade: new THREE.MeshPhysicalMaterial({
      color: 0x1c9b5e,
      roughness: 0.14,
      metalness: 0.02,
      clearcoat: 0.85,
      clearcoatRoughness: 0.1,
      envMapIntensity: 0.65,
    }),
    cigFilter: new THREE.MeshStandardMaterial({ color: 0xc98a4b, roughness: 0.88, metalness: 0 }),
    cigBand: new THREE.MeshStandardMaterial({ color: 0xc9a24b, roughness: 0.32, metalness: 0.76 }),
    cigPaper: new THREE.MeshStandardMaterial({ color: 0xf0ebe2, roughness: 0.94, metalness: 0 }),
    cigChar: new THREE.MeshStandardMaterial({ color: 0x242120, roughness: 0.96, metalness: 0 }),
    cigAsh: new THREE.MeshStandardMaterial({ color: 0x5c5a57, roughness: 0.96, metalness: 0 }),
    cigEmberOuter,
    cigEmberCore,
    restBrass: new THREE.MeshPhysicalMaterial({
      color: 0xd8b25a,
      metalness: 0.95,
      roughness: 0.18,
      clearcoat: 0.35,
      clearcoatRoughness: 0.14,
      envMapIntensity: 0.88,
    }),
    restFoot: new THREE.MeshStandardMaterial({ color: 0x151619, roughness: 0.94, metalness: 0 }),
    restWood: new THREE.MeshPhysicalMaterial({
      color: woodColor,
      map: restWoodTex,
      roughness: 0.30,
      metalness: 0.02,
      clearcoat: 0.72,
      clearcoatRoughness: 0.18,
      envMapIntensity: 0.62,
    }),
    restButt: new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.72, metalness: 0.04 }),
    chalkBody: new THREE.MeshStandardMaterial({ color: chalkColorHex, roughness: 0.96, metalness: 0 }),
    chalkWell: new THREE.MeshStandardMaterial({ color: chalkWellColor, roughness: 0.98, metalness: 0 }),
    chalkPaper: new THREE.MeshStandardMaterial({
      color: chalkPaperColor,
      map: chalkLabelTex,
      roughness: 0.86,
      metalness: 0,
    }),
  };
}

function disposeHandMaterials(mats: HandMaterials): void {
  for (const mat of Object.values(mats) as THREE.Material[]) {
    mat.dispose();
  }
}

function createCurvedNailGeometry(): THREE.BufferGeometry {
  const segU = 10;
  const segV = 7;
  const cols = segU + 1;
  const rows = segV + 1;
  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const widthProfile = Math.sin(Math.pow(v, 0.72) * Math.PI * 0.86 + 0.18);
    const zPos = (v - 0.5) * 2.0;
    const longArch = Math.sin(v * Math.PI) * 0.24 - Math.pow(v, 2.2) * 0.14;

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const s = (u - 0.5) * 2.0;
      const xPos = s * widthProfile;
      const transArch = (1 - s * s) * 0.58;
      const yPos = transArch + longArch;

      const idx = iv * cols + iu;
      positions[idx * 3] = xPos;
      positions[idx * 3 + 1] = yPos;
      positions[idx * 3 + 2] = zPos;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * cols + iu;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildStaticTubeGeometry(
  centers: readonly THREE.Vector3[],
  radiiY: readonly number[],
  radiiZ: readonly number[],
  radialSegs: number,
  closeStart: boolean,
  closeEnd: boolean,
): THREE.BufferGeometry {
  const nRings = centers.length;
  const cols = radialSegs + 1;
  const basePoleIdx = nRings * cols;
  const endPoleIdx = basePoleIdx + (closeStart ? 1 : 0);
  const totalVerts = nRings * cols + (closeStart ? 1 : 0) + (closeEnd ? 1 : 0);

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices: number[] = [];

  const tangents = centers.map((_, i) => {
    const t = new THREE.Vector3();
    if (i === 0) t.subVectors(centers[1], centers[0]);
    else if (i === nRings - 1) t.subVectors(centers[i], centers[i - 1]);
    else t.subVectors(centers[i + 1], centers[i - 1]);
    return t.lengthSq() < 1e-10 ? new THREE.Vector3(-1, 0, 0) : t.normalize();
  });

  const norm = new THREE.Vector3(0, 1, 0);
  norm.addScaledVector(tangents[0], -norm.dot(tangents[0]));
  if (norm.lengthSq() < 1e-6) norm.set(0, 0, 1);
  else norm.normalize();
  const binorm = new THREE.Vector3().crossVectors(tangents[0], norm).normalize();
  const axis = new THREE.Vector3();

  for (let i = 0; i < nRings; i++) {
    if (i > 0) {
      axis.crossVectors(tangents[i - 1], tangents[i]);
      const sinA = axis.length();
      if (sinA > 1e-6) {
        const cosA = THREE.MathUtils.clamp(tangents[i - 1].dot(tangents[i]), -1, 1);
        axis.divideScalar(sinA);
        norm.applyAxisAngle(axis, Math.atan2(sinA, cosA));
      }
      norm.addScaledVector(tangents[i], -norm.dot(tangents[i])).normalize();
      binorm.crossVectors(tangents[i], norm).normalize();
    }

    const vCoord = i / Math.max(1, nRings - 1);
    const c = centers[i];
    const ry = radiiY[i];
    const rz = radiiZ[i];

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const vIdx = i * cols + j;
      positions[vIdx * 3] = c.x + binorm.x * (ct * rz) + norm.x * (st * ry);
      positions[vIdx * 3 + 1] = c.y + binorm.y * (ct * rz) + norm.y * (st * ry);
      positions[vIdx * 3 + 2] = c.z + binorm.z * (ct * rz) + norm.z * (st * ry);
      uvs[vIdx * 2] = u;
      uvs[vIdx * 2 + 1] = vCoord;
    }
  }

  for (let i = 0; i < nRings - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  if (closeStart) {
    const c0 = centers[0];
    positions[basePoleIdx * 3] = c0.x;
    positions[basePoleIdx * 3 + 1] = c0.y;
    positions[basePoleIdx * 3 + 2] = c0.z;
    uvs[basePoleIdx * 2] = 0.5;
    uvs[basePoleIdx * 2 + 1] = 0;
    for (let j = 0; j < radialSegs; j++) {
      indices.push(basePoleIdx, j, j + 1);
    }
  }

  if (closeEnd) {
    const last = centers[nRings - 1];
    positions[endPoleIdx * 3] = last.x;
    positions[endPoleIdx * 3 + 1] = last.y;
    positions[endPoleIdx * 3 + 2] = last.z;
    uvs[endPoleIdx * 2] = 0.5;
    uvs[endPoleIdx * 2 + 1] = 1;
    const base = (nRings - 1) * cols;
    for (let j = 0; j < radialSegs; j++) {
      indices.push(endPoleIdx, base + j + 1, base + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

class DynamicBentArm {
  readonly wristGeometry: THREE.BufferGeometry;
  readonly forearmElbowGeometry: THREE.BufferGeometry;
  readonly upperArmFadeGeometry: THREE.BufferGeometry;

  private readonly wristPosAttr: THREE.BufferAttribute;
  private readonly wristPositions: Float32Array;
  private readonly wristCos = new Float32Array(WRIST_LOFT_RADIAL + 1);
  private readonly wristSin = new Float32Array(WRIST_LOFT_RADIAL + 1);

  private readonly forearmPosAttr: THREE.BufferAttribute;
  private readonly forearmPositions: Float32Array;
  private readonly fadePosAttr: THREE.BufferAttribute;
  private readonly fadePositions: Float32Array;
  private readonly sleeveCos = new Float32Array(SLEEVE_RADIAL + 1);
  private readonly sleeveSin = new Float32Array(SLEEVE_RADIAL + 1);

  private readonly spinePts: readonly THREE.Vector3[];
  private readonly spineTangents: readonly THREE.Vector3[];
  private readonly spineRy = new Float32Array(SLEEVE_TOTAL_SPINE_RINGS);
  private readonly spineRz = new Float32Array(SLEEVE_TOTAL_SPINE_RINGS);
  private readonly spineBendFactor = new Float32Array(SLEEVE_TOTAL_SPINE_RINGS);
  private readonly spineBendSigned = new Float32Array(SLEEVE_TOTAL_SPINE_RINGS);

  private readonly tmpNorm = new THREE.Vector3();
  private readonly tmpBinorm = new THREE.Vector3();
  private readonly tmpAxis = new THREE.Vector3();
  private readonly tmpCuffStart = new THREE.Vector3();
  private readonly tmpElbowPre = new THREE.Vector3();
  private readonly tmpElbowPost = new THREE.Vector3();
  private readonly tmpUpperEnd = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpRadial = new THREE.Vector3();
  private readonly tmpCenter = new THREE.Vector3();

  constructor() {
    for (let j = 0; j <= WRIST_LOFT_RADIAL; j++) {
      const theta = (j / WRIST_LOFT_RADIAL) * Math.PI * 2;
      this.wristCos[j] = Math.cos(theta);
      this.wristSin[j] = Math.sin(theta);
    }
    for (let j = 0; j <= SLEEVE_RADIAL; j++) {
      const theta = (j / SLEEVE_RADIAL) * Math.PI * 2;
      this.sleeveCos[j] = Math.cos(theta);
      this.sleeveSin[j] = Math.sin(theta);
    }

    const wristBuilt = this.initTubeBuffer(WRIST_LOFT_RINGS, WRIST_LOFT_RADIAL, true, true);
    this.wristGeometry = wristBuilt.geometry;
    this.wristPosAttr = wristBuilt.posAttr;
    this.wristPositions = wristBuilt.positions;

    const forearmBuilt = this.initTubeBuffer(SLEEVE_OPAQUE_RINGS, SLEEVE_RADIAL, false, false);
    this.forearmElbowGeometry = forearmBuilt.geometry;
    this.forearmPosAttr = forearmBuilt.posAttr;
    this.forearmPositions = forearmBuilt.positions;

    const fadeBuilt = this.initTubeBuffer(SLEEVE_FADE_RINGS, SLEEVE_RADIAL, false, false);
    this.upperArmFadeGeometry = fadeBuilt.geometry;
    this.fadePosAttr = fadeBuilt.posAttr;
    this.fadePositions = fadeBuilt.positions;

    this.spinePts = Array.from({ length: SLEEVE_TOTAL_SPINE_RINGS }, () => new THREE.Vector3());
    this.spineTangents = Array.from({ length: SLEEVE_TOTAL_SPINE_RINGS }, () => new THREE.Vector3());
  }

  update(arm: ArmChainPose, wristFrame: TransformFrame): void {
    this.updateBareWristStub(arm, wristFrame);
    this.updateBentSleeve(arm, wristFrame);
  }

  private initTubeBuffer(
    nRings: number,
    radialSegs: number,
    closeStart: boolean,
    closeEnd: boolean,
  ): { geometry: THREE.BufferGeometry; posAttr: THREE.BufferAttribute; positions: Float32Array } {
    const cols = radialSegs + 1;
    const basePole = nRings * cols;
    const endPole = basePole + (closeStart ? 1 : 0);
    const totalVerts = nRings * cols + (closeStart ? 1 : 0) + (closeEnd ? 1 : 0);
    const positions = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const indices: number[] = [];

    for (let i = 0; i < nRings; i++) {
      const v = i / Math.max(1, nRings - 1);
      for (let j = 0; j <= radialSegs; j++) {
        const idx = i * cols + j;
        uvs[idx * 2] = j / radialSegs;
        uvs[idx * 2 + 1] = v;
      }
    }

    for (let i = 0; i < nRings - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = i * cols + j;
        const b = (i + 1) * cols + j;
        const c = b + 1;
        const d = a + 1;
        indices.push(a, b, d, b, c, d);
      }
    }

    if (closeStart) {
      uvs[basePole * 2] = 0.5;
      uvs[basePole * 2 + 1] = 0;
      for (let j = 0; j < radialSegs; j++) {
        indices.push(basePole, j, j + 1);
      }
    }

    if (closeEnd) {
      uvs[endPole * 2] = 0.5;
      uvs[endPole * 2 + 1] = 1;
      const lastBase = (nRings - 1) * cols;
      for (let j = 0; j < radialSegs; j++) {
        indices.push(endPole, lastBase + j + 1, lastBase + j);
      }
    }

    const geometry = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', posAttr);
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    return { geometry, posAttr, positions };
  }

  private updateBareWristStub(arm: ArmChainPose, wristFrame: TransformFrame): void {
    const tangent = arm.forearmDir;
    this.tmpNorm.set(0, 1, 0).applyQuaternion(wristFrame.quaternion);
    this.tmpNorm.addScaledVector(tangent, -this.tmpNorm.dot(tangent));
    if (this.tmpNorm.lengthSq() < 1e-6) this.tmpNorm.set(0, 1, 0);
    else this.tmpNorm.normalize();
    this.tmpBinorm.crossVectors(tangent, this.tmpNorm).normalize();

    const cols = WRIST_LOFT_RADIAL + 1;
    const pos = this.wristPositions;

    for (let i = 0; i < WRIST_LOFT_RINGS; i++) {
      const u = i / (WRIST_LOFT_RINGS - 1);
      const along = THREE.MathUtils.lerp(0.002, 0.038, u);
      this.tmpCenter.copy(arm.wrist).addScaledVector(tangent, along);

      const ry = THREE.MathUtils.lerp(0.0135, 0.0158, u);
      const rz = THREE.MathUtils.lerp(0.0215, 0.0242, u);

      for (let j = 0; j <= WRIST_LOFT_RADIAL; j++) {
        const ct = this.wristCos[j];
        const st = this.wristSin[j];
        const idx = (i * cols + j) * 3;
        pos[idx] = this.tmpCenter.x + this.tmpBinorm.x * (ct * rz) + this.tmpNorm.x * (st * ry);
        pos[idx + 1] = this.tmpCenter.y + this.tmpBinorm.y * (ct * rz) + this.tmpNorm.y * (st * ry);
        pos[idx + 2] = this.tmpCenter.z + this.tmpBinorm.z * (ct * rz) + this.tmpNorm.z * (st * ry);
      }
    }

    const basePole = WRIST_LOFT_RINGS * cols;
    const endPole = basePole + 1;
    this.tmpCenter.copy(arm.wrist).addScaledVector(tangent, 0.002);
    pos[basePole * 3] = this.tmpCenter.x;
    pos[basePole * 3 + 1] = this.tmpCenter.y;
    pos[basePole * 3 + 2] = this.tmpCenter.z;

    this.tmpCenter.copy(arm.wrist).addScaledVector(tangent, 0.038);
    pos[endPole * 3] = this.tmpCenter.x;
    pos[endPole * 3 + 1] = this.tmpCenter.y;
    pos[endPole * 3 + 2] = this.tmpCenter.z;

    this.wristPosAttr.needsUpdate = true;
    this.wristGeometry.computeVertexNormals();
  }

  private updateBentSleeve(arm: ArmChainPose, wristFrame: TransformFrame): void {
    this.tmpCuffStart.copy(arm.wrist).addScaledVector(arm.forearmDir, 0.030);
    this.tmpElbowPre.copy(arm.elbow).addScaledVector(arm.forearmDir, -0.048);
    this.tmpElbowPost.copy(arm.elbow).addScaledVector(arm.upperArmDir, 0.055);
    this.tmpUpperEnd.copy(this.tmpElbowPost).addScaledVector(arm.upperArmDir, 0.27);

    const bendIntensity = THREE.MathUtils.clamp((Math.PI - arm.elbowAngleRad) / 1.4, 0, 1);
    const seamSpineIdx = SLEEVE_OPAQUE_RINGS - 1;

    let ringIdx = 0;

    for (let i = 0; i < SLEEVE_FOREARM_SEGS; i++) {
      const t = i / SLEEVE_FOREARM_SEGS;
      this.spinePts[ringIdx].lerpVectors(this.tmpCuffStart, this.tmpElbowPre, t);
      this.spineRy[ringIdx] = THREE.MathUtils.lerp(0.0244, 0.0300, Math.pow(t, 0.85));
      this.spineRz[ringIdx] = THREE.MathUtils.lerp(0.0318, 0.0338, Math.pow(t, 0.85));
      this.spineBendFactor[ringIdx] = 0;
      this.spineBendSigned[ringIdx] = 0;
      ringIdx++;
    }

    for (let i = 0; i <= SLEEVE_ELBOW_SEGS; i++) {
      const u = i / SLEEVE_ELBOW_SEGS;
      const omt = 1 - u;
      this.spinePts[ringIdx].set(
        omt * omt * this.tmpElbowPre.x + 2 * omt * u * arm.elbow.x + u * u * this.tmpElbowPost.x,
        omt * omt * this.tmpElbowPre.y + 2 * omt * u * arm.elbow.y + u * u * this.tmpElbowPost.y,
        omt * omt * this.tmpElbowPre.z + 2 * omt * u * arm.elbow.z + u * u * this.tmpElbowPost.z,
      );
      const elbowEnv = Math.sin(u * Math.PI);
      this.spineRy[ringIdx] = THREE.MathUtils.lerp(0.0300, 0.0338, u) + 0.0016 * elbowEnv;
      this.spineRz[ringIdx] = THREE.MathUtils.lerp(0.0338, 0.0354, u) + 0.0012 * elbowEnv;
      this.spineBendFactor[ringIdx] = elbowEnv * bendIntensity;
      this.spineBendSigned[ringIdx] = (u - 0.5) * 2;
      ringIdx++;
    }

    for (let i = 1; i <= SLEEVE_UPPER_FADE_SEGS; i++) {
      const t = i / SLEEVE_UPPER_FADE_SEGS;
      this.spinePts[ringIdx].lerpVectors(this.tmpElbowPost, this.tmpUpperEnd, t);
      const bicepArch = Math.sin(t * Math.PI) * 0.0020;
      this.spineRy[ringIdx] = THREE.MathUtils.lerp(0.0338, 0.0290, Math.pow(t, 1.25)) + bicepArch;
      this.spineRz[ringIdx] = THREE.MathUtils.lerp(0.0354, 0.0304, Math.pow(t, 1.25)) + bicepArch;
      this.spineBendFactor[ringIdx] = 0;
      this.spineBendSigned[ringIdx] = 0;
      ringIdx++;
    }

    for (let i = 0; i < SLEEVE_TOTAL_SPINE_RINGS; i++) {
      const tang = this.spineTangents[i];
      if (i === 0) tang.subVectors(this.spinePts[1], this.spinePts[0]);
      else if (i === SLEEVE_TOTAL_SPINE_RINGS - 1) tang.subVectors(this.spinePts[i], this.spinePts[i - 1]);
      else tang.subVectors(this.spinePts[i + 1], this.spinePts[i - 1]);
      if (tang.lengthSq() < 1e-10) tang.copy(arm.forearmDir);
      else tang.normalize();
    }

    this.tmpNorm.set(0, 1, 0).applyQuaternion(wristFrame.quaternion);
    this.tmpNorm.addScaledVector(this.spineTangents[0], -this.tmpNorm.dot(this.spineTangents[0]));
    if (this.tmpNorm.lengthSq() < 1e-6) this.tmpNorm.set(0, 1, 0);
    else this.tmpNorm.normalize();
    this.tmpBinorm.crossVectors(this.spineTangents[0], this.tmpNorm).normalize();

    const cols = SLEEVE_RADIAL + 1;
    const fPos = this.forearmPositions;
    const uPos = this.fadePositions;

    for (let i = 0; i < SLEEVE_TOTAL_SPINE_RINGS; i++) {
      if (i > 0) {
        this.tmpAxis.crossVectors(this.spineTangents[i - 1], this.spineTangents[i]);
        const sinA = this.tmpAxis.length();
        if (sinA > 1e-6) {
          const cosA = THREE.MathUtils.clamp(this.spineTangents[i - 1].dot(this.spineTangents[i]), -1, 1);
          this.tmpAxis.divideScalar(sinA);
          this.tmpNorm.applyAxisAngle(this.tmpAxis, Math.atan2(sinA, cosA));
        }
        this.tmpNorm.addScaledVector(this.spineTangents[i], -this.tmpNorm.dot(this.spineTangents[i])).normalize();
        this.tmpBinorm.crossVectors(this.spineTangents[i], this.tmpNorm).normalize();
      }

      const c = this.spinePts[i];
      const ry = this.spineRy[i];
      const rz = this.spineRz[i];
      const bendEnv = this.spineBendFactor[i];
      const bendS = this.spineBendSigned[i];

      const inOpaque = i <= seamSpineIdx;
      const inFade = i >= seamSpineIdx;
      const fadeRing = i - seamSpineIdx;

      for (let j = 0; j <= SLEEVE_RADIAL; j++) {
        const ct = this.sleeveCos[j];
        const st = this.sleeveSin[j];

        this.tmpDir.set(
          this.tmpBinorm.x * ct + this.tmpNorm.x * st,
          this.tmpBinorm.y * ct + this.tmpNorm.y * st,
          this.tmpBinorm.z * ct + this.tmpNorm.z * st,
        );

        let radialMod = 0;
        if (bendEnv > 1e-4) {
          const outDot = this.tmpDir.dot(arm.elbowOutward);
          if (outDot < 0) {
            const creaseWave = Math.cos(bendS * Math.PI * 2.5);
            radialMod = -outDot * bendEnv * (-0.0028 + 0.0017 * creaseWave);
          } else {
            radialMod = outDot * bendEnv * 0.0026;
          }
        }

        const rxEff = Math.max(0.002, rz + radialMod);
        const ryEff = Math.max(0.002, ry + radialMod);

        this.tmpRadial.set(
          this.tmpBinorm.x * (ct * rxEff) + this.tmpNorm.x * (st * ryEff),
          this.tmpBinorm.y * (ct * rxEff) + this.tmpNorm.y * (st * ryEff),
          this.tmpBinorm.z * (ct * rxEff) + this.tmpNorm.z * (st * ryEff),
        );

        const vx = c.x + this.tmpRadial.x;
        const vy = c.y + this.tmpRadial.y;
        const vz = c.z + this.tmpRadial.z;

        if (inOpaque) {
          const idx = (i * cols + j) * 3;
          fPos[idx] = vx;
          fPos[idx + 1] = vy;
          fPos[idx + 2] = vz;
        }
        if (inFade) {
          const idx = (fadeRing * cols + j) * 3;
          uPos[idx] = vx;
          uPos[idx + 1] = vy;
          uPos[idx + 2] = vz;
        }
      }
    }

    this.forearmPosAttr.needsUpdate = true;
    this.fadePosAttr.needsUpdate = true;
    this.forearmElbowGeometry.computeVertexNormals();
    this.upperArmFadeGeometry.computeVertexNormals();

    const fNorm = this.forearmElbowGeometry.getAttribute('normal');
    const uNorm = this.upperArmFadeGeometry.getAttribute('normal');
    if (fNorm && uNorm) {
      const lastOpaqueOffset = seamSpineIdx * cols;
      for (let j = 0; j <= SLEEVE_RADIAL; j++) {
        const fi = lastOpaqueOffset + j;
        const nx = fNorm.getX(fi) + uNorm.getX(j);
        const ny = fNorm.getY(fi) + uNorm.getY(j);
        const nz = fNorm.getZ(fi) + uNorm.getZ(j);
        const len = Math.hypot(nx, ny, nz) || 1;
        const inv = 1 / len;
        fNorm.setXYZ(fi, nx * inv, ny * inv, nz * inv);
        uNorm.setXYZ(j, nx * inv, ny * inv, nz * inv);
      }
      fNorm.needsUpdate = true;
      uNorm.needsUpdate = true;
    }
  }
}

function createCrossRestHeadGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.044, 0.0055);
  shape.lineTo(-0.031, 0.0055);
  shape.quadraticCurveTo(-0.015, 0.0145, 0, 0.0145);
  shape.quadraticCurveTo(0.015, 0.0145, 0.031, 0.0055);
  shape.lineTo(0.044, 0.0055);
  shape.quadraticCurveTo(0.047, 0.0072, 0.044, 0.0115);
  shape.quadraticCurveTo(0.030, 0.0175, 0.023, 0.0235);
  shape.quadraticCurveTo(0.020, 0.0265, 0.026, 0.0320);
  shape.quadraticCurveTo(0.038, 0.0420, 0.043, 0.0525);
  shape.quadraticCurveTo(0.042, 0.0575, 0.036, 0.0565);
  shape.quadraticCurveTo(0.024, 0.0460, 0.0125, 0.0325);
  shape.quadraticCurveTo(0.0095, 0.0305, 0, 0.0305);
  shape.quadraticCurveTo(-0.0095, 0.0305, -0.0125, 0.0325);
  shape.quadraticCurveTo(-0.024, 0.0460, -0.036, 0.0565);
  shape.quadraticCurveTo(-0.042, 0.0575, -0.043, 0.0525);
  shape.quadraticCurveTo(-0.038, 0.0420, -0.026, 0.0320);
  shape.quadraticCurveTo(-0.020, 0.0265, -0.023, 0.0235);
  shape.quadraticCurveTo(-0.030, 0.0175, -0.044, 0.0115);
  shape.quadraticCurveTo(-0.047, 0.0072, -0.044, 0.0055);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.0074,
    bevelEnabled: true,
    bevelThickness: 0.0016,
    bevelSize: 0.0014,
    bevelSegments: 3,
    curveSegments: 8,
  });
  geo.translate(0, 0, -0.0037);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createSpiderRestHeadGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.062, 0.0055);
  shape.lineTo(-0.051, 0.0055);
  shape.quadraticCurveTo(-0.048, 0.036, -0.032, 0.0445);
  shape.quadraticCurveTo(0, 0.0485, 0.032, 0.0445);
  shape.quadraticCurveTo(0.048, 0.036, 0.051, 0.0055);
  shape.lineTo(0.062, 0.0055);
  shape.quadraticCurveTo(0.063, 0.038, 0.055, 0.065);
  shape.quadraticCurveTo(0.053, 0.0715, 0.047, 0.0705);
  shape.quadraticCurveTo(0.041, 0.0585, 0.036, 0.0585);
  shape.quadraticCurveTo(0.030, 0.0585, 0.024, 0.0695);
  shape.quadraticCurveTo(0.020, 0.0710, 0.017, 0.0665);
  shape.quadraticCurveTo(0.0135, 0.0565, 0.0105, 0.0548);
  shape.quadraticCurveTo(0, 0.0532, -0.0105, 0.0548);
  shape.quadraticCurveTo(-0.0135, 0.0565, -0.017, 0.0665);
  shape.quadraticCurveTo(-0.020, 0.0710, -0.024, 0.0695);
  shape.quadraticCurveTo(-0.030, 0.0585, -0.036, 0.0585);
  shape.quadraticCurveTo(-0.041, 0.0585, -0.047, 0.0705);
  shape.quadraticCurveTo(-0.053, 0.0715, -0.055, 0.065);
  shape.quadraticCurveTo(-0.063, 0.038, -0.062, 0.0055);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.0076,
    bevelEnabled: true,
    bevelThickness: 0.0016,
    bevelSize: 0.0013,
    bevelSegments: 3,
    curveSegments: 8,
  });
  geo.translate(0, 0, -0.0038);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createBrassFerruleGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0001, 0.000),
    new THREE.Vector2(0.0052, 0.000),
    new THREE.Vector2(0.0052, 0.010),
    new THREE.Vector2(0.0059, 0.012),
    new THREE.Vector2(0.0059, 0.016),
    new THREE.Vector2(0.0053, 0.018),
    new THREE.Vector2(0.0055, 0.042),
    new THREE.Vector2(0.0061, 0.044),
    new THREE.Vector2(0.0061, 0.048),
    new THREE.Vector2(0.0056, 0.052),
  ];
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createRestShaftGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0054, 0.050),
    new THREE.Vector2(0.0064, 0.45),
    new THREE.Vector2(0.0082, 1.05),
    new THREE.Vector2(0.0104, REST_SHAFT_LEN - 0.022),
    new THREE.Vector2(0.0100, REST_SHAFT_LEN - 0.018),
  ];
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createRestButtCapGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0102, REST_SHAFT_LEN - 0.022),
    new THREE.Vector2(0.0106, REST_SHAFT_LEN - 0.006),
    new THREE.Vector2(0.0088, REST_SHAFT_LEN - 0.001),
    new THREE.Vector2(0.0001, REST_SHAFT_LEN),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function pushFlatQuad(
  positions: number[],
  uvs: number[],
  indices: number[],
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
): void {
  const base = positions.length / 3;
  positions.push(
    a[0], a[1], a[2],
    b[0], b[1], b[2],
    c[0], c[1], c[2],
    d[0], d[1], d[2],
  );
  uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function createChalkOuterBodyGeometry(size: number, wellRadius: number): THREE.BufferGeometry {
  const h = size * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  pushFlatQuad(positions, uvs, indices, [-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]);
  pushFlatQuad(positions, uvs, indices, [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]);
  pushFlatQuad(positions, uvs, indices, [h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]);
  pushFlatQuad(positions, uvs, indices, [h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h]);
  pushFlatQuad(positions, uvs, indices, [-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]);

  const segs = 24;
  const rimBase = positions.length / 3;
  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const tOut = h / Math.max(Math.abs(ct), Math.abs(st));
    const ix = ct * wellRadius;
    const iz = st * wellRadius;
    const ox = ct * tOut;
    const oz = st * tOut;
    positions.push(ix, h, iz, ox, h, oz);
    uvs.push(ix / size + 0.5, iz / size + 0.5, ox / size + 0.5, oz / size + 0.5);
  }
  for (let i = 0; i < segs; i++) {
    const in0 = rimBase + i * 2;
    const out0 = in0 + 1;
    const in1 = in0 + 2;
    const out1 = in0 + 3;
    indices.push(in0, in1, out1, in0, out1, out0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createChalkConcaveWellGeometry(
  size: number,
  wellRadius: number,
  wellDepth: number,
): THREE.BufferGeometry {
  const h = size * 0.5;
  const segs = 24;
  const rings = 6;
  const positions: number[] = [0, h - wellDepth, 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let ir = 1; ir <= rings; ir++) {
    const u = ir / rings;
    const r = wellRadius * u;
    const y = h - wellDepth * (1 - u * u);
    for (let i = 0; i <= segs; i++) {
      const theta = (i / segs) * Math.PI * 2;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      positions.push(x, y, z);
      uvs.push(0.5 + (x / (wellRadius * 2)), 0.5 + (z / (wellRadius * 2)));
    }
  }

  const cols = segs + 1;
  for (let i = 0; i < segs; i++) {
    indices.push(0, 1 + i + 1, 1 + i);
  }
  for (let ir = 1; ir < rings; ir++) {
    const row0 = 1 + (ir - 1) * cols;
    const row1 = 1 + ir * cols;
    for (let i = 0; i < segs; i++) {
      const a = row0 + i;
      const b = a + 1;
      const d = row1 + i;
      const c = d + 1;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createChalkPaperWrapGeometry(size: number): THREE.BufferGeometry {
  const h = size * 0.5;
  const hw = h + 0.00022;
  const yBot = -h - 0.00018;
  const yTop = h - 0.0022;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  pushFlatQuad(positions, uvs, indices, [-hw, yBot, hw], [hw, yBot, hw], [hw, yTop, hw], [-hw, yTop, hw]);
  pushFlatQuad(positions, uvs, indices, [hw, yBot, -hw], [-hw, yBot, -hw], [-hw, yTop, -hw], [hw, yTop, -hw]);
  pushFlatQuad(positions, uvs, indices, [hw, yBot, hw], [hw, yBot, -hw], [hw, yTop, -hw], [hw, yTop, hw]);
  pushFlatQuad(positions, uvs, indices, [-hw, yBot, -hw], [-hw, yBot, hw], [-hw, yTop, hw], [-hw, yTop, -hw]);
  pushFlatQuad(positions, uvs, indices, [-hw, yBot, -hw], [hw, yBot, -hw], [hw, yBot, hw], [-hw, yBot, hw]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class BridgeHandView {
  readonly group = new THREE.Group();

  private readonly handRoot = new THREE.Group();
  private readonly handVisualGroup = new THREE.Group();
  private readonly restRoot = new THREE.Group();
  private readonly smokeGroup = new THREE.Group();
  private readonly wristAttachGroup = new THREE.Group();
  private readonly gloveStrapGroup = new THREE.Group();
  private readonly watchGroup = new THREE.Group();
  private readonly beadsGroup = new THREE.Group();
  private readonly signetRingGroup = new THREE.Group();
  private readonly jadeRingGroup = new THREE.Group();
  private readonly cigaretteGroup = new THREE.Group();
  private readonly chalkCubeGroup = new THREE.Group();
  private readonly emberTip = new THREE.Object3D();
  private cigFilterMesh: THREE.Mesh | null = null;
  private cigPaperMesh: THREE.Mesh | null = null;
  private cigCharMesh: THREE.Mesh | null = null;
  private cigAshMesh: THREE.Mesh | null = null;
  private cigEmberOuter: THREE.Mesh | null = null;
  private cigEmberCore: THREE.Mesh | null = null;
  private cigRemainingRatio = 1;
  private cigStubbedOut = false;
  private cigBrandId: CigaretteBrandId = 'hongtashan';

  private readonly crossRestGroup = new THREE.Group();
  private readonly crossHeadGroup = new THREE.Group();
  private readonly crossShaftPivot = new THREE.Group();
  private readonly spiderRestGroup = new THREE.Group();
  private readonly spiderHeadGroup = new THREE.Group();
  private readonly spiderShaftPivot = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly bindings: MaterialBinding[] = [];
  private readonly nailMeshes = {} as Record<FingerId, THREE.Mesh>;
  private readonly bentArm: DynamicBentArm;

  private readonly restWoodTexture: THREE.Texture | null;
  private readonly woolTextures: WoolClothTextures;
  private readonly sleeveFadeAlphaMap: THREE.Texture | null;
  private readonly nailTextures: NailTextures;
  private readonly cuffTextures: WoolClothTextures;
  private readonly chalkLabelTexture: THREE.Texture | null;
  private readonly smokeTexture: THREE.Texture;
  private readonly smokePool: SmokePuff[] = [];
  private readonly tapMotion = new FingerTapMotion();
  private readonly inertializer = new HandPoseInertializer();
  private readonly dqsDepthMaterial = applyDualQuaternionSkinning(
    new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }),
  );

  private tier: MaterialTier;
  private skinTextures: HandSkinTextures = EMPTY_SKIN_TEXTURES;
  private materials: HandMaterials;
  private riggedAsset: RiggedLeftHandAsset | null = null;
  private restRig: HandRestRig = DEFAULT_LEFT_HAND_REST_RIG;
  private tableSpec: TableSpec = TABLE_SPECS.snooker12;
  private accessory: BridgeAccessoryId = 'none';
  private gesture: HandGestureId = 'classic-open';
  private restStyle: RestStyleId = 'brass_cross';
  private disposed = false;

  private clock = 0;
  private smokeSpawnAccum = 0;
  private smokeCursor = 0;
  private hasPlacedEmber = false;
  private lastPoseKey = '';
  private lastSurfaceY = 0;
  private lastPlacement: BridgePlacement | null = null;
  private lastTension = 0;
  private lastTapSample: FingerTapSample = EMPTY_FINGER_TAP_SAMPLE;
  private cachedBasePose: SolvedHandPose | null = null;
  private cachedSolveInput: HandSolveInput | null = null;
  private glbLoadRevision = 0;
  private gestureRevision = 0;
  private tapShadowBucket = 0;
  private inertialShadowBucket = 0;
  private chalkingMode = false;
  private chalkColorHex = 0x2f7fb8;
  private chalkShadowRevision = 0;
  private lastChalkShadowKey = '';
  private lastChalkInput: ChalkHandPoseInput | null = null;

  private readonly tmpEmberWorld = new THREE.Vector3();
  private readonly tmpChalkX = new THREE.Vector3();
  private readonly tmpChalkY = new THREE.Vector3();
  private readonly tmpChalkZ = new THREE.Vector3();
  private readonly tmpChalkMat = new THREE.Matrix4();

  constructor(tier: MaterialTier = 'physical') {
    this.tier = tier;
    this.restWoodTexture = createRestWoodTexture();
    this.woolTextures = createWoolClothTextures();
    this.sleeveFadeAlphaMap = createSleeveFadeAlphaMap();
    this.nailTextures = createFingernailTextures();
    this.cuffTextures = createCottonCuffTextures();
    this.chalkLabelTexture = createChalkLabelTexture();
    this.materials = createHandMaterials(
      tier,
      this.skinTextures,
      this.restWoodTexture,
      this.woolTextures,
      this.sleeveFadeAlphaMap,
      this.nailTextures,
      this.cuffTextures,
      this.chalkLabelTexture,
      this.chalkColorHex,
    );
    this.smokeTexture = createSmokeTexture();

    this.handRoot.visible = false;
    this.handVisualGroup.visible = false;
    this.restRoot.visible = false;
    this.chalkCubeGroup.visible = false;

    this.group.add(this.handRoot, this.restRoot, this.smokeGroup);
    this.handRoot.add(this.handVisualGroup);
    this.handVisualGroup.add(
      this.wristAttachGroup,
      this.signetRingGroup,
      this.jadeRingGroup,
      this.cigaretteGroup,
      this.chalkCubeGroup,
    );

    const nailGeo = this.trackGeo(createCurvedNailGeometry());
    for (const fingerId of FINGER_IDS) {
      const nailMesh = this.makeMesh(nailGeo, 'nail');
      const [sx, sy, sz] = NAIL_SCALES[fingerId];
      nailMesh.scale.set(sx, sy, sz);
      this.nailMeshes[fingerId] = nailMesh;
      this.handVisualGroup.add(nailMesh);
    }

    this.bentArm = new DynamicBentArm();
    this.trackGeo(this.bentArm.wristGeometry);
    this.trackGeo(this.bentArm.forearmElbowGeometry);
    this.trackGeo(this.bentArm.upperArmFadeGeometry);
    const wristStubMesh = this.makeMesh(this.bentArm.wristGeometry, 'wristSkin');
    const forearmElbowSleeveMesh = this.makeMesh(this.bentArm.forearmElbowGeometry, 'sleeve');
    const forearmElbowInnerMesh = this.makeMesh(this.bentArm.forearmElbowGeometry, 'sleeveInnerBack', undefined, false);
    const upperArmFadeBackMesh = this.makeMesh(this.bentArm.upperArmFadeGeometry, 'sleeveFadeBack', undefined, false);
    upperArmFadeBackMesh.castShadow = false;
    upperArmFadeBackMesh.receiveShadow = false;
    upperArmFadeBackMesh.renderOrder = 2;
    const upperArmFadeSleeveMesh = this.makeMesh(this.bentArm.upperArmFadeGeometry, 'sleeveFade', undefined, false);
    upperArmFadeSleeveMesh.castShadow = false;
    upperArmFadeSleeveMesh.receiveShadow = true;
    upperArmFadeSleeveMesh.renderOrder = 3;
    this.handVisualGroup.add(
      wristStubMesh,
      forearmElbowSleeveMesh,
      forearmElbowInnerMesh,
      upperArmFadeBackMesh,
      upperArmFadeSleeveMesh,
    );

    this.buildWristCuffAndAccessories();
    this.buildRingAccessories();
    this.buildCigarette();
    this.buildChalkCube();
    this.buildMechanicalRests();
    this.buildSmokePool();
    this.applyAccessoryVisuals();

    this.beginLoadRiggedHand();
  }

  setAccessory(id: BridgeAccessoryId): void {
    if (this.accessory === id) return;
    this.accessory = id;
    if (id !== 'cigarette') {
      this.clearSmoke();
    }
    this.applyAccessoryVisuals();
    this.lastPoseKey = '';
    this.cachedBasePose = null;
    if (!this.chalkingMode && this.lastPlacement && !this.lastPlacement.usingRest) {
      this.solveAndApply(this.lastPlacement, this.lastTension, this.lastTapSample, false);
    }
  }

  getAccessory(): BridgeAccessoryId {
    return this.accessory;
  }

  setCigaretteState(
    brandId: CigaretteBrandId,
    remainingRatio: number,
    stubbedOut: boolean,
  ): void {
    this.cigBrandId = brandId;
    const brand = getCigaretteBrand(brandId);
    const filterMat = this.materials.cigFilter;
    if (filterMat instanceof THREE.MeshStandardMaterial || filterMat instanceof THREE.MeshLambertMaterial) {
      filterMat.color.setHex(brand.filterColor);
    }
    const bandMat = this.materials.cigBand;
    if (bandMat instanceof THREE.MeshStandardMaterial || bandMat instanceof THREE.MeshLambertMaterial) {
      bandMat.color.setHex(brand.bandColor);
    }
    const paperMat = this.materials.cigPaper;
    if (paperMat instanceof THREE.MeshStandardMaterial || paperMat instanceof THREE.MeshLambertMaterial) {
      paperMat.color.setHex(brand.paperColor);
    }
    this.cigRemainingRatio = Math.max(0.08, Math.min(1, Number.isFinite(remainingRatio) ? remainingRatio : 1));
    this.cigStubbedOut = stubbedOut;

    if (this.cigPaperMesh) {
      const baseLen = 0.044;
      const len = baseLen * this.cigRemainingRatio;
      this.cigPaperMesh.scale.y = this.cigRemainingRatio;
      this.cigPaperMesh.position.y = 0.0057 + len * 0.5;
      const tipBase = 0.0057 + len;
      if (this.cigCharMesh) this.cigCharMesh.position.y = tipBase + 0.0011;
      if (this.cigAshMesh) this.cigAshMesh.position.y = tipBase + 0.0064;
      if (this.cigEmberOuter) this.cigEmberOuter.position.y = tipBase + 0.0126;
      if (this.cigEmberCore) this.cigEmberCore.position.y = tipBase + 0.014;
      this.emberTip.position.set(0, tipBase + 0.0152, 0);
    }
    this.cigaretteGroup.scale.set(brand.radiusScale, 1, brand.radiusScale);
    if (stubbedOut) {
      this.cigaretteGroup.visible = false;
      this.smokeSpawnAccum = 0;
    } else if (!this.chalkingMode && this.accessory === 'cigarette') {
      this.cigaretteGroup.visible = true;
    }
  }

  setGesture(id: HandGestureId): void {
    if (this.gesture === id) return;
    this.gesture = id;
    this.gestureRevision++;
    this.lastPoseKey = '';
    this.cachedBasePose = null;
    if (!this.chalkingMode && this.lastPlacement && !this.lastPlacement.usingRest) {
      this.solveAndApply(this.lastPlacement, this.lastTension, this.lastTapSample, false);
    }
  }

  getGesture(): HandGestureId {
    return this.gesture;
  }

  setRestStyle(styleId: RestStyleId): void {
    if (this.restStyle === styleId) return;
    this.restStyle = styleId;
    this.applyRestStyleVisuals();
  }

  getRestStyle(): RestStyleId {
    return this.restStyle;
  }

  applyQuality(tier: MaterialTier): void {
    if (tier === this.tier) return;
    const prev = this.materials;
    this.tier = tier;
    this.materials = createHandMaterials(
      tier,
      this.skinTextures,
      this.restWoodTexture,
      this.woolTextures,
      this.sleeveFadeAlphaMap,
      this.nailTextures,
      this.cuffTextures,
      this.chalkLabelTexture,
      this.chalkColorHex,
    );
    this.applyRestStyleVisuals();
    this.applyAccessoryVisuals();
    this.setCigaretteState(this.cigBrandId, this.cigRemainingRatio, this.cigStubbedOut);
    disposeHandMaterials(prev);
  }

  getEnvMaterials(): THREE.Material[] {
    if (this.tier === 'fast') return [];
    return [
      this.materials.nail,
      this.materials.gold,
      this.materials.restBrass,
      this.materials.restWood,
      this.materials.emerald,
      this.materials.jade,
      this.materials.rosewood,
      this.materials.crimsonBead,
      this.materials.watchCrystal,
    ];
  }

  getShadowSalt(): number {
    return (
      this.glbLoadRevision * 17.3
      + this.gestureRevision * 7.1
      + this.tapShadowBucket * 0.29
      + this.inertialShadowBucket * 0.37
      + this.chalkShadowRevision * 0.43
    );
  }

  address(placement: BridgePlacement, liftOffset = 0, tension = 0, spec?: TableSpec): void {
    const wasHandVisible = this.handRoot.visible && !this.chalkingMode;
    this.chalkingMode = false;
    this.chalkCubeGroup.visible = false;
    this.lastChalkShadowKey = '';
    this.cigaretteGroup.visible = this.accessory === 'cigarette' && !this.cigStubbedOut;
    if (spec) {
      this.tableSpec = spec;
    }

    const h = THREE.MathUtils.clamp(placement.archHeight, MIN_ARCH_HEIGHT, MAX_ARCH_HEIGHT);
    const sr = placement.shaftRadius;
    const t = THREE.MathUtils.clamp(tension, 0, 1);
    const yBase = placement.surfaceY + liftOffset;

    this.handRoot.position.set(placement.x, yBase, placement.z);
    this.handRoot.rotation.set(0, -placement.yaw, 0);
    this.restRoot.position.set(placement.x, yBase, placement.z);
    this.restRoot.rotation.set(0, -placement.yaw, 0);

    this.lastPlacement = { ...placement, archHeight: h };
    this.lastTension = t;

    if (placement.usingRest) {
      this.handRoot.visible = false;
      this.restRoot.visible = true;
      this.smokeSpawnAccum = 0;
      this.inertializer.reset();
      this.lastPoseKey = '';
      this.cachedBasePose = null;
      this.cachedSolveInput = null;
      this.addressMechanicalRest(placement.posture, h, sr);
      return;
    }

    this.restRoot.visible = false;
    this.handRoot.visible = true;

    const surfaceDeltaY = wasHandVisible ? placement.surfaceY - this.lastSurfaceY : 0;
    this.lastSurfaceY = placement.surfaceY;
    if (Math.abs(surfaceDeltaY) > 1e-6) {
      this.inertializer.compensateRootShiftY(surfaceDeltaY);
    }

    const sideDistKey = Number.isFinite(placement.sideRailDist)
      ? Math.round(placement.sideRailDist * 10000)
      : 999999;
    const reachKey = Math.round((Number.isFinite(placement.reachDist) ? placement.reachDist : 0.28) * 1000);
    const armFloorKey = Math.round((Number.isFinite(placement.armFloorY ?? 0) ? (placement.armFloorY ?? 0) : 0) * 10000);
    const nearEdge = placement.onRail || placement.posture === 'rail-side' || placement.behindRailDist < 0.22;
    const edgeKey = nearEdge
      ? `|${Math.round(placement.x * 500)}|${Math.round(placement.z * 500)}|${Math.round(placement.yaw * 200)}`
      : '';
    const poseKey =
      `${placement.posture}|${Math.round(h * 10000)}|${Math.round(sr * 10000)}|`
      + `${placement.railSide}|${sideDistKey}|${reachKey}|${armFloorKey}|${Math.round(t * 1000)}|`
      + `${this.gesture}|${this.accessory}${edgeKey}`;

    if (poseKey !== this.lastPoseKey || Math.abs(surfaceDeltaY) > 1e-6) {
      this.lastPoseKey = poseKey;
      this.solveAndApply(this.lastPlacement, t, this.lastTapSample, !wasHandVisible);
    }

    if (this.accessory === 'cigarette') {
      this.handRoot.updateMatrixWorld(true);
      this.emberTip.getWorldPosition(this.tmpEmberWorld);
      this.hasPlacedEmber = true;
    }
  }

  addressChalking(input: ChalkHandPoseInput): void {
    this.chalkingMode = true;
    this.restRoot.visible = false;
    this.handRoot.visible = true;
    this.chalkCubeGroup.visible = true;
    this.cigaretteGroup.visible = false;
    this.smokeSpawnAccum = 0;

    this.handRoot.position.copy(input.tipWorld);

    this.tmpChalkX.copy(input.axisWorld);
    if (this.tmpChalkX.lengthSq() < 1e-8) {
      this.tmpChalkX.set(1, 0, 0);
    } else {
      this.tmpChalkX.normalize();
    }

    this.tmpChalkY
      .copy(input.cameraUp)
      .addScaledVector(this.tmpChalkX, -input.cameraUp.dot(this.tmpChalkX));
    if (this.tmpChalkY.lengthSq() < 1e-6) {
      this.tmpChalkY.crossVectors(input.cameraRight, this.tmpChalkX);
    }
    if (this.tmpChalkY.lengthSq() < 1e-6) {
      this.tmpChalkY.set(0, 1, 0).addScaledVector(this.tmpChalkX, -this.tmpChalkX.y);
      if (this.tmpChalkY.lengthSq() < 1e-6) {
        this.tmpChalkY.set(0, 0, 1).addScaledVector(this.tmpChalkX, -this.tmpChalkX.z);
      }
    }
    this.tmpChalkY.normalize();

    this.tmpChalkZ.crossVectors(this.tmpChalkX, this.tmpChalkY).normalize();
    this.tmpChalkMat.makeBasis(this.tmpChalkX, this.tmpChalkY, this.tmpChalkZ);
    this.handRoot.quaternion.setFromRotationMatrix(this.tmpChalkMat).normalize();

    if (input.chalkColor !== this.chalkColorHex) {
      this.chalkColorHex = input.chalkColor;
      this.applyChalkColor(this.chalkColorHex);
    }

    if (!this.lastChalkInput) {
      this.lastChalkInput = {
        tipWorld: input.tipWorld.clone(),
        axisWorld: input.axisWorld.clone(),
        cameraRight: input.cameraRight.clone(),
        cameraUp: input.cameraUp.clone(),
        rubPhase: input.rubPhase,
        swipeProgress: input.swipeProgress,
        swipeIndex: input.swipeIndex,
        swipeSpeed: input.swipeSpeed,
        blend: input.blend,
        chalkColor: input.chalkColor,
      };
    } else {
      this.lastChalkInput.tipWorld.copy(input.tipWorld);
      this.lastChalkInput.axisWorld.copy(input.axisWorld);
      this.lastChalkInput.cameraRight.copy(input.cameraRight);
      this.lastChalkInput.cameraUp.copy(input.cameraUp);
      this.lastChalkInput.rubPhase = input.rubPhase;
      this.lastChalkInput.swipeProgress = input.swipeProgress;
      this.lastChalkInput.swipeIndex = input.swipeIndex;
      this.lastChalkInput.swipeSpeed = input.swipeSpeed;
      this.lastChalkInput.blend = input.blend;
      this.lastChalkInput.chalkColor = input.chalkColor;
    }

    const solved = solveChalkPinchSkeleton(this.restRig, {
      rubPhase: input.rubPhase,
      swipeProgress: input.swipeProgress,
      swipeIndex: input.swipeIndex,
      swipeSpeed: input.swipeSpeed,
      blend: input.blend,
    });
    this.applySolvedHandPose(solved.hand);
    this.chalkCubeGroup.position.copy(solved.chalkCube.position);
    this.chalkCubeGroup.quaternion.copy(solved.chalkCube.quaternion);

    this.lastPoseKey = '';
    const shadowKey =
      `${Math.round(input.rubPhase * 60)}|${Math.round(input.swipeProgress * 60)}|`
      + `${input.swipeIndex}|${Math.round(input.blend * 60)}`;
    if (shadowKey !== this.lastChalkShadowKey) {
      this.lastChalkShadowKey = shadowKey;
      this.chalkShadowRevision++;
    }
  }

  update(dt: number): void {
    const step = THREE.MathUtils.clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    if (step <= 0) return;
    this.clock += step;

    const placement = this.lastPlacement;
    const handActive = !this.chalkingMode && this.handRoot.visible && placement !== null && !placement.usingRest;
    this.lastTapSample = this.tapMotion.step(step, {
      active: handActive,
      posture: placement?.posture ?? 'open',
      railSide: placement?.railSide ?? 0,
      accessory: this.accessory,
      tension: this.lastTension,
      gesture: this.gesture,
    });

    if (handActive && placement) {
      if (this.cachedBasePose && this.cachedSolveInput) {
        const overlaid = applyTapOverlayToPose(
          this.restRig,
          this.cachedBasePose,
          this.cachedSolveInput,
          this.lastTapSample,
        );
        this.inertializer.updateTarget(overlaid, this.cachedSolveInput, false);
        const smoothed = this.inertializer.step(step) ?? overlaid;
        this.applySolvedHandPose(smoothed);
      } else {
        this.solveAndApply(placement, this.lastTension, this.lastTapSample, false);
      }

      const nextBucket = this.lastTapSample.activeAmount > 0.015 ? Math.floor(this.clock * 18) : 0;
      if (nextBucket !== this.tapShadowBucket) {
        this.tapShadowBucket = nextBucket;
      }
      const nextInertialBucket = !this.inertializer.isSettled() ? Math.floor(this.clock * 24) : 0;
      if (nextInertialBucket !== this.inertialShadowBucket) {
        this.inertialShadowBucket = nextInertialBucket;
      }
    }

    const cigActive =
      handActive &&
      this.handVisualGroup.visible &&
      this.accessory === 'cigarette' &&
      !this.cigStubbedOut;
    if (cigActive) {
      const pulse = 0.92 + 0.15 * Math.sin(this.clock * 4.3) + 0.09 * Math.sin(this.clock * 11.7 + 0.8);
      this.materials.cigEmberOuter.color.setRGB(1.85 * pulse, 0.42 * pulse, 0.08 * pulse);
      this.materials.cigEmberCore.color.setRGB(2.25 * pulse, 0.72 * pulse, 0.16 * pulse);

      this.handRoot.updateMatrixWorld(true);
      this.emberTip.getWorldPosition(this.tmpEmberWorld);
      this.hasPlacedEmber = true;

      this.smokeSpawnAccum += step;
      while (this.smokeSpawnAccum >= SMOKE_SPAWN_INTERVAL) {
        this.smokeSpawnAccum -= SMOKE_SPAWN_INTERVAL;
        this.spawnSmokePuff();
      }
    } else {
      this.smokeSpawnAccum = 0;
    }

    const ageScale = cigActive ? 1 : 1.85;
    for (const puff of this.smokePool) {
      if (!puff.active) continue;
      puff.age += step * ageScale;
      const u = puff.age / puff.maxLife;
      if (u >= 1) {
        puff.active = false;
        puff.sprite.visible = false;
        puff.material.opacity = 0;
        continue;
      }

      const curlAmp = 0.022 + 0.044 * u;
      const pos = puff.sprite.position;
      pos.x += (
        puff.vx
        + Math.sin(puff.age * puff.freq1 + puff.phase1) * curlAmp
        + Math.cos(puff.age * puff.freq2 + puff.phase2) * curlAmp * 0.45
      ) * step;
      pos.y += puff.vy * (1 - 0.24 * u) * step;
      pos.z += (
        puff.vz
        + Math.cos(puff.age * puff.freq1 * 0.86 + puff.phase2) * curlAmp
        + Math.sin(puff.age * puff.freq2 * 0.92 + puff.phase1) * curlAmp * 0.45
      ) * step;

      const scale = THREE.MathUtils.lerp(puff.startScale, puff.endScale, Math.pow(u, 0.74));
      puff.sprite.scale.set(scale, scale, 1);
      puff.material.rotation += puff.rotSpeed * step;

      const fadeIn = Math.min(1, u / 0.18);
      const fadeOut = Math.pow(1 - u, 1.55);
      puff.material.opacity = puff.maxOpacity * fadeIn * fadeOut;
    }
  }

  hide(): void {
    this.chalkingMode = false;
    this.chalkCubeGroup.visible = false;
    this.lastChalkShadowKey = '';
    this.lastPoseKey = '';
    this.handRoot.visible = false;
    this.restRoot.visible = false;
    this.smokeSpawnAccum = 0;
    this.inertializer.reset();
    this.cachedBasePose = null;
    this.cachedSolveInput = null;
  }

  isVisible(): boolean {
    return this.handRoot.visible || this.restRoot.visible;
  }

  dispose(): void {
    this.disposed = true;
    this.clearSmoke();
    if (this.riggedAsset) {
      this.handVisualGroup.remove(this.riggedAsset.armature);
      this.riggedAsset.dispose();
      this.riggedAsset = null;
    }
    for (const geo of this.geometries) geo.dispose();
    this.geometries.length = 0;
    disposeHandMaterials(this.materials);
    this.dqsDepthMaterial.dispose();
    for (const puff of this.smokePool) {
      puff.material.dispose();
    }
    this.smokeTexture.dispose();
    this.restWoodTexture?.dispose();
    this.woolTextures.bumpMap?.dispose();
    this.woolTextures.roughnessMap?.dispose();
    this.sleeveFadeAlphaMap?.dispose();
    this.nailTextures.map?.dispose();
    this.nailTextures.bumpMap?.dispose();
    this.nailTextures.roughnessMap?.dispose();
    this.cuffTextures.bumpMap?.dispose();
    this.cuffTextures.roughnessMap?.dispose();
    this.chalkLabelTexture?.dispose();
  }

  private applySkinTexturesToHandMaterial(): void {
    const mat = this.materials.handSkin;
    const hasMap = Boolean(this.skinTextures.map);
    if (mat instanceof THREE.MeshLambertMaterial) {
      mat.color.setHex(hasMap ? 0xffffff : 0xd5a082);
      mat.map = this.skinTextures.map;
      mat.needsUpdate = true;
    } else if (mat instanceof THREE.MeshStandardMaterial) {
      mat.color.setHex(hasMap ? 0xffffff : 0xd5a082);
      mat.map = this.skinTextures.map;
      mat.normalMap = this.skinTextures.normalMap;
      mat.normalScale.set(HAND_SKIN_NORMAL_SCALE, HAND_SKIN_NORMAL_SCALE);
      mat.bumpMap = null;
      mat.roughnessMap = this.skinTextures.roughnessMap;
      mat.roughness = this.skinTextures.roughnessMap
        ? (this.tier === 'physical' ? 0.92 : 0.96)
        : (this.tier === 'physical' ? 0.64 : 0.66);
      mat.needsUpdate = true;
    }
  }

  private beginLoadRiggedHand(): void {
    if (typeof window === 'undefined' || typeof fetch === 'undefined') {
      return;
    }
    loadRiggedLeftHand()
      .then((asset) => {
        if (this.disposed) {
          asset.dispose();
          return;
        }
        this.riggedAsset = asset;
        this.restRig = asset.restRig;
        this.skinTextures = asset.textures;
        asset.skinnedMesh.customDepthMaterial = this.dqsDepthMaterial;

        this.applySkinTexturesToHandMaterial();
        this.handVisualGroup.add(asset.armature);
        this.handVisualGroup.visible = true;
        this.applyAccessoryVisuals();

        this.lastPoseKey = '';
        this.cachedBasePose = null;
        if (this.chalkingMode && this.lastChalkInput) {
          this.addressChalking(this.lastChalkInput);
        } else if (this.lastPlacement && !this.lastPlacement.usingRest) {
          this.solveAndApply(this.lastPlacement, this.lastTension, this.lastTapSample, true);
        }
        this.glbLoadRevision++;
      })
      .catch((err: unknown) => {
        console.error('Failed to load rigged bridge hand model:', err);
      });
  }

  private solveAndApply(
    placement: BridgePlacement,
    tension: number,
    tap: FingerTapSample,
    snap = false,
  ): void {
    const armFloorY = placement.armFloorY ?? 0;
    const localSurfaceY = createBridgeLocalSurfaceFn(placement, this.tableSpec);
    const solveInput: HandSolveInput = {
      posture: placement.posture,
      archHeight: placement.archHeight,
      shaftRadius: placement.shaftRadius,
      railSide: placement.railSide,
      sideRailDist: placement.sideRailDist,
      tension,
      reachDist: placement.reachDist,
      armFloorY,
      gesture: this.gesture,
      accessory: this.accessory,
      localSurfaceY,
    };
    const basePose = solveHandSkeleton(this.restRig, solveInput, EMPTY_FINGER_TAP_SAMPLE);
    this.cachedBasePose = basePose;
    this.cachedSolveInput = solveInput;
    const targetPose =
      tap.activeAmount > 1e-4 || tap.wristBreathY !== 0 || tap.wristBreathPitch !== 0
        ? applyTapOverlayToPose(this.restRig, basePose, solveInput, tap)
        : basePose;
    const output = this.inertializer.setTarget(targetPose, solveInput, snap);
    this.applySolvedHandPose(output);
  }

  private applySolvedHandPose(solved: SolvedHandPose): void {
    if (this.riggedAsset) {
      const bones = this.riggedAsset.bonesByName;
      for (const name of HAND_JOINT_NAMES) {
        const bone = bones.get(name);
        if (!bone) continue;
        bone.position.copy(solved.positions[name]);
        bone.quaternion.copy(solved.quaternions[name]);
      }
      const influences = this.riggedAsset.skinnedMesh.morphTargetInfluences;
      if (influences && influences.length >= 3) {
        influences[0] = solved.psdWeights[0];
        influences[1] = solved.psdWeights[1];
        influences[2] = solved.psdWeights[2];
      }
      this.riggedAsset.armature.updateMatrixWorld(true);
    }

    for (const fingerId of FINGER_IDS) {
      const nail = this.nailMeshes[fingerId];
      const frame = solved.nailFrames[fingerId];
      nail.position.copy(frame.position);
      nail.quaternion.copy(frame.quaternion);
    }

    this.bentArm.update(solved.arm, solved.wristFrame);

    this.wristAttachGroup.position.copy(solved.wristFrame.position);
    this.wristAttachGroup.quaternion.copy(solved.wristFrame.quaternion);

    this.signetRingGroup.position.copy(solved.ringFrame.position);
    this.signetRingGroup.quaternion.copy(solved.ringFrame.quaternion);
    this.jadeRingGroup.position.copy(solved.ringFrame.position);
    this.jadeRingGroup.quaternion.copy(solved.ringFrame.quaternion);

    this.cigaretteGroup.position.copy(solved.cigaretteFrame.position);
    this.cigaretteGroup.quaternion.copy(solved.cigaretteFrame.quaternion);
  }

  private applyChalkColor(hex: number): void {
    this.materials.chalkBody.color.setHex(hex);
    this.materials.chalkWell.color.setHex(hex).multiplyScalar(0.70);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private makeMesh(
    geo: THREE.BufferGeometry,
    baseSlot: MaterialSlot,
    gloveSlot?: MaterialSlot,
    shadows = true,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, this.materials[baseSlot]);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    this.bindings.push({ mesh, baseSlot, gloveSlot });
    return mesh;
  }

  private applyAccessoryVisuals(): void {
    const gloved = this.accessory === 'glove';
    for (const binding of this.bindings) {
      const slot = gloved && binding.gloveSlot ? binding.gloveSlot : binding.baseSlot;
      binding.mesh.material = this.materials[slot];
    }

    if (this.riggedAsset) {
      this.riggedAsset.skinnedMesh.material = gloved
        ? [this.materials.gloveLycra, this.materials.handSkin]
        : [this.materials.handSkin, this.materials.handSkin];
    }

    for (const fingerId of FINGER_IDS) {
      this.nailMeshes[fingerId].visible = !(gloved && GLOVED_FINGERS.has(fingerId));
    }

    this.gloveStrapGroup.visible = gloved;
    this.watchGroup.visible = this.accessory === 'watch';
    this.signetRingGroup.visible = this.accessory === 'watch';
    this.beadsGroup.visible = this.accessory === 'beads';
    this.jadeRingGroup.visible = this.accessory === 'beads';
    this.cigaretteGroup.visible = !this.chalkingMode && this.accessory === 'cigarette' && !this.cigStubbedOut;
  }

  private buildChalkCube(): void {
    const wellRadius = CHALK_CUBE_SIZE * 0.365;
    const wellDepth = 0.0028;

    const bodyGeo = this.trackGeo(createChalkOuterBodyGeometry(CHALK_CUBE_SIZE, wellRadius));
    const bodyMesh = this.makeMesh(bodyGeo, 'chalkBody');

    const wellGeo = this.trackGeo(createChalkConcaveWellGeometry(CHALK_CUBE_SIZE, wellRadius, wellDepth));
    const wellMesh = this.makeMesh(wellGeo, 'chalkWell');

    const wrapGeo = this.trackGeo(createChalkPaperWrapGeometry(CHALK_CUBE_SIZE));
    const wrapMesh = this.makeMesh(wrapGeo, 'chalkPaper');

    this.chalkCubeGroup.add(bodyMesh, wellMesh, wrapMesh);
  }

  private applyRestStyleVisuals(): void {
    const isDefault = this.restStyle === 'brass_cross';
    const def = getRestStyle(this.restStyle);
    const defaultBrassHex = this.tier === 'fast' ? 0xd5ae54 : this.tier === 'standard' ? 0xd6b058 : 0xd8b25a;
    const headHex = isDefault ? defaultBrassHex : def.headColor;
    const shaftHex = isDefault ? (this.restWoodTexture ? 0xffffff : 0xc89a64) : def.shaftColor;
    const nextWoodMap = isDefault ? this.restWoodTexture : null;

    const brassMat = this.materials.restBrass;
    if (brassMat instanceof THREE.MeshPhongMaterial || brassMat instanceof THREE.MeshStandardMaterial) {
      brassMat.color.setHex(headHex);
    }

    const woodMat = this.materials.restWood;
    if (woodMat instanceof THREE.MeshPhongMaterial || woodMat instanceof THREE.MeshStandardMaterial) {
      woodMat.color.setHex(shaftHex);
      if (woodMat.map !== nextWoodMap) {
        woodMat.map = nextWoodMap;
        woodMat.needsUpdate = true;
      }
    }
  }

  private buildWristCuffAndAccessories(): void {
    const cuffGeo = this.trackGeo(
      buildStaticTubeGeometry(
        [
          new THREE.Vector3(0.004, 0.0, 0.0),
          new THREE.Vector3(-0.010, 0.0, 0.0),
          new THREE.Vector3(-0.024, 0.0, 0.0),
          new THREE.Vector3(-0.038, 0.0, 0.0),
        ],
        [0.0226, 0.0230, 0.0234, 0.0238],
        [0.0296, 0.0302, 0.0308, 0.0314],
        24,
        true,
        true,
      ),
    );
    const cuffMesh = this.makeMesh(cuffGeo, 'cuff');

    const cuffRimGeo = this.trackGeo(new THREE.TorusGeometry(1, 0.042, 10, 26).rotateY(Math.PI / 2));
    const cuffRim = this.makeMesh(cuffRimGeo, 'cuff');
    cuffRim.position.set(0.004, 0, 0);
    cuffRim.scale.set(0.020, 0.0226, 0.0296);

    const cuffFoldGeo = this.trackGeo(
      new THREE.CylinderGeometry(1.01, 1.0, 0.038, 18, 1, false, Math.PI * 0.54, Math.PI * 0.46).rotateZ(-Math.PI / 2),
    );
    const cuffFold = this.makeMesh(cuffFoldGeo, 'cuff');
    cuffFold.position.set(-0.017, 0.0004, 0);
    cuffFold.scale.set(1, 0.0236, 0.0310);

    const cufflinkPostGeo = this.trackGeo(new THREE.CylinderGeometry(0.0014, 0.0014, 0.0040, 10).rotateX(Math.PI / 2));
    const cufflinkPost = this.makeMesh(cufflinkPostGeo, 'gold');
    cufflinkPost.position.set(-0.013, 0.0054, -0.0306);

    const cufflinkHeadGeo = this.trackGeo(new THREE.CylinderGeometry(0.0042, 0.0038, 0.0020, 16).rotateX(Math.PI / 2));
    const cufflinkHead = this.makeMesh(cufflinkHeadGeo, 'gold');
    cufflinkHead.position.set(-0.013, 0.0054, -0.0326);

    const cufflinkBevelGeo = this.trackGeo(new THREE.TorusGeometry(0.0040, 0.00062, 8, 16));
    const cufflinkBevel = this.makeMesh(cufflinkBevelGeo, 'gold');
    cufflinkBevel.position.set(-0.013, 0.0054, -0.0334);

    const sleeveHemGeo = this.trackGeo(new THREE.TorusGeometry(1, 0.044, 10, 26).rotateY(Math.PI / 2));
    const sleeveHem = this.makeMesh(sleeveHemGeo, 'sleeve');
    sleeveHem.position.set(-0.030, 0, 0);
    sleeveHem.scale.set(0.022, 0.0244, 0.0318);

    const sleeveInnerGeo = this.trackGeo(
      new THREE.CylinderGeometry(0.96, 0.96, 0.018, 20, 1, true).rotateZ(-Math.PI / 2),
    );
    const sleeveInner = this.makeMesh(sleeveInnerGeo, 'sleeveInner', undefined, false);
    sleeveInner.position.set(-0.038, 0, 0);
    sleeveInner.scale.set(1, 0.0236, 0.0306);

    this.wristAttachGroup.add(
      cuffMesh,
      cuffRim,
      cuffFold,
      cufflinkPost,
      cufflinkHead,
      cufflinkBevel,
      sleeveHem,
      sleeveInner,
      this.gloveStrapGroup,
      this.watchGroup,
      this.beadsGroup,
    );

    const strapGeo = this.trackGeo(new THREE.CylinderGeometry(1.01, 1.0, 0.024, 22).rotateZ(-Math.PI / 2));
    const strapBand = this.makeMesh(strapGeo, 'gloveLycra');
    strapBand.position.set(0.012, 0.0020, -0.0045);
    strapBand.scale.set(1, 0.0206, 0.0302);

    const trimGeo = this.trackGeo(new THREE.TorusGeometry(1, 0.056, 10, 26).rotateY(Math.PI / 2));
    const trimFront = this.makeMesh(trimGeo, 'gloveTrim');
    trimFront.position.set(0.024, 0.0020, -0.0045);
    trimFront.scale.set(0.018, 0.0208, 0.0304);
    const trimBack = this.makeMesh(trimGeo, 'gloveTrim');
    trimBack.position.set(0.000, 0.0020, -0.0045);
    trimBack.scale.set(0.018, 0.0208, 0.0304);

    const velcroGeo = this.trackGeo(new THREE.CapsuleGeometry(0.0048, 0.010, 6, 12).rotateX(Math.PI / 2));
    const velcroTab = this.makeMesh(velcroGeo, 'gloveLycra');
    velcroTab.position.set(0.012, 0.0220, -0.0045);
    velcroTab.scale.set(1.15, 0.34, 1.02);

    const emblemGeo = this.trackGeo(new THREE.CylinderGeometry(0.0040, 0.0044, 0.0015, 4));
    const brassEmblem = this.makeMesh(emblemGeo, 'gold');
    brassEmblem.position.set(0.012, 0.0238, -0.0045);
    brassEmblem.rotation.y = Math.PI / 4;

    this.gloveStrapGroup.add(strapBand, trimFront, trimBack, velcroTab, brassEmblem);

    const leatherStrapGeo = this.trackGeo(new THREE.CylinderGeometry(1, 1, 0.015, 24).rotateZ(-Math.PI / 2));
    const leatherStrap = this.makeMesh(leatherStrapGeo, 'leather');
    leatherStrap.position.set(0.013, 0.0020, -0.0045);
    leatherStrap.scale.set(1, 0.0204, 0.0300);

    const watchHead = new THREE.Group();
    watchHead.position.set(0.013, 0.0218, -0.0035);
    watchHead.rotation.set(0, 0, 0.20);

    const caseGeo = this.trackGeo(new THREE.CylinderGeometry(0.0172, 0.0166, 0.0056, 28));
    const watchCase = this.makeMesh(caseGeo, 'gold');
    watchCase.position.set(0, 0.0022, 0);

    const bezelGeo = this.trackGeo(new THREE.TorusGeometry(0.0160, 0.0017, 12, 28).rotateX(Math.PI / 2));
    const watchBezel = this.makeMesh(bezelGeo, 'gold');
    watchBezel.position.set(0, 0.0050, 0);

    const dialGeo = this.trackGeo(new THREE.CylinderGeometry(0.0150, 0.0150, 0.0012, 26));
    const watchDial = this.makeMesh(dialGeo, 'watchDial');
    watchDial.position.set(0, 0.0048, 0);

    const crystalGeo = this.trackGeo(new THREE.CylinderGeometry(0.0151, 0.0151, 0.0007, 24));
    const watchCrystal = this.makeMesh(crystalGeo, 'watchCrystal', undefined, false);
    watchCrystal.position.set(0, 0.0063, 0);

    const lugGeo = this.trackGeo(new THREE.CapsuleGeometry(0.0015, 0.0052, 5, 8).rotateX(Math.PI / 2));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lug = this.makeMesh(lugGeo, 'gold');
        lug.position.set(sx * 0.0086, 0.0012, sz * 0.0166);
        watchHead.add(lug);
      }
    }

    const crownGeo = this.trackGeo(new THREE.CylinderGeometry(0.0023, 0.0021, 0.0030, 12).rotateZ(-Math.PI / 2));
    const watchCrown = this.makeMesh(crownGeo, 'gold');
    watchCrown.position.set(0.0180, 0.0026, 0);

    const markerGeo = this.trackGeo(new THREE.CylinderGeometry(0.00052, 0.00052, 0.0022, 6).rotateX(Math.PI / 2));
    const majorMarkerGeo = this.trackGeo(new THREE.CylinderGeometry(0.00072, 0.00072, 0.0030, 6).rotateX(Math.PI / 2));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const major = i % 3 === 0;
      const marker = this.makeMesh(major ? majorMarkerGeo : markerGeo, major ? 'gold' : 'watchHand', undefined, false);
      marker.position.set(Math.cos(a) * 0.0122, 0.0055, Math.sin(a) * 0.0122);
      marker.rotation.y = -a + Math.PI / 2;
      watchHead.add(marker);
    }

    const hourHandGeo = this.trackGeo(new THREE.CapsuleGeometry(0.00062, 0.0072, 4, 6).rotateZ(Math.PI / 2));
    const hourHand = this.makeMesh(hourHandGeo, 'watchHand', undefined, false);
    hourHand.position.set(-0.0017, 0.00565, -0.0024);
    hourHand.rotation.y = -0.95;

    const minHandGeo = this.trackGeo(new THREE.CapsuleGeometry(0.00048, 0.0106, 4, 6).rotateZ(Math.PI / 2));
    const minHand = this.makeMesh(minHandGeo, 'watchHand', undefined, false);
    minHand.position.set(0.0030, 0.00575, -0.0034);
    minHand.rotation.y = 0.82;

    const pinGeo = this.trackGeo(new THREE.CylinderGeometry(0.0010, 0.0010, 0.001, 10));
    const centerPin = this.makeMesh(pinGeo, 'gold', undefined, false);
    centerPin.position.set(0, 0.0058, 0);

    watchHead.add(watchCase, watchBezel, watchDial, watchCrystal, watchCrown, hourHand, minHand, centerPin);
    this.watchGroup.add(leatherStrap, watchHead);

    const cordGeo = this.trackGeo(new THREE.TorusGeometry(1, 0.04, 8, 28).rotateY(Math.PI / 2));
    const beadCord = this.makeMesh(cordGeo, 'beadCord', undefined, false);
    beadCord.position.set(0.012, 0.0020, -0.0045);
    beadCord.scale.set(0.02, 0.0214, 0.0318);
    this.beadsGroup.add(beadCord);

    const beadGeo = this.trackGeo(new THREE.SphereGeometry(0.0044, 14, 10));
    const spacerGeo = this.trackGeo(new THREE.TorusGeometry(0.0034, 0.00095, 10, 16));
    const beadCount = 14;
    const rx = 0.0322;
    const ry = 0.0216;
    const beadYBias = 0.0020;
    const beadZBias = -0.0045;
    for (let i = 0; i < beadCount; i++) {
      const theta = Math.PI / 2 + (i / beadCount) * Math.PI * 2;
      const z = Math.cos(theta) * rx + beadZBias;
      const y = Math.sin(theta) * ry + beadYBias;
      const isGuru = i === 0;
      const bead = this.makeMesh(beadGeo, isGuru ? 'crimsonBead' : 'rosewood');
      bead.position.set(0.012, y, z);
      bead.scale.setScalar(isGuru ? 1.15 : 1.0);
      this.beadsGroup.add(bead);

      if (isGuru) {
        for (const side of [-1, 1]) {
          const collar = this.makeMesh(spacerGeo, 'gold');
          collar.position.set(0.012, y - 0.0005, z + side * 0.0056);
          collar.rotation.y = Math.PI / 2;
          this.beadsGroup.add(collar);
        }
      } else if (i === 7) {
        const bottomSpacer = this.makeMesh(spacerGeo, 'gold');
        bottomSpacer.position.set(0.012, y, z + 0.0048);
        bottomSpacer.rotation.y = Math.PI / 2;
        this.beadsGroup.add(bottomSpacer);
      }
    }
  }

  private buildRingAccessories(): void {
    const signetBandGeo = this.trackGeo(new THREE.TorusGeometry(0.0102, 0.00175, 12, 26).rotateX(Math.PI / 2));
    const signetBand = this.makeMesh(signetBandGeo, 'gold');
    signetBand.scale.set(0.98, 1.0, 1.06);

    const signetBezelGeo = this.trackGeo(new THREE.CylinderGeometry(0.0052, 0.0058, 0.0028, 18).rotateX(Math.PI / 2));
    const signetBezel = this.makeMesh(signetBezelGeo, 'gold');
    signetBezel.position.set(0, 0, 0.0108);
    signetBezel.scale.set(0.86, 1.15, 1);

    const emeraldGeo = this.trackGeo(new THREE.CylinderGeometry(0.0036, 0.0044, 0.0019, 8).rotateX(Math.PI / 2));
    const emeraldStone = this.makeMesh(emeraldGeo, 'emerald');
    emeraldStone.position.set(0, 0, 0.0122);
    emeraldStone.scale.set(0.84, 1.12, 1);

    this.signetRingGroup.add(signetBand, signetBezel, emeraldStone);

    const jadeBandGeo = this.trackGeo(new THREE.TorusGeometry(0.0103, 0.00235, 16, 28).rotateX(Math.PI / 2));
    const jadeBand = this.makeMesh(jadeBandGeo, 'jade');
    jadeBand.scale.set(0.98, 1.0, 1.06);
    this.jadeRingGroup.add(jadeBand);
  }

  private buildCigarette(): void {
    const r = 0.00385;
    const filterGeo = this.trackGeo(new THREE.CylinderGeometry(r, r * 0.98, 0.024, 16));
    const filterMesh = this.makeMesh(filterGeo, 'cigFilter');
    filterMesh.position.y = -0.008;
    this.cigFilterMesh = filterMesh;

    const seamGeo = this.trackGeo(new THREE.CylinderGeometry(r * 1.015, r * 1.015, 0.0018, 16));
    const seamMesh = this.makeMesh(seamGeo, 'cigBand');
    seamMesh.position.y = 0.0048;

    const paperGeo = this.trackGeo(new THREE.CylinderGeometry(r * 0.99, r, 0.044, 16));
    const paperMesh = this.makeMesh(paperGeo, 'cigPaper');
    paperMesh.position.y = 0.0277;
    this.cigPaperMesh = paperMesh;

    const charGeo = this.trackGeo(new THREE.CylinderGeometry(r * 0.96, r * 0.985, 0.0022, 16));
    const charMesh = this.makeMesh(charGeo, 'cigChar');
    charMesh.position.y = 0.0507;
    this.cigCharMesh = charMesh;

    const ashGeo = this.trackGeo(new THREE.CylinderGeometry(r * 0.88, r * 0.96, 0.0085, 16));
    const ashMesh = this.makeMesh(ashGeo, 'cigAsh');
    ashMesh.position.y = 0.056;
    this.cigAshMesh = ashMesh;

    const emberOuterGeo = this.trackGeo(new THREE.CylinderGeometry(r * 0.42, r * 0.86, 0.0046, 16));
    const emberOuter = this.makeMesh(emberOuterGeo, 'cigEmberOuter', undefined, false);
    emberOuter.position.y = 0.0622;
    this.cigEmberOuter = emberOuter;

    const emberCoreGeo = this.trackGeo(new THREE.SphereGeometry(r * 0.56, 12, 10));
    const emberCore = this.makeMesh(emberCoreGeo, 'cigEmberCore', undefined, false);
    emberCore.position.y = 0.0636;
    emberCore.scale.set(1, 0.72, 1);
    this.cigEmberCore = emberCore;

    this.emberTip.position.set(0, 0.0648, 0);
    this.cigaretteGroup.add(
      filterMesh,
      seamMesh,
      paperMesh,
      charMesh,
      ashMesh,
      emberOuter,
      emberCore,
      this.emberTip,
    );
  }

  private buildMechanicalRests(): void {
    const crossHeadGeo = this.trackGeo(createCrossRestHeadGeometry());
    const spiderHeadGeo = this.trackGeo(createSpiderRestHeadGeometry());
    const ferruleGeo = this.trackGeo(createBrassFerruleGeometry());
    const shaftGeo = this.trackGeo(createRestShaftGeometry());
    const buttGeo = this.trackGeo(createRestButtCapGeometry());
    const footGeo = this.trackGeo(new THREE.BoxGeometry(0.015, 0.0048, 0.017));

    const crossHeadMesh = this.makeMesh(crossHeadGeo, 'restBrass');
    const crossFootL = this.makeMesh(footGeo, 'restFoot');
    crossFootL.position.set(0, 0.0024, -0.038);
    const crossFootR = this.makeMesh(footGeo, 'restFoot');
    crossFootR.position.set(0, 0.0024, 0.038);
    this.crossHeadGroup.add(crossHeadMesh, crossFootL, crossFootR);

    const crossFerrule = this.makeMesh(ferruleGeo, 'restBrass');
    const crossShaft = this.makeMesh(shaftGeo, 'restWood');
    const crossButt = this.makeMesh(buttGeo, 'restButt');
    this.crossShaftPivot.add(crossFerrule, crossShaft, crossButt);
    this.crossRestGroup.add(this.crossHeadGroup, this.crossShaftPivot);

    const spiderHeadMesh = this.makeMesh(spiderHeadGeo, 'restBrass');
    const spiderFootL = this.makeMesh(footGeo, 'restFoot');
    spiderFootL.position.set(0, 0.0024, -0.0565);
    const spiderFootR = this.makeMesh(footGeo, 'restFoot');
    spiderFootR.position.set(0, 0.0024, 0.0565);
    this.spiderHeadGroup.add(spiderHeadMesh, spiderFootL, spiderFootR);

    const spiderFerrule = this.makeMesh(ferruleGeo, 'restBrass');
    const spiderShaft = this.makeMesh(shaftGeo, 'restWood');
    const spiderButt = this.makeMesh(buttGeo, 'restButt');
    this.spiderShaftPivot.add(spiderFerrule, spiderShaft, spiderButt);
    this.spiderRestGroup.add(this.spiderHeadGroup, this.spiderShaftPivot);

    this.restRoot.add(this.crossRestGroup, this.spiderRestGroup);
  }

  private addressMechanicalRest(posture: BridgePosture, h: number, sr: number): void {
    const isSpider = posture === 'rest-spider';
    this.crossRestGroup.visible = !isSpider;
    this.spiderRestGroup.visible = isSpider;

    const cradleFloorY = Math.max(0.009, h - 0.0012);
    const zScale = Math.max(1, (sr + 0.0028) / 0.0092);

    if (!isSpider) {
      const yScale = THREE.MathUtils.clamp(cradleFloorY / CROSS_REST_REF_H, 0.42, 1.85);
      this.crossHeadGroup.scale.set(1, yScale, zScale);

      const socketY = THREE.MathUtils.clamp(h - 0.0080, 0.0062, Math.max(0.0062, cradleFloorY - 0.0064));
      this.crossShaftPivot.position.set(-0.004, socketY, 0);
      const pitch = THREE.MathUtils.clamp((0.052 - socketY) / REST_SHAFT_LEN, -0.008, 0.028);
      this.crossShaftPivot.rotation.set(0, -0.175, -pitch);
      return;
    }

    const yScale = THREE.MathUtils.clamp(cradleFloorY / SPIDER_REST_REF_H, 0.28, 1.95);
    this.spiderHeadGroup.scale.set(1, yScale, zScale);

    const socketY = THREE.MathUtils.clamp(h - 0.0082, 0.0062, Math.max(0.0062, cradleFloorY - 0.0055));
    this.spiderShaftPivot.position.set(-0.004, socketY, 0);
    const targetButtY = Math.max(0.058, socketY * 0.88);
    const pitch = THREE.MathUtils.clamp((targetButtY - socketY) / REST_SHAFT_LEN, -0.012, 0.028);
    this.spiderShaftPivot.rotation.set(0, -0.175, -pitch);
  }

  private buildSmokePool(): void {
    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.smokeTexture,
        color: 0xd9dfe7,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 6;
      this.smokeGroup.add(sprite);
      this.smokePool.push({
        sprite,
        material,
        active: false,
        age: 0,
        maxLife: 1.9,
        vx: 0,
        vy: 0.1,
        vz: 0,
        phase1: 0,
        phase2: 0,
        freq1: 2.1,
        freq2: 3.9,
        startScale: 0.008,
        endScale: 0.055,
        rotSpeed: 0,
        maxOpacity: 0.14,
      });
    }
  }

  private spawnSmokePuff(): void {
    if (!this.hasPlacedEmber) return;
    const puff = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % SMOKE_POOL_SIZE;

    puff.active = true;
    puff.age = 0;
    puff.maxLife = 1.75 + Math.random() * 0.45;
    puff.vx = (Math.random() - 0.5) * 0.014;
    puff.vy = 0.085 + Math.random() * 0.04;
    puff.vz = (Math.random() - 0.5) * 0.014;
    puff.phase1 = Math.random() * Math.PI * 2;
    puff.phase2 = Math.random() * Math.PI * 2;
    puff.freq1 = 1.8 + Math.random() * 0.9;
    puff.freq2 = 3.4 + Math.random() * 1.4;
    puff.startScale = 0.007 + Math.random() * 0.004;
    puff.endScale = 0.044 + Math.random() * 0.024;
    puff.rotSpeed = (Math.random() - 0.5) * 0.85;
    puff.maxOpacity = 0.11 + Math.random() * 0.055;

    puff.sprite.position.set(
      this.tmpEmberWorld.x + (Math.random() - 0.5) * 0.0018,
      this.tmpEmberWorld.y + 0.0008 + Math.random() * 0.0014,
      this.tmpEmberWorld.z + (Math.random() - 0.5) * 0.0018,
    );
    puff.sprite.scale.set(puff.startScale, puff.startScale, 1);
    puff.material.rotation = Math.random() * Math.PI * 2;
    puff.material.opacity = 0;
    puff.sprite.visible = true;
  }

  private clearSmoke(): void {
    this.smokeSpawnAccum = 0;
    for (const puff of this.smokePool) {
      puff.active = false;
      puff.age = 0;
      puff.material.opacity = 0;
      puff.sprite.visible = false;
    }
  }
}
