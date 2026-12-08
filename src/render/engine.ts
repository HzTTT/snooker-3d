// Renderer and post-processing: HDR multisampled target, bloom on the lamps and highlights, filmic tone
// mapping. Quality presets trade resolution, anti-aliasing and shadow detail.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

import type { MaterialTier, QualityName } from '../../shared/renderTypes.ts';

export type { MaterialTier, QualityName };

export const VIEWMODEL_LAYER = 1;
const VIEWMODEL_FOV = 46;

export interface RendererStateOverrides {
  /** Override `scene.background` for the duration of `fn` (`null` suppresses full-screen background clear). */
  readonly background?: THREE.Color | THREE.Texture | THREE.CubeTexture | null;
  readonly autoClear?: boolean;
  readonly renderTarget?: THREE.WebGLRenderTarget | null;
  readonly clearColor?: THREE.ColorRepresentation;
  readonly clearAlpha?: number;
  readonly shadowMapEnabled?: boolean;
  readonly scissorTest?: boolean;
}

export interface OverlayPassOptions {
  readonly renderTarget?: THREE.WebGLRenderTarget | null;
  readonly clearColor?: THREE.ColorRepresentation;
  readonly clearAlpha?: number;
  /** Clear color buffer alongside depth buffer (for offscreen overlay targets). */
  readonly clearColorBuffer?: boolean;
}

export type EngineResizeListener = (dpr: number, width: number, height: number) => void;

/**
 * RAII guard for WebGLRenderer + Scene state mutations.
 * Captures and unconditionally restores `scene.background`, `autoClear`, `renderTarget`,
 * `clearColor`/`clearAlpha`, `shadowMap.enabled`, and (when supported) viewport/scissor state in `finally`.
 */
export function withRendererState<T>(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene | null,
  overrides: RendererStateOverrides,
  fn: () => T,
): T {
  const prevBg = scene ? scene.background : null;
  const prevAutoClear = renderer.autoClear;
  const prevRenderTarget = renderer.getRenderTarget();
  const prevClearColor = new THREE.Color();
  renderer.getClearColor(prevClearColor);
  const prevClearAlpha = renderer.getClearAlpha();
  const prevShadowEnabled = renderer.shadowMap.enabled;

  const hasViewport = typeof renderer.getViewport === 'function' && typeof renderer.setViewport === 'function';
  const hasScissor =
    typeof renderer.getScissor === 'function' &&
    typeof renderer.setScissor === 'function' &&
    typeof renderer.getScissorTest === 'function' &&
    typeof renderer.setScissorTest === 'function';
  const prevViewport = hasViewport ? new THREE.Vector4() : null;
  const prevScissor = hasScissor ? new THREE.Vector4() : null;
  let prevScissorTest = false;
  if (prevViewport) renderer.getViewport(prevViewport);
  if (prevScissor) {
    renderer.getScissor(prevScissor);
    prevScissorTest = renderer.getScissorTest();
  }

  try {
    if (scene && 'background' in overrides) {
      scene.background = overrides.background ?? null;
    }
    if (overrides.autoClear !== undefined) {
      renderer.autoClear = overrides.autoClear;
    }
    if ('renderTarget' in overrides) {
      renderer.setRenderTarget(overrides.renderTarget ?? null);
    }
    if (overrides.clearColor !== undefined || overrides.clearAlpha !== undefined) {
      renderer.setClearColor(overrides.clearColor ?? prevClearColor, overrides.clearAlpha ?? prevClearAlpha);
    }
    if (overrides.shadowMapEnabled !== undefined) {
      renderer.shadowMap.enabled = overrides.shadowMapEnabled;
    }
    if (overrides.scissorTest !== undefined && hasScissor) {
      renderer.setScissorTest(overrides.scissorTest);
    }
    return fn();
  } finally {
    if (scene) {
      scene.background = prevBg;
    }
    renderer.setRenderTarget(prevRenderTarget);
    if (prevViewport) {
      renderer.setViewport(prevViewport);
    }
    if (prevScissor) {
      renderer.setScissor(prevScissor);
      renderer.setScissorTest(prevScissorTest);
    }
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    renderer.shadowMap.enabled = prevShadowEnabled;
    renderer.autoClear = prevAutoClear;
  }
}

