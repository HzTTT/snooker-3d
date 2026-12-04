import {
  DEFAULT_CIGARETTE_ID,
  getCigaretteBrand,
} from '../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import {
  CHALK_STOCK_INITIAL,
  canDustChalk,
  createSeatDisruptionState,
  createSeatDisruptionStates,
} from '../../shared/disruption.ts';
import type {
  DisruptionEvent,
  DisruptionKind,
  DisruptionSightline,
  SeatDisruptionState,
} from '../../shared/disruption.ts';
import type { GameState } from '../../shared/rules.ts';
import type { SoundEngine } from '../audio/sound.ts';
import type { Stage } from '../render/stage.ts';
import type { AvatarMotionController } from './avatarMotion.ts';
import type { GameSession } from './session.ts';
import type { GameMode, ScreenState } from './types.ts';

export interface HudDisruptionState {
  readonly visible: boolean;
  readonly cigaretteId: CigaretteBrandId;
  readonly brandLabel: string;
  readonly brandShortLabel: string;
  readonly smokeStyleLabel: string;
  readonly accentHex: string;
  readonly puffsRemaining: number;
  readonly puffsTotal: number;
  readonly stubbedOut: boolean;
  readonly chalkStock: number;
  readonly canSmoke: boolean;
  readonly canDustChalk: boolean;
  readonly busy: boolean;
}

interface PendingDisruptionEffect {
  readonly event: DisruptionEvent;
  releaseAtSec: number;
  released: boolean;
}

const RELEASE_DELAY_SELF_SEC = 0.22;
const RELEASE_DELAY_AVATAR_SEC = 0.45;
const AVATAR_STAND_HOLD_SEC = 2.05;
const AI_IDLE_MIN_SEC = 7.5;
const AI_COOLDOWN_SEC = 16.0;

export class DisruptionController {
  private seatStates: SeatDisruptionState[] = [];
  private pending: PendingDisruptionEffect[] = [];
  private aiIdleAimSec = 0;
  private aiCooldownSec = 4.0;
  private lastTurn = -1;
  private lastShotNo = -1;
  private wasBusyLocal = false;

  resetFrame(
    playerCount: number,
    cigaretteIds: readonly (CigaretteBrandId | undefined)[],
    stage: Stage,
  ): void {
    this.seatStates = createSeatDisruptionStates(playerCount, cigaretteIds);
    this.pending.length = 0;
    this.aiIdleAimSec = 0;
    this.aiCooldownSec = 4.0;
    this.lastTurn = -1;
    this.lastShotNo = -1;
    this.wasBusyLocal = false;
    stage.disruption.clearPlumes();
    stage.disruption.clearAshtrayButts();
    this.syncStageCigarettes(stage, 0, cigaretteIds[0] ?? DEFAULT_CIGARETTE_ID);
  }

  syncStates(
    states: readonly SeatDisruptionState[] | undefined,
    playerCount: number,
    cigaretteIds: readonly (CigaretteBrandId | undefined)[],
    stage: Stage,
    localSeat: number | null,
  ): void {
    if (states && states.length > 0) {
      this.seatStates = states.map((s) => ({ ...s }));
    } else if (this.seatStates.length !== playerCount) {
      this.seatStates = createSeatDisruptionStates(playerCount, cigaretteIds);
    }
    this.syncStageCigarettes(
      stage,
      localSeat,
      localSeat !== null ? (cigaretteIds[localSeat] ?? DEFAULT_CIGARETTE_ID) : DEFAULT_CIGARETTE_ID,
    );
  }

  onLoadoutCigaretteChanged(
    seat: number,
    cigaretteId: CigaretteBrandId,
    stage: Stage,
    localSeat: number | null,
  ): void {
    if (seat < 0 || seat >= this.seatStates.length) return;
    const cur = this.seatStates[seat];
    if (!cur || cur.puffsRemaining === cur.puffsTotal) {
      this.seatStates[seat] = createSeatDisruptionState(cigaretteId);
      this.syncStageCigarettes(stage, localSeat, cigaretteId);
    }
  }

