import fs from 'node:fs';
import path from 'node:path';

interface Violation {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
  readonly fix: string;
}

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function walkFiles(rootDir: string, relDir: string, predicate: (relPosix: string) => boolean): string[] {
  const startDir = path.join(rootDir, relDir);
  if (!fs.existsSync(startDir)) return [];
  const results: string[] = [];
  const stack: string[] = [startDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
        stack.push(full);
      } else if (entry.isFile()) {
        const rel = toPosix(path.relative(rootDir, full));
        if (predicate(rel)) results.push(rel);
      }
    }
  }
  results.sort();
  return results;
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete',
  'yield', 'await', 'else', 'do', 'new', 'instanceof',
]);

function canStartRegex(src: string, slashIdx: number): boolean {
  let i = slashIdx - 1;
  while (i >= 0 && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r' || src[i] === '\n')) {
    i--;
  }
  if (i < 0) return true;
  const ch = src[i];
  if ('(,=[!&|?:;{}+-%*^~<>'.includes(ch)) return true;
  if (/[A-Za-z0-9_$]/.test(ch)) {
    let start = i;
    while (start > 0 && /[A-Za-z0-9_$]/.test(src[start - 1])) start--;
    const word = src.slice(start, i + 1);
    return REGEX_PREFIX_KEYWORDS.has(word);
  }
  return false;
}

/**
 * Replaces JS/TS comments (and optionally string/template/regex literal payloads) with spaces
 * while preserving all newline positions so byte offsets map 1:1 to 1-based line numbers.
 */
function stripJsSource(src: string, stripStrings: boolean): string {
  const out: string[] = [];
  const n = src.length;
  let i = 0;

  const pushSpaces = (from: number, to: number): void => {
    for (let k = from; k < to; k++) {
      out.push(src.charCodeAt(k) === 10 ? '\n' : ' ');
    }
  };

  const scanTemplate = (): void => {
    // src[i] === '`'
    out.push(stripStrings ? ' ' : '`');
    i++;
    while (i < n) {
      const ch = src[i];
      if (ch === '\\') {
        const end = Math.min(n, i + 2);
        if (stripStrings) pushSpaces(i, end);
        else out.push(src.slice(i, end));
        i = end;
        continue;
      }
      if (ch === '`') {
        out.push(stripStrings ? ' ' : '`');
        i++;
        return;
      }
      if (ch === '$' && src[i + 1] === '{') {
        out.push('${');
        i += 2;
        scanCodeUntilBraceClose();
        continue;
      }
      if (stripStrings) {
        out.push(ch === '\n' ? '\n' : ' ');
      } else {
        out.push(ch);
      }
      i++;
    }
  };

  const scanCodeUntilBraceClose = (): void => {
    let depth = 1;
    while (i < n && depth > 0) {
      const ch = src[i];
      if (ch === '{') {
        depth++;
        out.push(ch);
        i++;
      } else if (ch === '}') {
        depth--;
        out.push(ch);
        i++;
      } else {
        stepNormal();
      }
    }
  };

  const stepNormal = (): void => {
    const ch = src[i];
    const next = src[i + 1];

    // Single-line comment
    if (ch === '/' && next === '/') {
      const start = i;
      i += 2;
      while (i < n && src[i] !== '\n') i++;
      pushSpaces(start, i);
      return;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      if (i < n) i += 2;
      pushSpaces(start, i);
      return;
    }

    // Quoted string
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const start = i;
      i++;
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\') i += 2;
        else if (src[i] === '\n') break;
        else i++;
      }
      if (i < n && src[i] === quote) i++;
      if (stripStrings) pushSpaces(start, i);
      else out.push(src.slice(start, i));
      return;
    }

    // Template literal
    if (ch === '`') {
      scanTemplate();
      return;
    }

    // Regex literal
    if (ch === '/' && next !== '/' && next !== '*' && canStartRegex(src, i)) {
      const start = i;
      i++;
      let inClass = false;
      while (i < n) {
        const c = src[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i++;
          while (i < n && /[a-z]/i.test(src[i])) i++;
          break;
        } else if (c === '\n') {
          break;
        }
        i++;
      }
      if (stripStrings) pushSpaces(start, i);
      else out.push(src.slice(start, i));
      return;
    }

    out.push(ch);
    i++;
  };

  while (i < n) {
    stepNormal();
  }
  return out.join('');
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

