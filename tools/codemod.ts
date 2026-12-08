import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SyntaxKind, type Node, type SourceFile, type StringLiteral } from 'typescript/unstable/ast';
import * as is from 'typescript/unstable/ast/is';
import { API } from 'typescript/unstable/sync';

export interface RewriteImportOptions {
  readonly rootDir: string;
  readonly from: string;
  readonly to: string;
  readonly dryRun?: boolean;
  readonly scope?: readonly string[];
  readonly symbols?: readonly string[];
}

export interface FileRewriteSummary {
  readonly file: string;
  readonly edits: number;
}

export interface RewriteImportResult {
  readonly filesScanned: number;
  readonly filesChanged: number;
  readonly totalEdits: number;
  readonly changes: readonly FileRewriteSummary[];
}

interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'data', '.asset-cache']);

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

function normalizeRepoPath(p: string): string {
  return toPosix(p).replace(/^\.\//, '');
}

function collectSourceFiles(rootDir: string, scopes?: readonly string[]): string[] {
  const roots =
    scopes && scopes.length > 0
      ? scopes.map((s) => path.resolve(rootDir, s)).filter((p) => fs.existsSync(p))
      : [rootDir];
  const seen = new Set<string>();
  const results: string[] = [];

  for (const start of roots) {
    const stat = fs.statSync(start);
    if (stat.isFile()) {
      if ((start.endsWith('.ts') || start.endsWith('.mjs')) && !seen.has(start)) {
        seen.add(start);
        results.push(start);
      }
      continue;
    }
    const stack: string[] = [start];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          stack.push(path.join(dir, entry.name));
        } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.mjs'))) {
          const full = path.join(dir, entry.name);
          if (!seen.has(full)) {
            seen.add(full);
            results.push(full);
          }
        }
      }
    }
  }

  results.sort();
  return results;
}

