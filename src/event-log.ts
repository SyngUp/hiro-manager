import type { SqlStorageLike } from "./types.ts";

export const LOG_RETENTION_HOURS = 144;
export const LOG_RETENTION_MS = LOG_RETENTION_HOURS * 3_600_000;
const DEFAULT_MAX_LOG_ROWS = 50_000;
const LOG_TRIM_BATCH = 1_000;
const MAX_PRE_TRUNCATE_MIN_BATCH = 5_000;
const MAX_DETAIL_JSON_BYTES = 16_384;

export type LogCategory = "relay" | "edge" | "probe" | "admin";
export type LogLevel = "info" | "warn" | "error";

export interface EventLogInput {
  ts?: number;
  category: LogCategory;
  level: LogLevel;
  action: string;
  method?: string;
  path?: string;
  status?: number;
  cacheState?: string;
  sourceId?: string;
  region?: string;
  clientIp?: string;
  durationMs?: number | null;
  summary?: string;
  detail?: Record<string, unknown>;
}

export interface EventLogRecord {
  id: number;
  ts: number;
  category: LogCategory;
  level: LogLevel;
  action: string;
  method: string;
  path: string;
  status: number;
  cacheState: string;
  sourceId: string;
  region: string;
  clientIp: string;
  durationMs: number | null;
  summary: string;
  detail: Record<string, unknown>;
}

export interface EventLogQueryOptions {
  nowMs?: number;
  hours?: number;
  category?: string;
  level?: string;
  cacheState?: string;
  statusFilter?: string;
  sourceId?: string;
  q?: string;
  beforeId?: number;
  afterId?: number;
  limit?: number;
}

export interface EventLogStats {
  totalRows: number;
  windowRows: number;
  approxBytes: number;
  oldestTs: number | null;
  newestTs: number | null;
  retentionHours: number;
  byLevel: {
    info: number;
    warn: number;
    error: number;
  };
  byCategory: {
    relay: number;
    edge: number;
    probe: number;
    admin: number;
  };
}

export interface EventLogQueryResult {
  items: EventLogRecord[];
  hasMore: boolean;
  nextBeforeId: number | null;
  newestId: number | null;
  stats: EventLogStats;
}

export interface EventLogStoreOptions {
  retentionMs?: number;
  maxRows?: number;
}

export interface LogBackupState {
  lastBackedUpId: number;
  lastBackupAt: number | null;
  lastBackupKey: string;
  lastBackupCount: number;
  lastBackupBytes: number;
  lastBackupReason: string;
  lastBackupError: string;
  lastAttemptAt: number | null;
}

export interface SweepNeedsSummary {
  lastBackedUpId: number;
  totalRows: number;
  maxRows: number;
  unbackedCount: number;
  expiredUnbackedCount: number;
  needsPreTruncate: boolean;
  needsPreExpire: boolean;
}

export interface SweepOptions {
  protectUnbackedUp?: boolean;
}

const SECRET_KEY_RE = /^(?:pass(?:word)?|passwd|secret|token|cookie|authorization|passwordToken|mediaUserToken|privateKey|cipher|key|iv|ctx|state|challenge|license|apiKey|api_key|apiKeyEnc|api_key_enc|apiKeyHash|api_key_hash|botToken|webhookSecret|twoFactorCode)$/i;
const SECRET_SUBSTR_RE = /(?:password|secret|cookie|authorization|privatekey|accesstoken|refreshtoken|passwordtoken|mediausertoken|challenge|license|apikey|api_key|bottoken|webhooksecret)/i;

