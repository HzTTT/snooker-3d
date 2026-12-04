import * as THREE from 'three';

import { CUE_LENGTH } from '../../shared/cue.ts';
import { CUE_STYLES } from '../../shared/progression.ts';
import type { CueStyleId, CueVisualPattern } from '../../shared/progression.ts';
import { CueView } from './cueMesh.ts';
import type { MaterialTier } from './engine.ts';

export type CuePreviewMap = Readonly<Partial<Record<CueStyleId, string>>>;

export interface CuePreviewConfig {
  readonly width: number;
  readonly height: number;
  readonly previewTier: Exclude<MaterialTier, 'fast'>;
  readonly previewScale: 0.5 | 1;
  readonly envSize: number;
}

export interface CuePreviewFrustum {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly halfW: number;
  readonly halfH: number;
}

export const PREVIEW_CAMERA_POS = [0, 0.16, 1.55] as const;
export const PREVIEW_RADIAL_SCALE = 3.0;
export const PREVIEW_TONE_EXPOSURE = 1.08;

const STUDIO_WALL_COLOR = 0x0d1014;

export function resolveCuePreviewConfig(tier: MaterialTier, _textureScale: 0.5 | 1): CuePreviewConfig {
  if (tier === 'physical') {
    return {
      width: 800,
      height: 112,
      previewTier: 'physical',
      previewScale: 1,
      envSize: 256,
    };
  }
  if (tier === 'standard') {
    return {
      width: 640,
      height: 90,
      previewTier: 'standard',
      previewScale: 0.5,
      envSize: 128,
    };
  }
  return {
    width: 512,
    height: 72,
    previewTier: 'standard',
    previewScale: 0.5,
    envSize: 64,
  };
}

export function computeCuePreviewFrustum(width: number, height: number): CuePreviewFrustum {
  const halfW = CUE_LENGTH * 0.525;
  const aspect = Math.max(1, width) / Math.max(1, height);
  const halfH = halfW / aspect;
  return {
    left: -halfW,
    right: halfW,
    top: halfH,
    bottom: -halfH,
    halfW,
    halfH,
  };
}

/**
 * Computes cue local Y rotation so a splice chevron peak (and ivory6 diamond inlay)
 * faces dead-center toward the studio camera at (0, camY, camZ) after pivot Z = -PI/2.
 */
export function computeCuePreviewRollAngle(
  pattern: CueVisualPattern,
  camY: number = PREVIEW_CAMERA_POS[1],
  camZ: number = PREVIEW_CAMERA_POS[2],
): number {
  const alphaCam = Math.atan2(camY, camZ);
  switch (pattern) {
    case 'ash4':
    case 'maple4':
    case 'rosewood4':
      return -Math.PI * 0.25 - alphaCam;
    case 'ivory6':
    case 'imperial6':
      return -(Math.PI / 6) - alphaCam;
    case 'carbon':
      return -alphaCam;
  }
}

export function flipRgbaRowsVertically(
  src: Uint8Array,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
): void {
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    const srcOff = (height - 1 - y) * rowBytes;
    const dstOff = y * rowBytes;
    dst.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
}

