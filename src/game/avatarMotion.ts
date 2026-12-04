import { getEmoteDef } from '../../shared/avatar.ts';
import type { AvatarActivity, EmoteId, SeatPresence } from '../../shared/avatar.ts';
import { ROOM_HX, ROOM_HZ } from '../../shared/constants.ts';
import type { TableSpec } from '../../shared/variants.ts';
import {
  SmartZoneAllocator,
  clampOutsideTable,
  isPointInSightlineCone,
} from './smartZones.ts';
import type { SightlineQuery, SmartSlotKind } from './smartZones.ts';

export const INTERP_DELAY_SEC = 0.10;

const MAX_SNAPSHOTS = 16;
const MAX_EXTRAP_SEC = 0.08;
const PRESENCE_STALE_SEC = 4.0;
const OFF_TURN_WALK_SPEED = 1.8;
const ACTIVE_TRANSITION_SPEED = 3.6;
const ARRIVE_DIST = 0.065;
const EMOTE_FADE_IN_SEC = 0.16;
const EMOTE_FADE_OUT_SEC = 0.24;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

export function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function lerpAngle(a: number, b: number, t: number): number {
  const delta = wrapAngle(b - a);
  return wrapAngle(a + delta * t);
}

function normalizeXZ(dx: number, dz: number, fallbackX = 1, fallbackZ = 0): [number, number] {
  const len = Math.hypot(dx, dz);
  if (len > 1e-6) return [dx / len, dz / len];
  const flen = Math.hypot(fallbackX, fallbackZ);
  if (flen > 1e-6) return [fallbackX / flen, fallbackZ / flen];
  return [1, 0];
}

function clonePresence(p: SeatPresence): SeatPresence {
  return {
    m: p.m,
    x: p.x,
    z: p.z,
    yaw: p.yaw,
    ey: p.ey,
    cx: p.cx,
    cz: p.cz,
    dx: p.dx,
    dz: p.dz,
    el: p.el,
    oa: p.oa,
    ob: p.ob,
    pull: p.pull,
    ...(p.ch !== undefined ? { ch: p.ch } : {}),
    ...(p.rest !== undefined ? { rest: p.rest } : {}),
    ...(p.slot !== undefined ? { slot: p.slot } : {}),
    ...(p.seq !== undefined ? { seq: p.seq } : {}),
  };
}

function interpolatePresence(a: SeatPresence, b: SeatPresence, t: number): SeatPresence {
  const rawDx = lerp(a.dx, b.dx, t);
  const rawDz = lerp(a.dz, b.dz, t);
  const [dx, dz] = normalizeXZ(rawDx, rawDz, b.dx, b.dz);

  const el = clamp(lerp(a.el, b.el, t), 0, Math.PI * 0.48);
  let oa = lerp(a.oa, b.oa, t);
  let ob = lerp(a.ob, b.ob, t);
  const oLen = Math.hypot(oa, ob);
  if (oLen > 0.92) {
    oa = (oa / oLen) * 0.92;
    ob = (ob / oLen) * 0.92;
  }
  const pull = clamp(lerp(a.pull, b.pull, t), -0.35, 0.6);

  const hasCh = a.ch !== undefined || b.ch !== undefined;
  const ch = hasCh ? clamp(lerp(a.ch ?? 0, b.ch ?? 0, t), 0, 1) : undefined;
  const discrete = t < 0.5 ? a : b;

  return {
    m: discrete.m,
    x: lerp(a.x, b.x, t),
    z: lerp(a.z, b.z, t),
    yaw: lerpAngle(a.yaw, b.yaw, t),
    ey: lerp(a.ey, b.ey, t),
    cx: lerp(a.cx, b.cx, t),
    cz: lerp(a.cz, b.cz, t),
    dx,
    dz,
    el,
    oa,
    ob,
    pull,
    ...(ch !== undefined ? { ch } : {}),
    ...(discrete.rest !== undefined ? { rest: discrete.rest } : {}),
    ...(discrete.slot !== undefined ? { slot: discrete.slot } : {}),
    ...(b.seq !== undefined ? { seq: b.seq } : a.seq !== undefined ? { seq: a.seq } : {}),
  };
}

