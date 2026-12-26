import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { checkAdminAuth, issueAdminCookie } from "../src/admin-auth.ts";
import { SqliteStateStore } from "../src/do-store.ts";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import { NativeWrapperEngine } from "../src/native-engine.ts";
import type { SqlStorageLike, WorkerEnv } from "../src/types.ts";
import { handleFetch } from "../src/worker.ts";
import { WorkersHttpClient } from "../src/workers-http.ts";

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

test("admin panel fails closed without ADMIN_PASSWORD, signs HttpOnly cookies, and rejects cross-origin CSRF", async () => {
  const coordinator = new HiroManagerCoordinator({}, { sql: makeDoSqlAdapter() });
  const disabledEnv = makeEnv(coordinator, { ADMIN_PASSWORD: "" });

  const sessOff = await handleFetch(new Request("https://hiro.example/_admin/auth/session"), disabledEnv);
  assert.equal(sessOff.status, 200);
  assert.equal(((await sessOff.json()) as { enabled: boolean }).enabled, false);

  const apiOff = await handleFetch(new Request("https://hiro.example/_admin/overview"), disabledEnv);
  assert.equal(apiOff.status, 503);

  const env = makeEnv(coordinator);
  const badLogin = await handleFetch(
    new Request("https://hiro.example/_admin/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://hiro.example" },
      body: JSON.stringify({ password: "wrong" }),
    }),
    env,
  );
  assert.equal(badLogin.status, 401);

  const goodLogin = await handleFetch(
    new Request("https://hiro.example/_admin/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://hiro.example" },
      body: JSON.stringify({ password: "super-secret-admin-pass" }),
    }),
    env,
  );
  assert.equal(goodLogin.status, 200);
  const setCookie = goodLogin.headers.get("set-cookie") || "";
  assert.match(setCookie, /hiro_manager_admin=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookiePair = setCookie.split(";")[0]!;

  const csrf = await handleFetch(
    new Request("https://hiro.example/_admin/cache/purge", {
      method: "POST",
      headers: { cookie: cookiePair, origin: "https://evil.example", "content-type": "application/json" },
      body: "{}",
    }),
    env,
  );
  assert.equal(csrf.status, 403);

  const okPurge = await handleFetch(
    new Request("https://hiro.example/_admin/cache/purge", {
      method: "POST",
      headers: {
        cookie: cookiePair,
        origin: "https://hiro.example",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      },
      body: "{}",
    }),
    env,
  );
  assert.equal(okPurge.status, 200);

  const bearer = await checkAdminAuth(
    new Request("https://hiro.example/_admin/overview", {
      headers: { authorization: "Bearer super-secret-admin-pass" },
    }),
    env,
  );
  assert.equal(bearer.ok, true);

  const localCookie = await issueAdminCookie(new Request("http://127.0.0.1:8787/_admin/auth/login"), env);
  assert.ok(!localCookie.includes("Secure"));
});

test("Cloudflare Access uses the current invocation's verified email for admin HTML, sessions and APIs", async () => {
  const settings = {
    ADMIN_PASSWORD: "",
    ALLOW_CF_ACCESS: "true",
    MOUNT_PREFIX: "/wrapper",
    PUBLIC_API_HOSTS: "hm.example",
  };
  const env = makeEnv(new HiroManagerCoordinator(settings, { sql: makeDoSqlAdapter() }), settings);
  const headers = { "cf-access-authenticated-user-email": "untrusted@example.com" };
  const ctx = { access: { aud: "admin", getIdentity: async () => ({ email: "admin@example.com" }) } };
  for (const base of ["https://hiro.example", "https://demo.amdl.dev/wrapper"]) {
    const page = new Request(base + "/admin", { headers });
    const session = new Request(base + "/_admin/auth/session", { headers });
    const overview = new Request(base + "/_admin/overview", { headers });
    assert.match(await (await handleFetch(page, env, ctx)).text(), /data-admin-auth="1"/);
    assert.deepEqual(await (await handleFetch(session, env, ctx)).json(), {
      ok: true, enabled: true, authenticated: true, user: "admin@example.com", method: "cf-access",
    });
    assert.equal((await handleFetch(overview, env, ctx)).status, 200);
    const sameOrigin = new Request(base + "/_admin/cache/purge", {
      method: "POST", headers: { origin: new URL(base).origin }, body: "{}",
    });
    assert.equal((await handleFetch(sameOrigin, env, ctx)).status, 200);

    assert.match(await (await handleFetch(page, env)).text(), /data-admin-auth="0"/);
    assert.deepEqual(await (await handleFetch(session, env)).json(), {
      ok: true, enabled: true, authenticated: false,
    });
    assert.equal((await handleFetch(overview, env)).status, 401);
    const write = new Request(base + "/_admin/cache/purge", {
      method: "POST", headers: { origin: "https://other.example" }, body: "{}",
    });
    assert.equal((await handleFetch(write, env, ctx)).status, 403);
  }
  assert.equal((await handleFetch(new Request("https://hm.example/_admin/overview"), env, ctx)).status, 404);
});

