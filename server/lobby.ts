import { randomBytes, randomInt } from 'node:crypto';

import {
  EMOTE_COOLDOWN_MS,
  POSE_BOUNDS,
  disruptionEventToSeatAction,
  getEmoteDef,
  isEmoteId,
  isPlainObject,
  parseSeatPresence,
} from '../shared/avatar.ts';
import type { EmoteEvent, SeatActiveAction, SeatPresence } from '../shared/avatar.ts';
import { DEFAULT_CIGARETTE_ID, isCigaretteBrandId } from '../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../shared/cigarettes.ts';
import {
  CHALK_STOCK_INITIAL,
  createInitialDrState,
  createSeatDisruptionState,
  createSeatDisruptionStates,
  parseSmokeAimTarget,
  validateAndConsumeDisruption,
} from '../shared/disruption.ts';
import type {
  DisruptionKind,
  DisruptionSightline,
  SeatDisruptionState,
  ShooterDrState,
} from '../shared/disruption.ts';
import {
  DEFAULT_CUE_BAG,
  FULL_CUE_MAINTENANCE,
  getChalkBrand,
  isBreakCueId,
  isChalkBrandId,
  isCueTipId,
  isSetupMode,
  isTableTierId,
  normalizeMaintenanceState,
  resolveTableSpec,
} from '../shared/equipment.ts';
import type { CueBagSpec, CueMaintenanceState, SetupMode, TableTierId } from '../shared/equipment.ts';
import type { EtiquetteResolutionKind, FlukeReason, SanctionLevel } from '../shared/etiquette.ts';
import { Match, isShotCmd } from '../shared/match.ts';
import type { MatchOptions } from '../shared/match.ts';
import {
  DEFAULT_LOADOUT,
  INITIAL_RATING,
  computeHandicap,
  isCueStyleId,
  normalizeUsername,
} from '../shared/progression.ts';
import type {
  AuthorizedSeatLoadout,
  CueStyleId,
  HandicapPlan,
  SeatLoadoutRequest,
  UserKey,
} from '../shared/progression.ts';
import { BEST_OF, MAX_SPECTATORS, NAME_MAX, PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, PlayerInfo, Pose, RoomError, RoomMsg, ServerMsg, SpectatorInfo } from '../shared/protocol.ts';
import type { GameState } from '../shared/rules.ts';
import {
  DEFAULT_SHOT_CLOCK_SEC,
  SHOT_CLOCK_POST_SHOT_GRACE_MS,
  createShotClockState,
  isShotClockExpired,
  isShotClockSec,
  parseShotClockSec,
} from '../shared/shotClock.ts';
import type { ShotClockSec, ShotClockState } from '../shared/shotClock.ts';
import { computeTpa } from '../shared/telemetry.ts';
import type { ShotTag } from '../shared/telemetry.ts';
import { VARIANTS, isGameVariant } from '../shared/variants.ts';
import type { GameVariant } from '../shared/variants.ts';
import { FLUKE_PLAYBACK_BUFFER_MS, RoomFlukeTracker } from './flukeWindow.ts';
import type { FlukeTransition } from './flukeWindow.ts';

export interface Conn {
  send(msg: ServerMsg): void;
  close(): void;
}

export interface OnlineShotEvent {
  readonly recordId: string;
  readonly variant: GameVariant;
  readonly playerName: string;
  readonly pots: number;
  readonly snookerBreak: number;
  readonly potStreak: number;
  readonly tags: ShotTag[];
  readonly longPotAttempt: boolean;
  readonly longPotMade: boolean;
  readonly safetyAttempt: boolean;
  readonly safetySuccess: boolean;
  readonly tpaMade: number;
  readonly tpaErrors: number;
  readonly bigGold: boolean;
  readonly smallGold: boolean;
  readonly goldenBreak: boolean;
  readonly respotBlackWin: boolean;
  readonly totalClearance: boolean;
  readonly comebackSnookers: boolean;
  readonly tableTier: TableTierId;
}

export interface OnlineFrameSeatResult {
  readonly name: string;
  readonly won: boolean;
  readonly cleanFrame: boolean;
  readonly bigGold: boolean;
  readonly smallGold: boolean;
  readonly goldenBreak: boolean;
  readonly respotBlackWin: boolean;
  readonly comebackSnookers: boolean;
  readonly chaseDelta: number;
  readonly tableTier: TableTierId;
}

export interface OnlineFrameEvent {
  readonly recordId: string;
  readonly variant: GameVariant;
  readonly tableTier: TableTierId;
  readonly seats: readonly OnlineFrameSeatResult[];
}

export interface OnlineMatchSeatResult {
  readonly name: string;
  readonly won: boolean;
  readonly matchTpa: number;
  readonly tableTier: TableTierId;
  readonly chaseDelta: number;
  readonly hadFlukeSnub?: boolean;
}

export interface OnlineMatchEvent {
  readonly recordId: string;
  readonly variant: GameVariant;
  readonly tableTier: TableTierId;
  readonly seats: readonly OnlineMatchSeatResult[];
}

export interface OnlineEtiquetteEvent {
  readonly recordId: string;
  readonly variant: GameVariant;
  readonly playerName: string;
  readonly outcome: EtiquetteResolutionKind;
  readonly reason: FlukeReason;
}

export type LobbyMetricEventKind = 'room_created' | 'room_swept' | 'shot_ok' | 'shot_reject';

export interface LobbyHooks {
  resolvePlayerRating?(name: string, variant: GameVariant): number;
  resolveAuthorizedSeatLoadout?(name: string, requested: SeatLoadoutRequest): AuthorizedSeatLoadout;
  resolvePlayerMaintenance?(name: string): CueMaintenanceState;
  createMatch?(bestOf: number, seed: number, options: MatchOptions): Match;
  onMetricEvent?(kind: LobbyMetricEventKind): void;
  onOnlineShot?(event: OnlineShotEvent): void;
  onOnlineFrame?(event: OnlineFrameEvent): void;
  onOnlineMatch?(event: OnlineMatchEvent): void;
  onOnlineEtiquette?(event: OnlineEtiquetteEvent): {
    sanctionLevel: SanctionLevel;
    srDelta: number;
    rewardMultiplier: number;
  } | void;
}

interface Seat {
  name: string;
  token: string;
  conn: Conn | null;
  ready: boolean;
  cueStyle?: CueStyleId;
  cigaretteId?: CigaretteBrandId;
  lastEmoteAt: number;
}

interface Spectator {
  name: string;
  conn: Conn;
}

type RoomMember =
  | { kind: 'player'; room: Room; seat: number }
  | { kind: 'spectator'; room: Room; spectator: Spectator };

interface Room {
  code: string;
  bestOf: number;
  variant: GameVariant;
  playerCount: number;
  tableTier: TableTierId;
  setupMode: SetupMode;
  handicap: boolean;
  handicapPlan: HandicapPlan | null;
  seatBags: CueBagSpec[];
  seatMaintenance: CueMaintenanceState[];
  seats: (Seat | null)[];
  presences: (SeatPresence | null)[];
  presenceSeq: number[];
  activeActions: (SeatActiveAction | null)[];
  activeEmotes: (EmoteEvent | null)[];
  disruptionSeats: SeatDisruptionState[];
  shooterDr: ShooterDrState;
  spectators: Map<Conn, Spectator>;
  match: Match | null;
  emptySince: number | null;
  busyUntil: number;
  matchSeq: number;
  potStreak: number[];
  frameFouls: number[];
  matchTpaMade: number[];
  matchTpaErrors: number[];
  recordedFrames: Set<string>;
  recordedMatches: Set<number>;
  fluke: RoomFlukeTracker;
  pendingMatchFinish: { state: GameState } | null;
  shotClockSec: ShotClockSec;
  shotClock: ShotClockState | null;
}

