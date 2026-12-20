export interface RenderAdminHtmlOptions {
  adminEnabled?: boolean;
  origin?: string;
}

export function renderAdminHtml({ adminEnabled = true, origin = "" }: RenderAdminHtmlOptions = {}): string {
  const safeOrigin = String(origin || "").replace(/[<>&"']/g, "");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Hiro Manager</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='6' fill='%23fa2d48'/%3E%3C/svg%3E" />
<style>
  :root {
    color-scheme: light dark;
    --bg: #fafafa;
    --surface: #ffffff;
    --surface-subtle: #f3f4f6;
    --fg: #111827;
    --fg-muted: #6b7280;
    --fg-faint: #9ca3af;
    --border: rgba(17, 24, 39, 0.1);
    --border-strong: rgba(17, 24, 39, 0.18);
    --accent: #fa2d48;
    --accent-fg: #ffffff;
    --ok: #15803d;
    --info: #2563eb;
    --warn: #b45309;
    --err: #dc2626;
    --radius: 8px;
    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0c0d0f;
      --surface: #14161a;
      --surface-subtle: #1c1f24;
      --fg: #f3f4f6;
      --fg-muted: #9ca3af;
      --fg-faint: #6b7280;
      --border: rgba(255, 255, 255, 0.09);
      --border-strong: rgba(255, 255, 255, 0.17);
      --accent: #ff375f;
      --ok: #4ade80;
      --info: #60a5fa;
      --warn: #fbbf24;
      --err: #f87171;
    }
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg: #0c0d0f;
    --surface: #14161a;
    --surface-subtle: #1c1f24;
    --fg: #f3f4f6;
    --fg-muted: #9ca3af;
    --fg-faint: #6b7280;
    --border: rgba(255, 255, 255, 0.09);
    --border-strong: rgba(255, 255, 255, 0.17);
    --accent: #ff375f;
    --ok: #4ade80;
    --info: #60a5fa;
    --warn: #fbbf24;
    --err: #f87171;
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--sans);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }

  .shell {
    max-width: 900px;
    margin: 0 auto;
    padding: 28px 24px 64px;
  }

  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding-bottom: 18px;
    border-bottom: 1px solid var(--border);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .brand-mark {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--accent);
    flex-shrink: 0;
  }
  .brand-title {
    font-size: 16px;
    font-weight: 600;
    letter-spacing: -0.01em;
    margin: 0;
  }
  .brand-host {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .nav {
    display: flex;
    align-items: center;
    gap: 24px;
    margin-top: 16px;
    border-bottom: 1px solid var(--border);
  }
  .nav-btn {
    position: relative;
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    font: inherit;
    font-size: 13.5px;
    font-weight: 500;
    padding: 10px 2px 11px;
    cursor: pointer;
    transition: color 0.15s ease;
  }
  .nav-btn:hover { color: var(--fg); }
  .nav-btn.active { color: var(--fg); }
  .nav-btn.active::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--accent);
    border-radius: 2px;
  }

  .auth-wrap {
    max-width: 440px;
    margin: 88px auto 0;
  }
  .auth-title {
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.02em;
    margin: 0 0 6px;
  }
  .auth-sub {
    color: var(--fg-muted);
    font-size: 13.5px;
    margin: 0 0 24px;
  }
  .auth-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 16px;
  }

  .section {
    padding: 22px 0;
    border-bottom: 1px solid var(--border);
  }
  .section:last-child { border-bottom: 0; }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 28px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }
  .section-title {
    font-size: 14.5px;
    font-weight: 600;
    margin: 0;
  }
  .inline-status {
    font-size: 12.5px;
    min-height: 18px;
    color: var(--fg-muted);
    text-align: right;
    white-space: nowrap;
  }
  .inline-status.ok { color: var(--ok); }
  .inline-status.warn { color: var(--warn); }
  .inline-status.err { color: var(--err); }

  .metrics {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    padding: 4px 0 2px;
  }
  @media (max-width: 680px) {
    .metrics { grid-template-columns: repeat(2, 1fr); }
  }
  .metric-k {
    font-size: 12px;
    color: var(--fg-muted);
  }
  .metric-v {
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    font-size: 19px;
    font-weight: 600;
    margin-top: 3px;
    letter-spacing: -0.02em;
  }
  .metric-s {
    font-size: 11.5px;
    color: var(--fg-faint);
    margin-top: 2px;
  }

  /* Segmented Control */
  .seg-group {
    display: inline-grid;
    grid-template-columns: 1fr 1fr;
    background: var(--surface-subtle);
    padding: 3px;
    border-radius: var(--radius);
    border: 1px solid var(--border);
    gap: 3px;
  }
  .seg-btn {
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    height: 30px;
    padding: 0 14px;
    border-radius: calc(var(--radius) - 2px);
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .seg-btn:hover { color: var(--fg); }
  .seg-btn.active {
    background: var(--surface);
    color: var(--fg);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }

  /* Format capability rows */
  .cap-list {
    display: flex;
    flex-direction: column;
  }
  .cap-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 13px 0;
    border-top: 1px solid var(--border);
  }
  .cap-row:first-child { border-top: 0; padding-top: 2px; }
  .cap-name {
    font-size: 13.5px;
    font-weight: 500;
  }
  .cap-desc {
    font-size: 12px;
    color: var(--fg-muted);
    margin-top: 2px;
  }
  .switch {
    position: relative;
    display: inline-block;
    width: 40px;
    height: 22px;
    flex-shrink: 0;
  }
  .switch input { opacity: 0; width: 0; height: 0; }
  .slider {
    position: absolute;
    inset: 0;
    background: var(--border-strong);
    border-radius: 999px;
    cursor: pointer;
    transition: background 0.16s ease;
  }
  .slider::before {
    content: "";
    position: absolute;
    width: 16px;
    height: 16px;
    left: 3px;
    top: 3px;
    background: #fff;
    border-radius: 50%;
    transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .switch input:checked + .slider { background: var(--accent); }
  .switch input:checked + .slider::before { transform: translateX(18px); }

  /* Forms */
  .field { margin-bottom: 14px; }
  .field:last-child { margin-bottom: 0; }
  .field-label {
    display: block;
    font-size: 13px;
    font-weight: 500;
    color: var(--fg);
    margin-bottom: 2px;
  }
  .field-help {
    font-size: 12px;
    color: var(--fg-muted);
    margin: 0 0 6px;
  }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
  @media (max-width: 640px) {
    .grid-2, .grid-3 { grid-template-columns: 1fr; }
  }

  input[type="text"],
  input[type="password"],
  input[type="email"],
  input[type="number"],
  select,
  textarea {
    width: 100%;
    height: 36px;
    padding: 0 11px;
    background: var(--surface);
    color: var(--fg);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    font: inherit;
    font-size: 13.5px;
    outline: none;
    transition: border-color 0.15s ease;
  }
  textarea {
    height: auto;
    min-height: 104px;
    padding: 9px 11px;
    font-family: var(--mono);
    font-size: 12px;
    resize: vertical;
  }
  input:focus, select:focus, textarea:focus { border-color: var(--accent); }
  .mono-input { font-family: var(--mono); font-size: 12.5px; }

  .secret-wrap { position: relative; display: flex; align-items: center; }
  .secret-wrap input { padding-right: 38px; }
  .eye-btn {
    position: absolute;
    right: 4px;
    width: 28px;
    height: 28px;
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .eye-btn:hover { color: var(--fg); background: var(--surface-subtle); }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    padding: 0 14px;
    border-radius: var(--radius);
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  .btn:hover:not(:disabled) { background: var(--surface-subtle); }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
  }
  .btn-primary:hover:not(:disabled) {
    filter: brightness(1.06);
    background: var(--accent);
  }
  .btn-ghost {
    border-color: transparent;
    background: transparent;
    color: var(--fg-muted);
  }
  .btn-ghost:hover:not(:disabled) { color: var(--fg); background: var(--surface-subtle); }
  .btn-danger { color: var(--err); }
  .btn-sm { height: 28px; padding: 0 10px; font-size: 12px; }
  .btn-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

  /* In-place drawer */
  .drawer {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    transition: grid-template-rows 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
  }
  .drawer.open { grid-template-rows: 1fr; opacity: 1; }
  .drawer-inner { overflow: hidden; }
  .drawer-body {
    padding: 18px 0 8px;
    margin-top: 10px;
    border-top: 1px solid var(--border);
  }

  /* Unified Source Pool List */
  .list { display: flex; flex-direction: column; }
  .list-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 0;
    border-top: 1px solid var(--border);
  }
  .list-row:first-child { border-top: 0; padding-top: 4px; }
  .list-row.disabled { opacity: 0.55; }
  .src-main { min-width: 0; flex: 1; }
  .src-title {
    display: flex;
    align-items: center;
    gap: 10px;
    font-weight: 500;
    font-size: 13.5px;
    flex-wrap: wrap;
  }
  .src-kind-native { font-size: 12px; font-weight: 600; color: var(--ok); }
  .src-kind-relay { font-size: 12px; font-weight: 600; color: var(--info); }
  .src-default { font-size: 12px; font-weight: 600; color: var(--accent); }
  .src-off { font-size: 12px; color: var(--fg-muted); }
  .src-meta {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-muted);
    margin-top: 3px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .empty { padding: 20px 0 8px; color: var(--fg-muted); font-size: 13px; }

  /* Probe */
  .probe-grid {
    display: grid;
    grid-template-columns: 112px 126px 1fr 1fr auto;
    gap: 8px;
    align-items: center;
  }
  @media (max-width: 740px) {
    .probe-grid { grid-template-columns: 1fr 1fr; }
  }
  .code-out {
    margin: 12px 0 0;
    padding: 12px 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.5;
    color: var(--fg);
    white-space: pre-wrap;
    word-break: break-all;
    max-height: 300px;
    overflow: auto;
  }

  .check-line {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--fg);
    cursor: pointer;
    user-select: none;
  }
  .check-line input { width: 15px; height: 15px; accent-color: var(--accent); margin: 0; }
  .hidden { display: none !important; }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true"></span>
      <h1 class="brand-title">Hiro Manager</h1>
      <span class="brand-host">${safeOrigin}</span>
    </div>
    <div class="topbar-actions">
      <button id="themeBtn" class="btn btn-ghost btn-sm" type="button">深浅切换</button>
      <button id="logoutBtn" class="btn btn-ghost btn-sm hidden" type="button">退出登录</button>
    </div>
  </header>

  <section id="disabledView" class="auth-wrap ${adminEnabled ? "hidden" : ""}">
    <h2 class="auth-title">管理面板未启用</h2>
    <p class="auth-sub">为防止公开实例暴露写权限，需先在 Cloudflare Worker Secrets 中配置 ADMIN_PASSWORD。</p>
  </section>

  <section id="loginView" class="auth-wrap hidden">
    <h2 class="auth-title">登录管理面板</h2>
    <p class="auth-sub">统一管理原生 Apple ID 账号、远程 Wrapper 桥接与输出格式能力。</p>
    <form id="loginForm">
      <div class="field">
        <label class="field-label" for="adminPassword">管理密码</label>
        <p class="field-help">对应 Worker Secret 中的 ADMIN_PASSWORD</p>
        <div class="secret-wrap">
          <input id="adminPassword" type="password" autocomplete="current-password" required />
          <button class="eye-btn" type="button" data-toggle-secret="adminPassword" aria-label="切换密码可见性"></button>
        </div>
      </div>
      <div class="auth-actions">
        <span id="loginStatus" class="inline-status"></span>
        <button id="loginSubmit" class="btn btn-primary" type="submit">进入控制台</button>
      </div>
    </form>
  </section>

  <main id="appView" class="hidden">
    <nav class="nav" role="tablist">
      <button class="nav-btn active" data-tab="sources" type="button">账号与桥接</button>
      <button class="nav-btn" data-tab="output" type="button">输出与自测</button>
      <button class="nav-btn" data-tab="policy" type="button">访问与限流</button>
    </nav>

    <!-- Tab 1: Unified Account & Relay Pool -->
    <div id="tab-sources">
      <section class="section">
        <div class="metrics">
          <div>
            <div class="metric-k">可用账号源</div>
            <div id="mSources" class="metric-v">0</div>
            <div id="mSourcesSub" class="metric-s">-</div>
          </div>
          <div>
            <div class="metric-k">对外输出格式</div>
            <div id="mFormats" class="metric-v">-</div>
            <div id="mFormatsSub" class="metric-s">-</div>
          </div>
          <div>
            <div class="metric-k">L2 缓存条目</div>
            <div id="mCache" class="metric-v">0</div>
            <div id="mCacheSub" class="metric-s">SQLite + 内存</div>
          </div>
          <div>
            <div class="metric-k">24h 客户端 / 并发</div>
            <div id="mClients" class="metric-v">0</div>
            <div id="mEpochSub" class="metric-s">Epoch #1</div>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">多源调度策略</h2>
          <span id="routingStatus" class="inline-status"></span>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
          <p id="routingDesc" class="field-help" style="margin:0;font-size:13px;"></p>
          <div class="seg-group" role="radiogroup" aria-label="多源调度策略">
            <button id="stratRRBtn" class="seg-btn" type="button">负载均衡 (轮询)</button>
            <button id="stratFailoverBtn" class="seg-btn" type="button">主备故障转移</button>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">统一账号源池</h2>
          <div class="btn-row">
            <span id="poolStatus" class="inline-status"></span>
            <button id="toggleLoginDrawer" class="btn btn-primary btn-sm" style="min-width:104px" type="button">登录 Apple ID</button>
            <button id="toggleRelayDrawer" class="btn btn-sm" style="min-width:104px" type="button">添加远程桥接</button>
            <button id="toggleImportDrawer" class="btn btn-sm" style="min-width:76px" type="button">导入凭证</button>
          </div>
        </div>

        <!-- Drawer 1: Native Apple ID Login -->
        <div id="loginDrawer" class="drawer">
          <div class="drawer-inner">
            <form id="nativeLoginForm" class="drawer-body">
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="appleEmail">Apple ID 邮箱</label>
                  <p class="field-help">会话凭证保存在当前 Durable Object SQLite 中</p>
                  <input id="appleEmail" type="email" autocomplete="username" placeholder="name@example.com" required />
                </div>
                <div class="field">
                  <label class="field-label" for="applePass">密码</label>
                  <p class="field-help">仅用于向 Apple 签发会话，不落盘明文密码</p>
                  <div class="secret-wrap">
                    <input id="applePass" type="password" autocomplete="current-password" required />
                    <button class="eye-btn" type="button" data-toggle-secret="applePass" aria-label="切换密码可见性"></button>
                  </div>
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="appleRegion">地区代码（可选）</label>
                  <p class="field-help">留空按商店区号自动推导，如 us / jp / cn</p>
                  <input id="appleRegion" class="mono-input" type="text" placeholder="自动识别" />
                </div>
                <div id="twoFactorField" class="field hidden">
                  <label class="field-label" for="apple2fa">6 位双重认证验证码</label>
                  <p class="field-help">输入受信任设备上弹出的 6 位数字后再次提交</p>
                  <input id="apple2fa" class="mono-input" type="text" inputmode="numeric" maxlength="8" placeholder="000000" />
                </div>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:6px;">
                <label class="check-line">
                  <input id="applePreProvision" type="checkbox" />
                  <span>先走 GSA 预置备设备（默认按 Store 挑战自动置备）</span>
                </label>
                <button id="nativeLoginSubmit" class="btn btn-primary" type="submit">登录并加入源池</button>
              </div>
            </form>
          </div>
        </div>

        <!-- Drawer 2: Add / Edit Remote Wrapper Bridge -->
        <div id="relayDrawer" class="drawer">
          <div class="drawer-inner">
            <form id="relayBridgeForm" class="drawer-body">
              <input id="relayEditId" type="hidden" value="" />
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="relayName">桥接名称</label>
                  <p class="field-help">留空自动使用上游域名作为标识</p>
                  <input id="relayName" type="text" placeholder="JP Wrapper Lite" />
                </div>
                <div class="field">
                  <label class="field-label" for="relayRegions">覆盖地区（可选）</label>
                  <p class="field-help">留空保存时自动探测上游 /status 地区列表</p>
                  <input id="relayRegions" class="mono-input" type="text" placeholder="自动探测，如 jp, us" />
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="relayUrl">上游 Wrapper 地址</label>
                  <p class="field-help">支持直接粘贴带内嵌密钥的 URL</p>
                  <input id="relayUrl" class="mono-input" type="text" placeholder="https://wrapper.example.com" required />
                </div>
                <div class="field">
                  <label class="field-label" for="relayToken">Bearer Token（可选）</label>
                  <p class="field-help">留空沿用地址内嵌凭据或无鉴权上游</p>
                  <div class="secret-wrap">
                    <input id="relayToken" class="mono-input" type="password" autocomplete="off" placeholder="选填" />
                    <button class="eye-btn" type="button" data-toggle-secret="relayToken" aria-label="切换密钥可见性"></button>
                  </div>
                </div>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:6px;">
                <label class="check-line">
                  <input id="relaySetDefault" type="checkbox" />
                  <span>保存后设为默认优先源</span>
                </label>
                <button id="relaySaveSubmit" class="btn btn-primary" type="submit">保存桥接</button>
              </div>
            </form>
          </div>
        </div>

        <!-- Drawer 3: Import Native Credentials -->
        <div id="importDrawer" class="drawer">
          <div class="drawer-inner">
            <form id="nativeImportForm" class="drawer-body">
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="impUser">备注邮箱（可选）</label>
                  <p class="field-help">用于列表展示和账号检索</p>
                  <input id="impUser" type="text" placeholder="name@example.com" />
                </div>
                <div class="field">
                  <label class="field-label" for="impRegion">地区代码（可选）</label>
                  <p class="field-help">留空按商店区号自动推导</p>
                  <input id="impRegion" class="mono-input" type="text" placeholder="us" />
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="impDevice">device.json 内容</label>
                  <p class="field-help">兼容 Hiro / amcore-hiro-go 导出的设备文件</p>
                  <textarea id="impDevice" placeholder='{"guid":"...","state":{...}}' required></textarea>
                </div>
                <div class="field">
                  <label class="field-label" for="impSession">session.json 内容</label>
                  <p class="field-help">需包含 dsid 与 passwordToken 字段</p>
                  <textarea id="impSession" placeholder='{"dsid":"...","passwordToken":"..."}' required></textarea>
                </div>
              </div>
              <div style="display:flex;justify-content:flex-end;margin-top:8px;">
                <button id="nativeImportSubmit" class="btn btn-primary" type="submit">导入并加入源池</button>
              </div>
            </form>
          </div>
        </div>

        <div id="sourcesList" class="list"></div>
        <pre id="poolDetailOut" class="code-out hidden"></pre>
      </section>
    </div>

    <!-- Tab 2: Output Capabilities & Live Probe -->
    <div id="tab-output" class="hidden">
      <section class="section">
        <div class="section-head">
          <h2 class="section-title">密钥输出能力（任意输入均可组合输出）</h2>
          <span id="outputStatus" class="inline-status"></span>
        </div>
        <div class="cap-list">
          <div class="cap-row">
            <div>
              <div class="cap-name">标准 AES-128-CBC（<code>aes128cbc</code>）</div>
              <div class="cap-desc">输出 ~115 B 紧凑密钥与 IV，对白盒上游自动提取校验，供 AMDL 等现代客户端直接硬件解密</div>
            </div>
            <label class="switch">
              <input id="capAes" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="cap-row">
            <div>
              <div class="cap-name">x86_64 白盒模板（<code>x86</code>）</div>
              <div class="cap-desc">基于 GF(2) 纯数学重编码将任意来源的 AES-128-CBC 实时合成为 ~55 KB 白盒模板，兼容 AM-hook 与旧版客户端</div>
            </div>
            <label class="switch">
              <input id="capX86" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div id="defaultFmtRow" class="cap-row hidden">
            <div>
              <div class="cap-name">未指定 format 参数时的默认输出</div>
              <div class="cap-desc">现代客户端会按 /status 主动传 ?format=aes128cbc，旧版客户端通常省略 format 参数</div>
            </div>
            <div class="seg-group" role="radiogroup" aria-label="默认输出格式">
              <button id="defFmtX86" class="seg-btn" type="button">x86 白盒</button>
              <button id="defFmtAes" class="seg-btn" type="button">aes128cbc</button>
            </div>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">在线接口自测</h2>
          <span id="probeStatus" class="inline-status"></span>
        </div>
        <div class="probe-grid">
          <select id="probeEndpoint">
            <option value="/status">/status</option>
            <option value="/m3u8">/m3u8</option>
            <option value="/key">/key</option>
            <option value="/lyrics">/lyrics</option>
          </select>
          <select id="probeFormat">
            <option value="">默认格式</option>
            <option value="aes128cbc">aes128cbc</option>
            <option value="x86">x86 白盒</option>
          </select>
          <input id="probeAdamId" class="mono-input" type="text" placeholder="adamId（如 1720704575）" />
          <input id="probeUri" class="mono-input" type="text" placeholder="skd://...（仅 /key 需要）" />
          <button id="probeRunBtn" class="btn btn-primary" type="button">发送测试</button>
        </div>
        <div style="margin-top:10px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div class="btn-row">
            <select id="probeInstance" style="width:auto;height:30px;font-size:12.5px;">
              <option value="">自动按账号源池路由</option>
            </select>
            <label class="check-line">
              <input id="probeBypass" type="checkbox" />
              <span>跳过 L2 缓存</span>
            </label>
          </div>
          <button id="probePrefetchBtn" class="btn btn-ghost btn-sm" type="button">填入预热 Key 参数</button>
        </div>
        <pre id="probeOutput" class="code-out">点击「发送测试」验证当前源池与输出格式。</pre>
      </section>
    </div>

    <!-- Tab 3: Access & Rate Limit Policy -->
    <div id="tab-policy" class="hidden">
      <form id="policyForm">
        <section class="section">
          <div class="section-head">
            <h2 class="section-title">来源隔离与回源限流</h2>
            <span id="policyStatus" class="inline-status"></span>
          </div>
          <div class="field">
            <label class="field-label" for="cfgOrigins">允许的 Origin 列表</label>
            <p class="field-help">逗号分隔的完整来源，命中缓存不消耗下方回源配额</p>
            <input id="cfgOrigins" class="mono-input" type="text" placeholder="https://demo.amdl.dev" />
          </div>
          <div class="field">
            <label class="check-line">
              <input id="cfgEnforceOrigin" type="checkbox" />
              <span>拒绝缺少 Origin 头的公网直连请求</span>
            </label>
          </div>
          <div class="grid-3">
            <div class="field">
              <label class="field-label" for="cfgIpMin">单 IP 每分钟回源上限</label>
              <input id="cfgIpMin" class="mono-input" type="number" min="1" />
            </div>
            <div class="field">
              <label class="field-label" for="cfgIpDay">单 IP 每日回源上限</label>
              <input id="cfgIpDay" class="mono-input" type="number" min="1" />
            </div>
            <div class="field">
              <label class="field-label" for="cfgIpConc">单 IP 并发上限</label>
              <input id="cfgIpConc" class="mono-input" type="number" min="1" />
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label class="field-label" for="cfgGlobalConc">全局回源并发上限</label>
              <input id="cfgGlobalConc" class="mono-input" type="number" min="1" />
            </div>
            <div class="field">
              <label class="field-label" for="cfgGlobalMin">全局每分钟回源上限</label>
              <input id="cfgGlobalMin" class="mono-input" type="number" min="1" />
            </div>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:8px;">
            <button id="purgeCacheBtn" class="btn" type="button">清空 L2 缓存并递增代次</button>
            <button id="savePolicyBtn" class="btn btn-primary" type="submit">保存策略配置</button>
          </div>
        </section>
      </form>
    </div>
  </main>
