import type { SqlStorageLike } from "./types.ts";

const DEFAULT_MAX_MEMORY_ENTRIES = 2_048;
const DEFAULT_MAX_SQLITE_ENTRIES = 100_000;
const SQLITE_TRIM_BATCH = 512;

export interface L2CacheEntry {
  status: number;
  contentType: string;
  bodyText: string;
  keyFormat: string;
  expiresAt: number;
}

export interface L2CacheHit {
  status: number;
  contentType: string;
  bodyText: string;
  keyFormat: string;
  remainingSec: number;
}

export interface L2CacheStats {
  memoryEntries: number;
  sqliteEntries: number;
  sqliteBytes: number;
  maxMemoryEntries: number;
  maxSqliteEntries: number;
}

export interface L2CacheOptions {
  maxMemoryEntries?: number;
  maxSqliteEntries?: number;
}

export class L2Cache {
  private readonly sql: SqlStorageLike | null;
  private readonly maxMemoryEntries: number;
  private readonly maxSqliteEntries: number;
  private readonly mem = new Map<string, L2CacheEntry>();

  constructor(sql: SqlStorageLike | null = null, options: L2CacheOptions = {}) {
    this.sql = sql;
    this.maxMemoryEntries = options.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES;
    this.maxSqliteEntries = options.maxSqliteEntries ?? DEFAULT_MAX_SQLITE_ENTRIES;
    if (this.sql) {
      this.initSchema();
    }
  }

  private initSchema(): void {
    this.sql!.exec(`
      CREATE TABLE IF NOT EXISTS relay_cache (
        cache_key TEXT PRIMARY KEY,
        status INTEGER NOT NULL,
        content_type TEXT NOT NULL,
        body TEXT NOT NULL,
        key_format TEXT NOT NULL DEFAULT '',
        expires_at INTEGER NOT NULL,
        touched_at INTEGER NOT NULL
      )
    `);
    this.sql!.exec("CREATE INDEX IF NOT EXISTS idx_relay_cache_expires ON relay_cache(expires_at)");
    this.sql!.exec("CREATE INDEX IF NOT EXISTS idx_relay_cache_touched ON relay_cache(touched_at)");
  }

  get(key: string, nowMs: number): L2CacheHit | null {
    const memHit = this.mem.get(key);
    if (memHit) {
      if (memHit.expiresAt > nowMs) {
        this.mem.delete(key);
        this.mem.set(key, memHit);
        return {
          status: memHit.status,
          contentType: memHit.contentType,
          bodyText: memHit.bodyText,
          keyFormat: memHit.keyFormat,
          remainingSec: Math.max(1, Math.floor((memHit.expiresAt - nowMs) / 1000)),
        };
      }
      this.mem.delete(key);
    }

    if (!this.sql) return null;

    let row: Record<string, unknown> | null = null;
    try {
      for (const r of this.sql.exec(
        "SELECT status, content_type, body, key_format, expires_at FROM relay_cache WHERE cache_key = ?",
        key,
      )) {
        row = r;
        break;
      }
    } catch {
      return null;
    }

    if (!row) return null;
    const expiresAt = Number(row.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) {
      try {
        this.sql.exec("DELETE FROM relay_cache WHERE cache_key = ?", key);
      } catch {
        // Best effort.
      }
      return null;
    }

    const entry: L2CacheEntry = {
      status: Number(row.status),
      contentType: String(row.content_type || "application/json; charset=utf-8"),
      bodyText: String(row.body || ""),
      keyFormat: String(row.key_format || ""),
      expiresAt,
    };
    this.putMemory(key, entry);

    try {
      this.sql.exec("UPDATE relay_cache SET touched_at = ? WHERE cache_key = ?", nowMs, key);
    } catch {
      // Best effort.
    }

    return {
      status: entry.status,
      contentType: entry.contentType,
      bodyText: entry.bodyText,
      keyFormat: entry.keyFormat,
      remainingSec: Math.max(1, Math.floor((expiresAt - nowMs) / 1000)),
    };
  }

