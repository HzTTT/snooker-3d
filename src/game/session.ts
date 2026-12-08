import { EMOTE_COOLDOWN_MS, parseSeatActiveAction } from '../../shared/avatar.ts';
import type { AvatarActivity, EmoteEvent, EmoteId, SeatActiveAction, SeatPresence } from '../../shared/avatar.ts';
import { canPlayCard } from '../../shared/cards.ts';
import { CHALK_AI_THRESHOLD, CHALK_INITIAL } from '../../shared/chalk.ts';
import { CIGARETTE_BRAND_IDS, DEFAULT_CIGARETTE_ID } from '../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import {
  CHALK_STOCK_INITIAL,
  chalkStockCostForTipRub,
  consumeChalkStock,
  createInitialDrState,
  createSeatDisruptionState,
  createSeatDisruptionStates,
  validateAndConsumeDisruption,
} from '../../shared/disruption.ts';
import type {
  DisruptionEvent,
  DisruptionKind,
  DisruptionSightline,
  SeatDisruptionState,
  ShooterDrState,
  SmokeAimTarget,
} from '../../shared/disruption.ts';
import {
  DEFAULT_CUE_BAG,
  FULL_CUE_MAINTENANCE,
  getChalkBrand,
  normalizeMaintenanceState,
  resolveTableSpec,
} from '../../shared/equipment.ts';
import type {
  CueBagSpec,
  CueMaintenanceState,
  SetupMode,
  TableTierId,
} from '../../shared/equipment.ts';
import {
  FLUKE_ACK_WINDOW_MS,
  INITIAL_SPORTSMANSHIP_RATING,
  applyEtiquetteOutcome,
  createDefaultSportsmanship,
  parseEtiquetteResolution,
  parsePendingFlukeAck,
} from '../../shared/etiquette.ts';
import type {
  EtiquetteResolutionEvent,
  EtiquetteResolutionKind,
  PendingFlukeAck,
  SportsmanshipState,
} from '../../shared/etiquette.ts';
import { Match } from '../../shared/match.ts';
import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import { isCueStyleId, normalizeUsername } from '../../shared/progression.ts';
import type { CueStyleId, HandicapPlan, UserKey } from '../../shared/progression.ts';
import { PROTOCOL, WS_CLOSE_REPLACED } from '../../shared/protocol.ts';
import type { ClientMsg, PlayerInfo, Pose, RoomError, RoomRole, ServerMsg, SpectatorInfo } from '../../shared/protocol.ts';
import type { Call, GameState } from '../../shared/rules.ts';
import {
  DEFAULT_SHOT_CLOCK_SEC,
  createShotClockState,
  isShotClockExpired,
  parseShotClockSec,
  parseShotClockState,
  rebaseShotClockToLocal,
} from '../../shared/shotClock.ts';
import type { ShotClockSec, ShotClockState } from '../../shared/shotClock.ts';
import { getVariant } from '../../shared/variants.ts';
import type { GameVariant } from '../../shared/variants.ts';
import { applyDisruptionJitter, chooseAiDecision, chooseAiShot, createDrillState } from './ai.ts';
import { computeBridgePlacement } from '../../shared/bridge.ts';
import { MODE_CAPABILITIES } from './types.ts';
import type { AiDifficulty, ChallengeModeTag, GameMode, PracticeDrill } from './types.ts';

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
  presences?: (SeatPresence | null)[];
  activeActions?: (SeatActiveAction | null)[];
  activeEmotes?: (EmoteEvent | null)[];
  pendingFluke?: PendingFlukeAck | null;
  serverNow?: number;
  disruptionSeats?: SeatDisruptionState[];
  shotClockSec?: ShotClockSec;
  shotClock?: ShotClockState | null;
}

export interface SessionCallbacks {
  onRoom(room: RoomSnapshot): void;
  onPlayers(players: PlayerInfo[]): void;
  onSpectators?(spectators: SpectatorInfo[]): void;
  onFrame(state: GameState): void;
  onShot(seat: number, cmd: ShotCmd, result: ShotResult, shotMaintenance?: CueMaintenanceState): void;
  onUpdate(state: GameState, calls: Call[]): void;
  onPose(pose: Pose, seat?: number): void;
  onPresence?(seat: number, presence: SeatPresence): void;
  onEmote?(event: EmoteEvent): void;
  onFlukePending?(pending: PendingFlukeAck | null, serverNow?: number): void;
  onEtiquette?(event: EtiquetteResolutionEvent): void;
  onDisrupt?(event: DisruptionEvent, seatState: SeatDisruptionState, chalkStock?: number[]): void;
  onDisruptRejected?(reason: string): void;
  onChalk?(seat: number, chalk: number, chalkStock?: number): void;
  onCardPlayed?(seat: number, cardId: string, state: GameState): void;
  onShotClock?(clock: ShotClockState | null): void;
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
  readonly shotClockSec?: ShotClockSec;
  shoot(cmd: ShotCmd): void;
  decide(what: 'putBack' | 'replace'): void;
  concede(): void;
  next(): void;
  chalk(amount: number): void;
  playCard?(cardId: string): void;
  sendPose(pose: Pose): void;
  sendPresence(presence: SeatPresence): void;
  sendEmote(emote: EmoteId): void;
  disrupt?(
    kind: DisruptionKind,
    targetBall?: number,
    pocketId?: number,
    sight?: DisruptionSightline,
    actorSeat?: number,
    shooterActivity?: string,
    aim?: SmokeAimTarget,
  ): boolean;
  getDisruptionStates?(): readonly SeatDisruptionState[];
  sendLoadout?(cueStyle?: CueStyleId, cigaretteId?: CigaretteBrandId): void;
  renameLocalPlayer?(name: string): void;
  triggerAiReaction?(calls: readonly Call[], shooterSeat: number): void;
  setSeatMaintenance?(seat: number, maintenance: CueMaintenanceState): void;
  syncSportsmanship?(sr: SportsmanshipState): void;
  flushPendingFluke?(): void;
  onShotPlaybackDone?(): void;
  setPaused?(paused: boolean): void;
  undo?(): boolean;
  rerack?(drill: PracticeDrill): void;
  replaceState?(state: GameState): void;
  dispose(): void;
}

