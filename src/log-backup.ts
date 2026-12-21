import type { EventLogStore, LogBackupState } from "./event-log.ts";
import type { DurableObjectAlarmStorageLike, R2BucketLike, R2ObjectBodyLike } from "./types.ts";

export type BackupReason = "daily" | "pre-truncate" | "pre-expire" | "manual";

const DAY_MS = 86_400_000;
const DAILY_OFFSET_MS = 5 * 60_000; // 00:05 UTC each day
const DEFAULT_CHUNK_ROWS = 10_000;
const MAX_CHUNKS_PER_RUN = 20;
const ERROR_RETRY_COOLDOWN_MS = 5 * 60_000;

export interface LogBackupStatusView extends LogBackupState {
  enabled: boolean;
  prefix: string;
  pendingRows: number;
  inProgress: boolean;
  nextScheduledAt: number | null;
}

export interface BackupRunResult {
  ok: boolean;
  reason: BackupReason;
  skipped: boolean;
  uploadedChunks: number;
  totalRows: number;
  totalBytes: number;
  keys: string[];
  error?: string;
  status: LogBackupStatusView;
}

export interface BackupArchiveItem {
  key: string;
  filename: string;
  size: number;
  uploadedAt: number | null;
  reason: string;
  count: number | null;
  fromId: number | null;
  toId: number | null;
}

export interface LogBackupManagerOptions {
  bucket?: R2BucketLike | null;
  prefix?: string;
  alarmStorage?: DurableObjectAlarmStorageLike | null;
  now?: () => number;
  chunkRows?: number;
  onBackupFinished?: (result: BackupRunResult) => void;
}

export function normalizeBackupPrefix(raw?: string): string {
  const clean = String(raw || "")
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/{2,}/g, "/");
  return clean || "hiro-manager/logs";
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function computeNextDailyAlarmMs(nowMs: number): number {
  return (Math.floor(nowMs / DAY_MS) + 1) * DAY_MS + DAILY_OFFSET_MS;
}

export function formatBackupKey(
  prefix: string,
  nowMs: number,
  reason: BackupReason,
  firstId: number,
  lastId: number,
): string {
  const d = new Date(nowMs);
  const yyyy = d.getUTCFullYear();
  const mm = pad2(d.getUTCMonth() + 1);
  const dd = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  const mi = pad2(d.getUTCMinutes());
  const ss = pad2(d.getUTCSeconds());
  return `${prefix}/${yyyy}/${mm}/${dd}/${yyyy}${mm}${dd}-${hh}${mi}${ss}-${reason}-id${firstId}-${lastId}.ndjson.gz`;
}

