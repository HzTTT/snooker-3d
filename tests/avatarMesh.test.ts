import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';

import { ROOM_HX, ROOM_HZ } from '../shared/constants.ts';
import { World } from '../shared/physics.ts';
import type { PlayerInfo } from '../shared/protocol.ts';
import { TABLE_SPECS } from '../shared/variants.ts';
import type { ResolvedSeatMotion } from '../src/game/avatarMotion.ts';
import { CameraRig, computeBroadcastCamera, computeCameraFraming } from '../src/game/camera.ts';
import type { AimState } from '../src/game/types.ts';
import { ARMCHAIR_SEAT_H, buildRoomSmartSlots } from '../shared/smartZones.ts';
import type { SightlineQuery } from '../shared/smartZones.ts';
import { HUMANOID_BONES, solveAvatarKinematics } from '../src/render/avatarKinematics.ts';
import {
  AvatarPool,
  MAX_AVATAR_SEATS,
  applyBayerDitherShader,
  computeAvatarFade,
  shouldAvatarCastShadow,
} from '../src/render/avatarMesh.ts';
import type { BayerFadeUniforms } from '../src/render/avatarMesh.ts';
import type { MaterialTier, QualityName } from '../src/render/engine.ts';
import type { Stage } from '../src/render/stage.ts';

function makeMotion(overrides: Partial<ResolvedSeatMotion> = {}): ResolvedSeatMotion {
  return {
    seat: 0,
    activity: 'standing',
    x: -2.6,
    z: 0,
    yaw: 0,
    speed: 0,
    walkPhase: 0,
    aimCueX: -1.35,
    aimCueZ: 0,
    aimDirX: 1,
    aimDirZ: 0,
    aimEl: 0.04,
    aimOa: 0,
    aimOb: 0,
    pull: 0,
    chalkPhase: 0,
    usingRest: false,
    slotKind: null,
    slotSeatY: 0,
    activeEmote: null,
    gazeTarget: [0, 0.03, 0],
    idleClock: 0.25,
    ...overrides,
  };
}

