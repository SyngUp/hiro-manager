import type { StateStore } from "amcore-hiro-ts";
import { CatalogProbe } from "./catalog-probe.ts";
import {
  CONNECT_TICKET_MAX_GLOBAL,
  CONNECT_TICKET_MAX_PER_USER,
  CONNECT_TICKET_TTL_MS,
  computeStatusLimitsFromConfig,
  generateConnectTicket,
  injectStatusLimits,
  isValidConnectTicketFormat,
} from "./connect-protocol.ts";
import {
  RelaySourceStore,
  RuntimeConfigStore,
  SourceMetaStore,
  SqliteStateStore,
  normalizeRegionsList,
  resolveEffectiveConfig,
  resolveTargetKeyFormatForOutput,
  type SourceScalingSample,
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
  INTERNAL_OUTPUT_FLAGS,
  isNativeOnlyRouteKind,
  parseBridgeUrl,
  parseWrapperRoute,
  positiveInt,
  validateLicenseBody,
  type WrapperRouteKind,
} from "./policy.ts";
import { TelemetryStore, type EdgeHitBatchItem, type TelemetryRange } from "./telemetry.ts";
import {
  TG_BOT_COMMANDS,
  TgBotController,
  isTgBotConfigured,
  isTgWebhookConfigured,
  type TelegramUpdate,
  type TgPoolStatusSnapshot,
} from "./tg-bot.ts";
import {
  TgAccessStore,
  computeEffectiveUserLimits,
  formatTgUserLabel,
  resolveKeyEncryptionSecret,
} from "./tg-store.ts";
import { compactKeyResponse } from "./transform.ts";
import type {
  AccessProfile,
  DpopState,
  DurableObjectAlarmStorageLike,
  EffectiveConfig,
  KeyFormat,
  OutputCapabilitiesConfig,
  RelayResult,
  SqlStorageLike,
  StoredRuntimeConfig,
  UnifiedSource,
  WorkerEnv,
} from "./types.ts";
import { decodeCompactAesBytes, synthesizeX86Template } from "./whitebox-rekey.ts";
import { WorkersHttpClient, type TcpConnectFn, type TlsConnectFn } from "./workers-http.ts";

export { parseBridgeUrl };

