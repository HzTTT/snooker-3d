import { canPlayCard } from '../../shared/cards.ts';
import { CHALK_AI_THRESHOLD, CHALK_INITIAL } from '../../shared/chalk.ts';
import {
  DEFAULT_CUE_BAG,
  FULL_CUE_MAINTENANCE,
  normalizeMaintenanceState,
} from '../../shared/equipment.ts';
import type {
  CueBagSpec,
  CueMaintenanceState,
  SetupMode,
  TableTierId,
} from '../../shared/equipment.ts';
import { Match } from '../../shared/match.ts';
import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import type { HandicapPlan } from '../../shared/progression.ts';
import { PROTOCOL, WS_CLOSE_REPLACED } from '../../shared/protocol.ts';
import type { ClientMsg, PlayerInfo, Pose, RoomError, RoomRole, ServerMsg, SpectatorInfo } from '../../shared/protocol.ts';
import type { Call, GameState } from '../../shared/rules.ts';
import { getVariant } from '../../shared/variants.ts';
import type { GameVariant } from '../../shared/variants.ts';
import { chooseAiDecision, chooseAiShot, createDrillState } from './ai.ts';
import type { AiDifficulty, GameMode, PracticeDrill } from './types.ts';

export interface RoomSnapshot {
  code: string;
  role: RoomRole;
  seat: number | null;
  bestOf: number;
  variant: GameVariant;
  playerCount: number;
  tableTier: TableTierId;
  setupMode: SetupMode;
  handicap: boolean;
  handicapPlan: HandicapPlan | null;
  seatBags: CueBagSpec[];
  seatMaintenance: CueMaintenanceState[];
  players: PlayerInfo[];
  spectators: SpectatorInfo[];
  state: GameState | null;
}

export interface SessionCallbacks {
  onRoom(room: RoomSnapshot): void;
  onPlayers(players: PlayerInfo[]): void;
  onSpectators?(spectators: SpectatorInfo[]): void;
  onFrame(state: GameState): void;
  onShot(seat: number, cmd: ShotCmd, result: ShotResult, shotMaintenance?: CueMaintenanceState): void;
  onUpdate(state: GameState, calls: Call[]): void;
  onPose(pose: Pose, seat?: number): void;
  onChalk?(seat: number, chalk: number): void;
  onCardPlayed?(seat: number, cardId: string, state: GameState): void;
  onReject(state: GameState | null): void;
  onError(code: RoomError | 'disconnected'): void;
  onConnection?(status: 'connected' | 'connecting' | 'offline', rttMs: number): void;
}

export interface GameSession {
  readonly mode: GameMode;
  readonly role: RoomRole;
  readonly seat: number | null;
  readonly bestOf: number;
  readonly variant: GameVariant;
  readonly playerCount: number;
  readonly tableTier: TableTierId;
  readonly setupMode: SetupMode;
  readonly seatBags: readonly CueBagSpec[];
  readonly seatMaintenance: readonly CueMaintenanceState[];
  readonly handicapPlan: HandicapPlan | null;
  readonly players: PlayerInfo[];
  readonly spectators: SpectatorInfo[];
  readonly state: GameState | null;
  shoot(cmd: ShotCmd): void;
  decide(what: 'putBack' | 'replace'): void;
  concede(): void;
  next(): void;
  chalk(amount: number): void;
  playCard?(cardId: string): void;
  sendPose(pose: Pose): void;
  setSeatMaintenance?(seat: number, maintenance: CueMaintenanceState): void;
  onShotPlaybackDone?(): void;
  undo?(): boolean;
  rerack?(drill: PracticeDrill): void;
  replaceState?(state: GameState): void;
  dispose(): void;
}

export interface LocalSessionOptions {
  variant?: GameVariant;
  playerCount?: number;
  tableTier?: TableTierId;
  setupMode?: SetupMode;
  seatBags?: readonly CueBagSpec[];
  seatMaintenance?: readonly CueMaintenanceState[];
  initialState?: GameState;
  opponentNames?: readonly string[];
  customModeTag?: string;
}

