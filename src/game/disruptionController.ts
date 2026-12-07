import { disruptionEventToSeatAction } from '../../shared/avatar.ts';
import {
  DEFAULT_CIGARETTE_ID,
  getCigaretteBrand,
  resolveEffectiveCigaretteSpec,
} from '../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import {
  CHALK_STOCK_INITIAL,
  SMOKE_ANIM_DURATION_SEC,
  SMOKE_EXHALE_EVENT_SEC,
  SMOKE_INHALE_EVENT_SEC,
  canDustChalk,
  createSeatDisruptionState,
  createSeatDisruptionStates,
} from '../../shared/disruption.ts';
import type {
  DisruptionEvent,
  DisruptionKind,
  DisruptionSightline,
  SeatDisruptionState,
  SmokeAimTarget,
} from '../../shared/disruption.ts';
import type { SetupMode } from '../../shared/equipment.ts';
import type { GameState } from '../../shared/rules.ts';
import type { SoundEngine } from '../audio/sound.ts';
import type { Stage } from '../render/stage.ts';
import type { AvatarMotionController, ResolvedSeatMotion } from './avatarMotion.ts';
import type { GameSession } from './session.ts';
import { MODE_CAPABILITIES } from './types.ts';
import type { AiDisruptionLevel, GameMode, ScreenState } from './types.ts';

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
  readonly smokeAiming?: boolean;
}

export interface LocalCigaretteViewState {
  readonly brandId: CigaretteBrandId;
  readonly lengthNorm: number;
  readonly stubbedOut: boolean;
}

interface PredictedSmokeState {
  readonly seat: number;
  readonly startedAtSec: number;
  inhaledFired: boolean;
}

interface PendingDisruptionEffect {
  readonly event: DisruptionEvent;
  readonly isSelf: boolean;
  readonly actorName?: string;
  readonly isAiAutoWalk: boolean;
  readonly maxArrivalSec: number;
  startedAtSec: number;
  animStarted: boolean;
  inhaledFired: boolean;
  exhaledFired: boolean;
}

const AVATAR_MAX_ARRIVAL_SEC = 0.95;
const AVATAR_ARRIVAL_DIST = 0.42;
const AVATAR_STAND_HOLD_SEC = 2.8;
const CHALK_DUST_RELEASE_SEC = 0.25;

export interface AiDisruptionProfile {
  readonly enabled: boolean;
  readonly idleMinSec: number;
  readonly tourIdleMinSec: number;
  readonly cooldownSec: number;
  readonly tourCooldownSec: number;
  readonly initialCooldownSec: number;
  readonly minHumanShotsBetween: number;
  readonly minShotNo: number;
  readonly triggerChance: number;
  readonly maxPerFrame: number;
}

export const AI_DISRUPTION_PROFILES: Record<AiDisruptionLevel, AiDisruptionProfile> = {
  off: {
    enabled: false,
    idleMinSec: 0,
    tourIdleMinSec: 0,
    cooldownSec: 0,
    tourCooldownSec: 0,
    initialCooldownSec: 0,
    minHumanShotsBetween: 0,
    minShotNo: 0,
    triggerChance: 0,
    maxPerFrame: 0,
  },
  low: {
    enabled: true,
    idleMinSec: 11.0,
    tourIdleMinSec: 13.0,
    cooldownSec: 40.0,
    tourCooldownSec: 48.0,
    initialCooldownSec: 28.0,
    minHumanShotsBetween: 3,
    minShotNo: 1,
    triggerChance: 0.35,
    maxPerFrame: 2,
  },
  normal: {
    enabled: true,
    idleMinSec: 8.5,
    tourIdleMinSec: 10.5,
    cooldownSec: 32.0,
    tourCooldownSec: 38.0,
    initialCooldownSec: 18.0,
    minHumanShotsBetween: 2,
    minShotNo: 1,
    triggerChance: 0.45,
    maxPerFrame: 3,
  },
  high: {
    enabled: true,
    idleMinSec: 5.5,
    tourIdleMinSec: 7.0,
    cooldownSec: 16.0,
    tourCooldownSec: 20.0,
    initialCooldownSec: 8.0,
    minHumanShotsBetween: 1,
    minShotNo: 0,
    triggerChance: 0.75,
    maxPerFrame: 6,
  },
};

export class DisruptionController {
  private seatStates: SeatDisruptionState[] = [];
  private setupMode: SetupMode = 'open';
  private pending: PendingDisruptionEffect[] = [];
  private predictedSmoke: PredictedSmokeState | null = null;
  private aiIdleAimSec = 0;
  private aiCooldownSec = -1;
  private aiShotKey = '';
  private aiRolledShotKey = '';
  private humanShotCount = 0;
  private aiDisruptCountThisFrame = 0;
  private aiLastDisruptHumanShot = -999;
  private wasBusyLocal = false;

