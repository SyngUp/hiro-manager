import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { extractResourceKey } from "../src/eafp-pool.ts";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { NativeEngineLike } from "../src/native-engine.ts";
import { parseWrapperRoute } from "../src/policy.ts";
import type { NativeAccountView, SqlStorageLike, WorkerEnv } from "../src/types.ts";
import { handleFetch } from "../src/worker.ts";

function makeDoSqlAdapter(): SqlStorageLike {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...params: unknown[]) {
      const trimmed = query.trim().toUpperCase();
      const stmt = db.prepare(query);
      if (trimmed.startsWith("SELECT")) {
        return (stmt.all(...(params as [])) as Record<string, unknown>[])[Symbol.iterator]();
      }
      stmt.run(...(params as []));
      return [][Symbol.iterator]();
    },
  };
}

function makeEnv(coordinator: HiroManagerCoordinator, extra: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
    ADMIN_PASSWORD: "admin-secret-password",
    HIRO_MANAGER: {
      idFromName: () => "singleton",
      get: () => ({
        fetch: (input: RequestInfo | URL, init?: RequestInit) => coordinator.handle(new Request(input, init)),
      }),
    },
    ...extra,
  };
}

const ADMIN_HEADERS = {
  authorization: "Bearer admin-secret-password",
  "content-type": "application/json",
};

const PUBLIC_HEADERS = {
  origin: "https://demo.amdl.dev",
  "sec-fetch-site": "same-site",
};

test("EAFP load balancing passively cools down failing sources, fails over on exceptions & 200-error envelopes, and self-heals", async () => {
  let now = 1_000_000;
  let aMode: "502" | "throw" | "json500" | "ok" = "502";
  const hits: string[] = [];

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      now: () => now,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        hits.push(u.hostname);
        if (u.hostname === "a.example") {
          if (aMode === "throw") throw new Error("socket reset");
          if (aMode === "502") {
            return new Response(JSON.stringify({ code: 502, msg: "bad gateway" }), { status: 502 });
          }
          if (aMode === "json500") {
            return new Response(JSON.stringify({ code: 500, msg: "upstream error" }), { status: 200 });
          }
        }
        const adamId = u.searchParams.get("adamId") || "1";
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://${u.hostname}/${adamId}.m3u8` } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  const a = coordinator.relaySources.upsert({ name: "Node A", url: "https://a.example", regions: ["us"] });
  coordinator.relaySources.upsert({ name: "Node B", url: "https://b.example", regions: ["us"] });
  coordinator.configStore.save({ defaultSourceId: a.id, routingStrategy: "round-robin" });
  const env = makeEnv(coordinator);

  // 1. Request 1 tries A first -> 502 -> EAFP fails over to B seamlessly, putting A into 10s cooldown.
  const r1 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=101", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get("x-relay-failover"), "1");
  assert.equal(r1.headers.get("x-relay-attempts"), "2");
  assert.deepEqual(hits, ["a.example", "b.example"]);

  // 2. While A is in cooldown, next 3 requests go straight to healthy B without hitting A!
  hits.length = 0;
  for (const id of ["102", "103", "104"]) {
    const r = await handleFetch(new Request(`https://hiro.example/m3u8?adamId=${id}`, { headers: PUBLIC_HEADERS }), env, null, { cache: null });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-relay-failover"), null);
  }
  assert.deepEqual(hits, ["b.example", "b.example", "b.example"]);

  // 3. Advance clock past A's 10s cooldown, set A to throw -> still fails over cleanly to B!
  now += 15_000;
  aMode = "throw";
  hits.length = 0;
  const rThrow = await handleFetch(new Request("https://hiro.example/m3u8?adamId=105", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  assert.equal(rThrow.status, 200);
  assert.ok(hits.includes("b.example"));

  // 4. Reset health via admin endpoint, test HTTP 200 with logical { code: 500 } envelope -> fails over to B!
  const resetRes = await handleFetch(
    new Request("https://hiro.example/_admin/sources/reset-health", {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ id: a.id }),
    }),
    env,
  );
  assert.equal(resetRes.status, 200);
  const resetJson = (await resetRes.json()) as { ok: boolean; overview: { sources: Array<{ id: string; health: { status: string } }> } };
  assert.equal(resetJson.ok, true);
  assert.equal(resetJson.overview.sources.find((s) => s.id === a.id)?.health.status, "healthy");

  aMode = "json500";
  hits.length = 0;
  for (const id of ["106", "107"]) {
    const r = await handleFetch(new Request(`https://hiro.example/m3u8?adamId=${id}`, { headers: PUBLIC_HEADERS }), env, null, { cache: null });
    assert.equal(r.status, 200);
    const body = (await r.json()) as { code: number; data: { m3u8: string } };
    assert.equal(body.code, 0);
    assert.match(body.data.m3u8, /b\.example/);
  }
  assert.equal(coordinator.eafp.getHealthView(a.id, now).status, "cooldown");

  // 5. After cooldown expires and A recovers, A returns to Tier 0 healthy on first 200!
  now += 60_000;
  aMode = "ok";
  hits.length = 0;
  for (const id of ["108", "109"]) {
    const r = await handleFetch(new Request(`https://hiro.example/m3u8?adamId=${id}`, { headers: PUBLIC_HEADERS }), env, null, { cache: null });
    assert.equal(r.status, 200);
  }
  assert.ok(hits.includes("a.example"));
  assert.ok(hits.includes("b.example"));
  assert.equal(coordinator.eafp.getHealthView(a.id, now).status, "healthy");
});

test("EAFP cross-region load balancing tries peers without pre-check and immediately suspends blind peer trials after regional 404", async () => {
  let now = 2_000_000;
  const hits: string[] = [];

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      now: () => now,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        hits.push(`${u.hostname}:${u.searchParams.get("adamId")}`);
        const adamId = u.searchParams.get("adamId") || "";
        // Tracks 9001..9005 are JP-exclusive (US peer returns 404).
        if (u.hostname === "us-peer.example" && adamId.startsWith("900")) {
          return new Response(JSON.stringify({ code: 404, msg: "regional unavailable" }), { status: 404 });
        }
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://${u.hostname}/${adamId}.m3u8` } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  const jp = coordinator.relaySources.upsert({ name: "JP Primary", url: "https://jp-primary.example", regions: ["jp"] });
  const us = coordinator.relaySources.upsert({ name: "US Peer", url: "https://us-peer.example", regions: ["us"] });
  coordinator.configStore.save({ defaultSourceId: jp.id, routingStrategy: "round-robin" });
  const env = makeEnv(coordinator);

  // 1. Global tracks requested with ?region=jp load-balance across BOTH jp-primary and us-peer (EAFP, no pre-check!).
  for (const id of ["5001", "5002"]) {
    const r = await handleFetch(
      new Request(`https://hiro.example/m3u8?adamId=${id}&region=jp`, { headers: PUBLIC_HEADERS }),
      env,
      null,
      { cache: null },
    );
    assert.equal(r.status, 200);
  }
  assert.deepEqual(hits, ["jp-primary.example:5001", "us-peer.example:5002"]);

  // 2. Burst of 4 JP-exclusive tracks: at most ONE wasted attempt hits us-peer, then blind trials suspend for 60s!
  hits.length = 0;
  for (const id of ["9001", "9002", "9003", "9004"]) {
    const r = await handleFetch(
      new Request(`https://hiro.example/m3u8?adamId=${id}&region=jp`, { headers: PUBLIC_HEADERS }),
      env,
      null,
      { cache: null },
    );
    assert.equal(r.status, 200);
  }
  const usRefusals = hits.filter((h) => h.startsWith("us-peer.example:")).length;
  assert.equal(usRefusals, 1, `expected at most 1 blind peer attempt before suspension, got: ${hits.join(", ")}`);
  // Regional 404 must NOT degrade US peer's overall health!
  assert.equal(coordinator.eafp.getHealthView(us.id, now).status, "healthy");

  // 3. After 60s suspension expires, US peer re-enters cross-region EAFP pool automatically.
  now += 65_000;
  hits.length = 0;
  for (const id of ["5010", "5011"]) {
    const r = await handleFetch(
      new Request(`https://hiro.example/m3u8?adamId=${id}&region=jp`, { headers: PUBLIC_HEADERS }),
      env,
      null,
      { cache: null },
    );
    assert.equal(r.status, 200);
  }
  assert.ok(hits.some((h) => h.startsWith("us-peer.example:")));
});