const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;
const DEFAULT_PLAYBACK_TIMEOUT_MS = 10_000;
const DEFAULT_OTHER_TIMEOUT_MS = 12_000;
const DEFAULT_PLAYBACK_SLOT_WAIT_MS = 2_000;
const DEFAULT_MAX_RETRY_ATTEMPTS = 3;
const DEFAULT_RETRY_BUDGET_MS = 18_000;
const DEFAULT_ABANDONED_HOLD_MS = 15_000;
const MAX_IP_WAITERS = 8;
const DEFAULT_INTERNAL_IP_CONCURRENCY = 2;
const MAX_INTERNAL_IP_WAITERS = 0;
const MAX_USER_WAITERS = 32;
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
  host?: string;
  country?: string;
  colo?: string;
  asn?: number | null;
  ray?: string;
  origin?: string;
  fetchSite?: string;
  dpopState?: DpopState;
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
    ...(obj.host ? { host: String(obj.host) } : {}),
    ...(obj.country ? { country: String(obj.country) } : {}),
    ...(obj.colo ? { colo: String(obj.colo) } : {}),
    ...(typeof obj.asn === "number" ? { asn: obj.asn } : {}),
    ...(obj.ray ? { ray: String(obj.ray) } : {}),
    ...(obj.origin ? { origin: String(obj.origin) } : {}),
    ...(obj.dpopState === "valid" || obj.dpopState === "missing" || obj.dpopState === "invalid"
      ? { dpopState: obj.dpopState } : {}),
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
  output: OutputCapabilitiesConfig,
): EffectiveStatusCapabilities {
  const enabled = allSources.filter((s) => s.enabled);
  const hasAny = enabled.length > 0;
  const hasNative = enabled.some((s) => s.kind === "native");
  const webPlayback = output.webPlayback !== false && hasAny;
  const license = output.license !== false && hasAny;
  const mvFairPlayKey = output.mvFairPlayKey !== false && output.aes128cbc && hasNative;
  const classic = output.classic !== false && hasNative;
  return {
    key: true,
    keyFormats: output.keyFormats,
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
  readonly tgStore: TgAccessStore;
  readonly tgBot: TgBotController;

  private readonly globalSem: Semaphore;
  private readonly ipSemaphores = new Map<string, Semaphore>();
  private readonly internalIpSemaphores = new Map<string, Semaphore>();
  private readonly ipSecond = new Map<string, number[]>();
  private readonly ipMinute = new Map<string, number[]>();
  private readonly userSemaphores = new Map<string, Semaphore>();
  private readonly userSecond = new Map<string, number[]>();
  private readonly userMinute = new Map<string, number[]>();
  private readonly globalMinute: number[] = [];
  private readonly rateLimitLogThrottle = new Map<string, { lastLoggedAt: number; suppressed: number }>();
  private readonly connectTickets = new Map<
    string,
    { tgUserId: string; keyHash: string; createdAt: number; expiresAt: number }
  >();
  private cachedSourceSamples: SourceScalingSample[] = [];
  private sourceSamplesReady = false;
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

    this.tgStore = new TgAccessStore(sql);
    this.tgBot = new TgBotController({
      tgStore: this.tgStore,
      nativeEngine: this.nativeEngine,
      env: this.env,
      getEffectiveConfig: () => this.effectiveConfig(),
      getKeySecret: () => resolveKeyEncryptionSecret(this.env),
      getPoolStatusSnapshot: () => this.buildTgPoolStatusSnapshot(),
      issueConnectTicket: (tgUserId) => this.issueConnectTicket(tgUserId),
      revokeConnectTickets: (tgUserId) => this.revokeConnectTicketsForUser(tgUserId),
      onSourceActivated: (accountId) => {
        this.sourceMeta.setEnabled(accountId, true);
        this.eafp.resetSource(accountId);
        this.sourceSamplesReady = false;
      },
      onSourceRemoved: (accountId) => {
        this.sourceMeta.delete(accountId);
        this.eafp.resetSource(accountId);
        this.telemetry.deleteSource(accountId);
        const cfg = this.configStore.load();
        if (cfg.defaultSourceId === accountId) {
          this.configStore.save({ defaultSourceId: "" });
        }
        this.sourceSamplesReady = false;
      },
      onAuthChanged: () => {
        this.configStore.bumpAuthEpoch();
      },
      onCacheChanged: () => {
        this.configStore.bumpStatusEpoch();
      },
      logEvent: (entry) => {
        const ts = this.now();
        this.eventLogs.append({ ts, ...entry }, ts);
        this.noteLogsWritten(1);
      },
      fetchImpl: this.fetchImpl,
      now: this.now,
    });

    const effective = this.effectiveConfig();
    this.globalSem = new Semaphore(effective.limits.globalConcurrency, MAX_GLOBAL_WAITERS);
  }

  effectiveConfig(sources?: ReadonlyArray<SourceScalingSample>): EffectiveConfig {
    return resolveEffectiveConfig(
      this.env,
      this.configStore.load(),
      sources ?? this.cachedSourceSamples,
    );
  }

  private async ensureSourceSamples(): Promise<void> {
    if (this.sourceSamplesReady) return;
    await this.listUnifiedSources();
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
    const ownersById = new Map(this.tgStore.listAccountOwners().map((o) => [o.accountId, o]));
    const usersById = new Map(this.tgStore.listUsers().map((u) => [u.tgUserId, u]));
    const sources: UnifiedSource[] = [];

    for (const acc of nativeAccounts) {
      const owner = ownersById.get(acc.id);
      const ownerUser = owner ? usersById.get(owner.tgUserId) : undefined;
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
        ...(owner
          ? {
              ownerTgUserId: owner.tgUserId,
              ownerTgUsername: ownerUser?.tgUsername || "",
              ownerStatus: owner.status,
            }
          : {}),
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
    this.cachedSourceSamples = sources.map((s) => ({
      kind: s.kind,
      enabled: s.enabled,
      limits: s.limits,
    }));
    this.sourceSamplesReady = true;
    this.syncLimits(this.effectiveConfig(this.cachedSourceSamples));
    return sources;
  }

  private async buildOverviewPayload(range: TelemetryRange = "24h"): Promise<Record<string, unknown>> {
    this.sweepIfNeeded();
    const sources = await this.listUnifiedSources();
    const eff = this.effectiveConfig(sources);
    const now = this.now();
    const cache = this.l2.stats(now);
    pruneWindow(this.globalMinute, now - MINUTE_MS);
    const telemetry = this.telemetry.query(range, now);
    const tgUsers = this.tgStore.listUsersForAdmin(now, eff.publicLimits, eff.limits.globalConcurrency);
    const sponsorCount = tgUsers.filter((u) => u.effectiveTier === "sponsor" && !u.banned).length;
    const linkedAccountCount = this.tgStore.listAccountOwners().filter((o) => o.status === "active").length;
    return {
      ok: true,
      routingStrategy: eff.routingStrategy,
      cacheEpoch: eff.cacheEpoch,
      statusEpoch: eff.statusEpoch,
      authEpoch: eff.authEpoch,
      output: eff.output,
      publicOutput: eff.publicOutput,
      access: {
        allowedOrigins: eff.allowedOrigins,
        enforceOrigin: eff.enforceOrigin,
        demoSessionRequired: eff.demoSessionRequired,
        demoDpopRequired: eff.demoDpopRequired,
        demoUnverifiedIpPerDay: eff.demoUnverifiedIpPerDay,
        demoUnverifiedIpTotalPerDay: eff.demoUnverifiedIpTotalPerDay,
        demoSessionEpoch: eff.demoSessionEpoch,
        publicApiHosts: eff.publicApiHosts,
        publicApiBaseUrl: eff.publicApiBaseUrl,
        tgBotUsername: eff.tgBotUsername,
      },
      limits: eff.limits,
      publicLimits: eff.publicLimits,
      tg: {
        botConfigured: isTgBotConfigured(this.env),
        webhookConfigured: isTgWebhookConfigured(this.env),
        userCount: tgUsers.length,
        sponsorCount,
        linkedAccountCount,
        activeUsersToday: this.tgStore.countActiveTgUsersToday(now),
      },
      overrides: {
        allowedOrigins: eff.stored.allowedOrigins,
        enforceOrigin: eff.stored.enforceOrigin,
        demoSessionRequired: eff.stored.demoSessionRequired,
        demoDpopRequired: eff.stored.demoDpopRequired,
        demoUnverifiedIpPerDay: eff.stored.demoUnverifiedIpPerDay,
        demoUnverifiedIpTotalPerDay: eff.stored.demoUnverifiedIpTotalPerDay,
        demoSessionEpoch: eff.stored.demoSessionEpoch,
        publicApiHosts: eff.stored.publicApiHosts,
        publicApiBaseUrl: eff.stored.publicApiBaseUrl,
        tgBotUsername: eff.stored.tgBotUsername,
        ipEdgeQps: eff.stored.ipEdgeQps,
        ipOriginQps: eff.stored.ipOriginQps,
        ipPerMinute: eff.stored.ipPerMinute,
        ipPerDay: eff.stored.ipPerDay,
        ipTotalPerDay: eff.stored.ipTotalPerDay,
        ipConcurrency: eff.stored.ipConcurrency,
        globalConcurrency: eff.stored.globalConcurrency,
        globalPerMinute: eff.stored.globalPerMinute,
        publicUserEdgeQps: eff.stored.publicUserEdgeQps,
        publicUserOriginQps: eff.stored.publicUserOriginQps,
        publicUserPerMinute: eff.stored.publicUserPerMinute,
        publicUserPerDay: eff.stored.publicUserPerDay,
        publicUserLicensePerDay: eff.stored.publicUserLicensePerDay,
        publicUserTotalPerDay: eff.stored.publicUserTotalPerDay,
        publicUserConcurrency: eff.stored.publicUserConcurrency,
        publicInvalidKeyQps: eff.stored.publicInvalidKeyQps,
        publicSponsorMultiplier: eff.stored.publicSponsorMultiplier,
        publicSponsorRateMultiplier: eff.stored.publicSponsorRateMultiplier,
        publicMaxAccountsPerUser: eff.stored.publicMaxAccountsPerUser,
      },
      metrics: {
        cache,
        activeGlobalInFlight: this.globalSem.active,
        globalMissLastMinute: this.globalMinute.length,
        activeClients24h:
          this.tgStore.countActiveIpClientsToday(now) + this.tgStore.countActiveTgUsersToday(now),
        inflightFlights: this.inflight.size,
      },
      telemetry,
      sources,
      bans: this.tgStore.listActiveBans(now),
    };
  }

  async handle(request: Request): Promise<Response> {
    this.scheduleBackupChecksIfNeeded();
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/relay") return this.handleRelay(request);
    if (path === "/meta") return this.handleEdgeMeta();
    if (path === "/auth/verify") return this.handleAuthVerify(request);
    if (path === "/connect/redeem") return this.handleConnectRedeem(request);
    if (path === "/tg/webhook") return this.handleTgWebhook(request);
    if (path === "/bans/auto") return this.handleAutoBan(request);
    if (path === "/quota/edge") return this.handleEdgeQuotaBatch(request);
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

  private async handleEdgeQuotaBatch(request: Request): Promise<Response> {
    if (request.method.toUpperCase() !== "POST") {
      return jsonReply(405, { ok: false, msg: "Method not allowed" });
    }
    try {
      const body = (await request.json()) as { items?: Array<{ subject: string; count: number }> };
      if (Array.isArray(body?.items)) {
        this.tgStore.recordEdgeTotalsBatch(body.items, this.now());
      }
      return jsonReply(200, { ok: true });
    } catch {
      return jsonReply(400, { ok: false, msg: "Invalid quota batch" });
    }
  }

  private consumeRateLimitLogWindow(
    key: string,
    nowMs: number,
    windowMs = 60_000,
  ): { shouldLog: boolean; suppressed: number } {
    const existing = this.rateLimitLogThrottle.get(key);
    if (!existing) {
      if (this.rateLimitLogThrottle.size >= 2048) {
        const oldest = this.rateLimitLogThrottle.keys().next().value;
        if (oldest !== undefined) this.rateLimitLogThrottle.delete(oldest);
      }
      this.rateLimitLogThrottle.set(key, { lastLoggedAt: nowMs, suppressed: 0 });
      return { shouldLog: true, suppressed: 0 };
    }
    if (nowMs - existing.lastLoggedAt < windowMs) {
      existing.suppressed++;
      return { shouldLog: false, suppressed: existing.suppressed };
    }
    const suppressed = existing.suppressed;
    existing.lastLoggedAt = nowMs;
    existing.suppressed = 0;
    return { shouldLog: true, suppressed };
  }

  private async handleAutoBan(request: Request): Promise<Response> {
    if (request.method.toUpperCase() !== "POST") {
      return jsonReply(405, { ok: false, msg: "Method not allowed" });
    }
    try {
      const body = (await request.json()) as {
        clientKey?: unknown;
        clientIp?: unknown;
        reason?: unknown;
        limitKind?: unknown;
        burstCount?: unknown;
      };
      const rawKey = String(body?.clientKey || body?.clientIp || "").trim();
      if (!rawKey) return jsonReply(400, { ok: false, msg: "Missing clientKey" });
      const now = this.now();
      const reason = String(body?.reason || "").trim() || "Repeated 429 burst";
      const ban = this.tgStore.recordAutoBanStrike(rawKey, reason, now);
      if (!ban) return jsonReply(400, { ok: false, msg: "Invalid clientKey" });
      const durationHours = ban.expiresAt > 0 ? Math.max(1, Math.round((ban.expiresAt - now) / 3_600_000)) : 0;
      this.eventLogs.append(
        {
          ts: now,
          category: "admin",
          level: "warn",
          action: "auto.ip.ban",
          status: 403,
          clientIp: String(body?.clientIp || ban.clientKey),
          summary: `Auto-banned ${ban.clientKey} (${durationHours > 0 ? `${durationHours}h` : "permanent"}, strike #${ban.strikeCount}): ${reason}`,
          detail: {
            clientKey: ban.clientKey,
            source: ban.source,
            strikeCount: ban.strikeCount,
            expiresAt: ban.expiresAt,
            reason,
            limitKind: body?.limitKind ? String(body.limitKind) : undefined,
            burstCount: typeof body?.burstCount === "number" ? body.burstCount : undefined,
          },
        },
        now,
      );
      this.noteLogsWritten(1);
      return jsonReply(200, { ok: true, ban });
    } catch {
      return jsonReply(400, { ok: false, msg: "Invalid JSON body" });
    }
  }

  private async handleEdgeMeta(): Promise<Response> {
    await this.ensureSourceSamples();
    const eff = this.effectiveConfig();
    const now = this.now();
    const dailyTotalBlocked = this.tgStore.listDailyTotalExceededSubjects(
      now,
      eff.limits.ipTotalPerDay,
      eff.publicLimits,
      eff.limits.globalConcurrency,
    );
    const dailyMissBlocked = this.tgStore.listDailyMissExceededSubjects(
      now,
      eff.limits.ipPerDay,
      eff.publicLimits,
      eff.limits.globalConcurrency,
    );
    const bannedClients = this.tgStore.listActiveBanKeys(now);
    const hasUnverifiedGrace =
      eff.demoSessionRequired && eff.demoUnverifiedIpPerDay > 0 && eff.demoUnverifiedIpTotalPerDay > 0;
    const unverifiedDailyTotalBlocked = hasUnverifiedGrace
      ? this.tgStore.listIpDailyTotalExceeded(now, eff.demoUnverifiedIpTotalPerDay)
      : undefined;
    const unverifiedDailyMissBlocked = hasUnverifiedGrace
      ? this.tgStore.listIpDailyMissExceeded(now, eff.demoUnverifiedIpPerDay)
      : undefined;
    return jsonReply(200, {
      cacheEpoch: eff.cacheEpoch,
      statusEpoch: eff.statusEpoch,
      authEpoch: eff.authEpoch,
      allowedOrigins: eff.allowedOrigins,
      enforceOrigin: eff.enforceOrigin,
      demoSessionRequired: eff.demoSessionRequired,
      demoDpopRequired: eff.demoDpopRequired,
      demoUnverifiedIpPerDay: eff.demoUnverifiedIpPerDay,
      demoUnverifiedIpTotalPerDay: eff.demoUnverifiedIpTotalPerDay,
      demoSessionEpoch: eff.demoSessionEpoch,
      publicApiHosts: eff.publicApiHosts,
      publicApiBaseUrl: eff.publicApiBaseUrl,
      tgBotUsername: eff.tgBotUsername,
      output: eff.output,
      publicOutput: eff.publicOutput,
      limits: {
        ipEdgeQps: eff.limits.ipEdgeQps,
        ipOriginQps: eff.limits.ipOriginQps,
        ipPerMinute: eff.limits.ipPerMinute,
        ipConcurrency: eff.limits.ipConcurrency,
        ipTotalPerDay: eff.limits.ipTotalPerDay,
        globalConcurrency: eff.limits.globalConcurrency,
      },
      publicLimits: {
        userEdgeQps: eff.publicLimits.userEdgeQps,
        userOriginQps: eff.publicLimits.userOriginQps,
        userPerMinute: eff.publicLimits.userPerMinute,
        userConcurrency: eff.publicLimits.userConcurrency,
        userTotalPerDay: eff.publicLimits.userTotalPerDay,
        invalidKeyQps: eff.publicLimits.invalidKeyQps,
        sponsorMultiplier: eff.publicLimits.sponsorMultiplier,
        sponsorRateMultiplier: eff.publicLimits.sponsorRateMultiplier,
      },
      dailyTotalBlocked,
      dailyMissBlocked,
      ...(unverifiedDailyTotalBlocked ? { unverifiedDailyTotalBlocked } : {}),
      ...(unverifiedDailyMissBlocked ? { unverifiedDailyMissBlocked } : {}),
      bannedClients,
    });
  }

  private async handleAuthVerify(request: Request): Promise<Response> {
    if (request.method.toUpperCase() !== "POST") {
      return jsonReply(405, { ok: false, msg: "Method not allowed" });
    }
    let body: { apiKey?: unknown };
    try {
      body = (await request.json()) as { apiKey?: unknown };
    } catch {
      return jsonReply(400, { ok: false, msg: "Invalid JSON body" });
    }
    await this.ensureSourceSamples();
    const res = await this.tgStore.verifyApiKey(String(body?.apiKey || ""));
    const eff = this.effectiveConfig();
    if (!res.ok) {
      return jsonReply(res.status, { ok: false, msg: res.msg, banned: Boolean(res.banned), authEpoch: eff.authEpoch });
    }
    const now = this.now();
    this.tgStore.touchLastUsed(res.user.tgUserId, now);
    const userLimits = computeEffectiveUserLimits(
      res.effectiveTier,
      eff.publicLimits,
      eff.limits.globalConcurrency,
    );
    const dailyTotalCheck = this.tgStore.checkUserDailyTotalAllowed(res.user.tgUserId, userLimits, now);
    const dailyMissExceeded = !userLimits.unlimited && dailyTotalCheck.usage.totalMiss >= userLimits.perDay;
    return jsonReply(200, {
      ok: true,
      tgUserId: res.user.tgUserId,
      tgUsername: res.user.tgUsername,
      tgDisplayName: res.user.tgDisplayName,
      userLabel: formatTgUserLabel(res.user),
      tier: res.effectiveTier,
      authEpoch: eff.authEpoch,
      dailyTotalExceeded: !dailyTotalCheck.ok,
      dailyMissExceeded,
    });
  }

  private sweepConnectTickets(nowMs = this.now()): void {
    for (const [ticket, rec] of this.connectTickets) {
      if (rec.expiresAt <= nowMs) this.connectTickets.delete(ticket);
    }
  }

  private revokeConnectTicketsForUser(tgUserId: string): void {
    const uid = String(tgUserId || "").trim();
    if (!uid) return;
    for (const [ticket, rec] of this.connectTickets) {
      if (rec.tgUserId === uid) this.connectTickets.delete(ticket);
    }
  }

  issueConnectTicket(tgUserId: string): string | null {
    const uid = String(tgUserId || "").trim();
    if (!uid) return null;
    const nowMs = this.now();
    this.sweepConnectTickets(nowMs);
    const user = this.tgStore.getUser(uid);
    if (!user || user.banned || !user.apiKeyHash) return null;

    const userTickets: Array<[string, number]> = [];
    for (const [t, rec] of this.connectTickets) {
      if (rec.tgUserId === uid) userTickets.push([t, rec.createdAt]);
    }
    if (userTickets.length >= CONNECT_TICKET_MAX_PER_USER) {
      userTickets.sort((a, b) => a[1] - b[1]);
      while (userTickets.length >= CONNECT_TICKET_MAX_PER_USER) {
        const oldest = userTickets.shift();
        if (oldest) this.connectTickets.delete(oldest[0]);
      }
    }
    while (this.connectTickets.size >= CONNECT_TICKET_MAX_GLOBAL) {
      const oldestKey = this.connectTickets.keys().next().value;
      if (!oldestKey) break;
      this.connectTickets.delete(oldestKey);
    }

    const ticket = generateConnectTicket();
    this.connectTickets.set(ticket, {
      tgUserId: uid,
      keyHash: user.apiKeyHash,
      createdAt: nowMs,
      expiresAt: nowMs + CONNECT_TICKET_TTL_MS,
    });
    return ticket;
  }

  private async handleConnectRedeem(request: Request): Promise<Response> {
    if (request.method.toUpperCase() !== "POST") {
      return jsonReply(405, { code: 405, msg: "Method not allowed" });
    }
    let body: { ticket?: unknown };
    try {
      body = (await request.json()) as { ticket?: unknown };
    } catch {
      return jsonReply(400, { code: 400, msg: "Invalid JSON body" });
    }
    const ticket = String(body?.ticket || "").trim();
    if (!isValidConnectTicketFormat(ticket)) {
      return jsonReply(400, { code: 400, msg: "Invalid connect ticket format" });
    }

    const nowMs = this.now();
    this.sweepConnectTickets(nowMs);
    const rec = this.connectTickets.get(ticket);
    if (!rec || rec.expiresAt <= nowMs) {
      this.connectTickets.delete(ticket);
      return jsonReply(410, {
        code: 410,
        msg: "Connect ticket expired or already used; send /mykey in Telegram for a new link",
      });
    }
    // Single-use burn immediately before decrypting or replying.
    this.connectTickets.delete(ticket);

    const user = this.tgStore.getUser(rec.tgUserId);
    if (!user || user.apiKeyHash !== rec.keyHash) {
      return jsonReply(410, {
        code: 410,
        msg: "Connect ticket is no longer valid; send /mykey in Telegram for a new link",
      });
    }
    if (user.banned) {
      return jsonReply(403, {
        code: 403,
        msg: user.banReason ? `Access suspended: ${user.banReason}` : "Access suspended",
      });
    }

    const plainKey = await this.tgStore.getDecryptedKey(user.tgUserId, resolveKeyEncryptionSecret(this.env));
    if (!plainKey) {
      return jsonReply(500, {
        code: 500,
        msg: "Stored API key cannot be decrypted; send /revoke in Telegram to issue a new key",
      });
    }

    await this.ensureSourceSamples();
    const eff = this.effectiveConfig();
    const tier = this.tgStore.getEffectiveTier(user);
    const limits = computeStatusLimitsFromConfig("public", tier, eff.limits, eff.publicLimits);
    const rawBase = String(eff.publicApiBaseUrl || "").trim().replace(/\/+$/, "");
    const firstHost = String(eff.publicApiHosts || "")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .find(Boolean);
    const address = /^https?:\/\//i.test(rawBase)
      ? rawBase
      : firstHost
        ? /^https?:\/\//i.test(firstHost)
          ? firstHost.replace(/\/+$/, "")
          : `https://${firstHost}`
        : "https://hm.amdl.dev";

    this.tgStore.touchLastUsed(user.tgUserId, nowMs);
    this.eventLogs.append(
      {
        ts: nowMs,
        category: "admin",
        level: "info",
        action: "tg.connect.redeem",
        method: "POST",
        path: "/connect/redeem",
        status: 200,
        summary: `AMDL connect ticket redeemed (${formatTgUserLabel(user)}, ${tier})`,
        detail: {
          tgUserId: user.tgUserId,
          userLabel: formatTgUserLabel(user),
          tier,
          address,
        },
      },
      nowMs,
    );
    this.noteLogsWritten(1);

    return jsonReply(200, {
      code: 0,
      msg: "",
      data: {
        address,
        token: plainKey,
        name: "Hiro Manager Relay",
        tier,
        limits,
      },
    });
  }

  private async handleTgWebhook(request: Request): Promise<Response> {
    if (request.method.toUpperCase() !== "POST") {
      return jsonReply(405, { ok: false, msg: "Method not allowed" });
    }
    let update: TelegramUpdate;
    try {
      update = (await request.json()) as TelegramUpdate;
    } catch {
      return jsonReply(400, { ok: false, msg: "Invalid Telegram update JSON" });
    }
    await this.ensureSourceSamples();
    const result = await this.tgBot.handleWebhookUpdate(update);
    if (!this.sourceSamplesReady) {
      await this.listUnifiedSources();
    }
    const headers: Record<string, string> = {};
    if (result.invalidateMeta) headers["x-tg-invalidate-meta"] = "1";
    return jsonReply(200, { ok: result.ok, action: result.action }, headers);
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
    const accessProfile: AccessProfile =
      payload?.accessProfile === "public"
        ? "public"
        : payload?.accessProfile === "internal"
          ? "internal"
          : "demo";
    const isInternalProfile = accessProfile === "internal";
    const internalClient = isInternalProfile
      ? String(payload?.internalClient || "internal").trim().slice(0, 64) || "internal"
      : "";
    const internalIpConcurrency = isInternalProfile
      ? positiveInt(payload?.internalIpConcurrency ?? this.env.INTERNAL_IP_CONCURRENCY, DEFAULT_INTERNAL_IP_CONCURRENCY)
      : 0;
    const authUserId = String(payload?.authUserId || "").trim();
    const demoUnverified = accessProfile === "demo" && Boolean(payload?.demoUnverified);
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

    if (isInternalProfile && routeKind !== "key" && routeKind !== "prefetch-key" && routeKind !== "lyrics") {
      return jsonReply(404, { code: 404, msg: "Endpoint not available" });
    }

    await this.ensureSourceSamples();
    let eff = this.effectiveConfig();
    const profileOutput =
      accessProfile === "public"
        ? eff.publicOutput
        : isInternalProfile
          ? INTERNAL_OUTPUT_FLAGS
          : eff.output;
    this.syncLimits(eff);
    this.sweepIfNeeded();

    const authUserObj = accessProfile === "public" && authUserId ? this.tgStore.getUser(authUserId) : null;
    const authUserLabel = isInternalProfile
      ? internalClient
      : authUserObj
        ? formatTgUserLabel(authUserObj)
        : authUserId
          ? `tg:${authUserId}`
          : "";
    const authUserTier = authUserObj ? this.tgStore.getEffectiveTier(authUserObj) : "";
    const telemetryClientKey =
      accessProfile === "public" && authUserId
        ? `tg:${authUserId}`
        : isInternalProfile
          ? `internal:${internalClient}:${clientKey}`
          : clientKey;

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
            accessProfile,
            authKind: accessProfile === "public"
              ? "api-key"
              : isInternalProfile
                ? "service-binding"
                : demoUnverified
                  ? "demo-unverified"
                  : reqMeta.dpopState
                    ? "demo-session"
                    : "origin",
            ...(internalClient ? { internalClient } : {}),
            ...(authUserId ? { userId: `tg:${authUserId}`, tgUserId: authUserId } : {}),
            ...(authUserObj?.tgUsername ? { tgUsername: authUserObj.tgUsername } : {}),
            ...(authUserObj?.tgDisplayName ? { tgDisplayName: authUserObj.tgDisplayName } : {}),
            ...(authUserLabel ? { userLabel: authUserLabel } : {}),
            ...(authUserTier ? { tier: authUserTier } : {}),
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
      (routeKind === "webplayback" && profileOutput.webPlayback === false) ||
      (routeKind === "license" && profileOutput.license === false) ||
      (routeKind === "mv-key" && profileOutput.mvFairPlayKey === false) ||
      (routeKind === "classic" && profileOutput.classic === false)
    ) {
      logRelay({
        level: "warn",
        status: 404,
        cacheState: "",
        summary: `404 ${routeKind} endpoint disabled (${accessProfile})`,
        detail: { rejectKind: "endpoint-disabled", accessProfile },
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
      const fmtCheck = resolveTargetKeyFormatForOutput(targetKeyFormat, profileOutput);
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
      if (!profileOutput.aes128cbc) {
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

    let publicUserLimits: ReturnType<typeof computeEffectiveUserLimits> | null = null;
    if (accessProfile === "public") {
      const tgUser = authUserId ? this.tgStore.getUser(authUserId) : null;
      if (!tgUser) {
        return jsonReply(401, { code: 401, msg: "Invalid API key" });
      }
      if (tgUser.banned) {
        return jsonReply(403, {
          code: 403,
          msg: tgUser.banReason ? `API key suspended: ${tgUser.banReason}` : "API key suspended",
        });
      }
      const nowMs = this.now();
      this.tgStore.touchLastUsed(tgUser.tgUserId, nowMs);
      const effectiveTier = this.tgStore.getEffectiveTier(tgUser);
      publicUserLimits = computeEffectiveUserLimits(
        effectiveTier,
        eff.publicLimits,
        eff.limits.globalConcurrency,
      );
      const totalCheck = this.tgStore.checkUserDailyTotalAllowed(tgUser.tgUserId, publicUserLimits, nowMs);
      if (!totalCheck.ok) {
        this.telemetry.recordEvent({
          nowMs,
          routeKind,
          kind: "rate-limited",
          clientKey: `tg:${tgUser.tgUserId}`,
          region,
          keyFormat: resolvedKeyFormat,
          accessProfile,
        });
        logRelay({
          level: "warn",
          status: 429,
          cacheState: "NONE",
          summary: `429 Daily total requests exceeded (tg:${tgUser.tgUserId})`,
          detail: {
            limitKind: "daily-total",
            retryAfterSec: totalCheck.retryAfterSec,
            tier: publicUserLimits.tier,
            totalRequests: totalCheck.usage.totalRequests,
            totalPerDay: publicUserLimits.totalPerDay,
          },
        });
        return jsonReply(
          429,
          { code: 429, msg: "Daily total request limit exceeded for this API key" },
          { "retry-after": String(totalCheck.retryAfterSec), "x-relay-limit-kind": "daily-total" },
        );
      }
    } else if (!isInternalProfile) {
      const nowMs = this.now();
      const effectiveIpTotalPerDay = demoUnverified ? eff.demoUnverifiedIpTotalPerDay : eff.limits.ipTotalPerDay;
      const totalCheck = this.tgStore.checkIpDailyTotalAllowed(clientKey, effectiveIpTotalPerDay, nowMs);
      if (!totalCheck.ok) {
        if (demoUnverified) {
          logRelay({
            level: "info",
            status: 401,
            cacheState: "NONE",
            summary: `401 Demo unverified total grace exhausted (${clientKey})`,
            detail: {
              limitKind: "demo-unverified-total",
              totalRequests: totalCheck.usage.totalRequests,
              demoUnverifiedIpTotalPerDay: effectiveIpTotalPerDay,
            },
          });
          return jsonReply(
            401,
            {
              code: 401,
              msg: "Demo unverified grace quota reached; complete Turnstile verification to continue",
              error: "refresh",
            },
            {
              "x-demo-auth": "refresh",
              "x-relay-limit-kind": "demo-unverified-total",
              "x-relay-unverified-total-exhausted": "1",
            },
          );
        }
        this.telemetry.recordEvent({
          nowMs,
          routeKind,
          kind: "rate-limited",
          clientKey,
          region,
          keyFormat: resolvedKeyFormat,
          accessProfile,
        });
        logRelay({
          level: "warn",
          status: 429,
          cacheState: "NONE",
          summary: `429 Daily total requests exceeded (${clientKey})`,
          detail: {
            limitKind: "daily-total",
            retryAfterSec: totalCheck.retryAfterSec,
            totalRequests: totalCheck.usage.totalRequests,
            totalPerDay: eff.limits.ipTotalPerDay,
          },
        });
        return jsonReply(
          429,
          { code: 429, msg: "Daily total request limit exceeded for this client" },
          { "retry-after": String(totalCheck.retryAfterSec), "x-relay-limit-kind": "daily-total" },
        );
      }
    }

    const recordTotalHit = () => {
      if (isInternalProfile) return;
      const nowMs = this.now();
      if (accessProfile === "public" && authUserId) {
        this.tgStore.incrementUserTotalRequests(authUserId, 1, nowMs);
      } else {
        this.tgStore.incrementIpTotalRequests(clientKey, 1, nowMs);
      }
    };

    const scopedFlightKey = noCache
      ? ""
      : routeKind === "status"
        ? `s${eff.statusEpoch}:${flightKey}`
        : `e${eff.cacheEpoch}:${flightKey}`;

    const finalizeRelayResult = (base: RelayResult): RelayResult => {
      let out = isKeyRoute ? renderKeyResultForFormat(base, resolvedKeyFormat) : base;
      if (routeKind === "status" && out.status === 200) {
        const statusLimits = computeStatusLimitsFromConfig(
          accessProfile,
          authUserTier,
          eff.limits,
          eff.publicLimits,
        );
        out = {
          ...out,
          bodyText: injectStatusLimits(out.bodyText, statusLimits),
        };
      }
      return out;
    };

    const respondDoHit = (hit: { status: number; contentType: string; bodyText: string; keyFormat: string; remainingSec: number }): Response => {
      recordTotalHit();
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
      const rendered = finalizeRelayResult(baseRes);
      const finalFmt = rendered.extraHeaders["x-relay-key-format"] || "";
      this.telemetry.recordEvent({
        nowMs: this.now(),
        routeKind,
        kind: "do-hit",
        clientKey: telemetryClientKey,
        region,
        keyFormat: finalFmt || resolvedKeyFormat,
        accessProfile,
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
      recordTotalHit();
      const canonical = await flight;
      const rendered = finalizeRelayResult(canonical);
      const srcHdr = rendered.extraHeaders["x-relay-source"] || "";
      const finalFmt = rendered.extraHeaders["x-relay-key-format"] || "";
      this.telemetry.recordEvent({
        nowMs: this.now(),
        routeKind,
        kind: "coalesced",
        clientKey: telemetryClientKey,
        region,
        keyFormat: finalFmt || resolvedKeyFormat,
        accessProfile,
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
      const l2Hit = await this.l2.get(scopedFlightKey, this.now());
      if (l2Hit) {
        return respondDoHit(l2Hit);
      }

      const existingFlight = this.inflight.get(scopedFlightKey);
      if (existingFlight) {
        return respondCoalesced(existingFlight);
      }
    }

    const sources = await this.listUnifiedSources();
    eff = this.effectiveConfig(sources);
    if (accessProfile === "public" && authUserId) {
      const tgUser = this.tgStore.getUser(authUserId);
      if (tgUser) {
        publicUserLimits = computeEffectiveUserLimits(
          this.tgStore.getEffectiveTier(tgUser),
          eff.publicLimits,
          eff.limits.globalConcurrency,
        );
      }
    }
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
      const l2AfterList = await this.l2.get(scopedFlightKey, this.now());
      if (l2AfterList) {
        return respondDoHit(l2AfterList);
      }
      const flightAfterList = this.inflight.get(scopedFlightKey);
      if (flightAfterList) {
        return respondCoalesced(flightAfterList);
      }
    }

    let releaseClient: ReleaseFn | null = null;
    if (accessProfile === "public" && authUserId && publicUserLimits) {
      if (!quotaExempt && !publicUserLimits.unlimited) {
        let userSem = this.userSemaphores.get(authUserId);
        if (!userSem) {
          userSem = new Semaphore(publicUserLimits.concurrency, MAX_USER_WAITERS);
          this.userSemaphores.set(authUserId, userSem);
        } else {
          userSem.setMax(publicUserLimits.concurrency);
        }
        releaseClient = await userSem.acquire();
        if (!releaseClient) {
          this.telemetry.recordEvent({
            nowMs: this.now(),
            routeKind,
            kind: "rate-limited",
            clientKey: `tg:${authUserId}`,
            region,
            keyFormat: resolvedKeyFormat,
            accessProfile,
          });
          logRelay({
            level: "warn",
            status: 429,
            cacheState: "MISS",
            summary: `429 User concurrency saturated (tg:${authUserId})`,
            detail: {
              limitKind: "user-concurrency",
              retryAfterSec: 2,
              limit: publicUserLimits.concurrency,
              tier: publicUserLimits.tier,
              activeGlobalInFlight: this.globalSem.active,
            },
          });
          return jsonReply(
            429,
            { code: 429, msg: "Too many concurrent requests for this API key" },
            { "retry-after": "2", "x-relay-limit-kind": "user-concurrency" },
          );
        }
      }
    } else if (isInternalProfile && !quotaExempt) {
      const semKey = `${internalClient}:${clientKey}`;
      let internalSem = this.internalIpSemaphores.get(semKey);
      if (!internalSem) {
        internalSem = new Semaphore(internalIpConcurrency, MAX_INTERNAL_IP_WAITERS);
        this.internalIpSemaphores.set(semKey, internalSem);
      } else {
        internalSem.setMax(internalIpConcurrency);
      }
      releaseClient = await internalSem.acquire();
      if (!releaseClient) {
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: "rate-limited",
          clientKey: telemetryClientKey,
          region,
          keyFormat: resolvedKeyFormat,
          accessProfile,
        });
        logRelay({
          level: "warn",
          status: 429,
          cacheState: "MISS",
          summary: `429 Internal IP concurrency saturated (${internalClient}:${clientKey})`,
          detail: {
            limitKind: "internal-ip-concurrency",
            retryAfterSec: 2,
            limit: internalIpConcurrency,
            activeGlobalInFlight: this.globalSem.active,
          },
        });
        return jsonReply(
          429,
          { code: 429, msg: "Too many concurrent requests from this client" },
          { "retry-after": "2", "x-relay-limit-kind": "internal-ip-concurrency" },
        );
      }
    } else if (!quotaExempt) {
      let ipSem = this.ipSemaphores.get(clientKey);
      if (!ipSem) {
        ipSem = new Semaphore(eff.limits.ipConcurrency, MAX_IP_WAITERS);
        this.ipSemaphores.set(clientKey, ipSem);
      } else {
        ipSem.setMax(eff.limits.ipConcurrency);
      }
      releaseClient = await ipSem.acquire();
      if (!releaseClient) {
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: "rate-limited",
          clientKey,
          region,
          keyFormat: resolvedKeyFormat,
          accessProfile,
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
          clientKey: telemetryClientKey,
          region,
          keyFormat: resolvedKeyFormat,
          accessProfile,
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

      if (quotaExempt) {
        recordTotalHit();
      } else {
        const nowMs = this.now();
        if (accessProfile === "public" && authUserId && publicUserLimits) {
          if (publicUserLimits.unlimited) {
            this.recordGlobalMinuteHit(nowMs);
            this.tgStore.recordDailyMiss(authUserId, routeKind, nowMs);
          } else {
            const retryUserQps = this.checkUserOriginQps(authUserId, publicUserLimits.originQps, nowMs);
          if (retryUserQps > 0) {
            releaseGlobal(0);
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey: `tg:${authUserId}`,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
            });
            logRelay({
              level: "warn",
              status: 429,
              cacheState: "MISS",
              summary: `429 User origin QPS exceeded (tg:${authUserId})`,
              detail: {
                limitKind: "user-qps",
                retryAfterSec: retryUserQps,
                tier: publicUserLimits.tier,
                originQps: publicUserLimits.originQps,
              },
            });
            return jsonReply(
              429,
              { code: 429, msg: "Origin QPS limit exceeded for this API key; retry shortly" },
              { "retry-after": String(retryUserQps), "x-relay-limit-kind": "user-qps" },
            );
          }

          const retryUserMin = this.checkUserMinuteQuota(authUserId, publicUserLimits.perMinute, nowMs);
          if (retryUserMin > 0) {
            releaseGlobal(0);
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey: `tg:${authUserId}`,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
            });
            logRelay({
              level: "warn",
              status: 429,
              cacheState: "MISS",
              summary: `429 User RPM quota exceeded (tg:${authUserId}, retry ${retryUserMin}s)`,
              detail: {
                limitKind: "user-per-minute",
                retryAfterSec: retryUserMin,
                tier: publicUserLimits.tier,
                perMinute: publicUserLimits.perMinute,
              },
            });
            return jsonReply(
              429,
              { code: 429, msg: "Rate limit exceeded for this API key; retry shortly" },
              { "retry-after": String(retryUserMin), "x-relay-limit-kind": "user-per-minute" },
            );
          }

          const dailyCheck = this.tgStore.checkDailyMissAllowed(authUserId, routeKind, publicUserLimits, nowMs);
          if (!dailyCheck.ok) {
            releaseGlobal(0);
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey: `tg:${authUserId}`,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
            });
            const rlWin = this.consumeRateLimitLogWindow(`tg:${authUserId}|${dailyCheck.limitKind}`, nowMs);
            if (rlWin.shouldLog) {
              logRelay({
                level: "warn",
                status: 429,
                cacheState: "MISS",
                summary: `429 ${dailyCheck.limitKind} exceeded (tg:${authUserId})${rlWin.suppressed > 0 ? ` (+${rlWin.suppressed} suppressed)` : ""}`,
                detail: {
                  limitKind: dailyCheck.limitKind,
                  retryAfterSec: dailyCheck.retryAfterSec,
                  ...(rlWin.suppressed > 0 ? { suppressedCount: rlWin.suppressed } : {}),
                  tier: publicUserLimits.tier,
                  totalMiss: dailyCheck.usage.totalMiss,
                  perDay: publicUserLimits.perDay,
                  licenseCount: dailyCheck.usage.licenseCount,
                  licensePerDay: publicUserLimits.licensePerDay,
                  totalRequests: dailyCheck.usage.totalRequests,
                  totalPerDay: publicUserLimits.totalPerDay,
                },
              });
            }
            return jsonReply(
              429,
              {
                code: 429,
                msg:
                  dailyCheck.limitKind === "daily-total"
                    ? "Daily total request limit exceeded for this API key"
                    : dailyCheck.limitKind === "user-license-per-day"
                      ? "Daily /license quota exceeded for this API key"
                      : "Daily cache-miss quota exceeded for this API key",
              },
              {
                "retry-after": String(dailyCheck.retryAfterSec),
                "x-relay-limit-kind": dailyCheck.limitKind,
                ...(dailyCheck.limitKind === "user-per-day" ? { "x-relay-daily-miss-exhausted": "1" } : {}),
                ...(dailyCheck.limitKind === "daily-total" ? { "x-relay-daily-total-exhausted": "1" } : {}),
              },
            );
          }

          const retryGlobal = this.checkGlobalMinuteQuota(eff.limits.globalPerMinute, nowMs);
          if (retryGlobal > 0) {
            releaseGlobal(0);
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey: `tg:${authUserId}`,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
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

          // All checks passed: record atomically across windows & persistent SQLite daily bucket.
            this.recordUserOriginSecond(authUserId, nowMs);
            this.recordUserMinuteHit(authUserId, nowMs);
            this.recordGlobalMinuteHit(nowMs);
            this.tgStore.recordDailyMiss(authUserId, routeKind, nowMs);
          }
        } else if (isInternalProfile) {
          const retryGlobal = this.checkGlobalMinuteQuota(eff.limits.globalPerMinute, nowMs);
          if (retryGlobal > 0) {
            releaseGlobal(0);
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey: telemetryClientKey,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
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
          this.recordGlobalMinuteHit(nowMs);
        } else {
          const retryIpQps = this.checkIpOriginQps(clientKey, eff.limits.ipOriginQps, nowMs);
          if (retryIpQps > 0) {
            releaseGlobal(0);
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
            });
            logRelay({
              level: "warn",
              status: 429,
              cacheState: "MISS",
              summary: `429 Per-IP origin QPS exceeded (${clientKey})`,
              detail: {
                limitKind: "ip-qps",
                retryAfterSec: retryIpQps,
                ipOriginQps: eff.limits.ipOriginQps,
              },
            });
            return jsonReply(
              429,
              { code: 429, msg: "Origin QPS limit exceeded for this client; retry shortly" },
              { "retry-after": String(retryIpQps), "x-relay-limit-kind": "ip-qps" },
            );
          }

          const retryIpMin = this.checkIpMinuteQuota(clientKey, eff.limits.ipPerMinute, nowMs);
          if (retryIpMin > 0) {
            releaseGlobal(0);
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
            });
            logRelay({
              level: "warn",
              status: 429,
              cacheState: "MISS",
              summary: `429 Per-IP quota exceeded (${clientKey}, retry ${retryIpMin}s)`,
              detail: {
                limitKind: "ip-quota",
                retryAfterSec: retryIpMin,
                ipPerMinute: eff.limits.ipPerMinute,
                ipPerDay: eff.limits.ipPerDay,
              },
            });
            return jsonReply(
              429,
              { code: 429, msg: "Rate limit exceeded for this client; retry shortly" },
              { "retry-after": String(retryIpMin), "x-relay-limit-kind": "ip-quota" },
            );
          }

          const effectiveIpPerDay = demoUnverified ? eff.demoUnverifiedIpPerDay : eff.limits.ipPerDay;
          const effectiveIpTotalPerDay = demoUnverified ? eff.demoUnverifiedIpTotalPerDay : eff.limits.ipTotalPerDay;
          const ipDailyCheck = this.tgStore.checkIpDailyMissAllowed(
            clientKey,
            effectiveIpPerDay,
            effectiveIpTotalPerDay,
            nowMs,
          );
          if (!ipDailyCheck.ok) {
            releaseGlobal(0);
            if (demoUnverified) {
              const isTotal = ipDailyCheck.limitKind === "daily-total";
              logRelay({
                level: "info",
                status: 401,
                cacheState: "MISS",
                summary: `401 Demo unverified grace exhausted (${clientKey})`,
                detail: {
                  limitKind: isTotal ? "demo-unverified-total" : "demo-unverified-miss",
                  totalMiss: ipDailyCheck.usage.totalMiss,
                  demoUnverifiedIpPerDay: effectiveIpPerDay,
                  totalRequests: ipDailyCheck.usage.totalRequests,
                  demoUnverifiedIpTotalPerDay: effectiveIpTotalPerDay,
                },
              });
              return jsonReply(
                401,
                {
                  code: 401,
                  msg: "Demo unverified grace quota reached; complete Turnstile verification to continue",
                  error: "refresh",
                },
                {
                  "x-demo-auth": "refresh",
                  "x-relay-limit-kind": isTotal ? "demo-unverified-total" : "demo-unverified-miss",
                  ...(isTotal
                    ? { "x-relay-unverified-total-exhausted": "1" }
                    : { "x-relay-unverified-miss-exhausted": "1" }),
                },
              );
            }
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
            });
            const rlWin = this.consumeRateLimitLogWindow(`ip:${clientKey}|${ipDailyCheck.limitKind}`, nowMs);
            if (rlWin.shouldLog) {
              logRelay({
                level: "warn",
                status: 429,
                cacheState: "MISS",
                summary: `429 ${ipDailyCheck.limitKind} exceeded (${clientKey})${rlWin.suppressed > 0 ? ` (+${rlWin.suppressed} suppressed)` : ""}`,
                detail: {
                  limitKind: ipDailyCheck.limitKind,
                  retryAfterSec: ipDailyCheck.retryAfterSec,
                  ...(rlWin.suppressed > 0 ? { suppressedCount: rlWin.suppressed } : {}),
                  totalMiss: ipDailyCheck.usage.totalMiss,
                  ipPerDay: eff.limits.ipPerDay,
                  totalRequests: ipDailyCheck.usage.totalRequests,
                  ipTotalPerDay: eff.limits.ipTotalPerDay,
                },
              });
            }
            return jsonReply(
              429,
              {
                code: 429,
                msg:
                  ipDailyCheck.limitKind === "daily-total"
                    ? "Daily total request limit exceeded for this client"
                    : "Rate limit exceeded for this client; retry shortly",
              },
              {
                "retry-after": String(ipDailyCheck.retryAfterSec),
                "x-relay-limit-kind": ipDailyCheck.limitKind,
                ...(ipDailyCheck.limitKind === "ip-quota" ? { "x-relay-daily-miss-exhausted": "1" } : {}),
                ...(ipDailyCheck.limitKind === "daily-total" ? { "x-relay-daily-total-exhausted": "1" } : {}),
              },
            );
          }

          const retryGlobal = this.checkGlobalMinuteQuota(eff.limits.globalPerMinute, nowMs);
          if (retryGlobal > 0) {
            releaseGlobal(0);
            this.telemetry.recordEvent({
              nowMs,
              routeKind,
              kind: "rate-limited",
              clientKey,
              region,
              keyFormat: resolvedKeyFormat,
              accessProfile,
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

          this.recordIpOriginSecond(clientKey, nowMs);
          this.recordIpMinuteHit(clientKey, nowMs);
          this.recordGlobalMinuteHit(nowMs);
          this.tgStore.recordIpDailyMiss(clientKey, nowMs);
        }
      }

      const subjectKey =
        accessProfile === "public" && authUserId
          ? `tg:${authUserId}`
          : isInternalProfile && clientKey && clientKey !== "unknown"
            ? `internal:${internalClient}:${clientKey}`
            : clientKey && clientKey !== "unknown"
              ? `ip:${clientKey}`
              : "";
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
          clientKey: telemetryClientKey,
          subjectKey,
          keyFormat: resolvedKeyFormat,
          requestBody: normalizedRequestBody,
          adamIdOverride: adamId,
          nativeOnly,
          profileOutput,
          accessProfile,
        },
      );
      if (!noCache) {
        this.inflight.set(scopedFlightKey, flight);
      }
      try {
        const canonical = await flight;
        const rendered = finalizeRelayResult(canonical);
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
      if (releaseClient) {
        releaseClient(0);
        if (accessProfile === "public" && authUserId) {
          const sem = this.userSemaphores.get(authUserId);
          if (sem && !sem.busy) this.userSemaphores.delete(authUserId);
        } else {
          const sem = this.ipSemaphores.get(clientKey);
          if (sem && !sem.busy) this.ipSemaphores.delete(clientKey);
        }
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
      subjectKey?: string;
      keyFormat?: string;
      requestBody?: string;
      adamIdOverride?: string;
      nativeOnly?: boolean;
      profileOutput?: OutputCapabilitiesConfig;
      accessProfile?: AccessProfile;
    } = {},
  ): Promise<RelayResult> {
    let holdMs = 0;
    const reqStartMs = this.now();
    const trace = opts.trace;
    try {
      if (routeKind === "status") {
        const res = await this.executeAggregatedStatus(allSources, opts.profileOutput ?? eff.output);
        this.telemetry.recordEvent({
          nowMs: this.now(),
          routeKind,
          kind: res.status === 200 ? "origin-ok" : "origin-err",
          latencyMs: this.now() - reqStartMs,
          clientKey: opts.clientKey,
          region: opts.region,
          accessProfile: opts.accessProfile,
        });
        if (trace) {
          trace.winningSourceId = stripSourcePrefix(res.extraHeaders["x-relay-source"] || "pool");
          trace.winningSourceName = trace.winningSourceId === "pool" ? "Aggregated Pool" : trace.winningSourceId;
          trace.winningSourceKind = "pool";
          trace.errorMsg = extractEnvelopeErrorMsg(res.status, res.bodyText);
        }
        if (!opts.skipL2Write) {
          const ttl = await this.maybeCacheL2(scopedFlightKey, routeKind, res);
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
      const trackAffinityKey = adamId && adamId !== "0" ? adamId : "";
      const fallbackAffinityKey = routeKind === "lyrics" ? trackAffinityKey : "";
      const secondaryAffinityKey = routeKind === "lyrics" ? trackAffinityKey : "";
      const isTrackProbeRoute =
        routeKind === "m3u8" ||
        routeKind === "lyrics" ||
        routeKind === "key" ||
        routeKind === "mv-key" ||
        routeKind === "webplayback" ||
        routeKind === "license" ||
        routeKind === "classic";

      const distinctNativeRegions = new Set(
        allSources.filter((s) => s.enabled && s.kind === "native").flatMap((s) => s.regions),
      ).size;
      const effectiveMaxAttempts = Math.min(6, Math.max(this.maxRetryAttempts, distinctNativeRegions));

      const tried = new Set<string>();
      const notFoundNativeRegions = new Set<string>();
      let probeMatchedRegions: ReadonlySet<string> | null = null;
      let triedRelay = false;
      let preferPrimary = false;
      let catalogProbed = false;
      let allowedRegions: ReadonlySet<string> | null = null;
      let preNarrowedFromCache = false;
      if (isTrackProbeRoute && !targetInstance && !targetRegion && adamId && adamId !== "0") {
        const allEnabledRegions = [...new Set(allSources.filter((s) => s.enabled).flatMap((s) => s.regions))];
        const cachedMatched = this.catalogProbe.getCachedMatchingRegions({
          adamId,
          regions: allEnabledRegions,
          needLyrics: routeKind === "lyrics",
          preferMv: routeKind === "mv-key",
        });
        if (cachedMatched && cachedMatched.size > 0) {
          allowedRegions = cachedMatched;
          preNarrowedFromCache = true;
        }
      }
      let attempts = 0;
      let lastRes: RelayResult | null = null;
      let lastPrimaryRes: RelayResult | null = null;
      let lastSource: UnifiedSource | null = null;
      let lastPrimarySource: UnifiedSource | null = null;
      const retryDeadline = reqStartMs + this.retryBudgetMs;

      let waitedForPlaybackSlot = false;

      for (;;) {
        const allowRelayFallbackAttempt =
          attempts === effectiveMaxAttempts &&
          !triedRelay &&
          !nativeOnly &&
          !targetInstance &&
          allSources.some((s) => s.enabled && s.kind === "relay" && !tried.has(s.id));
        if (attempts >= effectiveMaxAttempts && !allowRelayFallbackAttempt) break;
        const loopNow = this.now();
        if (attempts > 0 && loopNow >= retryDeadline) break;

        let waitedPlaybackMs = 0;
        const pickSources = allowRelayFallbackAttempt
          ? allSources.filter((s) => s.kind === "relay")
          : allSources;
        let pick = this.eafp.pickNextCandidate(pickSources, {
          strategy: eff.routingStrategy,
          routeKind,
          resourceKey,
          affinityKey,
          fallbackAffinityKey,
          allowedRegions,
          subjectKey: opts.subjectKey,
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
            pickSources,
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
              pick = this.eafp.pickNextCandidate(pickSources, {
                strategy: eff.routingStrategy,
                routeKind,
                resourceKey,
                affinityKey,
                fallbackAffinityKey,
                allowedRegions,
                subjectKey: opts.subjectKey,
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
        if (source.kind === "relay") triedRelay = true;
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
          secondaryAffinityKey,
          targetRegion,
          isPeer,
          latencyMs,
          now: nowAfter,
        });
        if (source.kind === "native" && res.status === 503) {
          const errText = outcome.reason || extractEnvelopeErrorMsg(res.status, res.bodyText);
          if (/sign\s*in|session\s*expired|subscription|not\s*subscribed|expired/i.test(errText)) {
            this.handleContributedAccountInvalidated(source.id, errText || "Session or subscription expired");
          }
        }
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
          if (
            outcome.kind === "success" &&
            source.kind === "native" &&
            opts.subjectKey &&
            !targetRegion &&
            !targetInstance &&
            notFoundNativeRegions.size > 0
          ) {
            if (probeMatchedRegions) {
              const allNativeRegions = new Set(
                allSources.filter((s) => s.enabled && s.kind === "native").flatMap((s) => s.regions),
              );
              const matchedNative = new Set([...allNativeRegions].filter((r) => probeMatchedRegions!.has(r)));
              const missingNative = new Set([...allNativeRegions].filter((r) => !probeMatchedRegions!.has(r)));
              this.eafp.recordSubjectRegionSignal(opts.subjectKey, {
                matchedRegions: matchedNative,
                missingRegions: missingNative,
                notFoundRegions: notFoundNativeRegions,
                winningRegions: source.regions,
                now: nowAfter,
              });
            } else {
              this.eafp.recordSubjectRegionSignal(opts.subjectKey, {
                notFoundRegions: notFoundNativeRegions,
                winningRegions: source.regions,
                now: nowAfter,
              });
            }
          }
          this.telemetry.recordEvent({
            nowMs: nowAfter,
            routeKind,
            kind: outcome.kind === "success" ? "origin-ok" : "origin-err",
            failover: attempts > 1,
            latencyMs: nowAfter - reqStartMs,
            clientKey: opts.clientKey,
            region: targetRegion || source.regions?.[0] || "",
            keyFormat: opts.keyFormat,
            accessProfile: opts.accessProfile,
          });
          let l2Ttl = 0;
          if (!opts.skipL2Write) l2Ttl = await this.maybeCacheL2(scopedFlightKey, routeKind, res);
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
          if (source.kind === "native") {
            for (const r of source.regions) {
              if (r) notFoundNativeRegions.add(r);
            }
          }
          if (preNarrowedFromCache) {
            // If a cached region hint still returned 404, fail open to remaining untried sources.
            allowedRegions = null;
            preNarrowedFromCache = false;
          }
          if (isPeer) {
            preferPrimary = true;
          }
          if (
            !catalogProbed &&
            !targetInstance &&
            !(isPeer && targetRegion) &&
            isTrackProbeRoute &&
            adamId &&
            adamId !== "0" &&
            attempts < effectiveMaxAttempts &&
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
                preferMv: routeKind === "mv-key",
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
                probeMatchedRegions = probe.matchedRegions;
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
          accessProfile: opts.accessProfile,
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
          accessProfile: opts.accessProfile,
        });
        let l2Ttl = 0;
        if (!opts.skipL2Write) l2Ttl = await this.maybeCacheL2(scopedFlightKey, routeKind, finalRes);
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

  private async maybeCacheL2(
    scopedFlightKey: string,
    routeKind: WrapperRouteKind,
    res: RelayResult,
  ): Promise<number> {
    const { doTTL } = cacheTTLsForKind(routeKind, res.status, res.bodyText);
    if (doTTL > 0) {
      const keyFormat = res.extraHeaders["x-relay-key-format"] || "";
      await this.l2.set(
        scopedFlightKey,
        {
          status: res.status,
          contentType: res.contentType,
          bodyText: res.bodyText,
          keyFormat,
          routeKind,
        },
        doTTL,
        this.now(),
      );
      res.extraHeaders["x-relay-l2-remaining"] = String(doTTL);
      return doTTL;
    }
    return 0;
  }

  private async executeAggregatedStatus(
    allSources: UnifiedSource[],
    output: OutputCapabilitiesConfig,
  ): Promise<RelayResult> {
    const enabled = allSources.filter((s) => s.enabled);
    const caps = buildEffectiveStatusCapabilities(allSources, output);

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

  private async buildTgPoolStatusSnapshot(): Promise<TgPoolStatusSnapshot> {
    const eff = this.effectiveConfig();
    const allSources = await this.listUnifiedSources(eff);
    const enabled = allSources.filter((s) => s.enabled);
    const caps = buildEffectiveStatusCapabilities(allSources, eff.publicOutput);
    const now = this.now();

    const nativeRegionSet = new Set<string>();
    const relayRegionSet = new Set<string>();
    let readyCount = 0;
    let degradedCount = 0;

    for (const s of enabled) {
      if (s.kind === "native") {
        if (this.eafp.isDegraded(s.id, now)) degradedCount += 1;
        else readyCount += 1;
        for (const r of s.regions) {
          const clean = String(r || "").trim().toLowerCase();
          if (clean) nativeRegionSet.add(clean);
        }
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
        if (p.ok) readyCount += p.count;
        else degradedCount += 1;
        for (const r of p.regions) {
          const clean = String(r || "").trim().toLowerCase();
          if (clean) relayRegionSet.add(clean);
        }
      }
    }

    const nativeRegions = [...nativeRegionSet].sort();
    const relayOnlyRegions = [...relayRegionSet].filter((r) => !nativeRegionSet.has(r)).sort();
    const allRegions = [...new Set([...nativeRegions, ...relayOnlyRegions])].sort();

    return {
      readyCount,
      degradedCount,
      nativeRegions,
      relayOnlyRegions,
      allRegions,
      capabilities: {
        keyFormats: caps.keyFormats,
        defaultKeyFormat: eff.publicOutput.defaultKeyFormat,
        webPlayback: caps.webPlayback,
        license: caps.license,
        licenseDrmTypes: caps.licenseDrmTypes,
        mvFairPlayKey: caps.mvFairPlayKey,
        classic: caps.classic,
      },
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
        "publicOutputAes128Cbc",
        "publicOutputX86Whitebox",
        "publicDefaultKeyFormat",
        "publicEnableWebPlayback",
        "publicEnableLicense",
        "publicEnableMvFairPlayKey",
        "publicEnableClassic",
        "publicApiHosts",
        "publicApiBaseUrl",
        "tgBotUsername",
        "allowedOrigins",
        "enforceOrigin",
        "demoSessionRequired",
        "demoDpopRequired",
        "demoUnverifiedIpPerDay",
        "demoUnverifiedIpTotalPerDay",
        "demoSessionEpoch",
        "ipEdgeQps",
        "ipOriginQps",
        "ipPerMinute",
        "ipPerDay",
        "ipTotalPerDay",
        "ipConcurrency",
        "globalConcurrency",
        "globalPerMinute",
        "publicUserEdgeQps",
        "publicUserOriginQps",
        "publicUserPerMinute",
        "publicUserPerDay",
        "publicUserLicensePerDay",
        "publicUserTotalPerDay",
        "publicUserConcurrency",
        "publicInvalidKeyQps",
        "publicSponsorMultiplier",
        "publicSponsorRateMultiplier",
        "publicMaxAccountsPerUser",
      ];
      const patch: Partial<Record<keyof StoredRuntimeConfig, unknown>> = {};
      for (const k of allowedKeys) {
        if (k in body) patch[k] = body[k];
      }
      // A stale config save must never restore a revoked generation.
      if ("demoSessionEpoch" in patch && (
        typeof patch.demoSessionEpoch !== "number" || !Number.isSafeInteger(patch.demoSessionEpoch) ||
        patch.demoSessionEpoch < prev.demoSessionEpoch || patch.demoSessionEpoch >= Number.MAX_SAFE_INTEGER
      )) {
        return jsonReply(400, { ok: false, msg: "Invalid or stale demo session epoch" });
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
        nextPreview.enableClassic !== prev.enableClassic ||
        nextPreview.publicOutputAes128Cbc !== prev.publicOutputAes128Cbc ||
        nextPreview.publicOutputX86Whitebox !== prev.publicOutputX86Whitebox ||
        nextPreview.publicDefaultKeyFormat !== prev.publicDefaultKeyFormat ||
        nextPreview.publicEnableWebPlayback !== prev.publicEnableWebPlayback ||
        nextPreview.publicEnableLicense !== prev.publicEnableLicense ||
        nextPreview.publicEnableMvFairPlayKey !== prev.publicEnableMvFairPlayKey ||
        nextPreview.publicEnableClassic !== prev.publicEnableClassic;
      if (cacheSensitiveChanged) patch.statusEpoch = prev.statusEpoch + 1;
      const authSensitiveChanged =
        nextPreview.publicApiHosts !== prev.publicApiHosts ||
        nextPreview.publicSponsorMultiplier !== prev.publicSponsorMultiplier ||
        nextPreview.publicSponsorRateMultiplier !== prev.publicSponsorRateMultiplier ||
        nextPreview.publicUserTotalPerDay !== prev.publicUserTotalPerDay;
      if (authSensitiveChanged) patch.authEpoch = prev.authEpoch + 1;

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
          ? `Updated config: ${changedKeys.join(", ")}${cacheSensitiveChanged ? ` (Status #${eff.statusEpoch})` : ""}`
          : "Saved config (no changes)",
        detail: {
          changedKeys,
          changes,
          statusInvalidated: cacheSensitiveChanged,
          statusEpoch: eff.statusEpoch,
          cacheEpoch: eff.cacheEpoch,
        },
      });
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, {
        ok: true,
        routingStrategy: eff.routingStrategy,
        output: eff.output,
        cacheEpoch: eff.cacheEpoch,
        statusEpoch: eff.statusEpoch,
        cacheInvalidated: cacheSensitiveChanged,
        overview,
      });
    }

    if (path === "/admin/demo-sessions/revoke" && method === "POST") {
      const demoSessionEpoch = this.configStore.load().demoSessionEpoch + 1;
      this.configStore.save({ demoSessionEpoch });
      logAdmin({
        action: "admin.demo-sessions.revoke",
        status: 200,
        summary: `Revoked all Demo sessions · Epoch #${demoSessionEpoch}`,
        detail: { demoSessionEpoch },
      });
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, demoSessionEpoch, overview });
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
      const next = this.configStore.save({ defaultSourceId: id, statusEpoch: this.configStore.load().statusEpoch + 1 });
      logAdmin({
        action: "admin.source.default",
        status: 200,
        sourceId: id,
        region: target.regions[0] || "",
        summary: `Set default source → ${target.name} (${target.kind})`,
        detail: { id, name: target.name, kind: target.kind, regions: target.regions, statusEpoch: next.statusEpoch },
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
        const owner = this.tgStore.getAccountOwner(id);
        if (owner) {
          this.tgStore.markAccountStatus(
            id,
            enabled ? "active" : "invalid",
            enabled ? "" : "Disabled by admin",
            this.now(),
          );
          this.configStore.bumpAuthEpoch();
        }
      }
      if (enabled) this.eafp.resetSource(id);
      const next = this.configStore.bumpStatusEpoch();
      logAdmin({
        action: "admin.source.toggle",
        status: 200,
        sourceId: id,
        summary: `${enabled ? "Enabled" : "Disabled"} source ${id}`,
        detail: { id, enabled, statusEpoch: next.statusEpoch },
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
          this.configStore.save({ defaultSourceId: saved.id, statusEpoch: this.configStore.load().statusEpoch + 1 });
        } else {
          this.configStore.bumpStatusEpoch();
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
        this.configStore.save({ defaultSourceId: "", statusEpoch: cfg.statusEpoch + 1 });
      } else {
        this.configStore.bumpStatusEpoch();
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
      const probeProfile: AccessProfile = body.profile === "public" ? "public" : "demo";
      const probeOutput = probeProfile === "public" ? eff.publicOutput : eff.output;
      const qs = query.toString();
      const targetUrl = new URL(
        `https://probe.internal${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}${qs ? `?${qs}` : ""}`,
      );
      const route = parseWrapperRoute(targetUrl, probeOutput, isLicenseEndpoint ? "POST" : "GET", probeProfile);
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
      const scopedKey = noCache
        ? ""
        : route.kind === "status"
          ? `s${eff.statusEpoch}:${route.cacheKey}`
          : `e${eff.cacheEpoch}:${route.cacheKey}`;
      const t0 = this.now();
      const adamId = probeAdamId;

      if (!bypassCache && !route.instance && scopedKey) {
        const hit = await this.l2.get(scopedKey, t0);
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

      const sources = await this.listUnifiedSources();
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
          profileOutput: probeOutput,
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
            statusEpoch: this.configStore.load().statusEpoch + 1,
          });
        } else {
          this.configStore.bumpStatusEpoch();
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
            statusEpoch: this.configStore.load().statusEpoch + 1,
          });
        } else {
          this.configStore.bumpStatusEpoch();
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
        const removedOwner = this.tgStore.removeAccountOwner(id);
        if (removedOwner) {
          this.configStore.bumpAuthEpoch();
        }
        const cfg = this.configStore.load();
        if (cfg.defaultSourceId === id) {
          this.configStore.save({ defaultSourceId: "", statusEpoch: cfg.statusEpoch + 1 });
        } else {
          this.configStore.bumpStatusEpoch();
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
        const owner = this.tgStore.getAccountOwner(id);
        if (owner) {
          if (!result.valid) {
            this.handleContributedAccountInvalidated(id, result.reason || "Account check failed");
          } else if (owner.status !== "active") {
            this.tgStore.markAccountStatus(id, "active", "", this.now());
            this.configStore.bumpAuthEpoch();
          }
        }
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

    if (path === "/admin/bans" && method === "GET") {
      return jsonReply(200, { ok: true, bans: this.tgStore.listActiveBans(this.now()) });
    }

    if (path === "/admin/bans" && method === "POST") {
      const body = await readJson();
      const rawKey = String(body.clientKey || body.ip || "").trim();
      if (!rawKey) return jsonReply(400, { ok: false, msg: "Missing IP or IPv6 /48 subnet" });
      const permanent = body.permanent === true || body.durationHours === 0 || body.durationHours === "0";
      const rawHours = Number(body.durationHours);
      const durationSec = permanent
        ? 0
        : Number.isFinite(rawHours) && rawHours > 0
          ? Math.round(rawHours * 3600)
          : 24 * 3600;
      const reason = String(body.reason || "").trim() || "Manual admin ban";
      const nowMs = this.now();
      const ban = this.tgStore.banClient(rawKey, { durationSec, reason, source: "manual" }, nowMs);
      if (!ban) return jsonReply(400, { ok: false, msg: "Invalid IP address or subnet" });
      logAdmin({
        action: "admin.ip.ban",
        status: 200,
        summary: `Banned ${ban.clientKey} (${durationSec > 0 ? `${Math.round(durationSec / 3600)}h` : "permanent"}): ${reason}`,
        detail: { clientKey: ban.clientKey, expiresAt: ban.expiresAt, reason },
      });
      const bans = this.tgStore.listActiveBans(nowMs);
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, ban, bans, overview });
    }

    if (path === "/admin/bans/remove" && method === "POST") {
      const body = await readJson();
      const rawKey = String(body.clientKey || body.ip || "").trim();
      if (!rawKey) return jsonReply(400, { ok: false, msg: "Missing clientKey" });
      const removed = this.tgStore.unbanClient(rawKey);
      if (!removed) return jsonReply(404, { ok: false, msg: "Ban entry not found" });
      logAdmin({
        action: "admin.ip.unban",
        status: 200,
        summary: `Unbanned ${rawKey}`,
        detail: { clientKey: rawKey },
      });
      const bans = this.tgStore.listActiveBans(this.now());
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, removed: true, bans, overview });
    }

    if (path === "/admin/tg/users" && method === "GET") {
      this.sweepIfNeeded();
      await this.ensureSourceSamples();
      const eff = this.effectiveConfig();
      const users = this.tgStore.listUsersForAdmin(this.now(), eff.publicLimits, eff.limits.globalConcurrency);
      return jsonReply(200, {
        ok: true,
        botConfigured: isTgBotConfigured(this.env),
        webhookConfigured: isTgWebhookConfigured(this.env),
        publicApiHosts: eff.publicApiHosts,
        publicApiBaseUrl: eff.publicApiBaseUrl,
        tgBotUsername: eff.tgBotUsername,
        publicLimits: eff.publicLimits,
        users,
      });
    }

    if (path === "/admin/tg/users/update" && method === "POST") {
      const body = await readJson();
      const tgUserId = String(body.tgUserId || "").trim();
      const action = String(body.action || "").trim().toLowerCase();
      if (!tgUserId) return jsonReply(400, { ok: false, msg: "Missing tgUserId" });
      const nowMs = this.now();
      let summary = "";

      if (action === "ban") {
        const updated = this.tgStore.setUserBanned(tgUserId, true, String(body.reason || ""), nowMs);
        if (!updated) return jsonReply(404, { ok: false, msg: "TG user not found" });
        this.revokeConnectTicketsForUser(tgUserId);
        this.configStore.bumpAuthEpoch();
        summary = `Suspended TG user ${updated.tgUsername ? `@${updated.tgUsername}` : tgUserId}`;
      } else if (action === "unban") {
        const updated = this.tgStore.setUserBanned(tgUserId, false, "", nowMs);
        if (!updated) return jsonReply(404, { ok: false, msg: "TG user not found" });
        this.configStore.bumpAuthEpoch();
        summary = `Unsuspended TG user ${updated.tgUsername ? `@${updated.tgUsername}` : tgUserId}`;
      } else if (action === "tier") {
        const tier = String(body.tierOverride ?? "").trim().toLowerCase();
        if (tier && tier !== "user" && tier !== "sponsor" && tier !== "unlimited") {
          return jsonReply(400, { ok: false, msg: "tierOverride must be empty, user, sponsor, or unlimited" });
        }
        const updated = this.tgStore.setUserTierOverride(tgUserId, tier, nowMs);
        if (!updated) return jsonReply(404, { ok: false, msg: "TG user not found" });
        this.configStore.bumpAuthEpoch();
        summary = `Set tier override for TG user ${updated.tgUsername ? `@${updated.tgUsername}` : tgUserId} → ${tier || "auto"}`;
      } else if (action === "revoke") {
        const rotated = await this.tgStore.revokeKey(tgUserId, resolveKeyEncryptionSecret(this.env), nowMs);
        if (!rotated) return jsonReply(404, { ok: false, msg: "TG user not found" });
        this.revokeConnectTicketsForUser(tgUserId);
        this.configStore.bumpAuthEpoch();
        summary = `Rotated API key for TG user ${rotated.user.tgUsername ? `@${rotated.user.tgUsername}` : tgUserId}`;
      } else if (action === "delete") {
        const owned = this.tgStore.listUserAccounts(tgUserId);
        for (const acc of owned) {
          try {
            await this.nativeEngine.removeAccount(acc.accountId);
          } catch {
            // Ignore if already absent.
          }
          this.tgStore.removeAccountOwner(acc.accountId);
          this.sourceMeta.delete(acc.accountId);
          this.eafp.resetSource(acc.accountId);
          this.telemetry.deleteSource(acc.accountId);
        }
        const deleted = this.tgStore.deleteUser(tgUserId);
        if (!deleted) return jsonReply(404, { ok: false, msg: "TG user not found" });
        this.revokeConnectTicketsForUser(tgUserId);
        if (owned.length > 0) this.configStore.bumpStatusEpoch();
        this.configStore.bumpAuthEpoch();
        summary = `Deleted TG user ${tgUserId}${owned.length ? ` and ${owned.length} linked account(s)` : ""}`;
      } else {
        return jsonReply(400, { ok: false, msg: "Unsupported action; use ban, unban, tier, revoke, or delete" });
      }

      logAdmin({
        action: `admin.tg.user.${action}`,
        status: 200,
        summary,
        detail: { tgUserId, action },
      });
      const eff = this.effectiveConfig();
      const users = this.tgStore.listUsersForAdmin(this.now(), eff.publicLimits, eff.limits.globalConcurrency);
      const overview = await this.buildOverviewPayload();
      return jsonReply(200, { ok: true, users, overview });
    }

    if (path === "/admin/tg/webhook" && method === "GET") {
      if (!isTgBotConfigured(this.env)) {
        return jsonReply(200, {
          ok: true,
          botConfigured: false,
          webhookConfigured: false,
          webhookInfo: null,
          bot: null,
        });
      }
      const [info, me] = await Promise.all([this.tgBot.api.getWebhookInfo(), this.tgBot.api.getMe()]);
      return jsonReply(200, {
        ok: true,
        botConfigured: true,
        webhookConfigured: isTgWebhookConfigured(this.env),
        webhookInfo: info.ok ? info.result : { error: info.description || "Failed to fetch webhook info" },
        bot: me.ok ? me.result : null,
      });
    }

    if (path === "/admin/tg/webhook/set" && method === "POST") {
      if (!isTgWebhookConfigured(this.env)) {
        return jsonReply(400, {
          ok: false,
          msg: "Configure both TG_BOT_TOKEN and TG_WEBHOOK_SECRET secrets first",
        });
      }
      const body = await readJson();
      const rawUrl = String(body.url || "").trim();
      let targetUrl: URL;
      try {
        targetUrl = new URL(rawUrl);
      } catch {
        return jsonReply(400, { ok: false, msg: "Valid HTTPS webhook URL is required" });
      }
      if (targetUrl.protocol !== "https:") {
        return jsonReply(400, { ok: false, msg: "Telegram webhook URL must use HTTPS" });
      }
      const secret = String(this.env.TG_WEBHOOK_SECRET || "").trim();
      const res = await this.tgBot.api.setWebhook(targetUrl.toString(), secret);
      logAdmin({
        action: "admin.tg.webhook.set",
        status: res.ok ? 200 : 502,
        level: res.ok ? "info" : "warn",
        summary: res.ok ? `Registered TG webhook → ${targetUrl.origin}${targetUrl.pathname}` : `Register TG webhook failed: ${res.description || "error"}`,
        detail: { ok: res.ok, url: `${targetUrl.origin}${targetUrl.pathname}`, description: res.description },
      });
      if (!res.ok) {
        return jsonReply(502, { ok: false, msg: res.description || "Telegram setWebhook failed" });
      }
      await this.tgBot.api.setMyCommands(TG_BOT_COMMANDS).catch(() => {});
      const info = await this.tgBot.api.getWebhookInfo();
      return jsonReply(200, { ok: true, webhookInfo: info.ok ? info.result : null });
    }

    if (path === "/admin/tg/webhook/delete" && method === "POST") {
      if (!isTgBotConfigured(this.env)) {
        return jsonReply(400, { ok: false, msg: "TG_BOT_TOKEN secret is not configured" });
      }
      const res = await this.tgBot.api.deleteWebhook();
      logAdmin({
        action: "admin.tg.webhook.delete",
        status: res.ok ? 200 : 502,
        level: res.ok ? "info" : "warn",
        summary: res.ok ? "Removed TG webhook" : `Delete TG webhook failed: ${res.description || "error"}`,
        detail: { ok: res.ok, description: res.description },
      });
      if (!res.ok) {
        return jsonReply(502, { ok: false, msg: res.description || "Telegram deleteWebhook failed" });
      }
      return jsonReply(200, { ok: true });
    }

    return jsonReply(404, { ok: false, msg: "Unknown admin route" });
  }

  private handleContributedAccountInvalidated(accountId: string, reason: string): void {
    const owner = this.tgStore.getAccountOwner(accountId);
    if (!owner || owner.status === "invalid") return;
    const res = this.tgStore.markAccountStatus(accountId, "invalid", reason, this.now());
    if (!res) return;
    this.sourceMeta.setEnabled(accountId, false);
    this.sourceSamplesReady = false;
    this.configStore.bumpAuthEpoch();
    const downgraded = res.prevTier === "sponsor" && res.nextTier === "user";
    const label = res.owner.username || `DSID ${res.owner.dsid}`;
    this.eventLogs.append(
      {
        ts: this.now(),
        category: "admin",
        level: "warn",
        action: "tg.account.invalidated",
        status: 503,
        sourceId: accountId,
        region: res.owner.region,
        summary: `TG account ${label} marked inactive${downgraded ? " (user restored to 1x)" : ""}`,
        detail: {
          tgUserId: res.owner.tgUserId,
          accountId,
          reason,
          downgraded,
        },
      },
      this.now(),
    );
    this.noteLogsWritten(1);
    this.runInBackground(
      this.tgBot.notifyAccountInvalidated(res.owner.tgUserId, label, reason, downgraded),
    );
  }

  private checkUserOriginQps(tgUserId: string, qps: number, now = this.now()): number {
    const list = this.userSecond.get(tgUserId) || [];
    pruneWindow(list, now - SECOND_MS);
    return list.length >= qps ? 1 : 0;
  }

  private recordUserOriginSecond(tgUserId: string, now = this.now()): void {
    const list = this.userSecond.get(tgUserId) || [];
    pruneWindow(list, now - SECOND_MS);
    list.push(now);
    this.userSecond.set(tgUserId, list);
  }

  private checkUserMinuteQuota(tgUserId: string, perMinute: number, now = this.now()): number {
    const list = this.userMinute.get(tgUserId) || [];
    pruneWindow(list, now - MINUTE_MS);
    if (list.length >= perMinute) {
      return Math.max(1, Math.ceil((list[0]! + MINUTE_MS - now) / 1000));
    }
    return 0;
  }

  private recordUserMinuteHit(tgUserId: string, now = this.now()): void {
    const list = this.userMinute.get(tgUserId) || [];
    pruneWindow(list, now - MINUTE_MS);
    list.push(now);
    this.userMinute.set(tgUserId, list);
  }

  private checkIpOriginQps(clientKey: string, qps: number, now = this.now()): number {
    const list = this.ipSecond.get(clientKey) || [];
    pruneWindow(list, now - SECOND_MS);
    return list.length >= qps ? 1 : 0;
  }

  private recordIpOriginSecond(clientKey: string, now = this.now()): void {
    const list = this.ipSecond.get(clientKey) || [];
    pruneWindow(list, now - SECOND_MS);
    list.push(now);
    this.ipSecond.set(clientKey, list);
  }

  private checkIpMinuteQuota(clientKey: string, perMinute: number, now = this.now()): number {
    const list = this.ipMinute.get(clientKey) || [];
    pruneWindow(list, now - MINUTE_MS);
    if (list.length >= perMinute) {
      return Math.max(1, Math.ceil((list[0]! + MINUTE_MS - now) / 1000));
    }
    return 0;
  }

  private recordIpMinuteHit(clientKey: string, now = this.now()): void {
    const list = this.ipMinute.get(clientKey) || [];
    pruneWindow(list, now - MINUTE_MS);
    list.push(now);
    this.ipMinute.set(clientKey, list);
  }

  private checkGlobalMinuteQuota(globalPerMinute: number, now = this.now()): number {
    pruneWindow(this.globalMinute, now - MINUTE_MS);
    if (this.globalMinute.length >= globalPerMinute) {
      return Math.max(1, Math.ceil((this.globalMinute[0]! + MINUTE_MS - now) / 1000));
    }
    return 0;
  }

  private recordGlobalMinuteHit(now = this.now()): void {
    pruneWindow(this.globalMinute, now - MINUTE_MS);
    this.globalMinute.push(now);
  }

  private sweepIfNeeded(): void {
    const now = this.now();
    if (now - this.lastSweepAt < MINUTE_MS) return;
    this.lastSweepAt = now;
    for (const [key, list] of this.ipSecond) {
      pruneWindow(list, now - SECOND_MS);
      if (list.length === 0) this.ipSecond.delete(key);
    }
    for (const [key, list] of this.ipMinute) {
      pruneWindow(list, now - MINUTE_MS);
      if (list.length === 0) this.ipMinute.delete(key);
    }
    for (const [key, sem] of this.ipSemaphores) {
      if (!sem.busy) this.ipSemaphores.delete(key);
    }
    for (const [key, sem] of this.internalIpSemaphores) {
      if (!sem.busy) this.internalIpSemaphores.delete(key);
    }
    for (const [key, list] of this.userSecond) {
      pruneWindow(list, now - SECOND_MS);
      if (list.length === 0) this.userSecond.delete(key);
    }
    for (const [key, list] of this.userMinute) {
      pruneWindow(list, now - MINUTE_MS);
      if (list.length === 0) this.userMinute.delete(key);
    }
    for (const [key, sem] of this.userSemaphores) {
      if (!sem.busy) this.userSemaphores.delete(key);
    }
    this.tgStore.sweep(now);
    this.eafp.prune(now);
    this.catalogProbe.prune(now);
    this.telemetry.sweep(now);
    if (this.logBackup.enabled) {
      this.runInBackground(this.logBackup.maybeTriggerPreTruncation());
      this.eventLogs.sweep(now, { protectUnbackedUp: true });
    } else {
      this.eventLogs.sweep(now);
    }
    const cfg = this.configStore.load();
    this.l2.sweep(now, { mediaEpoch: cfg.cacheEpoch, statusEpoch: cfg.statusEpoch });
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
