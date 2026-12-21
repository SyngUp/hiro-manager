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

- 由内存 LRU（最多 `512` 条）叠加 DO SQLite `relay_cache` 表（最多 `10,000` 条，自动清理过期与最久未访问条目）构成。
- **紧凑规范存储**：`/key` 在 L2 中**永远只存 ~115 B `aes128cbc` 载荷**（体积较存储 55 KB 白盒模板缩小约 500 倍）。冷 PoP 收到 `x86` 请求时直接命中 `DO-HIT` 并在 ~0.12 ms 内实时合成 —— **一次上游/原生回源即可同时服务 `aes128cbc` 与 `x86` 两类客户端**。
- 冷 PoP 穿透或 DO 重启命中 `DO-HIT` 时**不消耗任何回源配额**，并按剩余 L2 TTL（`x-relay-l2-remaining`）回填当前 PoP 的 L1 缓存。

### 3. 缓存 TTL 矩阵

| 端点 | L1 边缘 TTL | L2 DO SQLite TTL | 浏览器 `max-age` | 说明 |
| --- | ---: | ---: | ---: | --- |
| `/status` | 60 s | 60 s | 30 s | 免计回源配额 |
| `/m3u8` | 6 h | 24 h | 30 min | 按 `region` / `instance` 隔离 |
| `/lyrics`（`200`） | 24 h | 7 d | 6 h | 按 `region`、`language`、`script`、`syllable` 隔离 |
| `/lyrics`（`404`） | 1 h | 1 h | 1 h | 负缓存避免重复穿透 |
| `/key`（曲目） | 24 h | 30 d | 6 h | L2 仅存 ~115 B，按请求格式实时输出 |
| `/key`（预热 `adamId=0`） | 7 d | 30 d | 24 h | 免计回源配额 |

### 4. 全网缓存失效（`cacheEpoch`）

- 切换输出格式、增删/启停账号源、切换默认源或在 `/admin` 点击**清空缓存并递增代次**时，清理 L2（清空操作）并递增 `cacheEpoch`。
- L1（`__e=<epoch>`）与 L2（`e<epoch>:<key>`）键名均包含 `cacheEpoch`，无需配置 Zone Cache Purge API Token，全网 PoP 会在 ≤10 s 内（当前 PoP 立即）自动绕过旧缓存。

### 5. SQLite 时序流量监控

- 在 DO SQLite 中记录 `EDGE-HIT`、`DO-HIT`、`ORIGIN-OK`、`ORIGIN-ERR` 与 `RATE-LIMITED` 时序分桶（`metrics_buckets`，24 小时内分钟级 + 7 天小时级聚合）以及各源调用量、延迟与故障救援统计（`source_metrics`）。
- L1 `EDGE-HIT` 在 Worker 内存中轻量缓冲，按阈值、周期或管理台刷新时通过 `ctx.waitUntil` 批量刷入 DO，保证边缘命中路径零额外延迟。
- 管理台通过 `GET /_admin/metrics?range=1h|24h|7d` 拉取趋势与分布数据。

### 6. 请求合并（Single-Flight）与回源配额

- **Single-Flight**：同一规范资源的并发回源自动合并为单次上游/原生请求，搭便车的并发请求**不消耗** IP 或全局配额。
- **回源限流配额**（仅在实际发起未命中缓存且非豁免的上游/原生调用时扣减）：
  - **单 IP**（IPv4 精确匹配，IPv6 折叠至 `/48` 前缀）：默认 `60 次/分`、`1000 次/天`、`4` 并发（最多 `8` 排队）。
  - **全局**：默认 `12` 并发（最多 `64` 排队）、`600 次/分`，按端点收紧单次超时（`/key`、`/m3u8` 为 `10 s`，`/lyrics`、`/status` 为 `12 s`，总重试预算 `18 s`），超时后保留 `15 s` 冷却占位防雪崩。
  - **单源**：可选每源独立的 `maxPerMinute` 与 `maxConcurrency`，在 EAFP 派发阶段自动评估与溢出。
  - 超限时返回 `429` 与 `Retry-After`，全部阈值均可在 `/admin` 实时调整。

---

## 管理控制台（`/admin`）与安全机制

