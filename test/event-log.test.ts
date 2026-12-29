import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import vm from "node:vm";
import zlib from "node:zlib";

import { renderAdminHtml } from "../src/admin-ui.ts";
import { EventLogStore, LOG_RETENTION_HOURS, LOG_RETENTION_MS } from "../src/event-log.ts";
import { computeNextDailyAlarmMs, LogBackupManager } from "../src/log-backup.ts";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type {
  CacheLike,
  DurableObjectAlarmStorageLike,
  R2BucketLike,
  SqlStorageLike,
  WorkerEnv,
} from "../src/types.ts";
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

interface StoredR2Entry {
  key: string;
  bytes: Uint8Array;
  uploaded: Date;
  customMetadata?: Record<string, string>;
}

function makeMemoryR2Bucket(opts: { shouldFail?: () => boolean } = {}): R2BucketLike & {
  objects: Map<string, StoredR2Entry>;
} {
  const objects = new Map<string, StoredR2Entry>();
  return {
    objects,
    async put(key, value, putOpts) {
      if (opts.shouldFail?.()) {
        throw new Error("Simulated R2 outage");
      }
      let bytes: Uint8Array;
      if (value instanceof Uint8Array) bytes = new Uint8Array(value);
      else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
      else if (typeof value === "string") bytes = new TextEncoder().encode(value);
      else if (value instanceof Blob) bytes = new Uint8Array(await value.arrayBuffer());
      else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      else bytes = new Uint8Array(await new Response(value).arrayBuffer());

      const entry: StoredR2Entry = {
        key,
        bytes,
        uploaded: new Date(),
        customMetadata: putOpts?.customMetadata ? { ...putOpts.customMetadata } : undefined,
      };
      objects.set(key, entry);
      return { key, size: bytes.byteLength, uploaded: entry.uploaded, customMetadata: entry.customMetadata };
    },
    async get(key) {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        key: entry.key,
        size: entry.bytes.byteLength,
        uploaded: entry.uploaded,
        customMetadata: entry.customMetadata,
        body: null,
        async arrayBuffer() {
          return entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength) as ArrayBuffer;
        },
      };
    },
    async list(listOpts) {
      const prefix = listOpts?.prefix || "";
      const limit = listOpts?.limit ?? 1000;
      const matched = [...objects.values()]
        .filter((e) => !prefix || e.key.startsWith(prefix))
        .sort((a, b) => a.key.localeCompare(b.key))
        .slice(0, limit)
        .map((e) => ({
          key: e.key,
          size: e.bytes.byteLength,
          uploaded: e.uploaded,
          customMetadata: e.customMetadata,
        }));
      return { objects: matched, truncated: false };
    },
  };
}

