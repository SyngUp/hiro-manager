import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { parseTemplate } from "amcore-hiro-ts/fairplay";
import { compactKeyResponse } from "../src/transform.ts";
import { synthesizeX86Template } from "../src/whitebox-rekey.ts";

test("synthesizeX86Template produces valid x86_64 white-box templates verified by 3-block AES-CBC cross-check", () => {
  for (let i = 0; i < 20; i++) {
    const key = new Uint8Array(crypto.randomBytes(16));
    const iv = new Uint8Array(crypto.randomBytes(16));
    const tmpl = synthesizeX86Template(key, iv);

    assert.equal(tmpl.rdx, "0x40");
    assert.equal(tmpl.r9, "0x0");
    assert.equal(tmpl.rbp, "0x0");

    // amcore-hiro-ts parseTemplate executes the full 10-round white-box over
    // 3 distinct ciphertext blocks and verifies exact match with AES-128-CBC.
    const parsed = parseTemplate(tmpl as unknown as Record<string, unknown>);
    assert.deepEqual(parsed.key, key);
    assert.deepEqual(parsed.iv, iv);

    // Also roundtrips through compactKeyResponse into ~115B canonical aes128cbc.
    const compacted = compactKeyResponse(
      200,
      JSON.stringify({ code: 0, msg: "SUCCESS", data: tmpl }),
    );
    assert.equal(compacted.status, 200);
    assert.equal(compacted.format, "aes128cbc");
    const compactObj = JSON.parse(compacted.bodyText) as {
      code: number;
      data: { arch: string; key: string; iv: string };
    };
    assert.equal(compactObj.data.arch, "aes128cbc");
    assert.deepEqual(new Uint8Array(Buffer.from(compactObj.data.key, "base64")), key);
    assert.deepEqual(new Uint8Array(Buffer.from(compactObj.data.iv, "base64")), iv);
  }
});

test("compactKeyResponse fails closed with 502 on corrupted white-box templates", () => {
  const res = compactKeyResponse(
    200,
    JSON.stringify({ code: 0, msg: "SUCCESS", data: { ctx: "invalid", state: "invalid" } }),
  );
  assert.equal(res.status, 502);
  assert.equal(res.format, "");
});
