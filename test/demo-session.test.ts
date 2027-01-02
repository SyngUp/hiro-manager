import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { renderAdminHtml } from "../src/admin-ui.ts";
import { RuntimeConfigStore, resolveEffectiveConfig } from "../src/do-store.ts";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { NativeEngineLike, NativeWrapperResponse } from "../src/native-engine.ts";
import type { AnalyticsEngineDataPoint, NativeAccountView, SqlStorageLike, WorkerEnv } from "../src/types.ts";
import { handleFetch, type HandleFetchDeps } from "../src/worker.ts";

const origin = "https://demo.amdl.dev";
const ip = "2001:db8:ab:1234::123";
const browser = { "sec-fetch-site": "same-origin", "cf-connecting-ip": ip };
const success = { success: true, hostname: "demo.amdl.dev", action: "demo-wrapper" };

function makeStubNativeEngine(): NativeEngineLike {
  const accounts: NativeAccountView[] = [
    {
      id: "acc-us-1",
      username: "us@example.com",
      region: "us",
      dsid: "1001",
      storefront: "143441-1,31",
      isDefault: true,
      hasAmpToken: true,
      guid: "guid-us-1",
      subscription: { status: "Enabled", isSubscribed: true, isActive: true },
    },
  ];
  return {
    listAccounts: async () => accounts,
    loginAccount: async () => ({ ok: false, status: 400, msg: "unused" }),
    importAccount: async () => ({ ok: false, status: 400, msg: "unused" }),
    exportAccount: async () => { throw new Error("unused"); },
    removeAccount: async () => accounts,
    setDefaultAccount: async () => accounts,
    checkAccount: async () => ({ valid: true, subscription: accounts[0]!.subscription }),
    listDeviceSlots: async () => ({ slots: [] }) as never,
    removeDeviceSlot: async () => ({ slots: [] }) as never,
    executeWrapperRequest: async (_routeKind, upstreamPath): Promise<NativeWrapperResponse> => ({
      status: 200,
      bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: { path: upstreamPath } }),
      contentType: "application/json; charset=utf-8",
      keyFormat: "aes128cbc",
    }),
  };
}

function setup(extra: WorkerEnv = {}) {
  const db = new DatabaseSync(":memory:");
  const sql: SqlStorageLike = {
    exec(query, ...args) {
      const stmt = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(query)) return stmt.all(...args as never[]);
      stmt.run(...args as never[]);
      return [];
    },
  };
  let now = Math.floor(Date.now() / 1000);
  let policyAvailable = true;
  let siteverifyCalls = 0;
  let redirectMode: RequestRedirect | undefined;
  let siteverify = () => Response.json(success);
  const calls: string[] = [];
  const points: AnalyticsEngineDataPoint[] = [];
  const responses = new Map<string, Response>();
  const env: WorkerEnv = {
    ALLOWED_ORIGINS: origin + ",https://other.example",
    MOUNT_PREFIX: "/wrapper",
    PUBLIC_API_HOSTS: "hm.amdl.dev",
    ADMIN_PASSWORD: "admin-example",
    DEMO_SESSION_REQUIRED: "true",
    DEMO_SESSION_SECRET: "session-example",
    DEMO_TURNSTILE_SECRET: "siteverify-example",
    HIRO_AE: { writeDataPoint: (p) => { if (p) points.push(p); } },
    HIRO_MANAGER: {
      idFromName: (name) => name,
      get: () => ({
        async fetch(input, init) {
          const req = new Request(input, init);
          const path = new URL(req.url).pathname;
          calls.push(path);
          if (path === "/meta" && !policyAvailable) return new Response(null, { status: 503 });
          return coordinator.handle(req);
        },
      }),
    },
    ...extra,
  };
  const deps: HandleFetchDeps = {
    now: () => now * 1000,
    fetchImpl: async (_input, init) => {
      redirectMode = init?.redirect;
      siteverifyCalls++;
      return siteverify();
    },
    cache: {
      async match(req) { return responses.get(req.url)?.clone(); },
      async put(req, res) { responses.set(req.url, res.clone()); },
    },
  };
  const coordinator = new HiroManagerCoordinator(env, {
    sql,
    nativeEngine: makeStubNativeEngine(),
    now: deps.now,
  });
  const send = (path: string, headers: Record<string, string> = {}, body?: string, method = body === undefined ? "GET" : "POST") =>
    handleFetch(new Request(origin + env.MOUNT_PREFIX + path, { method, headers: { ...browser, ...headers }, body }), env, null, deps);
  const mint = (dpopJwk?: unknown, headers?: Record<string, string>) =>
    send("/_session", { origin, ...headers }, JSON.stringify({ turnstileToken: "token", dpopJwk }));
  const admin = (path: string, body?: unknown) =>
    send("/_admin/" + path, { authorization: "Bearer " + env.ADMIN_PASSWORD }, JSON.stringify(body));
  return {
    sql, calls, points, responses, env, deps, send, mint, admin,
    now: () => now, advance: (sec: number) => { now += sec; },
    setVerify: (fn: typeof siteverify) => { siteverify = fn; },
    verifyCount: () => siteverifyCalls, redirectMode: () => redirectMode,
    failPolicy: () => { policyAvailable = false; },
  };
}