function cloneState(s: GameState): GameState {
  return {
    ...s,
    xz: s.xz.slice(),
    on: s.on.slice(),
    scores: s.scores.slice(),
    frames: s.frames.slice(),
    suits: s.suits.slice(),
    consecFouls: s.consecFouls.slice(),
    lastDeltas: s.lastDeltas.slice(),
    chalk: s.chalk.slice(),
    snapshot: s.snapshot
      ? { ...s.snapshot, xz: s.snapshot.xz.slice(), on: s.snapshot.on.slice(), chalk: s.snapshot.chalk.slice() }
      : null,
    ...(s.cardState
      ? {
          cardState: {
            ...s.cardState,
            deck: s.cardState.deck.slice(),
            discard: s.cardState.discard.slice(),
            hands: s.cardState.hands.map((h) => h.slice()),
            playedThisShot: s.cardState.playedThisShot.map((p) => ({
              ...p,
              ...(p.overrideModifiers ? { overrideModifiers: { ...p.overrideModifiers } } : {}),
            })),
            activeField: s.cardState.activeField ? { ...s.cardState.activeField } : null,
            pendingModifiers: { ...s.cardState.pendingModifiers },
          },
        }
      : {}),
  };
}

const AI_NAMES: Record<AiDifficulty, readonly [string, string]> = {
  club: ['Club Rival', 'Club Ace'],
  county: ['County Pro', 'Tour Pro'],
  pro: ['Crucible Master', 'Grand Master'],
};

export class LocalSession implements GameSession {
  readonly mode: 'practice' | 'ai';
  readonly role: RoomRole = 'player';
  readonly seat = 0;
  readonly bestOf: number;
  readonly variant: GameVariant;
  readonly playerCount: number;
  readonly tableTier: TableTierId;
  readonly setupMode: SetupMode;
  readonly seatBags: readonly CueBagSpec[];
  readonly seatMaintenance: CueMaintenanceState[];
  readonly handicapPlan: HandicapPlan | null = null;
  readonly customModeTag: string | null;
  players: PlayerInfo[];
  readonly spectators: SpectatorInfo[] = [];
  state: GameState;

  private readonly cb: SessionCallbacks;
  private readonly match: Match;
  private readonly difficulty: AiDifficulty;
  private drill: PracticeDrill;
  private readonly undoStack: GameState[] = [];
  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  private aiPoseTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(
    mode: 'practice' | 'ai',
    playerName: string,
    bestOf: number,
    difficulty: AiDifficulty,
    drill: PracticeDrill,
    cb: SessionCallbacks,
    options?: LocalSessionOptions,
  ) {
    this.mode = mode;
    this.bestOf = bestOf;
    this.difficulty = difficulty;
    this.drill = drill;
    this.cb = cb;

    const variant: GameVariant = options?.variant ?? options?.initialState?.variant ?? 'snooker';
    const spec = getVariant(variant);
    const playerCount = options?.playerCount ?? options?.initialState?.playerCount ?? spec.defaultPlayers;
    this.variant = variant;
    this.playerCount = playerCount;
    this.tableTier = options?.tableTier ?? 'club';
    this.setupMode = options?.setupMode ?? 'fixed';
    this.seatBags = Array.from({ length: playerCount }, (_, i) =>
      options?.seatBags?.[i] ? { ...options.seatBags[i] } : { ...DEFAULT_CUE_BAG },
    );
    this.seatMaintenance = Array.from({ length: playerCount }, (_, i) => ({
      ...normalizeMaintenanceState(options?.seatMaintenance?.[i] ?? FULL_CUE_MAINTENANCE),
    }));
    this.customModeTag = options?.customModeTag ?? null;

    const seed = Math.floor(Math.random() * 0xffffffff);
    this.match = new Match(bestOf, seed, {
      variant,
      playerCount,
      tableTier: this.tableTier,
      setupMode: this.setupMode,
      seatBags: this.seatBags,
      seatMaintenance: this.seatMaintenance,
    });
    if (options?.initialState) {
      this.match.state = cloneState(options.initialState);
    } else if (mode === 'practice') {
      this.match.state = createDrillState(drill, seed, variant, playerCount);
    } else {
      this.match.state.turn = 0;
    }
    this.state = cloneState(this.match.state);

    const players: PlayerInfo[] = [
      { name: playerName || 'Player', online: true, ready: false },
    ];
    for (let i = 1; i < playerCount; i++) {
      const customOpponent = options?.opponentNames?.[i - 1]?.trim();
      if (customOpponent) {
        players.push({
          name: customOpponent,
          online: true,
          ready: false,
        });
      } else if (mode === 'practice') {
        players.push({
          name: playerCount === 2 ? 'Practice' : `Practice ${i}`,
          online: true,
          ready: false,
        });
      } else {
        const names = AI_NAMES[difficulty];
        players.push({
          name: names[i - 1] ?? `${names[0]} ${i}`,
          online: true,
          ready: false,
        });
      }
    }
    this.players = players;

    this.cb.onRoom({
      code: this.customModeTag ?? (mode === 'practice' ? 'PRACTICE' : 'VS-AI'),
      role: this.role,
      seat: 0,
      bestOf,
      variant: this.variant,
      playerCount: this.playerCount,
      tableTier: this.tableTier,
      setupMode: this.setupMode,
      handicap: false,
      handicapPlan: null,
      seatBags: this.seatBags.map((b) => ({ ...b })),
      seatMaintenance: this.seatMaintenance.map((m) => ({ ...m })),
      players: this.players,
      spectators: this.spectators,
      state: this.state,
    });
  }

