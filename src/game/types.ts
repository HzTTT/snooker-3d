import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import type { GameState } from '../../shared/rules.ts';
import type { QualityName } from '../render/engine.ts';

export type GameMode = 'practice' | 'ai' | 'online';
export type AiDifficulty = 'club' | 'county' | 'pro';
export type GuideLevel = 0 | 1 | 2;
export type Stance = 'walk' | 'down' | 'overhead';
export type ScreenState = 'menu' | 'lobby' | 'table';
export type PracticeDrill = 'standard' | 'lineup' | 'colours';

export interface Settings {
  quality: QualityName;
  guideLevel: GuideLevel;
  volume: number;
  ambience: boolean;
  sensitivity: number;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'high',
  guideLevel: 2,
  volume: 0.8,
  ambience: true,
  sensitivity: 1,
};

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
