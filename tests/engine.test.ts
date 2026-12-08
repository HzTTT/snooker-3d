import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

import {
  Engine,
  QUALITY,
  VIEWMODEL_LAYER,
  ViewmodelPass,
  renderOverlayPass,
  withRendererState,
} from '../src/render/engine.ts';

interface RenderCallSnapshot {
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  readonly background: THREE.Scene['background'];
  readonly autoClear: boolean;
  readonly renderTarget: THREE.WebGLRenderTarget | null;
  readonly clearColorHex: number;
  readonly clearAlpha: number;
  readonly shadowMapEnabled: boolean;
  readonly isViewmodelCamera: boolean;
}

interface MockCanvas {
  clientWidth: number;
  clientHeight: number;
  addEventListener: (event: string, cb: (ev: { preventDefault?: () => void }) => void) => void;
}

function createMockCanvas(width = 1280, height = 720): MockCanvas {
  const listeners = new Map<string, ((ev: { preventDefault?: () => void }) => void)[]>();
  return {
    clientWidth: width,
    clientHeight: height,
    addEventListener(event, cb) {
      const list = listeners.get(event) ?? [];
      list.push(cb);
      listeners.set(event, list);
    },
  };
}

function createMockRenderer(opts?: { throwOnViewmodelRender?: boolean }) {
  let pixelRatio = 1;
  let width = 800;
  let height = 600;
  let renderTarget: THREE.WebGLRenderTarget | null = null;
  const clearColor = new THREE.Color(0x112233);
  let clearAlpha = 0.75;
  const viewport = new THREE.Vector4(0, 0, 800, 600);
  const scissor = new THREE.Vector4(0, 0, 800, 600);
  let scissorTest = false;
  const calls: RenderCallSnapshot[] = [];
  const events: string[] = [];

  const mock = {
    autoClear: true,
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    outputColorSpace: THREE.SRGBColorSpace,
    shadowMap: {
      enabled: true,
      autoUpdate: true,
      needsUpdate: false,
      type: THREE.PCFShadowMap,
    },
    info: {
      autoReset: true,
      render: { calls: 0, triangles: 0 },
      reset() {
        this.render.calls = 0;
        this.render.triangles = 0;
      },
    },
    getPixelRatio() {
      return pixelRatio;
    },
    setPixelRatio(value: number) {
      pixelRatio = value;
      events.push(`setPixelRatio:${value}`);
    },
    getSize(target: THREE.Vector2) {
      return target.set(width, height);
    },
    setSize(w: number, h: number) {
      width = w;
      height = h;
      viewport.set(0, 0, w, h);
      scissor.set(0, 0, w, h);
      events.push(`setSize:${w}x${h}`);
    },
    getDrawingBufferSize(target: THREE.Vector2) {
      return target.set(Math.floor(width * pixelRatio), Math.floor(height * pixelRatio));
    },
    getRenderTarget() {
      return renderTarget;
    },
    setRenderTarget(target: THREE.WebGLRenderTarget | null) {
      renderTarget = target;
    },
    getClearColor(target: THREE.Color) {
      return target.copy(clearColor);
    },
    getClearAlpha() {
      return clearAlpha;
    },
    setClearColor(color: THREE.ColorRepresentation, alpha?: number) {
      clearColor.set(color);
      if (alpha !== undefined) clearAlpha = alpha;
    },
    getViewport(target: THREE.Vector4) {
      return target.copy(viewport);
    },
    setViewport(v: THREE.Vector4 | number, y?: number, w?: number, h?: number) {
      if (v instanceof THREE.Vector4) {
        viewport.copy(v);
      } else {
        viewport.set(v, y ?? 0, w ?? width, h ?? height);
      }
    },
    getScissor(target: THREE.Vector4) {
      return target.copy(scissor);
    },
    setScissor(v: THREE.Vector4 | number, y?: number, w?: number, h?: number) {
      if (v instanceof THREE.Vector4) {
        scissor.copy(v);
      } else {
        scissor.set(v, y ?? 0, w ?? width, h ?? height);
      }
    },
    getScissorTest() {
      return scissorTest;
    },
    setScissorTest(enabled: boolean) {
      scissorTest = enabled;
    },
    clear(color?: boolean, depth?: boolean, stencil?: boolean) {
      events.push(`clear:${Number(Boolean(color))}${Number(Boolean(depth))}${Number(Boolean(stencil))}`);
    },
    clearDepth() {
      events.push('clearDepth');
    },
    render(scene: THREE.Scene, camera: THREE.Camera) {
      const vmMask = new THREE.Layers();
      vmMask.set(VIEWMODEL_LAYER);
      const isViewmodelCamera = camera.layers.mask === vmMask.mask;
      calls.push({
        scene,
        camera,
        background: scene.background,
        autoClear: mock.autoClear,
        renderTarget,
        clearColorHex: clearColor.getHex(),
        clearAlpha,
        shadowMapEnabled: mock.shadowMap.enabled,
        isViewmodelCamera,
      });
      mock.info.render.calls += 1;
      mock.info.render.triangles += 10;
      events.push(isViewmodelCamera ? 'render:viewmodel' : 'render:pass');
      if (opts?.throwOnViewmodelRender && isViewmodelCamera) {
        throw new Error('simulated WebGL overlay failure');
      }
    },
  };

  return {
    renderer: mock as unknown as THREE.WebGLRenderer,
    calls,
    events,
  };
}

