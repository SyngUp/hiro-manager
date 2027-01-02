import { isAllowedRadioCertUrl, isAllowedRadioKeyServer } from "amcore-hiro-ts";
import type {
  AccessProfile,
  DemoSessionPolicy,
  KeyFormat,
  OutputCapabilitiesConfig,
  StoredRuntimeConfig,
  UpstreamConfig,
  WorkerEnv,
} from "./types.ts";

export const PREFETCH_KEY_URI = "skd://itunes.apple.com/P000000000/s1/e1";
export const PREFETCH_ADAM_ID = "0";
export const MAX_LICENSE_BODY_BYTES = 64 * 1024;
export const MAX_LICENSE_CHALLENGE_BYTES = 32 * 1024;
export const MAX_LICENSE_URI_LEN = 2048;
export const MAX_MV_KEY_URI_LEN = 512;

const ALLOWED_FETCH_SITES = new Set(["same-origin", "same-site"]);
const ADAM_ID_RE = /^[0-9]{1,20}$/;
const LANG_TAG_RE = /^[0-9A-Za-z][0-9A-Za-z_-]{0,34}$/;
const REGION_RE = /^[a-z]{2,3}$/;
const INSTANCE_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const BASE64_RE = /^[A-Za-z0-9+/=_-]+$/;
const CACHE_KEY_ORIGIN = "https://hiro-manager-cache.internal/v1";

export const CACHE_TTLS = Object.freeze({
  statusEdge: 60,
  statusDO: 60,
  m3u8Edge: 72 * 3600,
  m3u8DO: 14 * 86400,
  webplaybackEdge: 72 * 3600,
  webplaybackDO: 14 * 86400,
  classicEdge: 6 * 3600,
  classicDO: 24 * 3600,
  lyricsEdge: 7 * 86400,
  lyricsDO: 30 * 86400,
  lyricsNotFoundEdge: 3600,
  lyricsNotFoundDO: 3600,
  keyEdge: 30 * 86400,
  keyDO: 365 * 86400,
  prefetchKeyEdge: 30 * 86400,
  prefetchKeyDO: 365 * 86400,
});

export type WrapperRouteKind =
  | "status"
  | "m3u8"
  | "key"
  | "prefetch-key"
  | "mv-key"
  | "lyrics"
  | "webplayback"
  | "license"
  | "classic";

export type LicenseDrmType = "wv" | "pr";

export interface ValidatedLicenseRequest {
  adamId: string;
  challenge: string;
  uri: string;
  drmType: LicenseDrmType;
  challengeBytes: number;
  canonicalBody: string;
}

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
      noCache?: boolean;
      nativeOnly?: boolean;
    }
  | { ok: false; status: number; msg: string };

export const DEFAULT_OUTPUT_FLAGS: OutputCapabilitiesConfig = Object.freeze({
  aes128cbc: true,
  x86: false,
  defaultKeyFormat: "x86" as const,
  keyFormats: ["aes128cbc" as const],
  webPlayback: true,
  license: true,
  mvFairPlayKey: true,
  classic: true,
});

export const DEFAULT_PUBLIC_OUTPUT_FLAGS: OutputCapabilitiesConfig = Object.freeze({
  aes128cbc: true,
  x86: true,
  defaultKeyFormat: "x86" as const,
  keyFormats: ["aes128cbc" as const, "x86" as const],
  webPlayback: true,
  license: true,
  mvFairPlayKey: true,
  classic: true,
});

export const INTERNAL_OUTPUT_FLAGS: OutputCapabilitiesConfig = Object.freeze({
  aes128cbc: true,
  x86: false,
  defaultKeyFormat: "aes128cbc" as const,
  keyFormats: ["aes128cbc" as const],
  webPlayback: false,
  license: false,
  mvFairPlayKey: false,
  classic: false,
});

