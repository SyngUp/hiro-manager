import type { KeyFormat, OutputCapabilitiesConfig, UpstreamConfig, WorkerEnv } from "./types.ts";

export const PREFETCH_KEY_URI = "skd://itunes.apple.com/P000000000/s1/e1";
export const PREFETCH_ADAM_ID = "0";

const ALLOWED_FETCH_SITES = new Set(["same-origin", "same-site"]);
const ADAM_ID_RE = /^[0-9]{1,20}$/;
const LANG_TAG_RE = /^[0-9A-Za-z-]{1,35}$/;
const REGION_RE = /^[a-z]{2,3}$/;
const INSTANCE_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const CACHE_KEY_ORIGIN = "https://hiro-manager-cache.internal/v1";

export const CACHE_TTLS = Object.freeze({
  statusEdge: 60,
  statusDO: 60,
  m3u8Edge: 6 * 3600,
  m3u8DO: 24 * 3600,
  lyricsEdge: 24 * 3600,
  lyricsDO: 7 * 86400,
  lyricsNotFoundEdge: 3600,
  lyricsNotFoundDO: 3600,
  keyEdge: 24 * 3600,
  keyDO: 30 * 86400,
  prefetchKeyEdge: 7 * 86400,
  prefetchKeyDO: 30 * 86400,
});

export type WrapperRouteKind = "status" | "m3u8" | "key" | "prefetch-key" | "lyrics";

export type ParsedWrapperRoute =
  | {
      ok: true;
      kind: WrapperRouteKind;
      region: string;
      instance: string;
      targetKeyFormat?: KeyFormat;
      upstreamPath: string;
      cacheKey: string;
      edgeTTL: number;
      doTTL: number;
      browserTTL: number;
      quotaExempt: boolean;
    }
  | { ok: false; status: number; msg: string };

export const DEFAULT_OUTPUT_FLAGS: OutputCapabilitiesConfig = Object.freeze({
  aes128cbc: true,
  x86: false,
  defaultKeyFormat: "x86" as const,
  keyFormats: ["aes128cbc" as const],
});

export function parseAllowedOrigins(raw?: string): Set<string> {
  const value = typeof raw === "string" ? raw : "https://demo.amdl.dev";
  const set = new Set<string>();
  for (const item of value.split(",")) {
    const trimmed = item.trim().replace(/\/+$/, "");
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        set.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return set;
}

export function isOriginEnforced(env?: Partial<WorkerEnv>): boolean {
  return String(env?.ENFORCE_ORIGIN ?? "true").trim().toLowerCase() !== "false";
}

export function checkRequestAccess(
  request: Request,
  env?: Partial<WorkerEnv>,
): { ok: true; origin: string } | { ok: false; status: number; msg: string; origin: string } {
  const allowedOrigins = parseAllowedOrigins(env?.ALLOWED_ORIGINS);
  const enforce = isOriginEnforced(env);
  const origin = (request.headers.get("origin") || "").trim();
  const fetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase();

  if (origin) {
    if (!allowedOrigins.has(origin)) {
      return { ok: false, status: 403, msg: "Origin not allowed", origin: "" };
    }
    if (fetchSite && !ALLOWED_FETCH_SITES.has(fetchSite)) {
      return { ok: false, status: 403, msg: "Cross-site request rejected", origin };
    }
    return { ok: true, origin };
  }

  // Same-origin browser GET/HEAD requests omit the Origin header and send
  // Sec-Fetch-Site: same-origin. Allow them when the request's own origin is
  // explicitly on the allowlist (e.g. when mounted under demo.amdl.dev/wrapper).
  if (fetchSite === "same-origin") {
    try {
      const reqOrigin = new URL(request.url).origin;
      if (allowedOrigins.has(reqOrigin)) {
        return { ok: true, origin: reqOrigin };
      }
    } catch {
      // Fall through to enforce check.
    }
  }

  if (enforce) {
    return {
      ok: false,
      status: 403,
      msg: "Direct access is restricted to allowed origins",
      origin: "",
    };
  }
  return { ok: true, origin: "" };
}

export function corsHeaders(origin: string): Record<string, string> {
  const headers: Record<string, string> = {
    vary: "Origin",
    "x-content-type-options": "nosniff",
  };
  if (origin) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-methods"] = "GET, HEAD, OPTIONS";
    headers["access-control-allow-headers"] = "Content-Type";
    headers["access-control-max-age"] = "86400";
  }
  return headers;
}

export function jsonResponse(
  status: number,
  body: unknown,
  origin = "",
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeaders(origin),
      ...extraHeaders,
    },
  });
}

