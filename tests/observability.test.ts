import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import WebSocket from 'ws';

import { createAppServer } from '../server/index.ts';
import type { AppServer, AppServerOptions } from '../server/index.ts';
import { ROOM_TTL_MS } from '../server/lobby.ts';
import {
  DesyncDiagnosticsStore,
  MAX_DESYNC_REPORTS,
  ServerMetrics,
  createLogger,
  parseDesyncReportPayload,
} from '../server/observability.ts';
import type { LogEntry, ServerMetricsSnapshot } from '../server/observability.ts';
import { BAULK_X } from '../shared/constants.ts';
import { minElevation } from '../shared/cue.ts';
import type { ShotCmd } from '../shared/match.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';
import type { GameState } from '../shared/rules.ts';

function makeTempDir(prefix = 'snooker-obs-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

async function startServer(
  options: AppServerOptions,
): Promise<{ app: AppServer; baseUrl: string; wsUrl: string }> {
  const app = createAppServer(options);
  await new Promise<void>((resolveListen) => {
    app.server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const addr = app.server.address() as AddressInfo;
  return {
    app,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    wsUrl: `ws://127.0.0.1:${addr.port}/ws`,
  };
}

class WsClient {
  readonly ws: WebSocket;
  private readonly queue: ServerMsg[] = [];
  private readonly waiters: Array<(msg: ServerMsg) => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as ServerMsg;
      const waiter = this.waiters.shift();
      if (waiter) waiter(msg);
      else this.queue.push(msg);
    });
  }

  static async connect(url: string): Promise<WsClient> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      ws.once('open', () => resolveOpen());
      ws.once('error', rejectOpen);
    });
    return new WsClient(ws);
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  async nextMessage(): Promise<ServerMsg> {
    const queued = this.queue.shift();
    if (queued) return queued;
    return await new Promise<ServerMsg>((resolveMsg) => {
      this.waiters.push(resolveMsg);
    });
  }

  async waitFor<T extends ServerMsg['t']>(type: T): Promise<Extract<ServerMsg, { t: T }>> {
    while (true) {
      const msg = await this.nextMessage();
      if (msg.t === type) return msg as Extract<ServerMsg, { t: T }>;
    }
  }

  async closeAndWait(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolveClose) => {
      this.ws.once('close', () => resolveClose());
      this.ws.close();
    });
  }
}

function makeBreakShot(s: GameState): ShotCmd {
  const cue: [number, number] = [BAULK_X - 0.1, 0.2];
  const xz = s.xz.slice();
  [xz[0], xz[1]] = cue;
  const el = minElevation(xz, s.on, 1, -0.07, 0, 0);
  return {
    shot: { dx: 1, dz: -0.07, ec: Math.cos(el), es: Math.sin(el), oa: 0, ob: 0, speed: 2.5 },
    nominated: -1,
    cue,
  };
}

function makeValidDesyncReport(shotNo = 1): Record<string, unknown> {
  return {
    variant: 'snooker',
    mode: 'online',
    roomCode: 'ABCDE',
    seat: 0,
    shotNo,
    expectedHash: 123456789,
    actualHash: 987654321,
    seed: 42,
    cmd: {
      shot: { dx: 1, dz: 0, ec: 1, es: 0, oa: 0, ob: 0, speed: 2.4 },
      nominated: -1,
      cue: null,
    },
    preStateSummary: {
      phase: 'play',
      turn: 0,
      scores: [14, 7],
      onCount: 20,
    },
    clientTs: 1_700_000_000_000,
  };
}

test('StructuredLogger emits single-line JSON, honors minLevel, and protects core fields', () => {
  const lines: string[] = [];
  const entries: LogEntry[] = [];
  const logger = createLogger({
    minLevel: 'info',
    now: () => Date.UTC(2026, 0, 2, 3, 4, 5),
    sink(line, entry) {
      lines.push(line);
      entries.push(entry);
    },
  });

  logger.debug('hidden_debug', { foo: 1 });
  logger.info('server_ready', {
    port: 8787,
    ts: 'spoofed',
    level: 'error',
    event: 'spoofed',
    skipped: undefined,
  });

  assert.equal(lines.length, 1);
  assert.equal(lines[0].includes('\n'), false);
  const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
  assert.equal(parsed.ts, '2026-01-02T03:04:05.000Z');
  assert.equal(parsed.level, 'info');
  assert.equal(parsed.event, 'server_ready');
  assert.equal(parsed.port, 8787);
  assert.equal('skipped' in parsed, false);
  assert.equal(entries[0].event, 'server_ready');
});

