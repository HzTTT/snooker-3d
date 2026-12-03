// HTTP server for the built client plus the WebSocket endpoint of the game rooms.
//   node server/index.ts            (PORT, HOST from the environment; default 0.0.0.0:8787)

import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';

import { Lobby } from './lobby.ts';
import type { Conn } from './lobby.ts';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '0.0.0.0';
const DIST = resolve(import.meta.dirname, '..', 'dist');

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
};
const COMPRESSIBLE: Record<string, true> = {
  '.html': true, '.js': true, '.css': true, '.json': true, '.map': true, '.svg': true,
};

/** Messages a connection may send per second, and how many it may send in one burst. */
const RATE = 40;
const BURST = 80;
const MAX_MESSAGE_BYTES = 8 * 1024;
const HEARTBEAT_MS = 30_000;

interface Entry {
  mtimeMs: number;
  body: Buffer;
  gzip: Buffer | null;
}

const files = new Map<string, Entry>();

async function load(path: string): Promise<Entry | null> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return null;
    const hit = files.get(path);
    if (hit && hit.mtimeMs === info.mtimeMs) return hit;
    const body = await readFile(path);
    const gzip = COMPRESSIBLE[extname(path)] && body.length > 1024 ? gzipSync(body) : null;
    const entry: Entry = { mtimeMs: info.mtimeMs, body, gzip };
    files.set(path, entry);
    return entry;
  } catch {
    return null;
  }
}

async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const plain = (status: number, text: string): void => {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    plain(405, 'method not allowed');
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    plain(400, 'bad request');
    return;
  }
  if (pathname === '/healthz') {
    plain(200, `ok ${lobby.roomCount}`);
    return;
  }
  const target = resolve(DIST, `.${pathname}`);
  if (target !== DIST && !target.startsWith(DIST + sep)) {
    plain(403, 'forbidden');
    return;
  }
  // Anything that is not a file is a route of the single-page client.
  let path = extname(target) ? target : join(DIST, 'index.html');
  let entry = await load(path);
  if (!entry && extname(target)) {
    plain(404, 'not found');
    return;
  }
  if (!entry) {
    path = join(DIST, 'index.html');
    entry = await load(path);
  }
  if (!entry) {
    plain(503, 'The client has not been built yet: run "npm run build" first (or use "npm run dev").');
    return;
  }
  const gzip = entry.gzip && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const body = gzip && entry.gzip ? entry.gzip : entry.body;
  res.writeHead(200, {
    'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
    'content-length': body.length,
    'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    vary: 'accept-encoding',
    ...(gzip ? { 'content-encoding': 'gzip' } : {}),
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

const lobby = new Lobby();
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
  let last = Date.now();
  const conn: Conn = {
    send(msg) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    },
    // 4000 tells the client that its seat was taken over by another connection: it must not reconnect.
    close() {
      ws.close(4000, 'replaced');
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
    const now = Date.now();
    budget = Math.min(BURST, budget + ((now - last) * RATE) / 1000);
    last = now;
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

setInterval(() => lobby.sweep(), 60_000).unref();

server.listen(PORT, HOST, () => {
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
    for (const ws of wss.clients) ws.close(1001, 'server shutting down');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
