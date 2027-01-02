import { fromBase64Url, parseCookies, toBase64Url } from "./cookies.ts";
import { jsonResponse, parseAllowedOrigins } from "./policy.ts";
import type { DemoSessionPolicy, DpopState, WorkerEnv } from "./types.ts";

const COOKIE_NAME = "amdl_demo_sess";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const SKEW_SECONDS = 60;
const encoder = new TextEncoder();

interface DemoContext {
  request: Request;
  url: URL;
  basePath: string;
  clientIp: string;
  clientKey: string;
  env: WorkerEnv;
  policy: DemoSessionPolicy;
  nowSec: number;
}

interface Coordinates {
  x: string;
  y: string;
}

interface Session {
  v: 1;
  sid: string;
  ip: string;
  orig: string;
  iat: number;
  exp: number;
  max: number;
  ep: number;
  jkt?: string;
  jwk?: Coordinates;
}

export type DemoSessionMintReason =
  | "ok"
  | "origin-reject"
  | "not-configured"
  | "mint-rate-limit"
  | "missing-token"
  | "invalid-jwk"
  | "siteverify-unavailable"
  | "turnstile-failed";

export interface DemoSessionMintResult {
  response: Response;
  ok: boolean;
  reason: DemoSessionMintReason;
  dpopBound: boolean;
  retryAfterSec?: number;
  siteverifyStatus?: number;
  turnstileErrorCodes?: string[];
  turnstileAction?: string;
  turnstileHostname?: string;
}

export type DemoAuthDenyReason =
  | "not-configured"
  | "session-missing"
  | "session-invalid"
  | "dpop-missing"
  | "dpop-invalid"
  | "dpop-clock-skew";

export interface DemoAccess {
  ok: true;
  dpopState: DpopState;
  remainingSec: number;
  renew?: () => Promise<string>;
}

type Denied = {
  ok: false;
  response: Response;
  reason: DemoAuthDenyReason;
  dpopState?: DpopState;
  hasValidSession?: boolean;
  clockSkew?: boolean;
};

export function demoRefreshRequiredResponse(origin: string, msg = "Refresh the Demo session"): Response {
  return jsonResponse(401, {
    code: 401,
    msg,
    error: "refresh",
  }, origin, {
    "x-demo-auth": "refresh",
  });
}

function seconds(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

function fixedBytes(value: unknown, length: number): Uint8Array<ArrayBuffer> | null {
  if (typeof value !== "string" || value.length !== Math.ceil(length * 4 / 3) || !/^[\w-]+$/.test(value)) {
    return null;
  }
  const bytes = fromBase64Url(value);
  return toBase64Url(bytes) === value ? bytes : null;
}

function importPublicKey(jwk: JsonWebKey) {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}

async function bindPublicKey(raw: unknown) {
  if (!raw || typeof raw !== "object" || "d" in raw) return null;
  const { kty, crv, x, y } = raw as JsonWebKey;
  if (kty !== "EC" || crv !== "P-256" || !x || !y || !fixedBytes(x, 32) || !fixedBytes(y, 32)) return null;
  try {
    await importPublicKey(raw as JsonWebKey); // WebCrypto validates the curve point and key usage.
  } catch {
    return null;
  }
  // RFC 7638 orders the required EC members lexicographically.
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify({ crv, kty, x, y })));
  return { jwk: { x, y }, jkt: toBase64Url(new Uint8Array(digest)) };
}

