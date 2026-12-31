import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { L2Cache, classifyL2Tier } from "../src/l2-cache.ts";
import type { SqlStorageLike } from "../src/types.ts";

function makeTrackingSql(): { sql: SqlStorageLike; queries: string[]; db: DatabaseSync } {
  const db = new DatabaseSync(":memory:");
  const queries: string[] = [];
  const sql: SqlStorageLike = {
    exec(query: string, ...bindings: unknown[]) {
      queries.push(query.trim());
      const stmt = db.prepare(query);
      const isRead = /^\s*(SELECT|PRAGMA|WITH)\b/i.test(query);
      if (isRead) return stmt.all(...(bindings as never[])) as Array<Record<string, unknown>>;
      stmt.run(...(bindings as never[]));
      return [];
    },
  };
  return { sql, queries, db };
}

function makeSampleLyricsJson(lines = 50): string {
  const body = Array.from({ length: lines }, (_, i) =>
    `<p begin="00:00:${String(i).padStart(2, "0")}.100" end="00:00:${String(i).padStart(2, "0")}.900" itunes:key="L${i}">` +
    `<span begin="00:00:${String(i).padStart(2, "0")}.100" end="00:00:${String(i).padStart(2, "0")}.500">hello-${i} </span>` +
    `<span begin="00:00:${String(i).padStart(2, "0")}.500" end="00:00:${String(i).padStart(2, "0")}.900">world-${i}</span></p>`,
  ).join("");
  return JSON.stringify({ code: 0, msg: "SUCCESS", data: { ttml: `<tt><body><div>${body}</div></body></tt>` } });
}

test("L2Cache keeps small objects resident in RAM, skips RAM for large lyrics, and transparently gzip-compresses >2KB entries in SQLite", async () => {
  const { sql } = makeTrackingSql();
  const l2 = new L2Cache(sql);
  const now = 1_800_000_000_000;

  const keyBody = JSON.stringify({ code: 0, msg: "SUCCESS", data: { key: "aaaaaaaaaaaaaaaaaaaaaa", iv: "bbbbbbbbbbbbbbbbbbbbbb" } });
  const m3u8Body = JSON.stringify({ code: 0, msg: "SUCCESS", data: { adamId: "123", m3u8: "https://aod.itunes.apple.com/a/P123_lossless.m3u8" } });
  const lyricsBody = makeSampleLyricsJson(60);
  const rawLyricsBytes = new TextEncoder().encode(lyricsBody).byteLength;
  assert.ok(rawLyricsBytes > 10_000);

  await l2.set("e1:https://hiro-manager-cache.internal/v1/key?adamId=123&uri=skd://p123", { status: 200, bodyText: keyBody, keyFormat: "aes128cbc", routeKind: "key" }, 86400, now);
  await l2.set("e1:https://hiro-manager-cache.internal/v1/m3u8?adamId=123", { status: 200, bodyText: m3u8Body, routeKind: "m3u8" }, 86400, now);
  await l2.set("e1:https://hiro-manager-cache.internal/v1/lyrics?adamId=123", { status: 200, bodyText: lyricsBody, routeKind: "lyrics" }, 86400, now);

  const stats = l2.stats(now);
  // Only /key and /m3u8 stay in DO RAM; >2KB lyrics skip RAM.
  assert.equal(stats.memoryEntries, 2);
  assert.equal(stats.sqliteEntries, 3);
  assert.equal(stats.compressedEntries, 1);
  assert.equal(stats.tiers.key.entries, 1);
  assert.equal(stats.tiers.media.entries, 1);
  assert.equal(stats.tiers.large.entries, 1);
  // Gzip shrinks XML lyrics by >4x in SQLite.
  assert.ok(stats.tiers.large.bytes < rawLyricsBytes / 4, `expected < ${rawLyricsBytes / 4}B, got ${stats.tiers.large.bytes}B`);

  // Cold-start instance reading back from SQLite decompresses lyrics identically and still skips RAM for >2KB.
  const l2Cold = new L2Cache(sql);
  const hitLyrics = await l2Cold.get("e1:https://hiro-manager-cache.internal/v1/lyrics?adamId=123", now + 1000);
  assert.ok(hitLyrics);
  assert.equal(hitLyrics.bodyText, lyricsBody);
  assert.equal(l2Cold.stats(now + 1000).memoryEntries, 0);

  const hitKey = await l2Cold.get("e1:https://hiro-manager-cache.internal/v1/key?adamId=123&uri=skd://p123", now + 1000);
  assert.ok(hitKey);
  assert.equal(hitKey.bodyText, keyBody);
  assert.equal(hitKey.keyFormat, "aes128cbc");
  assert.equal(l2Cold.stats(now + 1000).memoryEntries, 1);
});

test("L2Cache lazily updates touched_at only after touchIntervalMs to avoid SQLite write amplification", async () => {
  const { sql, queries } = makeTrackingSql();
  const touchIntervalMs = 6 * 3600 * 1000;
  const l2 = new L2Cache(sql, { maxMemoryEntries: 0, touchIntervalMs });
  const t0 = 1_800_000_000_000;
  const key = "e1:https://hiro-manager-cache.internal/v1/key?adamId=99&uri=skd://p99";

  await l2.set(key, { status: 200, bodyText: '{"code":0}', routeKind: "key" }, 86400 * 30, t0);
  queries.length = 0;

  // Reads within 6 hours perform ZERO UPDATE statements.
  assert.ok(await l2.get(key, t0 + 1000));
  assert.ok(await l2.get(key, t0 + 5 * 3600 * 1000));
  const earlyUpdates = queries.filter((q) => /^UPDATE relay_cache SET touched_at/i.test(q));
  assert.equal(earlyUpdates.length, 0);

  // Read once 6 hours elapse triggers exactly one touched_at UPDATE.
  assert.ok(await l2.get(key, t0 + touchIntervalMs + 1));
  const laterUpdates = queries.filter((q) => /^UPDATE relay_cache SET touched_at/i.test(q));
  assert.equal(laterUpdates.length, 1);
});

