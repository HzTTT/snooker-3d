import {
  PLAYING_CUE_PHYSICS,
  isBreakCueId,
  isChalkBrandId,
  isCueTipId,
  isSetupMode,
  isTableTierId,
  normalizeMaintenanceState,
} from './equipment.ts';
import type { CueBagSpec, CueMaintenanceState, SetupMode, TableTierId } from './equipment.ts';
import { Match, isShotCmd } from './match.ts';
import type { MatchOptions, Ruling, ShotCmd, ShotResult } from './match.ts';
import { cloneGameState } from './rules.ts';
import type { GameState, Phase } from './rules.ts';
import { VARIANTS, isGameVariant } from './variants.ts';
import type { GameVariant } from './variants.ts';

export const REPLAY_VERSION = 1 as const;
export const MAX_REPLAY_BYTES = 1_048_576;
export const MAX_REPLAY_ACTIONS = 20_000;
export const MAX_REPLAY_CARD_ID_LENGTH = 64;
export const MAX_REPLAY_BEST_OF = 99;
const MAX_SCORE_ABS = 1_000_000;
const MAX_RACE_TARGET = 1_000;
const MAX_UINT32 = 0xffffffff;

export type ReplayAction =
  | { readonly t: 'shoot'; readonly seat: number; readonly cmd: ShotCmd; readonly expectedHash?: number }
  | { readonly t: 'decide'; readonly seat: number; readonly what: 'putBack' | 'replace' }
  | { readonly t: 'concede'; readonly seat: number }
  | { readonly t: 'next' }
  | { readonly t: 'chalk'; readonly seat: number; readonly amount: number }
  | { readonly t: 'play_card'; readonly seat: number; readonly cardId: string }
  | { readonly t: 'shotClockTimeout'; readonly seat: number }
  | { readonly t: 'setSeatMaintenance'; readonly seat: number; readonly maintenance: Partial<CueMaintenanceState> };

export interface MatchRecording {
  readonly version: typeof REPLAY_VERSION;
  readonly bestOf: number;
  readonly seed: number;
  readonly options: MatchOptions;
  readonly actions: readonly ReplayAction[];
}

export interface ReplayHashMismatch {
  readonly actionIndex: number;
  readonly shotIndex: number;
  readonly seat: number;
  readonly expectedHash: number;
  readonly actualHash: number;
}

export interface ReplayResult {
  readonly ok: boolean;
  readonly finalState: GameState | null;
  readonly stepHashes: readonly number[];
  readonly mismatches: readonly ReplayHashMismatch[];
  readonly failedAtIndex: number | null;
  readonly error: string | null;
}

export interface PreStateSummary {
  readonly phase: Phase;
  readonly turn: number;
  readonly scores: readonly number[];
  readonly onCount: number;
}

export interface DesyncReport {
  readonly variant: GameVariant;
  readonly mode: string;
  readonly roomCode?: string;
  readonly seat?: number | null;
  readonly shotNo: number;
  readonly expectedHash: number;
  readonly actualHash: number;
  readonly seed?: number;
  readonly cmd?: ShotCmd;
  readonly preStateSummary: PreStateSummary;
  readonly clientTs: number;
}

