import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import type { CueStyleId, HandGestureId, NewlyUnlocked } from '../../shared/progression.ts';
import type { GameState } from '../../shared/rules.ts';
import type { QualityName } from '../render/engine.ts';
import type { BridgeAccessoryId } from './bridge.ts';

export type GameMode = 'practice' | 'ai' | 'online';
export type AiDifficulty = 'club' | 'county' | 'pro';
export type Stance = 'walk' | 'down' | 'overhead';
export type SpectatorStance = 'walk' | 'broadcast' | 'overhead';
export type TableStance = Stance | 'broadcast';
export type ScreenState = 'menu' | 'lobby' | 'table';
export type PracticeDrill = 'standard' | 'lineup' | 'colours' | 'endgame';

export interface Settings {
  quality: QualityName;
  qualityManual?: boolean;
  bridgeAccessory: BridgeAccessoryId;
  cueStyle: CueStyleId;
  handGesture: HandGestureId;
  volume: number;
  ambience: boolean;
  autoChalk: boolean;
  sensitivity: number;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'medium',
  bridgeAccessory: 'none',
  cueStyle: 'classic',
  handGesture: 'classic-open',
  volume: 0.8,
  ambience: true,
  autoChalk: false,
  sensitivity: 1,
};

export interface MatchEndSummary {
  ratingDelta: number;
  newRating: number | null;
  newlyUnlocked: NewlyUnlocked;
}

export interface AimState {
  yaw: number;
  el: number;
  minEl: number;
  oa: number;
  ob: number;
  power: number;
  nominated: number;
}

export type PlayPhase =
  | { kind: 'place'; x: number; z: number; valid: boolean }
  | { kind: 'aim'; stance: Stance; drawing: boolean; pull: number }
  | { kind: 'stroke'; seat: number; cmd: ShotCmd; result: ShotResult; replay: boolean }
  | { kind: 'wait'; stance: 'walk' | 'overhead'; aiThinking: boolean }
  | { kind: 'spectate'; stance: SpectatorStance }
  | { kind: 'decide'; canPutBack: boolean; missed: boolean }
  | { kind: 'frameOver'; winner: number; matchWinner: number };

export interface ShotRecord {
  preState: GameState;
  seat: number;
  cmd: ShotCmd;
  result: ShotResult;
}

export interface Callout {
  title: string;
  subtitle: string;
  tone: 'gold' | 'foul' | 'break' | 'win';
}
