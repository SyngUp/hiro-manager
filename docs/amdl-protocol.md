# AMDL ↔ Remote Wrapper Integration Protocol (v1)

This specification defines three protocol extensions implemented by `hiro-manager` for AMDL Desktop, CLI, and Browser WASM clients (via `amcore-hiro-go/wrapper` and `apple-music-downloader`):

1. **Deep-Link Connect (`amdl://wrapper/connect`)** — Domain-agnostic one-click remote wrapper onboarding with one-time short-lived ticket redemption (zero hardcoded domains in AMDL).
2. **`GET /status` Limits Advertisement (`data.limits`)** — Server-declared caller concurrency & rate ceilings that AMDL hard-enforces across Desktop, CLI, and WASM (`demo.amdl.dev`).
3. **[Demo sessions](#3-demo-sessions)** — Optional Turnstile verification and signed requests for the same-origin browser wrapper.

---

## 1. Deep-Link Connect (`amdl://wrapper/connect`)

### 1.1 Custom URL Scheme

AMDL Desktop registers the custom OS URL scheme `amdl` (via MyGo `urlSchemes: ["amdl"]`, plus `App.RequestSingleInstanceLock()` and `App.OnOpenURL(...)` before `App.Run()`).

#### Ticket Mode (Recommended — used by `hiro-manager` / Telegram Bot)

```text
amdl://wrapper/connect?server=<https-url>&ticket=<opaque-ticket>
```

- `server` *(required)*: Percent-encoded canonical base URL of the remote wrapper (e.g. `https://hm.amdl.dev`).
- `ticket` *(required in ticket mode)*: Opaque single-use, short-lived redemption token (`ctk_<base64url>`, 256-bit entropy, 5-minute TTL).
- `name` *(optional)*: Display label hint only. The confirmation UI **must** prominently display `server`'s hostname as the authoritative identity.

#### Direct Mode (Optional Compatibility Fallback)

```text
amdl://wrapper/connect?server=<https-url>&token=<bearer-token>
```

Allows third-party or static wrappers without a ticket redemption endpoint to reuse the same `amdl://wrapper/connect` handler.

### 1.2 Browser Bridge Page (for Telegram & Web Links)

Because Telegram Bot API forbids custom URL schemes in Inline Keyboard buttons and `<a href>` links, `hiro-manager` exposes a zero-state browser bridge page on its public API host:

#### Reusable Direct-Token Mode (Default for Telegram Bot)

```http
GET https://<host>/connect#token=<api-key>
```

- Because `#token=<api-key>` lives in the URL fragment, the API key is **never sent to Cloudflare / Worker logs or `Referer` headers**.
- The client-side script reads `location.hash`, scrubs the address bar via `history.replaceState`, constructs `amdl://wrapper/connect?server=<origin>&token=<api-key>`, and launches AMDL Desktop.
- Works indefinitely across devices until the user runs `/revoke`.

#### One-Time Ticket Mode (Also Supported)

```http
GET https://<host>/connect/<ticket>
```

*(Also accepts `GET https://<host>/connect?ticket=<ticket>`.)*

- **MUST NOT consume or redeem the ticket** (so Telegram link previewers, mobile browsers, and reloads never burn the ticket).
- Sets `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, `X-Frame-Options: DENY`.
- Automatically triggers `amdl://wrapper/connect?server=<origin>&ticket=<ticket>` once on load (unless `?manual=1`), displays an **Open in AMDL** button, and provides fallback links to download AMDL or request a fresh link via Telegram `/mykey`.

### 1.3 One-Time Ticket Redemption Endpoint

```http
POST https://<server>/connect/redeem
Content-Type: application/json

{"ticket": "ctk_..."}
```

#### Success (`200 OK`)

```json
{
  "code": 0,
  "msg": "",
  "data": {
    "address": "https://hm.amdl.dev",
    "token": "hm_...",
    "name": "Hiro Manager Relay",
    "tier": "user",
    "limits": {
      "maxConcurrency": 8,
      "maxRequestsPerSecond": 10,
      "maxRequestsPerMinute": 1800,
      "edgeRequestsPerSecond": 60,
      "tier": "user"
    }
  }
}
```

#### Error Codes

| HTTP Status | Meaning |
| --- | --- |
| `400` | Malformed JSON or missing/invalid `ticket` format |
| `403` | Account suspended/banned |
| `410` | Ticket unknown, expired (>5 min), already redeemed, or user's API key was rotated/revoked |
| `429` | IP rate limit exceeded |

Response headers always include `Cache-Control: no-store`. Tickets are stored in memory only, burned immediately upon redemption, and invalidated if the user runs `/revoke` or is banned.

### 1.4 Mandatory Client Security Contract (AMDL Desktop)

1. **Strict `server` validation**:
   - Require `https://` scheme (allow `http://127.0.0.1` / `http://localhost` only if explicitly needed for local testing, never arbitrary `http://` hosts).
   - Reject embedded URL userinfo (`user:pass@`), non-empty query/fragment, or invalid hostnames.
2. **No network I/O before user confirmation**:
   - Upon receiving `amdl://wrapper/connect`, AMDL **must** bring the window to the front and open a confirmation dialog showing the exact `server` host (e.g. `hm.amdl.dev`), noting if it will replace an existing configured remote wrapper.
   - **Never** send `POST <server>/connect/redeem` or `GET <server>/status` until the user explicitly clicks **Confirm** (prevents drive-by SSRF from malicious web pages).
3. **Zero credential leakage on redeem**:
   - `POST <server>/connect/redeem` sends only `{"ticket": "..."}` with no cookies, no `Authorization` header, and redirects disabled (or strict same-origin).
4. **Same-origin pinning**:
   - Persist the user-confirmed `server` URL (never blindly overwrite it with a different origin from the JSON response; if `data.address` is present and not same-origin with `server`, reject or ignore `data.address` and keep `server`) alongside `data.token` (`WrapperConfig.Address = server`, `WrapperConfig.Token = token`, `WrapperConfig.Enabled = true`).
5. **Cold-start & onboarding handling**:
   - Register `App.OnOpenURL` before `App.Run()` and buffer any launch URL until the UI and embedded backend are ready, then present the confirmation flow seamlessly (including during first-run setup).

### 1.5 Browser WASM / Web Demo Handoff (`#wrapper-connect`)

To let users upgrade a hosted Web Demo (e.g. `https://demo.amdl.dev`, which defaults to the shared rate-limited `/wrapper` backend) to their personal `hm.amdl.dev` API key in one click:

```text
https://<demo-origin>/#wrapper-connect?server=<https-url>&token=<bearer-token>
```

*(Also accepts ticket-mode `&ticket=<opaque-ticket>`.)*

- **Why URL hash (`#wrapper-connect`) instead of query string**:
  1. Keeps the token/ticket out of the demo host's HTTP request logs and `Referer` headers.
  2. Preserves `location.search === ""` so returning visitors on `demo.amdl.dev` auto-enter straight into the WASM app without re-triggering the welcome wizard (zero changes needed to the `demo.amdl.dev` static host / `demo.js`).
- **Reusable Telegram Bot buttons**: Telegram Bot attaches **Open in AMDL** (`https://hm.amdl.dev/connect#token=<key>`) and **Open in Web Demo** (`https://demo.amdl.dev/#wrapper-connect?server=...&token=<key>`) side-by-side; both remain valid across devices until `/revoke`.
- **Browser WASM client behavior**:
  - On `js/wasm` startup (and `hashchange`), inspect `window.location.hash` for `#wrapper-connect?...`.
  - Immediately clear the fragment with `window.history.replaceState(null, "", location.pathname + location.search)` so refreshes do not replay it.
  - Synthesize `amdl://wrapper/connect?<query>` and feed it into the **exact same confirmation modal, `POST <server>/connect/redeem` call, and `SetRemoteWrapper(server, token)` flow** as AMDL Desktop.
  - `hm.amdl.dev` serves `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Headers: Content-Type, Authorization` on both `/connect/redeem` and all wrapper API endpoints, so browser WASM calls it directly via CORS `fetch()`.

---

## 2. `/status` Rate & Concurrency Limits Advertisement (`data.limits`)

### 2.1 Wire Format

`GET /status` adds an optional `limits` object inside `data`:

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "ready": true,
    "regions": ["cn", "jp", "us"],
    "capabilities": { "...": "..." },
    "limits": {
      "maxConcurrency": 8,
      "maxRequestsPerSecond": 10,
      "maxRequestsPerMinute": 1800,
      "edgeRequestsPerSecond": 60,
      "tier": "user"
    }
  }
}
```

#### Field Semantics

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `maxConcurrency` | `int` (`> 0`) | Optional | **Hard ceiling** on total concurrent in-flight HTTP requests from this client across all endpoints (`/m3u8`, `/key`, `/lyrics`, `/webplayback`, `/license`, `/classic`, `/status`). |
| `maxRequestsPerSecond` | `number` (`> 0`) | Optional | **Hard ceiling** on outgoing requests per second across all endpoints. For Demo, capped at `5 req/s` (matching AMDL's built-in default so casual playback/single albums feel snappy while sustained batch downloads gently brush against the `120/min` Demo cap without auto-banning). For Public TG key users, set well below the generous server rate caps (`10 req/s` user / `20 req/s` sponsor vs `1800/min` / `3600/min` server RPM) so TG key users are gated solely by daily quota. Omitted for `unlimited`. |
| `maxRequestsPerMinute` | `int` (`> 0`) | Optional | Informational / optional sustained minute budget (origin RPM). Omitted for `unlimited`. |
| `edgeRequestsPerSecond` | `number` (`> 0`) | Optional | Informational edge QPS ceiling (includes cache hits). Omitted for `unlimited`. |
| `tier` | `string` | Optional | Caller profile/tier label (`"demo"`, `"user"`, `"sponsor"`, `"unlimited"`). |

### 2.2 `hiro-manager` Default Values by Profile & Tier

| Caller | `maxConcurrency` | `maxRequestsPerSecond` | `maxRequestsPerMinute` | `edgeRequestsPerSecond` |
| --- | --- | --- | --- | --- |
| Demo (`demo.amdl.dev/wrapper`) | `6` (clamped by pool global concurrency) | `5` | `120` | `20` |
| Public `user` (`hm.amdl.dev`) | `8` (clamped by pool global concurrency) | `10` | `1800` | `60` |
| Public `sponsor` (`hm.amdl.dev`) | up to `16` (`min(16, max(8, floor(global * 0.5)))`) | `20` | `3600` | `120` |
| Public `unlimited` (`hm.amdl.dev`) | `globalConcurrency` | *(omitted)* | *(omitted)* | *(omitted)* |

> **Caching note**: `hiro-manager` caches the base `/status` payload without `data.limits` in L1/L2 and injects the caller's live `data.limits` at response time (returning `Cache-Control: no-store` on public authenticated `/status`), so different tiers never bleed limits into each other while still hitting L1 cache with zero extra DO calls.

### 2.3 Client Enforcement Rules (`amcore-hiro-go/wrapper` & AMDL)

1. **Backward compatibility**: If `data.limits` is absent (legacy `wrapper-lite` / `wrapper-manager` v1), keep existing client defaults (`DefaultPlaybackLimit = 2`, `DataLimit`, configured `RateLimit`) unchanged.
2. **Hard concurrency enforcement (`maxConcurrency > 0`)**:
   - Enforce a **client-wide total in-flight concurrency semaphore** bounded by `maxConcurrency` across every remote endpoint call.
   - Adapt internal lane limits (`playbackLimit`, `dataLimit`, `manifestLimit`) dynamically to `maxConcurrency` rather than staying pinned at legacy `DefaultPlaybackLimit = 2` (for example: allow playback calls up to `maxConcurrency`, keep `manifestLimit = max(1, maxConcurrency / 2)` when `maxConcurrency >= 2` so urgent `/key` calls still retain priority permits ahead of speculative prefetches, and never exceed `maxConcurrency` in aggregate).
   - Also scale `http.Transport.MaxConnsPerHost` / `MaxIdleConnsPerHost` (or leave sufficient headroom) so HTTP connection pooling does not artificially choke a higher `maxConcurrency`.
3. **Hard RPS enforcement (`maxRequestsPerSecond > 0`)**:
   - Treat `serverMaxRPS = limits.maxRequestsPerSecond` as an **unbreakable upper bound**:
     - If user local config `MaxRequestsPerSecond <= 0`: enforce `serverMaxRPS`.
     - If user local config `MaxRequestsPerSecond > 0`: enforce `min(userRPS, serverMaxRPS)` (or let server ceiling clamp user setting; never allow local config to exceed `serverMaxRPS`).
   - Apply immediately whenever `GET /status` succeeds, and re-apply if the user changes local `MaxRequestsPerSecond` at runtime.
   - Expose effective server-enforced limits on `wrapper.Status` / AMDL `RemoteStatus` so Settings UI & Browser WASM (`demo.amdl.dev`) can transparently show active server limits (e.g. "Server limit: 8 concurrent · 10 req/s").
4. **Tier transitions**: When a user upgrades (`user` → `sponsor`) or downgrades, the next periodic `/status` refresh updates the live semaphores and RPS limiter in place without dropping caches or restarting the backend.

## 3. Demo sessions

Both enforcement switches default to off. Configure `HIRO_MANAGER_ENABLE_DEMO_SESSION=true` and the two secrets before enabling sessions. The standalone API host keeps its existing API key contract and returns `404` for `/_session`.

When the Demo origin check rejects a wrapper API request and a public API base URL is configured, direct HTML navigations receive a `302` to that URL. Desktop and CLI clients receive `403` with the URL in both `msg` and `publicApiUrl`. The Demo root still redirects to the admin console.

### 3.1 Mint and renew

Send `POST <mount>/_session` from an allowed origin with `Sec-Fetch-Site: same-origin`, an explicit `Origin`, and a JSON body containing `turnstileToken` and optionally `dpopJwk`. Use the Turnstile action `demo-wrapper`. The Worker [checks the token with Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) and accepts the hostname of an allowed origin. A Worker isolate permits ten mint attempts per normalized IP in a rolling minute. Observe `Retry-After` on `429`.

A successful response sets the HttpOnly cookie `amdl_demo_sess` at the mount path and returns `{ ok, expiresAt, maxExpiresAt, refreshAfterMs, dpopBound, dpopRequired }`. Omitting `dpopJwk` or sending `null` creates an unbound session (`dpopBound: false`). Expiry timestamps are Unix milliseconds. The refresh delay is relative to issuance. Use same-origin credentials on all requests. The session follows the exact IPv4 address or IPv6 /48 and origin across browser and WASM User-Agent changes. A successful wrapper request in the last third of the TTL can renew the cookie, including on a shared cache hit. Renewal keeps the original absolute deadline. Defaults are one hour sliding and six hours absolute.

### 3.2 Signed requests

Generate an ECDSA P-256 pair with WebCrypto and keep the private key non-extractable. Supply only the public EC JWK at mint time. The Worker stores the public coordinates and [RFC 7638 thumbprint](https://www.rfc-editor.org/rfc/rfc7638.html#section-3.2) inside the signed session. Use a fresh URL-safe nonce such as a UUID per request and sign the following UTF-8 string with ECDSA/SHA-256, without a trailing newline.

```text
v1
<METHOD_UPPER>
<url.pathname><url.search>
<tsSec>
<nonce>
```

The separators above are literal LF bytes. Include the mount prefix, original query order and percent encoding. Send `X-Demo-Proof: v1.<tsSec>.<nonce>.<signature>` with Unix seconds and unpadded base64url of the raw 64-byte signature. The accepted clock difference is at most 60 seconds. Replay detection is bounded and local to a Worker isolate.

When session enforcement is active, `demoDpopRequired=false` records `dpopState` as `valid`, `missing` or `invalid` in request logs and Analytics Engine blob 14. Enable enforcement after clients support key binding. For a `401` with `X-Demo-Auth: dpop-clock-skew`, use `X-Server-Time` (Unix seconds) to correct the timestamp and sign a fresh proof. For `X-Demo-Auth: refresh`, obtain a fresh challenge and session. Limit retries to avoid refresh loops.

### 3.3 Administration

Authenticated `POST <mount>/_admin/config` accepts `demoSessionRequired` and `demoDpopRequired`. Send `null` to restore an environment default. The daily Demo defaults apply when no explicit IP quota is stored. Existing overrides remain in effect.

Authenticated `POST <mount>/_admin/demo-sessions/revoke` increments `demoSessionEpoch` and records an audit event. The handling isolate discards its metadata immediately. Other isolates refresh within the existing ten-second metadata TTL. A policy refresh failure returns `503` for Demo APIs until metadata is available again.