function cookieOf(res: Response): string {
  assert.equal(res.status, 200);
  const cookie = res.headers.get("set-cookie");
  assert.ok(cookie);
  return cookie.split(";")[0]!;
}

async function signer() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })),
  );
  const jkt = Buffer.from(digest).toString("base64url");
  async function sign(ts: number, nonce: string, path = "/wrapper/m3u8?adamId=1", method = "GET") {
    const input = new TextEncoder().encode(`v1\n${method}\n${path}\n${ts}\n${nonce}`);
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, input);
    return `v1.${ts}.${nonce}.${Buffer.from(sig).toString("base64url")}`;
  }
  return { jwk, jkt, sign };
}

test("mint enforces origin even with origin policy off, checks Turnstile result and handles outages", async () => {
  const h = setup({ ENFORCE_ORIGIN: "false", MOUNT_PREFIX: "" });
  for (const headers of [{ origin: "" }, { origin: "https://unlisted.example" }, { "sec-fetch-site": "same-site" }] as Record<string, string>[]) {
    assert.equal((await h.mint(undefined, headers)).status, 403);
  }
  assert.equal((await h.send("/_session", { origin }, "{")).status, 400);
  assert.equal((await h.send("/_session", { origin }, JSON.stringify({ turnstileToken: "" }))).status, 400);
  assert.equal(h.verifyCount(), 0);
  for (const patch of [{ success: false }, { action: "other" }, { hostname: "other.invalid" }]) {
    h.setVerify(() => Response.json({ ...success, ...patch }));
    assert.equal((await h.mint()).status, 403);
  }
  h.setVerify(() => new Response(null, { status: 302, headers: { location: "https://other.invalid" } }));
  assert.equal((await h.mint()).status, 503);
  assert.equal(h.redirectMode(), "manual");
  h.setVerify(() => { throw new Error("offline"); });
  assert.equal((await h.mint()).status, 503);
  h.setVerify(() => Response.json({ ...success, action: "" }));
  const minted = await h.mint();
  assert.match(minted.headers.get("set-cookie")!, /Path=\/;/);
  assert.equal(minted.headers.get("cache-control"), "no-store");
  assert.equal((await h.send("/status", { cookie: cookieOf(minted) })).status, 200);
  for (const missing of ["DEMO_SESSION_SECRET", "DEMO_TURNSTILE_SECRET"]) {
    const unconfigured = setup({ [missing]: "" });
    assert.equal((await unconfigured.mint()).status, 503);
    assert.equal(unconfigured.verifyCount(), 0);
  }
});

test("an explicit null dpopJwk mints an unbound session just like an omitted key", async () => {
  const h = setup();
  const minted = await h.mint(null);
  const cookie = cookieOf(minted);
  assert.equal((await minted.json() as { dpopBound: boolean }).dpopBound, false);
  assert.equal((await h.send("/status", { cookie })).status, 200);
});

test("invalid JWKs are rejected before consuming Turnstile, including private keys and off-curve coordinates", async () => {
  const h = setup();
  const { jwk } = await signer();
  for (const key of [{}, { ...jwk, d: "" }, { ...jwk, kty: "RSA" }, { ...jwk, crv: "P-384" },
    { ...jwk, x: "!" }, { ...jwk, y: "a" }, { ...jwk, x: "A".repeat(43), y: "A".repeat(43) }]) {
    assert.equal((await h.mint(key)).status, 400);
  }
  assert.equal(h.verifyCount(), 0);
});

