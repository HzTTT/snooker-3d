import { FLUKE_ACK_WINDOW_MS, FLUKE_REASON_LABELS_ZH } from '../../shared/etiquette.ts';
import type { EtiquetteResolutionEvent, FlukeReason, PendingFlukeAck } from '../../shared/etiquette.ts';

export interface FlukePromptView {
  readonly id: string;
  readonly activeForLocal: boolean;
  readonly reason: FlukeReason;
  readonly reasonLabelZh: string;
  readonly remainingMs: number;
  readonly totalMs: number;
  readonly frameOver: boolean;
}

export class FlukeApologyController {
  private pending: PendingFlukeAck | null = null;
  private serverOffsetMs = 0;
  private waitForPlayback = false;
  private displayOpenedAt = 0;

  syncPending(
    pending: PendingFlukeAck | null,
    serverNow?: number,
    localNow = Date.now(),
    waitForPlayback = false,
  ): void {
    if (typeof serverNow === 'number' && Number.isFinite(serverNow)) {
      this.serverOffsetMs = serverNow - localNow;
    }
    this.pending = pending;
    if (!pending) {
      this.waitForPlayback = false;
      this.displayOpenedAt = 0;
      return;
    }
    this.waitForPlayback = waitForPlayback;
    this.displayOpenedAt = pending.openedAt;
  }

  markPlaybackDone(localNow = Date.now()): void {
    if (!this.pending) return;
    this.waitForPlayback = false;
    const estNow = localNow + this.serverOffsetMs;
    if (estNow < this.pending.openedAt) {
      this.displayOpenedAt = estNow;
    }
  }

  clear(): void {
    this.pending = null;
    this.waitForPlayback = false;
    this.displayOpenedAt = 0;
  }

  getPending(): PendingFlukeAck | null {
    return this.pending;
  }

  isLocalPending(localSeat: number | null, localNow = Date.now()): boolean {
    if (!this.pending || localSeat === null || this.pending.seat !== localSeat) return false;
    return localNow + this.serverOffsetMs <= this.pending.deadlineAt;
  }

  getView(localSeat: number | null, localNow = Date.now()): FlukePromptView | null {
    if (!this.pending || localSeat === null || this.pending.seat !== localSeat) return null;
    const estNow = localNow + this.serverOffsetMs;
    if (estNow > this.pending.deadlineAt) return null;
    if (this.waitForPlayback && estNow < this.pending.openedAt) return null;
    if (!this.waitForPlayback && estNow < this.displayOpenedAt) return null;
    const remainingMs = Math.max(0, this.pending.deadlineAt - estNow);
    const totalMs = Math.max(1000, this.pending.deadlineAt - this.displayOpenedAt || FLUKE_ACK_WINDOW_MS);
    return {
      id: this.pending.id,
      activeForLocal: true,
      reason: this.pending.reason,
      reasonLabelZh: FLUKE_REASON_LABELS_ZH[this.pending.reason],
      remainingMs,
      totalMs,
      frameOver: this.pending.frameOver,
    };
  }
}

export function formatEtiquetteFeedback(
  event: EtiquetteResolutionEvent,
  seatName: string,
  isLocal: boolean,
): { message: string; durationMs: number } {
  const reasonLabel = FLUKE_REASON_LABELS_ZH[event.reason];
  const actor = isLocal ? '你' : seatName;
  if (event.kind === 'acknowledged') {
    const srPart = event.srDelta > 0 ? ` · 体育精神 +${event.srDelta}` : '';
    return {
      message: `${actor}已摆手致歉（${reasonLabel}）${srPart}`,
      durationMs: 2200,
    };
  }
  if (!isLocal) {
    return {
      message: `${seatName} 未对运气球致歉（${reasonLabel}）`,
      durationMs: 2200,
    };
  }
  if (event.sanctionLevel === 1) {
    return {
      message: `未对运气球致歉（${reasonLabel}）· 观众轻叹提醒，下次请按 9 摆手`,
      durationMs: 2800,
    };
  }
  if (event.sanctionLevel === 2) {
    return {
      message: `连续未致歉 · 体育精神 ${event.srDelta}（奖励倍率 ×${event.rewardMultiplier.toFixed(1)}）`,
      durationMs: 3200,
    };
  }
  return {
    message: `屡次失礼（${reasonLabel}）· 体育精神 ${event.srDelta}，荣誉徽章暂隐`,
    durationMs: 3400,
  };
}
