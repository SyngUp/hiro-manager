import {
  GF2_LANES,
  K10_INV_LUT_B64,
  REF_CTX_B64,
  REF_STATE_B64,
  WORD0_GROUPS,
} from "./whitebox-data.ts";

export interface X86WhiteboxTemplate {
  ctx: string;
  state: string;
  rcx: string;
  rax: string;
  rdx: string;
  r9: string;
  rbp: string;
}

const STATE_BASE = 0x2000;

const SBOX = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
]);

const RCON = new Uint8Array([0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]);

const KEY_SLOTS: readonly number[] = [
  0x3f8, 0x760, 0x5d8, 0x548, 0x430, 0x700, 0x578, 0x510,
  0x348, 0x770, 0x780, 0x740, 0x4d8, 0x640, 0x560, 0x5c0,
];

const K10_VARS: readonly (readonly [number, number])[] = [
  [888, -1], [1736, -1], [1304, -1], [1680, -1],
  [760, -1], [1712, -1], [1128, -1], [1288, -1],
  [-1, 0], [-1, 1], [1280, -1], [1320, -1],
  [776, -1], [1672, -1], [1312, -1], [1096, -1],
];

function fromBase64(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.byteLength)));
  }
  return btoa(bin);
}

function gfMul(a: number, b: number): number {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

const MUL9 = new Uint8Array(256);
const MUL11 = new Uint8Array(256);
const MUL13 = new Uint8Array(256);
const MUL14 = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  MUL9[i] = gfMul(i, 9);
  MUL11[i] = gfMul(i, 11);
  MUL13[i] = gfMul(i, 13);
  MUL14[i] = gfMul(i, 14);
}

function parity32(v: number): number {
  v ^= v >>> 16;
  v ^= v >>> 8;
  v ^= v >>> 4;
  v &= 0xf;
  return (0x6996 >>> v) & 1;
}

function invMixWord(w: Uint8Array): Uint8Array {
  const b0 = w[0]!;
  const b1 = w[1]!;
  const b2 = w[2]!;
  const b3 = w[3]!;
  return new Uint8Array([
    MUL14[b0]! ^ MUL11[b1]! ^ MUL13[b2]! ^ MUL9[b3]!,
    MUL9[b0]! ^ MUL14[b1]! ^ MUL11[b2]! ^ MUL13[b3]!,
    MUL13[b0]! ^ MUL9[b1]! ^ MUL14[b2]! ^ MUL11[b3]!,
    MUL11[b0]! ^ MUL13[b1]! ^ MUL9[b2]! ^ MUL14[b3]!,
  ]);
}

function expandAes128Words(key: Uint8Array): { enc: Uint8Array[]; dec: Uint8Array[] } {
  const enc: Uint8Array[] = new Array<Uint8Array>(44);
  for (let i = 0; i < 4; i++) {
    enc[i] = key.slice(i * 4, i * 4 + 4);
  }
  for (let i = 4; i < 44; i++) {
    const prev = enc[i - 1]!;
    const w = new Uint8Array(4);
    if (i % 4 === 0) {
      w[0] = SBOX[prev[1]!]! ^ RCON[i / 4 - 1]!;
      w[1] = SBOX[prev[2]!]!;
      w[2] = SBOX[prev[3]!]!;
      w[3] = SBOX[prev[0]!]!;
    } else {
      w[0] = prev[0]!;
      w[1] = prev[1]!;
      w[2] = prev[2]!;
      w[3] = prev[3]!;
    }
    const base = enc[i - 4]!;
    w[0] ^= base[0]!;
    w[1] ^= base[1]!;
    w[2] ^= base[2]!;
    w[3] ^= base[3]!;
    enc[i] = w;
  }

  const dec: Uint8Array[] = new Array<Uint8Array>(44);
  for (let dr = 0; dr < 11; dr++) {
    const srcBase = 4 * (10 - dr);
    for (let j = 0; j < 4; j++) {
      const w = enc[srcBase + j]!;
      dec[dr * 4 + j] = dr === 0 || dr === 10 ? w : invMixWord(w);
    }
  }
  return { enc, dec };
}

interface PrecomputedTables {
  refState: Uint8Array;
  k10Lut: Uint8Array;
  s2Inv: Uint8Array;
  keySlotInv: Uint8Array;
}

let cachedTables: PrecomputedTables | null = null;

