import {
  checkAdminAuth,
  clearAdminCookie,
  isAdminEnabled,
  issueAdminCookie,
  verifyAdminPassword,
} from "./admin-auth.ts";
import { renderAdminHtml } from "./admin-ui.ts";
import { HiroManager } from "./manager-do.ts";
import {
  cacheTTLsForKind,
  checkRequestAccess,
  corsHeaders,
  jsonResponse,
  normalizeClientKey,
  parseWrapperRoute,
  type ParsedWrapperRoute,
  type WrapperRouteKind,
} from "./policy.ts";
import type {
  CacheLike,
  DurableObjectNamespaceLike,
  DurableObjectStubLike,
  EdgeMeta,
  ExecutionContextLike,
  WorkerEnv,
} from "./types.ts";

export { HiroManager };

const DEFAULT_DO_NAME = "hiro-manager";
const EDGE_META_TTL_MS = 10_000;
const EDGE_HIT_FLUSH_INTERVAL_MS = 30_000;
const EDGE_HIT_FLUSH_THRESHOLD = 20;

const edgeMetaByBinding = new WeakMap<DurableObjectNamespaceLike, { value: EdgeMeta; expiresAt: number }>();
const edgeMetaFlightByBinding = new WeakMap<DurableObjectNamespaceLike, Promise<EdgeMeta | null>>();
const edgeMetaGenByBinding = new WeakMap<DurableObjectNamespaceLike, number>();
const edgeHitsByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  { counts: Map<WrapperRouteKind, number>; total: number; lastFlushAt: number }
>();

function recordEdgeHitInIsolate(
  env: WorkerEnv,
  routeKind: WrapperRouteKind,
  ctx?: ExecutionContextLike | null,
): void {
  const ns = env.HIRO_MANAGER;
  if (!ns) return;
  let buf = edgeHitsByBinding.get(ns);
  if (!buf) {
    buf = { counts: new Map(), total: 0, lastFlushAt: Date.now() };
    edgeHitsByBinding.set(ns, buf);
  }
  buf.counts.set(routeKind, (buf.counts.get(routeKind) ?? 0) + 1);
  buf.total += 1;

  const now = Date.now();
  if (buf.total >= EDGE_HIT_FLUSH_THRESHOLD || now - buf.lastFlushAt >= EDGE_HIT_FLUSH_INTERVAL_MS) {
    const flush = flushEdgeHitsToDo(env);
    if (ctx?.waitUntil) ctx.waitUntil(flush);
    else void flush;
  }
}

async function flushEdgeHitsToDo(env: WorkerEnv): Promise<void> {
  const ns = env.HIRO_MANAGER;
  if (!ns) return;
  const buf = edgeHitsByBinding.get(ns);
  if (!buf || buf.total === 0) return;

  const items: Array<{ routeKind: WrapperRouteKind; count: number }> = [];
  for (const [routeKind, count] of buf.counts) {
    if (count > 0) items.push({ routeKind, count });
  }
  buf.counts.clear();
  buf.total = 0;
  buf.lastFlushAt = Date.now();
  if (items.length === 0) return;

  try {
    const stub = getDoStub(env);
    await stub.fetch("https://hiro-manager.internal/metrics/edge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items }),
    });
  } catch {
    // Telemetry flush is best-effort.
  }
}

function getDoStub(env: WorkerEnv): DurableObjectStubLike {
  const name = String(env.DO_INSTANCE_NAME || DEFAULT_DO_NAME).trim() || DEFAULT_DO_NAME;
  const locationHint = String(env.DO_LOCATION_HINT || "").trim();
  const ns = env.HIRO_MANAGER!;
  const id = ns.idFromName(name);
  return locationHint ? ns.get(id, { locationHint }) : ns.get(id);
}

function invalidateEdgeMeta(env: WorkerEnv): void {
  if (env.HIRO_MANAGER) {
    const ns = env.HIRO_MANAGER;
    edgeMetaGenByBinding.set(ns, (edgeMetaGenByBinding.get(ns) ?? 0) + 1);
    edgeMetaByBinding.delete(ns);
    edgeMetaFlightByBinding.delete(ns);
  }
}

