# Hiro Manager

[English](README.md) | **简体中文**

基于原生 TypeScript 的 Cloudflare Worker + 可配置 SQLite Durable Object（`HiroManager`）Apple Music Wrapper 调度与管理控制台 —— 将原生 `amcore-hiro-ts` Apple ID 账号、远程 Wrapper / Wrapper Lite 桥接、**EAFP 负载均衡**、**单源独立限流**、**两级缓存**、**SQLite 时序监控**以及解耦的 `aes128cbc` / `x86_64` 白盒密钥输出统一收口到单一边缘端点。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/console-dark-zh.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/console-light-zh.png">
  <img alt="Hiro Manager 控制台总览" src="docs/assets/console-dark-zh.png" width="100%">
</picture>

## 核心特性

- **单 Worker + 可配置 SQLite Durable Object**：无需额外 KV、R2 或外部 VPS；Durable Object 实例名称（`DO_INSTANCE_NAME`）与区域提示（`DO_LOCATION_HINT`）均可按需配置，默认由 Cloudflare 自动分配。
- **统一账号源池**：在同一个 DO SQLite 源池中自由混编任意数量的原生 `amcore-hiro-ts` Apple ID 账号与远程 Wrapper / Wrapper Lite 桥接。
- **EAFP 负载均衡与单源独立限流**：无前置预检直接派发，按被动健康层级与最低并发动态调度，支持指数退避冷却与自动恢复、跨区同辈 `404` 盲试熔断，以及按每个源独立配置每分钟/并发限流并在触顶时通过 EAFP 自动溢出至健康源。
- **输入 × 输出解耦密钥管线**：原生与远程桥接响应统一归一校验为 ~115 B `aes128cbc` 载荷，并可在约 0.12 ms 内通过纯 TS GF(2) 重编码实时合成 `x86_64` 白盒模板。
- **两级缓存与实时流量监控**：各边缘 PoP L1 Edge 缓存 + DO SQLite L2 缓存，支持 `cacheEpoch` 秒级全网失效、批量上报 L1 `EDGE-HIT`（零额外回源延迟）以及 `1h / 24h / 7d` 命中率与主力源性能面板。
- **现代双语 `/admin` 控制台**：深浅自适应 Material 3 Expressive 视觉体系，内置**中英文双语切换**、底部悬浮胶囊导航、SSR 0-RTT 登录、0ms 乐观更新、原位设备槽位与单源限流编辑，以及在线接口自测台。

---

## 公网 API 端点契约

Hiro Manager 的**基础接口面 100% 对齐 `wrapper-lite` / `native-lite`**（`/status`、`/m3u8`、`/key`、`/lyrics`、`/webplayback`、`POST /license`），现有下载器与浏览器扩展无需改造即可直接接入；在此之上，**所有原生 Hiro 可选扩展**（`?format=aes128cbc`、`?kind=mv`、`GET /classic` 以及 `/webplayback` 附带元数据）均通过 `GET /status` 的 `data.capabilities` 动态协商，旧客户端零感知、零破坏。

### 通用响应信封、路由参数与调试头

- **统一 JSON 信封**：
  - 成功：`HTTP 200` `{ "code": 0, "msg": "SUCCESS", "data": ... }`
  - 错误：`HTTP 4xx/5xx` `{ "code": <状态码>, "msg": "<原因>" }`
- **通用可选查询覆盖参数**（除 `/status` 外全部数据端点均支持）：
  - `region=<cc>`：商店地区提示（ISO-2/3，如 `jp`、`us`）。在 EAFP `round-robin` 模式下，无状态播放端点（`/m3u8`、`/key`、`/webplayback`、`/license`、`/classic`）会在主区与未熔断同辈源间直接均衡并在同辈 `404` 时立即跳回主区源；未显式传 `language` 的 `/lyrics` 以及 `failover` 模式严格优先命中对应地区。
  - `instance=<id>`：将单次请求定向固定到指定的原生账号或远程桥接 ID。
- **响应诊断头**：
  - `x-relay-cache`：`EDGE-HIT` | `DO-HIT` | `COALESCED` | `MISS`
  - `x-relay-source`：`native:<id>` | `relay:<id>` | `pool`
  - `x-relay-key-format`：`aes128cbc` | `x86`（仅 `/key`）
  - `x-relay-attempts` / `x-relay-failover`：本次 EAFP 尝试次数，以及发生故障转移救援时的 `1` 标记。
- **公网访问与方法护栏**：
  - 读接口仅允许 `GET`、`HEAD`、`OPTIONS`；**公网 `POST` 仅放行 `/license`**（向其他公网路径发 `POST` 直接返回 `405`）。
  - `/token` 永久拦截（`404`），杜绝原生 `mediaUserToken` 外泄。

### 1. `GET /status` — 源池状态与能力协商

聚合当前源池中所有已启用源的状态，并结合**控制台能力开关**与**源池实际能力并集**动态输出 `capabilities`：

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

