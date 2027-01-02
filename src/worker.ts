import {
  checkAdminAuth,
  clearAdminCookie,
  isAdminEnabled,
  issueAdminCookie,
  verifyAdminPassword,
} from "./admin-auth.ts";
import { renderAdminHtml } from "./admin-ui.ts";
import {
  buildConnectBridgeResponse,
  computeStatusLimitsFromEdgeMeta,
  injectStatusLimits,
  stripStatusLimits,
} from "./connect-protocol.ts";
import {
  authorizeDemo,
  demoRefreshRequiredResponse,
  inspectDemoSession,
  mintDemoSession,
  type DemoAccess,
} from "./demo-session.ts";
import type { EventLogInput } from "./event-log.ts";
import { getAmdlFaviconIco, getAmdlFaviconPng } from "./favicon.ts";
import { HiroManager } from "./manager-do.ts";
import {
  cacheTTLsForKind,
  checkRequestAccess,
  corsHeaders,
  DEFAULT_PUBLIC_OUTPUT_FLAGS,
  extractApiKeyFromRequest,
  INTERNAL_OUTPUT_FLAGS,
  jsonResponse,
  MAX_LICENSE_BODY_BYTES,
  normalizeClientKey,
  parseWrapperRoute,
  resolveAccessProfile,
  resolveDemoSessionPolicy,
  validateLicenseBody,
  type ParsedWrapperRoute,
  type WrapperRouteKind,
} from "./policy.ts";
import { verifyTelegramWebhookSecret } from "./tg-bot.ts";
import { secondsUntilNextUtcDay, sha256Hex, utcDayKey } from "./tg-store.ts";
import type {
  AccessProfile,
  CacheLike,
  DpopState,
  DurableObjectNamespaceLike,
  DurableObjectStubLike,
  EdgeMeta,
  ExecutionContextLike,
  OutputCapabilitiesConfig,
  TgUserTier,
  WorkerEnv,
} from "./types.ts";

export { HiroManager };

const DEFAULT_DO_NAME = "hiro-manager";
const EDGE_META_TTL_MS = 10_000;
const API_KEY_CACHE_TTL_MS = 30_000;
const API_KEY_CACHE_MAX = 1_000;
const EDGE_HIT_FLUSH_INTERVAL_MS = 30_000;
const EDGE_HIT_FLUSH_THRESHOLD = 20;
const EDGE_QUOTA_FLUSH_INTERVAL_MS = 15_000;
const EDGE_QUOTA_FLUSH_THRESHOLD = 20;
const EDGE_LOG_FLUSH_INTERVAL_MS = 15_000;
const EDGE_LOG_FLUSH_THRESHOLD = 15;
const EDGE_LOG_MAX_BUFFER = 200;
const EDGE_QPS_MAX_BUCKETS = 10_000;

const edgeMetaByBinding = new WeakMap<DurableObjectNamespaceLike, { value: EdgeMeta; expiresAt: number }>();
const edgeMetaGenByBinding = new WeakMap<DurableObjectNamespaceLike, number>();
const apiKeyAuthByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  {
    authEpoch: number;
    entries: Map<
      string,
      {
        tgUserId: string;
        tgUsername: string;
        tgDisplayName: string;
        userLabel: string;
        tier: TgUserTier;
        dailyTotalExceeded: boolean;
        dailyMissExceeded: boolean;
        expiresAt: number;
      }
    >;
  }
>();
const localDailyMissBlockedByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  { utcDay: string; subjects: Set<string> }
>();
const localDailyTotalBlockedByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  { utcDay: string; subjects: Set<string> }
>();
const localUnverifiedMissBlockedByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  { utcDay: string; subjects: Set<string> }
>();
const localUnverifiedTotalBlockedByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  { utcDay: string; subjects: Set<string> }
>();
const localUnverifiedTotalCountByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  { utcDay: string; counts: Map<string, number> }
>();
const localBannedClientsByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  Map<string, number>
>();
const strike429WindowByBinding = new WeakMap<object, Map<string, number[]>>();
const edgeRateLimitLogThrottleByBinding = new WeakMap<
  object,
  Map<string, { lastLoggedAt: number; suppressed: number }>
>();
const DEFAULT_AUTO_BAN_429_THRESHOLD = 30;
const DEFAULT_AUTO_BAN_BURST_429_THRESHOLD = 600;
const AUTO_BAN_429_WINDOW_MS = 60_000;
const AUTO_BAN_LOCAL_FALLBACK_MS = 24 * 60 * 60 * 1000;
const edgeQpsByBinding = new WeakMap<object, Map<string, number[]>>();
const invalidKeyQpsByBinding = new WeakMap<object, Map<string, number[]>>();
const fallbackQpsScope = {};
const edgeQuotaTotalsByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  { counts: Map<string, number>; total: number; lastFlushAt: number }
>();
const edgeHitsByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  {
    counts: Map<
      string,
      {
        routeKind: WrapperRouteKind;
        kind: "edge-hit" | "rate-limited";
        region: string;
        keyFormat: string;
        accessProfile: AccessProfile;
        clientKeys: Set<string>;
        count: number;
      }
    >;
    total: number;
    lastFlushAt: number;
  }
>();
const edgeLogsByBinding = new WeakMap<
  DurableObjectNamespaceLike,
  { items: EventLogInput[]; lastFlushAt: number }
>();

interface EdgeRequestMeta {
  clientIp: string;
  clientKey: string;
  host: string;
  country: string;
  colo: string;
  asn: number | null;
  ray: string;
  origin: string;
  fetchSite: string;
  dpopState?: DpopState;
  userAgent: string;
  method: string;
  requestPath: string;
}

function extractRequestMeta(
  request: Request,
  url: URL,
  opts?: { trustInternalIpHeader?: boolean },
): EdgeRequestMeta {
  const rawIp = (
    (opts?.trustInternalIpHeader ? request.headers.get("x-hiro-client-ip") : null) ||
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0] ||
    ""
  ).trim();
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf;
  const country = String(cf?.country || request.headers.get("cf-ipcountry") || "").trim().toUpperCase();
  const colo = String(cf?.colo || "").trim().toUpperCase();
  const asnNum = typeof cf?.asn === "number" && Number.isFinite(cf.asn) ? cf.asn : null;
  const ray = (request.headers.get("cf-ray") || "").trim().slice(0, 64);
  const origin = (request.headers.get("origin") || "").trim().slice(0, 160);
  const fetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase().slice(0, 32);
  const userAgent = (request.headers.get("user-agent") || "").trim().slice(0, 180);
  const requestPath = `${url.pathname}${url.search}`.slice(0, 512);
  return {
    clientIp: rawIp || "unknown",
    clientKey: normalizeClientKey(rawIp),
    host: url.host.slice(0, 128),
    country,
    colo,
    asn: asnNum,
    ray,
    origin,
    fetchSite,
    userAgent,
    method: request.method.toUpperCase(),
    requestPath,
  };
}

function recordEdgeLogInIsolate(
  env: WorkerEnv,
  entry: EventLogInput,
  ctx?: ExecutionContextLike | null,
  immediate = false,
): void {
  const ns = env.HIRO_MANAGER;
  if (!ns) return;
  let buf = edgeLogsByBinding.get(ns);
  if (!buf) {
    buf = { items: [], lastFlushAt: Date.now() };
    edgeLogsByBinding.set(ns, buf);
  }
  buf.items.push({ ts: Date.now(), ...entry });
  if (buf.items.length > EDGE_LOG_MAX_BUFFER) {
    buf.items.splice(0, buf.items.length - EDGE_LOG_MAX_BUFFER);
  }
  const now = Date.now();
  if (immediate || buf.items.length >= EDGE_LOG_FLUSH_THRESHOLD || now - buf.lastFlushAt >= EDGE_LOG_FLUSH_INTERVAL_MS) {
    const flush = flushEdgeLogsToDo(env);
    if (ctx?.waitUntil) ctx.waitUntil(flush);
    else void flush;
  }
}

async function flushEdgeLogsToDo(env: WorkerEnv): Promise<void> {
  const ns = env.HIRO_MANAGER;
  if (!ns) return;
  const buf = edgeLogsByBinding.get(ns);
  if (!buf || buf.items.length === 0) return;

  const items = buf.items.splice(0, buf.items.length);
  buf.lastFlushAt = Date.now();
  if (items.length === 0) return;

  try {
    const stub = getDoStub(env);
    await stub.fetch("https://hiro-manager.internal/logs/edge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items }),
    });
  } catch {
    // Log flush is best-effort.
  }
}

function normalizeMountPrefix(raw?: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed || trimmed === "/") return "";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const clean = withLead.replace(/\/+$/, "");
  return /^\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(clean) ? clean : "";
}

export function resolveMountedPath(
  pathname: string,
  env?: Partial<WorkerEnv>,
): { basePath: string; innerPath: string } {
  const norm = pathname.replace(/\/+$/, "") || "/";
  const prefix = normalizeMountPrefix(env?.MOUNT_PREFIX);
  if (prefix) {
    if (norm === prefix) return { basePath: prefix, innerPath: "/" };
    if (norm.startsWith(`${prefix}/`)) {
      return { basePath: prefix, innerPath: norm.slice(prefix.length) || "/" };
    }
  }
  return { basePath: "", innerPath: norm };
}

function writeHiroAnalytics(
  env: WorkerEnv,
  meta: EdgeRequestMeta,
  info: {
    routeKind: string;
    cacheState: string;
    outcome: string;
    sourceId?: string;
    region?: string;
    keyFormat?: string;
    limitKind?: string;
    accessProfile?: AccessProfile;
    authTier?: string;
    userLabel?: string;
    status: number;
    latencyMs: number;
    attempts?: number;
    failover?: boolean;
    responseBytes?: number;
  },
): void {
  const ae = env.HIRO_AE;
  if (!ae || typeof ae.writeDataPoint !== "function") return;
  try {
    const clean = (v?: string) => String(v || "").trim().slice(0, 96);
    ae.writeDataPoint({
      indexes: [clean(info.routeKind) || "other"],
      blobs: [
        clean(info.routeKind),
        clean(info.cacheState),
        clean(info.outcome),
        clean(info.sourceId),
        clean(info.region),
        clean(info.keyFormat),
        clean(meta.colo),
        clean(meta.country),
        clean(info.limitKind),
        clean(info.accessProfile || "demo"),
        clean(meta.host),
        clean(info.authTier),
        clean(info.userLabel),
        clean(meta.dpopState),
      ],
      doubles: [
        Math.max(0, Math.round(info.status)),
        Math.max(0, Math.round(info.latencyMs)),
        Math.max(0, Math.round(info.attempts ?? 0)),
        info.failover ? 1 : 0,
        Math.max(0, Math.round(info.responseBytes ?? 0)),
      ],
    });
  } catch {
    // Analytics Engine writes must never disrupt live traffic.
  }
}

