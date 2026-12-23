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
import {
  EventLogStore,
  type EventLogInput,
  type EventLogStoreOptions,
  type LogLevel,
} from "./event-log.ts";
import { L2Cache, type L2CacheOptions } from "./l2-cache.ts";
import { LogBackupManager, type LogBackupManagerOptions } from "./log-backup.ts";
import { NativeWrapperEngine, type NativeEngineLike, type NativeImportInput, type NativeLoginInput } from "./native-engine.ts";
import {
  cacheTTLsForKind,
  isNativeOnlyRouteKind,
  parseBridgeUrl,
  parseWrapperRoute,
  validateLicenseBody,
  type WrapperRouteKind,
} from "./policy.ts";
import { TelemetryStore, type EdgeHitBatchItem, type TelemetryRange } from "./telemetry.ts";
import { compactKeyResponse } from "./transform.ts";
import type {
  DurableObjectAlarmStorageLike,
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

function extractAdamIdFromPath(upstreamPath: string): string {
  try {
    return (new URL(`https://res.internal${upstreamPath}`).searchParams.get("adamId") || "").trim();
  } catch {
    return "";
  }
}

function extractEnvelopeErrorMsg(status: number, bodyText: string): string {
  if (!bodyText || bodyText[0] !== "{") return status >= 400 ? `HTTP ${status}` : "";
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return status >= 400 ? `HTTP ${status}` : "";
    const code = typeof parsed.code === "number" ? parsed.code : null;
    const msg = typeof parsed.msg === "string" ? parsed.msg.trim() : "";
    if (status >= 400 || (code !== null && code !== 0)) {
      return msg || `HTTP ${code ?? status}`;
    }
    return "";
  } catch {
    return status >= 400 ? `HTTP ${status}` : "";
  }
}

function levelForStatus(status: number, failover = false): LogLevel {
  if (status >= 500 || status === 0) return "error";
  if (status >= 400 || failover) return "warn";
  return "info";
}

function stripSourcePrefix(raw: string): string {
  return String(raw || "").replace(/^(?:native|relay):/, "");
}

interface RequestMetaPayload {
  clientIp: string;
  clientKey: string;
  country?: string;
  colo?: string;
  asn?: number | null;
  ray?: string;
  origin?: string;
  fetchSite?: string;
  userAgent?: string;
  method?: string;
  requestPath?: string;
}

function normalizeRequestMeta(raw: unknown, fallbackClientKey: string, fallbackPath: string): RequestMetaPayload {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const clientIp = String(obj.clientIp || fallbackClientKey || "unknown").trim();
  const clientKey = String(obj.clientKey || fallbackClientKey || "unknown").trim();
  return {
    clientIp,
    clientKey,
    ...(obj.country ? { country: String(obj.country) } : {}),
    ...(obj.colo ? { colo: String(obj.colo) } : {}),
    ...(typeof obj.asn === "number" ? { asn: obj.asn } : {}),
    ...(obj.ray ? { ray: String(obj.ray) } : {}),
    ...(obj.origin ? { origin: String(obj.origin) } : {}),
    ...(obj.fetchSite ? { fetchSite: String(obj.fetchSite) } : {}),
    ...(obj.userAgent ? { userAgent: String(obj.userAgent) } : {}),
    method: String(obj.method || "GET"),
    requestPath: String(obj.requestPath || fallbackPath),
  };
}

function extractAdminActor(request: Request): {
  actor: string;
  clientIp: string;
  country?: string;
  colo?: string;
  ray?: string;
} {
  return {
    actor: (request.headers.get("x-admin-actor") || "admin").trim(),
    clientIp: (request.headers.get("x-admin-client-ip") || "unknown").trim(),
    ...(request.headers.get("x-admin-country") ? { country: request.headers.get("x-admin-country")!.trim() } : {}),
    ...(request.headers.get("x-admin-colo") ? { colo: request.headers.get("x-admin-colo")!.trim() } : {}),
    ...(request.headers.get("x-admin-ray") ? { ray: request.headers.get("x-admin-ray")!.trim() } : {}),
  };
}

interface AttemptTrace {
  attempt: number;
  sourceId: string;
  sourceName: string;
  sourceKind: "native" | "relay";
  sourceRegions: string[];
  weight: number;
  isPeer: boolean;
  pickReason: string;
  waitedPlaybackSlotMs?: number;
  status: number;
  outcome: string;
  reason?: string;
  latencyMs: number;
  keyFormat?: string;
  upstreamUrl?: string;
}

interface CatalogProbeTrace {
  probed: true;
  probedRegions: string[];
  matchedRegions: string[];
  needLyrics: boolean;
  ok: boolean;
  latencyMs: number;
}

interface PoolExecutionTrace {
  attempts: AttemptTrace[];
  catalogProbe?: CatalogProbeTrace;
  winningSourceId: string;
  winningSourceName: string;
  winningSourceKind: string;
  failover: boolean;
  l2Cached: boolean;
  l2TtlSec: number;
  heldGlobalSlot: boolean;
  errorMsg: string;
  rateLimitedRetryAfterSec?: number;
}