function rrtAndOdtFitChannel(v: number): number {
  const a = v * (v + 0.0245786) - 0.000090537;
  const b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

function linearToSrgbChannel(c: number): number {
  const clamped = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * (clamped ** (1 / 2.4)) - 0.055;
}

/**
 * CPU reference mirror of the Pass 2 ACESFilmic + unpremultiply + exact sRGB shader.
 * Takes premultiplied linear HDR RGBA and returns straight sRGB RGBA in [0, 1].
 */
export function acesFilmicTonemapAndSrgb(
  r: number,
  g: number,
  b: number,
  a: number,
  exposure: number = PREVIEW_TONE_EXPOSURE,
): [number, number, number, number] {
  const alpha = a <= 0 ? 0 : a >= 1 ? 1 : a;
  if (alpha <= 1e-4) return [0, 0, 0, 0];

  const invA = 1 / Math.max(alpha, 1e-4);
  const scale = exposure / 0.6;
  const lr = Math.max(0, r * invA) * scale;
  const lg = Math.max(0, g * invA) * scale;
  const lb = Math.max(0, b * invA) * scale;

  const ir = 0.59719 * lr + 0.35458 * lg + 0.04823 * lb;
  const ig = 0.07600 * lr + 0.90834 * lg + 0.01566 * lb;
  const ib = 0.02840 * lr + 0.13383 * lg + 0.83777 * lb;

  const fr = rrtAndOdtFitChannel(ir);
  const fg = rrtAndOdtFitChannel(ig);
  const fb = rrtAndOdtFitChannel(ib);

  const or = Math.min(1, Math.max(0, 1.60475 * fr - 0.53108 * fg - 0.07367 * fb));
  const og = Math.min(1, Math.max(0, -0.10208 * fr + 1.10813 * fg - 0.00605 * fb));
  const ob = Math.min(1, Math.max(0, -0.00327 * fr - 0.07276 * fg + 1.07602 * fb));

  return [
    linearToSrgbChannel(or),
    linearToSrgbChannel(og),
    linearToSrgbChannel(ob),
    alpha,
  ];
}

const TONEMAP_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const TONEMAP_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uExposure;
varying vec2 vUv;

vec3 rrtAndOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmicToneMapping(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3( 1.60475, -0.10208, -0.00327),
    vec3(-0.53108,  1.10813, -0.07276),
    vec3(-0.07367, -0.00605,  1.07602)
  );
  color *= uExposure / 0.6;
  color = ACESInputMat * color;
  color = rrtAndOdtFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

vec3 linearToSrgb(vec3 c) {
  vec3 safe = max(c, vec3(0.0));
  return mix(
    12.92 * safe,
    1.055 * pow(safe, vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), safe)
  );
}

