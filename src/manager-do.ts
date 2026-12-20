import type { StateStore } from "amcore-hiro-ts";
import { CatalogProbe } from "./catalog-probe.ts";
import {
  RelaySourceStore,
  RuntimeConfigStore,
  SourceMetaStore,
  SqliteStateStore,
  normalizeRegionsList,
  resolveEffectiveConfig,
  resolveTargetKeyFormat,
} from "./do-store.ts";
import {
  EafpPoolTracker,
  classifyRelayOutcome,
  extractAffinityKey,
  extractResourceKey,
  isPlaybackRouteKind,
} from "./eafp-pool.ts";
import { L2Cache, type L2CacheOptions } from "./l2-cache.ts";
import { NativeWrapperEngine, type NativeEngineLike, type NativeImportInput, type NativeLoginInput } from "./native-engine.ts";
import { cacheTTLsForKind, parseBridgeUrl, parseWrapperRoute, type WrapperRouteKind } from "./policy.ts";
import { TelemetryStore, type EdgeHitBatchItem, type TelemetryRange } from "./telemetry.ts";
import { compactKeyResponse } from "./transform.ts";
import type {
  EffectiveConfig,
  KeyFormat,
  RateLimitsConfig,
  RelayResult,
  SqlStorageLike,
  StoredRuntimeConfig,
  UnifiedSource,
  WorkerEnv,
} from "./types.ts";
import { decodeCompactAesBytes, synthesizeX86Template } from "./whitebox-rekey.ts";
import { WorkersHttpClient, type TcpConnectFn, type TlsConnectFn } from "./workers-http.ts";

export { parseBridgeUrl };

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const DEFAULT_PLAYBACK_TIMEOUT_MS = 10_000;
const DEFAULT_OTHER_TIMEOUT_MS = 12_000;
const DEFAULT_PLAYBACK_SLOT_WAIT_MS = 2_000;
const DEFAULT_MAX_RETRY_ATTEMPTS = 3;
const DEFAULT_RETRY_BUDGET_MS = 18_000;
const DEFAULT_ABANDONED_HOLD_MS = 15_000;
const MAX_IP_WAITERS = 8;
const MAX_GLOBAL_WAITERS = 64;

type ReleaseFn = (holdMs?: number) => void;

class Semaphore {
  private max: number;
  private readonly maxWaiters: number;
  active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(max: number, maxWaiters = Infinity) {
    this.max = Math.max(1, max);
    this.maxWaiters = maxWaiters;
  }

  setMax(nextMax: number): void {
    this.max = Math.max(1, nextMax);
    while (this.active < this.max && this.queue.length > 0) {
      this.active++;
      const next = this.queue.shift();
      next?.();
    }
  }

  acquire(): Promise<ReleaseFn | null> {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve(this.makeRelease());
    }
    if (this.queue.length >= this.maxWaiters) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      this.queue.push(() => resolve(this.makeRelease()));
    });
  }

  private makeRelease(): ReleaseFn {
    let released = false;
    return (holdMs = 0) => {
      if (released) return;
      released = true;
      const done = () => {
        this.active--;
        if (this.queue.length > 0 && this.active < this.max) {
          this.active++;
          const next = this.queue.shift();
          next?.();
        }
      };
      if (holdMs > 0) {
        const timer = setTimeout(done, holdMs) as ReturnType<typeof setTimeout> & { unref?: () => void };
        timer.unref?.();
      } else {
        done();
      }
    };
  }

  get busy(): boolean {
    return this.active > 0 || this.queue.length > 0;
  }
}

function pruneWindow(timestamps: number[], cutoff: number): void {
  let i = 0;
  while (i < timestamps.length && timestamps[i]! <= cutoff) i++;
  if (i > 0) timestamps.splice(0, i);
}

