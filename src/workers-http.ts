import {
  assertGsaRedirectTarget,
  isAppleGsaHost,
  Tls13Stream,
  type ByteStream,
  type HttpClient,
  type HttpRequest,
  type HttpResponse,
  type TlsConnectOptions,
} from "amcore-hiro-ts/net";

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const CRLF = new Uint8Array([13, 10]);
const CRLF_CRLF = new Uint8Array([13, 10, 13, 10]);

export interface TcpSocketLike {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): void;
}

export type TcpConnectFn = (address: { hostname: string; port: number }) => Promise<TcpSocketLike>;
export type TlsConnectFn = (
  raw: ByteStream,
  hostname: string,
  opts?: TlsConnectOptions,
) => Promise<ByteStream>;

export interface WorkersHttpClientOptions {
  fetchImpl?: typeof globalThis.fetch;
  tcpConnect?: TcpConnectFn;
  tlsConnect?: TlsConnectFn;
}

function collectFetchHeaders(headers: Headers): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const withSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withSetCookie.getSetCookie === "function") {
    const cookies = withSetCookie.getSetCookie();
    if (cookies.length > 0) out.set("set-cookie", cookies);
  }
  headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k === "set-cookie" && out.has("set-cookie")) return;
    const list = out.get(k);
    if (list) list.push(value);
    else out.set(k, [value]);
  });
  return out;
}

function findBytes(haystack: Uint8Array, needle: Uint8Array, start = 0): number {
  outer: for (let i = start; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function decompressBody(encoding: string | undefined, data: Uint8Array): Promise<Uint8Array> {
  const enc = String(encoding || "").trim().toLowerCase();
  if (!enc || enc === "identity" || data.byteLength === 0) return data;
  if (enc !== "gzip" && enc !== "deflate") return data;
  if (typeof DecompressionStream !== "function") return data;

  const ds = new DecompressionStream(enc);
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const writePromise = (async () => {
    await writer.write(data as unknown as BufferSource);
    await writer.close();
  })();

  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) chunks.push(value);
  }
  await writePromise;
  return concatBytes(chunks);
}

function socketToByteStream(socket: TcpSocketLike): ByteStream {
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  return {
    async read(): Promise<Uint8Array | null> {
      const { done, value } = await reader.read();
      if (done || !value) return null;
      return value instanceof Uint8Array ? value : new Uint8Array(value);
    },
    async write(chunk: Uint8Array): Promise<void> {
      await writer.write(chunk);
    },
    close(): void {
      try { reader.releaseLock(); } catch {}
      try { writer.releaseLock(); } catch {}
      try { socket.close(); } catch {}
    },
  };
}

class StreamReader {
  private readonly stream: ByteStream;
  private buf: Uint8Array = new Uint8Array(0);
  private eof = false;

  constructor(stream: ByteStream) {
    this.stream = stream;
  }

  async ensure(minBytes: number): Promise<boolean> {
    while (this.buf.byteLength < minBytes && !this.eof) {
      const chunk = await this.stream.read();
      if (!chunk || chunk.byteLength === 0) {
        this.eof = true;
        break;
      }
      this.buf = this.buf.byteLength === 0 ? chunk : concatBytes([this.buf, chunk]);
    }
    return this.buf.byteLength >= minBytes;
  }

  async readUntil(delimiter: Uint8Array): Promise<Uint8Array> {
    for (;;) {
      const idx = findBytes(this.buf, delimiter);
      if (idx !== -1) {
        const head = this.buf.subarray(0, idx);
        this.buf = this.buf.subarray(idx + delimiter.length);
        return head;
      }
      const chunk = await this.stream.read();
      if (!chunk || chunk.byteLength === 0) {
        this.eof = true;
        throw new Error("Unexpected EOF while reading HTTP headers");
      }
      this.buf = this.buf.byteLength === 0 ? chunk : concatBytes([this.buf, chunk]);
    }
  }

  async readExact(n: number): Promise<Uint8Array> {
    if (n <= 0) return new Uint8Array(0);
    const ok = await this.ensure(n);
    if (!ok) throw new Error(`Unexpected EOF: wanted ${n} bytes, got ${this.buf.byteLength}`);
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }

  async readChunked(): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    for (;;) {
      const lineBytes = await this.readUntil(CRLF);
      const sizeHex = (TEXT_DECODER.decode(lineBytes).split(";")[0] ?? "").trim();
      const size = Number.parseInt(sizeHex, 16);
      if (!Number.isFinite(size) || size < 0) {
        throw new Error(`Invalid HTTP chunk size: ${sizeHex}`);
      }
      if (size === 0) {
        if (await this.ensure(2)) {
          if (this.buf[0] === 13 && this.buf[1] === 10) {
            this.buf = this.buf.subarray(2);
          } else {
            await this.readUntil(CRLF_CRLF).catch(() => {});
          }
        }
        break;
      }
      chunks.push(await this.readExact(size));
      await this.readExact(2);
    }
    return concatBytes(chunks);
  }

  async readToEnd(): Promise<Uint8Array> {
    const chunks: Uint8Array[] = this.buf.byteLength > 0 ? [this.buf] : [];
    this.buf = new Uint8Array(0);
    while (!this.eof) {
      const chunk = await this.stream.read();
      if (!chunk || chunk.byteLength === 0) {
        this.eof = true;
        break;
      }
      chunks.push(chunk);
    }
    return concatBytes(chunks);
  }
}

async function defaultTcpConnect({ hostname, port }: { hostname: string; port: number }): Promise<TcpSocketLike> {
  // Literal specifier lets wrangler/esbuild mark cloudflare:sockets external
  // while keeping Node unit tests cleanly runnable when not invoking GSA.
  const mod = (await import("cloudflare:sockets")) as {
    connect(addr: { hostname: string; port: number }): TcpSocketLike;
  };
  return mod.connect({ hostname, port });
}

