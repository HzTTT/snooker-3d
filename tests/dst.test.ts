import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';

import { Lobby, ROOM_TTL_MS, WATCH_FRACTION } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import type { EmoteEvent, SeatPresence } from '../shared/avatar.ts';
import { canPlayCard } from '../shared/cards.ts';
import { BLACK, CUE, HW } from '../shared/constants.ts';
import type { DisruptionEvent } from '../shared/disruption.ts';
import type { TableTierId } from '../shared/equipment.ts';
import { FLUKE_ACK_WINDOW_MS } from '../shared/etiquette.ts';
import type { EtiquetteResolutionEvent, PendingFlukeAck } from '../shared/etiquette.ts';
import { MAX_SHOT_SECONDS, Match, startShot } from '../shared/match.ts';
import type { ShotCmd, ShotResult } from '../shared/match.ts';
import { World } from '../shared/physics.ts';
import { WS_CLOSE_REPLACED } from '../shared/protocol.ts';
import type { Pose, RoomError, ServerMsg } from '../shared/protocol.ts';
import { ballsOn, cloneGameState, defaultCuePlacement } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { computeShotClockRemainingMs } from '../shared/shotClock.ts';
import type { ShotClockSec, ShotClockState } from '../shared/shotClock.ts';
import { getVariant } from '../shared/variants.ts';
import type { GameVariant } from '../shared/variants.ts';
import { FlukeApologyController } from '../src/game/flukeApology.ts';
import { OnlineSession } from '../src/game/session.ts';
import type { OnlineConnectAction, RoomSnapshot } from '../src/game/session.ts';
import { makeSeededRng, sparseSnooker, strokeFor } from './helpers.ts';

const BASE_NOW = 1_000_000;
const LOBBY_TICK_INTERVAL_MS = 350;

type NetEvent =
  | { readonly deliverAt: number; readonly seq: number; readonly kind: 'ws_open'; readonly link: SimulatedLink }
  | {
      readonly deliverAt: number;
      readonly seq: number;
      readonly kind: 'c2s';
      readonly link: SimulatedLink;
      readonly raw: string;
    }
  | {
      readonly deliverAt: number;
      readonly seq: number;
      readonly kind: 's2c';
      readonly link: SimulatedLink;
      readonly raw: string;
    }
  | {
      readonly deliverAt: number;
      readonly seq: number;
      readonly kind: 's2c_close';
      readonly link: SimulatedLink;
      readonly code: number;
    }
  | { readonly deliverAt: number; readonly seq: number; readonly kind: 'c2s_close'; readonly link: SimulatedLink };

interface SimulatedLink {
  readonly id: number;
  readonly ws: SimulatedWebSocket;
  readonly conn: Conn;
  readonly c2sBaseMs: number;
  readonly s2cBaseMs: number;
  readonly jitterMs: number;
  lastC2sDeliverAt: number;
  lastS2cDeliverAt: number;
  serverOpen: boolean;
  clientOpen: boolean;
  seat: number | null;
  role: 'player' | 'spectator' | null;
  token: string | null;
}

class SimulatedWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState: number = SimulatedWebSocket.CONNECTING;
  private readonly listeners = new Map<string, Array<(ev: unknown) => void>>();
  private readonly network: SimulatedNetwork;
  readonly link: SimulatedLink;

  constructor(url: string, network: SimulatedNetwork) {
    this.url = url;
    this.network = network;
    this.link = network.attachSocket(this);
  }

  addEventListener(type: string, fn: (ev: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  send(data: string): void {
    if (this.readyState !== SimulatedWebSocket.OPEN) return;
    this.network.sendClientToServer(this.link, data);
  }

  close(code = 1000): void {
    if (this.readyState === SimulatedWebSocket.CLOSED) return;
    this.readyState = SimulatedWebSocket.CLOSED;
    this.link.clientOpen = false;
    this.network.scheduleClientClose(this.link, code);
  }

  emit(type: string, ev: unknown = {}): void {
    for (const fn of this.listeners.get(type) ?? []) {
      fn(ev);
    }
  }
}

class SimulatedNetwork {
  readonly rng: () => number;
  readonly lobby: Lobby;
  readonly serverSkewMs: number;
  readonly links: SimulatedLink[] = [];
  readonly seatTokens = new Map<number, string>();
  private readonly queue: NetEvent[] = [];
  private readonly timers: TestContext['mock']['timers'];
  private nextLinkId = 1;
  private nextSeq = 1;
  private nextLobbyTickAt: number;
  private droppedPackets = 0;

  constructor(
    timers: TestContext['mock']['timers'],
    seed: number,
    serverSkewMs: number,
    onMatchCreated?: (match: Match) => void,
  ) {
    this.timers = timers;
    this.rng = makeSeededRng(seed);
    this.serverSkewMs = serverSkewMs;
    this.nextLobbyTickAt = Date.now() + LOBBY_TICK_INTERVAL_MS;
    this.lobby = new Lobby(() => this.serverNow, {
      createMatch: (bestOf, _matchSeed, options) => {
        const deterministicSeed = (Math.floor(this.rng() * 0x7fffffff) + 1) >>> 0;
        const match = new Match(bestOf, deterministicSeed, options);
        onMatchCreated?.(match);
        return match;
      },
    });
  }

  get clientNow(): number {
    return Date.now();
  }

  get serverNow(): number {
    return Date.now() + this.serverSkewMs;
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  get droppedPacketCount(): number {
    return this.droppedPackets;
  }

  private enqueue(ev: NetEvent): void {
    this.queue.push(ev);
    this.queue.sort((a, b) => a.deliverAt - b.deliverAt || a.seq - b.seq);
  }

  attachSocket(ws: SimulatedWebSocket): SimulatedLink {
    const id = this.nextLinkId++;
    const c2sBaseMs = 8 + Math.floor(this.rng() * 65);
    const s2cBaseMs = 8 + Math.floor(this.rng() * 65);
    const jitterMs = 4 + Math.floor(this.rng() * 35);
    const now = this.clientNow;

    const link: SimulatedLink = {
      id,
      ws,
      conn: {
        send: (msg: ServerMsg) => {
          this.sendServerToClient(link, msg);
        },
        close: () => {
          this.closeServerToClient(link, WS_CLOSE_REPLACED);
        },
      },
      c2sBaseMs,
      s2cBaseMs,
      jitterMs,
      lastC2sDeliverAt: now,
      lastS2cDeliverAt: now,
      serverOpen: true,
      clientOpen: true,
      seat: null,
      role: null,
      token: null,
    };

    this.links.push(link);
    const openDelay = 5 + Math.floor(this.rng() * 25);
    this.enqueue({
      deliverAt: now + openDelay,
      seq: this.nextSeq++,
      kind: 'ws_open',
      link,
    });
    return link;
  }

  sendClientToServer(link: SimulatedLink, raw: string): void {
    if (!link.clientOpen) return;
    const delay = link.c2sBaseMs + Math.floor(this.rng() * link.jitterMs);
    const deliverAt = Math.max(link.lastC2sDeliverAt, this.clientNow + delay);
    link.lastC2sDeliverAt = deliverAt;
    this.enqueue({
      deliverAt,
      seq: this.nextSeq++,
      kind: 'c2s',
      link,
      raw,
    });
  }

  sendServerToClient(link: SimulatedLink, msg: ServerMsg): void {
    if (!link.serverOpen) return;
    const raw = JSON.stringify(msg);
    if (msg.t === 'room') {
      link.role = msg.role;
      link.seat = msg.seat;
      if (msg.role === 'player') {
        link.token = msg.token;
        this.seatTokens.set(msg.seat, msg.token);
      }
    }
    const delay = link.s2cBaseMs + Math.floor(this.rng() * link.jitterMs);
    const deliverAt = Math.max(link.lastS2cDeliverAt, this.clientNow + delay);
    link.lastS2cDeliverAt = deliverAt;
    this.enqueue({
      deliverAt,
      seq: this.nextSeq++,
      kind: 's2c',
      link,
      raw,
    });
  }

  closeServerToClient(link: SimulatedLink, code: number): void {
    if (!link.serverOpen) return;
    link.serverOpen = false;
    const deliverAt = Math.max(link.lastS2cDeliverAt, this.clientNow + link.s2cBaseMs);
    link.lastS2cDeliverAt = deliverAt;
    this.enqueue({
      deliverAt,
      seq: this.nextSeq++,
      kind: 's2c_close',
      link,
      code,
    });
  }

  scheduleClientClose(link: SimulatedLink, _code: number): void {
    const deliverAt = Math.max(link.lastC2sDeliverAt, this.clientNow + link.c2sBaseMs);
    link.lastC2sDeliverAt = deliverAt;
    this.enqueue({
      deliverAt,
      seq: this.nextSeq++,
      kind: 'c2s_close',
      link,
    });
  }

  /** Simulates an abrupt network partition / TCP drop with in-flight packet loss and staggered drop detection. */
  faultDropLink(link: SimulatedLink): void {
    if (!link.clientOpen && !link.serverOpen) return;
    link.clientOpen = false;
    link.serverOpen = false;

    // Drop queued in-flight packets on this broken TCP link
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].link === link) {
        this.queue.splice(i, 1);
        this.droppedPackets++;
      }
    }

    const clientDetectAt = this.clientNow + 5 + Math.floor(this.rng() * 35);
    const serverDetectAt = this.clientNow + 5 + Math.floor(this.rng() * 45);
    this.enqueue({
      deliverAt: clientDetectAt,
      seq: this.nextSeq++,
      kind: 's2c_close',
      link,
      code: 1006,
    });
    this.enqueue({
      deliverAt: serverDetectAt,
      seq: this.nextSeq++,
      kind: 'c2s_close',
      link,
    });
  }

  /** Finds the latest active link for a given player seat or spectator role. */
  findActiveLinkForSeat(seat: number): SimulatedLink | null {
    for (let i = this.links.length - 1; i >= 0; i--) {
      const l = this.links[i];
      if (l.role === 'player' && l.seat === seat && l.clientOpen && l.serverOpen) return l;
    }
    return null;
  }

  findActiveSpectatorLink(): SimulatedLink | null {
    for (let i = this.links.length - 1; i >= 0; i--) {
      const l = this.links[i];
      if (l.role === 'spectator' && l.clientOpen && l.serverOpen) return l;
    }
    return null;
  }

  private drainDue(): void {
    while (this.queue.length > 0 && this.queue[0].deliverAt <= this.clientNow) {
      const ev = this.queue.shift()!;
      switch (ev.kind) {
        case 'ws_open': {
          if (ev.link.clientOpen && ev.link.ws.readyState === SimulatedWebSocket.CONNECTING) {
            ev.link.ws.readyState = SimulatedWebSocket.OPEN;
            ev.link.ws.emit('open');
          }
          break;
        }
        case 'c2s': {
          if (ev.link.serverOpen) {
            this.lobby.handle(ev.link.conn, ev.raw);
          }
          break;
        }
        case 's2c': {
          if (ev.link.clientOpen && ev.link.ws.readyState === SimulatedWebSocket.OPEN) {
            ev.link.ws.emit('message', { data: ev.raw });
          }
          break;
        }
        case 's2c_close': {
          ev.link.clientOpen = false;
          if (ev.link.ws.readyState !== SimulatedWebSocket.CLOSED) {
            ev.link.ws.readyState = SimulatedWebSocket.CLOSED;
            ev.link.ws.emit('close', { code: ev.code });
          }
          break;
        }
        case 'c2s_close': {
          ev.link.serverOpen = false;
          this.lobby.drop(ev.link.conn);
          break;
        }
      }
    }
  }

  advance(ms: number): void {
    const target = this.clientNow + Math.max(0, Math.round(ms));
    let guard = 0;
    while (guard++ < 50_000) {
      this.drainDue();
      while (this.nextLobbyTickAt <= this.clientNow) {
        this.lobby.tick();
        this.nextLobbyTickAt += LOBBY_TICK_INTERVAL_MS;
        this.drainDue();
      }
      if (this.clientNow >= target) break;

      let nextAt = target;
      if (this.queue.length > 0 && this.queue[0].deliverAt < nextAt) {
        nextAt = this.queue[0].deliverAt;
      }
      if (this.nextLobbyTickAt < nextAt) {
        nextAt = this.nextLobbyTickAt;
      }
      const delta = Math.max(1, Math.min(200, nextAt - this.clientNow));
      this.timers.tick(delta);
    }
    this.drainDue();
  }

  quiesce(activeClients: readonly TrackedClient[], maxMs = 15_000): void {
    const deadline = this.clientNow + maxMs;
    while (this.clientNow <= deadline) {
      this.drainDue();
      while (this.nextLobbyTickAt <= this.clientNow) {
        this.lobby.tick();
        this.nextLobbyTickAt += LOBBY_TICK_INTERVAL_MS;
        this.drainDue();
      }
      const allConnected = activeClients.every(
        (c) => c.disposed || c.replaced || (c.connStatus === 'connected' && c.roomCount > 0),
      );
      if (this.queue.length === 0 && allConnected) {
        return;
      }
      const step = this.queue.length > 0 ? Math.max(1, Math.min(100, this.queue[0].deliverAt - this.clientNow)) : 100;
      this.timers.tick(step);
    }
    assert.fail(
      `network failed to quiesce within ${maxMs}ms (pending=${this.queue.length}, statuses=${activeClients
        .map((c) => `${c.label}:${c.connStatus}:rooms=${c.roomCount}`)
        .join(',')})`,
    );
  }
}

