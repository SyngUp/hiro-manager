export type KeyFormat = "aes128cbc" | "x86";
export type SourceKind = "native" | "relay";
export type RoutingStrategy = "round-robin" | "failover";
export type SourceHealthStatus = "healthy" | "cooldown" | "degraded";
export type AccessProfile = "demo" | "public" | "internal";
export type TgUserTier = "user" | "sponsor" | "unlimited";

export interface SourceRateLimit {
  maxPerMinute: number | null;
  maxConcurrency: number | null;
  maxPlaybackConcurrency?: number | null;
}

export interface SourceHealthView {
  status: SourceHealthStatus;
  inFlight: number;
  rpmUsed: number;
  okCount: number;
  failCount: number;
  consecutiveFailures: number;
  cooldownRemainingMs: number;
  lastLatencyMs: number | null;
  lastError: string;
}

export interface SqlCursorLike {
  [Symbol.iterator](): Iterator<Record<string, unknown>>;
}

export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): Iterable<Record<string, unknown>>;
}

export interface DurableObjectStubLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown, options?: { locationHint?: string }): DurableObjectStubLike;
}

export interface CacheLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface ExecutionContextLike {
  readonly access?: ExecutionContext["access"];
  waitUntil?(promise: Promise<unknown>): void;
}

export interface R2ObjectLike {
  key: string;
  size: number;
  uploaded?: Date;
  etag?: string;
  customMetadata?: Record<string, string>;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  body: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2ListResultLike {
  objects: R2ObjectLike[];
  truncated: boolean;
  cursor?: string;
}

export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream | string | Blob,
    options?: {
      httpMetadata?: { contentType?: string; contentEncoding?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<R2ObjectLike | null | void>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  list(options?: {
    prefix?: string;
    limit?: number;
    cursor?: string;
    include?: Array<"httpMetadata" | "customMetadata">;
  }): Promise<R2ListResultLike>;
}

export interface DurableObjectAlarmStorageLike {
  getAlarm?(): Promise<number | null>;
  setAlarm?(scheduledTime: number | Date): Promise<void>;
}

export interface AnalyticsEngineDataPoint {
  blobs?: Array<string | ArrayBuffer | null>;
  doubles?: number[];
  indexes?: Array<string | ArrayBuffer | null>;
}

export interface AnalyticsEngineDatasetLike {
  writeDataPoint(event?: AnalyticsEngineDataPoint): void;
}

export interface RateLimitBindingLike {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface WorkerEnv {
  HIRO_MANAGER?: DurableObjectNamespaceLike;
  HIRO_AE?: AnalyticsEngineDatasetLike;
  EDGE_RATE_LIMITER?: RateLimitBindingLike;
  MOUNT_PREFIX?: string;
  LOGS_BACKUP_BUCKET?: R2BucketLike;
  LOG_BACKUP_PREFIX?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_TOKEN?: string;
  ALLOW_CF_ACCESS?: string;
  ALLOWED_ORIGINS?: string;
  ENFORCE_ORIGIN?: string;
  DEMO_SESSION_SECRET?: string;
  DEMO_TURNSTILE_SECRET?: string;
  DEMO_SESSION_REQUIRED?: string;
  DEMO_DPOP_REQUIRED?: string;
  DEMO_UNVERIFIED_IP_PER_DAY?: string;
  DEMO_UNVERIFIED_IP_TOTAL_PER_DAY?: string;
  DEMO_SESSION_TTL_SECONDS?: string;
  DEMO_SESSION_MAX_AGE_SECONDS?: string;
  DO_INSTANCE_NAME?: string;
  DO_LOCATION_HINT?: string;
  IP_EDGE_QPS?: string;
  IP_ORIGIN_QPS?: string;
  IP_PER_MINUTE?: string;
  IP_PER_DAY?: string;
  IP_TOTAL_PER_DAY?: string;
  IP_CONCURRENCY?: string;
  INTERNAL_IP_CONCURRENCY?: string;
  GLOBAL_CONCURRENCY?: string;
  GLOBAL_PER_MINUTE?: string;
  PUBLIC_API_HOSTS?: string;
  PUBLIC_API_BASE_URL?: string;
  TG_BOT_TOKEN?: string;
  TG_WEBHOOK_SECRET?: string;
  TG_BOT_USERNAME?: string;
  TG_ISSUE_REPO_URL?: string;
  TG_KEY_SECRET?: string;
  PUBLIC_USER_EDGE_QPS?: string;
  PUBLIC_USER_ORIGIN_QPS?: string;
  PUBLIC_USER_PER_MINUTE?: string;
  PUBLIC_USER_PER_DAY?: string;
  PUBLIC_USER_LICENSE_PER_DAY?: string;
  PUBLIC_USER_TOTAL_PER_DAY?: string;
  PUBLIC_USER_CONCURRENCY?: string;
  PUBLIC_INVALID_KEY_QPS?: string;
  PUBLIC_SPONSOR_MULTIPLIER?: string;
  PUBLIC_SPONSOR_RATE_MULTIPLIER?: string;
  PUBLIC_MAX_ACCOUNTS_PER_USER?: string;
  AUTO_BAN_429_THRESHOLD?: string;
  AUTO_BAN_BURST_429_THRESHOLD?: string;
}

export interface UpstreamConfig {
  baseUrl: string;
  token: string;
}

export interface OutputCapabilitiesConfig {
  aes128cbc: boolean;
  x86: boolean;
  defaultKeyFormat: KeyFormat;
  keyFormats: KeyFormat[];
  webPlayback?: boolean;
  license?: boolean;
  mvFairPlayKey?: boolean;
  classic?: boolean;
}

export type LimitScaleMode = "auto" | "manual";

export interface RateLimitsConfig {
  ipEdgeQps: number;
  ipOriginQps: number;
  ipPerMinute: number;
  ipPerDay: number;
  ipTotalPerDay: number;
  ipConcurrency: number;
  globalConcurrency: number;
  globalPerMinute: number;
  globalConcurrencyMode: LimitScaleMode;
  globalPerMinuteMode: LimitScaleMode;
  autoGlobalConcurrency: number;
  autoGlobalPerMinute: number;
  enabledSourceCount: number;
}

export interface PublicRateLimitsConfig {
  userEdgeQps: number;
  userOriginQps: number;
  userPerMinute: number;
  userPerDay: number;
  userLicensePerDay: number;
  userTotalPerDay: number;
  userConcurrency: number;
  invalidKeyQps: number;
  sponsorMultiplier: number;
  sponsorRateMultiplier: number;
  maxAccountsPerUser: number;
}

export interface StoredRuntimeConfig {
  routingStrategy: RoutingStrategy;
  defaultSourceId: string;
  outputAes128Cbc: boolean;
  outputX86Whitebox: boolean;
  defaultKeyFormat: KeyFormat;
  enableWebPlayback: boolean;
  enableLicense: boolean;
  enableMvFairPlayKey: boolean;
  enableClassic: boolean;
  publicOutputAes128Cbc: boolean;
  publicOutputX86Whitebox: boolean;
  publicDefaultKeyFormat: KeyFormat;
  publicEnableWebPlayback: boolean;
  publicEnableLicense: boolean;
  publicEnableMvFairPlayKey: boolean;
  publicEnableClassic: boolean;
  publicApiHosts: string;
  publicApiBaseUrl: string;
  tgBotUsername: string;
  tgIssueRepoUrl: string;
  allowedOrigins: string;
  enforceOrigin: boolean | null;
  demoSessionRequired: boolean | null;
  demoDpopRequired: boolean | null;
  demoUnverifiedIpPerDay: number | null;
  demoUnverifiedIpTotalPerDay: number | null;
  demoSessionEpoch: number;
  ipEdgeQps: number | null;
  ipOriginQps: number | null;
  ipPerMinute: number | null;
  ipPerDay: number | null;
  ipTotalPerDay: number | null;
  ipConcurrency: number | null;
  globalConcurrency: number | null;
  globalPerMinute: number | null;
  publicUserEdgeQps: number | null;
  publicUserOriginQps: number | null;
  publicUserPerMinute: number | null;
  publicUserPerDay: number | null;
  publicUserLicensePerDay: number | null;
  publicUserTotalPerDay: number | null;
  publicUserConcurrency: number | null;
  publicInvalidKeyQps: number | null;
  publicSponsorMultiplier: number | null;
  publicSponsorRateMultiplier: number | null;
  publicMaxAccountsPerUser: number | null;
  cacheEpoch: number;
  statusEpoch: number;
  authEpoch: number;
}

export interface DemoSessionPolicy {
  demoSessionRequired: boolean;
  demoDpopRequired: boolean;
  demoUnverifiedIpPerDay: number;
  demoUnverifiedIpTotalPerDay: number;
  demoSessionEpoch: number;
}

export type DpopState = "valid" | "missing" | "invalid";

export interface EffectiveConfig extends DemoSessionPolicy {
  routingStrategy: RoutingStrategy;
  defaultSourceId: string;
  output: OutputCapabilitiesConfig;
  publicOutput: OutputCapabilitiesConfig;
  cacheEpoch: number;
  statusEpoch: number;
  authEpoch: number;
  allowedOrigins: string;
  enforceOrigin: boolean;
  publicApiHosts: string;
  publicApiBaseUrl: string;
  tgBotUsername: string;
  tgIssueRepoUrl: string;
  limits: RateLimitsConfig;
  publicLimits: PublicRateLimitsConfig;
  stored: StoredRuntimeConfig;
}

export interface RelaySourceRecord {
  id: string;
  name: string;
  url: string;
  token: string;
  regions: string[];
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface NativeAccountView {
  id: string;
  username: string;
  region: string;
  dsid: string;
  storefront: string;
  isDefault: boolean;
  hasAmpToken: boolean;
  guid: string;
  subscription: Record<string, unknown> | null;
}

export interface UnifiedSource {
  id: string;
  kind: SourceKind;
  name: string;
  regions: string[];
  enabled: boolean;
  isDefault: boolean;
  username?: string;
  dsid?: string;
  storefront?: string;
  guid?: string;
  hasAmpToken?: boolean;
  subscription?: Record<string, unknown> | null;
  url?: string;
  hasToken?: boolean;
  token?: string;
  weight?: number;
  limits?: SourceRateLimit;
  health?: SourceHealthView;
  ownerTgUserId?: string;
  ownerTgUsername?: string;
  ownerStatus?: string;
}

export interface RelayResult {
  status: number;
  contentType: string;
  bodyText: string;
  extraHeaders: Record<string, string>;
}

export interface IpBanRecord {
  clientKey: string;
  source: "auto" | "manual";
  reason: string;
  strikeCount: number;
  bannedAt: number;
  expiresAt: number;
  updatedAt: number;
}

export interface StatusLimits {
  maxConcurrency: number;
  maxRequestsPerSecond?: number;
  maxRequestsPerMinute?: number;
  edgeRequestsPerSecond?: number;
  tier?: "demo" | TgUserTier;
}

export interface EdgeMeta extends Partial<DemoSessionPolicy> {
  cacheEpoch: number;
  statusEpoch?: number;
  authEpoch?: number;
  allowedOrigins: string;
  enforceOrigin: boolean;
  publicApiHosts?: string;
  publicApiBaseUrl?: string;
  tgBotUsername?: string;
  output: OutputCapabilitiesConfig;
  publicOutput?: OutputCapabilitiesConfig;
  limits?: {
    ipEdgeQps: number;
    ipOriginQps: number;
    ipPerMinute: number;
    ipConcurrency: number;
    ipTotalPerDay: number;
    globalConcurrency: number;
  };
  publicLimits?: {
    userEdgeQps: number;
    userOriginQps: number;
    userPerMinute: number;
    userConcurrency: number;
    userTotalPerDay: number;
    invalidKeyQps: number;
    sponsorMultiplier: number;
    sponsorRateMultiplier: number;
  };
  dailyTotalBlocked?: {
    utcDay: string;
    subjects: string[];
  };
  dailyMissBlocked?: {
    utcDay: string;
    subjects: string[];
  };
  unverifiedDailyTotalBlocked?: {
    utcDay: string;
    subjects: string[];
  };
  unverifiedDailyMissBlocked?: {
    utcDay: string;
    subjects: string[];
  };
  bannedClients?: Array<{
    key: string;
    expiresAt: number;
  }>;
}
