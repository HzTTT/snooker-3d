import { chalkWarnOffset } from '../../../shared/chalk.ts';
import { computeTableTdf } from '../../../shared/equipment.ts';
import type { SetupMode, TableTierId } from '../../../shared/equipment.ts';
import { getExamDef, getTourEvent } from '../../../shared/modes.ts';
import type { HandicapPlan } from '../../../shared/progression.ts';
import type { PlayerInfo, RoomRole, SpectatorInfo } from '../../../shared/protocol.ts';
import { ballsOn, pointsRemaining } from '../../../shared/rules.ts';
import type { Call, GameState } from '../../../shared/rules.ts';
import { SHOT_TAG_LABELS_ZH } from '../../../shared/telemetry.ts';
import type { ShotTelemetry } from '../../../shared/telemetry.ts';
import { getVariant } from '../../../shared/variants.ts';
import type { GameVariant, TableSpec, VariantSpec } from '../../../shared/variants.ts';
import type { SoundEngine } from '../../audio/sound.ts';
import type { ScoreInfo } from '../../render/roomMesh.ts';
import type { Stage } from '../../render/stage.ts';
import type { Hud, HudState } from '../../ui/hud.ts';
import type { ViewportProfile } from '../../ui/viewport.ts';
import type { AccountManager } from '../account.ts';
import type { BridgePosture, RestPreference } from '../bridge.ts';
import type { CameraRig } from '../camera.ts';
import type { DisruptionController } from '../disruptionController.ts';
import type { FlukeApologyController } from '../flukeApology.ts';
import type { ShiftPullStroke } from '../stroke.ts';
import type {
  ActiveDailyState,
  ActiveExamState,
  ActiveGhostState,
  ActiveTourState,
  AimState,
  GameMode,
  MatchEndSummary,
  PlayPhase,
  ScreenState,
  Settings,
} from '../types.ts';
import { CHASE_TITLE_ZH, FOUL_TEXT_ZH, TAG_CALLOUT_PRIORITY } from './settings.ts';