interface ShotVerificationRecord {
  readonly seat: number;
  readonly expectedHash: number;
  readonly localHash: number;
}

class TrackedClient {
  readonly label: string;
  readonly session: OnlineSession;
  readonly errors: Array<RoomError | 'disconnected'> = [];
  readonly shotChecks: ShotVerificationRecord[] = [];
  readonly etiquetteEvents: EtiquetteResolutionEvent[] = [];
  readonly emotes: EmoteEvent[] = [];
  readonly disruptions: DisruptionEvent[] = [];
  readonly flukeCtrl = new FlukeApologyController();
  connStatus: 'connected' | 'connecting' | 'offline' = 'connecting';
  roomCount = 0;
  rejectCount = 0;
  poseCount = 0;
  presenceCount = 0;
  frameCount = 0;
  lastShotClock: ShotClockState | null = null;
  lastPendingFluke: PendingFlukeAck | null = null;
  lastPreShotState: GameState | null = null;
  lastShotDurationSec = 0;
  disposed = false;
  replaced = false;

  constructor(label: string, action: OnlineConnectAction) {
    this.label = label;
    this.session = new OnlineSession(action, {
      onRoom: (snap: RoomSnapshot) => {
        this.roomCount++;
        this.lastShotClock = snap.shotClock ?? null;
        this.lastPendingFluke = snap.pendingFluke ?? null;
        this.flukeCtrl.syncPending(snap.pendingFluke ?? null, snap.serverNow, Date.now());
        this.lastPreShotState = snap.state ? cloneGameState(snap.state) : null;
      },
      onPlayers: () => {},
      onSpectators: () => {},
      onFrame: (state: GameState) => {
        this.frameCount++;
        this.lastPreShotState = cloneGameState(state);
      },
      onShot: (seat: number, cmd: ShotCmd, result: ShotResult, shotMaintenance) => {
        this.lastShotDurationSec = result.duration;
        // Verify bit-exact local deterministic replay when we hold the exact pre-shot state
        if (this.lastPreShotState && this.lastPreShotState.shotNo === result.state.shotNo - 1) {
          const replayMatch = new Match(this.session.bestOf, 1, {
            variant: this.session.variant,
            playerCount: this.session.playerCount,
            tableTier: this.session.tableTier,
            setupMode: this.session.setupMode,
            seatBags: this.session.seatBags,
            seatMaintenance: this.session.seatMaintenance,
          });
          if (shotMaintenance) replayMatch.setSeatMaintenance(seat, shotMaintenance);
          const isBreak = this.lastPreShotState.shotNo === 0 && getVariant(this.session.variant).family !== 'snooker';
          const physics = replayMatch.resolvePhysicsFor(seat, isBreak);
          const world = World.forVariant(this.session.variant, this.session.tableTier);
          const started = startShot(world, this.lastPreShotState, cmd, physics);
          assert.ok(started, `${this.label}: local startShot failed for authoritative server shot`);
          world.simulate(MAX_SHOT_SECONDS);
          const localHash = world.hash();
          this.shotChecks.push({ seat, expectedHash: result.hash, localHash });
          assert.equal(
            localHash,
            result.hash,
            `${this.label}: local physics hash ${localHash} diverged from server hash ${result.hash}`,
          );
        }
        this.lastPreShotState = cloneGameState(result.state);
      },
      onUpdate: (state: GameState) => {
        this.lastPreShotState = cloneGameState(state);
      },
      onPose: () => {
        this.poseCount++;
      },
      onPresence: () => {
        this.presenceCount++;
      },
      onEmote: (ev) => {
        this.emotes.push(ev);
      },
      onFlukePending: (pending, serverNow) => {
        this.lastPendingFluke = pending;
        this.flukeCtrl.syncPending(pending, serverNow, Date.now());
      },
      onEtiquette: (ev) => {
        this.etiquetteEvents.push(ev);
      },
      onDisrupt: (ev) => {
        this.disruptions.push(ev);
      },
      onChalk: () => {
        if (this.session.state) this.lastPreShotState = cloneGameState(this.session.state);
      },
      onCardPlayed: (_seat, _cardId, state) => {
        this.lastPreShotState = cloneGameState(state);
      },
      onShotClock: (clk) => {
        this.lastShotClock = clk;
      },
      onReject: (state) => {
        this.rejectCount++;
        if (state) this.lastPreShotState = cloneGameState(state);
      },
      onError: (code) => {
        this.errors.push(code);
        if (code === 'disconnected' && this.connStatus === 'offline') {
          this.replaced = true;
        }
      },
      onConnection: (status) => {
        this.connStatus = status;
      },
    });
  }

