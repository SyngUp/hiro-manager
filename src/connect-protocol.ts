import { computeEffectiveUserLimits } from "./tg-store.ts";
import type {
  AccessProfile,
  EdgeMeta,
  PublicRateLimitsConfig,
  RateLimitsConfig,
  StatusLimits,
  TgUserTier,
} from "./types.ts";

export const CONNECT_TICKET_PREFIX = "ctk_";
export const CONNECT_TICKET_TTL_MS = 5 * 60 * 1000;
export const CONNECT_TICKET_MAX_PER_USER = 5;
export const CONNECT_TICKET_MAX_GLOBAL = 2_000;

const CONNECT_TICKET_RE = /^ctk_[A-Za-z0-9_-]{24,96}$/;

export function isValidConnectTicketFormat(ticket: string): boolean {
  return CONNECT_TICKET_RE.test(String(ticket || "").trim());
}

export function generateConnectTicket(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64url = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return `${CONNECT_TICKET_PREFIX}${b64url}`;
}

export function computeStatusLimitsFromConfig(
  accessProfile: AccessProfile,
  tier: TgUserTier | "" | undefined,
  limits: Pick<RateLimitsConfig, "ipEdgeQps" | "ipOriginQps" | "ipPerMinute" | "ipConcurrency" | "globalConcurrency">,
  publicLimits: PublicRateLimitsConfig,
): StatusLimits {
  const globalConc = Math.max(1, limits.globalConcurrency);
  if (accessProfile === "public") {
    const resolvedTier: TgUserTier =
      tier === "unlimited" ? "unlimited" : tier === "sponsor" ? "sponsor" : "user";
    const eff = computeEffectiveUserLimits(resolvedTier, publicLimits, globalConc);
    if (eff.unlimited) {
      return {
        maxConcurrency: eff.concurrency,
        tier: "unlimited",
      };
    }
    const maxRps = Math.max(1, Math.min(eff.edgeQps, eff.originQps));
    return {
      maxConcurrency: eff.concurrency,
      maxRequestsPerSecond: maxRps,
      maxRequestsPerMinute: Math.max(1, eff.perMinute),
      edgeRequestsPerSecond: Math.max(1, eff.edgeQps),
      tier: resolvedTier,
    };
  }

  const demoConc = Math.max(1, Math.min(globalConc, limits.ipConcurrency));
  const demoEdgeQps = Math.max(1, limits.ipEdgeQps);
  const demoOriginQps = Math.max(1, limits.ipOriginQps);
  return {
    maxConcurrency: demoConc,
    maxRequestsPerSecond: Math.max(1, Math.min(demoEdgeQps, demoOriginQps)),
    maxRequestsPerMinute: Math.max(1, limits.ipPerMinute),
    edgeRequestsPerSecond: demoEdgeQps,
    tier: "demo",
  };
}

export function computeStatusLimitsFromEdgeMeta(
  accessProfile: AccessProfile,
  tier: TgUserTier | "" | undefined,
  edgeMeta: EdgeMeta | null,
): StatusLimits | null {
  if (!edgeMeta?.limits || !edgeMeta.publicLimits) return null;
  const globalConc = Math.max(1, edgeMeta.limits.globalConcurrency || 8);
  if (accessProfile === "public") {
    const resolvedTier: TgUserTier =
      tier === "unlimited" ? "unlimited" : tier === "sponsor" ? "sponsor" : "user";
    const baseUserConc = Math.max(1, edgeMeta.publicLimits.userConcurrency || 8);
    const rateMult =
      resolvedTier === "sponsor" ? Math.max(1, edgeMeta.publicLimits.sponsorRateMultiplier || 2) : 1;
    const conc =
      resolvedTier === "unlimited"
        ? globalConc
        : resolvedTier === "sponsor"
          ? Math.max(
              1,
              Math.min(
                globalConc,
                Math.min(baseUserConc * rateMult, Math.max(baseUserConc, Math.floor(globalConc * 0.5))),
              ),
            )
          : Math.max(1, Math.min(globalConc, baseUserConc));

    if (resolvedTier === "unlimited") {
      return {
        maxConcurrency: conc,
        tier: "unlimited",
      };
    }
    const edgeQps = Math.max(1, (edgeMeta.publicLimits.userEdgeQps || 20) * rateMult);
    const originQps = Math.max(1, (edgeMeta.publicLimits.userOriginQps || 10) * rateMult);
    const perMinute = Math.max(1, (edgeMeta.publicLimits.userPerMinute || 120) * rateMult);
    return {
      maxConcurrency: conc,
      maxRequestsPerSecond: Math.max(1, Math.min(edgeQps, originQps)),
      maxRequestsPerMinute: perMinute,
      edgeRequestsPerSecond: edgeQps,
      tier: resolvedTier,
    };
  }

  const demoConc = Math.max(1, Math.min(globalConc, edgeMeta.limits.ipConcurrency || 6));
  const demoEdgeQps = Math.max(1, edgeMeta.limits.ipEdgeQps || 20);
  const demoOriginQps = Math.max(1, edgeMeta.limits.ipOriginQps || 10);
  const demoPerMin = Math.max(1, edgeMeta.limits.ipPerMinute || 120);
  return {
    maxConcurrency: demoConc,
    maxRequestsPerSecond: Math.max(1, Math.min(demoEdgeQps, demoOriginQps)),
    maxRequestsPerMinute: demoPerMin,
    edgeRequestsPerSecond: demoEdgeQps,
    tier: "demo",
  };
}

