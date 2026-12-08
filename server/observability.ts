export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  readonly ts: string;
  readonly level: LogLevel;
  readonly event: string;
  readonly [field: string]: unknown;
}

export type LogSink = (line: string, entry: LogEntry) => void;

export interface LoggerOptions {
  readonly sink?: LogSink;
  readonly minLevel?: LogLevel;
  readonly now?: () => number;
}

export interface StructuredLogger {
  log(level: LogLevel, event: string, fields?: Readonly<Record<string, unknown>>): void;
  debug(event: string, fields?: Readonly<Record<string, unknown>>): void;
  info(event: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(event: string, fields?: Readonly<Record<string, unknown>>): void;
  error(event: string, fields?: Readonly<Record<string, unknown>>): void;
}

const LOG_LEVEL_WEIGHT: Readonly<Record<LogLevel, number>> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function defaultLogSink(line: string, entry: LogEntry): void {
  const stream = entry.level === 'warn' || entry.level === 'error' ? process.stderr : process.stdout;
  stream.write(`${line}\n`);
}

export function serializeError(err: unknown): { name?: string; message: string; code?: string } {
  if (err instanceof Error) {
    const out: { name?: string; message: string; code?: string } = {
      name: err.name,
      message: err.message,
    };
    const code = (err as NodeJS.ErrnoException).code;
    if (typeof code === 'string' && code.length > 0) {
      out.code = code;
    }
    return out;
  }
  return { message: String(err) };
}

function safeJsonLine(entry: LogEntry): string {
  try {
    return JSON.stringify(entry);
  } catch {
    return JSON.stringify({
      ts: entry.ts,
      level: entry.level,
      event: entry.event,
      serializationError: true,
    });
  }
}

export function createLogger(options: LoggerOptions = {}): StructuredLogger {
  const sink = options.sink ?? defaultLogSink;
  const minWeight = LOG_LEVEL_WEIGHT[options.minLevel ?? 'info'];
  const now = options.now ?? Date.now;

  const log = (level: LogLevel, event: string, fields?: Readonly<Record<string, unknown>>): void => {
    if (LOG_LEVEL_WEIGHT[level] < minWeight) return;
    const raw: Record<string, unknown> = {
      ts: new Date(now()).toISOString(),
      level,
      event,
    };
    if (fields) {
      for (const [k, v] of Object.entries(fields)) {
        if (k === 'ts' || k === 'level' || k === 'event' || v === undefined) continue;
        raw[k] = v;
      }
    }
    const entry = raw as LogEntry;
    sink(safeJsonLine(entry), entry);
  };

  return {
    log,
    debug(event, fields) {
      log('debug', event, fields);
    },
    info(event, fields) {
      log('info', event, fields);
    },
    warn(event, fields) {
      log('warn', event, fields);
    },
    error(event, fields) {
      log('error', event, fields);
    },
  };
}

const NOOP_LOGGER: StructuredLogger = {
  log() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
};

export function createNoopLogger(): StructuredLogger {
  return NOOP_LOGGER;
}

export const DEFAULT_LATENCY_WINDOW_SIZE = 256;

export interface ServerMetricsOptions {
  readonly now?: () => number;
  readonly latencyWindowSize?: number;
}

export interface MetricsSnapshotExtra {
  readonly activeRooms?: number;
  readonly activeWsConnections?: number;
  readonly desyncStored?: number;
  readonly nowMs?: number;
}

export interface LatencySummary {
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
}

export interface ServerMetricsSnapshot {
  readonly uptimeSec: number;
  readonly http: {
    readonly requestsTotal: number;
    readonly status2xx: number;
    readonly status3xx: number;
    readonly status4xx: number;
    readonly status5xx: number;
    readonly statusOther: number;
    readonly latencyMs: LatencySummary;
  };
  readonly ws: {
    readonly activeConnections: number;
    readonly connectionsTotal: number;
    readonly messagesHandled: number;
    readonly policyCloses: number;
    readonly handlerErrors: number;
  };
  readonly game: {
    readonly activeRooms: number;
    readonly roomsCreated: number;
    readonly roomsSwept: number;
    readonly shotsProcessed: number;
    readonly shotsRejected: number;
  };
  readonly diagnostics: {
    readonly desyncReportsReceived: number;
    readonly desyncReportsStored: number;
    readonly corruptProfilesSkipped: number;
  };
}

function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function nearestRankPercentile(sortedAsc: readonly number[], quantile: number): number {
  const n = sortedAsc.length;
  if (n === 0) return 0;
  const idx = Math.min(n - 1, Math.max(0, Math.ceil(quantile * n) - 1));
  return sortedAsc[idx];
}

export class ServerMetrics {
  private readonly now: () => number;
  private readonly startedAtMs: number;
  private readonly latencyCapacity: number;
  private readonly latencySamples: number[];
  private latencyWriteIdx = 0;
  private latencyCount = 0;