function initTables(): PrecomputedTables {
  if (cachedTables) return cachedTables;
  const refCtx = fromBase64(REF_CTX_B64);
  const refState = fromBase64(REF_STATE_B64);
  const k10Lut = fromBase64(K10_INV_LUT_B64);

  const s1 = refCtx.subarray(0x5300, 0x5400);
  const s2 = refCtx.subarray(0x2ee0, 0x2fe0);

  const s2Inv = new Uint8Array(256);
  const keySlotInv = new Uint8Array(256);
  for (let x = 0; x < 256; x++) {
    s2Inv[s2[x]!] = x;
    const k = (s1[s2[x]! ^ 0x4d]! ^ 0x76) & 0xff;
    keySlotInv[k] = x;
  }

  cachedTables = { refState, k10Lut, s2Inv, keySlotInv };
  return cachedTables;
}

/**
 * Pure-TypeScript AES-128-CBC -> x86_64 Temari white-box synthesizer (~0.12 ms/op).
 * Re-encodes a fixed synthetic reference state via exact GF(2) lane/group
 * mappings and a precomputed 16x256 K10 inverse LUT.
 */
export function synthesizeX86Template(keyBytes: Uint8Array, ivBytes: Uint8Array): X86WhiteboxTemplate {
  if (keyBytes.byteLength !== 16) {
    throw new Error(`synthesizeX86Template: key must be 16 bytes, got ${keyBytes.byteLength}`);
  }
  if (ivBytes.byteLength !== 16) {
    throw new Error(`synthesizeX86Template: iv must be 16 bytes, got ${ivBytes.byteLength}`);
  }

  const { refState, k10Lut, s2Inv, keySlotInv } = initTables();
  const { enc, dec } = expandAes128Words(keyBytes);
  const buf = new Uint8Array(refState);

  for (let i = 0; i < GF2_LANES.length; i++) {
    const m = GF2_LANES[i]!;
    const x = m[0] === 0 ? dec[m[1]]![m[2]]! : ivBytes[m[1] * 4 + m[2]]!;
    const xx = x | 256;
    let y = 0;
    for (let bit = 0; bit < 8; bit++) {
      y |= parity32(m[5 + bit]! & xx) << bit;
    }
    buf[STATE_BASE - m[3] + m[4]] = y;
  }

  for (let i = 0; i < 16; i++) {
    buf[STATE_BASE - KEY_SLOTS[i]!] = keySlotInv[keyBytes[i]!]!;
  }

  for (let g = 0; g < WORD0_GROUPS.length; g++) {
    const [wi, slots, colsLo, colsConst] = WORD0_GROUPS[g]!;
    const w = dec[wi]!;
    const x = ((w[0]! << 24) | (w[1]! << 16) | (w[2]! << 8) | w[3]!) >>> 0;
    let y = 0;
    for (let bit = 0; bit < 32; bit++) {
      if ((parity32(colsLo[bit]! & x) ^ colsConst[bit]!) & 1) {
        y = (y | (1 << bit)) >>> 0;
      }
    }
    buf[STATE_BASE - slots[0]] = s2Inv[((y >>> 24) & 0xff) ^ 77]!;
    buf[STATE_BASE - slots[1]] = s2Inv[((y >>> 16) & 0xff) ^ 77]!;
    buf[STATE_BASE - slots[2]] = s2Inv[((y >>> 8) & 0xff) ^ 77]!;
    buf[STATE_BASE - slots[3]] = s2Inv[(y & 0xff) ^ 77]!;
  }

  let rcx = 0;
  let rax = 0;
  for (let i = 0; i < 16; i++) {
    const k10Byte = enc[40 + (i >> 2)]![i & 3]!;
    const val = k10Lut[i * 256 + k10Byte]!;
    const [off, reg] = K10_VARS[i]!;
    if (reg === 0) rcx = val;
    else if (reg === 1) rax = val;
    else buf[STATE_BASE - off] = val;
  }

  return {
    ctx: REF_CTX_B64,
    state: toBase64(buf),
    rcx: `0x${rcx.toString(16)}`,
    rax: `0x${rax.toString(16)}`,
    rdx: "0x40",
    r9: "0x0",
    rbp: "0x0",
  };
}

export function decodeCompactAesBytes(compactData: Record<string, unknown>): {
  key: Uint8Array;
  iv: Uint8Array;
} {
  const key = fromBase64(String(compactData.key || compactData.aesKey || ""));
  const iv = fromBase64(String(compactData.iv || compactData.aesIv || ""));
  if (key.byteLength !== 16 || iv.byteLength !== 16) {
    throw new Error(`Invalid AES key/iv length (${key.byteLength}/${iv.byteLength})`);
  }
  return { key, iv };
}
