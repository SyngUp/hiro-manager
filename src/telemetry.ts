import type { WrapperRouteKind } from "./policy.ts";
import type { SqlStorageLike } from "./types.ts";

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
  failovers: number;
  hitRate: number;
  avgLatencyMs: number | null;
}

export interface EndpointBreakdown {
  key: number;
  m3u8: number;
  lyrics: number;
  status: number;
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
  failovers: number;
  cacheHits: number;
  hitRate: number;
  avgLatencyMs: number | null;
  endpoints: EndpointBreakdown;
  series: TelemetryBucketPoint[];
  sources: SourceTrafficStat[];
}

export interface EdgeHitBatchItem {
  routeKind: WrapperRouteKind;
  count: number;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MIN_RETENTION_MS = 2 * HOUR_MS;
const HOUR_RETENTION_MS = 10 * DAY_MS;

type BucketRow = {
  bucketTs: number;
  total: number;
  edgeHits: number;
  doHits: number;
  coalesced: number;
  originOk: number;
  originErr: number;
  failovers: number;
  latencySumMs: number;
  latencyCount: number;
  epKey: number;
  epM3u8: number;
  epLyrics: number;
  epStatus: number;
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

function emptyBucket(bucketTs: number): BucketRow {
  return {
    bucketTs,
    total: 0,
    edgeHits: 0,
    doHits: 0,
    coalesced: 0,
    originOk: 0,
    originErr: 0,
    failovers: 0,
    latencySumMs: 0,
    latencyCount: 0,
    epKey: 0,
    epM3u8: 0,
    epLyrics: 0,
    epStatus: 0,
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

function routeEndpointKey(kind: WrapperRouteKind): "epKey" | "epM3u8" | "epLyrics" | "epStatus" {
  switch (kind) {
    case "key":
    case "prefetch-key":
      return "epKey";
    case "m3u8":
      return "epM3u8";
    case "lyrics":
      return "epLyrics";
    case "status":
      return "epStatus";
  }
}

export class TelemetryStore {
  private readonly sql: SqlStorageLike | null;
  private readonly memMin = new Map<number, BucketRow>();
  private readonly memHour = new Map<number, BucketRow>();
  private readonly memSources = new Map<string, SourceRow>();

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
          failovers INTEGER NOT NULL DEFAULT 0,
          latency_sum_ms INTEGER NOT NULL DEFAULT 0,
          latency_count INTEGER NOT NULL DEFAULT 0,
          ep_key INTEGER NOT NULL DEFAULT 0,
          ep_m3u8 INTEGER NOT NULL DEFAULT 0,
          ep_lyrics INTEGER NOT NULL DEFAULT 0,
          ep_status INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (granularity, bucket_ts)
        )
      `);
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
    }
  }

  recordEvent(opts: {
    nowMs: number;
    routeKind: WrapperRouteKind;
    kind: "edge-hit" | "do-hit" | "coalesced" | "origin-ok" | "origin-err";
    count?: number;
    failover?: boolean;
    latencyMs?: number;
  }): void {
    const n = Math.max(1, Math.floor(opts.count ?? 1));
    const minTs = Math.floor(opts.nowMs / MINUTE_MS) * MINUTE_MS;
    const hourTs = Math.floor(opts.nowMs / HOUR_MS) * HOUR_MS;
    const delta = {
      total: n,
      edgeHits: opts.kind === "edge-hit" ? n : 0,
      doHits: opts.kind === "do-hit" ? n : 0,
      coalesced: opts.kind === "coalesced" ? n : 0,
      originOk: opts.kind === "origin-ok" ? n : 0,
      originErr: opts.kind === "origin-err" ? n : 0,
      failovers: opts.failover ? n : 0,
      latencySumMs: typeof opts.latencyMs === "number" && Number.isFinite(opts.latencyMs) ? Math.max(0, Math.round(opts.latencyMs)) : 0,
      latencyCount: typeof opts.latencyMs === "number" && Number.isFinite(opts.latencyMs) ? 1 : 0,
      epKey: 0,
      epM3u8: 0,
      epLyrics: 0,
      epStatus: 0,
    };
    delta[routeEndpointKey(opts.routeKind)] = n;

    this.incrementBucket("m", minTs, delta);
    this.incrementBucket("h", hourTs, delta);
  }

  recordEdgeBatch(items: EdgeHitBatchItem[], nowMs: number): void {
    for (const item of items) {
      if (!item || item.count <= 0) continue;
      this.recordEvent({
        nowMs,
        routeKind: item.routeKind,
        kind: "edge-hit",
        count: item.count,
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
    if (!this.sql) return;
    try {
      this.sql.exec("DELETE FROM metrics_buckets WHERE granularity = 'm' AND bucket_ts < ?", minCut);
      this.sql.exec("DELETE FROM metrics_buckets WHERE granularity = 'h' AND bucket_ts < ?", hourCut);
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
      target.failovers += r.failovers;
      target.latencySumMs += r.latencySumMs;
      target.latencyCount += r.latencyCount;
      target.epKey += r.epKey;
      target.epM3u8 += r.epM3u8;
      target.epLyrics += r.epLyrics;
      target.epStatus += r.epStatus;
    }

    let totalRequests = 0;
    let edgeHits = 0;
    let doHits = 0;
    let coalesced = 0;
    let originOk = 0;
    let originErr = 0;
    let failovers = 0;
    let latencySum = 0;
    let latencyCount = 0;
    const endpoints: EndpointBreakdown = { key: 0, m3u8: 0, lyrics: 0, status: 0 };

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
      failovers += b.failovers;
      latencySum += b.latencySumMs;
      latencyCount += b.latencyCount;
      endpoints.key += b.epKey;
      endpoints.m3u8 += b.epM3u8;
      endpoints.lyrics += b.epLyrics;
      endpoints.status += b.epStatus;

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
        failovers: b.failovers,
        hitRate: b.total > 0 ? Math.round((hits / b.total) * 1000) / 10 : 0,
        avgLatencyMs: b.latencyCount > 0 ? Math.round(b.latencySumMs / b.latencyCount) : null,
      });
    }

    const cacheHits = edgeHits + doHits + coalesced;
    const hitRate = totalRequests > 0 ? Math.round((cacheHits / totalRequests) * 1000) / 10 : 0;
    const avgLatencyMs = latencyCount > 0 ? Math.round(latencySum / latencyCount) : null;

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
      failovers,
      cacheHits,
      hitRate,
      avgLatencyMs,
      endpoints,
      series,
      sources,
    };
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
      cur.failovers += d.failovers;
      cur.latencySumMs += d.latencySumMs;
      cur.latencyCount += d.latencyCount;
      cur.epKey += d.epKey;
      cur.epM3u8 += d.epM3u8;
      cur.epLyrics += d.epLyrics;
      cur.epStatus += d.epStatus;
      return;
    }

    try {
      this.sql.exec(
        `INSERT INTO metrics_buckets (
          granularity, bucket_ts, total, edge_hits, do_hits, coalesced,
          origin_ok, origin_err, failovers, latency_sum_ms, latency_count,
          ep_key, ep_m3u8, ep_lyrics, ep_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(granularity, bucket_ts) DO UPDATE SET
          total = total + excluded.total,
          edge_hits = edge_hits + excluded.edge_hits,
          do_hits = do_hits + excluded.do_hits,
          coalesced = coalesced + excluded.coalesced,
          origin_ok = origin_ok + excluded.origin_ok,
          origin_err = origin_err + excluded.origin_err,
          failovers = failovers + excluded.failovers,
          latency_sum_ms = latency_sum_ms + excluded.latency_sum_ms,
          latency_count = latency_count + excluded.latency_count,
          ep_key = ep_key + excluded.ep_key,
          ep_m3u8 = ep_m3u8 + excluded.ep_m3u8,
          ep_lyrics = ep_lyrics + excluded.ep_lyrics,
          ep_status = ep_status + excluded.ep_status`,
        granularity,
        bucketTs,
        d.total,
        d.edgeHits,
        d.doHits,
        d.coalesced,
        d.originOk,
        d.originErr,
        d.failovers,
        d.latencySumMs,
        d.latencyCount,
        d.epKey,
        d.epM3u8,
        d.epLyrics,
        d.epStatus,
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
                failovers, latency_sum_ms, latency_count, ep_key, ep_m3u8, ep_lyrics, ep_status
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
          failovers: Number(r.failovers) || 0,
          latencySumMs: Number(r.latency_sum_ms) || 0,
          latencyCount: Number(r.latency_count) || 0,
          epKey: Number(r.ep_key) || 0,
          epM3u8: Number(r.ep_m3u8) || 0,
          epLyrics: Number(r.ep_lyrics) || 0,
          epStatus: Number(r.ep_status) || 0,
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