async function loadEdgeMeta(env: WorkerEnv, nowMs = Date.now()): Promise<EdgeMeta | null> {
  if (!env.HIRO_MANAGER) return null;
  const ns = env.HIRO_MANAGER;
  const cached = edgeMetaByBinding.get(ns);
  if (cached && cached.expiresAt > nowMs) return cached.value;

  const inflight = edgeMetaFlightByBinding.get(ns);
  if (inflight) return inflight;

  const startGen = edgeMetaGenByBinding.get(ns) ?? 0;
  const run = async (): Promise<EdgeMeta | null> => {
    try {
      const stub = getDoStub(env);
      const res = await stub.fetch("https://hiro-manager.internal/meta", { method: "GET" });
      if (res.ok) {
        const data = (await res.json()) as EdgeMeta;
        if (data && typeof data === "object" && typeof data.cacheEpoch === "number") {
          // Guard against stale in-flight /meta responses overwriting a newer invalidation.
          if ((edgeMetaGenByBinding.get(ns) ?? 0) === startGen) {
            edgeMetaByBinding.set(ns, {
              value: data,
              expiresAt: Date.now() + EDGE_META_TTL_MS,
            });
          }
          return data;
        }
      }
    } catch {
      // Fallback to static env when DO binding does not implement /meta.
    }
    return null;
  };

  const flight = run().finally(() => {
    if (edgeMetaFlightByBinding.get(ns) === flight) {
      edgeMetaFlightByBinding.delete(ns);
    }
  });

  edgeMetaFlightByBinding.set(ns, flight);
  return flight;
}

function scopedL1CacheKey(
  baseKey: string,
  edgeMeta: EdgeMeta | null,
  route: Extract<ParsedWrapperRoute, { ok: true }>,
): string {
  const u = new URL(baseKey);
  if (edgeMeta) u.searchParams.set("__e", String(edgeMeta.cacheEpoch));
  if (route.targetKeyFormat) u.searchParams.set("__fmt", route.targetKeyFormat);
  return u.toString();
}

function buildClientResponse(opts: {
  status: number;
  contentType: string | null;
  bodyText: string | null;
  origin: string;
  browserTTL: number;
  cacheState: string;
  extraHeaders?: Record<string, string>;
}): Response {
  return new Response(opts.bodyText, {
    status: opts.status,
    headers: {
      "content-type": opts.contentType || "application/json; charset=utf-8",
      "cache-control": opts.browserTTL > 0 ? `public, max-age=${opts.browserTTL}` : "no-store",
      "x-relay-cache": opts.cacheState,
      ...corsHeaders(opts.origin),
      ...(opts.extraHeaders || {}),
    },
  });
}

function adminJson(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      ...extraHeaders,
    },
  });
}