  set(
    key: string,
    value: { status: number; contentType?: string; bodyText: string; keyFormat?: string },
    ttlSec: number,
    nowMs: number,
  ): void {
    if (!Number.isFinite(ttlSec) || ttlSec <= 0) return;
    const expiresAt = nowMs + Math.floor(ttlSec) * 1000;
    const entry: L2CacheEntry = {
      status: value.status,
      contentType: value.contentType || "application/json; charset=utf-8",
      bodyText: value.bodyText,
      keyFormat: value.keyFormat || "",
      expiresAt,
    };
    this.putMemory(key, entry);

    if (!this.sql) return;
    try {
      this.sql.exec(
        `INSERT OR REPLACE INTO relay_cache
          (cache_key, status, content_type, body, key_format, expires_at, touched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        key,
        entry.status,
        entry.contentType,
        entry.bodyText,
        entry.keyFormat,
        entry.expiresAt,
        nowMs,
      );
    } catch {
      // Never fail a live response on cache persistence errors.
    }
  }

  sweep(nowMs: number, activeEpochs?: { mediaEpoch: number; statusEpoch: number }): void {
    const mediaPrefix = activeEpochs ? `e${activeEpochs.mediaEpoch}:` : "";
    const statusPrefix = activeEpochs ? `s${activeEpochs.statusEpoch}:` : "";
    const isStaleEpoch = (key: string): boolean => {
      if (!activeEpochs) return false;
      if (key.startsWith("e")) return !key.startsWith(mediaPrefix);
      if (key.startsWith("s")) return !key.startsWith(statusPrefix);
      return false;
    };

    for (const [key, entry] of this.mem) {
      if (entry.expiresAt <= nowMs || isStaleEpoch(key)) this.mem.delete(key);
    }
    if (!this.sql) return;
    try {
      this.sql.exec("DELETE FROM relay_cache WHERE expires_at <= ?", nowMs);
      if (activeEpochs) {
        this.sql.exec(
          "DELETE FROM relay_cache WHERE (cache_key LIKE 'e%:%' AND cache_key NOT LIKE ?) OR (cache_key LIKE 's%:%' AND cache_key NOT LIKE ?)",
          `${mediaPrefix}%`,
          `${statusPrefix}%`,
        );
      }
      let total = 0;
      for (const r of this.sql.exec("SELECT COUNT(*) AS n FROM relay_cache")) {
        total = Number(r.n) || 0;
        break;
      }
      if (total > this.maxSqliteEntries) {
        const excess = Math.max(SQLITE_TRIM_BATCH, total - this.maxSqliteEntries);
        this.sql.exec(
          `DELETE FROM relay_cache WHERE cache_key IN (
            SELECT cache_key FROM relay_cache ORDER BY touched_at ASC LIMIT ?
          )`,
          excess,
        );
      }
    } catch {
      // Best effort.
    }
  }

  clear(): number {
    this.mem.clear();
    if (!this.sql) return 0;
    let deleted = 0;
    try {
      for (const r of this.sql.exec("SELECT COUNT(*) AS n FROM relay_cache")) {
        deleted = Number(r.n) || 0;
        break;
      }
      this.sql.exec("DELETE FROM relay_cache");
    } catch {
      // Best effort.
    }
    return deleted;
  }

  stats(nowMs = Date.now()): L2CacheStats {
    let activeMem = 0;
    for (const entry of this.mem.values()) {
      if (entry.expiresAt > nowMs) activeMem++;
    }
    let sqliteEntries = 0;
    let sqliteBytes = 0;
    if (this.sql) {
      try {
        for (const r of this.sql.exec(
          "SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(body)), 0) AS bytes FROM relay_cache WHERE expires_at > ?",
          nowMs,
        )) {
          sqliteEntries = Number(r.n) || 0;
          sqliteBytes = Number(r.bytes) || 0;
          break;
        }
      } catch {
        // Best effort.
      }
    }
    return {
      memoryEntries: activeMem,
      sqliteEntries,
      sqliteBytes,
      maxMemoryEntries: this.maxMemoryEntries,
      maxSqliteEntries: this.maxSqliteEntries,
    };
  }

  private putMemory(key: string, entry: L2CacheEntry): void {
    if (this.mem.has(key)) this.mem.delete(key);
    this.mem.set(key, entry);
    while (this.mem.size > this.maxMemoryEntries) {
      const oldestKey = this.mem.keys().next().value;
      if (oldestKey === undefined) break;
      this.mem.delete(oldestKey);
    }
  }
}
