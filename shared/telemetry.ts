import { chalkWearForShot } from './chalk.ts';
import { CUE, TOUCH_EPS, isColour } from './constants.ts';
import { classifyFlukeShot } from './etiquette.ts';
import type { FlukeAssessment } from './etiquette.ts';
import type { ShotCmd } from './shotTypes.ts';
import {
  EV_BALL, EV_CUSHION, EV_JUMP, EV_MISCUE, EV_POCKET, EV_POT, ST_OFF, ST_REST,
} from './physics.ts';
import type { Shot, World } from './physics.ts';
import { ballsOn, isSnookered } from './rules.ts';
import type { Call, GameState, ShotOutcome } from './rules.ts';
import type { TableGeo } from './table.ts';
import { getVariant } from './variants.ts';

const PUSH_WINDOW = 0.004;

export interface RawShotObservation {
  readonly miscued: boolean;
  readonly cueCushionsBeforeFirstHit: number;
  readonly pottedPockets: Record<number, number>;
  readonly pottedCushionBeforePot: number[];
  readonly pottedPlantBalls: number[];
  readonly ballCushionCount?: Record<number, number>;
  readonly ballBallHitsAfterFirst?: Record<number, number>;
  readonly cuePreX: number;
  readonly cuePreZ: number;
  readonly cuePostX: number;
  readonly cuePostZ: number;
  readonly cueOnPost: boolean;
  readonly firstHitPreX: number;
  readonly firstHitPreZ: number;
  readonly wasSnookered: boolean;
}

export interface ObservedShot {
  readonly outcome: ShotOutcome;
  readonly nominated: number;
  readonly raw: RawShotObservation;
}

export const SHOT_TAGS = [
  'long_pot',
  'thin_cut',
  'bank_shot',
  'plant_combo',
  'kick_escape',
  'snooker_laid',
  'snooker_escaped',
  'free_ball_pot',
  'respot_black_win',
  'century_break',
  'maximum_147',
  'total_clearance',
  'break_and_run',
  'big_gold',
  'small_gold',
  'golden_break',
  'safety_success',
  'power_screw',
  'comeback_snookers',
] as const;

export type ShotTag = (typeof SHOT_TAGS)[number];

export interface ShotTelemetry {
  readonly legalPots: number;
  readonly hadFoul: boolean;
  readonly miscued: boolean;
  readonly snookerBreak: number;
  readonly tags: ShotTag[];
  readonly longPotAttempt: boolean;
  readonly longPotMade: boolean;
  readonly safetyAttempt: boolean;
  readonly safetySuccess: boolean;
  readonly tpaMade: number;
  readonly tpaErrors: number;
  readonly cutAngleDeg: number;
  readonly potDistanceM: number;
  readonly bigGold: boolean;
  readonly smallGold: boolean;
  readonly goldenBreak: boolean;
  readonly respotBlackWin: boolean;
  readonly totalClearance: boolean;
  readonly fluke: FlukeAssessment | null;
}

export interface ShotTelemetryContext {
  readonly trailedNeedingSnookers?: boolean;
}

export const SHOT_TAG_LABELS_ZH: Readonly<Record<ShotTag, { title: string; subtitle: string }>> = {
  long_pot: { title: '远台精准', subtitle: '长台稳健入袋' },
  thin_cut: { title: '极薄切球', subtitle: '大角度极限薄球进袋' },
  bank_shot: { title: '翻袋绝杀', subtitle: '碰库折射精准落袋' },
  plant_combo: { title: '传球进袋', subtitle: '借力传球一击入袋' },
  kick_escape: { title: '借库解球', subtitle: '精妙碰库化解障碍球' },
  snooker_laid: { title: '绝妙障碍', subtitle: '精准做出斯诺克防守' },
  snooker_escaped: { title: '成功解球', subtitle: '化解障碍安全触球' },
  free_ball_pot: { title: '自由球得分', subtitle: '把握自由球机会进袋' },
  respot_black_win: { title: '争黑决胜', subtitle: '重置黑球一击定胜负' },
  century_break: { title: '单杆破百', subtitle: '单杆突破 100 分大关' },
  maximum_147: { title: '满分 147', subtitle: '传奇单杆满分清台' },
  total_clearance: { title: '单杆清台', subtitle: '一杆清光台面彩球制胜' },
  break_and_run: { title: '炸清接清', subtitle: '开球一杆到底清台' },
  big_gold: { title: '大金清台', subtitle: '开球后一杆清台夺大金' },
  small_gold: { title: '小金接清', subtitle: '接手一杆清台斩小金' },
  golden_break: { title: '黄金开球', subtitle: '开球直接打进制胜球' },
  safety_success: { title: '稳健防守', subtitle: '高质量安全球化解攻势' },
  power_screw: { title: '强力拉杆', subtitle: '低杆强旋大幅回撤走位' },
  comeback_snookers: { title: '逆转绝杀', subtitle: '超分逆境做球翻盘取胜' },
};

