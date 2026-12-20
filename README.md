# Hiro Manager

Native TypeScript Cloudflare Worker + single US-pinned SQLite Durable Object (`HiroManager`) for managing Apple Music Wrapper pools, native `amcore-hiro-ts` accounts, remote Wrapper / Wrapper Lite bridges, two-tier caching, and decoupled `aes128cbc` / `x86_64` white-box key output.

## Architecture Overview

![Hiro Manager architecture](docs/assets/architecture.svg)

Everything runs inside **1 Cloudflare Worker + 1 SQLite Durable Object** with zero external KV, R2, or VPS dependencies required (and any number of remote Wrapper / Wrapper Lite bridges can be added at runtime via `/admin`).

---

## Unified Source Pool & Routing Strategies

Unlike fixed "native vs relay" toggles, Hiro Manager treats every **native Apple ID account** and every **remote Wrapper / Wrapper Lite bridge** as a first-class entry in one unified DO SQLite pool:

- **Native TS Accounts (`kind: "native"`)**:
  - Powered directly by `SyngUp/amcore-hiro-ts` inside the Durable Object, persisted in DO SQLite (`hiro_state` table).
  - Supports interactive Apple ID + password + 6-digit 2FA login (preserving SP-provisioned device state across the 2FA step without persisting plaintext passwords), Hiro / `amcore-hiro-go` compatible `device.json` + `session.json` import/export, online session & subscription checks, and device slot management.
  - Uses Cloudflare Workers native `fetch()` with manual redirect handling (preserving multi-value `Set-Cookie`) for standard Apple endpoints, and `cloudflare:sockets` + `amcore-hiro-ts/net` pure-TS TLS 1.3 (bundling Apple Root CA G1/G2/G3) for Apple GSA private-CA endpoints.
- **Remote Wrapper Bridges (`kind: "relay"`)**:
  - Add any number of upstream Wrapper / Wrapper Lite / Native-Lite endpoints in `/admin` (persisted in DO SQLite `relay_sources` table), with automatic URL credential splitting (`https://<token>@host`), optional explicit Bearer tokens, and automatic `/status` region discovery.