interface SnapshotEntry {
  readonly recvTime: number;
  readonly presence: SeatPresence;
}

export class SnapshotBuffer {
  private readonly entries: SnapshotEntry[] = [];
  private maxSeq: number | null = null;

  get count(): number {
    return this.entries.length;
  }

  clear(): void {
    this.entries.length = 0;
    this.maxSeq = null;
  }

  latest(): SeatPresence | null {
    if (this.entries.length === 0) return null;
    return clonePresence(this.entries[this.entries.length - 1].presence);
  }

  push(presence: SeatPresence, recvTimeSec: number): void {
    if (!Number.isFinite(recvTimeSec)) return;
    if (presence.seq !== undefined) {
      if (this.maxSeq !== null && presence.seq < this.maxSeq) {
        return;
      }
      this.maxSeq = presence.seq;
    }

    const entry: SnapshotEntry = {
      recvTime: recvTimeSec,
      presence: clonePresence(presence),
    };

    const n = this.entries.length;
    if (n === 0 || recvTimeSec > this.entries[n - 1].recvTime) {
      this.entries.push(entry);
    } else if (Math.abs(recvTimeSec - this.entries[n - 1].recvTime) <= 1e-9) {
      this.entries[n - 1] = entry;
    } else {
      let idx = n;
      while (idx > 0 && this.entries[idx - 1].recvTime > recvTimeSec) {
        idx--;
      }
      if (idx > 0 && Math.abs(this.entries[idx - 1].recvTime - recvTimeSec) <= 1e-9) {
        this.entries[idx - 1] = entry;
      } else {
        this.entries.splice(idx, 0, entry);
      }
    }

    while (this.entries.length > MAX_SNAPSHOTS) {
      this.entries.shift();
    }
  }

  sample(nowSec: number): SeatPresence | null {
    const n = this.entries.length;
    if (n === 0) return null;
    if (n === 1) return clonePresence(this.entries[0].presence);

    const renderTime = nowSec - INTERP_DELAY_SEC;
    if (renderTime <= this.entries[0].recvTime) {
      return clonePresence(this.entries[0].presence);
    }

    const last = this.entries[n - 1];
    if (renderTime >= last.recvTime) {
      const over = renderTime - last.recvTime;
      const prev = this.entries[n - 2];
      const span = last.recvTime - prev.recvTime;
      if (over <= 1e-6 || span < 0.008 || prev.presence.m !== last.presence.m) {
        return clonePresence(last.presence);
      }
      const clampedOver = Math.min(MAX_EXTRAP_SEC, over);
      const t = 1 + clampedOver / span;
      return interpolatePresence(prev.presence, last.presence, t);
    }

    for (let i = n - 2; i >= 0; i--) {
      const a = this.entries[i];
      const b = this.entries[i + 1];
      if (renderTime >= a.recvTime && renderTime <= b.recvTime) {
        const span = b.recvTime - a.recvTime;
        const t = span > 1e-6 ? clamp((renderTime - a.recvTime) / span, 0, 1) : 1;
        return interpolatePresence(a.presence, b.presence, t);
      }
    }

    return clonePresence(last.presence);
  }
}

export interface ActiveEmoteState {
  readonly emote: EmoteId;
  readonly elapsed: number;
  readonly duration: number;
  readonly weight: number;
  readonly phase: number;
}

export interface ResolvedSeatMotion {
  readonly seat: number;
  readonly activity: AvatarActivity;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly speed: number;
  readonly walkPhase: number;
  readonly aimCueX: number;
  readonly aimCueZ: number;
  readonly aimDirX: number;
  readonly aimDirZ: number;
  readonly aimEl: number;
  readonly aimOa: number;
  readonly aimOb: number;
  readonly pull: number;
  readonly chalkPhase: number;
  readonly usingRest: boolean;
  readonly slotKind: SmartSlotKind | null;
  readonly slotSeatY: number;
  readonly activeEmote: ActiveEmoteState | null;
  readonly gazeTarget: readonly [number, number, number];
  readonly idleClock: number;
}

export interface StrokeOverride {
  readonly cx: number;
  readonly cz: number;
  readonly dx: number;
  readonly dz: number;
  readonly el: number;
  readonly oa: number;
  readonly ob: number;
  readonly pull: number;
  readonly usingRest: boolean;
  readonly stage: string;
}

