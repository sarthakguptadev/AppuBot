import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { bytesEqual, concat, randomBytes } from './bytes.js';
import { sha512 } from './crypto.js';
import { InvalidKeyError } from './errors.js';
import { XEDDSA_REJECT_HIGH_S } from './wire-choices.js';

/** WhatsApp's key-type byte for Curve25519 public keys. */
export const KEY_TYPE_DJB = 0x05;

/** publicKey is the raw 32-byte u-coordinate; privateKey is the clamped 32-byte scalar. */
export interface KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

/** RFC 7748 §5 decodeScalar25519 applied to the bytes. Idempotent. */
export function clampPrivateKey(privateKey: Uint8Array): Uint8Array {
  if (privateKey.length !== 32) throw new InvalidKeyError('private key must be 32 bytes');
  const k = Uint8Array.from(privateKey);
  k[0]! &= 248;
  k[31]! &= 127;
  k[31]! |= 64;
  return k;
}

export function getPublicKey(privateKey: Uint8Array): Uint8Array {
  return Uint8Array.from(x25519.getPublicKey(clampPrivateKey(privateKey)));
}

export function keyPairFromPrivate(privateKey: Uint8Array): KeyPair {
  const clamped = clampPrivateKey(privateKey);
  return { publicKey: getPublicKey(clamped), privateKey: clamped };
}

export function generateKeyPair(): KeyPair {
  return keyPairFromPrivate(randomBytes(32));
}

/** 0x05 ‖ u, 33 bytes. */
export function encodePublicKey(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length === 33 && publicKey[0] === KEY_TYPE_DJB) return Uint8Array.from(publicKey);
  if (publicKey.length !== 32) throw new InvalidKeyError('public key must be 32 bytes');
  return concat(Uint8Array.of(KEY_TYPE_DJB), publicKey);
}

/** Strict parse of the 33-byte encoded form into the 32-byte u-coordinate. */
export function decodePublicKey(encoded: Uint8Array): Uint8Array {
  if (encoded.length !== 33) throw new InvalidKeyError('encoded public key must be 33 bytes');
  if (encoded[0] !== KEY_TYPE_DJB) throw new InvalidKeyError('unknown key type ' + encoded[0]);
  return encoded.slice(1);
}

/** Accepts either the 33-byte encoded form or a raw 32-byte key (API edges only). */
export function rawPublicKey(publicKey: Uint8Array): Uint8Array {
  return publicKey.length === 32 ? Uint8Array.from(publicKey) : decodePublicKey(publicKey);
}

/** X25519(our private, their public). Rejects low-order public keys. */
export function calculateAgreement(theirPublicKey: Uint8Array, ourPrivateKey: Uint8Array): Uint8Array {
  try {
    return Uint8Array.from(x25519.getSharedSecret(clampPrivateKey(ourPrivateKey), rawPublicKey(theirPublicKey)));
  } catch (error) {
    if (error instanceof InvalidKeyError) throw error;
    throw new InvalidKeyError('invalid public key for agreement');
  }
}

// XEdDSA on Curve25519 ([XEDDSA] §2-§5).
const Point = ed25519.Point;
const P = Point.Fp.ORDER;
const Q = Point.Fn.ORDER;
const TWO_255 = 1n << 255n;
const TWO_253 = 1n << 253n;

const mod = (a: bigint, m: bigint): bigint => ((a % m) + m) % m;