test("mint throttling shares the IPv6 /48 window and never feeds auto-ban", async () => {
  const h = setup({ AUTO_BAN_429_THRESHOLD: "1", AUTO_BAN_BURST_429_THRESHOLD: "1" });
  for (let i = 0; i < 10; i++) assert.equal((await h.mint()).status, 200);
  const limited = await h.mint(undefined, { "cf-connecting-ip": "2001:db8:ab:ffff::2" });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.equal(h.verifyCount(), 10);
  assert.equal((await h.mint(undefined, { "cf-connecting-ip": "2001:db8:cd::1" })).status, 200);
  h.advance(60);
  assert.equal((await h.mint()).status, 200);
  assert.ok(!h.calls.includes("/bans/auto"));
});

test("rejected Demo HTML navigations redirect to the public API while the root still opens admin", async () => {
  const publicApiUrl = "https://hm.amdl.dev";
  const h = setup({ PUBLIC_API_BASE_URL: publicApiUrl });
  const nav = { "sec-fetch-site": "none", "sec-fetch-mode": " Navigate ", accept: "TEXT/HTML, */*" };
  for (const method of ["GET", "HEAD"]) {
    const res = await h.send("/m3u8?adamId=123", nav, undefined, method);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), publicApiUrl);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(h.points.at(-1)?.doubles?.[0], 302);
  }
  const root = await h.send("/?lang=zh", nav);
  assert.equal(root.status, 302);
  assert.equal(root.headers.get("location"), "/wrapper/admin?lang=zh");
  assert.equal((await h.send("/unknown", nav)).status, 403);
  assert.equal((await h.send("/license", nav, "{}")).status, 403);
  assert.equal((await h.send("/status", { ...nav, accept: "application/json" })).status, 403);
  const logs = await (await h.admin("logs?category=edge")).json() as { items: { action: string; status: number }[] };
  assert.equal(logs.items.filter((item) => item.action === "origin-redirect" && item.status === 302).length, 2);
  assert.ok(!h.calls.includes("/relay"));
});

test("AMDL Desktop gets the effective public API URL in a Demo 403 only when configured", async () => {
  const h = setup({ MOUNT_PREFIX: "", PUBLIC_API_HOSTS: "" });
  const probe = { "sec-fetch-site": "", "user-agent": "AMDL/2.8.3 (desktop)", accept: "text/html" };
  const unconfigured = await h.send("/status", probe);
  assert.equal(unconfigured.status, 403);
  assert.ok(!Object.hasOwn(await unconfigured.json() as object, "publicApiUrl"));
  const publicApiUrl = "https://hm.amdl.dev";
  assert.equal((await h.admin("config", { publicApiBaseUrl: publicApiUrl })).status, 200);
  const root = await h.send("/", { ...probe, "sec-fetch-mode": "navigate" });
  assert.equal(root.status, 302);
  assert.equal(root.headers.get("location"), "/admin");
  const res = await h.send("/status", probe);
  assert.equal(res.status, 403);
  const body = await res.json() as { code: number; msg: string; publicApiUrl: string };
  assert.equal(body.code, 403);
  assert.equal(body.publicApiUrl, publicApiUrl);
  assert.ok(body.msg.includes(publicApiUrl));
  assert.equal(h.points.at(-1)?.doubles?.[0], 403);
  assert.ok(!h.calls.includes("/relay"));
});

test("only heavy Demo wrapper APIs require cookies (while /status stays exempt), before parsing or relaying, including HEAD and POST", async () => {
  const h = setup({ AUTO_BAN_429_THRESHOLD: "1", IP_EDGE_QPS: "100" });
  // Read-only /status is exempt from L1 session gating so startup capability probes stay green.
  assert.equal((await h.send("/status")).status, 200);
  assert.equal((await h.send("/status", {}, undefined, "HEAD")).status, 200);
  for (const path of ["/m3u8", "/key", "/lyrics", "/webplayback", "/license", "/classic"]) {
    const denied = await h.send(path, {}, path === "/license" ? "{}" : undefined);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("cache-control"), "no-store");
    assert.equal(denied.headers.get("www-authenticate"), null);
    assert.equal(denied.headers.get("x-demo-auth"), "refresh");
    assert.equal((await denied.json() as { code: number }).code, 401);
  }
  assert.equal((await h.send("/m3u8?adamId=1", {}, undefined, "HEAD")).status, 401);
  assert.equal((await h.send("/m3u8", { origin }, undefined, "OPTIONS")).status, 204);
  for (const [path, status] of [["/", 302], ["/admin", 200], ["/favicon.ico", 200], ["/icon.png", 200],
    ["/_admin/auth/session", 200], ["/_tg/webhook", 405], ["/unknown", 404]] as const) {
    assert.equal((await h.send(path)).status, status);
  }
  const pub = await handleFetch(new Request("https://hm.amdl.dev/status"), h.env, null, h.deps);
  assert.match(pub.headers.get("www-authenticate")!, /Bearer/);
  assert.equal(pub.headers.get("x-demo-auth"), null);
  assert.ok(!h.calls.includes("/bans/auto"));
  const cookie = cookieOf(await h.mint());
  assert.equal((await h.send("/m3u8?adamId=1", { cookie })).status, 200);
});

