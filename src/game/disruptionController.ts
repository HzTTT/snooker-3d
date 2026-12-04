import {
  DEFAULT_CIGARETTE_ID,
  getCigaretteBrand,
  resolveEffectiveCigaretteSpec,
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
import type { SetupMode } from '../../shared/equipment.ts';
import type { GameState } from '../../shared/rules.ts';
import type { SoundEngine } from '../audio/sound.ts';
import type { Stage } from '../render/stage.ts';
import type { AvatarMotionController, ResolvedSeatMotion } from './avatarMotion.ts';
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
  readonly isSelf: boolean;
  readonly actorName?: string;
  readonly minReleaseAtSec: number;
  readonly maxReleaseAtSec: number;
  animTriggered: boolean;
  released: boolean;
}

const RELEASE_DELAY_SELF_SEC = 0.22;
const AVATAR_MIN_WINDUP_SEC = 0.28;
const AVATAR_MAX_ARRIVAL_SEC = 1.45;
const AVATAR_ARRIVAL_DIST = 0.42;
const AVATAR_STAND_HOLD_SEC = 2.5;
const AI_IDLE_MIN_SEC = 7.5;
const AI_COOLDOWN_SEC = 16.0;
const AI_TOUR_IDLE_MIN_SEC = 14.0;
const AI_TOUR_COOLDOWN_SEC = 34.0;

export class DisruptionController {
  private seatStates: SeatDisruptionState[] = [];
  private setupMode: SetupMode = 'open';
  private pending: PendingDisruptionEffect[] = [];
  private aiIdleAimSec = 0;
  private aiCooldownSec = 4.0;
  private lastTurn = -1;
  private lastShotNo = -1;
  private wasBusyLocal = false;

  clearTransient(stage: Stage): void {
    this.pending.length = 0;
    this.aiIdleAimSec = 0;
    this.wasBusyLocal = false;
    stage.disruption.clearPlumes();
    stage.disruption.clearAshtrayButts();
  }

  resetFrame(
    playerCount: number,
    cigaretteIds: readonly (CigaretteBrandId | undefined)[],
    stage: Stage,
    localSeat: number | null = 0,
    setupMode: SetupMode = 'open',
  ): void {
    this.setupMode = setupMode;
    this.seatStates = createSeatDisruptionStates(playerCount, cigaretteIds, setupMode);
    this.pending.length = 0;
    this.aiIdleAimSec = 0;
    this.aiCooldownSec = 4.0;
    this.lastTurn = -1;
    this.lastShotNo = -1;
    this.wasBusyLocal = false;
    stage.disruption.clearPlumes();
    stage.disruption.clearAshtrayButts();
    const fallbackCig =
      localSeat !== null ? (cigaretteIds[localSeat] ?? DEFAULT_CIGARETTE_ID) : DEFAULT_CIGARETTE_ID;
    this.syncStageCigarettes(stage, localSeat, fallbackCig);
  }

