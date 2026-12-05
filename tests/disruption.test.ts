import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as THREE from 'three';

import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import { ProfileStore } from '../server/store.ts';
import {
  CIGARETTE_BRANDS,
  CIGARETTE_BRAND_IDS,
  DEFAULT_CIGARETTE_ID,
  MAX_SMOKE_OPTICAL_DEPTH,
  STANDARD_CIGARETTE_PUFFS,
  getCigaretteBrand,
  resolveEffectiveCigaretteSpec,
} from '../shared/cigarettes.ts';
import { BAULK_X, ROOM_HX, ROOM_HZ } from '../shared/constants.ts';
import {
  CHALK_DUST_STOCK_COST,
  CHALK_STOCK_INITIAL,
  DISRUPTION_ACTION_LOCK_MS,
  DISRUPTION_DR_WINDOW_MS,
  SMOKE_ANIM_DURATION_SEC,
  createInitialDrState,
  createSeatDisruptionStates,
  evaluateSmokePhase,
  parseSmokeAimTarget,
  pickChalkDustPocketAndStand,
  pickSmokeTargetAndStand,
  validateAndConsumeDisruption,
} from '../shared/disruption.ts';
import { Match } from '../shared/match.ts';
import {
  DEFAULT_LOADOUT,
  applyLoadoutPatch,
  applyProgressEvent,
  computeUnlockSnapshot,
  createDefaultProfile,
  normalizeUsername,
  parseStoredProfile,
} from '../shared/progression.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';
import { newFrame } from '../shared/rules.ts';
import { TABLE_SPECS, VARIANTS } from '../shared/variants.ts';
import type { ResolvedSeatMotion } from '../src/game/avatarMotion.ts';
import { AVATAR_DIMENSIONS, solveAvatarKinematics } from '../src/render/avatarKinematics.ts';
import { AvatarPool } from '../src/render/avatarMesh.ts';
import { DisruptionEffects } from '../src/render/disruptionEffects.ts';

class Peer implements Conn {
  readonly inbox: ServerMsg[] = [];
  send(msg: ServerMsg): void {
    this.inbox.push(JSON.parse(JSON.stringify(msg)));
  }
  close(): void {}
  take<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> {
    while (this.inbox.length > 0) {
      const m = this.inbox.shift();
      if (m?.t === t) return m as Extract<ServerMsg, { t: T }>;
    }
    throw new Error(`no '${t}' message`);
  }
}

const say = (lobby: Lobby, peer: Peer, msg: ClientMsg): void => lobby.handle(peer, JSON.stringify(msg));

test('collectible cigarette catalog enforces optical depth cap and distinct endurance', () => {
  assert.equal(CIGARETTE_BRAND_IDS.length, 8);
  assert.equal(CIGARETTE_BRANDS.length, 8);
  assert.equal(getCigaretteBrand('hongtashan').puffsPerFrame, 7);
  assert.equal(getCigaretteBrand('furongwang').puffsPerFrame, 9);
  assert.equal(getCigaretteBrand('cohiba').puffsPerFrame, 10);

  for (const brand of CIGARETTE_BRANDS) {
    assert.ok(brand.puffsPerFrame >= 7 && brand.puffsPerFrame <= 10);
    assert.ok(brand.smoke.opticalDepth >= 1.0 && brand.smoke.opticalDepth <= MAX_SMOKE_OPTICAL_DEPTH);
    assert.ok(brand.smoke.durationSec >= 9.0 && brand.smoke.durationSec <= 14.0);
    const minTransmittance = Math.exp(-brand.smoke.opticalDepth);
    assert.ok(minTransmittance >= 0.22 && minTransmittance <= 0.4, `${brand.id} transmittance ${minTransmittance} outside thick-yet-readable band`);
  }
});

