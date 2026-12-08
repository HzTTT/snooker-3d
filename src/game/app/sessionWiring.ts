import { poseToSeatPresence } from '../../../shared/avatar.ts';
import type { EmoteEvent, SeatPresence } from '../../../shared/avatar.ts';
import { getCardDef } from '../../../shared/cards.ts';
import { CHALK_STOCK_INITIAL } from '../../../shared/disruption.ts';
import type { DisruptionEvent, SeatDisruptionState } from '../../../shared/disruption.ts';
import type { CueMaintenanceState, CuePhysicsProfile, SetupMode, TableTierId } from '../../../shared/equipment.ts';
import type { EtiquetteResolutionEvent, PendingFlukeAck } from '../../../shared/etiquette.ts';
import type { ShotCmd, ShotResult } from '../../../shared/match.ts';
import { emptyNewlyUnlocked } from '../../../shared/progression.ts';
import type { HandicapPlan } from '../../../shared/progression.ts';
import type { PlayerInfo, Pose, RoomError, RoomRole, SpectatorInfo } from '../../../shared/protocol.ts';
import { cloneGameState } from '../../../shared/rules.ts';
import type { Call, GameState } from '../../../shared/rules.ts';
import type { ShotClockSec, ShotClockState } from '../../../shared/shotClock.ts';
import type { GameVariant, TableSpec, VariantSpec } from '../../../shared/variants.ts';
import type { SoundEngine } from '../../audio/sound.ts';
import type { Stage } from '../../render/stage.ts';
import type { Hud } from '../../ui/hud.ts';
import type { AvatarMotionController } from '../avatarMotion.ts';
import type { DisruptionController } from '../disruptionController.ts';
import type { FlukeApologyController } from '../flukeApology.ts';
import type { RefereeController } from '../refereeController.ts';
import { buildReplaceTask, buildRerackTask } from '../refereeQueue.ts';
import type { GameSession, OnlineConnectAction, RoomSnapshot, SessionCallbacks } from '../session.ts';
import type {
  GameMode,
  MatchEndSummary,
  MatchTelemetrySummary,
  PlayPhase,
  PracticeDrill,
  ScreenState,
  Settings,
  ShotRecord,
} from '../types.ts';
import { ERROR_TEXT_ZH, mergeMatchSummary } from './settings.ts';

export function pickRivalName(
  players: readonly PlayerInfo[],
  mySeat: number | null,
  game: GameState | null,
): string | null {
  if (game && (mySeat === null || game.turn !== mySeat) && players[game.turn]?.name) {
    return players[game.turn].name;
  }
  for (let i = 0; i < players.length; i++) {
    if ((mySeat === null || i !== mySeat) && players[i]?.name) return players[i].name;
  }
  return null;
}

export function computeMatchWinner(
  state: GameState,
  spec: VariantSpec,
  bestOf: number,
  activeHandicapPlan: HandicapPlan | null,
): number {
  if (spec.carryScores) {
    if (state.phase !== 'over' || state.frameNo < bestOf) return -1;
    let max = -Infinity;
    let leader = -1;
    let tied = false;
    for (let i = 0; i < state.playerCount; i++) {
      const sc = state.scores[i] ?? 0;
      if (sc > max) {
        max = sc;
        leader = i;
        tied = false;
      } else if (sc === max) {
        tied = true;
      }
    }
    return tied ? -1 : leader;
  }
  const defaultNeed = Math.floor(bestOf / 2) + 1;
  const raceTargets = activeHandicapPlan?.enabled ? activeHandicapPlan.raceTargets : null;
  for (let i = 0; i < state.playerCount; i++) {
    const need = raceTargets?.[i] ?? defaultNeed;
    if ((state.frames[i] ?? 0) >= need) return i;
  }
  return -1;
}

export interface SessionWiringHost {
  readonly stage: Stage;
  readonly sound: SoundEngine;
  readonly hud: Hud;
  readonly avatarMotion: AvatarMotionController;
  readonly disruption: DisruptionController;
  readonly flukeApology: FlukeApologyController;
  readonly referee: RefereeController;
  readonly seatHasNativePresence: Set<number>;

