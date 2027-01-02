import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/entrypoint.ts" with { type: "cf-worker" };

const name = process.env.HIRO_MANAGER_WORKER || "hiro-manager";
const domains = (process.env.HIRO_MANAGER_DOMAIN || "")
  .split(/[,\s]+/)
  .map((s) => s.trim())
  .filter(Boolean);
const routePattern = (process.env.HIRO_MANAGER_ROUTE || "").trim();
const routeZone = (process.env.HIRO_MANAGER_ROUTE_ZONE || "").trim();
const logsR2Bucket = (process.env.HIRO_MANAGER_LOGS_R2_BUCKET || "").trim();
const logsR2Jurisdiction = (process.env.HIRO_MANAGER_LOGS_R2_JURISDICTION || "").trim();
const analyticsDataset = (process.env.HIRO_MANAGER_ANALYTICS_DATASET || "").trim();
const enableTgBot = String(process.env.HIRO_MANAGER_ENABLE_TG_BOT || "").trim().toLowerCase() === "true";
const enableDemoSession = [process.env.HIRO_MANAGER_ENABLE_DEMO_SESSION, process.env.DEMO_SESSION_REQUIRED]
  .some((v) => v?.trim().toLowerCase() === "true");
const allowCfAccess = String(process.env.ALLOW_CF_ACCESS || "false").trim().toLowerCase() === "true";
const requireAdminPassword =
  String(process.env.HIRO_MANAGER_REQUIRE_ADMIN_PASSWORD || "").trim().toLowerCase() === "true" || !allowCfAccess;

