import { TABLE_SPECS } from '../../shared/variants.ts';
import type { TableSpec } from '../../shared/variants.ts';
import { lerpAngle, wrapAngle } from './avatarMotion.ts';
import type { BallMoveOp, RefereeTask, TriangleStyle } from './refereeQueue.ts';
import {
  buildRefereeSmartObjects,
  planRefereePath,
  resolveTargetSmartObject,
  selectStandbySmartObject,
  applyLocalAvoidance,
} from './refereeSmartObjects.ts';
import type { RefereeSmartObject } from './refereeSmartObjects.ts';
import { clampOutsideTable, isPointInSightlineCone } from './smartZones.ts';
import type { SightlineQuery } from './smartZones.ts';

export type RefereePhase =
  | 'standby'
  | 'walkToSource'
  | 'reachAndPick'
  | 'carryToTarget'
  | 'reachAndPlace'
  | 'rackLower'
  | 'rackSettle'
  | 'rackLift'
  | 'retreat';

export interface BallVisualOverride {
  readonly mode: 'hidden' | 'held' | 'worldPos';
  readonly hand?: 'left' | 'right';
  readonly pos?: readonly [number, number, number];
  readonly suppressShadow: boolean;
}

export interface RefereeMotionState {
  readonly visible: boolean;
  readonly phase: RefereePhase;
  readonly phaseProgress: number;
  readonly activeTaskKind: RefereeTask['kind'] | null;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly speed: number;
  readonly walkPhase: number;
  readonly reachHand: 'left' | 'right' | 'both' | 'none';
  readonly reachTarget: readonly [number, number, number] | null;
  readonly reachWeight: number;
  readonly triangleProp: {
    readonly visible: boolean;
    readonly style: TriangleStyle;
    readonly carryWeight: number;
    readonly worldPos: readonly [number, number, number];
    readonly yaw: number;
  };
  readonly gazeTarget: readonly [number, number, number];
  readonly expressions: {
    readonly blink: number;
    readonly smile: number;
    readonly attentive: number;
  };
  readonly idleClock: number;
}

const MAX_QUEUE_LEN = 8;
const WALK_SPEED = 1.65;
const MOTION_WARP_DIST = 0.78;
const ARRIVE_EPS = 0.0025;
const REACH_PICK_DUR = 0.38;
const REACH_PLACE_DUR = 0.44;
const RACK_LOWER_DUR = 0.54;
const RACK_SETTLE_DUR = 0.44;
const RACK_LIFT_DUR = 0.48;
const WALK_STALL_CHECK_SEC = 0.9;
const WALK_MAX_SEC = 6.5;
const BLINK_PERIOD_SEC = 3.8;
const BLINK_DURATION_SEC = 0.14;

