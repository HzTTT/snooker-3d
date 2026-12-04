import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import {
  CIGARETTE_BRANDS,
  CIGARETTE_BRAND_IDS,
  DEFAULT_CIGARETTE_ID,
  MAX_SMOKE_OPTICAL_DEPTH,
  getCigaretteBrand,
} from '../shared/cigarettes.ts';
import { ROOM_HX, ROOM_HZ } from '../shared/constants.ts';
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
import { VARIANTS } from '../shared/variants.ts';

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
    assert.ok(brand.smoke.opticalDepth > 0 && brand.smoke.opticalDepth <= MAX_SMOKE_OPTICAL_DEPTH);
    const minTransmittance = Math.exp(-brand.smoke.opticalDepth);
    assert.ok(minTransmittance >= 0.65, `${brand.id} transmittance ${minTransmittance} dropped below 0.65`);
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

  // 1st and 2nd smoke puffs within DR window scale optical depth: 1.0 -> 0.55; 3rd within 20s -> immune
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
  assert.equal(r2.event.drScale, 0.55);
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

test('Lobby enforces authoritative smoke/chalk_dust disruption and rejects cue chalking when stock hits 0', () => {
  const clock = { now: 1_000_000 };
  const lobby = new Lobby(() => clock.now);
  const a = new Peer();
  const b = new Peer();

  say(lobby, a, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 3, cigaretteId: 'hongtashan' });
  const made = a.take('room');
  say(lobby, b, { t: 'join', v: PROTOCOL, name: 'Bob', code: made.code, cigaretteId: 'hongtashan' });
  const roomA = a.take('room');
  b.take('room');
  assert.equal(roomA.disruptionSeats?.length, 2);

  // Seat 1 smokes cleanly
  say(lobby, b, { t: 'disrupt', kind: 'smoke' });
  const dA = a.take('disrupt');
  const dB = b.take('disrupt');
  assert.equal(dA.event.kind, 'smoke');
  assert.equal(dA.seatState.puffsRemaining, 6);
  assert.equal(dB.seatState.puffsRemaining, 6);

  // Seat 0 dusts pocket 4 times across DR windows to exhaust shared chalk stock
  for (let i = 0; i < 4; i++) {
    clock.now += DISRUPTION_DR_WINDOW_MS + 100;
    say(lobby, a, { t: 'disrupt', kind: 'chalk_dust' });
    const ev = a.take('disrupt');
    b.take('disrupt');
    assert.equal(ev.event.kind, 'chalk_dust');
    assert.ok(Math.abs((ev.chalkStock?.[0] ?? -1) - (1 - (i + 1) * 0.25)) < 1e-6);
  }

  // Seat 0 cue chalking is now rejected by authoritative server
  say(lobby, a, { t: 'chalk', amount: 0.5 });
  const rejected = a.take('reject');
  assert.equal(rejected.state?.chalkStock?.[0], 0);
});