export function resolveRequestedKeyFormat(
  formatRaw: string,
  outputFlags: Partial<OutputCapabilitiesConfig> = DEFAULT_OUTPUT_FLAGS,
): { ok: true; format: KeyFormat } | { ok: false; status: number; msg: string } {
  const aesOn = outputFlags?.aes128cbc !== false;
  const x86On = Boolean(outputFlags?.x86);
  const defFmt: KeyFormat = outputFlags?.defaultKeyFormat === "aes128cbc" ? "aes128cbc" : "x86";
  const fmt = String(formatRaw || "").trim().toLowerCase();

  if (fmt === "aes128cbc") {
    if (!aesOn) {
      return { ok: false, status: 400, msg: "aes128cbc key format is disabled on this wrapper" };
    }
    return { ok: true, format: "aes128cbc" };
  }
  if (fmt === "x86" || fmt === "x86_64" || fmt === "amd64") {
    if (!x86On) {
      return { ok: false, status: 400, msg: "x86 white-box key format is disabled on this wrapper" };
    }
    return { ok: true, format: "x86" };
  }
  if (fmt) {
    return { ok: false, status: 400, msg: "Unsupported key format; use aes128cbc or x86" };
  }
  if (aesOn && x86On) {
    return { ok: true, format: defFmt };
  }
  return { ok: true, format: x86On ? "x86" : "aes128cbc" };
}

export function parseWrapperRoute(
  url: URL,
  outputFlags: Partial<OutputCapabilitiesConfig> = DEFAULT_OUTPUT_FLAGS,
): ParsedWrapperRoute {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const region = (url.searchParams.get("region") || "").trim().toLowerCase();
  const instance = (url.searchParams.get("instance") || "").trim();
  const cleanRegion = REGION_RE.test(region) ? region : "";
  const cleanInstance = INSTANCE_RE.test(instance) ? instance : "";

  if (path === "/status") {
    return {
      ok: true,
      kind: "status",
      region: "",
      instance: "",
      upstreamPath: "/status",
      cacheKey: `${CACHE_KEY_ORIGIN}/status`,
      edgeTTL: CACHE_TTLS.statusEdge,
      doTTL: CACHE_TTLS.statusDO,
      browserTTL: 30,
      quotaExempt: true,
    };
  }

  if (path === "/m3u8") {
    const adamId = (url.searchParams.get("adamId") || "").trim();
    if (!ADAM_ID_RE.test(adamId)) {
      return { ok: false, status: 400, msg: "Invalid adamId" };
    }
    const qs = new URLSearchParams({ adamId }).toString();
    const scope = cleanInstance
      ? `&instance=${encodeURIComponent(cleanInstance)}`
      : cleanRegion
        ? `&region=${cleanRegion}`
        : "";
    return {
      ok: true,
      kind: "m3u8",
      region: cleanRegion,
      instance: cleanInstance,
      upstreamPath: `/m3u8?${qs}`,
      cacheKey: `${CACHE_KEY_ORIGIN}/m3u8?${qs}${scope}`,
      edgeTTL: CACHE_TTLS.m3u8Edge,
      doTTL: CACHE_TTLS.m3u8DO,
      browserTTL: 1800,
      quotaExempt: false,
    };
  }

  if (path === "/key") {
    const adamId = (url.searchParams.get("adamId") || "").trim();
    const uri = (url.searchParams.get("uri") || "").trim();
    const format = (url.searchParams.get("format") || "").trim();
    if (!ADAM_ID_RE.test(adamId)) {
      return { ok: false, status: 400, msg: "Invalid adamId" };
    }
    if (!uri.startsWith("skd://") || uri.length > 256) {
      return { ok: false, status: 400, msg: "Invalid key uri" };
    }
    if (adamId !== PREFETCH_ADAM_ID && uri === PREFETCH_KEY_URI) {
      return { ok: false, status: 400, msg: "Invalid key uri for adamId" };
    }
    const fmtRes = resolveRequestedKeyFormat(format, outputFlags);
    if (!fmtRes.ok) return fmtRes;

    const params = new URLSearchParams();
    params.set("adamId", adamId);
    params.set("uri", uri);
    const qs = params.toString();
    const isPrefetch = adamId === PREFETCH_ADAM_ID && uri === PREFETCH_KEY_URI;
    const scope = cleanInstance ? `&instance=${encodeURIComponent(cleanInstance)}` : "";
    return {
      ok: true,
      kind: isPrefetch ? "prefetch-key" : "key",
      region: cleanRegion,
      instance: cleanInstance,
      targetKeyFormat: fmtRes.format,
      upstreamPath: `/key?${qs}`,
      cacheKey: `${CACHE_KEY_ORIGIN}/key?${qs}${scope}`,
      edgeTTL: isPrefetch ? CACHE_TTLS.prefetchKeyEdge : CACHE_TTLS.keyEdge,
      doTTL: isPrefetch ? CACHE_TTLS.prefetchKeyDO : CACHE_TTLS.keyDO,
      browserTTL: isPrefetch ? 86400 : 21600,
      quotaExempt: isPrefetch,
    };
  }

  if (path === "/lyrics") {
    const adamId = (url.searchParams.get("adamId") || "").trim();
    const language = (url.searchParams.get("language") || "").trim();
    const script = (url.searchParams.get("script") || "").trim();
    const syllableRaw = (url.searchParams.get("syllable") || "").trim().toLowerCase();
    if (!ADAM_ID_RE.test(adamId)) {
      return { ok: false, status: 400, msg: "Invalid adamId" };
    }
    if (language && !LANG_TAG_RE.test(language)) {
      return { ok: false, status: 400, msg: "Invalid language" };
    }
    if (script && !LANG_TAG_RE.test(script)) {
      return { ok: false, status: 400, msg: "Invalid script" };
    }
    if (syllableRaw && !["true", "false", "1", "0"].includes(syllableRaw)) {
      return { ok: false, status: 400, msg: "Invalid syllable flag" };
    }
    const params = new URLSearchParams();
    params.set("adamId", adamId);
    if (language) params.set("language", language);
    if (script) params.set("script", script);
    if (syllableRaw === "true" || syllableRaw === "1") params.set("syllable", "true");
    else if (syllableRaw === "false" || syllableRaw === "0") params.set("syllable", "0");
    const qs = params.toString();
    const scope = cleanInstance
      ? `&instance=${encodeURIComponent(cleanInstance)}`
      : cleanRegion
        ? `&region=${cleanRegion}`
        : "";
    return {
      ok: true,
      kind: "lyrics",
      region: cleanRegion,
      instance: cleanInstance,
      upstreamPath: `/lyrics?${qs}`,
      cacheKey: `${CACHE_KEY_ORIGIN}/lyrics?${qs}${scope}`,
      edgeTTL: CACHE_TTLS.lyricsEdge,
      doTTL: CACHE_TTLS.lyricsDO,
      browserTTL: 21600,
      quotaExempt: false,
    };
  }

  return { ok: false, status: 404, msg: "Endpoint not available" };
}

