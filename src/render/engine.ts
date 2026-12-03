// Renderer and post-processing: HDR multisampled target, bloom on the lamps and highlights, filmic tone
// mapping. Quality presets trade resolution, anti-aliasing and shadow detail.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  /** Upper limit for the device pixel ratio. */
  pixelRatio: number;
  /** MSAA samples of the HDR target. */
  samples: number;
  /** Shadow map size of each table lamp. */
  shadow: number;
  /** How many of the six lamps cast shadows. */
  shadowLamps: number;
  bloom: boolean;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { pixelRatio: 1, samples: 0, shadow: 1024, shadowLamps: 2, bloom: false },
  medium: { pixelRatio: 1.25, samples: 4, shadow: 2048, shadowLamps: 4, bloom: true },
  high: { pixelRatio: 1.5, samples: 4, shadow: 2048, shadowLamps: 6, bloom: true },
  ultra: { pixelRatio: 2, samples: 8, shadow: 4096, shadowLamps: 6, bloom: true },
};

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  quality: Quality = QUALITY.high;
  private composer: EffectComposer | null = null;
  private readonly canvas: HTMLCanvasElement;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  /** Sets what is drawn and (re)builds the post-processing chain for the current quality. */
  setup(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.scene = scene;
    this.camera = camera;
    this.composer?.dispose();
    const q = this.quality;
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.samples });
    const composer = new EffectComposer(this.renderer, target);
    composer.addPass(new RenderPass(scene, camera));
    if (q.bloom) composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.11, 0.28, 1.35));
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.resize();
  }

  resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio);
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
    this.composer?.render();
  }

  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }
}
