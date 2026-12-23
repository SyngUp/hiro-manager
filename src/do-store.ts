import type { StateStore } from "amcore-hiro-ts";
import { parseBridgeUrl } from "./policy.ts";
import type {
  EffectiveConfig,
  KeyFormat,
  RelaySourceRecord,
  RoutingStrategy,
  SourceRateLimit,
  SqlStorageLike,
  StoredRuntimeConfig,
  WorkerEnv,
} from "./types.ts";

export const DEFAULT_RUNTIME_CONFIG: Readonly<StoredRuntimeConfig> = Object.freeze({
  routingStrategy: "round-robin",
  defaultSourceId: "",
  outputAes128Cbc: true,
  outputX86Whitebox: false,
  defaultKeyFormat: "x86",
  enableWebPlayback: true,
  enableLicense: true,
  enableMvFairPlayKey: true,
  enableClassic: true,
  allowedOrigins: "",
  enforceOrigin: null,
  ipPerMinute: null,
  ipPerDay: null,
  ipConcurrency: null,
  globalConcurrency: null,
  globalPerMinute: null,
  cacheEpoch: 1,
});

function parseOptionalPosInt(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function parseSourceWeight(value: unknown, fallback = 1): number {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(100, n);
}

function parseOptionalBool(value: unknown): boolean | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value;
  const low = String(value).trim().toLowerCase();
  if (low === "true" || low === "1") return true;
  if (low === "false" || low === "0") return false;
  return null;
}