export function normalizeClientKey(rawIP: string): string {
  const ip = String(rawIP || "").trim().toLowerCase();
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const expanded = expandIPv6(ip);
  if (!expanded) return ip;
  return `${expanded.slice(0, 3).join(":")}::/48`;
}

function expandIPv6(ip: string): string[] | null {
  const clean = ip.split("%")[0] ?? "";
  const parts = clean.split("::");
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(":").filter(Boolean) : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(":").filter(Boolean) : [];
  if (parts.length === 1 && left.length !== 8) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  const full = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (full.length !== 8) return null;
  return full.map((g) => g.padStart(4, "0"));
}

export function cacheTTLsForKind(
  kind: WrapperRouteKind,
  status: number,
  bodyText: string,
): { edgeTTL: number; doTTL: number } {
  if (status === 404 && kind === "lyrics") {
    return { edgeTTL: CACHE_TTLS.lyricsNotFoundEdge, doTTL: CACHE_TTLS.lyricsNotFoundDO };
  }
  if (status !== 200) return { edgeTTL: 0, doTTL: 0 };
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return { edgeTTL: 0, doTTL: 0 };
  }
  if (!parsed || typeof parsed !== "object") return { edgeTTL: 0, doTTL: 0 };
  if (parsed.code === 0) {
    switch (kind) {
      case "status":
        return { edgeTTL: CACHE_TTLS.statusEdge, doTTL: CACHE_TTLS.statusDO };
      case "m3u8":
        return { edgeTTL: CACHE_TTLS.m3u8Edge, doTTL: CACHE_TTLS.m3u8DO };
      case "lyrics":
        return { edgeTTL: CACHE_TTLS.lyricsEdge, doTTL: CACHE_TTLS.lyricsDO };
      case "prefetch-key":
        return { edgeTTL: CACHE_TTLS.prefetchKeyEdge, doTTL: CACHE_TTLS.prefetchKeyDO };
      case "key":
        return { edgeTTL: CACHE_TTLS.keyEdge, doTTL: CACHE_TTLS.keyDO };
    }
  }
  if (kind === "lyrics" && parsed.code === 404) {
    return { edgeTTL: CACHE_TTLS.lyricsNotFoundEdge, doTTL: CACHE_TTLS.lyricsNotFoundDO };
  }
  return { edgeTTL: 0, doTTL: 0 };
}

export function positiveInt(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

export function parseBridgeUrl(rawUrlInput: string, explicitTokenInput = ""): UpstreamConfig | null {
  const rawUrl = String(rawUrlInput || "").trim().replace(/\/+$/, "");
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  let embeddedToken = "";
  if (parsed.username || parsed.password) {
    embeddedToken = decodeURIComponent(parsed.username || parsed.password || "").trim();
    parsed.username = "";
    parsed.password = "";
  }
  const explicitToken = String(explicitTokenInput || "").trim();
  const token = explicitToken || embeddedToken;
  const baseUrl = parsed.href.replace(/\/+$/, "");
  return { baseUrl, token };
}