  dispose(): void {
    this.disposed = true;
    this.session.dispose();
  }
}

function withSimulatedEnv<T>(
  t: TestContext,
  seed: number,
  serverSkewMs: number,
  fn: (network: SimulatedNetwork, getMatch: () => Match | null) => T,
): T {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: BASE_NOW });
  const prevWs = globalThis.WebSocket;
  const prevLocation = (globalThis as { location?: unknown }).location;
  const prevPerfDesc = Object.getOwnPropertyDescriptor(globalThis.performance, 'now');
  const prevPerfNow = globalThis.performance.now;

  let activeMatch: Match | null = null;
  const network = new SimulatedNetwork(t.mock.timers, seed, serverSkewMs, (m) => {
    activeMatch = m;
  });

  class BoundSimulatedWebSocket extends SimulatedWebSocket {
    constructor(url: string) {
      super(url, network);
    }
  }

  Object.defineProperty(globalThis, 'WebSocket', {
    value: BoundSimulatedWebSocket,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'location', {
    value: { protocol: 'http:', host: '127.0.0.1:8787' },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis.performance, 'now', {
    value: () => Date.now() - BASE_NOW,
    configurable: true,
    writable: true,
  });

  try {
    return fn(network, () => activeMatch);
  } finally {
    t.mock.timers.reset();
    Object.defineProperty(globalThis, 'WebSocket', { value: prevWs, configurable: true, writable: true });
    if (prevLocation === undefined) {
      delete (globalThis as { location?: unknown }).location;
    } else {
      Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true, writable: true });
    }
    if (prevPerfDesc) {
      Object.defineProperty(globalThis.performance, 'now', prevPerfDesc);
    } else {
      Object.defineProperty(globalThis.performance, 'now', {
        value: prevPerfNow,
        configurable: true,
        writable: true,
      });
    }
  }
}

function stateWorldHash(state: GameState, tableTier: TableTierId): number {
  const world = World.forVariant(state.variant, tableTier);
  world.setLayout(state.xz, state.on);
  return world.hash();
}

function makeDstShot(state: GameState, rng: () => number): ShotCmd {
  const spec = getVariant(state.variant);
  const cue = state.inHand ? defaultCuePlacement(state) : null;
  const cx = cue ? cue[0] : state.xz[CUE * 2];
  const cz = cue ? cue[1] : state.xz[CUE * 2 + 1];
  const targets = ballsOn(state);
  let dx = 1;
  let dz = 0.05;
  let nominated = -1;
  if (targets.length > 0) {
    const t = targets[Math.floor(rng() * targets.length)];
    dx = state.xz[t * 2] - cx;
    dz = state.xz[t * 2 + 1] - cz;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      dx /= len;
      dz /= len;
    }
    nominated = t;
  }
  const jitter = (rng() - 0.5) * 0.55;
  const c = Math.cos(jitter);
  const s = Math.sin(jitter);
  const rx = dx * c - dz * s;
  const rz = dx * s + dz * c;
  const speed = 0.8 + rng() * Math.min(2.6, spec.table.maxCueSpeed * 0.48);
  return strokeFor(state, rx, rz, speed, { cue, nominated, elevationOffset: 0.015 });
}

function samplePose(): Pose {
  return { m: 1, ex: -1.1, ey: 1.45, ez: 0.6, cx: -0.6, cz: 0.1, dx: 1, dz: 0, el: 0.05, oa: 0, ob: 0, pull: 0.05 };
}

function samplePresence(seq: number): SeatPresence {
  return {
    m: seq % 2 === 0 ? 'aiming' : 'feathering',
    x: -1.1,
    z: 0.5,
    yaw: 0.1,
    ey: 1.4,
    cx: -0.6,
    cz: 0.1,
    dx: 1,
    dz: 0,
    el: 0.05,
    oa: 0,
    ob: 0,
    pull: 0.04,
    seq,
  };
}

interface SeedScenario {
  readonly seed: number;
  readonly variant: GameVariant;
  readonly playerCount: number;
  readonly serverSkewMs: number;
  readonly shotClockSec: ShotClockSec;
  readonly tableTier: TableTierId;
}

