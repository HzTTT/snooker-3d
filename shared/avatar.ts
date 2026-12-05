import { isCigaretteBrandId } from './cigarettes.ts';
import type { CigaretteBrandId } from './cigarettes.ts';
import { ROOM_HX, ROOM_HZ } from './constants.ts';
import type { DisruptionEvent, DisruptionKind } from './disruption.ts';
import { isHandGestureId } from './progression.ts';
import type { HandGestureId } from './progression.ts';
import type { Pose } from './protocol.ts';

export type EmoteId = 'hurry' | 'taunt' | 'applaud' | 'shrug' | 'apologize';

export type AvatarActivity =
  | 'seated'
  | 'standing'
  | 'walking'
  | 'aiming'
  | 'chalking'
  | 'feathering'
  | 'stroking';

export type EmoteGazeTarget = 'shooter' | 'ball' | 'opponent';

export interface EmoteDef {
  readonly id: EmoteId;
  readonly labelZh: string;
  readonly shortLabelZh: string;
  readonly durationSec: number;
  readonly cooldownMs: number;
  readonly interruptible: boolean;
  readonly gazeTarget: EmoteGazeTarget;
  readonly etiquette?: boolean;
}

export const EMOTE_COOLDOWN_MS = 3200;

export const EMOTE_DEFS: readonly EmoteDef[] = [
  {
    id: 'hurry',
    labelZh: '催促出杆',
    shortLabelZh: '催促',
    durationSec: 2.1,
    cooldownMs: EMOTE_COOLDOWN_MS,
    interruptible: true,
    gazeTarget: 'shooter',
  },
  {
    id: 'taunt',
    labelZh: '摊手嘲讽',
    shortLabelZh: '嘲讽',
    durationSec: 2.3,
    cooldownMs: EMOTE_COOLDOWN_MS,
    interruptible: true,
    gazeTarget: 'shooter',
  },
  {
    id: 'applaud',
    labelZh: '礼貌鼓掌',
    shortLabelZh: '鼓掌',
    durationSec: 2.0,
    cooldownMs: EMOTE_COOLDOWN_MS,
    interruptible: true,
    gazeTarget: 'ball',
  },
  {
    id: 'shrug',
    labelZh: '无奈耸肩',
    shortLabelZh: '摊手',
    durationSec: 1.9,
    cooldownMs: EMOTE_COOLDOWN_MS,
    interruptible: true,
    gazeTarget: 'shooter',
  },
  {
    id: 'apologize',
    labelZh: '摆手致歉',
    shortLabelZh: '致歉',
    durationSec: 2.0,
    cooldownMs: EMOTE_COOLDOWN_MS,
    interruptible: true,
    gazeTarget: 'opponent',
    etiquette: true,
  },
];

const EMOTE_BY_ID = new Map<string, EmoteDef>(EMOTE_DEFS.map((def) => [def.id, def]));

const AVATAR_ACTIVITIES: ReadonlySet<string> = new Set<AvatarActivity>([
  'seated',
  'standing',
  'walking',
  'aiming',
  'chalking',
  'feathering',
  'stroking',
]);

export function isEmoteId(v: unknown): v is EmoteId {
  return typeof v === 'string' && EMOTE_BY_ID.has(v);
}

export function getEmoteDef(id: EmoteId): EmoteDef {
  return EMOTE_BY_ID.get(id) ?? EMOTE_DEFS[0];
}

export function isAvatarActivity(v: unknown): v is AvatarActivity {
  return typeof v === 'string' && AVATAR_ACTIVITIES.has(v);
}

export interface SeatPresence {
  readonly m: AvatarActivity;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly ey: number;
  readonly cx: number;
  readonly cz: number;
  readonly dx: number;
  readonly dz: number;
  readonly el: number;
  readonly oa: number;
  readonly ob: number;
  readonly pull: number;
  readonly ch?: number;
  readonly rest?: boolean;
  readonly lp?: number;
  readonly hg?: HandGestureId;
  readonly slot?: string;
  readonly seq?: number;
}

export interface SeatActiveAction {
  readonly kind: DisruptionKind;
  readonly startedAtMs: number;
  readonly durationSec: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly standX: number;
  readonly standZ: number;
  readonly standYaw: number;
  readonly playerDirected: boolean;
  readonly cigaretteId: CigaretteBrandId;
  readonly chalkColorHex: number;
  readonly seed: number;
}

export function disruptionEventToSeatAction(ev: DisruptionEvent): SeatActiveAction {
  return {
    kind: ev.kind,
    startedAtMs: ev.startedAtMs,
    durationSec: ev.animDurationSec,
    originX: ev.originX,
    originY: ev.originY,
    originZ: ev.originZ,
    dirX: ev.dirX,
    dirY: ev.dirY,
    dirZ: ev.dirZ,
    targetX: ev.targetX,
    targetZ: ev.targetZ,
    standX: ev.standX,
    standZ: ev.standZ,
    standYaw: ev.standYaw,
    playerDirected: ev.playerDirected,
    cigaretteId: ev.cigaretteId,
    chalkColorHex: ev.chalkColorHex,
    seed: ev.seed,
  };
}

