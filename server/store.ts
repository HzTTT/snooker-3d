import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { CigaretteBrandId } from '../shared/cigarettes.ts';
import { FULL_CUE_MAINTENANCE, normalizeMaintenanceState } from '../shared/equipment.ts';
import type { CueBagSpec, CueMaintenanceState, TableTierId } from '../shared/equipment.ts';
import {
  applyEtiquetteOutcome,
  createDefaultSportsmanship,
  sportsmanshipRewardMultiplier,
} from '../shared/etiquette.ts';
import type {
  EtiquetteResolutionKind,
  FlukeReason,
  SanctionLevel,
} from '../shared/etiquette.ts';
import {
  INITIAL_RATING,
  applyLoadoutPatch,
  buildLeaderboard,
  computeUnlockSnapshot,
  createDefaultProfile,
  normalizeUsername,
  parseLoadoutPatch,
  parseStoredProfile,
  sanitizeCigaretteForProfile,
  sanitizeCueBagForProfile,
  sanitizeSeatLoadoutForProfile,
  tryApplyProgressEvent,
  userKeyToFileSlug,
} from '../shared/progression.ts';
import type {
  AuthorizedSeatLoadout,
  ClientProgressEvent,
  LeaderboardResponse,
  LeaderboardScope,
  LeaderboardVariant,
  ProgressApplyResult,
  ProgressEvent,
  SeatLoadoutRequest,
  ServerProgressEvent,
  UserKey,
  UserProfile,
  UserProfileView,
} from '../shared/progression.ts';
import { MAX_PLAYERS } from '../shared/variants.ts';
import type { GameVariant } from '../shared/variants.ts';

const DEFAULT_PLAYER_NAME = new RegExp(`^Player [1-${MAX_PLAYERS}]$`, 'i');

export type LoadoutUpdateResult =
  | { ok: true; view: UserProfileView }
  | { ok: false; status: 400 | 403 | 404; error: string; item?: string };

export type ProgressRecordResult =
  | { ok: true; result: ProgressApplyResult }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string; message?: string };

export type RenameUserResult =
  | { ok: true; view: UserProfileView; previousKey: UserKey; previousUsername: string }
  | { ok: false; status: 400 | 404 | 409; error: 'invalid_username' | 'not_found' | 'username_taken' };

export interface OnlineMatchSeat {
  readonly name: string;
  readonly won: boolean;
  readonly matchTpa?: number;
  readonly tableTier?: TableTierId;
  readonly chaseDelta?: number;
  readonly hadFlukeSnub?: boolean;
}

function toView(profile: UserProfile): UserProfileView {
  return {
    profile,
    unlocks: computeUnlockSnapshot(profile),
  };
}

export interface ProfileStoreOptions {
  readonly onCorruptFile?: (file: string, reason: string) => void;
}

export class ProfileStore {
  private readonly dataDir: string;
  private readonly now: () => number;
  private readonly profiles = new Map<UserKey, UserProfile>();
  private readonly onCorruptFile?: (file: string, reason: string) => void;
  private corruptFilesSkipped = 0;

  constructor(
    dataDir: string = resolve(process.cwd(), 'data', 'users'),
    now: () => number = Date.now,
    options?: ProfileStoreOptions,
  ) {
    this.dataDir = dataDir;
    this.now = now;
    this.onCorruptFile = options?.onCorruptFile;
    this.loadExisting();
  }

  get corruptFileCount(): number {
    return this.corruptFilesSkipped;
  }

  isTrackableOnlinePlayer(rawUsername: unknown): boolean {
    const normalized = normalizeUsername(rawUsername);
    if (!normalized) return false;
    return this.profiles.has(normalized.key) || !DEFAULT_PLAYER_NAME.test(normalized.username);
  }

  login(rawUsername: unknown): UserProfileView | null {
    const normalized = normalizeUsername(rawUsername);
    if (!normalized) return null;
    const ts = this.now();
    const existing = this.profiles.get(normalized.key);
    const profile: UserProfile = existing
      ? {
          ...existing,
          username: normalized.username,
          updatedAt: ts,
        }
      : createDefaultProfile(normalized, ts);
    this.profiles.set(profile.key, profile);
    this.persist(profile);
    return toView(profile);
  }

  getUser(rawUsername: unknown): UserProfileView | null {
    const normalized = normalizeUsername(rawUsername);
    if (!normalized) return null;
    const profile = this.profiles.get(normalized.key);
    return profile ? toView(profile) : null;
  }

