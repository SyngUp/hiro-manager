import {
  CoreError,
  Manager,
  type DeviceProfileFile,
  type ManagedAccountSummary,
  type StateStore,
  type StoreSessionFile,
} from "amcore-hiro-ts";
import { TwoFactorRequiredError, type DeviceSlotList } from "amcore-hiro-ts/account";
import { AmpApiClient, storefrontCountryCode, storefrontLanguage } from "amcore-hiro-ts/ampapi";
import { formatCompactAesCbc } from "amcore-hiro-ts/fairplay";
import type { HttpClient } from "amcore-hiro-ts/net";
import type { WrapperRouteKind } from "./policy.ts";
import type { NativeAccountView } from "./types.ts";

const PENDING_LOGIN_TTL_MS = 5 * 60 * 1000;

interface PendingLogin {
  email: string;
  device: DeviceProfileFile | null;
  expiresAt: number;
}

export interface NativeLoginInput {
  email?: string;
  password?: string;
  twoFactorCode?: string;
  pendingId?: string;
  region?: string;
  preProvision?: boolean;
  setDefault?: boolean;
}

export interface NativeLoginResult {
  ok: boolean;
  status: number;
  account?: NativeAccountView;
  requiresTwoFactor?: boolean;
  pendingId?: string;
  deviceProvisioned?: boolean;
  msg?: string;
  stages?: string[];
}

export interface NativeImportInput {
  device?: DeviceProfileFile;
  session?: StoreSessionFile;
  username?: string;
  region?: string;
  setDefault?: boolean;
}

export interface NativeWrapperResponse {
  status: number;
  contentType: string;
  bodyText: string;
  keyFormat: "" | "aes128cbc";
}

export interface NativeEngineLike {
  listAccounts(): Promise<NativeAccountView[]>;
  loginAccount(input: NativeLoginInput): Promise<NativeLoginResult>;
  importAccount(input: NativeImportInput): Promise<{ ok: boolean; status: number; account?: NativeAccountView; msg?: string }>;
  exportAccount(selector: string): Promise<{ device: DeviceProfileFile; session: StoreSessionFile }>;
  setDefaultAccount(selector: string): Promise<NativeAccountView[]>;
  removeAccount(selector: string): Promise<NativeAccountView[]>;
  checkAccount(selector: string): Promise<{ valid: boolean; subscription: unknown; reason?: string }>;
  listDeviceSlots(selector: string): Promise<DeviceSlotList>;
  removeDeviceSlot(selector: string, guid: string): Promise<DeviceSlotList>;
  getDeveloperToken?(signal?: AbortSignal): Promise<string | null>;
  executeWrapperRequest(
    routeKind: WrapperRouteKind,
    upstreamPath: string,
    selector?: string,
    signal?: AbortSignal,
  ): Promise<NativeWrapperResponse>;
}

function jsonBody(code: number, msg: string, data?: unknown): string {
  const payload: Record<string, unknown> = { code, msg };
  if (data !== undefined) payload.data = data;
  return JSON.stringify(payload);
}

function normalizeRegion(account: { region?: string; storefront?: string }): string {
  const explicit = String(account?.region || "").trim().toLowerCase();
  if (explicit) return explicit;
  return storefrontCountryCode(account?.storefront, "us");
}

function summarizeAccount(
  summary: ManagedAccountSummary,
  exported: { device: DeviceProfileFile; session: StoreSessionFile } | null = null,
): NativeAccountView {
  const session = exported?.session ?? null;
  const sub = session?.subscriptionStatus ?? null;
  return {
    id: summary.id,
    username: summary.username || "",
    region: normalizeRegion(summary),
    dsid: String(summary.dsid || ""),
    storefront: String(summary.storefront || ""),
    isDefault: Boolean(summary.isDefault),
    hasAmpToken: Boolean(session?.mediaUserToken),
    guid: String(exported?.device?.guid || session?.guid || ""),
    subscription: sub && typeof sub === "object" ? sub : null,
  };
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.message))) return true;
  return false;
}

function mapCoreErrorToHttp(err: unknown, fallbackStatus = 502, signal?: AbortSignal): number {
  if (isAbortError(err, signal)) return 504;
  if (err instanceof CoreError) {
    if (err.code === "signIn" || err.code === "sessionExpired" || err.code === "subscriptionRequired") return 503;
    if (err.code === "regionUnavailable" || err.code === "unavailable" || err.status === 404) return 404;
    if (err.code === "unsupported") return 400;
    if (err.code === "rateLimited" || err.status === 429) return 429;
  }
  const msg = String(err instanceof Error ? err.message : err);
  if (/no accounts|account not found/i.test(msg)) return 503;
  return fallbackStatus;
}