export function parseSeatActiveAction(raw: unknown): SeatActiveAction | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  if (src.kind !== 'smoke' && src.kind !== 'chalk_dust') return null;
  if (!isCigaretteBrandId(src.cigaretteId)) return null;
  if (typeof src.playerDirected !== 'boolean') return null;
  const numKeys = [
    'startedAtMs',
    'durationSec',
    'originX',
    'originY',
    'originZ',
    'dirX',
    'dirY',
    'dirZ',
    'targetX',
    'targetZ',
    'standX',
    'standZ',
    'standYaw',
    'chalkColorHex',
    'seed',
  ] as const;
  const nums = {} as Record<(typeof numKeys)[number], number>;
  for (const k of numKeys) {
    const v = src[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    nums[k] = v;
  }
  if (nums.durationSec <= 0 || nums.durationSec > 10) return null;
  const dLen = Math.hypot(nums.dirX, nums.dirY, nums.dirZ);
  if (dLen < 1e-5) return null;
  return {
    kind: src.kind,
    startedAtMs: nums.startedAtMs,
    durationSec: nums.durationSec,
    originX: nums.originX,
    originY: nums.originY,
    originZ: nums.originZ,
    dirX: nums.dirX / dLen,
    dirY: nums.dirY / dLen,
    dirZ: nums.dirZ / dLen,
    targetX: nums.targetX,
    targetZ: nums.targetZ,
    standX: nums.standX,
    standZ: nums.standZ,
    standYaw: nums.standYaw,
    playerDirected: src.playerDirected,
    cigaretteId: src.cigaretteId,
    chalkColorHex: nums.chalkColorHex,
    seed: nums.seed,
  };
}

export interface EmoteEvent {
  readonly seat: number;
  readonly emote: EmoteId;
  readonly ts: number;
}

const PRESENCE_NUM_KEYS = ['x', 'z', 'yaw', 'ey', 'cx', 'cz', 'dx', 'dz', 'el', 'oa', 'ob', 'pull'] as const;
const SLOT_PATTERN = /^[a-z0-9_-]+$/i;
const MAX_SEQ = 1e9;
const MAX_TABLE_X = 2.4;
const MAX_TABLE_Z = 1.6;
const MIN_EY = -1.0;
const MAX_EY = 2.5;
const MAX_EL = Math.PI * 0.48;
const MIN_PULL = -0.35;
const MAX_PULL = 0.65;
const MAX_YAW_ABS = Math.PI * 4;

export function parseSeatPresence(raw: unknown): SeatPresence | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  if (!isAvatarActivity(src.m)) return null;

  const nums = {} as Record<(typeof PRESENCE_NUM_KEYS)[number], number>;
  for (const k of PRESENCE_NUM_KEYS) {
    const v = src[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    nums[k] = v;
  }

  if (Math.abs(nums.x) > ROOM_HX + 0.1 || Math.abs(nums.z) > ROOM_HZ + 0.1) return null;
  if (Math.abs(nums.yaw) > MAX_YAW_ABS) return null;
  if (nums.ey < MIN_EY || nums.ey > MAX_EY) return null;
  if (Math.abs(nums.cx) > MAX_TABLE_X || Math.abs(nums.cz) > MAX_TABLE_Z) return null;
  const dLen = Math.hypot(nums.dx, nums.dz);
  if (dLen < 0.05 || dLen > 2.5) return null;
  if (Math.abs(dLen - 1) > 1e-6) {
    nums.dx /= dLen;
    nums.dz /= dLen;
  }
  if (nums.el < 0 || nums.el > MAX_EL) return null;
  if (Math.hypot(nums.oa, nums.ob) > 1.0) return null;
  if (nums.pull < MIN_PULL || nums.pull > MAX_PULL) return null;

  let ch: number | undefined;
  if (src.ch !== undefined) {
    if (typeof src.ch !== 'number' || !Number.isFinite(src.ch) || src.ch < 0 || src.ch > 1) return null;
    ch = src.ch;
  }

  let rest: boolean | undefined;
  if (src.rest !== undefined) {
    if (typeof src.rest !== 'boolean') return null;
    rest = src.rest;
  }

  let lp: number | undefined;
  if (src.lp !== undefined) {
    if (typeof src.lp !== 'number' || !Number.isFinite(src.lp) || src.lp < -1.25 || src.lp > 1.25) return null;
    lp = src.lp;
  }

  let hg: HandGestureId | undefined;
  if (src.hg !== undefined) {
    if (!isHandGestureId(src.hg)) return null;
    hg = src.hg;
  }

  let slot: string | undefined;
  if (src.slot !== undefined) {
    if (typeof src.slot !== 'string' || src.slot.length < 1 || src.slot.length > 32 || !SLOT_PATTERN.test(src.slot)) {
      return null;
    }
    slot = src.slot;
  }

  let seq: number | undefined;
  if (src.seq !== undefined) {
    if (
      typeof src.seq !== 'number' ||
      !Number.isFinite(src.seq) ||
      !Number.isInteger(src.seq) ||
      src.seq < 0 ||
      src.seq > MAX_SEQ
    ) {
      return null;
    }
    seq = src.seq;
  }

  return {
    m: src.m,
    ...nums,
    ...(ch !== undefined ? { ch } : {}),
    ...(rest !== undefined ? { rest } : {}),
    ...(lp !== undefined ? { lp } : {}),
    ...(hg !== undefined ? { hg } : {}),
    ...(slot !== undefined ? { slot } : {}),
    ...(seq !== undefined ? { seq } : {}),
  };
}

export function poseToSeatPresence(p: Pose, activity?: AvatarActivity): SeatPresence {
  const m: AvatarActivity = activity ?? (p.ch && p.ch > 0 ? 'chalking' : p.m >= 0.5 ? 'aiming' : 'standing');
  const aiming = m === 'aiming' || m === 'feathering' || m === 'stroking';
  return {
    m,
    x: p.ex,
    z: p.ez,
    yaw: aiming ? Math.atan2(p.dz, p.dx) : 0,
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
  };
}