| `capabilities` 字段 | 类型 | 含义与动态生效条件 |
| --- | --- | --- |
| `key` | `boolean` | 恒为 `true`（支持音频 FairPlay `/key`） |
| `keyFormats` | `("aes128cbc" \| "x86")[]` | `/admin` 中当前启用的密钥输出格式 |
| `webPlayback` | `boolean` | `/admin` 开关开启 **且** 至少有 1 个启用源 |
| `license` | `boolean` | `/admin` 开关开启 **且** 至少有 1 个启用源 |
| `licenseDrmTypes` | `("wv" \| "pr")[]` | `license` 为 `true` 时为 `["wv", "pr"]`，否则为 `[]` |
| `mvFairPlayKey` | `boolean` | `/admin` 开关开启、`aes128cbc` 开启 **且** 至少有 1 个启用**原生源** |
| `classic` | `boolean` | `/admin` 开关开启 **且** 至少有 1 个启用**原生源** |

> 旧客户端自动忽略未知字段；当源池仅启用老旧远程 `relay` 桥接而无原生账号时，`mvFairPlayKey` 与 `classic` 自动通告为 `false`。

### 2. `GET /m3u8` — 增强 HLS 主清单

- **查询参数**：`adamId`（必填，1–20 位数字），可选 `region`、`instance`。
- **响应（`200`）**：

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

- **路由与缓存**：原生源 + 远程桥接混池 EAFP；L1 `6 h` / L2 `24 h` / 浏览器 `30 min`；多区池首次 `404` 触发 Apple Catalog 地区探测。

### 3. `GET /key` — FairPlay 内容密钥（音频 + 可选 MV 扩展）

#### 3a. 音频 FairPlay 密钥（默认 / `kind=audio`）

- **查询参数**：
  - `adamId`（必填，1–20 位数字；仅全局预热 URI `skd://itunes.apple.com/P000000000/s1/e1` 允许传 `0`）
  - `uri`（必填，必须以 `skd://` 开头，长度 ≤ `256`）
  - `format`（可选：`aes128cbc` 或 `x86` / `x86_64` / `amd64`；省略时按配置的默认输出格式返回）
  - `kind`（可选：省略或 `audio`）
- **响应（`200`，`format=aes128cbc`）**：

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

> `key` / `iv` 为 16 字节**无填充 Base64**（各 22 字符，沿用 `amcore-hiro-go` / `wrapper-lite` 紧凑载荷契约，不是 32 位十六进制）。

- **响应（`200`，`format=x86`）**：基于校验通过的紧凑密钥在 ~0.12 ms 内实时合成 `{ "ctx", "state", "rcx", "rax", "rdx", "r9", "rbp" }` 白盒模板。

#### 3b. MV FairPlay 密钥扩展（`kind=mv`，能力标记：`mvFairPlayKey`）

面向无外部 `.prd`/`.wvd` CDM 的纯远程客户端，通过原生 Hiro 账号直接解包增强 HLS 音乐视频的 FairPlay 密钥——统一兼容视频轨 **ExtendedCK**（448 B 密钥调度派生）与音轨标准 **EncryptedCK**，直接输出与音频完全同构的 ~115 B `aes128cbc` 紧凑载荷（`key` / `iv` 同为 16 字节无填充 Base64，各 22 字符）。

- **查询参数**：
  - `adamId`（必填，1–20 位非零数字）
  - `uri`（必填，必须以 `skd://` 开头，长度 ≤ `512`）
  - `kind=mv`（必填）
  - `format`（可选；若传入则仅允许 `aes128cbc`，传 `x86` 直接返回 `400`）
  - `keyServer`（可选 HTTPS URL；严格校验 Apple 官方 FairPlay 许可域名与路径白名单，非法直接 `400` 防 SSRF；省略时默认走 Apple `acquireWebPlaybackLicense`）
  - `keyCert`（可选 HTTPS URL；严格校验 Apple 官方证书域名 `apple.com` / `mzstatic.com` / `applemusic.com`，非法直接 `400`；省略时默认走内置 FPS 证书链）
- **路由与缓存**：**仅路由至原生源**（混池中自动跳过老旧远程 `relay` 桥接，无可用原生账号返回 `503`）；缓存与音频键隔离，L1 `24 h` / L2 `30 d`。
- **画质边界**：受 Apple 服务端硬件信任根策略（`HDCP TYPE-1`）约束，免 CDM 的 FairPlay MV 扩展最高覆盖 **1080p**；4K MV 需由客户端使用本地 PlayReady `.prd` 走 `POST /license`。

### 4. `GET /lyrics` — 时间轴 TTML 歌词

- **查询参数**：
  - `adamId`（必填，1–20 位数字）
  - `language`（可选 BCP-47 语言标签，如 `ja-JP`、`en-US`）
  - `script`（可选音译文字标签，如 `en-Latn`）
  - `syllable`（可选：`1`/`true` 默认逐字歌词；`0`/`false` 逐行歌词）
- **响应（`200`）**：`{ "code": 0, "msg": "SUCCESS", "data": { "lyrics": "<tt ...>...</tt>" } }`
- **路由与缓存**：原生源 + 远程桥接混池；`200` 缓存 L1 `24 h` / L2 `7 d`，`404` 负缓存 `1 h`。

### 5. `GET /webplayback` — WebPlayback 播放清单（能力标记：`webPlayback`）

完全兼容 `wrapper-lite` / `native-lite` 与 `amdl-extension`。调用 Apple `webPlayback` 接口，优先提取 `hls-playlist-url`（MV 增强 HLS 主清单），无值时自动回退遗留 Widevine AAC-LC（`28:ctrp256`）。

- **查询参数**：`adamId`（必填，1–20 位非零数字），可选 `region`、`instance`。
- **响应（`200`）**：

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

