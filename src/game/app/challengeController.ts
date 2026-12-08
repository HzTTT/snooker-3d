import { DEFAULT_CUE_BAG, FULL_CUE_MAINTENANCE } from '../../../shared/equipment.ts';
import type { SetupMode, TableTierId } from '../../../shared/equipment.ts';
import type { ShotResult } from '../../../shared/match.ts';
import {
  advanceTourRun,
  applyGhostShotResult,
  createDailyChallenge,
  createExamStep,
  createGhostMatch,
  createTourRun,
  getExamDef,
  getGhostDef,
  getTourEvent,
  gradeDailyChallenge,
  gradeExamScore,
  scoreExamShot,
  todayUtcDateKey,
} from '../../../shared/modes.ts';
import type { ExamId, GhostId, TourEventId } from '../../../shared/modes.ts';
import type { World } from '../../../shared/physics.ts';
import { emptyNewlyUnlocked } from '../../../shared/progression.ts';
import type { ProgressEvent, UserProfile } from '../../../shared/progression.ts';
import type { SpectatorInfo } from '../../../shared/protocol.ts';
import { newFrame } from '../../../shared/rules.ts';
import { cloneGameState } from '../../../shared/rules.ts';
import type { Call, GameState } from '../../../shared/rules.ts';
import { computeTpa } from '../../../shared/telemetry.ts';
import type { ShotTelemetry } from '../../../shared/telemetry.ts';
import type { GameVariant } from '../../../shared/variants.ts';
import type { SoundEngine } from '../../audio/sound.ts';
import type { Stage, TrophyRoomState } from '../../render/stage.ts';
import type { Hud } from '../../ui/hud.ts';
import type { AccountManager } from '../account.ts';
import type { CameraRig } from '../camera.ts';
import type { FlukeApologyController } from '../flukeApology.ts';
import { LocalSession } from '../session.ts';
import type { GameSession, OnlineConnectAction, SessionCallbacks } from '../session.ts';
import type {
  ActiveDailyState,
  ActiveExamState,
  ActiveGhostState,
  ActiveTourState,
  AiDifficulty,
  GameMode,
  MatchEndSummary,
  MatchTelemetrySummary,
  PlayPhase,
  PracticeDrill,
  Settings,
} from '../types.ts';
import { EXAM_GRADE_ZH, mergeMatchSummary } from './settings.ts';

export interface ChallengeHost {
  readonly account: AccountManager;
  readonly sound: SoundEngine;
  readonly hud: Hud;
  readonly stage: Stage;
  readonly cameraRig: CameraRig;
  readonly flukeApology: FlukeApologyController;

  getWorld(): World;
  getSettings(): Settings;
  getMode(): GameMode;
  setMode(mode: GameMode): void;
  setRole(role: 'player' | 'spectator'): void;
  getSeat(): number | null;
  setSeat(seat: number | null): void;
  setSpectators(spectators: SpectatorInfo[]): void;
  setPendingOnlineKind(kind: OnlineConnectAction['kind'] | null): void;
  getActiveTableTier(): TableTierId;
  getActiveSetupMode(): SetupMode;
  setActiveSetupMode(mode: SetupMode): void;
  setActivePracticeDrill(drill: PracticeDrill): void;
  getAiDifficulty(): AiDifficulty;
  setAiDifficulty(diff: AiDifficulty): void;
  getSession(): GameSession | null;
  setSession(session: GameSession | null): void;
  getPhase(): PlayPhase;
  setPhase(phase: PlayPhase): void;
  setGame(game: GameState | null): void;
  getLastMatchSummary(): MatchEndSummary | null;
  setLastMatchSummary(summary: MatchEndSummary | null): void;
  getLocalSessionId(): string;
  getLocalMatchSeq(): number;
  getLocalFrameFouls(): number;
  getLocalMatchHadFlukeSnub(): boolean;
  getRecordedLocalFrames(): Set<string>;
  getRecordedLocalMatches(): Set<number>;
  getMatchTpaCounts(): { made: number; errors: number };
  setPendingLocalMatchEvent(ev: Extract<ProgressEvent, { kind: 'match' | 'tour_match' }> | null): void;

