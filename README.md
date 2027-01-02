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

## Public API Endpoint Contract

Hiro Manager's **baseline surface is 100% compatible with `wrapper-lite` / `native-lite`** (`/status`, `/m3u8`, `/key`, `/lyrics`, `/webplayback`, `POST /license`) so existing downloaders and browser extensions work without changes. **Optional Hiro extensions** (`?format=aes128cbc`, `?kind=mv`, `GET /classic`, and additive MV metadata on `/webplayback`) are negotiated dynamically via `GET /status` `data.capabilities`.

### Envelope, Common Parameters & Diagnostic Headers

- **Standard JSON envelope**:
  - Success: `HTTP 200` `{ "code": 0, "msg": "SUCCESS", "data": ... }`
  - Error: `HTTP 4xx/5xx` `{ "code": <status>, "msg": "<reason>" }`
- **Common optional query overrides** (supported on all data endpoints except `/status`):
  - `region=<cc>`: ISO-2/3 storefront hint (e.g. `jp`, `us`). Under EAFP `round-robin`, stateless playback endpoints (`/m3u8`, `/key`, `/webplayback`, `/license`, `/classic`) balance across primary + non-suspended peers and jump straight to primary sources on a peer `404`; `/lyrics` (without explicit `language`) and `failover` mode strictly prefer exact region matches first.
  - `instance=<id>`: pin a request to one specific native account or remote bridge ID.
- **Response headers**:
  - `x-relay-cache`: `EDGE-HIT` | `DO-HIT` | `COALESCED` | `MISS`
  - `x-relay-source`: `native:<id>` | `relay:<id>` | `pool`
  - `x-relay-key-format`: `aes128cbc` | `x86` (on `/key`)
  - `x-relay-attempts` / `x-relay-failover`: EAFP attempt count and `1` when failover rescued the request.
- **Public access & CORS**:
  - Allowed methods: `GET`, `HEAD`, `OPTIONS` on read endpoints; **`POST` is allowed exclusively on `/license`** (all other public routes return `405` on `POST`).
  - `/token` is permanently blocked (`404`) so native `mediaUserToken`s are never exposed publicly.

### 1. `GET /status` — Pool Health & Capability Negotiation

Aggregates enabled sources across the pool and dynamically advertises capabilities based on both **admin toggles** and **whether an enabled source supports each capability**.

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "ready": true,
    "status": true,
    "clientCount": 2,
    "degraded": 0,
    "regions": ["jp", "us"],
    "name": "hiro-manager",
    "capabilities": {
      "key": true,
      "keyFormats": ["aes128cbc", "x86"],
      "webPlayback": true,
      "license": true,
      "licenseDrmTypes": ["wv", "pr"],
      "mvFairPlayKey": true,
      "classic": true
    }
  }
}
```

| Capability field | Type | Meaning & dynamic condition |
| --- | --- | --- |
| `key` | `boolean` | Always `true` (audio FairPlay `/key` supported) |
| `keyFormats` | `("aes128cbc" \| "x86")[]` | Enabled output formats configured in `/admin` |
| `webPlayback` | `boolean` | `true` when enabled in `/admin` and ≥1 source is enabled |
| `license` | `boolean` | `true` when enabled in `/admin` and ≥1 source is enabled |
| `licenseDrmTypes` | `("wv" \| "pr")[]` | `["wv", "pr"]` when `license` is `true`, otherwise `[]` |
| `mvFairPlayKey` | `boolean` | `true` when enabled in `/admin`, `aes128cbc` is enabled, and ≥1 **native** account is enabled |
| `classic` | `boolean` | `true` when enabled in `/admin` and ≥1 **native** account is enabled |

> Legacy clients ignore unknown fields inside `capabilities`. When a pool only has legacy `relay` bridges enabled, `mvFairPlayKey` and `classic` automatically report `false`.

### 2. `GET /m3u8` — Enhanced HLS Master Playlist

- **Query**: `adamId` (required, 1–20 digits), optional `region`, `instance`.
- **Response (`200`)**:

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "adamId": "1720704575",
    "m3u8": "https://aod.itunes.apple.com/.../master.m3u8"
  }
}
```

- **Routing & Cache**: native + relay mixed pool; L1 `6 h` / L2 `24 h` / Browser `30 min`; triggers on-miss Apple Catalog region probe on multi-region `404`.

### 3. `GET /key` — FairPlay Content Key (Audio & Optional MV Extension)