test('AvatarPool instantiates and applies poses cleanly across fast, standard, and physical tiers in headless Node', () => {
  assert.equal(typeof document, 'undefined', 'test must run in headless Node without document');

  const spec = TABLE_SPECS.snooker12;
  const chair = buildRoomSmartSlots(spec).find((s) => s.id === 'chair-0')!;

  const aimPose = solveAvatarKinematics(
    makeMotion({ activity: 'aiming', aimCueX: -1.35, aimCueZ: -0.1, aimDirX: 1, aimDirZ: 0.08 }),
    spec,
  );
  const restCrossPose = solveAvatarKinematics(
    makeMotion({
      activity: 'aiming',
      aimCueX: -0.42,
      aimCueZ: 0.05,
      aimDirX: 1,
      aimDirZ: 0,
      aimEl: 0.04,
      usingRest: true,
    }),
    spec,
  );
  const restSpiderPose = solveAvatarKinematics(
    makeMotion({
      activity: 'aiming',
      aimCueX: -0.45,
      aimCueZ: 0,
      aimDirX: 1,
      aimDirZ: 0,
      aimEl: 0.18,
      usingRest: true,
    }),
    spec,
  );
  const chalkPose = solveAvatarKinematics(
    makeMotion({ activity: 'chalking', x: -2.35, z: 0.4, yaw: 0.15, chalkPhase: 0.4 }),
    spec,
  );
  const seatedPose = solveAvatarKinematics(
    makeMotion({
      activity: 'seated',
      x: chair.x,
      z: chair.z,
      yaw: chair.yaw,
      slotKind: 'armchair',
      slotSeatY: ARMCHAIR_SEAT_H,
      activeEmote: { emote: 'applaud', elapsed: 0.6, duration: 2.0, weight: 1, phase: 0.3 },
    }),
    spec,
  );

  const tierCases: readonly { tier: MaterialTier; scale: 0.5 | 1; quality: QualityName; expectEnv: boolean }[] = [
    { tier: 'fast', scale: 0.5, quality: 'low', expectEnv: false },
    { tier: 'standard', scale: 0.5, quality: 'medium', expectEnv: true },
    { tier: 'physical', scale: 1, quality: 'high', expectEnv: true },
  ];

  for (const tc of tierCases) {
    const pool = new AvatarPool(tc.tier, tc.scale, tc.quality);
    try {
      const players: PlayerInfo[] = [
        { name: 'Ronnie', online: true, ready: true, cueStyle: 'classic' },
        { name: 'Judd', online: true, ready: true, cueStyle: 'carbon' },
        { name: 'Mark', online: true, ready: true, cueStyle: 'imperial' },
      ];
      pool.syncPlayers(players, null);
      assert.equal(pool.getVisibleCount(), 3);

      pool.setBallRadius(spec.ballR);
      pool.setSeatChalkLevel(0, 0.85);
      pool.setSeatChalkLevel(1, 0.3);

      pool.applySeatPose(0, aimPose, { fade: 0, activeEmoteLabel: null, dt: 1 / 60 });
      pool.applySeatPose(1, chalkPose, { fade: 0.25, activeEmoteLabel: null, dt: 1 / 60 });
      pool.applySeatPose(2, seatedPose, { fade: 0, activeEmoteLabel: '鼓掌', dt: 1 / 60 });

      const seat0 = pool.getSeat(0)!;
      for (const bone of HUMANOID_BONES) {
        const node = seat0.getBoneNode(bone);
        assert.ok(node.position.distanceTo(aimPose.boneWorldPos[bone]) < 1e-6, `${tc.tier}: ${bone} pos synced`);
        assert.ok(node.quaternion.angleTo(aimPose.boneWorldQuat[bone]) < 1e-6, `${tc.tier}: ${bone} quat synced`);
      }
      assert.ok(seat0.cue.group.position.distanceTo(aimPose.cue.tipPos) < 1e-6, `${tc.tier}: world cue tip synced`);
      assert.equal(seat0.cue.group.visible, true);

      pool.applySeatPose(0, restCrossPose, { fade: 0, activeEmoteLabel: null, dt: 1 / 60 });
      pool.applySeatPose(0, restSpiderPose, { fade: 0, activeEmoteLabel: null, dt: 1 / 60 });

      const envMats = pool.getEnvMaterials();
      if (tc.expectEnv) {
        assert.ok(envMats.length > 0, `${tc.tier} tier must expose MeshStandardMaterials for envMap`);
      } else {
        assert.equal(envMats.length, 0, 'fast tier must expose zero MeshStandardMaterials');
      }

      pool.refreshMaterials();
      pool.setAllVisible(false);
      assert.equal(pool.getVisibleCount(), 0, 'setAllVisible(false) hides pool for PMREM exclusion');
      pool.setAllVisible(true);
      assert.equal(pool.getVisibleCount(), 3, 'setAllVisible(true) restores per-seat visibility');
      pool.hideAll();
      assert.equal(pool.getVisibleCount(), 0);
    } finally {
      pool.dispose();
    }
  }
});

test('AvatarPool enforces Viewmodel/Worldmodel split visibility and per-seat cueStyle synchronization', () => {
  const pool = new AvatarPool('standard', 0.5, 'medium');
  try {
    const players: PlayerInfo[] = [
      { name: 'Alice', online: true, ready: true, cueStyle: 'maple' },
      { name: 'Bob', online: true, ready: true, cueStyle: 'carbon' },
      { name: 'Charlie', online: true, ready: true },
    ];

    pool.syncPlayers(players, 0);
    assert.equal(pool.getSeat(0)!.isVisible(), false, 'localSeat=0 hidden in first-person');
    assert.equal(pool.getSeat(1)!.isVisible(), true, 'remote seat 1 visible');
    assert.equal(pool.getSeat(2)!.isVisible(), true, 'remote seat 2 visible');
    assert.equal(pool.getVisibleCount(), 2);

    assert.equal(pool.getSeat(0)!.getCueStyle(), 'maple');
    assert.equal(pool.getSeat(1)!.getCueStyle(), 'carbon');
    assert.equal(pool.getSeat(2)!.getCueStyle(), 'classic');
    assert.equal(pool.getSeat(0)!.getName(), 'Alice');
    assert.equal(pool.getSeat(1)!.getName(), 'Bob');
    assert.equal(pool.getSeat(2)!.getName(), 'Charlie');

    pool.syncPlayers(players, null);
    assert.equal(pool.getSeat(0)!.isVisible(), true, 'spectator mode localSeat=null shows seat 0');
    assert.equal(pool.getSeat(1)!.isVisible(), true, 'spectator mode localSeat=null shows seat 1');
    assert.equal(pool.getSeat(2)!.isVisible(), true, 'spectator mode localSeat=null shows seat 2');
    assert.equal(pool.getVisibleCount(), 3);

    const twoPlayers: PlayerInfo[] = [
      { name: 'Alice', online: true, ready: true, cueStyle: 'ivory' },
      { name: 'Bob', online: true, ready: true, cueStyle: 'rosewood' },
    ];
    pool.syncPlayers(twoPlayers, 1);
    assert.equal(pool.getSeat(0)!.isVisible(), true);
    assert.equal(pool.getSeat(1)!.isVisible(), false);
    assert.equal(pool.getSeat(2)!.isVisible(), false, 'unused seat 2 hidden in 2P match');
    assert.equal(pool.getVisibleCount(), 1);
    assert.equal(pool.getSeat(0)!.getCueStyle(), 'ivory');
    assert.equal(pool.getSeat(1)!.getCueStyle(), 'rosewood');
  } finally {
    pool.dispose();
  }
});

