import * as THREE from 'three';

import { isCigaretteBrandId } from '../../../shared/cigarettes.ts';
import {
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
  isSetupMode,
  isTableTierId,
} from '../../../shared/equipment.ts';
import type { SetupMode, TableTierId } from '../../../shared/equipment.ts';
import type { ExamGrade } from '../../../shared/modes.ts';
import { DEFAULT_LOADOUT, isCueStyleId, isHandGestureId } from '../../../shared/progression.ts';
import type { RoomError } from '../../../shared/protocol.ts';
import type { ChaseOutcomeKind, FoulReason } from '../../../shared/rules.ts';
import type { ShotClockSec } from '../../../shared/shotClock.ts';
import type { ShotTag } from '../../../shared/telemetry.ts';
import type { GameVariant } from '../../../shared/variants.ts';
import { QUALITY, detectRecommendedQuality } from '../../render/engine.ts';
import type { QualityName } from '../../render/engine.ts';
import { mergeNewlyUnlocked } from '../account.ts';
import { BRIDGE_POSTURES, parseBridgeAccessory } from '../../../shared/bridge.ts';
import type { BridgePosture } from '../../../shared/bridge.ts';
import type { PointerSample } from '../touchInput.ts';
import { DEFAULT_SETTINGS, isAiDisruptionLevel } from '../types.ts';
import type { MatchEndSummary, Settings } from '../types.ts';

const SETTINGS_KEY = 'snooker_settings_v1';

export type OnlineStartRequest =
  | {
      kind: 'create';
      bestOf: number;
      variant?: GameVariant;
      playerCount?: number;
      tableTier?: TableTierId;
      setupMode?: SetupMode;
      handicap?: boolean;
      shotClockSec?: ShotClockSec;
    }
  | { kind: 'join'; code: string }
  | { kind: 'spectate'; code: string }
  | { kind: 'rejoin'; code: string; token: string };

export interface AppUrlParams {
  readonly quality: QualityName | null;
  readonly initialJoinCode: string;
  readonly initialPreferWatch: boolean;
}

export const BRIDGE_POSTURE_CODE = new Map<BridgePosture, number>(
  BRIDGE_POSTURES.map((meta, index) => [meta.id, index]),
);

export const FOUL_TEXT_ZH: Record<FoulReason, string> = {
  inOff: '母球落袋 (In-Off)',
  cueOff: '母球飞离球台',
  noHit: '未击中任何目标球',
  wrongBall: '首撞非目标球',
  wrongPot: '误进非目标球',
  jump: '非法跳球犯规',
  push: '推杆犯规 (Push Shot)',
  offTable: '目标球飞离球台',
  freeBallSnooker: '自由球后不得做斯诺克',
  threeMisses: '连续三次无遮挡空杆判负',
  noRail: '击球后无球碰库',
  breakFoul: '开球未满足碰库/进球要求',
  early8: '提前击落 8 号黑球判负',
  scratchOn8: '击打 8 号黑球犯规判负',
  threeFouls: '连续三次犯规判负',
  shotClock: '出杆超时犯规',
};

export const CHASE_TITLE_ZH: Record<ChaseOutcomeKind, string> = {
  bigGold: 'BIG GOLD · 大金清台',
  goldenBall: 'GOLDEN BALL · 开球黄金球',
  smallGold: 'SMALL GOLD · 小金接清',
  standard: 'RACK WON · 普胜',
  threeFouls: '3 FOULS · 三连犯判胜',
};

export const ERROR_TEXT_ZH: Record<RoomError | 'disconnected', string> = {
  noRoom: '房间不存在或已关闭',
  full: '房间人数已满',
  bad: '指令格式无效',
  version: '客户端版本不匹配，请刷新页面',
  disconnected: '联机连接已断开',
};

export const EXAM_GRADE_ZH: Record<ExamGrade, string> = {
  none: '未通过',
  bronze: '铜牌认证',
  silver: '银牌认证',
  gold: '金牌认证',
  master: '大师认证',
};

export const TAG_CALLOUT_PRIORITY: readonly ShotTag[] = [
  'maximum_147',
  'century_break',
  'golden_break',
  'big_gold',
  'small_gold',
  'respot_black_win',
  'comeback_snookers',
  'bank_shot',
  'plant_combo',
  'kick_escape',
  'snooker_laid',
  'power_screw',
  'thin_cut',
  'long_pot',
  'free_ball_pot',
];

export function parseAppUrlParams(search: string = location.search): AppUrlParams {
  const params = new URLSearchParams(search);
  const rawQuality = params.get('q');
  const quality: QualityName | null = rawQuality && rawQuality in QUALITY ? (rawQuality as QualityName) : null;
  const watchParam = (params.get('watch') ?? '').trim().toUpperCase().slice(0, 5);
  const roomParam = (params.get('room') ?? '').trim().toUpperCase().slice(0, 5);
  return {
    quality,
    initialJoinCode: watchParam || roomParam,
    initialPreferWatch: watchParam.length > 0,
  };
}

