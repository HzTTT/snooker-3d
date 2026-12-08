// Branded/refinement domain identifiers and simulation-safe boundary guards.
// Restricted to pure integer/string checks (+ - * / Math.sqrt only; no Date.now or transcendentals).

import { NAME_MAX } from './constants.ts';
import { MAX_BALLS, MAX_PLAYERS } from './variants.ts';

export const ROOM_CODE_LENGTH = 5;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ROOM_CODE_RE = /^[A-Z0-9]{5}$/;

/** Strip ASCII C0 (0x00..0x1f) and DEL (0x7f) control characters. */
export function stripAsciiControlChars(input: string): string {
  let out = '';
  let lastClean = 0;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (i > lastClean) out += input.slice(lastClean, i);
      lastClean = i + 1;
    }
  }
  if (lastClean === 0) return input;
  if (lastClean < input.length) out += input.slice(lastClean);
  return out;
}

/** True iff `input` contains any ASCII C0 (0x00..0x1f) or DEL (0x7f) control character. */
export function hasAsciiControlChar(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** 5-character trimmed uppercase room identifier (e.g. "AB23Z"). */
export type RoomCode = string & { readonly __brand: 'RoomCode' };

/** Validated seat index in `[0, playerCount)` where `playerCount <= MAX_PLAYERS`. */
export type SeatIndex = number & { readonly __brand: 'SeatIndex' };

/** Validated ball index in `[0, numBalls)` where `numBalls <= MAX_BALLS`. */
export type BallId = number & { readonly __brand: 'BallId' };

/** Validated non-negative finite server timestamp in epoch milliseconds. */
export type ServerEpochMs = number & { readonly __brand: 'ServerEpochMs' };

/** Canonical lowercased normalized user identity key (also re-exported from `shared/progression.ts`). */
export type UserKey = string & { readonly __brand: 'UserKey' };

/** True iff `value` is already a canonical 5-char uppercase alphanumeric room code. */
export function isRoomCode(value: unknown): value is RoomCode {
  return typeof value === 'string' && ROOM_CODE_RE.test(value);
}

/** Trim, uppercase, and validate an untrusted room code input. Returns `null` if invalid. */
export function parseRoomCode(raw: unknown): RoomCode | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  return ROOM_CODE_RE.test(normalized) ? (normalized as RoomCode) : null;
}

/** True iff `value` is an integer seat index in `[0, playerCount)` (with `1 <= playerCount <= MAX_PLAYERS`). */
export function isSeatIndex(value: unknown, playerCount: number = MAX_PLAYERS): value is SeatIndex {
  if (typeof value !== 'number' || !Number.isInteger(value)) return false;
  if (!Number.isInteger(playerCount) || playerCount < 1 || playerCount > MAX_PLAYERS) return false;
  return value >= 0 && value < playerCount;
}

/** Refine an untrusted value into a `SeatIndex`, or `null` if out of bounds / non-integer. */
export function asSeatIndex(value: unknown, playerCount: number = MAX_PLAYERS): SeatIndex | null {
  return isSeatIndex(value, playerCount) ? value : null;
}

/** True iff `value` is an integer ball index in `[0, numBalls)` (with `1 <= numBalls <= MAX_BALLS`). */
export function isBallId(value: unknown, numBalls: number = MAX_BALLS): value is BallId {
  if (typeof value !== 'number' || !Number.isInteger(value)) return false;
  if (!Number.isInteger(numBalls) || numBalls < 1 || numBalls > MAX_BALLS) return false;
  return value >= 0 && value < numBalls;
}

/** Refine an untrusted value into a `BallId`, or `null` if out of bounds / non-integer. */
export function asBallId(value: unknown, numBalls: number = MAX_BALLS): BallId | null {
  return isBallId(value, numBalls) ? value : null;
}

/** True iff `value` is a finite, non-negative server epoch timestamp in milliseconds. */
export function isServerEpochMs(value: unknown): value is ServerEpochMs {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Refine an untrusted value into a `ServerEpochMs`, or `null` if non-finite or negative. */
export function asServerEpochMs(value: unknown): ServerEpochMs | null {
  return isServerEpochMs(value) ? value : null;
}

/** True iff `value` is already a canonical lowercased, whitespace-normalized `UserKey`. */
export function isUserKey(value: unknown): value is UserKey {
  if (typeof value !== 'string') return false;
  const cleaned = stripAsciiControlChars(value).trim().replace(/\s+/g, ' ').toLowerCase();
  if (cleaned !== value) return false;
  const len = Array.from(cleaned).length;
  return len > 0 && len <= NAME_MAX;
}

/** Normalize an untrusted username/key string into a `UserKey`, or `null` if empty/oversized. */
export function asUserKey(raw: unknown): UserKey | null {
  if (typeof raw !== 'string') return null;
  const cleaned = stripAsciiControlChars(raw).trim().replace(/\s+/g, ' ');
  const len = Array.from(cleaned).length;
  if (len === 0 || len > NAME_MAX) return null;
  return cleaned.toLowerCase() as UserKey;
}
