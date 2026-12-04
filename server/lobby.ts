import { randomBytes, randomInt } from 'node:crypto';

import { EMOTE_COOLDOWN_MS, isEmoteId, parseSeatPresence } from '../shared/avatar.ts';
import type { SeatPresence } from '../shared/avatar.ts';
import { ROOM_HX, ROOM_HZ } from '../shared/constants.ts';
import { Match, isShotCmd } from '../shared/match.ts';
import { isCueStyleId, summarizeShotTelemetry } from '../shared/progression.ts';
import type { CueStyleId } from '../shared/progression.ts';
import { BEST_OF, NAME_MAX, PROTOCOL } from '../shared/protocol.ts';
import type { PlayerInfo, Pose, RoomError, ServerMsg } from '../shared/protocol.ts';
import type { GameState } from '../shared/rules.ts';
import { VARIANTS, isGameVariant } from '../shared/variants.ts';
import type { GameVariant } from '../shared/variants.ts';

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
}

export interface OnlineFrameSeatResult {
  readonly name: string;
  readonly won: boolean;
  readonly cleanFrame: boolean;
  readonly bigGold: boolean;
}

export interface OnlineFrameEvent {
  readonly recordId: string;
  readonly variant: GameVariant;
  readonly seats: readonly OnlineFrameSeatResult[];
}

export interface OnlineMatchSeatResult {
  readonly name: string;
  readonly won: boolean;
}

export interface OnlineMatchEvent {
  readonly recordId: string;
  readonly variant: GameVariant;
  readonly seats: readonly OnlineMatchSeatResult[];
}

export interface LobbyHooks {
  onOnlineShot?(event: OnlineShotEvent): void;
  onOnlineFrame?(event: OnlineFrameEvent): void;
  onOnlineMatch?(event: OnlineMatchEvent): void;
}

interface Seat {
  name: string;
  token: string;
  conn: Conn | null;
  ready: boolean;
  cueStyle?: CueStyleId;
  lastEmoteAt: number;
}

