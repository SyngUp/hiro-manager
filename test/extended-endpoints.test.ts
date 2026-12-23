import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { HiroManagerCoordinator } from "../src/manager-do.ts";
import type { NativeEngineLike, NativeWrapperResponse } from "../src/native-engine.ts";
import { MAX_LICENSE_BODY_BYTES, parseWrapperRoute, validateLicenseBody, type WrapperRouteKind } from "../src/policy.ts";
import type { CacheLike, DurableObjectNamespaceLike, SqlStorageLike, WorkerEnv } from "../src/types.ts";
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

function makeEnv(coord: HiroManagerCoordinator): WorkerEnv {
  const ns: DurableObjectNamespaceLike = {
    idFromName(name: string) {
      return name;
    },
    get() {
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const req = input instanceof Request ? input : new Request(String(input), init);
          return coord.handle(req);
        },
      };
    },
  };
  return {
    HIRO_MANAGER: ns,
    ADMIN_PASSWORD: "test-admin-secret-password",
    ALLOWED_ORIGINS: "https://demo.amdl.dev",
    ENFORCE_ORIGIN: "true",
  };
}

test("policy validates /webplayback, POST /license, /key?kind=mv, and /classic with strict SSRF & size guards", () => {
  // /license requires POST and rejects GET
  const licGet = parseWrapperRoute(new URL("https://w.example/license"), undefined, "GET");
  assert.equal(licGet.ok, false);
  assert.equal(licGet.status, 405);

  const licPost = parseWrapperRoute(new URL("https://w.example/license"), undefined, "POST");
  assert.equal(licPost.ok, true);
  assert.equal(licPost.kind, "license");
  assert.equal(licPost.noCache, true);

  // Non-/license rejects POST
  const wpPost = parseWrapperRoute(new URL("https://w.example/webplayback?adamId=12345"), undefined, "POST");
  assert.equal(wpPost.ok, false);
  assert.equal(wpPost.status, 405);

  // validateLicenseBody accepts default wv (amdl-extension) and explicit pr
  const validWv = validateLicenseBody(
    JSON.stringify({
      adamId: "1440857781",
      challenge: Buffer.from("widevine-challenge-payload").toString("base64"),
      uri: "data:text/plain;base64,AAAA",
    }),
  );
  assert.equal(validWv.ok, true);
  assert.equal(validWv.value.drmType, "wv");

  const validPr = validateLicenseBody(
    JSON.stringify({
      adamId: "1440857781",
      challenge: Buffer.from("playready-challenge-payload").toString("base64"),
      uri: "data:text/plain;base64,BBBB",
      "drm-type": "pr",
    }),
  );
  assert.equal(validPr.ok, true);
  assert.equal(validPr.value.drmType, "pr");

  // Rejects unknown drm-type, oversized body, and bad base64
  const badDrm = validateLicenseBody(
    JSON.stringify({ adamId: "123", challenge: "QUFB", uri: "data:text/plain;base64,AA", "drm-type": "fps" }),
  );
  assert.equal(badDrm.ok, false);
  assert.equal(badDrm.status, 400);

  const hugeBody = JSON.stringify({ adamId: "123", challenge: "A".repeat(MAX_LICENSE_BODY_BYTES + 128), uri: "x" });
  const tooBig = validateLicenseBody(hugeBody);
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.status, 413);

  // /key?kind=mv enforces aes128cbc and Apple keyServer/keyCert allowlist
  const mvX86 = parseWrapperRoute(
    new URL("https://w.example/key?adamId=1440857781&uri=skd://itunes.apple.com/mv/1&kind=mv&format=x86"),
  );
  assert.equal(mvX86.ok, false);
  assert.equal(mvX86.status, 400);

  const mvSsrfServer = parseWrapperRoute(
    new URL(
      "https://w.example/key?adamId=1440857781&uri=skd://itunes.apple.com/mv/1&kind=mv&keyServer=https://evil.example.com/steal",
    ),
  );
  assert.equal(mvSsrfServer.ok, false);
  assert.equal(mvSsrfServer.status, 400);

  const mvSsrfCert = parseWrapperRoute(
    new URL(
      "https://w.example/key?adamId=1440857781&uri=skd://itunes.apple.com/mv/1&kind=mv&keyCert=https://evil.example.com/cert.der",
    ),
  );
  assert.equal(mvSsrfCert.ok, false);
  assert.equal(mvSsrfCert.status, 400);

  const mvOk = parseWrapperRoute(
    new URL(
      "https://w.example/key?adamId=1440857781&uri=skd://itunes.apple.com/mv/1&kind=mv&keyServer=https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/acquireWebPlaybackLicense&keyCert=https://s.mzstatic.com/cert.der",
    ),
  );
  assert.equal(mvOk.ok, true);
  assert.equal(mvOk.kind, "mv-key");
  assert.equal(mvOk.targetKeyFormat, "aes128cbc");
  assert.equal(mvOk.nativeOnly, true);

  // /classic validates media filter and sets nativeOnly
  const classicBadMedia = parseWrapperRoute(new URL("https://w.example/classic?adamId=12345&media=flac"));
  assert.equal(classicBadMedia.ok, false);
  assert.equal(classicBadMedia.status, 400);

  const classicOk = parseWrapperRoute(
    new URL("https://w.example/classic?adamId=12345&media=video&includeSubtitles=0&region=jp"),
  );
  assert.equal(classicOk.ok, true);
  assert.equal(classicOk.kind, "classic");
  assert.equal(classicOk.nativeOnly, true);
});