test("Cloudflare Access fails closed on missing identity and reports identity lookup failures", async () => {
  const env = { ALLOW_CF_ACCESS: "true" };
  const request = new Request("https://hiro.example/_admin/overview", {
    headers: { "cf-access-authenticated-user-email": "untrusted@example.com" },
  });
  for (const identity of [undefined, {}, { email: "  " }]) {
    const ctx = { access: { aud: "admin", getIdentity: async () => identity } };
    assert.equal((await handleFetch(request, env, ctx)).status, 401);
  }
  const ctx = { access: { aud: "admin", getIdentity: async () => { throw new Error("identity unavailable"); } } };
  for (const path of ["/admin", "/_admin/auth/session", "/_admin/overview"]) {
    const res = await handleFetch(new Request("https://hiro.example" + path), env, ctx);
    assert.equal(res.status, 503);
  }
  const passwordOnly = { ADMIN_PASSWORD: "secret", ALLOW_CF_ACCESS: "false" };
  assert.equal((await handleFetch(request, passwordOnly, ctx)).status, 401);
});

test("root path redirects GET/HEAD directly to /admin while preserving query string and rejecting non-read methods", async () => {
  const coordinator = new HiroManagerCoordinator({}, { sql: makeDoSqlAdapter() });
  const env = makeEnv(coordinator);

  const rootGet = await handleFetch(new Request("https://hiro.example/"), env);
  assert.equal(rootGet.status, 302);
  assert.equal(rootGet.headers.get("location"), "/admin");
  assert.equal(rootGet.headers.get("cache-control"), "no-store");

  const rootWithQuery = await handleFetch(new Request("https://hiro.example/?lang=zh"), env);
  assert.equal(rootWithQuery.status, 302);
  assert.equal(rootWithQuery.headers.get("location"), "/admin?lang=zh");

  const rootHead = await handleFetch(new Request("https://hiro.example/", { method: "HEAD" }), env);
  assert.equal(rootHead.status, 302);
  assert.equal(rootHead.headers.get("location"), "/admin");

  const rootPost = await handleFetch(new Request("https://hiro.example/", { method: "POST" }), env);
  assert.equal(rootPost.status, 405);

  const nonRootNoOrigin = await handleFetch(new Request("https://hiro.example/status"), env);
  assert.equal(nonRootNoOrigin.status, 403);
});

test("SqliteStateStore persists native accounts across NativeWrapperEngine reloads", async () => {
  const sql = makeDoSqlAdapter();
  const e1 = new NativeWrapperEngine({ http: new WorkersHttpClient(), stateStore: new SqliteStateStore(sql) });
  const imp = await e1.importAccount({
    username: "jp@example.com",
    region: "jp",
    device: {
      android_id: "0123456789abcdef",
      device_id: "0123456789abcdef",
      store_guid: "0123456789ABCDEF",
      guid: "0123456789ABCDEF",
      storefront: "143462-9,29",
      state: { profile: 0, profile_data: "AA==", secondary: "BB==", encrypted_seed: "CC==", extra_data: "DD==" },
    },
    session: { dsid: "123456789", passwordToken: "tok", storefront: "143462-9,29" },
  });
  assert.equal(imp.ok, true);

  const e2 = new NativeWrapperEngine({ http: new WorkersHttpClient(), stateStore: new SqliteStateStore(sql) });
  const list = await e2.listAccounts();
  assert.equal(list.length, 1);
  assert.equal(list[0]!.username, "jp@example.com");
  assert.equal(list[0]!.region, "jp");
});

test("WorkersHttpClient preserves Set-Cookie across redirects and routes Apple GSA hosts through TLS socket", async () => {
  const seenUrls: string[] = [];
  let gsaConnected = false;

  const client = new WorkersHttpClient({
    fetchImpl: async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url === "https://buy.itunes.apple.com/step1") {
        const h = new Headers({ location: "/step2" });
        h.append("set-cookie", "a=1; Path=/");
        return new Response("", { status: 302, headers: h });
      }
      const h = new Headers({ "content-type": "text/plain" });
      h.append("set-cookie", "c=3; Path=/");
      h.append("set-cookie", "d=4; Path=/");
      return new Response("ok-body", { status: 200, headers: h });
    },
    tcpConnect: async ({ hostname, port }) => {
      assert.equal(hostname, "gsa.apple.com");
      assert.equal(port, 443);
      gsaConnected = true;
      return {
        readable: new ReadableStream({ start(c) { c.close(); } }),
        writable: new WritableStream(),
        close() {},
      };
    },
    tlsConnect: async (_raw, hostname, opts) => {
      assert.equal(hostname, "gsa.apple.com");
      assert.equal(opts?.includeAppleRootCA, true);
      const reply = new TextEncoder().encode(
        "HTTP/1.1 200 OK\r\nContent-Type: text/xml\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n",
      );
      let sent = false;
      return {
        async write() {},
        async read() {
          if (sent) return null;
          sent = true;
          return reply;
        },
        close() {},
      };
    },
  });

  const res = await client.do({ method: "GET", url: "https://buy.itunes.apple.com/step1" });
  assert.equal(res.status, 200);
  assert.deepEqual(seenUrls, ["https://buy.itunes.apple.com/step1", "https://buy.itunes.apple.com/step2"]);
  assert.deepEqual(res.headers.get("set-cookie"), ["c=3; Path=/", "d=4; Path=/"]);

  const gsa = await client.do({ method: "GET", url: "https://gsa.apple.com/grandslam/GsService2/lookup" });
  assert.equal(gsaConnected, true);
  assert.equal(gsa.status, 200);
  assert.equal(new TextDecoder().decode(gsa.body), "hello");
});
