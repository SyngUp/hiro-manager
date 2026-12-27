import type { WrapperRouteKind } from "./policy.ts";
import type { RelayResult, RoutingStrategy, SourceHealthStatus, SourceHealthView, SourceKind, UnifiedSource } from "./types.ts";

const MINUTE_MS = 60_000;
const BASE_TRANSIENT_COOLDOWN_MS = 10_000;
const MAX_TRANSIENT_COOLDOWN_MS = 120_000;
const AUTH_DEGRADED_COOLDOWN_MS = 60_000;
const MAX_AUTH_DEGRADED_COOLDOWN_MS = 300_000;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 15_000;
const MIN_RATE_LIMIT_COOLDOWN_MS = 5_000;
const MAX_RATE_LIMIT_COOLDOWN_MS = 120_000;
const REGIONAL_DENY_TTL_MS = 15 * 60_000;
const PEER_BLIND_SUSPEND_TTL_MS = 60_000;
const AFFINITY_TTL_MS = 30 * 60_000;
const MAX_DENY_ENTRIES = 4096;
const MAX_AFFINITY_ENTRIES = 8192;
const HARD_DEGRADE_STREAK = 3;

const SUBJECT_PREF_HALF_LIFE_MS = 20 * 60_000;
const SUBJECT_PREF_TTL_MS = 30 * 60_000;
const MAX_SUBJECT_PREFS = 4096;
const SUBJECT_PREF_MIN_SCORE = -6;
const SUBJECT_PREF_MAX_SCORE = 6;
const SUBJECT_PREF_POS_THRESHOLD = 0.75;
const SUBJECT_PREF_NEG_THRESHOLD = -0.75;
const SUBJECT_PREF_EPSILON = 0.05;
const SUBJECT_PREF_MAX_INFLIGHT_LEAD = 2;
const ISO_COUNTRY_RE = /^[a-z]{2}$/;

function normalizeGeoCountry(raw?: string): string {
  const code = String(raw || "").trim().toLowerCase();
  if (!ISO_COUNTRY_RE.test(code) || code === "xx" || code === "t1") return "";
  return code;
}

interface SourceHealthRecord {
  inFlight: number;
  playbackInFlight: number;
  currentWeight: number;
  okCount: number;
  failCount: number;
  consecutiveFailures: number;
  hardDegraded: boolean;
  cooldownUntil: number;
  lastLatencyMs: number | null;
  lastError: string;
}

function effectiveSourceWeight(source: UnifiedSource): number {
  const raw = source.weight;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 1) return 1;
  return Math.min(100, Math.floor(raw));
}

export function isPlaybackRouteKind(routeKind: WrapperRouteKind): boolean {
  return routeKind === "key" || routeKind === "prefetch-key" || routeKind === "m3u8";
}

export type OutcomeKind =
  | "success"
  | "client-error"
  | "not-found"
  | "rate-limited"
  | "hard-degraded"
  | "transient-error";

export interface ClassifiedOutcome {
  kind: OutcomeKind;
  retryAfterMs?: number;
  reason: string;
  shouldHoldGlobalSlot: boolean;
}

function parseEnvelopeCode(bodyText: string): { code: number | null; msg: string } {
  if (!bodyText || bodyText[0] !== "{") return { code: null, msg: "" };
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return { code: null, msg: "" };
    const code = typeof parsed.code === "number" ? parsed.code : null;
    const msg = typeof parsed.msg === "string" ? parsed.msg : "";
    return { code, msg };
  } catch {
    return { code: null, msg: "" };
  }
}

function parseRetryAfterMs(raw: string | undefined): number {
  if (!raw) return DEFAULT_RATE_LIMIT_COOLDOWN_MS;
  const secs = Number(raw.trim());
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, Math.max(MIN_RATE_LIMIT_COOLDOWN_MS, Math.round(secs * 1000)));
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) {
      return Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, Math.max(MIN_RATE_LIMIT_COOLDOWN_MS, delta));
    }
  }
  return DEFAULT_RATE_LIMIT_COOLDOWN_MS;
}

/**
 * Classifies an attempted upstream/native call for EAFP failover & passive health tracking.
 * Distinguishes client errors (400), regional/track misses (404 — no source health penalty),
 * rate limits (429), auth/session failures (hard degraded), and transient 5xx/timeouts.
 */
export function classifyRelayOutcome(result: RelayResult, sourceKind: SourceKind): ClassifiedOutcome {
  const { status, bodyText, extraHeaders } = result;
  const env = parseEnvelopeCode(bodyText);
  const logicalStatus = status === 200 && env.code !== null && env.code !== 0 ? env.code : status;

  if (logicalStatus === 200) {
    return { kind: "success", reason: "", shouldHoldGlobalSlot: false };
  }
  if (logicalStatus === 400) {
    return { kind: "client-error", reason: env.msg || "HTTP 400", shouldHoldGlobalSlot: false };
  }
  if (logicalStatus === 404 || (logicalStatus === 405 && sourceKind === "relay")) {
    return { kind: "not-found", reason: env.msg || `HTTP ${logicalStatus}`, shouldHoldGlobalSlot: false };
  }
  if (logicalStatus === 429) {
    return {
      kind: "rate-limited",
      retryAfterMs: parseRetryAfterMs(extraHeaders["retry-after"]),
      reason: env.msg || "HTTP 429 Rate Limited",
      shouldHoldGlobalSlot: false,
    };
  }
  if (logicalStatus === 401 || logicalStatus === 403 || (logicalStatus === 503 && sourceKind === "native")) {
    return {
      kind: "hard-degraded",
      reason: env.msg || `HTTP ${logicalStatus}`,
      shouldHoldGlobalSlot: false,
    };
  }
  return {
    kind: "transient-error",
    reason: env.msg || `HTTP ${logicalStatus}`,
    shouldHoldGlobalSlot: logicalStatus === 504,
  };
}

export interface SelectCandidateOptions {
  strategy: RoutingStrategy;
  routeKind: WrapperRouteKind;
  resourceKey: string;
  affinityKey?: string;
  fallbackAffinityKey?: string;
  allowedRegions?: ReadonlySet<string> | null;
  subjectKey?: string;
  clientCountry?: string;
  region: string;
  instance: string;
  hasExplicitLanguage?: boolean;
  nativeOnly?: boolean;
  preferPrimary: boolean;
  tried: ReadonlySet<string>;
  now: number;
}