function recordEdgeHitInIsolate(
  env: WorkerEnv,
  routeKind: WrapperRouteKind,
  ctx?: ExecutionContextLike | null,
  dims?: {
    kind?: "edge-hit" | "rate-limited";
    region?: string;
    keyFormat?: string;
    accessProfile?: AccessProfile;
    clientKey?: string;
    immediate?: boolean;
  },
): void {
  const ns = env.HIRO_MANAGER;
  if (!ns) return;
  let buf = edgeHitsByBinding.get(ns);
  if (!buf) {
    buf = { counts: new Map(), total: 0, lastFlushAt: Date.now() };
    edgeHitsByBinding.set(ns, buf);
  }
  const kind = dims?.kind === "rate-limited" ? "rate-limited" : "edge-hit";
  const region = String(dims?.region || "").trim().toLowerCase();
  const keyFormat = String(dims?.keyFormat || "").trim().toLowerCase();
  const accessProfile: AccessProfile =
    dims?.accessProfile === "public"
      ? "public"
      : dims?.accessProfile === "internal"
        ? "internal"
        : "demo";
  const key = `${kind}|${routeKind}|${accessProfile}|${region}|${keyFormat}`;
  let entry = buf.counts.get(key);
  if (!entry) {
    entry = { routeKind, kind, region, keyFormat, accessProfile, clientKeys: new Set(), count: 0 };
    buf.counts.set(key, entry);
  }
  entry.count += 1;
  if (dims?.clientKey && entry.clientKeys.size < 64) {
    entry.clientKeys.add(dims.clientKey);
  }
  buf.total += 1;

  const now = Date.now();
  if (
    dims?.immediate ||
    buf.total >= EDGE_HIT_FLUSH_THRESHOLD ||
    now - buf.lastFlushAt >= EDGE_HIT_FLUSH_INTERVAL_MS
  ) {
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

  const items: Array<{
    routeKind: WrapperRouteKind;
    kind: "edge-hit" | "rate-limited";
    count: number;
    region?: string;
    keyFormat?: string;
    accessProfile: AccessProfile;
    clientKeys?: string[];
  }> = [];
  for (const entry of buf.counts.values()) {
    if (entry.count > 0) {
      items.push({
        routeKind: entry.routeKind,
        kind: entry.kind,
        count: entry.count,
        accessProfile: entry.accessProfile,
        ...(entry.region ? { region: entry.region } : {}),
        ...(entry.keyFormat ? { keyFormat: entry.keyFormat } : {}),
        ...(entry.clientKeys.size > 0 ? { clientKeys: [...entry.clientKeys] } : {}),
      });
    }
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
    apiKeyAuthByBinding.delete(ns);
    localDailyMissBlockedByBinding.delete(ns);
    localDailyTotalBlockedByBinding.delete(ns);
    localUnverifiedMissBlockedByBinding.delete(ns);
    localUnverifiedTotalBlockedByBinding.delete(ns);
    localUnverifiedTotalCountByBinding.delete(ns);
    localBannedClientsByBinding.delete(ns);
  }
}

function getEdgeBanExpiresAt(
  env: WorkerEnv,
  edgeMeta: EdgeMeta | null,
  clientKey: string,
  nowMs: number,
): number | null {
  if (!clientKey || clientKey === "unknown") return null;
  const ns = env.HIRO_MANAGER;
  if (ns) {
    const local = localBannedClientsByBinding.get(ns);
    if (local && local.has(clientKey)) {
      const exp = local.get(clientKey)!;
      if (exp === 0 || exp > nowMs) return exp;
      local.delete(clientKey);
    }
  }
  const metaList = edgeMeta?.bannedClients;
  if (Array.isArray(metaList)) {
    for (const item of metaList) {
      if (item && item.key === clientKey) {
        if (item.expiresAt === 0 || item.expiresAt > nowMs) return item.expiresAt;
      }
    }
  }
  return null;
}

type AutoBan429Tier = "strict" | "burst" | "exempt";

function classifyAutoBan429Tier(
  limitKind: string,
  opts?: { dailyMissExhausted?: boolean },
): { tier: AutoBan429Tier; label: string } {
  switch (limitKind) {
    case "global-concurrency":
    case "global-per-minute":
    case "source-limit":
    case "ip-qps":
    case "ip-concurrency":
    case "user-qps":
    case "user-per-minute":
    case "user-concurrency":
      // Short-window rate/concurrency throttles and shared pool saturation never auto-ban:
      // Demo continuous downloaders get brief 429 nudges without ever being banned.
      return { tier: "exempt", label: limitKind };
    case "invalid-key-qps":
    case "connect-redeem-qps":
    case "daily-total":
    case "user-per-day":
    case "user-license-per-day":
      return { tier: "strict", label: limitKind };
    case "ip-quota":
      return opts?.dailyMissExhausted
        ? { tier: "strict", label: "ip-daily-miss" }
        : { tier: "exempt", label: "ip-per-minute" };
    default:
      // Extreme edge-qps floods (>20-60 req/s sustained) still trip the high burst ceiling (600/60s).
      return { tier: "burst", label: limitKind || "do-429" };
  }
}

function record429StrikeAndMaybeAutoBan(
  env: WorkerEnv,
  meta: EdgeRequestMeta,
  limitKind: string,
  ctx?: ExecutionContextLike | null,
  nowMs = Date.now(),
  opts?: { dailyMissExhausted?: boolean },
): void {
  const clientKey = meta.clientKey;
  if (!clientKey || clientKey === "unknown") return;
  const { tier, label } = classifyAutoBan429Tier(limitKind, opts);
  if (tier === "exempt") return;

  const threshold =
    tier === "strict"
      ? parseEnvPositiveInt(env.AUTO_BAN_429_THRESHOLD, DEFAULT_AUTO_BAN_429_THRESHOLD)
      : parseEnvPositiveInt(env.AUTO_BAN_BURST_429_THRESHOLD, DEFAULT_AUTO_BAN_BURST_429_THRESHOLD);
  const scope: object = env.HIRO_MANAGER ?? fallbackQpsScope;
  let map = strike429WindowByBinding.get(scope);
  if (!map) {
    map = new Map();
    strike429WindowByBinding.set(scope, map);
  }
  const bucketKey = `${tier}:${clientKey}`;
  const cutoff = nowMs - AUTO_BAN_429_WINDOW_MS;
  let list = map.get(bucketKey);
  if (!list) {
    if (map.size >= EDGE_QPS_MAX_BUCKETS) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    list = [];
    map.set(bucketKey, list);
  } else {
    while (list.length > 0 && list[0]! <= cutoff) list.shift();
  }
  list.push(nowMs);
  if (list.length < threshold) return;

  const burstCount = list.length;
  list.length = 0;

  const ns = env.HIRO_MANAGER;
  if (ns) {
    let local = localBannedClientsByBinding.get(ns);
    if (!local) {
      local = new Map();
      localBannedClientsByBinding.set(ns, local);
    }
    if (local.size >= 4096) {
      const oldest = local.keys().next().value;
      if (oldest !== undefined) local.delete(oldest);
    }
    local.set(clientKey, nowMs + AUTO_BAN_LOCAL_FALLBACK_MS);

    const stub = getDoStub(env);
    const persist = stub
      .fetch("https://hiro-manager.internal/bans/auto", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientKey,
          clientIp: meta.clientIp,
          limitKind: label,
          burstCount,
          reason: `Sustained 429 burst (${burstCount} in 60s, ${label})`,
        }),
      })
      .then(async (res) => {
        if (res.ok) {
          const parsed = (await res.json().catch(() => null)) as { ban?: { expiresAt?: number } } | null;
          if (parsed?.ban && typeof parsed.ban.expiresAt === "number") {
            const curLocal = localBannedClientsByBinding.get(ns);
            if (curLocal) curLocal.set(clientKey, parsed.ban.expiresAt);
          }
        }
      })
      .catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(persist);
    else void persist;
  }
}

function markLocalEdgeBlocked(
  weak: WeakMap<DurableObjectNamespaceLike, { utcDay: string; subjects: Set<string> }>,
  env: WorkerEnv,
  utcDay: string,
  subject: string,
): void {
  const ns = env.HIRO_MANAGER;
  if (!ns || !subject) return;
  let entry = weak.get(ns);
  if (!entry || entry.utcDay !== utcDay) {
    entry = { utcDay, subjects: new Set() };
    weak.set(ns, entry);
  }
  if (entry.subjects.size >= 4096) {
    const oldest = entry.subjects.values().next().value;
    if (oldest !== undefined) entry.subjects.delete(oldest);
  }
  entry.subjects.add(subject);
}

function isLocallyEdgeBlocked(
  weak: WeakMap<DurableObjectNamespaceLike, { utcDay: string; subjects: Set<string> }>,
  env: WorkerEnv,
  utcDay: string,
  subject: string,
): boolean {
  const ns = env.HIRO_MANAGER;
  if (!ns || !subject) return false;
  const entry = weak.get(ns);
  return Boolean(entry && entry.utcDay === utcDay && entry.subjects.has(subject));
}

function getLocalUnverifiedTotalCount(env: WorkerEnv, utcDay: string, subject: string): number {
  const ns = env.HIRO_MANAGER;
  if (!ns || !subject) return 0;
  const entry = localUnverifiedTotalCountByBinding.get(ns);
  if (!entry || entry.utcDay !== utcDay) return 0;
  return entry.counts.get(subject) ?? 0;
}

function incrementLocalUnverifiedTotalCount(
  env: WorkerEnv,
  utcDay: string,
  subject: string,
  limit: number,
): number {
  const ns = env.HIRO_MANAGER;
  if (!ns || !subject) return 0;
  let entry = localUnverifiedTotalCountByBinding.get(ns);
  if (!entry || entry.utcDay !== utcDay) {
    entry = { utcDay, counts: new Map() };
    localUnverifiedTotalCountByBinding.set(ns, entry);
  }
  if (entry.counts.size >= 4096 && !entry.counts.has(subject)) {
    const oldest = entry.counts.keys().next().value;
    if (oldest !== undefined) entry.counts.delete(oldest);
  }
  const next = (entry.counts.get(subject) ?? 0) + 1;
  entry.counts.set(subject, next);
  if (limit > 0 && next >= limit) {
    markLocalEdgeBlocked(localUnverifiedTotalBlockedByBinding, env, utcDay, subject);
  }
  return next;
}

function recordThrottledEdgeRateLimitLog(
  env: WorkerEnv,
  throttleKey: string,
  buildEntry: (suppressed: number) => EventLogInput,
  ctx?: ExecutionContextLike | null,
  nowMs = Date.now(),
  windowMs = 60_000,
): void {
  const scope: object = env.HIRO_MANAGER ?? fallbackQpsScope;
  let map = edgeRateLimitLogThrottleByBinding.get(scope);
  if (!map) {
    map = new Map();
    edgeRateLimitLogThrottleByBinding.set(scope, map);
  }
  const existing = map.get(throttleKey);
  if (!existing) {
    if (map.size >= 2048) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(throttleKey, { lastLoggedAt: nowMs, suppressed: 0 });
    recordEdgeLogInIsolate(env, buildEntry(0), ctx, true);
    return;
  }
  if (nowMs - existing.lastLoggedAt < windowMs) {
    existing.suppressed++;
    return;
  }
  const suppressed = existing.suppressed;
  existing.lastLoggedAt = nowMs;
  existing.suppressed = 0;
  recordEdgeLogInIsolate(env, buildEntry(suppressed), ctx, true);
}

function parseEnvPositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function getScopedMap(
  weak: WeakMap<object, Map<string, number[]>>,
  env: WorkerEnv,
): Map<string, number[]> {
  const scope: object = env.HIRO_MANAGER ?? fallbackQpsScope;
  let map = weak.get(scope);
  if (!map) {
    map = new Map();
    weak.set(scope, map);
  }
  return map;
}

function pruneSecondWindow(timestamps: number[], cutoff: number): void {
  let i = 0;
  while (i < timestamps.length && timestamps[i]! <= cutoff) i++;
  if (i > 0) timestamps.splice(0, i);
}

function trimQpsMapIfLarge(map: Map<string, number[]>, cutoff: number): void {
  if (map.size <= EDGE_QPS_MAX_BUCKETS) return;
  for (const [k, list] of map) {
    pruneSecondWindow(list, cutoff);
    if (list.length === 0) map.delete(k);
    if (map.size <= EDGE_QPS_MAX_BUCKETS / 2) break;
  }
}

async function checkAndRecordEdgeQps(
  env: WorkerEnv,
  subject: string,
  limitPerSec: number,
  nowMs = Date.now(),
): Promise<boolean> {
  if (env.EDGE_RATE_LIMITER && typeof env.EDGE_RATE_LIMITER.limit === "function") {
    try {
      const res = await env.EDGE_RATE_LIMITER.limit({ key: `${subject}:${limitPerSec}` });
      if (res && res.success === false) return false;
    } catch {
      // Fallback to isolate sliding window if external binding fails.
    }
  }
  const map = getScopedMap(edgeQpsByBinding, env);
  const cutoff = nowMs - 1_000;
  const list = map.get(subject) || [];
  pruneSecondWindow(list, cutoff);
  if (list.length >= limitPerSec) {
    map.set(subject, list);
    return false;
  }
  list.push(nowMs);
  map.set(subject, list);
  trimQpsMapIfLarge(map, cutoff);
  return true;
}

function isInvalidKeyQpsExceeded(
  env: WorkerEnv,
  clientKey: string,
  limitPerSec: number,
  nowMs = Date.now(),
): boolean {
  const map = getScopedMap(invalidKeyQpsByBinding, env);
  const cutoff = nowMs - 1_000;
  const list = map.get(clientKey);
  if (!list) return false;
  pruneSecondWindow(list, cutoff);
  if (list.length === 0) {
    map.delete(clientKey);
    return false;
  }
  return list.length >= limitPerSec;
}

function recordInvalidKeyAttempt(env: WorkerEnv, clientKey: string, nowMs = Date.now()): void {
  const map = getScopedMap(invalidKeyQpsByBinding, env);
  const cutoff = nowMs - 1_000;
  const list = map.get(clientKey) || [];
  pruneSecondWindow(list, cutoff);
  list.push(nowMs);
  map.set(clientKey, list);
  trimQpsMapIfLarge(map, cutoff);
}