  private httpRequestsTotal = 0;
  private httpStatus2xx = 0;
  private httpStatus3xx = 0;
  private httpStatus4xx = 0;
  private httpStatus5xx = 0;
  private httpStatusOther = 0;

  private wsActiveConnections = 0;
  private wsConnectionsTotal = 0;
  private wsMessagesHandled = 0;
  private wsPolicyCloses = 0;
  private wsHandlerErrors = 0;

  private roomsCreated = 0;
  private roomsSwept = 0;
  private shotsProcessed = 0;
  private shotsRejected = 0;

  private desyncReportsReceived = 0;
  private corruptProfilesSkipped = 0;

  constructor(options: ServerMetricsOptions = {}) {
    this.now = options.now ?? Date.now;
    this.startedAtMs = this.now();
    this.latencyCapacity = Math.max(1, Math.floor(options.latencyWindowSize ?? DEFAULT_LATENCY_WINDOW_SIZE));
    this.latencySamples = new Array<number>(this.latencyCapacity).fill(0);
  }

  getUptimeSec(nowMs: number = this.now()): number {
    return Math.max(0, Math.floor((nowMs - this.startedAtMs) / 1000));
  }

  recordHttpRequest(statusCode: number, durationMs: number): void {
    this.httpRequestsTotal += 1;
    if (statusCode >= 200 && statusCode < 300) {
      this.httpStatus2xx += 1;
    } else if (statusCode >= 300 && statusCode < 400) {
      this.httpStatus3xx += 1;
    } else if (statusCode >= 400 && statusCode < 500) {
      this.httpStatus4xx += 1;
    } else if (statusCode >= 500 && statusCode < 600) {
      this.httpStatus5xx += 1;
    } else {
      this.httpStatusOther += 1;
    }

    const sample = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
    this.latencySamples[this.latencyWriteIdx] = sample;
    this.latencyWriteIdx = (this.latencyWriteIdx + 1) % this.latencyCapacity;
    if (this.latencyCount < this.latencyCapacity) {
      this.latencyCount += 1;
    }
  }

  recordWsConnect(): void {
    this.wsActiveConnections += 1;
    this.wsConnectionsTotal += 1;
  }

  recordWsDisconnect(): void {
    this.wsActiveConnections = Math.max(0, this.wsActiveConnections - 1);
  }

  recordWsMessage(): void {
    this.wsMessagesHandled += 1;
  }

  recordWsPolicyClose(): void {
    this.wsPolicyCloses += 1;
  }

  recordWsHandlerError(): void {
    this.wsHandlerErrors += 1;
  }

  recordRoomCreated(): void {
    this.roomsCreated += 1;
  }

  recordRoomSwept(): void {
    this.roomsSwept += 1;
  }

  recordShotProcessed(): void {
    this.shotsProcessed += 1;
  }

  recordShotRejected(): void {
    this.shotsRejected += 1;
  }

  recordDesyncReport(): void {
    this.desyncReportsReceived += 1;
  }

