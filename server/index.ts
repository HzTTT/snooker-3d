import { realpathSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';

import {
  normalizeUsername,
  parseClientProgressEventResult,
  parseLeaderboardScope,
  parseLeaderboardVariant,
  parseLoginPayload,
  parseRenamePayload,
} from '../shared/progression.ts';
import { WS_CLOSE_REPLACED } from '../shared/protocol.ts';
import { Lobby } from './lobby.ts';
import type { Conn, LobbyHooks } from './lobby.ts';
import { SweepRegistry, SweepableRateLimiter } from './rateLimiter.ts';
import { ProfileStore } from './store.ts';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '0.0.0.0';
const DEFAULT_DIST = resolve(import.meta.dirname, '..', 'dist');
const DEFAULT_DATA_DIR = process.env.DATA_DIR ?? resolve(process.cwd(), 'data', 'users');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
};
const COMPRESSIBLE: Record<string, true> = {
  '.html': true, '.js': true, '.css': true, '.json': true, '.map': true, '.svg': true,
};

const RATE = 40;
const BURST = 80;
const MAX_MESSAGE_BYTES = 8 * 1024;
const HEARTBEAT_MS = 30_000;
const MAX_API_BODY_BYTES = 16 * 1024;
const MAX_API_DISCARD_BYTES = 256 * 1024;
const DEFAULT_BODY_READ_TIMEOUT_MS = 10_000;
const MAX_LEADERBOARD_LIMIT = 200;
const DEFAULT_API_RATE_WINDOW_MS = 60_000;
const DEFAULT_API_RATE_MAX_REQUESTS = 240;
const DEFAULT_API_RATE_MAX_ENTRIES = 10_000;
const MAX_ETIQUETTE_LIMITER_ENTRIES = 10_000;

interface Entry {
  mtimeMs: number;
  body: Buffer;
  gzip: Buffer | null;
}

type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 408 | 413; error: string; closeConnection?: boolean };

export interface ApiRateLimitConfig {
  readonly windowMs?: number;
  readonly maxRequests?: number;
  readonly maxEntries?: number;
}

export interface AppServerOptions {
  dataDir?: string;
  distDir?: string;
  now?: () => number;
  apiRateLimit?: ApiRateLimitConfig;
  bodyReadTimeoutMs?: number;
}

export interface AppServer {
  server: Server;
  wss: WebSocketServer;
  lobby: Lobby;
  store: ProfileStore;
  close(): Promise<void>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown, closeConnection = false): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    ...(closeConnection ? { connection: 'close' } : {}),
  });
  res.end(body);
}

function decodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function extractClientIp(req: IncomingMessage): string {
  return req.socket?.remoteAddress ?? 'unknown';
}

export function readJsonBody(
  req: IncomingMessage,
  timeoutMs: number = DEFAULT_BODY_READ_TIMEOUT_MS,
): Promise<JsonBodyResult> {
  return new Promise((resolveBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let tooLarge = false;
    let done = false;

    const finish = (result: JsonBodyResult): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      req.removeListener('close', onClose);
      resolveBody(result);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, status: 408, error: 'request_timeout', closeConnection: true });
    }, Math.max(1, timeoutMs));
    timer.unref?.();

    const onData = (chunk: Buffer | string): void => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      total += buf.length;
      if (total > MAX_API_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        if (total > MAX_API_DISCARD_BYTES) {
          finish({ ok: false, status: 413, error: 'payload_too_large', closeConnection: true });
        }
        return;
      }
      chunks.push(buf);
    };

    const onEnd = (): void => {
      if (tooLarge) {
        finish({ ok: false, status: 413, error: 'payload_too_large' });
        return;
      }
      const text = Buffer.concat(chunks, total).toString('utf8');
      try {
        finish({ ok: true, value: JSON.parse(text) as unknown });
      } catch {
        finish({ ok: false, status: 400, error: 'invalid_json' });
      }
    };

    const onError = (): void => {
      finish({ ok: false, status: 400, error: 'invalid_json' });
    };

    const onClose = (): void => {
      if (!req.complete) {
        finish({ ok: false, status: 400, error: 'request_aborted', closeConnection: true });
      }
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('close', onClose);
  });
}