  clearTransient(stage: Stage): void {
    this.pending.length = 0;
    this.predictedSmoke = null;
    this.aiIdleAimSec = 0;
    this.wasBusyLocal = false;
    stage.disruption.clearPlumes();
    stage.disruption.clearAshtrayButts();
    stage.disruption.setSmokeReticle(null);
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
    this.predictedSmoke = null;
    this.aiIdleAimSec = 0;
    this.aiCooldownSec = -1;
    this.aiShotKey = '';
    this.aiRolledShotKey = '';
    this.humanShotCount = 0;
    this.aiDisruptCountThisFrame = 0;
    this.aiLastDisruptHumanShot = -999;
    this.wasBusyLocal = false;
    stage.disruption.clearPlumes();
    stage.disruption.clearAshtrayButts();
    stage.disruption.setSmokeReticle(null);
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
    _localSeat: number | null,
    _fallbackLocalCigarette: CigaretteBrandId = DEFAULT_CIGARETTE_ID,
  ): void {
    for (let i = 0; i < this.seatStates.length; i++) {
      const s = this.seatStates[i];
      stage.avatars.setSeatCigaretteState(i, s);
    }
  }

  getLocalCigaretteState(
    seat: number | null,
    equippedCigaretteId: CigaretteBrandId,
    setupMode: SetupMode = this.setupMode,
  ): LocalCigaretteViewState {
    const seatState =
      seat !== null && seat >= 0 && seat < this.seatStates.length ? this.seatStates[seat] : null;
    const brandId = seatState?.cigaretteId ?? equippedCigaretteId;
    const effSpec = resolveEffectiveCigaretteSpec(brandId, setupMode);
    const total = Math.max(1, seatState?.puffsTotal ?? effSpec.puffsPerFrame);
    const remaining = seatState?.puffsRemaining ?? total;
    const stubbedOut = seatState?.stubbedOut ?? remaining <= 0;
    return {
      brandId,
      lengthNorm: stubbedOut ? 0 : Math.min(1, Math.max(0.08, remaining / total)),
      stubbedOut,
    };
  }

  startPredictedSmoke(
    seat: number,
    nowSec: number,
    avatarMotion: AvatarMotionController,
    aim: SmokeAimTarget,
  ): void {
    this.predictedSmoke = {
      seat,
      startedAtSec: nowSec,
      inhaledFired: false,
    };
    const seatState =
      seat >= 0 && seat < this.seatStates.length ? this.seatStates[seat] : null;
    const yaw = Math.atan2(aim.dirZ, aim.dirX);
    avatarMotion.triggerAction(
      seat,
      {
        kind: 'smoke',
        startedAtMs: Date.now(),
        durationSec: SMOKE_ANIM_DURATION_SEC,
        originX: aim.originX,
        originY: aim.originY,
        originZ: aim.originZ,
        dirX: aim.dirX,
        dirY: aim.dirY,
        dirZ: aim.dirZ,
        targetX: aim.targetX,
        targetZ: aim.targetZ,
        standX: aim.originX,
        standZ: aim.originZ,
        standYaw: yaw,
        playerDirected: true,
        cigaretteId: seatState?.cigaretteId ?? DEFAULT_CIGARETTE_ID,
        chalkColorHex: 0,
        seed: 0,
      },
      0,
      true,
    );
  }

  cancelPredictedSmoke(seat: number | null, avatarMotion: AvatarMotionController): void {
    this.predictedSmoke = null;
    if (seat !== null && seat >= 0) {
      avatarMotion.cancelPredictedAction(seat);
    }
  }

