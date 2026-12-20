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
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='8' fill='%230b57d0'/%3E%3Cpath d='M6 15.5V8.5M10 17.5V6.5M14 14.5V9.5M18 16.5V7.5' stroke='white' stroke-width='2.1' stroke-linecap='round'/%3E%3C/svg%3E" />
<style>
  /* ── Material 3 Expressive + Analytics Tonal Tokens ── */
  :root {
    color-scheme: light dark;
    --bg: #eef2f7;
    --surface-low: #f6f8fc;
    --surface: #ffffff;
    --surface-high: #e6ecf5;
    --surface-highest: #dae3f0;
    --dock-bg: rgba(255, 255, 255, 0.84);
    --dock-border: rgba(15, 23, 42, 0.08);
    --fg: #181a1f;
    --fg-secondary: #484c56;
    --fg-muted: #656a76;
    --outline: rgba(100, 110, 128, 0.34);
    --outline-soft: rgba(15, 23, 42, 0.07);

    --primary: #0b57d0;
    --primary-hover: #0847b0;
    --on-primary: #ffffff;
    --primary-container: #d3e3fd;
    --on-primary-container: #041e49;
    --secondary-container: #dfe9f8;
    --on-secondary-container: #142c50;

    --emerald: #137333;
    --emerald-soft: rgba(19, 115, 51, 0.14);
    --emerald-tick: #1e8e3e;
    --ok: #137333;
    --ok-container: #ceead6;
    --on-ok-container: #0a3818;
    --info: #0b57d0;
    --warn: #a15c00;
    --warn-container: #fef0c7;
    --on-warn-container: #4a2a00;
    --err: #b3261e;
    --err-container: #f9dedc;
    --on-err-container: #410e0b;

    --shadow-soft: 0 1px 2px rgba(15, 23, 42, 0.04), 0 8px 24px rgba(15, 23, 42, 0.035);
    --shadow-pill: 0 1px 3px rgba(15, 23, 42, 0.06);
    --shadow-dock: 0 10px 34px rgba(15, 23, 42, 0.12), 0 2px 8px rgba(15, 23, 42, 0.06);

    --r-xl: 30px;
    --r-lg: 26px;
    --r-md: 18px;
    --r-seam: 8px;
    --r-pill: 9999px;

    --ease: cubic-bezier(0.2, 0, 0, 1);
    --mono: ui-monospace, "Google Sans Mono", SFMono-Regular, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
    --sans: "Google Sans", "Product Sans", -apple-system, BlinkMacSystemFont, "SF Pro Rounded", "SF Pro Text", "Inter", "PingFang SC", "Noto Sans SC", sans-serif;
  }

  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0d1015;
      --surface-low: #13171f;
      --surface: #181d26;
      --surface-high: #222936;
      --surface-highest: #2c3545;
      --dock-bg: rgba(24, 29, 38, 0.82);
      --dock-border: rgba(255, 255, 255, 0.1);
      --fg: #e8ebf2;
      --fg-secondary: #b7becd;
      --fg-muted: #848c9e;
      --outline: rgba(142, 150, 168, 0.36);
      --outline-soft: rgba(255, 255, 255, 0.065);

      --primary: #a8c7fa;
      --primary-hover: #bed5fc;
      --on-primary: #062e6f;
      --primary-container: #1b3a6b;
      --on-primary-container: #d3e3fd;
      --secondary-container: #243044;
      --on-secondary-container: #d6e4fc;

      --emerald: #4ade80;
      --emerald-soft: rgba(74, 222, 128, 0.16);
      --emerald-tick: #34d399;
      --ok: #5ee290;
      --ok-container: #133823;
      --on-ok-container: #bbf7d0;
      --info: #8ab4f8;
      --warn: #fdd663;
      --warn-container: #423107;
      --on-warn-container: #fde49c;
      --err: #f2b8b5;
      --err-container: #551b18;
      --on-err-container: #f9dedc;

      --shadow-soft: none;
      --shadow-pill: none;
      --shadow-dock: 0 14px 40px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    }
  }

  :root[data-theme="dark"] {
    color-scheme: dark;
    --bg: #0d1015;
    --surface-low: #13171f;
    --surface: #181d26;
    --surface-high: #222936;
    --surface-highest: #2c3545;
    --dock-bg: rgba(24, 29, 38, 0.82);
    --dock-border: rgba(255, 255, 255, 0.1);
    --fg: #e8ebf2;
    --fg-secondary: #b7becd;
    --fg-muted: #848c9e;
    --outline: rgba(142, 150, 168, 0.36);
    --outline-soft: rgba(255, 255, 255, 0.065);

    --primary: #a8c7fa;
    --primary-hover: #bed5fc;
    --on-primary: #062e6f;
    --primary-container: #1b3a6b;
    --on-primary-container: #d3e3fd;
    --secondary-container: #243044;
    --on-secondary-container: #d6e4fc;

    --emerald: #4ade80;
    --emerald-soft: rgba(74, 222, 128, 0.16);
    --emerald-tick: #34d399;
    --ok: #5ee290;
    --ok-container: #133823;
    --on-ok-container: #bbf7d0;
    --info: #8ab4f8;
    --warn: #fdd663;
    --warn-container: #423107;
    --on-warn-container: #fde49c;
    --err: #f2b8b5;
    --err-container: #551b18;
    --on-err-container: #f9dedc;

    --shadow-soft: none;
    --shadow-pill: none;
    --shadow-dock: 0 14px 40px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08);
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
    outline: 2px solid var(--primary);
    outline-offset: 2px;
  }

  /* ── Clean Minimal Top Strip (No Navigation Clutter!) ── */
  .topbar {
    max-width: 1120px;
    margin: 0 auto;
    height: 68px;
    padding: 0 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .brand-glyph {
    width: 38px;
    height: 38px;
    border-radius: 14px;
    corner-shape: superellipse(1.6);
    background: var(--primary-container);
    color: var(--on-primary-container);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .brand-title {
    font-size: 16.5px;
    font-weight: 600;
    letter-spacing: -0.015em;
    margin: 0;
    white-space: nowrap;
  }
  .origin-copy {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: var(--surface);
    color: var(--fg-secondary);
    font-family: var(--mono);
    font-size: 12px;
    height: 32px;
    padding: 0 13px;
    border-radius: var(--r-pill);
    cursor: pointer;
    min-width: 0;
    max-width: 248px;
    box-shadow: var(--shadow-pill);
    transition: background 0.16s var(--ease), color 0.16s var(--ease);
  }
  .origin-copy:hover { background: var(--surface-high); color: var(--fg); }
  .origin-copy-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .topbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .epoch-chip {
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    color: var(--fg-muted);
    background: var(--surface);
    height: 34px;
    padding: 0 14px;
    border-radius: var(--r-pill);
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
    box-shadow: var(--shadow-pill);
  }
  .icon-btn {
    width: 38px;
    height: 38px;
    border-radius: var(--r-pill);
    border: 0;
    background: var(--surface);
    color: var(--fg-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    box-shadow: var(--shadow-pill);
    transition: background 0.16s var(--ease), color 0.16s var(--ease), transform 0.12s var(--ease);
  }
  .icon-btn:hover { background: var(--surface-high); color: var(--fg); }
  .icon-btn:active { transform: scale(0.95); }

  @media (max-width: 720px) {
    .topbar { padding: 0 16px; height: 60px; }
    .origin-copy { display: none; }
  }

  /* ── Floating Bottom Capsule Navigation Dock ── */
  .bottom-dock {
    position: fixed;
    left: 50%;
    bottom: 20px;
    transform: translateX(-50%);
    z-index: 40;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 6px;
    background: var(--dock-bg);
    border: 1px solid var(--dock-border);
    border-radius: var(--r-pill);
    backdrop-filter: blur(22px) saturate(160%);
    -webkit-backdrop-filter: blur(22px) saturate(160%);
    box-shadow: var(--shadow-dock);
  }
  .dock-btn {
    border: 0;
    background: transparent;
    color: var(--fg-secondary);
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 42px;
    padding: 0 18px;
    border-radius: var(--r-pill);
    font-size: 13.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.18s var(--ease), color 0.18s var(--ease), transform 0.12s var(--ease);
  }
  .dock-btn:hover {
    color: var(--fg);
    background: color-mix(in srgb, var(--surface-high) 70%, transparent);
  }
  .dock-btn:active { transform: scale(0.97); }
  .dock-btn.active {
    background: var(--primary-container);
    color: var(--on-primary-container);
  }
  @media (max-width: 560px) {
    .bottom-dock { bottom: 14px; padding: 5px; gap: 2px; max-width: calc(100vw - 24px); }
    .dock-btn { height: 40px; padding: 0 13px; gap: 6px; font-size: 12.5px; }
  }

  /* ── Main Shell (Extra Bottom Clearance for Floating Dock) ── */
  .shell {
    max-width: 1120px;
    margin: 0 auto;
    padding: 6px 24px 116px;
  }
  @media (max-width: 720px) {
    .shell { padding: 4px 16px 104px; }
  }

  /* ── Open Frameless Login Stage (U-01) ── */
  .auth-stage {
    max-width: 440px;
    margin: 86px auto 0;
  }
  .auth-mark {
    width: 54px;
    height: 54px;
    border-radius: 19px;
    corner-shape: superellipse(1.6);
    background: var(--primary-container);
    color: var(--on-primary-container);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 20px;
  }
  .auth-title {
    font-size: 26px;
    font-weight: 600;
    letter-spacing: -0.02em;
    margin: 0 0 8px;
  }
  .auth-sub { color: var(--fg-secondary); font-size: 14px; margin: 0 0 28px; }
  .auth-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 22px;
  }

  /* ── Layout Primitives ── */
  .stack { display: flex; flex-direction: column; gap: 20px; }
  .section-block { display: flex; flex-direction: column; gap: 10px; }
  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 6px;
    min-height: 36px;
    flex-wrap: wrap;
  }
  .section-header-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex-wrap: wrap;
  }
  .section-title { font-size: 15px; font-weight: 600; margin: 0; white-space: nowrap; }

  .inline-status {
    font-size: 12.5px;
    line-height: 18px;
    min-height: 18px;
    color: var(--fg-muted);
    white-space: nowrap;
    transition: color 0.16s var(--ease);
  }
  .inline-status.ok { color: var(--ok); }
  .inline-status.warn { color: var(--warn); }
  .inline-status.err { color: var(--err); }

  /* ── Sculpted Continuous-Curve Surfaces ── */
  .surface-card {
    background: var(--surface);
    border-radius: var(--r-xl);
    corner-shape: superellipse(1.55);
    box-shadow: var(--shadow-soft);
    overflow: hidden;
  }

  /* ── Overview Dashboard: Hero KPI + Endpoint Mix ── */
  .overview-top {
    display: grid;
    grid-template-columns: 1.45fr 1fr;
    gap: 16px;
  }
  @media (max-width: 900px) {
    .overview-top { grid-template-columns: 1fr; }
  }

  .hero-card {
    background: var(--surface);
    border-radius: var(--r-xl);
    corner-shape: superellipse(1.55);
    padding: 24px 26px;
    box-shadow: var(--shadow-soft);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 18px;
    min-width: 0;
  }
  .hero-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .hero-eyebrow { font-size: 13px; font-weight: 500; color: var(--fg-secondary); }

  .range-pills {
    display: inline-flex;
    gap: 3px;
    padding: 3px;
    background: var(--surface-high);
    border-radius: var(--r-pill);
  }
  .range-btn {
    border: 0;
    background: transparent;
    color: var(--fg-secondary);
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 500;
    height: 28px;
    padding: 0 12px;
    border-radius: var(--r-pill);
    cursor: pointer;
    transition: background 0.16s var(--ease), color 0.16s var(--ease);
  }
  .range-btn:hover { color: var(--fg); }
  .range-btn.active {
    background: var(--primary-container);
    color: var(--on-primary-container);
  }

  .hero-figure-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .hero-number {
    font-family: var(--sans);
    font-variant-numeric: tabular-nums;
    font-size: 52px;
    font-weight: 500;
    line-height: 1.02;
    letter-spacing: -0.035em;
    color: var(--fg);
  }
  .hero-dec { color: var(--fg-muted); font-weight: 400; }
  .hero-unit {
    font-family: var(--mono);
    font-size: 12.5px;
    color: var(--fg-muted);
    margin-left: 8px;
    letter-spacing: 0.02em;
  }
  .hero-delta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    font-size: 13px;
    font-weight: 500;
    color: var(--emerald);
    background: var(--emerald-soft);
    padding: 5px 12px;
    border-radius: var(--r-pill);
  }

  /* Segmented Vertical Tick Bar (Candela-Inspired Cache Ratio Ruler!) */
  .tick-ruler {
    display: grid;
    grid-template-columns: repeat(48, 1fr);
    gap: 3px;
    height: 22px;
    align-items: stretch;
  }
  @media (max-width: 560px) {
    .tick-ruler { gap: 2px; height: 18px; }
    .hero-card, .pulse-card, .chart-card { padding: 18px; border-radius: 24px; }
    .hero-number { font-size: 40px; }
  }
  .tick-bar {
    border-radius: var(--r-pill);
    background: var(--surface-high);
    transition: background 0.25s var(--ease);
  }
  .tick-bar.edge { background: var(--emerald-tick); }
  .tick-bar.do { background: var(--primary); }
  .tick-bar.origin { background: color-mix(in srgb, var(--fg-muted) 42%, var(--surface-high)); }

  .hero-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    font-size: 12.5px;
    color: var(--fg-secondary);
    font-variant-numeric: tabular-nums;
  }
  .legend-row { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .legend-item { display: inline-flex; align-items: center; gap: 6px; }
  .legend-swatch { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .legend-swatch.edge { background: var(--emerald-tick); }
  .legend-swatch.do { background: var(--primary); }
  .legend-swatch.origin { background: var(--fg-muted); opacity: 0.65; }

  /* Right Pulse & Endpoint Mix Card */
  .pulse-card {
    background: var(--surface);
    border-radius: var(--r-xl);
    corner-shape: superellipse(1.55);
    padding: 24px 26px;
    box-shadow: var(--shadow-soft);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 16px;
    min-width: 0;
  }
  .ep-bars { display: flex; flex-direction: column; gap: 11px; }
  .ep-bar-row { display: flex; flex-direction: column; gap: 5px; }
  .ep-bar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: var(--mono);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .ep-bar-track {
    height: 7px;
    border-radius: var(--r-pill);
    background: var(--surface-high);
    overflow: hidden;
  }
  .ep-bar-fill {
    height: 100%;
    border-radius: var(--r-pill);
    background: var(--primary);
    transition: width 0.28s var(--ease);
  }
  .ep-bar-fill.key { background: var(--emerald-tick); }
  .ep-bar-fill.m3u8 { background: var(--primary); }
  .ep-bar-fill.lyrics { background: var(--warn); }
  .ep-bar-fill.status { background: var(--fg-muted); }

  .pulse-foot {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--outline-soft);
  }
  .mini-kv-k { font-size: 11.5px; color: var(--fg-muted); }
  .mini-kv-v {
    margin-top: 2px;
    font-family: var(--mono);
    font-size: 13.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* ── Overview Row 2: Interactive Trend Chart + Top Source Cards ── */
  .overview-mid {
    display: grid;
    grid-template-columns: 1.5fr 1fr;
    gap: 16px;
    align-items: stretch;
  }
  @media (max-width: 960px) {
    .overview-mid { grid-template-columns: 1fr; }
  }

  .chart-card {
    background: var(--surface);
    border-radius: var(--r-xl);
    corner-shape: superellipse(1.55);
    padding: 22px 24px 18px;
    box-shadow: var(--shadow-soft);
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .chart-stage {
    position: relative;
    width: 100%;
    height: 226px;
    user-select: none;
    overflow: hidden;
  }
  .chart-svg { width: 100%; height: 100%; display: block; }
  .chart-tooltip {
    position: absolute;
    top: 8px;
    left: 0;
    pointer-events: none;
    background: var(--fg);
    color: var(--bg);
    font-family: var(--mono);
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    padding: 6px 12px;
    border-radius: var(--r-pill);
    white-space: nowrap;
    opacity: 0;
    transform: translate(-50%, 0);
    transition: opacity 0.14s var(--ease);
    z-index: 5;
  }
  .chart-tooltip.visible { opacity: 1; }

  /* Top Source Performance Vertical Cards (Candela-Inspired!) */
  .top-sources-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  @media (max-width: 640px) {
    .top-sources-grid { grid-template-columns: 1fr; }
  }
  .src-perf-card {
    background: var(--surface);
    border-radius: var(--r-lg);
    corner-shape: superellipse(1.55);
    padding: 20px 18px 18px;
    box-shadow: var(--shadow-soft);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 16px;
    cursor: pointer;
    border: 0;
    text-align: left;
    min-width: 0;
    transition: background 0.16s var(--ease), transform 0.16s var(--ease);
  }
  .src-perf-card:hover { background: var(--surface-high); transform: translateY(-2px); }
  .src-perf-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .src-avatar {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--primary-container);
    color: var(--on-primary-container);
    font-family: var(--mono);
    font-size: 12.5px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .src-avatar.native { background: var(--ok-container); color: var(--on-ok-container); }
  .src-perf-name {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--fg);
    margin-top: 10px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .src-perf-sub {
    font-size: 12px;
    color: var(--fg-muted);
    margin-top: 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .src-perf-share { font-size: 12px; color: var(--fg-secondary); font-variant-numeric: tabular-nums; }
  .src-perf-val {
    margin-top: 2px;
    font-family: var(--mono);
    font-size: 20px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    color: var(--fg);
  }
  .mini-ticks {
    display: grid;
    grid-template-columns: repeat(16, 1fr);
    gap: 2.5px;
    height: 14px;
    margin-top: 10px;
  }
  .mini-tick { border-radius: var(--r-pill); background: var(--surface-high); }
  .mini-tick.ok { background: var(--emerald-tick); }
  .mini-tick.fail { background: var(--warn); }

  /* ── Strategy Bar & Material 3 Pill Segmented Control ── */
  .strategy-bar {
    padding: 20px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    flex-wrap: wrap;
  }
  .strategy-copy { min-width: 240px; flex: 1; }
  .strategy-head { display: flex; align-items: center; gap: 10px; min-height: 22px; }
  .strategy-desc { margin: 4px 0 0; font-size: 13px; color: var(--fg-secondary); }
  @media (max-width: 740px) {
    .strategy-bar { flex-direction: column; align-items: stretch; gap: 14px; padding: 18px; }
    .strategy-copy { min-width: 0; }
    .strategy-bar .seg-track { width: 100%; }
  }

  .seg-track {
    position: relative;
    display: inline-grid;
    grid-template-columns: 1fr 1fr;
    padding: 4px;
    background: var(--surface-high);
    border-radius: var(--r-pill);
    flex-shrink: 0;
  }
  .seg-thumb {
    position: absolute;
    top: 4px;
    left: 4px;
    width: calc(50% - 4px);
    height: calc(100% - 8px);
    background: var(--primary-container);
    border-radius: var(--r-pill);
    transition: transform 0.2s var(--ease);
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
    height: 36px;
    padding: 0 18px;
    border-radius: var(--r-pill);
    cursor: pointer;
    white-space: nowrap;
    transition: color 0.18s var(--ease);
  }
  .seg-btn:hover { color: var(--fg); }
  .seg-btn.active { color: var(--on-primary-container); }

  /* ── Material 3 Expressive Grouped List ── */
  .m3-group { display: flex; flex-direction: column; gap: 3px; }
  .m3-item {
    background: var(--surface);
    border-radius: var(--r-seam);
    corner-shape: superellipse(1.55);
    box-shadow: var(--shadow-soft);
    transition: border-radius 0.22s var(--ease), margin 0.22s var(--ease), background 0.16s var(--ease);
  }
  .m3-group > .m3-item:first-child {
    border-top-left-radius: var(--r-lg);
    border-top-right-radius: var(--r-lg);
  }
  .m3-group > .m3-item:last-child {
    border-bottom-left-radius: var(--r-lg);
    border-bottom-right-radius: var(--r-lg);
  }
  .m3-item.tray-expanded { border-radius: var(--r-lg); margin: 5px 0; }
  .m3-group > .m3-item.tray-expanded:first-child { margin-top: 0; }
  .m3-group > .m3-item.tray-expanded:last-child { margin-bottom: 0; }

  /* ── Pill Buttons ── */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 40px;
    padding: 0 20px;
    border-radius: var(--r-pill);
    border: 0;
    background: var(--secondary-container);
    color: var(--on-secondary-container);
    font-size: 13.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s var(--ease), color 0.15s var(--ease), transform 0.12s var(--ease);
  }
  .btn:hover:not(:disabled) { background: var(--surface-highest); }
  .btn:active:not(:disabled) { transform: scale(0.97); }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-primary { background: var(--primary); color: var(--on-primary); }
  .btn-primary:hover:not(:disabled) { background: var(--primary-hover); }
  .btn-tonal { background: var(--surface); color: var(--fg); box-shadow: var(--shadow-pill); }
  .btn-tonal:hover:not(:disabled) { background: var(--surface-high); }
  .btn-ghost { background: transparent; color: var(--fg-secondary); }
  .btn-ghost:hover:not(:disabled) { background: var(--surface-high); color: var(--fg); }
  .btn-danger-ghost { background: transparent; color: var(--fg-muted); }
  .btn-danger-ghost:hover:not(:disabled) { background: var(--err-container); color: var(--on-err-container); }
  .btn-danger-confirm { background: var(--err-container); color: var(--on-err-container); }
  .btn-danger-confirm:hover:not(:disabled) { background: var(--err); color: #ffffff; }
  .btn-sm { height: 34px; padding: 0 15px; font-size: 13px; }
  .btn-xs { height: 30px; padding: 0 11px; font-size: 12.5px; }
  .btn-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

  /* ── Material 3 Expressive Switch ── */
  .switch {
    position: relative;
    display: inline-block;
    width: 48px;
    height: 28px;
    flex-shrink: 0;
  }
  .switch input { position: absolute; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
  .slider {
    position: absolute;
    inset: 0;
    background: var(--surface-high);
    border: 2px solid var(--outline);
    border-radius: var(--r-pill);
    pointer-events: none;
    transition: background 0.18s var(--ease), border-color 0.18s var(--ease);
  }
  .slider::before {
    content: "";
    position: absolute;
    width: 14px;
    height: 14px;
    left: 5px;
    top: 5px;
    background: var(--fg-muted);
    border-radius: 50%;
    transition: transform 0.2s var(--ease), width 0.18s var(--ease), height 0.18s var(--ease), left 0.18s var(--ease), top 0.18s var(--ease), background 0.18s var(--ease);
  }
  .switch input:checked + .slider { background: var(--primary); border-color: var(--primary); }
  .switch input:checked + .slider::before {
    width: 20px;
    height: 20px;
    left: 2px;
    top: 2px;
    transform: translateX(20px);
    background: var(--on-primary);
  }
  .switch input:focus-visible + .slider { outline: 2px solid var(--primary); outline-offset: 2px; }

  /* ── Smooth In-Place Creation Drawers ── */
  .drawer {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    transition: grid-template-rows 0.24s var(--ease), opacity 0.18s var(--ease), margin 0.24s var(--ease);
    margin: 0;
  }
  .drawer.open { grid-template-rows: 1fr; opacity: 1; margin: 4px 0 6px; }
  .drawer-inner { overflow: hidden; }
  .drawer-card {
    background: var(--surface);
    border-radius: var(--r-lg);
    corner-shape: superellipse(1.55);
    padding: 22px 24px;
    box-shadow: var(--shadow-soft);
  }

  /* ── Material 3 Filled Rounded Inputs ── */
  .field { margin-bottom: 16px; }
  .field:last-child { margin-bottom: 0; }
  .field-label { display: block; font-size: 13px; font-weight: 500; color: var(--fg); margin-bottom: 3px; }
  .field-help { font-size: 12px; color: var(--fg-muted); margin: 0 0 8px; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
  @media (max-width: 640px) { .grid-2, .grid-3 { grid-template-columns: 1fr; } }

  input[type="text"],
  input[type="password"],
  input[type="email"],
  input[type="number"],
  select,
  textarea {
    width: 100%;
    height: 44px;
    padding: 0 16px;
    background: var(--surface-high);
    color: var(--fg);
    border: 2px solid transparent;
    border-radius: var(--r-md);
    corner-shape: superellipse(1.45);
    font-size: 14px;
    outline: none;
    transition: background 0.16s var(--ease), border-color 0.16s var(--ease);
  }
  input:hover:not(:focus), select:hover:not(:focus), textarea:hover:not(:focus) { background: var(--surface-highest); }
  input:focus, select:focus, textarea:focus { background: var(--surface-low); border-color: var(--primary); }
  select {
    appearance: none;
    -webkit-appearance: none;
    padding-right: 36px;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23808694' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 14px center;
    cursor: pointer;
  }
  textarea {
    height: auto;
    min-height: 104px;
    padding: 12px 16px;
    font-family: var(--mono);
    font-size: 12.5px;
    resize: vertical;
  }
  .mono-input { font-family: var(--mono); font-size: 13px; font-variant-numeric: tabular-nums; }
  .num-input { font-family: var(--mono); font-size: 14px; font-variant-numeric: tabular-nums; text-align: right; }

  .input-unit-wrap { position: relative; display: flex; align-items: center; }
  .input-unit-wrap input { padding-right: 54px; }
  .input-unit { position: absolute; right: 16px; font-size: 12.5px; color: var(--fg-muted); pointer-events: none; }

  .secret-wrap { position: relative; display: flex; align-items: center; }
  .secret-wrap input { padding-right: 46px; }
  .eye-btn {
    position: absolute;
    right: 6px;
    width: 34px;
    height: 34px;
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    border-radius: var(--r-pill);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.14s var(--ease), color 0.14s var(--ease);
  }
  .eye-btn:hover { background: var(--surface-highest); color: var(--fg); }

  .form-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 18px;
    flex-wrap: wrap;
  }
  .inline-switch-label {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    font-size: 13.5px;
    color: var(--fg-secondary);
    cursor: pointer;
    user-select: none;
  }

  /* ── Source Pool Rows ── */
  .source-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 18px 22px;
  }
  .source-item.disabled .source-identity { opacity: 0.74; }
  .source-item.disabled .src-name { color: var(--fg-secondary); }

  .source-identity {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    min-width: 0;
    flex: 1;
    transition: opacity 0.18s var(--ease);
  }
  .health-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    margin-top: 6px;
    flex-shrink: 0;
    background: var(--ok);
  }
  .health-dot.cooldown { background: var(--warn); }
  .health-dot.degraded { background: var(--err); }
  .health-dot.off { background: var(--fg-muted); opacity: 0.5; }

  .src-text { min-width: 0; flex: 1; }
  .src-title-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .src-name { font-size: 14.5px; font-weight: 500; color: var(--fg); }
  .src-tag-native { font-size: 12px; font-weight: 500; color: var(--ok); }
  .src-tag-relay { font-size: 12px; font-weight: 500; color: var(--info); }
  .src-tag-default { font-size: 12px; font-weight: 600; color: var(--primary); }
  .src-tag-limit { font-family: var(--mono); font-size: 11.5px; font-weight: 500; color: var(--fg-secondary); background: var(--surface-high); padding: 1px 8px; border-radius: var(--r-pill); font-variant-numeric: tabular-nums; }
  .src-tag-warn { font-size: 12px; font-weight: 500; color: var(--warn); font-variant-numeric: tabular-nums; }
  .src-tag-err { font-size: 12px; font-weight: 500; color: var(--err); font-variant-numeric: tabular-nums; }

  .inline-reset-link {
    border: 0;
    background: var(--surface-high);
    color: var(--fg-secondary);
    font-size: 12px;
    font-weight: 500;
    height: 24px;
    padding: 0 10px;
    border-radius: var(--r-pill);
    cursor: pointer;
    transition: background 0.14s var(--ease), color 0.14s var(--ease);
  }
  .inline-reset-link:hover { background: var(--surface-highest); color: var(--fg); }

  .src-meta {
    margin-top: 4px;
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-secondary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .source-controls { display: flex; align-items: center; gap: 3px; flex-shrink: 0; }
  .star-btn {
    width: 32px;
    height: 32px;
    border: 0;
    background: transparent;
    color: var(--fg-muted);
    border-radius: var(--r-pill);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: color 0.15s var(--ease), background 0.15s var(--ease);
  }
  .star-btn:hover:not(:disabled) { background: var(--surface-high); color: var(--fg); }
  .star-btn.is-default { color: var(--primary); cursor: default; opacity: 1; }
  .star-btn:disabled:not(.is-default) { opacity: 0.45; cursor: not-allowed; }
  .controls-sep { width: 1px; height: 18px; background: var(--outline-soft); margin: 0 8px; }

  @media (max-width: 820px) {
    .section-header { padding: 0 2px; }
    .pool-add-row { width: 100%; display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
    .pool-add-row .btn { min-width: 0 !important; padding: 0 10px; font-size: 12.5px; }
    .source-row { flex-direction: column; align-items: stretch; gap: 12px; padding: 16px 18px; }
    .src-meta { white-space: normal; overflow: visible; text-overflow: unset; line-height: 1.5; }
    .source-controls { justify-content: space-between; flex-wrap: nowrap; gap: 2px; }
    .source-controls .btn-xs { padding: 0 7px; min-width: 0 !important; font-size: 12px; }
    .source-controls .controls-sep { display: none; }
  }

  /* In-Place Per-Row Detail Tray (Slots / Per-Source Limits / Check / Probe) */
  .row-tray {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    transition: grid-template-rows 0.22s var(--ease), opacity 0.18s var(--ease);
  }
  .row-tray.open { grid-template-rows: 1fr; opacity: 1; }
  .row-tray-inner { overflow: hidden; }
  .row-tray-body {
    padding: 16px 22px 20px 46px;
    background: var(--surface-low);
    border-radius: 0 0 var(--r-lg) var(--r-lg);
  }
  @media (max-width: 760px) { .row-tray-body { padding: 14px 18px 18px; } }
  .tray-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
  }
  .tray-title { font-size: 13px; font-weight: 600; color: var(--fg-secondary); }
  .slot-list { display: flex; flex-direction: column; }
  .slot-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 0;
    border-top: 1px solid var(--outline-soft);
    font-size: 13px;
  }
  .slot-row:first-child { border-top: 0; padding-top: 2px; }
  .slot-guid { font-family: var(--mono); color: var(--fg-secondary); font-size: 12px; }

  .empty-state {
    background: var(--surface);
    border-radius: var(--r-lg);
    corner-shape: superellipse(1.55);
    padding: 44px 24px;
    text-align: center;
    box-shadow: var(--shadow-soft);
  }
  .empty-title { font-size: 15px; font-weight: 500; color: var(--fg); margin: 0 0 6px; }
  .empty-desc { font-size: 13px; color: var(--fg-muted); margin: 0; }

  /* ── Setting / Capability Slabs ── */
  .setting-slab {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    padding: 18px 24px;
  }
  .setting-title { font-size: 14px; font-weight: 500; color: var(--fg); }
  .setting-title code {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--on-secondary-container);
    background: var(--secondary-container);
    padding: 2px 9px;
    border-radius: var(--r-pill);
    margin-left: 6px;
  }
  .setting-desc { font-size: 13px; color: var(--fg-secondary); margin-top: 3px; }
  .slab-pad { padding: 20px 24px; }
  .sub-section-label { font-size: 13px; font-weight: 600; color: var(--fg-secondary); margin: 0 0 14px; }

  /* ── Live Endpoint Inspector ── */
  .probe-top { padding: 20px 24px 18px; display: flex; flex-direction: column; gap: 14px; }
  .endpoint-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .endpoint-pills {
    display: inline-flex;
    gap: 4px;
    padding: 4px;
    background: var(--surface-high);
    border-radius: var(--r-pill);
  }
  .ep-btn {
    border: 0;
    background: transparent;
    color: var(--fg-secondary);
    font-family: var(--mono);
    font-size: 12.5px;
    font-weight: 500;
    height: 32px;
    padding: 0 14px;
    border-radius: var(--r-pill);
    cursor: pointer;
    transition: background 0.16s var(--ease), color 0.16s var(--ease);
  }
  .ep-btn:hover { color: var(--fg); }
  .ep-btn.active { background: var(--primary-container); color: var(--on-primary-container); }
  .probe-params { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 10px; }
  .probe-console {
    background: var(--surface-low);
    margin: 0 12px 12px;
    border-radius: 22px;
    corner-shape: superellipse(1.55);
    overflow: hidden;
  }
  .probe-console-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 18px;
    border-bottom: 1px solid var(--outline-soft);
    min-height: 42px;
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
    padding: 16px 20px 20px;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.58;
    white-space: pre-wrap;
    word-break: break-all;
    max-height: 480px;
    overflow: auto;
    color: var(--fg);
  }
  .jk { color: var(--info); }
  .js { color: var(--ok); }
  .jn { color: var(--warn); }
  .jb { color: var(--primary); }

  .hidden { display: none !important; }
</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <span class="brand-glyph" aria-hidden="true">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M5 15V9M10 18V6M15 14V10M20 17V7"/></svg>
    </span>
    <h1 class="brand-title">Hiro Manager</h1>
    <button id="originCopyBtn" class="origin-copy" type="button" title="复制服务地址">
      <span id="originCopyText" class="origin-copy-text">${safeOrigin}</span>
    </button>
  </div>
  <div class="topbar-right">
    <span id="topEpoch" class="epoch-chip hidden">Epoch #1</span>
    <button id="themeBtn" class="icon-btn" type="button" title="切换深浅主题" aria-label="切换深浅主题"></button>
    <button id="logoutBtn" class="icon-btn hidden" type="button" title="退出登录" aria-label="退出登录">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
    </button>
  </div>
</header>

<div class="shell">
  <section id="disabledView" class="auth-stage ${adminEnabled ? "hidden" : ""}">
    <div class="auth-mark" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 15V9M10 18V6M15 14V10M20 17V7"/></svg>
    </div>
    <h2 class="auth-title">管理控制台未启用</h2>
    <p class="auth-sub">需先在 Cloudflare Worker Secrets 中配置 ADMIN_PASSWORD 以开启写权限。</p>
  </section>

  <section id="loginView" class="auth-stage ${adminEnabled && !authenticated ? "" : "hidden"}">
    <div class="auth-mark" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 15V9M10 18V6M15 14V10M20 17V7"/></svg>
    </div>
    <h2 class="auth-title">登录 Hiro Manager</h2>
    <p class="auth-sub">管理原生 Apple ID 源池、远程桥接、流量趋势与限流策略。</p>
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
        <button id="loginSubmit" class="btn btn-primary" style="min-width:132px" type="submit">进入控制台</button>
      </div>
    </form>
  </section>

  <main id="appView" class="hidden">
    <!-- Tab 1: Overview & Analytics Dashboard -->
    <div id="tab-overview" class="stack">
      <section class="overview-top">
        <div class="hero-card">
          <div class="hero-head">
            <span class="hero-eyebrow">缓存综合命中率</span>
            <div id="rangePills" class="range-pills" role="tablist" aria-label="统计时间范围">
              <button class="range-btn" data-range="1h" type="button">1h</button>
              <button class="range-btn active" data-range="24h" type="button">24h</button>
              <button class="range-btn" data-range="7d" type="button">7d</button>
            </div>
          </div>

          <div class="hero-figure-row">
            <div>
              <span id="heroInt" class="hero-number">0</span><span id="heroDec" class="hero-number hero-dec">.0%</span>
              <span id="heroTotalUnit" class="hero-unit">0 请求</span>
            </div>
            <span id="heroDelta" class="hero-delta">均延迟 —</span>
          </div>

          <div id="tickRuler" class="tick-ruler" aria-label="缓存命中比例标尺"></div>

          <div class="hero-foot">
            <div class="legend-row">
              <span class="legend-item"><span class="legend-swatch edge"></span><span id="legEdge">L1 边缘 0</span></span>
              <span class="legend-item"><span class="legend-swatch do"></span><span id="legDo">L2 DO 0</span></span>
              <span class="legend-item"><span class="legend-swatch origin"></span><span id="legOrigin">回源 0</span></span>
            </div>
            <span id="heroExtraStat">EAFP 故障转移 0 次</span>
          </div>
        </div>

        <div class="pulse-card">
          <div class="hero-head">
            <span class="hero-eyebrow">端点流量分布</span>
            <span id="pulseClients" class="inline-status">24h 客户端 0 · 0 并发</span>
          </div>
          <div id="endpointBars" class="ep-bars"></div>
          <div class="pulse-foot">
            <div>
              <div class="mini-kv-k">在线源池</div>
              <div id="ovSources" class="mini-kv-v">0 / 0</div>
            </div>
            <div>
              <div class="mini-kv-k">L2 缓存</div>
              <div id="ovCache" class="mini-kv-v">0 条</div>
            </div>
            <div>
              <div class="mini-kv-k">密钥输出</div>
              <div id="ovFormats" class="mini-kv-v">aes128cbc</div>
            </div>
          </div>
        </div>
      </section>

      <section class="overview-mid">
        <div class="chart-card">
          <div class="hero-head">
            <span class="hero-eyebrow">请求与缓存命中趋势</span>
            <div id="chartModePills" class="range-pills">
              <button class="range-btn active" data-cmode="traffic" type="button">请求量</button>
              <button class="range-btn" data-cmode="hitrate" type="button">命中率</button>
            </div>
          </div>
          <div id="chartStage" class="chart-stage">
            <svg id="trendSvg" class="chart-svg" viewBox="0 0 600 226"></svg>
            <div id="chartTooltip" class="chart-tooltip"></div>
          </div>
        </div>

        <div class="section-block" style="gap:10px;">
          <div class="section-header" style="min-height:28px;padding:0 4px;">
            <span class="hero-eyebrow">主力账号源表现</span>
            <button id="jumpToPoolBtn" class="inline-reset-link" type="button">管理全部源</button>
          </div>
          <div id="topSourcesGrid" class="top-sources-grid" style="flex:1;"></div>
        </div>
      </section>
    </div>

    <!-- Tab 2: Unified Source Pool & Per-Source Limits -->
    <div id="tab-sources" class="stack hidden">
      <section class="surface-card">
        <div class="strategy-bar">
          <div class="strategy-copy">
            <div class="strategy-head">
              <h2 class="section-title">多源调度策略</h2>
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

      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title">统一账号源池</h2>
            <div id="poolFilterPills" class="range-pills">
              <button class="range-btn active" data-filter="all" type="button">全部</button>
              <button class="range-btn" data-filter="native" type="button">原生 TS</button>
              <button class="range-btn" data-filter="relay" type="button">远程桥接</button>
            </div>
            <span id="poolStatus" class="inline-status"></span>
            <button id="resetAllHealthBtn" class="inline-reset-link hidden" type="button">全部恢复</button>
          </div>
          <div class="btn-row pool-add-row">
            <button id="toggleImportDrawer" class="btn btn-tonal btn-sm" style="min-width:86px" type="button">导入凭证</button>
            <button id="toggleRelayDrawer" class="btn btn-tonal btn-sm" style="min-width:108px" type="button">添加远程桥接</button>
            <button id="toggleLoginDrawer" class="btn btn-primary btn-sm" style="min-width:116px" type="button">登录 Apple ID</button>
          </div>
        </div>

        <!-- Drawer 1: Native Apple ID Login -->
        <div id="loginDrawer" class="drawer">
          <div class="drawer-inner">
            <form id="nativeLoginForm" class="drawer-card">
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="appleEmail">Apple ID 邮箱</label>
                  <p class="field-help">会话凭证保存在 Durable Object SQLite 中</p>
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
            <form id="relayBridgeForm" class="drawer-card">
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
            <form id="nativeImportForm" class="drawer-card">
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
                <span class="field-help" style="margin:0">支持直接导入由本控制台导出的合并 JSON 文件</span>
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

        <div id="sourcesList" class="m3-group"></div>
      </section>
    </div>

    <!-- Tab 3: Output Capabilities & Live Endpoint Inspector -->
    <div id="tab-output" class="stack hidden">
      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title">密钥输出能力</h2>
            <span id="outputStatus" class="inline-status"></span>
          </div>
        </div>
        <div class="m3-group">
          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title">标准 AES-128-CBC <code>aes128cbc</code></div>
              <div class="setting-desc">输出 ~115 B 紧凑密钥与 IV，对白盒上游自动提取校验，供现代客户端直接硬件解密</div>
            </div>
            <label class="switch">
              <input id="capAes" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title">x86_64 白盒模板 <code>x86</code></div>
              <div class="setting-desc">基于 GF(2) 数学重编码实时合成 ~55 KB 白盒模板，兼容 AM-hook 与旧版客户端</div>
            </div>
            <label class="switch">
              <input id="capX86" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div id="defaultFmtRow" class="m3-item setting-slab hidden">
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
        </div>
      </section>

      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title">在线接口自测</h2>
            <span id="probeStatus" class="inline-status"></span>
          </div>
          <div class="btn-row">
            <button id="probePrefetchBtn" class="btn btn-tonal btn-sm hidden" type="button">填入预热 Key</button>
            <button id="probeRunBtn" class="btn btn-primary btn-sm" style="min-width:96px" type="button">发送测试</button>
          </div>
        </div>
        <div class="surface-card">
          <div class="probe-top">
            <div class="endpoint-bar">
              <div id="probeEndpoints" class="endpoint-pills" role="tablist" aria-label="测试端点">
                <button class="ep-btn active" data-ep="/status" type="button">/status</button>
                <button class="ep-btn" data-ep="/m3u8" type="button">/m3u8</button>
                <button class="ep-btn" data-ep="/key" type="button">/key</button>
                <button class="ep-btn" data-ep="/lyrics" type="button">/lyrics</button>
              </div>
              <div class="btn-row">
                <select id="probeInstance" style="width:auto;height:36px;font-size:13px;min-width:184px;border-radius:9999px;padding-left:16px;" aria-label="目标源">
                  <option value="">自动按源池调度</option>
                </select>
                <label class="inline-switch-label" style="font-size:13px;gap:10px;">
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
                <label class="inline-switch-label" style="font-size:13px;">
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
        </div>
      </section>
    </div>

    <!-- Tab 4: Access Control, Global Rate Limits & Cache -->
    <div id="tab-policy" class="stack hidden">
      <form id="policyForm" class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title">访问与限流策略</h2>
            <span id="policyStatus" class="inline-status"></span>
          </div>
          <button id="savePolicyBtn" class="btn btn-primary btn-sm" style="min-width:110px" type="submit">保存策略配置</button>
        </div>

        <div class="m3-group">
          <div class="m3-item slab-pad">
            <div class="field">
              <label class="field-label" for="cfgOrigins">允许的 Origin 列表</label>
              <p class="field-help">逗号分隔的完整来源，命中缓存不消耗下方回源配额</p>
              <input id="cfgOrigins" class="mono-input" type="text" placeholder="https://demo.amdl.dev" />
            </div>
          </div>

          <div class="m3-item setting-slab">
            <div class="setting-title">拒绝缺少 Origin 头的公网直连请求</div>
            <label class="switch">
              <input id="cfgEnforceOrigin" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>

          <div class="m3-item slab-pad">
            <p class="sub-section-label">全局与单 IP 回源限流配额（单源独立限流请在「源池」页按源设置）</p>
            <div class="grid-3" style="margin-bottom:16px">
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
        </div>
      </form>

      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title">缓存维护</h2>
            <span id="cacheStatus" class="inline-status"></span>
          </div>
        </div>
        <div class="surface-card setting-slab">
          <div>
            <div class="setting-title">L2 缓存与边缘代次</div>
            <div id="cachePolicySummary" class="setting-desc">当前缓存 0 条（0 B，内存 0 条）</div>
          </div>
          <button id="purgeCacheBtn" class="btn btn-sm" type="button">清空缓存并递增代次</button>
        </div>
      </section>
    </div>
  </main>
</div>

<!-- Floating Bottom Capsule Navigation Dock -->
<nav id="bottomDock" class="bottom-dock hidden" role="tablist" aria-label="主导航">
  <button class="dock-btn active" data-tab="overview" role="tab" aria-selected="true" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>
    <span>总览</span>
  </button>
  <button class="dock-btn" data-tab="sources" role="tab" aria-selected="false" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><line x1="7" y1="7" x2="7.01" y2="7"/><line x1="7" y1="17" x2="7.01" y2="17"/></svg>
    <span>源池</span>
  </button>
  <button class="dock-btn" data-tab="output" role="tab" aria-selected="false" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
    <span>自测</span>
  </button>
  <button class="dock-btn" data-tab="policy" role="tab" aria-selected="false" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
    <span>策略</span>
  </button>
</nav>

<script>
const ICONS = {
  eyeOpen: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 10.6A2 2 0 0 0 13.4 13.4"/><path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-2.2 3.2"/><path d="M6.6 6.6A18.2 18.2 0 0 0 2 12s3.5 8 10 8a10.7 10.7 0 0 0 5.4-1.4"/><line x1="2" y1="2" x2="22" y2="22"/></svg>',
  sun: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  moon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  star: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  starFilled: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
};

const state = {
  overview: null,
  confirmedOverview: null,
  confirmedSeq: 0,
  mutationSeq: 0,
  pendingMutations: 0,
  activeTab: "overview",
  telemetryRange: "24h",
  chartMode: "traffic",
  poolFilter: "all",
  probeEndpoint: "/status",
  lastProbeRaw: "",
  pendingLoginId: "",
  renderedSourceIds: "",
  openTray: { id: "", kind: "", title: "", html: "" },
  confirmDelete: { id: "", timer: 0 },
  statusTimers: new Map(),
  chartPoints: [],
};

const $ = (id) => document.getElementById(id);
const cloneObj = (o) => (o ? JSON.parse(JSON.stringify(o)) : null);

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

function fmtNum(n) {
  return Number(n || 0).toLocaleString("en-US");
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
    if (state.overview?.telemetry) renderTrendChart(state.overview.telemetry);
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
  } catch {}

  const res = await request();
  state.pendingMutations = Math.max(0, state.pendingMutations - 1);

  if (res.ok && res.data?.ok !== false) {
    if (res.data?.overview && seq > state.confirmedSeq) {
      state.confirmedSeq = seq;
      state.confirmedOverview = cloneObj(res.data.overview);
      if (seq === state.mutationSeq) {
        const keepRange = state.telemetryRange;
        state.overview = cloneObj(res.data.overview);
        if (keepRange !== "24h" && state.confirmedOverview?.telemetry?.range !== keepRange) {
          // Preserve currently selected analytics range if non-default.
        }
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
  $("bottomDock").classList.toggle("hidden", name !== "app");
  $("topEpoch").classList.toggle("hidden", name !== "app");
  $("logoutBtn").classList.toggle("hidden", name !== "app");
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".dock-btn").forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", active ? "true" : "false");
  });
  ["overview", "sources", "output", "policy"].forEach((t) => {
    $("tab-" + t).classList.toggle("hidden", t !== tab);
  });
}

