import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';

import { BALL_R, BED_HEIGHT, CHALK_CUBE_SIZE, FLOOR_Y, WALL_SCONCE_SPOTS } from '../shared/constants.ts';
import { computeCueTipContact } from '../shared/cue.ts';
import { EV_POCKET, EV_POT } from '../shared/physics.ts';
import { TABLE_SPECS, VARIANTS } from '../shared/variants.ts';
import { SoundEngine } from '../src/audio/sound.ts';
import { ARMCHAIR_Z, SIDE_TABLE_XS } from '../shared/smartZones.ts';
import { disposeCueSurfaceMapCache } from '../src/render/cueMaps.ts';
import { CueView } from '../src/render/cueMesh.ts';
import { DisruptionEffects, MAX_STUBBED_BUTTS } from '../src/render/disruptionEffects.ts';
import { TableEffects } from '../src/render/effects.ts';
import { QUALITY } from '../src/render/engine.ts';
import type { MaterialTier, QualityName } from '../src/render/engine.ts';
import {
  SHADOW_FADE_CUTOFF,
  clamp,
  clamp01,
  decaySpringVec3,
  quatFromYAndHintX,
  quatFromYAndHintZ,
  solveTwoBoneIK,
} from '../src/render/kinematicsMath.ts';
import { ballMaterial, createMaterials, disposeMaterials } from '../src/render/materials.ts';
import {
  SHADER_COMPOSER_PATCHES_USERDATA_KEY,
  composeMaterialShader,
  getAppliedShaderPatches,
} from '../src/render/shaderComposer.ts';
import { buildTable, disposeTable } from '../src/render/tableMesh.ts';