test("EAFP prefers least in-flight load over busy source", async () => {
  const hits: string[] = [];
  let releaseFirst!: () => void;
  const firstPending = new Promise<void>((r) => {
    releaseFirst = r;
  });

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        hits.push(u.hostname);
        if (u.hostname === "slow-a.example") {
          await firstPending;
        }
        const adamId = u.searchParams.get("adamId") || "1";
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://${u.hostname}/${adamId}.m3u8` } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  const a = coordinator.relaySources.upsert({ name: "Slow A", url: "https://slow-a.example", regions: ["us"] });
  coordinator.relaySources.upsert({ name: "Fast B", url: "https://fast-b.example", regions: ["us"] });
  coordinator.configStore.save({ defaultSourceId: a.id, routingStrategy: "round-robin" });
  const env = makeEnv(coordinator);

  // Start request 1 on slow-a (stays in-flight).
  const p1 = handleFetch(new Request("https://hiro.example/m3u8?adamId=701", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  await new Promise((r) => setTimeout(r, 15));

  // While slow-a has inFlight=1, requests 2 and 3 should BOTH prefer idle fast-b!
  const r2 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=702", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  const r3 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=703", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 200);

  releaseFirst();
  const r1 = await p1;
  assert.equal(r1.status, 200);
  assert.deepEqual(hits, ["slow-a.example", "fast-b.example", "fast-b.example"]);
});

test("bugfixes: lyrics syllable=false preserved, relay token clearing works, probe bypassCache does not write L2, edge meta coalesces", async () => {
  // 1. /lyrics syllable=false / 0 must preserve syllable=0 in upstreamPath!
  const lyrFalse = parseWrapperRoute(new URL("https://x/lyrics?adamId=123&syllable=false"));
  assert.equal(lyrFalse.ok, true);
  if (lyrFalse.ok) assert.match(lyrFalse.upstreamPath, /syllable=0/);

  const lyrZero = parseWrapperRoute(new URL("https://x/lyrics?adamId=123&syllable=0"));
  assert.equal(lyrZero.ok, true);
  if (lyrZero.ok) assert.match(lyrZero.upstreamPath, /syllable=0/);

  // 2. Relay token can be explicitly cleared when editing, while omitting token preserves it.
  let metaCalls = 0;
  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.pathname === "/status") {
          return new Response(JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true, regions: ["jp"] } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId: "888", m3u8: "https://cdn/888.m3u8" } }),
          { status: 200 },
        );
      },
    },
  );
  const saved = coordinator.relaySources.upsert({ name: "Bridge", url: "https://b.example", token: "secret-tok", regions: ["jp"] });
  assert.equal(saved.token, "secret-tok");

  const kept = coordinator.relaySources.upsert({ id: saved.id, name: "Bridge Renamed", url: "https://b.example", regions: ["jp"] });
  assert.equal(kept.token, "secret-tok");

  const cleared = coordinator.relaySources.upsert({ id: saved.id, name: "Bridge NoAuth", url: "https://b.example", token: "", regions: ["jp"] });
  assert.equal(cleared.token, "");

  // 3. Admin probe with bypassCache=true does not write into L2 cache.
  const env: WorkerEnv = {
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
    ADMIN_PASSWORD: "admin-secret-password",
    HIRO_MANAGER: {
      idFromName: () => "singleton",
      get: () => ({
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
          if (u.pathname === "/meta") {
            metaCalls++;
            await new Promise((r) => setTimeout(r, 15));
          }
          return coordinator.handle(new Request(input, init));
        },
      }),
    },
  };

  const probeBypass = await handleFetch(
    new Request("https://hiro.example/_admin/probe", {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ endpoint: "/m3u8", adamId: "888", bypassCache: true }),
    }),
    env,
  );
  assert.equal(probeBypass.status, 200);
  assert.equal(coordinator.l2.stats(Date.now()).memoryEntries, 0);

  // 4. Cold-isolate concurrent requests coalesce /meta RPC into 1 call.
  const burst = await Promise.all([
    handleFetch(new Request("https://hiro.example/status", { headers: PUBLIC_HEADERS }), env, null, { cache: null }),
    handleFetch(new Request("https://hiro.example/status", { headers: PUBLIC_HEADERS }), env, null, { cache: null }),
    handleFetch(new Request("https://hiro.example/status", { headers: PUBLIC_HEADERS }), env, null, { cache: null }),
  ]);
  assert.ok(burst.every((r) => r.status === 200));
  assert.equal(metaCalls, 1);

  // 5. /lyrics cacheKey isolates region even with explicit language, and resourceKey differentiates language/syllable.
  const lyrJp = parseWrapperRoute(new URL("https://x/lyrics?adamId=123&language=ja-JP&region=jp"));
  const lyrUs = parseWrapperRoute(new URL("https://x/lyrics?adamId=123&language=ja-JP&region=us"));
  assert.equal(lyrJp.ok && lyrUs.ok, true);
  if (lyrJp.ok && lyrUs.ok) {
    assert.notEqual(lyrJp.cacheKey, lyrUs.cacheKey);
  }
  assert.notEqual(
    extractResourceKey("lyrics", "/lyrics?adamId=123&language=ja-JP&syllable=true"),
    extractResourceKey("lyrics", "/lyrics?adamId=123&language=en-US&syllable=0"),
  );

  // 6. Resetting an unrelated source preserves existing cross-region blind-trial suspension for other regions.
  const now = 5_000_000;
  const srcJp = { id: "s-jp", kind: "relay" as const, name: "JP", regions: ["jp"], enabled: true, isDefault: true };
  const srcUs = { id: "s-us", kind: "relay" as const, name: "US", regions: ["us"], enabled: true, isDefault: false };
  const srcCn = { id: "s-cn", kind: "relay" as const, name: "CN", regions: ["cn"], enabled: true, isDefault: false };
  coordinator.eafp.recordOutcome(
    srcUs,
    { kind: "not-found", reason: "404", shouldHoldGlobalSlot: false },
    { routeKind: "m3u8", resourceKey: "999", targetRegion: "jp", isPeer: true, latencyMs: 10, now },
  );
  // Resetting CN source must NOT clear US peer's blind-trial suspension!
  coordinator.eafp.resetSource(srcCn.id, srcCn.regions);
  const pickAfterCnReset = coordinator.eafp.pickNextCandidate([srcJp, srcUs], {
    strategy: "round-robin",
    routeKind: "m3u8",
    resourceKey: "1000",
    region: "jp",
    instance: "",
    preferPrimary: false,
    tried: new Set(),
    now: now + 1000,
  });
  assert.equal(pickAfterCnReset?.source.id, "s-jp");
});

test("per-source rate limits spill over via EAFP and return 429 when all sources are saturated", async () => {
  let now = 8_000_000;
  const hits: string[] = [];

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      now: () => now,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        hits.push(u.hostname);
        const adamId = u.searchParams.get("adamId") || "1";
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://${u.hostname}/${adamId}.m3u8` } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  const a = coordinator.relaySources.upsert({ name: "Node A", url: "https://a.example", regions: ["us"] });
  const b = coordinator.relaySources.upsert({ name: "Node B", url: "https://b.example", regions: ["us"] });
  coordinator.configStore.save({ defaultSourceId: a.id, routingStrategy: "failover" });
  const env = makeEnv(coordinator);

  // Set per-source limit: Node A max 1 req/min, Node B max 1 req/min.
  const limA = await handleFetch(
    new Request("https://hiro.example/_admin/sources/limits", {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ id: a.id, maxPerMinute: 1, maxConcurrency: 2 }),
    }),
    env,
  );
  assert.equal(limA.status, 200);
  const limB = await handleFetch(
    new Request("https://hiro.example/_admin/sources/limits", {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ id: b.id, maxPerMinute: 1, maxConcurrency: null }),
    }),
    env,
  );
  assert.equal(limB.status, 200);

  // 1st request -> hits primary A.
  const r1 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=201", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  assert.equal(r1.status, 200);
  // 2nd request -> A is throttled, spills over seamlessly to B!
  const r2 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=202", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  assert.equal(r2.status, 200);
  assert.deepEqual(hits, ["a.example", "b.example"]);

  // 3rd request -> BOTH A and B hit per-source 1/min limit -> returns 429 with Retry-After!
  const r3 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=203", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  assert.equal(r3.status, 429);
  assert.ok(Number(r3.headers.get("retry-after")) >= 1);

  // Advance clock 61s -> window resets, requests succeed again.
  now += 61_000;
  const r4 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=204", { headers: PUBLIC_HEADERS }), env, null, { cache: null });
  assert.equal(r4.status, 200);
});