  setSeatMaintenance(seat: number, maintenance: CueMaintenanceState): void {
    if (seat < 0 || seat >= this.playerCount) return;
    const normalized = { ...normalizeMaintenanceState(maintenance) };
    this.seatMaintenance[seat] = normalized;
    this.match.setSeatMaintenance(seat, normalized);
  }

  shoot(cmd: ShotCmd): void {
    if (this.disposed) return;
    if (this.mode === 'ai' && this.match.state.turn !== this.seat) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    const pre = cloneState(this.match.state);
    const striker = this.match.state.turn;
    const usedMaintenance = { ...(this.seatMaintenance[striker] ?? FULL_CUE_MAINTENANCE) };
    const res = this.match.shoot(striker, cmd);
    if (!res) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    if (this.mode === 'practice' && this.customModeTag === null) {
      this.undoStack.push(pre);
      if (this.undoStack.length > 40) this.undoStack.shift();
      if (res.state.phase !== 'over') {
        res.state.turn = 0;
        res.state.canPutBack = false;
        res.state.missed = false;
        this.match.state = cloneState(res.state);
      }
    }
    this.state = cloneState(res.state);
    this.cb.onShot(striker, cmd, { ...res, state: this.state }, usedMaintenance);
  }

  decide(what: 'putBack' | 'replace'): void {
    if (this.disposed || this.mode !== 'ai') return;
    const ruling = this.match.decide(this.seat, what);
    if (!ruling) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    this.state = cloneState(ruling.state);
    this.cb.onUpdate(this.state, ruling.calls);
    if (this.state.turn !== this.seat && this.state.phase !== 'over') {
      this.scheduleAiTurn();
    }
  }

  concede(): void {
    if (this.disposed) return;
    this.clearAiTimers();
    const ruling = this.match.concede(this.seat);
    if (!ruling) return;
    this.state = cloneState(ruling.state);
    this.cb.onUpdate(this.state, ruling.calls);
  }

  next(): void {
    if (this.disposed) return;
    this.clearAiTimers();
    if (this.mode === 'practice') {
      if (this.customModeTag === null) this.rerack(this.drill);
      return;
    }
    const nextState = this.match.next();
    if (!nextState) return;
    this.state = cloneState(nextState);
    this.cb.onFrame(this.state);
    if (this.mode === 'ai' && this.state.phase !== 'over' && this.state.turn !== this.seat) {
      this.scheduleAiTurn();
    }
  }

  chalk(amount: number): void {
    if (this.disposed) return;
    const next = this.match.chalk(this.seat, amount);
    if (next === null) return;
    this.state = cloneState(this.match.state);
    this.cb.onChalk?.(this.seat, next);
  }

