// Thin public API barrel for the modularized progression system (`shared/progression/*`).

export { MEME_USERNAMES } from './memeNames.ts';

export {
  isCueStyleId,
  isHandAccessoryId,
  isHandGestureId,
} from './progression/ids.ts';
export type {
  CueStyleId,
  CueVisualPattern,
  HandAccessoryId,
  HandGestureId,
  HandicapPlan,
} from './progression/ids.ts';

export {
  ACHIEVEMENT_TIER_RANK,
  AI_TIER_RATING,
  CHALK_REFILL_COST,
  DEFAULT_LOADOUT,
  FREE_CLUB_STIPEND_FLOOR,
  INITIAL_CHIPS,
  INITIAL_RATING,
  INITIAL_RD,
  MAX_RECENT_RECORD_IDS,
  MIN_RATING,
  MIN_RD,
  PROFILE_SCHEMA_VERSION,
  ROBUSTNESS_ESTABLISHED,
  SHOP_PRICES,
  TIP_RESHAPE_COST,
} from './progression/types.ts';
export type {
  AchievementCategory,
  AchievementId,
  AuthorizedSeatLoadout,
  ClientProgressEvent,
  CueVisualSpec,
  LeaderboardEntry,
  LeaderboardResponse,
  LeaderboardScope,
  LeaderboardVariant,
  NewlyUnlocked,
  ProgressApplyResult,
  ProgressEvent,
  SeatLoadoutRequest,
  ServerProgressEvent,
  UnlockItemStatus,
  UnlockSnapshot,
  UserKey,
  UserLoadout,
  UserProfile,
  UserProfileView,
} from './progression/types.ts';

export {
  ACHIEVEMENTS,
  CUE_STYLES,
  HAND_ACCESSORIES,
  HAND_GESTURES,
  getAchievement,
  getCueStyle,
  getHandAccessory,
  getHandGesture,
  isAchievementId,
  isOfficialShotMode,
} from './progression/catalog.ts';

export {
  computeEloDelta,
  computeHandicap,
  computeRatingUpdate,
  createDefaultProfile,
  generateRandomUsername,
  normalizeUsername,
  userKeyToFileSlug,
} from './progression/rating.ts';

export {
  applyLoadoutPatch,
  computeUnlockSnapshot,
  diffUnlockSnapshots,
  emptyNewlyUnlocked,
  isAccessoryUnlocked,
  isBreakCueUnlocked,
  isChalkUnlocked,
  isClothUnlocked,
  isCueTipUnlocked,
  isCueUnlocked,
  isGestureUnlocked,
  isRestUnlocked,
  sanitizeCigaretteForProfile,
  sanitizeCueBagForProfile,
  sanitizeLoadout,
  sanitizeSeatLoadoutForProfile,
} from './progression/unlocks.ts';

export {
  applyProgressEvent,
  tryApplyProgressEvent,
} from './progression/events.ts';

export { buildLeaderboard } from './progression/leaderboard.ts';

export {
  isOnlineProgressEvent,
  parseClientProgressEvent,
  parseClientProgressEventResult,
  parseLeaderboardScope,
  parseLeaderboardVariant,
  parseLoadoutPatch,
  parseLoginPayload,
  parseProgressEvent,
  parseRenamePayload,
  parseStoredProfile,
} from './progression/storage.ts';
