import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  asBallId,
  asSeatIndex,
  asServerEpochMs,
  asUserKey,
  isBallId,
  isRoomCode,
  isSeatIndex,
  isServerEpochMs,
  isUserKey,
  parseRoomCode,
} from '../shared/branded.ts';
import type { BallId, RoomCode, SeatIndex, ServerEpochMs, UserKey } from '../shared/branded.ts';
import { normalizeUsername } from '../shared/progression.ts';
import type { UserKey as ProgressionUserKey } from '../shared/progression.ts';
import { newFrame } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import {
  getActiveTurnSeat,
  isActiveGameState,
  isCardsState,
  isChaseState,
  isChinese8State,
  isEightBallState,
  isOverGameState,
  isSnookerState,
  narrowGameState,
} from '../shared/stateViews.ts';
import { MAX_BALLS, MAX_PLAYERS } from '../shared/variants.ts';

describe('shared/branded refinement constructors and guards', () => {
  it('validates and normalizes RoomCode values', () => {
    assert.equal(ROOM_CODE_LENGTH, 5);
    assert.equal(ROOM_CODE_ALPHABET.length, 32);

    const parsed: RoomCode | null = parseRoomCode('  ab23z\t');
    assert.equal(parsed, 'AB23Z');
    assert.equal(isRoomCode(parsed), true);
    assert.equal(isRoomCode('AB23Z'), true);
    assert.equal(isRoomCode('00000'), true);

    // Unnormalized strings fail isRoomCode, even when parseRoomCode normalizes them
    assert.equal(isRoomCode('ab23z'), false);
    assert.equal(isRoomCode(' AB23Z '), false);

    // Invalid lengths, characters, and non-strings fail both
    for (const bad of ['', 'ABCD', 'ABCDEF', 'AB-DE', 'AB_DE', 'AB DE', null, undefined, 12345, {}, []]) {
      assert.equal(parseRoomCode(bad), null, `expected null for ${String(bad)}`);
      assert.equal(isRoomCode(bad), false, `expected false for ${String(bad)}`);
    }
  });

  it('validates SeatIndex bounds against default MAX_PLAYERS and custom playerCount', () => {
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const seat: SeatIndex | null = asSeatIndex(i);
      assert.equal(seat, i);
      assert.equal(isSeatIndex(i), true);
    }

    assert.equal(asSeatIndex(-1), null);
    assert.equal(asSeatIndex(MAX_PLAYERS), null);
    assert.equal(asSeatIndex(0.5), null);
    assert.equal(asSeatIndex(Number.NaN), null);
    assert.equal(asSeatIndex(Number.POSITIVE_INFINITY), null);
    assert.equal(asSeatIndex('0'), null);
    assert.equal(isSeatIndex(null), false);

    // Custom playerCount narrowing
    assert.equal(asSeatIndex(1, 2), 1);
    assert.equal(asSeatIndex(2, 2), null);
    assert.equal(asSeatIndex(2, 3), 2);
    assert.equal(asSeatIndex(0, 0), null);
    assert.equal(asSeatIndex(0, MAX_PLAYERS + 1), null);
    assert.equal(asSeatIndex(0, 2.5), null);
  });

  it('validates BallId bounds against default MAX_BALLS and variant ball counts', () => {
    const cue: BallId | null = asBallId(0);
    assert.equal(cue, 0);
    assert.equal(asBallId(MAX_BALLS - 1), MAX_BALLS - 1);
    assert.equal(isBallId(15), true);

    assert.equal(asBallId(-1), null);
    assert.equal(asBallId(MAX_BALLS), null);
    assert.equal(asBallId(1.2), null);
    assert.equal(asBallId(Number.NaN), null);
    assert.equal(asBallId('1'), null);

    // 9-ball chase has 10 balls (0..9)
    assert.equal(asBallId(9, 10), 9);
    assert.equal(asBallId(10, 10), null);
    assert.equal(isBallId(0, 0), false);
    assert.equal(isBallId(0, MAX_BALLS + 1), false);
  });

  it('validates ServerEpochMs finite non-negative timestamps', () => {
    const t0: ServerEpochMs | null = asServerEpochMs(0);
    const t1: ServerEpochMs | null = asServerEpochMs(1_700_000_000_000);
    assert.equal(t0, 0);
    assert.equal(t1, 1_700_000_000_000);
    assert.equal(isServerEpochMs(123.45), true);

    for (const bad of [-1, -0.001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '100', null]) {
      assert.equal(asServerEpochMs(bad), null);
      assert.equal(isServerEpochMs(bad), false);
    }
  });

  it('validates and normalizes UserKey values consistently with username rules', () => {
    const key: UserKey | null = asUserKey('  Ronnie   O  ');
    assert.equal(key, 'ronnie o');
    assert.equal(isUserKey(key), true);
    assert.equal(isUserKey('Ronnie O'), false);
    assert.equal(isUserKey(' ronnie '), false);
    assert.equal(isUserKey('ronnie  o'), false);
    assert.equal(asUserKey(''), null);
    assert.equal(asUserKey('   \t\n '), null);
    assert.equal(asUserKey('a'.repeat(17)), null);
    assert.equal(asUserKey('a'.repeat(16)), 'a'.repeat(16));
    assert.equal(asUserKey('中'.repeat(16)), '中'.repeat(16));
    assert.equal(asUserKey('中'.repeat(17)), null);
    assert.equal(asUserKey(42), null);

    // Verify UserKey re-export compatibility with shared/progression.ts
    const normalized = normalizeUsername('  Ronnie   O  ');
    assert.ok(normalized !== null);
    const progKey: ProgressionUserKey = normalized.key;
    const brandedKey: UserKey = progKey;
    assert.equal(brandedKey, key);
    assert.equal(isUserKey(progKey), true);
  });
});