  recordCorruptProfileSkipped(): void {
    this.corruptProfilesSkipped += 1;
  }

  private computeLatencySummary(): LatencySummary {
    if (this.latencyCount === 0) {
      return { count: 0, p50: 0, p95: 0, max: 0 };
    }
    const sorted = this.latencySamples.slice(0, this.latencyCount).sort((a, b) => a - b);
    return {
      count: this.latencyCount,
      p50: roundMs(nearestRankPercentile(sorted, 0.5)),
      p95: roundMs(nearestRankPercentile(sorted, 0.95)),
      max: roundMs(sorted[sorted.length - 1]),
    };
  }

  snapshot(extra: MetricsSnapshotExtra = {}): ServerMetricsSnapshot {
    const uptimeSec = this.getUptimeSec(extra.nowMs ?? this.now());
    const activeWsConnections =
      extra.activeWsConnections !== undefined
        ? Math.max(0, Math.floor(extra.activeWsConnections))
        : this.wsActiveConnections;
    const activeRooms = extra.activeRooms !== undefined ? Math.max(0, Math.floor(extra.activeRooms)) : 0;
    const desyncReportsStored =
      extra.desyncStored !== undefined ? Math.max(0, Math.floor(extra.desyncStored)) : 0;

    return {
      uptimeSec,
      http: {
        requestsTotal: this.httpRequestsTotal,
        status2xx: this.httpStatus2xx,
        status3xx: this.httpStatus3xx,
        status4xx: this.httpStatus4xx,
        status5xx: this.httpStatus5xx,
        statusOther: this.httpStatusOther,
        latencyMs: this.computeLatencySummary(),
      },
      ws: {
        activeConnections: activeWsConnections,
        connectionsTotal: this.wsConnectionsTotal,
        messagesHandled: this.wsMessagesHandled,
        policyCloses: this.wsPolicyCloses,
        handlerErrors: this.wsHandlerErrors,
      },
      game: {
        activeRooms,
        roomsCreated: this.roomsCreated,
        roomsSwept: this.roomsSwept,
        shotsProcessed: this.shotsProcessed,
        shotsRejected: this.shotsRejected,
      },
      diagnostics: {
        desyncReportsReceived: this.desyncReportsReceived,
        desyncReportsStored,
        corruptProfilesSkipped: this.corruptProfilesSkipped,
      },
    };
  }