function closeAllDrawers() {
  ["loginDrawer", "relayDrawer", "importDrawer"].forEach((d) => $(d).classList.remove("open"));
  $("toggleLoginDrawer").textContent = "登录 Apple ID";
  $("toggleLoginDrawer").classList.add("btn-primary");
  $("toggleLoginDrawer").classList.remove("btn-tonal");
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
    if (id === "loginDrawer") {
      $(btnId).classList.remove("btn-primary");
      $(btnId).classList.add("btn-tonal");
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
  $("toggleRelayDrawer").textContent = "收起";
  $("relayName").focus();
}

/* ── Analytics Rendering ── */
function renderAnalytics(ov) {
  const tel = ov.telemetry || {
    range: "24h",
    totalRequests: 0,
    edgeHits: 0,
    doHits: 0,
    coalesced: 0,
    originOk: 0,
    originErr: 0,
    failovers: 0,
    cacheHits: 0,
    hitRate: 0,
    avgLatencyMs: null,
    endpoints: { key: 0, m3u8: 0, lyrics: 0, status: 0 },
    series: [],
    sources: [],
  };

  // Hero Cache Hit Rate (big integer + soft decimal)
  const hitFixed = Number(tel.hitRate || 0).toFixed(1);
  const [intPart, decPart] = hitFixed.split(".");
  $("heroInt").textContent = intPart;
  $("heroDec").textContent = "." + decPart + "%";
  $("heroTotalUnit").textContent = fmtNum(tel.totalRequests) + " 请求";
  $("heroDelta").textContent =
    tel.avgLatencyMs !== null
      ? "均延迟 " + tel.avgLatencyMs + " ms"
      : (tel.totalRequests > 0 ? "全缓存命中" : "等待流量");

  // 48-tick proportional segmented ruler
  const totalTicks = 48;
  const tot = tel.totalRequests || 0;
  let edgeTicks = 0;
  let doTicks = 0;
  let originTicks = 0;
  if (tot > 0) {
    edgeTicks = Math.round((tel.edgeHits / tot) * totalTicks);
    doTicks = Math.round(((tel.doHits + tel.coalesced) / tot) * totalTicks);
    if (tel.edgeHits > 0 && edgeTicks === 0) edgeTicks = 1;
    if (tel.doHits + tel.coalesced > 0 && doTicks === 0) doTicks = 1;
    originTicks = Math.max(0, totalTicks - edgeTicks - doTicks);
  }
  const rulerHtml = [];
  for (let i = 0; i < totalTicks; i++) {
    let cls = "tick-bar";
    if (tot > 0) {
      if (i < edgeTicks) cls += " edge";
      else if (i < edgeTicks + doTicks) cls += " do";
      else cls += " origin";
    }
    rulerHtml.push('<span class="' + cls + '"></span>');
  }
  $("tickRuler").innerHTML = rulerHtml.join("");

  $("legEdge").textContent = "L1 边缘 " + fmtNum(tel.edgeHits);
  $("legDo").textContent = "L2 DO " + fmtNum(tel.doHits + tel.coalesced);
  $("legOrigin").textContent = "回源 " + fmtNum(tel.originOk + tel.originErr);
  $("heroExtraStat").textContent = "EAFP 故障转移 " + fmtNum(tel.failovers) + " 次";

  // Endpoint Distribution Bars
  const eps = [
    { key: "key", label: "/key", count: tel.endpoints?.key || 0 },
    { key: "m3u8", label: "/m3u8", count: tel.endpoints?.m3u8 || 0 },
    { key: "lyrics", label: "/lyrics", count: tel.endpoints?.lyrics || 0 },
    { key: "status", label: "/status", count: tel.endpoints?.status || 0 },
  ];
  const epTotal = eps.reduce((a, b) => a + b.count, 0);
  $("endpointBars").innerHTML = eps.map((e) => {
    const pct = epTotal > 0 ? Math.round((e.count / epTotal) * 100) : 0;
    const width = epTotal > 0 ? Math.max(e.count > 0 ? 4 : 0, pct) : 0;
    return '<div class="ep-bar-row">' +
      '<div class="ep-bar-head"><span>' + e.label + '</span><span>' + fmtNum(e.count) + ' <span style="color:var(--fg-muted)">(' + pct + "%)</span></span></div>" +
      '<div class="ep-bar-track"><div class="ep-bar-fill ' + e.key + '" style="width:' + width + '%"></div></div>' +
    "</div>";
  }).join("");

  const sources = ov.sources || [];
  const enabledSources = sources.filter((s) => s.enabled);
  const c = ov.metrics?.cache || { memoryEntries: 0, sqliteEntries: 0, sqliteBytes: 0 };
  const cacheCount = c.sqliteEntries || c.memoryEntries || 0;
  $("pulseClients").textContent =
    "24h 客户端 " + fmtNum(ov.metrics?.activeClients24h || 0) + " · " + (ov.metrics?.activeGlobalInFlight || 0) + " 并发";
  $("ovSources").textContent = enabledSources.length + " / " + sources.length;
  $("ovCache").textContent = fmtNum(cacheCount) + " 条 (" + fmtBytes(c.sqliteBytes) + ")";
  $("ovFormats").textContent = (ov.output?.keyFormats || ["aes128cbc"]).join(" + ");

  renderTrendChart(tel);
  renderTopSources(sources, tel.sources || []);
}

function renderTrendChart(tel) {
  const stage = $("chartStage");
  const svg = $("trendSvg");
  const series = tel.series || [];
  const W = Math.max(280, Math.round(stage.clientWidth || 600));
  const H = Math.max(180, Math.round(stage.clientHeight || 226));
  svg.setAttribute("viewBox", "0 0 " + W + " " + H);
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const isHitMode = state.chartMode === "hitrate";
  const vals = series.map((p) => (isHitMode ? p.hitRate : p.total));
  const hitVals = series.map((p) => p.edgeHits + p.doHits + p.coalesced);
  const maxVal = isHitMode ? 100 : Math.max(4, ...vals);

  const xOf = (i) => padL + (series.length > 1 ? (i / (series.length - 1)) * plotW : plotW / 2);
  const yOf = (v) => padT + plotH - (Math.min(maxVal, Math.max(0, v)) / maxVal) * plotH;

  const smoothPath = (pts) => {
    if (!pts.length) return "";
    if (pts.length === 1) return "M" + pts[0].x + "," + pts[0].y;
    let d = "M" + pts[0].x.toFixed(1) + "," + pts[0].y.toFixed(1);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = ((p0.x + p1.x) / 2).toFixed(1);
      d += " C" + cx + "," + p0.y.toFixed(1) + " " + cx + "," + p1.y.toFixed(1) + " " + p1.x.toFixed(1) + "," + p1.y.toFixed(1);
    }
    return d;
  };

  const mainPts = series.map((p, i) => ({ x: xOf(i), y: yOf(vals[i]), data: p }));
  const hitPts = series.map((p, i) => ({ x: xOf(i), y: yOf(hitVals[i]) }));
  state.chartPoints = mainPts;

  const mainLine = smoothPath(mainPts);
  const areaPath = mainPts.length
    ? mainLine + " L" + mainPts[mainPts.length - 1].x.toFixed(1) + "," + (padT + plotH) + " L" + mainPts[0].x.toFixed(1) + "," + (padT + plotH) + " Z"
    : "";
  const hitLine = !isHitMode ? smoothPath(hitPts) : "";

  // Horizontal grid lines (4 steps)
  const gridLines = [];
  for (let g = 0; g <= 3; g++) {
    const ratio = g / 3;
    const y = (padT + plotH * (1 - ratio)).toFixed(1);
    const labelVal = isHitMode ? Math.round(ratio * 100) + "%" : fmtNum(Math.round(ratio * maxVal));
    gridLines.push(
      '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--outline-soft)" stroke-dasharray="3 4"/>' +
      '<text x="' + (padL - 8) + '" y="' + (Number(y) + 4) + '" text-anchor="end" fill="var(--fg-muted)" font-family="var(--mono)" font-size="10.5">' + labelVal + "</text>",
    );
  }

  // X-axis sparse labels (up to 6 evenly spaced)
  const xLabels = [];
  if (series.length > 0) {
    const step = Math.max(1, Math.floor((series.length - 1) / 5));
    for (let i = 0; i < series.length; i += step) {
      xLabels.push(
        '<text x="' + xOf(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" fill="var(--fg-muted)" font-family="var(--mono)" font-size="10.5">' + escapeHtml(series[i].label) + "</text>",
      );
    }
  }

  const strokeColor = isHitMode ? "var(--primary)" : "var(--emerald-tick)";
  svg.innerHTML =
    '<defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + strokeColor + '" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="' + strokeColor + '" stop-opacity="0.01"/>' +
    "</linearGradient></defs>" +
    gridLines.join("") +
    xLabels.join("") +
    (areaPath ? '<path d="' + areaPath + '" fill="url(#areaGrad)"/>' : "") +
    (mainLine ? '<path d="' + mainLine + '" fill="none" stroke="' + strokeColor + '" stroke-width="2.2" stroke-linecap="round"/>' : "") +
    (hitLine ? '<path d="' + hitLine + '" fill="none" stroke="var(--primary)" stroke-width="1.6" stroke-dasharray="4 3" opacity="0.85"/>' : "") +
    '<line id="chartHoverLine" x1="0" y1="' + padT + '" x2="0" y2="' + (padT + plotH) + '" stroke="var(--fg-muted)" stroke-dasharray="3 3" opacity="0"/>' +
    '<circle id="chartHoverDot" cx="0" cy="0" r="4.5" fill="' + strokeColor + '" stroke="var(--surface)" stroke-width="2.5" opacity="0"/>';
}

function renderTopSources(sources, trafficStats) {
  const container = $("topSourcesGrid");
  if (!sources.length) {
    container.innerHTML = '<div class="empty-state" style="grid-column:1/-1;padding:28px 16px"><p class="empty-desc">暂无账号源，前往「源池」添加。</p></div>';
    return;
  }
  const statMap = new Map(trafficStats.map((t) => [t.sourceId, t]));
  const ranked = [...sources]
    .sort((a, b) => {
      const ra = statMap.get(a.id)?.requests || a.health?.okCount || 0;
      const rb = statMap.get(b.id)?.requests || b.health?.okCount || 0;
      if (rb !== ra) return rb - ra;
      return (b.enabled ? 1 : 0) - (a.enabled ? 1 : 0);
    })
    .slice(0, 3);

  container.innerHTML = ranked.map((s) => {
    const st = statMap.get(s.id);
    const reqs = st ? st.requests : ((s.health?.okCount || 0) + (s.health?.failCount || 0));
    const okC = st ? st.okCount : (s.health?.okCount || 0);
    const failC = st ? st.failCount : (s.health?.failCount || 0);
    const share = st ? st.sharePct : 0;
    const lat = st?.avgLatencyMs ?? s.health?.lastLatencyMs;
    const badge = (s.regions && s.regions[0] ? s.regions[0] : (s.kind === "native" ? "TS" : "RL")).toUpperCase();

    const totalTicks = 16;
    const okTicks = reqs > 0 ? Math.round((okC / reqs) * totalTicks) : 0;
    const failTicks = reqs > 0 ? Math.min(totalTicks - okTicks, Math.round((failC / reqs) * totalTicks)) : 0;
    const ticks = [];
    for (let i = 0; i < totalTicks; i++) {
      let cls = "mini-tick";
      if (i < okTicks) cls += " ok";
      else if (i < okTicks + failTicks) cls += " fail";
      ticks.push('<span class="' + cls + '"></span>');
    }

    return '<button class="src-perf-card" data-jump-source="' + escapeHtml(s.id) + '" type="button">' +
      '<div>' +
        '<div class="src-perf-top">' +
          '<span class="src-avatar ' + (s.kind === "native" ? "native" : "") + '">' + escapeHtml(badge) + "</span>" +
          '<span class="' + healthDotClass(s) + '" style="margin-top:0"></span>' +
        "</div>" +
        '<div class="src-perf-name">' + escapeHtml(s.name) + "</div>" +
        '<div class="src-perf-sub">' + (s.kind === "native" ? "原生 TS" : "远程桥接") + (lat != null ? " · " + lat + " ms" : "") + "</div>" +
      "</div>" +
      '<div>' +
        '<div class="src-perf-share">' + share.toFixed(1) + '% 调度占比</div>' +
        '<div class="src-perf-val">' + fmtNum(reqs) + '<span style="font-size:12px;font-weight:400;color:var(--fg-muted);margin-left:4px">次</span></div>' +
        '<div class="mini-ticks">' + ticks.join("") + "</div>" +
      "</div>" +
    "</button>";
  }).join("");

  container.querySelectorAll("[data-jump-source]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab("sources"));
  });
}

