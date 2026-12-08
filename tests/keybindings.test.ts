import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  KEYBINDINGS,
  findKeybindingCollisions,
  getHelpKeybindingRows,
  getKeybinding,
  getKeybindingTooltip,
} from '../src/game/keybindings.ts';
import type { KeybindingEntry } from '../src/game/keybindings.ts';
import { CHALLENGE_MODE_TAGS, MODE_CAPABILITIES, isChallengeModeTag } from '../src/game/types.ts';
import type { GameMode } from '../src/game/types.ts';

const APP_TS_PATH = path.resolve(import.meta.dirname, '../src/game/app.ts');
const APP_SUBDIR_PATH = path.resolve(import.meta.dirname, '../src/game/app');
const KEYBOARD_CODE_RE =
  /^(?:Key[A-Z]|Digit[0-9]|Arrow(?:Up|Down|Left|Right)|Shift(?:Left|Right)|Alt(?:Left|Right)|Control(?:Left|Right)|Meta(?:Left|Right)|Bracket(?:Left|Right)|Tab|Space|Enter|Escape|Backspace|Delete|Minus|Equal|Period|Comma|Slash|Backquote|Backslash|Semicolon|Quote|F[1-9][0-2]?)$/;

function readAppSources(): string {
  const parts = [fs.readFileSync(APP_TS_PATH, 'utf8')];
  if (fs.existsSync(APP_SUBDIR_PATH)) {
    for (const entry of fs.readdirSync(APP_SUBDIR_PATH).sort()) {
      if (entry.endsWith('.ts')) {
        parts.push(fs.readFileSync(path.join(APP_SUBDIR_PATH, entry), 'utf8'));
      }
    }
  }
  return parts.join('\n');
}

