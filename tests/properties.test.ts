import assert from 'node:assert/strict';
import test from 'node:test';

import fc from 'fast-check';

import { Lobby } from '../server/lobby.ts';
import type { Conn } from '../server/lobby.ts';
import { POSE_BOUNDS, parseSeatPresence } from '../shared/avatar.ts';
import { CARD_CATALOG, MAX_HAND_SIZE, canPlayCard } from '../shared/cards.ts';
import { CUE, PHYS } from '../shared/constants.ts';
import { resolveTableSpec } from '../shared/equipment.ts';
import type { SetupMode, TableTierId } from '../shared/equipment.ts';
import { isShotCmd } from '../shared/match.ts';
import type { MatchOptions, ShotCmd } from '../shared/match.ts';
import {
  isOnlineProgressEvent,
  normalizeUsername,
  parseClientProgressEventResult,
  parseStoredProfile,
} from '../shared/progression.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ServerMsg } from '../shared/protocol.ts';
import { MatchRecorder, parseRecording, replayRecording, serializeRecording } from '../shared/replay.ts';
import { ballsOn, cloneGameState, defaultCuePlacement, redsLeft, validCuePlacement } from '../shared/rules.ts';
import type { GameState } from '../shared/rules.ts';
import { SURF_FLOOR, getTableGeometry } from '../shared/table.ts';
import { getVariant } from '../shared/variants.ts';
import type { GameVariant } from '../shared/variants.ts';
import { strokeFor } from './helpers.ts';

interface StepSpec {
  readonly kind: 'shoot' | 'chalk' | 'decide' | 'timeout' | 'play_card';
  readonly targetPick: number;
  readonly angleJitter: number;
  readonly speedFrac: number;
  readonly oaFrac: number;
  readonly obFrac: number;
  readonly cueOffsetX: number;
  readonly cueOffsetZ: number;
  readonly chalkAmount: number;
  readonly decideWhat: 'putBack' | 'replace';
  readonly cardSlot: number;
}

const stepSpecArb: fc.Arbitrary<StepSpec> = fc.record({
  kind: fc.constantFrom<'shoot' | 'chalk' | 'decide' | 'timeout' | 'play_card'>(
    'shoot',
    'shoot',
    'shoot',
    'shoot',
    'shoot',
    'chalk',
    'decide',
    'timeout',
    'play_card',
  ),
  targetPick: fc.integer({ min: 0, max: 31 }),
  angleJitter: fc.double({ min: -0.45, max: 0.45, noNaN: true, noDefaultInfinity: true }),
  speedFrac: fc.double({ min: 0.12, max: 0.78, noNaN: true, noDefaultInfinity: true }),
  oaFrac: fc.double({ min: -0.45, max: 0.45, noNaN: true, noDefaultInfinity: true }),
  obFrac: fc.double({ min: -0.45, max: 0.45, noNaN: true, noDefaultInfinity: true }),
  cueOffsetX: fc.double({ min: -0.15, max: 0.15, noNaN: true, noDefaultInfinity: true }),
  cueOffsetZ: fc.double({ min: -0.15, max: 0.15, noNaN: true, noDefaultInfinity: true }),
  chalkAmount: fc.double({ min: 0.15, max: 1.0, noNaN: true, noDefaultInfinity: true }),
  decideWhat: fc.constantFrom<'putBack' | 'replace'>('putBack', 'replace'),
  cardSlot: fc.integer({ min: 0, max: 3 }),
});

function assertProperty(
  label: string,
  seed: number,
  numRuns: number,
  property: fc.IProperty<unknown>,
): void {
  try {
    fc.assert(property, { seed, numRuns });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    assert.fail(`[PBT:${label} seed=${seed}] ${msg}`);
  }
}

