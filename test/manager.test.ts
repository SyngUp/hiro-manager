import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { formatCompactAesCbc, parseTemplate } from "amcore-hiro-ts/fairplay";

import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { NativeEngineLike } from "../src/native-engine.ts";
import { checkRequestAccess, normalizeClientKey, parseBridgeUrl, parseWrapperRoute } from "../src/policy.ts";
import type { CacheLike, NativeAccountView, SqlStorageLike, WorkerEnv } from "../src/types.ts";
import { handleFetch } from "../src/worker.ts";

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

function makeDoSqlAdapter(): SqlStorageLike {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...params: unknown[]) {
      const trimmed = query.trim().toUpperCase();
      const stmt = db.prepare(query);
      if (trimmed.startsWith("SELECT")) {
        const rows = stmt.all(...(params as [])) as Record<string, unknown>[];
        return rows[Symbol.iterator]();
      }
      stmt.run(...(params as []));
      return [][Symbol.iterator]();
    },
  };
}

function makeFakeNativeEngine(): NativeEngineLike & { calls: string[] } {
  const accounts = new Map<string, NativeAccountView>();
  let defaultId = "";
  const calls: string[] = [];

  return {
    calls,
    async listAccounts() {
      return [...accounts.values()].map((a) => ({ ...a, isDefault: a.id === defaultId }));
    },
    async loginAccount(input) {
      if (!input.twoFactorCode) {
        return {
          ok: false,
          status: 202,
          requiresTwoFactor: true,
          pendingId: "pending-1",
          deviceProvisioned: true,
          msg: "2FA required",
        };
      }
      return this.importAccount({
        username: input.email,
        region: input.region || "jp",
        device: { guid: "AABBCCDDEEFF", storefront: "143462-9,29" } as never,
        session: { dsid: "777", passwordToken: "tok", storefront: "143462-9,29" } as never,
        setDefault: input.setDefault,
      });
    },
    async importAccount(input) {
      const id = `nat-${input.session?.dsid || "1"}`;
      const acc: NativeAccountView = {
        id,
        username: input.username || `user-${id}@example.com`,
        region: input.region || "jp",
        dsid: String(input.session?.dsid || "1"),
        storefront: String(input.session?.storefront || "143462-9,29"),
        isDefault: true,
        hasAmpToken: true,
        guid: String(input.device?.guid || "GUID"),
        subscription: null,
      };
      accounts.set(id, acc);
      if (input.setDefault || !defaultId) defaultId = id;
      return { ok: true, status: 200, account: acc };
    },
    async exportAccount() {
      return { device: {} as never, session: {} as never };
    },
    async setDefaultAccount(id) {
      defaultId = id;
      return this.listAccounts();
    },
    async removeAccount(id) {
      accounts.delete(id);
      return this.listAccounts();
    },
    async checkAccount() {
      return { valid: true, subscription: { active: true } };
    },
    async listDeviceSlots() {
      return { slots: [] } as never;
    },
    async removeDeviceSlot() {
      return { slots: [] } as never;
    },
    async executeWrapperRequest(routeKind, upstreamPath, selector = "") {
      calls.push(`${selector}:${routeKind}:${upstreamPath}`);
      const u = new URL(`https://native.internal${upstreamPath}`);
      if (routeKind === "m3u8") {
        const adamId = u.searchParams.get("adamId");
        // Simulate JP-only track 1750663892 missing on US native account -> 404
        const acc = accounts.get(selector);
        if (adamId === "1750663892" && acc?.region === "us") {
          return { status: 404, contentType: "application/json", bodyText: JSON.stringify({ code: 404, msg: "not in us" }), keyFormat: "" };
        }
        return {
          status: 200,
          contentType: "application/json",
          bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://cdn.apple.com/${acc?.region}/${adamId}.m3u8` } }),
          keyFormat: "",
        };
      }
      if (routeKind === "key" || routeKind === "prefetch-key") {
        const key = new Uint8Array(16).fill(0x33);
        const iv = new Uint8Array(16).fill(0x44);
        return {
          status: 200,
          contentType: "application/json",
          bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: formatCompactAesCbc(key, iv) }),
          keyFormat: "aes128cbc",
        };
      }
      return { status: 404, contentType: "application/json", bodyText: JSON.stringify({ code: 404, msg: "none" }), keyFormat: "" };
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

test("policy allowlist blocks /token, normalizes IPv6 /48, and extracts embedded credentials", () => {
  assert.equal(parseWrapperRoute(new URL("https://x/token")).ok, false);
  assert.equal(
    parseWrapperRoute(new URL("https://x/key?adamId=1&uri=skd://a/b&format=x86"), { aes128cbc: true, x86: false }).ok,
    false,
  );
  const bothX86 = parseWrapperRoute(new URL("https://x/key?adamId=1&uri=skd://a/b&format=x86_64"), {
    aes128cbc: true,
    x86: true,
    defaultKeyFormat: "x86",
  });
  assert.equal(bothX86.ok, true);
  if (bothX86.ok) assert.equal(bothX86.targetKeyFormat, "x86");

  assert.equal(normalizeClientKey("2001:db8:abcd:1234::1"), "2001:0db8:abcd::/48");
  assert.equal(normalizeClientKey("198.51.100.7"), "198.51.100.7");

  const up = parseBridgeUrl("https://tok123@wm.example.com/");
  assert.deepEqual(up, { baseUrl: "https://wm.example.com", token: "tok123" });
});

test("routingStrategy supports round-robin load balancing (default) and primary-first failover", async () => {
  const hitOrder: string[] = [];
  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev" },
    {
      sql: makeDoSqlAdapter(),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        hitOrder.push(u.hostname);
        if (u.pathname === "/status") {
          return new Response(
            JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true, regions: ["us"] } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const adamId = u.searchParams.get("adamId");
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId, m3u8: `https://${u.hostname}/${adamId}.m3u8` } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  const env = makeEnv(coordinator);
  const adminHeaders = { authorization: "Bearer admin-secret-password", "content-type": "application/json" };
  const publicHeaders = { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-site" };

  // Add 2 bridges (bridge-a as default, bridge-b as peer).
  await handleFetch(
    new Request("https://hiro.example/_admin/relays/save", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Bridge A", url: "https://bridge-a.example", regions: "us", setDefault: true }),
    }),
    env,
  );
  await handleFetch(
    new Request("https://hiro.example/_admin/relays/save", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Bridge B", url: "https://bridge-b.example", regions: "us" }),
    }),
    env,
  );
  hitOrder.length = 0;

  // 1. Default strategy is round-robin: 4 distinct tracks alternate evenly across A and B.
  for (const id of ["10", "11", "12", "13"]) {
    const r = await handleFetch(
      new Request(`https://hiro.example/m3u8?adamId=${id}`, { headers: publicHeaders }),
      env,
      null,
      { cache: null },
    );
    assert.equal(r.status, 200);
  }
  assert.deepEqual(hitOrder, ["bridge-a.example", "bridge-b.example", "bridge-a.example", "bridge-b.example"]);

  // 2. Switch to failover: all distinct tracks hit default primary bridge-a first.
  hitOrder.length = 0;
  await handleFetch(
    new Request("https://hiro.example/_admin/config", {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({ routingStrategy: "failover" }),
    }),
    env,
  );
  for (const id of ["20", "21", "22"]) {
    const r = await handleFetch(
      new Request(`https://hiro.example/m3u8?adamId=${id}`, { headers: publicHeaders }),
      env,
      null,
      { cache: null },
    );
    assert.equal(r.status, 200);
  }
  assert.deepEqual(hitOrder, ["bridge-a.example", "bridge-a.example", "bridge-a.example"]);
});

test("unified pool mixes multiple native accounts and multiple remote bridges with failover and dual aes128cbc + x86 output", async () => {
  const sql = makeDoSqlAdapter();
  const fakeNative = makeFakeNativeEngine();
  const relayCalls: string[] = [];

  const coordinator = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev" },
    {
      sql,
      nativeEngine: fakeNative,
      fetchImpl: async (input) => {
        const url = String(input);
        relayCalls.push(url);
        if (url.startsWith("https://bridge-jp.example/status")) {
          return new Response(
            JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true, regions: ["jp"], clientCount: 2 } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url.startsWith("https://bridge-jp.example/m3u8")) {
          return new Response(
            JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId: "1750663892", m3u8: "https://cdn.apple.com/bridge-jp/1750663892.m3u8" } }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ code: 404, msg: "not found" }), { status: 404 });
      },
    },
  );

  const env = makeEnv(coordinator);
  const cache = makeMemoryCache();
  const adminHeaders = {
    authorization: "Bearer admin-secret-password",
    "content-type": "application/json",
  };
  const publicHeaders = {
    origin: "https://demo.amdl.dev",
    "sec-fetch-site": "same-site",
  };

  // 1. Add a US native account (default) AND a JP remote Wrapper Lite bridge into the same pool.
  const imp = await handleFetch(
    new Request("https://hiro.example/_admin/accounts/import", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        username: "us-native@example.com",
        region: "us",
        device: { guid: "USGUID" },
        session: { dsid: "101", passwordToken: "p", storefront: "143441-1,29" },
        setDefault: true,
      }),
    }),
    env,
  );
  assert.equal(imp.status, 200);

  const addRelay = await handleFetch(
    new Request("https://hiro.example/_admin/relays/save", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        name: "JP Bridge",
        url: "https://tok@bridge-jp.example",
      }),
    }),
    env,
  );
  assert.equal(addRelay.status, 200);
  const addRelayJson = (await addRelay.json()) as { relay: { regions: string[] } };
  assert.deepEqual(addRelayJson.relay.regions, ["jp"]);

  // 2. Enable BOTH aes128cbc and x86 white-box output capabilities simultaneously.
  const cfgRes = await handleFetch(
    new Request("https://hiro.example/_admin/config", {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({
        outputAes128Cbc: true,
        outputX86Whitebox: true,
        defaultKeyFormat: "x86",
      }),
    }),
    env,
  );
  assert.equal(cfgRes.status, 200);

  // 3. Aggregated /status advertises BOTH regions (us + jp) and BOTH keyFormats (aes128cbc + x86).
  const stRes = await handleFetch(
    new Request("https://hiro.example/status", { headers: publicHeaders }),
    env,
    null,
    { cache },
  );
  assert.equal(stRes.status, 200);
  const stJson = (await stRes.json()) as {
    data: { ready: boolean; regions: string[]; capabilities: { keyFormats: string[] } };
  };
  assert.equal(stJson.data.ready, true);
  assert.deepEqual(stJson.data.regions.sort(), ["jp", "us"]);
  assert.deepEqual(stJson.data.capabilities.keyFormats, ["aes128cbc", "x86"]);

  // 4. JP-only track on /m3u8: tries US native account first (404), automatically fails over to JP bridge (200)!
  const m3u8Res = await handleFetch(
    new Request("https://hiro.example/m3u8?adamId=1750663892", { headers: publicHeaders }),
    env,
    null,
    { cache },
  );
  assert.equal(m3u8Res.status, 200);
  const m3u8Json = (await m3u8Res.json()) as { data: { m3u8: string } };
  assert.equal(m3u8Json.data.m3u8, "https://cdn.apple.com/bridge-jp/1750663892.m3u8");

  // 5. Request /key with ?format=aes128cbc -> served by native account (1 call), cached in L2 as 115B!
  const kAes = await handleFetch(
    new Request("https://hiro.example/key?adamId=1750663892&uri=skd://itunes.apple.com/P1/s1/e1&format=aes128cbc", {
      headers: publicHeaders,
    }),
    env,
    null,
    { cache },
  );
  assert.equal(kAes.status, 200);
  assert.equal(kAes.headers.get("x-relay-key-format"), "aes128cbc");
  const kAesObj = (await kAes.json()) as { data: { arch: string; key: string; iv: string } };
  assert.equal(kAesObj.data.arch, "aes128cbc");

  // 6. Now request the SAME key with omitted ?format= (default x86) -> hits L2 DO cache (DO-HIT, ZERO extra upstream/native calls!) and synthesizes valid 55KB x86 white-box on the fly!
  const keyCallsBefore = fakeNative.calls.filter((c) => c.includes(":key:")).length;
  const kX86 = await handleFetch(
    new Request("https://hiro.example/key?adamId=1750663892&uri=skd://itunes.apple.com/P1/s1/e1", {
      headers: publicHeaders,
    }),
    env,
    null,
    { cache },
  );
  assert.equal(kX86.status, 200);
  assert.equal(kX86.headers.get("x-relay-cache"), "DO-HIT");
  assert.equal(kX86.headers.get("x-relay-key-format"), "x86");
  assert.equal(fakeNative.calls.filter((c) => c.includes(":key:")).length, keyCallsBefore);

  const kX86Obj = (await kX86.json()) as { data: Record<string, unknown> };
  const verified = parseTemplate(kX86Obj.data);
  assert.deepEqual(verified.key, new Uint8Array(16).fill(0x33));
  assert.deepEqual(verified.iv, new Uint8Array(16).fill(0x44));

  // 7. Repeat x86 request -> EDGE-HIT from L1 without interfering with aes128cbc L1 entry!
  const kX86Edge = await handleFetch(
    new Request("https://hiro.example/key?adamId=1750663892&uri=skd://itunes.apple.com/P1/s1/e1", {
      headers: publicHeaders,
    }),
    env,
    null,
    { cache },
  );
  assert.equal(kX86Edge.headers.get("x-relay-cache"), "EDGE-HIT");
  assert.equal(kX86Edge.headers.get("x-relay-key-format"), "x86");

  // 8. Disable aes128cbc (x86-only output) -> ?format=aes128cbc must now return 400!
  await handleFetch(
    new Request("https://hiro.example/_admin/config", {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({ outputAes128Cbc: false, outputX86Whitebox: true }),
    }),
    env,
  );
  const rejectedAes = await handleFetch(
    new Request("https://hiro.example/key?adamId=1750663892&uri=skd://itunes.apple.com/P1/s1/e1&format=aes128cbc", {
      headers: publicHeaders,
    }),
    env,
    null,
    { cache },
  );
  assert.equal(rejectedAes.status, 400);
});