test("sliding on DO miss stops at the absolute expiry, preserves /48 rotation and leaves shared L1 clean", async () => {
  const h = setup({ DEMO_SESSION_TTL_SECONDS: "90", DEMO_SESSION_MAX_AGE_SECONDS: "120" });
  const minted = await h.mint();
  const cookie = cookieOf(minted);
  const original = await minted.json() as { expiresAt: number; maxExpiresAt: number };
  assert.equal(original.expiresAt, (h.now() + 90) * 1000);
  assert.equal(original.maxExpiresAt, (h.now() + 120) * 1000);
  h.advance(60);
  const miss = await h.send("/m3u8?adamId=1", { cookie, "cf-connecting-ip": "2001:db8:ab:4567::987" });
  const renewed = cookieOf(miss);
  assert.match(miss.headers.get("set-cookie")!, /Max-Age=60;/);
  assert.equal(miss.headers.get("cache-control"), "private, no-store");
  assert.equal(h.responses.size, 1);
  for (const response of h.responses.values()) assert.equal(response.headers.get("set-cookie"), null);
  const other = cookieOf(await h.mint());
  const hit = await h.send("/m3u8?adamId=1", { cookie: other });
  assert.equal(hit.headers.get("x-relay-cache"), "EDGE-HIT");
  assert.equal(hit.headers.get("set-cookie"), null);
  assert.match(hit.headers.get("cache-control")!, /^private, max-age=/);
  const tampered = renewed.replace(/\.(.)/, (_, first) => first === "A" ? ".B" : ".A");
  for (const headers of [{ cookie: tampered }, { cookie: renewed, origin: "https://other.example" },
    { cookie: renewed, "cf-connecting-ip": "2001:db8:ac::123" }] as Record<string, string>[]) {
    assert.equal((await h.send("/m3u8?adamId=1", headers)).status, 401);
  }
  h.advance(59);
  const last = await h.send("/m3u8?adamId=1", { cookie: renewed });
  assert.equal(last.status, 200);
  assert.equal(last.headers.get("set-cookie"), null);
  assert.equal(last.headers.get("cache-control"), "private, max-age=1");
  h.advance(1);
  assert.equal((await h.send("/m3u8?adamId=1", { cookie: renewed })).status, 401);
  assert.equal(h.calls.filter((p) => p === "/relay").length, 1);
});

test("Demo policy overrides persist independently, revoke invalidates warm L1 access and logs the actor", async () => {
  const h = setup({ DEMO_SESSION_REQUIRED: undefined });
  const defaults = resolveEffectiveConfig({}, {});
  assert.equal(defaults.demoSessionRequired, false);
  assert.equal(defaults.demoDpopRequired, false);
  assert.equal(defaults.demoUnverifiedIpPerDay, 0);
  assert.equal(defaults.demoUnverifiedIpTotalPerDay, 0);
  assert.equal(defaults.demoSessionEpoch, 1);
  assert.equal((await h.send("/m3u8?adamId=1")).status, 200);
  const cookie = cookieOf(await h.mint());
  assert.equal((await h.admin("config", { demoSessionRequired: true, demoDpopRequired: false })).status, 200);
  assert.equal((await h.send("/m3u8?adamId=1")).status, 401);
  assert.equal((await h.send("/m3u8?adamId=1", { cookie })).status, 200);
  assert.equal((await h.send("/_admin/demo-sessions/revoke", {}, "{}")).status, 401);
  assert.equal((await h.send("/m3u8?adamId=1", { cookie })).status, 200);
  const res = await h.admin("demo-sessions/revoke", {});
  const revoked = await res.json() as {
    demoSessionEpoch: number;
    overview: { access: Record<string, unknown>; overrides: Record<string, unknown> };
  };
  assert.equal(revoked.demoSessionEpoch, 2);
  for (const item of [revoked.overview.access, revoked.overview.overrides]) {
    assert.equal(item.demoSessionRequired, true);
    assert.equal(item.demoDpopRequired, false);
    assert.equal(item.demoSessionEpoch, 2);
  }
  const persisted = new RuntimeConfigStore(h.sql).load();
  assert.equal(persisted.demoSessionEpoch, 2);
  assert.equal(persisted.demoSessionRequired, true);
  assert.equal(persisted.demoDpopRequired, false);
  assert.equal((await h.send("/m3u8?adamId=1", { cookie })).status, 401);
  assert.equal((await h.admin("config", { demoSessionEpoch: 1 })).status, 400);
  const next = cookieOf(await h.mint());
  assert.equal((await h.send("/m3u8?adamId=1", { cookie: next })).headers.get("x-relay-cache"), "EDGE-HIT");
  const logs = await (await h.admin("logs?category=admin")).json() as { items: { action: string; detail: { actor: string } }[] };
  assert.ok(logs.items.some((item) => item.action === "admin.demo-sessions.revoke" && item.detail.actor === "bearer:admin"));
  h.advance(11);
  h.failPolicy();
  assert.equal((await h.send("/m3u8?adamId=1", { cookie })).status, 503);
  assert.equal((await h.send("/m3u8?adamId=1")).status, 503);
  assert.equal((await h.admin("config", { demoSessionRequired: null, demoDpopRequired: null })).status, 200);
  const reset = new RuntimeConfigStore(h.sql).load();
  assert.equal(reset.demoSessionRequired, null);
  assert.equal(reset.demoDpopRequired, null);
  assert.equal(reset.demoSessionEpoch, 2);
});

