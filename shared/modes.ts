import {
  BLACK, BLUE, BROWN, CUE, GREEN, PINK, RED_FIRST, RED_LAST, SPOTS, YELLOW,
} from './constants.ts';
import type { TableTierId } from './equipment.ts';
import { makeRng, newFrame } from './rules.ts';
import type { GameState } from './rules.ts';
import type { ShotTelemetry } from './telemetry.ts';
import { getVariant } from './variants.ts';
import type { GameVariant } from './variants.ts';

// ─── 1. PAT / BU Playing Ability Exams ───────────────────────────────────────────────────────────

export const EXAM_IDS = [
  'bu_straight_stop',
  'bu_draw_follow',
  'snooker_lineup_exam',
  'snooker_colours_exam',
  'pool_cut_rail_exam',
  'snooker_escape_exam',
] as const;

export type ExamId = (typeof EXAM_IDS)[number];

export type ExamGrade = 'none' | 'bronze' | 'silver' | 'gold' | 'master';

export const EXAM_GRADE_RANK: Readonly<Record<ExamGrade, number>> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  master: 4,
};

export interface ExamDrillStep {
  readonly state: GameState;
  readonly goalText: string;
  readonly kind: 'pot_zone' | 'visit_break' | 'colours_clear' | 'escape';
  readonly targetZone?: { readonly x: number; readonly z: number; readonly r: number };
  readonly maxPoints: number;
}

export interface ExamDef {
  readonly id: ExamId;
  readonly title: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly variant: GameVariant;
  readonly tableTier: TableTierId;
  readonly totalSteps: number;
  readonly thresholds: {
    readonly bronze: number;
    readonly silver: number;
    readonly gold: number;
    readonly master: number;
  };
  readonly rewardChips: {
    readonly bronze: number;
    readonly silver: number;
    readonly gold: number;
    readonly master: number;
  };
}

export const EXAM_DEFS: Readonly<Record<ExamId, ExamDef>> = {
  bu_straight_stop: {
    id: 'bu_straight_stop',
    title: 'BU 定杆直球考级',
    shortLabel: '定杆直球',
    subtitle: '5 级递进距离直球定杆考核，检验出杆平直度与停球控点',
    variant: 'chinese8',
    tableTier: 'tour',
    totalSteps: 5,
    thresholds: { bronze: 40, silver: 60, gold: 80, master: 92 },
    rewardChips: { bronze: 80, silver: 150, gold: 260, master: 420 },
  },
  bu_draw_follow: {
    id: 'bu_draw_follow',
    title: 'BU 推拉走位考级',
    shortLabel: '推拉走位',
    subtitle: '高低杆发力与走位落点控制，覆盖推杆前冲与强力低杆回拉',
    variant: 'chinese8',
    tableTier: 'tour',
    totalSteps: 5,
    thresholds: { bronze: 40, silver: 60, gold: 80, master: 92 },
    rewardChips: { bronze: 90, silver: 170, gold: 280, master: 450 },
  },
  snooker_lineup_exam: {
    id: 'snooker_lineup_exam',
    title: 'PAT 一字蛇彩考级',
    shortLabel: '蛇彩单杆',
    subtitle: '经典 15 红一字蛇彩排局，一杆连续得分冲刺破百满分',
    variant: 'snooker',
    tableTier: 'tour',
    totalSteps: 1,
    thresholds: { bronze: 25, silver: 45, gold: 70, master: 95 },
    rewardChips: { bronze: 100, silver: 200, gold: 350, master: 600 },
  },
  snooker_colours_exam: {
    id: 'snooker_colours_exam',
    title: 'PAT 清彩球考级',
    shortLabel: '清彩考级',
    subtitle: '黄绿棕蓝粉黑六彩归位，一杆按序清台 27 分折算百分制',
    variant: 'snooker',
    tableTier: 'tour',
    totalSteps: 1,
    thresholds: { bronze: 33, silver: 55, gold: 80, master: 100 },
    rewardChips: { bronze: 90, silver: 180, gold: 320, master: 500 },
  },
  pool_cut_rail_exam: {
    id: 'pool_cut_rail_exam',
    title: 'BU 切球翻袋考级',
    shortLabel: '切球翻袋',
    subtitle: '大角度薄切、贴库攻球与借库翻袋 5 关专项准度测试',
    variant: 'chase9',
    tableTier: 'tour',
    totalSteps: 5,
    thresholds: { bronze: 40, silver: 60, gold: 80, master: 92 },
    rewardChips: { bronze: 100, silver: 190, gold: 320, master: 520 },
  },
  snooker_escape_exam: {
    id: 'snooker_escape_exam',
    title: '斯诺克借库解球考级',
    shortLabel: '借库解球',
    subtitle: '5 种典型斯诺克障碍困局，借库合法解球并争取反做防守',
    variant: 'snooker',
    tableTier: 'pro',
    totalSteps: 5,
    thresholds: { bronze: 40, silver: 60, gold: 80, master: 92 },
    rewardChips: { bronze: 110, silver: 210, gold: 360, master: 580 },
  },
};

export function isExamId(value: unknown): value is ExamId {
  return typeof value === 'string' && (EXAM_IDS as readonly string[]).includes(value);
}

export function getExamDef(id: ExamId): ExamDef {
  return EXAM_DEFS[id];
}

export function gradeExamScore(examId: ExamId, score: number): ExamGrade {
  const { thresholds } = getExamDef(examId);
  if (score >= thresholds.master) return 'master';
  if (score >= thresholds.gold) return 'gold';
  if (score >= thresholds.silver) return 'silver';
  if (score >= thresholds.bronze) return 'bronze';
  return 'none';
}