  toPrometheusText(extra: MetricsSnapshotExtra = {}): string {
    const snap = this.snapshot(extra);
    const lines: string[] = [
      '# HELP snooker_uptime_seconds Process uptime in seconds.',
      '# TYPE snooker_uptime_seconds gauge',
      `snooker_uptime_seconds ${snap.uptimeSec}`,
      '# HELP snooker_http_requests_total Total HTTP requests handled by status class.',
      '# TYPE snooker_http_requests_total counter',
      `snooker_http_requests_total{status_class="2xx"} ${snap.http.status2xx}`,
      `snooker_http_requests_total{status_class="3xx"} ${snap.http.status3xx}`,
      `snooker_http_requests_total{status_class="4xx"} ${snap.http.status4xx}`,
      `snooker_http_requests_total{status_class="5xx"} ${snap.http.status5xx}`,
      `snooker_http_requests_total{status_class="other"} ${snap.http.statusOther}`,
      '# HELP snooker_http_request_duration_ms Bounded sliding-window HTTP request latency in milliseconds.',
      '# TYPE snooker_http_request_duration_ms gauge',
      `snooker_http_request_duration_ms{stat="p50"} ${snap.http.latencyMs.p50}`,
      `snooker_http_request_duration_ms{stat="p95"} ${snap.http.latencyMs.p95}`,
      `snooker_http_request_duration_ms{stat="max"} ${snap.http.latencyMs.max}`,
      '# HELP snooker_http_request_duration_window_samples Number of samples in the HTTP latency ring buffer.',
      '# TYPE snooker_http_request_duration_window_samples gauge',
      `snooker_http_request_duration_window_samples ${snap.http.latencyMs.count}`,
      '# HELP snooker_ws_connections_active Current number of active WebSocket connections.',
      '# TYPE snooker_ws_connections_active gauge',
      `snooker_ws_connections_active ${snap.ws.activeConnections}`,
      '# HELP snooker_ws_connections_total Total WebSocket connections accepted.',
      '# TYPE snooker_ws_connections_total counter',
      `snooker_ws_connections_total ${snap.ws.connectionsTotal}`,
      '# HELP snooker_ws_messages_handled_total Total WebSocket messages dispatched to lobby.',
      '# TYPE snooker_ws_messages_handled_total counter',
      `snooker_ws_messages_handled_total ${snap.ws.messagesHandled}`,
      '# HELP snooker_ws_policy_closes_total Total WebSocket connections closed due to rate-limit or policy violations.',
      '# TYPE snooker_ws_policy_closes_total counter',
      `snooker_ws_policy_closes_total ${snap.ws.policyCloses}`,
      '# HELP snooker_ws_handler_errors_total Total uncaught WebSocket handler errors.',
      '# TYPE snooker_ws_handler_errors_total counter',
      `snooker_ws_handler_errors_total ${snap.ws.handlerErrors}`,
      '# HELP snooker_rooms_active Current number of active lobby rooms.',
      '# TYPE snooker_rooms_active gauge',
      `snooker_rooms_active ${snap.game.activeRooms}`,
      '# HELP snooker_rooms_created_total Total lobby rooms created.',
      '# TYPE snooker_rooms_created_total counter',
      `snooker_rooms_created_total ${snap.game.roomsCreated}`,
      '# HELP snooker_rooms_swept_total Total expired lobby rooms swept.',
      '# TYPE snooker_rooms_swept_total counter',
      `snooker_rooms_swept_total ${snap.game.roomsSwept}`,
      '# HELP snooker_shots_processed_total Total authoritative shots accepted and simulated.',
      '# TYPE snooker_shots_processed_total counter',
      `snooker_shots_processed_total ${snap.game.shotsProcessed}`,
      '# HELP snooker_shots_rejected_total Total shot requests rejected by the lobby.',
      '# TYPE snooker_shots_rejected_total counter',
      `snooker_shots_rejected_total ${snap.game.shotsRejected}`,
      '# HELP snooker_desync_reports_total Total client hash-mismatch desync reports received.',
      '# TYPE snooker_desync_reports_total counter',
      `snooker_desync_reports_total ${snap.diagnostics.desyncReportsReceived}`,
      '# HELP snooker_desync_reports_stored Number of recent desync reports retained in ring buffer.',
      '# TYPE snooker_desync_reports_stored gauge',
      `snooker_desync_reports_stored ${snap.diagnostics.desyncReportsStored}`,
      '# HELP snooker_corrupt_profiles_skipped_total Total corrupt profile files skipped at startup.',
      '# TYPE snooker_corrupt_profiles_skipped_total counter',
      `snooker_corrupt_profiles_skipped_total ${snap.diagnostics.corruptProfilesSkipped}`,
    ];
    return `${lines.join('\n')}\n`;
  }
}

export const MAX_DESYNC_REPORTS = 64;
const MAX_SHORT_STR_LEN = 32;
const MAX_ROOM_CODE_LEN = 16;
const MAX_SEAT_INDEX = 16;
const MAX_SHOT_NO = 1_000_000;
const MAX_SCORES_LEN = 16;
const MAX_ON_COUNT = 64;
const MAX_CMD_DEPTH = 4;
const MAX_CMD_KEYS = 32;
const MAX_CMD_ARRAY_LEN = 32;
const MAX_CMD_STRING_LEN = 128;
const MAX_CMD_JSON_BYTES = 2048;

export interface DesyncPreStateSummary {
  readonly phase: string;
  readonly turn: number;
  readonly scores: readonly number[];
  readonly onCount: number;
}

export interface DesyncReportPayload {
  readonly variant: string;
  readonly mode: string;
  readonly roomCode?: string;
  readonly seat?: number | null;
  readonly shotNo: number;
  readonly expectedHash: number;
  readonly actualHash: number;
  readonly seed?: number;
  readonly cmd?: Readonly<Record<string, unknown>>;
  readonly preStateSummary?: DesyncPreStateSummary;
  readonly clientTs?: number;
}

export interface StoredDesyncReport {
  readonly id: string;
  readonly receivedAt: number;
  readonly report: DesyncReportPayload;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyBoundedString(value: unknown, maxLen: number): value is string {
  if (typeof value !== 'string' || value.length > maxLen) return false;
  return value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sanitizeJsonValue(value: unknown, depth: number): { ok: true; value: unknown } | { ok: false } {
  if (value === null || typeof value === 'boolean') {
    return { ok: true, value };
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { ok: true, value } : { ok: false };
  }
  if (typeof value === 'string') {
    return value.length <= MAX_CMD_STRING_LEN ? { ok: true, value } : { ok: false };
  }
  if (depth >= MAX_CMD_DEPTH) {
    return { ok: false };
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_CMD_ARRAY_LEN) return { ok: false };
    const out: unknown[] = [];
    for (const item of value) {
      const sanitized = sanitizeJsonValue(item, depth + 1);
      if (!sanitized.ok) return { ok: false };
      out.push(sanitized.value);
    }
    return { ok: true, value: out };
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value);
    if (keys.length > MAX_CMD_KEYS) return { ok: false };
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') return { ok: false };
      if (key.length > MAX_SHORT_STR_LEN) return { ok: false };
      const sanitized = sanitizeJsonValue(value[key], depth + 1);
      if (!sanitized.ok) return { ok: false };
      out[key] = sanitized.value;
    }
    return { ok: true, value: { ...out } };
  }
  return { ok: false };
}