test("telemetry persists L1 edge hits, L2 DO hits, origin calls, endpoints, and source shares", async () => {
  const now = 1_760_000_000_000;
  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      now: () => now,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        const adamId = u.searchParams.get("adamId") || "1";
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://cdn/${adamId}.m3u8` } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  coordinator.relaySources.upsert({ name: "Tokyo Node", url: "https://jp.example", regions: ["jp"] });
  const env = makeEnv(coordinator);
  const store = new Map<string, Response>();
  const cache = {
    async match(req: Request) { const h = store.get(req.url); return h ? h.clone() : undefined; },
    async put(req: Request, res: Response) { store.set(req.url, res.clone()); },
  };

  // 1 origin miss -> populates L2 & L1; 1 L1 edge hit; 1 L2 DO hit (cache: null).
  await handleFetch(new Request("https://hiro.example/m3u8?adamId=301", { headers: PUBLIC_HEADERS }), env, null, { cache });
  await handleFetch(new Request("https://hiro.example/m3u8?adamId=301", { headers: PUBLIC_HEADERS }), env, null, { cache });
  await handleFetch(new Request("https://hiro.example/m3u8?adamId=301", { headers: PUBLIC_HEADERS }), env, null, { cache: null });

  // GET /_admin/metrics flushes pending isolate L1 edge hits and returns real totals.
  const metricsRes = await handleFetch(
    new Request("https://hiro.example/_admin/metrics?range=24h", { headers: ADMIN_HEADERS }),
    env,
  );
  assert.equal(metricsRes.status, 200);
  const data = (await metricsRes.json()) as {
    ok: boolean;
    telemetry: {
      totalRequests: number;
      edgeHits: number;
      doHits: number;
      originOk: number;
      endpoints: { m3u8: number };
      sources: Array<{ requests: number; sharePct: number }>;
    };
  };
  assert.equal(data.ok, true);
  assert.equal(data.telemetry.totalRequests, 3);
  assert.equal(data.telemetry.edgeHits, 1);
  assert.equal(data.telemetry.doHits, 1);
  assert.equal(data.telemetry.originOk, 1);
  assert.equal(data.telemetry.endpoints.m3u8, 3);
  assert.equal(data.telemetry.sources[0]?.sharePct, 100);
});

test("policy fails fast on prefetch key URI paired with a non-zero adamId", () => {
  const validPrefetch = parseWrapperRoute(
    new URL("https://x/key?adamId=0&uri=skd%3A%2F%2Fitunes.apple.com%2FP000000000%2Fs1%2Fe1"),
  );
  assert.equal(validPrefetch.ok, true);
  if (validPrefetch.ok) {
    assert.equal(validPrefetch.kind, "prefetch-key");
    assert.equal(validPrefetch.quotaExempt, true);
  }

  const invalidPrefetch = parseWrapperRoute(
    new URL("https://x/key?adamId=1490256995&uri=skd%3A%2F%2Fitunes.apple.com%2FP000000000%2Fs1%2Fe1"),
  );
  assert.equal(invalidPrefetch.ok, false);
  if (!invalidPrefetch.ok) {
    assert.equal(invalidPrefetch.status, 400);
    assert.match(invalidPrefetch.msg, /Invalid key uri for adamId/);
  }

  const otherUriZero = parseWrapperRoute(new URL("https://x/key?adamId=0&uri=skd%3A%2F%2Fitunes.apple.com%2FP123%2Fs1%2Fe1"));
  assert.equal(otherUriZero.ok, true);
});