function withFakeCanvas<T>(fn: () => T): T {
  const prevDoc = globalThis.document;
  const fakeDoc = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      let w = 0;
      let h = 0;
      return {
        get width() {
          return w;
        },
        set width(val: number) {
          w = val;
        },
        get height() {
          return h;
        },
        set height(val: number) {
          h = val;
        },
        getContext(kind: string) {
          if (kind !== '2d') return null;
          return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            textAlign: 'left',
            textBaseline: 'alphabetic',
            createLinearGradient() {
              return { addColorStop() {} };
            },
            createRadialGradient() {
              return { addColorStop() {} };
            },
            createImageData(iw: number, ih: number) {
              return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
            },
            getImageData(_sx: number, _sy: number, iw: number, ih: number) {
              return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
            },
            putImageData() {},
            fillRect() {},
            strokeRect() {},
            beginPath() {},
            closePath() {},
            moveTo() {},
            lineTo() {},
            arc() {},
            quadraticCurveTo() {},
            bezierCurveTo() {},
            roundRect() {},
            fill() {},
            stroke() {},
            save() {},
            restore() {},
            translate() {},
            rotate() {},
            fillText() {},
            measureText(t: string) {
              return { width: t.length * 16 };
            },
          };
        },
      };
    },
  };
  Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true, writable: true });
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true, writable: true });
    }
  }
}

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('composeMaterialShader chains hooks without clobbering, enforces patchId idempotency, and keeps program cache keys bounded', () => {
  const mat = new THREE.MeshStandardMaterial();
  const order: string[] = [];

  composeMaterialShader(mat, {
    patchId: 'lit-ibl',
    glslKey: { kind: 'lit', dampDown: false },
    apply: (shader) => {
      order.push('lit-ibl');
      shader.uniforms.uLit = { value: 1 };
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        '#include <common>\nuniform float uLit;',
      );
    },
  });

  // Re-applying identical patchId must be an idempotent no-op
  composeMaterialShader(mat, {
    patchId: 'lit-ibl',
    glslKey: { kind: 'lit', dampDown: true },
    apply: () => {
      order.push('lit-ibl-duplicate');
    },
  });

  // Chaining a second patch must preserve the first hook and cache key
  composeMaterialShader(mat, {
    patchId: 'bayer-dither',
    glslKey: { kind: 'bayerDither', tier: 'physical' },
    apply: (shader) => {
      order.push('bayer-dither');
      shader.uniforms.uFade = { value: 0.5 };
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        '#include <common>\nuniform float uFade;',
      );
    },
  });

  assert.equal(mat.customProgramCacheKey(), 'lit|bayer_physical');
  assert.deepEqual(getAppliedShaderPatches(mat), ['lit-ibl', 'bayer-dither']);
  assert.deepEqual(mat.userData[SHADER_COMPOSER_PATCHES_USERDATA_KEY], ['lit-ibl', 'bayer-dither']);

  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  assert.deepEqual(order, ['lit-ibl', 'bayer-dither']);
  assert.ok('uLit' in shader.uniforms && 'uFade' in shader.uniforms);
  assert.ok(shader.fragmentShader.includes('uniform float uLit;'));
  assert.ok(shader.fragmentShader.includes('uniform float uFade;'));

  // Cloned material has fresh Three.js prototype hooks, so composing on the clone must still attach cleanly.
  const cloned = mat.clone();
  let cloneRan = false;
  composeMaterialShader(cloned, {
    patchId: 'lit-ibl',
    glslKey: { kind: 'lit', dampDown: true },
    apply: () => {
      cloneRan = true;
    },
  });
  assert.equal(cloned.customProgramCacheKey(), 'litClamp');
  cloned.onBeforeCompile(
    { uniforms: {}, vertexShader: '', fragmentShader: '' } as unknown as THREE.WebGLProgramParametersWithUniforms,
    {} as THREE.WebGLRenderer,
  );
  assert.equal(cloneRan, true);
  mat.dispose();
  cloned.dispose();

  // Static check: src/render/materials.ts must route all hooks through composeMaterialShader
  const materialsSrc = readFileSync(new URL('../src/render/materials.ts', import.meta.url), 'utf8');
  assert.equal(
    /\.onBeforeCompile\s*=/.test(materialsSrc),
    false,
    'src/render/materials.ts must not assign .onBeforeCompile directly; use composeMaterialShader',
  );
  assert.equal(
    /\.customProgramCacheKey\s*=/.test(materialsSrc),
    false,
    'src/render/materials.ts must not assign .customProgramCacheKey directly; use composeMaterialShader',
  );

  // Bounded unique program cache keys per material tier across Materials + 22 balls + CueView
  withFakeCanvas(() => {
    disposeCueSurfaceMapCache();
    for (const tier of ['fast', 'standard', 'physical'] as readonly MaterialTier[]) {
      const mats = createMaterials(tier, tier === 'physical' ? 1 : 0.5, 'snookerGreen');
      const cue = new CueView(tier, tier === 'physical' ? 1 : 0.5, 'classic', 'room');
      const balls = Array.from({ length: 22 }, (_, i) => ballMaterial(i, tier));
      try {
        const ballKeys = new Set(balls.map((m) => m.customProgramCacheKey()));
        assert.equal(ballKeys.size, 1, `all 22 balls in tier=${tier} must share 1 cache key`);

        const allKeys = new Set<string>();
        for (const m of Object.values(mats)) {
          allKeys.add(m.customProgramCacheKey());
        }
        for (const m of cue.getEnvMaterials()) {
          allKeys.add(m.customProgramCacheKey());
        }
        for (const m of balls) {
          allKeys.add(m.customProgramCacheKey());
        }
        assert.ok(
          allKeys.size <= 10,
          `tier=${tier} produced too many unique program cache keys (${allKeys.size}): ${[...allKeys].join(', ')}`,
        );
      } finally {
        for (const m of balls) m.dispose();
        cue.dispose();
        disposeMaterials(mats);
      }
    }
    disposeCueSurfaceMapCache();
  });
});