test("optional R2 backup runs daily via DO alarm, backs up before truncation/expiry, and preserves unbacked rows on R2 errors", async () => {
  const sql = makeDoSqlAdapter();
  let nowMs = Date.UTC(2026, 11, 22, 10, 0, 0);
  const store = new EventLogStore(sql, { maxRows: 12, retentionMs: LOG_RETENTION_MS });

  let failR2 = false;
  const bucket = makeMemoryR2Bucket({ shouldFail: () => failR2 });
  const alarmsSet: number[] = [];
  let currentAlarm: number | null = null;
  const alarmStorage: DurableObjectAlarmStorageLike = {
    async getAlarm() {
      return currentAlarm;
    },
    async setAlarm(t) {
      const ms = typeof t === "number" ? t : t.getTime();
      currentAlarm = ms;
      alarmsSet.push(ms);
    },
  };

  const mgr = new LogBackupManager(store, {
    bucket,
    prefix: "hiro-manager/logs",
    alarmStorage,
    now: () => nowMs,
  });

  // 1. Daily alarm schedules next 00:05 UTC cleanly
  const scheduled = await mgr.ensureDailyAlarm();
  assert.equal(scheduled, computeNextDailyAlarmMs(nowMs));
  assert.equal(alarmsSet.length, 1);
  // Idempotent when already scheduled in the future
  await mgr.ensureDailyAlarm();
  assert.equal(alarmsSet.length, 1);

  // 2. Write 5 logs and fire daily alarm -> compresses to valid .ndjson.gz
  for (let i = 1; i <= 5; i++) {
    store.append({ ts: nowMs + i * 1000, category: "relay", level: "info", action: "m3u8", status: 200, summary: `req-${i}` });
  }
  const dailyRes = await mgr.handleAlarm();
  assert.ok(dailyRes && dailyRes.ok && !dailyRes.skipped);
  assert.equal(dailyRes.totalRows, 5);
  assert.equal(dailyRes.keys.length, 1);
  assert.match(dailyRes.keys[0]!, /^hiro-manager\/logs\/2026\/12\/22\/.*-daily-id1-5\.ndjson\.gz$/);
  assert.equal(alarmsSet.length, 2); // Rescheduled for next day

  // Verify lossless gzip NDJSON contents
  const uploadedObj = bucket.objects.get(dailyRes.keys[0]!)!;
  const decodedLines = zlib.gunzipSync(uploadedObj.bytes).toString("utf8").trim().split("\n");
  assert.equal(decodedLines.length, 5);
  assert.equal((JSON.parse(decodedLines[0]!) as { summary: string }).summary, "req-1");
  assert.equal((JSON.parse(decodedLines[4]!) as { summary: string }).summary, "req-5");

  // 3. Burst 14 more logs (total 19 > maxRows=12). While R2 fails, protected sweep must NOT drop unbacked rows!
  for (let i = 6; i <= 19; i++) {
    store.append({ ts: nowMs + i * 1000, category: "relay", level: "warn", action: "key", status: 429, summary: `burst-${i}` });
  }
  failR2 = true;
  const failedRun = await mgr.runBackup("pre-truncate");
  assert.equal(failedRun.ok, false);
  assert.match(failedRun.error || "", /Simulated R2 outage/);
  assert.equal(store.getBackupState().lastBackedUpId, 5);

  // Protected sweep can trim the 5 ALREADY backed-up rows, keeping all 14 unbacked-up rows intact!
  store.sweep(nowMs + 20_000, { protectUnbackedUp: true });
  const afterProtectedSweep = store.query({ nowMs: nowMs + 20_000, limit: 50 });
  assert.equal(afterProtectedSweep.stats.totalRows, 14);
  assert.equal(afterProtectedSweep.items[afterProtectedSweep.items.length - 1]!.id, 6);

  // 4. R2 recovers -> pre-truncate backup archives all 14 rows and immediately trims SQLite down to <= maxRows (12)
  failR2 = false;
  nowMs += 6 * 60_000; // past retry cooldown
  const preTrunc = await mgr.maybeTriggerPreTruncation();
  assert.ok(preTrunc && preTrunc.ok && preTrunc.reason === "pre-truncate");
  assert.equal(preTrunc.totalRows, 14);
  assert.match(preTrunc.keys[0]!, /-pre-truncate-id6-19\.ndjson\.gz$/);
  assert.equal(store.getBackupState().lastBackedUpId, 19);
  assert.ok(store.query({ nowMs, limit: 50 }).stats.totalRows <= 12);

  // 5. Expiry protection (>144h): unbacked row past 144h triggers pre-expire backup before deletion
  store.append({ ts: nowMs, category: "edge", level: "warn", action: "origin-reject", status: 403, summary: "old-403" });
  nowMs += LOG_RETENTION_MS + 60_000;
  store.sweep(nowMs, { protectUnbackedUp: true });
  assert.equal(store.countPendingBackup(), 1); // Protected before upload!
  const preExp = await mgr.maybeTriggerPreTruncation();
  assert.ok(preExp && preExp.ok && preExp.reason === "pre-expire");
  assert.equal(preExp.totalRows, 1);
  assert.equal(store.query({ nowMs, limit: 50 }).stats.totalRows, 0); // Now safely deleted!
});

test("pre-truncate backup waits for a full unbacked batch and does not self-loop in the 90%-100% high-water band", async () => {
  const sql = makeDoSqlAdapter();
  let nowMs = Date.UTC(2026, 11, 29, 4, 0, 0);
  // maxRows = 100 -> highWater = 90, minPreTruncateBatch = 10
  const store = new EventLogStore(sql, { maxRows: 100, retentionMs: LOG_RETENTION_MS });
  const bucket = makeMemoryR2Bucket();
  const mgr = new LogBackupManager(store, {
    bucket,
    prefix: "hiro-manager/logs",
    now: () => nowMs,
    onBackupFinished: (result) => {
      // Simulate real DO audit log appended immediately after each backup
      store.append({
        ts: nowMs,
        category: "admin",
        level: "info",
        action: "admin.logs.backup",
        status: 200,
        summary: `R2 backup (${result.reason}): ${result.totalRows} rows`,
      });
    },
  });

  // 1. Fill 92 rows (>= highWater=90) and run one backup -> audit log leaves 1 unbacked row, total=93.
  for (let i = 1; i <= 92; i++) {
    store.append({ ts: nowMs + i * 100, category: "relay", level: "info", action: "m3u8", status: 200, summary: `r-${i}` });
  }
  const first = await mgr.maybeTriggerPreTruncation();
  assert.ok(first && first.ok && first.reason === "pre-truncate");
  assert.equal(first.totalRows, 92);
  assert.equal(bucket.objects.size, 1);
  assert.equal(store.countPendingBackup(), 1); // audit log row

  // 2. Repeated sweeps with only 1..8 new rows in the 90%-100% band MUST NOT trigger tiny backups!
  for (let i = 1; i <= 8; i++) {
    nowMs += 60_000;
    store.append({ ts: nowMs, category: "relay", level: "info", action: "key", status: 200, summary: `trickle-${i}` });
    const trig = await mgr.maybeTriggerPreTruncation();
    assert.equal(trig, null);
  }
  assert.equal(bucket.objects.size, 1);
  assert.equal(store.countPendingBackup(), 9); // 1 audit + 8 trickle

  // 3. The 10th unbacked row crosses minPreTruncateBatch=10 -> triggers one clean batch upload, then stays quiet again!
  nowMs += 60_000;
  store.append({ ts: nowMs, category: "relay", level: "info", action: "key", status: 200, summary: "trickle-9" });
  const second = await mgr.maybeTriggerPreTruncation();
  assert.ok(second && second.ok && second.reason === "pre-truncate");
  assert.equal(second.totalRows, 10);
  assert.equal(bucket.objects.size, 2);

  // Immediately after, the new 1-row audit log must NOT trigger a 3rd backup!
  nowMs += 60_000;
  assert.equal(await mgr.maybeTriggerPreTruncation(), null);
  assert.equal(bucket.objects.size, 2);
});