function recordEdgeQuotaTotalInIsolate(
  env: WorkerEnv,
  subject: string,
  ctx?: ExecutionContextLike | null,
): void {
  const ns = env.HIRO_MANAGER;
  if (!ns || !subject) return;
  let buf = edgeQuotaTotalsByBinding.get(ns);
  if (!buf) {
    buf = { counts: new Map(), total: 0, lastFlushAt: Date.now() };
    edgeQuotaTotalsByBinding.set(ns, buf);
  }
  buf.counts.set(subject, (buf.counts.get(subject) || 0) + 1);
  buf.total += 1;

  const now = Date.now();
  if (buf.total >= EDGE_QUOTA_FLUSH_THRESHOLD || now - buf.lastFlushAt >= EDGE_QUOTA_FLUSH_INTERVAL_MS) {
    const flush = flushEdgeQuotaTotalsToDo(env);
    if (ctx?.waitUntil) ctx.waitUntil(flush);
    else void flush;
  }
}

async function flushEdgeQuotaTotalsToDo(env: WorkerEnv): Promise<void> {
  const ns = env.HIRO_MANAGER;
  if (!ns) return;
  const buf = edgeQuotaTotalsByBinding.get(ns);
  if (!buf || buf.total === 0) return;

  const items: Array<{ subject: string; count: number }> = [];
  for (const [subject, count] of buf.counts.entries()) {
    if (count > 0) items.push({ subject, count });
  }
  buf.counts.clear();
  buf.total = 0;
  buf.lastFlushAt = Date.now();
  if (items.length === 0) return;

  try {
    const stub = getDoStub(env);
    await stub.fetch("https://hiro-manager.internal/quota/edge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items }),
    });
  } catch {
    // Quota total flush is best-effort.
  }
}

async function verifyPublicApiKey(
  env: WorkerEnv,
  rawKey: string,
  authEpoch: number,
): Promise<
  | {
      ok: true;
      tgUserId: string;
      tgUsername: string;
      tgDisplayName: string;
      userLabel: string;
      tier: TgUserTier;
      dailyTotalExceeded: boolean;
      dailyMissExceeded: boolean;
      cached: boolean;
    }
  | { ok: false; status: number; msg: string }
> {
  if (!rawKey) return { ok: false, status: 401, msg: "API key required" };
  const ns = env.HIRO_MANAGER;
  if (!ns) return { ok: false, status: 503, msg: "HiroManager DO binding missing" };

  const keyHash = await sha256Hex(rawKey);
  const now = Date.now();
  let bucket = apiKeyAuthByBinding.get(ns);
  if (bucket && bucket.authEpoch !== authEpoch) {
    bucket.entries.clear();
    bucket.authEpoch = authEpoch;
  }
  const hit = bucket?.entries.get(keyHash);
  if (hit && hit.expiresAt > now) {
    return {
      ok: true,
      tgUserId: hit.tgUserId,
      tgUsername: hit.tgUsername,
      tgDisplayName: hit.tgDisplayName,
      userLabel: hit.userLabel,
      tier: hit.tier,
      dailyTotalExceeded: hit.dailyTotalExceeded,
      dailyMissExceeded: hit.dailyMissExceeded,
      cached: true,
    };
  }

  const stub = getDoStub(env);
  const res = await stub.fetch("https://hiro-manager.internal/auth/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ apiKey: rawKey }),
  });
  const data = (await res.json().catch(() => null)) as
    | {
        ok?: boolean;
        tgUserId?: string;
        tgUsername?: string;
        tgDisplayName?: string;
        userLabel?: string;
        tier?: TgUserTier;
        authEpoch?: number;
        dailyTotalExceeded?: boolean;
        dailyMissExceeded?: boolean;
        msg?: string;
      }
    | null;
  if (!res.ok || !data?.ok || !data.tgUserId) {
    return { ok: false, status: res.status || 401, msg: data?.msg || "Invalid API key" };
  }

  const verifiedEpoch = typeof data.authEpoch === "number" ? data.authEpoch : authEpoch;
  if (!bucket || bucket.authEpoch !== verifiedEpoch) {
    bucket = { authEpoch: verifiedEpoch, entries: new Map() };
    apiKeyAuthByBinding.set(ns, bucket);
  }
  if (bucket.entries.size >= API_KEY_CACHE_MAX) {
    const oldestKey = bucket.entries.keys().next().value;
    if (oldestKey) bucket.entries.delete(oldestKey);
  }
  const tier: TgUserTier =
    data.tier === "unlimited" ? "unlimited" : data.tier === "sponsor" ? "sponsor" : "user";
  const tgUsername = String(data.tgUsername || "").trim();
  const tgDisplayName = String(data.tgDisplayName || "").trim();
  const userLabel = String(data.userLabel || "").trim() || (tgUsername ? `@${tgUsername}` : `tg:${data.tgUserId}`);
  const dailyTotalExceeded = Boolean(data.dailyTotalExceeded);
  const dailyMissExceeded = Boolean(data.dailyMissExceeded);
  bucket.entries.set(keyHash, {
    tgUserId: data.tgUserId,
    tgUsername,
    tgDisplayName,
    userLabel,
    tier,
    dailyTotalExceeded,
    dailyMissExceeded,
    expiresAt: Date.now() + API_KEY_CACHE_TTL_MS,
  });
  return {
    ok: true,
    tgUserId: data.tgUserId,
    tgUsername,
    tgDisplayName,
    userLabel,
    tier,
    dailyTotalExceeded,
    dailyMissExceeded,
    cached: false,
  };
}

function escapeHtmlBasic(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildPublicLandingResponse(
  request: Request,
  url: URL,
  opts: { tgBotUsername: string; publicOutput: OutputCapabilitiesConfig },
): Response {
  const method = request.method.toUpperCase();
  const host = url.host;
  const botUser = opts.tgBotUsername.replace(/^@+/, "");
  const botUrl = botUser ? `https://t.me/${botUser}` : "";
  const endpoints = ["/status", "/m3u8", "/key", "/lyrics"];
  if (opts.publicOutput.webPlayback !== false) endpoints.push("/webplayback");
  if (opts.publicOutput.license !== false) endpoints.push("/license");
  if (opts.publicOutput.classic !== false) endpoints.push("/classic");

  const accept = (request.headers.get("accept") || "").toLowerCase();
  if (!accept.includes("text/html")) {
    const payload = {
      service: "hiro-manager",
      auth: {
        required: true,
        header: "Authorization: Bearer <key>",
        url: `https://<key>@${host}`,
        ...(botUrl ? { telegramBot: botUrl } : {}),
      },
      endpoints,
      keyFormats: opts.publicOutput.keyFormats,
    };
    return new Response(method === "HEAD" ? null : JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=60",
        "x-content-type-options": "nosniff",
      },
    });
  }

  const botCta = botUrl
    ? `<p class="cta"><a href="${escapeHtmlBasic(botUrl)}" target="_blank" rel="noopener noreferrer">Open @${escapeHtmlBasic(botUser)} on Telegram to get an API key</a></p>`
    : `<p class="muted">Request an API key from the Telegram Authorization Bot to access this endpoint.</p>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Hiro Manager API</title>
<link rel="icon" type="image/png" href="/icon.png" />
<link rel="icon" href="/favicon.ico" />
<style>
  :root { color-scheme: light dark; --bg: #f6f8fc; --fg: #181a1f; --muted: #5f6573; --code-bg: #e9eef6; --accent: #0b57d0; --border: rgba(15,23,42,.1); }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0f131a; --fg: #e8ebf2; --muted: #939cad; --code-bg: #1c2330; --accent: #8ab4f8; --border: rgba(255,255,255,.1); }
  }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--fg); line-height: 1.6; }
  main { max-width: 640px; margin: 12vh auto 0; padding: 0 24px 48px; }
  .brand { display: flex; align-items: center; gap: 12px; margin: 0 0 8px; }
  .brand img { width: 34px; height: 34px; border-radius: 9px; flex: none; }
  h1 { font-size: 24px; font-weight: 650; margin: 0; letter-spacing: -0.02em; }
  p { margin: 0 0 16px; }
  .muted { color: var(--muted); }
  .cta a { display: inline-block; padding: 10px 18px; border-radius: 999px; background: var(--accent); color: #fff; text-decoration: none; font-weight: 600; font-size: 14px; }
  @media (prefers-color-scheme: dark) { .cta a { color: #062e6f; } }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: 28px 0 8px; }
  pre { margin: 0 0 12px; padding: 12px 14px; border-radius: 12px; background: var(--code-bg); border: 1px solid var(--border); overflow-x: auto; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .eps { display: flex; flex-wrap: wrap; gap: 8px; }
  .ep { padding: 4px 10px; border-radius: 999px; background: var(--code-bg); border: 1px solid var(--border); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
</style>
</head>
<body>
  <main>
    <div class="brand">
      <img src="/icon.png" alt="AMDL" width="34" height="34" />
      <h1>Hiro Manager Relay API</h1>
    </div>
    <p class="muted">Authenticated Apple Music wrapper endpoint. All API calls require a personal API key.</p>
    ${botCta}
    <h2>Authentication</h2>
    <pre>Authorization: Bearer &lt;key&gt;
# Or embedded in URL for clients without custom headers:
https://&lt;key&gt;@${escapeHtmlBasic(host)}/status</pre>
    <h2>Available Endpoints</h2>
    <div class="eps">${endpoints.map((ep) => `<span class="ep">${escapeHtmlBasic(ep)}</span>`).join("")}</div>
  </main>
</body>
</html>`;

  return new Response(method === "HEAD" ? null : html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=60",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
    },
  });
}

async function loadEdgeMeta(env: WorkerEnv, nowMs: number, canRetry = true): Promise<EdgeMeta | null> {
  if (!env.HIRO_MANAGER) return null;
  const ns = env.HIRO_MANAGER;
  const cached = edgeMetaByBinding.get(ns);
  if (cached && cached.expiresAt > nowMs) return cached.value;

  // Never share an in-flight DO fetch Promise across Worker requests:
  // Cloudflare's handle_cross_request_promise_resolution rejects awaiting a
  // Promise whose originating request has already ended.
  const startGen = edgeMetaGenByBinding.get(ns) ?? 0;
  try {
    const stub = getDoStub(env);
    const res = await stub.fetch("https://hiro-manager.internal/meta", { method: "GET" });
    if (res.ok) {
      const data = (await res.json()) as EdgeMeta;
      if (data && typeof data === "object" && typeof data.cacheEpoch === "number") {
        // A concurrent config change or revocation also invalidates this request's snapshot.
        if ((edgeMetaGenByBinding.get(ns) ?? 0) !== startGen) {
          return canRetry ? loadEdgeMeta(env, nowMs, false) : null;
        }
        edgeMetaByBinding.set(ns, { value: data, expiresAt: nowMs + EDGE_META_TTL_MS });
        // Sync isolate-local daily block caches with authoritative /meta snapshot so
        // admin quota increases or sponsor upgrades take effect within one /meta TTL.
        localDailyMissBlockedByBinding.delete(ns);
        localDailyTotalBlockedByBinding.delete(ns);
        localBannedClientsByBinding.delete(ns);
        return data;
      }
    }
  } catch {
    // Fallback to static env when DO binding does not implement /meta.
  }
  return null;
}

function scopedL1CacheKey(
  baseKey: string,
  edgeMeta: EdgeMeta | null,
  route: Extract<ParsedWrapperRoute, { ok: true }>,
): string {
  const u = new URL(baseKey);
  if (edgeMeta) {
    const epochTag =
      route.kind === "status"
        ? `s${edgeMeta.statusEpoch ?? edgeMeta.cacheEpoch}`
        : String(edgeMeta.cacheEpoch);
    u.searchParams.set("__e", epochTag);
  }
  if (route.targetKeyFormat) u.searchParams.set("__fmt", route.targetKeyFormat);
  return u.toString();
}

async function buildClientResponse(opts: {
  demoAccess?: DemoAccess;
  status: number;
  contentType: string | null;
  bodyText: string | null;
  origin: string;
  browserTTL: number;
  cacheState: string;
  extraHeaders?: Record<string, string>;
  corsOpts?: { allowAuthorization?: boolean; allowAnyOrigin?: boolean };
}): Promise<Response> {
  // Only the client response may carry session state, never the shared L1 entry.
  const renewal = opts.status === 200 ? await opts.demoAccess?.renew?.() : undefined;
  const scope = opts.demoAccess ? "private" : "public";
  const ttl = opts.demoAccess ? Math.min(opts.browserTTL, opts.demoAccess.remainingSec) : opts.browserTTL;
  const cacheControl = ttl > 0 ? `${scope}, max-age=${ttl}` : "no-store";
  return new Response(opts.bodyText, {
    status: opts.status,
    headers: {
      "content-type": opts.contentType || "application/json; charset=utf-8",
      "cache-control": renewal ? "private, no-store" : cacheControl,
      ...(renewal ? { "set-cookie": renewal } : {}),
      "x-relay-cache": opts.cacheState,
      ...corsHeaders(opts.origin, opts.corsOpts),
      ...(opts.extraHeaders || {}),
    },
  });
}

