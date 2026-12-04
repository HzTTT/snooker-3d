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
  createInitialDrState,
  createSeatDisruptionStates,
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

test('AvatarWorldModel left-arm IK stays connected during smoke & chalk_dust animations and shows idle cigarette', () => {
  const spec = TABLE_SPECS.snooker12;
  const pool = new AvatarPool('standard', 0.5, 'medium');
  const avatar = pool.getSeat(1)!;
  assert.ok(avatar);

  const motion: ResolvedSeatMotion = {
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
    gazeTarget: [0, 0.03, 0],
    idleClock: 0.4,
  };
  const pose = solveAvatarKinematics(motion, spec);
  avatar.setCigaretteState({ cigaretteId: 'cohiba', puffsTotal: 10, puffsRemaining: 9, stubbedOut: false });

  // Idle standing: upright cue held on right hand, cigarette visible in free left hand
  avatar.applyPose(pose, { fade: 0, activeEmoteLabel: null, dt: 0.016 });
  const cigRoot = avatar.getBoneNode('leftHand').children.find((c) => c.name.startsWith('brand-cigarette-'));
  assert.ok(cigRoot && cigRoot.visible, 'opponent cigarette must be visible while standing off-turn');

  // Smoking animation: elbow and wrist maintain exact bone segment lengths (zero dislocation)
  avatar.triggerDisruptionAnim('smoke', 1.5);
  avatar.applyPose(pose, { fade: 0, activeEmoteLabel: null, dt: 0.5 });
  const sh = avatar.getBoneNode('leftUpperArm').position;
  const el = avatar.getBoneNode('leftLowerArm').position;
  const ha = avatar.getBoneNode('leftHand').position;
  assert.ok(Math.abs(sh.distanceTo(el) - AVATAR_DIMENSIONS.upperArmLen) < 0.003);
  assert.ok(Math.abs(el.distanceTo(ha) - AVATAR_DIMENSIONS.forearmLen) < 0.003);

  // Chalk dust animation: left arm connected & cigarette temporarily tucked away while holding chalk cube
  avatar.triggerDisruptionAnim('chalk_dust', 1.5);
  avatar.applyPose(pose, { fade: 0, activeEmoteLabel: null, dt: 0.45 });
  assert.ok(Math.abs(sh.distanceTo(el) - AVATAR_DIMENSIONS.upperArmLen) < 0.003);
  assert.ok(Math.abs(el.distanceTo(ha) - AVATAR_DIMENSIONS.forearmLen) < 0.003);
  assert.equal(cigRoot.visible, false);

  // Stubbed out hides cigarette cleanly
  avatar.setCigaretteState({ cigaretteId: 'cohiba', puffsTotal: 10, puffsRemaining: 0, stubbedOut: true });
  avatar.applyPose(pose, { fade: 0, activeEmoteLabel: null, dt: 2.0 });
  assert.equal(cigRoot.visible, false);

  pool.dispose();
});