- `keyServerUrl` 与 `keyCertUrl` 为可选附加字段，仅 Apple 返回时附带（只读 `m3u8` 的旧客户端完全无感）。
- **路由与缓存**：原生源 + 远程桥接混池 EAFP（**不占用**远程桥接的 playback 互斥锁）；L1 `6 h` / L2 `24 h` / 浏览器 `30 min`。

### 6. `POST /license` — Widevine / PlayReady DRM 许可交换（能力标记：`license`）

完全兼容 `wrapper-lite` / `native-lite`、`amdl-extension` 以及远程 PlayReady（含 4K）/ Widevine MV 管线。使用源池账号的 `mediaUserToken` 将客户端 CDM 生成的挑战透传至 Apple `acquireWebPlaybackLicense`。

- **方法与体上限**：**仅限 `POST`**（`GET` 返回 `405`）；`Content-Type: application/json`；请求体上限 **`64 KiB`**（超限返回 `413`）。
- **可选查询参数**：`region`、`instance`。
- **请求体**：

```json
{
  "adamId": "1440857781",
  "challenge": "<Base64 编码的 DRM challenge，解码后 <= 32 KiB>",
  "uri": "data:text/plain;base64,...",
  "drm-type": "pr"
}
```

| 字段 | 必填 | 校验规则 |
| --- | --- | --- |
| `adamId` | 是 | 1–20 位非零数字 |
| `challenge` | 是 | 合法 Base64，解码长度 `1 .. 32768` 字节 |
| `uri` | 是 | 非空字符串，长度 ≤ `2048`（支持承载 PSSH / WRMHeader 的 `data:` URI） |
| `drm-type` | 否 | `"wv"`（`com.widevine.alpha`，默认）或 `"pr"`（`com.microsoft.playready`）；其他值返回 `400` |

- **响应（`200`）**：

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "adamId": "1440857781",
    "license": "<Base64 编码的 DRM 许可>",
    "renew": 0
  }
}
```

- **路由、缓存与脱敏**：
  - **严格不缓存**（`Cache-Control: no-store`，绕过 L1、L2 与 Single-Flight 合并，因为每次 challenge 含一次性随机 nonce）。
  - 原生源 + 远程桥接混池，受单 IP / 全局 / 单源限流保护。
  - 日志递归脱敏确保 `challenge` 与 `license` 原文**绝不**落入 DO SQLite `event_logs` 或 R2 归档。

### 7. `GET /classic` — Classic 非分片资产与预派生密钥（能力标记：`classic`）

暴露原生 Hiro 的 Classic `.m4p`（音频）与 `.m4v`（音乐视频）派发链路。服务端在首次调用时自动执行 628 B `subKeyBag` 冷启动引导，并在服务端离线派生好每条轨道的 AES-128 Key/IV——客户端拿到即可直接下载并解密，**无需任何 Apple 账号、`subKeyBag` 或 `sinf2` 派生逻辑**。

- **查询参数**：
  - `adamId`（必填，1–20 位非零数字）
  - `media`（可选：`all` 默认 | `audio` | `video`）
  - `includeSubtitles`（可选：`1`/`true` 默认 | `0`/`false`）
  - 可选 `region`、`instance`
- **响应（`200`）**：

```json
{
  "code": 0,
  "msg": "SUCCESS",
  "data": {
    "adamId": "1440857781",
    "title": "曲目或 MV 标题",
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
          "video": { "trackId": 1, "key": "<32位十六进制>", "iv": "<32位十六进制>" },
          "audio": { "trackId": 2, "key": "<32位十六进制>", "iv": "<32位十六进制>" },
          "subtitle": { "trackId": 3, "key": "<32位十六进制>", "iv": "<32位十六进制>" }
        }
      }
    ]
  }
}
```

- **安全与字段裁剪**：不下发原始 `sinf2` 字节与任何账号 Cookie/Token；`metadata` 仅透传轻量白名单字段（`bitRate`、`sampleRate`、`duration`、`itemName`、`artistName`、`playlistName`、`xid`、`trackNumber`、`discNumber`、`year`、`copyright`、`genre`、`genreId`、`isrc`、`explicit`、`releaseDate`）。
- **路由与缓存**：**仅路由至原生源**（自动跳过老旧远程 `relay` 桥接，无启用原生账号返回 `503`）；L1 `6 h` / L2 `24 h` / 浏览器 `30 min`；无匹配 Classic 资产返回 `404`。

### 统一 HTTP 错误语义

| 状态码 | 触发场景 |
| ---: | --- |
| `400` | 参数非法、不支持的 `drm-type`、未过白名单的 `keyServer`/`keyCert`（SSRF 拦截）、禁用的密钥格式、或 `kind=mv` 请求 `x86` |
| `401` | Demo 会话或签名无效，参见 [Demo 会话协议](docs/amdl-protocol.md#3-demo-sessions)。独立 API 入口需提供有效 API Key。 |
| `403` | 来源不在白名单、Fetch Metadata 不符合要求或 Turnstile 校验失败 |
| `404` | 曲目/资产在源池地区不可用、对应扩展端点在 `/admin` 被禁用、未知路径或被拦截的 `/token` |
| `405` | 请求方法不支持，如 `GET /license` 或 `GET /_session` |
| `413` | `POST /license` 请求体超过 `64 KiB` |
| `429` | 触发单 IP、全局或全池单源限流/并发上限（附带 `Retry-After`） |
| `502` | 上游/Apple 异常，或白盒模板 3-block 自校验 fail-closed 拒绝 |
| `503` | 源池无可用源，或调用 `/key?kind=mv` / `/classic` 时无启用的**原生账号**，或 Demo 策略、会话验证服务不可用 |
| `504` | 原生引擎或远程桥接单次尝试超时 |

---

## 架构总览

![Hiro Manager 架构图](docs/assets/architecture.svg)

---

## 统一源池、EAFP 调度与单源限流

每个**原生 Apple ID 账号**与**远程 Wrapper / Wrapper Lite 桥接**都是 DO SQLite 源池中的一等公民：

- **原生 TS 账号（`kind: "native"`）**：
  - 直接在 Durable Object 内运行 `SyngUp/amcore-hiro-ts`，状态持久化在 DO SQLite（`hiro_state` 表）。
  - 支持交互式 Apple ID 密码 + 6 位 2FA 双重认证登录（跨 2FA 步骤保留已置备设备状态且不落盘明文密码）、兼容 Hiro / `amcore-hiro-go` 的 `device.json` + `session.json` 导入/导出、在线会话与订阅校验以及设备槽位管理。
  - 普通 Apple 接口走 Workers 原生 `fetch()` 手动跟随重定向以完整保留多值 `Set-Cookie`；Apple GSA 私有 CA 接口走 `cloudflare:sockets` + `amcore-hiro-ts/net` 纯 TS TLS 1.3（内置 Apple Root CA G1/G2/G3）。
- **远程 Wrapper 桥接（`kind: "relay"`）**：
  - 可在 `/admin` 动态添加任意数量的上游 Wrapper / Wrapper Lite / Native-Lite 节点（`relay_sources` 表），支持自动拆解内嵌凭据 URL（`https://<token>@host`）、显式 Bearer Token 及保存时自动探测 `/status` 覆盖地区。