describe('shared/stateViews GameState narrowing helpers', () => {
  it('narrows snooker, chinese8, cards, and chase states without mutating GameState', () => {
    const snooker = newFrame(1, 0, [0, 0], 1, { variant: 'snooker' });
    assert.equal(isSnookerState(snooker), true);
    assert.equal(isEightBallState(snooker), false);
    assert.equal(isChaseState(snooker), false);
    assert.equal(isCardsState(snooker), false);
    assert.equal(isActiveGameState(snooker), true);
    assert.equal(isOverGameState(snooker), false);
    assert.equal(getActiveTurnSeat(snooker), 0);

    const narrowedSnooker = narrowGameState(snooker);
    assert.ok(narrowedSnooker !== null && narrowedSnooker.variant === 'snooker');
    assert.equal(narrowedSnooker.phase, 'reds');

    const chinese8 = newFrame(2, 1, [0, 0], 1, { variant: 'chinese8' });
    assert.equal(isEightBallState(chinese8), true);
    assert.equal(isChinese8State(chinese8), true);
    assert.equal(isCardsState(chinese8), false);
    assert.equal(getActiveTurnSeat(chinese8), 1);
    const narrowed8 = narrowGameState(chinese8);
    assert.ok(narrowed8 !== null && narrowed8.variant === 'chinese8');

    const cards = newFrame(3, 0, [0, 0], 1, { variant: 'cards' });
    assert.equal(isEightBallState(cards), true);
    assert.equal(isCardsState(cards), true);
    assert.equal(isChinese8State(cards), false);
    const narrowedCards = narrowGameState(cards);
    assert.ok(narrowedCards !== null && narrowedCards.variant === 'cards');
    assert.ok(Array.isArray(narrowedCards.cardState.hands));

    for (const variant of ['chase9', 'chase6', 'chase4'] as const) {
      const chase = newFrame(4, 2, [0, 0, 0], 1, { variant, playerCount: 3 });
      assert.equal(isChaseState(chase), true);
      assert.equal(isSnookerState(chase), false);
      assert.equal(getActiveTurnSeat(chase), 2);
      const narrowedChase = narrowGameState(chase);
      assert.ok(narrowedChase !== null && narrowedChase.variant === variant);
    }
  });

  it('rejects malformed variant/phase combinations and narrows over states with valid winner', () => {
    const overSnooker: GameState = {
      ...newFrame(5, 0, [0, 0], 1, { variant: 'snooker' }),
      phase: 'over',
      winner: 1,
    };
    assert.equal(isActiveGameState(overSnooker), false);
    assert.equal(isOverGameState(overSnooker), true);
    if (isOverGameState(overSnooker)) {
      const winner: SeatIndex = overSnooker.winner;
      assert.equal(winner, 1);
    }

    const overBadWinner: GameState = { ...overSnooker, winner: -1 };
    assert.equal(isOverGameState(overBadWinner), false);

    const invalidSnookerPhase: GameState = {
      ...newFrame(6, 0, [0, 0], 1, { variant: 'snooker' }),
      phase: 'play',
    };
    assert.equal(isSnookerState(invalidSnookerPhase), false);
    assert.equal(narrowGameState(invalidSnookerPhase), null);

    const cardsMissingState: GameState = {
      ...newFrame(7, 0, [0, 0], 1, { variant: 'cards' }),
      cardState: undefined,
    };
    assert.equal(isCardsState(cardsMissingState), false);
    assert.equal(narrowGameState(cardsMissingState), null);
  });
});