function withMockWindowDpr<T>(dpr: number, fn: () => T): T {
  const prevWin = (globalThis as { window?: unknown }).window;
  Object.defineProperty(globalThis, 'window', {
    value: {
      devicePixelRatio: dpr,
      matchMedia: () => ({ matches: false }),
    },
    configurable: true,
    writable: true,
  });
  try {
    return fn();
  } finally {
    if (prevWin === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { value: prevWin, configurable: true, writable: true });
    }
  }
}

test('non-composer Engine.render suppresses scene.background and autoClear during viewmodel overlay and restores state on normal and throwing renders', () => {
  withMockWindowDpr(1, () => {
    const bg = new THREE.Color(0x040404);
    const scene = new THREE.Scene();
    scene.background = bg;
    const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.02, 40);

    // Normal render
    const { renderer, calls, events } = createMockRenderer();
    const engine = new Engine(createMockCanvas() as unknown as HTMLCanvasElement, false, undefined, renderer);
    engine.quality = QUALITY.medium; // bloom: false -> non-composer path
    engine.setup(scene, camera);
    engine.setViewmodelState(true, 0);
    events.length = 0;

    engine.render();

    assert.equal(calls.length, 2, 'world pass + viewmodel overlay pass');
    assert.equal(calls[0].isViewmodelCamera, false);
    assert.equal(calls[0].background, bg, 'world pass keeps scene.background');
    assert.equal(calls[0].autoClear, true, 'world pass keeps autoClear = true');

    assert.equal(calls[1].isViewmodelCamera, true);
    assert.equal(calls[1].background, null, 'viewmodel overlay MUST clear scene.background to null');
    assert.equal(calls[1].autoClear, false, 'viewmodel overlay MUST set autoClear = false');
    assert.ok(
      events.indexOf('clearDepth') < events.indexOf('render:viewmodel'),
      'overlay must clear depth before rendering viewmodel',
    );
    assert.equal(scene.background, bg, 'scene.background must be restored after overlay');
    assert.equal(renderer.autoClear, true, 'renderer.autoClear must be restored after overlay');
    assert.equal(renderer.info.autoReset, true);

    // Throwing overlay render must still restore all state via finally
    const throwing = createMockRenderer({ throwOnViewmodelRender: true });
    const engineThrow = new Engine(
      createMockCanvas() as unknown as HTMLCanvasElement,
      false,
      undefined,
      throwing.renderer,
    );
    engineThrow.quality = QUALITY.medium;
    engineThrow.setup(scene, camera);
    engineThrow.setViewmodelState(true, 0);
    assert.throws(() => engineThrow.render(), /simulated WebGL overlay failure/);
    assert.equal(scene.background, bg, 'scene.background restored even after throw');
    assert.equal(throwing.renderer.autoClear, true, 'autoClear restored even after throw');
    assert.equal(throwing.renderer.getRenderTarget(), null, 'renderTarget restored even after throw');
    assert.equal(throwing.renderer.info.autoReset, true, 'renderer.info.autoReset restored after throw');
  });
});