function computeRelativeSpecifier(fromFileAbs: string, toTargetAbs: string): string {
  let rel = toPosix(path.relative(path.dirname(fromFileAbs), toTargetAbs));
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

function detectQuote(sf: SourceFile, lit: StringLiteral): string {
  const raw = sf.text.slice(lit.getStart(sf), lit.end);
  return raw.startsWith('"') ? '"' : "'";
}

function resolveRelativeTarget(fromFileAbs: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  return path.resolve(path.dirname(fromFileAbs), specifier);
}

function replaceLiteralEdit(sf: SourceFile, lit: StringLiteral, newSpecifier: string): TextEdit {
  const quote = detectQuote(sf, lit);
  return {
    start: lit.getStart(sf),
    end: lit.end,
    replacement: `${quote}${newSpecifier}${quote}`,
  };
}

function formatNamedSpecifier(name: string, propertyName: string | undefined, isTypeOnly: boolean): string {
  const typePrefix = isTypeOnly ? 'type ' : '';
  return propertyName ? `${typePrefix}${propertyName} as ${name}` : `${typePrefix}${name}`;
}

function rewriteSourceFile(
  sf: SourceFile,
  fileAbs: string,
  fromAbs: string,
  toAbs: string,
  symbolFilter: ReadonlySet<string> | null,
): TextEdit[] {
  const edits: TextEdit[] = [];
  const newSpec = computeRelativeSpecifier(fileAbs, toAbs);

  const visit = (node: Node): void => {
    if (is.isImportDeclaration(node) && is.isStringLiteral(node.moduleSpecifier)) {
      const resolved = resolveRelativeTarget(fileAbs, node.moduleSpecifier.text);
      if (resolved === fromAbs) {
        if (!symbolFilter) {
          edits.push(replaceLiteralEdit(sf, node.moduleSpecifier, newSpec));
          return;
        }
        const clause = node.importClause;
        if (clause && !clause.name && clause.namedBindings && is.isNamedImports(clause.namedBindings)) {
          const elements = clause.namedBindings.elements;
          const matched: (typeof elements)[number][] = [];
          const kept: (typeof elements)[number][] = [];
          for (const el of elements) {
            const exportedName = (el.propertyName ?? el.name).text;
            if (symbolFilter.has(exportedName)) matched.push(el);
            else kept.push(el);
          }
          if (matched.length === elements.length && matched.length > 0) {
            edits.push(replaceLiteralEdit(sf, node.moduleSpecifier, newSpec));
            return;
          }
          if (matched.length > 0 && kept.length > 0) {
            const quote = detectQuote(sf, node.moduleSpecifier);
            const rawStmt = sf.text.slice(node.getStart(sf), node.end);
            const semi = rawStmt.endsWith(';') ? ';' : '';
            const typeKw = clause.phaseModifier === SyntaxKind.TypeKeyword ? 'type ' : '';
            const keptText = kept
              .map((el) => formatNamedSpecifier(el.name.text, el.propertyName?.text, el.isTypeOnly))
              .join(', ');
            const matchedText = matched
              .map((el) => formatNamedSpecifier(el.name.text, el.propertyName?.text, el.isTypeOnly))
              .join(', ');
            const oldSpec = node.moduleSpecifier.text;
            edits.push({
              start: node.getStart(sf),
              end: node.end,
              replacement:
                `import ${typeKw}{ ${keptText} } from ${quote}${oldSpec}${quote}${semi}\n` +
                `import ${typeKw}{ ${matchedText} } from ${quote}${newSpec}${quote}${semi}`,
            });
            return;
          }
        }
      }
    } else if (is.isExportDeclaration(node) && node.moduleSpecifier && is.isStringLiteral(node.moduleSpecifier)) {
      const resolved = resolveRelativeTarget(fileAbs, node.moduleSpecifier.text);
      if (resolved === fromAbs) {
        if (!symbolFilter) {
          edits.push(replaceLiteralEdit(sf, node.moduleSpecifier, newSpec));
          return;
        }
        if (node.exportClause && is.isNamedExports(node.exportClause)) {
          const elements = node.exportClause.elements;
          const matched: (typeof elements)[number][] = [];
          const kept: (typeof elements)[number][] = [];
          for (const el of elements) {
            const exportedName = (el.propertyName ?? el.name).text;
            if (symbolFilter.has(exportedName)) matched.push(el);
            else kept.push(el);
          }
          if (matched.length === elements.length && matched.length > 0) {
            edits.push(replaceLiteralEdit(sf, node.moduleSpecifier, newSpec));
            return;
          }
          if (matched.length > 0 && kept.length > 0) {
            const quote = detectQuote(sf, node.moduleSpecifier);
            const rawStmt = sf.text.slice(node.getStart(sf), node.end);
            const semi = rawStmt.endsWith(';') ? ';' : '';
            const typeKw = node.isTypeOnly ? 'type ' : '';
            const keptText = kept
              .map((el) => formatNamedSpecifier(el.name.text, el.propertyName?.text, el.isTypeOnly))
              .join(', ');
            const matchedText = matched
              .map((el) => formatNamedSpecifier(el.name.text, el.propertyName?.text, el.isTypeOnly))
              .join(', ');
            const oldSpec = node.moduleSpecifier.text;
            edits.push({
              start: node.getStart(sf),
              end: node.end,
              replacement:
                `export ${typeKw}{ ${keptText} } from ${quote}${oldSpec}${quote}${semi}\n` +
                `export ${typeKw}{ ${matchedText} } from ${quote}${newSpec}${quote}${semi}`,
            });
            return;
          }
        }
      }
    } else if (
      !symbolFilter &&
      is.isCallExpression(node) &&
      node.expression.kind === SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      is.isStringLiteral(node.arguments[0])
    ) {
      const lit = node.arguments[0];
      const resolved = resolveRelativeTarget(fileAbs, lit.text);
      if (resolved === fromAbs) {
        edits.push(replaceLiteralEdit(sf, lit, newSpec));
        return;
      }
    }
    node.forEachChild(visit);
  };

  visit(sf);
  return edits;
}

function applyEdits(src: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = src;
  for (const e of sorted) {
    out = out.slice(0, e.start) + e.replacement + out.slice(e.end);
  }
  return out;
}

export function rewriteImports(options: RewriteImportOptions): RewriteImportResult {
  const rootDir = fs.realpathSync(path.resolve(options.rootDir));
  const fromAbs = path.resolve(rootDir, normalizeRepoPath(options.from));
  const toAbs = path.resolve(rootDir, normalizeRepoPath(options.to));
  const symbolFilter =
    options.symbols && options.symbols.length > 0
      ? new Set(options.symbols.map((s) => s.trim()).filter(Boolean))
      : null;

  const files = collectSourceFiles(rootDir, options.scope);
  if (files.length === 0) {
    return { filesScanned: 0, filesChanged: 0, totalEdits: 0, changes: [] };
  }

  const changes: FileRewriteSummary[] = [];
  let totalEdits = 0;

  const api = new API({ cwd: rootDir });
  try {
    const snap = api.updateSnapshot({ openFiles: files });
    for (const fileAbs of files) {
      if (fileAbs === fromAbs) continue;
      const proj = snap.getDefaultProjectForFile(fileAbs);
      const sf = proj?.program.getSourceFile(fileAbs);
      if (!sf) continue;
      const edits = rewriteSourceFile(sf, fileAbs, fromAbs, toAbs, symbolFilter);
      if (edits.length === 0) continue;
      const updated = applyEdits(sf.text, edits);
      if (updated === sf.text) continue;
      if (!options.dryRun) {
        fs.writeFileSync(fileAbs, updated, 'utf8');
      }
      changes.push({ file: toPosix(path.relative(rootDir, fileAbs)), edits: edits.length });
      totalEdits += edits.length;
    }
  } finally {
    api.close();
  }

  return {
    filesScanned: files.length,
    filesChanged: changes.length,
    totalEdits,
    changes,
  };
}

function printUsage(): void {
  console.error(
    'Usage: node tools/codemod.ts rewrite-import --from <repo-rel-path> --to <repo-rel-path> [--scope <dir>] [--symbols <a,b>] [--dry-run] [--root <dir>]',
  );
}

function runCli(argv: readonly string[]): void {
  const [cmd, ...rest] = argv;
  if (cmd !== 'rewrite-import') {
    printUsage();
    process.exit(2);
  }

  let from = '';
  let to = '';
  let rootDir = path.resolve(import.meta.dirname, '..');
  let dryRun = false;
  const scope: string[] = [];
  const symbols: string[] = [];

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--from' && rest[i + 1]) {
      from = rest[++i];
    } else if (arg.startsWith('--from=')) {
      from = arg.slice('--from='.length);
    } else if (arg === '--to' && rest[i + 1]) {
      to = rest[++i];
    } else if (arg.startsWith('--to=')) {
      to = arg.slice('--to='.length);
    } else if (arg === '--root' && rest[i + 1]) {
      rootDir = path.resolve(rest[++i]);
    } else if (arg.startsWith('--root=')) {
      rootDir = path.resolve(arg.slice('--root='.length));
    } else if (arg === '--scope' && rest[i + 1]) {
      scope.push(rest[++i]);
    } else if (arg.startsWith('--scope=')) {
      scope.push(arg.slice('--scope='.length));
    } else if (arg === '--symbols' && rest[i + 1]) {
      symbols.push(...rest[++i].split(','));
    } else if (arg.startsWith('--symbols=')) {
      symbols.push(...arg.slice('--symbols='.length).split(','));
    } else {
      console.error(`Unknown argument: ${arg}`);
      printUsage();
      process.exit(2);
    }
  }

  if (!from || !to) {
    printUsage();
    process.exit(2);
  }

  const res = rewriteImports({
    rootDir,
    from,
    to,
    dryRun,
    scope: scope.length > 0 ? scope : undefined,
    symbols: symbols.length > 0 ? symbols : undefined,
  });

  const mode = dryRun ? 'DRY-RUN' : 'APPLIED';
  console.log(
    `CODEMOD ${mode}: ${from} -> ${to} (${res.filesChanged} file(s), ${res.totalEdits} edit(s), scanned ${res.filesScanned})`,
  );
  for (const ch of res.changes) {
    console.log(`  ${ch.file} (${ch.edits})`);
  }
}

const isDirectEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectEntry) {
  runCli(process.argv.slice(2));
}