  playCard(cardId: string): void {
    if (this.disposed) return;
    const seat = this.mode === 'practice' ? this.match.state.turn : this.seat;
    const res = this.match.playCard(seat, cardId);
    if (!res) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    this.state = cloneState(res.state);
    this.cb.onCardPlayed?.(seat, cardId, this.state);
  }

  sendPose(_pose: Pose): void {
    return;
  }

  onShotPlaybackDone(): void {
    if (this.disposed || this.mode !== 'ai') return;
    if (this.state.phase !== 'over' && this.state.turn !== this.seat) {
      this.scheduleAiTurn();
    }
  }

  undo(): boolean {
    if (this.mode !== 'practice' || this.customModeTag !== null || this.undoStack.length === 0) return false;
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.match.state = cloneState(prev);
    this.state = cloneState(prev);
    this.cb.onFrame(this.state);
    return true;
  }

  rerack(drill: PracticeDrill): void {
    if (this.mode !== 'practice') return;
    this.drill = drill;
    this.undoStack.length = 0;
    const seed = Math.floor(Math.random() * 0xffffffff);
    const fresh = createDrillState(drill, seed, this.variant, this.playerCount);
    this.match.state = cloneState(fresh);
    this.state = cloneState(fresh);
    this.cb.onFrame(this.state);
  }

  replaceState(state: GameState): void {
    if (this.disposed) return;
    this.clearAiTimers();
    this.undoStack.length = 0;
    const fresh = cloneState(state);
    this.match.state = cloneState(fresh);
    this.state = fresh;
    this.cb.onFrame(cloneState(fresh));
  }

  setCustomState(state: GameState): void {
    this.replaceState(state);
  }

  dispose(): void {
    this.disposed = true;
    this.clearAiTimers();
  }

  private clearAiTimers(): void {
    if (this.aiTimer !== null) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
    if (this.aiPoseTimer !== null) {
      clearInterval(this.aiPoseTimer);
      this.aiPoseTimer = null;
    }
  }

  private scheduleAiTurn(): void {
    this.clearAiTimers();
    this.aiTimer = setTimeout(() => {
      if (this.disposed || this.match.state.phase === 'over' || this.match.state.turn === this.seat) return;
      const activeSeat = this.match.state.turn;

      if (this.match.state.canPutBack) {
        const decision = chooseAiDecision(this.match.state, this.difficulty);
        if (decision === 'putBack' || decision === 'replace') {
          const ruling = this.match.decide(activeSeat, decision);
          if (ruling) {
            this.state = cloneState(ruling.state);
            this.cb.onUpdate(this.state, ruling.calls);
            if (this.state.phase !== 'over' && this.state.turn !== this.seat) {
              this.scheduleAiTurn();
            }
            return;
          }
        }
      }

      if ((this.match.state.chalk[activeSeat] ?? CHALK_INITIAL) < CHALK_AI_THRESHOLD) {
        const next = this.match.chalk(activeSeat, 1);
        if (next !== null) {
          this.state = cloneState(this.match.state);
          this.cb.onChalk?.(activeSeat, next);
        }
      }

      if (this.match.state.variant === 'cards' && this.match.state.cardState) {
        const cs = this.match.state.cardState;
        const hand = cs.hands[activeSeat] ?? [];
        const playable = hand.find((id) => canPlayCard(cs, activeSeat, this.match.state.turn, id));
        if (playable) {
          const played = this.match.playCard(activeSeat, playable);
          if (played) {
            this.state = cloneState(played.state);
            this.cb.onCardPlayed?.(activeSeat, playable, this.state);
          }
        }
      }

      const cmd = chooseAiShot(this.match.state, this.difficulty);
      const cx = this.match.state.inHand && cmd.cue ? cmd.cue[0] : this.match.state.xz[0];
      const cz = this.match.state.inHand && cmd.cue ? cmd.cue[1] : this.match.state.xz[1];
      const el = Math.atan2(cmd.shot.es, cmd.shot.ec);

      let step = 0;
      const totalSteps = 12;
      this.aiPoseTimer = setInterval(() => {
        if (this.disposed) {
          this.clearAiTimers();
          return;
        }
        step++;
        const frac = step / totalSteps;
        const pull = frac < 0.7 ? 0.02 + 0.025 * Math.sin(frac * Math.PI * 3) : 0.02 + ((frac - 0.7) / 0.3) * Math.min(0.28, cmd.shot.speed * 0.06);
        this.cb.onPose(
          {
            m: 1,
            ex: cx - cmd.shot.dx * 1.15,
            ey: 0.34,
            ez: cz - cmd.shot.dz * 1.15,
            cx,
            cz,
            dx: cmd.shot.dx,
            dz: cmd.shot.dz,
            el,
            oa: cmd.shot.oa,
            ob: cmd.shot.ob,
            pull,
          },
          activeSeat,
        );
        if (step >= totalSteps) {
          this.clearAiTimers();
          if (this.disposed || this.match.state.phase === 'over' || this.match.state.turn !== activeSeat) return;
          const usedMaintenance = { ...(this.seatMaintenance[activeSeat] ?? FULL_CUE_MAINTENANCE) };
          const res = this.match.shoot(activeSeat, cmd);
          if (res) {
            this.state = cloneState(res.state);
            this.cb.onShot(activeSeat, cmd, { ...res, state: this.state }, usedMaintenance);
          }
        }
      }, 65);
    }, 480);
  }
}