export interface CandidatePick {
  source: UnifiedSource;
  isPeer: boolean;
  reason?: string;
}

export function extractResourceKey(
  routeKind: WrapperRouteKind,
  upstreamPath: string,
  adamIdOverride = "",
): string {
  try {
    const u = new URL(`https://res.internal${upstreamPath}`);
    const adamId = (adamIdOverride || u.searchParams.get("adamId") || "").trim();
    if (!adamId || adamId === "0") return "";
    if (routeKind === "key" || routeKind === "mv-key") {
      const uri = (u.searchParams.get("uri") || "").trim();
      return uri ? `${adamId}:${uri}` : adamId;
    }
    if (routeKind === "lyrics") {
      const lang = (u.searchParams.get("language") || "").trim().toLowerCase();
      const script = (u.searchParams.get("script") || "").trim().toLowerCase();
      const syl = (u.searchParams.get("syllable") || "").trim().toLowerCase();
      return `${adamId}|${lang}|${script}|${syl}`;
    }
    if (routeKind === "classic") {
      const media = (u.searchParams.get("media") || "all").trim().toLowerCase();
      return `${adamId}|${media}`;
    }
    return adamId;
  } catch {
    return "";
  }
}

/**
 * EAFP (Easier to Ask for Forgiveness than Permission) multi-source pool tracker.
 *
 * - Zero upfront health/catalog pre-checks before routing requests.
 * - Ranks candidates by: Health Tier (healthy > cooling down > degraded) ->
 *   Least active in-flight load -> Fair round-robin cursor (or primary-first in failover).
 * - Under `round-robin` (EAFP load balancing), stateless playback endpoints (`/m3u8`, `/key`)
 *   with a target `region` balance directly across primary-region sources AND non-denied,
 *   non-suspended peer-region sources. On a peer `404` regional refusal, that source is
 *   negative-cached for the resource, blind cross-region trials to that peer region are
 *   immediately suspended for 60s without penalizing overall source health, and the current
 *   request immediately jumps to untried primary-region sources first.
 */
export function extractAffinityKey(
  routeKind: WrapperRouteKind,
  upstreamPath: string,
  adamIdOverride = "",
): string {
  try {
    const u = new URL(`https://res.internal${upstreamPath}`);
    const adamId = (adamIdOverride || u.searchParams.get("adamId") || "").trim();
    if (!adamId || adamId === "0") return "";
    if (routeKind === "lyrics") {
      const resourceKey = extractResourceKey(routeKind, upstreamPath, adamId);
      return resourceKey ? `lyrics|${resourceKey}` : "";
    }
    if (
      routeKind === "m3u8" ||
      routeKind === "key" ||
      routeKind === "mv-key" ||
      routeKind === "webplayback" ||
      routeKind === "license" ||
      routeKind === "classic"
    ) {
      return adamId;
    }
    return "";
  } catch {
    return "";
  }
}

interface AffinityRecord {
  sourceId: string;
  expiresAt: number;
}

interface SubjectPrefRecord {
  scores: Map<string, number>;
  updatedAt: number;
}

export class EafpPoolTracker {
  private readonly records = new Map<string, SourceHealthRecord>();
  private readonly sourceMinute = new Map<string, number[]>();
  private readonly resourceDenies = new Map<string, number>();
  private readonly resourceAffinity = new Map<string, AffinityRecord>();
  private readonly blindSuspends = new Map<string, number>();
  private readonly subjectPrefs = new Map<string, SubjectPrefRecord>();
  private readonly playbackWaiters = new Map<string, Set<() => void>>();

  private ensureRecord(sourceId: string): SourceHealthRecord {
    let rec = this.records.get(sourceId);
    if (!rec) {
      rec = {
        inFlight: 0,
        playbackInFlight: 0,
        currentWeight: 0,
        okCount: 0,
        failCount: 0,
        consecutiveFailures: 0,
        hardDegraded: false,
        cooldownUntil: 0,
        lastLatencyMs: null,
        lastError: "",
      };
      this.records.set(sourceId, rec);
    }
    return rec;
  }

  resetWeights(): void {
    for (const rec of this.records.values()) {
      rec.currentWeight = 0;
    }
  }

  private pruneSourceMinute(sourceId: string, now: number): number[] {
    const list = this.sourceMinute.get(sourceId);
    if (!list || list.length === 0) return [];
    const cutoff = now - MINUTE_MS;
    let i = 0;
    while (i < list.length && list[i]! <= cutoff) i++;
    if (i > 0) list.splice(0, i);
    if (list.length === 0) this.sourceMinute.delete(sourceId);
    return list;
  }

  private effectivePlaybackCap(source: UnifiedSource): number | null {
    const lim = source.limits;
    if (lim?.maxPlaybackConcurrency !== undefined && lim.maxPlaybackConcurrency !== null) {
      return lim.maxPlaybackConcurrency;
    }
    // Upstream wrapper-lite serializes /key and /m3u8 behind a single playback mutex
    // (g_playback_mutex). Default remote relay sources to 1 playback slot unless an admin
    // explicitly configures a higher concurrency cap, while leaving pure-TS native sources unblocked.
    if (source.kind === "relay") {
      return lim?.maxConcurrency ?? 1;
    }
    return null;
  }

  /**
   * Returns 0 if the source is within its configured per-source rate & concurrency limits,
   * otherwise returns the Retry-After wait duration in seconds (>= 1).
   */
  sourceThrottleRetrySec(source: UnifiedSource, now: number, routeKind?: WrapperRouteKind): number {
    const lim = source.limits;
    const rec = this.records.get(source.id);
    if (lim?.maxConcurrency !== null && lim?.maxConcurrency !== undefined && (rec?.inFlight ?? 0) >= lim.maxConcurrency) {
      return 2;
    }
    if (routeKind && isPlaybackRouteKind(routeKind)) {
      const playbackCap = this.effectivePlaybackCap(source);
      if (playbackCap !== null && (rec?.playbackInFlight ?? 0) >= playbackCap) {
        return 2;
      }
    }
    if (lim?.maxPerMinute !== null && lim?.maxPerMinute !== undefined) {
      const list = this.pruneSourceMinute(source.id, now);
      if (list.length >= lim.maxPerMinute) {
        return Math.max(1, Math.ceil((list[0]! + MINUTE_MS - now) / 1000));
      }
    }
    return 0;
  }