test('cigarette length depletes puff-by-puff until stubbed out, while DR & phase lock bound abuse', () => {
  const frame = newFrame(42, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  const spec = VARIANTS.snooker.table;
  let seatStates = createSeatDisruptionStates(2, ['hongtashan', 'furongwang']);
  let drState = createInitialDrState(0);
  let nowMs = 10_000;

  // Phase lock rejects feathering / stroking
  const locked = validateAndConsumeDisruption({
    seat: 1,
    kind: 'smoke',
    seatStates,
    drState,
    shooterSeat: 0,
    shooterActivity: 'feathering',
    phaseOver: false,
    chalkStock: 1,
    chalkColorHex: 0x5ea2e8,
    xz: frame.xz,
    on: frame.on,
    spec,
    sight: { cueX: -1.1, cueZ: 0, dirX: 1, dirZ: 0, active: true },
    nowMs,
  });
  assert.equal(locked.ok, false);
  if (!locked.ok) assert.equal(locked.reason, 'phase_locked');

  // 1st and 2nd smoke puffs within DR window scale optical depth: 1.0 -> 0.68; 3rd within 22s -> immune
  const r1 = validateAndConsumeDisruption({
    seat: 1,
    kind: 'smoke',
    seatStates,
    drState,
    shooterSeat: 0,
    shooterActivity: 'aiming',
    phaseOver: false,
    chalkStock: 1,
    chalkColorHex: 0x5ea2e8,
    xz: frame.xz,
    on: frame.on,
    spec,
    sight: { cueX: -1.1, cueZ: 0, dirX: 1, dirZ: 0, active: true },
    nowMs,
  });
  assert.equal(r1.ok, true);
  if (!r1.ok) throw new Error('expected ok');
  assert.equal(r1.event.drScale, 1.0);
  assert.equal(r1.nextSeatState.puffsRemaining, 8);
  seatStates = [seatStates[0], r1.nextSeatState];
  drState = r1.nextDrState;

  nowMs += DISRUPTION_ACTION_LOCK_MS + 100;
  const r2 = validateAndConsumeDisruption({
    seat: 1,
    kind: 'smoke',
    seatStates,
    drState,
    shooterSeat: 0,
    shooterActivity: 'aiming',
    phaseOver: false,
    chalkStock: 1,
    chalkColorHex: 0x5ea2e8,
    xz: frame.xz,
    on: frame.on,
    spec,
    sight: { cueX: -1.1, cueZ: 0, dirX: 1, dirZ: 0, active: true },
    nowMs,
  });
  assert.equal(r2.ok, true);
  if (!r2.ok) throw new Error('expected ok');
  assert.equal(r2.event.drScale, 0.68);
  assert.equal(r2.nextSeatState.puffsRemaining, 7);
  seatStates = [seatStates[0], r2.nextSeatState];
  drState = r2.nextDrState;

  nowMs += DISRUPTION_ACTION_LOCK_MS + 100;
  const r3 = validateAndConsumeDisruption({
    seat: 1,
    kind: 'smoke',
    seatStates,
    drState,
    shooterSeat: 0,
    shooterActivity: 'aiming',
    phaseOver: false,
    chalkStock: 1,
    chalkColorHex: 0x5ea2e8,
    xz: frame.xz,
    on: frame.on,
    spec,
    sight: { cueX: -1.1, cueZ: 0, dirX: 1, dirZ: 0, active: true },
    nowMs,
  });
  assert.equal(r3.ok, false);
  if (!r3.ok) assert.equal(r3.reason, 'dr_immune');

  // Drain remaining 7 puffs after DR windows expire until stubbedOut
  for (let i = 0; i < 7; i++) {
    nowMs += DISRUPTION_DR_WINDOW_MS + 100;
    const step = validateAndConsumeDisruption({
      seat: 1,
      kind: 'smoke',
      seatStates,
      drState,
      shooterSeat: 0,
      shooterActivity: 'aiming',
      phaseOver: false,
      chalkStock: 1,
      chalkColorHex: 0x5ea2e8,
      xz: frame.xz,
      on: frame.on,
      spec,
      sight: { cueX: -1.1, cueZ: 0, dirX: 1, dirZ: 0, active: true },
      nowMs,
    });
    assert.equal(step.ok, true);
    if (!step.ok) throw new Error('expected puff step ok');
    seatStates = [seatStates[0], step.nextSeatState];
    drState = step.nextDrState;
  }

  assert.equal(seatStates[1].puffsRemaining, 0);
  assert.equal(seatStates[1].stubbedOut, true);

  nowMs += DISRUPTION_DR_WINDOW_MS + 100;
  const afterStub = validateAndConsumeDisruption({
    seat: 1,
    kind: 'smoke',
    seatStates,
    drState,
    shooterSeat: 0,
    shooterActivity: 'aiming',
    phaseOver: false,
    chalkStock: 1,
    chalkColorHex: 0x5ea2e8,
    xz: frame.xz,
    on: frame.on,
    spec,
    sight: { cueX: -1.1, cueZ: 0, dirX: 1, dirZ: 0, active: true },
    nowMs,
  });
  assert.equal(afterStub.ok, false);
  if (!afterStub.ok) assert.equal(afterStub.reason, 'cigarette_finished');
});

test('shared chalkStock lets pocket dusting burn chalk block and locks out cue chalking when depleted', () => {
  const match = new Match(3, 1234, { variant: 'chinese8', playerCount: 2 });
  assert.deepEqual(match.state.chalkStock, [CHALK_STOCK_INITIAL, CHALK_STOCK_INITIAL]);

  // Drain seat 0's shared chalk block in 4 blasts of 0.25
  for (let i = 0; i < 4; i++) {
    const rem = match.dustChalk(0);
    assert.ok(rem !== null);
    assert.ok(Math.abs(rem - (1 - (i + 1) * CHALK_DUST_STOCK_COST)) < 1e-6);
  }
  assert.equal(match.state.chalkStock?.[0], 0);
  assert.equal(match.dustChalk(0), null);

  // Cue tip chalking for seat 0 is now blocked for the rest of the frame, while seat 1 is untouched
  assert.equal(match.chalk(0, 0.5), null);
  assert.ok(match.chalk(1, 0.5) !== null);
  assert.ok((match.state.chalkStock?.[1] ?? 0) <= CHALK_STOCK_INITIAL);

  // Frame win and next() restores shared chalkStock
  match.concede(0);
  const nextFrame = match.next();
  assert.ok(nextFrame !== null);
  assert.deepEqual(nextFrame.chalkStock, [CHALK_STOCK_INITIAL, CHALK_STOCK_INITIAL]);
});

test('EQS spatial queries place stand positions strictly outside table and inside room bounds', () => {
  const frame = newFrame(99, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  const spec = VARIANTS.snooker.table;
  const sight = { cueX: -0.9, cueZ: 0, dirX: 1, dirZ: 0.05, active: true };

  const smokeSpatial = pickSmokeTargetAndStand({
    xz: frame.xz,
    on: frame.on,
    spec,
    sight,
  });
  assert.ok(smokeSpatial !== null);
  assert.ok(
    Math.abs(smokeSpatial.standX) >= spec.hl + spec.tableOut ||
      Math.abs(smokeSpatial.standZ) >= spec.hw + spec.tableOut,
  );
  assert.ok(Math.abs(smokeSpatial.standX) < ROOM_HX && Math.abs(smokeSpatial.standZ) < ROOM_HZ);

  const pocketSpatial = pickChalkDustPocketAndStand({ spec, sight });
  assert.ok(pocketSpatial.pocketId >= 0 && pocketSpatial.pocketId < 6);
  assert.ok(
    Math.abs(pocketSpatial.standX) >= spec.hl + spec.tableOut ||
      Math.abs(pocketSpatial.standZ) >= spec.hw + spec.tableOut,
  );
  assert.ok(Math.abs(pocketSpatial.standX) < ROOM_HX && Math.abs(pocketSpatial.standZ) < ROOM_HZ);
});

test('cigarette progression unlocks, loadout equip, and legacy profile migration work cleanly', () => {
  const user = normalizeUsername('SmokeCollector')!;
  const base = createDefaultProfile(user, 1000);
  assert.equal(base.loadout.cigaretteId, DEFAULT_CIGARETTE_ID);

  // Locked brand cannot be equipped
  const locked = applyLoadoutPatch(base, { cigaretteId: 'furongwang' });
  assert.deepEqual(locked, { ok: false, error: 'locked', item: 'furongwang' });

  // Win 4 clean matches to unlock furongwang
  let profile = base;
  for (let i = 0; i < 4; i++) {
    const res = applyProgressEvent(
      profile,
      {
        kind: 'match',
        recordId: `m${i}`,
        variant: 'snooker',
        mode: 'ai',
        won: true,
        aiDifficulty: 'club',
        totalPots: 6,
      },
      2000 + i,
    );
    profile = res.profile;
  }
  const unlocks = computeUnlockSnapshot(profile);
  assert.equal(unlocks.cigarettes.find((c) => c.id === 'furongwang')?.unlocked, true);

  const equipped = applyLoadoutPatch(profile, { cigaretteId: 'furongwang' }, 3000);
  assert.equal(equipped.ok, true);
  if (equipped.ok) {
    assert.equal(equipped.profile.loadout.cigaretteId, 'furongwang');
  }

  // Legacy stored profile lacking cigaretteId migrates cleanly to DEFAULT_LOADOUT.cigaretteId
  const rawLegacy = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  const legacyLoadout = { ...(rawLegacy.loadout as Record<string, unknown>) };
  delete legacyLoadout.cigaretteId;
  rawLegacy.loadout = legacyLoadout;
  const parsed = parseStoredProfile(rawLegacy);
  assert.ok(parsed !== null);
  assert.equal(parsed.loadout.cigaretteId, DEFAULT_LOADOUT.cigaretteId);
});

test('Lobby enforces authoritative smoke/chalk_dust disruption, blocks shooter turn, and rejects cue chalking when stock hits 0', () => {
  const clock = { now: 1_000_000 };
  const lobby = new Lobby(() => clock.now);
  const a = new Peer();
  const b = new Peer();

  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3, setupMode: 'open', cigaretteId: 'hongtashan' });
  const made = a.take('room');
  say(lobby, b, { t: 'join', v: PROTOCOL, name: 'Bob', code: made.code, cigaretteId: 'hongtashan' });
  const roomA = a.take('room');
  b.take('room');
  assert.equal(roomA.disruptionSeats?.length, 2);
  assert.ok(roomA.state !== null);

  const shooterSeat = roomA.state.turn;
  const nonShooterSeat = 1 - shooterSeat;
  const shooter = shooterSeat === 0 ? a : b;
  const nonShooter = nonShooterSeat === 0 ? a : b;

  // Shooter attempting self-disruption is rejected
  say(lobby, shooter, { t: 'disrupt', kind: 'smoke' });
  shooter.take('reject');

  // Non-shooter smokes cleanly
  say(lobby, nonShooter, { t: 'disrupt', kind: 'smoke' });
  const dA = a.take('disrupt');
  const dB = b.take('disrupt');
  assert.equal(dA.event.kind, 'smoke');
  assert.equal(dA.seatState.puffsRemaining, 6);
  assert.equal(dB.seatState.puffsRemaining, 6);

  // Non-shooter dusts pocket 4 times across DR windows to exhaust shared chalk stock
  for (let i = 0; i < 4; i++) {
    clock.now += DISRUPTION_DR_WINDOW_MS + 100;
    say(lobby, nonShooter, { t: 'disrupt', kind: 'chalk_dust' });
    const ev = nonShooter.take('disrupt');
    shooter.take('disrupt');
    assert.equal(ev.event.kind, 'chalk_dust');
    assert.ok(Math.abs((ev.chalkStock?.[nonShooterSeat] ?? -1) - (1 - (i + 1) * 0.25)) < 1e-6);
  }

  // Non-shooter cue chalking is now rejected by authoritative server
  say(lobby, nonShooter, { t: 'chalk', amount: 0.5 });
  const rejected = nonShooter.take('reject');
  assert.equal(rejected.state?.chalkStock?.[nonShooterSeat], 0);
});

