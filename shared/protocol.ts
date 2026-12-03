// Messages exchanged between a client and the server (JSON over one WebSocket).

import type { ShotCmd, ShotResult } from './match.ts';
import type { Call, GameState } from './rules.ts';

export const PROTOCOL = 1;
export const BEST_OF = [1, 3, 5, 7, 9] as const;
export const NAME_MAX = 16;

/** Live pose of a player, relayed to the opponent a few times a second. */
export interface Pose {
  /** 0 standing, 1 down on the shot. */
  m: number;
  /** Eye position. */
  ex: number; ey: number; ez: number;
  /** Cue ball position (differs from the state's while the ball is in hand). */
  cx: number; cz: number;
  /** Aim direction, elevation (radians), tip offset (ball radii) and how far the cue is drawn back (m). */
  dx: number; dz: number; el: number; oa: number; ob: number; pull: number;
}

export interface PlayerInfo {
  name: string;
  online: boolean;
  /** Asked for the next frame (or a rematch). */
  ready: boolean;
}

export type RoomError = 'noRoom' | 'full' | 'bad' | 'version';

export type ClientMsg =
  | { t: 'create'; v: number; name: string; bestOf: number }
  | { t: 'join'; v: number; name: string; code: string }
  | { t: 'rejoin'; v: number; code: string; token: string }
  | { t: 'shoot'; cmd: ShotCmd }
  | { t: 'decide'; what: 'putBack' | 'replace' }
  | { t: 'concede' }
  | { t: 'next' }
  | { t: 'pose'; p: Pose }
  | { t: 'ping'; ts: number };

export type ServerMsg =
  /** Full picture of the room: answer to create / join / rejoin. */
  | { t: 'room'; code: string; seat: number; token: string; bestOf: number; players: PlayerInfo[]; state: GameState | null }
  | { t: 'players'; players: PlayerInfo[] }
  /** A frame starts. */
  | { t: 'frame'; state: GameState }
  | { t: 'shot'; seat: number; cmd: ShotCmd; result: ShotResult }
  /** A ruling that involved no stroke (put back, replaced, conceded). */
  | { t: 'update'; state: GameState; calls: Call[] }
  /** The last command was refused; `state` is where the game stands. */
  | { t: 'reject'; state: GameState | null }
  | { t: 'pose'; p: Pose }
  | { t: 'error'; code: RoomError }
  | { t: 'pong'; ts: number };
