import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { NativeEngineLike, NativeWrapperResponse } from "../src/native-engine.ts";
import { PREFETCH_KEY_URI } from "../src/policy.ts";
import type {
  AnalyticsEngineDataPoint,
  CacheLike,
  NativeAccountView,
  SqlStorageLike,
  WorkerEnv,
} from "../src/types.ts";
import { handleInternalFetch } from "../src/worker.ts";

function makeMemoryCache(): CacheLike & { map: Map<string, Response> } {
  const map = new Map<string, Response>();
  return {
    map,
    async match(request: Request) {
      const hit = map.get(request.url);
      return hit ? hit.clone() : undefined;
    },
    async put(request: Request, response: Response) {
      map.set(request.url, response.clone());
    },
  };
}

function setup(opts: {
  env?: WorkerEnv;
  execute?: (routeKind: string, upstreamPath: string) => Promise<NativeWrapperResponse>;
} = {}) {
  const db = new DatabaseSync(":memory:");
  const sql: SqlStorageLike = {
    exec(query, ...args) {
      const stmt = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(query)) return stmt.all(...(args as never[]));
      stmt.run(...(args as never[]));
      return [];
    },
  };

  const accounts: NativeAccountView[] = [
    {
      id: "acc-jp-1",
      username: "jp@example.com",
      region: "jp",
      dsid: "2001",
      storefront: "143462-9,29",
      isDefault: true,
      hasAmpToken: true,
      guid: "guid-jp-1",
      subscription: { status: "Enabled", isSubscribed: true, isActive: true },
    },
  ];
  const nativeEngine: NativeEngineLike = {
    listAccounts: async () => accounts,
    loginAccount: async () => ({ ok: false, status: 400, msg: "unused" }),
    importAccount: async () => ({ ok: false, status: 400, msg: "unused" }),
    exportAccount: async () => {
      throw new Error("unused");
    },
    removeAccount: async () => accounts,
    setDefaultAccount: async () => accounts,
    checkAccount: async () => ({ valid: true, subscription: accounts[0]!.subscription }),
    listDeviceSlots: async () => ({ slots: [] }) as never,
    removeDeviceSlot: async () => ({ slots: [] }) as never,
    executeWrapperRequest: async (routeKind, upstreamPath): Promise<NativeWrapperResponse> => {
      if (opts.execute) return opts.execute(routeKind, upstreamPath);
      if (routeKind === "lyrics") {
        return {
          status: 200,
          bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: { lyrics: "<tt/>" } }),
          contentType: "application/json; charset=utf-8",
          keyFormat: "",
        };
      }
      return {
        status: 200,
        bodyText: JSON.stringify({
          code: 0,
          msg: "SUCCESS",
          data: {
            key: Buffer.alloc(16, 0x11).toString("base64"),
            iv: Buffer.alloc(16, 0x22).toString("base64"),
            path: upstreamPath,
          },
        }),
        contentType: "application/json; charset=utf-8",
        keyFormat: "aes128cbc",
      };
    },
  };

  const points: AnalyticsEngineDataPoint[] = [];
  const cache = makeMemoryCache();
  let coordinator!: HiroManagerCoordinator;
  const env: WorkerEnv = {
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
    DEMO_SESSION_REQUIRED: "true",
    PUBLIC_API_HOSTS: "hm.amdl.dev",
    IP_PER_DAY: "1",
    IP_TOTAL_PER_DAY: "1",
    AUTO_BAN_429_THRESHOLD: "1",
    AUTO_BAN_BURST_429_THRESHOLD: "1",
    HIRO_AE: {
      writeDataPoint: (p) => {
        if (p) points.push(p);
      },
    },
    HIRO_MANAGER: {
      idFromName: (name) => name,
      get: () => ({
        async fetch(input, init) {
          return coordinator.handle(new Request(input, init));
        },
      }),
    },
    ...opts.env,
  };
  coordinator = new HiroManagerCoordinator(env, { sql, nativeEngine });
  return { env, coordinator, points, cache };
}