  syncStates(
    states: readonly SeatDisruptionState[] | undefined,
    playerCount: number,
    cigaretteIds: readonly (CigaretteBrandId | undefined)[],
    stage: Stage,
    localSeat: number | null,
    setupMode: SetupMode = this.setupMode,
  ): void {
    this.setupMode = setupMode;
    if (states && states.length > 0) {
      this.seatStates = states.map((s) => ({ ...s }));
    } else if (this.seatStates.length !== playerCount) {
      this.seatStates = createSeatDisruptionStates(playerCount, cigaretteIds, setupMode);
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
    if (!cur || (!cur.stubbedOut && cur.puffsRemaining === cur.puffsTotal)) {
      const next = createSeatDisruptionState(cigaretteId, this.setupMode);
      this.seatStates[seat] = {
        ...next,
        lastActionAt: cur?.lastActionAt ?? 0,
        busyUntil: cur?.busyUntil ?? 0,
      };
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
    muteOpponent = false,
  ): void {
    if (event.seat >= 0 && event.seat < this.seatStates.length) {
      this.seatStates[event.seat] = { ...seatState };
    }
    this.syncStageCigarettes(stage, localSeat, seatState.cigaretteId);

    const isSelf = localSeat !== null && event.seat === localSeat;
    if (isSelf) {
      this.wasBusyLocal = true;
    }
    if (!isSelf && muteOpponent) {
      return;
    }

    if (isSelf) {
      this.pending.push({
        event,
        isSelf: true,
        actorName,
        minReleaseAtSec: nowSec + RELEASE_DELAY_SELF_SEC,
        maxReleaseAtSec: nowSec + RELEASE_DELAY_SELF_SEC,
        animTriggered: true,
        released: false,
      });
      if (event.kind === 'smoke') {
        sound.playSmokePuff();
        if (event.stubbedOut) {
          stage.disruption.addStubbedButt(event.seat, event.cigaretteId);
        }
      } else {
        sound.playChalkDustKnock();
      }
      return;
    }

    avatarMotion.setOffTurnTarget(event.seat, {
      x: event.standX,
      z: event.standZ,
      yaw: event.standYaw,
      untilSec: nowSec + AVATAR_STAND_HOLD_SEC,
    });

    this.pending.push({
      event,
      isSelf: false,
      actorName,
      minReleaseAtSec: nowSec + AVATAR_MIN_WINDUP_SEC,
      maxReleaseAtSec: nowSec + AVATAR_MAX_ARRIVAL_SEC,
      animTriggered: false,
      released: false,
    });
  }

  private releaseEffectNow(
    item: PendingDisruptionEffect,
    stage: Stage,
    sound?: SoundEngine,
    onToast?: (msg: string, ms?: number) => void,
  ): void {
    item.released = true;
    const ev = item.event;
    if (!item.animTriggered) {
      item.animTriggered = true;
      stage.avatars.triggerDisruptionAnim(ev.seat, ev.kind, 1.5);
      if (ev.kind === 'smoke') {
        sound?.playSmokePuff();
        if (ev.stubbedOut) {
          stage.disruption.addStubbedButt(ev.seat, ev.cigaretteId);
        }
        if (onToast) {
          const brand = getCigaretteBrand(ev.cigaretteId);
          const who = item.actorName || `玩家 ${ev.seat + 1}`;
          onToast(
            ev.stubbedOut
              ? `${who} 抽完最后一口「${brand.shortLabel}」，烟头掐进了烟灰缸`
              : `${who} 凑近目标球吐了一口「${brand.shortLabel}」`,
            2200,
          );
        }
      } else {
        sound?.playChalkDustKnock();
        if (onToast) {
          const who = item.actorName || `玩家 ${ev.seat + 1}`;
          onToast(`${who} 在袋口狂磕巧克块，飘出一团蓝粉！`, 2200);
        }
      }
    }
    if (ev.kind === 'smoke') {
      stage.disruption.spawnSmokePlume(ev, this.setupMode);
    } else {
      stage.effects.emitPocketChalkCloud(
        ev.targetX,
        0.015,
        ev.targetZ,
        ev.chalkColorHex,
        72,
        ev.drScale < 1 ? 0.72 : 1.0,
        ev.opticalDepthCap,
      );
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
    resolvedAvatars?: readonly ResolvedSeatMotion[];
    sound?: SoundEngine;
    onToast?: (msg: string, ms?: number) => void;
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
      resolvedAvatars,
      sound,
      onToast,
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
      if (item.released) {
        this.pending.splice(i, 1);
        continue;
      }
      if (item.isSelf) {
        if (nowSec >= item.minReleaseAtSec) {
          this.releaseEffectNow(item, stage, sound, onToast);
          this.pending.splice(i, 1);
        }
        continue;
      }
      if (muteOpponentEmotes) {
        this.pending.splice(i, 1);
        continue;
      }
      const ev = item.event;
      const avatar = resolvedAvatars?.find((r) => r.seat === ev.seat);
      const arrived =
        avatar !== undefined &&
        Math.hypot(avatar.x - ev.standX, avatar.z - ev.standZ) <= AVATAR_ARRIVAL_DIST;
      if ((nowSec >= item.minReleaseAtSec && arrived) || nowSec >= item.maxReleaseAtSec) {
        this.releaseEffectNow(item, stage, sound, onToast);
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

    const idleThreshold = mode === 'tour' ? AI_TOUR_IDLE_MIN_SEC : AI_IDLE_MIN_SEC;
    const aiCooldown = mode === 'tour' ? AI_TOUR_COOLDOWN_SEC : AI_COOLDOWN_SEC;

    this.aiIdleAimSec += dt;
    if (this.aiIdleAimSec >= idleThreshold && this.aiCooldownSec <= 0 && session?.disrupt) {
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
        this.aiCooldownSec = aiCooldown;
      }
    }
  }

  getHudState(params: {
    mode?: GameMode;
    setupMode?: SetupMode;
    screen: ScreenState;
    role: 'player' | 'spectator';
    seat: number | null;
    game: GameState | null;
    phaseKind: string;
    equippedCigaretteId: CigaretteBrandId;
    nowMs: number;
  }): HudDisruptionState {
    const {
      mode = 'practice',
      setupMode = this.setupMode,
      screen,
      role,
      seat,
      game,
      phaseKind,
      equippedCigaretteId,
      nowMs,
    } = params;
    const isChallengeMode = mode === 'exam' || mode === 'ghost' || mode === 'daily';
    const seatState =
      seat !== null && seat >= 0 && seat < this.seatStates.length
        ? this.seatStates[seat]
        : null;
    const cigId = seatState?.cigaretteId ?? equippedCigaretteId;
    const brand = getCigaretteBrand(cigId);
    const effSpec = resolveEffectiveCigaretteSpec(brand.id, setupMode);
    const puffsTotal = seatState?.puffsTotal ?? effSpec.puffsPerFrame;
    const puffsRemaining = seatState?.puffsRemaining ?? puffsTotal;
    const stubbedOut = seatState?.stubbedOut ?? puffsRemaining <= 0;
    const chalkStock =
      seat !== null && game?.chalkStock?.[seat] !== undefined
        ? game.chalkStock[seat]
        : CHALK_STOCK_INITIAL;
    const busy = seatState !== null && nowMs < seatState.busyUntil;
    const visible =
      !isChallengeMode &&
      screen === 'table' &&
      role === 'player' &&
      game !== null &&
      game.phase !== 'over' &&
      phaseKind !== 'frameOver' &&
      phaseKind !== 'decide';
    const isShooterTurn = game !== null && seat !== null && game.turn === seat;
    const turnAllowed = mode === 'practice' || !isShooterTurn;
    const canAction =
      visible &&
      !busy &&
      phaseKind !== 'stroke' &&
      turnAllowed;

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