const DST_SCENARIOS: readonly SeedScenario[] = [
  { seed: 101, variant: 'snooker', playerCount: 2, serverSkewMs: 5000, shotClockSec: 20, tableTier: 'club' },
  { seed: 202, variant: 'snooker', playerCount: 2, serverSkewMs: -5000, shotClockSec: 25, tableTier: 'pro' },
  { seed: 303, variant: 'chinese8', playerCount: 2, serverSkewMs: 3750, shotClockSec: 20, tableTier: 'tour' },
  { seed: 404, variant: 'chinese8', playerCount: 2, serverSkewMs: -4200, shotClockSec: 25, tableTier: 'club' },
  { seed: 505, variant: 'chase9', playerCount: 3, serverSkewMs: 5000, shotClockSec: 20, tableTier: 'club' },
  { seed: 606, variant: 'chase4', playerCount: 3, serverSkewMs: -5000, shotClockSec: 20, tableTier: 'tour' },
  { seed: 707, variant: 'cards', playerCount: 2, serverSkewMs: 2800, shotClockSec: 20, tableTier: 'club' },
  { seed: 808, variant: 'cards', playerCount: 2, serverSkewMs: -3100, shotClockSec: 25, tableTier: 'club' },
  { seed: 909, variant: 'chase6', playerCount: 3, serverSkewMs: 0, shotClockSec: 20, tableTier: 'club' },
  { seed: 1010, variant: 'snooker', playerCount: 2, serverSkewMs: 4950, shotClockSec: 20, tableTier: 'tour' },
];