function renderOverview(ov, opts = {}) {
  state.overview = ov;
  const sources = ov.sources || [];
  const enabledSources = sources.filter((s) => s.enabled);
  const degradedCount = enabledSources.filter((s) => s.health && s.health.status !== "healthy").length;

  $("topEpoch").textContent = "Epoch #" + ov.cacheEpoch;
  $("resetAllHealthBtn").classList.toggle("hidden", degradedCount === 0);

  const strat = ov.routingStrategy === "failover" ? "failover" : "round-robin";
  $("strategySeg").dataset.index = strat === "failover" ? "1" : "0";
  $("stratRRBtn").classList.toggle("active", strat === "round-robin");
  $("stratRRBtn").setAttribute("aria-pressed", strat === "round-robin" ? "true" : "false");
  $("stratFailoverBtn").classList.toggle("active", strat === "failover");
  $("stratFailoverBtn").setAttribute("aria-pressed", strat === "failover" ? "true" : "false");
  $("routingDesc").textContent = strat === "round-robin"
    ? "直接派发并按真实响应自动避障与跨区熔断，按健康度与最低并发轮询分摊"
    : "始终优先命中默认主源，仅主源不可用或返回 404 时按健康度顺延切备";

  const c = ov.metrics?.cache || { memoryEntries: 0, sqliteEntries: 0, sqliteBytes: 0 };
  const cacheCount = c.sqliteEntries || c.memoryEntries || 0;
  $("cachePolicySummary").textContent =
    "当前缓存 " + fmtNum(cacheCount) + " 条（" + fmtBytes(c.sqliteBytes) + "，内存 " + fmtNum(c.memoryEntries) + " 条）";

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

  if (!opts.skipPolicyInputs) {
    $("cfgOrigins").value = ov.overrides?.allowedOrigins || ov.access?.allowedOrigins || "";
    $("cfgEnforceOrigin").checked = Boolean(ov.access?.enforceOrigin);
    $("cfgIpMin").value = ov.limits?.ipPerMinute ?? 60;
    $("cfgIpDay").value = ov.limits?.ipPerDay ?? 1000;
    $("cfgIpConc").value = ov.limits?.ipConcurrency ?? 4;
    $("cfgGlobalConc").value = ov.limits?.globalConcurrency ?? 12;
    $("cfgGlobalMin").value = ov.limits?.globalPerMinute ?? 600;
  }

  renderAnalytics(ov);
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

function buildLimitTagHtml(s) {
  const lim = s.limits;
  if (!lim || (lim.maxPerMinute == null && lim.maxConcurrency == null)) return "";
  const parts = [];
  if (lim.maxPerMinute != null) {
    const used = s.health?.rpmUsed ?? 0;
    parts.push(used + "/" + lim.maxPerMinute + " 分");
  }
  if (lim.maxConcurrency != null) {
    parts.push(lim.maxConcurrency + " 并发");
  }
  return '<span class="src-tag-limit">限流 ' + escapeHtml(parts.join(" · ")) + "</span>";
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

function renderSources(allSources) {
  const container = $("sourcesList");
  const sources = state.poolFilter === "all"
    ? allSources
    : allSources.filter((s) => s.kind === state.poolFilter);
  const nextIds = state.poolFilter + "::" + sources.map((s) => s.id + ":" + s.kind).join("|");

  if (!sources.length) {
    state.renderedSourceIds = "";
    container.innerHTML =
      '<div class="empty-state">' +
        '<p class="empty-title">' + (allSources.length ? "当前筛选下无账号源" : "账号源池为空") + "</p>" +
        '<p class="empty-desc">' + (allSources.length ? "切换筛选条件或点击上方添加新的来源。" : "点击上方登录 Apple ID、添加远程桥接或导入凭证，即可开始统一调度。") + "</p>" +
      "</div>";
    return;
  }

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
      const limitSlot = item.querySelector(".src-limit-slot");
      if (limitSlot) limitSlot.innerHTML = buildLimitTagHtml(s);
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
      ? '<button class="btn btn-ghost btn-xs" data-act="limits" data-id="' + escapeHtml(s.id) + '" type="button">限流</button>' +
        '<button class="btn btn-ghost btn-xs" data-act="check" data-id="' + escapeHtml(s.id) + '" type="button">检查</button>' +
        '<button class="btn btn-ghost btn-xs" data-act="slots" data-id="' + escapeHtml(s.id) + '" type="button">槽位</button>' +
        '<button class="btn btn-ghost btn-xs" data-act="export" data-id="' + escapeHtml(s.id) + '" type="button">导出</button>'
      : '<button class="btn btn-ghost btn-xs" data-act="limits" data-id="' + escapeHtml(s.id) + '" type="button">限流</button>' +
        '<button class="btn btn-ghost btn-xs" data-act="probe-relay" data-id="' + escapeHtml(s.id) + '" type="button">探测</button>' +
        '<button class="btn btn-ghost btn-xs" data-act="edit-relay" data-id="' + escapeHtml(s.id) + '" type="button">编辑</button>';

    const trayOpen = state.openTray.id === s.id;
    return '<div class="m3-item source-item' + (s.enabled ? "" : " disabled") + (trayOpen ? " tray-expanded" : "") + '" data-source-id="' + escapeHtml(s.id) + '">' +
      '<div class="source-row">' +
        '<div class="source-identity">' +
          '<span class="' + healthDotClass(s) + '" aria-hidden="true"></span>' +
          '<div class="src-text">' +
            '<div class="src-title-line">' +
              '<span class="src-name">' + escapeHtml(s.name) + "</span>" +
              kindHtml +
              '<span class="src-tag-default' + (isDef ? "" : " hidden") + '">默认</span>' +
              '<span class="src-limit-slot">' + buildLimitTagHtml(s) + "</span>" +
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
          '<button class="btn btn-danger-ghost btn-xs" style="min-width:50px" data-act="delete" data-kind="' + escapeHtml(s.kind) + '" data-id="' + escapeHtml(s.id) + '" type="button">移除</button>' +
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

function openRowTray(id, kind, title, contentHtml, onMount) {
  closeRowTray();
  state.openTray = { id, kind, title, html: contentHtml };
  const item = document.querySelector('.source-item[data-source-id="' + CSS.escape(id) + '"]');
  const tray = document.querySelector('.row-tray[data-tray-for="' + CSS.escape(id) + '"]');
  if (!tray) return;
  if (item) item.classList.add("tray-expanded");
  tray.querySelector(".tray-title").textContent = title;
  tray.querySelector(".tray-content").innerHTML = contentHtml;
  tray.classList.add("open");
  tray.querySelectorAll("[data-remove-slot]").forEach((btn) => {
    btn.addEventListener("click", () => handleRemoveDeviceSlot(id, btn.dataset.removeSlot, btn));
  });
  if (onMount) onMount(tray);
}

function closeRowTray() {
  state.openTray = { id: "", kind: "", title: "", html: "" };
  document.querySelectorAll(".source-item.tray-expanded").forEach((el) => el.classList.remove("tray-expanded"));
  document.querySelectorAll(".row-tray.open").forEach((t) => t.classList.remove("open"));
}

function openLimitsTray(src) {
  if (state.openTray.id === src.id && state.openTray.kind === "limits") {
    closeRowTray();
    return;
  }
  const maxMin = src.limits?.maxPerMinute ?? "";
  const maxConc = src.limits?.maxConcurrency ?? "";
  const html =
    '<form class="src-limits-form">' +
      '<div class="grid-2">' +
        '<div class="field">' +
          '<label class="field-label">单源每分钟上限</label>' +
          '<p class="field-help">留空不限制，触发后 EAFP 自动溢出至其他健康源</p>' +
          '<div class="input-unit-wrap">' +
            '<input class="num-input lim-rpm" type="number" min="1" placeholder="不限" value="' + escapeHtml(maxMin) + '" />' +
            '<span class="input-unit">次/分</span>' +
          "</div>" +
        "</div>" +
        '<div class="field">' +
          '<label class="field-label">单源最大并发上限</label>' +
          '<p class="field-help">留空不限制，避免单一账号或桥接被并发打满</p>' +
          '<div class="input-unit-wrap">' +
            '<input class="num-input lim-conc" type="number" min="1" placeholder="不限" value="' + escapeHtml(maxConc) + '" />' +
            '<span class="input-unit">并发</span>' +
          "</div>" +
        "</div>" +
      "</div>" +
      '<div class="form-foot" style="margin-top:12px">' +
        '<button class="btn btn-ghost btn-xs lim-clear" type="button">清除单源限制</button>' +
        '<button class="btn btn-primary btn-xs" type="submit">保存单源限流</button>' +
      "</div>" +
    "</form>";

  openRowTray(src.id, "limits", "单源独立限流 · " + src.name, html, (tray) => {
    const form = tray.querySelector(".src-limits-form");
    const rpmInput = tray.querySelector(".lim-rpm");
    const concInput = tray.querySelector(".lim-conc");
    const submitLimits = (nextRpm, nextConc) => {
      closeRowTray();
      optimisticMutate({
        statusId: "poolStatus",
        apply(ov) {
          const target = (ov.sources || []).find((s) => s.id === src.id);
          if (target) target.limits = { maxPerMinute: nextRpm, maxConcurrency: nextConc };
        },
        request: () =>
          api("/_admin/sources/limits", {
            method: "POST",
            body: JSON.stringify({ id: src.id, maxPerMinute: nextRpm, maxConcurrency: nextConc }),
          }),
        successMsg: nextRpm == null && nextConc == null ? "已清除单源限流" : "单源限流已生效",
        failMsg: "保存单源限流失败",
      });
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const rpm = rpmInput.value.trim() ? Math.max(1, parseInt(rpmInput.value, 10)) : null;
      const conc = concInput.value.trim() ? Math.max(1, parseInt(concInput.value, 10)) : null;
      submitLimits(Number.isFinite(rpm) ? rpm : null, Number.isFinite(conc) ? conc : null);
    });
    tray.querySelector(".lim-clear").addEventListener("click", () => submitLimits(null, null));
  });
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
  if (act === "limits") {
    const src = (state.overview?.sources || []).find((s) => s.id === id);
    if (src) openLimitsTray(src);
    return;
  }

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
      '<pre class="probe-code" style="padding:12px 14px;background:var(--surface);border-radius:16px">' +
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
      '<pre class="probe-code" style="padding:12px 14px;background:var(--surface);border-radius:16px">' +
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
  const res = await api("/_admin/overview?range=" + encodeURIComponent(state.telemetryRange), { method: "GET" });
  if (res.status === 503) { showView("disabled"); return; }
  if (res.status === 401) { showView("login"); $("adminPassword").focus(); return; }
  if (res.ok && res.data?.ok) {
    state.confirmedSeq = state.mutationSeq;
    state.confirmedOverview = cloneObj(res.data);
    showView("app");
    renderOverview(res.data);
  }
}

function wireChartHover() {
  const stage = $("chartStage");
  const tooltip = $("chartTooltip");
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => {
      if (state.overview?.telemetry && state.activeTab === "overview") {
        renderTrendChart(state.overview.telemetry);
      }
    }).observe(stage);
  }
  stage.addEventListener("pointermove", (e) => {
    const pts = state.chartPoints;
    if (!pts.length) return;
    const rect = stage.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    let best = pts[0];
    let bestDist = Infinity;
    for (const pt of pts) {
      const d = Math.abs(pt.x - relX);
      if (d < bestDist) { bestDist = d; best = pt; }
    }
    const line = $("chartHoverLine");
    const dot = $("chartHoverDot");
    if (line && dot) {
      line.setAttribute("x1", best.x.toFixed(1));
      line.setAttribute("x2", best.x.toFixed(1));
      line.setAttribute("opacity", "0.55");
      dot.setAttribute("cx", best.x.toFixed(1));
      dot.setAttribute("cy", best.y.toFixed(1));
      dot.setAttribute("opacity", "1");
    }
    const p = best.data;
    const hits = p.edgeHits + p.doHits + p.coalesced;
    tooltip.textContent = p.label + " · 总 " + fmtNum(p.total) + " · 命中 " + fmtNum(hits) + " (" + p.hitRate.toFixed(1) + "%)";
    const px = Math.min(rect.width - 120, Math.max(120, best.x));
    tooltip.style.left = px + "px";
    tooltip.classList.add("visible");
  });
  stage.addEventListener("pointerleave", () => {
    const line = $("chartHoverLine");
    const dot = $("chartHoverDot");
    if (line) line.setAttribute("opacity", "0");
    if (dot) dot.setAttribute("opacity", "0");
    tooltip.classList.remove("visible");
  });
}

