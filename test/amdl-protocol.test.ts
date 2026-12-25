import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { CONNECT_TICKET_TTL_MS } from "../src/connect-protocol.ts";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { NativeEngineLike, NativeWrapperResponse } from "../src/native-engine.ts";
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
    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;
}

class StubNativeEngine implements NativeEngineLike {
  accounts = new Map<string, NativeAccountView>();
  constructor(initial: NativeAccountView[]) {
    for (const a of initial) this.accounts.set(a.id, a);
  }
  async listAccounts(): Promise<NativeAccountView[]> {
    return [...this.accounts.values()];
  }
  async loginAccount() {
    return { ok: false, status: 400, msg: "not used" };
  }
  async importAccount() {
    return { ok: false, status: 400, msg: "not used" };
  }
  async exportAccount(): Promise<never> {
    throw new Error("not used");
  }
  async setDefaultAccount() {
    return this.listAccounts();
  }
  async removeAccount(id: string): Promise<NativeAccountView[]> {
    this.accounts.delete(id);
    return this.listAccounts();
  }
  async checkAccount(id: string) {
    return { valid: this.accounts.has(id), subscription: { active: true } };
  }
  async listDeviceSlots() {
    return { slots: [] } as never;
  }
  async removeDeviceSlot() {
    return { slots: [] } as never;
  }
  async executeWrapperRequest(): Promise<NativeWrapperResponse> {
    return {
      status: 200,
      contentType: "application/json; charset=utf-8",
      bodyText: JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true } }),
      keyFormat: "",
    };
  }
}

function makeHarness(initialNow = 1_760_000_000_000) {
  let nowMs = initialNow;
  const sql = makeSql();
  const cache = makeMemoryCache();
  const tgCalls: TgCall[] = [];
  const nativeEngine = new StubNativeEngine([
    {
      id: "acc-jp",
      username: "jp@example.com",
      region: "jp",
      dsid: "1001",
      storefront: "143462-1,31",
      isDefault: true,
      hasAmpToken: true,
      guid: "guid-jp",
      subscription: { active: true },
    },
    {
      id: "acc-us",
      username: "us@example.com",
      region: "us",
      dsid: "1002",
      storefront: "143441-1,31",
      isDefault: false,
      hasAmpToken: true,
      guid: "guid-us",
      subscription: { active: true },
    },
    {
      id: "acc-cn",
      username: "cn@example.com",
      region: "cn",
      dsid: "1003",
      storefront: "143465-2,31",
      isDefault: false,
      hasAmpToken: true,
      guid: "guid-cn",
      subscription: { active: true },
    },
    {
      id: "acc-gb",
      username: "gb@example.com",
      region: "gb",
      dsid: "1004",
      storefront: "143444-1,31",
      isDefault: false,
      hasAmpToken: true,
      guid: "guid-gb",
      subscription: { active: true },
    },
  ]);

  const baseEnv: WorkerEnv = {
    ADMIN_PASSWORD: "secret-admin-password",
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
    PUBLIC_API_HOSTS: "hm.amdl.dev",
    PUBLIC_API_BASE_URL: "https://hm.amdl.dev",
    TG_BOT_TOKEN: "123456:TEST_TOKEN",
    TG_WEBHOOK_SECRET: "wh-secret-123",
    TG_BOT_USERNAME: "amdl_app",
    TG_KEY_SECRET: "enc-secret-test-key",
  };

  const coordinator = new HiroManagerCoordinator(baseEnv, {
    sql,
    nativeEngine,
    fetchImpl: makeFakeTelegramFetch(tgCalls),
    now: () => nowMs,
  });

  const ns: DurableObjectNamespaceLike = {
    idFromName: (name) => name,
    get: () => ({ fetch: (input, init) => coordinator.handle(new Request(input, init)) }),
  };

  const env: WorkerEnv = { ...baseEnv, HIRO_MANAGER: ns };
  return {
    env,
    cache,
    tgCalls,
    coordinator,
    advanceMs(delta: number) {
      nowMs += delta;
    },
    getNow() {
      return nowMs;
    },
  };
}

