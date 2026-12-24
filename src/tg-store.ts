import type { WrapperRouteKind } from "./policy.ts";
import type { PublicRateLimitsConfig, SqlStorageLike, TgUserTier, WorkerEnv } from "./types.ts";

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
  byEndpoint: Record<string, number>;
}

export interface EffectiveUserLimits {
  tier: TgUserTier;
  multiplier: number;
  perMinute: number;
  perDay: number;
  licensePerDay: number;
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
  const multiplier = tier === "sponsor" ? Math.max(1, publicLimits.sponsorMultiplier) : 1;
  const maxConc = Math.max(1, globalConcurrency);
  return {
    tier,
    multiplier,
    perMinute: Math.max(1, publicLimits.userPerMinute * multiplier),
    perDay: Math.max(1, publicLimits.userPerDay * multiplier),
    licensePerDay: Math.max(1, publicLimits.userLicensePerDay * multiplier),
    concurrency: Math.max(1, Math.min(maxConc, publicLimits.userConcurrency * multiplier)),
  };
}

function parseTierOverride(raw: unknown): "" | TgUserTier {
  const low = String(raw || "").trim().toLowerCase();
  if (low === "user" || low === "sponsor") return low;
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

export class TgAccessStore {
  private readonly sql: SqlStorageLike | null;
  private readonly memUsers = new Map<string, TgUserRecord>();
  private readonly memUsersByHash = new Map<string, string>();
  private readonly memOwners = new Map<string, TgAccountOwnerRecord>();
  private readonly memQuota = new Map<string, TgDailyUsage>();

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
          by_endpoint_json TEXT NOT NULL DEFAULT '{}',
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (tg_user_id, utc_day)
        )
      `);
      this.sql.exec(`
        CREATE INDEX IF NOT EXISTS idx_tg_quota_daily_day
        ON tg_quota_daily(utc_day)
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
      return { utcDay: day, totalMiss: 0, licenseCount: 0, byEndpoint: {} };
    }
    if (!this.sql) {
      const hit = this.memQuota.get(`${id}|${day}`);
      return hit
        ? { utcDay: day, totalMiss: hit.totalMiss, licenseCount: hit.licenseCount, byEndpoint: { ...hit.byEndpoint } }
        : { utcDay: day, totalMiss: 0, licenseCount: 0, byEndpoint: {} };
    }
    for (const row of this.sql.exec(
      "SELECT total_miss, license_count, by_endpoint_json FROM tg_quota_daily WHERE tg_user_id = ? AND utc_day = ?",
      id,
      day,
    )) {
      return {
        utcDay: day,
        totalMiss: Number(row.total_miss) || 0,
        licenseCount: Number(row.license_count) || 0,
        byEndpoint: parseByEndpoint(row.by_endpoint_json),
      };
    }
    return { utcDay: day, totalMiss: 0, licenseCount: 0, byEndpoint: {} };
  }

  checkAndRecordDailyMiss(
    tgUserId: string,
    routeKind: WrapperRouteKind,
    limits: EffectiveUserLimits,
    nowMs = Date.now(),
  ):
    | { ok: true; usage: TgDailyUsage }
    | { ok: false; limitKind: "user-per-day" | "user-license-per-day"; retryAfterSec: number; usage: TgDailyUsage } {
    const usage = this.getDailyUsage(tgUserId, nowMs);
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

    const nextByEndpoint: Record<string, number> = {
      ...usage.byEndpoint,
      [routeKind]: (usage.byEndpoint[routeKind] || 0) + 1,
    };
    const next: TgDailyUsage = {
      utcDay: usage.utcDay,
      totalMiss: usage.totalMiss + 1,
      licenseCount: routeKind === "license" ? usage.licenseCount + 1 : usage.licenseCount,
      byEndpoint: nextByEndpoint,
    };

    if (!this.sql) {
      this.memQuota.set(`${tgUserId}|${next.utcDay}`, {
        ...next,
        byEndpoint: { ...next.byEndpoint },
      });
    } else {
      this.sql.exec(
        `INSERT OR REPLACE INTO tg_quota_daily (
          tg_user_id, utc_day, total_miss, license_count, by_endpoint_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        tgUserId,
        next.utcDay,
        next.totalMiss,
        next.licenseCount,
        JSON.stringify(next.byEndpoint),
        nowMs,
      );
    }

    return { ok: true, usage: next };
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
      return;
    }
    this.sql.exec("DELETE FROM tg_quota_daily WHERE utc_day < ?", cutoffDay);
  }
}