export class NativeWrapperEngine implements NativeEngineLike {
  private readonly http: HttpClient;
  private readonly stateStore: StateStore;
  private readonly now: () => number;
  private managerPromise: Promise<Manager> | null = null;
  private readonly pendingLogins = new Map<string, PendingLogin>();

  constructor(opts: { http: HttpClient; stateStore: StateStore; now?: () => number }) {
    this.http = opts.http;
    this.stateStore = opts.stateStore;
    this.now = opts.now ?? (() => Date.now());
  }

  async manager(): Promise<Manager> {
    if (!this.managerPromise) {
      this.managerPromise = Manager.open({
        http: this.http,
        directHttp: this.http,
        stateStore: this.stateStore,
      }).catch((err) => {
        this.managerPromise = null;
        throw err;
      });
    }
    return this.managerPromise;
  }

  private sweepPending(): void {
    const now = this.now();
    for (const [id, entry] of this.pendingLogins) {
      if (entry.expiresAt <= now) this.pendingLogins.delete(id);
    }
  }

  async listAccounts(): Promise<NativeAccountView[]> {
    const mgr = await this.manager();
    return mgr.listAccounts().map((summary) => {
      let exported: { device: DeviceProfileFile; session: StoreSessionFile } | null = null;
      try {
        exported = mgr.exportAccount(summary.id);
      } catch {
        // Ignore.
      }
      return summarizeAccount(summary, exported);
    });
  }

  async loginAccount(input: NativeLoginInput): Promise<NativeLoginResult> {
    this.sweepPending();
    const cleanEmail = String(input.email || "").trim();
    const cleanPassword = String(input.password || "");
    const cleanCode = String(input.twoFactorCode || "").replace(/\s+/g, "");
    if (!cleanEmail || !cleanPassword) {
      return { ok: false, status: 400, msg: "Apple ID and password are required" };
    }

    const mgr = await this.manager();
    const pendingId = String(input.pendingId || "");
    const pending = pendingId ? this.pendingLogins.get(pendingId) : undefined;
    let provisionedDevice: DeviceProfileFile | null =
      pending && pending.email === cleanEmail.toLowerCase() ? pending.device : null;
    const stages: string[] = [];

    try {
      const summary = await mgr.login(cleanEmail, cleanPassword, {
        existingDevice: provisionedDevice ?? undefined,
        twoFactorCode: cleanCode || undefined,
        preProvision: Boolean(input.preProvision),
        region: String(input.region || "").trim().toLowerCase() || undefined,
        setDefault: Boolean(input.setDefault ?? true),
        onDeviceReady: (dev) => {
          provisionedDevice = dev;
        },
        onStage: (stage) => {
          stages.push(stage);
        },
      });
      if (pendingId) this.pendingLogins.delete(pendingId);

      const derivedRegion = normalizeRegion(summary);
      if (!summary.region && derivedRegion) {
        const exp = mgr.exportAccount(summary.id);
        await mgr.importAccount({
          device: exp.device,
          session: exp.session,
          username: summary.username,
          region: derivedRegion,
          setDefault: summary.isDefault,
        });
      }

      const exported = mgr.exportAccount(summary.id);
      const updated = mgr.listAccounts().find((a) => a.id === summary.id) || summary;
      return {
        ok: true,
        status: 200,
        account: summarizeAccount(updated, exported),
        stages,
      };
    } catch (err) {
      if (err instanceof TwoFactorRequiredError || /-22947/.test(String(err instanceof Error ? err.message : err))) {
        const nextPendingId = pendingId || crypto.randomUUID();
        this.pendingLogins.set(nextPendingId, {
          email: cleanEmail.toLowerCase(),
          device: provisionedDevice,
          expiresAt: this.now() + PENDING_LOGIN_TTL_MS,
        });
        return {
          ok: false,
          status: 202,
          requiresTwoFactor: true,
          pendingId: nextPendingId,
          deviceProvisioned: Boolean(provisionedDevice),
          msg: "Apple requested a 6-digit two-factor verification code",
          stages,
        };
      }
      return {
        ok: false,
        status: 400,
        msg: err instanceof Error ? err.message : String(err),
        stages,
      };
    }
  }

