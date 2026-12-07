# AGENTS.md

Operational guardrails for coding agents working in this repository. Rules below map directly to mechanical checks that run locally and in CI; do not bypass or relax them.

## Verification Gate (Local == CI)

Run this exact command before opening a PR or marking work done (matches `.github/workflows/ci.yml` and `.github/workflows/deploy.yml`):

```bash
npm run typecheck && npm run check && npm test && npm run audit && npm run build
```

- `npm run typecheck`: TypeScript type check (`tsc --noEmit -p tsconfig.json`).
- `npm run check`: Static invariant checker (`node tools/check-invariants.ts`, 8 repo-wide rules; accepts `--root <dir>`).
- `npm test`: Full Node unit/integration test suite (`node --test "tests/**/*.test.ts"`).
- `npm run audit`: Headless 3D geometry & kinematics audits (`tools/audit-avatar.ts`, `tools/audit-hand.ts`, `tools/audit-referee.ts`).
- `npm run build`: Production Vite bundle (`vite build`).
- For visual/HUD/layout changes, also run `npm run verify` (`tools/verify.ts`) when Chrome is available.

## Rule-to-Enforcement Table

| Mistake Class / Invariant | Enforcement Mechanism | Canonical Source of Truth / API |
| --- | --- | --- |
| **Server-authoritative progression & seat loadouts** (no forged HTTP `mode: 'online'`; authorize `cueBag`, `cueStyle`, `cigaretteId` together) | **L1 Architecture + L2 Type + L3 Tests**: `ClientProgressEvent` vs `ServerProgressEvent`, `LobbyHooks.resolveAuthorizedSeatLoadout`, `tests/lobby.test.ts`, `tests/progressionServer.test.ts`, `tests/disruption.test.ts` | `ClientProgressEvent`, `ServerProgressEvent` (`shared/progression.ts`); `LobbyHooks.resolveAuthorizedSeatLoadout` (`server/lobby.ts`) |
| **Room / Match / World lifecycle resets** (never leak `busyUntil`, `presences`, `activeActions`, `activeEmotes`, `disruptionSeats`, `recordedMatches`, or `World` modifiers) | **L1 Architecture + L3 Tests**: `Lobby.resetSeatSlot`, `Lobby.resetFrameState`, `Lobby.buildRoomMsg`, unified `cloneGameState`, `World.save`/`restore`, `tests/lobby.test.ts`, `tests/physics.test.ts`, `tests/modes.test.ts` | `cloneGameState` (`shared/rules.ts`); `Lobby.resetSeatSlot` / `Lobby.resetFrameState` / `Lobby.buildRoomMsg` (`server/lobby.ts`) |
| **Untrusted wire & HTTP boundary validation** (reject `NaN`, `±Infinity`, arrays-as-objects, zero vectors, oversized strings, unnormalized room codes) | **L1 Architecture + L3 Tests**: shared `POSE_BOUNDS`, hardened `isShotCmd`, `parseSeatPresence`, `Lobby` validators, `readJsonBody` abort/timeout guards, `tests/match.test.ts`, `tests/lobby.test.ts`, `tests/avatarProtocol.test.ts` | `POSE_BOUNDS`, `parseSeatPresence` (`shared/avatar.ts`); `isShotCmd` (`shared/match.ts`) |
| **Single-source exhaustive registries** (no hand-synced parallel unions, spectator blocklists, or `variant === 'chinese8' \|\| variant === 'cards'` checks) | **L2 Type**: exhaustive `Record<Union, ...>` tables checked by `npm run typecheck` | `CLIENT_MSG_ROLE_POLICY` (`server/lobby.ts`), `PLAYING_CUE_PHYSICS` (`shared/equipment.ts`), `ShopItemKey` (`shared/progression.ts`), `getVariant(v).family` (`shared/variants.ts`), `MAX_PLAYERS` (`shared/variants.ts`) |
| **Bounded & swept server in-memory stores** (no unbounded `new Map` / `new Set` leaks in `server/`) | **L1 Architecture + L2 Static Check**: `npm run check` rule `server-bounded-stores`, `tests/progressionServer.test.ts` | `SweepableRateLimiter`, `SweepRegistry` (`server/rateLimiter.ts`) |
| **Bit-exact IEEE-754 simulation determinism** (only `+ - * /` and `Math.sqrt`; no transcendentals, `**`, or `Date.now` in simulation modules) | **L2 Static Check + L3 Tests**: `npm run check` rule `sim-determinism`, `tests/match.test.ts`, `tests/physics.test.ts` | `cueClearDir`, `cueClear`, `computeCueTipContact` (`shared/cue.ts`); `+ - * / Math.sqrt` only in `shared/{physics,rules,chalk,equipment,cards,match,cue}.ts` and `buildTableGeometry` (`shared/table.ts`) |
| **Clock-skew-safe server timestamps & WS socket epochs** (always include `serverNow`; guard stale WebSockets on reconnect) | **L1 Architecture + L2 Type + L3 Tests**: required `serverNow` on timestamped `ServerMsg`, `OnlineSession` `ws !== this.ws` epoch guard & unified rebase, `tests/session.test.ts`, `tests/lobby.test.ts` | `OnlineSession` (`src/game/session.ts`), `ServerMsg` (`shared/protocol.ts`) |
| **Backward-compatible profile persistence** (missing new variants or retired loadout IDs must upgrade cleanly; never drop corrupt files silently) | **L1 Architecture + L3 Golden Fixtures**: tolerant `parseRatingBook` / `parseStoredProfile`, `ProfileStoreOptions.onCorruptFile`, `tests/fixtures/profile-v1-legacy.json`, `tests/fixtures/profile-v2-pre-cards.json`, `tests/progression.test.ts` | `parseStoredProfile` (`shared/progression.ts`), `ProfileStore` (`server/store.ts`) |
| **Material shader composition & cache-key budget** (never clobber `.onBeforeCompile` or explode `.customProgramCacheKey` per part/index) | **L1 Architecture + L2 Static Check + L3 Tests**: `npm run check` rule `shader-composer`, `tests/renderGuardrails.test.ts` | `composeMaterialShader`, `GlslKeySpec` (`src/render/shaderComposer.ts`) |
| **WebGL renderer state isolation & resize DPR fan-out** (always clear `scene.background` on overlay pass; restore state in `finally`) | **L1 Architecture + L3 Tests**: `withRendererState`, `renderOverlayPass`, `Engine.onResize`, `tests/engine.test.ts` | `withRendererState`, `renderOverlayPass`, `Engine.onResize` (`src/render/engine.ts`) |
| **Bloom-safe particles, shadow budget, & audio reset** (no `AdditiveBlending` chalk clouds, no off-table shadow casters, capped butts, clean `SoundEngine.reset`) | **L3 Tests**: `tests/renderGuardrails.test.ts`, `tests/mediumQuality.test.ts`, `tests/sound.test.ts` | `TableEffects` (`src/render/effects.ts`), `DisruptionEffects` / `MAX_STUBBED_BUTTS` (`src/render/disruptionEffects.ts`), `SoundEngine.reset` (`src/audio/sound.ts`) |
| **NaN-safe kinematics math & pure pose solvers** (no unguarded local `clamp`; no `.rotateX/Y/Z` on bone nodes in `*Mesh.ts`; ROM/clipping/floor gates) | **L1 Architecture + L2 Static Check + L2 Headless Audits**: `npm run check` rules `nan-safe-clamp` & `no-mesh-bone-rotate`; `npm run audit` (`audit-avatar.ts`, `audit-hand.ts`, `audit-referee.ts`); `tests/renderGuardrails.test.ts` | `clamp`, `clamp01`, `solveTwoBoneIK`, `quatFromYAndHintZ`, `quatFromYAndHintX`, `decaySpringVec3`, `SHADOW_FADE_CUTOFF` (`src/render/kinematicsMath.ts`); pose logic in `src/render/*Kinematics.ts` |
| **Single-source spatial & prop constants** (no local re-declarations of `FLOOR_Y`, `CHALK_CUBE_SIZE`, `ARMCHAIR_Z`, `SIDE_TABLE_XS`, `SIDE_TABLE_Z`) | **L2 Static Check + L3 Tests**: `npm run check` rule `canonical-constants`, `tests/renderGuardrails.test.ts` | `FLOOR_Y`, `CHALK_CUBE_SIZE`, `WALL_SCONCE_SPOTS` (`shared/constants.ts`); `ARMCHAIR_Z`, `SIDE_TABLE_XS`, `SIDE_TABLE_Z` (`src/game/smartZones.ts`); `computeCueTipContact` (`shared/cue.ts`) |
| **CSS token validity, 12px typography floor, & HTML escaping** (no undefined `var(--*)`, no unused `:root` vars, no `< 12px` `font-size`, escape `roomCode`/`savedRoomCode`) | **L2 Static Check + L3 Tests**: `npm run check` rule `css-tokens-and-floor`, `tests/uiTokens.test.ts` | `:root` tokens & `var(--fs-xs)` (`src/ui/styles.css`); `escapeHtml` (`src/ui/hud.ts`); `loadSavedOnlineSeat` (`src/game/session.ts`) |
| **Exhaustive mode capabilities & collision-free keybindings** (no duplicated `exam \|\| ghost \|\| daily` predicates; single keybinding table) | **L1 Architecture + L2 Type + L3 Tests**: `MODE_CAPABILITIES`, `KEYBINDINGS`, `tests/keybindings.test.ts`, `tests/session.test.ts` | `MODE_CAPABILITIES` (`src/game/types.ts`); `KEYBINDINGS` (`src/game/keybindings.ts`) |
| **Deterministic, DI-driven tests** (no raw `Promise(setTimeout)` sleeps, no unseeded `LocalSession('ai')`, no `as unknown as {` private-field poking) | **L1 Test Seams + L2 Static Check**: `npm run check` rule `test-hygiene` | `t.mock.timers.enable(...)`, `makeSeededRng` / `strokeFor` / `sparseSnooker` (`tests/helpers.ts`), `LobbyHooks.createMatch` (`server/lobby.ts`) |
| **Staging preflight & CI parity** (every server/shared entry module must cleanly `import()` on Node 24) | **L2 CI Gate**: `.github/workflows/ci.yml`, `.github/workflows/deploy.yml` | `package.json` scripts (`typecheck`, `check`, `test`, `audit`, `build`) |