- **Selectable Multi-Source Routing (`routingStrategy`)**:
  - **`round-robin` (EAFP Load Balancing, default)**: follows **EAFP** (*Easier to Ask for Forgiveness than Permission*) — dispatches directly without upfront health or catalog pre-checks, ranks sources by passive health tier (healthy > cooling down > degraded) → least active in-flight load → round-robin cursor, automatically fails over on `404` / `429` / `5xx` / thrown errors with exponential passive cooldowns and self-healing, and suspends blind cross-region trials for 60 s after a peer regional `404` without penalizing overall source health.
  - **`failover` (Primary-First Failover)**: always prefers the source marked as **Default** (or matching `?region=`), falling over to backup sources in health-ranked order only when the primary returns `404` or `5xx`.
  - Optional per-request overrides: `?instance=<id>` targets a specific source directly; `?region=<cc>` participates in cross-region EAFP balancing for `/m3u8` and `/key` (immediately jumping to primary-region sources on a peer `404`) and prefers matching storefronts first for `/lyrics` and `failover` mode.
  - `GET /status` aggregates `regions`, `clientCount`, `ready`, and `capabilities.keyFormats` across all enabled sources (when only a single relay bridge is enabled, upstream status metadata is preserved directly with Hiro Manager's configured `capabilities.keyFormats`).

---

## Decoupled Input × Output Key Format Pipeline

Input sources and output key formats are completely independent:

1. **Canonical Normalization on Ingress**:
   - **Native accounts** unwrap FairPlay CKC directly into a 16-byte AES-128 key + 16-byte IV.
   - **Remote bridges** returning white-box templates (or compact keys) pass through `amcore-hiro-ts/fairplay` extraction + 3-block AES-CBC self-verification (fail-closed `502`, never forwarding unverified templates).
   - Both paths produce the exact same ~115 B canonical `aes128cbc` JSON envelope before caching.
2. **Independent Output Capability Switches**:
   - **`aes128cbc`** (~115 B): `{ "arch": "aes128cbc", "key": "...", "iv": "..." }` for AMDL and modern hardware-accelerated clients.
   - **`x86`** (~55 KB): Temari / Wrapper Lite `x86_64` white-box template `{ "ctx", "state", "rcx", "rax", "rdx", "r9", "rbp" }` synthesized on the fly in **~0.12 ms** via pure-TS GF(2) lane/group re-encoding and a precomputed 4 KB K10 inverse lookup table over a fixed synthetic reference template (zero live account or media data bundled).
   - Enable either format alone or **both simultaneously**:
     - `/status` dynamically advertises `capabilities.keyFormats` (`["aes128cbc"]`, `["x86"]`, or `["aes128cbc", "x86"]`).
     - Explicit `?format=aes128cbc` or `?format=x86` (alias `x86_64`) is validated against enabled switches (`400` if disabled).
     - When both are enabled and `?format=` is omitted, the configurable **default format** (`x86` by default for legacy `AM-hook` / Temari clients, while modern `amdl` reads `/status` and explicitly requests `?format=aes128cbc`) is returned.

---

## Two-Tier Caching, Single-Flight & Rate Limiting

### 1. L1 Edge Cache (`caches.default`)

- Runs at the nearest Cloudflare Edge PoP before touching the Durable Object.
- Cache keys are scoped by `cacheEpoch` (`__e`) and resolved output format (`__fmt=aes128cbc` or `__fmt=x86`), so `aes128cbc` and `x86` clients never collide and both achieve zero-DO `EDGE-HIT`s.
- Worker isolates keep a lightweight 10-second metadata cache (`{ cacheEpoch, allowedOrigins, enforceOrigin, output }`) fetched from the DO `/meta` endpoint, immediately invalidated on any admin write.

### 2. L2 Durable Object Cache (In-Memory LRU + DO SQLite)

- Backed by an in-memory LRU (`max 512 entries`) layered over DO SQLite table `relay_cache` (`max 10,000 entries`, automatic expiry sweep and oldest-touched trimming).
- **Compact canonical key storage**: for `/key`, L2 **always stores only the ~115 B `aes128cbc` envelope** (~500× smaller than storing 55 KB white-box templates). When a client requests `x86` on a cold PoP, DO serves `DO-HIT` from SQLite and synthesizes the `x86` template in ~0.12 ms — **one single upstream/native fetch serves both `aes128cbc` and `x86` clients**.
- Cold PoP misses and DO restarts hit `DO-HIT` without calling Apple or upstream bridges, **spend zero origin-miss quota**, and backfill the caller PoP's L1 cache capped to the remaining L2 TTL (`x-relay-l2-remaining`).

### 3. Cache TTL Matrix

| Endpoint | L1 Edge TTL | L2 DO SQLite TTL | Browser `max-age` | Notes |
| --- | ---: | ---: | ---: | --- |
| `/status` | 60 s | 60 s | 30 s | Quota-exempt |
| `/m3u8` | 6 h | 24 h | 30 min | Scoped by optional `region`/`instance` |
| `/lyrics` (`200`) | 24 h | 7 d | 6 h | Supports `language`, `script`, `syllable` |
| `/lyrics` (`404`) | 1 h | 1 h | 1 h | Negative cache avoids repeat misses |
| `/key` (track) | 24 h | 30 d | 6 h | Stored as ~115 B in L2; rendered per format |
| `/key` (prefetch `adamId=0`) | 7 d | 30 d | 24 h | Quota-exempt |

### 4. Cache Invalidation (`cacheEpoch`)

- Switching output formats, adding/toggling sources, changing the default source, or clicking **Purge Cache** in `/admin` clears L2 (on purge) and increments `cacheEpoch`.
- Because both L1 (`__e=<epoch>`) and L2 (`e<epoch>:<key>`) keys embed `cacheEpoch`, stale edge entries across all PoPs are bypassed automatically within ≤10 s (immediately on the mutating PoP) without requiring Cloudflare Zone Cache Purge API tokens.

### 5. Single-Flight Coalescing & Origin-Miss Quotas

- **Single-flight**: concurrent requests for the same canonical resource coalesce onto a single in-flight upstream/native call; coalesced callers spend **zero** IP/global quota.
- **Origin-miss quotas** (checked only when actually initiating a non-cached, non-exempt upstream/native call):
  - **Per-IP** (IPv4 exact, IPv6 collapsed to `/48` prefix): default `60 req/min`, `1000 req/day`, `4` concurrent (`max 8` waiters).
  - **Global**: default `12` concurrent (`max 64` waiters), `600 req/min`, with a `15 s` abandoned-slot holdback if an upstream call times out (`25 s` timeout).
  - Exhausted quotas return `429` with `Retry-After`. All limits can be tuned live in `/admin`.

---

## Security & Admin Console (`/admin`)

- **Fail-closed Admin Gate**: `/admin` and `/_admin/*` are disabled (`503`) unless `ADMIN_PASSWORD` (or `ALLOW_CF_ACCESS=true`) is configured.
- **Authentication**:
  - Browser console: constant-time password verification via WebCrypto HMAC-SHA256 -> signed `HttpOnly; SameSite=Strict` cookie (`Secure` on HTTPS, 24 h TTL) + same-origin `Origin`/`Sec-Fetch-Site` CSRF check on all mutating calls.
  - Automation/CLI: `Authorization: Bearer <ADMIN_PASSWORD>`.
  - Optional Cloudflare Access: set `ALLOW_CF_ACCESS=true` to accept `CF-Access-Authenticated-User-Email`.
- **Public API Guardrails**:
  - Strict endpoint allowlist (`/status`, `/m3u8`, `/key`, `/lyrics`); `/token` is always blocked (`404`) so native `mediaUserToken`s are never exposed publicly.
  - Enforces `ALLOWED_ORIGINS` and `Sec-Fetch-Site` (`same-origin` / `same-site`), with live updates in `/admin`.

---

## Configuration & Local Development

Only **one** Worker Secret (`ADMIN_PASSWORD`) is needed to deploy; all native Apple ID accounts and remote Wrapper bridges are added and managed dynamically in `/admin` (persisted in DO SQLite).

### Secrets & Environment Variables

| Name | Type | Default | Description |
| --- | --- | --- | --- |
| `ADMIN_PASSWORD` | Secret | *(required for `/admin`)* | Admin console password & Bearer token |
| `ALLOW_CF_ACCESS` | Text | `false` | Accept Cloudflare Access identity headers on `/admin` |
| `ALLOWED_ORIGINS` | Text | `https://demo.amdl.dev` | Comma-separated allowed CORS origins (editable in `/admin`) |
| `ENFORCE_ORIGIN` | Text | `true` | Reject public API calls missing an `Origin` header |
| `DO_LOCATION_HINT` | Text | `wnam` | Durable Object placement hint (`wnam`, `enam`, `weur`, `apac`, etc.) |
| `IP_PER_MINUTE` / `IP_PER_DAY` / `IP_CONCURRENCY` | Text | `60` / `1000` / `4` | Default per-IP origin-miss limits (editable in `/admin`) |
| `GLOBAL_CONCURRENCY` / `GLOBAL_PER_MINUTE` | Text | `12` / `600` | Default global origin-miss limits (editable in `/admin`) |

### Scripts

```bash
npm run typecheck   # Strict tsc --noEmit (erasableSyntaxOnly)
npm test            # Native Node TypeScript test suite (node:sqlite)
npm run check       # typecheck + test
npm run build       # Cloudflare Worker bundle & dry-run check
npm run deploy      # Deploy via cf
```

### Run Locally (`workerd` + SQLite DO)

```bash
echo "ADMIN_PASSWORD=dev-pass" > .dev.vars
npx cf dev -- --port 8787
# Open http://127.0.0.1:8787/admin to add native Apple ID accounts or remote Wrapper bridges
```