function wireEvents() {
  document.querySelectorAll(".dock-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  $("jumpToPoolBtn").addEventListener("click", () => switchTab("sources"));

  // Time range switchers (1h / 24h / 7d)
  document.querySelectorAll("#rangePills .range-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = btn.dataset.range;
      if (state.telemetryRange === next) return;
      state.telemetryRange = next;
      document.querySelectorAll("#rangePills .range-btn").forEach((b) => b.classList.toggle("active", b.dataset.range === next));
      const res = await api("/_admin/metrics?range=" + encodeURIComponent(next), { method: "GET" });
      if (res.ok && res.data?.telemetry && state.overview && state.telemetryRange === next) {
        state.overview.telemetry = res.data.telemetry;
        renderAnalytics(state.overview);
      }
    });
  });

  // Chart mode switcher (traffic / hitrate)
  document.querySelectorAll("#chartModePills .range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.cmode;
      state.chartMode = mode;
      document.querySelectorAll("#chartModePills .range-btn").forEach((b) => b.classList.toggle("active", b.dataset.cmode === mode));
      if (state.overview?.telemetry) renderTrendChart(state.overview.telemetry);
    });
  });

  // Pool filter pills
  document.querySelectorAll("#poolFilterPills .range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.poolFilter = btn.dataset.filter;
      document.querySelectorAll("#poolFilterPills .range-btn").forEach((b) => b.classList.toggle("active", b.dataset.filter === state.poolFilter));
      if (state.overview) renderSources(state.overview.sources || []);
    });
  });

  wireChartHover();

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

  $("capAes").addEventListener("change", () => saveOutputConfigOptimistic({ outputAes128Cbc: $("capAes").checked }));
  $("capX86").addEventListener("change", () => saveOutputConfigOptimistic({ outputX86Whitebox: $("capX86").checked }));
  $("defFmtX86").addEventListener("click", () => {
    if (state.overview?.output?.defaultKeyFormat !== "x86") saveOutputConfigOptimistic({ defaultKeyFormat: "x86" });
  });
  $("defFmtAes").addEventListener("click", () => {
    if (state.overview?.output?.defaultKeyFormat !== "aes128cbc") saveOutputConfigOptimistic({ defaultKeyFormat: "aes128cbc" });
  });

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
  await loadOverviewDirect();
}

boot();
</script>
</body>
</html>`;
}
