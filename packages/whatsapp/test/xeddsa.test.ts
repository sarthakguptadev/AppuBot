import { ed25519 } from '@noble/curves/ed25519.js';
import { describe, expect, it } from 'vitest';
import { randomBytes } from '../src/signal/bytes.js';
import {
  clampPrivateKey,
  encodePublicKey,
  generateKeyPair,
  xeddsaEdwardsPublicKey,
  xeddsaSign,
  xeddsaVerify,
} from '../src/signal/curve.js';

const Q = ed25519.Point.Fn.ORDER;

function leToBigInt(b: Uint8Array): bigint {
  let x = 0n;
  for (let i = b.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(b[i]);
  return x;
}
function bigIntToLe32(x: bigint): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}
function edwardsSignBit(privateKey: Uint8Array): number {
  const k = leToBigInt(clampPrivateKey(privateKey)) % Q;
  return ed25519.Point.BASE.multiply(k).toBytes()[31] >> 7;
}
function keyWithSignBit(bit: number) {
  for (;;) {
    const pair = generateKeyPair();
    if (edwardsSignBit(pair.privateKey) === bit) return pair;
  }
}

describe('XEdDSA', () => {
  for (const bit of [0, 1]) {
    it('round-trips for keys whose Edwards point has sign bit ' + bit, () => {
      const pair = keyWithSignBit(bit);
      for (const length of [0, 1, 33, 64, 1000]) {
        const message = randomBytes(length);
        const sig = xeddsaSign(pair.privateKey, message);
        expect(sig.length).toBe(64);
        expect(xeddsaVerify(pair.publicKey, message, sig)).toBe(true);
        expect(xeddsaVerify(encodePublicKey(pair.publicKey), message, sig)).toBe(true);
        expect(ed25519.verify(sig, message, xeddsaEdwardsPublicKey(pair.publicKey))).toBe(true);
      }
    });
  }

  it('is deterministic for a fixed Z and randomised otherwise', () => {
    const pair = generateKeyPair();
    const message = new TextEncoder().encode('signed prekey');
    const z = new Uint8Array(64).fill(7);
    expect(xeddsaSign(pair.privateKey, message, z)).toEqual(xeddsaSign(pair.privateKey, message, z));
    const a = xeddsaSign(pair.privateKey, message);
    const b = xeddsaSign(pair.privateKey, message);
    expect(a).not.toEqual(b);
    expect(xeddsaVerify(pair.publicKey, message, a)).toBe(true);
    expect(xeddsaVerify(pair.publicKey, message, b)).toBe(true);
  });

  it('signs with an unclamped private key the same as with its clamped form', () => {
    const raw = randomBytes(32);
    raw[0] |= 7;
    raw[31] |= 0x80;
    const message = randomBytes(20);
    const z = randomBytes(64);
    expect(xeddsaSign(raw, message, z)).toEqual(xeddsaSign(clampPrivateKey(raw), message, z));
  });

  it('rejects tampered signatures, messages and keys', () => {
    const pair = generateKeyPair();
    const other = generateKeyPair();
    const message = randomBytes(48);
    const sig = xeddsaSign(pair.privateKey, message);
    for (const index of [0, 13, 31, 32, 50, 62]) {
      for (const mask of [0x01, 0x10]) {
        const bad = Uint8Array.from(sig);
        bad[index] ^= mask;
        expect(xeddsaVerify(pair.publicKey, message, bad)).toBe(false);
      }
    }
    const badMessage = Uint8Array.from(message);
    badMessage[0] ^= 1;
    expect(xeddsaVerify(pair.publicKey, badMessage, sig)).toBe(false);
    expect(xeddsaVerify(other.publicKey, message, sig)).toBe(false);
    expect(xeddsaVerify(pair.publicKey, message, sig.subarray(0, 63))).toBe(false);
    expect(xeddsaVerify(Uint8Array.of(6, ...pair.publicKey), message, sig)).toBe(false);
  });

  it('accepts an unreduced s below 2^253 and rejects s with excess bits', () => {
    const pair = generateKeyPair();
    const message = randomBytes(10);
    const sig = xeddsaSign(pair.privateKey, message);
    const s = leToBigInt(sig.subarray(32));
    const unreduced = Uint8Array.from(sig);
    unreduced.set(bigIntToLe32(s + Q), 32);
    expect(s + Q < 1n << 253n).toBe(true);
    expect(xeddsaVerify(pair.publicKey, message, unreduced)).toBe(true);
    const excess = Uint8Array.from(sig);
    excess[63] |= 0x20;
    expect(xeddsaVerify(pair.publicKey, message, excess)).toBe(false);
  });
});