#### 3a. Audio FairPlay Key (default / `kind=audio`)

- **Query**:
  - `adamId` (required, 1–20 digits; `0` is valid **only** for the global prefetch URI `skd://itunes.apple.com/P000000000/s1/e1`)
  - `uri` (required, must start with `skd://`, ≤ `256` chars)
  - `format` (optional: `aes128cbc` or `x86` / `x86_64` / `amd64`; omitted uses the configured default format)
  - `kind` (optional: omitted or `audio`)
- **Response (`200`, `format=aes128cbc`)**:

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "arch": "aes128cbc",
    "key": "AAECAwQFBgcICQoLDA0ODw",
    "iv": "8vLy8vLy8vLy8vLy8vLy8g"
  }
}
```

> `key` / `iv` are 16-byte **unpadded Base64** strings (22 chars each), matching the legacy `amcore-hiro-go` / `wrapper-lite` compact payload contract — not 32-char hex.

- **Response (`200`, `format=x86`)**: returns `{ "ctx", "state", "rcx", "rax", "rdx", "r9", "rbp" }` synthesized on the fly in ~0.12 ms from the verified canonical key.

#### 3b. MV FairPlay Key Extension (`kind=mv`, capability: `mvFairPlayKey`)

Unwraps 1080p Enhanced HLS music-video FairPlay keys — handling both **ExtendedCK** (448-byte video key schedule derivation) and standard **EncryptedCK** audio tracks — and emits the exact same ~115 B `aes128cbc` envelope (`key` / `iv` are likewise 16-byte unpadded Base64, 22 chars each).

- **Query**:
  - `adamId` (required, 1–20 digits, non-zero)
  - `uri` (required, must start with `skd://`, ≤ `512` chars)
  - `kind=mv` (required)
  - `format` (optional; must be `aes128cbc` if specified — `x86` is rejected with `400`)
  - `keyServer` (optional HTTPS URL; strictly validated against Apple's official FairPlay license host & path allowlist, otherwise `400` to prevent SSRF; defaults to Apple's `acquireWebPlaybackLicense`)
  - `keyCert` (optional HTTPS URL; strictly validated against Apple's official FairPlay cert domains `apple.com` / `mzstatic.com` / `applemusic.com`, otherwise `400`; defaults to Apple's FPS cert bundle)
- **Routing & Cache**: **native-only** (automatically skips legacy `relay` bridges; returns `503` if no enabled native account exists); cached in L1 `24 h` / L2 `30 d` isolated from audio keys.
- **Note**: Apple enforces a hardware root-of-trust gate (`HDCP TYPE-1`) on 4K FairPlay MV tracks, so CDM-less FairPlay MV keys cover up to **1080p**; 4K MV decryption uses client-side PlayReady (`.prd`) via `POST /license`.

### 4. `GET /lyrics` — Time-Synced TTML Lyrics

- **Query**:
  - `adamId` (required, 1–20 digits)
  - `language` (optional BCP-47 tag, e.g. `ja-JP`, `en-US`)
  - `script` (optional transliteration script tag, e.g. `en-Latn`)
  - `syllable` (optional: `1`/`true` default for word-timed syllable lyrics; `0`/`false` for line-timed lyrics)
- **Response (`200`)**: `{ "code": 0, "msg": "SUCCESS", "data": { "lyrics": "<tt ...>...</tt>" } }`
- **Routing & Cache**: native + relay mixed pool; L1 `24 h` / L2 `7 d` on `200`, negative-cached `1 h` on `404`.

### 5. `GET /webplayback` — WebPlayback Manifest (Capability: `webPlayback`)

Compatible with `wrapper-lite` / `native-lite` and `amdl-extension`. Resolves Apple's `webPlayback` endpoint, preferring `hls-playlist-url` (Enhanced HLS music-video master playlist) and falling back to `28:ctrp256` (legacy Widevine AAC-LC).

