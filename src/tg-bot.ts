import { evaluateSubscriptionStatus } from "amcore-hiro-ts/account";
import { buildWebDemoConnectUrl } from "./connect-protocol.ts";
import type { EventLogInput } from "./event-log.ts";
import type { NativeEngineLike } from "./native-engine.ts";
import {
  computeEffectiveUserLimits,
  type TgAccessStore,
  type TgAccountOwnerRecord,
} from "./tg-store.ts";
import type { EffectiveConfig, KeyFormat, NativeAccountView, WorkerEnv } from "./types.ts";

const ENCODER = new TextEncoder();
const PENDING_TG_LOGIN_TTL_MS = 5 * 60 * 1000;
const ACCOUNT_CHECK_COOLDOWN_MS = 5 * 60 * 1000;
const TELEGRAM_API_BASE = "https://api.telegram.org";

export const TG_BOT_COMMANDS: ReadonlyArray<{ command: string; description: string }> = Object.freeze([
  { command: "start", description: "Show usage guide and commands" },
  { command: "help", description: "Show usage guide and commands" },
  { command: "status", description: "View online regions and extended protocol capabilities" },
  { command: "newkey", description: "Generate your API key" },
  { command: "mykey", description: "View your API key and usage examples" },
  { command: "revoke", description: "Revoke current key and issue a new one" },
  { command: "quota", description: "Check today's quota, rate limits and endpoint stats" },
  { command: "accounts", description: "View or check your linked Apple Music accounts" },
  { command: "login", description: "Link an Apple Music account for 3x quota (auto-deleted)" },
  { command: "code", description: "Submit 2FA verification code (auto-deleted)" },
  { command: "cancel", description: "Cancel a pending 2FA login and clear credentials" },
  { command: "logout", description: "Unlink your contributed Apple Music account" },
  { command: "issue", description: "Open a prefilled GitHub issue to report a bug or question" },
]);

export interface TgPoolStatusSnapshot {
  readyCount: number;
  degradedCount: number;
  nativeRegions: string[];
  relayOnlyRegions: string[];
  allRegions: string[];
  capabilities: {
    keyFormats: KeyFormat[];
    defaultKeyFormat: KeyFormat;
    webPlayback: boolean;
    license: boolean;
    licenseDrmTypes: Array<"wv" | "pr">;
    mvFairPlayKey: boolean;
    classic: boolean;
  };
}

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel" | string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
}

export interface TelegramUpdate {
  update_id?: number;
  message?: TelegramMessage;
}

interface PendingTgLogin {
  email: string;
  password: string;
  pendingId: string;
  expiresAt: number;
}

export interface TgWebhookHandleResult {
  ok: boolean;
  action: string;
  invalidateMeta: boolean;
}

export interface TgBotControllerOptions {
  tgStore: TgAccessStore;
  nativeEngine: NativeEngineLike;
  env: Partial<WorkerEnv>;
  getEffectiveConfig: () => EffectiveConfig;
  getKeySecret: () => string;
  getPoolStatusSnapshot?: () => Promise<TgPoolStatusSnapshot>;
  issueConnectTicket?: (tgUserId: string) => string | null;
  revokeConnectTickets?: (tgUserId: string) => void;
  onSourceActivated: (accountId: string) => void;
  onSourceRemoved: (accountId: string) => void;
  onAuthChanged: () => void;
  onCacheChanged: () => void;
  logEvent: (entry: EventLogInput) => void;
  fetchImpl?: typeof globalThis.fetch;
  now?: () => number;
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function hmacDigest(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    ENCODER.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, ENCODER.encode(message));
  return new Uint8Array(sig);
}

export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const salt = "hiro-manager-tg-const-eq-v1";
  const [da, db] = await Promise.all([hmacDigest(salt, String(a)), hmacDigest(salt, String(b))]);
  if (da.byteLength !== db.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < da.byteLength; i++) diff |= da[i]! ^ db[i]!;
  return diff === 0;
}

export function isTgBotConfigured(env?: Partial<WorkerEnv>): boolean {
  return Boolean(String(env?.TG_BOT_TOKEN || "").trim());
}

export function isTgWebhookConfigured(env?: Partial<WorkerEnv>): boolean {
  return Boolean(String(env?.TG_BOT_TOKEN || "").trim() && String(env?.TG_WEBHOOK_SECRET || "").trim());
}

export async function verifyTelegramWebhookSecret(
  request: Request,
  env?: Partial<WorkerEnv>,
): Promise<{ ok: true } | { ok: false; status: number; msg: string }> {
  const secret = String(env?.TG_WEBHOOK_SECRET || "").trim();
  const token = String(env?.TG_BOT_TOKEN || "").trim();
  if (!token || !secret) {
    return { ok: false, status: 503, msg: "Telegram bot webhook is not configured" };
  }
  const provided = (request.headers.get("x-telegram-bot-api-secret-token") || "").trim();
  if (!provided || !(await constantTimeEqual(provided, secret))) {
    return { ok: false, status: 401, msg: "Invalid Telegram webhook secret" };
  }
  return { ok: true };
}

function displayNameForTgUser(user: TelegramUser): string {
  return [user.first_name || "", user.last_name || ""].map((s) => s.trim()).filter(Boolean).join(" ");
}

function parseCommand(text: string): { cmd: string; rawArgs: string } | null {
  const trimmed = String(text || "").trim();
  if (!trimmed.startsWith("/")) return null;
  const match = /^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  return {
    cmd: match[1]!.toLowerCase(),
    rawArgs: (match[2] || "").trim(),
  };
}

function evaluateAccountSubscription(
  account: NativeAccountView,
  checkResult: { valid: boolean; subscription: unknown; reason?: string } | null,
  nowMs: number,
): { ok: boolean; reason: string } {
  if (checkResult && !checkResult.valid) {
    return { ok: false, reason: checkResult.reason || "Account session is not valid" };
  }
  const candidates: Array<Record<string, unknown>> = [];
  if (checkResult?.subscription && typeof checkResult.subscription === "object" && !Array.isArray(checkResult.subscription)) {
    const subObj = checkResult.subscription as Record<string, unknown>;
    if (subObj.active === true) return { ok: true, reason: "" };
    if (subObj.active === false) {
      return {
        ok: false,
        reason: String(subObj.reason || subObj.state || "Apple Music subscription is not active"),
      };
    }
    candidates.push(subObj);
  }
  if (account.subscription && typeof account.subscription === "object" && !Array.isArray(account.subscription)) {
    const subObj = account.subscription as Record<string, unknown>;
    if (subObj.active === true) return { ok: true, reason: "" };
    if (subObj.active === false) {
      return {
        ok: false,
        reason: String(subObj.reason || subObj.state || "Apple Music subscription is not active"),
      };
    }
    candidates.push(subObj);
  }
  for (const doc of candidates) {
    const evaluated = evaluateSubscriptionStatus(doc, nowMs, "tg-login");
    if (evaluated.active === true) return { ok: true, reason: "" };
    if (evaluated.active === false) {
      return {
        ok: false,
        reason: evaluated.reason || `Subscription status: ${evaluated.state}`,
      };
    }
  }
  return { ok: false, reason: "No active Apple Music subscription detected on this Apple ID" };
}

export class TelegramApiClient {
  private readonly getToken: () => string;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(getToken: () => string, fetchImpl: typeof globalThis.fetch) {
    this.getToken = getToken;
    this.fetchImpl = fetchImpl;
  }

