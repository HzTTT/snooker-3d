import assert from 'node:assert/strict';
import test from 'node:test';
import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import {
  CARD_CATALOG,
  INITIAL_HAND_SIZE,
  MAX_HAND_SIZE,
  canPlayCard,
  createInitialCardState,
  getCardDef,
  onShotResolved,
  playCard,
} from '../shared/cards.ts';
import { minElevation } from '../shared/cue.ts';
import { DEFAULT_CUE_BAG, FULL_CUE_MAINTENANCE } from '../shared/equipment.ts';
import { MAX_SHOT_SECONDS, Match, startShot } from '../shared/match.ts';
import type { ShotCmd } from '../shared/match.ts';
import { World } from '../shared/physics.ts';
import {
  INITIAL_RATING,
  applyProgressEvent,
  buildLeaderboard,
  computeHandicap,
  createDefaultProfile,
  normalizeUsername,
  parseStoredProfile,
} from '../shared/progression.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';
import { getVariant } from '../shared/variants.ts';

test('CARD_CATALOG has exactly 100 cards with exact category and rarity distribution', () => {
  assert.equal(CARD_CATALOG.length, 100);

  const ids = new Set(CARD_CATALOG.map((c) => c.id));
  assert.equal(ids.size, 100);

  const cats = { interfere: 0, assist: 0, field: 0, counter: 0 };
  const rarities = { common: 0, rare: 0, epic: 0 };

  for (const card of CARD_CATALOG) {
    cats[card.category] += 1;
    rarities[card.rarity] += 1;
    assert.ok(card.nameZh.length > 0);
    assert.ok(card.descZh.length > 0);
  }

  assert.deepEqual(cats, { interfere: 40, assist: 25, field: 15, counter: 20 });
  assert.deepEqual(rarities, { common: 60, rare: 30, epic: 10 });
});

test('createInitialCardState shuffles deterministically, deals 2 cards, and enforces hand cap 3 + anti-snowball draw', () => {
  const s1 = createInitialCardState(12345, 2);
  const s2 = createInitialCardState(12345, 2);
  assert.deepEqual(s1, s2);
  assert.equal(s1.hands.length, 2);
  assert.equal(s1.hands[0].length, INITIAL_HAND_SIZE);
  assert.equal(s1.hands[1].length, INITIAL_HAND_SIZE);
  assert.equal(s1.deck.length, 100 - INITIAL_HAND_SIZE * 2);

  // Anti-snowball: when shooter 0 pots a ball (pottedCount > 0), opponent 1 draws 1 card
  const afterPot1 = onShotResolved(s1, 0, 1);
  assert.equal(afterPot1.hands[0].length, 2);
  assert.equal(afterPot1.hands[1].length, 3);

  // Another pot by shooter 0: opponent 1 draws 1 more, exceeding MAX_HAND_SIZE=3, oldest discarded
  const oldestBefore = afterPot1.hands[1][0];
  const afterPot2 = onShotResolved(afterPot1, 0, 1);
  assert.equal(afterPot2.hands[1].length, MAX_HAND_SIZE);
  assert.ok(!afterPot2.hands[1].includes(oldestBefore));
  assert.ok(afterPot2.discard.includes(oldestBefore));

  // No pot: no draw
  const afterMiss = onShotResolved(afterPot2, 0, 0);
  assert.deepEqual(afterMiss.hands, afterPot2.hands);
});