function buildGeneratedShot(state: GameState, step: StepSpec): ShotCmd {
  const spec = getVariant(state.variant);
  let cue: [number, number] | null = null;
  if (state.inHand) {
    const base = defaultCuePlacement(state);
    const candX = base[0] + step.cueOffsetX;
    const candZ = base[1] + step.cueOffsetZ;
    cue = validCuePlacement(state, candX, candZ) ? [candX, candZ] : base;
  }
  const cx = cue ? cue[0] : state.xz[CUE * 2];
  const cz = cue ? cue[1] : state.xz[CUE * 2 + 1];

  const onBalls: number[] = [];
  const preferred = ballsOn(state);
  if (preferred.length > 0) {
    onBalls.push(...preferred);
  } else {
    for (let i = 1; i < spec.numBalls; i++) {
      if (state.on[i]) onBalls.push(i);
    }
  }

  let dx = 1;
  let dz = 0;
  let nominated = -1;
  if (onBalls.length > 0) {
    const target = onBalls[step.targetPick % onBalls.length];
    dx = state.xz[target * 2] - cx;
    dz = state.xz[target * 2 + 1] - cz;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      dx /= len;
      dz /= len;
    } else {
      dx = 1;
      dz = 0;
    }
    nominated = target;
  }

  const c = Math.cos(step.angleJitter);
  const s = Math.sin(step.angleJitter);
  const rx = dx * c - dz * s;
  const rz = dx * s + dz * c;

  const oa = step.oaFrac * PHYS.maxOffset;
  const ob = step.obFrac * PHYS.maxOffset;
  const speed = Math.max(0.25, step.speedFrac * spec.table.maxCueSpeed);

  return strokeFor(state, rx, rz, speed, {
    cue,
    nominated,
    oa,
    ob,
    elevationOffset: 0.015,
  });
}

function assertDomainInvariants(
  state: GameState,
  prev: GameState | null,
  actionKind: string,
  tableTier: TableTierId,
): void {
  const spec = getVariant(state.variant);
  const table = resolveTableSpec(state.variant, tableTier);
  const geo = getTableGeometry(table);
  const minDist = 2 * table.ballR - 1.5e-3;
  const boundX = table.hl + table.corner.holeR + table.corner.fall + 0.025;
  const boundZ = table.hw + table.middle.holeR + table.middle.fall + 0.025;

  // 1. All coordinates & scores are finite
  assert.equal(state.xz.length, spec.numBalls * 2);
  assert.equal(state.on.length, spec.numBalls);
  for (let i = 0; i < state.xz.length; i++) {
    assert.ok(Number.isFinite(state.xz[i]), `xz[${i}] must be finite`);
  }
  for (let i = 0; i < state.scores.length; i++) {
    assert.ok(Number.isFinite(state.scores[i]), `scores[${i}] must be finite`);
  }
  assert.ok(
    Number.isInteger(state.turn) && state.turn >= 0 && state.turn < state.playerCount,
    `turn ${state.turn} out of range`,
  );

  // 2. Active-frame cue-in-hand invariant
  if (state.phase !== 'over') {
    assert.equal(
      state.inHand,
      !state.on[CUE],
      `inHand (${state.inHand}) must equal !on[CUE] (${!state.on[CUE]}) while phase=${state.phase}`,
    );
  }

  // 3. Balls on table stay inside bed bounds & non-overlapping
  for (let i = 0; i < spec.numBalls; i++) {
    if (!state.on[i]) continue;
    const x = state.xz[i * 2];
    const z = state.xz[i * 2 + 1];
    assert.ok(
      Math.abs(x) <= boundX && Math.abs(z) <= boundZ,
      `ball ${i} at (${x}, ${z}) escaped table bounds (${boundX}, ${boundZ}) for ${state.variant}`,
    );
    assert.notEqual(
      geo.surfaceAt(x, z),
      SURF_FLOOR,
      `ball ${i} on table at (${x}, ${z}) must not be on SURF_FLOOR`,
    );
    for (let j = i + 1; j < spec.numBalls; j++) {
      if (!state.on[j]) continue;
      const dist = Math.hypot(state.xz[j * 2] - x, state.xz[j * 2 + 1] - z);
      assert.ok(
        dist >= minDist,
        `balls ${i} and ${j} overlap: dist=${dist} < ${minDist} in ${state.variant}`,
      );
    }
  }

  // 4. Snooker score & reds monotonicity within frame
  if (spec.family === 'snooker' && prev && prev.frameNo === state.frameNo) {
    assert.ok(state.scores[0] >= prev.scores[0], `snooker score[0] regressed: ${prev.scores[0]} -> ${state.scores[0]}`);
    assert.ok(state.scores[1] >= prev.scores[1], `snooker score[1] regressed: ${prev.scores[1]} -> ${state.scores[1]}`);
    if (actionKind === 'shoot') {
      assert.ok(
        redsLeft(state.on) <= redsLeft(prev.on),
        `snooker reds increased on shoot: ${redsLeft(prev.on)} -> ${redsLeft(state.on)}`,
      );
    }
  }

  // 5. Chase zero-sum score conservation across all players & frames
  if (spec.family === 'chase') {
    const sum = state.scores.reduce((acc, v) => acc + v, 0);
    assert.equal(sum, 0, `chase scores must remain zero-sum (got ${JSON.stringify(state.scores)})`);
  }

  // 6. Cards conservation & hand size invariants
  if (state.variant === 'cards') {
    const cs = state.cardState;
    assert.ok(cs, 'cards variant must always carry cardState');
    let total = cs.deck.length + cs.discard.length + (cs.activeField ? 1 : 0);
    for (const hand of cs.hands) {
      assert.ok(hand.length <= MAX_HAND_SIZE, `hand exceeded MAX_HAND_SIZE (${hand.length})`);
      total += hand.length;
    }
    assert.equal(total, CARD_CATALOG.length, `card conservation violated: ${total} !== ${CARD_CATALOG.length}`);
  }
}

