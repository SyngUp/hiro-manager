import type { WrapperRouteKind } from "./policy.ts";
import type { AccessProfile, SqlStorageLike } from "./types.ts";

export type TelemetryRange = "1h" | "24h" | "7d";

export interface TelemetryBucketPoint {
  ts: number;
  label: string;
  total: number;
  edgeHits: number;
  doHits: number;
  coalesced: number;
  originOk: number;
  originErr: number;
  rateLimited: number;
  failovers: number;
  hitRate: number;
  avgLatencyMs: number | null;
}

export interface EndpointBreakdown {
  key: number;
  m3u8: number;
  lyrics: number;
  status: number;
  webplayback: number;
  license: number;
  classic: number;
}

export interface ProfileBreakdown {
  demo: number;
  public: number;
  internal: number;
}

export interface KeyFormatBreakdown {
  aes128cbc: number;
  x86: number;
}

export interface RegionTrafficStat {
  region: string;
  requests: number;
  sharePct: number;
}

export interface SourceTrafficStat {
  sourceId: string;
  requests: number;
  okCount: number;
  failCount: number;
  failoverRescues: number;
  avgLatencyMs: number | null;
  sharePct: number;
}

export interface TelemetrySummary {
  range: TelemetryRange;
  totalRequests: number;
  edgeHits: number;
  doHits: number;
  coalesced: number;
  originOk: number;
  originErr: number;
  rateLimited: number;
  failovers: number;
  cacheHits: number;
  hitRate: number;
  avgLatencyMs: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
  uniqueClients: number;
  endpoints: EndpointBreakdown;
  profiles: ProfileBreakdown;
  keyFormats: KeyFormatBreakdown;
  regions: RegionTrafficStat[];
  series: TelemetryBucketPoint[];
  sources: SourceTrafficStat[];
}