test('counter cards nullify, reflect, and clear_field behave deterministically', () => {
  const nullifyCard = CARD_CATALOG.find((c) => c.modifiers.counterAction === 'nullify')!;
  const reflectCard = CARD_CATALOG.find((c) => c.modifiers.counterAction === 'reflect')!;
  const clearFieldCard = CARD_CATALOG.find((c) => c.modifiers.counterAction === 'clear_field')!;
  const interferePocket = CARD_CATALOG.find((c) => c.category === 'interfere' && (c.modifiers.pocketScale ?? 1) < 1)!;
  const fieldCard = CARD_CATALOG.find((c) => c.category === 'field' && (c.modifiers.windX ?? 0) !== 0)!;

  let state = createInitialCardState(99, 2);
  state.hands[0] = [nullifyCard.id, reflectCard.id, clearFieldCard.id];
  state.hands[1] = [interferePocket.id, fieldCard.id];

  // Turn 0: opponent (seat 1) plays interferePocket, shooter (seat 0) plays nullify
  assert.equal(canPlayCard(state, 1, 0, interferePocket.id), true);
  state = playCard(state, 1, 0, interferePocket.id);
  assert.equal(canPlayCard(state, 1, 0, fieldCard.id), false); // 1 card per seat per shot
  assert.equal(state.pendingModifiers.pocketScale, interferePocket.modifiers.pocketScale);

  state = playCard(state, 0, 0, nullifyCard.id);
  assert.equal(state.pendingModifiers.pocketScale, undefined);

  // Next shot: opponent plays interferePocket, shooter plays reflect
  let sReflect = createInitialCardState(100, 2);
  sReflect.hands[0] = [reflectCard.id];
  sReflect.hands[1] = [interferePocket.id];
  sReflect = playCard(sReflect, 1, 0, interferePocket.id);
  sReflect = playCard(sReflect, 0, 0, reflectCard.id);
  assert.ok((sReflect.pendingModifiers.pocketScale ?? 1) > 1);

  // Field card + clear_field
  let sField = createInitialCardState(101, 2);
  sField.hands[0] = [clearFieldCard.id];
  sField.hands[1] = [fieldCard.id];
  sField = playCard(sField, 1, 0, fieldCard.id);
  assert.ok(sField.activeField !== null);
  assert.equal(sField.pendingModifiers.windX, fieldCard.modifiers.windX);

  sField = playCard(sField, 0, 0, clearFieldCard.id);
  assert.equal(sField.activeField, null);
  assert.equal(sField.pendingModifiers.windX, undefined);
});

test('Match with variant cards plays a card, simulates shot with physics modifiers, and preserves deterministic hashes', () => {
  const m1 = new Match(3, 42, { variant: 'cards', playerCount: 2 });
  const m2 = new Match(3, 42, { variant: 'cards', playerCount: 2 });
  assert.ok(m1.state.cardState);
  assert.equal(m1.state.variant, 'cards');

  const spec = getVariant('cards');
  const turn = m1.state.turn;
  const opp = 1 - turn;

  // Inject a deterministic wind/friction card into opponent's hand so we can test physics effect
  const windCard = CARD_CATALOG.find((c) => c.category === 'interfere' && (c.modifiers.windZ ?? 0) !== 0)!;
  m1.state.cardState!.hands[opp][0] = windCard.id;
  m2.state.cardState!.hands[opp][0] = windCard.id;

  const p1 = m1.playCard(opp, windCard.id);
  const p2 = m2.playCard(opp, windCard.id);
  assert.ok(p1 && p2);
  assert.equal(p1.cardId, windCard.id);
  assert.equal(m1.state.cardState!.pendingModifiers.windZ, windCard.modifiers.windZ);

  const elev = 0.05;
  const cmd = {
    shot: { dx: 1, dz: 0, ec: Math.cos(elev), es: Math.sin(elev), oa: 0, ob: 0, speed: 3.5 },
    nominated: -1,
    cue: [spec.table.lineX - 0.1, 0] as [number, number],
  };

  const r1 = m1.shoot(turn, cmd);
  const r2 = m2.shoot(turn, cmd);
  assert.ok(r1 && r2);
  assert.equal(r1.hash, r2.hash);
  assert.deepEqual(r1.state.xz, r2.state.xz);

  // Compare against a control match without any card played: hash must differ due to windZ modifier
  const mControl = new Match(3, 42, { variant: 'cards', playerCount: 2 });
  const rControl = mControl.shoot(turn, cmd);
  assert.ok(rControl);
  assert.notEqual(r1.hash, rControl.hash);

  // Also verify World with default/unset modifiers matches World without setModifiers
  const wA = World.forVariant('cards');
  const wB = World.forVariant('cards');
  wA.setLayout(mControl.state.xz, mControl.state.on);
  wB.setLayout(mControl.state.xz, mControl.state.on);
  wB.setModifiers(undefined);
  wA.strike({ dx: 1, dz: 0, ec: 1, es: 0, oa: 0, ob: 0, speed: 2.0 });
  wB.strike({ dx: 1, dz: 0, ec: 1, es: 0, oa: 0, ob: 0, speed: 2.0 });
  wA.simulate(10);
  wB.simulate(10);
  assert.equal(wA.hash(), wB.hash());
  assert.ok(getCardDef(windCard.id));
});

