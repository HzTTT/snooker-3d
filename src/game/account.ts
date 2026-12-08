import { stripAsciiControlChars } from '../../shared/branded.ts';
import {
  FULL_CUE_MAINTENANCE,
  getBreakCue,
  getChalkBrand,
  getClothStyle,
  getCueTip,
  getRestStyle,
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
  normalizeMaintenanceState,
} from '../../shared/equipment.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueBagSpec,
  CueMaintenanceState,
  CueTipId,
  RestStyleId,
} from '../../shared/equipment.ts';
import { getTourEvent, getTrophyDef, isTrophyId } from '../../shared/modes.ts';
import type { TourEventId, TrophyId } from '../../shared/modes.ts';
import { getCigaretteBrand, isCigaretteBrandId } from '../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../shared/cigarettes.ts';
import {
  DEFAULT_LOADOUT,
  SHOP_PRICES,
  applyLoadoutPatch,
  buildLeaderboard,
  computeUnlockSnapshot,
  createDefaultProfile,
  diffUnlockSnapshots,
  emptyNewlyUnlocked,
  generateRandomUsername,
  getAchievement,
  getCueStyle,
  getHandAccessory,
  getHandGesture,
  isAchievementId,
  isCueStyleId,
  isHandAccessoryId,
  isHandGestureId,
  normalizeUsername,
  parseLeaderboardScope,
  parseLeaderboardVariant,
  parseStoredProfile,
  sanitizeLoadout,
  tryApplyProgressEvent,
} from '../../shared/progression.ts';
import type {
  AchievementId,
  CueStyleId,
  HandAccessoryId,
  HandGestureId,
  LeaderboardEntry,
  LeaderboardResponse,
  LeaderboardScope,
  LeaderboardVariant,
  NewlyUnlocked,
  ProgressApplyResult,
  ProgressEvent,
  UnlockItemStatus,
  UnlockSnapshot,
  UserKey,
  UserLoadout,
  UserProfile,
  UserProfileView,
} from '../../shared/progression.ts';
import { NAME_MAX } from '../../shared/protocol.ts';
import type { GameVariant } from '../../shared/variants.ts';

export const ACTIVE_USER_STORAGE_KEY = 'snooker_active_user_v1';
export const RECENT_USERS_STORAGE_KEY = 'snooker_recent_users_v1';
const LOCAL_PROFILES_STORAGE_KEY = 'snooker_local_profiles_v1';

const MAX_RECENT_USERS = 8;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface UnlockNotice {
  kind:
    | 'achievement'
    | 'cue'
    | 'breakCue'
    | 'tip'
    | 'chalk'
    | 'rest'
    | 'cloth'
    | 'gesture'
    | 'accessory'
    | 'cigarette'
    | 'trophy';
  title: string;
  subtitle: string;
}

export type AuthState =
  | { readonly status: 'restoring'; readonly username: string }
  | { readonly status: 'unauthenticated'; readonly suggestedUsername: string }
  | {
      readonly status: 'authenticated';
      readonly profile: UserProfile;
      readonly unlocks: UnlockSnapshot;
      readonly online: boolean;
    };

export type LoginResult = { ok: true; view: UserProfileView } | { ok: false; error: string };

export type UpdateLoadoutResult =
  | { ok: true; view: UserProfileView }
  | { ok: false; error: 'locked' | 'invalid' | 'unauthenticated'; message: string };

export type RenameUsernameResult =
  | { ok: true; view: UserProfileView; previousKey: UserKey; previousUsername: string }
  | { ok: false; error: 'invalid' | 'unchanged' | 'taken' | 'unauthenticated'; message: string };

export interface RefreshProfileResult {
  view: UserProfileView | null;
  newlyUnlocked: NewlyUnlocked;
  ratingDelta: number;
}

export interface AccountManagerOptions {
  fetchImpl?: FetchLike | null;
  storage?: StorageLike | null;
  now?: () => number;
  rng?: () => number;
  onChange?: () => void;
  onUnlocks?: (newly: NewlyUnlocked) => void;
}

const STARTER_UNLOCKS: UnlockSnapshot = computeUnlockSnapshot(createDefaultProfile(normalizeUsername('Starter')!, 0));

export function hasNewlyUnlocked(newly: NewlyUnlocked): boolean {
  return (
    newly.achievements.length > 0 ||
    newly.cues.length > 0 ||
    newly.breakCues.length > 0 ||
    newly.tips.length > 0 ||
    newly.chalks.length > 0 ||
    newly.rests.length > 0 ||
    newly.cloths.length > 0 ||
    newly.gestures.length > 0 ||
    newly.accessories.length > 0 ||
    (newly.cigarettes?.length ?? 0) > 0 ||
    newly.trophies.length > 0
  );
}