  handleDisruptEvent(
    event: DisruptionEvent,
    seatState: SeatDisruptionState,
    nowSec: number,
    localSeat: number | null,
    avatarMotion: AvatarMotionController,
    stage: Stage,
    _sound: SoundEngine,
    _onToast?: (msg: string, ms?: number) => void,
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

    const isAiAutoWalk = !event.playerDirected;
    const seatAction = disruptionEventToSeatAction(event);

    if (isAiAutoWalk) {
      avatarMotion.setOffTurnTarget(event.seat, {
        x: event.standX,
        z: event.standZ,
        yaw: event.standYaw,
        untilSec: nowSec + AVATAR_STAND_HOLD_SEC,
      });
      this.pending.push({
        event,
        isSelf,
        actorName,
        isAiAutoWalk: true,
        maxArrivalSec: nowSec + AVATAR_MAX_ARRIVAL_SEC,
        startedAtSec: nowSec,
        animStarted: false,
        inhaledFired: false,
        exhaledFired: false,
      });
      return;
    }

    const existing = avatarMotion.getActiveAction(event.seat);
    let continuousElapsed = Math.min(0.4, Math.max(0, (Date.now() - event.startedAtMs) / 1000));
    let inhaledFired = false;
    if (
      isSelf &&
      this.predictedSmoke &&
      this.predictedSmoke.seat === event.seat &&
      existing?.predicted &&
      existing.kind === event.kind
    ) {
      continuousElapsed = existing.elapsed;
      inhaledFired = this.predictedSmoke.inhaledFired;
      this.predictedSmoke = null;
    } else if (isSelf) {
      this.predictedSmoke = null;
    }

    avatarMotion.triggerAction(event.seat, seatAction, continuousElapsed, false);
    this.pending.push({
      event,
      isSelf,
      actorName,
      isAiAutoWalk: false,
      maxArrivalSec: nowSec,
      startedAtSec: nowSec - continuousElapsed,
      animStarted: true,
      inhaledFired,
      exhaledFired: false,
    });
  }

  private releaseExhaleEffect(
    item: PendingDisruptionEffect,
    stage: Stage,
    sound?: SoundEngine,
    onToast?: (msg: string, ms?: number) => void,
    localSmokeEmitterPos?: { x: number; y: number; z: number } | null,
  ): void {
    item.exhaledFired = true;
    const ev = item.event;
    if (ev.kind === 'smoke') {
      sound?.playSmokePuff();
      if (ev.stubbedOut) {
        stage.disruption.addStubbedButt(ev.seat, ev.cigaretteId);
      }
      if (onToast && !item.isSelf) {
        const brand = getCigaretteBrand(ev.cigaretteId);
        const who = item.actorName || `玩家 ${ev.seat + 1}`;
        onToast(
          ev.stubbedOut
            ? `${who} 抽完最后一口「${brand.shortLabel}」，烟头掐进了烟灰缸`
            : `${who} 朝桌面吐了一口「${brand.shortLabel}」`,
          2200,
        );
      }
      const mouthOrigin =
        item.isSelf && localSmokeEmitterPos
          ? localSmokeEmitterPos
          : (stage.avatars.getMouthWorldPosition(ev.seat) ?? {
              x: ev.originX,
              y: ev.originY,
              z: ev.originZ,
            });
      stage.disruption.spawnSmokePlume(ev, this.setupMode, mouthOrigin);
      return;
    }

    sound?.playChalkDustKnock();
    if (onToast && !item.isSelf) {
      const who = item.actorName || `玩家 ${ev.seat + 1}`;
      onToast(`${who} 在袋口狂磕巧克块，飘出一团蓝粉！`, 2200);
    }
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
    aiDisruptionLevel?: AiDisruptionLevel;
    rand?: () => number;
    avatarMotion?: AvatarMotionController;
    resolvedAvatars?: readonly ResolvedSeatMotion[];
    localSmokeEmitterPos?: { x: number; y: number; z: number } | null;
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
      aiDisruptionLevel = 'normal',
      rand = Math.random,
      avatarMotion,
      resolvedAvatars,
      localSmokeEmitterPos,
      sound,
      onToast,
      onSyncHud,
    } = params;

    const profile = AI_DISRUPTION_PROFILES[aiDisruptionLevel];
    const aiModeDisabled = (mode === 'ai' || mode === 'tour') && !profile.enabled;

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

    if (this.predictedSmoke) {
      const elapsed = nowSec - this.predictedSmoke.startedAtSec;
      if (!this.predictedSmoke.inhaledFired && elapsed >= SMOKE_INHALE_EVENT_SEC) {
        this.predictedSmoke.inhaledFired = true;
        sound?.playSmokeInhale();
      }
      if (elapsed >= SMOKE_ANIM_DURATION_SEC + 0.5) {
        this.predictedSmoke = null;
      }
    }