test('cards mode composes open-bag cue physics, tableTier pro roll, in-frame chalk, and card modifiers deterministically', () => {
  const customBag = {
    ...DEFAULT_CUE_BAG,
    cueStyle: 'carbon' as const,
    breakCue: 'phenolic_pro' as const,
    tipId: 'kamui_pro' as const,
    chalkId: 'taom_pro' as const,
  };
  const lowMaint = { ...FULL_CUE_MAINTENANCE, chalkCondition: 55, tipHealth: 75 };
  const match = new Match(3, 77, {
    variant: 'cards',
    playerCount: 2,
    tableTier: 'pro',
    setupMode: 'open',
    seatBags: [customBag, DEFAULT_CUE_BAG],
    seatMaintenance: [lowMaint, FULL_CUE_MAINTENANCE],
  });
  const turn = match.state.turn;
  const opp = 1 - turn;
  match.state.chalk[turn] = 0.62;

  const clothCard = CARD_CATALOG.find((c) => c.category === 'interfere' && (c.modifiers.frictionScale ?? 1) > 1.2)!;
  match.state.cardState!.hands[opp][0] = clothCard.id;
  assert.ok(match.playCard(opp, clothCard.id));

  const spec = getVariant('cards');
  const cuePos: [number, number] = [spec.table.lineX - 0.1, 0];
  const elev = 0.08;
  const cmd: ShotCmd = {
    shot: { dx: 1, dz: 0, ec: Math.cos(elev), es: Math.sin(elev), oa: 0.08, ob: -0.05, speed: 3.4 },
    nominated: -1,
    cue: cuePos,
  };

  const preWire = JSON.parse(JSON.stringify(match.state));
  const physics = match.resolvePhysicsFor(turn, true);
  const res = match.shoot(turn, cmd);
  assert.ok(res);

  const replayWorld = World.forVariant('cards', 'pro');
  const started = startShot(replayWorld, preWire, JSON.parse(JSON.stringify(cmd)) as ShotCmd, physics);
  assert.ok(started);
  replayWorld.simulate(MAX_SHOT_SECONDS);
  assert.equal(replayWorld.hash(), res.hash, 'client wire replay must match authoritative cards+pro+equipment hash');
});

test('mustBankFirst card enforces cushionBeforeFirstHit via observeShot telemetry pipeline', () => {
  const bankCard = CARD_CATALOG.find((c) => c.category === 'interfere' && c.modifiers.mustBankFirst === true)!;
  const match = new Match(3, 19, { variant: 'cards', playerCount: 2 });
  match.state.turn = 0;
  match.state.shotNo = 1;
  match.state.inHand = false;
  match.state.suits = ['solids', 'stripes'];
  match.state.on.fill(false);
  match.state.on[0] = true;
  match.state.on[1] = true;
  match.state.on[8] = true;
  match.state.xz[0] = -0.3;
  match.state.xz[1] = 0;
  match.state.xz[2] = 0.3;
  match.state.xz[3] = 0;
  match.state.xz[16] = 0.8;
  match.state.xz[17] = 0.3;

  const turn = 0;
  const opp = 1;
  match.state.cardState!.hands[opp][0] = bankCard.id;
  assert.ok(match.playCard(opp, bankCard.id));

  // Direct hit on ball 1 without hitting a rail first must trigger a noRail foul
  const spec = getVariant('cards');
  const elev = Math.max(0.05, minElevation(match.state.xz, match.state.on, 1, 0, 0, 0, spec.table) + 0.02);
  const direct = match.shoot(turn, {
    shot: { dx: 1, dz: 0, ec: Math.cos(elev), es: Math.sin(elev), oa: 0, ob: 0, speed: 1.8 },
    nominated: -1,
    cue: null,
  });
  assert.ok(direct);
  assert.ok(
    direct.calls.some((c) => c.k === 'foul' && c.reason === 'noRail'),
    'mustBankFirst must report noRail when cue hits object ball directly without banking first',
  );
});