function mergeUnique<T extends string>(a: readonly T[], b: readonly T[]): T[] {
  const out = a.slice();
  for (const item of b) {
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

export function mergeNewlyUnlocked(a: NewlyUnlocked, b: NewlyUnlocked): NewlyUnlocked {
  const cigarettes = mergeUnique(a.cigarettes ?? [], b.cigarettes ?? []);
  return {
    achievements: mergeUnique(a.achievements, b.achievements),
    cues: mergeUnique(a.cues, b.cues),
    breakCues: mergeUnique(a.breakCues, b.breakCues),
    tips: mergeUnique(a.tips, b.tips),
    chalks: mergeUnique(a.chalks, b.chalks),
    rests: mergeUnique(a.rests, b.rests),
    cloths: mergeUnique(a.cloths, b.cloths),
    gestures: mergeUnique(a.gestures, b.gestures),
    accessories: mergeUnique(a.accessories, b.accessories),
    ...(cigarettes.length > 0 ? { cigarettes } : {}),
    trophies: mergeUnique(a.trophies, b.trophies),
    chipsDelta: a.chipsDelta + b.chipsDelta,
  };
}

export function formatUnlockNotices(newly: NewlyUnlocked): UnlockNotice[] {
  const notices: UnlockNotice[] = [];
  for (const id of newly.achievements) {
    const def = getAchievement(id);
    notices.push({ kind: 'achievement', title: def.title, subtitle: def.description });
  }
  for (const id of newly.trophies) {
    const def = getTrophyDef(id);
    notices.push({ kind: 'trophy', title: def.title, subtitle: def.subtitle });
  }
  for (const id of newly.cues) {
    const def = getCueStyle(id);
    notices.push({ kind: 'cue', title: def.label, subtitle: def.subtitle });
  }
  for (const id of newly.breakCues) {
    const def = getBreakCue(id);
    notices.push({ kind: 'breakCue', title: def.label, subtitle: def.subtitle });
  }
  for (const id of newly.tips) {
    const def = getCueTip(id);
    notices.push({ kind: 'tip', title: def.label, subtitle: def.subtitle });
  }
  for (const id of newly.chalks) {
    const def = getChalkBrand(id);
    notices.push({ kind: 'chalk', title: def.label, subtitle: def.subtitle });
  }
  for (const id of newly.rests) {
    const def = getRestStyle(id);
    notices.push({ kind: 'rest', title: def.label, subtitle: def.subtitle });
  }
  for (const id of newly.cloths) {
    const def = getClothStyle(id);
    notices.push({ kind: 'cloth', title: def.label, subtitle: def.subtitle });
  }
  for (const id of newly.gestures) {
    const def = getHandGesture(id);
    notices.push({ kind: 'gesture', title: def.label, subtitle: def.subtitle });
  }
  for (const id of newly.accessories) {
    const def = getHandAccessory(id);
    notices.push({ kind: 'accessory', title: def.label, subtitle: def.subtitle });
  }
  for (const id of newly.cigarettes ?? []) {
    const def = getCigaretteBrand(id);
    notices.push({ kind: 'cigarette', title: def.label, subtitle: def.subtitle });
  }
  return notices;
}

export function formatLockedHint(item: UnlockItemStatus<string>): string {
  return `未解锁 · ${item.description} (${item.current}/${item.target})`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseProfileViewResponse(raw: unknown): UserProfileView | null {
  if (!isRecord(raw)) return null;
  const profile = parseStoredProfile(raw.profile);
  if (!profile) return null;
  return {
    profile,
    unlocks: computeUnlockSnapshot(profile),
  };
}

function parseTypedIdArray<T extends string>(raw: unknown, guard: (v: unknown) => v is T): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const item of raw) {
    if (guard(item) && !out.includes(item)) out.push(item);
  }
  return out;
}

function parseProgressApplyResponse(raw: unknown): ProgressApplyResult | null {
  if (!isRecord(raw)) return null;
  const profile = parseStoredProfile(raw.profile);
  if (!profile) return null;
  const newlyRaw = isRecord(raw.newlyUnlocked) ? raw.newlyUnlocked : null;
  const newlyUnlocked: NewlyUnlocked = newlyRaw
    ? {
        achievements: parseTypedIdArray<AchievementId>(newlyRaw.achievements, isAchievementId),
        cues: parseTypedIdArray<CueStyleId>(newlyRaw.cues, isCueStyleId),
        breakCues: parseTypedIdArray<BreakCueId>(newlyRaw.breakCues, isBreakCueId),
        tips: parseTypedIdArray<CueTipId>(newlyRaw.tips, isCueTipId),
        chalks: parseTypedIdArray<ChalkBrandId>(newlyRaw.chalks, isChalkBrandId),
        rests: parseTypedIdArray<RestStyleId>(newlyRaw.rests, isRestStyleId),
        cloths: parseTypedIdArray<ClothStyleId>(newlyRaw.cloths, isClothStyleId),
        gestures: parseTypedIdArray<HandGestureId>(newlyRaw.gestures, isHandGestureId),
        accessories: parseTypedIdArray<HandAccessoryId>(newlyRaw.accessories, isHandAccessoryId),
        ...(Array.isArray(newlyRaw.cigarettes)
          ? { cigarettes: parseTypedIdArray<CigaretteBrandId>(newlyRaw.cigarettes, isCigaretteBrandId) }
          : {}),
        trophies: parseTypedIdArray<TrophyId>(newlyRaw.trophies, isTrophyId),
        chipsDelta:
          typeof newlyRaw.chipsDelta === 'number' && Number.isFinite(newlyRaw.chipsDelta) ? newlyRaw.chipsDelta : 0,
      }
    : emptyNewlyUnlocked();
  const ratingDelta = typeof raw.ratingDelta === 'number' && Number.isFinite(raw.ratingDelta) ? raw.ratingDelta : 0;
  const duplicate = raw.duplicate === true;
  return {
    profile,
    unlocks: computeUnlockSnapshot(profile),
    newlyUnlocked,
    ratingDelta,
    duplicate,
  };
}

function parseLeaderboardEntry(raw: unknown): LeaderboardEntry | null {
  if (!isRecord(raw)) return null;
  const normalized = normalizeUsername(raw.username);
  if (!normalized) return null;
  if (
    typeof raw.rank !== 'number' ||
    typeof raw.rating !== 'number' ||
    typeof raw.matchesPlayed !== 'number' ||
    typeof raw.wins !== 'number' ||
    typeof raw.losses !== 'number' ||
    typeof raw.winRate !== 'number' ||
    typeof raw.bestSnookerBreak !== 'number' ||
    typeof raw.bestPotStreak !== 'number' ||
    typeof raw.bestWinStreak !== 'number' ||
    typeof raw.totalPots !== 'number' ||
    typeof raw.achievementCount !== 'number' ||
    typeof raw.updatedAt !== 'number'
  ) {
    return null;
  }
  return {
    rank: raw.rank,
    key: normalized.key,
    username: normalized.username,
    rating: raw.rating,
    matchesPlayed: raw.matchesPlayed,
    wins: raw.wins,
    losses: raw.losses,
    winRate: raw.winRate,
    tpa: typeof raw.tpa === 'number' && Number.isFinite(raw.tpa) ? raw.tpa : 0,
    robustness:
      typeof raw.robustness === 'number' && Number.isFinite(raw.robustness) ? raw.robustness : raw.matchesPlayed,
    established: raw.established === true,
    orderOfMerit: typeof raw.orderOfMerit === 'number' && Number.isFinite(raw.orderOfMerit) ? raw.orderOfMerit : 0,
    trophyCount: typeof raw.trophyCount === 'number' && Number.isFinite(raw.trophyCount) ? raw.trophyCount : 0,
    bestSnookerBreak: raw.bestSnookerBreak,
    bestPotStreak: raw.bestPotStreak,
    bestWinStreak: raw.bestWinStreak,
    totalPots: raw.totalPots,
    achievementCount: raw.achievementCount,
    cueStyle: isCueStyleId(raw.cueStyle) ? raw.cueStyle : 'classic',
    handGesture: isHandGestureId(raw.handGesture) ? raw.handGesture : 'classic-open',
    bridgeAccessory: isHandAccessoryId(raw.bridgeAccessory) ? raw.bridgeAccessory : 'none',
    updatedAt: raw.updatedAt,
  };
}

function parseLeaderboardResponse(
  raw: unknown,
  fallbackScope: LeaderboardScope,
  fallbackVariant: LeaderboardVariant = 'all',
): LeaderboardResponse | null {
  if (!isRecord(raw) || !Array.isArray(raw.entries) || typeof raw.totalPlayers !== 'number') return null;
  const entries: LeaderboardEntry[] = [];
  for (const item of raw.entries) {
    const parsed = parseLeaderboardEntry(item);
    if (parsed) entries.push(parsed);
  }
  const viewer = raw.viewer === null || raw.viewer === undefined ? null : parseLeaderboardEntry(raw.viewer);
  return {
    scope: parseLeaderboardScope(raw.scope ?? fallbackScope),
    variant: parseLeaderboardVariant(raw.variant ?? fallbackVariant),
    totalPlayers: raw.totalPlayers,
    entries,
    viewer,
  };
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined') return globalThis.localStorage;
  } catch {
    return null;
  }
  return null;
}

