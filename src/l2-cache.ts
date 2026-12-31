import type { SqlStorageLike } from "./types.ts";

export type L2CacheTier = "key" | "media" | "large" | "other";

export const DEFAULT_MAX_MEMORY_ENTRIES = 16_384;
export const DEFAULT_MAX_MEMORY_BYTES = 12 * 1024 * 1024;
export const DEFAULT_MAX_MEMORY_ENTRY_BYTES = 2_048;
export const DEFAULT_COMPRESS_THRESHOLD_BYTES = 2_048;
export const DEFAULT_TOUCH_INTERVAL_MS = 6 * 3600 * 1000;
export const DEFAULT_MAX_SQLITE_BYTES = 1_500 * 1024 * 1024;
export const DEFAULT_TIER_MAX_ENTRIES: Readonly<Record<L2CacheTier, number>> = Object.freeze({
  key: 1_000_000,
  media: 300_000,
  large: 200_000,
  other: 10_000,
});
export const DEFAULT_MAX_SQLITE_ENTRIES =
  DEFAULT_TIER_MAX_ENTRIES.key +
  DEFAULT_TIER_MAX_ENTRIES.media +
  DEFAULT_TIER_MAX_ENTRIES.large +
  DEFAULT_TIER_MAX_ENTRIES.other;

const SQLITE_TRIM_BATCH = 512;
const BYTE_EVICTION_ORDER: readonly L2CacheTier[] = ["large", "other", "media", "key"];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface L2CacheEntry {
  status: number;
  contentType: string;
  bodyText: string;
  keyFormat: string;
  expiresAt: number;
  byteSize: number;
}

export interface L2CacheHit {
  status: number;
  contentType: string;
  bodyText: string;
  keyFormat: string;
  remainingSec: number;
}

export interface L2TierStats {
  entries: number;
  bytes: number;
  maxEntries: number;
}

export interface L2CacheStats {
  memoryEntries: number;
  memoryBytes: number;
  sqliteEntries: number;
  sqliteBytes: number;
  compressedEntries: number;
  maxMemoryEntries: number;
  maxMemoryBytes: number;
  maxSqliteEntries: number;
  maxSqliteBytes: number;
  tiers: Record<L2CacheTier, L2TierStats>;
}

export interface L2CacheOptions {
  maxMemoryEntries?: number;
  maxMemoryBytes?: number;
  maxMemoryEntryBytes?: number;
  maxSqliteEntries?: number;
  maxSqliteBytes?: number;
  tierMaxEntries?: Partial<Record<L2CacheTier, number>>;
  compressThresholdBytes?: number;
  touchIntervalMs?: number;
}

export function classifyL2Tier(cacheKey: string, routeKind?: string): L2CacheTier {
  if (routeKind) {
    switch (routeKind) {
      case "key":
      case "mv-key":
      case "prefetch-key":
        return "key";
      case "m3u8":
      case "webplayback":
        return "media";
      case "lyrics":
      case "classic":
        return "large";
      default:
        return "other";
    }
  }
  const key = String(cacheKey || "");
  if (key.includes("/v1/key") || key.includes("/v1/mv-key")) return "key";
  if (key.includes("/v1/m3u8") || key.includes("/v1/webplayback")) return "media";
  if (key.includes("/v1/lyrics") || key.includes("/v1/classic")) return "large";
  return "other";
}

function toUint8Array(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return null;
}

async function readStreamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function pipeThroughTransform(
  input: Uint8Array,
  transform: TransformStream<Uint8Array, Uint8Array>,
): Promise<Uint8Array | null> {
  const writer = transform.writable.getWriter();
  const readPromise = readStreamBytes(transform.readable).catch(() => null);
  const writePromise = (async () => {
    try {
      await writer.write(input);
      await writer.close();
      return true;
    } catch {
      try {
        await writer.abort();
      } catch {
        // Ignore secondary abort errors.
      }
      return false;
    } finally {
      writer.releaseLock();
    }
  })();
  const [wroteOk, out] = await Promise.all([writePromise, readPromise]);
  return wroteOk ? out : null;
}

