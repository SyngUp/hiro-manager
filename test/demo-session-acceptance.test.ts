import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { renderAdminHtml } from "../src/admin-ui.ts";
import { resolveEffectiveConfig } from "../src/do-store.ts";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { NativeEngineLike, NativeWrapperResponse } from "../src/native-engine.ts";
import type { WrapperRouteKind } from "../src/policy.ts";
import type {
  CacheLike,
  DurableObjectNamespaceLike,
  NativeAccountView,
  SqlStorageLike,
  WorkerEnv,
} from "../src/types.ts";
import { handleFetch, type HandleFetchDeps } from "../src/worker.ts";

const subtle = webcrypto.subtle;

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function createDpopKeyPair() {
  const pair = await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  );
  const jwk = (await subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
  };
}

async function signDpopProof(opts: {
  privateKey: webcrypto.CryptoKey;
  method: string;
  pathWithQuery: string;
  tsSec: number;
  nonce: string;
}): Promise<string> {
  const payload = `v1\n${opts.method.toUpperCase()}\n${opts.pathWithQuery}\n${opts.tsSec}\n${opts.nonce}`;
  const sig = new Uint8Array(
    await subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      opts.privateKey,
      new TextEncoder().encode(payload),
    ),
  );
  return `v1.${opts.tsSec}.${opts.nonce}.${toBase64Url(sig)}`;
}

