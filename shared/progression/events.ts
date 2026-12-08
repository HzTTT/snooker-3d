import { applyCleanMatchSportsmanship, applyEtiquetteOutcome, sportsmanshipRewardMultiplier } from '../etiquette.ts';
import type { SportsmanshipState } from '../etiquette.ts';
import {
  EXAM_GRADE_RANK,
  getDailyChallengeMeta,
  getExamDef,
  getGhostDef,
  getTourEvent,
  gradeDailyChallenge,
  gradeExamScore,
  isTourEventId,
} from '../modes.ts';
import type { ExamGrade, ExamId, TrophyId } from '../modes.ts';
import type { ShotTag } from '../telemetry.ts';
import { ACHIEVEMENTS, isOfficialShotMode } from './catalog.ts';
import { cloneEconomy, cloneRatingBook, computeRatingUpdate } from './rating.ts';
import {
  ACHIEVEMENT_TIER_RANK,
  AI_TIER_RATING,
  CHALK_REFILL_COST,
  FREE_CLUB_STIPEND_FLOOR,
  INITIAL_RATING,
  MAX_RECENT_RECORD_IDS,
  MIN_RATING,
  PROFILE_SCHEMA_VERSION,
  SHOP_PRICES,
  TIP_RESHAPE_COST,
} from './types.ts';
import type {
  AchievementId,
  AchievementTierName,
  ProgressApplyResult,
  ProgressEvent,
  ProgressTryApplyResult,
  ProgressValidationResult,
  UserProfile,
  UserStats,
} from './types.ts';
import {
  computeTierRewardDelta,
  computeUnlockSnapshot,
  diffUnlockSnapshots,
  emptyNewlyUnlocked,
  evaluateAchievementTier,
} from './unlocks.ts';

function normalizeTpaPermille(rawTpa: number): number {
  if (!Number.isFinite(rawTpa) || rawTpa <= 0) return 0;
  if (rawTpa <= 1) return Math.min(1000, Math.round(rawTpa * 1000));
  return Math.min(1000, Math.round(rawTpa));
}

function examGradeReward(examId: ExamId, grade: ExamGrade): number {
  if (grade === 'none') return 0;
  return getExamDef(examId).rewardChips[grade];
}