test('buildTable enforces shadow-caster allowlist across low/medium/high/ultra (no rail chalk or non-budget casters)', () => {
  const ALLOWED_TABLE_CASTERS = new Set(['cushion', 'rail', 'leather', 'brass', 'body', 'joyGold', 'darkMetal']);
  const UNDER_TABLE_ONLY = new Set(['body', 'joyGold', 'darkMetal']);

  withFakeCanvas(() => {
    disposeCueSurfaceMapCache();
    for (const qName of ['low', 'medium', 'high', 'ultra'] as readonly QualityName[]) {
      const q = QUALITY[qName];
      const mats = createMaterials(q.materialTier, q.textureScale, 'snookerGreen');
      for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9]) {
        const table = buildTable(mats, spec);
        try {
          let sawRailChalk = false;
          table.traverse((obj) => {
            if (!(obj instanceof THREE.Mesh)) return;
            if (obj.name === 'railChalkCube' || obj.userData.role === 'railChalk') {
              sawRailChalk = true;
              assert.equal(obj.castShadow, false, `rail chalk must NEVER cast shadows (quality=${qName})`);
              return;
            }
            if (obj.castShadow) {
              const key = String(obj.userData.matKey ?? '');
              assert.ok(
                ALLOWED_TABLE_CASTERS.has(key),
                `unexpected table shadow caster matKey="${key}" name="${obj.name}" in quality=${qName}`,
              );
              if (UNDER_TABLE_ONLY.has(key)) {
                assert.equal(
                  obj.userData.underTableShadow,
                  true,
                  `under-table mesh "${key}" must carry underTableShadow=true for medium pruning`,
                );
              }
            }
          });
          assert.equal(sawRailChalk, true, 'expected railChalkCube mesh in buildTable');
        } finally {
          disposeTable(table);
        }
      }
      disposeMaterials(mats);
    }
    disposeCueSurfaceMapCache();
  });
});

test('TableEffects and DisruptionEffects enforce NormalBlending, bloom-safe RGB bounds, deterministic RNG, canonical FLOOR_Y, and stubbedButts cap', () => {
  // Deterministic TableEffects particle emission with injected rng
  const fxA = new TableEffects(VARIANTS.snooker, makeSeededRng(42));
  const fxB = new TableEffects(VARIANTS.snooker, makeSeededRng(42));
  fxA.burstChalk(0, 0.03, 0, 1, 0, 5, true, 0xffffff);
  fxB.burstChalk(0, 0.03, 0, 1, 0, 5, true, 0xffffff);
  fxA.emitChalkRub(0.1, 0.05, 0, 0.2, 0.1, 0, 0xffffff, 8);
  fxB.emitChalkRub(0.1, 0.05, 0, 0.2, 0.1, 0, 0xffffff, 8);
  fxA.emitPocketChalkCloud(0.5, 0.02, 0.4, 0xffffff, 48, 1.0, 0.92);
  fxB.emitPocketChalkCloud(0.5, 0.02, 0.4, 0xffffff, 48, 1.0, 0.92);

  const pointsA = fxA.group.getObjectByName('chalk-dust-points') as THREE.Points | undefined;
  const pointsB = fxB.group.getObjectByName('chalk-dust-points') as THREE.Points | undefined;
  assert.ok(pointsA instanceof THREE.Points && pointsB instanceof THREE.Points);

  const chalkMat = pointsA.material as THREE.ShaderMaterial;
  assert.equal(
    chalkMat.blending,
    THREE.NormalBlending,
    'TableEffects particles must use NormalBlending (never AdditiveBlending)',
  );
  assert.notEqual(chalkMat.blending, THREE.AdditiveBlending);
  assert.equal(chalkMat.depthWrite, false);
  assert.equal(chalkMat.transparent, true);

  const posA = pointsA.geometry.getAttribute('position') as THREE.BufferAttribute;
  const posB = pointsB.geometry.getAttribute('position') as THREE.BufferAttribute;
  assert.deepEqual(Array.from(posA.array as Float32Array), Array.from(posB.array as Float32Array));

  const colA = pointsA.geometry.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < colA.array.length; i++) {
    const ch = (colA.array as Float32Array)[i];
    assert.ok(Number.isFinite(ch) && ch >= 0 && ch <= 0.9, `chalk RGB channel ${ch} exceeds bloom-safe bound 0.9`);
  }

  // DisruptionEffects smoke blending, RGB cap, canonical FLOOR_Y, and stubbedButts cap
  const disruption = new DisruptionEffects();
  try {
    const smokePoints = disruption.group.getObjectByName('smoke-plume-points') as THREE.Points | undefined;
    assert.ok(smokePoints instanceof THREE.Points);
    const smokeMat = smokePoints.material as THREE.ShaderMaterial;
    assert.equal(smokeMat.blending, THREE.NormalBlending, 'DisruptionEffects smoke must use NormalBlending');
    assert.notEqual(smokeMat.blending, THREE.AdditiveBlending);
    assert.equal(smokeMat.depthWrite, false);
    assert.equal(smokeMat.transparent, true);
    assert.ok(
      smokeMat.vertexShader.includes('min(vec3(0.88), color)'),
      'smoke vertex shader must clamp particle RGB below bloom threshold',
    );

    disruption.spawnSmokePlume({
      kind: 'smoke',
      seat: 1,
      targetBall: 1,
      pocketId: -1,
      standX: -1.5,
      standZ: 1.2,
      standYaw: 0,
      originX: -1.5,
      originY: 0.7,
      originZ: 1.2,
      dirX: 0.8,
      dirY: -0.2,
      dirZ: -0.56,
      targetX: 0,
      targetZ: 0,
      playerDirected: true,
      startedAtMs: 1000,
      animDurationSec: 2.35,
      cigaretteId: 'hongtashan',
      chalkColorHex: 0x2f6fb8,
      puffIndex: 1,
      puffsRemaining: 6,
      puffsTotal: 7,
      stubbedOut: false,
      durationSec: 6,
      opticalDepthCap: 1.0,
      drScale: 1.0,
      seed: 123,
      ts: 1000,
    });
    disruption.update(0.5, new THREE.Vector3(-2, 0.9, 0));

    const smokeColors = smokePoints.geometry.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < smokeColors.array.length; i++) {
      const ch = (smokeColors.array as Float32Array)[i];
      assert.ok(Number.isFinite(ch) && ch >= 0 && ch <= 0.9, `smoke RGB channel ${ch} exceeds bloom-safe bound`);
    }

    // Verify side-table ashtrays use canonical FLOOR_Y (-BED_HEIGHT === -0.86) and smartZones coordinates
    const expectedY = FLOOR_Y + 0.5775 + 0.009;
    assert.equal(FLOOR_Y, -BED_HEIGHT);
    const tray0 = disruption.group.getObjectByName('ashtray-0');
    const tray1 = disruption.group.getObjectByName('ashtray-1');
    assert.ok(tray0 && tray1);
    assert.ok(
      Math.abs(tray0.position.y - expectedY) < 1e-6,
      `ashtray-0 Y=${tray0.position.y} drifted from canonical FLOOR_Y=${FLOOR_Y} (expected ${expectedY})`,
    );
    assert.ok(Math.abs(tray0.position.x - (SIDE_TABLE_XS[0] + 0.05)) < 1e-6);
    assert.ok(Math.abs(tray1.position.x - (SIDE_TABLE_XS[1] - 0.05)) < 1e-6);
    assert.ok(Math.abs(tray0.position.z - (ARMCHAIR_Z + 0.05 - 0.03)) < 1e-6);

    // Verify stubbedButts cap prevents unbounded scene/memory growth
    for (let i = 0; i < MAX_STUBBED_BUTTS * 3; i++) {
      disruption.addStubbedButt(i, 'hongtashan');
    }
    assert.equal(disruption.getStubbedButtCount(), MAX_STUBBED_BUTTS);
    disruption.clearAshtrayButts();
    assert.equal(disruption.getStubbedButtCount(), 0);
  } finally {
    disruption.dispose();
  }
});

