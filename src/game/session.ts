import { EMOTE_COOLDOWN_MS } from '../../shared/avatar.ts';
import type { AvatarActivity, EmoteEvent, EmoteId, SeatPresence } from '../../shared/avatar.ts';
import { CHALK_AI_THRESHOLD, CHALK_INITIAL } from '../../shared/chalk.ts';
import { Match } from '../../shared/match.ts';
import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import type { CueStyleId } from '../../shared/progression.ts';
import { PROTOCOL, WS_CLOSE_REPLACED } from '../../shared/protocol.ts';
import type { ClientMsg, PlayerInfo, Pose, RoomError, ServerMsg } from '../../shared/protocol.ts';
import type { Call, GameState } from '../../shared/rules.ts';
import { getVariant } from '../../shared/variants.ts';
import type { GameVariant } from '../../shared/variants.ts';
import { chooseAiDecision, chooseAiShot, createDrillState } from './ai.ts';
import { computeBridgePlacement } from './bridge.ts';
import type { AiDifficulty, GameMode, PracticeDrill } from './types.ts';

export interface RoomSnapshot {
  code: string;
  seat: number;
  bestOf: number;
  variant: GameVariant;
  playerCount: number;
  players: PlayerInfo[];
  state: GameState | null;
  presences?: (SeatPresence | null)[];
}

export interface SessionCallbacks {
  onRoom(room: RoomSnapshot): void;
  onPlayers(players: PlayerInfo[]): void;
  onFrame(state: GameState): void;
  onShot(seat: number, cmd: ShotCmd, result: ShotResult): void;
  onUpdate(state: GameState, calls: Call[]): void;
  onPose(pose: Pose, seat?: number): void;
  onPresence?(seat: number, presence: SeatPresence): void;
  onEmote?(event: EmoteEvent): void;
  onChalk?(seat: number, chalk: number): void;
  onReject(state: GameState | null): void;
  onError(code: RoomError | 'disconnected'): void;
  onConnection?(status: 'connected' | 'connecting' | 'offline', rttMs: number): void;
}

export interface GameSession {
  readonly mode: GameMode;
  readonly seat: number;
  readonly bestOf: number;
  readonly variant: GameVariant;
  readonly playerCount: number;
  readonly players: PlayerInfo[];
  readonly state: GameState | null;
  shoot(cmd: ShotCmd): void;
  decide(what: 'putBack' | 'replace'): void;
  concede(): void;
  next(): void;
  chalk(amount: number): void;
  sendPose(pose: Pose): void;
  sendPresence(presence: SeatPresence): void;
  sendEmote(emote: EmoteId): void;
  sendLoadout?(cueStyle: CueStyleId): void;
  triggerAiReaction?(calls: readonly Call[], shooterSeat: number): void;
  onShotPlaybackDone?(): void;
  undo?(): boolean;
  rerack?(drill: PracticeDrill): void;
  dispose(): void;
}

export interface LocalSessionOptions {
  variant?: GameVariant;
  playerCount?: number;
  localCueStyle?: CueStyleId;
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
  };
}

const AI_NAMES: Record<AiDifficulty, readonly [string, string]> = {
  club: ['Club Rival', 'Club Ace'],
  county: ['County Pro', 'Tour Pro'],
  pro: ['Crucible Master', 'Grand Master'],
};

const AI_CUE_STYLES: Record<AiDifficulty, readonly [CueStyleId, CueStyleId]> = {
  club: ['maple', 'rosewood'],
  county: ['rosewood', 'carbon'],
  pro: ['ivory', 'imperial'],
};

export class LocalSession implements GameSession {
  readonly mode: 'practice' | 'ai';
  readonly seat = 0;
  readonly bestOf: number;
  readonly variant: GameVariant;
  readonly playerCount: number;
  players: PlayerInfo[];
  state: GameState;

  private readonly cb: SessionCallbacks;
  private readonly match: Match;
  private readonly difficulty: AiDifficulty;
  private drill: PracticeDrill;
  private readonly undoStack: GameState[] = [];
  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  private aiChalkTimer: ReturnType<typeof setInterval> | null = null;
  private aiPoseTimer: ReturnType<typeof setInterval> | null = null;
  private aiReactionTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly lastEmoteAt: number[] = [];
  private aiPresenceSeq = 0;
  private humanPotRun = 0;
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

