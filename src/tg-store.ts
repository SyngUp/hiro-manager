import { normalizeClientKey, type WrapperRouteKind } from "./policy.ts";
import type { IpBanRecord, PublicRateLimitsConfig, SqlStorageLike, TgUserTier, WorkerEnv } from "./types.ts";

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();
const QUOTA_RETENTION_DAYS = 14;
const LAST_USED_THROTTLE_MS = 60_000;

export interface TgUserRecord {
  tgUserId: string;
  tgUsername: string;
  tgDisplayName: string;
  apiKeyHash: string;
  apiKeyEnc: string;
  apiKeyPrefix: string;
  tierOverride: "" | TgUserTier;
  banned: boolean;
  banReason: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number;
}

export interface TgAccountOwnerRecord {
  accountId: string;
  dsid: string;
  tgUserId: string;
  username: string;
  region: string;
  status: "active" | "invalid";
  invalidReason: string;
  createdAt: number;
  updatedAt: number;
}

export interface TgDailyUsage {
  utcDay: string;
  totalMiss: number;
  licenseCount: number;
  totalRequests: number;
  byEndpoint: Record<string, number>;
}

export interface IpDailyUsage {
  utcDay: string;
  totalMiss: number;
  totalRequests: number;
}

export interface EffectiveUserLimits {
  tier: TgUserTier;
  unlimited: boolean;
  multiplier: number;
  rateMultiplier: number;
  edgeQps: number;
  originQps: number;
  perMinute: number;
  perDay: number;
  licensePerDay: number;
  totalPerDay: number;
  concurrency: number;
}

export interface TgUserAdminView {
  tgUserId: string;
  tgUsername: string;
  tgDisplayName: string;
  apiKeyPrefix: string;
  effectiveTier: TgUserTier;
  tierOverride: "" | TgUserTier;
  banned: boolean;
  banReason: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number;
  accounts: TgAccountOwnerRecord[];
  activeAccountCount: number;
  usageToday: TgDailyUsage;
  limits: EffectiveUserLimits;
}

export type VerifyApiKeyResult =
  | {
      ok: true;
      user: TgUserRecord;
      effectiveTier: TgUserTier;
    }
  | {
      ok: false;
      status: number;
      msg: string;
      banned?: boolean;
    };

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function resolveKeyEncryptionSecret(env?: Partial<WorkerEnv>): string {
  return String(env?.TG_KEY_SECRET || env?.ADMIN_PASSWORD || env?.ADMIN_TOKEN || env?.TG_BOT_TOKEN || "").trim();
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", ENCODER.encode(input));
  return toHex(new Uint8Array(digest));
}

export function generateApiKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `hm_${toBase64Url(bytes)}`;
}

export function maskApiKey(rawKey: string): string {
  const key = String(rawKey || "").trim();
  if (key.length <= 12) return key ? `${key.slice(0, 3)}…` : "";
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.digest(
    "SHA-256",
    ENCODER.encode(`${secret}:hiro-manager-tg-key-v1`),
  );
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptApiKey(plainKey: string, secret: string): Promise<string> {
  if (!secret) return `plain:${plainKey}`;
  const key = await deriveAesKey(secret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, ENCODER.encode(plainKey));
  return `v1:${toBase64Url(iv)}:${toBase64Url(new Uint8Array(ct))}`;
}

export async function decryptApiKey(encoded: string, secret: string): Promise<string | null> {
  const raw = String(encoded || "");
  if (raw.startsWith("plain:")) return raw.slice(6);
  if (!raw.startsWith("v1:") || !secret) return null;
  const parts = raw.split(":");
  if (parts.length !== 3) return null;
  try {
    const iv = fromBase64Url(parts[1]!);
    const ct = fromBase64Url(parts[2]!);
    const key = await deriveAesKey(secret);
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ct as BufferSource,
    );
    return DECODER.decode(pt);
  } catch {
    return null;
  }
}

export function utcDayKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function secondsUntilNextUtcDay(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return Math.max(1, Math.ceil((nextMidnight - nowMs) / 1000));
}

export function computeEffectiveUserLimits(
  tier: TgUserTier,
  publicLimits: PublicRateLimitsConfig,
  globalConcurrency: number,
): EffectiveUserLimits {
  const isUnlimited = tier === "unlimited";
  const isSponsor = tier === "sponsor";
  const multiplier = isSponsor ? Math.max(1, publicLimits.sponsorMultiplier) : 1;
  const rateMultiplier = isSponsor ? Math.max(1, publicLimits.sponsorRateMultiplier) : 1;
  const maxConc = Math.max(1, globalConcurrency);
  const baseConc = Math.max(1, publicLimits.userConcurrency);
  const concurrency = isUnlimited
    ? maxConc
    : isSponsor
      ? Math.max(
          1,
          Math.min(
            maxConc,
            Math.min(baseConc * rateMultiplier, Math.max(baseConc, Math.floor(maxConc * 0.5))),
          ),
        )
      : Math.max(1, Math.min(maxConc, baseConc));

  return {
    tier,
    unlimited: isUnlimited,
    multiplier,
    rateMultiplier,
    edgeQps: Math.max(1, publicLimits.userEdgeQps * rateMultiplier),
    originQps: Math.max(1, publicLimits.userOriginQps * rateMultiplier),
    perMinute: Math.max(1, publicLimits.userPerMinute * rateMultiplier),
    perDay: Math.max(1, publicLimits.userPerDay * multiplier),
    licensePerDay: Math.max(1, publicLimits.userLicensePerDay * multiplier),
    totalPerDay: Math.max(1, publicLimits.userTotalPerDay * multiplier),
    concurrency,
  };
}

function parseTierOverride(raw: unknown): "" | TgUserTier {
  const low = String(raw || "").trim().toLowerCase();
  if (low === "user" || low === "sponsor" || low === "unlimited") return low;
  return "";
}

function parseByEndpoint(raw: unknown): Record<string, number> {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) out[k] = Math.floor(n);
    }
    return out;
  } catch {
    return {};
  }
}

export function formatTgUserLabel(user: Pick<TgUserRecord, "tgUserId" | "tgUsername" | "tgDisplayName">): string {
  if (user.tgUsername) return `@${user.tgUsername}`;
  if (user.tgDisplayName) return `${user.tgDisplayName} (${user.tgUserId})`;
  return `tg:${user.tgUserId}`;
}