export function injectStatusLimits(bodyText: string, limits: StatusLimits | null): string {
  if (!limits || !bodyText) return bodyText;
  let envelope: Record<string, unknown>;
  try {
    envelope = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return bodyText;
  }
  if (!envelope || typeof envelope !== "object" || envelope.code !== 0 || !envelope.data || typeof envelope.data !== "object") {
    return bodyText;
  }
  const data = envelope.data as Record<string, unknown>;
  return JSON.stringify({
    ...envelope,
    data: {
      ...data,
      limits,
    },
  });
}

export function stripStatusLimits(bodyText: string): string {
  if (!bodyText) return bodyText;
  let envelope: Record<string, unknown>;
  try {
    envelope = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return bodyText;
  }
  if (!envelope || typeof envelope !== "object" || envelope.code !== 0 || !envelope.data || typeof envelope.data !== "object") {
    return bodyText;
  }
  const data = envelope.data as Record<string, unknown>;
  if (!("limits" in data)) return bodyText;
  const { limits: _ignored, ...rest } = data;
  return JSON.stringify({
    ...envelope,
    data: rest,
  });
}

export function buildAmdlConnectDeepLink(serverOrigin: string, ticket: string): string {
  const cleanServer = String(serverOrigin || "").trim().replace(/\/+$/, "");
  const cleanTicket = String(ticket || "").trim();
  return `amdl://wrapper/connect?server=${encodeURIComponent(cleanServer)}&ticket=${encodeURIComponent(cleanTicket)}`;
}