function isSecretKey(k: string): boolean {
  if (/^has[A-Z]/.test(k)) return false;
  return SECRET_KEY_RE.test(k) || SECRET_SUBSTR_RE.test(k);
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 5) return "[truncated]";
  if (typeof value === "string") {
    return value.length > 600 ? `${value.slice(0, 597)}...` : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    const cap = Math.min(value.length, 32);
    for (let i = 0; i < cap; i++) {
      out.push(sanitizeValue(value[i], depth + 1));
    }
    if (value.length > cap) out.push(`... (+${value.length - cap} more)`);
    return out;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (isSecretKey(k)) {
        out[k] = "[redacted]";
        continue;
      }
      out[k] = sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function serializeDetail(detail?: Record<string, unknown>): string {
  if (!detail || typeof detail !== "object") return "{}";
  try {
    const clean = sanitizeValue(detail, 0);
    const json = JSON.stringify(clean);
    if (!json) return "{}";
    if (json.length <= MAX_DETAIL_JSON_BYTES) return json;
    return JSON.stringify({
      truncated: true,
      originalBytes: json.length,
      preview: json.slice(0, 1024),
    });
  } catch {
    return "{}";
  }
}

function parseDetailJson(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function clip(raw: unknown, maxLen: number): string {
  const s = String(raw ?? "").trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 3)}...` : s;
}

function matchesStatusFilter(item: { status: number; detail: Record<string, unknown> }, filter: string): boolean {
  if (!filter) return true;
  if (filter === "2xx") return item.status >= 200 && item.status < 300;
  if (filter === "3xx") return item.status >= 300 && item.status < 400;
  if (filter === "4xx") return item.status >= 400 && item.status < 500;
  if (filter === "5xx") return item.status >= 500;
  if (filter === "429") return item.status === 429;
  if (filter === "403") return item.status === 403;
  if (filter === "404") return item.status === 404;
  if (filter === "failover") return Boolean(item.detail?.failover);
  const exact = Number.parseInt(filter, 10);
  if (Number.isFinite(exact) && exact > 0) return item.status === exact;
  return true;
}

export class EventLogStore {
  private readonly sql: SqlStorageLike | null;
  private readonly retentionMs: number;
  private readonly maxRows: number;
  private readonly mem: EventLogRecord[] = [];
  private nextMemId = 1;
  private memBackupState: LogBackupState = {
    lastBackedUpId: 0,
    lastBackupAt: null,
    lastBackupKey: "",
    lastBackupCount: 0,
    lastBackupBytes: 0,
    lastBackupReason: "",
    lastBackupError: "",
    lastAttemptAt: null,
  };

  constructor(sql: SqlStorageLike | null = null, options: EventLogStoreOptions = {}) {
    this.sql = sql;
    this.retentionMs = Math.max(60_000, options.retentionMs ?? LOG_RETENTION_MS);
    this.maxRows = Math.max(10, options.maxRows ?? DEFAULT_MAX_LOG_ROWS);
    if (this.sql) {
      this.initSchema();
    }
  }

  getMaxRows(): number {
    return this.maxRows;
  }

  getRetentionMs(): number {
    return this.retentionMs;
  }

  private initSchema(): void {
    this.sql!.exec(`
      CREATE TABLE IF NOT EXISTS event_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        category TEXT NOT NULL,
        level TEXT NOT NULL,
        action TEXT NOT NULL,
        method TEXT NOT NULL DEFAULT '',
        path TEXT NOT NULL DEFAULT '',
        status INTEGER NOT NULL DEFAULT 0,
        cache_state TEXT NOT NULL DEFAULT '',
        source_id TEXT NOT NULL DEFAULT '',
        region TEXT NOT NULL DEFAULT '',
        client_ip TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER,
        summary TEXT NOT NULL DEFAULT '',
        detail_json TEXT NOT NULL DEFAULT '{}'
      )
    `);
    this.sql!.exec("CREATE INDEX IF NOT EXISTS idx_event_logs_ts ON event_logs(ts)");
    this.sql!.exec(`
      CREATE TABLE IF NOT EXISTS log_backup_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_backed_up_id INTEGER NOT NULL DEFAULT 0,
        last_backup_at INTEGER,
        last_backup_key TEXT NOT NULL DEFAULT '',
        last_backup_count INTEGER NOT NULL DEFAULT 0,
        last_backup_bytes INTEGER NOT NULL DEFAULT 0,
        last_backup_reason TEXT NOT NULL DEFAULT '',
        last_backup_error TEXT NOT NULL DEFAULT '',
        last_attempt_at INTEGER
      )
    `);
  }

  append(input: EventLogInput, nowMs = Date.now()): void {
    const ts = typeof input.ts === "number" && Number.isFinite(input.ts) && input.ts > 0 ? Math.floor(input.ts) : nowMs;
    const category: LogCategory =
      input.category === "edge" || input.category === "admin" || input.category === "probe" ? input.category : "relay";
    const level: LogLevel = input.level === "error" || input.level === "warn" ? input.level : "info";
    const action = clip(input.action || "event", 64);
    const method = clip(input.method || "", 12).toUpperCase();
    const path = clip(input.path || "", 512);
    const status = typeof input.status === "number" && Number.isFinite(input.status) ? Math.floor(input.status) : 0;
    const cacheState = clip(input.cacheState || "", 24);
    const sourceId = clip(input.sourceId || "", 96);
    const region = clip(input.region || "", 16).toLowerCase();
    const clientIp = clip(input.clientIp || "", 96);
    const durationMs =
      typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
        ? Math.max(0, Math.round(input.durationMs))
        : null;
    const summary = clip(input.summary || "", 320);
    const detailJson = serializeDetail(input.detail);

    if (!this.sql) {
      const rec: EventLogRecord = {
        id: this.nextMemId++,
        ts,
        category,
        level,
        action,
        method,
        path,
        status,
        cacheState,
        sourceId,
        region,
        clientIp,
        durationMs,
        summary,
        detail: parseDetailJson(detailJson),
      };
      this.mem.push(rec);
      if (this.mem.length > this.maxRows) {
        this.mem.splice(0, this.mem.length - this.maxRows);
      }
      return;
    }

    try {
      this.sql.exec(
        `INSERT INTO event_logs
          (ts, category, level, action, method, path, status, cache_state, source_id, region, client_ip, duration_ms, summary, detail_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ts,
        category,
        level,
        action,
        method,
        path,
        status,
        cacheState,
        sourceId,
        region,
        clientIp,
        durationMs,
        summary,
        detailJson,
      );
    } catch {
      // Event logging must never disrupt live traffic.
    }
  }

  appendBatch(items: readonly EventLogInput[], nowMs = Date.now()): number {
    let written = 0;
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      this.append(item, nowMs);
      written++;
    }
    return written;
  }

  getBackupState(): LogBackupState {
    if (!this.sql) return { ...this.memBackupState };
    try {
      for (const r of this.sql.exec(
        `SELECT last_backed_up_id, last_backup_at, last_backup_key, last_backup_count,
                last_backup_bytes, last_backup_reason, last_backup_error, last_attempt_at
         FROM log_backup_state WHERE id = 1`,
      )) {
        return {
          lastBackedUpId: Number(r.last_backed_up_id) || 0,
          lastBackupAt: r.last_backup_at === null || r.last_backup_at === undefined ? null : Number(r.last_backup_at),
          lastBackupKey: String(r.last_backup_key || ""),
          lastBackupCount: Number(r.last_backup_count) || 0,
          lastBackupBytes: Number(r.last_backup_bytes) || 0,
          lastBackupReason: String(r.last_backup_reason || ""),
          lastBackupError: String(r.last_backup_error || ""),
          lastAttemptAt: r.last_attempt_at === null || r.last_attempt_at === undefined ? null : Number(r.last_attempt_at),
        };
      }
    } catch {
      // Best effort.
    }
    return {
      lastBackedUpId: 0,
      lastBackupAt: null,
      lastBackupKey: "",
      lastBackupCount: 0,
      lastBackupBytes: 0,
      lastBackupReason: "",
      lastBackupError: "",
      lastAttemptAt: null,
    };
  }

  saveBackupSuccess(opts: {
    lastBackedUpId: number;
    key: string;
    count: number;
    bytes: number;
    reason: string;
    nowMs: number;
  }): LogBackupState {
    const next: LogBackupState = {
      lastBackedUpId: Math.max(0, Math.floor(opts.lastBackedUpId)),
      lastBackupAt: opts.nowMs,
      lastBackupKey: clip(opts.key, 256),
      lastBackupCount: Math.max(0, Math.floor(opts.count)),
      lastBackupBytes: Math.max(0, Math.floor(opts.bytes)),
      lastBackupReason: clip(opts.reason, 32),
      lastBackupError: "",
      lastAttemptAt: opts.nowMs,
    };
    if (!this.sql) {
      this.memBackupState = next;
      return { ...next };
    }
    try {
      this.sql.exec(
        `INSERT OR REPLACE INTO log_backup_state
          (id, last_backed_up_id, last_backup_at, last_backup_key, last_backup_count,
           last_backup_bytes, last_backup_reason, last_backup_error, last_attempt_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, '', ?)`,
        next.lastBackedUpId,
        next.lastBackupAt,
        next.lastBackupKey,
        next.lastBackupCount,
        next.lastBackupBytes,
        next.lastBackupReason,
        next.lastAttemptAt,
      );
    } catch {
      // Best effort.
    }
    return next;
  }

  saveBackupError(errorMsg: string, nowMs: number): LogBackupState {
    const cur = this.getBackupState();
    const next: LogBackupState = {
      ...cur,
      lastBackupError: clip(errorMsg || "Backup failed", 320),
      lastAttemptAt: nowMs,
    };
    if (!this.sql) {
      this.memBackupState = next;
      return { ...next };
    }
    try {
      this.sql.exec(
        `INSERT OR REPLACE INTO log_backup_state
          (id, last_backed_up_id, last_backup_at, last_backup_key, last_backup_count,
           last_backup_bytes, last_backup_reason, last_backup_error, last_attempt_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        next.lastBackedUpId,
        next.lastBackupAt,
        next.lastBackupKey,
        next.lastBackupCount,
        next.lastBackupBytes,
        next.lastBackupReason,
        next.lastBackupError,
        next.lastAttemptAt,
      );
    } catch {
      // Best effort.
    }
    return next;
  }

  countPendingBackup(afterId?: number): number {
    const cursor = afterId !== undefined ? afterId : this.getBackupState().lastBackedUpId;
    if (!this.sql) {
      let n = 0;
      for (const rec of this.mem) {
        if (rec.id > cursor) n++;
      }
      return n;
    }
    try {
      for (const r of this.sql.exec("SELECT COUNT(*) AS n FROM event_logs WHERE id > ?", cursor)) {
        return Number(r.n) || 0;
      }
    } catch {
      // Best effort.
    }
    return 0;
  }

  readBatchAfter(afterId: number, limit = 5_000): EventLogRecord[] {
    const cap = Math.max(1, Math.min(20_000, Math.floor(limit)));
    if (!this.sql) {
      const out: EventLogRecord[] = [];
      for (const rec of this.mem) {
        if (rec.id > afterId) {
          out.push(rec);
          if (out.length >= cap) break;
        }
      }
      return out;
    }
    const out: EventLogRecord[] = [];
    try {
      for (const r of this.sql.exec(
        `SELECT id, ts, category, level, action, method, path, status, cache_state, source_id, region, client_ip, duration_ms, summary, detail_json
         FROM event_logs
         WHERE id > ?
         ORDER BY id ASC
         LIMIT ?`,
        afterId,
        cap,
      )) {
        out.push({
          id: Number(r.id) || 0,
          ts: Number(r.ts) || 0,
          category: (String(r.category || "relay") as LogCategory),
          level: (String(r.level || "info") as LogLevel),
          action: String(r.action || ""),
          method: String(r.method || ""),
          path: String(r.path || ""),
          status: Number(r.status) || 0,
          cacheState: String(r.cache_state || ""),
          sourceId: String(r.source_id || ""),
          region: String(r.region || ""),
          clientIp: String(r.client_ip || ""),
          durationMs: r.duration_ms === null || r.duration_ms === undefined ? null : Number(r.duration_ms),
          summary: String(r.summary || ""),
          detail: parseDetailJson(r.detail_json),
        });
      }
    } catch {
      // Best effort.
    }
    return out;
  }

  inspectSweepNeeds(nowMs: number): SweepNeedsSummary {
    const cutoff = nowMs - this.retentionMs;
    const lastBackedUpId = this.getBackupState().lastBackedUpId;
    const highWater = Math.max(1, Math.floor(this.maxRows * 0.9));
    // Require a meaningful batch of unbacked rows (10% of maxRows, capped at 5,000, min 2)
    // before triggering pre-truncate so the 90%-100% hysteresis band and the backup audit
    // log itself never create a self-triggering loop of tiny 2-row archives.
    const minPreTruncateBatch = Math.min(
      MAX_PRE_TRUNCATE_MIN_BATCH,
      Math.max(2, Math.floor(this.maxRows * 0.1)),
    );

    if (!this.sql) {
      let unbackedCount = 0;
      let expiredUnbackedCount = 0;
      for (const rec of this.mem) {
        if (rec.id > lastBackedUpId) {
          unbackedCount++;
          if (rec.ts < cutoff) expiredUnbackedCount++;
        }
      }
      const totalRows = this.mem.length;
      const blockingTruncation = totalRows > this.maxRows && unbackedCount >= highWater;
      return {
        lastBackedUpId,
        totalRows,
        maxRows: this.maxRows,
        unbackedCount,
        expiredUnbackedCount,
        needsPreTruncate:
          (totalRows >= highWater && unbackedCount >= minPreTruncateBatch) || blockingTruncation,
        needsPreExpire: expiredUnbackedCount > 0,
      };
    }

    let totalRows = 0;
    let unbackedCount = 0;
    let expiredUnbackedCount = 0;
    try {
      for (const r of this.sql.exec(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN id > ? THEN 1 ELSE 0 END) AS unbacked,
           SUM(CASE WHEN id > ? AND ts < ? THEN 1 ELSE 0 END) AS expired_unbacked
         FROM event_logs`,
        lastBackedUpId,
        lastBackedUpId,
        cutoff,
      )) {
        totalRows = Number(r.total) || 0;
        unbackedCount = Number(r.unbacked) || 0;
        expiredUnbackedCount = Number(r.expired_unbacked) || 0;
        break;
      }
    } catch {
      // Best effort.
    }
    const blockingTruncation = totalRows > this.maxRows && unbackedCount >= highWater;
    return {
      lastBackedUpId,
      totalRows,
      maxRows: this.maxRows,
      unbackedCount,
      expiredUnbackedCount,
      needsPreTruncate:
        (totalRows >= highWater && unbackedCount >= minPreTruncateBatch) || blockingTruncation,
      needsPreExpire: expiredUnbackedCount > 0,
    };
  }

  sweep(nowMs: number, opts: SweepOptions = {}): void {
    const cutoff = nowMs - this.retentionMs;
    const protect = Boolean(opts.protectUnbackedUp);
    const lastBackedUpId = protect ? this.getBackupState().lastBackedUpId : Number.MAX_SAFE_INTEGER;
    const emergencyCap = Math.max(this.maxRows * 2, this.maxRows + 1_000);

    if (!this.sql) {
      for (let i = this.mem.length - 1; i >= 0; i--) {
        const rec = this.mem[i]!;
        if (rec.ts < cutoff && rec.id <= lastBackedUpId) {
          this.mem.splice(i, 1);
        }
      }
      if (this.mem.length > this.maxRows) {
        let excess = this.mem.length - this.maxRows;
        for (let i = 0; i < this.mem.length && excess > 0; ) {
          if (this.mem[i]!.id <= lastBackedUpId) {
            this.mem.splice(i, 1);
            excess--;
          } else {
            i++;
          }
        }
      }
      if (this.mem.length > emergencyCap) {
        this.mem.splice(0, this.mem.length - emergencyCap);
      }
      return;
    }
    try {
      if (protect) {
        this.sql.exec("DELETE FROM event_logs WHERE ts < ? AND id <= ?", cutoff, lastBackedUpId);
      } else {
        this.sql.exec("DELETE FROM event_logs WHERE ts < ?", cutoff);
      }
      let total = 0;
      for (const r of this.sql.exec("SELECT COUNT(*) AS n FROM event_logs")) {
        total = Number(r.n) || 0;
        break;
      }
      if (total > this.maxRows) {
        const excess = Math.max(Math.min(LOG_TRIM_BATCH, total - this.maxRows), total - this.maxRows);
        if (protect) {
          this.sql.exec(
            `DELETE FROM event_logs WHERE id IN (
              SELECT id FROM event_logs WHERE id <= ? ORDER BY id ASC LIMIT ?
            )`,
            lastBackedUpId,
            excess,
          );
          let remaining = 0;
          for (const r of this.sql.exec("SELECT COUNT(*) AS n FROM event_logs")) {
            remaining = Number(r.n) || 0;
            break;
          }
          if (remaining > emergencyCap) {
            this.sql.exec(
              `DELETE FROM event_logs WHERE id IN (
                SELECT id FROM event_logs ORDER BY id ASC LIMIT ?
              )`,
              remaining - emergencyCap,
            );
          }
        } else {
          this.sql.exec(
            `DELETE FROM event_logs WHERE id IN (
              SELECT id FROM event_logs ORDER BY id ASC LIMIT ?
            )`,
            excess,
          );
        }
      }
    } catch {
      // Best effort.
    }
  }

  clear(): number {
    if (!this.sql) {
      const n = this.mem.length;
      this.mem.length = 0;
      return n;
    }
    let deleted = 0;
    try {
      for (const r of this.sql.exec("SELECT COUNT(*) AS n FROM event_logs")) {
        deleted = Number(r.n) || 0;
        break;
      }
      this.sql.exec("DELETE FROM event_logs");
    } catch {
      // Best effort.
    }
    return deleted;
  }

  query(opts: EventLogQueryOptions = {}): EventLogQueryResult {
    const nowMs = opts.nowMs ?? Date.now();
    const retentionHours = Math.round(this.retentionMs / 3_600_000);
    const hours =
      typeof opts.hours === "number" && Number.isFinite(opts.hours) && opts.hours > 0
        ? Math.min(retentionHours, opts.hours)
        : retentionHours;
    const minTs = nowMs - hours * 3_600_000;
    const limit = Math.min(200, Math.max(1, Math.floor(opts.limit ?? 50)));

    const category = String(opts.category || "").trim().toLowerCase();
    const level = String(opts.level || "").trim().toLowerCase();
    const cacheState = String(opts.cacheState || "").trim().toUpperCase();
    const statusFilter = String(opts.statusFilter || "").trim().toLowerCase();
    const sourceId = String(opts.sourceId || "").trim();
    const q = String(opts.q || "").trim().toLowerCase();
    const beforeId = typeof opts.beforeId === "number" && Number.isFinite(opts.beforeId) && opts.beforeId > 0
      ? Math.floor(opts.beforeId)
      : 0;
    const afterId = typeof opts.afterId === "number" && Number.isFinite(opts.afterId) && opts.afterId > 0
      ? Math.floor(opts.afterId)
      : 0;

    const stats = this.computeStats(minTs, retentionHours);

    if (!this.sql) {
      const filtered: EventLogRecord[] = [];
      for (let i = this.mem.length - 1; i >= 0; i--) {
        const rec = this.mem[i]!;
        if (rec.ts < minTs) continue;
        if (beforeId && rec.id >= beforeId) continue;
        if (afterId && rec.id <= afterId) continue;
        if (category && rec.category !== category) continue;
        if (level === "warn+" && rec.level !== "warn" && rec.level !== "error") continue;
        if (level && level !== "warn+" && rec.level !== level) continue;
        if (cacheState && rec.cacheState !== cacheState) continue;
        if (statusFilter && !matchesStatusFilter(rec, statusFilter)) continue;
        if (sourceId) {
          const matchSrc =
            rec.sourceId === sourceId ||
            JSON.stringify(rec.detail).includes(sourceId);
          if (!matchSrc) continue;
        }
        if (q) {
          const hay = `${rec.action} ${rec.method} ${rec.path} ${rec.sourceId} ${rec.region} ${rec.clientIp} ${rec.cacheState} ${rec.summary} ${JSON.stringify(rec.detail)}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        filtered.push(rec);
        if (filtered.length > limit) break;
      }
      const hasMore = filtered.length > limit;
      const items = hasMore ? filtered.slice(0, limit) : filtered;
      return {
        items,
        hasMore,
        nextBeforeId: items.length > 0 ? items[items.length - 1]!.id : null,
        newestId: items.length > 0 ? items[0]!.id : null,
        stats,
      };
    }

    const clauses: string[] = ["ts >= ?"];
    const params: unknown[] = [minTs];

    if (beforeId) {
      clauses.push("id < ?");
      params.push(beforeId);
    }
    if (afterId) {
      clauses.push("id > ?");
      params.push(afterId);
    }
    if (category) {
      clauses.push("category = ?");
      params.push(category);
    }
    if (level === "warn+") {
      clauses.push("(level = 'warn' OR level = 'error')");
    } else if (level) {
      clauses.push("level = ?");
      params.push(level);
    }
    if (cacheState) {
      clauses.push("cache_state = ?");
      params.push(cacheState);
    }
    if (statusFilter === "2xx") {
      clauses.push("status >= 200 AND status < 300");
    } else if (statusFilter === "3xx") {
      clauses.push("status >= 300 AND status < 400");
    } else if (statusFilter === "4xx") {
      clauses.push("status >= 400 AND status < 500");
    } else if (statusFilter === "5xx") {
      clauses.push("status >= 500");
    } else if (statusFilter === "429" || statusFilter === "403" || statusFilter === "404") {
      clauses.push("status = ?");
      params.push(Number.parseInt(statusFilter, 10));
    } else if (statusFilter === "failover") {
      clauses.push("detail_json LIKE ?");
      params.push('%"failover":true%');
    } else if (statusFilter) {
      const exact = Number.parseInt(statusFilter, 10);
      if (Number.isFinite(exact) && exact > 0) {
        clauses.push("status = ?");
        params.push(exact);
      }
    }
    if (sourceId) {
      clauses.push("(source_id = ? OR detail_json LIKE ?)");
      params.push(sourceId, `%${sourceId}%`);
    }
    if (q) {
      const like = `%${q}%`;
      clauses.push(
        "(LOWER(path) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(action) LIKE ? OR LOWER(source_id) LIKE ? OR LOWER(client_ip) LIKE ? OR LOWER(detail_json) LIKE ?)",
      );
      params.push(like, like, like, like, like, like);
    }

    const sqlQuery = `
      SELECT id, ts, category, level, action, method, path, status, cache_state, source_id, region, client_ip, duration_ms, summary, detail_json
      FROM event_logs
      WHERE ${clauses.join(" AND ")}
      ORDER BY id DESC
      LIMIT ?
    `;
    params.push(limit + 1);

    const rows: EventLogRecord[] = [];
    try {
      for (const r of this.sql.exec(sqlQuery, ...params)) {
        rows.push({
          id: Number(r.id) || 0,
          ts: Number(r.ts) || 0,
          category: (String(r.category || "relay") as LogCategory),
          level: (String(r.level || "info") as LogLevel),
          action: String(r.action || ""),
          method: String(r.method || ""),
          path: String(r.path || ""),
          status: Number(r.status) || 0,
          cacheState: String(r.cache_state || ""),
          sourceId: String(r.source_id || ""),
          region: String(r.region || ""),
          clientIp: String(r.client_ip || ""),
          durationMs: r.duration_ms === null || r.duration_ms === undefined ? null : Number(r.duration_ms),
          summary: String(r.summary || ""),
          detail: parseDetailJson(r.detail_json),
        });
      }
    } catch {
      // Best effort.
    }

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return {
      items,
      hasMore,
      nextBeforeId: items.length > 0 ? items[items.length - 1]!.id : null,
      newestId: items.length > 0 ? items[0]!.id : null,
      stats,
    };
  }

  private computeStats(minTs: number, retentionHours: number): EventLogStats {
    const empty: EventLogStats = {
      totalRows: 0,
      windowRows: 0,
      approxBytes: 0,
      oldestTs: null,
      newestTs: null,
      retentionHours,
      byLevel: { info: 0, warn: 0, error: 0 },
      byCategory: { relay: 0, edge: 0, probe: 0, admin: 0 },
    };

    if (!this.sql) {
      empty.totalRows = this.mem.length;
      for (const rec of this.mem) {
        const size = rec.path.length + rec.summary.length + JSON.stringify(rec.detail).length;
        empty.approxBytes += size;
        if (empty.oldestTs === null || rec.ts < empty.oldestTs) empty.oldestTs = rec.ts;
        if (empty.newestTs === null || rec.ts > empty.newestTs) empty.newestTs = rec.ts;
        if (rec.ts >= minTs) {
          empty.windowRows++;
          empty.byLevel[rec.level]++;
          empty.byCategory[rec.category]++;
        }
      }
      return empty;
    }

    try {
      for (const r of this.sql.exec(
        `SELECT COUNT(*) AS n,
                COALESCE(SUM(LENGTH(detail_json) + LENGTH(summary) + LENGTH(path)), 0) AS bytes,
                MIN(ts) AS min_ts,
                MAX(ts) AS max_ts
         FROM event_logs`,
      )) {
        empty.totalRows = Number(r.n) || 0;
        empty.approxBytes = Number(r.bytes) || 0;
        empty.oldestTs = r.min_ts === null || r.min_ts === undefined ? null : Number(r.min_ts);
        empty.newestTs = r.max_ts === null || r.max_ts === undefined ? null : Number(r.max_ts);
        break;
      }

      for (const r of this.sql.exec(
        `SELECT
           COUNT(*) AS n,
           SUM(CASE WHEN level = 'info' THEN 1 ELSE 0 END) AS l_info,
           SUM(CASE WHEN level = 'warn' THEN 1 ELSE 0 END) AS l_warn,
           SUM(CASE WHEN level = 'error' THEN 1 ELSE 0 END) AS l_err,
           SUM(CASE WHEN category = 'relay' THEN 1 ELSE 0 END) AS c_relay,
           SUM(CASE WHEN category = 'edge' THEN 1 ELSE 0 END) AS c_edge,
           SUM(CASE WHEN category = 'probe' THEN 1 ELSE 0 END) AS c_probe,
           SUM(CASE WHEN category = 'admin' THEN 1 ELSE 0 END) AS c_admin
         FROM event_logs
         WHERE ts >= ?`,
        minTs,
      )) {
        empty.windowRows = Number(r.n) || 0;
        empty.byLevel.info = Number(r.l_info) || 0;
        empty.byLevel.warn = Number(r.l_warn) || 0;
        empty.byLevel.error = Number(r.l_err) || 0;
        empty.byCategory.relay = Number(r.c_relay) || 0;
        empty.byCategory.edge = Number(r.c_edge) || 0;
        empty.byCategory.probe = Number(r.c_probe) || 0;
        empty.byCategory.admin = Number(r.c_admin) || 0;
        break;
      }
    } catch {
      // Best effort.
    }
    return empty;
  }
}
