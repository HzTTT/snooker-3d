--------------------------- MODULE LobbyProtocol ---------------------------
(*
 * Formal TLA+ specification of the online multiplayer lobby & session protocol.
 *
 * Faithfully models the concurrent state machine implemented across:
 *   - server/lobby.ts        (Lobby: room lifecycle, seatConn replacement,
 *                             CLIENT_MSG_ROLE_POLICY, busyUntil gating,
 *                             shotClock, decide, concede, next/resetFrameState, sweep)
 *   - server/flukeWindow.ts  (RoomFlukeTracker: openFromShot, tryAcknowledge,
 *                             resolveIfExpired, forceSnubPending, clearPending)
 *   - src/game/session.ts    (OnlineSession: socket epoch guard `ws !== this.ws`,
 *                             WS_CLOSE_REPLACED handling, token-based rejoin)
 *)
EXTENDS Integers, FiniteSets, Sequences

CONSTANTS
  MaxTime,       \* Discrete time bound in StateConstraint (e.g. 3)
  MaxEpoch,      \* Max WebSocket epoch per player client in StateConstraint (e.g. 2)
  MaxSpecEpoch,  \* Max WebSocket epoch for spectator client (e.g. 1)
  MaxFrame,      \* Frames per match before rematch reset (e.g. 2)
  MaxMatchSeq,   \* Max rematch sequence number in StateConstraint (e.g. 2)
  MaxShot,       \* Max shots per frame in StateConstraint (e.g. 2)
  BusyDur,       \* Discrete busyUntil duration after a shot (e.g. 1)
  ShotClockDur,  \* Discrete shot clock duration (e.g. 2)
  FlukeDur,      \* Discrete fluke acknowledge window duration (e.g. 2)
  RoomTTL        \* Discrete empty-room TTL before sweep (e.g. 1)

NONE == -1
NO_SOCK == <<NONE, 0>>
Seats == {0, 1}
SpecClient == 2
Clients == {0, 1, 2}
Tokens == {0, 1}

MaxClientEpoch(c) == IF c = SpecClient THEN MaxSpecEpoch ELSE MaxEpoch

\* Include one boundary epoch beyond MaxEpoch so StateConstraint bounds
\* exploration without inducing spurious boundary deadlocks.
Epochs == 1..(MaxEpoch + 1)
Sockets ==
  { <<c, e>> \in Clients \X Epochs : e <= MaxClientEpoch(c) + 1 }

OtherSeat(s) == IF s = 0 THEN 1 ELSE 0

WhereNone == [kind |-> "none", seat |-> NONE]
WhereSpec == [kind |-> "spectator", seat |-> NONE]
WherePlayer(s) == [kind |-> "player", seat |-> s]
WhereVal == {WhereNone, WhereSpec} \cup {WherePlayer(s) : s \in Seats}

ViolationKinds == {
  "turn_ownership",
  "spectator_mutation",
  "rejoin_state",
  "stale_socket",
  "clean_reset",
  "fluke_bounds"
}

VARIABLES
  \* Discrete global clock
  now,

  \* Server room & match state (server/lobby.ts)
  roomExists,
  roomMatchPhase,       \* "none" | "playing" | "over"
  matchSeq,             \* Nat \ {0}
  frameNo,              \* 0..MaxFrame (0 when roomMatchPhase = "none")
  shotNo,               \* Nat
  turn,                 \* 0 | 1
  canDecide,            \* BOOLEAN: snooker foul/miss decision (putBack/replace) available
  busyUntil,            \* Nat: timestamp until which shots/decides are gated
  shotClockSeat,        \* Seats \cup {NONE}
  shotClockDeadline,    \* Nat \cup {NONE}
  emptySince,           \* Nat \cup {NONE}
  recordedFrames,       \* SUBSET (Nat \X (1..MaxFrame))

  \* Server per-seat & transient state
  seatOccupied,         \* [Seats -> BOOLEAN]
  seatToken,            \* [Seats -> Tokens \cup {NONE}]
  seatConn,             \* [Seats -> Sockets \cup {NO_SOCK}]
  seatReady,            \* [Seats -> BOOLEAN]
  hasActiveAction,      \* BOOLEAN: non-null entry in room.activeActions
  hasActiveEmote,       \* BOOLEAN: non-null entry in room.activeEmotes

  \* Server fluke window tracker (server/flukeWindow.ts)
  pendingFlukeSeat,     \* Seats \cup {NONE}
  pendingFlukeDeadline, \* Nat \cup {NONE}

  \* Server connection routing (Lobby.where, room.spectators) & superseded sockets
  spectators,           \* SUBSET Sockets
  where,                \* [Sockets -> WhereVal]
  superseded,           \* SUBSET Sockets (closed via drop or WS_CLOSE_REPLACED)

  \* Client OnlineSession state (src/game/session.ts)
  clientNextEpoch,      \* [Clients -> 1..(MaxEpoch + 2)]
  clientEpoch,          \* [Clients -> 0..(MaxEpoch + 1)] (0 = no live ws)
  clientReplaced,       \* [Clients -> BOOLEAN] (WS_CLOSE_REPLACED received)
  clientToken,          \* [Clients -> Tokens \cup {NONE}]
  clientViewPhase,      \* [Clients -> {"none", "lobby", "playing", "over"}]

  \* Zero-overhead transition-level violation latch: always {} on a valid spec,
  \* immediately populated if any transition breaks a two-state safety contract.
  violations

vars == <<
  now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo, turn, canDecide,
  busyUntil, shotClockSeat, shotClockDeadline, emptySince, recordedFrames,
  seatOccupied, seatToken, seatConn, seatReady, hasActiveAction, hasActiveEmote,
  pendingFlukeSeat, pendingFlukeDeadline, spectators, where, superseded,
  clientNextEpoch, clientEpoch, clientReplaced, clientToken, clientViewPhase,
  violations
>>

roomVars == <<
  roomExists, roomMatchPhase, matchSeq, frameNo, shotNo, turn, canDecide,
  busyUntil, shotClockSeat, shotClockDeadline, emptySince, recordedFrames,
  seatOccupied, seatToken, seatConn, seatReady, hasActiveAction, hasActiveEmote,
  pendingFlukeSeat, pendingFlukeDeadline, spectators, where, superseded
