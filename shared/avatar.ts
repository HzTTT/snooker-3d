import type { Pose } from './protocol.ts';

export type EmoteId = 'hurry' | 'taunt' | 'applaud' | 'shrug';

export type AvatarActivity =
  | 'seated'
  | 'standing'
  | 'walking'
  | 'aiming'
  | 'chalking'
  | 'feathering'
  | 'stroking';

export type EmoteGazeTarget = 'shooter' | 'ball';

export interface EmoteDef {
  readonly id: EmoteId;
  readonly labelZh: string;
  readonly shortLabelZh: string;
  readonly durationSec: number;
  readonly cooldownMs: number;
  readonly interruptible: boolean;
  readonly gazeTarget: EmoteGazeTarget;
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
  readonly slot?: string;
  readonly seq?: number;
}

export interface EmoteEvent {
  readonly seat: number;
  readonly emote: EmoteId;
  readonly ts: number;
}

const PRESENCE_NUM_KEYS = ['x', 'z', 'yaw', 'ey', 'cx', 'cz', 'dx', 'dz', 'el', 'oa', 'ob', 'pull'] as const;
const SLOT_PATTERN = /^[a-z0-9_-]+$/i;
const MAX_ABS_NUM = 100;
const MAX_SEQ = 1e9;

export function parseSeatPresence(raw: unknown): SeatPresence | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  if (!isAvatarActivity(src.m)) return null;

  const nums = {} as Record<(typeof PRESENCE_NUM_KEYS)[number], number>;
  for (const k of PRESENCE_NUM_KEYS) {
    const v = src[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > MAX_ABS_NUM) return null;
    nums[k] = v;
  }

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