function cloneGameState(s: GameState): GameState {
  return {
    ...s,
    xz: s.xz.slice(),
    on: s.on.slice(),
    scores: s.scores.slice(),
    frames: s.frames.slice(),
    suits: s.suits.slice(),
    consecFouls: s.consecFouls.slice(),
    lastDeltas: s.lastDeltas.slice(),
  };
}

function createClearedState(variant: GameVariant, seed: number): GameState {
  const s = newFrame(seed, 0, [0, 0], 1, { variant, playerCount: 2 });
  s.on.fill(false);
  s.xz.fill(0);
  s.inHand = false;
  s.shotNo = 1;
  s.turn = 0;
  s.breaker = 0;
  if (variant === 'chinese8') {
    s.suits = ['solids', 'stripes'];
    s.scores = [6, 6];
  }
  return s;
}

function placeBall(s: GameState, ball: number, x: number, z: number): void {
  s.xz[ball * 2] = x;
  s.xz[ball * 2 + 1] = z;
  s.on[ball] = true;
}

function placeSnookerColoursOnSpots(s: GameState): void {
  for (let c = YELLOW; c <= BLACK; c++) {
    placeBall(s, c, SPOTS[c - YELLOW][0], SPOTS[c - YELLOW][1]);
  }
}

interface PotZoneLayout {
  readonly cue: readonly [number, number];
  readonly obj: readonly [number, number];
  readonly zone: { readonly x: number; readonly z: number; readonly r: number };
  readonly goalText: string;
}

const STRAIGHT_STOP_STEPS: readonly PotZoneLayout[] = [
  {
    cue: [0.3, 0.15],
    obj: [0.76, 0.38],
    zone: { x: 0.72, z: 0.36, r: 0.13 },
    goalText: '第 1 关（近台直球）：稳健打进 1 号球并将母球定在目标区内',
  },
  {
    cue: [0.0, 0.0],
    obj: [0.7, 0.35],
    zone: { x: 0.66, z: 0.33, r: 0.12 },
    goalText: '第 2 关（中近直球）：干净入袋并在击球点附近精准定杆停球',
  },
  {
    cue: [-0.28, -0.14],
    obj: [0.64, 0.32],
    zone: { x: 0.6, z: 0.3, r: 0.11 },
    goalText: '第 3 关（中台直球）：控制中低杆发力，进袋并刹停于定杆区',
  },
  {
    cue: [-0.56, -0.28],
    obj: [0.6, 0.3],
    zone: { x: 0.56, z: 0.28, r: 0.11 },
    goalText: '第 4 关（中远直球）：延伸运杆击进底袋并把母球定在圆圈内',
  },
  {
    cue: [-0.88, -0.44],
    obj: [0.54, 0.27],
    zone: { x: 0.5, z: 0.25, r: 0.1 },
    goalText: '第 5 关（全长台直球）：贯穿全场稳准入袋并定杆落于核心区',
  },
];

const DRAW_FOLLOW_STEPS: readonly PotZoneLayout[] = [
  {
    cue: [-0.1, -0.05],
    obj: [0.56, 0.28],
    zone: { x: 0.84, z: 0.42, r: 0.15 },
    goalText: '第 1 关（轻推走位）：高杆轻推打进 1 号球并让母球跟进至前区',
  },
  {
    cue: [-0.34, -0.17],
    obj: [0.42, 0.21],
    zone: { x: 0.88, z: 0.44, r: 0.15 },
    goalText: '第 2 关（深推控速）：高杆前冲进袋同时避免洗袋，停在角区附近',
  },
  {
    cue: [0.0, 0.0],
    obj: [0.62, 0.31],
    zone: { x: 0.2, z: 0.1, r: 0.15 },
    goalText: '第 3 关（短拉控制）：低杆柔和回拉，进袋后将母球退回中台区',
  },
  {
    cue: [-0.16, -0.08],
    obj: [0.62, 0.31],
    zone: { x: -0.18, z: -0.09, r: 0.16 },
    goalText: '第 4 关（中距拉杆）：干脆低杆穿透，进袋后拉回起始线后方',
  },
  {
    cue: [-0.24, -0.12],
    obj: [0.56, 0.28],
    zone: { x: -0.58, z: -0.29, r: 0.18 },
    goalText: '第 5 关（强力拉杆）：极限低杆发力回撤至开球线深度走位区',
  },
];

const CUT_RAIL_STEPS: readonly PotZoneLayout[] = [
  {
    cue: [-0.18, 0.26],
    obj: [0.62, 0.26],
    zone: { x: 0.25, z: -0.1, r: 0.2 },
    goalText: '第 1 关（中角切球）：45° 切入右上底袋并控制母球分离角走位',
  },
  {
    cue: [-0.2, 0.44],
    obj: [0.76, 0.26],
    zone: { x: 0.4, z: -0.15, r: 0.22 },
    goalText: '第 2 关（大角薄切）：完成 52° 以上极薄切球入袋获得技巧加分',
  },
  {
    cue: [-0.55, 0.48],
    obj: [0.64, 0.54],
    zone: { x: 0.1, z: 0.25, r: 0.22 },
    goalText: '第 3 关（贴库攻球）：顺库边精准切入底袋并让母球回到中台',
  },
  {
    cue: [-0.62, 0.16],
    obj: [0.0, -0.24],
    zone: { x: -0.25, z: 0.12, r: 0.24 },
    goalText: '第 4 关（中袋翻袋）：将 1 号球碰对库折射翻进上方中袋',
  },
  {
    cue: [-0.74, 0.22],
    obj: [0.3, -0.32],
    zone: { x: -0.2, z: 0.1, r: 0.24 },
    goalText: '第 5 关（斜角翻袋）：借下库反弹翻进右上底袋并稳控母球',
  },
];

