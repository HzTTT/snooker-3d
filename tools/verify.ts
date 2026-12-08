import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import type { Page } from 'puppeteer-core';
import { MEME_USERNAMES } from '../shared/memeNames.ts';

const BASE_URL = process.env.VERIFY_URL ?? 'http://127.0.0.1:8787';
const OUT_DIR = process.env.OUT_DIR ?? '/tmp/snooker-verify';
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const CDP_URL = process.env.CDP_URL ?? '';
const VERIFY_ONLY = process.env.VERIFY_ONLY ?? '';
const MEME_NAME_SET = new Set(MEME_USERNAMES);

interface Diag {
  frames: number;
  screen: string;
  mode: string;
  variant?: string;
  playerCount?: number;
  inHandZone?: string | null;
  suits?: string[] | null;
  roomCode: string;
  role?: string;
  seat: number | null;
  spectatorCount?: number;
  cameraMode?: string;
  inputContext?: string;
  viewmodelActive?: boolean;
  cueViewmodelActive?: boolean;
  downBlend?: number;
  tipHealth?: number;
  walkPos?: [number, number, number];
  chalkActive?: boolean;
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
  authStatus?: string;
  user?: string | null;
  viewport?: string;
  touchCapable?: boolean;
  visibleAvatars?: number;
  muteOpponentEmotes?: boolean;
  activeEmotes?: Array<{ seat: number; emote: string }>;
}

