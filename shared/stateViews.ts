// Non-invasive variant & phase narrowing views over the wire-stable GameState shape.
// Simulation-safe: pure runtime type guards with zero mutation, zero Date.now, zero transcendentals.

import { asSeatIndex, isSeatIndex } from './branded.ts';
import type { SeatIndex } from './branded.ts';
import type { CardState } from './cards.ts';
import type { GameState, Phase } from './rules.ts';

export type SnookerPhase = 'reds' | 'colours' | 'respot' | 'over';
export type PoolPhase = 'play' | 'over';
export type EightBallVariant = 'chinese8' | 'cards';
export type ChaseVariant = 'chase9' | 'chase6' | 'chase4';

export type SnookerStateView = GameState & {
  readonly variant: 'snooker';
  readonly phase: SnookerPhase;
};

export type EightBallStateView = GameState & {
  readonly variant: EightBallVariant;
  readonly phase: PoolPhase;
};

export type Chinese8StateView = GameState & {
  readonly variant: 'chinese8';
  readonly phase: PoolPhase;
};

export type CardsStateView = GameState & {
  readonly variant: 'cards';
  readonly phase: PoolPhase;
  readonly cardState: CardState;
};

export type ChaseStateView = GameState & {
  readonly variant: ChaseVariant;
  readonly phase: PoolPhase;
};

export type ActiveGameStateView = GameState & {
  readonly phase: Exclude<Phase, 'over'>;
};

export type OverGameStateView = GameState & {
  readonly phase: 'over';
  readonly winner: SeatIndex;
};

export type NarrowedGameStateView =
  | SnookerStateView
  | Chinese8StateView
  | CardsStateView
  | ChaseStateView;

export function isSnookerPhase(phase: Phase): phase is SnookerPhase {
  return phase === 'reds' || phase === 'colours' || phase === 'respot' || phase === 'over';
}

export function isPoolPhase(phase: Phase): phase is PoolPhase {
  return phase === 'play' || phase === 'over';
}

export function isSnookerState(state: GameState): state is SnookerStateView {
  return state.variant === 'snooker' && isSnookerPhase(state.phase);
}

export function isEightBallState(state: GameState): state is EightBallStateView {
  return (state.variant === 'chinese8' || state.variant === 'cards') && isPoolPhase(state.phase);
}

export function isChinese8State(state: GameState): state is Chinese8StateView {
  return state.variant === 'chinese8' && isPoolPhase(state.phase);
}

export function isCardsState(state: GameState): state is CardsStateView {
  return state.variant === 'cards' && isPoolPhase(state.phase) && state.cardState !== undefined;
}

export function isChaseState(state: GameState): state is ChaseStateView {
  return (
    (state.variant === 'chase9' || state.variant === 'chase6' || state.variant === 'chase4') &&
    isPoolPhase(state.phase)
  );
}

export function isActiveGameState(state: GameState): state is ActiveGameStateView {
  return state.phase !== 'over';
}

export function isOverGameState(state: GameState): state is OverGameStateView {
  return state.phase === 'over' && isSeatIndex(state.winner, state.playerCount);
}

/** Narrow a wire `GameState` into a variant-discriminated union view, or `null` if inconsistent. */
export function narrowGameState(state: GameState): NarrowedGameStateView | null {
  if (isSnookerState(state)) return state;
  if (isChinese8State(state)) return state;
  if (isCardsState(state)) return state;
  if (isChaseState(state)) return state;
  return null;
}

/** Return the validated active `SeatIndex` for `state.turn`, or `null` if out of range. */
export function getActiveTurnSeat(state: GameState): SeatIndex | null {
  return asSeatIndex(state.turn, state.playerCount);
}