const DEFAULT_SIGHT: SightlineQuery = {
  cueX: 0,
  cueZ: 0,
  dirX: 1,
  dirZ: 0,
  active: false,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

function polylineLength(fromX: number, fromZ: number, pts: readonly (readonly [number, number])[]): number {
  let len = 0;
  let px = fromX;
  let pz = fromZ;
  for (const pt of pts) {
    len += Math.hypot(pt[0] - px, pt[1] - pz);
    px = pt[0];
    pz = pt[1];
  }
  return len;
}

export class RefereeController {
  private spec: TableSpec;
  private phase: RefereePhase = 'standby';
  private phaseElapsed = 0;
  private phaseDuration = 0;
  private x = 0;
  private z = 0;
  private yaw = 0;
  private speed = 0;
  private walkPhase = 0;
  private idleClock = 0;
  private currentStandbyId: string | null = null;
  private waypoints: [number, number][] = [];
  private totalPathDist = 0;
  private goalYaw = 0;
  private reachHand: 'left' | 'right' | 'both' | 'none' = 'none';
  private reachTarget: readonly [number, number, number] | null = null;
  private reachWeight = 0;
  private triangleVisible = false;
  private triangleStyle: TriangleStyle = 'triangle15';
  private triangleCarryWeight = 0;
  private triangleWorldPos: readonly [number, number, number] = [0, 0, 0];
  private triangleYaw = 0;
  private gazeTarget: readonly [number, number, number] = [0, 0.02625, 0];
  private readonly queue: RefereeTask[] = [];
  private activeTask: RefereeTask | null = null;
  private pendingMoves: BallMoveOp[] = [];
  private currentMove: BallMoveOp | null = null;
  private currentSourceObj: RefereeSmartObject | null = null;
  private currentTargetObj: RefereeSmartObject | null = null;
  private pickHand: 'left' | 'right' = 'right';
  private readonly visualOverrides = new Map<number, BallVisualOverride>();
  private walkSegmentTime = 0;
  private walkStallTimer = 0;
  private walkStallAnchorX = 0;
  private walkStallAnchorZ = 0;
  private walkReplanAttempted = false;
  private lastSight: SightlineQuery = DEFAULT_SIGHT;
  private lastObstacles: readonly (readonly [number, number])[] = [];

  constructor(spec: TableSpec = TABLE_SPECS.snooker12) {
    this.spec = spec;
    this.reset(spec);
  }

  reset(spec?: TableSpec): void {
    const nextSpec = spec ?? this.spec;
    this.spec = nextSpec;
    this.phase = 'standby';
    this.phaseElapsed = 0;
    this.phaseDuration = 0;
    this.speed = 0;
    this.walkPhase = 0;
    this.idleClock = 0;
    this.waypoints = [];
    this.totalPathDist = 0;
    this.reachHand = 'none';
    this.reachTarget = null;
    this.reachWeight = 0;
    this.triangleVisible = false;
    this.triangleStyle = 'triangle15';
    this.triangleCarryWeight = 0;
    this.triangleWorldPos = [0, 0, 0];
    this.triangleYaw = 0;
    this.gazeTarget = [0, nextSpec.ballR, 0];
    this.queue.length = 0;
    this.activeTask = null;
    this.pendingMoves = [];
    this.currentMove = null;
    this.currentSourceObj = null;
    this.currentTargetObj = null;
    this.pickHand = 'right';
    this.visualOverrides.clear();

    const slot = selectStandbySmartObject(nextSpec, DEFAULT_SIGHT, [], null);
    this.currentStandbyId = slot.id;
    this.x = slot.standPos[0];
    this.z = slot.standPos[1];
    this.yaw = slot.standYaw;
    this.goalYaw = slot.standYaw;
    this.walkSegmentTime = 0;
    this.walkStallTimer = 0;
    this.walkStallAnchorX = this.x;
    this.walkStallAnchorZ = this.z;
    this.walkReplanAttempted = false;
    this.lastSight = DEFAULT_SIGHT;
    this.lastObstacles = [];
  }

  enqueue(task: RefereeTask): void {
    if (task.kind === 'rerack' || task.kind === 'replace') {
      this.queue.length = 0;
      if (this.activeTask !== null || (this.phase !== 'standby' && this.phase !== 'retreat')) {
        this.activeTask = null;
        this.pendingMoves = [];
        this.currentMove = null;
        this.currentSourceObj = null;
        this.currentTargetObj = null;
        this.visualOverrides.clear();
        this.triangleVisible = false;
        this.triangleCarryWeight = 0;
        this.reachHand = 'none';
        this.reachTarget = null;
        this.reachWeight = 0;
        this.phaseElapsed = 0;
        this.phaseDuration = 0;
        this.waypoints = [];
        this.totalPathDist = 0;
        this.phase = 'standby';
      }
      this.queue.push(task);
      return;
    }
    if (this.queue.length >= MAX_QUEUE_LEN) {
      this.queue.shift();
    }
    this.queue.push(task);
  }

  cancelNow(
    sight: SightlineQuery = this.lastSight,
    obstacles: readonly (readonly [number, number])[] = this.lastObstacles,
  ): void {
    this.queue.length = 0;
    this.activeTask = null;
    this.pendingMoves = [];
    this.currentMove = null;
    this.currentSourceObj = null;
    this.currentTargetObj = null;
    this.visualOverrides.clear();
    this.triangleVisible = false;
    this.triangleCarryWeight = 0;
    this.reachHand = 'none';
    this.reachTarget = null;
    this.reachWeight = 0;
    this.phaseElapsed = 0;
    this.phaseDuration = 0;

    if (this.phase === 'standby') {
      this.waypoints = [];
      this.totalPathDist = 0;
      return;
    }

    const slot = selectStandbySmartObject(this.spec, sight, obstacles, this.currentStandbyId);
    this.currentStandbyId = slot.id;
    if (Math.hypot(slot.standPos[0] - this.x, slot.standPos[1] - this.z) <= ARRIVE_EPS) {
      this.x = slot.standPos[0];
      this.z = slot.standPos[1];
      this.yaw = slot.standYaw;
      this.goalYaw = slot.standYaw;
      this.waypoints = [];
      this.totalPathDist = 0;
      this.phase = 'standby';
    } else {
      this.setPathTo(slot.standPos, slot.standYaw, this.spec, sight, obstacles);
      this.phase = 'retreat';
    }
  }

  isBusy(): boolean {
    return this.activeTask !== null || this.queue.length > 0;
  }

  getPhase(): RefereePhase {
    return this.phase;
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  getActiveTaskKind(): RefereeTask['kind'] | null {
    return this.activeTask?.kind ?? null;
  }

  getVisualOverrides(handSockets?: {
    left: readonly [number, number, number];
    right: readonly [number, number, number];
  }): Map<number, BallVisualOverride> {
    const out = new Map<number, BallVisualOverride>();
    for (const [ball, ov] of this.visualOverrides) {
      if (ov.mode === 'held' && ov.hand && handSockets) {
        out.set(ball, {
          ...ov,
          pos: handSockets[ov.hand],
        });
      } else {
        out.set(ball, ov);
      }
    }
    return out;
  }

  private computeCarriedTrianglePos(): readonly [number, number, number] {
    const fwdX = Math.cos(this.yaw);
    const fwdZ = Math.sin(this.yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    return [
      this.x + fwdX * 0.22 + rightX * 0.25,
      -0.08,
      this.z + fwdZ * 0.22 + rightZ * 0.25,
    ];
  }

  private resetWalkWatchdog(): void {
    this.walkSegmentTime = 0;
    this.walkStallTimer = 0;
    this.walkStallAnchorX = this.x;
    this.walkStallAnchorZ = this.z;
    this.walkReplanAttempted = false;
  }

  private setPathTo(
    targetPos: readonly [number, number],
    targetYaw: number,
    spec: TableSpec,
    sight: SightlineQuery,
    obstacles: readonly (readonly [number, number])[],
  ): void {
    this.waypoints = planRefereePath([this.x, this.z], targetPos, spec, sight, obstacles);
    this.totalPathDist = polylineLength(this.x, this.z, this.waypoints);
    this.goalYaw = targetYaw;
    this.phaseElapsed = 0;
    this.phaseDuration = 0;
    this.resetWalkWatchdog();
  }

  private resolveSourceSmartObject(
    move: BallMoveOp,
    spec: TableSpec,
    obstacles: readonly (readonly [number, number])[],
  ): RefereeSmartObject {
    const prefZ: -1 | 1 = this.z <= 0 ? -1 : 1;
    if (move.fromPocketId !== null) {
      const objects = buildRefereeSmartObjects(spec);
      const pocketObj = objects.find((o) => o.id === `pocket-${move.fromPocketId}`);
      if (pocketObj) {
        const blocked = obstacles.some(
          (obs) => Math.hypot(pocketObj.standPos[0] - obs[0], pocketObj.standPos[1] - obs[1]) < 0.56,
        );
        if (!blocked) return pocketObj;
        return resolveTargetSmartObject(
          pocketObj.reachTarget[0],
          pocketObj.reachTarget[2],
          spec,
          obstacles,
          pocketObj.id,
          pocketObj.hand === 'both' ? undefined : pocketObj.hand,
          prefZ,
        );
      }
    }
    return resolveTargetSmartObject(
      move.from[0],
      move.from[2],
      spec,
      obstacles,
      `pick-${move.ball}`,
      undefined,
      prefZ,
    );
  }

  private beginTask(
    task: RefereeTask,
    spec: TableSpec,
    sight: SightlineQuery,
    obstacles: readonly (readonly [number, number])[],
  ): void {
    this.activeTask = task;
    this.visualOverrides.clear();
    this.currentMove = null;
    this.currentSourceObj = null;
    this.currentTargetObj = null;
    this.reachHand = 'none';
    this.reachTarget = null;
    this.reachWeight = 0;

    if (task.kind === 'rerack') {
      for (const rb of task.rackBalls) {
        this.visualOverrides.set(rb.ball, { mode: 'hidden', suppressShadow: true });
      }
      const animMoves = task.spotMoves.filter((sm) => !sm.instantOnly);
      for (const sm of animMoves) {
        this.visualOverrides.set(
          sm.ball,
          sm.fromPocketId !== null
            ? { mode: 'hidden', suppressShadow: true }
            : { mode: 'worldPos', pos: sm.from, suppressShadow: false },
        );
      }
      this.pendingMoves = animMoves;
      this.triangleVisible = true;
      this.triangleStyle = task.triangleStyle;
      this.triangleCarryWeight = 1;
      this.triangleWorldPos = this.computeCarriedTrianglePos();
      this.triangleYaw = this.yaw;

      const rackZone = buildRefereeSmartObjects(spec).find((o) => o.kind === 'rackZone')!;
      this.currentSourceObj = rackZone;
      this.reachHand = 'both';
      this.reachTarget = [task.rackCenter[0], spec.ballR, task.rackCenter[1]];
      this.setPathTo(rackZone.standPos, rackZone.standYaw, spec, sight, obstacles);
      this.phase = 'walkToSource';
      return;
    }

    const animMoves = task.moves.filter((m) => !m.instantOnly);
    for (const m of animMoves) {
      this.visualOverrides.set(
        m.ball,
        m.fromPocketId !== null
          ? { mode: 'hidden', suppressShadow: true }
          : { mode: 'worldPos', pos: m.from, suppressShadow: false },
      );
    }
    this.pendingMoves = animMoves;
    this.advanceMoveOrFinish(spec, sight, obstacles);
  }

  private advanceMoveOrFinish(
    spec: TableSpec,
    sight: SightlineQuery,
    obstacles: readonly (readonly [number, number])[],
  ): void {
    while (this.pendingMoves.length > 0 && this.pendingMoves[0].instantOnly) {
      const instantMove = this.pendingMoves.shift()!;
      this.visualOverrides.delete(instantMove.ball);
    }

    if (this.pendingMoves.length > 0) {
      const nextMove = this.pendingMoves.shift()!;
      this.currentMove = nextMove;
      const srcObj = this.resolveSourceSmartObject(nextMove, spec, obstacles);
      this.currentSourceObj = srcObj;
      this.currentTargetObj = null;
      this.pickHand = srcObj.hand === 'left' ? 'left' : 'right';
      this.reachHand = this.pickHand;
      this.reachTarget = srcObj.reachTarget;
      this.reachWeight = 0;
      this.setPathTo(srcObj.standPos, srcObj.standYaw, spec, sight, obstacles);
      this.phase = 'walkToSource';
      return;
    }

    this.visualOverrides.clear();
    this.activeTask = null;
    this.currentMove = null;
    this.currentSourceObj = null;
    this.currentTargetObj = null;
    this.triangleVisible = false;
    this.triangleCarryWeight = 0;
    this.reachHand = 'none';
    this.reachTarget = null;
    this.reachWeight = 0;

    const slot = selectStandbySmartObject(spec, sight, obstacles, this.currentStandbyId);
    this.currentStandbyId = slot.id;
    this.setPathTo(slot.standPos, slot.standYaw, spec, sight, obstacles);
    this.phase = 'retreat';
  }

  private startCarryToTarget(
    spec: TableSpec,
    sight: SightlineQuery,
    obstacles: readonly (readonly [number, number])[],
  ): void {
    const move = this.currentMove!;
    const targetObj = resolveTargetSmartObject(
      move.to[0],
      move.to[1],
      spec,
      obstacles,
      `place-${move.ball}`,
      this.pickHand,
      this.z <= 0 ? -1 : 1,
    );
    this.currentTargetObj = targetObj;
    this.reachHand = this.pickHand;
    this.reachTarget = null;
    this.reachWeight = 0;
    this.visualOverrides.set(move.ball, {
      mode: 'held',
      hand: this.pickHand,
      suppressShadow: true,
    });
    this.setPathTo(targetObj.standPos, targetObj.standYaw, spec, sight, obstacles);
    this.phase = 'carryToTarget';
  }

  private advanceWalk(
    dt: number,
    spec: TableSpec,
    obstacles: readonly (readonly [number, number])[],
  ): 'arrived' | 'walking' | 'stalled' {
    if (this.waypoints.length === 0) {
      this.yaw = this.goalYaw;
      return 'arrived';
    }

    this.walkSegmentTime += dt;
    this.walkStallTimer += dt;

    const finalWp = this.waypoints[this.waypoints.length - 1];
    const distToGoal = Math.hypot(finalWp[0] - this.x, finalWp[1] - this.z);

    const maxWalkSec = Math.max(WALK_MAX_SEC, this.totalPathDist / WALK_SPEED + 2.5);
    if (this.walkSegmentTime >= maxWalkSec) {
      return 'stalled';
    }

    if (this.walkStallTimer >= WALK_STALL_CHECK_SEC) {
      const progress = Math.hypot(this.x - this.walkStallAnchorX, this.z - this.walkStallAnchorZ);
      this.walkStallTimer = 0;
      this.walkStallAnchorX = this.x;
      this.walkStallAnchorZ = this.z;
      if (progress < 0.05 && distToGoal > 0.08) {
        if (!this.walkReplanAttempted) {
          this.walkReplanAttempted = true;
          this.waypoints = planRefereePath([this.x, this.z], finalWp, spec, this.lastSight, obstacles);
          this.totalPathDist = polylineLength(this.x, this.z, this.waypoints);
        } else {
          return 'stalled';
        }
      }
    }

    const updatedFinal = this.waypoints[this.waypoints.length - 1];
    if (!updatedFinal) return 'arrived';
    const curGoalDist = Math.hypot(updatedFinal[0] - this.x, updatedFinal[1] - this.z);

    if (this.waypoints.length === 1 && curGoalDist <= MOTION_WARP_DIST) {
      const stepLen = Math.min(curGoalDist, WALK_SPEED * dt);
      let nx = updatedFinal[0];
      let nz = updatedFinal[1];
      if (curGoalDist > 1e-6) {
        nx = this.x + ((updatedFinal[0] - this.x) / curGoalDist) * stepLen;
        nz = this.z + ((updatedFinal[1] - this.z) / curGoalDist) * stepLen;
      }
      const rem = Math.hypot(updatedFinal[0] - nx, updatedFinal[1] - nz);
      const warpU = 1 - clamp(rem / MOTION_WARP_DIST, 0, 1);

      if (rem <= ARRIVE_EPS || stepLen >= curGoalDist - 1e-7) {
        const moved = Math.hypot(updatedFinal[0] - this.x, updatedFinal[1] - this.z);
        this.x = updatedFinal[0];
        this.z = updatedFinal[1];
        this.yaw = this.goalYaw;
        this.waypoints.shift();
        if (dt > 0) this.speed = moved / dt;
        if (this.speed > 0.05) this.walkPhase += this.speed * dt * 2.4;
        return 'arrived';
      }

      const moved = Math.hypot(nx - this.x, nz - this.z);
      this.x = nx;
      this.z = nz;
      const yawAlpha = Math.max(1 - Math.exp(-dt * 12), warpU);
      this.yaw = lerpAngle(this.yaw, this.goalYaw, yawAlpha);
      if (dt > 0) this.speed = moved / dt;
      if (this.speed > 0.05) this.walkPhase += this.speed * dt * 2.4;
      return 'walking';
    }

    let budget = WALK_SPEED * dt;
    let totalMoved = 0;

    while (budget > 1e-6 && this.waypoints.length > 0) {
      const wp = this.waypoints[0];
      const segDx = wp[0] - this.x;
      const segDz = wp[1] - this.z;
      const segDist = Math.hypot(segDx, segDz);

      if (segDist <= ARRIVE_EPS) {
        this.x = wp[0];
        this.z = wp[1];
        this.waypoints.shift();
        continue;
      }

      if (this.waypoints.length === 1 && segDist <= MOTION_WARP_DIST) {
        const stepLen = Math.min(segDist, budget);
        const nx = this.x + (segDx / segDist) * stepLen;
        const nz = this.z + (segDz / segDist) * stepLen;
        const rem = Math.hypot(wp[0] - nx, wp[1] - nz);
        const warpU = 1 - clamp(rem / MOTION_WARP_DIST, 0, 1);
        totalMoved += Math.hypot(nx - this.x, nz - this.z);
        this.x = nx;
        this.z = nz;
        this.yaw = lerpAngle(this.yaw, this.goalYaw, Math.max(1 - Math.exp(-dt * 12), warpU));
        if (rem <= ARRIVE_EPS) {
          this.x = wp[0];
          this.z = wp[1];
          this.yaw = this.goalYaw;
          this.waypoints.shift();
        }
        break;
      }

      const stepLen = Math.min(segDist, budget);
      const vx = (segDx / segDist) * WALK_SPEED;
      const vz = (segDz / segDist) * WALK_SPEED;
      let rawX = this.x + (segDx / segDist) * stepLen;
      let rawZ = this.z + (segDz / segDist) * stepLen;

      const remToFinal = Math.hypot(updatedFinal[0] - rawX, updatedFinal[1] - rawZ);
      if (remToFinal > MOTION_WARP_DIST + 0.04) {
        [rawX, rawZ] = applyLocalAvoidance(rawX, rawZ, vx, vz, spec, obstacles);
      } else {
        [rawX, rawZ] = clampOutsideTable(rawX, rawZ, spec, 0.20);
      }

      const stepMoved = Math.hypot(rawX - this.x, rawZ - this.z);
      if (stepMoved > 1e-5) {
        const moveYaw = Math.atan2(rawZ - this.z, rawX - this.x);
        this.yaw = lerpAngle(this.yaw, moveYaw, 1 - Math.exp(-dt * 10));
      }
      this.x = rawX;
      this.z = rawZ;
      totalMoved += stepMoved;
      budget -= stepLen;

      if (stepLen >= segDist - ARRIVE_EPS && this.waypoints.length > 1) {
        this.waypoints.shift();
      }
    }

    if (dt > 0) this.speed = totalMoved / dt;
    if (this.speed > 0.05) this.walkPhase += this.speed * dt * 2.4;

    return this.waypoints.length === 0 ? 'arrived' : 'walking';
  }

  private computeBlink(clock: number): number {
    const phase = clock % BLINK_PERIOD_SEC;
    if (phase > BLINK_DURATION_SEC) return 0;
    const u = phase / BLINK_DURATION_SEC;
    return Math.sin(u * Math.PI);
  }

  step(params: {
    dt: number;
    spec: TableSpec;
    sight: SightlineQuery;
    ballFocus: readonly [number, number, number];
    shooterEye: readonly [number, number, number];
    playerPositions: readonly (readonly [number, number])[];
    ballsMoving: boolean;
  }): RefereeMotionState {
    const { dt, spec, sight, ballFocus, shooterEye, playerPositions, ballsMoving } = params;
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    this.spec = spec;
    this.lastSight = sight;
    this.lastObstacles = playerPositions;
    this.idleClock += safeDt;
    this.speed = 0;

    if (this.phase === 'standby') {
      if (!ballsMoving && this.queue.length > 0) {
        const nextTask = this.queue.shift()!;
        this.beginTask(nextTask, spec, sight, playerPositions);
      } else {
        const bestSlot = selectStandbySmartObject(spec, sight, playerPositions, this.currentStandbyId);
        if (bestSlot.id !== this.currentStandbyId) {
          this.currentStandbyId = bestSlot.id;
          this.setPathTo(bestSlot.standPos, bestSlot.standYaw, spec, sight, playerPositions);
          this.phase = 'retreat';
        } else {
          const distToSlot = Math.hypot(bestSlot.standPos[0] - this.x, bestSlot.standPos[1] - this.z);
          if (distToSlot > 0.02) {
            this.setPathTo(bestSlot.standPos, bestSlot.standYaw, spec, sight, playerPositions);
            this.phase = 'retreat';
          } else {
            const lookTarget = ballsMoving ? ballFocus : [0, spec.ballR, 0] as const;
            const desiredYaw = Math.atan2(lookTarget[2] - this.z, lookTarget[0] - this.x);
            this.yaw = lerpAngle(this.yaw, desiredYaw, 1 - Math.exp(-safeDt * 6));
          }
        }
      }
    }

    if (this.phase === 'walkToSource') {
      const walkRes = this.advanceWalk(safeDt, spec, playerPositions);
      if (this.activeTask?.kind === 'rerack' && this.currentMove === null) {
        this.triangleVisible = true;
        this.triangleCarryWeight = 1;
        this.triangleWorldPos = this.computeCarriedTrianglePos();
        this.triangleYaw = this.yaw;
      }
      if (walkRes === 'stalled') {
        if (this.activeTask?.kind === 'rerack' && this.currentMove === null) {
          const rackZone = this.currentSourceObj;
          if (rackZone) {
            this.x = rackZone.standPos[0];
            this.z = rackZone.standPos[1];
            this.yaw = rackZone.standYaw;
          }
          this.phase = 'rackLower';
          this.phaseElapsed = 0;
          this.phaseDuration = RACK_LOWER_DUR;
        } else {
          if (this.currentMove) this.visualOverrides.delete(this.currentMove.ball);
          this.advanceMoveOrFinish(spec, sight, playerPositions);
        }
      } else if (walkRes === 'arrived') {
        if (this.activeTask?.kind === 'rerack' && this.currentMove === null) {
          this.phase = 'rackLower';
          this.phaseElapsed = 0;
          this.phaseDuration = RACK_LOWER_DUR;
        } else {
          this.phase = 'reachAndPick';
          this.phaseElapsed = 0;
          this.phaseDuration = REACH_PICK_DUR;
        }
      }
    } else if (this.phase === 'reachAndPick') {
      this.phaseElapsed += safeDt;
      const t = clamp(this.phaseElapsed / REACH_PICK_DUR, 0, 1);
      const move = this.currentMove!;
      this.reachHand = this.pickHand;
      this.reachTarget = this.currentSourceObj?.reachTarget ?? move.from;
      this.reachWeight = t < 0.5 ? smoothstep(t / 0.5) : 1 - smoothstep((t - 0.5) / 0.5);

      if (t < 0.50) {
        if (move.fromPocketId !== null) {
          if (t < 0.35) {
            this.visualOverrides.set(move.ball, { mode: 'hidden', suppressShadow: true });
          } else {
            const u = (t - 0.35) / 0.15;
            const emergeY = lerp(move.from[1] - 0.03, spec.ballR, u);
            this.visualOverrides.set(move.ball, {
              mode: 'worldPos',
              pos: [move.from[0], emergeY, move.from[2]],
              suppressShadow: true,
            });
          }
        } else {
          this.visualOverrides.set(move.ball, {
            mode: 'worldPos',
            pos: move.from,
            suppressShadow: false,
          });
        }
      } else {
        this.visualOverrides.set(move.ball, {
          mode: 'held',
          hand: this.pickHand,
          suppressShadow: true,
        });
      }

      if (t >= 1) {
        this.startCarryToTarget(spec, sight, playerPositions);
      }
    } else if (this.phase === 'carryToTarget') {
      const move = this.currentMove!;
      this.visualOverrides.set(move.ball, {
        mode: 'held',
        hand: this.pickHand,
        suppressShadow: true,
      });
      this.reachHand = this.pickHand;
      this.reachTarget = null;
      this.reachWeight = 0;
      const walkRes = this.advanceWalk(safeDt, spec, playerPositions);

      if (walkRes === 'stalled') {
        this.visualOverrides.delete(move.ball);
        this.advanceMoveOrFinish(spec, sight, playerPositions);
      } else if (walkRes === 'arrived') {
        this.phase = 'reachAndPlace';
        this.phaseElapsed = 0;
        this.phaseDuration = REACH_PLACE_DUR;
      }
    } else if (this.phase === 'reachAndPlace') {
      this.phaseElapsed += safeDt;
      const t = clamp(this.phaseElapsed / REACH_PLACE_DUR, 0, 1);
      const move = this.currentMove!;
      const placePos: readonly [number, number, number] = [move.to[0], spec.ballR, move.to[1]];
      this.reachHand = this.pickHand;
      this.reachTarget = placePos;
      this.reachWeight = t < 0.55 ? smoothstep(t / 0.55) : 1 - smoothstep((t - 0.55) / 0.45);

      if (t < 0.55) {
        this.visualOverrides.set(move.ball, {
          mode: 'held',
          hand: this.pickHand,
          suppressShadow: true,
        });
      } else {
        this.visualOverrides.set(move.ball, {
          mode: 'worldPos',
          pos: placePos,
          suppressShadow: false,
        });
      }

      if (t >= 1) {
        this.visualOverrides.delete(move.ball);
        this.advanceMoveOrFinish(spec, sight, playerPositions);
      }
    } else if (this.phase === 'rackLower') {
      const task = this.activeTask as Extract<RefereeTask, { kind: 'rerack' }>;
      this.phaseElapsed += safeDt;
      const t = clamp(this.phaseElapsed / RACK_LOWER_DUR, 0, 1);
      const carryPos = this.computeCarriedTrianglePos();
      const hoverY = spec.railTopH + 0.16;

      this.triangleVisible = true;
      this.triangleStyle = task.triangleStyle;
      this.reachHand = 'both';
      this.reachTarget = [task.rackCenter[0], spec.ballR, task.rackCenter[1]];

      if (t < 0.45) {
        const p = smoothstep(t / 0.45);
        const arcY = lerp(carryPos[1], hoverY, Math.sin((p * Math.PI) / 2));
        this.triangleCarryWeight = 1 - p;
        this.triangleWorldPos = [
          lerp(carryPos[0], task.rackCenter[0], p),
          arcY,
          lerp(carryPos[2], task.rackCenter[1], p),
        ];
        this.triangleYaw = lerpAngle(this.yaw, 0, p * 0.7);
        this.reachTarget = [
          task.rackCenter[0],
          Math.max(spec.ballR, hoverY),
          task.rackCenter[1],
        ];
        this.reachWeight = p * 0.85;
      } else {
        const p = smoothstep((t - 0.45) / 0.55);
        this.triangleCarryWeight = 0;
        const curY = lerp(hoverY, 0.01, p);
        this.triangleWorldPos = [
          task.rackCenter[0],
          curY,
          task.rackCenter[1],
        ];
        this.triangleYaw = lerpAngle(this.yaw, 0, 0.7 + 0.3 * p);
        this.reachTarget = [
          task.rackCenter[0],
          Math.max(spec.ballR, curY),
          task.rackCenter[1],
        ];
        this.reachWeight = lerp(0.85, 1.0, p);
      }

      if (t >= 1) {
        this.phase = 'rackSettle';
        this.phaseElapsed = 0;
        this.phaseDuration = RACK_SETTLE_DUR;
      }
    } else if (this.phase === 'rackSettle') {
      const task = this.activeTask as Extract<RefereeTask, { kind: 'rerack' }>;
      this.phaseElapsed += safeDt;
      const t = clamp(this.phaseElapsed / RACK_SETTLE_DUR, 0, 1);
      const u = smoothstep(t);

      this.triangleVisible = true;
      this.triangleCarryWeight = 0;
      this.triangleWorldPos = [task.rackCenter[0], 0.01, task.rackCenter[1]];
      this.triangleYaw = 0;
      this.reachHand = 'both';
      this.reachTarget = [task.rackCenter[0], spec.ballR, task.rackCenter[1]];
      this.reachWeight = 1;

      const spread = (1 - u) * 0.035;
      for (const rb of task.rackBalls) {
        const dx = rb.to[0] - task.rackCenter[0];
        const dz = rb.to[1] - task.rackCenter[1];
        const len = Math.hypot(dx, dz);
        const ex = len > 1e-6 ? (dx / len) * spread : 0;
        const ez = len > 1e-6 ? (dz / len) * spread : 0;
        this.visualOverrides.set(rb.ball, {
          mode: 'worldPos',
          pos: [rb.to[0] + ex, spec.ballR, rb.to[1] + ez],
          suppressShadow: false,
        });
      }

      if (t >= 1) {
        for (const rb of task.rackBalls) {
          this.visualOverrides.delete(rb.ball);
        }
        this.phase = 'rackLift';
        this.phaseElapsed = 0;
        this.phaseDuration = RACK_LIFT_DUR;
      }
    } else if (this.phase === 'rackLift') {
      const task = this.activeTask as Extract<RefereeTask, { kind: 'rerack' }>;
      this.phaseElapsed += safeDt;
      const t = clamp(this.phaseElapsed / RACK_LIFT_DUR, 0, 1);
      const carryPos = this.computeCarriedTrianglePos();
      const hoverY = spec.railTopH + 0.16;

      this.triangleVisible = true;
      this.reachHand = 'both';
      this.reachTarget = [task.rackCenter[0], spec.ballR, task.rackCenter[1]];

      if (t < 0.45) {
        const p = smoothstep(t / 0.45);
        this.triangleCarryWeight = 0;
        const curY = lerp(0.01, hoverY, p);
        this.triangleWorldPos = [
          task.rackCenter[0],
          curY,
          task.rackCenter[1],
        ];
        this.triangleYaw = lerpAngle(0, this.yaw, p * 0.25);
        this.reachTarget = [
          task.rackCenter[0],
          Math.max(spec.ballR, curY),
          task.rackCenter[1],
        ];
        this.reachWeight = 1;
      } else {
        const p = smoothstep((t - 0.45) / 0.55);
        this.triangleCarryWeight = p;
        this.triangleWorldPos = [
          lerp(task.rackCenter[0], carryPos[0], p),
          lerp(hoverY, 0.02, p),
          lerp(task.rackCenter[1], carryPos[2], p),
        ];
        this.triangleYaw = lerpAngle(0, this.yaw, 0.25 + 0.75 * p);
        this.reachTarget = [
          task.rackCenter[0],
          Math.max(spec.ballR, hoverY),
          task.rackCenter[1],
        ];
        this.reachWeight = 1 - smoothstep(p);
      }

      if (t >= 1) {
        this.triangleVisible = false;
        this.triangleCarryWeight = 0;
        this.advanceMoveOrFinish(spec, sight, playerPositions);
      }
    } else if (this.phase === 'retreat') {
      if (!ballsMoving && this.queue.length > 0 && !this.activeTask) {
        const nextTask = this.queue.shift()!;
        this.beginTask(nextTask, spec, sight, playerPositions);
      } else {
        const bestSlot = selectStandbySmartObject(spec, sight, playerPositions, this.currentStandbyId);
        const goalWp = this.waypoints.length > 0 ? this.waypoints[this.waypoints.length - 1] : null;
        if (
          bestSlot.id !== this.currentStandbyId
          || (goalWp && sight.active && isPointInSightlineCone(goalWp[0], goalWp[1], sight))
        ) {
          this.currentStandbyId = bestSlot.id;
          this.setPathTo(bestSlot.standPos, bestSlot.standYaw, spec, sight, playerPositions);
        }
        const walkRes = this.advanceWalk(safeDt, spec, playerPositions);
        if (walkRes === 'arrived' || walkRes === 'stalled') {
          this.waypoints = [];
          this.phase = 'standby';
          this.phaseElapsed = 0;
          this.phaseDuration = 0;
          this.reachHand = 'none';
          this.reachTarget = null;
          this.reachWeight = 0;
        }
      }
    }

    let phaseProgress = 0;
    if (this.phaseDuration > 0) {
      phaseProgress = clamp(this.phaseElapsed / this.phaseDuration, 0, 1);
    } else if (this.phase === 'walkToSource' || this.phase === 'carryToTarget' || this.phase === 'retreat') {
      const remDist = polylineLength(this.x, this.z, this.waypoints);
      phaseProgress = this.totalPathDist > 1e-4 ? clamp(1 - remDist / this.totalPathDist, 0, 1) : 1;
    }

    if (this.phase === 'standby') {
      this.gazeTarget = ballsMoving
        ? [ballFocus[0], ballFocus[1], ballFocus[2]]
        : sight.active
          ? [sight.cueX, spec.ballR, sight.cueZ]
          : [shooterEye[0], shooterEye[1], shooterEye[2]];
    } else if (this.phase === 'carryToTarget' && this.currentMove) {
      this.gazeTarget = [this.currentMove.to[0], spec.ballR, this.currentMove.to[1]];
    } else if (this.reachTarget !== null) {
      this.gazeTarget = this.reachTarget;
    } else {
      this.gazeTarget = [ballFocus[0], ballFocus[1], ballFocus[2]];
    }

    const smile = this.phase === 'standby' || this.phase === 'retreat' ? 0.22 : 0.08;
    const attentive =
      this.phase === 'reachAndPick'
      || this.phase === 'reachAndPlace'
      || this.phase === 'rackLower'
      || this.phase === 'rackSettle'
      || this.phase === 'rackLift'
        ? 0.85
        : this.phase === 'walkToSource' || this.phase === 'carryToTarget'
          ? 0.55
          : ballsMoving
            ? 0.45
            : 0.25;

    return {
      visible: true,
      phase: this.phase,
      phaseProgress,
      activeTaskKind: this.activeTask?.kind ?? null,
      x: this.x,
      z: this.z,
      yaw: wrapAngle(this.yaw),
      speed: this.speed,
      walkPhase: this.walkPhase,
      reachHand: this.reachHand,
      reachTarget: this.reachTarget,
      reachWeight: this.reachWeight,
      triangleProp: {
        visible: this.triangleVisible,
        style: this.triangleStyle,
        carryWeight: this.triangleCarryWeight,
        worldPos: this.triangleWorldPos,
        yaw: wrapAngle(this.triangleYaw),
      },
      gazeTarget: this.gazeTarget,
      expressions: {
        blink: this.computeBlink(this.idleClock),
        smile,
        attentive,
      },
      idleClock: this.idleClock,
    };
  }
}