function resolveDefaultFetch(): FetchLike | null {
  if (typeof globalThis.fetch === 'function') {
    return (input, init) => globalThis.fetch(input, init);
  }
  return null;
}

function describeUsernameError(rawUsername: string): string {
  const cleaned = stripAsciiControlChars(rawUsername).trim().replace(/\s+/g, ' ');
  const len = Array.from(cleaned).length;
  if (len === 0) return '请输入用户名';
  if (len > NAME_MAX) return `用户名不能超过 ${NAME_MAX} 个字符`;
  return '用户名格式无效';
}

export class AccountManager {
  private readonly fetchImpl: FetchLike | null;
  private readonly storage: StorageLike | null;
  private readonly now: () => number;
  private readonly rng?: () => number;
  private readonly onChangeCb?: () => void;
  private readonly onUnlocksCb?: (newly: NewlyUnlocked) => void;

  private authState: AuthState;
  private recentUsers: string[] = [];
  private sessionEpoch = 0;
  private economyTxSeq = 0;
  private lastProgressError: string | null = null;
  private progressChain: Promise<unknown> = Promise.resolve();

  constructor(options: AccountManagerOptions = {}) {
    this.fetchImpl = options.fetchImpl !== undefined ? options.fetchImpl : resolveDefaultFetch();
    this.storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
    this.now = options.now ?? Date.now;
    this.rng = options.rng;
    this.onChangeCb = options.onChange;
    this.onUnlocksCb = options.onUnlocks;
    this.recentUsers = this.readRecentUsers();

    const saved = this.safeGetItem(ACTIVE_USER_STORAGE_KEY);
    const savedNorm = saved ? normalizeUsername(saved) : null;
    if (savedNorm) {
      this.authState = { status: 'restoring', username: savedNorm.username };
    } else {
      if (saved !== null) {
        this.safeRemoveItem(ACTIVE_USER_STORAGE_KEY);
      }
      this.authState = {
        status: 'unauthenticated',
        suggestedUsername: generateRandomUsername({ rng: this.rng }),
      };
    }
  }