function extractBalancedBlock(text: string, openBraceIdx: number): { endIdx: number; body: string } | null {
  if (text[openBraceIdx] !== '{') return null;
  let depth = 1;
  let i = openBraceIdx + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    i++;
  }
  if (depth !== 0) return null;
  return { endIdx: i, body: text.slice(openBraceIdx + 1, i - 1) };
}

function extractBalancedParens(text: string, openParenIdx: number): { endIdx: number; content: string } | null {
  if (text[openParenIdx] !== '(') return null;
  let depth = 1;
  let i = openParenIdx + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === '\'' || ch === '"' || ch === '`') {
      const q = ch;
      i++;
      while (i < text.length && text[i] !== q) {
        if (text[i] === '\\') i += 2;
        else i++;
      }
      i++;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    i++;
  }
  if (depth !== 0) return null;
  return { endIdx: i, content: text.slice(openParenIdx, i) };
}

// ---------------------------------------------------------------------------
// 1. sim-determinism
// ---------------------------------------------------------------------------
const SIM_DETERMINISM_FILES = [
  'shared/physics.ts',
  'shared/rules.ts',
  'shared/chalk.ts',
  'shared/equipment.ts',
  'shared/cards.ts',
  'shared/match.ts',
  'shared/cue.ts',
] as const;

