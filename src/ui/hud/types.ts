import type { EmoteId } from '../../../shared/avatar.ts';
import type { CigaretteBrandId } from '../../../shared/cigarettes.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueTipId,
  RestStyleId,
  SetupMode,
  TableTierId,
} from '../../../shared/equipment.ts';
import type { ExamId, GhostId, TourEventId } from '../../../shared/modes.ts';
import type {
  CueStyleId,
  HandGestureId,
  HandicapPlan,
  LeaderboardResponse,
  LeaderboardScope,
  LeaderboardVariant,
  UnlockSnapshot,
  UserProfile,
} from '../../../shared/progression.ts';
import type { PlayerInfo, RoomRole, SpectatorInfo } from '../../../shared/protocol.ts';
import type { GameState } from '../../../shared/rules.ts';
import type { ShotClockSec } from '../../../shared/shotClock.ts';
import type { GameVariant } from '../../../shared/variants.ts';
import type { AuthState } from '../../game/account.ts';
import type { BridgeAccessoryId, BridgePosture, RestPreference } from '../../../shared/bridge.ts';
import type { CameraMode } from '../../game/camera.ts';
import type { HudDisruptionState } from '../../game/disruptionController.ts';
import type { FlukePromptView } from '../../game/flukeApology.ts';
import type {
  ActiveDailyState,
  ActiveExamState,
  ActiveGhostState,
  ActiveTourState,
  AiDifficulty,
  GameMode,
  MatchEndSummary,
  PlayPhase,
  PracticeDrill,
  ScreenState,
  Settings,
  TableStance,
} from '../../game/types.ts';
import type { ViewportProfile } from '../viewport.ts';

export interface HudActions {
  onSelectVariant(variant: GameVariant, playerCount: number): void;
  onLogin(username: string): Promise<{ ok: true } | { ok: false; error: string }>;
  onRerollUsername(exclude?: string | readonly string[]): string;
  onRenameUsername(newUsername: string): Promise<{ ok: true; username: string } | { ok: false; error: string }>;
  onLogout(): void;
  onSelectCueStyle(id: CueStyleId): void;
  onSelectBreakCue(id: BreakCueId): void;
  onSelectCueTip(id: CueTipId): void;
  onSelectChalkBrand(id: ChalkBrandId): void;
  onSelectRestStyle(id: RestStyleId): void;
  onSelectClothStyle(id: ClothStyleId): void;
  onSelectHandGesture(id: HandGestureId): void;
  onSelectBridgeAccessory(id: BridgeAccessoryId): void;
  onSelectCigarette(id: CigaretteBrandId): void;
  onCycleCueStyle(): void;
  onOpenArmory?: () => void;
  onBuyShopItem(itemKey: string): Promise<void>;
  onClaimStipend(): Promise<void>;
  onRefillChalk(): Promise<void>;
  onReshapeTip(): Promise<void>;
  onStartExam(examId: ExamId): void;
  onStartGhost(ghostId: GhostId, raceTo: number, tableTier: TableTierId, setupMode: SetupMode): void;
  onStartDaily(): void;
  onStartTour(eventId: TourEventId, setupMode: SetupMode): void;
  onAdvanceTourRound(): void;
  onRetryChallenge(): void;
  onFetchLeaderboard(scope: LeaderboardScope, variant: LeaderboardVariant): Promise<LeaderboardResponse>;
  onStartAi(
    bestOf: number,
    difficulty: AiDifficulty,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
    shotClockSec?: ShotClockSec,
  ): void;
  onStartPractice(
    drill: PracticeDrill,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
  ): void;
  onCreateOnline(
    bestOf: number,
    variant: GameVariant,
    playerCount: number,
    tableTier: TableTierId,
    setupMode: SetupMode,
    handicap: boolean,
    shotClockSec?: ShotClockSec,
  ): void;
  onJoinOnline(code: string): void;
  onSpectateOnline(code: string): void;
  onRejoinOnline(): void;
  onLeaveToMenu(): void;
  onSetStance(stance: TableStance): void;
  onWalkMove(forward: number, right: number): void;
  onTriggerEmote(emote: EmoteId): void;
  onTriggerSmoke(): void;
  onCancelSmokeAim(): void;
  onTriggerChalkDust(): void;
  onAutoPlace(): void;
  onConfirmPlace(): void;
  onNominate(ball: number): void;
  onSetSpin(oa: number, ob: number): void;
  onAdjustElevation(deltaRad: number): void;
  onResetSpin(): void;
  onNudgeAim(deltaRad: number): void;
  onPowerPull(frac: number): void;
  onPowerRelease(frac: number): void;
  onPowerCancel(): void;
  onReplayLast(): void;
  onUndoPractice(): void;
  onRerackPractice(drill: PracticeDrill): void;
  onDecide(choice: 'play' | 'putBack' | 'replace'): void;
  onConcede(): void;
  onNextFrame(): void;
  onUpdateSettings(patch: Partial<Settings>): void;
  onCycleRestPreference(): void;
  onCycleBridgeAccessory(): void;
  onToggleSightFocus(): void;
  onToggleFineAim(): void;
  onFeather(): void;
  onPlayCard(cardId: string): void;
  onTogglePause(): void;
}

export interface HudState {
  screen: ScreenState;
  mode: GameMode;
  variant: GameVariant;
  playerCount: number;
  tableTier: TableTierId;
  setupMode: SetupMode;
  tableTdf: number;
  maxCueSpeed: number;
  handicapPlan: HandicapPlan | null;
  activeExam: ActiveExamState | null;
  activeGhost: ActiveGhostState | null;
  activeDaily: ActiveDailyState | null;
  activeTour: ActiveTourState | null;
  roomCode: string;
  role: RoomRole;
  seat: number | null;
  bestOf: number;
  players: PlayerInfo[];
  spectators: SpectatorInfo[];
  game: GameState | null;
  phase: PlayPhase;
  cameraMode: CameraMode;
  sightFocus: boolean;
  fineAim: boolean;
  viewport: ViewportProfile;
  aimEl: number;
  aimOa: number;
  aimOb: number;
  aimMiscue: boolean;
  nominated: number;
  power: number;
  drawing: boolean;
  shiftPullActive: boolean;
  shiftPullCancelZone: boolean;
  shiftPullCharged: boolean;
  canReplay: boolean;
  canUndo: boolean;
  paused: boolean;
  settings: Settings;
  bridgePosture: BridgePosture;
  usingRest: boolean;
  restPreference: RestPreference;
  connection: 'connected' | 'connecting' | 'offline';
  rttMs: number;
  savedRoomCode: string | null;
  initialJoinCode: string;
  authState: AuthState;
  user: UserProfile | null;
  unlocks: UnlockSnapshot;
  recentUsers: readonly string[];
  accountOnline: boolean;
  lastMatchSummary: MatchEndSummary | null;
  cuePreviews: Readonly<Partial<Record<CueStyleId, string>>>;
  emoteCooldownUntil: number;
  flukePrompt: FlukePromptView | null;
  disruption: HudDisruptionState;
}