  async importAccount(
    input: NativeImportInput,
  ): Promise<{ ok: boolean; status: number; account?: NativeAccountView; msg?: string }> {
    if (!input.device || typeof input.device !== "object" || !input.device.guid) {
      return { ok: false, status: 400, msg: "Valid device.json payload with guid is required" };
    }
    if (!input.session || typeof input.session !== "object" || !input.session.dsid || !input.session.passwordToken) {
      return { ok: false, status: 400, msg: "Valid session.json payload with dsid and passwordToken is required" };
    }

    const mgr = await this.manager();
    const resolvedRegion =
      String(input.region || "").trim().toLowerCase() ||
      storefrontCountryCode(input.session.storefront || input.device.storefront, "us");
    const summary = await mgr.importAccount({
      device: input.device,
      session: input.session,
      username: String(input.username || "").trim() || undefined,
      region: resolvedRegion,
      setDefault: Boolean(input.setDefault ?? true),
    });
    const exported = mgr.exportAccount(summary.id);
    return {
      ok: true,
      status: 200,
      account: summarizeAccount(summary, exported),
    };
  }

  async exportAccount(selector: string): Promise<{ device: DeviceProfileFile; session: StoreSessionFile }> {
    const mgr = await this.manager();
    return mgr.exportAccount(selector);
  }

  async setDefaultAccount(selector: string): Promise<NativeAccountView[]> {
    const mgr = await this.manager();
    await mgr.setDefaultAccount(selector);
    return this.listAccounts();
  }

  async removeAccount(selector: string): Promise<NativeAccountView[]> {
    const mgr = await this.manager();
    await mgr.removeAccount(selector);
    return this.listAccounts();
  }

  async checkAccount(selector: string): Promise<{ valid: boolean; subscription: unknown; reason?: string }> {
    const mgr = await this.manager();
    return mgr.checkSession(selector);
  }

  async listDeviceSlots(selector: string): Promise<DeviceSlotList> {
    const mgr = await this.manager();
    return mgr.listDeviceSlots(selector);
  }

  async removeDeviceSlot(selector: string, guid: string): Promise<DeviceSlotList> {
    const mgr = await this.manager();
    await mgr.removeDeviceSlot(selector, guid);
    return mgr.listDeviceSlots(selector);
  }

  async getDeveloperToken(signal?: AbortSignal): Promise<string | null> {
    const mgr = await this.manager();
    const accounts = mgr.listAccounts();
    if (accounts.length === 0) return null;
    for (const acc of accounts) {
      if (signal?.aborted) return null;
      try {
        const token = await mgr.client(acc.id).developerToken(false, signal);
        if (token) return token;
      } catch {
        // Try next native account.
      }
    }
    return null;
  }

  async executeWrapperRequest(
    routeKind: WrapperRouteKind,
    upstreamPath: string,
    selector = "",
    signal?: AbortSignal,
  ): Promise<NativeWrapperResponse> {
    const url = new URL(`https://native.internal${upstreamPath}`);
    const mgr = await this.manager();
    const sel = String(selector || "").trim() || undefined;

    if (routeKind === "status") {
      const accounts = mgr.listAccounts();
      const regions = [...new Set(accounts.map((a) => normalizeRegion(a)).filter(Boolean))];
      const ready = accounts.length > 0;
      return {
        status: 200,
        contentType: "application/json; charset=utf-8",
        bodyText: jsonBody(0, "SUCCESS", {
          ready,
          status: ready,
          clientCount: accounts.length,
          degraded: 0,
          regions,
          name: "hiro-manager-native",
          capabilities: { key: true, keyFormats: ["aes128cbc"] },
        }),
        keyFormat: "",
      };
    }

    if (mgr.listAccounts().length === 0) {
      return {
        status: 503,
        contentType: "application/json; charset=utf-8",
        bodyText: jsonBody(503, "No native Apple Music account signed in"),
        keyFormat: "",
      };
    }

    if (routeKind === "m3u8") {
      const adamId = (url.searchParams.get("adamId") || "").trim();
      try {
        const res = await mgr.dispatch(adamId, { ...(sel ? { selector: sel } : {}), signal });
        const m3u8 = res.hlsUrl || res.masterUrl || "";
        if (!m3u8) {
          return {
            status: 404,
            contentType: "application/json; charset=utf-8",
            bodyText: jsonBody(404, "No HLS playlist returned for track"),
            keyFormat: "",
          };
        }
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: jsonBody(0, "SUCCESS", { adamId, m3u8 }),
          keyFormat: "",
        };
      } catch (err) {
        const status = mapCoreErrorToHttp(err, 502, signal);
        return {
          status,
          contentType: "application/json; charset=utf-8",
          bodyText: jsonBody(
            status,
            status === 504 ? "Native wrapper timed out" : err instanceof Error ? err.message : String(err),
          ),
          keyFormat: "",
        };
      }
    }