export function parsePublicApiHosts(raw?: string): Set<string> {
  const set = new Set<string>();
  if (typeof raw !== "string" || !raw.trim()) return set;
  for (const item of raw.split(/[,\s]+/)) {
    let trimmed = item.trim().toLowerCase();
    if (!trimmed) continue;
    if (trimmed.includes("://")) {
      try {
        trimmed = new URL(trimmed).hostname.toLowerCase();
      } catch {
        continue;
      }
    } else {
      trimmed = trimmed.replace(/\/.*$/, "").replace(/:\d+$/, "");
    }
    if (/^[a-z0-9.-]+$/.test(trimmed)) {
      set.add(trimmed);
    }
  }
  return set;
}

export function resolveAccessProfile(url: URL, env?: Partial<WorkerEnv>): AccessProfile {
  const publicHosts = parsePublicApiHosts(env?.PUBLIC_API_HOSTS);
  if (publicHosts.size === 0) return "demo";
  const host = url.hostname.trim().toLowerCase();
  return publicHosts.has(host) ? "public" : "demo";
}

export function extractApiKeyFromRequest(
  request: Request,
): { key: string; scheme: "bearer" | "basic" | "none" } {
  const authz = (request.headers.get("authorization") || "").trim();
  if (!authz) return { key: "", scheme: "none" };
  const lower = authz.toLowerCase();
  if (lower.startsWith("bearer ")) {
    const token = authz.slice(7).trim();
    return token ? { key: token, scheme: "bearer" } : { key: "", scheme: "none" };
  }
  if (lower.startsWith("basic ")) {
    const rawB64 = authz.slice(6).trim();
    if (!rawB64) return { key: "", scheme: "none" };
    try {
      const decoded = atob(rawB64);
      const colon = decoded.indexOf(":");
      const user = (colon >= 0 ? decoded.slice(0, colon) : decoded).trim();
      const pass = (colon >= 0 ? decoded.slice(colon + 1) : "").trim();
      const key = user || pass;
      return key ? { key, scheme: "basic" } : { key: "", scheme: "none" };
    } catch {
      return { key: "", scheme: "none" };
    }
  }
  return { key: "", scheme: "none" };
}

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

function parseNonNegInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number.parseInt(String(raw).trim(), 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(10_000, n) : fallback;
}