interface EscapeStepLayout {
  readonly phase: 'reds' | 'colours';
  readonly nextColour: number;
  readonly cue: readonly [number, number];
  readonly balls: readonly (readonly [number, number, number])[];
  readonly goalText: string;
}

const SNOOKER_ESCAPE_STEPS: readonly EscapeStepLayout[] = [
  {
    phase: 'reds',
    nextColour: YELLOW,
    cue: [-1.35, 0.0],
    balls: [
      [BROWN, SPOTS[BROWN - YELLOW][0], SPOTS[BROWN - YELLOW][1]],
      [RED_FIRST, 0.35, 0.0],
    ],
    goalText: '第 1 关（棕球障碍）：借一库解到中台红球，无犯规并争取反做防守',
  },
  {
    phase: 'reds',
    nextColour: YELLOW,
    cue: [-1.3, 0.36],
    balls: [
      [YELLOW, SPOTS[0][0], SPOTS[0][1]],
      [RED_FIRST, 0.4, -0.1],
    ],
    goalText: '第 2 关（黄球贴障）：绕开开球区黄球，精准吃库触碰远台红球',
  },
  {
    phase: 'reds',
    nextColour: YELLOW,
    cue: [-0.42, 0.12],
    balls: [
      [BLUE, SPOTS[BLUE - YELLOW][0], SPOTS[BLUE - YELLOW][1]],
      [RED_FIRST, 1.12, -0.32],
    ],
    goalText: '第 3 关（蓝球中障）：绕过蓝球借边库解到黑球区红球',
  },
  {
    phase: 'colours',
    nextColour: YELLOW,
    cue: [1.62, -0.021],
    balls: [
      [YELLOW, SPOTS[0][0], SPOTS[0][1]],
      [GREEN, SPOTS[1][0], SPOTS[1][1]],
      [BROWN, SPOTS[2][0], SPOTS[2][1]],
      [BLUE, SPOTS[3][0], SPOTS[3][1]],
      [PINK, SPOTS[4][0], SPOTS[4][1]],
      [BLACK, SPOTS[5][0], SPOTS[5][1]],
    ],
    goalText: '第 4 关（黑球深障）：母球藏于黑球后方，远距离吃库解到开球区黄球',
  },
  {
    phase: 'reds',
    nextColour: YELLOW,
    cue: [1.12, 0.0],
    balls: [
      [PINK, SPOTS[PINK - YELLOW][0], SPOTS[PINK - YELLOW][1]],
      [BLUE, SPOTS[BLUE - YELLOW][0], SPOTS[BLUE - YELLOW][1]],
      [RED_FIRST, -1.28, 0.0],
    ],
    goalText: '第 5 关（双重彩障）：粉球与蓝球双层封锁，借长库化解开球区孤红',
  },
];

const LINEUP_RED_XS = [
  -0.86, -0.74, -0.62, -0.5, -0.38, -0.26, -0.14, 0.14, 0.26, 0.38, 0.5, 0.62, 0.74, 1.05, 1.18,
] as const;

export function createExamStep(examId: ExamId, stepIndex: number, seed = 1): ExamDrillStep {
  const def = getExamDef(examId);
  const idx = Math.max(0, Math.min(def.totalSteps - 1, Math.floor(stepIndex)));

  if (examId === 'bu_straight_stop') {
    const layout = STRAIGHT_STOP_STEPS[idx];
    const s = createClearedState('chinese8', seed + idx * 31);
    placeBall(s, CUE, layout.cue[0], layout.cue[1]);
    placeBall(s, 1, layout.obj[0], layout.obj[1]);
    return { state: s, goalText: layout.goalText, kind: 'pot_zone', targetZone: layout.zone, maxPoints: 20 };
  }

  if (examId === 'bu_draw_follow') {
    const layout = DRAW_FOLLOW_STEPS[idx];
    const s = createClearedState('chinese8', seed + idx * 37);
    placeBall(s, CUE, layout.cue[0], layout.cue[1]);
    placeBall(s, 1, layout.obj[0], layout.obj[1]);
    return { state: s, goalText: layout.goalText, kind: 'pot_zone', targetZone: layout.zone, maxPoints: 20 };
  }

  if (examId === 'pool_cut_rail_exam') {
    const layout = CUT_RAIL_STEPS[idx];
    const s = createClearedState('chase9', seed + idx * 41);
    placeBall(s, CUE, layout.cue[0], layout.cue[1]);
    placeBall(s, 1, layout.obj[0], layout.obj[1]);
    return { state: s, goalText: layout.goalText, kind: 'pot_zone', targetZone: layout.zone, maxPoints: 20 };
  }

  if (examId === 'snooker_lineup_exam') {
    const s = createClearedState('snooker', seed);
    placeSnookerColoursOnSpots(s);
    for (let i = RED_FIRST; i <= RED_LAST; i++) {
      placeBall(s, i, LINEUP_RED_XS[i - RED_FIRST], 0);
    }
    placeBall(s, CUE, -0.26, 0.28);
    s.phase = 'reds';
    s.onColour = false;
    s.nextColour = YELLOW;
    return {
      state: s,
      goalText: '经典一字蛇彩：单杆连续得分，越高越接近满分 100',
      kind: 'visit_break',
      maxPoints: 100,
    };
  }

  if (examId === 'snooker_colours_exam') {
    const s = createClearedState('snooker', seed);
    placeSnookerColoursOnSpots(s);
    s.phase = 'colours';
    s.onColour = false;
    s.nextColour = YELLOW;
    s.inHand = true;
    s.inHandZone = 'd';
    s.on[CUE] = false;
    // Start opponent at 20 so potting Pink (reaching 20-20) never ends the frame before Black.
    s.scores = [0, 20];
    return {
      state: s,
      goalText: '六彩归位清台：从 D 区发球，按黄绿棕蓝粉黑顺序一杆清光 27 分',
      kind: 'colours_clear',
      maxPoints: 100,
    };
  }

  // snooker_escape_exam
  const layout = SNOOKER_ESCAPE_STEPS[idx];
  const s = createClearedState('snooker', seed + idx * 53);
  s.phase = layout.phase;
  s.onColour = false;
  s.nextColour = layout.nextColour;
  placeBall(s, CUE, layout.cue[0], layout.cue[1]);
  for (const [ball, x, z] of layout.balls) {
    placeBall(s, ball, x, z);
  }
  return {
    state: s,
    goalText: layout.goalText,
    kind: 'escape',
    maxPoints: 20,
  };
}

