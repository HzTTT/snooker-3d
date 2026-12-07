import type { AvatarActivity, EmoteEvent, EmoteId, SeatActiveAction, SeatPresence } from './avatar.ts';
import type { CigaretteBrandId } from './cigarettes.ts';
import type { DisruptionEvent, DisruptionKind, SeatDisruptionState, SmokeAimTarget } from './disruption.ts';
import type { CueBagSpec, CueMaintenanceState, SetupMode, TableTierId } from './equipment.ts';
import type { EtiquetteResolutionEvent, PendingFlukeAck } from './etiquette.ts';
import type { ShotCmd, ShotResult } from './match.ts';
import type { CueStyleId, HandicapPlan } from './progression.ts';
import type { Call, GameState } from './rules.ts';
import type { ShotClockSec, ShotClockState } from './shotClock.ts';
import type { GameVariant } from './variants.ts';

export type { AvatarActivity, EmoteEvent, EmoteId, EtiquetteResolutionEvent, PendingFlukeAck, SeatActiveAction, SeatPresence, ShotClockSec, ShotClockState, SmokeAimTarget };

export const PROTOCOL = 1;
export const BEST_OF = [1, 3, 5, 7, 9] as const;
export const NAME_MAX = 16;
export const MAX_SPECTATORS = 16;
export const WS_CLOSE_REPLACED = 4000;

export type RoomRole = 'player' | 'spectator';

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
  cueStyle?: CueStyleId;
  cigaretteId?: CigaretteBrandId;
}

export interface SpectatorInfo {
  name: string;
}

export type RoomError = 'noRoom' | 'full' | 'bad' | 'version';

export type ClientMsg =
  | {
      t: 'create';
      v: number;
      name: string;
      bestOf: number;
      variant?: GameVariant;
      playerCount?: number;
      tableTier?: TableTierId;
      setupMode?: SetupMode;
      handicap?: boolean;
      shotClockSec?: ShotClockSec;
      cueBag?: CueBagSpec;
      cueStyle?: CueStyleId;
      cigaretteId?: CigaretteBrandId;
    }
  | {
      t: 'join';
      v: number;
      name: string;
      code: string;
      cueBag?: CueBagSpec;
      cueStyle?: CueStyleId;
      cigaretteId?: CigaretteBrandId;
    }
  | { t: 'spectate'; v: number; name: string; code: string }
  | { t: 'rejoin'; v: number; code: string; token: string }
  | { t: 'shoot'; cmd: ShotCmd }
  | { t: 'decide'; what: 'putBack' | 'replace' }
  | { t: 'concede' }
  | { t: 'next' }
  | { t: 'pose'; p: Pose }
  | { t: 'presence'; p: SeatPresence }
  | { t: 'emote'; emote: EmoteId }
  | { t: 'disrupt'; kind: DisruptionKind; targetBall?: number; pocketId?: number; aim?: SmokeAimTarget }
  | { t: 'loadout'; cueStyle?: CueStyleId; cigaretteId?: CigaretteBrandId }
  | { t: 'chalk'; amount: number }
  | { t: 'play_card'; cardId: string }
  | { t: 'ping'; ts: number };

export type RoomMsg = {
  t: 'room';
  code: string;
  bestOf: number;
  variant: GameVariant;
  playerCount: number;
  tableTier: TableTierId;
  setupMode: SetupMode;
  handicap: boolean;
  handicapPlan: HandicapPlan | null;
  seatBags: CueBagSpec[];
  seatMaintenance?: CueMaintenanceState[];
  players: PlayerInfo[];
  spectators: SpectatorInfo[];
  state: GameState | null;
  presences?: (SeatPresence | null)[];
  activeActions?: (SeatActiveAction | null)[];
  activeEmotes?: (EmoteEvent | null)[];
  pendingFluke?: PendingFlukeAck | null;
  disruptionSeats?: SeatDisruptionState[];
  shotClockSec?: ShotClockSec;
  shotClock?: ShotClockState | null;
  serverNow?: number;
} & (
  | { role: 'player'; seat: number; token: string }
  | { role: 'spectator'; seat: null; token: null }
);

export type ServerMsg =
  | RoomMsg
  | { t: 'players'; players: PlayerInfo[]; disruptionSeats?: SeatDisruptionState[]; serverNow?: number }
  | { t: 'spectators'; spectators: SpectatorInfo[] }
  | { t: 'frame'; state: GameState; shotClock?: ShotClockState | null; serverNow: number }
  | {
      t: 'shot';
      seat: number;
      cmd: ShotCmd;
      result: ShotResult;
      shotMaintenance?: CueMaintenanceState;
      seatMaintenance?: CueMaintenanceState[];
      pendingFluke?: PendingFlukeAck | null;
      shotClock?: ShotClockState | null;
      serverNow: number;
    }
  | {
      t: 'update';
      state: GameState;
      calls: Call[];
      pendingFluke?: PendingFlukeAck | null;
      shotClock?: ShotClockState | null;
      serverNow?: number;
    }
  | { t: 'reject'; state: GameState | null; shotClock?: ShotClockState | null; serverNow: number }
  | { t: 'pose'; seat: number; p: Pose }
  | { t: 'presence'; seat: number; p: SeatPresence }
  | { t: 'emote'; seat: number; emote: EmoteId; ts: number; serverNow: number }
  | { t: 'etiquette'; event: EtiquetteResolutionEvent; serverNow: number }
  | {
      t: 'disrupt';
      event: DisruptionEvent;
      seatState: SeatDisruptionState;
      chalkStock?: number[];
      serverNow: number;
    }
  | { t: 'chalk'; seat: number; chalk: number; chalkStock?: number }
  | { t: 'card_played'; seat: number; cardId: string; state: GameState }
  | { t: 'error'; code: RoomError }
  | { t: 'pong'; ts: number };