function redirectNoStore(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      location,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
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

async function handleAdminRoutes(
  request: Request,
  env: WorkerEnv,
  url: URL,
  ctx?: ExecutionContextLike | null,
  basePath = "",
): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  const meta = extractRequestMeta(request, url);
  const cookiePath = basePath || "/";
  const authenticate = () => checkAdminAuth(request, env, Date.now(), ctx?.access);

  if (path === "/admin") {
    if (method !== "GET" && method !== "HEAD") {
      return adminJson(405, { ok: false, msg: "Method not allowed" });
    }
    const enabled = isAdminEnabled(env);
    const auth = enabled ? await authenticate() : null;
    if (auth && !auth.ok && auth.status === 503) return adminJson(auth.status, { ok: false, msg: auth.msg });
    const html = renderAdminHtml({
      adminEnabled: enabled,
      authenticated: auth?.ok ?? false,
      origin: `${url.origin}${basePath}`,
      basePath,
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
    const auth = await authenticate();
    if (!auth.ok && auth.status === 503) return adminJson(auth.status, { ok: false, msg: auth.msg });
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
      recordEdgeLogInIsolate(
        env,
        {
          category: "admin",
          level: "warn",
          action: "admin.login",
          method,
          path,
          status: 403,
          clientIp: meta.clientIp,
          summary: "Cross-origin admin login rejected",
          detail: { ...meta, ok: false, reason: "cross-origin", expectedOrigin: url.origin },
        },
        ctx,
        true,
      );
      return adminJson(403, { ok: false, msg: "Cross-origin login rejected" });
    }
    let body: { password?: unknown };
    try {
      body = (await request.json()) as { password?: unknown };
    } catch {
      return adminJson(400, { ok: false, msg: "Invalid JSON body" });
    }
    if (!(await verifyAdminPassword(body?.password, env))) {
      recordEdgeLogInIsolate(
        env,
        {
          category: "admin",
          level: "warn",
          action: "admin.login",
          method,
          path,
          status: 401,
          clientIp: meta.clientIp,
          summary: "Admin login failed: wrong password",
          detail: { ok: false, reason: "invalid-password", ...meta },
        },
        ctx,
        true,
      );
      return adminJson(401, { ok: false, msg: "管理密码错误" });
    }
    const cookie = await issueAdminCookie(request, env, Date.now(), cookiePath);
    recordEdgeLogInIsolate(
      env,
      {
        category: "admin",
        level: "info",
        action: "admin.login",
        method,
        path,
        status: 200,
        clientIp: meta.clientIp,
        summary: "Admin signed in via password",
        detail: { ok: true, authMethod: "password", ...meta },
      },
      ctx,
      true,
    );
    return adminJson(200, { ok: true, authenticated: true }, { "set-cookie": cookie });
  }

  if (path === "/_admin/auth/logout") {
    if (method !== "POST") return adminJson(405, { ok: false, msg: "Method not allowed" });
    recordEdgeLogInIsolate(
      env,
      {
        category: "admin",
        level: "info",
        action: "admin.logout",
        method,
        path,
        status: 200,
        clientIp: meta.clientIp,
        summary: "Admin signed out",
        detail: { ok: true, ...meta },
      },
      ctx,
      true,
    );
    return adminJson(200, { ok: true }, { "set-cookie": clearAdminCookie(request, cookiePath) });
  }

  const auth = await authenticate();
  if (!auth.ok) {
    if (auth.status === 401 || auth.status === 403) {
      recordEdgeLogInIsolate(
        env,
        {
          category: "admin",
          level: "warn",
          action: "admin.auth-denied",
          method,
          path,
          status: auth.status,
          clientIp: meta.clientIp,
          summary: `${auth.status} ${auth.msg}`,
          detail: { ok: false, reason: auth.msg, ...meta },
        },
        ctx,
        true,
      );
    }
    return adminJson(auth.status, { ok: false, msg: auth.msg });
  }
  if (!env.HIRO_MANAGER) return adminJson(503, { ok: false, msg: "HiroManager DO binding missing" });

  const doPath = path.replace(/^\/_admin/, "/admin");
  if (
    method === "GET" &&
    (doPath === "/admin/overview" ||
      doPath === "/admin/metrics" ||
      doPath === "/admin/logs" ||
      doPath === "/admin/logs/backups" ||
      doPath === "/admin/tg/users")
  ) {
    await Promise.all([flushEdgeHitsToDo(env), flushEdgeLogsToDo(env), flushEdgeQuotaTotalsToDo(env)]);
  }
  if (method === "POST" && doPath === "/admin/logs/backup") {
    await flushEdgeLogsToDo(env);
  }
  const stub = getDoStub(env);
  const initHeaders: Record<string, string> = {
    "content-type": "application/json",
    "x-admin-actor": `${auth.method}:${auth.user || "admin"}`,
    "x-admin-client-ip": meta.clientIp,
  };
  if (meta.country) initHeaders["x-admin-country"] = meta.country;
  if (meta.colo) initHeaders["x-admin-colo"] = meta.colo;
  if (meta.ray) initHeaders["x-admin-ray"] = meta.ray;
  const init: RequestInit = {
    method,
    headers: initHeaders,
  };
  if (method !== "GET" && method !== "HEAD") {
    init.body = await request.text();
  }
  const doRes = await stub.fetch(`https://hiro-manager.internal${doPath}${url.search}`, init);

  if (
    method !== "GET" &&
    (doPath === "/admin/config" ||
      doPath === "/admin/cache/purge" ||
      doPath === "/admin/demo-sessions/revoke" ||
      doPath.startsWith("/admin/accounts/") ||
      doPath.startsWith("/admin/sources/") ||
      doPath.startsWith("/admin/relays/") ||
      doPath.startsWith("/admin/tg/") ||
      doPath === "/admin/bans" ||
      doPath.startsWith("/admin/bans/"))
  ) {
    invalidateEdgeMeta(env);
  }

  const resHeaders: Record<string, string> = {
    "content-type": doRes.headers.get("content-type") || "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
  };
  const disp = doRes.headers.get("content-disposition");
  if (disp) {
    resHeaders["content-disposition"] = disp;
    const bodyBuf = await doRes.arrayBuffer();
    return new Response(bodyBuf, {
      status: doRes.status,
      headers: resHeaders,
    });
  }

  const bodyText = await doRes.text();
  return new Response(bodyText, {
    status: doRes.status,
    headers: resHeaders,
  });
}

export interface HandleFetchDeps {
  cache?: CacheLike | null;
  fetchImpl?: typeof globalThis.fetch;
  now?: () => number;
}

export async function handleFetch(
  request: Request,
  env: WorkerEnv,
  ctx?: ExecutionContextLike | null,
  deps: HandleFetchDeps = {},
): Promise<Response> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const url = new URL(request.url);
  const { basePath, innerPath: pathname } = resolveMountedPath(url.pathname, env);
  const innerUrl = basePath ? new URL(`${url.origin}${pathname}${url.search}`) : url;
  const method = request.method.toUpperCase();

  // Telegram Bot Webhook endpoint (authenticated strictly via X-Telegram-Bot-Api-Secret-Token).
  if (pathname === "/_tg/webhook") {
    if (method !== "POST") {
      return jsonResponse(405, { ok: false, msg: "Method not allowed" });
    }
    const meta = extractRequestMeta(request, url);
    const verify = await verifyTelegramWebhookSecret(request, env);
    if (!verify.ok) {
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: "warn",
          action: "tg.webhook.auth-denied",
          method,
          path: pathname,
          status: verify.status,
          clientIp: meta.clientIp,
          durationMs: Math.max(0, now() - startedAt),
          summary: `${verify.status} ${verify.msg}`,
          detail: { reason: verify.msg, clientIp: meta.clientIp, ray: meta.ray },
        },
        ctx,
        true,
      );
      return jsonResponse(verify.status, { ok: false, msg: verify.msg });
    }
    if (!env.HIRO_MANAGER) {
      return jsonResponse(503, { ok: false, msg: "HiroManager DO binding missing" });
    }
    const rawUpdate = await request.text();
    const stub = getDoStub(env);
    const doRes = await stub.fetch("https://hiro-manager.internal/tg/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rawUpdate,
    });
    if (doRes.headers.get("x-tg-invalidate-meta") === "1") {
      invalidateEdgeMeta(env);
    }
    const bodyText = await doRes.text();
    return new Response(bodyText, {
      status: doRes.status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }

  const edgeMeta = await loadEdgeMeta(env, startedAt);
  const effectiveEnv: WorkerEnv = edgeMeta
    ? {
        ...env,
        ALLOWED_ORIGINS: edgeMeta.allowedOrigins,
        ENFORCE_ORIGIN: edgeMeta.enforceOrigin ? "true" : "false",
        PUBLIC_API_HOSTS: edgeMeta.publicApiHosts ?? env.PUBLIC_API_HOSTS,
        PUBLIC_API_BASE_URL: edgeMeta.publicApiBaseUrl ?? env.PUBLIC_API_BASE_URL,
        TG_BOT_USERNAME: edgeMeta.tgBotUsername ?? env.TG_BOT_USERNAME,
      }
    : env;

  const accessProfile: AccessProfile = resolveAccessProfile(url, effectiveEnv);
  const isPublicProfile = accessProfile === "public";

  if ((pathname === "/favicon.ico" || pathname === "/icon.png") && (method === "GET" || method === "HEAD")) {
    const isIco = pathname === "/favicon.ico";
    const body = isIco ? getAmdlFaviconIco() : getAmdlFaviconPng();
    return new Response(method === "HEAD" ? null : body, {
      status: 200,
      headers: {
        "content-type": isIco ? "image/x-icon" : "image/png",
        "cache-control": "public, max-age=86400",
        "x-content-type-options": "nosniff",
      },
    });
  }

  if (pathname === "/" && (method === "GET" || method === "HEAD")) {
    const meta = extractRequestMeta(request, url);
    if (isPublicProfile) {
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: "info",
          action: "public-landing",
          method,
          path: meta.requestPath,
          status: 200,
          clientIp: meta.clientIp,
          durationMs: Math.max(0, now() - startedAt),
          summary: `Served public API landing (${url.host})`,
          detail: { accessProfile, ...meta },
        },
        ctx,
      );
      return buildPublicLandingResponse(request, url, {
        tgBotUsername: String(effectiveEnv.TG_BOT_USERNAME || "").trim(),
        publicOutput: edgeMeta?.publicOutput ?? DEFAULT_PUBLIC_OUTPUT_FLAGS,
      });
    }
    const redirectTarget = `${basePath}/admin${url.search}`;
    recordEdgeLogInIsolate(
      env,
      {
        category: "edge",
        level: "info",
        action: "root-redirect",
        method,
        path: meta.requestPath,
        status: 302,
        clientIp: meta.clientIp,
        durationMs: Math.max(0, now() - startedAt),
        summary: `Redirect ${basePath || "/"} → ${redirectTarget}`,
        detail: { target: redirectTarget, ...meta },
      },
      ctx,
    );
    return redirectNoStore(redirectTarget);
  }

  if (pathname === "/admin" || pathname.startsWith("/_admin/")) {
    if (isPublicProfile) {
      return jsonResponse(404, { code: 404, msg: "Not found" });
    }
    return handleAdminRoutes(request, env, innerUrl, ctx, basePath);
  }

  if (pathname === "/_session" && (isPublicProfile || basePath !== normalizeMountPrefix(env.MOUNT_PREFIX))) {
    return jsonResponse(404, { code: 404, msg: "Not found" });
  }

  const meta = extractRequestMeta(request, url);
  const banExpiresAt = getEdgeBanExpiresAt(env, edgeMeta, meta.clientKey, startedAt);
  if (banExpiresAt !== null) {
    const elapsedMs = Math.max(0, now() - startedAt);
    const retryAfterSec = banExpiresAt > 0 ? Math.max(1, Math.ceil((banExpiresAt - startedAt) / 1000)) : 0;
    writeHiroAnalytics(env, meta, {
      routeKind: "reject",
      cacheState: "NONE",
      outcome: "ip-banned",
      limitKind: "ip-banned",
      accessProfile,
      authTier: "banned",
      status: 403,
      latencyMs: elapsedMs,
    });
    recordThrottledEdgeRateLimitLog(
      env,
      `ip:${meta.clientKey}|ip-banned`,
      (suppressed) => ({
        category: "edge",
        level: "warn",
        action: "ip-ban-reject",
        method,
        path: meta.requestPath,
        status: 403,
        cacheState: "NONE",
        clientIp: meta.clientIp,
        durationMs: elapsedMs,
        summary: `403 Banned client rejected at edge (${meta.clientKey})${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
        detail: {
          limitKind: "ip-banned",
          edgeBlocked: true,
          expiresAt: banExpiresAt,
          ...(retryAfterSec > 0 ? { retryAfterSec } : {}),
          ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
          accessProfile,
          ...meta,
        },
      }),
      ctx,
      startedAt,
      600_000,
    );
    return jsonResponse(
      403,
      {
        code: 403,
        msg:
          banExpiresAt > 0
            ? "Access temporarily suspended due to abusive traffic"
            : "Access denied",
      },
      "",
      {
        "x-relay-limit-kind": "ip-banned",
        ...(retryAfterSec > 0 ? { "retry-after": String(retryAfterSec) } : {}),
      },
    );
  }

  const demoContext = () => ({
    request, url, basePath, env: effectiveEnv,
    clientIp: meta.clientIp, clientKey: meta.clientKey,
    policy: resolveDemoSessionPolicy(env, edgeMeta),
    nowSec: Math.floor(startedAt / 1000),
  });
  if (pathname === "/_session" && method !== "OPTIONS") {
    if (method !== "GET" && method !== "POST") {
      return jsonResponse(405, { code: 405, msg: "Method not allowed" });
    }
    if (!edgeMeta && env.HIRO_MANAGER) return jsonResponse(503, { code: 503, msg: "Demo policy unavailable" });
    if (method === "GET") return inspectDemoSession(demoContext());
    const mint = await mintDemoSession(demoContext(), deps.fetchImpl ?? globalThis.fetch);
    const elapsedMs = Math.max(0, now() - startedAt);
    const status = mint.response.status;
    writeHiroAnalytics(env, meta, {
      routeKind: "session",
      cacheState: "NONE",
      outcome: mint.ok
        ? "ok"
        : status === 429
          ? "rate-limited"
          : status >= 500
            ? "server-error"
            : "auth-reject",
      limitKind: mint.ok ? "" : mint.reason,
      accessProfile: "demo",
      authTier: "demo-session",
      status,
      latencyMs: elapsedMs,
    });
    if (mint.ok) {
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: "info",
          action: "demo-session",
          method,
          path: meta.requestPath,
          status,
          cacheState: "NONE",
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: `200 Demo session minted (${mint.dpopBound ? "DPoP bound" : "unbound"})`,
          detail: {
            routeKind: "session",
            accessProfile: "demo",
            authKind: "demo-session",
            reason: mint.reason,
            dpopBound: mint.dpopBound,
            ...(mint.turnstileAction ? { turnstileAction: mint.turnstileAction } : {}),
            ...(mint.turnstileHostname ? { turnstileHostname: mint.turnstileHostname } : {}),
            ...meta,
          },
        },
        ctx,
        true,
      );
    } else {
      recordThrottledEdgeRateLimitLog(
        env,
        `ip:${meta.clientKey}|demo-session|${mint.reason}`,
        (suppressed) => ({
          category: "edge",
          level: status >= 500 ? "error" : "warn",
          action: "demo-session",
          method,
          path: meta.requestPath,
          status,
          cacheState: "NONE",
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: `${status} Demo session mint failed (${mint.reason})${mint.turnstileErrorCodes?.length ? ` [${mint.turnstileErrorCodes.join(",")}]` : ""}${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
          detail: {
            routeKind: "session",
            accessProfile: "demo",
            authKind: "demo-session",
            reason: mint.reason,
            dpopBound: false,
            ...(mint.retryAfterSec ? { retryAfterSec: mint.retryAfterSec } : {}),
            ...(mint.siteverifyStatus ? { siteverifyStatus: mint.siteverifyStatus } : {}),
            ...(mint.turnstileErrorCodes?.length ? { turnstileErrorCodes: mint.turnstileErrorCodes } : {}),
            ...(mint.turnstileAction ? { turnstileAction: mint.turnstileAction } : {}),
            ...(mint.turnstileHostname ? { turnstileHostname: mint.turnstileHostname } : {}),
            ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
            ...meta,
          },
        }),
        ctx,
        startedAt,
      );
    }
    return mint.response;
  }

  if (pathname === "/connect/redeem") {
    if (!isPublicProfile) {
      return jsonResponse(404, { code: 404, msg: "Not found" });
    }
    const connectOrigin = (request.headers.get("origin") || "").trim();
    const connectCors = { allowAuthorization: false, allowAnyOrigin: true };
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { "cache-control": "no-store", ...corsHeaders(connectOrigin, connectCors) },
      });
    }
    if (method !== "POST") {
      return jsonResponse(405, { code: 405, msg: "Method not allowed" }, connectOrigin, {}, connectCors);
    }
    const redeemQps =
      edgeMeta?.publicLimits?.invalidKeyQps ?? parseEnvPositiveInt(env.PUBLIC_INVALID_KEY_QPS, 5);
    const allowed = await checkAndRecordEdgeQps(env, `connect-redeem:${meta.clientKey}`, redeemQps, startedAt);
    if (!allowed) {
      record429StrikeAndMaybeAutoBan(env, meta, "connect-redeem-qps", ctx, startedAt);
      return jsonResponse(
        429,
        { code: 429, msg: "Too many connect redeem requests; retry shortly" },
        connectOrigin,
        { "retry-after": "1", "x-relay-limit-kind": "connect-redeem-qps" },
        connectCors,
      );
    }
    if (!env.HIRO_MANAGER) {
      return jsonResponse(503, { code: 503, msg: "HiroManager DO binding missing" }, connectOrigin, {}, connectCors);
    }
    const rawBody = await request.text();
    const stub = getDoStub(env);
    const doRes = await stub.fetch("https://hiro-manager.internal/connect/redeem", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rawBody,
    });
    const resText = await doRes.text();
    return new Response(resText, {
      status: doRes.status,
      headers: {
        "content-type": doRes.headers.get("content-type") || "application/json; charset=utf-8",
        "cache-control": "no-store",
        ...corsHeaders(connectOrigin, connectCors),
      },
    });
  }

  if (pathname === "/connect" || pathname.startsWith("/connect/")) {
    if (!isPublicProfile) {
      return jsonResponse(404, { code: 404, msg: "Not found" });
    }
    if (method !== "GET" && method !== "HEAD") {
      return jsonResponse(405, { code: 405, msg: "Method not allowed" });
    }
    let pathTicket = "";
    if (pathname.startsWith("/connect/")) {
      const rawSeg = pathname.slice("/connect/".length).split("/")[0] || "";
      try {
        pathTicket = decodeURIComponent(rawSeg);
      } catch {
        pathTicket = rawSeg;
      }
    }
    const ticket = (pathTicket || url.searchParams.get("ticket") || "").trim();
    return buildConnectBridgeResponse(request, url, {
      ticket,
      tgBotUsername: String(effectiveEnv.TG_BOT_USERNAME || "").trim(),
    });
  }

  const globalCaches = (globalThis as { caches?: { default?: CacheLike } }).caches;
  const cache: CacheLike | null = deps.cache !== undefined ? deps.cache : (globalCaches?.default ?? null);

  const isPostAllowed = method === "POST" && pathname === "/license";
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && !isPostAllowed) {
    recordEdgeLogInIsolate(
      env,
      {
        category: "edge",
        level: "warn",
        action: "method-reject",
        method,
        path: meta.requestPath,
        status: 405,
        clientIp: meta.clientIp,
        durationMs: Math.max(0, now() - startedAt),
        summary: `Method ${method} not allowed`,
        detail: { reason: "Method not allowed", accessProfile, ...meta },
      },
      ctx,
      true,
    );
    return jsonResponse(405, { code: 405, msg: "Method not allowed" });
  }

  const corsOpts = isPublicProfile
    ? { allowAuthorization: true, allowAnyOrigin: true }
    : undefined;

  let demoAccess: DemoAccess | undefined;
  let demoUnverified = false;
  let demoUnverifiedTotalLimit = 0;
  let accessOrigin = "";
  let authUserId = "";
  let authUsername = "";
  let authDisplayName = "";
  let authUserLabel = "";
  let authTier: TgUserTier | "" = "";
  let verifiedDailyTotalExceeded = false;
  let verifiedDailyMissExceeded = false;

  if (isPublicProfile) {
    accessOrigin = (request.headers.get("origin") || "").trim();
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "cache-control": "no-store",
          ...corsHeaders(accessOrigin, corsOpts),
        },
      });
    }
    const invalidKeyQps =
      edgeMeta?.publicLimits?.invalidKeyQps ?? parseEnvPositiveInt(env.PUBLIC_INVALID_KEY_QPS, 5);
    if (isInvalidKeyQpsExceeded(env, meta.clientKey, invalidKeyQps, startedAt)) {
      record429StrikeAndMaybeAutoBan(env, meta, "invalid-key-qps", ctx, startedAt);
      const elapsedMs = Math.max(0, now() - startedAt);
      recordEdgeHitInIsolate(env, "status", ctx, {
        kind: "rate-limited",
        accessProfile,
        clientKey: `ip:${meta.clientKey}`,
      });
      writeHiroAnalytics(env, meta, {
        routeKind: "reject",
        cacheState: "NONE",
        outcome: "rate-limited",
        limitKind: "invalid-key-qps",
        accessProfile,
        authTier: "invalid-key",
        status: 429,
        latencyMs: elapsedMs,
      });
      recordThrottledEdgeRateLimitLog(
        env,
        `ip:${meta.clientKey}|invalid-key-qps`,
        (suppressed) => ({
          category: "edge",
          level: "warn",
          action: "rate-limit",
          method,
          path: meta.requestPath,
          status: 429,
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: `429 Invalid key QPS limit exceeded (${meta.clientKey})${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
          detail: {
            limitKind: "invalid-key-qps",
            invalidKeyQps,
            ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
            accessProfile,
            ...meta,
          },
        }),
        ctx,
        startedAt,
      );
      return jsonResponse(
        429,
        { code: 429, msg: "Too many unauthenticated or invalid API key requests; retry shortly" },
        accessOrigin,
        { "retry-after": "1", "x-relay-limit-kind": "invalid-key-qps" },
        corsOpts,
      );
    }

    const extracted = extractApiKeyFromRequest(request);
    if (!extracted.key) {
      recordInvalidKeyAttempt(env, meta.clientKey, startedAt);
      const elapsedMs = Math.max(0, now() - startedAt);
      writeHiroAnalytics(env, meta, {
        routeKind: "reject",
        cacheState: "NONE",
        outcome: "auth-reject",
        status: 401,
        latencyMs: elapsedMs,
      });
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: "warn",
          action: "apikey-reject",
          method,
          path: meta.requestPath,
          status: 401,
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: `401 API key required (${url.host})`,
          detail: { reason: "API key required", accessProfile, authKind: "api-key", ...meta },
        },
        ctx,
        true,
      );
      return jsonResponse(
        401,
        { code: 401, msg: "API key required" },
        accessOrigin,
        { "www-authenticate": 'Bearer realm="hiro-manager"' },
        corsOpts,
      );
    }

    const authEpoch = edgeMeta?.authEpoch ?? 1;
    const verified = await verifyPublicApiKey(env, extracted.key, authEpoch);
    if (!verified.ok) {
      recordInvalidKeyAttempt(env, meta.clientKey, startedAt);
      const elapsedMs = Math.max(0, now() - startedAt);
      writeHiroAnalytics(env, meta, {
        routeKind: "reject",
        cacheState: "NONE",
        outcome: "auth-reject",
        status: verified.status,
        latencyMs: elapsedMs,
      });
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: "warn",
          action: "apikey-reject",
          method,
          path: meta.requestPath,
          status: verified.status,
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: `${verified.status} ${verified.msg}`,
          detail: {
            reason: verified.msg,
            accessProfile,
            authKind: "api-key",
            scheme: extracted.scheme,
            ...meta,
          },
        },
        ctx,
        true,
      );
      return jsonResponse(
        verified.status,
        { code: verified.status, msg: verified.msg },
        accessOrigin,
        verified.status === 401 ? { "www-authenticate": 'Bearer realm="hiro-manager"' } : {},
        corsOpts,
      );
    }
    authUserId = verified.tgUserId;
    authUsername = verified.tgUsername;
    authDisplayName = verified.tgDisplayName;
    authUserLabel = verified.userLabel;
    authTier = verified.tier;
    verifiedDailyTotalExceeded = verified.dailyTotalExceeded;
    verifiedDailyMissExceeded = verified.dailyMissExceeded;
  } else {
    const isDemoApi = /^\/(status|m3u8|key|lyrics|webplayback|license|classic)$/.test(pathname);
    const access = checkRequestAccess(request, effectiveEnv);
    if (!access.ok) {
      const publicApiUrl = isDemoApi && access.status === 403 ? effectiveEnv.PUBLIC_API_BASE_URL?.trim() : "";
      const redirect = publicApiUrl &&
        (method === "GET" || method === "HEAD") &&
        request.headers.get("sec-fetch-mode")?.trim().toLowerCase() === "navigate" &&
        request.headers.get("accept")?.toLowerCase().includes("text/html");
      const status = redirect ? 302 : access.status;
      const action = redirect ? "origin-redirect" : "origin-reject";
      const elapsedMs = Math.max(0, now() - startedAt);
      writeHiroAnalytics(env, meta, {
        routeKind: "reject",
        cacheState: "NONE",
        outcome: action,
        status,
        latencyMs: elapsedMs,
      });
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: redirect ? "info" : "warn",
          action,
          method,
          path: meta.requestPath,
          status,
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: redirect
            ? `302 Redirect Demo navigation to ${publicApiUrl}`
            : `${status} ${access.msg}${meta.origin ? ` (${meta.origin})` : ""}`,
          detail: {
            reason: access.msg,
            ...(publicApiUrl ? { publicApiUrl } : {}),
            accessProfile,
            authKind: "origin",
            allowedOrigins: effectiveEnv.ALLOWED_ORIGINS,
            enforceOrigin: effectiveEnv.ENFORCE_ORIGIN !== "false",
            ...meta,
          },
        },
        ctx,
        true,
      );
      if (redirect) return redirectNoStore(publicApiUrl);
      const msg = publicApiUrl
        ? `${access.msg}. For AMDL Desktop or CLI, use ${publicApiUrl} with an API key.`
        : access.msg;
      return jsonResponse(status, { code: status, msg, ...(publicApiUrl ? { publicApiUrl } : {}) }, access.origin);
    }
    accessOrigin = access.origin;
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "cache-control": "no-store",
          ...corsHeaders(accessOrigin),
        },
      });
    }
    if (isDemoApi && pathname !== "/status") {
      // Never fall back to a disabled static switch or epoch 1 on a failed /meta refresh.
      if (!edgeMeta && env.HIRO_MANAGER) return jsonResponse(503, { code: 503, msg: "Demo policy unavailable" });
      const demo = demoContext();
      if (demo.policy.demoSessionRequired) {
        const auth = await authorizeDemo(demo, accessOrigin);
        meta.dpopState = auth.dpopState;
        if (auth.ok) {
          demoAccess = auth;
        } else if (
          !auth.hasValidSession &&
          demo.policy.demoUnverifiedIpPerDay > 0 &&
          demo.policy.demoUnverifiedIpTotalPerDay > 0
        ) {
          demoUnverified = true;
          demoUnverifiedTotalLimit = demo.policy.demoUnverifiedIpTotalPerDay;
        } else {
          const elapsedMs = Math.max(0, now() - startedAt);
          const routeKind = pathname.slice(1) || "unknown";
          writeHiroAnalytics(env, meta, {
            routeKind,
            cacheState: "NONE",
            outcome: "auth-reject",
            limitKind: auth.reason,
            accessProfile,
            authTier: auth.hasValidSession ? "demo-session" : "demo-unverified",
            status: 401,
            latencyMs: elapsedMs,
          });
          recordThrottledEdgeRateLimitLog(
            env,
            `ip:${meta.clientKey}|demo-auth|${auth.reason}`,
            (suppressed) => ({
              category: "edge",
              level: "warn",
              action: "demo-auth",
              method,
              path: meta.requestPath,
              status: 401,
              cacheState: "NONE",
              clientIp: meta.clientIp,
              durationMs: elapsedMs,
              summary: `401 Demo auth rejected (${auth.reason})${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
              detail: {
                routeKind,
                reason: auth.reason,
                limitKind: auth.reason,
                edgeBlocked: true,
                accessProfile,
                authKind: auth.hasValidSession ? "demo-session" : "demo-unverified",
                ...(auth.clockSkew ? { clockSkew: true } : {}),
                ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
                ...meta,
              },
            }),
            ctx,
            startedAt,
          );
          return auth.response;
        }
      }
    }
  }

  const authKind = isPublicProfile
    ? "api-key"
    : demoAccess
      ? "demo-session"
      : demoUnverified
        ? "demo-unverified"
        : "origin";
  const analyticsTier = isPublicProfile ? (authTier || "user") : authKind;
  const profileOutput = isPublicProfile
    ? (edgeMeta?.publicOutput ?? DEFAULT_PUBLIC_OUTPUT_FLAGS)
    : edgeMeta?.output;
  const route = parseWrapperRoute(innerUrl, profileOutput, method, accessProfile);
  if (!route.ok) {
    const elapsedMs = Math.max(0, now() - startedAt);
    writeHiroAnalytics(env, meta, {
      routeKind: "reject",
      cacheState: "NONE",
      outcome: "route-reject",
      status: route.status,
      latencyMs: elapsedMs,
    });
    recordEdgeLogInIsolate(
      env,
      {
        category: "edge",
        level: "warn",
        action: route.status === 405 ? "method-reject" : "route-reject",
        method,
        path: meta.requestPath,
        status: route.status,
        clientIp: meta.clientIp,
        durationMs: elapsedMs,
        summary: `${route.status} ${route.msg}`,
        detail: {
          reason: route.msg,
          accessProfile,
          authKind,
          ...(authUserId ? { userId: `tg:${authUserId}` } : {}),
          ...meta,
        },
      },
      ctx,
      true,
    );
    return jsonResponse(route.status, { code: route.status, msg: route.msg }, accessOrigin, {}, corsOpts);
  }

  let validatedLicense: {
    adamId: string;
    drmType: string;
    challengeBytes: number;
    canonicalBody: string;
  } | null = null;
  if (route.kind === "license") {
    const contentLen = Number(request.headers.get("content-length") || "0");
    if (Number.isFinite(contentLen) && contentLen > MAX_LICENSE_BODY_BYTES) {
      return jsonResponse(
        413,
        { code: 413, msg: `License request body exceeds ${MAX_LICENSE_BODY_BYTES} bytes` },
        accessOrigin,
        {},
        corsOpts,
      );
    }
    const rawBody = await request.text();
    const check = validateLicenseBody(rawBody);
    if (!check.ok) {
      const elapsedMs = Math.max(0, now() - startedAt);
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: "warn",
          action: "route-reject",
          method,
          path: meta.requestPath,
          status: check.status,
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: `${check.status} ${check.msg}`,
          detail: {
            reason: check.msg,
            accessProfile,
            ...(authUserId ? { userId: `tg:${authUserId}` } : {}),
            ...meta,
          },
        },
        ctx,
        true,
      );
      return jsonResponse(check.status, { code: check.status, msg: check.msg }, accessOrigin, {}, corsOpts);
    }
    validatedLicense = {
      adamId: check.value.adamId,
      drmType: check.value.drmType,
      challengeBytes: check.value.challengeBytes,
      canonicalBody: check.value.canonicalBody,
    };
  }

  const isUnlimitedPublicUser = isPublicProfile && authTier === "unlimited";
  const quotaSubject = isPublicProfile ? `tg:${authUserId}` : `ip:${meta.clientKey}`;
  const edgeQpsLimit = isPublicProfile
    ? (edgeMeta?.publicLimits?.userEdgeQps ?? parseEnvPositiveInt(env.PUBLIC_USER_EDGE_QPS, 60)) *
      (authTier === "sponsor"
        ? (edgeMeta?.publicLimits?.sponsorRateMultiplier ??
          parseEnvPositiveInt(env.PUBLIC_SPONSOR_RATE_MULTIPLIER, 2))
        : 1)
    : (edgeMeta?.limits?.ipEdgeQps ?? parseEnvPositiveInt(env.IP_EDGE_QPS, 20));

  const edgeQpsAllowed = isUnlimitedPublicUser
    ? true
    : await checkAndRecordEdgeQps(env, quotaSubject, edgeQpsLimit, startedAt);
  if (!edgeQpsAllowed) {
    record429StrikeAndMaybeAutoBan(env, meta, "edge-qps", ctx, startedAt);
    const elapsedMs = Math.max(0, now() - startedAt);
    recordEdgeHitInIsolate(env, route.kind, ctx, {
      kind: "rate-limited",
      region: route.region,
      keyFormat: route.targetKeyFormat || "",
      accessProfile,
      clientKey: quotaSubject,
    });
    writeHiroAnalytics(env, meta, {
      routeKind: route.kind,
      cacheState: "NONE",
      outcome: "rate-limited",
      limitKind: "edge-qps",
      accessProfile,
      authTier: analyticsTier,
      userLabel: authUserLabel || (authUserId ? `tg:${authUserId}` : ""),
      status: 429,
      latencyMs: elapsedMs,
    });
    recordThrottledEdgeRateLimitLog(
      env,
      `${quotaSubject}|edge-qps`,
      (suppressed) => ({
        category: "edge",
        level: "warn",
        action: "rate-limit",
        method,
        path: meta.requestPath,
        status: 429,
        clientIp: meta.clientIp,
        durationMs: elapsedMs,
        summary: `429 Edge QPS limit exceeded (${authUserLabel || quotaSubject}, ${edgeQpsLimit}/s)${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
        detail: {
          routeKind: route.kind,
          limitKind: "edge-qps",
          edgeQpsLimit,
          ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
          accessProfile,
          authKind,
          ...(authUserId ? { userId: `tg:${authUserId}`, tgUserId: authUserId, tier: authTier || undefined } : {}),
          ...(authUsername ? { tgUsername: authUsername } : {}),
          ...(authDisplayName ? { tgDisplayName: authDisplayName } : {}),
          ...(authUserLabel ? { userLabel: authUserLabel } : {}),
          ...meta,
        },
      }),
      ctx,
      startedAt,
    );
    return jsonResponse(
      429,
      { code: 429, msg: "Edge QPS rate limit exceeded; retry shortly" },
      accessOrigin,
      { "retry-after": "1", "x-relay-limit-kind": "edge-qps" },
      corsOpts,
    );
  }

  const todayUtc = utcDayKey(startedAt);
  if (demoUnverified) {
    const unverifiedTotalBlocked =
      isLocallyEdgeBlocked(localUnverifiedTotalBlockedByBinding, env, todayUtc, quotaSubject) ||
      Boolean(
        edgeMeta?.unverifiedDailyTotalBlocked &&
          edgeMeta.unverifiedDailyTotalBlocked.utcDay === todayUtc &&
          edgeMeta.unverifiedDailyTotalBlocked.subjects.includes(quotaSubject),
      ) ||
      (demoUnverifiedTotalLimit > 0 &&
        getLocalUnverifiedTotalCount(env, todayUtc, quotaSubject) >= demoUnverifiedTotalLimit);
    if (unverifiedTotalBlocked) {
      const elapsedMs = Math.max(0, now() - startedAt);
      writeHiroAnalytics(env, meta, {
        routeKind: route.kind,
        cacheState: "NONE",
        outcome: "auth-reject",
        limitKind: "demo-unverified-total",
        accessProfile,
        authTier: "demo-unverified",
        status: 401,
        latencyMs: elapsedMs,
      });
      recordThrottledEdgeRateLimitLog(
        env,
        `${quotaSubject}|demo-unverified-total`,
        (suppressed) => ({
          category: "edge",
          level: "warn",
          action: "demo-auth",
          method,
          path: meta.requestPath,
          status: 401,
          cacheState: "NONE",
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: `401 Demo unverified total grace exhausted at edge (${quotaSubject})${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
          detail: {
            routeKind: route.kind,
            reason: "demo-unverified-total",
            limitKind: "demo-unverified-total",
            edgeBlocked: true,
            ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
            accessProfile,
            authKind,
            ...meta,
          },
        }),
        ctx,
        startedAt,
      );
      return demoRefreshRequiredResponse(
        accessOrigin,
        "Demo unverified grace quota reached; complete Turnstile verification to continue",
      );
    }
  }
  const blockedAtEdge =
    !isUnlimitedPublicUser &&
    (verifiedDailyTotalExceeded ||
      isLocallyEdgeBlocked(localDailyTotalBlockedByBinding, env, todayUtc, quotaSubject) ||
      Boolean(
        edgeMeta?.dailyTotalBlocked &&
          edgeMeta.dailyTotalBlocked.utcDay === todayUtc &&
          edgeMeta.dailyTotalBlocked.subjects.includes(quotaSubject),
      ));
  if (blockedAtEdge) {
    record429StrikeAndMaybeAutoBan(env, meta, "daily-total", ctx, startedAt);
    const retryAfterSec = secondsUntilNextUtcDay(startedAt);
    const elapsedMs = Math.max(0, now() - startedAt);
    recordEdgeHitInIsolate(env, route.kind, ctx, {
      kind: "rate-limited",
      region: route.region,
      keyFormat: route.targetKeyFormat || "",
      accessProfile,
      clientKey: quotaSubject,
    });
    writeHiroAnalytics(env, meta, {
      routeKind: route.kind,
      cacheState: "NONE",
      outcome: "rate-limited",
      limitKind: "daily-total",
      accessProfile,
      authTier: analyticsTier,
      userLabel: authUserLabel || (authUserId ? `tg:${authUserId}` : ""),
      status: 429,
      latencyMs: elapsedMs,
    });
    recordThrottledEdgeRateLimitLog(
      env,
      `${quotaSubject}|daily-total`,
      (suppressed) => ({
        category: "edge",
        level: "warn",
        action: "rate-limit",
        method,
        path: meta.requestPath,
        status: 429,
        clientIp: meta.clientIp,
        durationMs: elapsedMs,
        summary: `429 Daily total request limit exceeded (${authUserLabel || quotaSubject})${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
        detail: {
          routeKind: route.kind,
          limitKind: "daily-total",
          retryAfterSec,
          ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
          accessProfile,
          authKind,
          ...(authUserId ? { userId: `tg:${authUserId}`, tgUserId: authUserId, tier: authTier || undefined } : {}),
          ...(authUsername ? { tgUsername: authUsername } : {}),
          ...(authDisplayName ? { tgDisplayName: authDisplayName } : {}),
          ...(authUserLabel ? { userLabel: authUserLabel } : {}),
          ...meta,
        },
      }),
      ctx,
      startedAt,
    );
    return jsonResponse(
      429,
      { code: 429, msg: "Daily total request limit exceeded; resets at 00:00 UTC" },
      accessOrigin,
      { "retry-after": String(retryAfterSec), "x-relay-limit-kind": "daily-total" },
      corsOpts,
    );
  }

  const noCache = Boolean(route.noCache) || !route.cacheKey;
  const l1Key = noCache ? "" : scopedL1CacheKey(route.cacheKey, edgeMeta, route);
  const cacheRequest = l1Key ? new Request(l1Key, { method: "GET" }) : null;
  if (cache && cacheRequest) {
    const cached = await cache.match(cacheRequest);
    if (cached) {
      const keyFmt = cached.headers.get("x-relay-key-format");
      recordEdgeHitInIsolate(env, route.kind, ctx, {
        kind: "edge-hit",
        region: route.region,
        keyFormat: keyFmt || route.targetKeyFormat || "",
        accessProfile,
        clientKey: quotaSubject,
      });
      recordEdgeQuotaTotalInIsolate(env, quotaSubject, ctx);
      if (demoUnverified) {
        incrementLocalUnverifiedTotalCount(env, todayUtc, quotaSubject, demoUnverifiedTotalLimit);
      }
      let bodyText = method === "HEAD" ? null : await cached.text();
      if (route.kind === "status" && cached.status === 200 && bodyText !== null) {
        const callerLimits = computeStatusLimitsFromEdgeMeta(accessProfile, authTier, edgeMeta);
        if (callerLimits) {
          bodyText = injectStatusLimits(bodyText, callerLimits);
        }
      }
      const extraHeaders: Record<string, string> = {};
      if (keyFmt) extraHeaders["x-relay-key-format"] = keyFmt;
      const sourceHdr = cached.headers.get("x-relay-source");
      if (sourceHdr) extraHeaders["x-relay-source"] = sourceHdr;
      const elapsedMs = Math.max(0, now() - startedAt);
      const adamId = (url.searchParams.get("adamId") || "").trim();
      const sourceIdOnly = sourceHdr ? sourceHdr.replace(/^(?:native|relay):/, "") : "";
      writeHiroAnalytics(env, meta, {
        routeKind: route.kind,
        cacheState: "EDGE-HIT",
        outcome: cached.status === 200 ? "ok" : cached.status >= 500 ? "server-error" : "client-error",
        sourceId: sourceIdOnly,
        region: route.region,
        keyFormat: keyFmt || route.targetKeyFormat || "",
        accessProfile,
        authTier: analyticsTier,
        userLabel: authUserLabel || (authUserId ? `tg:${authUserId}` : ""),
        status: cached.status,
        latencyMs: elapsedMs,
        responseBytes: bodyText ? bodyText.length : 0,
      });
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: cached.status >= 500 ? "error" : cached.status >= 400 ? "warn" : "info",
          action: route.kind,
          method,
          path: route.upstreamPath,
          status: cached.status,
          cacheState: "EDGE-HIT",
          sourceId: sourceIdOnly,
          region: route.region,
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: [
            "EDGE-HIT",
            route.kind,
            adamId ? `adamId=${adamId}` : "",
            keyFmt || route.targetKeyFormat || "",
            sourceHdr || "",
          ]
            .filter(Boolean)
            .join(" · "),
          detail: {
            routeKind: route.kind,
            accessProfile,
            authKind,
            ...(authUserId ? { userId: `tg:${authUserId}`, tgUserId: authUserId, tier: authTier || undefined } : {}),
            ...(authUsername ? { tgUsername: authUsername } : {}),
            ...(authDisplayName ? { tgDisplayName: authDisplayName } : {}),
            ...(authUserLabel ? { userLabel: authUserLabel } : {}),
            adamId: adamId || undefined,
            region: route.region || undefined,
            instance: route.instance || undefined,
            keyFormat: keyFmt || route.targetKeyFormat || undefined,
            cachedSource: sourceHdr || undefined,
            cacheEpoch: edgeMeta?.cacheEpoch,
            responseBytes: bodyText ? bodyText.length : 0,
            ...meta,
          },
        },
        ctx,
      );
      return buildClientResponse({
        demoAccess,
        status: cached.status,
        contentType: cached.headers.get("content-type"),
        bodyText,
        origin: accessOrigin,
        browserTTL: isPublicProfile && route.kind === "status" ? 0 : route.browserTTL,
        cacheState: "EDGE-HIT",
        extraHeaders,
        corsOpts,
      });
    }
  }

  if (demoUnverified && !route.quotaExempt) {
    const unverifiedMissBlocked =
      isLocallyEdgeBlocked(localUnverifiedMissBlockedByBinding, env, todayUtc, quotaSubject) ||
      Boolean(
        edgeMeta?.unverifiedDailyMissBlocked &&
          edgeMeta.unverifiedDailyMissBlocked.utcDay === todayUtc &&
          edgeMeta.unverifiedDailyMissBlocked.subjects.includes(quotaSubject),
      );
    if (unverifiedMissBlocked) {
      const elapsedMs = Math.max(0, now() - startedAt);
      writeHiroAnalytics(env, meta, {
        routeKind: route.kind,
        cacheState: "NONE",
        outcome: "auth-reject",
        limitKind: "demo-unverified-miss",
        accessProfile,
        authTier: "demo-unverified",
        status: 401,
        latencyMs: elapsedMs,
      });
      recordThrottledEdgeRateLimitLog(
        env,
        `${quotaSubject}|demo-unverified-miss`,
        (suppressed) => ({
          category: "edge",
          level: "warn",
          action: "demo-auth",
          method,
          path: meta.requestPath,
          status: 401,
          cacheState: "NONE",
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: `401 Demo unverified miss grace exhausted at edge (${quotaSubject})${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
          detail: {
            routeKind: route.kind,
            reason: "demo-unverified-miss",
            limitKind: "demo-unverified-miss",
            edgeBlocked: true,
            ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
            accessProfile,
            authKind,
            ...meta,
          },
        }),
        ctx,
        startedAt,
      );
      return demoRefreshRequiredResponse(
        accessOrigin,
        "Demo unverified grace quota reached; complete Turnstile verification to continue",
      );
    }
  }

  // Block daily-miss-exhausted subjects right at Edge after L1 cache miss (zero DO wakeups),
  // while still allowing L1 cache hits above and quota-exempt routes (/status, prefetch-key).
  const missBlockedAtEdge =
    !route.quotaExempt &&
    !isUnlimitedPublicUser &&
    (verifiedDailyMissExceeded ||
      isLocallyEdgeBlocked(localDailyMissBlockedByBinding, env, todayUtc, quotaSubject) ||
      Boolean(
        edgeMeta?.dailyMissBlocked &&
          edgeMeta.dailyMissBlocked.utcDay === todayUtc &&
          edgeMeta.dailyMissBlocked.subjects.includes(quotaSubject),
      ));
  if (missBlockedAtEdge) {
    const limitKind = isPublicProfile ? "user-per-day" : "ip-quota";
    record429StrikeAndMaybeAutoBan(env, meta, limitKind, ctx, startedAt, {
      dailyMissExhausted: true,
    });
    const retryAfterSec = secondsUntilNextUtcDay(startedAt);
    const elapsedMs = Math.max(0, now() - startedAt);
    recordEdgeHitInIsolate(env, route.kind, ctx, {
      kind: "rate-limited",
      region: route.region,
      keyFormat: route.targetKeyFormat || "",
      accessProfile,
      clientKey: quotaSubject,
    });
    writeHiroAnalytics(env, meta, {
      routeKind: route.kind,
      cacheState: "NONE",
      outcome: "rate-limited",
      limitKind,
      accessProfile,
      authTier: analyticsTier,
      userLabel: authUserLabel || (authUserId ? `tg:${authUserId}` : ""),
      status: 429,
      latencyMs: elapsedMs,
    });
    recordThrottledEdgeRateLimitLog(
      env,
      `${quotaSubject}|${limitKind}`,
      (suppressed) => ({
        category: "edge",
        level: "warn",
        action: "rate-limit",
        method,
        path: meta.requestPath,
        status: 429,
        cacheState: "NONE",
        clientIp: meta.clientIp,
        durationMs: elapsedMs,
        summary: `429 ${limitKind} blocked at edge (${authUserLabel || quotaSubject})${suppressed > 0 ? ` (+${suppressed} suppressed)` : ""}`,
        detail: {
          routeKind: route.kind,
          limitKind,
          edgeBlocked: true,
          retryAfterSec,
          ...(suppressed > 0 ? { suppressedCount: suppressed } : {}),
          accessProfile,
          authKind,
          ...(authUserId ? { userId: `tg:${authUserId}`, tgUserId: authUserId, tier: authTier || undefined } : {}),
          ...(authUsername ? { tgUsername: authUsername } : {}),
          ...(authDisplayName ? { tgDisplayName: authDisplayName } : {}),
          ...(authUserLabel ? { userLabel: authUserLabel } : {}),
          ...meta,
        },
      }),
      ctx,
      startedAt,
    );
    return jsonResponse(
      429,
      {
        code: 429,
        msg: isPublicProfile
          ? "Daily cache-miss quota exceeded for this API key; resets at 00:00 UTC"
          : "Daily cache-miss quota exceeded for this client; resets at 00:00 UTC",
      },
      accessOrigin,
      { "retry-after": String(retryAfterSec), "x-relay-limit-kind": limitKind },
      corsOpts,
    );
  }

  if (!env.HIRO_MANAGER) {
    return jsonResponse(503, { code: 503, msg: "HiroManager DO binding missing" }, accessOrigin, {}, corsOpts);
  }

  const stub = getDoStub(env);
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
      clientKey: meta.clientKey,
      accessProfile,
      ...(demoUnverified ? { demoUnverified: true } : {}),
      ...(authUserId ? { authUserId } : {}),
      quotaExempt: route.quotaExempt,
      ...(validatedLicense
        ? {
            requestBody: validatedLicense.canonicalBody,
            adamId: validatedLicense.adamId,
            drmType: validatedLicense.drmType,
            challengeBytes: validatedLicense.challengeBytes,
          }
        : {}),
      requestMeta: meta,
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
  const limitKindHdr = doResponse.headers.get("x-relay-limit-kind") || "";
  if (limitKindHdr) extraHeaders["x-relay-limit-kind"] = limitKindHdr;
  const demoAuthHdr = doResponse.headers.get("x-demo-auth") || "";
  if (demoAuthHdr) extraHeaders["x-demo-auth"] = demoAuthHdr;

  if (doResponse.status === 401 && demoAuthHdr === "refresh") {
    if (doResponse.headers.get("x-relay-unverified-miss-exhausted") === "1") {
      markLocalEdgeBlocked(localUnverifiedMissBlockedByBinding, env, todayUtc, quotaSubject);
    }
    if (doResponse.headers.get("x-relay-unverified-total-exhausted") === "1") {
      markLocalEdgeBlocked(localUnverifiedTotalBlockedByBinding, env, todayUtc, quotaSubject);
    }
  } else if (demoUnverified && doResponse.status === 200) {
    incrementLocalUnverifiedTotalCount(env, todayUtc, quotaSubject, demoUnverifiedTotalLimit);
  }

  if (doResponse.status === 429) {
    const dailyMissExhausted = doResponse.headers.get("x-relay-daily-miss-exhausted") === "1";
    record429StrikeAndMaybeAutoBan(env, meta, limitKindHdr || "do-429", ctx, startedAt, {
      dailyMissExhausted,
    });
    if (dailyMissExhausted) {
      markLocalEdgeBlocked(localDailyMissBlockedByBinding, env, todayUtc, quotaSubject);
    }
    if (doResponse.headers.get("x-relay-daily-total-exhausted") === "1") {
      markLocalEdgeBlocked(localDailyTotalBlockedByBinding, env, todayUtc, quotaSubject);
    }
  }

  writeHiroAnalytics(env, meta, {
    routeKind: route.kind,
    cacheState,
    outcome:
      doResponse.status === 401 && demoAuthHdr
        ? "auth-reject"
        : doResponse.status === 429
          ? "rate-limited"
          : doResponse.status >= 500
            ? "server-error"
            : doResponse.status >= 400
              ? "client-error"
              : "ok",
    sourceId: sourceHdr ? sourceHdr.replace(/^(?:native|relay):/, "") : "",
    region: route.region,
    keyFormat: keyFmt || route.targetKeyFormat || "",
    limitKind: limitKindHdr,
    accessProfile,
    authTier: analyticsTier,
    userLabel: authUserLabel || (authUserId ? `tg:${authUserId}` : ""),
    status: doResponse.status,
    latencyMs: Math.max(0, now() - startedAt),
    attempts: Number(attemptsHdr) || 0,
    failover: failoverHdr === "1",
    responseBytes: bodyText.length,
  });

  const { edgeTTL: maxEdgeTTL } = cacheTTLsForKind(route.kind, doResponse.status, bodyText);
  const l2Remaining = Number(doResponse.headers.get("x-relay-l2-remaining"));
  const edgeTTL =
    maxEdgeTTL > 0
      ? Number.isFinite(l2Remaining) && l2Remaining > 0
        ? Math.min(maxEdgeTTL, Math.floor(l2Remaining))
        : maxEdgeTTL
      : 0;

  if (cache && cacheRequest && edgeTTL > 0) {
    const cacheHeaders: Record<string, string> = {
      "content-type": contentType,
      "cache-control": `public, max-age=${edgeTTL}`,
    };
    if (keyFmt) cacheHeaders["x-relay-key-format"] = keyFmt;
    if (sourceHdr) cacheHeaders["x-relay-source"] = sourceHdr;
    const cacheBodyText = route.kind === "status" ? stripStatusLimits(bodyText) : bodyText;
    const cacheable = new Response(cacheBodyText, { status: doResponse.status, headers: cacheHeaders });
    const write = cache.put(cacheRequest, cacheable).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(write);
    else await write;
  }

  return buildClientResponse({
    demoAccess,
    status: doResponse.status,
    contentType,
    bodyText: method === "HEAD" ? null : bodyText,
    origin: accessOrigin,
    browserTTL:
      isPublicProfile && route.kind === "status"
        ? 0
        : edgeTTL > 0
          ? Math.min(route.browserTTL, edgeTTL)
          : 0,
    cacheState,
    extraHeaders,
    corsOpts,
  });
}