- **Query**: `adamId` (required, 1–20 digits, non-zero), optional `region`, `instance`.
- **Response (`200`)**:

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "adamId": "1440857781",
    "m3u8": "https://mvod.itunes.apple.com/.../master.m3u8",
    "keyServerUrl": "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/acquireWebPlaybackLicense",
    "keyCertUrl": "https://s.mzstatic.com/..."
  }
}
```

- `keyServerUrl` and `keyCertUrl` are optional additive fields emitted when Apple returns them (safely ignored by legacy clients that only read `m3u8`).
- **Routing & Cache**: native + relay mixed pool (does **not** occupy remote relay playback mutex slots); L1 `6 h` / L2 `24 h` / Browser `30 min`.

### 6. `POST /license` — Widevine & PlayReady DRM License Exchange (Capability: `license`)

Compatible with `wrapper-lite` / `native-lite`, `amdl-extension`, and remote PlayReady/Widevine MV pipelines. Proxies a client-generated DRM challenge against Apple's `acquireWebPlaybackLicense` using the pool account's `mediaUserToken`.

- **Method & Limits**: **`POST` only** (`GET` returns `405`); `Content-Type: application/json`; maximum body size **`64 KiB`** (`413` if exceeded).
- **Optional Query**: `region`, `instance`.
- **Request Body**:

```json
{
  "adamId": "1440857781",
  "challenge": "<base64-encoded DRM challenge, decoded <= 32 KiB>",
  "uri": "data:text/plain;base64,...",
  "drm-type": "pr"
}
```

| Field | Required | Validation |
| --- | --- | --- |
| `adamId` | Yes | 1–20 digits, non-zero |
| `challenge` | Yes | Valid Base64; decoded payload `1 .. 32768` bytes |
| `uri` | Yes | Non-empty string, ≤ `2048` chars (supports `data:` PSSH / WRMHeader URIs) |
| `drm-type` | No | `"wv"` (`com.widevine.alpha`, default) or `"pr"` (`com.microsoft.playready`); any other value returns `400` |

- **Response (`200`)**:

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "adamId": "1440857781",
    "license": "<base64-encoded DRM license>",
    "renew": 0
  }
}
```

- **Routing, Caching & Privacy**:
  - **Strictly uncached** (`Cache-Control: no-store`, bypasses L1, L2, and Single-Flight coalescing because every DRM challenge carries a unique nonce).
  - Native + relay mixed pool under per-IP, global, and per-source rate limits.
  - Recursive log redaction guarantees raw `challenge` and `license` values are **never** persisted in DO SQLite `event_logs` or R2 archives.

### 7. `GET /classic` — Classic Non-Fragmented Assets & Derived Keys (Capability: `classic`)

Exposes native Hiro's Classic `.m4p` (audio) and `.m4v` (music video) dispatch pipeline. The server automatically performs cold-start `subKeyBag` bootstrap when needed and derives per-track AES-128 keys/IVs offline — clients receive ready-to-use keys without needing any Apple account, `subKeyBag`, or `sinf2` derivation logic.

- **Query**:
  - `adamId` (required, 1–20 digits, non-zero)
  - `media` (optional: `all` default | `audio` | `video`)
  - `includeSubtitles` (optional: `1`/`true` default | `0`/`false`)
  - Optional `region`, `instance`