test("end-to-end Worker + DO serves /webplayback, uncached POST /license, /key?kind=mv, and /classic with capability routing and redaction", async () => {
  const nativeCalls: Array<{ routeKind: WrapperRouteKind; path: string; selector?: string; body?: string }> = [];
  const relayCalls: Array<{ method: string; url: string; body?: string }> = [];

  const nativeEngine: NativeEngineLike = {
    async listAccounts() {
      return [
        {
          id: "nat-jp",
          username: "jp@example.com",
          region: "jp",
          dsid: "1001",
          storefront: "143462-1,31",
          isDefault: true,
          hasAmpToken: true,
          guid: "guid-jp",
          subscription: { active: true },
        },
      ];
    },
    async loginAccount() {
      return { ok: false, status: 501 };
    },
    async importAccount() {
      return { ok: false, status: 501 };
    },
    async exportAccount() {
      throw new Error("not used");
    },
    async setDefaultAccount() {
      return [];
    },
    async removeAccount() {
      return [];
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
    async executeWrapperRequest(
      routeKind: WrapperRouteKind,
      upstreamPath: string,
      selector?: string,
      _signal?: AbortSignal,
      requestBody?: string,
    ): Promise<NativeWrapperResponse> {
      nativeCalls.push({ routeKind, path: upstreamPath, selector, body: requestBody });
      if (routeKind === "webplayback") {
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: JSON.stringify({
            code: 0,
            msg: "SUCCESS",
            data: {
              adamId: "1440857781",
              m3u8: "https://mvod.itunes.apple.com/mv/master.m3u8",
              keyServerUrl: "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/acquireWebPlaybackLicense",
              keyCertUrl: "https://s.mzstatic.com/cert.der",
            },
          }),
          keyFormat: "",
        };
      }
      if (routeKind === "license") {
        const parsed = JSON.parse(requestBody || "{}") as { adamId: string; challenge: string; "drm-type": string };
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: JSON.stringify({
            code: 0,
            msg: "SUCCESS",
            data: {
              adamId: parsed.adamId,
              license: Buffer.from(`LIC-${parsed["drm-type"]}-${parsed.challenge.slice(0, 6)}`).toString("base64"),
              renew: 1800,
            },
          }),
          keyFormat: "",
        };
      }
      if (routeKind === "mv-key") {
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: JSON.stringify({
            code: 0,
            msg: "SUCCESS",
            data: {
              arch: "aes128cbc",
              key: "00112233445566778899aabbccddeeff",
              iv: "ffeeddccbbaa99887766554433221100",
            },
          }),
          keyFormat: "aes128cbc",
        };
      }
      if (routeKind === "classic") {
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: JSON.stringify({
            code: 0,
            msg: "SUCCESS",
            data: {
              adamId: "1440857781",
              title: "Sample MV",
              cdnHeaders: { "User-Agent": "Music/5.0.2" },
              assets: [
                {
                  flavor: "1080p",
                  kind: "music-video",
                  isVideo: true,
                  fileExtension: "m4v",
                  url: "https://mvod.itunes.apple.com/sample.m4v",
                  fileSize: 123456789,
                  md5: "abc123",
                  metadata: { bitRate: 256, sampleRate: 44100 },
                  keys: {
                    video: {
                      trackId: 1,
                      key: "11111111111111111111111111111111",
                      iv: "22222222222222222222222222222222",
                    },
                  },
                },
              ],
            },
          }),
          keyFormat: "",
        };
      }
      return { status: 404, contentType: "application/json", bodyText: JSON.stringify({ code: 404, msg: "Nope" }), keyFormat: "" };
    },
  };

  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method || "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    relayCalls.push({ method, url, body });
    if (url.endsWith("/status")) {
      return new Response(
        JSON.stringify({ code: 0, msg: "SUCCESS", data: { ready: true, regions: ["us"], clientCount: 1 } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ code: 404, msg: "not found on legacy relay" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  };

  const coord = new HiroManagerCoordinator(
    { ALLOWED_ORIGINS: "https://demo.amdl.dev", ENFORCE_ORIGIN: "true" },
    { sql: makeSql(), nativeEngine, fetchImpl },
  );
  // Add a legacy US relay bridge alongside the native JP account
  coord.relaySources.upsert({
    id: "relay-us",
    name: "Legacy US Bridge",
    url: "https://bridge.example",
    regions: ["us"],
    enabled: true,
  });

  const env = makeEnv(coord);
  const cache = makeMemoryCache();
  const originHeaders = { origin: "https://demo.amdl.dev", "cf-connecting-ip": "1.2.3.4" };

  // 1. /status advertises full dynamic capabilities when a native account is enabled
  const stRes = await handleFetch(new Request("https://edge.example/status", { headers: originHeaders }), env, null, { cache });
  assert.equal(stRes.status, 200);
  const stJson = (await stRes.json()) as { data: { capabilities: Record<string, unknown> } };
  assert.equal(stJson.data.capabilities.webPlayback, true);
  assert.equal(stJson.data.capabilities.license, true);
  assert.deepEqual(stJson.data.capabilities.licenseDrmTypes, ["wv", "pr"]);
  assert.equal(stJson.data.capabilities.mvFairPlayKey, true);
  assert.equal(stJson.data.capabilities.classic, true);

  // 2. /webplayback returns MV master + metadata and caches on second hit
  const wp1 = await handleFetch(
    new Request("https://edge.example/webplayback?adamId=1440857781&region=jp", { headers: originHeaders }),
    env,
    null,
    { cache },
  );
  assert.equal(wp1.status, 200);
  const wpBody = (await wp1.json()) as { data: { m3u8: string; keyServerUrl: string; keyCertUrl: string } };
  assert.equal(wpBody.data.m3u8, "https://mvod.itunes.apple.com/mv/master.m3u8");
  assert.ok(wpBody.data.keyServerUrl.includes("acquireWebPlaybackLicense"));
  assert.equal(wpBody.data.keyCertUrl, "https://s.mzstatic.com/cert.der");

  const wp2 = await handleFetch(
    new Request("https://edge.example/webplayback?adamId=1440857781&region=jp", { headers: originHeaders }),
    env,
    null,
    { cache },
  );
  assert.equal(wp2.headers.get("x-relay-cache"), "EDGE-HIT");

  // 3. POST /license proxies PlayReady & Widevine WITHOUT caching and never leaks challenge/license to logs
  const secretChallenge1 = Buffer.from("SECRET_CHALLENGE_NONCE_1").toString("base64");
  const secretChallenge2 = Buffer.from("SECRET_CHALLENGE_NONCE_2").toString("base64");
  const lic1 = await handleFetch(
    new Request("https://edge.example/license?region=jp", {
      method: "POST",
      headers: { ...originHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        adamId: "1440857781",
        challenge: secretChallenge1,
        uri: "data:text/plain;base64,AAAA",
        "drm-type": "pr",
      }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(lic1.status, 200);
  assert.equal(lic1.headers.get("cache-control"), "no-store");
  assert.equal(lic1.headers.get("x-relay-cache"), "MISS");
  const lic1Json = (await lic1.json()) as { data: { license: string; renew: number } };
  assert.equal(lic1Json.data.renew, 1800);

  const lic2 = await handleFetch(
    new Request("https://edge.example/license?region=jp", {
      method: "POST",
      headers: { ...originHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        adamId: "1440857781",
        challenge: secretChallenge2,
        uri: "data:text/plain;base64,AAAA",
      }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(lic2.status, 200);
  assert.equal(lic2.headers.get("x-relay-cache"), "MISS");
  const lic2Json = (await lic2.json()) as { data: { license: string } };
  assert.notEqual(lic1Json.data.license, lic2Json.data.license);

  // Verify logs redacted challenge & license payloads
  const logsDump = JSON.stringify(coord.eventLogs.query({ limit: 50 }).items);
  assert.equal(logsDump.includes(secretChallenge1), false);
  assert.equal(logsDump.includes(lic1Json.data.license), false);

  // 4. /key?kind=mv skips relay-us even when region=us is requested and hits native account directly
  const relayCountBefore = relayCalls.length;
  const mvKeyRes = await handleFetch(
    new Request(
      "https://edge.example/key?adamId=1440857781&uri=skd://itunes.apple.com/mv/c1&kind=mv&region=us",
      { headers: originHeaders },
    ),
    env,
    null,
    { cache },
  );
  assert.equal(mvKeyRes.status, 200);
  assert.equal(relayCalls.length, relayCountBefore, "legacy relay must never receive mv-key");
  const mvKeyJson = (await mvKeyRes.json()) as { data: { arch: string; key: string; iv: string } };
  assert.equal(mvKeyJson.data.arch, "aes128cbc");
  assert.equal(mvKeyJson.data.key, "00112233445566778899aabbccddeeff");

  // 5. /classic skips relay-us and returns pre-derived track keys from native account
  const classicRes = await handleFetch(
    new Request("https://edge.example/classic?adamId=1440857781&media=video&region=us", { headers: originHeaders }),
    env,
    null,
    { cache },
  );
  assert.equal(classicRes.status, 200);
  assert.equal(relayCalls.length, relayCountBefore, "legacy relay must never receive /classic");
  const classicJson = (await classicRes.json()) as {
    data: { adamId: string; assets: Array<{ keys: { video: { key: string } } }> };
  };
  assert.equal(classicJson.data.assets[0]?.keys.video.key, "11111111111111111111111111111111");

  // 6. Disabling native account flips mvFairPlayKey & classic to false on /status and returns 503 on /classic
  coord.sourceMeta.setEnabled("nat-jp", false);
  coord.configStore.bumpCacheEpoch();
  const classicNoNative = await handleFetch(
    new Request("https://edge.example/classic?adamId=9999999", { headers: originHeaders }),
    env,
    null,
    { cache },
  );
  assert.equal(classicNoNative.status, 503);

  // 7. Disabling /license via /_admin/config returns 404 and updates /status capabilities
  const disableRes = await handleFetch(
    new Request("https://edge.example/_admin/config", {
      method: "PUT",
      headers: {
        authorization: "Bearer test-admin-secret-password",
        "content-type": "application/json",
      },
      body: JSON.stringify({ enableLicense: false, enableClassic: false }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(disableRes.status, 200);

  const licDisabled = await handleFetch(
    new Request("https://edge.example/license", {
      method: "POST",
      headers: { ...originHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        adamId: "1440857781",
        challenge: secretChallenge1,
        uri: "data:text/plain;base64,AAAA",
      }),
    }),
    env,
    null,
    { cache },
  );
  assert.equal(licDisabled.status, 404);

  const stAfter = await handleFetch(new Request("https://edge.example/status", { headers: originHeaders }), env, null, { cache });
  const stAfterJson = (await stAfter.json()) as { data: { capabilities: Record<string, unknown> } };
  assert.equal(stAfterJson.data.capabilities.license, false);
  assert.deepEqual(stAfterJson.data.capabilities.licenseDrmTypes, []);
  assert.equal(stAfterJson.data.capabilities.classic, false);
  assert.equal(stAfterJson.data.capabilities.mvFairPlayKey, false);
});