function makeSql(): SqlStorageLike {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...bindings: unknown[]) {
      const stmt = db.prepare(query);
      const isRead = /^\s*(SELECT|PRAGMA|WITH)\b/i.test(query);
      if (isRead) return stmt.all(...(bindings as never[])) as Array<Record<string, unknown>>;
      stmt.run(...(bindings as never[]));
      return [];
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

function extractCookiePair(setCookie: string | null, name = "amdl_demo_sess"): string {
  assert.ok(setCookie, `expected Set-Cookie header for ${name}`);
  const m = new RegExp(`(?:^|,\\s*)${name}=([^;]+)`).exec(setCookie);
  assert.ok(m, `Set-Cookie missing ${name}=...: ${setCookie}`);
  return `${name}=${m[1]}`;
}

class StubNativeEngine implements NativeEngineLike {
  execCalls = 0;
  private readonly accounts: NativeAccountView[] = [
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

  async listAccounts(): Promise<NativeAccountView[]> {
    return this.accounts;
  }
  async loginAccount() {
    return { ok: false, status: 400, msg: "unused" };
  }
  async importAccount() {
    return { ok: false, status: 400, msg: "unused" };
  }
  async exportAccount(): Promise<never> {
    throw new Error("unused");
  }
  async removeAccount() {
    return this.accounts;
  }
  async setDefaultAccount() {
    return this.accounts;
  }
  async checkAccount() {
    return { valid: true, subscription: this.accounts[0]!.subscription };
  }
  async listDeviceSlots() {
    return { slots: [] } as never;
  }
  async removeDeviceSlot() {
    return { slots: [] } as never;
  }
  async executeWrapperRequest(routeKind: WrapperRouteKind, upstreamPath: string): Promise<NativeWrapperResponse> {
    this.execCalls++;
    if (routeKind === "key" || routeKind === "prefetch-key") {
      return {
        status: 200,
        bodyText: JSON.stringify({
          code: 0,
          msg: "SUCCESS",
          data: {
            arch: "aes128cbc",
            key: "AAECAwQFBgcICQoLDA0ODw",
            iv: "8vLy8vLy8vLy8vLy8vLy8g",
          },
        }),
        contentType: "application/json; charset=utf-8",
        keyFormat: "aes128cbc",
      };
    }
    return {
      status: 200,
      bodyText: JSON.stringify({
        code: 0,
        msg: "SUCCESS",
        data: { adamId: "1720704575", m3u8: `https://aod.itunes.apple.com/${upstreamPath}` },
      }),
      contentType: "application/json; charset=utf-8",
      keyFormat: "",
    };
  }
}

interface DemoHarness {
  env: WorkerEnv;
  deps: HandleFetchDeps & { fetchImpl: typeof globalThis.fetch; now: () => number };
  nativeEngine: StubNativeEngine;
  cache: CacheLike;
  getNow: () => number;
  setNow: (ms: number) => void;
  advanceSec: (sec: number) => void;
  getRelayCalls: () => number;
  siteverifyCalls: Array<{ secret: string; response: string; remoteip: string }>;
  setSiteverifyResult: (result: Record<string, unknown>) => void;
}

function createDemoHarness(extraEnv: Record<string, string> = {}): DemoHarness {
  let nowMs = Date.UTC(2027, 0, 2, 12, 0, 0);
  const sql = makeSql();
  const cache = makeMemoryCache();
  const nativeEngine = new StubNativeEngine();
  let relayCalls = 0;

  let siteverifyResult: Record<string, unknown> = {
    success: true,
    hostname: "demo.amdl.dev",
    action: "demo-wrapper",
  };
  const siteverifyCalls: Array<{ secret: string; response: string; remoteip: string }> = [];

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      const raw = String(init?.body ?? "");
      const ct = new Headers(init?.headers).get("content-type") || "";
      let secret = "";
      let response = "";
      let remoteip = "";
      if (ct.includes("application/json")) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        secret = parsed.secret || "";
        response = parsed.response || "";
        remoteip = parsed.remoteip || "";
      } else {
        const params = new URLSearchParams(raw);
        secret = params.get("secret") || "";
        response = params.get("response") || "";
        remoteip = params.get("remoteip") || "";
      }
      siteverifyCalls.push({ secret, response, remoteip });
      return new Response(JSON.stringify(siteverifyResult), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ ok: false }), { status: 404 });
  }) as typeof globalThis.fetch;

  const baseEnv: Record<string, unknown> = {
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
    MOUNT_PREFIX: "/wrapper",
    PUBLIC_API_HOSTS: "hm.amdl.dev",
    PUBLIC_API_BASE_URL: "https://hm.amdl.dev",
    ADMIN_PASSWORD: "test-admin-password-1234",
    DEMO_SESSION_SECRET: "demo-session-hmac-secret-0123456789abcdef",
    DEMO_TURNSTILE_SECRET: "turnstile-secret-xyz",
    DEMO_SESSION_REQUIRED: "true",
    DEMO_DPOP_REQUIRED: "false",
    DEMO_SESSION_TTL_SECONDS: "3600",
    DEMO_SESSION_MAX_AGE_SECONDS: "21600",
    ...extraEnv,
  };

  let coordinator: HiroManagerCoordinator;
  const doNs: DurableObjectNamespaceLike = {
    idFromName(name: string) {
      return name;
    },
    get() {
      return {
        async fetch(input: RequestInfo | URL, init?: RequestInit) {
          const req = input instanceof Request ? input : new Request(input, init);
          if (new URL(req.url).pathname === "/relay") relayCalls++;
          return coordinator.handle(req);
        },
      };
    },
  };
  baseEnv.HIRO_MANAGER = doNs;
  const env = baseEnv as WorkerEnv;
  coordinator = new HiroManagerCoordinator(env, {
    sql,
    nativeEngine,
    fetchImpl,
    now: () => nowMs,
  });

  return {
    env,
    deps: {
      cache,
      fetchImpl,
      now: () => nowMs,
    } as HandleFetchDeps & { fetchImpl: typeof globalThis.fetch; now: () => number },
    nativeEngine,
    cache,
    getNow: () => nowMs,
    setNow: (ms: number) => {
      nowMs = ms;
    },
    advanceSec: (sec: number) => {
      nowMs += sec * 1000;
    },
    getRelayCalls: () => relayCalls,
    siteverifyCalls,
    setSiteverifyResult: (res: Record<string, unknown>) => {
      siteverifyResult = res;
    },
  };
}