  getSettings(): Settings;
  getMode(): GameMode;
  getRole(): RoomRole;
  setRole(role: RoomRole): void;
  getSeat(): number | null;
  setSeat(seat: number | null): void;
  getPlayerCount(): number;
  getActiveTableTier(): TableTierId;
  getActiveSetupMode(): SetupMode;
  setActiveSetupMode(mode: SetupMode): void;
  setActiveHandicapPlan(plan: HandicapPlan | null): void;
  setRoomCode(code: string): void;
  setBestOf(bestOf: number): void;
  getPlayers(): PlayerInfo[];
  setPlayers(players: PlayerInfo[]): void;
  setSpectators(spectators: SpectatorInfo[]): void;
  getPendingOnlineKind(): OnlineConnectAction['kind'] | null;
  setPendingOnlineKind(kind: OnlineConnectAction['kind'] | null): void;
  getActivePracticeDrill(): PracticeDrill;
  setActivePracticeDrill(drill: PracticeDrill): void;
  setScreen(screen: ScreenState): void;
  getGame(): GameState | null;
  setGame(game: GameState | null): void;
  getPhase(): PlayPhase;
  getSession(): GameSession | null;
  setActiveShotClockSec(sec: ShotClockSec): void;
  setActiveShotClock(clock: ShotClockState | null): void;
  setLocalClockPausedAt(ts: number | null): void;
  setLastShotClockTickKey(key: string): void;
  setSmokeAimActive(active: boolean): void;
  setRivalPose(pose: Pose | null): void;
  setIdleAimSeconds(sec: number): void;
  setLastAimTrackKey(key: string): void;
  setLocalPotStreak(streak: number): void;
  incrementLocalFrameFouls(): void;
  setLocalFrameFouls(fouls: number): void;
  getLastMatchSummary(): MatchEndSummary | null;
  setLastMatchSummary(summary: MatchEndSummary | null): void;
  setLastShot(record: ShotRecord | null): void;
  setOptimisticChalk(level: number | null): void;
  setConnection(status: 'connected' | 'connecting' | 'offline', rttMs: number): void;

  currentSpec(): VariantSpec;
  currentTableSpec(): TableSpec;
  myChalkLevel(): number;
  myTipHealth(): number;
  setActiveVariant(variant: GameVariant, playerCount?: number, tableTier?: TableTierId): void;
  resetAvatars(playerCount?: number): void;
  resetRefereePresentation(): void;
  cancelRefereePresentation(): void;
  clearAllStrokeOverrides(): void;
  setupShowcaseRack(): void;
  syncAvatarPool(): void;
  applyAuthoritativeState(state: GameState, resetCamera: boolean): void;
  stepShotClock(): void;
  updateWallScoreboard(): void;
  syncHud(): void;
  resolvePhysicsForShot(
    state: GameState,
    seat: number,
    maintenanceOverride?: CueMaintenanceState,
  ): CuePhysicsProfile;
  beginStrokePlayback(
    preState: GameState,
    seat: number,
    cmd: ShotCmd,
    result: ShotResult,
    replay: boolean,
    physicsOverride?: CuePhysicsProfile,
  ): void;
  cancelStroke(): void;
  announceCalls(calls: Call[], state: GameState): boolean;
  computeMatchWinner(state: GameState, spec: VariantSpec): number;
  buildMatchTelemetrySummary(): MatchTelemetrySummary;
  syncOnlineProfileAfterEvent(frameEnded: boolean, matchEnded: boolean): Promise<void>;
  finishTourOrAiFrame(frameNo: number, state: GameState, matchWinner: number, conceded: boolean): void;
  handleEmoteEvent(ev: EmoteEvent): void;
  handleEtiquetteEvent(ev: EtiquetteResolutionEvent): void;
  returnToMenu(playSound?: boolean): void;
}