async function gzipBytes(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== "function") return null;
  try {
    return await pipeThroughTransform(input, new CompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>);
  } catch {
    return null;
  }
}

async function gunzipToString(input: Uint8Array): Promise<string | null> {
  if (typeof DecompressionStream !== "function") return null;
  try {
    const plain = await pipeThroughTransform(input, new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>);
    return plain ? textDecoder.decode(plain) : null;
  } catch {
    return null;
  }
}

export class L2Cache {
  private readonly sql: SqlStorageLike | null;
  private readonly maxMemoryEntries: number;
  private readonly maxMemoryBytes: number;
  private readonly maxMemoryEntryBytes: number;
  private readonly maxSqliteEntries: number;
  private readonly hasExplicitMaxSqliteEntries: boolean;
  private readonly maxSqliteBytes: number;
  private readonly tierMaxEntries: Record<L2CacheTier, number>;
  private readonly compressThresholdBytes: number;
  private readonly touchIntervalMs: number;
  private readonly mem = new Map<string, L2CacheEntry>();
  private memBytes = 0;

  constructor(sql: SqlStorageLike | null = null, options: L2CacheOptions = {}) {
    this.sql = sql;
    this.maxMemoryEntries = options.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES;
    this.maxMemoryBytes = options.maxMemoryBytes ?? DEFAULT_MAX_MEMORY_BYTES;
    this.maxMemoryEntryBytes = options.maxMemoryEntryBytes ?? DEFAULT_MAX_MEMORY_ENTRY_BYTES;
    this.tierMaxEntries = {
      key: options.tierMaxEntries?.key ?? DEFAULT_TIER_MAX_ENTRIES.key,
      media: options.tierMaxEntries?.media ?? DEFAULT_TIER_MAX_ENTRIES.media,
      large: options.tierMaxEntries?.large ?? DEFAULT_TIER_MAX_ENTRIES.large,
      other: options.tierMaxEntries?.other ?? DEFAULT_TIER_MAX_ENTRIES.other,
    };
    const tierSum =
      this.tierMaxEntries.key +
      this.tierMaxEntries.media +
      this.tierMaxEntries.large +
      this.tierMaxEntries.other;
    this.hasExplicitMaxSqliteEntries = options.maxSqliteEntries !== undefined;
    this.maxSqliteEntries = options.maxSqliteEntries ?? tierSum;
    this.maxSqliteBytes = options.maxSqliteBytes ?? DEFAULT_MAX_SQLITE_BYTES;
    this.compressThresholdBytes = options.compressThresholdBytes ?? DEFAULT_COMPRESS_THRESHOLD_BYTES;
    this.touchIntervalMs = options.touchIntervalMs ?? DEFAULT_TOUCH_INTERVAL_MS;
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
        touched_at INTEGER NOT NULL,
        tier TEXT NOT NULL DEFAULT '',
        encoding TEXT NOT NULL DEFAULT 'plain'
      )
    `);
    this.ensureColumns();
    this.sql!.exec("CREATE INDEX IF NOT EXISTS idx_relay_cache_expires ON relay_cache(expires_at)");
    this.sql!.exec("CREATE INDEX IF NOT EXISTS idx_relay_cache_touched ON relay_cache(touched_at)");
    this.sql!.exec("CREATE INDEX IF NOT EXISTS idx_relay_cache_tier_touched ON relay_cache(tier, touched_at)");
    this.backfillLegacyTiers();
  }

  private ensureColumns(): void {
    const existing = new Set<string>();
    try {
      for (const r of this.sql!.exec("PRAGMA table_info(relay_cache)")) {
        if (r.name) existing.add(String(r.name));
      }
    } catch {
      // Fallback to idempotent ALTER TABLE below.
    }
    if (!existing.has("tier")) {
      try {
        this.sql!.exec("ALTER TABLE relay_cache ADD COLUMN tier TEXT NOT NULL DEFAULT ''");
      } catch {
        // Already exists.
      }
    }
    if (!existing.has("encoding")) {
      try {
        this.sql!.exec("ALTER TABLE relay_cache ADD COLUMN encoding TEXT NOT NULL DEFAULT 'plain'");
      } catch {
        // Already exists.
      }
    }
  }

  private backfillLegacyTiers(): void {
    try {
      this.sql!.exec(`
        UPDATE relay_cache
        SET tier = CASE
          WHEN cache_key LIKE '%/v1/key%' OR cache_key LIKE '%/v1/mv-key%' THEN 'key'
          WHEN cache_key LIKE '%/v1/m3u8%' OR cache_key LIKE '%/v1/webplayback%' THEN 'media'
          WHEN cache_key LIKE '%/v1/lyrics%' OR cache_key LIKE '%/v1/classic%' THEN 'large'
          ELSE 'other'
        END
        WHERE tier = ''
      `);
    } catch {
      // Best effort.
    }
  }

  async get(key: string, nowMs: number): Promise<L2CacheHit | null> {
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
      this.deleteMemory(key);
    }

    if (!this.sql) return null;

    let row: Record<string, unknown> | null = null;
    try {
      for (const r of this.sql.exec(
        "SELECT status, content_type, body, key_format, expires_at, touched_at, encoding FROM relay_cache WHERE cache_key = ?",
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

    const encoding = String(row.encoding || "plain");
    let bodyText: string;
    if (encoding === "gzip") {
      const rawBytes = toUint8Array(row.body);
      if (!rawBytes) {
        this.deleteCorruptRow(key);
        return null;
      }
      const inflated = await gunzipToString(rawBytes);
      if (inflated === null) {
        this.deleteCorruptRow(key);
        return null;
      }
      bodyText = inflated;
    } else if (typeof row.body === "string") {
      bodyText = row.body;
    } else {
      const rawBytes = toUint8Array(row.body);
      bodyText = rawBytes ? textDecoder.decode(rawBytes) : String(row.body || "");
    }

    const byteSize = textEncoder.encode(bodyText).byteLength;
    const entry: L2CacheEntry = {
      status: Number(row.status),
      contentType: String(row.content_type || "application/json; charset=utf-8"),
      bodyText,
      keyFormat: String(row.key_format || ""),
      expiresAt,
      byteSize,
    };
    this.putMemory(key, entry);

    const prevTouchedAt = Number(row.touched_at) || 0;
    if (nowMs - prevTouchedAt >= this.touchIntervalMs) {
      try {
        this.sql.exec("UPDATE relay_cache SET touched_at = ? WHERE cache_key = ?", nowMs, key);
      } catch {
        // Best effort.
      }
    }

    return {
      status: entry.status,
      contentType: entry.contentType,
      bodyText: entry.bodyText,
      keyFormat: entry.keyFormat,
      remainingSec: Math.max(1, Math.floor((expiresAt - nowMs) / 1000)),
    };
  }

  async set(
    key: string,
    value: {
      status: number;
      contentType?: string;
      bodyText: string;
      keyFormat?: string;
      routeKind?: string;
    },
    ttlSec: number,
    nowMs: number,
  ): Promise<void> {
    if (!Number.isFinite(ttlSec) || ttlSec <= 0) return;
    const expiresAt = nowMs + Math.floor(ttlSec) * 1000;
    const rawUtf8 = textEncoder.encode(value.bodyText);
    const byteSize = rawUtf8.byteLength;
    const entry: L2CacheEntry = {
      status: value.status,
      contentType: value.contentType || "application/json; charset=utf-8",
      bodyText: value.bodyText,
      keyFormat: value.keyFormat || "",
      expiresAt,
      byteSize,
    };
    this.putMemory(key, entry);

    if (!this.sql) return;

    const tier = classifyL2Tier(key, value.routeKind);
    let storedBody: string | Uint8Array = entry.bodyText;
    let encoding: "plain" | "gzip" = "plain";
    if (this.compressThresholdBytes > 0 && byteSize > this.compressThresholdBytes) {
      const compressed = await gzipBytes(rawUtf8);
      if (compressed && compressed.byteLength < byteSize) {
        storedBody = compressed;
        encoding = "gzip";
      }
    }

    try {
      this.sql.exec(
        `INSERT OR REPLACE INTO relay_cache
          (cache_key, status, content_type, body, key_format, expires_at, touched_at, tier, encoding)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        key,
        entry.status,
        entry.contentType,
        storedBody,
        entry.keyFormat,
        entry.expiresAt,
        nowMs,
        tier,
        encoding,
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
      if (entry.expiresAt <= nowMs || isStaleEpoch(key)) this.deleteMemory(key);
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