  requireAuthenticatedUser(): UserProfile | null;
  clearModeStates(): void;
  disposeSession(): void;
  resetTransientState(): void;
  initLocalTracking(): void;
  setActiveVariant(variant: GameVariant, playerCount?: number, tableTier?: TableTierId): void;
  createSessionCallbacks(): SessionCallbacks;
  flushPendingLocalProgress(): Promise<void>;
  flushPendingLocalMatchEvent(): Promise<void>;
  applyAuthoritativeState(state: GameState, resetCamera: boolean): void;
  announceCalls(calls: Call[], state: GameState): boolean;
  announceShotTagCallout(tel: ShotTelemetry, calls: readonly Call[], callShown: boolean): void;
  buildMatchTelemetrySummary(): MatchTelemetrySummary;
  buildTrophyRoomState(): TrophyRoomState;
  updateWallScoreboard(): void;
  recordLocalEvent(event: ProgressEvent, captureMatchSummary?: boolean): Promise<void>;
  syncHud(): void;
}

export class ChallengeController {
  activeExam: ActiveExamState | null = null;
  activeExamSeed = 1;
  activeGhost: ActiveGhostState | null = null;
  pendingGhostNextGame: GameState | null = null;
  activeDaily: ActiveDailyState | null = null;
  activeTour: ActiveTourState | null = null;
  activeTourSetupMode: SetupMode = 'fixed';
  private tourBuyInPending = false;
  private readonly host: ChallengeHost;

  constructor(host: ChallengeHost) {
    this.host = host;
  }

  clear(): void {
    this.activeExam = null;
    this.activeGhost = null;
    this.pendingGhostNextGame = null;
    this.activeDaily = null;
    this.activeTour = null;
    this.host.stage.effects.setTargetZone(false, 0, 0, 0);
  }

  syncExamTargetZone(): void {
    const z =
      this.host.getMode() === 'exam' && this.activeExam && !this.activeExam.finished
        ? this.activeExam.step.targetZone
        : undefined;
    if (z) {
      this.host.stage.effects.setTargetZone(true, z.x, z.z, z.r);
    } else {
      this.host.stage.effects.setTargetZone(false, 0, 0, 0);
    }
  }

  getActiveModeDetail(mode: GameMode): Record<string, unknown> | null {
    if (mode === 'exam' && this.activeExam) {
      return {
        kind: 'exam',
        examId: this.activeExam.examId,
        stepIndex: this.activeExam.stepIndex,
        totalSteps: this.activeExam.totalSteps,
        score: this.activeExam.score,
        grade: this.activeExam.grade,
        finished: this.activeExam.finished,
      };
    }
    if (mode === 'ghost' && this.activeGhost) {
      return {
        kind: 'ghost',
        ghostId: this.activeGhost.ghost.ghostId,
        raceTo: this.activeGhost.ghost.raceTo,
        playerRacks: this.activeGhost.ghost.playerRacks,
        ghostRacks: this.activeGhost.ghost.ghostRacks,
        currentStreak: this.activeGhost.ghost.currentStreak,
        bestStreak: this.activeGhost.ghost.bestStreak,
        over: this.activeGhost.ghost.over,
      };
    }
    if (mode === 'daily' && this.activeDaily) {
      return {
        kind: 'daily',
        dateKey: this.activeDaily.spec.dateKey,
        shotsTaken: this.activeDaily.shotsTaken,
        parShots: this.activeDaily.spec.parShots,
        cleared: this.activeDaily.cleared,
        grade: this.activeDaily.grade,
        finished: this.activeDaily.finished,
      };
    }
    if (mode === 'tour' && this.activeTour) {
      return {
        kind: 'tour',
        eventId: this.activeTour.run.eventId,
        round: this.activeTour.run.round,
        completed: this.activeTour.run.completed,
        wonTitle: this.activeTour.run.wonTitle,
        totalPrizeEarned: this.activeTour.run.totalPrizeEarned,
      };
    }
    return null;
  }