export interface BuildDesyncReportInput {
  readonly preState: GameState;
  readonly mode: string;
  readonly expectedHash: number;
  readonly actualHash: number;
  readonly clientTs: number;
  readonly roomCode?: string;
  readonly seat?: number | null;
  readonly cmd?: ShotCmd;
  readonly seed?: number;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isValidSeat(v: unknown, playerCount: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < playerCount;
}

function cloneShotCmd(cmd: ShotCmd): ShotCmd {
  return {
    shot: {
      dx: cmd.shot.dx,
      dz: cmd.shot.dz,
      ec: cmd.shot.ec,
      es: cmd.shot.es,
      oa: cmd.shot.oa,
      ob: cmd.shot.ob,
      speed: cmd.shot.speed,
    },
    nominated: cmd.nominated,
    cue: cmd.cue ? [cmd.cue[0], cmd.cue[1]] : null,
  };
}

function cloneMaintenance(m: Partial<CueMaintenanceState>): Partial<CueMaintenanceState> {
  const out: { chalkCondition?: number; tipHealth?: number } = {};
  if (m.chalkCondition !== undefined) out.chalkCondition = m.chalkCondition;
  if (m.tipHealth !== undefined) out.tipHealth = m.tipHealth;
  return out;
}

function cloneMatchOptions(options?: MatchOptions): MatchOptions {
  if (!options) return {};
  const out: MatchOptions = {};
  if (options.variant !== undefined) out.variant = options.variant;
  if (options.playerCount !== undefined) out.playerCount = options.playerCount;
  if (options.tableTier !== undefined) out.tableTier = options.tableTier;
  if (options.setupMode !== undefined) out.setupMode = options.setupMode;
  if (options.seatBags !== undefined) out.seatBags = options.seatBags.map((b) => ({ ...b }));
  if (options.seatMaintenance !== undefined) {
    out.seatMaintenance = options.seatMaintenance.map((m) => ({ ...m }));
  }
  if (options.startingScores !== undefined) out.startingScores = options.startingScores.slice();
  if (options.raceTargets !== undefined) out.raceTargets = options.raceTargets.slice();
  if (options.infiniteChalkStock !== undefined) out.infiniteChalkStock = options.infiniteChalkStock;
  return out;
}

function cloneAction(action: ReplayAction): ReplayAction {
  switch (action.t) {
    case 'shoot':
      return {
        t: 'shoot',
        seat: action.seat,
        cmd: cloneShotCmd(action.cmd),
        ...(action.expectedHash !== undefined ? { expectedHash: action.expectedHash } : {}),
      };
    case 'decide':
      return { t: 'decide', seat: action.seat, what: action.what };
    case 'concede':
      return { t: 'concede', seat: action.seat };
    case 'next':
      return { t: 'next' };
    case 'chalk':
      return { t: 'chalk', seat: action.seat, amount: action.amount };
    case 'play_card':
      return { t: 'play_card', seat: action.seat, cardId: action.cardId };
    case 'shotClockTimeout':
      return { t: 'shotClockTimeout', seat: action.seat };
    case 'setSeatMaintenance':
      return {
        t: 'setSeatMaintenance',
        seat: action.seat,
        maintenance: cloneMaintenance(action.maintenance),
      };
  }
}

function parseCueBag(raw: unknown): CueBagSpec | null {
  if (!isPlainObject(raw)) return null;
  if (
    typeof raw.cueStyle !== 'string' ||
    !Object.prototype.hasOwnProperty.call(PLAYING_CUE_PHYSICS, raw.cueStyle)
  ) {
    return null;
  }
  if (!isBreakCueId(raw.breakCue) || !isCueTipId(raw.tipId) || !isChalkBrandId(raw.chalkId)) {
    return null;
  }
  return {
    cueStyle: raw.cueStyle,
    breakCue: raw.breakCue,
    tipId: raw.tipId,
    chalkId: raw.chalkId,
  };
}

function parseFullMaintenance(raw: unknown): CueMaintenanceState | null {
  if (!isPlainObject(raw)) return null;
  if (!isFiniteNum(raw.chalkCondition) || raw.chalkCondition < 0 || raw.chalkCondition > 100) return null;
  if (!isFiniteNum(raw.tipHealth) || raw.tipHealth < 0 || raw.tipHealth > 100) return null;
  return {
    chalkCondition: raw.chalkCondition,
    tipHealth: raw.tipHealth,
  };
}

function parsePartialMaintenance(raw: unknown): Partial<CueMaintenanceState> | null {
  if (!isPlainObject(raw)) return null;
  const out: { chalkCondition?: number; tipHealth?: number } = {};
  if (raw.chalkCondition !== undefined) {
    if (!isFiniteNum(raw.chalkCondition) || raw.chalkCondition < 0 || raw.chalkCondition > 100) return null;
    out.chalkCondition = raw.chalkCondition;
  }
  if (raw.tipHealth !== undefined) {
    if (!isFiniteNum(raw.tipHealth) || raw.tipHealth < 0 || raw.tipHealth > 100) return null;
    out.tipHealth = raw.tipHealth;
  }
  return out;
}

function parseMatchOptions(
  raw: unknown,
): { readonly options: MatchOptions; readonly variant: GameVariant; readonly playerCount: number } | null {
  if (!isPlainObject(raw)) return null;

  let variant: GameVariant = 'snooker';
  const options: MatchOptions = {};
  if (raw.variant !== undefined) {
    if (!isGameVariant(raw.variant)) return null;
    variant = raw.variant;
    options.variant = variant;
  }

  const spec = VARIANTS[variant];
  let playerCount = spec.defaultPlayers;
  if (raw.playerCount !== undefined) {
    if (
      typeof raw.playerCount !== 'number' ||
      !Number.isInteger(raw.playerCount) ||
      !spec.supportedPlayers.includes(raw.playerCount)
    ) {
      return null;
    }
    playerCount = raw.playerCount;
    options.playerCount = playerCount;
  }

  if (raw.tableTier !== undefined) {
    if (!isTableTierId(raw.tableTier)) return null;
    options.tableTier = raw.tableTier as TableTierId;
  }

  if (raw.setupMode !== undefined) {
    if (!isSetupMode(raw.setupMode)) return null;
    options.setupMode = raw.setupMode as SetupMode;
  }

  if (raw.seatBags !== undefined) {
    if (!Array.isArray(raw.seatBags) || raw.seatBags.length > playerCount) return null;
    const bags: CueBagSpec[] = [];
    for (let i = 0; i < raw.seatBags.length; i++) {
      const parsed = parseCueBag(raw.seatBags[i]);
      if (!parsed) return null;
      bags.push(parsed);
    }
    options.seatBags = bags;
  }

  if (raw.seatMaintenance !== undefined) {
    if (!Array.isArray(raw.seatMaintenance) || raw.seatMaintenance.length > playerCount) return null;
    const list: CueMaintenanceState[] = [];
    for (let i = 0; i < raw.seatMaintenance.length; i++) {
      const parsed = parseFullMaintenance(raw.seatMaintenance[i]);
      if (!parsed) return null;
      list.push(parsed);
    }
    options.seatMaintenance = list;
  }

  if (raw.startingScores !== undefined) {
    if (!Array.isArray(raw.startingScores) || raw.startingScores.length > playerCount) return null;
    const scores: number[] = [];
    for (let i = 0; i < raw.startingScores.length; i++) {
      const v = raw.startingScores[i];
      if (!isFiniteNum(v) || Math.abs(v) > MAX_SCORE_ABS) return null;
      scores.push(v);
    }
    options.startingScores = scores;
  }

  if (raw.raceTargets !== undefined) {
    if (!Array.isArray(raw.raceTargets) || raw.raceTargets.length > playerCount) return null;
    const targets: number[] = [];
    for (let i = 0; i < raw.raceTargets.length; i++) {
      const v = raw.raceTargets[i];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_RACE_TARGET) return null;
      targets.push(v);
    }
    options.raceTargets = targets;
  }