- **多源调度策略（`routingStrategy`）**：
  - **`round-robin`（EAFP 负载均衡，默认）**：遵循 **EAFP**（*Easier to Ask for Forgiveness than Permission*）原则，不做前置健康或曲库预检直接派发；结合 30 分钟正向 `adamId` 亲和缓存（同曲目紧随 `/m3u8` 的 `/key` 直达刚命中的健康源）与被动健康层级（`healthy` > `cooldown` > `degraded`）→ 当前最低在途并发 → 轮询游标排序；单次请求限制最多 `3` 次尝试与 `18 s` 总重试预算，遇 `404` / `429` / `5xx` 或超时自动切备并触发指数退避冷却与自愈；多区池 `/m3u8` 与 `/lyrics` 首次遇 `404` 时并行触发按需 Apple Catalog 探测（24h 缓存）直达有版权地区或立刻短路无歌词曲目；跨区同辈源返回 `404` 时仅挂起 60 秒盲试熔断而不扣减该源整体健康度。
  - **`failover`（主备故障转移）**：始终优先命中标记为**默认**（或匹配 `?region=`）的主源，仅主源返回 `404` 或 `5xx` 时按健康度顺延切备。
  - 单次请求覆盖：`?instance=<id>` 定向命中指定源；`?region=<cc>` 在 `/m3u8` 与 `/key` 上参与跨区 EAFP 负载均衡（同辈 `404` 立即跳回主区源），在 `/lyrics` 与 `failover` 模式下优先命中对应商店地区。
  - `GET /status` 汇总全部启用源的 `regions`、`clientCount`、`ready` 与 `capabilities.keyFormats`（仅启用单个远程桥接时透传上游状态元数据并叠加当前配置的输出能力）。
- **单源流量权重、独立限流与桥接播放互斥保护**：
  - 可在 `/admin` 为每个原生账号或远程桥接独立配置**流量权重**（`1–100`，默认 `1`，在均衡模式下驱动平滑加权轮询与按权最低并发调度，在主备模式下决定备源优先级），以及每分钟上限（`maxPerMinute`，60 秒滑动窗口）、最大并发上限（`maxConcurrency`）与可选播放并发上限（`maxPlaybackConcurrency`，留空不限），通过 `POST /_admin/sources/limits` 或 `POST /_admin/sources/weight` 实时生效。
  - 远程 `relay` 桥接在未显式放开并发时默认启用单播放槽（同时仅放行 1 路 `/key` 或 `/m3u8`），贴合上游 `wrapper-lite` 内部播放互斥锁且不阻塞 `/lyrics`；繁忙时通过 EAFP 立刻溢出到健康备源（若仅剩繁忙桥接则最多短暂等待 `2 s`）。
  - 某候选源触发单源上限时，EAFP 调度自动跳过该源并将流量溢出至其他健康源；仅当全部可用候选源均达上限时才返回 `429` 与 `Retry-After`。

---

## 输入 × 输出解耦密钥管线

输入源类型与对外输出密钥格式完全解耦：

1. **入口统一归一校验**：
   - **原生账号**直接解包 FairPlay CKC 得到 16 字节 AES-128 Key + 16 字节 IV。
   - **远程桥接**返回的白盒模板（或紧凑密钥）均经 `amcore-hiro-ts/fairplay` 提取并进行 3-block AES-CBC 自校验（校验失败即 fail-closed 返回 `502`，绝不透传损坏模板）。
   - 两条路径在入缓存前统一生成完全一致的 ~115 B `aes128cbc` 标准 JSON 载荷。