    if (routeKind === "key" || routeKind === "prefetch-key") {
      const adamId = (url.searchParams.get("adamId") || "0").trim() || "0";
      const keyUri = (url.searchParams.get("uri") || "").trim();
      try {
        const fpKey = await mgr.key(adamId, keyUri, { ...(sel ? { selector: sel } : {}), signal });
        const compact = formatCompactAesCbc(fpKey.key, fpKey.iv);
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: jsonBody(0, "SUCCESS", compact),
          keyFormat: "aes128cbc",
        };
      } catch (err) {
        const status = mapCoreErrorToHttp(err, 502, signal);
        return {
          status,
          contentType: "application/json; charset=utf-8",
          bodyText: jsonBody(
            status,
            status === 504 ? "Native wrapper timed out" : err instanceof Error ? err.message : String(err),
          ),
          keyFormat: "",
        };
      }
    }

    if (routeKind === "lyrics") {
      const adamId = (url.searchParams.get("adamId") || "").trim();
      const syllableParam = (url.searchParams.get("syllable") || "1").trim().toLowerCase();
      const syllable = syllableParam !== "0" && syllableParam !== "false";
      const language = (url.searchParams.get("language") || "").trim();
      const script = (url.searchParams.get("script") || "").trim();
      try {
        const client = mgr.client(sel);
        const country = storefrontCountryCode(client.storefront, "us");
        const lang = language || storefrontLanguage(country, "en-US");
        const tokens = await client.ampTokens(false, signal);
        const amp = new AmpApiClient({
          http: this.http,
          language: lang,
          developerTokenProvider: async (forceRefresh, sig) => ({
            token: await client.developerToken(forceRefresh, sig ?? signal),
          }),
          onMediaUserTokenRejected: async (_rejected, sig) => {
            const refreshed = await client.ampTokens(true, sig ?? signal);
            return refreshed.mediaUserToken;
          },
        });
        const ttml = await this.fetchLyricsWithSyllableMode(amp, tokens.mediaUserToken, country, adamId, {
          syllable,
          language: lang,
          script,
          signal,
        });
        if (!ttml) {
          return {
            status: 404,
            contentType: "application/json; charset=utf-8",
            bodyText: jsonBody(404, "No lyrics available for this track"),
            keyFormat: "",
          };
        }
        return {
          status: 200,
          contentType: "application/json; charset=utf-8",
          bodyText: jsonBody(0, "SUCCESS", { lyrics: ttml }),
          keyFormat: "",
        };
      } catch (err) {
        const status = mapCoreErrorToHttp(err, 502, signal);
        return {
          status,
          contentType: "application/json; charset=utf-8",
          bodyText: jsonBody(
            status,
            status === 504 ? "Native wrapper timed out" : err instanceof Error ? err.message : String(err),
          ),
          keyFormat: "",
        };
      }
    }

    return {
      status: 404,
      contentType: "application/json; charset=utf-8",
      bodyText: jsonBody(404, "Unsupported native wrapper endpoint"),
      keyFormat: "",
    };
  }

  private async fetchLyricsWithSyllableMode(
    amp: AmpApiClient,
    mediaUserToken: string,
    country: string,
    adamId: string,
    opts: { syllable: boolean; language: string; script: string; signal?: AbortSignal },
  ): Promise<string> {
    if (opts.syllable) {
      try {
        return await amp.getSongLyrics(mediaUserToken, country, adamId, {
          language: opts.language,
          script: opts.script || undefined,
          signal: opts.signal,
        });
      } catch (err) {
        if (err instanceof CoreError && (err.code === "unavailable" || err.status === 404)) {
          return "";
        }
        throw err;
      }
    }
    try {
      const doc = await amp.requestJson<{
        data?: Array<{ attributes?: { ttml?: string; ttmlLocalizations?: string } }>;
      }>({
        pathOrUrl: `/v1/catalog/${encodeURIComponent(country)}/songs/${encodeURIComponent(adamId)}/lyrics`,
        query: {
          "l[lyrics]": opts.language,
          extend: "ttmlLocalizations",
          "l[script]": opts.script || undefined,
        },
        mediaUserToken,
        signal: opts.signal,
      });
      const attrs = doc?.data?.[0]?.attributes;
      return String(attrs?.ttmlLocalizations || attrs?.ttml || "").trim();
    } catch (err) {
      if (err instanceof CoreError && (err.code === "unavailable" || err.status === 404)) {
        return "";
      }
      throw err;
    }
  }
}