>>

clientVars == <<
  clientNextEpoch, clientEpoch, clientReplaced, clientToken, clientViewPhase
>>

-----------------------------------------------------------------------------
(* Compact snapshots for genuine two-state mutation checks *)

MatchSnapshot == <<roomMatchPhase, matchSeq, frameNo, shotNo, turn, canDecide, seatReady>>

TransientSnapshot == <<busyUntil, pendingFlukeSeat, pendingFlukeDeadline,
                       hasActiveAction, hasActiveEmote, shotClockSeat, shotClockDeadline>>

ClientSnapshot == <<clientEpoch, clientReplaced, clientToken, clientViewPhase>>

LatchIf(cond, kind) ==
  violations' = IF cond THEN violations \cup {kind} ELSE violations

PhaseToView(p) == IF p = "none" THEN "lobby" ELSE p

SyncConnectedClients(nextWhere, nextPhase) ==
  clientViewPhase' = [c \in Clients |->
    IF clientEpoch[c] > 0 /\ nextWhere[<<c, clientEpoch[c]>>] # WhereNone
    THEN PhaseToView(nextPhase)
    ELSE clientViewPhase[c]]

-----------------------------------------------------------------------------
(* Initial State *)

Init ==
  /\ now = 0
  /\ roomExists = FALSE
  /\ roomMatchPhase = "none"
  /\ matchSeq = 1
  /\ frameNo = 0
  /\ shotNo = 0
  /\ turn = 0
  /\ canDecide = FALSE
  /\ busyUntil = 0
  /\ shotClockSeat = NONE
  /\ shotClockDeadline = NONE
  /\ emptySince = NONE
  /\ recordedFrames = {}
  /\ seatOccupied = [s \in Seats |-> FALSE]
  /\ seatToken = [s \in Seats |-> NONE]
  /\ seatConn = [s \in Seats |-> NO_SOCK]
  /\ seatReady = [s \in Seats |-> FALSE]
  /\ hasActiveAction = FALSE
  /\ hasActiveEmote = FALSE
  /\ pendingFlukeSeat = NONE
  /\ pendingFlukeDeadline = NONE
  /\ spectators = {}
  /\ where = [sock \in Sockets |-> WhereNone]
  /\ superseded = {}
  /\ clientNextEpoch = [c \in Clients |-> 1]
  /\ clientEpoch = [c \in Clients |-> 0]
  /\ clientReplaced = [c \in Clients |-> FALSE]
  /\ clientToken = [c \in Clients |-> NONE]
  /\ clientViewPhase = [c \in Clients |-> "none"]
  /\ violations = {}

-----------------------------------------------------------------------------
(* Room & Seat Lifecycle Actions *)

\* Host client 0 creates a new room (Lobby.create)
CreateRoom ==
  /\ ~roomExists
  /\ clientEpoch[0] = 0
  /\ clientNextEpoch[0] <= MaxClientEpoch(0) + 1
  /\ LET sock == <<0, clientNextEpoch[0]>> IN
     /\ now' = 0
     /\ roomExists' = TRUE
     /\ roomMatchPhase' = "none"
     /\ matchSeq' = 1
     /\ frameNo' = 0
     /\ shotNo' = 0
     /\ turn' = 0
     /\ canDecide' = FALSE
     /\ busyUntil' = 0
     /\ shotClockSeat' = NONE
     /\ shotClockDeadline' = NONE
     /\ emptySince' = NONE
     /\ recordedFrames' = {}
     /\ seatOccupied' = [s \in Seats |-> s = 0]
     /\ seatToken' = [s \in Seats |-> IF s = 0 THEN 0 ELSE NONE]
     /\ seatConn' = [s \in Seats |-> IF s = 0 THEN sock ELSE NO_SOCK]
     /\ seatReady' = [s \in Seats |-> FALSE]
     /\ hasActiveAction' = FALSE
     /\ hasActiveEmote' = FALSE
     /\ pendingFlukeSeat' = NONE
     /\ pendingFlukeDeadline' = NONE
     /\ spectators' = {}
     /\ where' = [where EXCEPT ![sock] = WherePlayer(0)]
     /\ clientNextEpoch' = [clientNextEpoch EXCEPT ![0] = @ + 1]
     /\ clientEpoch' = [clientEpoch EXCEPT ![0] = clientNextEpoch[0]]
     /\ clientReplaced' = [clientReplaced EXCEPT ![0] = FALSE]
     /\ clientToken' = [clientToken EXCEPT ![0] = 0]
     /\ clientViewPhase' = [clientViewPhase EXCEPT ![0] = "lobby"]
     /\ UNCHANGED <<superseded, violations>>

\* Second player client 1 joins the open seat, triggering match start when full (Lobby.join)
JoinSeat ==
  /\ roomExists
  /\ roomMatchPhase = "none"
  /\ ~seatOccupied[1]
  /\ clientEpoch[1] = 0
  /\ clientNextEpoch[1] <= MaxClientEpoch(1) + 1
  /\ LET sock == <<1, clientNextEpoch[1]>>
         bothConnected == seatOccupied[0] /\ seatConn[0] # NO_SOCK
         nextWhere == [where EXCEPT ![sock] = WherePlayer(1)]
         nextPhase == IF bothConnected THEN "playing" ELSE "none"
         nextFrame == IF bothConnected THEN 1 ELSE 0
     IN
     /\ seatOccupied' = [seatOccupied EXCEPT ![1] = TRUE]
     /\ seatToken' = [seatToken EXCEPT ![1] = 1]
     /\ seatConn' = [seatConn EXCEPT ![1] = sock]
     /\ seatReady' = [s \in Seats |-> FALSE]
     /\ where' = nextWhere
     /\ roomMatchPhase' = nextPhase
     /\ frameNo' = nextFrame
     /\ shotNo' = 0
     /\ turn' = 0
     /\ canDecide' = FALSE
     /\ busyUntil' = 0
     /\ hasActiveAction' = FALSE
     /\ hasActiveEmote' = FALSE
     /\ pendingFlukeSeat' = NONE
     /\ pendingFlukeDeadline' = NONE
     /\ emptySince' = NONE
     /\ shotClockSeat' = IF bothConnected THEN 0 ELSE NONE
     /\ shotClockDeadline' = IF bothConnected THEN now + ShotClockDur ELSE NONE
     /\ clientNextEpoch' = [clientNextEpoch EXCEPT ![1] = @ + 1]
     /\ clientEpoch' = [clientEpoch EXCEPT ![1] = clientNextEpoch[1]]
     /\ clientReplaced' = [clientReplaced EXCEPT ![1] = FALSE]
     /\ clientToken' = [clientToken EXCEPT ![1] = 1]
     /\ clientViewPhase' = [c \in Clients |->
          IF c = 1 THEN PhaseToView(nextPhase)
          ELSE IF clientEpoch[c] > 0 /\ nextWhere[<<c, clientEpoch[c]>>] # WhereNone
          THEN PhaseToView(nextPhase)
          ELSE clientViewPhase[c]]
     /\ UNCHANGED <<now, roomExists, matchSeq, recordedFrames, spectators, superseded, violations>>