test('computeAvatarFade ramps monotonically with camera proximity and enforces sightline-cone fade for off-turn seats', () => {
  const hipsPos: readonly [number, number, number] = [0, 0, 0];
  const headPos: readonly [number, number, number] = [0, 0.72, 0];

  assert.equal(
    computeAvatarFade({
      hipsPos,
      headPos,
      cameraPos: [0, 0.36, 1.1],
      isActiveShooter: false,
      activeSight: null,
    }),
    0,
    'opaque at >= 0.68m',
  );

  assert.equal(
    computeAvatarFade({
      hipsPos,
      headPos,
      cameraPos: [0, 0.36, 0.68],
      isActiveShooter: false,
      activeSight: null,
    }),
    0,
    'opaque at fade start boundary 0.68m',
  );

  const dists = [0.68, 0.62, 0.56, 0.48, 0.4, 0.34, 0.28];
  let prevFade = -1;
  for (const d of dists) {
    const f = computeAvatarFade({
      hipsPos,
      headPos,
      cameraPos: [0, 0.36, d],
      isActiveShooter: false,
      activeSight: null,
    });
    assert.ok(
      f >= prevFade,
      `fade must increase monotonically as camera approaches (d=${d}, f=${f}, prev=${prevFade})`,
    );
    if (d < 0.68 && d > 0.28) {
      assert.ok(f > prevFade, `fade must strictly increase inside ramp (d=${d})`);
    }
    prevFade = f;
  }
  assert.equal(prevFade, 1, 'reaches 1.0 at 0.28m');
  assert.equal(
    computeAvatarFade({
      hipsPos,
      headPos,
      cameraPos: [0, 0.36, 0.16],
      isActiveShooter: false,
      activeSight: null,
    }),
    1,
    'clamped at 1.0 below 0.28m',
  );

  const activeSight: SightlineQuery = {
    cueX: -1.0,
    cueZ: 0,
    dirX: 1,
    dirZ: 0,
    active: true,
  };
  const offTurnInCone = computeAvatarFade({
    hipsPos: [0.5, 0, 0.1],
    headPos: [0.5, 0.72, 0.1],
    cameraPos: [-2.5, 0.5, 2.0],
    isActiveShooter: false,
    activeSight,
  });
  assert.ok(offTurnInCone >= 0.84, `off-turn avatar in sightline cone must fade >= 0.84 (got ${offTurnInCone})`);

  const shooterInCone = computeAvatarFade({
    hipsPos: [-1.5, 0, 0],
    headPos: [-1.5, 0.72, 0],
    cameraPos: [-3.2, 0.8, 1.5],
    isActiveShooter: true,
    activeSight,
  });
  assert.equal(shooterInCone, 0, 'active shooter must not receive sightline cone fade');

  const inactiveSightFade = computeAvatarFade({
    hipsPos: [0.5, 0, 0.1],
    headPos: [0.5, 0.72, 0.1],
    cameraPos: [-2.5, 0.5, 2.0],
    isActiveShooter: false,
    activeSight: { ...activeSight, active: false },
  });
  assert.equal(inactiveSightFade, 0, 'inactive sightline must not force fade');
});