export function normalizeRegionsList(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,\s]+/)
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = String(item || "").trim().toLowerCase();
    if (!clean || !/^[a-z]{2,3}$/.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function sanitizeRuntimeConfig(
  input: Partial<Record<keyof StoredRuntimeConfig, unknown>> = {},
  base: StoredRuntimeConfig = DEFAULT_RUNTIME_CONFIG,
): StoredRuntimeConfig {
  const outputAes128Cbc =
    "outputAes128Cbc" in input ? Boolean(input.outputAes128Cbc) : Boolean(base.outputAes128Cbc ?? true);
  const outputX86Whitebox =
    "outputX86Whitebox" in input ? Boolean(input.outputX86Whitebox) : Boolean(base.outputX86Whitebox ?? false);
  const finalAes = !outputAes128Cbc && !outputX86Whitebox ? true : outputAes128Cbc;

  const defFmtRaw =
    typeof input.defaultKeyFormat === "string"
      ? input.defaultKeyFormat.trim().toLowerCase()
      : String(base.defaultKeyFormat || "x86").toLowerCase();
  const defaultKeyFormat: KeyFormat = defFmtRaw === "aes128cbc" ? "aes128cbc" : "x86";

  const enableWebPlayback =
    "enableWebPlayback" in input ? Boolean(input.enableWebPlayback) : Boolean(base.enableWebPlayback ?? true);
  const enableLicense =
    "enableLicense" in input ? Boolean(input.enableLicense) : Boolean(base.enableLicense ?? true);
  const enableMvFairPlayKey =
    "enableMvFairPlayKey" in input ? Boolean(input.enableMvFairPlayKey) : Boolean(base.enableMvFairPlayKey ?? true);
  const enableClassic =
    "enableClassic" in input ? Boolean(input.enableClassic) : Boolean(base.enableClassic ?? true);

  const stratRaw =
    typeof input.routingStrategy === "string"
      ? input.routingStrategy.trim().toLowerCase()
      : String(base.routingStrategy || "round-robin").toLowerCase();
  const routingStrategy: RoutingStrategy = stratRaw === "failover" ? "failover" : "round-robin";

  const defaultSourceId =
    typeof input.defaultSourceId === "string"
      ? input.defaultSourceId.trim()
      : String(base.defaultSourceId || "");

  const allowedOrigins =
    typeof input.allowedOrigins === "string" ? input.allowedOrigins.trim() : (base.allowedOrigins || "");
  const enforceOrigin =
    "enforceOrigin" in input ? parseOptionalBool(input.enforceOrigin) : (base.enforceOrigin ?? null);

  const ipPerMinute =
    "ipPerMinute" in input ? parseOptionalPosInt(input.ipPerMinute) : (base.ipPerMinute ?? null);
  const ipPerDay =
    "ipPerDay" in input ? parseOptionalPosInt(input.ipPerDay) : (base.ipPerDay ?? null);
  const ipConcurrency =
    "ipConcurrency" in input ? parseOptionalPosInt(input.ipConcurrency) : (base.ipConcurrency ?? null);
  const globalConcurrency =
    "globalConcurrency" in input ? parseOptionalPosInt(input.globalConcurrency) : (base.globalConcurrency ?? null);
  const globalPerMinute =
    "globalPerMinute" in input ? parseOptionalPosInt(input.globalPerMinute) : (base.globalPerMinute ?? null);

  const epochRaw = Number.parseInt(String(input.cacheEpoch ?? base.cacheEpoch ?? 1), 10);
  const cacheEpoch = Number.isFinite(epochRaw) && epochRaw >= 1 ? epochRaw : 1;

  return {
    routingStrategy,
    defaultSourceId,
    outputAes128Cbc: finalAes,
    outputX86Whitebox,
    defaultKeyFormat,
    enableWebPlayback,
    enableLicense,
    enableMvFairPlayKey,
    enableClassic,
    allowedOrigins,
    enforceOrigin,
    ipPerMinute,
    ipPerDay,
    ipConcurrency,
    globalConcurrency,
    globalPerMinute,
    cacheEpoch,
  };
}

export function enabledKeyFormatsList(cfg: StoredRuntimeConfig): KeyFormat[] {
  const list: KeyFormat[] = [];
  if (cfg.outputAes128Cbc) list.push("aes128cbc");
  if (cfg.outputX86Whitebox) list.push("x86");
  return list.length > 0 ? list : ["aes128cbc"];
}

export function resolveTargetKeyFormat(
  requestedFormat: string,
  cfg: StoredRuntimeConfig,
): { ok: true; format: KeyFormat } | { ok: false; status: number; msg: string } {
  const req = String(requestedFormat || "").trim().toLowerCase();
  if (req === "aes128cbc") {
    if (!cfg.outputAes128Cbc) {
      return { ok: false, status: 400, msg: "aes128cbc key output is disabled on this wrapper" };
    }
    return { ok: true, format: "aes128cbc" };
  }
  if (req === "x86" || req === "x86_64" || req === "amd64") {
    if (!cfg.outputX86Whitebox) {
      return { ok: false, status: 400, msg: "x86 white-box key output is disabled on this wrapper" };
    }
    return { ok: true, format: "x86" };
  }
  if (req) {
    return { ok: false, status: 400, msg: "Unsupported key format; use aes128cbc or x86" };
  }
  if (cfg.outputAes128Cbc && cfg.outputX86Whitebox) {
    return { ok: true, format: cfg.defaultKeyFormat === "aes128cbc" ? "aes128cbc" : "x86" };
  }
  return { ok: true, format: cfg.outputX86Whitebox ? "x86" : "aes128cbc" };
}

export function resolveEffectiveConfig(
  env: Partial<WorkerEnv> | undefined,
  stored: Partial<StoredRuntimeConfig> | undefined,
): EffectiveConfig {
  const cfg = sanitizeRuntimeConfig(stored || {}, DEFAULT_RUNTIME_CONFIG);

  const envInt = (key: keyof WorkerEnv, fallback: number): number => {
    const n = Number.parseInt(String(env?.[key] ?? ""), 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };

  return {
    routingStrategy: cfg.routingStrategy,
    defaultSourceId: cfg.defaultSourceId,
    output: {
      aes128cbc: cfg.outputAes128Cbc,
      x86: cfg.outputX86Whitebox,
      defaultKeyFormat: cfg.defaultKeyFormat,
      keyFormats: enabledKeyFormatsList(cfg),
      webPlayback: cfg.enableWebPlayback,
      license: cfg.enableLicense,
      mvFairPlayKey: cfg.enableMvFairPlayKey,
      classic: cfg.enableClassic,
    },
    cacheEpoch: cfg.cacheEpoch,
    allowedOrigins: cfg.allowedOrigins || String(env?.ALLOWED_ORIGINS || "https://demo.amdl.dev"),
    enforceOrigin:
      cfg.enforceOrigin !== null
        ? cfg.enforceOrigin
        : String(env?.ENFORCE_ORIGIN ?? "true").trim().toLowerCase() !== "false",
    limits: {
      ipPerMinute: cfg.ipPerMinute ?? envInt("IP_PER_MINUTE", 60),
      ipPerDay: cfg.ipPerDay ?? envInt("IP_PER_DAY", 1000),
      ipConcurrency: cfg.ipConcurrency ?? envInt("IP_CONCURRENCY", 4),
      globalConcurrency: cfg.globalConcurrency ?? envInt("GLOBAL_CONCURRENCY", 12),
      globalPerMinute: cfg.globalPerMinute ?? envInt("GLOBAL_PER_MINUTE", 600),
    },
    stored: cfg,
  };
}

export class SqliteStateStore implements StateStore {
  private readonly sql: SqlStorageLike | null;
  private readonly mem = new Map<string, string>();

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS hiro_state (
          k TEXT PRIMARY KEY,
          v TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    }
  }

  async get(key: string): Promise<string | undefined> {
    if (!this.sql) return this.mem.get(key);
    for (const row of this.sql.exec("SELECT v FROM hiro_state WHERE k = ?", key)) {
      return String(row.v);
    }
    return undefined;
  }

  async set(key: string, value: string): Promise<void> {
    if (!this.sql) {
      this.mem.set(key, value);
      return;
    }
    this.sql.exec(
      "INSERT OR REPLACE INTO hiro_state (k, v, updated_at) VALUES (?, ?, ?)",
      key,
      String(value),
      Date.now(),
    );
  }

  async delete(key: string): Promise<void> {
    if (!this.sql) {
      this.mem.delete(key);
      return;
    }
    this.sql.exec("DELETE FROM hiro_state WHERE k = ?", key);
  }

  async list(prefix = ""): Promise<string[]> {
    if (!this.sql) {
      const out: string[] = [];
      for (const k of this.mem.keys()) {
        if (!prefix || k.startsWith(prefix)) out.push(k);
      }
      return out.sort();
    }
    const out: string[] = [];
    const cursor = prefix
      ? this.sql.exec("SELECT k FROM hiro_state WHERE k LIKE ? ORDER BY k ASC", `${prefix}%`)
      : this.sql.exec("SELECT k FROM hiro_state ORDER BY k ASC");
    for (const row of cursor) out.push(String(row.k));
    return out;
  }
}

export interface UpsertRelayInput {
  id?: string;
  name?: string;
  url: string;
  token?: string;
  regions?: unknown;
  enabled?: boolean;
}

export class RelaySourceStore {
  private readonly sql: SqlStorageLike | null;
  private readonly mem = new Map<string, RelaySourceRecord>();

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS relay_sources (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          url TEXT NOT NULL,
          token TEXT NOT NULL DEFAULT '',
          regions_json TEXT NOT NULL DEFAULT '[]',
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    }
  }

  list(): RelaySourceRecord[] {
    if (!this.sql) {
      return [...this.mem.values()].map((r) => ({ ...r, regions: [...r.regions] }));
    }
    const out: RelaySourceRecord[] = [];
    for (const row of this.sql.exec(
      "SELECT id, name, url, token, regions_json, enabled, created_at, updated_at FROM relay_sources ORDER BY created_at ASC",
    )) {
      let regions: string[] = [];
      try {
        regions = normalizeRegionsList(JSON.parse(String(row.regions_json || "[]")));
      } catch {
        regions = [];
      }
      out.push({
        id: String(row.id),
        name: String(row.name || ""),
        url: String(row.url || ""),
        token: String(row.token || ""),
        regions,
        enabled: Number(row.enabled) !== 0,
        createdAt: Number(row.created_at) || 0,
        updatedAt: Number(row.updated_at) || 0,
      });
    }
    return out;
  }

  get(id: string): RelaySourceRecord | null {
    return this.list().find((r) => r.id === id) || null;
  }

  upsert(input: UpsertRelayInput): RelaySourceRecord {
    const resolved = parseBridgeUrl(input.url, input.token);
    if (!resolved) {
      throw new Error("Invalid upstream wrapper URL");
    }
    const now = Date.now();
    const existing = input.id ? this.get(input.id) : null;
    const finalId = existing ? existing.id : `relay-${crypto.randomUUID().slice(0, 8)}`;
    const finalName =
      String(input.name || "").trim() ||
      existing?.name ||
      new URL(resolved.baseUrl).hostname;
    const finalToken =
      resolved.token || (input.token !== undefined ? "" : existing ? existing.token : "");
    const finalRegions = normalizeRegionsList(input.regions);
    const rec: RelaySourceRecord = {
      id: finalId,
      name: finalName,
      url: resolved.baseUrl,
      token: finalToken,
      regions: finalRegions,
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    if (!this.sql) {
      this.mem.set(finalId, rec);
      return { ...rec, regions: [...rec.regions] };
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO relay_sources
        (id, name, url, token, regions_json, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      rec.id,
      rec.name,
      rec.url,
      rec.token,
      JSON.stringify(rec.regions),
      rec.enabled ? 1 : 0,
      rec.createdAt,
      rec.updatedAt,
    );
    return { ...rec, regions: [...rec.regions] };
  }

  setEnabled(id: string, enabled: boolean): RelaySourceRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    return this.upsert({ ...existing, enabled });
  }

  setRegions(id: string, regions: unknown): RelaySourceRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    return this.upsert({ ...existing, regions });
  }

  delete(id: string): boolean {
    if (!this.sql) return this.mem.delete(id);
    this.sql.exec("DELETE FROM relay_sources WHERE id = ?", id);
    return true;
  }
}