test('spatial constants, computeCueTipContact, and wallSconceLambert shader stay unified', () => {
  assert.equal(FLOOR_Y, -BED_HEIGHT);
  assert.equal(CHALK_CUBE_SIZE, 0.023);
  assert.equal(WALL_SCONCE_SPOTS.length, 4);

  // computeCueTipContact lies on the sphere of radius ballR around (cueX, ballR, cueZ)
  const elev = 0.22;
  const contact = computeCueTipContact(0.3, -0.4, 0.8, 0.6, Math.cos(elev), Math.sin(elev), 0.25, -0.3, BALL_R);
  assert.ok(contact);
  const offsetLen = Math.hypot(contact.rx, contact.ry, contact.rz);
  assert.ok(Math.abs(offsetLen - BALL_R) < 1e-12, `contact point must sit on ball sphere, got ${offsetLen}`);
  const dirLen = Math.hypot(contact.dirX, contact.dirY, contact.dirZ);
  assert.ok(Math.abs(dirLen - 1) < 1e-12);

  // wallSconceLambert derives GLSL coordinates directly from WALL_SCONCE_SPOTS
  withFakeCanvas(() => {
    disposeCueSurfaceMapCache();
    const mats = createMaterials('standard', 0.5, 'snookerGreen');
    try {
      const shader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: THREE.ShaderLib.lambert.vertexShader,
        fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
      };
      mats.wallpaper.onBeforeCompile(
        shader as unknown as THREE.WebGLProgramParametersWithUniforms,
        {} as THREE.WebGLRenderer,
      );
      for (const [sx, sy, sz] of WALL_SCONCE_SPOTS) {
        const expectedVec = `vec3(${sx.toFixed(4)}, ${sy.toFixed(4)}, ${sz.toFixed(4)})`;
        assert.ok(
          shader.fragmentShader.includes(expectedVec),
          `wallSconceLambert missing canonical sconce coord ${expectedVec}`,
        );
      }
    } finally {
      disposeMaterials(mats);
      disposeCueSurfaceMapCache();
    }
  });
});