const SESSION_KEY = 'snooker_online_seat';

interface StoredSeat {
  code: string;
  token: string;
  name: string;
}

export function loadSavedOnlineSeat(): StoredSeat | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const rec = parsed as Record<string, unknown>;
    if (typeof rec.code === 'string' && typeof rec.token === 'string' && typeof rec.name === 'string') {
      return { code: rec.code, token: rec.token, name: rec.name };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearSavedOnlineSeat(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    return;
  }
}

export type OnlineConnectAction =
  | {
      kind: 'create';
      name: string;
      bestOf: number;
      variant?: GameVariant;
      playerCount?: number;
      tableTier?: TableTierId;
      setupMode?: SetupMode;
      handicap?: boolean;
      cueBag?: CueBagSpec;
    }
  | { kind: 'join'; name: string; code: string; cueBag?: CueBagSpec }
  | { kind: 'spectate'; name: string; code: string }
  | { kind: 'rejoin'; code: string; token: string; name?: string };

export class OnlineSession implements GameSession {
  readonly mode = 'online' as const;
  role: RoomRole;
  seat: number | null;
  bestOf = 3;
  variant: GameVariant = 'snooker';
  playerCount = 2;
  tableTier: TableTierId = 'club';
  setupMode: SetupMode = 'fixed';
  handicap = false;
  handicapPlan: HandicapPlan | null = null;
  seatBags: CueBagSpec[] = [{ ...DEFAULT_CUE_BAG }, { ...DEFAULT_CUE_BAG }];
  seatMaintenance: CueMaintenanceState[] = [{ ...FULL_CUE_MAINTENANCE }, { ...FULL_CUE_MAINTENANCE }];
  players: PlayerInfo[] = [];
  spectators: SpectatorInfo[] = [];
  state: GameState | null = null;
  code = '';

  private readonly cb: SessionCallbacks;
  private ws: WebSocket | null = null;
  private token = '';
  private playerName = '';
  private lastPoseAt = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private disposed = false;
  private replaced = false;
  private rttMs = 0;

  constructor(action: OnlineConnectAction, cb: SessionCallbacks) {
    this.cb = cb;
    this.playerName = action.name ?? '';
    this.role = action.kind === 'spectate' ? 'spectator' : 'player';
    this.seat = action.kind === 'spectate' ? null : 0;
    if (action.kind === 'create') {
      this.variant = action.variant ?? 'snooker';
      this.playerCount = action.playerCount ?? getVariant(this.variant).defaultPlayers;
      this.tableTier = action.tableTier ?? 'club';
      this.setupMode = action.setupMode ?? 'fixed';
      this.handicap = action.handicap === true;
      this.seatBags = Array.from({ length: this.playerCount }, (_, i) =>
        i === 0 && action.cueBag ? { ...action.cueBag } : { ...DEFAULT_CUE_BAG },
      );
      this.seatMaintenance = Array.from({ length: this.playerCount }, () => ({ ...FULL_CUE_MAINTENANCE }));
    }
    this.connect(action);
  }