2. **独立输出能力开关**：
   - **`aes128cbc`**（~115 B）：`{ "arch": "aes128cbc", "key": "...", "iv": "..." }`，供 AMDL 及现代硬件解密客户端使用。
   - **`x86`**（~55 KB）：通过纯 TS GF(2) 重编码与预计算 4 KB K10 逆表，基于固定合成参考模板在 **~0.12 ms** 内实时合成 Temari / Wrapper Lite `x86_64` 白盒模板（仓库内不包含任何真实账号或媒体数据）。
   - 可单开任意一种或**同时开启两种**：
     - `/status` 动态通告 `capabilities.keyFormats`（`["aes128cbc"]`、`["x86"]` 或 `["aes128cbc", "x86"]`）。
     - 显式传入 `?format=aes128cbc` 或 `?format=x86`（别名 `x86_64`）时按已开启开关严格校验（未开启返回 `400`）。
     - 双开且请求省略 `?format=` 时，按可配置的**默认输出格式**返回（默认 `x86` 以无缝兼容旧版 `AM-hook` / Temari，现代 `amdl` 会读取 `/status` 主动请求 `?format=aes128cbc`）。

---

## 两级缓存、时序监控与回源配额

### 1. L1 边缘缓存（`caches.default`）

- 运行在离客户端最近的 Cloudflare Edge PoP，命中后直接返回，不触达 Durable Object。
- 缓存键隔离 `cacheEpoch`（`__e`）、最终输出格式（`__fmt`）及请求隔离参数（`region`、`instance`、`language`、`script`、`syllable`），避免格式或地区串数据，同时两种格式均可实现零 DO 开销的 `EDGE-HIT`。
- Worker Isolate 内维护带代次保护的 10 秒元数据缓存（`{ cacheEpoch, allowedOrigins, enforceOrigin, output }`），任何管理台写操作都会立刻失效该缓存。

### 2. L2 Durable Object 缓存（内存 LRU + DO SQLite）

- 由小对象常驻内存 LRU（最多 `16,384` 条 / `12 MiB`，跳过 `> 2 KiB` 大响应以保热 Key 与清单常驻）叠加 DO SQLite 分桶 `relay_cache` 表（`key` 100 万、`media` 30 万、`large` 20 万、`other` 1 万，`1.5 GiB` 总字节护栏，`> 2 KiB` 正文自动 gzip 压缩存储，6 小时懒更新 `touched_at`，自动清理过期与旧版本僵尸行）构成；源池、账号与能力开关变动仅递增 `statusEpoch`（只刷新 `/status`），不误杀已缓存的 `/key`（L2 365 天 / L1 30 天）、`/m3u8` & `/webplayback`（L2 14 天 / L1 72 小时）与 `/lyrics`（L2 30 天 / L1 7 天）媒体缓存。
- **紧凑规范存储**：`/key` 在 L2 中**永远只存 ~115 B `aes128cbc` 载荷**（体积较存储 55 KB 白盒模板缩小约 500 倍）。冷 PoP 收到 `x86` 请求时直接命中 `DO-HIT` 并在 ~0.12 ms 内实时合成 —— **一次上游/原生回源即可同时服务 `aes128cbc` 与 `x86` 两类客户端**。
- 冷 PoP 穿透或 DO 重启命中 `DO-HIT` 时**不消耗任何回源配额**，并按剩余 L2 TTL（`x-relay-l2-remaining`）回填当前 PoP 的 L1 缓存。

### 3. 缓存 TTL 矩阵

| 端点 | L1 边缘 TTL | L2 DO SQLite TTL | 浏览器 `max-age` | 说明 |
| --- | ---: | ---: | ---: | --- |
| `GET /status` | 60 s | 60 s | 30 s | 免计回源配额；动态通告 `capabilities` |
| `GET /m3u8` | 6 h | 24 h | 30 min | 按 `region` / `instance` 隔离 |
| `GET /webplayback` | 6 h | 24 h | 30 min | 按 `region` / `instance` 隔离 |
| `GET /classic` | 6 h | 24 h | 30 min | 仅原生源；按 `media`、`includeSubtitles`、`region` / `instance` 隔离 |
| `GET /lyrics`（`200`） | 24 h | 7 d | 6 h | 按 `region`、`language`、`script`、`syllable` 隔离 |
| `GET /lyrics`（`404`） | 1 h | 1 h | 1 h | 负缓存避免重复穿透 |
| `GET /key`（音频 / `kind=mv`） | 24 h | 30 d | 6 h | L2 仅存 ~115 B；音频按请求格式渲染，`kind=mv` 为原生 `aes128cbc` |
| `GET /key`（预热 `adamId=0`） | 7 d | 30 d | 24 h | 免计回源配额 |
| `POST /license` | — | — | `no-store` | 严格不缓存、不合并；请求体上限 `64 KiB` |

### 4. 全网缓存失效（`cacheEpoch`）

- 切换输出格式、增删/启停账号源、切换默认源或在 `/admin` 点击**清空缓存并递增代次**时，清理 L2（清空操作）并递增 `cacheEpoch`。
- L1（`__e=<epoch>`）与 L2（`e<epoch>:<key>`）键名均包含 `cacheEpoch`，无需配置 Zone Cache Purge API Token，全网 PoP 会在 ≤10 s 内（当前 PoP 立即）自动绕过旧缓存。

