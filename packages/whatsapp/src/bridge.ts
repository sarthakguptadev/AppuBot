import { createHash, hkdfSync } from 'node:crypto';

/**
 * The hashing helpers the client takes from outside its own code, on node:crypto: MD5, HKDF-SHA256, the app-state
 * key expansion and the LT hash that checks app-state patches.
 */

export function md5(buffer: Uint8Array): Buffer {
  return createHash('md5').update(buffer).digest();
}

/** HKDF-SHA256 of \`buffer\` to \`expandedLength\` bytes (no salt is a zero salt) */
export function hkdf(buffer: Uint8Array, expandedLength: number, info: { salt?: Uint8Array; info?: string | Uint8Array }): Buffer {
  return Buffer.from(hkdfSync('sha256', buffer, info.salt ?? Buffer.alloc(0), info.info ?? Buffer.alloc(0), expandedLength));
}

export interface AppStateKeys {
  indexKey: Buffer;
  valueEncryptionKey: Buffer;
  valueMacKey: Buffer;
  snapshotMacKey: Buffer;
  patchMacKey: Buffer;
}

/** an app-state sync key's five 32-byte keys, in that order */
export function expandAppStateKeys(keyData: Uint8Array): AppStateKeys {
  const out = hkdf(keyData, 160, { info: 'WhatsApp Mutation Keys' });
  return {
    indexKey: out.subarray(0, 32),
    valueEncryptionKey: out.subarray(32, 64),
    valueMacKey: out.subarray(64, 96),
    snapshotMacKey: out.subarray(96, 128),
    patchMacKey: out.subarray(128, 160),
  };
}

/**
 * A summation hash over 64 little-endian 16-bit words: each item, expanded to 128 bytes, is added or subtracted word
 * by word (wrapping), so the same set of items gives the same hash in any order.
 */
export class LTHashAntiTampering {
  private readonly info = 'WhatsApp Patch Integrity';

  subtractThenAdd(base: Uint8Array, subtract: Uint8Array[], add: Uint8Array[]): Uint8Array {
    const out = Uint8Array.from(base);
    for (const item of subtract) this.mix(out, item, -1);
    for (const item of add) this.mix(out, item, 1);
    return out;
  }

  private mix(hash: Uint8Array, item: Uint8Array, sign: 1 | -1): void {
    const words = new DataView(hash.buffer, hash.byteOffset, hash.byteLength);
    const expanded = hkdf(item, 128, { info: this.info });
    for (let i = 0; i < 128; i += 2) words.setUint16(i, (words.getUint16(i, true) + sign * expanded.readUInt16LE(i)) & 0xffff, true);
  }
}