  isOnlyPlaybackBusy(source: UnifiedSource, now: number, routeKind: WrapperRouteKind): boolean {
    if (!isPlaybackRouteKind(routeKind)) return false;
    const lim = source.limits;
    const rec = this.records.get(source.id);
    if (lim?.maxConcurrency !== null && lim?.maxConcurrency !== undefined && (rec?.inFlight ?? 0) >= lim.maxConcurrency) {
      return false;
    }
    if (lim?.maxPerMinute !== null && lim?.maxPerMinute !== undefined) {
      if (this.pruneSourceMinute(source.id, now).length >= lim.maxPerMinute) return false;
    }
    const playbackCap = this.effectivePlaybackCap(source);
    return playbackCap !== null && (rec?.playbackInFlight ?? 0) >= playbackCap;
  }

  playbackBusySourceIds(
    sources: UnifiedSource[],
    tried: ReadonlySet<string>,
    now: number,
    routeKind: WrapperRouteKind,
    instance = "",
    allowedRegions?: ReadonlySet<string> | null,
  ): string[] {
    if (!isPlaybackRouteKind(routeKind)) return [];
    const out: string[] = [];
    for (const s of sources) {
      if (!s.enabled || tried.has(s.id)) continue;
      if (instance && s.id !== instance) continue;
      if (allowedRegions && !instance) {
        const isWildcardRelay = s.kind === "relay" && s.regions.length === 0;
        if (!isWildcardRelay && !s.regions.some((r) => allowedRegions.has(r))) continue;
      }
      if (this.isOnlyPlaybackBusy(s, now, routeKind)) {
        out.push(s.id);
      }
    }
    return out;
  }