/**
 * Renders an overlay pass (e.g., first-person viewmodel) without wiping the underlying world framebuffer.
 * Always suppresses `scene.background = null`, sets `autoClear = false`, clears depth (and optional color),
 * and restores all renderer/scene state in `finally`.
 */
export function renderOverlayPass(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options?: OverlayPassOptions,
): void {
  const overrides: RendererStateOverrides = {
    background: null,
    autoClear: false,
    ...(options && 'renderTarget' in options ? { renderTarget: options.renderTarget } : {}),
    ...(options?.clearColor !== undefined ? { clearColor: options.clearColor } : {}),
    ...(options?.clearAlpha !== undefined ? { clearAlpha: options.clearAlpha } : {}),
  };
  withRendererState(renderer, scene, overrides, () => {
    if (options?.clearColorBuffer) {
      renderer.clear(true, true, false);
    } else {
      renderer.clearDepth();
    }
    renderer.render(scene, camera);
  });
}

const VIEWMODEL_COMPOSITE_SHADER = {
  uniforms: {
    tWorld: { value: null as THREE.Texture | null },
    tViewmodel: { value: null as THREE.Texture | null },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tWorld;
    uniform sampler2D tViewmodel;
    varying vec2 vUv;
    void main() {
      vec4 world = texture2D(tWorld, vUv);
      vec4 vm = texture2D(tViewmodel, vUv);
      gl_FragColor = vec4(world.rgb * (1.0 - vm.a) + vm.rgb, world.a);
    }
  `,
};

export class ViewmodelPass extends Pass {
  private readonly isActive: () => boolean;
  private readonly getScene: () => THREE.Scene | null;
  private readonly getViewmodelCamera: () => THREE.PerspectiveCamera;
  private readonly vmTarget: THREE.WebGLRenderTarget;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;

  constructor(
    samples: number,
    isActive: () => boolean,
    getScene: () => THREE.Scene | null,
    getViewmodelCamera: () => THREE.PerspectiveCamera,
  ) {
    super();
    this.needsSwap = false;
    this.isActive = isActive;
    this.getScene = getScene;
    this.getViewmodelCamera = getViewmodelCamera;
    this.vmTarget = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      samples,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(VIEWMODEL_COMPOSITE_SHADER.uniforms),
      vertexShader: VIEWMODEL_COMPOSITE_SHADER.vertexShader,
      fragmentShader: VIEWMODEL_COMPOSITE_SHADER.fragmentShader,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.fsQuad = new FullScreenQuad(this.compositeMat);
  }

  override setSize(width: number, height: number): void {
    this.vmTarget.setSize(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const scene = this.getScene();
    if (!this.isActive() || !scene) {
      this.needsSwap = false;
      return;
    }
    this.needsSwap = true;

    renderOverlayPass(renderer, scene, this.getViewmodelCamera(), {
      renderTarget: this.vmTarget,
      clearColor: 0x000000,
      clearAlpha: 0,
      clearColorBuffer: true,
    });

    withRendererState(
      renderer,
      null,
      {
        autoClear: false,
        renderTarget: this.renderToScreen ? null : writeBuffer,
      },
      () => {
        this.compositeMat.uniforms.tWorld.value = readBuffer.texture;
        this.compositeMat.uniforms.tViewmodel.value = this.vmTarget.texture;
        renderer.clear(true, false, false);
        this.fsQuad.render(renderer);
      },
    );
  }

  override dispose(): void {
    this.vmTarget.dispose();
    this.compositeMat.dispose();
    this.fsQuad.dispose();
  }
}

export interface Quality {
  /** Resolution scale (when < 1) or upper limit for devicePixelRatio (when >= 1). */
  pixelRatio: number;
  samples: number;
  bloom: boolean;
  shadow: number;
  shadowLamps: number;
  activeLamps: number;
  wallLights: boolean;
  materialTier: MaterialTier;
  envMapSize: number;
  backdropBlur: boolean;
  textureScale: 0.5 | 1;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: {
    pixelRatio: 0.75,
    samples: 0,
    bloom: false,
    shadow: 0,
    shadowLamps: 0,
    activeLamps: 2,
    wallLights: false,
    materialTier: 'fast',
    envMapSize: 0,
    backdropBlur: false,
    textureScale: 0.5,
  },
  medium: {
    pixelRatio: 1.0,
    samples: 0,
    bloom: false,
    shadow: 1024,
    shadowLamps: 1,
    activeLamps: 3,
    wallLights: false,
    materialTier: 'standard',
    envMapSize: 256,
    backdropBlur: true,
    textureScale: 0.5,
  },
  high: {
    pixelRatio: 1.5,
    samples: 4,
    bloom: true,
    shadow: 2048,
    shadowLamps: 2,
    activeLamps: 6,
    wallLights: true,
    materialTier: 'physical',
    envMapSize: 256,
    backdropBlur: true,
    textureScale: 1,
  },
  ultra: {
    pixelRatio: 2.0,
    samples: 4,
    bloom: true,
    shadow: 2048,
    shadowLamps: 4,
    activeLamps: 6,
    wallLights: true,
    materialTier: 'physical',
    envMapSize: 512,
    backdropBlur: true,
    textureScale: 1,
  },
};

/** Probes the GPU renderer string and hardware concurrency/memory to pick a smooth default quality preset. */
export function detectRecommendedQuality(): QualityName {
  let renderer = '';
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const gl = (c.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ??
      c.getContext('webgl', { failIfMajorPerformanceCaveat: false })) as
      | WebGLRenderingContext
      | WebGL2RenderingContext
      | null;
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;
      renderer = String(unmasked || gl.getParameter(gl.RENDERER) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {}

  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 0 : 0;
  const mem = typeof navigator !== 'undefined' ? ((navigator as { deviceMemory?: number }).deviceMemory ?? 0) : 0;
  const coarsePointer = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);

  if (
    /swiftshader|llvmpipe|software|basic render|warp|offscreen|mesa/i.test(renderer) ||
    (cores > 0 && cores <= 4) ||
    (mem > 0 && mem <= 3)
  ) {
    return 'low';
  }
  if (coarsePointer) {
    if (/intel.*(hd|uhd|gma)|powervr/i.test(renderer) || (mem > 0 && mem <= 4)) {
      return 'low';
    }
    return 'medium';
  }
  if (/intel.*(hd|uhd|gma)|mali|adreno|powervr/i.test(renderer) || (mem > 0 && mem <= 4)) {
    return 'low';
  }
  if (/rtx|gtx\s*(10[678]|16|20|30|40|50)|rx\s*[56789]|radeon\s*pro|apple\s*m[2-9]/i.test(renderer)) {
    return 'high';
  }
  return 'medium';
}

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  quality: Quality = QUALITY.medium;
  private composer: EffectComposer | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly viewmodelCamera = new THREE.PerspectiveCamera(VIEWMODEL_FOV, 1, 0.01, 4.5);
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private viewmodelActive = false;
  private viewmodelFovBlend = 0;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private contextLost = false;
  private contextListener: ((lost: boolean) => void) | null = null;
  private readonly resizeListeners = new Set<EngineResizeListener>();

  constructor(
    canvas: HTMLCanvasElement,
    antialias = false,
    powerPreference?: WebGLPowerPreference,
    renderer?: THREE.WebGLRenderer,
  ) {
    this.canvas = canvas;
    this.viewmodelCamera.layers.set(VIEWMODEL_LAYER);
    const coarsePointer = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    const pref: WebGLPowerPreference = powerPreference ?? (coarsePointer ? 'default' : 'high-performance');
    this.renderer = renderer ?? new THREE.WebGLRenderer({ canvas, antialias, powerPreference: pref, stencil: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.canvas.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      this.contextLost = true;
      this.contextListener?.(true);
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      if (this.scene && this.camera) {
        this.setup(this.scene, this.camera);
      }
      this.markShadowsDirty();
      this.contextListener?.(false);
    });
  }

  setContextListener(cb: ((lost: boolean) => void) | null): void {
    this.contextListener = cb;
  }

  /**
   * Registers a callback invoked whenever DPR or canvas dimensions update (`setup()` and `resize()`).
   * Returns an unsubscribe function.
   */
  onResize(listener: EngineResizeListener): () => void {
    this.resizeListeners.add(listener);
    return () => {
      this.resizeListeners.delete(listener);
    };
  }

  get isContextLost(): boolean {
    return this.contextLost;
  }

  setViewmodelState(active: boolean, fovBlend = 0): void {
    this.viewmodelActive = active;
    this.viewmodelFovBlend = Math.min(1, Math.max(0, Number.isFinite(fovBlend) ? fovBlend : 0));
  }

  private syncViewmodelCamera(): void {
    if (!this.camera) return;
    this.viewmodelCamera.position.copy(this.camera.position);
    this.viewmodelCamera.quaternion.copy(this.camera.quaternion);
    this.viewmodelCamera.aspect = this.camera.aspect;
    const baseFov =
      this.camera.aspect < 1
        ? Math.min(
            62,
            Math.round(VIEWMODEL_FOV * Math.pow(Math.min(2.25, 1 / Math.max(0.38, this.camera.aspect)), 0.42)),
          )
        : VIEWMODEL_FOV;
    this.viewmodelCamera.fov = THREE.MathUtils.lerp(baseFov, this.camera.fov, this.viewmodelFovBlend);
    this.viewmodelCamera.updateProjectionMatrix();
  }

  /** Flags shadow maps to re-render on the next frame (autoUpdate is disabled for static frames). */
  markShadowsDirty(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Sets what is drawn and (re)builds the post-processing chain for the current quality. */
  setup(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.scene = scene;
    this.camera = camera;
    camera.layers.set(0);
    this.composer?.dispose();
    this.composer = null;
    const q = this.quality;
    this.renderer.shadowMap.enabled = q.shadowLamps > 0 && q.shadow > 0;
    if (q.bloom) {
      const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.samples });
      const composer = new EffectComposer(this.renderer, target);
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass(
        new ViewmodelPass(
          q.samples,
          () => this.viewmodelActive,
          () => this.scene,
          () => {
            this.syncViewmodelCamera();
            return this.viewmodelCamera;
          },
        ),
      );
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.11, 0.28, 1.35));
      composer.addPass(new OutputPass());
      this.composer = composer;
    }
    this.resize();
    if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = true;
  }

  resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const coarsePointer = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    const q = this.quality;
    let ratio: number;
    if (q.pixelRatio < 1) {
      ratio = dpr >= 2 && coarsePointer ? 1.0 : Math.min(dpr, 1) * q.pixelRatio;
    } else {
      ratio = coarsePointer ? Math.min(dpr, q.pixelRatio, 1.5) : Math.min(dpr, q.pixelRatio);
    }
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(ratio);
    this.composer?.setSize(w, h);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    for (const listener of this.resizeListeners) {
      listener(ratio, w, h);
    }
  }

  render(): void {
    if (this.contextLost || !this.scene || !this.camera) return;
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    try {
      if (this.composer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
        if (this.viewmodelActive) {
          this.syncViewmodelCamera();
          renderOverlayPass(this.renderer, this.scene, this.viewmodelCamera);
        }
      }
      this.lastDrawCalls = this.renderer.info.render.calls;
      this.lastTriangles = this.renderer.info.render.triangles;
    } finally {
      this.renderer.info.autoReset = true;
    }
  }

  get drawCalls(): number {
    return this.lastDrawCalls;
  }

  get triangles(): number {
    return this.lastTriangles;
  }
}