export interface AvatarMotionStepParams {
  readonly dt: number;
  readonly nowSec: number;
  readonly playerCount: number;
  readonly activeSeat: number;
  readonly localSeat: number | null;
  readonly spec: TableSpec;
  readonly activeSight: SightlineQuery;
  readonly ballFocus: readonly [number, number, number];
  readonly shooterEye: readonly [number, number, number];
  readonly muteOpponentEmotes: boolean;
}

interface SeatEmoteTrack {
  emote: EmoteId;
  elapsed: number;
  duration: number;
}

interface SeatInternalState {
  readonly buffer: SnapshotBuffer;
  lastRecvTimeSec: number;
  initialized: boolean;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  walkPhase: number;
  idleClock: number;
  aimCueX: number;
  aimCueZ: number;
  aimDirX: number;
  aimDirZ: number;
  aimEl: number;
  aimOa: number;
  aimOb: number;
  pull: number;
  chalkPhase: number;
  usingRest: boolean;
  activeEmote: SeatEmoteTrack | null;
  strokeOverride: StrokeOverride | null;
}

function makeSeatState(): SeatInternalState {
  return {
    buffer: new SnapshotBuffer(),
    lastRecvTimeSec: -Infinity,
    initialized: false,
    x: 0,
    z: 0,
    yaw: -Math.PI / 2,
    speed: 0,
    walkPhase: 0,
    idleClock: 0,
    aimCueX: 0,
    aimCueZ: 0,
    aimDirX: 1,
    aimDirZ: 0,
    aimEl: 0.04,
    aimOa: 0,
    aimOb: 0,
    pull: 0,
    chalkPhase: 0,
    usingRest: false,
    activeEmote: null,
    strokeOverride: null,
  };
}

function segmentIntersectsRect(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  hx: number,
  hz: number,
): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (x0 < -hx || x0 > hx) return false;
  } else {
    let tx1 = (-hx - x0) / dx;
    let tx2 = (hx - x0) / dx;
    if (tx1 > tx2) {
      const tmp = tx1;
      tx1 = tx2;
      tx2 = tmp;
    }
    tMin = Math.max(tMin, tx1);
    tMax = Math.min(tMax, tx2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-8) {
    if (z0 < -hz || z0 > hz) return false;
  } else {
    let tz1 = (-hz - z0) / dz;
    let tz2 = (hz - z0) / dz;
    if (tz1 > tz2) {
      const tmp = tz1;
      tz1 = tz2;
      tz2 = tmp;
    }
    tMin = Math.max(tMin, tz1);
    tMax = Math.min(tMax, tz2);
    if (tMin > tMax) return false;
  }

  return tMax >= tMin && tMax > 0 && tMin < 1;
}