export function scoreExamShot(
  examId: ExamId,
  step: ExamDrillStep,
  pre: GameState,
  post: GameState,
  telemetry: ShotTelemetry,
): { points: number; stepDone: boolean; summary: string } {
  if (step.kind === 'pot_zone') {
    if (telemetry.hadFoul) {
      return { points: 0, stepDone: true, summary: '犯规失分（0/20）' };
    }
    if (telemetry.legalPots === 0) {
      return { points: 0, stepDone: true, summary: '未能进袋（0/20）' };
    }

    let zoneBonus = 0;
    if (step.targetZone && post.on[CUE]) {
      const dist = Math.hypot(post.xz[0] - step.targetZone.x, post.xz[1] - step.targetZone.z);
      if (dist <= step.targetZone.r) {
        const ratio = step.targetZone.r > 1e-6 ? dist / step.targetZone.r : 0;
        zoneBonus = Math.round(10 * (1 - 0.4 * ratio));
      }
    }

    const skillBonus =
      examId === 'pool_cut_rail_exam' &&
      (telemetry.tags.includes('thin_cut') || telemetry.tags.includes('bank_shot'))
        ? 10
        : 0;

    const bonus = Math.max(zoneBonus, skillBonus);
    const points = Math.min(step.maxPoints, 10 + bonus);
    const summary =
      skillBonus > 0
        ? `高难薄切/翻袋入袋，斩获满分 ${points}/${step.maxPoints}`
        : zoneBonus > 0
          ? `干净进袋且精准走位，得分 ${points}/${step.maxPoints}`
          : `目标球入袋，母球未停入走位区，得分 ${points}/${step.maxPoints}`;
    return { points, stepDone: true, summary };
  }

  if (step.kind === 'visit_break') {
    const stepDone = telemetry.hadFoul || post.phase === 'over' || post.turn !== pre.turn;
    const bestBreak = Math.max(pre.breakPts, post.breakPts);
    const points = Math.min(step.maxPoints, stepDone ? bestBreak : post.breakPts);
    const summary = stepDone
      ? `本杆结束，最终单杆 ${bestBreak} 分（考核得分 ${points}/100）`
      : `连杆进行中，当前单杆 ${post.breakPts} 分`;
    return { points, stepDone, summary };
  }

  if (step.kind === 'colours_clear') {
    const stepDone = telemetry.hadFoul || post.phase === 'over' || post.turn !== pre.turn;
    const ptsCleared = Math.max(0, post.scores[0]);
    const points = Math.min(step.maxPoints, Math.round((ptsCleared / 27) * 100));
    const summary = stepDone
      ? ptsCleared >= 27 && !telemetry.hadFoul
        ? '六彩满分清台！（100/100）'
        : `清彩结束，累计 ${ptsCleared}/27 分（折算 ${points}/100）`
      : `清彩进行中，已得 ${ptsCleared}/27 分`;
    return { points, stepDone, summary };
  }

  // escape
  if (telemetry.hadFoul) {
    return { points: 0, stepDone: true, summary: '解球犯规（0/20）' };
  }
  const kickBonus = telemetry.tags.includes('kick_escape') ? 4 : 0;
  const controlBonus = telemetry.tags.includes('snooker_laid') || telemetry.legalPots > 0 ? 2 : 0;
  const points = Math.min(step.maxPoints, 14 + kickBonus + controlBonus);
  const summary =
    points >= 20
      ? `教科书借库解球并反控局面！（${points}/20）`
      : kickBonus > 0
        ? `成功借库合法解球（${points}/20）`
        : `合法触球解围（${points}/20）`;
  return { points, stepDone: true, summary };
}

// ─── 2. Playing the Ghost ────────────────────────────────────────────────────────────────────────

export const GHOST_IDS = ['ghost4', 'ghost6', 'ghost9', 'ghost8'] as const;
export type GhostId = (typeof GHOST_IDS)[number];

export interface GhostDef {
  readonly id: GhostId;
  readonly title: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly variant: GameVariant;
  readonly defaultRaceTo: number;
  readonly rewardChipsPerWin: number;
}