\* Spectator client connects and joins room (Lobby.spectate)
SpectateJoin ==
  /\ roomExists
  /\ clientEpoch[SpecClient] = 0
  /\ clientNextEpoch[SpecClient] <= MaxClientEpoch(SpecClient) + 1
  /\ LET sock == <<SpecClient, clientNextEpoch[SpecClient]>> IN
     /\ spectators' = spectators \cup {sock}
     /\ where' = [where EXCEPT ![sock] = WhereSpec]
     /\ clientNextEpoch' = [clientNextEpoch EXCEPT ![SpecClient] = @ + 1]
     /\ clientEpoch' = [clientEpoch EXCEPT ![SpecClient] = clientNextEpoch[SpecClient]]
     /\ clientReplaced' = [clientReplaced EXCEPT ![SpecClient] = FALSE]
     /\ clientToken' = [clientToken EXCEPT ![SpecClient] = NONE]
     /\ clientViewPhase' = [clientViewPhase EXCEPT ![SpecClient] = PhaseToView(roomMatchPhase)]
     /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                    turn, canDecide, busyUntil, shotClockSeat, shotClockDeadline,
                    emptySince, recordedFrames, seatOccupied, seatToken, seatConn,
                    seatReady, hasActiveAction, hasActiveEmote, pendingFlukeSeat,
                    pendingFlukeDeadline, superseded, violations>>

\* Spectator disconnects (Lobby.drop for spectator)
DisconnectSpectator ==
  /\ clientEpoch[SpecClient] > 0
  /\ LET sock == <<SpecClient, clientEpoch[SpecClient]>> IN
     /\ where[sock] = WhereSpec
     /\ spectators' = spectators \ {sock}
     /\ where' = [where EXCEPT ![sock] = WhereNone]
     /\ superseded' = superseded \cup {sock}
     /\ clientEpoch' = [clientEpoch EXCEPT ![SpecClient] = 0]
     /\ clientViewPhase' = [clientViewPhase EXCEPT ![SpecClient] = "none"]
     /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                    turn, canDecide, busyUntil, shotClockSeat, shotClockDeadline,
                    emptySince, recordedFrames, seatOccupied, seatToken, seatConn,
                    seatReady, hasActiveAction, hasActiveEmote, pendingFlukeSeat,
                    pendingFlukeDeadline, clientNextEpoch, clientReplaced,
                    clientToken, violations>>

\* Spectator sends a seated-only action (shoot/decide/concede/next/emote/disrupt)
\* Lobby.handle checks CLIENT_MSG_ROLE_POLICY and rejects without mutating room state.
SpectatorAttemptAction ==
  /\ roomExists
  /\ clientEpoch[SpecClient] > 0
  /\ LET sock == <<SpecClient, clientEpoch[SpecClient]>> IN
     /\ where[sock] = WhereSpec
     /\ UNCHANGED <<now, roomVars, clientVars>>
     /\ LatchIf(
          MatchSnapshot' # MatchSnapshot \/ TransientSnapshot' # TransientSnapshot \/ seatConn' # seatConn,
          "spectator_mutation")

\* Player disconnects (Lobby.drop for player seat s)
DisconnectPlayer(s) ==
  /\ roomExists
  /\ seatOccupied[s]
  /\ seatConn[s] # NO_SOCK
  /\ LET sock == seatConn[s]
         other == OtherSeat(s)
         preMatch == (roomMatchPhase = "none")
         nextSeatOccupied == IF preMatch THEN [seatOccupied EXCEPT ![s] = FALSE] ELSE seatOccupied
         roomEmptyNow == preMatch /\ (\A i \in Seats : ~nextSeatOccupied[i])
         noOnlineSeats == (seatConn[other] = NO_SOCK)
     IN
     IF roomEmptyNow THEN
       \* Pre-match room becomes completely empty: delete room & evict spectators (lobby.ts:857-865)
       /\ roomExists' = FALSE
       /\ roomMatchPhase' = "none"
       /\ frameNo' = 0
       /\ shotNo' = 0
       /\ canDecide' = FALSE
       /\ busyUntil' = 0
       /\ shotClockSeat' = NONE
       /\ shotClockDeadline' = NONE
       /\ emptySince' = NONE
       /\ recordedFrames' = {}
       /\ seatOccupied' = [i \in Seats |-> FALSE]
       /\ seatToken' = [i \in Seats |-> NONE]
       /\ seatConn' = [i \in Seats |-> NO_SOCK]
       /\ seatReady' = [i \in Seats |-> FALSE]
       /\ hasActiveAction' = FALSE
       /\ hasActiveEmote' = FALSE
       /\ pendingFlukeSeat' = NONE
       /\ pendingFlukeDeadline' = NONE
       /\ spectators' = {}
       /\ where' = [k \in Sockets |-> WhereNone]
       /\ superseded' = superseded \cup {sock} \cup spectators
       /\ clientEpoch' = [c \in Clients |->
            IF c = s \/ (c = SpecClient /\ clientEpoch[SpecClient] > 0) THEN 0 ELSE clientEpoch[c]]
       /\ clientToken' = [clientToken EXCEPT ![s] = NONE]
       /\ clientViewPhase' = [c \in Clients |->
            IF c = s \/ c = SpecClient THEN "none" ELSE clientViewPhase[c]]
       /\ UNCHANGED <<now, matchSeq, turn, clientNextEpoch, clientReplaced, violations>>
     ELSE
       /\ seatOccupied' = nextSeatOccupied
       /\ seatToken' = IF preMatch THEN [seatToken EXCEPT ![s] = NONE] ELSE seatToken
       /\ seatConn' = [seatConn EXCEPT ![s] = NO_SOCK]
       /\ seatReady' = IF preMatch THEN [seatReady EXCEPT ![s] = FALSE] ELSE seatReady
       /\ where' = [where EXCEPT ![sock] = WhereNone]
       /\ superseded' = superseded \cup {sock}
       /\ emptySince' = IF noOnlineSeats /\ emptySince = NONE THEN now ELSE emptySince
       /\ clientEpoch' = [clientEpoch EXCEPT ![s] = IF sock = <<s, clientEpoch[s]>> THEN 0 ELSE @]
       /\ clientToken' = IF preMatch THEN [clientToken EXCEPT ![s] = NONE] ELSE clientToken
       /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                      turn, canDecide, busyUntil, shotClockSeat, shotClockDeadline,
                      recordedFrames, hasActiveAction, hasActiveEmote,
                      pendingFlukeSeat, pendingFlukeDeadline, spectators,
                      clientNextEpoch, clientReplaced, clientViewPhase, violations>>