### 5. SQLite 时序流量监控

- 在 DO SQLite 中记录 `EDGE-HIT`、`DO-HIT`、`ORIGIN-OK`、`ORIGIN-ERR` 与 `RATE-LIMITED` 时序分桶（`metrics_buckets`，24 小时内分钟级 + 7 天小时级聚合）以及各源调用量、延迟与故障救援统计（`source_metrics`）。
- L1 `EDGE-HIT` 在 Worker 内存中轻量缓冲，按阈值、周期或管理台刷新时通过 `ctx.waitUntil` 批量刷入 DO，保证边缘命中路径零额外延迟。
- 管理台通过 `GET /_admin/metrics?range=1h|24h|7d` 拉取趋势与分布数据。

### 6. 请求合并（Single-Flight）、四维限流与全局自动弹性

- **Single-Flight**：同一规范资源的并发回源自动合并为单次上游/原生请求，搭便车的并发请求**不消耗**回源配额。
- **Edge + DO 双层四维限流**：
  - **Demo 入口（同源免 Key，按 IPv4 / IPv6 `/48` 归户）**：Edge 全量 QPS `20 req/s`（含 L1/L2 与 `/status`）、DO 回源 QPS `10 req/s`、并发 `6`（排队上限 `8`）、分钟回源 `120 / min`、每日回源 `500 / day`（SQLite UTC 日桶持久化）、每日总请求 `2500 / day`（L1 命中异步批量上报，不增加同步 DO 开销）。
  - **独立 API 入口（`hm.amdl.dev`，按 TG 用户 ID 归户，换 Key 不重置当日配额）**：
    - `user`（默认组）：全量 QPS `20 req/s`、回源 QPS `10 req/s`、并发 `8`、分钟回源 `120 / min`、每日回源 `2000 / day`（`POST /license` 独立上限 `200 / day`，其他端点共享回源池）、每日总请求 `10000 / day`。
    - `sponsor`（贡献有效订阅账号）：每日回源 `6000 / day`（3x，`POST /license` `600 / day` 3x）、每日总请求 `30000 / day`（3x）、全量 QPS `40 req/s`（2x）、回源 QPS `20 req/s`（2x）、分钟回源 `240 / min`（2x）、并发最高 `16`（按 `min(16, max(8, floor(globalConcurrency * 0.5)))` 且不超过全局并发动态钳制）。
    - `unlimited`（管理员在 `/admin` 用户页手动指定）：豁免全部单用户 QPS / RPM / 并发 / 日配额限制，同时保留用量统计与全局池安全兜底。
    - **无效/缺失 Key 边缘防撞**：按 IP 施加 `5 req/s` QPS 限流（`invalid-key-qps`），防撞库打穿鉴权。
  - **全局自动弹性拓展**：未手动锁定 `GLOBAL_CONCURRENCY` / `GLOBAL_PER_MINUTE` 时，按当前已启用源实时计算：每个原生账号贡献 `+4` 并发 / `+180/min`（有单源上限取较小值），每个中继桥接贡献 `+2` 并发 / `+90/min`，结果分别钳在 `[8, 48]` 与 `[300, 2400]`；源增删、启停或贡献号失效时即时同步。
  - **单源限流**：可选每源独立的 `maxPerMinute` 与 `maxConcurrency`，触顶时经 EAFP 自动溢出至健康备源。
  - 所有超限均返回 `429`、`Retry-After` 与精确 `x-relay-limit-kind`，阈值均可在 `/admin` 实时调整。

---

## 管理控制台（`/admin`）与安全机制

- **控制台能力**：
  - **总览**：缓存综合命中率、L1 / L2 / 回源比例标尺、`1h / 24h / 7d` 交互式 SVG 趋势图、端点分布与主力源性能卡片。
  - **统一账号源池**：启停/设默认/重置冷却均采用 **0ms 乐观更新**（单 RTT 写接口直接带回最新 `overview` 并以序列号保护回滚基准），支持原位单源限流编辑、Apple ID 2FA 登录、凭证 JSON 导入导出与设备槽位管理。
  - **在线接口自测**：支持对 `/status`、`/m3u8`、`/key`（音频与 `kind=mv`）、`/lyrics`、`/webplayback`、`/classic` 与 `POST /license` 进行实时探测，可选跳过缓存、指定目标源/地区/格式/媒体类型并查看缓存状态与耗时；输出能力页同时提供 `aes128cbc`、`x86` 及 4 项扩展端点的独立热开关。
  - **详细事件日志（144 小时 DO SQLite + 可选 R2 归档备份）**：完整记录边缘事件（`EDGE-HIT`、`403` Origin 拦截、路由/方法拒绝、根路径跳转）、DO 缓存（`DO-HIT`、`COALESCED`）、回源与 EAFP 每次尝试链（含选中原因、延迟、状态与 Apple 曲库探测结果）、`429` 限流、在线自测与管理操作审计（`event_logs` 表，默认保留 144 小时，内置密钥/`challenge`/`license` 字段递归脱敏、多维筛选、游标分页、5 秒实时刷新与 JSON 导出，接口 `GET /_admin/logs` / `POST /_admin/logs/clear`）。配置 `HIRO_MANAGER_LOGS_R2_BUCKET` 后自动开启可选 R2 备份，通过 DO Alarm 每天 `00:05 UTC` 及 144 小时过期/50,000 条硬上限截断前无损增量上传 `.ndjson.gz` 归档，并支持在控制台手动备份与下载历史归档。
  - **中英文双语（i18n）**：自动跟随浏览器语言，支持顶栏一键切换 `EN / 中文`（持久化至 `localStorage`）以及 `?lang=en|zh` 直达参数。