export function resolveInitialQuality(
  settings: Settings,
  qParam: QualityName | null,
): { quality: QualityName; qualityLocked: boolean } {
  if (qParam && qParam in QUALITY) {
    return { quality: qParam, qualityLocked: true };
  }
  if (settings.qualityManual === true) {
    return { quality: settings.quality, qualityLocked: true };
  }
  return { quality: detectRecommendedQuality(), qualityLocked: false };
}

export function applyDefaultLoadoutToSettings(settings: Settings): Settings {
  return {
    ...settings,
    cueStyle: DEFAULT_LOADOUT.cueStyle,
    breakCue: DEFAULT_LOADOUT.breakCue,
    tipId: DEFAULT_LOADOUT.tipId,
    chalkId: DEFAULT_LOADOUT.chalkId,
    restStyle: DEFAULT_LOADOUT.restStyle,
    clothStyle: DEFAULT_LOADOUT.clothStyle,
    handGesture: DEFAULT_LOADOUT.handGesture,
    bridgeAccessory: DEFAULT_LOADOUT.bridgeAccessory,
    cigaretteId: DEFAULT_LOADOUT.cigaretteId ?? DEFAULT_SETTINGS.cigaretteId,
  };
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      quality: parsed.quality && parsed.quality in QUALITY ? parsed.quality : DEFAULT_SETTINGS.quality,
      qualityManual: parsed.qualityManual === true ? true : undefined,
      bridgeAccessory: parseBridgeAccessory(parsed.bridgeAccessory, DEFAULT_SETTINGS.bridgeAccessory),
      cueStyle: isCueStyleId(parsed.cueStyle) ? parsed.cueStyle : DEFAULT_SETTINGS.cueStyle,
      breakCue: isBreakCueId(parsed.breakCue) ? parsed.breakCue : DEFAULT_SETTINGS.breakCue,
      tipId: isCueTipId(parsed.tipId) ? parsed.tipId : DEFAULT_SETTINGS.tipId,
      chalkId: isChalkBrandId(parsed.chalkId) ? parsed.chalkId : DEFAULT_SETTINGS.chalkId,
      restStyle: isRestStyleId(parsed.restStyle) ? parsed.restStyle : DEFAULT_SETTINGS.restStyle,
      clothStyle: isClothStyleId(parsed.clothStyle) ? parsed.clothStyle : DEFAULT_SETTINGS.clothStyle,
      tableTier: isTableTierId(parsed.tableTier) ? parsed.tableTier : DEFAULT_SETTINGS.tableTier,
      setupMode: isSetupMode(parsed.setupMode) ? parsed.setupMode : DEFAULT_SETTINGS.setupMode,
      handGesture: isHandGestureId(parsed.handGesture) ? parsed.handGesture : DEFAULT_SETTINGS.handGesture,
      cigaretteId: isCigaretteBrandId(parsed.cigaretteId) ? parsed.cigaretteId : DEFAULT_SETTINGS.cigaretteId,
      volume: typeof parsed.volume === 'number' ? THREE.MathUtils.clamp(parsed.volume, 0, 1) : DEFAULT_SETTINGS.volume,
      ambience: typeof parsed.ambience === 'boolean' ? parsed.ambience : DEFAULT_SETTINGS.ambience,
      autoChalk: typeof parsed.autoChalk === 'boolean' ? parsed.autoChalk : DEFAULT_SETTINGS.autoChalk,
      muteOpponentEmotes:
        typeof parsed.muteOpponentEmotes === 'boolean'
          ? parsed.muteOpponentEmotes
          : DEFAULT_SETTINGS.muteOpponentEmotes,
      aiDisruptionLevel: isAiDisruptionLevel(parsed.aiDisruptionLevel)
        ? parsed.aiDisruptionLevel
        : DEFAULT_SETTINGS.aiDisruptionLevel,
      sensitivity:
        typeof parsed.sensitivity === 'number'
          ? THREE.MathUtils.clamp(parsed.sensitivity, 0.4, 2)
          : DEFAULT_SETTINGS.sensitivity,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    return;
  }
}

export function toPointerSample(ev: PointerEvent): PointerSample {
  return {
    pointerId: ev.pointerId,
    pointerType: ev.pointerType,
    button: ev.button,
    clientX: ev.clientX,
    clientY: ev.clientY,
    altKey: ev.altKey,
  };
}

export function mergeMatchSummary(prev: MatchEndSummary | null, next: MatchEndSummary): MatchEndSummary {
  if (!prev) return next;
  return {
    ratingDelta: prev.ratingDelta + next.ratingDelta,
    newRating: next.newRating ?? prev.newRating,
    newlyUnlocked: mergeNewlyUnlocked(prev.newlyUnlocked, next.newlyUnlocked),
    telemetry: next.telemetry ?? prev.telemetry,
  };
}