test('applyBayerDitherShader sets deterministic cache key, keeps material opaque, and injects GLSL Bayer discard', () => {
  const uniforms: BayerFadeUniforms = { uFade: { value: 0.5 } };
  const cases = [
    { tier: 'fast', mat: new THREE.MeshLambertMaterial(), lib: THREE.ShaderLib.lambert },
    { tier: 'fast', mat: new THREE.MeshPhongMaterial(), lib: THREE.ShaderLib.phong },
    { tier: 'standard', mat: new THREE.MeshStandardMaterial(), lib: THREE.ShaderLib.standard },
    { tier: 'physical', mat: new THREE.MeshPhysicalMaterial(), lib: THREE.ShaderLib.physical },
  ] as const;

  for (const c of cases) {
    c.mat.transparent = true;
    c.mat.depthWrite = false;
    applyBayerDitherShader(c.mat, uniforms, c.tier);

    assert.equal(c.mat.transparent, false, `${c.tier}: must stay opaque`);
    assert.equal(c.mat.depthWrite, true, `${c.tier}: must keep depthWrite enabled`);
    assert.equal(c.mat.customProgramCacheKey(), `bayer_${c.tier}`);

    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: c.lib.vertexShader,
      fragmentShader: c.lib.fragmentShader,
    };
    c.mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);

    assert.strictEqual(shader.uniforms.uFade, uniforms.uFade, `${c.tier}: uFade uniform bound`);
    assert.ok(shader.fragmentShader.includes('uniform float uFade;'), `${c.tier}: declares uFade`);
    assert.ok(shader.fragmentShader.includes('gl_FragCoord.xy'), `${c.tier}: uses gl_FragCoord.xy`);
    assert.ok(shader.fragmentShader.includes('discard;'), `${c.tier}: injects discard`);
    c.mat.dispose();
  }

  const chained = new THREE.MeshStandardMaterial();
  chained.customProgramCacheKey = () => 'custom-base';
  applyBayerDitherShader(chained, uniforms, 'standard');
  assert.equal(chained.customProgramCacheKey(), 'custom-base|bayer_standard');
  chained.dispose();
});

test('shouldAvatarCastShadow and AvatarPool toggle real spotlight shadow casting across quality tiers and fade cutoff', () => {
  assert.equal(shouldAvatarCastShadow('low'), false);
  assert.equal(shouldAvatarCastShadow('medium'), false);
  assert.equal(shouldAvatarCastShadow('high'), true);
  assert.equal(shouldAvatarCastShadow('ultra'), true);

  const spec = TABLE_SPECS.snooker12;
  const poseA = solveAvatarKinematics(makeMotion({ activity: 'standing', x: -2.6, z: 0.4, idleClock: 0.1 }), spec);
  const poseMicroBreath = solveAvatarKinematics(
    makeMotion({ activity: 'standing', x: -2.6, z: 0.4, idleClock: 0.12 }),
    spec,
  );
  const poseMoved = solveAvatarKinematics(makeMotion({ activity: 'standing', x: -2.2, z: 0.9, idleClock: 0.1 }), spec);

  const pool = new AvatarPool('fast', 0.5, 'low');
  try {
    pool.syncPlayers([{ name: 'P1', online: true, ready: true }], null);
    const seat0 = pool.getSeat(0)!;

    assert.equal(seat0.isCastingShadows(), false, 'low tier disables real shadow casting');
    pool.applySeatPose(0, poseA, { fade: 0, activeEmoteLabel: null, dt: 1 / 60 });
    assert.equal(pool.getShadowSalt(), 0);

    pool.applyQuality('standard', 0.5, 'medium');
    assert.equal(seat0.isCastingShadows(), false, 'medium tier disables real shadow casting');

    pool.applyQuality('physical', 1, 'high');
    assert.equal(seat0.isCastingShadows(), true, 'high tier enables real shadow casting');
    pool.applySeatPose(0, poseA, { fade: 0, activeEmoteLabel: null, dt: 1 / 60 });
    const saltA = pool.getShadowSalt();
    assert.notEqual(saltA, 0, 'visible shadow-casting avatar produces non-zero shadow salt');

    pool.applySeatPose(0, poseMicroBreath, { fade: 0, activeEmoteLabel: null, dt: 1 / 60 });
    assert.equal(pool.getShadowSalt(), saltA, 'idle micro-breathing stays in same quantized shadow bucket');

    pool.applySeatPose(0, poseMoved, { fade: 0, activeEmoteLabel: null, dt: 1 / 60 });
    assert.notEqual(pool.getShadowSalt(), saltA, 'macro movement changes shadow salt');

    pool.applySeatPose(0, poseMoved, { fade: 0.85, activeEmoteLabel: null, dt: 1 / 60 });
    assert.equal(seat0.isCastingShadows(), false, 'high fade (> 0.72) suspends real shadow casting');
    assert.equal(pool.getShadowSalt(), 0);

    pool.applyQuality('physical', 1, 'ultra');
    pool.applySeatPose(0, poseMoved, { fade: 0.2, activeEmoteLabel: null, dt: 1 / 60 });
    assert.equal(seat0.isCastingShadows(), true, 'ultra tier restores real shadow casting below fade cutoff');
  } finally {
    pool.dispose();
  }
});

