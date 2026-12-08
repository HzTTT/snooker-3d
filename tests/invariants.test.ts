import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { rewriteImports } from '../tools/codemod.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CHECK_SCRIPT = path.join(REPO_ROOT, 'tools', 'check-invariants.ts');
const CODEMOD_SCRIPT = path.join(REPO_ROOT, 'tools', 'codemod.ts');

function withTempFixture(files: Record<string, string>, fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snooker-invariants-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    }
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runCheckInvariants(rootDir: string): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CHECK_SCRIPT, '--root', rootDir], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: e.status ?? 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
    };
  }
}

test('check-invariants passes (9/9) on a clean mini-repo fixture', () => {
  withTempFixture(
    {
      'shared/constants.ts': 'export const FLOOR_Y = -0.85;\n',
      'shared/smartZones.ts': 'export const ARMCHAIR_Z = 2.4;\n',
      'shared/physics.ts':
        '// Math.sin(1) in comment is ignored\nexport function norm(x: number, y: number): number { return Math.sqrt(x * x + y * y); }\n',
      'shared/replay.ts': 'export function absScore(v: number): number { return Math.abs(v); }\n',
      'shared/branded.ts':
        'export function isValidSeat(n: number): boolean { return Number.isInteger(n) && n >= 0; }\n',
      'shared/renderTypes.ts': "export type QualityName = 'low' | 'high';\n",
      'src/render/demoMesh.ts':
        "import type { QualityName } from '../../shared/renderTypes.ts';\nexport const q: QualityName = 'high';\n",
      'src/ui/styles.css': ':root { --fs-xs: 12px; }\n.tag { font-size: var(--fs-xs); }\n',
      'src/ui/hud/menuView.ts':
        "import type { QualityName } from '../../../shared/renderTypes.ts';\nconst escapeHtml = (s: string) => s;\nexport function render(st: { roomCode: string; q: QualityName }): string {\n  return `<div>$" +
        "{st.roomCode ? escapeHtml(st.roomCode) : ''}</div>`;\n}\n",
      'server/rateLimiter.ts': 'export class Sweepable { readonly entries = new Map<string, number>(); }\n',
    },
    (dir) => {
      const res = runCheckInvariants(dir);
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /INVARIANTS PASSED \(9\/9 checks/);
    },
  );
});

test('sim-determinism AST catches aliased, destructured, bracket, nested, exponent, Date.now, and buildTableGeometry violations', () => {
  withTempFixture(
    {
      'shared/replay.ts': [
        '// Math.sin(0) and Date.now() in comments must be ignored',
        'const text = "Math.cos(1) ** 2";',
        'const M = Math;',
        'const { atan2: angle } = M;',
        'const D = Date;',
        'export function bad(x: number): number {',
        '  const a = Math.sqrt(x);',
        "  const b = Math.abs(M.cos(x) + M['hypot'](x, 1));",
        '  const c = x ** 2;',
        '  const t = D.now();',
        '  return a + b + c + angle(x, 1) + t + text.length;',
        '}',
      ].join('\n'),
      'shared/table.ts': [
        'export function outsideHelper(a: number): number { return Math.sin(a); }',
        'export function buildTableGeometry(x: number): number {',
        '  const inner = () => globalThis.Math.sin(x);',
        '  return inner();',
        '}',
      ].join('\n'),
    },
    (dir) => {
      const res = runCheckInvariants(dir);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /\[sim-determinism\] shared\/replay\.ts:4 .*Math\.atan2/);
      assert.match(res.stderr, /\[sim-determinism\] shared\/replay\.ts:8 .*Math\.cos/);
      assert.match(res.stderr, /\[sim-determinism\] shared\/replay\.ts:8 .*Math\['hypot'\]/);
      assert.match(res.stderr, /\[sim-determinism\] shared\/replay\.ts:9 .*\*\*/);
      assert.match(res.stderr, /\[sim-determinism\] shared\/replay\.ts:10 .*Date\.now/);
      assert.match(res.stderr, /\[sim-determinism\] shared\/table\.ts:3 .*Math\.sin/);
      assert.doesNotMatch(res.stderr, /shared\/table\.ts:1/);
    },
  );
});