test('ServerMetrics latency ring buffer bounds memory and computes p50/p95/max over latest window', () => {
  let nowMs = 10_000;
  const metrics = new ServerMetrics({ now: () => nowMs, latencyWindowSize: 4 });

  // Push an early spike that should be evicted once 4 newer samples wrap around.
  metrics.recordHttpRequest(200, 999);
  metrics.recordHttpRequest(200, 10);
  metrics.recordHttpRequest(404, 20);
  metrics.recordHttpRequest(500, 30);
  metrics.recordHttpRequest(202, 40);

  nowMs += 5_500;
  const snap = metrics.snapshot({ activeRooms: 2, activeWsConnections: 3, desyncStored: 1 });
  assert.equal(snap.uptimeSec, 5);
  assert.equal(snap.http.requestsTotal, 5);
  assert.equal(snap.http.status2xx, 3);
  assert.equal(snap.http.status4xx, 1);
  assert.equal(snap.http.status5xx, 1);
  assert.deepEqual(snap.http.latencyMs, { count: 4, p50: 20, p95: 40, max: 40 });
});

test('parseDesyncReportPayload validates strict bounds and rejects malformed inputs', () => {
  const valid = parseDesyncReportPayload(makeValidDesyncReport(3));
  assert.ok(valid);
  assert.equal(valid.variant, 'snooker');
  assert.equal(valid.mode, 'online');
  assert.equal(valid.roomCode, 'ABCDE');
  assert.equal(valid.seat, 0);
  assert.equal(valid.shotNo, 3);
  assert.equal(valid.preStateSummary?.onCount, 20);

  // Null optional fields (e.g. offline/spectator client payloads) are accepted cleanly.
  const minimal = parseDesyncReportPayload({
    variant: 'chinese8',
    mode: 'practice',
    roomCode: '',
    seat: null,
    shotNo: 0,
    expectedHash: 11,
    actualHash: 22,
  });
  assert.ok(minimal);
  assert.equal(minimal.roomCode, undefined);
  assert.equal(minimal.seat, null);

  // Reject malformed / adversarial payloads.
  assert.equal(parseDesyncReportPayload(null), null);
  assert.equal(parseDesyncReportPayload([]), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), variant: '' }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), variant: 'x'.repeat(33) }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), mode: 'x'.repeat(33) }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), roomCode: 'R'.repeat(17) }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), shotNo: -1 }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), shotNo: 1.5 }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), expectedHash: Number.NaN }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), actualHash: Number.POSITIVE_INFINITY }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), seat: -1 }), null);
  assert.equal(parseDesyncReportPayload({ ...makeValidDesyncReport(), cmd: ['not', 'an', 'object'] }), null);
  assert.equal(
    parseDesyncReportPayload({
      ...makeValidDesyncReport(),
      cmd: { a: { b: { c: { d: { e: 'too-deep' } } } } },
    }),
    null,
  );
  assert.equal(
    parseDesyncReportPayload({
      ...makeValidDesyncReport(),
      cmd: JSON.parse('{"__proto__":{"polluted":true}}'),
    }),
    null,
  );
  assert.equal(
    parseDesyncReportPayload({
      ...makeValidDesyncReport(),
      preStateSummary: { phase: 'play', turn: -1, scores: [0, 0], onCount: 10 },
    }),
    null,
  );
});

