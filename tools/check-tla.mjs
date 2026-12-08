#!/usr/bin/env node
/**
 * Formal TLA+ model-checking runner for formal/LobbyProtocol.tla.
 *
 * Usage:
 *   node tools/check-tla.mjs                 # Run TLC on formal/LobbyProtocol.tla
 *   node tools/check-tla.mjs --verify-mutant # Also prove TLC catches injected protocol bugs
 *   node tools/check-tla.mjs --only-mutant   # Run only the mutant counterexample checks
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_TLA = path.join(REPO_ROOT, 'formal', 'LobbyProtocol.tla');
const DEFAULT_CFG = path.join(REPO_ROOT, 'formal', 'LobbyProtocol.cfg');

function isValidJar(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 4) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
      const header = Buffer.alloc(4);
      fs.readSync(fd, header, 0, 4, 0);
      // Standard ZIP/JAR local file header magic: PK\x03\x04
      return header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function discoverTlaJar() {
  const envJar = process.env.TLA2TOOLS_JAR?.trim();
  if (envJar) {
    if (!isValidJar(envJar)) {
      throw new Error(`TLA2TOOLS_JAR points to an unreadable or non-JAR file: ${envJar}`);
    }
    return envJar;
  }

  const home = os.homedir();
  const candidates = [
    path.join(home, '.local', 'share', 'tla', 'tla2tools.jar'),
    '/home/hzttt/.local/share/tla/tla2tools.jar',
    path.join(home, '.local', 'share', 'mise', 'shims', 'tla2tools.jar'),
    '/home/hzttt/.local/share/mise/shims/tla2tools.jar',
    '/usr/share/java/tla2tools.jar',
    '/usr/local/share/java/tla2tools.jar',
    '/opt/tla/tla2tools.jar',
  ];

  const seen = new Set();
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    if (isValidJar(resolved)) return resolved;
  }

  throw new Error(
    `Could not locate a valid tla2tools.jar. Set TLA2TOOLS_JAR or install it to ~/.local/share/tla/tla2tools.jar (checked: ${Array.from(seen).join(', ')})`,
  );
}

function parseTlcOutput(output) {
  const statsMatch = output.match(
    /(\d+)\s+states generated,\s+(\d+)\s+distinct states found,\s+(\d+)\s+states left on queue\./,
  );
  const depthMatch = output.match(/The depth of the complete state graph search is\s+(\d+)\./);
  const diameterMatch = output.match(/diameter\s*(?:is|=)\s*(\d+)/i);
  const invMatch = output.match(/Error:\s+Invariant\s+([A-Za-z0-9_]+)\s+is violated\./);
  const deadlock = /Error:\s+Deadlock reached\./.test(output);
  const completedOk = /Model checking completed\.\s+No error has been found\./.test(output);
  const traceStates = Array.from(output.matchAll(/^State\s+(\d+):\s*<([^>]+)>/gm)).map((m) => ({
    step: Number(m[1]),
    action: m[2].replace(/\s+line\s+\d+.*$/, '').trim(),
  }));

  return {
    statesGenerated: statsMatch ? Number(statsMatch[1]) : null,
    distinctStates: statsMatch ? Number(statsMatch[2]) : null,
    statesLeft: statsMatch ? Number(statsMatch[3]) : null,
    depth: depthMatch ? Number(depthMatch[1]) : null,
    diameter: diameterMatch ? Number(diameterMatch[1]) : depthMatch ? Number(depthMatch[1]) : null,
    violatedInvariant: invMatch ? invMatch[1] : null,
    deadlock,
    completedOk,
    traceStates,
  };
}

function runTlc({ jarPath, tlaPath, cfgPath, cwd }) {
  const metaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tlc-meta-'));
  const t0 = Date.now();
  try {
    const args = [
      '-XX:+UseParallelGC',
      '-cp',
      jarPath,
      'tlc2.TLC',
      '-workers',
      'auto',
      '-cleanup',
      '-metadir',
      metaDir,
      '-config',
      cfgPath,
      tlaPath,
    ];
    const res = spawnSync('java', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (res.error) {
      throw new Error(`Failed to execute java: ${res.error.message}`);
    }
    const elapsedMs = Date.now() - t0;
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
    const parsed = parseTlcOutput(output);
    return {
      exitCode: res.status ?? 1,
      elapsedMs,
      output,
      parsed,
    };
  } finally {
    fs.rmSync(metaDir, { recursive: true, force: true });
  }
}

const MUTANTS = [
  {
    name: 'spectator-mutates-turn',
    expectedInvariant: 'NoSpectatorMutation',
    description: 'Allows a spectator action to mutate match turn instead of rejecting read-only',
    mutate(source) {
      const target = [
        'SpectatorAttemptAction ==',
        '  /\\ roomExists',
        '  /\\ clientEpoch[SpecClient] > 0',
        '  /\\ LET sock == <<SpecClient, clientEpoch[SpecClient]>> IN',
        '     /\\ where[sock] = WhereSpec',
        '     /\\ UNCHANGED <<now, roomVars, clientVars>>',
      ].join('\n');
      const replacement = [
        'SpectatorAttemptAction ==',
        '  /\\ roomExists',
        '  /\\ clientEpoch[SpecClient] > 0',
        '  /\\ LET sock == <<SpecClient, clientEpoch[SpecClient]>> IN',
        '     /\\ where[sock] = WhereSpec',
        "     /\\ turn' = OtherSeat(turn)",
        '     /\\ UNCHANGED <<now, roomExists, roomMatchPhase, matchSeq, frameNo, shotNo,',
        '                    canDecide, busyUntil, shotClockSeat, shotClockDeadline,',
        '                    emptySince, recordedFrames, seatOccupied, seatToken, seatConn,',
        '                    seatReady, hasActiveAction, hasActiveEmote, pendingFlukeSeat,',
        '                    pendingFlukeDeadline, spectators, where, superseded, clientVars>>',
      ].join('\n');
      if (!source.includes(target)) {
        throw new Error('Mutant spectator-mutates-turn target snippet not found in LobbyProtocol.tla');
      }
      return source.replace(target, replacement);
    },
  },
  {
    name: 'frame-reset-leaks-busyUntil',
    expectedInvariant: 'CleanFrameResetInvariant',
    description: 'Omits clearing busyUntil on frame reset in ReadyNext',
    mutate(source) {
      const target = [
        '       /\\ canDecide\' = FALSE',
        '       /\\ busyUntil\' = 0',
        '       /\\ seatReady\' = [i \\in Seats |-> FALSE]',
      ].join('\n');
      const replacement = [
        '       /\\ canDecide\' = FALSE',
        '       /\\ busyUntil\' = now + BusyDur',
        '       /\\ seatReady\' = [i \\in Seats |-> FALSE]',
      ].join('\n');
      if (!source.includes(target)) {
        throw new Error('Mutant frame-reset-leaks-busyUntil target snippet not found in LobbyProtocol.tla');
      }
      return source.replace(target, replacement);
    },
  },
  {
    name: 'stale-socket-mutates-client',
    expectedInvariant: 'StaleSocketIsolation',
    description: 'Drops the OnlineSession ws !== this.ws epoch guard so a stale server message mutates clientViewPhase',
    mutate(source) {
      const target = [
        'StaleServerToClient(c) ==',
        '  /\\ clientEpoch[c] > 1',
        '  /\\ \\E oldE \\in 1..(clientEpoch[c] - 1) : <<c, oldE>> \\in superseded',
        '  /\\ UNCHANGED <<now, roomVars, clientVars>>',
      ].join('\n');
      const replacement = [
        'StaleServerToClient(c) ==',
        '  /\\ clientEpoch[c] > 1',
        '  /\\ \\E oldE \\in 1..(clientEpoch[c] - 1) : <<c, oldE>> \\in superseded',
        '  /\\ clientViewPhase\' = [clientViewPhase EXCEPT ![c] = "none"]',
        '  /\\ UNCHANGED <<now, roomVars, clientNextEpoch, clientEpoch, clientReplaced, clientToken>>',
      ].join('\n');
      if (!source.includes(target)) {
        throw new Error('Mutant stale-socket-mutates-client target snippet not found in LobbyProtocol.tla');
      }
      return source.replace(target, replacement);
    },
  },
];

function verifyMutants(jarPath) {
  const originalTla = fs.readFileSync(DEFAULT_TLA, 'utf8');
  const originalCfg = fs.readFileSync(DEFAULT_CFG, 'utf8');
  let allCaught = true;

  for (const mutant of MUTANTS) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `tla-mutant-${mutant.name}-`));
    try {
      const mutatedTla = mutant.mutate(originalTla);
      const tlaPath = path.join(tmpDir, 'LobbyProtocol.tla');
      const cfgPath = path.join(tmpDir, 'LobbyProtocol.cfg');
      fs.writeFileSync(tlaPath, mutatedTla, 'utf8');
      fs.writeFileSync(cfgPath, originalCfg, 'utf8');

      const result = runTlc({ jarPath, tlaPath, cfgPath, cwd: tmpDir });
      const { parsed } = result;
      const caught =
        result.exitCode !== 0 &&
        parsed.violatedInvariant === mutant.expectedInvariant &&
        parsed.traceStates.length >= 2;

      if (!caught) {
        allCaught = false;
        console.error(
          `[FAIL] Mutant '${mutant.name}' was NOT caught as expected (expected ${mutant.expectedInvariant}, got exit=${result.exitCode}, violated=${parsed.violatedInvariant ?? 'none'}, traceLen=${parsed.traceStates.length})`,
        );
        console.error(result.output);
      } else {
        const tracePath = parsed.traceStates.map((s) => `${s.step}:${s.action}`).join(' -> ');
        console.log(
          `[PASS] Mutant '${mutant.name}' caught in ${(result.elapsedMs / 1000).toFixed(2)}s: violated ${parsed.violatedInvariant} (${parsed.traceStates.length}-step counterexample: ${tracePath})`,
        );
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  return allCaught;
}

function main() {
  const args = new Set(process.argv.slice(2));
  const runMutant = args.has('--verify-mutant') || args.has('--only-mutant');
  const runNormal = !args.has('--only-mutant');

  const jarPath = discoverTlaJar();
  console.log(`Using tla2tools.jar: ${jarPath}`);

  if (runNormal) {
    const result = runTlc({
      jarPath,
      tlaPath: DEFAULT_TLA,
      cfgPath: DEFAULT_CFG,
      cwd: REPO_ROOT,
    });
    const { parsed, exitCode, elapsedMs, output } = result;

    if (exitCode !== 0 || !parsed.completedOk || parsed.deadlock || parsed.violatedInvariant) {
      console.error('[FAIL] TLC model check failed:');
      if (parsed.deadlock) console.error('  - Deadlock reached');
      if (parsed.violatedInvariant) console.error(`  - Invariant violated: ${parsed.violatedInvariant}`);
      console.error(output);
      process.exit(1);
    }

    console.log(
      `[PASS] TLC LobbyProtocol verified in ${(elapsedMs / 1000).toFixed(2)}s: ` +
        `${parsed.statesGenerated?.toLocaleString('en-US') ?? '?'} states generated, ` +
        `${parsed.distinctStates?.toLocaleString('en-US') ?? '?'} distinct states, ` +
        `depth/diameter ${parsed.depth ?? '?'}, 0 deadlocks, 0 invariant violations.`,
    );
  }

  if (runMutant) {
    console.log('Running mutant invariant-violation proof...');
    const ok = verifyMutants(jarPath);
    if (!ok) {
      process.exit(1);
    }
  }
}

main();