test('composer Engine.render and ViewmodelPass clear scene.background and autoClear on overlay and restore all state even on throw', () => {
  withMockWindowDpr(1.5, () => {
    const bg = new THREE.Color(0x040404);
    const scene = new THREE.Scene();
    scene.background = bg;
    const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.02, 40);

    // Full composer pipeline (QUALITY.high -> bloom: true -> RenderPass + ViewmodelPass + UnrealBloomPass + OutputPass)
    const { renderer, calls } = createMockRenderer();
    const engine = new Engine(createMockCanvas() as unknown as HTMLCanvasElement, false, undefined, renderer);
    engine.quality = QUALITY.high;
    engine.setup(scene, camera);
    engine.setViewmodelState(true, 0.25);

    engine.render();

    const vmCall = calls.find((c) => c.isViewmodelCamera);
    assert.ok(vmCall, 'composer pipeline must execute ViewmodelPass with viewmodel camera');
    assert.equal(vmCall.background, null, 'composer ViewmodelPass must render with scene.background === null');
    assert.equal(vmCall.autoClear, false, 'composer ViewmodelPass must render with autoClear === false');
    assert.ok(vmCall.renderTarget !== null, 'composer ViewmodelPass renders into offscreen vmTarget');
    assert.equal(vmCall.clearColorHex, 0x000000);
    assert.equal(vmCall.clearAlpha, 0);

    assert.equal(scene.background, bg, 'scene.background restored after composer frame');
    assert.equal(renderer.autoClear, true, 'autoClear restored after composer frame');
    assert.equal(renderer.getClearAlpha(), 0.75, 'clearAlpha restored after composer frame');
    const restoredColor = new THREE.Color();
    renderer.getClearColor(restoredColor);
    assert.equal(restoredColor.getHex(), 0x112233, 'clearColor restored after composer frame');

    // Direct ViewmodelPass throw test verifying full RAII restoration (including previous renderTarget)
    const throwing = createMockRenderer({ throwOnViewmodelRender: true });
    const prevTarget = new THREE.WebGLRenderTarget(16, 16);
    const writeBuf = new THREE.WebGLRenderTarget(16, 16);
    const readBuf = new THREE.WebGLRenderTarget(16, 16);
    const vmCam = new THREE.PerspectiveCamera(46, 16 / 9, 0.01, 4.5);
    vmCam.layers.set(VIEWMODEL_LAYER);
    const pass = new ViewmodelPass(
      0,
      () => true,
      () => scene,
      () => vmCam,
    );
    throwing.renderer.setRenderTarget(prevTarget);
    throwing.renderer.autoClear = true;
    throwing.renderer.shadowMap.enabled = true;

    try {
      assert.throws(() => pass.render(throwing.renderer, writeBuf, readBuf), /simulated WebGL overlay failure/);
      assert.equal(scene.background, bg, 'ViewmodelPass restores scene.background on throw');
      assert.equal(throwing.renderer.autoClear, true, 'ViewmodelPass restores autoClear on throw');
      assert.equal(
        throwing.renderer.getRenderTarget(),
        prevTarget,
        'ViewmodelPass restores prior renderTarget on throw',
      );
      assert.equal(throwing.renderer.getClearAlpha(), 0.75, 'ViewmodelPass restores clearAlpha on throw');
      assert.equal(throwing.renderer.shadowMap.enabled, true, 'ViewmodelPass restores shadowMap.enabled on throw');
      const cAfter = new THREE.Color();
      throwing.renderer.getClearColor(cAfter);
      assert.equal(cAfter.getHex(), 0x112233, 'ViewmodelPass restores clearColor on throw');
    } finally {
      pass.dispose();
      prevTarget.dispose();
      writeBuf.dispose();
      readBuf.dispose();
    }
  });
});

