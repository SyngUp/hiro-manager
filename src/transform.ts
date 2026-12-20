import { parseTemplate } from "amcore-hiro-ts/fairplay";

export interface CompactedKeyResult {
  status: number;
  bodyText: string;
  format: "" | "aes128cbc";
}

/**
 * Strictly normalizes any upstream `/key` response (white-box template or
 * compact aes128cbc) into the canonical ~115B verified `aes128cbc` envelope.
 * Fails closed with 502 if verification fails.
 */
export function compactKeyResponse(status: number, bodyText: string): CompactedKeyResult {
  if (status !== 200) {
    return { status, bodyText, format: "" };
  }
  let envelope: Record<string, unknown>;
  try {
    envelope = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return {
      status: 502,
      bodyText: JSON.stringify({ code: 502, msg: "Upstream wrapper returned invalid JSON for /key" }),
      format: "",
    };
  }
  if (!envelope || typeof envelope !== "object") {
    return {
      status: 502,
      bodyText: JSON.stringify({ code: 502, msg: "Upstream wrapper returned invalid /key payload" }),
      format: "",
    };
  }
  if (envelope.code !== 0) {
    return { status, bodyText, format: "" };
  }
  if (!envelope.data || typeof envelope.data !== "object") {
    return {
      status: 502,
      bodyText: JSON.stringify({ code: 502, msg: "Upstream wrapper /key response missing data" }),
      format: "",
    };
  }
  try {
    const parsed = parseTemplate(envelope.data as Record<string, unknown>);
    const compact = {
      code: 0,
      msg: typeof envelope.msg === "string" && envelope.msg ? envelope.msg : "SUCCESS",
      data: parsed.toCompactPayload(),
    };
    return { status: 200, bodyText: JSON.stringify(compact), format: "aes128cbc" };
  } catch {
    return {
      status: 502,
      bodyText: JSON.stringify({
        code: 502,
        msg: "Failed to extract verified AES-128-CBC key from upstream template",
      }),
      format: "",
    };
  }
}
