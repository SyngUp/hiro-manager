import { extractWebPlayerJwt, parseJwtExpiryMs } from "amcore-hiro-ts/ampapi";

const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_CACHE_ENTRIES = 8192;
const DEFAULT_TOKEN_FAIL_BACKOFF_MS = 60_000;
const DEFAULT_PROBE_CONCURRENCY = 6;
const DEFAULT_PROBE_TIMEOUT_MS = 4_000;
const TOKEN_SCRAPE_TIMEOUT_MS = 5_000;
const TOKEN_EXPIRY_MARGIN_MS = 5 * 60_000;
const INDEX_JS_RE = /\/assets\/index~[^"'\s/]+\.js|\/assets\/index[^"'\s/]+\.js/;
const JWT_FALLBACK_RE = /eyJ[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+\.[A-Za-z0-9\-_=]+/;

export interface CatalogSongInfo {
  available: boolean;
  hasLyrics: boolean;
}

export interface CatalogProbeResult {
  ok: boolean;
  matchedRegions: Set<string>;
  anyProbed: boolean;
}

export interface CatalogProbeOptions {
  fetchImpl: typeof globalThis.fetch;
  now?: () => number;
  nativeTokenProvider?: (signal?: AbortSignal) => Promise<string | null>;
  maxEntries?: number;
  ttlMs?: number;
  tokenFailBackoffMs?: number;
  probeConcurrency?: number;
}

interface CacheEntry {
  info: CatalogSongInfo;
  expiresAt: number;
}

export type ParsedCatalogResponse =
  | { ok: true; cacheable: boolean; info: CatalogSongInfo }
  | { ok: false; cacheable: false; authRejected?: boolean };

/**
 * Interprets an Apple Music Catalog `/v1/catalog/{region}/(songs|music-videos)/{id}` response.
 * Only genuine Apple payloads (`data` array on 200, or Apple `errors` with 404/40400 on 404)
 * are treated as authoritative; transient errors (401/403/429/5xx) or non-Apple responses
 * return `{ ok: false }` so callers fail open without poisoning the cache.
 */
export function parseCatalogResponse(status: number, bodyText: string): ParsedCatalogResponse {
  if (status === 401 || status === 403) {
    return { ok: false, cacheable: false, authRejected: true };
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return { ok: false, cacheable: false };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, cacheable: false };
  }

  if (status === 200 && Array.isArray(parsed.data)) {
    if (parsed.data.length === 0) {
      return { ok: true, cacheable: true, info: { available: false, hasLyrics: false } };
    }
    const first = parsed.data[0] as { attributes?: { hasLyrics?: unknown } } | undefined;
    return {
      ok: true,
      cacheable: true,
      info: {
        available: true,
        hasLyrics: Boolean(first?.attributes?.hasLyrics),
      },
    };
  }

  if (status === 404 && Array.isArray(parsed.errors)) {
    const isNotFound = parsed.errors.some((e) => {
      if (!e || typeof e !== "object") return false;
      const rec = e as { status?: unknown; code?: unknown };
      return String(rec.status ?? "") === "404" || String(rec.code ?? "") === "40400";
    });
    if (isNotFound) {
      return { ok: true, cacheable: true, info: { available: false, hasLyrics: false } };
    }
  }

  return { ok: false, cacheable: false };
}

/**
 * Bounded on-miss Apple Music Catalog probe (single-flight + 24h LRU).
 * Triggered only after a first-attempt 404 on `/m3u8` or `/lyrics` so steady-state
 * EAFP requests incur zero upfront catalog latency.
 */
export class CatalogProbe {
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly nativeTokenProvider?: (signal?: AbortSignal) => Promise<string | null>;
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly tokenFailBackoffMs: number;
  private readonly probeConcurrency: number;

  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<CatalogSongInfo | null>>();
  private cachedToken = "";
  private cachedTokenExpiresAt = 0;
  private tokenFailUntil = 0;
  private tokenFlight: Promise<string | null> | null = null;

  constructor(opts: CatalogProbeOptions) {
    this.fetchImpl = opts.fetchImpl;
    this.now = opts.now ?? (() => Date.now());
    this.nativeTokenProvider = opts.nativeTokenProvider;
    this.maxEntries = Math.max(64, opts.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
    this.ttlMs = Math.max(60_000, opts.ttlMs ?? DEFAULT_CACHE_TTL_MS);
    this.tokenFailBackoffMs = Math.max(1_000, opts.tokenFailBackoffMs ?? DEFAULT_TOKEN_FAIL_BACKOFF_MS);
    this.probeConcurrency = Math.max(1, opts.probeConcurrency ?? DEFAULT_PROBE_CONCURRENCY);
  }

  clear(): void {
    this.cache.clear();
    this.cachedToken = "";
    this.cachedTokenExpiresAt = 0;
    this.tokenFailUntil = 0;
  }

  prune(now = this.now()): void {
    for (const [k, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(k);
    }
  }

  private getCached(key: string, now: number): CatalogSongInfo | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.cache.delete(key);
      return undefined;
    }
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.info;
  }

  private setCached(key: string, info: CatalogSongInfo, now: number): void {
    if (this.cache.has(key)) this.cache.delete(key);
    this.cache.set(key, { info, expiresAt: now + this.ttlMs });
    while (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private async getToken(timeoutMs: number): Promise<string | null> {
    const now = this.now();
    if (this.cachedToken && this.cachedTokenExpiresAt > now) {
      return this.cachedToken;
    }
    if (this.tokenFailUntil > now) {
      return null;
    }
    if (this.tokenFlight) {
      return this.tokenFlight;
    }

    const flight = this.resolveToken(Math.min(TOKEN_SCRAPE_TIMEOUT_MS, Math.max(1_000, timeoutMs))).finally(() => {
      if (this.tokenFlight === flight) this.tokenFlight = null;
    });
    this.tokenFlight = flight;
    return flight;
  }

  private async resolveToken(timeoutMs: number): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs) as ReturnType<typeof setTimeout> & {
      unref?: () => void;
    };
    timer.unref?.();

    try {
      if (this.nativeTokenProvider) {
        try {
          const nativeToken = await this.nativeTokenProvider(controller.signal);
          if (nativeToken) {
            this.rememberToken(nativeToken);
            return nativeToken;
          }
        } catch {
          // Fall back to anonymous web-player JWT scrape.
        }
      }

      const scraped = await this.scrapeWebToken(controller.signal);
      if (scraped) {
        this.rememberToken(scraped);
        return scraped;
      }
      this.tokenFailUntil = this.now() + this.tokenFailBackoffMs;
      return null;
    } catch {
      this.tokenFailUntil = this.now() + this.tokenFailBackoffMs;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private rememberToken(token: string): void {
    const now = this.now();
    const jwtExp = parseJwtExpiryMs(token);
    const defaultExp = now + this.ttlMs;
    const boundedExp =
      jwtExp && jwtExp > now + TOKEN_EXPIRY_MARGIN_MS
        ? Math.min(defaultExp, jwtExp - TOKEN_EXPIRY_MARGIN_MS)
        : defaultExp;
    this.cachedToken = token;
    this.cachedTokenExpiresAt = boundedExp;
    this.tokenFailUntil = 0;
  }

  private async scrapeWebToken(signal: AbortSignal): Promise<string | null> {
    const htmlRes = await this.fetchImpl("https://music.apple.com", {
      method: "GET",
      headers: { accept: "text/html" },
      signal,
    });
    if (!htmlRes.ok) return null;
    const html = await htmlRes.text();
    const match = html.match(INDEX_JS_RE);
    if (!match?.[0]) return null;

    const jsRes = await this.fetchImpl(`https://music.apple.com${match[0]}`, {
      method: "GET",
      headers: { accept: "application/javascript" },
      signal,
    });
    if (!jsRes.ok) return null;
    const jsBody = await jsRes.text();
    try {
      const token = extractWebPlayerJwt(jsBody);
      if (token) return token;
    } catch {
      // Fall back to JWT regex match.
    }
    return jsBody.match(JWT_FALLBACK_RE)?.[0] ?? null;
  }

  private async lookupOne(
    adamId: string,
    region: string,
    mv: boolean,
    token: string,
    timeoutMs: number,
  ): Promise<CatalogSongInfo | null> {
    const cacheKey = `${mv ? "mv" : "song"}/${region}/${adamId}`;
    const cached = this.getCached(cacheKey, this.now());
    if (cached) return cached;

    const existing = this.inflight.get(cacheKey);
    if (existing) return existing;

    const run = async (): Promise<CatalogSongInfo | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs) as ReturnType<typeof setTimeout> & {
        unref?: () => void;
      };
      timer.unref?.();
      try {
        const kind = mv ? "music-videos" : "songs";
        const url = `https://amp-api.music.apple.com/v1/catalog/${encodeURIComponent(region)}/${kind}/${encodeURIComponent(adamId)}`;
        const res = await this.fetchImpl(url, {
          method: "GET",
          headers: {
            authorization: `Bearer ${token}`,
            origin: "https://music.apple.com",
            accept: "application/json",
          },
          signal: controller.signal,
        });
        const bodyText = await res.text();
        const parsed = parseCatalogResponse(res.status, bodyText);
        if (!parsed.ok) {
          if (parsed.authRejected) {
            this.cachedToken = "";
            this.cachedTokenExpiresAt = 0;
          }
          return null;
        }
        if (parsed.cacheable) {
          this.setCached(cacheKey, parsed.info, this.now());
        }
        return parsed.info;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const flight = run().finally(() => {
      if (this.inflight.get(cacheKey) === flight) {
        this.inflight.delete(cacheKey);
      }
    });
    this.inflight.set(cacheKey, flight);
    return flight;
  }

  private async probeRegionsForKind(
    adamId: string,
    regions: readonly string[],
    mv: boolean,
    needLyrics: boolean,
    token: string,
    timeoutMs: number,
  ): Promise<{ anySucceeded: boolean; matched: Set<string> }> {
    const matched = new Set<string>();
    let anySucceeded = false;
    let cursor = 0;

    const workerCount = Math.min(this.probeConcurrency, regions.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < regions.length) {
        const region = regions[cursor++]!;
        const info = await this.lookupOne(adamId, region, mv, token, timeoutMs);
        if (!info) continue;
        anySucceeded = true;
        if (info.available && (!needLyrics || info.hasLyrics)) {
          matched.add(region);
        }
      }
    });
    await Promise.all(workers);
    return { anySucceeded, matched };
  }

  /**
   * Pure in-memory 0ms lookup reusing prior CatalogProbe results across endpoints
   * (e.g. `/lyrics` or `/m3u8` already discovered a track is CN/JP-exclusive, so a
   * follow-up `/key` or `/classic` jumps straight to matching regions on attempt #1).
   * Returns `null` unless at least one region is cached as matching AND at least one
   * region is cached as unavailable (leaving global tracks free to EAFP load-balance).
   */
  getCachedMatchingRegions(opts: {
    adamId: string;
    regions: readonly string[];
    needLyrics: boolean;
    preferMv?: boolean;
  }): Set<string> | null {
    const adamId = String(opts.adamId || "").trim();
    const uniqueRegions = [...new Set(opts.regions.map((r) => r.trim().toLowerCase()).filter(Boolean))];
    if (!adamId || adamId === "0" || uniqueRegions.length < 2) return null;

    const now = this.now();
    const checkKind = (mv: boolean): Set<string> | null => {
      const matched = new Set<string>();
      let unavailableCount = 0;
      for (const region of uniqueRegions) {
        const info = this.getCached(`${mv ? "mv" : "song"}/${region}/${adamId}`, now);
        if (!info) continue;
        if (info.available) {
          if (!opts.needLyrics || info.hasLyrics) {
            matched.add(region);
          }
        } else {
          unavailableCount++;
        }
      }
      return matched.size > 0 && unavailableCount > 0 ? matched : null;
    };

    if (opts.preferMv) {
      return checkKind(true) ?? checkKind(false);
    }
    return checkKind(false) ?? (opts.needLyrics ? null : checkKind(true));
  }

  async probeMatchingRegions(opts: {
    adamId: string;
    regions: readonly string[];
    needLyrics: boolean;
    preferMv?: boolean;
    timeoutMs?: number;
  }): Promise<CatalogProbeResult> {
    const adamId = String(opts.adamId || "").trim();
    const uniqueRegions = [...new Set(opts.regions.map((r) => r.trim().toLowerCase()).filter(Boolean))];
    if (!adamId || adamId === "0" || uniqueRegions.length === 0) {
      return { ok: false, matchedRegions: new Set(), anyProbed: false };
    }

    const timeoutMs = Math.max(500, opts.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);
    const token = await this.getToken(timeoutMs);
    if (!token) {
      return { ok: false, matchedRegions: new Set(), anyProbed: false };
    }

    const firstMv = Boolean(opts.preferMv);
    const firstProbe = await this.probeRegionsForKind(
      adamId,
      uniqueRegions,
      firstMv,
      opts.needLyrics,
      token,
      timeoutMs,
    );
    if (firstProbe.matched.size > 0 || opts.needLyrics) {
      return {
        ok: firstProbe.anySucceeded,
        matchedRegions: firstProbe.matched,
        anyProbed: true,
      };
    }

    // Fall back to the alternate kind (songs <-> music-videos) only when the first probe succeeded without a match.
    if (!firstProbe.anySucceeded) {
      return { ok: false, matchedRegions: new Set(), anyProbed: true };
    }
    const secondProbe = await this.probeRegionsForKind(adamId, uniqueRegions, !firstMv, false, token, timeoutMs);
    return {
      ok: firstProbe.anySucceeded || secondProbe.anySucceeded,
      matchedRegions: secondProbe.matched,
      anyProbed: true,
    };
  }
}
