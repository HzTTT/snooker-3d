import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CuePhysicsProfile,
  CueTipId,
  RestStyleId,
  SetupMode,
  TableTierId,
} from '../../shared/equipment.ts';
import type { ShotCmd, ShotResult } from '../../shared/match.ts';
import type {
  DailyChallengeSpec,
  ExamDrillStep,
  ExamGrade,
  ExamId,
  GhostMatchState,
  TourRunState,
} from '../../shared/modes.ts';
import type { CueStyleId, HandGestureId, NewlyUnlocked } from '../../shared/progression.ts';
import type { GameState } from '../../shared/rules.ts';
import type { ShotTag } from '../../shared/telemetry.ts';
import type { QualityName } from '../../shared/renderTypes.ts';
import type { BridgeAccessoryId } from '../../shared/bridge.ts';

export type GameMode = 'practice' | 'ai' | 'online' | 'exam' | 'ghost' | 'daily' | 'tour';
export const CHALLENGE_MODE_TAGS = ['exam', 'ghost', 'daily'] as const;
export type ChallengeModeTag = (typeof CHALLENGE_MODE_TAGS)[number];

export function isChallengeModeTag(v: unknown): v is ChallengeModeTag {
  return typeof v === 'string' && (CHALLENGE_MODE_TAGS as readonly string[]).includes(v);
}

export interface ModeCapabilities {
  readonly isSolo: boolean;
  readonly isChallenge: boolean;
  readonly allowsDisruption: boolean;
  readonly recordsCareerShotTelemetry: boolean;
  readonly infiniteChalkStock: boolean;
  readonly usesChasePayoutStrip: boolean;
  readonly usesRefereeQueue: boolean;
  readonly allowsPutBack: boolean;
  readonly usesShotClock: boolean;
  readonly usesFlukeEtiquette: boolean;
}

export const MODE_CAPABILITIES: Readonly<Record<GameMode, ModeCapabilities>> = {
  practice: {
    isSolo: true,
    isChallenge: false,
    allowsDisruption: true,
    recordsCareerShotTelemetry: true,
    infiniteChalkStock: false,
    usesChasePayoutStrip: true,
    usesRefereeQueue: true,
    allowsPutBack: false,
    usesShotClock: false,
    usesFlukeEtiquette: false,
  },
  ai: {
    isSolo: false,
    isChallenge: false,
    allowsDisruption: true,
    recordsCareerShotTelemetry: true,
    infiniteChalkStock: false,
    usesChasePayoutStrip: true,
    usesRefereeQueue: true,
    allowsPutBack: true,
    usesShotClock: true,
    usesFlukeEtiquette: true,
  },
  online: {
    isSolo: false,
    isChallenge: false,
    allowsDisruption: true,
    recordsCareerShotTelemetry: false,
    infiniteChalkStock: false,
    usesChasePayoutStrip: true,
    usesRefereeQueue: true,
    allowsPutBack: true,
    usesShotClock: true,
    usesFlukeEtiquette: true,
  },
  tour: {
    isSolo: false,
    isChallenge: false,
    allowsDisruption: true,
    recordsCareerShotTelemetry: true,
    infiniteChalkStock: false,
    usesChasePayoutStrip: true,
    usesRefereeQueue: true,
    allowsPutBack: true,
    usesShotClock: true,
    usesFlukeEtiquette: true,
  },
  exam: {
    isSolo: true,
    isChallenge: true,
    allowsDisruption: false,
    recordsCareerShotTelemetry: false,
    infiniteChalkStock: true,
    usesChasePayoutStrip: false,
    usesRefereeQueue: false,
    allowsPutBack: false,
    usesShotClock: false,
    usesFlukeEtiquette: false,
  },
  ghost: {
    isSolo: true,
    isChallenge: true,
    allowsDisruption: false,
    recordsCareerShotTelemetry: false,
    infiniteChalkStock: true,
    usesChasePayoutStrip: false,
    usesRefereeQueue: false,
    allowsPutBack: false,
    usesShotClock: false,
    usesFlukeEtiquette: false,
  },
  daily: {
    isSolo: true,
    isChallenge: true,
    allowsDisruption: false,
    recordsCareerShotTelemetry: false,
    infiniteChalkStock: true,
    usesChasePayoutStrip: false,
    usesRefereeQueue: false,
    allowsPutBack: false,
    usesShotClock: false,
    usesFlukeEtiquette: false,
  },
};

