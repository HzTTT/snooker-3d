// End-to-end visual and gameplay verification in real headless Chrome.
// Usage: VERIFY_URL=http://127.0.0.1:8787 OUT_DIR=/tmp/snooker-verify node tools/verify.ts

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import type { Page } from 'puppeteer-core';

const BASE_URL = process.env.VERIFY_URL ?? 'http://127.0.0.1:8787';
const OUT_DIR = process.env.OUT_DIR ?? '/tmp/snooker-verify';
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';

interface Diag {
  frames: number;
  screen: string;
  mode: string;
  variant?: string;
  playerCount?: number;
  inHandZone?: string | null;
  suits?: string[] | null;
  roomCode: string;
  seat: number;
  phase: string;
  scores: number[] | null;
  framesWon?: number[] | null;
  turn: number | null;
  shotNo: number | null;
  inHand: boolean | null;
  breakPts: number;
  hashMismatches: number;
  canopyVisible: boolean;
  worldHash: number;
}

declare global {
  interface Window {
    __snooker?: {
      frames(): number;
      diag(): Diag;
      fire(speed?: number): boolean;
    };
  }
}

async function getDiag(page: Page): Promise<Diag> {
  return page.evaluate(() => {
    if (!window.__snooker) throw new Error('window.__snooker missing');
    return window.__snooker.diag();
  });
}

async function waitFrames(page: Page, delta = 4): Promise<void> {
  const start = await page.evaluate(() => window.__snooker?.frames() ?? 0);
  await page.waitForFunction((target: number) => (window.__snooker?.frames() ?? 0) >= target, { timeout: 30000 }, start + delta);
}

async function leaveToMenu(page: Page): Promise<void> {
  await page.bringToFront();
  const d = await getDiag(page);
  if (d.screen === 'menu') return;
  if (d.screen === 'table' && d.phase !== 'frameOver') {
    await page.keyboard.press('Escape');
  }
  await page.waitForSelector('button[data-act="leave-menu"]', { visible: true, timeout: 10000 });
  await page.click('button[data-act="leave-menu"]');
  await page.waitForFunction(() => window.__snooker?.diag().screen === 'menu', { timeout: 10000 });
}