function segDist2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const qx = ax + dx * t - px;
  const qz = az + dz * t - pz;
  return qx * qx + qz * qz;
}

function hasClearCenterLine(
  xz: readonly number[],
  target: number,
  blockers: readonly number[],
  ballR: number,
): boolean {
  const cx = xz[0];
  const cz = xz[1];
  const bx = xz[target * 2];
  const bz = xz[target * 2 + 1];
  const dx = bx - cx;
  const dz = bz - cz;
  const l = Math.sqrt(dx * dx + dz * dz);
  const d = 2 * ballR;
  if (l <= d) return true;
  const f = (l - d) / l;
  const gx = cx + dx * f;
  const gz = cz + dz * f;
  const d2 = d * d;
  for (const k of blockers) {
    if (k === target || k === CUE) continue;
    if (segDist2(xz[k * 2], xz[k * 2 + 1], cx, cz, gx, gz) < d2 - 1e-9) return false;
  }
  return true;
}

function segmentClear(
  xz: readonly number[],
  on: readonly boolean[],
  ax: number,
  az: number,
  bx: number,
  bz: number,
  ignoreA: number,
  ignoreB: number,
  numBalls: number,
  ballR: number,
): boolean {
  const d2 = 4 * ballR * ballR;
  for (let k = 1; k < numBalls; k++) {
    if (!on[k] || k === ignoreA || k === ignoreB) continue;
    if (segDist2(xz[k * 2], xz[k * 2 + 1], ax, az, bx, bz) < d2 * 0.94) return false;
  }
  return true;
}

export function isTargetSnookered(s: GameState): boolean {
  if (s.phase === 'over') return false;
  const spec = getVariant(s.variant);
  if (spec.family === 'snooker') return isSnookered(s);
  if (s.inHand || !s.on[CUE]) return false;

  const onSet = ballsOn(s);
  if (onSet.length === 0) return false;
  const blockers: number[] = [];
  for (let k = 1; k < spec.numBalls; k++) {
    if (s.on[k] && !onSet.includes(k)) blockers.push(k);
  }
  if (blockers.length === 0) return false;
  const ballR = spec.table.ballR;
  return !onSet.some((b) => hasClearCenterLine(s.xz, b, blockers, ballR));
}