  getAuthState(): AuthState {
    return this.authState;
  }

  rerollSuggestedUsername(extraExclude?: string | readonly string[]): string {
    const baseExclude =
      this.authState.status === 'unauthenticated'
        ? this.authState.suggestedUsername
        : this.authState.status === 'authenticated'
          ? this.authState.profile.username
          : this.authState.username;
    const exclude: string[] = [baseExclude];
    if (typeof extraExclude === 'string') {
      exclude.push(extraExclude);
    } else if (extraExclude) {
      exclude.push(...extraExclude);
    }
    const next = generateRandomUsername({ rng: this.rng, exclude });
    if (this.authState.status === 'unauthenticated') {
      this.authState = { status: 'unauthenticated', suggestedUsername: next };
      this.onChangeCb?.();
    }
    return next;
  }

  getUser(): UserProfile | null {
    return this.authState.status === 'authenticated' ? this.authState.profile : null;
  }

  getUnlocks(): UnlockSnapshot {
    return this.authState.status === 'authenticated' ? this.authState.unlocks : STARTER_UNLOCKS;
  }

  getCueBag(): CueBagSpec {
    const profile = this.getUser();
    const loadout = profile ? sanitizeLoadout(profile) : DEFAULT_LOADOUT;
    return {
      cueStyle: loadout.cueStyle,
      breakCue: loadout.breakCue,
      tipId: loadout.tipId,
      chalkId: loadout.chalkId,
    };
  }

  getCueMaintenance(): CueMaintenanceState {
    const profile = this.getUser();
    if (!profile) return { ...FULL_CUE_MAINTENANCE };
    return {
      ...normalizeMaintenanceState({
        chalkCondition: profile.economy.chalkCondition,
        tipHealth: profile.economy.tipHealth,
      }),
    };
  }

  getLastProgressError(): string | null {
    return this.lastProgressError;
  }

  getRecentUsers(): readonly string[] {
    return this.recentUsers;
  }

  isLoggedIn(): boolean {
    return this.authState.status === 'authenticated';
  }

  isOnlineMode(): boolean {
    return this.authState.status === 'authenticated' && this.authState.online;
  }

  async restoreSession(): Promise<UserProfileView | null> {
    const saved = this.safeGetItem(ACTIVE_USER_STORAGE_KEY);
    const savedNorm = saved ? normalizeUsername(saved) : null;
    if (!savedNorm) {
      if (saved !== null) {
        this.safeRemoveItem(ACTIVE_USER_STORAGE_KEY);
      }
      const changed = this.authState.status !== 'unauthenticated';
      const suggestedUsername =
        this.authState.status === 'unauthenticated'
          ? this.authState.suggestedUsername
          : generateRandomUsername({ rng: this.rng });
      this.authState = { status: 'unauthenticated', suggestedUsername };
      if (changed) {
        this.onChangeCb?.();
      }
      return null;
    }

    const expectedEpoch = this.sessionEpoch + 1;
    const res = await this.login(savedNorm.username);
    if (res.ok) {
      return res.view;
    }

    if (this.sessionEpoch === expectedEpoch) {
      this.safeRemoveItem(ACTIVE_USER_STORAGE_KEY);
      this.authState = {
        status: 'unauthenticated',
        suggestedUsername: generateRandomUsername({ rng: this.rng }),
      };
      this.onChangeCb?.();
    }
    return null;
  }

  async login(rawUsername: string): Promise<LoginResult> {
    const normalized = normalizeUsername(rawUsername);
    if (!normalized) {
      return { ok: false, error: describeUsernameError(rawUsername) };
    }

    const epoch = ++this.sessionEpoch;
    const apiResult = await this.requestJson('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: normalized.username }),
    });

    if (apiResult.kind === 'ok') {
      const view = parseProfileViewResponse(apiResult.data);
      if (view) {
        if (epoch === this.sessionEpoch) {
          this.commitProfile(view.profile, view.unlocks, true);
        }
        return { ok: true, view };
      }
    } else if (apiResult.kind === 'http' && apiResult.status === 400) {
      return { ok: false, error: `用户名无效，请控制在 1-${NAME_MAX} 个字符以内` };
    }