test('computeBroadcastCamera keeps room bounds and >= 0.50m clearance from shooter head and chest across 16 angles', () => {
  const ROOM_MARGIN = 0.42;
  const limX = ROOM_HX - ROOM_MARGIN;
  const limZ = ROOM_HZ - ROOM_MARGIN;

  assert.equal(computeCameraFraming('broadcast', 16 / 9, TABLE_SPECS.snooker12, false).fov, 50);

  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9]) {
    const idleCam = computeBroadcastCamera({
      cueX: 0,
      cueZ: 0,
      dirX: 1,
      dirZ: 0,
      hasAim: false,
      spec,
    });
    assert.ok(Math.abs(idleCam.pos[0]) <= limX + 1e-6, `${spec.id} idle cam x inside room`);
    assert.ok(Math.abs(idleCam.pos[2]) <= limZ + 1e-6, `${spec.id} idle cam z inside room`);

    let minHeadClearance = Infinity;
    let minChestClearance = Infinity;

    for (let k = 0; k < 16; k++) {
      const angle = (k / 16) * Math.PI * 2;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const cueX = -dx * (spec.hl * 0.52);
      const cueZ = -dz * (spec.hw * 0.45);

      for (const usingRest of [false, true]) {
        const pose = solveAvatarKinematics(
          makeMotion({
            activity: 'aiming',
            aimCueX: cueX,
            aimCueZ: cueZ,
            aimDirX: dx,
            aimDirZ: dz,
            aimEl: usingRest ? 0.14 : 0.04,
            usingRest,
          }),
          spec,
        );

        const bc = computeBroadcastCamera({
          cueX,
          cueZ,
          dirX: dx,
          dirZ: dz,
          hasAim: true,
          spec,
        });

        assert.ok(
          Math.abs(bc.pos[0]) <= limX + 1e-6 && Math.abs(bc.pos[2]) <= limZ + 1e-6,
          `${spec.id} angle=${k} rest=${usingRest}: camera inside room bounds (${bc.pos[0].toFixed(2)}, ${bc.pos[2].toFixed(2)})`,
        );

        const camVec = new THREE.Vector3(bc.pos[0], bc.pos[1], bc.pos[2]);
        const headDist = camVec.distanceTo(pose.boneWorldPos.head);
        const chestDist = camVec.distanceTo(pose.boneWorldPos.chest);
        if (headDist < minHeadClearance) minHeadClearance = headDist;
        if (chestDist < minChestClearance) minChestClearance = chestDist;

        assert.ok(
          headDist >= 0.7,
          `${spec.id} angle=${k} rest=${usingRest}: head clearance ${headDist.toFixed(3)}m < 0.70m`,
        );
        assert.ok(
          chestDist >= 0.7,
          `${spec.id} angle=${k} rest=${usingRest}: chest clearance ${chestDist.toFixed(3)}m < 0.70m`,
        );
        const bcFade = computeAvatarFade({
          hipsPos: [pose.boneWorldPos.hips.x, pose.boneWorldPos.hips.y, pose.boneWorldPos.hips.z],
          headPos: [pose.boneWorldPos.head.x, pose.boneWorldPos.head.y, pose.boneWorldPos.head.z],
          cameraPos: bc.pos,
          isActiveShooter: true,
          activeSight: null,
        });
        assert.equal(
          bcFade,
          0,
          `${spec.id} angle=${k} rest=${usingRest}: broadcast shooter must stay opaque (fade=${bcFade.toFixed(3)})`,
        );
      }
    }

    assert.ok(minHeadClearance >= 0.72, `${spec.id}: min head clearance ${minHeadClearance.toFixed(3)}m >= 0.72m`);
    assert.ok(minChestClearance >= 0.72, `${spec.id}: min chest clearance ${minChestClearance.toFixed(3)}m >= 0.72m`);
  }
});