function createEmptyPoolTrace(): PoolExecutionTrace {
  return {
    attempts: [],
    winningSourceId: "",
    winningSourceName: "",
    winningSourceKind: "",
    failover: false,
    l2Cached: false,
    l2TtlSec: 0,
    heldGlobalSlot: false,
    errorMsg: "",
  };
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

interface EffectiveStatusCapabilities {
  key: boolean;
  keyFormats: KeyFormat[];
  webPlayback: boolean;
  license: boolean;
  licenseDrmTypes: Array<"wv" | "pr">;
  mvFairPlayKey: boolean;
  classic: boolean;
}

function buildEffectiveStatusCapabilities(
  allSources: UnifiedSource[],
  eff: EffectiveConfig,
): EffectiveStatusCapabilities {
  const enabled = allSources.filter((s) => s.enabled);
  const hasAny = enabled.length > 0;
  const hasNative = enabled.some((s) => s.kind === "native");
  const webPlayback = eff.output.webPlayback !== false && hasAny;
  const license = eff.output.license !== false && hasAny;
  const mvFairPlayKey = eff.output.mvFairPlayKey !== false && eff.output.aes128cbc && hasNative;
  const classic = eff.output.classic !== false && hasNative;
  return {
    key: true,
    keyFormats: eff.output.keyFormats,
    webPlayback,
    license,
    licenseDrmTypes: license ? ["wv", "pr"] : [],
    mvFairPlayKey,
    classic,
  };
}

function overrideStatusCapabilities(bodyText: string, caps: EffectiveStatusCapabilities): string {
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
        ...caps,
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
  eventLogOptions?: EventLogStoreOptions;
  backupOptions?: Omit<LogBackupManagerOptions, "onBackupFinished">;
  alarmStorage?: DurableObjectAlarmStorageLike | null;
  waitUntil?: (promise: Promise<unknown>) => void;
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
  readonly eventLogs: EventLogStore;
  readonly logBackup: LogBackupManager;
  readonly workersHttp: WorkersHttpClient;
  readonly nativeEngine: NativeEngineLike;

  private readonly globalSem: Semaphore;
  private readonly ipSemaphores = new Map<string, Semaphore>();
  private readonly ipMinute = new Map<string, number[]>();
  private readonly ipDay = new Map<string, number[]>();
  private readonly globalMinute: number[] = [];
  private readonly inflight = new Map<string, Promise<RelayResult>>();
  private readonly waitUntilFn?: (promise: Promise<unknown>) => void;
  private lastSweepAt = 0;
  private logAppendsSinceCheck = 0;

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
    this.eventLogs = new EventLogStore(sql, options.eventLogOptions);
    this.waitUntilFn = options.waitUntil;
    this.logBackup = new LogBackupManager(this.eventLogs, {
      bucket: options.backupOptions?.bucket ?? this.env.LOGS_BACKUP_BUCKET ?? null,
      prefix: options.backupOptions?.prefix ?? this.env.LOG_BACKUP_PREFIX,
      alarmStorage: options.backupOptions?.alarmStorage ?? options.alarmStorage ?? null,
      now: this.now,
      chunkRows: options.backupOptions?.chunkRows,
      onBackupFinished: (result) => {
        const ts = this.now();
        this.eventLogs.append(
          {
            ts,
            category: "admin",
            level: result.ok ? "info" : "error",
            action: result.ok ? "admin.logs.backup" : "admin.logs.backup-failed",
            status: result.ok ? 200 : 500,
            summary: result.ok
              ? `R2 backup (${result.reason}): ${result.totalRows} rows · ${result.totalBytes} B`
              : `R2 backup failed (${result.reason}): ${result.error || "error"}`,
            detail: {
              reason: result.reason,
              uploadedChunks: result.uploadedChunks,
              totalRows: result.totalRows,
              totalBytes: result.totalBytes,
              keys: result.keys,
              error: result.error,
            },
          },
          ts,
        );
      },
    });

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
    this.scheduleBackupChecksIfNeeded();
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/relay") return this.handleRelay(request);
    if (path === "/meta") return this.handleEdgeMeta();
    if (path === "/metrics/edge") return this.handleEdgeMetricsBatch(request);
    if (path === "/logs/edge") return this.handleEdgeLogsBatch(request);
    if (path.startsWith("/admin/")) return this.handleAdmin(request, path);
    return jsonReply(404, { code: 404, msg: "Not found" });
  }

  async handleAlarm(): Promise<void> {
    await this.logBackup.handleAlarm();
  }

  private runInBackground(promise: Promise<unknown> | null): void {
    if (!promise) return;
    const safe = promise.catch(() => {});
    if (this.waitUntilFn) this.waitUntilFn(safe);
    else void safe;
  }

  private scheduleBackupChecksIfNeeded(): void {
    if (!this.logBackup.enabled) return;
    this.runInBackground(this.logBackup.ensureDailyAlarm());
  }

  private noteLogsWritten(count = 1): void {
    if (!this.logBackup.enabled) return;
    this.logAppendsSinceCheck += Math.max(1, count);
    const checkEvery = Math.max(1, Math.min(100, Math.floor(this.eventLogs.getMaxRows() / 10)));
    if (this.logAppendsSinceCheck >= checkEvery) {
      this.logAppendsSinceCheck = 0;
      this.runInBackground(this.logBackup.maybeTriggerPreTruncation());
    }
  }

  private async handleEdgeLogsBatch(request: Request): Promise<Response> {
    if (request.method.toUpperCase() !== "POST") {
      return jsonReply(405, { ok: false, msg: "Method not allowed" });
    }
    try {
      const body = (await request.json()) as { items?: EventLogInput[] };
      if (Array.isArray(body?.items)) {
        const written = this.eventLogs.appendBatch(body.items, this.now());
        if (written > 0) this.noteLogsWritten(written);
      }
      return jsonReply(200, { ok: true });
    } catch {
      return jsonReply(400, { ok: false, msg: "Invalid logs batch" });
    }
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
    const relayStartMs = this.now();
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
    const requestBody = typeof payload?.requestBody === "string" ? payload.requestBody : "";
    const drmType = String(payload?.drmType || "").trim().toLowerCase();
    const challengeBytes = Number(payload?.challengeBytes || 0) || 0;
    const reqMeta = normalizeRequestMeta(payload?.requestMeta, clientKey, upstreamPath);
    const adamId = String(payload?.adamId || "").trim() || extractAdamIdFromPath(upstreamPath);
    const noCache = routeKind === "license" || !flightKey;
    const nativeOnly = isNativeOnlyRouteKind(routeKind);

    if (!upstreamPath || (!noCache && !flightKey)) {
      return jsonReply(400, { code: 400, msg: "Missing relay target" });
    }

    const eff = this.effectiveConfig();
    this.syncLimits(eff);
    this.sweepIfNeeded();

    const logRelay = (opts: {
      level?: LogLevel;
      status: number;
      cacheState: string;
      sourceId?: string;
      summary: string;
      detail?: Record<string, unknown>;
    }) => {
      const nowMs = this.now();
      this.eventLogs.append(
        {
          ts: nowMs,
          category: "relay",
          level: opts.level ?? levelForStatus(opts.status, Boolean(opts.detail?.failover)),
          action: routeKind,
          method: reqMeta.method || (routeKind === "license" ? "POST" : "GET"),
          path: reqMeta.requestPath || upstreamPath,
          status: opts.status,
          cacheState: opts.cacheState,
          sourceId: opts.sourceId || "",
          region,
          clientIp: reqMeta.clientIp,
          durationMs: Math.max(0, nowMs - relayStartMs),
          summary: opts.summary,
          detail: {
            routeKind,
            upstreamPath,
            adamId: adamId || undefined,
            drmType: drmType || undefined,
            challengeBytes: challengeBytes > 0 ? challengeBytes : undefined,
            region: region || undefined,
            instance: instance || undefined,
            targetKeyFormat: targetKeyFormat || undefined,
            cacheEpoch: eff.cacheEpoch,
            routingStrategy: eff.routingStrategy,
            quotaExempt,
            ...reqMeta,
            ...(opts.detail || {}),
          },
        },
        nowMs,
      );
      this.noteLogsWritten(1);
    };

    if (
      (routeKind === "webplayback" && eff.output.webPlayback === false) ||
      (routeKind === "license" && eff.output.license === false) ||
      (routeKind === "mv-key" && eff.output.mvFairPlayKey === false) ||
      (routeKind === "classic" && eff.output.classic === false)
    ) {
      logRelay({
        level: "warn",
        status: 404,
        cacheState: "",
        summary: `404 ${routeKind} endpoint disabled`,
        detail: { rejectKind: "endpoint-disabled" },
      });
      return jsonReply(404, { code: 404, msg: "Endpoint not available" });
    }

    let normalizedRequestBody = requestBody;
    if (routeKind === "license") {
      const check = validateLicenseBody(requestBody);
      if (!check.ok) {
        logRelay({
          level: "warn",
          status: check.status,
          cacheState: "",
          summary: `${check.status} ${check.msg}`,
          detail: { rejectKind: "invalid-license-body", msg: check.msg },
        });
        return jsonReply(check.status, { code: check.status, msg: check.msg });
      }
      normalizedRequestBody = check.value.canonicalBody;
    }

    const isKeyRoute = routeKind === "key" || routeKind === "prefetch-key";
    let resolvedKeyFormat: KeyFormat = "aes128cbc";
    if (isKeyRoute) {
      const fmtCheck = resolveTargetKeyFormat(targetKeyFormat, eff.stored);
      if (!fmtCheck.ok) {
        logRelay({
          level: "warn",
          status: fmtCheck.status,
          cacheState: "",
          summary: `${fmtCheck.status} ${fmtCheck.msg}`,
          detail: { rejectKind: "format-disabled", msg: fmtCheck.msg },
        });
        return jsonReply(fmtCheck.status, { code: fmtCheck.status, msg: fmtCheck.msg });
      }
      resolvedKeyFormat = fmtCheck.format;
    } else if (routeKind === "mv-key") {
      if (!eff.output.aes128cbc) {
        const msg = "aes128cbc key output is disabled on this wrapper";
        logRelay({
          level: "warn",
          status: 400,
          cacheState: "",
          summary: `400 ${msg}`,
          detail: { rejectKind: "format-disabled", msg },
        });
        return jsonReply(400, { code: 400, msg });
      }
      resolvedKeyFormat = "aes128cbc";
    }

    const scopedFlightKey = noCache ? "" : `e${eff.cacheEpoch}:${flightKey}`;

    const respondDoHit = (hit: { status: number; contentType: string; bodyText: string; keyFormat: string; remainingSec: number }): Response => {
      const baseRes: RelayResult = {
        status: hit.status,
        contentType: hit.contentType,
        bodyText: hit.bodyText,
        extraHeaders: {
          "x-relay-cache": "DO-HIT",
          "x-relay-l2-remaining": String(hit.remainingSec),
          ...(hit.keyFormat ? { "x-relay-key-format": hit.keyFormat } : {}),
        },
      };
      const rendered = isKeyRoute ? renderKeyResultForFormat(baseRes, resolvedKeyFormat) : baseRes;
      const finalFmt = rendered.extraHeaders["x-relay-key-format"] || "";
      this.telemetry.recordEvent({
        nowMs: this.now(),
        routeKind,
        kind: "do-hit",
        clientKey,
        region,
        keyFormat: finalFmt || resolvedKeyFormat,
      });
      logRelay({
        status: rendered.status,
        cacheState: "DO-HIT",
        summary: [
          "DO-HIT",
          routeKind,
          adamId ? `adamId=${adamId}` : "",
          finalFmt,
          `ttl=${hit.remainingSec}s`,
        ]
          .filter(Boolean)
          .join(" · "),
        detail: {
          keyFormat: finalFmt || undefined,
          l2RemainingSec: hit.remainingSec,
          responseBytes: rendered.bodyText.length,
          errorMsg: extractEnvelopeErrorMsg(rendered.status, rendered.bodyText) || undefined,
        },
      });
      return buildRelayResponse(rendered);
    };

    const respondCoalesced = async (flight: Promise<RelayResult>): Promise<Response> => {
      const canonical = await flight;
      const rendered = isKeyRoute ? renderKeyResultForFormat(canonical, resolvedKeyFormat) : canonical;
      const srcHdr = rendered.extraHeaders["x-relay-source"] || "";
      const finalFmt = rendered.extraHeaders["x-relay-key-format"] || "";
      this.telemetry.recordEvent({
        nowMs: this.now(),
        routeKind,
        kind: "coalesced",
        clientKey,
        region,
        keyFormat: finalFmt || resolvedKeyFormat,
      });
      logRelay({
        status: rendered.status,
        cacheState: "COALESCED",
        sourceId: stripSourcePrefix(srcHdr),
        summary: [
          "COALESCED",
          routeKind,
          adamId ? `adamId=${adamId}` : "",
          srcHdr,
          finalFmt,
        ]
          .filter(Boolean)
          .join(" · "),
        detail: {
          coalesced: true,
          winningSource: srcHdr || undefined,
          keyFormat: finalFmt || undefined,
          responseBytes: rendered.bodyText.length,
          errorMsg: extractEnvelopeErrorMsg(rendered.status, rendered.bodyText) || undefined,
        },
      });
      return buildRelayResponse(rendered);
    };

    if (!noCache) {
      const l2Hit = this.l2.get(scopedFlightKey, this.now());
      if (l2Hit) {
        return respondDoHit(l2Hit);
      }

      const existingFlight = this.inflight.get(scopedFlightKey);
      if (existingFlight) {
        return respondCoalesced(existingFlight);
      }
    }

    const sources = await this.listUnifiedSources(eff);
    const eligiblePool = nativeOnly ? sources.filter((s) => s.kind === "native") : sources;
    const hasEligible = instance
      ? eligiblePool.some((s) => s.enabled && s.id === instance)
      : eligiblePool.some((s) => s.enabled);
    if (!hasEligible && routeKind !== "status") {
      const msg = nativeOnly
        ? "No enabled native Apple Music account supports this endpoint"
        : "No enabled native account or wrapper bridge available";
      logRelay({
        level: "error",
        status: 503,
        cacheState: "MISS",
        summary: `503 ${msg}`,
        detail: { rejectKind: nativeOnly ? "no-native-source" : "no-enabled-source", totalSources: sources.length },
      });
      return jsonReply(503, { code: 503, msg });
    }

    // Re-check L2 & in-flight after async source listing so simultaneous arrivals coalesce before spending quota.
    if (!noCache) {
      const l2AfterList = this.l2.get(scopedFlightKey, this.now());
      if (l2AfterList) {
        return respondDoHit(l2AfterList);
      }
      const flightAfterList = this.inflight.get(scopedFlightKey);
      if (flightAfterList) {
        return respondCoalesced(flightAfterList);
      }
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
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: "rate-limited",
          clientKey,
          region,
          keyFormat: resolvedKeyFormat,
        });
        logRelay({
          level: "warn",
          status: 429,
          cacheState: "MISS",
          summary: `429 IP concurrency saturated (${clientKey})`,
          detail: {
            limitKind: "ip-concurrency",
            retryAfterSec: 2,
            limit: eff.limits.ipConcurrency,
            activeGlobalInFlight: this.globalSem.active,
          },
        });
        return jsonReply(
          429,
          { code: 429, msg: "Too many concurrent requests from this client" },
          { "retry-after": "2", "x-relay-limit-kind": "ip-concurrency" },
        );
      }
    }

    try {
      const coalesced = !noCache ? this.inflight.get(scopedFlightKey) : undefined;
      if (coalesced) {
        return respondCoalesced(coalesced);
      }

      const releaseGlobal = await this.globalSem.acquire();
      if (!releaseGlobal) {
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: "rate-limited",
          clientKey,
          region,
          keyFormat: resolvedKeyFormat,
        });
        logRelay({
          level: "warn",
          status: 429,
          cacheState: "MISS",
          summary: `429 Global concurrency saturated (${eff.limits.globalConcurrency})`,
          detail: {
            limitKind: "global-concurrency",
            retryAfterSec: 2,
            limit: eff.limits.globalConcurrency,
            activeGlobalInFlight: this.globalSem.active,
          },
        });
        return jsonReply(
          429,
          { code: 429, msg: "Wrapper relay is saturated; retry shortly" },
          { "retry-after": "2", "x-relay-limit-kind": "global-concurrency" },
        );
      }
      const coalescedAfterGlobal = !noCache ? this.inflight.get(scopedFlightKey) : undefined;
      if (coalescedAfterGlobal) {
        releaseGlobal(0);
        return respondCoalesced(coalescedAfterGlobal);
      }

      if (!quotaExempt) {
        const retryIP = this.checkAndRecordIPQuota(clientKey, eff.limits);
        if (retryIP > 0) {
          releaseGlobal(0);
          this.telemetry.recordEvent({
            nowMs: this.now(),
            routeKind,
            kind: "rate-limited",
            clientKey,
            region,
            keyFormat: resolvedKeyFormat,
          });
          logRelay({
            level: "warn",
            status: 429,
            cacheState: "MISS",
            summary: `429 Per-IP quota exceeded (${clientKey}, retry ${retryIP}s)`,
            detail: {
              limitKind: "ip-quota",
              retryAfterSec: retryIP,
              ipPerMinute: eff.limits.ipPerMinute,
              ipPerDay: eff.limits.ipPerDay,
            },
          });
          return jsonReply(
            429,
            { code: 429, msg: "Rate limit exceeded for this client; retry shortly" },
            { "retry-after": String(retryIP), "x-relay-limit-kind": "ip-quota" },
          );
        }
        const retryGlobal = this.checkAndRecordGlobalQuota(eff.limits);
        if (retryGlobal > 0) {
          releaseGlobal(0);
          this.telemetry.recordEvent({
            nowMs: this.now(),
            routeKind,
            kind: "rate-limited",
            clientKey,
            region,
            keyFormat: resolvedKeyFormat,
          });
          logRelay({
            level: "warn",
            status: 429,
            cacheState: "MISS",
            summary: `429 Global RPM quota exceeded (retry ${retryGlobal}s)`,
            detail: {
              limitKind: "global-per-minute",
              retryAfterSec: retryGlobal,
              globalPerMinute: eff.limits.globalPerMinute,
            },
          });
          return jsonReply(
            429,
            { code: 429, msg: "Wrapper relay is busy; retry shortly" },
            { "retry-after": String(retryGlobal), "x-relay-limit-kind": "global-per-minute" },
          );
        }
      }

      const trace = createEmptyPoolTrace();
      const flight = this.executePoolRequest(
        sources,
        eff,
        upstreamPath,
        routeKind,
        scopedFlightKey,
        releaseGlobal,
        {
          region,
          instance,
          skipL2Write: noCache,
          trace,
          clientKey,
          keyFormat: resolvedKeyFormat,
          requestBody: normalizedRequestBody,
          adamIdOverride: adamId,
          nativeOnly,
        },
      );
      if (!noCache) {
        this.inflight.set(scopedFlightKey, flight);
      }
      try {
        const canonical = await flight;
        const rendered = isKeyRoute ? renderKeyResultForFormat(canonical, resolvedKeyFormat) : canonical;
        const srcHdr = rendered.extraHeaders["x-relay-source"] || "";
        const finalFmt = rendered.extraHeaders["x-relay-key-format"] || "";
        const errMsg = trace.errorMsg || extractEnvelopeErrorMsg(rendered.status, rendered.bodyText);
        const summaryParts = [
          routeKind,
          adamId ? `adamId=${adamId}` : "",
          drmType ? `drm=${drmType}` : "",
          trace.winningSourceName || srcHdr || "",
          finalFmt,
          trace.failover ? `failover (${trace.attempts.length} tries)` : "",
          errMsg ? `err: ${errMsg}` : "",
        ].filter(Boolean);

        logRelay({
          status: rendered.status,
          cacheState: rendered.extraHeaders["x-relay-cache"] || "MISS",
          sourceId: trace.winningSourceId || stripSourcePrefix(srcHdr),
          summary: summaryParts.join(" · "),
          detail: {
            keyFormat: finalFmt || undefined,
            winningSource: srcHdr || undefined,
            winningSourceName: trace.winningSourceName || undefined,
            winningSourceKind: trace.winningSourceKind || undefined,
            failover: trace.failover,
            attemptsCount: trace.attempts.length,
            attempts: trace.attempts,
            catalogProbe: trace.catalogProbe,
            l2Cached: trace.l2Cached,
            l2TtlSec: trace.l2TtlSec || undefined,
            heldGlobalSlot: trace.heldGlobalSlot || undefined,
            retryAfterSec: trace.rateLimitedRetryAfterSec,
            responseBytes: rendered.bodyText.length,
            errorMsg: errMsg || undefined,
          },
        });
        return buildRelayResponse(rendered);
      } finally {
        if (!noCache && this.inflight.get(scopedFlightKey) === flight) {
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
    opts: {
      region?: string;
      instance?: string;
      skipL2Write?: boolean;
      trace?: PoolExecutionTrace;
      clientKey?: string;
      keyFormat?: string;
      requestBody?: string;
      adamIdOverride?: string;
      nativeOnly?: boolean;
    } = {},
  ): Promise<RelayResult> {
    let holdMs = 0;
    const reqStartMs = this.now();
    const trace = opts.trace;
    try {
      if (routeKind === "status") {
        const res = await this.executeAggregatedStatus(allSources, eff);
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: res.status === 200 ? "origin-ok" : "origin-err",
          latencyMs: this.now() - reqStartMs,
          clientKey: opts.clientKey,
          region: opts.region,
        });
        if (trace) {
          trace.winningSourceId = stripSourcePrefix(res.extraHeaders["x-relay-source"] || "pool");
          trace.winningSourceName = trace.winningSourceId === "pool" ? "Aggregated Pool" : trace.winningSourceId;
          trace.winningSourceKind = "pool";
          trace.errorMsg = extractEnvelopeErrorMsg(res.status, res.bodyText);
        }
        if (!opts.skipL2Write) {
          const ttl = this.maybeCacheL2(scopedFlightKey, routeKind, res);
          if (trace && ttl > 0) {
            trace.l2Cached = true;
            trace.l2TtlSec = ttl;
          }
        }
        return res;
      }

      const targetRegion = (opts.region || "").trim().toLowerCase();
      const targetInstance = (opts.instance || "").trim();
      const nativeOnly = Boolean(opts.nativeOnly ?? isNativeOnlyRouteKind(routeKind));
      let adamId = (opts.adamIdOverride || "").trim();
      let hasExplicitLanguage = false;
      try {
        const parsedUp = new URL(`https://res.internal${upstreamPath}`);
        if (!adamId) adamId = (parsedUp.searchParams.get("adamId") || "").trim();
        if (routeKind === "lyrics") {
          hasExplicitLanguage = Boolean(parsedUp.searchParams.get("language"));
        }
      } catch {
        hasExplicitLanguage = false;
      }
      const resourceKey = extractResourceKey(routeKind, upstreamPath, adamId);
      const affinityKey = extractAffinityKey(routeKind, upstreamPath, adamId);

      const tried = new Set<string>();
      let preferPrimary = false;
      let catalogProbed = false;
      let allowedRegions: ReadonlySet<string> | null = null;
      let attempts = 0;
      let lastRes: RelayResult | null = null;
      let lastPrimaryRes: RelayResult | null = null;
      let lastSource: UnifiedSource | null = null;
      let lastPrimarySource: UnifiedSource | null = null;
      const retryDeadline = reqStartMs + this.retryBudgetMs;

      let waitedForPlaybackSlot = false;

      for (;;) {
        if (attempts >= this.maxRetryAttempts) break;
        const loopNow = this.now();
        if (attempts > 0 && loopNow >= retryDeadline) break;

        let waitedPlaybackMs = 0;
        let pick = this.eafp.pickNextCandidate(allSources, {
          strategy: eff.routingStrategy,
          routeKind,
          resourceKey,
          affinityKey,
          allowedRegions,
          region: targetRegion,
          instance: targetInstance,
          hasExplicitLanguage,
          nativeOnly,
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
            const waitStart = this.now();
            if (waitMs > 0 && (await this.eafp.waitForPlaybackSlot(busyIds, waitMs))) {
              waitedPlaybackMs = Math.max(0, this.now() - waitStart);
              pick = this.eafp.pickNextCandidate(allSources, {
                strategy: eff.routingStrategy,
                routeKind,
                resourceKey,
                affinityKey,
                allowedRegions,
                region: targetRegion,
                instance: targetInstance,
                hasExplicitLanguage,
                nativeOnly,
                preferPrimary,
                tried,
                now: this.now(),
              });
            }
          }
        }
        if (!pick) break;

        const { source, isPeer, reason: pickReason } = pick;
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
              ? await this.callNativeSource(source, upstreamPath, routeKind, attemptTimeoutMs, opts.requestBody)
              : await this.callRelaySource(source, upstreamPath, routeKind, attemptTimeoutMs, opts.requestBody);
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
          if (trace) trace.heldGlobalSlot = true;
        }

        if (trace) {
          trace.attempts.push({
            attempt: attempts,
            sourceId: source.id,
            sourceName: source.name,
            sourceKind: source.kind,
            sourceRegions: [...source.regions],
            weight: source.weight ?? 1,
            isPeer,
            pickReason: pickReason || eff.routingStrategy,
            ...(waitedPlaybackMs > 0 ? { waitedPlaybackSlotMs: waitedPlaybackMs } : {}),
            status: res.status,
            outcome: outcome.kind,
            ...(outcome.reason ? { reason: outcome.reason } : {}),
            latencyMs,
            ...(res.extraHeaders["x-relay-key-format"]
              ? { keyFormat: res.extraHeaders["x-relay-key-format"] }
              : {}),
            ...(source.kind === "relay" && source.url ? { upstreamUrl: source.url } : {}),
          });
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
        lastSource = source;
        if (!isPeer) {
          lastPrimaryRes = res;
          lastPrimarySource = source;
        }

        if (outcome.kind === "success" || outcome.kind === "client-error") {
          this.telemetry.recordEvent({
            nowMs: nowAfter,
            routeKind,
            kind: outcome.kind === "success" ? "origin-ok" : "origin-err",
            failover: attempts > 1,
            latencyMs: nowAfter - reqStartMs,
            clientKey: opts.clientKey,
            region: targetRegion || source.regions?.[0] || "",
            keyFormat: opts.keyFormat,
          });
          let l2Ttl = 0;
          if (!opts.skipL2Write) l2Ttl = this.maybeCacheL2(scopedFlightKey, routeKind, res);
          if (trace) {
            trace.winningSourceId = source.id;
            trace.winningSourceName = source.name;
            trace.winningSourceKind = source.kind;
            trace.failover = attempts > 1;
            trace.l2Cached = l2Ttl > 0;
            trace.l2TtlSec = l2Ttl;
            trace.errorMsg = outcome.kind === "success" ? "" : outcome.reason;
          }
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
              const probeStart = this.now();
              const probe = await this.catalogProbe.probeMatchingRegions({
                adamId,
                regions: untriedRegions,
                needLyrics: routeKind === "lyrics",
                timeoutMs: probeTimeoutMs,
              });
              const probeLatencyMs = Math.max(0, this.now() - probeStart);
              if (trace) {
                trace.catalogProbe = {
                  probed: true,
                  probedRegions: untriedRegions,
                  matchedRegions: probe.ok ? [...probe.matchedRegions] : [],
                  needLyrics: routeKind === "lyrics",
                  ok: probe.ok,
                  latencyMs: probeLatencyMs,
                };
              }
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
        nativeOnly,
      );
      if (!lastRes && throttledRetry > 0) {
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: "rate-limited",
          latencyMs: this.now() - reqStartMs,
          clientKey: opts.clientKey,
          region: targetRegion,
          keyFormat: opts.keyFormat,
        });
        if (trace) {
          trace.errorMsg = "Per-source rate limit reached";
          trace.rateLimitedRetryAfterSec = throttledRetry;
        }
        return {
          status: 429,
          contentType: "application/json; charset=utf-8",
          bodyText: JSON.stringify({ code: 429, msg: "Per-source rate limit reached; retry shortly" }),
          extraHeaders: {
            "x-relay-cache": "MISS",
            "retry-after": String(throttledRetry),
            "x-relay-limit-kind": "source-limit",
          },
        };
      }

      const finalRes = lastPrimaryRes ?? lastRes;
      const finalSource = lastPrimarySource ?? lastSource;
      if (finalRes) {
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: "origin-err",
          failover: attempts > 1,
          latencyMs: this.now() - reqStartMs,
          clientKey: opts.clientKey,
          region: targetRegion || finalSource?.regions?.[0] || "",
          keyFormat: opts.keyFormat,
        });
        let l2Ttl = 0;
        if (!opts.skipL2Write) l2Ttl = this.maybeCacheL2(scopedFlightKey, routeKind, finalRes);
        if (trace) {
          trace.winningSourceId = finalSource?.id || "";
          trace.winningSourceName = finalSource?.name || "";
          trace.winningSourceKind = finalSource?.kind || "";
          trace.failover = attempts > 1;
          trace.l2Cached = l2Ttl > 0;
          trace.l2TtlSec = l2Ttl;
          trace.errorMsg = extractEnvelopeErrorMsg(finalRes.status, finalRes.bodyText);
        }
        return finalRes;
      }
      if (trace) {
        trace.errorMsg = "No enabled source available";
      }
      return {
        status: 503,
        contentType: "application/json; charset=utf-8",
        bodyText: JSON.stringify({ code: 503, msg: "No enabled source available" }),
        extraHeaders: { "x-relay-cache": "MISS" },
      };
    } catch (err) {
      holdMs = this.abandonedHoldMs;
      if (trace) {
        trace.heldGlobalSlot = true;
        trace.errorMsg = err instanceof Error ? err.message : "Wrapper execution error";
      }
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

  private maybeCacheL2(scopedFlightKey: string, routeKind: WrapperRouteKind, res: RelayResult): number {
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
      return doTTL;
    }
    return 0;
  }

  private async executeAggregatedStatus(allSources: UnifiedSource[], eff: EffectiveConfig): Promise<RelayResult> {
    const enabled = allSources.filter((s) => s.enabled);
    const caps = buildEffectiveStatusCapabilities(allSources, eff);

    if (enabled.length === 1 && enabled[0]!.kind === "relay") {
      const single = await this.callRelaySource(enabled[0]!, "/status", "status");
      if (single.status === 200) {
        single.bodyText = overrideStatusCapabilities(single.bodyText, caps);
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
            capabilities: caps,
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
          capabilities: caps,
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
    requestBody?: string,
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
        this.nativeEngine.executeWrapperRequest(routeKind, upstreamPath, source.id, controller.signal, requestBody),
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
    requestBody?: string,
  ): Promise<RelayResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs) as ReturnType<typeof setTimeout> & {
      unref?: () => void;
    };
    timer.unref?.();

    try {
      const isPost = routeKind === "license";
      const headers: Record<string, string> = { accept: "application/json" };
      if (isPost) headers["content-type"] = "application/json";
      if (source.token) headers.authorization = `Bearer ${source.token}`;
      const res = await this.fetchImpl(`${source.url}${upstreamPath}`, {
        method: isPost ? "POST" : "GET",
        headers,
        ...(isPost ? { body: requestBody || "{}" } : {}),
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
    const adminStartMs = this.now();
    const actor = extractAdminActor(request);
    const readJson = async (): Promise<Record<string, unknown>> => {
      try {
        const parsed = await request.json();
        return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    };
    const logAdmin = (opts: {
      action: string;
      status: number;
      level?: LogLevel;
      sourceId?: string;
      region?: string;
      summary: string;
      detail?: Record<string, unknown>;
    }) => {
      const nowMs = this.now();
      this.eventLogs.append(
        {
          ts: nowMs,
          category: "admin",
          level: opts.level ?? (opts.status >= 500 ? "error" : opts.status >= 400 ? "warn" : "info"),
          action: opts.action,
          method,
          path,
          status: opts.status,
          sourceId: opts.sourceId || "",
          region: opts.region || "",
          clientIp: actor.clientIp,
          durationMs: Math.max(0, nowMs - adminStartMs),
          summary: opts.summary,
          detail: {
            actor: actor.actor,
            country: actor.country,
            colo: actor.colo,
            ray: actor.ray,
            ...(opts.detail || {}),
          },
        },
        nowMs,
      );
      this.noteLogsWritten(1);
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

    if (path === "/admin/logs" && method === "GET") {
      this.sweepIfNeeded();
      if (this.logBackup.enabled) {
        await this.logBackup.ensureDailyAlarm();
      }
      const sp = new URL(request.url).searchParams;
      const hoursRaw = Number(sp.get("hours") || "");
      const limitRaw = Number(sp.get("limit") || "");
      const beforeIdRaw = Number(sp.get("beforeId") || "");
      const afterIdRaw = Number(sp.get("afterId") || "");
      const result = this.eventLogs.query({
        nowMs: this.now(),
        hours: Number.isFinite(hoursRaw) && hoursRaw > 0 ? hoursRaw : undefined,
        category: sp.get("category") || "",
        level: sp.get("level") || "",
        cacheState: sp.get("cache") || "",
        statusFilter: sp.get("status") || "",
        sourceId: sp.get("source") || "",
        q: sp.get("q") || "",
        beforeId: Number.isFinite(beforeIdRaw) && beforeIdRaw > 0 ? beforeIdRaw : undefined,
        afterId: Number.isFinite(afterIdRaw) && afterIdRaw > 0 ? afterIdRaw : undefined,
        limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 50,
      });
      return jsonReply(200, { ok: true, ...result, backup: this.logBackup.getStatus() });
    }

    if (path === "/admin/logs/backups" && method === "GET") {
      if (this.logBackup.enabled) {
        await this.logBackup.ensureDailyAlarm();
      }
      const sp = new URL(request.url).searchParams;
      const limitRaw = Number(sp.get("limit") || "");
      const objects = this.logBackup.enabled
        ? await this.logBackup.listBackups(Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 30)
        : [];
      return jsonReply(200, { ok: true, status: this.logBackup.getStatus(), objects });
    }

    if (path === "/admin/logs/backup" && method === "POST") {
      if (!this.logBackup.enabled) {
        return jsonReply(400, { ok: false, msg: "R2 log backup bucket is not configured" });
      }
      const res = await this.logBackup.runBackup("manual");
      return jsonReply(res.ok ? 200 : 500, res);
    }

    if (path === "/admin/logs/backups/download" && method === "GET") {
      if (!this.logBackup.enabled) {
        return jsonReply(404, { ok: false, msg: "R2 log backup bucket is not configured" });
      }
      const key = new URL(request.url).searchParams.get("key") || "";
      const found = await this.logBackup.getBackupObject(key);
      if (!found) {
        return jsonReply(404, { ok: false, msg: "Backup archive not found" });
      }
      const bytes = await found.object.arrayBuffer();
      const safeName = found.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": "application/gzip",
          "content-disposition": `attachment; filename="${safeName}"`,
          "cache-control": "no-store",
        },
      });
    }

    if (path === "/admin/logs/clear" && method === "POST") {
      const deleted = this.eventLogs.clear();
      logAdmin({
        action: "admin.logs.clear",
        status: 200,
        summary: `Cleared ${deleted} log entries`,
        detail: { deletedRows: deleted },
      });
      return jsonReply(200, { ok: true, deleted });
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
        "enableWebPlayback",
        "enableLicense",
        "enableMvFairPlayKey",
        "enableClassic",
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
        nextPreview.defaultKeyFormat !== prev.defaultKeyFormat ||
        nextPreview.enableWebPlayback !== prev.enableWebPlayback ||
        nextPreview.enableLicense !== prev.enableLicense ||
        nextPreview.enableMvFairPlayKey !== prev.enableMvFairPlayKey ||
        nextPreview.enableClassic !== prev.enableClassic;
      if (cacheSensitiveChanged) patch.cacheEpoch = prev.cacheEpoch + 1;

      const savedCfg = this.configStore.save(patch);
      const eff = this.effectiveConfig();
      this.syncLimits(eff);
      const changes: Record<string, { before: unknown; after: unknown }> = {};
      for (const k of allowedKeys) {
        if (prev[k] !== savedCfg[k]) {
          changes[k] = { before: prev[k], after: savedCfg[k] };
        }
      }
      const changedKeys = Object.keys(changes);
      logAdmin({
        action: "admin.config.update",
        status: 200,
        summary: changedKeys.length > 0
          ? `Updated config: ${changedKeys.join(", ")}${cacheSensitiveChanged ? ` (Epoch #${eff.cacheEpoch})` : ""}`
          : "Saved config (no changes)",
        detail: { changedKeys, changes, cacheInvalidated: cacheSensitiveChanged, cacheEpoch: eff.cacheEpoch },
      });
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
      logAdmin({
        action: "admin.cache.purge",
        status: 200,
        summary: `Purged ${deleted} L2 entries · Epoch #${next.cacheEpoch}`,
        detail: { deletedEntries: deleted, cacheEpoch: next.cacheEpoch },
      });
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
      const next = this.configStore.save({ defaultSourceId: id, cacheEpoch: this.configStore.load().cacheEpoch + 1 });
      logAdmin({
        action: "admin.source.default",
        status: 200,
        sourceId: id,
        region: target.regions[0] || "",
        summary: `Set default source → ${target.name} (${target.kind})`,
        detail: { id, name: target.name, kind: target.kind, regions: target.regions, cacheEpoch: next.cacheEpoch },
      });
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
      const next = this.configStore.bumpCacheEpoch();
      logAdmin({
        action: "admin.source.toggle",
        status: 200,
        sourceId: id,
        summary: `${enabled ? "Enabled" : "Disabled"} source ${id}`,
        detail: { id, enabled, cacheEpoch: next.cacheEpoch },
      });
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
      logAdmin({
        action: "admin.source.reset-health",
        status: 200,
        sourceId: id,
        summary: id ? `Reset health & cooldown for ${id}` : "Reset health & cooldowns for all sources",
        detail: { id: id || "all" },
      });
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
      logAdmin({
        action: "admin.source.limits",
        status: 200,
        sourceId: id,
        summary: `Updated limits for ${id}: W${saved.weight}${saved.maxPerMinute ? ` · ${saved.maxPerMinute}/m` : ""}${saved.maxConcurrency ? ` · ${saved.maxConcurrency} conc` : ""}`,
        detail: { id, ...saved },
      });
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
      logAdmin({
        action: "admin.source.weight",
        status: 200,
        sourceId: id,
        summary: `Updated traffic weight for ${id} → W${weight}`,
        detail: { id, weight },
      });
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, id, weight, overview });
    }

    if (path === "/admin/relays/save" && method === "POST") {
      const body = await readJson();
      try {
        const regions = normalizeRegionsList(body.regions);
        const isUpdate = Boolean(body.id && this.relaySources.get(String(body.id).trim()));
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
        logAdmin({
          action: "admin.relay.save",
          status: 200,
          sourceId: saved.id,
          region: saved.regions[0] || "",
          summary: `${isUpdate ? "Updated" : "Added"} bridge ${saved.name} (${saved.url})${saved.regions.length ? ` · ${saved.regions.join(",")}` : ""}`,
          detail: {
            id: saved.id,
            name: saved.name,
            url: saved.url,
            hasToken: Boolean(saved.token),
            regions: saved.regions,
            enabled: saved.enabled,
            setDefault: Boolean(body.setDefault),
            probe: probe
              ? { ok: probe.ok, status: probe.status, elapsedMs: probe.elapsedMs, regions: probe.regions, ready: probe.ready }
              : undefined,
          },
        });
        const overview = await this.buildOverviewPayload();
        return jsonReply(200, { ok: true, relay: saved, probe, overview });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logAdmin({
          action: "admin.relay.save",
          status: 400,
          summary: `Save bridge failed: ${msg}`,
          detail: { error: msg },
        });
        return jsonReply(400, { ok: false, msg });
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
      logAdmin({
        action: "admin.relay.probe",
        status: probe.ok ? 200 : probe.status || 502,
        level: probe.ok ? "info" : "warn",
        sourceId: bridge.id,
        region: probe.regions[0] || bridge.regions[0] || "",
        summary: `Probed bridge ${bridge.name}: ${probe.ok ? "OK" : `HTTP ${probe.status}`} · ${probe.elapsedMs}ms`,
        detail: {
          id: bridge.id,
          name: bridge.name,
          url: bridge.url,
          ok: probe.ok,
          status: probe.status,
          elapsedMs: probe.elapsedMs,
          ready: probe.ready,
          regions: probe.regions,
          keyFormats: probe.keyFormats,
          clientCount: probe.clientCount,
        },
      });
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: probe.ok, probe, overview });
    }

    if (path === "/admin/relays/delete" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "").trim();
      if (!id) {
        return jsonReply(400, { ok: false, msg: "Missing relay id" });
      }
      const existing = this.relaySources.get(id);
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
      logAdmin({
        action: "admin.relay.delete",
        status: 200,
        sourceId: id,
        summary: `Removed bridge ${existing?.name || id}`,
        detail: { id, name: existing?.name, url: existing?.url },
      });
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, overview });
    }

    if (path === "/admin/probe" && method === "POST") {
      const body = await readJson();
      const endpoint = String(body.endpoint || "/status").trim();
      const isLicenseEndpoint = endpoint.replace(/\/+$/, "") === "/license";
      const query = new URLSearchParams();
      for (const k of [
        "adamId",
        "uri",
        "format",
        "kind",
        "keyServer",
        "keyCert",
        "media",
        "instance",
        "region",
        "language",
        "script",
      ] as const) {
        if (body[k] && !(isLicenseEndpoint && (k === "adamId" || k === "uri"))) {
          query.set(k, String(body[k]).trim());
        }
      }
      if (body.syllable !== undefined && body.syllable !== "") query.set("syllable", String(body.syllable));
      if (body.includeSubtitles !== undefined && body.includeSubtitles !== "") {
        query.set("includeSubtitles", String(body.includeSubtitles));
      }

      const eff = this.effectiveConfig();
      const qs = query.toString();
      const targetUrl = new URL(
        `https://probe.internal${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}${qs ? `?${qs}` : ""}`,
      );
      const route = parseWrapperRoute(targetUrl, eff.output, isLicenseEndpoint ? "POST" : "GET");
      if (!route.ok) return jsonReply(route.status, { ok: false, status: route.status, msg: route.msg });

      let probeRequestBody = "";
      let probeAdamId = extractAdamIdFromPath(route.upstreamPath);
      if (route.kind === "license") {
        const licCheck = validateLicenseBody(
          JSON.stringify({
            adamId: body.adamId ?? "",
            challenge: body.challenge ?? "",
            uri: body.uri ?? "",
            "drm-type": body.drmType ?? body["drm-type"] ?? "wv",
          }),
        );
        if (!licCheck.ok) {
          return jsonReply(licCheck.status, { ok: false, status: licCheck.status, msg: licCheck.msg });
        }
        probeRequestBody = licCheck.value.canonicalBody;
        probeAdamId = licCheck.value.adamId;
      }

      const isKeyRoute = route.kind === "key" || route.kind === "prefetch-key";
      const noCache = Boolean(route.noCache);
      const bypassCache = noCache || Boolean(body.bypassCache);
      const scopedKey = noCache ? "" : `e${eff.cacheEpoch}:${route.cacheKey}`;
      const t0 = this.now();
      const adamId = probeAdamId;

      if (!bypassCache && !route.instance && scopedKey) {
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
          const elapsedMs = Math.max(0, this.now() - t0);
          this.eventLogs.append(
            {
              ts: this.now(),
              category: "probe",
              level: levelForStatus(rendered.status),
              action: route.kind,
              method: "POST",
              path: route.upstreamPath,
              status: rendered.status,
              cacheState: "DO-HIT",
              region: route.region,
              clientIp: actor.clientIp,
              durationMs: elapsedMs,
              summary: `PROBE DO-HIT · ${route.kind}${adamId ? ` · adamId=${adamId}` : ""}`,
              detail: {
                actor: actor.actor,
                bypassCache,
                routeKind: route.kind,
                adamId: adamId || undefined,
                keyFormat: rendered.extraHeaders["x-relay-key-format"] || undefined,
                l2RemainingSec: hit.remainingSec,
                responseBytes: rendered.bodyText.length,
              },
            },
            this.now(),
          );
          return jsonReply(200, {
            ok: rendered.status >= 200 && rendered.status < 300,
            cache: "DO-HIT",
            source: "L2-cache",
            keyFormat: rendered.extraHeaders["x-relay-key-format"] || "",
            failover: false,
            attempts: 0,
            status: rendered.status,
            bytes: rendered.bodyText.length,
            elapsedMs,
            body: safeParseJson(rendered.bodyText),
          });
        }
      }

      const sources = await this.listUnifiedSources(eff);
      const release = await this.globalSem.acquire();
      if (!release) return jsonReply(429, { ok: false, msg: "Pool busy" });

      const trace = createEmptyPoolTrace();
      const canonical = await this.executePoolRequest(
        sources,
        eff,
        route.upstreamPath,
        route.kind,
        scopedKey,
        release,
        {
          region: route.region,
          instance: route.instance,
          skipL2Write: bypassCache,
          trace,
          requestBody: probeRequestBody,
          adamIdOverride: adamId,
          nativeOnly: Boolean(route.nativeOnly),
        },
      );
      const finalRes = isKeyRoute
        ? renderKeyResultForFormat(canonical, route.targetKeyFormat ?? "aes128cbc")
        : canonical;
      const elapsedMs = Math.max(0, this.now() - t0);
      const srcHdr = finalRes.extraHeaders["x-relay-source"] || "";
      const errMsg = trace.errorMsg || extractEnvelopeErrorMsg(finalRes.status, finalRes.bodyText);
      this.eventLogs.append(
        {
          ts: this.now(),
          category: "probe",
          level: levelForStatus(finalRes.status, trace.failover),
          action: route.kind,
          method: "POST",
          path: route.upstreamPath,
          status: finalRes.status,
          cacheState: finalRes.extraHeaders["x-relay-cache"] || "MISS",
          sourceId: trace.winningSourceId || stripSourcePrefix(srcHdr),
          region: route.region,
          clientIp: actor.clientIp,
          durationMs: elapsedMs,
          summary: [
            "PROBE",
            route.kind,
            adamId ? `adamId=${adamId}` : "",
            trace.winningSourceName || srcHdr || "",
            bypassCache ? "bypass-cache" : "",
            trace.failover ? `failover (${trace.attempts.length} tries)` : "",
            errMsg ? `err: ${errMsg}` : "",
          ]
            .filter(Boolean)
            .join(" · "),
          detail: {
            actor: actor.actor,
            bypassCache,
            routeKind: route.kind,
            adamId: adamId || undefined,
            region: route.region || undefined,
            instance: route.instance || undefined,
            keyFormat: finalRes.extraHeaders["x-relay-key-format"] || undefined,
            winningSource: srcHdr || undefined,
            winningSourceName: trace.winningSourceName || undefined,
            failover: trace.failover,
            attemptsCount: trace.attempts.length,
            attempts: trace.attempts,
            catalogProbe: trace.catalogProbe,
            responseBytes: finalRes.bodyText.length,
            errorMsg: errMsg || undefined,
          },
        },
        this.now(),
      );
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, {
        ok: finalRes.status >= 200 && finalRes.status < 300,
        cache: finalRes.extraHeaders["x-relay-cache"] || "MISS",
        source: srcHdr,
        keyFormat: finalRes.extraHeaders["x-relay-key-format"] || "",
        failover: finalRes.extraHeaders["x-relay-failover"] === "1",
        attempts: Number(finalRes.extraHeaders["x-relay-attempts"] || 1),
        status: finalRes.status,
        bytes: finalRes.bodyText.length,
        elapsedMs,
        body: safeParseJson(finalRes.bodyText),
        overview,
      });
    }

    if (path === "/admin/accounts" && method === "GET") {
      return jsonReply(200, { ok: true, accounts: await this.nativeEngine.listAccounts() });
    }

    if (path === "/admin/accounts/login" && method === "POST") {
      const body = await readJson();
      const email = String(body.email || "").trim();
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
        logAdmin({
          action: "admin.account.login",
          status: result.status || 200,
          sourceId: result.account.id,
          region: result.account.region,
          summary: `Signed in native Apple ID ${result.account.username || email} (${result.account.region.toUpperCase()})`,
          detail: {
            ok: true,
            email: result.account.username || email,
            accountId: result.account.id,
            region: result.account.region,
            storefront: result.account.storefront,
            setDefault: Boolean(body.setDefault),
          },
        });
        return jsonReply(result.status || 200, { ...result, overview: await this.buildOverviewPayload() });
      }
      logAdmin({
        action: "admin.account.login",
        status: result.status || 400,
        level: result.requiresTwoFactor ? "info" : "warn",
        summary: result.requiresTwoFactor
          ? `Apple ID ${email} requires 2FA verification`
          : `Apple ID login failed (${email || "unknown"}): ${result.msg || "error"}`,
        detail: {
          ok: false,
          email,
          requiresTwoFactor: Boolean(result.requiresTwoFactor),
          msg: result.msg,
        },
      });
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
        logAdmin({
          action: "admin.account.import",
          status: result.status || 200,
          sourceId: result.account.id,
          region: result.account.region,
          summary: `Imported native account ${result.account.username} (${result.account.region.toUpperCase()})`,
          detail: {
            ok: true,
            accountId: result.account.id,
            username: result.account.username,
            region: result.account.region,
            storefront: result.account.storefront,
          },
        });
        return jsonReply(result.status || 200, { ...result, overview: await this.buildOverviewPayload() });
      }
      logAdmin({
        action: "admin.account.import",
        status: result.status || 400,
        level: "warn",
        summary: `Native account import failed: ${result.msg || "invalid credentials"}`,
        detail: { ok: false, msg: result.msg },
      });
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
        logAdmin({
          action: "admin.account.delete",
          status: 200,
          sourceId: id,
          summary: `Removed native account ${id}`,
          detail: { id },
        });
        return jsonReply(200, { ok: true, overview: await this.buildOverviewPayload() });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logAdmin({
          action: "admin.account.delete",
          status: 400,
          sourceId: id,
          summary: `Remove native account failed: ${msg}`,
          detail: { id, error: msg },
        });
        return jsonReply(400, { ok: false, msg });
      }
    }

    if (path === "/admin/accounts/check" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "");
      try {
        const result = await this.nativeEngine.checkAccount(id);
        logAdmin({
          action: "admin.account.check",
          status: 200,
          level: result.valid ? "info" : "warn",
          sourceId: id,
          summary: `Checked native account ${id}: ${result.valid ? "valid" : "invalid"}`,
          detail: { id, valid: result.valid, subscription: result.subscription ?? null },
        });
        return jsonReply(200, { ok: true, ...result });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logAdmin({
          action: "admin.account.check",
          status: 400,
          sourceId: id,
          summary: `Account check failed (${id}): ${msg}`,
          detail: { id, error: msg },
        });
        return jsonReply(400, { ok: false, msg });
      }
    }

    if (path === "/admin/accounts/export" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "");
      try {
        const exported = await this.nativeEngine.exportAccount(id);
        logAdmin({
          action: "admin.account.export",
          status: 200,
          level: "warn",
          sourceId: id,
          summary: `Exported credentials JSON for ${id}`,
          detail: { id },
        });
        return jsonReply(200, { ok: true, ...exported });
      } catch (err) {
        return jsonReply(400, { ok: false, msg: err instanceof Error ? err.message : String(err) });
      }
    }

    if (path === "/admin/accounts/slots" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "");
      try {
        const slots = await this.nativeEngine.listDeviceSlots(id);
        logAdmin({
          action: "admin.account.slots",
          status: 200,
          sourceId: id,
          summary: `Listed device slots for ${id}`,
          detail: { id, slotCount: Array.isArray((slots as { slots?: unknown[] })?.slots) ? (slots as { slots: unknown[] }).slots.length : undefined },
        });
        return jsonReply(200, { ok: true, slots });
      } catch (err) {
        return jsonReply(400, { ok: false, msg: err instanceof Error ? err.message : String(err) });
      }
    }

    if (path === "/admin/accounts/slots/remove" && method === "POST") {
      const body = await readJson();
      const id = String(body.id || "");
      if (!body.guid) return jsonReply(400, { ok: false, msg: "Missing device guid" });
      try {
        const slots = await this.nativeEngine.removeDeviceSlot(id, String(body.guid));
        logAdmin({
          action: "admin.account.slots.remove",
          status: 200,
          sourceId: id,
          summary: `Removed device slot ${String(body.guid)} from ${id}`,
          detail: { id, guid: String(body.guid) },
        });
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
    if (this.logBackup.enabled) {
      this.runInBackground(this.logBackup.maybeTriggerPreTruncation());
      this.eventLogs.sweep(now, { protectUnbackedUp: true });
    } else {
      this.eventLogs.sweep(now);
    }
    this.l2.sweep(now);
  }
}

export class HiroManager {
  private readonly coordinator: HiroManagerCoordinator;

  constructor(
    ctx: {
      storage?: { sql?: SqlStorageLike } & DurableObjectAlarmStorageLike;
      waitUntil?(promise: Promise<unknown>): void;
    },
    env: WorkerEnv,
  ) {
    this.coordinator = new HiroManagerCoordinator(env, {
      sql: ctx?.storage?.sql ?? null,
      alarmStorage: ctx?.storage ?? null,
      waitUntil: ctx?.waitUntil ? (p) => ctx.waitUntil!(p) : undefined,
    });
  }

  async fetch(request: Request): Promise<Response> {
    return this.coordinator.handle(request);
  }

  async alarm(): Promise<void> {
    await this.coordinator.handleAlarm();
  }
}