export class SourceMetaStore {
  private readonly sql: SqlStorageLike | null;
  private readonly mem = new Map<
    string,
    {
      enabled: boolean;
      weight: number;
      maxPerMinute: number | null;
      maxConcurrency: number | null;
      maxPlaybackConcurrency: number | null;
    }
  >();

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS source_meta (
          id TEXT PRIMARY KEY,
          enabled INTEGER NOT NULL DEFAULT 1,
          weight INTEGER NOT NULL DEFAULT 1,
          max_per_minute INTEGER,
          max_concurrency INTEGER,
          max_playback_concurrency INTEGER,
          updated_at INTEGER NOT NULL
        )
      `);
      // Safe idempotent migration for existing DO SQLite tables created before per-source limits/weights.
      try {
        this.sql.exec("ALTER TABLE source_meta ADD COLUMN weight INTEGER");
      } catch {
        // Column already exists.
      }
      try {
        this.sql.exec("ALTER TABLE source_meta ADD COLUMN max_per_minute INTEGER");
      } catch {
        // Column already exists.
      }
      try {
        this.sql.exec("ALTER TABLE source_meta ADD COLUMN max_concurrency INTEGER");
      } catch {
        // Column already exists.
      }
      try {
        this.sql.exec("ALTER TABLE source_meta ADD COLUMN max_playback_concurrency INTEGER");
      } catch {
        // Column already exists.
      }
    }
  }

  private getRow(id: string): {
    enabled: boolean;
    weight: number;
    maxPerMinute: number | null;
    maxConcurrency: number | null;
    maxPlaybackConcurrency: number | null;
  } {
    if (!this.sql) {
      return (
        this.mem.get(id) ?? {
          enabled: true,
          weight: 1,
          maxPerMinute: null,
          maxConcurrency: null,
          maxPlaybackConcurrency: null,
        }
      );
    }
    for (const row of this.sql.exec(
      "SELECT enabled, weight, max_per_minute, max_concurrency, max_playback_concurrency FROM source_meta WHERE id = ?",
      id,
    )) {
      return {
        enabled: Number(row.enabled) !== 0,
        weight: parseSourceWeight(row.weight, 1),
        maxPerMinute: parseOptionalPosInt(row.max_per_minute),
        maxConcurrency: parseOptionalPosInt(row.max_concurrency),
        maxPlaybackConcurrency: parseOptionalPosInt(row.max_playback_concurrency),
      };
    }
    return {
      enabled: true,
      weight: 1,
      maxPerMinute: null,
      maxConcurrency: null,
      maxPlaybackConcurrency: null,
    };
  }

  isEnabled(id: string): boolean {
    return this.getRow(id).enabled;
  }

  getWeight(id: string): number {
    return this.getRow(id).weight;
  }

  getLimits(id: string): SourceRateLimit {
    const row = this.getRow(id);
    return {
      maxPerMinute: row.maxPerMinute,
      maxConcurrency: row.maxConcurrency,
      maxPlaybackConcurrency: row.maxPlaybackConcurrency,
    };
  }

  setEnabled(id: string, enabled: boolean): void {
    const cur = this.getRow(id);
    this.writeRow(id, enabled, cur.weight, cur.maxPerMinute, cur.maxConcurrency, cur.maxPlaybackConcurrency);
  }

  setWeight(id: string, weight: unknown): number {
    const cur = this.getRow(id);
    const nextWeight = parseSourceWeight(weight, 1);
    this.writeRow(id, cur.enabled, nextWeight, cur.maxPerMinute, cur.maxConcurrency, cur.maxPlaybackConcurrency);
    return nextWeight;
  }

  setLimits(
    id: string,
    limits: { maxPerMinute?: unknown; maxConcurrency?: unknown; maxPlaybackConcurrency?: unknown; weight?: unknown },
  ): SourceRateLimit & { weight: number } {
    const cur = this.getRow(id);
    const weight = "weight" in limits ? parseSourceWeight(limits.weight, 1) : cur.weight;
    const maxPerMinute =
      "maxPerMinute" in limits ? parseOptionalPosInt(limits.maxPerMinute) : cur.maxPerMinute;
    const maxConcurrency =
      "maxConcurrency" in limits ? parseOptionalPosInt(limits.maxConcurrency) : cur.maxConcurrency;
    const maxPlaybackConcurrency =
      "maxPlaybackConcurrency" in limits
        ? parseOptionalPosInt(limits.maxPlaybackConcurrency)
        : cur.maxPlaybackConcurrency;
    this.writeRow(id, cur.enabled, weight, maxPerMinute, maxConcurrency, maxPlaybackConcurrency);
    return { weight, maxPerMinute, maxConcurrency, maxPlaybackConcurrency };
  }

  private writeRow(
    id: string,
    enabled: boolean,
    weight: number,
    maxPerMinute: number | null,
    maxConcurrency: number | null,
    maxPlaybackConcurrency: number | null,
  ): void {
    if (!this.sql) {
      this.mem.set(id, { enabled, weight, maxPerMinute, maxConcurrency, maxPlaybackConcurrency });
      return;
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO source_meta (id, enabled, weight, max_per_minute, max_concurrency, max_playback_concurrency, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      enabled ? 1 : 0,
      weight,
      maxPerMinute,
      maxConcurrency,
      maxPlaybackConcurrency,
      Date.now(),
    );
  }

  delete(id: string): void {
    if (!this.sql) {
      this.mem.delete(id);
      return;
    }
    this.sql.exec("DELETE FROM source_meta WHERE id = ?", id);
  }
}

export class RuntimeConfigStore {
  private readonly sql: SqlStorageLike | null;
  private cached: StoredRuntimeConfig | null = null;

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS runtime_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    }
  }

  load(): StoredRuntimeConfig {
    if (this.cached) return { ...this.cached };
    if (this.sql) {
      for (const row of this.sql.exec("SELECT json FROM runtime_config WHERE id = 1")) {
        try {
          this.cached = sanitizeRuntimeConfig(
            JSON.parse(String(row.json)) as Partial<Record<keyof StoredRuntimeConfig, unknown>>,
          );
          return { ...this.cached };
        } catch {
          break;
        }
      }
    }
    this.cached = { ...DEFAULT_RUNTIME_CONFIG };
    return { ...this.cached };
  }

  save(patch: Partial<Record<keyof StoredRuntimeConfig, unknown>> = {}): StoredRuntimeConfig {
    const current = this.load();
    const next = sanitizeRuntimeConfig(patch, current);
    this.cached = next;
    if (this.sql) {
      this.sql.exec(
        "INSERT OR REPLACE INTO runtime_config (id, json, updated_at) VALUES (1, ?, ?)",
        JSON.stringify(next),
        Date.now(),
      );
    }
    return { ...next };
  }

  bumpCacheEpoch(): StoredRuntimeConfig {
    const current = this.load();
    return this.save({ cacheEpoch: current.cacheEpoch + 1 });
  }
}