function validateProgressEventForProfile(profile: UserProfile, event: ProgressEvent): ProgressValidationResult {
  switch (event.kind) {
    case 'match': {
      if (event.prizeChips !== undefined && event.prizeChips > 0) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_reward',
          message: '普通对战不支持客户端自定义奖金筹码',
        };
      }
      return { ok: true };
    }

    case 'exam': {
      const def = getExamDef(event.examId);
      if (event.variant !== def.variant || event.score < 0 || event.score > 100) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_progress_event',
          message: '考级成绩或玩法与题目不匹配',
        };
      }
      if (event.grade !== gradeExamScore(event.examId, event.score)) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_reward',
          message: '考级评级与分数不符',
        };
      }
      return { ok: true };
    }

    case 'ghost': {
      const def = getGhostDef(event.ghostId);
      if (event.variant !== def.variant) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_progress_event',
          message: '幽灵赛玩法配置不匹配',
        };
      }
      return { ok: true };
    }

    case 'daily': {
      const meta = getDailyChallengeMeta(event.dateKey);
      if (event.variant !== meta.variant) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_progress_event',
          message: '每日残局玩法与当日题目不匹配',
        };
      }
      if (!event.cleared) {
        if (event.grade !== 'none') {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '未通关每日残局不可获得评级',
          };
        }
        if (event.rewardChips !== undefined && event.rewardChips > 0) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '未通关每日残局不可领取奖励',
          };
        }
      } else {
        const bestPossible = gradeDailyChallenge(event.shotsTaken, meta.parShots, true, false);
        if (EXAM_GRADE_RANK[event.grade] > EXAM_GRADE_RANK[bestPossible]) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '每日残局评级超出用杆对应上限',
          };
        }
        if (event.rewardChips !== undefined && event.rewardChips !== meta.rewardChips) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '每日残局奖励金额不合法',
          };
        }
      }
      return { ok: true };
    }

    case 'tour_match': {
      const ev = getTourEvent(event.eventId);
      if (event.variant !== ev.variant) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_progress_event',
          message: '巡回赛玩法与赛事定义不匹配',
        };
      }
      if (!event.won) {
        if (
          (event.prizeChips !== undefined && event.prizeChips > 0) ||
          (event.meritGain !== undefined && event.meritGain > 0) ||
          event.wonTitle === true ||
          (event.trophyId !== undefined && event.trophyId !== null)
        ) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '败场不可领取胜场奖金、积分或奖杯',
          };
        }
      } else {
        const authPrize = ev.roundPrizes[event.round];
        const authMerit = ev.roundMerit[event.round];
        if (event.prizeChips !== undefined && event.prizeChips !== authPrize) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '巡回赛奖金金额与权威配置不符',
          };
        }
        if (event.meritGain !== undefined && event.meritGain !== authMerit) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '巡回赛积分与权威配置不符',
          };
        }
        if (event.wonTitle === true && event.round !== 2) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '非决赛轮不可授予冠军头衔',
          };
        }
        if (
          event.trophyId !== undefined &&
          event.trophyId !== null &&
          (event.round !== 2 || event.trophyId !== ev.trophyId)
        ) {
          return {
            ok: false,
            status: 400,
            error: 'invalid_reward',
            message: '奖杯与赛事或轮次不匹配',
          };
        }
      }
      if (profile.economy.orderOfMerit < ev.minOrderOfMerit) {
        return {
          ok: false,
          status: 403,
          error: 'insufficient_merit',
          message: `需要至少 ${ev.minOrderOfMerit} 奖金积分方可参与「${ev.title}」`,
        };
      }
      const active = profile.economy.activeTour ?? null;
      if (!active || active.eventId !== event.eventId) {
        return {
          ok: false,
          status: 403,
          error: 'tour_not_entered',
          message: `尚未完成「${ev.title}」报名缴费`,
        };
      }
      if (active.nextRound !== event.round) {
        return {
          ok: false,
          status: 403,
          error: 'invalid_tour_round',
          message: `当前巡回赛应进行第 ${active.nextRound + 1} 轮`,
        };
      }
      return { ok: true };
    }

    case 'economy_tx': {
      switch (event.action) {
        case 'buy_item': {
          if (event.amount !== undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '商店购买不可自定义金额',
            };
          }
          const itemKey = event.itemKey;
          const price = itemKey !== undefined ? SHOP_PRICES[itemKey] : undefined;
          if (itemKey === undefined || price === undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_progress_event',
              message: '未知商品编号',
            };
          }
          if (profile.economy.ownedItems.includes(itemKey)) {
            return {
              ok: false,
              status: 409,
              error: 'already_owned',
              message: '已拥有该装备',
            };
          }
          if (profile.economy.chips < price) {
            return {
              ok: false,
              status: 409,
              error: 'insufficient_chips',
              message: `筹码不足，购买需要 ${price} 筹码`,
            };
          }
          return { ok: true };
        }

        case 'tour_buy_in': {
          if (!event.eventId || !isTourEventId(event.eventId)) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_progress_event',
              message: '缺少有效的巡回赛赛事编号',
            };
          }
          const ev = getTourEvent(event.eventId);
          if (event.amount !== undefined && event.amount !== ev.buyIn) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '报名费金额与权威赛事配置不符',
            };
          }
          if (profile.economy.orderOfMerit < ev.minOrderOfMerit) {
            return {
              ok: false,
              status: 403,
              error: 'insufficient_merit',
              message: `需要至少 ${ev.minOrderOfMerit} 奖金积分方可报名「${ev.title}」`,
            };
          }
          if (profile.economy.chips < ev.buyIn) {
            return {
              ok: false,
              status: 409,
              error: 'insufficient_chips',
              message: `筹码不足，报名「${ev.title}」需要 ${ev.buyIn} 筹码`,
            };
          }
          return { ok: true };
        }

        case 'chalk_refill': {
          if (event.amount !== undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '巧粉补充费用由服务端权威固定，禁止自定义金额',
            };
          }
          if (profile.economy.chips < CHALK_REFILL_COST) {
            return {
              ok: false,
              status: 409,
              error: 'insufficient_chips',
              message: `筹码不足，补充巧粉需要 ${CHALK_REFILL_COST} 筹码`,
            };
          }
          return { ok: true };
        }

        case 'tip_reshape': {
          if (event.amount !== undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '皮头修整费用由服务端权威固定，禁止自定义金额',
            };
          }
          if (profile.economy.chips < TIP_RESHAPE_COST) {
            return {
              ok: false,
              status: 409,
              error: 'insufficient_chips',
              message: `筹码不足，修整皮头需要 ${TIP_RESHAPE_COST} 筹码`,
            };
          }
          return { ok: true };
        }

        case 'club_stipend': {
          if (event.amount !== undefined) {
            return {
              ok: false,
              status: 400,
              error: 'invalid_amount',
              message: '球房补贴金额由服务端固定',
            };
          }
          return { ok: true };
        }
      }
      return {
        ok: false,
        status: 400,
        error: 'invalid_progress_event',
        message: '未知经济交易类型',
      };
    }

    case 'etiquette': {
      if (event.mode === 'tour') {
        const active = profile.economy.activeTour ?? null;
        if (!active || getTourEvent(active.eventId).variant !== event.variant) {
          return {
            ok: false,
            status: 403,
            error: 'tour_not_entered',
            message: '尚未报名当前巡回赛，无法记录礼仪事件',
          };
        }
      }
      return { ok: true };
    }

    default:
      return { ok: true };
  }
}