- **Response (`200`)**:

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "adamId": "1440857781",
    "title": "Track or MV Title",
    "cdnHeaders": {
      "User-Agent": "Music/5.0.2 ..."
    },
    "assets": [
      {
        "flavor": "1080p",
        "kind": "music-video",
        "isVideo": true,
        "fileExtension": "m4v",
        "url": "https://mvod.itunes.apple.com/.../file.m4v",
        "fileSize": 182451200,
        "md5": "...",
        "chunks": {
          "chunkSize": 10485760,
          "hashes": ["..."]
        },
        "artworkUrl": "https://...",
        "metadata": {
          "bitRate": 256,
          "sampleRate": 44100
        },
        "keys": {
          "video": { "trackId": 1, "key": "<32-hex>", "iv": "<32-hex>" },
          "audio": { "trackId": 2, "key": "<32-hex>", "iv": "<32-hex>" },
          "subtitle": { "trackId": 3, "key": "<32-hex>", "iv": "<32-hex>" }
        }
      }
    ]
  }
}
```

- **Security & Pruning**: raw `sinf2` blobs and account cookies/tokens are never emitted; `metadata` is filtered to a lightweight allowlist (`bitRate`, `sampleRate`, `duration`, `itemName`, `artistName`, `playlistName`, `xid`, `trackNumber`, `discNumber`, `year`, `copyright`, `genre`, `genreId`, `isrc`, `explicit`, `releaseDate`).
- **Routing & Cache**: **native-only** (automatically skips legacy `relay` bridges; returns `503` if no enabled native account exists); L1 `6 h` / L2 `24 h` / Browser `30 min`; returns `404` when no matching Classic assets exist.

### Error Status Summary

| HTTP Status | Meaning |
| ---: | --- |
| `400` | Invalid query/body parameters, unsupported `drm-type`, disallowed `keyServer`/`keyCert` (SSRF blocked), disabled key format, or `kind=mv` with `format=x86` |
| `401` | Demo session or proof required. See [Demo sessions](docs/amdl-protocol.md#3-demo-sessions). Standalone API hosts require an API key. |
| `403` | Disallowed origin, invalid Fetch Metadata or failed Turnstile challenge |
| `404` | Track/asset unavailable in pool regions, endpoint disabled via `/admin` capability toggle, unknown path, or blocked `/token` |
| `405` | Unsupported HTTP method, e.g. `GET /license` or `GET /_session` |
| `413` | `POST /license` request body exceeds `64 KiB` |
| `429` | Per-IP, global, or all-candidate per-source rate/concurrency limit exhausted (includes `Retry-After`) |
| `502` | Upstream/Apple error or fail-closed white-box template verification failure |
| `503` | No enabled source available (or no enabled **native** account for `/key?kind=mv` and `/classic`), unavailable Demo policy or unavailable session verification |
| `504` | Native or upstream bridge attempt timed out |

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

- Backed by a small-object in-memory LRU (`max 16,384 entries / 12 MiB`, skipping `> 2 KiB` payloads so hot keys and playlists stay resident in RAM) layered over tiered DO SQLite table `relay_cache` (`key`: 1M, `media`: 300k, `large`: 200k, `other`: 10k; `1.5 GiB` byte rail; transparent gzip compression for `> 2 KiB` entries; 6h lazy `touched_at` updates; automatic expiry and stale-epoch zombie cleanup). Source pool, account, and capability changes bump `statusEpoch` (refreshing `/status` only) without evicting cached `/key` (365d L2 / 30d L1), `/m3u8` & `/webplayback` (14d L2 / 72h L1), or `/lyrics` (30d L2 / 7d L1) media entries.
- **Compact canonical key storage**: for `/key`, L2 **always stores only the ~115 B `aes128cbc` envelope** (~500× smaller than storing 55 KB white-box templates). When a client requests `x86` on a cold PoP, the DO serves `DO-HIT` from SQLite and synthesizes the `x86` template in ~0.12 ms — **one single upstream/native fetch serves both `aes128cbc` and `x86` clients**.
- Cold PoP misses and DO restarts hit `DO-HIT` without calling Apple or upstream bridges, **spend zero origin-miss quota**, and backfill the caller PoP's L1 cache capped to the remaining L2 TTL (`x-relay-l2-remaining`).

### 3. Cache TTL Matrix

| Endpoint | L1 Edge TTL | L2 DO SQLite TTL | Browser `max-age` | Notes |
| --- | ---: | ---: | ---: | --- |
| `GET /status` | 60 s | 60 s | 30 s | Quota-exempt; dynamic `capabilities` |
| `GET /m3u8` | 6 h | 24 h | 30 min | Scoped by optional `region` / `instance` |
| `GET /webplayback` | 6 h | 24 h | 30 min | Scoped by optional `region` / `instance` |
| `GET /classic` | 6 h | 24 h | 30 min | Native-only; scoped by `media`, `includeSubtitles`, `region` / `instance` |
| `GET /lyrics` (`200`) | 24 h | 7 d | 6 h | Scoped by `region`, `language`, `script`, `syllable` |
| `GET /lyrics` (`404`) | 1 h | 1 h | 1 h | Negative cache avoids repeat misses |
| `GET /key` (audio / `kind=mv`) | 24 h | 30 d | 6 h | Stored as ~115 B in L2; audio rendered per format, `kind=mv` is `aes128cbc` native-only |
| `GET /key` (prefetch `adamId=0`) | 7 d | 30 d | 24 h | Quota-exempt |
| `POST /license` | — | — | `no-store` | Strictly uncached & uncoalesced; `64 KiB` body cap |

### 4. Cache Invalidation (`cacheEpoch`)

- Switching output formats, adding/toggling sources, changing the default source, or clicking **Purge Cache** in `/admin` clears L2 (on purge) and increments `cacheEpoch`.
- Because both L1 (`__e=<epoch>`) and L2 (`e<epoch>:<key>`) keys embed `cacheEpoch`, stale edge entries across all PoPs are bypassed automatically within ≤10 s (immediately on the mutating PoP) without needing Cloudflare Zone Cache Purge API tokens.

### 5. SQLite Time-Series Telemetry

- Tracks `EDGE-HIT`, `DO-HIT`, `ORIGIN-OK`, `ORIGIN-ERR`, and `RATE-LIMITED` buckets in DO SQLite (`metrics_buckets`, 1-minute resolution for 24 h + hourly rollups for 7 d) alongside per-source latency and success/error counters (`source_metrics`).
- L1 `EDGE-HIT`s are buffered in Worker memory and flushed to the DO in compact batches (on count threshold, interval, or admin dashboard refresh) via `ctx.waitUntil`, preserving zero extra latency on edge cache hits.
- Exposed to the admin console via `GET /_admin/metrics?range=1h|24h|7d`.

### 6. Single-Flight Coalescing, 4D Rate Limits & Global Auto-Scaling

- **Single-flight**: concurrent requests for the same canonical resource coalesce onto a single in-flight upstream/native call; coalesced callers spend **zero** origin-miss quota.
- **Dual-layer Edge + DO 4D rate limits**:
  - **Demo profile (same-origin, per IPv4 / IPv6 `/48`)**: Edge full QPS `20 req/s` (incl. L1/L2 & `/status`), DO origin QPS `10 req/s`, concurrency `6` (`max 8` waiters), origin RPM `120 / min`, persistent SQLite UTC daily misses `500 / day`, daily total requests `2500 / day` (L1 hits flushed asynchronously in batches with zero synchronous DO overhead).
  - **Standalone API profile (`hm.amdl.dev`, keyed by Telegram user ID; key rotation preserves daily usage)**:
    - `user` (default): `20 req/s` edge QPS, `10 req/s` origin QPS, `8` concurrent, `120 / min` origin RPM, `2000 / day` origin misses (`POST /license` capped at `200 / day`, other endpoints share the miss pool), `10000 / day` total requests.
    - `sponsor` (active linked Apple Music account): `6000 / day` origin misses (3x; `POST /license` `600 / day`, 3x), `30000 / day` total requests (3x), `40 req/s` edge QPS (2x), `20 req/s` origin QPS (2x), `240 / min` origin RPM (2x), and up to `16` concurrent dynamically clamped to `min(16, max(8, floor(globalConcurrency * 0.5)))` within `globalConcurrency`.
    - `unlimited` (admin manual override in `/admin` Users tab): bypasses all per-user QPS/RPM/concurrency/daily caps while still recording usage metrics and respecting global pool safety bounds.
    - **Invalid/missing key shield**: `5 req/s` per-IP Edge limit (`invalid-key-qps`) prevents brute-force auth probing from reaching the DO.
  - **Auto-scaling global caps**: when `GLOBAL_CONCURRENCY` / `GLOBAL_PER_MINUTE` are left blank, effective caps dynamically scale from currently enabled sources (`+4 conc / +180 rpm` per native account, `+2 conc / +90 rpm` per relay bridge, respecting stricter per-source caps), clamped to `[8, 48]` and `[300, 2400]`; manual positive integers lock static values.
  - **Per-source limits**: optional per-source `maxPerMinute` and `maxConcurrency` spill over via EAFP to healthy peers.
  - Exhausted limits return `429`, `Retry-After`, and an explicit `x-relay-limit-kind`. All thresholds can be tuned live in `/admin`.

---

## Admin Console (`/admin`) & Security

- **Analytics & Control Surface**:
  - **Overview**: hero cache hit rate, L1 / L2 / Origin proportion bar, interactive `1h / 24h / 7d` SVG trend chart with hover breakdown, endpoint distribution, and top source performance cards.
  - **Unified Source Pool**: toggle/star/reset sources with **0ms optimistic updates** (single-RTT mutations returning fresh `overview` inline with sequence-guarded rollback), inline per-source rate limit editor, interactive Apple ID 2FA login, JSON import/export, and in-place device slot management.
  - **Live Endpoint Inspector**: test `/status`, `/m3u8`, `/key` (audio & `kind=mv`), `/lyrics`, `/webplayback`, `/classic`, and `POST /license` directly with optional cache bypass, region/format/media overrides, and timing/cache-status badges.
  - **Detailed Event Logs (144 h DO SQLite + Optional R2 Backup)**: captures full edge (`EDGE-HIT`, `403` origin rejects, route/method rejects, `/` redirects), DO cache (`DO-HIT`, `COALESCED`), origin/EAFP attempt chains (including per-attempt pick reason, latency, status, and Apple Catalog probe results), `429` rate limits, live probes, and admin audit actions for 144 hours (`event_logs`, recursive secret redaction including `challenge`/`license`/`key`/`iv`, cursor pagination, live 5 s polling, and JSON export via `GET /_admin/logs` / `POST /_admin/logs/clear`). When `HIRO_MANAGER_LOGS_R2_BUCKET` is configured, a DO Alarm automatically archives incremental gzipped NDJSON logs to R2 once daily (`00:05 UTC`) and before any 144 h expiry or 50,000-row forced truncation, with manual backup and archive download in `/admin`.
  - **Policy & Quotas**: live editing of output key formats, default key format, independent extension toggles (`/webplayback`, `POST /license`, `/key?kind=mv`, `/classic`), routing strategy, CORS allowlist, origin enforcement, global/per-IP quotas, and one-click `cacheEpoch` purge.
- **Fail-Closed Auth & Guardrails**:
  - Visiting the root path (`GET` / `HEAD /`) redirects (`302`, `no-store`) directly to `/admin` while preserving query parameters (such as `?lang=zh`).
  - `/admin` and `/_admin/*` are disabled (`503`) unless `ADMIN_PASSWORD` (or `ALLOW_CF_ACCESS=true`) is configured.
  - SSR auth check on `GET /admin` eliminates unauthenticated boot-time `401` noise and enables 0-RTT login transitions.
  - Browser sessions use constant-time HMAC-SHA256 verification → signed `HttpOnly; SameSite=Strict` cookie (`Secure` on HTTPS, 24 h TTL) + same-origin `Origin` / `Sec-Fetch-Site` CSRF checks on all mutations.
  - CLI automation can use `Authorization: Bearer <ADMIN_PASSWORD>`. For Cloudflare Access, protect both `/admin` and `/_admin/*` on each admin host, including any mount prefix, and set `ALLOW_CF_ACCESS=true`. The Worker requires an email from [`ctx.access.getIdentity()`](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) for Access sign-in. Request headers alone cannot authenticate an admin.
  - Strict public API allowlist (`GET` `/status`, `/m3u8`, `/key`, `/lyrics`, `/webplayback`, `/classic`, plus `POST /license` only); `/token` is always blocked (`404`) so native `mediaUserToken`s are never exposed publicly.

- **Standalone API Key Domain & Built-in Telegram Bot (Dual-Profile Mode)**:
  - A single Worker + DO can serve both the **same-origin Demo profile** (Origin allowlist, per-IP miss quotas) and **standalone API key hosts** (`PUBLIC_API_HOSTS=hm.amdl.dev`, accepting `Authorization: Bearer <key>` and `https://<key>@hm.amdl.dev` Basic auth, hiding `/admin`, and serving a minimal API landing page at `/`).
  - Both profiles maintain **independent capability switches** in `/admin` (e.g. Demo can disable `x86` and `POST /license` while `hm.amdl.dev` keeps full compatibility), with per-profile `/status` caching and shared cross-profile L1/L2 media caches.
  - Built-in `POST /_tg/webhook` (`/status`, `/newkey`, `/mykey`, `/revoke`, `/quota`, `/accounts` / `/accounts check`, `/login`, `/code`, `/cancel`, `/logout`, `/issue`): exposes online regions (splitting native full-protocol vs relay-only) and extended capabilities via `/status`, deletes `/login` & `/code` messages immediately, keeps 2FA passwords in DO memory only (abortable via `/cancel`), verifies active Apple Music subscriptions & DSID uniqueness before granting `sponsor` (3x miss quotas), preserves deterministic Apple device slots on `/logout`, auto-downgrades expired accounts, and provides prefilled GitHub issue links via `/issue`.

---

## Configuration & Deployment

Use `ADMIN_PASSWORD` for password sign-in or omit it for an Access-only deployment. Native Apple ID accounts, remote Wrapper bridges, output formats, and rate limits are managed in `/admin` and persisted in DO SQLite.

### Secrets & Environment Variables

| Name | Type | Default | Description |
| --- | --- | --- | --- |
| `ADMIN_PASSWORD` | Secret | *(optional with Access)* | Admin console password & Bearer token |
| `ALLOW_CF_ACCESS` | Text | `false` | Enable admin sign-in with a verified Cloudflare Access identity |
| `ALLOWED_ORIGINS` | Text | `https://demo.amdl.dev` | Comma-separated allowed CORS origins (editable in `/admin`) |
| `ENFORCE_ORIGIN` | Text | `true` | Require allowed browser access for Demo. Same-origin GET/HEAD can omit Origin with `Sec-Fetch-Site: same-origin`. |
| `HIRO_MANAGER_ENABLE_DEMO_SESSION` | Build env | `false` | Declare the two secrets before enabling [Demo sessions](docs/amdl-protocol.md#3-demo-sessions) in the admin console |
| `DEMO_SESSION_SECRET` / `DEMO_TURNSTILE_SECRET` | Secret | *(required for sessions)* | Independent HMAC signing secret and Turnstile Siteverify secret |
| `DEMO_SESSION_REQUIRED` / `DEMO_DPOP_REQUIRED` | Text | `false` / `false` | Require Demo sessions and, within them, signed requests. Runtime overrides take precedence. |
| `DEMO_SESSION_TTL_SECONDS` / `DEMO_SESSION_MAX_AGE_SECONDS` | Text | `3600` / `21600` | Sliding and absolute session lifetimes |
| `DO_INSTANCE_NAME` | Text | `hiro-manager` | Durable Object singleton name (leave empty for default) |
| `DO_LOCATION_HINT` | Text | *(empty / auto)* | Optional Cloudflare DO location hint (`wnam`, `enam`, `weur`, `eeur`, `apac`, `oc`, `sam`, `afr`, `me`); omitted by default so Cloudflare places the DO automatically |
| `IP_EDGE_QPS` / `IP_ORIGIN_QPS` / `IP_PER_MINUTE` / `IP_PER_DAY` / `IP_TOTAL_PER_DAY` / `IP_CONCURRENCY` | Text | `20` / `10` / `120` / `500` / `2500` / `6` | Default Demo per-IP 4D rate limits (editable in `/admin`) |
| `GLOBAL_CONCURRENCY` / `GLOBAL_PER_MINUTE` | Text | *(empty / auto)* | Leave empty for auto-scaling from enabled sources (`8–48` conc, `300–2400` RPM); set positive integers to lock manually |
| `HIRO_MANAGER_WORKER` | Build env | `hiro-manager` | Optional Worker name override in `cloudflare.config.ts` |
| `HIRO_MANAGER_DOMAIN` | Build env | *(empty)* | Optional comma-separated custom domain bindings in `cloudflare.config.ts` |
| `HIRO_MANAGER_ENABLE_TG_BOT` | Build env | `false` | Set `true` to bind `TG_BOT_TOKEN` & `TG_WEBHOOK_SECRET` secrets in `cloudflare.config.ts` |
| `TG_BOT_TOKEN` / `TG_WEBHOOK_SECRET` | Secret | *(required for TG Bot)* | Telegram Bot API token and `X-Telegram-Bot-Api-Secret-Token` webhook secret |
| `PUBLIC_API_HOSTS` | Text | *(empty / off)* | Comma-separated standalone hosts requiring API keys (e.g. `hm.amdl.dev`); hides `/admin`, serves an API landing page at `/`, and uses an independent capability profile |
| `PUBLIC_API_BASE_URL` / `TG_BOT_USERNAME` | Text | *(empty)* | Displayed in Telegram Bot help and linked from the public landing page (editable in `/admin`) |
| `PUBLIC_USER_EDGE_QPS` / `PUBLIC_USER_ORIGIN_QPS` / `PUBLIC_USER_PER_MINUTE` / `PUBLIC_USER_PER_DAY` / `PUBLIC_USER_LICENSE_PER_DAY` / `PUBLIC_USER_TOTAL_PER_DAY` / `PUBLIC_USER_CONCURRENCY` | Text | `20` / `10` / `120` / `2000` / `200` / `10000` / `8` | Default (`user`) 4D limits and daily `/license` cap for standalone API keys |
| `PUBLIC_INVALID_KEY_QPS` / `PUBLIC_SPONSOR_MULTIPLIER` / `PUBLIC_SPONSOR_RATE_MULTIPLIER` / `PUBLIC_MAX_ACCOUNTS_PER_USER` | Text | `5` / `3` / `2` / `3` | Invalid-key per-IP QPS shield, Sponsor daily multiplier (3x), rate/concurrency multiplier (2x), and linked-account cap |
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