  private async call<T = unknown>(
    method: string,
    body?: Record<string, unknown>,
  ): Promise<{ ok: boolean; result?: T; description?: string; status: number }> {
    const token = this.getToken().trim();
    if (!token) {
      return { ok: false, description: "TG_BOT_TOKEN is not configured", status: 503 };
    }
    try {
      const res = await this.fetchImpl(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body || {}),
      });
      const parsed = (await res.json().catch(() => null)) as
        | { ok?: boolean; result?: T; description?: string }
        | null;
      return {
        ok: Boolean(res.ok && parsed?.ok),
        result: parsed?.result,
        description: parsed?.description ? String(parsed.description) : undefined,
        status: res.status,
      };
    } catch (err) {
      return {
        ok: false,
        description: err instanceof Error ? err.message : "Telegram API network error",
        status: 502,
      };
    }
  }

  async sendMessage(
    chatId: number | string,
    htmlText: string,
    opts?: { replyMarkup?: Record<string, unknown> },
  ): Promise<boolean> {
    const res = await this.call("sendMessage", {
      chat_id: chatId,
      text: htmlText,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(opts?.replyMarkup ? { reply_markup: opts.replyMarkup } : {}),
    });
    return res.ok;
  }

  async deleteMessage(chatId: number | string, messageId: number): Promise<boolean> {
    const res = await this.call("deleteMessage", {
      chat_id: chatId,
      message_id: messageId,
    });
    return res.ok;
  }

  async setWebhook(url: string, secretToken: string): Promise<{ ok: boolean; description?: string }> {
    const res = await this.call("setWebhook", {
      url,
      secret_token: secretToken,
      allowed_updates: ["message"],
      drop_pending_updates: false,
    });
    return { ok: res.ok, description: res.description };
  }

  async deleteWebhook(): Promise<{ ok: boolean; description?: string }> {
    const res = await this.call("deleteWebhook", { drop_pending_updates: false });
    return { ok: res.ok, description: res.description };
  }

  async getWebhookInfo(): Promise<{
    ok: boolean;
    result?: {
      url?: string;
      pending_update_count?: number;
      last_error_date?: number;
      last_error_message?: string;
    };
    description?: string;
  }> {
    return this.call("getWebhookInfo");
  }

  async getMe(): Promise<{ ok: boolean; result?: { id?: number; username?: string; first_name?: string }; description?: string }> {
    return this.call("getMe");
  }

  async setMyCommands(
    commands: ReadonlyArray<{ command: string; description: string }>,
  ): Promise<{ ok: boolean; description?: string }> {
    const res = await this.call("setMyCommands", { commands });
    return { ok: res.ok, description: res.description };
  }
}

export class TgBotController {
  private readonly tgStore: TgAccessStore;
  private readonly nativeEngine: NativeEngineLike;
  private readonly env: Partial<WorkerEnv>;
  private readonly getEffectiveConfig: () => EffectiveConfig;
  private readonly getKeySecret: () => string;
  private readonly getPoolStatusSnapshot?: () => Promise<TgPoolStatusSnapshot>;
  private readonly issueConnectTicket?: (tgUserId: string) => string | null;
  private readonly revokeConnectTickets?: (tgUserId: string) => void;
  private readonly onSourceActivated: (accountId: string) => void;
  private readonly onSourceRemoved: (accountId: string) => void;
  private readonly onAuthChanged: () => void;
  private readonly onCacheChanged: () => void;
  private readonly logEvent: (entry: EventLogInput) => void;
  private readonly now: () => number;
  readonly api: TelegramApiClient;

  private readonly pendingLogins = new Map<string, PendingTgLogin>();
  private readonly loginLocks = new Set<string>();
  private readonly lastAccountCheckAt = new Map<string, number>();

  constructor(opts: TgBotControllerOptions) {
    this.tgStore = opts.tgStore;
    this.nativeEngine = opts.nativeEngine;
    this.env = opts.env;
    this.getEffectiveConfig = opts.getEffectiveConfig;
    this.getKeySecret = opts.getKeySecret;
    this.getPoolStatusSnapshot = opts.getPoolStatusSnapshot;
    this.issueConnectTicket = opts.issueConnectTicket;
    this.revokeConnectTickets = opts.revokeConnectTickets;
    this.onSourceActivated = opts.onSourceActivated;
    this.onSourceRemoved = opts.onSourceRemoved;
    this.onAuthChanged = opts.onAuthChanged;
    this.onCacheChanged = opts.onCacheChanged;
    this.logEvent = opts.logEvent;
    this.now = opts.now ?? (() => Date.now());
    const fetchImpl = opts.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.api = new TelegramApiClient(() => String(this.env.TG_BOT_TOKEN || ""), fetchImpl);
  }

  private sweepPending(): void {
    const now = this.now();
    for (const [uid, entry] of this.pendingLogins) {
      if (entry.expiresAt <= now) this.pendingLogins.delete(uid);
    }
  }

