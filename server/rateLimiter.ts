export interface Sweepable {
  prune(nowMs: number): void;
}

export class SweepRegistry {
  private readonly items: Sweepable[] = [];

  register<T extends Sweepable>(item: T): T {
    this.items.push(item);
    return item;
  }

  sweepAll(nowMs: number): void {
    for (const item of this.items) {
      item.prune(nowMs);
    }
  }

  get count(): number {
    return this.items.length;
  }
}

export interface SweepableRateLimiterOptions {
  readonly windowMs: number;
  readonly maxRequests: number;
  readonly maxEntries: number;
  readonly registry?: SweepRegistry;
}

interface RateWindowEntry {
  timestamps: number[];
  lastSeen: number;
}

/**
 * Bounded sliding-window rate limiter with TTL pruning and maxEntries eviction.
 * Optionally auto-registers with a SweepRegistry so periodic server sweeps
 * reclaim expired keys without unbounded memory growth.
 */
export class SweepableRateLimiter implements Sweepable {
  readonly windowMs: number;
  readonly maxRequests: number;
  readonly maxEntries: number;
  private readonly entries = new Map<string, RateWindowEntry>();

  constructor(options: SweepableRateLimiterOptions) {
    this.windowMs = Math.max(1, Math.floor(options.windowMs));
    this.maxRequests = Math.max(1, Math.floor(options.maxRequests));
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries));
    options.registry?.register(this);
  }

  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  allow(key: string, nowMs: number): boolean {
    const cutoff = nowMs - this.windowMs;
    const existing = this.entries.get(key);
    if (existing) {
      const fresh = existing.timestamps.filter((ts) => ts > cutoff);
      if (fresh.length >= this.maxRequests) {
        existing.timestamps = fresh;
        existing.lastSeen = nowMs;
        // Refresh insertion order so active offenders stay tracked while oldest idle entries evict first.
        this.entries.delete(key);
        this.entries.set(key, existing);
        return false;
      }
      fresh.push(nowMs);
      existing.timestamps = fresh;
      existing.lastSeen = nowMs;
      this.entries.delete(key);
      this.entries.set(key, existing);
      return true;
    }

    if (this.entries.size >= this.maxEntries) {
      this.prune(nowMs);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }

    this.entries.set(key, { timestamps: [nowMs], lastSeen: nowMs });
    return true;
  }

  prune(nowMs: number): number {
    const cutoff = nowMs - this.windowMs;
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.lastSeen <= cutoff) {
        this.entries.delete(key);
        removed += 1;
        continue;
      }
      const fresh = entry.timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.entries.delete(key);
        removed += 1;
      } else {
        entry.timestamps = fresh;
      }
    }
    return removed;
  }

  renameKey(oldKey: string, newKey: string): void {
    if (oldKey === newKey) return;
    const entry = this.entries.get(oldKey);
    if (!entry) return;
    this.entries.delete(oldKey);
    this.entries.set(newKey, entry);
  }
}