- **安全护栏（Fail-Closed）**：
  - 访问根路径（`GET` / `HEAD /`）自动返回 `302`（`no-store`）重定向至 `/admin` 并保留查询参数（如 `?lang=zh`）。
  - 未配置 `ADMIN_PASSWORD`（且未启用 `ALLOW_CF_ACCESS=true`）时，`/admin` 与 `/_admin/*` 默认返回 `503` 关闭写入口。
  - `GET /admin` 服务端直判登录态，未登录时不触发无意义的 `401` 控制台报错，登录切换零额外往返。
  - 浏览器会话采用 WebCrypto HMAC-SHA256 常量时间校验 → 签名 `HttpOnly; SameSite=Strict` Cookie（HTTPS 下自动带 `Secure`，24 小时有效），所有写接口强制校验同源 `Origin` / `Sec-Fetch-Site` 防 CSRF。
  - 自动化/CLI 可使用 `Authorization: Bearer <ADMIN_PASSWORD>`。使用 Cloudflare Access 时，需在每个管理域名上同时保护 `/admin` 与 `/_admin/*`（含挂载前缀），并开启 `ALLOW_CF_ACCESS=true`。Worker 通过 [`ctx.access.getIdentity()`](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) 获取已验证邮箱，仅提供身份请求头无法登录。
  - 公网接口严格白名单（`GET` `/status`、`/m3u8`、`/key`、`/lyrics`、`/webplayback`、`/classic` 及仅限 `/license` 的 `POST`）；`/token` 永久拦截（`404`），杜绝原生 `mediaUserToken` 外泄。

- **独立域名 API Key 与内置 Telegram Bot（双入口模式）**：
  - 单 Worker + 单 DO 可同时服务 **Demo 同源入口**（如 `demo.amdl.dev/wrapper/*`，Origin/同源免 Key + 按 IP 限流）与 **独立公开 API 入口**（通过 `PUBLIC_API_HOSTS=hm.amdl.dev` 启用，强制 `Authorization: Bearer <key>` 或 `https://<key>@hm.amdl.dev` Basic 认证，隐藏 `/admin` 并在 `/` 展示精简 API 指引）。
  - 两个入口在 `/admin` 拥有**完全独立的能力开关**（例如 Demo 仅开 `aes128cbc`、关 `x86` 与 `POST /license`，独立域默认全开），`/status` 缓存按入口隔离，媒体内容缓存全站跨入口共享。
  - 内置 `POST /_tg/webhook`（支持 `/status`、`/newkey`、`/mykey`、`/revoke`、`/quota`、`/accounts` / `/accounts check`、`/login`、`/code`、`/cancel`、`/logout`、`/issue`）：`/status` 展示在线地区（区分原生全协议区与中继区）与拓展协议能力；私聊 `/login`、`/code` 立即撤回消息，2FA 状态仅存 DO 内存不落盘且可随时 `/cancel` 中止，入池前强制校验有效 Apple Music 订阅与 DSID 唯一性并升级 `sponsor`（默认 `3x` 回源配额）；`/logout` 仅解绑本人账号且保留确定性 Apple 设备槽位，会话/订阅失效自动降回 1x；`/issue` 一键生成预填 GitHub 反馈链接并自动脱敏。

---

## 配置与部署

使用密码登录时配置 `ADMIN_PASSWORD`，仅使用 Cloudflare Access 时可省略。原生 Apple ID 账号、远程桥接、输出格式与限流策略均在 `/admin` 中动态管理并持久化到 DO SQLite。