test("L2Cache enforces per-tier caps and global byte rail without letting large entries evict keys", async () => {
  const { sql } = makeTrackingSql();
  const l2 = new L2Cache(sql, {
    maxMemoryEntries: 0,
    compressThresholdBytes: 1_000_000, // keep plain to test byte rail deterministically
    tierMaxEntries: { key: 5, media: 5, large: 2, other: 2 },
    maxSqliteBytes: 2_500,
  });
  const now = 1_800_000_000_000;

  // Insert 3 keys (tiny) and 4 large entries (600B each).
  for (let i = 0; i < 3; i++) {
    await l2.set(`e1:https://hiro-manager-cache.internal/v1/key?adamId=${i}&uri=skd://p${i}`, { status: 200, bodyText: `{"k":${i}}`, routeKind: "key" }, 86400, now + i);
  }
  for (let i = 0; i < 4; i++) {
    await l2.set(`e1:https://hiro-manager-cache.internal/v1/lyrics?adamId=${i}`, { status: 200, bodyText: "x".repeat(900) + i, routeKind: "lyrics" }, 86400, now + 100 + i);
  }

  l2.sweep(now + 200);
  const st = l2.stats(now + 200);
  // Large tier trimmed to <= 2 entries, all 3 keys completely untouched.
  assert.equal(st.tiers.key.entries, 3);
  assert.ok(st.tiers.large.entries <= 2);
  assert.ok(st.sqliteBytes <= 2_500);
  assert.ok(await l2.get("e1:https://hiro-manager-cache.internal/v1/key?adamId=0&uri=skd://p0", now + 200));

  // Verify oldest large entries were evicted first (0 and 1 gone, 3 kept if within bytes).
  assert.equal(await l2.get("e1:https://hiro-manager-cache.internal/v1/lyrics?adamId=0", now + 200), null);
});

test("L2Cache migrates legacy relay_cache table cleanly and fails safe on corrupt gzip rows", async () => {
  const { sql, db } = makeTrackingSql();
  const now = 1_800_000_000_000;

  // Simulate pre-migration production schema (no tier, no encoding columns).
  db.exec(`
    CREATE TABLE relay_cache (
      cache_key TEXT PRIMARY KEY,
      status INTEGER NOT NULL,
      content_type TEXT NOT NULL,
      body TEXT NOT NULL,
      key_format TEXT NOT NULL DEFAULT '',
      expires_at INTEGER NOT NULL,
      touched_at INTEGER NOT NULL
    )
  `);
  db.prepare(
    "INSERT INTO relay_cache (cache_key, status, content_type, body, key_format, expires_at, touched_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run("e5:https://hiro-manager-cache.internal/v1/key?adamId=1&uri=skd://p1", 200, "application/json", '{"code":0}', "aes128cbc", now + 86400_000, now);
  db.prepare(
    "INSERT INTO relay_cache (cache_key, status, content_type, body, key_format, expires_at, touched_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run("e5:https://hiro-manager-cache.internal/v1/m3u8?adamId=1", 200, "application/json", '{"code":0}', "", now + 86400_000, now);
  db.prepare(
    "INSERT INTO relay_cache (cache_key, status, content_type, body, key_format, expires_at, touched_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run("e5:https://hiro-manager-cache.internal/v1/lyrics?adamId=1", 200, "application/json", '{"code":0}', "", now + 86400_000, now);

  const l2 = new L2Cache(sql);
  const st = l2.stats(now);
  assert.equal(st.sqliteEntries, 3);
  assert.equal(st.tiers.key.entries, 1);
  assert.equal(st.tiers.media.entries, 1);
  assert.equal(st.tiers.large.entries, 1);
  assert.ok(await l2.get("e5:https://hiro-manager-cache.internal/v1/key?adamId=1&uri=skd://p1", now));

  // Inject a corrupt gzip row and confirm get() returns null and deletes it safely.
  db.prepare(
    "INSERT INTO relay_cache (cache_key, status, content_type, body, key_format, expires_at, touched_at, tier, encoding) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run("e5:https://hiro-manager-cache.internal/v1/lyrics?adamId=bad", 200, "application/json", new Uint8Array([1, 2, 3, 4]), "", now + 86400_000, now, "large", "gzip");
  assert.equal(await l2.get("e5:https://hiro-manager-cache.internal/v1/lyrics?adamId=bad", now), null);
  assert.equal(l2.stats(now).sqliteEntries, 3);

  // Verify tier classifier helper directly.
  assert.equal(classifyL2Tier("e1:https://hiro-manager-cache.internal/v1/mv-key?adamId=1"), "key");
  assert.equal(classifyL2Tier("e1:https://hiro-manager-cache.internal/v1/webplayback?adamId=1"), "media");
  assert.equal(classifyL2Tier("e1:https://hiro-manager-cache.internal/v1/classic?adamId=1"), "large");
  assert.equal(classifyL2Tier("s1:https://hiro-manager-cache.internal/v1/status"), "other");
});