test("DPoP shadow state reaches WAE and both relay and edge logs without exposing proofs", async () => {
  const h = setup();
  const key = await signer();
  const cookie = cookieOf(await h.mint(key.jwk));
  const proof = await key.sign(h.now(), "shadow");
  for (const value of ["", "malformed", proof, proof]) {
    const res = await h.send("/m3u8?adamId=1", { cookie, "x-demo-proof": value });
    assert.equal(res.status, 200);
  }
  assert.equal(h.points[0]?.blobs?.[0], "session");
  assert.equal(h.points[0]?.blobs?.[2], "ok");
  assert.deepEqual(
    h.points.filter((point) => point.blobs?.[0] === "m3u8").map((point) => point.blobs?.[13]),
    ["missing", "invalid", "valid", "invalid"],
  );
  const log = await (await h.admin("logs")).json() as { items: { category: string; detail: { dpopState: string } }[] };
  assert.ok(log.items.some((r) => r.category === "relay" && r.detail.dpopState === "missing"));
  assert.ok(log.items.some((r) => r.category === "edge" && r.detail.dpopState === "valid"));
  assert.ok(!JSON.stringify(log).includes(proof) && !JSON.stringify(log).includes(cookie));
});

test("DPoP signs the complete mounted URL and method, is single-use even concurrently, and scopes nonces to sid", async () => {
  const h = setup({ DEMO_DPOP_REQUIRED: "true" });
  const key = await signer();
  const cookie = cookieOf(await h.mint(key.jwk));
  const path = "/m3u8?adamId=1&ignored=" + "a".repeat(550) + "&b=%2f";
  const proof = await key.sign(h.now(), "exact", "/wrapper" + path);
  const headers = { cookie, "x-demo-proof": proof };
  assert.equal((await h.send(path, { ...headers, cookie: cookieOf(await h.mint()) })).status, 401);
  assert.equal((await h.send(path + "a", headers)).status, 401);
  assert.equal((await h.send(path, headers, undefined, "HEAD")).status, 401);
  assert.ok(!h.calls.includes("/relay"));
  const concurrent = await Promise.all([h.send(path, headers), h.send(path, headers)]);
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 401]);
  assert.equal((await h.send(path, headers)).status, 401);
  assert.equal((await h.send(path, { ...headers, cookie: cookieOf(await h.mint(key.jwk)) })).status, 200);
  const future = await key.sign(h.now() + 60, "ahead");
  const past = await key.sign(h.now() - 60, "behind");
  assert.equal((await h.send("/m3u8?adamId=1", { cookie, "x-demo-proof": future })).status, 200);
  assert.equal((await h.send("/m3u8?adamId=1", { cookie, "x-demo-proof": past })).status, 200);
  h.advance(120);
  assert.equal((await h.send("/m3u8?adamId=1", { cookie, "x-demo-proof": future })).status, 401);
});