test('KEYBINDINGS has unique ids and zero duplicate (context, code) collisions', () => {
  const ids = new Set<string>();
  for (const entry of KEYBINDINGS) {
    assert.equal(ids.has(entry.id), false, `duplicate keybinding id: ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.codes.length > 0, `keybinding ${entry.id} must declare at least one key code`);
    assert.ok(entry.contexts.length > 0, `keybinding ${entry.id} must declare at least one input context`);
    assert.ok(entry.kbdLabel.trim().length > 0, `keybinding ${entry.id} must have a non-empty kbdLabel`);
    assert.ok(entry.helpDesc.trim().length > 0, `keybinding ${entry.id} must have a non-empty helpDesc`);
  }

  const collisions = findKeybindingCollisions(KEYBINDINGS);
  assert.deepEqual(
    collisions,
    [],
    `Duplicate (context, code) keybindings detected:\n${collisions
      .map((c) => `  - (${c.context}, ${c.code}): ${c.firstId} vs ${c.secondId}`)
      .join('\n')}`,
  );
});

test('findKeybindingCollisions catches historical KeyJ/KeyK/Digit9 hotkey collisions', () => {
  const brokenTable: KeybindingEntry[] = [
    ...KEYBINDINGS,
    {
      id: 'legacySmokeCollision',
      codes: ['KeyJ', 'Digit9'],
      contexts: ['aimDown', 'watch'],
      kbdLabel: 'J / 9',
      helpDesc: 'colliding smoke binding',
      section: 'social',
    },
    {
      id: 'legacyChalkDustCollision',
      codes: ['KeyK'],
      contexts: ['aimDown'],
      kbdLabel: 'K',
      helpDesc: 'colliding chalk dust binding',
      section: 'social',
    },
  ];
  const collisions = findKeybindingCollisions(brokenTable);
  assert.ok(
    collisions.some((c) => c.context === 'aimDown' && c.code === 'KeyJ' && c.firstId === 'adjustSpin'),
    'must detect KeyJ collision with adjustSpin in aimDown',
  );
  assert.ok(
    collisions.some((c) => c.context === 'aimDown' && c.code === 'KeyK' && c.firstId === 'adjustSpin'),
    'must detect KeyK collision with adjustSpin in aimDown',
  );
  assert.ok(
    collisions.some((c) => c.context === 'watch' && c.code === 'Digit9' && c.firstId === 'emoteApologize'),
    'must detect Digit9 collision with emoteApologize in watch',
  );
});

test('every active KeyboardEvent.code handled in src/game/app(.ts|/*.ts) is registered in KEYBINDINGS', () => {
  const appSrc = readAppSources();
  const appCodes = new Set<string>();
  for (const match of appSrc.matchAll(/(?:code\s*===\s*|\bkeys\.has\(\s*)['"]([A-Za-z0-9]+)['"]/g)) {
    const code = match[1];
    if (KEYBOARD_CODE_RE.test(code)) {
      appCodes.add(code);
    }
  }
  assert.ok(appCodes.size >= 25, `expected >= 25 active key codes in app sources, found ${appCodes.size}`);

  const registeredCodes = new Set<string>();
  for (const entry of KEYBINDINGS) {
    for (const code of entry.codes) registeredCodes.add(code);
  }

  const undocumented = [...appCodes].filter((c) => !registeredCodes.has(c)).sort();
  assert.deepEqual(
    undocumented,
    [],
    `Active key codes in src/game/app(.ts|/*.ts) missing from KEYBINDINGS: ${undocumented.join(', ')}`,
  );

  for (const required of [
    'KeyV',
    'KeyH',
    'KeyB',
    'BracketLeft',
    'BracketRight',
    'Digit1',
    'Digit2',
    'Digit5',
    'Digit9',
  ]) {
    assert.ok(registeredCodes.has(required), `KEYBINDINGS must include ${required}`);
  }
});

test('HUD help rows and tooltips derived from KEYBINDINGS include previously drifted bindings', () => {
  const playerRows = getHelpKeybindingRows('player');
  const spectatorRows = getHelpKeybindingRows('spectator');
  const playerLabels = playerRows.map((r) => r.kbdLabel).join(' | ');
  const spectatorLabels = spectatorRows.map((r) => r.kbdLabel).join(' | ');

  assert.ok(playerLabels.includes('V'), 'player help must document V (overhead alias)');
  assert.ok(playerLabels.includes('H'), 'player help must document H (bridge accessory)');
  assert.ok(playerLabels.includes('B'), 'player help must document B (cue style)');
  assert.ok(
    playerLabels.includes('[') && playerLabels.includes(']'),
    'player help must document [ / ] disruption keys',
  );
  assert.ok(playerLabels.includes('5 - 9'), 'player help must document 5 - 9 emotes including 9 apologize');

  assert.ok(spectatorLabels.includes('V'), 'spectator help must include V overhead alias');
  assert.ok(spectatorLabels.includes('R'), 'spectator help must include R replay');
  assert.ok(spectatorLabels.includes('Esc'), 'spectator help must include Esc pause');

  assert.equal(getKeybinding('disruptSmoke').kbdLabel, '[');
  assert.equal(getKeybinding('disruptChalkDust').kbdLabel, ']');
  assert.ok(getKeybindingTooltip('toggleOverhead').includes('Tab / V'));
});

test('MODE_CAPABILITIES exhaustively defines every GameMode with consistent challenge/solo invariants', () => {
  const allModes: readonly GameMode[] = ['practice', 'ai', 'online', 'exam', 'ghost', 'daily', 'tour'];
  assert.deepEqual(Object.keys(MODE_CAPABILITIES).sort(), [...allModes].sort());

  for (const tag of CHALLENGE_MODE_TAGS) {
    assert.equal(isChallengeModeTag(tag), true);
    const caps = MODE_CAPABILITIES[tag];
    assert.equal(caps.isSolo, true, `${tag} must be solo`);
    assert.equal(caps.isChallenge, true, `${tag} must be marked challenge`);
    assert.equal(caps.allowsDisruption, false, `${tag} must forbid disruption`);
    assert.equal(caps.recordsCareerShotTelemetry, false, `${tag} must not record career shot telemetry`);
    assert.equal(caps.infiniteChalkStock, true, `${tag} must have infinite chalk stock`);
    assert.equal(caps.usesChasePayoutStrip, false, `${tag} must not show chase payout strip`);
    assert.equal(caps.usesRefereeQueue, false, `${tag} must not enqueue referee`);
    assert.equal(caps.allowsPutBack, false, `${tag} must disallow putBack`);
    assert.equal(caps.usesShotClock, false, `${tag} must disable shot clock`);
    assert.equal(caps.usesFlukeEtiquette, false, `${tag} must disable fluke etiquette`);
  }

  assert.equal(isChallengeModeTag('practice'), false);
  assert.equal(isChallengeModeTag('EXAM'), false);
  assert.equal(MODE_CAPABILITIES.practice.isSolo, true);
  assert.equal(MODE_CAPABILITIES.practice.isChallenge, false);
  assert.equal(MODE_CAPABILITIES.practice.allowsDisruption, true);
  assert.equal(MODE_CAPABILITIES.ai.usesShotClock, true);
  assert.equal(MODE_CAPABILITIES.ai.usesFlukeEtiquette, true);
  assert.equal(MODE_CAPABILITIES.online.recordsCareerShotTelemetry, false);
  assert.equal(MODE_CAPABILITIES.tour.allowsPutBack, true);
});