function parsePreStateSummary(raw: unknown): DesyncPreStateSummary | null {
  if (!isPlainRecord(raw)) return null;
  if (!isNonEmptyBoundedString(raw.phase, MAX_SHORT_STR_LEN)) return null;
  if (
    typeof raw.turn !== 'number' ||
    !Number.isInteger(raw.turn) ||
    raw.turn < 0 ||
    raw.turn > MAX_SEAT_INDEX
  ) {
    return null;
  }
  if (!Array.isArray(raw.scores) || raw.scores.length > MAX_SCORES_LEN) return null;
  const scores: number[] = [];
  for (const score of raw.scores) {
    if (!isFiniteNumber(score)) return null;
    scores.push(score);
  }
  if (
    typeof raw.onCount !== 'number' ||
    !Number.isInteger(raw.onCount) ||
    raw.onCount < 0 ||
    raw.onCount > MAX_ON_COUNT
  ) {
    return null;
  }
  return {
    phase: raw.phase.trim(),
    turn: raw.turn,
    scores,
    onCount: raw.onCount,
  };
}

export function parseDesyncReportPayload(raw: unknown): DesyncReportPayload | null {
  if (!isPlainRecord(raw)) return null;
  if (!isNonEmptyBoundedString(raw.variant, MAX_SHORT_STR_LEN)) return null;
  if (!isNonEmptyBoundedString(raw.mode, MAX_SHORT_STR_LEN)) return null;
  if (
    typeof raw.shotNo !== 'number' ||
    !Number.isInteger(raw.shotNo) ||
    raw.shotNo < 0 ||
    raw.shotNo > MAX_SHOT_NO
  ) {
    return null;
  }
  if (!isFiniteNumber(raw.expectedHash)) return null;
  if (!isFiniteNumber(raw.actualHash)) return null;

  let roomCode: string | undefined;
  if (raw.roomCode !== undefined && raw.roomCode !== null) {
    if (typeof raw.roomCode !== 'string' || raw.roomCode.length > MAX_ROOM_CODE_LEN) return null;
    const trimmed = raw.roomCode.trim();
    if (trimmed.length > 0) roomCode = trimmed;
  }

  let seat: number | null | undefined;
  if (raw.seat !== undefined) {
    if (raw.seat === null) {
      seat = null;
    } else if (
      typeof raw.seat === 'number' &&
      Number.isInteger(raw.seat) &&
      raw.seat >= 0 &&
      raw.seat <= MAX_SEAT_INDEX
    ) {
      seat = raw.seat;
    } else {
      return null;
    }
  }

  let seed: number | undefined;
  if (raw.seed !== undefined && raw.seed !== null) {
    if (!isFiniteNumber(raw.seed)) return null;
    seed = raw.seed;
  }

  let cmd: Record<string, unknown> | undefined;
  if (raw.cmd !== undefined && raw.cmd !== null) {
    if (!isPlainRecord(raw.cmd)) return null;
    const sanitized = sanitizeJsonValue(raw.cmd, 0);
    if (!sanitized.ok || !isPlainRecord(sanitized.value)) return null;
    if (Buffer.byteLength(JSON.stringify(sanitized.value), 'utf8') > MAX_CMD_JSON_BYTES) {
      return null;
    }
    cmd = sanitized.value;
  }

  let preStateSummary: DesyncPreStateSummary | undefined;
  if (raw.preStateSummary !== undefined && raw.preStateSummary !== null) {
    const parsedSummary = parsePreStateSummary(raw.preStateSummary);
    if (!parsedSummary) return null;
    preStateSummary = parsedSummary;
  }

  let clientTs: number | undefined;
  if (raw.clientTs !== undefined && raw.clientTs !== null) {
    if (!isFiniteNumber(raw.clientTs)) return null;
    clientTs = raw.clientTs;
  }

  return {
    variant: raw.variant.trim(),
    mode: raw.mode.trim(),
    shotNo: raw.shotNo,
    expectedHash: raw.expectedHash,
    actualHash: raw.actualHash,
    ...(roomCode !== undefined ? { roomCode } : {}),
    ...(seat !== undefined ? { seat } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...(cmd !== undefined ? { cmd } : {}),
    ...(preStateSummary !== undefined ? { preStateSummary } : {}),
    ...(clientTs !== undefined ? { clientTs } : {}),
  };
}

export class DesyncDiagnosticsStore {
  readonly maxEntries: number;
  private readonly buffer: Array<StoredDesyncReport | undefined>;
  private writeIdx = 0;
  private count = 0;
  private totalReceived = 0;

  constructor(maxEntries: number = MAX_DESYNC_REPORTS) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.buffer = new Array<StoredDesyncReport | undefined>(this.maxEntries);
  }

  get size(): number {
    return this.count;
  }

  get total(): number {
    return this.totalReceived;
  }

  add(report: DesyncReportPayload, receivedAt: number): StoredDesyncReport {
    this.totalReceived += 1;
    const record: StoredDesyncReport = {
      id: `desync-${this.totalReceived}`,
      receivedAt,
      report,
    };
    this.buffer[this.writeIdx] = record;
    this.writeIdx = (this.writeIdx + 1) % this.maxEntries;
    if (this.count < this.maxEntries) {
      this.count += 1;
    }
    return record;
  }

  list(): StoredDesyncReport[] {
    if (this.count === 0) return [];
    const start = this.count < this.maxEntries ? 0 : this.writeIdx;
    const out: StoredDesyncReport[] = [];
    for (let i = 0; i < this.count; i++) {
      const entry = this.buffer[(start + i) % this.maxEntries];
      if (entry) out.push(entry);
    }
    return out;
  }

  latest(): StoredDesyncReport | null {
    if (this.count === 0) return null;
    const lastIdx = (this.writeIdx - 1 + this.maxEntries) % this.maxEntries;
    return this.buffer[lastIdx] ?? null;
  }
}