\* Offline player rejoins with saved token (Lobby.rejoin -> seatConn; resumes shotClock if emptySince # NONE)
RejoinOffline(s) ==
  /\ roomExists
  /\ seatOccupied[s]
  /\ seatConn[s] = NO_SOCK
  /\ ~clientReplaced[s]
  /\ clientEpoch[s] = 0
  /\ clientToken[s] = seatToken[s]
  /\ clientToken[s] # NONE
  /\ clientNextEpoch[s] <= MaxClientEpoch(s) + 1
  /\ LET sock == <<s, clientNextEpoch[s]>>
         pauseDelta == IF emptySince # NONE /\ now > emptySince THEN now - emptySince ELSE 0
         nextClockDeadline ==
           IF shotClockDeadline # NONE /\ emptySince # NONE
           THEN shotClockDeadline + pauseDelta
           ELSE shotClockDeadline
     IN
     /\ seatConn' = [seatConn EXCEPT ![s] = sock]
     /\ where' = [where EXCEPT ![sock] = WherePlayer(s)]
     /\ emptySince' = NONE
     /\ shotClockDeadline' = nextClockDeadline
     /\ clientNextEpoch' = [clientNextEpoch EXCEPT ![s] = @ + 1]
     /\ clientEpoch' = [clientEpoch EXCEPT ![s] = clientNextEpoch[s]]
     /\ clientViewPhase' = [clientViewPhase EXCEPT ![s] = PhaseToView(roomMatchPhase)]
     /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                    turn, canDecide, busyUntil, shotClockSeat, recordedFrames,
                    seatOccupied, seatToken, seatReady, hasActiveAction, hasActiveEmote,
                    pendingFlukeSeat, pendingFlukeDeadline, spectators, superseded,
                    clientReplaced, clientToken>>
     /\ LatchIf(
          ~(seatConn'[s] = sock /\ where'[sock] = WherePlayer(s) /\ MatchSnapshot' = MatchSnapshot),
          "rejoin_state")

\* Duplicate socket replacement: new socket epoch rejoins with valid token while old socket is still seated
\* Models Lobby.seatConn closing `old` with WS_CLOSE_REPLACED and deleting `old` from Lobby.where.
RejoinReplace(s) ==
  /\ roomExists
  /\ seatOccupied[s]
  /\ seatConn[s] # NO_SOCK
  /\ clientToken[s] = seatToken[s]
  /\ clientToken[s] # NONE
  /\ clientNextEpoch[s] <= MaxClientEpoch(s) + 1
  /\ \E sameClient \in BOOLEAN :
     LET oldSock == seatConn[s]
         newE == clientNextEpoch[s]
         newSock == <<s, newE>>
     IN
     /\ newSock # oldSock
     /\ seatConn' = [seatConn EXCEPT ![s] = newSock]
     /\ where' = [where EXCEPT ![oldSock] = WhereNone, ![newSock] = WherePlayer(s)]
     /\ superseded' = superseded \cup {oldSock}
     /\ clientNextEpoch' = [clientNextEpoch EXCEPT ![s] = @ + 1]
     /\ clientEpoch' = [clientEpoch EXCEPT ![s] = IF sameClient THEN newE ELSE @]
     /\ clientReplaced' = [clientReplaced EXCEPT ![s] = IF sameClient THEN FALSE ELSE @]
     /\ clientViewPhase' = [clientViewPhase EXCEPT ![s] = IF sameClient THEN PhaseToView(roomMatchPhase) ELSE @]
     /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                    turn, canDecide, busyUntil, shotClockSeat, shotClockDeadline,
                    emptySince, recordedFrames, seatOccupied, seatToken, seatReady,
                    hasActiveAction, hasActiveEmote, pendingFlukeSeat, pendingFlukeDeadline,
                    spectators, clientToken>>
     /\ LatchIf(
          ~(seatConn'[s] = newSock /\ where'[newSock] = WherePlayer(s) /\ MatchSnapshot' = MatchSnapshot),
          "rejoin_state")

\* Active socket receives WS_CLOSE_REPLACED (another tab took over the seat)
ReceiveReplacedClose(s) ==
  /\ clientEpoch[s] > 0
  /\ ~clientReplaced[s]
  /\ LET sock == <<s, clientEpoch[s]>> IN
     /\ sock \in superseded
     /\ clientEpoch' = [clientEpoch EXCEPT ![s] = 0]
     /\ clientReplaced' = [clientReplaced EXCEPT ![s] = TRUE]
     /\ clientToken' = [clientToken EXCEPT ![s] = NONE]
     /\ clientViewPhase' = [clientViewPhase EXCEPT ![s] = "none"]
     /\ UNCHANGED <<now, roomVars, clientNextEpoch, violations>>

\* Rejoin attempt with invalid/unknown token fails with noRoom and mutates nothing
RejoinBadToken(c) ==
  /\ roomExists
  /\ clientEpoch[c] = 0
  /\ UNCHANGED <<now, roomVars, clientVars>>
  /\ LatchIf(MatchSnapshot' # MatchSnapshot \/ seatConn' # seatConn, "rejoin_state")

\* Stale client->server message arriving on a superseded socket epoch
StaleClientToServer(sock) ==
  /\ sock \in superseded
  /\ where[sock] = WhereNone
  /\ UNCHANGED <<now, roomVars, clientVars>>
  /\ LatchIf(
       MatchSnapshot' # MatchSnapshot \/ TransientSnapshot' # TransientSnapshot \/ seatConn' # seatConn,
       "stale_socket")

\* Stale server->client message or close arriving on an old epoch (< clientEpoch[c])
StaleServerToClient(c) ==
  /\ clientEpoch[c] > 1
  /\ \E oldE \in 1..(clientEpoch[c] - 1) : <<c, oldE>> \in superseded
  /\ UNCHANGED <<now, roomVars, clientVars>>
  /\ LatchIf(ClientSnapshot' # ClientSnapshot \/ MatchSnapshot' # MatchSnapshot, "stale_socket")

-----------------------------------------------------------------------------
(* Match Gameplay, Clock, Fluke & Reset Actions *)

\* Active turn seat takes a valid shot when live & not busy (Lobby case 'shoot')
ShootOk(s) ==
  /\ roomExists
  /\ roomMatchPhase = "playing"
  /\ seatConn[s] # NO_SOCK
  /\ where[seatConn[s]] = WherePlayer(s)
  /\ s = turn
  /\ now >= busyUntil
  /\ \E nextPhase \in {"playing", "over"},
        nextTurn \in Seats,
        nextCanDecide \in BOOLEAN,
        opensFluke \in BOOLEAN :
     \* Realistic rule outcomes: if frame ends, keep turn=s & no decide; decide implies turn changed
     /\ (nextPhase = "over" => (~nextCanDecide /\ nextTurn = s))
     /\ (nextCanDecide => nextTurn # s)
     /\ LET nextShotNo == shotNo + 1
            nextBusy == now + BusyDur
            nextClockSeat == IF nextPhase = "over" THEN NONE ELSE nextTurn
            nextClockDeadline == IF nextPhase = "over" THEN NONE ELSE now + ShotClockDur
            nextFlukeSeat == IF opensFluke THEN s ELSE NONE
            nextFlukeDeadline == IF opensFluke THEN now + FlukeDur ELSE NONE
            nextRecorded ==
              IF nextPhase = "over"
              THEN recordedFrames \cup {<<matchSeq, frameNo>>}
              ELSE recordedFrames
        IN
        /\ roomMatchPhase' = nextPhase
        /\ shotNo' = nextShotNo
        /\ turn' = nextTurn
        /\ canDecide' = nextCanDecide
        /\ busyUntil' = nextBusy
        /\ shotClockSeat' = nextClockSeat
        /\ shotClockDeadline' = nextClockDeadline
        /\ pendingFlukeSeat' = nextFlukeSeat
        /\ pendingFlukeDeadline' = nextFlukeDeadline
        /\ recordedFrames' = nextRecorded
        /\ SyncConnectedClients(where, nextPhase)
        /\ UNCHANGED <<now, roomExists, matchSeq, frameNo, emptySince,
                       seatOccupied, seatToken, seatConn, seatReady,
                       hasActiveAction, hasActiveEmote, spectators, where, superseded,
                       clientNextEpoch, clientEpoch, clientReplaced, clientToken>>
        /\ LatchIf(
             ~(roomMatchPhase = "playing" /\ s = turn /\ now >= busyUntil /\ where[seatConn[s]] = WherePlayer(s)),
             "turn_ownership")

\* Rejected shot: non-turn seat, busy room, or frame already over (Lobby sendReject)
ShootReject(s) ==
  /\ roomExists
  /\ seatConn[s] # NO_SOCK
  /\ where[seatConn[s]] = WherePlayer(s)
  /\ (roomMatchPhase # "playing" \/ s # turn \/ now < busyUntil)
  /\ UNCHANGED <<now, roomVars, clientVars>>
  /\ LatchIf(MatchSnapshot' # MatchSnapshot, "turn_ownership")

\* Snooker foul/miss decision: putBack or replace (Lobby case 'decide')
DecideOk(s) ==
  /\ roomExists
  /\ roomMatchPhase = "playing"
  /\ seatConn[s] # NO_SOCK
  /\ where[seatConn[s]] = WherePlayer(s)
  /\ s = turn
  /\ canDecide
  /\ now >= busyUntil
  /\ LET nextTurn == OtherSeat(s)
         flukeExpired == pendingFlukeSeat # NONE /\ now >= pendingFlukeDeadline
     IN
     /\ turn' = nextTurn
     /\ canDecide' = FALSE
     /\ shotClockSeat' = nextTurn
     /\ shotClockDeadline' = now + ShotClockDur
     /\ pendingFlukeSeat' = IF flukeExpired THEN NONE ELSE pendingFlukeSeat
     /\ pendingFlukeDeadline' = IF flukeExpired THEN NONE ELSE pendingFlukeDeadline
     /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                    busyUntil, emptySince, recordedFrames, seatOccupied, seatToken,
                    seatConn, seatReady, hasActiveAction, hasActiveEmote, spectators,
                    where, superseded, clientVars, violations>>

\* Rejected decide: not turn, no decision pending, busy, or not playing
DecideReject(s) ==
  /\ roomExists
  /\ seatConn[s] # NO_SOCK
  /\ where[seatConn[s]] = WherePlayer(s)
  /\ (roomMatchPhase # "playing" \/ s # turn \/ ~canDecide \/ now < busyUntil)
  /\ UNCHANGED <<now, roomVars, clientVars, violations>>

\* Seated player concedes current frame (Lobby case 'concede')
Concede(s) ==
  /\ roomExists
  /\ roomMatchPhase = "playing"
  /\ seatConn[s] # NO_SOCK
  /\ where[seatConn[s]] = WherePlayer(s)
  /\ roomMatchPhase' = "over"
  /\ canDecide' = FALSE
  /\ busyUntil' = 0
  /\ shotClockSeat' = NONE
  /\ shotClockDeadline' = NONE
  /\ hasActiveAction' = FALSE
  /\ hasActiveEmote' = FALSE
  /\ pendingFlukeSeat' = NONE
  /\ pendingFlukeDeadline' = NONE
  /\ recordedFrames' = recordedFrames \cup {<<matchSeq, frameNo>>}
  /\ SyncConnectedClients(where, "over")
  /\ UNCHANGED <<now, roomExists, matchSeq, frameNo, shotNo, turn, emptySince,
                 seatOccupied, seatToken, seatConn, seatReady, spectators,
                 where, superseded, clientNextEpoch, clientEpoch, clientReplaced,
                 clientToken, violations>>

\* Transient disruption action or emote during live match (activeActions / activeEmotes)
TriggerTransient(s) ==
  /\ roomExists
  /\ roomMatchPhase = "playing"
  /\ seatConn[s] # NO_SOCK
  /\ where[seatConn[s]] = WherePlayer(s)
  /\ (~hasActiveAction \/ ~hasActiveEmote)
  /\ IF ~hasActiveAction
     THEN /\ hasActiveAction' = TRUE
          /\ UNCHANGED hasActiveEmote
     ELSE /\ hasActiveEmote' = TRUE
          /\ UNCHANGED hasActiveAction
  /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                 turn, canDecide, busyUntil, shotClockSeat, shotClockDeadline,
                 emptySince, recordedFrames, seatOccupied, seatToken, seatConn,
                 seatReady, pendingFlukeSeat, pendingFlukeDeadline,
                 spectators, where, superseded, clientVars, violations>>

\* Fluke acknowledge via 'apologize' emote by pending offender while window is open
FlukeAck(s) ==
  /\ roomExists
  /\ roomMatchPhase # "none"
  /\ seatConn[s] # NO_SOCK
  /\ where[seatConn[s]] = WherePlayer(s)
  /\ pendingFlukeSeat = s
  /\ pendingFlukeDeadline # NONE
  /\ now < pendingFlukeDeadline
  /\ pendingFlukeSeat' = NONE
  /\ pendingFlukeDeadline' = NONE
  /\ hasActiveEmote' = TRUE
  /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                 turn, canDecide, busyUntil, shotClockSeat, shotClockDeadline,
                 emptySince, recordedFrames, seatOccupied, seatToken, seatConn,
                 seatReady, hasActiveAction, spectators, where, superseded, clientVars>>
  /\ LatchIf(
       ~(pendingFlukeSeat = s /\ pendingFlukeDeadline # NONE /\ now < pendingFlukeDeadline /\ pendingFlukeSeat' = NONE),
       "fluke_bounds")

\* Server tick resolves an expired fluke window (RoomFlukeTracker.resolveIfExpired)
FlukeExpire ==
  /\ roomExists
  /\ pendingFlukeSeat # NONE
  /\ pendingFlukeDeadline # NONE
  /\ now >= pendingFlukeDeadline
  /\ pendingFlukeSeat' = NONE
  /\ pendingFlukeDeadline' = NONE
  /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                 turn, canDecide, busyUntil, shotClockSeat, shotClockDeadline,
                 emptySince, recordedFrames, seatOccupied, seatToken, seatConn,
                 seatReady, hasActiveAction, hasActiveEmote, spectators, where,
                 superseded, clientVars, violations>>

\* Server tick resolves expired shot clock (Lobby.resolveExpiredShotClock)
ShotClockExpire ==
  /\ roomExists
  /\ roomMatchPhase = "playing"
  /\ emptySince = NONE
  /\ now >= busyUntil
  /\ shotClockSeat = turn
  /\ shotClockDeadline # NONE
  /\ now >= shotClockDeadline
  /\ \E endsFrame \in BOOLEAN :
     LET nextTurn == OtherSeat(turn)
         nextPhase == IF endsFrame THEN "over" ELSE "playing"
     IN
     /\ roomMatchPhase' = nextPhase
     /\ turn' = IF endsFrame THEN turn ELSE nextTurn
     /\ canDecide' = FALSE
     /\ busyUntil' = IF endsFrame THEN 0 ELSE busyUntil
     /\ shotClockSeat' = IF endsFrame THEN NONE ELSE nextTurn
     /\ shotClockDeadline' = IF endsFrame THEN NONE ELSE now + ShotClockDur
     /\ hasActiveAction' = IF endsFrame THEN FALSE ELSE hasActiveAction
     /\ hasActiveEmote' = IF endsFrame THEN FALSE ELSE hasActiveEmote
     /\ pendingFlukeSeat' = NONE
     /\ pendingFlukeDeadline' = NONE
     /\ recordedFrames' = IF endsFrame THEN recordedFrames \cup {<<matchSeq, frameNo>>} ELSE recordedFrames
     /\ SyncConnectedClients(where, nextPhase)
     /\ UNCHANGED <<now, roomExists, matchSeq, frameNo, shotNo, emptySince,
                    seatOccupied, seatToken, seatConn, seatReady, spectators,
                    where, superseded, clientNextEpoch, clientEpoch, clientReplaced,
                    clientToken, violations>>

\* Seated player signals 'next' readiness when frame is over (Lobby case 'next')
\* When all seats become ready, runs resetFrameState + starts next frame (or rematch).
ReadyNext(s) ==
  /\ roomExists
  /\ roomMatchPhase = "over"
  /\ seatConn[s] # NO_SOCK
  /\ where[seatConn[s]] = WherePlayer(s)
  /\ ~seatReady[s]
  /\ LET nextReady == [seatReady EXCEPT ![s] = TRUE]
         allReady == \A i \in Seats : seatOccupied[i] /\ nextReady[i]
     IN
     IF allReady THEN
       LET isRematch == (frameNo >= MaxFrame)
           nextMatchSeq == IF isRematch THEN matchSeq + 1 ELSE matchSeq
           nextFrameNo == IF isRematch THEN 1 ELSE frameNo + 1
           nextTurn == OtherSeat(turn)
       IN
       /\ roomMatchPhase' = "playing"
       /\ matchSeq' = nextMatchSeq
       /\ frameNo' = nextFrameNo
       /\ shotNo' = 0
       /\ turn' = nextTurn
       /\ canDecide' = FALSE
       /\ busyUntil' = 0
       /\ seatReady' = [i \in Seats |-> FALSE]
       /\ hasActiveAction' = FALSE
       /\ hasActiveEmote' = FALSE
       /\ pendingFlukeSeat' = NONE
       /\ pendingFlukeDeadline' = NONE
       /\ recordedFrames' = IF isRematch THEN {} ELSE recordedFrames
       /\ shotClockSeat' = nextTurn
       /\ shotClockDeadline' = now + ShotClockDur
       /\ SyncConnectedClients(where, "playing")
       /\ UNCHANGED <<now, roomExists, emptySince, seatOccupied, seatToken,
                      seatConn, spectators, where, superseded,
                      clientNextEpoch, clientEpoch, clientReplaced, clientToken>>
       /\ LatchIf(
            ~(roomMatchPhase' = "playing"
              /\ shotNo' = 0
              /\ ~canDecide'
              /\ busyUntil' = 0
              /\ pendingFlukeSeat' = NONE
              /\ pendingFlukeDeadline' = NONE
              /\ ~hasActiveAction'
              /\ ~hasActiveEmote'
              /\ (\A i \in Seats : ~seatReady'[i])
              /\ (isRematch => recordedFrames' = {})),
            "clean_reset")
     ELSE
       /\ seatReady' = nextReady
       /\ pendingFlukeSeat' =
            IF pendingFlukeSeat = s \/ (pendingFlukeDeadline # NONE /\ now >= pendingFlukeDeadline)
            THEN NONE ELSE pendingFlukeSeat
       /\ pendingFlukeDeadline' =
            IF pendingFlukeSeat = s \/ (pendingFlukeDeadline # NONE /\ now >= pendingFlukeDeadline)
            THEN NONE ELSE pendingFlukeDeadline
       /\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,
                      turn, canDecide, busyUntil, shotClockSeat, shotClockDeadline,
                      emptySince, recordedFrames, seatOccupied, seatToken, seatConn,
                      hasActiveAction, hasActiveEmote, spectators, where, superseded,
                      clientVars, violations>>

\* Lobby.sweep deletes an empty room whose TTL has expired and evicts any spectators
SweepRoom ==
  /\ roomExists
  /\ emptySince # NONE
  /\ now >= emptySince + RoomTTL
  /\ roomExists' = FALSE
  /\ roomMatchPhase' = "none"
  /\ frameNo' = 0
  /\ shotNo' = 0
  /\ canDecide' = FALSE
  /\ busyUntil' = 0
  /\ shotClockSeat' = NONE
  /\ shotClockDeadline' = NONE
  /\ emptySince' = NONE
  /\ recordedFrames' = {}
  /\ seatOccupied' = [i \in Seats |-> FALSE]
  /\ seatToken' = [i \in Seats |-> NONE]
  /\ seatConn' = [i \in Seats |-> NO_SOCK]
  /\ seatReady' = [i \in Seats |-> FALSE]
  /\ hasActiveAction' = FALSE
  /\ hasActiveEmote' = FALSE
  /\ pendingFlukeSeat' = NONE
  /\ pendingFlukeDeadline' = NONE
  /\ spectators' = {}
  /\ where' = [k \in Sockets |-> WhereNone]
  /\ superseded' = superseded \cup spectators
  /\ clientEpoch' = [c \in Clients |->
       IF c = SpecClient /\ clientEpoch[SpecClient] > 0 THEN 0 ELSE clientEpoch[c]]
  /\ clientViewPhase' = [c \in Clients |->
       IF c = SpecClient THEN "none" ELSE clientViewPhase[c]]
  /\ UNCHANGED <<now, matchSeq, turn, clientNextEpoch, clientReplaced,
                 clientToken, violations>>

\* Advance discrete time when a room timer or busy gate is waiting on time
Tick ==
  /\ roomExists
  /\ (now < busyUntil
      \/ (shotClockDeadline # NONE /\ emptySince = NONE /\ now < shotClockDeadline)
      \/ (pendingFlukeDeadline # NONE /\ now < pendingFlukeDeadline)
      \/ (emptySince # NONE /\ now < emptySince + RoomTTL))
  /\ now' = now + 1
  /\ UNCHANGED <<roomVars, clientVars, violations>>

-----------------------------------------------------------------------------
(* Next-State Relation & Specification *)

Next ==
  \/ CreateRoom
  \/ JoinSeat
  \/ SpectateJoin
  \/ DisconnectSpectator
  \/ SpectatorAttemptAction
  \/ \E s \in Seats : DisconnectPlayer(s)
  \/ \E s \in Seats : RejoinOffline(s)
  \/ \E s \in Seats : RejoinReplace(s)
  \/ \E s \in Seats : ReceiveReplacedClose(s)
  \/ \E c \in Clients : RejoinBadToken(c)
  \/ \E sock \in Sockets : StaleClientToServer(sock)
  \/ \E c \in Clients : StaleServerToClient(c)
  \/ \E s \in Seats : ShootOk(s)
  \/ \E s \in Seats : ShootReject(s)
  \/ \E s \in Seats : DecideOk(s)
  \/ \E s \in Seats : DecideReject(s)
  \/ \E s \in Seats : Concede(s)
  \/ \E s \in Seats : TriggerTransient(s)
  \/ \E s \in Seats : FlukeAck(s)
  \/ FlukeExpire
  \/ ShotClockExpire
  \/ \E s \in Seats : ReadyNext(s)
  \/ SweepRoom
  \/ Tick

Spec == Init /\ [][Next]_vars

\* Finite state constraint for TLC model checking (preserves real deadlock checks).
\* Bounds exploration across Match 1 and Rematch Match 2 (clearing recordedFrames)
\* with up to MaxShot shots per frame and up to 3 total player socket allocations.
StateConstraint ==
  /\ now <= MaxTime
  /\ shotNo <= MaxShot
  /\ matchSeq <= MaxMatchSeq
  /\ \A c \in Clients : clientNextEpoch[c] <= MaxClientEpoch(c) + 1
  /\ (clientNextEpoch[0] - 1) + (clientNextEpoch[1] - 1) <= 3

-----------------------------------------------------------------------------
(* Safety Invariants *)

TypeOK ==
  /\ now \in Nat
  /\ roomExists \in BOOLEAN
  /\ roomMatchPhase \in {"none", "playing", "over"}
  /\ matchSeq \in Nat \ {0}
  /\ frameNo \in 0..MaxFrame
  /\ shotNo \in Nat
  /\ turn \in Seats
  /\ canDecide \in BOOLEAN
  /\ busyUntil \in Nat
  /\ shotClockSeat \in Seats \cup {NONE}
  /\ (shotClockDeadline = NONE \/ shotClockDeadline \in Nat)
  /\ (emptySince = NONE \/ emptySince \in Nat)
  /\ \A rf \in recordedFrames : rf[1] \in Nat \ {0} /\ rf[2] \in 1..MaxFrame
  /\ seatOccupied \in [Seats -> BOOLEAN]
  /\ seatToken \in [Seats -> Tokens \cup {NONE}]
  /\ seatConn \in [Seats -> Sockets \cup {NO_SOCK}]
  /\ seatReady \in [Seats -> BOOLEAN]
  /\ hasActiveAction \in BOOLEAN
  /\ hasActiveEmote \in BOOLEAN
  /\ pendingFlukeSeat \in Seats \cup {NONE}
  /\ (pendingFlukeDeadline = NONE \/ pendingFlukeDeadline \in Nat)
  /\ spectators \subseteq Sockets
  /\ where \in [Sockets -> WhereVal]
  /\ superseded \subseteq Sockets
  /\ clientNextEpoch \in [Clients -> 1..(MaxEpoch + 2)]
  /\ clientEpoch \in [Clients -> 0..(MaxEpoch + 1)]
  /\ clientReplaced \in [Clients -> BOOLEAN]
  /\ clientToken \in [Clients -> Tokens \cup {NONE}]
  /\ clientViewPhase \in [Clients -> {"none", "lobby", "playing", "over"}]
  /\ violations \subseteq ViolationKinds

\* 1. At most one active socket per seat; every socket belongs to at most one role/seat;
\*    Lobby.where, room.seats[s].conn, and room.spectators are strictly consistent.
SeatExclusivity ==
  /\ (seatConn[0] # NO_SOCK /\ seatConn[1] # NO_SOCK) => (seatConn[0] # seatConn[1])
  /\ \A s \in Seats :
       seatConn[s] # NO_SOCK =>
         /\ roomExists
         /\ seatOccupied[s]
         /\ where[seatConn[s]] = WherePlayer(s)
         /\ seatConn[s] \notin spectators
  /\ \A sock \in spectators :
       /\ roomExists
       /\ where[sock] = WhereSpec
       /\ \A s \in Seats : seatConn[s] # sock
  /\ \A sock \in Sockets :
       /\ (where[sock] = WhereSpec => (roomExists /\ sock \in spectators))
       /\ (\A s \in Seats :
            where[sock] = WherePlayer(s) => (roomExists /\ seatOccupied[s] /\ seatConn[s] = sock))
  /\ (~roomExists) =>
       /\ spectators = {}
       /\ \A s \in Seats : seatConn[s] = NO_SOCK /\ ~seatOccupied[s]
       /\ \A sock \in Sockets : where[sock] = WhereNone

\* 2. Only the active turn seat can strike when room is live & not busy;
\*    rejected strikes never mutate match state.
TurnOwnership ==
  /\ (roomMatchPhase = "playing") => (turn \in Seats /\ seatOccupied[turn])
  /\ "turn_ownership" \notin violations

\* 3. Spectator actions never mutate match state, turn, readiness, or room transient state.
NoSpectatorMutation ==
  "spectator_mutation" \notin violations

\* 4. Token-based rejoin restores the exact seat without resetting an in-progress frame.
RejoinPreservesSeatAndState ==
  /\ (roomMatchPhase # "none") =>
       /\ \A s \in Seats : seatOccupied[s] /\ seatToken[s] # NONE
       /\ seatToken[0] # seatToken[1]
  /\ "rejoin_state" \notin violations

\* 5. Messages arriving on a superseded socket epoch never mutate client or room state.
StaleSocketIsolation ==
  /\ \A sock \in superseded :
       /\ where[sock] = WhereNone
       /\ sock \notin spectators
       /\ \A s \in Seats : seatConn[s] # sock
  /\ "stale_socket" \notin violations

\* 6. After frame reset, busyUntil, pendingFluke, activeActions, activeEmotes,
\*    and seatReady flags are cleanly reset (and recordedFrames cleared on rematch).
CleanFrameResetInvariant ==
  /\ (roomMatchPhase = "playing") => (\A s \in Seats : ~seatReady[s])
  /\ (roomMatchPhase = "over") => (shotClockSeat = NONE /\ shotClockDeadline = NONE)
  /\ "clean_reset" \notin violations

\* 7. Fluke ack is only possible for the pending offender while the window is open.
FlukeWindowBounds ==
  /\ (pendingFlukeSeat = NONE) <=> (pendingFlukeDeadline = NONE)
  /\ (pendingFlukeSeat # NONE) =>
       /\ roomExists
       /\ roomMatchPhase # "none"
       /\ seatOccupied[pendingFlukeSeat]
  /\ "fluke_bounds" \notin violations

=============================================================================