### Secrets 与环境变量

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `ADMIN_PASSWORD` | Secret | *（启用 Access 时可选）* | 控制台登录密码与 Bearer Token |
| `ALLOW_CF_ACCESS` | Text | `false` | 允许通过 Cloudflare Access 已验证身份登录管理后台 |
| `ALLOWED_ORIGINS` | Text | `https://demo.amdl.dev` | 逗号分隔的 CORS 白名单（可在 `/admin` 修改） |
| `ENFORCE_ORIGIN` | Text | `true` | Demo 要求浏览器来源符合白名单。同源 GET/HEAD 带 `Sec-Fetch-Site: same-origin` 时可省略 Origin。 |
| `HIRO_MANAGER_ENABLE_DEMO_SESSION` | 构建变量 | `false` | 在后台开启 [Demo 会话](docs/amdl-protocol.md#3-demo-sessions) 前，设为 `true` 以声明两个密钥绑定 |
| `DEMO_SESSION_SECRET` / `DEMO_TURNSTILE_SECRET` | Secret | *（启用会话时必填）* | 独立的 HMAC 签名密钥和 Turnstile Siteverify 密钥 |
| `DEMO_SESSION_REQUIRED` / `DEMO_DPOP_REQUIRED` | Text | `false` / `false` | 强制 Demo 会话、强制会话内的请求签名。后台覆盖值优先。 |
| `DEMO_SESSION_TTL_SECONDS` / `DEMO_SESSION_MAX_AGE_SECONDS` | Text | `3600` / `21600` | 会话滚动有效期和绝对有效期 |
| `DO_INSTANCE_NAME` | Text | `hiro-manager` | Durable Object 单例名称（留空使用默认值） |
| `DO_LOCATION_HINT` | Text | *（留空 / 自动）* | 可选 DO 区域提示（`wnam`、`enam`、`weur`、`eeur`、`apac`、`oc`、`sam`、`afr`、`me`）；默认留空由 Cloudflare 自动就近分配 |
| `IP_EDGE_QPS` / `IP_ORIGIN_QPS` / `IP_PER_MINUTE` / `IP_PER_DAY` / `IP_TOTAL_PER_DAY` / `IP_CONCURRENCY` | Text | `20` / `10` / `120` / `500` / `2500` / `6` | Demo 单 IP 四维限流默认值（可在 `/admin` 热调） |
| `GLOBAL_CONCURRENCY` / `GLOBAL_PER_MINUTE` | Text | *（留空 / 自动）* | 留空按启用源自动弹性拓展（并发 `8–48`、RPM `300–2400`）；填入正整数则手动锁定 |
| `HIRO_MANAGER_WORKER` | 构建变量 | `hiro-manager` | `cloudflare.config.ts` 中的可选 Worker 名称覆盖 |
| `HIRO_MANAGER_DOMAIN` | 构建变量 | *（留空）* | `cloudflare.config.ts` 中的可选自定义域名绑定（支持逗号分隔多域名） |
| `HIRO_MANAGER_ENABLE_TG_BOT` | 构建变量 | `false` | 设为 `true` 时在 `cloudflare.config.ts` 声明 `TG_BOT_TOKEN` 与 `TG_WEBHOOK_SECRET` Secrets |
| `TG_BOT_TOKEN` / `TG_WEBHOOK_SECRET` | Secret | *（启用 TG Bot 必填）* | Telegram Bot API Token 与 `X-Telegram-Bot-Api-Secret-Token` Webhook 验签密钥 |
| `PUBLIC_API_HOSTS` | Text | *（留空 / 关闭）* | 逗号分隔的独立 API Key 鉴权域名（如 `hm.amdl.dev`）；隐藏 `/admin`、根路径返回 API 说明，并与 Demo 入口拥有独立能力开关 |
| `PUBLIC_API_BASE_URL` / `TG_BOT_USERNAME` | Text | *（留空）* | 用于 TG Bot 帮助文案与独立域首页引导链接（可在 `/admin` 实时编辑） |
| `PUBLIC_USER_EDGE_QPS` / `PUBLIC_USER_ORIGIN_QPS` / `PUBLIC_USER_PER_MINUTE` / `PUBLIC_USER_PER_DAY` / `PUBLIC_USER_LICENSE_PER_DAY` / `PUBLIC_USER_TOTAL_PER_DAY` / `PUBLIC_USER_CONCURRENCY` | Text | `20` / `10` / `120` / `2000` / `200` / `10000` / `8` | 独立域默认组（`user`）四维限流与 `/license` 专项上限（可在 `/admin` 热调） |
| `PUBLIC_INVALID_KEY_QPS` / `PUBLIC_SPONSOR_MULTIPLIER` / `PUBLIC_SPONSOR_RATE_MULTIPLIER` / `PUBLIC_MAX_ACCOUNTS_PER_USER` | Text | `5` / `3` / `2` / `3` | 无效 Key 防撞 QPS、Sponsor 日配额倍率（3x）、速率/并发倍率（2x）与单人绑号上限 |
| `HIRO_MANAGER_LOGS_R2_BUCKET` | 构建变量 | *（留空 / 关闭）* | 可选 R2 存储桶名称，配置后启用每日（`00:05 UTC`）及截断前 `.ndjson.gz` 自动归档 |
| `HIRO_MANAGER_LOGS_R2_JURISDICTION` | 构建变量 | *（留空）* | 可选 R2 区域管辖参数（如 `eu`） |
| `LOG_BACKUP_PREFIX` | Text | `hiro-manager/logs` | 可选 R2 备份桶内的对象键前缀 |

> **从旧版本升级？** 早期版本曾将 Durable Object 名称写死为 `global-us-hiro-manager` 并默认固定 `wnam`。若线上已有旧实例中的账号或桥接数据，重新部署前配置 `DO_INSTANCE_NAME=global-us-hiro-manager`（可按需搭配 `DO_LOCATION_HINT=wnam`）即可直接复用原 SQLite 实例，无需迁移数据。

### 常用命令

```bash
npm run typecheck   # 严格 tsc --noEmit（erasableSyntaxOnly）
npm test            # 原生 Node TypeScript 测试套件（node:sqlite）
npm run check       # typecheck + test
npm run build       # Cloudflare Worker 打包与干跑检查
npm run deploy      # 通过 cf 部署上线
```

### 本地开发（`workerd` + SQLite DO）

```bash
echo "ADMIN_PASSWORD=dev-pass" > .dev.vars
npx cf dev -- --port 8787
# 打开 http://127.0.0.1:8787/admin 添加原生 Apple ID 账号或远程 Wrapper 桥接
```

---

## 开源协议

本项目基于 [GNU Affero General Public License v3.0 or later](LICENSE)（`AGPL-3.0-or-later`）开源。