test("EAFP bounds retry attempts, enforces overall retry budget, and aborts hung native sources", async () => {
  // 1. 6 relay sources all returning 404 -> bounded to maxRetryAttempts (default 3).
  const hits: string[] = [];
  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname.endsWith(".example")) hits.push(u.hostname);
        return new Response(JSON.stringify({ code: 404, msg: "not found" }), { status: 404 });
      },
    },
  );
  for (let i = 1; i <= 6; i++) {
    coordinator.relaySources.upsert({ name: `Node ${i}`, url: `https://n${i}.example`, regions: ["us"] });
  }
  const env = makeEnv(coordinator);

  const res404 = await handleFetch(
    new Request("https://hiro.example/lyrics?adamId=40404", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(res404.status, 404);
  assert.equal(res404.headers.get("x-relay-attempts"), "3");
  assert.equal(hits.length, 3);

  // 2. Retry budget stops further attempts once wall-clock budget is exhausted.
  let fakeNow = 20_000_000;
  const budgetHits: string[] = [];
  const budgetCoordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev" },
    {
      sql: makeDoSqlAdapter(),
      now: () => fakeNow,
      maxRetryAttempts: 5,
      retryBudgetMs: 1_500,
      fetchImpl: async (input) => {
        budgetHits.push(new URL(String(input)).hostname);
        fakeNow += 1_600;
        return new Response(JSON.stringify({ code: 502, msg: "slow fail" }), { status: 502 });
      },
    },
  );
  for (let i = 1; i <= 4; i++) {
    budgetCoordinator.relaySources.upsert({ name: `Slow ${i}`, url: `https://s${i}.example`, regions: ["us"] });
  }
  const budgetRes = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=5555", { headers: PUBLIC_HEADERS }),
    makeEnv(budgetCoordinator),
    null,
    { cache: null },
  );
  assert.equal(budgetRes.status, 502);
  assert.equal(budgetHits.length, 1);

  // 3. Hung native source receives AbortSignal timeout and fails over to healthy relay.
  let nativeAborted = false;
  const hungNativeCoordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev" },
    {
      sql: makeDoSqlAdapter(),
      playbackTimeoutMs: 40,
      retryBudgetMs: 1_500,
      abandonedHoldMs: 10,
      nativeEngine: {
        async listAccounts() {
          return [
            {
              id: "nat-hung",
              username: "hung@example.com",
              region: "us",
              dsid: "99",
              storefront: "143441-1,29",
              isDefault: true,
              hasAmpToken: true,
              guid: "GUID",
              subscription: null,
            },
          ];
        },
        async loginAccount() { return { ok: false, status: 400 }; },
        async importAccount() { return { ok: false, status: 400 }; },
        async exportAccount() { return { device: {} as never, session: {} as never }; },
        async setDefaultAccount() { return []; },
        async removeAccount() { return []; },
        async checkAccount() { return { valid: true, subscription: null }; },
        async listDeviceSlots() { return { slots: [] } as never; },
        async removeDeviceSlot() { return { slots: [] } as never; },
        async executeWrapperRequest(_routeKind, _upstreamPath, _selector, signal) {
          return await new Promise((_resolve, reject) => {
            signal?.addEventListener("abort", () => {
              nativeAborted = true;
              const err = new Error("aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
        },
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId: "777", m3u8: "https://backup/777.m3u8" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    },
  );
  hungNativeCoordinator.relaySources.upsert({ name: "Backup", url: "https://backup.example", regions: ["us"] });
  hungNativeCoordinator.configStore.save({ defaultSourceId: "nat-hung", routingStrategy: "failover" });
  const rescueRes = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=777", { headers: PUBLIC_HEADERS }),
    makeEnv(hungNativeCoordinator),
    null,
    { cache: null },
  );
  assert.equal(rescueRes.status, 200);
  assert.equal(nativeAborted, true);
  assert.equal(rescueRes.headers.get("x-relay-failover"), "1");
});

test("positive adamId affinity routes follow-up /key requests straight to the winning source without hurting failover", async () => {
  const hits: string[] = [];
  const compactKey = {
    code: 0,
    msg: "SUCCESS",
    data: {
      arch: "aes128cbc",
      key: Buffer.from(new Uint8Array(16).fill(0x11)).toString("base64"),
      iv: Buffer.from(new Uint8Array(16).fill(0x22)).toString("base64"),
    },
  };

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        hits.push(`${u.hostname}:${u.pathname}`);
        if (u.hostname === "us.example") {
          return new Response(JSON.stringify({ code: 404, msg: "not in us" }), { status: 404 });
        }
        if (u.pathname === "/m3u8") {
          return new Response(
            JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId: "88801", m3u8: "https://jp/88801.m3u8" } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.pathname === "/key") {
          return new Response(JSON.stringify(compactKey), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ code: 404, msg: "no lyrics" }), { status: 404 });
      },
    },
  );
  const us = coordinator.relaySources.upsert({ name: "US", url: "https://us.example", regions: ["us"] });
  coordinator.relaySources.upsert({ name: "JP", url: "https://jp.example", regions: ["jp"] });
  coordinator.configStore.save({ defaultSourceId: us.id, routingStrategy: "round-robin" });
  const env = makeEnv(coordinator);

  // 1. /m3u8 misses on US -> fails over to JP -> learns positive affinity 88801 -> JP.
  const m3u8 = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=88801", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(m3u8.status, 200);
  assert.deepEqual(hits, ["us.example:/m3u8", "music.apple.com:/", "jp.example:/m3u8"]);

  // 2. Follow-up multi-URI /key calls for the same adamId go straight to JP on attempt #1 (0 wasted US 404s!).
  hits.length = 0;
  const k1 = await handleFetch(
    new Request("https://hiro.example/key?adamId=88801&uri=skd://itunes.apple.com/P1/s1/e1", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  const k2 = await handleFetch(
    new Request("https://hiro.example/key?adamId=88801&uri=skd://itunes.apple.com/P2/s1/e2", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(k1.status, 200);
  assert.equal(k2.status, 200);
  assert.equal(k1.headers.get("x-relay-failover"), null);
  assert.equal(k2.headers.get("x-relay-failover"), null);
  assert.deepEqual(hits, ["jp.example:/key", "jp.example:/key"]);

  // 3. A /lyrics 404 on JP uses its own lyrics affinity key and does NOT wipe /m3u8 + /key affinity!
  hits.length = 0;
  const lyr = await handleFetch(
    new Request("https://hiro.example/lyrics?adamId=88801&language=ja", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(lyr.status, 404);
  hits.length = 0;
  const k3 = await handleFetch(
    new Request("https://hiro.example/key?adamId=88801&uri=skd://itunes.apple.com/P3/s1/e3", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(k3.status, 200);
  assert.deepEqual(hits, ["jp.example:/key"]);
});

test("probe-on-miss Apple Catalog lookup narrows multi-region /m3u8 retries, short-circuits lyric-less songs, and falls back to music-videos", async () => {
  const upstreamHits: string[] = [];
  const catalogHits: string[] = [];
  const fakeJwt = "eyJhbGciOiJFUzI1NiJ9.eyJleHAiOjQ3OTAwMDAwMDB9.sig";

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "music.apple.com") {
          if (u.pathname === "/") {
            return new Response('<script src="/assets/index~abc123.js"></script>', { status: 200 });
          }
          return new Response(`const token="${fakeJwt}";`, { status: 200 });
        }
        if (u.hostname === "amp-api.music.apple.com") {
          catalogHits.push(u.pathname);
          // Song 99901: JP exclusive, hasLyrics: false.
          if (u.pathname === "/v1/catalog/jp/songs/99901") {
            return new Response(JSON.stringify({ data: [{ id: "99901", attributes: { hasLyrics: false } }] }), { status: 200 });
          }
          // MV 99902: not in songs, available in jp/music-videos.
          if (u.pathname === "/v1/catalog/jp/music-videos/99902") {
            return new Response(JSON.stringify({ data: [{ id: "99902", attributes: {} }] }), { status: 200 });
          }
          return new Response(JSON.stringify({ errors: [{ status: "404", code: "40400" }] }), { status: 404 });
        }

        upstreamHits.push(`${u.hostname}:${u.pathname}`);
        const adamId = u.searchParams.get("adamId") || "";
        if (u.hostname === "jp.example" && u.pathname === "/m3u8" && (adamId === "99901" || adamId === "99902")) {
          return new Response(
            JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://jp/${adamId}.m3u8` } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ code: 404, msg: "not found" }), { status: 404 });
      },
    },
  );
  const us = coordinator.relaySources.upsert({ name: "US", url: "https://us.example", regions: ["us"] });
  coordinator.relaySources.upsert({ name: "GB", url: "https://gb.example", regions: ["gb"] });
  coordinator.relaySources.upsert({ name: "CN", url: "https://cn.example", regions: ["cn"] });
  coordinator.relaySources.upsert({ name: "JP", url: "https://jp.example", regions: ["jp"] });
  coordinator.configStore.save({ defaultSourceId: us.id, routingStrategy: "failover" });
  const env = makeEnv(coordinator);

  // 1. /m3u8 for JP-exclusive song 99901: tries US (404) -> probes catalog -> jumps straight to JP (skipping GB & CN!).
  const m1 = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=99901", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(m1.status, 200);
  assert.deepEqual(upstreamHits, ["us.example:/m3u8", "jp.example:/m3u8"]);
  assert.equal(catalogHits.length, 3); // gb, cn, jp (skipped already-exhausted us)

  // 2. /lyrics for the same lyric-less JP-exclusive song 99901: cross-endpoint adamId affinity skips US and
  //    goes straight to JP (404) -> reuses cached catalog (0 new catalog calls!) -> short-circuits immediately with 0 retries!
  upstreamHits.length = 0;
  catalogHits.length = 0;
  const lyr1 = await handleFetch(
    new Request("https://hiro.example/lyrics?adamId=99901", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(lyr1.status, 404);
  assert.deepEqual(upstreamHits, ["jp.example:/lyrics"]);
  assert.deepEqual(catalogHits, ["/v1/catalog/us/songs/99901"]);

  // 3. /m3u8 for JP music-video 99902: songs return 404 -> falls back to music-videos probe -> jumps straight to JP!
  upstreamHits.length = 0;
  const mv1 = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=99902", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(mv1.status, 200);
  assert.deepEqual(upstreamHits, ["us.example:/m3u8", "jp.example:/m3u8"]);
});

test("relay playback concurrency isolates /key and /m3u8 from /lyrics, spills over via EAFP, and waits briefly on single-relay contention", async () => {
  const hits: string[] = [];
  let releaseSlowKey!: () => void;
  const slowKeyGate = new Promise<void>((r) => {
    releaseSlowKey = r;
  });
  const compactKey = {
    code: 0,
    msg: "SUCCESS",
    data: {
      arch: "aes128cbc",
      key: Buffer.from(new Uint8Array(16).fill(0x55)).toString("base64"),
      iv: Buffer.from(new Uint8Array(16).fill(0x66)).toString("base64"),
    },
  };

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      playbackSlotWaitMs: 60,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        hits.push(`${u.hostname}:${u.pathname}:${u.searchParams.get("adamId")}`);
        if (u.hostname === "relay-a.example" && u.pathname === "/key") {
          await slowKeyGate;
        }
        if (u.pathname === "/key") {
          return new Response(JSON.stringify(compactKey), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { lyrics: "<tt>hi</tt>" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  const a = coordinator.relaySources.upsert({ name: "Relay A", url: "https://relay-a.example", regions: ["us"] });
  coordinator.relaySources.upsert({ name: "Relay B", url: "https://relay-b.example", regions: ["us"] });
  coordinator.configStore.save({ defaultSourceId: a.id, routingStrategy: "failover" });
  const env = makeEnv(coordinator);

  // 1. Start slow /key on primary Relay A (occupies its default single playback slot).
  const pKey1 = handleFetch(
    new Request("https://hiro.example/key?adamId=6001&uri=skd://itunes.apple.com/P1/s1/e1", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  await new Promise((r) => setTimeout(r, 15));

  // 2. Concurrent /key spills over immediately to Relay B without waiting on Relay A's playback mutex!
  const rKey2 = await handleFetch(
    new Request("https://hiro.example/key?adamId=6002&uri=skd://itunes.apple.com/P2/s1/e2", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rKey2.status, 200);
  assert.equal(rKey2.headers.get("x-relay-source")?.startsWith("relay:"), true);
  assert.ok(hits.includes("relay-b.example:/key:6002"));

  // 3. Concurrent /lyrics against pinned Relay A is NOT blocked by Relay A's active /key playback slot!
  const rLyrics = await handleFetch(
    new Request(`https://hiro.example/lyrics?adamId=6001&instance=${a.id}`, { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rLyrics.status, 200);
  assert.ok(hits.includes("relay-a.example:/lyrics:6001"));

  // 4. Concurrent /key pinned to Relay A waits briefly; if Relay A stays busy past playbackSlotWaitMs, returns 429!
  const rPinnedBusy = await handleFetch(
    new Request(`https://hiro.example/key?adamId=6003&uri=skd://itunes.apple.com/P3/s1/e3&instance=${a.id}`, {
      headers: PUBLIC_HEADERS,
    }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rPinnedBusy.status, 429);
  assert.equal(rPinnedBusy.headers.get("retry-after"), "2");

  // 5. If Relay A finishes within playbackSlotWaitMs, a waiting pinned /key wakes immediately and succeeds!
  const pWaiting = handleFetch(
    new Request(`https://hiro.example/key?adamId=6004&uri=skd://itunes.apple.com/P4/s1/e4&instance=${a.id}`, {
      headers: PUBLIC_HEADERS,
    }),
    env,
    null,
    { cache: null },
  );
  setTimeout(() => releaseSlowKey(), 15);
  const [rKey1, rKey4] = await Promise.all([pKey1, pWaiting]);
  assert.equal(rKey1.status, 200);
  assert.equal(rKey4.status, 200);
});

test("per-source weights drive smooth weighted round-robin, weighted load balancing, and failover backup priority while preserving limits", async () => {
  const hits: string[] = [];
  const sql = makeDoSqlAdapter();
  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        hits.push(u.hostname);
        if (u.hostname === "a.example" && u.searchParams.get("adamId") === "9999") {
          return new Response(JSON.stringify({ code: 502, msg: "primary down" }), { status: 502 });
        }
        const adamId = u.searchParams.get("adamId") || "1";
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://${u.hostname}/${adamId}.m3u8` } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  const a = coordinator.relaySources.upsert({ name: "Node A", url: "https://a.example", regions: ["us"] });
  const b = coordinator.relaySources.upsert({ name: "Node B", url: "https://b.example", regions: ["us"] });
  const c = coordinator.relaySources.upsert({ name: "Node C", url: "https://c.example", regions: ["us"] });
  coordinator.configStore.save({ defaultSourceId: a.id, routingStrategy: "round-robin" });
  const env = makeEnv(coordinator);

  // Set maxPlaybackConcurrency first, then update weight via /_admin/sources/limits without touching playback cap.
  await handleFetch(
    new Request("https://hiro.example/_admin/sources/limits", {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ id: a.id, maxPlaybackConcurrency: 12 }),
    }),
    env,
  );
  const wA = await handleFetch(
    new Request("https://hiro.example/_admin/sources/limits", {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ id: a.id, weight: 3, maxPerMinute: null, maxConcurrency: null }),
    }),
    env,
  );
  assert.equal(wA.status, 200);
  const wAJson = (await wA.json()) as { ok: boolean; weight: number; limits: { maxPlaybackConcurrency: number | null } };
  assert.equal(wAJson.weight, 3);
  assert.equal(wAJson.limits.maxPlaybackConcurrency, 12);

  // Use /_admin/sources/weight alias to set Node C weight=2 (Node B stays default 1).
  const wC = await handleFetch(
    new Request("https://hiro.example/_admin/sources/weight", {
      method: "POST",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ id: c.id, weight: 2 }),
    }),
    env,
  );
  assert.equal(wC.status, 200);
  const wCJson = (await wC.json()) as { ok: boolean; weight: number };
  assert.equal(wCJson.weight, 2);

  // 1. Over 12 distinct tracks, 3:1:2 weights produce exact 6:2:4 smooth distribution (never 6 in a row!).
  hits.length = 0;
  for (let i = 1; i <= 12; i++) {
    const r = await handleFetch(
      new Request(`https://hiro.example/m3u8?adamId=${8100 + i}`, { headers: PUBLIC_HEADERS }),
      env,
      null,
      { cache: null },
    );
    assert.equal(r.status, 200);
  }
  assert.equal(hits.filter((h) => h === "a.example").length, 6);
  assert.equal(hits.filter((h) => h === "b.example").length, 2);
  assert.equal(hits.filter((h) => h === "c.example").length, 4);
  // Smoothness check: A should never run 3 consecutive times in a 3:1:2 pool.
  for (let i = 0; i <= hits.length - 3; i++) {
    assert.notDeepEqual(hits.slice(i, i + 3), ["a.example", "a.example", "a.example"]);
  }

  // 2. Failover mode: default Node A stays #1; when A fails, higher-weight Node C (w=2) wins over Node B (w=1)!
  await handleFetch(
    new Request("https://hiro.example/_admin/config", {
      method: "PUT",
      headers: ADMIN_HEADERS,
      body: JSON.stringify({ routingStrategy: "failover" }),
    }),
    env,
  );
  hits.length = 0;
  const rFailover = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=9999", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rFailover.status, 200);
  assert.deepEqual(hits, ["a.example", "c.example"]);

  // 3. Reloading a fresh coordinator over the same SQLite database preserves weights cleanly.
  const reloaded = new HiroManagerCoordinator({ ALLOWED_ORIGINS: "https://demo.amdl.dev" }, { sql });
  const reloadedSources = await reloaded.listUnifiedSources();
  assert.equal(reloadedSources.find((s) => s.id === a.id)?.weight, 3);
  assert.equal(reloadedSources.find((s) => s.id === b.id)?.weight, 1);
  assert.equal(reloadedSources.find((s) => s.id === c.id)?.weight, 2);
});

test("hybrid pool balances evenly across native accounts via EAFP and uses remote relay bridges strictly as fallback", async () => {
  let now = 30_000_000;
  const nativeHits: string[] = [];
  const relayHits: string[] = [];
  let failAllNativeMode: "none" | "404" | "502" = "none";

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100" },
    {
      sql: makeDoSqlAdapter(),
      now: () => now,
      nativeEngine: {
        async listAccounts() {
          return [
            { id: "nat-1", username: "a1@example.com", region: "us", dsid: "1", storefront: "143441-1,29", isDefault: true, hasAmpToken: true, guid: "G1", subscription: null },
            { id: "nat-2", username: "a2@example.com", region: "us", dsid: "2", storefront: "143441-1,29", isDefault: false, hasAmpToken: true, guid: "G2", subscription: null },
            { id: "nat-3", username: "a3@example.com", region: "jp", dsid: "3", storefront: "143462-9,29", isDefault: false, hasAmpToken: true, guid: "G3", subscription: null },
          ];
        },
        async loginAccount() { return { ok: false, status: 400 }; },
        async importAccount() { return { ok: false, status: 400 }; },
        async exportAccount() { return { device: {} as never, session: {} as never }; },
        async setDefaultAccount() { return []; },
        async removeAccount() { return []; },
        async checkAccount() { return { valid: true, subscription: null }; },
        async listDeviceSlots() { return { slots: [] } as never; },
        async removeDeviceSlot() { return { slots: [] } as never; },
        async executeWrapperRequest(_routeKind, upstreamPath, selector) {
          const id = selector || "unknown";
          nativeHits.push(id);
          if (failAllNativeMode === "404") {
            return {
              status: 404,
              contentType: "application/json; charset=utf-8",
              bodyText: JSON.stringify({ code: 404, msg: "not available in native" }),
              keyFormat: "",
            };
          }
          if (failAllNativeMode === "502") {
            return {
              status: 502,
              contentType: "application/json; charset=utf-8",
              bodyText: JSON.stringify({ code: 502, msg: "native upstream error" }),
              keyFormat: "",
            };
          }
          const adamId = new URL(`https://x${upstreamPath}`).searchParams.get("adamId") || "1";
          return {
            status: 200,
            contentType: "application/json; charset=utf-8",
            bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://${id}/${adamId}.m3u8` } }),
            keyFormat: "",
          };
        },
      },
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "fallback.example") {
          relayHits.push(u.searchParams.get("adamId") || "1");
          return new Response(
            JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId: u.searchParams.get("adamId") || "1", m3u8: "https://fallback.example/ok.m3u8" } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ errors: [{ status: "404" }] }), { status: 404 });
      },
    },
  );
  const relay = coordinator.relaySources.upsert({ name: "Remote Fallback", url: "https://fallback.example", regions: ["us", "jp"] });
  coordinator.configStore.save({ defaultSourceId: "nat-1", routingStrategy: "round-robin" });
  const env = makeEnv(coordinator);

  // 1. Normal traffic: 9 distinct tracks balance evenly 3:3:3 across the 3 native accounts; remote bridge receives ZERO hits!
  for (let i = 1; i <= 9; i++) {
    const res = await handleFetch(
      new Request(`https://hiro.example/m3u8?adamId=${9100 + i}`, { headers: PUBLIC_HEADERS }),
      env,
      null,
      { cache: null },
    );
    assert.equal(res.status, 200);
  }
  assert.equal(nativeHits.filter((id) => id === "nat-1").length, 3);
  assert.equal(nativeHits.filter((id) => id === "nat-2").length, 3);
  assert.equal(nativeHits.filter((id) => id === "nat-3").length, 3);
  assert.equal(relayHits.length, 0);

  // 2. When all 3 native accounts fail with 502, EAFP grants the 4th fallback attempt to the remote bridge!
  nativeHits.length = 0;
  relayHits.length = 0;
  failAllNativeMode = "502";
  const rescued = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=9201", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rescued.status, 200);
  assert.equal(rescued.headers.get("x-relay-failover"), "1");
  assert.equal(rescued.headers.get("x-relay-attempts"), "4");
  assert.equal(nativeHits.length, 3);
  assert.deepEqual(relayHits, ["9201"]);

  // 3. While all 3 native accounts are cooling down, follow-up requests go directly to the healthy remote fallback without wasting retries on cooling natives.
  nativeHits.length = 0;
  relayHits.length = 0;
  const duringCooldown = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=9202", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(duringCooldown.status, 200);
  assert.equal(nativeHits.length, 0);
  assert.deepEqual(relayHits, ["9202"]);

  // 4. Once native cooldown expires and native accounts recover, traffic immediately returns to even native EAFP distribution (0 relay hits)!
  now += 20_000;
  failAllNativeMode = "none";
  nativeHits.length = 0;
  relayHits.length = 0;
  for (let i = 1; i <= 3; i++) {
    const res = await handleFetch(
      new Request(`https://hiro.example/m3u8?adamId=${9300 + i}`, { headers: PUBLIC_HEADERS }),
      env,
      null,
      { cache: null },
    );
    assert.equal(res.status, 200);
  }
  assert.equal(nativeHits.length, 3);
  assert.equal(relayHits.length, 0);

  // 5. Explicit ?instance=<relayId> still allows pinning directly to the remote bridge (e.g. Inspector diagnostics).
  relayHits.length = 0;
  const pinned = await handleFetch(
    new Request(`https://hiro.example/m3u8?adamId=9401&instance=${relay.id}`, { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(pinned.status, 200);
  assert.deepEqual(relayHits, ["9401"]);
});

test("cross-region /key catalog probe, cached probe pre-narrowing, /lyrics->/key affinity seeding, and 4-native-region retry coverage", async () => {
  const nativeHits: string[] = [];
  const relayHits: string[] = [];
  const catalogHits: string[] = [];
  const fakeJwt = "eyJhbGciOiJFUzI1NiJ9.eyJleHAiOjQ3OTAwMDAwMDB9.sig";
  let allowCatalogProbe = true;

  const accounts: NativeAccountView[] = [
    { id: "nat-us", username: "us@example.com", region: "us", dsid: "1", storefront: "143441-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: true },
    { id: "nat-jp", username: "jp@example.com", region: "jp", dsid: "2", storefront: "143462-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
    { id: "nat-id", username: "id@example.com", region: "id", dsid: "3", storefront: "143476-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
    { id: "nat-cn", username: "cn@example.com", region: "cn", dsid: "4", storefront: "143465-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
  ];
  const compactKey = {
    code: 0,
    msg: "SUCCESS",
    data: { arch: "aes128cbc", key: "AAAAAAAAAAAAAAAAAAAAAA", iv: "AAAAAAAAAAAAAAAAAAAAAA" },
  };
  const ownerByTrack: Record<string, string> = {
    "6835775127": "nat-cn", // CN-only
    "777001": "nat-id",     // ID-only (SWRR picks nat-jp first after nat-us, forcing a probe)
    "888001": "relay-in",   // Relay-only (IN)
    "999001": "nat-cn",     // CN-only with probe disabled
  };

  const nativeEngine: NativeEngineLike = {
    async listAccounts() { return accounts; },
    async loginAccount() { throw new Error("unused"); },
    async importAccount() { throw new Error("unused"); },
    async exportAccount() { throw new Error("unused"); },
    async setDefaultAccount() { return accounts; },
    async removeAccount() { return accounts; },
    async checkAccount() { return { valid: true, subscription: { active: true, state: "active" } }; },
    async listDeviceSlots() { return { slots: [] } as never; },
    async removeDeviceSlot() { return { slots: [] } as never; },
    async executeWrapperRequest(routeKind, upstreamPath, selector) {
      const u = new URL(`https://native.internal${upstreamPath}`);
      const adamId = u.searchParams.get("adamId") || "";
      nativeHits.push(`${selector}:${routeKind}:${adamId}`);
      if (ownerByTrack[adamId] !== selector) {
        return {
          status: 404,
          contentType: "application/json",
          bodyText: JSON.stringify({ code: 404, msg: "not in region" }),
          keyFormat: "",
        };
      }
      if (routeKind === "lyrics") {
        return {
          status: 200,
          contentType: "application/json",
          bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: { lyrics: "<tt>ok</tt>" } }),
          keyFormat: "",
        };
      }
      return {
        status: 200,
        contentType: "application/json",
        bodyText: JSON.stringify(compactKey),
        keyFormat: "aes128cbc",
      };
    },
  };

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100", IP_PER_MINUTE: "200" },
    {
      sql: makeDoSqlAdapter(),
      nativeEngine,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "music.apple.com") {
          if (!allowCatalogProbe) return new Response("fail", { status: 503 });
          if (u.pathname === "/") {
            return new Response('<script src="/assets/index~abc123.js"></script>', { status: 200 });
          }
          return new Response(`const token="${fakeJwt}";`, { status: 200 });
        }
        if (u.hostname === "amp-api.music.apple.com") {
          if (!allowCatalogProbe) return new Response("fail", { status: 503 });
          catalogHits.push(u.pathname);
          const m = /^\/v1\/catalog\/([^/]+)\/songs\/([^/]+)$/.exec(u.pathname);
          if (m) {
            const [, reg, id] = m;
            const owner = ownerByTrack[id!];
            const ok =
              (owner === "nat-cn" && reg === "cn") ||
              (owner === "nat-id" && reg === "id") ||
              (owner === "relay-in" && reg === "in");
            if (ok) {
              return new Response(JSON.stringify({ data: [{ id, attributes: { hasLyrics: true } }] }), { status: 200 });
            }
            return new Response(JSON.stringify({ errors: [{ status: "404", code: "40400" }] }), { status: 404 });
          }
        }
        if (u.hostname === "relay-in.example") {
          const adamId = u.searchParams.get("adamId") || "";
          relayHits.push(`${u.pathname}:${adamId}`);
          return new Response(JSON.stringify(compactKey), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    },
  );
  coordinator.relaySources.upsert({ name: "Relay IN+CN", url: "https://relay-in.example", regions: ["in", "cn"] });
  coordinator.configStore.save({ defaultSourceId: "nat-us", routingStrategy: "round-robin" });
  const env = makeEnv(coordinator);

  // 1. /key arrives FIRST on CN-only track 6835775127 -> misses once on nat-us -> Catalog Probe narrows to CN -> attempt #2 hits nat-cn directly (0 relay hits!).
  const kCn = await handleFetch(
    new Request("https://hiro.example/key?adamId=6835775127&format=aes128cbc&uri=skd://itunes.apple.com/P1/s1/e1", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(kCn.status, 200);
  assert.equal(kCn.headers.get("x-relay-attempts"), "2");
  assert.deepEqual(nativeHits, ["nat-us:key:6835775127", "nat-cn:key:6835775127"]);
  assert.equal(relayHits.length, 0);

  // 2. Follow-up /lyrics for 6835775127 hits nat-cn on attempt #1 (0ms cached probe + affinity, 0 new catalog calls!).
  nativeHits.length = 0;
  catalogHits.length = 0;
  const lCn = await handleFetch(
    new Request("https://hiro.example/lyrics?adamId=6835775127&language=zh-Hans-CN", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(lCn.status, 200);
  assert.equal(lCn.headers.get("x-relay-attempts"), "1");
  assert.deepEqual(nativeHits, ["nat-cn:lyrics:6835775127"]);
  assert.equal(catalogHits.length, 0);

  // 3. /lyrics arrives FIRST on ID-only track 777001 -> misses on nat-jp -> probes to nat-id (2 attempts), and follow-up /key hits nat-id on attempt #1!
  nativeHits.length = 0;
  const lId = await handleFetch(
    new Request("https://hiro.example/lyrics?adamId=777001&language=id-ID", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(lId.status, 200);
  assert.equal(lId.headers.get("x-relay-attempts"), "2");
  nativeHits.length = 0;
  catalogHits.length = 0;
  const kId = await handleFetch(
    new Request("https://hiro.example/key?adamId=777001&format=aes128cbc&uri=skd://itunes.apple.com/P2/s1/e2", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(kId.status, 200);
  assert.equal(kId.headers.get("x-relay-attempts"), "1");
  assert.deepEqual(nativeHits, ["nat-id:key:777001"]);
  assert.equal(catalogHits.length, 0);

  // 4. Relay-only IN track 888001 on /key: 1 native 404 -> Catalog Probe narrows to {"in"} -> jumps STRAIGHT to relay on attempt #2 (skips remaining 3 natives!).
  nativeHits.length = 0;
  relayHits.length = 0;
  const kIn = await handleFetch(
    new Request("https://hiro.example/key?adamId=888001&format=aes128cbc&uri=skd://itunes.apple.com/P3/s1/e3", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(kIn.status, 200);
  assert.equal(kIn.headers.get("x-relay-attempts"), "2");
  assert.equal(nativeHits.length, 1);
  assert.deepEqual(relayHits, ["/key:888001"]);

  // 5. Even when Catalog Probe is unavailable, 4 distinct native regions scale effectiveMaxAttempts to 4 so nat-cn still succeeds without spilling to relay!
  allowCatalogProbe = false;
  coordinator.catalogProbe.clear();
  nativeHits.length = 0;
  relayHits.length = 0;
  const kNoProbe = await handleFetch(
    new Request("https://hiro.example/key?adamId=999001&format=aes128cbc&uri=skd://itunes.apple.com/P4/s1/e4", { headers: PUBLIC_HEADERS }),
    env,
    null,
    { cache: null },
  );
  assert.equal(kNoProbe.status, 200);
  assert.equal(relayHits.length, 0);
  assert.ok(nativeHits.includes("nat-cn:key:999001"));
});

test("per-subject dynamic region preference binds Demo by IP and TG users by API key, avoids single-region gaps without collapsing peer SWRR, and never promotes relays", async () => {
  let now = 3_000_000;
  const nativeHits: string[] = [];
  const relayHits: string[] = [];
  const fakeJwt = `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: Math.floor((now + 86_400_000) / 1000) })).toString("base64url")}.sig`;

  const nativeAccounts: NativeAccountView[] = [
    { id: "nat-us", username: "us@example.com", region: "us", dsid: "1", storefront: "143441-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: true },
    { id: "nat-cn", username: "cn@example.com", region: "cn", dsid: "2", storefront: "143465-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
    { id: "nat-au", username: "au@example.com", region: "au", dsid: "3", storefront: "143460-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
    { id: "nat-jp", username: "jp@example.com", region: "jp", dsid: "4", storefront: "143462-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
  ];

  // Track availability catalog:
  // 1001..1002 = CN-only; 2001..2004 & 5002 = global (all 4 natives);
  // 3001..3007 = global-minus-CN (us/au/jp); 4001..4002 = JP-only; 5001 = IN relay-only.
  const allowedByTrack = (adamId: string): string[] => {
    if (adamId.startsWith("100")) return ["cn"];
    if (adamId.startsWith("300")) return ["us", "au", "jp"];
    if (adamId.startsWith("400")) return ["jp"];
    if (adamId === "5001") return ["in"];
    return ["us", "cn", "au", "jp"];
  };

  const nativeEngine: NativeEngineLike = {
    async listAccounts() { return nativeAccounts; },
    async loginAccount() { throw new Error("unused"); },
    async importAccount() { throw new Error("unused"); },
    async exportAccount() { throw new Error("unused"); },
    async setDefaultAccount() { return nativeAccounts; },
    async removeAccount() { return nativeAccounts; },
    async checkAccount() { return { valid: true, subscription: { active: true, state: "active" } }; },
    async listDeviceSlots() { return { slots: [] } as never; },
    async removeDeviceSlot() { return { slots: [] } as never; },
    async executeWrapperRequest(_routeKind, upstreamPath, selector) {
      const u = new URL(`https://native.internal${upstreamPath}`);
      const adamId = u.searchParams.get("adamId") || "";
      const acc = nativeAccounts.find((a) => a.id === selector)!;
      nativeHits.push(`${selector}:${adamId}`);
      if (allowedByTrack(adamId).includes(acc.region)) {
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://cdn/${acc.region}/${adamId}.m3u8` } }),
          keyFormat: "",
        };
      }
      return {
        status: 404,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({ code: 404, msg: "not available in region" }),
        keyFormat: "",
      };
    },
  };

  const coordinator = new HiroManagerCoordinator(
    {
      ALLOWED_ORIGINS: "https://demo.amdl.dev",
      PUBLIC_API_HOSTS: "hm.amdl.dev",
      IP_EDGE_QPS: "100",
      IP_ORIGIN_QPS: "100",
      IP_PER_MINUTE: "1000",
      PUBLIC_USER_EDGE_QPS: "100",
      PUBLIC_USER_ORIGIN_QPS: "100",
      PUBLIC_USER_PER_MINUTE: "1000",
    },
    {
      sql: makeDoSqlAdapter(),
      now: () => now,
      nativeEngine,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "music.apple.com") {
          if (u.pathname === "/") return new Response('<script src="/assets/index~abc.js"></script>', { status: 200 });
          return new Response(`const token="${fakeJwt}";`, { status: 200 });
        }
        if (u.hostname === "amp-api.music.apple.com") {
          const m = /^\/v1\/catalog\/([^/]+)\/songs\/([^/]+)$/.exec(u.pathname);
          if (m) {
            const [, reg, id] = m;
            if (allowedByTrack(id!).includes(reg!)) {
              return new Response(JSON.stringify({ data: [{ id, attributes: { hasLyrics: true } }] }), { status: 200 });
            }
            return new Response(JSON.stringify({ errors: [{ status: "404", code: "40400" }] }), { status: 404 });
          }
        }
        if (u.hostname === "relay-in.example") {
          const adamId = u.searchParams.get("adamId") || "";
          relayHits.push(adamId);
          return new Response(
            JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://cdn/in/${adamId}.m3u8` } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      },
    },
  );
  coordinator.relaySources.upsert({ name: "Relay IN", url: "https://relay-in.example", regions: ["in"] });
  coordinator.configStore.save({ defaultSourceId: "nat-us", routingStrategy: "round-robin" });
  const env = makeEnv(coordinator, { PUBLIC_API_HOSTS: "hm.amdl.dev" });

  // A. Demo IP A learns CN-exclusive preference after 1 failover; next CN-only track hits nat-cn on attempt #1.
  const demoIpA = { ...PUBLIC_HEADERS, "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.10" };
  const rA1 = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=1001", { headers: demoIpA }), env, null, { cache: null });
  assert.equal(rA1.status, 200);
  assert.equal(rA1.headers.get("x-relay-attempts"), "2");
  assert.equal(coordinator.eafp.getSubjectPreferenceSnapshot("ip:198.51.100.10", now).cn, 2);

  nativeHits.length = 0;
  const rA2 = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=1002", { headers: demoIpA }), env, null, { cache: null });
  assert.equal(rA2.status, 200);
  assert.equal(rA2.headers.get("x-relay-attempts"), "1");
  assert.deepEqual(nativeHits, ["nat-cn:1002"]);

  // B. Demo IP B plays 4 global songs -> zero 404s, stays unaffected by IP A, evenly balances 4 native regions (anti-Matthew-effect).
  const demoIpB = { ...PUBLIC_HEADERS, "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.20" };
  nativeHits.length = 0;
  for (const id of ["2001", "2002", "2003", "2004"]) {
    const r = await handleFetch(new Request(`https://demo.amdl.dev/m3u8?adamId=${id}`, { headers: demoIpB }), env, null, { cache: null });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-relay-attempts"), "1");
  }
  const bAccounts = new Set(nativeHits.map((h) => h.split(":")[0]));
  assert.equal(bAccounts.size, 4);
  assert.deepEqual(coordinator.eafp.getSubjectPreferenceSnapshot("ip:198.51.100.20", now), {});

  // C. Demo IP C hits CN catalog gap on Western track 3001 -> deprioritizes CN (-2) while keeping us/au/jp tied in SWRR!
  const demoIpC = { ...PUBLIC_HEADERS, "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.30" };
  // Ensure attempt #1 lands on nat-cn by advancing SWRR until cn is next, or simply trigger until cn 404s once.
  for (let i = 0; i < 4; i++) {
    const r = await handleFetch(new Request(`https://demo.amdl.dev/m3u8?adamId=300${i}`, { headers: demoIpC }), env, null, { cache: null });
    assert.equal(r.status, 200);
    if (coordinator.eafp.getSubjectPreferenceSnapshot("ip:198.51.100.30", now).cn !== undefined) break;
  }
  const snapC = coordinator.eafp.getSubjectPreferenceSnapshot("ip:198.51.100.30", now);
  assert.equal(snapC.cn, -2);
  assert.equal(snapC.us, undefined);
  assert.equal(snapC.au, undefined);
  assert.equal(snapC.jp, undefined);

  // Subsequent 6 Western tracks for IP C skip nat-cn completely (0 failovers) and balance across all 3 peers (us/au/jp)!
  nativeHits.length = 0;
  for (const id of ["3004", "3005", "3006", "3007", "3008", "3009"]) {
    const r = await handleFetch(new Request(`https://demo.amdl.dev/m3u8?adamId=${id}`, { headers: demoIpC }), env, null, { cache: null });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-relay-attempts"), "1");
  }
  const cCounts: Record<string, number> = {};
  for (const h of nativeHits) {
    const acc = h.split(":")[0]!;
    cCounts[acc] = (cCounts[acc] || 0) + 1;
  }
  assert.equal(cCounts["nat-cn"] ?? 0, 0);
  assert.equal(nativeHits.length, 6);
  assert.ok((cCounts["nat-us"] ?? 0) >= 1 && (cCounts["nat-au"] ?? 0) >= 1 && (cCounts["nat-jp"] ?? 0) >= 1);

  // In steady state, the next 3 Western tracks hit each of us/au/jp exactly once (strict 3-way SWRR).
  nativeHits.length = 0;
  for (const id of ["3010", "3011", "3012"]) {
    const r = await handleFetch(new Request(`https://demo.amdl.dev/m3u8?adamId=${id}`, { headers: demoIpC }), env, null, { cache: null });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-relay-attempts"), "1");
  }
  assert.deepEqual(new Set(nativeHits.map((h) => h.split(":")[0])), new Set(["nat-us", "nat-au", "nat-jp"]));

  // D. TG Public user binds preference to API key / tgUserId (follows user across IP changes!).
  const issued = await coordinator.tgStore.getOrCreateUser(
    { tgUserId: "424242", tgUsername: "jpopfan", tgDisplayName: "JPop Fan" },
    "admin-secret-password",
    now,
  );
  assert.ok(issued.apiKey);
  const rTg1 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=4001", {
      headers: {
        authorization: `Bearer ${issued.apiKey}`,
        "cf-connecting-ip": "203.0.113.1",
      },
    }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rTg1.status, 200);
  assert.equal(coordinator.eafp.getSubjectPreferenceSnapshot("tg:424242", now).jp, 2);

  // Same TG user switches IP (e.g. mobile -> WiFi) -> next JP-only track hits nat-jp on attempt #1!
  nativeHits.length = 0;
  const rTg2 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=4002", {
      headers: {
        authorization: `Bearer ${issued.apiKey}`,
        "cf-connecting-ip": "203.0.113.99",
      },
    }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rTg2.status, 200);
  assert.equal(rTg2.headers.get("x-relay-attempts"), "1");
  assert.deepEqual(nativeHits, ["nat-jp:4002"]);

  // E. Relay rescue for IN-only track 5001 NEVER promotes relay ahead of healthy native accounts for next song.
  const demoIpD = { ...PUBLIC_HEADERS, "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.40" };
  relayHits.length = 0;
  const rRelay = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=5001", { headers: demoIpD }), env, null, { cache: null });
  assert.equal(rRelay.status, 200);
  assert.deepEqual(relayHits, ["5001"]);
  assert.deepEqual(coordinator.eafp.getSubjectPreferenceSnapshot("ip:198.51.100.40", now), {});

  relayHits.length = 0;
  nativeHits.length = 0;
  const rAfterRelay = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=5002", { headers: demoIpD }), env, null, { cache: null });
  assert.equal(rAfterRelay.status, 200);
  assert.equal(relayHits.length, 0);
  assert.equal(nativeHits.length, 1);
});

test("per-subject preference unwinds on album switch, expires on TTL, spills over on overload, and stays purely behavior-driven without cold-start GeoIP bias", async () => {
  let now = 4_000_000;
  const nativeHits: string[] = [];
  const fakeJwt = `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: Math.floor((now + 86_400_000) / 1000) })).toString("base64url")}.sig`;

  const nativeAccounts: NativeAccountView[] = [
    { id: "nat-us", username: "us@example.com", region: "us", dsid: "1", storefront: "143441-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: true },
    { id: "nat-cn", username: "cn@example.com", region: "cn", dsid: "2", storefront: "143465-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
    { id: "nat-au", username: "au@example.com", region: "au", dsid: "3", storefront: "143460-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
    { id: "nat-jp", username: "jp@example.com", region: "jp", dsid: "4", storefront: "143462-1,31", guid: "", hasAmpToken: true, subscription: null, isDefault: false },
  ];

  const allowedByTrack = (adamId: string): string[] => {
    if (adamId.startsWith("600")) return ["cn"];
    if (adamId.startsWith("700")) return ["jp"];
    return ["us", "cn", "au", "jp"];
  };

  const nativeEngine: NativeEngineLike = {
    async listAccounts() { return nativeAccounts; },
    async loginAccount() { throw new Error("unused"); },
    async importAccount() { throw new Error("unused"); },
    async exportAccount() { throw new Error("unused"); },
    async setDefaultAccount() { return nativeAccounts; },
    async removeAccount() { return nativeAccounts; },
    async checkAccount() { return { valid: true, subscription: { active: true, state: "active" } }; },
    async listDeviceSlots() { return { slots: [] } as never; },
    async removeDeviceSlot() { return { slots: [] } as never; },
    async executeWrapperRequest(_routeKind, upstreamPath, selector) {
      const u = new URL(`https://native.internal${upstreamPath}`);
      const adamId = u.searchParams.get("adamId") || "";
      const acc = nativeAccounts.find((a) => a.id === selector)!;
      nativeHits.push(`${selector}:${adamId}`);
      if (allowedByTrack(adamId).includes(acc.region)) {
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://cdn/${acc.region}/${adamId}.m3u8` } }),
          keyFormat: "",
        };
      }
      return {
        status: 404,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({ code: 404, msg: "not found" }),
        keyFormat: "",
      };
    },
  };

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_EDGE_QPS: "100", IP_ORIGIN_QPS: "100", IP_PER_MINUTE: "1000" },
    {
      sql: makeDoSqlAdapter(),
      now: () => now,
      nativeEngine,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "music.apple.com") {
          if (u.pathname === "/") return new Response('<script src="/assets/index~abc.js"></script>', { status: 200 });
          return new Response(`const token="${fakeJwt}";`, { status: 200 });
        }
        if (u.hostname === "amp-api.music.apple.com") {
          const m = /^\/v1\/catalog\/([^/]+)\/songs\/([^/]+)$/.exec(u.pathname);
          if (m) {
            const [, reg, id] = m;
            if (allowedByTrack(id!).includes(reg!)) {
              return new Response(JSON.stringify({ data: [{ id, attributes: { hasLyrics: true } }] }), { status: 200 });
            }
            return new Response(JSON.stringify({ errors: [{ status: "404", code: "40400" }] }), { status: 404 });
          }
        }
        return new Response("not found", { status: 404 });
      },
    },
  );
  coordinator.configStore.save({ defaultSourceId: "nat-us", routingStrategy: "round-robin" });
  const env = makeEnv(coordinator);

  // 1. Cold start stays purely behavior-driven: even with cf-ipcountry=CN, playing 8 global songs
  //    balances evenly (2/2/2/2) across all 4 native accounts without premature GeoIP bias toward CN.
  const cnGeoHeaders = { ...PUBLIC_HEADERS, "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.70", "cf-ipcountry": "CN" };
  nativeHits.length = 0;
  for (let i = 1; i <= 8; i++) {
    const r = await handleFetch(new Request(`https://demo.amdl.dev/m3u8?adamId=800${i}`, { headers: cnGeoHeaders }), env, null, { cache: null });
    assert.equal(r.status, 200);
  }
  const geoCounts: Record<string, number> = {};
  for (const h of nativeHits) {
    const acc = h.split(":")[0]!;
    geoCounts[acc] = (geoCounts[acc] || 0) + 1;
  }
  assert.equal(geoCounts["nat-cn"], 2);
  assert.equal(geoCounts["nat-us"], 2);
  assert.equal(geoCounts["nat-au"], 2);
  assert.equal(geoCounts["nat-jp"], 2);

  // 2. Album switch: learn CN preference (+2), then switch to JP-only track 7001 -> CN unwinds to 0 and JP jumps to +2!
  const switchHeaders = { ...PUBLIC_HEADERS, "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.80", "cf-ipcountry": "IN" };
  const rCn1 = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=6001", { headers: switchHeaders }), env, null, { cache: null });
  assert.equal(rCn1.status, 200);
  assert.equal(coordinator.eafp.getSubjectPreferenceSnapshot("ip:198.51.100.80", now).cn, 2);

  const rJp1 = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=7001", { headers: switchHeaders }), env, null, { cache: null });
  assert.equal(rJp1.status, 200);
  const snapAfterSwitch = coordinator.eafp.getSubjectPreferenceSnapshot("ip:198.51.100.80", now);
  assert.equal(snapAfterSwitch.cn, undefined);
  assert.equal(snapAfterSwitch.jp, 2);

  // Next JP-only track 7002 hits nat-jp immediately on attempt #1 (behavioral learning overrides GeoIP "IN")!
  nativeHits.length = 0;
  const rJp2 = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=7002", { headers: switchHeaders }), env, null, { cache: null });
  assert.equal(rJp2.status, 200);
  assert.equal(rJp2.headers.get("x-relay-attempts"), "1");
  assert.deepEqual(nativeHits, ["nat-jp:7002"]);

  // 3. Overload guard: when preferred nat-jp has 3 in-flight requests ahead of idle peers, spill over to an idle native peer!
  coordinator.eafp.beginAttempt("nat-jp", now, "m3u8");
  coordinator.eafp.beginAttempt("nat-jp", now, "m3u8");
  coordinator.eafp.beginAttempt("nat-jp", now, "m3u8");
  nativeHits.length = 0;
  const rSpill = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=9001", { headers: switchHeaders }), env, null, { cache: null });
  assert.equal(rSpill.status, 200);
  assert.notEqual(nativeHits[0], "nat-jp:9001");
  coordinator.eafp.endAttempt("nat-jp", "m3u8");
  coordinator.eafp.endAttempt("nat-jp", "m3u8");
  coordinator.eafp.endAttempt("nat-jp", "m3u8");

  // 4. TTL expiry: after 31 minutes idle, learned preference expires cleanly.
  now += 31 * 60_000;
  assert.deepEqual(coordinator.eafp.getSubjectPreferenceSnapshot("ip:198.51.100.80", now), {});
});