export interface InternalFetchOptions {
  clientName?: string;
}

const INTERNAL_ALLOWED_PATHS = new Set(["/key", "/lyrics"]);
const DEFAULT_INTERNAL_IP_CONCURRENCY = 2;

export async function handleInternalFetch(
  request: Request,
  env: WorkerEnv,
  ctx?: ExecutionContextLike | null,
  opts: InternalFetchOptions = {},
  deps: HandleFetchDeps = {},
): Promise<Response> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const clientName = String(opts.clientName || "internal").trim().slice(0, 64) || "internal";
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = (request.method || "GET").toUpperCase();
  const meta = extractRequestMeta(request, url, { trustInternalIpHeader: true });
  const accessProfile: AccessProfile = "internal";
  const authKind = "service-binding";
  const telemetrySubject = `internal:${clientName}:${meta.clientKey}`;

  if (method !== "GET" && method !== "HEAD") {
    const elapsedMs = Math.max(0, now() - startedAt);
    writeHiroAnalytics(env, meta, {
      routeKind: "reject",
      cacheState: "NONE",
      outcome: "method-reject",
      accessProfile,
      authTier: authKind,
      userLabel: clientName,
      status: 405,
      latencyMs: elapsedMs,
    });
    recordEdgeLogInIsolate(
      env,
      {
        category: "edge",
        level: "warn",
        action: "method-reject",
        method,
        path: meta.requestPath,
        status: 405,
        clientIp: meta.clientIp,
        durationMs: elapsedMs,
        summary: `405 Method ${method} not allowed (${clientName})`,
        detail: { reason: "Method not allowed", accessProfile, authKind, userLabel: clientName, ...meta },
      },
      ctx,
      true,
    );
    return jsonResponse(405, { code: 405, msg: "Method not allowed" });
  }

  if (!INTERNAL_ALLOWED_PATHS.has(pathname)) {
    const elapsedMs = Math.max(0, now() - startedAt);
    writeHiroAnalytics(env, meta, {
      routeKind: "reject",
      cacheState: "NONE",
      outcome: "route-reject",
      accessProfile,
      authTier: authKind,
      userLabel: clientName,
      status: 404,
      latencyMs: elapsedMs,
    });
    recordEdgeLogInIsolate(
      env,
      {
        category: "edge",
        level: "warn",
        action: "route-reject",
        method,
        path: meta.requestPath,
        status: 404,
        clientIp: meta.clientIp,
        durationMs: elapsedMs,
        summary: `404 Internal endpoint not available (${clientName}: ${pathname})`,
        detail: { reason: "Endpoint not available", accessProfile, authKind, userLabel: clientName, ...meta },
      },
      ctx,
      true,
    );
    return jsonResponse(404, { code: 404, msg: "Endpoint not available" });
  }

  const route = parseWrapperRoute(url, INTERNAL_OUTPUT_FLAGS, method, accessProfile);
  if (!route.ok || (route.kind !== "key" && route.kind !== "prefetch-key" && route.kind !== "lyrics")) {
    const status = route.ok ? 404 : route.status;
    const msg = route.ok ? "Endpoint not available" : route.msg;
    const elapsedMs = Math.max(0, now() - startedAt);
    writeHiroAnalytics(env, meta, {
      routeKind: "reject",
      cacheState: "NONE",
      outcome: "route-reject",
      accessProfile,
      authTier: authKind,
      userLabel: clientName,
      status,
      latencyMs: elapsedMs,
    });
    recordEdgeLogInIsolate(
      env,
      {
        category: "edge",
        level: "warn",
        action: "route-reject",
        method,
        path: meta.requestPath,
        status,
        clientIp: meta.clientIp,
        durationMs: elapsedMs,
        summary: `${status} ${msg} (${clientName})`,
        detail: { reason: msg, accessProfile, authKind, userLabel: clientName, ...meta },
      },
      ctx,
      true,
    );
    return jsonResponse(status, { code: status, msg });
  }

  const edgeMeta = await loadEdgeMeta(env, startedAt);
  const globalCaches = (globalThis as { caches?: { default?: CacheLike } }).caches;
  const cache: CacheLike | null = deps.cache !== undefined ? deps.cache : (globalCaches?.default ?? null);
  const noCache = Boolean(route.noCache) || !route.cacheKey;
  const l1Key = noCache ? "" : scopedL1CacheKey(route.cacheKey, edgeMeta, route);
  const cacheRequest = l1Key ? new Request(l1Key, { method: "GET" }) : null;

  if (cache && cacheRequest) {
    const cached = await cache.match(cacheRequest);
    if (cached) {
      const keyFmt = cached.headers.get("x-relay-key-format");
      recordEdgeHitInIsolate(env, route.kind, ctx, {
        kind: "edge-hit",
        region: route.region,
        keyFormat: keyFmt || route.targetKeyFormat || "",
        accessProfile,
        clientKey: telemetrySubject,
      });
      const bodyText = method === "HEAD" ? null : await cached.text();
      const extraHeaders: Record<string, string> = {};
      if (keyFmt) extraHeaders["x-relay-key-format"] = keyFmt;
      const sourceHdr = cached.headers.get("x-relay-source");
      if (sourceHdr) extraHeaders["x-relay-source"] = sourceHdr;
      const elapsedMs = Math.max(0, now() - startedAt);
      const adamId = (url.searchParams.get("adamId") || "").trim();
      const sourceIdOnly = sourceHdr ? sourceHdr.replace(/^(?:native|relay):/, "") : "";
      writeHiroAnalytics(env, meta, {
        routeKind: route.kind,
        cacheState: "EDGE-HIT",
        outcome: cached.status === 200 ? "ok" : cached.status >= 500 ? "server-error" : "client-error",
        sourceId: sourceIdOnly,
        region: route.region,
        keyFormat: keyFmt || route.targetKeyFormat || "",
        accessProfile,
        authTier: authKind,
        userLabel: clientName,
        status: cached.status,
        latencyMs: elapsedMs,
        responseBytes: bodyText ? bodyText.length : 0,
      });
      recordEdgeLogInIsolate(
        env,
        {
          category: "edge",
          level: cached.status >= 500 ? "error" : cached.status >= 400 ? "warn" : "info",
          action: route.kind,
          method,
          path: route.upstreamPath,
          status: cached.status,
          cacheState: "EDGE-HIT",
          sourceId: sourceIdOnly,
          region: route.region,
          clientIp: meta.clientIp,
          durationMs: elapsedMs,
          summary: [
            "EDGE-HIT",
            clientName,
            route.kind,
            adamId ? `adamId=${adamId}` : "",
            keyFmt || route.targetKeyFormat || "",
            sourceHdr || "",
          ]
            .filter(Boolean)
            .join(" · "),
          detail: {
            routeKind: route.kind,
            accessProfile,
            authKind,
            userLabel: clientName,
            internalClient: clientName,
            adamId: adamId || undefined,
            region: route.region || undefined,
            instance: route.instance || undefined,
            keyFormat: keyFmt || route.targetKeyFormat || undefined,
            cachedSource: sourceHdr || undefined,
            cacheEpoch: edgeMeta?.cacheEpoch,
            responseBytes: bodyText ? bodyText.length : 0,
            ...meta,
          },
        },
        ctx,
      );
      return buildClientResponse({
        status: cached.status,
        contentType: cached.headers.get("content-type"),
        bodyText,
        origin: "",
        browserTTL: route.browserTTL,
        cacheState: "EDGE-HIT",
        extraHeaders,
      });
    }
  }

  if (!env.HIRO_MANAGER) {
    return jsonResponse(503, { code: 503, msg: "HiroManager DO binding missing" });
  }

  const internalIpConcurrency = parseEnvPositiveInt(env.INTERNAL_IP_CONCURRENCY, DEFAULT_INTERNAL_IP_CONCURRENCY);
  const stub = getDoStub(env);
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
      clientKey: meta.clientKey,
      accessProfile,
      internalClient: clientName,
      internalIpConcurrency,
      quotaExempt: route.quotaExempt,
      requestMeta: meta,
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
  const limitKindHdr = doResponse.headers.get("x-relay-limit-kind") || "";
  if (limitKindHdr) extraHeaders["x-relay-limit-kind"] = limitKindHdr;

  writeHiroAnalytics(env, meta, {
    routeKind: route.kind,
    cacheState,
    outcome:
      doResponse.status === 429
        ? "rate-limited"
        : doResponse.status >= 500
          ? "server-error"
          : doResponse.status >= 400
            ? "client-error"
            : "ok",
    sourceId: sourceHdr ? sourceHdr.replace(/^(?:native|relay):/, "") : "",
    region: route.region,
    keyFormat: keyFmt || route.targetKeyFormat || "",
    limitKind: limitKindHdr,
    accessProfile,
    authTier: authKind,
    userLabel: clientName,
    status: doResponse.status,
    latencyMs: Math.max(0, now() - startedAt),
    attempts: Number(attemptsHdr) || 0,
    failover: failoverHdr === "1",
    responseBytes: bodyText.length,
  });

  const { edgeTTL: maxEdgeTTL } = cacheTTLsForKind(route.kind, doResponse.status, bodyText);
  const l2Remaining = Number(doResponse.headers.get("x-relay-l2-remaining"));
  const edgeTTL =
    maxEdgeTTL > 0
      ? Number.isFinite(l2Remaining) && l2Remaining > 0
        ? Math.min(maxEdgeTTL, Math.floor(l2Remaining))
        : maxEdgeTTL
      : 0;

  if (cache && cacheRequest && edgeTTL > 0) {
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
    origin: "",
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