test("GET /status advertises per-profile & per-tier limits without leaking across L1 cache hits", async () => {
  const h = makeHarness();

  // Create three TG users: default user, sponsor, and unlimited.
  const uUser = await h.coordinator.tgStore.getOrCreateUser(
    { tgUserId: "101", tgUsername: "normal_user", tgDisplayName: "Normal" },
    "enc-secret-test-key",
    h.getNow(),
  );
  const uSponsor = await h.coordinator.tgStore.getOrCreateUser(
    { tgUserId: "102", tgUsername: "sponsor_user", tgDisplayName: "Sponsor" },
    "enc-secret-test-key",
    h.getNow(),
  );
  h.coordinator.tgStore.setUserTierOverride("102", "sponsor", h.getNow());
  const uUnlimited = await h.coordinator.tgStore.getOrCreateUser(
    { tgUserId: "103", tgUsername: "vip_user", tgDisplayName: "VIP" },
    "enc-secret-test-key",
    h.getNow(),
  );
  h.coordinator.tgStore.setUserTierOverride("103", "unlimited", h.getNow());

  // 1. Demo /status (4 native sources => globalConcurrency = 16; demo ipConcurrency = 6)
  const demoRes = await handleFetch(
    new Request("https://demo.amdl.dev/status", {
      headers: {
        origin: "https://demo.amdl.dev",
        "sec-fetch-site": "same-origin",
        "cf-connecting-ip": "198.51.100.10",
      },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(demoRes.status, 200);
  const demoBody = (await demoRes.json()) as { data: { limits?: Record<string, unknown> } };
  assert.deepEqual(demoBody.data.limits, {
    maxConcurrency: 6,
    maxRequestsPerSecond: 5,
    maxRequestsPerMinute: 360,
    edgeRequestsPerSecond: 30,
    tier: "demo",
  });

  // 2. Public user /status (populates L1 cache with stripped body, returns user limits + no-store)
  const userRes = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: {
        authorization: `Bearer ${uUser.apiKey}`,
        "cf-connecting-ip": "198.51.100.11",
      },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(userRes.status, 200);
  assert.equal(userRes.headers.get("cache-control"), "no-store");
  const userBody = (await userRes.json()) as { data: { limits?: Record<string, unknown> } };
  assert.deepEqual(userBody.data.limits, {
    maxConcurrency: 8,
    maxRequestsPerSecond: 5,
    maxRequestsPerMinute: 360,
    edgeRequestsPerSecond: 30,
    tier: "user",
  });

  // 3. Public sponsor /status hits L1 EDGE-HIT yet receives sponsor limits (no cross-tier bleed!)
  const sponsorRes = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: {
        authorization: `Bearer ${uSponsor.apiKey}`,
        "cf-connecting-ip": "198.51.100.12",
      },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(sponsorRes.status, 200);
  assert.equal(sponsorRes.headers.get("x-relay-cache"), "EDGE-HIT");
  assert.equal(sponsorRes.headers.get("cache-control"), "no-store");
  const sponsorBody = (await sponsorRes.json()) as { data: { limits?: Record<string, unknown> } };
  // 4 native accounts => globalConcurrency = 16 => floor(16 * 0.5) = 8 => sponsor conc = 8, sustained RPS = 10 (720 RPM * 0.85 / 60)
  assert.deepEqual(sponsorBody.data.limits, {
    maxConcurrency: 8,
    maxRequestsPerSecond: 10,
    maxRequestsPerMinute: 720,
    edgeRequestsPerSecond: 60,
    tier: "sponsor",
  });

  // 4. Public unlimited /status hits L1 EDGE-HIT and omits per-user RPS caps while keeping globalConcurrency
  const unlimitedRes = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: {
        authorization: `Bearer ${uUnlimited.apiKey}`,
        "cf-connecting-ip": "198.51.100.13",
      },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(unlimitedRes.status, 200);
  assert.equal(unlimitedRes.headers.get("x-relay-cache"), "EDGE-HIT");
  const unlimitedBody = (await unlimitedRes.json()) as { data: { limits?: Record<string, unknown> } };
  assert.deepEqual(unlimitedBody.data.limits, {
    maxConcurrency: 16,
    tier: "unlimited",
  });
});

test("TG Bot emits reusable direct-token connect buttons, hash bridge keeps token client-side, and ticket redeem remains compatible", async () => {
  const h = makeHarness();

  const sendBotCmd = async (text: string, msgId: number) => {
    const res = await handleFetch(
      new Request("https://hm.amdl.dev/_tg/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wh-secret-123",
        },
        body: JSON.stringify({
          update_id: msgId,
          message: {
            message_id: msgId,
            from: { id: 55501, username: "alice", first_name: "Alice" },
            chat: { id: 55501, type: "private" },
            text,
          },
        }),
      }),
      h.env,
      null,
      { cache: h.cache },
    );
    assert.equal(res.status, 200);
  };

  // /newkey attaches two reusable direct-token buttons in URL fragments (no expiry).
  await sendBotCmd("/newkey", 1);
  const newKeyMsg = h.tgCalls.find((c) => c.method === "sendMessage");
  assert.ok(newKeyMsg);
  const newKeyText = String(newKeyMsg.body.text || "");
  assert.ok(newKeyText.includes("AMDL 2.7.3+"));
  assert.ok(!newKeyText.includes("expire"));
  const keyboard = (
    newKeyMsg.body.reply_markup as { inline_keyboard?: Array<Array<{ text: string; url: string }>> }
  )?.inline_keyboard;
  assert.ok(keyboard?.[0]?.[0]);
  assert.equal(keyboard[0][0].text, "Open in AMDL");
  const connectUrl = new URL(keyboard[0][0].url);
  assert.equal(connectUrl.origin, "https://hm.amdl.dev");
  assert.equal(connectUrl.pathname, "/connect");
  assert.equal(connectUrl.search, "");
  assert.ok(connectUrl.hash.startsWith("#token=hm_"));
  const directToken = new URLSearchParams(connectUrl.hash.slice(1)).get("token") || "";
  assert.ok(directToken.startsWith("hm_"));

  assert.ok(keyboard[0][1]);
  assert.equal(keyboard[0][1].text, "Open in Web Demo");
  const demoConnectUrl = new URL(keyboard[0][1].url);
  assert.equal(demoConnectUrl.origin, "https://demo.amdl.dev");
  assert.equal(demoConnectUrl.search, "");
  assert.ok(demoConnectUrl.hash.startsWith("#wrapper-connect?"));
  const demoParams = new URLSearchParams(demoConnectUrl.hash.slice("#wrapper-connect?".length));
  assert.equal(demoParams.get("server"), "https://hm.amdl.dev");
  assert.equal(demoParams.get("token"), directToken);

  // Direct token works immediately on GET /status.
  const directStatusRes = await handleFetch(
    new Request("https://hm.amdl.dev/status", {
      headers: { authorization: `Bearer ${directToken}`, "cf-connecting-ip": "198.51.100.19" },
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(directStatusRes.status, 200);

  // GET /connect (hash mode) serves client-side fragment bridge with strict security headers.
  const hashBridgeRes = await handleFetch(new Request("https://hm.amdl.dev/connect"), h.env, null, {
    cache: h.cache,
  });
  assert.equal(hashBridgeRes.status, 200);
  assert.equal(hashBridgeRes.headers.get("cache-control"), "no-store");
  assert.equal(hashBridgeRes.headers.get("referrer-policy"), "no-referrer");
  assert.equal(hashBridgeRes.headers.get("x-robots-tag"), "noindex, nofollow");
  const hashBridgeHtml = await hashBridgeRes.text();
  assert.ok(hashBridgeHtml.includes("2.7.3+"));
  assert.ok(hashBridgeHtml.includes("amdl://wrapper/connect?server="));
  assert.ok(hashBridgeHtml.includes("history.replaceState"));

  // Legacy/optional one-time ticket mode continues to work end-to-end.
  const ticket = h.coordinator.issueConnectTicket("55501");
  assert.ok(ticket && ticket.startsWith("ctk_"));

  // Demo host rejects /connect/* and /connect/redeem with 404.
  const demoBridge = await handleFetch(
    new Request(`https://demo.amdl.dev/connect/${ticket}`),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(demoBridge.status, 404);
  const demoRedeem = await handleFetch(
    new Request("https://demo.amdl.dev/connect/redeem", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ticket }),
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(demoRedeem.status, 404);

  // Ticket bridge page renders amdl:// deep link and does NOT burn the ticket.
  for (let i = 0; i < 2; i++) {
    const bridgeRes = await handleFetch(new Request(`https://hm.amdl.dev/connect/${ticket}`), h.env, null, {
      cache: h.cache,
    });
    assert.equal(bridgeRes.status, 200);
    assert.equal(bridgeRes.headers.get("cache-control"), "no-store");
    const html = await bridgeRes.text();
    const expectedDeepLink = `amdl://wrapper/connect?server=${encodeURIComponent("https://hm.amdl.dev")}&amp;ticket=${encodeURIComponent(ticket)}`;
    assert.ok(html.includes(expectedDeepLink), "bridge HTML must include escaped amdl:// deep link");
  }

  // POST /connect/redeem succeeds once and returns the user's real API key + limits.
  const redeemRes = await handleFetch(
    new Request("https://hm.amdl.dev/connect/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.20" },
      body: JSON.stringify({ ticket }),
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(redeemRes.status, 200);
  assert.equal(redeemRes.headers.get("cache-control"), "no-store");
  const redeemed = (await redeemRes.json()) as {
    code: number;
    data: { address: string; token: string; name: string; tier: string; limits: { maxConcurrency: number } };
  };
  assert.equal(redeemed.code, 0);
  assert.equal(redeemed.data.address, "https://hm.amdl.dev");
  assert.equal(redeemed.data.token, directToken);
  assert.equal(redeemed.data.tier, "user");
  assert.equal(redeemed.data.limits.maxConcurrency, 8);

  // Replaying the same ticket fails with 410 (burned on first redeem).
  const replayRes = await handleFetch(
    new Request("https://hm.amdl.dev/connect/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.20" },
      body: JSON.stringify({ ticket }),
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(replayRes.status, 410);

  // /revoke rotates the direct token in buttons and invalidates any outstanding tickets.
  const staleTicket = h.coordinator.issueConnectTicket("55501");
  assert.ok(staleTicket);
  h.tgCalls.length = 0;
  await sendBotCmd("/revoke", 3);
  const revokeUrl =
    (
      h.tgCalls.find((c) => c.method === "sendMessage")?.body.reply_markup as {
        inline_keyboard?: Array<Array<{ url: string }>>;
      }
    )?.inline_keyboard?.[0]?.[0]?.url || "";
  const rotatedToken = new URLSearchParams(new URL(revokeUrl).hash.slice(1)).get("token") || "";
  assert.ok(rotatedToken.startsWith("hm_"));
  assert.notEqual(rotatedToken, directToken);

  const staleRes = await handleFetch(
    new Request("https://hm.amdl.dev/connect/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.21" },
      body: JSON.stringify({ ticket: staleTicket }),
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(staleRes.status, 410);

  // Advancing time past CONNECT_TICKET_TTL_MS expires newly issued tickets.
  const freshTicket = h.coordinator.issueConnectTicket("55501");
  assert.ok(freshTicket);
  h.advanceMs(CONNECT_TICKET_TTL_MS + 1_000);
  const expiredRes = await handleFetch(
    new Request("https://hm.amdl.dev/connect/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.22" },
      body: JSON.stringify({ ticket: freshTicket }),
    }),
    h.env,
    null,
    { cache: h.cache },
  );
  assert.equal(expiredRes.status, 410);
});