export function buildWebDemoConnectUrl(demoOrigin: string, serverOrigin: string, ticket: string): string {
  const cleanDemo = String(demoOrigin || "").trim().replace(/\/+$/, "");
  const cleanServer = String(serverOrigin || "").trim().replace(/\/+$/, "");
  const cleanTicket = String(ticket || "").trim();
  return `${cleanDemo}/#wrapper-connect?server=${encodeURIComponent(cleanServer)}&ticket=${encodeURIComponent(cleanTicket)}`;
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildConnectBridgeResponse(
  request: Request,
  url: URL,
  opts: {
    ticket: string;
    tgBotUsername: string;
    downloadUrl?: string;
  },
): Response {
  const method = request.method.toUpperCase();
  const ticket = String(opts.ticket || "").trim();
  const validTicket = isValidConnectTicketFormat(ticket);
  const serverOrigin = url.origin;
  const host = url.host;
  const botUser = String(opts.tgBotUsername || "").trim().replace(/^@+/, "");
  const botUrl = botUser ? `https://t.me/${botUser}` : "";
  const downloadUrl =
    String(opts.downloadUrl || "").trim() ||
    "https://github.com/AMDL-Web/apple-music-downloader/releases/latest";
  const deepLink = validTicket ? buildAmdlConnectDeepLink(serverOrigin, ticket) : "";
  const autoLaunch = validTicket && url.searchParams.get("manual") !== "1";

  const headers: Record<string, string> = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
  };

  if (!validTicket) {
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Connect AMDL — Invalid Link</title>
<link rel="icon" type="image/png" href="/icon.png" />
<link rel="icon" href="/favicon.ico" />
<style>
  :root { color-scheme: light dark; --bg: #f6f8fc; --fg: #181a1f; --muted: #5f6573; --card: #ffffff; --accent: #0b57d0; --border: rgba(15,23,42,.1); }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0f131a; --fg: #e8ebf2; --muted: #939cad; --card: #171d27; --accent: #8ab4f8; --border: rgba(255,255,255,.1); }
  }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--fg); line-height: 1.6; }
  main { max-width: 480px; margin: 14vh auto 0; padding: 28px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; }
  .brand { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
  .brand img { width: 32px; height: 32px; border-radius: 8px; }
  h1 { font-size: 20px; font-weight: 650; margin: 0; }
  p { margin: 0 0 16px; color: var(--muted); font-size: 14px; }
  a.btn { display: inline-block; padding: 10px 18px; border-radius: 999px; background: var(--accent); color: #fff; text-decoration: none; font-weight: 600; font-size: 14px; }
  @media (prefers-color-scheme: dark) { a.btn { color: #062e6f; } }
</style>
</head>
<body>
  <main>
    <div class="brand"><img src="/icon.png" alt="AMDL" width="32" height="32" /><h1>Invalid Connect Link</h1></div>
    <p>This AMDL connect link is malformed or incomplete. Request a fresh one-time link from Telegram using <code>/mykey</code>.</p>
    ${botUrl ? `<a class="btn" href="${escapeHtml(botUrl)}" target="_blank" rel="noopener noreferrer">Open @${escapeHtml(botUser)}</a>` : ""}
  </main>
</body>
</html>`;
    return new Response(method === "HEAD" ? null : html, { status: 400, headers });
  }

  const deepLinkJson = JSON.stringify(deepLink);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Open in AMDL — ${escapeHtml(host)}</title>
<link rel="icon" type="image/png" href="/icon.png" />
<link rel="icon" href="/favicon.ico" />
<style>
  :root { color-scheme: light dark; --bg: #f6f8fc; --fg: #181a1f; --muted: #5f6573; --card: #ffffff; --code-bg: #eef2f8; --accent: #0b57d0; --border: rgba(15,23,42,.1); }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0f131a; --fg: #e8ebf2; --muted: #939cad; --card: #171d27; --code-bg: #1e2634; --accent: #8ab4f8; --border: rgba(255,255,255,.1); }
  }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--fg); line-height: 1.6; padding: 0 16px; }
  main { max-width: 480px; margin: 12vh auto 0; padding: 28px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; }
  .brand { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
  .brand img { width: 34px; height: 34px; border-radius: 9px; flex: none; }
  h1 { font-size: 20px; font-weight: 650; margin: 0; letter-spacing: -0.01em; }
  p { margin: 0 0 14px; font-size: 14px; color: var(--muted); }
  .host { display: inline-block; padding: 3px 9px; border-radius: 8px; background: var(--code-bg); color: var(--fg); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin: 20px 0 16px; }
  .btn { display: inline-flex; align-items: center; justify-content: center; padding: 10px 18px; border-radius: 999px; font-weight: 600; font-size: 14px; text-decoration: none; border: 1px solid transparent; }
  .btn-primary { background: var(--accent); color: #fff; }
  @media (prefers-color-scheme: dark) { .btn-primary { color: #062e6f; } }
  .btn-secondary { background: transparent; color: var(--fg); border-color: var(--border); }
  .note { font-size: 12.5px; color: var(--muted); border-top: 1px solid var(--border); padding-top: 14px; margin-top: 16px; margin-bottom: 0; }
  .note a { color: var(--accent); text-decoration: none; }
</style>
</head>
<body>
  <main>
    <div class="brand">
      <img src="/icon.png" alt="AMDL" width="34" height="34" />
      <h1>Connect AMDL Desktop</h1>
    </div>
    <p>Opening AMDL to configure remote wrapper <span class="host">${escapeHtml(host)}</span>. AMDL will ask you to confirm before saving.</p>
    <div class="actions">
      <a class="btn btn-primary" id="open-amdl" href="${escapeHtml(deepLink)}">Open in AMDL</a>
      <a class="btn btn-secondary" href="${escapeHtml(downloadUrl)}" target="_blank" rel="noopener noreferrer">Download AMDL</a>
    </div>
    <p class="note">
      Requires AMDL Desktop 2.7.3+. This one-time connect link expires in 5 minutes and is only redeemed after you confirm inside AMDL.${
        botUrl
          ? ` Need a fresh link or manual key? Return to <a href="${escapeHtml(botUrl)}" target="_blank" rel="noopener noreferrer">@${escapeHtml(botUser)}</a> and send <code>/mykey</code>.`
          : ""
      }
    </p>
  </main>
  ${
    autoLaunch
      ? `<script>
(function(){
  var target = ${deepLinkJson};
  try { window.location.href = target; } catch (_) {}
})();
</script>`
      : ""
  }
</body>
</html>`;

  return new Response(method === "HEAD" ? null : html, { status: 200, headers });
}