export function observeShot(world: World, pre: GameState, nominated: number, shot?: Shot): ObservedShot {
  const variantSpec = getVariant(pre.variant);
  const numBalls = variantSpec.numBalls;
  const ballR = world.ballR;
  const { events } = world;
  const t0 = events.length > 0 ? events[0].t : 0;

  const touching: number[] = [];
  const reach = (2 * ballR + TOUCH_EPS) * (2 * ballR + TOUCH_EPS);
  for (let j = 1; j < numBalls; j++) {
    if (!pre.on[j]) continue;
    const dx = pre.xz[j * 2] - pre.xz[0];
    const dz = pre.xz[j * 2 + 1] - pre.xz[1];
    if (dx * dx + dz * dz <= reach) touching.push(j);
  }

  let firstHit = -1;
  let push = false;
  let jump = false;
  const potted: number[] = [];
  let cuePotted = false;
  let cushionAny = false;
  let cushionAfterHit = false;
  let cushionBeforeFirstHit = false;
  const breakRailBalls = new Set<number>();

  let miscued = false;
  let cueCushionsBeforeFirstHit = 0;
  const pottedPockets: Record<number, number> = {};
  const ballHitCushion = new Set<number>();
  const ballCushionCount: Record<number, number> = {};
  const ballBallHitsAfterFirst: Record<number, number> = {};
  const pottedCushionBeforePot: number[] = [];
  const reachedFromFirstHit = new Set<number>();
  const pottedPlantBalls: number[] = [];

  for (const e of events) {
    if (e.kind === EV_MISCUE) {
      miscued = true;
    } else if (e.kind === EV_BALL) {
      if (e.a === CUE && firstHit < 0) {
        firstHit = e.b;
        push = touching.includes(e.b) && e.t - t0 <= PUSH_WINDOW;
        reachedFromFirstHit.add(firstHit);
      } else if (firstHit >= 0 && e.a > CUE && e.b > CUE) {
        ballBallHitsAfterFirst[e.a] = (ballBallHitsAfterFirst[e.a] ?? 0) + 1;
        ballBallHitsAfterFirst[e.b] = (ballBallHitsAfterFirst[e.b] ?? 0) + 1;
        if (reachedFromFirstHit.has(e.a)) reachedFromFirstHit.add(e.b);
        if (reachedFromFirstHit.has(e.b)) reachedFromFirstHit.add(e.a);
      }
    } else if (e.kind === EV_JUMP && firstHit < 0) {
      jump = true;
    } else if (e.kind === EV_POT) {
      pottedPockets[e.a] = e.b;
      if (e.a === CUE) {
        cuePotted = true;
      } else {
        potted.push(e.a);
        if (ballHitCushion.has(e.a) && !pottedCushionBeforePot.includes(e.a)) {
          pottedCushionBeforePot.push(e.a);
        }
        if (
          firstHit >= 0 &&
          e.a !== firstHit &&
          reachedFromFirstHit.has(e.a) &&
          !pottedPlantBalls.includes(e.a)
        ) {
          pottedPlantBalls.push(e.a);
        }
      }
    } else if (e.kind === EV_CUSHION || e.kind === EV_POCKET) {
      cushionAny = true;
      if (firstHit >= 0) cushionAfterHit = true;
      else if (e.a === CUE) cushionBeforeFirstHit = true;
      if (e.a > CUE) breakRailBalls.add(e.a);
      if (e.kind === EV_CUSHION) {
        if (e.a === CUE && firstHit < 0) cueCushionsBeforeFirstHit += 1;
        if (e.a > CUE) {
          ballHitCushion.add(e.a);
          ballCushionCount[e.a] = (ballCushionCount[e.a] ?? 0) + 1;
        }
      }
    }
  }

  let touchingOn = -1;
  if (!push) {
    const isSnooker = variantSpec.family === 'snooker';
    const sure = isSnooker && pre.phase === 'reds' && pre.onColour ? [] : ballsOn(pre);
    for (const j of touching) {
      const couldBeOn = isSnooker && (pre.freeBall || (pre.phase === 'reds' && pre.onColour && isColour(j)));
      if (sure.includes(j)) touchingOn = j;
      else if (couldBeOn && (nominated === j || (nominated < 0 && firstHit < 0))) {
        touchingOn = j;
        nominated = j;
      }
      if (touchingOn >= 0) break;
    }
  }

  const xz = pre.xz.slice();
  const on = new Array<boolean>(numBalls).fill(false);
  const off: number[] = [];
  for (let i = 0; i < numBalls; i++) {
    if (world.state[i] === ST_REST) {
      on[i] = true;
      xz[i * 2] = world.pos[i * 3];
      xz[i * 2 + 1] = world.pos[i * 3 + 2];
    } else if (world.state[i] === ST_OFF && i !== CUE) off.push(i);
  }

  const chalkWear = shot
    ? chalkWearForShot(shot.oa, shot.ob, shot.speed, variantSpec.table.maxCueSpeed, miscued)
    : undefined;

  const outcome: ShotOutcome = {
    firstHit,
    potted,
    cuePotted,
    cueOff: world.state[CUE] === ST_OFF,
    off,
    jump,
    push,
    touchingOn,
    xz,
    on,
    cushionAfterFirstHit: touchingOn >= 0 ? cushionAny : cushionAfterHit,
    cushionBeforeFirstHit,
    breakRailCount: breakRailBalls.size,
    ...(chalkWear !== undefined ? { chalkWear } : {}),
  };

  const targetHit = touchingOn >= 0 ? touchingOn : firstHit;
  const firstHitPreX = targetHit > CUE && targetHit < numBalls ? pre.xz[targetHit * 2] : 0;
  const firstHitPreZ = targetHit > CUE && targetHit < numBalls ? pre.xz[targetHit * 2 + 1] : 0;
  const cueOnPost = world.state[CUE] === ST_REST;

  const raw: RawShotObservation = {
    miscued,
    cueCushionsBeforeFirstHit,
    pottedPockets,
    pottedCushionBeforePot,
    pottedPlantBalls,
    ballCushionCount,
    ballBallHitsAfterFirst,
    cuePreX: pre.xz[0],
    cuePreZ: pre.xz[1],
    cuePostX: world.pos[0],
    cuePostZ: world.pos[2],
    cueOnPost,
    firstHitPreX,
    firstHitPreZ,
    wasSnookered: isTargetSnookered(pre),
  };

  return { outcome, nominated, raw };
}

