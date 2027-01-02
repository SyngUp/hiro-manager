import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { renderAdminHtml } from "../src/admin-ui.ts";
import { computeAutoGlobalLimits, resolveEffectiveConfig } from "../src/do-store.ts";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { NativeEngineLike, NativeLoginInput, NativeLoginResult, NativeWrapperResponse } from "../src/native-engine.ts";
import { extractApiKeyFromRequest, parsePublicApiHosts, parseWrapperRoute, resolveAccessProfile, type WrapperRouteKind } from "../src/policy.ts";
import { computeEffectiveUserLimits } from "../src/tg-store.ts";
import type { CacheLike, DurableObjectNamespaceLike, NativeAccountView, SqlStorageLike, WorkerEnv } from "../src/types.ts";
import { handleFetch } from "../src/worker.ts";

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

interface TgCall {
  method: string;
  body: Record<string, unknown>;
}

function makeFakeTelegramFetch(calls: TgCall[]): typeof globalThis.fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const match = /\/bot[^/]+\/([^/?]+)/.exec(url);
    const method = match ? match[1]! : "unknown";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ method, body });
    if (method === "getWebhookInfo") {
      return new Response(
        JSON.stringify({ ok: true, result: { url: "https://hm.amdl.dev/_tg/webhook", pending_update_count: 0 } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (method === "getMe") {
      return new Response(
        JSON.stringify({ ok: true, result: { id: 999, username: "hiro_auth_bot", first_name: "Hiro Bot" } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;
}

class MockNativeEngine implements NativeEngineLike {
  accounts = new Map<string, NativeAccountView>();
  removeSlotCalls: Array<{ selector: string; guid: string }> = [];
  failSessionForIds = new Set<string>();
  execCalls = 0;

  constructor(initial: NativeAccountView[] = []) {
    for (const a of initial) this.accounts.set(a.id, a);
  }

  async listAccounts(): Promise<NativeAccountView[]> {
    return [...this.accounts.values()];
  }

  async loginAccount(input: NativeLoginInput): Promise<NativeLoginResult> {
    const email = String(input.email || "").trim().toLowerCase();
    const pass = String(input.password || "");
    const code = String(input.twoFactorCode || "").trim();

    if (email === "need2fa@example.com" && !code) {
      return {
        ok: false,
        status: 202,
        requiresTwoFactor: true,
        pendingId: "pending-2fa-1",
        deviceProvisioned: true,
        msg: "2FA required",
      };
    }
    if (email === "need2fa@example.com" && code !== "123456") {
      return {
        ok: false,
        status: 202,
        requiresTwoFactor: true,
        pendingId: "pending-2fa-1",
        msg: "Wrong 2FA code",
      };
    }
    if (pass === "wrongpass") {
      return { ok: false, status: 400, msg: "Invalid password" };
    }
    const isFree = email.startsWith("free");
    const dsid =
      email === "need2fa@example.com"
        ? "200001"
        : email === "admin@example.com"
          ? "100001"
          : isFree
            ? "300001"
            : `4${email.length}001`;
    const id = `acc-${dsid}`;
    const view: NativeAccountView = {
      id,
      username: email,
      region: "jp",
      dsid,
      storefront: "143462-1,31",
      isDefault: false,
      hasAmpToken: true,
      guid: `guid-${dsid}`,
      subscription: isFree
        ? { status: "Disabled", isSubscribed: false, isActive: false }
        : { status: "Enabled", isSubscribed: true, isActive: true },
    };
    this.accounts.set(id, view);
    return { ok: true, status: 200, account: view };
  }

  async importAccount() {
    return { ok: false, status: 400, msg: "not implemented" };
  }
  async exportAccount(): Promise<never> {
    throw new Error("not implemented");
  }
  async setDefaultAccount() {
    return this.listAccounts();
  }
  async removeAccount(selector: string): Promise<NativeAccountView[]> {
    this.accounts.delete(selector);
    return this.listAccounts();
  }
  async checkAccount(selector: string): Promise<{ valid: boolean; subscription: unknown; reason?: string }> {
    const acc = this.accounts.get(selector);
    if (!acc) return { valid: false, subscription: null, reason: "Account not found" };
    if (this.failSessionForIds.has(selector)) {
      return { valid: false, subscription: { active: false, state: "expired" }, reason: "Session expired" };
    }
    return { valid: true, subscription: acc.subscription };
  }
  async listDeviceSlots() {
    return { slots: [] } as never;
  }
  async removeDeviceSlot(selector: string, guid: string) {
    this.removeSlotCalls.push({ selector, guid });
    return { slots: [] } as never;
  }

  async executeWrapperRequest(
    routeKind: WrapperRouteKind,
    upstreamPath: string,
    selector?: string,
  ): Promise<NativeWrapperResponse> {
    this.execCalls += 1;
    if (selector && this.failSessionForIds.has(selector)) {
      return {
        status: 503,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({ code: 503, msg: "Session expired, please sign in again" }),
        keyFormat: "",
      };
    }
    if (routeKind === "key" || routeKind === "prefetch-key") {
      // Valid 16-byte unpadded base64 key & iv
      return {
        status: 200,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({
          code: 0,
          msg: "SUCCESS",
          data: {
            arch: "aes128cbc",
            key: "AAECAwQFBgcICQoLDA0ODw",
            iv: "8vLy8vLy8vLy8vLy8vLy8g",
          },
        }),
        keyFormat: "aes128cbc",
      };
    }
    if (routeKind === "license") {
      return {
        status: 200,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({
          code: 0,
          msg: "SUCCESS",
          data: { adamId: "1440857781", license: "bGljZW5zZS1ib2R5", renew: 0 },
        }),
        keyFormat: "",
      };
    }
    return {
      status: 200,
      contentType: "application/json; charset=utf-8",
      bodyText: JSON.stringify({
        code: 0,
        msg: "SUCCESS",
        data: { adamId: "1720704575", m3u8: `https://aod.itunes.apple.com/${upstreamPath}` },
      }),
      keyFormat: "",
    };
  }
}

function makeHarness(opts: {
  sql?: SqlStorageLike;
  envOverrides?: Partial<WorkerEnv>;
  initialAccounts?: NativeAccountView[];
  now?: () => number;
} = {}) {
  const sql = opts.sql ?? makeSql();
  const tgCalls: TgCall[] = [];
  const doFetches: string[] = [];
  const native = new MockNativeEngine(
    opts.initialAccounts ?? [
      {
        id: "acc-100001",
        username: "admin@example.com",
        region: "us",
        dsid: "100001",
        storefront: "143441-1,31",
        isDefault: true,
        hasAmpToken: true,
        guid: "guid-admin",
        subscription: { status: "Enabled", isSubscribed: true, isActive: true },
      },
    ],
  );

  const baseEnv: WorkerEnv = {
    ADMIN_PASSWORD: "super-admin-password",
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
    PUBLIC_API_HOSTS: "hm.amdl.dev",
    PUBLIC_API_BASE_URL: "https://hm.amdl.dev",
    TG_BOT_TOKEN: "123456:TEST_BOT_TOKEN",
    TG_WEBHOOK_SECRET: "tg-secret-token-xyz",
    TG_BOT_USERNAME: "hiro_auth_bot",
    PUBLIC_USER_PER_DAY: "3",
    PUBLIC_USER_LICENSE_PER_DAY: "2",
    PUBLIC_USER_PER_MINUTE: "20",
    PUBLIC_USER_CONCURRENCY: "2",
    PUBLIC_SPONSOR_MULTIPLIER: "3",
    ...opts.envOverrides,
  };

  const coord = new HiroManagerCoordinator(baseEnv, {
    sql,
    nativeEngine: native,
    fetchImpl: makeFakeTelegramFetch(tgCalls),
    now: opts.now,
  });

  const ns: DurableObjectNamespaceLike = {
    idFromName(name: string) {
      return name;
    },
    get() {
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const req = input instanceof Request ? input : new Request(String(input), init);
          doFetches.push(new URL(req.url).pathname);
          return coord.handle(req);
        },
      };
    },
  };
  const env: WorkerEnv = { ...baseEnv, HIRO_MANAGER: ns };
  const cache = makeMemoryCache();

  async function sendTgCommand(
    text: string,
    user: { id: number; username?: string; first_name?: string } = { id: 42, username: "alice", first_name: "Alice" },
    chatType: "private" | "group" = "private",
    secret = baseEnv.TG_WEBHOOK_SECRET || "",
  ): Promise<Response> {
    const req = new Request("https://hm.amdl.dev/_tg/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(secret ? { "x-telegram-bot-api-secret-token": secret } : {}),
      },
      body: JSON.stringify({
        update_id: tgCalls.length + 1,
        message: {
          message_id: 100 + tgCalls.length,
          from: user,
          chat: { id: chatType === "private" ? user.id : -99999, type: chatType },
          text,
        },
      }),
    });
    return handleFetch(req, env, null, { cache });
  }

  return { sql, coord, native, env, cache, tgCalls, doFetches, sendTgCommand };
}

test("policy helpers parse public API hosts and extract Bearer/Basic API keys", () => {
  const hosts = parsePublicApiHosts("HM.AMDL.DEV, https://api.example.com/foo");
  assert.equal(hosts.has("hm.amdl.dev"), true);
  assert.equal(hosts.has("api.example.com"), true);

  const env: Partial<WorkerEnv> = { PUBLIC_API_HOSTS: "hm.amdl.dev" };
  assert.equal(resolveAccessProfile(new URL("https://hm.amdl.dev/status"), env), "public");
  assert.equal(resolveAccessProfile(new URL("https://demo.amdl.dev/wrapper/status"), env), "demo");

  const bearerReq = new Request("https://hm.amdl.dev/status", {
    headers: { authorization: "Bearer hm_secret_123" },
  });
  assert.deepEqual(extractApiKeyFromRequest(bearerReq), { key: "hm_secret_123", scheme: "bearer" });

  // Matches HTTP Basic emitted by clients for https://<key>@hm.amdl.dev
  const basicReq = new Request("https://hm.amdl.dev/status", {
    headers: { authorization: `Basic ${btoa("hm_basic_456:")}` },
  });
  assert.deepEqual(extractApiKeyFromRequest(basicReq), { key: "hm_basic_456", scheme: "basic" });
});

test("dual-profile access enforces independent capabilities, hides /admin on public host, and shares L2 media cache", async () => {
  const { env, cache, native, sendTgCommand, tgCalls } = makeHarness();

  // Configure Demo profile: disable x86 and POST /license; keep Public profile full-featured
  const cfgRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/config", {
      method: "PUT",
      headers: {
        authorization: "Bearer super-admin-password",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        outputAes128Cbc: true,
        outputX86Whitebox: false,
        enableLicense: false,
        publicOutputAes128Cbc: true,
        publicOutputX86Whitebox: true,
        publicDefaultKeyFormat: "x86",
        publicEnableLicense: true,
      }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(cfgRes.status, 200);

  // Public host landing page returns API guide (HTML & JSON) and hides /admin
  const landingHtml = await handleFetch(
    new Request("https://hm.amdl.dev/", { headers: { accept: "text/html" } }),
    env,
    null,
    { cache },
  );
  assert.equal(landingHtml.status, 200);
  const htmlBody = await landingHtml.text();
  assert.match(htmlBody, /t\.me\/hiro_auth_bot/);
  assert.doesNotMatch(htmlBody, /\/admin/);

  const landingJson = await handleFetch(
    new Request("https://hm.amdl.dev/", { headers: { accept: "application/json" } }),
    env,
    null,
    { cache },
  );
  assert.equal(landingJson.status, 200);
  const landingData = (await landingJson.json()) as { auth: { telegramBot: string }; endpoints: string[] };
  assert.equal(landingData.auth.telegramBot, "https://t.me/hiro_auth_bot");
  assert.ok(landingData.endpoints.includes("/license"));

  const hiddenAdmin = await handleFetch(new Request("https://hm.amdl.dev/admin"), env, null, { cache });
  assert.equal(hiddenAdmin.status, 404);
  const hiddenAdminApi = await handleFetch(
    new Request("https://hm.amdl.dev/_admin/overview", {
      headers: { authorization: "Bearer super-admin-password" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(hiddenAdminApi.status, 404);

  // Demo host still redirects / to /admin
  const demoRoot = await handleFetch(new Request("https://demo.amdl.dev/"), env, null, { cache });
  assert.equal(demoRoot.status, 302);
  assert.equal(demoRoot.headers.get("location"), "/admin");

  // Public CORS preflight allows Authorization header
  const preflight = await handleFetch(
    new Request("https://hm.amdl.dev/key", {
      method: "OPTIONS",
      headers: { origin: "chrome-extension://abcdef" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers") || "", /Authorization/i);

  // Missing API key on hm.amdl.dev returns 401
  const noKeyRes = await handleFetch(new Request("https://hm.amdl.dev/status"), env, null, { cache });
  assert.equal(noKeyRes.status, 401);

  // Create TG user API key via /newkey
  const newKeyRes = await sendTgCommand("/newkey");
  assert.equal(newKeyRes.status, 200);
  const replyText = String(tgCalls.find((c) => c.method === "sendMessage")?.body.text || "");
  const keyMatch = /hm_[A-Za-z0-9_-]+/.exec(replyText);
  assert.ok(keyMatch, "expected /newkey to return hm_ API key");
  const apiKey = keyMatch[0]!;

  // Demo /status shows license=false & keyFormats=["aes128cbc"]
  const demoStatus = await handleFetch(
    new Request("https://demo.amdl.dev/status", { headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin" } }),
    env,
    null,
    { cache },
  );
  assert.equal(demoStatus.status, 200);
  const demoStatusJson = (await demoStatus.json()) as { data: { capabilities: { license: boolean; keyFormats: string[] } } };
  assert.equal(demoStatusJson.data.capabilities.license, false);
  assert.deepEqual(demoStatusJson.data.capabilities.keyFormats, ["aes128cbc"]);

  // Public /status (via Basic auth URL style) has isolated cache & shows license=true + x86
  const pubStatus = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: { authorization: `Basic ${btoa(`${apiKey}:`)}` },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(pubStatus.status, 200);
  const pubStatusJson = (await pubStatus.json()) as { data: { capabilities: { license: boolean; keyFormats: string[] } } };
  assert.equal(pubStatusJson.data.capabilities.license, true);
  assert.deepEqual(pubStatusJson.data.capabilities.keyFormats, ["aes128cbc", "x86"]);

  // Demo rejects x86 key format (400) and POST /license (404)
  const demoX86 = await handleFetch(
    new Request("https://demo.amdl.dev/key?adamId=1001&uri=skd://itunes.apple.com/P1/s1/e1&format=x86", {
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(demoX86.status, 400);

  const demoLic = await handleFetch(
    new Request("https://demo.amdl.dev/license", {
      method: "POST",
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "content-type": "application/json" },
      body: JSON.stringify({
        adamId: "1440857781",
        challenge: Buffer.from("challenge-1").toString("base64"),
        uri: "data:text/plain;base64,AAAA",
      }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(demoLic.status, 404);

  // Demo fetches /key (aes128cbc) -> origin miss (execCalls=1), populates shared L2 cache
  const demoKey = await handleFetch(
    new Request("https://demo.amdl.dev/key?adamId=1001&uri=skd://itunes.apple.com/P1/s1/e1", {
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(demoKey.status, 200);
  assert.equal(native.execCalls, 1);

  // Public fetches same /key with default x86 -> hits shared L2 cache (DO-HIT), synthesizes x86, zero extra origin call, zero daily quota spent!
  const pubKey = await handleFetch(
    new Request("https://hm.amdl.dev/key?adamId=1001&uri=skd://itunes.apple.com/P1/s1/e1", {
      headers: { authorization: `Bearer ${apiKey}` },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(pubKey.status, 200);
  assert.equal(pubKey.headers.get("x-relay-cache"), "DO-HIT");
  assert.equal(pubKey.headers.get("x-relay-key-format"), "x86");
  assert.equal(native.execCalls, 1);

  // Public POST /license works
  const pubLic = await handleFetch(
    new Request("https://hm.amdl.dev/license", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        adamId: "1440857781",
        challenge: Buffer.from("challenge-2").toString("base64"),
        uri: "data:text/plain;base64,AAAA",
      }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(pubLic.status, 200);
});

test("L1 cache hits verify API key in isolate without hitting DO, and /revoke immediately invalidates", async () => {
  const { env, cache, doFetches, sendTgCommand, tgCalls } = makeHarness();

  await sendTgCommand("/newkey");
  const keyMatch = /hm_[A-Za-z0-9_-]+/.exec(String(tgCalls.at(-1)?.body.text || ""));
  assert.ok(keyMatch);
  const oldKey = keyMatch[0]!;

  // First call misses L1, verifies key in DO and caches L1 response + isolate key entry
  const r1 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=1720704575", {
      headers: { authorization: `Bearer ${oldKey}` },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get("x-relay-cache"), "MISS");

  // Second call hits L1 cache AND isolate key cache -> ZERO DO calls!
  doFetches.length = 0;
  const r2 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=1720704575", {
      headers: { authorization: `Bearer ${oldKey}` },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get("x-relay-cache"), "EDGE-HIT");
  assert.equal(doFetches.length, 0);

  // Rotate key via /revoke -> old key immediately rejected even on L1 cached route
  await sendTgCommand("/revoke");
  const newKeyMatch = /hm_[A-Za-z0-9_-]+/.exec(String(tgCalls.at(-1)?.body.text || ""));
  assert.ok(newKeyMatch);
  const newKey = newKeyMatch[0]!;
  assert.notEqual(newKey, oldKey);

  const r3 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=1720704575", {
      headers: { authorization: `Bearer ${oldKey}` },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(r3.status, 401);

  const r4 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=1720704575", {
      headers: { authorization: `Bearer ${newKey}` },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(r4.status, 200);
  assert.equal(r4.headers.get("x-relay-cache"), "EDGE-HIT");
});

test("TG Bot webhook enforces secret, deletes /login passwords, completes 2FA + subscription check, upgrades 3x, and handles /logout & invalidation", async () => {
  const { env, cache, coord, native, tgCalls, sendTgCommand } = makeHarness();

  // Bad webhook secret rejected with 401
  const badSecret = await sendTgCommand("/start", undefined, "private", "wrong-secret");
  assert.equal(badSecret.status, 401);

  // Group chat /login is deleted immediately and rejected
  tgCalls.length = 0;
  const grpRes = await sendTgCommand("/login need2fa@example.com secretPass", undefined, "group");
  assert.equal(grpRes.status, 200);
  assert.equal(tgCalls[0]?.method, "deleteMessage");
  assert.match(String(tgCalls[1]?.body.text || ""), /private chat/i);

  // Free (unsubscribed) Apple ID is rejected and removed from pool (anti-abuse)
  tgCalls.length = 0;
  await sendTgCommand("/login freeuser@example.com mySecretPwd!");
  assert.equal(tgCalls[0]?.method, "deleteMessage");
  assert.match(String(tgCalls.at(-1)?.body.text || ""), /not added|subscription/i);
  assert.equal(native.accounts.has("acc-300001"), false);
  assert.equal(coord.tgStore.countActiveUserAccounts("42"), 0);

  // Admin-owned Apple ID cannot be claimed or deleted by a TG user
  tgCalls.length = 0;
  await sendTgCommand("/login admin@example.com anyPassword");
  assert.match(String(tgCalls.at(-1)?.body.text || ""), /already managed/i);
  assert.equal(native.accounts.has("acc-100001"), true);

  // Valid 2FA flow: /login -> deleteMessage -> 2FA prompt -> /code 123456 -> sponsor (3x)
  tgCalls.length = 0;
  await sendTgCommand("/login need2fa@example.com myTopSecretPass");
  assert.equal(tgCalls[0]?.method, "deleteMessage");
  assert.match(String(tgCalls.at(-1)?.body.text || ""), /two-factor/i);

  await sendTgCommand("/code 123456");
  assert.match(String(tgCalls.at(-1)?.body.text || ""), /sponsor/i);
  assert.equal(native.accounts.has("acc-200001"), true);
  assert.equal(coord.tgStore.getEffectiveTier(coord.tgStore.getUser("42")!), "sponsor");

  // Second TG user cannot claim the same DSID
  tgCalls.length = 0;
  await sendTgCommand(
    "/login need2fa@example.com anotherPass",
    { id: 99, username: "bob", first_name: "Bob" },
  );
  await sendTgCommand("/code 123456", { id: 99, username: "bob", first_name: "Bob" });
  assert.match(String(tgCalls.at(-1)?.body.text || ""), /already linked to another user/i);
  assert.equal(coord.tgStore.countActiveUserAccounts("99"), 0);
  // Original owner's account must remain intact!
  assert.equal(native.accounts.has("acc-200001"), true);

  // Check /quota displays sponsor 3x limits (3 * 3 = 9 misses/day, 2 * 3 = 6 license/day)
  tgCalls.length = 0;
  await sendTgCommand("/quota");
  const quotaMsg = String(tgCalls.at(-1)?.body.text || "");
  assert.match(quotaMsg, /sponsor/i);
  assert.match(quotaMsg, /\/ 9/);
  assert.match(quotaMsg, /\/license: <b>0<\/b> \/ 6/);

  // Verify daily quota enforcement: base user Bob (3/day, 2 license/day) hits 429 on 3rd license
  const bobKey = await coord.tgStore.getDecryptedKey("99", "super-admin-password");
  assert.ok(bobKey);
  const licReq = () =>
    new Request("https://hm.amdl.dev/license", {
      method: "POST",
      headers: { authorization: `Bearer ${bobKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        adamId: "1440857781",
        challenge: Buffer.from("chal").toString("base64"),
        uri: "data:text/plain;base64,AAAA",
      }),
    });
  assert.equal((await handleFetch(licReq(), env, null, { cache })).status, 200);
  assert.equal((await handleFetch(licReq(), env, null, { cache })).status, 200);
  const lic3 = await handleFetch(licReq(), env, null, { cache });
  assert.equal(lic3.status, 429);
  assert.equal(lic3.headers.get("x-relay-limit-kind"), "user-license-per-day");

  // Bob's 3rd cache-miss (/m3u8) succeeds (total 3/3), 4th hits user-per-day 429
  const m1 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=9001", { headers: { authorization: `Bearer ${bobKey}` } }),
    env,
    null,
    { cache },
  );
  assert.equal(m1.status, 200);
  const m2 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=9002", { headers: { authorization: `Bearer ${bobKey}` } }),
    env,
    null,
    { cache },
  );
  assert.equal(m2.status, 429);
  assert.equal(m2.headers.get("x-relay-limit-kind"), "user-per-day");

  // Runtime session expiration auto-downgrades Alice's account to invalid -> restores 1x + notifies TG
  native.failSessionForIds.add("acc-200001");
  tgCalls.length = 0;
  const aliceKey = await coord.tgStore.getDecryptedKey("42", "super-admin-password");
  assert.ok(aliceKey);
  await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=9111&instance=acc-200001", {
      headers: { authorization: `Bearer ${aliceKey}` },
    }),
    env,
    null,
    { cache },
  );
  // Wait microtask for background notification
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(coord.tgStore.getEffectiveTier(coord.tgStore.getUser("42")!), "user");
  assert.ok(tgCalls.some((c) => c.method === "sendMessage" && /inactive|restored to the default 1x/i.test(String(c.body.text || ""))));

  // /logout unlinks Alice's account without removing Apple device slot, and cannot touch admin account
  tgCalls.length = 0;
  await sendTgCommand("/logout admin@example.com");
  assert.match(String(tgCalls.at(-1)?.body.text || ""), /No linked account matching/i);
  assert.equal(native.accounts.has("acc-100001"), true);

  await sendTgCommand("/logout");
  assert.equal(native.accounts.has("acc-200001"), false);
  assert.equal(native.removeSlotCalls.length, 0);
  assert.equal(coord.tgStore.listUserAccounts("42").length, 0);

  // Ensure plaintext passwords and API keys never leaked into event logs
  const logs = coord.eventLogs.query({ hours: 144, limit: 200 });
  const serializedLogs = JSON.stringify(logs.items);
  assert.equal(serializedLogs.includes("myTopSecretPass"), false);
  assert.equal(serializedLogs.includes("mySecretPwd!"), false);
  assert.equal(serializedLogs.includes(aliceKey), false);
  assert.equal(serializedLogs.includes(bobKey), false);
});

test("admin TG user & webhook APIs work end-to-end and admin UI renders Users tab cleanly", async () => {
  const { env, cache, sendTgCommand, tgCalls } = makeHarness();
  await sendTgCommand("/newkey");
  const keyMatch = /hm_[A-Za-z0-9_-]+/.exec(String(tgCalls.at(-1)?.body.text || ""));
  assert.ok(keyMatch);
  const apiKey = keyMatch[0]!;

  // List TG users via admin API
  const listRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/tg/users", {
      headers: { authorization: "Bearer super-admin-password" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(listRes.status, 200);
  const listData = (await listRes.json()) as { users: Array<{ tgUserId: string; effectiveTier: string }> };
  assert.equal(listData.users.length, 1);
  assert.equal(listData.users[0]?.tgUserId, "42");
  assert.equal(listData.users[0]?.effectiveTier, "user");

  // Admin upgrades user to sponsor override, then bans user -> API immediately returns 403
  const tierRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/tg/users/update", {
      method: "POST",
      headers: { authorization: "Bearer super-admin-password", "content-type": "application/json" },
      body: JSON.stringify({ tgUserId: "42", action: "tier", tierOverride: "sponsor" }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(tierRes.status, 200);
  const tierData = (await tierRes.json()) as { users: Array<{ effectiveTier: string }> };
  assert.equal(tierData.users[0]?.effectiveTier, "sponsor");

  const banRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/tg/users/update", {
      method: "POST",
      headers: { authorization: "Bearer super-admin-password", "content-type": "application/json" },
      body: JSON.stringify({ tgUserId: "42", action: "ban", reason: "Abuse" }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(banRes.status, 200);

  const bannedCall = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: { authorization: `Bearer ${apiKey}` },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(bannedCall.status, 403);

  // Admin webhook info & set
  const whGet = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/tg/webhook", {
      headers: { authorization: "Bearer super-admin-password" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(whGet.status, 200);
  const whSet = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/tg/webhook/set", {
      method: "POST",
      headers: { authorization: "Bearer super-admin-password", "content-type": "application/json" },
      body: JSON.stringify({ url: "https://hm.amdl.dev/_tg/webhook" }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(whSet.status, 200);

  // Admin HTML includes Users tab & dual-profile switcher
  const html = renderAdminHtml({ adminEnabled: true, authenticated: true, origin: "https://demo.amdl.dev" });
  assert.match(html, /data-tab="users"/);
  assert.match(html, /id="capProfileSeg"/);
  assert.match(html, /id="tgWebhookUrl"/);
  assert.match(html, /id="cfgIpEdgeQps"/);
  assert.match(html, /id="globalConcHint"/);
});

test("global auto-scaling computes dynamic caps from enabled sources, clamps bounds, and supports manual lock/reset", async () => {
  // 0 enabled -> clamped floor 8 / 600
  assert.deepEqual(computeAutoGlobalLimits([]), {
    globalConcurrency: 8,
    globalPerMinute: 600,
    enabledSourceCount: 0,
  });

  // Mixed enabled + disabled + per-source caps
  const mixed = computeAutoGlobalLimits([
    { kind: "native", enabled: true }, // +4 conc, +450 rpm
    { kind: "native", enabled: true, limits: { maxConcurrency: 2, maxPerMinute: 60 } }, // +2 conc, +60 rpm
    { kind: "native", enabled: true }, // +4 conc, +450 rpm
    { kind: "relay", enabled: true }, // +2 conc, +180 rpm
    { kind: "relay", enabled: true }, // +2 conc, +180 rpm
    { kind: "native", enabled: false }, // ignored
  ]);
  assert.deepEqual(mixed, {
    globalConcurrency: 14,
    globalPerMinute: 1320,
    enabledSourceCount: 5,
  });

  // Clamped ceiling at 48 / 4800
  const large = computeAutoGlobalLimits(
    Array.from({ length: 20 }, () => ({ kind: "native" as const, enabled: true })),
  );
  assert.deepEqual(large, {
    globalConcurrency: 48,
    globalPerMinute: 4800,
    enabledSourceCount: 20,
  });

  // Updated defaults & sponsor concurrency clamping formula
  const defEff = resolveEffectiveConfig({}, {}, []);
  assert.equal(defEff.limits.ipEdgeQps, 20);
  assert.equal(defEff.limits.ipOriginQps, 10);
  assert.equal(defEff.limits.ipPerMinute, 120);
  assert.equal(defEff.limits.ipPerDay, 2000);
  assert.equal(defEff.limits.ipTotalPerDay, 10000);
  assert.equal(defEff.limits.ipConcurrency, 6);
  assert.equal(defEff.limits.globalConcurrencyMode, "auto");
  assert.equal(defEff.publicLimits.userEdgeQps, 60);
  assert.equal(defEff.publicLimits.userOriginQps, 30);
  assert.equal(defEff.publicLimits.userPerMinute, 1800);
  assert.equal(defEff.publicLimits.userPerDay, 2000);
  assert.equal(defEff.publicLimits.userLicensePerDay, 200);
  assert.equal(defEff.publicLimits.userTotalPerDay, 10000);
  assert.equal(defEff.publicLimits.userConcurrency, 8);
  assert.equal(defEff.publicLimits.invalidKeyQps, 5);

  // Sponsor concurrency: min(16, max(8, floor(global * 0.5))) clamped by global
  assert.equal(computeEffectiveUserLimits("sponsor", defEff.publicLimits, 8).concurrency, 8);
  assert.equal(computeEffectiveUserLimits("sponsor", defEff.publicLimits, 20).concurrency, 10);
  assert.equal(computeEffectiveUserLimits("sponsor", defEff.publicLimits, 40).concurrency, 16);
  assert.equal(computeEffectiveUserLimits("sponsor", defEff.publicLimits, 6).concurrency, 6);

  // Manual override in /admin locks values; clearing with null restores auto mode
  const { env, cache } = makeHarness();
  const lockRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/config", {
      method: "PUT",
      headers: { authorization: "Bearer super-admin-password", "content-type": "application/json" },
      body: JSON.stringify({ globalConcurrency: 22, globalPerMinute: 999 }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(lockRes.status, 200);
  const locked = (await lockRes.json()) as {
    overview: { limits: { globalConcurrency: number; globalConcurrencyMode: string; globalPerMinute: number; globalPerMinuteMode: string } };
  };
  assert.equal(locked.overview.limits.globalConcurrency, 22);
  assert.equal(locked.overview.limits.globalConcurrencyMode, "manual");
  assert.equal(locked.overview.limits.globalPerMinute, 999);
  assert.equal(locked.overview.limits.globalPerMinuteMode, "manual");

  const resetRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/config", {
      method: "PUT",
      headers: { authorization: "Bearer super-admin-password", "content-type": "application/json" },
      body: JSON.stringify({ globalConcurrency: null, globalPerMinute: null }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(resetRes.status, 200);
  const resetData = (await resetRes.json()) as {
    overview: { limits: { globalConcurrency: number; globalConcurrencyMode: string; enabledSourceCount: number } };
  };
  assert.equal(resetData.overview.limits.globalConcurrencyMode, "auto");
  assert.equal(resetData.overview.limits.globalConcurrency, 8);
  assert.equal(resetData.overview.limits.enabledSourceCount, 1);
});

test("Edge 4D limits enforce full QPS (including /status), optional Rate Limit binding, and invalid-key anti-brute-force shield", async () => {
  const { env, cache, doFetches, sendTgCommand, tgCalls } = makeHarness({
    envOverrides: {
      IP_EDGE_QPS: "2",
      PUBLIC_INVALID_KEY_QPS: "2",
    },
  });

  // 1. /status is exempt from origin quota but still constrained by Edge QPS
  const s1 = await handleFetch(
    new Request("https://demo.amdl.dev/status", { headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin" } }),
    env,
    null,
    { cache },
  );
  const s2 = await handleFetch(
    new Request("https://demo.amdl.dev/status", { headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin" } }),
    env,
    null,
    { cache },
  );
  const s3 = await handleFetch(
    new Request("https://demo.amdl.dev/status", { headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin" } }),
    env,
    null,
    { cache },
  );
  assert.equal(s1.status, 200);
  assert.equal(s2.status, 200);
  assert.equal(s3.status, 429);
  assert.equal(s3.headers.get("x-relay-limit-kind"), "edge-qps");
  assert.equal(s3.headers.get("retry-after"), "1");

  // 2. Invalid/missing API keys on public host trigger 429 invalid-key-qps with ZERO DO hits
  const inv1 = await handleFetch(
    new Request("https://hm.amdl.dev/status", { headers: { "cf-connecting-ip": "203.0.113.55" } }),
    env,
    null,
    { cache },
  );
  const inv2 = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: { "cf-connecting-ip": "203.0.113.55", authorization: "Bearer hm_wrong_key" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(inv1.status, 401);
  assert.equal(inv2.status, 401);

  doFetches.length = 0;
  const inv3 = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: { "cf-connecting-ip": "203.0.113.55", authorization: "Bearer hm_another_wrong" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(inv3.status, 429);
  assert.equal(inv3.headers.get("x-relay-limit-kind"), "invalid-key-qps");
  assert.equal(inv3.headers.get("retry-after"), "1");
  // Edge invalid-key-qps never calls DO /auth/verify or /relay (only at most 1 throttled /logs/edge per 60s).
  assert.deepEqual(
    doFetches.filter((p) => p !== "/logs/edge"),
    [],
  );

  doFetches.length = 0;
  const inv4 = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: { "cf-connecting-ip": "203.0.113.55", authorization: "Bearer hm_fourth_wrong" },
    }),
    env,
    null,
    { cache },
  );
  assert.equal(inv4.status, 429);
  assert.equal(doFetches.length, 0);

  // 3. Optional Cloudflare EDGE_RATE_LIMITER binding short-circuits at Edge
  await sendTgCommand("/newkey");
  const key = /hm_[A-Za-z0-9_-]+/.exec(String(tgCalls.at(-1)?.body.text || ""))![0]!;
  const bindingEnv: WorkerEnv = {
    ...env,
    EDGE_RATE_LIMITER: {
      async limit() {
        return { success: false };
      },
    },
  };
  const boundRes = await handleFetch(
    new Request("https://hm.amdl.dev/status", { headers: { authorization: `Bearer ${key}` } }),
    bindingEnv,
    null,
    { cache },
  );
  assert.equal(boundRes.status, 429);
  assert.equal(boundRes.headers.get("x-relay-limit-kind"), "edge-qps");
});

test("DO origin QPS, persistent IP daily quotas across restarts, async daily-total blocking, and /revoke quota preservation", async () => {
  const sharedSql = makeSql();
  const h1 = makeHarness({
    sql: sharedSql,
    envOverrides: {
      IP_EDGE_QPS: "50",
      IP_ORIGIN_QPS: "2",
      IP_PER_DAY: "3",
      IP_TOTAL_PER_DAY: "100",
      PUBLIC_USER_EDGE_QPS: "50",
      PUBLIC_USER_ORIGIN_QPS: "2",
      PUBLIC_USER_PER_DAY: "10",
      PUBLIC_USER_TOTAL_PER_DAY: "4",
    },
  });

  // 1. Demo IP hits DO origin QPS (2/s) on 3rd distinct track without consuming extra daily miss
  const d1 = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=7001", {
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.10" },
    }),
    h1.env,
    null,
    { cache: h1.cache },
  );
  const d2 = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=7002", {
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.10" },
    }),
    h1.env,
    null,
    { cache: h1.cache },
  );
  const d3 = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=7003", {
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.10" },
    }),
    h1.env,
    null,
    { cache: h1.cache },
  );
  assert.equal(d1.status, 200);
  assert.equal(d2.status, 200);
  assert.equal(d3.status, 429);
  assert.equal(d3.headers.get("x-relay-limit-kind"), "ip-qps");
  // Daily miss count stays 2 (rejected 3rd request was not charged!)
  assert.equal(h1.coord.tgStore.getIpDailyUsage("198.51.100.10").totalMiss, 2);

  // 2. Simulate DO restart with same SQLite: IP daily quota persists (only 1 miss remaining out of 3)
  const h2 = makeHarness({
    sql: sharedSql,
    envOverrides: {
      IP_EDGE_QPS: "50",
      IP_ORIGIN_QPS: "10",
      IP_PER_DAY: "3",
      IP_TOTAL_PER_DAY: "100",
      PUBLIC_USER_EDGE_QPS: "50",
      PUBLIC_USER_ORIGIN_QPS: "2",
      PUBLIC_USER_PER_DAY: "10",
      PUBLIC_USER_TOTAL_PER_DAY: "4",
    },
  });
  const d4 = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=7004", {
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.10" },
    }),
    h2.env,
    null,
    { cache: h2.cache },
  );
  const d5 = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=7005", {
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.10" },
    }),
    h2.env,
    null,
    { cache: h2.cache },
  );
  assert.equal(d4.status, 200);
  assert.equal(d5.status, 429);
  assert.equal(d5.headers.get("x-relay-limit-kind"), "ip-quota");

  // 3. Public TG user: hits DO user-qps (2/s), rotates key (/revoke keeps daily usage!), then hits daily-total (4)
  await h2.sendTgCommand("/newkey");
  const key1 = /hm_[A-Za-z0-9_-]+/.exec(String(h2.tgCalls.at(-1)?.body.text || ""))![0]!;

  const u1 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=8001", { headers: { authorization: `Bearer ${key1}` } }),
    h2.env,
    null,
    { cache: h2.cache },
  );
  const u2 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=8002", { headers: { authorization: `Bearer ${key1}` } }),
    h2.env,
    null,
    { cache: h2.cache },
  );
  const u3 = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=8003", { headers: { authorization: `Bearer ${key1}` } }),
    h2.env,
    null,
    { cache: h2.cache },
  );
  assert.equal(u1.status, 200);
  assert.equal(u2.status, 200);
  assert.equal(u3.status, 429);
  assert.equal(u3.headers.get("x-relay-limit-kind"), "user-qps");

  // Rotate key: daily usage belongs to tg_user_id and does NOT reset!
  await h2.sendTgCommand("/revoke");
  const key2 = /hm_[A-Za-z0-9_-]+/.exec(String(h2.tgCalls.at(-1)?.body.text || ""))![0]!;
  assert.equal(h2.coord.tgStore.getDailyUsage("42").totalMiss, 2);

  // Batch-report 2 L1 edge hits to DO -> totalRequests becomes 4/4 (reaches PUBLIC_USER_TOTAL_PER_DAY=4)
  await h2.coord.handle(
    new Request("https://hiro-manager.internal/quota/edge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [{ subject: "tg:42", count: 2 }] }),
    }),
  );

  // Verify /quota displays total requests + origin misses + rate/concurrency
  h2.tgCalls.length = 0;
  await h2.sendTgCommand("/quota");
  const quotaText = String(h2.tgCalls.at(-1)?.body.text || "");
  assert.match(quotaText, /Requests today \([^)]+ UTC, incl\. cache\): <b>4<\/b> \/ 4/);
  assert.match(quotaText, /Origin misses \(cache hits exempt\): <b>2<\/b> \/ 10/);
  assert.match(quotaText, /50 req\/s \(2 origin\/s, 20 miss\/min\), 2 concurrent/);

  // Next request (even on L1-cached /m3u8?adamId=8001) is blocked at Edge with 429 daily-total!
  const blocked = await handleFetch(
    new Request("https://hm.amdl.dev/m3u8?adamId=8001", { headers: { authorization: `Bearer ${key2}` } }),
    h2.env,
    null,
    { cache: h2.cache },
  );
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("x-relay-limit-kind"), "daily-total");
});

test("TG Bot /status, /accounts (+ check & cooldown), and /cancel 2FA flow", async () => {
  let fakeNow = Date.parse("2026-12-25T00:00:00Z");
  const h = makeHarness({ now: () => fakeNow });

  // Add a relay bridge covering JP + GB (native already covers US)
  h.coord.relaySources.upsert({
    name: "Bridge EU/JP",
    url: "https://bridge.internal",
    regions: ["jp", "gb"],
    enabled: true,
  });
  h.coord.configStore.save({
    publicOutputAes128Cbc: true,
    publicOutputX86Whitebox: true,
    publicEnableWebPlayback: true,
    publicEnableLicense: true,
    publicEnableMvFairPlayKey: true,
    publicEnableClassic: false,
  });

  // 1. /status works before /newkey, splits native full-protocol vs relay-only regions, and never leaks emails/URLs
  h.tgCalls.length = 0;
  await h.sendTgCommand("/status");
  const statusText = String(h.tgCalls.at(-1)?.body.text || "");
  assert.match(statusText, /Hiro Manager Status/);
  assert.match(statusText, /2 ready · 0 degraded/);
  assert.match(statusText, /Full protocol \(native\): <code>US<\/code>/);
  assert.match(statusText, /Standard \(relay\): <code>GB<\/code> <code>JP<\/code>/);
  assert.match(statusText, /POST \/license \(wv \/ pr\): ✅/);
  assert.match(statusText, /\/key\?kind=mv \(MV FairPlay\): ✅/);
  assert.match(statusText, /\/classic \(Audio \/ MV \/ Subtitles\): ❌/);
  assert.doesNotMatch(statusText, /admin@example\.com|bridge\.internal/);

  // 2. /cancel when no pending 2FA
  h.tgCalls.length = 0;
  await h.sendTgCommand("/cancel");
  assert.match(String(h.tgCalls.at(-1)?.body.text || ""), /No pending 2FA login/);

  // 3. /login triggers 2FA -> /cancel clears pending session -> /code reports no pending login
  h.tgCalls.length = 0;
  await h.sendTgCommand("/login need2fa@example.com secretpass");
  assert.match(String(h.tgCalls.at(-1)?.body.text || ""), /\/cancel to abort/);

  h.tgCalls.length = 0;
  await h.sendTgCommand("/cancel");
  assert.match(String(h.tgCalls.at(-1)?.body.text || ""), /Cancelled pending 2FA login/);

  h.tgCalls.length = 0;
  await h.sendTgCommand("/code 123456");
  assert.match(String(h.tgCalls.at(-1)?.body.text || ""), /No pending 2FA login found/);

  // 4. /accounts empty -> link active account -> /accounts -> /accounts check -> cooldown -> invalidation downgrade
  h.tgCalls.length = 0;
  await h.sendTgCommand("/accounts");
  assert.match(String(h.tgCalls.at(-1)?.body.text || ""), /0 \/ 3/);

  await h.sendTgCommand("/login sponsor@example.com goodpass");
  h.tgCalls.length = 0;
  await h.sendTgCommand("/accounts");
  const accListText = String(h.tgCalls.at(-1)?.body.text || "");
  assert.match(accListText, /1 active \/ 3 max/);
  assert.match(accListText, /sponsor@example\.com/);
  assert.match(accListText, /✅ active/);

  // Active health check passes
  h.tgCalls.length = 0;
  await h.sendTgCommand("/accounts check");
  const checkOkText = String(h.tgCalls.at(-1)?.body.text || "");
  assert.match(checkOkText, /Account Health Check/);
  assert.match(checkOkText, /✅ session &amp; subscription active/);
  assert.match(checkOkText, /Current group: <code>sponsor<\/code>/);

  // Second check within 5 minutes hits cooldown (also works via /check alias)
  fakeNow += 60_000;
  h.tgCalls.length = 0;
  await h.sendTgCommand("/check");
  assert.match(String(h.tgCalls.at(-1)?.body.text || ""), /Please wait 240s/);

  // After cooldown, simulate session expiry -> /accounts check marks invalid and downgrades tier to user
  fakeNow += 5 * 60_000;
  const linked = h.coord.tgStore.listUserAccounts("42")[0]!;
  h.native.failSessionForIds.add(linked.accountId);
  h.tgCalls.length = 0;
  await h.sendTgCommand("/accounts check");
  const checkFailText = String(h.tgCalls.at(-1)?.body.text || "");
  assert.match(checkFailText, /❌/);
  assert.match(checkFailText, /Current group: <code>user<\/code>/);
  assert.match(checkFailText, /restored to the default 1x group/);
});

test("TG Bot /issue builds prefilled GitHub issue link with inline button and redacts secrets", async () => {
  const h = makeHarness({
    now: () => Date.parse("2026-12-25T00:10:00Z"),
    envOverrides: {
      TG_ISSUE_REPO_URL: "https://github.com/AMDL-Web/apple-music-downloader",
    },
  });

  // 1. Bare /issue command
  h.tgCalls.length = 0;
  await h.sendTgCommand("/issue");
  const bareCall = h.tgCalls.at(-1)!;
  const bareMarkup = bareCall.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; url: string }>> };
  assert.equal(bareMarkup.inline_keyboard[0]![0]!.text, "Open GitHub Issue");
  const bareUrl = new URL(bareMarkup.inline_keyboard[0]![0]!.url);
  assert.equal(bareUrl.origin, "https://github.com");
  assert.equal(bareUrl.pathname, "/AMDL-Web/apple-music-downloader/issues/new");
  assert.equal(bareUrl.searchParams.get("title"), "[hm.amdl.dev] ");
  assert.match(bareUrl.searchParams.get("body") || "", /Service: `hm\.amdl\.dev`/);
  assert.match(bareUrl.searchParams.get("body") || "", /2026-12-25T00:10:00Z/);
  assert.match(bareUrl.searchParams.get("body") || "", /do NOT paste your API key/i);

  // 2. /issue with summary containing accidental API key + email -> redacted before URL
  await h.sendTgCommand("/newkey");
  h.tgCalls.length = 0;
  await h.sendTgCommand("/issue 502 error using hm_superSecretKey123456 on alice@example.com");
  const summaryCall = h.tgCalls.at(-1)!;
  const summaryMarkup = summaryCall.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; url: string }>> };
  const summaryUrl = new URL(summaryMarkup.inline_keyboard[0]![0]!.url);
  const title = summaryUrl.searchParams.get("title") || "";
  const body = summaryUrl.searchParams.get("body") || "";
  assert.match(title, /^\[hm\.amdl\.dev\] 502 error using \[redacted-api-key\] on \[redacted-email\]$/);
  assert.match(body, /Account group: `user`/);
  assert.doesNotMatch(summaryUrl.toString(), /hm_superSecretKey123456|alice@example\.com/);
});

test("telemetry, WAE, logs, landing link, and admin UI capture caller identity, profile split, extended endpoints, and pool grouping", async () => {
  const waePoints: Array<{ indexes?: Array<string | ArrayBuffer | null>; blobs?: Array<string | ArrayBuffer | null>; doubles?: number[] }> = [];
  const h = makeHarness({
    envOverrides: {
      TG_BOT_USERNAME: "amdl_app",
      IP_EDGE_QPS: "100",
      PUBLIC_USER_EDGE_QPS: "100",
      HIRO_AE: {
        writeDataPoint(point) {
          if (point) waePoints.push(point);
        },
      },
    },
  });

  // 1. Public API landing page links directly to https://t.me/amdl_app in both HTML and JSON.
  const htmlLanding = await handleFetch(
    new Request("https://hm.amdl.dev/", { headers: { accept: "text/html" } }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(htmlLanding.status, 200);
  const htmlBody = await htmlLanding.text();
  assert.match(htmlBody, /https:\/\/t\.me\/amdl_app/);

  const jsonLanding = await handleFetch(
    new Request("https://hm.amdl.dev/", { headers: { accept: "application/json" } }),
    h.env,
    null,
    { cache: h.cache },
  );
  const jsonBody = (await jsonLanding.json()) as { auth: { telegramBot?: string } };
  assert.equal(jsonBody.auth.telegramBot, "https://t.me/amdl_app");

  // Favicon and PNG icon serve the embedded AMDL icon directly (zero noisy 401 logs).
  const favRes = await handleFetch(
    new Request("https://hm.amdl.dev/favicon.ico", { method: "GET" }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(favRes.status, 200);
  assert.equal(favRes.headers.get("content-type"), "image/x-icon");
  const icoBytes = new Uint8Array(await favRes.arrayBuffer());
  assert.equal(icoBytes[0], 0);
  assert.equal(icoBytes[2], 1);

  const pngRes = await handleFetch(
    new Request("https://hm.amdl.dev/icon.png", { method: "GET" }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(pngRes.status, 200);
  assert.equal(pngRes.headers.get("content-type"), "image/png");
  const pngBytes = new Uint8Array(await pngRes.arrayBuffer());
  assert.deepEqual([...pngBytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

  // /start welcome message is concise and accurately reflects cache total & QPS limits.
  h.tgCalls.length = 0;
  await h.sendTgCommand("/start");
  const startText = String(h.tgCalls.at(-1)?.body.text || "");
  assert.match(startText, /10,000 total req\/day \(incl\. cache\)/);
  assert.match(startText, /3 origin misses\/day/);
  assert.match(startText, /still count toward total &amp; QPS limits/);
  assert.doesNotMatch(startText, /cache hits are free/i);

  // 2. Issue TG API key for @alice, verify ready-to-copy URL & Header in /newkey and /mykey, then make requests.
  await h.sendTgCommand("/newkey");
  const newKeyText = String(h.tgCalls.at(-1)?.body.text || "");
  const key = /hm_[A-Za-z0-9_-]+/.exec(newKeyText)![0]!;
  assert.ok(newKeyText.includes(`https://${key}@hm.amdl.dev`));
  assert.ok(newKeyText.includes(`Authorization: Bearer ${key}`));
  assert.doesNotMatch(newKeyText, /&lt;key&gt;/);

  await h.sendTgCommand("/mykey");
  const myKeyText = String(h.tgCalls.at(-1)?.body.text || "");
  assert.ok(myKeyText.includes(`https://${key}@hm.amdl.dev`));
  assert.ok(myKeyText.includes(`Authorization: Bearer ${key}`));
  assert.doesNotMatch(myKeyText, /&lt;key&gt;/);

  const demoRes = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=77001", {
      headers: { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.77" },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(demoRes.status, 200);

  const pubWp = await handleFetch(
    new Request("https://hm.amdl.dev/webplayback?adamId=77002", {
      headers: { authorization: `Bearer ${key}` },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(pubWp.status, 200);

  // Second identical /webplayback request hits L1 edge cache with @alice identity.
  const pubWpEdge = await handleFetch(
    new Request("https://hm.amdl.dev/webplayback?adamId=77002", {
      headers: { authorization: `Bearer ${key}` },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(pubWpEdge.status, 200);
  assert.equal(pubWpEdge.headers.get("x-relay-cache"), "EDGE-HIT");

  // 3. Verify WAE blobs[9..12] preserve backward compatibility and include accessProfile, host, authTier, userLabel.
  const edgeWae = waePoints.find((p) => p.blobs?.[1] === "EDGE-HIT");
  assert.ok(edgeWae, "expected EDGE-HIT WAE data point");
  assert.equal(edgeWae.blobs?.[9], "public");
  assert.equal(edgeWae.blobs?.[10], "hm.amdl.dev");
  assert.equal(edgeWae.blobs?.[11], "user");
  assert.equal(edgeWae.blobs?.[12], "@alice");

  // 4. Verify metrics flush captures Demo vs Public profile split and extended endpoints (/webplayback).
  const adminHeaders = { authorization: "Bearer super-admin-password" };
  const metricsRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/metrics?range=24h", { headers: adminHeaders }),
    h.env,
  );
  assert.equal(metricsRes.status, 200);
  const metricsJson = (await metricsRes.json()) as {
    ok: boolean;
    telemetry: {
      edgeHits: number;
      endpoints: { m3u8: number; webplayback: number };
      profiles: { demo: number; public: number };
      uniqueClients: number;
    };
  };
  assert.equal(metricsJson.telemetry.endpoints.m3u8, 1);
  assert.equal(metricsJson.telemetry.endpoints.webplayback, 2);
  assert.equal(metricsJson.telemetry.edgeHits, 1);
  assert.equal(metricsJson.telemetry.profiles.demo, 1);
  assert.equal(metricsJson.telemetry.profiles.public, 2);
  assert.ok(metricsJson.telemetry.uniqueClients >= 2);

  // 5. Verify Event Logs expose caller TG identity and are searchable by "@alice".
  const logsRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/logs?q=@alice", { headers: adminHeaders }),
    h.env,
  );
  assert.equal(logsRes.status, 200);
  const logsJson = (await logsRes.json()) as {
    items: Array<{ cacheState: string; detail: { userLabel?: string; tgUsername?: string; accessProfile?: string; host?: string } }>;
  };
  assert.ok(logsJson.items.length >= 2, `expected both relay and edge logs for @alice, got ${logsJson.items.length}`);
  assert.ok(logsJson.items.some((i) => i.cacheState === "EDGE-HIT" && i.detail.userLabel === "@alice"));
  assert.ok(logsJson.items.some((i) => i.cacheState === "MISS" && i.detail.userLabel === "@alice" && i.detail.host === "hm.amdl.dev"));

  // 6. Verify Admin UI HTML renders styled URL input, pool grouping, fallback badge, and log source labels.
  const uiRes = await handleFetch(new Request("https://demo.amdl.dev/admin"), h.env);
  assert.equal(uiRes.status, 200);
  const uiHtml = await uiRes.text();
  assert.match(uiHtml, /input\[type="url"\]/);
  assert.match(uiHtml, /poolGroupAdmin/);
  assert.match(uiHtml, /poolGroupTg/);
  assert.match(uiHtml, /relayFallbackTag/);
  assert.match(uiHtml, /weightPrimaryShare/);
  assert.match(uiHtml, /logsMetaSource/);
});

test("daily-miss-exhausted clients are blocked at Edge with zero DO /relay calls, throttled 429 logs, L1 hits preserved, and unblocked on quota raise", async () => {
  const sharedSql = makeSql();
  const h = makeHarness({
    sql: sharedSql,
    envOverrides: {
      IP_EDGE_QPS: "100",
      IP_ORIGIN_QPS: "100",
      IP_PER_DAY: "2",
      IP_TOTAL_PER_DAY: "100",
    },
  });
  const ipHeaders = {
    origin: "https://demo.amdl.dev",
    "sec-fetch-site": "same-origin",
    "cf-connecting-ip": "2a00:1d35:3d4d:7b00:1111:2222:3333:4444",
  };
  const adminHeaders = { authorization: "Bearer super-admin-password", "content-type": "application/json" };

  // 1. First 2 distinct misses succeed (exhausting IP_PER_DAY = 2) and warm L1 cache for track 88001.
  const r1 = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=88001", { headers: ipHeaders }), h.env, null, { cache: h.cache });
  const r2 = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=88002", { headers: ipHeaders }), h.env, null, { cache: h.cache });
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);

  // 2. 3rd miss hits DO once -> DO returns 429 ip-quota and flags isolate-local edge block immediately.
  const r3 = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=88003", { headers: ipHeaders }), h.env, null, { cache: h.cache });
  assert.equal(r3.status, 429);
  assert.equal(r3.headers.get("x-relay-limit-kind"), "ip-quota");

  // 3. Subsequent 5 misses are blocked right at Edge with ZERO /relay DO calls!
  h.doFetches.length = 0;
  for (let i = 4; i <= 8; i++) {
    const r = await handleFetch(
      new Request(`https://demo.amdl.dev/m3u8?adamId=8800${i}`, { headers: ipHeaders }),
      h.env,
      null,
      { cache: h.cache },
    );
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("x-relay-limit-kind"), "ip-quota");
    assert.ok(Number(r.headers.get("retry-after")) > 0);
  }
  const relayCalls = h.doFetches.filter((p) => p === "/relay");
  assert.equal(relayCalls.length, 0, `expected 0 DO /relay calls while edge-blocked, got: ${h.doFetches.join(",")}`);

  // 4. 60s log throttling collapses the 5 edge 429s into a single edge log row (no SQLite log storm).
  const logsRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/logs?category=edge&status=429", { headers: adminHeaders }),
    h.env,
  );
  const logsJson = (await logsRes.json()) as { items: Array<{ summary: string; detail: { edgeBlocked?: boolean } }> };
  assert.equal(logsJson.items.length, 1);
  assert.equal(logsJson.items[0]?.detail.edgeBlocked, true);

  // 5. L1 cache hit (track 88001) and quota-exempt /status are still served normally!
  const l1Hit = await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=88001", { headers: ipHeaders }), h.env, null, { cache: h.cache });
  assert.equal(l1Hit.status, 200);
  assert.equal(l1Hit.headers.get("x-relay-cache"), "EDGE-HIT");

  const stRes = await handleFetch(new Request("https://demo.amdl.dev/status", { headers: ipHeaders }), h.env, null, { cache: h.cache });
  assert.equal(stRes.status, 200);

  // 6. Fresh cold-start isolate receives dailyMissBlocked via /meta and blocks at Edge on attempt #1 (0 /relay calls).
  const hCold = makeHarness({
    sql: sharedSql,
    envOverrides: {
      IP_EDGE_QPS: "100",
      IP_ORIGIN_QPS: "100",
      IP_PER_DAY: "2",
      IP_TOTAL_PER_DAY: "100",
    },
  });
  const coldBlocked = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=88009", { headers: ipHeaders }),
    hCold.env,
    null,
    { cache: hCold.cache },
  );
  assert.equal(coldBlocked.status, 429);
  assert.equal(coldBlocked.headers.get("x-relay-limit-kind"), "ip-quota");
  assert.equal(hCold.doFetches.filter((p) => p === "/relay").length, 0);

  // 7. Raising ipPerDay in /admin/config invalidates edge block and immediately allows new misses again.
  const raiseRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/config", {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({ ipPerDay: 10 }),
    }),
    h.env,
  );
  assert.equal(raiseRes.status, 200);
  const unblocked = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=88010", { headers: ipHeaders }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(unblocked.status, 200);
});

test("auto-ban escalates 24h -> 7d on sustained 429 bursts, rejects with 403 at Edge, and supports /_admin/bans IPv6 /48 management", async () => {
  let fakeNow = Date.now();
  const sharedSql = makeSql();
  const h = makeHarness({
    sql: sharedSql,
    now: () => fakeNow,
    envOverrides: {
      IP_EDGE_QPS: "1",
      AUTO_BAN_429_THRESHOLD: "3",
      AUTO_BAN_BURST_429_THRESHOLD: "3",
    },
  });
  const adminHeaders = { authorization: "Bearer super-admin-password", "content-type": "application/json" };
  const abuserHeaders = {
    origin: "https://demo.amdl.dev",
    "sec-fetch-site": "same-origin",
    "cf-connecting-ip": "203.0.113.99",
  };
  const pendingWaitUntil: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      pendingWaitUntil.push(p);
    },
  };

  // 1. 1st request succeeds and warms L1; next 3 within same second trigger 429 edge-qps and cross threshold (3).
  const ok1 = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=99101", { headers: abuserHeaders }),
    h.env,
    ctx,
    { cache: h.cache },
  );
  assert.equal(ok1.status, 200);
  for (let i = 0; i < 3; i++) {
    const rl = await handleFetch(
      new Request("https://demo.amdl.dev/m3u8?adamId=99101", { headers: abuserHeaders }),
      h.env,
      ctx,
      { cache: h.cache },
    );
    assert.equal(rl.status, 429);
  }
  await Promise.all(pendingWaitUntil);

  // 2. Subsequent requests (even cached L1 track 99101 and /status) are immediately rejected with 403 ip-banned at Edge (0 DO /relay calls).
  h.doFetches.length = 0;
  const bannedL1 = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=99101", { headers: abuserHeaders }),
    h.env,
    ctx,
    { cache: h.cache },
  );
  const bannedStatus = await handleFetch(
    new Request("https://demo.amdl.dev/status", { headers: abuserHeaders }),
    h.env,
    ctx,
    { cache: h.cache },
  );
  assert.equal(bannedL1.status, 403);
  assert.equal(bannedL1.headers.get("x-relay-limit-kind"), "ip-banned");
  assert.equal(bannedStatus.status, 403);
  assert.equal(bannedStatus.headers.get("x-relay-limit-kind"), "ip-banned");
  assert.equal(h.doFetches.filter((p) => p === "/relay").length, 0);

  // 3. Verify 1st auto-ban is 24h, and repeat strike within 7d escalates to 7d.
  const ban1 = h.coord.tgStore.getBan("203.0.113.99");
  assert.ok(ban1);
  assert.equal(ban1.source, "auto");
  assert.equal(ban1.strikeCount, 1);
  assert.equal(ban1.expiresAt - ban1.bannedAt, 24 * 60 * 60 * 1000);

  fakeNow += 25 * 60 * 60 * 1000;
  const ban2 = h.coord.tgStore.recordAutoBanStrike("203.0.113.99", "Repeat 429 burst", fakeNow);
  assert.ok(ban2);
  assert.equal(ban2.strikeCount, 2);
  assert.equal(ban2.expiresAt - ban2.bannedAt, 7 * 24 * 60 * 60 * 1000);

  // 4. Manual /_admin/bans normalizes IPv6 to /48 and blocks sibling IPv6 addresses at Edge; /_admin/bans/remove unbans immediately.
  const banAdd = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/bans", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        clientKey: "2a00:1d35:3d4d:7b00:aaaa:bbbb:cccc:dddd",
        durationHours: 0,
        permanent: true,
        reason: "Abusive scraper subnet",
      }),
    }),
    h.env,
  );
  assert.equal(banAdd.status, 200);
  const banAddJson = (await banAdd.json()) as { ok: boolean; ban: { clientKey: string; expiresAt: number } };
  assert.equal(banAddJson.ban.clientKey, "2a00:1d35:3d4d::/48");
  assert.equal(banAddJson.ban.expiresAt, 0);

  const siblingBlocked = await handleFetch(
    new Request("https://demo.amdl.dev/status", {
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-origin",
        "cf-connecting-ip": "2a00:1d35:3d4d:9999:1111:2222:3333:4444",
      },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(siblingBlocked.status, 403);
  assert.equal(siblingBlocked.headers.get("x-relay-limit-kind"), "ip-banned");

  const unbanRes = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/bans/remove", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ clientKey: "2a00:1d35:3d4d::/48" }),
    }),
    h.env,
  );
  assert.equal(unbanRes.status, 200);

  const siblingAllowed = await handleFetch(
    new Request("https://demo.amdl.dev/status", {
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-origin",
        "cf-connecting-ip": "2a00:1d35:3d4d:9999:1111:2222:3333:4444",
      },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(siblingAllowed.status, 200);

  // 5. Admin UI embeds ban management form and quick-ban log actions.
  const uiRes = await handleFetch(new Request("https://demo.amdl.dev/admin"), h.env);
  const uiHtml = await uiRes.text();
  assert.match(uiHtml, /banAddForm/);
  assert.match(uiHtml, /data-ban-key/);
});

test("admin can assign unlimited tier to TG users (bypasses per-user limits while tracking usage) and default /license is 200 user / 600 sponsor", async () => {
  const h = makeHarness({
    envOverrides: {
      PUBLIC_USER_EDGE_QPS: "1",
      PUBLIC_USER_ORIGIN_QPS: "1",
      PUBLIC_USER_PER_MINUTE: "1",
      PUBLIC_USER_PER_DAY: "1",
      PUBLIC_USER_TOTAL_PER_DAY: "1",
      PUBLIC_USER_LICENSE_PER_DAY: "200",
    },
  });
  const adminHeaders = { authorization: "Bearer super-admin-password", "content-type": "application/json" };

  // 1. Default /license limits: user = 200, sponsor = 600 (3x multiplier).
  const eff = h.coord.effectiveConfig();
  assert.equal(computeEffectiveUserLimits("user", eff.publicLimits, 24).licensePerDay, 200);
  assert.equal(computeEffectiveUserLimits("sponsor", eff.publicLimits, 24).licensePerDay, 600);
  assert.equal(computeEffectiveUserLimits("unlimited", eff.publicLimits, 24).unlimited, true);

  // 2. Create user key -> set tierOverride to "unlimited" via admin API.
  await h.sendTgCommand("/newkey");
  const key = /hm_[A-Za-z0-9_-]+/.exec(String(h.tgCalls.at(-1)?.body.text || ""))![0]!;

  const setUnlim = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/tg/users/update", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ tgUserId: "42", action: "tier", tierOverride: "unlimited" }),
    }),
    h.env,
  );
  assert.equal(setUnlim.status, 200);
  const setUnlimJson = (await setUnlim.json()) as {
    ok: boolean;
    users: Array<{ tgUserId: string; effectiveTier: string; tierOverride: string; limits: { unlimited: boolean } }>;
  };
  const alice = setUnlimJson.users.find((u) => u.tgUserId === "42");
  assert.equal(alice?.effectiveTier, "unlimited");
  assert.equal(alice?.tierOverride, "unlimited");
  assert.equal(alice?.limits.unlimited, true);

  // 3. Unlimited user makes 5 rapid distinct origin misses (well above QPS=1, RPM=1, day=1, total=1) -> all 5 succeed!
  for (let i = 1; i <= 5; i++) {
    const res = await handleFetch(
      new Request(`https://hm.amdl.dev/m3u8?adamId=6600${i}`, {
        headers: { authorization: `Bearer ${key}` },
      }),
      h.env,
      null,
      { cache: h.cache },
    );
    assert.equal(res.status, 200, `expected 200 for unlimited user on request #${i}, got ${res.status}`);
  }

  // 4. Usage is still accurately recorded and /quota reports Unlimited without upgrade nag.
  const usage = h.coord.tgStore.getDailyUsage("42");
  assert.equal(usage.totalMiss, 5);
  assert.equal(usage.totalRequests, 5);

  h.tgCalls.length = 0;
  await h.sendTgCommand("/quota");
  const quotaText = String(h.tgCalls.at(-1)?.body.text || "");
  assert.match(quotaText, /group <code>unlimited<\/code>/);
  assert.match(quotaText, /<b>5<\/b> \/ Unlimited/);
  assert.match(quotaText, /Rate: Unlimited/);
  assert.match(quotaText, /\/license: <b>0<\/b> \/ Unlimited/);
  assert.doesNotMatch(quotaText, /Tip: you are on the default quota/);

  // 5. Admin UI renders the unlimited tier option.
  const uiRes = await handleFetch(new Request("https://demo.amdl.dev/admin"), h.env);
  const uiHtml = await uiRes.text();
  assert.match(uiHtml, /value="unlimited"/);
  assert.match(uiHtml, /tgTierUnlimited/);
});

test("media cache survives source pool / statusEpoch / account delete changes, uses tiered L2 capacity & extended TTLs, and sweeps stale-epoch zombies", async () => {
  const sql = makeSql();
  const h = makeHarness({ sql });
  const adminHeaders = { authorization: "Bearer super-admin-password", "content-type": "application/json" };
  const demoHeaders = { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin" };

  // 1. Verify expanded small-object RAM LRU (16,384 entries / 12 MiB) and tiered SQLite capacity (1.51M entries / 1.5 GiB).
  const stats = h.coord.l2.stats();
  assert.equal(stats.maxMemoryEntries, 16_384);
  assert.equal(stats.maxMemoryBytes, 12 * 1024 * 1024);
  assert.equal(stats.maxSqliteEntries, 1_510_000);
  assert.equal(stats.maxSqliteBytes, 1_500 * 1024 * 1024);
  assert.equal(stats.tiers.key.maxEntries, 1_000_000);
  assert.equal(stats.tiers.media.maxEntries, 300_000);
  assert.equal(stats.tiers.large.maxEntries, 200_000);

  const keyRoute = parseWrapperRoute(
    new URL("https://demo.amdl.dev/key?adamId=55555&uri=skd://itunes.apple.com/P55555/s1/e1&format=aes128cbc"),
  );
  assert.equal(keyRoute.ok, true);
  if (keyRoute.ok) {
    assert.equal(keyRoute.doTTL, 365 * 86400);
    assert.equal(keyRoute.edgeTTL, 30 * 86400);
    assert.equal(keyRoute.browserTTL, 86400);
  }

  const m3u8Route = parseWrapperRoute(new URL("https://demo.amdl.dev/m3u8?adamId=55555"));
  assert.equal(m3u8Route.ok, true);
  if (m3u8Route.ok) {
    assert.equal(m3u8Route.edgeTTL, 72 * 3600);
    assert.equal(m3u8Route.doTTL, 14 * 86400);
  }

  const wpRoute = parseWrapperRoute(new URL("https://demo.amdl.dev/webplayback?adamId=55555"));
  assert.equal(wpRoute.ok, true);
  if (wpRoute.ok) {
    assert.equal(wpRoute.edgeTTL, 72 * 3600);
    assert.equal(wpRoute.doTTL, 14 * 86400);
  }

  const lyricsRoute = parseWrapperRoute(new URL("https://demo.amdl.dev/lyrics?adamId=55555"));
  assert.equal(lyricsRoute.ok, true);
  if (lyricsRoute.ok) {
    assert.equal(lyricsRoute.edgeTTL, 7 * 86400);
    assert.equal(lyricsRoute.doTTL, 30 * 86400);
  }

  const classicRoute = parseWrapperRoute(new URL("https://demo.amdl.dev/classic?adamId=55555"));
  assert.equal(classicRoute.ok, true);
  if (classicRoute.ok) {
    assert.equal(classicRoute.edgeTTL, 6 * 3600);
    assert.equal(classicRoute.doTTL, 24 * 3600);
  }

  // 2. Warm both /key and /status in L2 & L1.
  const k1 = await handleFetch(
    new Request("https://demo.amdl.dev/key?adamId=55555&uri=skd://itunes.apple.com/P55555/s1/e1&format=aes128cbc", {
      headers: demoHeaders,
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(k1.status, 200);
  const s1 = await handleFetch(
    new Request("https://demo.amdl.dev/status", { headers: demoHeaders }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(s1.status, 200);
  const prevCacheEpoch = h.coord.effectiveConfig().cacheEpoch;
  const prevStatusEpoch = h.coord.effectiveConfig().statusEpoch;

  // 3. Adding a new relay source bumps statusEpoch ONLY (media cacheEpoch stays unchanged!).
  const addRelay = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/relays/save", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Extra Relay", url: "https://extra.example", regions: ["gb"] }),
    }),
    h.env,
  );
  assert.equal(addRelay.status, 200);
  assert.equal(h.coord.effectiveConfig().cacheEpoch, prevCacheEpoch);
  assert.equal(h.coord.effectiveConfig().statusEpoch, prevStatusEpoch + 1);

  // 3b. Deleting a native account also bumps statusEpoch ONLY (never wipes media cacheEpoch!).
  const delAcc = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/accounts/delete", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ id: "jp-native" }),
    }),
    h.env,
  );
  assert.equal(delAcc.status, 200);
  assert.equal(h.coord.effectiveConfig().cacheEpoch, prevCacheEpoch);
  assert.equal(h.coord.effectiveConfig().statusEpoch, prevStatusEpoch + 2);

  // /key still hits L1 (and L2) with ZERO origin miss, while /status refreshes with new statusEpoch!
  const k2 = await handleFetch(
    new Request("https://demo.amdl.dev/key?adamId=55555&uri=skd://itunes.apple.com/P55555/s1/e1&format=aes128cbc", {
      headers: demoHeaders,
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(k2.status, 200);
  assert.equal(k2.headers.get("x-relay-cache"), "EDGE-HIT");

  const k2Do = await handleFetch(
    new Request("https://demo.amdl.dev/key?adamId=55555&uri=skd://itunes.apple.com/P55555/s1/e1&format=aes128cbc", {
      headers: demoHeaders,
    }),
    h.env,
    null,
    { cache: null },
  );
  assert.equal(k2Do.status, 200);
  assert.equal(k2Do.headers.get("x-relay-cache"), "DO-HIT");

  const s2 = await handleFetch(
    new Request("https://demo.amdl.dev/status", { headers: demoHeaders }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(s2.status, 200);
  assert.equal(s2.headers.get("x-relay-cache"), "MISS");

  // 4. Stale-epoch zombie rows in L2 SQLite are automatically removed by sweep().
  const now = Date.now();
  await h.coord.l2.set("e999:https://hiro-manager-cache.internal/v1/key?adamId=old", { status: 200, bodyText: "{}" }, 86400, now);
  await h.coord.l2.set("s0:https://hiro-manager-cache.internal/v1/status", { status: 200, bodyText: "{}" }, 86400, now);
  const curCfg = h.coord.effectiveConfig();
  h.coord.l2.sweep(now, { mediaEpoch: curCfg.cacheEpoch, statusEpoch: curCfg.statusEpoch });
  assert.equal(await h.coord.l2.get("e999:https://hiro-manager-cache.internal/v1/key?adamId=old", now), null);
  assert.equal(await h.coord.l2.get("s0:https://hiro-manager-cache.internal/v1/status", now), null);
  assert.ok(h.coord.l2.stats(now).sqliteEntries >= 1);

  // 5. Explicit /_admin/cache/purge bumps cacheEpoch and clears media cache.
  const purge = await handleFetch(
    new Request("https://demo.amdl.dev/_admin/cache/purge", { method: "POST", headers: adminHeaders, body: "{}" }),
    h.env,
  );
  assert.equal(purge.status, 200);
  assert.equal(h.coord.effectiveConfig().cacheEpoch, prevCacheEpoch + 1);
  assert.equal(h.coord.l2.stats().sqliteEntries, 0);
});

test("tiered auto-ban keeps strict 429 threshold for brute-force & daily exhaustion, relaxes minute/QPS bursts, and exempts global saturation", async () => {
  const sharedSql = makeSql();
  const h = makeHarness({
    sql: sharedSql,
    envOverrides: {
      IP_EDGE_QPS: "50",
      IP_ORIGIN_QPS: "50",
      IP_PER_MINUTE: "1",
      IP_PER_DAY: "100",
      PUBLIC_INVALID_KEY_QPS: "1",
      AUTO_BAN_429_THRESHOLD: "3",
      AUTO_BAN_BURST_429_THRESHOLD: "6",
    },
  });
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); } };

  // 1. Per-minute ip-quota (Demo gentle nudge) NEVER auto-bans even after repeated 429s.
  const demoIp = "198.51.100.77";
  const demoHdrs = { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": demoIp };
  const firstOk = await handleFetch(
    new Request("https://demo.amdl.dev/m3u8?adamId=77001", { headers: demoHdrs }),
    h.env,
    ctx,
    { cache: null },
  );
  assert.equal(firstOk.status, 200);
  for (let i = 0; i < 10; i++) {
    const r = await handleFetch(
      new Request(`https://demo.amdl.dev/m3u8?adamId=${77010 + i}`, { headers: demoHdrs }),
      h.env,
      ctx,
      { cache: null },
    );
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("x-relay-limit-kind"), "ip-quota");
  }
  await Promise.all(pending);
  assert.equal(h.coord.tgStore.getBan(demoIp), null);

  // 2. invalid-key-qps (strict tier = 3): still auto-bans after 3 strikes.
  const scannerIp = "198.51.100.88";
  const scanHdrs = { "cf-connecting-ip": scannerIp };
  const s401 = await handleFetch(new Request("https://hm.amdl.dev/status", { headers: scanHdrs }), h.env, ctx, { cache: null });
  assert.equal(s401.status, 401);
  for (let i = 0; i < 3; i++) {
    const s429 = await handleFetch(new Request("https://hm.amdl.dev/status", { headers: scanHdrs }), h.env, ctx, { cache: null });
    assert.equal(s429.status, 429);
    assert.equal(s429.headers.get("x-relay-limit-kind"), "invalid-key-qps");
  }
  await Promise.all(pending);
  const scanBan = h.coord.tgStore.getBan(scannerIp);
  assert.ok(scanBan);
  assert.match(scanBan.reason, /invalid-key-qps/);

  // 3. Daily-miss exhaustion (strict tier = 3): bans after 3 strikes with ip-daily-miss reason.
  const hDaily = makeHarness({
    envOverrides: {
      IP_EDGE_QPS: "50",
      IP_ORIGIN_QPS: "50",
      IP_PER_MINUTE: "50",
      IP_PER_DAY: "1",
      AUTO_BAN_429_THRESHOLD: "3",
      AUTO_BAN_BURST_429_THRESHOLD: "10",
    },
  });
  const dailyIp = "198.51.100.89";
  const dailyHdrs = { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": dailyIp };
  assert.equal(
    (await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=89001", { headers: dailyHdrs }), hDaily.env, ctx, { cache: null })).status,
    200,
  );
  for (let i = 0; i < 3; i++) {
    const r = await handleFetch(
      new Request(`https://demo.amdl.dev/m3u8?adamId=${89010 + i}`, { headers: dailyHdrs }),
      hDaily.env,
      ctx,
      { cache: null },
    );
    assert.equal(r.status, 429);
  }
  await Promise.all(pending);
  const dailyBan = hDaily.coord.tgStore.getBan(dailyIp);
  assert.ok(dailyBan);
  assert.match(dailyBan.reason, /ip-daily-miss/);

  // 4. Global pool saturation (global-per-minute) NEVER auto-bans a client.
  const hGlobal = makeHarness({
    envOverrides: {
      IP_EDGE_QPS: "50",
      IP_ORIGIN_QPS: "50",
      IP_PER_MINUTE: "50",
      GLOBAL_PER_MINUTE: "1",
      AUTO_BAN_429_THRESHOLD: "2",
      AUTO_BAN_BURST_429_THRESHOLD: "2",
    },
  });
  const innocentIp = "198.51.100.90";
  const innocentHdrs = { origin: "https://demo.amdl.dev", "sec-fetch-site": "same-origin", "cf-connecting-ip": innocentIp };
  assert.equal(
    (await handleFetch(new Request("https://demo.amdl.dev/m3u8?adamId=90001", { headers: innocentHdrs }), hGlobal.env, ctx, { cache: null })).status,
    200,
  );
  for (let i = 0; i < 5; i++) {
    const r = await handleFetch(
      new Request(`https://demo.amdl.dev/m3u8?adamId=${90010 + i}`, { headers: innocentHdrs }),
      hGlobal.env,
      ctx,
      { cache: null },
    );
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("x-relay-limit-kind"), "global-per-minute");
  }
  await Promise.all(pending);
  assert.equal(hGlobal.coord.tgStore.getBan(innocentIp), null);
});
