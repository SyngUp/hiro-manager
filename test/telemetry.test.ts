import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { HiroManagerCoordinator } from "../src/manager-do.ts";
import { TelemetryStore, estimateHistogramQuantile, hashClientKey } from "../src/telemetry.ts";
import type {
  AnalyticsEngineDataPoint,
  CacheLike,
  SqlStorageLike,
  WorkerEnv,
} from "../src/types.ts";
import { handleFetch, resolveMountedPath } from "../src/worker.ts";

function makeDoSqlAdapter(): SqlStorageLike {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...params: unknown[]) {
      const trimmed = query.trim().toUpperCase();
      const stmt = db.prepare(query);
      if (trimmed.startsWith("SELECT") || trimmed.startsWith("PRAGMA")) {
        return (stmt.all(...(params as [])) as Record<string, unknown>[])[Symbol.iterator]();
      }
      stmt.run(...(params as []));
      return [][Symbol.iterator]();
    },
  };
}

function makeMemoryCache(): CacheLike {
  const store = new Map<string, Response>();
  return {
    async match(req: Request) {
      const hit = store.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req: Request, res: Response) {
      store.set(req.url, res.clone());
    },
  };
}

test("TelemetryStore smoothly migrates legacy SQLite metrics_buckets and computes 429, quantiles, clients, regions, and formats", () => {
  const sql = makeDoSqlAdapter();
  // Create legacy schema without rate_limited, lat_b0..b7, fmt_aes, fmt_x86
  sql.exec(`
    CREATE TABLE metrics_buckets (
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
  const now = Date.UTC(2026, 11, 22, 12, 30, 0);
  const hourTs = Math.floor(now / 3_600_000) * 3_600_000;
  sql.exec(
    `INSERT INTO metrics_buckets (granularity, bucket_ts, total, origin_ok, ep_key) VALUES ('h', ?, 5, 5, 5)`,
    hourTs,
  );

  const store = new TelemetryStore(sql);
  for (const ms of [30, 45, 80, 90, 120, 180, 220, 400, 900, 3200]) {
    store.recordEvent({
      nowMs: now,
      routeKind: "key",
      kind: "origin-ok",
      latencyMs: ms,
      clientKey: ms < 200 ? "1.2.3.4" : "5.6.7.8",
      region: ms < 200 ? "jp" : "us",
      keyFormat: ms < 200 ? "aes128cbc" : "x86",
    });
  }
  store.recordEvent({
    nowMs: now,
    routeKind: "key",
    kind: "rate-limited",
    clientKey: "9.9.9.9",
    region: "jp",
    keyFormat: "aes128cbc",
  });
  store.recordEdgeBatch(
    [{ routeKind: "lyrics", count: 3, region: "cn", keyFormat: "" }],
    now,
  );

  const summary = store.query("24h", now);
  assert.equal(summary.totalRequests, 5 + 10 + 1 + 3);
  assert.equal(summary.rateLimited, 1);
  assert.equal(summary.uniqueClients, 3);
  assert.equal(summary.keyFormats.aes128cbc, 7); // 6 ok + 1 rate-limited
  assert.equal(summary.keyFormats.x86, 4);
  assert.equal(summary.regions[0]?.region, "jp");
  assert.equal(summary.regions[0]?.requests, 7);
  assert.ok(summary.p50LatencyMs !== null && summary.p50LatencyMs >= 100 && summary.p50LatencyMs <= 250);
  assert.ok(summary.p95LatencyMs !== null && summary.p95LatencyMs >= 900);
  assert.ok(summary.p99LatencyMs !== null && summary.p99LatencyMs >= 2500);
  assert.notEqual(hashClientKey("1.2.3.4"), "1.2.3.4");
  assert.equal(estimateHistogramQuantile([0, 0, 0, 0, 0, 0, 0, 0], 0.95), null);
});

test("Worker writes HIRO_AE telemetry for 429 rate limits, EDGE-HIT, and supports MOUNT_PREFIX + same-origin GET", async () => {
  const sql = makeDoSqlAdapter();
  const points: AnalyticsEngineDataPoint[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.endsWith("/status")) {
      return new Response(
        JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true, regions: ["jp"] } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({ code: 0, msg: "SUCCESS", data: { m3u8: "https://cdn.example/a.m3u8" } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const coordinator = new HiroManagerCoordinator(
    {
      ALLOWED_ORIGINS: "https://demo.amdl.dev",
      IP_PER_MINUTE: "1",
    },
    { sql, fetchImpl: fakeFetch },
  );
  const envRef: WorkerEnv = {
    ADMIN_PASSWORD: "secret-pass",
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
    MOUNT_PREFIX: "/wrapper",
    IP_PER_MINUTE: "1",
    HIRO_AE: {
      writeDataPoint(p?: AnalyticsEngineDataPoint) {
        if (p) points.push(p);
      },
    },
    HIRO_MANAGER: {
      idFromName: (n: string) => n,
      get: () => ({
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          coordinator.handle(new Request(input, init)),
      }),
    },
  };

  // Seed one relay source via coordinator admin API
  const saveRes = await coordinator.handle(
    new Request("https://hiro-manager.internal/admin/relays/save", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "jp-bridge", url: "https://bridge.example", regions: ["jp"] }),
    }),
  );
  assert.equal(saveRes.status, 200);

  const cache = makeMemoryCache();

  // 1. Mount prefix resolution + root redirect + admin HTML basePath
  assert.deepEqual(resolveMountedPath("/wrapper/status", envRef), {
    basePath: "/wrapper",
    innerPath: "/status",
  });
  assert.deepEqual(resolveMountedPath("/status", envRef), {
    basePath: "",
    innerPath: "/status",
  });

  const redir = await handleFetch(new Request("https://demo.amdl.dev/wrapper"), envRef, null, { cache });
  assert.equal(redir.status, 302);
  assert.equal(redir.headers.get("location"), "/wrapper/admin");

  const adminHtmlRes = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/admin"),
    envRef,
    null,
    { cache },
  );
  assert.equal(adminHtmlRes.status, 200);
  const html = await adminHtmlRes.text();
  assert.match(html, /data-base-path="\/wrapper"/);
  assert.match(html, /https:\/\/demo\.amdl\.dev\/wrapper/);

  // 2. Same-origin GET without Origin header (browser Sec-Fetch-Site: same-origin) passes!
  const m3u8First = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/m3u8?adamId=1001&region=jp", {
      headers: { "sec-fetch-site": "same-origin", "cf-connecting-ip": "203.0.113.10" },
    }),
    envRef,
    null,
    { cache },
  );
  assert.equal(m3u8First.status, 200);

  // 3. Second distinct adamId from same IP triggers per-IP 429 and records rateLimited in DO + WAE!
  const m3u8Limited = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/m3u8?adamId=1002&region=jp", {
      headers: { "sec-fetch-site": "same-origin", "cf-connecting-ip": "203.0.113.10" },
    }),
    envRef,
    null,
    { cache },
  );
  assert.equal(m3u8Limited.status, 429);

  // 4. Repeat first adamId hits L1 EDGE-HIT and writes WAE point
  const m3u8EdgeHit = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/m3u8?adamId=1001&region=jp", {
      headers: { "sec-fetch-site": "same-origin", "cf-connecting-ip": "203.0.113.10" },
    }),
    envRef,
    null,
    { cache },
  );
  assert.equal(m3u8EdgeHit.status, 200);
  assert.equal(m3u8EdgeHit.headers.get("x-relay-cache"), "EDGE-HIT");

  // Verify DO telemetry recorded rateLimited = 1
  const metricsRes = await coordinator.handle(
    new Request("https://hiro-manager.internal/admin/metrics?range=24h"),
  );
  const metricsJson = (await metricsRes.json()) as { telemetry: { rateLimited: number; uniqueClients: number } };
  assert.equal(metricsJson.telemetry.rateLimited, 1);
  assert.equal(metricsJson.telemetry.uniqueClients, 1);

  // Verify WAE recorded all 3 calls: origin-ok, rate-limited (ip-quota), EDGE-HIT
  assert.equal(points.length, 3);
  assert.equal(points[0]?.blobs?.[2], "ok");
  assert.equal(points[1]?.blobs?.[2], "rate-limited");
  assert.equal(points[1]?.blobs?.[8], "ip-quota");
  assert.equal(points[2]?.blobs?.[1], "EDGE-HIT");
});