test('DST: 10-seed deterministic network fault simulation converges identically across players & spectators', (t) => {
  for (const cfg of DST_SCENARIOS) {
    withSimulatedEnv(t, cfg.seed, cfg.serverSkewMs, (net, getMatch) => {
      const actionRng = makeSeededRng(cfg.seed * 7919);
      const players: TrackedClient[] = [];
      const spectators: TrackedClient[] = [];
      const allClients: TrackedClient[] = [];

      // 1. Host creates room
      const host = new TrackedClient(`s${cfg.seed}:P0`, {
        kind: 'create',
        name: 'Host',
        bestOf: 3,
        variant: cfg.variant,
        playerCount: cfg.playerCount,
        tableTier: cfg.tableTier,
        shotClockSec: cfg.shotClockSec,
      });
      players.push(host);
      allClients.push(host);
      net.quiesce(allClients);
      const code = host.session.code;
      assert.match(code, /^[A-HJ-NP-Z2-9]{5}$/, `seed ${cfg.seed}: room code must be issued`);

      // 2. Remaining players + initial spectator join
      for (let i = 1; i < cfg.playerCount; i++) {
        const guest = new TrackedClient(`s${cfg.seed}:P${i}`, {
          kind: 'join',
          name: `Guest${i}`,
          code,
        });
        players.push(guest);
        allClients.push(guest);
      }
      const spec1 = new TrackedClient(`s${cfg.seed}:Spec1`, {
        kind: 'spectate',
        name: 'Watcher1',
        code,
      });
      spectators.push(spec1);
      allClients.push(spec1);
      net.quiesce(allClients);

      const authMatch = getMatch();
      assert.ok(authMatch !== null, `seed ${cfg.seed}: match must start when all ${cfg.playerCount} seats join`);

      // Helper to verify every connected client matches server state & bit-exact world.hash()
      const assertConvergence = (phaseTag: string): void => {
        net.quiesce(allClients);
        const expectedState = authMatch.state;
        const expectedHash = stateWorldHash(expectedState, cfg.tableTier);
        for (const c of allClients) {
          if (c.disposed || c.replaced) continue;
          assert.ok(c.session.state !== null, `seed ${cfg.seed} (${phaseTag}): ${c.label} missing state`);
          assert.deepEqual(c.session.state, expectedState, `seed ${cfg.seed} (${phaseTag}): ${c.label} state diverged`);
          assert.equal(
            stateWorldHash(c.session.state, cfg.tableTier),
            expectedHash,
            `seed ${cfg.seed} (${phaseTag}): ${c.label} world.hash() diverged`,
          );
        }
      };

      assertConvergence('initial-start');

      // Verify rebased shotClock accuracy under +/- 5000ms server clock skew
      for (const p of players) {
        if (p.lastShotClock) {
          const rem = computeShotClockRemainingMs(p.lastShotClock, net.clientNow);
          assert.ok(
            rem !== null && rem > cfg.shotClockSec * 1000 - 1500 && rem <= cfg.shotClockSec * 1000 + 200,
            `seed ${cfg.seed}: clock-skew rebase failed for ${p.label} (skew=${cfg.serverSkewMs}, rem=${rem})`,
          );
        }
      }

      const playerForSeat = (seat: number): TrackedClient => {
        const found = players.find((p) => !p.disposed && !p.replaced && p.session.seat === seat);
        assert.ok(found, `seed ${cfg.seed}: missing active client for seat ${seat}`);
        return found;
      };

      // Verify seat assignment forms an exact bijection over 0..playerCount-1 even under concurrent joins
      const assignedSeats = new Set(players.map((p) => p.session.seat));
      assert.equal(assignedSeats.size, cfg.playerCount, `seed ${cfg.seed}: seats must be unique across players`);
      for (let s = 0; s < cfg.playerCount; s++) {
        assert.ok(assignedSeats.has(s), `seed ${cfg.seed}: seat ${s} must be assigned`);
      }

      // 3. Multi-step fault-injected gameplay
      let presenceSeq = 1;
      let totalShotsAccepted = 0;

      for (let step = 0; step < 5; step++) {
        // Advance just past any active busyUntil watch window before next legal action
        const waitMs = Math.max(
          250,
          Math.ceil(Math.max(...players.map((p) => p.lastShotDurationSec)) * 1000 * WATCH_FRACTION) + 350,
        );
        net.advance(waitMs);
        net.quiesce(allClients);

        if (authMatch.state.phase === 'over') {
          for (const p of players) {
            if (!p.disposed && !p.replaced) p.session.next();
          }
          net.quiesce(allClients);
          assertConvergence(`post-next-step-${step}`);
        }

        const turn = authMatch.state.turn;
        const activePlayer = playerForSeat(turn);
        const idleSeat = (turn + 1) % cfg.playerCount;
        const idlePlayer = playerForSeat(idleSeat);

        // Interleaved pose, presence, emote, chalk, card play, and disruption
        activePlayer.session.sendPose(samplePose());
        activePlayer.session.sendPresence(samplePresence(presenceSeq++));
        idlePlayer.session.sendEmote(step % 2 === 0 ? 'hurry' : 'applaud');
        activePlayer.session.chalk(0.25);
        idlePlayer.session.disrupt(step % 2 === 0 ? 'smoke' : 'chalk_dust');

        if (cfg.variant === 'cards' && authMatch.state.cardState) {
          const cs = authMatch.state.cardState;
          for (let s = 0; s < cfg.playerCount; s++) {
            const cardId = cs.hands[s].find((id) => canPlayCard(cs, s, turn, id));
            if (cardId) {
              playerForSeat(s).session.playCard(cardId);
              break;
            }
          }
        }

        // Let presence & card arrive before strike
        net.advance(180);

        // Active player strikes AND non-turn player races a stray out-of-turn shot (must be rejected cleanly)
        const preShotNo = authMatch.state.shotNo;
        const legalCmd = makeDstShot(authMatch.state, actionRng);
        activePlayer.session.shoot(legalCmd);
        idlePlayer.session.shoot(legalCmd);

        // Immediately race another shot during busyUntil from active player (must be rejected cleanly)
        net.advance(25);
        activePlayer.session.shoot(legalCmd);

        // Inject temporary network drop on a player mid-flight on step 1 -> tests auto-reconnect + rejoin
        if (step === 1) {
          const dropSeat = idleSeat;
          const dropLink = net.findActiveLinkForSeat(dropSeat);
          if (dropLink) net.faultDropLink(dropLink);
          const specLink = net.findActiveSpectatorLink();
          if (specLink) net.faultDropLink(specLink);
        }

        // Wait for packets & any reconnects to settle
        net.advance(1600);
        net.quiesce(allClients);

        if (authMatch.state.shotNo > preShotNo) totalShotsAccepted++;

        // Exercise snooker decide('putBack' | 'replace') if available
        if (cfg.variant === 'snooker' && authMatch.state.phase !== 'over') {
          const decideWaitMs = Math.max(
            250,
            Math.ceil(Math.max(...players.map((p) => p.lastShotDurationSec)) * 1000 * WATCH_FRACTION) + 350,
          );
          if (authMatch.state.missed && authMatch.state.snapshot) {
            net.advance(decideWaitMs);
            playerForSeat(authMatch.state.turn).session.decide('replace');
            net.quiesce(allClients);
          } else if (authMatch.state.canPutBack) {
            net.advance(decideWaitMs);
            playerForSeat(authMatch.state.turn).session.decide('putBack');
            net.quiesce(allClients);
          }
        }

        // Step 2: Spectator sends unauthorized seated commands directly on its link -> must NOT mutate state
        if (step === 2) {
          const stateBeforeHostileSpec = cloneGameState(authMatch.state);
          const specLink = net.findActiveSpectatorLink();
          assert.ok(specLink, `seed ${cfg.seed}: spectator link should be connected`);
          for (const hostile of [
            { t: 'shoot', cmd: legalCmd },
            { t: 'concede' },
            { t: 'next' },
            { t: 'decide', what: 'putBack' },
            { t: 'chalk', amount: 0.5 },
            { t: 'disrupt', kind: 'smoke' },
          ]) {
            net.sendClientToServer(specLink, JSON.stringify(hostile));
          }
          net.quiesce(allClients);
          assert.deepEqual(
            authMatch.state,
            stateBeforeHostileSpec,
            `seed ${cfg.seed}: spectator must never mutate authoritative match state`,
          );
        }

        // Step 3: Duplicate connection socket replacement (WS_CLOSE_REPLACED) + spectator join/leave
        if (step === 3) {
          const replaceSeat = 0;
          const seatToken = net.seatTokens.get(replaceSeat);
          assert.ok(seatToken, `seed ${cfg.seed}: seat 0 token must be captured`);
          const oldClient = playerForSeat(replaceSeat);
          const oldIdx = players.indexOf(oldClient);
          const replacement = new TrackedClient(`s${cfg.seed}:P0-rejoined`, {
            kind: 'rejoin',
            code,
            token: seatToken,
            name: 'Host',
          });
          players[oldIdx] = replacement;
          allClients.push(replacement);

          // Also join a second spectator and leave with the first spectator
          const spec2 = new TrackedClient(`s${cfg.seed}:Spec2`, {
            kind: 'spectate',
            name: 'Watcher2',
            code,
          });
          spectators.push(spec2);
          allClients.push(spec2);
          spec1.dispose();

          net.quiesce(allClients);
          assert.equal(oldClient.replaced, true, `seed ${cfg.seed}: replaced client must receive WS_CLOSE_REPLACED`);
          assert.equal(oldClient.connStatus, 'offline');
          assert.equal(replacement.session.seat, replaceSeat);
          assert.equal(replacement.session.role, 'player');
          assertConvergence('post-socket-replacement');
        }
      }

      assert.ok(totalShotsAccepted >= 3, `seed ${cfg.seed}: expected >= 3 accepted shots, got ${totalShotsAccepted}`);
      assert.ok(
        allClients.some((c) => c.shotChecks.length >= 2),
        `seed ${cfg.seed}: clients must verify local deterministic world.hash() on received shots`,
      );
      assert.ok(
        allClients.some((c) => c.rejectCount >= 1),
        `seed ${cfg.seed}: out-of-turn / busyUntil racing shots must produce authoritative rejects`,
      );
      assert.ok(
        allClients.some((c) => c.poseCount >= 1 && c.presenceCount >= 1 && c.emotes.length >= 1),
        `seed ${cfg.seed}: interleaved pose, presence, and emote traffic must be delivered`,
      );

      // 4. Exercise shotClock expiry deterministically using the client-rebased deadline (proves clock-skew accuracy!)
      if (authMatch.state.phase === 'over') {
        for (const p of players) p.session.next();
        net.quiesce(allClients);
      }
      const turnBeforeClock = authMatch.state.turn;
      const framesBeforeClock = authMatch.state.frames.slice();
      const activeBeforeClock = playerForSeat(turnBeforeClock);
      const clockWaitMs = activeBeforeClock.lastShotClock
        ? Math.max(800, Math.ceil(activeBeforeClock.lastShotClock.deadlineAt - net.clientNow) + 800)
        : cfg.shotClockSec * 1000 + Math.ceil(Math.max(...players.map((p) => p.lastShotDurationSec)) * 1000) + 1500;
      net.advance(clockWaitMs);
      net.quiesce(allClients);
      const clockChangedTurnOrFrame =
        authMatch.state.turn !== turnBeforeClock ||
        authMatch.state.phase === 'over' ||
        authMatch.state.frames.some((f, i) => f !== framesBeforeClock[i]);
      assert.ok(clockChangedTurnOrFrame, `seed ${cfg.seed}: shotClock expiry must transition turn or end frame`);
      assertConvergence('post-shot-clock-expiry');

      // 5. Concede + next -> verify busyUntil cleared & new frame is immediately playable (no deadlock)
      if (authMatch.state.phase !== 'over') {
        playerForSeat(authMatch.state.turn).session.concede();
        net.quiesce(allClients);
        assert.equal(authMatch.state.phase, 'over');
      }
      const frameBeforeNext = authMatch.state.frameNo;
      for (const p of players) p.session.next();
      net.quiesce(allClients);
      assert.ok(
        (authMatch.state.phase !== 'over' && authMatch.state.frameNo !== frameBeforeNext) ||
          authMatch.state.shotNo === 0,
        `seed ${cfg.seed}: next() must start a fresh active frame`,
      );
      // Shoot immediately after frame start without waiting — proves busyUntil was cleanly reset!
      const freshCmd = makeDstShot(authMatch.state, actionRng);
      playerForSeat(authMatch.state.turn).session.shoot(freshCmd);
      net.quiesce(allClients);
      assert.equal(authMatch.state.shotNo, 1, `seed ${cfg.seed}: room must not be busyUntil-deadlocked after next()`);
      assertConvergence('post-frame-reset-and-shot');

      // Verify seat authority never leaked across all active clients (exact 1-to-1 seat ownership)
      const finalSeats = new Set<number>();
      for (const p of players) {
        assert.equal(p.session.role, 'player');
        assert.ok(p.session.seat !== null && p.session.seat >= 0 && p.session.seat < cfg.playerCount);
        finalSeats.add(p.session.seat);
      }
      assert.equal(finalSeats.size, cfg.playerCount, `seed ${cfg.seed}: seat authority must remain 1-to-1`);
      for (const sp of spectators) {
        if (!sp.disposed) {
          assert.equal(sp.session.role, 'spectator');
          assert.equal(sp.session.seat, null);
        }
      }

      // 6. Clean disconnect & Lobby.sweep() eviction of idle room
      for (const c of allClients) {
        if (!c.disposed) c.dispose();
      }
      net.advance(500);
      assert.equal(net.lobby.roomCount, 1, 'room persists until ROOM_TTL_MS elapses');
      net.advance(ROOM_TTL_MS + 1000);
      net.lobby.sweep();
      assert.equal(net.lobby.roomCount, 0, `seed ${cfg.seed}: idle room must be swept cleanly`);
    });
  }
});