</div>

<script>
const EYE_OPEN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 10.6A2 2 0 0 0 13.4 13.4"/><path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-2.2 3.2"/><path d="M6.6 6.6A18.2 18.2 0 0 0 2 12s3.5 8 10 8a10.7 10.7 0 0 0 5.4-1.4"/><line x1="2" y1="2" x2="22" y2="22"/></svg>';

const state = {
  overview: null,
  activeTab: "sources",
  pendingLoginId: "",
};

const $ = (id) => document.getElementById(id);

function setStatus(id, text, kind = "") {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = "inline-status" + (kind ? " " + kind : "");
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtBytes(n) {
  if (!n) return "0 B";
  if (n < 1024) return n + " B";
  if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
  return (n / 1048576).toFixed(2) + " MB";
}

function initEyeButtons() {
  document.querySelectorAll("[data-toggle-secret]").forEach((btn) => {
    btn.innerHTML = EYE_OPEN;
    btn.addEventListener("click", () => {
      const target = $(btn.dataset.toggleSecret);
      if (!target) return;
      const show = target.type === "password";
      target.type = show ? "text" : "password";
      btn.innerHTML = show ? EYE_OFF : EYE_OPEN;
    });
  });
}

function initTheme() {
  const saved = localStorage.getItem("hiro_manager_theme");
  if (saved === "dark" || saved === "light") {
    document.documentElement.dataset.theme = saved;
  }
  $("themeBtn").addEventListener("click", () => {
    const isDark =
      document.documentElement.dataset.theme === "dark" ||
      (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
    const next = isDark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("hiro_manager_theme", next);
  });
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, ok: res.ok, data };
}

function showView(name) {
  $("disabledView").classList.toggle("hidden", name !== "disabled");
  $("loginView").classList.toggle("hidden", name !== "login");
  $("appView").classList.toggle("hidden", name !== "app");
  $("logoutBtn").classList.toggle("hidden", name !== "app");
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  ["sources", "output", "policy"].forEach((t) => {
    $("tab-" + t).classList.toggle("hidden", t !== tab);
  });
}

function closeAllDrawers() {
  ["loginDrawer", "relayDrawer", "importDrawer"].forEach((d) => $(d).classList.remove("open"));
  $("toggleLoginDrawer").textContent = "登录 Apple ID";
  $("toggleLoginDrawer").classList.add("btn-primary");
  $("toggleRelayDrawer").textContent = "添加远程桥接";
  $("toggleImportDrawer").textContent = "导入凭证";
  state.pendingLoginId = "";
  $("twoFactorField").classList.add("hidden");
  $("apple2fa").value = "";
  $("relayEditId").value = "";
}

function toggleDrawer(id, btnId, openLabel) {
  const drawer = $(id);
  const wasOpen = drawer.classList.contains("open");
  closeAllDrawers();
  if (!wasOpen) {
    drawer.classList.add("open");
    $(btnId).textContent = "取消";
    if (id === "loginDrawer") {
      $(btnId).classList.remove("btn-primary");
    }
  }
}

function openEditRelayDrawer(src) {
  closeAllDrawers();
  $("relayEditId").value = src.id;
  $("relayName").value = src.name || "";
  $("relayUrl").value = src.url || "";
  $("relayToken").value = src.token || "";
  $("relayRegions").value = (src.regions || []).join(", ");
  $("relaySetDefault").checked = Boolean(src.isDefault);
  $("relayDrawer").classList.add("open");
  $("toggleRelayDrawer").textContent = "取消";
}

function renderOverview(ov) {
  state.overview = ov;
  const sources = ov.sources || [];
  const enabledSources = sources.filter((s) => s.enabled);
  const nativeCount = enabledSources.filter((s) => s.kind === "native").length;
  const relayCount = enabledSources.filter((s) => s.kind === "relay").length;

  const strat = ov.routingStrategy === "failover" ? "failover" : "round-robin";
  $("stratRRBtn").classList.toggle("active", strat === "round-robin");
  $("stratFailoverBtn").classList.toggle("active", strat === "failover");
  $("routingDesc").textContent = strat === "round-robin"
    ? "按轮询在所有已启用源之间均匀分摊请求，单源 404 或异常时自动顺延补位。"
    : "始终优先命中标记为「默认」的主源，仅在主源 404 或异常时按序切到备用源。";

  $("mSources").textContent = enabledSources.length + " / " + sources.length;
  $("mSourcesSub").textContent = "原生 " + nativeCount + " · 桥接 " + relayCount;

  const fmts = ov.output?.keyFormats || ["aes128cbc"];
  $("mFormats").textContent = fmts.join(" + ");
  $("mFormatsSub").textContent =
    fmts.length > 1 ? "无参默认 " + ov.output.defaultKeyFormat : "单一输出模式";

  const c = ov.metrics.cache;
  $("mCache").textContent = String(c.sqliteEntries || c.memoryEntries || 0);
  $("mCacheSub").textContent = "内存 " + c.memoryEntries + " · 磁盘 " + fmtBytes(c.sqliteBytes);
  $("mClients").textContent = ov.metrics.activeClients24h + " / " + ov.metrics.activeGlobalInFlight;
  $("mEpochSub").textContent = "Cache Epoch #" + ov.cacheEpoch;

  // Output switches
  const aesOn = Boolean(ov.output?.aes128cbc);
  const x86On = Boolean(ov.output?.x86);
  $("capAes").checked = aesOn;
  $("capX86").checked = x86On;
  $("defaultFmtRow").classList.toggle("hidden", !(aesOn && x86On));
  $("defFmtX86").classList.toggle("active", ov.output?.defaultKeyFormat !== "aes128cbc");
  $("defFmtAes").classList.toggle("active", ov.output?.defaultKeyFormat === "aes128cbc");

  // Probe source selector
  const prevInst = $("probeInstance").value;
  $("probeInstance").innerHTML =
    '<option value="">自动按账号源池路由</option>' +
    sources.map((s) => {
      const label = (s.kind === "native" ? "[原生] " : "[桥接] ") + s.name + (s.enabled ? "" : " (已停用)");
      return '<option value="' + escapeHtml(s.id) + '">' + escapeHtml(label) + "</option>";
    }).join("");
  if (sources.some((s) => s.id === prevInst)) $("probeInstance").value = prevInst;

  // Policy fields
  $("cfgOrigins").value = ov.overrides.allowedOrigins || ov.access.allowedOrigins || "";
  $("cfgEnforceOrigin").checked = Boolean(ov.access.enforceOrigin);
  $("cfgIpMin").value = ov.limits.ipPerMinute;
  $("cfgIpDay").value = ov.limits.ipPerDay;
  $("cfgIpConc").value = ov.limits.ipConcurrency;
  $("cfgGlobalConc").value = ov.limits.globalConcurrency;
  $("cfgGlobalMin").value = ov.limits.globalPerMinute;

  renderSources(sources);
}

function renderSources(sources) {
  const container = $("sourcesList");
  if (!sources.length) {
    container.innerHTML = '<div class="empty">账号源池为空。点击上方「登录 Apple ID」、「添加远程桥接」或「导入凭证」添加任意数量的来源。</div>';
    return;
  }
  container.innerHTML = sources.map((s) => {
    const kindHtml = s.kind === "native"
      ? '<span class="src-kind-native">原生 TS</span>'
      : '<span class="src-kind-relay">远程桥接</span>';
    const defHtml = s.isDefault && s.enabled ? '<span class="src-default">默认</span>' : "";
    const offHtml = s.enabled ? "" : '<span class="src-off">已停用</span>';
    const regionsText = s.regions && s.regions.length ? s.regions.map((r) => r.toUpperCase()).join(", ") : "自动";

    const metaParts = s.kind === "native"
      ? ["区域 " + regionsText, "DSID " + (s.dsid || "-"), "Storefront " + (s.storefront || "-")]
      : ["区域 " + regionsText, s.url || "-", s.hasToken ? "已配置 Token" : "无 Token"];

    const actions = [];
    if (s.enabled && !s.isDefault) {
      actions.push('<button class="btn btn-sm" data-act="default" data-id="' + escapeHtml(s.id) + '" type="button">设为默认</button>');
    }
    actions.push('<button class="btn btn-sm" data-act="toggle" data-id="' + escapeHtml(s.id) + '" data-next="' + (s.enabled ? "0" : "1") + '" type="button">' + (s.enabled ? "停用" : "启用") + "</button>");

    if (s.kind === "native") {
      actions.push('<button class="btn btn-sm" data-act="check" data-id="' + escapeHtml(s.id) + '" type="button">检查会话</button>');
      actions.push('<button class="btn btn-sm" data-act="slots" data-id="' + escapeHtml(s.id) + '" type="button">设备槽位</button>');
      actions.push('<button class="btn btn-sm" data-act="export" data-id="' + escapeHtml(s.id) + '" type="button">导出</button>');
      actions.push('<button class="btn btn-sm btn-danger" data-act="del-native" data-id="' + escapeHtml(s.id) + '" type="button">移除</button>');
    } else {
      actions.push('<button class="btn btn-sm" data-act="probe-relay" data-id="' + escapeHtml(s.id) + '" type="button">探测</button>');
      actions.push('<button class="btn btn-sm" data-act="edit-relay" data-id="' + escapeHtml(s.id) + '" type="button">编辑</button>');
      actions.push('<button class="btn btn-sm btn-danger" data-act="del-relay" data-id="' + escapeHtml(s.id) + '" type="button">移除</button>');
    }

    return '<div class="list-row' + (s.enabled ? "" : " disabled") + '">' +
      '<div class="src-main">' +
        '<div class="src-title">' +
          "<span>" + escapeHtml(s.name) + "</span>" +
          kindHtml + defHtml + offHtml +
        "</div>" +
        '<div class="src-meta">' + escapeHtml(metaParts.join(" · ")) + "</div>" +
      "</div>" +
      '<div class="btn-row">' + actions.join("") + "</div>" +
    "</div>";
  }).join("");

  container.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => handleSourceAction(btn.dataset.act, btn.dataset.id, btn.dataset.next));
  });
}

