import { fromBase64Url, parseCookies, toBase64Url } from "./cookies.ts";
import type { WorkerEnv } from "./types.ts";

const COOKIE_NAME = "hiro_manager_admin";
const MOUNTED_COOKIE_NAME = "hiro_admin_session";
const SESSION_TTL_SEC = 24 * 3600;
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

export type AdminAuthResult =
  | { ok: true; method: "cf-access" | "bearer" | "cookie"; user: string; exp?: number }
  | { ok: false; status: number; msg: string };

async function hmacSign(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    ENCODER.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, ENCODER.encode(message));
  return new Uint8Array(sig);
}

async function constantTimeEqualStrings(a: string, b: string): Promise<boolean> {
  const salt = "hiro-manager-admin-const-eq-v1";
  const [da, db] = await Promise.all([hmacSign(salt, String(a)), hmacSign(salt, String(b))]);
  if (da.byteLength !== db.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < da.byteLength; i++) diff |= da[i]! ^ db[i]!;
  return diff === 0;
}

export function getAdminSecret(env?: Partial<WorkerEnv>): string {
  return String(env?.ADMIN_PASSWORD || env?.ADMIN_TOKEN || "").trim();
}

export function isCfAccessAllowed(env?: Partial<WorkerEnv>): boolean {
  return String(env?.ALLOW_CF_ACCESS || "").trim().toLowerCase() === "true";
}

export function isAdminEnabled(env?: Partial<WorkerEnv>): boolean {
  return Boolean(getAdminSecret(env)) || isCfAccessAllowed(env);
}

export async function verifyAdminPassword(candidate: unknown, env?: Partial<WorkerEnv>): Promise<boolean> {
  const secret = getAdminSecret(env);
  if (!secret || typeof candidate !== "string" || !candidate) return false;
  return constantTimeEqualStrings(candidate, secret);
}

export async function issueAdminCookie(
  request: Request,
  env?: Partial<WorkerEnv>,
  nowMs = Date.now(),
  cookiePath = "/",
): Promise<string> {
  const secret = getAdminSecret(env);
  if (!secret) throw new Error("ADMIN_PASSWORD not configured");
  const exp = Math.floor(nowMs / 1000) + SESSION_TTL_SEC;
  const payload = toBase64Url(ENCODER.encode(JSON.stringify({ v: 1, exp })));
  const sig = toBase64Url(await hmacSign(secret, payload));
  const token = `${payload}.${sig}`;

  const url = new URL(request.url);
  const isLocalHttp =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  const safePath = cookiePath && cookiePath.startsWith("/") ? cookiePath : "/";
  const attrs = [
    `${safePath === "/" ? COOKIE_NAME : MOUNTED_COOKIE_NAME}=${token}`,
    `Path=${safePath}`,
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${SESSION_TTL_SEC}`,
  ];
  if (!isLocalHttp) attrs.push("Secure");
  return attrs.join("; ");
}

export function clearAdminCookies(request: Request, cookiePath = "/"): string[] {
  const url = new URL(request.url);
  const isLocalHttp =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  const safePath = cookiePath && cookiePath.startsWith("/") ? cookiePath : "/";
  // Mounted logins used the root cookie name before the two paths were separated.
  const names = safePath === "/" ? [COOKIE_NAME] : [MOUNTED_COOKIE_NAME, COOKIE_NAME];
  return names.map((name) =>
    `${name}=; Path=${safePath}; HttpOnly; SameSite=Strict; Max-Age=0${isLocalHttp ? "" : "; Secure"}`
  );
}

export async function checkAdminAuth(
  request: Request,
  env?: Partial<WorkerEnv>,
  nowMs = Date.now(),
  access?: ExecutionContext["access"],
): Promise<AdminAuthResult> {
  if (!isAdminEnabled(env)) {
    return {
      ok: false,
      status: 503,
      msg: "Admin panel disabled: configure ADMIN_PASSWORD secret first",
    };
  }

  if (isCfAccessAllowed(env) && access) {
    let identity: CloudflareAccessIdentity | undefined;
    try {
      identity = await access.getIdentity();
    } catch {
      return { ok: false, status: 503, msg: "Cloudflare Access identity unavailable" };
    }
    const email = typeof identity?.email === "string" ? identity.email.trim() : "";
    if (email) return checkBrowserOrigin(request) ?? { ok: true, method: "cf-access", user: email };
  }

  const secret = getAdminSecret(env);
  const authz = (request.headers.get("authorization") || "").trim();
  if (secret && authz.toLowerCase().startsWith("bearer ")) {
    const token = authz.slice(7).trim();
    if (token && (await constantTimeEqualStrings(token, secret))) {
      return { ok: true, method: "bearer", user: "admin" };
    }
    return { ok: false, status: 401, msg: "Invalid admin token" };
  }

  if (!secret) {
    return { ok: false, status: 401, msg: "Admin authentication required" };
  }

  const cookies = parseCookies(request.headers.get("cookie") || "");
  const raw = cookies.get(MOUNTED_COOKIE_NAME) || cookies.get(COOKIE_NAME);
  if (!raw) return { ok: false, status: 401, msg: "Admin sign-in required" };

  const dot = raw.indexOf(".");
  if (dot <= 0) return { ok: false, status: 401, msg: "Malformed admin session" };

  const payloadB64 = raw.slice(0, dot);
  const sigB64 = raw.slice(dot + 1);
  const expectedSig = toBase64Url(await hmacSign(secret, payloadB64));
  if (!(await constantTimeEqualStrings(sigB64, expectedSig))) {
    return { ok: false, status: 401, msg: "Invalid admin session" };
  }

  let payload: { exp?: unknown };
  try {
    payload = JSON.parse(DECODER.decode(fromBase64Url(payloadB64))) as { exp?: unknown };
  } catch {
    return { ok: false, status: 401, msg: "Corrupted admin session" };
  }
  if (!payload || typeof payload.exp !== "number" || payload.exp * 1000 <= nowMs) {
    return { ok: false, status: 401, msg: "Admin session expired" };
  }

  return checkBrowserOrigin(request) ?? { ok: true, method: "cookie", user: "admin", exp: payload.exp };
}

function checkBrowserOrigin(request: Request): Extract<AdminAuthResult, { ok: false }> | null {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const reqOrigin = new URL(request.url).origin;
    const origin = (request.headers.get("origin") || "").trim();
    const fetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
    if (origin && origin !== reqOrigin) {
      return { ok: false, status: 403, msg: "Cross-origin admin request rejected" };
    }
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return { ok: false, status: 403, msg: "Cross-site admin request rejected" };
    }
  }

  return null;
}