test('GET /healthz preserves plain-text default and returns JSON when requested', async () => {
  const dir = makeTempDir();
  let nowMs = 1_700_000_000_000;
  const { app, baseUrl } = await startServer({ dataDir: dir, now: () => nowMs });
  try {
    const plainRes = await fetch(`${baseUrl}/healthz`);
    assert.equal(plainRes.status, 200);
    assert.match(plainRes.headers.get('content-type') ?? '', /^text\/plain/);
    assert.equal(await plainRes.text(), 'ok 0');

    const headRes = await fetch(`${baseUrl}/healthz`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), '');

    nowMs += 12_000;
    const jsonQueryRes = await fetch(`${baseUrl}/healthz?format=json`);
    assert.equal(jsonQueryRes.status, 200);
    assert.match(jsonQueryRes.headers.get('content-type') ?? '', /^application\/json/);
    const healthJson = (await jsonQueryRes.json()) as Record<string, unknown>;
    assert.deepEqual(healthJson, {
      status: 'ok',
      rooms: 0,
      wsConnections: 0,
      uptimeSec: 12,
      desyncReports: 0,
      corruptProfiles: 0,
    });

    const acceptJsonRes = await fetch(`${baseUrl}/healthz`, {
      headers: { accept: 'application/json' },
    });
    assert.equal(acceptJsonRes.status, 200);
    assert.match(acceptJsonRes.headers.get('content-type') ?? '', /^application\/json/);
    const acceptJson = (await acceptJsonRes.json()) as Record<string, unknown>;
    assert.equal(acceptJson.status, 'ok');
    assert.equal(acceptJson.uptimeSec, 12);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('GET /metrics (JSON and Prometheus) accurately tracks HTTP, WS, room, shot, sweep, and desync counters', async () => {
  const dir = makeTempDir();
  let nowMs = 1_700_000_000_000;
  const logs: LogEntry[] = [];
  const logger = createLogger({
    minLevel: 'debug',
    now: () => nowMs,
    sink(_line, entry) {
      logs.push(entry);
    },
  });
  const { app, baseUrl, wsUrl } = await startServer({
    dataDir: dir,
    now: () => nowMs,
    logger,
  });

  let host: WsClient | null = null;
  let guest: WsClient | null = null;
  let badWs: WebSocket | null = null;

  // Track server-side WS close events so assertions never race with TCP FIN delivery.
  const serverClosePromises: Promise<void>[] = [];
  app.wss.on('connection', (serverWs) => {
    serverClosePromises.push(
      new Promise<void>((resolveClosed) => {
        serverWs.once('close', () => resolveClosed());
      }),
    );
  });

  try {
    // Generate HTTP 2xx and 4xx traffic.
    assert.equal((await fetch(`${baseUrl}/healthz`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/does-not-exist`)).status, 404);

    // Connect two WS players, create room, join, fire 1 valid shot and 1 rejected shot.
    host = await WsClient.connect(wsUrl);
    host.send({ t: 'create', v: PROTOCOL, bestOf: 1, name: 'HostPlayer' });
    const created = await host.waitFor('room');

    guest = await WsClient.connect(wsUrl);
    guest.send({ t: 'join', v: PROTOCOL, code: created.code, name: 'GuestPlayer' });
    const [hostStart, guestStart] = await Promise.all([host.waitFor('room'), guest.waitFor('room')]);
    assert.ok(hostStart.state && guestStart.state);

    const activeClient = hostStart.state.turn === hostStart.seat ? host : guest;
    const idleClient = activeClient === host ? guest : host;

    // Out-of-turn shot must be rejected and increment shotsRejected.
    idleClient.send({ t: 'shoot', cmd: makeBreakShot(hostStart.state) });
    await idleClient.waitFor('reject');

    // Valid break shot from active player increments shotsProcessed.
    activeClient.send({ t: 'shoot', cmd: makeBreakShot(hostStart.state) });
    await Promise.all([host.waitFor('shot'), guest.waitFor('shot')]);

    // Binary WS frame triggers policy close (1008) and increments ws.policyCloses.
    badWs = new WebSocket(wsUrl);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      badWs!.once('open', () => resolveOpen());
      badWs!.once('error', rejectOpen);
    });
    const badServerClosed = serverClosePromises[2];
    assert.ok(badServerClosed, 'expected server-side connection for third WS client');
    const policyCloseCode = await new Promise<number>((resolveCode) => {
      badWs!.once('close', (code) => resolveCode(code));
      badWs!.send(Buffer.from([1, 2, 3, 4]), { binary: true });
    });
    await badServerClosed;
    assert.equal(policyCloseCode, 1008);
    assert.ok(logs.some((e) => e.level === 'warn' && e.event === 'ws_policy_close'));

    // Submit a valid desync report.
    const desyncRes = await fetch(`${baseUrl}/api/diagnostics/desync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(makeValidDesyncReport(1)),
    });
    assert.equal(desyncRes.status, 202);

    // Check active healthz JSON while both players are connected in 1 room.
    const activeHealth = (await (await fetch(`${baseUrl}/healthz?format=json`)).json()) as {
      rooms: number;
      wsConnections: number;
      desyncReports: number;
    };
    assert.equal(activeHealth.rooms, 1);
    assert.equal(activeHealth.wsConnections, 2);
    assert.equal(activeHealth.desyncReports, 1);

    // Disconnect both players, wait for server-side close processing, advance past ROOM_TTL_MS, and sweep room.
    await host.closeAndWait();
    await guest.closeAndWait();
    await Promise.all(serverClosePromises);
    host = null;
    guest = null;
    nowMs += ROOM_TTL_MS + 1000;
    app.lobby.sweep();

    // Fetch JSON metrics.
    const metricsRes = await fetch(`${baseUrl}/metrics`);
    assert.equal(metricsRes.status, 200);
    assert.match(metricsRes.headers.get('content-type') ?? '', /^application\/json/);
    const snap = (await metricsRes.json()) as ServerMetricsSnapshot;

    assert.ok(snap.http.status2xx >= 3, `expected >=3 2xx responses, got ${snap.http.status2xx}`);
    assert.ok(snap.http.status4xx >= 1, `expected >=1 4xx responses, got ${snap.http.status4xx}`);
    assert.ok(snap.http.latencyMs.count >= 4);
    assert.ok(snap.http.latencyMs.max >= snap.http.latencyMs.p95);
    assert.ok(snap.http.latencyMs.p95 >= snap.http.latencyMs.p50);

    assert.equal(snap.ws.activeConnections, 0);
    assert.equal(snap.ws.connectionsTotal, 3);
    assert.ok(snap.ws.messagesHandled >= 4);
    assert.equal(snap.ws.policyCloses, 1);
    assert.equal(snap.ws.handlerErrors, 0);

    assert.equal(snap.game.activeRooms, 0);
    assert.equal(snap.game.roomsCreated, 1);
    assert.equal(snap.game.roomsSwept, 1);
    assert.equal(snap.game.shotsProcessed, 1);
    assert.equal(snap.game.shotsRejected, 1);

    assert.equal(snap.diagnostics.desyncReportsReceived, 1);
    assert.equal(snap.diagnostics.desyncReportsStored, 1);
    assert.equal(snap.diagnostics.corruptProfilesSkipped, 0);

    // Fetch Prometheus text format via ?format=prometheus and Accept: text/plain.
    const promRes = await fetch(`${baseUrl}/metrics?format=prometheus`);
    assert.equal(promRes.status, 200);
    assert.match(promRes.headers.get('content-type') ?? '', /^text\/plain/);
    const promText = await promRes.text();
    assert.match(promText, /^# HELP snooker_uptime_seconds /m);
    assert.match(promText, /^snooker_rooms_created_total 1$/m);
    assert.match(promText, /^snooker_rooms_swept_total 1$/m);
    assert.match(promText, /^snooker_shots_processed_total 1$/m);
    assert.match(promText, /^snooker_shots_rejected_total 1$/m);
    assert.match(promText, /^snooker_ws_policy_closes_total 1$/m);
    assert.match(promText, /^snooker_desync_reports_total 1$/m);
    assert.match(promText, /^snooker_desync_reports_stored 1$/m);

    const acceptPromRes = await fetch(`${baseUrl}/metrics`, {
      headers: { accept: 'text/plain; version=0.0.4' },
    });
    assert.equal(acceptPromRes.status, 200);
    assert.match(acceptPromRes.headers.get('content-type') ?? '', /^text\/plain/);
    assert.match(await acceptPromRes.text(), /^snooker_ws_connections_total 3$/m);
  } finally {
    if (host) await host.closeAndWait();
    if (guest) await guest.closeAndWait();
    if (badWs && badWs.readyState !== WebSocket.CLOSED) badWs.terminate();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /api/diagnostics/desync validates, rate-limits, caps ring buffer at 64, and logs structured warn', async () => {
  const dir = makeTempDir();
  let nowMs = 1_700_000_000_000;
  const logs: LogEntry[] = [];
  const logger = createLogger({
    minLevel: 'debug',
    now: () => nowMs,
    sink(_line, entry) {
      logs.push(entry);
    },
  });

  // First server: verify 202, 400, 405, 413, structured logging, and ring-buffer cap (<= 64).
  const { app, baseUrl } = await startServer({
    dataDir: dir,
    now: () => nowMs,
    logger,
    apiRateLimit: { windowMs: 60_000, maxRequests: 200 },
  });

  try {
    // 405 on GET.
    const getRes = await fetch(`${baseUrl}/api/diagnostics/desync`);
    assert.equal(getRes.status, 405);

    // 400 on malformed JSON and invalid payload schema.
    const badJsonRes = await fetch(`${baseUrl}/api/diagnostics/desync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not valid json',
    });
    assert.equal(badJsonRes.status, 400);

    const invalidSchemaRes = await fetch(`${baseUrl}/api/diagnostics/desync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ variant: 'snooker', mode: 'online', shotNo: -5, expectedHash: 1, actualHash: 2 }),
    });
    assert.equal(invalidSchemaRes.status, 400);
    assert.deepEqual(await invalidSchemaRes.json(), { error: 'invalid_desync_report' });

    // 413 on oversized HTTP body (> 16 KiB).
    const oversizedRes = await fetch(`${baseUrl}/api/diagnostics/desync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...makeValidDesyncReport(1), padding: 'x'.repeat(20_000) }),
    });
    assert.equal(oversizedRes.status, 413);

    // Submit 70 valid reports and verify ring buffer stays capped at MAX_DESYNC_REPORTS (64).
    const totalToSend = MAX_DESYNC_REPORTS + 6;
    for (let i = 1; i <= totalToSend; i++) {
      nowMs += 10;
      const res = await fetch(`${baseUrl}/api/diagnostics/desync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(makeValidDesyncReport(i)),
      });
      assert.equal(res.status, 202);
      const body = (await res.json()) as { ok: boolean; id: string };
      assert.deepEqual(body, { ok: true, id: `desync-${i}` });
    }

    assert.equal(app.desyncStore.total, totalToSend);
    assert.equal(app.desyncStore.size, MAX_DESYNC_REPORTS);
    const stored = app.desyncStore.list();
    assert.equal(stored.length, MAX_DESYNC_REPORTS);
    assert.equal(stored[0].id, 'desync-7');
    assert.equal(stored[0].report.shotNo, 7);
    assert.equal(stored[stored.length - 1].id, `desync-${totalToSend}`);
    assert.equal(app.desyncStore.latest()?.id, `desync-${totalToSend}`);

    const mismatchLogs = logs.filter((e) => e.level === 'warn' && e.event === 'client_hash_mismatch');
    assert.equal(mismatchLogs.length, totalToSend);
    assert.equal(mismatchLogs[0].id, 'desync-1');
    assert.equal(mismatchLogs[0].variant, 'snooker');
    assert.equal(mismatchLogs[0].roomCode, 'ABCDE');
    assert.equal(mismatchLogs[0].expectedHash, 123456789);
    assert.equal(mismatchLogs[0].actualHash, 987654321);
  } finally {
    await app.close();
  }

  // Second server with tight rate limit to verify 429 protection.
  const limited = await startServer({
    dataDir: dir,
    now: () => nowMs,
    apiRateLimit: { windowMs: 60_000, maxRequests: 2 },
  });
  try {
    for (let i = 0; i < 2; i++) {
      const okRes = await fetch(`${limited.baseUrl}/api/diagnostics/desync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(makeValidDesyncReport(i)),
      });
      assert.equal(okRes.status, 202);
    }
    const limitedRes = await fetch(`${limited.baseUrl}/api/diagnostics/desync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(makeValidDesyncReport(99)),
    });
    assert.equal(limitedRes.status, 429);
    const limitedBody = (await limitedRes.json()) as { error: string };
    assert.equal(limitedBody.error, 'rate_limited');
  } finally {
    await limited.app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Corrupt profile files increment corruptProfilesSkipped metric and emit structured warning logs', async () => {
  const dir = makeTempDir();
  writeFileSync(join(dir, 'corrupt-json.json'), '{not-json', 'utf8');
  writeFileSync(join(dir, 'invalid-schema.json'), JSON.stringify({ nope: true }), 'utf8');

  const logs: LogEntry[] = [];
  const logger = createLogger({
    minLevel: 'debug',
    sink(_line, entry) {
      logs.push(entry);
    },
  });

  const { app, baseUrl } = await startServer({ dataDir: dir, logger });
  try {
    const corruptLogs = logs.filter((e) => e.level === 'warn' && e.event === 'profile_corrupt_skipped');
    assert.equal(corruptLogs.length, 2);
    const files = corruptLogs.map((e) => e.file).sort();
    assert.deepEqual(files, ['corrupt-json.json', 'invalid-schema.json']);

    const healthJson = (await (await fetch(`${baseUrl}/healthz?format=json`)).json()) as {
      corruptProfiles: number;
    };
    assert.equal(healthJson.corruptProfiles, 2);

    const metricsJson = (await (await fetch(`${baseUrl}/metrics`)).json()) as ServerMetricsSnapshot;
    assert.equal(metricsJson.diagnostics.corruptProfilesSkipped, 2);

    const promText = await (await fetch(`${baseUrl}/metrics?format=prometheus`)).text();
    assert.match(promText, /^snooker_corrupt_profiles_skipped_total 2$/m);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('DesyncDiagnosticsStore ring buffer behaves cleanly at custom capacity', () => {
  const store = new DesyncDiagnosticsStore(3);
  assert.equal(store.size, 0);
  assert.equal(store.latest(), null);
  assert.deepEqual(store.list(), []);

  for (let i = 1; i <= 5; i++) {
    const report = parseDesyncReportPayload(makeValidDesyncReport(i))!;
    store.add(report, 1000 + i);
  }
  assert.equal(store.total, 5);
  assert.equal(store.size, 3);
  assert.deepEqual(
    store.list().map((r) => r.id),
    ['desync-3', 'desync-4', 'desync-5'],
  );
  assert.equal(store.latest()?.id, 'desync-5');
});