test("admin R2 backup APIs support manual trigger, archive listing, intact binary gzip download, and path-traversal rejection", async () => {
  const sql = makeDoSqlAdapter();
  const bucket = makeMemoryR2Bucket();
  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", LOGS_BACKUP_BUCKET: bucket, LOG_BACKUP_PREFIX: "custom/logs" },
    { sql },
  );
  const env = makeEnv(coordinator, { LOGS_BACKUP_BUCKET: bucket, LOG_BACKUP_PREFIX: "custom/logs" });
  const adminHeaders = { authorization: "Bearer super-secret-admin-pass", "content-type": "application/json" };

  // Generate some traffic + admin events
  await handleFetch(new Request("https://hiro.example/?lang=zh"), env);
  await handleFetch(
    new Request("https://hiro.example/_admin/config", {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({ routingStrategy: "failover" }),
    }),
    env,
  );

  // Manual backup via /_admin/logs/backup
  const runRes = await handleFetch(
    new Request("https://hiro.example/_admin/logs/backup", { method: "POST", headers: adminHeaders, body: "{}" }),
    env,
  );
  assert.equal(runRes.status, 200);
  const runJson = (await runRes.json()) as { ok: boolean; keys: string[]; totalRows: number; status: { enabled: boolean } };
  assert.equal(runJson.ok, true);
  assert.equal(runJson.status.enabled, true);
  assert.ok(runJson.totalRows >= 2);
  assert.equal(runJson.keys.length, 1);
  const archiveKey = runJson.keys[0]!;
  assert.ok(archiveKey.startsWith("custom/logs/"));

  // List archives via /_admin/logs/backups
  const listRes = await handleFetch(
    new Request("https://hiro.example/_admin/logs/backups", { headers: adminHeaders }),
    env,
  );
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as { ok: boolean; objects: Array<{ key: string; reason: string; count: number }> };
  assert.equal(listJson.objects.length, 1);
  assert.equal(listJson.objects[0]!.key, archiveKey);
  assert.equal(listJson.objects[0]!.reason, "manual");

  // Binary download via /_admin/logs/backups/download must preserve exact gzip bytes (not corrupted by UTF-8 .text())
  const dlRes = await handleFetch(
    new Request(`https://hiro.example/_admin/logs/backups/download?key=${encodeURIComponent(archiveKey)}`, {
      headers: adminHeaders,
    }),
    env,
  );
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.headers.get("content-type"), "application/gzip");
  assert.match(dlRes.headers.get("content-disposition") || "", /attachment; filename=".*\.ndjson\.gz"/);
  const gzBuf = Buffer.from(await dlRes.arrayBuffer());
  const lines = zlib.gunzipSync(gzBuf).toString("utf8").trim().split("\n");
  assert.equal(lines.length, runJson.totalRows);
  assert.ok(lines.some((l) => l.includes("admin.config.update")));

  // Path traversal & wrong prefix rejected with 404
  const badDl = await handleFetch(
    new Request("https://hiro.example/_admin/logs/backups/download?key=custom/logs/../../secret.ndjson.gz", {
      headers: adminHeaders,
    }),
    env,
  );
  assert.equal(badDl.status, 404);

  // Disabled deployment (no R2 bucket) returns enabled=false and rejects manual backup cleanly
  const noR2Coord = new HiroManagerCoordinator({}, { sql: makeDoSqlAdapter() });
  const noR2Env = makeEnv(noR2Coord);
  const offLogs = await handleFetch(new Request("https://hiro.example/_admin/logs", { headers: adminHeaders }), noR2Env);
  const offJson = (await offLogs.json()) as { backup: { enabled: boolean } };
  assert.equal(offJson.backup.enabled, false);
  const offBackup = await handleFetch(
    new Request("https://hiro.example/_admin/logs/backup", { method: "POST", headers: adminHeaders, body: "{}" }),
    noR2Env,
  );
  assert.equal(offBackup.status, 400);
});