  if (raw.infiniteChalkStock !== undefined) {
    if (typeof raw.infiniteChalkStock !== 'boolean') return null;
    options.infiniteChalkStock = raw.infiniteChalkStock;
  }

  return { options, variant, playerCount };
}

function parseReplayAction(raw: unknown, playerCount: number, numBalls: number): ReplayAction | null {
  if (!isPlainObject(raw)) return null;
  switch (raw.t) {
    case 'shoot': {
      if (!isValidSeat(raw.seat, playerCount)) return null;
      if (!isShotCmd(raw.cmd, numBalls)) return null;
      let expectedHash: number | undefined;
      if (raw.expectedHash !== undefined) {
        if (
          typeof raw.expectedHash !== 'number' ||
          !Number.isInteger(raw.expectedHash) ||
          raw.expectedHash < 0 ||
          raw.expectedHash > MAX_UINT32
        ) {
          return null;
        }
        expectedHash = raw.expectedHash;
      }
      return {
        t: 'shoot',
        seat: raw.seat,
        cmd: cloneShotCmd(raw.cmd),
        ...(expectedHash !== undefined ? { expectedHash } : {}),
      };
    }
    case 'decide': {
      if (!isValidSeat(raw.seat, playerCount)) return null;
      if (raw.what !== 'putBack' && raw.what !== 'replace') return null;
      return { t: 'decide', seat: raw.seat, what: raw.what };
    }
    case 'concede': {
      if (!isValidSeat(raw.seat, playerCount)) return null;
      return { t: 'concede', seat: raw.seat };
    }
    case 'next': {
      return { t: 'next' };
    }
    case 'chalk': {
      if (!isValidSeat(raw.seat, playerCount)) return null;
      if (!isFiniteNum(raw.amount) || raw.amount <= 0 || raw.amount > 1) return null;
      return { t: 'chalk', seat: raw.seat, amount: raw.amount };
    }
    case 'play_card': {
      if (!isValidSeat(raw.seat, playerCount)) return null;
      if (
        typeof raw.cardId !== 'string' ||
        raw.cardId.length === 0 ||
        raw.cardId.length > MAX_REPLAY_CARD_ID_LENGTH
      ) {
        return null;
      }
      return { t: 'play_card', seat: raw.seat, cardId: raw.cardId };
    }
    case 'shotClockTimeout': {
      if (!isValidSeat(raw.seat, playerCount)) return null;
      return { t: 'shotClockTimeout', seat: raw.seat };
    }
    case 'setSeatMaintenance': {
      if (!isValidSeat(raw.seat, playerCount)) return null;
      const maintenance = parsePartialMaintenance(raw.maintenance);
      if (!maintenance) return null;
      return { t: 'setSeatMaintenance', seat: raw.seat, maintenance };
    }
    default:
      return null;
  }
}