  startExam(examId: ExamId): void {
    const user = this.host.requireAuthenticatedUser();
    if (!user) return;
    const def = getExamDef(examId);
    const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
    const step = createExamStep(examId, 0, seed);
    const settings = this.host.getSettings();
    this.host.sound.unlock();
    this.host.sound.playUiTick();
    this.host.clearModeStates();
    this.host.disposeSession();
    this.host.setActivePracticeDrill('standard');
    this.host.resetTransientState();
    this.host.initLocalTracking();
    this.host.setActiveSetupMode(settings.setupMode);
    this.host.setActiveVariant(def.variant, 2, def.tableTier);
    this.host.setMode('exam');
    this.host.setRole('player');
    this.host.setSeat(0);
    this.host.setSpectators([]);
    this.host.setPendingOnlineKind(null);
    this.activeExamSeed = seed;
    this.activeExam = {
      examId,
      stepIndex: 0,
      totalSteps: def.totalSteps,
      score: 0,
      step,
      lastFeedback: '',
      finished: false,
      grade: 'none',
    };
    this.host.setSession(
      new LocalSession(
        'practice',
        user.username,
        1,
        'club',
        'standard',
        this.host.createSessionCallbacks(),
        {
          variant: def.variant,
          localCigaretteId: settings.cigaretteId,
          tableTier: def.tableTier,
          setupMode: this.host.getActiveSetupMode(),
          seatBags: [this.host.account.getCueBag(), { ...DEFAULT_CUE_BAG }],
          seatMaintenance: [this.host.account.getCueMaintenance(), { ...FULL_CUE_MAINTENANCE }],
          initialState: step.state,
          customModeTag: 'exam',
          opponentNames: ['考官'],
        },
      ),
    );
    this.syncExamTargetZone();
    this.host.hud.showCallout({ title: def.title, subtitle: step.goalText, tone: 'gold' }, 2600);
  }

  startGhost(
    ghostId: GhostId,
    raceTo: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
  ): void {
    const user = this.host.requireAuthenticatedUser();
    if (!user) return;
    const def = getGhostDef(ghostId);
    const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
    const { ghost, game } = createGhostMatch(ghostId, raceTo, tableTier, seed);
    const settings = this.host.getSettings();
    this.host.sound.unlock();
    this.host.sound.playUiTick();
    this.host.clearModeStates();
    this.host.disposeSession();
    this.host.setActivePracticeDrill('standard');
    this.host.resetTransientState();
    this.host.initLocalTracking();
    this.host.setActiveSetupMode(setupMode);
    this.host.setActiveVariant(def.variant, 2, tableTier);
    this.host.setMode('ghost');
    this.host.setRole('player');
    this.host.setSeat(0);
    this.host.setSpectators([]);
    this.host.setPendingOnlineKind(null);
    this.activeGhost = {
      ghost,
      lastFeedback: '开球后获得全场自由球，一杆清台即胜本盘！',
    };
    this.pendingGhostNextGame = null;
    this.host.setSession(
      new LocalSession(
        'practice',
        user.username,
        ghost.raceTo * 2 - 1,
        'club',
        'standard',
        this.host.createSessionCallbacks(),
        {
          variant: def.variant,
          localCigaretteId: settings.cigaretteId,
          tableTier,
          setupMode,
          seatBags: [this.host.account.getCueBag(), { ...DEFAULT_CUE_BAG }],
          seatMaintenance: [this.host.account.getCueMaintenance(), { ...FULL_CUE_MAINTENANCE }],
          initialState: game,
          customModeTag: 'ghost',
          opponentNames: ['幽灵 (Ghost)'],
        },
      ),
    );
    this.host.hud.showCallout(
      { title: def.title, subtitle: `抢 ${ghost.raceTo} 盘 · 开球后全场自由球一杆清台`, tone: 'gold' },
      2500,
    );
  }

  startDailyChallenge(): void {
    const user = this.host.requireAuthenticatedUser();
    if (!user) return;
    const spec = createDailyChallenge(todayUtcDateKey());
    const settings = this.host.getSettings();
    this.host.sound.unlock();
    this.host.sound.playUiTick();
    this.host.clearModeStates();
    this.host.disposeSession();
    this.host.setActivePracticeDrill('standard');
    this.host.resetTransientState();
    this.host.initLocalTracking();
    this.host.setActiveSetupMode(settings.setupMode);
    this.host.setActiveVariant(spec.variant, 2, spec.tableTier);
    this.host.setMode('daily');
    this.host.setRole('player');
    this.host.setSeat(0);
    this.host.setSpectators([]);
    this.host.setPendingOnlineKind(null);
    this.activeDaily = {
      spec,
      shotsTaken: 0,
      hadFoul: false,
      finished: false,
      cleared: false,
      grade: 'none',
    };
    this.host.setSession(
      new LocalSession(
        'practice',
        user.username,
        1,
        'club',
        'standard',
        this.host.createSessionCallbacks(),
        {
          variant: spec.variant,
          localCigaretteId: settings.cigaretteId,
          tableTier: spec.tableTier,
          setupMode: this.host.getActiveSetupMode(),
          seatBags: [this.host.account.getCueBag(), { ...DEFAULT_CUE_BAG }],
          seatMaintenance: [this.host.account.getCueMaintenance(), { ...FULL_CUE_MAINTENANCE }],
          initialState: spec.state,
          customModeTag: 'daily',
          opponentNames: ['每日标准'],
        },
      ),
    );
    this.host.hud.showCallout({ title: spec.title, subtitle: spec.subtitle, tone: 'gold' }, 2600);
  }