  waitForPlaybackSlot(sourceIds: readonly string[], timeoutMs: number): Promise<boolean> {
    if (sourceIds.length === 0 || timeoutMs <= 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const cleanup = () => {
        for (const id of sourceIds) {
          const set = this.playbackWaiters.get(id);
          if (set) {
            set.delete(onRelease);
            if (set.size === 0) this.playbackWaiters.delete(id);
          }
        }
        clearTimeout(timer);
      };
      const onRelease = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(true);
      };
      for (const id of sourceIds) {
        let set = this.playbackWaiters.get(id);
        if (!set) {
          set = new Set();
          this.playbackWaiters.set(id, set);
        }
        set.add(onRelease);
      }
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(false);
      }, timeoutMs) as ReturnType<typeof setTimeout> & { unref?: () => void };
      timer.unref?.();
    });
  }

  getHealthView(sourceId: string, now: number): SourceHealthView {
    const rec = this.records.get(sourceId);
    const rpmUsed = this.pruneSourceMinute(sourceId, now).length;
    if (!rec) {
      return {
        status: "healthy",
        inFlight: 0,
        rpmUsed,
        okCount: 0,
        failCount: 0,
        consecutiveFailures: 0,
        cooldownRemainingMs: 0,
        lastLatencyMs: null,
        lastError: "",
      };
    }
    const cooldownRemainingMs = rec.cooldownUntil > now ? rec.cooldownUntil - now : 0;
    let status: SourceHealthStatus = "healthy";
    if (cooldownRemainingMs > 0) {
      status = rec.hardDegraded ? "degraded" : "cooldown";
    }
    return {
      status,
      inFlight: rec.inFlight,
      rpmUsed,
      okCount: rec.okCount,
      failCount: rec.failCount,
      consecutiveFailures: rec.consecutiveFailures,
      cooldownRemainingMs,
      lastLatencyMs: rec.lastLatencyMs,
      lastError: cooldownRemainingMs > 0 ? rec.lastError : "",
    };
  }

  isDegraded(sourceId: string, now: number): boolean {
    const rec = this.records.get(sourceId);
    return Boolean(rec && rec.cooldownUntil > now && rec.hardDegraded);
  }

  isCoolingDown(sourceId: string, now: number): boolean {
    const rec = this.records.get(sourceId);
    return Boolean(rec && rec.cooldownUntil > now);
  }

  beginAttempt(sourceId: string, now = Date.now(), routeKind?: WrapperRouteKind): void {
    const rec = this.ensureRecord(sourceId);
    rec.inFlight++;
    if (routeKind && isPlaybackRouteKind(routeKind)) {
      rec.playbackInFlight++;
    }
    const list = this.pruneSourceMinute(sourceId, now);
    list.push(now);
    this.sourceMinute.set(sourceId, list);
  }

  endAttempt(sourceId: string, routeKind?: WrapperRouteKind): void {
    const rec = this.records.get(sourceId);
    if (rec && rec.inFlight > 0) rec.inFlight--;
    if (routeKind && isPlaybackRouteKind(routeKind) && rec && rec.playbackInFlight > 0) {
      rec.playbackInFlight--;
      const waiters = this.playbackWaiters.get(sourceId);
      if (waiters && waiters.size > 0) {
        const next = waiters.values().next().value;
        if (next) next();
      }
    }
  }

  recordSuccess(
    source: UnifiedSource,
    opts: {
      routeKind: WrapperRouteKind;
      resourceKey: string;
      affinityKey?: string;
      secondaryAffinityKey?: string;
      targetRegion: string;
      isPeer: boolean;
      latencyMs: number;
      now: number;
    },
  ): void {
    const rec = this.ensureRecord(source.id);
    rec.okCount++;
    rec.consecutiveFailures = 0;
    rec.hardDegraded = false;
    rec.cooldownUntil = 0;
    rec.lastError = "";
    rec.lastLatencyMs = Math.max(0, Math.round(opts.latencyMs));

    if (opts.resourceKey) {
      this.resourceDenies.delete(this.denyKey(source.id, opts.routeKind, opts.resourceKey));
    }
    if (opts.affinityKey) {
      this.setAffinity(opts.affinityKey, source.id, opts.now + AFFINITY_TTL_MS);
    }
    // Cross-endpoint seeding (e.g. /lyrics success seeds bare adamId affinity for follow-up /key
    // when not already set, without ever letting a /lyrics 404 clear bare adamId affinity).
    if (
      opts.secondaryAffinityKey &&
      opts.secondaryAffinityKey !== opts.affinityKey &&
      !this.getAffinity(opts.secondaryAffinityKey, opts.now)
    ) {
      this.setAffinity(opts.secondaryAffinityKey, source.id, opts.now + AFFINITY_TTL_MS);
    }
    if (opts.isPeer && opts.targetRegion) {
      for (const peerRegion of source.regions) {
        this.blindSuspends.delete(this.suspendKey(opts.targetRegion, peerRegion, opts.routeKind));
      }
    }
  }

  recordOutcome(
    source: UnifiedSource,
    outcome: ClassifiedOutcome,
    opts: {
      routeKind: WrapperRouteKind;
      resourceKey: string;
      affinityKey?: string;
      secondaryAffinityKey?: string;
      targetRegion: string;
      isPeer: boolean;
      latencyMs: number;
      now: number;
    },
  ): void {
    if (outcome.kind === "success") {
      this.recordSuccess(source, opts);
      return;
    }
    if (outcome.kind === "client-error") {
      return;
    }
    if (opts.affinityKey) {
      const existingAffinity = this.resourceAffinity.get(opts.affinityKey);
      if (existingAffinity?.sourceId === source.id) {
        this.resourceAffinity.delete(opts.affinityKey);
      }
    }
    if (outcome.kind === "not-found") {
      // Regional/track 404 does NOT penalize overall source health.
      if (opts.resourceKey) {
        this.setBounded(
          this.resourceDenies,
          this.denyKey(source.id, opts.routeKind, opts.resourceKey),
          opts.now + REGIONAL_DENY_TTL_MS,
        );
      }
      if (opts.isPeer && opts.targetRegion) {
        const peerRegions = source.regions.length > 0 ? source.regions : ["*"];
        for (const peerRegion of peerRegions) {
          this.setBounded(
            this.blindSuspends,
            this.suspendKey(opts.targetRegion, peerRegion, opts.routeKind),
            opts.now + PEER_BLIND_SUSPEND_TTL_MS,
          );
        }
      }
      return;
    }

    const rec = this.ensureRecord(source.id);
    rec.failCount++;
    rec.consecutiveFailures++;
    rec.lastError = outcome.reason;
    rec.lastLatencyMs = Math.max(0, Math.round(opts.latencyMs));

    if (outcome.kind === "rate-limited") {
      rec.hardDegraded = rec.consecutiveFailures >= HARD_DEGRADE_STREAK;
      rec.cooldownUntil = Math.max(rec.cooldownUntil, opts.now + (outcome.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS));
      return;
    }
    if (outcome.kind === "hard-degraded") {
      rec.hardDegraded = true;
      const backoff = Math.min(
        MAX_AUTH_DEGRADED_COOLDOWN_MS,
        AUTH_DEGRADED_COOLDOWN_MS * Math.pow(2, Math.min(rec.consecutiveFailures - 1, 3)),
      );
      rec.cooldownUntil = Math.max(rec.cooldownUntil, opts.now + backoff);
      return;
    }

    // Transient 5xx / timeout / transport error
    rec.hardDegraded = rec.consecutiveFailures >= HARD_DEGRADE_STREAK;
    const backoff = Math.min(
      MAX_TRANSIENT_COOLDOWN_MS,
      BASE_TRANSIENT_COOLDOWN_MS * Math.pow(2, Math.min(rec.consecutiveFailures - 1, 4)),
    );
    rec.cooldownUntil = Math.max(rec.cooldownUntil, opts.now + backoff);
  }

  resetSource(sourceId?: string, regions?: string[]): void {
    if (!sourceId) {
      for (const rec of this.records.values()) {
        rec.currentWeight = 0;
        rec.consecutiveFailures = 0;
        rec.hardDegraded = false;
        rec.cooldownUntil = 0;
        rec.lastError = "";
      }
      this.resourceDenies.clear();
      this.resourceAffinity.clear();
      this.blindSuspends.clear();
      this.subjectPrefs.clear();
      return;
    }
    const rec = this.records.get(sourceId);
    if (rec) {
      rec.currentWeight = 0;
      rec.consecutiveFailures = 0;
      rec.hardDegraded = false;
      rec.cooldownUntil = 0;
      rec.lastError = "";
    }
    const prefix = `${sourceId}|`;
    for (const k of this.resourceDenies.keys()) {
      if (k.startsWith(prefix)) this.resourceDenies.delete(k);
    }
    for (const [k, entry] of this.resourceAffinity) {
      if (entry.sourceId === sourceId) this.resourceAffinity.delete(k);
    }
    if (regions && regions.length > 0) {
      const regionSet = new Set(regions.map((r) => r.trim().toLowerCase()).filter(Boolean));
      for (const k of this.blindSuspends.keys()) {
        const parts = k.split("|");
        if (parts[1] && regionSet.has(parts[1])) {
          this.blindSuspends.delete(k);
        }
      }
    }
  }

  prune(now: number, activeSourceIds?: ReadonlySet<string>): void {
    for (const [k, exp] of this.resourceDenies) {
      if (exp <= now) this.resourceDenies.delete(k);
    }
    for (const [k, entry] of this.resourceAffinity) {
      if (entry.expiresAt <= now || (activeSourceIds && !activeSourceIds.has(entry.sourceId))) {
        this.resourceAffinity.delete(k);
      }
    }
    for (const [k, exp] of this.blindSuspends) {
      if (exp <= now) this.blindSuspends.delete(k);
    }
    for (const [k, pref] of this.subjectPrefs) {
      if (now - pref.updatedAt >= SUBJECT_PREF_TTL_MS) {
        this.subjectPrefs.delete(k);
      }
    }
    for (const id of [...this.sourceMinute.keys()]) {
      this.pruneSourceMinute(id, now);
    }
    if (activeSourceIds) {
      for (const id of this.records.keys()) {
        if (!activeSourceIds.has(id)) this.records.delete(id);
      }
      for (const id of this.sourceMinute.keys()) {
        if (!activeSourceIds.has(id)) this.sourceMinute.delete(id);
      }
    }
  }

  minThrottleRetryAfter(
    sources: UnifiedSource[],
    tried: ReadonlySet<string>,
    now: number,
    instance = "",
    routeKind?: WrapperRouteKind,
    nativeOnly = false,
  ): number {
    let minRetry = 0;
    for (const s of sources) {
      if (!s.enabled || tried.has(s.id)) continue;
      if (nativeOnly && s.kind !== "native") continue;
      if (instance && s.id !== instance) continue;
      const retry = this.sourceThrottleRetrySec(s, now, routeKind);
      if (retry > 0 && (minRetry === 0 || retry < minRetry)) {
        minRetry = retry;
      }
    }
    return minRetry;
  }

  pickNextCandidate(sources: UnifiedSource[], opts: SelectCandidateOptions): CandidatePick | null {
    const enabled = sources.filter((s) => {
      if (!s.enabled || opts.tried.has(s.id) || this.sourceThrottleRetrySec(s, opts.now, opts.routeKind) !== 0) {
        return false;
      }
      if (opts.nativeOnly && s.kind !== "native") {
        return false;
      }
      if (opts.allowedRegions && !opts.instance) {
        const isWildcardRelay = s.kind === "relay" && s.regions.length === 0;
        if (!isWildcardRelay && !s.regions.some((r) => opts.allowedRegions!.has(r))) {
          return false;
        }
      }
      return true;
    });
    if (enabled.length === 0) return null;

    if (opts.instance) {
      const exact = enabled.find((s) => s.id === opts.instance);
      return exact ? { source: exact, isPeer: false, reason: "pinned" } : null;
    }

    // Preserve default-first canonical order as baseline.
    const ordered = [
      ...enabled.filter((s) => s.isDefault),
      ...enabled.filter((s) => !s.isDefault),
    ];

    const isResourceDenied = (s: UnifiedSource): boolean => {
      if (!opts.resourceKey) return false;
      const exp = this.resourceDenies.get(this.denyKey(s.id, opts.routeKind, opts.resourceKey));
      if (!exp) return false;
      if (exp <= opts.now) {
        this.resourceDenies.delete(this.denyKey(s.id, opts.routeKind, opts.resourceKey));
        return false;
      }
      return true;
    };

    const isPeerBlindSuspended = (s: UnifiedSource, targetRegion: string): boolean => {
      if (!targetRegion) return false;
      const peerRegions = s.regions.length > 0 ? s.regions : ["*"];
      for (const pr of peerRegions) {
        const key = this.suspendKey(targetRegion, pr, opts.routeKind);
        const exp = this.blindSuspends.get(key);
        if (exp && exp > opts.now) return true;
        if (exp) this.blindSuspends.delete(key);
      }
      return false;
    };

    const rankPool = (
      pool: UnifiedSource[],
      strategy: RoutingStrategy,
      allowAffinity = true,
    ): { source: UnifiedSource; reason: string } | null => {
      if (allowAffinity) {
        const preferredId =
          (opts.affinityKey ? this.getAffinity(opts.affinityKey, opts.now) : null) ??
          (opts.fallbackAffinityKey ? this.getAffinity(opts.fallbackAffinityKey, opts.now) : null);
        if (preferredId) {
          const pref = pool.find(
            (s) => s.id === preferredId && !this.isCoolingDown(s.id, opts.now) && !isResourceDenied(s),
          );
          if (pref) return { source: pref, reason: "affinity" };
        }
      }
      const best = this.rankBest(pool, strategy, opts.now);
      return best ? { source: best, reason: strategy === "failover" ? "failover" : "swrr" } : null;
    };

    // Lyrics without explicit language depend on storefront default language; keep primary region first.
    const allowCrossRegionEafp =
      opts.strategy === "round-robin" &&
      (opts.routeKind === "m3u8" ||
        opts.routeKind === "key" ||
        opts.routeKind === "prefetch-key" ||
        opts.routeKind === "mv-key" ||
        opts.routeKind === "webplayback" ||
        opts.routeKind === "license" ||
        opts.routeKind === "classic" ||
        (opts.routeKind === "lyrics" && Boolean(opts.hasExplicitLanguage)));

    const pickWithinPool = (
      poolOrdered: UnifiedSource[],
      fallbackTag?: string,
    ): CandidatePick | null => {
      if (poolOrdered.length === 0) return null;
      const withTag = (reason: string) => (fallbackTag ? fallbackTag : reason);

      if (!opts.region) {
        const eligible = poolOrdered.filter((s) => !isResourceDenied(s));
        const pool = eligible.length > 0 ? eligible : poolOrdered;

        // Track-level affinity always wins first (keeps follow-up /lyrics <-> /key on the exact source).
        if (eligible.length > 0) {
          const preferredId =
            (opts.affinityKey ? this.getAffinity(opts.affinityKey, opts.now) : null) ??
            (opts.fallbackAffinityKey ? this.getAffinity(opts.fallbackAffinityKey, opts.now) : null);
          if (preferredId) {
            const pref = pool.find(
              (s) => s.id === preferredId && !this.isCoolingDown(s.id, opts.now) && !isResourceDenied(s),
            );
            if (pref) return { source: pref, isPeer: false, reason: withTag("affinity") };
          }
        }

        // Dynamic per-subject region preference (strictly within the native pool under round-robin,
        // never overriding explicit region/instance or CatalogProbe-narrowed allowedRegions).
        const canApplySubjectPref =
          eligible.length > 1 &&
          opts.strategy === "round-robin" &&
          !opts.allowedRegions &&
          pool.every((s) => s.kind === "native");
        if (canApplySubjectPref) {
          const prefPick = this.pickNativeWithSubjectPreference(
            pool,
            opts.subjectKey || "",
            opts.clientCountry || "",
            opts.now,
          );
          if (prefPick) {
            return {
              source: prefPick.source,
              isPeer: false,
              reason: withTag(prefPick.reason),
            };
          }
        }

        const chosen = rankPool(pool, opts.strategy, false);
        return chosen
          ? {
              source: chosen.source,
              isPeer: false,
              reason: withTag(eligible.length > 0 ? chosen.reason : "fallback"),
            }
          : null;
      }

      const primaryExact = poolOrdered.filter((s) => s.regions.includes(opts.region));
      const wildcardRelays = poolOrdered.filter((s) => s.kind === "relay" && s.regions.length === 0);
      const primarySet = new Set<string>([...primaryExact, ...wildcardRelays].map((s) => s.id));
      const peers = poolOrdered.filter((s) => !primarySet.has(s.id));

      const primaryAll = [...primaryExact, ...wildcardRelays];
      const isPeerId = (id: string): boolean => !primarySet.has(id);

      if (!allowCrossRegionEafp) {
        // Failover mode (or language-sensitive lyrics): strict region priority (exact -> wildcard -> peers),
        // while still preferring healthy & non-denied sources within each tier.
        for (const bucket of [primaryExact, wildcardRelays, peers]) {
          if (bucket.length === 0) continue;
          const fresh = bucket.filter((s) => !isResourceDenied(s));
          const pool = fresh.length > 0 ? fresh : bucket;
          const chosen = rankPool(pool, opts.strategy, fresh.length > 0);
          if (chosen) {
            return {
              source: chosen.source,
              isPeer: isPeerId(chosen.source.id),
              reason: withTag(fresh.length > 0 ? chosen.reason : "fallback"),
            };
          }
        }
        return null;
      }

      // EAFP Load Balancing with target region:
      // 1. After a peer regional 404 on this request, jump directly to untried primary-region sources first.
      if (opts.preferPrimary && primaryAll.length > 0) {
        const freshPrimary = primaryAll.filter((s) => !isResourceDenied(s));
        const pool = freshPrimary.length > 0 ? freshPrimary : primaryAll;
        const chosen = rankPool(pool, "round-robin", freshPrimary.length > 0);
        if (chosen) return { source: chosen.source, isPeer: false, reason: withTag("primary-jump") };
      }

      // 2. Normal EAFP: balance equally across non-denied primary sources AND non-denied, non-suspended peers
      //    without upfront permission checks.
      const eafpEligible = poolOrdered.filter((s) => {
        if (isResourceDenied(s)) return false;
        if (isPeerId(s.id) && isPeerBlindSuspended(s, opts.region)) return false;
        return true;
      });

      if (eafpEligible.length > 0) {
        const chosen = rankPool(eafpEligible, "round-robin", true);
        if (chosen) {
          return {
            source: chosen.source,
            isPeer: isPeerId(chosen.source.id),
            reason: withTag(chosen.reason),
          };
        }
      }

      // 3. Fallback if all peers were blind-suspended or resource-denied: try remaining primary first, then any remaining.
      if (primaryAll.length > 0) {
        const chosen = this.rankBest(primaryAll, "round-robin", opts.now);
        if (chosen) return { source: chosen, isPeer: false, reason: withTag("primary-fallback") };
      }
      const fallback = this.rankBest(poolOrdered, "round-robin", opts.now);
      return fallback
        ? { source: fallback, isPeer: isPeerId(fallback.id), reason: withTag("fallback") }
        : null;
    };

    const nativeOrdered = ordered.filter((s) => s.kind === "native");
    const relayOrdered = ordered.filter((s) => s.kind === "relay");

    // Homogeneous pool (all native or all relay): run standard EAFP / failover selection directly.
    if (nativeOrdered.length === 0 || relayOrdered.length === 0) {
      return pickWithinPool(ordered);
    }

    // Hybrid pool: all native accounts share primary traffic evenly via EAFP,
    // while remote relay bridges serve strictly as fallback when native accounts
    // cannot serve the request (tried, cooling down, resource-denied, or missing required region).
    const hasHealthyFresh = (pool: UnifiedSource[]): boolean =>
      pool.some((s) => {
        if (this.isCoolingDown(s.id, opts.now) || isResourceDenied(s)) return false;
        if (opts.region && allowCrossRegionEafp && !opts.preferPrimary) {
          const isPrimary = s.regions.includes(opts.region) || (s.kind === "relay" && s.regions.length === 0);
          if (!isPrimary && isPeerBlindSuspended(s, opts.region)) return false;
        }
        return true;
      });

    if (opts.region) {
      const nativeExact = nativeOrdered.filter((s) => s.regions.includes(opts.region));
      const relayPrimary = relayOrdered.filter(
        (s) => s.regions.includes(opts.region) || s.regions.length === 0,
      );
      // When strict region priority is active (failover / language-sensitive lyrics) or after a peer 404 jump,
      // if no healthy native account matches the target region, let a matching healthy relay bridge step in.
      if ((!allowCrossRegionEafp || opts.preferPrimary) && !hasHealthyFresh(nativeExact) && hasHealthyFresh(relayPrimary)) {
        const relayPick = pickWithinPool(relayPrimary, "relay-fallback");
        if (relayPick) return relayPick;
      }
    }

    if (hasHealthyFresh(nativeOrdered)) {
      return pickWithinPool(nativeOrdered);
    }

    if (hasHealthyFresh(relayOrdered)) {
      return pickWithinPool(relayOrdered, "relay-fallback");
    }

    // All remaining native and relay sources are cooling down or resource-denied:
    // keep native-first preference, then fall back to relay bridges.
    return pickWithinPool(nativeOrdered) ?? pickWithinPool(relayOrdered, "relay-fallback");
  }

  private rankBest(
    candidates: UnifiedSource[],
    strategy: RoutingStrategy,
    now: number,
    geoHintCountry = "",
  ): UnifiedSource | null {
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0]!;

    // 1. Always prefer the healthiest tier (0: healthy > 1: cooldown > 2: degraded).
    let bestTier = 3;
    const tierInfo = candidates.map((cand) => {
      const rec = this.records.get(cand.id);
      const cooldown = rec && rec.cooldownUntil > now ? rec.cooldownUntil - now : 0;
      const degraded = Boolean(rec && cooldown > 0 && rec.hardDegraded);
      const tier = degraded ? 2 : cooldown > 0 ? 1 : 0;
      if (tier < bestTier) bestTier = tier;
      const baseWeight = effectiveSourceWeight(cand);
      const weight = geoHintCountry
        ? baseWeight * (cand.regions.includes(geoHintCountry) ? 3 : 2)
        : baseWeight;
      return {
        cand,
        tier,
        cooldown,
        load: rec ? rec.inFlight : 0,
        weight,
      };
    });

    const inTier = tierInfo.filter((x) => x.tier === bestTier);
    if (inTier.length === 1) return inTier[0]!.cand;

    // 2. Cooldown / degraded tiers: pick shortest remaining cooldown, tie-broken by lowest weighted load.
    if (bestTier > 0) {
      let best = inTier[0]!;
      for (let i = 1; i < inTier.length; i++) {
        const cur = inTier[i]!;
        if (
          cur.cooldown < best.cooldown ||
          (cur.cooldown === best.cooldown && cur.load * best.weight < best.load * cur.weight)
        ) {
          best = cur;
        }
      }
      return best.cand;
    }

    // 3. Failover mode (Tier 0): default source stays first; among peers, higher weight takes priority.
    if (strategy === "failover") {
      let best = inTier[0]!;
      for (let i = 1; i < inTier.length; i++) {
        const cur = inTier[i]!;
        if (best.cand.isDefault) break;
        if (cur.cand.isDefault || cur.weight > best.weight) {
          best = cur;
        }
      }
      return best.cand;
    }

    // 4. Round-robin EAFP load balancing (Tier 0):
    //    Prefer lowest weighted in-flight load (inFlight / weight), then smooth weighted round-robin (SWRR)
    //    among tied candidates so traffic follows exact weight ratios without burstiness.
    let minLoadEntry = inTier[0]!;
    for (let i = 1; i < inTier.length; i++) {
      const cur = inTier[i]!;
      if (cur.load * minLoadEntry.weight < minLoadEntry.load * cur.weight) {
        minLoadEntry = cur;
      }
    }
    const minLoadPool = inTier.filter(
      (x) => x.load * minLoadEntry.weight === minLoadEntry.load * x.weight,
    );
    if (minLoadPool.length === 1) return minLoadPool[0]!.cand;

    let totalWeight = 0;
    let bestEntry = minLoadPool[0]!;
    let bestCurrentWeight = -Infinity;
    for (const entry of minLoadPool) {
      const rec = this.ensureRecord(entry.cand.id);
      rec.currentWeight += entry.weight;
      totalWeight += entry.weight;
      if (rec.currentWeight > bestCurrentWeight) {
        bestCurrentWeight = rec.currentWeight;
        bestEntry = entry;
      }
    }
    this.ensureRecord(bestEntry.cand.id).currentWeight -= totalWeight;
    return bestEntry.cand;
  }

  /**
   * Learns per-subject (Demo IP / TG user) native-region affinity strictly from cross-region
   * availability discrepancies (404 -> native rescue / CatalogProbe split). Ordinary global 200s
   * never call this, preventing self-reinforcing load-balance collapse.
   */
  recordSubjectRegionSignal(
    subjectKey: string,
    opts: {
      matchedRegions?: ReadonlySet<string> | null;
      missingRegions?: ReadonlySet<string> | null;
      notFoundRegions?: ReadonlySet<string> | null;
      winningRegions?: readonly string[];
      now: number;
    },
  ): void {
    const key = String(subjectKey || "").trim();
    if (!key) return;

    const deltas = new Map<string, number>();
    const addDelta = (region: string, delta: number) => {
      const r = region.trim().toLowerCase();
      if (!r || !delta) return;
      deltas.set(r, (deltas.get(r) ?? 0) + delta);
    };

    const scores = this.getDecayedSubjectScores(key, opts.now, true) ?? new Map<string, number>();

    const matched = opts.matchedRegions;
    const missing = opts.missingRegions;
    if (matched && missing && matched.size > 0 && missing.size > 0) {
      if (matched.size === 1 && missing.size === 1) {
        for (const r of matched) addDelta(r, 1.5);
        for (const r of missing) addDelta(r, -1.5);
      } else if (matched.size === 1) {
        // Single-region exclusive track (e.g. CN-only or JP-only): strongly boost that region,
        // and unwind any stale positive preference on native regions that just returned 404.
        for (const r of matched) addDelta(r, 2.0);
        if (opts.notFoundRegions) {
          for (const r of opts.notFoundRegions) {
            const norm = r.trim().toLowerCase();
            if (!norm || matched.has(norm)) continue;
            const prev = scores.get(norm) ?? 0;
            if (prev > 0) {
              addDelta(norm, -Math.min(prev, 2.0));
            }
          }
        }
      } else if (missing.size === 1) {
        // Single-region catalog gap (e.g. CN missing a global track): only deprioritize the gap
        // so all remaining peer regions stay tied and continue smooth SWRR load balancing.
        for (const r of missing) addDelta(r, -2.0);
      } else {
        for (const r of matched) addDelta(r, 0.75);
        for (const r of missing) addDelta(r, -0.75);
      }
    } else if (opts.notFoundRegions && opts.notFoundRegions.size > 0 && opts.winningRegions && opts.winningRegions.length > 0) {
      const winSet = new Set(opts.winningRegions.map((r) => r.trim().toLowerCase()).filter(Boolean));
      for (const r of opts.notFoundRegions) {
        const norm = r.trim().toLowerCase();
        if (norm && !winSet.has(norm)) addDelta(norm, -1.2);
      }
      for (const r of winSet) addDelta(r, 0.8);
    }

    if (deltas.size === 0) return;

    for (const [region, delta] of deltas) {
      const next = Math.max(
        SUBJECT_PREF_MIN_SCORE,
        Math.min(SUBJECT_PREF_MAX_SCORE, (scores.get(region) ?? 0) + delta),
      );
      if (Math.abs(next) < SUBJECT_PREF_EPSILON) {
        scores.delete(region);
      } else {
        scores.set(region, next);
      }
    }

    if (scores.size === 0) {
      this.subjectPrefs.delete(key);
      return;
    }

    if (this.subjectPrefs.has(key)) this.subjectPrefs.delete(key);
    this.subjectPrefs.set(key, { scores, updatedAt: opts.now });
    while (this.subjectPrefs.size > MAX_SUBJECT_PREFS) {
      const oldest = this.subjectPrefs.keys().next().value;
      if (oldest === undefined) break;
      this.subjectPrefs.delete(oldest);
    }
  }

  getSubjectPreferenceSnapshot(subjectKey: string, now = Date.now()): Record<string, number> {
    const key = String(subjectKey || "").trim();
    if (!key) return {};
    const scores = this.getDecayedSubjectScores(key, now, false);
    if (!scores) return {};
    const out: Record<string, number> = {};
    for (const [r, v] of scores) {
      out[r] = Math.round(v * 1000) / 1000;
    }
    return out;
  }

  private getDecayedSubjectScores(
    subjectKey: string,
    now: number,
    touchLru: boolean,
  ): Map<string, number> | null {
    const entry = this.subjectPrefs.get(subjectKey);
    if (!entry) return null;
    const elapsed = Math.max(0, now - entry.updatedAt);
    if (elapsed >= SUBJECT_PREF_TTL_MS) {
      this.subjectPrefs.delete(subjectKey);
      return null;
    }
    const factor = elapsed > 0 ? Math.pow(0.5, elapsed / SUBJECT_PREF_HALF_LIFE_MS) : 1;
    const decayed = new Map<string, number>();
    for (const [region, raw] of entry.scores) {
      const val = raw * factor;
      if (Math.abs(val) >= SUBJECT_PREF_EPSILON) {
        decayed.set(region, val);
      }
    }
    if (decayed.size === 0) {
      this.subjectPrefs.delete(subjectKey);
      return null;
    }
    if (touchLru) {
      this.subjectPrefs.delete(subjectKey);
      this.subjectPrefs.set(subjectKey, { scores: decayed, updatedAt: now });
    }
    return decayed;
  }

  private pickNativeWithSubjectPreference(
    pool: UnifiedSource[],
    subjectKey: string,
    clientCountry: string,
    now: number,
  ): { source: UnifiedSource; reason: string } | null {
    const healthy = pool.filter((s) => !this.isCoolingDown(s.id, now));
    if (healthy.length < 2) return null;

    const distinctRegions = new Set(healthy.flatMap((s) => s.regions));
    if (distinctRegions.size < 2) return null;

    const key = String(subjectKey || "").trim();
    const scores = key ? this.getDecayedSubjectScores(key, now, false) : null;

    if (scores && scores.size > 0) {
      let minHealthyLoad = Infinity;
      for (const s of healthy) {
        const load = this.records.get(s.id)?.inFlight ?? 0;
        if (load < minHealthyLoad) minHealthyLoad = load;
      }

      const preferred: Array<{ source: UnifiedSource; score: number }> = [];
      const neutral: UnifiedSource[] = [];
      const deprioritized: UnifiedSource[] = [];

      for (const s of healthy) {
        if (s.regions.length === 0) {
          neutral.push(s);
          continue;
        }
        let maxScore = -Infinity;
        let allNegative = true;
        for (const r of s.regions) {
          const sc = scores.get(r) ?? 0;
          if (sc > maxScore) maxScore = sc;
          if (sc > SUBJECT_PREF_NEG_THRESHOLD) allNegative = false;
        }
        const load = this.records.get(s.id)?.inFlight ?? 0;
        if (maxScore >= SUBJECT_PREF_POS_THRESHOLD && load <= minHealthyLoad + SUBJECT_PREF_MAX_INFLIGHT_LEAD) {
          preferred.push({ source: s, score: maxScore });
        } else if (allNegative) {
          deprioritized.push(s);
        } else {
          neutral.push(s);
        }
      }

      if (preferred.length > 0) {
        let topScore = -Infinity;
        for (const item of preferred) {
          if (item.score > topScore) topScore = item.score;
        }
        const topBand = preferred
          .filter((item) => item.score >= topScore - 0.5)
          .map((item) => item.source);
        const chosen = this.rankBest(topBand, "round-robin", now);
        if (chosen) return { source: chosen, reason: "subject-pref" };
      }

      if (neutral.length > 0 && deprioritized.length > 0) {
        const chosen = this.rankBest(neutral, "round-robin", now);
        if (chosen) return { source: chosen, reason: "subject-avoid" };
      }
      return null;
    }

    // Cold-start weak GeoIP hint: only when no behavioral history exists yet, give the matching
    // native region a gentle 3:2 SWRR weight edge (never hard-locking all traffic to one account).
    const geo = normalizeGeoCountry(clientCountry);
    if (geo) {
      const geoMatched = healthy.filter((s) => s.regions.includes(geo));
      if (geoMatched.length > 0 && geoMatched.length < healthy.length) {
        const chosen = this.rankBest(healthy, "round-robin", now, geo);
        if (chosen) {
          return {
            source: chosen,
            reason: chosen.regions.includes(geo) ? "geo-hint" : "swrr",
          };
        }
      }
    }

    return null;
  }

  private getAffinity(key: string, now: number): string | null {
    const entry = this.resourceAffinity.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.resourceAffinity.delete(key);
      return null;
    }
    this.resourceAffinity.delete(key);
    this.resourceAffinity.set(key, entry);
    return entry.sourceId;
  }

  private setAffinity(key: string, sourceId: string, expiresAt: number): void {
    if (this.resourceAffinity.has(key)) this.resourceAffinity.delete(key);
    this.resourceAffinity.set(key, { sourceId, expiresAt });
    while (this.resourceAffinity.size > MAX_AFFINITY_ENTRIES) {
      const oldest = this.resourceAffinity.keys().next().value;
      if (oldest === undefined) break;
      this.resourceAffinity.delete(oldest);
    }
  }

  private denyKey(sourceId: string, routeKind: WrapperRouteKind, resourceKey: string): string {
    return `${sourceId}|${routeKind}|${resourceKey}`;
  }

  private suspendKey(targetRegion: string, peerRegion: string, routeKind: WrapperRouteKind): string {
    return `${targetRegion}|${peerRegion}|${routeKind}`;
  }

  private setBounded(map: Map<string, number>, key: string, value: number): void {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > MAX_DENY_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }
}