    const variant: GameVariant = options?.variant ?? 'snooker';
    const spec = getVariant(variant);
    const playerCount = options?.playerCount ?? spec.defaultPlayers;
    this.variant = variant;
    this.playerCount = playerCount;
    this.lastEmoteAt = new Array<number>(playerCount).fill(-Infinity);

    const seed = Math.floor(Math.random() * 0xffffffff);
    this.match = new Match(bestOf, seed, { variant, playerCount });
    if (mode === 'practice') {
      this.match.state = createDrillState(drill, seed, variant, playerCount);
    } else {
      this.match.state.turn = 0;
    }
    this.state = cloneState(this.match.state);

    const players: PlayerInfo[] = [
      {
        name: playerName || 'Player',
        online: true,
        ready: false,
        cueStyle: options?.localCueStyle ?? 'classic',
      },
    ];
    for (let i = 1; i < playerCount; i++) {
      if (mode === 'practice') {
        players.push({
          name: playerCount === 2 ? 'Practice' : `Practice ${i}`,
          online: true,
          ready: false,
        });
      } else {
        const names = AI_NAMES[difficulty];
        const styles = AI_CUE_STYLES[difficulty];
        players.push({
          name: names[i - 1] ?? `${names[0]} ${i}`,
          online: true,
          ready: false,
          cueStyle: styles[(i - 1) % styles.length],
        });
      }
    }
    this.players = players;

