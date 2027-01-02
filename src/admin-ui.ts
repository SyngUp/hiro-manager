export interface RenderAdminHtmlOptions {
  adminEnabled?: boolean;
  authenticated?: boolean;
  origin?: string;
  basePath?: string;
}

export function renderAdminHtml({
  adminEnabled = true,
  authenticated = false,
  origin = "",
  basePath = "",
}: RenderAdminHtmlOptions = {}): string {
  const safeOrigin = String(origin || "").replace(/[<>&"']/g, "");
  const safeBasePath = String(basePath || "").replace(/\/+$/, "").replace(/[^a-zA-Z0-9/_-]/g, "");
  const enabledAttr = adminEnabled ? "1" : "0";
  const authAttr = authenticated ? "1" : "0";
  return `<!DOCTYPE html>
<html lang="en" data-admin-enabled="${enabledAttr}" data-admin-auth="${authAttr}" data-base-path="${safeBasePath}">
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

    --r-card: 26px;
    --r-field: 16px;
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
  .lang-btn {
    width: 48px;
    height: 38px;
    border-radius: var(--r-pill);
    border: 0;
    background: var(--surface);
    color: var(--fg-secondary);
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    box-shadow: var(--shadow-pill);
    transition: background 0.16s var(--ease), color 0.16s var(--ease), transform 0.12s var(--ease);
  }
  .lang-btn:hover { background: var(--surface-high); color: var(--fg); }
  .lang-btn:active { transform: scale(0.95); }

  @media (max-width: 720px) {
    .topbar { padding: 0 16px; height: 60px; }
    .origin-copy { display: none; }
  }
  @media (max-width: 560px) {
    .epoch-chip { display: none; }
    .brand-title { overflow: hidden; text-overflow: ellipsis; }
  }

  /* ── Bottom Viewport Scroll Fade Scrim (U-03) ── */
  .dock-scrim {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    height: 100px;
    z-index: 35;
    pointer-events: none;
    background: linear-gradient(
      to bottom,
      transparent 0%,
      color-mix(in srgb, var(--bg) 72%, transparent) 55%,
      var(--bg) 100%
    );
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
    .bottom-dock { bottom: 14px; padding: 5px; gap: 2px; max-width: calc(100vw - 20px); overflow-x: auto; scrollbar-width: none; }
    .bottom-dock::-webkit-scrollbar { display: none; }
    .dock-btn { height: 40px; padding: 0 11px; gap: 5px; font-size: 12px; }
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

  /* ── Sculpted Continuous-Curve Surfaces (Unified 26px) ── */
  .surface-card {
    background: var(--surface);
    border-radius: var(--r-card);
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
    border-radius: var(--r-card);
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
    border-radius: var(--r-card);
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
  .ep-bar-fill.webplayback { background: #6d6af5; }
  .ep-bar-fill.license { background: var(--err); }
  .ep-bar-fill.classic { background: #0d9488; }
  .ep-bar-fill.status { background: var(--fg-muted); }

  .pulse-foot {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px 14px;
    padding-top: 12px;
    border-top: 1px solid var(--outline-soft);
  }
  .pool-group-block + .pool-group-block { margin-top: 18px; }
  .pool-group-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin: 0 4px 8px;
  }
  .pool-group-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-muted);
    letter-spacing: 0.02em;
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
    border-radius: var(--r-card);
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
    border-radius: var(--r-card);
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

  /* ── Unified Card List (Consistent 26px Continuous Curves, No Mixed Seams) ── */
  .m3-group { display: flex; flex-direction: column; gap: 10px; }
  .m3-item {
    background: var(--surface);
    border-radius: var(--r-card);
    corner-shape: superellipse(1.55);
    box-shadow: var(--shadow-soft);
    overflow: hidden;
    transition: background 0.16s var(--ease);
  }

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
  .btn-danger-tonal { background: var(--surface); color: var(--err); box-shadow: var(--shadow-pill); }
  .btn-danger-tonal:hover:not(:disabled) { background: var(--err-container); color: var(--on-err-container); }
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
    border-radius: var(--r-card);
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
  input[type="url"],
  input[type="number"],
  select,
  textarea {
    width: 100%;
    height: 44px;
    padding: 0 16px;
    background: var(--surface-high);
    color: var(--fg);
    border: 2px solid transparent;
    border-radius: var(--r-field);
    corner-shape: superellipse(1.5);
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
  .input-unit-wrap input { padding-right: 64px; }
  .input-unit { position: absolute; right: 16px; font-size: 12px; color: var(--fg-muted); pointer-events: none; }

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
    border-radius: var(--r-card);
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
    border-radius: var(--r-field);
    corner-shape: superellipse(1.5);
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

  /* ── Detailed Event Logs Tab ── */
  .logs-toolbar {
    padding: 16px 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .logs-filter-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .logs-pills-group {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .logs-search-row {
    display: grid;
    grid-template-columns: minmax(200px, 1.8fr) repeat(3, minmax(128px, 0.8fr));
    gap: 10px;
  }
  .logs-search-row input,
  .logs-search-row select {
    height: 38px;
    font-size: 13px;
    border-radius: var(--r-pill);
    padding-left: 15px;
    text-overflow: ellipsis;
  }
  @media (max-width: 820px) {
    .logs-search-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .logs-search-row .logs-search-input { grid-column: 1 / -1; }
    .logs-search-row select { padding: 0 28px 0 12px; font-size: 12px; background-position: right 10px center; overflow: hidden; white-space: nowrap; }
  }

  .logs-live-btn.active {
    background: var(--ok-container);
    color: var(--on-ok-container);
  }
  .live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--fg-secondary);
    opacity: 0.72;
  }
  .logs-live-btn.active .live-dot {
    background: currentColor;
    opacity: 1;
    animation: livePulse 1.8s ease-in-out infinite;
  }
  @keyframes livePulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.35; transform: scale(0.8); }
  }

  .log-list-card {
    background: var(--surface);
    border-radius: var(--r-card);
    corner-shape: superellipse(1.55);
    box-shadow: var(--shadow-soft);
    overflow: hidden;
  }
  .log-entry {
    border-top: 1px solid var(--outline-soft);
  }
  .log-entry:first-child { border-top: 0; }
  .log-row-btn {
    width: 100%;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    padding: 12px 20px;
    display: grid;
    grid-template-columns: 10px 116px 44px 146px minmax(0, 1fr) auto 60px 16px;
    align-items: center;
    gap: 10px;
    cursor: pointer;
    transition: background 0.14s var(--ease);
  }
  .log-row-btn:hover { background: var(--surface-low); }
  .log-entry.expanded .log-row-btn { background: var(--surface-low); }

  .log-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ok);
    justify-self: center;
  }
  .log-dot.warn { background: var(--warn); }
  .log-dot.error { background: var(--err); }

  .log-ts {
    font-family: var(--mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--fg-muted);
    white-space: nowrap;
  }
  .log-status {
    font-family: var(--mono);
    font-size: 12.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .log-status.ok { color: var(--ok); }
  .log-status.warn { color: var(--warn); }
  .log-status.err { color: var(--err); }
  .log-status.muted { color: var(--fg-muted); }

  .log-kind {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .log-kind-cat {
    font-weight: 600;
    color: var(--fg);
  }
  .log-kind-cat.cat-edge { color: var(--emerald); }
  .log-kind-cat.cat-relay { color: var(--primary); }
  .log-kind-cat.cat-probe { color: var(--info); }
  .log-kind-cat.cat-admin { color: var(--warn); }

  .log-summary-cell {
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: 8px;
    overflow: hidden;
  }
  .log-summary-main {
    font-size: 13px;
    color: var(--fg);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .log-summary-sub {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--fg-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex-shrink: 2;
  }

  .log-tags {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    justify-self: end;
    white-space: nowrap;
  }
  .log-cache-txt {
    font-family: var(--mono);
    font-size: 11.5px;
    font-weight: 500;
    color: var(--fg-secondary);
  }
  .log-cache-txt.edge { color: var(--emerald); }
  .log-cache-txt.do { color: var(--primary); }
  .log-cache-txt.failover { color: var(--warn); }
  .log-auth-tag {
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--surface-high);
    color: var(--fg-secondary);
  }
  .log-auth-tag.ok {
    background: var(--emerald-soft);
    color: var(--emerald);
  }
  .log-auth-tag.warn {
    background: color-mix(in srgb, var(--warn) 14%, transparent);
    color: var(--warn);
  }
  .log-auth-tag.err {
    background: color-mix(in srgb, var(--err) 14%, transparent);
    color: var(--err);
  }

  .log-dur {
    font-family: var(--mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--fg-secondary);
    text-align: right;
    white-space: nowrap;
  }
  .log-chev {
    color: var(--fg-muted);
    display: inline-flex;
    transition: transform 0.2s var(--ease);
  }
  .log-entry.expanded .log-chev { transform: rotate(90deg); color: var(--fg); }

  @media (max-width: 900px) {
    .log-row-btn {
      grid-template-columns: 10px auto auto minmax(0, 1fr) auto 14px;
      grid-template-rows: auto auto;
      padding: 12px 16px;
      gap: 4px 8px;
    }
    .log-dot { grid-column: 1; grid-row: 1; }
    .log-ts { grid-column: 2; grid-row: 1; font-size: 11.5px; }
    .log-status { grid-column: 3; grid-row: 1; font-size: 12px; }
    .log-kind { grid-column: 4; grid-row: 1; display: block; font-size: 11.5px; }
    .log-dur { grid-column: 5; grid-row: 1; font-size: 11.5px; }
    .log-chev { grid-column: 6; grid-row: 1; align-self: center; }
    .log-summary-cell { grid-column: 2 / 7; grid-row: 2; }
    .log-summary-sub, .log-tags { display: none; }
  }

  .log-tray {
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    transition: grid-template-rows 0.22s var(--ease), opacity 0.18s var(--ease);
  }
  .log-entry.expanded .log-tray {
    grid-template-rows: 1fr;
    opacity: 1;
  }
  .log-tray-inner { overflow: hidden; }
  .log-detail-body {
    padding: 4px 20px 18px 38px;
    background: var(--surface-low);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  @media (max-width: 720px) {
    .log-detail-body { padding: 4px 16px 16px; }
  }

  .log-meta-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px 20px;
    padding-top: 10px;
    border-top: 1px solid var(--outline-soft);
  }
  .log-meta-wide { grid-column: span 2; }
  @media (max-width: 720px) {
    .log-meta-grid { grid-template-columns: 1fr; gap: 10px; }
    .log-meta-wide { grid-column: span 1; }
  }
  .log-kv-k {
    font-size: 11px;
    color: var(--fg-muted);
    margin-bottom: 2px;
  }
  .log-kv-v {
    font-family: var(--mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
    overflow-wrap: anywhere;
    word-break: normal;
  }
  .log-kv-sub {
    display: block;
    margin-top: 2px;
    font-size: 11px;
    color: var(--fg-muted);
  }

  .trace-block {
    border-top: 1px solid var(--outline-soft);
    padding-top: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .trace-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .trace-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-secondary);
  }
  .trace-step {
    display: grid;
    grid-template-columns: 28px minmax(0, 1.2fr) 92px 58px minmax(0, 1fr) 64px;
    align-items: center;
    gap: 10px;
    font-family: var(--mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    padding: 6px 0;
    border-top: 1px solid var(--outline-soft);
  }
  .trace-step:first-of-type { border-top: 0; padding-top: 2px; }
  .trace-step-idx { color: var(--fg-muted); font-weight: 600; }
  .trace-step-src { color: var(--fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .trace-step-pick { color: var(--fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .trace-step-msg { color: var(--fg-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .trace-step-lat { text-align: right; color: var(--fg-secondary); }
  @media (max-width: 760px) {
    .trace-step { grid-template-columns: 24px 1fr 48px 56px; }
    .trace-step-pick, .trace-step-msg { display: none; }
  }

  .log-json-box {
    background: var(--surface);
    border-radius: var(--r-field);
    corner-shape: superellipse(1.5);
    overflow: hidden;
  }
  .log-json-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 14px;
    border-bottom: 1px solid var(--outline-soft);
  }
  .log-json-pre {
    margin: 0;
    padding: 12px 14px;
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.52;
    white-space: pre-wrap;
    word-break: break-all;
    max-height: 340px;
    overflow: auto;
  }
  .logs-foot {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4px 0;
  }

  /* ── Optional R2 Backup Drawer (Hidden unless R2 bucket bound) ── */
  .r2-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
  }
  .r2-meta {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-secondary);
    font-variant-numeric: tabular-nums;
    margin-top: 4px;
  }
  .r2-err {
    font-size: 12px;
    color: var(--err);
    margin-top: 4px;
  }
  .r2-list {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--outline-soft);
    display: flex;
    flex-direction: column;
  }
  .r2-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 0;
    border-top: 1px solid var(--outline-soft);
    font-size: 12.5px;
  }
  .r2-row:first-child { border-top: 0; padding-top: 2px; }
  .r2-row-main {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .r2-file {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .r2-sub {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--fg-muted);
    font-variant-numeric: tabular-nums;
  }
  .r2-dl {
    text-decoration: none;
    flex-shrink: 0;
  }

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
    <button id="originCopyBtn" class="origin-copy" type="button" data-i18n-title="copyOriginTitle" title="Copy service URL">
      <span id="originCopyText" class="origin-copy-text">${safeOrigin}</span>
    </button>
  </div>
  <div class="topbar-right">
    <span id="topEpoch" class="epoch-chip hidden">Epoch #1</span>
    <button id="langBtn" class="lang-btn" type="button" title="切换为简体中文" aria-label="切换为简体中文">中文</button>
    <button id="themeBtn" class="icon-btn" type="button" data-i18n-title="toggleTheme" data-i18n-aria="toggleTheme" title="Toggle theme" aria-label="Toggle theme"></button>
    <button id="logoutBtn" class="icon-btn hidden" type="button" data-i18n-title="signOut" data-i18n-aria="signOut" title="Sign out" aria-label="Sign out">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
    </button>
  </div>
</header>

<div class="shell">
  <section id="disabledView" class="auth-stage ${adminEnabled ? "hidden" : ""}">
    <div class="auth-mark" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 15V9M10 18V6M15 14V10M20 17V7"/></svg>
    </div>
    <h2 class="auth-title" data-i18n="disabledTitle">Admin Console Disabled</h2>
    <p class="auth-sub" data-i18n="disabledSub">Configure ADMIN_PASSWORD in Cloudflare Worker Secrets to enable write access.</p>
  </section>

  <section id="loginView" class="auth-stage ${adminEnabled && !authenticated ? "" : "hidden"}">
    <div class="auth-mark" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 15V9M10 18V6M15 14V10M20 17V7"/></svg>
    </div>
    <h2 class="auth-title" data-i18n="loginTitle">Sign in to Hiro Manager</h2>
    <p class="auth-sub" data-i18n="loginSub">Manage native Apple IDs, remote bridges, analytics, and rate limits.</p>
    <form id="loginForm">
      <div class="field">
        <label class="field-label" for="adminPassword" data-i18n="loginPassLabel">Admin Password</label>
        <p class="field-help" data-i18n="loginPassHelp">Matches ADMIN_PASSWORD in Worker Secrets</p>
        <div class="secret-wrap">
          <input id="adminPassword" type="password" autocomplete="current-password" required />
          <button class="eye-btn" type="button" data-toggle-secret="adminPassword" data-i18n-aria="togglePassAria" aria-label="Toggle password visibility"></button>
        </div>
      </div>
      <div class="auth-footer">
        <span id="loginStatus" class="inline-status"></span>
        <button id="loginSubmit" class="btn btn-primary" style="min-width:132px" type="submit" data-i18n="loginSubmit">Sign in</button>
      </div>
    </form>
  </section>

  <main id="appView" class="hidden">
    <!-- Tab 1: Overview & Analytics Dashboard -->
    <div id="tab-overview" class="stack">
      <section class="overview-top">
        <div class="hero-card">
          <div class="hero-head">
            <span class="hero-eyebrow" data-i18n="heroEyebrow">Cache Hit Rate</span>
            <div id="rangePills" class="range-pills" role="tablist" data-i18n-aria="rangeAria" aria-label="Time range">
              <button class="range-btn" data-range="1h" type="button">1h</button>
              <button class="range-btn active" data-range="24h" type="button">24h</button>
              <button class="range-btn" data-range="7d" type="button">7d</button>
            </div>
          </div>

          <div class="hero-figure-row">
            <div>
              <span id="heroInt" class="hero-number">0</span><span id="heroDec" class="hero-number hero-dec">.0%</span>
              <span id="heroTotalUnit" class="hero-unit">0 reqs</span>
            </div>
            <span id="heroDelta" class="hero-delta">Avg —</span>
          </div>

          <div id="tickRuler" class="tick-ruler" data-i18n-aria="rulerAria" aria-label="Cache hit ratio bar"></div>

          <div class="hero-foot">
            <div class="legend-row">
              <span class="legend-item"><span class="legend-swatch edge"></span><span id="legEdge">L1 Edge 0</span></span>
              <span class="legend-item"><span class="legend-swatch do"></span><span id="legDo">L2 DO 0</span></span>
              <span class="legend-item"><span class="legend-swatch origin"></span><span id="legOrigin">Origin 0</span></span>
            </div>
            <span id="heroExtraStat">EAFP failovers: 0</span>
          </div>
        </div>

        <div class="pulse-card">
          <div class="hero-head">
            <span class="hero-eyebrow" data-i18n="epMixEyebrow">Endpoint Traffic Mix</span>
            <span id="pulseClients" class="inline-status">24h clients 0 · 0 active</span>
          </div>
          <div id="endpointBars" class="ep-bars"></div>
          <div class="pulse-foot">
            <div>
              <div class="mini-kv-k" data-i18n="ovSourcesK">Active Pool</div>
              <div id="ovSources" class="mini-kv-v">0 / 0</div>
            </div>
            <div>
              <div class="mini-kv-k" data-i18n="ovCacheK">L2 Cache</div>
              <div id="ovCache" class="mini-kv-v">0</div>
            </div>
            <div>
              <div class="mini-kv-k" data-i18n="ovProfileMixK">Demo / Public API</div>
              <div id="ovProfileMix" class="mini-kv-v">0 / 0</div>
            </div>
            <div>
              <div class="mini-kv-k" data-i18n="ovTgUsersK">TG Users</div>
              <div id="ovTgUsers" class="mini-kv-v">0</div>
            </div>
          </div>
        </div>
      </section>

      <section class="overview-mid">
        <div class="chart-card">
          <div class="hero-head">
            <span class="hero-eyebrow" data-i18n="trendEyebrow">Traffic & Cache Hit Trend</span>
            <div id="chartModePills" class="range-pills">
              <button class="range-btn active" data-cmode="traffic" type="button" data-i18n="cmodeTraffic">Traffic</button>
              <button class="range-btn" data-cmode="hitrate" type="button" data-i18n="cmodeHitrate">Hit Rate</button>
            </div>
          </div>
          <div id="chartStage" class="chart-stage">
            <svg id="trendSvg" class="chart-svg" viewBox="0 0 600 226"></svg>
            <div id="chartTooltip" class="chart-tooltip"></div>
          </div>
        </div>

        <div class="section-block" style="gap:10px;">
          <div class="section-header" style="min-height:28px;padding:0 4px;">
            <span class="hero-eyebrow" data-i18n="topSourcesEyebrow">Top Sources</span>
            <button id="jumpToPoolBtn" class="inline-reset-link" type="button" data-i18n="manageAllSources">Manage all</button>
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
              <h2 class="section-title" data-i18n="routingTitle">Multi-Source Routing</h2>
              <span id="routingStatus" class="inline-status"></span>
            </div>
            <p id="routingDesc" class="strategy-desc">Dispatches directly with EAFP failover, passive cooldowns, and least-in-flight balancing</p>
          </div>
          <div id="strategySeg" class="seg-track" data-index="0" role="radiogroup" data-i18n-aria="routingTitle" aria-label="Multi-Source Routing">
            <span class="seg-thumb" aria-hidden="true"></span>
            <button id="stratRRBtn" class="seg-btn active" type="button" aria-pressed="true" data-i18n="stratRR">EAFP Load Balance</button>
            <button id="stratFailoverBtn" class="seg-btn" type="button" aria-pressed="false" data-i18n="stratFO">Primary Failover</button>
          </div>
        </div>
      </section>

      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title" data-i18n="poolTitle">Source Pool</h2>
            <div id="poolFilterPills" class="range-pills">
              <button class="range-btn active" data-filter="all" type="button" data-i18n="filterAll">All</button>
              <button class="range-btn" data-filter="admin" type="button" data-i18n="filterAdmin">Admin</button>
              <button class="range-btn" data-filter="tg" type="button" data-i18n="filterTg">TG Users</button>
              <button class="range-btn" data-filter="native" type="button" data-i18n="filterNative">Native TS</button>
              <button class="range-btn" data-filter="relay" type="button" data-i18n="filterRelay">Bridges</button>
            </div>
            <span id="poolStatus" class="inline-status"></span>
            <button id="resetAllHealthBtn" class="inline-reset-link hidden" type="button" data-i18n="resetAllHealth">Reset all</button>
          </div>
          <div class="btn-row pool-add-row">
            <button id="toggleImportDrawer" class="btn btn-tonal btn-sm" style="min-width:86px" type="button" data-i18n="btnImport">Import JSON</button>
            <button id="toggleRelayDrawer" class="btn btn-tonal btn-sm" style="min-width:108px" type="button" data-i18n="btnAddRelay">Add Bridge</button>
            <button id="toggleLoginDrawer" class="btn btn-primary btn-sm" style="min-width:116px" type="button" data-i18n="btnLoginApple">Sign in Apple ID</button>
          </div>
        </div>

        <!-- Drawer 1: Native Apple ID Login -->
        <div id="loginDrawer" class="drawer">
          <div class="drawer-inner">
            <form id="nativeLoginForm" class="drawer-card">
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="appleEmail" data-i18n="appleEmailLabel">Apple ID Email</label>
                  <p class="field-help" data-i18n="appleEmailHelp">Session credentials are persisted in Durable Object SQLite</p>
                  <input id="appleEmail" type="email" autocomplete="username" placeholder="name@example.com" required />
                </div>
                <div class="field">
                  <label class="field-label" for="applePass" data-i18n="applePassLabel">Password</label>
                  <p class="field-help" data-i18n="applePassHelp">Used only for Apple authentication; never stored in plaintext</p>
                  <div class="secret-wrap">
                    <input id="applePass" type="password" autocomplete="current-password" required />
                    <button class="eye-btn" type="button" data-toggle-secret="applePass" data-i18n-aria="togglePassAria" aria-label="Toggle password visibility"></button>
                  </div>
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="appleRegion" data-i18n="appleRegionLabel">Region Code (optional)</label>
                  <p class="field-help" data-i18n="appleRegionHelp">Leave blank to auto-detect from storefront (e.g. jp / us / cn)</p>
                  <input id="appleRegion" class="mono-input" type="text" data-i18n-placeholder="phAutoDetect" placeholder="Auto-detect" />
                </div>
                <div id="twoFactorField" class="field hidden">
                  <label class="field-label" for="apple2fa" data-i18n="apple2faLabel">6-Digit 2FA Code</label>
                  <p class="field-help" data-i18n="apple2faHelp">Enter the 6-digit code shown on your trusted device and submit again</p>
                  <input id="apple2fa" class="mono-input" type="text" inputmode="numeric" maxlength="8" placeholder="000000" />
                </div>
              </div>
              <div class="form-foot">
                <label class="inline-switch-label">
                  <span class="switch"><input id="applePreProvision" type="checkbox" /><span class="slider"></span></span>
                  <span data-i18n="applePreProvision">Pre-provision device via GSA</span>
                </label>
                <div class="btn-row">
                  <button class="btn btn-ghost btn-sm" type="button" data-close-drawers data-i18n="btnCancel">Cancel</button>
                  <button id="nativeLoginSubmit" class="btn btn-primary btn-sm" type="submit" data-i18n="nativeLoginSubmit">Sign in & Add</button>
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
                  <label class="field-label" for="relayName" data-i18n="relayNameLabel">Bridge Name</label>
                  <p class="field-help" data-i18n="relayNameHelp">Leave blank to use the upstream hostname</p>
                  <input id="relayName" type="text" placeholder="Tokyo Wrapper Lite" />
                </div>
                <div class="field">
                  <label class="field-label" for="relayRegions" data-i18n="relayRegionsLabel">Regions (optional)</label>
                  <p class="field-help" data-i18n="relayRegionsHelp">Leave blank to auto-discover regions from upstream /status</p>
                  <input id="relayRegions" class="mono-input" type="text" data-i18n-placeholder="phAutoProbeRegions" placeholder="Auto-probe, e.g. jp, us" />
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="relayUrl" data-i18n="relayUrlLabel">Upstream Wrapper URL</label>
                  <p class="field-help" data-i18n="relayUrlHelp">Supports URLs with embedded credentials (https://token@host)</p>
                  <input id="relayUrl" class="mono-input" type="text" placeholder="https://wrapper.example.com" required />
                </div>
                <div class="field">
                  <label class="field-label" for="relayToken" data-i18n="relayTokenLabel">Bearer Token (optional)</label>
                  <p class="field-help" data-i18n="relayTokenHelp">Leave blank if unauthenticated or embedded in the URL</p>
                  <div class="secret-wrap">
                    <input id="relayToken" class="mono-input" type="password" autocomplete="off" data-i18n-placeholder="phOptional" placeholder="Optional" />
                    <button class="eye-btn" type="button" data-toggle-secret="relayToken" data-i18n-aria="toggleSecretAria" aria-label="Toggle token visibility"></button>
                  </div>
                </div>
              </div>
              <div class="form-foot">
                <label class="inline-switch-label">
                  <span class="switch"><input id="relaySetDefault" type="checkbox" /><span class="slider"></span></span>
                  <span data-i18n="relaySetDefault">Set as default primary source</span>
                </label>
                <div class="btn-row">
                  <button class="btn btn-ghost btn-sm" type="button" data-close-drawers data-i18n="btnCancel">Cancel</button>
                  <button id="relaySaveSubmit" class="btn btn-primary btn-sm" type="submit" data-i18n="relaySaveSubmit">Save Bridge</button>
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
                  <label class="field-label" for="impUser" data-i18n="impUserLabel">Label / Email (optional)</label>
                  <p class="field-help" data-i18n="impUserHelp">Used for display in the source pool list</p>
                  <input id="impUser" type="text" placeholder="name@example.com" />
                </div>
                <div class="field">
                  <label class="field-label" for="impRegion" data-i18n="impRegionLabel">Region Code (optional)</label>
                  <p class="field-help" data-i18n="impRegionHelp">Leave blank to infer from storefront ID</p>
                  <input id="impRegion" class="mono-input" type="text" placeholder="jp" />
                </div>
              </div>
              <div class="grid-2">
                <div class="field">
                  <label class="field-label" for="impDevice" data-i18n="impDeviceLabel">device.json</label>
                  <p class="field-help" data-i18n="impDeviceHelp">Compatible with Hiro / amcore-hiro-go device exports</p>
                  <textarea id="impDevice" placeholder='{"guid":"...","state":{...}}' required></textarea>
                </div>
                <div class="field">
                  <label class="field-label" for="impSession" data-i18n="impSessionLabel">session.json</label>
                  <p class="field-help" data-i18n="impSessionHelp">Must include dsid and passwordToken fields</p>
                  <textarea id="impSession" placeholder='{"dsid":"...","passwordToken":"..."}' required></textarea>
                </div>
              </div>
              <div class="form-foot">
                <span class="field-help" style="margin:0" data-i18n="impMergedHelp">Supports importing combined JSON files exported by this console</span>
                <div class="btn-row">
                  <input id="impFileInput" type="file" accept=".json,application/json" class="hidden" />
                  <button id="impFileBtn" class="btn btn-sm" type="button" data-i18n="impFileBtn">Choose JSON File</button>
                  <button class="btn btn-ghost btn-sm" type="button" data-close-drawers data-i18n="btnCancel">Cancel</button>
                  <button id="nativeImportSubmit" class="btn btn-primary btn-sm" type="submit" data-i18n="nativeImportSubmit">Import & Add</button>
                </div>
              </div>
            </form>
          </div>
        </div>

        <div id="sourcesList"></div>
      </section>
    </div>

    <!-- Tab 3: Output Capabilities & Live Endpoint Inspector -->
    <div id="tab-output" class="stack hidden">
      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title" data-i18n="outputTitle">Key Output Capabilities</h2>
            <span id="outputStatus" class="inline-status"></span>
          </div>
          <div id="capProfileSeg" class="seg-track" data-index="0" role="radiogroup" data-i18n-aria="capProfileAria" aria-label="Capability profile">
            <span class="seg-thumb" aria-hidden="true"></span>
            <button id="capProfileDemo" class="seg-btn active" type="button" aria-pressed="true" data-i18n="capProfileDemo">Demo</button>
            <button id="capProfilePublic" class="seg-btn" type="button" aria-pressed="false" data-i18n="capProfilePublic">Public API</button>
          </div>
        </div>
        <div class="m3-group">
          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title"><span data-i18n="aesTitle">Standard AES-128-CBC</span><code>aes128cbc</code></div>
              <div class="setting-desc" data-i18n="aesDesc">Emits ~115 B compact key + IV; verifies white-box upstreams for modern hardware clients</div>
            </div>
            <label class="switch">
              <input id="capAes" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title"><span data-i18n="x86Title">x86_64 White-Box Template</span><code>x86</code></div>
              <div class="setting-desc" data-i18n="x86Desc">Synthesizes ~55 KB templates in ~0.12 ms via GF(2) re-encoding for AM-hook & legacy clients</div>
            </div>
            <label class="switch">
              <input id="capX86" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div id="defaultFmtRow" class="m3-item setting-slab hidden">
            <div>
              <div class="setting-title" data-i18n="defFmtTitle">Default output when format is omitted</div>
              <div class="setting-desc" data-i18n="defFmtDesc">Modern clients pass ?format= from /status; legacy clients usually omit it</div>
            </div>
            <div id="defFmtSeg" class="seg-track" data-index="0" role="radiogroup" data-i18n-aria="defFmtAria" aria-label="Default key format">
              <span class="seg-thumb" aria-hidden="true"></span>
              <button id="defFmtX86" class="seg-btn active" type="button" aria-pressed="true" data-i18n="defFmtX86">x86 White-Box</button>
              <button id="defFmtAes" class="seg-btn" type="button" aria-pressed="false">aes128cbc</button>
            </div>
          </div>
          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title"><span data-i18n="webPlaybackTitle">WebPlayback Manifest</span><code>/webplayback</code></div>
              <div class="setting-desc" data-i18n="webPlaybackDesc">Serves MV master HLS playlists (with keyServerUrl/keyCertUrl) and legacy Widevine AAC-LC</div>
            </div>
            <label class="switch">
              <input id="capWebPlayback" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title"><span data-i18n="licenseTitle">DRM License Exchange</span><code>POST /license</code></div>
              <div class="setting-desc" data-i18n="licenseDesc">Proxies uncached Widevine (wv) and PlayReady (pr) challenges under rate &amp; body limits</div>
            </div>
            <label class="switch">
              <input id="capLicense" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title"><span data-i18n="mvFpTitle">MV FairPlay Key Extension</span><code>/key?kind=mv</code></div>
              <div class="setting-desc" data-i18n="mvFpDesc">Unwraps 1080p MV FairPlay ExtendedCK/EncryptedCK keys via native Hiro into aes128cbc</div>
            </div>
            <label class="switch">
              <input id="capMvFairPlay" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title"><span data-i18n="classicTitle">Classic Non-Fragmented Assets</span><code>/classic</code></div>
              <div class="setting-desc" data-i18n="classicDesc">Dispatches .m4p/.m4v URLs and pre-derived per-track AES-128 keys via native Hiro accounts</div>
            </div>
            <label class="switch">
              <input id="capClassic" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>
        </div>
      </section>

      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title" data-i18n="probeTitle">Live Endpoint Inspector</h2>
            <span id="probeStatus" class="inline-status"></span>
          </div>
          <div class="btn-row">
            <button id="probePrefetchBtn" class="btn btn-tonal btn-sm hidden" type="button" data-i18n="probePrefetch">Fill Prefetch Key</button>
            <button id="probeRunBtn" class="btn btn-primary btn-sm" style="min-width:96px" type="button" data-i18n="probeRun">Run Probe</button>
          </div>
        </div>
        <div class="surface-card">
          <div class="probe-top">
            <div class="endpoint-bar">
              <div id="probeEndpoints" class="endpoint-pills" role="tablist" data-i18n-aria="probeEndpointsAria" aria-label="Probe endpoints">
                <button class="ep-btn active" data-ep="/status" type="button">/status</button>
                <button class="ep-btn" data-ep="/m3u8" type="button">/m3u8</button>
                <button class="ep-btn" data-ep="/key" type="button">/key</button>
                <button class="ep-btn" data-ep="/lyrics" type="button">/lyrics</button>
                <button class="ep-btn" data-ep="/webplayback" type="button">/webplayback</button>
                <button class="ep-btn" data-ep="/classic" type="button">/classic</button>
                <button class="ep-btn" data-ep="/license" type="button">/license</button>
              </div>
              <div class="btn-row">
                <select id="probeProfile" style="width:auto;height:36px;font-size:13px;min-width:128px;border-radius:9999px;padding-left:14px;" data-i18n-aria="probeProfileAria" aria-label="Target profile">
                  <option value="demo" data-i18n="capProfileDemo">Demo</option>
                  <option value="public" data-i18n="capProfilePublic">Public API</option>
                </select>
                <select id="probeInstance" style="width:auto;height:36px;font-size:13px;min-width:184px;border-radius:9999px;padding-left:16px;" data-i18n-aria="probeTargetAria" aria-label="Target source">
                  <option value="">Auto pool routing</option>
                </select>
                <label class="inline-switch-label" style="font-size:13px;gap:10px;">
                  <span class="switch"><input id="probeBypass" type="checkbox" /><span class="slider"></span></span>
                  <span data-i18n="probeBypass">Bypass cache</span>
                </label>
              </div>
            </div>

            <div id="probeParams" class="probe-params hidden">
              <div id="pWrapAdam" class="hidden">
                <input id="probeAdamId" class="mono-input" type="text" data-i18n-placeholder="phAdamId" placeholder="adamId, e.g. 1720704575" />
              </div>
              <div id="pWrapUri" class="hidden">
                <input id="probeUri" class="mono-input" type="text" placeholder="skd://itunes.apple.com/..." />
              </div>
              <div id="pWrapKeyKind" class="hidden">
                <select id="probeKeyKind" data-i18n-aria="probeKeyKindAria" aria-label="Key kind">
                  <option value="" data-i18n="probeOptKeyAudio">Audio (/key)</option>
                  <option value="mv" data-i18n="probeOptKeyMv">MV FairPlay (kind=mv)</option>
                </select>
              </div>
              <div id="pWrapFmt" class="hidden">
                <select id="probeFormat" data-i18n-aria="probeFmtAria" aria-label="Key format">
                  <option value="" data-i18n="probeOptDefFmt">Default format</option>
                  <option value="aes128cbc">aes128cbc</option>
                  <option value="x86" data-i18n="probeOptX86">x86 White-Box</option>
                </select>
              </div>
              <div id="pWrapMedia" class="hidden">
                <select id="probeMedia" data-i18n-aria="probeMediaAria" aria-label="Classic media filter">
                  <option value="all" data-i18n="probeOptMediaAll">All media</option>
                  <option value="video" data-i18n="probeOptMediaVideo">Video (.m4v)</option>
                  <option value="audio" data-i18n="probeOptMediaAudio">Audio (.m4p)</option>
                </select>
              </div>
              <div id="pWrapDrmType" class="hidden">
                <select id="probeDrmType" data-i18n-aria="probeDrmAria" aria-label="DRM type">
                  <option value="wv">Widevine (wv)</option>
                  <option value="pr">PlayReady (pr)</option>
                </select>
              </div>
              <div id="pWrapChallenge" class="hidden">
                <input id="probeChallenge" class="mono-input" type="text" data-i18n-placeholder="phProbeChallenge" placeholder="Base64 DRM challenge" />
              </div>
              <div id="pWrapRegion" class="hidden">
                <input id="probeRegion" class="mono-input" type="text" data-i18n-placeholder="phProbeRegion" placeholder="region (optional, e.g. jp)" />
              </div>
              <div id="pWrapLang" class="hidden">
                <input id="probeLang" class="mono-input" type="text" data-i18n-placeholder="phProbeLang" placeholder="language (optional, e.g. ja-JP)" />
              </div>
              <div id="pWrapSyllable" class="hidden" style="display:flex;align-items:center;">
                <label class="inline-switch-label" style="font-size:13px;">
                  <span class="switch"><input id="probeSyllable" type="checkbox" checked /><span class="slider"></span></span>
                  <span data-i18n="probeSyllable">Syllable lyrics</span>
                </label>
              </div>
            </div>
          </div>

          <div class="probe-console">
            <div class="probe-console-head">
              <div id="probeMetaStrip" class="probe-meta-strip">
                <span data-i18n="probeReady">Ready — click Run Probe to inspect live routing and output</span>
              </div>
              <button id="probeCopyBtn" class="btn btn-ghost btn-xs hidden" type="button" data-i18n="probeCopy">Copy JSON</button>
            </div>
            <pre id="probeOutput" class="probe-code">{}</pre>
          </div>
        </div>
      </section>
    </div>

    <!-- Tab 4: Detailed Event Logs (144h DO SQLite) -->
    <div id="tab-logs" class="stack hidden">
      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title" data-i18n="logsTitle">Event Logs</h2>
            <span id="logsStatsStatus" class="inline-status">144h</span>
          </div>
          <div class="btn-row">
            <button id="logsLiveBtn" class="btn btn-tonal btn-sm logs-live-btn" style="min-width:86px" type="button">
              <span class="live-dot" aria-hidden="true"></span>
              <span id="logsLiveLabel" data-i18n="logsLiveOff">Live 5s</span>
            </button>
            <button id="logsRefreshBtn" class="btn btn-tonal btn-sm" type="button" data-i18n="logsRefresh">Refresh</button>
            <button id="logsR2Btn" class="btn btn-tonal btn-sm hidden" type="button" data-i18n="logsR2Btn">R2 Backup</button>
            <button id="logsExportBtn" class="btn btn-tonal btn-sm" type="button" data-i18n="logsExport">Export</button>
            <button id="logsClearBtn" class="btn btn-danger-tonal btn-sm" style="min-width:74px" type="button" data-i18n="logsClear">Clear</button>
          </div>
        </div>

        <div id="logsR2Drawer" class="drawer">
          <div class="drawer-inner">
            <div class="drawer-card">
              <div class="r2-head">
                <div style="min-width:0;flex:1;">
                  <div class="section-header-left">
                    <span class="section-title" style="font-size:14px" data-i18n="r2Title">R2 Log Archives</span>
                    <span id="r2ActionStatus" class="inline-status"></span>
                  </div>
                  <div id="r2SummaryLine" class="r2-meta"></div>
                  <div id="r2ErrorLine" class="r2-err hidden"></div>
                </div>
                <div class="btn-row">
                  <button id="r2RunNowBtn" class="btn btn-primary btn-sm" style="min-width:116px" type="button" data-i18n="r2RunNow">Back up now</button>
                  <button id="r2CloseBtn" class="btn btn-ghost btn-sm" type="button" data-i18n="btnCollapse">Close</button>
                </div>
              </div>
              <div id="r2ArchiveList" class="r2-list"></div>
            </div>
          </div>
        </div>

        <div class="surface-card logs-toolbar">
          <div class="logs-filter-row">
            <div class="logs-pills-group">
              <div id="logCatPills" class="range-pills" role="tablist" data-i18n-aria="logsCatAria" aria-label="Log category">
                <button class="range-btn active" data-lcat="" type="button" data-i18n="logsCatAll">All</button>
                <button class="range-btn" data-lcat="relay" type="button" data-i18n="logsCatRelay">Relay</button>
                <button class="range-btn" data-lcat="edge" type="button" data-i18n="logsCatEdge">Edge</button>
                <button class="range-btn" data-lcat="probe" type="button" data-i18n="logsCatProbe">Probe</button>
                <button class="range-btn" data-lcat="admin" type="button" data-i18n="logsCatAdmin">Admin</button>
              </div>
              <div id="logLevelPills" class="range-pills" role="tablist" data-i18n-aria="logsLevelAria" aria-label="Log severity">
                <button class="range-btn active" data-llevel="" type="button" data-i18n="logsLevelAll">All</button>
                <button class="range-btn" data-llevel="warn+" type="button" data-i18n="logsLevelWarn">Warn+</button>
                <button class="range-btn" data-llevel="error" type="button" data-i18n="logsLevelErr">Error</button>
              </div>
            </div>
            <div id="logHoursPills" class="range-pills" role="tablist" data-i18n-aria="logsWindowAria" aria-label="Log window">
              <button class="range-btn" data-lhours="1" type="button">1h</button>
              <button class="range-btn" data-lhours="24" type="button">24h</button>
              <button class="range-btn" data-lhours="72" type="button">72h</button>
              <button class="range-btn active" data-lhours="144" type="button">144h</button>
            </div>
          </div>

          <div class="logs-search-row">
            <input id="logSearchInput" class="mono-input logs-search-input" type="text" data-i18n-placeholder="logsSearchPh" placeholder="Search adamId, IP, path, source, error, CF-Ray..." />
            <select id="logCacheFilter" data-i18n-aria="logsCacheAria" aria-label="Cache state">
              <option value="" data-i18n="logsCacheAll">All cache states</option>
              <option value="EDGE-HIT">EDGE-HIT</option>
              <option value="DO-HIT">DO-HIT</option>
              <option value="COALESCED">COALESCED</option>
              <option value="MISS">MISS</option>
            </select>
            <select id="logStatusFilter" data-i18n-aria="logsStatusAria" aria-label="Status filter">
              <option value="" data-i18n="logsStatusAll">All statuses</option>
              <option value="2xx">2xx OK</option>
              <option value="4xx">4xx Client</option>
              <option value="401">401 Auth</option>
              <option value="403">403 Origin</option>
              <option value="404">404 Not Found</option>
              <option value="429">429 Rate Limit</option>
              <option value="5xx">5xx Server</option>
              <option value="failover" data-i18n="logsStatusFailover">EAFP Failover</option>
            </select>
            <select id="logSourceFilter" data-i18n-aria="logsSourceAria" aria-label="Source filter">
              <option value="" data-i18n="logsSourceAll">All sources</option>
            </select>
          </div>
        </div>

        <div id="logsContainer"></div>
        <div id="logsFoot" class="logs-foot hidden">
          <button id="logsMoreBtn" class="btn btn-tonal btn-sm" type="button" data-i18n="logsLoadMore">Load older logs</button>
        </div>
      </section>
    </div>

    <!-- Tab 5: Access Control, Global Rate Limits & Cache -->
    <div id="tab-policy" class="stack hidden">
      <form id="policyForm" class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title" data-i18n="policyTitle">Access & Rate Limits</h2>
            <span id="policyStatus" class="inline-status"></span>
          </div>
          <button id="savePolicyBtn" class="btn btn-primary btn-sm" style="min-width:110px" type="submit" data-i18n="savePolicy">Save Policy</button>
        </div>

        <div class="m3-group">
          <div class="m3-item slab-pad">
            <div class="field">
              <label class="field-label" for="cfgOrigins" data-i18n="originsLabel">Allowed Origins</label>
              <p class="field-help" data-i18n="originsHelp">Comma-separated origins; cache hits do not consume origin quotas below</p>
              <input id="cfgOrigins" class="mono-input" type="text" placeholder="https://demo.amdl.dev" />
            </div>
          </div>

          <div class="m3-item setting-slab">
            <div class="setting-title" data-i18n="enforceOriginTitle">Reject public requests missing an Origin header</div>
            <label class="switch">
              <input id="cfgEnforceOrigin" type="checkbox" />
              <span class="slider"></span>
            </label>
          </div>

          <div class="m3-item setting-slab">
            <label class="setting-title" for="cfgDemoSessionRequired" data-i18n="demoSessionRequired">Require a Turnstile session for Demo</label>
            <span class="switch">
              <input id="cfgDemoSessionRequired" type="checkbox" />
              <span class="slider"></span>
            </span>
          </div>

          <div class="m3-item setting-slab">
            <div>
              <label class="setting-title" for="cfgDemoDpopRequired" data-i18n="demoDpopRequired">Require DPoP signatures</label>
              <div id="demoDpopHelp" class="setting-desc" data-i18n="demoDpopHelp">For Demo sessions only. When off, log results without blocking.</div>
            </div>
            <span class="switch">
              <input id="cfgDemoDpopRequired" type="checkbox" aria-describedby="demoDpopHelp" />
              <span class="slider"></span>
            </span>
          </div>

          <div class="m3-item setting-slab">
            <div>
              <div class="setting-title" id="demoEpoch"></div>
              <div class="setting-desc" id="demoRevokeHelp" data-i18n="demoRevokeHelp">All Demo users will need to verify again.</div>
            </div>
            <button id="revokeDemoBtn" class="btn btn-danger-tonal btn-sm" style="min-width:108px" type="button"
              aria-describedby="demoRevokeHelp" data-i18n="revokeDemo">Revoke all</button>
          </div>

          <div class="m3-item slab-pad">
            <p class="sub-section-label" data-i18n="demoUnverifiedSub">Demo unverified grace quota (set 0 to require verification immediately)</p>
            <div class="grid-3">
              <div class="field">
                <label class="field-label" for="cfgDemoUnverifiedMiss" data-i18n="demoUnverifiedMissLabel">Unverified daily misses</label>
                <div class="input-unit-wrap">
                  <input id="cfgDemoUnverifiedMiss" class="num-input" type="number" min="0" max="10000" placeholder="5" />
                  <span class="input-unit" data-i18n="unitRpd">req/d</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgDemoUnverifiedTotal" data-i18n="demoUnverifiedTotalLabel">Unverified daily total</label>
                <div class="input-unit-wrap">
                  <input id="cfgDemoUnverifiedTotal" class="num-input" type="number" min="0" max="10000" placeholder="20" />
                  <span class="input-unit" data-i18n="unitRpd">req/d</span>
                </div>
              </div>
              <div></div>
            </div>
          </div>

          <div class="m3-item slab-pad">
            <p class="sub-section-label" data-i18n="quotasSub">Demo 4D per-IP limits & auto-scaling global caps (leave global blank for auto)</p>
            <div class="grid-3" style="margin-bottom:16px">
              <div class="field">
                <label class="field-label" for="cfgIpEdgeQps" data-i18n="ipEdgeQpsLabel">Per-IP edge QPS (all)</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpEdgeQps" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRps">req/s</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgIpOriginQps" data-i18n="ipOriginQpsLabel">Per-IP origin QPS</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpOriginQps" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRps">req/s</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgIpConc" data-i18n="ipConcLabel">Per-IP concurrency</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpConc" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitConc">conc</span>
                </div>
              </div>
            </div>
            <div class="grid-3" style="margin-bottom:16px">
              <div class="field">
                <label class="field-label" for="cfgIpMin" data-i18n="ipMinLabel">Per-IP origin RPM</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpMin" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRpm">req/m</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgIpDay" data-i18n="ipDayLabel">Per-IP daily misses</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpDay" class="num-input" type="number" min="1" placeholder="500" />
                  <span class="input-unit" data-i18n="unitRpd">req/d</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgIpTotalDay" data-i18n="ipTotalDayLabel">Per-IP daily total</label>
                <div class="input-unit-wrap">
                  <input id="cfgIpTotalDay" class="num-input" type="number" min="1" placeholder="2500" />
                  <span class="input-unit" data-i18n="unitRpd">req/d</span>
                </div>
              </div>
            </div>
            <div class="grid-3">
              <div class="field">
                <label class="field-label" for="cfgGlobalMin" data-i18n="globalMinLabel">Global per minute</label>
                <p id="globalMinHint" class="field-help"></p>
                <div class="input-unit-wrap">
                  <input id="cfgGlobalMin" class="num-input" type="number" min="1" data-i18n-placeholder="globalAutoPh" placeholder="Auto" />
                  <span class="input-unit" data-i18n="unitRpm">req/m</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgGlobalConc" data-i18n="globalConcLabel">Global concurrency</label>
                <p id="globalConcHint" class="field-help"></p>
                <div class="input-unit-wrap">
                  <input id="cfgGlobalConc" class="num-input" type="number" min="1" data-i18n-placeholder="globalAutoPh" placeholder="Auto" />
                  <span class="input-unit" data-i18n="unitConc">conc</span>
                </div>
              </div>
              <div></div>
            </div>
          </div>

          <div class="m3-item slab-pad">
            <p class="sub-section-label" data-i18n="publicApiSub">Standalone Public API & Telegram Bot Quotas</p>
            <div class="grid-3" style="margin-bottom:16px">
              <div class="field">
                <label class="field-label" for="cfgPublicHosts" data-i18n="publicHostsLabel">Public API Hosts</label>
                <p class="field-help" data-i18n="publicHostsHelp">Comma-separated hosts requiring API keys; leave blank to disable</p>
                <input id="cfgPublicHosts" class="mono-input" type="text" placeholder="hm.amdl.dev" />
              </div>
              <div class="field">
                <label class="field-label" for="cfgPublicBaseUrl" data-i18n="publicBaseUrlLabel">Public API Base URL</label>
                <p class="field-help" data-i18n="publicBaseUrlHelp">Shown in Telegram Bot help; derived from first host if empty</p>
                <input id="cfgPublicBaseUrl" class="mono-input" type="text" placeholder="https://hm.amdl.dev" />
              </div>
              <div class="field">
                <label class="field-label" for="cfgTgBotUser" data-i18n="tgBotUserLabel">Telegram Bot Username</label>
                <p class="field-help" data-i18n="tgBotUserHelp">Linked from the public API landing page (without @)</p>
                <input id="cfgTgBotUser" class="mono-input" type="text" placeholder="hiro_auth_bot" />
              </div>
            </div>
            <div class="grid-3" style="margin-bottom:16px">
              <div class="field">
                <label class="field-label" for="cfgPubEdgeQps" data-i18n="pubEdgeQpsLabel">User base edge QPS</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubEdgeQps" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRps">req/s</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgPubOriginQps" data-i18n="pubOriginQpsLabel">User base origin QPS</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubOriginQps" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRps">req/s</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgPubConc" data-i18n="pubConcLabel">User base concurrency</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubConc" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitConc">conc</span>
                </div>
              </div>
            </div>
            <div class="grid-3" style="margin-bottom:16px">
              <div class="field">
                <label class="field-label" for="cfgPubMin" data-i18n="pubMinLabel">User base origin RPM</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubMin" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRpm">req/m</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgPubDay" data-i18n="pubDayLabel">User base daily misses</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubDay" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRpd">req/d</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgPubTotalDay" data-i18n="pubTotalDayLabel">User base daily total</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubTotalDay" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRpd">req/d</span>
                </div>
              </div>
            </div>
            <div class="grid-3" style="margin-bottom:16px">
              <div class="field">
                <label class="field-label" for="cfgPubLicDay" data-i18n="pubLicDayLabel">User /license per day</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubLicDay" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRpd">req/d</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgPubInvalidQps" data-i18n="pubInvalidQpsLabel">Invalid-key IP QPS</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubInvalidQps" class="num-input" type="number" min="1" />
                  <span class="input-unit" data-i18n="unitRps">req/s</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgPubMaxAcc" data-i18n="pubMaxAccLabel">Max accounts per user</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubMaxAcc" class="num-input" type="number" min="1" max="20" />
                  <span class="input-unit">#</span>
                </div>
              </div>
            </div>
            <div class="grid-3">
              <div class="field">
                <label class="field-label" for="cfgPubMult" data-i18n="pubMultLabel">Sponsor daily multiplier</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubMult" class="num-input" type="number" min="1" max="20" />
                  <span class="input-unit">x</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="cfgPubRateMult" data-i18n="pubRateMultLabel">Sponsor rate multiplier</label>
                <div class="input-unit-wrap">
                  <input id="cfgPubRateMult" class="num-input" type="number" min="1" max="20" />
                  <span class="input-unit">x</span>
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
            <h2 class="section-title" data-i18n="banTitle">IP / Subnet Bans</h2>
            <span id="banStatus" class="inline-status"></span>
          </div>
        </div>
        <div class="surface-card slab-pad">
          <div class="setting-desc" style="margin-bottom:12px" data-i18n="banDesc">Auto-ban triggers on sustained 429 bursts (30/min → 24h, repeat within 7d → 7d). Banned IPs / IPv6 /48 subnets are rejected with 403 at Edge.</div>
          <form id="banAddForm" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px;">
            <input id="banKeyInput" class="mono-input" style="flex:1.4;min-width:210px;" type="text" data-i18n-placeholder="banKeyPh" placeholder="IPv4 or IPv6 /48 (e.g. 2a00:1d35:3d4d::/48)" required />
            <select id="banDurationSelect" style="width:auto;min-width:118px;height:44px;" data-i18n-aria="banDurAria" aria-label="Ban duration">
              <option value="24" data-i18n="banDur24h">24 hours</option>
              <option value="168" data-i18n="banDur7d">7 days</option>
              <option value="0" data-i18n="banDurPerm">Permanent</option>
            </select>
            <input id="banReasonInput" style="flex:1;min-width:150px;" type="text" data-i18n-placeholder="banReasonPh" placeholder="Reason (optional)" />
            <button id="banAddBtn" class="btn btn-danger-tonal" style="height:44px;padding:0 18px;" type="submit" data-i18n="banAddBtn">Ban</button>
          </form>
          <div id="bansList" class="m3-group"></div>
        </div>
      </section>

      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title" data-i18n="cacheTitle">Cache Maintenance</h2>
            <span id="cacheStatus" class="inline-status"></span>
          </div>
        </div>
        <div class="surface-card setting-slab">
          <div>
            <div class="setting-title" data-i18n="cacheSlabTitle">L2 Cache & Edge Epoch</div>
            <div id="cachePolicySummary" class="setting-desc">0 cached entries (0 B, 0 in memory)</div>
          </div>
          <button id="purgeCacheBtn" class="btn btn-sm" type="button" data-i18n="purgeBtn">Purge Cache & Bump Epoch</button>
        </div>
      </section>
    </div>

    <!-- Tab 6: Telegram Bot & API Key Users -->
    <div id="tab-users" class="stack hidden">
      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title" data-i18n="tgWebhookTitle">Telegram Bot & Webhook</h2>
            <span id="tgWebhookStatus" class="inline-status"></span>
          </div>
          <div class="btn-row">
            <button id="tgWebhookRefreshBtn" class="btn btn-tonal btn-sm" type="button" data-i18n="logsRefresh">Refresh</button>
            <button id="tgWebhookDeleteBtn" class="btn btn-danger-tonal btn-sm" type="button" data-i18n="tgWebhookRemove">Remove Webhook</button>
          </div>
        </div>
        <div class="surface-card slab-pad">
          <div id="tgWebhookMeta" class="setting-desc" style="margin-bottom:12px"></div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <input id="tgWebhookUrl" class="mono-input" style="flex:1;min-width:240px;" type="url" placeholder="https://hm.amdl.dev/_tg/webhook" />
            <button id="tgWebhookSetBtn" class="btn btn-primary" style="height:44px;padding:0 20px;" type="button" data-i18n="tgWebhookSet">Register Webhook</button>
          </div>
        </div>
      </section>

      <section class="section-block">
        <div class="section-header">
          <div class="section-header-left">
            <h2 class="section-title" data-i18n="tgUsersTitle">Telegram API Key Users</h2>
            <span id="tgUsersStatus" class="inline-status"></span>
          </div>
          <button id="tgUsersRefreshBtn" class="btn btn-tonal btn-sm" type="button" data-i18n="logsRefresh">Refresh</button>
        </div>
        <div id="tgUsersList" class="m3-group"></div>
      </section>
    </div>
  </main>
</div>

<!-- Bottom Scroll Fade Scrim + Floating Bottom Capsule Navigation Dock -->
<div id="dockScrim" class="dock-scrim hidden" aria-hidden="true"></div>
<nav id="bottomDock" class="bottom-dock hidden" role="tablist" data-i18n-aria="navAria" aria-label="Primary navigation">
  <button class="dock-btn active" data-tab="overview" role="tab" aria-selected="true" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>
    <span data-i18n="navOverview">Overview</span>
  </button>
  <button class="dock-btn" data-tab="sources" role="tab" aria-selected="false" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><line x1="7" y1="7" x2="7.01" y2="7"/><line x1="7" y1="17" x2="7.01" y2="17"/></svg>
    <span data-i18n="navSources">Sources</span>
  </button>
  <button class="dock-btn" data-tab="users" role="tab" aria-selected="false" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
    <span data-i18n="navUsers">Users</span>
  </button>
  <button class="dock-btn" data-tab="output" role="tab" aria-selected="false" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
    <span data-i18n="navOutput">Inspector</span>
  </button>
  <button class="dock-btn" data-tab="logs" role="tab" aria-selected="false" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>
    <span data-i18n="navLogs">Logs</span>
  </button>
  <button class="dock-btn" data-tab="policy" role="tab" aria-selected="false" type="button">
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
    <span data-i18n="navPolicy">Policy</span>
  </button>
</nav>

<script>
const I18N = {
  en: {
    copyOriginTitle: "Copy service URL",
    copiedOrigin: "Copied",
    toggleTheme: "Toggle theme",
    signOut: "Sign out",
    disabledTitle: "Admin Console Disabled",
    disabledSub: "Configure ADMIN_PASSWORD in Cloudflare Worker Secrets to enable write access.",
    loginTitle: "Sign in to Hiro Manager",
    loginSub: "Manage native Apple IDs, remote bridges, analytics, and rate limits.",
    loginPassLabel: "Admin Password",
    loginPassHelp: "Matches ADMIN_PASSWORD in Worker Secrets",
    togglePassAria: "Toggle password visibility",
    toggleSecretAria: "Toggle token visibility",
    loginSubmit: "Sign in",
    loginVerifying: "Verifying",
    loginFailed: "Sign-in failed",
    heroEyebrow: "Cache Hit Rate",
    rangeAria: "Time range",
    heroTotalUnit: "{n} reqs",
    heroAvgLat: "Avg {ms} ms",
    heroAvgP95Lat: "Avg {ms} ms · P95 {p95} ms",
    heroAllCached: "100% cached",
    heroWaiting: "Awaiting traffic",
    rulerAria: "Cache hit ratio bar",
    legEdge: "L1 Edge {n}",
    legDo: "L2 DO {n}",
    legOrigin: "Origin {n}",
    heroFailovers: "EAFP failovers: {n}",
    heroFailovers429: "Failovers: {n} · 429: {rl}",
    epMixEyebrow: "Endpoint Traffic Mix",
    pulseClients: "24h clients {clients} · {inflight} active",
    ovSourcesK: "Active Pool",
    ovCacheK: "L2 Cache",
    ovCacheV: "{n} ({bytes})",
    ovFormatsK: "Key Output",
    trendEyebrow: "Traffic & Cache Hit Trend",
    cmodeTraffic: "Traffic",
    cmodeHitrate: "Hit Rate",
    tooltipLine: "{label} · Total {total} · Hits {hits} ({rate}%)",
    topSourcesEyebrow: "Top Sources",
    manageAllSources: "Manage all",
    topSourcesEmpty: "No sources yet. Add one in Sources.",
    topSourceShare: "{pct}% share",
    topSourceUnit: "reqs",
    routingTitle: "Multi-Source Routing",
    routingDescRR: "Native accounts share traffic evenly via EAFP; remote bridges act strictly as fallback",
    routingDescFO: "Prefers the default primary source and fails over to healthy backups on 404 or 5xx",
    stratRR: "EAFP Load Balance",
    stratFO: "Primary Failover",
    stratSwitchedRR: "Switched to EAFP Load Balance",
    stratSwitchedFO: "Switched to Primary Failover",
    stratSwitchFail: "Failed to switch routing strategy",
    poolTitle: "Source Pool",
    filterAll: "All",
    filterNative: "Native TS",
    filterRelay: "Bridges",
    resetAllHealth: "Reset all",
    btnImport: "Import JSON",
    btnAddRelay: "Add Bridge",
    btnLoginApple: "Sign in Apple ID",
    btnCollapse: "Close",
    btnCancel: "Cancel",
    appleEmailLabel: "Apple ID Email",
    appleEmailHelp: "Session credentials are persisted in Durable Object SQLite",
    applePassLabel: "Password",
    applePassHelp: "Used only for Apple authentication; never stored in plaintext",
    appleRegionLabel: "Region Code (optional)",
    appleRegionHelp: "Leave blank to auto-detect from storefront (e.g. jp / us / cn)",
    phAutoDetect: "Auto-detect",
    apple2faLabel: "6-Digit 2FA Code",
    apple2faHelp: "Enter the 6-digit code shown on your trusted device and submit again",
    applePreProvision: "Pre-provision device via GSA",
    nativeLoginSubmit: "Sign in & Add",
    relayNameLabel: "Bridge Name",
    relayNameHelp: "Leave blank to use the upstream hostname",
    relayRegionsLabel: "Regions (optional)",
    relayRegionsHelp: "Leave blank to auto-discover regions from upstream /status",
    phAutoProbeRegions: "Auto-probe, e.g. jp, us",
    relayUrlLabel: "Upstream Wrapper URL",
    relayUrlHelp: "Supports URLs with embedded credentials (https://token@host)",
    relayTokenLabel: "Bearer Token (optional)",
    relayTokenHelp: "Leave blank if unauthenticated or embedded in the URL",
    phOptional: "Optional",
    relaySetDefault: "Set as default primary source",
    relaySaveSubmit: "Save Bridge",
    impUserLabel: "Label / Email (optional)",
    impUserHelp: "Used for display in the source pool list",
    impRegionLabel: "Region Code (optional)",
    impRegionHelp: "Leave blank to infer from storefront ID",
    impDeviceLabel: "device.json",
    impDeviceHelp: "Compatible with Hiro / amcore-hiro-go device exports",
    impSessionLabel: "session.json",
    impSessionHelp: "Must include dsid and passwordToken fields",
    impMergedHelp: "Supports importing combined JSON files exported by this console",
    impFileBtn: "Choose JSON File",
    nativeImportSubmit: "Import & Add",
    kindNative: "Native TS",
    kindRelay: "Bridge",
    tagDefault: "Default",
    weightSpec: "W{w}",
    weightSpecShare: "W{w} · {pct}%",
    weightPrimaryShare: "Primary · {pct}%",
    relayFallbackTag: "Fallback",
    limitSpecRpm: "{used}/{max}/m",
    limitSpecConc: "{max} conc",
    healthDegraded: "Degraded",
    healthCooldown: "Cooldown",
    btnResetHealth: "Reset",
    regionAuto: "Auto",
    tokenConfigured: "Token set",
    tokenNone: "No token",
    statOk: "{n} ok",
    statFail: "{n} err",
    starCurrent: "Current default source",
    starMake: "Set as default source",
    actLimits: "Routing",
    actCheck: "Check",
    actSlots: "Slots",
    actExport: "Export",
    actProbe: "Probe",
    actEdit: "Edit",
    actRemove: "Remove",
    actConfirmRemove: "Confirm",
    switchToggleTitle: "Enable or disable source",
    switchEnableAria: "Enable {name}",
    trayClose: "Close",
    emptyFilteredTitle: "No matching sources",
    emptyFilteredDesc: "Switch filter or add a new source above.",
    emptyPoolTitle: "Source pool is empty",
    emptyPoolDesc: "Sign in with an Apple ID, add a remote bridge, or import credentials to start routing.",
    limTrayTitle: "Traffic Weight & Limits · {name}",
    limWeightLabel: "Traffic weight",
    limWeightHelp: "Relative share across sources (1–100)",
    limRpmLabel: "Requests / min",
    limRpmHelp: "Blank = unlimited; spills via EAFP",
    limConcLabel: "Max concurrency",
    limConcHelp: "Blank = unlimited per-source cap",
    unitWeight: "×",
    limUnlimitedPh: "Unlimited",
    limClear: "Reset defaults",
    limSave: "Save",
    limClearedMsg: "Reset to default weight & limits",
    limSavedMsg: "Weight & limits updated",
    limSaveFail: "Failed to save weight & limits",
    slotsRemoving: "Removing device slot",
    slotsRemoved: "Device slot removed",
    slotsRemoveFail: "Failed to remove slot",
    slotsTitle: "Device Slots",
    slotsTitleCount: "Device Slots ({n})",
    slotsEmpty: "No registered device slots found for this account.",
    slotsRemoveBtn: "Remove slot",
    toggleEnabled: "Enabled",
    toggleDisabled: "Disabled",
    toggleFail: "Failed to toggle source",
    defaultSet: "Set as default source",
    defaultFail: "Failed to update default source",
    healthRestored: "Health status reset",
    healthResetAllOk: "All source cooldowns reset",
    resetFail: "Reset failed",
    removedNative: "Native account removed",
    removedRelay: "Remote bridge removed",
    removeFail: "Remove failed",
    probingRelay: "Probing bridge",
    probeRelayOk: "Bridge healthy · {ms} ms",
    probeRelayErr: "Bridge probe failed",
    probeRelayTray: "Bridge Probe",
    checkingAccount: "Verifying session & subscription",
    checkValid: "Session valid",
    checkInvalid: "Session invalid",
    checkTrayOk: "Session & Subscription · Valid",
    checkTrayErr: "Session & Subscription · Invalid",
    loadingSlots: "Loading device slots",
    slotsLoaded: "Device slots loaded",
    loadFail: "Load failed",
    exportFail: "Export failed",
    exportOk: "Credentials JSON downloaded",
    impParsedOk: "Merged credentials JSON loaded",
    impInvalidJson: "Selected file is not valid JSON",
    impInvalidPair: "device.json or session.json is not valid JSON",
    loginConnecting: "Connecting to Apple auth",
    loginNeed2fa: "Enter the 6-digit code from your trusted device",
    loginAdded: "Native account added to pool",
    savingRelay: "Saving bridge",
    savedRelay: "Bridge saved",
    saveFail: "Save failed",
    importingCreds: "Importing credentials",
    importedAccount: "Native account imported",
    importFail: "Import failed",
    outputTitle: "Key Output Capabilities",
    aesTitle: "Standard AES-128-CBC",
    aesDesc: "Emits ~115 B compact key + IV; verifies white-box upstreams for modern hardware clients",
    x86Title: "x86_64 White-Box Template",
    x86Desc: "Synthesizes ~55 KB templates in ~0.12 ms via GF(2) re-encoding for AM-hook & legacy clients",
    defFmtTitle: "Default output when format is omitted",
    defFmtDesc: "Modern clients pass ?format= from /status; legacy clients usually omit it",
    defFmtAria: "Default key format",
    defFmtX86: "x86 White-Box",
    webPlaybackTitle: "WebPlayback Manifest",
    webPlaybackDesc: "Serves MV master HLS playlists (with keyServerUrl/keyCertUrl) and legacy Widevine AAC-LC",
    licenseTitle: "DRM License Exchange",
    licenseDesc: "Proxies uncached Widevine (wv) and PlayReady (pr) challenges under rate & body limits",
    mvFpTitle: "MV FairPlay Key Extension",
    mvFpDesc: "Unwraps 1080p MV FairPlay ExtendedCK/EncryptedCK keys via native Hiro into aes128cbc",
    classicTitle: "Classic Non-Fragmented Assets",
    classicDesc: "Dispatches .m4p/.m4v URLs and pre-derived per-track AES-128 keys via native Hiro accounts",
    outputNeedOne: "At least one output format must stay enabled",
    outputApplied: "Active · {fmts}",
    outputUpdateFail: "Failed to update output formats",
    probeTitle: "Live Endpoint Inspector",
    probePrefetch: "Fill Prefetch Key",
    probeRun: "Run Probe",
    probeEndpointsAria: "Probe endpoints",
    probeTargetAria: "Target source",
    probeAuto: "Auto pool routing",
    probeNativePrefix: "[Native] ",
    probeRelayPrefix: "[Bridge] ",
    probeDisabledSuffix: " (disabled)",
    probeBypass: "Bypass cache",
    phAdamId: "adamId, e.g. 1720704575",
    probeKeyKindAria: "Key kind",
    probeOptKeyAudio: "Audio (/key)",
    probeOptKeyMv: "MV FairPlay (kind=mv)",
    probeFmtAria: "Key format",
    probeOptDefFmt: "Default format",
    probeOptX86: "x86 White-Box",
    probeMediaAria: "Classic media filter",
    probeOptMediaAll: "All media",
    probeOptMediaVideo: "Video (.m4v)",
    probeOptMediaAudio: "Audio (.m4p)",
    probeDrmAria: "DRM type",
    phProbeChallenge: "Base64 DRM challenge",
    phProbeRegion: "region (optional, e.g. jp)",
    phProbeLang: "language (optional, e.g. ja-JP)",
    probeSyllable: "Syllable lyrics",
    probeReady: "Ready — click Run Probe to inspect live routing and output",
    probeCopy: "Copy JSON",
    probeCopied: "Copied",
    probeRunning: "Probing",
    probeDoneOk: "Probe completed",
    probeDoneWarn: "Returned error",
    probeFailover: "EAFP failover ({n} tries)",
    policyTitle: "Access & Rate Limits",
    savePolicy: "Save Policy",
    originsLabel: "Allowed Origins",
    originsHelp: "Comma-separated origins; cache hits do not consume origin quotas below",
    enforceOriginTitle: "Reject public requests missing an Origin header",
    demoSessionRequired: "Require a Turnstile session for Demo",
    demoDpopRequired: "Require DPoP signatures",
    demoDpopHelp: "For Demo sessions only. When off, log results without blocking.",
    demoEpoch: "Demo session epoch #{epoch}",
    demoRevokeHelp: "All Demo users will need to verify again.",
    demoUnverifiedSub: "Demo unverified grace quota (set 0 to require verification immediately)",
    demoUnverifiedMissLabel: "Unverified daily misses",
    demoUnverifiedTotalLabel: "Unverified daily total",
    revokeDemo: "Revoke all",
    confirmRevokeDemo: "Confirm",
    revokedDemo: "Demo sessions revoked",
    revokeDemoFail: "Could not revoke Demo sessions",
    quotasSub: "Global & per-IP origin-miss quotas (configure per-source limits in Sources)",
    ipMinLabel: "Per-IP per minute",
    ipDayLabel: "Per-IP daily misses",
    ipConcLabel: "Per-IP concurrency",
    globalMinLabel: "Global per minute",
    globalConcLabel: "Global concurrency",
    unitRpm: "req/m",
    unitRpd: "req/d",
    unitConc: "conc",
    policySaved: "Policy saved",
    cacheTitle: "Cache Maintenance",
    cacheSlabTitle: "L2 Cache & Edge Epoch",
    cacheSummary: "{entries} cached entries ({bytes}, {mem} in memory)",
    purgeBtn: "Purge Cache & Bump Epoch",
    purgeOk: "Purged {deleted} entries (Epoch #{epoch})",
    purgeFail: "Purge failed",
    navAria: "Primary navigation",
    navOverview: "Overview",
    navSources: "Sources",
    navOutput: "Inspector",
    navLogs: "Logs",
    navPolicy: "Policy",
    logsTitle: "Event Logs",
    logsLiveOff: "Live 5s",
    logsLiveOn: "Live On",
    logsRefresh: "Refresh",
    logsExport: "Export",
    logsClear: "Clear",
    logsClearConfirm: "Confirm",
    logsCatAria: "Log category",
    logsCatAll: "All",
    logsCatRelay: "Relay",
    logsCatEdge: "Edge",
    logsCatProbe: "Probe",
    logsCatAdmin: "Admin",
    logsLevelAria: "Log severity",
    logsLevelAll: "All",
    logsLevelWarn: "Warn+",
    logsLevelErr: "Error",
    logsWindowAria: "Log window",
    logsSearchPh: "Search adamId, TG user, IP, path, source, error",
    logsCacheAria: "Cache state",
    logsCacheAll: "All cache",
    logsStatusAria: "Status filter",
    logsStatusAll: "All status",
    logsStatusFailover: "EAFP Failover",
    logsSourceAria: "Source filter",
    logsSourceAll: "All sources",
    logsLoadMore: "Load older logs",
    logsLoading: "Loading logs",
    logsStatsLine: "{hours}h · {window} events · {bytes} · {warn} warn · {err} err",
    logsEmptyTitle: "No matching log entries",
    logsEmptyDesc: "Adjust filters or send traffic to populate detailed traces.",
    logsClearedMsg: "Cleared {n} log entries",
    logsExportedMsg: "Exported {n} log entries",
    logsMetaTime: "Timestamp",
    logsMetaClient: "Client & Geo",
    logsMetaOrigin: "Origin & Fetch",
    logsMetaTrace: "Trace & Cache",
    logsMetaPath: "Request",
    logsMetaActor: "Admin Actor",
    logsMetaSource: "Source & Identity",
    logsCallerDemoVerified: "Verified",
    logsCallerDemoGrace: "Unverified",
    logsCallerDemoTurnstile: "Turnstile",
    logsCallerDemoDpopBad: "DPoP invalid",
    logsCallerDemoNoDpop: "No DPoP",
    ovProfileMixK: "Demo / Public API",
    ovTgUsersK: "TG Users",
    ovTgUsersVal: "{total} · {sponsors} sponsor",
    filterAdmin: "Admin",
    filterTg: "TG Users",
    poolGroupAdmin: "Admin-Managed Pool ({n})",
    poolGroupTg: "Telegram User Contributions ({n})",
    banTitle: "IP / Subnet Bans",
    banDesc: "Auto-ban triggers on sustained 429 bursts (30/min → 24h, repeat within 7d → 7d). Banned IPs / IPv6 /48 subnets are rejected with 403 at Edge.",
    banKeyPh: "IPv4 or IPv6 /48 (e.g. 2a00:1d35:3d4d::/48)",
    banDurAria: "Ban duration",
    banDur24h: "24 hours",
    banDur7d: "7 days",
    banDurPerm: "Permanent",
    banReasonPh: "Reason (optional)",
    banAddBtn: "Ban",
    banEmpty: "No active IP or subnet bans.",
    banAutoTag: "Auto · #{n}",
    banManualTag: "Manual",
    banPermLabel: "Permanent",
    banExpiresIn: "{rem} left",
    banUnbanBtn: "Unban",
    banAddedMsg: "Banned {key}",
    banRemovedMsg: "Unbanned {key}",
    banFailMsg: "Ban update failed",
    logBan24h: "Ban 24h",
    logBan7d: "Ban 7d",
    logBanPerm: "Ban perm",
    logBannedDone: "Banned",
    logsTraceTitle: "EAFP Attempt Chain ({n})",
    logsCatalogStep: "Catalog Probe",
    logsRawDetail: "Full Event Payload",
    logsCopyDetail: "Copy JSON",
    logsCopiedDetail: "Copied",
    logsR2Btn: "R2 Backup",
    r2Title: "R2 Log Archives",
    r2RunNow: "Back up now",
    r2BackingUp: "Uploading gzip archive",
    r2DoneOk: "Backed up {rows} rows ({bytes})",
    r2DoneSkipped: "Already up to date",
    r2DoneFail: "Backup failed",
    r2SummaryPrefix: "Prefix {prefix} · {pending} pending · daily 00:05 UTC & pre-truncation",
    r2SummaryLast: " · last {time} ({reason}, {rows} rows)",
    r2ArchivesEmpty: "No R2 backup archives yet. Daily or pre-truncation runs will appear here.",
    r2ArchiveDownload: "Download",
    navUsers: "Users",
    capProfileAria: "Capability profile",
    capProfileDemo: "Demo",
    capProfilePublic: "Public API",
    probeProfileAria: "Target profile",
    publicApiSub: "Standalone Public API & Telegram Bot Quotas",
    publicHostsLabel: "Public API Hosts",
    publicHostsHelp: "Comma-separated hosts requiring API keys; leave blank to disable",
    publicBaseUrlLabel: "Public API Base URL",
    publicBaseUrlHelp: "Shown in Telegram Bot help; derived from first host if empty",
    tgBotUserLabel: "Telegram Bot Username",
    tgBotUserHelp: "Linked from the public API landing page (without @)",
    pubMinLabel: "User base per minute",
    pubDayLabel: "User base per day (misses)",
    pubLicDayLabel: "User /license per day",
    pubConcLabel: "User base concurrency",
    pubMultLabel: "Sponsor daily multiplier",
    pubRateMultLabel: "Sponsor rate multiplier",
    pubEdgeQpsLabel: "User base edge QPS",
    pubOriginQpsLabel: "User base origin QPS",
    pubTotalDayLabel: "User base daily total",
    pubInvalidQpsLabel: "Invalid-key IP QPS",
    ipEdgeQpsLabel: "Per-IP edge QPS (all)",
    ipOriginQpsLabel: "Per-IP origin QPS",
    ipTotalDayLabel: "Per-IP daily total",
    unitRps: "req/s",
    globalAutoPh: "Auto",
    globalAutoHint: "Auto: {val} ({n} enabled sources)",
    globalManualHint: "Manual lock: {val} (auto: {auto})",
    pubMaxAccLabel: "Max accounts per user",
    tgWebhookTitle: "Telegram Bot & Webhook",
    tgWebhookSet: "Register Webhook",
    tgWebhookRemove: "Remove Webhook",
    tgWebhookNotConfigured: "Configure TG_BOT_TOKEN and TG_WEBHOOK_SECRET secrets to enable the bot.",
    tgWebhookActive: "Webhook active: {url} · pending {pending}",
    tgWebhookUnset: "Bot ready (@{bot}), no webhook registered yet.",
    tgWebhookSaved: "Webhook registered",
    tgWebhookRemoved: "Webhook removed",
    tgUsersTitle: "Telegram API Key Users",
    tgUsersEmptyTitle: "No Telegram users yet",
    tgUsersEmptyDesc: "Users appear here automatically after running /newkey in your Telegram bot.",
    tgTierAuto: "Auto",
    tgTierUser: "User (1x)",
    tgTierSponsor: "Sponsor (3x)",
    tgTierUnlimited: "Unlimited",
    tgActRotate: "Rotate Key",
    tgActBan: "Suspend",
    tgActUnban: "Unsuspend",
    tgActDelete: "Delete",
    tgUserUpdated: "Updated",
    tgTagOwner: "TG · {label}",
    tgTagOwnerInvalid: "TG · {label} (inactive)",
    networkErr: "Network request failed",
    rollbackErr: "Action failed and was rolled back",
  },
  zh: {
    copyOriginTitle: "复制服务地址",
    copiedOrigin: "已复制地址",
    toggleTheme: "切换深浅主题",
    signOut: "退出登录",
    disabledTitle: "管理控制台未启用",
    disabledSub: "需先在 Cloudflare Worker Secrets 中配置 ADMIN_PASSWORD 以开启写权限。",
    loginTitle: "登录 Hiro Manager",
    loginSub: "管理原生 Apple ID 源池、远程桥接、流量趋势与限流策略。",
    loginPassLabel: "管理密码",
    loginPassHelp: "对应 Worker Secret 中的 ADMIN_PASSWORD",
    togglePassAria: "切换密码可见性",
    toggleSecretAria: "切换密钥可见性",
    loginSubmit: "进入控制台",
    loginVerifying: "验证中",
    loginFailed: "登录失败",
    heroEyebrow: "缓存综合命中率",
    rangeAria: "统计时间范围",
    heroTotalUnit: "{n} 请求",
    heroAvgLat: "均延迟 {ms} ms",
    heroAvgP95Lat: "均 {ms} ms · P95 {p95} ms",
    heroAllCached: "全缓存命中",
    heroWaiting: "等待流量",
    rulerAria: "缓存命中比例标尺",
    legEdge: "L1 边缘 {n}",
    legDo: "L2 DO {n}",
    legOrigin: "回源 {n}",
    heroFailovers: "EAFP 故障转移 {n} 次",
    heroFailovers429: "故障转移 {n} · 429 限流 {rl}",
    epMixEyebrow: "端点流量分布",
    pulseClients: "24h 客户端 {clients} · {inflight} 并发",
    ovSourcesK: "在线源池",
    ovCacheK: "L2 缓存",
    ovCacheV: "{n} 条 ({bytes})",
    ovFormatsK: "密钥输出",
    trendEyebrow: "请求与缓存命中趋势",
    cmodeTraffic: "请求量",
    cmodeHitrate: "命中率",
    tooltipLine: "{label} · 总 {total} · 命中 {hits} ({rate}%)",
    topSourcesEyebrow: "主力账号源表现",
    manageAllSources: "管理全部源",
    topSourcesEmpty: "暂无账号源，前往「源池」添加。",
    topSourceShare: "{pct}% 调度占比",
    topSourceUnit: "次",
    routingTitle: "多源调度策略",
    routingDescRR: "原生账号 EAFP 均分流量与自动避障，远程桥接仅在原生全部不可用时兜底",
    routingDescFO: "始终优先命中默认主源，仅主源不可用或返回 404 时按健康度顺延切备",
    stratRR: "EAFP 负载均衡",
    stratFO: "主备故障转移",
    stratSwitchedRR: "已切至 EAFP 负载均衡",
    stratSwitchedFO: "已切至主备故障转移",
    stratSwitchFail: "切换策略失败",
    poolTitle: "统一账号源池",
    filterAll: "全部",
    filterNative: "原生 TS",
    filterRelay: "远程桥接",
    resetAllHealth: "全部恢复",
    btnImport: "导入凭证",
    btnAddRelay: "添加远程桥接",
    btnLoginApple: "登录 Apple ID",
    btnCollapse: "收起",
    btnCancel: "取消",
    appleEmailLabel: "Apple ID 邮箱",
    appleEmailHelp: "会话凭证保存在 Durable Object SQLite 中",
    applePassLabel: "密码",
    applePassHelp: "仅用于向 Apple 签发会话，不落盘明文密码",
    appleRegionLabel: "地区代码（可选）",
    appleRegionHelp: "留空按商店区号自动识别，如 jp / us / cn",
    phAutoDetect: "自动识别",
    apple2faLabel: "6 位双重认证验证码",
    apple2faHelp: "输入受信任设备上弹出的 6 位数字后再次提交",
    applePreProvision: "先走 GSA 预置备设备",
    nativeLoginSubmit: "登录并加入源池",
    relayNameLabel: "桥接名称",
    relayNameHelp: "留空自动使用上游域名作为名称",
    relayRegionsLabel: "覆盖地区（可选）",
    relayRegionsHelp: "留空保存时自动探测上游 /status 地区",
    phAutoProbeRegions: "自动探测，如 jp, us",
    relayUrlLabel: "上游 Wrapper 地址",
    relayUrlHelp: "支持直接粘贴带内嵌密钥的 URL",
    relayTokenLabel: "Bearer Token（可选）",
    relayTokenHelp: "留空表示无鉴权或沿用地址内嵌凭据",
    phOptional: "选填",
    relaySetDefault: "保存后设为默认优先源",
    relaySaveSubmit: "保存桥接",
    impUserLabel: "备注邮箱（可选）",
    impUserHelp: "用于列表展示和账号识别",
    impRegionLabel: "地区代码（可选）",
    impRegionHelp: "留空按商店区号自动推导",
    impDeviceLabel: "device.json 内容",
    impDeviceHelp: "兼容 Hiro / amcore-hiro-go 导出的设备文件",
    impSessionLabel: "session.json 内容",
    impSessionHelp: "需包含 dsid 与 passwordToken 字段",
    impMergedHelp: "支持直接导入由本控制台导出的合并 JSON 文件",
    impFileBtn: "选择合并 JSON",
    nativeImportSubmit: "导入并加入源池",
    kindNative: "原生 TS",
    kindRelay: "远程桥接",
    tagDefault: "默认",
    weightSpec: "权重 {w}",
    weightSpecShare: "权重 {w} · {pct}%",
    weightPrimaryShare: "主力 · {pct}%",
    relayFallbackTag: "兜底",
    limitSpecRpm: "{used}/{max} 分",
    limitSpecConc: "{max} 并发",
    healthDegraded: "降级",
    healthCooldown: "冷却",
    btnResetHealth: "恢复",
    regionAuto: "自动",
    tokenConfigured: "已配 Token",
    tokenNone: "无 Token",
    statOk: "{n} 成功",
    statFail: "{n} 失败",
    starCurrent: "当前默认优先源",
    starMake: "设为默认优先源",
    actLimits: "权重限流",
    actCheck: "检查",
    actSlots: "槽位",
    actExport: "导出",
    actProbe: "探测",
    actEdit: "编辑",
    actRemove: "移除",
    actConfirmRemove: "确认移除",
    switchToggleTitle: "启用或停用该源",
    switchEnableAria: "启用 {name}",
    trayClose: "关闭",
    emptyFilteredTitle: "当前筛选下无账号源",
    emptyFilteredDesc: "切换筛选条件或点击上方添加新的来源。",
    emptyPoolTitle: "账号源池为空",
    emptyPoolDesc: "点击上方登录 Apple ID、添加远程桥接或导入凭证，即可开始统一调度。",
    limTrayTitle: "流量权重与限流 · {name}",
    limWeightLabel: "流量权重",
    limWeightHelp: "按比例分流，默认 1（1–100）",
    limRpmLabel: "每分钟上限",
    limRpmHelp: "留空不限，触发后自动溢出",
    limConcLabel: "最大并发上限",
    limConcHelp: "留空不限，避免单源过载",
    unitWeight: "倍",
    limUnlimitedPh: "不限",
    limClear: "恢复默认",
    limSave: "保存",
    limClearedMsg: "已恢复默认权重与限流",
    limSavedMsg: "权重与限流已生效",
    limSaveFail: "保存权重与限流失败",
    slotsRemoving: "正在移除设备槽位",
    slotsRemoved: "设备槽位已移除",
    slotsRemoveFail: "移除槽位失败",
    slotsTitle: "设备槽位",
    slotsTitleCount: "设备槽位（{n}）",
    slotsEmpty: "当前账号无已注册设备槽位记录。",
    slotsRemoveBtn: "移除槽位",
    toggleEnabled: "已启用",
    toggleDisabled: "已停用",
    toggleFail: "切换启用状态失败",
    defaultSet: "已设为默认优先源",
    defaultFail: "切换默认源失败",
    healthRestored: "已恢复健康状态",
    healthResetAllOk: "已重置所有源冷却状态",
    resetFail: "重置失败",
    removedNative: "原生账号已移除",
    removedRelay: "远程桥接已移除",
    removeFail: "移除失败",
    probingRelay: "正在探测桥接",
    probeRelayOk: "桥接正常 · {ms} ms",
    probeRelayErr: "桥接探测异常",
    probeRelayTray: "桥接探测结果",
    checkingAccount: "正在校验会话与订阅",
    checkValid: "会话有效",
    checkInvalid: "会话异常",
    checkTrayOk: "会话与订阅状态 · 有效",
    checkTrayErr: "会话与订阅状态 · 异常",
    loadingSlots: "正在读取设备槽位",
    slotsLoaded: "设备槽位已加载",
    loadFail: "读取失败",
    exportFail: "导出失败",
    exportOk: "已下载凭证 JSON",
    impParsedOk: "已解析合并凭证文件",
    impInvalidJson: "文件不是合法 JSON",
    impInvalidPair: "device.json 或 session.json 不是合法 JSON",
    loginConnecting: "正在连接 Apple 认证服务",
    loginNeed2fa: "请输入受信任设备上的 6 位验证码",
    loginAdded: "原生账号已加入源池",
    savingRelay: "正在保存桥接",
    savedRelay: "远程桥接已保存",
    saveFail: "保存失败",
    importingCreds: "正在导入凭证",
    importedAccount: "原生账号已导入",
    importFail: "导入失败",
    outputTitle: "密钥输出能力",
    aesTitle: "标准 AES-128-CBC",
    aesDesc: "输出 ~115 B 紧凑密钥与 IV，对白盒上游自动提取校验，供现代客户端直接硬件解密",
    x86Title: "x86_64 白盒模板",
    x86Desc: "基于 GF(2) 数学重编码实时合成 ~55 KB 白盒模板，兼容 AM-hook 与旧版客户端",
    defFmtTitle: "缺省 format 参数时的默认输出",
    defFmtDesc: "现代客户端会按 /status 主动传 format 参数，旧版客户端通常省略该参数",
    defFmtAria: "默认输出格式",
    defFmtX86: "x86 白盒",
    webPlaybackTitle: "WebPlayback 播放清单",
    webPlaybackDesc: "提供 MV 主 HLS 清单（附带 keyServerUrl/keyCertUrl）及遗留 Widevine AAC-LC",
    licenseTitle: "DRM 许可透传",
    licenseDesc: "无缓存代理 Widevine (wv) 与 PlayReady (pr) 挑战请求，受限流与请求体上限保护",
    mvFpTitle: "MV FairPlay 密钥扩展",
    mvFpDesc: "通过原生 Hiro 账号解包 1080p MV FairPlay 密钥，直接输出 aes128cbc 紧凑载荷",
    classicTitle: "Classic 非分片资产",
    classicDesc: "通过原生 Hiro 账号派发 .m4p/.m4v 下载直链及已派生好的各轨道 AES-128 密钥",
    outputNeedOne: "至少需保留一种输出格式开启",
    outputApplied: "已生效 · {fmts}",
    outputUpdateFail: "更新输出格式失败",
    probeTitle: "在线接口自测",
    probePrefetch: "填入预热 Key",
    probeRun: "发送测试",
    probeEndpointsAria: "测试端点",
    probeTargetAria: "目标源",
    probeAuto: "自动按源池调度",
    probeNativePrefix: "[原生] ",
    probeRelayPrefix: "[桥接] ",
    probeDisabledSuffix: " (已停用)",
    probeBypass: "跳过缓存",
    phAdamId: "adamId，如 1720704575",
    probeKeyKindAria: "密钥类型",
    probeOptKeyAudio: "音频 (/key)",
    probeOptKeyMv: "MV FairPlay (kind=mv)",
    probeFmtAria: "密钥格式",
    probeOptDefFmt: "默认输出格式",
    probeOptX86: "x86 白盒",
    probeMediaAria: "Classic 媒体筛选",
    probeOptMediaAll: "全部媒体",
    probeOptMediaVideo: "视频 (.m4v)",
    probeOptMediaAudio: "音频 (.m4p)",
    probeDrmAria: "DRM 类型",
    phProbeChallenge: "Base64 DRM challenge",
    phProbeRegion: "region（可选，如 jp）",
    phProbeLang: "language（可选，如 ja-JP）",
    probeSyllable: "逐字歌词",
    probeReady: "就绪，点击「发送测试」验证实时路由与输出",
    probeCopy: "复制 JSON",
    probeCopied: "已复制",
    probeRunning: "请求中",
    probeDoneOk: "测试完成",
    probeDoneWarn: "返回异常",
    probeFailover: "EAFP 故障转移 ({n}次)",
    policyTitle: "访问与限流策略",
    savePolicy: "保存策略配置",
    originsLabel: "允许的 Origin 列表",
    originsHelp: "逗号分隔的完整来源，命中缓存不消耗下方回源配额",
    enforceOriginTitle: "拒绝缺少 Origin 头的公网直连请求",
    demoSessionRequired: "Demo 会话需通过 Turnstile 验证",
    demoDpopRequired: "强制校验 DPoP 请求签名",
    demoDpopHelp: "仅限 Demo 会话，关闭时只记录结果。",
    demoEpoch: "Demo 会话代次 #{epoch}",
    demoRevokeHelp: "Demo 用户需重新验证。",
    demoUnverifiedSub: "Demo 未验证宽限日额（填 0 表示首请求即强制验证）",
    demoUnverifiedMissLabel: "未验证每日回源",
    demoUnverifiedTotalLabel: "未验证每日总请求",
    revokeDemo: "全部撤销",
    confirmRevokeDemo: "确认撤销",
    revokedDemo: "已撤销全部 Demo 会话",
    revokeDemoFail: "撤销 Demo 会话失败",
    quotasSub: "全局与单 IP 回源限流配额（单源独立限流请在「源池」页按源设置）",
    ipMinLabel: "单 IP 每分钟上限",
    ipDayLabel: "单 IP 每日回源上限",
    ipConcLabel: "单 IP 并发上限",
    globalMinLabel: "全局每分钟上限",
    globalConcLabel: "全局回源并发上限",
    unitRpm: "次/分",
    unitRpd: "次/天",
    unitConc: "并发",
    policySaved: "策略已保存",
    cacheTitle: "缓存维护",
    cacheSlabTitle: "L2 缓存与边缘代次",
    cacheSummary: "当前缓存 {entries} 条（{bytes}，内存 {mem} 条）",
    purgeBtn: "清空缓存并递增代次",
    purgeOk: "已清理 {deleted} 条（Epoch #{epoch}）",
    purgeFail: "清理失败",
    navAria: "主导航",
    navOverview: "总览",
    navSources: "源池",
    navOutput: "自测",
    navLogs: "日志",
    navPolicy: "策略",
    logsTitle: "详细事件日志",
    logsLiveOff: "实时 5s",
    logsLiveOn: "实时监控中",
    logsRefresh: "刷新",
    logsExport: "导出",
    logsClear: "清空",
    logsClearConfirm: "确认清空",
    logsCatAria: "日志分类",
    logsCatAll: "全部",
    logsCatRelay: "回源",
    logsCatEdge: "边缘",
    logsCatProbe: "自测",
    logsCatAdmin: "审计",
    logsLevelAria: "日志级别",
    logsLevelAll: "全部",
    logsLevelWarn: "警告+",
    logsLevelErr: "错误",
    logsWindowAria: "时间窗口",
    logsSearchPh: "搜索 adamId、TG 用户名、IP、路径、源或报错",
    logsCacheAria: "缓存状态",
    logsCacheAll: "全部缓存",
    logsStatusAria: "状态筛选",
    logsStatusAll: "全部状态",
    logsStatusFailover: "EAFP 故障转移",
    logsSourceAria: "源筛选",
    logsSourceAll: "全部源",
    logsLoadMore: "加载更早日志",
    logsLoading: "正在读取日志",
    logsStatsLine: "{hours}h · {window} 条 · {bytes} · {warn} 警告 · {err} 错误",
    logsEmptyTitle: "暂无匹配日志",
    logsEmptyDesc: "放宽筛选条件或产生请求后即可在此查看全链路明细。",
    logsClearedMsg: "已清空 {n} 条日志",
    logsExportedMsg: "已导出 {n} 条日志 JSON",
    logsMetaTime: "时间",
    logsMetaClient: "客户端与地域",
    logsMetaOrigin: "来源与请求头",
    logsMetaTrace: "链路与缓存",
    logsMetaPath: "请求路径",
    logsMetaActor: "操作者",
    logsMetaSource: "来源与身份",
    logsCallerDemoVerified: "已验证",
    logsCallerDemoGrace: "未验宽限",
    logsCallerDemoTurnstile: "人机验证",
    logsCallerDemoDpopBad: "DPoP 异常",
    logsCallerDemoNoDpop: "无 DPoP",
    ovProfileMixK: "Demo / 独立 API",
    ovTgUsersK: "TG 用户",
    ovTgUsersVal: "{total} 人 · {sponsors} 贡献",
    filterAdmin: "自建源",
    filterTg: "TG 贡献",
    poolGroupAdmin: "管理员自建源池 ({n})",
    poolGroupTg: "TG 用户贡献账号 ({n})",
    banTitle: "IP / 网段封禁名单",
    banDesc: "持续触发 429 轰炸（60 秒 ≥ 30 次）自动封禁 24 小时，7 天内再犯升级 7 天；封禁主体直接在边缘返回 403（零 DO 唤醒）。",
    banKeyPh: "输入 IPv4 或 IPv6 /48（如 2a00:1d35:3d4d::/48）",
    banDurAria: "封禁时长",
    banDur24h: "24 小时",
    banDur7d: "7 天",
    banDurPerm: "永久",
    banReasonPh: "封禁备注（可选）",
    banAddBtn: "封禁",
    banEmpty: "当前无生效的 IP 或网段封禁。",
    banAutoTag: "自动 · 第 {n} 次",
    banManualTag: "手动",
    banPermLabel: "永久封禁",
    banExpiresIn: "剩余 {rem}",
    banUnbanBtn: "解除封禁",
    banAddedMsg: "已封禁 {key}",
    banRemovedMsg: "已解封 {key}",
    banFailMsg: "封禁操作失败",
    logBan24h: "封禁 24h",
    logBan7d: "封禁 7 天",
    logBanPerm: "永久封禁",
    logBannedDone: "已封禁",
    logsTraceTitle: "EAFP 调度尝试链 ({n} 次)",
    logsCatalogStep: "曲库探测",
    logsRawDetail: "完整明细载荷",
    logsCopyDetail: "复制 JSON",
    logsCopiedDetail: "已复制",
    logsR2Btn: "R2 备份",
    r2Title: "R2 日志归档备份",
    r2RunNow: "立即备份",
    r2BackingUp: "正在压缩并上传 R2",
    r2DoneOk: "已备份 {rows} 条（{bytes}）",
    r2DoneSkipped: "当前日志已全部备份",
    r2DoneFail: "备份失败",
    r2SummaryPrefix: "前缀 {prefix} · 待备份 {pending} 条 · 每日 00:05 UTC 及截断前自动备份",
    r2SummaryLast: " · 上次 {time}（{reason}，{rows} 条）",
    r2ArchivesEmpty: "暂无 R2 归档文件，每日定时或触发截断前备份后将显示在此处。",
    r2ArchiveDownload: "下载",
    navUsers: "用户",
    capProfileAria: "能力配置入口",
    capProfileDemo: "Demo 入口",
    capProfilePublic: "独立 API",
    probeProfileAria: "探测入口",
    publicApiSub: "独立 API 域名与 Telegram Bot 配额",
    publicHostsLabel: "独立 API 域名",
    publicHostsHelp: "逗号分隔的密钥鉴权域名，留空则不启用独立域模式",
    publicBaseUrlLabel: "独立 API 基础地址",
    publicBaseUrlHelp: "用于 Bot 帮助文案，留空则由首个域名自动推导",
    tgBotUserLabel: "TG 机器人用户名",
    tgBotUserHelp: "用于独立域首页引导链接（不含 @）",
    pubMinLabel: "基础每分钟回源",
    pubDayLabel: "基础每日回源",
    pubLicDayLabel: "基础每日 /license",
    pubConcLabel: "基础并发上限",
    pubMultLabel: "贡献日配额倍率",
    pubRateMultLabel: "贡献速率倍率",
    pubEdgeQpsLabel: "基础全量 QPS",
    pubOriginQpsLabel: "基础回源 QPS",
    pubTotalDayLabel: "基础每日总请求",
    pubInvalidQpsLabel: "无效 Key 防撞 QPS",
    ipEdgeQpsLabel: "单 IP 全量 QPS",
    ipOriginQpsLabel: "单 IP 回源 QPS",
    ipTotalDayLabel: "单 IP 每日总请求",
    unitRps: "次/秒",
    globalAutoPh: "自动",
    globalAutoHint: "自动：{val}（基于 {n} 个启用源）",
    globalManualHint: "手动锁定：{val}（自动值 {auto}）",
    pubMaxAccLabel: "单人最多绑号",
    tgWebhookTitle: "Telegram 机器人与 Webhook",
    tgWebhookSet: "注册 Webhook",
    tgWebhookRemove: "移除 Webhook",
    tgWebhookNotConfigured: "需先配置 TG_BOT_TOKEN 与 TG_WEBHOOK_SECRET 密钥以启用机器人。",
    tgWebhookActive: "Webhook 已就绪：{url} · 待处理 {pending}",
    tgWebhookUnset: "机器人已就绪（@{bot}），尚未注册 Webhook。",
    tgWebhookSaved: "Webhook 已注册",
    tgWebhookRemoved: "Webhook 已移除",
    tgUsersTitle: "Telegram API Key 用户",
    tgUsersEmptyTitle: "暂无 Telegram 用户",
    tgUsersEmptyDesc: "用户在 Telegram 机器人发送 /newkey 后将自动出现在这里。",
    tgTierAuto: "自动",
    tgTierUser: "默认 (1x)",
    tgTierSponsor: "贡献者 (3x)",
    tgTierUnlimited: "无限制 (unlimited)",
    tgActRotate: "重置 Key",
    tgActBan: "封禁",
    tgActUnban: "解封",
    tgActDelete: "删除",
    tgUserUpdated: "已更新",
    tgTagOwner: "TG · {label}",
    tgTagOwnerInvalid: "TG · {label}（已失效）",
    networkErr: "网络请求失败",
    rollbackErr: "操作失败，已回滚",
  },
};

const ICONS = {
  eyeOpen: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 10.6A2 2 0 0 0 13.4 13.4"/><path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-2.2 3.2"/><path d="M6.6 6.6A18.2 18.2 0 0 0 2 12s3.5 8 10 8a10.7 10.7 0 0 0 5.4-1.4"/><line x1="2" y1="2" x2="22" y2="22"/></svg>',
  sun: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  moon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  star: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
  starFilled: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
};

const state = {
  lang: "en",
  overview: null,
  confirmedOverview: null,
  confirmedSeq: 0,
  mutationSeq: 0,
  pendingMutations: 0,
  activeTab: "overview",
  telemetryRange: "24h",
  chartMode: "traffic",
  poolFilter: "all",
  capProfile: "demo",
  probeEndpoint: "/status",
  lastProbeRaw: "",
  pendingLoginId: "",
  renderedSourceIds: "",
  openTray: { id: "", kind: "", title: "", html: "" },
  confirmDelete: { id: "", timer: 0 },
  statusTimers: new Map(),
  chartPoints: [],
  tg: {
    loaded: false,
    users: [],
    botConfigured: false,
    webhookConfigured: false,
    webhookInfo: null,
    bot: null,
  },
  logs: {
    items: [],
    stats: null,
    hasMore: false,
    nextBeforeId: null,
    loading: false,
    loaded: false,
    category: "",
    level: "",
    hours: 144,
    cache: "",
    status: "",
    source: "",
    q: "",
    expandedIds: new Set(),
    live: false,
    liveTimer: 0,
    searchTimer: 0,
    confirmClearArmed: false,
    confirmClearTimer: 0,
    backup: null,
    r2Open: false,
    r2Objects: [],
  },
};

const $ = (id) => document.getElementById(id);
const cloneObj = (o) => (o ? JSON.parse(JSON.stringify(o)) : null);

function normalizeLang(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s.startsWith("zh")) return "zh";
  if (s.startsWith("en")) return "en";
  return "";
}

function t(key, vars) {
  const dict = I18N[state.lang] || I18N.en;
  let str = dict[key] ?? I18N.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll("{" + k + "}", String(v));
    }
  }
  return str;
}

function applyStaticI18n() {
  document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(el.dataset.i18nAria));
  });
  const lb = $("langBtn");
  if (lb) {
    lb.textContent = state.lang === "zh" ? "EN" : "中文";
    const tip = state.lang === "zh" ? "Switch to English" : "切换为简体中文";
    lb.title = tip;
    lb.setAttribute("aria-label", tip);
  }
  // Preserve drawer collapse label if a drawer is currently open
  if ($("loginDrawer")?.classList.contains("open")) $("toggleLoginDrawer").textContent = t("btnCollapse");
  if ($("relayDrawer")?.classList.contains("open")) $("toggleRelayDrawer").textContent = t("btnCollapse");
  if ($("importDrawer")?.classList.contains("open")) $("toggleImportDrawer").textContent = t("btnCollapse");
}

function setLang(next, { persist = true } = {}) {
  state.lang = next === "zh" ? "zh" : "en";
  if (persist) {
    try { localStorage.setItem("hiro_manager_lang", state.lang); } catch {}
    try {
      const u = new URL(location.href);
      if (u.searchParams.has("lang")) {
        u.searchParams.delete("lang");
        history.replaceState(null, "", u.pathname + u.search + u.hash);
      }
    } catch {}
  }
  const reopenedLimitsId = state.openTray.kind === "limits" ? state.openTray.id : "";
  if (state.openTray.id && !reopenedLimitsId) closeRowTray();
  applyStaticI18n();
  if (state.overview) {
    state.renderedSourceIds = "";
    renderOverview(state.overview, { skipPolicyInputs: true });
    if (reopenedLimitsId) {
      const src = (state.overview.sources || []).find((s) => s.id === reopenedLimitsId);
      if (src) {
        state.openTray = { id: "", kind: "", title: "", html: "" };
        openLimitsTray(src);
      }
    }
  }
  if (state.logs.loaded) {
    renderLogsStats();
    renderLogsList();
    renderR2BackupPanel();
  }
  updateLogsLiveButton();
}

function initLang() {
  let initial = "";
  try {
    initial = normalizeLang(new URLSearchParams(location.search).get("lang"));
  } catch {}
  if (!initial) {
    try { initial = normalizeLang(localStorage.getItem("hiro_manager_lang")); } catch {}
  }
  if (!initial) {
    initial = normalizeLang(navigator.language) || "en";
  }
  state.lang = initial;
  applyStaticI18n();
  $("langBtn")?.addEventListener("click", () => {
    setLang(state.lang === "zh" ? "en" : "zh", { persist: true });
  });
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

const BASE_PATH = document.documentElement.dataset.basePath || "";
async function api(path, opts = {}) {
  try {
    const targetPath = path.startsWith("/") ? BASE_PATH + path : path;
    const res = await fetch(targetPath, {
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, ok: res.ok, data };
  } catch (err) {
    return { status: 0, ok: false, data: { msg: err?.message || t("networkErr") } };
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
    setStatus(statusId, res.data?.msg || failMsg || t("rollbackErr"), "err", 4000);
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
  $("dockScrim").classList.toggle("hidden", name !== "app");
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
  ["overview", "sources", "users", "output", "logs", "policy"].forEach((t) => {
    $("tab-" + t).classList.toggle("hidden", t !== tab);
  });
  if (tab === "users") {
    loadTgUsers({ silent: state.tg.loaded });
    loadTgWebhook({ silent: state.tg.loaded });
  }
  if (tab === "logs") {
    loadLogs({ append: false, silent: state.logs.loaded });
    if (state.logs.live) scheduleLogsLive();
  } else {
    clearLogsLiveTimer();
  }
}

function closeAllDrawers() {
  ["loginDrawer", "relayDrawer", "importDrawer"].forEach((d) => $(d).classList.remove("open"));
  $("toggleLoginDrawer").textContent = t("btnLoginApple");
  $("toggleLoginDrawer").classList.add("btn-primary");
  $("toggleLoginDrawer").classList.remove("btn-tonal");
  $("toggleRelayDrawer").textContent = t("btnAddRelay");
  $("toggleImportDrawer").textContent = t("btnImport");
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
    $(btnId).textContent = t("btnCollapse");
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
  $("toggleRelayDrawer").textContent = t("btnCollapse");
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
  $("heroTotalUnit").textContent = t("heroTotalUnit", { n: fmtNum(tel.totalRequests) });
  $("heroDelta").textContent =
    tel.avgLatencyMs !== null
      ? (typeof tel.p95LatencyMs === "number"
          ? t("heroAvgP95Lat", { ms: tel.avgLatencyMs, p95: tel.p95LatencyMs })
          : t("heroAvgLat", { ms: tel.avgLatencyMs }))
      : (tel.totalRequests > 0 ? t("heroAllCached") : t("heroWaiting"));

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

  $("legEdge").textContent = t("legEdge", { n: fmtNum(tel.edgeHits) });
  $("legDo").textContent = t("legDo", { n: fmtNum(tel.doHits + tel.coalesced) });
  $("legOrigin").textContent = t("legOrigin", { n: fmtNum(tel.originOk + tel.originErr) });
  $("heroExtraStat").textContent =
    (tel.rateLimited || 0) > 0
      ? t("heroFailovers429", { n: fmtNum(tel.failovers), rl: fmtNum(tel.rateLimited) })
      : t("heroFailovers", { n: fmtNum(tel.failovers) });

  // Endpoint Distribution Bars (always show core 4; include extended endpoints when active)
  const eps = [
    { key: "key", label: "/key", count: tel.endpoints?.key || 0 },
    { key: "m3u8", label: "/m3u8", count: tel.endpoints?.m3u8 || 0 },
    { key: "lyrics", label: "/lyrics", count: tel.endpoints?.lyrics || 0 },
    { key: "status", label: "/status", count: tel.endpoints?.status || 0 },
  ];
  for (const ext of [
    { key: "webplayback", label: "/webplayback", count: tel.endpoints?.webplayback || 0 },
    { key: "license", label: "/license", count: tel.endpoints?.license || 0 },
    { key: "classic", label: "/classic", count: tel.endpoints?.classic || 0 },
  ]) {
    if (ext.count > 0) eps.push(ext);
  }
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
  const uniqueClients = Math.max(tel.uniqueClients || 0, ov.metrics?.activeClients24h || 0);
  $("pulseClients").textContent = t("pulseClients", {
    clients: fmtNum(uniqueClients),
    inflight: ov.metrics?.activeGlobalInFlight || 0,
  });
  $("ovSources").textContent = enabledSources.length + " / " + sources.length;
  $("ovCache").textContent = t("ovCacheV", { n: fmtNum(cacheCount), bytes: fmtBytes(c.sqliteBytes) });
  if ($("ovProfileMix")) {
    const pDemo = tel.profiles?.demo || 0;
    const pPub = tel.profiles?.public || 0;
    $("ovProfileMix").textContent = fmtNum(pDemo) + " / " + fmtNum(pPub);
  }
  if ($("ovTgUsers")) {
    $("ovTgUsers").textContent = t("ovTgUsersVal", {
      total: fmtNum(ov.tg?.userCount || 0),
      sponsors: fmtNum(ov.tg?.sponsorCount || 0),
    });
  }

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
    container.innerHTML = '<div class="empty-state" style="grid-column:1/-1;padding:28px 16px"><p class="empty-desc">' + escapeHtml(t("topSourcesEmpty")) + "</p></div>";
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
        '<div class="src-perf-sub">' + escapeHtml(s.kind === "native" ? t("kindNative") : t("kindRelay")) + (lat != null ? " · " + lat + " ms" : "") + "</div>" +
      "</div>" +
      '<div>' +
        '<div class="src-perf-share">' + escapeHtml(t("topSourceShare", { pct: share.toFixed(1) })) + "</div>" +
        '<div class="src-perf-val">' + fmtNum(reqs) + '<span style="font-size:12px;font-weight:400;color:var(--fg-muted);margin-left:4px">' + escapeHtml(t("topSourceUnit")) + "</span></div>" +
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
  $("routingDesc").textContent = strat === "round-robin" ? t("routingDescRR") : t("routingDescFO");

  const c = ov.metrics?.cache || { memoryEntries: 0, sqliteEntries: 0, sqliteBytes: 0 };
  const cacheCount = c.sqliteEntries || c.memoryEntries || 0;
  $("cachePolicySummary").textContent = t("cacheSummary", {
    entries: fmtNum(cacheCount),
    bytes: fmtBytes(c.sqliteBytes),
    mem: fmtNum(c.memoryEntries),
  });

  const isPublicCap = state.capProfile === "public";
  const capObj = isPublicCap ? (ov.publicOutput || ov.output) : ov.output;
  const aesOn = Boolean(capObj?.aes128cbc);
  const x86On = Boolean(capObj?.x86);
  if ($("capProfileSeg")) {
    $("capProfileSeg").dataset.index = isPublicCap ? "1" : "0";
    $("capProfileDemo").classList.toggle("active", !isPublicCap);
    $("capProfileDemo").setAttribute("aria-pressed", !isPublicCap ? "true" : "false");
    $("capProfilePublic").classList.toggle("active", isPublicCap);
    $("capProfilePublic").setAttribute("aria-pressed", isPublicCap ? "true" : "false");
  }
  $("capAes").checked = aesOn;
  $("capX86").checked = x86On;
  $("capWebPlayback").checked = capObj?.webPlayback !== false;
  $("capLicense").checked = capObj?.license !== false;
  $("capMvFairPlay").checked = capObj?.mvFairPlayKey !== false;
  $("capClassic").checked = capObj?.classic !== false;
  $("defaultFmtRow").classList.toggle("hidden", !(aesOn && x86On));
  const isDefAes = capObj?.defaultKeyFormat === "aes128cbc";
  $("defFmtSeg").dataset.index = isDefAes ? "1" : "0";
  $("defFmtX86").classList.toggle("active", !isDefAes);
  $("defFmtX86").setAttribute("aria-pressed", !isDefAes ? "true" : "false");
  $("defFmtAes").classList.toggle("active", isDefAes);
  $("defFmtAes").setAttribute("aria-pressed", isDefAes ? "true" : "false");

  const prevInst = $("probeInstance").value;
  const optHtml = '<option value="">' + escapeHtml(t("probeAuto")) + "</option>" +
    sources.map((s) => {
      const label = (s.kind === "native" ? t("probeNativePrefix") : t("probeRelayPrefix")) + s.name + (s.enabled ? "" : t("probeDisabledSuffix"));
      return '<option value="' + escapeHtml(s.id) + '">' + escapeHtml(label) + "</option>";
    }).join("");
  if ($("probeInstance").innerHTML !== optHtml) {
    $("probeInstance").innerHTML = optHtml;
    if (sources.some((s) => s.id === prevInst)) $("probeInstance").value = prevInst;
  }

  const logSrcEl = $("logSourceFilter");
  if (logSrcEl) {
    const prevLogSrc = logSrcEl.value;
    const logOptHtml = '<option value="">' + escapeHtml(t("logsSourceAll")) + "</option>" +
      sources.map((s) => {
        const label = (s.kind === "native" ? t("probeNativePrefix") : t("probeRelayPrefix")) + s.name;
        return '<option value="' + escapeHtml(s.id) + '">' + escapeHtml(label) + "</option>";
      }).join("");
    if (logSrcEl.innerHTML !== logOptHtml) {
      logSrcEl.innerHTML = logOptHtml;
      if (sources.some((s) => s.id === prevLogSrc)) logSrcEl.value = prevLogSrc;
    }
  }

  const lim = ov.limits || {};
  const enabledN = lim.enabledSourceCount ?? enabledSources.length;
  if ($("globalMinHint")) {
    $("globalMinHint").textContent =
      lim.globalPerMinuteMode === "manual"
        ? t("globalManualHint", { val: lim.globalPerMinute ?? 300, auto: lim.autoGlobalPerMinute ?? 300 })
        : t("globalAutoHint", { val: lim.globalPerMinute ?? 300, n: enabledN });
  }
  if ($("globalConcHint")) {
    $("globalConcHint").textContent =
      lim.globalConcurrencyMode === "manual"
        ? t("globalManualHint", { val: lim.globalConcurrency ?? 8, auto: lim.autoGlobalConcurrency ?? 8 })
        : t("globalAutoHint", { val: lim.globalConcurrency ?? 8, n: enabledN });
  }

  $("demoEpoch").textContent = t("demoEpoch", { epoch: ov.access?.demoSessionEpoch ?? 1 });
  if (!opts.skipPolicyInputs) {
    $("cfgDemoSessionRequired").checked = Boolean(ov.access?.demoSessionRequired);
    $("cfgDemoDpopRequired").checked = Boolean(ov.access?.demoDpopRequired);
    $("cfgDemoUnverifiedMiss").value = ov.access?.demoUnverifiedIpPerDay ?? 0;
    $("cfgDemoUnverifiedTotal").value = ov.access?.demoUnverifiedIpTotalPerDay ?? 0;
    $("cfgOrigins").value = ov.overrides?.allowedOrigins || ov.access?.allowedOrigins || "";
    $("cfgEnforceOrigin").checked = Boolean(ov.access?.enforceOrigin);
    $("cfgIpEdgeQps").value = lim.ipEdgeQps ?? 20;
    $("cfgIpOriginQps").value = lim.ipOriginQps ?? 10;
    $("cfgIpMin").value = lim.ipPerMinute ?? 120;
    $("cfgIpDay").value = lim.ipPerDay ?? 500;
    $("cfgIpTotalDay").value = lim.ipTotalPerDay ?? 2500;
    $("cfgIpConc").value = lim.ipConcurrency ?? 6;
    $("cfgGlobalConc").value = lim.globalConcurrencyMode === "manual" ? String(lim.globalConcurrency ?? "") : "";
    $("cfgGlobalMin").value = lim.globalPerMinuteMode === "manual" ? String(lim.globalPerMinute ?? "") : "";
    $("cfgPublicHosts").value = ov.overrides?.publicApiHosts || ov.access?.publicApiHosts || "";
    $("cfgPublicBaseUrl").value = ov.overrides?.publicApiBaseUrl || ov.access?.publicApiBaseUrl || "";
    $("cfgTgBotUser").value = ov.overrides?.tgBotUsername || ov.access?.tgBotUsername || "";
    $("cfgPubEdgeQps").value = ov.publicLimits?.userEdgeQps ?? 20;
    $("cfgPubOriginQps").value = ov.publicLimits?.userOriginQps ?? 10;
    $("cfgPubMin").value = ov.publicLimits?.userPerMinute ?? 120;
    $("cfgPubDay").value = ov.publicLimits?.userPerDay ?? 2000;
    $("cfgPubTotalDay").value = ov.publicLimits?.userTotalPerDay ?? 10000;
    $("cfgPubLicDay").value = ov.publicLimits?.userLicensePerDay ?? 200;
    $("cfgPubConc").value = ov.publicLimits?.userConcurrency ?? 8;
    $("cfgPubInvalidQps").value = ov.publicLimits?.invalidKeyQps ?? 5;
    $("cfgPubMult").value = ov.publicLimits?.sponsorMultiplier ?? 3;
    $("cfgPubRateMult").value = ov.publicLimits?.sponsorRateMultiplier ?? 2;
    $("cfgPubMaxAcc").value = ov.publicLimits?.maxAccountsPerUser ?? 3;
  }

  renderAnalytics(ov);
  renderSources(sources);
  renderBans(ov.bans || []);
}

function fmtBanRemaining(expiresAt) {
  if (!expiresAt) return t("banPermLabel");
  const diffSec = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
  if (diffSec <= 0) return "0m";
  const d = Math.floor(diffSec / 86400);
  const h = Math.floor((diffSec % 86400) / 3600);
  const m = Math.max(1, Math.floor((diffSec % 3600) / 60));
  const rem = d > 0 ? d + "d " + h + "h" : h > 0 ? h + "h " + m + "m" : m + "m";
  return t("banExpiresIn", { rem });
}

function renderBans(bans) {
  const listEl = $("bansList");
  if (!listEl) return;
  if (!bans || !bans.length) {
    listEl.innerHTML = '<div class="m3-item slab-pad"><div class="setting-desc" style="margin:0">' + escapeHtml(t("banEmpty")) + "</div></div>";
    return;
  }
  listEl.innerHTML = bans.map((b) => {
    const srcTag = b.source === "auto"
      ? '<span class="src-tag-warn">' + escapeHtml(t("banAutoTag", { n: b.strikeCount || 1 })) + "</span>"
      : '<span class="src-tag-relay">' + escapeHtml(t("banManualTag")) + "</span>";
    const metaParts = [fmtBanRemaining(b.expiresAt)];
    if (b.reason) metaParts.push(b.reason);
    return '<div class="m3-item source-item">' +
      '<div class="source-row">' +
        '<div class="source-identity">' +
          '<div class="src-text">' +
            '<div class="src-title-line">' +
              '<span class="src-name" style="font-family:var(--mono);font-size:13.5px">' + escapeHtml(b.clientKey) + "</span>" +
              srcTag +
            "</div>" +
            '<div class="src-meta">' + escapeHtml(metaParts.join(" · ")) + "</div>" +
          "</div>" +
        "</div>" +
        '<div class="source-controls">' +
          '<button class="btn btn-ghost btn-xs" type="button" data-unban-key="' + escapeHtml(b.clientKey) + '">' + escapeHtml(t("banUnbanBtn")) + "</button>" +
        "</div>" +
      "</div>" +
    "</div>";
  }).join("");
  listEl.querySelectorAll("[data-unban-key]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const key = btn.dataset.unbanKey;
      btn.disabled = true;
      const res = await api("/_admin/bans/remove", {
        method: "POST",
        body: JSON.stringify({ clientKey: key }),
      });
      if (res.ok && res.data?.ok) {
        if (res.data.overview) renderOverview(res.data.overview, { skipPolicyInputs: true });
        else renderBans(res.data.bans || []);
        setStatus("banStatus", t("banRemovedMsg", { key }), "ok", 2800);
      } else {
        btn.disabled = false;
        setStatus("banStatus", res.data?.msg || t("banFailMsg"), "err", 3500);
      }
    });
  });
}

function buildSourceMetaText(s) {
  const regionsText = s.regions && s.regions.length ? s.regions.map((r) => r.toUpperCase()).join(", ") : t("regionAuto");
  const parts = s.kind === "native"
    ? [regionsText, "DSID " + (s.dsid || "-"), "Storefront " + (s.storefront || "-")]
    : [regionsText, s.url || "-", s.hasToken ? t("tokenConfigured") : t("tokenNone")];
  const h = s.health;
  if (h && (h.okCount > 0 || h.failCount > 0)) {
    const stat = t("statOk", { n: h.okCount }) + (h.failCount > 0 ? " / " + t("statFail", { n: h.failCount }) : "");
    parts.push(stat + (h.lastLatencyMs != null ? " · " + h.lastLatencyMs + " ms" : ""));
  }
  return parts.join(" · ");
}

function buildLimitTagHtml(s, allSources) {
  const lim = s.limits;
  const parts = [];
  const enabledNatives = allSources.filter((x) => x.enabled && x.kind === "native");
  const hasEnabledNatives = enabledNatives.length > 0;
  if (s.kind === "relay" && hasEnabledNatives) {
    if (s.enabled) {
      parts.push(t("relayFallbackTag"));
    }
  } else {
    const sharePool = hasEnabledNatives ? enabledNatives : allSources.filter((x) => x.enabled);
    const hasCustomWeights = sharePool.some((x) => (x.weight ?? 1) !== 1);
    const w = s.weight ?? 1;
    const totalPoolWeight = sharePool.reduce((acc, x) => acc + (x.weight ?? 1), 0);
    if (s.enabled && totalPoolWeight > 0) {
      const pct = Math.round((w / totalPoolWeight) * 100);
      if (hasCustomWeights) {
        parts.push(t("weightSpecShare", { w, pct }));
      } else if (hasEnabledNatives && s.kind === "native") {
        parts.push(t("weightPrimaryShare", { pct }));
      }
    } else if (w !== 1) {
      parts.push(t("weightSpec", { w }));
    }
  }
  if (lim?.maxPerMinute != null) {
    const used = s.health?.rpmUsed ?? 0;
    parts.push(t("limitSpecRpm", { used, max: lim.maxPerMinute }));
  }
  if (lim?.maxConcurrency != null) {
    parts.push(t("limitSpecConc", { max: lim.maxConcurrency }));
  }
  if (!parts.length) return "";
  return '<span class="src-tag-limit">' + escapeHtml(parts.join(" · ")) + "</span>";
}

function buildHealthTagHtml(s) {
  if (!s.enabled) return "";
  const h = s.health;
  if (!h || h.status === "healthy") return "";
  const rem = fmtCooldown(h.cooldownRemainingMs);
  const cls = h.status === "degraded" ? "src-tag-err" : "src-tag-warn";
  const label = (h.status === "degraded" ? t("healthDegraded") : t("healthCooldown")) + (rem ? " " + rem : "");
  return '<span class="' + cls + '" title="' + escapeHtml(h.lastError || "") + '">' + escapeHtml(label) + "</span>" +
    '<button class="inline-reset-link" data-act="reset-health" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("btnResetHealth")) + "</button>";
}

function healthDotClass(s) {
  if (!s.enabled) return "health-dot off";
  const st = s.health?.status || "healthy";
  return "health-dot" + (st !== "healthy" ? " " + st : "");
}

function renderSources(allSources) {
  const container = $("sourcesList");
  const sources =
    state.poolFilter === "all"
      ? allSources
      : state.poolFilter === "admin"
        ? allSources.filter((s) => !s.ownerTgUserId)
        : state.poolFilter === "tg"
          ? allSources.filter((s) => Boolean(s.ownerTgUserId))
          : allSources.filter((s) => s.kind === state.poolFilter);
  const nextIds =
    state.poolFilter +
    "::" +
    sources
      .map((s) => s.id + ":" + s.kind + ":" + (s.ownerTgUserId || "") + ":" + (s.ownerStatus || ""))
      .join("|");

  if (!sources.length) {
    state.renderedSourceIds = "";
    container.innerHTML =
      '<div class="m3-group"><div class="empty-state">' +
        '<p class="empty-title">' + escapeHtml(allSources.length ? t("emptyFilteredTitle") : t("emptyPoolTitle")) + "</p>" +
        '<p class="empty-desc">' + escapeHtml(allSources.length ? t("emptyFilteredDesc") : t("emptyPoolDesc")) + "</p>" +
      "</div></div>";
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
      if (limitSlot) limitSlot.innerHTML = buildLimitTagHtml(s, allSources);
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
        starBtn.title = s.isDefault && s.enabled ? t("starCurrent") : t("starMake");
      }
      const toggleInput = item.querySelector('[data-act="toggle"]');
      if (toggleInput && toggleInput.checked !== Boolean(s.enabled)) {
        toggleInput.checked = Boolean(s.enabled);
      }
    });
    return;
  }

  state.renderedSourceIds = nextIds;
  const renderCard = (s) => {
    const isDef = Boolean(s.isDefault && s.enabled);
    const kindHtml = s.kind === "native"
      ? '<span class="src-tag-native">' + escapeHtml(t("kindNative")) + "</span>"
      : '<span class="src-tag-relay">' + escapeHtml(t("kindRelay")) + "</span>";
    const ownerLabel = s.ownerTgUserId
      ? (s.ownerTgUsername ? "@" + s.ownerTgUsername : s.ownerTgUserId)
      : "";
    const ownerHtml = ownerLabel
      ? '<span class="' + (s.ownerStatus === "invalid" ? "src-tag-warn" : "src-tag-limit") + '">' +
          escapeHtml(t(s.ownerStatus === "invalid" ? "tgTagOwnerInvalid" : "tgTagOwner", { label: ownerLabel })) +
        "</span>"
      : "";
    const secondaryBtns = s.kind === "native"
      ? '<button class="btn btn-ghost btn-xs" data-act="limits" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("actLimits")) + "</button>" +
        '<button class="btn btn-ghost btn-xs" data-act="check" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("actCheck")) + "</button>" +
        '<button class="btn btn-ghost btn-xs" data-act="slots" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("actSlots")) + "</button>" +
        '<button class="btn btn-ghost btn-xs" data-act="export" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("actExport")) + "</button>"
      : '<button class="btn btn-ghost btn-xs" data-act="limits" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("actLimits")) + "</button>" +
        '<button class="btn btn-ghost btn-xs" data-act="probe-relay" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("actProbe")) + "</button>" +
        '<button class="btn btn-ghost btn-xs" data-act="edit-relay" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("actEdit")) + "</button>";

    const trayOpen = state.openTray.id === s.id;
    return '<div class="m3-item source-item' + (s.enabled ? "" : " disabled") + (trayOpen ? " tray-expanded" : "") + '" data-source-id="' + escapeHtml(s.id) + '">' +
      '<div class="source-row">' +
        '<div class="source-identity">' +
          '<span class="' + healthDotClass(s) + '" aria-hidden="true"></span>' +
          '<div class="src-text">' +
            '<div class="src-title-line">' +
              '<span class="src-name">' + escapeHtml(s.name) + "</span>" +
              kindHtml +
              ownerHtml +
              '<span class="src-tag-default' + (isDef ? "" : " hidden") + '">' + escapeHtml(t("tagDefault")) + "</span>" +
              '<span class="src-limit-slot">' + buildLimitTagHtml(s, allSources) + "</span>" +
              '<span class="src-health-slot" style="display:inline-flex;align-items:center;gap:6px">' + buildHealthTagHtml(s) + "</span>" +
            "</div>" +
            '<div class="src-meta">' + escapeHtml(buildSourceMetaText(s)) + "</div>" +
          "</div>" +
        "</div>" +
        '<div class="source-controls">' +
          '<button class="star-btn' + (isDef ? " is-default" : "") + '" data-act="default" data-id="' + escapeHtml(s.id) + '" type="button" ' + (!s.enabled || isDef ? "disabled " : "") + 'title="' + escapeHtml(isDef ? t("starCurrent") : t("starMake")) + '" aria-label="' + escapeHtml(t("starMake")) + '">' +
            (isDef ? ICONS.starFilled : ICONS.star) +
          "</button>" +
          secondaryBtns +
          '<button class="btn btn-danger-ghost btn-xs" style="min-width:54px" data-act="delete" data-kind="' + escapeHtml(s.kind) + '" data-id="' + escapeHtml(s.id) + '" type="button">' + escapeHtml(t("actRemove")) + "</button>" +
          '<span class="controls-sep" aria-hidden="true"></span>' +
          '<label class="switch" title="' + escapeHtml(t("switchToggleTitle")) + '">' +
            '<input type="checkbox" data-act="toggle" data-id="' + escapeHtml(s.id) + '"' + (s.enabled ? " checked" : "") + ' aria-label="' + escapeHtml(t("switchEnableAria", { name: s.name })) + '" />' +
            '<span class="slider"></span>' +
          "</label>" +
        "</div>" +
      "</div>" +
      '<div class="row-tray' + (trayOpen ? " open" : "") + '" data-tray-for="' + escapeHtml(s.id) + '">' +
        '<div class="row-tray-inner">' +
          '<div class="row-tray-body">' +
            '<div class="tray-head">' +
              '<span class="tray-title">' + escapeHtml(trayOpen ? state.openTray.title : "") + "</span>" +
              '<button class="btn btn-ghost btn-xs" data-close-tray type="button">' + escapeHtml(t("trayClose")) + "</button>" +
            "</div>" +
            '<div class="tray-content">' + (trayOpen ? state.openTray.html : "") + "</div>" +
          "</div>" +
        "</div>" +
      "</div>" +
    "</div>";
  };

  const adminGroup = sources
    .filter((s) => !s.ownerTgUserId)
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "native" ? -1 : 1));
  const tgGroup = sources.filter((s) => Boolean(s.ownerTgUserId));
  const groups = [];
  if (adminGroup.length > 0) {
    groups.push(
      '<div class="pool-group-block">' +
        '<div class="pool-group-head"><span class="pool-group-title">' + escapeHtml(t("poolGroupAdmin", { n: adminGroup.length })) + "</span></div>" +
        '<div class="m3-group">' + adminGroup.map(renderCard).join("") + "</div>" +
      "</div>",
    );
  }
  if (tgGroup.length > 0) {
    groups.push(
      '<div class="pool-group-block">' +
        '<div class="pool-group-head"><span class="pool-group-title">' + escapeHtml(t("poolGroupTg", { n: tgGroup.length })) + "</span></div>" +
        '<div class="m3-group">' + tgGroup.map(renderCard).join("") + "</div>" +
      "</div>",
    );
  }
  container.innerHTML = groups.join("");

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
  const curWeight = src.weight ?? 1;
  const maxMin = src.limits?.maxPerMinute ?? "";
  const maxConc = src.limits?.maxConcurrency ?? "";
  const html =
    '<form class="src-limits-form">' +
      '<div class="grid-3">' +
        '<div class="field">' +
          '<label class="field-label">' + escapeHtml(t("limWeightLabel")) + "</label>" +
          '<p class="field-help">' + escapeHtml(t("limWeightHelp")) + "</p>" +
          '<div class="input-unit-wrap">' +
            '<input class="num-input lim-weight" type="number" min="1" max="100" value="' + escapeHtml(curWeight) + '" />' +
            '<span class="input-unit">' + escapeHtml(t("unitWeight")) + "</span>" +
          "</div>" +
        "</div>" +
        '<div class="field">' +
          '<label class="field-label">' + escapeHtml(t("limRpmLabel")) + "</label>" +
          '<p class="field-help">' + escapeHtml(t("limRpmHelp")) + "</p>" +
          '<div class="input-unit-wrap">' +
            '<input class="num-input lim-rpm" type="number" min="1" placeholder="' + escapeHtml(t("limUnlimitedPh")) + '" value="' + escapeHtml(maxMin) + '" />' +
            '<span class="input-unit">' + escapeHtml(t("unitRpm")) + "</span>" +
          "</div>" +
        "</div>" +
        '<div class="field">' +
          '<label class="field-label">' + escapeHtml(t("limConcLabel")) + "</label>" +
          '<p class="field-help">' + escapeHtml(t("limConcHelp")) + "</p>" +
          '<div class="input-unit-wrap">' +
            '<input class="num-input lim-conc" type="number" min="1" placeholder="' + escapeHtml(t("limUnlimitedPh")) + '" value="' + escapeHtml(maxConc) + '" />' +
            '<span class="input-unit">' + escapeHtml(t("unitConc")) + "</span>" +
          "</div>" +
        "</div>" +
      "</div>" +
      '<div class="form-foot" style="margin-top:12px">' +
        '<button class="btn btn-ghost btn-xs lim-clear" type="button">' + escapeHtml(t("limClear")) + "</button>" +
        '<button class="btn btn-primary btn-xs" type="submit">' + escapeHtml(t("limSave")) + "</button>" +
      "</div>" +
    "</form>";

  openRowTray(src.id, "limits", t("limTrayTitle", { name: src.name }), html, (tray) => {
    const form = tray.querySelector(".src-limits-form");
    const weightInput = tray.querySelector(".lim-weight");
    const rpmInput = tray.querySelector(".lim-rpm");
    const concInput = tray.querySelector(".lim-conc");
    const submitLimits = (nextWeight, nextRpm, nextConc) => {
      closeRowTray();
      optimisticMutate({
        statusId: "poolStatus",
        apply(ov) {
          const target = (ov.sources || []).find((s) => s.id === src.id);
          if (target) {
            target.weight = nextWeight;
            target.limits = { ...(target.limits || {}), maxPerMinute: nextRpm, maxConcurrency: nextConc };
          }
        },
        request: () =>
          api("/_admin/sources/limits", {
            method: "POST",
            body: JSON.stringify({
              id: src.id,
              weight: nextWeight,
              maxPerMinute: nextRpm,
              maxConcurrency: nextConc,
            }),
          }),
        successMsg: nextWeight === 1 && nextRpm == null && nextConc == null ? t("limClearedMsg") : t("limSavedMsg"),
        failMsg: t("limSaveFail"),
      });
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const rawW = parseInt(weightInput.value.trim(), 10);
      const nextWeight = Number.isFinite(rawW) ? Math.min(100, Math.max(1, rawW)) : 1;
      const rpm = rpmInput.value.trim() ? Math.max(1, parseInt(rpmInput.value, 10)) : null;
      const conc = concInput.value.trim() ? Math.max(1, parseInt(concInput.value, 10)) : null;
      submitLimits(nextWeight, Number.isFinite(rpm) ? rpm : null, Number.isFinite(conc) ? conc : null);
    });
    tray.querySelector(".lim-clear").addEventListener("click", () => submitLimits(1, null, null));
  });
}

async function handleRemoveDeviceSlot(accountId, guid, btn) {
  const row = btn.closest(".slot-row");
  if (row) row.style.opacity = "0.4";
  setStatus("poolStatus", t("slotsRemoving"), "");
  const res = await api("/_admin/accounts/slots/remove", {
    method: "POST",
    body: JSON.stringify({ id: accountId, guid }),
  });
  if (res.ok && res.data?.ok) {
    setStatus("poolStatus", t("slotsRemoved"), "ok", 2600);
    renderSlotsTray(accountId, res.data.slots);
  } else {
    if (row) row.style.opacity = "1";
    setStatus("poolStatus", res.data?.msg || t("slotsRemoveFail"), "err", 3500);
  }
}

function renderSlotsTray(accountId, slotsPayload) {
  const slots = Array.isArray(slotsPayload?.slots) ? slotsPayload.slots : (Array.isArray(slotsPayload) ? slotsPayload : []);
  if (!slots.length) {
    openRowTray(accountId, "slots", t("slotsTitle"), '<div class="field-help" style="margin:0">' + escapeHtml(t("slotsEmpty")) + "</div>");
    return;
  }
  const html = '<div class="slot-list">' + slots.map((sl) => {
    const guid = String(sl.guid || sl.deviceGuid || sl.id || "");
    const label = String(sl.name || sl.deviceName || "Apple Music Device");
    const lastUsed = sl.lastUsed ? " · " + escapeHtml(String(sl.lastUsed).slice(0, 19).replace("T", " ")) : "";
    return '<div class="slot-row">' +
      '<div><strong>' + escapeHtml(label) + '</strong> <span class="slot-guid">' + escapeHtml(guid) + lastUsed + "</span></div>" +
      (guid ? '<button class="btn btn-danger-ghost btn-xs" data-remove-slot="' + escapeHtml(guid) + '" type="button">' + escapeHtml(t("slotsRemoveBtn")) + "</button>" : "") +
    "</div>";
  }).join("") + "</div>";
  openRowTray(accountId, "slots", t("slotsTitleCount", { n: slots.length }), html);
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
        },
        request: () => api("/_admin/sources/toggle", { method: "POST", body: JSON.stringify({ id, enabled }) }),
        successMsg: enabled ? t("toggleEnabled") : t("toggleDisabled"),
        failMsg: t("toggleFail"),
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
      oldBtn.textContent = t("actRemove");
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
      },
      request: () => api("/_admin/sources/default", { method: "POST", body: JSON.stringify({ id }) }),
      successMsg: t("defaultSet"),
      failMsg: t("defaultFail"),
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
      successMsg: t("healthRestored"),
      failMsg: t("resetFail"),
    });
    return;
  }

  if (act === "delete") {
    const kind = btn.dataset.kind;
    if (state.confirmDelete.id !== id) {
      clearDeleteConfirm();
      state.confirmDelete.id = id;
      btn.textContent = t("actConfirmRemove");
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
      },
      request: () => api(endpoint, { method: "POST", body: JSON.stringify({ id }) }),
      successMsg: kind === "native" ? t("removedNative") : t("removedRelay"),
      failMsg: t("removeFail"),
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
    setStatus("poolStatus", t("probingRelay"), "");
    const res = await api("/_admin/relays/probe", { method: "POST", body: JSON.stringify({ id }) });
    if (res.data?.overview && state.pendingMutations === 0) {
      state.confirmedOverview = cloneObj(res.data.overview);
      renderOverview(cloneObj(res.data.overview), { skipPolicyInputs: true });
    }
    const p = res.data?.probe;
    setStatus(
      "poolStatus",
      res.ok && p?.ok ? t("probeRelayOk", { ms: p.elapsedMs }) : t("probeRelayErr"),
      res.ok && p?.ok ? "ok" : "warn",
      3500,
    );
    openRowTray(
      id,
      "probe",
      t("probeRelayTray") + (p ? " · HTTP " + p.status + " · " + p.elapsedMs + " ms" : ""),
      '<pre class="probe-code" style="padding:12px 14px;background:var(--surface);border-radius:16px">' +
        highlightJson(p ?? res.data) +
      "</pre>",
    );
    return;
  }

  if (act === "check") {
    if (state.openTray.id === id && state.openTray.kind === "check") { closeRowTray(); return; }
    setStatus("poolStatus", t("checkingAccount"), "");
    const res = await api("/_admin/accounts/check", { method: "POST", body: JSON.stringify({ id }) });
    const ok = res.ok && res.data?.valid;
    setStatus("poolStatus", ok ? t("checkValid") : (res.data?.reason || res.data?.msg || t("checkInvalid")), ok ? "ok" : "warn", 3500);
    openRowTray(
      id,
      "check",
      ok ? t("checkTrayOk") : t("checkTrayErr"),
      '<pre class="probe-code" style="padding:12px 14px;background:var(--surface);border-radius:16px">' +
        highlightJson(res.data) +
      "</pre>",
    );
    return;
  }

  if (act === "slots") {
    if (state.openTray.id === id && state.openTray.kind === "slots") { closeRowTray(); return; }
    setStatus("poolStatus", t("loadingSlots"), "");
    const res = await api("/_admin/accounts/slots", { method: "POST", body: JSON.stringify({ id }) });
    if (res.ok && res.data?.ok) {
      setStatus("poolStatus", t("slotsLoaded"), "ok", 2200);
      renderSlotsTray(id, res.data.slots);
    } else {
      setStatus("poolStatus", res.data?.msg || t("loadFail"), "err", 3500);
    }
    return;
  }

  if (act === "export") {
    const res = await api("/_admin/accounts/export", { method: "POST", body: JSON.stringify({ id }) });
    if (!res.ok) { setStatus("poolStatus", res.data?.msg || t("exportFail"), "err", 3500); return; }
    const blob = new Blob([JSON.stringify({ device: res.data.device, session: res.data.session }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "hiro-native-account-" + id.slice(0, 8) + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus("poolStatus", t("exportOk"), "ok", 2600);
  }
}

function saveOutputConfigOptimistic(patch) {
  const isPub = state.capProfile === "public";
  const curOut = isPub ? (state.overview?.publicOutput || state.overview?.output) : state.overview?.output;
  const nextAes = "aes128cbc" in patch ? patch.aes128cbc : $("capAes").checked;
  const nextX86 = "x86" in patch ? patch.x86 : $("capX86").checked;
  if (!nextAes && !nextX86) {
    if (state.overview) renderOverview(state.overview, { skipPolicyInputs: true });
    setStatus("outputStatus", t("outputNeedOne"), "warn", 2800);
    return;
  }
  const nextDef = "defaultKeyFormat" in patch
    ? patch.defaultKeyFormat
    : (curOut?.defaultKeyFormat || "x86");
  const nextWebPlayback = "webPlayback" in patch ? patch.webPlayback : $("capWebPlayback").checked;
  const nextLicense = "license" in patch ? patch.license : $("capLicense").checked;
  const nextMvFairPlay = "mvFairPlayKey" in patch ? patch.mvFairPlayKey : $("capMvFairPlay").checked;
  const nextClassic = "classic" in patch ? patch.classic : $("capClassic").checked;

  const body = isPub
    ? {
        publicOutputAes128Cbc: nextAes,
        publicOutputX86Whitebox: nextX86,
        publicDefaultKeyFormat: nextDef,
        publicEnableWebPlayback: nextWebPlayback,
        publicEnableLicense: nextLicense,
        publicEnableMvFairPlayKey: nextMvFairPlay,
        publicEnableClassic: nextClassic,
      }
    : {
        outputAes128Cbc: nextAes,
        outputX86Whitebox: nextX86,
        defaultKeyFormat: nextDef,
        enableWebPlayback: nextWebPlayback,
        enableLicense: nextLicense,
        enableMvFairPlayKey: nextMvFairPlay,
        enableClassic: nextClassic,
      };

  optimisticMutate({
    statusId: "outputStatus",
    apply(ov) {
      const formats = [];
      if (nextAes) formats.push("aes128cbc");
      if (nextX86) formats.push("x86");
      const nextCap = {
        aes128cbc: nextAes,
        x86: nextX86,
        defaultKeyFormat: nextDef,
        keyFormats: formats.length ? formats : ["aes128cbc"],
        webPlayback: nextWebPlayback,
        license: nextLicense,
        mvFairPlayKey: nextMvFairPlay,
        classic: nextClassic,
      };
      if (isPub) ov.publicOutput = nextCap;
      else ov.output = nextCap;
    },
    request: () =>
      api("/_admin/config", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    successMsg: (d) => {
      const targetOut = isPub ? (d?.overview?.publicOutput || d?.publicOutput) : d?.output;
      return t("outputApplied", { fmts: (targetOut?.keyFormats || []).join(" + ") });
    },
    failMsg: t("outputUpdateFail"),
  });
}

async function loadTgUsers({ silent = false } = {}) {
  if (!silent) setStatus("tgUsersStatus", t("loading"), "");
  const res = await api("/_admin/tg/users");
  if (!res.ok || !res.data?.ok) {
    setStatus("tgUsersStatus", res.data?.msg || t("loadFail"), "err", 3500);
    return;
  }
  state.tg.loaded = true;
  state.tg.users = res.data.users || [];
  state.tg.botConfigured = Boolean(res.data.botConfigured);
  state.tg.webhookConfigured = Boolean(res.data.webhookConfigured);
  renderTgUsers();
  if (!silent) setStatus("tgUsersStatus", String(state.tg.users.length), "ok", 1800);
}

async function loadTgWebhook({ silent = false } = {}) {
  if (!silent) setStatus("tgWebhookStatus", t("loading"), "");
  const res = await api("/_admin/tg/webhook");
  if (!res.ok || !res.data?.ok) {
    setStatus("tgWebhookStatus", res.data?.msg || t("loadFail"), "err", 3500);
    return;
  }
  state.tg.botConfigured = Boolean(res.data.botConfigured);
  state.tg.webhookConfigured = Boolean(res.data.webhookConfigured);
  state.tg.webhookInfo = res.data.webhookInfo || null;
  state.tg.bot = res.data.bot || null;
  renderTgWebhook();
  if (!silent) setStatus("tgWebhookStatus", "", "");
}

function renderTgWebhook() {
  const metaEl = $("tgWebhookMeta");
  const urlInput = $("tgWebhookUrl");
  if (!metaEl || !urlInput) return;
  if (!state.tg.botConfigured || !state.tg.webhookConfigured) {
    metaEl.textContent = t("tgWebhookNotConfigured");
    $("tgWebhookSetBtn").disabled = true;
    $("tgWebhookDeleteBtn").disabled = !state.tg.botConfigured;
    return;
  }
  $("tgWebhookSetBtn").disabled = false;
  $("tgWebhookDeleteBtn").disabled = false;
  const info = state.tg.webhookInfo || {};
  const botName = state.tg.bot?.username || state.overview?.access?.tgBotUsername || "bot";
  if (info.url) {
    metaEl.textContent = t("tgWebhookActive", {
      url: info.url,
      pending: info.pending_update_count ?? 0,
    }) + (info.last_error_message ? " · " + info.last_error_message : "");
    if (!urlInput.value) urlInput.value = info.url;
  } else {
    metaEl.textContent = t("tgWebhookUnset", { bot: botName });
    if (!urlInput.value) {
      const base = (state.overview?.access?.publicApiBaseUrl || location.origin).replace(/\\/+$/, "");
      urlInput.value = base + "/_tg/webhook";
    }
  }
}

function renderTgUsers() {
  const list = $("tgUsersList");
  if (!list) return;
  const users = state.tg.users || [];
  if (!users.length) {
    list.innerHTML =
      '<div class="empty-state">' +
        '<p class="empty-title">' + escapeHtml(t("tgUsersEmptyTitle")) + "</p>" +
        '<p class="empty-desc">' + escapeHtml(t("tgUsersEmptyDesc")) + "</p>" +
      "</div>";
    return;
  }
  list.innerHTML = users.map((u) => {
    const title = u.tgUsername ? "@" + u.tgUsername : (u.tgDisplayName || "TG " + u.tgUserId);
    const isUnlim = u.effectiveTier === "unlimited";
    const tierCls = isUnlim ? "src-tag-default" : u.effectiveTier === "sponsor" ? "src-tag-native" : "src-tag-relay";
    const statusTag = u.banned ? '<span class="src-tag-err">SUSPENDED</span>' : "";
    const linked = (u.accounts || []).map((a) => (a.username || a.dsid) + (a.status === "invalid" ? " (inactive)" : "")).join(", ");
    const metaParts = [
      "ID " + u.tgUserId,
      u.apiKeyPrefix || "-",
      "Miss " + (u.usageToday?.totalMiss ?? 0) + "/" + (isUnlim ? "∞" : (u.limits?.perDay ?? 2000)),
      "Total " + (u.usageToday?.totalRequests ?? 0) + "/" + (isUnlim ? "∞" : (u.limits?.totalPerDay ?? 10000)),
      "License " + (u.usageToday?.licenseCount ?? 0) + "/" + (isUnlim ? "∞" : (u.limits?.licensePerDay ?? 200)),
    ];
    if (linked) metaParts.push(linked);
    return '<div class="m3-item source-item' + (u.banned ? " disabled" : "") + '">' +
      '<div class="source-row">' +
        '<div class="source-identity">' +
          '<div class="src-text">' +
            '<div class="src-title-line">' +
              '<span class="src-name">' + escapeHtml(title) + "</span>" +
              '<span class="' + tierCls + '">' + escapeHtml(u.effectiveTier) + "</span>" +
              statusTag +
            "</div>" +
            '<div class="src-meta">' + escapeHtml(metaParts.join(" · ")) + "</div>" +
          "</div>" +
        "</div>" +
        '<div class="source-controls">' +
          '<select class="tg-tier-sel" data-uid="' + escapeHtml(u.tgUserId) + '" style="width:auto;height:30px;font-size:12px;border-radius:9999px;padding:0 26px 0 10px;">' +
            '<option value=""' + (!u.tierOverride ? " selected" : "") + ">" + escapeHtml(t("tgTierAuto")) + "</option>" +
            '<option value="user"' + (u.tierOverride === "user" ? " selected" : "") + ">" + escapeHtml(t("tgTierUser")) + "</option>" +
            '<option value="sponsor"' + (u.tierOverride === "sponsor" ? " selected" : "") + ">" + escapeHtml(t("tgTierSponsor")) + "</option>" +
            '<option value="unlimited"' + (u.tierOverride === "unlimited" ? " selected" : "") + ">" + escapeHtml(t("tgTierUnlimited")) + "</option>" +
          "</select>" +
          '<button class="btn btn-ghost btn-xs" data-tg-act="revoke" data-uid="' + escapeHtml(u.tgUserId) + '" type="button">' + escapeHtml(t("tgActRotate")) + "</button>" +
          '<button class="btn btn-ghost btn-xs" data-tg-act="' + (u.banned ? "unban" : "ban") + '" data-uid="' + escapeHtml(u.tgUserId) + '" type="button">' + escapeHtml(u.banned ? t("tgActUnban") : t("tgActBan")) + "</button>" +
          '<button class="btn btn-danger-ghost btn-xs" data-tg-act="delete" data-uid="' + escapeHtml(u.tgUserId) + '" type="button">' + escapeHtml(t("tgActDelete")) + "</button>" +
        "</div>" +
      "</div>" +
    "</div>";
  }).join("");

  list.querySelectorAll(".tg-tier-sel").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const uid = sel.dataset.uid;
      const res = await api("/_admin/tg/users/update", {
        method: "POST",
        body: JSON.stringify({ tgUserId: uid, action: "tier", tierOverride: sel.value }),
      });
      if (res.ok && res.data?.ok) {
        state.tg.users = res.data.users || [];
        renderTgUsers();
        setStatus("tgUsersStatus", t("tgUserUpdated"), "ok", 2200);
      } else {
        setStatus("tgUsersStatus", res.data?.msg || t("saveFail"), "err", 3500);
        loadTgUsers({ silent: true });
      }
    });
  });

  list.querySelectorAll("[data-tg-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const uid = btn.dataset.uid;
      const action = btn.dataset.tgAct;
      btn.disabled = true;
      try {
        const res = await api("/_admin/tg/users/update", {
          method: "POST",
          body: JSON.stringify({ tgUserId: uid, action }),
        });
        if (res.ok && res.data?.ok) {
          state.tg.users = res.data.users || [];
          renderTgUsers();
          if (res.data.overview && state.pendingMutations === 0) {
            state.confirmedOverview = cloneObj(res.data.overview);
            renderOverview(cloneObj(res.data.overview), { skipPolicyInputs: true });
          }
          setStatus("tgUsersStatus", t("tgUserUpdated"), "ok", 2200);
        } else {
          setStatus("tgUsersStatus", res.data?.msg || t("saveFail"), "err", 3500);
        }
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function selectProbeEndpoint(ep) {
  state.probeEndpoint = ep;
  document.querySelectorAll("#probeEndpoints .ep-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.ep === ep);
  });
  const isStatus = ep === "/status";
  const isKey = ep === "/key";
  const isLicense = ep === "/license";
  const isClassic = ep === "/classic";
  $("probeParams").classList.toggle("hidden", isStatus);
  $("pWrapAdam").classList.toggle("hidden", isStatus);
  $("pWrapUri").classList.toggle("hidden", !isKey && !isLicense);
  $("pWrapKeyKind").classList.toggle("hidden", !isKey);
  $("pWrapFmt").classList.toggle("hidden", !isKey);
  $("pWrapMedia").classList.toggle("hidden", !isClassic);
  $("pWrapDrmType").classList.toggle("hidden", !isLicense);
  $("pWrapChallenge").classList.toggle("hidden", !isLicense);
  $("pWrapRegion").classList.toggle("hidden", isStatus);
  $("pWrapLang").classList.toggle("hidden", ep !== "/lyrics");
  $("pWrapSyllable").classList.toggle("hidden", ep !== "/lyrics");
  $("probePrefetchBtn").classList.toggle("hidden", !isKey);
}

async function runProbe() {
  setStatus("probeStatus", t("probeRunning"), "");
  const ep = state.probeEndpoint;
  const payload = {
    endpoint: ep,
    profile: $("probeProfile") ? $("probeProfile").value : "demo",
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
    const keyKind = $("probeKeyKind").value;
    if (keyKind) payload.kind = keyKind;
  }
  if (ep === "/classic") {
    payload.media = $("probeMedia").value;
  }
  if (ep === "/license") {
    payload.uri = $("probeUri").value.trim();
    payload.drmType = $("probeDrmType").value;
    payload.challenge = $("probeChallenge").value.trim();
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
  if (res.data.failover) parts.push('<span class="status-code warn">' + escapeHtml(t("probeFailover", { n: res.data.attempts || 2 })) + "</span>");
  if (res.data.keyFormat) parts.push("<span>" + escapeHtml(res.data.keyFormat) + "</span>");
  if (typeof res.data.bytes === "number") parts.push("<span>" + fmtBytes(res.data.bytes) + "</span>");
  if (typeof res.data.elapsedMs === "number") parts.push("<span>" + res.data.elapsedMs + " ms</span>");
  $("probeMetaStrip").innerHTML = parts.join("<span>·</span>");

  const body = res.data.body ?? res.data;
  state.lastProbeRaw = JSON.stringify(body, null, 2);
  $("probeOutput").innerHTML = highlightJson(body);
  $("probeCopyBtn").classList.remove("hidden");
  setStatus("probeStatus", res.data.ok ? t("probeDoneOk") : t("probeDoneWarn"), res.data.ok ? "ok" : "warn", 2600);

  if (res.data.overview && state.pendingMutations === 0) {
    state.confirmedOverview = cloneObj(res.data.overview);
    renderOverview(cloneObj(res.data.overview), { skipPolicyInputs: true });
  }
}

/* ── Detailed Event Logs ── */
function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}

function fmtLogTimeShort(ts) {
  const d = new Date(ts || 0);
  if (Number.isNaN(d.getTime())) return "-";
  return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " +
    pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
}

function fmtLogTimeFull(ts) {
  const d = new Date(ts || 0);
  if (Number.isNaN(d.getTime())) return "-";
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " +
    pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()) + "." + ms;
}

function clearLogsLiveTimer() {
  if (state.logs.liveTimer) {
    clearInterval(state.logs.liveTimer);
    state.logs.liveTimer = 0;
  }
}

function scheduleLogsLive() {
  clearLogsLiveTimer();
  if (!state.logs.live || state.activeTab !== "logs") return;
  state.logs.liveTimer = setInterval(() => {
    if (state.activeTab === "logs" && !document.hidden) {
      loadLogs({ append: false, silent: true });
    }
  }, 5000);
}

function updateLogsLiveButton() {
  const btn = $("logsLiveBtn");
  const lbl = $("logsLiveLabel");
  if (!btn || !lbl) return;
  btn.classList.toggle("active", state.logs.live);
  lbl.textContent = state.logs.live ? t("logsLiveOn") : t("logsLiveOff");
}

function resetLogsClearConfirm() {
  if (state.logs.confirmClearTimer) {
    clearTimeout(state.logs.confirmClearTimer);
    state.logs.confirmClearTimer = 0;
  }
  state.logs.confirmClearArmed = false;
  const btn = $("logsClearBtn");
  if (btn) {
    btn.textContent = t("logsClear");
    btn.classList.remove("btn-danger-confirm");
    btn.classList.add("btn-danger-tonal");
  }
}

function buildLogsQueryString(beforeId) {
  const sp = new URLSearchParams();
  sp.set("hours", String(state.logs.hours || 144));
  sp.set("limit", "60");
  if (state.logs.category) sp.set("category", state.logs.category);
  if (state.logs.level) sp.set("level", state.logs.level);
  if (state.logs.cache) sp.set("cache", state.logs.cache);
  if (state.logs.status) sp.set("status", state.logs.status);
  if (state.logs.source) sp.set("source", state.logs.source);
  if (state.logs.q) sp.set("q", state.logs.q);
  if (beforeId) sp.set("beforeId", String(beforeId));
  return sp.toString();
}

function renderLogsStats() {
  const st = state.logs.stats;
  if (!st) {
    $("logsStatsStatus").textContent = (state.logs.hours || 144) + "h";
    return;
  }
  $("logsStatsStatus").textContent = t("logsStatsLine", {
    hours: state.logs.hours || st.retentionHours || 144,
    window: fmtNum(st.windowRows),
    bytes: fmtBytes(st.approxBytes),
    warn: fmtNum(st.byLevel?.warn || 0),
    err: fmtNum(st.byLevel?.error || 0),
  });
  $("logsStatsStatus").className = "inline-status";
}

function statusClassForLog(rec) {
  if (rec.status >= 500 || rec.level === "error") return "err";
  if (rec.status >= 400 || rec.level === "warn") return "warn";
  if (rec.status >= 200 && rec.status < 400) return "ok";
  return "muted";
}

function formatLogCallerShort(rec) {
  const d = rec.detail || {};
  const label = d.userLabel || (d.tgUsername ? "@" + d.tgUsername : (d.tgDisplayName ? d.tgDisplayName : (d.tgUserId ? "tg:" + d.tgUserId : (d.userId || ""))));
  if (label) {
    return "TG " + label + (d.tier === "unlimited" ? " (unlimited)" : d.tier === "sponsor" ? " (sponsor)" : "");
  }
  if (d.accessProfile === "public") {
    return d.host ? "Public (" + d.host + ")" : "Public API";
  }
  if (d.accessProfile === "demo") {
    if (rec.action === "demo-session") {
      return "Demo · " + t("logsCallerDemoTurnstile") + (d.dpopBound === true ? " · DPoP" : "");
    }
    if (d.authKind === "demo-session") {
      const dpopNote = d.dpopState === "valid"
        ? " · DPoP"
        : d.dpopState === "invalid"
          ? " · " + t("logsCallerDemoDpopBad")
          : d.dpopState === "missing"
            ? " · " + t("logsCallerDemoNoDpop")
            : "";
      return "Demo · " + t("logsCallerDemoVerified") + dpopNote;
    }
    if (d.authKind === "demo-unverified") {
      return "Demo · " + t("logsCallerDemoGrace");
    }
    return "Demo";
  }
  return "";
}

function formatLogAuthBadge(rec) {
  const d = rec.detail || {};
  if (rec.action === "demo-session") {
    if (rec.status === 200) {
      return { text: d.dpopBound === true ? "MINT·DPoP" : "MINT", cls: "ok" };
    }
    if (rec.status === 429) return { text: "MINT 429", cls: "warn" };
    if (rec.status >= 500) return { text: "MINT ERR", cls: "err" };
    return { text: "MINT FAIL", cls: "warn" };
  }
  if (rec.action === "demo-auth") {
    if (d.reason === "dpop-clock-skew") return { text: "DPoP SKEW", cls: "warn" };
    if (d.reason === "dpop-invalid" || d.reason === "dpop-missing") return { text: "DPoP DENY", cls: "warn" };
    if (d.reason === "demo-unverified-miss" || d.reason === "demo-unverified-total") {
      return { text: "GRACE 401", cls: "warn" };
    }
    return { text: "AUTH 401", cls: "warn" };
  }
  if (d.accessProfile === "demo") {
    if (d.authKind === "demo-session") {
      if (d.dpopState === "valid") return { text: "VERIFIED·DPoP", cls: "ok" };
      if (d.dpopState === "invalid") return { text: "VERIFIED·DPoP!", cls: "warn" };
      return { text: "VERIFIED", cls: "ok" };
    }
    if (d.authKind === "demo-unverified") {
      return { text: rec.status === 401 ? "GRACE 401" : "UNVERIFIED", cls: "warn" };
    }
  }
  return null;
}

function formatLogCallerDetail(rec) {
  const d = rec.detail || {};
  const parts = [];
  if (d.accessProfile === "public") {
    parts.push("Public API" + (d.host ? " (" + d.host + ")" : ""));
  } else if (d.accessProfile === "demo") {
    parts.push("Demo" + (d.host ? " (" + d.host + ")" : ""));
  } else if (d.host) {
    parts.push(String(d.host));
  }
  const label = d.userLabel || (d.tgUsername ? "@" + d.tgUsername : (d.tgDisplayName || ""));
  if (label) {
    const extra = [d.tgUserId ? "ID " + d.tgUserId : "", d.tier || ""].filter(Boolean).join(" · ");
    parts.push("TG " + label + (extra ? " (" + extra + ")" : ""));
  } else if (d.tgUserId || d.userId) {
    parts.push(String(d.userId || "tg:" + d.tgUserId) + (d.tier ? " (" + d.tier + ")" : ""));
  } else if (d.authKind) {
    parts.push(String(d.authKind));
  }
  return parts.join(" · ");
}

function renderLogDetailHtml(rec) {
  const d = rec.detail || {};
  const metaItems = [];
  metaItems.push({ k: t("logsMetaTime"), v: fmtLogTimeFull(rec.ts), sub: "UTC " + new Date(rec.ts).toISOString() });

  const reqLine = [rec.method, rec.path].filter(Boolean).join(" ");
  if (reqLine) metaItems.push({ k: t("logsMetaPath"), v: reqLine });

  const callerLine = formatLogCallerDetail(rec);
  if (callerLine) metaItems.push({ k: t("logsMetaSource"), v: callerLine });

  const geo = [d.country, d.colo, d.asn ? "AS" + d.asn : ""].filter(Boolean).join(" / ");
  const ipLine = [rec.clientIp || d.clientIp, d.clientKey && d.clientKey !== rec.clientIp ? "(" + d.clientKey + ")" : "", geo]
    .filter(Boolean)
    .join(" · ");
  if (ipLine) metaItems.push({ k: t("logsMetaClient"), v: ipLine });

  if (d.actor) {
    metaItems.push({ k: t("logsMetaActor"), v: String(d.actor) });
  }

  const originLine = [d.origin, d.fetchSite, d.userAgent].filter(Boolean).join(" · ");
  if (originLine) metaItems.push({ k: t("logsMetaOrigin"), v: originLine, wide: originLine.length > 64 });

  const traceParts = [
    rec.cacheState || "",
    d.dpopState ? "DPoP=" + d.dpopState : "",
    typeof d.dpopBound === "boolean" ? "dpopBound=" + (d.dpopBound ? "yes" : "no") : "",
    d.reason && (rec.action === "demo-session" || rec.action === "demo-auth") ? "reason=" + d.reason : "",
    Array.isArray(d.turnstileErrorCodes) && d.turnstileErrorCodes.length
      ? "turnstile=" + d.turnstileErrorCodes.join(",")
      : "",
    d.keyFormat ? "fmt=" + d.keyFormat : "",
    d.routingStrategy ? "strat=" + d.routingStrategy : "",
    d.cacheEpoch ? "epoch=#" + d.cacheEpoch : "",
    typeof d.l2RemainingSec === "number" ? "L2 rem=" + d.l2RemainingSec + "s" : "",
    typeof d.l2TtlSec === "number" && d.l2TtlSec > 0 ? "L2 ttl=" + d.l2TtlSec + "s" : "",
    typeof d.responseBytes === "number" ? fmtBytes(d.responseBytes) : "",
    d.ray ? "ray=" + d.ray : "",
  ].filter(Boolean);
  if (traceParts.length) metaItems.push({ k: t("logsMetaTrace"), v: traceParts.join(" · ") });

  let traceHtml = "";
  const attempts = Array.isArray(d.attempts) ? d.attempts : [];
  const cp = d.catalogProbe && d.catalogProbe.probed ? d.catalogProbe : null;
  if (attempts.length > 0 || cp) {
    const steps = attempts.map((a) => {
      const aCls = a.status >= 500 ? "err" : a.status >= 400 ? "warn" : "ok";
      const regText = Array.isArray(a.sourceRegions) && a.sourceRegions.length ? a.sourceRegions.join(",").toUpperCase() : "";
      const srcLabel = (a.sourceName || a.sourceId) + (regText ? " [" + regText + "]" : "") + (a.isPeer ? " · peer" : "");
      const msgParts = [
        a.outcome || "",
        a.reason || "",
        a.waitedPlaybackSlotMs ? "wait " + a.waitedPlaybackSlotMs + "ms" : "",
      ].filter(Boolean);
      return '<div class="trace-step">' +
        '<span class="trace-step-idx">#' + escapeHtml(a.attempt) + "</span>" +
        '<span class="trace-step-src" title="' + escapeHtml(srcLabel) + '">' + escapeHtml(srcLabel) + "</span>" +
        '<span class="trace-step-pick">' + escapeHtml(a.pickReason || "-") + "</span>" +
        '<span class="log-status ' + aCls + '">HTTP ' + escapeHtml(a.status) + "</span>" +
        '<span class="trace-step-msg" title="' + escapeHtml(msgParts.join(" · ")) + '">' + escapeHtml(msgParts.join(" · ") || "ok") + "</span>" +
        '<span class="trace-step-lat">' + escapeHtml(a.latencyMs ?? 0) + " ms</span>" +
      "</div>";
    });
    if (cp) {
      const probed = Array.isArray(cp.probedRegions) ? cp.probedRegions.join(",").toUpperCase() : "";
      const matched = Array.isArray(cp.matchedRegions) && cp.matchedRegions.length
        ? cp.matchedRegions.join(",").toUpperCase()
        : "none";
      steps.push(
        '<div class="trace-step">' +
          '<span class="trace-step-idx">CP</span>' +
          '<span class="trace-step-src">' + escapeHtml(t("logsCatalogStep")) + "</span>" +
          '<span class="trace-step-pick">' + escapeHtml(cp.needLyrics ? "lyrics" : "catalog") + "</span>" +
          '<span class="log-status ' + (cp.ok ? "ok" : "warn") + '">' + (cp.ok ? "OK" : "ERR") + "</span>" +
          '<span class="trace-step-msg">' + escapeHtml("[" + probed + "] → [" + matched + "]") + "</span>" +
          '<span class="trace-step-lat">' + escapeHtml(cp.latencyMs ?? 0) + " ms</span>" +
        "</div>",
      );
    }
    traceHtml =
      '<div class="trace-block">' +
        '<div class="trace-head"><span class="trace-title">' + escapeHtml(t("logsTraceTitle", { n: attempts.length })) + "</span></div>" +
        steps.join("") +
      "</div>";
  }

  const banTargetKey = String(d.clientKey || rec.clientIp || "").trim();
  const canBanFromLog = Boolean(banTargetKey && banTargetKey !== "unknown");
  const logBanActionsHtml = canBanFromLog
    ? '<span class="btn-row" style="gap:4px;">' +
        '<button class="btn btn-danger-ghost btn-xs" type="button" data-ban-key="' + escapeHtml(banTargetKey) + '" data-ban-hours="24">' + escapeHtml(t("logBan24h")) + "</button>" +
        '<button class="btn btn-danger-ghost btn-xs" type="button" data-ban-key="' + escapeHtml(banTargetKey) + '" data-ban-hours="168">' + escapeHtml(t("logBan7d")) + "</button>" +
        '<button class="btn btn-danger-ghost btn-xs" type="button" data-ban-key="' + escapeHtml(banTargetKey) + '" data-ban-hours="0">' + escapeHtml(t("logBanPerm")) + "</button>" +
      "</span>"
    : "";

  return (
    '<div class="log-detail-body">' +
      '<div class="log-meta-grid">' +
        metaItems.map((m) =>
          '<div' + (m.wide ? ' class="log-meta-wide"' : "") + '><div class="log-kv-k">' + escapeHtml(m.k) + '</div><div class="log-kv-v">' + escapeHtml(m.v) + (m.sub ? '<span class="log-kv-sub">' + escapeHtml(m.sub) + "</span>" : "") + "</div></div>",
        ).join("") +
      "</div>" +
      traceHtml +
      '<div class="log-json-box">' +
        '<div class="log-json-head">' +
          '<span class="trace-title">' + escapeHtml(t("logsRawDetail")) + "</span>" +
          '<div class="btn-row" style="gap:6px;">' +
            logBanActionsHtml +
            '<button class="btn btn-ghost btn-xs" type="button" data-copy-log="' + escapeHtml(rec.id) + '">' + escapeHtml(t("logsCopyDetail")) + "</button>" +
          "</div>" +
        "</div>" +
        '<pre class="log-json-pre">' + highlightJson(d) + "</pre>" +
      "</div>" +
    "</div>"
  );
}

function renderLogsList() {
  const container = $("logsContainer");
  const foot = $("logsFoot");
  const items = state.logs.items || [];

  if (!items.length) {
    container.innerHTML =
      '<div class="empty-state">' +
        '<p class="empty-title">' + escapeHtml(t("logsEmptyTitle")) + "</p>" +
        '<p class="empty-desc">' + escapeHtml(t("logsEmptyDesc")) + "</p>" +
      "</div>";
    foot.classList.add("hidden");
    return;
  }

  const rowsHtml = items.map((rec) => {
    const expanded = state.logs.expandedIds.has(rec.id);
    const stCls = statusClassForLog(rec);
    const stText = rec.status > 0 ? String(rec.status) : "-";
    const dotCls = rec.level === "error" ? "log-dot error" : rec.level === "warn" ? "log-dot warn" : "log-dot";
    const catCls = "log-kind-cat cat-" + rec.category;
    const isFailover = Boolean(rec.detail?.failover);
    const cacheCls = rec.cacheState === "EDGE-HIT"
      ? "log-cache-txt edge"
      : rec.cacheState === "DO-HIT" || rec.cacheState === "COALESCED"
        ? "log-cache-txt do"
        : isFailover
          ? "log-cache-txt failover"
          : "log-cache-txt";
    const tagText = isFailover
      ? "FAILOVER×" + (rec.detail?.attemptsCount || 2)
      : (rec.cacheState || (rec.region ? rec.region.toUpperCase() : ""));
    const authBadge = formatLogAuthBadge(rec);
    const durText = rec.durationMs !== null && rec.durationMs !== undefined ? rec.durationMs + " ms" : "—";
    const callerShort = formatLogCallerShort(rec);
    const pathOrIp = rec.path && rec.path !== rec.summary ? rec.path : (rec.clientIp && rec.clientIp !== "unknown" ? rec.clientIp : "");
    const subText = [callerShort, pathOrIp].filter(Boolean).join(" · ");
    const displayAction = rec.category === "admin" && rec.action.startsWith("admin.")
      ? rec.action.slice(6)
      : rec.action;

    return (
      '<div class="log-entry' + (expanded ? " expanded" : "") + '" data-log-id="' + rec.id + '">' +
        '<button class="log-row-btn" type="button" data-toggle-log="' + rec.id + '" aria-expanded="' + (expanded ? "true" : "false") + '">' +
          '<span class="' + dotCls + '" aria-hidden="true"></span>' +
          '<span class="log-ts">' + escapeHtml(fmtLogTimeShort(rec.ts)) + "</span>" +
          '<span class="log-status ' + stCls + '">' + escapeHtml(stText) + "</span>" +
          '<span class="log-kind"><span class="' + catCls + '">' + escapeHtml(rec.category) + "</span> · " + escapeHtml(displayAction) + "</span>" +
          '<span class="log-summary-cell">' +
            '<span class="log-summary-main">' + escapeHtml(rec.summary || rec.path || rec.action) + "</span>" +
            (subText ? '<span class="log-summary-sub">' + escapeHtml(subText) + "</span>" : "") +
          "</span>" +
          '<span class="log-tags">' +
            (authBadge ? '<span class="log-auth-tag ' + authBadge.cls + '">' + escapeHtml(authBadge.text) + "</span>" : "") +
            (tagText ? '<span class="' + cacheCls + '">' + escapeHtml(tagText) + "</span>" : "") +
          "</span>" +
          '<span class="log-dur">' + escapeHtml(durText) + "</span>" +
          '<span class="log-chev" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></span>' +
        "</button>" +
        '<div class="log-tray"><div class="log-tray-inner">' +
          (expanded ? renderLogDetailHtml(rec) : "") +
        "</div></div>" +
      "</div>"
    );
  }).join("");

  container.innerHTML = '<div class="log-list-card">' + rowsHtml + "</div>";
  foot.classList.toggle("hidden", !state.logs.hasMore);

  container.querySelectorAll("[data-toggle-log]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.toggleLog);
      const entry = btn.closest(".log-entry");
      const trayInner = entry?.querySelector(".log-tray-inner");
      if (!entry || !trayInner) return;
      if (state.logs.expandedIds.has(id)) {
        state.logs.expandedIds.delete(id);
        entry.classList.remove("expanded");
        btn.setAttribute("aria-expanded", "false");
      } else {
        state.logs.expandedIds.add(id);
        const rec = state.logs.items.find((x) => x.id === id);
        if (rec && !trayInner.innerHTML) {
          trayInner.innerHTML = renderLogDetailHtml(rec);
          wireCopyLogButtons(trayInner);
        }
        entry.classList.add("expanded");
        btn.setAttribute("aria-expanded", "true");
      }
    });
  });
  wireCopyLogButtons(container);
}

function wireCopyLogButtons(root) {
  root.querySelectorAll("[data-copy-log]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = Number(btn.dataset.copyLog);
      const rec = state.logs.items.find((x) => x.id === id);
      if (!rec) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(rec, null, 2));
        btn.textContent = t("logsCopiedDetail");
        setTimeout(() => { btn.textContent = t("logsCopyDetail"); }, 1400);
      } catch {}
    });
  });
  root.querySelectorAll("[data-ban-key]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const key = btn.dataset.banKey;
      const hours = Number(btn.dataset.banHours || "24");
      btn.disabled = true;
      const res = await api("/_admin/bans", {
        method: "POST",
        body: JSON.stringify({
          clientKey: key,
          durationHours: hours,
          permanent: hours === 0,
          reason: "Banned from Event Logs",
        }),
      });
      if (res.ok && res.data?.ok) {
        btn.textContent = t("logBannedDone");
        if (res.data.overview) renderOverview(res.data.overview, { skipPolicyInputs: true });
        setStatus("logsStatsStatus", t("banAddedMsg", { key: res.data.ban?.clientKey || key }), "ok", 2800);
      } else {
        btn.disabled = false;
        setStatus("logsStatsStatus", res.data?.msg || t("banFailMsg"), "err", 3200);
      }
    });
  });
}

async function loadLogs({ append = false, silent = false } = {}) {
  if (state.logs.loading) return;
  state.logs.loading = true;
  if (!silent) {
    setStatus("logsStatsStatus", t("logsLoading"), "");
  }
  try {
    const qs = buildLogsQueryString(append ? state.logs.nextBeforeId : 0);
    const res = await api("/_admin/logs?" + qs, { method: "GET" });
    if (res.ok && res.data?.ok) {
      const incoming = Array.isArray(res.data.items) ? res.data.items : [];
      state.logs.items = append ? [...state.logs.items, ...incoming] : incoming;
      state.logs.hasMore = Boolean(res.data.hasMore);
      state.logs.nextBeforeId = res.data.nextBeforeId ?? null;
      state.logs.stats = res.data.stats || null;
      state.logs.backup = res.data.backup || null;
      state.logs.loaded = true;
      renderLogsStats();
      renderLogsList();
      renderR2BackupPanel();
    } else if (!silent) {
      setStatus("logsStatsStatus", res.data?.msg || t("loadFail"), "err", 3500);
    }
  } finally {
    state.logs.loading = false;
  }
}

function renderR2BackupPanel() {
  const b = state.logs.backup;
  const enabled = Boolean(b && b.enabled);
  const btn = $("logsR2Btn");
  const drawer = $("logsR2Drawer");
  if (!btn || !drawer) return;
  btn.classList.toggle("hidden", !enabled);
  if (!enabled) {
    state.logs.r2Open = false;
    drawer.classList.remove("open");
    return;
  }
  btn.classList.toggle("active", state.logs.r2Open);
  btn.textContent = t("logsR2Btn");
  drawer.classList.toggle("open", state.logs.r2Open);

  let summary = t("r2SummaryPrefix", { prefix: b.prefix || "hiro-manager/logs", pending: fmtNum(b.pendingRows || 0) });
  if (b.lastBackupAt) {
    summary += t("r2SummaryLast", {
      time: fmtLogTimeShort(b.lastBackupAt),
      reason: b.lastBackupReason || "archive",
      rows: fmtNum(b.lastBackupCount || 0),
    });
  }
  $("r2SummaryLine").textContent = summary;

  const errEl = $("r2ErrorLine");
  if (b.lastBackupError) {
    errEl.textContent = b.lastBackupError;
    errEl.classList.remove("hidden");
  } else {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }

  const listEl = $("r2ArchiveList");
  const objs = state.logs.r2Objects || [];
  if (!objs.length) {
    listEl.innerHTML = '<div class="field-help" style="margin:4px 0 0">' + escapeHtml(t("r2ArchivesEmpty")) + "</div>";
    return;
  }
  listEl.innerHTML = objs.map((o) => {
    const parts = [
      o.reason || "archive",
      o.count != null ? fmtNum(o.count) + " rows" : "",
      fmtBytes(o.size || 0),
      o.uploadedAt ? fmtLogTimeShort(o.uploadedAt) : "",
    ].filter(Boolean);
    const dlUrl = BASE_PATH + "/_admin/logs/backups/download?key=" + encodeURIComponent(o.key);
    return (
      '<div class="r2-row">' +
        '<div class="r2-row-main">' +
          '<span class="r2-file" title="' + escapeHtml(o.key) + '">' + escapeHtml(o.filename || o.key) + "</span>" +
          '<span class="r2-sub">' + escapeHtml(parts.join(" · ")) + "</span>" +
        "</div>" +
        '<a class="btn btn-xs r2-dl" href="' + dlUrl + '" download>' + escapeHtml(t("r2ArchiveDownload")) + "</a>" +
      "</div>"
    );
  }).join("");
}

async function loadR2Backups() {
  const res = await api("/_admin/logs/backups?limit=20", { method: "GET" });
  if (res.ok && res.data?.ok) {
    state.logs.backup = res.data.status || state.logs.backup;
    state.logs.r2Objects = Array.isArray(res.data.objects) ? res.data.objects : [];
    renderR2BackupPanel();
  }
}

function exportLogsJson() {
  const items = state.logs.items || [];
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), count: items.length, items }, null, 2)], {
    type: "application/json",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "hiro-manager-logs-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".json";
  a.click();
  URL.revokeObjectURL(a.href);
  setStatus("logsStatsStatus", t("logsExportedMsg", { n: items.length }), "ok", 2200);
  setTimeout(() => renderLogsStats(), 2300);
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
    tooltip.textContent = t("tooltipLine", {
      label: p.label,
      total: fmtNum(p.total),
      hits: fmtNum(hits),
      rate: p.hitRate.toFixed(1),
    });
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
      $("originCopyText").textContent = t("copiedOrigin");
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
    setStatus("loginStatus", t("loginVerifying"), "");
    const res = await api("/_admin/auth/login", {
      method: "POST",
      body: JSON.stringify({ password: $("adminPassword").value }),
    });
    if (res.ok) {
      $("adminPassword").value = "";
      setStatus("loginStatus", "", "");
      await loadOverviewDirect();
    } else {
      setStatus("loginStatus", res.data?.msg || t("loginFailed"), "err");
    }
  });

  $("logoutBtn").addEventListener("click", async () => {
    clearLogsLiveTimer();
    state.logs.live = false;
    state.logs.loaded = false;
    state.logs.items = [];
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
      successMsg: nextStrategy === "round-robin" ? t("stratSwitchedRR") : t("stratSwitchedFO"),
      failMsg: t("stratSwitchFail"),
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
      successMsg: t("healthResetAllOk"),
      failMsg: t("resetFail"),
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
      setStatus("poolStatus", t("impParsedOk"), "ok", 2200);
    } catch {
      setStatus("poolStatus", t("impInvalidJson"), "err", 3000);
    }
    e.target.value = "";
  });

  $("nativeLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatus("poolStatus", t("loginConnecting"), "");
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
        setStatus("poolStatus", t("loginNeed2fa"), "warn");
        return;
      }
      if (res.ok && res.data?.ok) {
        $("nativeLoginForm").reset();
        closeAllDrawers();
        if (res.data.overview) {
          state.confirmedOverview = cloneObj(res.data.overview);
          renderOverview(cloneObj(res.data.overview));
        }
        setStatus("poolStatus", t("loginAdded"), "ok", 3000);
        return;
      }
      setStatus("poolStatus", res.data?.msg || t("loginFailed"), "err", 4000);
    } finally {
      $("nativeLoginSubmit").disabled = false;
    }
  });

  $("relayBridgeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    setStatus("poolStatus", t("savingRelay"), "");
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
        setStatus("poolStatus", t("savedRelay") + r, "ok", 3000);
      } else {
        setStatus("poolStatus", res.data?.msg || t("saveFail"), "err", 4000);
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
      setStatus("poolStatus", t("impInvalidPair"), "err", 3500);
      return;
    }
    setStatus("poolStatus", t("importingCreds"), "");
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
        setStatus("poolStatus", t("importedAccount"), "ok", 3000);
      } else {
        setStatus("poolStatus", res.data?.msg || t("importFail"), "err", 4000);
      }
    } finally {
      $("nativeImportSubmit").disabled = false;
    }
  });

  $("capProfileDemo").addEventListener("click", () => {
    if (state.capProfile !== "demo") {
      state.capProfile = "demo";
      if (state.overview) renderOverview(state.overview, { skipPolicyInputs: true });
    }
  });
  $("capProfilePublic").addEventListener("click", () => {
    if (state.capProfile !== "public") {
      state.capProfile = "public";
      if (state.overview) renderOverview(state.overview, { skipPolicyInputs: true });
    }
  });
  $("capAes").addEventListener("change", () => saveOutputConfigOptimistic({ aes128cbc: $("capAes").checked }));
  $("capX86").addEventListener("change", () => saveOutputConfigOptimistic({ x86: $("capX86").checked }));
  $("capWebPlayback").addEventListener("change", () => saveOutputConfigOptimistic({ webPlayback: $("capWebPlayback").checked }));
  $("capLicense").addEventListener("change", () => saveOutputConfigOptimistic({ license: $("capLicense").checked }));
  $("capMvFairPlay").addEventListener("change", () => saveOutputConfigOptimistic({ mvFairPlayKey: $("capMvFairPlay").checked }));
  $("capClassic").addEventListener("change", () => saveOutputConfigOptimistic({ classic: $("capClassic").checked }));
  $("defFmtX86").addEventListener("click", () => {
    const cur = state.capProfile === "public" ? state.overview?.publicOutput : state.overview?.output;
    if (cur?.defaultKeyFormat !== "x86") saveOutputConfigOptimistic({ defaultKeyFormat: "x86" });
  });
  $("defFmtAes").addEventListener("click", () => {
    const cur = state.capProfile === "public" ? state.overview?.publicOutput : state.overview?.output;
    if (cur?.defaultKeyFormat !== "aes128cbc") saveOutputConfigOptimistic({ defaultKeyFormat: "aes128cbc" });
  });

  $("tgUsersRefreshBtn").addEventListener("click", () => loadTgUsers());
  $("tgWebhookRefreshBtn").addEventListener("click", () => loadTgWebhook());
  $("tgWebhookSetBtn").addEventListener("click", async () => {
    const url = $("tgWebhookUrl").value.trim();
    if (!url) return;
    $("tgWebhookSetBtn").disabled = true;
    setStatus("tgWebhookStatus", t("loading"), "");
    try {
      const res = await api("/_admin/tg/webhook/set", {
        method: "POST",
        body: JSON.stringify({ url }),
      });
      if (res.ok && res.data?.ok) {
        state.tg.webhookInfo = res.data.webhookInfo || null;
        renderTgWebhook();
        setStatus("tgWebhookStatus", t("tgWebhookSaved"), "ok", 2800);
      } else {
        setStatus("tgWebhookStatus", res.data?.msg || t("saveFail"), "err", 4000);
      }
    } finally {
      $("tgWebhookSetBtn").disabled = false;
    }
  });
  $("tgWebhookDeleteBtn").addEventListener("click", async () => {
    $("tgWebhookDeleteBtn").disabled = true;
    try {
      const res = await api("/_admin/tg/webhook/delete", { method: "POST", body: "{}" });
      if (res.ok && res.data?.ok) {
        state.tg.webhookInfo = {};
        renderTgWebhook();
        setStatus("tgWebhookStatus", t("tgWebhookRemoved"), "ok", 2800);
      } else {
        setStatus("tgWebhookStatus", res.data?.msg || t("saveFail"), "err", 4000);
      }
    } finally {
      $("tgWebhookDeleteBtn").disabled = false;
    }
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
      $("probeCopyBtn").textContent = t("probeCopied");
      setTimeout(() => { $("probeCopyBtn").textContent = t("probeCopy"); }, 1400);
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
      successMsg: (d) => t("purgeOk", { deleted: d?.deletedEntries ?? 0, epoch: d?.cacheEpoch }),
      failMsg: t("purgeFail"),
    });
  });

  const revokeBtn = $("revokeDemoBtn");
  let revokeTimer = null;
  function armRevoke(armed) {
    clearTimeout(revokeTimer);
    revokeTimer = armed ? setTimeout(() => armRevoke(false), 3200) : null;
    revokeBtn.dataset.i18n = armed ? "confirmRevokeDemo" : "revokeDemo";
    revokeBtn.textContent = t(revokeBtn.dataset.i18n);
    revokeBtn.classList.toggle("btn-danger-tonal", !armed);
    revokeBtn.classList.toggle("btn-danger-confirm", armed);
  }
  revokeBtn.addEventListener("click", async () => {
    if (!revokeTimer) return armRevoke(true);
    armRevoke(false);
    revokeBtn.disabled = true;
    const res = await api("/_admin/demo-sessions/revoke", { method: "POST", body: "{}" });
    revokeBtn.disabled = false;
    if (res.ok && res.data?.ok) {
      renderOverview(res.data.overview, { skipPolicyInputs: true });
      setStatus("policyStatus", t("revokedDemo"), "ok", 2600);
    } else {
      setStatus("policyStatus", res.data?.msg || t("revokeDemoFail"), "err", 4000);
    }
  });

  $("policyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const parseOptPos = (elId) => {
      const v = $(elId).value.trim();
      if (!v) return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
    };
    const payload = {
      allowedOrigins: $("cfgOrigins").value.trim(),
      enforceOrigin: $("cfgEnforceOrigin").checked,
      demoSessionRequired: $("cfgDemoSessionRequired").checked,
      demoDpopRequired: $("cfgDemoDpopRequired").checked,
      demoUnverifiedIpPerDay: Math.max(0, Math.floor(Number($("cfgDemoUnverifiedMiss").value) || 0)),
      demoUnverifiedIpTotalPerDay: Math.max(0, Math.floor(Number($("cfgDemoUnverifiedTotal").value) || 0)),
      ipEdgeQps: Number($("cfgIpEdgeQps").value) || 20,
      ipOriginQps: Number($("cfgIpOriginQps").value) || 10,
      ipPerMinute: Number($("cfgIpMin").value) || 120,
      ipPerDay: Number($("cfgIpDay").value) || 500,
      ipTotalPerDay: Number($("cfgIpTotalDay").value) || 2500,
      ipConcurrency: Number($("cfgIpConc").value) || 6,
      globalConcurrency: parseOptPos("cfgGlobalConc"),
      globalPerMinute: parseOptPos("cfgGlobalMin"),
      publicApiHosts: $("cfgPublicHosts").value.trim(),
      publicApiBaseUrl: $("cfgPublicBaseUrl").value.trim(),
      tgBotUsername: $("cfgTgBotUser").value.trim(),
      publicUserEdgeQps: Number($("cfgPubEdgeQps").value) || 20,
      publicUserOriginQps: Number($("cfgPubOriginQps").value) || 10,
      publicUserPerMinute: Number($("cfgPubMin").value) || 120,
      publicUserPerDay: Number($("cfgPubDay").value) || 2000,
      publicUserTotalPerDay: Number($("cfgPubTotalDay").value) || 10000,
      publicUserLicensePerDay: Number($("cfgPubLicDay").value) || 300,
      publicUserConcurrency: Number($("cfgPubConc").value) || 8,
      publicInvalidKeyQps: Number($("cfgPubInvalidQps").value) || 5,
      publicSponsorMultiplier: Number($("cfgPubMult").value) || 3,
      publicSponsorRateMultiplier: Number($("cfgPubRateMult").value) || 2,
      publicMaxAccountsPerUser: Number($("cfgPubMaxAcc").value) || 3,
    };
    // Keep inherited values nullable when saving unrelated settings.
    for (const key of ["demoSessionRequired", "demoDpopRequired", "demoUnverifiedIpPerDay", "demoUnverifiedIpTotalPerDay"]) {
      if (payload[key] === state.overview?.access?.[key]) delete payload[key];
    }
    optimisticMutate({
      statusId: "policyStatus",
      apply(ov) {
        ov.access = {
          ...ov.access,
          demoSessionRequired: payload.demoSessionRequired ?? ov.access?.demoSessionRequired,
          demoDpopRequired: payload.demoDpopRequired ?? ov.access?.demoDpopRequired,
          demoUnverifiedIpPerDay: payload.demoUnverifiedIpPerDay ?? ov.access?.demoUnverifiedIpPerDay,
          demoUnverifiedIpTotalPerDay: payload.demoUnverifiedIpTotalPerDay ?? ov.access?.demoUnverifiedIpTotalPerDay,
          allowedOrigins: payload.allowedOrigins,
          enforceOrigin: payload.enforceOrigin,
          publicApiHosts: payload.publicApiHosts,
          publicApiBaseUrl: payload.publicApiBaseUrl,
          tgBotUsername: payload.tgBotUsername,
        };
        ov.overrides = { ...ov.overrides, ...payload };
        const autoConc = ov.limits?.autoGlobalConcurrency ?? 8;
        const autoRpm = ov.limits?.autoGlobalPerMinute ?? 300;
        ov.limits = {
          ...ov.limits,
          ipEdgeQps: payload.ipEdgeQps,
          ipOriginQps: payload.ipOriginQps,
          ipPerMinute: payload.ipPerMinute,
          ipPerDay: payload.ipPerDay,
          ipTotalPerDay: payload.ipTotalPerDay,
          ipConcurrency: payload.ipConcurrency,
          globalConcurrency: payload.globalConcurrency ?? autoConc,
          globalPerMinute: payload.globalPerMinute ?? autoRpm,
          globalConcurrencyMode: payload.globalConcurrency !== null ? "manual" : "auto",
          globalPerMinuteMode: payload.globalPerMinute !== null ? "manual" : "auto",
        };
        ov.publicLimits = {
          userEdgeQps: payload.publicUserEdgeQps,
          userOriginQps: payload.publicUserOriginQps,
          userPerMinute: payload.publicUserPerMinute,
          userPerDay: payload.publicUserPerDay,
          userTotalPerDay: payload.publicUserTotalPerDay,
          userLicensePerDay: payload.publicUserLicensePerDay,
          userConcurrency: payload.publicUserConcurrency,
          invalidKeyQps: payload.publicInvalidKeyQps,
          sponsorMultiplier: payload.publicSponsorMultiplier,
          sponsorRateMultiplier: payload.publicSponsorRateMultiplier,
          maxAccountsPerUser: payload.publicMaxAccountsPerUser,
        };
      },
      request: () => api("/_admin/config", { method: "PUT", body: JSON.stringify(payload) }),
      successMsg: t("policySaved"),
      failMsg: t("saveFail"),
    });
  });

  // Logs tab events
  document.querySelectorAll("#logCatPills .range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.logs.category = btn.dataset.lcat || "";
      document.querySelectorAll("#logCatPills .range-btn").forEach((b) => b.classList.toggle("active", (b.dataset.lcat || "") === state.logs.category));
      loadLogs();
    });
  });
  document.querySelectorAll("#logLevelPills .range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.logs.level = btn.dataset.llevel || "";
      document.querySelectorAll("#logLevelPills .range-btn").forEach((b) => b.classList.toggle("active", (b.dataset.llevel || "") === state.logs.level));
      loadLogs();
    });
  });
  document.querySelectorAll("#logHoursPills .range-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.logs.hours = Number(btn.dataset.lhours) || 144;
      document.querySelectorAll("#logHoursPills .range-btn").forEach((b) => b.classList.toggle("active", Number(b.dataset.lhours) === state.logs.hours));
      loadLogs();
    });
  });
  $("logSearchInput").addEventListener("input", () => {
    clearTimeout(state.logs.searchTimer);
    state.logs.searchTimer = setTimeout(() => {
      state.logs.q = $("logSearchInput").value.trim();
      loadLogs();
    }, 260);
  });
  $("logSearchInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      clearTimeout(state.logs.searchTimer);
      state.logs.q = $("logSearchInput").value.trim();
      loadLogs();
    }
  });
  $("logCacheFilter").addEventListener("change", () => {
    state.logs.cache = $("logCacheFilter").value;
    loadLogs();
  });
  $("logStatusFilter").addEventListener("change", () => {
    state.logs.status = $("logStatusFilter").value;
    loadLogs();
  });
  $("logSourceFilter").addEventListener("change", () => {
    state.logs.source = $("logSourceFilter").value;
    loadLogs();
  });
  $("logsRefreshBtn").addEventListener("click", () => loadLogs());
  $("logsMoreBtn").addEventListener("click", () => loadLogs({ append: true }));
  $("logsExportBtn").addEventListener("click", exportLogsJson);
  $("logsR2Btn").addEventListener("click", () => {
    state.logs.r2Open = !state.logs.r2Open;
    renderR2BackupPanel();
    if (state.logs.r2Open) loadR2Backups();
  });
  $("r2CloseBtn").addEventListener("click", () => {
    state.logs.r2Open = false;
    renderR2BackupPanel();
  });
  $("r2RunNowBtn").addEventListener("click", async () => {
    const btn = $("r2RunNowBtn");
    btn.disabled = true;
    setStatus("r2ActionStatus", t("r2BackingUp"), "");
    try {
      const res = await api("/_admin/logs/backup", { method: "POST", body: "{}" });
      if (res.ok && res.data?.ok) {
        if (res.data.status) state.logs.backup = res.data.status;
        setStatus(
          "r2ActionStatus",
          res.data.skipped
            ? t("r2DoneSkipped")
            : t("r2DoneOk", { rows: fmtNum(res.data.totalRows || 0), bytes: fmtBytes(res.data.totalBytes || 0) }),
          "ok",
          3200,
        );
        await Promise.all([loadR2Backups(), loadLogs({ silent: true })]);
      } else {
        if (res.data?.status) state.logs.backup = res.data.status;
        renderR2BackupPanel();
        setStatus("r2ActionStatus", res.data?.error || res.data?.msg || t("r2DoneFail"), "err", 4000);
      }
    } finally {
      btn.disabled = false;
    }
  });
  $("banAddForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const keyInput = $("banKeyInput");
    const durSel = $("banDurationSelect");
    const reasonInput = $("banReasonInput");
    const btn = $("banAddBtn");
    const key = (keyInput?.value || "").trim();
    if (!key) return;
    const hours = Number(durSel?.value || "24");
    const reason = (reasonInput?.value || "").trim();
    btn.disabled = true;
    try {
      const res = await api("/_admin/bans", {
        method: "POST",
        body: JSON.stringify({
          clientKey: key,
          durationHours: hours,
          permanent: hours === 0,
          reason,
        }),
      });
      if (res.ok && res.data?.ok) {
        keyInput.value = "";
        if (reasonInput) reasonInput.value = "";
        if (res.data.overview) renderOverview(res.data.overview, { skipPolicyInputs: true });
        else renderBans(res.data.bans || []);
        setStatus("banStatus", t("banAddedMsg", { key: res.data.ban?.clientKey || key }), "ok", 2800);
      } else {
        setStatus("banStatus", res.data?.msg || t("banFailMsg"), "err", 3500);
      }
    } finally {
      btn.disabled = false;
    }
  });

  $("logsLiveBtn").addEventListener("click", () => {
    state.logs.live = !state.logs.live;
    updateLogsLiveButton();
    if (state.logs.live) {
      loadLogs({ silent: true });
      scheduleLogsLive();
    } else {
      clearLogsLiveTimer();
    }
  });
  $("logsClearBtn").addEventListener("click", async () => {
    const btn = $("logsClearBtn");
    if (!state.logs.confirmClearArmed) {
      state.logs.confirmClearArmed = true;
      btn.textContent = t("logsClearConfirm");
      btn.classList.remove("btn-danger-tonal");
      btn.classList.add("btn-danger-confirm");
      state.logs.confirmClearTimer = setTimeout(resetLogsClearConfirm, 3200);
      return;
    }
    resetLogsClearConfirm();
    const res = await api("/_admin/logs/clear", { method: "POST", body: "{}" });
    if (res.ok && res.data?.ok) {
      state.logs.expandedIds.clear();
      await loadLogs({ silent: true });
      setStatus("logsStatsStatus", t("logsClearedMsg", { n: res.data.deleted ?? 0 }), "ok", 2500);
      setTimeout(() => renderLogsStats(), 2600);
    } else {
      setStatus("logsStatsStatus", res.data?.msg || t("purgeFail"), "err", 3500);
    }
  });
}

async function boot() {
  initLang();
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