export function createSessionCallbacks(host: SessionWiringHost): SessionCallbacks {
  return {
    onRoom: (room: RoomSnapshot) => {
      host.setActiveSetupMode(room.setupMode);
      host.setActiveHandicapPlan(room.handicapPlan);
      host.setActiveVariant(room.variant, room.playerCount, room.tableTier);
      host.setRoomCode(room.code);
      host.setRole(room.role);
      host.setSeat(room.seat);
      host.setBestOf(room.bestOf);
      host.setPlayers(room.players);
      host.setSpectators(room.spectators);
      host.setPendingOnlineKind(null);
      if (host.getMode() !== 'practice') host.setActivePracticeDrill('standard');
      host.resetAvatars(room.playerCount);
      host.resetRefereePresentation();
      host.flukeApology.syncPending(room.pendingFluke ?? null, room.serverNow);
      host.setActiveShotClockSec(room.shotClockSec ?? 0);
      host.setActiveShotClock(room.shotClock ?? null);
      host.setLocalClockPausedAt(null);
      host.setLastShotClockTickKey('');
      host.setSmokeAimActive(false);
      host.disruption.clearTransient(host.stage);
      host.stage.effects.clearChalkPool();
      host.disruption.syncStates(
        room.disruptionSeats,
        room.playerCount,
        room.players.map((p) => p.cigaretteId),
        host.stage,
        room.seat,
        room.setupMode,
      );
      if (room.presences) {
        const nowSec = performance.now() / 1000;
        for (let i = 0; i < room.presences.length; i++) {
          const p = room.presences[i];
          if (p) {
            host.seatHasNativePresence.add(i);
            host.avatarMotion.pushPresence(i, p, nowSec);
          }
        }
      }
      host.avatarMotion.clearAllActions();
      host.avatarMotion.syncLateJoinState(room.activeActions, room.activeEmotes, Date.now());
      const rivalName = pickRivalName(room.players, room.seat, host.getGame());
      if (rivalName) host.stage.setRivalName(rivalName);
      if (!room.state) {
        host.setScreen('lobby');
        host.setGame(null);
        host.setupShowcaseRack();
        host.syncHud();
        return;
      }
      host.setScreen('table');
      host.syncAvatarPool();
      host.applyAuthoritativeState(room.state, true);
      host.stepShotClock();
    },

    onPlayers: (players: PlayerInfo[]) => {
      const prevPlayers = host.getPlayers();
      host.setPlayers(players);
      for (let i = 0; i < players.length; i++) {
        const prev = prevPlayers[i];
        const next = players[i];
        if (next && (!prev || (!prev.online && next.online) || prev.name !== next.name)) {
          host.avatarMotion.resetSeatBuffer(i);
          host.seatHasNativePresence.delete(i);
        }
      }
      const rivalName = pickRivalName(players, host.getSeat(), host.getGame());
      if (rivalName) host.stage.setRivalName(rivalName);
      host.disruption.syncStates(
        host.getSession()?.getDisruptionStates?.(),
        host.getPlayerCount(),
        players.map((p) => p.cigaretteId),
        host.stage,
        host.getSeat(),
        host.getActiveSetupMode(),
      );
      host.syncAvatarPool();
      host.updateWallScoreboard();
      host.syncHud();
    },

    onSpectators: (spectators: SpectatorInfo[]) => {
      host.setSpectators(spectators);
      host.syncHud();
    },

    onFrame: (state: GameState) => {
      host.setActiveVariant(state.variant, state.playerCount, host.getActiveTableTier());
      host.setScreen('table');
      host.setRivalPose(null);
      host.clearAllStrokeOverrides();
      host.setSmokeAimActive(false);
      host.avatarMotion.clearAllBuffers();
      host.avatarMotion.clearAllEmotes();
      host.avatarMotion.clearAllActions();
      host.flukeApology.clear();
      host.seatHasNativePresence.clear();
      host.stage.effects.clearChalkPool();
      host.disruption.resetFrame(
        state.playerCount,
        host.getPlayers().map((p) => p.cigaretteId),
        host.stage,
        host.getSeat(),
        host.getActiveSetupMode(),
      );
      host.setIdleAimSeconds(0);
      host.setLastAimTrackKey('');
      host.setLocalPotStreak(0);
      host.setLocalFrameFouls(0);
      host.setLastMatchSummary(null);
      host.resetRefereePresentation();
      host.syncAvatarPool();
      host.applyAuthoritativeState(state, true);
      const mode = host.getMode();
      if (mode === 'exam' || mode === 'ghost' || mode === 'daily') {
        return;
      }
      if (state.shotNo === 0 && !(mode === 'practice' && host.getActivePracticeDrill() !== 'standard')) {
        const rerackTask = buildRerackTask({
          spec: host.currentTableSpec(),
          variant: state.variant,
          nextState: state,
        });
        if (rerackTask) host.referee.enqueue(rerackTask);
      }
      const spec = host.currentSpec();
      host.hud.showCallout(
        {
          title: spec.carryScores ? `RACK ${state.frameNo}` : `FRAME ${state.frameNo}`,
          subtitle: spec.carryScores ? '新盘开球' : '新局开球',
          tone: 'gold',
        },
        1800,
      );
    },

    onShot: (seat: number, cmd: ShotCmd, result: ShotResult, shotMaintenance?: CueMaintenanceState) => {
      host.cancelRefereePresentation();
      const phase = host.getPhase();
      if (phase.kind === 'stroke' && !phase.replay) {
        host.setGame(phase.result.state);
      }
      const curGame = host.getGame();
      const pre = curGame ? cloneGameState(curGame) : result.state;
      const physics = host.resolvePhysicsForShot(pre, seat, shotMaintenance);
      host.setLastShot({ preState: pre, seat, cmd, result, physics });
      host.beginStrokePlayback(pre, seat, cmd, result, false, physics);
    },

    onUpdate: (state: GameState, calls: Call[]) => {
      const curGame = host.getGame();
      const prevFrameNo = curGame?.frameNo ?? state.frameNo;
      const prevGame = curGame ? cloneGameState(curGame) : null;
      const hadShotClockTimeout = calls.some(
        (c) =>
          ((c.k === 'foul' || c.k === 'chaseFoul') && c.reason === 'shotClock') ||
          (c.k === 'chase' && c.kind === 'threeFouls'),
      );
      if (
        hadShotClockTimeout ||
        state.phase === 'over' ||
        (prevGame !== null && prevGame.turn !== state.turn)
      ) {
        host.cancelStroke();
        host.cancelRefereePresentation();
      }
      const mode = host.getMode();
      if (
        (mode === 'ai' || mode === 'tour') &&
        prevGame !== null &&
        prevGame.turn === host.getSeat() &&
        hadShotClockTimeout
      ) {
        host.incrementLocalFrameFouls();
        host.setLocalPotStreak(0);
      }
      host.applyAuthoritativeState(state, false);
      if (
        prevGame &&
        calls.some((c) => c.k === 'replaced') &&
        mode !== 'exam' &&
        mode !== 'ghost' &&
        mode !== 'daily'
      ) {
        const replaceTask = buildReplaceTask({
          spec: host.currentTableSpec(),
          prevState: prevGame,
          nextState: state,
          calls,
        });
        if (replaceTask) host.referee.enqueue(replaceTask);
      }
      host.announceCalls(calls, state);
      if (state.phase === 'over') {
        const matchWinner = host.computeMatchWinner(state, host.currentSpec());
        const wasConceded = !hadShotClockTimeout;
        if (mode === 'online' && host.getRole() === 'player') {
          if (matchWinner >= 0) {
            host.setLastMatchSummary(
              mergeMatchSummary(host.getLastMatchSummary(), {
                ratingDelta: 0,
                newRating: null,
                newlyUnlocked: emptyNewlyUnlocked(),
                telemetry: host.buildMatchTelemetrySummary(),
              }),
            );
            host.syncHud();
          }
          void host.syncOnlineProfileAfterEvent(true, matchWinner >= 0);
        } else if (mode === 'tour') {
          host.finishTourOrAiFrame(prevFrameNo, state, matchWinner, wasConceded);
        } else if (mode === 'ai') {
          host.finishTourOrAiFrame(prevFrameNo, state, matchWinner, wasConceded);
        }
      }
    },

    onPose: (pose: Pose, seat?: number) => {
      const game = host.getGame();
      if (seat !== undefined && game && seat !== game.turn) return;
      host.setRivalPose(pose);
      if (seat !== undefined) {
        const players = host.getPlayers();
        if (players[seat]?.name) {
          host.stage.setRivalName(players[seat].name);
        }
        if (!host.seatHasNativePresence.has(seat)) {
          host.avatarMotion.pushPresence(seat, poseToSeatPresence(pose), performance.now() / 1000);
        }
      }
    },

    onPresence: (seat: number, presence: SeatPresence) => {
      host.seatHasNativePresence.add(seat);
      host.avatarMotion.pushPresence(seat, presence, performance.now() / 1000);
    },

    onEmote: (ev: EmoteEvent) => {
      host.handleEmoteEvent(ev);
    },

    onFlukePending: (pending: PendingFlukeAck | null, serverNow?: number) => {
      host.flukeApology.syncPending(pending, serverNow, Date.now(), host.getPhase().kind === 'stroke');
      host.syncHud();
    },

    onEtiquette: (ev: EtiquetteResolutionEvent) => {
      host.handleEtiquetteEvent(ev);
    },

    onDisrupt: (event: DisruptionEvent, seatState: SeatDisruptionState, chalkStock?: number[]) => {
      const game = host.getGame();
      if (game && Array.isArray(chalkStock)) {
        host.setGame({ ...game, chalkStock: chalkStock.slice() });
      }
      const phase = host.getPhase();
      if (phase.kind === 'stroke' && !phase.replay && Array.isArray(chalkStock)) {
        phase.result.state.chalkStock = chalkStock.slice();
      }
      const actorName = host.getPlayers()[event.seat]?.name;
      host.disruption.handleDisruptEvent(
        event,
        seatState,
        performance.now() / 1000,
        host.getSeat(),
        host.avatarMotion,
        host.stage,
        host.sound,
        (msg, ms) => host.hud.showToast(msg, ms),
        actorName,
        host.getSettings().muteOpponentEmotes,
      );
      host.syncHud();
    },

    onDisruptRejected: (reason: string) => {
      host.disruption.cancelPredictedSmoke(host.getSeat(), host.avatarMotion);
      const msg =
        reason === 'cigarette_finished'
          ? '本局香烟已抽完掐灭，下局再点一根'
          : reason === 'no_chalk_stock'
            ? '巧克块已磕光，本局无法再擦粉或抖粉！'
            : reason === 'shooter_turn'
              ? '当前是你击球回合，不可自我干扰'
              : reason === 'phase_locked'
                ? '对手正在运杆出杆，暂停干扰'
                : reason === 'dr_immune'
                  ? '对手短时间内已吃过烟雾，稍后再试'
                  : '当前无法执行干扰动作';
      host.hud.showToast(msg, 2200);
      host.syncHud();
    },

    onChalk: (seat: number, chalk: number, chalkStock?: number) => {
      const game = host.getGame();
      if (game && seat >= 0 && seat < game.chalk.length) {
        const next = game.chalk.slice();
        next[seat] = chalk;
        const nextStock = game.chalkStock
          ? game.chalkStock.slice()
          : new Array<number>(game.chalk.length).fill(CHALK_STOCK_INITIAL);
        if (typeof chalkStock === 'number' && Number.isFinite(chalkStock)) {
          nextStock[seat] = chalkStock;
        }
        host.setGame({ ...game, chalk: next, chalkStock: nextStock });
      }
      const phase = host.getPhase();
      if (phase.kind === 'stroke' && !phase.replay && seat >= 0 && seat < phase.result.state.chalk.length) {
        phase.result.state.chalk[seat] = chalk;
        if (typeof chalkStock === 'number' && Number.isFinite(chalkStock)) {
          const nextResultStock = phase.result.state.chalkStock
            ? phase.result.state.chalkStock.slice()
            : new Array<number>(phase.result.state.chalk.length).fill(CHALK_STOCK_INITIAL);
          if (seat < nextResultStock.length) {
            nextResultStock[seat] = chalkStock;
            phase.result.state.chalkStock = nextResultStock;
          }
        }
      }
      host.stage.avatars.setSeatChalkLevel(seat, chalk);
      const mySeat = host.getSeat();
      if (mySeat !== null && seat === mySeat) {
        host.setOptimisticChalk(null);
        if (phase.kind !== 'stroke' || (phase.seat === mySeat && !phase.replay)) {
          host.stage.cue.setChalkLevel(host.myChalkLevel());
          host.stage.cue.setTipHealth(host.myTipHealth());
        }
      }
      host.syncHud();
    },

    onCardPlayed: (seat: number, cardId: string, state: GameState) => {
      host.setGame(state);
      const phase = host.getPhase();
      if (phase.kind === 'stroke' && !phase.replay) {
        phase.result.state.cardState = state.cardState;
      }
      const def = getCardDef(cardId);
      const actor = host.getPlayers()[seat]?.name || `玩家 ${seat + 1}`;
      if (def) {
        host.hud.showToast(`${actor} 打出「${def.nameZh}」· ${def.descZh}`, 2600);
      }
      host.syncHud();
    },

    onShotClock: (clock: ShotClockState | null) => {
      host.setActiveShotClock(clock);
      host.setLastShotClockTickKey('');
      host.stepShotClock();
    },

    onReject: (state: GameState | null) => {
      host.hud.showToast('当前指令被裁判拒绝，已同步最新球台');
      host.cancelRefereePresentation();
      host.stage.balls.clearVisualOverrides();
      if (state) host.applyAuthoritativeState(state, false);
    },

    onError: (code: RoomError | 'disconnected') => {
      let message = ERROR_TEXT_ZH[code] ?? '网络错误';
      const pendingKind = host.getPendingOnlineKind();
      if (code === 'full') {
        if (pendingKind === 'join') {
          message = '房间座位已满，可点击「观战」旁观';
        } else if (pendingKind === 'spectate' || host.getRole() === 'spectator') {
          message = '房间观战席已满';
        }
      }
      host.setPendingOnlineKind(null);
      host.hud.showToast(message, 3200);
      if (code === 'noRoom' || code === 'full') {
        host.returnToMenu();
      }
    },

    onConnection: (status: 'connected' | 'connecting' | 'offline', rttMs: number) => {
      host.setConnection(status, rttMs);
      host.syncHud();
    },
  };
}