export class MatchRecorder {
  readonly match: Match;
  readonly bestOf: number;
  readonly seed: number;
  private readonly initialOptions: MatchOptions;
  private readonly _actions: ReplayAction[] = [];

  constructor(bestOf: number, seed: number, options?: MatchOptions) {
    this.bestOf = bestOf;
    this.seed = seed;
    this.initialOptions = cloneMatchOptions(options);
    this.match = new Match(bestOf, seed, this.initialOptions);
  }

  get state(): GameState {
    return this.match.state;
  }

  get winner(): number {
    return this.match.winner;
  }

  get actionCount(): number {
    return this._actions.length;
  }

  get actions(): readonly ReplayAction[] {
    return this._actions.map(cloneAction);
  }

  record(action: ReplayAction): void {
    this._actions.push(cloneAction(action));
  }

  shoot(seat: number, cmd: ShotCmd): ShotResult | null {
    const res = this.match.shoot(seat, cmd);
    if (res) {
      this._actions.push({
        t: 'shoot',
        seat,
        cmd: cloneShotCmd(cmd),
        expectedHash: res.hash,
      });
    }
    return res;
  }

  decide(seat: number, what: 'putBack' | 'replace'): Ruling | null {
    const res = this.match.decide(seat, what);
    if (res) {
      this._actions.push({ t: 'decide', seat, what });
    }
    return res;
  }

  concede(seat: number): Ruling | null {
    const res = this.match.concede(seat);
    if (res) {
      this._actions.push({ t: 'concede', seat });
    }
    return res;
  }

  next(): GameState | null {
    const res = this.match.next();
    if (res) {
      this._actions.push({ t: 'next' });
    }
    return res;
  }

