import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

const name = process.env.HIRO_MANAGER_WORKER || "hiro-manager";
const domain = process.env.HIRO_MANAGER_DOMAIN || "";
const routePattern = (process.env.HIRO_MANAGER_ROUTE || "").trim();
const routeZone = (process.env.HIRO_MANAGER_ROUTE_ZONE || "").trim();
const logsR2Bucket = (process.env.HIRO_MANAGER_LOGS_R2_BUCKET || "").trim();
const logsR2Jurisdiction = (process.env.HIRO_MANAGER_LOGS_R2_JURISDICTION || "").trim();
const analyticsDataset = (process.env.HIRO_MANAGER_ANALYTICS_DATASET || "").trim();

export default defineConfig({
  worker: {
    name,
    entrypoint,
    compatibilityDate: "2026-11-04",
    ...(domain ? { domains: [domain], workersDev: false, previewUrls: false } : {}),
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
      ADMIN_PASSWORD: bindings.secret(),
      ALLOW_CF_ACCESS: bindings.text(process.env.ALLOW_CF_ACCESS || "false"),
      ALLOWED_ORIGINS: bindings.text(
        process.env.ALLOWED_ORIGINS || "https://demo.amdl.dev",
      ),
      ENFORCE_ORIGIN: bindings.text(process.env.ENFORCE_ORIGIN || "true"),
      MOUNT_PREFIX: bindings.text(process.env.MOUNT_PREFIX || ""),
      DO_INSTANCE_NAME: bindings.text(process.env.DO_INSTANCE_NAME || ""),
      DO_LOCATION_HINT: bindings.text(process.env.DO_LOCATION_HINT || ""),
      IP_PER_MINUTE: bindings.text(process.env.IP_PER_MINUTE || "60"),
      IP_PER_DAY: bindings.text(process.env.IP_PER_DAY || "1000"),
      IP_CONCURRENCY: bindings.text(process.env.IP_CONCURRENCY || "4"),
      GLOBAL_CONCURRENCY: bindings.text(process.env.GLOBAL_CONCURRENCY || "12"),
      GLOBAL_PER_MINUTE: bindings.text(process.env.GLOBAL_PER_MINUTE || "600"),
    },
    exports: {
      HiroManager: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