test('WS create/join/loadout enforces ProfileStore cigarette ownership and preserves busyUntil on loadout switch', () => {
  const tmpDir = fs.mkdtempSync(join(os.tmpdir(), 'snooker-cig-auth-'));
  try {
    const store = new ProfileStore(tmpDir, () => 10_000);
    store.login('NewPlayer');
    const clock = { now: 1_000_000 };
    const lobby = new Lobby(() => clock.now, {
      resolvePlayerCigarette: (name, requested) => store.resolveAuthorizedCigarette(name, requested),
    });
    const a = new Peer();
    const b = new Peer();

    // NewPlayer tries to spoof unowned 'cohiba' via WS create -> sanitized down to 'hongtashan'
    say(lobby, a, { t: 'create', v: PROTOCOL, name: 'NewPlayer', bestOf: 3, cigaretteId: 'cohiba' });
    const roomCreate = a.take('room');
    assert.equal(roomCreate.players[0].cigaretteId, DEFAULT_CIGARETTE_ID);

    // Joiner also tries to spoof unowned 'cohiba' via WS join -> sanitized down to 'hongtashan'
    say(lobby, b, { t: 'join', v: PROTOCOL, name: 'GuestTwo', code: roomCreate.code, cigaretteId: 'cohiba' });
    const roomStartA = a.take('room');
    b.take('room');
    assert.equal(roomStartA.players[0].cigaretteId, DEFAULT_CIGARETTE_ID);
    assert.equal(roomStartA.players[1].cigaretteId, DEFAULT_CIGARETTE_ID);

    const shooterSeat = roomStartA.state!.turn;
    const nonShooterSeat = 1 - shooterSeat;
    const nonShooter = nonShooterSeat === 0 ? a : b;
    const shooter = shooterSeat === 0 ? a : b;

    // Unlock 'liqun' for NewPlayer and try loadout switch right after chalk_dust
    store.recordProgressForExistingOrEnsure(
      'NewPlayer',
      {
        kind: 'match',
        recordId: 'unlock-liqun',
        variant: 'snooker',
        mode: 'ai',
        won: true,
        aiDifficulty: 'club',
        totalPots: 6,
      },
      true,
    );

    say(lobby, nonShooter, { t: 'disrupt', kind: 'chalk_dust' });
    a.take('disrupt');
    b.take('disrupt');

    // Sending loadout right after chalk_dust MUST NOT clear the 2.2s busyUntil lock,
    // and attempting unowned 'cohiba' in WS loadout still falls back to authorized brand
    say(lobby, nonShooter, { t: 'loadout', cigaretteId: 'cohiba' });
    const playersMsg = nonShooter.take('players');
    shooter.take('players');
    assert.notEqual(playersMsg.players[nonShooterSeat].cigaretteId, 'cohiba');
    assert.ok((playersMsg.disruptionSeats?.[nonShooterSeat]?.busyUntil ?? 0) > clock.now);

    clock.now += 500;
    say(lobby, nonShooter, { t: 'disrupt', kind: 'smoke' });
    nonShooter.take('reject');

    // Shoot triggers room.busyUntil -> disruption mid-shot MUST be rejected by server
    clock.now += DISRUPTION_DR_WINDOW_MS + 100;
    say(lobby, shooter, {
      t: 'shoot',
      cmd: {
        cue: [BAULK_X - 0.1, 0.18],
        nominated: -1,
        shot: { dx: 1, dz: -0.06, ec: Math.cos(0.04), es: Math.sin(0.04), oa: 0, ob: 0, speed: 3.8 },
      },
    });
    a.take('shot');
    b.take('shot');
    say(lobby, nonShooter, { t: 'disrupt', kind: 'smoke' });
    nonShooter.take('reject');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fixed setupMode standardizes cigarette endurance & optical depth while open keeps brand stats', () => {
  const fixedSpec = resolveEffectiveCigaretteSpec('cohiba', 'fixed');
  assert.equal(fixedSpec.puffsPerFrame, STANDARD_CIGARETTE_PUFFS);

  const openSpec = resolveEffectiveCigaretteSpec('cohiba', 'open');
  assert.equal(openSpec.puffsPerFrame, 10);

  const fixedStates = createSeatDisruptionStates(2, ['hongtashan', 'cohiba'], 'fixed');
  assert.equal(fixedStates[0].puffsTotal, 7);
  assert.equal(fixedStates[1].puffsTotal, 7);

  const openStates = createSeatDisruptionStates(2, ['hongtashan', 'cohiba'], 'open');
  assert.equal(openStates[0].puffsTotal, 7);
  assert.equal(openStates[1].puffsTotal, 10);
});

test('empty table returns null target, NaN inputs stay safe, and infiniteChalkStock preserves challenge mode', () => {
  const frame = newFrame(77, 0, [0, 0], 1, { variant: 'chinese8', playerCount: 2 });
  const emptyOn = frame.on.map(() => false);
  emptyOn[0] = true;
  const emptyTarget = pickSmokeTargetAndStand({
    xz: frame.xz,
    on: emptyOn,
    spec: VARIANTS.chinese8.table,
    sight: { cueX: Number.NaN, cueZ: Number.NaN, dirX: Number.NaN, dirZ: 0, active: true },
  });
  assert.equal(emptyTarget, null);

  const challengeMatch = new Match(1, 55, {
    variant: 'snooker',
    playerCount: 2,
    infiniteChalkStock: true,
  });
  challengeMatch.state.chalkStock = [0];
  assert.notEqual(challengeMatch.chalk(0, 0.5), null, 'challenge mode never locks cue chalking');
});

test('AvatarWorldModel left-arm IK stays connected during smoke & chalk_dust animations and keeps cigarette at mouthSocket across stances', () => {
  const spec = TABLE_SPECS.snooker12;
  const pool = new AvatarPool('standard', 0.5, 'medium');
  const avatar = pool.getSeat(1)!;
  assert.ok(avatar);

  const baseMotion: ResolvedSeatMotion = {
    seat: 1,
    activity: 'standing',
    x: 1.8,
    z: 1.2,
    yaw: -2.1,
    speed: 0,
    walkPhase: 0,
    aimCueX: -1.1,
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
    activeAction: null,
    gazeTarget: [0, 0.03, 0],
    idleClock: 0.4,
  };
  const idlePose = solveAvatarKinematics(baseMotion, spec);
  avatar.setCigaretteState({ cigaretteId: 'cohiba', puffsTotal: 10, puffsRemaining: 9, stubbedOut: false });

  // Idle standing: cigarette sits canonically at mouthSocket
  avatar.applyPose(idlePose, { fade: 0, activeEmoteLabel: null, dt: 0.016 });
  const cigRoot = avatar.getCigaretteRoot();
  assert.equal(cigRoot.visible, true, 'opponent cigarette must be visible while standing off-turn');
  assert.ok(
    cigRoot.position.distanceTo(idlePose.mouthSocketPos) < 1e-5,
    'idle cigarette must be mounted at mouthSocket',
  );

  // Aiming / bridging stance: cigarette remains mounted at mouthSocket
  const aimingPose = solveAvatarKinematics({ ...baseMotion, activity: 'aiming', usingRest: false }, spec);
  avatar.applyPose(aimingPose, { fade: 0, activeEmoteLabel: null, dt: 0.016 });
  assert.equal(cigRoot.visible, true, 'cigarette must remain visible in mouth during aiming/bridging');
  assert.ok(
    cigRoot.position.distanceTo(aimingPose.mouthSocketPos) < 1e-5,
    'aiming cigarette must stay at mouthSocket',
  );

  // Smoking animation during exhale (t = 1.30s): arm stays connected & cigarette space-switches to leftHand
  const smokePose = solveAvatarKinematics(
    {
      ...baseMotion,
      activeAction: {
        kind: 'smoke',
        elapsed: 1.30,
        duration: 2.35,
        originX: 1.8,
        originY: 0.75,
        originZ: 1.2,
        dirX: -0.8,
        dirY: -0.2,
        dirZ: -0.5,
        targetX: 0.2,
        targetZ: 0.2,
        playerDirected: true,
        seed: 7,
      },
    },
    spec,
  );
  avatar.applyPose(smokePose, { fade: 0, activeEmoteLabel: null, dt: 0.016 });
  const sh = avatar.getBoneNode('leftUpperArm').position;
  const el = avatar.getBoneNode('leftLowerArm').position;
  const ha = avatar.getBoneNode('leftHand').position;
  assert.ok(Math.abs(sh.distanceTo(el) - AVATAR_DIMENSIONS.upperArmLen) < 0.003);
  assert.ok(Math.abs(el.distanceTo(ha) - AVATAR_DIMENSIONS.forearmLen) < 0.003);
  assert.ok(smokePose.cigarette.spaceWeightHand > 0.9, 'smoke exhale switches cigarette to leftHand space');
  assert.ok(
    cigRoot.position.distanceTo(smokePose.mouthSocketPos) > 0.03,
    'smoke exhale pulls cigarette away from mouthSocket with leftHand',
  );

  // Chalk dust animation: left arm connected & cigarette stays visible at mouthSocket
  const chalkDustPose = solveAvatarKinematics(
    {
      ...baseMotion,
      activeAction: {
        kind: 'chalk_dust',
        elapsed: 0.45,
        duration: 1.5,
        originX: 1.8,
        originY: 0.65,
        originZ: 1.2,
        dirX: -0.8,
        dirY: -0.3,
        dirZ: -0.5,
        targetX: 0.2,
        targetZ: 0.2,
        playerDirected: false,
        seed: 8,
      },
    },
    spec,
  );
  avatar.applyPose(chalkDustPose, { fade: 0, activeEmoteLabel: null, dt: 0.016 });
  assert.ok(Math.abs(sh.distanceTo(el) - AVATAR_DIMENSIONS.upperArmLen) < 0.003);
  assert.ok(Math.abs(el.distanceTo(ha) - AVATAR_DIMENSIONS.forearmLen) < 0.003);
  assert.equal(cigRoot.visible, true, 'cigarette remains in mouth during chalk_dust');

  // Stubbed out hides cigarette cleanly
  avatar.setCigaretteState({ cigaretteId: 'cohiba', puffsTotal: 10, puffsRemaining: 0, stubbedOut: true });
  avatar.applyPose(idlePose, { fade: 0, activeEmoteLabel: null, dt: 0.016 });
  assert.equal(cigRoot.visible, false);

  pool.dispose();
});

test('player-directed smoke aim validation, evaluateSmokePhase curve, and Lobby late-join sync', () => {
  const states = createSeatDisruptionStates(2, ['hongtashan', 'zhonghua'], 'open');
  const dr = createInitialDrState();
  const game = newFrame(42, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  const res = validateAndConsumeDisruption({
    kind: 'smoke',
    seat: 1,
    shooterSeat: game.turn,
    phaseOver: false,
    chalkStock: CHALK_STOCK_INITIAL,
    chalkColorHex: 0x3b82f6,
    xz: game.xz,
    on: game.on,
    spec: TABLE_SPECS.snooker12,
    sight: { cueX: -1.2, cueZ: 0, dirX: 1, dirZ: 0, active: false },
    actorPos: [-2.5, 0.4],
    aim: {
      originX: 99,
      originY: 9,
      originZ: -99,
      dirX: 1,
      dirY: 4,
      dirZ: 0,
      targetX: 0.4,
      targetZ: -0.2,
    },
    seatStates: states,
    drState: dr,
    setupMode: 'open',
    nowMs: 120_000,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.event.playerDirected, true);
  assert.equal(res.event.animDurationSec, SMOKE_ANIM_DURATION_SEC);
  assert.ok(Math.hypot(res.event.originX - (-2.5), res.event.originZ - 0.4) <= 0.451);
  assert.equal(res.event.originY, 1.35);
  assert.ok(Math.abs(Math.hypot(res.event.dirX, res.event.dirY, res.event.dirZ) - 1) < 1e-5);
  assert.ok(res.event.dirY >= -0.82 && res.event.dirY <= 0.251);
  assert.equal(parseSmokeAimTarget({ targetX: 'bad' }), null);

  const reach = evaluateSmokePhase(0.2);
  const inhale = evaluateSmokePhase(0.55);
  const exhale = evaluateSmokePhase(1.30);
  const done = evaluateSmokePhase(SMOKE_ANIM_DURATION_SEC + 0.1);
  assert.equal(reach.phase, 'reach');
  assert.equal(inhale.phase, 'inhale');
  assert.ok(inhale.inhaleGlow > 0.7);
  assert.equal(exhale.phase, 'exhale');
  assert.ok(exhale.cigInHandWeight > 0.9);
  assert.ok(exhale.exhaleWeight > 0.6);
  assert.equal(done.phase, 'done');
  assert.equal(done.cigInHandWeight, 0);

  const clock = { now: 2_000_000 };
  const lobby = new Lobby(() => clock.now);
  const a = new Peer();
  const b = new Peer();
  const specPeer = new Peer();

  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3, setupMode: 'open', cigaretteId: 'hongtashan' });
  const made = a.take('room');
  say(lobby, b, { t: 'join', v: PROTOCOL, name: 'Bob', code: made.code, cigaretteId: 'hongtashan' });
  const roomB = b.take('room');
  a.take('room');
  const turn = roomB.state!.turn;
  const nonShooter = turn === 0 ? b : a;
  const nonSeat = 1 - turn;

  say(lobby, a, {
    t: 'presence',
    p: { m: 'standing', x: -2.4, z: 0.2, yaw: 0.3, ey: 0.84, cx: 0, cz: 0, dx: 0.95, dz: 0.3, el: 0.04, oa: 0, ob: 0, pull: 0, lp: -0.32, hg: 'closed-loop', seq: 5 },
  });
  const gotPres = b.take('presence');
  assert.equal(gotPres.p.lp, -0.32);
  assert.equal(gotPres.p.hg, 'closed-loop');

  say(lobby, nonShooter, {
    t: 'disrupt',
    kind: 'smoke',
    aim: { originX: -2.1, originY: 0.72, originZ: 0.2, dirX: 0.9, dirY: -0.35, dirZ: -0.1, targetX: 0.1, targetZ: -0.05 },
  });
  nonShooter.take('disrupt');
  say(lobby, nonShooter, { t: 'emote', emote: 'applaud' });
  nonShooter.take('emote');

  say(lobby, specPeer, { t: 'spectate', v: PROTOCOL, name: 'Spec', code: made.code });
  const specRoom = specPeer.take('room');
  assert.equal(specRoom.activeActions?.[nonSeat]?.kind, 'smoke');
  assert.equal(specRoom.activeEmotes?.[nonSeat]?.emote, 'applaud');
});

test('ballistic smoke blow carries particles across full 12ft table onto target balls without face-blob', () => {
  const states = createSeatDisruptionStates(2, ['hongtashan', 'zhonghua'], 'open');
  const dr = createInitialDrState();
  const game = newFrame(42, 0, [0, 0], 1, { variant: 'snooker', playerCount: 2 });
  const aim = {
    originX: -2.4,
    originY: 0.75,
    originZ: 0.3,
    dirX: 3.2,
    dirY: -0.71,
    dirZ: -0.4,
    targetX: 0.8,
    targetZ: -0.1,
  };
  const dLen = Math.hypot(aim.dirX, aim.dirY, aim.dirZ);
  const res = validateAndConsumeDisruption({
    kind: 'smoke',
    seat: 1,
    shooterSeat: game.turn,
    phaseOver: false,
    chalkStock: CHALK_STOCK_INITIAL,
    chalkColorHex: 0x3b82f6,
    xz: game.xz,
    on: game.on,
    spec: TABLE_SPECS.snooker12,
    sight: { cueX: -1.2, cueZ: 0, dirX: 1, dirZ: 0, active: false },
    actorPos: [-2.4, 0.3],
    aim: { ...aim, dirX: aim.dirX / dLen, dirY: aim.dirY / dLen, dirZ: aim.dirZ / dLen },
    seatStates: states,
    drState: dr,
    setupMode: 'open',
    nowMs: 250_000,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.ok(Math.abs(res.event.targetX - 0.8) < 0.06, `targetX=${res.event.targetX} reaches across table`);
  assert.ok(Math.abs(res.event.targetZ - (-0.1)) < 0.06, `targetZ=${res.event.targetZ} reaches across table`);

  const fx = new DisruptionEffects();
  fx.spawnSmokePlume(res.event, 'open');
  fx.update(0.08);
  const early = fx.getActiveParticleSnapshot();
  assert.ok(early.length > 0);
  const avgEarlySize = early.reduce((s, p) => s + p.size, 0) / early.length;
  assert.ok(avgEarlySize < 0.18, `early lip jet size=${avgEarlySize.toFixed(3)} stays compact`);

  for (let i = 0; i < 21; i++) {
    fx.update(0.05);
  }
  const landed = fx.getActiveParticleSnapshot();
  assert.ok(landed.length >= 45);
  let onTarget = 0;
  for (const p of landed) {
    const distToTarget = Math.hypot(p.x - res.event.targetX, p.z - res.event.targetZ);
    if (distToTarget <= 0.65 && p.y >= 0.02 && p.y <= 0.22) {
      onTarget++;
    }
  }
  assert.ok(onTarget / landed.length >= 0.85, `expected >=85% landed on target balls, got ${onTarget}/${landed.length}`);
  fx.dispose();
});