    for (let i = this.pending.length - 1; i >= 0; i--) {
      const item = this.pending[i];
      if (item.exhaledFired) {
        this.pending.splice(i, 1);
        continue;
      }
      if (!item.isSelf && (muteOpponentEmotes || aiModeDisabled)) {
        this.pending.splice(i, 1);
        continue;
      }
      const ev = item.event;

      if (item.isAiAutoWalk && !item.animStarted) {
        const avatar = resolvedAvatars?.find((r) => r.seat === ev.seat);
        const arrived =
          avatar !== undefined &&
          Math.hypot(avatar.x - ev.standX, avatar.z - ev.standZ) <= AVATAR_ARRIVAL_DIST;
        if (arrived || nowSec >= item.maxArrivalSec) {
          avatarMotion?.triggerAction(ev.seat, disruptionEventToSeatAction(ev), 0, false);
          item.animStarted = true;
          item.startedAtSec = nowSec;
        }
        continue;
      }

      const elapsed = nowSec - item.startedAtSec;
      if (ev.kind === 'smoke') {
        if (!item.inhaledFired && elapsed >= SMOKE_INHALE_EVENT_SEC) {
          item.inhaledFired = true;
          sound?.playSmokeInhale();
        }
        if (!item.exhaledFired && elapsed >= SMOKE_EXHALE_EVENT_SEC) {
          this.releaseExhaleEffect(item, stage, sound, onToast, localSmokeEmitterPos);
          this.pending.splice(i, 1);
        }
      } else {
        if (!item.exhaledFired && elapsed >= CHALK_DUST_RELEASE_SEC) {
          this.releaseExhaleEffect(item, stage, sound, onToast, localSmokeEmitterPos);
          this.pending.splice(i, 1);
        }
      }
    }

    if (
      screen !== 'table' ||
      !game ||
      game.phase === 'over' ||
      (mode !== 'ai' && mode !== 'tour') ||
      playerCount < 2 ||
      muteOpponentEmotes ||
      !profile.enabled
    ) {
      this.aiIdleAimSec = 0;
      return;
    }

    if (this.aiCooldownSec < 0) {
      this.aiCooldownSec = profile.initialCooldownSec;
    } else {
      const maxProfileCd = Math.max(profile.cooldownSec, profile.tourCooldownSec);
      if (this.aiCooldownSec > maxProfileCd) {
        this.aiCooldownSec = maxProfileCd;
      }
    }

    if (this.aiCooldownSec > 0) {
      this.aiCooldownSec = Math.max(0, this.aiCooldownSec - dt);
    }

    const isHumanTurn = localSeat !== null && game.turn === localSeat && phaseKind === 'aim' && isAimingIdle;
    if (!isHumanTurn) {
      this.aiIdleAimSec = 0;
      return;
    }

    const shotKey = `${game.frameNo}:${game.shotNo}:${game.turn}`;
    if (shotKey !== this.aiShotKey) {
      this.aiShotKey = shotKey;
      this.humanShotCount += 1;
      this.aiIdleAimSec = 0;
    }

    const idleThreshold = mode === 'tour' ? profile.tourIdleMinSec : profile.idleMinSec;
    const aiCooldown = mode === 'tour' ? profile.tourCooldownSec : profile.cooldownSec;

    this.aiIdleAimSec += dt;
    if (
      game.shotNo >= profile.minShotNo &&
      this.aiDisruptCountThisFrame < profile.maxPerFrame &&
      this.humanShotCount - this.aiLastDisruptHumanShot >= profile.minHumanShotsBetween &&
      this.aiIdleAimSec >= idleThreshold &&
      this.aiCooldownSec <= 0 &&
      this.aiRolledShotKey !== shotKey &&
      session?.disrupt
    ) {
      this.aiRolledShotKey = shotKey;
      if (rand() >= profile.triggerChance) {
        return;
      }
      let aiSeat = -1;
      let aiCanSmoke = false;
      let aiCanDust = false;
      for (let s = 0; s < playerCount; s++) {
        if (s === localSeat || s === game.turn) continue;
        const seatState = this.seatStates[s];
        const chalkStock = game.chalkStock?.[s] ?? CHALK_STOCK_INITIAL;
        const canSmoke = Boolean(seatState && !seatState.stubbedOut && seatState.puffsRemaining > 0);
        const canDust = canDustChalk(chalkStock) && chalkStock >= 0.5;
        if (canSmoke || canDust) {
          aiSeat = s;
          aiCanSmoke = canSmoke;
          aiCanDust = canDust;
          break;
        }
      }
      if (aiSeat < 0) return;

      const kind: DisruptionKind =
        aiCanSmoke && (!aiCanDust || (game.shotNo + aiSeat) % 3 !== 0) ? 'smoke' : 'chalk_dust';
      const ok = session.disrupt(kind, undefined, undefined, sight, aiSeat, 'aiming');
      if (ok) {
        this.aiIdleAimSec = 0;
        this.aiCooldownSec = aiCooldown;
        this.aiDisruptCountThisFrame += 1;
        this.aiLastDisruptHumanShot = this.humanShotCount;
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
    smokeAiming?: boolean;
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
      smokeAiming = false,
    } = params;
    const modeCaps = MODE_CAPABILITIES[mode];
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
      modeCaps.allowsDisruption &&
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
      smokeAiming: smokeAiming && canAction && !stubbedOut && puffsRemaining > 0,
    };
  }
}