test("L3 defaults lower Demo per-IP daily quotas to 500 miss / 2500 total while preserving TG public defaults", () => {
  const eff = resolveEffectiveConfig({}, {});
  assert.equal(eff.limits.ipPerDay, 500);
  assert.equal(eff.limits.ipTotalPerDay, 2500);
  assert.equal(eff.publicLimits.userPerDay, 2000);
  assert.equal(eff.publicLimits.userTotalPerDay, 10000);

  const cfCfg = readFileSync(new URL("../cloudflare.config.ts", import.meta.url), "utf8");
  assert.match(cfCfg, /IP_PER_DAY\s*\|\|\s*"500"/);
  assert.match(cfCfg, /IP_TOTAL_PER_DAY\s*\|\|\s*"2500"/);
});

test("L1 Turnstile session mint, IP binding, Firefox/Safari UA compatibility, and zero-DO 401 enforcement", async () => {
  const h = createDemoHarness();
  const keyPair = await createDpopKeyPair();

  // 1) Missing session cookie on Demo API -> Edge 401 (zero DO relay calls, X-Demo-Auth: refresh, no Bearer WWW-Authenticate)
  const unauth = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/key?adamId=101&uri=skd://itunes.apple.com/P101/s1/e1", {
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        "sec-fetch-site": "same-origin",
        "user-agent": "AMDL/2.8.3 (js/wasm; browser)",
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers.get("x-demo-auth"), "refresh");
  assert.equal(unauth.headers.get("www-authenticate"), null);
  assert.equal(h.getRelayCalls(), 0);

  // 2) Mint session via POST /wrapper/_session with browser UA + Turnstile token + optional EC P-256 JWK
  const mintRes = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/_session", {
      method: "POST",
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.10",
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      },
      body: JSON.stringify({
        turnstileToken: "cf-turnstile-token-ok",
        dpopJwk: keyPair.publicJwk,
      }),
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(mintRes.status, 200);
  assert.equal(h.siteverifyCalls.length, 1);
  assert.equal(h.siteverifyCalls[0]!.secret, "turnstile-secret-xyz");
  assert.equal(h.siteverifyCalls[0]!.response, "cf-turnstile-token-ok");
  assert.equal(h.siteverifyCalls[0]!.remoteip, "203.0.113.10");

  const setCookie = mintRes.headers.get("set-cookie");
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Secure/i);
  assert.match(setCookie, /SameSite=Strict/i);
  assert.match(setCookie, /Path=\/wrapper(?:;|$)/i);
  const cookie = extractCookiePair(setCookie);

  const mintBody = (await mintRes.json()) as Record<string, unknown>;
  assert.equal(mintBody.ok, true);
  assert.equal(mintBody.dpopBound, true);
  assert.equal(mintBody.dpopRequired, false);
  assert.equal(typeof mintBody.expiresAt, "number");
  assert.equal(typeof mintBody.refreshAfterMs, "number");
  assert.ok((mintBody.refreshAfterMs as number) > 0);

  // 3) Safari/Firefox send AMDL/... User-Agent on Go WASM fetch while mint used Safari UA -> MUST succeed
  const keyRes = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/key?adamId=101&uri=skd://itunes.apple.com/P101/s1/e1", {
      headers: {
        cookie,
        "cf-connecting-ip": "203.0.113.10",
        "sec-fetch-site": "same-origin",
        "user-agent": "AMDL/2.8.3 (js/wasm; browser)",
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(keyRes.status, 200);
  assert.equal(h.getRelayCalls(), 1);
  assert.doesNotMatch(keyRes.headers.get("cache-control") || "", /\bpublic\b/i);

  // 4) Replaying the stolen cookie from a different IP -> Edge 401 (zero extra DO calls)
  const wrongIp = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/key?adamId=101&uri=skd://itunes.apple.com/P101/s1/e1", {
      headers: {
        cookie,
        "cf-connecting-ip": "198.51.100.42",
        "sec-fetch-site": "same-origin",
        "user-agent": "AMDL/2.8.3 (js/wasm; browser)",
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(wrongIp.status, 401);
  assert.equal(wrongIp.headers.get("x-demo-auth"), "refresh");
  assert.equal(h.getRelayCalls(), 1);

  // 5) After TTL expires without sliding -> Edge 401 (zero extra DO calls)
  h.advanceSec(3601);
  const expired = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/key?adamId=101&uri=skd://itunes.apple.com/P101/s1/e1", {
      headers: {
        cookie,
        "cf-connecting-ip": "203.0.113.10",
        "sec-fetch-site": "same-origin",
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(expired.status, 401);
  assert.equal(expired.headers.get("x-demo-auth"), "refresh");
  assert.equal(h.getRelayCalls(), 1);
});

test("L1 sliding renewal refreshes active background playback sessions on L1 cache hits and DO misses", async () => {
  const h = createDemoHarness();

  const mintRes = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/_session", {
      method: "POST",
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.20",
      },
      body: JSON.stringify({ turnstileToken: "tok-slide" }),
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(mintRes.status, 200);
  const initialCookie = extractCookiePair(mintRes.headers.get("set-cookie"));

  // Warm L1 cache right after mint -> no unnecessary Set-Cookie yet.
  const first = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/key?adamId=202&uri=skd://itunes.apple.com/P202/s1/e1", {
      headers: {
        cookie: initialCookie,
        "cf-connecting-ip": "203.0.113.20",
        "sec-fetch-site": "same-origin",
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("set-cookie"), null);

  // Advance 45 minutes (15m remaining <= 60m/3 sliding threshold). Next fetch hits L1 cache and gets refreshed Set-Cookie.
  h.advanceSec(45 * 60);
  const slidHit = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/key?adamId=202&uri=skd://itunes.apple.com/P202/s1/e1", {
      headers: {
        cookie: initialCookie,
        "cf-connecting-ip": "203.0.113.20",
        "sec-fetch-site": "same-origin",
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(slidHit.status, 200);
  assert.equal(slidHit.headers.get("x-relay-cache"), "EDGE-HIT");
  assert.match(slidHit.headers.get("cache-control") || "", /no-store/i);
  const refreshedCookie = extractCookiePair(slidHit.headers.get("set-cookie"));
  assert.notEqual(refreshedCookie, initialCookie);

  // Advance another 30 minutes (75m total > original 60m TTL): refreshed cookie keeps playback alive seamlessly!
  h.advanceSec(30 * 60);
  const continued = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/key?adamId=203&uri=skd://itunes.apple.com/P203/s1/e1", {
      headers: {
        cookie: refreshedCookie,
        "cf-connecting-ip": "203.0.113.20",
        "sec-fetch-site": "same-origin",
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(continued.status, 200);
});

test("L2 DPoP shadow mode allows old/unsigned clients while enforcement toggle verifies signatures and clock skew", async () => {
  const h = createDemoHarness({ DEMO_DPOP_REQUIRED: "false" });
  const keyPair = await createDpopKeyPair();
  const wrongKey = await createDpopKeyPair();

  const mintRes = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/_session", {
      method: "POST",
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.30",
      },
      body: JSON.stringify({
        turnstileToken: "tok-dpop",
        dpopJwk: keyPair.publicJwk,
      }),
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(mintRes.status, 200);
  const cookie = extractCookiePair(mintRes.headers.get("set-cookie"));

  const path = "/wrapper/key?adamId=301&uri=skd://itunes.apple.com/P301/s1/e1";
  const nowSec = Math.floor(h.getNow() / 1000);

  // Shadow mode (demoDpopRequired = false): missing proof and invalid proof both still pass (no breakage before flip).
  const missingShadow = await handleFetch(
    new Request(`https://demo.amdl.dev${path}`, {
      headers: { cookie, "cf-connecting-ip": "203.0.113.30", "sec-fetch-site": "same-origin" },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(missingShadow.status, 200);

  const badShadow = await handleFetch(
    new Request(`https://demo.amdl.dev${path}`, {
      headers: {
        cookie,
        "cf-connecting-ip": "203.0.113.30",
        "sec-fetch-site": "same-origin",
        "x-demo-proof": "v1.123.bad.AAAA",
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(badShadow.status, 200);

  // Enable L2 DPoP enforcement at runtime through /_admin/config (login first).
  const loginRes = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/_admin/auth/login", {
      method: "POST",
      headers: { origin: "https://demo.amdl.dev", "content-type": "application/json" },
      body: JSON.stringify({ password: "test-admin-password-1234" }),
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(loginRes.status, 200);
  const adminCookie = extractCookiePair(loginRes.headers.get("set-cookie"), "hiro_manager_admin");

  const toggleRes = await handleFetch(
    new Request("https://demo.amdl.dev/wrapper/_admin/config", {
      method: "POST",
      headers: { cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ demoDpopRequired: true }),
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(toggleRes.status, 200);
  const toggleBody = (await toggleRes.json()) as { overview?: { access?: Record<string, unknown> } };
  assert.equal(toggleBody.overview?.access?.demoDpopRequired, true);

  // Enforced mode: missing proof -> 401 refresh
  const missingStrict = await handleFetch(
    new Request(`https://demo.amdl.dev${path}`, {
      headers: { cookie, "cf-connecting-ip": "203.0.113.30", "sec-fetch-site": "same-origin" },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(missingStrict.status, 401);
  assert.equal(missingStrict.headers.get("x-demo-auth"), "refresh");

  // Enforced mode: wrong private key -> 401
  const wrongKeyProof = await signDpopProof({
    privateKey: wrongKey.privateKey,
    method: "GET",
    pathWithQuery: path,
    tsSec: nowSec,
    nonce: "nonce-wrong-key",
  });
  const wrongKeyRes = await handleFetch(
    new Request(`https://demo.amdl.dev${path}`, {
      headers: {
        cookie,
        "cf-connecting-ip": "203.0.113.30",
        "sec-fetch-site": "same-origin",
        "x-demo-proof": wrongKeyProof,
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(wrongKeyRes.status, 401);

  // Enforced mode: clock-skewed timestamp (>60s off) -> 401 with X-Demo-Auth: dpop-clock-skew & X-Server-Time
  const skewedProof = await signDpopProof({
    privateKey: keyPair.privateKey,
    method: "GET",
    pathWithQuery: path,
    tsSec: nowSec - 180,
    nonce: "nonce-skewed",
  });
  const skewedRes = await handleFetch(
    new Request(`https://demo.amdl.dev${path}`, {
      headers: {
        cookie,
        "cf-connecting-ip": "203.0.113.30",
        "sec-fetch-site": "same-origin",
        "x-demo-proof": skewedProof,
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(skewedRes.status, 401);
  assert.equal(skewedRes.headers.get("x-demo-auth"), "dpop-clock-skew");
  assert.equal(Number(skewedRes.headers.get("x-server-time")), nowSec);

  // Enforced mode: valid ECDSA P-256 proof -> 200 OK
  const validProof = await signDpopProof({
    privateKey: keyPair.privateKey,
    method: "GET",
    pathWithQuery: path,
    tsSec: nowSec,
    nonce: "nonce-valid-1",
  });
  const validRes = await handleFetch(
    new Request(`https://demo.amdl.dev${path}`, {
      headers: {
        cookie,
        "cf-connecting-ip": "203.0.113.30",
        "sec-fetch-site": "same-origin",
        "x-demo-proof": validProof,
      },
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(validRes.status, 200);
});

test("Public API host (hm.amdl.dev) rejects /_session with 404 and Admin HTML includes valid Demo session toggles", async () => {
  const h = createDemoHarness();
  const pubSession = await handleFetch(
    new Request("https://hm.amdl.dev/_session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ turnstileToken: "x" }),
    }),
    h.env,
    null,
    h.deps,
  );
  assert.equal(pubSession.status, 404);

  const html = renderAdminHtml({
    adminEnabled: true,
    authenticated: true,
    origin: "https://demo.amdl.dev/wrapper",
    basePath: "/wrapper",
  });
  assert.match(html, /demoSessionRequired/i);
  assert.match(html, /demoDpopRequired/i);
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(scriptMatch?.[1]);
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
});
