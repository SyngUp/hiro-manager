# Hiro Manager

**English** | [简体中文](README.zh-CN.md)

Native TypeScript Cloudflare Worker + configurable SQLite Durable Object (`HiroManager`) for managing Apple Music Wrapper pools — unifying native `amcore-hiro-ts` Apple ID accounts, remote Wrapper / Wrapper Lite bridges, **EAFP** load balancing, **per-source rate limiting**, **two-tier caching**, **SQLite time-series telemetry**, and decoupled `aes128cbc` / `x86_64` white-box key output behind a single edge endpoint.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/console-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/console-light.png">
  <img alt="Hiro Manager Console Overview" src="docs/assets/console-dark.png" width="100%">
</picture>

## Highlights

- **Single Worker + Configurable SQLite Durable Object**: zero external KV, R2, or VPS required. Durable Object placement (`DO_LOCATION_HINT`) and instance name (`DO_INSTANCE_NAME`) are fully configurable and default to Cloudflare automatic placement.
- **Unified Source Pool**: mix any number of native `amcore-hiro-ts` Apple ID accounts and remote Wrapper / Wrapper Lite bridges in one DO SQLite pool.
- **EAFP Load Balancing & Per-Source Limits**: zero upfront pre-checks, passive health-tier routing, exponential backoff with self-healing, cross-region peer `404` blind-trial suspension, and independent per-source RPM & concurrency caps with automatic spillover.
- **Decoupled Input × Output Key Pipeline**: normalizes every native or remote FairPlay response into a verified ~115 B `aes128cbc` payload, and synthesizes `x86_64` white-box templates on the fly in ~0.12 ms.
- **Two-Tier Caching + Live Analytics**: per-PoP L1 Edge Cache + DO SQLite L2 Cache with `cacheEpoch` instant invalidation, batched L1 edge-hit reporting, and `1h / 24h / 7d` hit-rate & source-performance dashboards.
- **Modern Bilingual `/admin` Console**: dark/light adaptive Material 3 Expressive interface with built-in **English / 简体中文** i18n, a floating bottom capsule dock, SSR 0-RTT login, 0ms optimistic updates, inline device slot & rate-limit controls, and a built-in API probe inspector.

---

## Architecture Overview

![Hiro Manager architecture](docs/assets/architecture.svg)

---

## Unified Source Pool, EAFP Routing & Per-Source Limits

Every **native Apple ID account** and **remote Wrapper / Wrapper Lite bridge** is managed as a first-class entry inside the Durable Object's SQLite store:

- **Native TS Accounts (`kind: "native"`)**:
  - Powered directly by `SyngUp/amcore-hiro-ts` inside the Durable Object (`hiro_state` table).
  - Supports interactive Apple ID + password + 6-digit 2FA login (retaining SP-provisioned device state across the 2FA step without storing plaintext passwords), Hiro / `amcore-hiro-go` compatible `device.json` + `session.json` import/export, online session & subscription checks, and device slot management.
  - Uses Cloudflare Workers native `fetch()` with manual redirect handling (preserving multi-value `Set-Cookie`) for standard Apple endpoints, and `cloudflare:sockets` + `amcore-hiro-ts/net` pure-TS TLS 1.3 (bundling Apple Root CA G1/G2/G3) for Apple GSA private-CA endpoints.
- **Remote Wrapper Bridges (`kind: "relay"`)**:
  - Add any number of upstream Wrapper / Wrapper Lite / Native-Lite endpoints in `/admin` (`relay_sources` table), with automatic URL credential splitting (`https://<token>@host`), optional explicit Bearer tokens, and automatic `/status` region discovery.