  renameUser(rawCurrentUsername: unknown, rawNewUsername: unknown): RenameUserResult {
    const currentNorm = normalizeUsername(rawCurrentUsername);
    const nextNorm = normalizeUsername(rawNewUsername);
    if (!currentNorm || !nextNorm) {
      return { ok: false, status: 400, error: 'invalid_username' };
    }

    const existing = this.profiles.get(currentNorm.key);
    if (!existing) {
      return { ok: false, status: 404, error: 'not_found' };
    }

    if (nextNorm.key === existing.key) {
      if (nextNorm.username === existing.username) {
        return {
          ok: true,
          view: toView(existing),
          previousKey: existing.key,
          previousUsername: existing.username,
        };
      }
      const updated: UserProfile = {
        ...existing,
        username: nextNorm.username,
        updatedAt: this.now(),
      };
      this.profiles.set(updated.key, updated);
      this.persist(updated);
      return {
        ok: true,
        view: toView(updated),
        previousKey: existing.key,
        previousUsername: existing.username,
      };
    }

    if (this.profiles.has(nextNorm.key)) {
      return { ok: false, status: 409, error: 'username_taken' };
    }

    const updated: UserProfile = {
      ...existing,
      key: nextNorm.key,
      username: nextNorm.username,
      updatedAt: this.now(),
    };
    this.persist(updated);
    this.profiles.delete(existing.key);
    this.profiles.set(updated.key, updated);
    const oldFilePath = join(this.dataDir, `${userKeyToFileSlug(existing.key)}.json`);
    try {
      unlinkSync(oldFilePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }
    return {
      ok: true,
      view: toView(updated),
      previousKey: existing.key,
      previousUsername: existing.username,
    };
  }

  updateLoadout(rawUsername: unknown, rawPatch: unknown): LoadoutUpdateResult {
    const normalized = normalizeUsername(rawUsername);
    if (!normalized) return { ok: false, status: 400, error: 'invalid_username' };
    const existing = this.profiles.get(normalized.key);
    if (!existing) return { ok: false, status: 404, error: 'not_found' };

    const patch = parseLoadoutPatch(rawPatch);
    if (!patch) return { ok: false, status: 400, error: 'invalid_loadout' };

    const applied = applyLoadoutPatch(existing, patch, this.now());
    if (!applied.ok) {
      return {
        ok: false,
        status: applied.error === 'locked' ? 403 : 400,
        error: applied.error === 'locked' ? 'locked' : 'invalid_loadout',
        item: applied.item,
      };
    }

    this.profiles.set(applied.profile.key, applied.profile);
    this.persist(applied.profile);
    return {
      ok: true,
      view: {
        profile: applied.profile,
        unlocks: applied.unlocks,
      },
    };
  }

  recordClientProgress(rawUsername: unknown, event: ClientProgressEvent): ProgressRecordResult {
    return this.recordProgressForExistingOrEnsure(rawUsername, event, false);
  }

  recordProgress(rawUsername: unknown, event: ServerProgressEvent): ProgressRecordResult {
    return this.recordProgressForExistingOrEnsure(rawUsername, event, false);
  }

  recordProgressForExistingOrEnsure(
    rawUsername: unknown,
    event: ProgressEvent,
    createIfMissing: boolean,
  ): ProgressRecordResult {
    const normalized = normalizeUsername(rawUsername);
    if (!normalized) return { ok: false, status: 400, error: 'invalid_username' };

    const existing = this.profiles.get(normalized.key);
    if (!existing && !createIfMissing) {
      return { ok: false, status: 404, error: 'not_found' };
    }

    const base = existing ?? createDefaultProfile(normalized, this.now());
    const applied = tryApplyProgressEvent(base, event, this.now());
    if (!applied.ok) {
      return {
        ok: false,
        status: applied.status,
        error: applied.error,
        message: applied.message,
      };
    }
    const result = applied.result;
    if (!result.duplicate || !existing) {
      this.profiles.set(result.profile.key, result.profile);
      this.persist(result.profile);
    }
    return { ok: true, result };
  }

  resolveAuthorizedSeatLoadout(
    rawUsername: unknown,
    requested: SeatLoadoutRequest,
  ): AuthorizedSeatLoadout {
    const normalized = normalizeUsername(rawUsername);
    const existing = normalized ? this.profiles.get(normalized.key) ?? null : null;
    return sanitizeSeatLoadoutForProfile(existing, requested);
  }

  resolveAuthorizedCueBag(rawUsername: unknown, requested: CueBagSpec): CueBagSpec {
    const normalized = normalizeUsername(rawUsername);
    const existing = normalized ? this.profiles.get(normalized.key) ?? null : null;
    return sanitizeCueBagForProfile(existing, requested);
  }

  resolveAuthorizedCigarette(rawUsername: unknown, requested?: CigaretteBrandId): CigaretteBrandId {
    const normalized = normalizeUsername(rawUsername);
    const existing = normalized ? this.profiles.get(normalized.key) ?? null : null;
    return sanitizeCigaretteForProfile(existing, requested);
  }

  getPlayerMaintenance(rawUsername: unknown): CueMaintenanceState {
    const normalized = normalizeUsername(rawUsername);
    if (!normalized) return { ...FULL_CUE_MAINTENANCE };
    const existing = this.profiles.get(normalized.key);
    if (!existing) return { ...FULL_CUE_MAINTENANCE };
    return {
      ...normalizeMaintenanceState({
        chalkCondition: existing.economy.chalkCondition,
        tipHealth: existing.economy.tipHealth,
      }),
    };
  }

  getVariantOnlineRating(name: string, variant: GameVariant): number {
    const normalized = normalizeUsername(name);
    if (!normalized) return INITIAL_RATING;
    const existing = this.profiles.get(normalized.key);
    if (!existing) return INITIAL_RATING;
    return existing.stats.ratings.online[variant]?.rating ?? existing.stats.rating ?? INITIAL_RATING;
  }

  recordEtiquetteOutcome(
    rawUsername: unknown,
    variant: GameVariant,
    recordId: string,
    outcome: EtiquetteResolutionKind,
    reason: FlukeReason,
  ): { sanctionLevel: SanctionLevel; srDelta: number; rewardMultiplier: number } | undefined {
    if (!this.isTrackableOnlinePlayer(rawUsername)) {
      return undefined;
    }
    const normalized = normalizeUsername(rawUsername);
    const existing = normalized ? this.profiles.get(normalized.key) : undefined;
    const before = existing ? existing.sportsmanship : createDefaultSportsmanship();
    const expected = applyEtiquetteOutcome(before, outcome);
    const recorded = this.recordProgressForExistingOrEnsure(
      rawUsername,
      {
        kind: 'etiquette',
        recordId,
        variant,
        mode: 'online',
        outcome,
        reason,
      },
      true,
    );
    if (!recorded.ok || recorded.result.duplicate) {
      return {
        sanctionLevel: expected.sanctionLevel,
        srDelta: 0,
        rewardMultiplier: sportsmanshipRewardMultiplier(before),
      };
    }
    return {
      sanctionLevel: expected.sanctionLevel,
      srDelta: recorded.result.profile.sportsmanship.rating - before.rating,
      rewardMultiplier: expected.rewardMultiplier,
    };
  }

  recordOnlineMatch(
    seats: readonly OnlineMatchSeat[],
    variant: GameVariant,
    recordId: string,
    tableTier?: TableTierId,
  ): void {
    const preRatings = seats.map((seat) => this.getVariantOnlineRating(seat.name, variant));

    for (let i = 0; i < seats.length; i++) {
      const seat = seats[i];
      if (!this.isTrackableOnlinePlayer(seat.name)) continue;

      let opponentSum = 0;
      let opponentCount = 0;
      for (let j = 0; j < seats.length; j++) {
        if (j === i) continue;
        opponentSum += preRatings[j];
        opponentCount += 1;
      }
      const opponentRating = opponentCount > 0 ? Math.round(opponentSum / opponentCount) : INITIAL_RATING;

      this.recordProgressForExistingOrEnsure(
        seat.name,
        {
          kind: 'match',
          recordId,
          variant,
          mode: 'online',
          won: seat.won,
          opponentRating,
          tableTier: seat.tableTier ?? tableTier,
          matchTpa: seat.matchTpa,
          chaseDelta: seat.chaseDelta,
          ...(seat.hadFlukeSnub !== undefined ? { hadFlukeSnub: seat.hadFlukeSnub } : {}),
        },
        true,
      );
    }
  }

  getLeaderboard(
    scope: LeaderboardScope,
    rawViewer?: unknown,
    limit?: number,
    variant: LeaderboardVariant = 'all',
  ): LeaderboardResponse {
    const viewer = normalizeUsername(rawViewer);
    return buildLeaderboard(this.profiles.values(), scope, viewer ? viewer.key : null, limit, variant);
  }

  private loadExisting(): void {
    if (!existsSync(this.dataDir)) return;
    let entries: string[];
    try {
      entries = readdirSync(this.dataDir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      try {
        const text = readFileSync(join(this.dataDir, entry), 'utf8');
        const parsed: unknown = JSON.parse(text);
        const profile = parseStoredProfile(parsed);
        if (profile) {
          this.profiles.set(profile.key, profile);
        } else {
          this.recordCorruptFile(entry, 'invalid profile schema');
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        this.recordCorruptFile(entry, reason);
        continue;
      }
    }
  }

  private recordCorruptFile(file: string, reason: string): void {
    this.corruptFilesSkipped += 1;
    if (this.onCorruptFile) {
      this.onCorruptFile(file, reason);
    } else {
      console.warn(`[ProfileStore] skipped corrupt profile "${file}": ${reason}`);
    }
  }

  private persist(profile: UserProfile): void {
    mkdirSync(this.dataDir, { recursive: true });
    const filePath = join(this.dataDir, `${userKeyToFileSlug(profile.key)}.json`);
    const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      writeFileSync(tmpPath, JSON.stringify(profile, null, 2), 'utf8');
      renameSync(tmpPath, filePath);
    } catch (err) {
      try {
        unlinkSync(tmpPath);
      } catch {
      }
      throw err;
    }
  }
}