function leToBigInt(bytes: Uint8Array): bigint {
  let x = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(bytes[i]!);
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

function powMod(base: bigint, exponent: bigint, m: bigint): bigint {
  let result = 1n;
  base = mod(base, m);
  while (exponent > 0n) {
    if (exponent & 1n) result = (result * base) % m;
    base = (base * base) % m;
    exponent >>= 1n;
  }
  return result;
}

/** hash_1 prefix: the 32-byte little-endian encoding of 2^256 − 1 − 1. */
const HASH1_PREFIX = (() => {
  const prefix = new Uint8Array(32).fill(0xff);
  prefix[0] = 0xfe;
  return prefix;
})();

/** calculate_key_pair ([XEDDSA] §2.3): Edwards public A with sign bit 0 and matching scalar a. */
function edwardsKeyPair(privateKey: Uint8Array): { A: Uint8Array; a: bigint } {
  const k = leToBigInt(clampPrivateKey(privateKey));
  const encoded = Point.BASE.multiply(mod(k, Q)).toBytes();
  const sign = encoded[31]! >> 7;
  encoded[31]! &= 0x7f;
  return { A: encoded, a: sign ? mod(-k, Q) : mod(k, Q) };
}

/** convert_mont ([XEDDSA] §2.3): Edwards encoding of the point with y = (u − 1)/(u + 1), sign bit 0. */
function montgomeryToEdwards(u: bigint): Uint8Array {
  const y = mod((u - 1n) * powMod(u + 1n, P - 2n, P), P);
  return bigIntToLe32(y);
}

/** XEd25519 sign ([XEDDSA] §3). `random` is the 64-byte Z; fresh randomness unless a test supplies it. */
export function xeddsaSign(privateKey: Uint8Array, message: Uint8Array, random: Uint8Array = randomBytes(64)): Uint8Array {
  if (random.length !== 64) throw new RangeError('XEdDSA needs 64 random bytes');
  const { A, a } = edwardsKeyPair(privateKey);
  const r = mod(leToBigInt(sha512(HASH1_PREFIX, bigIntToLe32(a), message, random)), Q);
  if (r === 0n) throw new Error('XEdDSA nonce was zero');
  const R = Point.BASE.multiply(r).toBytes();
  const h = mod(leToBigInt(sha512(R, A, message)), Q);
  const s = mod(r + h * a, Q);
  return concat(R, bigIntToLe32(s));
}

/** XEd25519 verify ([XEDDSA] §3). Takes a 33-byte encoded or 32-byte raw Montgomery public key. */
export function xeddsaVerify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  if (signature.length !== 64) return false;
  let u: bigint;
  try {
    u = leToBigInt(rawPublicKey(publicKey)) % TWO_255;
  } catch {
    return false;
  }
  if (u >= P) return false;
  const R = signature.subarray(0, 32);
  const s = leToBigInt(signature.subarray(32, 64));
  if (XEDDSA_REJECT_HIGH_S && s >= TWO_253) return false;
  const encodedA = montgomeryToEdwards(u);
  let A: InstanceType<typeof Point>;
  try {
    A = Point.fromBytes(encodedA);
  } catch {
    return false;
  }
  const h = mod(leToBigInt(sha512(R, encodedA, message)), Q);
  const check = Point.BASE.multiplyUnsafe(mod(s, Q)).subtract(A.multiplyUnsafe(h));
  return bytesEqual(check.toBytes(), R);
}

/** The Edwards public key XEdDSA signs under, for cross-checking with an Ed25519 verifier. */
export function xeddsaEdwardsPublicKey(montgomeryPublicKey: Uint8Array): Uint8Array {
  return montgomeryToEdwards(leToBigInt(rawPublicKey(montgomeryPublicKey)) % TWO_255);
}

/** The four curve functions in the shape the client calls them: 33-byte public keys, 32-byte private keys. */
export const curve = {
  generateKeyPair(): { pubKey: Uint8Array; privKey: Uint8Array } {
    const pair = generateKeyPair();
    return { pubKey: encodePublicKey(pair.publicKey), privKey: pair.privateKey };
  },
  calculateAgreement(publicKey: Uint8Array, privateKey: Uint8Array): Uint8Array {
    return calculateAgreement(publicKey, privateKey);
  },
  calculateSignature(privateKey: Uint8Array, message: Uint8Array): Uint8Array {
    return xeddsaSign(privateKey, message);
  },
  /** throws when the signature does not verify */
  verifySignature(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): true {
    if (!xeddsaVerify(publicKey, message, signature)) throw new InvalidKeyError('invalid signature');
    return true;
  },
};