const AUTO_BAN_FIRST_MS = 24 * 60 * 60 * 1000;
const AUTO_BAN_REPEAT_MS = 7 * 24 * 60 * 60 * 1000;
const AUTO_BAN_REPEAT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function normalizeBanClientKey(raw: string): string {
  const trimmed = String(raw || "").trim().toLowerCase();
  if (!trimmed || trimmed === "unknown") return "";
  const bare = trimmed.replace(/\/\d+$/, "").trim();
  if (!bare) return "";
  const normalized = normalizeClientKey(bare);
  return normalized && normalized !== "unknown" ? normalized : "";
}

export class TgAccessStore {
  private readonly sql: SqlStorageLike | null;
  private readonly memUsers = new Map<string, TgUserRecord>();
  private readonly memUsersByHash = new Map<string, string>();
  private readonly memOwners = new Map<string, TgAccountOwnerRecord>();
  private readonly memQuota = new Map<string, TgDailyUsage>();
  private readonly memIpQuota = new Map<string, IpDailyUsage>();
  private readonly memBans = new Map<string, IpBanRecord>();

  constructor(sql: SqlStorageLike | null = null) {
    this.sql = sql;
    if (this.sql) {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS tg_users (
          tg_user_id TEXT PRIMARY KEY,
          tg_username TEXT NOT NULL DEFAULT '',
          tg_display_name TEXT NOT NULL DEFAULT '',
          api_key_hash TEXT UNIQUE NOT NULL,
          api_key_enc TEXT NOT NULL,
          api_key_prefix TEXT NOT NULL,
          tier_override TEXT NOT NULL DEFAULT '',
          banned INTEGER NOT NULL DEFAULT 0,
          ban_reason TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          last_used_at INTEGER NOT NULL DEFAULT 0
        )
      `);
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS tg_account_owners (
          account_id TEXT PRIMARY KEY,
          dsid TEXT UNIQUE NOT NULL,
          tg_user_id TEXT NOT NULL,
          username TEXT NOT NULL DEFAULT '',
          region TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active',
          invalid_reason TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
      this.sql.exec(`
        CREATE INDEX IF NOT EXISTS idx_tg_account_owners_user
        ON tg_account_owners(tg_user_id)
      `);
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS tg_quota_daily (
          tg_user_id TEXT NOT NULL,
          utc_day TEXT NOT NULL,
          total_miss INTEGER NOT NULL DEFAULT 0,
          license_count INTEGER NOT NULL DEFAULT 0,
          total_requests INTEGER NOT NULL DEFAULT 0,
          by_endpoint_json TEXT NOT NULL DEFAULT '{}',
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (tg_user_id, utc_day)
        )
      `);
      try {
        this.sql.exec("ALTER TABLE tg_quota_daily ADD COLUMN total_requests INTEGER NOT NULL DEFAULT 0");
      } catch {
        // Column already exists.
      }
      this.sql.exec(`
        CREATE INDEX IF NOT EXISTS idx_tg_quota_daily_day
        ON tg_quota_daily(utc_day)
      `);
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS ip_quota_daily (
          client_key TEXT NOT NULL,
          utc_day TEXT NOT NULL,
          total_miss INTEGER NOT NULL DEFAULT 0,
          total_requests INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (client_key, utc_day)
        )
      `);
      this.sql.exec(`
        CREATE INDEX IF NOT EXISTS idx_ip_quota_daily_day
        ON ip_quota_daily(utc_day)
      `);
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS ip_bans (
          client_key TEXT PRIMARY KEY,
          source TEXT NOT NULL DEFAULT 'manual',
          reason TEXT NOT NULL DEFAULT '',
          strike_count INTEGER NOT NULL DEFAULT 1,
          banned_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        )
      `);
      this.sql.exec(`
        CREATE INDEX IF NOT EXISTS idx_ip_bans_expires
        ON ip_bans(expires_at)
      `);
    }
  }

  private rowToUser(row: Record<string, unknown>): TgUserRecord {
    return {
      tgUserId: String(row.tg_user_id),
      tgUsername: String(row.tg_username || ""),
      tgDisplayName: String(row.tg_display_name || ""),
      apiKeyHash: String(row.api_key_hash || ""),
      apiKeyEnc: String(row.api_key_enc || ""),
      apiKeyPrefix: String(row.api_key_prefix || ""),
      tierOverride: parseTierOverride(row.tier_override),
      banned: Number(row.banned) !== 0,
      banReason: String(row.ban_reason || ""),
      createdAt: Number(row.created_at) || 0,
      updatedAt: Number(row.updated_at) || 0,
      lastUsedAt: Number(row.last_used_at) || 0,
    };
  }

  private rowToOwner(row: Record<string, unknown>): TgAccountOwnerRecord {
    return {
      accountId: String(row.account_id),
      dsid: String(row.dsid),
      tgUserId: String(row.tg_user_id),
      username: String(row.username || ""),
      region: String(row.region || ""),
      status: String(row.status) === "invalid" ? "invalid" : "active",
      invalidReason: String(row.invalid_reason || ""),
      createdAt: Number(row.created_at) || 0,
      updatedAt: Number(row.updated_at) || 0,
    };
  }

  getUser(tgUserId: string): TgUserRecord | null {
    const id = String(tgUserId || "").trim();
    if (!id) return null;
    if (!this.sql) {
      const hit = this.memUsers.get(id);
      return hit ? { ...hit } : null;
    }
    for (const row of this.sql.exec("SELECT * FROM tg_users WHERE tg_user_id = ?", id)) {
      return this.rowToUser(row);
    }
    return null;
  }

  getUserByKeyHash(hash: string): TgUserRecord | null {
    const clean = String(hash || "").trim().toLowerCase();
    if (!clean) return null;
    if (!this.sql) {
      const uid = this.memUsersByHash.get(clean);
      if (!uid) return null;
      const hit = this.memUsers.get(uid);
      return hit ? { ...hit } : null;
    }
    for (const row of this.sql.exec("SELECT * FROM tg_users WHERE api_key_hash = ?", clean)) {
      return this.rowToUser(row);
    }
    return null;
  }

  listUsers(): TgUserRecord[] {
    if (!this.sql) {
      return [...this.memUsers.values()]
        .map((u) => ({ ...u }))
        .sort((a, b) => b.createdAt - a.createdAt);
    }
    const out: TgUserRecord[] = [];
    for (const row of this.sql.exec("SELECT * FROM tg_users ORDER BY created_at DESC")) {
      out.push(this.rowToUser(row));
    }
    return out;
  }

  private writeUser(rec: TgUserRecord, prevHash = ""): void {
    if (!this.sql) {
      if (prevHash && prevHash !== rec.apiKeyHash) {
        this.memUsersByHash.delete(prevHash);
      }
      this.memUsers.set(rec.tgUserId, { ...rec });
      this.memUsersByHash.set(rec.apiKeyHash, rec.tgUserId);
      return;
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO tg_users (
        tg_user_id, tg_username, tg_display_name, api_key_hash, api_key_enc, api_key_prefix,
        tier_override, banned, ban_reason, created_at, updated_at, last_used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      rec.tgUserId,
      rec.tgUsername,
      rec.tgDisplayName,
      rec.apiKeyHash,
      rec.apiKeyEnc,
      rec.apiKeyPrefix,
      rec.tierOverride,
      rec.banned ? 1 : 0,
      rec.banReason,
      rec.createdAt,
      rec.updatedAt,
      rec.lastUsedAt,
    );
  }

  async getOrCreateUser(
    profile: { tgUserId: string; tgUsername?: string; tgDisplayName?: string },
    secret: string,
    nowMs = Date.now(),
  ): Promise<{ created: boolean; user: TgUserRecord; apiKey: string | null }> {
    const id = String(profile.tgUserId || "").trim();
    if (!id) throw new Error("tgUserId is required");
    const username = String(profile.tgUsername || "").trim().replace(/^@+/, "");
    const displayName = String(profile.tgDisplayName || "").trim();

    const existing = this.getUser(id);
    if (existing) {
      if (
        (username && username !== existing.tgUsername) ||
        (displayName && displayName !== existing.tgDisplayName)
      ) {
        const updated: TgUserRecord = {
          ...existing,
          tgUsername: username || existing.tgUsername,
          tgDisplayName: displayName || existing.tgDisplayName,
          updatedAt: nowMs,
        };
        this.writeUser(updated, existing.apiKeyHash);
        const plain = await decryptApiKey(updated.apiKeyEnc, secret);
        return { created: false, user: updated, apiKey: plain };
      }
      const plain = await decryptApiKey(existing.apiKeyEnc, secret);
      return { created: false, user: existing, apiKey: plain };
    }

    const plainKey = generateApiKey();
    const hash = await sha256Hex(plainKey);
    const enc = await encryptApiKey(plainKey, secret);
    const rec: TgUserRecord = {
      tgUserId: id,
      tgUsername: username,
      tgDisplayName: displayName,
      apiKeyHash: hash,
      apiKeyEnc: enc,
      apiKeyPrefix: maskApiKey(plainKey),
      tierOverride: "",
      banned: false,
      banReason: "",
      createdAt: nowMs,
      updatedAt: nowMs,
      lastUsedAt: 0,
    };
    this.writeUser(rec);
    return { created: true, user: rec, apiKey: plainKey };
  }

  updateUserProfile(
    tgUserId: string,
    profile: { tgUsername?: string; tgDisplayName?: string },
    nowMs = Date.now(),
  ): TgUserRecord | null {
    const existing = this.getUser(tgUserId);
    if (!existing) return null;
    const username = String(profile.tgUsername || "").trim().replace(/^@+/, "");
    const displayName = String(profile.tgDisplayName || "").trim();
    if (
      (!username || username === existing.tgUsername) &&
      (!displayName || displayName === existing.tgDisplayName)
    ) {
      return existing;
    }
    const updated: TgUserRecord = {
      ...existing,
      tgUsername: username || existing.tgUsername,
      tgDisplayName: displayName || existing.tgDisplayName,
      updatedAt: nowMs,
    };
    this.writeUser(updated, existing.apiKeyHash);
    return updated;
  }

  async getDecryptedKey(tgUserId: string, secret: string): Promise<string | null> {
    const user = this.getUser(tgUserId);
    if (!user) return null;
    return decryptApiKey(user.apiKeyEnc, secret);
  }

  async revokeKey(
    tgUserId: string,
    secret: string,
    nowMs = Date.now(),
  ): Promise<{ user: TgUserRecord; apiKey: string } | null> {
    const existing = this.getUser(tgUserId);
    if (!existing) return null;
    const plainKey = generateApiKey();
    const hash = await sha256Hex(plainKey);
    const enc = await encryptApiKey(plainKey, secret);
    const updated: TgUserRecord = {
      ...existing,
      apiKeyHash: hash,
      apiKeyEnc: enc,
      apiKeyPrefix: maskApiKey(plainKey),
      updatedAt: nowMs,
    };
    this.writeUser(updated, existing.apiKeyHash);
    return { user: updated, apiKey: plainKey };
  }

  async verifyApiKey(rawKey: string): Promise<VerifyApiKeyResult> {
    const clean = String(rawKey || "").trim();
    if (!clean) {
      return { ok: false, status: 401, msg: "API key required" };
    }
    const hash = await sha256Hex(clean);
    const user = this.getUserByKeyHash(hash);
    if (!user) {
      return { ok: false, status: 401, msg: "Invalid API key" };
    }
    if (user.banned) {
      return {
        ok: false,
        status: 403,
        msg: user.banReason ? `API key suspended: ${user.banReason}` : "API key suspended",
        banned: true,
      };
    }
    const effectiveTier = this.getEffectiveTier(user);
    return { ok: true, user, effectiveTier };
  }

  touchLastUsed(tgUserId: string, nowMs = Date.now()): void {
    const existing = this.getUser(tgUserId);
    if (!existing) return;
    if (nowMs - existing.lastUsedAt < LAST_USED_THROTTLE_MS) return;
    const updated: TgUserRecord = { ...existing, lastUsedAt: nowMs };
    this.writeUser(updated, existing.apiKeyHash);
  }

  setUserBanned(tgUserId: string, banned: boolean, reason = "", nowMs = Date.now()): TgUserRecord | null {
    const existing = this.getUser(tgUserId);
    if (!existing) return null;
    const updated: TgUserRecord = {
      ...existing,
      banned: Boolean(banned),
      banReason: banned ? String(reason || "").trim().slice(0, 200) : "",
      updatedAt: nowMs,
    };
    this.writeUser(updated, existing.apiKeyHash);
    return updated;
  }

  setUserTierOverride(tgUserId: string, tierOverride: unknown, nowMs = Date.now()): TgUserRecord | null {
    const existing = this.getUser(tgUserId);
    if (!existing) return null;
    const updated: TgUserRecord = {
      ...existing,
      tierOverride: parseTierOverride(tierOverride),
      updatedAt: nowMs,
    };
    this.writeUser(updated, existing.apiKeyHash);
    return updated;
  }

  deleteUser(tgUserId: string): boolean {
    const existing = this.getUser(tgUserId);
    if (!existing) return false;
    if (!this.sql) {
      this.memUsersByHash.delete(existing.apiKeyHash);
      this.memUsers.delete(existing.tgUserId);
      for (const [k] of this.memQuota) {
        if (k.startsWith(`${existing.tgUserId}|`)) this.memQuota.delete(k);
      }
      return true;
    }
    this.sql.exec("DELETE FROM tg_users WHERE tg_user_id = ?", existing.tgUserId);
    this.sql.exec("DELETE FROM tg_quota_daily WHERE tg_user_id = ?", existing.tgUserId);
    return true;
  }

  listAccountOwners(): TgAccountOwnerRecord[] {
    if (!this.sql) {
      return [...this.memOwners.values()]
        .map((o) => ({ ...o }))
        .sort((a, b) => a.createdAt - b.createdAt);
    }
    const out: TgAccountOwnerRecord[] = [];
    for (const row of this.sql.exec("SELECT * FROM tg_account_owners ORDER BY created_at ASC")) {
      out.push(this.rowToOwner(row));
    }
    return out;
  }

  listUserAccounts(tgUserId: string): TgAccountOwnerRecord[] {
    const id = String(tgUserId || "").trim();
    if (!id) return [];
    if (!this.sql) {
      return [...this.memOwners.values()]
        .filter((o) => o.tgUserId === id)
        .map((o) => ({ ...o }))
        .sort((a, b) => a.createdAt - b.createdAt);
    }
    const out: TgAccountOwnerRecord[] = [];
    for (const row of this.sql.exec(
      "SELECT * FROM tg_account_owners WHERE tg_user_id = ? ORDER BY created_at ASC",
      id,
    )) {
      out.push(this.rowToOwner(row));
    }
    return out;
  }

  getAccountOwner(accountId: string): TgAccountOwnerRecord | null {
    const id = String(accountId || "").trim();
    if (!id) return null;
    if (!this.sql) {
      const hit = this.memOwners.get(id);
      return hit ? { ...hit } : null;
    }
    for (const row of this.sql.exec("SELECT * FROM tg_account_owners WHERE account_id = ?", id)) {
      return this.rowToOwner(row);
    }
    return null;
  }

  getAccountOwnerByDsid(dsid: string): TgAccountOwnerRecord | null {
    const clean = String(dsid || "").trim();
    if (!clean) return null;
    if (!this.sql) {
      for (const o of this.memOwners.values()) {
        if (o.dsid === clean) return { ...o };
      }
      return null;
    }
    for (const row of this.sql.exec("SELECT * FROM tg_account_owners WHERE dsid = ?", clean)) {
      return this.rowToOwner(row);
    }
    return null;
  }

  bindAccountOwner(
    input: { accountId: string; dsid: string; tgUserId: string; username?: string; region?: string },
    nowMs = Date.now(),
  ): TgAccountOwnerRecord {
    const accountId = String(input.accountId || "").trim();
    const dsid = String(input.dsid || "").trim();
    const tgUserId = String(input.tgUserId || "").trim();
    if (!accountId || !dsid || !tgUserId) {
      throw new Error("accountId, dsid, and tgUserId are required");
    }
    const existingByDsid = this.getAccountOwnerByDsid(dsid);
    if (existingByDsid && existingByDsid.tgUserId !== tgUserId) {
      throw new Error("Apple ID is already linked to another Telegram user");
    }
    const existing = this.getAccountOwner(accountId) || existingByDsid;
    const rec: TgAccountOwnerRecord = {
      accountId,
      dsid,
      tgUserId,
      username: String(input.username || existing?.username || "").trim(),
      region: String(input.region || existing?.region || "").trim().toLowerCase(),
      status: "active",
      invalidReason: "",
      createdAt: existing?.createdAt || nowMs,
      updatedAt: nowMs,
    };

    if (!this.sql) {
      if (existingByDsid && existingByDsid.accountId !== accountId) {
        this.memOwners.delete(existingByDsid.accountId);
      }
      this.memOwners.set(accountId, { ...rec });
      return { ...rec };
    }
    if (existingByDsid && existingByDsid.accountId !== accountId) {
      this.sql.exec("DELETE FROM tg_account_owners WHERE account_id = ?", existingByDsid.accountId);
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO tg_account_owners (
        account_id, dsid, tg_user_id, username, region, status, invalid_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      rec.accountId,
      rec.dsid,
      rec.tgUserId,
      rec.username,
      rec.region,
      rec.status,
      rec.invalidReason,
      rec.createdAt,
      rec.updatedAt,
    );
    return rec;
  }

  removeAccountOwner(accountId: string): TgAccountOwnerRecord | null {
    const existing = this.getAccountOwner(accountId);
    if (!existing) return null;
    if (!this.sql) {
      this.memOwners.delete(existing.accountId);
      return existing;
    }
    this.sql.exec("DELETE FROM tg_account_owners WHERE account_id = ?", existing.accountId);
    return existing;
  }

  markAccountStatus(
    accountId: string,
    status: "active" | "invalid",
    reason = "",
    nowMs = Date.now(),
  ): { owner: TgAccountOwnerRecord; prevTier: TgUserTier; nextTier: TgUserTier } | null {
    const existing = this.getAccountOwner(accountId);
    if (!existing) return null;
    const user = this.getUser(existing.tgUserId);
    const prevTier: TgUserTier = user ? this.getEffectiveTier(user) : "user";
    const updated: TgAccountOwnerRecord = {
      ...existing,
      status,
      invalidReason: status === "invalid" ? String(reason || "").trim().slice(0, 240) : "",
      updatedAt: nowMs,
    };
    if (!this.sql) {
      this.memOwners.set(updated.accountId, { ...updated });
    } else {
      this.sql.exec(
        "UPDATE tg_account_owners SET status = ?, invalid_reason = ?, updated_at = ? WHERE account_id = ?",
        updated.status,
        updated.invalidReason,
        updated.updatedAt,
        updated.accountId,
      );
    }
    const nextTier: TgUserTier = user ? this.getEffectiveTier(user) : "user";
    return { owner: updated, prevTier, nextTier };
  }

  countActiveUserAccounts(tgUserId: string): number {
    return this.listUserAccounts(tgUserId).filter((a) => a.status === "active").length;
  }

  getEffectiveTier(user: TgUserRecord): TgUserTier {
    if (user.tierOverride) return user.tierOverride;
    return this.countActiveUserAccounts(user.tgUserId) > 0 ? "sponsor" : "user";
  }

  getDailyUsage(tgUserId: string, nowMs = Date.now()): TgDailyUsage {
    const id = String(tgUserId || "").trim();
    const day = utcDayKey(nowMs);
    if (!id) {
      return { utcDay: day, totalMiss: 0, licenseCount: 0, totalRequests: 0, byEndpoint: {} };
    }
    if (!this.sql) {
      const hit = this.memQuota.get(`${id}|${day}`);
      return hit
        ? {
            utcDay: day,
            totalMiss: hit.totalMiss,
            licenseCount: hit.licenseCount,
            totalRequests: Math.max(hit.totalRequests, hit.totalMiss),
            byEndpoint: { ...hit.byEndpoint },
          }
        : { utcDay: day, totalMiss: 0, licenseCount: 0, totalRequests: 0, byEndpoint: {} };
    }
    for (const row of this.sql.exec(
      "SELECT total_miss, license_count, total_requests, by_endpoint_json FROM tg_quota_daily WHERE tg_user_id = ? AND utc_day = ?",
      id,
      day,
    )) {
      const totalMiss = Number(row.total_miss) || 0;
      const totalRequests = Math.max(Number(row.total_requests) || 0, totalMiss);
      return {
        utcDay: day,
        totalMiss,
        licenseCount: Number(row.license_count) || 0,
        totalRequests,
        byEndpoint: parseByEndpoint(row.by_endpoint_json),
      };
    }
    return { utcDay: day, totalMiss: 0, licenseCount: 0, totalRequests: 0, byEndpoint: {} };
  }

  private writeUserDailyUsage(tgUserId: string, usage: TgDailyUsage, nowMs: number): void {
    if (!this.sql) {
      this.memQuota.set(`${tgUserId}|${usage.utcDay}`, {
        ...usage,
        byEndpoint: { ...usage.byEndpoint },
      });
      return;
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO tg_quota_daily (
        tg_user_id, utc_day, total_miss, license_count, total_requests, by_endpoint_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      tgUserId,
      usage.utcDay,
      usage.totalMiss,
      usage.licenseCount,
      usage.totalRequests,
      JSON.stringify(usage.byEndpoint),
      nowMs,
    );
  }

  checkUserDailyTotalAllowed(
    tgUserId: string,
    limits: Pick<EffectiveUserLimits, "totalPerDay"> & { unlimited?: boolean },
    nowMs = Date.now(),
  ): { ok: true; usage: TgDailyUsage } | { ok: false; retryAfterSec: number; usage: TgDailyUsage } {
    const usage = this.getDailyUsage(tgUserId, nowMs);
    if (limits.unlimited) return { ok: true, usage };
    if (usage.totalRequests >= limits.totalPerDay) {
      return { ok: false, retryAfterSec: secondsUntilNextUtcDay(nowMs), usage };
    }
    return { ok: true, usage };
  }

  incrementUserTotalRequests(tgUserId: string, delta = 1, nowMs = Date.now()): TgDailyUsage {
    const n = Math.max(0, Math.floor(delta));
    const cur = this.getDailyUsage(tgUserId, nowMs);
    if (n === 0 || !tgUserId) return cur;
    const next: TgDailyUsage = {
      ...cur,
      totalRequests: cur.totalRequests + n,
    };
    this.writeUserDailyUsage(tgUserId, next, nowMs);
    return next;
  }

  checkDailyMissAllowed(
    tgUserId: string,
    routeKind: WrapperRouteKind,
    limits: EffectiveUserLimits,
    nowMs = Date.now(),
  ):
    | { ok: true; usage: TgDailyUsage }
    | {
        ok: false;
        limitKind: "user-per-day" | "user-license-per-day" | "daily-total";
        retryAfterSec: number;
        usage: TgDailyUsage;
      } {
    const usage = this.getDailyUsage(tgUserId, nowMs);
    if (limits.unlimited) return { ok: true, usage };
    if (usage.totalRequests >= limits.totalPerDay) {
      return {
        ok: false,
        limitKind: "daily-total",
        retryAfterSec: secondsUntilNextUtcDay(nowMs),
        usage,
      };
    }
    if (routeKind === "license" && usage.licenseCount >= limits.licensePerDay) {
      return {
        ok: false,
        limitKind: "user-license-per-day",
        retryAfterSec: secondsUntilNextUtcDay(nowMs),
        usage,
      };
    }
    if (usage.totalMiss >= limits.perDay) {
      return {
        ok: false,
        limitKind: "user-per-day",
        retryAfterSec: secondsUntilNextUtcDay(nowMs),
        usage,
      };
    }
    return { ok: true, usage };
  }

  recordDailyMiss(tgUserId: string, routeKind: WrapperRouteKind, nowMs = Date.now()): TgDailyUsage {
    const usage = this.getDailyUsage(tgUserId, nowMs);
    const next: TgDailyUsage = {
      utcDay: usage.utcDay,
      totalMiss: usage.totalMiss + 1,
      licenseCount: routeKind === "license" ? usage.licenseCount + 1 : usage.licenseCount,
      totalRequests: usage.totalRequests + 1,
      byEndpoint: {
        ...usage.byEndpoint,
        [routeKind]: (usage.byEndpoint[routeKind] || 0) + 1,
      },
    };
    this.writeUserDailyUsage(tgUserId, next, nowMs);
    return next;
  }

  checkAndRecordDailyMiss(
    tgUserId: string,
    routeKind: WrapperRouteKind,
    limits: EffectiveUserLimits,
    nowMs = Date.now(),
  ):
    | { ok: true; usage: TgDailyUsage }
    | {
        ok: false;
        limitKind: "user-per-day" | "user-license-per-day" | "daily-total";
        retryAfterSec: number;
        usage: TgDailyUsage;
      } {
    const check = this.checkDailyMissAllowed(tgUserId, routeKind, limits, nowMs);
    if (!check.ok) return check;
    const next = this.recordDailyMiss(tgUserId, routeKind, nowMs);
    return { ok: true, usage: next };
  }

  getIpDailyUsage(clientKey: string, nowMs = Date.now()): IpDailyUsage {
    const key = String(clientKey || "").trim();
    const day = utcDayKey(nowMs);
    if (!key) return { utcDay: day, totalMiss: 0, totalRequests: 0 };
    if (!this.sql) {
      const hit = this.memIpQuota.get(`${key}|${day}`);
      return hit
        ? {
            utcDay: day,
            totalMiss: hit.totalMiss,
            totalRequests: Math.max(hit.totalRequests, hit.totalMiss),
          }
        : { utcDay: day, totalMiss: 0, totalRequests: 0 };
    }
    for (const row of this.sql.exec(
      "SELECT total_miss, total_requests FROM ip_quota_daily WHERE client_key = ? AND utc_day = ?",
      key,
      day,
    )) {
      const totalMiss = Number(row.total_miss) || 0;
      return {
        utcDay: day,
        totalMiss,
        totalRequests: Math.max(Number(row.total_requests) || 0, totalMiss),
      };
    }
    return { utcDay: day, totalMiss: 0, totalRequests: 0 };
  }

  private writeIpDailyUsage(clientKey: string, usage: IpDailyUsage, nowMs: number): void {
    if (!this.sql) {
      this.memIpQuota.set(`${clientKey}|${usage.utcDay}`, { ...usage });
      return;
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO ip_quota_daily (
        client_key, utc_day, total_miss, total_requests, updated_at
      ) VALUES (?, ?, ?, ?, ?)`,
      clientKey,
      usage.utcDay,
      usage.totalMiss,
      usage.totalRequests,
      nowMs,
    );
  }

  checkIpDailyTotalAllowed(
    clientKey: string,
    ipTotalPerDay: number,
    nowMs = Date.now(),
  ): { ok: true; usage: IpDailyUsage } | { ok: false; retryAfterSec: number; usage: IpDailyUsage } {
    const usage = this.getIpDailyUsage(clientKey, nowMs);
    if (usage.totalRequests >= ipTotalPerDay) {
      return { ok: false, retryAfterSec: secondsUntilNextUtcDay(nowMs), usage };
    }
    return { ok: true, usage };
  }

  checkIpDailyMissAllowed(
    clientKey: string,
    ipPerDay: number,
    ipTotalPerDay: number,
    nowMs = Date.now(),
  ):
    | { ok: true; usage: IpDailyUsage }
    | { ok: false; limitKind: "ip-quota" | "daily-total"; retryAfterSec: number; usage: IpDailyUsage } {
    const usage = this.getIpDailyUsage(clientKey, nowMs);
    if (usage.totalRequests >= ipTotalPerDay) {
      return { ok: false, limitKind: "daily-total", retryAfterSec: secondsUntilNextUtcDay(nowMs), usage };
    }
    if (usage.totalMiss >= ipPerDay) {
      return { ok: false, limitKind: "ip-quota", retryAfterSec: secondsUntilNextUtcDay(nowMs), usage };
    }
    return { ok: true, usage };
  }

  recordIpDailyMiss(clientKey: string, nowMs = Date.now()): IpDailyUsage {
    const cur = this.getIpDailyUsage(clientKey, nowMs);
    const next: IpDailyUsage = {
      utcDay: cur.utcDay,
      totalMiss: cur.totalMiss + 1,
      totalRequests: cur.totalRequests + 1,
    };
    this.writeIpDailyUsage(clientKey, next, nowMs);
    return next;
  }

  incrementIpTotalRequests(clientKey: string, delta = 1, nowMs = Date.now()): IpDailyUsage {
    const n = Math.max(0, Math.floor(delta));
    const cur = this.getIpDailyUsage(clientKey, nowMs);
    if (n === 0 || !clientKey) return cur;
    const next: IpDailyUsage = {
      ...cur,
      totalRequests: cur.totalRequests + n,
    };
    this.writeIpDailyUsage(clientKey, next, nowMs);
    return next;
  }

  countActiveIpClientsToday(nowMs = Date.now()): number {
    const day = utcDayKey(nowMs);
    if (!this.sql) {
      let count = 0;
      for (const k of this.memIpQuota.keys()) {
        if (k.endsWith(`|${day}`)) count += 1;
      }
      return count;
    }
    for (const row of this.sql.exec("SELECT COUNT(*) AS cnt FROM ip_quota_daily WHERE utc_day = ?", day)) {
      return Number(row.cnt) || 0;
    }
    return 0;
  }

  countActiveTgUsersToday(nowMs = Date.now()): number {
    const day = utcDayKey(nowMs);
    if (!this.sql) {
      let count = 0;
      for (const k of this.memQuota.keys()) {
        if (k.endsWith(`|${day}`)) count += 1;
      }
      return count;
    }
    for (const row of this.sql.exec("SELECT COUNT(*) AS cnt FROM tg_quota_daily WHERE utc_day = ?", day)) {
      return Number(row.cnt) || 0;
    }
    return 0;
  }

  recordEdgeTotalsBatch(items: ReadonlyArray<{ subject: string; count: number }>, nowMs = Date.now()): number {
    let applied = 0;
    for (const item of items) {
      const subject = String(item?.subject || "").trim();
      const count = Math.max(0, Math.floor(Number(item?.count) || 0));
      if (!subject || count <= 0) continue;
      if (subject.startsWith("tg:")) {
        const uid = subject.slice(3).trim();
        if (uid) {
          this.incrementUserTotalRequests(uid, count, nowMs);
          applied += count;
        }
      } else if (subject.startsWith("ip:")) {
        const ipKey = subject.slice(3).trim();
        if (ipKey) {
          this.incrementIpTotalRequests(ipKey, count, nowMs);
          applied += count;
        }
      }
    }
    return applied;
  }

  listDailyTotalExceededSubjects(
    nowMs: number,
    ipTotalPerDay: number,
    publicLimits: PublicRateLimitsConfig,
    globalConcurrency: number,
    maxItems = 2000,
  ): { utcDay: string; subjects: string[] } {
    const day = utcDayKey(nowMs);
    const out: string[] = [];

    if (!this.sql) {
      for (const [k, usage] of this.memIpQuota) {
        if (!k.endsWith(`|${day}`)) continue;
        if (usage.totalRequests >= ipTotalPerDay) {
          out.push(`ip:${k.slice(0, -(day.length + 1))}`);
          if (out.length >= maxItems) return { utcDay: day, subjects: out };
        }
      }
      for (const [k, usage] of this.memQuota) {
        if (!k.endsWith(`|${day}`)) continue;
        const uid = k.slice(0, -(day.length + 1));
        const user = this.getUser(uid);
        if (!user) continue;
        const tier = this.getEffectiveTier(user);
        if (tier === "unlimited") continue;
        const limits = computeEffectiveUserLimits(tier, publicLimits, globalConcurrency);
        if (usage.totalRequests >= limits.totalPerDay) {
          out.push(`tg:${uid}`);
          if (out.length >= maxItems) return { utcDay: day, subjects: out };
        }
      }
      return { utcDay: day, subjects: out };
    }

    for (const row of this.sql.exec(
      "SELECT client_key FROM ip_quota_daily WHERE utc_day = ? AND total_requests >= ? ORDER BY total_requests DESC LIMIT ?",
      day,
      ipTotalPerDay,
      maxItems,
    )) {
      out.push(`ip:${String(row.client_key)}`);
    }
    if (out.length >= maxItems) return { utcDay: day, subjects: out };

    const minUserThreshold = Math.max(1, publicLimits.userTotalPerDay);
    for (const row of this.sql.exec(
      "SELECT tg_user_id, total_requests FROM tg_quota_daily WHERE utc_day = ? AND total_requests >= ? ORDER BY total_requests DESC LIMIT ?",
      day,
      minUserThreshold,
      maxItems,
    )) {
      const uid = String(row.tg_user_id);
      const totalReqs = Number(row.total_requests) || 0;
      const user = this.getUser(uid);
      if (!user) continue;
      const tier = this.getEffectiveTier(user);
      if (tier === "unlimited") continue;
      const limits = computeEffectiveUserLimits(tier, publicLimits, globalConcurrency);
      if (totalReqs >= limits.totalPerDay) {
        out.push(`tg:${uid}`);
        if (out.length >= maxItems) break;
      }
    }
    return { utcDay: day, subjects: out };
  }

  listDailyMissExceededSubjects(
    nowMs: number,
    ipPerDay: number,
    publicLimits: PublicRateLimitsConfig,
    globalConcurrency: number,
    maxItems = 2000,
  ): { utcDay: string; subjects: string[] } {
    const day = utcDayKey(nowMs);
    const out: string[] = [];

    if (!this.sql) {
      for (const [k, usage] of this.memIpQuota) {
        if (!k.endsWith(`|${day}`)) continue;
        if (usage.totalMiss >= ipPerDay) {
          out.push(`ip:${k.slice(0, -(day.length + 1))}`);
          if (out.length >= maxItems) return { utcDay: day, subjects: out };
        }
      }
      for (const [k, usage] of this.memQuota) {
        if (!k.endsWith(`|${day}`)) continue;
        const uid = k.slice(0, -(day.length + 1));
        const user = this.getUser(uid);
        if (!user) continue;
        const tier = this.getEffectiveTier(user);
        if (tier === "unlimited") continue;
        const limits = computeEffectiveUserLimits(tier, publicLimits, globalConcurrency);
        if (usage.totalMiss >= limits.perDay) {
          out.push(`tg:${uid}`);
          if (out.length >= maxItems) return { utcDay: day, subjects: out };
        }
      }
      return { utcDay: day, subjects: out };
    }

    for (const row of this.sql.exec(
      "SELECT client_key FROM ip_quota_daily WHERE utc_day = ? AND total_miss >= ? ORDER BY total_miss DESC LIMIT ?",
      day,
      ipPerDay,
      maxItems,
    )) {
      out.push(`ip:${String(row.client_key)}`);
    }
    if (out.length >= maxItems) return { utcDay: day, subjects: out };

    const minUserThreshold = Math.max(1, publicLimits.userPerDay);
    for (const row of this.sql.exec(
      "SELECT tg_user_id, total_miss FROM tg_quota_daily WHERE utc_day = ? AND total_miss >= ? ORDER BY total_miss DESC LIMIT ?",
      day,
      minUserThreshold,
      maxItems,
    )) {
      const uid = String(row.tg_user_id);
      const totalMiss = Number(row.total_miss) || 0;
      const user = this.getUser(uid);
      if (!user) continue;
      const tier = this.getEffectiveTier(user);
      if (tier === "unlimited") continue;
      const limits = computeEffectiveUserLimits(tier, publicLimits, globalConcurrency);
      if (totalMiss >= limits.perDay) {
        out.push(`tg:${uid}`);
        if (out.length >= maxItems) break;
      }
    }
    return { utcDay: day, subjects: out };
  }

  listIpDailyTotalExceeded(
    nowMs: number,
    ipTotalPerDay: number,
    maxItems = 2000,
  ): { utcDay: string; subjects: string[] } {
    const day = utcDayKey(nowMs);
    if (ipTotalPerDay <= 0) return { utcDay: day, subjects: [] };
    const out: string[] = [];
    if (!this.sql) {
      for (const [k, usage] of this.memIpQuota) {
        if (!k.endsWith(`|${day}`)) continue;
        if (usage.totalRequests >= ipTotalPerDay) {
          out.push(`ip:${k.slice(0, -(day.length + 1))}`);
          if (out.length >= maxItems) break;
        }
      }
      return { utcDay: day, subjects: out };
    }
    for (const row of this.sql.exec(
      "SELECT client_key FROM ip_quota_daily WHERE utc_day = ? AND total_requests >= ? ORDER BY total_requests DESC LIMIT ?",
      day,
      ipTotalPerDay,
      maxItems,
    )) {
      out.push(`ip:${String(row.client_key)}`);
    }
    return { utcDay: day, subjects: out };
  }

  listIpDailyMissExceeded(
    nowMs: number,
    ipPerDay: number,
    maxItems = 2000,
  ): { utcDay: string; subjects: string[] } {
    const day = utcDayKey(nowMs);
    if (ipPerDay <= 0) return { utcDay: day, subjects: [] };
    const out: string[] = [];
    if (!this.sql) {
      for (const [k, usage] of this.memIpQuota) {
        if (!k.endsWith(`|${day}`)) continue;
        if (usage.totalMiss >= ipPerDay) {
          out.push(`ip:${k.slice(0, -(day.length + 1))}`);
          if (out.length >= maxItems) break;
        }
      }
      return { utcDay: day, subjects: out };
    }
    for (const row of this.sql.exec(
      "SELECT client_key FROM ip_quota_daily WHERE utc_day = ? AND total_miss >= ? ORDER BY total_miss DESC LIMIT ?",
      day,
      ipPerDay,
      maxItems,
    )) {
      out.push(`ip:${String(row.client_key)}`);
    }
    return { utcDay: day, subjects: out };
  }

  private rowToBan(row: Record<string, unknown>): IpBanRecord {
    return {
      clientKey: String(row.client_key || ""),
      source: String(row.source || "") === "auto" ? "auto" : "manual",
      reason: String(row.reason || ""),
      strikeCount: Math.max(1, Number(row.strike_count) || 1),
      bannedAt: Number(row.banned_at) || 0,
      expiresAt: Number(row.expires_at) || 0,
      updatedAt: Number(row.updated_at) || 0,
    };
  }

  getBan(rawKey: string): IpBanRecord | null {
    const key = normalizeBanClientKey(rawKey);
    if (!key) return null;
    if (!this.sql) {
      const hit = this.memBans.get(key);
      return hit ? { ...hit } : null;
    }
    for (const row of this.sql.exec("SELECT * FROM ip_bans WHERE client_key = ?", key)) {
      return this.rowToBan(row);
    }
    return null;
  }

  private writeBan(rec: IpBanRecord): void {
    if (!this.sql) {
      this.memBans.set(rec.clientKey, { ...rec });
      return;
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO ip_bans (
        client_key, source, reason, strike_count, banned_at, expires_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      rec.clientKey,
      rec.source,
      rec.reason,
      rec.strikeCount,
      rec.bannedAt,
      rec.expiresAt,
      rec.updatedAt,
    );
  }

  banClient(
    rawKey: string,
    opts: { durationSec?: number | null; reason?: string; source?: "auto" | "manual" } = {},
    nowMs = Date.now(),
  ): IpBanRecord | null {
    const key = normalizeBanClientKey(rawKey);
    if (!key) return null;
    const existing = this.getBan(key);
    const dur =
      typeof opts.durationSec === "number" && Number.isFinite(opts.durationSec) && opts.durationSec > 0
        ? Math.floor(opts.durationSec) * 1000
        : 0;
    const rec: IpBanRecord = {
      clientKey: key,
      source: opts.source === "auto" ? "auto" : "manual",
      reason: String(opts.reason || "").trim().slice(0, 200),
      strikeCount: existing ? existing.strikeCount : 1,
      bannedAt: nowMs,
      expiresAt: dur > 0 ? nowMs + dur : 0,
      updatedAt: nowMs,
    };
    this.writeBan(rec);
    return rec;
  }

  recordAutoBanStrike(rawKey: string, reason: string, nowMs = Date.now()): IpBanRecord | null {
    const key = normalizeBanClientKey(rawKey);
    if (!key) return null;
    const existing = this.getBan(key);
    // Preserve an existing permanent manual ban instead of downgrading it.
    if (existing && existing.source === "manual" && existing.expiresAt === 0) {
      return existing;
    }
    const isRepeat = Boolean(existing && nowMs - existing.bannedAt <= AUTO_BAN_REPEAT_WINDOW_MS);
    const strikeCount = isRepeat ? (existing!.strikeCount + 1) : 1;
    const durationMs = strikeCount >= 2 ? AUTO_BAN_REPEAT_MS : AUTO_BAN_FIRST_MS;
    const nextExpires = nowMs + durationMs;
    const rec: IpBanRecord = {
      clientKey: key,
      source: "auto",
      reason: String(reason || "Repeated 429 burst").trim().slice(0, 200),
      strikeCount,
      bannedAt: nowMs,
      expiresAt: existing && existing.expiresAt > nextExpires ? existing.expiresAt : nextExpires,
      updatedAt: nowMs,
    };
    this.writeBan(rec);
    return rec;
  }

  unbanClient(rawKey: string): boolean {
    const key = normalizeBanClientKey(rawKey);
    if (!key) return false;
    const existing = this.getBan(key);
    if (!existing) return false;
    if (!this.sql) {
      return this.memBans.delete(key);
    }
    this.sql.exec("DELETE FROM ip_bans WHERE client_key = ?", key);
    return true;
  }

  listActiveBans(nowMs = Date.now(), maxItems = 500): IpBanRecord[] {
    const pruneBefore = nowMs - 14 * 24 * 60 * 60 * 1000;
    if (!this.sql) {
      const out: IpBanRecord[] = [];
      for (const [k, rec] of this.memBans) {
        if (rec.expiresAt > 0 && rec.expiresAt < pruneBefore) {
          this.memBans.delete(k);
          continue;
        }
        if (rec.expiresAt === 0 || rec.expiresAt > nowMs) {
          out.push({ ...rec });
        }
      }
      out.sort((a, b) => b.bannedAt - a.bannedAt);
      return out.slice(0, maxItems);
    }
    try {
      this.sql.exec("DELETE FROM ip_bans WHERE expires_at > 0 AND expires_at < ?", pruneBefore);
    } catch {
      // Best-effort cleanup.
    }
    const out: IpBanRecord[] = [];
    for (const row of this.sql.exec(
      "SELECT * FROM ip_bans WHERE expires_at = 0 OR expires_at > ? ORDER BY banned_at DESC LIMIT ?",
      nowMs,
      maxItems,
    )) {
      out.push(this.rowToBan(row));
    }
    return out;
  }

  listActiveBanKeys(nowMs = Date.now(), maxItems = 2000): Array<{ key: string; expiresAt: number }> {
    return this.listActiveBans(nowMs, maxItems).map((b) => ({
      key: b.clientKey,
      expiresAt: b.expiresAt,
    }));
  }

  listUsersForAdmin(
    nowMs: number,
    publicLimits: PublicRateLimitsConfig,
    globalConcurrency: number,
  ): TgUserAdminView[] {
    const users = this.listUsers();
    const allOwners = this.listAccountOwners();
    const ownersByUser = new Map<string, TgAccountOwnerRecord[]>();
    for (const o of allOwners) {
      const list = ownersByUser.get(o.tgUserId) || [];
      list.push(o);
      ownersByUser.set(o.tgUserId, list);
    }
    return users.map((u) => {
      const accounts = ownersByUser.get(u.tgUserId) || [];
      const activeAccountCount = accounts.filter((a) => a.status === "active").length;
      const effectiveTier: TgUserTier = u.tierOverride || (activeAccountCount > 0 ? "sponsor" : "user");
      const usageToday = this.getDailyUsage(u.tgUserId, nowMs);
      const limits = computeEffectiveUserLimits(effectiveTier, publicLimits, globalConcurrency);
      return {
        tgUserId: u.tgUserId,
        tgUsername: u.tgUsername,
        tgDisplayName: u.tgDisplayName,
        apiKeyPrefix: u.apiKeyPrefix,
        effectiveTier,
        tierOverride: u.tierOverride,
        banned: u.banned,
        banReason: u.banReason,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
        lastUsedAt: u.lastUsedAt,
        accounts,
        activeAccountCount,
        usageToday,
        limits,
      };
    });
  }

  sweep(nowMs = Date.now()): void {
    const cutoffDay = utcDayKey(nowMs - QUOTA_RETENTION_DAYS * 86_400_000);
    if (!this.sql) {
      for (const [key, val] of this.memQuota) {
        if (val.utcDay < cutoffDay) this.memQuota.delete(key);
      }
      for (const [key, val] of this.memIpQuota) {
        if (val.utcDay < cutoffDay) this.memIpQuota.delete(key);
      }
      return;
    }
    this.sql.exec("DELETE FROM tg_quota_daily WHERE utc_day < ?", cutoffDay);
    this.sql.exec("DELETE FROM ip_quota_daily WHERE utc_day < ?", cutoffDay);
  }
}