test('import-boundaries AST catches reverse-layer edges, runtime cycles, and shared type-only cycles', () => {
  withTempFixture(
    {
      'shared/a.ts': "import type { B } from './b.ts';\nexport type A = { b?: B };\n",
      'shared/b.ts': "import type { A } from './a.ts';\nexport type B = { a?: A };\n",
      'shared/bad.ts': "import { x } from '../server/leak.ts';\nexport const y = x;\n",
      'server/leak.ts': "import { uiFlag } from '../src/ui/flag.ts';\nexport const x = uiFlag;\n",
      'src/render/badRender.ts':
        "import type { GameStateLike } from '../game/cycA.ts';\nexport type R = GameStateLike;\n",
      'src/ui/flag.ts': "import type { R } from '../render/badRender.ts';\nexport const uiFlag: R | null = null;\n",
      'src/game/cycA.ts':
        "import { bVal } from './cycB.ts';\nexport type GameStateLike = number;\nexport const aVal = bVal + 1;\n",
      'src/game/cycB.ts': "import { aVal } from './cycA.ts';\nexport const bVal = aVal + 1;\n",
    },
    (dir) => {
      const res = runCheckInvariants(dir);
      assert.equal(res.status, 1);
      assert.match(
        res.stderr,
        /\[import-boundaries\] shared\/bad\.ts:1 .*shared\/ module cannot have runtime import to server\/leak\.ts/,
      );
      assert.match(
        res.stderr,
        /\[import-boundaries\] server\/leak\.ts:1 .*server\/ module cannot have runtime import to src\/ui\/flag\.ts/,
      );
      assert.match(
        res.stderr,
        /\[import-boundaries\] src\/render\/badRender\.ts:1 .*src\/render\/ module cannot have type-only import to src\/game\/cycA\.ts/,
      );
      assert.match(
        res.stderr,
        /\[import-boundaries\] src\/ui\/flag\.ts:1 .*src\/ui\/ module cannot have type-only import to src\/render\/badRender\.ts/,
      );
      assert.match(
        res.stderr,
        /\[import-boundaries\] .*runtime circular dependency: src\/game\/cycA\.ts -> src\/game\/cycB\.ts -> src\/game\/cycA\.ts/,
      );
      assert.match(
        res.stderr,
        /\[import-boundaries\] .*circular dependency inside shared\/: shared\/a\.ts -> shared\/b\.ts -> shared\/a\.ts/,
      );
    },
  );
});

test('css-tokens-and-floor AST catches unescaped roomCode/savedRoomCode in src/ui/hud/*.ts and CSS violations', () => {
  withTempFixture(
    {
      'src/ui/styles.css':
        ':root { --ok: 14px; --unused-var: #fff; }\n.a { font-size: 10px; color: var(--missing); width: var(--ok); }\n',
      'src/ui/hud/menuView.ts': [
        'const escapeHtml = (s: string) => s;',
        'export function render(st: { roomCode: string; savedRoomCode: string | null }): string {',
        '  const safe = `<span>$' + '{st.roomCode ? escapeHtml(st.roomCode) : ""}</span>`;',
        '  const bad1 = `<div>$' + '{st.roomCode}</div>`;',
        '  const bad2 = `<div>$' + '{st.savedRoomCode ? st.savedRoomCode : escapeHtml("none")}</div>`;',
        '  return safe + bad1 + bad2;',
        '}',
      ].join('\n'),
    },
    (dir) => {
      const res = runCheckInvariants(dir);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /\[css-tokens-and-floor\] src\/ui\/styles\.css:2 .*12px typography floor/);
      assert.match(
        res.stderr,
        /\[css-tokens-and-floor\] src\/ui\/styles\.css:2 .*undefined CSS custom property var\(--missing\)/,
      );
      assert.match(
        res.stderr,
        /\[css-tokens-and-floor\] src\/ui\/styles\.css:1 .*unused :root CSS custom property --unused-var/,
      );
      assert.match(
        res.stderr,
        /\[css-tokens-and-floor\] src\/ui\/hud\/menuView\.ts:4 .*unescaped roomCode\/savedRoomCode/,
      );
      assert.match(
        res.stderr,
        /\[css-tokens-and-floor\] src\/ui\/hud\/menuView\.ts:5 .*unescaped roomCode\/savedRoomCode/,
      );
      assert.doesNotMatch(res.stderr, /menuView\.ts:3/);
    },
  );
});