  async startTourEvent(eventId: TourEventId, setupMode: SetupMode): Promise<void> {
    if (this.tourBuyInPending) return;
    this.tourBuyInPending = true;
    let shouldLaunch = false;
    try {
      await this.host.flushPendingLocalProgress();
      const user = this.host.requireAuthenticatedUser();
      if (!user) return;
      const ev = getTourEvent(eventId);
      if (user.economy.orderOfMerit < ev.minOrderOfMerit) {
        this.host.hud.showToast(`需要 ${ev.minOrderOfMerit} 奖金积分方可报名「${ev.title}」`, 2800);
        return;
      }
      if (ev.buyIn > 0 && user.economy.chips < ev.buyIn) {
        this.host.hud.showToast(
          `筹码不足（报名费 ${ev.buyIn} 筹码），可通过考级/幽灵赛/每日残局赚取或领取免费补贴`,
          3200,
        );
        return;
      }
      if (ev.buyIn > 0) {
        const buyInRes = await this.host.account.enterTourEvent(eventId);
        if (!buyInRes) {
          const reason = this.host.account.getLastProgressError();
          const msg =
            reason === 'insufficient_chips'
              ? `报名扣费失败：筹码不足（需 ${ev.buyIn} 筹码）`
              : reason === 'insufficient_merit'
                ? `报名失败：需要 ${ev.minOrderOfMerit} 奖金积分方可报名「${ev.title}」`
                : `报名「${ev.title}」未通过服务端校验，请稍后重试`;
          this.host.hud.showToast(msg, 3000);
          this.host.syncHud();
          return;
        }
      }
      shouldLaunch = true;
    } finally {
      this.tourBuyInPending = false;
    }
    if (!shouldLaunch) return;

    const run = createTourRun(eventId);
    this.activeTourSetupMode = setupMode;
    this.launchTourRound(run, setupMode);
  }

  launchTourRound(run: ActiveTourState['run'], setupMode: SetupMode): void {
    const user = this.host.requireAuthenticatedUser();
    if (!user) return;
    const ev = getTourEvent(run.eventId);
    const opp = ev.opponents[run.round];
    const settings = this.host.getSettings();
    this.host.sound.unlock();
    this.host.sound.playUiTick();
    this.host.clearModeStates();
    this.host.disposeSession();
    this.host.setActiveSetupMode(setupMode);
    this.host.setActivePracticeDrill('standard');
    this.host.setActiveVariant(ev.variant, 2, ev.tableTier);
    this.host.resetTransientState();
    this.host.initLocalTracking();
    this.host.setMode('tour');
    this.host.setRole('player');
    this.host.setSeat(0);
    this.host.setSpectators([]);
    this.host.setPendingOnlineKind(null);
    this.host.setAiDifficulty(opp.difficulty);
    this.activeTour = { run };
    this.host.setSession(
      new LocalSession(
        'ai',
        user.username,
        ev.bestOf,
        opp.difficulty,
        'standard',
        this.host.createSessionCallbacks(),
        {
          variant: ev.variant,
          localCueStyle: settings.cueStyle,
          localCigaretteId: settings.cigaretteId,
          tableTier: ev.tableTier,
          setupMode,
          seatBags: [this.host.account.getCueBag(), { ...DEFAULT_CUE_BAG }],
          seatMaintenance: [this.host.account.getCueMaintenance(), { ...FULL_CUE_MAINTENANCE }],
          opponentNames: [opp.name],
          initialSportsmanship: user.sportsmanship,
        },
      ),
    );
    const roundTitle = run.round === 0 ? '1/4 决赛' : run.round === 1 ? '半决赛' : '冠军决赛';
    this.host.hud.showCallout(
      { title: `${ev.title} · ${roundTitle}`, subtitle: `对阵 ${opp.name} (${opp.styleTag})`, tone: 'gold' },
      2600,
    );
  }

  advanceTourRound(): void {
    if (this.host.getMode() !== 'tour' || !this.activeTour || this.activeTour.run.completed) return;
    this.launchTourRound(this.activeTour.run, this.activeTourSetupMode);
  }

