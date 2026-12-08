import fs from 'node:fs';
import path from 'node:path';
import { SyntaxKind, type Expression, type Node, type PropertyName, type SourceFile } from 'typescript/unstable/ast';
import * as is from 'typescript/unstable/ast/is';
import { API } from 'typescript/unstable/sync';

interface Violation {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
  readonly fix: string;
}

interface AstIndex {
  readonly rootDir: string;
  readonly sourceFiles: ReadonlyMap<string, SourceFile>;
  readonly relFiles: readonly string[];
}

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'data', '.asset-cache']);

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

function lineOfNode(sf: SourceFile, node: Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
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
        if (IGNORED_DIRS.has(entry.name)) continue;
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

function propertyNameText(name: PropertyName): string | null {
  if (is.isIdentifier(name) || is.isStringLiteral(name) || is.isNumericLiteral(name)) {
    return name.text;
  }
  if (
    is.isComputedPropertyName(name) &&
    (is.isStringLiteral(name.expression) || is.isNoSubstitutionTemplateLiteral(name.expression))
  ) {
    return name.expression.text;
  }
  return null;
}

function unwrapParens(expr: Expression): Expression {
  let cur = expr;
  while (is.isParenthesizedExpression(cur)) cur = cur.expression;
  return cur;
}

function stringLiteralValue(node: Expression): string | null {
  const expr = unwrapParens(node);
  if (is.isStringLiteral(expr) || is.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
  return null;
}

function identifierText(node: Expression): string | null {
  const expr = unwrapParens(node);
  return is.isIdentifier(expr) ? expr.text : null;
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

function withAstIndex<T>(rootDir: string, fn: (index: AstIndex) => T): T {
  const realRoot = fs.realpathSync(rootDir);
  const dirs = ['shared', 'server', 'src', 'tests', 'tools'];
  const relFiles: string[] = [];
  for (const dir of dirs) {
    relFiles.push(...walkFiles(realRoot, dir, (rel) => rel.endsWith('.ts') || rel.endsWith('.mjs')));
  }
  relFiles.sort();

  const sourceFiles = new Map<string, SourceFile>();
  if (relFiles.length === 0) {
    return fn({ rootDir: realRoot, sourceFiles, relFiles });
  }

  const absFiles = relFiles.map((rel) => path.join(realRoot, rel));
  const api = new API({ cwd: realRoot });
  try {
    const snap = api.updateSnapshot({ openFiles: absFiles });
    for (let i = 0; i < relFiles.length; i++) {
      const abs = absFiles[i];
      const proj = snap.getDefaultProjectForFile(abs);
      const sf = proj?.program.getSourceFile(abs);
      if (sf) sourceFiles.set(relFiles[i], sf);
    }
    return fn({ rootDir: realRoot, sourceFiles, relFiles });
  } finally {
    api.close();
  }
}

// ---------------------------------------------------------------------------
// 1. sim-determinism (AST)
// ---------------------------------------------------------------------------
const SIM_DETERMINISM_FILES = [
  'shared/physics.ts',
  'shared/rules.ts',
  'shared/chalk.ts',
  'shared/equipment.ts',
  'shared/cards.ts',
  'shared/match.ts',
  'shared/cue.ts',
  'shared/replay.ts',
  'shared/branded.ts',
] as const;

const FORBIDDEN_MATH_MEMBERS = new Set([
  'sin',
  'cos',
  'tan',
  'atan',
  'atan2',
  'acos',
  'asin',
  'sinh',
  'cosh',
  'tanh',
  'asinh',
  'acosh',
  'atanh',
  'exp',
  'expm1',
  'log',
  'log1p',
  'log10',
  'log2',
  'pow',
  'cbrt',
  'hypot',
  'random',
]);

function isGlobalRoot(expr: Expression, name: 'Math' | 'Date', aliases: ReadonlySet<string>): boolean {
  const unwrapped = unwrapParens(expr);
  if (is.isIdentifier(unwrapped)) {
    return unwrapped.text === name || aliases.has(unwrapped.text);
  }
  if (is.isPropertyAccessExpression(unwrapped)) {
    const lhs = unwrapParens(unwrapped.expression);
    return is.isIdentifier(lhs) && (lhs.text === 'globalThis' || lhs.text === 'window') && unwrapped.name.text === name;
  }
  if (is.isElementAccessExpression(unwrapped)) {
    const lhs = unwrapParens(unwrapped.expression);
    const key = stringLiteralValue(unwrapped.argumentExpression);
    return is.isIdentifier(lhs) && (lhs.text === 'globalThis' || lhs.text === 'window') && key === name;
  }
  return false;
}

function scanSimDeterminismNode(relFile: string, sf: SourceFile, rootNode: Node, violations: Violation[]): void {
  const fix =
    'Restrict simulation math to + - * / and Math.sqrt; use algCosSin / cueClearDir in shared/cue.ts instead.';

  const mathAliases = new Set<string>();
  const dateAliases = new Set<string>();

  const visit = (node: Node): void => {
    if (is.isTypeNode(node)) return;

    // Track `const M = Math`, `const D = Date`, and destructuring `const { sin } = Math` / `const { now } = Date`
    if (is.isVariableDeclaration(node) && node.initializer) {
      if (is.isIdentifier(node.name)) {
        if (isGlobalRoot(node.initializer, 'Math', mathAliases)) {
          mathAliases.add(node.name.text);
        } else if (isGlobalRoot(node.initializer, 'Date', dateAliases)) {
          dateAliases.add(node.name.text);
        }
      } else if (is.isObjectBindingPattern(node.name)) {
        const fromMath = isGlobalRoot(node.initializer, 'Math', mathAliases);
        const fromDate = isGlobalRoot(node.initializer, 'Date', dateAliases);
        if (fromMath || fromDate) {
          for (const el of node.name.elements) {
            const propName = el.propertyName
              ? propertyNameText(el.propertyName)
              : el.name && is.isIdentifier(el.name)
                ? el.name.text
                : null;
            if (fromMath && propName && FORBIDDEN_MATH_MEMBERS.has(propName)) {
              violations.push({
                rule: 'sim-determinism',
                file: relFile,
                line: lineOfNode(sf, el),
                detail: `forbidden destructured transcendental/non-deterministic member Math.${propName}`,
                fix,
              });
            }
            if (fromDate && propName === 'now') {
              violations.push({
                rule: 'sim-determinism',
                file: relFile,
                line: lineOfNode(sf, el),
                detail: 'forbidden destructured wall-clock member Date.now',
                fix,
              });
            }
          }
        }
      }
    }

    // Track property access `Math.sin` / `M.sin` / `Date.now` / `D.now`
    if (is.isPropertyAccessExpression(node)) {
      const member = node.name.text;
      if (isGlobalRoot(node.expression, 'Math', mathAliases) && FORBIDDEN_MATH_MEMBERS.has(member)) {
        violations.push({
          rule: 'sim-determinism',
          file: relFile,
          line: lineOfNode(sf, node),
          detail: `forbidden transcendental/non-deterministic call Math.${member}`,
          fix,
        });
      } else if (isGlobalRoot(node.expression, 'Date', dateAliases) && member === 'now') {
        violations.push({
          rule: 'sim-determinism',
          file: relFile,
          line: lineOfNode(sf, node),
          detail: 'forbidden wall-clock call Date.now',
          fix,
        });
      }
    }

    // Track computed element access `Math['sin']` / `M['cos']` / `Date['now']`
    if (is.isElementAccessExpression(node)) {
      const member = stringLiteralValue(node.argumentExpression);
      if (member) {
        if (isGlobalRoot(node.expression, 'Math', mathAliases) && FORBIDDEN_MATH_MEMBERS.has(member)) {
          violations.push({
            rule: 'sim-determinism',
            file: relFile,
            line: lineOfNode(sf, node),
            detail: `forbidden transcendental/non-deterministic access Math['${member}']`,
            fix,
          });
        } else if (isGlobalRoot(node.expression, 'Date', dateAliases) && member === 'now') {
          violations.push({
            rule: 'sim-determinism',
            file: relFile,
            line: lineOfNode(sf, node),
            detail: "forbidden wall-clock access Date['now']",
            fix,
          });
        }
      }
    }

    // Track exponentiation operator `**` and `**=`
    if (
      is.isBinaryExpression(node) &&
      (node.operatorToken.kind === SyntaxKind.AsteriskAsteriskToken ||
        node.operatorToken.kind === SyntaxKind.AsteriskAsteriskEqualsToken)
    ) {
      violations.push({
        rule: 'sim-determinism',
        file: relFile,
        line: lineOfNode(sf, node.operatorToken),
        detail: `forbidden exponentiation operator ${node.operatorToken.kind === SyntaxKind.AsteriskAsteriskEqualsToken ? '**=' : '**'}`,
        fix,
      });
    }

    node.forEachChild(visit);
  };

  visit(rootNode);
}

function checkSimDeterminism(index: AstIndex, violations: Violation[]): void {
  for (const relFile of SIM_DETERMINISM_FILES) {
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;
    scanSimDeterminismNode(relFile, sf, sf, violations);
  }

  const tableRel = 'shared/table.ts';
  const tableSf = index.sourceFiles.get(tableRel);
  if (tableSf) {
    const findBuildTableGeometry = (node: Node): void => {
      if (is.isFunctionDeclaration(node) && node.name?.text === 'buildTableGeometry' && node.body) {
        scanSimDeterminismNode(tableRel, tableSf, node.body, violations);
        return;
      }
      node.forEachChild(findBuildTableGeometry);
    };
    findBuildTableGeometry(tableSf);
  }
}

// ---------------------------------------------------------------------------
// 2. shader-composer (AST)
// ---------------------------------------------------------------------------
const FORBIDDEN_SHADER_PROPS = new Set(['onBeforeCompile', 'customProgramCacheKey']);

function checkShaderComposer(index: AstIndex, violations: Violation[]): void {
  const fix =
    'Use composeMaterialShader in src/render/shaderComposer.ts instead of assigning .onBeforeCompile or .customProgramCacheKey directly.';

  for (const relFile of index.relFiles) {
    if (!relFile.startsWith('src/') || !relFile.endsWith('.ts') || relFile === 'src/render/shaderComposer.ts') continue;
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;

    const visit = (node: Node): void => {
      if (is.isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken) {
        const lhs = unwrapParens(node.left);
        if (is.isPropertyAccessExpression(lhs) && FORBIDDEN_SHADER_PROPS.has(lhs.name.text)) {
          violations.push({
            rule: 'shader-composer',
            file: relFile,
            line: lineOfNode(sf, lhs.name),
            detail: `raw .${lhs.name.text} assignment outside src/render/shaderComposer.ts`,
            fix,
          });
        } else if (is.isElementAccessExpression(lhs)) {
          const prop = stringLiteralValue(lhs.argumentExpression);
          if (prop && FORBIDDEN_SHADER_PROPS.has(prop)) {
            violations.push({
              rule: 'shader-composer',
              file: relFile,
              line: lineOfNode(sf, lhs),
              detail: `raw ['${prop}'] assignment outside src/render/shaderComposer.ts`,
              fix,
            });
          }
        }
      }
      node.forEachChild(visit);
    };
    visit(sf);
  }
}

// ---------------------------------------------------------------------------
// 3. nan-safe-clamp (AST)
// ---------------------------------------------------------------------------
const RELATIONAL_OPS = new Set<SyntaxKind>([
  SyntaxKind.LessThanToken,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.GreaterThanEqualsToken,
]);

function inspectClampBody(body: Node): { hasFiniteGuard: boolean; looksLikeClamp: boolean } {
  let hasFiniteGuard = false;
  let looksLikeClamp = false;

  const walk = (node: Node): void => {
    if (is.isTypeNode(node)) return;
    if (is.isIdentifier(node) && node.text === 'isFinite') {
      hasFiniteGuard = true;
    } else if (is.isPropertyAccessExpression(node)) {
      if (node.name.text === 'isFinite') hasFiniteGuard = true;
      if (identifierText(node.expression) === 'Math' && (node.name.text === 'min' || node.name.text === 'max')) {
        looksLikeClamp = true;
      }
    } else if (is.isConditionalExpression(node)) {
      const cond = unwrapParens(node.condition);
      if (is.isBinaryExpression(cond) && RELATIONAL_OPS.has(cond.operatorToken.kind)) {
        looksLikeClamp = true;
      }
    }
    node.forEachChild(walk);
  };

  walk(body);
  return { hasFiniteGuard, looksLikeClamp };
}

function checkNanSafeClamp(index: AstIndex, violations: Violation[]): void {
  const fix =
    'Import NaN-safe clamp / clamp01 from src/render/kinematicsMath.ts instead of defining an unguarded local clamp.';

  for (const relFile of index.relFiles) {
    if (!relFile.startsWith('src/render/') || !relFile.endsWith('.ts') || relFile === 'src/render/kinematicsMath.ts') {
      continue;
    }
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;

    const visit = (node: Node): void => {
      if (
        is.isFunctionDeclaration(node) &&
        node.name &&
        (node.name.text === 'clamp' || node.name.text === 'clamp01') &&
        node.body
      ) {
        const { hasFiniteGuard, looksLikeClamp } = inspectClampBody(node.body);
        if (looksLikeClamp && !hasFiniteGuard) {
          violations.push({
            rule: 'nan-safe-clamp',
            file: relFile,
            line: lineOfNode(sf, node),
            detail: 'unguarded local clamp/clamp01 implementation lacking Number.isFinite check',
            fix,
          });
        }
      } else if (
        is.isVariableDeclaration(node) &&
        is.isIdentifier(node.name) &&
        (node.name.text === 'clamp' || node.name.text === 'clamp01') &&
        node.initializer
      ) {
        const init = unwrapParens(node.initializer);
        if ((is.isArrowFunction(init) || is.isFunctionExpression(init)) && init.body) {
          const { hasFiniteGuard, looksLikeClamp } = inspectClampBody(init.body);
          if (looksLikeClamp && !hasFiniteGuard) {
            violations.push({
              rule: 'nan-safe-clamp',
              file: relFile,
              line: lineOfNode(sf, node),
              detail: 'unguarded local clamp/clamp01 implementation lacking Number.isFinite check',
              fix,
            });
          }
        }
      }
      node.forEachChild(visit);
    };
    visit(sf);
  }
}

// ---------------------------------------------------------------------------
// 4. canonical-constants (AST)
// ---------------------------------------------------------------------------
interface ConstantOwnerSpec {
  readonly canonicalFile: string;
  readonly canonicalSymbol: string;
}

const CANONICAL_CONSTANTS: Readonly<Record<string, ConstantOwnerSpec>> = {
  FLOOR_Y: {
    canonicalFile: 'shared/constants.ts',
    canonicalSymbol: 'FLOOR_Y',
  },
  CHALK_CUBE_SIZE: {
    canonicalFile: 'shared/constants.ts',
    canonicalSymbol: 'CHALK_CUBE_SIZE',
  },
  CHALK_CUBE_DIM: {
    canonicalFile: 'shared/constants.ts',
    canonicalSymbol: 'CHALK_CUBE_SIZE',
  },
  ARMCHAIR_Z: {
    canonicalFile: 'shared/smartZones.ts',
    canonicalSymbol: 'ARMCHAIR_Z',
  },
  SIDE_TABLE_XS: {
    canonicalFile: 'shared/smartZones.ts',
    canonicalSymbol: 'SIDE_TABLE_XS',
  },
  SIDE_TABLE_Z: {
    canonicalFile: 'shared/smartZones.ts',
    canonicalSymbol: 'SIDE_TABLE_Z',
  },
};

function checkCanonicalConstants(index: AstIndex, violations: Violation[]): void {
  const allowedPrefixes = ['shared/', 'server/', 'src/', 'tools/'];

  for (const relFile of index.relFiles) {
    if (relFile === 'tools/check-invariants.ts') continue;
    if (!allowedPrefixes.some((p) => relFile.startsWith(p))) continue;
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;

    const visit = (node: Node): void => {
      if (is.isVariableDeclaration(node) && node.initializer && is.isIdentifier(node.name)) {
        const name = node.name.text;
        const spec = CANONICAL_CONSTANTS[name];
        if (spec && relFile !== spec.canonicalFile) {
          violations.push({
            rule: 'canonical-constants',
            file: relFile,
            line: lineOfNode(sf, node),
            detail: `local re-declaration of ${name} outside ${spec.canonicalFile}`,
            fix: `Import ${spec.canonicalSymbol} from ${spec.canonicalFile} instead of re-declaring ${name}.`,
          });
        }
      }
      node.forEachChild(visit);
    };
    visit(sf);
  }
}

// ---------------------------------------------------------------------------
// 5. css-tokens-and-floor (CSS + AST for TS var/setProperty + HUD roomCode escaping)
// ---------------------------------------------------------------------------
const MIN_FONT_SIZE_PX = 12;
const ROOM_CODE_IDENTIFIERS = new Set(['roomCode', 'savedRoomCode']);
const ESCAPE_CALLEES = new Set(['escapeHtml', 'escapeAttr']);

const COMPARISON_OPS = new Set<SyntaxKind>([
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.LessThanToken,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.InKeyword,
  SyntaxKind.InstanceOfKeyword,
]);

function isEscapeCall(node: Node): boolean {
  if (!is.isCallExpression(node)) return false;
  const callee = unwrapParens(node.expression);
  return is.isIdentifier(callee) && ESCAPE_CALLEES.has(callee.text);
}

function findUnescapedRoomCodeInExpr(expr: Expression): string | null {
  const node = unwrapParens(expr);

  if (isEscapeCall(node)) return null;

  if (is.isIdentifier(node)) {
    return ROOM_CODE_IDENTIFIERS.has(node.text) ? node.text : null;
  }

  if (is.isPropertyAccessExpression(node)) {
    if (ROOM_CODE_IDENTIFIERS.has(node.name.text)) return node.name.text;
    return findUnescapedRoomCodeInExpr(node.expression);
  }

  if (is.isConditionalExpression(node)) {
    // Condition is a boolean test, not rendered HTML; inspect value-producing branches.
    return findUnescapedRoomCodeInExpr(node.whenTrue) ?? findUnescapedRoomCodeInExpr(node.whenFalse);
  }

  if (is.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (COMPARISON_OPS.has(op)) return null;
    if (op === SyntaxKind.AmpersandAmpersandToken) {
      // LHS is a truthiness guard; RHS is the rendered output when truthy.
      return findUnescapedRoomCodeInExpr(node.right);
    }
    return findUnescapedRoomCodeInExpr(node.left) ?? findUnescapedRoomCodeInExpr(node.right);
  }

  if (is.isPrefixUnaryExpression(node)) {
    if (node.operator === SyntaxKind.ExclamationToken) return null;
    return findUnescapedRoomCodeInExpr(node.operand);
  }

  if (is.isTemplateExpression(node)) {
    for (const span of node.templateSpans) {
      const hit = findUnescapedRoomCodeInExpr(span.expression);
      if (hit) return hit;
    }
    return null;
  }

  if (is.isAsExpression(node) || is.isSatisfiesExpression(node) || is.isNonNullExpression(node)) {
    return findUnescapedRoomCodeInExpr(node.expression);
  }

  if (is.isCallExpression(node)) {
    // Inspect both receiver (e.g. roomCode.trim()) and arguments (e.g. format(roomCode)).
    const fromCallee = findUnescapedRoomCodeInExpr(node.expression);
    if (fromCallee) return fromCallee;
    for (const arg of node.arguments) {
      const hit = findUnescapedRoomCodeInExpr(arg);
      if (hit) return hit;
    }
    return null;
  }

  let found: string | null = null;
  const fallbackWalk = (child: Node): void => {
    if (found || is.isTypeNode(child)) return;
    if (isEscapeCall(child)) return;
    if (is.isIdentifier(child) && ROOM_CODE_IDENTIFIERS.has(child.text)) {
      found = child.text;
      return;
    }
    if (is.isPropertyAccessExpression(child) && ROOM_CODE_IDENTIFIERS.has(child.name.text)) {
      found = child.name.text;
      return;
    }
    child.forEachChild(fallbackWalk);
  };
  node.forEachChild(fallbackWalk);
  return found;
}

function checkCssTokensAndFloor(index: AstIndex, violations: Violation[]): void {
  const cssFiles = walkFiles(index.rootDir, 'src/ui', (rel) => rel.endsWith('.css'));
  const tsFiles = index.relFiles.filter((rel) => rel.startsWith('src/ui/') && rel.endsWith('.ts'));
  if (cssFiles.length === 0 && tsFiles.length === 0) return;

  const declaredVars = new Set<string>();
  const rootVars = new Map<string, { file: string; line: number }>();
  const referencedVars: Array<{ name: string; file: string; line: number }> = [];

  for (const relFile of cssFiles) {
    const raw = fs.readFileSync(path.join(index.rootDir, relFile), 'utf8');
    const stripped = stripCssComments(raw);

    const rootBlockRe = /:root\b[^{]*\{/g;
    for (const rb of stripped.matchAll(rootBlockRe)) {
      const openBrace = rb.index + rb[0].length - 1;
      const block = extractBalancedBlock(stripped, openBrace);
      if (!block) continue;
      const declRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
      for (const d of block.body.matchAll(declRe)) {
        if (!rootVars.has(d[1])) {
          rootVars.set(d[1], { file: relFile, line: lineOfOffset(stripped, openBrace + 1 + d.index) });
        }
      }
    }

    const declRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
    for (const d of stripped.matchAll(declRe)) {
      declaredVars.add(d[1]);
    }

    const varRefRe = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
    for (const vr of stripped.matchAll(varRefRe)) {
      referencedVars.push({ name: vr[1], file: relFile, line: lineOfOffset(stripped, vr.index) });
    }

    const fontSizeRe = /font-size\s*:\s*([^;{}]+)/g;
    for (const fsMatch of stripped.matchAll(fontSizeRe)) {
      const value = fsMatch[1].trim();
      const pxRe = /(\d+(?:\.\d+)?)px\b/g;
      for (const pxMatch of value.matchAll(pxRe)) {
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
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;

    const isHudFile = relFile === 'src/ui/hud.ts' || relFile.startsWith('src/ui/hud/');

    const scanCssStringsInLiteral = (text: string, basePos: number): void => {
      const styleAttrRe = /style\s*=\s*["'][^"']*?(--[a-zA-Z0-9_-]+)\s*:/g;
      for (const sa of text.matchAll(styleAttrRe)) {
        inlineTsVars.add(sa[1]);
      }

      const tsVarRefRe = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
      for (const tr of text.matchAll(tsVarRefRe)) {
        usedVarNames.add(tr[1]);
        referencedVars.push({
          name: tr[1],
          file: relFile,
          line: sf.getLineAndCharacterOfPosition(basePos + tr.index).line + 1,
        });
      }
    };

    const visit = (node: Node): void => {
      // Detect el.style.setProperty('--custom-var', ...)
      if (
        is.isCallExpression(node) &&
        is.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'setProperty'
      ) {
        const firstArg = node.arguments[0];
        if (firstArg) {
          const prop = stringLiteralValue(firstArg);
          if (prop && /^--[a-zA-Z0-9_-]+$/.test(prop)) {
            inlineTsVars.add(prop);
          }
        }
      }

      // Inspect literal chunks (comments are automatically excluded by AST!)
      if (
        is.isStringLiteral(node) ||
        is.isNoSubstitutionTemplateLiteral(node) ||
        is.isTemplateHead(node) ||
        is.isTemplateMiddle(node) ||
        is.isTemplateTail(node)
      ) {
        const start = node.getStart(sf);
        const rawSlice = sf.text.slice(start, node.end);
        scanCssStringsInLiteral(rawSlice, start);
      }

      // Unescaped roomCode / savedRoomCode template interpolations in src/ui/hud.ts & src/ui/hud/*.ts
      if (isHudFile && is.isTemplateExpression(node)) {
        for (const span of node.templateSpans) {
          const hit = findUnescapedRoomCodeInExpr(span.expression);
          if (hit) {
            const snippet = sf.text.slice(span.expression.getStart(sf), span.expression.end).trim();
            violations.push({
              rule: 'css-tokens-and-floor',
              file: relFile,
              line: lineOfNode(sf, span.expression),
              detail: `unescaped roomCode/savedRoomCode interpolation: \${${snippet}}`,
              fix: 'Wrap roomCode and savedRoomCode interpolations in escapeHtml(...) in src/ui/hud.ts / src/ui/hud/*.ts.',
            });
          }
        }
      }

      node.forEachChild(visit);
    };
    visit(sf);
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
}

// ---------------------------------------------------------------------------
// 6. server-bounded-stores (AST)
// ---------------------------------------------------------------------------
interface AstFileSummary {
  readonly identifiers: ReadonlySet<string>;
  readonly methodCalls: ReadonlySet<string>;
  readonly classNames: ReadonlySet<string>;
}

function summarizeAstFile(sf: SourceFile): AstFileSummary {
  const identifiers = new Set<string>();
  const methodCalls = new Set<string>();
  const classNames = new Set<string>();

  const visit = (node: Node): void => {
    if (is.isIdentifier(node)) {
      identifiers.add(node.text);
    } else if (is.isClassDeclaration(node) && node.name) {
      classNames.add(node.name.text);
    } else if (is.isCallExpression(node)) {
      const callee = unwrapParens(node.expression);
      if (is.isIdentifier(callee)) {
        methodCalls.add(callee.text);
      } else if (is.isPropertyAccessExpression(callee)) {
        const recv = unwrapParens(callee.expression);
        if (is.isIdentifier(recv)) {
          methodCalls.add(`${recv.text}.${callee.name.text}`);
        } else if (is.isPropertyAccessExpression(recv)) {
          methodCalls.add(`${recv.name.text}.${callee.name.text}`);
        }
      }
    }
    node.forEachChild(visit);
  };
  visit(sf);
  return { identifiers, methodCalls, classNames };
}

interface BoundedStoreSpec {
  readonly file: string;
  readonly name: string;
  readonly kind: 'Map' | 'Set';
  readonly invariantCheck: (summary: AstFileSummary) => string | null;
}

const SERVER_BOUNDED_STORES: readonly BoundedStoreSpec[] = [
  {
    file: 'server/index.ts',
    name: 'httpEtiquetteLimiter',
    kind: 'Map',
    invariantCheck: (s) => {
      if (!s.identifiers.has('MAX_ETIQUETTE_LIMITER_ENTRIES')) {
        return 'httpEtiquetteLimiter missing MAX_ETIQUETTE_LIMITER_ENTRIES entry cap';
      }
      if (!s.methodCalls.has('sweepRegistry.register') || !s.methodCalls.has('pruneHttpEtiquetteLimiter')) {
        return 'httpEtiquetteLimiter missing sweepRegistry.register / pruneHttpEtiquetteLimiter sweep hook';
      }
      return null;
    },
  },
  {
    file: 'server/index.ts',
    name: 'files',
    kind: 'Map',
    invariantCheck: (s) => (s.identifiers.has('distDir') ? null : 'static asset cache missing distDir scope'),
  },
  {
    file: 'server/lobby.ts',
    name: 'SPECTATOR_SILENT_MSGS',
    kind: 'Set',
    invariantCheck: (s) =>
      s.identifiers.has('ReadonlySet') ? null : 'SPECTATOR_SILENT_MSGS must be a fixed ReadonlySet',
  },
  {
    file: 'server/lobby.ts',
    name: 'rooms',
    kind: 'Map',
    invariantCheck: (s) => (s.identifiers.has('MAX_ROOMS') ? null : 'Lobby.rooms missing MAX_ROOMS cap'),
  },
  {
    file: 'server/lobby.ts',
    name: 'where',
    kind: 'Map',
    invariantCheck: (s) =>
      s.identifiers.has('MAX_ROOMS') && s.identifiers.has('MAX_SPECTATORS')
        ? null
        : 'Lobby.where missing MAX_ROOMS/MAX_SPECTATORS cap',
  },
  {
    file: 'server/lobby.ts',
    name: 'spectators',
    kind: 'Map',
    invariantCheck: (s) => (s.identifiers.has('MAX_SPECTATORS') ? null : 'Room.spectators missing MAX_SPECTATORS cap'),
  },
  {
    file: 'server/lobby.ts',
    name: 'recordedFrames',
    kind: 'Set',
    invariantCheck: (s) =>
      s.methodCalls.has('recordedFrames.clear') ? null : 'Room.recordedFrames missing clear() lifecycle reset',
  },
  {
    file: 'server/lobby.ts',
    name: 'recordedMatches',
    kind: 'Set',
    invariantCheck: (s) =>
      s.methodCalls.has('recordedMatches.clear') ? null : 'Room.recordedMatches missing clear() lifecycle reset',
  },
  {
    file: 'server/store.ts',
    name: 'profiles',
    kind: 'Map',
    invariantCheck: (s) =>
      s.classNames.has('ProfileStore') ? null : 'ProfileStore.profiles missing ProfileStore owner',
  },
];

function extractAstStoreBindingName(ancestors: readonly Node[]): string | null {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const parent = ancestors[i];
    if (is.isParenthesizedExpression(parent) || is.isAsExpression(parent) || is.isSatisfiesExpression(parent)) {
      continue;
    }
    if (is.isVariableDeclaration(parent) && is.isIdentifier(parent.name)) {
      return parent.name.text;
    }
    if (is.isPropertyDeclaration(parent)) {
      return propertyNameText(parent.name);
    }
    if (is.isPropertyAssignment(parent)) {
      return propertyNameText(parent.name);
    }
    if (is.isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.EqualsToken) {
      const lhs = unwrapParens(parent.left);
      if (is.isIdentifier(lhs)) return lhs.text;
      if (is.isPropertyAccessExpression(lhs)) return lhs.name.text;
    }
    break;
  }
  return null;
}

function checkServerBoundedStores(index: AstIndex, violations: Violation[]): void {
  const fix =
    'Use SweepableRateLimiter / SweepRegistry in server/rateLimiter.ts (or register an explicitly bounded store with cap + sweep in tools/check-invariants.ts).';

  for (const relFile of index.relFiles) {
    if (!relFile.startsWith('server/') || !relFile.endsWith('.ts') || relFile === 'server/rateLimiter.ts') continue;
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;

    let summary: AstFileSummary | null = null;
    const ancestors: Node[] = [];

    const visit = (node: Node): void => {
      if (is.isNewExpression(node)) {
        const callee = unwrapParens(node.expression);
        let kind: 'Map' | 'Set' | null = null;
        if (is.isIdentifier(callee) && (callee.text === 'Map' || callee.text === 'Set')) {
          kind = callee.text;
        } else if (
          is.isPropertyAccessExpression(callee) &&
          identifierText(callee.expression) === 'globalThis' &&
          (callee.name.text === 'Map' || callee.name.text === 'Set')
        ) {
          kind = callee.name.text;
        }
        if (kind) {
          const name = extractAstStoreBindingName(ancestors) ?? '<anonymous>';
          const spec = SERVER_BOUNDED_STORES.find(
            (entry) => entry.file === relFile && entry.name === name && entry.kind === kind,
          );
          if (!spec) {
            violations.push({
              rule: 'server-bounded-stores',
              file: relFile,
              line: lineOfNode(sf, node),
              detail: `unmanaged server store "${name} = new ${kind}(...)" without registered cap/sweep`,
              fix,
            });
          } else {
            summary ??= summarizeAstFile(sf);
            const err = spec.invariantCheck(summary);
            if (err) {
              violations.push({
                rule: 'server-bounded-stores',
                file: relFile,
                line: lineOfNode(sf, node),
                detail: err,
                fix,
              });
            }
          }
        }
      }

      ancestors.push(node);
      node.forEachChild(visit);
      ancestors.pop();
    };
    visit(sf);
  }
}

// ---------------------------------------------------------------------------
// 7. test-hygiene (AST)
// ---------------------------------------------------------------------------
function containsSetTimeoutCall(node: Node): boolean {
  let found = false;
  const walk = (n: Node): void => {
    if (found || is.isTypeNode(n)) return;
    if (is.isCallExpression(n)) {
      const callee = unwrapParens(n.expression);
      if (is.isIdentifier(callee) && callee.text === 'setTimeout') {
        found = true;
        return;
      }
      if (
        is.isPropertyAccessExpression(callee) &&
        identifierText(callee.expression) === 'globalThis' &&
        callee.name.text === 'setTimeout'
      ) {
        found = true;
        return;
      }
    }
    n.forEachChild(walk);
  };
  walk(node);
  return found;
}

function objectHasSeedProp(node: Node): boolean {
  let found = false;
  const walk = (n: Node): void => {
    if (found || is.isTypeNode(n)) return;
    if (is.isObjectLiteralExpression(n)) {
      for (const prop of n.properties) {
        if (is.isPropertyAssignment(prop) || is.isMethodDeclaration(prop)) {
          const key = propertyNameText(prop.name);
          if (key === 'aiRand' || key === 'rng') {
            found = true;
            return;
          }
        } else if (is.isShorthandPropertyAssignment(prop)) {
          const key = propertyNameText(prop.name);
          if (key === 'aiRand' || key === 'rng') {
            found = true;
            return;
          }
        }
      }
    }
    n.forEachChild(walk);
  };
  walk(node);
  return found;
}

function checkTestHygiene(index: AstIndex, violations: Violation[]): void {
  for (const relFile of index.relFiles) {
    if (!relFile.startsWith('tests/') || !relFile.endsWith('.test.ts')) continue;
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;

    const visit = (node: Node): void => {
      if (is.isNewExpression(node)) {
        const callee = unwrapParens(node.expression);

        // (a) raw Promise + setTimeout wall-clock sleeps
        if (is.isIdentifier(callee) && callee.text === 'Promise' && node.arguments && node.arguments.length >= 1) {
          const executor = unwrapParens(node.arguments[0]);
          if (
            (is.isArrowFunction(executor) || is.isFunctionExpression(executor)) &&
            containsSetTimeoutCall(executor.body)
          ) {
            violations.push({
              rule: 'test-hygiene',
              file: relFile,
              line: lineOfNode(sf, node),
              detail: is.isArrowFunction(executor)
                ? 'raw Promise(setTimeout) wall-clock sleep in unit test'
                : 'raw Promise(function ... setTimeout) wall-clock sleep in unit test',
              fix: 'Use deterministic fake timers via t.mock.timers.enable(...) instead of real setTimeout sleeps.',
            });
          }
        }

        // (b) new LocalSession('ai', ...) missing aiRand / rng
        if (is.isIdentifier(callee) && callee.text === 'LocalSession' && node.arguments && node.arguments.length >= 1) {
          const firstArg = stringLiteralValue(node.arguments[0]);
          if (firstArg === 'ai') {
            const hasSeed = node.arguments.slice(1).some((arg) => objectHasSeedProp(arg));
            if (!hasSeed) {
              violations.push({
                rule: 'test-hygiene',
                file: relFile,
                line: lineOfNode(sf, node),
                detail: "new LocalSession('ai', ...) omits deterministic aiRand/rng seed",
                fix: 'Pass aiRand or rng (e.g., makeSeededRng(...) from tests/helpers.ts) in LocalSession options.',
              });
            }
          }
        }
      }

      // (c) `as unknown as { ... }` private-field poking casts
      if (is.isAsExpression(node) && is.isTypeLiteralNode(node.type)) {
        const inner = unwrapParens(node.expression);
        if (is.isAsExpression(inner) && inner.type.kind === SyntaxKind.UnknownKeyword) {
          violations.push({
            rule: 'test-hygiene',
            file: relFile,
            line: lineOfNode(sf, inner),
            detail: "private-field poking cast 'as unknown as {'",
            fix: 'Use constructor DI seams (e.g., LobbyHooks.createMatch) or typed port interfaces instead of private-field casts.',
          });
        }
      }

      node.forEachChild(visit);
    };
    visit(sf);
  }
}

// ---------------------------------------------------------------------------
// 8. no-mesh-bone-rotate (AST)
// ---------------------------------------------------------------------------
const BONE_ROTATE_METHODS = new Set(['rotateX', 'rotateY', 'rotateZ']);
const BONE_IDENT_RE =
  /^(?:boneNodes|bones|bone|joints|joint|(?:left|right)(?:Shoulder|UpperArm|LowerArm|Arm|Forearm|Hand|Wrist|UpperLeg|LowerLeg|Leg|Foot|Thigh|Shin)|(?:hips|spine|chest|neck|head|pelvis|torso|upperArm|lowerArm|forearm|wrist)(?:Node|Bone|Group)?)$/;

function receiverReferencesBone(expr: Expression): boolean {
  let cur: Expression = unwrapParens(expr);
  while (true) {
    if (is.isIdentifier(cur)) {
      return BONE_IDENT_RE.test(cur.text);
    }
    if (is.isPropertyAccessExpression(cur)) {
      if (BONE_IDENT_RE.test(cur.name.text)) return true;
      cur = unwrapParens(cur.expression);
      continue;
    }
    if (is.isElementAccessExpression(cur)) {
      cur = unwrapParens(cur.expression);
      continue;
    }
    if (is.isNonNullExpression(cur) || is.isAsExpression(cur)) {
      cur = unwrapParens(cur.expression);
      continue;
    }
    return false;
  }
}

function checkNoMeshBoneRotate(index: AstIndex, violations: Violation[]): void {
  const fix =
    'Compute bone/limb rotations inside src/render/*Kinematics.ts instead of calling .rotateX/.rotateY/.rotateZ on bone nodes in *Mesh.ts.';

  for (const relFile of index.relFiles) {
    if (!relFile.startsWith('src/render/') || !relFile.endsWith('Mesh.ts')) continue;
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;

    const visit = (node: Node): void => {
      if (is.isCallExpression(node)) {
        const callee = unwrapParens(node.expression);
        if (is.isPropertyAccessExpression(callee) && BONE_ROTATE_METHODS.has(callee.name.text)) {
          if (receiverReferencesBone(callee.expression)) {
            const snippet = sf.text.slice(callee.getStart(sf), callee.end).trim();
            violations.push({
              rule: 'no-mesh-bone-rotate',
              file: relFile,
              line: lineOfNode(sf, callee),
              detail: `imperative bone rotation "${snippet}(" inside mesh view`,
              fix,
            });
          }
        }
      }
      node.forEachChild(visit);
    };
    visit(sf);
  }
}

// ---------------------------------------------------------------------------
// 9. import-boundaries (AST import/export graph analysis)
// ---------------------------------------------------------------------------
interface ModuleEdge {
  readonly from: string;
  readonly to: string;
  readonly line: number;
  readonly isTypeOnly: boolean;
}

function extractRelativeEdges(rootDir: string, relFile: string, sf: SourceFile): ModuleEdge[] {
  const fileAbs = path.join(rootDir, relFile);
  const edges: ModuleEdge[] = [];

  const pushEdge = (specifier: string, node: Node, isTypeOnly: boolean): void => {
    if (!specifier.startsWith('.')) return;
    const targetAbs = path.resolve(path.dirname(fileAbs), specifier);
    const toRel = toPosix(path.relative(rootDir, targetAbs));
    edges.push({
      from: relFile,
      to: toRel,
      line: lineOfNode(sf, node),
      isTypeOnly,
    });
  };

  const visit = (node: Node): void => {
    if (is.isImportDeclaration(node) && is.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const isTypeOnly =
        clause?.phaseModifier === SyntaxKind.TypeKeyword ||
        (Boolean(clause) &&
          !clause!.name &&
          Boolean(clause!.namedBindings) &&
          is.isNamedImports(clause!.namedBindings!) &&
          clause!.namedBindings!.elements.length > 0 &&
          clause!.namedBindings!.elements.every((el) => el.isTypeOnly));
      pushEdge(node.moduleSpecifier.text, node, isTypeOnly);
    } else if (is.isExportDeclaration(node) && node.moduleSpecifier && is.isStringLiteral(node.moduleSpecifier)) {
      const ec = node.exportClause;
      const isTypeOnly =
        node.isTypeOnly ||
        (Boolean(ec) && is.isNamedExports(ec!) && ec!.elements.length > 0 && ec!.elements.every((el) => el.isTypeOnly));
      pushEdge(node.moduleSpecifier.text, node, isTypeOnly);
    } else if (
      is.isCallExpression(node) &&
      node.expression.kind === SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      is.isStringLiteral(node.arguments[0])
    ) {
      pushEdge(node.arguments[0].text, node, false);
    } else if (
      is.isImportTypeNode(node) &&
      is.isLiteralTypeNode(node.argument) &&
      is.isStringLiteral(node.argument.literal)
    ) {
      pushEdge(node.argument.literal.text, node, true);
    }
    node.forEachChild(visit);
  };

  visit(sf);
  return edges;
}

function canonicalCycleKey(cycle: readonly string[]): string {
  // cycle is [a, b, ..., a] -> normalize loop nodes [a, b, ...] to lexicographically smallest rotation
  const nodes = cycle.slice(0, -1);
  let minIdx = 0;
  for (let i = 1; i < nodes.length; i++) {
    if (nodes[i] < nodes[minIdx]) minIdx = i;
  }
  const rotated = [...nodes.slice(minIdx), ...nodes.slice(0, minIdx)];
  return rotated.join(' -> ');
}

function detectGraphCycles(edges: readonly ModuleEdge[]): Array<{ cycle: readonly string[]; firstEdge: ModuleEdge }> {
  const adj = new Map<string, Map<string, ModuleEdge>>();
  for (const e of edges) {
    let neighbors = adj.get(e.from);
    if (!neighbors) {
      neighbors = new Map<string, ModuleEdge>();
      adj.set(e.from, neighbors);
    }
    if (!neighbors.has(e.to)) {
      neighbors.set(e.to, e);
    }
  }

  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];
  const edgeStack: ModuleEdge[] = [];
  const seenKeys = new Set<string>();
  const found: Array<{ cycle: readonly string[]; firstEdge: ModuleEdge }> = [];

  const dfs = (u: string): void => {
    state.set(u, 1);
    stack.push(u);
    const neighbors = adj.get(u);
    if (neighbors) {
      const targets = [...neighbors.keys()].sort();
      for (const v of targets) {
        const edge = neighbors.get(v)!;
        const st = state.get(v) ?? 0;
        if (st === 1) {
          const idx = stack.indexOf(v);
          const cycle = [...stack.slice(idx), v];
          const key = canonicalCycleKey(cycle);
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            found.push({ cycle, firstEdge: idx < edgeStack.length ? edgeStack[idx] : edge });
          }
        } else if (st === 0) {
          edgeStack.push(edge);
          dfs(v);
          edgeStack.pop();
        }
      }
    }
    stack.pop();
    state.set(u, 2);
  };

  for (const node of [...adj.keys()].sort()) {
    if ((state.get(node) ?? 0) === 0) dfs(node);
  }
  return found;
}

function checkImportBoundaries(index: AstIndex, violations: Violation[]): void {
  const appFiles = index.relFiles.filter(
    (rel) => (rel.startsWith('shared/') || rel.startsWith('server/') || rel.startsWith('src/')) && rel.endsWith('.ts'),
  );
  const allEdges: ModuleEdge[] = [];

  for (const relFile of appFiles) {
    const sf = index.sourceFiles.get(relFile);
    if (!sf) continue;
    allEdges.push(...extractRelativeEdges(index.rootDir, relFile, sf));
  }

  // Layer boundary checks
  for (const edge of allEdges) {
    const kindLabel = edge.isTypeOnly ? 'type-only import' : 'runtime import';

    if (edge.from.startsWith('shared/') && (edge.to.startsWith('server/') || edge.to.startsWith('src/'))) {
      violations.push({
        rule: 'import-boundaries',
        file: edge.from,
        line: edge.line,
        detail: `shared/ module cannot have ${kindLabel} to ${edge.to}`,
        fix: 'Move shared domain logic or types into shared/ so shared/ remains a pure, environment-agnostic base layer.',
      });
    } else if (edge.from.startsWith('server/') && edge.to.startsWith('src/')) {
      violations.push({
        rule: 'import-boundaries',
        file: edge.from,
        line: edge.line,
        detail: `server/ module cannot have ${kindLabel} to ${edge.to}`,
        fix: 'Extract shared logic/contracts into shared/ rather than importing client code from server/.',
      });
    } else if (
      edge.from.startsWith('src/render/') &&
      (edge.to.startsWith('src/game/') || edge.to.startsWith('src/ui/'))
    ) {
      violations.push({
        rule: 'import-boundaries',
        file: edge.from,
        line: edge.line,
        detail: `src/render/ module cannot have ${kindLabel} to ${edge.to}`,
        fix: 'Move pure contracts/geometry into shared/ (e.g. shared/renderTypes.ts, shared/smartZones.ts, shared/bridge.ts) so src/render/ depends only on shared/ and src/render/.',
      });
    } else if (edge.from.startsWith('src/ui/') && edge.to.startsWith('src/render/')) {
      violations.push({
        rule: 'import-boundaries',
        file: edge.from,
        line: edge.line,
        detail: `src/ui/ module cannot have ${kindLabel} to ${edge.to}`,
        fix: 'Import shared render types (e.g. QualityName, MaterialTier) from shared/renderTypes.ts instead of src/render/.',
      });
    }
  }

  // Zero runtime circular dependencies across shared/, server/, src/
  const runtimeEdges = allEdges.filter((e) => !e.isTypeOnly && e.to.endsWith('.ts'));
  for (const { cycle, firstEdge } of detectGraphCycles(runtimeEdges)) {
    violations.push({
      rule: 'import-boundaries',
      file: firstEdge.from,
      line: firstEdge.line,
      detail: `runtime circular dependency: ${cycle.join(' -> ')}`,
      fix: 'Break the runtime import cycle by extracting shared types/constants into a leaf module.',
    });
  }

  // Zero circular dependencies (including type-only) inside shared/
  const sharedAllEdges = allEdges.filter(
    (e) => e.from.startsWith('shared/') && e.to.startsWith('shared/') && e.to.endsWith('.ts'),
  );
  const runtimeSharedKeys = new Set(
    detectGraphCycles(runtimeEdges.filter((e) => e.from.startsWith('shared/') && e.to.startsWith('shared/'))).map((c) =>
      canonicalCycleKey(c.cycle),
    ),
  );
  for (const { cycle, firstEdge } of detectGraphCycles(sharedAllEdges)) {
    if (runtimeSharedKeys.has(canonicalCycleKey(cycle))) continue;
    violations.push({
      rule: 'import-boundaries',
      file: firstEdge.from,
      line: firstEdge.line,
      detail: `circular dependency inside shared/: ${cycle.join(' -> ')}`,
      fix: 'Extract shared leaf types into a dedicated module under shared/ so shared/ stays strictly acyclic.',
    });
  }
}

// ---------------------------------------------------------------------------
// CLI entrypoint
// ---------------------------------------------------------------------------
const TOTAL_CHECKS = 9;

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
  withAstIndex(rootDir, (index) => {
    checkSimDeterminism(index, violations);
    checkShaderComposer(index, violations);
    checkNanSafeClamp(index, violations);
    checkCanonicalConstants(index, violations);
    checkCssTokensAndFloor(index, violations);
    checkServerBoundedStores(index, violations);
    checkTestHygiene(index, violations);
    checkNoMeshBoneRotate(index, violations);
    checkImportBoundaries(index, violations);
  });

  if (violations.length === 0) {
    console.log(`INVARIANTS PASSED (${TOTAL_CHECKS}/${TOTAL_CHECKS} checks, root=${rootDir})`);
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