export const GHOST_DEFS: Readonly<Record<GhostId, GhostDef>> = {
  ghost4: {
    id: 'ghost4',
    title: '四球幽灵赛',
    shortLabel: '4球幽灵',
    subtitle: '开球后全场自由球，一杆清光 1-4 号球赢局，失误即判幽灵拿局',
    variant: 'chase4',
    defaultRaceTo: 5,
    rewardChipsPerWin: 80,
  },
  ghost6: {
    id: 'ghost6',
    title: '六球幽灵赛',
    shortLabel: '6球幽灵',
    subtitle: '开球后全场自由球，一杆清光 1-6 号球，中阶连续走位试金石',
    variant: 'chase6',
    defaultRaceTo: 5,
    rewardChipsPerWin: 120,
  },
  ghost9: {
    id: 'ghost9',
    title: '九球幽灵赛',
    shortLabel: '9球幽灵',
    subtitle: '国际经典 Playing the Ghost 抢局制，开球自由球一杆到底方算取胜',
    variant: 'chase9',
    defaultRaceTo: 7,
    rewardChipsPerWin: 180,
  },
  ghost8: {
    id: 'ghost8',
    title: '中式八球幽灵赛',
    shortLabel: '八球幽灵',
    subtitle: '开球后全场自由球，选色后一杆清至黑八零失误击败幽灵',
    variant: 'chinese8',
    defaultRaceTo: 5,
    rewardChipsPerWin: 160,
  },
};

export function isGhostId(value: unknown): value is GhostId {
  return typeof value === 'string' && (GHOST_IDS as readonly string[]).includes(value);
}

export function getGhostDef(id: GhostId): GhostDef {
  return GHOST_DEFS[id];
}

export interface GhostMatchState {
  readonly ghostId: GhostId;
  readonly tableTier: TableTierId;
  readonly raceTo: number;
  readonly playerRacks: number;
  readonly ghostRacks: number;
  readonly rackNo: number;
  readonly afterBreak: boolean;
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly over: boolean;
  readonly playerWon: boolean;
}

export function createGhostMatch(
  ghostId: GhostId,
  raceTo?: number,
  tableTier: TableTierId = 'club',
  seed = 1,
): { ghost: GhostMatchState; game: GameState } {
  const def = getGhostDef(ghostId);
  const targetRace = Math.max(1, Math.floor(raceTo ?? def.defaultRaceTo));
  const game = newFrame(seed, 0, [0, 0], 1, { variant: def.variant, playerCount: 2 });
  const ghost: GhostMatchState = {
    ghostId,
    tableTier,
    raceTo: targetRace,
    playerRacks: 0,
    ghostRacks: 0,
    rackNo: 1,
    afterBreak: false,
    currentStreak: 0,
    bestStreak: 0,
    over: false,
    playerWon: false,
  };
  return { ghost, game };
}

function finishGhostRack(
  ghost: GhostMatchState,
  post: GameState,
  playerWonRack: boolean,
  message: string,
): {
  ghost: GhostMatchState;
  nextGame: GameState;
  rackOutcome: 'player_won' | 'ghost_won';
  message: string;
} {
  const def = getGhostDef(ghost.ghostId);
  const playerRacks = ghost.playerRacks + (playerWonRack ? 1 : 0);
  const ghostRacks = ghost.ghostRacks + (playerWonRack ? 0 : 1);
  const currentStreak = playerWonRack ? ghost.currentStreak + 1 : 0;
  const bestStreak = Math.max(ghost.bestStreak, currentStreak);
  const over = playerRacks >= ghost.raceTo || ghostRacks >= ghost.raceTo;
  const playerWon = over && playerRacks >= ghost.raceTo;
  const nextRackNo = over ? ghost.rackNo : ghost.rackNo + 1;

  const nextGhost: GhostMatchState = {
    ...ghost,
    playerRacks,
    ghostRacks,
    rackNo: nextRackNo,
    afterBreak: false,
    currentStreak,
    bestStreak,
    over,
    playerWon,
  };

  let nextGame: GameState;
  if (over) {
    nextGame = cloneGameState(post);
    nextGame.phase = 'over';
    nextGame.winner = playerWon ? 0 : 1;
    nextGame.frames = [playerRacks, ghostRacks];
  } else {
    const nextSeed = (Math.imul(post.seed ^ 0x9e3779b1, 1664525) + nextRackNo * 1013904223) >>> 0;
    nextGame = newFrame(nextSeed || nextRackNo, 0, [playerRacks, ghostRacks], nextRackNo, {
      variant: def.variant,
      playerCount: 2,
    });
  }

  return {
    ghost: nextGhost,
    nextGame,
    rackOutcome: playerWonRack ? 'player_won' : 'ghost_won',
    message,
  };
}