interface FrameFinishFlags {
  conceded: boolean;
  bigGold: boolean;
  smallGold: boolean;
  goldenBreak: boolean;
  respotBlackWin: boolean;
  comebackSnookers: boolean;
}

type RoomViewer =
  | { readonly role: 'player'; readonly seat: number; readonly token: string }
  | { readonly role: 'spectator' };

type TimestampedServerMsgType =
  | 'room'
  | 'shot'
  | 'update'
  | 'frame'
  | 'disrupt'
  | 'emote'
  | 'etiquette'
  | 'reject';

type TimestampedServerMsg = Extract<ServerMsg, { t: TimestampedServerMsgType }> & { serverNow: number };

type LobbyServerMsg =
  | Exclude<ServerMsg, { t: TimestampedServerMsgType }>
  | TimestampedServerMsg;

const MAX_CARD_ID_LENGTH = 64;
const MAX_DISRUPT_BALL_INDEX = 64;
const MAX_DISRUPT_POCKET_INDEX = 16;

export const CLIENT_MSG_ROLE_POLICY: Readonly<Record<ClientMsg['t'], 'any' | 'seated'>> = {
  ping: 'any',
  create: 'any',
  join: 'any',
  spectate: 'any',
  rejoin: 'any',
  pose: 'seated',
  presence: 'seated',
  shoot: 'seated',
  decide: 'seated',
  concede: 'seated',
  chalk: 'seated',
  play_card: 'seated',
  next: 'seated',
  emote: 'seated',
  disrupt: 'seated',
  loadout: 'seated',
};

const SPECTATOR_SILENT_MSGS: ReadonlySet<ClientMsg['t']> = new Set<ClientMsg['t']>(['pose', 'presence']);

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const MAX_ROOMS = 2000;
export const ROOM_TTL_MS = 20 * 60 * 1000;
export const WATCH_FRACTION = 0.5;

const POSE_KEYS = ['m', 'ex', 'ey', 'ez', 'cx', 'cz', 'dx', 'dz', 'el', 'oa', 'ob', 'pull'] as const;

function cleanPose(p: unknown): Pose | null {
  if (!isPlainObject(p)) return null;
  const out = {} as Pose;
  for (const k of POSE_KEYS) {
    const v = p[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    out[k] = v;
  }
  if (out.m < POSE_BOUNDS.minMode || out.m > POSE_BOUNDS.maxMode) return null;
  if (Math.abs(out.ex) > POSE_BOUNDS.maxRoomX || Math.abs(out.ez) > POSE_BOUNDS.maxRoomZ) return null;
  if (out.ey < POSE_BOUNDS.minEy || out.ey > POSE_BOUNDS.maxEy) return null;
  if (Math.abs(out.cx) > POSE_BOUNDS.maxTableX || Math.abs(out.cz) > POSE_BOUNDS.maxTableZ) return null;
  const dLen = Math.hypot(out.dx, out.dz);
  if (dLen < POSE_BOUNDS.minDirLen || dLen > POSE_BOUNDS.maxDirLen) return null;
  if (Math.abs(dLen - 1) > 1e-6) {
    out.dx /= dLen;
    out.dz /= dLen;
  }
  if (out.el < 0 || out.el > POSE_BOUNDS.maxEl) return null;
  if (Math.hypot(out.oa, out.ob) > POSE_BOUNDS.maxOffsetLen) return null;
  if (out.pull < POSE_BOUNDS.minPull || out.pull > POSE_BOUNDS.maxPull) return null;
  if (p.ch !== undefined) {
    if (typeof p.ch !== 'number' || !Number.isFinite(p.ch) || p.ch < 0 || p.ch > 1) return null;
    out.ch = p.ch;
  }
  return out;
}

function cleanLabel(name: unknown, fallback: string): string {
  const text = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  return Array.from(text).slice(0, NAME_MAX).join('') || fallback;
}

function cleanName(name: unknown, seat: number): string {
  return cleanLabel(name, `Player ${seat + 1}`);
}

function cleanSpectatorName(name: unknown, index: number): string {
  return cleanLabel(name, `Spectator ${index + 1}`);
}

function cleanCueBag(raw: unknown): CueBagSpec {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_CUE_BAG };
  }
  const src = raw as Record<string, unknown>;
  return {
    cueStyle: isCueStyleId(src.cueStyle) ? src.cueStyle : DEFAULT_CUE_BAG.cueStyle,
    breakCue: isBreakCueId(src.breakCue) ? src.breakCue : DEFAULT_CUE_BAG.breakCue,
    tipId: isCueTipId(src.tipId) ? src.tipId : DEFAULT_CUE_BAG.tipId,
    chalkId: isChalkBrandId(src.chalkId) ? src.chalkId : DEFAULT_CUE_BAG.chalkId,
  };
}

export class Lobby {
  private readonly rooms = new Map<string, Room>();
  private readonly where = new Map<Conn, RoomMember>();
  private readonly now: () => number;
  private readonly hooks: LobbyHooks;

  constructor(now: () => number = Date.now, hooks: LobbyHooks = {}) {
    this.now = now;
    this.hooks = hooks;
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  handle(conn: Conn, raw: string): void {
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isPlainObject(parsed)) throw new Error('not an object');
      msg = parsed;
    } catch {
      this.fail(conn, 'bad');
      return;
    }

    switch (msg.t) {
      case 'ping':
        if (typeof msg.ts === 'number' && Number.isFinite(msg.ts)) {
          this.send(conn, { t: 'pong', ts: msg.ts });
        }
        return;
      case 'create':
        this.create(conn, msg);
        return;
      case 'join':
        this.join(conn, msg);
        return;
      case 'spectate':
        this.spectate(conn, msg);
        return;
      case 'rejoin':
        this.rejoin(conn, msg);
        return;
      default:
        break;
    }

    const at = this.where.get(conn);
    if (!at) {
      this.fail(conn, 'noRoom');
      return;
    }
    if (at.kind === 'spectator') {
      const msgType =
        typeof msg.t === 'string' && Object.prototype.hasOwnProperty.call(CLIENT_MSG_ROLE_POLICY, msg.t)
          ? (msg.t as ClientMsg['t'])
          : null;
      if (!msgType || CLIENT_MSG_ROLE_POLICY[msgType] !== 'seated') {
        this.fail(conn, 'bad');
        return;
      }
      if (SPECTATOR_SILENT_MSGS.has(msgType)) return;
      if (msgType === 'shoot') this.hooks.onMetricEvent?.('shot_reject');
      this.sendReject(conn, at.room);
      return;
    }
    const { room, seat } = at;