  syncStageCigarettes(
    stage: Stage,
    localSeat: number | null,
    fallbackLocalCigarette: CigaretteBrandId = DEFAULT_CIGARETTE_ID,
  ): void {
    for (let i = 0; i < this.seatStates.length; i++) {
      const s = this.seatStates[i];
      stage.avatars.setSeatCigaretteState(i, s);
      if (localSeat !== null && i === localSeat) {
        const ratio = s.puffsTotal > 0 ? s.puffsRemaining / s.puffsTotal : 1;
        stage.bridgeHand.setCigaretteState(s.cigaretteId, ratio, s.stubbedOut);
      }
    }
    if (localSeat !== null && (localSeat < 0 || localSeat >= this.seatStates.length)) {
      stage.bridgeHand.setCigaretteState(fallbackLocalCigarette, 1, false);
    }
  }

  handleDisruptEvent(
    event: DisruptionEvent,
    seatState: SeatDisruptionState,
    nowSec: number,
    localSeat: number | null,
    avatarMotion: AvatarMotionController,
    stage: Stage,
    sound: SoundEngine,
    onToast?: (msg: string, ms?: number) => void,
    actorName?: string,
  ): void {
    if (event.seat >= 0 && event.seat < this.seatStates.length) {
      this.seatStates[event.seat] = { ...seatState };
    }
    this.syncStageCigarettes(stage, localSeat, seatState.cigaretteId);

    const isSelf = localSeat !== null && event.seat === localSeat;
    if (isSelf) {
      this.wasBusyLocal = true;
    }
    if (!isSelf) {
      avatarMotion.setOffTurnTarget(event.seat, {
        x: event.standX,
        z: event.standZ,
        yaw: event.standYaw,
        untilSec: nowSec + AVATAR_STAND_HOLD_SEC,
      });
      stage.avatars.triggerDisruptionAnim(event.seat, event.kind, 1.5);
    }

    const delay = isSelf ? RELEASE_DELAY_SELF_SEC : RELEASE_DELAY_AVATAR_SEC;
    this.pending.push({
      event,
      releaseAtSec: nowSec + delay,
      released: false,
    });

    if (event.kind === 'smoke') {
      sound.playSmokePuff();
      if (event.stubbedOut) {
        stage.disruption.addStubbedButt(event.seat, event.cigaretteId);
      }
      if (!isSelf && onToast) {
        const brand = getCigaretteBrand(event.cigaretteId);
        const who = actorName || `玩家 ${event.seat + 1}`;
        onToast(
          event.stubbedOut
            ? `${who} 抽完最后一口「${brand.shortLabel}」，烟头掐进了烟灰缸`
            : `${who} 凑近目标球吐了一口「${brand.shortLabel}」`,
          2200,
        );
      }
    } else {
      sound.playChalkDustKnock();
      if (!isSelf && onToast) {
        const who = actorName || `玩家 ${event.seat + 1}`;
        onToast(`${who} 在袋口狂磕巧克块，飘出一团蓝粉！`, 2200);
      }
    }
  }