export interface LocalSessionOptions {
  variant?: GameVariant;
  playerCount?: number;
  localCueStyle?: CueStyleId;
  localCigaretteId?: CigaretteBrandId;
  tableTier?: TableTierId;
  setupMode?: SetupMode;
  seatBags?: readonly CueBagSpec[];
  seatMaintenance?: readonly CueMaintenanceState[];
  shotClockSec?: ShotClockSec;
  initialState?: GameState;
  opponentNames?: readonly string[];
  customModeTag?: ChallengeModeTag;
  initialSportsmanship?: SportsmanshipState;
  aiRand?: () => number;
  rng?: () => number;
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
    ...(s.chalkStock ? { chalkStock: s.chalkStock.slice() } : {}),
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

const AI_NAMES: Record<AiDifficulty, readonly [string, string, string]> = {
  club: ['Club Rival', 'Club Ace', 'Club Shark'],
  county: ['County Pro', 'Tour Pro', 'Circuit Pro'],
  pro: ['Crucible Master', 'Grand Master', 'Legend Master'],
};

const AI_CUE_STYLES: Record<AiDifficulty, readonly [CueStyleId, CueStyleId, CueStyleId]> = {
  club: ['maple', 'rosewood', 'classic'],
  county: ['rosewood', 'carbon', 'maple'],
  pro: ['ivory', 'imperial', 'carbon'],
};

export const AI_THINK_DELAY_MS = 900;
export const AI_CHALK_STEPS = 8;
export const AI_CHALK_TICK_MS = 65;
export const AI_AIM_STEPS = 17;
export const AI_FEATHER_STEPS = 5;
export const AI_POSE_TICK_MS = 140;
export const AI_DISRUPT_HOLD_TICKS = 9;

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
  readonly customModeTag: ChallengeModeTag | null;
  players: PlayerInfo[];
  readonly spectators: SpectatorInfo[] = [];
  state: GameState;

  private readonly cb: SessionCallbacks;
  private readonly match: Match;
  private readonly difficulty: AiDifficulty;
  private readonly effectiveMode: GameMode;
  private readonly rng: () => number;
  private readonly aiRand: () => number;
  private drill: PracticeDrill;
  private readonly undoStack: GameState[] = [];
  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  private aiChalkTimer: ReturnType<typeof setInterval> | null = null;
  private aiPoseTimer: ReturnType<typeof setInterval> | null = null;
  private aiReactionTimer: ReturnType<typeof setTimeout> | null = null;
  private aiApologyTimer: ReturnType<typeof setTimeout> | null = null;
  private flukeTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingFluke: PendingFlukeAck | null = null;
  private pendingAiApologySeat: number | null = null;
  private localSrRating: number;
  private localSnubStreak: number;
  private readonly lastEmoteAt: number[] = [];
  private disruptionSeats: SeatDisruptionState[] = [];
  private shooterDr: ShooterDrState = createInitialDrState(0);
  private aiPresenceSeq = 0;
  private humanPotRun = 0;
  readonly shotClockSec: ShotClockSec;
  private shotClock: ShotClockState | null = null;
  private shotClockTimer: ReturnType<typeof setInterval> | null = null;
  private clockPausedAt: number | null = null;
  private aiResumeAfterPause = false;
  private aiTurnDisruption = 0;
  private aiDisruptHoldApplied = false;
  private aiAimHoldTicksRemaining = 0;
  private inPlayback = false;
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
    this.rng = options?.rng ?? options?.aiRand ?? Math.random;
    this.aiRand = options?.aiRand ?? options?.rng ?? Math.random;
    this.drill = drill;
    this.cb = cb;

    const variant: GameVariant = options?.variant ?? options?.initialState?.variant ?? 'snooker';
    const spec = getVariant(variant);
    const playerCount = options?.playerCount ?? options?.initialState?.playerCount ?? spec.defaultPlayers;
    this.variant = variant;
    this.playerCount = playerCount;
    this.lastEmoteAt = new Array<number>(playerCount).fill(-Infinity);
    this.tableTier = options?.tableTier ?? 'club';
    this.setupMode = options?.setupMode ?? 'fixed';
    this.seatBags = Array.from({ length: playerCount }, (_, i) =>
      options?.seatBags?.[i] ? { ...options.seatBags[i] } : { ...DEFAULT_CUE_BAG },
    );
    this.seatMaintenance = Array.from({ length: playerCount }, (_, i) => ({
      ...normalizeMaintenanceState(options?.seatMaintenance?.[i] ?? FULL_CUE_MAINTENANCE),
    }));
    this.customModeTag = options?.customModeTag ?? null;
    this.effectiveMode = this.customModeTag ?? mode;
    this.localSrRating = options?.initialSportsmanship?.rating ?? INITIAL_SPORTSMANSHIP_RATING;
    this.localSnubStreak = options?.initialSportsmanship?.recentSnubStreak ?? 0;

    const seed = Math.floor(this.rng() * 0xffffffff) >>> 0;
    const modeCaps = MODE_CAPABILITIES[this.effectiveMode];
    this.shotClockSec =
      options?.shotClockSec !== undefined
        ? parseShotClockSec(options.shotClockSec, 0)
        : modeCaps.usesShotClock
          ? DEFAULT_SHOT_CLOCK_SEC
          : 0;
    this.match = new Match(bestOf, seed, {
      variant,
      playerCount,
      tableTier: this.tableTier,
      setupMode: this.setupMode,
      seatBags: this.seatBags,
      seatMaintenance: this.seatMaintenance,
      infiniteChalkStock: modeCaps.infiniteChalkStock,
    });
    if (options?.initialState) {
      this.match.state = cloneState(options.initialState);
    } else if (mode === 'practice') {
      this.match.state = createDrillState(drill, seed, variant, playerCount);
    } else {
      this.match.state.turn = 0;
    }
    this.state = cloneState(this.match.state);

