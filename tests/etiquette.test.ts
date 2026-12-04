import assert from 'node:assert/strict';
import test from 'node:test';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import { ProfileStore } from '../server/store.ts';
import type { EmoteEvent } from '../shared/avatar.ts';
import { createInitialCardState } from '../shared/cards.ts';
import { BALL_R, BLACK, CUE, HL, HW, SPOTS, YELLOW } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import {
  FLUKE_ACK_WINDOW_MS,
  FLUKE_REASON_LABELS_ZH,
  INITIAL_SPORTSMANSHIP_RATING,
  applyCleanMatchSportsmanship,
  applyEtiquetteOutcome,
  classifyFlukeShot,
  createDefaultSportsmanship,
  isFlukeReason,
  isHonorBadgeVisible,
  parseEtiquetteResolution,
  parsePendingFlukeAck,
  parseSportsmanshipState,
  sportsmanshipRewardMultiplier,
  sportsmanshipTierForRating,
} from '../shared/etiquette.ts';
import type { EtiquetteResolutionEvent, PendingFlukeAck } from '../shared/etiquette.ts';
import { MAX_SHOT_SECONDS, Match, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { World } from '../shared/physics.ts';
import {
  applyProgressEvent,
  createDefaultProfile,
  normalizeUsername,
  parseProgressEvent,
  parseStoredProfile,
} from '../shared/progression.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';
import { applyShot, newFrame } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { classifyShotTelemetry, observeShot } from '../shared/telemetry.ts';
import { getVariant } from '../shared/variants.ts';
import { LocalSession } from '../src/game/session.ts';

function strokeFor(
  s: GameState,
  dx: number,
  dz: number,
  speed: number,
  oa = 0,
  ob = 0,
  nominated = -1,
): ShotCmd {
  const spec = getVariant(s.variant).table;
  const el = minElevation(s.xz, s.on, dx, dz, oa, ob, spec);
  return { shot: { dx, dz, ec: Math.cos(el), es: Math.sin(el), oa, ob, speed }, nominated, cue: null };
}

function sparseSnooker(balls: readonly (readonly [number, number, number])[]): GameState {
  const s = newFrame(1, 0, [0, 0], 1);
  s.on.fill(false);
  s.inHand = false;
  s.shotNo = 2;
  for (const [id, x, z] of balls) {
    s.on[id] = true;
    s.xz[id * 2] = x;
    s.xz[id * 2 + 1] = z;
  }
  return s;
}

function runPhysicsShot(state: GameState, cmd: ShotCmd) {
  const world = World.forVariant(state.variant);
  const pre = startShot(world, state, cmd);
  assert.ok(pre, 'startShot accepted');
  world.simulate(MAX_SHOT_SECONDS);
  const seen = observeShot(world, pre, cmd.nominated, cmd.shot);
  const { state: post, calls } = applyShot(pre, seen.nominated, seen.outcome);
  const telemetry = classifyShotTelemetry(pre, cmd, seen.raw, seen.outcome, post, calls, world.geo);
  return { pre, post, calls, seen, telemetry };
}

test('sportsmanship rating, tiers, graduated sanctions, and recovery behave cleanly', () => {
  const def = createDefaultSportsmanship();
  assert.equal(def.rating, INITIAL_SPORTSMANSHIP_RATING);
  assert.equal(def.tier, 'B');
  assert.equal(sportsmanshipRewardMultiplier(def), 1.0);
  assert.equal(isHonorBadgeVisible(def), false);

  assert.equal(sportsmanshipTierForRating(95), 'S');
  assert.equal(sportsmanshipTierForRating(85), 'A');
  assert.equal(sportsmanshipTierForRating(70), 'B');
  assert.equal(sportsmanshipTierForRating(55), 'C');
  assert.equal(sportsmanshipTierForRating(35), 'D');
  assert.equal(sportsmanshipTierForRating(34), 'E');

  const ack1 = applyEtiquetteOutcome(def, 'acknowledged');
  assert.equal(ack1.sanctionLevel, 0);
  assert.equal(ack1.srDelta, 3);
  assert.equal(ack1.next.rating, 83);
  const ack2 = applyEtiquetteOutcome(ack1.next, 'acknowledged');
  assert.equal(ack2.next.rating, 86);
  assert.equal(ack2.next.tier, 'A');
  assert.equal(isHonorBadgeVisible(ack2.next), true);

  const snub1 = applyEtiquetteOutcome(ack2.next, 'snubbed');
  assert.equal(snub1.sanctionLevel, 1);
  assert.equal(snub1.srDelta, 0);
  assert.equal(snub1.next.rating, 86);
  assert.equal(snub1.next.recentSnubStreak, 1);
  assert.equal(isHonorBadgeVisible(snub1.next), false);

  const snub2 = applyEtiquetteOutcome(snub1.next, 'snubbed');
  assert.equal(snub2.sanctionLevel, 2);
  assert.equal(snub2.srDelta, -6);
  assert.equal(snub2.next.rating, 80);

  const snub3 = applyEtiquetteOutcome(snub2.next, 'snubbed');
  assert.equal(snub3.sanctionLevel, 3);
  assert.equal(snub3.srDelta, -12);
  assert.equal(snub3.next.rating, 68);
  assert.equal(snub3.next.tier, 'C');
  assert.equal(snub3.rewardMultiplier, 0.9);

  const snub4 = applyEtiquetteOutcome(snub3.next, 'snubbed');
  assert.equal(snub4.sanctionLevel, 3);
  assert.equal(snub4.srDelta, -12);
  assert.equal(snub4.next.rating, 56);

  const snub5 = applyEtiquetteOutcome(snub4.next, 'snubbed');
  assert.equal(snub5.next.rating, 44);
  assert.equal(snub5.next.tier, 'D');
  assert.equal(snub5.rewardMultiplier, 0.8);

  const recovered = applyCleanMatchSportsmanship(snub5.next, false);
  assert.equal(recovered.rating, 46);
  assert.equal(recovered.cleanMatchStreak, 1);
  assert.equal(recovered.recentSnubStreak, 4);

  const ackReset = applyEtiquetteOutcome(recovered, 'acknowledged');
  assert.equal(ackReset.next.recentSnubStreak, 0);
  assert.equal(ackReset.next.rating, 49);
});

test('etiquette boundary parsers accept valid payloads and reject malformed ones', () => {
  assert.equal(FLUKE_ACK_WINDOW_MS, 4500);
  assert.equal(isFlukeReason('miscue_pot'), true);
  assert.equal(isFlukeReason('wrong_pocket'), true);
  assert.equal(isFlukeReason('unintended_ball'), true);
  assert.equal(isFlukeReason('safety_fluke'), true);
  assert.equal(isFlukeReason('other'), false);
  for (const r of ['miscue_pot', 'wrong_pocket', 'unintended_ball', 'safety_fluke'] as const) {
    assert.ok(FLUKE_REASON_LABELS_ZH[r].length > 0);
  }

  assert.deepEqual(parseSportsmanshipState(undefined), createDefaultSportsmanship());
  assert.equal(parseSportsmanshipState({ rating: 999 }), null);
  assert.equal(parseSportsmanshipState('bad'), null);

  const validPending = {
    id: 'f1:s3',
    seat: 0,
    reason: 'wrong_pocket',
    openedAt: 1000,
    deadlineAt: 5500,
    frameOver: false,
  };
  assert.deepEqual(parsePendingFlukeAck(validPending), validPending);
  assert.equal(parsePendingFlukeAck({ ...validPending, reason: 'bad' }), null);

  const validRes = {
    id: 'f1:s3',
    seat: 0,
    kind: 'snubbed',
    reason: 'unintended_ball',
    sanctionLevel: 2,
    srDelta: -6,
    rewardMultiplier: 1,
    ts: 6000,
  };
  assert.deepEqual(parseEtiquetteResolution(validRes), validRes);
  assert.equal(parseEtiquetteResolution({ ...validRes, sanctionLevel: 9 }), null);
});

test('real physics SDT: deliberate straight, thin cut, 1-rail bank, 1-step plant, pool break, and cards modifiers do not false-alarm', () => {
  const straight = sparseSnooker([
    [CUE, 0, 0.45],
    [1, 0, HW - 0.06],
    [BLACK, -0.8, -0.5],
  ]);
  const rStraight = runPhysicsShot(straight, strokeFor(straight, 0, 1, 1.8, 0, -0.25));
  assert.equal(rStraight.telemetry.hadFoul, false);
  assert.equal(rStraight.telemetry.legalPots, 1);
  assert.equal(rStraight.telemetry.fluke, null);

  const redX = 0;
  const redZ = 0.58;
  const cutRad = (60 * Math.PI) / 180;
  const dirX = Math.sin(cutRad);
  const dirZ = Math.cos(cutRad);
  const thinCut = sparseSnooker([
    [CUE, redX - dirX * 0.45, redZ - 2 * BALL_R - dirZ * 0.45],
    [1, redX, redZ],
    [BLACK, -0.8, -0.5],
  ]);
  const rThin = runPhysicsShot(thinCut, strokeFor(thinCut, dirX, dirZ, 2.7));
  assert.equal(rThin.telemetry.legalPots, 1);
  assert.equal(rThin.telemetry.fluke, null);

  const bankX = 0.20;
  const bankZ = -0.45;
  const bounceZ = -(HW - BALL_R * 0.916);
  const mirrorZ = 2 * bounceZ - HW;
  const bdx = -0.10 - bankX;
  const bdz = mirrorZ - bankZ;
  const blen = Math.hypot(bdx, bdz);
  const bux = bdx / blen;
  const buz = bdz / blen;
  const bankState = sparseSnooker([
    [CUE, bankX - bux * 0.28, bankZ - buz * 0.28],
    [1, bankX, bankZ],
    [BLACK, SPOTS[BLACK - YELLOW][0], SPOTS[BLACK - YELLOW][1]],
  ]);
  const rBank = runPhysicsShot(bankState, strokeFor(bankState, bux, buz, 3.4));
  assert.equal(rBank.telemetry.legalPots, 1);
  assert.ok(rBank.telemetry.tags.includes('bank_shot'));
  assert.equal(rBank.telemetry.fluke, null);

  const plantState = sparseSnooker([
    [CUE, 0, 0.30],
    [1, 0, 0.67],
    [2, 0, 0.76],
    [BLACK, SPOTS[BLACK - YELLOW][0], SPOTS[BLACK - YELLOW][1]],
  ]);
  const rPlant = runPhysicsShot(plantState, strokeFor(plantState, 0, 1, 2.0));
  assert.ok(rPlant.telemetry.tags.includes('plant_combo'));
  assert.equal(rPlant.telemetry.fluke, null);

  const breakPre = newFrame(1, 0, [0, 0], 1, { variant: 'chinese8' });
  breakPre.inHand = false;
  breakPre.on[CUE] = true;
  breakPre.shotNo = 0;
  const breakWorld = World.forVariant('chinese8');
  const breakTel = classifyShotTelemetry(
    breakPre,
    strokeFor(breakPre, 1, 0, 4.0),
    {
      miscued: true,
      cueCushionsBeforeFirstHit: 0,
      pottedPockets: { 1: 0 },
      pottedCushionBeforePot: [],
      pottedPlantBalls: [],
      cuePreX: breakPre.xz[0],
      cuePreZ: breakPre.xz[1],
      cuePostX: 0,
      cuePostZ: 0,
      cueOnPost: true,
      firstHitPreX: 0.6,
      firstHitPreZ: 0,
      wasSnookered: false,
    },
    {
      firstHit: 1,
      potted: [1],
      cuePotted: false,
      cueOff: false,
      off: [],
      jump: false,
      push: false,
      touchingOn: -1,
      xz: breakPre.xz.slice(),
      on: breakPre.on.slice(),
      cushionAfterFirstHit: true,
      breakRailCount: 4,
    },
    { ...breakPre, shotNo: 1 },
    [{ k: 'pot', ball: 1, pts: 1 }],
    breakWorld.geo,
  );
  assert.equal(breakTel.fluke, null);

  const cardsState = sparseSnooker([
    [CUE, 0, 0.45],
    [1, 0, HW - 0.06],
    [BLACK, -0.8, -0.5],
  ]);
  cardsState.variant = 'cards';
  cardsState.chalk = [0, 0];
  cardsState.cardState = createInitialCardState(2, 7);
  cardsState.cardState.pendingModifiers = { forcedSpinX: 1.5 };
  const cardsTel = classifyShotTelemetry(
    cardsState,
    strokeFor(cardsState, 0, 1, 2.0),
    {
      miscued: true,
      cueCushionsBeforeFirstHit: 0,
      pottedPockets: { 1: 4 },
      pottedCushionBeforePot: [],
      pottedPlantBalls: [],
      cuePreX: 0,
      cuePreZ: 0.45,
      cuePostX: 0,
      cuePostZ: 0.6,
      cueOnPost: true,
      firstHitPreX: 0,
      firstHitPreZ: HW - 0.06,
      wasSnookered: false,
    },
    {
      firstHit: 1,
      potted: [1],
      cuePotted: false,
      cueOff: false,
      off: [],
      jump: false,
      push: false,
      touchingOn: -1,
      xz: cardsState.xz.slice(),
      on: cardsState.on.slice(),
      cushionAfterFirstHit: true,
    },
    { ...cardsState, shotNo: 3 },
    [{ k: 'pot', ball: 1, pts: 1 }],
    breakWorld.geo,
  );
  assert.equal(cardsTel.fluke, null);
});

test('real physics fluke classifier catches miscue pots, wrong-pocket rebounds, and unintended stray pots', () => {
  const miscueState = sparseSnooker([
    [CUE, 0, HW - 0.16],
    [1, 0, HW - 0.05],
    [BLACK, -0.8, -0.5],
  ]);
  miscueState.chalk = [0, 0];
  const m = new Match(1, 7, { variant: 'snooker' });
  m.state = miscueState;
  const miscueRes = m.shoot(0, strokeFor(miscueState, 0, 1, 2.0, 0, -0.45));
  assert.ok(miscueRes);
  assert.equal(miscueRes.telemetry.hadFoul, false);
  assert.equal(miscueRes.telemetry.miscued, true);
  assert.equal(miscueRes.telemetry.legalPots, 1);
  assert.equal(miscueRes.telemetry.fluke?.reason, 'miscue_pot');

  const wrongPocketState = sparseSnooker([
    [CUE, -0.35, 0.30],
    [1, 0.25, 0.55],
    [BLACK, -0.8, -0.5],
  ]);
  const rWrong = classifyFlukeShot({
    pre: wrongPocketState,
    aimDx: 1,
    aimDz: 0.42,
    hadFoul: false,
    legalPottedBalls: [1],
    outcome: {
      firstHit: 1,
      potted: [1],
      cuePotted: false,
      cueOff: false,
      off: [],
      jump: false,
      push: false,
      touchingOn: -1,
      xz: wrongPocketState.xz.slice(),
      on: wrongPocketState.on.slice(),
    },
    raw: {
      miscued: false,
      cueCushionsBeforeFirstHit: 0,
      pottedPockets: { 1: 4 },
      pottedCushionBeforePot: [1],
      pottedPlantBalls: [],
      ballCushionCount: { 1: 2 },
      cuePreX: -0.35,
      cuePreZ: 0.30,
    },
    tableGeo: World.forVariant('snooker').geo,
  });
  assert.ok(rWrong);
  assert.equal(rWrong.reason, 'wrong_pocket');

  const strayState = sparseSnooker([
    [CUE, 0, 0.32],
    [1, 0, 0.65],
    [2, 0.14, 0.78],
    [BLACK, -0.8, -0.5],
  ]);
  const strayPos2X = 0.14;
  const strayPos2Z = 0.78;
  const strayPocket = World.forVariant('snooker').geo.pockets[4];
  const awayDx = strayPos2X - strayPocket.px;
  const awayDz = strayPos2Z - strayPocket.pz;
  const strayTel = classifyFlukeShot({
    pre: strayState,
    aimDx: 0,
    aimDz: 1,
    hadFoul: false,
    legalPottedBalls: [2],
    outcome: {
      firstHit: 1,
      potted: [2],
      cuePotted: false,
      cueOff: false,
      off: [],
      jump: false,
      push: false,
      touchingOn: -1,
      xz: strayState.xz.slice(),
      on: strayState.on.slice(),
    },
    raw: {
      miscued: false,
      cueCushionsBeforeFirstHit: 0,
      pottedPockets: { 2: 0 },
      pottedCushionBeforePot: [],
      pottedPlantBalls: [2],
      ballCushionCount: { 2: 0 },
      ballBallHitsAfterFirst: { 2: 1 },
      cuePreX: 0,
      cuePreZ: 0.32,
    },
    tableGeo: World.forVariant('snooker').geo,
  });
  assert.ok(strayTel);
  assert.equal(strayTel.reason, 'unintended_ball');
  assert.ok(Math.hypot(awayDx, awayDz) > 0);
});

test('progression keeps Elo RatingBook isolated from Sportsmanship Rating and scales rewards on repeated snubs', () => {
  const user = normalizeUsername('EtiquettePro');
  assert.ok(user);
  let profile = createDefaultProfile(user, 1000);
  const initialRating = profile.stats.rating;
  const initialRatingsJson = JSON.stringify(profile.stats.ratings);

  const parsedEv = parseProgressEvent({
    kind: 'etiquette',
    recordId: 'et:1',
    variant: 'snooker',
    mode: 'online',
    outcome: 'acknowledged',
    reason: 'wrong_pocket',
  });
  assert.ok(parsedEv);
  assert.equal(parseProgressEvent({ ...parsedEv, reason: 'invalid' }), null);

  profile = applyProgressEvent(profile, parsedEv, 1001).profile;
  assert.equal(profile.sportsmanship.rating, 83);
  assert.equal(profile.stats.rating, initialRating);
  assert.equal(JSON.stringify(profile.stats.ratings), initialRatingsJson);

  for (let i = 1; i <= 4; i++) {
    profile = applyProgressEvent(
      profile,
      {
        kind: 'etiquette',
        recordId: `et:snub:${i}`,
        variant: 'snooker',
        mode: 'online',
        outcome: 'snubbed',
        reason: 'miscue_pot',
      },
      1000 + i * 100,
    ).profile;
  }
  assert.equal(profile.sportsmanship.rating, 53);
  assert.equal(profile.sportsmanship.tier, 'D');
  assert.equal(sportsmanshipRewardMultiplier(profile.sportsmanship), 0.8);
  assert.equal(isHonorBadgeVisible(profile.sportsmanship), false);
  assert.equal(profile.stats.rating, initialRating);
  assert.equal(JSON.stringify(profile.stats.ratings), initialRatingsJson);

  const chipsBefore = profile.economy.chips;
  const potRes = applyProgressEvent(
    profile,
    {
      kind: 'shot',
      recordId: 'shot:pot1',
      variant: 'snooker',
      mode: 'online',
      pots: 1,
      snookerBreak: 1,
      potStreak: 1,
    },
    2000,
  );
  assert.ok(potRes.newlyUnlocked.achievements.includes('first_pot'));
  assert.equal(potRes.profile.economy.chips - chipsBefore, Math.round(40 * 0.8));

  const legacyRaw = JSON.parse(JSON.stringify(createDefaultProfile(user, 1000))) as Record<string, unknown>;
  delete legacyRaw.sportsmanship;
  const migrated = parseStoredProfile(legacyRaw);
  assert.ok(migrated);
  assert.equal(migrated.sportsmanship.rating, 80);
  assert.equal(migrated.sportsmanship.tier, 'B');
});

test('ProfileStore persists etiquette outcomes and forwards hadFlukeSnub on online matches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'snooker-etiquette-store-'));
  try {
    const store = new ProfileStore(dir);
    store.login('Alice');

    const ack = store.recordEtiquetteOutcome('Alice', 'snooker', 'rec:1', 'acknowledged', 'miscue_pot');
    assert.equal(ack.sanctionLevel, 0);
    assert.equal(ack.srDelta, 3);
    assert.equal(store.getUser('Alice')?.profile.sportsmanship.rating, 83);

    const snub1 = store.recordEtiquetteOutcome('Alice', 'snooker', 'rec:2', 'snubbed', 'wrong_pocket');
    assert.equal(snub1.sanctionLevel, 1);
    assert.equal(snub1.srDelta, 0);

    const snub2 = store.recordEtiquetteOutcome('Alice', 'snooker', 'rec:3', 'snubbed', 'wrong_pocket');
    assert.equal(snub2.sanctionLevel, 2);
    assert.equal(snub2.srDelta, -6);

    store.recordOnlineMatch(
      [
        { name: 'Alice', won: true, hadFlukeSnub: false },
        { name: 'Player 2', won: false, hadFlukeSnub: false },
      ],
      'snooker',
      'match:1',
    );
    const afterMatch = store.getUser('Alice')?.profile.sportsmanship;
    assert.ok(afterMatch);
    assert.equal(afterMatch.rating, 79);
    assert.equal(afterMatch.cleanMatchStreak, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

class MockConn implements Conn {
  readonly inbox: ServerMsg[] = [];
  sent = 0;

  send(msg: ServerMsg): void {
    this.sent++;
    this.inbox.push(JSON.parse(JSON.stringify(msg)));
  }

  close(): void {}

  take<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> {
    while (this.inbox.length > 0) {
      const m = this.inbox.shift();
      if (m?.t === t) return m as Extract<ServerMsg, { t: T }>;
    }
    throw new Error(`missing message ${t}`);
  }

  drain(): ServerMsg[] {
    return this.inbox.splice(0, this.inbox.length);
  }
}

function sendClient(lobby: Lobby, conn: Conn, msg: ClientMsg): void {
  lobby.handle(conn, JSON.stringify(msg));
}

function findMiscueFlukeSetup(lobby: Lobby): { code: string; seat0: MockConn; seat1: MockConn; roomToken0: string } {
  const seat0 = new MockConn();
  const seat1 = new MockConn();
  sendClient(lobby, seat0, { t: 'create', v: PROTOCOL, name: 'Alice', bestOf: 1, variant: 'snooker' });
  const r0 = seat0.take('room');
  sendClient(lobby, seat1, { t: 'join', v: PROTOCOL, name: 'Bob', code: r0.code });
  const r0Started = seat0.take('room');
  seat1.take('room');
  return { code: r0.code, seat0, seat1, roomToken0: r0Started.role === 'player' ? r0Started.token : '' };
}

test('Lobby fluke window opens on fluke, bypasses emote cooldown on apologize, handles timeout/rejoin/frameOver, and graduates sanctions', () => {
  let now = 10_000;
  const lobby = new Lobby(() => now);
  const { code, seat0, seat1, roomToken0 } = findMiscueFlukeSetup(lobby);

  const internalRoom = (lobby as unknown as { rooms: Map<string, { match: Match; busyUntil: number }> }).rooms.get(code)!;
  const match = internalRoom.match;
  const miscueState = sparseSnooker([
    [CUE, 0, HW - 0.16],
    [1, 0, HW - 0.05],
    [BLACK, -0.8, -0.5],
  ]);
  miscueState.chalk = [0, 0];
  miscueState.turn = 0;
  match.state = miscueState;

  sendClient(lobby, seat0, { t: 'emote', emote: 'applaud' });
  seat0.take('emote');
  seat1.take('emote');

  now += 500;
  sendClient(lobby, seat0, { t: 'shoot', cmd: strokeFor(miscueState, 0, 1, 2.0, 0, -0.45) });
  const shotMsg = seat0.take('shot');
  seat1.take('shot');
  assert.ok(shotMsg.pendingFluke, 'fluke shot opens authoritative pendingFluke');
  assert.equal(shotMsg.pendingFluke?.reason, 'miscue_pot');
  assert.equal(shotMsg.pendingFluke?.seat, 0);

  sendClient(lobby, seat0, { t: 'emote', emote: 'apologize' });
  const apolEmote = seat0.take('emote');
  assert.equal(apolEmote.emote, 'apologize');
  const etAck = seat0.take('etiquette');
  assert.equal(etAck.event.kind, 'acknowledged');
  assert.equal(etAck.event.sanctionLevel, 0);
  assert.equal(seat1.take('etiquette').event.kind, 'acknowledged');

  const s2 = sparseSnooker([
    [CUE, 0, HW - 0.16],
    [1, 0, HW - 0.05],
    [BLACK, -0.8, -0.5],
  ]);
  s2.chalk = [0, 0];
  s2.turn = 0;
  match.state = s2;
  internalRoom.busyUntil = 0;
  now += 5000;
  sendClient(lobby, seat0, { t: 'shoot', cmd: strokeFor(s2, 0, 1, 2.0, 0, -0.45) });
  const shot2 = seat0.take('shot');
  seat1.take('shot');
  assert.ok(shot2.pendingFluke);
  now = shot2.pendingFluke!.deadlineAt + 10;
  lobby.tick();
  const snub1 = seat0.take('etiquette');
  assert.equal(snub1.event.kind, 'snubbed');
  assert.equal(snub1.event.sanctionLevel, 1);
  assert.equal(snub1.event.srDelta, 0);

  const s3 = sparseSnooker([
    [CUE, 0, HW - 0.16],
    [1, 0, HW - 0.05],
    [BLACK, -0.8, -0.5],
  ]);
  s3.chalk = [0, 0];
  s3.turn = 0;
  match.state = s3;
  internalRoom.busyUntil = 0;
  now += 1000;
  sendClient(lobby, seat0, { t: 'shoot', cmd: strokeFor(s3, 0, 1, 2.0, 0, -0.45) });
  const shot3 = seat0.take('shot');
  assert.ok(shot3.pendingFluke);

  const rejoined0 = new MockConn();
  now = shot3.pendingFluke!.openedAt + 500;
  sendClient(lobby, rejoined0, { t: 'rejoin', v: PROTOCOL, code, token: roomToken0 });
  const rejoinRoom = rejoined0.take('room');
  assert.ok(rejoinRoom.pendingFluke, 'rejoin restores active pendingFluke');
  assert.equal(rejoinRoom.pendingFluke?.id, shot3.pendingFluke?.id);

  const s4 = sparseSnooker([
    [CUE, 0, HW - 0.16],
    [1, 0, HW - 0.05],
    [BLACK, -0.8, -0.5],
  ]);
  s4.chalk = [0, 0];
  s4.turn = 0;
  match.state = s4;
  internalRoom.busyUntil = 0;
  now = shot3.pendingFluke!.deadlineAt + 10;
  sendClient(lobby, rejoined0, { t: 'shoot', cmd: strokeFor(s4, 0, 1, 2.0, 0, -0.45) });
  const snub2 = rejoined0.take('etiquette');
  assert.equal(snub2.event.kind, 'snubbed');
  assert.equal(snub2.event.sanctionLevel, 2);
  assert.equal(snub2.event.srDelta, -6);
  rejoined0.take('shot');

  const frameEndState = sparseSnooker([
    [CUE, 0, HW - 0.16],
    [BLACK, 0, HW - 0.05],
  ]);
  frameEndState.phase = 'respot';
  frameEndState.nextColour = BLACK;
  frameEndState.scores = [50, 50];
  frameEndState.chalk = [0, 0];
  frameEndState.turn = 0;
  match.state = frameEndState;
  internalRoom.busyUntil = 0;
  now += 5000;
  sendClient(lobby, rejoined0, { t: 'shoot', cmd: strokeFor(frameEndState, 0, 1, 2.0, 0, -0.45) });
  const shotFrameOver = rejoined0.take('shot');
  assert.ok(shotFrameOver.pendingFluke);
  assert.equal(shotFrameOver.pendingFluke?.frameOver, true);
  sendClient(lobby, rejoined0, { t: 'next' });
  const snub3 = rejoined0.take('etiquette');
  assert.equal(snub3.event.kind, 'snubbed');
  assert.equal(snub3.event.sanctionLevel, 3);
  assert.equal(snub3.event.srDelta, -12);
});

test('LocalSession VS AI mirrors AI apologize on AI fluke and resolves human fluke via apologize or next shot', async () => {
  const emotes: EmoteEvent[] = [];
  const pendingList: (PendingFlukeAck | null)[] = [];
  const resolutions: EtiquetteResolutionEvent[] = [];

  const initial = sparseSnooker([
    [CUE, 0, HW - 0.16],
    [1, 0, HW - 0.05],
    [BLACK, -0.8, -0.5],
  ]);
  initial.chalk = [0, 0];
  initial.turn = 0;

  const session = new LocalSession('ai', 'Alice', 1, 'club', 'lineup', {
    onRoom: () => {},
    onPlayers: () => {},
    onFrame: () => {},
    onShot: () => {},
    onUpdate: () => {},
    onPose: () => {},
    onEmote: (ev) => emotes.push(ev),
    onFlukePending: (p) => pendingList.push(p),
    onEtiquette: (e) => resolutions.push(e),
    onReject: () => {},
    onError: () => {},
  }, { initialState: initial });

  try {
    session.sendEmote('applaud');
    assert.equal(emotes.length, 1);

    session.shoot(strokeFor(initial, 0, 1, 2.0, 0, -0.45));
    assert.ok(pendingList.at(-1), 'human miscue pot opens pendingFluke');
    session.onShotPlaybackDone();

    session.sendEmote('apologize');
    assert.equal(emotes.at(-1)?.emote, 'apologize');
    assert.equal(resolutions.length, 1);
    assert.equal(resolutions[0].kind, 'acknowledged');
    assert.equal(pendingList.at(-1), null);

    const aiState = sparseSnooker([
      [CUE, 0, HW - 0.16],
      [1, 0, HW - 0.05],
      [BLACK, -0.8, -0.5],
    ]);
    aiState.chalk = [0, 0];
    aiState.turn = 1;
    session.replaceState(aiState);
    const matchObj = (session as unknown as { match: Match }).match;
    const aiRes = matchObj.shoot(1, strokeFor(aiState, 0, 1, 2.0, 0, -0.45));
    assert.ok(aiRes?.telemetry.fluke);
    (session as unknown as { pendingAiApologySeat: number | null }).pendingAiApologySeat = 1;
    (session as unknown as { state: GameState }).state = aiRes!.state;
    matchObj.state.turn = 0;
    (session as unknown as { state: GameState }).state.turn = 0;
    session.onShotPlaybackDone();

    await new Promise((r) => setTimeout(r, 520));
    assert.ok(emotes.some((e) => e.seat === 1 && e.emote === 'apologize'), 'AI auto-waves apologize on AI fluke');
  } finally {
    session.dispose();
  }
});