test('DST: flukeWindow apology and timeout converge cleanly across +/-5000ms clock skew, reconnect, and spectators', (t) => {
  for (const skewMs of [5000, -5000]) {
    withSimulatedEnv(t, 4444 + (skewMs > 0 ? 1 : 2), skewMs, (net, getMatch) => {
      const p0 = new TrackedClient('P0', {
        kind: 'create',
        name: 'Striker',
        bestOf: 3,
        variant: 'snooker',
        shotClockSec: 35,
      });
      net.quiesce([p0]);
      const code = p0.session.code;

      const p1 = new TrackedClient('P1', { kind: 'join', name: 'Opponent', code });
      const spec = new TrackedClient('Spec', { kind: 'spectate', name: 'Viewer', code });
      const clients = [p0, p1, spec];
      net.quiesce(clients);

      const authMatch = getMatch();
      assert.ok(authMatch !== null);

      // Arrange deterministic miscue_pot fluke layout via sanctioned LobbyHooks.createMatch seam
      const setupFlukeLayout = (): GameState => {
        const s = sparseSnooker([
          [CUE, 0, HW - 0.16],
          [1, 0, HW - 0.05],
          [BLACK, -0.8, -0.5],
        ]);
        s.chalk = [0, 0];
        s.turn = 0;
        authMatch.state = s;
        return s;
      };

      // Path A: Fluke -> disconnect/rejoin during window -> apologize -> acknowledged across all clients
      const layout1 = setupFlukeLayout();
      p0.lastPreShotState = cloneGameState(layout1);
      p1.lastPreShotState = cloneGameState(layout1);
      spec.lastPreShotState = cloneGameState(layout1);
      p0.session.shoot(strokeFor(layout1, 0, 1, 2.0, { oa: 0, ob: -0.45 }));
      net.quiesce(clients);

      assert.ok(p0.lastPendingFluke !== null, `skew=${skewMs}: fluke shot must open pendingFluke`);
      assert.equal(p0.lastPendingFluke.reason, 'miscue_pot');

      // Drop P0 link mid-window so P0 reconnects via rejoin and rebases pendingFluke from room snapshot
      const p0Link = net.findActiveLinkForSeat(0);
      assert.ok(p0Link);
      net.faultDropLink(p0Link);
      net.quiesce(clients);

      assert.equal(
        p0.flukeCtrl.isLocalPending(0, net.clientNow),
        true,
        `skew=${skewMs}: FlukeApologyController must track pending fluke after rejoin under skew`,
      );
      // Advance right past shot playback buffer so the prompt window opens cleanly under +/-5000ms skew
      const msUntilOpen = Math.max(0, (p0.lastPendingFluke?.openedAt ?? net.serverNow) - net.serverNow) + 300;
      net.advance(msUntilOpen);
      const flukeView = p0.flukeCtrl.getView(0, net.clientNow);
      assert.ok(
        flukeView !== null,
        `skew=${skewMs}: FlukeApologyController prompt must open after playback under skew`,
      );
      assert.ok(
        flukeView.remainingMs >= FLUKE_ACK_WINDOW_MS - 1000 && flukeView.remainingMs <= FLUKE_ACK_WINDOW_MS,
        `skew=${skewMs}: rebased remainingMs out of bounds (${flukeView.remainingMs} vs window ${FLUKE_ACK_WINDOW_MS})`,
      );

      // Offender apologizes before deadline
      p0.session.sendEmote('apologize');
      net.quiesce(clients);

      for (const c of clients) {
        assert.equal(c.etiquetteEvents.length, 1, `skew=${skewMs}: ${c.label} must receive acknowledged etiquette`);
        assert.equal(c.etiquetteEvents[0].kind, 'acknowledged');
        assert.equal(c.lastPendingFluke, null);
      }

      // Path B: Fluke -> offender ignores until deadline expires -> lobby.tick() emits snubbed to all
      net.advance(6000);
      const layout2 = setupFlukeLayout();
      p0.lastPreShotState = cloneGameState(layout2);
      p1.lastPreShotState = cloneGameState(layout2);
      spec.lastPreShotState = cloneGameState(layout2);
      p0.session.shoot(strokeFor(layout2, 0, 1, 2.0, { oa: 0, ob: -0.45 }));
      net.quiesce(clients);
      assert.ok(p0.lastPendingFluke !== null);

      // Advance well past playback buffer + FLUKE_ACK_WINDOW_MS (12s)
      net.advance(20_000);
      net.quiesce(clients);

      for (const c of clients) {
        assert.equal(
          c.etiquetteEvents.length,
          2,
          `skew=${skewMs}: ${c.label} must receive snubbed etiquette on timeout`,
        );
        assert.equal(c.etiquetteEvents[1].kind, 'snubbed');
        assert.equal(c.lastPendingFluke, null);
      }

      for (const c of clients) c.dispose();
      net.advance(ROOM_TTL_MS + 1000);
      net.lobby.sweep();
      assert.equal(net.lobby.roomCount, 0);
    });
  }
});