    const bagCueStyle = (seatIdx: number): CueStyleId | undefined => {
      const candidate = options?.seatBags?.[seatIdx]?.cueStyle;
      return isCueStyleId(candidate) ? candidate : undefined;
    };
    const players: PlayerInfo[] = [
      {
        name: playerName || 'Player',
        online: true,
        ready: false,
        cueStyle: options?.localCueStyle ?? bagCueStyle(0) ?? 'classic',
        cigaretteId: options?.localCigaretteId ?? DEFAULT_CIGARETTE_ID,
      },
    ];
    for (let i = 1; i < playerCount; i++) {
      const customOpponent = options?.opponentNames?.[i - 1]?.trim();
      const styles = AI_CUE_STYLES[difficulty];
      const aiCigarette =
        difficulty === 'pro'
          ? 'zhonghua'
          : difficulty === 'county'
            ? 'furongwang'
            : CIGARETTE_BRAND_IDS[i % 4];
      if (customOpponent) {
        players.push({
          name: customOpponent,
          online: true,
          ready: false,
          cigaretteId: aiCigarette,
          ...(mode === 'ai'
            ? { cueStyle: bagCueStyle(i) ?? styles[(i - 1) % styles.length] }
            : {}),
        });
      } else if (mode === 'practice') {
        players.push({
          name: playerCount === 2 ? 'Practice' : `Practice ${i}`,
          online: true,
          ready: false,
          cigaretteId: aiCigarette,
        });
      } else {
        const names = AI_NAMES[difficulty];
        players.push({
          name: names[i - 1] ?? `${names[0]} ${i}`,
          online: true,
          ready: false,
          cueStyle: bagCueStyle(i) ?? styles[(i - 1) % styles.length],
          cigaretteId: aiCigarette,
        });
      }
    }
    this.players = players;
    this.disruptionSeats = createSeatDisruptionStates(
      playerCount,
      players.map((p) => p.cigaretteId ?? DEFAULT_CIGARETTE_ID),
      this.setupMode,
    );
    this.shooterDr = createInitialDrState(this.state.turn);
    this.shotClock =
      this.shotClockSec > 0 && this.state.phase !== 'over'
        ? createShotClockState(this.state.turn, Date.now(), this.shotClockSec)
        : null;
    this.ensureShotClockTimer();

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
      disruptionSeats: this.disruptionSeats.slice(),
      shotClockSec: this.shotClockSec,
      shotClock: this.shotClock,
    });
  }

  setSeatMaintenance(seat: number, maintenance: CueMaintenanceState): void {
    if (seat < 0 || seat >= this.playerCount) return;
    const normalized = { ...normalizeMaintenanceState(maintenance) };
    this.seatMaintenance[seat] = normalized;
    this.match.setSeatMaintenance(seat, normalized);
  }

  syncSportsmanship(sr: SportsmanshipState): void {
    this.localSrRating = sr.rating;
    this.localSnubStreak = sr.recentSnubStreak;
  }

  shoot(cmd: ShotCmd): void {
    if (this.disposed) return;
    if (this.mode === 'ai' && this.match.state.turn !== this.seat) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    if (this.mode === 'ai') {
      this.resolveLocalFluke('snubbed');
    }
    const pre = cloneState(this.match.state);
    const striker = this.match.state.turn;
    const usedMaintenance = { ...(this.seatMaintenance[striker] ?? FULL_CUE_MAINTENANCE) };
    const res = this.match.shoot(striker, cmd);
    if (!res) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    if (this.mode === 'practice' && !MODE_CAPABILITIES[this.effectiveMode].isChallenge) {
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
    const pendingNow = this.trackShotFluke(striker, pre, res);
    this.inPlayback = true;
    this.clearLocalShotClock();
    this.cb.onShot(striker, cmd, { ...res, state: this.state }, usedMaintenance);
    if (pendingNow !== null && this.pendingFluke?.id === pendingNow.fluke.id) {
      this.cb.onFlukePending?.(this.pendingFluke, pendingNow.now);
    }
  }

  private trackShotFluke(
    striker: number,
    pre: GameState,
    res: ShotResult,
  ): { fluke: PendingFlukeAck; now: number } | null {
    if (!MODE_CAPABILITIES[this.effectiveMode].usesFlukeEtiquette || !res.telemetry.fluke) return null;
    if (striker === this.seat) {
      const now = Date.now();
      const openedAt = now + Math.max(0, Math.round(res.duration * 1000)) + 1200;
      const fluke: PendingFlukeAck = {
        id: `local:f${pre.frameNo}:s${res.state.shotNo}`,
        seat: striker,
        reason: res.telemetry.fluke.reason,
        openedAt,
        deadlineAt: openedAt + FLUKE_ACK_WINDOW_MS,
        frameOver: res.state.phase === 'over',
      };
      this.pendingFluke = fluke;
      return { fluke, now };
    }
    this.pendingAiApologySeat = striker;
    return null;
  }

  decide(what: 'putBack' | 'replace'): void {
    if (this.disposed || this.mode !== 'ai') return;
    const ruling = this.match.decide(this.seat, what);
    if (!ruling) {
      this.cb.onReject(cloneState(this.match.state));
      return;
    }
    this.state = cloneState(ruling.state);
    this.inPlayback = false;
    this.startLocalShotClock();
    this.cb.onUpdate(this.state, ruling.calls);
    if (this.state.turn !== this.seat && this.state.phase !== 'over') {
      this.scheduleAiTurn();
    }
  }

  flushPendingFluke(): void {
    if (this.disposed) return;
    this.resolveLocalFluke('snubbed');
  }

  concede(): void {
    if (this.disposed) return;
    this.flushPendingFluke();
    this.clearAiTimers();
    this.inPlayback = false;
    this.clearLocalShotClock();
    this.humanPotRun = 0;
    const ruling = this.match.concede(this.seat);
    if (!ruling) return;
    this.state = cloneState(ruling.state);
    this.cb.onUpdate(this.state, ruling.calls);
  }

  next(): void {
    if (this.disposed) return;
    this.flushPendingFluke();
    this.clearAiTimers();
    this.inPlayback = false;
    this.humanPotRun = 0;
    if (this.mode === 'practice') {
      if (!MODE_CAPABILITIES[this.effectiveMode].isChallenge) this.rerack(this.drill);
      return;
    }
    const nextState = this.match.next();
    if (!nextState) return;
    this.disruptionSeats = createSeatDisruptionStates(
      this.playerCount,
      this.players.map((p) => p.cigaretteId ?? DEFAULT_CIGARETTE_ID),
      this.setupMode,
    );
    this.shooterDr = createInitialDrState(nextState.turn);
    this.state = cloneState(nextState);
    this.startLocalShotClock();
    this.cb.onFrame(this.state);
    if (this.mode === 'ai' && this.state.phase !== 'over' && this.state.turn !== this.seat) {
      this.scheduleAiTurn();
    }
  }

  chalk(amount: number): void {
    if (this.disposed) return;
    const next = this.match.chalk(this.seat, amount);
    if (next === null) {
      this.cb.onDisruptRejected?.('no_chalk_stock');
      return;
    }
    this.state = cloneState(this.match.state);
    this.cb.onChalk?.(this.seat, next, this.state.chalkStock?.[this.seat]);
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

  sendPresence(_presence: SeatPresence): void {
    return;
  }

  sendEmote(emote: EmoteId): void {
    if (this.disposed) return;
    const now = Date.now();
    const pendingApology =
      emote === 'apologize' && this.pendingFluke !== null && this.pendingFluke.seat === this.seat;
    if (!pendingApology && now - (this.lastEmoteAt[this.seat] ?? -Infinity) < EMOTE_COOLDOWN_MS) return;
    if (!pendingApology) {
      this.lastEmoteAt[this.seat] = now;
    }
    this.cb.onEmote?.({ seat: this.seat, emote, ts: now });
    if (pendingApology) {
      this.resolveLocalFluke('acknowledged');
    }
  }

  disrupt(
    kind: DisruptionKind,
    targetBall?: number,
    pocketId?: number,
    sight?: DisruptionSightline,
    actorSeat: number = this.seat,
    shooterActivity?: string,
    aim?: SmokeAimTarget,
  ): boolean {
    if (this.disposed) return false;
    const modeCaps = MODE_CAPABILITIES[this.effectiveMode];
    if (!modeCaps.allowsDisruption) {
      if (actorSeat === this.seat) {
        this.cb.onDisruptRejected?.('mode_disabled');
      }
      return false;
    }
    const activeTurn = this.match.state.turn;
    const effectiveSight: DisruptionSightline = sight ?? {
      cueX: this.match.state.xz[0] ?? 0,
      cueZ: this.match.state.xz[1] ?? 0,
      dirX: 1,
      dirZ: 0,
      active: false,
    };
    const tableSpec = resolveTableSpec(this.variant, this.tableTier);
    const chalkColorHex = getChalkBrand(this.seatBags[actorSeat]?.chalkId).color;
    const chalkStock = this.match.state.chalkStock?.[actorSeat] ?? CHALK_STOCK_INITIAL;
    const validated = validateAndConsumeDisruption({
      seat: actorSeat,
      kind,
      seatStates: this.disruptionSeats,
      drState: this.shooterDr,
      shooterSeat: activeTurn,
      shooterActivity,
      phaseOver: this.match.state.phase === 'over',
      chalkStock,
      chalkColorHex,
      xz: this.match.state.xz,
      on: this.match.state.on,
      spec: tableSpec,
      sight: effectiveSight,
      nowMs: Date.now(),
      bypassDr: this.mode === 'practice',
      allowShooterSelf: this.mode === 'practice' && !modeCaps.isChallenge,
      setupMode: this.setupMode,
      preferredBall: targetBall,
      preferredPocket: pocketId,
      aim,
    });
    if (!validated.ok) {
      if (actorSeat === this.seat) {
        this.cb.onDisruptRejected?.(validated.reason);
      }
      return false;
    }
    if (kind === 'chalk_dust' && this.match.dustChalk(actorSeat) === null) {
      if (actorSeat === this.seat) {
        this.cb.onDisruptRejected?.('no_chalk_stock');
      }
      return false;
    }
    this.disruptionSeats[actorSeat] = validated.nextSeatState;
    this.shooterDr = validated.nextDrState;
    this.state = cloneState(this.match.state);
    this.cb.onDisrupt?.(validated.event, validated.nextSeatState, this.state.chalkStock?.slice());
    if (this.mode === 'ai' && actorSeat === this.seat && activeTurn !== this.seat) {
      const weight = kind === 'smoke' ? 1.0 : 0.75;
      this.aiTurnDisruption = Math.min(1.5, this.aiTurnDisruption + validated.event.drScale * weight);
      if (!this.aiDisruptHoldApplied) {
        this.aiDisruptHoldApplied = true;
        this.aiAimHoldTicksRemaining = AI_DISRUPT_HOLD_TICKS;
      }
    }
    return true;
  }

  getDisruptionStates(): readonly SeatDisruptionState[] {
    return this.disruptionSeats.slice();
  }

  sendLoadout(cueStyle?: CueStyleId, cigaretteId?: CigaretteBrandId): void {
    if (this.disposed || !this.players[0]) return;
    this.players = this.players.map((p, i) =>
      i === 0
        ? {
            ...p,
            ...(cueStyle !== undefined ? { cueStyle } : {}),
            ...(cigaretteId !== undefined ? { cigaretteId } : {}),
          }
        : p,
    );
    if (cigaretteId !== undefined) {
      const cur = this.disruptionSeats[0];
      if (!cur || (!cur.stubbedOut && cur.puffsRemaining === cur.puffsTotal)) {
        const nextState = createSeatDisruptionState(cigaretteId, this.setupMode);
        this.disruptionSeats[0] = {
          ...nextState,
          lastActionAt: cur?.lastActionAt ?? 0,
          busyUntil: cur?.busyUntil ?? 0,
        };
      }
    }
    this.cb.onPlayers(this.players);
  }

  renameLocalPlayer(name: string): void {
    if (this.disposed || !this.players[0]) return;
    const nextName = normalizeUsername(name)?.username ?? 'Player';
    if (this.players[0].name === nextName) return;
    this.players = this.players.map((p, i) => (i === 0 ? { ...p, name: nextName } : p));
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
    if (this.disposed) return;
    this.inPlayback = false;
    if (this.mode !== 'ai') return;
    let aiApologyScheduled = false;
    if (this.pendingAiApologySeat !== null) {
      const aiSeat = this.pendingAiApologySeat;
      this.pendingAiApologySeat = null;
      this.scheduleAiApology(aiSeat);
      aiApologyScheduled = true;
    }
    if (this.pendingFluke !== null) {
      const now = Date.now();
      this.pendingFluke = {
        ...this.pendingFluke,
        openedAt: now,
        deadlineAt: now + FLUKE_ACK_WINDOW_MS,
      };
      this.cb.onFlukePending?.(this.pendingFluke, now);
      this.clearFlukeTimer();
      this.flukeTimer = setTimeout(() => {
        this.flukeTimer = null;
        this.resolveLocalFluke('snubbed');
      }, FLUKE_ACK_WINDOW_MS);
    }
    if (this.state.phase !== 'over') {
      this.startLocalShotClock();
      if (this.state.turn !== this.seat) {
        this.scheduleAiTurn(aiApologyScheduled ? 1500 : 0);
      }
    } else {
      this.clearLocalShotClock();
    }
  }

  setPaused(paused: boolean): void {
    if (this.disposed) return;
    if (paused) {
      if (this.clockPausedAt === null) {
        this.clockPausedAt = Date.now();
      }
      return;
    }
    if (this.clockPausedAt !== null) {
      const pauseStartedAt = this.clockPausedAt;
      this.clockPausedAt = null;
      if (this.shotClock && this.shotClockSec > 0) {
        const effectivePauseStart = Math.max(pauseStartedAt, this.shotClock.startedAt);
        const delta = Math.max(0, Date.now() - effectivePauseStart);
        if (delta > 0) {
          this.shotClock = {
            ...this.shotClock,
            startedAt: this.shotClock.startedAt + delta,
            deadlineAt: this.shotClock.deadlineAt + delta,
          };
          this.cb.onShotClock?.(this.shotClock);
        }
      }
      if (
        this.aiResumeAfterPause &&
        !this.inPlayback &&
        this.mode === 'ai' &&
        this.state.phase !== 'over' &&
        this.state.turn !== this.seat
      ) {
        this.aiResumeAfterPause = false;
        this.scheduleAiTurn(120);
      }
    }
  }

  undo(): boolean {
    if (this.mode !== 'practice' || MODE_CAPABILITIES[this.effectiveMode].isChallenge || this.undoStack.length === 0) return false;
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
    const seed = Math.floor(this.rng() * 0xffffffff) >>> 0;
    const fresh = createDrillState(drill, seed, this.variant, this.playerCount);
    this.disruptionSeats = createSeatDisruptionStates(
      this.playerCount,
      this.players.map((p) => p.cigaretteId ?? DEFAULT_CIGARETTE_ID),
      this.setupMode,
    );
    this.shooterDr = createInitialDrState(fresh.turn);
    this.match.state = cloneState(fresh);
    this.state = cloneState(fresh);
    this.cb.onFrame(this.state);
  }

  replaceState(state: GameState): void {
    if (this.disposed) return;
    this.clearAiTimers();
    this.clearFlukeTimer();
    this.pendingFluke = null;
    this.pendingAiApologySeat = null;
    this.cb.onFlukePending?.(null);
    this.undoStack.length = 0;
    const fresh = cloneState(state);
    this.disruptionSeats = createSeatDisruptionStates(
      this.playerCount,
      this.players.map((p) => p.cigaretteId ?? DEFAULT_CIGARETTE_ID),
      this.setupMode,
    );
    this.shooterDr = createInitialDrState(fresh.turn);
    this.match.state = cloneState(fresh);
    this.state = fresh;
    this.inPlayback = false;
    this.startLocalShotClock();
    this.cb.onFrame(cloneState(fresh));
  }

  setCustomState(state: GameState): void {
    this.replaceState(state);
  }

  dispose(): void {
    this.disposed = true;
    this.clearAiTimers();
    this.clearFlukeTimer();
    this.stopShotClockTimer();
    this.shotClock = null;
    this.pendingFluke = null;
    this.pendingAiApologySeat = null;
  }

  private ensureShotClockTimer(): void {
    if (this.shotClockSec <= 0 || this.shotClockTimer !== null) return;
    const timer = setInterval(() => {
      if (this.disposed || this.inPlayback || this.clockPausedAt !== null) return;
      if (!this.shotClock || this.match.state.phase === 'over') return;
      if (!isShotClockExpired(this.shotClock, Date.now())) return;
      this.handleLocalShotClockExpired();
    }, 250);
    (timer as { unref?: () => void }).unref?.();
    this.shotClockTimer = timer;
  }

  private stopShotClockTimer(): void {
    if (this.shotClockTimer !== null) {
      clearInterval(this.shotClockTimer);
      this.shotClockTimer = null;
    }
  }

  private startLocalShotClock(): void {
    if (this.shotClockSec <= 0 || this.match.state.phase === 'over') {
      this.clearLocalShotClock();
      return;
    }
    this.shotClock = createShotClockState(this.match.state.turn, Date.now(), this.shotClockSec);
    this.cb.onShotClock?.(this.shotClock);
  }

  private clearLocalShotClock(): void {
    if (this.shotClock !== null) {
      this.shotClock = null;
      this.cb.onShotClock?.(null);
    }
  }

  private handleLocalShotClockExpired(): void {
    if (this.disposed || this.match.state.phase === 'over') return;
    const offenderSeat = this.match.state.turn;
    const ruling = this.match.timeout(offenderSeat);
    if (!ruling) {
      this.clearLocalShotClock();
      return;
    }
    this.clearAiTurnTimers();
    this.humanPotRun = 0;
    if (this.pendingFluke) {
      if (this.pendingFluke.seat === offenderSeat) {
        this.resolveLocalFluke('snubbed');
      } else {
        this.clearFlukeTimer();
        this.pendingFluke = null;
        this.cb.onFlukePending?.(null);
      }
    }
    this.state = cloneState(ruling.state);
    if (this.state.phase === 'over') {
      this.clearLocalShotClock();
    } else {
      this.startLocalShotClock();
    }
    this.cb.onUpdate(this.state, ruling.calls);
    if (this.mode === 'ai' && this.state.phase !== 'over' && this.state.turn !== this.seat) {
      this.scheduleAiTurn();
    }
  }

  private clearFlukeTimer(): void {
    if (this.flukeTimer !== null) {
      clearTimeout(this.flukeTimer);
      this.flukeTimer = null;
    }
  }

  private resolveLocalFluke(outcome: EtiquetteResolutionKind): void {
    const cur = this.pendingFluke;
    if (!cur) return;
    this.clearFlukeTimer();
    this.pendingFluke = null;
    this.cb.onFlukePending?.(null);
    if (this.disposed) return;
    const state = createDefaultSportsmanship();
    state.rating = this.localSrRating;
    state.recentSnubStreak = this.localSnubStreak;
    const res = applyEtiquetteOutcome(state, outcome);
    this.localSrRating = res.next.rating;
    this.localSnubStreak = res.next.recentSnubStreak;
    this.cb.onEtiquette?.({
      id: cur.id,
      seat: cur.seat,
      kind: outcome,
      reason: cur.reason,
      sanctionLevel: res.sanctionLevel,
      srDelta: res.srDelta,
      rewardMultiplier: res.rewardMultiplier,
      ts: Date.now(),
    });
  }

  private scheduleAiApology(aiSeat: number): void {
    if (this.aiApologyTimer !== null) {
      clearTimeout(this.aiApologyTimer);
      this.aiApologyTimer = null;
    }
    this.aiApologyTimer = setTimeout(() => {
      this.aiApologyTimer = null;
      if (this.disposed) return;
      this.cb.onEmote?.({ seat: aiSeat, emote: 'apologize', ts: Date.now() });
    }, 450);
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
    this.aiTurnDisruption = 0;
    this.aiDisruptHoldApplied = false;
    this.aiAimHoldTicksRemaining = 0;
  }

  private clearAiTimers(): void {
    this.clearAiTurnTimers();
    if (this.aiReactionTimer !== null) {
      clearTimeout(this.aiReactionTimer);
      this.aiReactionTimer = null;
    }
    if (this.aiApologyTimer !== null) {
      clearTimeout(this.aiApologyTimer);
      this.aiApologyTimer = null;
    }
  }

  private scheduleAiTurn(extraDelayMs = 0): void {
    this.clearAiTurnTimers();
    this.aiResumeAfterPause = false;
    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
      if (this.disposed || this.match.state.phase === 'over' || this.match.state.turn === this.seat) return;
      if (this.clockPausedAt !== null) {
        this.aiResumeAfterPause = true;
        return;
      }
      const activeSeat = this.match.state.turn;

      if (this.match.state.canPutBack) {
        const decision = chooseAiDecision(this.match.state, this.difficulty);
        if (decision === 'putBack' || decision === 'replace') {
          const ruling = this.match.decide(activeSeat, decision);
          if (ruling) {
            this.state = cloneState(ruling.state);
            this.startLocalShotClock();
            this.cb.onUpdate(this.state, ruling.calls);
            if (this.state.phase !== 'over' && this.state.turn !== this.seat) {
              this.scheduleAiTurn();
            }
            return;
          }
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

      const cmd = chooseAiShot(this.match.state, this.difficulty, this.aiRand);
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
        const totalSteps = AI_AIM_STEPS + AI_FEATHER_STEPS;
        this.aiPoseTimer = setInterval(() => {
          if (this.disposed) {
            this.clearAiTimers();
            return;
          }
          if (step > 0 && step <= AI_AIM_STEPS && this.aiAimHoldTicksRemaining > 0) {
            this.aiAimHoldTicksRemaining--;
          } else {
            step++;
          }
          const isAiming = step <= AI_AIM_STEPS;
          let pull: number;
          if (isAiming) {
            pull = 0.02 + 0.008 * Math.sin((step / AI_AIM_STEPS) * Math.PI * 2);
          } else {
            const f = (step - AI_AIM_STEPS) / AI_FEATHER_STEPS;
            const targetPull = Math.min(0.28, cmd.shot.speed * 0.06);
            pull =
              f < 0.5
                ? 0.02 + 0.025 * Math.sin(f * Math.PI * 2)
                : 0.02 + ((f - 0.5) / 0.5) * targetPull;
          }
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
            m: isAiming ? 'aiming' : 'feathering',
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
            const disruptionStrength = this.aiTurnDisruption;
            this.clearAiTurnTimers();
            if (this.disposed || this.match.state.phase === 'over' || this.match.state.turn !== activeSeat) return;
            const finalCmd =
              disruptionStrength > 0
                ? applyDisruptionJitter(this.match.state, cmd, this.difficulty, disruptionStrength, this.aiRand)
                : cmd;
            this.humanPotRun = 0;
            const pre = cloneState(this.match.state);
            const usedMaintenance = { ...(this.seatMaintenance[activeSeat] ?? FULL_CUE_MAINTENANCE) };
            const res = this.match.shoot(activeSeat, finalCmd);
            if (res) {
              this.state = cloneState(res.state);
              const pendingNow = this.trackShotFluke(activeSeat, pre, res);
              this.inPlayback = true;
              this.clearLocalShotClock();
              this.cb.onShot(activeSeat, finalCmd, { ...res, state: this.state }, usedMaintenance);
              if (pendingNow !== null && this.pendingFluke?.id === pendingNow.fluke.id) {
                this.cb.onFlukePending?.(this.pendingFluke, pendingNow.now);
              }
            }
          }
        }, AI_POSE_TICK_MS);
      };

      const aiStock = this.match.state.chalkStock?.[activeSeat] ?? CHALK_STOCK_INITIAL;
      if ((this.match.state.chalk[activeSeat] ?? CHALK_INITIAL) < CHALK_AI_THRESHOLD && (this.match.infiniteChalkStock || aiStock > 0)) {
        let chalkStep = 0;
        const chalkSteps = AI_CHALK_STEPS;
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
              this.cb.onChalk?.(activeSeat, next, this.state.chalkStock?.[activeSeat]);
            }
            startAimSequence();
          }
        }, AI_CHALK_TICK_MS);
        return;
      }

      startAimSequence();
    }, AI_THINK_DELAY_MS + Math.max(0, extraDelayMs));
  }
}