interface Rect {
  name: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

declare global {
  interface Window {
    __snooker?: {
      frames(): number;
      diag(): Diag;
      fire(speed?: number): boolean;
      emote?(id: string): boolean;
      triggerSeatEmote?(seat: number, id: string): boolean;
      setStance?(stance: string): void;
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
  await page.waitForFunction(
    (target: number) => (window.__snooker?.frames() ?? 0) >= target,
    { timeout: 60000 },
    start + delta,
  );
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

async function openClient(
  ctx: { newPage(): Promise<Page> },
  url: string,
  errors: string[],
  viewport: { width: number; height: number; deviceScaleFactor: number; isMobile?: boolean; hasTouch?: boolean } = {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
  },
  waitAuthenticated = true,
): Promise<Page> {
  const page = await ctx.newPage();
  await page.setViewport(viewport);
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e instanceof Error ? e.message : String(e)}`));
  await page.goto(url, { waitUntil: 'networkidle0', timeout: 90000 });
  await page.waitForFunction(() => Boolean(window.__snooker && window.__snooker.frames() >= 4), { timeout: 60000 });
  if (waitAuthenticated) {
    await page.waitForFunction(() => window.__snooker?.diag().authStatus === 'authenticated', { timeout: 15000 });
  }
  return page;
}

async function selectChase(page: Page, preset: 'chase9' | 'chase6' | 'chase4', players?: 2 | 3 | 4): Promise<void> {
  const optionsHidden = await page.$eval('[data-role="chase-options"]', (el) => el.classList.contains('hidden'));
  if (optionsHidden) {
    await page.click('button[data-family="chase"]');
    await page.waitForSelector('[data-role="chase-options"]:not(.hidden)', { timeout: 5000 });
  }
  await page.click(`button[data-preset="${preset}"]`);
  if (players !== undefined) {
    await page.click(`button[data-players="${players}"]`);
  }
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  const eps = 0.5;
  return a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps;
}

async function run(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });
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
          '--enable-webgl',
          '--ignore-gpu-blocklist',
          '--window-size=1280,720',
        ],
      });

  const errors: string[] = [];
  const mainCtx = CDP_URL ? await browser.createBrowserContext() : browser.defaultBrowserContext();
  try {
    const p1 = await openClient(
      mainCtx,
      `${BASE_URL}/?q=${VERIFY_ONLY === 'spectator' ? 'low' : 'high'}`,
      errors,
      undefined,
      false,
    );
    const dGate = await getDiag(p1);
    assert.equal(dGate.authStatus, 'unauthenticated', 'fresh client starts unauthenticated');
    assert.equal(dGate.user, null, 'fresh client has no active user');
    assert.equal(
      await p1.$eval('[data-role="auth-gate"]', (el) => !el.classList.contains('hidden')),
      true,
      'auth gate must be visible before login',
    );
    assert.equal(
      await p1.$eval('[data-role="menu"]', (el) => el.classList.contains('hidden')),
      true,
      'menu must stay hidden behind auth gate',
    );

    await p1.keyboard.press('Escape');
    assert.equal(
      await p1.$eval('[data-role="auth-gate"]', (el) => !el.classList.contains('hidden')),
      true,
      'Escape must not dismiss mandatory auth gate',
    );

    const initialName = await p1.$eval('input[data-input="login-username"]', (el) => (el as HTMLInputElement).value);
    assert.ok(MEME_NAME_SET.has(initialName), `auth gate prefills valid random username, got: ${initialName}`);

    await p1.click('button[data-act="reroll-username"]');
    const chosenName = await p1.$eval('input[data-input="login-username"]', (el) => (el as HTMLInputElement).value);
    assert.ok(MEME_NAME_SET.has(chosenName), `rerolled username matches random pool, got: ${chosenName}`);
    assert.notEqual(chosenName, initialName, 'reroll must generate a different username');
    await p1.screenshot({ path: join(OUT_DIR, 'verify-auth-gate.png') });

    await p1.click('button[data-act="login"]');
    await p1.waitForFunction(() => window.__snooker?.diag().authStatus === 'authenticated', { timeout: 15000 });
    assert.equal((await getDiag(p1)).user, chosenName, 'authenticated user matches chosen username');
    assert.equal(
      await p1.$eval('[data-role="auth-gate"]', (el) => el.classList.contains('hidden')),
      true,
      'auth gate hides after login',
    );
    assert.equal(
      await p1.$eval('[data-role="menu"]', (el) => !el.classList.contains('hidden')),
      true,
      'menu becomes visible after login',
    );

    const reloadPage = await openClient(mainCtx, `${BASE_URL}/?q=low`, errors);
    assert.equal((await getDiag(reloadPage)).user, chosenName, 'new tab restores authenticated session');
    await reloadPage.reload({ waitUntil: 'networkidle0', timeout: 60000 });
    await reloadPage.waitForFunction(
      () =>
        Boolean(
          window.__snooker && window.__snooker.frames() >= 4 && window.__snooker.diag().authStatus === 'authenticated',
        ),
      { timeout: 30000 },
    );
    assert.equal((await getDiag(reloadPage)).user, chosenName, 'reload restores authenticated session');
    await reloadPage.close();
    await p1.bringToFront();

    await p1.click('button[data-act="open-drawer"][data-drawer="account"]');
    await p1.waitForSelector('[data-role="hub"]:not(.hidden)', { timeout: 5000 });
    assert.equal(await p1.$('#guest-name-input'), null, 'guest name input must not exist');
    await p1.click('button[data-act="logout"]');
    await p1.waitForFunction(() => window.__snooker?.diag().authStatus === 'unauthenticated', { timeout: 10000 });
    assert.equal(
      await p1.$eval('[data-role="auth-gate"]', (el) => !el.classList.contains('hidden')),
      true,
      'auth gate reappears after logout',
    );
    const postLogoutName = await p1.$eval('input[data-input="login-username"]', (el) => (el as HTMLInputElement).value);
    assert.ok(MEME_NAME_SET.has(postLogoutName), `logout prefills fresh random username, got: ${postLogoutName}`);
    assert.notEqual(postLogoutName, chosenName, 'logout prefills a different random username');

    await p1.$eval(
      'input[data-input="login-username"]',
      (el, name) => {
        const input = el as HTMLInputElement;
        input.value = name;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
      chosenName,
    );
    await p1.click('button[data-act="login"]');
    await p1.waitForFunction(() => window.__snooker?.diag().authStatus === 'authenticated', { timeout: 15000 });
    assert.equal((await getDiag(p1)).user, chosenName, 're-entering username logs back into same account');
    console.log(
      '0. mandatory login gate, default random username, reroll, reload restore, logout, and username re-login verified:',
      JSON.stringify({ initialName, chosenName, postLogoutName }),
    );

    if (VERIFY_ONLY !== 'spectator' && VERIFY_ONLY !== 'mobile') {
      const dMenu = await getDiag(p1);
      assert.equal(dMenu.screen, 'menu', 'boots into menu screen');
      assert.equal(dMenu.variant, 'snooker', 'default variant is snooker');
      assert.equal(dMenu.playerCount, 2, 'default playerCount is 2');
      await waitFrames(p1, 5);

      const chaseHiddenOnSnooker = await p1.$eval('[data-role="chase-options"]', (el) =>
        el.classList.contains('hidden'),
      );
      assert.equal(chaseHiddenOnSnooker, true, 'chase sub-options must be hidden on snooker');
      await p1.click('button[data-family="chase"]');
      const chaseVisibleOnChase = await p1.$eval(
        '[data-role="chase-options"]',
        (el) => !el.classList.contains('hidden'),
      );
      assert.equal(chaseVisibleOnChase, true, 'chase sub-options must be shown when chase family selected');
      await p1.click('button[data-preset="snooker"]');
      const chaseHiddenAgain = await p1.$eval('[data-role="chase-options"]', (el) => el.classList.contains('hidden'));
      assert.equal(chaseHiddenAgain, true, 'chase sub-options must hide again on snooker');

      await p1.click('button[data-act="open-drawer"][data-drawer="account"]');
      await p1.waitForSelector('[data-role="hub"]:not(.hidden)', { timeout: 5000 });
      assert.equal(
        await p1.$eval('button[data-hub-tab="account"]', (el) => el.classList.contains('is-active')),
        true,
        'drawer opens on account tab',
      );
      await p1.click('button[data-hub-tab="armory"]');
      assert.ok(await p1.$('[data-equip-cue], .armory-card'), 'armory tab renders cosmetics');
      await p1.click('button[data-hub-tab="settings"]');
      assert.ok(await p1.$('[data-role="hub"] button[data-q="high"]'), 'settings tab renders quality selector');
      await p1.keyboard.press('Escape');
      await p1.waitForSelector('[data-role="hub"].hidden', { timeout: 5000 });

      await p1.screenshot({ path: join(OUT_DIR, 'verify-menu.png') });
      console.log('1. menu, progressive disclosure, and drawer verified:', JSON.stringify(dMenu));

      await p1.click('button[data-tab="practice"]');
      await p1.click('button[data-act="start-practice"]');
      await p1.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
      await waitFrames(p1, 10);
      await p1.screenshot({ path: join(OUT_DIR, 'verify-place.png') });

      await p1.click('button[data-act="auto-place"]');
      await p1.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { timeout: 10000 });
      await waitFrames(p1, 10);

      const dWalkInit = await getDiag(p1);
      assert.equal(dWalkInit.cameraMode, 'walk', 'aim turn must start in standing walk posture');
      assert.equal(dWalkInit.inputContext, 'walk', 'walk posture must activate walk input context');
      assert.equal(dWalkInit.viewmodelActive, true, 'standing walk must render first-person held cue viewmodel');

      const startWalkPos = dWalkInit.walkPos ?? [0, 0, 0];
      await p1.keyboard.down('KeyW');
      await p1.keyboard.down('KeyD');
      await waitFrames(p1, 10);
      await p1.keyboard.up('KeyW');
      await p1.keyboard.up('KeyD');
      await waitFrames(p1, 4);
      const dAfterMove = await getDiag(p1);
      const movedDist = Math.hypot(
        (dAfterMove.walkPos?.[0] ?? 0) - startWalkPos[0],
        (dAfterMove.walkPos?.[2] ?? 0) - startWalkPos[2],
      );
      assert.ok(movedDist > 0.05, `expected WASD walk movement > 0.05m, got ${movedDist}`);

      await p1.keyboard.press('KeyT');
      await p1.waitForFunction(() => window.__snooker?.diag().chalkActive === true, { timeout: 5000 });
      await waitFrames(p1, 6);
      const dWalkChalk = await getDiag(p1);
      assert.equal(dWalkChalk.viewmodelActive, true, 'chalking in walk must use first-person viewmodel');
      await p1.keyboard.press('Escape');
      await p1.waitForFunction(() => window.__snooker?.diag().chalkActive === false, { timeout: 5000 });
      await waitFrames(p1, 6);
      await p1.screenshot({ path: join(OUT_DIR, 'verify-walk-carry.png') });

      await p1.keyboard.press('Space');
      await p1.waitForFunction(
        () => {
          const d = window.__snooker?.diag();
          return d && d.cameraMode === 'down' && (d.downBlend ?? 0) >= 0.99;
        },
        { timeout: 25000 },
      );
      await waitFrames(p1, 4);
      const dAimDown = await getDiag(p1);
      assert.equal(dAimDown.inputContext, 'aimDown', 'entering down posture must switch to aimDown input context');
      assert.equal(dAimDown.cueViewmodelActive, false, 'settled down posture must render world-space cue');

      assert.equal(
        await p1.$('[data-role="hud"] [data-act="cycle-bridge"]'),
        null,
        'no cycle-bridge button in live HUD',
      );
      assert.equal(await p1.$('[data-role="hud"] [data-act="cycle-cue"]'), null, 'no cycle-cue button in live HUD');

      const spinCollapsedByDefault = await p1.evaluate(() => {
        const spin = document.querySelector('[data-role="spin"]');
        const pop = document.querySelector('[data-role="spin-popover"]');
        return Boolean(
          spin && !spin.classList.contains('is-expanded') && pop && getComputedStyle(pop).display === 'none',
        );
      });
      assert.equal(spinCollapsedByDefault, true, 'spin popover must be collapsed by default on desktop');
      await p1.click('button[data-act="toggle-spin"]');
      const spinExpandedAfterClick = await p1.evaluate(() => {
        const spin = document.querySelector('[data-role="spin"]');
        const pop = document.querySelector('[data-role="spin-popover"]');
        return Boolean(
          spin && spin.classList.contains('is-expanded') && pop && getComputedStyle(pop).display !== 'none',
        );
      });
      assert.equal(spinExpandedAfterClick, true, 'spin popover must expand via toggle-spin');
      await p1.click('button[data-act="toggle-spin"]');
      const spinCollapsedAgain = await p1.evaluate(() => {
        const spin = document.querySelector('[data-role="spin"]');
        return Boolean(spin && !spin.classList.contains('is-expanded'));
      });
      assert.equal(spinCollapsedAgain, true, 'spin popover collapses via toggle-spin');

      await p1.click('button[data-act="toggle-help"]');
      await p1.waitForSelector('[data-role="help-popover"]:not(.hidden)', { timeout: 5000 });
      await p1.keyboard.press('Escape');
      await p1.waitForSelector('[data-role="help-popover"].hidden', { timeout: 5000 });
      const pauseStillHidden = await p1.$eval('[data-role="pause"]', (el) => el.classList.contains('hidden'));
      assert.equal(pauseStillHidden, true, 'Escape closing help popover must not open pause modal');

      assert.equal(
        await p1.$eval('[data-role="hud"]', (el) => (el as HTMLElement).dataset.declutter),
        'none',
        'declutter starts at none',
      );
      await p1.keyboard.press('KeyF');
      await p1.waitForFunction(
        () => document.querySelector<HTMLElement>('[data-role="hud"]')?.dataset.declutter === 'focus',
        { timeout: 5000 },
      );
      await p1.keyboard.press('KeyF');
      await p1.waitForFunction(
        () => document.querySelector<HTMLElement>('[data-role="hud"]')?.dataset.declutter === 'none',
        { timeout: 5000 },
      );

      const hudStyleChecks = await p1.evaluate(() => {
        const liveSelectors = [
          '[data-role="scorebug"]',
          '[data-role="toolbar"]',
          '[data-role="topright"]',
          '[data-role="power"]',
          '[data-role="action-dock"]',
          '[data-role="emote-bar"]',
          '.spin-fab',
          '[data-role="event-banner"]',
        ];
        const blurViolations: string[] = [];
        for (const sel of liveSelectors) {
          const el = document.querySelector(sel);
          if (!el) continue;
          const bf = getComputedStyle(el).backdropFilter;
          if (bf && bf !== 'none') blurViolations.push(`${sel}:${bf}`);
        }
        const fontViolations: string[] = [];
        document.querySelectorAll<HTMLElement>('[data-role="hud"] *').forEach((el) => {
          if (el.offsetParent === null) return;
          const text = Array.from(el.childNodes)
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.textContent?.trim() ?? '')
            .join('');
          if (!text) return;
          const fsPx = Number.parseFloat(getComputedStyle(el).fontSize);
          if (Number.isFinite(fsPx) && fsPx < 12) {
            fontViolations.push(`${el.tagName}.${el.className}:${fsPx}px(${text})`);
          }
        });
        return { blurViolations, fontViolations };
      });
      assert.deepEqual(hudStyleChecks.blurViolations, [], 'live gameplay HUD must have zero backdrop-filter');
      assert.deepEqual(hudStyleChecks.fontViolations, [], 'visible HUD typography must be >= 12px');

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
      await p1.waitForFunction(
        () => {
          const d = window.__snooker?.diag();
          return d && d.phase !== 'stroke' && (d.shotNo ?? 0) >= 1;
        },
        { polling: 100, timeout: 75000 },
      );
      await waitFrames(p1, 6);
      const dAfterPractice = await getDiag(p1);
      assert.equal(dAfterPractice.shotNo, 1);
      assert.equal(dAfterPractice.cameraMode, 'walk', 'post-shot practice must return to standing walk');
      assert.equal(dAfterPractice.hashMismatches, 0, 'deterministic physics hash must match');
      assert.equal(dAfterPractice.visibleAvatars, 0, 'practice mode must not render opponent avatars');
      await p1.screenshot({ path: join(OUT_DIR, 'verify-after-shot.png') });
      console.log(
        '2. practice HUD, spin/help popovers, declutter, and power-bar shot verified:',
        JSON.stringify(dAfterPractice),
      );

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
      await waitFrames(p1, 6);

      const dAiAimWalk = await getDiag(p1);
      assert.equal(dAiAimWalk.cameraMode, 'walk', 'VS AI turn must start in standing walk');
      assert.equal(dAiAimWalk.visibleAvatars, 1, 'VS AI must render 1 opponent avatar while standing');

      await p1.keyboard.press('Space');
      await p1.waitForFunction(
        () => {
          const d = window.__snooker?.diag();
          return d && d.cameraMode === 'down' && (d.downBlend ?? 0) >= 0.99;
        },
        { timeout: 25000 },
      );
      await waitFrames(p1, 4);

      const dAiAim = await getDiag(p1);
      assert.equal(dAiAim.visibleAvatars, 1, 'VS AI must render 1 opponent avatar while aiming');

      const desktopEmoteAudit = await p1.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('[data-role="emote-bar"]');
        if (!bar || bar.classList.contains('hidden'))
          return { visible: false, blur: 'missing', fontViolations: [] as string[], rects: [] as Rect[] };
        const bf = getComputedStyle(bar).backdropFilter;
        const fontViolations: string[] = [];
        bar.querySelectorAll<HTMLElement>('*').forEach((el) => {
          if (el.offsetParent === null) return;
          const text = el.textContent?.trim() ?? '';
          if (!text) return;
          const fsPx = Number.parseFloat(getComputedStyle(el).fontSize);
          if (Number.isFinite(fsPx) && fsPx < 12) fontViolations.push(`${el.tagName}:${fsPx}px`);
        });
        const selectors: readonly (readonly [string, string])[] = [
          ['emote-bar', '[data-role="emote-bar"]'],
          ['scorebug', '[data-role="scorebug"]'],
          ['toolbar', '[data-role="toolbar"]'],
          ['topright', '[data-role="topright"]'],
          ['power', '[data-role="power"]'],
          ['action-dock', '[data-role="action-dock"]'],
          ['spin', '[data-role="spin"]'],
        ];
        const rects: Rect[] = [];
        for (const [name, sel] of selectors) {
          const el = document.querySelector<HTMLElement>(sel);
          if (!el || el.classList.contains('hidden')) continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          rects.push({
            name,
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          });
        }
        return { visible: true, blur: bf, fontViolations, rects };
      });
      assert.equal(desktopEmoteAudit.visible, true, 'emote quick-bar must be visible during VS AI match');
      assert.ok(
        !desktopEmoteAudit.blur || desktopEmoteAudit.blur === 'none',
        `emote-bar must have zero backdrop-filter, got ${desktopEmoteAudit.blur}`,
      );
      assert.deepEqual(desktopEmoteAudit.fontViolations, [], 'emote-bar text must be >= 12px');
      const emoteRect = desktopEmoteAudit.rects.find((r) => r.name === 'emote-bar')!;
      for (const otherRect of desktopEmoteAudit.rects) {
        if (otherRect.name === 'emote-bar') continue;
        assert.equal(
          rectsOverlap(emoteRect, otherRect),
          false,
          `desktop emote-bar overlaps ${otherRect.name}: ${JSON.stringify(emoteRect)} vs ${JSON.stringify(otherRect)}`,
        );
      }

      const tauntTriggered = await p1.evaluate(() => window.__snooker?.triggerSeatEmote?.(1, 'taunt') ?? false);
      assert.equal(tauntTriggered, true, 'debugTriggerSeatEmote must trigger opponent taunt');
      await waitFrames(p1, 4);
      const dTaunt = await getDiag(p1);
      assert.ok(
        dTaunt.activeEmotes?.some((e) => e.seat === 1 && e.emote === 'taunt'),
        `expected activeEmotes to contain seat 1 taunt, got ${JSON.stringify(dTaunt.activeEmotes)}`,
      );
      await p1.screenshot({ path: join(OUT_DIR, 'verify-avatar-aim-taunt.png') });

      await p1.click('[data-role="emote-bar"] button[data-act="toggle-mute-emotes"]');
      await waitFrames(p1, 3);
      const dMuted = await getDiag(p1);
      assert.equal(dMuted.muteOpponentEmotes, true, 'mute toggle must enable muteOpponentEmotes');
      assert.equal(dMuted.activeEmotes?.length ?? 0, 0, 'opponent emotes must be suppressed when muted');

      await p1.click('[data-role="emote-bar"] button[data-act="toggle-mute-emotes"]');
      await waitFrames(p1, 3);
      const dUnmuted = await getDiag(p1);
      assert.equal(dUnmuted.muteOpponentEmotes, false, 'mute toggle must disable muteOpponentEmotes');

      await p1.evaluate(() => window.__snooker?.fire(1.15));
      await p1.waitForFunction(() => window.__snooker?.diag().phase === 'wait', { polling: 50, timeout: 45000 });
      await waitFrames(p1, 4);
      const dAiWait = await getDiag(p1);
      assert.equal(
        dAiWait.cameraMode,
        'walk',
        'wait phase must preserve player standing walk without forced broadcast',
      );
      assert.equal(dAiWait.viewmodelActive, true, 'wait phase walk must keep held cue viewmodel active');

      await p1.click('button[data-stance="broadcast"]');
      await p1.waitForFunction(() => window.__snooker?.diag().cameraMode === 'broadcast', { timeout: 5000 });
      await waitFrames(p1, 4);
      const dAiBroadcast = await getDiag(p1);
      assert.equal(
        dAiBroadcast.visibleAvatars,
        1,
        'opponent avatar must remain visible in explicit broadcast wait camera',
      );
      await p1.screenshot({ path: join(OUT_DIR, 'verify-avatar-broadcast-ai.png') });
      await p1.click('button[data-stance="walk"]');
      await p1.waitForFunction(() => window.__snooker?.diag().cameraMode === 'walk', { timeout: 5000 });

      await p1.waitForFunction(
        () => {
          const d = window.__snooker?.diag();
          return d && (d.shotNo ?? 0) >= 2 && d.phase !== 'stroke';
        },
        { timeout: 60000 },
      );
      await waitFrames(p1, 6);
      const dAfterAi = await getDiag(p1);
      assert.ok((dAfterAi.shotNo ?? 0) >= 2, 'AI completed at least one shot');
      assert.equal(dAfterAi.cameraMode, 'walk', 'returning turn from AI must stay in walk without camera hijack');
      assert.equal(dAfterAi.hashMismatches, 0);
      await p1.screenshot({ path: join(OUT_DIR, 'verify-ai.png') });
      console.log(
        '4. VS AI turn, avatar, emotes, mute, walk-wait continuity, and opt-in broadcast camera verified:',
        JSON.stringify(dAfterAi),
      );

      await leaveToMenu(p1);
      await p1.click('button[data-tab="online"]');
      await p1.click('button[data-act="create-online"]');
      await p1.waitForFunction(() => window.__snooker?.diag().screen === 'lobby', { timeout: 10000 });
      const roomCode = (await getDiag(p1)).roomCode;
      assert.equal(roomCode.length, 5, '5-char online room code generated');
      await p1.screenshot({ path: join(OUT_DIR, 'verify-lobby.png') });

      const p2 = await openClient(mainCtx, `${BASE_URL}/?q=low&room=${roomCode}`, errors);
      await p2.click('button[data-act="join-online"]');
      await Promise.all([
        p1.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
        p2.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
      ]);
      await p1.bringToFront();
      await waitFrames(p1, 4);
      await p2.bringToFront();
      await waitFrames(p2, 4);

      const d1Start = await getDiag(p1);
      const d2Start = await getDiag(p2);
      assert.equal(d1Start.visibleAvatars, 1, '2P online p1 must see 1 opponent avatar');
      assert.equal(d2Start.visibleAvatars, 1, '2P online p2 must see 1 opponent avatar');

      const striker = d1Start.turn === d1Start.seat ? p1 : p2;
      const other = striker === p1 ? p2 : p1;
      await striker.bringToFront();
      await striker.waitForFunction(() => window.__snooker?.diag().phase === 'place', { polling: 100, timeout: 10000 });
      await striker.click('button[data-act="auto-place"]');
      await striker.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { polling: 100, timeout: 10000 });
      await waitFrames(striker, 4);

      await other.bringToFront();
      await waitFrames(other, 4);
      const hurrySent = await other.evaluate(() => window.__snooker?.emote?.('hurry') ?? false);
      assert.equal(hurrySent, true, 'non-striker must send hurry emote online');

      await striker.bringToFront();
      await striker.waitForFunction(
        () => Boolean(window.__snooker?.diag().activeEmotes?.some((e) => e.emote === 'hurry')),
        { polling: 50, timeout: 10000 },
      );
      const dStrikerEmote = await getDiag(striker);
      assert.equal(dStrikerEmote.visibleAvatars, 1);
      assert.ok(
        dStrikerEmote.activeEmotes?.some((e) => e.emote === 'hurry'),
        'striker must receive hurry emote',
      );

      await striker.evaluate(() => window.__snooker?.fire(2.6));

      await striker.waitForFunction(
        () => {
          const d = window.__snooker?.diag();
          return d && d.shotNo === 1 && d.phase !== 'stroke';
        },
        { polling: 100, timeout: 50000 },
      );
      await other.bringToFront();
      await other.waitForFunction(
        () => {
          const d = window.__snooker?.diag();
          return d && d.shotNo === 1 && d.phase !== 'stroke';
        },
        { polling: 100, timeout: 50000 },
      );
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
      console.log(
        '5. 2-player online sync verified:',
        JSON.stringify({ roomCode, hash: d1End.worldHash, scores: d1End.scores }),
      );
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
      await p1.waitForFunction(
        () => {
          const d = window.__snooker?.diag();
          return d && d.phase !== 'stroke' && (d.shotNo ?? 0) >= 1;
        },
        { polling: 100, timeout: 75000 },
      );
      await waitFrames(p1, 6);
      const dC8After = await getDiag(p1);
      assert.equal(dC8After.hashMismatches, 0, 'chinese8 deterministic physics hash must match');
      await p1.screenshot({ path: join(OUT_DIR, 'verify-chinese8.png') });
      console.log('6. chinese8 practice verified:', JSON.stringify(dC8After));

      await leaveToMenu(p1);
      await selectChase(p1, 'chase9', 3);
      await waitFrames(p1, 4);
      await p1.click('button[data-tab="ai"]');
      await p1.click('button[data-act="start-ai"]');
      await p1.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
      const d3pPlace = await getDiag(p1);
      assert.equal(d3pPlace.variant, 'chase9', 'chase 3p uses chase9 variant');
      assert.equal(d3pPlace.playerCount, 3, 'chase 3p is 3-player');
      await p1.click('button[data-act="auto-place"]');
      await p1.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { timeout: 10000 });
      await p1.evaluate(() => window.__snooker?.fire(4.6));
      await p1.waitForFunction(
        () => {
          const d = window.__snooker?.diag();
          return d && d.phase !== 'stroke' && (d.shotNo ?? 0) >= 1;
        },
        { polling: 100, timeout: 75000 },
      );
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
          return (
            d && d.phase !== 'stroke' && (d.phase === 'frameOver' || ((d.shotNo ?? 0) >= minShots && d.turn === 0))
          );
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
        await selectChase(p1, preset);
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
      await selectChase(p1, 'chase9', 3);
      await p1.click('button[data-tab="online"]');
      await p1.click('button[data-act="create-online"]');
      await p1.waitForFunction(() => window.__snooker?.diag().screen === 'lobby', { timeout: 10000 });
      const dLobby3 = await getDiag(p1);
      const roomCode3 = dLobby3.roomCode;
      assert.equal(roomCode3.length, 5, '5-char 3P room code generated');
      assert.equal(dLobby3.variant, 'chase9');
      assert.equal(dLobby3.playerCount, 3);

      const p2c = await openClient(mainCtx, `${BASE_URL}/?q=low&room=${roomCode3}`, errors);
      await p2c.click('button[data-act="join-online"]');
      await p2c.waitForFunction(() => window.__snooker?.diag().screen === 'lobby', { polling: 100, timeout: 15000 });
      assert.equal((await getDiag(p1)).screen, 'lobby', 'room stays in lobby with 2/3 players');

      const p3c = await openClient(mainCtx, `${BASE_URL}/?q=low&room=${roomCode3}`, errors);
      await p3c.click('button[data-act="join-online"]');
      await Promise.all([
        p1.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
        p2c.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
        p3c.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
      ]);

      const clients = [p1, p2c, p3c];
      for (const c of clients) {
        await c.bringToFront();
        await waitFrames(c, 4);
      }
      const diagsStart = await Promise.all(clients.map((c) => getDiag(c)));
      for (let i = 0; i < diagsStart.length; i++) {
        assert.equal(diagsStart[i].visibleAvatars, 2, `3P online client ${i} must render 2 distinct opponent avatars`);
      }
      const strikerIdx = diagsStart.findIndex((d) => d.turn === d.seat);
      assert.ok(strikerIdx >= 0, 'one of the 3 clients owns opening break');
      const striker3 = clients[strikerIdx];
      await striker3.bringToFront();
      await striker3.waitForFunction(() => window.__snooker?.diag().phase === 'place', {
        polling: 100,
        timeout: 10000,
      });
      await striker3.click('button[data-act="auto-place"]');
      await striker3.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { polling: 100, timeout: 10000 });
      await waitFrames(striker3, 4);
      const observer3 = clients[(strikerIdx + 1) % clients.length];
      await observer3.bringToFront();
      await waitFrames(observer3, 6);
      await observer3.screenshot({ path: join(OUT_DIR, 'verify-avatar-3p.png') });
      await striker3.bringToFront();
      await striker3.evaluate(() => window.__snooker?.fire(4.5));

      for (const c of clients) {
        await c.bringToFront();
        await c.waitForFunction(
          () => {
            const d = window.__snooker?.diag();
            return d && d.shotNo === 1 && d.phase !== 'stroke';
          },
          { polling: 100, timeout: 50000 },
        );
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
      console.log(
        '9. 3-player online sync verified:',
        JSON.stringify({ roomCode: roomCode3, hash: d3a.worldHash, scores: d3a.scores }),
      );
      await p2c.close();
      await p3c.close();
    }

    if (VERIFY_ONLY !== 'mobile') {
      await leaveToMenu(p1);
      await p1.click('button[data-preset="snooker"]');
      await p1.click('button[data-tab="online"]');
      await p1.click('button[data-act="create-online"]');
      await p1.waitForFunction(() => window.__snooker?.diag().screen === 'lobby', { timeout: 10000 });
      const roomCodeSpec = (await getDiag(p1)).roomCode;
      assert.equal(roomCodeSpec.length, 5, '5-char spectator room code generated');

      const spec = await openClient(mainCtx, `${BASE_URL}/?q=low&watch=${roomCodeSpec}`, errors);
      const watchPrimary = await spec.$eval('button[data-act="spectate-online"]', (el) =>
        el.classList.contains('ui-btn--primary'),
      );
      assert.equal(watchPrimary, true, '?watch= link highlights spectate button as primary');
      await spec.click('button[data-act="spectate-online"]');
      await spec.waitForFunction(() => window.__snooker?.diag().screen === 'lobby', { polling: 100, timeout: 10000 });
      const dSpecLobby = await getDiag(spec);
      assert.equal(dSpecLobby.role, 'spectator');
      assert.equal(dSpecLobby.seat, null);
      assert.equal(dSpecLobby.spectatorCount, 1);
      await p1.waitForFunction(() => window.__snooker?.diag().spectatorCount === 1, { polling: 100, timeout: 10000 });
      assert.ok(await spec.$('.spectator-strip'), 'spectator lobby shows spectator strip');
      assert.equal(await spec.$('button[data-act="copy-invite"]'), null, 'spectator lobby hides player invite button');
      assert.ok(await spec.$('button[data-act="copy-watch"]'), 'spectator lobby shows copy-watch button');
      await spec.screenshot({ path: join(OUT_DIR, 'verify-spectator-lobby.png') });

      const freshCtx = await browser.createBrowserContext();
      try {
        const invitePage = await freshCtx.newPage();
        await invitePage.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
        invitePage.on('console', (m) => {
          if (m.type() === 'error') errors.push(`console.error(freshCtx): ${m.text()}`);
        });
        invitePage.on('pageerror', (e) =>
          errors.push(`pageerror(freshCtx): ${e instanceof Error ? e.message : String(e)}`),
        );
        await invitePage.goto(`${BASE_URL}/?q=low&room=${roomCodeSpec}`, { waitUntil: 'networkidle0', timeout: 60000 });
        await invitePage.waitForFunction(() => Boolean(window.__snooker && window.__snooker.frames() >= 4), {
          timeout: 60000,
        });
        const dInviteGate = await getDiag(invitePage);
        assert.equal(
          dInviteGate.authStatus,
          'unauthenticated',
          'unauthenticated invite link hits mandatory login gate',
        );
        assert.equal(dInviteGate.user, null);
        const invitePillText = await invitePage.$eval('.auth-invite-pill', (el) => el.textContent?.trim() ?? '');
        assert.ok(
          invitePillText.includes(roomCodeSpec),
          `auth invite pill must mention room code ${roomCodeSpec}, got: ${invitePillText}`,
        );
        const invitePrefill = await invitePage.$eval(
          'input[data-input="login-username"]',
          (el) => (el as HTMLInputElement).value,
        );
        assert.ok(MEME_NAME_SET.has(invitePrefill), `invite auth gate prefills random username, got: ${invitePrefill}`);
        await invitePage.click('button[data-act="login"]');
        await invitePage.waitForFunction(() => window.__snooker?.diag().authStatus === 'authenticated', {
          timeout: 15000,
        });
        assert.equal((await getDiag(invitePage)).user, invitePrefill);
        const inviteJoinPrimary = await invitePage.$eval('button[data-act="join-online"]', (el) =>
          el.classList.contains('ui-btn--primary'),
        );
        assert.equal(inviteJoinPrimary, true, 'after invite login, join-online button is highlighted as primary');
      } finally {
        await freshCtx.close();
      }

      const guest = await openClient(mainCtx, `${BASE_URL}/?q=low&room=${roomCodeSpec}`, errors);
      const joinPrimary = await guest.$eval('button[data-act="join-online"]', (el) =>
        el.classList.contains('ui-btn--primary'),
      );
      assert.equal(joinPrimary, true, '?room= link highlights join button as primary');
      await guest.click('button[data-act="join-online"]');
      await Promise.all([
        p1.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
        guest.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
        spec.waitForFunction(() => window.__snooker?.diag().screen === 'table', { polling: 100, timeout: 20000 }),
      ]);

      await spec.bringToFront();
      await waitFrames(spec, 6);
      const dSpecTable = await getDiag(spec);
      assert.equal(dSpecTable.role, 'spectator');
      assert.equal(dSpecTable.seat, null);
      assert.equal(dSpecTable.phase, 'spectate');
      assert.equal(dSpecTable.cameraMode, 'broadcast');
      assert.equal(dSpecTable.spectatorCount, 1);

      const specHudCheck = await spec.evaluate(() => {
        const specPill = document.querySelector<HTMLElement>('[data-role="sb-duel-spec"]');
        const specCount = document.querySelector<HTMLElement>('[data-role="sb-duel-spec-count"]');
        const stanceLabel = document.querySelector<HTMLElement>('[data-role="stance-mid"]');
        const dockStatus = document.querySelector<HTMLElement>('[data-role="dock-status"]');
        const power = document.querySelector<HTMLElement>('[data-role="power"]');
        const spin = document.querySelector<HTMLElement>('[data-role="spin"]');
        const chalk = document.querySelector<HTMLElement>('button[data-act="chalk"]');
        return {
          pillVisible: Boolean(specPill && !specPill.classList.contains('hidden')),
          pillActive: Boolean(specPill?.classList.contains('is-spectating')),
          pillCount: specCount?.textContent?.trim() ?? '',
          stanceLabel: stanceLabel?.textContent?.trim() ?? '',
          dockText: dockStatus?.textContent?.trim() ?? '',
          powerHidden: Boolean(power?.classList.contains('hidden')),
          spinHidden: Boolean(spin?.classList.contains('hidden')),
          chalkHidden: !chalk || chalk.classList.contains('hidden'),
        };
      });
      assert.equal(specHudCheck.pillVisible, true, 'spectator scorebug pill is visible');
      assert.equal(specHudCheck.pillActive, true, 'spectator scorebug pill has is-spectating accent');
      assert.equal(specHudCheck.pillCount, '1');
      assert.equal(specHudCheck.stanceLabel, '导播');
      assert.ok(specHudCheck.dockText.startsWith('观战中'), `unexpected dockStatus: ${specHudCheck.dockText}`);
      assert.equal(specHudCheck.powerHidden, true);
      assert.equal(specHudCheck.spinHidden, true);
      assert.equal(specHudCheck.chalkHidden, true);

      await spec.click('button[data-stance="walk"]');
      await spec.waitForFunction(() => window.__snooker?.diag().cameraMode === 'walk', { timeout: 5000 });
      await spec.click('button[data-stance="overhead"]');
      await spec.waitForFunction(() => window.__snooker?.diag().cameraMode === 'overhead', { timeout: 5000 });
      await spec.click('button[data-stance="broadcast"]');
      await spec.waitForFunction(() => window.__snooker?.diag().cameraMode === 'broadcast', { timeout: 5000 });
      await waitFrames(spec, 6);
      await spec.screenshot({ path: join(OUT_DIR, 'verify-spectator-table.png') });

      const [dHostStart] = await Promise.all([getDiag(p1), getDiag(guest)]);
      const activePlayer = dHostStart.turn === dHostStart.seat ? p1 : guest;
      await activePlayer.bringToFront();
      await activePlayer.waitForFunction(() => window.__snooker?.diag().phase === 'place', {
        polling: 100,
        timeout: 10000,
      });
      await activePlayer.click('button[data-act="auto-place"]');
      await activePlayer.waitForFunction(() => window.__snooker?.diag().phase === 'aim', {
        polling: 100,
        timeout: 10000,
      });
      await activePlayer.evaluate(() => window.__snooker?.fire(2.4));

      for (const c of [activePlayer, spec]) {
        await c.bringToFront();
        await c.waitForFunction(
          () => {
            const d = window.__snooker?.diag();
            return d && d.shotNo === 1 && d.phase !== 'stroke';
          },
          { polling: 100, timeout: 50000 },
        );
        await waitFrames(c, 4);
      }

      const [dPlayerShot, dSpecShot] = await Promise.all([getDiag(activePlayer), getDiag(spec)]);
      assert.equal(dSpecShot.worldHash, dPlayerShot.worldHash, 'spectator converges to identical world hash');
      assert.equal(dSpecShot.hashMismatches, 0);
      const replayVisible = await spec.$eval('button[data-act="replay"]', (el) => !el.classList.contains('hidden'));
      assert.equal(replayVisible, true, 'spectator can replay last shot');

      await spec.click('button[data-act="pause"]');
      await spec.waitForSelector('.pause-room-strip', { visible: true, timeout: 5000 });
      const pauseAudit = await spec.evaluate(() => ({
        stripText: document.querySelector('.pause-room-strip')?.textContent ?? '',
        hasCopyWatch: Boolean(document.querySelector('[data-role="pause"] button[data-act="copy-watch"]')),
        hasConcede: Boolean(document.querySelector('[data-role="pause"] button[data-act="concede"]')),
        resumeText: document.querySelector('[data-role="pause"] button[data-act="pause"]')?.textContent?.trim() ?? '',
        leaveText:
          document.querySelector('[data-role="pause"] button[data-act="leave-menu"]')?.textContent?.trim() ?? '',
      }));
      assert.ok(pauseAudit.stripText.includes(roomCodeSpec), 'pause modal displays room code');
      assert.equal(pauseAudit.hasCopyWatch, true);
      assert.equal(pauseAudit.hasConcede, false, 'spectator pause modal hides concede button');
      assert.equal(pauseAudit.resumeText, '继续观战');
      assert.equal(pauseAudit.leaveText, '退出观战');
      await spec.screenshot({ path: join(OUT_DIR, 'verify-spectator-pause.png') });

      await spec.click('[data-role="pause"] button[data-act="leave-menu"]');
      await spec.waitForFunction(() => window.__snooker?.diag().screen === 'menu', { timeout: 10000 });
      await p1.waitForFunction(() => window.__snooker?.diag().spectatorCount === 0, { polling: 100, timeout: 10000 });
      const hostSpecPillHidden = await p1.$eval('[data-role="sb-duel-spec"]', (el) => el.classList.contains('hidden'));
      assert.equal(hostSpecPillHidden, true, 'host hides spectator pill when spectators reach 0');

      await spec.click('button[data-tab="online"]');
      await spec.$eval(
        'input[data-input="code"]',
        (el, code) => {
          const input = el as HTMLInputElement;
          input.value = code;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        },
        roomCodeSpec,
      );
      await spec.click('button[data-act="join-online"]');
      await spec.waitForFunction(
        () => {
          const toast = document.querySelector<HTMLElement>('[data-role="toast"]');
          return Boolean(toast?.classList.contains('show') && toast.textContent?.includes('观战'));
        },
        { polling: 100, timeout: 10000 },
      );
      assert.equal((await getDiag(spec)).screen, 'menu');
      console.log(
        '10. online room spectator flow verified:',
        JSON.stringify({ roomCode: roomCodeSpec, hash: dSpecShot.worldHash }),
      );
      await spec.close();
      await guest.close();
    }

    const mobile = await openClient(mainCtx, `${BASE_URL}/?q=low`, errors, {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const dMobileMenu = await getDiag(mobile);
    assert.equal(dMobileMenu.viewport, 'phone-portrait', 'mobile viewport classifies as phone-portrait');
    assert.equal(dMobileMenu.touchCapable, true, 'mobile viewport reports touchCapable');

    await mobile.click('button[data-tab="online"]');
    const mobileJoinRow = await mobile.evaluate(() => {
      const items = [
        document.querySelector<HTMLElement>('input[data-input="code"]'),
        document.querySelector<HTMLElement>('button[data-act="join-online"]'),
        document.querySelector<HTMLElement>('button[data-act="spectate-online"]'),
      ];
      return items.map((el) => {
        if (!el) throw new Error('Missing mobile online join control');
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, width: r.width, height: r.height };
      });
    });
    for (const r of mobileJoinRow) {
      assert.ok(
        r.width > 40 && r.height >= 36 && r.left >= 0 && r.right <= 390.5,
        `mobile online join row out of bounds: ${JSON.stringify(r)}`,
      );
    }
    assert.ok(
      mobileJoinRow[0].right <= mobileJoinRow[1].left + 0.5 && mobileJoinRow[1].right <= mobileJoinRow[2].left + 0.5,
      'mobile online join controls must not overlap',
    );

    await mobile.click('button[data-tab="practice"]');
    await mobile.click('button[data-act="start-practice"]');
    await mobile.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
    await mobile.click('button[data-act="auto-place"]');
    await mobile.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { timeout: 10000 });
    await waitFrames(mobile, 8);
    const dMobileWalkInit = await getDiag(mobile);
    assert.equal(dMobileWalkInit.cameraMode, 'walk', 'mobile aim starts in standing walk');

    const walkModeAudit = await mobile.evaluate(() => {
      const walkPad = document.querySelector<HTMLElement>('[data-role="walk-pad"]');
      const power = document.querySelector<HTMLElement>('[data-role="power"]');
      const ring = document.querySelector<HTMLElement>('[data-role="walk-pad-ring"]');
      if (!walkPad || !power || !ring) throw new Error('Missing walk-pad or power element');
      const selectors: readonly (readonly [string, string])[] = [
        ['scorebug', '[data-role="scorebug"]'],
        ['topright', '[data-role="topright"]'],
        ['walk-pad', '[data-role="walk-pad"]'],
        ['disrupt-bar', '[data-role="disrupt-bar"]'],
        ['action-dock', '[data-role="action-dock"]'],
        ['toolbar', '[data-role="toolbar"]'],
      ];
      const rects: Rect[] = [];
      for (const [name, sel] of selectors) {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el || el.classList.contains('hidden')) {
          if (name === 'disrupt-bar') continue;
          throw new Error(`Missing visible mobile walk HUD element: ${sel}`);
        }
        const r = el.getBoundingClientRect();
        rects.push({
          name,
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        });
      }
      const ringRect = ring.getBoundingClientRect();
      return {
        walkPadHidden: walkPad.classList.contains('hidden'),
        powerHidden: power.classList.contains('hidden'),
        walkPadBlur: getComputedStyle(walkPad).backdropFilter,
        rects,
        ringCenter: { x: ringRect.left + ringRect.width * 0.5, y: ringRect.top + ringRect.height * 0.5 },
      };
    });
    assert.equal(walkModeAudit.walkPadHidden, false, 'walk-pad must be visible in mobile walk mode');
    assert.equal(walkModeAudit.powerHidden, true, 'power-rail must stay hidden in mobile walk mode');
    assert.ok(
      !walkModeAudit.walkPadBlur || walkModeAudit.walkPadBlur === 'none',
      `walk-pad must have zero backdrop-filter, got ${walkModeAudit.walkPadBlur}`,
    );
    for (const r of walkModeAudit.rects) {
      assert.ok(r.width > 0 && r.height > 0, `mobile walk ${r.name} must have non-zero size`);
      assert.ok(
        r.left >= -0.5 && r.top >= -0.5 && r.right <= 390.5 && r.bottom <= 844.5,
        `mobile walk ${r.name} out of 390x844 bounds: ${JSON.stringify(r)}`,
      );
    }
    for (let i = 0; i < walkModeAudit.rects.length; i++) {
      for (let j = i + 1; j < walkModeAudit.rects.length; j++) {
        const a = walkModeAudit.rects[i];
        const b = walkModeAudit.rects[j];
        assert.equal(
          rectsOverlap(a, b),
          false,
          `mobile walk HUD overlap between ${a.name} (${JSON.stringify(a)}) and ${b.name} (${JSON.stringify(b)})`,
        );
      }
    }

    const mobileWalkBefore = dMobileWalkInit.walkPos ?? [0, 0, 0];
    await mobile.touchscreen.touchStart(walkModeAudit.ringCenter.x, walkModeAudit.ringCenter.y);
    await mobile.touchscreen.touchMove(walkModeAudit.ringCenter.x, walkModeAudit.ringCenter.y - 42);
    await waitFrames(mobile, 10);
    await mobile.touchscreen.touchEnd();
    await waitFrames(mobile, 4);
    const mobileWalkAfter = (await getDiag(mobile)).walkPos ?? [0, 0, 0];
    const mobileWalkDist = Math.hypot(
      mobileWalkAfter[0] - mobileWalkBefore[0],
      mobileWalkAfter[2] - mobileWalkBefore[2],
    );
    assert.ok(
      mobileWalkDist > 0.05,
      `dragging mobile walk-pad must move 3D walkPos > 0.05m, got ${mobileWalkDist.toFixed(3)}m`,
    );
    await mobile.screenshot({ path: join(OUT_DIR, 'verify-mobile-walk.png') });

    const enterAimSize = await mobile.$eval('button[data-role="enter-aim"]', (el) => {
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height };
    });
    assert.ok(
      enterAimSize.width >= 43.5 && enterAimSize.height >= 43.5,
      `mobile enter-aim button must be >= 44px, got ${JSON.stringify(enterAimSize)}`,
    );
    await mobile.click('button[data-role="enter-aim"]');
    await mobile.waitForFunction(
      () => {
        const d = window.__snooker?.diag();
        return d && d.cameraMode === 'down' && (d.downBlend ?? 0) >= 0.99;
      },
      { timeout: 25000 },
    );
    await waitFrames(mobile, 4);
    assert.equal(
      await mobile.$eval('[data-role="walk-pad"]', (el) => el.classList.contains('hidden')),
      true,
      'walk-pad must hide upon entering aim-down',
    );
    assert.equal(
      await mobile.$eval('[data-role="power"]', (el) => el.classList.contains('hidden')),
      false,
      'power-rail must appear upon entering aim-down',
    );
    await mobile.screenshot({ path: join(OUT_DIR, 'verify-mobile.png') });

    const mobileAudit = await mobile.evaluate(() => {
      const ui = document.getElementById('ui');
      const selectors: readonly (readonly [string, string])[] = [
        ['scorebug', '[data-role="scorebug"]'],
        ['topright', '[data-role="topright"]'],
        ['power', '[data-role="power"]'],
        ['action-dock', '[data-role="action-dock"]'],
        ['toolbar', '[data-role="toolbar"]'],
        ['spin', '[data-role="spin"]'],
      ];
      const rects: Rect[] = selectors.map(([name, sel]) => {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el) throw new Error(`Missing mobile HUD element: ${sel}`);
        const r = el.getBoundingClientRect();
        return {
          name,
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        };
      });

      const smallThumbButtons: string[] = [];
      document
        .querySelectorAll<HTMLButtonElement>('[data-role="toolbar"] button, [data-role="action-dock"] button')
        .forEach((btn) => {
          if (btn.classList.contains('hidden') || btn.offsetParent === null) return;
          const r = btn.getBoundingClientRect();
          if (r.height < 43.5 || r.width < 43.5) {
            smallThumbButtons.push(
              `${btn.dataset.act ?? btn.dataset.stance}:${r.width.toFixed(1)}x${r.height.toFixed(1)}`,
            );
          }
        });

      return {
        layout: ui?.dataset.layout ?? '',
        input: ui?.dataset.input ?? '',
        rects,
        smallThumbButtons,
      };
    });

    assert.equal(mobileAudit.layout, 'phone-portrait');
    assert.equal(mobileAudit.input, 'touch');
    assert.deepEqual(mobileAudit.smallThumbButtons, [], 'mobile thumb buttons must be >= 44px');
    for (const r of mobileAudit.rects) {
      assert.ok(r.width > 0 && r.height > 0, `${r.name} must have non-zero size`);
      assert.ok(
        r.left >= -0.5 && r.top >= -0.5 && r.right <= 390.5 && r.bottom <= 844.5,
        `${r.name} must fit within 390x844 viewport: ${JSON.stringify(r)}`,
      );
    }
    const toolbarRect = mobileAudit.rects.find((r) => r.name === 'toolbar')!;
    const dockRect = mobileAudit.rects.find((r) => r.name === 'action-dock')!;
    assert.ok(toolbarRect.top > 500, `mobile toolbar must sit in bottom thumb zone, got top=${toolbarRect.top}`);
    assert.ok(
      dockRect.height <= 64,
      `mobile portrait action-dock must stay single-row (<=64px), got ${dockRect.height}`,
    );
    for (let i = 0; i < mobileAudit.rects.length; i++) {
      for (let j = i + 1; j < mobileAudit.rects.length; j++) {
        const a = mobileAudit.rects[i];
        const b = mobileAudit.rects[j];
        assert.equal(
          rectsOverlap(a, b),
          false,
          `mobile HUD overlap between ${a.name} (${JSON.stringify(a)}) and ${b.name} (${JSON.stringify(b)})`,
        );
      }
    }
    console.log('11. mobile portrait (390x844) layout & thumb-zone collision checks verified');

    await leaveToMenu(mobile);
    await mobile.click('button[data-tab="ai"]');
    await mobile.click('button[data-act="start-ai"]');
    await mobile.waitForFunction(() => window.__snooker?.diag().phase === 'place', { timeout: 10000 });
    await mobile.click('button[data-act="auto-place"]');
    await mobile.waitForFunction(() => window.__snooker?.diag().phase === 'aim', { timeout: 10000 });
    await waitFrames(mobile, 6);
    await mobile.click('button[data-role="enter-aim"]');
    await mobile.waitForFunction(
      () => {
        const d = window.__snooker?.diag();
        return d && d.cameraMode === 'down' && (d.downBlend ?? 0) >= 0.99;
      },
      { timeout: 25000 },
    );
    await waitFrames(mobile, 4);

    const mobileEmoteAudit = await mobile.evaluate(() => {
      const selectors: readonly (readonly [string, string])[] = [
        ['emote-bar', '[data-role="emote-bar"]'],
        ['scorebug', '[data-role="scorebug"]'],
        ['topright', '[data-role="topright"]'],
        ['power', '[data-role="power"]'],
        ['action-dock', '[data-role="action-dock"]'],
        ['toolbar', '[data-role="toolbar"]'],
        ['spin', '[data-role="spin"]'],
      ];
      const rects: Rect[] = selectors.map(([name, sel]) => {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el || el.classList.contains('hidden')) throw new Error(`Missing mobile AI HUD element: ${sel}`);
        const r = el.getBoundingClientRect();
        return { name, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      });
      const bar = document.querySelector<HTMLElement>('[data-role="emote-bar"]')!;
      return { rects, blur: getComputedStyle(bar).backdropFilter };
    });
    assert.ok(
      !mobileEmoteAudit.blur || mobileEmoteAudit.blur === 'none',
      'mobile emote-bar must have zero backdrop-filter',
    );
    for (const r of mobileEmoteAudit.rects) {
      assert.ok(r.width > 0 && r.height > 0, `mobile AI ${r.name} must have non-zero size`);
      assert.ok(
        r.left >= -0.5 && r.top >= -0.5 && r.right <= 390.5 && r.bottom <= 844.5,
        `mobile AI ${r.name} must fit within 390x844: ${JSON.stringify(r)}`,
      );
    }
    for (let i = 0; i < mobileEmoteAudit.rects.length; i++) {
      for (let j = i + 1; j < mobileEmoteAudit.rects.length; j++) {
        const a = mobileEmoteAudit.rects[i];
        const b = mobileEmoteAudit.rects[j];
        assert.equal(
          rectsOverlap(a, b),
          false,
          `mobile AI HUD overlap between ${a.name} (${JSON.stringify(a)}) and ${b.name} (${JSON.stringify(b)})`,
        );
      }
    }
    console.log('12. mobile portrait (390x844) VS AI emote-bar non-overlap verified');

    await mobile.setViewport({
      width: 844,
      height: 390,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    await mobile.waitForFunction(() => window.__snooker?.diag().viewport === 'phone-landscape', { timeout: 10000 });
    await waitFrames(mobile, 6);

    const landscapeDownAudit = await mobile.evaluate(() => {
      const ui = document.getElementById('ui');
      const selectors: readonly (readonly [string, string])[] = [
        ['scorebug', '[data-role="scorebug"]'],
        ['topright', '[data-role="topright"]'],
        ['disrupt-bar', '[data-role="disrupt-bar"]'],
        ['power', '[data-role="power"]'],
        ['emote-bar', '[data-role="emote-bar"]'],
        ['action-dock', '[data-role="action-dock"]'],
        ['toolbar', '[data-role="toolbar"]'],
        ['spin', '[data-role="spin"]'],
      ];
      const rects: Rect[] = [];
      for (const [name, sel] of selectors) {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el || el.classList.contains('hidden')) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        rects.push({
          name,
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        });
      }
      const walkPadHidden = document.querySelector('[data-role="walk-pad"]')?.classList.contains('hidden') ?? false;
      const smallThumbButtons: string[] = [];
      document
        .querySelectorAll<HTMLButtonElement>('[data-role="toolbar"] button, [data-role="action-dock"] button')
        .forEach((btn) => {
          if (btn.classList.contains('hidden') || btn.offsetParent === null) return;
          const r = btn.getBoundingClientRect();
          if (r.height < 43.5 || r.width < 43.5) {
            smallThumbButtons.push(
              `${btn.dataset.act ?? btn.dataset.stance}:${r.width.toFixed(1)}x${r.height.toFixed(1)}`,
            );
          }
        });
      return { layout: ui?.dataset.layout ?? '', rects, walkPadHidden, smallThumbButtons };
    });
    assert.equal(landscapeDownAudit.layout, 'phone-landscape');
    assert.equal(landscapeDownAudit.walkPadHidden, true, 'walk-pad must stay hidden in landscape aim-down');
    assert.deepEqual(landscapeDownAudit.smallThumbButtons, [], 'landscape thumb buttons must be >= 44px');
    for (const r of landscapeDownAudit.rects) {
      assert.ok(
        r.left >= -0.5 && r.top >= -0.5 && r.right <= 844.5 && r.bottom <= 390.5,
        `mobile landscape aim-down ${r.name} out of 844x390 bounds: ${JSON.stringify(r)}`,
      );
    }
    for (let i = 0; i < landscapeDownAudit.rects.length; i++) {
      for (let j = i + 1; j < landscapeDownAudit.rects.length; j++) {
        const a = landscapeDownAudit.rects[i];
        const b = landscapeDownAudit.rects[j];
        assert.equal(
          rectsOverlap(a, b),
          false,
          `mobile landscape aim-down overlap between ${a.name} (${JSON.stringify(a)}) and ${b.name} (${JSON.stringify(b)})`,
        );
      }
    }

    await mobile.screenshot({ path: join(OUT_DIR, 'verify-mobile-landscape-down.png') });
    await mobile.click('button[data-stance="walk"]');
    await mobile.waitForFunction(() => window.__snooker?.diag().cameraMode === 'walk', { timeout: 10000 });
    await waitFrames(mobile, 6);
    await mobile.screenshot({ path: join(OUT_DIR, 'verify-mobile-landscape.png') });

    const landscapeWalkAudit = await mobile.evaluate(() => {
      const selectors: readonly (readonly [string, string])[] = [
        ['scorebug', '[data-role="scorebug"]'],
        ['topright', '[data-role="topright"]'],
        ['disrupt-bar', '[data-role="disrupt-bar"]'],
        ['walk-pad', '[data-role="walk-pad"]'],
        ['emote-bar', '[data-role="emote-bar"]'],
        ['action-dock', '[data-role="action-dock"]'],
        ['toolbar', '[data-role="toolbar"]'],
      ];
      const rects: Rect[] = [];
      for (const [name, sel] of selectors) {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el || el.classList.contains('hidden')) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        rects.push({
          name,
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        });
      }
      return {
        walkPadVisible: !(document.querySelector('[data-role="walk-pad"]')?.classList.contains('hidden') ?? true),
        powerHidden: document.querySelector('[data-role="power"]')?.classList.contains('hidden') ?? false,
        rects,
      };
    });
    assert.equal(landscapeWalkAudit.walkPadVisible, true, 'walk-pad must be visible in landscape walk mode');
    assert.equal(landscapeWalkAudit.powerHidden, true, 'power-rail must be hidden in landscape walk mode');
    for (const r of landscapeWalkAudit.rects) {
      assert.ok(
        r.left >= -0.5 && r.top >= -0.5 && r.right <= 844.5 && r.bottom <= 390.5,
        `mobile landscape walk ${r.name} out of 844x390 bounds: ${JSON.stringify(r)}`,
      );
    }
    for (let i = 0; i < landscapeWalkAudit.rects.length; i++) {
      for (let j = i + 1; j < landscapeWalkAudit.rects.length; j++) {
        const a = landscapeWalkAudit.rects[i];
        const b = landscapeWalkAudit.rects[j];
        assert.equal(
          rectsOverlap(a, b),
          false,
          `mobile landscape walk overlap between ${a.name} (${JSON.stringify(a)}) and ${b.name} (${JSON.stringify(b)})`,
        );
      }
    }
    console.log('13. mobile landscape (844x390) walk-pad, power-rail, emote-bar, and disrupt-bar non-overlap verified');
    await mobile.close();

    assert.equal(errors.length, 0, `unexpected browser errors: ${errors.join('; ')}`);
    console.log('ALL E2E CHECKS PASSED WITH ZERO ERRORS');
  } finally {
    if (CDP_URL) {
      await mainCtx.close().catch(() => {});
      await browser.disconnect();
    } else {
      await browser.close();
    }
  }
}

run().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