test("single-flight coalescing and per-IP rate limits protect origin misses", async () => {
  let calls = 0;
  const fakeNow = 10_000_000;
  const coordinator = new HiroManagerCoordinator(
    { IP_PER_MINUTE: "2" },
    {
      sql: makeDoSqlAdapter(),
      now: () => fakeNow,
      fetchImpl: async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId: "1", m3u8: "https://cdn/a.m3u8" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  coordinator.relaySources.upsert({ name: "Primary Bridge", url: "https://wm.example", regions: ["us"] });
  const env = makeEnv(coordinator);
  const hdrs = {
    origin: "https://demo.amdl.dev",
    "sec-fetch-site": "same-site",
    "cf-connecting-ip": "203.0.113.5",
  };

  // 4 concurrent requests for the same track coalesce into 1 upstream call.
  const reqs = Array.from({ length: 4 }, () =>
    handleFetch(new Request("https://hiro.example/m3u8?adamId=1", { headers: hdrs }), env, null, { cache: null }),
  );
  const results = await Promise.all(reqs);
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(calls, 1);

  // 2nd distinct miss succeeds; 3rd distinct miss within same minute returns 429.
  const r2 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=2", { headers: hdrs }), env, null, { cache: null });
  assert.equal(r2.status, 200);
  const r3 = await handleFetch(new Request("https://hiro.example/m3u8?adamId=3", { headers: hdrs }), env, null, { cache: null });
  assert.equal(r3.status, 429);
  assert.ok(Number(r3.headers.get("retry-after")) >= 1);
});

test("lyrics route accepts underscore locale tags and normalizes to BCP-47 hyphen form", () => {
  const underscore = parseWrapperRoute(
    new URL("https://demo.amdl.dev/lyrics?adamId=1725226210&language=zh-Hans_CN&script=zh_Hans&syllable=1"),
  );
  assert.equal(underscore.ok, true);
  if (!underscore.ok) return;
  assert.equal(underscore.upstreamPath, "/lyrics?adamId=1725226210&language=zh-Hans-CN&script=zh-Hans&syllable=true");

  const hyphen = parseWrapperRoute(
    new URL("https://demo.amdl.dev/lyrics?adamId=1725226210&language=zh-Hans-CN&script=zh-Hans&syllable=true"),
  );
  assert.equal(hyphen.ok, true);
  if (!hyphen.ok) return;
  assert.equal(underscore.cacheKey, hyphen.cacheKey);

  const badLead = parseWrapperRoute(new URL("https://demo.amdl.dev/lyrics?adamId=1725226210&language=-zh"));
  assert.equal(badLead.ok, false);
  if (!badLead.ok) assert.equal(badLead.status, 400);

  const badChar = parseWrapperRoute(new URL("https://demo.amdl.dev/lyrics?adamId=1725226210&language=zh;CN"));
  assert.equal(badChar.ok, false);
  if (!badChar.ok) assert.equal(badChar.status, 400);
});

test("concurrent cold-cache worker requests fetch DO /meta independently without cross-request promise sharing", async () => {
  let metaFetches = 0;
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((r) => {
    releaseFirst = r;
  });
  const fakeNs = {
    idFromName: () => "do-id",
    get: () => ({
      fetch: async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith("/meta")) {
          const idx = ++metaFetches;
          if (idx === 1) await firstGate;
          return new Response(
            JSON.stringify({
              cacheEpoch: 1,
              statusEpoch: 1,
              authEpoch: 1,
              allowedOrigins: "https://demo.amdl.dev",
              enforceOrigin: true,
              output: { aes128cbc: true, x86: true },
              publicOutput: { aes128cbc: true, x86: true },
              limits: {
                ipEdgeQps: 20,
                ipOriginQps: 10,
                ipPerMinute: 120,
                ipPerDay: 2000,
                ipTotalPerDay: 10000,
                ipConcurrency: 6,
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true, status: true } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    }),
  };
  const env: WorkerEnv = {
    HIRO_MANAGER: fakeNs,
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
  };
  const hdrs = { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin" };

  // Start request 1 (blocks on /meta fetch #1) and request 2 (must perform its own /meta fetch #2
  // instead of awaiting request 1's Promise, so request 2 finishes even while request 1 is still pending).
  const p1 = handleFetch(new Request("https://demo.amdl.dev/status", { headers: hdrs }), env, null, { cache: null });
  await new Promise((r) => setTimeout(r, 5));
  const r2 = await handleFetch(new Request("https://demo.amdl.dev/status", { headers: hdrs }), env, null, { cache: null });
  assert.equal(r2.status, 200);
  assert.equal(metaFetches, 2);

  releaseFirst();
  const r1 = await p1;
  assert.equal(r1.status, 200);
});

test("same-origin Demo mount requires Sec-Fetch-Site: same-origin and rejects spoofed Origin-only requests", () => {
  const env: Partial<WorkerEnv> = {
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
  };

  // Spoofed Origin without Sec-Fetch-Site (e.g. Myspoti-Extension / okhttp) -> 403
  const spoofedNoMeta = checkRequestAccess(
    new Request("https://demo.amdl.dev/wrapper/m3u8?adamId=1", {
      headers: {
        origin: "https://demo.amdl.dev",
        "user-agent": "Myspoti-Extension/1 (dev.amdl.atmos_lossless)",
      },
    }),
    env,
  );
  assert.equal(spoofedNoMeta.ok, false);
  if (!spoofedNoMeta.ok) {
    assert.equal(spoofedNoMeta.status, 403);
    assert.match(spoofedNoMeta.msg, /Same-origin browser fetch metadata required/i);
  }

  // Same-origin mount with Sec-Fetch-Site: same-site -> 403
  const wrongFetchSite = checkRequestAccess(
    new Request("https://demo.amdl.dev/wrapper/m3u8?adamId=1", {
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-site",
      },
    }),
    env,
  );
  assert.equal(wrongFetchSite.ok, false);
  if (!wrongFetchSite.ok) {
    assert.equal(wrongFetchSite.status, 403);
  }

  // Real browser same-origin GET (no Origin header, Sec-Fetch-Site: same-origin) -> 200
  const browserGet = checkRequestAccess(
    new Request("https://demo.amdl.dev/wrapper/m3u8?adamId=1", {
      headers: {
        "sec-fetch-site": "same-origin",
      },
    }),
    env,
  );
  assert.deepEqual(browserGet, { ok: true, origin: "https://demo.amdl.dev" });

  // Real browser same-origin POST (both Origin and Sec-Fetch-Site: same-origin) -> 200
  const browserPost = checkRequestAccess(
    new Request("https://demo.amdl.dev/wrapper/decryption", {
      method: "POST",
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-origin",
      },
    }),
    env,
  );
  assert.deepEqual(browserPost, { ok: true, origin: "https://demo.amdl.dev" });

  // CORS preflight OPTIONS without Sec-Fetch-Site -> allowed
  const preflight = checkRequestAccess(
    new Request("https://demo.amdl.dev/wrapper/m3u8?adamId=1", {
      method: "OPTIONS",
      headers: {
        origin: "https://demo.amdl.dev",
      },
    }),
    env,
  );
  assert.deepEqual(preflight, { ok: true, origin: "https://demo.amdl.dev" });

  // Cross-origin mount (wrapper-demo.amdl.dev) with Origin + Sec-Fetch-Site: same-site -> allowed
  const crossOriginMount = checkRequestAccess(
    new Request("https://wrapper-demo.amdl.dev/m3u8?adamId=1", {
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-site",
      },
    }),
    env,
  );
  assert.deepEqual(crossOriginMount, { ok: true, origin: "https://demo.amdl.dev" });
});