test('DST: duplicate socket replacement storm & Lobby.sweep eviction of lingering spectator', (t) => {
  withSimulatedEnv(t, 9999, -2500, (net, getMatch) => {
    const p0 = new TrackedClient('P0-orig', { kind: 'create', name: 'Alpha', bestOf: 1, variant: 'chinese8' });
    net.quiesce([p0]);
    const code = p0.session.code;

    const p1 = new TrackedClient('P1', { kind: 'join', name: 'Beta', code });
    const spec = new TrackedClient('Spec', { kind: 'spectate', name: 'Lingerer', code });
    const all: TrackedClient[] = [p0, p1, spec];
    net.quiesce(all);

    const authMatch = getMatch();
    assert.ok(authMatch !== null);

    const token0 = net.seatTokens.get(0);
    assert.ok(token0);

    // Two replacement tabs rapidly rejoin seat 0 back-to-back
    const p0Tab2 = new TrackedClient('P0-tab2', { kind: 'rejoin', code, token: token0, name: 'Alpha' });
    all.push(p0Tab2);
    net.advance(40);
    const p0Tab3 = new TrackedClient('P0-tab3', { kind: 'rejoin', code, token: token0, name: 'Alpha' });
    all.push(p0Tab3);
    net.quiesce(all);

    // Exactly one of the tabs owns seat 0 and the superseded ones were cleanly terminated (no reconnect storm)
    const liveP0Tabs = [p0, p0Tab2, p0Tab3].filter((c) => !c.replaced && c.connStatus === 'connected');
    assert.equal(liveP0Tabs.length, 1, 'seat exclusivity: exactly one socket must remain connected for seat 0');
    assert.equal(liveP0Tabs[0].session.seat, 0);
    assert.deepEqual(liveP0Tabs[0].session.state, authMatch.state);
    assert.deepEqual(p1.session.state, authMatch.state);
    assert.deepEqual(spec.session.state, authMatch.state);

    // Drop all players while spectator stays connected; sweep after ROOM_TTL_MS must evict room & notify spectator
    for (const c of [p0, p0Tab2, p0Tab3, p1]) {
      if (!c.disposed) c.dispose();
    }
    net.advance(500);
    assert.equal(net.lobby.roomCount, 1);

    net.advance(ROOM_TTL_MS + 1000);
    net.lobby.sweep();
    net.advance(500);

    assert.equal(net.lobby.roomCount, 0, 'idle room with only spectator must be swept after ROOM_TTL_MS');
    assert.ok(spec.errors.includes('noRoom'), 'lingering spectator must be notified with noRoom on room sweep');
    spec.dispose();
  });
});