export function applyGhostShotResult(
  ghost: GhostMatchState,
  pre: GameState,
  post: GameState,
  telemetry: ShotTelemetry,
): {
  ghost: GhostMatchState;
  nextGame: GameState;
  rackOutcome: 'continue' | 'player_won' | 'ghost_won';
  message: string;
} {
  if (ghost.over) {
    return {
      ghost,
      nextGame: cloneGameState(post),
      rackOutcome: ghost.playerWon ? 'player_won' : 'ghost_won',
      message: ghost.playerWon ? '你已战胜幽灵！' : '幽灵已赢下本场对决',
    };
  }

  const isBreakShot = !ghost.afterBreak && pre.shotNo === 0;
  if (isBreakShot) {
    if (telemetry.hadFoul) {
      return finishGhostRack(ghost, post, false, '开球犯规，幽灵直接收下本局');
    }
    if (post.phase === 'over' && post.winner === 0) {
      return finishGhostRack(ghost, post, true, '黄金开球直接制胜！玩家拿下一局');
    }
    const nextGame = cloneGameState(post);
    nextGame.inHand = true;
    nextGame.inHandZone = 'anywhere';
    nextGame.turn = 0;
    nextGame.on[CUE] = false;
    nextGame.shotNo = Math.max(1, nextGame.shotNo);
    return {
      ghost: { ...ghost, afterBreak: true },
      nextGame,
      rackOutcome: 'continue',
      message: '合法开球！获得全场自由球，一杆清台即可赢下本局',
    };
  }

  if (post.phase === 'over' && post.winner === 0) {
    return finishGhostRack(ghost, post, true, '一杆清台击败幽灵！玩家再下一局');
  }
  if (telemetry.hadFoul || telemetry.legalPots === 0 || (post.phase === 'over' && post.winner !== 0)) {
    return finishGhostRack(
      ghost,
      post,
      false,
      telemetry.hadFoul ? '出现犯规，幽灵清台拿走本局' : '断杆未进，幽灵接手清台拿下本局',
    );
  }

  const nextGame = cloneGameState(post);
  nextGame.turn = 0;
  return {
    ghost: { ...ghost, afterBreak: true },
    nextGame,
    rackOutcome: 'continue',
    message: '稳健进袋，继续连清！',
  };
}

// ─── 3. Daily Deterministic Challenge ────────────────────────────────────────────────────────────

export interface DailyChallengeSpec {
  readonly dateKey: string;
  readonly seed: number;
  readonly title: string;
  readonly subtitle: string;
  readonly variant: GameVariant;
  readonly tableTier: TableTierId;
  readonly parShots: number;
  readonly rewardChips: number;
  readonly state: GameState;
}

export function todayUtcDateKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function hashDateKey(dateKey: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < dateKey.length; i++) {
    h ^= dateKey.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h === 0 ? 1 : h;
}

function canPlaceWithoutOverlap(
  s: GameState,
  x: number,
  z: number,
  ballR: number,
  minGap: number,
): boolean {
  const spec = getVariant(s.variant);
  const margin = ballR + 0.045;
  if (Math.abs(x) > spec.table.hl - margin || Math.abs(z) > spec.table.hw - margin) return false;
  const minDist = 2 * ballR + minGap;
  const minDist2 = minDist * minDist;
  for (let i = 0; i < spec.numBalls; i++) {
    if (!s.on[i]) continue;
    const dx = s.xz[i * 2] - x;
    const dz = s.xz[i * 2 + 1] - z;
    if (dx * dx + dz * dz < minDist2) return false;
  }
  return true;
}

function placeRandomClearBall(
  s: GameState,
  ball: number,
  rand: () => number,
  xMin: number,
  xMax: number,
  zMin: number,
  zMax: number,
  fallback: readonly [number, number],
): void {
  const ballR = getVariant(s.variant).table.ballR;
  for (let attempt = 0; attempt < 80; attempt++) {
    const x = xMin + rand() * (xMax - xMin);
    const z = zMin + rand() * (zMax - zMin);
    if (canPlaceWithoutOverlap(s, x, z, ballR, 0.055)) {
      placeBall(s, ball, x, z);
      return;
    }
  }
  // Deterministic fallback scan around fallback point
  const [fx, fz] = fallback;
  for (let ring = 0; ring <= 12; ring++) {
    const step = ring * (2 * ballR + 0.04);
    for (const [dx, dz] of [
      [step, 0],
      [-step, 0],
      [0, step],
      [0, -step],
      [step, step],
      [-step, -step],
    ]) {
      if (canPlaceWithoutOverlap(s, fx + dx, fz + dz, ballR, 0.02)) {
        placeBall(s, ball, fx + dx, fz + dz);
        return;
      }
    }
  }
  placeBall(s, ball, fx, fz);
}