  private formatPublicBaseUrl(eff: EffectiveConfig): string {
    const raw = String(eff.publicApiBaseUrl || "").trim().replace(/\/+$/, "");
    if (/^https?:\/\//i.test(raw)) return raw;
    const firstHost = String(eff.publicApiHosts || "")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .find(Boolean);
    if (firstHost) {
      return /^https?:\/\//i.test(firstHost) ? firstHost.replace(/\/+$/, "") : `https://${firstHost}`;
    }
    return "https://hm.amdl.dev";
  }

  private formatPublicHostDisplay(eff: EffectiveConfig): string {
    return this.formatPublicBaseUrl(eff).replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }

  private formatWebDemoBaseUrl(eff: EffectiveConfig): string {
    const raw = String(eff.allowedOrigins || "").trim();
    for (const part of raw.split(",")) {
      const trimmed = part.trim().replace(/\/+$/, "");
      if (!trimmed) continue;
      try {
        const u = new URL(trimmed);
        if (u.protocol === "https:" || u.protocol === "http:") {
          return u.origin;
        }
      } catch {
        // Ignore invalid origin entries.
      }
    }
    return "";
  }

  private buildConnectButtonMarkup(
    tgUserId: string,
    eff: EffectiveConfig,
  ): {
    replyMarkup: Record<string, unknown>;
    connectUrl: string;
    demoConnectUrl?: string;
  } | null {
    if (!this.issueConnectTicket) return null;
    const desktopTicket = this.issueConnectTicket(tgUserId);
    if (!desktopTicket) return null;
    const base = this.formatPublicBaseUrl(eff);
    const connectUrl = `${base}/connect/${encodeURIComponent(desktopTicket)}`;
    const row: Array<{ text: string; url: string }> = [{ text: "Open in AMDL", url: connectUrl }];

    let demoConnectUrl: string | undefined;
    const demoBase = this.formatWebDemoBaseUrl(eff);
    if (demoBase) {
      const demoTicket = this.issueConnectTicket(tgUserId);
      if (demoTicket) {
        demoConnectUrl = buildWebDemoConnectUrl(demoBase, base, demoTicket);
        row.push({ text: "Open in Web Demo", url: demoConnectUrl });
      }
    }
    return {
      connectUrl,
      demoConnectUrl,
      replyMarkup: {
        inline_keyboard: [row],
      },
    };
  }

  private formatConnectHintLine(connectBtn: { demoConnectUrl?: string } | null): string {
    if (!connectBtn) return "";
    if (connectBtn.demoConnectUrl) {
      return "Tap a button below to connect AMDL Desktop (2.7.3+) or Web Demo automatically (links expire in 5 min).";
    }
    return "Tap <b>Open in AMDL</b> below to connect automatically (requires AMDL Desktop 2.7.3+, expires in 5 min).";
  }

  private formatKeyCredentialsLines(apiKey: string, host: string): string[] {
    const escapedKey = escapeHtml(apiKey);
    return [
      `Key: <tg-spoiler><code>${escapedKey}</code></tg-spoiler>`,
      `URL: <tg-spoiler><code>https://${escapedKey}@${host}</code></tg-spoiler>`,
      `Header: <tg-spoiler><code>Authorization: Bearer ${escapedKey}</code></tg-spoiler>`,
    ];
  }

  private buildHelpText(eff: EffectiveConfig): string {
    const host = escapeHtml(this.formatPublicHostDisplay(eff));
    const lim = eff.publicLimits;
    const fmt = (n: number) => n.toLocaleString("en-US");
    return [
      `<b>AMDL Relay Bot</b> (<code>${host}</code>)`,
      "Personal API keys for the standalone Apple Music wrapper API.",
      "",
      "<b>Commands</b>",
      "/newkey · /mykey · /revoke — create, view, or rotate your key",
      "/quota — today's usage, rate limits &amp; endpoint breakdown",
      "/status — online regions &amp; enabled endpoints",
      "/accounts — view or check your linked Apple IDs",
      "/issue [summary] — report a bug on GitHub",
      "",
      `<b>${lim.sponsorMultiplier}x Quota (Sponsor)</b>`,
      `Send <code>/login &lt;apple_id&gt; &lt;password&gt;</code> to link an active Apple Music account (${lim.sponsorMultiplier}x daily, ${lim.sponsorRateMultiplier}x rate). Your message is deleted immediately; use <code>/code &lt;6-digit&gt;</code> for 2FA, /cancel to abort, or /logout to unlink.`,
      "",
      "<b>Usage</b>",
      "Header: <code>Authorization: Bearer &lt;key&gt;</code>",
      `URL: <code>https://&lt;key&gt;@${host}</code>`,
      "",
      "<b>Limits (default · UTC day)</b>",
      `${fmt(lim.userTotalPerDay)} total req/day (incl. cache) · ${fmt(lim.userPerDay)} origin misses/day · ${lim.userEdgeQps} req/s · ${lim.userConcurrency} concurrent.`,
      "Cache hits don't use origin quotas, but still count toward total &amp; QPS limits (HTTP 429 on limit).",
    ].join("\n");
  }

  async handleWebhookUpdate(update: TelegramUpdate): Promise<TgWebhookHandleResult> {
    this.sweepPending();
    const msg = update?.message;
    if (!msg || !msg.from || !msg.chat || typeof msg.text !== "string") {
      return { ok: true, action: "ignored", invalidateMeta: false };
    }
    if (msg.from.is_bot) {
      return { ok: true, action: "ignored-bot", invalidateMeta: false };
    }

    const parsed = parseCommand(msg.text);
    if (!parsed) {
      return { ok: true, action: "ignored-text", invalidateMeta: false };
    }

    const tgUserId = String(msg.from.id);
    const tgUsername = String(msg.from.username || "").trim();
    const tgDisplayName = displayNameForTgUser(msg.from);
    const chatId = msg.chat.id;
    const isPrivate = msg.chat.type === "private";

    if (!isPrivate) {
      if (parsed.cmd === "login" || parsed.cmd === "code") {
        await this.api.deleteMessage(chatId, msg.message_id);
      }
      await this.api.sendMessage(
        chatId,
        "Please message me in a <b>private chat</b> to manage API keys or link an Apple Music account.",
      );
      return { ok: true, action: "reject-group", invalidateMeta: false };
    }

    if (parsed.cmd === "login") {
      const deleted = await this.api.deleteMessage(chatId, msg.message_id);
      return this.handleLoginCommand({
        chatId,
        tgUserId,
        tgUsername,
        tgDisplayName,
        rawArgs: parsed.rawArgs,
        messageDeleted: deleted,
      });
    }

    if (parsed.cmd === "code") {
      await this.api.deleteMessage(chatId, msg.message_id);
      return this.handleCodeCommand({
        chatId,
        tgUserId,
        tgUsername,
        tgDisplayName,
        rawArgs: parsed.rawArgs,
      });
    }

    const eff = this.getEffectiveConfig();
    if (parsed.cmd === "start" || parsed.cmd === "help") {
      await this.api.sendMessage(chatId, this.buildHelpText(eff));
      return { ok: true, action: `tg.${parsed.cmd}`, invalidateMeta: false };
    }

    if (parsed.cmd === "status") {
      return this.handleStatusCommand({ chatId, eff });
    }
    if (parsed.cmd === "accounts") {
      return this.handleAccountsCommand({
        chatId,
        tgUserId,
        tgUsername,
        tgDisplayName,
        rawArgs: parsed.rawArgs,
        eff,
      });
    }
    if (parsed.cmd === "check") {
      return this.handleAccountsCommand({
        chatId,
        tgUserId,
        tgUsername,
        tgDisplayName,
        rawArgs: "check",
        eff,
      });
    }
    if (parsed.cmd === "cancel") {
      return this.handleCancelCommand({ chatId, tgUserId });
    }
    if (parsed.cmd === "issue") {
      return this.handleIssueCommand({
        chatId,
        tgUserId,
        rawArgs: parsed.rawArgs,
        eff,
      });
    }
    if (parsed.cmd === "newkey") {
      return this.handleNewKeyCommand({ chatId, tgUserId, tgUsername, tgDisplayName, eff });
    }
    if (parsed.cmd === "mykey") {
      return this.handleMyKeyCommand({ chatId, tgUserId, tgUsername, tgDisplayName, eff });
    }
    if (parsed.cmd === "revoke") {
      return this.handleRevokeCommand({ chatId, tgUserId, tgUsername, tgDisplayName, eff });
    }
    if (parsed.cmd === "quota") {
      return this.handleQuotaCommand({ chatId, tgUserId, tgUsername, tgDisplayName, eff });
    }
    if (parsed.cmd === "logout") {
      return this.handleLogoutCommand({ chatId, tgUserId, rawArgs: parsed.rawArgs });
    }

    await this.api.sendMessage(chatId, "Unknown command. Send /help to see available commands.");
    return { ok: true, action: "tg.unknown", invalidateMeta: false };
  }

  private async handleNewKeyCommand(ctx: {
    chatId: number;
    tgUserId: string;
    tgUsername: string;
    tgDisplayName: string;
    eff: EffectiveConfig;
  }): Promise<TgWebhookHandleResult> {
    const existing = this.tgStore.getUser(ctx.tgUserId);
    if (existing?.banned) {
      await this.api.sendMessage(
        ctx.chatId,
        `Your account is suspended.${existing.banReason ? ` Reason: ${escapeHtml(existing.banReason)}` : ""}`,
      );
      return { ok: true, action: "tg.newkey.banned", invalidateMeta: false };
    }

    const secret = this.getKeySecret();
    const res = await this.tgStore.getOrCreateUser(
      { tgUserId: ctx.tgUserId, tgUsername: ctx.tgUsername, tgDisplayName: ctx.tgDisplayName },
      secret,
      this.now(),
    );
    const host = escapeHtml(this.formatPublicHostDisplay(ctx.eff));

    if (!res.created) {
      await this.api.sendMessage(
        ctx.chatId,
        "You already have an API key. Use /mykey to view it or /revoke to replace it.",
      );
      return { ok: true, action: "tg.newkey.exists", invalidateMeta: false };
    }

    this.onAuthChanged();
    this.logEvent({
      category: "admin",
      level: "info",
      action: "tg.newkey",
      status: 200,
      summary: `TG user ${ctx.tgUsername ? `@${ctx.tgUsername}` : ctx.tgUserId} created API key`,
      detail: { tgUserId: ctx.tgUserId, tgUsername: ctx.tgUsername || undefined },
    });

    const credLines = res.apiKey
      ? this.formatKeyCredentialsLines(res.apiKey, host)
      : ["Key: (unavailable)"];
    const connectBtn = res.apiKey ? this.buildConnectButtonMarkup(ctx.tgUserId, ctx.eff) : null;
    await this.api.sendMessage(
      ctx.chatId,
      [
        "<b>Account created.</b>",
        "",
        ...credLines,
        "",
        ...(connectBtn ? [this.formatConnectHintLine(connectBtn)] : []),
        "Send /quota to view your limits.",
      ].join("\n"),
      connectBtn ? { replyMarkup: connectBtn.replyMarkup } : undefined,
    );
    return { ok: true, action: "tg.newkey", invalidateMeta: true };
  }

  private async handleMyKeyCommand(ctx: {
    chatId: number;
    tgUserId: string;
    tgUsername: string;
    tgDisplayName: string;
    eff: EffectiveConfig;
  }): Promise<TgWebhookHandleResult> {
    const user = this.tgStore.getUser(ctx.tgUserId);
    if (!user) {
      await this.api.sendMessage(ctx.chatId, "No account found yet. Send /newkey to generate your API key.");
      return { ok: true, action: "tg.mykey.missing", invalidateMeta: false };
    }
    this.tgStore.updateUserProfile(ctx.tgUserId, { tgUsername: ctx.tgUsername, tgDisplayName: ctx.tgDisplayName }, this.now());
    if (user.banned) {
      await this.api.sendMessage(
        ctx.chatId,
        `Your account is suspended.${user.banReason ? ` Reason: ${escapeHtml(user.banReason)}` : ""}`,
      );
      return { ok: true, action: "tg.mykey.banned", invalidateMeta: false };
    }
    const plain = await this.tgStore.getDecryptedKey(ctx.tgUserId, this.getKeySecret());
    if (!plain) {
      await this.api.sendMessage(
        ctx.chatId,
        "Your stored key cannot be decrypted (encryption secret changed). Send /revoke to issue a new key.",
      );
      return { ok: true, action: "tg.mykey.decrypt-error", invalidateMeta: false };
    }
    const host = escapeHtml(this.formatPublicHostDisplay(ctx.eff));
    const connectBtn = this.buildConnectButtonMarkup(ctx.tgUserId, ctx.eff);
    await this.api.sendMessage(
      ctx.chatId,
      [
        "<b>Your API key</b>",
        "",
        ...this.formatKeyCredentialsLines(plain, host),
        ...(connectBtn ? ["", this.formatConnectHintLine(connectBtn)] : []),
      ].join("\n"),
      connectBtn ? { replyMarkup: connectBtn.replyMarkup } : undefined,
    );
    return { ok: true, action: "tg.mykey", invalidateMeta: false };
  }

  private async handleRevokeCommand(ctx: {
    chatId: number;
    tgUserId: string;
    tgUsername: string;
    tgDisplayName: string;
    eff: EffectiveConfig;
  }): Promise<TgWebhookHandleResult> {
    const user = this.tgStore.getUser(ctx.tgUserId);
    if (!user) {
      await this.api.sendMessage(ctx.chatId, "No account found yet. Send /newkey to create one.");
      return { ok: true, action: "tg.revoke.missing", invalidateMeta: false };
    }
    if (user.banned) {
      await this.api.sendMessage(
        ctx.chatId,
        `Your account is suspended.${user.banReason ? ` Reason: ${escapeHtml(user.banReason)}` : ""}`,
      );
      return { ok: true, action: "tg.revoke.banned", invalidateMeta: false };
    }
    this.tgStore.updateUserProfile(ctx.tgUserId, { tgUsername: ctx.tgUsername, tgDisplayName: ctx.tgDisplayName }, this.now());
    const revoked = await this.tgStore.revokeKey(ctx.tgUserId, this.getKeySecret(), this.now());
    if (!revoked) {
      await this.api.sendMessage(ctx.chatId, "Failed to rotate key. Please try again.");
      return { ok: true, action: "tg.revoke.error", invalidateMeta: false };
    }
    this.revokeConnectTickets?.(ctx.tgUserId);
    this.onAuthChanged();
    this.logEvent({
      category: "admin",
      level: "info",
      action: "tg.revoke",
      status: 200,
      summary: `TG user ${ctx.tgUsername ? `@${ctx.tgUsername}` : ctx.tgUserId} rotated API key`,
      detail: { tgUserId: ctx.tgUserId, tgUsername: ctx.tgUsername || undefined },
    });
    const host = escapeHtml(this.formatPublicHostDisplay(ctx.eff));
    const connectBtn = this.buildConnectButtonMarkup(ctx.tgUserId, ctx.eff);
    await this.api.sendMessage(
      ctx.chatId,
      [
        "<b>API key replaced.</b> Your previous key has been revoked immediately.",
        "",
        ...this.formatKeyCredentialsLines(revoked.apiKey, host),
        ...(connectBtn ? ["", this.formatConnectHintLine(connectBtn)] : []),
      ].join("\n"),
      connectBtn ? { replyMarkup: connectBtn.replyMarkup } : undefined,
    );
    return { ok: true, action: "tg.revoke", invalidateMeta: true };
  }

  private async handleQuotaCommand(ctx: {
    chatId: number;
    tgUserId: string;
    tgUsername: string;
    tgDisplayName: string;
    eff: EffectiveConfig;
  }): Promise<TgWebhookHandleResult> {
    const user = this.tgStore.getUser(ctx.tgUserId);
    if (!user) {
      await this.api.sendMessage(ctx.chatId, "No account found yet. Send /newkey first.");
      return { ok: true, action: "tg.quota.missing", invalidateMeta: false };
    }
    this.tgStore.updateUserProfile(ctx.tgUserId, { tgUsername: ctx.tgUsername, tgDisplayName: ctx.tgDisplayName }, this.now());
    const tier = this.tgStore.getEffectiveTier(user);
    const limits = computeEffectiveUserLimits(tier, ctx.eff.publicLimits, ctx.eff.limits.globalConcurrency);
    const usage = this.tgStore.getDailyUsage(ctx.tgUserId, this.now());
    const owned = this.tgStore.listUserAccounts(ctx.tgUserId);

    const endpointOrder = ["key", "mv-key", "m3u8", "lyrics", "webplayback", "license", "classic"];
    const epLines: string[] = [];
    for (const ep of endpointOrder) {
      const cnt = usage.byEndpoint[ep] || 0;
      if (ep === "license") {
        if (ctx.eff.publicOutput.license !== false || cnt > 0) {
          epLines.push(
            `/license: <b>${usage.licenseCount}</b> / ${limits.unlimited ? "Unlimited" : limits.licensePerDay}`,
          );
        }
      } else if (cnt > 0 || ep === "key" || ep === "m3u8" || ep === "lyrics") {
        const label = ep === "mv-key" ? "/key?kind=mv" : `/${ep}`;
        epLines.push(`${label}: ${cnt}`);
      }
    }

    const tierTag =
      tier === "unlimited"
        ? " · no per-user limits"
        : tier === "sponsor"
          ? ` · ${limits.multiplier}x daily / ${limits.rateMultiplier}x rate`
          : "";
    const lines = [
      `<b>Your quota</b> (group <code>${escapeHtml(tier)}</code>${tierTag})${user.banned ? " · <b>SUSPENDED</b>" : ""}`,
      "",
      `Requests today (${escapeHtml(usage.utcDay)} UTC, incl. cache): <b>${usage.totalRequests}</b> / ${limits.unlimited ? "Unlimited" : limits.totalPerDay}`,
      `Origin misses (cache hits exempt): <b>${usage.totalMiss}</b> / ${limits.unlimited ? "Unlimited" : limits.perDay}`,
      limits.unlimited
        ? "Rate: Unlimited"
        : `Rate: ${limits.edgeQps} req/s (${limits.originQps} origin/s, ${limits.perMinute} miss/min), ${limits.concurrency} concurrent`,
      "",
      "<b>By endpoint (today)</b>",
      ...epLines,
    ];

    if (owned.length > 0) {
      lines.push("", "<b>Linked Apple Music accounts</b>");
      for (const acc of owned) {
        const label = escapeHtml(acc.username || `DSID ${acc.dsid}`);
        const region = acc.region ? ` (${escapeHtml(acc.region.toUpperCase())})` : "";
        const st = acc.status === "active" ? "active" : `inactive${acc.invalidReason ? `: ${escapeHtml(acc.invalidReason)}` : ""}`;
        lines.push(`• <code>${label}</code>${region} — ${st}`);
      }
    }

    if (tier === "user") {
      lines.push(
        "",
        `Tip: you are on the default quota. Link an active Apple Music account with <code>/login &lt;apple_id&gt; &lt;password&gt;</code> to get ${ctx.eff.publicLimits.sponsorMultiplier}x the quota.`,
      );
    }

    await this.api.sendMessage(ctx.chatId, lines.join("\n"));
    return { ok: true, action: "tg.quota", invalidateMeta: false };
  }

  private async handleStatusCommand(ctx: {
    chatId: number;
    eff: EffectiveConfig;
  }): Promise<TgWebhookHandleResult> {
    const host = escapeHtml(this.formatPublicHostDisplay(ctx.eff));
    let snapshot: TgPoolStatusSnapshot;
    if (this.getPoolStatusSnapshot) {
      snapshot = await this.getPoolStatusSnapshot();
    } else {
      const nativeAccounts = await this.nativeEngine.listAccounts();
      const nativeRegionSet = new Set<string>();
      for (const acc of nativeAccounts) {
        if (acc.region) nativeRegionSet.add(acc.region.trim().toLowerCase());
      }
      const nativeRegions = [...nativeRegionSet].sort();
      const out = ctx.eff.publicOutput;
      const hasNative = nativeAccounts.length > 0;
      const license = out.license !== false && hasNative;
      snapshot = {
        readyCount: nativeAccounts.length,
        degradedCount: 0,
        nativeRegions,
        relayOnlyRegions: [],
        allRegions: nativeRegions,
        capabilities: {
          keyFormats: out.keyFormats,
          defaultKeyFormat: out.defaultKeyFormat,
          webPlayback: out.webPlayback !== false && hasNative,
          license,
          licenseDrmTypes: license ? ["wv", "pr"] : [],
          mvFairPlayKey: out.mvFairPlayKey !== false && out.aes128cbc && hasNative,
          classic: out.classic !== false && hasNative,
        },
      };
    }

    const fmtRegionList = (list: string[]): string =>
      list.length > 0 ? list.map((r) => `<code>${escapeHtml(r.toUpperCase())}</code>`).join(" ") : "None";

    const caps = snapshot.capabilities;
    const keyFormatsText = caps.keyFormats.map((f) => `<code>${escapeHtml(f)}</code>`).join(", ");
    const defaultFmtText = caps.keyFormats.length > 1 ? ` (default: <code>${escapeHtml(caps.defaultKeyFormat)}</code>)` : "";
    const licenseDrm = caps.licenseDrmTypes.length > 0 ? ` (${caps.licenseDrmTypes.join(" / ")})` : "";

    const poolState = snapshot.readyCount > 0 ? "<b>Online</b>" : "<b>Unavailable</b>";
    const lines = [
      `<b>Hiro Manager Status</b> (<code>${host}</code>)`,
      "",
      `Pool: ${poolState} (${snapshot.readyCount} ready · ${snapshot.degradedCount} degraded)`,
      "",
      `<b>Regions (${snapshot.allRegions.length})</b>`,
    ];

    if (snapshot.allRegions.length === 0) {
      lines.push("No online regions currently available.");
    } else {
      lines.push(`Full protocol (native): ${fmtRegionList(snapshot.nativeRegions)}`);
      if (snapshot.relayOnlyRegions.length > 0) {
        lines.push(`Standard (relay): ${fmtRegionList(snapshot.relayOnlyRegions)}`);
      }
      lines.push(`<i>Tip: pass <code>?region=${escapeHtml(snapshot.allRegions[0] || "jp")}</code> to target a storefront.</i>`);
    }

    lines.push(
      "",
      "<b>Extended Capabilities</b>",
      `• Key formats: ${keyFormatsText}${defaultFmtText}`,
      "• /m3u8 · /key · /lyrics: ✅",
      `• /webplayback: ${caps.webPlayback ? "✅" : "❌"}`,
      `• POST /license${escapeHtml(licenseDrm)}: ${caps.license ? "✅" : "❌"}`,
      `• /key?kind=mv (MV FairPlay): ${caps.mvFairPlayKey ? "✅ (native regions)" : "❌"}`,
      `• /classic (Audio / MV / Subtitles): ${caps.classic ? "✅ (native regions)" : "❌"}`,
    );

    await this.api.sendMessage(ctx.chatId, lines.join("\n"));
    return { ok: true, action: "tg.status", invalidateMeta: false };
  }

  private async handleAccountsCommand(ctx: {
    chatId: number;
    tgUserId: string;
    tgUsername: string;
    tgDisplayName: string;
    rawArgs: string;
    eff: EffectiveConfig;
  }): Promise<TgWebhookHandleResult> {
    const user = this.tgStore.getUser(ctx.tgUserId);
    if (user) {
      this.tgStore.updateUserProfile(
        ctx.tgUserId,
        { tgUsername: ctx.tgUsername, tgDisplayName: ctx.tgDisplayName },
        this.now(),
      );
    }
    const owned = this.tgStore.listUserAccounts(ctx.tgUserId);
    const maxAccounts = ctx.eff.publicLimits.maxAccountsPerUser;
    const isCheckMode = ctx.rawArgs.trim().toLowerCase() === "check";

    if (owned.length === 0) {
      await this.api.sendMessage(
        ctx.chatId,
        [
          `<b>Linked Apple Music accounts</b> (0 / ${maxAccounts})`,
          "",
          "You have not linked any Apple Music accounts yet.",
          `Use <code>/login &lt;apple_id&gt; &lt;password&gt;</code> to contribute an active account and unlock ${ctx.eff.publicLimits.sponsorMultiplier}x daily quota.`,
        ].join("\n"),
      );
      return { ok: true, action: isCheckMode ? "tg.accounts.check.none" : "tg.accounts.none", invalidateMeta: false };
    }

    if (!isCheckMode) {
      const activeCount = owned.filter((a) => a.status === "active").length;
      const tier = user ? this.tgStore.getEffectiveTier(user) : "user";
      const lines = [
        `<b>Linked Apple Music accounts</b> (${activeCount} active / ${maxAccounts} max)`,
        `Current group: <code>${escapeHtml(tier)}</code>`,
        "",
      ];
      for (const acc of owned) {
        const label = escapeHtml(acc.username || `DSID ${acc.dsid}`);
        const region = acc.region ? ` (${escapeHtml(acc.region.toUpperCase())})` : "";
        const st =
          acc.status === "active"
            ? "✅ active"
            : `❌ inactive${acc.invalidReason ? ` (${escapeHtml(acc.invalidReason)})` : ""}`;
        lines.push(`• <code>${label}</code>${region} — ${st}`);
      }
      lines.push(
        "",
        "Run <code>/accounts check</code> to test session &amp; subscription health now.",
        "Use <code>/logout &lt;apple_id&gt;</code> to unlink an account.",
      );
      await this.api.sendMessage(ctx.chatId, lines.join("\n"));
      return { ok: true, action: "tg.accounts", invalidateMeta: false };
    }

    const nowMs = this.now();
    const lastCheck = this.lastAccountCheckAt.get(ctx.tgUserId) ?? 0;
    const remainingMs = lastCheck + ACCOUNT_CHECK_COOLDOWN_MS - nowMs;
    if (lastCheck > 0 && remainingMs > 0) {
      const waitSec = Math.max(1, Math.ceil(remainingMs / 1000));
      await this.api.sendMessage(
        ctx.chatId,
        `Please wait ${waitSec}s before running another account health check (cooldown: 5 minutes).`,
      );
      return { ok: true, action: "tg.accounts.check.cooldown", invalidateMeta: false };
    }
    this.lastAccountCheckAt.set(ctx.tgUserId, nowMs);

    const beforeTier = user ? this.tgStore.getEffectiveTier(user) : "user";
    const nativeAccounts = await this.nativeEngine.listAccounts();
    const nativeById = new Map(nativeAccounts.map((a) => [a.id, a]));
    const lines = ["<b>Account Health Check</b>", ""];
    let anyStatusChanged = false;

    for (const acc of owned) {
      const label = escapeHtml(acc.username || `DSID ${acc.dsid}`);
      const region = acc.region ? ` (${escapeHtml(acc.region.toUpperCase())})` : "";
      const nativeView = nativeById.get(acc.accountId);
      if (!nativeView) {
        if (acc.status !== "invalid") {
          this.tgStore.markAccountStatus(acc.accountId, "invalid", "Account removed from pool", nowMs);
          anyStatusChanged = true;
        }
        lines.push(`• <code>${label}</code>${region} — ❌ not in pool (re-link with /login)`);
        continue;
      }

      let checkRes: { valid: boolean; subscription: unknown; reason?: string } | null = null;
      try {
        checkRes = await this.nativeEngine.checkAccount(acc.accountId);
      } catch (err) {
        checkRes = {
          valid: false,
          subscription: null,
          reason: err instanceof Error ? err.message : String(err),
        };
      }
      const evalRes = evaluateAccountSubscription(nativeView, checkRes, nowMs);
      if (evalRes.ok) {
        if (acc.status !== "active") {
          this.tgStore.markAccountStatus(acc.accountId, "active", "", nowMs);
          anyStatusChanged = true;
        }
        lines.push(`• <code>${label}</code>${region} — ✅ session &amp; subscription active`);
      } else {
        const reason = evalRes.reason || "session/subscription inactive";
        if (acc.status !== "invalid" || acc.invalidReason !== reason) {
          this.tgStore.markAccountStatus(acc.accountId, "invalid", reason, nowMs);
          anyStatusChanged = true;
        }
        lines.push(`• <code>${label}</code>${region} — ❌ ${escapeHtml(reason)}`);
      }
    }

    const updatedUser = this.tgStore.getUser(ctx.tgUserId);
    const afterTier = updatedUser ? this.tgStore.getEffectiveTier(updatedUser) : "user";
    const tierChanged = beforeTier !== afterTier;
    if (tierChanged) {
      this.onAuthChanged();
    }
    if (anyStatusChanged) {
      this.logEvent({
        category: "admin",
        level: tierChanged && afterTier === "user" ? "warn" : "info",
        action: "tg.accounts.check",
        status: 200,
        summary: `TG user ${ctx.tgUserId} checked accounts (tier: ${beforeTier} → ${afterTier})`,
        detail: { tgUserId: ctx.tgUserId, beforeTier, afterTier, checkedCount: owned.length },
      });
    }

    lines.push("", `Current group: <code>${escapeHtml(afterTier)}</code>`);
    if (tierChanged && afterTier === "user") {
      lines.push("Your quota has been restored to the default 1x group. Use /login to refresh an active account.");
    } else if (tierChanged && afterTier === "sponsor") {
      lines.push(`Your sponsor (${ctx.eff.publicLimits.sponsorMultiplier}x) quota is active again.`);
    }

    await this.api.sendMessage(ctx.chatId, lines.join("\n"));
    return { ok: true, action: "tg.accounts.check", invalidateMeta: tierChanged };
  }

  private async handleCancelCommand(ctx: {
    chatId: number;
    tgUserId: string;
  }): Promise<TgWebhookHandleResult> {
    this.sweepPending();
    const pending = this.pendingLogins.get(ctx.tgUserId);
    if (!pending) {
      await this.api.sendMessage(ctx.chatId, "No pending 2FA login to cancel.");
      return { ok: true, action: "tg.cancel.none", invalidateMeta: false };
    }
    this.pendingLogins.delete(ctx.tgUserId);
    try {
      this.nativeEngine.cancelPendingLogin?.(pending.pendingId);
    } catch {
      // Best-effort cleanup.
    }
    this.logEvent({
      category: "admin",
      level: "info",
      action: "tg.login.cancelled",
      status: 200,
      summary: `TG user ${ctx.tgUserId} cancelled pending 2FA login (${pending.email})`,
      detail: { tgUserId: ctx.tgUserId, email: pending.email },
    });
    await this.api.sendMessage(
      ctx.chatId,
      `Cancelled pending 2FA login for <code>${escapeHtml(pending.email)}</code> and cleared temporary credentials from memory.`,
    );
    return { ok: true, action: "tg.cancel", invalidateMeta: false };
  }

  private sanitizeIssueInput(raw: string): string {
    return String(raw || "")
      .replace(/\bhm_[A-Za-z0-9_-]{8,}\b/g, "[redacted-api-key]")
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
      .replace(/(https?:\/\/)[^@\s/]+@/gi, "$1[redacted]@")
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]")
      .trim();
  }