    const localProfiles = this.readLocalProfiles();
    const existing = localProfiles.get(normalized.key);
    const ts = this.now();
    const baseProfile: UserProfile = existing
      ? {
          ...existing,
          username: normalized.username,
          updatedAt: ts,
        }
      : createDefaultProfile(normalized, ts);
    const profile: UserProfile = {
      ...baseProfile,
      loadout: sanitizeLoadout(baseProfile),
    };
    const unlocks = computeUnlockSnapshot(profile);
    const view: UserProfileView = { profile, unlocks };

    if (epoch === this.sessionEpoch) {
      this.commitProfile(profile, unlocks, false);
    }
    return { ok: true, view };
  }

  logout(): void {
    const prevUsername =
      this.authState.status === 'authenticated'
        ? this.authState.profile.username
        : this.authState.status === 'unauthenticated'
          ? this.authState.suggestedUsername
          : this.authState.username;
    this.sessionEpoch += 1;
    this.safeRemoveItem(ACTIVE_USER_STORAGE_KEY);
    this.authState = {
      status: 'unauthenticated',
      suggestedUsername: generateRandomUsername({ rng: this.rng, exclude: prevUsername }),
    };
    this.onChangeCb?.();
  }

  async refreshProfile(): Promise<RefreshProfileResult> {
    if (this.authState.status !== 'authenticated') {
      return { view: null, newlyUnlocked: emptyNewlyUnlocked(), ratingDelta: 0 };
    }

    const epoch = this.sessionEpoch;
    const prevProfile = this.authState.profile;
    const prevUnlocks = this.authState.unlocks;
    const prevRating = prevProfile.stats.rating;
    const encoded = encodeURIComponent(prevProfile.username);

    const apiResult = await this.requestJson(`/api/users/${encoded}`, { method: 'GET' });
    if (apiResult.kind === 'ok') {
      const view = parseProfileViewResponse(apiResult.data);
      if (view) {
        if (epoch !== this.sessionEpoch) {
          return { view: null, newlyUnlocked: emptyNewlyUnlocked(), ratingDelta: 0 };
        }
        const newlyUnlocked = diffUnlockSnapshots(prevUnlocks, view.unlocks);
        const prevTrophies = new Set(prevProfile.economy.trophies);
        newlyUnlocked.trophies = view.profile.economy.trophies.filter((t) => !prevTrophies.has(t));
        newlyUnlocked.chipsDelta = view.profile.economy.chips - prevProfile.economy.chips;
        const ratingDelta = view.profile.stats.rating - prevRating;
        this.commitProfile(view.profile, view.unlocks, true);
        if (hasNewlyUnlocked(newlyUnlocked)) {
          this.onUnlocksCb?.(newlyUnlocked);
        }
        return { view, newlyUnlocked, ratingDelta };
      }
    } else if (apiResult.kind === 'network' || (apiResult.kind === 'http' && apiResult.status >= 500)) {
      if (epoch === this.sessionEpoch && this.authState.status === 'authenticated' && this.authState.online) {
        this.authState = { ...this.authState, online: false };
        this.onChangeCb?.();
      }
    }

    return {
      view: { profile: prevProfile, unlocks: prevUnlocks },
      newlyUnlocked: emptyNewlyUnlocked(),
      ratingDelta: 0,
    };
  }

  async updateLoadout(patch: Partial<UserLoadout>): Promise<UpdateLoadoutResult> {
    if (this.authState.status !== 'authenticated') {
      return { ok: false, error: 'unauthenticated', message: '请先登录账号' };
    }

    if (
      patch.cueStyle === undefined &&
      patch.breakCue === undefined &&
      patch.tipId === undefined &&
      patch.chalkId === undefined &&
      patch.restStyle === undefined &&
      patch.clothStyle === undefined &&
      patch.handGesture === undefined &&
      patch.bridgeAccessory === undefined &&
      patch.cigaretteId === undefined
    ) {
      return { ok: false, error: 'invalid', message: '未提供有效的装备变更' };
    }

    const { profile, unlocks } = this.authState;
    const applied = applyLoadoutPatch(profile, patch, this.now());
    if (!applied.ok) {
      if (applied.error === 'locked') {
        const item =
          unlocks.cues.find((c) => c.id === applied.item) ??
          unlocks.breakCues.find((c) => c.id === applied.item) ??
          unlocks.tips.find((c) => c.id === applied.item) ??
          unlocks.chalks.find((c) => c.id === applied.item) ??
          unlocks.rests.find((c) => c.id === applied.item) ??
          unlocks.cloths.find((c) => c.id === applied.item) ??
          unlocks.gestures.find((g) => g.id === applied.item) ??
          unlocks.accessories.find((a) => a.id === applied.item) ??
          unlocks.cigarettes.find((c) => c.id === applied.item);
        return {
          ok: false,
          error: 'locked',
          message: item ? formatLockedHint(item) : '该物品尚未解锁',
        };
      }
      return { ok: false, error: 'invalid', message: '装备配置无效' };
    }

    const epoch = this.sessionEpoch;
    const username = profile.username;
    const url = `/api/users/${encodeURIComponent(username)}/loadout`;
    const init: RequestInit = {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    };

    let apiResult = await this.requestJson(url, init);
    if (apiResult.kind === 'http' && apiResult.status === 404) {
      const relogin = await this.requestJson('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username }),
      });
      if (relogin.kind === 'ok') {
        apiResult = await this.requestJson(url, init);
      }
    }

    if (apiResult.kind === 'ok') {
      const view = parseProfileViewResponse(apiResult.data);
      if (view) {
        if (epoch === this.sessionEpoch) {
          this.commitProfile(view.profile, view.unlocks, true);
        }
        return { ok: true, view };
      }
    } else if (apiResult.kind === 'http' && apiResult.status === 403) {
      return { ok: false, error: 'locked', message: '该物品尚未解锁' };
    } else if (apiResult.kind === 'http' && apiResult.status === 400) {
      return { ok: false, error: 'invalid', message: '装备配置无效' };
    }

    const fallbackView: UserProfileView = {
      profile: applied.profile,
      unlocks: applied.unlocks,
    };
    if (epoch === this.sessionEpoch) {
      this.commitProfile(applied.profile, applied.unlocks, false);
    }
    return { ok: true, view: fallbackView };
  }

  renameUsername(rawNewUsername: string): Promise<RenameUsernameResult> {
    const normalized = normalizeUsername(rawNewUsername);
    if (!normalized) {
      return Promise.resolve({
        ok: false,
        error: 'invalid',
        message: describeUsernameError(rawNewUsername),
      });
    }

    const epoch = this.sessionEpoch;
    const run = async (): Promise<RenameUsernameResult> => {
      if (epoch !== this.sessionEpoch || this.authState.status !== 'authenticated') {
        return { ok: false, error: 'unauthenticated', message: '请先登录账号' };
      }

      const prevProfile = this.authState.profile;
      if (normalized.username === prevProfile.username) {
        return { ok: false, error: 'unchanged', message: '新游戏名与当前相同' };
      }

      const url = `/api/users/${encodeURIComponent(prevProfile.username)}/name`;
      const init: RequestInit = {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ newUsername: normalized.username }),
      };

      let apiResult = await this.requestJson(url, init);
      if (apiResult.kind === 'http' && apiResult.status === 404) {
        const relogin = await this.requestJson('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: prevProfile.username }),
        });
        if (relogin.kind === 'ok') {
          apiResult = await this.requestJson(url, init);
        }
      }

      if (apiResult.kind === 'ok') {
        const view = parseProfileViewResponse(apiResult.data);
        if (view) {
          if (epoch !== this.sessionEpoch) {
            return { ok: false, error: 'unauthenticated', message: '账号状态已变更，请重试' };
          }
          this.commitRenamedProfile(prevProfile.key, view.profile, view.unlocks, true);
          return {
            ok: true,
            view,
            previousKey: prevProfile.key,
            previousUsername: prevProfile.username,
          };
        }
      } else if (apiResult.kind === 'http') {
        if (apiResult.status === 409) {
          return {
            ok: false,
            error: 'taken',
            message: apiResult.message ?? '该用户名已被占用，请换一个',
          };
        }
        if (apiResult.status === 400) {
          return {
            ok: false,
            error: 'invalid',
            message: `用户名无效，请控制在 1-${NAME_MAX} 个字符以内`,
          };
        }
        if (apiResult.status < 500) {
          return {
            ok: false,
            error: 'invalid',
            message: apiResult.message ?? '改名失败，请稍后重试',
          };
        }
      }

      if (epoch !== this.sessionEpoch || this.authState.status !== 'authenticated') {
        return { ok: false, error: 'unauthenticated', message: '账号状态已变更，请重试' };
      }
      const localProfiles = this.readLocalProfiles();
      if (normalized.key !== prevProfile.key && localProfiles.has(normalized.key)) {
        return { ok: false, error: 'taken', message: '该用户名已被占用，请换一个' };
      }

      const updated: UserProfile = {
        ...prevProfile,
        key: normalized.key,
        username: normalized.username,
        updatedAt: this.now(),
      };
      const unlocks = computeUnlockSnapshot(updated);
      this.commitRenamedProfile(prevProfile.key, updated, unlocks, false);
      return {
        ok: true,
        view: { profile: updated, unlocks },
        previousKey: prevProfile.key,
        previousUsername: prevProfile.username,
      };
    };

    const next = this.progressChain.then(run, run);
    this.progressChain = next.catch(() => null);
    return next;
  }

  recordLocalProgress(event: ProgressEvent): Promise<ProgressApplyResult | null> {
    const run = async (): Promise<ProgressApplyResult | null> => {
      this.lastProgressError = null;
      if (this.authState.status !== 'authenticated') {
        this.lastProgressError = 'login_required';
        return null;
      }
      const epoch = this.sessionEpoch;
      const username = this.authState.profile.username;
      const url = `/api/users/${encodeURIComponent(username)}/progress`;
      const init: RequestInit = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
      };

      let apiResult = await this.requestJson(url, init);
      if (apiResult.kind === 'http' && apiResult.status === 404) {
        const relogin = await this.requestJson('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username }),
        });
        if (relogin.kind === 'ok') {
          apiResult = await this.requestJson(url, init);
        }
      }

      if (apiResult.kind === 'ok') {
        const result = parseProgressApplyResponse(apiResult.data);
        if (result) {
          if (epoch === this.sessionEpoch) {
            this.commitProfile(result.profile, result.unlocks, true);
            if (!result.duplicate && hasNewlyUnlocked(result.newlyUnlocked)) {
              this.onUnlocksCb?.(result.newlyUnlocked);
            }
          }
          return result;
        }
      } else if (apiResult.kind === 'http' && apiResult.status >= 400 && apiResult.status < 500) {
        this.lastProgressError = apiResult.error ?? 'request_rejected';
        return null;
      }

      if (epoch !== this.sessionEpoch || this.authState.status !== 'authenticated') return null;
      const applied = tryApplyProgressEvent(this.authState.profile, event, this.now());
      if (!applied.ok) {
        this.lastProgressError = applied.error;
        return null;
      }
      const localResult = applied.result;
      this.commitProfile(localResult.profile, localResult.unlocks, false);
      if (!localResult.duplicate && hasNewlyUnlocked(localResult.newlyUnlocked)) {
        this.onUnlocksCb?.(localResult.newlyUnlocked);
      }
      return localResult;
    };

    const next = this.progressChain.then(run, run);
    this.progressChain = next.catch(() => null);
    return next;
  }

  async enterTourEvent(eventId: TourEventId): Promise<ProgressApplyResult | null> {
    const profile = this.getUser();
    if (!profile) {
      this.lastProgressError = 'login_required';
      return null;
    }
    const ev = getTourEvent(eventId);
    return this.recordLocalProgress({
      kind: 'economy_tx',
      recordId: this.nextEconomyRecordId(`tour_buyin:${eventId}`),
      variant: ev.variant,
      action: 'tour_buy_in',
      eventId,
    });
  }

  async buyShopItem(itemId: string, variant?: GameVariant): Promise<ProgressApplyResult | null> {
    const profile = this.getUser();
    if (!profile || !(itemId in SHOP_PRICES)) return null;
    const price = SHOP_PRICES[itemId];
    if (profile.economy.ownedItems.includes(itemId) || profile.economy.chips < price) {
      return null;
    }
    return this.recordLocalProgress({
      kind: 'economy_tx',
      recordId: `eco:buy:${itemId}`,
      variant: this.resolveEconomyVariant(variant),
      action: 'buy_item',
      itemKey: itemId,
    });
  }

  async claimClubStipend(variant?: GameVariant): Promise<ProgressApplyResult | null> {
    if (!this.getUser()) return null;
    return this.recordLocalProgress({
      kind: 'economy_tx',
      recordId: this.nextEconomyRecordId('stipend'),
      variant: this.resolveEconomyVariant(variant),
      action: 'club_stipend',
    });
  }

  async refillChalk(variant?: GameVariant): Promise<ProgressApplyResult | null> {
    if (!this.getUser()) return null;
    return this.recordLocalProgress({
      kind: 'economy_tx',
      recordId: this.nextEconomyRecordId('chalk'),
      variant: this.resolveEconomyVariant(variant),
      action: 'chalk_refill',
    });
  }

  async reshapeTip(variant?: GameVariant): Promise<ProgressApplyResult | null> {
    if (!this.getUser()) return null;
    return this.recordLocalProgress({
      kind: 'economy_tx',
      recordId: this.nextEconomyRecordId('tip'),
      variant: this.resolveEconomyVariant(variant),
      action: 'tip_reshape',
    });
  }

  async fetchLeaderboard(scope: LeaderboardScope, variant: LeaderboardVariant = 'all'): Promise<LeaderboardResponse> {
    const epoch = this.sessionEpoch;
    const viewerProfile = this.authState.status === 'authenticated' ? this.authState.profile : null;
    const params = new URLSearchParams({ scope, variant });
    if (viewerProfile) {
      params.set('viewer', viewerProfile.username);
    }

    const apiResult = await this.requestJson(`/api/leaderboard?${params.toString()}`, { method: 'GET' });
    if (apiResult.kind === 'ok') {
      const parsed = parseLeaderboardResponse(apiResult.data, scope, variant);
      if (parsed) {
        if (epoch === this.sessionEpoch && this.authState.status === 'authenticated' && !this.authState.online) {
          this.authState = { ...this.authState, online: true };
          this.onChangeCb?.();
        }
        return parsed;
      }
    }

    if (epoch === this.sessionEpoch && this.authState.status === 'authenticated' && this.authState.online) {
      this.authState = { ...this.authState, online: false };
      this.onChangeCb?.();
    }
    const localProfiles = this.readLocalProfiles();
    const currentProfile = this.authState.status === 'authenticated' ? this.authState.profile : null;
    if (currentProfile) {
      localProfiles.set(currentProfile.key, currentProfile);
    }
    return buildLeaderboard(localProfiles.values(), scope, currentProfile?.key ?? null, 50, variant);
  }

  private resolveEconomyVariant(variant?: GameVariant): GameVariant {
    return variant ?? this.getUser()?.stats.variantsPlayed[0] ?? 'snooker';
  }

  private nextEconomyRecordId(tag: string): string {
    this.economyTxSeq += 1;
    return `eco:${tag}:${this.now().toString(36)}:${this.economyTxSeq}`;
  }

  private commitProfile(profile: UserProfile, unlocks: UnlockSnapshot, online: boolean): void {
    this.authState = {
      status: 'authenticated',
      profile,
      unlocks,
      online,
    };
    this.safeSetItem(ACTIVE_USER_STORAGE_KEY, profile.username);
    this.recordRecentUser(profile.username);
    this.saveLocalProfile(profile);
    this.onChangeCb?.();
  }

  private commitRenamedProfile(
    previousKey: UserKey,
    profile: UserProfile,
    unlocks: UnlockSnapshot,
    online: boolean,
  ): void {
    this.authState = {
      status: 'authenticated',
      profile,
      unlocks,
      online,
    };
    this.safeSetItem(ACTIVE_USER_STORAGE_KEY, profile.username);

    const nextRecent: string[] = [profile.username];
    for (const existing of this.recentUsers) {
      const norm = normalizeUsername(existing);
      if (!norm || norm.key === previousKey || norm.key === profile.key) continue;
      nextRecent.push(norm.username);
      if (nextRecent.length >= MAX_RECENT_USERS) break;
    }
    this.recentUsers = nextRecent;
    this.safeSetItem(RECENT_USERS_STORAGE_KEY, JSON.stringify(nextRecent));

    const map = this.readLocalProfiles();
    if (previousKey !== profile.key) {
      map.delete(previousKey);
    }
    map.set(profile.key, profile);
    const serialized: Record<string, UserProfile> = {};
    for (const [key, value] of map.entries()) {
      serialized[key] = value;
    }
    this.safeSetItem(LOCAL_PROFILES_STORAGE_KEY, JSON.stringify(serialized));

    this.onChangeCb?.();
  }

  private async requestJson(
    url: string,
    init: RequestInit,
  ): Promise<
    | { kind: 'ok'; data: unknown }
    | { kind: 'http'; status: number; error?: string; message?: string }
    | { kind: 'network' }
  > {
    if (!this.fetchImpl) return { kind: 'network' };
    try {
      const response = await this.fetchImpl(url, init);
      if (!response.ok) {
        let error: string | undefined;
        let message: string | undefined;
        try {
          const parsed: unknown = await response.json();
          if (isRecord(parsed)) {
            if (typeof parsed.error === 'string') error = parsed.error;
            if (typeof parsed.message === 'string') message = parsed.message;
          }
        } catch {
          // Non-JSON error body
        }
        return { kind: 'http', status: response.status, error, message };
      }
      const data: unknown = await response.json();
      return { kind: 'ok', data };
    } catch {
      return { kind: 'network' };
    }
  }

  private safeGetItem(key: string): string | null {
    if (!this.storage) return null;
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  private safeSetItem(key: string, value: string): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(key, value);
    } catch {
      return;
    }
  }

  private safeRemoveItem(key: string): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(key);
    } catch {
      return;
    }
  }

  private readRecentUsers(): string[] {
    const raw = this.safeGetItem(RECENT_USERS_STORAGE_KEY);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const seen = new Set<UserKey>();
      const out: string[] = [];
      for (const item of parsed) {
        const normalized = normalizeUsername(item);
        if (!normalized || seen.has(normalized.key)) continue;
        seen.add(normalized.key);
        out.push(normalized.username);
        if (out.length >= MAX_RECENT_USERS) break;
      }
      return out;
    } catch {
      return [];
    }
  }

  private recordRecentUser(username: string): void {
    const normalized = normalizeUsername(username);
    if (!normalized) return;
    const next: string[] = [normalized.username];
    for (const existing of this.recentUsers) {
      const norm = normalizeUsername(existing);
      if (!norm || norm.key === normalized.key) continue;
      next.push(norm.username);
      if (next.length >= MAX_RECENT_USERS) break;
    }
    this.recentUsers = next;
    this.safeSetItem(RECENT_USERS_STORAGE_KEY, JSON.stringify(next));
  }

  private readLocalProfiles(): Map<UserKey, UserProfile> {
    const map = new Map<UserKey, UserProfile>();
    const raw = this.safeGetItem(LOCAL_PROFILES_STORAGE_KEY);
    if (!raw) return map;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) return map;
      for (const entry of Object.values(parsed)) {
        const profile = parseStoredProfile(entry);
        if (profile) map.set(profile.key, profile);
      }
    } catch {
      return map;
    }
    return map;
  }

  private saveLocalProfile(profile: UserProfile): void {
    const map = this.readLocalProfiles();
    map.set(profile.key, profile);
    const serialized: Record<string, UserProfile> = {};
    for (const [key, value] of map.entries()) {
      serialized[key] = value;
    }
    this.safeSetItem(LOCAL_PROFILES_STORAGE_KEY, JSON.stringify(serialized));
  }
}