export function createDailyChallenge(dateKey: string): DailyChallengeSpec {
  const seed = hashDateKey(dateKey);
  const rand = makeRng(seed);
  const template = seed % 3;

  if (template === 0) {
    // Snooker 1-red + 6-colours endgame clearance
    const s = createClearedState('snooker', seed);
    placeSnookerColoursOnSpots(s);
    placeRandomClearBall(s, RED_FIRST, rand, -0.45, 1.2, -0.62, 0.62, [0.45, 0.32]);
    placeRandomClearBall(s, CUE, rand, -1.45, 0.75, -0.58, 0.58, [-0.55, -0.28]);
    s.phase = 'reds';
    s.onColour = false;
    s.nextColour = YELLOW;
    // Opponent starts at 24 so any red+colour+Y..P total (23..28) keeps black playable and winnable.
    s.scores = [0, 24];
    return {
      dateKey,
      seed,
      title: `每日斯诺克残局 · ${dateKey}`,
      subtitle: '1 红 6 彩精准清台，在标准杆 8 杆内一杆收官夺得大师评级',
      variant: 'snooker',
      tableTier: 'tour',
      parShots: 8,
      rewardChips: 240,
      state: s,
    };
  }

  if (template === 1) {
    // Chinese 8-Ball 5-ball clearance (4 solids + 8-ball, with 2 opponent stripes as blockers)
    const s = createClearedState('chinese8', seed);
    s.suits = ['solids', 'stripes'];
    s.scores = [3, 5];
    const fallbacks: readonly (readonly [number, number])[] = [
      [-0.78, -0.32],
      [-0.22, 0.34],
      [0.36, -0.3],
      [0.86, 0.28],
      [0.52, 0.02],
      [-0.52, 0.28],
      [0.12, -0.36],
    ];
    const balls = [1, 2, 3, 4, 8, 9, 10];
    for (let i = 0; i < balls.length; i++) {
      placeRandomClearBall(s, balls[i], rand, -1.04, 1.04, -0.48, 0.48, fallbacks[i]);
    }
    s.inHand = true;
    s.inHandZone = 'anywhere';
    s.on[CUE] = false;
    return {
      dateKey,
      seed,
      title: `每日中式八球清台 · ${dateKey}`,
      subtitle: '自由球起手清光 4 颗全色球与黑八，标准杆 5 杆挑战无犯规清台',
      variant: 'chinese8',
      tableTier: 'tour',
      parShots: 5,
      rewardChips: 220,
      state: s,
    };
  }

  // Chase 9-Ball 5-ball runout (balls 5..9)
  const s = createClearedState('chase9', seed);
  const fallbacks: readonly (readonly [number, number])[] = [
    [-0.84, -0.3],
    [-0.36, 0.32],
    [0.14, -0.28],
    [0.62, 0.3],
    [0.92, -0.14],
  ];
  for (let i = 0; i < 5; i++) {
    placeRandomClearBall(s, 5 + i, rand, -1.04, 1.04, -0.48, 0.48, fallbacks[i]);
  }
  s.inHand = true;
  s.inHandZone = 'anywhere';
  s.on[CUE] = false;
  return {
    dateKey,
    seed,
    title: `每日九球五球收官 · ${dateKey}`,
    subtitle: '自由球接手 5 至 9 号残局，按序清台冲刺 5 杆大师评级',
    variant: 'chase9',
    tableTier: 'tour',
    parShots: 5,
    rewardChips: 220,
    state: s,
  };
}

export function gradeDailyChallenge(
  shotsTaken: number,
  parShots: number,
  cleared: boolean,
  hadFoul: boolean,
): ExamGrade {
  if (!cleared) return 'none';
  if (!hadFoul && shotsTaken <= parShots) return 'master';
  if (!hadFoul && shotsTaken <= parShots + 2) return 'gold';
  if (shotsTaken <= parShots + 4) return 'silver';
  return 'bronze';
}

// ─── 4. Order of Merit Career Tour & Trophies ────────────────────────────────────────────────────

export const TROPHY_IDS = [
  'club_cup',
  'ranking_shield',
  'masters_bowl',
  'crucible_trophy',
] as const;

export type TrophyId = (typeof TROPHY_IDS)[number];

export const TOUR_EVENT_IDS = [
  'club_open',
  'china_open',
  'masters_invitational',
  'crucible_championship',
] as const;

export type TourEventId = (typeof TOUR_EVENT_IDS)[number];

export interface TrophyDef {
  readonly id: TrophyId;
  readonly title: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly material: 'bronze' | 'silver' | 'crystal' | 'gold';
  readonly accentHex: string;
}

export interface TourOpponent {
  readonly name: string;
  readonly difficulty: 'club' | 'county' | 'pro';
  readonly rating: number;
  readonly styleTag: string;
}

export interface TourEventDef {
  readonly id: TourEventId;
  readonly title: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly variant: GameVariant;
  readonly tableTier: TableTierId;
  readonly bestOf: number;
  readonly buyIn: number;
  readonly minOrderOfMerit: number;
  readonly roundPrizes: readonly [number, number, number];
  readonly roundMerit: readonly [number, number, number];
  readonly trophyId: TrophyId;
  readonly opponents: readonly [TourOpponent, TourOpponent, TourOpponent];
}

export const TROPHY_DEFS: Readonly<Record<TrophyId, TrophyDef>> = {
  club_cup: {
    id: 'club_cup',
    title: '球房公开赛冠军杯',
    shortLabel: '球房杯',
    subtitle: '连克三关斩获球房公开赛冠军奖杯',
    material: 'bronze',
    accentHex: '#c87d4b',
  },
  ranking_shield: {
    id: 'ranking_shield',
    title: '排名赛荣耀银盾',
    shortLabel: '荣耀盾',
    subtitle: '征服巡回赛台制霸中国公开赛',
    material: 'silver',
    accentHex: '#c4ced8',
  },
  masters_bowl: {
    id: 'masters_bowl',
    title: '大师赛水晶奖钵',
    shortLabel: '大师钵',
    subtitle: '伦敦大师邀请赛顶尖高手对决加冕',
    material: 'crystal',
    accentHex: '#7ad4f0',
  },
  crucible_trophy: {
    id: 'crucible_trophy',
    title: '克鲁斯堡世锦赛金杯',
    shortLabel: '世锦金杯',
    subtitle: '于克鲁斯堡职业窄袋登顶台球最高殿堂',
    material: 'gold',
    accentHex: '#f2c549',
  },
};