test('CameraRig.beginShotFollow with sideOffset=0.72 keeps stroking shooter opaque and clear of head/chest', () => {
  const ROOM_MARGIN = 0.42;
  const limX = ROOM_HX - ROOM_MARGIN;
  const limZ = ROOM_HZ - ROOM_MARGIN;
  const aim: AimState = {
    yaw: 0,
    el: 0.04,
    minEl: 0.02,
    oa: 0,
    ob: 0,
    power: 2.0,
    nominated: -1,
  };

  for (const spec of [TABLE_SPECS.snooker12, TABLE_SPECS.chinese8_9]) {
    const world = new World(spec);
    const mockStage = {
      camera: new THREE.PerspectiveCamera(52, 16 / 9, 0.05, 50),
      setCanopyVisible: () => {},
    } as unknown as Stage;
    const rig = new CameraRig(mockStage);
    rig.setTableSpec(spec);

    for (let k = 0; k < 16; k++) {
      const angle = (k / 16) * Math.PI * 2;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const cueX = -dx * (spec.hl * 0.52);
      const cueZ = -dz * (spec.hw * 0.45);

      for (const usingRest of [false, true]) {
        const pose = solveAvatarKinematics(
          makeMotion({
            activity: 'stroking',
            aimCueX: cueX,
            aimCueZ: cueZ,
            aimDirX: dx,
            aimDirZ: dz,
            aimEl: usingRest ? 0.14 : 0.04,
            pull: 0.14,
            usingRest,
          }),
          spec,
        );

        const bc = computeBroadcastCamera({
          cueX,
          cueZ,
          dirX: dx,
          dirZ: dz,
          hasAim: true,
          spec,
        });
        rig.snap(new THREE.Vector3(...bc.pos), new THREE.Vector3(...bc.look));
        rig.beginShotFollow(cueX, cueZ, dx, dz, 0.72);

        for (let step = 0; step < 60; step++) {
          rig.update(1 / 60, cueX, cueZ, aim, world);
          const eye = rig.getEyePosition();
          assert.ok(
            Math.abs(eye[0]) <= limX + 1e-6 && Math.abs(eye[2]) <= limZ + 1e-6,
            `${spec.id} angle=${k} rest=${usingRest} step=${step}: follow cam inside room bounds`,
          );

          const camVec = new THREE.Vector3(eye[0], eye[1], eye[2]);
          const headDist = camVec.distanceTo(pose.boneWorldPos.head);
          const chestDist = camVec.distanceTo(pose.boneWorldPos.chest);
          assert.ok(
            headDist >= 0.7,
            `${spec.id} angle=${k} rest=${usingRest} step=${step}: head clearance ${headDist.toFixed(3)}m < 0.70m`,
          );
          assert.ok(
            chestDist >= 0.7,
            `${spec.id} angle=${k} rest=${usingRest} step=${step}: chest clearance ${chestDist.toFixed(3)}m < 0.70m`,
          );
          const followFade = computeAvatarFade({
            hipsPos: [pose.boneWorldPos.hips.x, pose.boneWorldPos.hips.y, pose.boneWorldPos.hips.z],
            headPos: [pose.boneWorldPos.head.x, pose.boneWorldPos.head.y, pose.boneWorldPos.head.z],
            cameraPos: eye,
            isActiveShooter: true,
            activeSight: null,
          });
          assert.equal(
            followFade,
            0,
            `${spec.id} angle=${k} rest=${usingRest} step=${step}: follow shooter must stay opaque (fade=${followFade.toFixed(3)})`,
          );
        }
      }
    }
  }
});

