import assert from 'node:assert/strict';
import test from 'node:test';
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
import { Match } from '../shared/match.ts';
import { World } from '../shared/physics.ts';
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