async function handleSourceAction(act, id, nextVal) {
  const out = $("poolDetailOut");
  if (act === "default") {
    setStatus("poolStatus", "正在切换默认源", "");
    const res = await api("/_admin/sources/default", { method: "POST", body: JSON.stringify({ id }) });
    setStatus("poolStatus", res.ok ? "已设为默认优先源" : (res.data?.msg || "切换失败"), res.ok ? "ok" : "err");
    if (res.ok) await loadOverview();
    return;
  }
  if (act === "toggle") {
    const enabled = nextVal === "1";
    const res = await api("/_admin/sources/toggle", { method: "POST", body: JSON.stringify({ id, enabled }) });
    setStatus("poolStatus", res.ok ? (enabled ? "已启用" : "已停用") : (res.data?.msg || "操作失败"), res.ok ? "ok" : "err");
    if (res.ok) await loadOverview();
    return;
  }
  if (act === "edit-relay") {
    const src = (state.overview?.sources || []).find((s) => s.id === id);
    if (src) openEditRelayDrawer(src);
    return;
  }
  if (act === "probe-relay") {
    setStatus("poolStatus", "正在探测桥接状态", "");
    const res = await api("/_admin/relays/probe", { method: "POST", body: JSON.stringify({ id }) });
    out.classList.remove("hidden");
    out.textContent = JSON.stringify(res.data?.probe ?? res.data, null, 2);
    const p = res.data?.probe;
    setStatus("poolStatus", res.ok && p?.ok ? "桥接正常 · " + p.elapsedMs + " ms" : "桥接探测失败", res.ok && p?.ok ? "ok" : "warn");
    await loadOverview();
    return;
  }
  if (act === "del-relay") {
    if (!confirm("确定移除该远程 Wrapper 桥接？")) return;
    const res = await api("/_admin/relays/delete", { method: "POST", body: JSON.stringify({ id }) });
    setStatus("poolStatus", res.ok ? "桥接已移除" : (res.data?.msg || "移除失败"), res.ok ? "ok" : "err");
    if (res.ok) { out.classList.add("hidden"); await loadOverview(); }
    return;
  }
  if (act === "del-native") {
    if (!confirm("确定从 Durable Object 中移除该原生账号？")) return;
    const res = await api("/_admin/accounts/delete", { method: "POST", body: JSON.stringify({ id }) });
    setStatus("poolStatus", res.ok ? "原生账号已移除" : (res.data?.msg || "移除失败"), res.ok ? "ok" : "err");
    if (res.ok) { out.classList.add("hidden"); await loadOverview(); }
    return;
  }
  if (act === "check") {
    setStatus("poolStatus", "正在校验会话与订阅", "");
    const res = await api("/_admin/accounts/check", { method: "POST", body: JSON.stringify({ id }) });
    out.classList.remove("hidden");
    out.textContent = JSON.stringify(res.data, null, 2);
    setStatus("poolStatus", res.ok && res.data?.valid ? "会话有效" : (res.data?.reason || res.data?.msg || "会话异常"), res.ok && res.data?.valid ? "ok" : "warn");
    return;
  }
  if (act === "slots") {
    setStatus("poolStatus", "正在读取设备槽位", "");
    const res = await api("/_admin/accounts/slots", { method: "POST", body: JSON.stringify({ id }) });
    out.classList.remove("hidden");
    out.textContent = JSON.stringify(res.data, null, 2);
    setStatus("poolStatus", res.ok ? "设备槽位已加载" : (res.data?.msg || "读取失败"), res.ok ? "ok" : "err");
    return;
  }
  if (act === "export") {
    const res = await api("/_admin/accounts/export", { method: "POST", body: JSON.stringify({ id }) });
    if (!res.ok) { setStatus("poolStatus", res.data?.msg || "导出失败", "err"); return; }
    const blob = new Blob([JSON.stringify({ device: res.data.device, session: res.data.session }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "hiro-native-account-" + id.slice(0, 8) + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus("poolStatus", "已下载凭证 JSON", "ok");
  }
}

async function saveOutputConfig(patch) {
  setStatus("outputStatus", "保存中", "");
  const nextAes = "outputAes128Cbc" in patch ? patch.outputAes128Cbc : $("capAes").checked;
  const nextX86 = "outputX86Whitebox" in patch ? patch.outputX86Whitebox : $("capX86").checked;
  if (!nextAes && !nextX86) {
    setStatus("outputStatus", "至少需保持一种输出格式开启", "warn");
    await loadOverview();
    return;
  }
  const res = await api("/_admin/config", {
    method: "PUT",
    body: JSON.stringify({
      outputAes128Cbc: nextAes,
      outputX86Whitebox: nextX86,
      ...patch,
    }),
  });
  if (res.ok) {
    setStatus("outputStatus", "已生效 · " + (res.data?.output?.keyFormats || []).join(" + "), "ok");
    await loadOverview();
  } else {
    setStatus("outputStatus", res.data?.msg || "保存失败", "err");
  }
}

async function runProbe() {
  setStatus("probeStatus", "请求中", "");
  const payload = {
    endpoint: $("probeEndpoint").value,
    format: $("probeFormat").value,
    instance: $("probeInstance").value,
    adamId: $("probeAdamId").value.trim(),
    uri: $("probeUri").value.trim(),
    bypassCache: $("probeBypass").checked,
  };
  const res = await api("/_admin/probe", { method: "POST", body: JSON.stringify(payload) });
  if (!res.data) {
    setStatus("probeStatus", "HTTP " + res.status, "err");
    return;
  }
  const meta = [
    "HTTP " + (res.data.status ?? res.status),
    res.data.source || "",
    res.data.cache || "",
    res.data.keyFormat || "",
    typeof res.data.bytes === "number" ? fmtBytes(res.data.bytes) : "",
    typeof res.data.elapsedMs === "number" ? res.data.elapsedMs + " ms" : "",
  ].filter(Boolean).join(" · ");
  setStatus("probeStatus", meta, res.data.ok ? "ok" : "warn");
  const body = res.data.body ?? res.data;
  // Truncate huge base64 ctx/state in visual preview while keeping structure readable.
  const preview = JSON.stringify(body, (k, v) => {
    if ((k === "ctx" || k === "state") && typeof v === "string" && v.length > 120) {
      return v.slice(0, 64) + "... (" + v.length + " chars)";
    }
    return v;
  }, 2);
  $("probeOutput").textContent = preview;
  await loadOverview();
}

async function loadOverview() {
  const res = await api("/_admin/overview", { method: "GET" });
  if (res.status === 401) { showView("login"); return; }
  if (res.ok && res.data?.ok) renderOverview(res.data);
}

function wireEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatus("loginStatus", "验证中", "");
    const res = await api("/_admin/auth/login", {
      method: "POST",
      body: JSON.stringify({ password: $("adminPassword").value }),
    });
    if (res.ok) {
      $("adminPassword").value = "";
      setStatus("loginStatus", "", "");
      showView("app");
      await loadOverview();
    } else {
      setStatus("loginStatus", res.data?.msg || "登录失败", "err");
    }
  });

  $("logoutBtn").addEventListener("click", async () => {
    await api("/_admin/auth/logout", { method: "POST", body: "{}" });
    showView("login");
  });

  $("toggleLoginDrawer").addEventListener("click", () =>
    toggleDrawer("loginDrawer", "toggleLoginDrawer", "登录 Apple ID"));
  $("toggleRelayDrawer").addEventListener("click", () => {
    $("relayBridgeForm").reset();
    $("relayEditId").value = "";
    toggleDrawer("relayDrawer", "toggleRelayDrawer", "添加远程桥接");
  });
  $("toggleImportDrawer").addEventListener("click", () =>
    toggleDrawer("importDrawer", "toggleImportDrawer", "导入凭证"));

  $("nativeLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatus("poolStatus", "正在连接 Apple 认证服务", "");
    $("nativeLoginSubmit").disabled = true;
    try {
      const res = await api("/_admin/accounts/login", {
        method: "POST",
        body: JSON.stringify({
          email: $("appleEmail").value.trim(),
          password: $("applePass").value,
          twoFactorCode: $("apple2fa").value.trim(),
          pendingId: state.pendingLoginId,
          region: $("appleRegion").value.trim(),
          preProvision: $("applePreProvision").checked,
          setDefault: true,
        }),
      });
      if (res.data?.requiresTwoFactor) {
        state.pendingLoginId = res.data.pendingId || "";
        $("twoFactorField").classList.remove("hidden");
        $("apple2fa").focus();
        setStatus("poolStatus", "已触发双重认证，请输入 6 位验证码", "warn");
        return;
      }
      if (res.ok && res.data?.ok) {
        $("nativeLoginForm").reset();
        closeAllDrawers();
        setStatus("poolStatus", "原生账号已加入源池", "ok");
        await loadOverview();
        return;
      }
      setStatus("poolStatus", res.data?.msg || "登录失败", "err");
    } finally {
      $("nativeLoginSubmit").disabled = false;
    }
  });

  $("relayBridgeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatus("poolStatus", "正在保存并探测桥接", "");
    $("relaySaveSubmit").disabled = true;
    try {
      const res = await api("/_admin/relays/save", {
        method: "POST",
        body: JSON.stringify({
          id: $("relayEditId").value.trim() || undefined,
          name: $("relayName").value.trim(),
          url: $("relayUrl").value.trim(),
          token: $("relayToken").value.trim(),
          regions: $("relayRegions").value.trim(),
          setDefault: $("relaySetDefault").checked,
        }),
      });
      if (res.ok && res.data?.ok) {
        $("relayBridgeForm").reset();
        closeAllDrawers();
        const r = res.data.relay?.regions?.length ? "（地区：" + res.data.relay.regions.join(", ") + "）" : "";
        setStatus("poolStatus", "远程桥接已保存" + r, "ok");
        await loadOverview();
      } else {
        setStatus("poolStatus", res.data?.msg || "保存失败", "err");
      }
    } finally {
      $("relaySaveSubmit").disabled = false;
    }
  });

  $("nativeImportForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    let device, session;
    try {
      device = JSON.parse($("impDevice").value);
      session = JSON.parse($("impSession").value);
    } catch {
      setStatus("poolStatus", "device.json 或 session.json 不是合法 JSON", "err");
      return;
    }
    setStatus("poolStatus", "正在导入账号", "");
    const res = await api("/_admin/accounts/import", {
      method: "POST",
      body: JSON.stringify({
        username: $("impUser").value.trim(),
        region: $("impRegion").value.trim(),
        device,
        session,
        setDefault: false,
      }),
    });
    if (res.ok && res.data?.ok) {
      $("nativeImportForm").reset();
      closeAllDrawers();
      setStatus("poolStatus", "原生账号已导入", "ok");
      await loadOverview();
    } else {
      setStatus("poolStatus", res.data?.msg || "导入失败", "err");
    }
  });

  $("stratRRBtn").addEventListener("click", async () => {
    setStatus("routingStatus", "切换中", "");
    const res = await api("/_admin/config", { method: "PUT", body: JSON.stringify({ routingStrategy: "round-robin" }) });
    setStatus("routingStatus", res.ok ? "已切至负载均衡" : (res.data?.msg || "切换失败"), res.ok ? "ok" : "err");
    if (res.ok) await loadOverview();
  });
  $("stratFailoverBtn").addEventListener("click", async () => {
    setStatus("routingStatus", "切换中", "");
    const res = await api("/_admin/config", { method: "PUT", body: JSON.stringify({ routingStrategy: "failover" }) });
    setStatus("routingStatus", res.ok ? "已切至主备故障转移" : (res.data?.msg || "切换失败"), res.ok ? "ok" : "err");
    if (res.ok) await loadOverview();
  });

  $("capAes").addEventListener("change", () => saveOutputConfig({ outputAes128Cbc: $("capAes").checked }));
  $("capX86").addEventListener("change", () => saveOutputConfig({ outputX86Whitebox: $("capX86").checked }));
  $("defFmtX86").addEventListener("click", () => saveOutputConfig({ defaultKeyFormat: "x86" }));
  $("defFmtAes").addEventListener("click", () => saveOutputConfig({ defaultKeyFormat: "aes128cbc" }));

  $("probeRunBtn").addEventListener("click", runProbe);
  $("probePrefetchBtn").addEventListener("click", () => {
    $("probeEndpoint").value = "/key";
    $("probeAdamId").value = "0";
    $("probeUri").value = "skd://itunes.apple.com/P000000000/s1/e1";
  });

  $("purgeCacheBtn").addEventListener("click", async () => {
    setStatus("policyStatus", "正在清理缓存", "");
    const res = await api("/_admin/cache/purge", { method: "POST", body: "{}" });
    if (res.ok) {
      setStatus("policyStatus", "已清理 " + (res.data?.deletedEntries ?? 0) + " 条缓存（Epoch #" + res.data?.cacheEpoch + "）", "ok");
      await loadOverview();
    } else {
      setStatus("policyStatus", res.data?.msg || "清理失败", "err");
    }
  });

  $("policyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatus("policyStatus", "保存中", "");
    const res = await api("/_admin/config", {
      method: "PUT",
      body: JSON.stringify({
        allowedOrigins: $("cfgOrigins").value.trim(),
        enforceOrigin: $("cfgEnforceOrigin").checked,
        ipPerMinute: $("cfgIpMin").value,
        ipPerDay: $("cfgIpDay").value,
        ipConcurrency: $("cfgIpConc").value,
        globalConcurrency: $("cfgGlobalConc").value,
        globalPerMinute: $("cfgGlobalMin").value,
      }),
    });
    if (res.ok) {
      setStatus("policyStatus", "策略已保存", "ok");
      await loadOverview();
    } else {
      setStatus("policyStatus", res.data?.msg || "保存失败", "err");
    }
  });
}

async function boot() {
  initTheme();
  initEyeButtons();
  wireEvents();

  const sess = await api("/_admin/auth/session", { method: "GET" });
  if (!sess.data?.enabled) { showView("disabled"); return; }
  if (!sess.data?.authenticated) { showView("login"); $("adminPassword").focus(); return; }
  showView("app");
  await loadOverview();
}

boot();
</script>
</body>
</html>`;
}