function rebaseDisruptionStateToLocal(
  state: SeatDisruptionState,
  serverNow?: number,
): SeatDisruptionState {
  const ref = typeof serverNow === 'number' && Number.isFinite(serverNow) ? serverNow : Date.now();
  const remainingMs = state.busyUntil > ref ? Math.min(60_000, state.busyUntil - ref) : 0;
  return {
    ...state,
    busyUntil: remainingMs > 0 ? Date.now() + remainingMs : 0,
  };
}

function rebaseServerTimestampToLocal(serverTs: number, serverNow?: number): number {
  const localNow = Date.now();
  if (typeof serverNow !== 'number' || !Number.isFinite(serverNow)) {
    return Number.isFinite(serverTs) ? serverTs : localNow;
  }
  const ageMs = Math.max(0, Math.min(15_000, serverNow - serverTs));
  return localNow - ageMs;
}

const SESSION_KEY = 'snooker_online_seat';
const SAVED_ROOM_CODE_RE = /^[A-Z0-9]{5}$/;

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
    if (
      typeof rec.code === 'string' &&
      SAVED_ROOM_CODE_RE.test(rec.code) &&
      typeof rec.token === 'string' &&
      rec.token.length > 0 &&
      rec.token.length <= 128 &&
      typeof rec.name === 'string' &&
      rec.name.length > 0 &&
      rec.name.length <= 64
    ) {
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

export function renameSavedOnlineSeat(previousKey: UserKey, nextUsername: string): void {
  const saved = loadSavedOnlineSeat();
  if (!saved) return;
  if (normalizeUsername(saved.name)?.key !== previousKey) return;
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...saved, name: nextUsername }));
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
      shotClockSec?: ShotClockSec;
      cueBag?: CueBagSpec;
      cueStyle?: CueStyleId;
      cigaretteId?: CigaretteBrandId;
    }
  | {
      kind: 'join';
      name: string;
      code: string;
      cueBag?: CueBagSpec;
      cueStyle?: CueStyleId;
      cigaretteId?: CigaretteBrandId;
    }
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
  shotClockSec: ShotClockSec = DEFAULT_SHOT_CLOCK_SEC;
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
  private disruptionSeats: SeatDisruptionState[] = [];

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
      this.shotClockSec = parseShotClockSec(action.shotClockSec, DEFAULT_SHOT_CLOCK_SEC);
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
    if (now - this.lastPoseAt < 90) return;
    this.lastPoseAt = now;
    this.send({ t: 'pose', p: pose });
  }

  sendPresence(presence: SeatPresence): void {
    if (this.role !== 'player') return;
    const now = performance.now();
    const changed = presence.m !== this.lastPresenceActivity;
    const minInterval = changed ? 30 : 65;
    if (now - this.lastPresenceAt < minInterval) return;
    this.lastPresenceAt = now;
    this.lastPresenceActivity = presence.m;
    this.send({ t: 'presence', p: presence });
  }

  sendEmote(emote: EmoteId): void {
    if (this.role !== 'player') return;
    this.send({ t: 'emote', emote });
  }

  disrupt(
    kind: DisruptionKind,
    targetBall?: number,
    pocketId?: number,
    _sight?: DisruptionSightline,
    _actorSeat?: number,
    _shooterActivity?: string,
    aim?: SmokeAimTarget,
  ): boolean {
    if (this.role !== 'player') return false;
    this.send({
      t: 'disrupt',
      kind,
      ...(targetBall !== undefined ? { targetBall } : {}),
      ...(pocketId !== undefined ? { pocketId } : {}),
      ...(aim !== undefined ? { aim } : {}),
    });
    return true;
  }

  getDisruptionStates(): readonly SeatDisruptionState[] {
    return this.disruptionSeats.slice();
  }

  sendLoadout(cueStyle?: CueStyleId, cigaretteId?: CigaretteBrandId): void {
    if (this.role !== 'player') return;
    if (cueStyle === undefined && cigaretteId === undefined) return;
    this.send({
      t: 'loadout',
      ...(cueStyle !== undefined ? { cueStyle } : {}),
      ...(cigaretteId !== undefined ? { cigaretteId } : {}),
    });
  }

  renameLocalPlayer(name: string): void {
    if (this.disposed) return;
    const nextName = normalizeUsername(name)?.username ?? this.playerName;
    this.playerName = nextName;
    if (this.role === 'player' && this.code && this.token) {
      try {
        sessionStorage.setItem(
          SESSION_KEY,
          JSON.stringify({ code: this.code, token: this.token, name: nextName }),
        );
      } catch {
        void 0;
      }
    }
    if (this.role === 'player' && this.seat !== null && this.players[this.seat]) {
      if (this.players[this.seat].name !== nextName) {
        this.players = this.players.map((p, i) => (i === this.seat ? { ...p, name: nextName } : p));
        this.cb.onPlayers(this.players);
      }
    }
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
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cb.onConnection?.('connecting', this.rttMs);
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.disposed || ws !== this.ws) return;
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
          tableTier: action.tableTier,
          setupMode: action.setupMode,
          handicap: action.handicap,
          ...(action.shotClockSec !== undefined ? { shotClockSec: action.shotClockSec } : {}),
          cueBag: action.cueBag,
          ...(action.cueStyle !== undefined ? { cueStyle: action.cueStyle } : {}),
          ...(action.cigaretteId !== undefined ? { cigaretteId: action.cigaretteId } : {}),
        });
      } else if (action.kind === 'join') {
        this.send({
          t: 'join',
          v: PROTOCOL,
          name: action.name,
          code: action.code,
          cueBag: action.cueBag,
          ...(action.cueStyle !== undefined ? { cueStyle: action.cueStyle } : {}),
          ...(action.cigaretteId !== undefined ? { cigaretteId: action.cigaretteId } : {}),
        });
      } else if (action.kind === 'spectate') {
        this.send({ t: 'spectate', v: PROTOCOL, name: action.name, code: action.code });
      } else {
        this.send({ t: 'rejoin', v: PROTOCOL, code: action.code, token: action.token });
      }
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.pingTimer = setInterval(() => {
        if (this.disposed || ws !== this.ws) return;
        this.send({ t: 'ping', ts: Date.now() });
      }, 10_000);
    });

    ws.addEventListener('message', (ev) => {
      if (this.disposed || ws !== this.ws || typeof ev.data !== 'string') return;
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

    ws.addEventListener('error', () => {
      if (this.disposed || ws !== this.ws) return;
    });

    ws.addEventListener('close', (ev) => {
      if (this.disposed || ws !== this.ws) return;
      this.ws = null;
      this.clearTimers();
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
          this.reconnectTimer = null;
          this.connect({ kind: 'rejoin', code: this.code, token: this.token, name: this.playerName });
        }, delay);
      } else if (this.role === 'spectator' && this.code && !this.replaced) {
        const delay = Math.min(8000, 600 * 2 ** this.reconnectAttempt);
        this.reconnectAttempt++;
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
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
        this.disruptionSeats = Array.isArray(msg.disruptionSeats)
          ? msg.disruptionSeats.map((s) => rebaseDisruptionStateToLocal(s, msg.serverNow))
          : createSeatDisruptionStates(
              msg.playerCount,
              msg.players.map((p) => p.cigaretteId ?? DEFAULT_CIGARETTE_ID),
              this.setupMode,
            );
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
        const roomFluke = parsePendingFlukeAck(msg.pendingFluke);
        const roomServerNow = typeof msg.serverNow === 'number' && Number.isFinite(msg.serverNow) ? msg.serverNow : undefined;
        this.shotClockSec = parseShotClockSec(msg.shotClockSec, DEFAULT_SHOT_CLOCK_SEC);
        const roomClock = rebaseShotClockToLocal(parseShotClockState(msg.shotClock), roomServerNow);
        const activeActions = Array.isArray(msg.activeActions)
          ? msg.activeActions.map((raw) => {
              const parsed = parseSeatActiveAction(raw);
              if (!parsed) return null;
              return { ...parsed, startedAtMs: rebaseServerTimestampToLocal(parsed.startedAtMs, roomServerNow) };
            })
          : undefined;
        const activeEmotes = Array.isArray(msg.activeEmotes)
          ? msg.activeEmotes.map((ev) =>
              ev ? { ...ev, ts: rebaseServerTimestampToLocal(ev.ts, roomServerNow) } : null,
            )
          : undefined;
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
          ...(msg.presences !== undefined ? { presences: msg.presences } : {}),
          ...(activeActions !== undefined ? { activeActions } : {}),
          ...(activeEmotes !== undefined ? { activeEmotes } : {}),
          ...(roomFluke ? { pendingFluke: roomFluke } : msg.pendingFluke === null ? { pendingFluke: null } : {}),
          ...(roomServerNow !== undefined ? { serverNow: roomServerNow } : {}),
          disruptionSeats: this.disruptionSeats.slice(),
          shotClockSec: this.shotClockSec,
          shotClock: roomClock,
        });
        return;
      case 'players':
        this.players = msg.players;
        if (Array.isArray(msg.disruptionSeats)) {
          this.disruptionSeats = msg.disruptionSeats.map((s) =>
            rebaseDisruptionStateToLocal(s, msg.serverNow),
          );
        }
        this.cb.onPlayers(msg.players);
        return;
      case 'spectators':
        this.spectators = msg.spectators;
        this.cb.onSpectators?.(msg.spectators);
        return;
      case 'frame':
        this.state = msg.state;
        this.cb.onFlukePending?.(null);
        this.disruptionSeats = createSeatDisruptionStates(
          this.playerCount,
          this.players.map((p) => p.cigaretteId ?? DEFAULT_CIGARETTE_ID),
          this.setupMode,
        );
        if (msg.shotClock !== undefined) {
          this.cb.onShotClock?.(rebaseShotClockToLocal(parseShotClockState(msg.shotClock), msg.serverNow));
        }
        this.cb.onFrame(msg.state);
        return;
      case 'shot': {
        this.state = msg.result.state;
        const usedMaintenance = {
          ...normalizeMaintenanceState(
            msg.shotMaintenance ?? this.seatMaintenance[msg.seat] ?? FULL_CUE_MAINTENANCE,
          ),
        };
        if (msg.shotClock !== undefined) {
          this.cb.onShotClock?.(rebaseShotClockToLocal(parseShotClockState(msg.shotClock), msg.serverNow));
        }
        this.cb.onShot(msg.seat, msg.cmd, msg.result, usedMaintenance);
        if (msg.pendingFluke !== undefined) {
          const parsedShotFluke = parsePendingFlukeAck(msg.pendingFluke);
          const shotServerNow =
            typeof msg.serverNow === 'number' && Number.isFinite(msg.serverNow) ? msg.serverNow : undefined;
          this.cb.onFlukePending?.(parsedShotFluke, shotServerNow);
        }
        if (Array.isArray(msg.seatMaintenance)) {
          this.seatMaintenance = msg.seatMaintenance.map((m) => ({ ...normalizeMaintenanceState(m) }));
        }
        return;
      }
      case 'update':
        this.state = msg.state;
        if (msg.pendingFluke !== undefined) {
          const parsedUpdateFluke = parsePendingFlukeAck(msg.pendingFluke);
          const updateServerNow =
            typeof msg.serverNow === 'number' && Number.isFinite(msg.serverNow) ? msg.serverNow : undefined;
          this.cb.onFlukePending?.(parsedUpdateFluke, updateServerNow);
        }
        if (msg.shotClock !== undefined) {
          this.cb.onShotClock?.(rebaseShotClockToLocal(parseShotClockState(msg.shotClock), msg.serverNow));
        }
        this.cb.onUpdate(msg.state, msg.calls);
        return;
      case 'reject':
        this.state = msg.state;
        if (msg.shotClock !== undefined) {
          this.cb.onShotClock?.(rebaseShotClockToLocal(parseShotClockState(msg.shotClock), msg.serverNow));
        }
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
      case 'etiquette': {
        this.cb.onFlukePending?.(null);
        const parsedEtiquette = parseEtiquetteResolution(msg.event);
        if (parsedEtiquette) {
          this.cb.onEtiquette?.(parsedEtiquette);
        }
        return;
      }
      case 'disrupt': {
        const rebased = rebaseDisruptionStateToLocal(msg.seatState, msg.serverNow);
        const rebasedEvent: DisruptionEvent = {
          ...msg.event,
          startedAtMs: rebaseServerTimestampToLocal(msg.event.startedAtMs, msg.serverNow),
        };
        if (rebasedEvent.seat >= 0 && rebasedEvent.seat < this.disruptionSeats.length) {
          this.disruptionSeats[rebasedEvent.seat] = rebased;
        }
        if (this.state && Array.isArray(msg.chalkStock)) {
          this.state = { ...this.state, chalkStock: msg.chalkStock.slice() };
        }
        this.cb.onDisrupt?.(rebasedEvent, rebased, msg.chalkStock?.slice());
        return;
      }
      case 'chalk':
        if (this.state && msg.seat >= 0 && msg.seat < this.state.chalk.length) {
          const prevTip = this.state.chalk[msg.seat] ?? CHALK_INITIAL;
          const chalk = this.state.chalk.slice();
          chalk[msg.seat] = msg.chalk;
          const chalkStock = this.state.chalkStock
            ? this.state.chalkStock.slice()
            : new Array<number>(this.state.chalk.length).fill(CHALK_STOCK_INITIAL);
          if (typeof msg.chalkStock === 'number' && Number.isFinite(msg.chalkStock)) {
            chalkStock[msg.seat] = msg.chalkStock;
          } else {
            const applied = Math.max(0, msg.chalk - prevTip);
            chalkStock[msg.seat] = consumeChalkStock(
              chalkStock[msg.seat] ?? CHALK_STOCK_INITIAL,
              chalkStockCostForTipRub(prevTip, applied),
            );
          }
          this.state = { ...this.state, chalk, chalkStock };
          this.cb.onChalk?.(msg.seat, msg.chalk, chalkStock[msg.seat]);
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