  retryChallenge(): void {
    const mode = this.host.getMode();
    if (mode === 'exam' && this.activeExam) {
      this.startExam(this.activeExam.examId);
    } else if (mode === 'ghost' && this.activeGhost) {
      this.startGhost(
        this.activeGhost.ghost.ghostId,
        this.activeGhost.ghost.raceTo,
        this.activeGhost.ghost.tableTier,
        this.host.getActiveSetupMode(),
      );
    } else if (mode === 'daily') {
      this.startDailyChallenge();
    } else if (mode === 'tour' && this.activeTour) {
      void this.startTourEvent(this.activeTour.run.eventId, this.activeTourSetupMode);
    }
  }

  handleNextFrame(): boolean {
    const mode = this.host.getMode();
    if (mode === 'ghost' && this.activeGhost) {
      if (this.activeGhost.ghost.over) {
        this.retryChallenge();
        return true;
      }
      this.host.setLastMatchSummary(null);
      const g = this.activeGhost.ghost;
      let nextGame = this.pendingGhostNextGame;
      this.pendingGhostNextGame = null;
      if (!nextGame) {
        const seed = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
        nextGame = newFrame(seed, 0, [g.playerRacks, g.ghostRacks], g.rackNo, {
          variant: getGhostDef(g.ghostId).variant,
          playerCount: 2,
        });
      }
      this.host.getSession()?.replaceState?.(nextGame);
      this.host.hud.showCallout(
        {
          title: `幽灵赛 第 ${g.rackNo} 盘`,
          subtitle: `比分 你 ${g.playerRacks} : ${g.ghostRacks} 幽灵 (抢 ${g.raceTo})`,
          tone: 'gold',
        },
        1900,
      );
      return true;
    }

    if (mode === 'tour' && this.activeTour) {
      const phase = this.host.getPhase();
      if (phase.kind === 'frameOver' && phase.matchWinner >= 0) {
        if (!this.activeTour.run.completed) {
          this.host.getSession()?.flushPendingFluke?.();
          void this.host.flushPendingLocalMatchEvent();
          this.advanceTourRound();
        } else {
          void this.startTourEvent(this.activeTour.run.eventId, this.activeTourSetupMode);
        }
        return true;
      }
      this.host.setLastMatchSummary(null);
      this.host.getSession()?.next();
      return true;
    }

    if (mode === 'exam' || mode === 'daily') {
      this.retryChallenge();
      return true;
    }

    return false;
  }

  handleExamShotDone(preState: GameState, result: ShotResult, tel: ShotTelemetry): void {
    const exam = this.activeExam!;
    const scored = scoreExamShot(exam.examId, exam.step, preState, result.state, tel);
    const isSingleCumulative = exam.step.kind === 'visit_break' || exam.step.kind === 'colours_clear';
    const nextScore = isSingleCumulative ? scored.points : exam.score + scored.points;

    if (!scored.stepDone) {
      this.activeExam = { ...exam, score: nextScore, lastFeedback: scored.summary };
      this.host.applyAuthoritativeState(result.state, false);
      const callShown = this.host.announceCalls(result.calls, result.state);
      this.host.announceShotTagCallout(tel, result.calls, callShown);
      this.host.hud.showToast(scored.summary, 1800);
      return;
    }

    if (exam.stepIndex + 1 < exam.totalSteps) {
      const nextIndex = exam.stepIndex + 1;
      const nextStep = createExamStep(exam.examId, nextIndex, this.activeExamSeed);
      this.activeExam = {
        ...exam,
        stepIndex: nextIndex,
        score: nextScore,
        step: nextStep,
        lastFeedback: scored.summary,
      };
      this.host.getSession()?.replaceState?.(nextStep.state);
      this.host.hud.showCallout(
        {
          title: `第 ${exam.stepIndex + 1} 关 · +${scored.points} 分`,
          subtitle: scored.summary,
          tone: scored.points >= 15 ? 'win' : scored.points > 0 ? 'gold' : 'foul',
        },
        2200,
      );
      return;
    }

    const grade = gradeExamScore(exam.examId, nextScore);
    const passed = grade !== 'none';
    this.activeExam = {
      ...exam,
      score: nextScore,
      lastFeedback: scored.summary,
      finished: true,
      grade,
    };
    this.host.stage.effects.setTargetZone(false, 0, 0, 0);
    this.host.setGame(result.state);
    const world = this.host.getWorld();
    world.setLayout(result.state.xz, result.state.on);
    this.host.stage.balls.sync(world, 1 / 60);
    this.host.stage.cue.hide();
    this.host.stage.bridgeHand.hide();
    this.host.stage.effects.setPlacement(false, 0, 0, true);
    this.host.stage.effects.clearHighlights();
    this.host.setPhase({ kind: 'frameOver', winner: passed ? 0 : 1, matchWinner: passed ? 0 : 1 });
    this.host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    this.host.cameraRig.mode = 'menu';
    this.host.setLastMatchSummary({
      ratingDelta: 0,
      newRating: null,
      newlyUnlocked: emptyNewlyUnlocked(),
      telemetry: this.host.buildMatchTelemetrySummary(),
    });
    this.host.updateWallScoreboard();

    if (this.host.account.isLoggedIn()) {
      void this.host.recordLocalEvent(
        {
          kind: 'exam',
          recordId: `${this.host.getLocalSessionId()}:exam:${exam.examId}:${this.host.getLocalMatchSeq()}`,
          variant: getExamDef(exam.examId).variant,
          examId: exam.examId,
          score: nextScore,
          grade,
        },
        true,
      );
    }

    if (passed) {
      this.host.sound.playApplause(grade === 'master' || grade === 'gold' ? 'century' : 'polite');
    }
    this.host.hud.showCallout(
      {
        title: passed ? `考级通过 · ${EXAM_GRADE_ZH[grade]}` : '考级未达标',
        subtitle: `总分 ${nextScore}/100 · ${scored.summary}`,
        tone: passed ? 'win' : 'foul',
      },
      2800,
    );
    this.host.syncHud();
  }