export function resolveDemoSessionPolicy(
  env?: Partial<WorkerEnv>,
  overrides?: Partial<Pick<StoredRuntimeConfig, keyof DemoSessionPolicy>> | null,
): DemoSessionPolicy {
  return {
    demoSessionRequired: overrides?.demoSessionRequired ?? (env?.DEMO_SESSION_REQUIRED?.trim().toLowerCase() === "true"),
    demoDpopRequired: overrides?.demoDpopRequired ?? (env?.DEMO_DPOP_REQUIRED?.trim().toLowerCase() === "true"),
    demoUnverifiedIpPerDay: overrides?.demoUnverifiedIpPerDay ?? parseNonNegInt(env?.DEMO_UNVERIFIED_IP_PER_DAY, 0),
    demoUnverifiedIpTotalPerDay:
      overrides?.demoUnverifiedIpTotalPerDay ?? parseNonNegInt(env?.DEMO_UNVERIFIED_IP_TOTAL_PER_DAY, 0),
    demoSessionEpoch: overrides?.demoSessionEpoch ?? 1,
  };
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
  const method = (request.method || "GET").toUpperCase();
  let reqOrigin = "";
  try {
    reqOrigin = new URL(request.url).origin;
  } catch {
    reqOrigin = "";
  }
  const isSameOriginMount = Boolean(reqOrigin && allowedOrigins.has(reqOrigin));

  // When mounted on the allowed origin itself (e.g. demo.amdl.dev/wrapper/*), real browsers
  // always send `Sec-Fetch-Site: same-origin`. Reject spoofed `Origin`-only script/app requests
  // that omit browser Fetch Metadata.
  if (enforce && isSameOriginMount && method !== "OPTIONS" && fetchSite !== "same-origin") {
    return {
      ok: false,
      status: 403,
      msg: "Same-origin browser fetch metadata required",
      origin: "",
    };
  }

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
  if (fetchSite === "same-origin" && isSameOriginMount) {
    return { ok: true, origin: reqOrigin };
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

export function corsHeaders(
  origin: string,
  opts?: { allowAuthorization?: boolean; allowAnyOrigin?: boolean },
): Record<string, string> {
  const headers: Record<string, string> = {
    vary: "Origin",
    "x-content-type-options": "nosniff",
  };
  const allowOrigin = origin || (opts?.allowAnyOrigin ? "*" : "");
  if (allowOrigin) {
    headers["access-control-allow-origin"] = allowOrigin;
    headers["access-control-allow-methods"] = "GET, HEAD, POST, OPTIONS";
    headers["access-control-allow-headers"] = opts?.allowAuthorization
      ? "Content-Type, Authorization"
      : "Content-Type";
    headers["access-control-max-age"] = "86400";
  }
  return headers;
}

export function jsonResponse(
  status: number,
  body: unknown,
  origin = "",
  extraHeaders: Record<string, string> = {},
  corsOpts?: { allowAuthorization?: boolean; allowAnyOrigin?: boolean },
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeaders(origin, corsOpts),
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

export function isNativeOnlyRouteKind(kind: WrapperRouteKind): boolean {
  return kind === "mv-key" || kind === "classic";
}

export function validateLicenseBody(
  rawBody: string,
): { ok: true; value: ValidatedLicenseRequest } | { ok: false; status: number; msg: string } {
  const byteLen = new TextEncoder().encode(rawBody).byteLength;
  if (byteLen > MAX_LICENSE_BODY_BYTES) {
    return { ok: false, status: 413, msg: `License request body exceeds ${MAX_LICENSE_BODY_BYTES} bytes` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { ok: false, status: 400, msg: "Invalid JSON body" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, status: 400, msg: "License request body must be a JSON object" };
  }
  const obj = parsed as Record<string, unknown>;
  const adamId = String(obj.adamId ?? "").trim();
  const challenge = String(obj.challenge ?? "").replace(/\s+/g, "");
  const uri = String(obj.uri ?? "").trim();
  const drmRaw = String(obj["drm-type"] ?? obj.drmType ?? "wv").trim().toLowerCase() || "wv";

  if (!ADAM_ID_RE.test(adamId) || adamId === "0") {
    return { ok: false, status: 400, msg: "Invalid adamId" };
  }
  if (!uri || uri.length > MAX_LICENSE_URI_LEN) {
    return { ok: false, status: 400, msg: "Invalid license uri" };
  }
  if (drmRaw !== "wv" && drmRaw !== "pr") {
    return { ok: false, status: 400, msg: "drm-type must be wv or pr" };
  }
  if (!challenge || !BASE64_RE.test(challenge)) {
    return { ok: false, status: 400, msg: "Invalid base64 challenge" };
  }
  const normalizedB64 = challenge.replace(/-/g, "+").replace(/_/g, "/");
  const paddedB64 = normalizedB64 + "=".repeat((4 - (normalizedB64.length % 4)) % 4);
  let decodedLen = 0;
  try {
    const bin = atob(paddedB64);
    decodedLen = bin.length;
  } catch {
    return { ok: false, status: 400, msg: "Invalid base64 challenge" };
  }
  if (decodedLen === 0 || decodedLen > MAX_LICENSE_CHALLENGE_BYTES) {
    return {
      ok: false,
      status: 400,
      msg: `Decoded challenge must be between 1 and ${MAX_LICENSE_CHALLENGE_BYTES} bytes`,
    };
  }
  const canonicalBody = JSON.stringify({
    adamId,
    challenge: paddedB64,
    uri,
    "drm-type": drmRaw,
  });
  return {
    ok: true,
    value: {
      adamId,
      challenge: paddedB64,
      uri,
      drmType: drmRaw,
      challengeBytes: decodedLen,
      canonicalBody,
    },
  };
}

export function parseWrapperRoute(
  url: URL,
  outputFlags: Partial<OutputCapabilitiesConfig> = DEFAULT_OUTPUT_FLAGS,
  method = "GET",
  profile: AccessProfile = "demo",
): ParsedWrapperRoute {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const upperMethod = String(method || "GET").trim().toUpperCase();
  const region = (url.searchParams.get("region") || "").trim().toLowerCase();
  const instance = (url.searchParams.get("instance") || "").trim();
  const cleanRegion = REGION_RE.test(region) ? region : "";
  const cleanInstance = INSTANCE_RE.test(instance) ? instance : "";

  if (path === "/license") {
    if (upperMethod !== "POST") {
      return { ok: false, status: 405, msg: "Method not allowed; use POST for /license" };
    }
    if (outputFlags?.license === false) {
      return { ok: false, status: 404, msg: "Endpoint not available" };
    }
    return {
      ok: true,
      kind: "license",
      region: cleanRegion,
      instance: cleanInstance,
      upstreamPath: "/license",
      cacheKey: "",
      edgeTTL: 0,
      doTTL: 0,
      browserTTL: 0,
      quotaExempt: false,
      noCache: true,
    };
  }

  if (upperMethod === "POST") {
    return { ok: false, status: 405, msg: "Method not allowed" };
  }

  if (path === "/status") {
    return {
      ok: true,
      kind: "status",
      region: "",
      instance: "",
      upstreamPath: "/status",
      cacheKey:
        profile === "public" ? `${CACHE_KEY_ORIGIN}/status?__p=public` : `${CACHE_KEY_ORIGIN}/status`,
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

  if (path === "/webplayback") {
    if (outputFlags?.webPlayback === false) {
      return { ok: false, status: 404, msg: "Endpoint not available" };
    }
    const adamId = (url.searchParams.get("adamId") || "").trim();
    if (!ADAM_ID_RE.test(adamId) || adamId === "0") {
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
      kind: "webplayback",
      region: cleanRegion,
      instance: cleanInstance,
      upstreamPath: `/webplayback?${qs}`,
      cacheKey: `${CACHE_KEY_ORIGIN}/webplayback?${qs}${scope}`,
      edgeTTL: CACHE_TTLS.webplaybackEdge,
      doTTL: CACHE_TTLS.webplaybackDO,
      browserTTL: 1800,
      quotaExempt: false,
    };
  }

  if (path === "/key") {
    const adamId = (url.searchParams.get("adamId") || "").trim();
    const uri = (url.searchParams.get("uri") || "").trim();
    const format = (url.searchParams.get("format") || "").trim();
    const kindRaw = (url.searchParams.get("kind") || "").trim().toLowerCase();

    if (kindRaw && kindRaw !== "audio" && kindRaw !== "mv") {
      return { ok: false, status: 400, msg: "Unsupported key kind; use audio or mv" };
    }

    if (kindRaw === "mv") {
      if (outputFlags?.mvFairPlayKey === false) {
        return { ok: false, status: 404, msg: "Endpoint not available" };
      }
      if (!ADAM_ID_RE.test(adamId) || adamId === "0") {
        return { ok: false, status: 400, msg: "Invalid adamId" };
      }
      if (!uri.startsWith("skd://") || uri.length > MAX_MV_KEY_URI_LEN) {
        return { ok: false, status: 400, msg: "Invalid MV FairPlay key uri" };
      }
      const fmtLow = format.toLowerCase();
      if (fmtLow && fmtLow !== "aes128cbc") {
        return {
          ok: false,
          status: 400,
          msg: "MV FairPlay keys only support aes128cbc format",
        };
      }
      if (outputFlags?.aes128cbc === false) {
        return { ok: false, status: 400, msg: "aes128cbc key format is disabled on this wrapper" };
      }
      const keyServer = (url.searchParams.get("keyServer") || "").trim();
      const keyCert = (url.searchParams.get("keyCert") || "").trim();
      if (keyServer && !isAllowedRadioKeyServer(keyServer)) {
        return { ok: false, status: 400, msg: "Unsupported keyServer URL" };
      }
      if (keyCert && !isAllowedRadioCertUrl(keyCert)) {
        return { ok: false, status: 400, msg: "Unsupported keyCert URL" };
      }
      const params = new URLSearchParams();
      params.set("adamId", adamId);
      params.set("uri", uri);
      params.set("kind", "mv");
      if (keyServer) params.set("keyServer", keyServer);
      if (keyCert) params.set("keyCert", keyCert);
      const qs = params.toString();
      const scope = cleanInstance ? `&instance=${encodeURIComponent(cleanInstance)}` : "";
      return {
        ok: true,
        kind: "mv-key",
        region: cleanRegion,
        instance: cleanInstance,
        targetKeyFormat: "aes128cbc",
        upstreamPath: `/key?${qs}`,
        cacheKey: `${CACHE_KEY_ORIGIN}/mv-key?${qs}${scope}`,
        edgeTTL: CACHE_TTLS.keyEdge,
        doTTL: CACHE_TTLS.keyDO,
        browserTTL: 86400,
        quotaExempt: false,
        nativeOnly: true,
      };
    }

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
      browserTTL: 86400,
      quotaExempt: isPrefetch,
    };
  }

  if (path === "/classic") {
    if (outputFlags?.classic === false) {
      return { ok: false, status: 404, msg: "Endpoint not available" };
    }
    const adamId = (url.searchParams.get("adamId") || "").trim();
    if (!ADAM_ID_RE.test(adamId) || adamId === "0") {
      return { ok: false, status: 400, msg: "Invalid adamId" };
    }
    const mediaRaw = (url.searchParams.get("media") || "all").trim().toLowerCase() || "all";
    if (mediaRaw !== "all" && mediaRaw !== "audio" && mediaRaw !== "video") {
      return { ok: false, status: 400, msg: "Invalid media filter; use all, audio, or video" };
    }
    const subRaw = (url.searchParams.get("includeSubtitles") || "1").trim().toLowerCase();
    if (subRaw && !["1", "0", "true", "false"].includes(subRaw)) {
      return { ok: false, status: 400, msg: "Invalid includeSubtitles flag" };
    }
    const includeSubtitles = subRaw !== "0" && subRaw !== "false";
    const params = new URLSearchParams();
    params.set("adamId", adamId);
    if (mediaRaw !== "all") params.set("media", mediaRaw);
    if (!includeSubtitles) params.set("includeSubtitles", "0");
    const qs = params.toString();
    const scope = cleanInstance
      ? `&instance=${encodeURIComponent(cleanInstance)}`
      : cleanRegion
        ? `&region=${cleanRegion}`
        : "";
    return {
      ok: true,
      kind: "classic",
      region: cleanRegion,
      instance: cleanInstance,
      upstreamPath: `/classic?${qs}`,
      cacheKey: `${CACHE_KEY_ORIGIN}/classic?${qs}${scope}`,
      edgeTTL: CACHE_TTLS.classicEdge,
      doTTL: CACHE_TTLS.classicDO,
      browserTTL: 1800,
      quotaExempt: false,
      nativeOnly: true,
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
    const normLanguage = language ? language.replace(/_/g, "-") : "";
    const normScript = script ? script.replace(/_/g, "-") : "";
    const params = new URLSearchParams();
    params.set("adamId", adamId);
    if (normLanguage) params.set("language", normLanguage);
    if (normScript) params.set("script", normScript);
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
      case "webplayback":
        return { edgeTTL: CACHE_TTLS.webplaybackEdge, doTTL: CACHE_TTLS.webplaybackDO };
      case "classic":
        return { edgeTTL: CACHE_TTLS.classicEdge, doTTL: CACHE_TTLS.classicDO };
      case "lyrics":
        return { edgeTTL: CACHE_TTLS.lyricsEdge, doTTL: CACHE_TTLS.lyricsDO };
      case "prefetch-key":
        return { edgeTTL: CACHE_TTLS.prefetchKeyEdge, doTTL: CACHE_TTLS.prefetchKeyDO };
      case "key":
      case "mv-key":
        return { edgeTTL: CACHE_TTLS.keyEdge, doTTL: CACHE_TTLS.keyDO };
      case "license":
        return { edgeTTL: 0, doTTL: 0 };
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