      // 1. Enforce per-tier entry caps so high-churn large entries cannot evict long-lived keys.
      const tierCounts = new Map<L2CacheTier, number>();
      let totalEntries = 0;
      let totalBytes = 0;
      for (const r of this.sql.exec(
        "SELECT tier, COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(body AS BLOB))), 0) AS bytes FROM relay_cache GROUP BY tier",
      )) {
        const tier = normalizeTier(r.tier);
        const n = Number(r.n) || 0;
        const b = Number(r.bytes) || 0;
        tierCounts.set(tier, (tierCounts.get(tier) ?? 0) + n);
        totalEntries += n;
        totalBytes += b;
      }

      for (const tier of BYTE_EVICTION_ORDER) {
        const cur = tierCounts.get(tier) ?? 0;
        const limit = this.tierMaxEntries[tier];
        if (cur > limit) {
          const excess = Math.max(Math.min(SQLITE_TRIM_BATCH, cur), cur - limit);
          this.sql.exec(
            `DELETE FROM relay_cache WHERE cache_key IN (
              SELECT cache_key FROM relay_cache WHERE tier = ? ORDER BY touched_at ASC LIMIT ?
            )`,
            tier,
            excess,
          );
          totalEntries -= Math.min(cur, excess);
        }
      }

      // 2. Enforce explicit global entry cap if configured.
      if (this.hasExplicitMaxSqliteEntries && totalEntries > this.maxSqliteEntries) {
        let excess = Math.max(SQLITE_TRIM_BATCH, totalEntries - this.maxSqliteEntries);
        for (const tier of BYTE_EVICTION_ORDER) {
          if (excess <= 0) break;
          let cur = 0;
          for (const r of this.sql.exec("SELECT COUNT(*) AS n FROM relay_cache WHERE tier = ?", tier)) {
            cur = Number(r.n) || 0;
            break;
          }
          if (cur === 0) continue;
          const del = Math.min(cur, excess);
          this.sql.exec(
            `DELETE FROM relay_cache WHERE cache_key IN (
              SELECT cache_key FROM relay_cache WHERE tier = ? ORDER BY touched_at ASC LIMIT ?
            )`,
            tier,
            del,
          );
          excess -= del;
        }
      }