async function openClient(browser: Awaited<ReturnType<typeof puppeteer.launch>>, url: string, errors: string[]): Promise<Page> {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e instanceof Error ? e.message : String(e)}`));
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => Boolean(window.__snooker && window.__snooker.frames() >= 4), { timeout: 30000 });
  return page;
}

async function run(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--window-size=1280,720',
    ],
  });

  const errors: string[] = [];
  try {
    const p1 = await openClient(browser, `${BASE_URL}/?q=high`, errors);
    const dMenu = await getDiag(p1);
    assert.equal(dMenu.screen, 'menu', 'boots into menu screen');
    assert.equal(dMenu.variant, 'snooker', 'default variant is snooker');
    assert.equal(dMenu.playerCount, 2, 'default playerCount is 2');
    await waitFrames(p1, 5);
    await p1.screenshot({ path: join(OUT_DIR, 'verify-menu.png') });
    console.log('1. menu verified:', JSON.stringify(dMenu));

    await p1.click('button[data-tab="practice"]');
    await p1.click('button[data-act="start-practice"]');
    await p1.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
    await waitFrames(p1, 10);
    await p1.screenshot({ path: join(OUT_DIR, 'verify-place.png') });

    await p1.click('button[data-act="auto-place"]');
    await p1.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { timeout: 10000 });
    await waitFrames(p1, 10);
    await p1.screenshot({ path: join(OUT_DIR, 'verify-aim-down.png') });

    await p1.keyboard.press('Tab');
    await p1.waitForFunction(() => window.__snooker?.diag().canopyVisible === false, { timeout: 10000 });
    await waitFrames(p1, 16);
    await p1.screenshot({ path: join(OUT_DIR, 'verify-overhead.png') });
    await p1.keyboard.press('Tab');
    await waitFrames(p1, 6);

    const trackBox = await p1.$eval('[data-role="power-track"]', (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, top: r.top + 8, bottom: r.top + r.height * 0.62 };
    });
    await p1.mouse.move(trackBox.x, trackBox.top);
    await p1.mouse.down();
    await p1.mouse.move(trackBox.x, trackBox.bottom, { steps: 8 });
    await p1.mouse.up();
    await p1.waitForFunction(() => {
      const d = window.__snooker?.diag();
      return d && d.phase !== 'stroke' && (d.shotNo ?? 0) >= 1;
    }, { polling: 100, timeout: 45000 });
    await waitFrames(p1, 6);
    const dAfterPractice = await getDiag(p1);
    assert.equal(dAfterPractice.shotNo, 1);
    assert.equal(dAfterPractice.hashMismatches, 0, 'deterministic physics hash must match');
    await p1.screenshot({ path: join(OUT_DIR, 'verify-after-shot.png') });
    console.log('2. practice power-bar pull shot verified:', JSON.stringify(dAfterPractice));

    await p1.click('button[data-act="undo"]');
    await p1.waitForFunction(() => window.__snooker?.diag().shotNo === 0, { timeout: 10000 });
    console.log('3. practice undo verified');

    await p1.keyboard.press('Escape');
    await p1.click('button[data-q="low"]');
    await p1.click('button[data-act="leave-menu"]');
    await p1.waitForFunction(() => window.__snooker?.diag().screen === 'menu', { timeout: 10000 });
    await p1.click('button[data-tab="ai"]');
    await p1.click('button[data-diff="pro"]');
    await p1.click('button[data-act="start-ai"]');
    await p1.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
    await p1.click('button[data-act="auto-place"]');
    await p1.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { timeout: 10000 });

    await p1.evaluate(() => window.__snooker?.fire(1.15));
    await p1.waitForFunction(() => {
      const d = window.__snooker?.diag();
      return d && (d.shotNo ?? 0) >= 2 && d.phase !== 'stroke';
    }, { timeout: 60000 });
    await waitFrames(p1, 6);
    const dAfterAi = await getDiag(p1);
    assert.ok((dAfterAi.shotNo ?? 0) >= 2, 'AI completed at least one shot');
    assert.equal(dAfterAi.hashMismatches, 0);
    await p1.screenshot({ path: join(OUT_DIR, 'verify-ai.png') });
    console.log('4. VS AI turn verified:', JSON.stringify(dAfterAi));

    await leaveToMenu(p1);
    await p1.click('button[data-tab="online"]');
    await p1.click('button[data-act="create-online"]');
    await p1.waitForFunction(() => window.__snooker?.diag().screen === 'lobby', { timeout: 10000 });
    const roomCode = (await getDiag(p1)).roomCode;
    assert.equal(roomCode.length, 5, '5-char online room code generated');
    await p1.screenshot({ path: join(OUT_DIR, 'verify-lobby.png') });

    const p2 = await openClient(browser, `${BASE_URL}/?q=low&room=${roomCode}`, errors);
    await p2.click('button[data-act="join-online"]');
    await Promise.all([
      p1.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
      p2.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
    ]);

    const d1Start = await getDiag(p1);
    const striker = d1Start.turn === d1Start.seat ? p1 : p2;
    await striker.bringToFront();
    await striker.waitForFunction(() => window.__snooker?.diag().phase === 'place', { polling: 100, timeout: 10000 });
    await striker.click('button[data-act="auto-place"]');
    await striker.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { polling: 100, timeout: 10000 });
    await striker.evaluate(() => window.__snooker?.fire(2.6));

    await striker.waitForFunction(() => {
      const d = window.__snooker?.diag();
      return d && d.shotNo === 1 && d.phase !== 'stroke';
    }, { polling: 100, timeout: 50000 });
    const other = striker === p1 ? p2 : p1;
    await other.bringToFront();
    await other.waitForFunction(() => {
      const d = window.__snooker?.diag();
      return d && d.shotNo === 1 && d.phase !== 'stroke';
    }, { polling: 100, timeout: 50000 });
    await p1.bringToFront();
    await waitFrames(p1, 4);
    await p2.bringToFront();
    await waitFrames(p2, 4);
    const d1End = await getDiag(p1);
    const d2End = await getDiag(p2);
    assert.equal(d1End.worldHash, d2End.worldHash, 'both online clients must converge to bit-identical world hash');
    assert.deepEqual(d1End.scores, d2End.scores, 'both online clients must have identical scores');
    assert.equal(d1End.hashMismatches, 0);
    assert.equal(d2End.hashMismatches, 0);
    await p1.screenshot({ path: join(OUT_DIR, 'verify-online-p1.png') });
    await p2.screenshot({ path: join(OUT_DIR, 'verify-online-p2.png') });
    console.log('5. 2-player online sync verified:', JSON.stringify({ roomCode, hash: d1End.worldHash, scores: d1End.scores }));
    await p2.close();

    await leaveToMenu(p1);
    await p1.click('button[data-preset="chinese8"]');
    await waitFrames(p1, 4);
    await p1.click('button[data-tab="practice"]');
    await p1.click('button[data-act="start-practice"]');
    await p1.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
    const dC8Place = await getDiag(p1);
    assert.equal(dC8Place.variant, 'chinese8', 'chinese8 variant active');
    assert.equal(dC8Place.playerCount, 2, 'chinese8 is 2-player');
    await p1.click('button[data-act="auto-place"]');
    await p1.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { timeout: 10000 });
    await p1.evaluate(() => window.__snooker?.fire(4.8));
    await p1.waitForFunction(() => {
      const d = window.__snooker?.diag();
      return d && d.phase !== 'stroke' && (d.shotNo ?? 0) >= 1;
    }, { polling: 100, timeout: 45000 });
    await waitFrames(p1, 6);
    const dC8After = await getDiag(p1);
    assert.equal(dC8After.hashMismatches, 0, 'chinese8 deterministic physics hash must match');
    await p1.screenshot({ path: join(OUT_DIR, 'verify-chinese8.png') });
    console.log('6. chinese8 practice verified:', JSON.stringify(dC8After));

    await leaveToMenu(p1);
    await p1.click('button[data-preset="chase3p"]');
    await waitFrames(p1, 4);
    await p1.click('button[data-tab="ai"]');
    await p1.click('button[data-act="start-ai"]');
    await p1.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
    const d3pPlace = await getDiag(p1);
    assert.equal(d3pPlace.variant, 'chase9', 'chase3p uses chase9 variant');
    assert.equal(d3pPlace.playerCount, 3, 'chase3p is 3-player');
    await p1.click('button[data-act="auto-place"]');
    await p1.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { timeout: 10000 });
    await p1.evaluate(() => window.__snooker?.fire(4.6));
    await p1.waitForFunction(() => {
      const d = window.__snooker?.diag();
      return d && d.phase !== 'stroke' && (d.shotNo ?? 0) >= 1;
    }, { polling: 100, timeout: 45000 });
    let d3pMid = await getDiag(p1);
    if (d3pMid.phase === 'aim' && d3pMid.turn === 0) {
      await p1.evaluate(() => window.__snooker?.fire(0.35));
      await p1.waitForFunction(
        (prevShot: number) => {
          const d = window.__snooker?.diag();
          return d && d.phase !== 'stroke' && (d.shotNo ?? 0) > prevShot;
        },
        { polling: 100, timeout: 45000 },
        d3pMid.shotNo ?? 1,
      );
      d3pMid = await getDiag(p1);
    }
    const baseShot = d3pMid.shotNo ?? 1;
    await p1.waitForFunction(
      (minShots: number) => {
        const d = window.__snooker?.diag();
        return d && d.phase !== 'stroke' && (d.phase === 'frameOver' || ((d.shotNo ?? 0) >= minShots && d.turn === 0));
      },
      { polling: 120, timeout: 90000 },
      baseShot + 2,
    );
    await waitFrames(p1, 6);
    const d3pAfter = await getDiag(p1);
    assert.equal(d3pAfter.variant, 'chase9');
    assert.equal(d3pAfter.playerCount, 3);
    assert.equal(d3pAfter.scores?.length, 3, '3-player chase tracks 3 scores');
    assert.equal(d3pAfter.hashMismatches, 0, '3-player chase AI hash must match');
    await p1.screenshot({ path: join(OUT_DIR, 'verify-chase3p.png') });
    console.log('7. 3-player chase AI verified:', JSON.stringify(d3pAfter));

    for (const preset of ['chase6', 'chase4'] as const) {
      await leaveToMenu(p1);
      await p1.click(`button[data-preset="${preset}"]`);
      await waitFrames(p1, 5);
      const dShow = await getDiag(p1);
      assert.equal(dShow.screen, 'menu');
      assert.equal(dShow.variant, preset, `${preset} showcase active`);
      await p1.click('button[data-tab="practice"]');
      await p1.click('button[data-act="start-practice"]');
      await p1.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
      const dPrac = await getDiag(p1);
      assert.equal(dPrac.variant, preset, `${preset} practice started`);
      assert.equal(dPrac.hashMismatches, 0);
    }
    console.log('8. chase6 and chase4 menu showcase & practice verified');

    await leaveToMenu(p1);
    await p1.click('button[data-preset="chase3p"]');
    await p1.click('button[data-tab="online"]');
    await p1.click('button[data-act="create-online"]');
    await p1.waitForFunction(() => window.__snooker?.diag().screen === 'lobby', { timeout: 10000 });
    const dLobby3 = await getDiag(p1);
    const roomCode3 = dLobby3.roomCode;
    assert.equal(roomCode3.length, 5, '5-char 3P room code generated');
    assert.equal(dLobby3.variant, 'chase9');
    assert.equal(dLobby3.playerCount, 3);

    const p2c = await openClient(browser, `${BASE_URL}/?q=low&room=${roomCode3}`, errors);
    await p2c.click('button[data-act="join-online"]');
    await p2c.waitForFunction(() => window.__snooker?.diag().screen === 'lobby', { polling: 100, timeout: 15000 });
    assert.equal((await getDiag(p1)).screen, 'lobby', 'room stays in lobby with 2/3 players');

    const p3c = await openClient(browser, `${BASE_URL}/?q=low&room=${roomCode3}`, errors);
    await p3c.click('button[data-act="join-online"]');
    await Promise.all([
      p1.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
      p2c.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
      p3c.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
    ]);

    const clients = [p1, p2c, p3c];
    const diagsStart = await Promise.all(clients.map((c) => getDiag(c)));
    const strikerIdx = diagsStart.findIndex((d) => d.turn === d.seat);
    assert.ok(strikerIdx >= 0, 'one of the 3 clients owns opening break');
    const striker3 = clients[strikerIdx];
    await striker3.bringToFront();
    await striker3.waitForFunction(() => window.__snooker?.diag().phase === 'place', { polling: 100, timeout: 10000 });
    await striker3.click('button[data-act="auto-place"]');
    await striker3.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { polling: 100, timeout: 10000 });
    await striker3.evaluate(() => window.__snooker?.fire(4.5));

    for (const c of clients) {
      await c.bringToFront();
      await c.waitForFunction(() => {
        const d = window.__snooker?.diag();
        return d && d.shotNo === 1 && d.phase !== 'stroke';
      }, { polling: 100, timeout: 50000 });
      await waitFrames(c, 4);
    }

    const [d3a, d3b, d3c] = await Promise.all(clients.map((c) => getDiag(c)));
    assert.equal(d3a.worldHash, d3b.worldHash, '3P clients 1 and 2 converge to bit-identical world hash');
    assert.equal(d3a.worldHash, d3c.worldHash, '3P clients 1 and 3 converge to bit-identical world hash');
    assert.deepEqual(d3a.scores, d3b.scores, '3P clients 1 and 2 have identical scores');
    assert.deepEqual(d3a.scores, d3c.scores, '3P clients 1 and 3 have identical scores');
    assert.equal(d3a.scores?.length, 3);
    assert.equal(d3a.hashMismatches, 0);
    assert.equal(d3b.hashMismatches, 0);
    assert.equal(d3c.hashMismatches, 0);
    await p1.screenshot({ path: join(OUT_DIR, 'verify-online-3p.png') });
    console.log('9. 3-player online sync verified:', JSON.stringify({ roomCode: roomCode3, hash: d3a.worldHash, scores: d3a.scores }));
    await p2c.close();
    await p3c.close();

    assert.equal(errors.length, 0, `unexpected browser errors: ${errors.join('; ')}`);
    console.log('ALL E2E CHECKS PASSED WITH ZERO ERRORS');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