  handleGhostShotDone(preState: GameState, result: ShotResult, tel: ShotTelemetry): void {
    const gRes = applyGhostShotResult(this.activeGhost!.ghost, preState, result.state, tel);
    this.activeGhost = { ghost: gRes.ghost, lastFeedback: gRes.message };

    if (gRes.rackOutcome === 'continue') {
      if (gRes.nextGame.inHand || result.state.turn !== 0) {
        this.host.getSession()?.replaceState?.(gRes.nextGame);
        this.host.hud.showCallout({ title: '全场自由球！', subtitle: gRes.message, tone: 'gold' }, 2200);
      } else {
        this.host.applyAuthoritativeState(result.state, false);
        const callShown = this.host.announceCalls(result.calls, result.state);
        this.host.announceShotTagCallout(tel, result.calls, callShown);
      }
      return;
    }

    const playerWonRack = gRes.rackOutcome === 'player_won';
    this.pendingGhostNextGame = gRes.ghost.over ? null : gRes.nextGame;
    const endState = cloneGameState(result.state);
    endState.phase = 'over';
    endState.winner = playerWonRack ? 0 : 1;
    endState.frames = [gRes.ghost.playerRacks, gRes.ghost.ghostRacks];
    this.host.setGame(endState);
    const world = this.host.getWorld();
    world.setLayout(result.state.xz, result.state.on);
    this.host.stage.balls.sync(world, 1 / 60);
    this.host.stage.cue.hide();
    this.host.stage.bridgeHand.hide();
    this.host.stage.effects.setPlacement(false, 0, 0, true);
    this.host.stage.effects.clearHighlights();
    const matchWinner = gRes.ghost.over ? (gRes.ghost.playerWon ? 0 : 1) : -1;
    this.host.setPhase({ kind: 'frameOver', winner: playerWonRack ? 0 : 1, matchWinner });
    this.host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
    this.host.cameraRig.mode = 'menu';
    this.host.updateWallScoreboard();

    if (playerWonRack) {
      this.host.sound.playApplause(gRes.ghost.over ? 'century' : 'polite');
    }
    this.host.hud.showCallout(
      {
        title: playerWonRack ? '清台击败幽灵!' : '幽灵拿下本盘',
        subtitle: gRes.message,
        tone: playerWonRack ? 'win' : 'foul',
      },
      2600,
    );

    if (gRes.ghost.over) {
      this.host.setLastMatchSummary({
        ratingDelta: 0,
        newRating: null,
        newlyUnlocked: emptyNewlyUnlocked(),
        telemetry: this.host.buildMatchTelemetrySummary(),
      });
      if (this.host.account.isLoggedIn()) {
        void this.host.recordLocalEvent(
          {
            kind: 'ghost',
            recordId: `${this.host.getLocalSessionId()}:ghost:${gRes.ghost.ghostId}:${this.host.getLocalMatchSeq()}`,
            variant: getGhostDef(gRes.ghost.ghostId).variant,
            ghostId: gRes.ghost.ghostId,
            won: gRes.ghost.playerWon,
            playerRacks: gRes.ghost.playerRacks,
            ghostRacks: gRes.ghost.ghostRacks,
            bestStreak: gRes.ghost.bestStreak,
            tableTier: gRes.ghost.tableTier,
          },
          true,
        );
      }
    }
    this.host.syncHud();
  }