test('kinematicsMath clamp, clamp01, IK, and basis helpers never propagate NaN', () => {
  assert.equal(SHADOW_FADE_CUTOFF, 0.72);

  assert.equal(clamp(Number.NaN, -1, 1), -1);
  assert.equal(clamp(Number.NEGATIVE_INFINITY, -1, 1), -1);
  assert.equal(clamp(Number.POSITIVE_INFINITY, -1, 1), 1);
  assert.equal(clamp(0.25, -1, 1), 0.25);
  assert.equal(clamp(Number.NaN, 5, 2), 2);

  assert.equal(clamp01(Number.NaN), 0);
  assert.equal(clamp01(Number.NEGATIVE_INFINITY), 0);
  assert.equal(clamp01(Number.POSITIVE_INFINITY), 1);
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(1.5), 1);
  assert.equal(clamp01(0.42), 0.42);

  const qZ = quatFromYAndHintZ(new THREE.Vector3(Number.NaN, 1, 0), new THREE.Vector3(0, 0, Number.NaN));
  assert.ok(Number.isFinite(qZ.x) && Number.isFinite(qZ.y) && Number.isFinite(qZ.z) && Number.isFinite(qZ.w));
  assert.ok(Math.abs(qZ.length() - 1) < 1e-6);

  const qX = quatFromYAndHintX(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Number.NaN, 0, 0));
  assert.ok(Number.isFinite(qX.x) && Number.isFinite(qX.y) && Number.isFinite(qX.z) && Number.isFinite(qX.w));
  assert.ok(Math.abs(qX.length() - 1) < 1e-6);

  const ik = solveTwoBoneIK(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(Number.NaN, 0.5, 0),
    0.3,
    0.28,
    new THREE.Vector3(0, 0, Number.NaN),
  );
  assert.ok(Number.isFinite(ik.mid.x) && Number.isFinite(ik.mid.y) && Number.isFinite(ik.mid.z));
  assert.ok(Number.isFinite(ik.end.x) && Number.isFinite(ik.end.y) && Number.isFinite(ik.end.z));

  const off = new THREE.Vector3(0.2, -0.1, 0.05);
  const vel = new THREE.Vector3(0.1, 0, -0.1);
  decaySpringVec3(off, vel, Number.NaN, Number.NaN);
  assert.ok(Number.isFinite(off.x) && Number.isFinite(off.y) && Number.isFinite(off.z));
});

