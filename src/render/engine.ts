// Renderer and post-processing: HDR multisampled target, bloom on the lamps and highlights, filmic tone
// mapping. Quality presets trade resolution, anti-aliasing and shadow detail.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';
export type MaterialTier = 'fast' | 'standard' | 'physical';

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
    pixelRatio: 0.75, samples: 0, bloom: false, shadow: 0, shadowLamps: 0,
    activeLamps: 2, wallLights: false, materialTier: 'fast', envMapSize: 0, backdropBlur: false, textureScale: 0.5,
  },
  medium: {
    pixelRatio: 1.0, samples: 0, bloom: false, shadow: 1024, shadowLamps: 1,
    activeLamps: 3, wallLights: false, materialTier: 'standard', envMapSize: 128, backdropBlur: true, textureScale: 0.5,
  },
  high: {
    pixelRatio: 1.5, samples: 4, bloom: true, shadow: 2048, shadowLamps: 2,
    activeLamps: 6, wallLights: true, materialTier: 'physical', envMapSize: 256, backdropBlur: true, textureScale: 1,
  },
  ultra: {
    pixelRatio: 2.0, samples: 4, bloom: true, shadow: 2048, shadowLamps: 4,
    activeLamps: 6, wallLights: true, materialTier: 'physical', envMapSize: 512, backdropBlur: true, textureScale: 1,
  },
};

/** Probes the GPU renderer string and hardware concurrency/memory to pick a smooth default quality preset. */
export function detectRecommendedQuality(): QualityName {
  let renderer = '';
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const gl = (c.getContext('webgl2', { failIfMajorPerformanceCaveat: false })
      ?? c.getContext('webgl', { failIfMajorPerformanceCaveat: false })) as
      | WebGLRenderingContext
      | WebGL2RenderingContext
      | null;
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;
      renderer = String(unmasked || gl.getParameter(gl.RENDERER) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
  }

  const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 0) : 0;
  const mem = typeof navigator !== 'undefined' ? ((navigator as { deviceMemory?: number }).deviceMemory ?? 0) : 0;
  const coarsePointer = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);

  if (
    /swiftshader|llvmpipe|software|basic render|warp|offscreen|mesa/i.test(renderer)
    || (cores > 0 && cores <= 4)
    || (mem > 0 && mem <= 3)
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
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private contextLost = false;
  private contextListener: ((lost: boolean) => void) | null = null;

  constructor(canvas: HTMLCanvasElement, antialias = false, powerPreference?: WebGLPowerPreference) {
    this.canvas = canvas;
    const coarsePointer = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    const pref: WebGLPowerPreference = powerPreference ?? (coarsePointer ? 'default' : 'high-performance');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias, powerPreference: pref, stencil: false });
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

  get isContextLost(): boolean {
    return this.contextLost;
  }

  /** Flags shadow maps to re-render on the next frame (autoUpdate is disabled for static frames). */
  markShadowsDirty(): void {
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Sets what is drawn and (re)builds the post-processing chain for the current quality. */
  setup(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.scene = scene;
    this.camera = camera;
    this.composer?.dispose();
    this.composer = null;
    const q = this.quality;
    this.renderer.shadowMap.enabled = q.shadowLamps > 0 && q.shadow > 0;
    if (q.bloom) {
      const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.samples });
      const composer = new EffectComposer(this.renderer, target);
      composer.addPass(new RenderPass(scene, camera));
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
    const dpr = window.devicePixelRatio || 1;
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