function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function issueCookie(ctx: DemoContext, key: CryptoKey, session: Session): Promise<string> {
  const payload = toBase64Url(encoder.encode(JSON.stringify(session)));
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(`${COOKIE_NAME}.${payload}`));
  const token = `${payload}.${toBase64Url(new Uint8Array(sig))}`;
  const secure = ctx.url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=${token}; Path=${ctx.basePath || "/"}; HttpOnly; SameSite=Strict; Max-Age=${session.exp - ctx.nowSec}${secure}`;
}

async function readSession(raw: string, ctx: DemoContext, key: CryptoKey, origin: string): Promise<Session | null> {
  const parts = raw.split(".");
  const payload = parts[0];
  const sig = fixedBytes(parts[1], 32);
  if (!payload || parts.length !== 2 || !sig) return null;
  if (!(await crypto.subtle.verify("HMAC", key, sig, encoder.encode(`${COOKIE_NAME}.${payload}`)))) return null;

  let session: Session;
  try {
    session = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
  } catch {
    return null;
  }
  // The WASM fetch User-Agent can differ from the browser UA used to mint the cookie.
  if (session?.v !== 1 || !session.sid || session.ip !== ctx.clientKey || session.orig !== origin ||
      session.ep !== ctx.policy.demoSessionEpoch || !(ctx.nowSec < session.exp && ctx.nowSec < session.max)) {
    return null;
  }
  return session;
}

const mintWindows = new WeakMap<object, Map<string, number[]>>();

function mintRetryAfter({ env, clientKey, nowSec }: DemoContext): number {
  const scope = env.HIRO_MANAGER ?? env;
  let windows = mintWindows.get(scope);
  if (!windows) {
    windows = new Map();
    mintWindows.set(scope, windows);
  }
  const recent = (windows.get(clientKey) ?? []).filter((t) => t > nowSec - 60);
  if (recent.length >= 10) return recent[0]! + 60 - nowSec;
  windows.delete(clientKey);
  if (windows.size >= 10_000) windows.delete(windows.keys().next().value!);
  windows.set(clientKey, [...recent, nowSec]);
  return 0;
}

async function readMintBody(request: Request): Promise<{ turnstileToken?: unknown; dpopJwk?: unknown } | null> {
  // Limit chunked uploads too. A Turnstile token is at most 2048 characters.
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buf = new Uint8Array(8192);
  let used = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (used + value.length > buf.length) {
        await reader.cancel();
        return null;
      }
      buf.set(value, used);
      used += value.length;
    }
    return JSON.parse(new TextDecoder().decode(buf.subarray(0, used)));
  } catch {
    return null;
  }
}

function sanitizeTurnstileCodes(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && /^[a-z0-9_-]{1,48}$/i.test(item)) {
      out.push(item);
      if (out.length >= 4) break;
    }
  }
  return out.length > 0 ? out : undefined;
}

export async function mintDemoSession(
  ctx: DemoContext,
  fetchImpl: typeof globalThis.fetch,
): Promise<DemoSessionMintResult> {
  const { request, env, policy, nowSec } = ctx;
  const fail = (
    reason: DemoSessionMintReason,
    response: Response,
    extra: Partial<Omit<DemoSessionMintResult, "response" | "ok" | "reason" | "dpopBound">> = {},
  ): DemoSessionMintResult => ({
    response,
    ok: false,
    reason,
    dpopBound: false,
    ...extra,
  });

  const origin = request.headers.get("origin")?.trim() || "";
  const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  if (request.headers.get("sec-fetch-site")?.trim().toLowerCase() !== "same-origin" || !allowed.has(origin)) {
    return fail("origin-reject", jsonResponse(403, { code: 403, msg: "Allowed same-origin browser request required" }));
  }
  const secret = env.DEMO_SESSION_SECRET?.trim();
  const turnstileSecret = env.DEMO_TURNSTILE_SECRET?.trim();
  if (!secret || !turnstileSecret) {
    return fail("not-configured", jsonResponse(503, { code: 503, msg: "Demo sessions are not configured" }, origin));
  }
  const retryAfter = mintRetryAfter(ctx);
  if (retryAfter) {
    return fail(
      "mint-rate-limit",
      jsonResponse(429, { code: 429, msg: "Too many session requests" }, origin, { "retry-after": String(retryAfter) }),
      { retryAfterSec: retryAfter },
    );
  }
  const body = await readMintBody(request);
  const token = body?.turnstileToken;
  if (typeof token !== "string" || !token.trim() || token.length > 2048) {
    return fail("missing-token", jsonResponse(400, { code: 400, msg: "Expected a Turnstile token" }, origin));
  }
  const binding = body?.dpopJwk == null ? undefined : await bindPublicKey(body.dpopJwk);
  if (binding === null) {
    return fail("invalid-jwk", jsonResponse(400, { code: 400, msg: "Expected a public EC P-256 JWK" }, origin));
  }

  let result: { success?: boolean; hostname?: string; action?: string; "error-codes"?: unknown };
  let status: number | undefined;
  try {
    const response = await fetchImpl(SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: turnstileSecret, response: token, remoteip: ctx.clientIp }),
      signal: AbortSignal.timeout(10_000),
      // This Workers compatibility date only supports manual or follow. Never forward secrets.
      redirect: "manual",
    });
    status = response.status;
    if (!response.ok) throw new Error("Siteverify HTTP failure");
    result = await response.json();
  } catch (error) {
    console.warn("Demo Siteverify unavailable", { status, error: error instanceof Error ? error.name : "unknown" });
    return fail(
      "siteverify-unavailable",
      jsonResponse(503, { code: 503, msg: "Turnstile verification unavailable" }, origin),
      status !== undefined ? { siteverifyStatus: status } : {},
    );
  }
  const turnstileAction = typeof result?.action === "string" ? result.action.trim().slice(0, 64) : "";
  const turnstileHostname = typeof result?.hostname === "string" ? result.hostname.trim().slice(0, 128) : "";
  const turnstileErrorCodes = sanitizeTurnstileCodes(result?.["error-codes"]);
  if (result?.success !== true || ![...allowed].some((o) => new URL(o).hostname === result.hostname) ||
      (result.action && result.action !== "demo-wrapper")) {
    return fail(
      "turnstile-failed",
      jsonResponse(403, { code: 403, msg: "Turnstile verification failed" }, origin),
      {
        ...(turnstileErrorCodes ? { turnstileErrorCodes } : {}),
        ...(turnstileAction ? { turnstileAction } : {}),
        ...(turnstileHostname ? { turnstileHostname } : {}),
      },
    );
  }

  const max = nowSec + seconds(env.DEMO_SESSION_MAX_AGE_SECONDS, 21600);
  const exp = Math.min(max, nowSec + seconds(env.DEMO_SESSION_TTL_SECONDS, 3600));
  const session: Session = {
    v: 1, sid: crypto.randomUUID(), ip: ctx.clientKey, orig: origin,
    iat: nowSec, exp, max, ep: policy.demoSessionEpoch, ...binding,
  };
  const cookie = await issueCookie(ctx, await hmacKey(secret), session);
  const dpopBound = Boolean(binding);
  return {
    ok: true,
    reason: "ok",
    dpopBound,
    ...(turnstileAction ? { turnstileAction } : {}),
    ...(turnstileHostname ? { turnstileHostname } : {}),
    response: jsonResponse(200, {
      ok: true,
      expiresAt: exp * 1000,
      maxExpiresAt: max * 1000,
      refreshAfterMs: Math.floor((exp - nowSec) * 2000 / 3),
      dpopBound,
      dpopRequired: policy.demoDpopRequired,
    }, origin, { "set-cookie": cookie }),
  };
}

const replayCache = new Map<string, number>();

function acceptNonce(sid: string, nonce: string, ts: number, nowSec: number): boolean {
  const id = `${sid}:${nonce}`;
  if ((replayCache.get(id) ?? -1) >= nowSec) return false;
  replayCache.delete(id);
  if (replayCache.size >= 20_000) replayCache.delete(replayCache.keys().next().value!);
  // A proof dated up to 60s in the future remains acceptable through ts + 60s.
  replayCache.set(id, Math.max(nowSec, ts) + SKEW_SECONDS);
  return true;
}

async function checkProof(ctx: DemoContext, session: Session): Promise<DpopState | "clock-skew"> {
  const proof = ctx.request.headers.get("x-demo-proof");
  if (!proof) return "missing";
  if (!session.jwk || !session.jkt) return "invalid";
  const match = /^v1\.(\d{1,12})\.([\w~-]{1,128})\.([\w-]{86})$/.exec(proof);
  if (!match) return "invalid";
  const [, timestamp, nonce, raw] = match;
  const sig = fixedBytes(raw, 64);
  if (!sig) return "invalid";
  const { url, request, nowSec } = ctx;
  const signed = `v1\n${request.method.toUpperCase()}\n${url.pathname}${url.search}\n${timestamp}\n${nonce}`;
  try {
    const key = await importPublicKey({ kty: "EC", crv: "P-256", ...session.jwk });
    if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, encoder.encode(signed))) {
      return "invalid";
    }
  } catch {
    return "invalid";
  }
  const ts = Number(timestamp);
  if (Math.abs(nowSec - ts) > SKEW_SECONDS) return "clock-skew";
  // Check and insert synchronously after verification so concurrent copies cannot both pass.
  return acceptNonce(session.sid, nonce, ts, nowSec) ? "valid" : "invalid";
}

export async function inspectDemoSession(ctx: DemoContext): Promise<Response> {
  const { request, url, env, policy, nowSec } = ctx;
  const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  const originHeader = request.headers.get("origin")?.trim() || "";
  const origin = originHeader || url.origin;
  if (request.headers.get("sec-fetch-site")?.trim().toLowerCase() !== "same-origin" || !allowed.has(origin)) {
    return jsonResponse(403, { code: 403, msg: "Allowed same-origin browser request required" });
  }
  const secret = env.DEMO_SESSION_SECRET?.trim();
  const raw = parseCookies(request.headers.get("cookie") || "").get(COOKIE_NAME);
  if (!secret || !raw || raw.length > 4096) {
    return jsonResponse(200, {
      ok: true,
      active: false,
      sessionRequired: policy.demoSessionRequired,
      dpopRequired: policy.demoDpopRequired,
    }, origin);
  }
  const key = await hmacKey(secret);
  const session = await readSession(raw, ctx, key, origin);
  if (!session) {
    return jsonResponse(200, {
      ok: true,
      active: false,
      sessionRequired: policy.demoSessionRequired,
      dpopRequired: policy.demoDpopRequired,
    }, origin);
  }
  const requestedJkt = (url.searchParams.get("jkt") || request.headers.get("x-demo-jkt") || "").trim();
  if (requestedJkt && session.jkt && session.jkt !== requestedJkt) {
    return jsonResponse(200, {
      ok: true,
      active: false,
      reason: "jkt-mismatch",
      sessionRequired: policy.demoSessionRequired,
      dpopRequired: policy.demoDpopRequired,
    }, origin);
  }
  if (policy.demoDpopRequired && (!session.jkt || (requestedJkt && session.jkt !== requestedJkt))) {
    return jsonResponse(200, {
      ok: true,
      active: false,
      reason: "dpop-unbound",
      sessionRequired: policy.demoSessionRequired,
      dpopRequired: policy.demoDpopRequired,
    }, origin);
  }
  return jsonResponse(200, {
    ok: true,
    active: true,
    expiresAt: session.exp * 1000,
    maxExpiresAt: session.max * 1000,
    refreshAfterMs: Math.max(0, Math.floor((session.exp - nowSec) * 2000 / 3)),
    dpopBound: Boolean(session.jkt),
    dpopRequired: policy.demoDpopRequired,
  }, origin);
}

export async function authorizeDemo(ctx: DemoContext, origin: string): Promise<DemoAccess | Denied> {
  const { nowSec, env, policy } = ctx;
  const deny = (
    reason: DemoAuthDenyReason,
    opts?: { dpopState?: DpopState; skew?: boolean; hasValidSession?: boolean },
  ): Denied => {
    const skew = Boolean(opts?.skew);
    return {
      ok: false,
      reason,
      dpopState: opts?.dpopState,
      hasValidSession: opts?.hasValidSession,
      clockSkew: skew,
      response: jsonResponse(401, {
        code: 401,
        msg: skew ? "Demo proof timestamp out of range" : "Refresh the Demo session",
        error: skew ? "dpop-clock-skew" : "refresh",
      }, origin, {
        "x-demo-auth": skew ? "dpop-clock-skew" : "refresh",
        ...(skew ? { "x-server-time": String(nowSec) } : {}),
      }),
    };
  };
  const secret = env.DEMO_SESSION_SECRET?.trim();
  if (!secret) return deny("not-configured");
  const raw = parseCookies(ctx.request.headers.get("cookie") || "").get(COOKIE_NAME);
  if (!raw || raw.length > 4096) return deny("session-missing");
  const key = await hmacKey(secret);
  const session = await readSession(raw, ctx, key, origin);
  if (!session) return deny("session-invalid");
  const proof = await checkProof(ctx, session);
  const dpopState = proof === "clock-skew" ? "invalid" : proof;
  if (policy.demoDpopRequired && proof !== "valid") {
    const reason: DemoAuthDenyReason =
      proof === "clock-skew" ? "dpop-clock-skew" : proof === "missing" ? "dpop-missing" : "dpop-invalid";
    return deny(reason, { dpopState, skew: proof === "clock-skew", hasValidSession: true });
  }

  const ttl = seconds(env.DEMO_SESSION_TTL_SECONDS, 3600);
  const nextExp = Math.min(session.max, nowSec + ttl);
  const canSlide = session.exp - nowSec <= Math.floor(ttl / 3) && nextExp > session.exp;
  return {
    ok: true,
    dpopState,
    remainingSec: session.exp - nowSec,
    renew: canSlide ? () => issueCookie(ctx, key, { ...session, exp: nextExp }) : undefined,
  };
}