function runRecordedSequenceAndVerify(
  variant: GameVariant,
  seed: number,
  options: MatchOptions,
  steps: readonly StepSpec[],
): void {
  const tier = options.tableTier ?? 'club';
  const recorder = new MatchRecorder(3, seed, { ...options, variant });
  const liveHashes: number[] = [];

  assertDomainInvariants(recorder.state, null, 'init', tier);

  for (const step of steps) {
    const prev = cloneGameState(recorder.state);
    if (prev.phase === 'over') {
      const nextState = recorder.next();
      assert.ok(nextState, 'next() must succeed when phase === over');
      assertDomainInvariants(recorder.state, prev, 'next', tier);
      continue;
    }

    if (step.kind === 'chalk') {
      recorder.chalk(prev.turn, step.chalkAmount);
      assertDomainInvariants(recorder.state, prev, 'chalk', tier);
      continue;
    }

    if (step.kind === 'decide' && variant === 'snooker') {
      const decided = recorder.decide(prev.turn, step.decideWhat);
      if (decided) {
        assertDomainInvariants(recorder.state, prev, 'decide', tier);
        continue;
      }
    }

    if (step.kind === 'timeout') {
      const timedOut = recorder.timeout(prev.turn);
      assert.ok(timedOut, 'timeout on active turn must succeed');
      assertDomainInvariants(recorder.state, prev, 'timeout', tier);
      continue;
    }

    if (step.kind === 'play_card' && variant === 'cards' && prev.cardState) {
      const cs = prev.cardState;
      for (let offset = 0; offset < prev.playerCount; offset++) {
        const seat = (prev.turn + offset) % prev.playerCount;
        const hand = cs.hands[seat];
        if (hand.length === 0) continue;
        const candidate = hand[step.cardSlot % hand.length];
        if (canPlayCard(cs, seat, prev.turn, candidate)) {
          const played = recorder.playCard(seat, candidate);
          assert.ok(played, 'legal card play must succeed');
          assertDomainInvariants(recorder.state, prev, 'play_card', tier);
          break;
        }
      }
    }

    const activePre = cloneGameState(recorder.state);
    if (activePre.phase === 'over') continue;
    const cmd = buildGeneratedShot(activePre, step);
    const res = recorder.shoot(activePre.turn, cmd);
    if (res) {
      liveHashes.push(res.hash);
      assertDomainInvariants(recorder.state, activePre, 'shoot', tier);
    }
  }

  // Round-trip serialize -> parse -> replay must match bit-for-bit
  const raw = serializeRecording(recorder.toRecording());
  const parsed = parseRecording(raw);
  assert.ok(parsed !== null, 'recorded match must parse cleanly');
  const replayed = replayRecording(parsed);
  assert.equal(replayed.ok, true, `replay failed for ${variant}: ${replayed.error}`);
  assert.deepEqual(replayed.mismatches, []);
  assert.deepEqual(replayed.stepHashes, liveHashes);
  assert.deepEqual(replayed.finalState, recorder.state);
}

