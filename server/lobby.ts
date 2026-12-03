// Rooms and the messages that drive them, independent of any transport: a connection is anything that
// can be sent a message and closed.

import { randomBytes, randomInt } from 'node:crypto';

import { Match, isShotCmd } from '../shared/match.ts';
import { BEST_OF, NAME_MAX, PROTOCOL } from '../shared/protocol.ts';
import type { PlayerInfo, Pose, RoomError, ServerMsg } from '../shared/protocol.ts';

export interface Conn {
  send(msg: ServerMsg): void;
  close(): void;
}

interface Seat {
  name: string;
  token: string;
  conn: Conn | null;
  ready: boolean;
}

interface Room {
  code: string;
  bestOf: number;
  seats: [Seat | null, Seat | null];
  match: Match | null;
  /** When the last player left, null while somebody is connected. */
  emptySince: number | null;
  /** No stroke or ruling is accepted before this time: the last stroke is still being watched. */
  busyUntil: number;
}

/** Letters and digits that cannot be mistaken for one another when read out. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const MAX_ROOMS = 2000;
/** An abandoned room is kept this long so that players can come back to it. */
export const ROOM_TTL_MS = 20 * 60 * 1000;
/**
 * Share of a stroke's running time during which the room takes no further stroke or ruling. Clients play
 * the stroke back in real time, so an honest one cannot be ready sooner.
 */
export const WATCH_FRACTION = 0.5;

const POSE_KEYS = ['m', 'ex', 'ey', 'ez', 'cx', 'cz', 'dx', 'dz', 'el', 'oa', 'ob', 'pull'] as const;

function cleanPose(p: unknown): Pose | null {
  if (typeof p !== 'object' || p === null) return null;
  const src = p as Record<string, unknown>;
  const out = {} as Pose;
  for (const k of POSE_KEYS) {
    const v = src[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 100) return null;
    out[k] = v;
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

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  /** Handles one message from a connection. */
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
    const other = room.seats[1 - seat];

    if (msg.t === 'pose') {
      const p = cleanPose(msg.p);
      if (p) other?.conn?.send({ t: 'pose', p });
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
        const result = isShotCmd(cmd) && this.now() >= room.busyUntil ? match.shoot(seat, cmd) : null;
        if (!result || !isShotCmd(cmd)) {
          conn.send({ t: 'reject', state: match.state });
          return;
        }
        room.busyUntil = this.now() + result.duration * 1000 * WATCH_FRACTION;
        this.broadcast(room, { t: 'shot', seat, cmd, result });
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
        const ruling = match.concede(seat);
        if (ruling) this.broadcast(room, { t: 'update', state: ruling.state, calls: ruling.calls });
        else conn.send({ t: 'reject', state: match.state });
        return;
      }
      case 'next': {
        const me = room.seats[seat];
        if (match.state.phase !== 'over' || !me) {
          conn.send({ t: 'reject', state: match.state });
          return;
        }
        me.ready = true;
        if (other?.ready) {
          const state = match.next();
          me.ready = false;
          other.ready = false;
          if (state) this.broadcast(room, { t: 'frame', state });
        }
        this.broadcast(room, { t: 'players', players: this.players(room) });
        return;
      }
      default:
        this.fail(conn, 'bad');
    }
  }

  /** A connection went away: its seat stays reserved for a rejoin. */
  drop(conn: Conn): void {
    const at = this.where.get(conn);
    if (!at) return;
    this.where.delete(conn);
    const seat = at.room.seats[at.seat];
    if (seat?.conn === conn) seat.conn = null;
    if (!at.room.seats.some((s) => s?.conn)) at.room.emptySince = this.now();
    this.broadcast(at.room, { t: 'players', players: this.players(at.room) });
  }

  /** Forgets rooms nobody has been connected to for a while. */
  sweep(): void {
    const limit = this.now() - ROOM_TTL_MS;
    for (const [code, room] of this.rooms) {
      if (room.emptySince !== null && room.emptySince <= limit) this.rooms.delete(code);
    }
  }

  private fail(conn: Conn, code: RoomError): void {
    conn.send({ t: 'error', code });
  }

  private broadcast(room: Room, msg: ServerMsg): void {
    for (const s of room.seats) s?.conn?.send(msg);
  }

  private players(room: Room): PlayerInfo[] {
    return room.seats.map((s) => ({ name: s?.name ?? '', online: Boolean(s?.conn), ready: s?.ready ?? false }));
  }

  private sendRoom(room: Room, seat: number): void {
    const s = room.seats[seat];
    s?.conn?.send({
      t: 'room', code: room.code, seat, token: s.token, bestOf: room.bestOf, players: this.players(room),
      state: room.match?.state ?? null,
    });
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
    const room: Room = {
      code, bestOf, match: null, emptySince: null, busyUntil: 0,
      seats: [{ name: cleanName(msg.name, 0), token: randomBytes(16).toString('hex'), conn: null, ready: false }, null],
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
    if (room.seats[1]) {
      this.fail(conn, 'full');
      return;
    }
    room.seats[1] = { name: cleanName(msg.name, 1), token: randomBytes(16).toString('hex'), conn: null, ready: false };
    room.match = new Match(room.bestOf, randomInt(2 ** 32));
    this.seatConn(conn, room, 1);
    this.sendRoom(room, 0);
    this.sendRoom(room, 1);
  }

  private rejoin(conn: Conn, msg: Record<string, unknown>): void {
    if (msg.v !== PROTOCOL) {
      this.fail(conn, 'version');
      return;
    }
    const room = typeof msg.code === 'string' ? this.rooms.get(msg.code) : undefined;
    const seat = room ? room.seats.findIndex((s) => s !== null && s.token === msg.token) : -1;
    if (!room || seat < 0) {
      this.fail(conn, 'noRoom');
      return;
    }
    this.seatConn(conn, room, seat);
    this.sendRoom(room, seat);
    room.seats[1 - seat]?.conn?.send({ t: 'players', players: this.players(room) });
  }
}