test('withRendererState and renderOverlayPass restore all WebGLRenderer and Scene state on normal and throwing paths', () => {
  const { renderer } = createMockRenderer();
  const scene = new THREE.Scene();
  const bg = new THREE.Color(0xabcdef);
  scene.background = bg;
  const targetA = new THREE.WebGLRenderTarget(8, 8);
  const targetB = new THREE.WebGLRenderTarget(8, 8);
  renderer.setRenderTarget(targetA);
  renderer.setClearColor(0x224466, 0.5);
  renderer.shadowMap.enabled = true;
  renderer.autoClear = true;
  renderer.setScissorTest(true);

  try {
    assert.throws(() => {
      withRendererState(
        renderer,
        scene,
        {
          background: null,
          autoClear: false,
          renderTarget: targetB,
          clearColor: 0x000000,
          clearAlpha: 0,
          shadowMapEnabled: false,
          scissorTest: false,
        },
        () => {
          assert.equal(scene.background, null);
          assert.equal(renderer.autoClear, false);
          assert.equal(renderer.getRenderTarget(), targetB);
          assert.equal(renderer.getClearAlpha(), 0);
          assert.equal(renderer.shadowMap.enabled, false);
          assert.equal(renderer.getScissorTest(), false);
          throw new Error('boom');
        },
      );
    }, /boom/);

    assert.equal(scene.background, bg);
    assert.equal(renderer.autoClear, true);
    assert.equal(renderer.getRenderTarget(), targetA);
    assert.equal(renderer.getClearAlpha(), 0.5);
    assert.equal(renderer.shadowMap.enabled, true);
    assert.equal(renderer.getScissorTest(), true);
    const col = new THREE.Color();
    renderer.getClearColor(col);
    assert.equal(col.getHex(), 0x224466);

    const cam = new THREE.PerspectiveCamera(46, 1, 0.01, 5);
    cam.layers.set(VIEWMODEL_LAYER);
    renderOverlayPass(renderer, scene, cam);
    assert.equal(scene.background, bg);
    assert.equal(renderer.autoClear, true);
    assert.equal(renderer.getRenderTarget(), targetA);
  } finally {
    targetA.dispose();
    targetB.dispose();
  }
});

test('Engine.onResize notifies subscribers after DPR updates on both setup() and resize()', () => {
  const { renderer } = createMockRenderer();
  const canvas = createMockCanvas(1000, 500);
  const engine = new Engine(canvas as unknown as HTMLCanvasElement, false, undefined, renderer);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(54, 1, 0.02, 40);

  const notifications: { dpr: number; w: number; h: number; rendererDprAtCall: number }[] = [];
  const unsub = engine.onResize((dpr, w, h) => {
    notifications.push({
      dpr,
      w,
      h,
      rendererDprAtCall: renderer.getPixelRatio(),
    });
  });

  withMockWindowDpr(2, () => {
    engine.quality = QUALITY.high; // cap pixelRatio at 1.5
    engine.setup(scene, camera);
    assert.equal(notifications.length, 1, 'setup() must notify onResize listeners');
    assert.deepEqual(notifications[0], { dpr: 1.5, w: 1000, h: 500, rendererDprAtCall: 1.5 });

    canvas.clientWidth = 1600;
    canvas.clientHeight = 900;
    engine.quality = QUALITY.ultra; // cap pixelRatio at 2.0
    engine.resize();
    assert.equal(notifications.length, 2, 'resize() must notify onResize listeners after DPR update');
    assert.deepEqual(notifications[1], { dpr: 2.0, w: 1600, h: 900, rendererDprAtCall: 2.0 });

    unsub();
    engine.resize();
    assert.equal(notifications.length, 2, 'unsubscribed listener must not fire again');
  });
});
