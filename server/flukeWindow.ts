import {
  FLUKE_ACK_WINDOW_MS,
  applyEtiquetteOutcome,
  createDefaultSportsmanship,
} from '../shared/etiquette.ts';
import type {
  EtiquetteResolutionKind,
  FlukeAssessment,
  FlukeReason,
  PendingFlukeAck,
  SanctionLevel,
} from '../shared/etiquette.ts';

export const FLUKE_PLAYBACK_BUFFER_MS = 1200;

export interface FlukeTransition {
  readonly id: string;
  readonly seat: number;
  readonly kind: EtiquetteResolutionKind;
  readonly reason: FlukeReason;
  readonly fallbackSanctionLevel: SanctionLevel;
  readonly fallbackSrDelta: number;
  readonly fallbackRewardMultiplier: number;
  readonly ts: number;
}

export class RoomFlukeTracker {
  private _pending: PendingFlukeAck | null = null;
  private readonly snubStreaks: number[];
  private readonly matchSnubs: boolean[];

  constructor(playerCount: number) {
    this.snubStreaks = new Array<number>(playerCount).fill(0);
    this.matchSnubs = new Array<boolean>(playerCount).fill(false);
  }

  get pending(): PendingFlukeAck | null {
    return this._pending;
  }

  hasSnubbedInMatch(seat: number): boolean {
    return this.matchSnubs[seat] === true;
  }

  resetForMatch(): void {
    this._pending = null;
    this.snubStreaks.fill(0);
    this.matchSnubs.fill(false);
  }

  clearPending(): void {
    this._pending = null;
  }

  isPendingFor(seat: number, now: number): boolean {
    return this._pending !== null && this._pending.seat === seat && now <= this._pending.deadlineAt;
  }

  openFromShot(
    seat: number,
    matchSeq: number,
    frameNo: number,
    shotNo: number,
    durationSec: number,
    watchFraction: number,
    fluke: FlukeAssessment | null,
    frameOver: boolean,
    now: number,
    bufferMs = 0,
  ): { priorSnub: FlukeTransition | null; opened: PendingFlukeAck | null } {
    const priorSnub = this.forceSnubPending(now);
    if (!fluke) {
      return { priorSnub, opened: null };
    }
    const playbackMs = Math.max(0, Math.round(durationSec * 1000 * watchFraction)) + Math.max(0, Math.round(bufferMs));
    const openedAt = now + playbackMs;
    const opened: PendingFlukeAck = {
      id: `m${matchSeq}:f${frameNo}:s${shotNo}`,
      seat,
      reason: fluke.reason,
      openedAt,
      deadlineAt: openedAt + FLUKE_ACK_WINDOW_MS,
      frameOver,
    };
    this._pending = opened;
    return { priorSnub, opened };
  }

  tryAcknowledge(seat: number, now: number): FlukeTransition | null {
    const cur = this._pending;
    if (!cur || cur.seat !== seat || now > cur.deadlineAt) return null;
    this._pending = null;
    this.snubStreaks[seat] = 0;
    const base = createDefaultSportsmanship();
    const res = applyEtiquetteOutcome(base, 'acknowledged');
    return {
      id: cur.id,
      seat,
      kind: 'acknowledged',
      reason: cur.reason,
      fallbackSanctionLevel: res.sanctionLevel,
      fallbackSrDelta: res.srDelta,
      fallbackRewardMultiplier: res.rewardMultiplier,
      ts: now,
    };
  }

  resolveIfExpired(now: number): FlukeTransition | null {
    const cur = this._pending;
    if (!cur || now < cur.deadlineAt) return null;
    return this.buildSnubTransition(cur, now);
  }

  forceSnubPending(now: number): FlukeTransition | null {
    const cur = this._pending;
    if (!cur) return null;
    return this.buildSnubTransition(cur, now);
  }

  private buildSnubTransition(cur: PendingFlukeAck, now: number): FlukeTransition {
    this._pending = null;
    const seat = cur.seat;
    const prevStreak = this.snubStreaks[seat] ?? 0;
    const synthetic = createDefaultSportsmanship();
    synthetic.recentSnubStreak = prevStreak;
    const res = applyEtiquetteOutcome(synthetic, 'snubbed');
    this.snubStreaks[seat] = res.next.recentSnubStreak;
    this.matchSnubs[seat] = true;
    return {
      id: cur.id,
      seat,
      kind: 'snubbed',
      reason: cur.reason,
      fallbackSanctionLevel: res.sanctionLevel,
      fallbackSrDelta: res.srDelta,
      fallbackRewardMultiplier: res.rewardMultiplier,
      ts: now,
    };
  }
}
