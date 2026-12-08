# Formal Verification: Multiplayer Lobby Protocol

`formal/LobbyProtocol.tla` is an executable TLA+ specification of the concurrent online multiplayer lobby, match lifecycle, and WebSocket session-epoch protocol. TLC exhaustively checks all reachable interleavings under finite bounds (`formal/LobbyProtocol.cfg`) for deadlock freedom and 8 safety invariants.

## Model-to-Code Mapping

| TLA+ Element | Production Source | Behavior Modeled |
| --- | --- | --- |
| `CreateRoom` | `Lobby.create` (`server/lobby.ts`) | Room creation, host seat 0 allocation, `where` binding, fresh token |
| `JoinSeat` | `Lobby.join` (`server/lobby.ts`) | Seat 1 join, match start when all seats connected, `resetFrameState` + `startTurnClock` |
| `SpectateJoin` / `DisconnectSpectator` | `Lobby.spectate`, `Lobby.drop` (`server/lobby.ts`) | Spectator join/leave, `room.spectators` & `Lobby.where` routing |
| `SpectatorAttemptAction` | `Lobby.handle`, `CLIENT_MSG_ROLE_POLICY` (`server/lobby.ts`) | Seated-only actions sent by spectator rejected with zero state mutation |
| `DisconnectPlayer` | `Lobby.drop`, `resetSeatSlot` (`server/lobby.ts`) | Pre-match seat reset & empty-room deletion (evicting spectators); in-match offline mark & `emptySince` |
| `RejoinOffline` / `RejoinBadToken` | `Lobby.rejoin`, `Lobby.seatConn` (`server/lobby.ts`) | Token-matched seat restoration without resetting frame; paused shot-clock shift by `pauseDelta`; bad-token rejection |
| `RejoinReplace` / `ReceiveReplacedClose` | `Lobby.seatConn` (`server/lobby.ts`), `conn.close()` (`server/index.ts`), `OnlineSession` `WS_CLOSE_REPLACED` (`src/game/session.ts`) | Duplicate connection replaces active seat socket, deletes old socket from `Lobby.where`, closes old socket with `4001`, clears saved seat |
| `StaleClientToServer` / `StaleServerToClient` | `Lobby.handle` (`!at -> noRoom`), `OnlineSession` `ws !== this.ws` (`src/game/session.ts`) | Delayed/in-flight messages on superseded socket epochs dropped with zero room or client mutation |
| `ShootOk` / `ShootReject` | `Lobby` `case 'shoot'` (`server/lobby.ts`), `Match.shoot` (`shared/match.ts`) | Turn-owner & `now >= busyUntil` gating, turn transition, `canDecide` foul/miss state, fluke window open (prior snub), frame-over recording |
| `DecideOk` / `DecideReject` | `Lobby` `case 'decide'` (`server/lobby.ts`), `putBack`/`replaceBalls` (`shared/rules.ts`) | Turn-owner & `busyUntil` gated foul/miss decision, turn swap, fresh turn clock |
| `Concede` | `Lobby` `case 'concede'`, `resetFrameEndedOverlay` (`server/lobby.ts`) | Frame concession, overlay/clock/fluke clearing, frame recording |
| `TriggerTransient` | `Lobby` `case 'disrupt'` / `case 'emote'` (`server/lobby.ts`) | Non-null `activeActions` / `activeEmotes` during play (verifies cleanup on reset) |
| `FlukeAck` / `FlukeExpire` | `Lobby` `case 'emote'` (`apologize`), `RoomFlukeTracker` (`server/flukeWindow.ts`) | Offender-only ack while open (`now < deadlineAt` because `resolveExpiredFluke` runs before `isPendingFor`); tick expiry snub |
| `ShotClockExpire` | `Lobby.resolveExpiredShotClock` (`server/lobby.ts`) | Active-turn timeout when `emptySince === null` and `now >= busyUntil`, turn handoff or frame-over |
| `ReadyNext` | `Lobby` `case 'next'`, `resetFrameState` (`server/lobby.ts`) | Per-seat readiness, full frame reset (`busyUntil`, `activeActions`, `activeEmotes`, `pendingFluke`, `seatReady`), rematch `recordedFrames` clear |
| `SweepRoom` | `Lobby.sweep` (`server/lobby.ts`) | Empty-room TTL expiry, room deletion, spectator eviction |

## Checked Safety Invariants (`LobbyProtocol.cfg`)

1. **`TypeOK`**: Strict domain/type bounds for every server, fluke, routing, and client variable.
2. **`SeatExclusivity`**: Bijection consistency across `room.seats[s].conn`, `room.spectators`, and `Lobby.where`; at most one active socket per seat and at most one role/seat per socket.
3. **`TurnOwnership`**: Only the active `turn` seat may execute `ShootOk` while `roomMatchPhase = "playing"` and `now >= busyUntil`; rejected shots never mutate match state.
4. **`NoSpectatorMutation`**: Spectator actions never mutate match state, turn, readiness, seat connections, or transient room state.
5. **`RejoinPreservesSeatAndState`**: Token-matched rejoin restores the exact seat without resetting an in-progress frame; invalid tokens mutate nothing.
6. **`StaleSocketIsolation`**: Superseded sockets never appear in `Lobby.where`, `seatConn`, or `spectators`; stale client->server and server->client messages on old epochs never mutate room or client state.
7. **`CleanFrameResetInvariant`**: Live frames never carry leaked `seatReady` flags; ended frames clear `shotClock`; `frame_reset` cleanly clears `busyUntil`, `pendingFluke`, `hasActiveAction`, `hasActiveEmote`, `seatReady`, and (on rematch) `recordedFrames`.
8. **`FlukeWindowBounds`**: `pendingFlukeSeat` and `pendingFlukeDeadline` stay paired on an occupied seat; `FlukeAck` succeeds only for the pending offender while `now < pendingFlukeDeadline`.

## Model Bounds & State-Space Stats

Configured in `formal/LobbyProtocol.cfg`:
- 2 player seats (`0`, `1`) + 1 spectator (`2`), `MaxEpoch = 2` (players), `MaxSpecEpoch = 1` (spectator), total player socket allocation budget `<= 3`
- Discrete time `MaxTime = 2` (`BusyDur = 1`, `ShotClockDur = 2`, `FlukeDur = 2`, `RoomTTL = 1`)
- `MaxFrame = 1`, `MaxMatchSeq = 2` (covers Match 1 -> rematch `resetFrameState` -> Match 2), `MaxShot = 2`

Exhaustive TLC 2.19 results (16 workers, all 24 actions covered with non-zero hits):
- **States generated**: `3,613,950`
- **Distinct states**: `231,466`
- **Graph depth / diameter**: `20`
- **Deadlocks**: `0`
- **Invariant violations**: `0`
- **Runtime**: ~7.3s

## Running TLC

```bash
# Exhaustive model check (< 10s)
node tools/check-tla.mjs

# Exhaustive check + injected-bug mutant proofs (spectator mutation, busyUntil leak, stale epoch guard bypass)
node tools/check-tla.mjs --verify-mutant

# Custom tla2tools.jar path if not in default discovery paths
TLA2TOOLS_JAR=/path/to/tla2tools.jar node tools/check-tla.mjs
```