  update(params: {
    dt: number;
    nowSec: number;
    mode: GameMode;
    screen: ScreenState;
    game: GameState | null;
    localSeat: number | null;
    phaseKind: string;
    isAimingIdle: boolean;
    sight: DisruptionSightline;
    session: GameSession | null;
    stage: Stage;
    playerCount: number;
    muteOpponentEmotes: boolean;
    onSyncHud?: () => void;
  }): void {
    const {
      dt,
      nowSec,
      mode,
      screen,
      game,
      localSeat,
      phaseKind,
      isAimingIdle,
      sight,
      session,
      stage,
      playerCount,
      muteOpponentEmotes,
      onSyncHud,
    } = params;

    const nowMs = Date.now();
    const localState =
      localSeat !== null && localSeat >= 0 && localSeat < this.seatStates.length
        ? this.seatStates[localSeat]
        : null;
    const isBusyLocal = localState !== null && nowMs < localState.busyUntil;
    if (this.wasBusyLocal && !isBusyLocal) {
      this.wasBusyLocal = false;
      onSyncHud?.();
    } else {
      this.wasBusyLocal = isBusyLocal;
    }

    for (let i = this.pending.length - 1; i >= 0; i--) {
      const item = this.pending[i];
      if (!item.released && nowSec >= item.releaseAtSec) {
        item.released = true;
        const ev = item.event;
        if (ev.kind === 'smoke') {
          stage.disruption.spawnSmokePlume(ev);
        } else {
          stage.effects.emitPocketChalkCloud(
            ev.targetX,
            0.015,
            ev.targetZ,
            ev.chalkColorHex,
            72,
            ev.drScale < 1 ? 0.72 : 1.0,
          );
        }
        this.pending.splice(i, 1);
      }
    }

    if (
      screen !== 'table' ||
      !game ||
      game.phase === 'over' ||
      (mode !== 'ai' && mode !== 'tour') ||
      playerCount < 2 ||
      muteOpponentEmotes
    ) {
      this.aiIdleAimSec = 0;
      return;
    }

    if (game.turn !== this.lastTurn || game.shotNo !== this.lastShotNo) {
      this.lastTurn = game.turn;
      this.lastShotNo = game.shotNo;
      this.aiIdleAimSec = 0;
    }

    if (this.aiCooldownSec > 0) {
      this.aiCooldownSec = Math.max(0, this.aiCooldownSec - dt);
    }

    const isHumanTurn = localSeat !== null && game.turn === localSeat && phaseKind === 'aim' && isAimingIdle;
    if (!isHumanTurn) {
      this.aiIdleAimSec = 0;
      return;
    }

    this.aiIdleAimSec += dt;
    if (this.aiIdleAimSec >= AI_IDLE_MIN_SEC && this.aiCooldownSec <= 0 && session?.disrupt) {
      let aiSeat = -1;
      for (let s = 0; s < playerCount; s++) {
        if (s !== localSeat && s !== game.turn) {
          aiSeat = s;
          break;
        }
      }
      if (aiSeat < 0) return;

      const seatState = this.seatStates[aiSeat];
      const chalkStock = game.chalkStock?.[aiSeat] ?? CHALK_STOCK_INITIAL;
      const canSmoke = Boolean(seatState && !seatState.stubbedOut && seatState.puffsRemaining > 0);
      const canDust = canDustChalk(chalkStock) && chalkStock >= 0.5;
      if (!canSmoke && !canDust) return;

      const kind: DisruptionKind =
        canSmoke && (!canDust || (game.shotNo + aiSeat) % 3 !== 0) ? 'smoke' : 'chalk_dust';
      const ok = session.disrupt(kind, undefined, undefined, sight, aiSeat, 'aiming');
      if (ok) {
        this.aiIdleAimSec = 0;
        this.aiCooldownSec = AI_COOLDOWN_SEC;
      }
    }
  }

  getHudState(params: {
    screen: ScreenState;
    role: 'player' | 'spectator';
    seat: number | null;
    game: GameState | null;
    phaseKind: string;
    equippedCigaretteId: CigaretteBrandId;
    nowMs: number;
  }): HudDisruptionState {
    const { screen, role, seat, game, phaseKind, equippedCigaretteId, nowMs } = params;
    const seatState =
      seat !== null && seat >= 0 && seat < this.seatStates.length
        ? this.seatStates[seat]
        : null;
    const cigId = seatState?.cigaretteId ?? equippedCigaretteId;
    const brand = getCigaretteBrand(cigId);
    const puffsTotal = seatState?.puffsTotal ?? brand.puffsPerFrame;
    const puffsRemaining = seatState?.puffsRemaining ?? puffsTotal;
    const stubbedOut = seatState?.stubbedOut ?? puffsRemaining <= 0;
    const chalkStock =
      seat !== null && game?.chalkStock?.[seat] !== undefined
        ? game.chalkStock[seat]
        : CHALK_STOCK_INITIAL;
    const busy = seatState !== null && nowMs < seatState.busyUntil;
    const visible =
      screen === 'table' &&
      role === 'player' &&
      game !== null &&
      game.phase !== 'over' &&
      phaseKind !== 'frameOver' &&
      phaseKind !== 'decide';
    const canAction =
      visible &&
      !busy &&
      phaseKind !== 'stroke';

    return {
      visible,
      cigaretteId: brand.id,
      brandLabel: brand.label,
      brandShortLabel: brand.shortLabel,
      smokeStyleLabel: brand.smoke.styleLabelZh,
      accentHex: brand.accentHex,
      puffsRemaining,
      puffsTotal,
      stubbedOut,
      chalkStock,
      canSmoke: canAction && !stubbedOut && puffsRemaining > 0,
      canDustChalk: canAction && canDustChalk(chalkStock),
      busy,
    };
  }
}