export function announceCalls(
  calls: Call[],
  state: GameState,
  players: readonly PlayerInfo[],
  sound: SoundEngine,
  hud: Hud,
): boolean {
  if (calls.length === 0) return false;
  const pName = (s: number): string => players[s]?.name || `Player ${s + 1}`;
  const fmtSigned = (n: number): string => (n > 0 ? `+${n}` : String(n));

  for (const c of calls) {
    if (c.k === 'chase') {
      sound.playApplause(c.kind === 'bigGold' || c.kind === 'goldenBall' ? 'century' : 'polite');
      const deltaStr = c.deltas.map((d, i) => `${pName(i)} ${fmtSigned(d)}`).join(' · ');
      hud.showCallout(
        { title: CHASE_TITLE_ZH[c.kind], subtitle: `${pName(c.winner)} 胜 · ${deltaStr}`, tone: 'win' },
        3000,
      );
      return true;
    }
    if (c.k === 'chaseFoul') {
      hud.showCallout(
        {
          title: `FOUL · 追分犯规 (-${c.pts}/+${c.pts})`,
          subtitle: `${FOUL_TEXT_ZH[c.reason]} · ${pName(c.offender)} -${c.pts} / ${pName(c.to)} +${c.pts} · 自由球`,
          tone: 'foul',
        },
        2700,
      );
      return true;
    }
    if (c.k === 'frame') {
      sound.playApplause('century');
      hud.showCallout(
        { title: 'FRAME WON', subtitle: `${pName(c.winner)} 赢得本局`, tone: 'win' },
        2800,
      );
      return true;
    }
    if (c.k === 'respot') {
      hud.showCallout(
        { title: 'RE-SPOTTED BLACK', subtitle: '比分打平 · 争黑球加赛', tone: 'gold' },
        2600,
      );
      return true;
    }
    if (c.k === 'foul') {
      const miss = calls.some((x) => x.k === 'miss');
      const free = calls.some((x) => x.k === 'freeBall');
      const warn = calls.some((x) => x.k === 'warn');
      const inHandCall = calls.find((x): x is Extract<Call, { k: 'inHand' }> => x.k === 'inHand');
      const inHandText = inHandCall
        ? inHandCall.zone === 'kitchen'
          ? '对手获开球线后自由球'
          : inHandCall.zone === 'd'
            ? '对手获 D 区自由球'
            : '对手获全台自由球'
        : '';
      const title =
        c.pts > 0
          ? miss
            ? `FOUL & A MISS · ${c.pts}`
            : `FOUL · ${c.pts} POINTS`
          : 'FOUL · 犯规';
      const extra = [
        FOUL_TEXT_ZH[c.reason],
        free ? '自由球' : '',
        inHandText,
        warn ? '警告：连续两次空杆' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      hud.showCallout({ title, subtitle: extra, tone: 'foul' }, 2600);
      return true;
    }
    if (c.k === 'suit') {
      const label = c.suit === 'solids' ? '全色球 (1-7)' : '花色球 (9-15)';
      hud.showCallout(
        {
          title: c.suit === 'solids' ? 'SOLIDS · 全色' : 'STRIPES · 花色',
          subtitle: `${pName(c.seat)} 锁定${label}`,
          tone: 'gold',
        },
        2200,
      );
      return true;
    }
    if (c.k === 'putBack') {
      hud.showCallout({ title: 'PUT BACK IN', subtitle: '对手要求从原地继续击球', tone: 'gold' }, 2000);
      return true;
    }
    if (c.k === 'replaced') {
      hud.showCallout({ title: 'BALLS REPLACED', subtitle: '裁判已将球形复位重打', tone: 'gold' }, 2000);
      return true;
    }
    if (c.k === 'inHand') {
      const sub =
        c.zone === 'anywhere'
          ? '可在台面任意位置摆放母球'
          : c.zone === 'kitchen'
            ? '请在开球线后摆放母球'
            : '请在 D 区摆放母球';
      hud.showCallout({ title: 'BALL IN HAND · 自由球', subtitle: sub, tone: 'gold' }, 2000);
      return true;
    }
    if (c.k === 'pot') {
      if (state.variant === 'snooker') {
        if (state.breakPts >= 100 && state.breakPts - c.pts < 100) {
          sound.playApplause('century');
          hud.showCallout({ title: `CENTURY BREAK · ${state.breakPts}`, subtitle: '单杆破百！', tone: 'win' }, 2800);
          return true;
        } else if (state.breakPts >= 50 && state.breakPts - c.pts < 50) {
          sound.playApplause('polite');
          hud.showCallout({ title: `HALF-CENTURY · ${state.breakPts}`, subtitle: '精彩 50+ 单杆！', tone: 'break' }, 2000);
          return true;
        } else if (state.breakPts >= 25 && state.breakPts % 25 < c.pts) {
          sound.playApplause('polite');
          hud.showCallout({ title: `BREAK ${state.breakPts}`, subtitle: `进球 +${c.pts}`, tone: 'break' }, 1500);
          return true;
        }
      } else if (state.breakPts >= 3) {
        sound.playApplause('polite');
        hud.showCallout({ title: `RUN OF ${state.breakPts}`, subtitle: `连续进球 ${state.breakPts} 颗！`, tone: 'break' }, 1500);
        return true;
      }
    }
  }
  return false;
}

export function announceShotTagCallout(
  tel: ShotTelemetry,
  calls: readonly Call[],
  callShown: boolean,
  sound: SoundEngine,
  hud: Hud,
): void {
  if (tel.tags.length === 0 || tel.fluke !== null) return;
  const hasFrameOrFoul = calls.some(
    (c) => c.k === 'foul' || c.k === 'chaseFoul' || c.k === 'frame' || c.k === 'chase' || c.k === 'respot',
  );
  if (hasFrameOrFoul) return;
  if (callShown && !tel.tags.includes('maximum_147')) return;

  for (const tag of TAG_CALLOUT_PRIORITY) {
    if (!tel.tags.includes(tag)) continue;
    const meta = SHOT_TAG_LABELS_ZH[tag];
    const isHighlightWin =
      tag === 'maximum_147' ||
      tag === 'century_break' ||
      tag === 'golden_break' ||
      tag === 'big_gold' ||
      tag === 'small_gold' ||
      tag === 'respot_black_win' ||
      tag === 'comeback_snookers';
    if (tag === 'maximum_147' || tag === 'century_break') {
      sound.playApplause('century');
    } else if (tag === 'bank_shot' || tag === 'plant_combo' || tag === 'long_pot' || tag === 'thin_cut') {
      sound.playApplause('polite');
    }
    hud.showCallout(
      {
        title: meta.title,
        subtitle: meta.subtitle,
        tone: isHighlightWin ? 'win' : 'break',
      },
      isHighlightWin ? 2800 : 1900,
    );
    return;
  }
}

export interface WallScoreboardInput {
  readonly game: GameState | null;
  readonly variant: GameVariant;
  readonly spec: VariantSpec;
  readonly mode: GameMode;
  readonly bestOf: number;
  readonly players: readonly PlayerInfo[];
  readonly activeExam: ActiveExamState | null;
  readonly activeGhost: ActiveGhostState | null;
  readonly activeDaily: ActiveDailyState | null;
  readonly activeTour: ActiveTourState | null;
}

export function updateWallScoreboard(stage: Stage, input: WallScoreboardInput): void {
  const g = input.game;
  if (!g) {
    stage.room.scoreboard.draw(null, getVariant(input.variant).shortNameEn);
    return;
  }
  const { spec, mode, bestOf, players, activeExam, activeGhost, activeDaily, activeTour } = input;
  const names = Array.from({ length: g.playerCount }, (_, i) => players[i]?.name || `Player ${i + 1}`);
  const frames =
    mode === 'ghost' && activeGhost
      ? [activeGhost.ghost.playerRacks, activeGhost.ghost.ghostRacks]
      : mode === 'exam' && activeExam
        ? [activeExam.stepIndex + 1, activeExam.totalSteps]
        : Array.from({ length: g.playerCount }, (_, i) => g.frames[i] ?? 0);
  const points =
    mode === 'exam' && activeExam
      ? [activeExam.score, 100]
      : Array.from({ length: g.playerCount }, (_, i) => g.scores[i] ?? 0);
  const remaining = pointsRemaining(g);

  let title = spec.shortNameEn;
  let subtitle: string;
  let footerText: string;

  if (mode === 'exam' && activeExam) {
    title = 'PAT / BU EXAM';
    subtitle = `STEP ${activeExam.stepIndex + 1}/${activeExam.totalSteps} · SCORE ${activeExam.score}`;
    footerText = getExamDef(activeExam.examId).shortLabel;
  } else if (mode === 'ghost' && activeGhost) {
    title = 'PLAYING THE GHOST';
    subtitle = `RACE TO ${activeGhost.ghost.raceTo} · RACK ${activeGhost.ghost.rackNo}`;
    footerText = `STREAK  ${activeGhost.ghost.currentStreak}      BEST  ${activeGhost.ghost.bestStreak}`;
  } else if (mode === 'daily' && activeDaily) {
    title = 'DAILY CHALLENGE';
    subtitle = `${activeDaily.spec.dateKey} · PAR ${activeDaily.spec.parShots}`;
    footerText = `SHOTS  ${activeDaily.shotsTaken}      PAR  ${activeDaily.spec.parShots}`;
  } else if (spec.family === 'snooker') {
    subtitle =
      mode === 'tour' && activeTour
        ? `${getTourEvent(activeTour.run.eventId).shortLabel} · R${activeTour.run.round + 1} · BO${bestOf}`
        : `FRAME ${g.frameNo} · BEST OF ${bestOf}`;
    footerText = `BREAK  ${g.breakPts}      REMAINING  ${remaining}`;
  } else if (spec.family === 'eightBall') {
    subtitle =
      mode === 'tour' && activeTour
        ? `${getTourEvent(activeTour.run.eventId).shortLabel} · R${activeTour.run.round + 1} · BO${bestOf}`
        : `FRAME ${g.frameNo} · BEST OF ${bestOf}`;
    const suit = g.suits[g.turn] ?? 'open';
    const group = suit === 'open' ? 'OPEN TABLE' : suit === 'solids' ? 'SOLIDS 1-7' : 'STRIPES 9-15';
    footerText = `${group}      BALLS LEFT  ${remaining}`;
  } else {
    subtitle = `RACK ${g.frameNo}/${bestOf} · ${g.playerCount}P`;
    const lowest = ballsOn(g)[0];
    footerText = lowest ? `TARGET #${lowest}      RUN  ${g.breakPts}` : 'RACK COMPLETE';
  }

  const scoreInfo: ScoreInfo = {
    names,
    frames,
    points,
    turn: g.phase === 'over' ? -1 : g.turn,
    breakPts: g.breakPts,
    frameNo: g.frameNo,
    bestOf,
    remaining,
    title,
    subtitle,
    signedScores: spec.carryScores && mode !== 'ghost',
    footerText,
  };
  stage.room.scoreboard.draw(scoreInfo);
}

export interface HudStateBuildInput {
  readonly screen: ScreenState;
  readonly mode: GameMode;
  readonly variant: GameVariant;
  readonly playerCount: number;
  readonly activeTableTier: TableTierId;
  readonly activeSetupMode: SetupMode;
  readonly tableSpec: TableSpec;
  readonly ballM: number;
  readonly maxCueSpeed: number;
  readonly activeHandicapPlan: HandicapPlan | null;
  readonly activeExam: ActiveExamState | null;
  readonly activeGhost: ActiveGhostState | null;
  readonly activeDaily: ActiveDailyState | null;
  readonly activeTour: ActiveTourState | null;
  readonly roomCode: string;
  readonly role: RoomRole;
  readonly seat: number | null;
  readonly bestOf: number;
  readonly players: PlayerInfo[];
  readonly spectators: SpectatorInfo[];
  readonly game: GameState | null;
  readonly phase: PlayPhase;
  readonly cameraRig: CameraRig;
  readonly aim: AimState;
  readonly myChalkLevel: number;
  readonly hasLastShot: boolean;
  readonly paused: boolean;
  readonly settings: Settings;
  readonly currentBridgePosture: BridgePosture;
  readonly currentUsingRest: boolean;
  readonly restPreference: RestPreference;
  readonly connection: 'connected' | 'connecting' | 'offline';
  readonly rttMs: number;
  readonly savedRoomCode: string | null;
  readonly viewport: ViewportProfile;
  readonly fineAim: boolean;
  readonly shiftPull: ShiftPullStroke;
  readonly account: AccountManager;
  readonly lastMatchSummary: MatchEndSummary | null;
  readonly hud: Hud;
  readonly stage: Stage;
  readonly localEmoteCooldownUntil: number;
  readonly flukeApology: FlukeApologyController;
  readonly disruption: DisruptionController;
  readonly smokeAimActive: boolean;
}

export function buildHudState(input: HudStateBuildInput): HudState {
  const authState = input.account.getAuthState();
  const user = input.account.getUser();
  return {
    screen: input.screen,
    mode: input.mode,
    variant: input.variant,
    playerCount: input.playerCount,
    tableTier: input.activeTableTier,
    setupMode: input.activeSetupMode,
    tableTdf: computeTableTdf(input.tableSpec),
    maxCueSpeed: input.maxCueSpeed,
    handicapPlan: input.activeHandicapPlan,
    activeExam: input.activeExam,
    activeGhost: input.activeGhost,
    activeDaily: input.activeDaily,
    activeTour: input.activeTour,
    roomCode: input.roomCode,
    role: input.role,
    seat: input.seat,
    bestOf: input.bestOf,
    players: input.players,
    spectators: input.spectators,
    game: input.game,
    phase: input.phase,
    cameraMode: input.cameraRig.mode,
    sightFocus: input.cameraRig.sightFocus,
    aimEl: input.aim.el,
    aimOa: input.aim.oa,
    aimOb: input.aim.ob,
    aimMiscue: Math.hypot(input.aim.oa, input.aim.ob) > chalkWarnOffset(input.myChalkLevel, input.ballM),
    nominated: input.aim.nominated,
    power: input.aim.power,
    drawing: input.phase.kind === 'aim' && input.phase.drawing,
    canReplay: input.hasLastShot && input.phase.kind !== 'stroke',
    canUndo: input.mode === 'practice' && (input.game?.shotNo ?? 0) > 0 && input.phase.kind !== 'stroke',
    paused: input.paused,
    settings: input.settings,
    bridgePosture: input.currentBridgePosture,
    usingRest: input.currentUsingRest,
    restPreference: input.restPreference,
    connection: input.connection,
    rttMs: input.rttMs,
    savedRoomCode: input.savedRoomCode,
    initialJoinCode: '',
    viewport: input.viewport,
    fineAim: input.fineAim,
    shiftPullActive: input.shiftPull.active,
    shiftPullCancelZone: input.shiftPull.inCancelZone,
    shiftPullCharged: input.shiftPull.hasChargedEver,
    authState,
    user,
    unlocks: input.account.getUnlocks(),
    recentUsers: input.account.getRecentUsers(),
    accountOnline: input.account.isOnlineMode(),
    lastMatchSummary: input.lastMatchSummary,
    cuePreviews: input.hud.isArmoryOpen() ? input.stage.ensureCuePreviews() : input.stage.getCuePreviews(),
    emoteCooldownUntil: input.localEmoteCooldownUntil,
    flukePrompt: input.paused || input.hud.isHubOpen() ? null : input.flukeApology.getView(input.seat),
    disruption: input.disruption.getHudState({
      mode: input.mode,
      setupMode: input.activeSetupMode,
      screen: input.screen,
      role: input.role,
      seat: input.seat,
      game: input.game,
      phaseKind: input.phase.kind,
      equippedCigaretteId: input.settings.cigaretteId,
      nowMs: Date.now(),
      smokeAiming: input.smokeAimActive,
    }),
  };
}
