---
name: verify-snooker
description: Run local CI gates, headless 3D kinematics audits, Chromium E2E verification (verify.ts, verify-digital-human.ts, verify-audio.ts), window.__snooker diagnostics, and multi-viewport visual checks for this 3D snooker repo.
---

# Verify Snooker

Standard verification workflow for changes in this repository. Always run the local CI gate before finishing; add headless audits or Chromium E2E depending on what changed.

## 1. Mandatory 5-Step Local CI Gate

Matches `.github/workflows/ci.yml` and `.github/workflows/deploy.yml`:

```bash
npm run typecheck && npm run check && npm test && npm run audit && npm run build
```

- `npm run typecheck`: `tsc --noEmit -p tsconfig.json` (`strict`, `noUnusedLocals`).
- `npm run check`: `node tools/check-invariants.ts` (8 static repo-wide rules: bounded server stores, sim determinism, shader composer, NaN-safe clamp, no mesh bone rotate, canonical constants, CSS tokens & 12px floor, test hygiene).
- `npm test`: `node --test "tests/**/*.test.ts"`.
- `npm run audit`: Headless 3D geometry & kinematics audits (no browser needed):
  - `node tools/audit-avatar.ts`: avatar ROM, foot-floor clearance, sightline/armchair smart zones.
  - `node tools/audit-hand.ts`: 11 bridge hand postures (`open`, `closed-loop`, `master-arch`, `elevated`, `rail-*`), joint ROM & clipping.
  - `node tools/audit-referee.ts`: referee GLB load, full-body IK, respot/replace/rerack path planning, table & trophy no-clip.
- `npm run build`: production Vite bundle (`dist/`).

## 2. Chromium E2E & Visual Verification

Run whenever changing UI/HUD, CSS, camera, shaders, avatars, referee, audio, or online client flows. Build first (`npm run build`).

### Full gameplay, HUD, online 2P/3P, spectator & mobile E2E (`tools/verify.ts`)

Start the production server first (in a separate terminal or background daemon):

```bash
node server/index.ts
```

Then run `tools/verify.ts` (writes PNG screenshots to `OUT_DIR`, default `/tmp/snooker-verify`):

```bash
# Full suite (auth gate, menu, practice, walk/aim/overhead, AI, 2P/3P online hash sync, Chinese 8, Chase 3P, spectator, mobile)
npm run verify

# Fast smoke slice (auth gate + 2P online + spectator + hash sync)
VERIFY_ONLY=spectator node tools/verify.ts
```

Environment variables supported by `tools/verify.ts`:
- `VERIFY_URL`: server URL (default `http://127.0.0.1:8787`)
- `OUT_DIR`: screenshot output directory (default `/tmp/snooker-verify`)
- `CHROME_PATH`: Chrome binary path (default `/usr/bin/google-chrome`)
- `CDP_URL`: attach to an existing Chrome DevTools endpoint (e.g. `http://127.0.0.1:9222`) instead of launching SwiftShader headless Chrome
- `VERIFY_ONLY`: set to `spectator` for the fast spectator + online sync slice

### Digital human, lighting & quality-tier inspection (`tools/verify-digital-human.ts`)

Spawns its own server on `VERIFY_DH_PORT` (default `18799`) and renders face/body/aim/referee inspection shots across quality tiers to `OUT_DIR` (default `/tmp/snooker-verify-dh`):

```bash
node tools/verify-digital-human.ts
# Optional: CDP_URL=http://127.0.0.1:9222 OUT_DIR=/tmp/dh-shots node tools/verify-digital-human.ts
```

### WebAudio synthesis & spectral gate (`tools/verify-audio.ts`)

Boots an ephemeral Vite dev server + headless Chrome and asserts zero NaN/Inf/clipping plus FFT spectral targets across strike, ball, cushion, pot, and miscue events:

```bash
node tools/verify-audio.ts
```

## 3. `window.__snooker` Diagnostic Handle (`src/main.ts`)

Exposed in the browser for deterministic Playwright/Puppeteer checks and live DevTools inspection:

- `window.__snooker.frames()`: rendered frame count (poll to wait for WebGL frames).
- `window.__snooker.diag()`: snapshot including `screen`, `mode`, `variant`, `roomCode`, `role`, `seat`, `phase`, `cameraMode`, `inputContext`, `scores`, `turn`, `shotNo`, `worldHash`, `hashMismatches`, `authStatus`, `user`, `spectatorCount`, `visibleAvatars`, `activeEmotes`.
- `window.__snooker.fire(speed?)`: strike along the current aim vector.
- `window.__snooker.chalk()` / `emote(id)` / `triggerSeatEmote(seat, id)`: trigger chalking or emotes.
- `window.__snooker.setStance(stance)`: switch walk/aim stance deterministically.
- `window.__snooker.triggerRefereeDemo('respot' | 'replace' | 'rerack')` / `cancelReferee()`: drive referee animations directly.
- `window.__snooker.app`, `.stage`, `.world`, `.engine`: direct access for render stats (`engine.renderer.info`) and camera inspection.

## 4. Visual Inspection Checklist

When reviewing screenshots in `OUT_DIR`:
1. Confirm `diag().hashMismatches === 0` and zero `console.error` / `pageerror` entries.
2. Check HUD layout coexistence at **desktop (`1280×720`)**, **phone portrait (`390×844`)**, and **phone landscape (`844×390`)** — no overlapping rails, modals, scoreboards, or clipped touch controls.
3. Inspect avatar/referee/bridge-hand screenshots (`verify-avatar-*.png`, `dh-*.png`) for floor contact, cloth/rail clipping, bloom blowouts, and lighting/shadow artifacts.