test('QA regressions: extreme corner usingRest broadcast camera stays opaque, offline seats hide in AvatarPool, and clearEnvMap clears bindings', () => {
  const spec = TABLE_SPECS.snooker12;
  const corners: readonly (readonly [number, number, number, number])[] = [
    [-spec.hl + 0.08, -spec.hw + 0.08, 0.707, 0.707],
    [spec.hl - 0.08, -spec.hw + 0.08, -0.707, 0.707],
    [-spec.hl + 0.08, spec.hw - 0.08, 0.707, -0.707],
    [spec.hl - 0.08, spec.hw - 0.08, -0.707, -0.707],
  ];
  for (const [cx, cz, dx, dz] of corners) {
    const pose = solveAvatarKinematics(
      makeMotion({
        activity: 'aiming',
        aimCueX: cx,
        aimCueZ: cz,
        aimDirX: dx,
        aimDirZ: dz,
        aimEl: 0.12,
        usingRest: true,
      }),
      spec,
    );
    const bc = computeBroadcastCamera({ cueX: cx, cueZ: cz, dirX: dx, dirZ: dz, hasAim: true, spec });
    const fade = computeAvatarFade({
      hipsPos: [pose.boneWorldPos.hips.x, pose.boneWorldPos.hips.y, pose.boneWorldPos.hips.z],
      headPos: [pose.boneWorldPos.head.x, pose.boneWorldPos.head.y, pose.boneWorldPos.head.z],
      cameraPos: bc.pos,
      isActiveShooter: true,
      activeSight: null,
    });
    assert.equal(
      fade,
      0,
      `corner (${cx.toFixed(2)}, ${cz.toFixed(2)}) usingRest broadcast camera must keep shooter opaque (fade=${fade.toFixed(3)})`,
    );
  }

  const pool = new AvatarPool('standard', 1, 'medium');
  try {
    pool.syncPlayers(
      [
        { name: 'Alice', online: true, ready: true, cueStyle: 'classic' },
        { name: 'Ghost', online: false, ready: false, cueStyle: 'maple' },
      ],
      0,
    );
    assert.equal(pool.getSeat(1)!.isVisible(), false, 'offline seat must not render ghost avatar');
    pool.clearEnvMap();
    for (const mat of pool.getEnvMaterials()) {
      assert.equal(mat.envMap, null, 'clearEnvMap clears all material envMap refs');
    }
  } finally {
    pool.dispose();
  }
});

test('AvatarPool supports 4 players with 4 distinct waistcoat colors and correct player/spectator visibility', () => {
  assert.equal(MAX_AVATAR_SEATS, 4);
  const pool = new AvatarPool('standard', 0.5, 'medium');
  try {
    const players: PlayerInfo[] = [
      { name: 'P1', online: true, ready: true, cueStyle: 'classic' },
      { name: 'P2', online: true, ready: true, cueStyle: 'maple' },
      { name: 'P3', online: true, ready: true, cueStyle: 'rosewood' },
      { name: 'P4', online: true, ready: true, cueStyle: 'carbon' },
    ];

    pool.syncPlayers(players, 0);
    assert.equal(pool.getVisibleCount(), 3, 'player view hides own seat and shows 3 opponents');
    assert.equal(pool.getSeat(0)!.isVisible(), false);
    assert.equal(pool.getSeat(1)!.isVisible(), true);
    assert.equal(pool.getSeat(2)!.isVisible(), true);
    assert.equal(pool.getSeat(3)!.isVisible(), true);

    pool.syncPlayers(players, null);
    assert.equal(pool.getVisibleCount(), 4, 'spectator view shows all 4 seats');

    const waistcoatColors = new Set<number>();
    for (let i = 0; i < 4; i++) {
      const seat = pool.getSeat(i)!;
      const spineMesh = seat.getBoneNode('spine').children[0] as THREE.Mesh;
      const mat = spineMesh.material as THREE.MeshStandardMaterial;
      waistcoatColors.add(mat.color.getHex());
    }
    assert.equal(waistcoatColors.size, 4, 'all 4 seats must have distinct waistcoat colors');
  } finally {
    pool.dispose();
  }
});