    this.cb.onRoom({
      code: mode === 'practice' ? 'PRACTICE' : 'VS-AI',
      seat: 0,
      bestOf,
      variant: this.variant,
      playerCount: this.playerCount,
      players: this.players,
      state: this.state,
    });
  }

  shoot(cmd: ShotCmd): void {
    if (this.disposed) return;
    if (this.mode === 'ai' && this.match.state.turn !== this.seat) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    const pre = cloneState(this.match.state);
    const striker = this.match.state.turn;
    const res = this.match.shoot(striker, cmd);
    if (!res) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    if (this.mode === 'practice') {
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
    if (this.mode === 'ai' && striker === this.seat) {
      const hadFoul = res.calls.some((c) => c.k === 'foul' || c.k === 'chaseFoul');
      const pots = res.calls.filter((c) => c.k === 'pot').length;
      if (!hadFoul && pots > 0) {
        this.humanPotRun += pots;
      } else {
        this.humanPotRun = 0;
      }
    }
    this.cb.onShot(striker, cmd, { ...res, state: this.state });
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
    this.humanPotRun = 0;
    const ruling = this.match.concede(this.seat);
    if (!ruling) return;
    this.state = cloneState(ruling.state);
    this.cb.onUpdate(this.state, ruling.calls);
  }

  next(): void {
    if (this.disposed) return;
    this.clearAiTimers();
    this.humanPotRun = 0;
    if (this.mode === 'practice') {
      this.rerack(this.drill);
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

  sendPose(_pose: Pose): void {
    return;
  }

  sendPresence(_presence: SeatPresence): void {
    return;
  }

  sendEmote(emote: EmoteId): void {
    if (this.disposed) return;
    const now = Date.now();
    if (now - (this.lastEmoteAt[this.seat] ?? -Infinity) < EMOTE_COOLDOWN_MS) return;
    this.lastEmoteAt[this.seat] = now;
    this.cb.onEmote?.({ seat: this.seat, emote, ts: now });
  }

  sendLoadout(cueStyle: CueStyleId): void {
    if (this.disposed || !this.players[0]) return;
    this.players = this.players.map((p, i) => (i === 0 ? { ...p, cueStyle } : p));
    this.cb.onPlayers(this.players);
  }

  triggerAiReaction(calls: readonly Call[], shooterSeat: number): void {
    if (this.disposed || this.mode !== 'ai' || shooterSeat !== this.seat || this.playerCount < 2) return;
    const hadFoul = calls.some((c) => c.k === 'foul' || c.k === 'chaseFoul');
    const pots = calls.filter((c) => c.k === 'pot').length;

    let aiSeat = 1;
    for (let i = 1; i < this.playerCount; i++) {
      if (i !== this.state.turn) {
        aiSeat = i;
        break;
      }
    }

    let emote: EmoteId | null = null;
    if (hadFoul) {
      emote = (this.state.shotNo + aiSeat) % 2 === 0 ? 'taunt' : 'shrug';
    } else if (
      pots > 0 &&
      ((this.variant === 'snooker' && this.state.breakPts >= 25) ||
        (this.variant !== 'snooker' && this.humanPotRun >= 3) ||
        pots >= 3)
    ) {
      emote = 'applaud';
    }
    if (!emote) return;

    const now = Date.now();
    if (now - (this.lastEmoteAt[aiSeat] ?? -Infinity) < EMOTE_COOLDOWN_MS) return;

    if (this.aiReactionTimer !== null) {
      clearTimeout(this.aiReactionTimer);
      this.aiReactionTimer = null;
    }
    const chosen = emote;
    this.aiReactionTimer = setTimeout(() => {
      this.aiReactionTimer = null;
      if (this.disposed) return;
      const fireNow = Date.now();
      if (fireNow - (this.lastEmoteAt[aiSeat] ?? -Infinity) < EMOTE_COOLDOWN_MS) return;
      this.lastEmoteAt[aiSeat] = fireNow;
      this.cb.onEmote?.({ seat: aiSeat, emote: chosen, ts: fireNow });
    }, 350);
  }

  onShotPlaybackDone(): void {
    if (this.disposed || this.mode !== 'ai') return;
    if (this.state.phase !== 'over' && this.state.turn !== this.seat) {
      this.scheduleAiTurn();
    }
  }

  undo(): boolean {
    if (this.mode !== 'practice' || this.undoStack.length === 0) return false;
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

  dispose(): void {
    this.disposed = true;
    this.clearAiTimers();
  }

  private clearAiTurnTimers(): void {
    if (this.aiTimer !== null) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
    if (this.aiChalkTimer !== null) {
      clearInterval(this.aiChalkTimer);
      this.aiChalkTimer = null;
    }
    if (this.aiPoseTimer !== null) {
      clearInterval(this.aiPoseTimer);
      this.aiPoseTimer = null;
    }
  }

  private clearAiTimers(): void {
    this.clearAiTurnTimers();
    if (this.aiReactionTimer !== null) {
      clearTimeout(this.aiReactionTimer);
      this.aiReactionTimer = null;
    }
  }

  private scheduleAiTurn(): void {
    this.clearAiTurnTimers();
    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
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

      const cmd = chooseAiShot(this.match.state, this.difficulty);
      const preXz = this.match.state.xz.slice();
      const preOn = this.match.state.on.slice();
      if (this.match.state.inHand && cmd.cue) {
        preXz[0] = cmd.cue[0];
        preXz[1] = cmd.cue[1];
        preOn[0] = true;
      }
      const cx = preXz[0];
      const cz = preXz[1];
      const el = Math.atan2(cmd.shot.es, cmd.shot.ec);
      const aiBridge = computeBridgePlacement({
        cueX: cx,
        cueZ: cz,
        dx: cmd.shot.dx,
        dz: cmd.shot.dz,
        el,
        oa: cmd.shot.oa,
        ob: cmd.shot.ob,
        xz: preXz,
        on: preOn,
        spec: getVariant(this.variant).table,
        restPreference: 'auto',
      });
      const aiUsingRest = aiBridge.usingRest;
      const stanceDist = aiUsingRest ? 1.48 : 1.32;
      const ex = cx - cmd.shot.dx * stanceDist;
      const ez = cz - cmd.shot.dz * stanceDist;
      const yaw = Math.atan2(cmd.shot.dz, cmd.shot.dx);

      const startAimSequence = (): void => {
        let step = 0;
        const totalSteps = 12;
        this.aiPoseTimer = setInterval(() => {
          if (this.disposed) {
            this.clearAiTimers();
            return;
          }
          step++;
          const frac = step / totalSteps;
          const pull =
            frac < 0.7
              ? 0.02 + 0.025 * Math.sin(frac * Math.PI * 3)
              : 0.02 + ((frac - 0.7) / 0.3) * Math.min(0.28, cmd.shot.speed * 0.06);
          this.cb.onPose(
            {
              m: 1,
              ex,
              ey: aiUsingRest ? 0.68 : 0.34,
              ez,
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
          this.cb.onPresence?.(activeSeat, {
            m: frac < 0.7 ? 'feathering' : 'aiming',
            x: ex,
            z: ez,
            yaw,
            ey: aiUsingRest ? 0.68 : 0.34,
            cx,
            cz,
            dx: cmd.shot.dx,
            dz: cmd.shot.dz,
            el,
            oa: cmd.shot.oa,
            ob: cmd.shot.ob,
            pull,
            ...(aiUsingRest ? { rest: true } : {}),
            seq: ++this.aiPresenceSeq,
          });
          if (step >= totalSteps) {
            this.clearAiTurnTimers();
            if (this.disposed || this.match.state.phase === 'over' || this.match.state.turn !== activeSeat) return;
            this.humanPotRun = 0;
            const res = this.match.shoot(activeSeat, cmd);
            if (res) {
              this.state = cloneState(res.state);
              this.cb.onShot(activeSeat, cmd, { ...res, state: this.state });
            }
          }
        }, 65);
      };

      if ((this.match.state.chalk[activeSeat] ?? CHALK_INITIAL) < CHALK_AI_THRESHOLD) {
        let chalkStep = 0;
        const chalkSteps = 8;
        this.aiChalkTimer = setInterval(() => {
          if (this.disposed) {
            this.clearAiTimers();
            return;
          }
          chalkStep++;
          const ch = Math.round((0.08 + ((chalkStep - 1) / (chalkSteps - 1)) * 0.92) * 1000) / 1000;
          this.cb.onPresence?.(activeSeat, {
            m: 'chalking',
            x: ex,
            z: ez,
            yaw,
            ey: 1.62,
            cx,
            cz,
            dx: cmd.shot.dx,
            dz: cmd.shot.dz,
            el: 0,
            oa: 0,
            ob: 0,
            pull: 0,
            ch,
            seq: ++this.aiPresenceSeq,
          });
          if (chalkStep >= chalkSteps) {
            if (this.aiChalkTimer !== null) {
              clearInterval(this.aiChalkTimer);
              this.aiChalkTimer = null;
            }
            if (this.disposed || this.match.state.phase === 'over' || this.match.state.turn !== activeSeat) return;
            const next = this.match.chalk(activeSeat, 1);
            if (next !== null) {
              this.state = cloneState(this.match.state);
              this.cb.onChalk?.(activeSeat, next);
            }
            startAimSequence();
          }
        }, 65);
        return;
      }

      startAimSequence();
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
  | { kind: 'create'; name: string; bestOf: number; variant?: GameVariant; playerCount?: number; cueStyle?: CueStyleId }
  | { kind: 'join'; name: string; code: string; cueStyle?: CueStyleId }
  | { kind: 'rejoin'; code: string; token: string; name?: string };

export class OnlineSession implements GameSession {
  readonly mode = 'online' as const;
  seat = 0;
  bestOf = 3;
  variant: GameVariant = 'snooker';
  playerCount = 2;
  players: PlayerInfo[] = [];
  state: GameState | null = null;
  code = '';

  private readonly cb: SessionCallbacks;
  private ws: WebSocket | null = null;
  private token = '';
  private playerName = '';
  private lastPoseAt = 0;
  private lastPresenceAt = 0;
  private lastPresenceActivity: AvatarActivity | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private disposed = false;
  private replaced = false;
  private rttMs = 0;

  constructor(action: OnlineConnectAction, cb: SessionCallbacks) {
    this.cb = cb;
    this.playerName = action.name ?? '';
    if (action.kind === 'create') {
      this.variant = action.variant ?? 'snooker';
      this.playerCount = action.playerCount ?? getVariant(this.variant).defaultPlayers;
    }
    this.connect(action);
  }

  shoot(cmd: ShotCmd): void {
    this.send({ t: 'shoot', cmd });
  }

  decide(what: 'putBack' | 'replace'): void {
    this.send({ t: 'decide', what });
  }

  concede(): void {
    this.send({ t: 'concede' });
  }

  next(): void {
    this.send({ t: 'next' });
  }

  chalk(amount: number): void {
    this.send({ t: 'chalk', amount });
  }

  sendPose(pose: Pose): void {
    const now = performance.now();
    if (now - this.lastPoseAt < 90) return;
    this.lastPoseAt = now;
    this.send({ t: 'pose', p: pose });
  }

  sendPresence(presence: SeatPresence): void {
    const now = performance.now();
    const changed = presence.m !== this.lastPresenceActivity;
    const minInterval = changed ? 30 : 65;
    if (now - this.lastPresenceAt < minInterval) return;
    this.lastPresenceAt = now;
    this.lastPresenceActivity = presence.m;
    this.send({ t: 'presence', p: presence });
  }

  sendEmote(emote: EmoteId): void {
    this.send({ t: 'emote', emote });
  }

  sendLoadout(cueStyle: CueStyleId): void {
    this.send({ t: 'loadout', cueStyle });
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
      this.lastPresenceAt = 0;
      this.lastPresenceActivity = null;
      this.cb.onConnection?.('connected', this.rttMs);
      if (action.kind === 'create') {
        this.send({
          t: 'create',
          v: PROTOCOL,
          name: action.name,
          bestOf: action.bestOf,
          variant: action.variant,
          playerCount: action.playerCount,
          ...(action.cueStyle !== undefined ? { cueStyle: action.cueStyle } : {}),
        });
      } else if (action.kind === 'join') {
        this.send({
          t: 'join',
          v: PROTOCOL,
          name: action.name,
          code: action.code,
          ...(action.cueStyle !== undefined ? { cueStyle: action.cueStyle } : {}),
        });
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
        clearSavedOnlineSeat();
        this.cb.onConnection?.('offline', 0);
        this.cb.onError('disconnected');
        return;
      }
      this.cb.onConnection?.('offline', this.rttMs);
      if (this.code && this.token && !this.replaced) {
        const delay = Math.min(8000, 600 * 2 ** this.reconnectAttempt);
        this.reconnectAttempt++;
        this.reconnectTimer = setTimeout(() => {
          this.connect({ kind: 'rejoin', code: this.code, token: this.token, name: this.playerName });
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
        this.seat = msg.seat;
        this.token = msg.token;
        this.bestOf = msg.bestOf;
        this.variant = msg.variant;
        this.playerCount = msg.playerCount;
        this.players = msg.players;
        this.state = msg.state;
        try {
          sessionStorage.setItem(
            SESSION_KEY,
            JSON.stringify({ code: msg.code, token: msg.token, name: this.playerName }),
          );
        } catch {
          void 0;
        }
        this.cb.onRoom({
          code: msg.code,
          seat: msg.seat,
          bestOf: msg.bestOf,
          variant: msg.variant,
          playerCount: msg.playerCount,
          players: msg.players,
          state: msg.state,
          ...(msg.presences !== undefined ? { presences: msg.presences } : {}),
        });
        return;
      case 'players':
        this.players = msg.players;
        this.cb.onPlayers(msg.players);
        return;
      case 'frame':
        this.state = msg.state;
        this.cb.onFrame(msg.state);
        return;
      case 'shot':
        this.state = msg.result.state;
        this.cb.onShot(msg.seat, msg.cmd, msg.result);
        return;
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
      case 'presence':
        this.cb.onPresence?.(msg.seat, msg.p);
        return;
      case 'emote':
        this.cb.onEmote?.({ seat: msg.seat, emote: msg.emote, ts: msg.ts });
        return;
      case 'chalk':
        if (this.state && msg.seat >= 0 && msg.seat < this.state.chalk.length) {
          const chalk = this.state.chalk.slice();
          chalk[msg.seat] = msg.chalk;
          this.state = { ...this.state, chalk };
          this.cb.onChalk?.(msg.seat, msg.chalk);
        }
        return;
      case 'error':
        if (msg.code === 'noRoom') clearSavedOnlineSeat();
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