    if (msg.t === 'pose') {
      if (!room.match) return;
      const p = cleanPose(msg.p);
      if (p) {
        const poseMsg: ServerMsg = { t: 'pose', seat, p };
        for (let i = 0; i < room.seats.length; i++) {
          if (i !== seat) room.seats[i]?.conn?.send(poseMsg);
        }
        for (const sp of room.spectators.values()) {
          sp.conn.send(poseMsg);
        }
      }
      return;
    }
    if (msg.t === 'presence') {
      if (!room.match) return;
      const parsed = parseSeatPresence(msg.p);
      if (parsed) {
        const nextSeq = ++room.presenceSeq[seat];
        const p: SeatPresence = { ...parsed, seq: nextSeq };
        room.presences[seat] = p;
        const presenceMsg: ServerMsg = { t: 'presence', seat, p };
        for (let i = 0; i < room.seats.length; i++) {
          if (i !== seat) room.seats[i]?.conn?.send(presenceMsg);
        }
        for (const sp of room.spectators.values()) {
          sp.conn.send(presenceMsg);
        }
      }
      return;
    }
    if (msg.t === 'emote') {
      if (!room.match) return;
      if (!isEmoteId(msg.emote)) {
        this.fail(conn, 'bad');
        return;
      }
      const me = room.seats[seat];
      if (!me) return;
      const now = this.now();
      this.resolveExpiredFluke(room, now);
      const pendingApology = msg.emote === 'apologize' && room.fluke.isPendingFor(seat, now);
      if (!pendingApology && now - me.lastEmoteAt < EMOTE_COOLDOWN_MS) return;
      if (!pendingApology) {
        me.lastEmoteAt = now;
      }
      room.activeEmotes[seat] = { seat, emote: msg.emote, ts: now };
      this.broadcast(room, { t: 'emote', seat, emote: msg.emote, ts: now, serverNow: now });
      if (pendingApology) {
        const ack = room.fluke.tryAcknowledge(seat, now);
        if (ack) this.emitFlukeTransition(room, ack);
      }
      return;
    }
    if (msg.t === 'loadout') {
      if (msg.cueStyle !== undefined && !isCueStyleId(msg.cueStyle)) {
        this.fail(conn, 'bad');
        return;
      }
      if (msg.cigaretteId !== undefined && !isCigaretteBrandId(msg.cigaretteId)) {
        this.fail(conn, 'bad');
        return;
      }
      if (msg.cueStyle === undefined && msg.cigaretteId === undefined) {
        this.fail(conn, 'bad');
        return;
      }
      const me = room.seats[seat];
      if (!me) return;
      const resolvedLoadout = this.resolveSeatLoadout(
        me.name,
        {
          cueStyle: msg.cueStyle,
          cigaretteId: msg.cigaretteId,
        },
        room.seatBags[seat],
      );
      if (msg.cueStyle !== undefined && resolvedLoadout.cueStyle !== undefined) {
        me.cueStyle = resolvedLoadout.cueStyle;
        room.seatBags[seat] = { ...room.seatBags[seat], cueStyle: resolvedLoadout.cueStyle };
      }
      if (msg.cigaretteId !== undefined) {
        const resolvedCig = resolvedLoadout.cigaretteId ?? DEFAULT_CIGARETTE_ID;
        me.cigaretteId = resolvedCig;
        const cur = room.disruptionSeats[seat];
        if (!cur || (!cur.stubbedOut && cur.puffsRemaining === cur.puffsTotal)) {
          const nextState = createSeatDisruptionState(resolvedCig, room.setupMode);
          room.disruptionSeats[seat] = {
            ...nextState,
            lastActionAt: cur?.lastActionAt ?? 0,
            busyUntil: cur?.busyUntil ?? 0,
          };
        }
        this.broadcast(room, {
          t: 'players',
          players: this.players(room),
          disruptionSeats: room.disruptionSeats.map((s) => ({ ...s })),
          serverNow: this.now(),
        });
        return;
      }
      this.broadcast(room, { t: 'players', players: this.players(room) });
      return;
    }
    const match = room.match;
    if (!match) {
      if (msg.t === 'shoot') this.hooks.onMetricEvent?.('shot_reject');
      this.sendReject(conn, room);
      return;
    }