test("mounted admin login and logout use the single canonical cookie at the mount path", async () => {
  const h = setup();
  const login = await h.send("/_admin/auth/login", { origin }, JSON.stringify({ password: h.env.ADMIN_PASSWORD }));
  const cookie = cookieOf(login);
  assert.match(cookie, /^hiro_manager_admin=/);
  assert.match(login.headers.get("set-cookie")!, /Path=\/wrapper;/);
  assert.equal((await h.send("/_admin/overview", { cookie })).status, 200);
  const logout = await h.send("/_admin/auth/logout", { cookie }, "{}");
  const cleared = logout.headers.getSetCookie();
  assert.equal(cleared.length, 1);
  assert.match(cleared[0]!, /^hiro_manager_admin=; Path=\/wrapper;.*Max-Age=0/);
});

test("a late /meta response cannot authorize a session after concurrent revocation", async () => {
  const h = setup();
  const cookie = cookieOf(await h.mint());
  h.advance(11);
  const ns = h.env.HIRO_MANAGER!;
  const stub = ns.get("demo");
  let pending = true;
  let captured!: () => void;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { captured = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  ns.get = () => ({
    async fetch(input, init) {
      const delayed = pending && new URL(String(input)).pathname === "/meta";
      if (delayed) pending = false;
      const res = await stub.fetch(input, init);
      if (delayed) {
        captured();
        await gate;
      }
      return res;
    },
  });
  const slow = h.send("/m3u8?adamId=1", { cookie });
  await ready;
  const revoke = await h.admin("demo-sessions/revoke", {});
  release();
  assert.equal(revoke.status, 200);
  assert.equal((await slow).status, 401);
  assert.ok(!h.calls.includes("/relay"));
});

test("GET /_session inspects active session cookie and key binding at edge without DO calls", async () => {
  const h = setup();
  const key = await signer();
  const otherKey = await signer();

  // Unauthenticated same-origin probe -> active: false
  const before = await h.send("/_session");
  assert.equal(before.status, 200);
  assert.equal(before.headers.get("cache-control"), "no-store");
  const beforeBody = await before.json() as Record<string, unknown>;
  assert.equal(beforeBody.ok, true);
  assert.equal(beforeBody.active, false);

  // Non-same-origin probe -> 403; Public API host -> 404
  const crossSite = await handleFetch(
    new Request(origin + "/wrapper/_session", { headers: { "cf-connecting-ip": ip } }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(crossSite.status, 403);
  const pub = await handleFetch(new Request("https://hm.amdl.dev/_session"), h.env, null, h.deps);
  assert.equal(pub.status, 404);

  // After mint with DPoP JWK -> matching jkt reports active: true, mismatched jkt reports active: false
  const cookie = cookieOf(await h.mint(key.jwk));
  const activeRes = await h.send(`/_session?jkt=${encodeURIComponent(key.jkt)}`, { cookie });
  assert.equal(activeRes.status, 200);
  const activeBody = await activeRes.json() as Record<string, unknown>;
  assert.equal(activeBody.active, true);
  assert.equal(activeBody.dpopBound, true);
  assert.ok((activeBody.refreshAfterMs as number) > 0);

  const mismatchRes = await h.send(`/_session?jkt=${encodeURIComponent(otherKey.jkt)}`, { cookie });
  assert.equal(mismatchRes.status, 200);
  assert.equal((await mismatchRes.json() as { active: boolean }).active, false);

  // Wrong IP or expired -> active: false
  const wrongIp = await h.send("/_session", { cookie, "cf-connecting-ip": "2001:db8:ac::999" });
  assert.equal((await wrongIp.json() as { active: boolean }).active, false);
  assert.ok(!h.calls.includes("/relay"));
});

test("unverified Demo grace quota allows small miss/total trial, returns 401 refresh on exhaustion without auto-ban, and unlocks full quota after verification", async () => {
  const h = setup({
    DEMO_SESSION_REQUIRED: "true",
    DEMO_DPOP_REQUIRED: "false",
    DEMO_UNVERIFIED_IP_PER_DAY: "2",
    DEMO_UNVERIFIED_IP_TOTAL_PER_DAY: "5",
    AUTO_BAN_429_THRESHOLD: "1",
  });

  // 2 unverified cache misses succeed under demo-unverified tier
  assert.equal((await h.send("/m3u8?adamId=101")).status, 200);
  assert.equal((await h.send("/m3u8?adamId=102")).status, 200);

  // 3rd unverified miss exceeds 2-miss grace -> 401 X-Demo-Auth: refresh (NOT 429, no auto-ban)
  const missBlocked = await h.send("/m3u8?adamId=103");
  assert.equal(missBlocked.status, 401);
  assert.equal(missBlocked.headers.get("x-demo-auth"), "refresh");
  assert.ok(!h.calls.includes("/bans/auto"));

  // Subsequent unverified miss is blocked right at Edge (zero extra /relay calls)
  const relayBefore = h.calls.filter((p) => p === "/relay").length;
  const edgeBlocked = await h.send("/m3u8?adamId=104");
  assert.equal(edgeBlocked.status, 401);
  assert.equal(edgeBlocked.headers.get("x-demo-auth"), "refresh");
  assert.equal(h.calls.filter((p) => p === "/relay").length, relayBefore);

  // L1 cache hits on already-cached tracks still work up to total grace (5), then return 401 refresh
  assert.equal((await h.send("/m3u8?adamId=101")).status, 200); // total 3
  assert.equal((await h.send("/m3u8?adamId=101")).status, 200); // total 4
  assert.equal((await h.send("/m3u8?adamId=101")).status, 200); // total 5
  const totalBlocked = await h.send("/m3u8?adamId=101");        // total 6 > 5 -> 401 at Edge
  assert.equal(totalBlocked.status, 401);
  assert.equal(totalBlocked.headers.get("x-demo-auth"), "refresh");

  // Once the same IP completes Turnstile verification, full 500/2500 Demo quota unlocks immediately
  const key = await signer();
  const cookie = cookieOf(await h.mint(key.jwk));
  const verified = await h.send("/m3u8?adamId=103", { cookie });
  assert.equal(verified.status, 200);

  // Valid cookie with missing/bad proof under DPoP enforcement must NOT downgrade to unverified grace
  assert.equal((await h.admin("config", { demoDpopRequired: true })).status, 200);
  const badDpop = await h.send("/m3u8?adamId=105", { cookie, "cf-connecting-ip": ip });
  assert.equal(badDpop.status, 401);
  assert.equal(badDpop.headers.get("x-demo-auth"), "refresh");

  // Setting unverified grace to 0 via /admin/config switches another IP straight to strict 401
  assert.equal((await h.admin("config", { demoDpopRequired: false, demoUnverifiedIpPerDay: 0, demoUnverifiedIpTotalPerDay: 0 })).status, 200);
  const strict = await h.send("/m3u8?adamId=201", { "cf-connecting-ip": "203.0.113.77" });
  assert.equal(strict.status, 401);
  assert.equal(strict.headers.get("x-demo-auth"), "refresh");
});

test("POST /_session mint events and Edge 401 rejections are logged cleanly with throttling and zero secret leaks, while GET /_session stays quiet", async () => {
  const h = setup({
    DEMO_SESSION_REQUIRED: "true",
    DEMO_DPOP_REQUIRED: "false",
    DEMO_UNVERIFIED_IP_PER_DAY: "1",
    DEMO_UNVERIFIED_IP_TOTAL_PER_DAY: "2",
  });
  const key = await signer();
  const secretToken = "turnstile-raw-secret-token-should-never-appear-in-logs";

  // 1. GET /_session probe stays unlogged to avoid log noise
  assert.equal((await h.send("/_session")).status, 200);
  const afterProbe = await (await h.admin("logs?category=edge")).json() as { items: Array<{ action: string }> };
  assert.equal(afterProbe.items.length, 0);

  // 2. POST /_session failure logs Turnstile error codes & throttles repeats without leaking raw token
  h.setVerify(() => Response.json({ success: false, hostname: "demo.amdl.dev", "error-codes": ["timeout-or-duplicate"] }));
  assert.equal((await h.send("/_session", { origin }, JSON.stringify({ turnstileToken: secretToken }))).status, 403);
  assert.equal((await h.send("/_session", { origin }, JSON.stringify({ turnstileToken: secretToken }))).status, 403);
  h.advance(61);
  assert.equal((await h.send("/_session", { origin }, JSON.stringify({ turnstileToken: secretToken }))).status, 403);

  // 3. POST /_session success (DPoP bound & unbound) logs immediately + writes WAE session point
  h.setVerify(() => Response.json(success));
  const boundRes = await h.send("/_session", { origin }, JSON.stringify({ turnstileToken: secretToken, dpopJwk: key.jwk }));
  const boundCookie = cookieOf(boundRes);
  const unboundRes = await h.send("/_session", { origin }, JSON.stringify({ turnstileToken: secretToken }));
  const unboundCookie = cookieOf(unboundRes);

  // 4. Unverified grace exhaustion at Edge writes throttled edge demo-auth 401 log
  const graceIp = "203.0.113.55";
  assert.equal((await h.send("/m3u8?adamId=301", { "cf-connecting-ip": graceIp })).status, 200); // miss 1
  assert.equal((await h.send("/m3u8?adamId=302", { "cf-connecting-ip": graceIp })).status, 401); // DO miss exhausted -> marks Edge block
  assert.equal((await h.send("/m3u8?adamId=303", { "cf-connecting-ip": graceIp })).status, 401); // Edge miss blocked (logged)
  assert.equal((await h.send("/m3u8?adamId=304", { "cf-connecting-ip": graceIp })).status, 401); // Edge miss blocked (suppressed within 60s)

  // 5. DPoP clock-skew 401 at Edge logs demo-auth reason without leaking raw proof or cookie
  assert.equal((await h.admin("config", { demoDpopRequired: true })).status, 200);
  const skewedProof = await key.sign(h.now() + 180, "skewed", "/wrapper/m3u8?adamId=305");
  const skewRes = await h.send("/m3u8?adamId=305", { cookie: boundCookie, "x-demo-proof": skewedProof });
  assert.equal(skewRes.status, 401);
  assert.equal(skewRes.headers.get("x-demo-auth"), "dpop-clock-skew");

  const logsPayload = await (await h.admin("logs?category=edge&limit=50")).json() as {
    items: Array<{ action: string; status: number; level: string; summary: string; detail: Record<string, unknown> }>;
  };
  const rawJson = JSON.stringify(logsPayload);
  assert.ok(!rawJson.includes(secretToken), "raw Turnstile token must never appear in logs");
  assert.ok(!rawJson.includes(boundCookie), "raw session cookie must never appear in logs");
  assert.ok(!rawJson.includes(unboundCookie), "raw unbound cookie must never appear in logs");
  assert.ok(!rawJson.includes(skewedProof), "raw DPoP proof must never appear in logs");
  assert.ok(!rawJson.includes(h.env.DEMO_SESSION_SECRET!), "session secret must never appear in logs");
  assert.ok(!rawJson.includes(h.env.DEMO_TURNSTILE_SECRET!), "turnstile secret must never appear in logs");

  const mintLogs = logsPayload.items.filter((item) => item.action === "demo-session");
  assert.equal(mintLogs.filter((item) => item.status === 200 && item.detail.dpopBound === true).length, 1);
  assert.equal(mintLogs.filter((item) => item.status === 200 && item.detail.dpopBound === false).length, 1);
  const failedMints = mintLogs.filter((item) => item.status === 403 && item.detail.reason === "turnstile-failed");
  assert.equal(failedMints.length, 2, "2nd failure within 60s should be throttled and reported on the 3rd");
  assert.ok(failedMints.some((item) => item.detail.suppressedCount === 1 && Array.isArray(item.detail.turnstileErrorCodes)));

  const authLogs = logsPayload.items.filter((item) => item.action === "demo-auth");
  assert.equal(
    authLogs.filter((item) => item.status === 401 && item.detail.reason === "demo-unverified-miss").length,
    1,
    "repeat Edge unverified-miss 401 within 60s should throttle to 1 log",
  );
  const skewLog = authLogs.find((item) => item.status === 401 && item.detail.reason === "dpop-clock-skew");
  assert.ok(skewLog);
  assert.equal(skewLog.detail.authKind, "demo-session");
  assert.equal(skewLog.detail.dpopState, "invalid");
  assert.equal(skewLog.detail.clockSkew, true);

  // Verify WAE recorded session mint points and Edge 401 limitKind reasons
  const sessionPoints = h.points.filter((p) => p.blobs?.[0] === "session");
  assert.equal(sessionPoints.filter((p) => p.blobs?.[2] === "ok").length, 2);
  assert.equal(sessionPoints.filter((p) => p.blobs?.[2] === "auth-reject" && p.blobs?.[8] === "turnstile-failed").length, 3);
  assert.ok(h.points.some((p) => p.blobs?.[2] === "auth-reject" && p.blobs?.[8] === "dpop-clock-skew"));

  // Verify Admin UI embeds valid JS with 401 filter option and verification badge helpers
  const html = renderAdminHtml({ adminEnabled: true, authenticated: true, origin });
  assert.match(html, /<option value="401">401 Auth<\/option>/);
  assert.match(html, /function formatLogAuthBadge\(rec\)/);
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch?.[1]);
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
});