export interface EdgeHitBatchItem {
  routeKind: WrapperRouteKind;
  kind?: "edge-hit" | "rate-limited";
  count: number;
  region?: string;
  keyFormat?: string;
  accessProfile?: AccessProfile;
  clientKeys?: string[];
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MIN_RETENTION_MS = 2 * HOUR_MS;
const HOUR_RETENTION_MS = 10 * DAY_MS;

// Upper bounds in ms for the 8 latency histogram buckets; bucket 7 is > 5000ms.
const LATENCY_BOUNDS_MS = [50, 100, 250, 500, 1000, 2500, 5000] as const;

type LatencyHistogram = [number, number, number, number, number, number, number, number];

type BucketRow = {
  bucketTs: number;
  total: number;
  edgeHits: number;
  doHits: number;
  coalesced: number;
  originOk: number;
  originErr: number;
  rateLimited: number;
  failovers: number;
  latencySumMs: number;
  latencyCount: number;
  lat: LatencyHistogram;
  epKey: number;
  epM3u8: number;
  epLyrics: number;
  epStatus: number;
  epWebplayback: number;
  epLicense: number;
  epClassic: number;
  profDemo: number;
  profPublic: number;
  profInternal: number;
  fmtAes: number;
  fmtX86: number;
};

type SourceRow = {
  sourceId: string;
  requests: number;
  okCount: number;
  failCount: number;
  failoverRescues: number;
  latencySumMs: number;
  latencyCount: number;
};

function emptyHistogram(): LatencyHistogram {
  return [0, 0, 0, 0, 0, 0, 0, 0];
}

function emptyBucket(bucketTs: number): BucketRow {
  return {
    bucketTs,
    total: 0,
    edgeHits: 0,
    doHits: 0,
    coalesced: 0,
    originOk: 0,
    originErr: 0,
    rateLimited: 0,
    failovers: 0,
    latencySumMs: 0,
    latencyCount: 0,
    lat: emptyHistogram(),
    epKey: 0,
    epM3u8: 0,
    epLyrics: 0,
    epStatus: 0,
    epWebplayback: 0,
    epLicense: 0,
    epClassic: 0,
    profDemo: 0,
    profPublic: 0,
    profInternal: 0,
    fmtAes: 0,
    fmtX86: 0,
  };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function formatBucketLabel(ts: number, range: TelemetryRange): string {
  const d = new Date(ts);
  if (range === "7d") {
    return `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function routeEndpointKey(
  kind: WrapperRouteKind,
): "epKey" | "epM3u8" | "epLyrics" | "epStatus" | "epWebplayback" | "epLicense" | "epClassic" {
  switch (kind) {
    case "key":
    case "prefetch-key":
    case "mv-key":
      return "epKey";
    case "m3u8":
      return "epM3u8";
    case "webplayback":
      return "epWebplayback";
    case "license":
      return "epLicense";
    case "classic":
      return "epClassic";
    case "lyrics":
      return "epLyrics";
    case "status":
      return "epStatus";
  }
}

function latencyBucketIndex(ms: number): number {
  for (let i = 0; i < LATENCY_BOUNDS_MS.length; i++) {
    if (ms <= LATENCY_BOUNDS_MS[i]) return i;
  }
  return LATENCY_BOUNDS_MS.length;
}

export function estimateHistogramQuantile(hist: LatencyHistogram, q: number): number | null {
  let total = 0;
  for (let i = 0; i < hist.length; i++) total += hist[i];
  if (total <= 0) return null;
  const target = Math.max(1, total * q);
  let cumulative = 0;
  for (let i = 0; i < hist.length; i++) {
    const count = hist[i];
    if (count <= 0) continue;
    const prev = cumulative;
    cumulative += count;
    if (cumulative >= target) {
      if (i >= LATENCY_BOUNDS_MS.length) return LATENCY_BOUNDS_MS[LATENCY_BOUNDS_MS.length - 1];
      const lo = i === 0 ? 0 : LATENCY_BOUNDS_MS[i - 1];
      const hi = LATENCY_BOUNDS_MS[i];
      const frac = Math.min(1, Math.max(0, (target - prev) / count));
      return Math.round(lo + (hi - lo) * frac);
    }
  }
  return LATENCY_BOUNDS_MS[LATENCY_BOUNDS_MS.length - 1];
}

// Non-reversible 64-bit FNV-1a-style hash so we count distinct active clients
// without persisting raw client IP addresses in SQLite telemetry tables.
export function hashClientKey(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch ^ ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

function normalizeRegionTag(raw?: string): string {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s.length > 16 || !/^[a-z0-9_-]+$/.test(s)) return "";
  return s;
}

function normalizeKeyFormat(raw?: string): "aes128cbc" | "x86" | "" {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "aes128cbc") return "aes128cbc";
  if (s === "x86" || s === "x86_64") return "x86";
  return "";
}

const MIGRATION_BUCKET_COLUMNS = [
  "rate_limited",
  "lat_b0",
  "lat_b1",
  "lat_b2",
  "lat_b3",
  "lat_b4",
  "lat_b5",
  "lat_b6",
  "lat_b7",
  "fmt_aes",
  "fmt_x86",
  "ep_webplayback",
  "ep_license",
  "ep_classic",
  "prof_demo",
  "prof_public",
  "prof_internal",
] as const;

export class TelemetryStore {
  private readonly sql: SqlStorageLike | null;
  private readonly memMin = new Map<number, BucketRow>();
  private readonly memHour = new Map<number, BucketRow>();
  private readonly memSources = new Map<string, SourceRow>();
  private readonly memClients = new Map<number, Set<string>>();
  private readonly memRegions = new Map<number, Map<string, number>>();

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS metrics_buckets (
          granularity TEXT NOT NULL,
          bucket_ts INTEGER NOT NULL,
          total INTEGER NOT NULL DEFAULT 0,
          edge_hits INTEGER NOT NULL DEFAULT 0,
          do_hits INTEGER NOT NULL DEFAULT 0,
          coalesced INTEGER NOT NULL DEFAULT 0,
          origin_ok INTEGER NOT NULL DEFAULT 0,
          origin_err INTEGER NOT NULL DEFAULT 0,
          rate_limited INTEGER NOT NULL DEFAULT 0,
          failovers INTEGER NOT NULL DEFAULT 0,
          latency_sum_ms INTEGER NOT NULL DEFAULT 0,
          latency_count INTEGER NOT NULL DEFAULT 0,
          lat_b0 INTEGER NOT NULL DEFAULT 0,
          lat_b1 INTEGER NOT NULL DEFAULT 0,
          lat_b2 INTEGER NOT NULL DEFAULT 0,
          lat_b3 INTEGER NOT NULL DEFAULT 0,
          lat_b4 INTEGER NOT NULL DEFAULT 0,
          lat_b5 INTEGER NOT NULL DEFAULT 0,
          lat_b6 INTEGER NOT NULL DEFAULT 0,
          lat_b7 INTEGER NOT NULL DEFAULT 0,
          ep_key INTEGER NOT NULL DEFAULT 0,
          ep_m3u8 INTEGER NOT NULL DEFAULT 0,
          ep_lyrics INTEGER NOT NULL DEFAULT 0,
          ep_status INTEGER NOT NULL DEFAULT 0,
          ep_webplayback INTEGER NOT NULL DEFAULT 0,
          ep_license INTEGER NOT NULL DEFAULT 0,
          ep_classic INTEGER NOT NULL DEFAULT 0,
          prof_demo INTEGER NOT NULL DEFAULT 0,
          prof_public INTEGER NOT NULL DEFAULT 0,
          prof_internal INTEGER NOT NULL DEFAULT 0,
          fmt_aes INTEGER NOT NULL DEFAULT 0,
          fmt_x86 INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (granularity, bucket_ts)
        )
      `);
      this.ensureBucketColumns();
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS source_metrics (
          source_id TEXT PRIMARY KEY,
          requests INTEGER NOT NULL DEFAULT 0,
          ok_count INTEGER NOT NULL DEFAULT 0,
          fail_count INTEGER NOT NULL DEFAULT 0,
          failover_rescues INTEGER NOT NULL DEFAULT 0,
          latency_sum_ms INTEGER NOT NULL DEFAULT 0,
          latency_count INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL DEFAULT 0
        )
      `);
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS client_activity_buckets (
          bucket_ts INTEGER NOT NULL,
          client_hash TEXT NOT NULL,
          PRIMARY KEY (bucket_ts, client_hash)
        )
      `);
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS region_metrics_buckets (
          bucket_ts INTEGER NOT NULL,
          region TEXT NOT NULL,
          requests INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (bucket_ts, region)
        )
      `);
    }
  }

  private ensureBucketColumns(): void {
    if (!this.sql) return;
    const existing = new Set<string>();
    try {
      for (const row of this.sql.exec("SELECT name FROM pragma_table_info('metrics_buckets')")) {
        if (typeof row.name === "string") existing.add(row.name);
      }
    } catch {
      // Fallback: attempt individual ALTER TABLE calls below.
    }
    for (const col of MIGRATION_BUCKET_COLUMNS) {
      if (existing.has(col)) continue;
      try {
        this.sql.exec(`ALTER TABLE metrics_buckets ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
      } catch {
        // Column may already exist on legacy adapters that do not return pragma rows.
      }
    }
  }

  recordEvent(opts: {
    nowMs: number;
    routeKind: WrapperRouteKind;
    kind: "edge-hit" | "do-hit" | "coalesced" | "origin-ok" | "origin-err" | "rate-limited";
    count?: number;
    failover?: boolean;
    latencyMs?: number;
    clientKey?: string;
    clientKeys?: string[];
    region?: string;
    keyFormat?: string;
    accessProfile?: AccessProfile;
  }): void {
    const n = Math.max(1, Math.floor(opts.count ?? 1));
    const minTs = Math.floor(opts.nowMs / MINUTE_MS) * MINUTE_MS;
    const hourTs = Math.floor(opts.nowMs / HOUR_MS) * HOUR_MS;
    const hasLat = typeof opts.latencyMs === "number" && Number.isFinite(opts.latencyMs);
    const latMs = hasLat ? Math.max(0, Math.round(opts.latencyMs!)) : 0;
    const lat = emptyHistogram();
    if (hasLat) {
      lat[latencyBucketIndex(latMs)] = 1;
    }
    const fmt = normalizeKeyFormat(opts.keyFormat);
    const isPublic = opts.accessProfile === "public";
    const isInternal = opts.accessProfile === "internal";
    const delta: Omit<BucketRow, "bucketTs"> = {
      total: n,
      edgeHits: opts.kind === "edge-hit" ? n : 0,
      doHits: opts.kind === "do-hit" ? n : 0,
      coalesced: opts.kind === "coalesced" ? n : 0,
      originOk: opts.kind === "origin-ok" ? n : 0,
      originErr: opts.kind === "origin-err" ? n : 0,
      rateLimited: opts.kind === "rate-limited" ? n : 0,
      failovers: opts.failover ? n : 0,
      latencySumMs: latMs,
      latencyCount: hasLat ? 1 : 0,
      lat,
      epKey: 0,
      epM3u8: 0,
      epLyrics: 0,
      epStatus: 0,
      epWebplayback: 0,
      epLicense: 0,
      epClassic: 0,
      profDemo: !isPublic && !isInternal ? n : 0,
      profPublic: isPublic ? n : 0,
      profInternal: isInternal ? n : 0,
      fmtAes: fmt === "aes128cbc" ? n : 0,
      fmtX86: fmt === "x86" ? n : 0,
    };
    delta[routeEndpointKey(opts.routeKind)] = n;

    this.incrementBucket("m", minTs, delta);
    this.incrementBucket("h", hourTs, delta);

    if (opts.clientKey) {
      this.recordClientActivity(hourTs, opts.clientKey);
    }
    if (Array.isArray(opts.clientKeys)) {
      for (const ck of opts.clientKeys) {
        if (ck) this.recordClientActivity(hourTs, ck);
      }
    }
    const region = normalizeRegionTag(opts.region);
    if (region) {
      this.recordRegionTraffic(hourTs, region, n);
    }
  }

  recordEdgeBatch(items: EdgeHitBatchItem[], nowMs: number): void {
    for (const item of items) {
      if (!item || item.count <= 0) continue;
      this.recordEvent({
        nowMs,
        routeKind: item.routeKind,
        kind: item.kind === "rate-limited" ? "rate-limited" : "edge-hit",
        count: item.count,
        region: item.region,
        keyFormat: item.keyFormat,
        accessProfile: item.accessProfile,
        clientKeys: item.clientKeys,
      });
    }
  }

  recordSourceOutcome(opts: {
    sourceId: string;
    ok: boolean;
    failoverRescue: boolean;
    latencyMs: number;
    nowMs: number;
  }): void {
    const lat = Math.max(0, Math.round(opts.latencyMs));
    const okInc = opts.ok ? 1 : 0;
    const failInc = opts.ok ? 0 : 1;
    const rescueInc = opts.ok && opts.failoverRescue ? 1 : 0;

    if (!this.sql) {
      let row = this.memSources.get(opts.sourceId);
      if (!row) {
        row = {
          sourceId: opts.sourceId,
          requests: 0,
          okCount: 0,
          failCount: 0,
          failoverRescues: 0,
          latencySumMs: 0,
          latencyCount: 0,
        };
        this.memSources.set(opts.sourceId, row);
      }
      row.requests += 1;
      row.okCount += okInc;
      row.failCount += failInc;
      row.failoverRescues += rescueInc;
      row.latencySumMs += lat;
      row.latencyCount += 1;
      return;
    }

    try {
      this.sql.exec(
        `INSERT INTO source_metrics
          (source_id, requests, ok_count, fail_count, failover_rescues, latency_sum_ms, latency_count, updated_at)
         VALUES (?, 1, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(source_id) DO UPDATE SET
           requests = requests + 1,
           ok_count = ok_count + excluded.ok_count,
           fail_count = fail_count + excluded.fail_count,
           failover_rescues = failover_rescues + excluded.failover_rescues,
           latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms,
           latency_count = latency_count + 1,
           updated_at = excluded.updated_at`,
        opts.sourceId,
        okInc,
        failInc,
        rescueInc,
        lat,
        opts.nowMs,
      );
    } catch {
      // Telemetry must never fail live traffic.
    }
  }

  deleteSource(sourceId: string): void {
    this.memSources.delete(sourceId);
    if (!this.sql) return;
    try {
      this.sql.exec("DELETE FROM source_metrics WHERE source_id = ?", sourceId);
    } catch {
      // Best effort.
    }
  }

  sweep(nowMs: number): void {
    const minCut = nowMs - MIN_RETENTION_MS;
    const hourCut = nowMs - HOUR_RETENTION_MS;
    for (const ts of this.memMin.keys()) {
      if (ts < minCut) this.memMin.delete(ts);
    }
    for (const ts of this.memHour.keys()) {
      if (ts < hourCut) this.memHour.delete(ts);
    }
    for (const ts of this.memClients.keys()) {
      if (ts < hourCut) this.memClients.delete(ts);
    }
    for (const ts of this.memRegions.keys()) {
      if (ts < hourCut) this.memRegions.delete(ts);
    }
    if (!this.sql) return;
    try {
      this.sql.exec("DELETE FROM metrics_buckets WHERE granularity = 'm' AND bucket_ts < ?", minCut);
      this.sql.exec("DELETE FROM metrics_buckets WHERE granularity = 'h' AND bucket_ts < ?", hourCut);
      this.sql.exec("DELETE FROM client_activity_buckets WHERE bucket_ts < ?", hourCut);
      this.sql.exec("DELETE FROM region_metrics_buckets WHERE bucket_ts < ?", hourCut);
    } catch {
      // Best effort.
    }
  }

  query(range: TelemetryRange, nowMs: number): TelemetrySummary {
    let stepMs: number;
    let bucketCount: number;
    let granularity: "m" | "h";

    if (range === "1h") {
      stepMs = 2 * MINUTE_MS; // 30 crisp 2-minute points over 1h
      bucketCount = 30;
      granularity = "m";
    } else if (range === "7d") {
      stepMs = DAY_MS; // 7 daily points (aggregated from hourly buckets)
      bucketCount = 7;
      granularity = "h";
    } else {
      stepMs = HOUR_MS; // 24 hourly points over 24h
      bucketCount = 24;
      granularity = "h";
    }

    const endSlot = Math.floor(nowMs / stepMs) * stepMs;
    const startSlot = endSlot - (bucketCount - 1) * stepMs;
    const rawRows = this.readBuckets(granularity, startSlot);

    const grouped = new Map<number, BucketRow>();
    for (let i = 0; i < bucketCount; i++) {
      const ts = startSlot + i * stepMs;
      grouped.set(ts, emptyBucket(ts));
    }

    for (const r of rawRows) {
      const slotTs = Math.floor(r.bucketTs / stepMs) * stepMs;
      const target = grouped.get(slotTs);
      if (!target) continue;
      target.total += r.total;
      target.edgeHits += r.edgeHits;
      target.doHits += r.doHits;
      target.coalesced += r.coalesced;
      target.originOk += r.originOk;
      target.originErr += r.originErr;
      target.rateLimited += r.rateLimited;
      target.failovers += r.failovers;
      target.latencySumMs += r.latencySumMs;
      target.latencyCount += r.latencyCount;
      for (let i = 0; i < target.lat.length; i++) target.lat[i] += r.lat[i];
      target.epKey += r.epKey;
      target.epM3u8 += r.epM3u8;
      target.epLyrics += r.epLyrics;
      target.epStatus += r.epStatus;
      target.epWebplayback += r.epWebplayback;
      target.epLicense += r.epLicense;
      target.epClassic += r.epClassic;
      target.profDemo += r.profDemo;
      target.profPublic += r.profPublic;
      target.profInternal += r.profInternal;
      target.fmtAes += r.fmtAes;
      target.fmtX86 += r.fmtX86;
    }

    let totalRequests = 0;
    let edgeHits = 0;
    let doHits = 0;
    let coalesced = 0;
    let originOk = 0;
    let originErr = 0;
    let rateLimited = 0;
    let failovers = 0;
    let latencySum = 0;
    let latencyCount = 0;
    const totalHist = emptyHistogram();
    const endpoints: EndpointBreakdown = {
      key: 0,
      m3u8: 0,
      lyrics: 0,
      status: 0,
      webplayback: 0,
      license: 0,
      classic: 0,
    };
    const profiles: ProfileBreakdown = { demo: 0, public: 0, internal: 0 };
    const keyFormats: KeyFormatBreakdown = { aes128cbc: 0, x86: 0 };

    const series: TelemetryBucketPoint[] = [];
    for (let i = 0; i < bucketCount; i++) {
      const ts = startSlot + i * stepMs;
      const b = grouped.get(ts)!;
      totalRequests += b.total;
      edgeHits += b.edgeHits;
      doHits += b.doHits;
      coalesced += b.coalesced;
      originOk += b.originOk;
      originErr += b.originErr;
      rateLimited += b.rateLimited;
      failovers += b.failovers;
      latencySum += b.latencySumMs;
      latencyCount += b.latencyCount;
      for (let k = 0; k < totalHist.length; k++) totalHist[k] += b.lat[k];
      endpoints.key += b.epKey;
      endpoints.m3u8 += b.epM3u8;
      endpoints.lyrics += b.epLyrics;
      endpoints.status += b.epStatus;
      endpoints.webplayback += b.epWebplayback;
      endpoints.license += b.epLicense;
      endpoints.classic += b.epClassic;
      profiles.demo += b.profDemo;
      profiles.public += b.profPublic;
      profiles.internal += b.profInternal;
      keyFormats.aes128cbc += b.fmtAes;
      keyFormats.x86 += b.fmtX86;

      const hits = b.edgeHits + b.doHits + b.coalesced;
      series.push({
        ts,
        label: formatBucketLabel(ts, range),
        total: b.total,
        edgeHits: b.edgeHits,
        doHits: b.doHits,
        coalesced: b.coalesced,
        originOk: b.originOk,
        originErr: b.originErr,
        rateLimited: b.rateLimited,
        failovers: b.failovers,
        hitRate: b.total > 0 ? Math.round((hits / b.total) * 1000) / 10 : 0,
        avgLatencyMs: b.latencyCount > 0 ? Math.round(b.latencySumMs / b.latencyCount) : null,
      });
    }

    const cacheHits = edgeHits + doHits + coalesced;
    const hitRate = totalRequests > 0 ? Math.round((cacheHits / totalRequests) * 1000) / 10 : 0;
    const avgLatencyMs = latencyCount > 0 ? Math.round(latencySum / latencyCount) : null;
    const p50LatencyMs = estimateHistogramQuantile(totalHist, 0.5);
    const p95LatencyMs = estimateHistogramQuantile(totalHist, 0.95);
    const p99LatencyMs = estimateHistogramQuantile(totalHist, 0.99);

    const hourWindowStart =
      range === "1h"
        ? Math.floor((nowMs - HOUR_MS) / HOUR_MS) * HOUR_MS
        : Math.floor(startSlot / HOUR_MS) * HOUR_MS;
    const uniqueClients = this.readUniqueClients(hourWindowStart);
    const regions = this.readRegions(hourWindowStart);

    const rawSources = this.readSources();
    const totalSourceReqs = rawSources.reduce((acc, s) => acc + s.requests, 0);
    const sources: SourceTrafficStat[] = rawSources
      .sort((a, b) => b.requests - a.requests)
      .map((s) => ({
        sourceId: s.sourceId,
        requests: s.requests,
        okCount: s.okCount,
        failCount: s.failCount,
        failoverRescues: s.failoverRescues,
        avgLatencyMs: s.latencyCount > 0 ? Math.round(s.latencySumMs / s.latencyCount) : null,
        sharePct: totalSourceReqs > 0 ? Math.round((s.requests / totalSourceReqs) * 1000) / 10 : 0,
      }));

    return {
      range,
      totalRequests,
      edgeHits,
      doHits,
      coalesced,
      originOk,
      originErr,
      rateLimited,
      failovers,
      cacheHits,
      hitRate,
      avgLatencyMs,
      p50LatencyMs,
      p95LatencyMs,
      p99LatencyMs,
      uniqueClients,
      endpoints,
      profiles,
      keyFormats,
      regions,
      series,
      sources,
    };
  }

  private recordClientActivity(hourTs: number, clientKey: string): void {
    const hash = hashClientKey(clientKey);
    if (!hash) return;
    if (!this.sql) {
      let set = this.memClients.get(hourTs);
      if (!set) {
        set = new Set();
        this.memClients.set(hourTs, set);
      }
      set.add(hash);
      return;
    }
    try {
      this.sql.exec(
        "INSERT OR IGNORE INTO client_activity_buckets (bucket_ts, client_hash) VALUES (?, ?)",
        hourTs,
        hash,
      );
    } catch {
      // Telemetry must never fail live traffic.
    }
  }

  private recordRegionTraffic(hourTs: number, region: string, count: number): void {
    if (!this.sql) {
      let map = this.memRegions.get(hourTs);
      if (!map) {
        map = new Map();
        this.memRegions.set(hourTs, map);
      }
      map.set(region, (map.get(region) ?? 0) + count);
      return;
    }
    try {
      this.sql.exec(
        `INSERT INTO region_metrics_buckets (bucket_ts, region, requests)
         VALUES (?, ?, ?)
         ON CONFLICT(bucket_ts, region) DO UPDATE SET
           requests = requests + excluded.requests`,
        hourTs,
        region,
        count,
      );
    } catch {
      // Telemetry must never fail live traffic.
    }
  }

  private readUniqueClients(minHourTs: number): number {
    if (!this.sql) {
      const seen = new Set<string>();
      for (const [ts, set] of this.memClients) {
        if (ts >= minHourTs) {
          for (const h of set) seen.add(h);
        }
      }
      return seen.size;
    }
    try {
      for (const r of this.sql.exec(
        "SELECT COUNT(DISTINCT client_hash) AS n FROM client_activity_buckets WHERE bucket_ts >= ?",
        minHourTs,
      )) {
        return Number(r.n) || 0;
      }
    } catch {
      // Best effort.
    }
    return 0;
  }

  private readRegions(minHourTs: number): RegionTrafficStat[] {
    const totals = new Map<string, number>();
    if (!this.sql) {
      for (const [ts, map] of this.memRegions) {
        if (ts >= minHourTs) {
          for (const [region, count] of map) {
            totals.set(region, (totals.get(region) ?? 0) + count);
          }
        }
      }
    } else {
      try {
        for (const r of this.sql.exec(
          `SELECT region, SUM(requests) AS reqs
           FROM region_metrics_buckets
           WHERE bucket_ts >= ?
           GROUP BY region
           ORDER BY reqs DESC
           LIMIT 20`,
          minHourTs,
        )) {
          const region = String(r.region || "");
          const reqs = Number(r.reqs) || 0;
          if (region && reqs > 0) totals.set(region, reqs);
        }
      } catch {
        // Best effort.
      }
    }
    const grandTotal = [...totals.values()].reduce((a, b) => a + b, 0);
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([region, requests]) => ({
        region,
        requests,
        sharePct: grandTotal > 0 ? Math.round((requests / grandTotal) * 1000) / 10 : 0,
      }));
  }

  private incrementBucket(
    granularity: "m" | "h",
    bucketTs: number,
    d: Omit<BucketRow, "bucketTs">,
  ): void {
    if (!this.sql) {
      const map = granularity === "m" ? this.memMin : this.memHour;
      let cur = map.get(bucketTs);
      if (!cur) {
        cur = emptyBucket(bucketTs);
        map.set(bucketTs, cur);
      }
      cur.total += d.total;
      cur.edgeHits += d.edgeHits;
      cur.doHits += d.doHits;
      cur.coalesced += d.coalesced;
      cur.originOk += d.originOk;
      cur.originErr += d.originErr;
      cur.rateLimited += d.rateLimited;
      cur.failovers += d.failovers;
      cur.latencySumMs += d.latencySumMs;
      cur.latencyCount += d.latencyCount;
      for (let i = 0; i < cur.lat.length; i++) cur.lat[i] += d.lat[i];
      cur.epKey += d.epKey;
      cur.epM3u8 += d.epM3u8;
      cur.epLyrics += d.epLyrics;
      cur.epStatus += d.epStatus;
      cur.epWebplayback += d.epWebplayback;
      cur.epLicense += d.epLicense;
      cur.epClassic += d.epClassic;
      cur.profDemo += d.profDemo;
      cur.profPublic += d.profPublic;
      cur.profInternal += d.profInternal;
      cur.fmtAes += d.fmtAes;
      cur.fmtX86 += d.fmtX86;
      return;
    }

    try {
      this.sql.exec(
        `INSERT INTO metrics_buckets (
          granularity, bucket_ts, total, edge_hits, do_hits, coalesced,
          origin_ok, origin_err, rate_limited, failovers, latency_sum_ms, latency_count,
          lat_b0, lat_b1, lat_b2, lat_b3, lat_b4, lat_b5, lat_b6, lat_b7,
          ep_key, ep_m3u8, ep_lyrics, ep_status, ep_webplayback, ep_license, ep_classic,
          prof_demo, prof_public, prof_internal, fmt_aes, fmt_x86
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(granularity, bucket_ts) DO UPDATE SET
          total = total + excluded.total,
          edge_hits = edge_hits + excluded.edge_hits,
          do_hits = do_hits + excluded.do_hits,
          coalesced = coalesced + excluded.coalesced,
          origin_ok = origin_ok + excluded.origin_ok,
          origin_err = origin_err + excluded.origin_err,
          rate_limited = rate_limited + excluded.rate_limited,
          failovers = failovers + excluded.failovers,
          latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms,
          latency_count = latency_count + excluded.latency_count,
          lat_b0 = lat_b0 + excluded.lat_b0,
          lat_b1 = lat_b1 + excluded.lat_b1,
          lat_b2 = lat_b2 + excluded.lat_b2,
          lat_b3 = lat_b3 + excluded.lat_b3,
          lat_b4 = lat_b4 + excluded.lat_b4,
          lat_b5 = lat_b5 + excluded.lat_b5,
          lat_b6 = lat_b6 + excluded.lat_b6,
          lat_b7 = lat_b7 + excluded.lat_b7,
          ep_key = ep_key + excluded.ep_key,
          ep_m3u8 = ep_m3u8 + excluded.ep_m3u8,
          ep_lyrics = ep_lyrics + excluded.ep_lyrics,
          ep_status = ep_status + excluded.ep_status,
          ep_webplayback = ep_webplayback + excluded.ep_webplayback,
          ep_license = ep_license + excluded.ep_license,
          ep_classic = ep_classic + excluded.ep_classic,
          prof_demo = prof_demo + excluded.prof_demo,
          prof_public = prof_public + excluded.prof_public,
          prof_internal = prof_internal + excluded.prof_internal,
          fmt_aes = fmt_aes + excluded.fmt_aes,
          fmt_x86 = fmt_x86 + excluded.fmt_x86`,
        granularity,
        bucketTs,
        d.total,
        d.edgeHits,
        d.doHits,
        d.coalesced,
        d.originOk,
        d.originErr,
        d.rateLimited,
        d.failovers,
        d.latencySumMs,
        d.latencyCount,
        d.lat[0],
        d.lat[1],
        d.lat[2],
        d.lat[3],
        d.lat[4],
        d.lat[5],
        d.lat[6],
        d.lat[7],
        d.epKey,
        d.epM3u8,
        d.epLyrics,
        d.epStatus,
        d.epWebplayback,
        d.epLicense,
        d.epClassic,
        d.profDemo,
        d.profPublic,
        d.profInternal,
        d.fmtAes,
        d.fmtX86,
      );
    } catch {
      // Telemetry must never fail live traffic.
    }
  }

  private readBuckets(granularity: "m" | "h", minTs: number): BucketRow[] {
    if (!this.sql) {
      const map = granularity === "m" ? this.memMin : this.memHour;
      const out: BucketRow[] = [];
      for (const row of map.values()) {
        if (row.bucketTs >= minTs) out.push(row);
      }
      return out;
    }
    const out: BucketRow[] = [];
    try {
      for (const r of this.sql.exec(
        `SELECT bucket_ts, total, edge_hits, do_hits, coalesced, origin_ok, origin_err,
                rate_limited, failovers, latency_sum_ms, latency_count,
                lat_b0, lat_b1, lat_b2, lat_b3, lat_b4, lat_b5, lat_b6, lat_b7,
                ep_key, ep_m3u8, ep_lyrics, ep_status, ep_webplayback, ep_license, ep_classic,
                prof_demo, prof_public, prof_internal, fmt_aes, fmt_x86
         FROM metrics_buckets
         WHERE granularity = ? AND bucket_ts >= ?
         ORDER BY bucket_ts ASC`,
        granularity,
        minTs,
      )) {
        out.push({
          bucketTs: Number(r.bucket_ts) || 0,
          total: Number(r.total) || 0,
          edgeHits: Number(r.edge_hits) || 0,
          doHits: Number(r.do_hits) || 0,
          coalesced: Number(r.coalesced) || 0,
          originOk: Number(r.origin_ok) || 0,
          originErr: Number(r.origin_err) || 0,
          rateLimited: Number(r.rate_limited) || 0,
          failovers: Number(r.failovers) || 0,
          latencySumMs: Number(r.latency_sum_ms) || 0,
          latencyCount: Number(r.latency_count) || 0,
          lat: [
            Number(r.lat_b0) || 0,
            Number(r.lat_b1) || 0,
            Number(r.lat_b2) || 0,
            Number(r.lat_b3) || 0,
            Number(r.lat_b4) || 0,
            Number(r.lat_b5) || 0,
            Number(r.lat_b6) || 0,
            Number(r.lat_b7) || 0,
          ],
          epKey: Number(r.ep_key) || 0,
          epM3u8: Number(r.ep_m3u8) || 0,
          epLyrics: Number(r.ep_lyrics) || 0,
          epStatus: Number(r.ep_status) || 0,
          epWebplayback: Number(r.ep_webplayback) || 0,
          epLicense: Number(r.ep_license) || 0,
          epClassic: Number(r.ep_classic) || 0,
          profDemo: Number(r.prof_demo) || 0,
          profPublic: Number(r.prof_public) || 0,
          profInternal: Number(r.prof_internal) || 0,
          fmtAes: Number(r.fmt_aes) || 0,
          fmtX86: Number(r.fmt_x86) || 0,
        });
      }
    } catch {
      // Best effort.
    }
    return out;
  }

  private readSources(): SourceRow[] {
    if (!this.sql) return [...this.memSources.values()];
    const out: SourceRow[] = [];
    try {
      for (const r of this.sql.exec(
        `SELECT source_id, requests, ok_count, fail_count, failover_rescues, latency_sum_ms, latency_count
         FROM source_metrics`,
      )) {
        out.push({
          sourceId: String(r.source_id),
          requests: Number(r.requests) || 0,
          okCount: Number(r.ok_count) || 0,
          failCount: Number(r.fail_count) || 0,
          failoverRescues: Number(r.failover_rescues) || 0,
          latencySumMs: Number(r.latency_sum_ms) || 0,
          latencyCount: Number(r.latency_count) || 0,
        });
      }
    } catch {
      // Best effort.
    }
    return out;
  }
}