function createProgressionHooks(store: ProfileStore): LobbyHooks {
  return {
    resolvePlayerRating(name, variant) {
      return store.getVariantOnlineRating(name, variant);
    },
    resolveAuthorizedSeatLoadout(name, requested) {
      return store.resolveAuthorizedSeatLoadout(name, requested);
    },
    resolvePlayerMaintenance(name) {
      return store.getPlayerMaintenance(name);
    },
    onOnlineShot(event) {
      if (!store.isTrackableOnlinePlayer(event.playerName)) return;
      store.recordProgressForExistingOrEnsure(
        event.playerName,
        {
          kind: 'shot',
          recordId: event.recordId,
          variant: event.variant,
          mode: 'online',
          pots: event.pots,
          snookerBreak: event.snookerBreak,
          potStreak: event.potStreak,
          tags: event.tags,
          longPotAttempt: event.longPotAttempt,
          longPotMade: event.longPotMade,
          safetyAttempt: event.safetyAttempt,
          safetySuccess: event.safetySuccess,
          tpaMade: event.tpaMade,
          tpaErrors: event.tpaErrors,
          bigGold: event.bigGold,
          smallGold: event.smallGold,
          goldenBreak: event.goldenBreak,
          respotBlackWin: event.respotBlackWin,
          totalClearance: event.totalClearance,
          comebackSnookers: event.comebackSnookers,
        },
        true,
      );
    },
    onOnlineFrame(event) {
      for (const seat of event.seats) {
        if (!store.isTrackableOnlinePlayer(seat.name)) continue;
        store.recordProgressForExistingOrEnsure(
          seat.name,
          {
            kind: 'frame',
            recordId: event.recordId,
            variant: event.variant,
            mode: 'online',
            won: seat.won,
            cleanFrame: seat.cleanFrame,
            chaseDelta: seat.chaseDelta,
          },
          true,
        );
      }
    },
    onOnlineMatch(event) {
      store.recordOnlineMatch(event.seats, event.variant, event.recordId, event.tableTier);
    },
    onOnlineEtiquette(event) {
      return store.recordEtiquetteOutcome(
        event.playerName,
        event.variant,
        event.recordId,
        event.outcome,
        event.reason,
      );
    },
  };
}

interface HttpEtiquetteWindow {
  lastAt: number;
  allTimestamps: number[];
  ackTimestamps: number[];
}

const HTTP_ETIQUETTE_MIN_INTERVAL_MS = 1000;
const HTTP_ETIQUETTE_WINDOW_MS = 60_000;
const HTTP_ETIQUETTE_MAX_TOTAL = 6;
const HTTP_ETIQUETTE_MAX_ACKS = 4;

function checkHttpEtiquetteRateLimit(
  limiter: Map<string, HttpEtiquetteWindow>,
  userKey: string,
  outcome: 'acknowledged' | 'snubbed',
  currentNow: number,
): boolean {
  const cutoff = currentNow - HTTP_ETIQUETTE_WINDOW_MS;
  const entry = limiter.get(userKey);
  if (!entry) return true;
  entry.allTimestamps = entry.allTimestamps.filter((ts) => ts > cutoff);
  entry.ackTimestamps = entry.ackTimestamps.filter((ts) => ts > cutoff);
  if (entry.allTimestamps.length === 0) {
    limiter.delete(userKey);
    return true;
  }
  if (currentNow - entry.lastAt < HTTP_ETIQUETTE_MIN_INTERVAL_MS) return false;
  if (entry.allTimestamps.length >= HTTP_ETIQUETTE_MAX_TOTAL) return false;
  if (outcome === 'acknowledged' && entry.ackTimestamps.length >= HTTP_ETIQUETTE_MAX_ACKS) return false;
  return true;
}

export function pruneHttpEtiquetteLimiter(
  limiter: Map<string, HttpEtiquetteWindow>,
  currentNow: number,
): void {
  const cutoff = currentNow - HTTP_ETIQUETTE_WINDOW_MS;
  for (const [key, entry] of limiter) {
    entry.allTimestamps = entry.allTimestamps.filter((ts) => ts > cutoff);
    entry.ackTimestamps = entry.ackTimestamps.filter((ts) => ts > cutoff);
    if (entry.allTimestamps.length === 0) {
      limiter.delete(key);
    }
  }
}