function checkSimDeterminism(rootDir: string, violations: Violation[]): void {
  const fix =
    'Restrict simulation math to + - * / and Math.sqrt; use algCosSin / cueClearDir in shared/cue.ts instead.';

  const scanText = (relFile: string, text: string, baseOffset: number, fullText: string): void => {
    const patterns: ReadonlyArray<{ re: RegExp; label: (m: RegExpExecArray) => string }> = [
      {
        re: /\bMath\.(sin|cos|tan|atan|atan2|acos|asin|exp|log|pow|hypot|random)\b/g,
        label: (m) => `forbidden transcendental/non-deterministic call ${m[0]}`,
      },
      {
        re: /(?<!\*)\*\*(?!\*)/g,
        label: () => 'forbidden exponentiation operator **',
      },
      {
        re: /\bDate\.now\b/g,
        label: () => 'forbidden wall-clock call Date.now',
      },
    ];
    for (const { re, label } of patterns) {
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) !== null) {
        violations.push({
          rule: 'sim-determinism',
          file: relFile,
          line: lineOfOffset(fullText, baseOffset + match.index),
          detail: label(match),
          fix,
        });
      }
    }
  };

  for (const relFile of SIM_DETERMINISM_FILES) {
    const abs = path.join(rootDir, relFile);
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs, 'utf8');
    const stripped = stripJsSource(raw, true);
    scanText(relFile, stripped, 0, stripped);
  }

  const tableRel = 'shared/table.ts';
  const tableAbs = path.join(rootDir, tableRel);
  if (fs.existsSync(tableAbs)) {
    const raw = fs.readFileSync(tableAbs, 'utf8');
    const stripped = stripJsSource(raw, true);
    const fnMatch = /\bfunction\s+buildTableGeometry\b/.exec(stripped);
    if (fnMatch) {
      const openBrace = stripped.indexOf('{', fnMatch.index);
      if (openBrace >= 0) {
        const block = extractBalancedBlock(stripped, openBrace);
        if (block) {
          scanText(tableRel, block.body, openBrace + 1, stripped);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 2. shader-composer
// ---------------------------------------------------------------------------
const SHADER_LEGACY_CAPS: Readonly<Record<string, { onBeforeCompile: number; customProgramCacheKey: number }>> = {
  'src/render/avatarMesh.ts': { onBeforeCompile: 1, customProgramCacheKey: 1 },
  'src/render/bridgeHand.ts': { onBeforeCompile: 1, customProgramCacheKey: 1 },
  'src/render/refereeMesh.ts': { onBeforeCompile: 0, customProgramCacheKey: 0 },
};

function checkShaderComposer(rootDir: string, violations: Violation[]): void {
  const fix =
    'Use composeMaterialShader in src/render/shaderComposer.ts instead of assigning .onBeforeCompile or .customProgramCacheKey directly.';
  const files = walkFiles(rootDir, 'src', (rel) => rel.endsWith('.ts') && rel !== 'src/render/shaderComposer.ts');

  for (const relFile of files) {
    const raw = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
    const stripped = stripJsSource(raw, true);

    const obcLines: number[] = [];
    const cpkLines: number[] = [];
    const obcRe = /\.onBeforeCompile\s*=(?!=)/g;
    const cpkRe = /\.customProgramCacheKey\s*=(?!=)/g;
    let m: RegExpExecArray | null;
    while ((m = obcRe.exec(stripped)) !== null) obcLines.push(lineOfOffset(stripped, m.index));
    while ((m = cpkRe.exec(stripped)) !== null) cpkLines.push(lineOfOffset(stripped, m.index));

    const cap = SHADER_LEGACY_CAPS[relFile];
    if (!cap) {
      for (const line of obcLines) {
        violations.push({
          rule: 'shader-composer',
          file: relFile,
          line,
          detail: 'raw .onBeforeCompile assignment outside src/render/shaderComposer.ts',
          fix,
        });
      }
      for (const line of cpkLines) {
        violations.push({
          rule: 'shader-composer',
          file: relFile,
          line,
          detail: 'raw .customProgramCacheKey assignment outside src/render/shaderComposer.ts',
          fix,
        });
      }
    } else {
      if (obcLines.length > cap.onBeforeCompile) {
        violations.push({
          rule: 'shader-composer',
          file: relFile,
          line: obcLines[cap.onBeforeCompile],
          detail: `legacy .onBeforeCompile count ${obcLines.length} exceeds ratchet cap ${cap.onBeforeCompile}`,
          fix,
        });
      }
      if (cpkLines.length > cap.customProgramCacheKey) {
        violations.push({
          rule: 'shader-composer',
          file: relFile,
          line: cpkLines[cap.customProgramCacheKey],
          detail: `legacy .customProgramCacheKey count ${cpkLines.length} exceeds ratchet cap ${cap.customProgramCacheKey}`,
          fix,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3. nan-safe-clamp
// ---------------------------------------------------------------------------
const CLAMP_LEGACY_CAPS: Readonly<Record<string, number>> = {
  'src/render/avatarKinematics.ts': 1,
  'src/render/refereeKinematics.ts': 1,
  'src/render/avatarMesh.ts': 1,
};

function checkNanSafeClamp(rootDir: string, violations: Violation[]): void {
  const fix =
    'Import NaN-safe clamp / clamp01 from src/render/kinematicsMath.ts instead of defining an unguarded local clamp.';
  const files = walkFiles(
    rootDir,
    'src/render',
    (rel) => rel.endsWith('.ts') && rel !== 'src/render/kinematicsMath.ts',
  );

  for (const relFile of files) {
    const raw = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
    const stripped = stripJsSource(raw, true);
    const hitLines: number[] = [];

    // 1) function clamp / function clamp01 declarations
    const fnRe = /\bfunction\s+(clamp0?1?)\s*\([^)]*\)[^{;]*\{/g;
    let m: RegExpExecArray | null;
    while ((m = fnRe.exec(stripped)) !== null) {
      const name = m[1];
      if (name !== 'clamp' && name !== 'clamp01') continue;
      const openBrace = m.index + m[0].length - 1;
      const block = extractBalancedBlock(stripped, openBrace);
      if (!block) continue;
      const hasFiniteGuard = /\bisFinite\b/.test(block.body);
      const looksLikeClamp = /[<>]=?[^?]*\?[^:]*:/.test(block.body) || /\bMath\.(?:min|max)\b/.test(block.body);
      if (looksLikeClamp && !hasFiniteGuard) {
        hitLines.push(lineOfOffset(stripped, m.index));
      }
    }

    // 2) const/let clamp = (...) => ...
    const arrowRe = /\b(?:const|let|var)\s+(clamp|clamp01)\s*=\s*\([^)]*\)\s*(?::[^=]+)?=>\s*/g;
    while ((m = arrowRe.exec(stripped)) !== null) {
      const bodyStart = m.index + m[0].length;
      let body: string;
      if (stripped[bodyStart] === '{') {
        const block = extractBalancedBlock(stripped, bodyStart);
        if (!block) continue;
        body = block.body;
      } else {
        const semi = stripped.indexOf(';', bodyStart);
        const nl = stripped.indexOf('\n', bodyStart);
        const end = semi >= 0 && (nl < 0 || semi < nl) ? semi : nl >= 0 ? nl : stripped.length;
        body = stripped.slice(bodyStart, end);
      }
      const hasFiniteGuard = /\bisFinite\b/.test(body);
      const looksLikeClamp = /[<>]=?[^?]*\?[^:]*:/.test(body) || /\bMath\.(?:min|max)\b/.test(body);
      if (looksLikeClamp && !hasFiniteGuard) {
        hitLines.push(lineOfOffset(stripped, m.index));
      }
    }

    hitLines.sort((a, b) => a - b);
    const cap = CLAMP_LEGACY_CAPS[relFile];
    if (cap === undefined) {
      for (const line of hitLines) {
        violations.push({
          rule: 'nan-safe-clamp',
          file: relFile,
          line,
          detail: 'unguarded local clamp/clamp01 implementation lacking Number.isFinite check',
          fix,
        });
      }
    } else if (hitLines.length > cap) {
      violations.push({
        rule: 'nan-safe-clamp',
        file: relFile,
        line: hitLines[cap],
        detail: `legacy unguarded clamp count ${hitLines.length} exceeds ratchet cap ${cap}`,
        fix,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 4. canonical-constants
// ---------------------------------------------------------------------------
interface ConstantOwnerSpec {
  readonly canonicalFile: string;
  readonly canonicalSymbol: string;
  readonly legacyCaps: Readonly<Record<string, number>>;
}

const CANONICAL_CONSTANTS: Readonly<Record<string, ConstantOwnerSpec>> = {
  FLOOR_Y: {
    canonicalFile: 'shared/constants.ts',
    canonicalSymbol: 'FLOOR_Y',
    legacyCaps: {
      'src/render/roomMesh.ts': 1,
      'tools/build-referee-glb.mjs': 1,
    },
  },
  CHALK_CUBE_SIZE: {
    canonicalFile: 'shared/constants.ts',
    canonicalSymbol: 'CHALK_CUBE_SIZE',
    legacyCaps: {},
  },
  CHALK_CUBE_DIM: {
    canonicalFile: 'shared/constants.ts',
    canonicalSymbol: 'CHALK_CUBE_SIZE',
    legacyCaps: {
      'src/render/avatarMesh.ts': 1,
    },
  },
  ARMCHAIR_Z: {
    canonicalFile: 'src/game/smartZones.ts',
    canonicalSymbol: 'ARMCHAIR_Z',
    legacyCaps: {},
  },
  SIDE_TABLE_XS: {
    canonicalFile: 'src/game/smartZones.ts',
    canonicalSymbol: 'SIDE_TABLE_XS',
    legacyCaps: {},
  },
  SIDE_TABLE_Z: {
    canonicalFile: 'src/game/smartZones.ts',
    canonicalSymbol: 'SIDE_TABLE_Z',
    legacyCaps: {},
  },
};

function checkCanonicalConstants(rootDir: string, violations: Violation[]): void {
  const dirs = ['shared', 'server', 'src', 'tools'];
  const files: string[] = [];
  for (const dir of dirs) {
    files.push(
      ...walkFiles(
        rootDir,
        dir,
        (rel) => (rel.endsWith('.ts') || rel.endsWith('.mjs')) && rel !== 'tools/check-invariants.ts',
      ),
    );
  }

  const declRe =
    /\b(?:export\s+)?(?:const|let|var)\s+(FLOOR_Y|CHALK_CUBE_SIZE|CHALK_CUBE_DIM|ARMCHAIR_Z|SIDE_TABLE_XS|SIDE_TABLE_Z)\b\s*(?::[^=;\n]+)?=(?!=)/g;

  for (const relFile of files) {
    const raw = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
    const stripped = stripJsSource(raw, true);
    const countsByName = new Map<string, number[]>();
    let m: RegExpExecArray | null;
    while ((m = declRe.exec(stripped)) !== null) {
      const name = m[1];
      const spec = CANONICAL_CONSTANTS[name];
      if (!spec || relFile === spec.canonicalFile) continue;
      const arr = countsByName.get(name) ?? [];
      arr.push(lineOfOffset(stripped, m.index));
      countsByName.set(name, arr);
    }

    for (const [name, lines] of countsByName) {
      const spec = CANONICAL_CONSTANTS[name];
      const cap = spec.legacyCaps[relFile];
      const fix = `Import ${spec.canonicalSymbol} from ${spec.canonicalFile} instead of re-declaring ${name}.`;
      if (cap === undefined) {
        for (const line of lines) {
          violations.push({
            rule: 'canonical-constants',
            file: relFile,
            line,
            detail: `local re-declaration of ${name} outside ${spec.canonicalFile}`,
            fix,
          });
        }
      } else if (lines.length > cap) {
        violations.push({
          rule: 'canonical-constants',
          file: relFile,
          line: lines[cap],
          detail: `legacy ${name} re-declaration count ${lines.length} exceeds ratchet cap ${cap}`,
          fix,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 5. css-tokens-and-floor
// ---------------------------------------------------------------------------
const MIN_FONT_SIZE_PX = 12;

function checkCssTokensAndFloor(rootDir: string, violations: Violation[]): void {
  const cssFiles = walkFiles(rootDir, 'src/ui', (rel) => rel.endsWith('.css'));
  const tsFiles = walkFiles(rootDir, 'src/ui', (rel) => rel.endsWith('.ts'));
  if (cssFiles.length === 0 && tsFiles.length === 0) return;

  const declaredVars = new Set<string>();
  const rootVars = new Map<string, { file: string; line: number }>();
  const referencedVars: Array<{ name: string; file: string; line: number }> = [];

  for (const relFile of cssFiles) {
    const raw = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
    const stripped = stripCssComments(raw);

    // Collect :root declarations
    const rootBlockRe = /:root\b[^{]*\{/g;
    let rb: RegExpExecArray | null;
    while ((rb = rootBlockRe.exec(stripped)) !== null) {
      const openBrace = rb.index + rb[0].length - 1;
      const block = extractBalancedBlock(stripped, openBrace);
      if (!block) continue;
      const declRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
      let d: RegExpExecArray | null;
      while ((d = declRe.exec(block.body)) !== null) {
        if (!rootVars.has(d[1])) {
          rootVars.set(d[1], { file: relFile, line: lineOfOffset(stripped, openBrace + 1 + d.index) });
        }
      }
    }

    // All custom property declarations
    const declRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
    let d: RegExpExecArray | null;
    while ((d = declRe.exec(stripped)) !== null) {
      declaredVars.add(d[1]);
    }

    // var(--*) references
    const varRefRe = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
    let vr: RegExpExecArray | null;
    while ((vr = varRefRe.exec(stripped)) !== null) {
      referencedVars.push({ name: vr[1], file: relFile, line: lineOfOffset(stripped, vr.index) });
    }

    // < 12px font-size floor
    const fontSizeRe = /font-size\s*:\s*([^;{}]+)/g;
    let fsMatch: RegExpExecArray | null;
    while ((fsMatch = fontSizeRe.exec(stripped)) !== null) {
      const value = fsMatch[1].trim();
      const pxRe = /(\d+(?:\.\d+)?)px\b/g;
      let pxMatch: RegExpExecArray | null;
      while ((pxMatch = pxRe.exec(value)) !== null) {
        const px = Number.parseFloat(pxMatch[1]);
        if (Number.isFinite(px) && px < MIN_FONT_SIZE_PX) {
          violations.push({
            rule: 'css-tokens-and-floor',
            file: relFile,
            line: lineOfOffset(stripped, fsMatch.index),
            detail: `font-size "${value}" violates ${MIN_FONT_SIZE_PX}px typography floor (${px}px)`,
            fix: 'Use var(--fs-xs) (12px floor) or a larger typography token in src/ui/styles.css.',
          });
        }
      }
    }
  }

  const inlineTsVars = new Set<string>();
  const usedVarNames = new Set<string>();

  for (const relFile of tsFiles) {
    const raw = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
    const noComments = stripJsSource(raw, false);

    const setPropRe = /setProperty\(\s*['"`](--[a-zA-Z0-9_-]+)['"`]/g;
    let sp: RegExpExecArray | null;
    while ((sp = setPropRe.exec(noComments)) !== null) inlineTsVars.add(sp[1]);

    const styleAttrRe = /style\s*=\s*["'][^"']*?(--[a-zA-Z0-9_-]+)\s*:/g;
    let sa: RegExpExecArray | null;
    while ((sa = styleAttrRe.exec(noComments)) !== null) inlineTsVars.add(sa[1]);

    const tsVarRefRe = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
    let tr: RegExpExecArray | null;
    while ((tr = tsVarRefRe.exec(noComments)) !== null) {
      usedVarNames.add(tr[1]);
      referencedVars.push({ name: tr[1], file: relFile, line: lineOfOffset(noComments, tr.index) });
    }
  }

  for (const ref of referencedVars) {
    usedVarNames.add(ref.name);
    if (!declaredVars.has(ref.name) && !inlineTsVars.has(ref.name)) {
      violations.push({
        rule: 'css-tokens-and-floor',
        file: ref.file,
        line: ref.line,
        detail: `undefined CSS custom property var(${ref.name})`,
        fix: `Declare ${ref.name} in :root in src/ui/styles.css or replace with an existing :root token.`,
      });
    }
  }

  for (const [name, loc] of rootVars) {
    if (!usedVarNames.has(name)) {
      violations.push({
        rule: 'css-tokens-and-floor',
        file: loc.file,
        line: loc.line,
        detail: `unused :root CSS custom property ${name}`,
        fix: `Remove unused :root token ${name} from src/ui/styles.css or reference it via var(${name}).`,
      });
    }
  }

  // Unescaped roomCode / savedRoomCode interpolations in src/ui/hud.ts
  const hudRel = 'src/ui/hud.ts';
  const hudAbs = path.join(rootDir, hudRel);
  if (fs.existsSync(hudAbs)) {
    const raw = fs.readFileSync(hudAbs, 'utf8');
    const noComments = stripJsSource(raw, false);
    const interpRe = /\$\{/g;
    let im: RegExpExecArray | null;
    while ((im = interpRe.exec(noComments)) !== null) {
      const openBrace = im.index + 1;
      const block = extractBalancedBlock(noComments, openBrace);
      if (!block) continue;
      if (/\b(roomCode|savedRoomCode)\b/.test(block.body) && !/\bescapeHtml\s*\(/.test(block.body)) {
        violations.push({
          rule: 'css-tokens-and-floor',
          file: hudRel,
          line: lineOfOffset(noComments, im.index),
          detail: `unescaped roomCode/savedRoomCode interpolation: \${${block.body.trim()}}`,
          fix: 'Wrap roomCode and savedRoomCode interpolations in escapeHtml(...) in src/ui/hud.ts.',
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 6. server-bounded-stores
// ---------------------------------------------------------------------------
interface BoundedStoreSpec {
  readonly file: string;
  readonly name: string;
  readonly kind: 'Map' | 'Set';
  readonly invariantCheck: (strippedFile: string) => string | null;
}

const SERVER_BOUNDED_STORES: readonly BoundedStoreSpec[] = [
  {
    file: 'server/index.ts',
    name: 'httpEtiquetteLimiter',
    kind: 'Map',
    invariantCheck: (src) => {
      if (!/\bMAX_ETIQUETTE_LIMITER_ENTRIES\b/.test(src)) {
        return 'httpEtiquetteLimiter missing MAX_ETIQUETTE_LIMITER_ENTRIES entry cap';
      }
      if (!/\bsweepRegistry\.register\s*\(/.test(src) || !/\bpruneHttpEtiquetteLimiter\s*\(/.test(src)) {
        return 'httpEtiquetteLimiter missing sweepRegistry.register / pruneHttpEtiquetteLimiter sweep hook';
      }
      return null;
    },
  },
  {
    file: 'server/index.ts',
    name: 'files',
    kind: 'Map',
    invariantCheck: (src) => (/\bdistDir\b/.test(src) ? null : 'static asset cache missing distDir scope'),
  },
  {
    file: 'server/lobby.ts',
    name: 'SPECTATOR_SILENT_MSGS',
    kind: 'Set',
    invariantCheck: (src) => (/\bReadonlySet\b/.test(src) ? null : 'SPECTATOR_SILENT_MSGS must be a fixed ReadonlySet'),
  },
  {
    file: 'server/lobby.ts',
    name: 'rooms',
    kind: 'Map',
    invariantCheck: (src) => (/\bMAX_ROOMS\b/.test(src) ? null : 'Lobby.rooms missing MAX_ROOMS cap'),
  },
  {
    file: 'server/lobby.ts',
    name: 'where',
    kind: 'Map',
    invariantCheck: (src) => (/\bMAX_ROOMS\b/.test(src) && /\bMAX_SPECTATORS\b/.test(src) ? null : 'Lobby.where missing MAX_ROOMS/MAX_SPECTATORS cap'),
  },
  {
    file: 'server/lobby.ts',
    name: 'spectators',
    kind: 'Map',
    invariantCheck: (src) => (/\bMAX_SPECTATORS\b/.test(src) ? null : 'Room.spectators missing MAX_SPECTATORS cap'),
  },
  {
    file: 'server/lobby.ts',
    name: 'recordedFrames',
    kind: 'Set',
    invariantCheck: (src) => (/\brecordedFrames\.clear\s*\(/.test(src) ? null : 'Room.recordedFrames missing clear() lifecycle reset'),
  },
  {
    file: 'server/lobby.ts',
    name: 'recordedMatches',
    kind: 'Set',
    invariantCheck: (src) => (/\brecordedMatches\.clear\s*\(/.test(src) ? null : 'Room.recordedMatches missing clear() lifecycle reset'),
  },
  {
    file: 'server/store.ts',
    name: 'profiles',
    kind: 'Map',
    invariantCheck: (src) => (/\bclass\s+ProfileStore\b/.test(src) ? null : 'ProfileStore.profiles missing ProfileStore owner'),
  },
];

function extractStoreBindingName(stripped: string, newKeywordIdx: number): string | null {
  const lineStart = stripped.lastIndexOf('\n', newKeywordIdx) + 1;
  const prefix = stripped.slice(lineStart, newKeywordIdx);
  const assignMatch = /([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*$/.exec(prefix);
  if (assignMatch) return assignMatch[1];
  const propMatch = /([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*$/.exec(prefix);
  if (propMatch) return propMatch[1];
  return null;
}

function checkServerBoundedStores(rootDir: string, violations: Violation[]): void {
  const fix =
    'Use SweepableRateLimiter / SweepRegistry in server/rateLimiter.ts (or register an explicitly bounded store with cap + sweep in tools/check-invariants.ts).';
  const files = walkFiles(rootDir, 'server', (rel) => rel.endsWith('.ts') && rel !== 'server/rateLimiter.ts');

  for (const relFile of files) {
    const raw = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
    const stripped = stripJsSource(raw, true);
    const re = /\bnew\s+(Map|Set)\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(stripped)) !== null) {
      const kind = m[1] as 'Map' | 'Set';
      const name = extractStoreBindingName(stripped, m.index) ?? '<anonymous>';
      const spec = SERVER_BOUNDED_STORES.find(
        (entry) => entry.file === relFile && entry.name === name && entry.kind === kind,
      );
      if (!spec) {
        violations.push({
          rule: 'server-bounded-stores',
          file: relFile,
          line: lineOfOffset(stripped, m.index),
          detail: `unmanaged server store "${name} = new ${kind}(...)" without registered cap/sweep`,
          fix,
        });
        continue;
      }
      const err = spec.invariantCheck(stripped);
      if (err) {
        violations.push({
          rule: 'server-bounded-stores',
          file: relFile,
          line: lineOfOffset(stripped, m.index),
          detail: err,
          fix,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 7. test-hygiene
// ---------------------------------------------------------------------------
function checkTestHygiene(rootDir: string, violations: Violation[]): void {
  const files = walkFiles(rootDir, 'tests', (rel) => rel.endsWith('.test.ts'));

  for (const relFile of files) {
    const raw = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
    const noComments = stripJsSource(raw, false);
    const strippedAll = stripJsSource(raw, true);

    // (a) raw Promise + setTimeout wall-clock sleeps
    const sleepArrowRe =
      /\bnew\s+Promise\s*(?:<[^>]*>)?\s*\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*(?:\{\s*(?:return\s+)?)?setTimeout\s*\(/g;
    const sleepFnRe = /\bnew\s+Promise\s*(?:<[^>]*>)?\s*\(\s*function\b[^{]*\{[^}]*\bsetTimeout\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = sleepArrowRe.exec(noComments)) !== null) {
      violations.push({
        rule: 'test-hygiene',
        file: relFile,
        line: lineOfOffset(noComments, m.index),
        detail: 'raw Promise(setTimeout) wall-clock sleep in unit test',
        fix: 'Use deterministic fake timers via t.mock.timers.enable(...) instead of real setTimeout sleeps.',
      });
    }
    while ((m = sleepFnRe.exec(noComments)) !== null) {
      violations.push({
        rule: 'test-hygiene',
        file: relFile,
        line: lineOfOffset(noComments, m.index),
        detail: 'raw Promise(function ... setTimeout) wall-clock sleep in unit test',
        fix: 'Use deterministic fake timers via t.mock.timers.enable(...) instead of real setTimeout sleeps.',
      });
    }

    // (b) new LocalSession('ai', ...) missing aiRand / rng
    const localAiRe = /\bnew\s+LocalSession\s*\(\s*(['"])ai\1/g;
    while ((m = localAiRe.exec(noComments)) !== null) {
      const openParen = noComments.indexOf('(', m.index);
      const parsed = openParen >= 0 ? extractBalancedParens(noComments, openParen) : null;
      const callText = parsed ? parsed.content : noComments.slice(m.index, m.index + 400);
      if (!/\b(?:aiRand|rng)\s*:/.test(callText)) {
        violations.push({
          rule: 'test-hygiene',
          file: relFile,
          line: lineOfOffset(noComments, m.index),
          detail: "new LocalSession('ai', ...) omits deterministic aiRand/rng seed",
          fix: 'Pass aiRand or rng (e.g., makeSeededRng(...) from tests/helpers.ts) in LocalSession options.',
        });
      }
    }

    // (c) `as unknown as {` private-field poking casts
    const pokeRe = /\bas\s+unknown\s+as\s*\{/g;
    while ((m = pokeRe.exec(strippedAll)) !== null) {
      violations.push({
        rule: 'test-hygiene',
        file: relFile,
        line: lineOfOffset(strippedAll, m.index),
        detail: "private-field poking cast 'as unknown as {'",
        fix: 'Use constructor DI seams (e.g., LobbyHooks.createMatch) or typed port interfaces instead of private-field casts.',
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 8. no-mesh-bone-rotate
// ---------------------------------------------------------------------------
const BONE_ROTATE_RE =
  /(?:\b(?:boneNodes|bones|bone|joints|joint)\b(?:\s*(?:\.[A-Za-z0-9_$]+|\[[^\]]+\]))*|\b(?:left|right)(?:Shoulder|UpperArm|LowerArm|Arm|Forearm|Hand|Wrist|UpperLeg|LowerLeg|Leg|Foot|Thigh|Shin)\b|\b(?:hips|spine|chest|neck|head|pelvis|torso|upperArm|lowerArm|forearm|wrist)(?:Node|Bone|Group)?\b)\s*\.rotate[XYZ]\s*\(/g;

function checkNoMeshBoneRotate(rootDir: string, violations: Violation[]): void {
  const fix =
    'Compute bone/limb rotations inside src/render/*Kinematics.ts instead of calling .rotateX/.rotateY/.rotateZ on bone nodes in *Mesh.ts.';
  const files = walkFiles(rootDir, 'src/render', (rel) => rel.endsWith('Mesh.ts'));

  for (const relFile of files) {
    const raw = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
    const stripped = stripJsSource(raw, true);
    let m: RegExpExecArray | null;
    while ((m = BONE_ROTATE_RE.exec(stripped)) !== null) {
      violations.push({
        rule: 'no-mesh-bone-rotate',
        file: relFile,
        line: lineOfOffset(stripped, m.index),
        detail: `imperative bone rotation "${m[0].trim()}" inside mesh view`,
        fix,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// CLI entrypoint
// ---------------------------------------------------------------------------
function parseRootArg(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') {
      const next = argv[i + 1];
      if (!next) {
        console.error('Missing path after --root');
        process.exit(2);
      }
      return path.resolve(next);
    }
    if (arg.startsWith('--root=')) {
      return path.resolve(arg.slice('--root='.length));
    }
  }
  return path.resolve(import.meta.dirname, '..');
}

function main(): void {
  const rootDir = parseRootArg(process.argv.slice(2));
  if (!fs.existsSync(rootDir)) {
    console.error(`Target root does not exist: ${rootDir}`);
    process.exit(2);
  }

  const violations: Violation[] = [];
  checkSimDeterminism(rootDir, violations);
  checkShaderComposer(rootDir, violations);
  checkNanSafeClamp(rootDir, violations);
  checkCanonicalConstants(rootDir, violations);
  checkCssTokensAndFloor(rootDir, violations);
  checkServerBoundedStores(rootDir, violations);
  checkTestHygiene(rootDir, violations);
  checkNoMeshBoneRotate(rootDir, violations);

  if (violations.length === 0) {
    console.log(`INVARIANTS PASSED (8/8 checks, root=${rootDir})`);
    return;
  }

  const byRule = new Map<string, number>();
  for (const v of violations) {
    byRule.set(v.rule, (byRule.get(v.rule) ?? 0) + 1);
  }
  console.error(
    `INVARIANTS FAILED: ${violations.length} violation(s) across ${byRule.size} rule(s) (root=${rootDir}):`,
  );
  for (const v of violations) {
    console.error(`  [${v.rule}] ${v.file}:${v.line} — ${v.detail}`);
    console.error(`      Fix: ${v.fix}`);
  }
  const summary = [...byRule.entries()].map(([r, c]) => `${r}=${c}`).join(', ');
  console.error(`Summary: ${summary}`);
  process.exitCode = 1;
}

main();