test('SoundEngine.reset clears transient caches and attachContext stops/disconnects prior continuous loop nodes', () => {
  interface TrackedBufferSource {
    buffer: AudioBuffer | null;
    loop: boolean;
    started: number;
    stopped: number;
    disconnected: number;
    connect: () => void;
    disconnect: () => void;
    start: () => void;
    stop: () => void;
  }

  function makeMockAudioContext() {
    let currentTime = 1.0;
    const bufferSources: TrackedBufferSource[] = [];
    let oscillatorCount = 0;

    const makeParam = (initial = 0) => ({
      value: initial,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setTargetAtTime() {},
    });

    const ctx = {
      sampleRate: 48000,
      state: 'running' as AudioContextState,
      destination: {},
      get currentTime() {
        return currentTime;
      },
      set currentTime(t: number) {
        currentTime = t;
      },
      createDynamicsCompressor: () => ({
        threshold: makeParam(),
        knee: makeParam(),
        ratio: makeParam(),
        attack: makeParam(),
        release: makeParam(),
        connect() {},
        disconnect() {},
      }),
      createWaveShaper: () => ({
        curve: null,
        oversample: 'none',
        connect() {},
        disconnect() {},
      }),
      createGain: () => ({
        gain: makeParam(1),
        connect() {},
        disconnect() {},
      }),
      createConvolver: () => ({
        buffer: null,
        connect() {},
        disconnect() {},
      }),
      createBiquadFilter: () => ({
        type: 'lowpass',
        frequency: makeParam(1000),
        Q: makeParam(1),
        connect() {},
        disconnect() {},
      }),
      createStereoPanner: () => ({
        pan: makeParam(0),
        connect() {},
        disconnect() {},
      }),
      createOscillator: () => {
        oscillatorCount += 1;
        return {
          type: 'sine',
          frequency: makeParam(440),
          connect() {},
          disconnect() {},
          start() {},
          stop() {},
        };
      },
      createBuffer: (channels: number, length: number, sampleRate: number) => {
        const chans = Array.from({ length: channels }, () => new Float32Array(length));
        return {
          duration: length / sampleRate,
          getChannelData: (c: number) => chans[c],
        };
      },
      createBufferSource: () => {
        const node: TrackedBufferSource = {
          buffer: null,
          loop: false,
          started: 0,
          stopped: 0,
          disconnected: 0,
          connect() {},
          disconnect() {
            node.disconnected += 1;
          },
          start() {
            node.started += 1;
          },
          stop() {
            node.stopped += 1;
          },
        };
        bufferSources.push(node);
        return node;
      },
    };

    return {
      ctx: ctx as unknown as BaseAudioContext,
      setTime(t: number) {
        currentTime = t;
      },
      bufferSources,
      getOscillatorCount: () => oscillatorCount,
    };
  }

  const engine = new SoundEngine();
  const mock1 = makeMockAudioContext();
  engine.attachContext(mock1.ctx, { continuousLoops: true, offline: true, rng: makeSeededRng(7) });

  const firstLoops = mock1.bufferSources.filter((s) => s.loop);
  assert.equal(firstLoops.length, 2, 'attachContext(continuousLoops: true) starts rollSrc + ambSrc');
  assert.ok(firstLoops.every((s) => s.started === 1 && s.stopped === 0));

  // Re-attaching a new context must stop and disconnect the previous continuous loop nodes
  const mock2 = makeMockAudioContext();
  engine.attachContext(mock2.ctx, { continuousLoops: true, offline: true, rng: makeSeededRng(7) });
  assert.ok(
    firstLoops.every((s) => s.stopped === 1 && s.disconnected >= 1),
    'prior rollSrc and ambSrc must be stopped and disconnected on attachContext re-entry',
  );
  const secondLoops = mock2.bufferSources.filter((s) => s.loop);
  assert.equal(secondLoops.length, 2);
  assert.ok(secondLoops.every((s) => s.started === 1 && s.stopped === 0));

  // SoundEngine.reset() clears dry-tip warning throttle immediately
  mock2.setTime(2.0);
  const oscBefore = mock2.getOscillatorCount();
  engine.playDryTipWarn(0.8);
  assert.equal(mock2.getOscillatorCount(), oscBefore + 1);
  // Throttled within 0.45s
  mock2.setTime(2.1);
  engine.playDryTipWarn(0.8);
  assert.equal(mock2.getOscillatorCount(), oscBefore + 1, 'second dry-tip warn within 0.45s should throttle');
  // After reset(), warning fires immediately without waiting
  engine.reset();
  engine.playDryTipWarn(0.8);
  assert.equal(mock2.getOscillatorCount(), oscBefore + 2, 'reset() must clear dry-tip warn throttle');

  // EV_POCKET jaw bounce-outs are pruned cleanly after >0.35s and EV_POT still runs cleanly
  mock2.setTime(5.0);
  engine.playEvent({ t: 5.0, kind: EV_POCKET, a: 1, b: -1, speed: 3.0, x: 0, y: 0, z: 0 });
  engine.playEvent({ t: 5.0, kind: EV_POCKET, a: 2, b: -1, speed: 3.0, x: 0, y: 0, z: 0 });
  mock2.setTime(6.0);
  engine.playEvent({ t: 6.0, kind: EV_POCKET, a: 3, b: -1, speed: 1.5, x: 0, y: 0, z: 0 });
  engine.playEvent({ t: 6.05, kind: EV_POT, a: 3, b: 0, speed: 1.0, x: 0, y: 0, z: 0 });
  assert.ok(mock2.bufferSources.length > 2);
});