    switch (msg.t) {
      case 'shoot': {
        const now = this.now();
        this.syncRoomClocks(room, now);
        const cmd = msg.cmd;
        const valid = isShotCmd(cmd, match.spec.numBalls);
        const prev = match.state;
        const striker = room.seats[seat];
        const preMaintenance = striker
          ? this.resolveSeatMaintenance(striker.name)
          : { ...FULL_CUE_MAINTENANCE };
        room.seatMaintenance[seat] = { ...preMaintenance };
        match.setSeatMaintenance(seat, preMaintenance);

        const result = valid && now >= room.busyUntil ? match.shoot(seat, cmd) : null;
        if (!result || !valid) {
          this.hooks.onMetricEvent?.('shot_reject');
          this.sendReject(conn, room, now);
          return;
        }
        this.hooks.onMetricEvent?.('shot_ok');
        room.busyUntil = now + result.duration * 1000 * WATCH_FRACTION;
        const nextClockStart = now + Math.round(result.duration * 1000) + SHOT_CLOCK_POST_SHOT_GRACE_MS;
        this.startTurnClock(room, nextClockStart);

        const telemetry = result.telemetry;
        const flukeState = room.fluke.openFromShot(
          seat,
          room.matchSeq,
          prev.frameNo,
          result.state.shotNo,
          result.duration,
          1.0,
          telemetry.fluke,
          result.state.phase === 'over',
          now,
          FLUKE_PLAYBACK_BUFFER_MS,
        );
        if (flukeState.priorSnub) {
          this.emitFlukeTransition(room, flukeState.priorSnub);
        }
        if (telemetry.hadFoul) room.frameFouls[seat] += 1;
        const nextStreak =
          telemetry.legalPots > 0 && !telemetry.hadFoul ? room.potStreak[seat] + telemetry.legalPots : 0;
        room.potStreak[seat] = result.state.turn === seat ? nextStreak : 0;
        room.matchTpaMade[seat] += telemetry.tpaMade;
        room.matchTpaErrors[seat] += telemetry.tpaErrors;
        const comebackSnookers = telemetry.tags.includes('comeback_snookers');

        if (striker) {
          this.hooks.onOnlineShot?.({
            recordId: `online:${room.code}:m${room.matchSeq}:f${prev.frameNo}:s${result.state.shotNo}`,
            variant: room.variant,
            playerName: striker.name,
            pots: telemetry.legalPots,
            snookerBreak: telemetry.snookerBreak,
            potStreak: nextStreak,
            tags: telemetry.tags.slice(),
            longPotAttempt: telemetry.longPotAttempt,
            longPotMade: telemetry.longPotMade,
            safetyAttempt: telemetry.safetyAttempt,
            safetySuccess: telemetry.safetySuccess,
            tpaMade: telemetry.tpaMade,
            tpaErrors: telemetry.tpaErrors,
            bigGold: telemetry.bigGold,
            smallGold: telemetry.smallGold,
            goldenBreak: telemetry.goldenBreak,
            respotBlackWin: telemetry.respotBlackWin,
            totalClearance: telemetry.totalClearance,
            comebackSnookers,
            tableTier: room.tableTier,
          });
          const postMaintenance = this.resolveSeatMaintenance(striker.name);
          room.seatMaintenance[seat] = { ...postMaintenance };
          match.setSeatMaintenance(seat, postMaintenance);
        }

        this.broadcast(room, {
          t: 'shot',
          seat,
          cmd,
          result,
          shotMaintenance: { ...preMaintenance },
          seatMaintenance: room.seatMaintenance.map((m) => ({ ...m })),
          pendingFluke: flukeState.opened,
          shotClock: room.shotClock,
          serverNow: now,
        });
        this.recordFrameAndMatch(room, match, prev.frameNo, result.state, {
          conceded: false,
          bigGold: telemetry.bigGold,
          smallGold: telemetry.smallGold,
          goldenBreak: telemetry.goldenBreak,
          respotBlackWin: telemetry.respotBlackWin,
          comebackSnookers,
        });
        return;
      }
      case 'decide': {
        const now = this.now();
        this.syncRoomClocks(room, now);
        const what = msg.what;
        const ruling =
          (what === 'putBack' || what === 'replace') && now >= room.busyUntil ? match.decide(seat, what) : null;
        if (ruling) {
          this.startTurnClock(room, now);
          this.broadcast(room, {
            t: 'update',
            state: ruling.state,
            calls: ruling.calls,
            shotClock: room.shotClock,
            serverNow: now,
          });
        } else {
          this.sendReject(conn, room, now);
        }
        return;
      }
      case 'concede': {
        const now = this.now();
        this.resolveExpiredFluke(room, now);
        const prevFrameNo = match.state.frameNo;
        const ruling = match.concede(seat);
        if (!ruling) {
          this.sendReject(conn, room, now);
          return;
        }
        this.resetFrameEndedOverlay(room);
        let clearedByOpponent = false;
        const pending = room.fluke.pending;
        if (pending) {
          if (pending.seat === seat) {
            this.forceSnubPendingFluke(room, now);
          } else {
            room.fluke.clearPending();
            clearedByOpponent = true;
          }
        }
        this.broadcast(room, {
          t: 'update',
          state: ruling.state,
          calls: ruling.calls,
          shotClock: null,
          serverNow: now,
          ...(clearedByOpponent ? { pendingFluke: null } : {}),
        });
        this.recordFrameAndMatch(room, match, prevFrameNo, ruling.state, {
          conceded: true,
          bigGold: false,
          smallGold: false,
          goldenBreak: false,
          respotBlackWin: false,
          comebackSnookers: false,
        });
        return;
      }
      case 'chalk': {
        const amount = msg.amount;
        if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1) {
          this.fail(conn, 'bad');
          return;
        }
        const next = match.chalk(seat, amount);
        if (next === null) {
          this.sendReject(conn, room);
          return;
        }
        this.broadcast(room, {
          t: 'chalk',
          seat,
          chalk: next,
          chalkStock: match.state.chalkStock?.[seat] ?? CHALK_STOCK_INITIAL,
        });
        return;
      }
      case 'disrupt': {
        const kind = msg.kind;
        if (kind !== 'smoke' && kind !== 'chalk_dust') {
          this.fail(conn, 'bad');
          return;
        }
        let targetBall: number | undefined;
        if (msg.targetBall !== undefined) {
          if (
            typeof msg.targetBall !== 'number' ||
            !Number.isInteger(msg.targetBall) ||
            msg.targetBall < 0 ||
            msg.targetBall > MAX_DISRUPT_BALL_INDEX
          ) {
            this.fail(conn, 'bad');
            return;
          }
          targetBall = msg.targetBall;
        }
        let pocketId: number | undefined;
        if (msg.pocketId !== undefined) {
          if (
            typeof msg.pocketId !== 'number' ||
            !Number.isInteger(msg.pocketId) ||
            msg.pocketId < 0 ||
            msg.pocketId > MAX_DISRUPT_POCKET_INDEX
          ) {
            this.fail(conn, 'bad');
            return;
          }
          pocketId = msg.pocketId;
        }
        let aim = undefined;
        if (msg.aim !== undefined) {
          const parsedAim = parseSmokeAimTarget(msg.aim);
          if (!parsedAim) {
            this.fail(conn, 'bad');
            return;
          }
          aim = parsedAim;
        }
        const nowMs = this.now();
        this.syncRoomClocks(room, nowMs);
        if (nowMs < room.busyUntil) {
          this.sendReject(conn, room, nowMs);
          return;
        }
        const turnSeat = match.state.turn;
        const shooterPresence = room.presences[turnSeat] ?? null;
        const actorPresence = room.presences[seat] ?? null;
        const sight: DisruptionSightline = shooterPresence
          ? {
              cueX: shooterPresence.cx,
              cueZ: shooterPresence.cz,
              dirX: shooterPresence.dx,
              dirZ: shooterPresence.dz,
              active: shooterPresence.m === 'aiming' || shooterPresence.m === 'feathering',
            }
          : { cueX: 0, cueZ: 0, dirX: 1, dirZ: 0, active: false };
        const tableSpec = resolveTableSpec(room.variant, room.tableTier);
        const chalkColorHex = getChalkBrand(room.seatBags[seat]?.chalkId).color;
        const chalkStock = match.state.chalkStock?.[seat] ?? CHALK_STOCK_INITIAL;
        const validated = validateAndConsumeDisruption({
          seat,
          kind: kind as DisruptionKind,
          seatStates: room.disruptionSeats,
          drState: room.shooterDr,
          shooterSeat: turnSeat,
          shooterActivity: shooterPresence?.m,
          phaseOver: match.state.phase === 'over',
          chalkStock,
          chalkColorHex,
          xz: match.state.xz,
          on: match.state.on,
          spec: tableSpec,
          sight,
          nowMs,
          allowShooterSelf: false,
          setupMode: room.setupMode,
          preferredBall: targetBall,
          preferredPocket: pocketId,
          aim,
          actorPos: actorPresence ? [actorPresence.x, actorPresence.z] : undefined,
        });
        if (!validated.ok) {
          this.sendReject(conn, room, nowMs);
          return;
        }
        if (kind === 'chalk_dust' && match.dustChalk(seat) === null) {
          this.sendReject(conn, room, nowMs);
          return;
        }
        room.disruptionSeats[seat] = validated.nextSeatState;
        room.shooterDr = validated.nextDrState;
        room.activeActions[seat] = disruptionEventToSeatAction(validated.event);
        this.broadcast(room, {
          t: 'disrupt',
          event: validated.event,
          seatState: validated.nextSeatState,
          chalkStock: match.state.chalkStock?.slice(),
          serverNow: nowMs,
        });
        return;
      }
      case 'play_card': {
        const cardId = msg.cardId;
        if (typeof cardId !== 'string' || cardId.length === 0 || cardId.length > MAX_CARD_ID_LENGTH) {
          this.fail(conn, 'bad');
          return;
        }
        const now = this.now();
        this.syncRoomClocks(room, now);
        const played = now >= room.busyUntil ? match.playCard(seat, cardId) : null;
        if (!played) {
          this.sendReject(conn, room, now);
          return;
        }
        this.broadcast(room, { t: 'card_played', seat, cardId: played.cardId, state: played.state });
        return;
      }
      case 'next': {
        const me = room.seats[seat];
        if (match.state.phase !== 'over' || !me) {
          this.sendReject(conn, room);
          return;
        }
        const now = this.now();
        this.resolveExpiredFluke(room, now);
        if (room.fluke.pending?.seat === seat) {
          this.forceSnubPendingFluke(room, now);
        }
        me.ready = true;
        if (room.seats.every((s) => s !== null && s.ready)) {
          this.forceSnubPendingFluke(room, now);
          this.flushPendingMatchResult(room);
          const finishedMatch = match.winner >= 0;
          const state = match.next();
          for (const s of room.seats) if (s) s.ready = false;
          if (state) {
            this.resetFrameState(room, state.turn, { rematch: finishedMatch });
            this.startTurnClock(room, now);
            this.broadcast(room, { t: 'frame', state, shotClock: room.shotClock, serverNow: now });
          }
        }
        this.broadcast(room, { t: 'players', players: this.players(room) });
        return;
      }
      default:
        this.fail(conn, 'bad');
    }
  }

  drop(conn: Conn): void {
    const at = this.where.get(conn);
    if (!at) return;
    this.where.delete(conn);
    if (at.kind === 'spectator') {
      at.room.spectators.delete(conn);
      this.broadcastSpectators(at.room);
      return;
    }
    const { room, seat: seatIdx } = at;
    const seat = room.seats[seatIdx];
    if (seat?.conn === conn) {
      if (room.match === null) {
        this.resetSeatSlot(room, seatIdx);
      } else {
        room.presences[seatIdx] = null;
        seat.conn = null;
      }
    }
    if (room.match === null && room.seats.every((s) => s === null)) {
      this.rooms.delete(room.code);
      for (const sp of room.spectators.values()) {
        this.where.delete(sp.conn);
        this.fail(sp.conn, 'noRoom');
      }
      room.spectators.clear();
      return;
    }
    if (!room.seats.some((s) => s?.conn)) room.emptySince = this.now();
    this.broadcast(room, { t: 'players', players: this.players(room) });
  }

  tick(): void {
    const now = this.now();
    for (const room of this.rooms.values()) {
      this.resolveExpiredFluke(room, now);
      this.resolveExpiredShotClock(room, now);
    }
  }

  private startTurnClock(room: Room, startedAt: number): void {
    if (!room.match || room.match.state.phase === 'over' || room.shotClockSec <= 0) {
      room.shotClock = null;
      return;
    }
    room.shotClock = createShotClockState(room.match.state.turn, startedAt, room.shotClockSec);
  }

  private resolveExpiredShotClock(room: Room, now: number): void {
    if (!room.match || !room.shotClock || room.emptySince !== null) return;
    if (room.match.state.phase === 'over') {
      room.shotClock = null;
      return;
    }
    if (now < room.busyUntil) return;
    if (room.shotClock.seat !== room.match.state.turn) {
      this.startTurnClock(room, now);
      return;
    }
    if (!isShotClockExpired(room.shotClock, now)) return;

    const match = room.match;
    const prevFrameNo = match.state.frameNo;
    const offenderSeat = match.state.turn;
    const ruling = match.timeout(offenderSeat);
    if (!ruling) {
      room.shotClock = null;
      return;
    }
    room.frameFouls[offenderSeat] += 1;
    room.potStreak[offenderSeat] = 0;

    let clearedByOpponent = false;
    if (room.fluke.pending) {
      if (room.fluke.pending.seat === offenderSeat) {
        this.forceSnubPendingFluke(room, now);
      } else {
        room.fluke.clearPending();
        clearedByOpponent = true;
      }
    }

    if (ruling.state.phase === 'over') {
      this.resetFrameEndedOverlay(room);
    } else {
      this.startTurnClock(room, now);
    }

    this.broadcast(room, {
      t: 'update',
      state: ruling.state,
      calls: ruling.calls,
      shotClock: room.shotClock,
      serverNow: now,
      ...(clearedByOpponent ? { pendingFluke: null } : {}),
    });

    if (ruling.state.phase === 'over') {
      this.recordFrameAndMatch(room, match, prevFrameNo, ruling.state, {
        conceded: false,
        bigGold: false,
        smallGold: false,
        goldenBreak: false,
        respotBlackWin: false,
        comebackSnookers: false,
      });
    }
  }

  sweep(): void {
    const now = this.now();
    const limit = now - ROOM_TTL_MS;
    for (const [code, room] of this.rooms) {
      this.resolveExpiredFluke(room, now);
      if (room.emptySince !== null && room.emptySince <= limit) {
        this.forceSnubPendingFluke(room, now);
        this.flushPendingMatchResult(room);
        this.rooms.delete(code);
        this.hooks.onMetricEvent?.('room_swept');
        for (const sp of room.spectators.values()) {
          this.where.delete(sp.conn);
          this.fail(sp.conn, 'noRoom');
        }
        room.spectators.clear();
      }
    }
  }

  private resolveExpiredFluke(room: Room, now: number): void {
    const expired = room.fluke.resolveIfExpired(now);
    if (expired) this.emitFlukeTransition(room, expired);
  }

  private forceSnubPendingFluke(room: Room, now: number): void {
    const snub = room.fluke.forceSnubPending(now);
    if (snub) this.emitFlukeTransition(room, snub);
  }

  private emitFlukeTransition(room: Room, transition: FlukeTransition): void {
    const striker = room.seats[transition.seat];
    const applied = striker
      ? this.hooks.onOnlineEtiquette?.({
          recordId: `online:${room.code}:${transition.id}`,
          variant: room.variant,
          playerName: striker.name,
          outcome: transition.kind,
          reason: transition.reason,
        })
      : undefined;
    this.broadcast(room, {
      t: 'etiquette',
      event: {
        id: transition.id,
        seat: transition.seat,
        kind: transition.kind,
        reason: transition.reason,
        sanctionLevel: applied?.sanctionLevel ?? transition.fallbackSanctionLevel,
        srDelta: applied?.srDelta ?? transition.fallbackSrDelta,
        rewardMultiplier: applied?.rewardMultiplier ?? transition.fallbackRewardMultiplier,
        ts: transition.ts,
      },
      serverNow: this.now(),
    });
    if (room.fluke.pending === null) {
      this.flushPendingMatchResult(room);
    }
  }

  private recordFrameAndMatch(
    room: Room,
    match: Match,
    frameNo: number,
    state: GameState,
    options: FrameFinishFlags,
  ): void {
    const isChase = match.spec.family === 'chase';
    if (state.phase === 'over') {
      const frameKey = `${room.matchSeq}:${frameNo}`;
      if (!room.recordedFrames.has(frameKey)) {
        room.recordedFrames.add(frameKey);
        const seats: OnlineFrameSeatResult[] = [];
        for (let i = 0; i < room.seats.length; i++) {
          const s = room.seats[i];
          if (!s) continue;
          const won = i === state.winner;
          seats.push({
            name: s.name,
            won,
            cleanFrame: !options.conceded && won && room.frameFouls[i] === 0,
            bigGold: won && options.bigGold,
            smallGold: won && options.smallGold,
            goldenBreak: won && options.goldenBreak,
            respotBlackWin: won && options.respotBlackWin,
            comebackSnookers: won && options.comebackSnookers,
            chaseDelta: isChase ? (state.lastDeltas[i] ?? 0) : 0,
            tableTier: room.tableTier,
          });
        }
        this.hooks.onOnlineFrame?.({
          recordId: `online:${room.code}:m${room.matchSeq}:f${frameNo}`,
          variant: room.variant,
          tableTier: room.tableTier,
          seats,
        });
      }
    }

    const matchWinner = match.winner;
    if (matchWinner >= 0 && !room.recordedMatches.has(room.matchSeq)) {
      if (room.fluke.pending !== null) {
        room.pendingMatchFinish = { state };
      } else {
        this.emitMatchResult(room, matchWinner, state);
      }
    }
  }

  private flushPendingMatchResult(room: Room): void {
    const pendingFinish = room.pendingMatchFinish;
    if (!pendingFinish || !room.match) return;
    room.pendingMatchFinish = null;
    const matchWinner = room.match.winner;
    if (matchWinner >= 0 && !room.recordedMatches.has(room.matchSeq)) {
      this.emitMatchResult(room, matchWinner, pendingFinish.state);
    }
  }

  private emitMatchResult(room: Room, matchWinner: number, state: GameState): void {
    if (!room.match || room.recordedMatches.has(room.matchSeq)) return;
    const isChase = room.match.spec.family === 'chase';
    room.recordedMatches.add(room.matchSeq);
    const seats: OnlineMatchSeatResult[] = [];
    for (let i = 0; i < room.seats.length; i++) {
      const s = room.seats[i];
      if (!s) continue;
      seats.push({
        name: s.name,
        won: i === matchWinner,
        matchTpa: Math.round(computeTpa(room.matchTpaMade[i], room.matchTpaErrors[i]) * 1000),
        tableTier: room.tableTier,
        chaseDelta: isChase ? (state.scores[i] ?? 0) : 0,
        hadFlukeSnub: room.fluke.hasSnubbedInMatch(i),
      });
    }
    this.hooks.onOnlineMatch?.({
      recordId: `online:${room.code}:m${room.matchSeq}`,
      variant: room.variant,
      tableTier: room.tableTier,
      seats,
    });
  }

  private send(conn: Conn, msg: LobbyServerMsg): void {
    conn.send(msg);
  }

  private sendReject(conn: Conn, room: Room | null, now: number = this.now()): void {
    this.send(conn, {
      t: 'reject',
      state: room?.match?.state ?? null,
      shotClock: room?.shotClock ?? null,
      serverNow: now,
    });
  }

  private fail(conn: Conn, code: RoomError): void {
    this.send(conn, { t: 'error', code });
  }

  private broadcast(room: Room, msg: LobbyServerMsg): void {
    for (const s of room.seats) if (s?.conn) this.send(s.conn, msg);
    for (const sp of room.spectators.values()) this.send(sp.conn, msg);
  }

  private players(room: Room): PlayerInfo[] {
    return room.seats.map((s) => {
      const info: PlayerInfo = { name: s?.name ?? '', online: Boolean(s?.conn), ready: s?.ready ?? false };
      if (s?.cueStyle !== undefined) info.cueStyle = s.cueStyle;
      if (s?.cigaretteId !== undefined) info.cigaretteId = s.cigaretteId;
      return info;
    });
  }

  private resolveSeatLoadout(
    playerName: string,
    requested: {
      cueBag?: unknown;
      cueStyle?: unknown;
      cigaretteId?: unknown;
    },
    baseCueBag?: CueBagSpec,
  ): {
    cueBag: CueBagSpec;
    cueStyle: CueStyleId | undefined;
    cigaretteId: CigaretteBrandId | undefined;
  } {
    const reqCueStyle = isCueStyleId(requested.cueStyle) ? requested.cueStyle : undefined;
    const reqCig = isCigaretteBrandId(requested.cigaretteId) ? requested.cigaretteId : undefined;
    const rawBag = requested.cueBag !== undefined ? cleanCueBag(requested.cueBag) : baseCueBag;

    if (this.hooks.resolveAuthorizedSeatLoadout) {
      const authorized = this.hooks.resolveAuthorizedSeatLoadout(playerName, {
        ...(rawBag ? { cueBag: rawBag } : {}),
        ...(reqCueStyle ? { cueStyle: reqCueStyle } : {}),
        ...(reqCig ? { cigaretteId: reqCig } : {}),
      });
      const safeBag = cleanCueBag(authorized.cueBag);
      const safeCueStyle: CueStyleId = isCueStyleId(authorized.cueStyle)
        ? authorized.cueStyle
        : isCueStyleId(safeBag.cueStyle)
          ? safeBag.cueStyle
          : DEFAULT_LOADOUT.cueStyle;
      const safeCig: CigaretteBrandId = isCigaretteBrandId(authorized.cigaretteId)
        ? authorized.cigaretteId
        : DEFAULT_CIGARETTE_ID;
      return {
        cueBag: { ...safeBag, cueStyle: safeCueStyle },
        cueStyle: safeCueStyle,
        cigaretteId: safeCig,
      };
    }

    const baseBag = rawBag ? { ...rawBag } : { ...DEFAULT_CUE_BAG };
    const cueBag: CueBagSpec = reqCueStyle !== undefined ? { ...baseBag, cueStyle: reqCueStyle } : baseBag;
    return {
      cueBag,
      cueStyle: reqCueStyle,
      cigaretteId: reqCig,
    };
  }

  private resolveSeatMaintenance(playerName: string): CueMaintenanceState {
    if (!this.hooks.resolvePlayerMaintenance) return { ...FULL_CUE_MAINTENANCE };
    return { ...normalizeMaintenanceState(this.hooks.resolvePlayerMaintenance(playerName)) };
  }

  private spectators(room: Room): SpectatorInfo[] {
    return Array.from(room.spectators.values(), (s) => ({ name: s.name }));
  }

  private broadcastSpectators(room: Room, except?: Conn): void {
    const msg: ServerMsg = { t: 'spectators', spectators: this.spectators(room) };
    for (const s of room.seats) s?.conn?.send(msg);
    for (const sp of room.spectators.values()) {
      if (sp.conn !== except) sp.conn.send(msg);
    }
  }

  private pruneRoomTransientState(room: Room, now: number): void {
    for (let i = 0; i < room.activeActions.length; i++) {
      const act = room.activeActions[i];
      if (act && now >= act.startedAtMs + act.durationSec * 1000) {
        room.activeActions[i] = null;
      }
    }
    for (let i = 0; i < room.activeEmotes.length; i++) {
      const em = room.activeEmotes[i];
      if (em && now >= em.ts + getEmoteDef(em.emote).durationSec * 1000) {
        room.activeEmotes[i] = null;
      }
    }
  }

  private resetSeatSlot(room: Room, seatIdx: number): void {
    room.seats[seatIdx] = null;
    room.seatBags[seatIdx] = { ...DEFAULT_CUE_BAG };
    room.seatMaintenance[seatIdx] = { ...FULL_CUE_MAINTENANCE };
    room.presences[seatIdx] = null;
    room.presenceSeq[seatIdx] = 0;
    room.activeActions[seatIdx] = null;
    room.activeEmotes[seatIdx] = null;
    room.disruptionSeats[seatIdx] = createSeatDisruptionState(DEFAULT_CIGARETTE_ID, room.setupMode);
    room.potStreak[seatIdx] = 0;
    room.frameFouls[seatIdx] = 0;
    room.matchTpaMade[seatIdx] = 0;
    room.matchTpaErrors[seatIdx] = 0;
  }

  private resetFrameEndedOverlay(room: Room): void {
    room.busyUntil = 0;
    room.shotClock = null;
    room.activeActions.fill(null);
    room.activeEmotes.fill(null);
  }

  private resetFrameState(room: Room, turn: number, options: { rematch: boolean }): void {
    if (options.rematch) {
      room.matchSeq += 1;
      room.recordedFrames.clear();
      room.recordedMatches.clear();
      room.matchTpaMade.fill(0);
      room.matchTpaErrors.fill(0);
      room.pendingMatchFinish = null;
      room.fluke.resetForMatch();
    } else {
      room.fluke.clearPending();
    }
    room.busyUntil = 0;
    room.potStreak.fill(0);
    room.frameFouls.fill(0);
    room.presences.fill(null);
    room.activeActions.fill(null);
    room.activeEmotes.fill(null);
    room.disruptionSeats = createSeatDisruptionStates(
      room.playerCount,
      room.seats.map((s) => s?.cigaretteId ?? DEFAULT_CIGARETTE_ID),
      room.setupMode,
    );
    room.shooterDr = createInitialDrState(turn);
  }

  private syncRoomClocks(room: Room, now: number): void {
    this.resolveExpiredFluke(room, now);
    if (room.shotClock && now >= room.shotClock.deadlineAt + 300) {
      this.resolveExpiredShotClock(room, now);
    }
  }

  private buildRoomMsg(room: Room, viewer: RoomViewer, now: number): RoomMsg & { serverNow: number } {
    this.resolveExpiredFluke(room, now);
    this.pruneRoomTransientState(room, now);
    const identity =
      viewer.role === 'player'
        ? ({ role: 'player', seat: viewer.seat, token: viewer.token } as const)
        : ({ role: 'spectator', seat: null, token: null } as const);
    const msg: RoomMsg & { serverNow: number } = {
      t: 'room',
      ...identity,
      code: room.code,
      bestOf: room.bestOf,
      variant: room.variant,
      playerCount: room.playerCount,
      tableTier: room.tableTier,
      setupMode: room.setupMode,
      handicap: room.handicap,
      handicapPlan: room.handicapPlan,
      seatBags: room.seatBags.map((bag) => ({ ...bag })),
      seatMaintenance: room.seatMaintenance.map((m) => ({ ...m })),
      players: this.players(room),
      spectators: this.spectators(room),
      state: room.match?.state ?? null,
      shotClockSec: room.shotClockSec,
      shotClock: room.shotClock,
      serverNow: now,
    };
    if (room.presences.some((p) => p !== null)) {
      msg.presences = room.presences.slice();
    }
    if (room.activeActions.some((a) => a !== null)) {
      msg.activeActions = room.activeActions.slice();
    }
    if (room.activeEmotes.some((e) => e !== null)) {
      msg.activeEmotes = room.activeEmotes.slice();
    }
    if (room.fluke.pending) {
      msg.pendingFluke = room.fluke.pending;
    }
    if (room.disruptionSeats.length > 0) {
      msg.disruptionSeats = room.disruptionSeats.slice();
    }
    return msg;
  }

  private sendRoom(room: Room, seat: number): void {
    const s = room.seats[seat];
    if (!s?.conn) return;
    this.send(s.conn, this.buildRoomMsg(room, { role: 'player', seat, token: s.token }, this.now()));
  }

  private sendSpectatorRoom(room: Room, conn: Conn): void {
    this.send(conn, this.buildRoomMsg(room, { role: 'spectator' }, this.now()));
  }

  private seatConn(conn: Conn, room: Room, seat: number): boolean {
    this.drop(conn);
    const s = room.seats[seat];
    if (!s) return false;
    const old = s.conn;
    if (old && old !== conn) {
      this.where.delete(old);
      old.close();
    }
    s.conn = conn;
    let resumedFromEmpty = false;
    if (room.emptySince !== null) {
      const pauseDelta = Math.max(0, this.now() - room.emptySince);
      room.emptySince = null;
      resumedFromEmpty = true;
      if (room.shotClock && pauseDelta > 0) {
        room.shotClock = {
          ...room.shotClock,
          startedAt: room.shotClock.startedAt + pauseDelta,
          deadlineAt: room.shotClock.deadlineAt + pauseDelta,
        };
      }
    }
    this.where.set(conn, { kind: 'player', room, seat });
    return resumedFromEmpty;
  }

  private create(conn: Conn, msg: Record<string, unknown>): void {
    if (msg.v !== PROTOCOL) {
      this.fail(conn, 'version');
      return;
    }
    const bestOf = msg.bestOf;
    if (typeof bestOf !== 'number' || !(BEST_OF as readonly number[]).includes(bestOf)) {
      this.fail(conn, 'bad');
      return;
    }
    let variant: GameVariant = 'snooker';
    if (msg.variant !== undefined) {
      if (!isGameVariant(msg.variant)) {
        this.fail(conn, 'bad');
        return;
      }
      variant = msg.variant;
    }
    const spec = VARIANTS[variant];
    let playerCount = spec.defaultPlayers;
    if (msg.playerCount !== undefined) {
      if (
        typeof msg.playerCount !== 'number' ||
        !Number.isInteger(msg.playerCount) ||
        !spec.supportedPlayers.includes(msg.playerCount)
      ) {
        this.fail(conn, 'bad');
        return;
      }
      playerCount = msg.playerCount;
    }
    let tableTier: TableTierId = 'club';
    if (msg.tableTier !== undefined) {
      if (!isTableTierId(msg.tableTier)) {
        this.fail(conn, 'bad');
        return;
      }
      tableTier = msg.tableTier;
    }
    let setupMode: SetupMode = 'fixed';
    if (msg.setupMode !== undefined) {
      if (!isSetupMode(msg.setupMode)) {
        this.fail(conn, 'bad');
        return;
      }
      setupMode = msg.setupMode;
    }
    let handicap = false;
    if (msg.handicap !== undefined) {
      if (typeof msg.handicap !== 'boolean') {
        this.fail(conn, 'bad');
        return;
      }
      handicap = msg.handicap;
    }
    let shotClockSec: ShotClockSec = DEFAULT_SHOT_CLOCK_SEC;
    if (msg.shotClockSec !== undefined) {
      if (!isShotClockSec(msg.shotClockSec)) {
        this.fail(conn, 'bad');
        return;
      }
      shotClockSec = parseShotClockSec(msg.shotClockSec);
    }
    this.sweep();
    if (this.rooms.size >= MAX_ROOMS) {
      this.fail(conn, 'full');
      return;
    }
    let code = '';
    do {
      code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    } while (this.rooms.has(code));
    const seats = new Array<Seat | null>(playerCount).fill(null);
    const hostName = cleanName(msg.name, 0);
    const hostLoadout = this.resolveSeatLoadout(hostName, {
      cueBag: msg.cueBag,
      cueStyle: msg.cueStyle,
      cigaretteId: msg.cigaretteId,
    });
    seats[0] = {
      name: hostName,
      token: randomBytes(16).toString('hex'),
      conn: null,
      ready: false,
      lastEmoteAt: -Infinity,
      ...(hostLoadout.cueStyle !== undefined ? { cueStyle: hostLoadout.cueStyle } : {}),
      ...(hostLoadout.cigaretteId !== undefined ? { cigaretteId: hostLoadout.cigaretteId } : {}),
    };
    const seatBags: CueBagSpec[] = Array.from({ length: playerCount }, () => ({ ...DEFAULT_CUE_BAG }));
    seatBags[0] = hostLoadout.cueBag;
    const seatMaintenance: CueMaintenanceState[] = Array.from({ length: playerCount }, () => ({
      ...FULL_CUE_MAINTENANCE,
    }));
    seatMaintenance[0] = this.resolveSeatMaintenance(hostName);
    const room: Room = {
      code,
      bestOf,
      variant,
      playerCount,
      tableTier,
      setupMode,
      handicap: playerCount === 2 ? handicap : false,
      handicapPlan: null,
      seatBags,
      seatMaintenance,
      seats,
      presences: new Array<SeatPresence | null>(playerCount).fill(null),
      presenceSeq: new Array<number>(playerCount).fill(0),
      activeActions: new Array<SeatActiveAction | null>(playerCount).fill(null),
      activeEmotes: new Array<EmoteEvent | null>(playerCount).fill(null),
      disruptionSeats: createSeatDisruptionStates(
        playerCount,
        seats.map((s) => s?.cigaretteId ?? DEFAULT_CIGARETTE_ID),
        setupMode,
      ),
      shooterDr: createInitialDrState(0),
      spectators: new Map<Conn, Spectator>(),
      match: null,
      emptySince: null,
      busyUntil: 0,
      matchSeq: 1,
      potStreak: new Array<number>(playerCount).fill(0),
      frameFouls: new Array<number>(playerCount).fill(0),
      matchTpaMade: new Array<number>(playerCount).fill(0),
      matchTpaErrors: new Array<number>(playerCount).fill(0),
      recordedFrames: new Set<string>(),
      recordedMatches: new Set<number>(),
      fluke: new RoomFlukeTracker(playerCount),
      pendingMatchFinish: null,
      shotClockSec,
      shotClock: null,
    };
    this.rooms.set(code, room);
    this.hooks.onMetricEvent?.('room_created');
    this.seatConn(conn, room, 0);
    this.sendRoom(room, 0);
  }

  private join(conn: Conn, msg: Record<string, unknown>): void {
    if (msg.v !== PROTOCOL) {
      this.fail(conn, 'version');
      return;
    }
    const room = typeof msg.code === 'string' ? this.rooms.get(msg.code.trim().toUpperCase()) : undefined;
    if (!room) {
      this.fail(conn, 'noRoom');
      return;
    }
    const existing = this.where.get(conn);
    if (existing && existing.room === room && existing.kind === 'player') {
      this.fail(conn, 'bad');
      return;
    }
    const slot = room.seats.findIndex((s) => s === null);
    if (slot < 0) {
      this.fail(conn, 'full');
      return;
    }
    const joinName = cleanName(msg.name, slot);
    const joinLoadout = this.resolveSeatLoadout(joinName, {
      cueBag: msg.cueBag,
      cueStyle: msg.cueStyle,
      cigaretteId: msg.cigaretteId,
    });
    room.seats[slot] = {
      name: joinName,
      token: randomBytes(16).toString('hex'),
      conn: null,
      ready: false,
      lastEmoteAt: -Infinity,
      ...(joinLoadout.cueStyle !== undefined ? { cueStyle: joinLoadout.cueStyle } : {}),
      ...(joinLoadout.cigaretteId !== undefined ? { cigaretteId: joinLoadout.cigaretteId } : {}),
    };
    room.disruptionSeats[slot] = createSeatDisruptionState(
      room.seats[slot]?.cigaretteId ?? DEFAULT_CIGARETTE_ID,
      room.setupMode,
    );
    room.seatBags[slot] = joinLoadout.cueBag;
    room.seatMaintenance[slot] = this.resolveSeatMaintenance(joinName);
    this.seatConn(conn, room, slot);
    if (room.seats.every((s) => s !== null && s.conn !== null)) {
      let handicapPlan: HandicapPlan | null = null;
      if (room.handicap && room.playerCount === 2) {
        const ratingA = this.hooks.resolvePlayerRating?.(room.seats[0]!.name, room.variant) ?? INITIAL_RATING;
        const ratingB = this.hooks.resolvePlayerRating?.(room.seats[1]!.name, room.variant) ?? INITIAL_RATING;
        handicapPlan = computeHandicap(ratingA, ratingB, room.variant, room.bestOf);
      }
      room.handicapPlan = handicapPlan;
      const matchOptions: MatchOptions = {
        variant: room.variant,
        playerCount: room.playerCount,
        tableTier: room.tableTier,
        setupMode: room.setupMode,
        seatBags: room.seatBags,
        seatMaintenance: room.seatMaintenance,
        startingScores: handicapPlan?.enabled ? handicapPlan.startingScores : undefined,
        raceTargets: handicapPlan?.enabled ? handicapPlan.raceTargets : undefined,
      };
      const matchSeed = randomInt(2 ** 32);
      room.match = this.hooks.createMatch
        ? this.hooks.createMatch(room.bestOf, matchSeed, matchOptions)
        : new Match(room.bestOf, matchSeed, matchOptions);
      this.resetFrameState(room, room.match.state.turn, { rematch: false });
      this.startTurnClock(room, this.now());
      for (let i = 0; i < room.seats.length; i++) this.sendRoom(room, i);
      for (const sp of room.spectators.values()) this.sendSpectatorRoom(room, sp.conn);
    } else {
      this.sendRoom(room, slot);
      this.broadcast(room, { t: 'players', players: this.players(room) });
    }
  }

  private spectate(conn: Conn, msg: Record<string, unknown>): void {
    if (msg.v !== PROTOCOL) {
      this.fail(conn, 'version');
      return;
    }
    const room = typeof msg.code === 'string' ? this.rooms.get(msg.code.trim().toUpperCase()) : undefined;
    if (!room) {
      this.fail(conn, 'noRoom');
      return;
    }
    if (!room.spectators.has(conn) && room.spectators.size >= MAX_SPECTATORS) {
      this.fail(conn, 'full');
      return;
    }
    this.drop(conn);
    const spectator: Spectator = {
      name: cleanSpectatorName(msg.name, room.spectators.size),
      conn,
    };
    room.spectators.set(conn, spectator);
    this.where.set(conn, { kind: 'spectator', room, spectator });
    this.sendSpectatorRoom(room, conn);
    this.broadcastSpectators(room, conn);
  }

  private rejoin(conn: Conn, msg: Record<string, unknown>): void {
    if (msg.v !== PROTOCOL) {
      this.fail(conn, 'version');
      return;
    }
    const room = typeof msg.code === 'string' ? this.rooms.get(msg.code.trim().toUpperCase()) : undefined;
    const seat = room ? room.seats.findIndex((s) => s !== null && s.token === msg.token) : -1;
    if (!room || seat < 0) {
      this.fail(conn, 'noRoom');
      return;
    }
    const resumedFromEmpty = this.seatConn(conn, room, seat);
    this.sendRoom(room, seat);
    const players = this.players(room);
    for (let i = 0; i < room.seats.length; i++) {
      if (i !== seat) room.seats[i]?.conn?.send({ t: 'players', players });
    }
    for (const sp of room.spectators.values()) {
      if (resumedFromEmpty) {
        this.sendSpectatorRoom(room, sp.conn);
      } else {
        sp.conn.send({ t: 'players', players });
      }
    }
  }

  renameUser(previousKey: UserKey, nextUsername: string): void {
    const nextNorm = normalizeUsername(nextUsername);
    if (!nextNorm) return;
    for (const room of this.rooms.values()) {
      let playersChanged = false;
      let spectatorsChanged = false;
      for (const seat of room.seats) {
        if (seat && normalizeUsername(seat.name)?.key === previousKey) {
          if (seat.name !== nextNorm.username) {
            seat.name = nextNorm.username;
            playersChanged = true;
          }
        }
      }
      for (const spec of room.spectators.values()) {
        if (normalizeUsername(spec.name)?.key === previousKey) {
          if (spec.name !== nextNorm.username) {
            spec.name = nextNorm.username;
            spectatorsChanged = true;
          }
        }
      }
      if (playersChanged) {
        this.broadcast(room, { t: 'players', players: this.players(room) });
      }
      if (spectatorsChanged) {
        this.broadcastSpectators(room);
      }
    }
  }
}