function recordHttpEtiquetteUsage(
  limiter: Map<string, HttpEtiquetteWindow>,
  userKey: string,
  outcome: 'acknowledged' | 'snubbed',
  currentNow: number,
): void {
  const cutoff = currentNow - HTTP_ETIQUETTE_WINDOW_MS;
  const existing = limiter.get(userKey);
  const allTimestamps = (existing?.allTimestamps ?? []).filter((ts) => ts > cutoff);
  const ackTimestamps = (existing?.ackTimestamps ?? []).filter((ts) => ts > cutoff);
  allTimestamps.push(currentNow);
  if (outcome === 'acknowledged') {
    ackTimestamps.push(currentNow);
  }
  if (!existing && limiter.size >= MAX_ETIQUETTE_LIMITER_ENTRIES) {
    pruneHttpEtiquetteLimiter(limiter, currentNow);
    while (limiter.size >= MAX_ETIQUETTE_LIMITER_ENTRIES) {
      const oldestKey = limiter.keys().next().value;
      if (oldestKey === undefined) break;
      limiter.delete(oldestKey);
    }
  }
  limiter.delete(userKey);
  limiter.set(userKey, {
    lastAt: currentNow,
    allTimestamps,
    ackTimestamps,
  });
}

async function serveApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: ProfileStore,
  lobby: Lobby,
  now: () => number,
  httpEtiquetteLimiter: Map<string, HttpEtiquetteWindow>,
  apiMutationLimiter: SweepableRateLimiter,
  bodyReadTimeoutMs: number,
): Promise<void> {
  const parts = url.pathname.slice(1).split('/');
  const method = req.method ?? '';

  const enforceMutationRateLimit = (): boolean => {
    const ip = extractClientIp(req);
    if (!apiMutationLimiter.allow(ip, now())) {
      sendJson(res, 429, {
        error: 'rate_limited',
        message: '请求过于频繁，请稍后再试',
      });
      return false;
    }
    return true;
  };

  if (parts.length === 3 && parts[1] === 'auth' && parts[2] === 'login') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    if (!enforceMutationRateLimit()) return;
    const body = await readJsonBody(req, bodyReadTimeoutMs);
    if (!body.ok) {
      sendJson(res, body.status, { error: body.error }, body.closeConnection);
      return;
    }
    const normalized = parseLoginPayload(body.value);
    if (!normalized) {
      sendJson(res, 400, { error: 'invalid_username' });
      return;
    }
    const view = store.login(normalized.username);
    if (!view) {
      sendJson(res, 400, { error: 'invalid_username' });
      return;
    }
    sendJson(res, 200, view);
    return;
  }

  if (parts.length === 2 && parts[1] === 'leaderboard') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    const scope = parseLeaderboardScope(url.searchParams.get('scope'));
    const variant = parseLeaderboardVariant(url.searchParams.get('variant'));
    const viewer = url.searchParams.get('viewer') ?? undefined;
    const rawLimit = url.searchParams.get('limit');
    let limit = 50;
    if (rawLimit !== null && rawLimit.trim() !== '') {
      const parsed = Number(rawLimit);
      if (Number.isFinite(parsed) && parsed >= 0) {
        limit = Math.min(MAX_LEADERBOARD_LIMIT, Math.floor(parsed));
      }
    }
    sendJson(res, 200, store.getLeaderboard(scope, viewer, limit, variant));
    return;
  }

  if (parts.length === 3 && parts[1] === 'users') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    const username = decodeSegment(parts[2]);
    if (username === null || !normalizeUsername(username)) {
      sendJson(res, 400, { error: 'invalid_username' });
      return;
    }
    const view = store.getUser(username);
    if (!view) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    sendJson(res, 200, view);
    return;
  }

  if (parts.length === 4 && parts[1] === 'users' && parts[3] === 'loadout') {
    if (method !== 'PUT') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    if (!enforceMutationRateLimit()) return;
    const username = decodeSegment(parts[2]);
    if (username === null || !normalizeUsername(username)) {
      sendJson(res, 400, { error: 'invalid_username' });
      return;
    }
    const body = await readJsonBody(req, bodyReadTimeoutMs);
    if (!body.ok) {
      sendJson(res, body.status, { error: body.error }, body.closeConnection);
      return;
    }
    const updated = store.updateLoadout(username, body.value);
    if (!updated.ok) {
      const payload =
        updated.item !== undefined ? { error: updated.error, item: updated.item } : { error: updated.error };
      sendJson(res, updated.status, payload);
      return;
    }
    sendJson(res, 200, updated.view);
    return;
  }

  if (parts.length === 4 && parts[1] === 'users' && parts[3] === 'name') {
    if (method !== 'PUT') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    if (!enforceMutationRateLimit()) return;
    const username = decodeSegment(parts[2]);
    if (username === null || !normalizeUsername(username)) {
      sendJson(res, 400, { error: 'invalid_username' });
      return;
    }
    const body = await readJsonBody(req, bodyReadTimeoutMs);
    if (!body.ok) {
      sendJson(res, body.status, { error: body.error }, body.closeConnection);
      return;
    }
    const nextNorm = parseRenamePayload(body.value);
    if (!nextNorm) {
      sendJson(res, 400, { error: 'invalid_username' });
      return;
    }
    const renamed = store.renameUser(username, nextNorm.username);
    if (!renamed.ok) {
      sendJson(res, renamed.status, {
        error: renamed.error,
        ...(renamed.error === 'username_taken' ? { message: '该用户名已被占用，请换一个' } : {}),
      });
      return;
    }
    if (renamed.previousKey !== renamed.view.profile.key) {
      const limiterEntry = httpEtiquetteLimiter.get(renamed.previousKey);
      if (limiterEntry) {
        httpEtiquetteLimiter.delete(renamed.previousKey);
        httpEtiquetteLimiter.set(renamed.view.profile.key, limiterEntry);
      }
    }
    lobby.renameUser(renamed.previousKey, renamed.view.profile.username);
    sendJson(res, 200, renamed.view);
    return;
  }

  if (parts.length === 4 && parts[1] === 'users' && parts[3] === 'progress') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    if (!enforceMutationRateLimit()) return;
    const username = decodeSegment(parts[2]);
    const normalized = username !== null ? normalizeUsername(username) : null;
    if (username === null || !normalized) {
      sendJson(res, 400, { error: 'invalid_username' });
      return;
    }
    const existingView = store.getUser(username);
    if (!existingView) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    const body = await readJsonBody(req, bodyReadTimeoutMs);
    if (!body.ok) {
      sendJson(res, body.status, { error: body.error }, body.closeConnection);
      return;
    }
    const parsed = parseClientProgressEventResult(body.value);
    if (!parsed.ok) {
      if (parsed.reason === 'online_progress_server_authoritative') {
        sendJson(res, 403, {
          error: 'online_progress_server_authoritative',
          message: '联机战绩与礼仪由服务端权威结算，禁止客户端直接上报',
        });
        return;
      }
      sendJson(res, 400, { error: 'invalid_progress_event' });
      return;
    }
    const event = parsed.event;
    if (event.kind === 'etiquette') {
      const currentNow = now();
      if (
        !existingView.profile.recentRecordIds.includes(event.recordId) &&
        !checkHttpEtiquetteRateLimit(httpEtiquetteLimiter, normalized.key, event.outcome, currentNow)
      ) {
        sendJson(res, 429, {
          error: 'etiquette_rate_limited',
          message: '礼仪事件上报过于频繁，请稍后再试',
        });
        return;
      }
    }
    const recorded = store.recordClientProgress(username, event);
    if (!recorded.ok) {
      sendJson(res, recorded.status, {
        error: recorded.error,
        ...(recorded.message ? { message: recorded.message } : {}),
      });
      return;
    }
    if (event.kind === 'etiquette' && !recorded.result.duplicate) {
      recordHttpEtiquetteUsage(httpEtiquetteLimiter, normalized.key, event.outcome, now());
    }
    sendJson(res, 200, recorded.result);
    return;
  }

  sendJson(res, 404, { error: 'not_found' });
}