function jsonReply(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

function buildRelayResponse(result: RelayResult): Response {
  return new Response(result.bodyText, {
    status: result.status,
    headers: {
      "content-type": result.contentType,
      "cache-control": "no-store",
      ...result.extraHeaders,
    },
  });
}

function safeParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function renderKeyResultForFormat(canonicalResult: RelayResult, targetFormat: KeyFormat): RelayResult {
  if (canonicalResult.status !== 200) {
    return canonicalResult;
  }
  if (targetFormat !== "x86") {
    return {
      ...canonicalResult,
      extraHeaders: {
        ...canonicalResult.extraHeaders,
        "x-relay-key-format": "aes128cbc",
      },
    };
  }
  let envObj: Record<string, unknown>;
  try {
    envObj = JSON.parse(canonicalResult.bodyText) as Record<string, unknown>;
  } catch {
    return canonicalResult;
  }
  if (!envObj || envObj.code !== 0 || !envObj.data || typeof envObj.data !== "object") {
    return canonicalResult;
  }
  try {
    const { key, iv } = decodeCompactAesBytes(envObj.data as Record<string, unknown>);
    const x86Template = synthesizeX86Template(key, iv);
    const rendered = JSON.stringify({
      code: 0,
      msg: typeof envObj.msg === "string" && envObj.msg ? envObj.msg : "SUCCESS",
      data: x86Template,
    });
    return {
      ...canonicalResult,
      bodyText: rendered,
      extraHeaders: {
        ...canonicalResult.extraHeaders,
        "x-relay-key-format": "x86",
      },
    };
  } catch (err) {
    return {
      status: 500,
      contentType: "application/json; charset=utf-8",
      bodyText: JSON.stringify({
        code: 500,
        msg: `Failed to synthesize x86 white-box template: ${err instanceof Error ? err.message : String(err)}`,
      }),
      extraHeaders: {
        ...canonicalResult.extraHeaders,
        "x-relay-key-format": "",
      },
    };
  }
}

function overrideStatusCapabilities(bodyText: string, keyFormats: KeyFormat[]): string {
  let envelope: Record<string, unknown>;
  try {
    envelope = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return bodyText;
  }
  if (!envelope || typeof envelope !== "object" || envelope.code !== 0 || !envelope.data || typeof envelope.data !== "object") {
    return bodyText;
  }
  const data = envelope.data as Record<string, unknown>;
  const existingCaps =
    data.capabilities && typeof data.capabilities === "object"
      ? (data.capabilities as Record<string, unknown>)
      : {};
  return JSON.stringify({
    ...envelope,
    data: {
      ...data,
      capabilities: {
        ...existingCaps,
        key: true,
        keyFormats,
      },
    },
  });
}

export interface ManagerCoordinatorOptions {
  sql?: SqlStorageLike | null;
  fetchImpl?: typeof globalThis.fetch;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  upstreamTimeoutMs?: number;
  playbackTimeoutMs?: number;
  otherTimeoutMs?: number;
  playbackSlotWaitMs?: number;
  maxRetryAttempts?: number;
  retryBudgetMs?: number;
  abandonedHoldMs?: number;
  l2Options?: L2CacheOptions;
  stateStore?: StateStore;
  workersHttp?: WorkersHttpClient;
  tcpConnect?: TcpConnectFn;
  tlsConnect?: TlsConnectFn;
  nativeEngine?: NativeEngineLike;
  catalogProbe?: CatalogProbe;
}

interface BridgeProbeSummary {
  ok: boolean;
  status: number;
  elapsedMs: number;
  ready: boolean;
  regions: string[];
  keyFormats: string[];
  clientCount: number;
  raw: unknown;
}

export class HiroManagerCoordinator {
  private readonly env: Partial<WorkerEnv>;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly playbackTimeoutMs: number;
  private readonly otherTimeoutMs: number;
  private readonly playbackSlotWaitMs: number;
  private readonly maxRetryAttempts: number;
  private readonly retryBudgetMs: number;
  private readonly abandonedHoldMs: number;

  readonly configStore: RuntimeConfigStore;
  readonly stateStore: StateStore;
  readonly relaySources: RelaySourceStore;
  readonly sourceMeta: SourceMetaStore;
  readonly l2: L2Cache;
  readonly eafp: EafpPoolTracker;
  readonly catalogProbe: CatalogProbe;
  readonly telemetry: TelemetryStore;
  readonly workersHttp: WorkersHttpClient;
  readonly nativeEngine: NativeEngineLike;

  private readonly globalSem: Semaphore;
  private readonly ipSemaphores = new Map<string, Semaphore>();
  private readonly ipMinute = new Map<string, number[]>();
  private readonly ipDay = new Map<string, number[]>();
  private readonly globalMinute: number[] = [];
  private readonly inflight = new Map<string, Promise<RelayResult>>();
  private lastSweepAt = 0;

  constructor(env: Partial<WorkerEnv> = {}, options: ManagerCoordinatorOptions = {}) {
    this.env = env || {};
    this.fetchImpl = options.fetchImpl ?? options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.now = options.now ?? (() => Date.now());
    this.playbackTimeoutMs = options.playbackTimeoutMs ?? options.upstreamTimeoutMs ?? DEFAULT_PLAYBACK_TIMEOUT_MS;
    this.otherTimeoutMs = options.otherTimeoutMs ?? options.upstreamTimeoutMs ?? DEFAULT_OTHER_TIMEOUT_MS;
    this.playbackSlotWaitMs = Math.max(0, options.playbackSlotWaitMs ?? DEFAULT_PLAYBACK_SLOT_WAIT_MS);
    this.maxRetryAttempts = Math.max(1, options.maxRetryAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS);
    this.retryBudgetMs = Math.max(1_000, options.retryBudgetMs ?? DEFAULT_RETRY_BUDGET_MS);
    this.abandonedHoldMs = options.abandonedHoldMs ?? DEFAULT_ABANDONED_HOLD_MS;

    const sql = options.sql ?? null;
    this.configStore = new RuntimeConfigStore(sql);
    this.stateStore = options.stateStore ?? new SqliteStateStore(sql);
    this.relaySources = new RelaySourceStore(sql);
    this.sourceMeta = new SourceMetaStore(sql);
    this.l2 = new L2Cache(sql, options.l2Options);
    this.eafp = new EafpPoolTracker();
    this.telemetry = new TelemetryStore(sql);

    this.workersHttp =
      options.workersHttp ??
      new WorkersHttpClient({
        fetchImpl: this.fetchImpl,
        tcpConnect: options.tcpConnect,
        tlsConnect: options.tlsConnect,
      });
    this.nativeEngine =
      options.nativeEngine ??
      new NativeWrapperEngine({
        http: this.workersHttp,
        stateStore: this.stateStore,
        now: this.now,
      });
    this.catalogProbe =
      options.catalogProbe ??
      new CatalogProbe({
        fetchImpl: this.fetchImpl,
        now: this.now,
        nativeTokenProvider: this.nativeEngine.getDeveloperToken
          ? (signal) => this.nativeEngine.getDeveloperToken!(signal)
          : undefined,
      });

    const effective = this.effectiveConfig();
    this.globalSem = new Semaphore(effective.limits.globalConcurrency, MAX_GLOBAL_WAITERS);
  }

  effectiveConfig(): EffectiveConfig {
    return resolveEffectiveConfig(this.env, this.configStore.load());
  }

  private syncLimits(effective: EffectiveConfig): void {
    this.globalSem.setMax(effective.limits.globalConcurrency);
    for (const sem of this.ipSemaphores.values()) {
      sem.setMax(effective.limits.ipConcurrency);
    }
  }

  async listUnifiedSources(eff: EffectiveConfig = this.effectiveConfig()): Promise<UnifiedSource[]> {
    const nativeAccounts = await this.nativeEngine.listAccounts();
    const panelRelays = this.relaySources.list();
    const sources: UnifiedSource[] = [];

    for (const acc of nativeAccounts) {
      sources.push({
        id: acc.id,
        kind: "native",
        name: acc.username || `DSID ${acc.dsid}`,
        username: acc.username || "",
        dsid: acc.dsid,
        storefront: acc.storefront,
        guid: acc.guid || "",
        hasAmpToken: Boolean(acc.hasAmpToken),
        subscription: acc.subscription || null,
        regions: [acc.region || "us"],
        enabled: this.sourceMeta.isEnabled(acc.id),
        isDefault: false,
      });
    }

    for (const r of panelRelays) {
      sources.push({
        id: r.id,
        kind: "relay",
        name: r.name,
        url: r.url,
        hasToken: Boolean(r.token),
        token: r.token,
        regions: [...r.regions],
        enabled: r.enabled,
        isDefault: false,
      });
    }

    let defId = eff.defaultSourceId;
    if (!defId || !sources.some((s) => s.id === defId && s.enabled)) {
      const firstEnabled = sources.find((s) => s.enabled);
      defId = firstEnabled ? firstEnabled.id : (sources[0]?.id || "");
    }
    const now = this.now();
    for (const s of sources) {
      s.isDefault = Boolean(defId && s.id === defId);
      s.weight = this.sourceMeta.getWeight(s.id);
      s.limits = this.sourceMeta.getLimits(s.id);
      s.health = this.eafp.getHealthView(s.id, now);
    }
    return sources;
  }

  private async buildOverviewPayload(range: TelemetryRange = "24h"): Promise<Record<string, unknown>> {
    this.sweepIfNeeded();
    const eff = this.effectiveConfig();
    const sources = await this.listUnifiedSources(eff);
    const now = this.now();
    const cache = this.l2.stats(now);
    pruneWindow(this.globalMinute, now - MINUTE_MS);
    const telemetry = this.telemetry.query(range, now);
    return {
      ok: true,
      routingStrategy: eff.routingStrategy,
      cacheEpoch: eff.cacheEpoch,
      output: eff.output,
      access: {
        allowedOrigins: eff.allowedOrigins,
        enforceOrigin: eff.enforceOrigin,
      },
      limits: eff.limits,
      overrides: {
        allowedOrigins: eff.stored.allowedOrigins,
        enforceOrigin: eff.stored.enforceOrigin,
        ipPerMinute: eff.stored.ipPerMinute,
        ipPerDay: eff.stored.ipPerDay,
        ipConcurrency: eff.stored.ipConcurrency,
        globalConcurrency: eff.stored.globalConcurrency,
        globalPerMinute: eff.stored.globalPerMinute,
      },
      metrics: {
        cache,
        activeGlobalInFlight: this.globalSem.active,
        globalMissLastMinute: this.globalMinute.length,
        activeClients24h: this.ipDay.size,
        inflightFlights: this.inflight.size,
      },
      telemetry,
      sources,
    };
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/relay") return this.handleRelay(request);
    if (path === "/meta") return this.handleEdgeMeta();
    if (path === "/metrics/edge") return this.handleEdgeMetricsBatch(request);
    if (path.startsWith("/admin/")) return this.handleAdmin(request, path);
    return jsonReply(404, { code: 404, msg: "Not found" });
  }

  private async handleEdgeMetricsBatch(request: Request): Promise<Response> {
    if (request.method.toUpperCase() !== "POST") {
      return jsonReply(405, { ok: false, msg: "Method not allowed" });
    }
    try {
      const body = (await request.json()) as { items?: EdgeHitBatchItem[] };
      if (Array.isArray(body?.items)) {
        this.telemetry.recordEdgeBatch(body.items, this.now());
      }
      return jsonReply(200, { ok: true });
    } catch {
      return jsonReply(400, { ok: false, msg: "Invalid metrics batch" });
    }
  }

  private handleEdgeMeta(): Response {
    const eff = this.effectiveConfig();
    return jsonReply(200, {
      cacheEpoch: eff.cacheEpoch,
      allowedOrigins: eff.allowedOrigins,
      enforceOrigin: eff.enforceOrigin,
      output: eff.output,
    });
  }

  private async handleRelay(request: Request): Promise<Response> {
    let payload: Record<string, unknown>;
    try {
      payload = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonReply(400, { code: 400, msg: "Invalid relay request" });
    }

    const upstreamPath = String(payload?.upstreamPath || "");
    const routeKind = String(payload?.routeKind || "") as WrapperRouteKind;
    const flightKey = String(payload?.flightKey || "");
    const targetKeyFormat = String(payload?.targetKeyFormat || "");
    const region = String(payload?.region || "");
    const instance = String(payload?.instance || "");
    const clientKey = String(payload?.clientKey || "unknown");
    const quotaExempt = Boolean(payload?.quotaExempt);

    if (!upstreamPath || !flightKey) {
      return jsonReply(400, { code: 400, msg: "Missing relay target" });
    }

    const eff = this.effectiveConfig();
    this.syncLimits(eff);
    this.sweepIfNeeded();

    const isKeyRoute = routeKind === "key" || routeKind === "prefetch-key";
    let resolvedKeyFormat: KeyFormat = "aes128cbc";
    if (isKeyRoute) {
      const fmtCheck = resolveTargetKeyFormat(targetKeyFormat, eff.stored);
      if (!fmtCheck.ok) {
        return jsonReply(fmtCheck.status, { code: fmtCheck.status, msg: fmtCheck.msg });
      }
      resolvedKeyFormat = fmtCheck.format;
    }

    const scopedFlightKey = `e${eff.cacheEpoch}:${flightKey}`;

    const l2Hit = this.l2.get(scopedFlightKey, this.now());
    if (l2Hit) {
      this.telemetry.recordEvent({ nowMs: this.now(), routeKind, kind: "do-hit" });
      const baseRes: RelayResult = {
        status: l2Hit.status,
        contentType: l2Hit.contentType,
        bodyText: l2Hit.bodyText,
        extraHeaders: {
          "x-relay-cache": "DO-HIT",
          "x-relay-l2-remaining": String(l2Hit.remainingSec),
          ...(l2Hit.keyFormat ? { "x-relay-key-format": l2Hit.keyFormat } : {}),
        },
      };
      return buildRelayResponse(isKeyRoute ? renderKeyResultForFormat(baseRes, resolvedKeyFormat) : baseRes);
    }

    const existingFlight = this.inflight.get(scopedFlightKey);
    if (existingFlight) {
      this.telemetry.recordEvent({ nowMs: this.now(), routeKind, kind: "coalesced" });
      const canonical = await existingFlight;
      return buildRelayResponse(isKeyRoute ? renderKeyResultForFormat(canonical, resolvedKeyFormat) : canonical);
    }

    const sources = await this.listUnifiedSources(eff);
    const hasEligible = instance
      ? sources.some((s) => s.enabled && s.id === instance)
      : sources.some((s) => s.enabled);
    if (!hasEligible && routeKind !== "status") {
      return jsonReply(503, { code: 503, msg: "No enabled native account or wrapper bridge available" });
    }

    // Re-check L2 & in-flight after async source listing so simultaneous arrivals coalesce before spending quota.
    const l2AfterList = this.l2.get(scopedFlightKey, this.now());
    if (l2AfterList) {
      this.telemetry.recordEvent({ nowMs: this.now(), routeKind, kind: "do-hit" });
      const baseRes: RelayResult = {
        status: l2AfterList.status,
        contentType: l2AfterList.contentType,
        bodyText: l2AfterList.bodyText,
        extraHeaders: {
          "x-relay-cache": "DO-HIT",
          "x-relay-l2-remaining": String(l2AfterList.remainingSec),
          ...(l2AfterList.keyFormat ? { "x-relay-key-format": l2AfterList.keyFormat } : {}),
        },
      };
      return buildRelayResponse(isKeyRoute ? renderKeyResultForFormat(baseRes, resolvedKeyFormat) : baseRes);
    }
    const flightAfterList = this.inflight.get(scopedFlightKey);
    if (flightAfterList) {
      this.telemetry.recordEvent({ nowMs: this.now(), routeKind, kind: "coalesced" });
      const canonical = await flightAfterList;
      return buildRelayResponse(isKeyRoute ? renderKeyResultForFormat(canonical, resolvedKeyFormat) : canonical);
    }

    let releaseIP: ReleaseFn | null = null;
    if (!quotaExempt) {
      let ipSem = this.ipSemaphores.get(clientKey);
      if (!ipSem) {
        ipSem = new Semaphore(eff.limits.ipConcurrency, MAX_IP_WAITERS);
        this.ipSemaphores.set(clientKey, ipSem);
      }
      releaseIP = await ipSem.acquire();
      if (!releaseIP) {
        return jsonReply(
          429,
          { code: 429, msg: "Too many concurrent requests from this client" },
          { "retry-after": "2" },
        );
      }
    }

    try {
      const coalesced = this.inflight.get(scopedFlightKey);
      if (coalesced) {
        this.telemetry.recordEvent({ nowMs: this.now(), routeKind, kind: "coalesced" });
        const canonical = await coalesced;
        return buildRelayResponse(isKeyRoute ? renderKeyResultForFormat(canonical, resolvedKeyFormat) : canonical);
      }

      const releaseGlobal = await this.globalSem.acquire();
      if (!releaseGlobal) {
        return jsonReply(
          429,
          { code: 429, msg: "Wrapper relay is saturated; retry shortly" },
          { "retry-after": "2" },
        );
      }
      const coalescedAfterGlobal = this.inflight.get(scopedFlightKey);
      if (coalescedAfterGlobal) {
        releaseGlobal(0);
        this.telemetry.recordEvent({ nowMs: this.now(), routeKind, kind: "coalesced" });
        const canonical = await coalescedAfterGlobal;
        return buildRelayResponse(isKeyRoute ? renderKeyResultForFormat(canonical, resolvedKeyFormat) : canonical);
      }

      if (!quotaExempt) {
        const retryIP = this.checkAndRecordIPQuota(clientKey, eff.limits);
        if (retryIP > 0) {
          releaseGlobal(0);
          return jsonReply(
            429,
            { code: 429, msg: "Rate limit exceeded for this client; retry shortly" },
            { "retry-after": String(retryIP) },
          );
        }
        const retryGlobal = this.checkAndRecordGlobalQuota(eff.limits);
        if (retryGlobal > 0) {
          releaseGlobal(0);
          return jsonReply(
            429,
            { code: 429, msg: "Wrapper relay is busy; retry shortly" },
            { "retry-after": String(retryGlobal) },
          );
        }
      }

      const flight = this.executePoolRequest(
        sources,
        eff,
        upstreamPath,
        routeKind,
        scopedFlightKey,
        releaseGlobal,
        { region, instance },
      );
      this.inflight.set(scopedFlightKey, flight);
      try {
        const canonical = await flight;
        return buildRelayResponse(isKeyRoute ? renderKeyResultForFormat(canonical, resolvedKeyFormat) : canonical);
      } finally {
        if (this.inflight.get(scopedFlightKey) === flight) {
          this.inflight.delete(scopedFlightKey);
        }
      }
    } finally {
      if (releaseIP) {
        releaseIP(0);
        const sem = this.ipSemaphores.get(clientKey);
        if (sem && !sem.busy) this.ipSemaphores.delete(clientKey);
      }
    }
  }

  private async executePoolRequest(
    allSources: UnifiedSource[],
    eff: EffectiveConfig,
    upstreamPath: string,
    routeKind: WrapperRouteKind,
    scopedFlightKey: string,
    releaseGlobal: ReleaseFn,
    opts: { region?: string; instance?: string; skipL2Write?: boolean } = {},
  ): Promise<RelayResult> {
    let holdMs = 0;
    const reqStartMs = this.now();
    try {
      if (routeKind === "status") {
        const res = await this.executeAggregatedStatus(allSources, eff);
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: res.status === 200 ? "origin-ok" : "origin-err",
          latencyMs: this.now() - reqStartMs,
        });
        if (!opts.skipL2Write) this.maybeCacheL2(scopedFlightKey, routeKind, res);
        return res;
      }

      const targetRegion = (opts.region || "").trim().toLowerCase();
      const targetInstance = (opts.instance || "").trim();
      const resourceKey = extractResourceKey(routeKind, upstreamPath);
      const affinityKey = extractAffinityKey(routeKind, upstreamPath);
      let adamId = "";
      let hasExplicitLanguage = false;
      try {
        const parsedUp = new URL(`https://res.internal${upstreamPath}`);
        adamId = (parsedUp.searchParams.get("adamId") || "").trim();
        if (routeKind === "lyrics") {
          hasExplicitLanguage = Boolean(parsedUp.searchParams.get("language"));
        }
      } catch {
        adamId = "";
        hasExplicitLanguage = false;
      }

      const tried = new Set<string>();
      let preferPrimary = false;
      let catalogProbed = false;
      let allowedRegions: ReadonlySet<string> | null = null;
      let attempts = 0;
      let lastRes: RelayResult | null = null;
      let lastPrimaryRes: RelayResult | null = null;
      const retryDeadline = reqStartMs + this.retryBudgetMs;

      let waitedForPlaybackSlot = false;

      for (;;) {
        if (attempts >= this.maxRetryAttempts) break;
        const loopNow = this.now();
        if (attempts > 0 && loopNow >= retryDeadline) break;

        let pick = this.eafp.pickNextCandidate(allSources, {
          strategy: eff.routingStrategy,
          routeKind,
          resourceKey,
          affinityKey,
          allowedRegions,
          region: targetRegion,
          instance: targetInstance,
          hasExplicitLanguage,
          preferPrimary,
          tried,
          now: loopNow,
        });
        if (!pick && !waitedForPlaybackSlot && this.playbackSlotWaitMs > 0) {
          const busyIds = this.eafp.playbackBusySourceIds(
            allSources,
            tried,
            loopNow,
            routeKind,
            targetInstance,
            allowedRegions,
          );
          if (busyIds.length > 0) {
            waitedForPlaybackSlot = true;
            const waitMs = Math.min(this.playbackSlotWaitMs, Math.max(0, retryDeadline - loopNow));
            if (waitMs > 0 && (await this.eafp.waitForPlaybackSlot(busyIds, waitMs))) {
              pick = this.eafp.pickNextCandidate(allSources, {
                strategy: eff.routingStrategy,
                routeKind,
                resourceKey,
                affinityKey,
                allowedRegions,
                region: targetRegion,
                instance: targetInstance,
                hasExplicitLanguage,
                preferPrimary,
                tried,
                now: this.now(),
              });
            }
          }
        }
        if (!pick) break;

        const { source, isPeer } = pick;
        tried.add(source.id);
        attempts++;

        const t0 = this.now();
        const baseTimeoutMs = isPlaybackRouteKind(routeKind) ? this.playbackTimeoutMs : this.otherTimeoutMs;
        const attemptTimeoutMs =
          attempts === 1 ? baseTimeoutMs : Math.max(1_000, Math.min(baseTimeoutMs, retryDeadline - t0));
        this.eafp.beginAttempt(source.id, t0, routeKind);
        let res: RelayResult;
        try {
          res =
            source.kind === "native"
              ? await this.callNativeSource(source, upstreamPath, routeKind, attemptTimeoutMs)
              : await this.callRelaySource(source, upstreamPath, routeKind, attemptTimeoutMs);
        } catch (err) {
          res = {
            status: 502,
            contentType: "application/json; charset=utf-8",
            bodyText: JSON.stringify({
              code: 502,
              msg: err instanceof Error ? err.message : "Wrapper execution error",
            }),
            extraHeaders: {
              "x-relay-cache": "MISS",
              "x-relay-source": `${source.kind}:${source.id}`,
            },
          };
        } finally {
          this.eafp.endAttempt(source.id, routeKind);
        }

        const nowAfter = this.now();
        const latencyMs = Math.max(0, nowAfter - t0);
        const outcome = classifyRelayOutcome(res, source.kind);
        if (outcome.shouldHoldGlobalSlot) {
          holdMs = this.abandonedHoldMs;
        }

        this.eafp.recordOutcome(source, outcome, {
          routeKind,
          resourceKey,
          affinityKey,
          targetRegion,
          isPeer,
          latencyMs,
          now: nowAfter,
        });
        this.telemetry.recordSourceOutcome({
          sourceId: source.id,
          ok: outcome.kind === "success",
          failoverRescue: attempts > 1,
          latencyMs,
          nowMs: nowAfter,
        });

        res.extraHeaders["x-relay-attempts"] = String(attempts);
        if (attempts > 1) {
          res.extraHeaders["x-relay-failover"] = "1";
        }

        lastRes = res;
        if (!isPeer) lastPrimaryRes = res;

        if (outcome.kind === "success" || outcome.kind === "client-error") {
          this.telemetry.recordEvent({
            nowMs: nowAfter,
            routeKind,
            kind: outcome.kind === "success" ? "origin-ok" : "origin-err",
            failover: attempts > 1,
            latencyMs: nowAfter - reqStartMs,
          });
          if (!opts.skipL2Write) this.maybeCacheL2(scopedFlightKey, routeKind, res);
          return res;
        }
        if (outcome.kind === "not-found") {
          if (isPeer) {
            preferPrimary = true;
          }
          if (
            !catalogProbed &&
            !targetInstance &&
            !(isPeer && targetRegion) &&
            (routeKind === "m3u8" || routeKind === "lyrics") &&
            adamId &&
            adamId !== "0" &&
            attempts < this.maxRetryAttempts &&
            nowAfter < retryDeadline
          ) {
            const untriedEnabled = allSources.filter((s) => s.enabled && !tried.has(s.id));
            const untriedRegions = [...new Set(untriedEnabled.flatMap((s) => s.regions))];
            const allEnabledRegions = [
              ...new Set(allSources.filter((s) => s.enabled).flatMap((s) => s.regions)),
            ];
            if (
              untriedEnabled.length > 0 &&
              untriedRegions.length > 0 &&
              (routeKind === "lyrics" || allEnabledRegions.length > 1)
            ) {
              catalogProbed = true;
              const probeTimeoutMs = Math.max(500, Math.min(4_000, retryDeadline - nowAfter));
              const probe = await this.catalogProbe.probeMatchingRegions({
                adamId,
                regions: untriedRegions,
                needLyrics: routeKind === "lyrics",
                timeoutMs: probeTimeoutMs,
              });
              if (probe.ok) {
                allowedRegions = probe.matchedRegions;
              }
            }
          }
        }
      }

      // If no candidate could run because remaining eligible sources hit their per-source limits, return 429!
      const throttledRetry = this.eafp.minThrottleRetryAfter(
        allSources,
        tried,
        this.now(),
        targetInstance,
        routeKind,
      );
      if (!lastRes && throttledRetry > 0) {
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: "origin-err",
          latencyMs: this.now() - reqStartMs,
        });
        return {
          status: 429,
          contentType: "application/json; charset=utf-8",
          bodyText: JSON.stringify({ code: 429, msg: "Per-source rate limit reached; retry shortly" }),
          extraHeaders: {
            "x-relay-cache": "MISS",
            "retry-after": String(throttledRetry),
          },
        };
      }

      const finalRes = lastPrimaryRes ?? lastRes;
      if (finalRes) {
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: "origin-err",
          failover: attempts > 1,
          latencyMs: this.now() - reqStartMs,
        });
        if (!opts.skipL2Write) this.maybeCacheL2(scopedFlightKey, routeKind, finalRes);
        return finalRes;
      }
      return {
        status: 503,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({ code: 503, msg: "No enabled source available" }),
        extraHeaders: { "x-relay-cache": "MISS" },
      };
    } catch (err) {
      holdMs = this.abandonedHoldMs;
      return {
        status: 502,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({
          code: 502,
          msg: err instanceof Error ? err.message : "Wrapper execution error",
        }),
        extraHeaders: { "x-relay-cache": "MISS" },
      };
    } finally {
      releaseGlobal(holdMs);
    }
  }

  private maybeCacheL2(scopedFlightKey: string, routeKind: WrapperRouteKind, res: RelayResult): void {
    const { doTTL } = cacheTTLsForKind(routeKind, res.status, res.bodyText);
    if (doTTL > 0) {
      const keyFormat = res.extraHeaders["x-relay-key-format"] || "";
      this.l2.set(
        scopedFlightKey,
        {
          status: res.status,
          contentType: res.contentType,
          bodyText: res.bodyText,
          keyFormat,
        },
        doTTL,
        this.now(),
      );
      res.extraHeaders["x-relay-l2-remaining"] = String(doTTL);
    }
  }

  private async executeAggregatedStatus(allSources: UnifiedSource[], eff: EffectiveConfig): Promise<RelayResult> {
    const enabled = allSources.filter((s) => s.enabled);
    const keyFormats = eff.output.keyFormats;

    if (enabled.length === 1 && enabled[0]!.kind === "relay") {
      const single = await this.callRelaySource(enabled[0]!, "/status", "status");
      if (single.status === 200) {
        single.bodyText = overrideStatusCapabilities(single.bodyText, keyFormats);
      }
      return single;
    }

    if (enabled.length === 0) {
      return {
        status: 200,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({
          code: 0,
          msg: "SUCCESS",
          data: {
            ready: false,
            status: false,
            clientCount: 0,
            degraded: 0,
            regions: [],
            name: "hiro-manager",
            capabilities: { key: true, keyFormats },
          },
        }),
        extraHeaders: { "x-relay-cache": "MISS", "x-relay-source": "pool" },
      };
    }

    const regionSet = new Set<string>();
    let readyCount = 0;
    let degradedCount = 0;
    const now = this.now();

    for (const s of enabled) {
      if (s.kind === "native") {
        if (this.eafp.isDegraded(s.id, now)) {
          degradedCount += 1;
        } else {
          readyCount += 1;
        }
        for (const r of s.regions) regionSet.add(r);
      }
    }

    const relayBridges = enabled.filter((s) => s.kind === "relay");
    if (relayBridges.length > 0) {
      const probes = await Promise.all(
        relayBridges.map(async (bridge) => {
          if (bridge.regions.length > 0) {
            const degraded = this.eafp.isDegraded(bridge.id, now);
            return { ok: !degraded, regions: bridge.regions, count: 1 };
          }
          const probed = await this.probeRelayBridge(bridge);
          return {
            ok: probed.ok,
            regions: probed.regions,
            count: probed.clientCount || 1,
          };
        }),
      );
      for (const p of probes) {
        if (p.ok) {
          readyCount += p.count;
          for (const r of p.regions) regionSet.add(r);
        } else {
          degradedCount += 1;
          for (const r of p.regions) regionSet.add(r);
        }
      }
    }

    return {
      status: 200,
      contentType: "application/json; charset=utf-8",
      bodyText: JSON.stringify({
        code: 0,
        msg: "SUCCESS",
        data: {
          ready: readyCount > 0,
          status: readyCount > 0,
          clientCount: readyCount,
          degraded: degradedCount,
          regions: [...regionSet],
          name: "hiro-manager",
          capabilities: { key: true, keyFormats },
        },
      }),
      extraHeaders: { "x-relay-cache": "MISS", "x-relay-source": "pool" },
    };
  }

  private async callNativeSource(
    source: UnifiedSource,
    upstreamPath: string,
    routeKind: WrapperRouteKind,
    timeoutMs: number = isPlaybackRouteKind(routeKind) ? this.playbackTimeoutMs : this.otherTimeoutMs,
  ): Promise<RelayResult> {
    const controller = new AbortController();
    let timer: (ReturnType<typeof setTimeout> & { unref?: () => void }) | null = null;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        const err = new Error("Native wrapper timed out");
        err.name = "AbortError";
        reject(err);
      }, timeoutMs) as ReturnType<typeof setTimeout> & { unref?: () => void };
      timer.unref?.();
    });

    try {
      const res = await Promise.race([
        this.nativeEngine.executeWrapperRequest(routeKind, upstreamPath, source.id, controller.signal),
        timeoutPromise,
      ]);
      const extraHeaders: Record<string, string> = {
        "x-relay-cache": "MISS",
        "x-relay-source": `native:${source.id}`,
      };
      if (res.keyFormat) extraHeaders["x-relay-key-format"] = res.keyFormat;
      return {
        status: res.status,
        contentType: res.contentType,
        bodyText: res.bodyText,
        extraHeaders,
      };
    } catch (error) {
      const isTimeout = (error instanceof Error && error.name === "AbortError") || controller.signal.aborted;
      return {
        status: isTimeout ? 504 : 502,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({
          code: isTimeout ? 504 : 502,
          msg: isTimeout
            ? "Native wrapper timed out"
            : error instanceof Error
              ? error.message
              : "Native wrapper unavailable",
        }),
        extraHeaders: {
          "x-relay-cache": "MISS",
          "x-relay-source": `native:${source.id}`,
        },
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async callRelaySource(
    source: UnifiedSource,
    upstreamPath: string,
    routeKind: WrapperRouteKind,
    timeoutMs: number = isPlaybackRouteKind(routeKind) ? this.playbackTimeoutMs : this.otherTimeoutMs,
  ): Promise<RelayResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs) as ReturnType<typeof setTimeout> & {
      unref?: () => void;
    };
    timer.unref?.();

    try {
      const headers: Record<string, string> = { accept: "application/json" };
      if (source.token) headers.authorization = `Bearer ${source.token}`;
      const res = await this.fetchImpl(`${source.url}${upstreamPath}`, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      let status = res.status;
      let bodyText = await res.text();
      const contentType = res.headers.get("content-type") || "application/json; charset=utf-8";
      const extraHeaders: Record<string, string> = {
        "x-relay-cache": "MISS",
        "x-relay-source": `relay:${source.id}`,
      };
      const retryAfter = res.headers.get("retry-after");
      if (retryAfter) extraHeaders["retry-after"] = retryAfter;

      if (routeKind === "key" || routeKind === "prefetch-key") {
        const compacted = compactKeyResponse(status, bodyText);
        status = compacted.status;
        bodyText = compacted.bodyText;
        if (compacted.format) extraHeaders["x-relay-key-format"] = compacted.format;
      }

      return { status, contentType, bodyText, extraHeaders };
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === "AbortError";
      return {
        status: isTimeout ? 504 : 502,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({
          code: isTimeout ? 504 : 502,
          msg: isTimeout ? "Upstream wrapper timed out" : "Upstream wrapper unavailable",
        }),
        extraHeaders: {
          "x-relay-cache": "MISS",
          "x-relay-source": `relay:${source.id}`,
        },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async probeRelayBridge(bridge: UnifiedSource): Promise<BridgeProbeSummary> {
    const t0 = this.now();
    const res = await this.callRelaySource(bridge, "/status", "status");
    const elapsedMs = Math.max(0, this.now() - t0);
    const parsed = safeParseJson(res.bodyText) as Record<string, unknown> | null;
    const data =
      parsed && typeof parsed === "object" && parsed.code === 0 && parsed.data && typeof parsed.data === "object"
        ? (parsed.data as Record<string, unknown>)
        : null;
    const regions = normalizeRegionsList(data?.regions || []);
    const caps = data?.capabilities as { keyFormats?: unknown } | undefined;
    const keyFormats = Array.isArray(caps?.keyFormats) ? caps.keyFormats.map(String) : [];
    const clientCount =
      typeof data?.clientCount === "number" ? data.clientCount : regions.length > 0 ? 1 : 0;
    return {
      ok: res.status === 200 && Boolean(data),
      status: res.status,
      elapsedMs,
      ready: Boolean(data?.ready ?? data?.status ?? regions.length > 0),
      regions,
      keyFormats,
      clientCount,
      raw: parsed,
    };
  }

  private async handleAdmin(request: Request, path: string): Promise<Response> {
    const method = request.method.toUpperCase();
    const readJson = async (): Promise<Record<string, unknown>> => {
      try {
        const parsed = await request.json();
        return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    };

    if (path === "/admin/overview" && method === "GET") {
      const rangeRaw = new URL(request.url).searchParams.get("range") || "24h";
      const range: TelemetryRange = rangeRaw === "1h" || rangeRaw === "7d" ? rangeRaw : "24h";
      return jsonReply(200, await this.buildOverviewPayload(range));
    }

    if (path === "/admin/metrics" && method === "GET") {
      this.sweepIfNeeded();
      const rangeRaw = new URL(request.url).searchParams.get("range") || "24h";
      const range: TelemetryRange = rangeRaw === "1h" || rangeRaw === "7d" ? rangeRaw : "24h";
      return jsonReply(200, { ok: true, telemetry: this.telemetry.query(range, this.now()) });
    }

    if (path === "/admin/config" && (method === "PUT" || method === "POST")) {
      const body = await readJson();
      const prev = this.configStore.load();
      const allowedKeys: Array<keyof StoredRuntimeConfig> = [
        "routingStrategy",
        "defaultSourceId",
        "outputAes128Cbc",
        "outputX86Whitebox",
        "defaultKeyFormat",
        "allowedOrigins",
        "enforceOrigin",
        "ipPerMinute",
        "ipPerDay",
        "ipConcurrency",
        "globalConcurrency",
        "globalPerMinute",
      ];
      const patch: Partial<Record<keyof StoredRuntimeConfig, unknown>> = {};
      for (const k of allowedKeys) {
        if (k in body) patch[k] = body[k];
      }
      const nextPreview = { ...prev, ...patch };
      const cacheSensitiveChanged =
        nextPreview.defaultSourceId !== prev.defaultSourceId ||
        nextPreview.outputAes128Cbc !== prev.outputAes128Cbc ||
        nextPreview.outputX86Whitebox !== prev.outputX86Whitebox ||
        nextPreview.defaultKeyFormat !== prev.defaultKeyFormat;
      if (cacheSensitiveChanged) patch.cacheEpoch = prev.cacheEpoch + 1;

      this.configStore.save(patch);
      const eff = this.effectiveConfig();
      this.syncLimits(eff);
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, {
        ok: true,
        routingStrategy: eff.routingStrategy,
        output: eff.output,
        cacheEpoch: eff.cacheEpoch,
        cacheInvalidated: cacheSensitiveChanged,
        overview,
      });
    }

    if (path === "/admin/cache/purge" && method === "POST") {
      const deleted = this.l2.clear();
      const next = this.configStore.bumpCacheEpoch();
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, deletedEntries: deleted, cacheEpoch: next.cacheEpoch, overview });
    }

    if (path === "/admin/sources/default" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      if (!id) return jsonReply(400, { ok: false, msg: "Missing source id" });
      const sources = await this.listUnifiedSources();
      const target = sources.find((s) => s.id === id);
      if (!target) return jsonReply(404, { ok: false, msg: "Source not found" });
      if (target.kind === "native") await this.nativeEngine.setDefaultAccount(id);
      this.configStore.save({ defaultSourceId: id, cacheEpoch: this.configStore.load().cacheEpoch + 1 });
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, defaultSourceId: id, overview });
    }

    if (path === "/admin/sources/toggle" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      const enabled = Boolean(body.enabled);
      if (!id) return jsonReply(400, { ok: false, msg: "Missing source id" });

      if (this.relaySources.get(id)) {
        this.relaySources.setEnabled(id, enabled);
      } else {
        this.sourceMeta.setEnabled(id, enabled);
      }
      if (enabled) this.eafp.resetSource(id);
      this.configStore.bumpCacheEpoch();
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, id, enabled, overview });
    }

    if (path === "/admin/sources/reset-health" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      if (id) {
        const sources = await this.listUnifiedSources();
        const target = sources.find((s) => s.id === id);
        this.eafp.resetSource(id, target?.regions);
      } else {
        this.eafp.resetSource();
      }
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, id: id || null, overview });
    }

    if (path === "/admin/sources/limits" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      if (!id) return jsonReply(400, { ok: false, msg: "Missing source id" });
      const sources = await this.listUnifiedSources();
      if (!sources.some((s) => s.id === id)) {
        return jsonReply(404, { ok: false, msg: "Source not found" });
      }
      const saved = this.sourceMeta.setLimits(id, {
        ...("weight" in body ? { weight: body.weight } : {}),
        ...("maxPerMinute" in body ? { maxPerMinute: body.maxPerMinute } : {}),
        ...("maxConcurrency" in body ? { maxConcurrency: body.maxConcurrency } : {}),
        ...("maxPlaybackConcurrency" in body ? { maxPlaybackConcurrency: body.maxPlaybackConcurrency } : {}),
      });
      if ("weight" in body) {
        this.eafp.resetWeights();
      }
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, {
        ok: true,
        id,
        weight: saved.weight,
        limits: {
          maxPerMinute: saved.maxPerMinute,
          maxConcurrency: saved.maxConcurrency,
          maxPlaybackConcurrency: saved.maxPlaybackConcurrency,
        },
        overview,
      });
    }

    if (path === "/admin/sources/weight" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      if (!id) return jsonReply(400, { ok: false, msg: "Missing source id" });
      const sources = await this.listUnifiedSources();
      if (!sources.some((s) => s.id === id)) {
        return jsonReply(404, { ok: false, msg: "Source not found" });
      }
      const weight = this.sourceMeta.setWeight(id, body.weight);
      this.eafp.resetWeights();
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, id, weight, overview });
    }

    if (path === "/admin/relays/save" && method === "POST") {
      const body = await readJson();
      try {
        const regions = normalizeRegionsList(body.regions);
        const saved = this.relaySources.upsert({
          id: body.id ? String(body.id).trim() : "",
          name: String(body.name || ""),
          url: String(body.url || ""),
          token: "token" in body ? String(body.token ?? "") : undefined,
          regions,
          enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
        });
        this.eafp.resetSource(saved.id);
        let probe: BridgeProbeSummary | null = null;
        if (regions.length === 0 && body.autoProbe !== false) {
          probe = await this.probeRelayBridge({
            id: saved.id,
            kind: "relay",
            name: saved.name,
            url: saved.url,
            token: saved.token,
            regions: saved.regions,
            enabled: saved.enabled,
            isDefault: false,
          });
          if (probe.ok && probe.regions.length > 0) {
            this.relaySources.setRegions(saved.id, probe.regions);
            saved.regions = probe.regions;
          }
        }
        if (body.setDefault) {
          this.configStore.save({ defaultSourceId: saved.id, cacheEpoch: this.configStore.load().cacheEpoch + 1 });
        } else {
          this.configStore.bumpCacheEpoch();
        }
        const overview = await this.buildOverviewPayload();
        return jsonReply(200, { ok: true, relay: saved, probe, overview });
      } catch (err) {
        return jsonReply(400, { ok: false, msg: err instanceof Error ? err.message : String(err) });
      }
    }

    if (path === "/admin/relays/probe" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      const sources = await this.listUnifiedSources();
      const bridge = sources.find((s) => s.id === id && s.kind === "relay");
      if (!bridge) return jsonReply(404, { ok: false, msg: "Relay bridge not found" });
      const probe = await this.probeRelayBridge(bridge);
      if (probe.ok) {
        this.eafp.resetSource(bridge.id);
        if (probe.regions.length > 0) {
          this.relaySources.setRegions(bridge.id, probe.regions);
        }
      }
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: probe.ok, probe, overview });
    }

    if (path === "/admin/relays/delete" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      if (!id) {
        return jsonReply(400, { ok: false, msg: "Missing relay id" });
      }
      this.relaySources.delete(id);
      this.sourceMeta.delete(id);
      this.eafp.resetSource(id);
      this.telemetry.deleteSource(id);
      const cfg = this.configStore.load();
      if (cfg.defaultSourceId === id) {
        this.configStore.save({ defaultSourceId: "", cacheEpoch: cfg.cacheEpoch + 1 });
      } else {
        this.configStore.bumpCacheEpoch();
      }
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, overview });
    }

    if (path === "/admin/probe" && method === "POST") {
      const body = await readJson();
      const endpoint = String(body.endpoint || "/status").trim();
      const query = new URLSearchParams();
      for (const k of ["adamId", "uri", "format", "instance", "region", "language", "script"] as const) {
        if (body[k]) query.set(k, String(body[k]).trim());
      }
      if (body.syllable !== undefined && body.syllable !== "") query.set("syllable", String(body.syllable));

      const eff = this.effectiveConfig();
      const qs = query.toString();
      const targetUrl = new URL(
        `https://probe.internal${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}${qs ? `?${qs}` : ""}`,
      );
      const route = parseWrapperRoute(targetUrl, eff.output);
      if (!route.ok) return jsonReply(route.status, { ok: false, status: route.status, msg: route.msg });

      const isKeyRoute = route.kind === "key" || route.kind === "prefetch-key";
      const bypassCache = Boolean(body.bypassCache);
      const scopedKey = `e${eff.cacheEpoch}:${route.cacheKey}`;
      const t0 = this.now();

      if (!bypassCache && !route.instance) {
        const hit = this.l2.get(scopedKey, t0);
        if (hit) {
          const base: RelayResult = {
            status: hit.status,
            contentType: hit.contentType,
            bodyText: hit.bodyText,
            extraHeaders: { "x-relay-cache": "DO-HIT" },
          };
          const rendered = isKeyRoute
            ? renderKeyResultForFormat(base, route.targetKeyFormat ?? "aes128cbc")
            : base;
          return jsonReply(200, {
            ok: rendered.status >= 200 && rendered.status < 300,
            cache: "DO-HIT",
            source: "L2-cache",
            keyFormat: rendered.extraHeaders["x-relay-key-format"] || "",
            failover: false,
            attempts: 0,
            status: rendered.status,
            bytes: rendered.bodyText.length,
            elapsedMs: Math.max(0, this.now() - t0),
            body: safeParseJson(rendered.bodyText),
          });
        }
      }

      const sources = await this.listUnifiedSources(eff);
      const release = await this.globalSem.acquire();
      if (!release) return jsonReply(429, { ok: false, msg: "Pool busy" });

      const canonical = await this.executePoolRequest(
        sources,
        eff,
        route.upstreamPath,
        route.kind,
        scopedKey,
        release,
        { region: route.region, instance: route.instance, skipL2Write: bypassCache },
      );
      const finalRes = isKeyRoute
        ? renderKeyResultForFormat(canonical, route.targetKeyFormat ?? "aes128cbc")
        : canonical;
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, {
        ok: finalRes.status >= 200 && finalRes.status < 300,
        cache: finalRes.extraHeaders["x-relay-cache"] || "MISS",
        source: finalRes.extraHeaders["x-relay-source"] || "",
        keyFormat: finalRes.extraHeaders["x-relay-key-format"] || "",
        failover: finalRes.extraHeaders["x-relay-failover"] === "1",
        attempts: Number(finalRes.extraHeaders["x-relay-attempts"] || 1),
        status: finalRes.status,
        bytes: finalRes.bodyText.length,
        elapsedMs: Math.max(0, this.now() - t0),
        body: safeParseJson(finalRes.bodyText),
        overview,
      });
    }

    if (path === "/admin/accounts" && method === "GET") {
      return jsonReply(200, { ok: true, accounts: await this.nativeEngine.listAccounts() });
    }

    if (path === "/admin/accounts/login" && method === "POST") {
      const body = await readJson();
      const result = await this.nativeEngine.loginAccount(body as NativeLoginInput);
      if (result.ok && result.account) {
        this.sourceMeta.setEnabled(result.account.id, true);
        this.eafp.resetSource(result.account.id);
        if (body.setDefault) {
          this.configStore.save({
            defaultSourceId: result.account.id,
            cacheEpoch: this.configStore.load().cacheEpoch + 1,
          });
        } else {
          this.configStore.bumpCacheEpoch();
        }
        return jsonReply(result.status || 200, { ...result, overview: await this.buildOverviewPayload() });
      }
      return jsonReply(result.status || 200, result);
    }

    if (path === "/admin/accounts/import" && method === "POST") {
      const body = await readJson();
      const result = await this.nativeEngine.importAccount(body as NativeImportInput);
      if (result.ok && result.account) {
        this.sourceMeta.setEnabled(result.account.id, true);
        this.eafp.resetSource(result.account.id);
        if (body.setDefault) {
          this.configStore.save({
            defaultSourceId: result.account.id,
            cacheEpoch: this.configStore.load().cacheEpoch + 1,
          });
        } else {
          this.configStore.bumpCacheEpoch();
        }
        return jsonReply(result.status || 200, { ...result, overview: await this.buildOverviewPayload() });
      }
      return jsonReply(result.status || 200, result);
    }

    if (path === "/admin/accounts/delete" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      if (!id) return jsonReply(400, { ok: false, msg: "Missing account id" });
      try {
        await this.nativeEngine.removeAccount(id);
        this.sourceMeta.delete(id);
        this.eafp.resetSource(id);
        this.telemetry.deleteSource(id);
        const cfg = this.configStore.load();
        if (cfg.defaultSourceId === id) {
          this.configStore.save({ defaultSourceId: "", cacheEpoch: cfg.cacheEpoch + 1 });
        } else {
          this.configStore.bumpCacheEpoch();
        }
        return jsonReply(200, { ok: true, overview: await this.buildOverviewPayload() });
      } catch (err) {
        return jsonReply(400, { ok: false, msg: err instanceof Error ? err.message : String(err) });
      }
    }

    if (path === "/admin/accounts/check" && method === "POST") {
      const body = await readJson();
      try {
        const result = await this.nativeEngine.checkAccount(String(body.id || ""));
        return jsonReply(200, { ok: true, ...result });
      } catch (err) {
        return jsonReply(400, { ok: false, msg: err instanceof Error ? err.message : String(err) });
      }
    }

    if (path === "/admin/accounts/export" && method === "POST") {
      const body = await readJson();
      try {
        const exported = await this.nativeEngine.exportAccount(String(body.id || ""));
        return jsonReply(200, { ok: true, ...exported });
      } catch (err) {
        return jsonReply(400, { ok: false, msg: err instanceof Error ? err.message : String(err) });
      }
    }

    if (path === "/admin/accounts/slots" && method === "POST") {
      const body = await readJson();
      try {
        const slots = await this.nativeEngine.listDeviceSlots(String(body.id || ""));
        return jsonReply(200, { ok: true, slots });
      } catch (err) {
        return jsonReply(400, { ok: false, msg: err instanceof Error ? err.message : String(err) });
      }
    }

    if (path === "/admin/accounts/slots/remove" && method === "POST") {
      const body = await readJson();
      if (!body.guid) return jsonReply(400, { ok: false, msg: "Missing device guid" });
      try {
        const slots = await this.nativeEngine.removeDeviceSlot(String(body.id || ""), String(body.guid));
        return jsonReply(200, { ok: true, slots });
      } catch (err) {
        return jsonReply(400, { ok: false, msg: err instanceof Error ? err.message : String(err) });
      }
    }

    return jsonReply(404, { ok: false, msg: "Unknown admin route" });
  }

  private checkAndRecordIPQuota(clientKey: string, limits: RateLimitsConfig): number {
    const now = this.now();
    const minuteList = this.ipMinute.get(clientKey) || [];
    pruneWindow(minuteList, now - MINUTE_MS);
    if (minuteList.length >= limits.ipPerMinute) {
      return Math.max(1, Math.ceil((minuteList[0]! + MINUTE_MS - now) / 1000));
    }

    const dayList = this.ipDay.get(clientKey) || [];
    pruneWindow(dayList, now - DAY_MS);
    if (dayList.length >= limits.ipPerDay) {
      return Math.max(1, Math.ceil((dayList[0]! + DAY_MS - now) / 1000));
    }

    minuteList.push(now);
    dayList.push(now);
    this.ipMinute.set(clientKey, minuteList);
    this.ipDay.set(clientKey, dayList);
    return 0;
  }

  private checkAndRecordGlobalQuota(limits: RateLimitsConfig): number {
    const now = this.now();
    pruneWindow(this.globalMinute, now - MINUTE_MS);
    if (this.globalMinute.length >= limits.globalPerMinute) {
      return Math.max(1, Math.ceil((this.globalMinute[0]! + MINUTE_MS - now) / 1000));
    }
    this.globalMinute.push(now);
    return 0;
  }

  private sweepIfNeeded(): void {
    const now = this.now();
    if (now - this.lastSweepAt < MINUTE_MS) return;
    this.lastSweepAt = now;
    for (const [key, list] of this.ipMinute) {
      pruneWindow(list, now - MINUTE_MS);
      if (list.length === 0) this.ipMinute.delete(key);
    }
    for (const [key, list] of this.ipDay) {
      pruneWindow(list, now - DAY_MS);
      if (list.length === 0) this.ipDay.delete(key);
    }
    for (const [key, sem] of this.ipSemaphores) {
      if (!sem.busy) this.ipSemaphores.delete(key);
    }
    this.eafp.prune(now);
    this.catalogProbe.prune(now);
    this.telemetry.sweep(now);
    this.l2.sweep(now);
  }
}

export class HiroManager {
  private readonly coordinator: HiroManagerCoordinator;

  constructor(ctx: { storage?: { sql?: SqlStorageLike } }, env: WorkerEnv) {
    this.coordinator = new HiroManagerCoordinator(env, { sql: ctx?.storage?.sql ?? null });
  }

  async fetch(request: Request): Promise<Response> {
    return this.coordinator.handle(request);
  }
}