export function computeTpa(made: number, errors: number): number {
  const m = made > 0 ? made : 0;
  const e = errors > 0 ? errors : 0;
  const denom = m + e;
  return denom === 0 ? 0 : m / denom;
}

function getLegalPottedBalls(pre: GameState, outcome: ShotOutcome, hadFoul: boolean): number[] {
  if (hadFoul || outcome.potted.length === 0) return [];
  if (getVariant(pre.variant).family === 'eightBall' && pre.shotNo > 0) {
    const mySuit = pre.suits[pre.turn] ?? 'open';
    if (mySuit !== 'open') {
      let ownRemaining = false;
      for (let b = 1; b <= 15; b++) {
        if (!pre.on[b]) continue;
        if ((mySuit === 'solids' && b >= 1 && b <= 7) || (mySuit === 'stripes' && b >= 9 && b <= 15)) {
          ownRemaining = true;
          break;
        }
      }
      if (!ownRemaining) return outcome.potted.filter((b) => b === 8);
      return outcome.potted.filter((b) =>
        mySuit === 'solids' ? b >= 1 && b <= 7 : b >= 9 && b <= 15,
      );
    }
  }
  return outcome.potted.slice();
}

export function classifyShotTelemetry(
  pre: GameState,
  cmd: ShotCmd,
  raw: RawShotObservation,
  outcome: ShotOutcome,
  post: GameState,
  calls: readonly Call[],
  tableGeo: TableGeo,
  context?: ShotTelemetryContext,
): ShotTelemetry {
  const variantSpec = getVariant(pre.variant);
  const ballR = tableGeo.spec.ballR;
  const numBalls = variantSpec.numBalls;
  const longThreshold = pre.variant === 'snooker' ? 1.65 : 1.25;

  const hadFoul = calls.some(
    (c) => c.k === 'foul' || c.k === 'chaseFoul' || (c.k === 'chase' && c.kind === 'threeFouls'),
  );
  const legalPottedBalls = getLegalPottedBalls(pre, outcome, hadFoul);
  const legalPots = legalPottedBalls.length;
  const snookerBreak = pre.variant === 'snooker' ? post.breakPts : 0;

  const aimLen = Math.hypot(cmd.shot.dx, cmd.shot.dz);
  const ax = aimLen > 1e-9 ? cmd.shot.dx / aimLen : 0;
  const az = aimLen > 1e-9 ? cmd.shot.dz / aimLen : 0;

  let potDistanceM = 0;
  let cutAngleDeg = 0;
  if (!hadFoul && legalPots > 0) {
    for (const b of legalPottedBalls) {
      const pocketId = raw.pottedPockets[b];
      const pocket = pocketId !== undefined ? tableGeo.pockets[pocketId] : undefined;
      if (!pocket) continue;
      const bx = pre.xz[b * 2];
      const bz = pre.xz[b * 2 + 1];
      const cbDist = Math.hypot(bx - raw.cuePreX, bz - raw.cuePreZ);
      const obDist = Math.hypot(pocket.px - bx, pocket.pz - bz);
      const dist = cbDist + obDist;
      if (dist > potDistanceM) potDistanceM = dist;

      const isDirect =
        !raw.pottedCushionBeforePot.includes(b) &&
        !raw.pottedPlantBalls.includes(b) &&
        raw.cueCushionsBeforeFirstHit === 0;
      if (isDirect && aimLen > 1e-9 && obDist > 1e-6) {
        const pux = (pocket.px - bx) / obDist;
        const puz = (pocket.pz - bz) / obDist;
        const dot = ax * pux + az * puz;
        if (dot > 0) {
          const clamped = dot > 1 ? 1 : dot;
          const deg = (Math.acos(clamped) * 180) / Math.PI;
          if (deg > cutAngleDeg) cutAngleDeg = deg;
        }
      }
    }
  }

  const isPoolBreak = pre.shotNo === 0 && variantSpec.family !== 'snooker';
  const longPotMade = !hadFoul && legalPots > 0 && potDistanceM >= longThreshold;

  let isPotAttempt = legalPots > 0;
  let longPotAttempt = longPotMade;
  if (!isPotAttempt && !isPoolBreak && aimLen > 1e-9 && cmd.shot.speed >= 0.75) {
    const onSet = ballsOn(pre);
    const targets: number[] =
      variantSpec.family === 'snooker' && pre.freeBall
        ? Array.from({ length: numBalls - 1 }, (_, i) => i + 1).filter((b) => pre.on[b])
        : onSet;
    for (const b of targets) {
      if (!pre.on[b]) continue;
      const bx = pre.xz[b * 2];
      const bz = pre.xz[b * 2 + 1];
      const cbDist = Math.hypot(bx - raw.cuePreX, bz - raw.cuePreZ);
      for (const pocket of tableGeo.pockets) {
        const obDx = pocket.px - bx;
        const obDz = pocket.pz - bz;
        const obDist = Math.hypot(obDx, obDz);
        if (obDist < 1e-4) continue;
        const pUx = obDx / obDist;
        const pUz = obDz / obDist;
        const gx = bx - 2 * ballR * pUx;
        const gz = bz - 2 * ballR * pUz;
        const gDx = gx - raw.cuePreX;
        const gDz = gz - raw.cuePreZ;
        const gDist = Math.hypot(gDx, gDz);
        if (gDist < 1e-4) continue;
        const gUx = gDx / gDist;
        const gUz = gDz / gDist;
        if (gUx * pUx + gUz * pUz < 0.15) continue;
        if (ax * gUx + az * gUz < 0.985) continue;
        const missAtGhost = Math.abs(gDx * az - gDz * ax);
        if (missAtGhost > 2.2 * ballR) continue;
        if (!segmentClear(pre.xz, pre.on, raw.cuePreX, raw.cuePreZ, gx, gz, CUE, b, numBalls, ballR)) continue;
        if (!segmentClear(pre.xz, pre.on, bx, bz, pocket.px, pocket.pz, CUE, b, numBalls, ballR)) continue;
        isPotAttempt = true;
        if (cbDist + obDist >= longThreshold) longPotAttempt = true;
      }
    }
  }

  const safetyAttempt = !isPotAttempt && !isPoolBreak && legalPots === 0;
  const snookerLaid =
    !hadFoul && legalPots === 0 && post.phase !== 'over' && post.turn !== pre.turn && isTargetSnookered(post);

  let minPostTargetDist = Infinity;
  if (raw.cueOnPost && post.phase !== 'over') {
    for (const tb of ballsOn(post)) {
      if (!post.on[tb]) continue;
      const d = Math.hypot(post.xz[tb * 2] - raw.cuePostX, post.xz[tb * 2 + 1] - raw.cuePostZ);
      if (d < minPostTargetDist) minPostTargetDist = d;
    }
  }
  const behindBaulk =
    raw.cueOnPost && raw.cuePostX <= tableGeo.spec.lineX && minPostTargetDist >= 0.65;
  const farFromTarget =
    raw.cueOnPost && minPostTargetDist >= (pre.variant === 'snooker' ? 1.45 : 1.05);
  const cueEndedFarFromTargetOrBehindBaulk =
    post.phase !== 'over' && post.turn !== pre.turn && (behindBaulk || farFromTarget);

  const safetySuccess =
    safetyAttempt && !hadFoul && legalPots === 0 && (snookerLaid || cueEndedFarFromTargetOrBehindBaulk);

  const bankShot =
    !hadFoul && legalPots > 0 && raw.pottedCushionBeforePot.some((b) => legalPottedBalls.includes(b));
  const plantCombo =
    !hadFoul && legalPots > 0 && raw.pottedPlantBalls.some((b) => legalPottedBalls.includes(b));
  const thinCut = !hadFoul && legalPots > 0 && cutAngleDeg >= 52;
  const snookerEscaped = raw.wasSnookered && !hadFoul && outcome.firstHit > 0;
  const kickEscape = snookerEscaped && raw.cueCushionsBeforeFirstHit >= 1;
  const freeBallPot = !hadFoul && pre.freeBall && legalPots > 0;
  const respotBlackWin = pre.phase === 'respot' && post.phase === 'over' && post.winner === pre.turn;
  const centuryBreak = pre.variant === 'snooker' && post.breakPts >= 100 && pre.breakPts < 100;
  const maximum147 = pre.variant === 'snooker' && post.breakPts >= 147 && pre.breakPts < 147;
  const totalClearance =
    pre.variant === 'snooker' &&
    post.phase === 'over' &&
    post.winner === pre.turn &&
    post.breakPts >= 27 &&
    pre.shotNo > 0 &&
    !hadFoul &&
    post.on.slice(1).every((v) => !v);
  const goldenBreak =
    calls.some((c) => c.k === 'chase' && c.kind === 'goldenBall') ||
    (variantSpec.family === 'eightBall' && pre.shotNo === 0 && post.phase === 'over' && post.winner === pre.turn);
  const bigGold =
    calls.some((c) => c.k === 'chase' && c.kind === 'bigGold') ||
    (variantSpec.family === 'eightBall' &&
      post.phase === 'over' &&
      post.winner === pre.turn &&
      post.turnChanges === 0 &&
      post.breaker === pre.turn &&
      pre.shotNo > 0);
  const smallGold =
    calls.some((c) => c.k === 'chase' && c.kind === 'smallGold') ||
    (variantSpec.family === 'eightBall' &&
      post.phase === 'over' &&
      post.winner === pre.turn &&
      post.turnChanges === 1 &&
      post.breaker !== pre.turn &&
      post.breakPts >= 8);
  const screwProjection =
    (raw.cuePostX - raw.firstHitPreX) * ax + (raw.cuePostZ - raw.firstHitPreZ) * az;
  const powerScrew =
    !hadFoul &&
    legalPots > 0 &&
    cmd.shot.ob <= -0.35 &&
    raw.cueOnPost &&
    aimLen > 1e-9 &&
    screwProjection <= -0.22;
  const comebackSnookers = Boolean(
    context?.trailedNeedingSnookers && post.phase === 'over' && post.winner === pre.turn,
  );

  const tags: ShotTag[] = [];
  if (longPotMade) tags.push('long_pot');
  if (thinCut) tags.push('thin_cut');
  if (bankShot) tags.push('bank_shot');
  if (plantCombo) tags.push('plant_combo');
  if (kickEscape) tags.push('kick_escape');
  if (snookerLaid) tags.push('snooker_laid');
  if (snookerEscaped) tags.push('snooker_escaped');
  if (freeBallPot) tags.push('free_ball_pot');
  if (respotBlackWin) tags.push('respot_black_win');
  if (centuryBreak) tags.push('century_break');
  if (maximum147) tags.push('maximum_147');
  if (totalClearance) tags.push('total_clearance');
  if (bigGold) {
    tags.push('break_and_run');
    tags.push('big_gold');
  }
  if (smallGold) tags.push('small_gold');
  if (goldenBreak) tags.push('golden_break');
  if (safetySuccess) tags.push('safety_success');
  if (powerScrew) tags.push('power_screw');
  if (comebackSnookers) tags.push('comeback_snookers');

  const tpaMade = legalPots;
  const failedSafetyError =
    safetyAttempt && !safetySuccess && !raw.wasSnookered && minPostTargetDist < 0.65;
  const tpaErrors =
    hadFoul || (raw.miscued && legalPots === 0) || (isPotAttempt && legalPots === 0) || failedSafetyError
      ? 1
      : 0;

  const fluke = classifyFlukeShot({
    pre,
    aimDx: cmd.shot.dx,
    aimDz: cmd.shot.dz,
    hadFoul,
    legalPottedBalls,
    outcome,
    raw,
    tableGeo,
  });

  return {
    legalPots,
    hadFoul,
    miscued: raw.miscued,
    snookerBreak,
    tags,
    longPotAttempt,
    longPotMade,
    safetyAttempt,
    safetySuccess,
    tpaMade,
    tpaErrors,
    cutAngleDeg,
    potDistanceM,
    bigGold,
    smallGold,
    goldenBreak,
    respotBlackWin,
    totalClearance,
    fluke,
  };
}