test('progression supports cards ratings, leaderboard, rack handicap, and migrates legacy v2 profiles without cards ratings', () => {
  const user = normalizeUsername('CardShark');
  assert.ok(user);
  const base = createDefaultProfile(user, 1000);
  const rawLegacy = JSON.parse(JSON.stringify(base)) as {
    stats: { ratings: { online: Record<string, unknown>; ai: Record<string, unknown> } };
  };
  delete rawLegacy.stats.ratings.online.cards;
  delete rawLegacy.stats.ratings.ai.cards;

  const migrated = parseStoredProfile(rawLegacy);
  assert.ok(migrated, 'legacy v2 profile missing cards rating entries must migrate cleanly');
  assert.equal(migrated.stats.ratings.online.cards.rating, INITIAL_RATING);
  assert.equal(migrated.stats.ratings.ai.cards.rating, INITIAL_RATING);

  const afterMatch = applyProgressEvent(
    migrated,
    { kind: 'match', recordId: 'cards-m1', variant: 'cards', mode: 'online', won: true, opponentRating: 1050 },
    2000,
  );
  assert.ok(afterMatch.profile.stats.variantsPlayed.includes('cards'));
  assert.ok(afterMatch.profile.stats.ratings.online.cards.rating > INITIAL_RATING);

  const board = buildLeaderboard([afterMatch.profile], 'online', afterMatch.profile.key, 10, 'cards');
  assert.equal(board.variant, 'cards');
  assert.equal(board.entries.length, 1);
  assert.equal(board.entries[0].username, 'CardShark');

  const hcp = computeHandicap(1300, 1000, 'cards', 5);
  assert.equal(hcp.enabled, true);
  assert.deepEqual(hcp.startingScores, [0, 0]);
  assert.ok(hcp.raceTargets[0] > hcp.raceTargets[1], 'cards handicap adjusts eight-ball rack race targets');
});

test('Lobby synchronizes play_card to players and spectators and blocks spectator card play', () => {
  class Peer implements Conn {
    readonly inbox: ServerMsg[] = [];
    send(msg: ServerMsg): void {
      this.inbox.push(JSON.parse(JSON.stringify(msg)));
    }
    close(): void {}
  }
  const send = (lobby: Lobby, p: Peer, msg: ClientMsg) => lobby.handle(p, JSON.stringify(msg));

  const lobby = new Lobby(() => 1000);
  let host = new Peer();
  let guest = new Peer();
  let spec = new Peer();
  let validCard: string | undefined;
  let actorPeer: Peer = host;

  for (let attempt = 0; attempt < 10 && !validCard; attempt++) {
    host = new Peer();
    guest = new Peer();
    spec = new Peer();
    send(lobby, host, { t: 'create', v: PROTOCOL, name: 'Host', bestOf: 3, variant: 'cards', playerCount: 2 });
    const created = host.inbox.find((m) => m.t === 'room');
    assert.ok(created && created.t === 'room');

    send(lobby, spec, { t: 'spectate', v: PROTOCOL, name: 'Viewer', code: created.code });
    send(lobby, guest, { t: 'join', v: PROTOCOL, name: 'Guest', code: created.code });

    const startRoom = host.inbox.filter((m) => m.t === 'room').at(-1);
    assert.ok(startRoom && startRoom.t === 'room' && startRoom.state?.cardState);
    const specRoom = spec.inbox.filter((m) => m.t === 'room').at(-1);
    assert.ok(specRoom && specRoom.t === 'room' && specRoom.state?.cardState);

    const state = startRoom.state;
    const cs = state.cardState!;
    const turn = state.turn;
    const opp = 1 - turn;
    const turnCard = cs.hands[turn].find((id) => canPlayCard(cs, turn, turn, id));
    const oppCard = cs.hands[opp].find((id) => canPlayCard(cs, opp, turn, id));
    if (turnCard) {
      validCard = turnCard;
      actorPeer = turn === 0 ? host : guest;
    } else if (oppCard) {
      validCard = oppCard;
      actorPeer = opp === 0 ? host : guest;
    }
  }
  assert.ok(validCard, 'expected a playable card in initial cards hands');

  // Spectator must be rejected when attempting play_card
  spec.inbox.length = 0;
  send(lobby, spec, { t: 'play_card', cardId: validCard });
  const specReject = spec.inbox.find((m) => m.t === 'reject');
  assert.ok(specReject, 'spectator play_card must be rejected');

  // Seated player plays valid card -> broadcast reaches both players and spectator
  host.inbox.length = 0;
  guest.inbox.length = 0;
  spec.inbox.length = 0;
  send(lobby, actorPeer, { t: 'play_card', cardId: validCard });
  const hMsg = host.inbox.find((m) => m.t === 'card_played');
  const gMsg = guest.inbox.find((m) => m.t === 'card_played');
  const sMsg = spec.inbox.find((m) => m.t === 'card_played');
  assert.ok(hMsg && hMsg.t === 'card_played' && hMsg.cardId === validCard);
  assert.ok(gMsg && gMsg.t === 'card_played' && gMsg.cardId === validCard);
  assert.ok(sMsg && sMsg.t === 'card_played' && sMsg.cardId === validCard);
  assert.deepEqual(sMsg.state.cardState, hMsg.state.cardState);
});