      // 3. Enforce global SQLite byte safety rail (evict large -> other -> media -> key).
      if (this.maxSqliteBytes > 0 && totalBytes > this.maxSqliteBytes) {
        let curBytes = this.queryTotalBytes();
        for (const tier of BYTE_EVICTION_ORDER) {
          let guard = 0;
          while (curBytes > this.maxSqliteBytes && guard < 32) {
            guard++;
            let tierCount = 0;
            for (const r of this.sql.exec("SELECT COUNT(*) AS n FROM relay_cache WHERE tier = ?", tier)) {
              tierCount = Number(r.n) || 0;
              break;
            }
            if (tierCount === 0) break;
            const batch = Math.min(tierCount, SQLITE_TRIM_BATCH);
            this.sql.exec(
              `DELETE FROM relay_cache WHERE cache_key IN (
                SELECT cache_key FROM relay_cache WHERE tier = ? ORDER BY touched_at ASC LIMIT ?
              )`,
              tier,
              batch,
            );
            curBytes = this.queryTotalBytes();
          }
          if (curBytes <= this.maxSqliteBytes) break;
        }
      }
    } catch {
      // Best effort.
    }
  }

  clear(): number {
    this.mem.clear();
    this.memBytes = 0;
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
    let activeMemBytes = 0;
    for (const entry of this.mem.values()) {
      if (entry.expiresAt > nowMs) {
        activeMem++;
        activeMemBytes += entry.byteSize;
      }
    }
    let sqliteEntries = 0;
    let sqliteBytes = 0;
    let compressedEntries = 0;
    const tiers: Record<L2CacheTier, L2TierStats> = {
      key: { entries: 0, bytes: 0, maxEntries: this.tierMaxEntries.key },
      media: { entries: 0, bytes: 0, maxEntries: this.tierMaxEntries.media },
      large: { entries: 0, bytes: 0, maxEntries: this.tierMaxEntries.large },
      other: { entries: 0, bytes: 0, maxEntries: this.tierMaxEntries.other },
    };
    if (this.sql) {
      try {
        for (const r of this.sql.exec(
          `SELECT tier,
                  COUNT(*) AS n,
                  COALESCE(SUM(LENGTH(CAST(body AS BLOB))), 0) AS bytes,
                  COALESCE(SUM(CASE WHEN encoding = 'gzip' THEN 1 ELSE 0 END), 0) AS compressed
           FROM relay_cache
           WHERE expires_at > ?
           GROUP BY tier`,
          nowMs,
        )) {
          const tier = normalizeTier(r.tier);
          const n = Number(r.n) || 0;
          const b = Number(r.bytes) || 0;
          const comp = Number(r.compressed) || 0;
          tiers[tier].entries += n;
          tiers[tier].bytes += b;
          sqliteEntries += n;
          sqliteBytes += b;
          compressedEntries += comp;
        }
      } catch {
        // Best effort.
      }
    }
    return {
      memoryEntries: activeMem,
      memoryBytes: activeMemBytes,
      sqliteEntries,
      sqliteBytes,
      compressedEntries,
      maxMemoryEntries: this.maxMemoryEntries,
      maxMemoryBytes: this.maxMemoryBytes,
      maxSqliteEntries: this.maxSqliteEntries,
      maxSqliteBytes: this.maxSqliteBytes,
      tiers,
    };
  }

  private queryTotalBytes(): number {
    if (!this.sql) return 0;
    try {
      for (const r of this.sql.exec("SELECT COALESCE(SUM(LENGTH(CAST(body AS BLOB))), 0) AS bytes FROM relay_cache")) {
        return Number(r.bytes) || 0;
      }
    } catch {
      // Best effort.
    }
    return 0;
  }

  private deleteCorruptRow(key: string): void {
    try {
      this.sql?.exec("DELETE FROM relay_cache WHERE cache_key = ?", key);
    } catch {
      // Best effort.
    }
  }

  private deleteMemory(key: string): void {
    const prev = this.mem.get(key);
    if (!prev) return;
    this.mem.delete(key);
    this.memBytes = Math.max(0, this.memBytes - prev.byteSize);
  }

  private putMemory(key: string, entry: L2CacheEntry): void {
    // Only keep small hot objects resident in DO RAM so large lyrics/classic payloads
    // never evict hot keys or bloat the 128 MiB isolate memory budget.
    if (
      this.maxMemoryEntries <= 0 ||
      this.maxMemoryBytes <= 0 ||
      entry.byteSize > this.maxMemoryEntryBytes ||
      entry.byteSize > this.maxMemoryBytes
    ) {
      this.deleteMemory(key);
      return;
    }
    this.deleteMemory(key);
    this.mem.set(key, entry);
    this.memBytes += entry.byteSize;
    while (this.mem.size > this.maxMemoryEntries || this.memBytes > this.maxMemoryBytes) {
      const oldestKey = this.mem.keys().next().value;
      if (oldestKey === undefined) break;
      this.deleteMemory(oldestKey);
    }
  }
}

function normalizeTier(raw: unknown): L2CacheTier {
  const s = String(raw || "");
  if (s === "key" || s === "media" || s === "large" || s === "other") return s;
  return "other";
}
