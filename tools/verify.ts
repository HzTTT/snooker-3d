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
  roomCode: string;
  seat: number;
  phase: string;
  scores: [number, number] | null;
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

    await p1.keyboard.press('Escape');
    await p1.click('button[data-act="leave-menu"]');
    await p1.waitForFunction(() => window.__snooker?.diag().screen === 'menu', { timeout: 10000 });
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