test("LyjwpageInternal only allows GET /key (audio aes128cbc) and GET /lyrics without auth/origin/session", async () => {
  const { env, points, cache } = setup();

  const keyRes = await handleInternalFetch(
    new Request("https://hiro-manager.internal/key?adamId=1001&uri=skd://itunes.apple.com/P1/s1/e1&region=jp", {
      headers: { "x-hiro-client-ip": "203.0.113.10" },
    }),
    env,
    null,
    { clientName: "lyjwpage" },
    { cache },
  );
  assert.equal(keyRes.status, 200);
  assert.equal(keyRes.headers.get("x-relay-key-format"), "aes128cbc");
  const keyBody = (await keyRes.json()) as { code: number; data: { key: string; iv: string } };
  assert.equal(keyBody.code, 0);
  assert.ok(keyBody.data.key);

  const lyricsRes = await handleInternalFetch(
    new Request("https://hiro-manager.internal/lyrics?adamId=1001&syllable=1&region=jp", {
      headers: { "x-hiro-client-ip": "203.0.113.10" },
    }),
    env,
    null,
    { clientName: "lyjwpage" },
    { cache },
  );
  assert.equal(lyricsRes.status, 200);

  const prefetchRes = await handleInternalFetch(
    new Request(
      `https://hiro-manager.internal/key?adamId=0&uri=${encodeURIComponent(PREFETCH_KEY_URI)}&format=aes128cbc`,
      { headers: { "x-hiro-client-ip": "203.0.113.10" } },
    ),
    env,
    null,
    { clientName: "lyjwpage" },
    { cache },
  );
  assert.equal(prefetchRes.status, 200);

  for (const [path, method, expectedStatus] of [
    ["/status", "GET", 404],
    ["/m3u8?adamId=1001", "GET", 404],
    ["/classic?adamId=1001", "GET", 404],
    ["/webplayback?adamId=1001", "GET", 404],
    ["/license", "POST", 405],
    ["/admin", "GET", 404],
    ["/_admin/overview", "GET", 404],
    ["/_session", "GET", 404],
    ["/key?adamId=1001&uri=skd://itunes.apple.com/P1/s1/e1&kind=mv", "GET", 404],
    ["/key?adamId=1001&uri=skd://itunes.apple.com/P1/s1/e1&format=x86", "GET", 400],
    ["/key?adamId=1001&uri=skd://itunes.apple.com/P1/s1/e1", "POST", 405],
  ] as const) {
    const res = await handleInternalFetch(
      new Request(`https://hiro-manager.internal${path}`, {
        method,
        headers: { "x-hiro-client-ip": "203.0.113.10" },
      }),
      env,
      null,
      { clientName: "lyjwpage" },
      { cache },
    );
    assert.equal(res.status, expectedStatus, `expected ${expectedStatus} for ${method} ${path}, got ${res.status}`);
  }

  const okPoints = points.filter((p) => p.blobs?.[2] === "ok");
  assert.ok(okPoints.length >= 3);
  for (const p of okPoints) {
    assert.equal(p.blobs?.[9], "internal");
    assert.equal(p.blobs?.[11], "service-binding");
    assert.equal(p.blobs?.[12], "lyjwpage");
  }
});

test("LyjwpageInternal enforces per-IP concurrency=2, ignores daily limits, never auto-bans, and respects global caps", async () => {
  const gates: Array<() => void> = [];
  let inFlight = 0;
  const { env, coordinator, cache } = setup({
    env: {
      INTERNAL_IP_CONCURRENCY: "2",
      GLOBAL_CONCURRENCY: "3",
      IP_PER_DAY: "1",
      IP_TOTAL_PER_DAY: "1",
    },
    execute: async (_routeKind, upstreamPath) => {
      inFlight += 1;
      await new Promise<void>((resolve) => gates.push(resolve));
      inFlight -= 1;
      return {
        status: 200,
        bodyText: JSON.stringify({
          code: 0,
          msg: "SUCCESS",
          data: {
            key: Buffer.alloc(16, 0x33).toString("base64"),
            iv: Buffer.alloc(16, 0x44).toString("base64"),
            path: upstreamPath,
          },
        }),
        contentType: "application/json; charset=utf-8",
        keyFormat: "aes128cbc",
      };
    },
  });

  const fire = (adamId: string, ip: string) =>
    handleInternalFetch(
      new Request(`https://hiro-manager.internal/key?adamId=${adamId}&uri=skd://itunes.apple.com/P${adamId}/s1/e1`, {
        headers: { "x-hiro-client-ip": ip },
      }),
      env,
      null,
      { clientName: "lyjwpage" },
      { cache },
    );

  // Two concurrent origin misses from same IPv6 /48 subnet succeed; third fails fast with 429 internal-ip-concurrency.
  const p1 = fire("101", "2001:db8:ab:1::1");
  const p2 = fire("102", "2001:db8:ab:2::2");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(inFlight, 2);

  const p3 = await fire("103", "2001:db8:ab:3::3");
  assert.equal(p3.status, 429);
  assert.equal(p3.headers.get("x-relay-limit-kind"), "internal-ip-concurrency");

  // A different IP can still take the 3rd global slot (global concurrency = 3).
  const pOther = fire("104", "198.51.100.7");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(inFlight, 3);

  // Releasing all in-flight requests completes cleanly.
  while (gates.length > 0) gates.shift()!();
  const [r1, r2, rOther] = await Promise.all([p1, p2, pOther]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(rOther.status, 200);

  // Edge L1 cache hit does not hit origin or daily limit; further unique requests also bypass IP_PER_DAY=1.
  const cachedHit = await fire("101", "2001:db8:ab:1::1");
  assert.equal(cachedHit.status, 200);
  assert.equal(cachedHit.headers.get("x-relay-cache"), "EDGE-HIT");

  // Next unique request from the same IP (which got 429 earlier) succeeds: no daily cap & no auto-ban.
  const p4 = fire("105", "2001:db8:ab:1::1");
  await new Promise((r) => setTimeout(r, 20));
  while (gates.length > 0) gates.shift()!();
  const r4 = await p4;
  assert.equal(r4.status, 200);

  // Telemetry isolates internal traffic from demo & public profiles.
  const summary = coordinator.telemetry.query("1h", Date.now());
  assert.equal(summary.profiles.demo, 0);
  assert.equal(summary.profiles.public, 0);
  assert.ok(summary.profiles.internal >= 4);
  assert.equal(coordinator.tgStore.getBan("2001:db8:ab::/48"), null);
});