  chalk(seat: number, amount: number): number | null {
    const res = this.match.chalk(seat, amount);
    if (res !== null) {
      this._actions.push({ t: 'chalk', seat, amount });
    }
    return res;
  }

  playCard(seat: number, cardId: string): { state: GameState; cardId: string } | null {
    const res = this.match.playCard(seat, cardId);
    if (res) {
      this._actions.push({ t: 'play_card', seat, cardId });
    }
    return res;
  }

  timeout(seat: number): Ruling | null {
    const res = this.match.timeout(seat);
    if (res) {
      this._actions.push({ t: 'shotClockTimeout', seat });
    }
    return res;
  }

  shotClockTimeout(seat: number): Ruling | null {
    return this.timeout(seat);
  }

  setSeatMaintenance(seat: number, maintenance: Partial<CueMaintenanceState>): void {
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.match.playerCount) return;
    const normalized = normalizeMaintenanceState(maintenance);
    this.match.setSeatMaintenance(seat, normalized);
    this._actions.push({
      t: 'setSeatMaintenance',
      seat,
      maintenance: { chalkCondition: normalized.chalkCondition, tipHealth: normalized.tipHealth },
    });
  }

  toRecording(): MatchRecording {
    return {
      version: REPLAY_VERSION,
      bestOf: this.bestOf,
      seed: this.seed,
      options: cloneMatchOptions(this.initialOptions),
      actions: this._actions.map(cloneAction),
    };
  }

  serialize(): string {
    return serializeRecording(this.toRecording());
  }
}

export function serializeRecording(recording: MatchRecording): string {
  return JSON.stringify(recording);
}

export function parseRecording(raw: unknown): MatchRecording | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length === 0 || raw.length > MAX_REPLAY_BYTES) return null;
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isPlainObject(obj)) return null;
  if (obj.version !== REPLAY_VERSION) return null;
  if (
    typeof obj.bestOf !== 'number' ||
    !Number.isInteger(obj.bestOf) ||
    obj.bestOf < 1 ||
    obj.bestOf > MAX_REPLAY_BEST_OF
  ) {
    return null;
  }
  if (typeof obj.seed !== 'number' || !Number.isSafeInteger(obj.seed)) {
    return null;
  }
  const parsedOpts = parseMatchOptions(obj.options);
  if (!parsedOpts) return null;

  if (!Array.isArray(obj.actions) || obj.actions.length > MAX_REPLAY_ACTIONS) return null;
  const spec = VARIANTS[parsedOpts.variant];
  const actions: ReplayAction[] = [];
  for (let i = 0; i < obj.actions.length; i++) {
    const act = parseReplayAction(obj.actions[i], parsedOpts.playerCount, spec.numBalls);
    if (!act) return null;
    actions.push(act);
  }

  return {
    version: REPLAY_VERSION,
    bestOf: obj.bestOf,
    seed: obj.seed,
    options: parsedOpts.options,
    actions,
  };
}

