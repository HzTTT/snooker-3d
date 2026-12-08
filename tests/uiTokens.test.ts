import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { loadSavedOnlineSeat } from '../src/game/session.ts';

const UI_DIR = path.resolve(import.meta.dirname, '../src/ui');
const MIN_FONT_SIZE_PX = 12;
const ROOT_TOKEN_ALLOWLIST: ReadonlySet<string> = new Set();

interface SourceFile {
  readonly file: string;
  readonly content: string;
}

export interface CssTokenAuditResult {
  readonly undefinedVars: ReadonlyArray<{ name: string; file: string; line: number }>;
  readonly subFloorFontSizes: ReadonlyArray<{
    selector: string;
    file: string;
    line: number;
    value: string;
    px: number;
  }>;
  readonly unusedRootVars: ReadonlyArray<{ name: string; file: string; line: number }>;
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function enclosingSelectorAt(strippedCss: string, offset: number): string {
  const openBrace = strippedCss.lastIndexOf('{', offset);
  if (openBrace < 0) return '(top-level)';
  let start = openBrace - 1;
  while (start >= 0) {
    const ch = strippedCss[start];
    if (ch === '}' || ch === '{' || ch === ';') {
      start++;
      break;
    }
    start--;
  }
  if (start < 0) start = 0;
  const raw = strippedCss.slice(start, openBrace).replace(/\s+/g, ' ').trim();
  return raw || '(unknown)';
}

function collectRootVarDeclarations(file: string, strippedCss: string): Map<string, { file: string; line: number }> {
  const rootVars = new Map<string, { file: string; line: number }>();
  const rootBlockRe = /:root\b[^{]*\{/g;
  let match: RegExpExecArray | null;
  while ((match = rootBlockRe.exec(strippedCss)) !== null) {
    const bodyStart = match.index + match[0].length;
    let depth = 1;
    let idx = bodyStart;
    while (idx < strippedCss.length && depth > 0) {
      const ch = strippedCss[idx];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      idx++;
    }
    const body = strippedCss.slice(bodyStart, idx - 1);
    const declRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
    let decl: RegExpExecArray | null;
    while ((decl = declRe.exec(body)) !== null) {
      const name = decl[1];
      if (!rootVars.has(name)) {
        rootVars.set(name, { file, line: lineOfOffset(strippedCss, bodyStart + decl.index) });
      }
    }
  }
  return rootVars;
}

export function auditUiCss(
  cssFiles: readonly SourceFile[],
  tsFiles: readonly SourceFile[],
  allowUnusedRoot: ReadonlySet<string> = ROOT_TOKEN_ALLOWLIST,
): CssTokenAuditResult {
  const declaredCssVars = new Set<string>();
  const rootVars = new Map<string, { file: string; line: number }>();
  const referencedVars: Array<{ name: string; file: string; line: number }> = [];
  const subFloorFontSizes: Array<{ selector: string; file: string; line: number; value: string; px: number }> = [];

  for (const { file, content } of cssFiles) {
    const stripped = stripCssComments(content);

    for (const [name, loc] of collectRootVarDeclarations(file, stripped)) {
      if (!rootVars.has(name)) rootVars.set(name, loc);
    }

    const declRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
    let decl: RegExpExecArray | null;
    while ((decl = declRe.exec(stripped)) !== null) {
      declaredCssVars.add(decl[1]);
    }

    const varRefRe = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
    let ref: RegExpExecArray | null;
    while ((ref = varRefRe.exec(stripped)) !== null) {
      referencedVars.push({
        name: ref[1],
        file,
        line: lineOfOffset(stripped, ref.index),
      });
    }

    const fontSizeRe = /font-size\s*:\s*([^;{}]+)/g;
    let fsMatch: RegExpExecArray | null;
    while ((fsMatch = fontSizeRe.exec(stripped)) !== null) {
      const value = fsMatch[1].trim();
      const pxRe = /(\d+(?:\.\d+)?)px\b/g;
      let pxMatch: RegExpExecArray | null;
      while ((pxMatch = pxRe.exec(value)) !== null) {
        const px = Number.parseFloat(pxMatch[1]);
        if (Number.isFinite(px) && px < MIN_FONT_SIZE_PX) {
          subFloorFontSizes.push({
            selector: enclosingSelectorAt(stripped, fsMatch.index),
            file,
            line: lineOfOffset(stripped, fsMatch.index),
            value,
            px,
          });
        }
      }
    }
  }

  const inlineTsVars = new Set<string>();
  const tsReferencedVars = new Set<string>();

  for (const { file, content } of tsFiles) {
    const setPropRe = /setProperty\(\s*['"`](--[a-zA-Z0-9_-]+)['"`]/g;
    let sp: RegExpExecArray | null;
    while ((sp = setPropRe.exec(content)) !== null) {
      inlineTsVars.add(sp[1]);
    }

    const styleAttrRe = /style\s*=\s*["'][^"']*?(--[a-zA-Z0-9_-]+)\s*:/g;
    let sa: RegExpExecArray | null;
    while ((sa = styleAttrRe.exec(content)) !== null) {
      inlineTsVars.add(sa[1]);
    }

    const tsVarRefRe = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
    let tr: RegExpExecArray | null;
    while ((tr = tsVarRefRe.exec(content)) !== null) {
      tsReferencedVars.add(tr[1]);
      referencedVars.push({
        name: tr[1],
        file,
        line: lineOfOffset(content, tr.index),
      });
    }
  }

  const undefinedVars = referencedVars.filter(
    (ref) => !declaredCssVars.has(ref.name) && !inlineTsVars.has(ref.name),
  );

  const usedVarNames = new Set<string>([...referencedVars.map((r) => r.name), ...tsReferencedVars]);
  const unusedRootVars: Array<{ name: string; file: string; line: number }> = [];
  for (const [name, loc] of rootVars) {
    if (!usedVarNames.has(name) && !allowUnusedRoot.has(name)) {
      unusedRootVars.push({ name, file: loc.file, line: loc.line });
    }
  }

  return { undefinedVars, subFloorFontSizes, unusedRootVars };
}

function isWrappedInHtmlEscape(expr: string): boolean {
  const m = /^(?:escapeHtml|escapeAttr)\(/.exec(expr);
  if (!m || !expr.endsWith(')')) return false;
  let depth = 0;
  for (let i = m[0].length - 1; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i === expr.length - 1;
    }
  }
  return false;
}

export function findUnescapedRoomCodeInterpolations(
  source: string,
  file = 'src/ui/hud.ts',
): ReadonlyArray<{ expr: string; file: string; line: number }> {
  const findings: Array<{ expr: string; file: string; line: number }> = [];
  let i = 0;
  while (i < source.length - 1) {
    if (source[i] === '$' && source[i + 1] === '{') {
      const start = i;
      i += 2;
      let depth = 1;
      while (i < source.length && depth > 0) {
        const ch = source[i];
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        i++;
      }
      const expr = source.slice(start + 2, i - 1).trim();
      if (/\b(?:savedRoomCode|roomCode)\b/.test(expr) && !isWrappedInHtmlEscape(expr)) {
        findings.push({
          expr: `\${${expr}}`,
          file,
          line: lineOfOffset(source, start),
        });
      }
      continue;
    }
    i++;
  }
  return findings;
}

function loadUiSources(): { cssFiles: SourceFile[]; tsFiles: SourceFile[] } {
  const cssFiles: SourceFile[] = [];
  const tsFiles: SourceFile[] = [];
  const walk = (dir: string, relPrefix: string): void => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = `${relPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.name.endsWith('.css')) {
        cssFiles.push({ file: rel, content: fs.readFileSync(full, 'utf8') });
      } else if (entry.name.endsWith('.ts')) {
        tsFiles.push({ file: rel, content: fs.readFileSync(full, 'utf8') });
      }
    }
  };
  walk(UI_DIR, 'src/ui');
  return { cssFiles, tsFiles };
}

test('every CSS var(--*) in src/ui/*.css resolves to a CSS declaration or inline TS property', () => {
  const { cssFiles, tsFiles } = loadUiSources();
  const audit = auditUiCss(cssFiles, tsFiles);
  assert.equal(
    audit.undefinedVars.length,
    0,
    `Undefined CSS custom properties found (define them in :root in src/ui/styles.css or via inline setProperty/style):\n${audit.undefinedVars
      .map((u) => `  - ${u.name} at ${u.file}:${u.line}`)
      .join('\n')}`,
  );
});

test('all font-size rules in src/ui/*.css enforce the 12px (var(--fs-xs)) typography floor', () => {
  const { cssFiles, tsFiles } = loadUiSources();
  const audit = auditUiCss(cssFiles, tsFiles);
  assert.equal(
    audit.subFloorFontSizes.length,
    0,
    `Sub-12px font-size rules found (replace with var(--fs-xs) = 12px):\n${audit.subFloorFontSizes
      .map((v) => `  - ${v.selector} (${v.file}:${v.line}): font-size: ${v.value}`)
      .join('\n')}`,
  );
});

test('no unused :root custom properties remain in src/ui/*.css', () => {
  const { cssFiles, tsFiles } = loadUiSources();
  const audit = auditUiCss(cssFiles, tsFiles);
  assert.equal(
    audit.unusedRootVars.length,
    0,
    `Unused :root custom properties found (remove dead token or allowlist explicitly):\n${audit.unusedRootVars
      .map((u) => `  - ${u.name} declared at ${u.file}:${u.line}`)
      .join('\n')}`,
  );
});

test('src/ui/**/*.ts escapes all roomCode and savedRoomCode HTML interpolations', () => {
  const { tsFiles } = loadUiSources();
  const unescaped = tsFiles.flatMap(({ file, content }) => findUnescapedRoomCodeInterpolations(content, file));
  assert.equal(
    unescaped.length,
    0,
    `Unescaped roomCode / savedRoomCode HTML interpolation found (wrap in escapeHtml(...)):\n${unescaped
      .map((u) => `  - ${u.expr} at ${u.file}:${u.line}`)
      .join('\n')}`,
  );
});

test('loadSavedOnlineSeat validates room code format and discards corrupted sessionStorage values', () => {
  const prevStorage = (globalThis as { sessionStorage?: Storage }).sessionStorage;
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    get length() {
      return store.size;
    },
  } as Storage;

  Object.defineProperty(globalThis, 'sessionStorage', {
    value: fakeStorage,
    configurable: true,
    writable: true,
  });

  try {
    store.set('snooker_online_seat', JSON.stringify({ code: 'AB34Z', token: 'tok-123', name: 'Alice' }));
    assert.deepEqual(loadSavedOnlineSeat(), { code: 'AB34Z', token: 'tok-123', name: 'Alice' });

    for (const badCode of [
      '<img src=x onerror=alert(1)>',
      'abcde',
      'AB12',
      'AB1234',
      'AB 12',
      '',
      'A<B>C',
    ]) {
      store.set('snooker_online_seat', JSON.stringify({ code: badCode, token: 'tok-123', name: 'Alice' }));
      assert.equal(loadSavedOnlineSeat(), null, `must discard invalid saved room code: ${JSON.stringify(badCode)}`);
    }

    store.set('snooker_online_seat', JSON.stringify({ code: 'AB34Z', token: '', name: 'Alice' }));
    assert.equal(loadSavedOnlineSeat(), null, 'must discard empty token');

    store.set('snooker_online_seat', JSON.stringify({ code: 'AB34Z', token: 'tok-123', name: '' }));
    assert.equal(loadSavedOnlineSeat(), null, 'must discard empty name');

    store.set('snooker_online_seat', '{not valid json');
    assert.equal(loadSavedOnlineSeat(), null, 'must discard malformed JSON');
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
    } else {
      Object.defineProperty(globalThis, 'sessionStorage', {
        value: prevStorage,
        configurable: true,
        writable: true,
      });
    }
  }
});
