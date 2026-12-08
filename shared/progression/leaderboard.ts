import { computeTpa } from '../telemetry.ts';
import { GAME_VARIANTS } from '../variants.ts';
import type { GameVariant } from '../variants.ts';
import { INITIAL_RATING, ROBUSTNESS_ESTABLISHED } from './types.ts';
import type {
  DisciplineRating,
  LeaderboardEntry,
  LeaderboardResponse,
  LeaderboardScope,
  LeaderboardVariant,
  UserKey,
  UserProfile,
  UserStats,
} from './types.ts';
import { computeUnlockSnapshot, sanitizeLoadoutWithUnlocks } from './unlocks.ts';

function summarizeRatingSide(
  side: Record<GameVariant, DisciplineRating>,
  fallbackWins: number,
  fallbackLosses: number,
): { rating: number; matchesPlayed: number; wins: number; losses: number; robustness: number } {
  let wins = 0;
  let losses = 0;
  let robustness = 0;
  let weightedSum = 0;
  for (const v of GAME_VARIANTS) {
    const b = side[v];
    const played = b.wins + b.losses;
    wins += b.wins;
    losses += b.losses;
    robustness += b.robustness;
    if (played > 0) {
      weightedSum += b.rating * Math.max(1, b.robustness);
    }
  }
  const matchesPlayed = wins + losses;
  if (matchesPlayed === 0) {
    const fbMatches = fallbackWins + fallbackLosses;
    return {
      rating: INITIAL_RATING,
      matchesPlayed: fbMatches,
      wins: fallbackWins,
      losses: fallbackLosses,
      robustness: fbMatches,
    };
  }
  const rating = robustness > 0 ? Math.round(weightedSum / robustness) : INITIAL_RATING;
  return { rating, matchesPlayed, wins, losses, robustness };
}

function scopedRecord(
  stats: UserStats,
  scope: LeaderboardScope,
  variant: LeaderboardVariant,
): { rating: number; matchesPlayed: number; wins: number; losses: number; robustness: number } {
  if (variant !== 'all') {
    const on = stats.ratings.online[variant];
    const ai = stats.ratings.ai[variant];
    if (scope === 'online') {
      return {
        rating: on.rating,
        matchesPlayed: on.wins + on.losses,
        wins: on.wins,
        losses: on.losses,
        robustness: on.robustness,
      };
    }
    if (scope === 'ai') {
      return {
        rating: ai.rating,
        matchesPlayed: ai.wins + ai.losses,
        wins: ai.wins,
        losses: ai.losses,
        robustness: ai.robustness,
      };
    }
    const onPlayed = on.wins + on.losses;
    const aiPlayed = ai.wins + ai.losses;
    const wins = on.wins + ai.wins;
    const losses = on.losses + ai.losses;
    const robustness = on.robustness + ai.robustness;
    let rating = INITIAL_RATING;
    if (onPlayed > 0 && aiPlayed > 0) {
      rating = Math.round((on.rating * on.robustness + ai.rating * ai.robustness) / Math.max(1, robustness));
    } else if (onPlayed > 0) {
      rating = on.rating;
    } else if (aiPlayed > 0) {
      rating = ai.rating;
    }
    return { rating, matchesPlayed: wins + losses, wins, losses, robustness };
  }

  if (scope === 'online') {
    return summarizeRatingSide(stats.ratings.online, stats.onlineWins, stats.onlineLosses);
  }
  if (scope === 'ai') {
    return summarizeRatingSide(stats.ratings.ai, stats.aiWins, stats.aiLosses);
  }
  let robustness = 0;
  for (const v of GAME_VARIANTS) {
    robustness += stats.ratings.online[v].robustness + stats.ratings.ai[v].robustness;
  }
  return {
    rating: stats.rating,
    matchesPlayed: stats.matchesPlayed,
    wins: stats.wins,
    losses: stats.losses,
    robustness: Math.max(robustness, stats.matchesPlayed),
  };
}

function compareLeaderboardEntries(a: LeaderboardEntry, b: LeaderboardEntry): number {
  if (b.rating !== a.rating) return b.rating - a.rating;
  if (b.wins !== a.wins) return b.wins - a.wins;
  if (b.winRate !== a.winRate) return b.winRate - a.winRate;
  if (b.tpa !== a.tpa) return b.tpa - a.tpa;
  if (b.bestSnookerBreak !== a.bestSnookerBreak) return b.bestSnookerBreak - a.bestSnookerBreak;
  if (b.totalPots !== a.totalPots) return b.totalPots - a.totalPots;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

export function buildLeaderboard(
  profiles: Iterable<UserProfile>,
  scope: LeaderboardScope,
  viewerKey: UserKey | null = null,
  limit = 50,
  variant: LeaderboardVariant = 'all',
): LeaderboardResponse {
  const rawEntries: LeaderboardEntry[] = [];

  for (const profile of profiles) {
    const rec = scopedRecord(profile.stats, scope, variant);
    if (rec.matchesPlayed <= 0) continue;
    const unlocks = computeUnlockSnapshot(profile);
    const loadout = sanitizeLoadoutWithUnlocks(profile, unlocks);
    rawEntries.push({
      rank: 0,
      key: profile.key,
      username: profile.username,
      rating: rec.rating,
      matchesPlayed: rec.matchesPlayed,
      wins: rec.wins,
      losses: rec.losses,
      winRate: rec.wins / rec.matchesPlayed,
      tpa: computeTpa(profile.stats.tpaMade, profile.stats.tpaErrors),
      robustness: rec.robustness,
      established: rec.robustness >= ROBUSTNESS_ESTABLISHED,
      orderOfMerit: profile.economy.orderOfMerit,
      trophyCount: profile.economy.trophies.length,
      bestSnookerBreak: profile.stats.bestSnookerBreak,
      bestPotStreak: profile.stats.bestPotStreak,
      bestWinStreak: profile.stats.bestWinStreak,
      totalPots: profile.stats.totalPots,
      achievementCount: unlocks.unlockedAchievementCount,
      cueStyle: loadout.cueStyle,
      handGesture: loadout.handGesture,
      bridgeAccessory: loadout.bridgeAccessory,
      updatedAt: profile.updatedAt,
    });
  }

  rawEntries.sort(compareLeaderboardEntries);

  let viewer: LeaderboardEntry | null = null;
  for (let i = 0; i < rawEntries.length; i++) {
    rawEntries[i].rank = i + 1;
    if (viewerKey !== null && rawEntries[i].key === viewerKey) {
      viewer = rawEntries[i];
    }
  }

  const cappedLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 50;

  return {
    scope,
    variant,
    totalPlayers: rawEntries.length,
    entries: rawEntries.slice(0, cappedLimit),
    viewer,
  };
}