export async function gzipUtf8(text: string): Promise<Uint8Array> {
  const input = new TextEncoder().encode(text);
  const cs = new CompressionStream("gzip");
  const stream = new Blob([input]).stream().pipeThrough(cs);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export class LogBackupManager {
  private readonly store: EventLogStore;
  private readonly bucket: R2BucketLike | null;
  private readonly prefix: string;
  private readonly alarmStorage: DurableObjectAlarmStorageLike | null;
  private readonly now: () => number;
  private readonly chunkRows: number;
  private readonly onBackupFinished?: (result: BackupRunResult) => void;

  private inflight: Promise<BackupRunResult> | null = null;
  private cachedNextAlarmAt: number | null = null;
  private alarmEnsured = false;
  private lastFailedAt = 0;

  constructor(store: EventLogStore, options: LogBackupManagerOptions = {}) {
    this.store = store;
    this.bucket = options.bucket ?? null;
    this.prefix = normalizeBackupPrefix(options.prefix);
    this.alarmStorage = options.alarmStorage ?? null;
    this.now = options.now ?? (() => Date.now());
    this.chunkRows = Math.max(10, Math.min(20_000, Math.floor(options.chunkRows ?? DEFAULT_CHUNK_ROWS)));
    this.onBackupFinished = options.onBackupFinished;
  }

  get enabled(): boolean {
    return Boolean(this.bucket);
  }

  getPrefix(): string {
    return this.prefix;
  }

  getStatus(): LogBackupStatusView {
    const base = this.store.getBackupState();
    return {
      ...base,
      enabled: this.enabled,
      prefix: this.prefix,
      pendingRows: this.enabled ? this.store.countPendingBackup(base.lastBackedUpId) : 0,
      inProgress: Boolean(this.inflight),
      nextScheduledAt: this.enabled ? this.cachedNextAlarmAt : null,
    };
  }

  async ensureDailyAlarm(forceReschedule = false): Promise<number | null> {
    if (!this.enabled || !this.alarmStorage?.setAlarm) return null;
    const nowMs = this.now();
    if (!forceReschedule && this.alarmEnsured && this.cachedNextAlarmAt && this.cachedNextAlarmAt > nowMs) {
      return this.cachedNextAlarmAt;
    }
    try {
      const existing = !forceReschedule && this.alarmStorage.getAlarm
        ? await this.alarmStorage.getAlarm()
        : null;
      if (existing && existing > nowMs) {
        this.cachedNextAlarmAt = existing;
        this.alarmEnsured = true;
        return existing;
      }
      const nextAt = computeNextDailyAlarmMs(nowMs);
      await this.alarmStorage.setAlarm(nextAt);
      this.cachedNextAlarmAt = nextAt;
      this.alarmEnsured = true;
      return nextAt;
    } catch {
      return this.cachedNextAlarmAt;
    }
  }

  /**
   * Checks whether unbacked-up rows are about to be expired (>144h) or force-truncated
   * (>=90% of maxRows). If so, triggers a single-flight background R2 backup before sweep deletes them.
   */
  maybeTriggerPreTruncation(): Promise<BackupRunResult> | null {
    if (!this.enabled) return null;
    if (this.inflight) return this.inflight;
    const nowMs = this.now();
    if (this.lastFailedAt > 0 && nowMs - this.lastFailedAt < ERROR_RETRY_COOLDOWN_MS) {
      return null;
    }
    const needs = this.store.inspectSweepNeeds(nowMs);
    if (!needs.needsPreTruncate && !needs.needsPreExpire) {
      return null;
    }
    const reason: BackupReason = needs.needsPreTruncate ? "pre-truncate" : "pre-expire";
    return this.runBackup(reason);
  }

  async handleAlarm(): Promise<BackupRunResult | null> {
    if (!this.enabled) return null;
    const res = await this.runBackup("daily");
    this.store.sweep(this.now(), { protectUnbackedUp: true });
    await this.ensureDailyAlarm(true);
    return res;
  }

  runBackup(reason: BackupReason): Promise<BackupRunResult> {
    if (!this.enabled) {
      return Promise.resolve({
        ok: false,
        reason,
        skipped: true,
        uploadedChunks: 0,
        totalRows: 0,
        totalBytes: 0,
        keys: [],
        error: "R2 log backup bucket is not configured",
        status: this.getStatus(),
      });
    }
    if (this.inflight) return this.inflight;

    const run = this.executeBackup(reason).finally(() => {
      if (this.inflight === run) this.inflight = null;
    });
    this.inflight = run;
    return run;
  }

  private async executeBackup(reason: BackupReason): Promise<BackupRunResult> {
    const bucket = this.bucket!;
    const keys: string[] = [];
    let uploadedChunks = 0;
    let totalRows = 0;
    let totalBytes = 0;

    try {
      let cursor = this.store.getBackupState().lastBackedUpId;
      for (let chunkIdx = 0; chunkIdx < MAX_CHUNKS_PER_RUN; chunkIdx++) {
        const rows = this.store.readBatchAfter(cursor, this.chunkRows);
        if (rows.length === 0) break;

        const first = rows[0]!;
        const last = rows[rows.length - 1]!;
        const nowMs = this.now();
        const ndjson = `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`;
        const gz = await gzipUtf8(ndjson);
        const key = formatBackupKey(this.prefix, nowMs, reason, first.id, last.id);

        await bucket.put(key, gz, {
          httpMetadata: {
            contentType: "application/x-ndjson",
            contentEncoding: "gzip",
          },
          customMetadata: {
            reason,
            count: String(rows.length),
            fromId: String(first.id),
            toId: String(last.id),
            minTs: String(first.ts),
            maxTs: String(last.ts),
            encoding: "ndjson+gzip",
          },
        });

        this.store.saveBackupSuccess({
          lastBackedUpId: last.id,
          key,
          count: rows.length,
          bytes: gz.byteLength,
          reason,
          nowMs,
        });

        cursor = last.id;
        keys.push(key);
        uploadedChunks++;
        totalRows += rows.length;
        totalBytes += gz.byteLength;

        if (rows.length < this.chunkRows) break;
      }

      this.lastFailedAt = 0;
      if (uploadedChunks > 0) {
        this.store.sweep(this.now(), { protectUnbackedUp: true });
      }

      const result: BackupRunResult = {
        ok: true,
        reason,
        skipped: uploadedChunks === 0,
        uploadedChunks,
        totalRows,
        totalBytes,
        keys,
        status: this.getStatus(),
      };
      if (uploadedChunks > 0) {
        this.onBackupFinished?.(result);
      }
      return result;
    } catch (err) {
      const nowMs = this.now();
      const msg = err instanceof Error ? err.message : String(err);
      this.lastFailedAt = nowMs;
      this.store.saveBackupError(msg, nowMs);
      const result: BackupRunResult = {
        ok: false,
        reason,
        skipped: false,
        uploadedChunks,
        totalRows,
        totalBytes,
        keys,
        error: msg,
        status: this.getStatus(),
      };
      this.onBackupFinished?.(result);
      return result;
    }
  }

  async listBackups(limit = 30): Promise<BackupArchiveItem[]> {
    if (!this.bucket) return [];
    const cap = Math.max(1, Math.min(100, Math.floor(limit)));
    const prefix = `${this.prefix}/`;
    const all: BackupArchiveItem[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < 5; page++) {
      const res = await this.bucket.list({
        prefix,
        limit: 1000,
        ...(cursor ? { cursor } : {}),
        include: ["customMetadata"],
      });
      for (const obj of res.objects || []) {
        const meta = obj.customMetadata || {};
        const filename = obj.key.slice(obj.key.lastIndexOf("/") + 1);
        const countNum = meta.count ? Number.parseInt(meta.count, 10) : NaN;
        const fromNum = meta.fromId ? Number.parseInt(meta.fromId, 10) : NaN;
        const toNum = meta.toId ? Number.parseInt(meta.toId, 10) : NaN;
        all.push({
          key: obj.key,
          filename,
          size: Number(obj.size) || 0,
          uploadedAt: obj.uploaded instanceof Date ? obj.uploaded.getTime() : null,
          reason: meta.reason || parseReasonFromFilename(filename),
          count: Number.isFinite(countNum) ? countNum : null,
          fromId: Number.isFinite(fromNum) ? fromNum : null,
          toId: Number.isFinite(toNum) ? toNum : null,
        });
      }
      if (!res.truncated || !res.cursor) break;
      cursor = res.cursor;
    }

    all.sort((a, b) => (b.uploadedAt ?? 0) - (a.uploadedAt ?? 0) || b.key.localeCompare(a.key));
    return all.slice(0, cap);
  }

  async getBackupObject(key: string): Promise<{ filename: string; object: R2ObjectBodyLike } | null> {
    if (!this.bucket) return null;
    const clean = String(key || "").trim();
    const expectedPrefix = `${this.prefix}/`;
    if (!clean.startsWith(expectedPrefix) || clean.includes("..") || !clean.endsWith(".ndjson.gz")) {
      return null;
    }
    const obj = await this.bucket.get(clean);
    if (!obj) return null;
    const filename = clean.slice(clean.lastIndexOf("/") + 1);
    return { filename, object: obj };
  }
}

function parseReasonFromFilename(name: string): string {
  const m = name.match(/-(daily|pre-truncate|pre-expire|manual)-id\d+-\d+\.ndjson\.gz$/);
  return m?.[1] || "archive";
}
