import { chalkMiscueOffset } from '../../../shared/chalk.ts';
import type { SetupMode, TableTierId } from '../../../shared/equipment.ts';
import { computeTableTdf } from '../../../shared/equipment.ts';
import type { ShotCmd } from '../../../shared/match.ts';
import type { RoomRole, SpectatorInfo } from '../../../shared/protocol.ts';
import { cloneGameState } from '../../../shared/rules.ts';
import type { GameState } from '../../../shared/rules.ts';
import type { ShotClockSec } from '../../../shared/shotClock.ts';
import type { ShotTag } from '../../../shared/telemetry.ts';
import type { GameVariant, TableSpec } from '../../../shared/variants.ts';
import type { Engine } from '../../render/engine.ts';
import type { Stage } from '../../render/stage.ts';
import type { ViewportProfile } from '../../ui/viewport.ts';
import type { AccountManager } from '../account.ts';
import type { ResolvedSeatMotion } from '../avatarMotion.ts';
import type { BridgePosture, RestPreference } from '../bridge.ts';
import type { CameraRig } from '../camera.ts';
import type { ChalkMotion } from '../chalkMotion.ts';
import type { DisruptionController } from '../disruptionController.ts';
import type { FlukeApologyController } from '../flukeApology.ts';
import type { InputContextKind } from '../inputContexts.ts';
import type { RefereeController, RefereeMotionState } from '../refereeController.ts';
import type { FeatherMotion, ShiftPullStroke, StrokeStage } from '../stroke.ts';
import type { GameMode, PlayPhase, ScreenState, Settings } from '../types.ts';

export const MAX_DESYNC_REPORTS = 16;
export const DESYNC_DIAGNOSTICS_ENDPOINT = '/api/diagnostics/desync';

export interface DesyncPreStateSummary {
  readonly phase: GameState['phase'];
  readonly turn: number;
  readonly scores: number[];
  readonly onCount: number;
}

export interface DesyncWirePayload {
  readonly variant: GameVariant;
  readonly mode: GameMode;
  readonly roomCode?: string;
  readonly seat: number | null;
  readonly shotNo: number;
  readonly expectedHash: number;
  readonly actualHash: number;
  readonly seed?: number;
  readonly cmd: ShotCmd;
  readonly preStateSummary: DesyncPreStateSummary;
  readonly clientTs: number;
}

export interface DesyncReport extends DesyncWirePayload {
  readonly preState: GameState;
}

export interface DesyncRecordInput {
  readonly variant: GameVariant;
  readonly mode: GameMode;
  readonly roomCode?: string;
  readonly seat: number | null;
  readonly shotNo: number;
  readonly expectedHash: number;
  readonly actualHash: number;
  readonly seed?: number;
  readonly cmd: ShotCmd;
  readonly preState: GameState;
  readonly clientTs?: number;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<unknown> | unknown;

export interface DesyncDiagnosticsOptions {
  readonly maxReports?: number;
  readonly endpoint?: string;
  readonly fetchFn?: FetchLike | null;
  readonly warn?: (message: string, payload: DesyncWirePayload) => void;
  readonly now?: () => number;
}

export function summarizePreState(preState: GameState): DesyncPreStateSummary {
  let onCount = 0;
  for (let i = 0; i < preState.on.length; i++) {
    if (preState.on[i]) onCount += 1;
  }
  return {
    phase: preState.phase,
    turn: preState.turn,
    scores: preState.scores.slice(),
    onCount,
  };
}

function cloneShotCmd(cmd: ShotCmd): ShotCmd {
  return {
    shot: { ...cmd.shot },
    nominated: cmd.nominated,
    cue: cmd.cue ? [cmd.cue[0], cmd.cue[1]] : null,
  };
}

export class DesyncDiagnosticsTracker {
  readonly maxReports: number;
  private readonly endpoint: string;
  private readonly fetchOverride: FetchLike | null | undefined;
  private readonly warnFn: (message: string, payload: DesyncWirePayload) => void;
  private readonly nowFn: () => number;
  private readonly ring: DesyncReport[] = [];
  private totalCount = 0;

