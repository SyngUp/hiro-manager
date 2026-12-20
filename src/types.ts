export type KeyFormat = "aes128cbc" | "x86";
export type SourceKind = "native" | "relay";
export type RoutingStrategy = "round-robin" | "failover";
export type SourceHealthStatus = "healthy" | "cooldown" | "degraded";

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
  waitUntil?(promise: Promise<unknown>): void;
}

export interface WorkerEnv {
  HIRO_MANAGER?: DurableObjectNamespaceLike;
  ADMIN_PASSWORD?: string;
  ADMIN_TOKEN?: string;
  ALLOW_CF_ACCESS?: string;
  ALLOWED_ORIGINS?: string;
  ENFORCE_ORIGIN?: string;
  DO_INSTANCE_NAME?: string;
  DO_LOCATION_HINT?: string;
  IP_PER_MINUTE?: string;
  IP_PER_DAY?: string;
  IP_CONCURRENCY?: string;
  GLOBAL_CONCURRENCY?: string;
  GLOBAL_PER_MINUTE?: string;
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
}

export interface RateLimitsConfig {
  ipPerMinute: number;
  ipPerDay: number;
  ipConcurrency: number;
  globalConcurrency: number;
  globalPerMinute: number;
}

export interface StoredRuntimeConfig {
  routingStrategy: RoutingStrategy;
  defaultSourceId: string;
  outputAes128Cbc: boolean;
  outputX86Whitebox: boolean;
  defaultKeyFormat: KeyFormat;
  allowedOrigins: string;
  enforceOrigin: boolean | null;
  ipPerMinute: number | null;
  ipPerDay: number | null;
  ipConcurrency: number | null;
  globalConcurrency: number | null;
  globalPerMinute: number | null;
  cacheEpoch: number;
}

export interface EffectiveConfig {
  routingStrategy: RoutingStrategy;
  defaultSourceId: string;
  output: OutputCapabilitiesConfig;
  cacheEpoch: number;
  allowedOrigins: string;
  enforceOrigin: boolean;
  limits: RateLimitsConfig;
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
}

export interface RelayResult {
  status: number;
  contentType: string;
  bodyText: string;
  extraHeaders: Record<string, string>;
}

export interface EdgeMeta {
  cacheEpoch: number;
  allowedOrigins: string;
  enforceOrigin: boolean;
  output: OutputCapabilitiesConfig;
}