void main() {
  vec4 tex = texture2D(uMap, vUv);
  float a = clamp(tex.a, 0.0, 1.0);
  if (a <= 1e-4) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec3 lin = max(tex.rgb / max(a, 1e-4), vec3(0.0));
  vec3 mapped = acesFilmicToneMapping(lin);
  vec3 srgb = clamp(linearToSrgb(mapped), 0.0, 1.0);
  gl_FragColor = vec4(srgb, a);
}
`;

function supportsHalfFloatRenderTarget(renderer: THREE.WebGLRenderer): boolean {
  const caps = renderer.capabilities;
  const exts = renderer.extensions;
  if (!caps || !exts) return false;
  if (caps.isWebGL2) {
    return exts.has('EXT_color_buffer_float') || exts.has('EXT_color_buffer_half_float');
  }
  return exts.has('OES_texture_half_float') && exts.has('EXT_color_buffer_half_float');
}

function buildStudioPmrem(renderer: THREE.WebGLRenderer, size: number): THREE.WebGLRenderTarget {
  const studioScene = new THREE.Scene();
  studioScene.background = new THREE.Color(STUDIO_WALL_COLOR);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const roomGeo = new THREE.BoxGeometry(12, 8, 12);
  const roomMat = new THREE.MeshBasicMaterial({ color: STUDIO_WALL_COLOR, side: THREE.BackSide });
  geometries.push(roomGeo);
  materials.push(roomMat);
  studioScene.add(new THREE.Mesh(roomGeo, roomMat));

  const addLightCard = (
    w: number,
    h: number,
    pos: readonly [number, number, number],
    rgb: readonly [number, number, number],
    intensity: number,
  ): void => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(rgb[0], rgb[1], rgb[2]).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    geometries.push(geo);
    materials.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    studioScene.add(mesh);
  };

  addLightCard(9.6, 0.58, [0, 2.55, 1.75], [1.0, 0.96, 0.89], 4.4);
  addLightCard(9.2, 0.42, [0, 1.85, -2.35], [0.84, 0.91, 1.0], 2.8);
  addLightCard(8.6, 1.6, [0, -2.15, 1.45], [0.58, 0.46, 0.34], 1.1);
  addLightCard(1.6, 2.0, [4.2, 0.6, 1.6], [1.0, 0.94, 0.82], 2.4);

  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    return pmrem.fromScene(studioScene, 0, 0.02, 35, { size });
  } finally {
    pmrem.dispose();
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
  }
}

export class CuePreviewBaker {
  private readonly renderer: THREE.WebGLRenderer;
  private cache: CuePreviewMap = {};
  private cacheKey: string | null = null;
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchCtx: CanvasRenderingContext2D | null = null;
  private scratchImageData: ImageData | null = null;
  private scratchPixels: Uint8Array | null = null;
  private disposed = false;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
  }

  getCached(): CuePreviewMap {
    return this.cache;
  }

  invalidate(): void {
    this.cache = {};
    this.cacheKey = null;
  }

  dispose(): void {
    this.invalidate();
    this.scratchCanvas = null;
    this.scratchCtx = null;
    this.scratchImageData = null;
    this.scratchPixels = null;
    this.disposed = true;
  }

  ensureAll(tier: MaterialTier, textureScale: 0.5 | 1): CuePreviewMap {
    const key = `${tier}:${textureScale}`;
    if (this.cacheKey === key) return this.cache;
    if (this.disposed) return this.cache;

    const gl = this.renderer.getContext?.();
    if (gl?.isContextLost?.()) return this.cache;

    const cfg = resolveCuePreviewConfig(tier, textureScale);
    const scratch = this.acquireScratch(cfg.width, cfg.height);
    if (!scratch) return this.cache;

    const prevTarget = this.renderer.getRenderTarget();
    const prevClearColor = new THREE.Color();
    this.renderer.getClearColor(prevClearColor);
    const prevClearAlpha = this.renderer.getClearAlpha();
    const prevViewport = new THREE.Vector4();
    this.renderer.getViewport(prevViewport);
    const prevScissor = new THREE.Vector4();
    this.renderer.getScissor(prevScissor);
    const prevScissorTest = this.renderer.getScissorTest();
    const prevShadowEnabled = this.renderer.shadowMap.enabled;
    const prevAutoClear = this.renderer.autoClear;

    let studioEnv: THREE.WebGLRenderTarget | null = null;
    let hdrTarget: THREE.WebGLRenderTarget | null = null;
    let ldrTarget: THREE.WebGLRenderTarget | null = null;
    let cue: CueView | null = null;
    let quadGeo: THREE.PlaneGeometry | null = null;
    let quadMat: THREE.ShaderMaterial | null = null;

    try {
      studioEnv = buildStudioPmrem(this.renderer, cfg.envSize);

      const useHalfFloat = supportsHalfFloatRenderTarget(this.renderer);
      const isWebGL2 = Boolean(this.renderer.capabilities?.isWebGL2);
      const maxSamples = this.renderer.capabilities?.maxSamples ?? 4;
      const samples = useHalfFloat && isWebGL2 ? Math.min(4, maxSamples) : 0;

      hdrTarget = new THREE.WebGLRenderTarget(cfg.width, cfg.height, {
        type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
        samples,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        generateMipmaps: false,
      });

      ldrTarget = new THREE.WebGLRenderTarget(cfg.width, cfg.height, {
        type: THREE.UnsignedByteType,
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        generateMipmaps: false,
      });

      const previewScene = new THREE.Scene();

      const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.85);
      keyLight.position.set(0.4, 2.2, 2.6);
      const rimLight = new THREE.DirectionalLight(0xd8e8ff, 0.85);
      rimLight.position.set(-0.8, 1.9, -2.4);
      const bounceLight = new THREE.DirectionalLight(0xc99c68, 0.45);
      bounceLight.position.set(0.2, -1.8, 1.6);
      const hemiLight = new THREE.HemisphereLight(0xd8d2c6, 0x26201a, 0.35);
      previewScene.add(keyLight, rimLight, bounceLight, hemiLight);

      const pivot = new THREE.Group();
      pivot.rotation.z = -Math.PI / 2;
      pivot.position.set(CUE_LENGTH * 0.5, 0, 0);
      previewScene.add(pivot);

      cue = new CueView(cfg.previewTier, cfg.previewScale, 'classic', 'studio', PREVIEW_RADIAL_SCALE);
      cue.group.visible = true;
      pivot.add(cue.group);

      const frustum = computeCuePreviewFrustum(cfg.width, cfg.height);
      const camera = new THREE.OrthographicCamera(
        frustum.left,
        frustum.right,
        frustum.top,
        frustum.bottom,
        0.05,
        10,
      );
      camera.position.set(PREVIEW_CAMERA_POS[0], PREVIEW_CAMERA_POS[1], PREVIEW_CAMERA_POS[2]);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();

      const postScene = new THREE.Scene();
      const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      quadGeo = new THREE.PlaneGeometry(2, 2);
      quadMat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: hdrTarget.texture },
          uExposure: { value: PREVIEW_TONE_EXPOSURE },
        },
        vertexShader: TONEMAP_VERT,
        fragmentShader: TONEMAP_FRAG,
        depthTest: false,
        depthWrite: false,
        transparent: false,
        blending: THREE.NoBlending,
        toneMapped: false,
      });
      postScene.add(new THREE.Mesh(quadGeo, quadMat));

      this.renderer.shadowMap.enabled = false;
      this.renderer.autoClear = true;
      this.renderer.setScissorTest(false);

      const baked: Partial<Record<CueStyleId, string>> = {};
      for (const style of CUE_STYLES) {
        if (gl?.isContextLost?.()) return this.cache;
        cue.setStyle(style.id);
        cue.group.rotation.y = computeCuePreviewRollAngle(style.visual.pattern);
        for (const m of cue.getEnvMaterials()) {
          m.envMap = studioEnv.texture;
          m.needsUpdate = true;
        }

        this.renderer.setRenderTarget(hdrTarget);
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.clear(true, true, false);
        this.renderer.render(previewScene, camera);

        this.renderer.setRenderTarget(ldrTarget);
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.clear(true, false, false);
        this.renderer.render(postScene, postCamera);

        this.renderer.readRenderTargetPixels(ldrTarget, 0, 0, cfg.width, cfg.height, scratch.pixels);
        flipRgbaRowsVertically(scratch.pixels, scratch.imageData.data, cfg.width, cfg.height);
        scratch.ctx.putImageData(scratch.imageData, 0, 0);
        baked[style.id] = scratch.canvas.toDataURL('image/png');
      }

      if (!gl?.isContextLost?.()) {
        this.cache = baked;
        this.cacheKey = key;
      }
      return this.cache;
    } finally {
      cue?.dispose();
      studioEnv?.dispose();
      hdrTarget?.dispose();
      ldrTarget?.dispose();
      quadGeo?.dispose();
      quadMat?.dispose();

      this.renderer.setRenderTarget(prevTarget);
      this.renderer.setViewport(prevViewport);
      this.renderer.setScissor(prevScissor);
      this.renderer.setScissorTest(prevScissorTest);
      this.renderer.setClearColor(prevClearColor, prevClearAlpha);
      this.renderer.shadowMap.enabled = prevShadowEnabled;
      this.renderer.autoClear = prevAutoClear;
    }
  }

  private acquireScratch(
    width: number,
    height: number,
  ): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    imageData: ImageData;
    pixels: Uint8Array;
  } | null {
    if (typeof document === 'undefined') return null;
    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement('canvas');
    }
    const resized = this.scratchCanvas.width !== width || this.scratchCanvas.height !== height;
    if (resized) {
      this.scratchCanvas.width = width;
      this.scratchCanvas.height = height;
      this.scratchImageData = null;
      this.scratchPixels = null;
    }
    if (!this.scratchCtx) {
      this.scratchCtx = this.scratchCanvas.getContext('2d');
    }
    if (!this.scratchCtx) return null;
    if (!this.scratchImageData) {
      this.scratchImageData = this.scratchCtx.createImageData(width, height);
    }
    if (!this.scratchPixels) {
      this.scratchPixels = new Uint8Array(width * height * 4);
    }
    return {
      canvas: this.scratchCanvas,
      ctx: this.scratchCtx,
      imageData: this.scratchImageData,
      pixels: this.scratchPixels,
    };
  }
}