export default defineConfig({
  worker: {
    name,
    entrypoint,
    compatibilityDate: "2026-11-04",
    ...(domains.length > 0 ? { domains, workersDev: false, previewUrls: false } : {}),
    ...(routePattern
      ? {
          triggers: [
            triggers.fetch({
              pattern: routePattern,
              ...(routeZone ? { zone: routeZone } : {}),
            }),
          ],
        }
      : {}),
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: {
        enabled: true,
        headSamplingRate: 1,
        invocationLogs: true,
        persist: true,
      },
    },
    env: {
      HIRO_MANAGER: bindings.durableObject({
        worker: name,
        exportName: "HiroManager",
      }),
      ...(analyticsDataset
        ? {
            HIRO_AE: bindings.analyticsEngineDataset({
              name: analyticsDataset,
            }),
          }
        : {}),
      ...(logsR2Bucket
        ? {
            LOGS_BACKUP_BUCKET: bindings.r2({
              name: logsR2Bucket,
              ...(logsR2Jurisdiction ? { jurisdiction: logsR2Jurisdiction } : {}),
            }),
          }
        : {}),
      LOG_BACKUP_PREFIX: bindings.text(process.env.LOG_BACKUP_PREFIX || "hiro-manager/logs"),
      ...(requireAdminPassword ? { ADMIN_PASSWORD: bindings.secret() } : {}),
      ALLOW_CF_ACCESS: bindings.text(process.env.ALLOW_CF_ACCESS || "false"),
      ALLOWED_ORIGINS: bindings.text(
        process.env.ALLOWED_ORIGINS || "https://demo.amdl.dev",
      ),
      ENFORCE_ORIGIN: bindings.text(process.env.ENFORCE_ORIGIN || "true"),
      DEMO_SESSION_REQUIRED: bindings.text(process.env.DEMO_SESSION_REQUIRED || "false"),
      DEMO_DPOP_REQUIRED: bindings.text(process.env.DEMO_DPOP_REQUIRED || "false"),
      DEMO_UNVERIFIED_IP_PER_DAY: bindings.text(process.env.DEMO_UNVERIFIED_IP_PER_DAY ?? "5"),
      DEMO_UNVERIFIED_IP_TOTAL_PER_DAY: bindings.text(process.env.DEMO_UNVERIFIED_IP_TOTAL_PER_DAY ?? "20"),
      DEMO_SESSION_TTL_SECONDS: bindings.text(process.env.DEMO_SESSION_TTL_SECONDS || "3600"),
      DEMO_SESSION_MAX_AGE_SECONDS: bindings.text(process.env.DEMO_SESSION_MAX_AGE_SECONDS || "21600"),
      ...(enableDemoSession
        ? {
            DEMO_SESSION_SECRET: bindings.secret(),
            DEMO_TURNSTILE_SECRET: bindings.secret(),
          }
        : {}),
      MOUNT_PREFIX: bindings.text(process.env.MOUNT_PREFIX || ""),
      DO_INSTANCE_NAME: bindings.text(process.env.DO_INSTANCE_NAME || "hiro-manager-apac-ne"),
      DO_LOCATION_HINT: bindings.text(process.env.DO_LOCATION_HINT || "apac-ne"),
      IP_EDGE_QPS: bindings.text(process.env.IP_EDGE_QPS || "20"),
      IP_ORIGIN_QPS: bindings.text(process.env.IP_ORIGIN_QPS || "10"),
      IP_PER_MINUTE: bindings.text(process.env.IP_PER_MINUTE || "120"),
      IP_PER_DAY: bindings.text(process.env.IP_PER_DAY || "500"),
      IP_TOTAL_PER_DAY: bindings.text(process.env.IP_TOTAL_PER_DAY || "2500"),
      IP_CONCURRENCY: bindings.text(process.env.IP_CONCURRENCY || "6"),
      INTERNAL_IP_CONCURRENCY: bindings.text(process.env.INTERNAL_IP_CONCURRENCY || "2"),
      GLOBAL_CONCURRENCY: bindings.text(process.env.GLOBAL_CONCURRENCY || ""),
      GLOBAL_PER_MINUTE: bindings.text(process.env.GLOBAL_PER_MINUTE || ""),
      PUBLIC_API_HOSTS: bindings.text(process.env.PUBLIC_API_HOSTS || ""),
      PUBLIC_API_BASE_URL: bindings.text(process.env.PUBLIC_API_BASE_URL || ""),
      TG_BOT_USERNAME: bindings.text(process.env.TG_BOT_USERNAME || ""),
      TG_ISSUE_REPO_URL: bindings.text(process.env.TG_ISSUE_REPO_URL || ""),
      PUBLIC_USER_EDGE_QPS: bindings.text(process.env.PUBLIC_USER_EDGE_QPS || "60"),
      PUBLIC_USER_ORIGIN_QPS: bindings.text(process.env.PUBLIC_USER_ORIGIN_QPS || "30"),
      PUBLIC_USER_PER_MINUTE: bindings.text(process.env.PUBLIC_USER_PER_MINUTE || "1800"),
      PUBLIC_USER_PER_DAY: bindings.text(process.env.PUBLIC_USER_PER_DAY || "2000"),
      PUBLIC_USER_LICENSE_PER_DAY: bindings.text(process.env.PUBLIC_USER_LICENSE_PER_DAY || "200"),
      PUBLIC_USER_TOTAL_PER_DAY: bindings.text(process.env.PUBLIC_USER_TOTAL_PER_DAY || "10000"),
      PUBLIC_USER_CONCURRENCY: bindings.text(process.env.PUBLIC_USER_CONCURRENCY || "8"),
      PUBLIC_INVALID_KEY_QPS: bindings.text(process.env.PUBLIC_INVALID_KEY_QPS || "5"),
      PUBLIC_SPONSOR_MULTIPLIER: bindings.text(process.env.PUBLIC_SPONSOR_MULTIPLIER || "3"),
      PUBLIC_SPONSOR_RATE_MULTIPLIER: bindings.text(process.env.PUBLIC_SPONSOR_RATE_MULTIPLIER || "2"),
      PUBLIC_MAX_ACCOUNTS_PER_USER: bindings.text(process.env.PUBLIC_MAX_ACCOUNTS_PER_USER || "3"),
      ...(enableTgBot
        ? {
            TG_BOT_TOKEN: bindings.secret(),
            TG_WEBHOOK_SECRET: bindings.secret(),
            TG_KEY_SECRET: bindings.secret(),
          }
        : {}),
    },
    exports: {
      HiroManager: exports.durableObject({ storage: "sqlite" }),
      LyjwpageInternal: exports.worker(),
    },
  },
});