function nextSteerWaypoint(
  curX: number,
  curZ: number,
  goalX: number,
  goalZ: number,
  spec: TableSpec,
): [number, number] {
  const keepX = spec.hl + spec.tableOut + 0.22;
  const keepZ = spec.hw + spec.tableOut + 0.22;
  if (!segmentIntersectsRect(curX, curZ, goalX, goalZ, keepX, keepZ)) {
    return [goalX, goalZ];
  }

  const cx = Math.min(ROOM_HX - 0.44, keepX + 0.14);
  const cz = Math.min(ROOM_HZ - 0.44, keepZ + 0.14);
  const nodes: readonly (readonly [number, number])[] = [
    [curX, curZ],
    [-cx, -cz],
    [cx, -cz],
    [cx, cz],
    [-cx, cz],
    [goalX, goalZ],
  ];

  const count = nodes.length;
  const dist = new Array<number>(count).fill(Infinity);
  const prev = new Array<number>(count).fill(-1);
  const visited = new Array<boolean>(count).fill(false);
  dist[0] = 0;

  for (let step = 0; step < count; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < count; i++) {
      if (!visited[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u < 0 || u === count - 1) break;
    visited[u] = true;

    for (let v = 0; v < count; v++) {
      if (visited[v] || u === v) continue;
      if (segmentIntersectsRect(nodes[u][0], nodes[u][1], nodes[v][0], nodes[v][1], keepX - 0.02, keepZ - 0.02)) {
        continue;
      }
      const d = dist[u] + Math.hypot(nodes[v][0] - nodes[u][0], nodes[v][1] - nodes[u][1]);
      if (d < dist[v]) {
        dist[v] = d;
        prev[v] = u;
      }
    }
  }

  if (prev[count - 1] < 0) {
    return [goalX, goalZ];
  }

  let cur = count - 1;
  while (prev[cur] > 0) {
    cur = prev[cur];
  }
  return [nodes[cur][0], nodes[cur][1]];
}

function mapStrokeStageActivity(stage: string): AvatarActivity {
  if (stage === 'feather' || stage === 'feathering') return 'feathering';
  return 'stroking';
}

export class AvatarMotionController {
  private readonly seats = new Map<number, SeatInternalState>();
  private readonly zoneAllocator = new SmartZoneAllocator();

  private ensureSeat(seat: number): SeatInternalState {
    let state = this.seats.get(seat);
    if (!state) {
      state = makeSeatState();
      this.seats.set(seat, state);
    }
    return state;
  }

  reset(playerCount = 2): void {
    this.seats.clear();
    this.zoneAllocator.reset();
    for (let i = 0; i < playerCount; i++) {
      this.seats.set(i, makeSeatState());
    }
  }

  pushPresence(seat: number, presence: SeatPresence, nowSec: number): void {
    const state = this.ensureSeat(seat);
    state.buffer.push(presence, nowSec);
    if (Number.isFinite(nowSec) && nowSec > state.lastRecvTimeSec) {
      state.lastRecvTimeSec = nowSec;
    }
  }

  triggerEmote(seat: number, emote: EmoteId): void {
    const state = this.ensureSeat(seat);
    const def = getEmoteDef(emote);
    state.activeEmote = {
      emote: def.id,
      elapsed: 0,
      duration: def.durationSec,
    };
  }

  clearEmote(seat: number): void {
    const state = this.seats.get(seat);
    if (state) {
      state.activeEmote = null;
    }
  }

  setStrokeOverride(seat: number, override: StrokeOverride | null): void {
    const state = this.ensureSeat(seat);
    state.strokeOverride = override;
  }

  step(params: AvatarMotionStepParams): readonly ResolvedSeatMotion[] {
    const {
      dt,
      nowSec,
      playerCount,
      activeSeat,
      localSeat,
      spec,
      activeSight,
      ballFocus,
      shooterEye,
      muteOpponentEmotes,
    } = params;

    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const slotMap = this.zoneAllocator.assignOffTurnSlots({
      playerCount,
      activeSeat,
      spec,
      sight: activeSight,
    });

    const resolved: ResolvedSeatMotion[] = [];

    for (let seat = 0; seat < playerCount; seat++) {
      const state = this.ensureSeat(seat);
      state.idleClock += safeDt;

      if (seat === activeSeat && state.activeEmote) {
        if (getEmoteDef(state.activeEmote.emote).interruptible) {
          state.activeEmote = null;
        }
      }

      let emoteOut: ActiveEmoteState | null = null;
      if (state.activeEmote) {
        state.activeEmote.elapsed += safeDt;
        if (state.activeEmote.elapsed >= state.activeEmote.duration) {
          state.activeEmote = null;
        } else {
          const { emote, elapsed, duration } = state.activeEmote;
          const fadeIn = EMOTE_FADE_IN_SEC > 0 ? elapsed / EMOTE_FADE_IN_SEC : 1;
          const fadeOut = EMOTE_FADE_OUT_SEC > 0 ? (duration - elapsed) / EMOTE_FADE_OUT_SEC : 1;
          const weight = smoothstep01(Math.min(1, fadeIn, fadeOut));
          const phase = duration > 1e-4 ? clamp(elapsed / duration, 0, 1) : 1;
          const suppressed = muteOpponentEmotes && seat !== localSeat;
          if (!suppressed) {
            emoteOut = { emote, elapsed, duration, weight, phase };
          }
        }
      }

      const sampled = state.buffer.sample(nowSec);
      const hasRecentPresence = sampled !== null && (nowSec - state.lastRecvTimeSec) <= PRESENCE_STALE_SEC;

      let activity: AvatarActivity = 'standing';
      let slotKind: SmartSlotKind | null = null;
      let slotSeatY = 0;

      if (seat === activeSeat) {
        let targetX = state.x;
        let targetZ = state.z;
        let targetYaw = state.yaw;

        if (state.strokeOverride) {
          const ov = state.strokeOverride;
          const [ux, uz] = normalizeXZ(ov.dx, ov.dz, state.aimDirX, state.aimDirZ);
          activity = mapStrokeStageActivity(ov.stage);
          state.aimCueX = ov.cx;
          state.aimCueZ = ov.cz;
          state.aimDirX = ux;
          state.aimDirZ = uz;
          state.aimEl = ov.el;
          state.aimOa = ov.oa;
          state.aimOb = ov.ob;
          state.pull = ov.pull;
          state.chalkPhase = 0;
          state.usingRest = ov.usingRest;

          const stanceDist = ov.usingRest ? 1.48 : 1.32;
          [targetX, targetZ] = clampOutsideTable(ov.cx - ux * stanceDist, ov.cz - uz * stanceDist, spec, 0.14);
          targetYaw = Math.atan2(uz, ux);
        } else if (sampled !== null) {
          const [ux, uz] = normalizeXZ(sampled.dx, sampled.dz, state.aimDirX, state.aimDirZ);
          activity = sampled.m === 'seated' ? 'standing' : sampled.m;
          state.aimCueX = sampled.cx;
          state.aimCueZ = sampled.cz;
          state.aimDirX = ux;
          state.aimDirZ = uz;
          state.aimEl = sampled.el;
          state.aimOa = sampled.oa;
          state.aimOb = sampled.ob;
          state.pull = sampled.pull;
          state.chalkPhase = sampled.ch ?? 0;
          state.usingRest = sampled.rest ?? false;

          [targetX, targetZ] = clampOutsideTable(sampled.x, sampled.z, spec, 0.14);
          const aiming = activity === 'aiming' || activity === 'feathering' || activity === 'stroking';
          targetYaw = aiming ? Math.atan2(uz, ux) : sampled.yaw;
        } else {
          const [ux, uz] = normalizeXZ(activeSight.dirX, activeSight.dirZ, 1, 0);
          activity = activeSight.active ? 'aiming' : 'standing';
          state.aimCueX = activeSight.cueX;
          state.aimCueZ = activeSight.cueZ;
          state.aimDirX = ux;
          state.aimDirZ = uz;
          state.aimEl = 0.04;
          state.aimOa = 0;
          state.aimOb = 0;
          state.pull = 0;
          state.chalkPhase = 0;
          state.usingRest = false;

          [targetX, targetZ] = clampOutsideTable(
            activeSight.cueX - ux * 1.32,
            activeSight.cueZ - uz * 1.32,
            spec,
            0.14,
          );
          targetYaw = Math.atan2(uz, ux);
        }

        if (!state.initialized || state.strokeOverride !== null) {
          state.x = targetX;
          state.z = targetZ;
          state.yaw = targetYaw;
          state.speed = 0;
          state.initialized = true;
        } else {
          const dist = Math.hypot(targetX - state.x, targetZ - state.z);
          if (dist > 1e-4 && safeDt > 0) {
            const [wpX, wpZ] = nextSteerWaypoint(state.x, state.z, targetX, targetZ, spec);
            const wpDist = Math.hypot(wpX - state.x, wpZ - state.z);
            const stepLen = Math.min(wpDist, ACTIVE_TRANSITION_SPEED * safeDt);
            const inv = wpDist > 1e-6 ? 1 / wpDist : 0;
            const nx = state.x + (wpX - state.x) * inv * stepLen;
            const nz = state.z + (wpZ - state.z) * inv * stepLen;
            const [cx, cz] = clampOutsideTable(nx, nz, spec, 0.14);
            state.speed = Math.hypot(cx - state.x, cz - state.z) / safeDt;
            state.x = cx;
            state.z = cz;
            if (state.speed > 0.08) {
              state.walkPhase += state.speed * safeDt * 2.4;
            }
          } else {
            state.x = targetX;
            state.z = targetZ;
            state.speed = 0;
          }
          const yawAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 12) : 1;
          state.yaw = lerpAngle(state.yaw, targetYaw, yawAlpha);
        }
      } else {
        const slot = slotMap.get(seat);
        const remoteFreeAct =
          hasRecentPresence
          && sampled !== null
          && (sampled.m === 'standing' || sampled.m === 'walking' || sampled.m === 'chalking');

        let useRemotePos = false;
        let goalX = slot ? slot.x : 0;
        let goalZ = slot ? slot.z : 0;
        let goalYaw = slot ? slot.yaw : -Math.PI / 2;

        if (remoteFreeAct && sampled) {
          const [rx, rz] = clampOutsideTable(sampled.x, sampled.z, spec, 0.18);
          if (!isPointInSightlineCone(rx, rz, activeSight)) {
            useRemotePos = true;
            goalX = rx;
            goalZ = rz;
            goalYaw = sampled.yaw;
            state.chalkPhase = sampled.m === 'chalking' ? (sampled.ch ?? 0) : 0;
          } else {
            state.chalkPhase = 0;
          }
        } else {
          state.chalkPhase = 0;
        }

        state.pull = 0;
        state.usingRest = false;

        if (!state.initialized) {
          state.x = goalX;
          state.z = goalZ;
          state.yaw = goalYaw;
          state.speed = 0;
          state.initialized = true;
        }

        const distToGoal = Math.hypot(goalX - state.x, goalZ - state.z);
        if (distToGoal > ARRIVE_DIST && safeDt > 0) {
          const [wpX, wpZ] = nextSteerWaypoint(state.x, state.z, goalX, goalZ, spec);
          const wpDist = Math.hypot(wpX - state.x, wpZ - state.z);
          const maxStep = OFF_TURN_WALK_SPEED * safeDt;
          const stepLen = Math.min(wpDist, maxStep);
          const inv = wpDist > 1e-6 ? 1 / wpDist : 0;
          const vx = (wpX - state.x) * inv;
          const vz = (wpZ - state.z) * inv;
          const [nx, nz] = clampOutsideTable(state.x + vx * stepLen, state.z + vz * stepLen, spec, 0.18);
          const moved = Math.hypot(nx - state.x, nz - state.z);
          state.x = nx;
          state.z = nz;
          state.speed = moved / safeDt;
          state.walkPhase += moved * 2.5;
          const moveYaw = moved > 1e-4 ? Math.atan2(vz, vx) : goalYaw;
          state.yaw = lerpAngle(state.yaw, moveYaw, 1 - Math.exp(-safeDt * 9));
          activity = 'walking';
          slotKind = null;
          slotSeatY = 0;
        } else {
          state.x = goalX;
          state.z = goalZ;
          state.speed = 0;
          const yawAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 10) : 1;
          state.yaw = lerpAngle(state.yaw, goalYaw, yawAlpha);

          if (useRemotePos && sampled) {
            activity = sampled.m === 'walking' ? 'standing' : sampled.m;
            slotKind = null;
            slotSeatY = 0;
          } else if (slot) {
            slotKind = slot.kind;
            slotSeatY = slot.seatOffsetY;
            activity = slot.kind === 'armchair' ? 'seated' : 'standing';
          } else {
            activity = 'standing';
            slotKind = null;
            slotSeatY = 0;
          }
        }
      }

      const gazeTarget: readonly [number, number, number] =
        emoteOut !== null && getEmoteDef(emoteOut.emote).gazeTarget === 'shooter'
          ? shooterEye
          : ballFocus;

      resolved.push({
        seat,
        activity,
        x: state.x,
        z: state.z,
        yaw: state.yaw,
        speed: state.speed,
        walkPhase: state.walkPhase,
        aimCueX: state.aimCueX,
        aimCueZ: state.aimCueZ,
        aimDirX: state.aimDirX,
        aimDirZ: state.aimDirZ,
        aimEl: state.aimEl,
        aimOa: state.aimOa,
        aimOb: state.aimOb,
        pull: state.pull,
        chalkPhase: state.chalkPhase,
        usingRest: state.usingRest,
        slotKind,
        slotSeatY,
        activeEmote: emoteOut,
        gazeTarget,
        idleClock: state.idleClock,
      });
    }

    return resolved;
  }
}