test('AvatarPool loads real VRM 1.0 player-humanoid.glb with DQS, PSD, PBR maps, and high/ultra SSS gating', async () => {
  const glbRaw = fs.readFileSync(path.resolve(process.cwd(), 'public/models/player-humanoid.glb'));
  const ab = glbRaw.buffer.slice(glbRaw.byteOffset, glbRaw.byteOffset + glbRaw.byteLength);
  const pool = new AvatarPool('physical', 1, 'high');
  try {
    await pool.loadFromBuffer(ab);
    assert.equal(pool.isAssetLoaded(), true, 'all 4 player seats must load skinned GLB');

    const seat0 = pool.getSeat(0)!;
    const meshes = seat0.getSkinnedMeshes();
    assert.ok(meshes.length >= 6, `expected skinned player meshes, got ${meshes.length}`);

    const fakeEnv = new THREE.Texture();
    pool.setEnvMap(fakeEnv);
    for (const mat of pool.getEnvMaterials()) {
      assert.strictEqual(mat.envMap, fakeEnv, 'AvatarPool.setEnvMap must bind envMap to all loaded PBR materials');
    }
    const uniqueSkinnedKeys = new Set(meshes.map((sm) => (sm.material as THREE.Material).customProgramCacheKey()));
    assert.ok(
      uniqueSkinnedKeys.size <= 2,
      `skinned player materials in one tier must share bounded shader cache keys (got ${uniqueSkinnedKeys.size}: ${[...uniqueSkinnedKeys].join(', ')})`,
    );
    fakeEnv.dispose();

    const waistcoatColors = new Set<number>();
    for (let i = 0; i < 4; i++) {
      const m = pool
        .getSeat(i)!
        .getSkinnedMeshes()
        .find((sm) => sm.userData.vrmMaterialName === 'waistcoat')!;
      assert.ok(m, `seat ${i} missing waistcoat SkinnedMesh`);
      assert.ok(m.customDepthMaterial, `seat ${i} missing DQS customDepthMaterial`);
      const mat = m.material as THREE.MeshPhysicalMaterial;
      assert.ok(
        mat.map && mat.normalMap && mat.roughnessMap && mat.aoMap,
        'high tier waistcoat must bind all glTF 2.0 PBR maps',
      );
      assert.ok(mat.customProgramCacheKey().includes('dqs_0'), 'waistcoat must use DQS shader');
      waistcoatColors.add(mat.color.getHex());
    }
    assert.equal(waistcoatColors.size, 4, 'skinned player seats must keep 4 distinct waistcoat colors');

    const skinMeshHigh = meshes.find((sm) => sm.name === 'PlayerFaceMesh')!;
    assert.ok(skinMeshHigh, 'PlayerFaceMesh missing');
    const skinMatHigh = skinMeshHigh.material as THREE.MeshPhysicalMaterial;
    assert.ok(skinMatHigh.customProgramCacheKey().includes('skinSss'), 'high tier skin must enable SSS');
    assert.ok(
      skinMatHigh.map && skinMatHigh.normalMap && skinMatHigh.roughnessMap && skinMatHigh.aoMap,
      'skin missing PBR maps',
    );

    const aimPose = solveAvatarKinematics(
      makeMotion({ activity: 'aiming', aimCueX: -1.35, aimCueZ: 0, aimDirX: 1, aimDirZ: 0, pull: 0 }),
      TABLE_SPECS.snooker12,
    );
    pool.applySeatPose(0, aimPose, {
      fade: 0,
      activeEmoteLabel: null,
      dt: 1 / 60,
      expressions: { blink: 0.35, browDown: 0.4, cheekSquint: 0.25 },
    });
    const waistcoat = meshes.find((sm) => sm.name === 'PlayerWaistcoatMesh')!;
    const hipIdx = waistcoat.morphTargetDictionary?.psd_hip_deep_lean;
    assert.ok(hipIdx !== undefined, 'PlayerWaistcoatMesh missing psd_hip_deep_lean');
    assert.ok((waistcoat.morphTargetInfluences?.[hipIdx] ?? 0) > 0.5, 'deep aiming lean must drive PSD morph target');
    const blinkIdx = skinMeshHigh.morphTargetDictionary?.blink;
    assert.ok(blinkIdx !== undefined && Math.abs((skinMeshHigh.morphTargetInfluences?.[blinkIdx] ?? 0) - 0.35) < 1e-5);

    pool.applyQuality('standard', 0.5, 'medium');
    const skinMatMed = skinMeshHigh.material as THREE.MeshStandardMaterial;
    assert.ok(!skinMatMed.customProgramCacheKey().includes('skinSss'), 'medium tier must disable skin SSS');
    assert.ok(skinMatMed.customProgramCacheKey().includes('dqs_0'), 'medium tier must retain DQS');

    pool.applyQuality('fast', 0.5, 'low');
    const skinMatLow = skinMeshHigh.material as THREE.MeshLambertMaterial;
    assert.ok(!skinMatLow.customProgramCacheKey().includes('skinSss'), 'low tier must disable skin SSS');
    assert.equal(pool.getEnvMaterials().length, 0, 'low tier must expose 0 env materials');
  } finally {
    pool.dispose();
  }
});