  shoot(cmd: ShotCmd): void {
    if (this.role !== 'player') return;
    this.send({ t: 'shoot', cmd });
  }

  decide(what: 'putBack' | 'replace'): void {
    if (this.role !== 'player') return;
    this.send({ t: 'decide', what });
  }

  concede(): void {
    if (this.role !== 'player') return;
    this.send({ t: 'concede' });
  }

  next(): void {
    if (this.role !== 'player') return;
    this.send({ t: 'next' });
  }

  chalk(amount: number): void {
    if (this.role !== 'player') return;
    this.send({ t: 'chalk', amount });
  }

  playCard(cardId: string): void {
    if (this.role !== 'player') return;
    this.send({ t: 'play_card', cardId });
  }

  sendPose(pose: Pose): void {
    if (this.role !== 'player') return;
    const now = performance.now();
    if (now - this.lastPoseAt < 65) return;
    this.lastPoseAt = now;
    this.send({ t: 'pose', p: pose });
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
    this.ws?.close(1000, 'leave');
    this.ws = null;
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private connect(action: OnlineConnectAction): void {
    if (this.disposed) return;
    this.cb.onConnection?.('connecting', this.rttMs);
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.disposed) return;
      this.reconnectAttempt = 0;
      this.cb.onConnection?.('connected', this.rttMs);
      if (action.kind === 'create') {
        this.send({
          t: 'create',
          v: PROTOCOL,
          name: action.name,
          bestOf: action.bestOf,
          variant: action.variant,
          playerCount: action.playerCount,
          tableTier: action.tableTier,
          setupMode: action.setupMode,
          handicap: action.handicap,
          cueBag: action.cueBag,
        });
      } else if (action.kind === 'join') {
        this.send({
          t: 'join',
          v: PROTOCOL,
          name: action.name,
          code: action.code,
          cueBag: action.cueBag,
        });
      } else if (action.kind === 'spectate') {
        this.send({ t: 'spectate', v: PROTOCOL, name: action.name, code: action.code });
      } else {
        this.send({ t: 'rejoin', v: PROTOCOL, code: action.code, token: action.token });
      }
      this.pingTimer = setInterval(() => {
        this.send({ t: 'ping', ts: Date.now() });
      }, 10_000);
    });

    ws.addEventListener('message', (ev) => {
      if (this.disposed || typeof ev.data !== 'string') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (typeof parsed !== 'object' || parsed === null) return;
      const msg = parsed as ServerMsg;
      this.handleMessage(msg);
    });

    ws.addEventListener('close', (ev) => {
      this.clearTimers();
      if (this.disposed) return;
      if (ev.code === WS_CLOSE_REPLACED) {
        this.replaced = true;
        if (this.role === 'player') clearSavedOnlineSeat();
        this.cb.onConnection?.('offline', 0);
        this.cb.onError('disconnected');
        return;
      }
      this.cb.onConnection?.('offline', this.rttMs);
      if (this.role === 'player' && this.code && this.token && !this.replaced) {
        const delay = Math.min(8000, 600 * 2 ** this.reconnectAttempt);
        this.reconnectAttempt++;
        this.reconnectTimer = setTimeout(() => {
          this.connect({ kind: 'rejoin', code: this.code, token: this.token, name: this.playerName });
        }, delay);
      } else if (this.role === 'spectator' && this.code && !this.replaced) {
        const delay = Math.min(8000, 600 * 2 ** this.reconnectAttempt);
        this.reconnectAttempt++;
        this.reconnectTimer = setTimeout(() => {
          this.connect({ kind: 'spectate', code: this.code, name: this.playerName });
        }, delay);
      } else {
        this.cb.onError('disconnected');
      }
    });
  }

  private handleMessage(msg: ServerMsg): void {
    switch (msg.t) {
      case 'room':
        this.code = msg.code;
        this.role = msg.role;
        this.seat = msg.seat;
        this.token = msg.role === 'player' ? msg.token : '';
        this.bestOf = msg.bestOf;
        this.variant = msg.variant;
        this.playerCount = msg.playerCount;
        this.tableTier = msg.tableTier ?? 'club';
        this.setupMode = msg.setupMode ?? 'fixed';
        this.handicap = msg.handicap ?? false;
        this.handicapPlan = msg.handicapPlan ?? null;
        this.seatBags = Array.isArray(msg.seatBags)
          ? msg.seatBags.map((b) => ({ ...b }))
          : Array.from({ length: msg.playerCount }, () => ({ ...DEFAULT_CUE_BAG }));
        this.seatMaintenance = Array.isArray(msg.seatMaintenance)
          ? msg.seatMaintenance.map((m) => ({ ...normalizeMaintenanceState(m) }))
          : Array.from({ length: msg.playerCount }, () => ({ ...FULL_CUE_MAINTENANCE }));
        this.players = msg.players;
        this.spectators = msg.spectators;
        this.state = msg.state;
        if (msg.role === 'player') {
          try {
            sessionStorage.setItem(
              SESSION_KEY,
              JSON.stringify({ code: msg.code, token: msg.token, name: this.playerName }),
            );
          } catch {
            void 0;
          }
        }
        this.cb.onRoom({
          code: msg.code,
          role: msg.role,
          seat: msg.seat,
          bestOf: msg.bestOf,
          variant: msg.variant,
          playerCount: msg.playerCount,
          tableTier: this.tableTier,
          setupMode: this.setupMode,
          handicap: this.handicap,
          handicapPlan: this.handicapPlan,
          seatBags: this.seatBags.map((b) => ({ ...b })),
          seatMaintenance: this.seatMaintenance.map((m) => ({ ...m })),
          players: msg.players,
          spectators: msg.spectators,
          state: msg.state,
        });
        return;
      case 'players':
        this.players = msg.players;
        this.cb.onPlayers(msg.players);
        return;
      case 'spectators':
        this.spectators = msg.spectators;
        this.cb.onSpectators?.(msg.spectators);
        return;
      case 'frame':
        this.state = msg.state;
        this.cb.onFrame(msg.state);
        return;
      case 'shot': {
        this.state = msg.result.state;
        const usedMaintenance = {
          ...normalizeMaintenanceState(
            msg.shotMaintenance ?? this.seatMaintenance[msg.seat] ?? FULL_CUE_MAINTENANCE,
          ),
        };
        this.cb.onShot(msg.seat, msg.cmd, msg.result, usedMaintenance);
        if (Array.isArray(msg.seatMaintenance)) {
          this.seatMaintenance = msg.seatMaintenance.map((m) => ({ ...normalizeMaintenanceState(m) }));
        }
        return;
      }
      case 'update':
        this.state = msg.state;
        this.cb.onUpdate(msg.state, msg.calls);
        return;
      case 'reject':
        this.state = msg.state;
        this.cb.onReject(msg.state);
        return;
      case 'pose':
        this.cb.onPose(msg.p, msg.seat);
        return;
      case 'chalk':
        if (this.state && msg.seat >= 0 && msg.seat < this.state.chalk.length) {
          const chalk = this.state.chalk.slice();
          chalk[msg.seat] = msg.chalk;
          this.state = { ...this.state, chalk };
          this.cb.onChalk?.(msg.seat, msg.chalk);
        }
        return;
      case 'card_played':
        this.state = msg.state;
        this.cb.onCardPlayed?.(msg.seat, msg.cardId, msg.state);
        return;
      case 'error':
        if (msg.code === 'noRoom') {
          this.code = '';
          if (this.role === 'player') clearSavedOnlineSeat();
        }
        this.cb.onError(msg.code);
        return;
      case 'pong':
        this.rttMs = Math.max(0, Date.now() - msg.ts);
        this.cb.onConnection?.('connected', this.rttMs);
        return;
    }
  }

  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }
}