export type AiDifficulty = 'club' | 'county' | 'pro';
export const AI_DISRUPTION_LEVELS = ['off', 'low', 'normal', 'high'] as const;
export type AiDisruptionLevel = (typeof AI_DISRUPTION_LEVELS)[number];

export function isAiDisruptionLevel(v: unknown): v is AiDisruptionLevel {
  return typeof v === 'string' && (AI_DISRUPTION_LEVELS as readonly string[]).includes(v);
}

export type Stance = 'walk' | 'down' | 'overhead';
export type WaitStance = 'walk' | 'broadcast' | 'overhead';
export type SpectatorStance = 'walk' | 'broadcast' | 'overhead';
export type TableStance = Stance | 'broadcast';
export type ScreenState = 'menu' | 'lobby' | 'table';
export type PracticeDrill = 'standard' | 'lineup' | 'colours' | 'endgame';

export interface Settings {
  quality: QualityName;
  qualityManual?: boolean;
  bridgeAccessory: BridgeAccessoryId;
  cueStyle: CueStyleId;
  breakCue: BreakCueId;
  tipId: CueTipId;
  chalkId: ChalkBrandId;
  restStyle: RestStyleId;
  clothStyle: ClothStyleId;
  tableTier: TableTierId;
  setupMode: SetupMode;
  handGesture: HandGestureId;
  cigaretteId: CigaretteBrandId;
  volume: number;
  ambience: boolean;
  autoChalk: boolean;
  muteOpponentEmotes: boolean;
  aiDisruptionLevel: AiDisruptionLevel;
  sensitivity: number;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'medium',
  bridgeAccessory: 'none',
  cueStyle: 'classic',
  breakCue: 'house_break',
  tipId: 'medium_standard',
  chalkId: 'club_blue',
  restStyle: 'brass_cross',
  clothStyle: 'variant_default',
  tableTier: 'club',
  setupMode: 'fixed',
  handGesture: 'classic-open',
  cigaretteId: 'hongtashan',
  volume: 0.8,
  ambience: true,
  autoChalk: false,
  muteOpponentEmotes: false,
  aiDisruptionLevel: 'normal',
  sensitivity: 1,
};

export interface ActiveExamState {
  examId: ExamId;
  stepIndex: number;
  totalSteps: number;
  score: number;
  step: ExamDrillStep;
  lastFeedback: string;
  finished: boolean;
  grade: ExamGrade;
}

export interface ActiveGhostState {
  ghost: GhostMatchState;
  lastFeedback: string;
}

export interface ActiveDailyState {
  spec: DailyChallengeSpec;
  shotsTaken: number;
  hadFoul: boolean;
  finished: boolean;
  cleared: boolean;
  grade: ExamGrade;
}

export interface ActiveTourState {
  run: TourRunState;
}

export interface MatchTelemetrySummary {
  pots: number;
  shots: number;
  tpa: number;
  tpaMade: number;
  tpaErrors: number;
  longPotMade: number;
  longPotAttempts: number;
  safetySuccesses: number;
  safetyAttempts: number;
  highlights: ShotTag[];
  chipsDelta: number;
}

export interface MatchEndSummary {
  ratingDelta: number;
  newRating: number | null;
  newlyUnlocked: NewlyUnlocked;
  telemetry?: MatchTelemetrySummary;
}

export interface AimState {
  yaw: number;
  el: number;
  minEl: number;
  oa: number;
  ob: number;
  power: number;
  nominated: number;
}

export type PlayPhase =
  | { kind: 'place'; x: number; z: number; valid: boolean }
  | { kind: 'aim'; stance: Stance; drawing: boolean; pull: number }
  | { kind: 'stroke'; seat: number; cmd: ShotCmd; result: ShotResult; replay: boolean }
  | { kind: 'wait'; stance: WaitStance; aiThinking: boolean }
  | { kind: 'spectate'; stance: SpectatorStance }
  | { kind: 'decide'; canPutBack: boolean; missed: boolean }
  | { kind: 'frameOver'; winner: number; matchWinner: number };

export interface ShotRecord {
  preState: GameState;
  seat: number;
  cmd: ShotCmd;
  result: ShotResult;
  physics?: CuePhysicsProfile;
}

export interface Callout {
  title: string;
  subtitle: string;
  tone: 'gold' | 'foul' | 'break' | 'win';
}
