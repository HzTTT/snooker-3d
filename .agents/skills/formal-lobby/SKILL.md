---
name: formal-lobby
description: Maintain and run TLC formal model checking on formal/LobbyProtocol.tla via tools/check-tla.mjs when changing multiplayer lobby, fluke window, or online WebSocket session code.
---

# Formal Lobby Verification (`LobbyProtocol.tla`)

Use this skill whenever a task touches multiplayer room concurrency, seat ownership, reconnect/rejoin, socket replacement, shot clocks, fluke windows, or frame-reset lifecycle.

## 1. When to Update & Re-Run the Model

Update `formal/LobbyProtocol.tla` (and re-verify with TLC) on any behavioral change to:
- `server/lobby.ts`: `create`, `join`, `spectate`, `rejoin`, `drop`, `seatConn`, `CLIENT_MSG_ROLE_POLICY`, `busyUntil`, `shoot`, `decide`, `concede`, `next`, `resetFrameState`, `resetFrameEndedOverlay`, `resolveExpiredShotClock`, `sweep`.
- `server/flukeWindow.ts`: `RoomFlukeTracker` (`openFromShot`, `tryAcknowledge`, `resolveIfExpired`, `forceSnubPending`, `clearPending`).
- `server/index.ts`: `WS_CLOSE_REPLACED` close path or WebSocket `close -> lobby.drop` lifecycle.
- `src/game/session.ts`: `OnlineSession` socket epoch guard (`ws !== this.ws`), `WS_CLOSE_REPLACED` handling, saved-seat token clearing, or reconnect/rejoin transitions.

## 2. Running TLC

```bash
# Exhaustive state-space check (~7s, must finish < 10s with 0 deadlocks & 0 violations)
node tools/check-tla.mjs

# Full check + 3 injected-bug mutant proofs (proves TLC actually catches violations)
node tools/check-tla.mjs --verify-mutant

# Run only the mutant counterexample proofs (~3s)
node tools/check-tla.mjs --only-mutant
```

`tools/check-tla.mjs` auto-discovers `tla2tools.jar` via `TLA2TOOLS_JAR` or standard paths (`~/.local/share/tla/tla2tools.jar`, `/usr/share/java/tla2tools.jar`, etc.) and validates ZIP/JAR magic bytes (`PK\x03\x04`) so executable shims are skipped.

## 3. Distinguishing Model Drift from Real Concurrency Bugs

When TLC reports an invariant violation or deadlock after a code or spec edit, follow this order:

1. **Read the minimal counterexample trace** (`State 1` -> ... -> `State N`) from TLC output and map each TLA+ action back to the exact method in `server/lobby.ts` / `server/flukeWindow.ts` / `src/game/session.ts` (see `formal/README.md`).
2. **Check whether production code allows that exact interleaving**:
   - **Real concurrency bug**: If the TypeScript code actually permits the failing interleaving (e.g., a race where `rejoin` resets a frame, a spectator action mutates room state, a stale socket mutates `OnlineSession`, or `resetFrameState` forgets to clear a transient field), **first write a failing deterministic test** in `tests/lobby.test.ts` or `tests/session.test.ts` reproducing the TLC trace, then fix the TypeScript code and re-run both `npm test` and `node tools/check-tla.mjs`.
   - **Model drift**: If production code already prevents the interleaving via a guard missing from the TLA+ action (or intentionally changed a protocol contract, such as adding a new seated message type or changing a reset field), update the corresponding action/invariant in `formal/LobbyProtocol.tla` and `formal/README.md`, citing the exact TypeScript line/guard.
3. **Never weaken an invariant to silence a counterexample** without verifying whether the invariant itself changed by product decision.

## 4. Editing Guardrails for `LobbyProtocol.tla`

- **Preserve deadlock checking**: Bound finite exploration in `StateConstraint` (not by hard-disabling actions at `MaxTime` / `MaxShot` / `MaxEpoch` boundaries), so TLC still catches genuine protocol deadlocks.
- **Avoid state-space blowup**: Record two-state contract violations via the zero-overhead `violations` latch (`LatchIf(...)`) rather than adding multi-field history variables, and keep `node tools/check-tla.mjs` under 10 seconds.
- **Verify mutants**: After changing any action or invariant, run `node tools/check-tla.mjs --verify-mutant` to confirm the spec's invariants still produce counterexamples when broken.