test('PBT: snooker multi-shot domain invariants & bit-exact replay determinism', () => {
  assertProperty(
    'snooker-invariants',
    20260401,
    8,
    fc.property(
      fc.integer({ min: 1, max: 1_000_000 }),
      fc.constantFrom<TableTierId>('club', 'tour', 'pro'),
      fc.constantFrom<SetupMode>('fixed', 'open'),
      fc.array(stepSpecArb, { minLength: 3, maxLength: 6 }),
      (seed, tableTier, setupMode, steps) => {
        runRecordedSequenceAndVerify('snooker', seed, { tableTier, setupMode }, steps);
      },
    ),
  );
});

test('PBT: chinese8 multi-shot domain invariants & bit-exact replay determinism', () => {
  assertProperty(
    'chinese8-invariants',
    20260402,
    8,
    fc.property(
      fc.integer({ min: 1, max: 1_000_000 }),
      fc.constantFrom<TableTierId>('club', 'tour', 'pro'),
      fc.array(stepSpecArb, { minLength: 3, maxLength: 6 }),
      (seed, tableTier, steps) => {
        runRecordedSequenceAndVerify('chinese8', seed, { tableTier }, steps);
      },
    ),
  );
});

test('PBT: chase9 / chase6 / chase4 (2P-4P) zero-sum & domain invariants & replay determinism', () => {
  assertProperty(
    'chase-invariants',
    20260403,
    12,
    fc.property(
      fc.constantFrom<'chase9' | 'chase6' | 'chase4'>('chase9', 'chase6', 'chase4'),
      fc.integer({ min: 2, max: 4 }),
      fc.integer({ min: 1, max: 1_000_000 }),
      fc.array(stepSpecArb, { minLength: 3, maxLength: 6 }),
      (variant, playerCount, seed, steps) => {
        runRecordedSequenceAndVerify(variant, seed, { playerCount }, steps);
      },
    ),
  );
});

test('PBT: cards variant card conservation, physics modifiers, & replay determinism', () => {
  assertProperty(
    'cards-invariants',
    20260404,
    8,
    fc.property(
      fc.integer({ min: 1, max: 1_000_000 }),
      fc.array(stepSpecArb, { minLength: 3, maxLength: 6 }),
      (seed, steps) => {
        runRecordedSequenceAndVerify('cards', seed, { tableTier: 'club' }, steps);
      },
    ),
  );
});