export function tryApplyProgressEvent(
  profile: UserProfile,
  event: ProgressEvent,
  now: number = Date.now(),
): ProgressTryApplyResult {
  if (profile.recentRecordIds.includes(event.recordId)) {
    return {
      ok: true,
      result: {
        profile,
        unlocks: computeUnlockSnapshot(profile),
        newlyUnlocked: emptyNewlyUnlocked(),
        ratingDelta: 0,
        duplicate: true,
      },
    };
  }

  const validation = validateProgressEventForProfile(profile, event);
  if (!validation.ok) return validation;

  const beforeUnlocks = computeUnlockSnapshot(profile);
  const chipsBefore = profile.economy.chips;
  const trophiesBefore = new Set<TrophyId>(profile.economy.trophies);

  const isNonOfficialShot = event.kind === 'shot' && !isOfficialShotMode(event.mode);
  const recordVariant = !(isNonOfficialShot && event.mode !== 'practice');
  const nextVariants =
    recordVariant && !profile.stats.variantsPlayed.includes(event.variant)
      ? [...profile.stats.variantsPlayed, event.variant]
      : profile.stats.variantsPlayed.slice();

  const nextStats: UserStats = {
    ...profile.stats,
    variantsPlayed: nextVariants,
    ratings: cloneRatingBook(profile.stats.ratings),
  };
  const nextEconomy = cloneEconomy(profile.economy);
  const nextSportsmanship: SportsmanshipState = { ...profile.sportsmanship };
  const nextRecentRecordIds = [...profile.recentRecordIds, event.recordId].slice(-MAX_RECENT_RECORD_IDS);

  if (isNonOfficialShot) {
    if (event.mode === 'practice') {
      nextStats.practiceShots += 1;
    }
    const nextProfile: UserProfile = {
      schemaVersion: PROFILE_SCHEMA_VERSION,
      key: profile.key,
      username: profile.username,
      createdAt: profile.createdAt,
      updatedAt: now,
      stats: nextStats,
      economy: nextEconomy,
      unlockedAchievements: { ...profile.unlockedAchievements },
      achievementTiers: { ...profile.achievementTiers },
      loadout: { ...profile.loadout },
      sportsmanship: nextSportsmanship,
      recentRecordIds: nextRecentRecordIds,
    };
    return {
      ok: true,
      result: {
        profile: nextProfile,
        unlocks: computeUnlockSnapshot(nextProfile),
        newlyUnlocked: emptyNewlyUnlocked(),
        ratingDelta: 0,
        duplicate: false,
      },
    };
  }

  let ratingDelta = 0;

  switch (event.kind) {
    case 'shot': {
      nextStats.totalShots += 1;
      nextStats.totalPots += event.pots;
      nextStats.bestSnookerBreak = Math.max(nextStats.bestSnookerBreak, event.snookerBreak);
      nextStats.bestPotStreak = Math.max(nextStats.bestPotStreak, event.potStreak);

      nextEconomy.chalkCondition = Math.max(0, nextEconomy.chalkCondition - 2);
      nextEconomy.tipHealth = Math.max(0, nextEconomy.tipHealth - 1);

      const tagSet = new Set<ShotTag>(event.tags ?? []);
      if (event.bigGold || tagSet.has('big_gold')) nextStats.bigGolds += 1;
      if (event.smallGold || tagSet.has('small_gold')) nextStats.smallGolds += 1;
      if (event.goldenBreak || tagSet.has('golden_break')) nextStats.goldenBreaks += 1;
      if (event.respotBlackWin || tagSet.has('respot_black_win')) nextStats.respotBlackWins += 1;
      if (event.totalClearance || tagSet.has('total_clearance')) nextStats.totalClearances += 1;
      if (event.comebackSnookers || tagSet.has('comeback_snookers')) nextStats.comebackSnookerWins += 1;

      if (tagSet.has('century_break')) nextStats.centuries += 1;
      if (tagSet.has('maximum_147')) nextStats.maximum147s += 1;
      if (tagSet.has('bank_shot')) nextStats.bankPots += 1;
      if (tagSet.has('plant_combo')) nextStats.plantPots += 1;
      if (tagSet.has('thin_cut')) nextStats.thinCutPots += 1;
      if (tagSet.has('kick_escape')) nextStats.kickEscapes += 1;
      if (tagSet.has('snooker_laid')) nextStats.snookersLaid += 1;
      if (tagSet.has('snooker_escaped')) nextStats.snookersEscaped += 1;
      if (tagSet.has('power_screw')) nextStats.powerScrews += 1;
      if (tagSet.has('free_ball_pot')) nextStats.freeBallPots += 1;

      if (event.longPotMade || tagSet.has('long_pot')) {
        nextStats.longPotsMade += 1;
        nextStats.longPotAttempts += 1;
      } else if (event.longPotAttempt) {
        nextStats.longPotAttempts += 1;
      }

      if (event.safetySuccess || tagSet.has('safety_success')) {
        nextStats.safetySuccesses += 1;
        nextStats.safetyAttempts += 1;
      } else if (event.safetyAttempt) {
        nextStats.safetyAttempts += 1;
      }

      if (event.tpaMade !== undefined) nextStats.tpaMade += event.tpaMade;
      if (event.tpaErrors !== undefined) nextStats.tpaErrors += event.tpaErrors;
      break;
    }

    case 'frame': {
      if (event.won) {
        nextStats.framesWon += 1;
        if (event.cleanFrame) nextStats.cleanFramesWon += 1;
      } else {
        nextStats.framesLost += 1;
      }
      if (event.bigGold) nextStats.bigGolds += 1;
      if (event.smallGold) nextStats.smallGolds += 1;
      if (event.goldenBreak) nextStats.goldenBreaks += 1;
      if (event.respotBlackWin) nextStats.respotBlackWins += 1;
      if (event.totalClearance) nextStats.totalClearances += 1;
      if (event.comebackSnookers) nextStats.comebackSnookerWins += 1;
      break;
    }

    case 'match': {
      nextStats.matchesPlayed += 1;
      if (event.won) {
        nextStats.wins += 1;
        nextStats.currentWinStreak += 1;
        nextStats.bestWinStreak = Math.max(nextStats.bestWinStreak, nextStats.currentWinStreak);
        if (event.mode === 'ai') {
          nextStats.aiWins += 1;
          if (event.aiDifficulty === 'pro') nextStats.proAiWins += 1;
        } else {
          nextStats.onlineWins += 1;
        }
        if (event.tableTier === 'pro') nextStats.proTableWins += 1;
      } else {
        nextStats.losses += 1;
        nextStats.currentWinStreak = 0;
        if (event.mode === 'ai') {
          nextStats.aiLosses += 1;
        } else {
          nextStats.onlineLosses += 1;
        }
      }

      if (event.framesWon !== undefined) nextStats.framesWon += event.framesWon;
      if (event.framesLost !== undefined) nextStats.framesLost += event.framesLost;
      if (event.bestSnookerBreak !== undefined) {
        nextStats.bestSnookerBreak = Math.max(nextStats.bestSnookerBreak, event.bestSnookerBreak);
      }
      if (event.bestPotStreak !== undefined) {
        nextStats.bestPotStreak = Math.max(nextStats.bestPotStreak, event.bestPotStreak);
      }
      if (event.totalPots !== undefined) nextStats.totalPots += event.totalPots;
      if (event.totalShots !== undefined) nextStats.totalShots += event.totalShots;
      if (event.cleanFramesWon !== undefined) nextStats.cleanFramesWon += event.cleanFramesWon;
      if (event.bigGolds !== undefined) nextStats.bigGolds += event.bigGolds;
      if (event.smallGolds !== undefined) nextStats.smallGolds += event.smallGolds;
      if (event.goldenBreaks !== undefined) nextStats.goldenBreaks += event.goldenBreaks;
      if (event.matchTpa !== undefined) {
        nextStats.bestMatchTpa = Math.max(nextStats.bestMatchTpa, normalizeTpaPermille(event.matchTpa));
      }

      const isAi = event.mode === 'ai';
      const opponentRating =
        event.opponentRating ?? (isAi && event.aiDifficulty ? AI_TIER_RATING[event.aiDifficulty] : INITIAL_RATING);
      const side = isAi ? nextStats.ratings.ai : nextStats.ratings.online;
      const update = computeRatingUpdate(side[event.variant], opponentRating, event.won, isAi);
      side[event.variant] = update.next;
      ratingDelta = update.delta;
      nextStats.rating = Math.max(MIN_RATING, nextStats.rating + ratingDelta);
      Object.assign(nextSportsmanship, applyCleanMatchSportsmanship(nextSportsmanship, Boolean(event.hadFlukeSnub)));
      break;
    }

    case 'exam': {
      const authGrade = gradeExamScore(event.examId, event.score);
      const prev = nextEconomy.examBest[event.examId];
      const prevGrade: ExamGrade = prev?.bestGrade ?? 'none';
      const bestGrade: ExamGrade = EXAM_GRADE_RANK[authGrade] >= EXAM_GRADE_RANK[prevGrade] ? authGrade : prevGrade;
      nextEconomy.examBest[event.examId] = {
        bestScore: Math.max(prev?.bestScore ?? 0, event.score),
        bestGrade,
        attempts: (prev?.attempts ?? 0) + 1,
        updatedAt: now,
      };
      const prevReward = examGradeReward(event.examId, prevGrade);
      const newReward = examGradeReward(event.examId, bestGrade);
      const gain = Math.max(0, newReward - prevReward);
      if (gain > 0) {
        nextEconomy.chips += gain;
        nextEconomy.lifetimeEarned += gain;
      }
      break;
    }

    case 'ghost': {
      nextStats.bestGhostStreak = Math.max(nextStats.bestGhostStreak, event.bestStreak);
      if (event.won) {
        nextStats.ghostWins += 1;
        nextEconomy.ghostWinsById[event.ghostId] = (nextEconomy.ghostWinsById[event.ghostId] ?? 0) + 1;
        if (event.tableTier === 'pro') nextStats.proTableWins += 1;
        const reward = getGhostDef(event.ghostId).rewardChipsPerWin;
        nextEconomy.chips += reward;
        nextEconomy.lifetimeEarned += reward;
      }
      break;
    }

    case 'daily': {
      const meta = getDailyChallengeMeta(event.dateKey);
      const prev = nextEconomy.dailyHistory[event.dateKey];
      const firstClear = event.cleared && !prev?.cleared;
      if (firstClear) {
        nextStats.dailyClears += 1;
        const reward = meta.rewardChips;
        if (reward > 0) {
          nextEconomy.chips += reward;
          nextEconomy.lifetimeEarned += reward;
        }
      }
      const prevBestGrade: ExamGrade = prev?.grade ?? 'none';
      const bestGrade = EXAM_GRADE_RANK[event.grade] >= EXAM_GRADE_RANK[prevBestGrade] ? event.grade : prevBestGrade;
      nextEconomy.dailyHistory[event.dateKey] = {
        shotsTaken:
          prev && prev.cleared
            ? event.cleared
              ? Math.min(prev.shotsTaken, event.shotsTaken)
              : prev.shotsTaken
            : event.shotsTaken,
        grade: bestGrade,
        cleared: Boolean(prev?.cleared || event.cleared),
        completedAt: prev?.cleared ? prev.completedAt : now,
      };
      break;
    }

    case 'tour_match': {
      const ev = getTourEvent(event.eventId);
      const opp = ev.opponents[event.round];
      const aiDifficulty = opp.difficulty;
      const opponentRating = opp.rating;
      const tableTier = ev.tableTier;

      nextStats.matchesPlayed += 1;
      if (event.won) {
        nextStats.wins += 1;
        nextStats.aiWins += 1;
        nextStats.currentWinStreak += 1;
        nextStats.bestWinStreak = Math.max(nextStats.bestWinStreak, nextStats.currentWinStreak);
        if (aiDifficulty === 'pro') nextStats.proAiWins += 1;
        if (tableTier === 'pro') nextStats.proTableWins += 1;

        const prize = Math.round(ev.roundPrizes[event.round] * sportsmanshipRewardMultiplier(nextSportsmanship));
        const merit = ev.roundMerit[event.round];
        if (prize > 0) {
          nextEconomy.chips += prize;
          nextEconomy.lifetimeEarned += prize;
        }
        if (merit > 0) {
          nextEconomy.orderOfMerit += merit;
        }

        if (event.round === 2) {
          nextStats.tourTitles += 1;
          if (!nextEconomy.trophies.includes(ev.trophyId)) {
            nextEconomy.trophies.push(ev.trophyId);
          }
          nextEconomy.activeTour = null;
        } else {
          nextEconomy.activeTour = {
            eventId: ev.id,
            nextRound: (event.round + 1) as 0 | 1 | 2,
            enteredAt: nextEconomy.activeTour?.enteredAt ?? now,
          };
        }
      } else {
        nextStats.losses += 1;
        nextStats.aiLosses += 1;
        nextStats.currentWinStreak = 0;
        nextEconomy.activeTour = null;
      }

      const update = computeRatingUpdate(nextStats.ratings.ai[ev.variant], opponentRating, event.won, true);
      nextStats.ratings.ai[ev.variant] = update.next;
      ratingDelta = update.delta;
      nextStats.rating = Math.max(MIN_RATING, nextStats.rating + ratingDelta);
      Object.assign(nextSportsmanship, applyCleanMatchSportsmanship(nextSportsmanship, Boolean(event.hadFlukeSnub)));
      break;
    }

    case 'etiquette': {
      const updated = applyEtiquetteOutcome(nextSportsmanship, event.outcome);
      Object.assign(nextSportsmanship, updated.next);
      break;
    }

    case 'economy_tx': {
      switch (event.action) {
        case 'buy_item': {
          const itemKey = event.itemKey!;
          const price = SHOP_PRICES[itemKey];
          nextEconomy.chips -= price;
          nextEconomy.lifetimeSpent += price;
          nextEconomy.ownedItems.push(itemKey);
          break;
        }
        case 'tour_buy_in': {
          const ev = getTourEvent(event.eventId!);
          nextEconomy.chips -= ev.buyIn;
          nextEconomy.lifetimeSpent += ev.buyIn;
          nextEconomy.activeTour = {
            eventId: ev.id,
            nextRound: 0,
            enteredAt: now,
          };
          break;
        }
        case 'chalk_refill': {
          nextEconomy.chips -= CHALK_REFILL_COST;
          nextEconomy.lifetimeSpent += CHALK_REFILL_COST;
          nextEconomy.chalkCondition = 100;
          break;
        }
        case 'tip_reshape': {
          nextEconomy.chips -= TIP_RESHAPE_COST;
          nextEconomy.lifetimeSpent += TIP_RESHAPE_COST;
          nextEconomy.tipHealth = 100;
          break;
        }
        case 'club_stipend': {
          if (nextEconomy.chips < FREE_CLUB_STIPEND_FLOOR) {
            const topUp = FREE_CLUB_STIPEND_FLOOR - nextEconomy.chips;
            nextEconomy.chips = FREE_CLUB_STIPEND_FLOOR;
            nextEconomy.lifetimeEarned += topUp;
          }
          break;
        }
      }
      break;
    }
  }

  const nextUnlockedAchievements: Partial<Record<AchievementId, number>> = {
    ...profile.unlockedAchievements,
  };
  const nextAchievementTiers: Partial<Record<AchievementId, AchievementTierName>> = {
    ...profile.achievementTiers,
  };

  for (const def of ACHIEVEMENTS) {
    const prevRecordedAt = nextUnlockedAchievements[def.id];
    const prevTier: AchievementTierName =
      nextAchievementTiers[def.id] ??
      (typeof prevRecordedAt === 'number' ? (def.singleTier ? 'gold' : 'bronze') : 'none');
    const computedTier = evaluateAchievementTier(def, nextStats, nextEconomy);
    if (ACHIEVEMENT_TIER_RANK[computedTier] > ACHIEVEMENT_TIER_RANK[prevTier]) {
      if (prevRecordedAt === undefined) {
        nextUnlockedAchievements[def.id] = now;
      }
      nextAchievementTiers[def.id] = computedTier;
      const reward = Math.round(
        computeTierRewardDelta(def, prevTier, computedTier) * sportsmanshipRewardMultiplier(nextSportsmanship),
      );
      if (reward > 0) {
        nextEconomy.chips += reward;
        nextEconomy.lifetimeEarned += reward;
      }
    }
  }

  const nextProfile: UserProfile = {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    key: profile.key,
    username: profile.username,
    createdAt: profile.createdAt,
    updatedAt: now,
    stats: nextStats,
    economy: nextEconomy,
    unlockedAchievements: nextUnlockedAchievements,
    achievementTiers: nextAchievementTiers,
    loadout: { ...profile.loadout },
    sportsmanship: nextSportsmanship,
    recentRecordIds: nextRecentRecordIds,
  };

  const afterUnlocks = computeUnlockSnapshot(nextProfile);
  const newlyUnlocked = diffUnlockSnapshots(beforeUnlocks, afterUnlocks);
  newlyUnlocked.trophies = nextEconomy.trophies.filter((t) => !trophiesBefore.has(t));
  newlyUnlocked.chipsDelta = nextEconomy.chips - chipsBefore;

  return {
    ok: true,
    result: {
      profile: nextProfile,
      unlocks: afterUnlocks,
      newlyUnlocked,
      ratingDelta,
      duplicate: false,
    },
  };
}

export function applyProgressEvent(
  profile: UserProfile,
  event: ProgressEvent,
  now: number = Date.now(),
): ProgressApplyResult {
  const applied = tryApplyProgressEvent(profile, event, now);
  if (applied.ok) return applied.result;
  return {
    profile,
    unlocks: computeUnlockSnapshot(profile),
    newlyUnlocked: emptyNewlyUnlocked(),
    ratingDelta: 0,
    duplicate: false,
  };
}