- **Multi-Source Routing (`routingStrategy`)**:
  - **`round-robin` (EAFP Load Balancing, default)**: follows **EAFP** (*Easier to Ask for Forgiveness than Permission*) — dispatches directly without upfront health or catalog pre-checks, ranks candidates by positive `adamId` affinity (30 min LRU so follow-up `/key` calls reuse the winning healthy source) and passive health tier (`healthy` > `cooling down` > `degraded`) → least active in-flight load → round-robin cursor, bounds per-request retries (`max 3 attempts`, `18 s` total retry budget), automatically fails over on `404` / `429` / `5xx` / timeouts with exponential backoff cooldowns and self-healing, triggers an on-miss parallel Apple Catalog probe (24 h LRU) on first `/m3u8` or `/lyrics` `404` across multi-region pools to jump straight to matching storefronts or short-circuit lyric-less tracks, and suspends blind cross-region trials for 60 s after a peer regional `404` without penalizing overall source health.
  - **`failover` (Primary-First Failover)**: always prefers the source marked as **Default** (or matching `?region=`), falling over to backup sources in health-ranked order only when the primary returns `404` or `5xx`.
  - Per-request overrides: `?instance=<id>` targets a specific source directly; `?region=<cc>` participates in cross-region EAFP balancing for `/m3u8` and `/key` (immediately jumping to primary-region sources on a peer `404`) and prefers matching storefronts first for `/lyrics` and `failover` mode.
  - `GET /status` aggregates `regions`, `clientCount`, `ready`, and `capabilities.keyFormats` across all enabled sources (when only a single relay bridge is enabled, upstream status metadata is preserved with Hiro Manager's configured `capabilities.keyFormats`).
- **Per-Source Traffic Weights, Rate Limiting & Playback Mutex Protection**:
  - Each native account or remote bridge supports configurable traffic **weight** (`1–100`, default `1`, driving smooth weighted round-robin + weighted least-load balancing and failover backup ordering), plus optional `maxPerMinute` (sliding 60 s window), `maxConcurrency`, and `maxPlaybackConcurrency` caps (`0`/blank = unlimited), editable live in `/admin` (`POST /_admin/sources/limits` / `POST /_admin/sources/weight`).
  - Remote `relay` bridges default to a single playback slot (`1` concurrent `/key` or `/m3u8` request) to match upstream `wrapper-lite`'s internal `g_playback_mutex` without blocking `/lyrics`; when busy, EAFP spills over immediately to healthy peers (or waits up to `2 s` when only busy relays remain).
  - When a candidate reaches its per-source cap, EAFP routing skips it and spills traffic over to healthy peers; only when every eligible candidate is rate-limited does the Worker return `429` with `Retry-After`.

---

## Decoupled Input × Output Key Format Pipeline

Input sources and output key formats are completely independent:

1. **Canonical Normalization on Ingress**:
   - **Native accounts** unwrap FairPlay CKC directly into a 16-byte AES-128 key + 16-byte IV.
   - **Remote bridges** returning white-box templates (or compact keys) pass through `amcore-hiro-ts/fairplay` extraction + 3-block AES-CBC self-verification (fail-closed `502`, never forwarding unverified templates).
   - Both paths normalize into the exact same ~115 B canonical `aes128cbc` JSON envelope before caching.
2. **Independent Output Capability Switches**:
   - **`aes128cbc`** (~115 B): `{ "arch": "aes128cbc", "key": "...", "iv": "..." }` for AMDL and modern hardware-accelerated clients.
   - **`x86`** (~55 KB): Temari / Wrapper Lite `x86_64` white-box template `{ "ctx", "state", "rcx", "rax", "rdx", "r9", "rbp" }` synthesized on the fly in **~0.12 ms** via pure-TS GF(2) lane/group re-encoding and a precomputed 4 KB K10 inverse lookup table over a fixed synthetic reference template (zero live account or media data bundled).
   - Enable either format alone or **both simultaneously**:
     - `/status` dynamically advertises `capabilities.keyFormats` (`["aes128cbc"]`, `["x86"]`, or `["aes128cbc", "x86"]`).
     - Explicit `?format=aes128cbc` or `?format=x86` (alias `x86_64`) is validated against enabled switches (`400` if disabled).
     - When both are enabled and `?format=` is omitted, the configurable **default format** (`x86` by default for legacy `AM-hook` / Temari clients, while modern `amdl` inspects `/status` and requests `?format=aes128cbc`) is returned.

---

## Two-Tier Caching, Telemetry & Origin-Miss Quotas

### 1. L1 Edge Cache (`caches.default`)

- Runs at the nearest Cloudflare Edge PoP before touching the Durable Object.
- Cache keys are scoped by `cacheEpoch` (`__e`), resolved output format (`__fmt`), and request isolation parameters (`region`, `instance`, `language`, `script`, `syllable`), so `aes128cbc` / `x86` and regional responses never collide while still achieving zero-DO `EDGE-HIT`s.
- Worker isolates keep a generation-guarded 10-second metadata cache (`{ cacheEpoch, allowedOrigins, enforceOrigin, output }`) fetched from the DO `/meta` endpoint, immediately invalidated on any admin write.

### 2. L2 Durable Object Cache (In-Memory LRU + DO SQLite)

- Backed by an in-memory LRU (`max 512 entries`) layered over DO SQLite table `relay_cache` (`max 10,000 entries`, automatic expiry sweep and oldest-touched trimming).
- **Compact canonical key storage**: for `/key`, L2 **always stores only the ~115 B `aes128cbc` envelope** (~500× smaller than storing 55 KB white-box templates). When a client requests `x86` on a cold PoP, the DO serves `DO-HIT` from SQLite and synthesizes the `x86` template in ~0.12 ms — **one single upstream/native fetch serves both `aes128cbc` and `x86` clients**.
- Cold PoP misses and DO restarts hit `DO-HIT` without calling Apple or upstream bridges, **spend zero origin-miss quota**, and backfill the caller PoP's L1 cache capped to the remaining L2 TTL (`x-relay-l2-remaining`).

### 3. Cache TTL Matrix

| Endpoint | L1 Edge TTL | L2 DO SQLite TTL | Browser `max-age` | Notes |
| --- | ---: | ---: | ---: | --- |
| `/status` | 60 s | 60 s | 30 s | Quota-exempt |
| `/m3u8` | 6 h | 24 h | 30 min | Scoped by optional `region` / `instance` |
| `/lyrics` (`200`) | 24 h | 7 d | 6 h | Scoped by `region`, `language`, `script`, `syllable` |
| `/lyrics` (`404`) | 1 h | 1 h | 1 h | Negative cache avoids repeat misses |
| `/key` (track) | 24 h | 30 d | 6 h | Stored as ~115 B in L2; rendered per format |
| `/key` (prefetch `adamId=0`) | 7 d | 30 d | 24 h | Quota-exempt |

### 4. Cache Invalidation (`cacheEpoch`)

- Switching output formats, adding/toggling sources, changing the default source, or clicking **Purge Cache** in `/admin` clears L2 (on purge) and increments `cacheEpoch`.
- Because both L1 (`__e=<epoch>`) and L2 (`e<epoch>:<key>`) keys embed `cacheEpoch`, stale edge entries across all PoPs are bypassed automatically within ≤10 s (immediately on the mutating PoP) without needing Cloudflare Zone Cache Purge API tokens.

### 5. SQLite Time-Series Telemetry

- Tracks `EDGE-HIT`, `DO-HIT`, `ORIGIN-OK`, `ORIGIN-ERR`, and `RATE-LIMITED` buckets in DO SQLite (`metrics_buckets`, 1-minute resolution for 24 h + hourly rollups for 7 d) alongside per-source latency and success/error counters (`source_metrics`).
- L1 `EDGE-HIT`s are buffered in Worker memory and flushed to the DO in compact batches (on count threshold, interval, or admin dashboard refresh) via `ctx.waitUntil`, preserving zero extra latency on edge cache hits.
- Exposed to the admin console via `GET /_admin/metrics?range=1h|24h|7d`.

### 6. Single-Flight Coalescing & Origin-Miss Quotas

- **Single-flight**: concurrent requests for the same canonical resource coalesce onto a single in-flight upstream/native call; coalesced callers spend **zero** IP/global quota.
- **Origin-miss quotas** (enforced only when initiating a non-cached, non-exempt upstream/native call):
  - **Per-IP** (IPv4 exact, IPv6 collapsed to `/48` prefix): default `60 req/min`, `1000 req/day`, `4` concurrent (`max 8` waiters).
  - **Global**: default `12` concurrent (`max 64` waiters), `600 req/min`, with per-endpoint attempt timeouts (`10 s` for `/key` & `/m3u8`, `12 s` for `/lyrics` & `/status`, `18 s` overall retry budget) and a `15 s` abandoned-slot holdback on timeout.
  - **Per-Source**: optional per-source `maxPerMinute` and `maxConcurrency` caps evaluated during EAFP dispatch.
  - Exhausted quotas return `429` with `Retry-After`. All limits can be tuned live in `/admin`.

---

## Admin Console (`/admin`) & Security

- **Analytics & Control Surface**:
  - **Overview**: hero cache hit rate, L1 / L2 / Origin proportion bar, interactive `1h / 24h / 7d` SVG trend chart with hover breakdown, endpoint distribution, and top source performance cards.
  - **Unified Source Pool**: toggle/star/reset sources with **0ms optimistic updates** (single-RTT mutations returning fresh `overview` inline with sequence-guarded rollback), inline per-source rate limit editor, interactive Apple ID 2FA login, JSON import/export, and in-place device slot management.
  - **Live Endpoint Inspector**: test `/status`, `/m3u8`, `/key`, and `/lyrics` directly with optional cache bypass, region/format overrides, and timing/cache-status badges.
  - **Detailed Event Logs (144 h DO SQLite + Optional R2 Backup)**: captures full edge (`EDGE-HIT`, `403` origin rejects, route/method rejects, `/` redirects), DO cache (`DO-HIT`, `COALESCED`), origin/EAFP attempt chains (including per-attempt pick reason, latency, status, and Apple Catalog probe results), `429` rate limits, live probes, and admin audit actions for 144 hours (`event_logs`, recursive secret redaction, cursor pagination, live 5 s polling, and JSON export via `GET /_admin/logs` / `POST /_admin/logs/clear`). When `HIRO_MANAGER_LOGS_R2_BUCKET` is configured, a DO Alarm automatically archives incremental gzipped NDJSON logs to R2 once daily (`00:05 UTC`) and before any 144 h expiry or 50,000-row forced truncation, with manual backup and archive download in `/admin`.
  - **Policy & Quotas**: live editing of output formats, default key format, routing strategy, CORS allowlist, origin enforcement, global/per-IP quotas, and one-click `cacheEpoch` purge.
- **Fail-Closed Auth & Guardrails**:
  - Visiting the root path (`GET` / `HEAD /`) redirects (`302`, `no-store`) directly to `/admin` while preserving query parameters (such as `?lang=zh`).
  - `/admin` and `/_admin/*` are disabled (`503`) unless `ADMIN_PASSWORD` (or `ALLOW_CF_ACCESS=true`) is configured.
  - SSR auth check on `GET /admin` eliminates unauthenticated boot-time `401` noise and enables 0-RTT login transitions.
  - Browser sessions use constant-time HMAC-SHA256 verification → signed `HttpOnly; SameSite=Strict` cookie (`Secure` on HTTPS, 24 h TTL) + same-origin `Origin` / `Sec-Fetch-Site` CSRF checks on all mutations.
  - CLI/automation supports `Authorization: Bearer <ADMIN_PASSWORD>`; optional Cloudflare Access via `ALLOW_CF_ACCESS=true`.
  - Strict public API allowlist (`/status`, `/m3u8`, `/key`, `/lyrics`); `/token` is always blocked (`404`) so native `mediaUserToken`s are never exposed publicly.

---

## Configuration & Deployment

Only **one** Worker Secret (`ADMIN_PASSWORD`) is required to deploy; all native Apple ID accounts, remote Wrapper bridges, output formats, and rate limits are managed dynamically in `/admin` and persisted in DO SQLite.

### Secrets & Environment Variables

| Name | Type | Default | Description |
| --- | --- | --- | --- |
| `ADMIN_PASSWORD` | Secret | *(required for `/admin`)* | Admin console password & Bearer token |
| `ALLOW_CF_ACCESS` | Text | `false` | Accept Cloudflare Access identity headers on `/admin` |
| `ALLOWED_ORIGINS` | Text | `https://demo.amdl.dev` | Comma-separated allowed CORS origins (editable in `/admin`) |
| `ENFORCE_ORIGIN` | Text | `true` | Reject public API calls missing an `Origin` header |
| `DO_INSTANCE_NAME` | Text | `hiro-manager` | Durable Object singleton name (leave empty for default) |
| `DO_LOCATION_HINT` | Text | *(empty / auto)* | Optional Cloudflare DO location hint (`wnam`, `enam`, `weur`, `eeur`, `apac`, `oc`, `sam`, `afr`, `me`); omitted by default so Cloudflare places the DO automatically |
| `IP_PER_MINUTE` / `IP_PER_DAY` / `IP_CONCURRENCY` | Text | `60` / `1000` / `4` | Default per-IP origin-miss limits (editable in `/admin`) |
| `GLOBAL_CONCURRENCY` / `GLOBAL_PER_MINUTE` | Text | `12` / `600` | Default global origin-miss limits (editable in `/admin`) |
| `HIRO_MANAGER_WORKER` | Build env | `hiro-manager` | Optional Worker name override in `cloudflare.config.ts` |
| `HIRO_MANAGER_DOMAIN` | Build env | *(empty)* | Optional custom domain binding in `cloudflare.config.ts` |
| `HIRO_MANAGER_LOGS_R2_BUCKET` | Build env | *(empty / disabled)* | Optional R2 bucket name to enable daily (`00:05 UTC`) & pre-truncation `.ndjson.gz` log backups |
| `HIRO_MANAGER_LOGS_R2_JURISDICTION` | Build env | *(empty)* | Optional R2 bucket jurisdiction (`eu` / `fedramp`) |
| `LOG_BACKUP_PREFIX` | Text | `hiro-manager/logs` | Object key prefix inside the optional R2 log backup bucket |

> **Upgrading from an older deployment?** Earlier revisions hardcoded the Durable Object name to `global-us-hiro-manager` with a `wnam` hint. If you already have live accounts or bridges stored in that instance, set `DO_INSTANCE_NAME=global-us-hiro-manager` (and optionally `DO_LOCATION_HINT=wnam`) before redeploying so the Worker keeps attaching to the same SQLite Durable Object without migrating state.

### Scripts

```bash
npm run typecheck   # Strict tsc --noEmit (erasableSyntaxOnly)
npm test            # Native Node TypeScript test suite (node:sqlite)
npm run check       # typecheck + test
npm run build       # Cloudflare Worker bundle & dry-run check
npm run deploy      # Deploy via cf
```

### Local Development (`workerd` + SQLite DO)

```bash
echo "ADMIN_PASSWORD=dev-pass" > .dev.vars
npx cf dev -- --port 8787
# Open http://127.0.0.1:8787/admin to add native Apple ID accounts or remote Wrapper bridges
```

---

## License

Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`).