- **控制台能力**：
  - **总览**：缓存综合命中率、L1 / L2 / 回源比例标尺、`1h / 24h / 7d` 交互式 SVG 趋势图、端点分布与主力源性能卡片。
  - **统一账号源池**：启停/设默认/重置冷却均采用 **0ms 乐观更新**（单 RTT 写接口直接带回最新 `overview` 并以序列号保护回滚基准），支持原位单源限流编辑、Apple ID 2FA 登录、凭证 JSON 导入导出与设备槽位管理。
  - **在线接口自测**：支持对 `/status`、`/m3u8`、`/key`、`/lyrics` 进行实时探测，可选跳过缓存、指定目标源/地区/格式并查看缓存状态与耗时。
  - **详细事件日志（144 小时 DO SQLite + 可选 R2 归档备份）**：完整记录边缘事件（`EDGE-HIT`、`403` Origin 拦截、路由/方法拒绝、根路径跳转）、DO 缓存（`DO-HIT`、`COALESCED`）、回源与 EAFP 每次尝试链（含选中原因、延迟、状态与 Apple 曲库探测结果）、`429` 限流、在线自测与管理操作审计（`event_logs` 表，默认保留 144 小时，内置密钥字段递归脱敏、多维筛选、游标分页、5 秒实时刷新与 JSON 导出，接口 `GET /_admin/logs` / `POST /_admin/logs/clear`）。配置 `HIRO_MANAGER_LOGS_R2_BUCKET` 后自动开启可选 R2 备份，通过 DO Alarm 每天 `00:05 UTC` 及 144 小时过期/50,000 条硬上限截断前无损增量上传 `.ndjson.gz` 归档，并支持在控制台手动备份与下载历史归档。
  - **中英文双语（i18n）**：自动跟随浏览器语言，支持顶栏一键切换 `EN / 中文`（持久化至 `localStorage`）以及 `?lang=en|zh` 直达参数。
- **安全护栏（Fail-Closed）**：
  - 访问根路径（`GET` / `HEAD /`）自动返回 `302`（`no-store`）重定向至 `/admin` 并保留查询参数（如 `?lang=zh`）。
  - 未配置 `ADMIN_PASSWORD`（且未启用 `ALLOW_CF_ACCESS=true`）时，`/admin` 与 `/_admin/*` 默认返回 `503` 关闭写入口。
  - `GET /admin` 服务端直判登录态，未登录时不触发无意义的 `401` 控制台报错，登录切换零额外往返。
  - 浏览器会话采用 WebCrypto HMAC-SHA256 常量时间校验 → 签名 `HttpOnly; SameSite=Strict` Cookie（HTTPS 下自动带 `Secure`，24 小时有效），所有写接口强制校验同源 `Origin` / `Sec-Fetch-Site` 防 CSRF。
  - 自动化/CLI 可使用 `Authorization: Bearer <ADMIN_PASSWORD>`，也支持开启 `ALLOW_CF_ACCESS=true` 接入 Cloudflare Access。
  - 公网接口严格白名单（`/status`、`/m3u8`、`/key`、`/lyrics`）；`/token` 永久拦截（`404`），杜绝原生 `mediaUserToken` 外泄。

---

## 配置与部署

部署仅需配置 **1 个** Worker Secret（`ADMIN_PASSWORD`），其余原生 Apple ID 账号、远程桥接、输出格式与限流策略均在 `/admin` 中动态管理并持久化到 DO SQLite。

### Secrets 与环境变量

| 名称 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `ADMIN_PASSWORD` | Secret | *（启用 `/admin` 必填）* | 控制台登录密码与 Bearer Token |
| `ALLOW_CF_ACCESS` | Text | `false` | 是否信任 Cloudflare Access 身份请求头 |
| `ALLOWED_ORIGINS` | Text | `https://demo.amdl.dev` | 逗号分隔的 CORS 白名单（可在 `/admin` 修改） |
| `ENFORCE_ORIGIN` | Text | `true` | 是否拒绝缺少 `Origin` 头的公网直连请求 |
| `DO_INSTANCE_NAME` | Text | `hiro-manager` | Durable Object 单例名称（留空使用默认值） |
| `DO_LOCATION_HINT` | Text | *（留空 / 自动）* | 可选 DO 区域提示（`wnam`、`enam`、`weur`、`eeur`、`apac`、`oc`、`sam`、`afr`、`me`）；默认留空由 Cloudflare 自动就近分配 |
| `IP_PER_MINUTE` / `IP_PER_DAY` / `IP_CONCURRENCY` | Text | `60` / `1000` / `4` | 单 IP 默认回源限流配额（可在 `/admin` 修改） |
| `GLOBAL_CONCURRENCY` / `GLOBAL_PER_MINUTE` | Text | `12` / `600` | 全局默认回源限流配额（可在 `/admin` 修改） |
| `HIRO_MANAGER_WORKER` | 构建变量 | `hiro-manager` | `cloudflare.config.ts` 中的可选 Worker 名称覆盖 |
| `HIRO_MANAGER_DOMAIN` | 构建变量 | *（留空）* | `cloudflare.config.ts` 中的可选自定义域名绑定 |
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