export class WorkersHttpClient implements HttpClient {
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly tcpConnect: TcpConnectFn;
  private readonly tlsConnect: TlsConnectFn;

  constructor(options: WorkersHttpClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.tcpConnect = options.tcpConnect ?? defaultTcpConnect;
    this.tlsConnect =
      options.tlsConnect ??
      ((raw, hostname, opts) => Tls13Stream.connect(raw, hostname, opts));
  }

  async do(req: HttpRequest): Promise<HttpResponse> {
    let url = req.url;
    let method = (req.method || "GET").toUpperCase();
    let body = req.body;
    const startedOnGsa = isAppleGsaHost(new URL(url).hostname);

    for (let hops = 0; ; hops++) {
      const parsed = new URL(url);
      const resp = isAppleGsaHost(parsed.hostname)
        ? await this.doGsaTlsRequest({ ...req, url, method, body })
        : await this.doFetchRequest({ ...req, url, method, body });

      const loc = resp.headers.get("location")?.[0];
      if (req.redirect !== "manual" && loc && REDIRECT_STATUSES.has(resp.status)) {
        if (hops >= MAX_REDIRECTS) {
          throw new Error(`Too many redirects (${MAX_REDIRECTS}): ${req.url}`);
        }
        const nextUrl = new URL(loc, url).toString();
        if (startedOnGsa) assertGsaRedirectTarget(nextUrl);
        url = nextUrl;
        if (resp.status === 303 || ((resp.status === 301 || resp.status === 302) && method === "POST")) {
          method = "GET";
          body = undefined;
        }
        continue;
      }
      return resp;
    }
  }

  private async doFetchRequest(req: HttpRequest): Promise<HttpResponse> {
    const init: RequestInit = {
      method: req.method,
      redirect: "manual",
      signal: req.signal,
    };
    if (req.headers && Object.keys(req.headers).length > 0) {
      init.headers = req.headers;
    }
    if (req.body !== undefined) {
      init.body = typeof req.body === "string" ? req.body : (req.body as unknown as BodyInit);
    }

    const resp = await this.fetchImpl(req.url, init);
    const body = new Uint8Array(await resp.arrayBuffer());
    return {
      status: resp.status,
      url: resp.url || req.url,
      headers: collectFetchHeaders(resp.headers),
      body,
      via: "direct",
    };
  }

  private async doGsaTlsRequest(req: HttpRequest): Promise<HttpResponse> {
    const u = new URL(req.url);
    const port = u.port ? Number(u.port) : 443;
    const socket = await this.tcpConnect({ hostname: u.hostname, port });
    const rawStream = socketToByteStream(socket);
    const tls = await this.tlsConnect(rawStream, u.hostname, {
      includeAppleRootCA: true,
    });

    try {
      const bodyBytes =
        req.body === undefined
          ? new Uint8Array(0)
          : typeof req.body === "string"
            ? TEXT_ENCODER.encode(req.body)
            : req.body instanceof Uint8Array
              ? req.body
              : new Uint8Array(req.body);

      const headerLines = [`${req.method} ${u.pathname}${u.search} HTTP/1.1`];
      const lowerKeys = new Set<string>();
      for (const [k, v] of Object.entries(req.headers || {})) {
        lowerKeys.add(k.toLowerCase());
        headerLines.push(`${k}: ${v}`);
      }
      if (!lowerKeys.has("host")) headerLines.push(`Host: ${u.host}`);
      if (!lowerKeys.has("connection")) headerLines.push("Connection: close");
      if (bodyBytes.byteLength > 0 && !lowerKeys.has("content-length")) {
        headerLines.push(`Content-Length: ${bodyBytes.byteLength}`);
      }
      headerLines.push("", "");
      const headBytes = TEXT_ENCODER.encode(headerLines.join("\r\n"));
      await tls.write(bodyBytes.byteLength > 0 ? concatBytes([headBytes, bodyBytes]) : headBytes);

      const reader = new StreamReader(tls);
      const rawHead = await reader.readUntil(CRLF_CRLF);
      const lines = TEXT_DECODER.decode(rawHead).split("\r\n");
      const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})/.exec(lines[0] || "");
      if (!statusMatch) {
        throw new Error(`Invalid HTTP response line from ${u.hostname}: ${lines[0] || ""}`);
      }
      const status = Number.parseInt(statusMatch[1]!, 10);
      const headers = new Map<string, string[]>();
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i]!;
        const colon = line.indexOf(":");
        if (colon <= 0) continue;
        const k = line.slice(0, colon).trim().toLowerCase();
        const v = line.slice(colon + 1).trim();
        const list = headers.get(k);
        if (list) list.push(v);
        else headers.set(k, [v]);
      }

      let rawBody: Uint8Array;
      const te = (headers.get("transfer-encoding")?.[0] || "").toLowerCase();
      const cl = headers.get("content-length")?.[0];
      if (req.method === "HEAD" || status === 204 || status === 304) {
        rawBody = new Uint8Array(0);
      } else if (te.includes("chunked")) {
        rawBody = await reader.readChunked();
      } else if (cl !== undefined && /^\d+$/.test(cl.trim())) {
        rawBody = await reader.readExact(Number.parseInt(cl.trim(), 10));
      } else {
        rawBody = await reader.readToEnd();
      }

      const body = await decompressBody(headers.get("content-encoding")?.[0], rawBody);
      return {
        status,
        url: req.url,
        headers,
        body,
        via: "direct",
      };
    } finally {
      try { tls.close(); } catch {}
    }
  }
}