test('PBT fuzzing: isShotCmd, parseSeatPresence, parseClientProgressEventResult, parseStoredProfile, parseRecording never throw and preserve safety invariants', () => {
  const protoPollutionArb = fc.constantFrom<unknown>(
    JSON.parse('{"__proto__":{"polluted":true}}'),
    JSON.parse('{"constructor":{"prototype":{"polluted":true}}}'),
    { toString: null, valueOf: null },
  );
  const fuzzInputArb = fc.oneof(fc.anything(), fc.jsonValue(), fc.string({ maxLength: 256 }), protoPollutionArb);

  assertProperty(
    'fuzz-isShotCmd',
    20260501,
    400,
    fc.property(fuzzInputArb, (raw) => {
      const ok = isShotCmd(raw);
      assert.equal(typeof ok, 'boolean');
      if (ok) {
        const s = raw.shot;
        assert.ok(
          [s.dx, s.dz, s.ec, s.es, s.oa, s.ob, s.speed].every((v) => typeof v === 'number' && Number.isFinite(v)),
        );
        assert.ok(Math.hypot(s.dx, s.dz) > 1e-9);
        assert.ok(Math.hypot(s.ec, s.es) > 1e-9);
        assert.ok(Number.isInteger(raw.nominated) && raw.nominated >= -1);
        assert.ok(
          raw.cue === null ||
            (Array.isArray(raw.cue) &&
              raw.cue.length === 2 &&
              Number.isFinite(raw.cue[0]) &&
              Number.isFinite(raw.cue[1])),
        );
      }
    }),
  );

  assertProperty(
    'fuzz-parseSeatPresence',
    20260502,
    400,
    fc.property(fuzzInputArb, (raw) => {
      const parsed = parseSeatPresence(raw);
      if (parsed !== null) {
        assert.ok(Number.isFinite(parsed.x) && Math.abs(parsed.x) <= POSE_BOUNDS.maxRoomX);
        assert.ok(Number.isFinite(parsed.z) && Math.abs(parsed.z) <= POSE_BOUNDS.maxRoomZ);
        assert.ok(Number.isFinite(parsed.ey) && parsed.ey >= POSE_BOUNDS.minEy && parsed.ey <= POSE_BOUNDS.maxEy);
        assert.ok(Math.hypot(parsed.dx, parsed.dz) > 0.5);
      }
    }),
  );

  assertProperty(
    'fuzz-parseClientProgressEventResult',
    20260503,
    400,
    fc.property(
      fc.oneof(
        fuzzInputArb,
        // Targeted adversarial forged-online progress attempts
        fc.record({
          type: fc.constantFrom('shot', 'frame', 'match', 'etiquette'),
          mode: fc.constantFrom('online', 'ai', 'practice', 'exam', 'ghost', 'daily', 'tour'),
          variant: fc.constantFrom('snooker', 'chinese8', 'chase9', 'cards', 'bogus'),
          recordId: fc.string({ maxLength: 48 }),
          won: fc.boolean(),
        }),
      ),
      (raw) => {
        const res = parseClientProgressEventResult(raw);
        assert.equal(typeof res.ok, 'boolean');
        if (res.ok) {
          assert.equal(
            isOnlineProgressEvent(res.event),
            false,
            'parseClientProgressEventResult must never accept forged online progress events',
          );
        }
      },
    ),
  );

  assertProperty(
    'fuzz-parseStoredProfile',
    20260504,
    400,
    fc.property(fuzzInputArb, (raw) => {
      const profile = parseStoredProfile(raw);
      if (profile !== null) {
        assert.equal(profile.key, normalizeUsername(profile.username)?.key);
        assert.ok(Number.isFinite(profile.createdAt) && profile.createdAt >= 0);
        assert.ok(Number.isFinite(profile.updatedAt) && profile.updatedAt >= 0);
        assert.ok(Number.isInteger(profile.stats.totalShots) && profile.stats.totalShots >= 0);
      }
    }),
  );

  assertProperty(
    'fuzz-parseRecording',
    20260505,
    400,
    fc.property(fuzzInputArb, (raw) => {
      const rec = parseRecording(raw);
      if (rec !== null) {
        assert.equal(rec.version, 1);
        assert.ok(Number.isInteger(rec.bestOf) && rec.bestOf >= 1);
        assert.ok(Number.isSafeInteger(rec.seed));
        const res = replayRecording(rec);
        assert.equal(typeof res.ok, 'boolean');
      }
    }),
  );
});

class FuzzPeer implements Conn {
  readonly inbox: ServerMsg[] = [];
  closed = false;

  send(msg: ServerMsg): void {
    this.inbox.push(msg);
  }

  close(): void {
    this.closed = true;
  }
}