## Time-Boxed Legacy Ratchet Exceptions

The files below were frozen due to concurrent uncommitted digital-human WIP during `/correct` hardening. Ratchet caps in `tools/check-invariants.ts` strictly forbid increasing counts or adding new files; remove each exception as soon as the digital-human WIP lands. **Do not extend expiry dates or raise caps without explicit human approval.**

| Check / Gate | Frozen Legacy Files & Current Cap | Expiry Date | Required Follow-Up After WIP Lands |
| --- | --- | --- | --- |
| `shader-composer` (`tools/check-invariants.ts`) | `src/render/avatarMesh.ts` (`onBeforeCompile`: 1, `customProgramCacheKey`: 1); `src/render/bridgeHand.ts` (`1`, `1`); `src/render/refereeMesh.ts` (`0`, `0`) | `2026-12-31` | Migrate `avatarMesh.ts`, `bridgeHand.ts`, and WIP `skinningShaders.ts` onto `composeMaterialShader`, then delete `SHADER_LEGACY_CAPS`. |
| `nan-safe-clamp` (`tools/check-invariants.ts`) | `src/render/avatarKinematics.ts` (`1`); `src/render/refereeKinematics.ts` (`1`); `src/render/avatarMesh.ts` (`1`) | `2026-12-31` | Replace local `clamp`/`clamp01` in those 3 files (plus WIP `facialGaze.ts`, `humanoidAnimator.ts`, `skinningShaders.ts`) with imports from `src/render/kinematicsMath.ts`, then delete `CLAMP_LEGACY_CAPS`. |
| `canonical-constants` (`tools/check-invariants.ts`) | `src/render/roomMesh.ts` (`FLOOR_Y`: 1); `src/render/avatarMesh.ts` (`CHALK_CUBE_DIM`: 1); `tools/build-referee-glb.mjs` (`FLOOR_Y`: 1) | `2026-12-31` | Import `FLOOR_Y` and `CHALK_CUBE_SIZE` from `shared/constants.ts` (and remove obsolete `build-referee-glb.mjs`), then empty `legacyCaps`. |
| `tsconfig.json` (`"noUnusedLocals": false`) | `src/game/app.ts:439` (`rivalPoseFresh`); `src/render/avatarKinematics.ts:815` (`emoteWeight`) | `2026-12-31` | All 11 non-WIP files are already clean. Remove these 2 unused locals once WIP lands and flip `"noUnusedLocals": true` in `tsconfig.json`. |

## Judgment Calls (Not Mechanically Enforceable)

- **Simulation isolation** *(Judgment — not mechanically enforceable)*: Presentation, camera, audio, avatar, and UI features should avoid modifying `shared/physics.ts` and `shared/rules.ts` unless the feature explicitly changes game physics or rules.
- **High-signal comments only** *(Judgment — not mechanically enforceable)*: Write comments only for non-obvious invariants, coordinate conventions, or subtle tradeoffs—never narrate what the next line of code does or add decorative section banners.
- **HUD DOM caching & viewport coexistence** *(Judgment — not mechanically enforceable)*: Avoid uncached 60fps `.innerHTML` writes in `src/ui/hud.ts` (use cached HTML diffing so rapid clicks are never dropped), and verify new HUD overlays across desktop (`1280×720`), phone portrait (`390×844`), and phone landscape (`844×390`) without overlapping existing rails or bars.
- **Scope discipline around concurrent WIP** *(Judgment — not mechanically enforceable)*: Stage changes with explicit file paths (`git add <paths>`) and keep commits atomic so unrelated working-tree changes are never swept into a commit.
