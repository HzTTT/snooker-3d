import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import type { Page } from 'puppeteer-core';

const PORT = Number(process.env.VERIFY_DH_PORT ?? 18799);
const BASE_URL = process.env.VERIFY_URL ?? `http://127.0.0.1:${PORT}`;
const OUT_DIR = process.env.OUT_DIR ?? '/tmp/snooker-verify-dh';
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const CDP_URL = process.env.CDP_URL ?? '';

async function waitForServer(url: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`);
}

async function waitFrames(page: Page, delta = 6): Promise<void> {
  const start = await page.evaluate(() => (window as any).__snooker?.frames() ?? 0);
  await page.waitForFunction(
    (target: number) => ((window as any).__snooker?.frames() ?? 0) >= target,
    { timeout: 60000, polling: 100 },
    start + delta,
  );
}

async function renderInspectionShot(
  page: Page,
  outFile: string,
  camPos: [number, number, number],
  lookAt: [number, number, number],
  fov = 38,
): Promise<{ calls: number; triangles: number; programs: number }> {
  const result = await page.evaluate(
    ([px, py, pz, lx, ly, lz, fovDeg]) => {
      const s = (window as any).__snooker;
      const cam = s.stage.camera;
      const savedPos = cam.position.clone();
      const savedQuat = cam.quaternion.clone();
      const savedFov = cam.fov;
      const savedFades: number[] = [];
      for (let i = 0; i < 4; i++) {
        const seatView = s.stage.avatars.getSeat(i);
        savedFades.push(seatView.getFadeValue());
        seatView.setFadeOverride(0);
      }
      cam.fov = fovDeg;
      cam.position.set(px, py, pz);
      cam.lookAt(lx, ly, lz);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
      s.stage.engine.render(s.stage.scene, cam);
      const dataUrl = s.stage.engine.renderer.domElement.toDataURL('image/png');
      const info = s.stage.engine.renderer.info;
      const stats = {
        calls: info.render.calls,
        triangles: info.render.triangles,
        programs: info.programs?.length ?? 0,
      };
      for (let i = 0; i < savedFades.length; i++) {
        s.stage.avatars.getSeat(i).setFadeOverride(savedFades[i]);
      }
      cam.fov = savedFov;
      cam.position.copy(savedPos);
      cam.quaternion.copy(savedQuat);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
      return { stats, dataUrl };
    },
    [...camPos, ...lookAt, fov] as [number, number, number, number, number, number, number],
  );
  const base64 = result.dataUrl.replace(/^data:image\/png;base64,/, '');
  fs.writeFileSync(outFile, Buffer.from(base64, 'base64'));
  return result.stats;
}

async function run(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const server = spawn(process.execPath, ['server/index.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverErr = '';
  server.stderr.on('data', (d) => {
    serverErr += String(d);
  });

  const browser = CDP_URL
    ? await puppeteer.connect({ browserURL: CDP_URL, defaultViewport: null })
    : await puppeteer.launch({
        executablePath: CHROME,
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          '--enable-webgl',
          '--ignore-gpu-blocklist',
          '--window-size=1280,720',
        ],
      });

  const errors: string[] = [];
  const webglWarnings: string[] = [];

  try {
    await waitForServer(BASE_URL);
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
    page.on('console', (msg) => {
      const txt = msg.text();
      if (msg.type() === 'error') errors.push(`console.error: ${txt}`);
      if (msg.type() === 'warn' && /webgl|shader|glsl|three/i.test(txt)) {
        webglWarnings.push(txt);
      }
    });
    page.on('pageerror', (err) => {
      errors.push(`pageerror: ${err instanceof Error ? err.message : String(err)}`);
    });

    await page.goto(BASE_URL, { waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForFunction(() => Boolean((window as any).__snooker && (window as any).__snooker.frames() >= 4), {
      timeout: 60000,
      polling: 100,
    });

    const gpuInfo = await page.evaluate(() => {
      const s = (window as any).__snooker;
      const gl = s.stage.engine.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        ua: navigator.userAgent,
      };
    });

    const authStatus = await page.evaluate(() => (window as any).__snooker?.diag()?.authStatus);
    if (authStatus !== 'authenticated') {
      await page.waitForSelector('button[data-act="login"]', { visible: true, timeout: 15000 });
      await page.click('button[data-act="login"]');
      await page.waitForFunction(() => (window as any).__snooker?.diag().authStatus === 'authenticated', {
        timeout: 15000,
        polling: 100,
      });
    }

    await page.waitForFunction(
      () => {
        const s = (window as any).__snooker;
        return (
          s?.stage?.avatars?.isAssetLoaded?.() === true &&
          s?.stage?.referee?.isAssetLoaded?.() === true &&
          s?.diag?.()?.vrmaLoaded === true
        );
      },
      { timeout: 30000, polling: 100 },
    );

    // Boot into AI match on low tier so shader compile never trips the 25s shot clock before seat 0 fires
    await page.evaluate(() => {
      (window as any).__snooker.app.updateSettings({ quality: 'low' });
    });
    await waitFrames(page, 4);

    await page.click('button[data-act="start-ai"]');
    await page.waitForFunction(() => (window as any).__snooker?.diag().screen === 'table', {
      timeout: 15000,
      polling: 100,
    });
    await page.waitForSelector('button[data-act="auto-place"]', { visible: true, timeout: 10000 }).catch(() => {});
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('button[data-act="auto-place"]')?.click();
    });
    await page.waitForFunction(() => (window as any).__snooker?.diag().phase === 'aim', {
      timeout: 15000,
      polling: 100,
    });
    await page.evaluate(() => {
      (window as any).__snooker.setStance?.('down');
    });
    await page.waitForFunction(() => ((window as any).__snooker?.diag().downBlend ?? 0) > 0.9, {
      timeout: 15000,
      polling: 50,
    });

    const preFireDiag = await page.evaluate(() => (window as any).__snooker.diag());
    const fired = await page.evaluate(() => (window as any).__snooker.fire(2.4));
    assert.equal(fired, true, `expected live shot fire to succeed (preFire=${JSON.stringify(preFireDiag)})`);
    await waitFrames(page, 18);
    const diag = await page.evaluate(() => (window as any).__snooker.diag());
    assert.equal(diag.hashMismatches, 0, `expected 0 hashMismatches, got ${diag.hashMismatches}`);

    await page.evaluate(() => {
      (window as any).__snooker.app.updateSettings({ quality: 'high' });
    });
    await waitFrames(page, 8);
    await page.screenshot({ path: path.join(OUT_DIR, 'dh-first-person-aim-high.png') });

    const playerHead = await page.evaluate(() => {
      const s = (window as any).__snooker;
      const seat1 = s.stage.avatars.getSeat(1);
      seat1.setVisible(true);
      const head = seat1.getBoneNode('head').position;
      const hips = seat1.getBoneNode('hips').position;
      const q = seat1.getBoneNode('head').quaternion;
      const f = head.clone().set(0, 0, 1).applyQuaternion(q);
      return {
        head: [head.x, head.y, head.z] as [number, number, number],
        hips: [hips.x, hips.y, hips.z] as [number, number, number],
        fwd: [f.x, f.y, f.z] as [number, number, number],
      };
    });
    await renderInspectionShot(
      page,
      path.join(OUT_DIR, 'dh-player-face-high.png'),
      [
        playerHead.head[0] + playerHead.fwd[0] * 0.56 + playerHead.fwd[2] * 0.14,
        playerHead.head[1] + 0.08,
        playerHead.head[2] + playerHead.fwd[2] * 0.56 - playerHead.fwd[0] * 0.14,
      ],
      [playerHead.head[0], playerHead.head[1] + 0.07, playerHead.head[2]],
      34,
    );
    await renderInspectionShot(
      page,
      path.join(OUT_DIR, 'dh-player-body-high.png'),
      [
        playerHead.hips[0] + playerHead.fwd[0] * 1.85 + playerHead.fwd[2] * 0.55,
        playerHead.hips[1] + 0.25,
        playerHead.hips[2] + playerHead.fwd[2] * 1.85 - playerHead.fwd[0] * 0.55,
      ],
      [playerHead.hips[0], playerHead.hips[1] + 0.15, playerHead.hips[2]],
      40,
    );

    const refPos = await page.evaluate(() => {
      const s = (window as any).__snooker;
      const ref = s.stage.referee;
      ref.setVisible(true);
      const head = ref.getBoneWorldPosition('head');
      const hips = ref.getBoneWorldPosition('hips');
      return {
        head: [head.x, head.y, head.z] as [number, number, number],
        hips: [hips.x, hips.y, hips.z] as [number, number, number],
      };
    });
    const refToTableX = -refPos.hips[0];
    const refToTableZ = -refPos.hips[2];
    const refLen = Math.hypot(refToTableX, refToTableZ) || 1;
    const rfx = refToTableX / refLen;
    const rfz = refToTableZ / refLen;

    await renderInspectionShot(
      page,
      path.join(OUT_DIR, 'dh-referee-face-high.png'),
      [refPos.head[0] + rfx * 0.54 + rfz * 0.15, refPos.head[1] + 0.08, refPos.head[2] + rfz * 0.54 - rfx * 0.15],
      [refPos.head[0], refPos.head[1] + 0.07, refPos.head[2]],
      34,
    );
    await renderInspectionShot(
      page,
      path.join(OUT_DIR, 'dh-referee-body-high.png'),
      [refPos.hips[0] + rfx * 1.9 + rfz * 0.52, refPos.hips[1] + 0.24, refPos.hips[2] + rfz * 1.9 - rfx * 0.52],
      [refPos.hips[0], refPos.hips[1] + 0.14, refPos.hips[2]],
      40,
    );

    const aiAimed = await page
      .waitForFunction(
        () => {
          const d = (window as any).__snooker?.diag();
          return (
            d &&
            d.turn === 1 &&
            (d.avatarActivities?.['1'] === 'aiming' ||
              d.avatarActivities?.['1'] === 'feathering' ||
              d.avatarActivities?.['1'] === 'stroking')
          );
        },
        { timeout: 45000, polling: 100 },
      )
      .then(() => true)
      .catch(() => false);

    if (aiAimed) {
      await waitFrames(page, 6);
      const aimSnap = await page.evaluate(() => {
        const s = (window as any).__snooker;
        const seat1 = s.stage.avatars.getSeat(1);
        const hips = seat1.getBoneNode('hips').position;
        const head = seat1.getBoneNode('head').position;
        return {
          hips: [hips.x, hips.y, hips.z] as [number, number, number],
          head: [head.x, head.y, head.z] as [number, number, number],
        };
      });
      const dx = aimSnap.head[0] - aimSnap.hips[0];
      const dz = aimSnap.head[2] - aimSnap.hips[2];
      const dl = Math.hypot(dx, dz) || 1;
      const fx = dx / dl;
      const fz = dz / dl;
      await renderInspectionShot(
        page,
        path.join(OUT_DIR, 'dh-player-aim-lean-high.png'),
        [aimSnap.hips[0] + fx * 0.45 - fz * 1.4, aimSnap.hips[1] + 0.5, aimSnap.hips[2] + fz * 0.45 + fx * 1.4],
        [aimSnap.hips[0] + fx * 0.25, aimSnap.hips[1] + 0.16, aimSnap.hips[2] + fz * 0.25],
        38,
      );
    }

    await page.evaluate(() => {
      (window as any).__snooker.triggerRefereeDemo('respot');
    });
    const refReached = await page
      .waitForFunction(
        () => {
          const p = (window as any).__snooker?.diag().refereePhase;
          return p === 'reachAndPlace' || p === 'reachAndPick';
        },
        { timeout: 30000, polling: 100 },
      )
      .then(() => true)
      .catch(() => false);
    await waitFrames(page, 6);
    const refAct = await page.evaluate(() => {
      const ref = (window as any).__snooker.stage.referee;
      const hips = ref.getBoneWorldPosition('hips');
      const head = ref.getBoneWorldPosition('head');
      return {
        hips: [hips.x, hips.y, hips.z] as [number, number, number],
        head: [head.x, head.y, head.z] as [number, number, number],
      };
    });
    const axLen = Math.hypot(refAct.hips[0], refAct.hips[2]) || 1;
    const rx = refAct.hips[0] / axLen;
    const rz = refAct.hips[2] / axLen;
    await renderInspectionShot(
      page,
      path.join(OUT_DIR, 'dh-referee-respot-high.png'),
      [refAct.hips[0] - rx * 1.55 - rz * 1.1, refAct.head[1] + 0.35, refAct.hips[2] - rz * 1.55 + rx * 1.1],
      [refAct.hips[0] * 0.78, refAct.hips[1] + 0.12, refAct.hips[2] * 0.78],
      42,
    );
    await page.evaluate(() => {
      (window as any).__snooker.cancelReferee();
    });

    const tierMetrics: Record<
      string,
      { calls: number; triangles: number; programs: number; avgFrameMs: number; estFps: number }
    > = {};
    for (const qName of ['low', 'medium', 'high', 'ultra'] as const) {
      await page.evaluate((q) => {
        (window as any).__snooker.app.updateSettings({ quality: q });
      }, qName);
      await waitFrames(page, CDP_URL ? 20 : 8);

      const sample = await page.evaluate(
        async (sampleCount) => {
          const s = (window as any).__snooker;
          const times: number[] = [];
          for (let i = 0; i < sampleCount; i++) {
            const t0 = performance.now();
            await new Promise((r) => requestAnimationFrame(r));
            times.push(performance.now() - t0);
          }
          const info = s.stage.engine.renderer.info;
          const avg = times.reduce((a, b) => a + b, 0) / times.length;
          return {
            calls: info.render.calls,
            triangles: info.render.triangles,
            programs: info.programs?.length ?? 0,
            avgFrameMs: Number(avg.toFixed(2)),
            estFps: Number((1000 / Math.max(avg, 0.1)).toFixed(1)),
          };
        },
        CDP_URL ? 30 : 6,
      );
      tierMetrics[qName] = sample;
      await page.screenshot({ path: path.join(OUT_DIR, `dh-tier-${qName}.png`) });
    }

    const liveFacialCheck = await page.evaluate(() => {
      const s = (window as any).__snooker;
      const seat1 = s.stage.avatars.getSeat(1);
      const faceMesh = seat1.getSkinnedMeshes().find((m: any) => m.name === 'PlayerFaceMesh');
      const eyeBone = seat1.getBoneNode('leftEye');
      const refMesh = s.stage.referee.getSkinnedMeshes().find((m: any) => m.name === 'RefereeFaceMesh');
      return {
        playerHasMorphs: Boolean(faceMesh?.morphTargetInfluences?.length >= 8),
        refHasMorphs: Boolean(refMesh?.morphTargetInfluences?.length >= 8),
        playerMorphSum: faceMesh?.morphTargetInfluences
          ? Number(faceMesh.morphTargetInfluences.reduce((a: number, b: number) => a + Math.abs(b), 0).toFixed(4))
          : 0,
        refMorphSum: refMesh?.morphTargetInfluences
          ? Number(refMesh.morphTargetInfluences.reduce((a: number, b: number) => a + Math.abs(b), 0).toFixed(4))
          : 0,
        eyeQuatW: Number((eyeBone?.quaternion?.w ?? 1).toFixed(4)),
      };
    });
    assert.equal(liveFacialCheck.playerHasMorphs, true, 'expected PlayerFaceMesh facial morph targets live');
    assert.equal(liveFacialCheck.refHasMorphs, true, 'expected RefereeFaceMesh facial morph targets live');
    assert.ok(
      liveFacialCheck.playerMorphSum > 0.01 || liveFacialCheck.refMorphSum > 0.01,
      `expected active facial morph weights: ${JSON.stringify(liveFacialCheck)}`,
    );

    assert.equal(errors.length, 0, `Runtime errors detected:\n${errors.join('\n')}`);
    assert.equal(webglWarnings.length, 0, `WebGL shader warnings detected:\n${webglWarnings.join('\n')}`);

    console.log('=== DIGITAL HUMAN LIVE WEBGL VERIFICATION PASSED ===');
    console.log('GPU:', JSON.stringify(gpuInfo));
    console.log('Quality tier metrics:', JSON.stringify(tierMetrics, null, 2));
    console.log('Live facial/VRMA check:', JSON.stringify(liveFacialCheck));
    console.log('Screenshots written to:', OUT_DIR);
    console.log('hashMismatches:', diag.hashMismatches, 'aiAimCaptured:', aiAimed, 'refereeReachCaptured:', refReached);
    await page.close().catch(() => {});
  } finally {
    if (CDP_URL) {
      await browser.disconnect();
    } else {
      await browser.close();
    }
    server.kill('SIGTERM');
    if (serverErr.trim()) {
      console.error('Server stderr:', serverErr.trim());
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
