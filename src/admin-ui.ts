export interface RenderAdminHtmlOptions {
  adminEnabled?: boolean;
  authenticated?: boolean;
  origin?: string;
}

export function renderAdminHtml({
  adminEnabled = true,
  authenticated = false,
  origin = "",
}: RenderAdminHtmlOptions = {}): string {
  const safeOrigin = String(origin || "").replace(/[<>&"']/g, "");
  const enabledAttr = adminEnabled ? "1" : "0";
  const authAttr = authenticated ? "1" : "0";
  return `<!DOCTYPE html>
<html lang="zh-CN" data-admin-enabled="${enabledAttr}" data-admin-auth="${authAttr}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Hiro Manager</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='6' fill='%23fa2d48'/%3E%3Cpath d='M6 15.5V8.5M10 17.5V6.5M14 14.5V9.5M18 16.5V7.5' stroke='white' stroke-width='2.1' stroke-linecap='round'/%3E%3C/svg%3E" />
<style>
  :root {
    color-scheme: light dark;
    --bg: #f5f5f7;
    --surface: #ffffff;
    --surface-raised: #efeff2;
    --surface-hover: #e8e8ed;
    --fg: #16161a;
    --fg-secondary: #545460;
    --fg-muted: #71717e;
    --border: rgba(22, 22, 26, 0.08);
    --border-strong: rgba(22, 22, 26, 0.15);
    --accent: #fa2d48;
    --accent-hover: #e5203c;
    --accent-soft: rgba(250, 45, 72, 0.09);
    --accent-fg: #ffffff;
    --ok: #15803d;
    --ok-soft: rgba(21, 128, 61, 0.1);
    --info: #2563eb;
    --info-soft: rgba(37, 99, 235, 0.1);
    --warn: #b45309;
    --warn-soft: rgba(180, 83, 9, 0.1);
    --err: #dc2626;
    --err-soft: rgba(220, 38, 38, 0.1);
    --shadow-panel: 0 1px 2px rgba(0, 0, 0, 0.04);
    --shadow-thumb: 0 1px 2px rgba(0, 0, 0, 0.1);
    --radius-sm: 6px;
    --radius: 8px;
    --radius-lg: 12px;
    --ease: cubic-bezier(0.22, 1, 0.36, 1);
    --mono: ui-monospace, SFMono-Regular, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", "Noto Sans SC", sans-serif;
  }

  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0c0c0e;
      --surface: #141417;
      --surface-raised: #1c1c21;
      --surface-hover: #24242b;
      --fg: #ededf0;
      --fg-secondary: #a1a1ad;
      --fg-muted: #7b7b88;
      --border: rgba(255, 255, 255, 0.08);
      --border-strong: rgba(255, 255, 255, 0.14);
      --accent: #ff375f;
      --accent-hover: #ff4d70;
      --accent-soft: rgba(255, 55, 95, 0.14);
      --ok: #4cc38a;
      --ok-soft: rgba(76, 195, 138, 0.14);
      --info: #5ca8ff;
      --info-soft: rgba(92, 168, 255, 0.14);
      --warn: #f5b841;
      --warn-soft: rgba(245, 184, 65, 0.14);
      --err: #f2555a;
      --err-soft: rgba(242, 85, 90, 0.14);
      --shadow-panel: none;
      --shadow-thumb: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 2px rgba(0, 0, 0, 0.35);
    }
  }

  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg: #0c0c0e;
    --surface: #141417;
    --surface-raised: #1c1c21;
    --surface-hover: #24242b;
    --fg: #ededf0;
    --fg-secondary: #a1a1ad;
    --fg-muted: #7b7b88;
    --border: rgba(255, 255, 255, 0.08);
    --border-strong: rgba(255, 255, 255, 0.14);
    --accent: #ff375f;
    --accent-hover: #ff4d70;
    --accent-soft: rgba(255, 55, 95, 0.14);
    --ok: #4cc38a;
    --ok-soft: rgba(76, 195, 138, 0.14);
    --info: #5ca8ff;
    --info-soft: rgba(92, 168, 255, 0.14);
    --warn: #f5b841;
    --warn-soft: rgba(245, 184, 65, 0.14);
    --err: #f2555a;
    --err-soft: rgba(242, 85, 90, 0.14);
    --shadow-panel: none;
    --shadow-thumb: inset 0 1px 0 rgba(255, 255, 255, 0.1), 0 1px 2px rgba(0, 0, 0, 0.35);
  }

  *, *::before, *::after { box-sizing: border-box; }

  html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--sans);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }

  button, input, select, textarea { font: inherit; color: inherit; }

  :focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  /* ── Top Bar ── */
  .topbar {
    position: sticky;
    top: 0;
    z-index: 30;
    background: color-mix(in srgb, var(--bg) 86%, transparent);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--border);
  }
  .topbar-inner {
    max-width: 1080px;
    margin: 0 auto;
    height: 56px;
    padding: 0 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .brand-glyph {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    background: var(--accent);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .brand-title {
    font-size: 15px;
    font-weight: 600;
    margin: 0;
    white-space: nowrap;
  }
  .origin-copy {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    font-family: var(--mono);
    font-size: 12px;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    min-width: 0;
    max-width: 240px;
    transition: background 0.14s var(--ease), color 0.14s var(--ease);
  }
  .origin-copy:hover { background: var(--surface-raised); color: var(--fg-secondary); }
  .origin-copy-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .top-nav {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px;
    background: var(--surface-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .nav-btn {
    border: 0;
    background: transparent;
    color: var(--fg-secondary);
    font-size: 13px;
    font-weight: 500;
    height: 28px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s var(--ease), color 0.15s var(--ease), box-shadow 0.15s var(--ease);
  }
  .nav-btn:hover { color: var(--fg); }
  .nav-btn.active {
    background: var(--surface);
    color: var(--fg);
    box-shadow: var(--shadow-thumb);
  }

  .topbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .epoch-chip {
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    color: var(--fg-muted);
    padding: 0 8px;
    white-space: nowrap;
  }
  .icon-btn {
    width: 32px;
    height: 32px;
    border-radius: var(--radius);
    border: 1px solid transparent;
    background: transparent;
    color: var(--fg-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.14s var(--ease), color 0.14s var(--ease), border-color 0.14s var(--ease);
  }
  .icon-btn:hover {
    background: var(--surface-raised);
    color: var(--fg);
    border-color: var(--border);
  }

  /* Mobile nav strip */
  .mobile-nav-wrap {
    display: none;
    padding: 0 16px 12px;
    max-width: 1080px;
    margin: 0 auto;
  }
  @media (max-width: 820px) {
    .topbar-inner { padding: 0 16px; }
    .topbar-inner .top-nav { display: none; }
    .origin-copy { display: none; }
    .mobile-nav-wrap { display: block; }
    .mobile-nav-wrap .top-nav { display: grid; grid-template-columns: repeat(3, 1fr); width: 100%; }
  }

  /* ── Main Container ── */
  .shell {
    max-width: 1080px;
    margin: 0 auto;
    padding: 24px 24px 72px;
  }
  @media (max-width: 820px) {
    .shell { padding: 16px 16px 56px; }
  }

  /* ── Auth / Disabled (Open Frameless Layout per U-01) ── */
  .auth-stage {
    max-width: 440px;
    margin: 96px auto 0;
  }
  .auth-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: var(--accent);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 18px;
  }
  .auth-title {
    font-size: 24px;
    font-weight: 600;
    letter-spacing: -0.02em;
    margin: 0 0 6px;
  }
  .auth-sub {
    color: var(--fg-secondary);
    font-size: 14px;
    margin: 0 0 28px;
  }
  .auth-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 20px;
  }

  /* ── Surface Panels (Single Layer, Never Nested Boxes) ── */
  .stack { display: flex; flex-direction: column; gap: 16px; }

  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-panel);
  }
  .panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 20px;
    border-bottom: 1px solid var(--border);
    min-height: 56px;
    flex-wrap: wrap;
  }
  .panel-head.no-divider { border-bottom: 0; }
  .panel-head-left {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .panel-title {
    font-size: 14px;
    font-weight: 600;
    margin: 0;
    white-space: nowrap;
  }
  .panel-body { padding: 20px; }

  /* Inline Status (Fixed Height, Zero Jitter per U-02) */
  .inline-status {
    font-size: 12px;
    line-height: 16px;
    min-height: 16px;
    color: var(--fg-muted);
    white-space: nowrap;
    transition: color 0.15s var(--ease);
  }
  .inline-status.ok { color: var(--ok); }
  .inline-status.warn { color: var(--warn); }
  .inline-status.err { color: var(--err); }

  /* ── Telemetry Ribbon ── */
  .telemetry {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
  }
  .metric-cell {
    padding: 16px 20px;
    border-right: 1px solid var(--border);
    min-width: 0;
  }
  .metric-cell:last-child { border-right: 0; }
  .metric-k {
    font-size: 12px;
    color: var(--fg-muted);
    white-space: nowrap;
  }
  .metric-v {
    margin-top: 6px;
    font-size: 20px;
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    display: flex;
    align-items: baseline;
    gap: 4px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .metric-v.mono { font-family: var(--mono); font-size: 18px; }
  .metric-denom { font-size: 14px; font-weight: 400; color: var(--fg-muted); }
  .metric-s {
    margin-top: 4px;
    font-size: 12px;
    color: var(--fg-secondary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .metric-s.warn { color: var(--warn); }
  @media (max-width: 820px) {
    .telemetry { grid-template-columns: repeat(2, 1fr); }
    .metric-cell { border-bottom: 1px solid var(--border); }
    .metric-cell:nth-child(2n) { border-right: 0; }
    .metric-cell:nth-last-child(-n+2) { border-bottom: 0; }
  }
  @media (max-width: 640px) {
    .metric-cell { padding: 14px 16px; }
    .metric-v { font-size: 18px; }
    .metric-v.mono { font-size: 15px; }
  }

  /* ── Routing Strategy Bar ── */
  .strategy-bar {
    padding: 16px 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    flex-wrap: wrap;
  }
  .strategy-copy { min-width: 240px; flex: 1; }
  @media (max-width: 720px) {
    .strategy-bar { flex-direction: column; align-items: stretch; gap: 12px; padding: 16px; }
    .strategy-copy { min-width: 0; }
    .strategy-bar .seg-track { width: 100%; }
  }
  .strategy-head {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 20px;
  }
  .strategy-desc {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--fg-secondary);
  }

  /* Smooth Sliding Segmented Control */
  .seg-track {
    position: relative;
    display: inline-grid;
    grid-template-columns: 1fr 1fr;
    padding: 3px;
    background: var(--surface-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    flex-shrink: 0;
  }
  .seg-thumb {
    position: absolute;
    top: 3px;
    left: 3px;
    width: calc(50% - 3px);
    height: calc(100% - 6px);
    background: var(--surface);
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-thumb);
    transition: transform 0.18s var(--ease);
    pointer-events: none;
  }
  .seg-track[data-index="1"] .seg-thumb { transform: translateX(100%); }
  .seg-btn {
    position: relative;
    z-index: 1;
    border: 0;
    background: transparent;
    color: var(--fg-secondary);
    font-size: 13px;
    font-weight: 500;
    height: 30px;
    padding: 0 14px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    white-space: nowrap;
    transition: color 0.15s var(--ease);
  }
  .seg-btn:hover { color: var(--fg); }
  .seg-btn.active { color: var(--fg); }

  /* ── Buttons ── */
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
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.14s var(--ease), border-color 0.14s var(--ease), color 0.14s var(--ease), transform 0.1s var(--ease);
  }
  .btn:hover:not(:disabled) { background: var(--surface-raised); }
  .btn:active:not(:disabled) { transform: scale(0.98); }
  .btn:disabled { opacity: 0.48; cursor: not-allowed; }
  .btn-primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
  }
  .btn-primary:hover:not(:disabled) {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }
  .btn-ghost {
    border-color: transparent;
    background: transparent;
    color: var(--fg-secondary);
  }
  .btn-ghost:hover:not(:disabled) {
    background: var(--surface-raised);
    color: var(--fg);
  }
  .btn-danger-ghost {
    border-color: transparent;
    background: transparent;
    color: var(--fg-muted);
  }
  .btn-danger-ghost:hover:not(:disabled) {
    background: var(--err-soft);
    color: var(--err);
  }
  .btn-danger-confirm {
    border-color: var(--err);
    background: var(--err-soft);
    color: var(--err);
  }
  .btn-danger-confirm:hover:not(:disabled) {
    background: var(--err);
    color: #fff;
  }
  .btn-sm { height: 28px; padding: 0 10px; font-size: 12px; border-radius: var(--radius-sm); }
  .btn-xs { height: 26px; padding: 0 8px; font-size: 12px; border-radius: var(--radius-sm); }
  .btn-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

  /* ── Toggle Switch ── */
  .switch {
    position: relative;
    display: inline-block;
    width: 38px;
    height: 22px;
    flex-shrink: 0;
  }
  .switch input {
    position: absolute;
    opacity: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    cursor: pointer;
  }
  .slider {
    position: absolute;
    inset: 0;
    background: var(--border-strong);
    border-radius: 999px;
    pointer-events: none;
    transition: background 0.16s var(--ease);
  }
  .slider::before {
    content: "";
    position: absolute;
    width: 16px;
    height: 16px;
    left: 3px;
    top: 3px;
    background: #ffffff;
    border-radius: 50%;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
    transition: transform 0.18s var(--ease);
  }
  .switch input:checked + .slider { background: var(--accent); }
  .switch input:checked + .slider::before { transform: translateX(16px); }
  .switch input:focus-visible + .slider { outline: 2px solid var(--accent); outline-offset: 2px; }

  /* ── Smooth In-Place Drawers (Border fades synchronously per U-03) ── */
  .drawer {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    transition: grid-template-rows 0.22s var(--ease), opacity 0.18s var(--ease);
  }
  .drawer.open { grid-template-rows: 1fr; opacity: 1; }
  .drawer-inner { overflow: hidden; }
  .drawer-body {
    padding: 20px;
    background: color-mix(in srgb, var(--surface-raised) 55%, var(--surface));
    border-bottom: 1px solid var(--border);
  }

  /* ── Forms (Strict Label -> Help -> Control per U-07) ── */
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
    font-size: 13.5px;
    outline: none;
    transition: border-color 0.14s var(--ease), background 0.14s var(--ease);
  }
  input:focus, select:focus, textarea:focus { border-color: var(--accent); }
  select {
    appearance: none;
    -webkit-appearance: none;
    padding-right: 30px;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23858594' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 10px center;
    cursor: pointer;
  }
  textarea {
    height: auto;
    min-height: 96px;
    padding: 9px 11px;
    font-family: var(--mono);
    font-size: 12px;
    resize: vertical;
  }
  .mono-input { font-family: var(--mono); font-size: 12.5px; font-variant-numeric: tabular-nums; }
  .num-input { font-family: var(--mono); font-size: 13px; font-variant-numeric: tabular-nums; text-align: right; }

  .input-unit-wrap { position: relative; display: flex; align-items: center; }
  .input-unit-wrap input { padding-right: 48px; }
  .input-unit {
    position: absolute;
    right: 11px;
    font-size: 12px;
    color: var(--fg-muted);
    pointer-events: none;
  }

  .secret-wrap { position: relative; display: flex; align-items: center; }
  .secret-wrap input { padding-right: 36px; }
  .eye-btn {
    position: absolute;
    right: 4px;
    width: 28px;
    height: 28px;
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.14s var(--ease), color 0.14s var(--ease);
  }
  .eye-btn:hover { background: var(--surface-raised); color: var(--fg); }

  .form-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 14px;
    flex-wrap: wrap;
  }
  .inline-switch-label {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    color: var(--fg-secondary);
    cursor: pointer;
    user-select: none;
  }

  /* ── Unified Source Pool List ── */
  .source-list { display: flex; flex-direction: column; }
  .source-item { border-bottom: 1px solid var(--border); }
  .source-item:last-child { border-bottom: 0; }

  .source-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 20px;
    transition: background 0.14s var(--ease), opacity 0.18s var(--ease);
  }
  .source-row:hover { background: color-mix(in srgb, var(--surface-raised) 45%, transparent); }
  .source-item.disabled .source-identity { opacity: 0.72; }
  .source-item.disabled .src-name { color: var(--fg-secondary); }

  .source-identity {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    min-width: 0;
    flex: 1;
    transition: opacity 0.18s var(--ease);
  }
  .health-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    margin-top: 6px;
    flex-shrink: 0;
    background: var(--ok);
  }
  .health-dot.cooldown { background: var(--warn); }
  .health-dot.degraded { background: var(--err); }
  .health-dot.off { background: var(--fg-muted); opacity: 0.5; }

  .src-text { min-width: 0; flex: 1; }
  .src-title-line {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .src-name {
    font-size: 14px;
    font-weight: 500;
    color: var(--fg);
  }
  .src-tag-native { font-size: 12px; font-weight: 500; color: var(--ok); }
  .src-tag-relay { font-size: 12px; font-weight: 500; color: var(--info); }
  .src-tag-default { font-size: 12px; font-weight: 600; color: var(--accent); }
  .src-tag-warn { font-size: 12px; font-weight: 500; color: var(--warn); font-variant-numeric: tabular-nums; }
  .src-tag-err { font-size: 12px; font-weight: 500; color: var(--err); font-variant-numeric: tabular-nums; }
  .inline-reset-link {
    border: 0;
    background: transparent;
    color: var(--fg-secondary);
    font-size: 12px;
    font-weight: 500;
    padding: 1px 6px;
    border-radius: 4px;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
    transition: color 0.14s var(--ease), background 0.14s var(--ease);
  }
  .inline-reset-link:hover { color: var(--fg); background: var(--surface-raised); }

  .src-meta {
    margin-top: 2px;
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-secondary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .source-controls {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .star-btn {
    width: 28px;
    height: 28px;
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: color 0.14s var(--ease), background 0.14s var(--ease);
  }
  .star-btn:hover:not(:disabled) { background: var(--surface-raised); color: var(--fg); }
  .star-btn.is-default { color: var(--accent); cursor: default; opacity: 1; }
  .star-btn:disabled:not(.is-default) { opacity: 0.45; cursor: not-allowed; }

  .controls-sep {
    width: 1px;
    height: 16px;
    background: var(--border);
    margin: 0 6px;
  }

  @media (max-width: 760px) {
    .panel-head { padding: 14px 16px; }
    .panel-head .btn-row { width: 100%; display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
    .panel-head .btn-row .btn { min-width: 0 !important; padding: 0 8px; }
    .source-row { flex-direction: column; align-items: stretch; gap: 10px; padding: 14px 16px; }
    .src-meta { white-space: normal; overflow: visible; text-overflow: unset; line-height: 1.45; }
    .source-controls { justify-content: flex-end; flex-wrap: wrap; }
  }

  /* Per-Row In-Place Detail Tray */
  .row-tray {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    transition: grid-template-rows 0.2s var(--ease), opacity 0.16s var(--ease);
  }
  .row-tray.open { grid-template-rows: 1fr; opacity: 1; }
  .row-tray-inner { overflow: hidden; }
  .row-tray-body {
    padding: 12px 20px 16px 40px;
    background: color-mix(in srgb, var(--surface-raised) 45%, var(--surface));
    border-top: 1px solid var(--border);
  }
  .tray-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 10px;
  }
  .tray-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-secondary);
  }
  .slot-list { display: flex; flex-direction: column; }
  .slot-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 0;
    border-top: 1px solid var(--border);
    font-size: 12.5px;
  }
  .slot-row:first-child { border-top: 0; padding-top: 2px; }
  .slot-guid { font-family: var(--mono); color: var(--fg-secondary); font-size: 12px; }
  .sub-section-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-muted);
    margin: 0 0 12px;
  }

  .empty-state {
    padding: 40px 20px;
    text-align: center;
    color: var(--fg-secondary);
  }
  .empty-title { font-size: 14px; font-weight: 500; color: var(--fg); margin: 0 0 4px; }
  .empty-desc { font-size: 13px; color: var(--fg-muted); margin: 0; }

  /* ── Capability & Setting Rows ── */
  .setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    padding: 16px 20px;
    border-bottom: 1px solid var(--border);
  }
  .setting-row:last-child { border-bottom: 0; }
  .setting-title { font-size: 13.5px; font-weight: 500; color: var(--fg); }
  .setting-title code {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-secondary);
    background: var(--surface-raised);
    padding: 1px 5px;
    border-radius: 4px;
    margin-left: 4px;
  }
  .setting-desc { font-size: 12.5px; color: var(--fg-secondary); margin-top: 2px; }

  /* ── Live Probe Inspector ── */
  .endpoint-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .endpoint-pills {
    display: inline-flex;
    gap: 2px;
    padding: 3px;
    background: var(--surface-raised);
    border-radius: var(--radius);
  }
  .ep-btn {
    border: 0;
    background: transparent;
    color: var(--fg-secondary);
    font-family: var(--mono);
    font-size: 12.5px;
    font-weight: 500;
    height: 28px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: background 0.14s var(--ease), color 0.14s var(--ease);
  }
  .ep-btn:hover { color: var(--fg); }
  .ep-btn.active {
    background: var(--surface);
    color: var(--fg);
    box-shadow: var(--shadow-thumb);
  }
  .probe-params {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 10px;
    margin-bottom: 12px;
  }
  .probe-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding-top: 4px;
  }
  .probe-console {
    border-top: 1px solid var(--border);
    background: color-mix(in srgb, var(--bg) 65%, var(--surface));
    border-radius: 0 0 var(--radius-lg) var(--radius-lg);
    overflow: hidden;
  }
  .probe-console-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 20px;
    border-bottom: 1px solid var(--border);
    min-height: 38px;
    flex-wrap: wrap;
  }
  .probe-meta-strip {
    display: flex;
    align-items: center;
    gap: 10px;
    font-family: var(--mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--fg-secondary);
    flex-wrap: wrap;
  }
  .status-code { font-weight: 600; }
  .status-code.ok { color: var(--ok); }
  .status-code.warn { color: var(--warn); }
  .status-code.err { color: var(--err); }
  .probe-code {
    margin: 0;
    padding: 14px 20px 18px;
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-all;
    max-height: 460px;
    overflow: auto;
    color: var(--fg);
  }
  .jk { color: var(--info); }
  .js { color: var(--ok); }
  .jn { color: var(--warn); }
  .jb { color: var(--accent); }

  .hidden { display: none !important; }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="brand">
      <span class="brand-glyph" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 15V9M10 18V6M15 14V10M20 17V7"/></svg>
      </span>
      <h1 class="brand-title">Hiro Manager</h1>
      <button id="originCopyBtn" class="origin-copy" type="button" title="复制服务地址">
        <span id="originCopyText" class="origin-copy-text">${safeOrigin}</span>
      </button>
    </div>

    <nav id="desktopNav" class="top-nav hidden" role="tablist" aria-label="控制台导航">
      <button class="nav-btn active" data-tab="sources" role="tab" aria-selected="true" type="button">源池与调度</button>
      <button class="nav-btn" data-tab="output" role="tab" aria-selected="false" type="button">输出与自测</button>
      <button class="nav-btn" data-tab="policy" role="tab" aria-selected="false" type="button">访问与限流</button>
    </nav>

    <div class="topbar-right">
      <span id="topEpoch" class="epoch-chip hidden">Epoch #1</span>
      <button id="themeBtn" class="icon-btn" type="button" title="切换深浅主题" aria-label="切换深浅主题"></button>
      <button id="logoutBtn" class="icon-btn hidden" type="button" title="退出登录" aria-label="退出登录">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
      </button>
    </div>
  </div>
  <div id="mobileNavWrap" class="mobile-nav-wrap hidden">
    <nav class="top-nav" role="tablist" aria-label="控制台导航">
      <button class="nav-btn active" data-tab="sources" role="tab" aria-selected="true" type="button">源池与调度</button>
      <button class="nav-btn" data-tab="output" role="tab" aria-selected="false" type="button">输出与自测</button>
      <button class="nav-btn" data-tab="policy" role="tab" aria-selected="false" type="button">访问与限流</button>
    </nav>
  </div>
</header>

<div class="shell">
  <section id="disabledView" class="auth-stage ${adminEnabled ? "hidden" : ""}">
    <div class="auth-mark" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 15V9M10 18V6M15 14V10M20 17V7"/></svg>
    </div>
    <h2 class="auth-title">管理控制台未启用</h2>
    <p class="auth-sub">需先在 Cloudflare Worker Secrets 中配置 ADMIN_PASSWORD 以开启写权限。</p>
  </section>

  <section id="loginView" class="auth-stage ${adminEnabled && !authenticated ? "" : "hidden"}">
    <div class="auth-mark" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 15V9M10 18V6M15 14V10M20 17V7"/></svg>
    </div>
    <h2 class="auth-title">登录 Hiro Manager</h2>
    <p class="auth-sub">管理原生 Apple ID 源池、远程桥接与密钥输出能力。</p>
    <form id="loginForm">
      <div class="field">
        <label class="field-label" for="adminPassword">管理密码</label>
        <p class="field-help">对应 Worker Secret 中的 ADMIN_PASSWORD</p>
        <div class="secret-wrap">
          <input id="adminPassword" type="password" autocomplete="current-password" required />
          <button class="eye-btn" type="button" data-toggle-secret="adminPassword" aria-label="切换密码可见性"></button>
        </div>
      </div>
      <div class="auth-footer">
        <span id="loginStatus" class="inline-status"></span>
        <button id="loginSubmit" class="btn btn-primary" style="min-width:116px" type="submit">进入控制台</button>
      </div>
    </form>
  </section>

  <main id="appView" class="hidden">
    <!-- Tab 1: Unified Source Pool & EAFP Routing -->
    <div id="tab-sources" class="stack">
      <section class="panel">
        <div class="telemetry">
          <div class="metric-cell">
            <div class="metric-k">在线账号源</div>
            <div class="metric-v mono"><span id="mEnabled">0</span><span id="mTotal" class="metric-denom">/ 0</span></div>
            <div id="mSourcesSub" class="metric-s">原生 0 · 桥接 0</div>
          </div>
          <div class="metric-cell">
            <div class="metric-k">源池健康</div>
            <div id="mHealth" class="metric-v">全部健康</div>
            <div id="mHealthSub" class="metric-s">暂无回源记录</div>
          </div>
          <div class="metric-cell">
            <div class="metric-k">密钥输出</div>
            <div id="mFormats" class="metric-v mono">aes128cbc</div>
            <div id="mFormatsSub" class="metric-s">单一输出模式</div>
          </div>
          <div class="metric-cell">
            <div class="metric-k">L2 缓存与并发</div>
            <div class="metric-v mono"><span id="mCache">0</span><span id="mInFlight" class="metric-denom">· 0 并发</span></div>
            <div id="mCacheSub" class="metric-s">0 B · 24h 客户端 0</div>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="strategy-bar">
          <div class="strategy-copy">
            <div class="strategy-head">
              <h2 class="panel-title">多源调度策略</h2>
              <span id="routingStatus" class="inline-status"></span>
            </div>
            <p id="routingDesc" class="strategy-desc">直接派发并按真实响应自动避障与跨区熔断，按健康度与最低并发轮询分摊</p>
          </div>
          <div id="strategySeg" class="seg-track" data-index="0" role="radiogroup" aria-label="多源调度策略">
            <span class="seg-thumb" aria-hidden="true"></span>
            <button id="stratRRBtn" class="seg-btn active" type="button" aria-pressed="true">EAFP 负载均衡</button>
            <button id="stratFailoverBtn" class="seg-btn" type="button" aria-pressed="false">主备故障转移</button>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div class="panel-head-left">
            <h2 class="panel-title">统一账号源池</h2>
            <span id="poolStatus" class="inline-status"></span>
            <button id="resetAllHealthBtn" class="inline-reset-link hidden" type="button">全部恢复</button>
          </div>
          <div class="btn-row">
            <button id="toggleImportDrawer" class="btn btn-sm" style="min-width:78px" type="button">导入凭证</button>
            <button id="toggleRelayDrawer" class="btn btn-sm" style="min-width:96px" type="button">添加远程桥接</button>
            <button id="toggleLoginDrawer" class="btn btn-primary btn-sm" style="min-width:104px" type="button">登录 Apple ID</button>
          </div>
        </div>

        <!-- Drawer 1: Native Apple ID Login -->
        <div id="loginDrawer" class="drawer">
          <div class="drawer-inner">
            <form id="nativeLoginForm" class="drawer-body">
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="appleEmail">Apple ID 邮箱</label>
                  <p class="field-help">会话凭证加密持久化在 Durable Object SQLite 中</p>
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
                  <p class="field-help">留空按商店区号自动识别，如 jp / us / cn</p>
                  <input id="appleRegion" class="mono-input" type="text" placeholder="自动识别" />
                </div>
                <div id="twoFactorField" class="field hidden">
                  <label class="field-label" for="apple2fa">6 位双重认证验证码</label>
                  <p class="field-help">输入受信任设备上弹出的 6 位数字后再次提交</p>
                  <input id="apple2fa" class="mono-input" type="text" inputmode="numeric" maxlength="8" placeholder="000000" />
                </div>
              </div>
              <div class="form-foot">
                <label class="inline-switch-label">
                  <span class="switch"><input id="applePreProvision" type="checkbox" /><span class="slider"></span></span>
                  <span>先走 GSA 预置备设备</span>
                </label>
                <div class="btn-row">
                  <button class="btn btn-ghost btn-sm" type="button" data-close-drawers>取消</button>
                  <button id="nativeLoginSubmit" class="btn btn-primary btn-sm" type="submit">登录并加入源池</button>
                </div>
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
                  <p class="field-help">留空自动使用上游域名作为名称</p>
                  <input id="relayName" type="text" placeholder="Tokyo Wrapper Lite" />
                </div>
                <div class="field">
                  <label class="field-label" for="relayRegions">覆盖地区（可选）</label>
                  <p class="field-help">留空保存时自动探测上游 /status 地区</p>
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
                  <p class="field-help">留空表示无鉴权或沿用地址内嵌凭据</p>
                  <div class="secret-wrap">
                    <input id="relayToken" class="mono-input" type="password" autocomplete="off" placeholder="选填" />
                    <button class="eye-btn" type="button" data-toggle-secret="relayToken" aria-label="切换密钥可见性"></button>
                  </div>
                </div>
              </div>
              <div class="form-foot">
                <label class="inline-switch-label">
                  <span class="switch"><input id="relaySetDefault" type="checkbox" /><span class="slider"></span></span>
                  <span>保存后设为默认优先源</span>
                </label>
                <div class="btn-row">
                  <button class="btn btn-ghost btn-sm" type="button" data-close-drawers>取消</button>
                  <button id="relaySaveSubmit" class="btn btn-primary btn-sm" type="submit">保存桥接</button>
                </div>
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
                  <p class="field-help">用于列表展示和账号识别</p>
                  <input id="impUser" type="text" placeholder="name@example.com" />
                </div>
                <div class="field">
                  <label class="field-label" for="impRegion">地区代码（可选）</label>
                  <p class="field-help">留空按商店区号自动推导</p>
                  <input id="impRegion" class="mono-input" type="text" placeholder="jp" />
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
              <div class="form-foot">
                <span class="field-help" style="margin:0">也可直接导入单个由本控制台导出的合并 JSON 文件</span>
                <div class="btn-row">
                  <input id="impFileInput" type="file" accept=".json,application/json" class="hidden" />
                  <button id="impFileBtn" class="btn btn-sm" type="button">选择合并 JSON</button>
                  <button class="btn btn-ghost btn-sm" type="button" data-close-drawers>取消</button>
                  <button id="nativeImportSubmit" class="btn btn-primary btn-sm" type="submit">导入并加入源池</button>
                </div>
              </div>
            </form>
          </div>
        </div>

        <div id="sourcesList" class="source-list"></div>
      </section>
    </div>

    <!-- Tab 2: Output Capabilities & Live Endpoint Inspector -->
    <div id="tab-output" class="stack hidden">
      <section class="panel">
        <div class="panel-head">
          <div class="panel-head-left">
            <h2 class="panel-title">密钥输出能力</h2>
            <span id="outputStatus" class="inline-status"></span>
          </div>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">标准 AES-128-CBC <code>aes128cbc</code></div>
            <div class="setting-desc">输出 ~115 B 紧凑密钥与 IV，对白盒上游自动提取校验，供现代客户端直接硬件解密</div>
          </div>
          <label class="switch">
            <input id="capAes" type="checkbox" />
            <span class="slider"></span>
          </label>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">x86_64 白盒模板 <code>x86</code></div>
            <div class="setting-desc">基于 GF(2) 数学重编码实时合成 ~55 KB 白盒模板，兼容 AM-hook 与旧版客户端</div>
          </div>
          <label class="switch">
            <input id="capX86" type="checkbox" />
            <span class="slider"></span>
          </label>
        </div>
        <div id="defaultFmtRow" class="setting-row hidden">
          <div>
            <div class="setting-title">缺省 format 参数时的默认输出</div>
            <div class="setting-desc">现代客户端会按 /status 主动传 format 参数，旧版客户端通常省略该参数</div>
          </div>
          <div id="defFmtSeg" class="seg-track" data-index="0" role="radiogroup" aria-label="默认输出格式">
            <span class="seg-thumb" aria-hidden="true"></span>
            <button id="defFmtX86" class="seg-btn active" type="button" aria-pressed="true">x86 白盒</button>
            <button id="defFmtAes" class="seg-btn" type="button" aria-pressed="false">aes128cbc</button>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div class="panel-head-left">
            <h2 class="panel-title">在线接口自测</h2>
            <span id="probeStatus" class="inline-status"></span>
          </div>
          <div class="btn-row">
            <button id="probePrefetchBtn" class="btn btn-ghost btn-sm hidden" type="button">填入预热 Key</button>
            <button id="probeRunBtn" class="btn btn-primary btn-sm" style="min-width:86px" type="button">发送测试</button>
          </div>
        </div>
        <div class="panel-body">
          <div class="endpoint-bar">
            <div id="probeEndpoints" class="endpoint-pills" role="tablist" aria-label="测试端点">
              <button class="ep-btn active" data-ep="/status" type="button">/status</button>
              <button class="ep-btn" data-ep="/m3u8" type="button">/m3u8</button>
              <button class="ep-btn" data-ep="/key" type="button">/key</button>
              <button class="ep-btn" data-ep="/lyrics" type="button">/lyrics</button>
            </div>
            <div class="btn-row">
              <select id="probeInstance" style="width:auto;height:30px;font-size:12.5px;min-width:176px;" aria-label="目标源">
                <option value="">自动按源池调度</option>
              </select>
              <label class="inline-switch-label" style="font-size:12.5px;gap:8px;">
                <span class="switch"><input id="probeBypass" type="checkbox" /><span class="slider"></span></span>
                <span>跳过缓存</span>
              </label>
            </div>
          </div>

          <div id="probeParams" class="probe-params hidden">
            <div id="pWrapAdam" class="hidden">
              <input id="probeAdamId" class="mono-input" type="text" placeholder="adamId，如 1720704575" />
            </div>
            <div id="pWrapUri" class="hidden">
              <input id="probeUri" class="mono-input" type="text" placeholder="skd://itunes.apple.com/..." />
            </div>
            <div id="pWrapFmt" class="hidden">
              <select id="probeFormat" aria-label="密钥格式">
                <option value="">默认输出格式</option>
                <option value="aes128cbc">aes128cbc</option>
                <option value="x86">x86 白盒</option>
              </select>
            </div>
            <div id="pWrapRegion" class="hidden">
              <input id="probeRegion" class="mono-input" type="text" placeholder="region（可选，如 jp）" />
            </div>
            <div id="pWrapLang" class="hidden">
              <input id="probeLang" class="mono-input" type="text" placeholder="language（可选，如 ja-JP）" />
            </div>
            <div id="pWrapSyllable" class="hidden" style="display:flex;align-items:center;">
              <label class="inline-switch-label" style="font-size:12.5px;">
                <span class="switch"><input id="probeSyllable" type="checkbox" checked /><span class="slider"></span></span>
                <span>逐字歌词</span>
              </label>
            </div>
          </div>
        </div>
        <div class="probe-console">
          <div class="probe-console-head">
            <div id="probeMetaStrip" class="probe-meta-strip">
              <span>就绪，点击「发送测试」验证实时路由与输出</span>
            </div>
            <button id="probeCopyBtn" class="btn btn-ghost btn-xs hidden" type="button">复制 JSON</button>
          </div>
          <pre id="probeOutput" class="probe-code">{}</pre>
        </div>
      </section>
    </div>

    <!-- Tab 3: Access Control, Rate Limits & Cache -->
    <div id="tab-policy" class="stack hidden">
      <form id="policyForm" class="stack">
        <section class="panel">
          <div class="panel-head">
            <div class="panel-head-left">
              <h2 class="panel-title">访问与限流策略</h2>
              <span id="policyStatus" class="inline-status"></span>
            </div>
            <button id="savePolicyBtn" class="btn btn-primary btn-sm" style="min-width:92px" type="submit">保存策略配置</button>
          </div>
          <div class="panel-body" style="padding-bottom:16px">
            <div class="field">
              <label class="field-label" for="cfgOrigins">允许的 Origin 列表</label>
              <p class="field-help">逗号分隔的完整来源，命中缓存不消耗下方回源配额</p>
              <input id="cfgOrigins" class="mono-input" type="text" placeholder="https://demo.amdl.dev" />
            </div>
          </div>
          <div class="setting-row" style="border-top:1px solid var(--border)">
            <div class="setting-title">拒绝缺少 Origin 头的公网直连请求</div>
            <label class="switch">
              <input id="cfgEnforceOrigin" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="panel-body" style="border-top:1px solid var(--border)">
            <p class="sub-section-label">回源限流配额</p>
            <div class="grid-3" style="margin-bottom:14px">
              <div class="field">
                <label class="field-label" for="cfgIpMin">单 IP 每分钟上限</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpMin" class="num-input" type="number" min="1" />
                  <span class="input-unit">次/分</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgIpDay">单 IP 每日上限</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpDay" class="num-input" type="number" min="1" />
                  <span class="input-unit">次/天</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgIpConc">单 IP 并发上限</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpConc" class="num-input" type="number" min="1" />
                  <span class="input-unit">并发</span>
                </div>
              </div>
            </div>
            <div class="grid-3">
              <div class="field">
                <label class="field-label" for="cfgGlobalMin">全局每分钟上限</label>
                <div class="input-unit-wrap">
                  <input id="cfgGlobalMin" class="num-input" type="number" min="1" />
                  <span class="input-unit">次/分</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgGlobalConc">全局回源并发上限</label>
                <div class="input-unit-wrap">
                  <input id="cfgGlobalConc" class="num-input" type="number" min="1" />
                  <span class="input-unit">并发</span>
                </div>
              </div>
              <div></div>
            </div>
          </div>
        </section>
      </form>

      <section class="panel">
        <div class="setting-row">
          <div>
            <div class="setting-title">L2 缓存与边缘代次</div>
            <div id="cachePolicySummary" class="setting-desc">当前缓存 0 条（0 B，内存 0 条）</div>
          </div>
          <div class="btn-row">
            <span id="cacheStatus" class="inline-status"></span>
            <button id="purgeCacheBtn" class="btn btn-sm" type="button">清空缓存并递增代次</button>
          </div>
        </div>
      </section>
    </div>
  </main>
</div>

<script>
const ICONS = {
  eyeOpen: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 10.6A2 2 0 0 0 13.4 13.4"/><path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-2.2 3.2"/><path d="M6.6 6.6A18.2 18.2 0 0 0 2 12s3.5 8 10 8a10.7 10.7 0 0 0 5.4-1.4"/><line x1="2" y1="2" x2="22" y2="22"/></svg>',
  sun: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  moon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  star: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  starFilled: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
};

const state = {
  overview: null,
  confirmedOverview: null,
  confirmedSeq: 0,
  mutationSeq: 0,
  pendingMutations: 0,
  activeTab: "sources",
  probeEndpoint: "/status",
  lastProbeRaw: "",
  pendingLoginId: "",
  renderedSourceIds: "",
  openTray: { id: "", kind: "", title: "", html: "" },
  confirmDelete: { id: "", timer: 0 },
  statusTimers: new Map(),
};

const $ = (id) => document.getElementById(id);

function cloneObj(o) {
  return o ? JSON.parse(JSON.stringify(o)) : null;
}

function setStatus(id, text, kind = "", autoClearMs = 0) {
  const el = $(id);
  if (!el) return;
  const prevTimer = state.statusTimers.get(id);
  if (prevTimer) clearTimeout(prevTimer);
  el.textContent = text;
  el.className = "inline-status" + (kind ? " " + kind : "");
  if (autoClearMs > 0 && text) {
    const t = setTimeout(() => {
      if (el.textContent === text) {
        el.textContent = "";
        el.className = "inline-status";
      }
    }, autoClearMs);
    state.statusTimers.set(id, t);
  }
}

function escapeHtml(s) {
  return String(s ?? "")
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

function fmtCooldown(ms) {
  if (!ms || ms <= 0) return "";
  const sec = Math.ceil(ms / 1000);
  return sec >= 60 ? Math.floor(sec / 60) + "m" + (sec % 60 ? (sec % 60) + "s" : "") : sec + "s";
}

function highlightJson(obj) {
  const raw = JSON.stringify(obj, (k, v) => {
    if ((k === "ctx" || k === "state") && typeof v === "string" && v.length > 120) {
      return v.slice(0, 64) + "... (" + v.length + " chars)";
    }
    return v;
  }, 2);
  const esc = escapeHtml(raw);
  return esc.replace(
    /(&quot;(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\&]|&(?!quot;))*&quot;(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
    (m) => {
      if (m.startsWith("&quot;")) {
        return m.endsWith(":") ? '<span class="jk">' + m + "</span>" : '<span class="js">' + m + "</span>";
      }
      if (m === "true" || m === "false" || m === "null") {
        return '<span class="jb">' + m + "</span>";
      }
      return '<span class="jn">' + m + "</span>";
    },
  );
}

function isDarkTheme() {
  return (
    document.documentElement.dataset.theme === "dark" ||
    (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches)
  );
}

function updateThemeIcon() {
  $("themeBtn").innerHTML = isDarkTheme() ? ICONS.sun : ICONS.moon;
}

function initTheme() {
  const saved = localStorage.getItem("hiro_manager_theme");
  if (saved === "dark" || saved === "light") {
    document.documentElement.dataset.theme = saved;
  }
  updateThemeIcon();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", updateThemeIcon);
  $("themeBtn").addEventListener("click", () => {
    const next = isDarkTheme() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("hiro_manager_theme", next);
    updateThemeIcon();
  });
}

function initEyeButtons() {
  document.querySelectorAll("[data-toggle-secret]").forEach((btn) => {
    btn.innerHTML = ICONS.eyeOpen;
    btn.addEventListener("click", () => {
      const target = $(btn.dataset.toggleSecret);
      if (!target) return;
      const show = target.type === "password";
      target.type = show ? "text" : "password";
      btn.innerHTML = show ? ICONS.eyeOff : ICONS.eyeOpen;
    });
  });
}

async function api(path, opts = {}) {
  try {
    const res = await fetch(path, {
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, ok: res.ok, data };
  } catch (err) {
    return { status: 0, ok: false, data: { msg: err?.message || "网络请求失败" } };
  }
}

/**
 * Race-safe optimistic mutation helper:
 * 1. Applies local state patch & updates DOM synchronously (0ms perceived latency).
 * 2. Fires single-RTT API call returning authoritative overview inline.
 * 3. Reconciles silently when latest, ignores stale responses, rolls back on error.
 */
async function optimisticMutate({ statusId, apply, request, successMsg, failMsg }) {
  if (!state.overview) return;
  if (state.pendingMutations === 0) {
    state.confirmedOverview = cloneObj(state.overview);
  }
  const seq = ++state.mutationSeq;
  state.pendingMutations++;

  try {
    apply(state.overview);
    renderOverview(state.overview, { skipPolicyInputs: statusId !== "policyStatus" });
  } catch {
    // Keep going to server request.
  }

  const res = await request();
  state.pendingMutations = Math.max(0, state.pendingMutations - 1);

  if (res.ok && res.data?.ok !== false) {
    if (res.data?.overview && seq > state.confirmedSeq) {
      state.confirmedSeq = seq;
      state.confirmedOverview = cloneObj(res.data.overview);
      if (seq === state.mutationSeq) {
        state.overview = cloneObj(res.data.overview);
        renderOverview(state.overview, { skipPolicyInputs: statusId !== "policyStatus" });
      }
    }
    if (seq === state.mutationSeq && successMsg) {
      const msg = typeof successMsg === "function" ? successMsg(res.data) : successMsg;
      setStatus(statusId, msg, "ok", 2600);
    }
    return res;
  }

  if (seq === state.mutationSeq || state.pendingMutations === 0) {
    if (state.confirmedOverview) {
      state.overview = cloneObj(state.confirmedOverview);
      renderOverview(state.overview);
    }
    setStatus(statusId, res.data?.msg || failMsg || "操作失败，已回滚", "err", 4000);
  }
  return res;
}

function recomputeDefaultFlag(ov, preferredId) {
  const sources = ov.sources || [];
  let defId = preferredId;
  if (!defId || !sources.some((s) => s.id === defId && s.enabled)) {
    const firstEnabled = sources.find((s) => s.enabled);
    defId = firstEnabled ? firstEnabled.id : (sources[0]?.id || "");
  }
  sources.forEach((s) => { s.isDefault = Boolean(defId && s.id === defId); });
}

function showView(name) {
  $("disabledView").classList.toggle("hidden", name !== "disabled");
  $("loginView").classList.toggle("hidden", name !== "login");
  $("appView").classList.toggle("hidden", name !== "app");
  $("desktopNav").classList.toggle("hidden", name !== "app");
  $("mobileNavWrap").classList.toggle("hidden", name !== "app");
  $("topEpoch").classList.toggle("hidden", name !== "app");
  $("logoutBtn").classList.toggle("hidden", name !== "app");
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".nav-btn").forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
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

function toggleDrawer(id, btnId) {
  const drawer = $(id);
  const wasOpen = drawer.classList.contains("open");
  closeAllDrawers();
  if (!wasOpen) {
    drawer.classList.add("open");
    $(btnId).textContent = "收起";
    if (id === "loginDrawer") $(btnId).classList.remove("btn-primary");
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
  $("toggleRelayDrawer").textContent = "收起";
  $("relayName").focus();
}

function renderOverview(ov, opts = {}) {
  state.overview = ov;
  const sources = ov.sources || [];
  const enabledSources = sources.filter((s) => s.enabled);
  const nativeCount = enabledSources.filter((s) => s.kind === "native").length;
  const relayCount = enabledSources.filter((s) => s.kind === "relay").length;
  const degradedCount = enabledSources.filter((s) => s.health && s.health.status !== "healthy").length;

  // Topbar epoch & Telemetry
  $("topEpoch").textContent = "Epoch #" + ov.cacheEpoch;
  $("mEnabled").textContent = String(enabledSources.length);
  $("mTotal").textContent = "/ " + sources.length;
  $("mSourcesSub").textContent = "原生 " + nativeCount + " · 桥接 " + relayCount;
  $("resetAllHealthBtn").classList.toggle("hidden", degradedCount === 0);

  const healthyCount = enabledSources.length - degradedCount;
  const latencies = enabledSources.map((s) => s.health?.lastLatencyMs).filter((v) => typeof v === "number");
  const avgLatency = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
  if (enabledSources.length === 0) {
    $("mHealth").textContent = "无启用源";
    $("mHealthSub").textContent = "请启用至少一个账号源";
    $("mHealthSub").className = "metric-s";
  } else if (degradedCount > 0) {
    $("mHealth").textContent = healthyCount + " 正常 · " + degradedCount + " 冷却";
    $("mHealthSub").textContent = avgLatency !== null ? "最近平均延迟 " + avgLatency + " ms" : "异常源已自动降权";
    $("mHealthSub").className = "metric-s warn";
  } else {
    $("mHealth").textContent = "全部健康";
    $("mHealthSub").textContent = avgLatency !== null ? "最近平均延迟 " + avgLatency + " ms" : "无异常冷却源";
    $("mHealthSub").className = "metric-s";
  }

  const strat = ov.routingStrategy === "failover" ? "failover" : "round-robin";
  $("strategySeg").dataset.index = strat === "failover" ? "1" : "0";
  $("stratRRBtn").classList.toggle("active", strat === "round-robin");
  $("stratRRBtn").setAttribute("aria-pressed", strat === "round-robin" ? "true" : "false");
  $("stratFailoverBtn").classList.toggle("active", strat === "failover");
  $("stratFailoverBtn").setAttribute("aria-pressed", strat === "failover" ? "true" : "false");
  $("routingDesc").textContent = strat === "round-robin"
    ? "直接派发并按真实响应自动避障与跨区熔断，按健康度与最低并发轮询分摊"
    : "始终优先命中默认主源，仅主源不可用或返回 404 时按健康度顺延切备";

  const fmts = ov.output?.keyFormats || ["aes128cbc"];
  $("mFormats").textContent = fmts.join(" + ");
  $("mFormatsSub").textContent = fmts.length > 1 ? "无参默认 " + ov.output.defaultKeyFormat : "单一输出模式";

  const c = ov.metrics?.cache || { memoryEntries: 0, sqliteEntries: 0, sqliteBytes: 0 };
  const cacheCount = c.sqliteEntries || c.memoryEntries || 0;
  $("mCache").textContent = String(cacheCount);
  $("mInFlight").textContent = "· " + (ov.metrics?.activeGlobalInFlight || 0) + " 并发";
  $("mCacheSub").textContent = fmtBytes(c.sqliteBytes) + " · 24h 客户端 " + (ov.metrics?.activeClients24h || 0);
  $("cachePolicySummary").textContent =
    "当前缓存 " + cacheCount + " 条（" + fmtBytes(c.sqliteBytes) + "，内存 " + c.memoryEntries + " 条）";

  // Output switches
  const aesOn = Boolean(ov.output?.aes128cbc);
  const x86On = Boolean(ov.output?.x86);
  $("capAes").checked = aesOn;
  $("capX86").checked = x86On;
  $("defaultFmtRow").classList.toggle("hidden", !(aesOn && x86On));
  const isDefAes = ov.output?.defaultKeyFormat === "aes128cbc";
  $("defFmtSeg").dataset.index = isDefAes ? "1" : "0";
  $("defFmtX86").classList.toggle("active", !isDefAes);
  $("defFmtX86").setAttribute("aria-pressed", !isDefAes ? "true" : "false");
  $("defFmtAes").classList.toggle("active", isDefAes);
  $("defFmtAes").setAttribute("aria-pressed", isDefAes ? "true" : "false");

  // Probe source selector
  const prevInst = $("probeInstance").value;
  const optHtml = '<option value="">自动按源池调度</option>' +
    sources.map((s) => {
      const label = (s.kind === "native" ? "[原生] " : "[桥接] ") + s.name + (s.enabled ? "" : " (已停用)");
      return '<option value="' + escapeHtml(s.id) + '">' + escapeHtml(label) + "</option>";
    }).join("");
  if ($("probeInstance").innerHTML !== optHtml) {
    $("probeInstance").innerHTML = optHtml;
    if (sources.some((s) => s.id === prevInst)) $("probeInstance").value = prevInst;
  }

  // Policy fields (skip overwriting while editing unless explicitly syncing policy)
  if (!opts.skipPolicyInputs) {
    $("cfgOrigins").value = ov.overrides?.allowedOrigins || ov.access?.allowedOrigins || "";
    $("cfgEnforceOrigin").checked = Boolean(ov.access?.enforceOrigin);
    $("cfgIpMin").value = ov.limits?.ipPerMinute ?? 60;
    $("cfgIpDay").value = ov.limits?.ipPerDay ?? 1000;
    $("cfgIpConc").value = ov.limits?.ipConcurrency ?? 4;
    $("cfgGlobalConc").value = ov.limits?.globalConcurrency ?? 12;
    $("cfgGlobalMin").value = ov.limits?.globalPerMinute ?? 600;
  }

  renderSources(sources);
}

function buildSourceMetaText(s) {
  const regionsText = s.regions && s.regions.length ? s.regions.map((r) => r.toUpperCase()).join(", ") : "自动";
  const parts = s.kind === "native"
    ? [regionsText, "DSID " + (s.dsid || "-"), "Storefront " + (s.storefront || "-")]
    : [regionsText, s.url || "-", s.hasToken ? "已配 Token" : "无 Token"];
  const h = s.health;
  if (h && (h.okCount > 0 || h.failCount > 0)) {
    const stat = h.okCount + " 成功" + (h.failCount > 0 ? " / " + h.failCount + " 失败" : "");
    parts.push(stat + (h.lastLatencyMs != null ? " · " + h.lastLatencyMs + " ms" : ""));
  }
  return parts.join(" · ");
}

function buildHealthTagHtml(s) {
  if (!s.enabled) return "";
  const h = s.health;
  if (!h || h.status === "healthy") return "";
  const rem = fmtCooldown(h.cooldownRemainingMs);
  const cls = h.status === "degraded" ? "src-tag-err" : "src-tag-warn";
  const label = (h.status === "degraded" ? "降级" : "冷却") + (rem ? " " + rem : "");
  return '<span class="' + cls + '" title="' + escapeHtml(h.lastError || "") + '">' + escapeHtml(label) + "</span>" +
    '<button class="inline-reset-link" data-act="reset-health" data-id="' + escapeHtml(s.id) + '" type="button">恢复</button>';
}

function healthDotClass(s) {
  if (!s.enabled) return "health-dot off";
  const st = s.health?.status || "healthy";
  return "health-dot" + (st !== "healthy" ? " " + st : "");
}

function renderSources(sources) {
  const container = $("sourcesList");
  const nextIds = sources.map((s) => s.id + ":" + s.kind).join("|");

  if (!sources.length) {
    state.renderedSourceIds = "";
    container.innerHTML =
      '<div class="empty-state">' +
        '<p class="empty-title">账号源池为空</p>' +
        '<p class="empty-desc">点击右上角登录 Apple ID、添加远程桥接或导入凭证，即可开始统一调度。</p>' +
      "</div>";
    return;
  }

  // In-place live update when row identities are unchanged (keeps switch animations & trays alive per U-03!)
  if (state.renderedSourceIds === nextIds) {
    sources.forEach((s) => {
      const item = container.querySelector('.source-item[data-source-id="' + CSS.escape(s.id) + '"]');
      if (!item) return;
      item.classList.toggle("disabled", !s.enabled);
      const dot = item.querySelector(".health-dot");
      if (dot) dot.className = healthDotClass(s);
      const nameEl = item.querySelector(".src-name");
      if (nameEl) nameEl.textContent = s.name;
      const defEl = item.querySelector(".src-tag-default");
      if (defEl) defEl.classList.toggle("hidden", !(s.isDefault && s.enabled));
      const healthSlot = item.querySelector(".src-health-slot");
      if (healthSlot) {
        healthSlot.innerHTML = buildHealthTagHtml(s);
        healthSlot.querySelectorAll('button[data-act="reset-health"]').forEach((btn) => {
          btn.addEventListener("click", () => handleSourceAction("reset-health", btn.dataset.id, btn));
        });
      }
      const metaEl = item.querySelector(".src-meta");
      if (metaEl) metaEl.textContent = buildSourceMetaText(s);
      const starBtn = item.querySelector('[data-act="default"]');
      if (starBtn) {
        starBtn.classList.toggle("is-default", Boolean(s.isDefault && s.enabled));
        starBtn.disabled = !s.enabled || Boolean(s.isDefault);
        starBtn.innerHTML = s.isDefault && s.enabled ? ICONS.starFilled : ICONS.star;
        starBtn.title = s.isDefault && s.enabled ? "当前默认优先源" : "设为默认优先源";
      }
      const toggleInput = item.querySelector('[data-act="toggle"]');
      if (toggleInput && toggleInput.checked !== Boolean(s.enabled)) {
        toggleInput.checked = Boolean(s.enabled);
      }
    });
    return;
  }

  state.renderedSourceIds = nextIds;
  container.innerHTML = sources.map((s) => {
    const isDef = Boolean(s.isDefault && s.enabled);
    const kindHtml = s.kind === "native"
      ? '<span class="src-tag-native">原生 TS</span>'
      : '<span class="src-tag-relay">远程桥接</span>';
    const secondaryBtns = s.kind === "native"
      ? '<button class="btn btn-ghost btn-xs" data-act="check" data-id="' + escapeHtml(s.id) + '" type="button">检查</button>' +
        '<button class="btn btn-ghost btn-xs" data-act="slots" data-id="' + escapeHtml(s.id) + '" type="button">槽位</button>' +
        '<button class="btn btn-ghost btn-xs" data-act="export" data-id="' + escapeHtml(s.id) + '" type="button">导出</button>'
      : '<button class="btn btn-ghost btn-xs" data-act="probe-relay" data-id="' + escapeHtml(s.id) + '" type="button">探测</button>' +
        '<button class="btn btn-ghost btn-xs" data-act="edit-relay" data-id="' + escapeHtml(s.id) + '" type="button">编辑</button>';

    const trayOpen = state.openTray.id === s.id;
    return '<div class="source-item' + (s.enabled ? "" : " disabled") + '" data-source-id="' + escapeHtml(s.id) + '">' +
      '<div class="source-row">' +
        '<div class="source-identity">' +
          '<span class="' + healthDotClass(s) + '" aria-hidden="true"></span>' +
          '<div class="src-text">' +
            '<div class="src-title-line">' +
              '<span class="src-name">' + escapeHtml(s.name) + "</span>" +
              kindHtml +
              '<span class="src-tag-default' + (isDef ? "" : " hidden") + '">默认</span>' +
              '<span class="src-health-slot" style="display:inline-flex;align-items:center;gap:6px">' + buildHealthTagHtml(s) + "</span>" +
            "</div>" +
            '<div class="src-meta">' + escapeHtml(buildSourceMetaText(s)) + "</div>" +
          "</div>" +
        "</div>" +
        '<div class="source-controls">' +
          '<button class="star-btn' + (isDef ? " is-default" : "") + '" data-act="default" data-id="' + escapeHtml(s.id) + '" type="button" ' + (!s.enabled || isDef ? "disabled " : "") + 'title="' + (isDef ? "当前默认优先源" : "设为默认优先源") + '" aria-label="设为默认优先源">' +
            (isDef ? ICONS.starFilled : ICONS.star) +
          "</button>" +
          secondaryBtns +
          '<button class="btn btn-danger-ghost btn-xs" style="min-width:46px" data-act="delete" data-kind="' + escapeHtml(s.kind) + '" data-id="' + escapeHtml(s.id) + '" type="button">移除</button>' +
          '<span class="controls-sep" aria-hidden="true"></span>' +
          '<label class="switch" title="启用或停用该源">' +
            '<input type="checkbox" data-act="toggle" data-id="' + escapeHtml(s.id) + '"' + (s.enabled ? " checked" : "") + ' aria-label="启用 ' + escapeHtml(s.name) + '" />' +
            '<span class="slider"></span>' +
          "</label>" +
        "</div>" +
      "</div>" +
      '<div class="row-tray' + (trayOpen ? " open" : "") + '" data-tray-for="' + escapeHtml(s.id) + '">' +
        '<div class="row-tray-inner">' +
          '<div class="row-tray-body">' +
            '<div class="tray-head">' +
              '<span class="tray-title">' + escapeHtml(trayOpen ? state.openTray.title : "") + "</span>" +
              '<button class="btn btn-ghost btn-xs" data-close-tray type="button">关闭</button>' +
            "</div>" +
            '<div class="tray-content">' + (trayOpen ? state.openTray.html : "") + "</div>" +
          "</div>" +
        "</div>" +
      "</div>" +
    "</div>";
  }).join("");

  wireSourceListEvents(container);
}

function openRowTray(id, kind, title, contentHtml) {
  closeRowTray();
  state.openTray = { id, kind, title, html: contentHtml };
  const tray = document.querySelector('.row-tray[data-tray-for="' + CSS.escape(id) + '"]');
  if (!tray) return;
  tray.querySelector(".tray-title").textContent = title;
  tray.querySelector(".tray-content").innerHTML = contentHtml;
  tray.classList.add("open");
  tray.querySelectorAll("[data-remove-slot]").forEach((btn) => {
    btn.addEventListener("click", () => handleRemoveDeviceSlot(id, btn.dataset.removeSlot, btn));
  });
}

function closeRowTray() {
  state.openTray = { id: "", kind: "", title: "", html: "" };
  document.querySelectorAll(".row-tray.open").forEach((t) => t.classList.remove("open"));
}

async function handleRemoveDeviceSlot(accountId, guid, btn) {
  const row = btn.closest(".slot-row");
  if (row) row.style.opacity = "0.4";
  setStatus("poolStatus", "正在移除设备槽位", "");
  const res = await api("/_admin/accounts/slots/remove", {
    method: "POST",
    body: JSON.stringify({ id: accountId, guid }),
  });
  if (res.ok && res.data?.ok) {
    setStatus("poolStatus", "设备槽位已移除", "ok", 2600);
    renderSlotsTray(accountId, res.data.slots);
  } else {
    if (row) row.style.opacity = "1";
    setStatus("poolStatus", res.data?.msg || "移除槽位失败", "err", 3500);
  }
}

function renderSlotsTray(accountId, slotsPayload) {
  const slots = Array.isArray(slotsPayload?.slots) ? slotsPayload.slots : (Array.isArray(slotsPayload) ? slotsPayload : []);
  if (!slots.length) {
    openRowTray(accountId, "slots", "设备槽位", '<div class="field-help" style="margin:0">当前账号无已注册设备槽位记录。</div>');
    return;
  }
  const html = '<div class="slot-list">' + slots.map((sl) => {
    const guid = String(sl.guid || sl.deviceGuid || sl.id || "");
    const label = String(sl.name || sl.deviceName || "Apple Music Device");
    const lastUsed = sl.lastUsed ? " · " + escapeHtml(String(sl.lastUsed).slice(0, 19).replace("T", " ")) : "";
    return '<div class="slot-row">' +
      '<div><strong>' + escapeHtml(label) + '</strong> <span class="slot-guid">' + escapeHtml(guid) + lastUsed + "</span></div>" +
      (guid ? '<button class="btn btn-danger-ghost btn-xs" data-remove-slot="' + escapeHtml(guid) + '" type="button">移除槽位</button>' : "") +
    "</div>";
  }).join("") + "</div>";
  openRowTray(accountId, "slots", "设备槽位（" + slots.length + "）", html);
}

function wireSourceListEvents(container) {
  container.querySelectorAll("[data-close-tray]").forEach((btn) => {
    btn.addEventListener("click", closeRowTray);
  });

  container.querySelectorAll('input[data-act="toggle"]').forEach((input) => {
    input.addEventListener("change", () => {
      const id = input.dataset.id;
      const enabled = input.checked;
      optimisticMutate({
        statusId: "poolStatus",
        apply(ov) {
          const target = (ov.sources || []).find((s) => s.id === id);
          if (target) {
            target.enabled = enabled;
            if (enabled && target.health) {
              target.health.status = "healthy";
              target.health.cooldownRemainingMs = 0;
            }
          }
          const currentDef = (ov.sources || []).find((s) => s.isDefault)?.id || "";
          recomputeDefaultFlag(ov, currentDef);
          ov.cacheEpoch = (ov.cacheEpoch || 1) + 1;
        },
        request: () => api("/_admin/sources/toggle", { method: "POST", body: JSON.stringify({ id, enabled }) }),
        successMsg: enabled ? "已启用" : "已停用",
        failMsg: "切换启用状态失败",
      });
    });
  });

  container.querySelectorAll("button[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => handleSourceAction(btn.dataset.act, btn.dataset.id, btn));
  });
}

function clearDeleteConfirm() {
  if (state.confirmDelete.timer) clearTimeout(state.confirmDelete.timer);
  if (state.confirmDelete.id) {
    const oldBtn = document.querySelector('button[data-act="delete"][data-id="' + CSS.escape(state.confirmDelete.id) + '"]');
    if (oldBtn) {
      oldBtn.textContent = "移除";
      oldBtn.className = "btn btn-danger-ghost btn-xs";
    }
  }
  state.confirmDelete = { id: "", timer: 0 };
}

async function handleSourceAction(act, id, btn) {
  if (act === "default") {
    optimisticMutate({
      statusId: "poolStatus",
      apply(ov) {
        recomputeDefaultFlag(ov, id);
        ov.cacheEpoch = (ov.cacheEpoch || 1) + 1;
      },
      request: () => api("/_admin/sources/default", { method: "POST", body: JSON.stringify({ id }) }),
      successMsg: "已设为默认优先源",
      failMsg: "切换默认源失败",
    });
    return;
  }

  if (act === "reset-health") {
    optimisticMutate({
      statusId: "poolStatus",
      apply(ov) {
        const target = (ov.sources || []).find((s) => s.id === id);
        if (target?.health) {
          target.health.status = "healthy";
          target.health.cooldownRemainingMs = 0;
          target.health.consecutiveFailures = 0;
          target.health.lastError = "";
        }
      },
      request: () => api("/_admin/sources/reset-health", { method: "POST", body: JSON.stringify({ id }) }),
      successMsg: "已恢复健康状态",
      failMsg: "重置失败",
    });
    return;
  }

  if (act === "delete") {
    const kind = btn.dataset.kind;
    if (state.confirmDelete.id !== id) {
      clearDeleteConfirm();
      state.confirmDelete.id = id;
      btn.textContent = "确认移除";
      btn.className = "btn btn-danger-confirm btn-xs";
      state.confirmDelete.timer = setTimeout(clearDeleteConfirm, 3200);
      return;
    }
    clearDeleteConfirm();
    if (state.openTray.id === id) closeRowTray();
    const endpoint = kind === "native" ? "/_admin/accounts/delete" : "/_admin/relays/delete";
    optimisticMutate({
      statusId: "poolStatus",
      apply(ov) {
        ov.sources = (ov.sources || []).filter((s) => s.id !== id);
        const currentDef = (ov.sources || []).find((s) => s.isDefault)?.id || "";
        recomputeDefaultFlag(ov, currentDef);
        ov.cacheEpoch = (ov.cacheEpoch || 1) + 1;
      },
      request: () => api(endpoint, { method: "POST", body: JSON.stringify({ id }) }),
      successMsg: kind === "native" ? "原生账号已移除" : "远程桥接已移除",
      failMsg: "移除失败",
    });
    return;
  }

  if (act === "edit-relay") {
    const src = (state.overview?.sources || []).find((s) => s.id === id);
    if (src) openEditRelayDrawer(src);
    return;
  }

  if (act === "probe-relay") {
    if (state.openTray.id === id && state.openTray.kind === "probe") { closeRowTray(); return; }
    setStatus("poolStatus", "正在探测桥接", "");
    const res = await api("/_admin/relays/probe", { method: "POST", body: JSON.stringify({ id }) });
    if (res.data?.overview && state.pendingMutations === 0) {
      state.confirmedOverview = cloneObj(res.data.overview);
      renderOverview(cloneObj(res.data.overview), { skipPolicyInputs: true });
    }
    const p = res.data?.probe;
    setStatus(
      "poolStatus",
      res.ok && p?.ok ? "桥接正常 · " + p.elapsedMs + " ms" : "桥接探测异常",
      res.ok && p?.ok ? "ok" : "warn",
      3500,
    );
    openRowTray(
      id,
      "probe",
      "桥接探测结果" + (p ? " · HTTP " + p.status + " · " + p.elapsedMs + " ms" : ""),
      '<pre class="probe-code" style="padding:10px 12px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius)">' +
        highlightJson(p ?? res.data) +
      "</pre>",
    );
    return;
  }

  if (act === "check") {
    if (state.openTray.id === id && state.openTray.kind === "check") { closeRowTray(); return; }
    setStatus("poolStatus", "正在校验会话与订阅", "");
    const res = await api("/_admin/accounts/check", { method: "POST", body: JSON.stringify({ id }) });
    const ok = res.ok && res.data?.valid;
    setStatus("poolStatus", ok ? "会话有效" : (res.data?.reason || res.data?.msg || "会话异常"), ok ? "ok" : "warn", 3500);
    openRowTray(
      id,
      "check",
      ok ? "会话与订阅状态 · 有效" : "会话与订阅状态 · 异常",
      '<pre class="probe-code" style="padding:10px 12px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius)">' +
        highlightJson(res.data) +
      "</pre>",
    );
    return;
  }

  if (act === "slots") {
    if (state.openTray.id === id && state.openTray.kind === "slots") { closeRowTray(); return; }
    setStatus("poolStatus", "正在读取设备槽位", "");
    const res = await api("/_admin/accounts/slots", { method: "POST", body: JSON.stringify({ id }) });
    if (res.ok && res.data?.ok) {
      setStatus("poolStatus", "设备槽位已加载", "ok", 2200);
      renderSlotsTray(id, res.data.slots);
    } else {
      setStatus("poolStatus", res.data?.msg || "读取失败", "err", 3500);
    }
    return;
  }

  if (act === "export") {
    const res = await api("/_admin/accounts/export", { method: "POST", body: JSON.stringify({ id }) });
    if (!res.ok) { setStatus("poolStatus", res.data?.msg || "导出失败", "err", 3500); return; }
    const blob = new Blob([JSON.stringify({ device: res.data.device, session: res.data.session }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "hiro-native-account-" + id.slice(0, 8) + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus("poolStatus", "已下载凭证 JSON", "ok", 2600);
  }
}

function saveOutputConfigOptimistic(patch) {
  const nextAes = "outputAes128Cbc" in patch ? patch.outputAes128Cbc : $("capAes").checked;
  const nextX86 = "outputX86Whitebox" in patch ? patch.outputX86Whitebox : $("capX86").checked;
  if (!nextAes && !nextX86) {
    // Prevent turning off the only remaining active format immediately with zero RTT.
    if (state.overview) renderOverview(state.overview, { skipPolicyInputs: true });
    setStatus("outputStatus", "至少需保留一种输出格式开启", "warn", 2800);
    return;
  }
  const nextDef = "defaultKeyFormat" in patch
    ? patch.defaultKeyFormat
    : (state.overview?.output?.defaultKeyFormat || "x86");

  optimisticMutate({
    statusId: "outputStatus",
    apply(ov) {
      const formats = [];
      if (nextAes) formats.push("aes128cbc");
      if (nextX86) formats.push("x86");
      ov.output = {
        aes128cbc: nextAes,
        x86: nextX86,
        defaultKeyFormat: nextDef,
        keyFormats: formats.length ? formats : ["aes128cbc"],
      };
      ov.cacheEpoch = (ov.cacheEpoch || 1) + 1;
    },
    request: () =>
      api("/_admin/config", {
        method: "PUT",
        body: JSON.stringify({
          outputAes128Cbc: nextAes,
          outputX86Whitebox: nextX86,
          defaultKeyFormat: nextDef,
        }),
      }),
    successMsg: (d) => "已生效 · " + (d?.output?.keyFormats || []).join(" + "),
    failMsg: "更新输出格式失败",
  });
}

function selectProbeEndpoint(ep) {
  state.probeEndpoint = ep;
  document.querySelectorAll("#probeEndpoints .ep-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.ep === ep);
  });
  const isStatus = ep === "/status";
  $("probeParams").classList.toggle("hidden", isStatus);
  $("pWrapAdam").classList.toggle("hidden", isStatus);
  $("pWrapUri").classList.toggle("hidden", ep !== "/key");
  $("pWrapFmt").classList.toggle("hidden", ep !== "/key");
  $("pWrapRegion").classList.toggle("hidden", isStatus);
  $("pWrapLang").classList.toggle("hidden", ep !== "/lyrics");
  $("pWrapSyllable").classList.toggle("hidden", ep !== "/lyrics");
  $("probePrefetchBtn").classList.toggle("hidden", ep !== "/key");
}

async function runProbe() {
  setStatus("probeStatus", "请求中", "");
  const ep = state.probeEndpoint;
  const payload = {
    endpoint: ep,
    instance: $("probeInstance").value,
    bypassCache: $("probeBypass").checked,
  };
  if (ep !== "/status") {
    payload.adamId = $("probeAdamId").value.trim();
    payload.region = $("probeRegion").value.trim();
  }
  if (ep === "/key") {
    payload.uri = $("probeUri").value.trim();
    payload.format = $("probeFormat").value;
  }
  if (ep === "/lyrics") {
    payload.language = $("probeLang").value.trim();
    payload.syllable = $("probeSyllable").checked ? "true" : "0";
  }

  const res = await api("/_admin/probe", { method: "POST", body: JSON.stringify(payload) });
  if (!res.data) {
    setStatus("probeStatus", "HTTP " + res.status, "err", 3500);
    return;
  }
  const st = res.data.status ?? res.status;
  const stCls = st >= 200 && st < 300 ? "ok" : st >= 500 ? "err" : "warn";
  const parts = ['<span class="status-code ' + stCls + '">HTTP ' + st + "</span>"];
  if (res.data.cache) parts.push("<span>" + escapeHtml(res.data.cache) + "</span>");
  if (res.data.source) parts.push("<span>" + escapeHtml(res.data.source) + "</span>");
  if (res.data.failover) parts.push('<span class="status-code warn">EAFP 故障转移 (' + (res.data.attempts || 2) + "次)</span>");
  if (res.data.keyFormat) parts.push("<span>" + escapeHtml(res.data.keyFormat) + "</span>");
  if (typeof res.data.bytes === "number") parts.push("<span>" + fmtBytes(res.data.bytes) + "</span>");
  if (typeof res.data.elapsedMs === "number") parts.push("<span>" + res.data.elapsedMs + " ms</span>");
  $("probeMetaStrip").innerHTML = parts.join("<span>·</span>");

  const body = res.data.body ?? res.data;
  state.lastProbeRaw = JSON.stringify(body, null, 2);
  $("probeOutput").innerHTML = highlightJson(body);
  $("probeCopyBtn").classList.remove("hidden");
  setStatus("probeStatus", res.data.ok ? "测试完成" : "返回异常", res.data.ok ? "ok" : "warn", 2600);

  if (res.data.overview && state.pendingMutations === 0) {
    state.confirmedOverview = cloneObj(res.data.overview);
    renderOverview(cloneObj(res.data.overview), { skipPolicyInputs: true });
  }
}

async function loadOverviewDirect() {
  const res = await api("/_admin/overview", { method: "GET" });
  if (res.status === 503) { showView("disabled"); return; }
  if (res.status === 401) { showView("login"); $("adminPassword").focus(); return; }
  if (res.ok && res.data?.ok) {
    state.confirmedSeq = state.mutationSeq;
    state.confirmedOverview = cloneObj(res.data);
    showView("app");
    renderOverview(res.data);
  }
}

function wireEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("originCopyBtn").addEventListener("click", async () => {
    const text = $("originCopyText").textContent || location.origin;
    try {
      await navigator.clipboard.writeText(text);
      const prev = $("originCopyText").textContent;
      $("originCopyText").textContent = "已复制地址";
      setTimeout(() => { $("originCopyText").textContent = prev; }, 1400);
    } catch {}
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllDrawers();
      closeRowTray();
      clearDeleteConfirm();
    }
  });

  document.querySelectorAll("[data-close-drawers]").forEach((btn) => {
    btn.addEventListener("click", closeAllDrawers);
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
      await loadOverviewDirect();
    } else {
      setStatus("loginStatus", res.data?.msg || "登录失败", "err");
    }
  });

  $("logoutBtn").addEventListener("click", async () => {
    await api("/_admin/auth/logout", { method: "POST", body: "{}" });
    state.overview = null;
    state.confirmedOverview = null;
    state.renderedSourceIds = "";
    showView("login");
    $("adminPassword").focus();
  });

  // Optimistic Routing Strategy Switch (0ms response!)
  const setStrategy = (nextStrategy) => {
    if (state.overview?.routingStrategy === nextStrategy) return;
    optimisticMutate({
      statusId: "routingStatus",
      apply(ov) { ov.routingStrategy = nextStrategy; },
      request: () => api("/_admin/config", { method: "PUT", body: JSON.stringify({ routingStrategy: nextStrategy }) }),
      successMsg: nextStrategy === "round-robin" ? "已切至 EAFP 负载均衡" : "已切至主备故障转移",
      failMsg: "切换策略失败",
    });
  };
  $("stratRRBtn").addEventListener("click", () => setStrategy("round-robin"));
  $("stratFailoverBtn").addEventListener("click", () => setStrategy("failover"));

  // Optimistic Reset All Health Cooldowns
  $("resetAllHealthBtn").addEventListener("click", () => {
    optimisticMutate({
      statusId: "poolStatus",
      apply(ov) {
        (ov.sources || []).forEach((s) => {
          if (s.health) {
            s.health.status = "healthy";
            s.health.cooldownRemainingMs = 0;
            s.health.consecutiveFailures = 0;
            s.health.lastError = "";
          }
        });
      },
      request: () => api("/_admin/sources/reset-health", { method: "POST", body: "{}" }),
      successMsg: "已重置所有源冷却状态",
      failMsg: "重置失败",
    });
  });

  $("toggleLoginDrawer").addEventListener("click", () => toggleDrawer("loginDrawer", "toggleLoginDrawer"));
  $("toggleRelayDrawer").addEventListener("click", () => {
    $("relayBridgeForm").reset();
    $("relayEditId").value = "";
    toggleDrawer("relayDrawer", "toggleRelayDrawer");
  });
  $("toggleImportDrawer").addEventListener("click", () => toggleDrawer("importDrawer", "toggleImportDrawer"));

  $("impFileBtn").addEventListener("click", () => $("impFileInput").click());
  $("impFileInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.device) $("impDevice").value = JSON.stringify(parsed.device, null, 2);
      if (parsed.session) $("impSession").value = JSON.stringify(parsed.session, null, 2);
      setStatus("poolStatus", "已解析合并凭证文件", "ok", 2200);
    } catch {
      setStatus("poolStatus", "文件不是合法 JSON", "err", 3000);
    }
    e.target.value = "";
  });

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
        setStatus("poolStatus", "请输入受信任设备上的 6 位验证码", "warn");
        return;
      }
      if (res.ok && res.data?.ok) {
        $("nativeLoginForm").reset();
        closeAllDrawers();
        if (res.data.overview) {
          state.confirmedOverview = cloneObj(res.data.overview);
          renderOverview(cloneObj(res.data.overview));
        }
        setStatus("poolStatus", "原生账号已加入源池", "ok", 3000);
        return;
      }
      setStatus("poolStatus", res.data?.msg || "登录失败", "err", 4000);
    } finally {
      $("nativeLoginSubmit").disabled = false;
    }
  });

  $("relayBridgeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatus("poolStatus", "正在保存桥接", "");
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
        if (res.data.overview) {
          state.confirmedOverview = cloneObj(res.data.overview);
          renderOverview(cloneObj(res.data.overview));
        }
        const r = res.data.relay?.regions?.length ? " · " + res.data.relay.regions.join(", ").toUpperCase() : "";
        setStatus("poolStatus", "远程桥接已保存" + r, "ok", 3000);
      } else {
        setStatus("poolStatus", res.data?.msg || "保存失败", "err", 4000);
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
      setStatus("poolStatus", "device.json 或 session.json 不是合法 JSON", "err", 3500);
      return;
    }
    setStatus("poolStatus", "正在导入凭证", "");
    $("nativeImportSubmit").disabled = true;
    try {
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
        if (res.data.overview) {
          state.confirmedOverview = cloneObj(res.data.overview);
          renderOverview(cloneObj(res.data.overview));
        }
        setStatus("poolStatus", "原生账号已导入", "ok", 3000);
      } else {
        setStatus("poolStatus", res.data?.msg || "导入失败", "err", 4000);
      }
    } finally {
      $("nativeImportSubmit").disabled = false;
    }
  });

  // Optimistic Output Switches
  $("capAes").addEventListener("change", () => saveOutputConfigOptimistic({ outputAes128Cbc: $("capAes").checked }));
  $("capX86").addEventListener("change", () => saveOutputConfigOptimistic({ outputX86Whitebox: $("capX86").checked }));
  $("defFmtX86").addEventListener("click", () => {
    if (state.overview?.output?.defaultKeyFormat !== "x86") saveOutputConfigOptimistic({ defaultKeyFormat: "x86" });
  });
  $("defFmtAes").addEventListener("click", () => {
    if (state.overview?.output?.defaultKeyFormat !== "aes128cbc") saveOutputConfigOptimistic({ defaultKeyFormat: "aes128cbc" });
  });

  // Live Endpoint Inspector
  document.querySelectorAll("#probeEndpoints .ep-btn").forEach((btn) => {
    btn.addEventListener("click", () => selectProbeEndpoint(btn.dataset.ep));
  });
  $("probeRunBtn").addEventListener("click", runProbe);
  ["probeAdamId", "probeUri", "probeRegion", "probeLang"].forEach((id) => {
    $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runProbe(); } });
  });
  $("probePrefetchBtn").addEventListener("click", () => {
    selectProbeEndpoint("/key");
    $("probeAdamId").value = "0";
    $("probeUri").value = "skd://itunes.apple.com/P000000000/s1/e1";
  });
  $("probeCopyBtn").addEventListener("click", async () => {
    if (!state.lastProbeRaw) return;
    try {
      await navigator.clipboard.writeText(state.lastProbeRaw);
      $("probeCopyBtn").textContent = "已复制";
      setTimeout(() => { $("probeCopyBtn").textContent = "复制 JSON"; }, 1400);
    } catch {}
  });

  // Optimistic Cache Purge
  $("purgeCacheBtn").addEventListener("click", () => {
    optimisticMutate({
      statusId: "cacheStatus",
      apply(ov) {
        if (ov.metrics?.cache) {
          ov.metrics.cache.memoryEntries = 0;
          ov.metrics.cache.sqliteEntries = 0;
          ov.metrics.cache.sqliteBytes = 0;
        }
        ov.cacheEpoch = (ov.cacheEpoch || 1) + 1;
      },
      request: () => api("/_admin/cache/purge", { method: "POST", body: "{}" }),
      successMsg: (d) => "已清理 " + (d?.deletedEntries ?? 0) + " 条（Epoch #" + d?.cacheEpoch + "）",
      failMsg: "清理失败",
    });
  });

  // Optimistic Policy Save
  $("policyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const payload = {
      allowedOrigins: $("cfgOrigins").value.trim(),
      enforceOrigin: $("cfgEnforceOrigin").checked,
      ipPerMinute: Number($("cfgIpMin").value) || 60,
      ipPerDay: Number($("cfgIpDay").value) || 1000,
      ipConcurrency: Number($("cfgIpConc").value) || 4,
      globalConcurrency: Number($("cfgGlobalConc").value) || 12,
      globalPerMinute: Number($("cfgGlobalMin").value) || 600,
    };
    optimisticMutate({
      statusId: "policyStatus",
      apply(ov) {
        ov.access = { allowedOrigins: payload.allowedOrigins, enforceOrigin: payload.enforceOrigin };
        ov.overrides = { ...ov.overrides, ...payload };
        ov.limits = {
          ipPerMinute: payload.ipPerMinute,
          ipPerDay: payload.ipPerDay,
          ipConcurrency: payload.ipConcurrency,
          globalConcurrency: payload.globalConcurrency,
          globalPerMinute: payload.globalPerMinute,
        };
      },
      request: () => api("/_admin/config", { method: "PUT", body: JSON.stringify(payload) }),
      successMsg: "策略已保存",
      failMsg: "保存失败",
    });
  });
}

async function boot() {
  initTheme();
  initEyeButtons();
  selectProbeEndpoint("/status");
  wireEvents();

  if (document.documentElement.dataset.adminEnabled !== "1") {
    showView("disabled");
    return;
  }
  if (document.documentElement.dataset.adminAuth !== "1") {
    showView("login");
    $("adminPassword").focus();
    return;
  }
  // Authenticated via HttpOnly cookie / CF Access: load overview in 1 RTT.
  await loadOverviewDirect();
}

boot();
</script>
</body>
</html>`;
}