async function handleAdminRoutes(request: Request, env: WorkerEnv, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (path === "/admin") {
    if (method !== "GET" && method !== "HEAD") {
      return adminJson(405, { ok: false, msg: "Method not allowed" });
    }
    const enabled = isAdminEnabled(env);
    const authenticated = enabled ? (await checkAdminAuth(request, env)).ok : false;
    const html = renderAdminHtml({
      adminEnabled: enabled,
      authenticated,
      origin: url.origin,
    });
    return new Response(method === "HEAD" ? null : html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    });
  }

  if (path === "/_admin/auth/session") {
    if (method !== "GET") return adminJson(405, { ok: false, msg: "Method not allowed" });
    if (!isAdminEnabled(env)) {
      return adminJson(200, { ok: true, enabled: false, authenticated: false });
    }
    const auth = await checkAdminAuth(request, env);
    return adminJson(200, {
      ok: true,
      enabled: true,
      authenticated: auth.ok,
      user: auth.ok ? auth.user : undefined,
      method: auth.ok ? auth.method : undefined,
    });
  }

  if (path === "/_admin/auth/login") {
    if (method !== "POST") return adminJson(405, { ok: false, msg: "Method not allowed" });
    if (!isAdminEnabled(env)) {
      return adminJson(503, { ok: false, msg: "Admin panel disabled: configure ADMIN_PASSWORD secret first" });
    }
    const origin = (request.headers.get("origin") || "").trim();
    if (origin && origin !== url.origin) {
      return adminJson(403, { ok: false, msg: "Cross-origin login rejected" });
    }
    let body: { password?: unknown };
    try {
      body = (await request.json()) as { password?: unknown };
    } catch {
      return adminJson(400, { ok: false, msg: "Invalid JSON body" });
    }
    if (!(await verifyAdminPassword(body?.password, env))) {
      return adminJson(401, { ok: false, msg: "管理密码错误" });
    }
    const cookie = await issueAdminCookie(request, env);
    return adminJson(200, { ok: true, authenticated: true }, { "set-cookie": cookie });
  }

  if (path === "/_admin/auth/logout") {
    if (method !== "POST") return adminJson(405, { ok: false, msg: "Method not allowed" });
    return adminJson(200, { ok: true }, { "set-cookie": clearAdminCookie(request) });
  }

  const auth = await checkAdminAuth(request, env);
  if (!auth.ok) return adminJson(auth.status, { ok: false, msg: auth.msg });
  if (!env.HIRO_MANAGER) return adminJson(503, { ok: false, msg: "HiroManager DO binding missing" });

  const doPath = path.replace(/^\/_admin/, "/admin");
  if (method === "GET" && (doPath === "/admin/overview" || doPath === "/admin/metrics")) {
    await flushEdgeHitsToDo(env);
  }
  const stub = getDoStub(env);
  const init: RequestInit = {
    method,
    headers: { "content-type": "application/json" },
  };
  if (method !== "GET" && method !== "HEAD") {
    init.body = await request.text();
  }
  const doRes = await stub.fetch(`https://hiro-manager.internal${doPath}${url.search}`, init);

  if (
    method !== "GET" &&
    (doPath === "/admin/config" ||
      doPath === "/admin/cache/purge" ||
      doPath.startsWith("/admin/accounts/") ||
      doPath.startsWith("/admin/sources/") ||
      doPath.startsWith("/admin/relays/"))
  ) {
    invalidateEdgeMeta(env);
  }

  const bodyText = await doRes.text();
  return new Response(bodyText, {
    status: doRes.status,
    headers: {
      "content-type": doRes.headers.get("content-type") || "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    },
  });
}

export interface HandleFetchDeps {
  cache?: CacheLike | null;
}