  handleDailyShotDone(result: ShotResult, tel: ShotTelemetry): void {
    const daily = this.activeDaily!;
    const shotsTaken = daily.shotsTaken + 1;
    const hadFoul = daily.hadFoul || tel.hadFoul;
    const cleared = !hadFoul && result.state.phase === 'over' && result.state.winner === 0;
    const failed =
      hadFoul ||
      (result.state.phase === 'over' && result.state.winner !== 0) ||
      (!cleared && shotsTaken >= daily.spec.parShots + 3);

    if (cleared || failed) {
      const grade = gradeDailyChallenge(shotsTaken, daily.spec.parShots, cleared, hadFoul);
      this.activeDaily = {
        ...daily,
        shotsTaken,
        hadFoul,
        finished: true,
        cleared,
        grade,
      };
      this.host.setGame(result.state);
      const world = this.host.getWorld();
      world.setLayout(result.state.xz, result.state.on);
      this.host.stage.balls.sync(world, 1 / 60);
      this.host.stage.cue.hide();
      this.host.stage.bridgeHand.hide();
      this.host.stage.effects.setPlacement(false, 0, 0, true);
      this.host.stage.effects.clearHighlights();
      this.host.setPhase({ kind: 'frameOver', winner: cleared ? 0 : 1, matchWinner: cleared ? 0 : 1 });
      this.host.stage.setFirstPersonViewmodelMode({ cue: false, hand: false });
      this.host.cameraRig.mode = 'menu';
      this.host.setLastMatchSummary({
        ratingDelta: 0,
        newRating: null,
        newlyUnlocked: emptyNewlyUnlocked(),
        telemetry: this.host.buildMatchTelemetrySummary(),
      });
      this.host.updateWallScoreboard();

      if (this.host.account.isLoggedIn()) {
        void this.host.recordLocalEvent(
          {
            kind: 'daily',
            recordId: `${this.host.getLocalSessionId()}:daily:${daily.spec.dateKey}:${this.host.getLocalMatchSeq()}`,
            variant: daily.spec.variant,
            dateKey: daily.spec.dateKey,
            shotsTaken,
            grade,
            cleared,
          },
          true,
        );
      }

      if (cleared) {
        this.host.sound.playApplause(grade === 'master' ? 'century' : 'polite');
      }
      this.host.hud.showCallout(
        {
          title: cleared ? `每日残局通关 · ${EXAM_GRADE_ZH[grade]}` : '每日残局挑战失败',
          subtitle: cleared
            ? `用杆 ${shotsTaken} / Par ${daily.spec.parShots}`
            : hadFoul
              ? '出现犯规，挑战结束'
              : `已达最大杆数 (${shotsTaken}/${daily.spec.parShots + 3})`,
          tone: cleared ? 'win' : 'foul',
        },
        2800,
      );
      this.host.syncHud();
      return;
    }

    this.activeDaily = { ...daily, shotsTaken, hadFoul };
    if (result.state.turn !== 0 && result.state.phase !== 'over') {
      const cont = cloneGameState(result.state);
      cont.turn = 0;
      cont.canPutBack = false;
      cont.missed = false;
      this.host.getSession()?.replaceState?.(cont);
    } else {
      this.host.applyAuthoritativeState(result.state, false);
    }
    const callShown = this.host.announceCalls(result.calls, result.state);
    this.host.announceShotTagCallout(tel, result.calls, callShown);
  }

