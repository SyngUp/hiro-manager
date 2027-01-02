import type { StateStore } from "amcore-hiro-ts";
import { parseBridgeUrl, resolveDemoSessionPolicy } from "./policy.ts";
import type {
  EffectiveConfig,
  KeyFormat,
  LimitScaleMode,
  OutputCapabilitiesConfig,
  RelaySourceRecord,
  RoutingStrategy,
  SourceKind,
  SourceRateLimit,
  SqlStorageLike,
  StoredRuntimeConfig,
  WorkerEnv,
} from "./types.ts";

export interface SourceScalingSample {
  kind: SourceKind;
  enabled: boolean;
  limits?: SourceRateLimit;
}

export interface AutoGlobalLimits {
  globalConcurrency: number;
  globalPerMinute: number;
  enabledSourceCount: number;
}

export function computeAutoGlobalLimits(sources: ReadonlyArray<SourceScalingSample> = []): AutoGlobalLimits {
  let concSum = 0;
  let rpmSum = 0;
  let enabledSourceCount = 0;
  for (const s of sources) {
    if (!s.enabled) continue;
    enabledSourceCount += 1;
    const baseConc = s.kind === "native" ? 4 : 2;
    const baseRpm = s.kind === "native" ? 450 : 180;
    const srcConc = s.limits?.maxConcurrency;
    const srcRpm = s.limits?.maxPerMinute;
    concSum += srcConc !== null && srcConc !== undefined && srcConc > 0 ? Math.min(baseConc, srcConc) : baseConc;
    rpmSum += srcRpm !== null && srcRpm !== undefined && srcRpm > 0 ? Math.min(baseRpm, srcRpm) : baseRpm;
  }
  return {
    globalConcurrency: Math.max(8, Math.min(48, concSum)),
    globalPerMinute: Math.max(600, Math.min(4800, rpmSum)),
    enabledSourceCount,
  };
}

export const DEFAULT_RUNTIME_CONFIG: Readonly<StoredRuntimeConfig> = Object.freeze({
  routingStrategy: "round-robin",
  defaultSourceId: "",
  outputAes128Cbc: true,
  outputX86Whitebox: false,
  defaultKeyFormat: "x86",
  enableWebPlayback: true,
  enableLicense: true,
  enableMvFairPlayKey: true,
  enableClassic: true,
  publicOutputAes128Cbc: true,
  publicOutputX86Whitebox: true,
  publicDefaultKeyFormat: "x86",
  publicEnableWebPlayback: true,
  publicEnableLicense: true,
  publicEnableMvFairPlayKey: true,
  publicEnableClassic: true,
  publicApiHosts: "",
  publicApiBaseUrl: "",
  tgBotUsername: "",
  tgIssueRepoUrl: "",
  allowedOrigins: "",
  enforceOrigin: null,
  demoSessionRequired: null,
  demoDpopRequired: null,
  demoUnverifiedIpPerDay: null,
  demoUnverifiedIpTotalPerDay: null,
  demoSessionEpoch: 1,
  ipEdgeQps: null,
  ipOriginQps: null,
  ipPerMinute: null,
  ipPerDay: null,
  ipTotalPerDay: null,
  ipConcurrency: null,
  globalConcurrency: null,
  globalPerMinute: null,
  publicUserEdgeQps: null,
  publicUserOriginQps: null,
  publicUserPerMinute: null,
  publicUserPerDay: null,
  publicUserLicensePerDay: null,
  publicUserTotalPerDay: null,
  publicUserConcurrency: null,
  publicInvalidKeyQps: null,
  publicSponsorMultiplier: null,
  publicSponsorRateMultiplier: null,
  publicMaxAccountsPerUser: null,
  cacheEpoch: 1,
  statusEpoch: 1,
  authEpoch: 1,
});

function normalizeGitHubRepoUrl(raw: string): string {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  if (!trimmed) return "";
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return `https://github.com/${trimmed}`;
  }
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:" || u.hostname.toLowerCase() !== "github.com") return "";
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return "";
    return `https://github.com/${parts[0]}/${parts[1]}`;
  } catch {
    return "";
  }
}

function parseOptionalPosInt(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseOptionalNonNegInt(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(10_000, n) : null;
}

export function parseSourceWeight(value: unknown, fallback = 1): number {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(100, n);
}

function parseOptionalBool(value: unknown): boolean | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value;
  const low = String(value).trim().toLowerCase();
  if (low === "true" || low === "1") return true;
  if (low === "false" || low === "0") return false;
  return null;
}