export function createAppServer(options: AppServerOptions = {}): AppServer {
  const distDir = options.distDir ?? DEFAULT_DIST;
  const now = options.now ?? Date.now;
  const bodyReadTimeoutMs = options.bodyReadTimeoutMs ?? DEFAULT_BODY_READ_TIMEOUT_MS;
  const store = new ProfileStore(options.dataDir ?? DEFAULT_DATA_DIR, now);
  const lobby = new Lobby(now, createProgressionHooks(store));
  const sweepRegistry = new SweepRegistry();
  const httpEtiquetteLimiter = new Map<string, HttpEtiquetteWindow>();
  sweepRegistry.register({
    prune(ts) {
      pruneHttpEtiquetteLimiter(httpEtiquetteLimiter, ts);
    },
  });
  const apiMutationLimiter = new SweepableRateLimiter({
    windowMs: options.apiRateLimit?.windowMs ?? DEFAULT_API_RATE_WINDOW_MS,
    maxRequests: options.apiRateLimit?.maxRequests ?? DEFAULT_API_RATE_MAX_REQUESTS,
    maxEntries: options.apiRateLimit?.maxEntries ?? DEFAULT_API_RATE_MAX_ENTRIES,
    registry: sweepRegistry,
  });
  const files = new Map<string, Entry>();

  async function load(filePath: string): Promise<Entry | null> {
    try {
      const info = await stat(filePath);
      if (!info.isFile()) return null;
      const hit = files.get(filePath);
      if (hit && hit.mtimeMs === info.mtimeMs) return hit;
      const body = await readFile(filePath);
      const gzip = COMPRESSIBLE[extname(filePath)] && body.length > 1024 ? gzipSync(body) : null;
      const entry: Entry = { mtimeMs: info.mtimeMs, body, gzip };
      files.set(filePath, entry);
      return entry;
    } catch {
      return null;
    }
  }

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const plain = (status: number, text: string): void => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
    };

    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      plain(400, 'bad request');
      return;
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      await serveApi(
        req,
        res,
        url,
        store,
        lobby,
        now,
        httpEtiquetteLimiter,
        apiMutationLimiter,
        bodyReadTimeoutMs,
      );
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      plain(405, 'method not allowed');
      return;
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      plain(400, 'bad request');
      return;
    }

    if (pathname === '/healthz') {
      plain(200, `ok ${lobby.roomCount}`);
      return;
    }

    const target = resolve(distDir, `.${pathname}`);
    if (target !== distDir && !target.startsWith(distDir + sep)) {
      plain(403, 'forbidden');
      return;
    }

    let filePath = extname(target) ? target : join(distDir, 'index.html');
    let entry = await load(filePath);
    if (!entry && extname(target)) {
      plain(404, 'not found');
      return;
    }
    if (!entry) {
      filePath = join(distDir, 'index.html');
      entry = await load(filePath);
    }
    if (!entry) {
      plain(503, 'The client has not been built yet: run "npm run build" first (or use "npm run dev").');
      return;
    }

    const gzip = entry.gzip && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    const body = gzip && entry.gzip ? entry.gzip : entry.body;
    res.writeHead(200, {
      'content-type': TYPES[extname(filePath)] ?? 'application/octet-stream',
      'content-length': body.length,
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      vary: 'accept-encoding',
      ...(gzip ? { 'content-encoding': 'gzip' } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  const server = createServer((req, res) => {
    serve(req, res).catch((err: unknown) => {
      console.error('http', err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE_BYTES });

  wss.on('connection', (ws: WebSocket) => {
    let alive = true;
    let budget = BURST;
    let last = now();
    const conn: Conn = {
      send(msg) {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
      },
      close() {
        ws.close(WS_CLOSE_REPLACED, 'replaced');
      },
    };
    const beat = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, HEARTBEAT_MS);

    ws.on('pong', () => {
      alive = true;
    });
    ws.on('message', (data, isBinary) => {
      const current = now();
      budget = Math.min(BURST, budget + ((current - last) * RATE) / 1000);
      last = current;
      if (isBinary || budget < 1) {
        ws.close(1008, 'policy');
        return;
      }
      budget -= 1;
      try {
        lobby.handle(conn, String(data));
      } catch (err) {
        console.error('ws', err);
        ws.close(1011, 'error');
      }
    });
    ws.on('close', () => {
      clearInterval(beat);
      lobby.drop(conn);
    });
    ws.on('error', () => ws.terminate());
  });

  const sweepTimer = setInterval(() => {
    lobby.sweep();
    sweepRegistry.sweepAll(now());
  }, 60_000);
  sweepTimer.unref();
  const etiquetteTickTimer = setInterval(() => lobby.tick(), 350);
  etiquetteTickTimer.unref();

  async function close(): Promise<void> {
    clearInterval(sweepTimer);
    clearInterval(etiquetteTickTimer);
    for (const ws of wss.clients) ws.close(1001, 'server shutting down');
    await new Promise<void>((resolveWss) => {
      wss.close(() => resolveWss());
    });
    server.closeAllConnections?.();
    await new Promise<void>((resolveServer) => {
      server.close(() => resolveServer());
    });
  }

  return { server, wss, lobby, store, close };
}

function isMainEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return (
      import.meta.url === pathToFileURL(resolve(entry)).href ||
      import.meta.url === pathToFileURL(realpathSync(entry)).href
    );
  } catch {
    return false;
  }
}

if (isMainEntry()) {
  const app = createAppServer();
  app.server.listen(PORT, HOST, () => {
    console.log(`snooker server listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
    if (HOST !== '0.0.0.0') return;
    for (const list of Object.values(networkInterfaces())) {
      for (const net of list ?? []) {
        if (net.family === 'IPv4' && !net.internal) console.log(`  on your network: http://${net.address}:${PORT}`);
      }
    }
  });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      app.close().finally(() => process.exit(0));
      setTimeout(() => process.exit(0), 1000).unref();
    });
  }
}