interface Room {
  code: string;
  bestOf: number;
  variant: GameVariant;
  playerCount: number;
  seats: (Seat | null)[];
  presences: (SeatPresence | null)[];
  presenceSeq: number[];
  match: Match | null;
  emptySince: number | null;
  busyUntil: number;
  matchSeq: number;
  potStreak: number[];
  frameFouls: number[];
  recordedFrames: Set<string>;
  recordedMatches: Set<number>;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const MAX_ROOMS = 2000;
export const ROOM_TTL_MS = 20 * 60 * 1000;
export const WATCH_FRACTION = 0.5;

const POSE_KEYS = ['m', 'ex', 'ey', 'ez', 'cx', 'cz', 'dx', 'dz', 'el', 'oa', 'ob', 'pull'] as const;

function cleanPose(p: unknown): Pose | null {
  if (typeof p !== 'object' || p === null) return null;
  const src = p as Record<string, unknown>;
  const out = {} as Pose;
  for (const k of POSE_KEYS) {
    const v = src[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    out[k] = v;
  }
  if (out.m < 0 || out.m > 4) return null;
  if (Math.abs(out.ex) > ROOM_HX + 0.1 || Math.abs(out.ez) > ROOM_HZ + 0.1) return null;
  if (out.ey < -1.0 || out.ey > 2.5) return null;
  if (Math.abs(out.cx) > 2.4 || Math.abs(out.cz) > 1.6) return null;
  const dLen = Math.hypot(out.dx, out.dz);
  if (dLen < 0.05 || dLen > 2.5) return null;
  if (out.el < 0 || out.el > Math.PI * 0.48) return null;
  if (Math.hypot(out.oa, out.ob) > 1.0) return null;
  if (out.pull < -0.35 || out.pull > 0.65) return null;
  if (src.ch !== undefined) {
    if (typeof src.ch !== 'number' || !Number.isFinite(src.ch) || src.ch < 0 || src.ch > 1) return null;
    out.ch = src.ch;
  }
  return out;
}

function cleanName(name: unknown, seat: number): string {
  const text = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  return Array.from(text).slice(0, NAME_MAX).join('') || `Player ${seat + 1}`;
}

export class Lobby {
  private readonly rooms = new Map<string, Room>();
  private readonly where = new Map<Conn, { room: Room; seat: number }>();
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
      if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
      msg = parsed as Record<string, unknown>;
    } catch {
      this.fail(conn, 'bad');
      return;
    }

    switch (msg.t) {
      case 'ping':
        if (typeof msg.ts === 'number') conn.send({ t: 'pong', ts: msg.ts });
        return;
      case 'create':
        this.create(conn, msg);
        return;
      case 'join':
        this.join(conn, msg);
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
    const { room, seat } = at;

    if (msg.t === 'pose') {
      if (!room.match) return;
      const p = cleanPose(msg.p);
      if (p) {
        for (let i = 0; i < room.seats.length; i++) {
          if (i !== seat) room.seats[i]?.conn?.send({ t: 'pose', seat, p });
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
        for (let i = 0; i < room.seats.length; i++) {
          if (i !== seat) room.seats[i]?.conn?.send({ t: 'presence', seat, p });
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
      if (now - me.lastEmoteAt < EMOTE_COOLDOWN_MS) return;
      me.lastEmoteAt = now;
      this.broadcast(room, { t: 'emote', seat, emote: msg.emote, ts: now });
      return;
    }
    if (msg.t === 'loadout') {
      if (!isCueStyleId(msg.cueStyle)) {
        this.fail(conn, 'bad');
        return;
      }
      const me = room.seats[seat];
      if (!me) return;
      me.cueStyle = msg.cueStyle;
      this.broadcast(room, { t: 'players', players: this.players(room) });
      return;
    }
    const match = room.match;
    if (!match) {
      conn.send({ t: 'reject', state: null });
      return;
    }

    switch (msg.t) {
      case 'shoot': {
        const cmd = msg.cmd;
        const valid = isShotCmd(cmd, match.spec.numBalls);
        const prev = match.state;
        const result = valid && this.now() >= room.busyUntil ? match.shoot(seat, cmd) : null;
        if (!result || !valid) {
          conn.send({ t: 'reject', state: match.state });
          return;
        }
        room.busyUntil = this.now() + result.duration * 1000 * WATCH_FRACTION;
        this.broadcast(room, { t: 'shot', seat, cmd, result });

        const telemetry = summarizeShotTelemetry(room.variant, seat, prev.breakPts, result.state, result.calls);
        if (telemetry.hadFoul) room.frameFouls[seat] += 1;
        const nextStreak = telemetry.pots > 0 && !telemetry.hadFoul ? room.potStreak[seat] + telemetry.pots : 0;
        room.potStreak[seat] = result.state.turn === seat ? nextStreak : 0;

        const striker = room.seats[seat];
        if (striker) {
          this.hooks.onOnlineShot?.({
            recordId: `online:${room.code}:m${room.matchSeq}:f${prev.frameNo}:s${result.state.shotNo}`,
            variant: room.variant,
            playerName: striker.name,
            pots: telemetry.pots,
            snookerBreak: telemetry.snookerBreak,
            potStreak: nextStreak,
          });
        }
        this.recordFrameAndMatch(room, match, prev.frameNo, result.state, {
          conceded: false,
          bigGold: telemetry.bigGold,
        });
        return;
      }
      case 'decide': {
        const what = msg.what;
        const ruling =
          (what === 'putBack' || what === 'replace') && this.now() >= room.busyUntil ? match.decide(seat, what) : null;
        if (ruling) this.broadcast(room, { t: 'update', state: ruling.state, calls: ruling.calls });
        else conn.send({ t: 'reject', state: match.state });
        return;
      }
      case 'concede': {
        const prevFrameNo = match.state.frameNo;
        const ruling = match.concede(seat);
        if (!ruling) {
          conn.send({ t: 'reject', state: match.state });
          return;
        }
        this.broadcast(room, { t: 'update', state: ruling.state, calls: ruling.calls });
        this.recordFrameAndMatch(room, match, prevFrameNo, ruling.state, {
          conceded: true,
          bigGold: false,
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
          conn.send({ t: 'reject', state: match.state });
          return;
        }
        this.broadcast(room, { t: 'chalk', seat, chalk: next });
        return;
      }
      case 'next': {
        const me = room.seats[seat];
        if (match.state.phase !== 'over' || !me) {
          conn.send({ t: 'reject', state: match.state });
          return;
        }
        me.ready = true;
        if (room.seats.every((s) => s !== null && s.ready)) {
          const finishedMatch = match.winner >= 0;
          const state = match.next();
          for (const s of room.seats) if (s) s.ready = false;
          if (state) {
            if (finishedMatch) {
              room.matchSeq += 1;
              room.recordedFrames.clear();
            }
            room.potStreak.fill(0);
            room.frameFouls.fill(0);
            room.presences.fill(null);
            this.broadcast(room, { t: 'frame', state });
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
    const { room, seat: seatIdx } = at;
    const seat = room.seats[seatIdx];
    if (seat?.conn === conn) {
      room.presences[seatIdx] = null;
      if (room.match === null) {
        room.seats[seatIdx] = null;
      } else {
        seat.conn = null;
      }
    }
    if (room.match === null && room.seats.every((s) => s === null)) {
      this.rooms.delete(room.code);
      return;
    }
    if (!room.seats.some((s) => s?.conn)) room.emptySince = this.now();
    this.broadcast(room, { t: 'players', players: this.players(room) });
  }

  sweep(): void {
    const limit = this.now() - ROOM_TTL_MS;
    for (const [code, room] of this.rooms) {
      if (room.emptySince !== null && room.emptySince <= limit) this.rooms.delete(code);
    }
  }

  private recordFrameAndMatch(
    room: Room,
    match: Match,
    frameNo: number,
    state: GameState,
    options: { conceded: boolean; bigGold: boolean },
  ): void {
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
          });
        }
        this.hooks.onOnlineFrame?.({
          recordId: `online:${room.code}:m${room.matchSeq}:f${frameNo}`,
          variant: room.variant,
          seats,
        });
      }
    }

    const matchWinner = match.winner;
    if (matchWinner >= 0 && !room.recordedMatches.has(room.matchSeq)) {
      room.recordedMatches.add(room.matchSeq);
      const seats: OnlineMatchSeatResult[] = [];
      for (let i = 0; i < room.seats.length; i++) {
        const s = room.seats[i];
        if (!s) continue;
        seats.push({
          name: s.name,
          won: i === matchWinner,
        });
      }
      this.hooks.onOnlineMatch?.({
        recordId: `online:${room.code}:m${room.matchSeq}`,
        variant: room.variant,
        seats,
      });
    }
  }

  private fail(conn: Conn, code: RoomError): void {
    conn.send({ t: 'error', code });
  }

  private broadcast(room: Room, msg: ServerMsg): void {
    for (const s of room.seats) s?.conn?.send(msg);
  }

  private players(room: Room): PlayerInfo[] {
    return room.seats.map((s) => {
      const info: PlayerInfo = { name: s?.name ?? '', online: Boolean(s?.conn), ready: s?.ready ?? false };
      if (s?.cueStyle !== undefined) info.cueStyle = s.cueStyle;
      return info;
    });
  }

  private sendRoom(room: Room, seat: number): void {
    const s = room.seats[seat];
    if (!s?.conn) return;
    const msg: Extract<ServerMsg, { t: 'room' }> = {
      t: 'room',
      code: room.code,
      seat,
      token: s.token,
      bestOf: room.bestOf,
      variant: room.variant,
      playerCount: room.playerCount,
      players: this.players(room),
      state: room.match?.state ?? null,
    };
    if (room.presences.some((p) => p !== null)) {
      msg.presences = room.presences.slice();
    }
    s.conn.send(msg);
  }

  private seatConn(conn: Conn, room: Room, seat: number): void {
    this.drop(conn);
    const s = room.seats[seat];
    if (!s) return;
    const old = s.conn;
    if (old && old !== conn) {
      this.where.delete(old);
      old.close();
    }
    s.conn = conn;
    room.emptySince = null;
    this.where.set(conn, { room, seat });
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
    seats[0] = {
      name: cleanName(msg.name, 0),
      token: randomBytes(16).toString('hex'),
      conn: null,
      ready: false,
      lastEmoteAt: -Infinity,
      ...(isCueStyleId(msg.cueStyle) ? { cueStyle: msg.cueStyle } : {}),
    };
    const room: Room = {
      code,
      bestOf,
      variant,
      playerCount,
      seats,
      presences: new Array<SeatPresence | null>(playerCount).fill(null),
      presenceSeq: new Array<number>(playerCount).fill(0),
      match: null,
      emptySince: null,
      busyUntil: 0,
      matchSeq: 1,
      potStreak: new Array<number>(playerCount).fill(0),
      frameFouls: new Array<number>(playerCount).fill(0),
      recordedFrames: new Set<string>(),
      recordedMatches: new Set<number>(),
    };
    this.rooms.set(code, room);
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
    if (existing && existing.room === room) {
      this.fail(conn, 'bad');
      return;
    }
    const slot = room.seats.findIndex((s) => s === null);
    if (slot < 0) {
      this.fail(conn, 'full');
      return;
    }
    room.seats[slot] = {
      name: cleanName(msg.name, slot),
      token: randomBytes(16).toString('hex'),
      conn: null,
      ready: false,
      lastEmoteAt: -Infinity,
      ...(isCueStyleId(msg.cueStyle) ? { cueStyle: msg.cueStyle } : {}),
    };
    this.seatConn(conn, room, slot);
    if (room.seats.every((s) => s !== null && s.conn !== null)) {
      room.presences.fill(null);
      room.match = new Match(room.bestOf, randomInt(2 ** 32), { variant: room.variant, playerCount: room.playerCount });
      for (let i = 0; i < room.seats.length; i++) this.sendRoom(room, i);
    } else {
      this.sendRoom(room, slot);
      this.broadcast(room, { t: 'players', players: this.players(room) });
    }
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
    this.seatConn(conn, room, seat);
    this.sendRoom(room, seat);
    const players = this.players(room);
    for (let i = 0; i < room.seats.length; i++) {
      if (i !== seat) room.seats[i]?.conn?.send({ t: 'players', players });
    }
  }
}