export async function handleFetch(
  request: Request,
  env: WorkerEnv,
  ctx?: ExecutionContextLike | null,
  deps: HandleFetchDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (pathname === "/" && (method === "GET" || method === "HEAD")) {
    return new Response(null, {
      status: 302,
      headers: {
        location: `/admin${url.search}`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "referrer-policy": "no-referrer",
      },
    });
  }

  if (pathname === "/admin" || pathname.startsWith("/_admin/")) {
    return handleAdminRoutes(request, env, url);
  }

  const globalCaches = (globalThis as { caches?: { default?: CacheLike } }).caches;
  const cache: CacheLike | null = deps.cache !== undefined ? deps.cache : (globalCaches?.default ?? null);

  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    return jsonResponse(405, { code: 405, msg: "Method not allowed" });
  }

  const edgeMeta = await loadEdgeMeta(env);
  const effectiveEnv: WorkerEnv = edgeMeta
    ? {
        ...env,
        ALLOWED_ORIGINS: edgeMeta.allowedOrigins,
        ENFORCE_ORIGIN: edgeMeta.enforceOrigin ? "true" : "false",
      }
    : env;

  const access = checkRequestAccess(request, effectiveEnv);
  if (!access.ok) {
    return jsonResponse(access.status, { code: access.status, msg: access.msg }, access.origin);
  }

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "cache-control": "no-store",
        ...corsHeaders(access.origin),
      },
    });
  }

  const route = parseWrapperRoute(url, edgeMeta?.output);
  if (!route.ok) {
    return jsonResponse(route.status, { code: route.status, msg: route.msg }, access.origin);
  }

  const l1Key = scopedL1CacheKey(route.cacheKey, edgeMeta, route);
  const cacheRequest = new Request(l1Key, { method: "GET" });
  if (cache) {
    const cached = await cache.match(cacheRequest);
    if (cached) {
      recordEdgeHitInIsolate(env, route.kind, ctx);
      const bodyText = method === "HEAD" ? null : await cached.text();
      const extraHeaders: Record<string, string> = {};
      const keyFmt = cached.headers.get("x-relay-key-format");
      if (keyFmt) extraHeaders["x-relay-key-format"] = keyFmt;
      const sourceHdr = cached.headers.get("x-relay-source");
      if (sourceHdr) extraHeaders["x-relay-source"] = sourceHdr;
      return buildClientResponse({
        status: cached.status,
        contentType: cached.headers.get("content-type"),
        bodyText,
        origin: access.origin,
        browserTTL: route.browserTTL,
        cacheState: "EDGE-HIT",
        extraHeaders,
      });
    }
  }

  if (!env.HIRO_MANAGER) {
    return jsonResponse(503, { code: 503, msg: "HiroManager DO binding missing" }, access.origin);
  }

  const stub = getDoStub(env);
  const clientIP =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0] ||
    "";
  const doResponse = await stub.fetch("https://hiro-manager.internal/relay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      upstreamPath: route.upstreamPath,
      routeKind: route.kind,
      flightKey: route.cacheKey,
      targetKeyFormat: route.targetKeyFormat || "",
      region: route.region || "",
      instance: route.instance || "",
      clientKey: normalizeClientKey(clientIP),
      quotaExempt: route.quotaExempt,
    }),
  });

  const bodyText = await doResponse.text();
  const contentType = doResponse.headers.get("content-type") || "application/json; charset=utf-8";
  const cacheState = doResponse.headers.get("x-relay-cache") || "MISS";
  const extraHeaders: Record<string, string> = {};
  const retryAfter = doResponse.headers.get("retry-after");
  if (retryAfter) extraHeaders["retry-after"] = retryAfter;
  const keyFmt = doResponse.headers.get("x-relay-key-format");
  if (keyFmt) extraHeaders["x-relay-key-format"] = keyFmt;
  const sourceHdr = doResponse.headers.get("x-relay-source");
  if (sourceHdr) extraHeaders["x-relay-source"] = sourceHdr;
  const failoverHdr = doResponse.headers.get("x-relay-failover");
  if (failoverHdr) extraHeaders["x-relay-failover"] = failoverHdr;
  const attemptsHdr = doResponse.headers.get("x-relay-attempts");
  if (attemptsHdr) extraHeaders["x-relay-attempts"] = attemptsHdr;

  const { edgeTTL: maxEdgeTTL } = cacheTTLsForKind(route.kind, doResponse.status, bodyText);
  const l2Remaining = Number(doResponse.headers.get("x-relay-l2-remaining"));
  const edgeTTL =
    maxEdgeTTL > 0
      ? Number.isFinite(l2Remaining) && l2Remaining > 0
        ? Math.min(maxEdgeTTL, Math.floor(l2Remaining))
        : maxEdgeTTL
      : 0;

  if (cache && edgeTTL > 0) {
    const cacheHeaders: Record<string, string> = {
      "content-type": contentType,
      "cache-control": `public, max-age=${edgeTTL}`,
    };
    if (keyFmt) cacheHeaders["x-relay-key-format"] = keyFmt;
    if (sourceHdr) cacheHeaders["x-relay-source"] = sourceHdr;
    const cacheable = new Response(bodyText, { status: doResponse.status, headers: cacheHeaders });
    const write = cache.put(cacheRequest, cacheable).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(write);
    else await write;
  }

  return buildClientResponse({
    status: doResponse.status,
    contentType,
    bodyText: method === "HEAD" ? null : bodyText,
    origin: access.origin,
    browserTTL: edgeTTL > 0 ? Math.min(route.browserTTL, edgeTTL) : 0,
    cacheState,
    extraHeaders,
  });
}

export default {
  fetch(request: Request, env: WorkerEnv, ctx: ExecutionContextLike): Promise<Response> {
    return handleFetch(request, env, ctx);
  },
};