  finishTourOrAiFrame(
    frameNo: number,
    state: GameState,
    matchWinner: number,
    conceded: boolean,
  ): void {
    const telemetrySummary = this.host.buildMatchTelemetrySummary();
    if (matchWinner >= 0) {
      this.host.setLastMatchSummary(
        mergeMatchSummary(this.host.getLastMatchSummary(), {
          ratingDelta: 0,
          newRating: null,
          newlyUnlocked: emptyNewlyUnlocked(),
          telemetry: telemetrySummary,
        }),
      );
    }

    const mode = this.host.getMode();
    const seat = this.host.getSeat();
    const localSessionId = this.host.getLocalSessionId();
    const localMatchSeq = this.host.getLocalMatchSeq();
    const recordedLocalFrames = this.host.getRecordedLocalFrames();
    const recordedLocalMatches = this.host.getRecordedLocalMatches();
    const localFrameFouls = this.host.getLocalFrameFouls();
    const hadFlukeSnub = this.host.getLocalMatchHadFlukeSnub();

    if (mode === 'tour' && this.activeTour) {
      const frameKey = `${localSessionId}:m${localMatchSeq}:f${frameNo}`;
      if (this.host.account.isLoggedIn() && !recordedLocalFrames.has(frameKey)) {
        recordedLocalFrames.add(frameKey);
        const wonFrame = state.winner === seat;
        void this.host.recordLocalEvent({
          kind: 'frame',
          recordId: frameKey,
          variant: state.variant,
          mode: 'tour',
          won: wonFrame,
          cleanFrame: !conceded && wonFrame && localFrameFouls === 0,
        });
      }

      if (matchWinner >= 0 && !recordedLocalMatches.has(localMatchSeq)) {
        recordedLocalMatches.add(localMatchSeq);
        const run = this.activeTour.run;
        const ev = getTourEvent(run.eventId);
        const opp = ev.opponents[run.round];
        const wonMatch = matchWinner === seat;
        const adv = advanceTourRun(run, wonMatch);
        this.activeTour = { run: adv.next };

        if (adv.next.wonTitle) {
          this.host.sound.playApplause('century');
          this.host.hud.showCallout(
            { title: `🏆 ${ev.title} 冠军！`, subtitle: `奖金 +${adv.prizeChips} 筹码 · 积分 +${adv.meritGain}`, tone: 'win' },
            3600,
          );
        } else if (wonMatch) {
          this.host.hud.showCallout(
            {
              title: `晋级${adv.next.round === 1 ? '半决赛' : '冠军决赛'}！`,
              subtitle: `本轮奖金 +${adv.prizeChips} 筹码 · 奖金积分 +${adv.meritGain}`,
              tone: 'win',
            },
            3000,
          );
        }

        if (this.host.account.isLoggedIn()) {
          const tourEvent: Extract<ProgressEvent, { kind: 'tour_match' }> = {
            kind: 'tour_match',
            recordId: `${localSessionId}:tour:${run.eventId}:r${run.round}:m${localMatchSeq}`,
            variant: state.variant,
            eventId: run.eventId,
            round: run.round,
            won: wonMatch,
            wonTitle: adv.next.wonTitle,
            opponentRating: opp.rating,
            aiDifficulty: opp.difficulty,
            tableTier: ev.tableTier,
            hadFlukeSnub,
          };
          if (this.host.flukeApology.getPending() !== null) {
            this.host.setPendingLocalMatchEvent(tourEvent);
          } else {
            void this.host.recordLocalEvent(tourEvent, true);
          }
        }
        this.host.stage.syncTrophyRoom(this.host.buildTrophyRoomState());
        this.host.syncHud();
      }
      return;
    }

    if (!this.host.account.isLoggedIn()) {
      if (matchWinner >= 0) this.host.syncHud();
      return;
    }

    const frameKey = `${localSessionId}:m${localMatchSeq}:f${frameNo}`;
    if (!recordedLocalFrames.has(frameKey)) {
      recordedLocalFrames.add(frameKey);
      const wonFrame = state.winner === seat;
      void this.host.recordLocalEvent({
        kind: 'frame',
        recordId: frameKey,
        variant: state.variant,
        mode: 'ai',
        won: wonFrame,
        cleanFrame: !conceded && wonFrame && localFrameFouls === 0,
      });
    }
    if (matchWinner >= 0 && !recordedLocalMatches.has(localMatchSeq)) {
      recordedLocalMatches.add(localMatchSeq);
      const matchRecordId = `${localSessionId}:m${localMatchSeq}`;
      const { made, errors } = this.host.getMatchTpaCounts();
      const matchTpa = Math.round(computeTpa(made, errors) * 1000);
      const matchEvent: Extract<ProgressEvent, { kind: 'match' }> = {
        kind: 'match',
        recordId: matchRecordId,
        variant: state.variant,
        mode: 'ai',
        won: matchWinner === seat,
        aiDifficulty: this.host.getAiDifficulty(),
        tableTier: this.host.getActiveTableTier(),
        matchTpa,
        hadFlukeSnub,
      };
      if (this.host.flukeApology.getPending() !== null) {
        this.host.setPendingLocalMatchEvent(matchEvent);
      } else {
        void this.host.recordLocalEvent(matchEvent, true);
      }
    }
  }
}