export const TOUR_EVENT_DEFS: Readonly<Record<TourEventId, TourEventDef>> = {
  club_open: {
    id: 'club_open',
    title: '球房公开赛',
    shortLabel: '球房赛',
    subtitle: '职业巡回赛入门首站，三轮抢局开启生涯积分之路',
    variant: 'chinese8',
    tableTier: 'club',
    bestOf: 3,
    buyIn: 100,
    minOrderOfMerit: 0,
    roundPrizes: [80, 140, 260],
    roundMerit: [40, 70, 140],
    trophyId: 'club_cup',
    opponents: [
      { name: '周小峰', difficulty: 'club', rating: 900, styleTag: '稳健准度' },
      { name: '林浩然', difficulty: 'club', rating: 960, styleTag: '中袋快攻' },
      { name: '陈冠霖', difficulty: 'county', rating: 1080, styleTag: '节奏压制' },
    ],
  },
  china_open: {
    id: 'china_open',
    title: '中国公开赛',
    shortLabel: '中国赛',
    subtitle: '巡回赛级收紧袋口，九球追分高手云集',
    variant: 'chase9',
    tableTier: 'tour',
    bestOf: 5,
    buyIn: 250,
    minOrderOfMerit: 150,
    roundPrizes: [180, 320, 600],
    roundMerit: [80, 140, 280],
    trophyId: 'ranking_shield',
    opponents: [
      { name: '赵子轩', difficulty: 'county', rating: 1080, styleTag: '连清快攻' },
      { name: '韩铭泽', difficulty: 'county', rating: 1160, styleTag: '翻袋专家' },
      { name: '苏景明', difficulty: 'pro', rating: 1280, styleTag: '全能控局' },
    ],
  },
  masters_invitational: {
    id: 'masters_invitational',
    title: '伦敦大师邀请赛',
    shortLabel: '大师赛',
    subtitle: '高门槛斯诺克精英邀请赛，巡回赛台面强强对决',
    variant: 'snooker',
    tableTier: 'tour',
    bestOf: 5,
    buyIn: 500,
    minOrderOfMerit: 500,
    roundPrizes: [350, 650, 1200],
    roundMerit: [150, 260, 490],
    trophyId: 'masters_bowl',
    opponents: [
      { name: '马克·艾伦斯', difficulty: 'county', rating: 1180, styleTag: '长台破局' },
      { name: '尼尔·罗伯森', difficulty: 'pro', rating: 1320, styleTag: '重炮单杆' },
      { name: '贾德·特鲁姆普', difficulty: 'pro', rating: 1400, styleTag: '狂暴准度' },
    ],
  },
  crucible_championship: {
    id: 'crucible_championship',
    title: '克鲁斯堡世锦赛',
    shortLabel: '世锦赛',
    subtitle: '克鲁斯堡职业窄袋终极殿堂，三轮死斗铸就传奇金杯',
    variant: 'snooker',
    tableTier: 'pro',
    bestOf: 7,
    buyIn: 1000,
    minOrderOfMerit: 1200,
    roundPrizes: [700, 1300, 2500],
    roundMerit: [300, 500, 1000],
    trophyId: 'crucible_trophy',
    opponents: [
      { name: '约翰·希金斯', difficulty: 'pro', rating: 1360, styleTag: '控局大师' },
      { name: '马克·塞尔比', difficulty: 'pro', rating: 1420, styleTag: '铁血磨王' },
      { name: '罗尼·奥沙利文', difficulty: 'pro', rating: 1500, styleTag: '火箭清台' },
    ],
  },
};

export function isTrophyId(value: unknown): value is TrophyId {
  return typeof value === 'string' && (TROPHY_IDS as readonly string[]).includes(value);
}

export function isTourEventId(value: unknown): value is TourEventId {
  return typeof value === 'string' && (TOUR_EVENT_IDS as readonly string[]).includes(value);
}

export function getTrophyDef(id: TrophyId): TrophyDef {
  return TROPHY_DEFS[id];
}

export function getTourEvent(id: TourEventId): TourEventDef {
  return TOUR_EVENT_DEFS[id];
}

export interface TourRunState {
  readonly eventId: TourEventId;
  readonly round: 0 | 1 | 2;
  readonly completed: boolean;
  readonly wonTitle: boolean;
  readonly totalPrizeEarned: number;
  readonly totalMeritEarned: number;
}

export function createTourRun(eventId: TourEventId): TourRunState {
  return {
    eventId,
    round: 0,
    completed: false,
    wonTitle: false,
    totalPrizeEarned: 0,
    totalMeritEarned: 0,
  };
}

export function advanceTourRun(
  run: TourRunState,
  wonMatch: boolean,
): {
  next: TourRunState;
  prizeChips: number;
  meritGain: number;
  trophyAwarded: TrophyId | null;
} {
  if (run.completed) {
    return { next: run, prizeChips: 0, meritGain: 0, trophyAwarded: null };
  }

  if (!wonMatch) {
    return {
      next: {
        ...run,
        completed: true,
        wonTitle: false,
      },
      prizeChips: 0,
      meritGain: 0,
      trophyAwarded: null,
    };
  }

  const ev = getTourEvent(run.eventId);
  const prizeChips = ev.roundPrizes[run.round];
  const meritGain = ev.roundMerit[run.round];
  const isFinal = run.round === 2;
  const trophyAwarded: TrophyId | null = isFinal ? ev.trophyId : null;

  const next: TourRunState = {
    eventId: run.eventId,
    round: isFinal ? 2 : ((run.round + 1) as 0 | 1 | 2),
    completed: isFinal,
    wonTitle: isFinal,
    totalPrizeEarned: run.totalPrizeEarned + prizeChips,
    totalMeritEarned: run.totalMeritEarned + meritGain,
  };

  return { next, prizeChips, meritGain, trophyAwarded };
}
