import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";

import { renderAdminHtml } from "../src/admin-ui.ts";
import { EventLogStore, LOG_RETENTION_HOURS, LOG_RETENTION_MS } from "../src/event-log.ts";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { CacheLike, SqlStorageLike, WorkerEnv } from "../src/types.ts";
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

function makeEnv(coordinator: HiroManagerCoordinator, extra: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
    ADMIN_PASSWORD: "super-secret-admin-pass",
    HIRO_MANAGER: {
      idFromName: () => "singleton",
      get: () => ({
        fetch: (input: RequestInfo | URL, init?: RequestInit) => coordinator.handle(new Request(input, init)),
      }),
    },
    ...extra,
  };
}

test("EventLogStore enforces 144h retention, redacts secrets, and supports cursor pagination & rich filters", () => {
  const sql = makeDoSqlAdapter();
  const store = new EventLogStore(sql);
  const now = 2_000_000_000_000;

  assert.equal(LOG_RETENTION_HOURS, 144);
  assert.equal(LOG_RETENTION_MS, 144 * 3_600_000);

  // Expired (> 144h ago) vs kept (143h ago)
  store.append({
    ts: now - LOG_RETENTION_MS - 60_000,
    category: "relay",
    level: "info",
    action: "m3u8",
    status: 200,
    summary: "stale entry",
  });
  store.append({
    ts: now - 143 * 3_600_000,
    category: "relay",
    level: "warn",
    action: "key",
    path: "/key?adamId=999",
    status: 200,
    cacheState: "MISS",
    sourceId: "src-jp",
    region: "jp",
    clientIp: "203.0.113.9",
    durationMs: 215,
    summary: "failover rescued key",
    detail: {
      failover: true,
      hasToken: true,
      keyFormat: "aes128cbc",
      password: "do-not-leak-password",
      passwordToken: "do-not-leak-ptok",
      key: "deadbeef",
      iv: "cafebabe",
      nested: { authorization: "Bearer secret", cookie: "a=b" },
    },
  });
  store.append({
    ts: now - 60_000,
    category: "edge",
    level: "warn",
    action: "origin-reject",
    path: "/m3u8?adamId=1",
    status: 403,
    clientIp: "198.51.100.4",
    summary: "403 Origin not allowed",
    detail: { origin: "https://evil.example" },
  });
  store.append({
    ts: now - 10_000,
    category: "admin",
    level: "error",
    action: "admin.relay.probe",
    status: 502,
    sourceId: "src-us",
    summary: "upstream down",
  });

  store.sweep(now);

  const all = store.query({ nowMs: now, hours: 144, limit: 2 });
  assert.equal(all.stats.totalRows, 3);
  assert.equal(all.stats.windowRows, 3);
  assert.equal(all.stats.retentionHours, 144);
  assert.equal(all.items.length, 2);
  assert.equal(all.hasMore, true);
  assert.ok(all.nextBeforeId !== null);

  // Page 2 via beforeId cursor
  const page2 = store.query({ nowMs: now, hours: 144, limit: 2, beforeId: all.nextBeforeId! });
  assert.equal(page2.items.length, 1);
  assert.equal(page2.hasMore, false);
  const keyRec = page2.items[0]!;
  assert.equal(keyRec.sourceId, "src-jp");
  assert.equal(keyRec.detail.hasToken, true);
  assert.equal(keyRec.detail.keyFormat, "aes128cbc");
  assert.equal(keyRec.detail.password, "[redacted]");
  assert.equal(keyRec.detail.passwordToken, "[redacted]");
  assert.equal(keyRec.detail.key, "[redacted]");
  assert.equal(keyRec.detail.iv, "[redacted]");
  assert.deepEqual(keyRec.detail.nested, { authorization: "[redacted]", cookie: "[redacted]" });

  // Filters: failover, status 403, level error, search q
  const failovers = store.query({ nowMs: now, statusFilter: "failover" });
  assert.equal(failovers.items.length, 1);
  assert.equal(failovers.items[0]!.action, "key");

  const forbidden = store.query({ nowMs: now, statusFilter: "403" });
  assert.equal(forbidden.items.length, 1);
  assert.equal(forbidden.items[0]!.category, "edge");

  const errs = store.query({ nowMs: now, level: "error" });
  assert.equal(errs.items.length, 1);
  assert.equal(errs.items[0]!.status, 502);

  const searched = store.query({ nowMs: now, q: "evil.example" });
  assert.equal(searched.items.length, 1);
  assert.equal(searched.items[0]!.status, 403);
});