  constructor(options: DesyncDiagnosticsOptions = {}) {
    const rawCap = options.maxReports ?? MAX_DESYNC_REPORTS;
    this.maxReports = Number.isInteger(rawCap) && rawCap >= 1 ? rawCap : MAX_DESYNC_REPORTS;
    this.endpoint = options.endpoint ?? DESYNC_DIAGNOSTICS_ENDPOINT;
    this.fetchOverride = options.fetchFn;
    this.warnFn =
      options.warn ??
      ((message, payload) => {
        if (typeof console !== 'undefined' && typeof console.warn === 'function') {
          console.warn(message, payload);
        }
      });
    this.nowFn = options.now ?? (() => Date.now());
  }

  get count(): number {
    return this.totalCount;
  }

  record(input: DesyncRecordInput): DesyncReport {
    this.totalCount += 1;
    const rawRoom = typeof input.roomCode === 'string' ? input.roomCode.trim().slice(0, 16) : '';
    const shotNo = Number.isFinite(input.shotNo) ? Math.max(0, Math.trunc(input.shotNo)) : 0;
    const clientTs =
      typeof input.clientTs === 'number' && Number.isFinite(input.clientTs)
        ? input.clientTs
        : this.nowFn();
    const wirePayload: DesyncWirePayload = {
      variant: input.variant,
      mode: input.mode,
      ...(rawRoom ? { roomCode: rawRoom } : {}),
      seat: input.seat,
      shotNo,
      expectedHash: input.expectedHash,
      actualHash: input.actualHash,
      ...(typeof input.seed === 'number' && Number.isFinite(input.seed) ? { seed: input.seed } : {}),
      cmd: cloneShotCmd(input.cmd),
      preStateSummary: summarizePreState(input.preState),
      clientTs,
    };

    const report: DesyncReport = {
      ...wirePayload,
      preState: cloneGameState(input.preState),
    };

    if (this.ring.length >= this.maxReports) {
      this.ring.shift();
    }
    this.ring.push(report);

    try {
      this.warnFn('[snooker][desync] client/authoritative hash mismatch', wirePayload);
    } catch {
      // Diagnostic warning must never break simulation playback.
    }

    this.postBestEffort(wirePayload);
    return report;
  }

  last(): DesyncReport | null {
    return this.ring.length > 0 ? this.ring[this.ring.length - 1] : null;
  }

  lastWireSummary(): DesyncWirePayload | null {
    const latest = this.last();
    if (!latest) return null;
    const { preState: _omitted, ...wire } = latest;
    return wire;
  }

  reports(): readonly DesyncReport[] {
    return this.ring.slice();
  }

  reset(): void {
    this.ring.length = 0;
    this.totalCount = 0;
  }