test('PBT fuzzing: Lobby.handle(peer, rawString) never throws and preserves room & spectator isolation invariants', () => {
  const clock = { now: 1_000_000 };
  const lobby = new Lobby(() => clock.now);
  const host = new FuzzPeer();
  const guest = new FuzzPeer();
  const spectator = new FuzzPeer();
  const stranger = new FuzzPeer();

  lobby.handle(host, JSON.stringify({ t: 'create', v: PROTOCOL, name: 'Host', bestOf: 3, variant: 'snooker' }));
  const created = host.inbox.find((m) => m.t === 'room');
  assert.ok(created && created.t === 'room');
  const code = created.code;

  lobby.handle(guest, JSON.stringify({ t: 'join', v: PROTOCOL, name: 'Guest', code }));
  lobby.handle(spectator, JSON.stringify({ t: 'spectate', v: PROTOCOL, name: 'Spec', code }));

  const startedRoom = guest.inbox.find((m) => m.t === 'room');
  assert.ok(startedRoom && startedRoom.t === 'room' && startedRoom.state !== null);
  const snapshotBeforeSpecFuzz = cloneGameState(startedRoom.state);

  const wireMsgArb = fc.oneof(
    fc.string({ maxLength: 256 }),
    fc.constantFrom(
      '{"__proto__":{"polluted":true},"t":"shoot"}',
      '{"t":"create","v":1,"bestOf":3,"constructor":{"prototype":{}}}',
      '{"t":"shoot","cmd":{"shot":{"dx":1,"dz":0,"ec":1,"es":0,"oa":0,"ob":0,"speed":1},"nominated":0,"cue":null}}',
    ),
    fc.jsonValue().map((v) => JSON.stringify(v)),
    fc
      .record({
        t: fc.constantFrom(
          'create',
          'join',
          'spectate',
          'rejoin',
          'shoot',
          'decide',
          'concede',
          'next',
          'pose',
          'presence',
          'emote',
          'disrupt',
          'loadout',
          'chalk',
          'play_card',
          'ping',
          'bogus',
        ),
        v: fc.oneof(fc.constant(PROTOCOL), fc.integer({ min: -5, max: 5 }), fc.string()),
        code: fc.oneof(fc.constant(code), fc.string({ maxLength: 12 })),
        token: fc.string({ maxLength: 40 }),
        cmd: fc.jsonValue(),
        p: fc.jsonValue(),
        what: fc.jsonValue(),
        amount: fc.jsonValue(),
        cardId: fc.jsonValue(),
        emote: fc.jsonValue(),
        kind: fc.jsonValue(),
        ts: fc.jsonValue(),
      })
      .map((obj) => JSON.stringify(obj)),
  );

  // 1. Fuzzing spectator with arbitrary payloads must never throw and never mutate match state
  assertProperty(
    'fuzz-lobby-spectator',
    20260601,
    200,
    fc.property(wireMsgArb, (raw) => {
      // Avoid accidental room-leaving commands (create/join/rejoin/spectate) so spectator stays attached
      let parsedType: unknown = null;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          parsedType = (parsed as Record<string, unknown>).t;
        }
      } catch {
        // invalid JSON is great fuzz input
      }
      if (parsedType === 'create' || parsedType === 'join' || parsedType === 'rejoin' || parsedType === 'spectate') {
        return;
      }
      spectator.inbox.length = 0;
      lobby.handle(spectator, raw);
      assert.equal(lobby.roomCount, 1);
    }),
  );

  // Confirm spectator fuzzing never mutated room match state (verified via fresh spectator join snapshot)
  const verifierSpec = new FuzzPeer();
  lobby.handle(verifierSpec, JSON.stringify({ t: 'spectate', v: PROTOCOL, name: 'Verifier', code }));
  const verifyRoom = verifierSpec.inbox.find((m) => m.t === 'room');
  assert.ok(verifyRoom && verifyRoom.t === 'room' && verifyRoom.state !== null);
  assert.deepEqual(verifyRoom.state, snapshotBeforeSpecFuzz, 'spectator fuzzing must never mutate match state');

  // 2. Fuzzing stranger peer with arbitrary strings & structured payloads never throws
  assertProperty(
    'fuzz-lobby-stranger',
    20260602,
    250,
    fc.property(wireMsgArb, (raw) => {
      stranger.inbox.length = 0;
      lobby.handle(stranger, raw);
      lobby.drop(stranger);
    }),
  );

  // 3. Fuzzing seated host peer with arbitrary strings & structured payloads never throws
  assertProperty(
    'fuzz-lobby-seated',
    20260603,
    200,
    fc.property(wireMsgArb, (raw) => {
      host.inbox.length = 0;
      lobby.handle(host, raw);
      clock.now += 10;
    }),
  );

  lobby.drop(host);
  lobby.drop(guest);
  lobby.drop(spectator);
  lobby.drop(verifierSpec);
});