test("full Worker + DO pipeline logs root redirect, edge 403/EDGE-HIT, EAFP failover trace, DO-HIT, 429, probe, and admin audit without leaking secrets", async () => {
  const sql = makeDoSqlAdapter();
  const cache = makeMemoryCache();
  let nowMs = Date.now();

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", IP_PER_MINUTE: "2" },
    {
      sql,
      now: () => nowMs,
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "bridge-us.example") {
          if (u.pathname === "/status") {
            return new Response(
              JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true, regions: ["us"] } }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({ code: 404, msg: "track not in US catalog" }),
            { status: 404, headers: { "content-type": "application/json" } },
          );
        }
        if (u.hostname === "bridge-jp.example") {
          if (u.pathname === "/status") {
            return new Response(
              JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true, regions: ["jp"] } }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          const adamId = u.searchParams.get("adamId");
          return new Response(
            JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://cdn.apple.com/jp/${adamId}.m3u8` } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      },
    },
  );

  const env = makeEnv(coordinator);
  const adminHeaders = { authorization: "Bearer super-secret-admin-pass", "content-type": "application/json" };
  const pubHeaders = {
    origin: "https://demo.amdl.dev",
    "sec-fetch-site": "same-site",
    "cf-connecting-ip": "203.0.113.42",
    "cf-ray": "9999abcdef-NRT",
    "cf-ipcountry": "JP",
    "user-agent": "amdl-test/1.0",
  };

  // 1. Admin login failure & success (password must never appear in logs!)
  const badLogin = await handleFetch(
    new Request("https://hiro.example/_admin/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://hiro.example", "cf-connecting-ip": "198.51.100.1" },
      body: JSON.stringify({ password: "wrong-password-xyz" }),
    }),
    env,
  );
  assert.equal(badLogin.status, 401);

  const goodLogin = await handleFetch(
    new Request("https://hiro.example/_admin/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://hiro.example", "cf-connecting-ip": "198.51.100.1" },
      body: JSON.stringify({ password: "super-secret-admin-pass" }),
    }),
    env,
  );
  assert.equal(goodLogin.status, 200);

  // 2. Add US (default) and JP bridges + switch to failover so US tries first -> 404 -> JP rescues!
  await handleFetch(
    new Request("https://hiro.example/_admin/relays/save", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "US Bridge", url: "https://secret-us-tok@bridge-us.example", regions: "us", setDefault: true }),
    }),
    env,
  );
  await handleFetch(
    new Request("https://hiro.example/_admin/relays/save", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "JP Bridge", url: "https://secret-jp-tok@bridge-jp.example", regions: "jp" }),
    }),
    env,
  );
  await handleFetch(
    new Request("https://hiro.example/_admin/config", {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({ routingStrategy: "failover" }),
    }),
    env,
  );

  // 3. Edge events: root redirect, 403 origin reject, 400 bad route
  const rRoot = await handleFetch(new Request("https://hiro.example/?lang=zh"), env);
  assert.equal(rRoot.status, 302);
  const r403 = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=100", { headers: { origin: "https://evil.example", "cf-connecting-ip": "198.51.100.8" } }),
    env,
  );
  assert.equal(r403.status, 403);
  const r400 = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=not-a-number", { headers: pubHeaders }),
    env,
  );
  assert.equal(r400.status, 400);

  // 4. Origin MISS with EAFP failover (US 404 -> JP 200) -> cached in L2 & L1
  nowMs += 100;
  const rMiss = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=1750663892", { headers: pubHeaders }),
    env,
    null,
    { cache },
  );
  assert.equal(rMiss.status, 200);
  assert.equal(rMiss.headers.get("x-relay-failover"), "1");

  // 5. Repeat same track WITH L1 cache -> EDGE-HIT
  nowMs += 50;
  const rEdgeHit = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=1750663892", { headers: pubHeaders }),
    env,
    null,
    { cache },
  );
  assert.equal(rEdgeHit.status, 200);
  assert.equal(rEdgeHit.headers.get("x-relay-cache"), "EDGE-HIT");

  // 6. Repeat same track WITHOUT L1 cache -> DO-HIT
  nowMs += 50;
  const rDoHit = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=1750663892", { headers: pubHeaders }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rDoHit.status, 200);
  assert.equal(rDoHit.headers.get("x-relay-cache"), "DO-HIT");

  // 7. Hit per-IP quota (IP_PER_MINUTE=2 -> 2nd miss ok, 3rd miss 429)
  nowMs += 50;
  const rMiss2 = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=200", { headers: pubHeaders }),
    env,
    null,
    { cache: null },
  );
  assert.equal(rMiss2.status, 200);
  nowMs += 50;
  const r429 = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=201", { headers: pubHeaders }),
    env,
    null,
    { cache: null },
  );
  assert.equal(r429.status, 429);

  // 8. Live probe via /_admin/probe
  nowMs += 50;
  const rProbe = await handleFetch(
    new Request("https://hiro.example/_admin/probe", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ endpoint: "/m3u8", adamId: "1750663892", bypassCache: true }),
    }),
    env,
  );
  assert.equal(rProbe.status, 200);

  // 9. Query /_admin/logs (also flushes buffered edge logs!)
  const logsRes = await handleFetch(
    new Request("https://hiro.example/_admin/logs?hours=144&limit=100", { headers: adminHeaders }),
    env,
  );
  assert.equal(logsRes.status, 200);
  const logsJson = (await logsRes.json()) as {
    ok: boolean;
    items: Array<{
      category: string;
      action: string;
      status: number;
      cacheState: string;
      detail: Record<string, unknown>;
    }>;
    stats: { totalRows: number; retentionHours: number };
  };
  assert.equal(logsJson.ok, true);
  assert.equal(logsJson.stats.retentionHours, 144);

  const rawDump = JSON.stringify(logsJson.items);
  assert.ok(!rawDump.includes("super-secret-admin-pass"), "ADMIN_PASSWORD must never leak into logs");
  assert.ok(!rawDump.includes("wrong-password-xyz"), "Attempted login password must never leak into logs");
  assert.ok(!rawDump.includes("secret-us-tok"), "Bridge token must never leak into logs");
  assert.ok(!rawDump.includes("secret-jp-tok"), "Bridge token must never leak into logs");

  // Verify every event class was captured in full detail
  assert.ok(logsJson.items.some((i) => i.category === "edge" && i.action === "root-redirect" && i.status === 302));
  assert.ok(logsJson.items.some((i) => i.category === "edge" && i.action === "origin-reject" && i.status === 403));
  assert.ok(logsJson.items.some((i) => i.category === "edge" && i.action === "route-reject" && i.status === 400));
  assert.ok(logsJson.items.some((i) => i.category === "edge" && i.cacheState === "EDGE-HIT" && i.action === "m3u8"));
  assert.ok(logsJson.items.some((i) => i.category === "relay" && i.cacheState === "DO-HIT" && i.action === "m3u8"));
  assert.ok(logsJson.items.some((i) => i.category === "relay" && i.status === 429 && i.detail.limitKind === "ip-quota"));
  assert.ok(logsJson.items.some((i) => i.category === "probe" && i.action === "m3u8" && Array.isArray(i.detail.attempts)));
  assert.ok(logsJson.items.some((i) => i.category === "admin" && i.action === "admin.login" && i.status === 401));
  assert.ok(logsJson.items.some((i) => i.category === "admin" && i.action === "admin.login" && i.status === 200));
  assert.ok(logsJson.items.some((i) => i.category === "admin" && i.action === "admin.config.update"));

  const failoverRec = logsJson.items.find(
    (i) => i.category === "relay" && i.cacheState === "MISS" && i.detail.adamId === "1750663892",
  );
  assert.ok(failoverRec, "Expected origin MISS failover record");
  assert.equal(failoverRec.detail.failover, true);
  assert.equal(failoverRec.detail.ray, "9999abcdef-NRT");
  assert.equal(failoverRec.detail.country, "JP");
  const attempts = failoverRec.detail.attempts as Array<{ sourceName: string; status: number }>;
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0]!.sourceName, "US Bridge");
  assert.equal(attempts[0]!.status, 404);
  assert.equal(attempts[1]!.sourceName, "JP Bridge");
  assert.equal(attempts[1]!.status, 200);

  // 10. Clear logs via /_admin/logs/clear -> leaves exactly 1 audit record (admin.logs.clear)
  const clrRes = await handleFetch(
    new Request("https://hiro.example/_admin/logs/clear", { method: "POST", headers: adminHeaders, body: "{}" }),
    env,
  );
  assert.equal(clrRes.status, 200);
  const afterClr = await handleFetch(
    new Request("https://hiro.example/_admin/logs", { headers: adminHeaders }),
    env,
  );
  const afterClrJson = (await afterClr.json()) as { items: Array<{ action: string }> };
  assert.equal(afterClrJson.items.length, 1);
  assert.equal(afterClrJson.items[0]!.action, "admin.logs.clear");
});

test("renderAdminHtml embeds valid inline JavaScript and renders the Logs tab & dock button", () => {
  const html = renderAdminHtml({ adminEnabled: true, authenticated: true, origin: "https://hiro.example" });
  assert.match(html, /id="tab-logs"/);
  assert.match(html, /data-tab="logs"/);
  assert.match(html, /id="logSearchInput"/);

  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m && m[1], "Expected inline <script> block");
  // Compiles JS syntax strictly without executing browser DOM code
  assert.doesNotThrow(() => new vm.Script(m[1]!));
});