export function normalizeRegionsList(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[,\s]+/)
      : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = String(item || "").trim().toLowerCase();
    if (!clean || !/^[a-z]{2,3}$/.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function sanitizeRuntimeConfig(
  input: Partial<Record<keyof StoredRuntimeConfig, unknown>> = {},
  base: StoredRuntimeConfig = DEFAULT_RUNTIME_CONFIG,
): StoredRuntimeConfig {
  const outputAes128Cbc =
    "outputAes128Cbc" in input ? Boolean(input.outputAes128Cbc) : Boolean(base.outputAes128Cbc ?? true);
  const outputX86Whitebox =
    "outputX86Whitebox" in input ? Boolean(input.outputX86Whitebox) : Boolean(base.outputX86Whitebox ?? false);
  const finalAes = !outputAes128Cbc && !outputX86Whitebox ? true : outputAes128Cbc;

  const defFmtRaw =
    typeof input.defaultKeyFormat === "string"
      ? input.defaultKeyFormat.trim().toLowerCase()
      : String(base.defaultKeyFormat || "x86").toLowerCase();
  const defaultKeyFormat: KeyFormat = defFmtRaw === "aes128cbc" ? "aes128cbc" : "x86";

  const enableWebPlayback =
    "enableWebPlayback" in input ? Boolean(input.enableWebPlayback) : Boolean(base.enableWebPlayback ?? true);
  const enableLicense =
    "enableLicense" in input ? Boolean(input.enableLicense) : Boolean(base.enableLicense ?? true);
  const enableMvFairPlayKey =
    "enableMvFairPlayKey" in input ? Boolean(input.enableMvFairPlayKey) : Boolean(base.enableMvFairPlayKey ?? true);
  const enableClassic =
    "enableClassic" in input ? Boolean(input.enableClassic) : Boolean(base.enableClassic ?? true);

  const publicOutputAes128Cbc =
    "publicOutputAes128Cbc" in input
      ? Boolean(input.publicOutputAes128Cbc)
      : Boolean(base.publicOutputAes128Cbc ?? true);
  const publicOutputX86Whitebox =
    "publicOutputX86Whitebox" in input
      ? Boolean(input.publicOutputX86Whitebox)
      : Boolean(base.publicOutputX86Whitebox ?? true);
  const finalPublicAes = !publicOutputAes128Cbc && !publicOutputX86Whitebox ? true : publicOutputAes128Cbc;

  const publicDefFmtRaw =
    typeof input.publicDefaultKeyFormat === "string"
      ? input.publicDefaultKeyFormat.trim().toLowerCase()
      : String(base.publicDefaultKeyFormat || "x86").toLowerCase();
  const publicDefaultKeyFormat: KeyFormat = publicDefFmtRaw === "aes128cbc" ? "aes128cbc" : "x86";

  const publicEnableWebPlayback =
    "publicEnableWebPlayback" in input
      ? Boolean(input.publicEnableWebPlayback)
      : Boolean(base.publicEnableWebPlayback ?? true);
  const publicEnableLicense =
    "publicEnableLicense" in input
      ? Boolean(input.publicEnableLicense)
      : Boolean(base.publicEnableLicense ?? true);
  const publicEnableMvFairPlayKey =
    "publicEnableMvFairPlayKey" in input
      ? Boolean(input.publicEnableMvFairPlayKey)
      : Boolean(base.publicEnableMvFairPlayKey ?? true);
  const publicEnableClassic =
    "publicEnableClassic" in input
      ? Boolean(input.publicEnableClassic)
      : Boolean(base.publicEnableClassic ?? true);

  const publicApiHosts =
    typeof input.publicApiHosts === "string" ? input.publicApiHosts.trim() : (base.publicApiHosts || "");
  const publicApiBaseUrl =
    typeof input.publicApiBaseUrl === "string"
      ? input.publicApiBaseUrl.trim().replace(/\/+$/, "")
      : (base.publicApiBaseUrl || "");
  const tgBotUsername =
    typeof input.tgBotUsername === "string"
      ? input.tgBotUsername.trim().replace(/^@+/, "")
      : (base.tgBotUsername || "");
  const tgIssueRepoUrl =
    typeof input.tgIssueRepoUrl === "string"
      ? normalizeGitHubRepoUrl(input.tgIssueRepoUrl)
      : normalizeGitHubRepoUrl(base.tgIssueRepoUrl || "");

  const stratRaw =
    typeof input.routingStrategy === "string"
      ? input.routingStrategy.trim().toLowerCase()
      : String(base.routingStrategy || "round-robin").toLowerCase();
  const routingStrategy: RoutingStrategy = stratRaw === "failover" ? "failover" : "round-robin";

  const defaultSourceId =
    typeof input.defaultSourceId === "string"
      ? input.defaultSourceId.trim()
      : String(base.defaultSourceId || "");

  const allowedOrigins =
    typeof input.allowedOrigins === "string" ? input.allowedOrigins.trim() : (base.allowedOrigins || "");
  const enforceOrigin =
    "enforceOrigin" in input ? parseOptionalBool(input.enforceOrigin) : (base.enforceOrigin ?? null);

  const ipEdgeQps =
    "ipEdgeQps" in input ? parseOptionalPosInt(input.ipEdgeQps) : (base.ipEdgeQps ?? null);
  const ipOriginQps =
    "ipOriginQps" in input ? parseOptionalPosInt(input.ipOriginQps) : (base.ipOriginQps ?? null);
  const ipPerMinute =
    "ipPerMinute" in input ? parseOptionalPosInt(input.ipPerMinute) : (base.ipPerMinute ?? null);
  const ipPerDay =
    "ipPerDay" in input ? parseOptionalPosInt(input.ipPerDay) : (base.ipPerDay ?? null);
  const ipTotalPerDay =
    "ipTotalPerDay" in input ? parseOptionalPosInt(input.ipTotalPerDay) : (base.ipTotalPerDay ?? null);
  const ipConcurrency =
    "ipConcurrency" in input ? parseOptionalPosInt(input.ipConcurrency) : (base.ipConcurrency ?? null);
  const globalConcurrency =
    "globalConcurrency" in input ? parseOptionalPosInt(input.globalConcurrency) : (base.globalConcurrency ?? null);
  const globalPerMinute =
    "globalPerMinute" in input ? parseOptionalPosInt(input.globalPerMinute) : (base.globalPerMinute ?? null);

  const publicUserEdgeQps =
    "publicUserEdgeQps" in input
      ? parseOptionalPosInt(input.publicUserEdgeQps)
      : (base.publicUserEdgeQps ?? null);
  const publicUserOriginQps =
    "publicUserOriginQps" in input
      ? parseOptionalPosInt(input.publicUserOriginQps)
      : (base.publicUserOriginQps ?? null);
  const publicUserPerMinute =
    "publicUserPerMinute" in input
      ? parseOptionalPosInt(input.publicUserPerMinute)
      : (base.publicUserPerMinute ?? null);
  const publicUserPerDay =
    "publicUserPerDay" in input
      ? parseOptionalPosInt(input.publicUserPerDay)
      : (base.publicUserPerDay ?? null);
  const publicUserLicensePerDay =
    "publicUserLicensePerDay" in input
      ? parseOptionalPosInt(input.publicUserLicensePerDay)
      : (base.publicUserLicensePerDay ?? null);
  const publicUserTotalPerDay =
    "publicUserTotalPerDay" in input
      ? parseOptionalPosInt(input.publicUserTotalPerDay)
      : (base.publicUserTotalPerDay ?? null);
  const publicUserConcurrency =
    "publicUserConcurrency" in input
      ? parseOptionalPosInt(input.publicUserConcurrency)
      : (base.publicUserConcurrency ?? null);
  const publicInvalidKeyQps =
    "publicInvalidKeyQps" in input
      ? parseOptionalPosInt(input.publicInvalidKeyQps)
      : (base.publicInvalidKeyQps ?? null);
  const publicSponsorMultiplierRaw =
    "publicSponsorMultiplier" in input
      ? parseOptionalPosInt(input.publicSponsorMultiplier)
      : (base.publicSponsorMultiplier ?? null);
  const publicSponsorMultiplier =
    publicSponsorMultiplierRaw !== null ? Math.min(20, publicSponsorMultiplierRaw) : null;
  const publicSponsorRateMultiplierRaw =
    "publicSponsorRateMultiplier" in input
      ? parseOptionalPosInt(input.publicSponsorRateMultiplier)
      : (base.publicSponsorRateMultiplier ?? null);
  const publicSponsorRateMultiplier =
    publicSponsorRateMultiplierRaw !== null ? Math.min(20, publicSponsorRateMultiplierRaw) : null;
  const publicMaxAccountsRaw =
    "publicMaxAccountsPerUser" in input
      ? parseOptionalPosInt(input.publicMaxAccountsPerUser)
      : (base.publicMaxAccountsPerUser ?? null);
  const publicMaxAccountsPerUser =
    publicMaxAccountsRaw !== null ? Math.min(20, publicMaxAccountsRaw) : null;

  const epochRaw = Number.parseInt(String(input.cacheEpoch ?? base.cacheEpoch ?? 1), 10);
  const cacheEpoch = Number.isFinite(epochRaw) && epochRaw >= 1 ? epochRaw : 1;
  const statusEpochRaw = Number.parseInt(String(input.statusEpoch ?? base.statusEpoch ?? 1), 10);
  const statusEpoch = Number.isFinite(statusEpochRaw) && statusEpochRaw >= 1 ? statusEpochRaw : 1;
  const authEpochRaw = Number.parseInt(String(input.authEpoch ?? base.authEpoch ?? 1), 10);
  const authEpoch = Number.isFinite(authEpochRaw) && authEpochRaw >= 1 ? authEpochRaw : 1;

  return {
    routingStrategy,
    defaultSourceId,
    outputAes128Cbc: finalAes,
    outputX86Whitebox,
    defaultKeyFormat,
    enableWebPlayback,
    enableLicense,
    enableMvFairPlayKey,
    enableClassic,
    publicOutputAes128Cbc: finalPublicAes,
    publicOutputX86Whitebox,
    publicDefaultKeyFormat,
    publicEnableWebPlayback,
    publicEnableLicense,
    publicEnableMvFairPlayKey,
    publicEnableClassic,
    publicApiHosts,
    publicApiBaseUrl,
    tgBotUsername,
    tgIssueRepoUrl,
    allowedOrigins,
    enforceOrigin,
    demoSessionRequired: "demoSessionRequired" in input
      ? parseOptionalBool(input.demoSessionRequired) : base.demoSessionRequired,
    demoDpopRequired: "demoDpopRequired" in input
      ? parseOptionalBool(input.demoDpopRequired) : base.demoDpopRequired,
    demoUnverifiedIpPerDay: "demoUnverifiedIpPerDay" in input
      ? parseOptionalNonNegInt(input.demoUnverifiedIpPerDay) : base.demoUnverifiedIpPerDay,
    demoUnverifiedIpTotalPerDay: "demoUnverifiedIpTotalPerDay" in input
      ? parseOptionalNonNegInt(input.demoUnverifiedIpTotalPerDay) : base.demoUnverifiedIpTotalPerDay,
    demoSessionEpoch: parseOptionalPosInt(input.demoSessionEpoch) ?? base.demoSessionEpoch,
    ipEdgeQps,
    ipOriginQps,
    ipPerMinute,
    ipPerDay,
    ipTotalPerDay,
    ipConcurrency,
    globalConcurrency,
    globalPerMinute,
    publicUserEdgeQps,
    publicUserOriginQps,
    publicUserPerMinute,
    publicUserPerDay,
    publicUserLicensePerDay,
    publicUserTotalPerDay,
    publicUserConcurrency,
    publicInvalidKeyQps,
    publicSponsorMultiplier,
    publicSponsorRateMultiplier,
    publicMaxAccountsPerUser,
    cacheEpoch,
    statusEpoch,
    authEpoch,
  };
}

export function enabledKeyFormatsList(cfg: {
  outputAes128Cbc: boolean;
  outputX86Whitebox: boolean;
}): KeyFormat[] {
  const list: KeyFormat[] = [];
  if (cfg.outputAes128Cbc) list.push("aes128cbc");
  if (cfg.outputX86Whitebox) list.push("x86");
  return list.length > 0 ? list : ["aes128cbc"];
}

export function resolveTargetKeyFormatForOutput(
  requestedFormat: string,
  output: Pick<OutputCapabilitiesConfig, "aes128cbc" | "x86" | "defaultKeyFormat">,
): { ok: true; format: KeyFormat } | { ok: false; status: number; msg: string } {
  const req = String(requestedFormat || "").trim().toLowerCase();
  if (req === "aes128cbc") {
    if (!output.aes128cbc) {
      return { ok: false, status: 400, msg: "aes128cbc key output is disabled on this wrapper" };
    }
    return { ok: true, format: "aes128cbc" };
  }
  if (req === "x86" || req === "x86_64" || req === "amd64") {
    if (!output.x86) {
      return { ok: false, status: 400, msg: "x86 white-box key output is disabled on this wrapper" };
    }
    return { ok: true, format: "x86" };
  }
  if (req) {
    return { ok: false, status: 400, msg: "Unsupported key format; use aes128cbc or x86" };
  }
  if (output.aes128cbc && output.x86) {
    return { ok: true, format: output.defaultKeyFormat === "aes128cbc" ? "aes128cbc" : "x86" };
  }
  return { ok: true, format: output.x86 ? "x86" : "aes128cbc" };
}

export function resolveTargetKeyFormat(
  requestedFormat: string,
  cfg: StoredRuntimeConfig,
): { ok: true; format: KeyFormat } | { ok: false; status: number; msg: string } {
  return resolveTargetKeyFormatForOutput(requestedFormat, {
    aes128cbc: cfg.outputAes128Cbc,
    x86: cfg.outputX86Whitebox,
    defaultKeyFormat: cfg.defaultKeyFormat,
  });
}

export function resolveEffectiveConfig(
  env: Partial<WorkerEnv> | undefined,
  stored: Partial<StoredRuntimeConfig> | undefined,
  sources?: ReadonlyArray<SourceScalingSample>,
): EffectiveConfig {
  const cfg = sanitizeRuntimeConfig(stored || {}, DEFAULT_RUNTIME_CONFIG);

  const envOptInt = (key: keyof WorkerEnv): number | null => {
    const raw = env?.[key];
    if (raw === undefined || raw === null || String(raw).trim() === "") return null;
    const n = Number.parseInt(String(raw).trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const envInt = (key: keyof WorkerEnv, fallback: number): number => envOptInt(key) ?? fallback;

  const autoGlobal = computeAutoGlobalLimits(sources);
  const envGlobalConc = envOptInt("GLOBAL_CONCURRENCY");
  const envGlobalRpm = envOptInt("GLOBAL_PER_MINUTE");
  const manualGlobalConc = cfg.globalConcurrency ?? envGlobalConc;
  const manualGlobalRpm = cfg.globalPerMinute ?? envGlobalRpm;
  const globalConcurrencyMode: LimitScaleMode = manualGlobalConc !== null ? "manual" : "auto";
  const globalPerMinuteMode: LimitScaleMode = manualGlobalRpm !== null ? "manual" : "auto";

  const publicApiHosts = cfg.publicApiHosts || String(env?.PUBLIC_API_HOSTS || "").trim();
  const firstPublicHost = publicApiHosts
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .find(Boolean) || "";
  const derivedPublicBase = firstPublicHost
    ? (firstPublicHost.includes("://") ? firstPublicHost.replace(/\/+$/, "") : `https://${firstPublicHost}`)
    : "";
  const publicApiBaseUrl =
    cfg.publicApiBaseUrl ||
    String(env?.PUBLIC_API_BASE_URL || "").trim().replace(/\/+$/, "") ||
    derivedPublicBase;
  const tgBotUsername =
    cfg.tgBotUsername ||
    String(env?.TG_BOT_USERNAME || "").trim().replace(/^@+/, "");
  const tgIssueRepoUrl =
    normalizeGitHubRepoUrl(cfg.tgIssueRepoUrl) ||
    normalizeGitHubRepoUrl(String(env?.TG_ISSUE_REPO_URL || "")) ||
    "https://github.com/SyngUp/hiro-manager";

  return {
    routingStrategy: cfg.routingStrategy,
    defaultSourceId: cfg.defaultSourceId,
    output: {
      aes128cbc: cfg.outputAes128Cbc,
      x86: cfg.outputX86Whitebox,
      defaultKeyFormat: cfg.defaultKeyFormat,
      keyFormats: enabledKeyFormatsList(cfg),
      webPlayback: cfg.enableWebPlayback,
      license: cfg.enableLicense,
      mvFairPlayKey: cfg.enableMvFairPlayKey,
      classic: cfg.enableClassic,
    },
    publicOutput: {
      aes128cbc: cfg.publicOutputAes128Cbc,
      x86: cfg.publicOutputX86Whitebox,
      defaultKeyFormat: cfg.publicDefaultKeyFormat,
      keyFormats: enabledKeyFormatsList({
        outputAes128Cbc: cfg.publicOutputAes128Cbc,
        outputX86Whitebox: cfg.publicOutputX86Whitebox,
      }),
      webPlayback: cfg.publicEnableWebPlayback,
      license: cfg.publicEnableLicense,
      mvFairPlayKey: cfg.publicEnableMvFairPlayKey,
      classic: cfg.publicEnableClassic,
    },
    cacheEpoch: cfg.cacheEpoch,
    statusEpoch: cfg.statusEpoch,
    authEpoch: cfg.authEpoch,
    ...resolveDemoSessionPolicy(env, cfg),
    allowedOrigins: cfg.allowedOrigins || String(env?.ALLOWED_ORIGINS || "https://demo.amdl.dev"),
    enforceOrigin:
      cfg.enforceOrigin !== null
        ? cfg.enforceOrigin
        : String(env?.ENFORCE_ORIGIN ?? "true").trim().toLowerCase() !== "false",
    publicApiHosts,
    publicApiBaseUrl,
    tgBotUsername,
    tgIssueRepoUrl,
    limits: {
      ipEdgeQps: cfg.ipEdgeQps ?? envInt("IP_EDGE_QPS", 20),
      ipOriginQps: cfg.ipOriginQps ?? envInt("IP_ORIGIN_QPS", 10),
      ipPerMinute: cfg.ipPerMinute ?? envInt("IP_PER_MINUTE", 120),
      ipPerDay: cfg.ipPerDay ?? envInt("IP_PER_DAY", 500),
      ipTotalPerDay: cfg.ipTotalPerDay ?? envInt("IP_TOTAL_PER_DAY", 2500),
      ipConcurrency: cfg.ipConcurrency ?? envInt("IP_CONCURRENCY", 6),
      globalConcurrency: manualGlobalConc ?? autoGlobal.globalConcurrency,
      globalPerMinute: manualGlobalRpm ?? autoGlobal.globalPerMinute,
      globalConcurrencyMode,
      globalPerMinuteMode,
      autoGlobalConcurrency: autoGlobal.globalConcurrency,
      autoGlobalPerMinute: autoGlobal.globalPerMinute,
      enabledSourceCount: autoGlobal.enabledSourceCount,
    },
    publicLimits: {
      userEdgeQps: cfg.publicUserEdgeQps ?? envInt("PUBLIC_USER_EDGE_QPS", 60),
      userOriginQps: cfg.publicUserOriginQps ?? envInt("PUBLIC_USER_ORIGIN_QPS", 30),
      userPerMinute: cfg.publicUserPerMinute ?? envInt("PUBLIC_USER_PER_MINUTE", 1800),
      userPerDay: cfg.publicUserPerDay ?? envInt("PUBLIC_USER_PER_DAY", 2000),
      userLicensePerDay: cfg.publicUserLicensePerDay ?? envInt("PUBLIC_USER_LICENSE_PER_DAY", 200),
      userTotalPerDay: cfg.publicUserTotalPerDay ?? envInt("PUBLIC_USER_TOTAL_PER_DAY", 10000),
      userConcurrency: cfg.publicUserConcurrency ?? envInt("PUBLIC_USER_CONCURRENCY", 8),
      invalidKeyQps: cfg.publicInvalidKeyQps ?? envInt("PUBLIC_INVALID_KEY_QPS", 5),
      sponsorMultiplier: Math.min(20, cfg.publicSponsorMultiplier ?? envInt("PUBLIC_SPONSOR_MULTIPLIER", 3)),
      sponsorRateMultiplier: Math.min(20, cfg.publicSponsorRateMultiplier ?? envInt("PUBLIC_SPONSOR_RATE_MULTIPLIER", 2)),
      maxAccountsPerUser: Math.min(20, cfg.publicMaxAccountsPerUser ?? envInt("PUBLIC_MAX_ACCOUNTS_PER_USER", 3)),
    },
    stored: cfg,
  };
}

export class SqliteStateStore implements StateStore {
  private readonly sql: SqlStorageLike | null;
  private readonly mem = new Map<string, string>();

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS hiro_state (
          k TEXT PRIMARY KEY,
          v TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    }
  }

  async get(key: string): Promise<string | undefined> {
    if (!this.sql) return this.mem.get(key);
    for (const row of this.sql.exec("SELECT v FROM hiro_state WHERE k = ?", key)) {
      return String(row.v);
    }
    return undefined;
  }

  async set(key: string, value: string): Promise<void> {
    if (!this.sql) {
      this.mem.set(key, value);
      return;
    }
    this.sql.exec(
      "INSERT OR REPLACE INTO hiro_state (k, v, updated_at) VALUES (?, ?, ?)",
      key,
      String(value),
      Date.now(),
    );
  }

  async delete(key: string): Promise<void> {
    if (!this.sql) {
      this.mem.delete(key);
      return;
    }
    this.sql.exec("DELETE FROM hiro_state WHERE k = ?", key);
  }

  async list(prefix = ""): Promise<string[]> {
    if (!this.sql) {
      const out: string[] = [];
      for (const k of this.mem.keys()) {
        if (!prefix || k.startsWith(prefix)) out.push(k);
      }
      return out.sort();
    }
    const out: string[] = [];
    const cursor = prefix
      ? this.sql.exec("SELECT k FROM hiro_state WHERE k LIKE ? ORDER BY k ASC", `${prefix}%`)
      : this.sql.exec("SELECT k FROM hiro_state ORDER BY k ASC");
    for (const row of cursor) out.push(String(row.k));
    return out;
  }
}

export interface UpsertRelayInput {
  id?: string;
  name?: string;
  url: string;
  token?: string;
  regions?: unknown;
  enabled?: boolean;
}

export class RelaySourceStore {
  private readonly sql: SqlStorageLike | null;
  private readonly mem = new Map<string, RelaySourceRecord>();

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS relay_sources (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          url TEXT NOT NULL,
          token TEXT NOT NULL DEFAULT '',
          regions_json TEXT NOT NULL DEFAULT '[]',
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    }
  }

  list(): RelaySourceRecord[] {
    if (!this.sql) {
      return [...this.mem.values()].map((r) => ({ ...r, regions: [...r.regions] }));
    }
    const out: RelaySourceRecord[] = [];
    for (const row of this.sql.exec(
      "SELECT id, name, url, token, regions_json, enabled, created_at, updated_at FROM relay_sources ORDER BY created_at ASC",
    )) {
      let regions: string[] = [];
      try {
        regions = normalizeRegionsList(JSON.parse(String(row.regions_json || "[]")));
      } catch {
        regions = [];
      }
      out.push({
        id: String(row.id),
        name: String(row.name || ""),
        url: String(row.url || ""),
        token: String(row.token || ""),
        regions,
        enabled: Number(row.enabled) !== 0,
        createdAt: Number(row.created_at) || 0,
        updatedAt: Number(row.updated_at) || 0,
      });
    }
    return out;
  }

  get(id: string): RelaySourceRecord | null {
    return this.list().find((r) => r.id === id) || null;
  }

  upsert(input: UpsertRelayInput): RelaySourceRecord {
    const resolved = parseBridgeUrl(input.url, input.token);
    if (!resolved) {
      throw new Error("Invalid upstream wrapper URL");
    }
    const now = Date.now();
    const existing = input.id ? this.get(input.id) : null;
    const finalId = existing ? existing.id : `relay-${crypto.randomUUID().slice(0, 8)}`;
    const finalName =
      String(input.name || "").trim() ||
      existing?.name ||
      new URL(resolved.baseUrl).hostname;
    const finalToken =
      resolved.token || (input.token !== undefined ? "" : existing ? existing.token : "");
    const finalRegions = normalizeRegionsList(input.regions);
    const rec: RelaySourceRecord = {
      id: finalId,
      name: finalName,
      url: resolved.baseUrl,
      token: finalToken,
      regions: finalRegions,
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    if (!this.sql) {
      this.mem.set(finalId, rec);
      return { ...rec, regions: [...rec.regions] };
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO relay_sources
        (id, name, url, token, regions_json, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      rec.id,
      rec.name,
      rec.url,
      rec.token,
      JSON.stringify(rec.regions),
      rec.enabled ? 1 : 0,
      rec.createdAt,
      rec.updatedAt,
    );
    return { ...rec, regions: [...rec.regions] };
  }

  setEnabled(id: string, enabled: boolean): RelaySourceRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    return this.upsert({ ...existing, enabled });
  }

  setRegions(id: string, regions: unknown): RelaySourceRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    return this.upsert({ ...existing, regions });
  }

  delete(id: string): boolean {
    if (!this.sql) return this.mem.delete(id);
    this.sql.exec("DELETE FROM relay_sources WHERE id = ?", id);
    return true;
  }
}

export class SourceMetaStore {
  private readonly sql: SqlStorageLike | null;
  private readonly mem = new Map<
    string,
    {
      enabled: boolean;
      weight: number;
      maxPerMinute: number | null;
      maxConcurrency: number | null;
      maxPlaybackConcurrency: number | null;
    }
  >();

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS source_meta (
          id TEXT PRIMARY KEY,
          enabled INTEGER NOT NULL DEFAULT 1,
          weight INTEGER NOT NULL DEFAULT 1,
          max_per_minute INTEGER,
          max_concurrency INTEGER,
          max_playback_concurrency INTEGER,
          updated_at INTEGER NOT NULL
        )
      `);
      // Safe idempotent migration for existing DO SQLite tables created before per-source limits/weights.
      try {
        this.sql.exec("ALTER TABLE source_meta ADD COLUMN weight INTEGER");
      } catch {
        // Column already exists.
      }
      try {
        this.sql.exec("ALTER TABLE source_meta ADD COLUMN max_per_minute INTEGER");
      } catch {
        // Column already exists.
      }
      try {
        this.sql.exec("ALTER TABLE source_meta ADD COLUMN max_concurrency INTEGER");
      } catch {
        // Column already exists.
      }
      try {
        this.sql.exec("ALTER TABLE source_meta ADD COLUMN max_playback_concurrency INTEGER");
      } catch {
        // Column already exists.
      }
    }
  }

  private getRow(id: string): {
    enabled: boolean;
    weight: number;
    maxPerMinute: number | null;
    maxConcurrency: number | null;
    maxPlaybackConcurrency: number | null;
  } {
    if (!this.sql) {
      return (
        this.mem.get(id) ?? {
          enabled: true,
          weight: 1,
          maxPerMinute: null,
          maxConcurrency: null,
          maxPlaybackConcurrency: null,
        }
      );
    }
    for (const row of this.sql.exec(
      "SELECT enabled, weight, max_per_minute, max_concurrency, max_playback_concurrency FROM source_meta WHERE id = ?",
      id,
    )) {
      return {
        enabled: Number(row.enabled) !== 0,
        weight: parseSourceWeight(row.weight, 1),
        maxPerMinute: parseOptionalPosInt(row.max_per_minute),
        maxConcurrency: parseOptionalPosInt(row.max_concurrency),
        maxPlaybackConcurrency: parseOptionalPosInt(row.max_playback_concurrency),
      };
    }
    return {
      enabled: true,
      weight: 1,
      maxPerMinute: null,
      maxConcurrency: null,
      maxPlaybackConcurrency: null,
    };
  }

  isEnabled(id: string): boolean {
    return this.getRow(id).enabled;
  }

  getWeight(id: string): number {
    return this.getRow(id).weight;
  }

  getLimits(id: string): SourceRateLimit {
    const row = this.getRow(id);
    return {
      maxPerMinute: row.maxPerMinute,
      maxConcurrency: row.maxConcurrency,
      maxPlaybackConcurrency: row.maxPlaybackConcurrency,
    };
  }

  setEnabled(id: string, enabled: boolean): void {
    const cur = this.getRow(id);
    this.writeRow(id, enabled, cur.weight, cur.maxPerMinute, cur.maxConcurrency, cur.maxPlaybackConcurrency);
  }

  setWeight(id: string, weight: unknown): number {
    const cur = this.getRow(id);
    const nextWeight = parseSourceWeight(weight, 1);
    this.writeRow(id, cur.enabled, nextWeight, cur.maxPerMinute, cur.maxConcurrency, cur.maxPlaybackConcurrency);
    return nextWeight;
  }

  setLimits(
    id: string,
    limits: { maxPerMinute?: unknown; maxConcurrency?: unknown; maxPlaybackConcurrency?: unknown; weight?: unknown },
  ): SourceRateLimit & { weight: number } {
    const cur = this.getRow(id);
    const weight = "weight" in limits ? parseSourceWeight(limits.weight, 1) : cur.weight;
    const maxPerMinute =
      "maxPerMinute" in limits ? parseOptionalPosInt(limits.maxPerMinute) : cur.maxPerMinute;
    const maxConcurrency =
      "maxConcurrency" in limits ? parseOptionalPosInt(limits.maxConcurrency) : cur.maxConcurrency;
    const maxPlaybackConcurrency =
      "maxPlaybackConcurrency" in limits
        ? parseOptionalPosInt(limits.maxPlaybackConcurrency)
        : cur.maxPlaybackConcurrency;
    this.writeRow(id, cur.enabled, weight, maxPerMinute, maxConcurrency, maxPlaybackConcurrency);
    return { weight, maxPerMinute, maxConcurrency, maxPlaybackConcurrency };
  }

  private writeRow(
    id: string,
    enabled: boolean,
    weight: number,
    maxPerMinute: number | null,
    maxConcurrency: number | null,
    maxPlaybackConcurrency: number | null,
  ): void {
    if (!this.sql) {
      this.mem.set(id, { enabled, weight, maxPerMinute, maxConcurrency, maxPlaybackConcurrency });
      return;
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO source_meta (id, enabled, weight, max_per_minute, max_concurrency, max_playback_concurrency, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      enabled ? 1 : 0,
      weight,
      maxPerMinute,
      maxConcurrency,
      maxPlaybackConcurrency,
      Date.now(),
    );
  }

  delete(id: string): void {
    if (!this.sql) {
      this.mem.delete(id);
      return;
    }
    this.sql.exec("DELETE FROM source_meta WHERE id = ?", id);
  }
}

export class RuntimeConfigStore {
  private readonly sql: SqlStorageLike | null;
  private cached: StoredRuntimeConfig | null = null;

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS runtime_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
    }
  }

  load(): StoredRuntimeConfig {
    if (this.cached) return { ...this.cached };
    if (this.sql) {
      for (const row of this.sql.exec("SELECT json FROM runtime_config WHERE id = 1")) {
        try {
          this.cached = sanitizeRuntimeConfig(
            JSON.parse(String(row.json)) as Partial<Record<keyof StoredRuntimeConfig, unknown>>,
          );
          return { ...this.cached };
        } catch {
          break;
        }
      }
    }
    this.cached = { ...DEFAULT_RUNTIME_CONFIG };
    return { ...this.cached };
  }

  save(patch: Partial<Record<keyof StoredRuntimeConfig, unknown>> = {}): StoredRuntimeConfig {
    const current = this.load();
    const next = sanitizeRuntimeConfig(patch, current);
    this.cached = next;
    if (this.sql) {
      this.sql.exec(
        "INSERT OR REPLACE INTO runtime_config (id, json, updated_at) VALUES (1, ?, ?)",
        JSON.stringify(next),
        Date.now(),
      );
    }
    return { ...next };
  }

  bumpCacheEpoch(): StoredRuntimeConfig {
    const current = this.load();
    return this.save({
      cacheEpoch: current.cacheEpoch + 1,
      statusEpoch: current.statusEpoch + 1,
    });
  }

  bumpStatusEpoch(): StoredRuntimeConfig {
    const current = this.load();
    return this.save({ statusEpoch: current.statusEpoch + 1 });
  }

  bumpAuthEpoch(): StoredRuntimeConfig {
    const current = this.load();
    return this.save({ authEpoch: current.authEpoch + 1 });
  }
}