export function replayRecording(recording: MatchRecording): ReplayResult {
  const validated = parseRecording(recording);
  if (!validated) {
    return {
      ok: false,
      finalState: null,
      stepHashes: [],
      mismatches: [],
      failedAtIndex: null,
      error: 'invalid match recording',
    };
  }

  const match = new Match(validated.bestOf, validated.seed, validated.options);
  const stepHashes: number[] = [];
  const mismatches: ReplayHashMismatch[] = [];
  let shotIndex = 0;

  for (let i = 0; i < validated.actions.length; i++) {
    const action = validated.actions[i];
    switch (action.t) {
      case 'shoot': {
        const res = match.shoot(action.seat, action.cmd);
        if (!res) {
          return {
            ok: false,
            finalState: cloneGameState(match.state),
            stepHashes,
            mismatches,
            failedAtIndex: i,
            error: `shoot rejected at action ${i} (seat ${action.seat})`,
          };
        }
        stepHashes.push(res.hash);
        if (action.expectedHash !== undefined && res.hash !== action.expectedHash) {
          mismatches.push({
            actionIndex: i,
            shotIndex,
            seat: action.seat,
            expectedHash: action.expectedHash,
            actualHash: res.hash,
          });
        }
        shotIndex++;
        break;
      }
      case 'decide': {
        const res = match.decide(action.seat, action.what);
        if (!res) {
          return {
            ok: false,
            finalState: cloneGameState(match.state),
            stepHashes,
            mismatches,
            failedAtIndex: i,
            error: `decide(${action.what}) rejected at action ${i} (seat ${action.seat})`,
          };
        }
        break;
      }
      case 'concede': {
        const res = match.concede(action.seat);
        if (!res) {
          return {
            ok: false,
            finalState: cloneGameState(match.state),
            stepHashes,
            mismatches,
            failedAtIndex: i,
            error: `concede rejected at action ${i} (seat ${action.seat})`,
          };
        }
        break;
      }
      case 'next': {
        const res = match.next();
        if (!res) {
          return {
            ok: false,
            finalState: cloneGameState(match.state),
            stepHashes,
            mismatches,
            failedAtIndex: i,
            error: `next rejected at action ${i}`,
          };
        }
        break;
      }
      case 'chalk': {
        const res = match.chalk(action.seat, action.amount);
        if (res === null) {
          return {
            ok: false,
            finalState: cloneGameState(match.state),
            stepHashes,
            mismatches,
            failedAtIndex: i,
            error: `chalk rejected at action ${i} (seat ${action.seat})`,
          };
        }
        break;
      }
      case 'play_card': {
        const res = match.playCard(action.seat, action.cardId);
        if (!res) {
          return {
            ok: false,
            finalState: cloneGameState(match.state),
            stepHashes,
            mismatches,
            failedAtIndex: i,
            error: `play_card(${action.cardId}) rejected at action ${i} (seat ${action.seat})`,
          };
        }
        break;
      }
      case 'shotClockTimeout': {
        const res = match.timeout(action.seat);
        if (!res) {
          return {
            ok: false,
            finalState: cloneGameState(match.state),
            stepHashes,
            mismatches,
            failedAtIndex: i,
            error: `shotClockTimeout rejected at action ${i} (seat ${action.seat})`,
          };
        }
        break;
      }
      case 'setSeatMaintenance': {
        match.setSeatMaintenance(action.seat, action.maintenance);
        break;
      }
    }
  }

  const finalState = cloneGameState(match.state);
  if (mismatches.length > 0) {
    const first = mismatches[0];
    return {
      ok: false,
      finalState,
      stepHashes,
      mismatches,
      failedAtIndex: first.actionIndex,
      error: `hash mismatch at action ${first.actionIndex}: expected ${first.expectedHash}, got ${first.actualHash}`,
    };
  }

  return {
    ok: true,
    finalState,
    stepHashes,
    mismatches: [],
    failedAtIndex: null,
    error: null,
  };
}

export function summarizePreState(state: GameState): PreStateSummary {
  let onCount = 0;
  for (let i = 0; i < state.on.length; i++) {
    if (state.on[i]) onCount++;
  }
  return {
    phase: state.phase,
    turn: state.turn,
    scores: state.scores.slice(),
    onCount,
  };
}

export function buildDesyncReport(input: BuildDesyncReportInput): DesyncReport {
  const seed = input.seed !== undefined ? input.seed : input.preState.seed;
  return {
    variant: input.preState.variant,
    mode: input.mode,
    ...(input.roomCode !== undefined && input.roomCode.length > 0 ? { roomCode: input.roomCode } : {}),
    ...(input.seat !== undefined ? { seat: input.seat } : {}),
    shotNo: input.preState.shotNo,
    expectedHash: input.expectedHash,
    actualHash: input.actualHash,
    ...(Number.isFinite(seed) ? { seed } : {}),
    ...(input.cmd !== undefined ? { cmd: cloneShotCmd(input.cmd) } : {}),
    preStateSummary: summarizePreState(input.preState),
    clientTs: input.clientTs,
  };
}