  private async handleIssueCommand(ctx: {
    chatId: number;
    tgUserId: string;
    rawArgs: string;
    eff: EffectiveConfig;
  }): Promise<TgWebhookHandleResult> {
    const repoUrl = (ctx.eff.tgIssueRepoUrl || "https://github.com/SyngUp/hiro-manager").replace(/\/+$/, "");
    const host = this.formatPublicHostDisplay(ctx.eff);
    const user = this.tgStore.getUser(ctx.tgUserId);
    const tier = user ? this.tgStore.getEffectiveTier(user) : "unregistered";
    const utcNow = new Date(this.now()).toISOString().replace(/\.\d{3}Z$/, "Z");

    const cleaned = this.sanitizeIssueInput(ctx.rawArgs);
    const firstLine = cleaned.split(/\r?\n/)[0]?.trim() || "";
    const summaryTitle =
      firstLine.length > 96 ? `${firstLine.slice(0, 93)}...` : firstLine;
    const title = summaryTitle ? `[${host}] ${summaryTitle}` : `[${host}] `;

    const descBlock = cleaned
      ? cleaned.slice(0, 480)
      : "<!-- Describe the bug, unexpected behavior, or question here -->";

    const body = [
      "### Environment",
      `- Service: \`${host}\``,
      `- Account group: \`${tier}\``,
      `- Timestamp (UTC): \`${utcNow}\``,
      "",
      "### Description",
      descBlock,
      "",
      "### Details / Steps to Reproduce",
      "1. Client / endpoint (e.g. `/m3u8`, `/key`, `/license`):",
      "2. HTTP status / error message (and `X-Relay-Limit-Kind` if 429):",
      "",
      "> Please do NOT paste your API key, Apple ID, or password.",
    ].join("\n");

    const params = new URLSearchParams();
    params.set("title", title);
    params.set("body", body);
    const issueUrl = `${repoUrl}/issues/new?${params.toString()}`;
    const repoLabel = repoUrl.replace(/^https?:\/\/github\.com\//i, "");

    const text = [
      "<b>Report an Issue</b>",
      "",
      `Tap the button below to open a prefilled GitHub issue on <code>${escapeHtml(repoLabel)}</code>.`,
      summaryTitle
        ? `Prefilled title: <code>${escapeHtml(title)}</code>`
        : "Tip: you can also pass a summary directly, e.g. <code>/issue 429 on /key?region=jp</code>.",
      "",
      `<a href="${escapeHtml(issueUrl)}">Open prefilled GitHub issue</a>`,
      "<i>Please do not include your API key, Apple ID, or password in public issues.</i>",
    ].join("\n");

    await this.api.sendMessage(ctx.chatId, text, {
      replyMarkup: {
        inline_keyboard: [[{ text: "Open GitHub Issue", url: issueUrl }]],
      },
    });
    return { ok: true, action: "tg.issue", invalidateMeta: false };
  }

  private async handleLoginCommand(ctx: {
    chatId: number;
    tgUserId: string;
    tgUsername: string;
    tgDisplayName: string;
    rawArgs: string;
    messageDeleted: boolean;
  }): Promise<TgWebhookHandleResult> {
    const eff = this.getEffectiveConfig();
    const deleteWarn = ctx.messageDeleted
      ? ""
      : "\n\n⚠️ Could not automatically delete your message — please delete it manually to protect your password.";

    if (!ctx.rawArgs) {
      await this.api.sendMessage(
        ctx.chatId,
        [
          "Usage: <code>/login &lt;apple_id&gt; &lt;password&gt;</code>",
          "",
          `Adds an active Apple Music account to the shared pool, raising your quota to ${eff.publicLimits.sponsorMultiplier}x.`,
        ].join("\n"),
      );
      return { ok: true, action: "tg.login.usage", invalidateMeta: false };
    }

    const argMatch = /^(\S+)\s+([\s\S]+)$/.exec(ctx.rawArgs);
    if (!argMatch) {
      await this.api.sendMessage(
        ctx.chatId,
        `Usage: <code>/login &lt;apple_id&gt; &lt;password&gt;</code>${deleteWarn}`,
      );
      return { ok: true, action: "tg.login.usage", invalidateMeta: false };
    }

    const email = argMatch[1]!.trim();
    const password = argMatch[2]!.replace(/[\r\n]+$/, "");
    if (!email.includes("@") || !password) {
      await this.api.sendMessage(
        ctx.chatId,
        `Please provide a valid Apple ID email and password.${deleteWarn}`,
      );
      return { ok: true, action: "tg.login.invalid-args", invalidateMeta: false };
    }

    const existingUser = this.tgStore.getUser(ctx.tgUserId);
    if (existingUser?.banned) {
      await this.api.sendMessage(
        ctx.chatId,
        `Your account is suspended.${existingUser.banReason ? ` Reason: ${escapeHtml(existingUser.banReason)}` : ""}${deleteWarn}`,
      );
      return { ok: true, action: "tg.login.banned", invalidateMeta: false };
    }

    if (this.loginLocks.has(ctx.tgUserId)) {
      await this.api.sendMessage(
        ctx.chatId,
        `A login is already in progress for your account. Please wait a moment.${deleteWarn}`,
      );
      return { ok: true, action: "tg.login.locked", invalidateMeta: false };
    }

    // Ensure user exists (auto-create API key if they jump straight to /login)
    let createdKey: string | null = null;
    let authChanged = false;
    if (!existingUser) {
      const created = await this.tgStore.getOrCreateUser(
        { tgUserId: ctx.tgUserId, tgUsername: ctx.tgUsername, tgDisplayName: ctx.tgDisplayName },
        this.getKeySecret(),
        this.now(),
      );
      createdKey = created.apiKey;
      authChanged = true;
    } else {
      this.tgStore.updateUserProfile(
        ctx.tgUserId,
        { tgUsername: ctx.tgUsername, tgDisplayName: ctx.tgDisplayName },
        this.now(),
      );
    }

    const ownedAccounts = this.tgStore.listUserAccounts(ctx.tgUserId);
    const activeOwned = ownedAccounts.filter((a) => a.status === "active");
    const isReauthSameEmail = ownedAccounts.some((a) => a.username.toLowerCase() === email.toLowerCase());
    if (!isReauthSameEmail && activeOwned.length >= eff.publicLimits.maxAccountsPerUser) {
      await this.api.sendMessage(
        ctx.chatId,
        `You already have ${activeOwned.length} linked accounts (limit: ${eff.publicLimits.maxAccountsPerUser}). Use /logout first if you want to swap one.${deleteWarn}`,
      );
      return { ok: true, action: "tg.login.max-accounts", invalidateMeta: authChanged };
    }

    this.loginLocks.add(ctx.tgUserId);
    try {
      this.pendingLogins.delete(ctx.tgUserId);
      const beforeAccounts = await this.nativeEngine.listAccounts();
      const existingDsids = new Set(beforeAccounts.map((a) => String(a.dsid || "")).filter(Boolean));

      const res = await this.nativeEngine.loginAccount({
        email,
        password,
        setDefault: false,
      });

      if (res.requiresTwoFactor && res.pendingId) {
        this.pendingLogins.set(ctx.tgUserId, {
          email,
          password,
          pendingId: res.pendingId,
          expiresAt: this.now() + PENDING_TG_LOGIN_TTL_MS,
        });
        this.logEvent({
          category: "admin",
          level: "info",
          action: "tg.login.2fa-required",
          status: 202,
          summary: `TG user ${ctx.tgUsername ? `@${ctx.tgUsername}` : ctx.tgUserId} login requires 2FA (${email})`,
          detail: { tgUserId: ctx.tgUserId, email },
        });
        await this.api.sendMessage(
          ctx.chatId,
          [
            "Apple requested a 6-digit two-factor verification code.",
            "Send <code>/code &lt;6-digit-code&gt;</code> within 5 minutes to finish linking, or /cancel to abort.",
          ].join("\n") + deleteWarn,
        );
        return { ok: true, action: "tg.login.2fa", invalidateMeta: authChanged };
      }

      if (!res.ok || !res.account) {
        this.logEvent({
          category: "admin",
          level: "warn",
          action: "tg.login.failed",
          status: res.status || 400,
          summary: `TG login failed (${email}): ${res.msg || "error"}`,
          detail: { tgUserId: ctx.tgUserId, email, reason: res.msg || "error" },
        });
        await this.api.sendMessage(
          ctx.chatId,
          `Login failed: ${escapeHtml(res.msg || "Apple rejected credentials")}${deleteWarn}`,
        );
        return { ok: true, action: "tg.login.failed", invalidateMeta: authChanged };
      }

      const finalized = await this.finalizeContributedAccount({
        chatId: ctx.chatId,
        tgUserId: ctx.tgUserId,
        tgUsername: ctx.tgUsername,
        account: res.account,
        existedBeforeLogin: existingDsids.has(String(res.account.dsid || "")),
        createdKey,
        deleteWarn,
        eff,
      });
      return {
        ok: true,
        action: finalized.action,
        invalidateMeta: authChanged || finalized.invalidateMeta,
      };
    } finally {
      this.loginLocks.delete(ctx.tgUserId);
    }
  }

  private async handleCodeCommand(ctx: {
    chatId: number;
    tgUserId: string;
    tgUsername: string;
    tgDisplayName: string;
    rawArgs: string;
  }): Promise<TgWebhookHandleResult> {
    const code = ctx.rawArgs.replace(/\s+/g, "");
    if (!code) {
      await this.api.sendMessage(ctx.chatId, "Usage: <code>/code &lt;6-digit-code&gt;</code>");
      return { ok: true, action: "tg.code.usage", invalidateMeta: false };
    }
    if (!/^\d{6}$/.test(code)) {
      await this.api.sendMessage(ctx.chatId, "Please provide a valid 6-digit verification code.");
      return { ok: true, action: "tg.code.invalid", invalidateMeta: false };
    }

    const pending = this.pendingLogins.get(ctx.tgUserId);
    if (!pending || pending.expiresAt <= this.now()) {
      this.pendingLogins.delete(ctx.tgUserId);
      await this.api.sendMessage(
        ctx.chatId,
        "No pending 2FA login found (or it expired after 5 minutes). Please run <code>/login &lt;apple_id&gt; &lt;password&gt;</code> again.",
      );
      return { ok: true, action: "tg.code.expired", invalidateMeta: false };
    }

    if (this.loginLocks.has(ctx.tgUserId)) {
      await this.api.sendMessage(ctx.chatId, "Verification is already in progress. Please wait a moment.");
      return { ok: true, action: "tg.code.locked", invalidateMeta: false };
    }

    const eff = this.getEffectiveConfig();
    this.loginLocks.add(ctx.tgUserId);
    try {
      const beforeAccounts = await this.nativeEngine.listAccounts();
      const existingDsids = new Set(beforeAccounts.map((a) => String(a.dsid || "")).filter(Boolean));

      const res = await this.nativeEngine.loginAccount({
        email: pending.email,
        password: pending.password,
        twoFactorCode: code,
        pendingId: pending.pendingId,
        setDefault: false,
      });

      if (res.requiresTwoFactor && res.pendingId) {
        this.pendingLogins.set(ctx.tgUserId, {
          ...pending,
          pendingId: res.pendingId,
          expiresAt: this.now() + PENDING_TG_LOGIN_TTL_MS,
        });
        await this.api.sendMessage(
          ctx.chatId,
          "Verification code was not accepted. Please send the new 6-digit code via <code>/code &lt;code&gt;</code>.",
        );
        return { ok: true, action: "tg.code.retry", invalidateMeta: false };
      }

      // Clear plaintext password from memory immediately once finished or failed.
      this.pendingLogins.delete(ctx.tgUserId);

      if (!res.ok || !res.account) {
        this.logEvent({
          category: "admin",
          level: "warn",
          action: "tg.code.failed",
          status: res.status || 400,
          summary: `TG 2FA login failed (${pending.email}): ${res.msg || "error"}`,
          detail: { tgUserId: ctx.tgUserId, email: pending.email, reason: res.msg || "error" },
        });
        await this.api.sendMessage(
          ctx.chatId,
          `Two-factor login failed: ${escapeHtml(res.msg || "Verification rejected")}`,
        );
        return { ok: true, action: "tg.code.failed", invalidateMeta: false };
      }

      const finalized = await this.finalizeContributedAccount({
        chatId: ctx.chatId,
        tgUserId: ctx.tgUserId,
        tgUsername: ctx.tgUsername,
        account: res.account,
        existedBeforeLogin: existingDsids.has(String(res.account.dsid || "")),
        createdKey: null,
        deleteWarn: "",
        eff,
      });
      return {
        ok: true,
        action: finalized.action,
        invalidateMeta: finalized.invalidateMeta,
      };
    } finally {
      this.loginLocks.delete(ctx.tgUserId);
    }
  }

  private async finalizeContributedAccount(ctx: {
    chatId: number;
    tgUserId: string;
    tgUsername: string;
    account: NativeAccountView;
    existedBeforeLogin: boolean;
    createdKey: string | null;
    deleteWarn: string;
    eff: EffectiveConfig;
  }): Promise<{ action: string; invalidateMeta: boolean }> {
    const dsid = String(ctx.account.dsid || "").trim();
    const accountId = ctx.account.id;
    const label = ctx.account.username || `DSID ${dsid}`;

    // Guard 1: prevent claiming an account already owned by another TG user or an admin account.
    const existingOwner = dsid ? this.tgStore.getAccountOwnerByDsid(dsid) : null;
    if (existingOwner && existingOwner.tgUserId !== ctx.tgUserId) {
      if (!ctx.existedBeforeLogin) {
        try {
          await this.nativeEngine.removeAccount(accountId);
        } catch {
          // Best-effort rollback.
        }
      }
      await this.api.sendMessage(
        ctx.chatId,
        `Account <code>${escapeHtml(label)}</code> is already linked to another user and cannot be claimed again.${ctx.deleteWarn}`,
      );
      return { action: "tg.login.duplicate-dsid", invalidateMeta: false };
    }
    if (ctx.existedBeforeLogin && !existingOwner) {
      // Existed in pool as an admin-managed account — do not delete it, do not transfer ownership.
      await this.api.sendMessage(
        ctx.chatId,
        `Account <code>${escapeHtml(label)}</code> is already managed in the pool and cannot be claimed.${ctx.deleteWarn}`,
      );
      return { action: "tg.login.admin-owned", invalidateMeta: false };
    }

    // Guard 2: verify active Apple Music subscription before admitting to pool & granting 3x quota.
    let checkRes: { valid: boolean; subscription: unknown; reason?: string } | null = null;
    try {
      checkRes = await this.nativeEngine.checkAccount(accountId);
    } catch (err) {
      checkRes = {
        valid: false,
        subscription: null,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
    const subCheck = evaluateAccountSubscription(ctx.account, checkRes, this.now());
    if (!subCheck.ok) {
      if (!ctx.existedBeforeLogin) {
        try {
          await this.nativeEngine.removeAccount(accountId);
        } catch {
          // Best-effort cleanup of ineligible account.
        }
      } else if (existingOwner) {
        this.tgStore.markAccountStatus(existingOwner.accountId, "invalid", subCheck.reason, this.now());
      }
      this.logEvent({
        category: "admin",
        level: "warn",
        action: "tg.login.no-subscription",
        status: 403,
        sourceId: accountId,
        region: ctx.account.region,
        summary: `Rejected TG account ${label}: ${subCheck.reason}`,
        detail: { tgUserId: ctx.tgUserId, accountId, dsid, reason: subCheck.reason },
      });
      await this.api.sendMessage(
        ctx.chatId,
        `Account <code>${escapeHtml(label)}</code> was not added to the pool: ${escapeHtml(subCheck.reason)}.${ctx.deleteWarn}`,
      );
      return { action: "tg.login.no-subscription", invalidateMeta: false };
    }

    // Bind ownership, enable in unified pool, and bump epochs.
    this.tgStore.bindAccountOwner(
      {
        accountId,
        dsid: dsid || accountId,
        tgUserId: ctx.tgUserId,
        username: ctx.account.username,
        region: ctx.account.region,
      },
      this.now(),
    );
    this.onSourceActivated(accountId);
    this.onCacheChanged();
    this.onAuthChanged();

    this.logEvent({
      category: "admin",
      level: "info",
      action: "tg.login.linked",
      status: 200,
      sourceId: accountId,
      region: ctx.account.region,
      summary: `TG user ${ctx.tgUsername ? `@${ctx.tgUsername}` : ctx.tgUserId} linked ${label} (${ctx.account.region.toUpperCase()})`,
      detail: { tgUserId: ctx.tgUserId, accountId, dsid, region: ctx.account.region },
    });

    const lines = [
      `Account <code>${escapeHtml(label)}</code> (${escapeHtml(ctx.account.region.toUpperCase())}) added to the pool.`,
      "",
      `Your quota is now the <b>sponsor</b> group (${ctx.eff.publicLimits.sponsorMultiplier}x).`,
      "Send /quota to see your updated limits.",
    ];
    if (ctx.createdKey) {
      lines.push("", `Your API key: <tg-spoiler><code>${escapeHtml(ctx.createdKey)}</code></tg-spoiler>`);
    }
    await this.api.sendMessage(ctx.chatId, lines.join("\n") + ctx.deleteWarn);
    return { action: "tg.login.linked", invalidateMeta: true };
  }

  private async handleLogoutCommand(ctx: {
    chatId: number;
    tgUserId: string;
    rawArgs: string;
  }): Promise<TgWebhookHandleResult> {
    const owned = this.tgStore.listUserAccounts(ctx.tgUserId);
    if (owned.length === 0) {
      await this.api.sendMessage(ctx.chatId, "You do not have any linked Apple Music accounts.");
      return { ok: true, action: "tg.logout.none", invalidateMeta: false };
    }

    const selector = ctx.rawArgs.trim().toLowerCase();
    let target: TgAccountOwnerRecord | undefined;
    if (!selector) {
      if (owned.length === 1) {
        target = owned[0];
      } else {
        const list = owned.map((a) => `• <code>${escapeHtml(a.username || a.dsid)}</code>`).join("\n");
        await this.api.sendMessage(
          ctx.chatId,
          `You have multiple linked accounts. Specify which one with <code>/logout &lt;apple_id&gt;</code>:\n${list}`,
        );
        return { ok: true, action: "tg.logout.ambiguous", invalidateMeta: false };
      }
    } else {
      target = owned.find(
        (a) =>
          a.username.toLowerCase() === selector ||
          a.dsid.toLowerCase() === selector ||
          a.accountId.toLowerCase() === selector,
      );
      if (!target) {
        await this.api.sendMessage(
          ctx.chatId,
          `No linked account matching <code>${escapeHtml(ctx.rawArgs)}</code> was found under your Telegram account.`,
        );
        return { ok: true, action: "tg.logout.not-found", invalidateMeta: false };
      }
    }

    // Remove from pool without deleting Apple device slot (deterministic Hiro device per Apple ID).
    try {
      await this.nativeEngine.removeAccount(target.accountId);
    } catch {
      // Account may already have been removed by admin; still clean up ownership record.
    }
    this.tgStore.removeAccountOwner(target.accountId);
    this.onSourceRemoved(target.accountId);
    this.onCacheChanged();
    this.onAuthChanged();

    const remainingActive = this.tgStore.countActiveUserAccounts(ctx.tgUserId);
    const label = target.username || `DSID ${target.dsid}`;
    this.logEvent({
      category: "admin",
      level: "info",
      action: "tg.logout",
      status: 200,
      sourceId: target.accountId,
      region: target.region,
      summary: `TG user ${ctx.tgUserId} unlinked ${label}`,
      detail: { tgUserId: ctx.tgUserId, accountId: target.accountId, remainingActive },
    });

    const tierMsg =
      remainingActive > 0
        ? `You still have ${remainingActive} active linked account(s), so your sponsor quota remains active.`
        : "Your quota has been restored to the default 1x group.";

    await this.api.sendMessage(
      ctx.chatId,
      `Unlinked <code>${escapeHtml(label)}</code> from the shared pool.\n${tierMsg}`,
    );
    return { ok: true, action: "tg.logout", invalidateMeta: true };
  }

  async notifyAccountInvalidated(tgUserId: string, accountLabel: string, reason: string, downgradedToUser: boolean): Promise<void> {
    if (!isTgBotConfigured(this.env)) return;
    const lines = [
      `⚠️ Your linked Apple Music account <code>${escapeHtml(accountLabel)}</code> became inactive (${escapeHtml(reason || "session/subscription expired")}).`,
    ];
    if (downgradedToUser) {
      lines.push("Your quota has been restored to the default 1x group.");
    }
    lines.push("Use <code>/login &lt;apple_id&gt; &lt;password&gt;</code> to refresh it anytime.");
    await this.api.sendMessage(tgUserId, lines.join("\n")).catch(() => {});
  }
}