  private postBestEffort(payload: DesyncWirePayload): void {
    const fetchFn =
      this.fetchOverride !== undefined
        ? this.fetchOverride
        : typeof globalThis.fetch === 'function'
          ? (globalThis.fetch as FetchLike)
          : null;
    if (typeof fetchFn !== 'function') return;
    try {
      const maybePromise = fetchFn(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (maybePromise && typeof (maybePromise as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(maybePromise).catch(() => {});
      }
    } catch {
      // Best-effort diagnostics must remain silent on offline/unit-test environments.
    }
  }
}

export interface AppDiagnosticsInput {
  readonly account: AccountManager;
  readonly frames: number;
  readonly screen: ScreenState;
  readonly mode: GameMode;
  readonly variant: GameVariant;
  readonly playerCount: number;
  readonly activeTableTier: TableTierId;
  readonly activeSetupMode: SetupMode;
  readonly settings: Settings;
  readonly tableSpec: TableSpec;
  readonly roomCode: string;
  readonly role: RoomRole;
  readonly seat: number | null;
  readonly spectators: readonly SpectatorInfo[];
  readonly cameraRig: CameraRig;
  readonly phase: PlayPhase;
  readonly game: GameState | null;
  readonly desyncTracker: DesyncDiagnosticsTracker;
  readonly stage: Stage;
  readonly worldHash: number;
  readonly engine: Engine;
  readonly activeModeDetail: Record<string, unknown> | null;
  readonly lastShotTags: readonly ShotTag[];
  readonly currentBridgePosture: BridgePosture;
  readonly currentUsingRest: boolean;
  readonly restPreference: RestPreference;
  readonly strokeStage: StrokeStage;
  readonly lastResolvedAvatars: readonly ResolvedSeatMotion[];
  readonly lastAvatarFades: readonly number[];
  readonly referee: RefereeController;
  readonly vrmaLoaded: boolean;
  readonly lastRefereeFade: number;
  readonly lastRefereeMotion: RefereeMotionState | null;
  readonly lastRefereeOverrideCount: number;
  readonly feather: FeatherMotion;
  readonly myChalkLevel: number;
  readonly myChalkStock: number;
  readonly myTipHealth: number;
  readonly disruption: DisruptionController;
  readonly smokeAimActive: boolean;
  readonly chalkMotion: ChalkMotion;
  readonly ballM: number;
  readonly inputContext: InputContextKind;
  readonly viewport: ViewportProfile;
  readonly fineAim: boolean;
  readonly shiftPull: ShiftPullStroke;
  readonly flukeApology: FlukeApologyController;
  readonly activeShotClockSec: ShotClockSec;
  readonly shotClockRemainingSec: number | null;
}

export function buildAppDiagnostics(input: AppDiagnosticsInput): Record<string, unknown> {
  const authState = input.account.getAuthState();
  const user = input.account.getUser();
  const unlocks = input.account.getUnlocks();

  return {
    frames: input.frames,
    screen: input.screen,
    mode: input.mode,
    variant: input.variant,
    playerCount: input.playerCount,
    tableTier: input.activeTableTier,
    setupMode: input.activeSetupMode,
    clothStyle: input.settings.clothStyle,
    chalkId: input.settings.chalkId,
    restStyle: input.settings.restStyle,
    tdf: Number(computeTableTdf(input.tableSpec).toFixed(3)),
    roomCode: input.roomCode,
    role: input.role,
    seat: input.seat,
    spectatorCount: input.spectators.length,
    cameraMode: input.cameraRig.mode,
    phase: input.phase.kind,
    scores: input.game?.scores ?? null,
    framesWon: input.game?.frames ?? null,
    turn: input.game?.turn ?? null,
    shotNo: input.game?.shotNo ?? null,
    inHand: input.game?.inHand ?? null,
    inHandZone: input.game?.inHandZone ?? null,
    suits: input.game?.suits ?? null,
    breakPts: input.game?.breakPts ?? 0,
    hashMismatches: input.desyncTracker.count,
    desyncCount: input.desyncTracker.count,
    lastDesync: input.desyncTracker.lastWireSummary(),
    canopyVisible: input.stage.room.canopy.visible,
    worldHash: input.worldHash,
    quality: input.settings.quality,
    materialTier: input.engine.quality.materialTier,
    authStatus: authState.status,
    user: user?.username ?? null,
    rating: user?.stats.rating ?? null,
    chips: user?.economy.chips ?? 0,
    orderOfMerit: user?.economy.orderOfMerit ?? 0,
    trophyCount: user?.economy.trophies.length ?? 0,
    activeModeDetail: input.activeModeDetail,
    lastShotTags: input.lastShotTags,
    cueStyle: input.settings.cueStyle,
    breakCue: input.settings.breakCue,
    tipId: input.settings.tipId,
    handGesture: input.settings.handGesture,
    bridgeAccessory: input.settings.bridgeAccessory,
    unlockedCues: unlocks.cues.filter((c) => c.unlocked).map((c) => c.id),
    unlockedGestures: unlocks.gestures.filter((g) => g.unlocked).map((g) => g.id),
    unlockedAccessories: unlocks.accessories.filter((a) => a.unlocked).map((a) => a.id),
    unlockedAchievements: unlocks.achievements.filter((a) => a.unlocked).map((a) => a.id),
    bridgePosture: input.currentBridgePosture,
    usingRest: input.currentUsingRest,
    restPreference: input.restPreference,
    bridgeVisible: input.stage.bridgeHand.isVisible(),
    strokeStage: input.strokeStage,
    sightFocus: input.cameraRig.sightFocus,
    cameraFov: input.cameraRig.getFov(),
    visibleAvatars: input.stage.avatars.getVisibleCount(),
    avatarActivities: Object.fromEntries(input.lastResolvedAvatars.map((r) => [r.seat, r.activity])),
    avatarFades: input.lastAvatarFades.slice(),
    refereeVisible: input.stage.referee.isVisible(),
    refereePhase: input.referee.getPhase(),
    refereeQueueLen: input.referee.getQueueLength(),
    refereeTaskKind: input.referee.getActiveTaskKind(),
    refereeAssetReady: input.stage.referee.isAssetLoaded(),
    vrmaLoaded: input.vrmaLoaded,
    refereeFade: Number(input.lastRefereeFade.toFixed(3)),
    refereePos: input.lastRefereeMotion
      ? [Number(input.lastRefereeMotion.x.toFixed(3)), Number(input.lastRefereeMotion.z.toFixed(3))]
      : null,
    refereeOverrideCount: input.lastRefereeOverrideCount,
    activeEmotes: input.lastResolvedAvatars
      .filter((r) => r.activeEmote !== null && (r.seat === input.seat || !input.settings.muteOpponentEmotes))
      .map((r) => ({ seat: r.seat, emote: r.activeEmote!.emote })),
    activeActions: input.lastResolvedAvatars
      .filter((r) => r.activeAction !== null && (r.seat === input.seat || !input.settings.muteOpponentEmotes))
      .map((r) => ({
        seat: r.seat,
        kind: r.activeAction!.kind,
        elapsed: Number(r.activeAction!.elapsed.toFixed(3)),
        playerDirected: r.activeAction!.playerDirected,
      })),
    smokeViewmodelVisible: input.stage.smokeViewmodel.group.visible,
    smokeParticleCount: input.stage.disruption.getActiveParticleCount(),
    muteOpponentEmotes: input.settings.muteOpponentEmotes,
    aiDisruptionLevel: input.settings.aiDisruptionLevel,
    featherActive: input.feather.active,
    chalk: input.myChalkLevel,
    chalkStock: input.myChalkStock,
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
    chalkActive: input.chalkMotion.active,
    chalkStage: input.chalkMotion.stage,
    chalkSafeOffset: Number(chalkMiscueOffset(input.myChalkLevel, input.ballM).toFixed(4)),
    tipHealth: Number(input.myTipHealth.toFixed(3)),
    inputContext: input.inputContext,
    viewmodelActive: input.stage.isViewmodelActive(),
    cueViewmodelActive: input.stage.isCueViewmodelActive(),
    downBlend: Number(input.cameraRig.getDownBlend().toFixed(3)),
    walkPos: [
      Number(input.cameraRig.walkPos.x.toFixed(3)),
      Number(input.cameraRig.walkPos.y.toFixed(3)),
      Number(input.cameraRig.walkPos.z.toFixed(3)),
    ],
    autoChalk: input.settings.autoChalk,
    viewport: input.viewport.tier,
    touchCapable: input.viewport.touchCapable,
    fineAim: input.fineAim,
    shiftPullActive: input.shiftPull.active,
    flukePending: input.flukeApology.getPending(),
    sportsmanship: input.account.getUser()?.sportsmanship ?? null,
    shotClockSec: input.activeShotClockSec,
    shotClockRemainingSec: input.shotClockRemainingSec,
    activeSmokeParticles: input.stage.disruption.getActiveParticleCount(),
    aspect: Number(input.stage.camera.aspect.toFixed(3)),
    fov: Number(input.cameraRig.getFov().toFixed(1)),
    drawCalls: input.engine.drawCalls,
    triangles: input.engine.triangles,
  };
}
