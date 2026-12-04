import type { ShotCmd, ShotResult } from './match.ts';
import type { Call, GameState } from './rules.ts';
import type { GameVariant } from './variants.ts';

export const PROTOCOL = 1;
export const BEST_OF = [1, 3, 5, 7, 9] as const;
export const NAME_MAX = 16;
export const WS_CLOSE_REPLACED = 4000;

export interface Pose {
  m: number;
  ex: number; ey: number; ez: number;
  cx: number; cz: number;
  dx: number; dz: number; el: number; oa: number; ob: number; pull: number;
  ch?: number;
}

export interface PlayerInfo {
  name: string;
  online: boolean;
  ready: boolean;
}

export type RoomError = 'noRoom' | 'full' | 'bad' | 'version';

export type ClientMsg =
  | { t: 'create'; v: number; name: string; bestOf: number; variant?: GameVariant; playerCount?: number }
  | { t: 'join'; v: number; name: string; code: string }
  | { t: 'rejoin'; v: number; code: string; token: string }
  | { t: 'shoot'; cmd: ShotCmd }
  | { t: 'decide'; what: 'putBack' | 'replace' }
  | { t: 'concede' }
  | { t: 'next' }
  | { t: 'pose'; p: Pose }
  | { t: 'chalk'; amount: number }
  | { t: 'ping'; ts: number };

export type ServerMsg =
  | {
      t: 'room';
      code: string;
      seat: number;
      token: string;
      bestOf: number;
      variant: GameVariant;
      playerCount: number;
      players: PlayerInfo[];
      state: GameState | null;
    }
  | { t: 'players'; players: PlayerInfo[] }
  | { t: 'frame'; state: GameState }
  | { t: 'shot'; seat: number; cmd: ShotCmd; result: ShotResult }
  | { t: 'update'; state: GameState; calls: Call[] }
  | { t: 'reject'; state: GameState | null }
  | { t: 'pose'; seat: number; p: Pose }
  | { t: 'chalk'; seat: number; chalk: number }
  | { t: 'error'; code: RoomError }
  | { t: 'pong'; ts: number };