test('server-bounded-stores, shader-composer, nan-safe-clamp, canonical-constants, test-hygiene, and no-mesh-bone-rotate AST rules catch violations', () => {
  withTempFixture(
    {
      'server/leaker.ts': 'export const leaked = new Map<string, number>();\n',
      'src/render/badShader.ts':
        'export function f(mat: { onBeforeCompile: unknown }): void { mat.onBeforeCompile = () => {}; }\n',
      'src/render/badClamp.ts':
        'export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);\n',
      'src/render/badMesh.ts':
        '// this.boneNodes.leftArm.rotateX(1) in comment is ignored\nexport function f(boneNodes: { leftArm: { rotateX(n: number): void } }): void { boneNodes.leftArm.rotateX(0.2); }\n',
      'src/game/badConst.ts': 'const FLOOR_Y = -0.85;\nexport const y = FLOOR_Y;\n',
      'tests/bad.test.ts': [
        'export async function badTest(x: unknown, LocalSession: new (...args: unknown[]) => unknown): Promise<void> {',
        '  await new Promise((r) => setTimeout(r, 5));',
        "  new LocalSession('ai', 'Alice', 1, 'club', 'lineup', {});",
        '  const secret = (x as unknown as { secret: number }).secret;',
        '  void secret;',
        '}',
      ].join('\n'),
    },
    (dir) => {
      const res = runCheckInvariants(dir);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /\[server-bounded-stores\] server\/leaker\.ts:1 .*leaked = new Map/);
      assert.match(res.stderr, /\[shader-composer\] src\/render\/badShader\.ts:1 .*onBeforeCompile/);
      assert.match(res.stderr, /\[nan-safe-clamp\] src\/render\/badClamp\.ts:1 .*unguarded local clamp/);
      assert.match(res.stderr, /\[no-mesh-bone-rotate\] src\/render\/badMesh\.ts:2 .*boneNodes\.leftArm\.rotateX/);
      assert.match(res.stderr, /\[canonical-constants\] src\/game\/badConst\.ts:1 .*FLOOR_Y/);
      assert.match(res.stderr, /\[test-hygiene\] tests\/bad\.test\.ts:2 .*Promise\(setTimeout\)/);
      assert.match(res.stderr, /\[test-hygiene\] tests\/bad\.test\.ts:3 .*omits deterministic aiRand\/rng/);
      assert.match(res.stderr, /\[test-hygiene\] tests\/bad\.test\.ts:4 .*as unknown as \{/);
    },
  );
});

test('tools/codemod.ts rewrites static, export, and dynamic imports with quote preservation, --dry-run, and --symbols split', () => {
  withTempFixture(
    {
      'src/game/oldMod.ts': 'export const A = 1;\nexport const B = 2;\nexport type T = string;\n',
      'shared/newMod.ts': 'export const A = 1;\nexport type T = string;\n',
      'src/game/app/caller.ts': [
        "// import { A } from '../oldMod.ts'; (comment must stay untouched)",
        'import { A } from "../oldMod.ts";',
        "export { A } from '../oldMod.ts';",
        "export async function load() { return import('../oldMod.ts'); }",
      ].join('\n'),
      'src/ui/mixed.ts': "import { A, B, type T } from '../game/oldMod.ts';\nexport const v: T = String(A + B);\n",
    },
    (dir) => {
      // Dry-run CLI does not mutate disk
      const dryOut = execFileSync(
        process.execPath,
        [
          CODEMOD_SCRIPT,
          'rewrite-import',
          '--from',
          'src/game/oldMod.ts',
          '--to',
          'shared/newMod.ts',
          '--dry-run',
          '--root',
          dir,
        ],
        { encoding: 'utf8' },
      );
      assert.match(dryOut, /CODEMOD DRY-RUN/);
      assert.match(fs.readFileSync(path.join(dir, 'src/game/app/caller.ts'), 'utf8'), /\.\.\/oldMod\.ts/);

      // Symbol-scoped rewrite splits mixed import cleanly
      const splitRes = rewriteImports({
        rootDir: dir,
        from: 'src/game/oldMod.ts',
        to: 'shared/newMod.ts',
        scope: ['src/ui'],
        symbols: ['A', 'T'],
      });
      assert.equal(splitRes.filesChanged, 1);
      const mixedAfter = fs.readFileSync(path.join(dir, 'src/ui/mixed.ts'), 'utf8');
      assert.match(mixedAfter, /^import \{ B \} from '\.\.\/game\/oldMod\.ts';$/m);
      assert.match(mixedAfter, /^import \{ A, type T \} from '\.\.\/\.\.\/shared\/newMod\.ts';$/m);

      // Full CLI rewrite updates static import, export, and dynamic import while preserving quotes & comments
      const applyOut = execFileSync(
        process.execPath,
        [
          CODEMOD_SCRIPT,
          'rewrite-import',
          '--from',
          'src/game/oldMod.ts',
          '--to',
          'shared/newMod.ts',
          '--scope',
          'src/game/app',
          '--root',
          dir,
        ],
        { encoding: 'utf8' },
      );
      assert.match(applyOut, /CODEMOD APPLIED/);
      const callerAfter = fs.readFileSync(path.join(dir, 'src/game/app/caller.ts'), 'utf8');
      assert.match(callerAfter, /^\/\/ import \{ A \} from '\.\.\/oldMod\.ts';/m);
      assert.match(callerAfter, /^import \{ A \} from "\.\.\/\.\.\/\.\.\/shared\/newMod\.ts";$/m);
      assert.match(callerAfter, /^export \{ A \} from '\.\.\/\.\.\/\.\.\/shared\/newMod\.ts';$/m);
      assert.match(callerAfter, /import\('\.\.\/\.\.\/\.\.\/shared\/newMod\.ts'\)/);
    },
  );
});
