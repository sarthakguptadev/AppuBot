import { concat } from './bytes.js';
import { calculateAgreement } from './curve.js';
import { hkdf, hmacSha256 } from './crypto.js';
import type { ChainKey, MessageKeys } from './session-state.js';
import { INFO_MESSAGE_KEYS, INFO_ROOT_RATCHET, INFO_X3DH_ROOT, ROOT_KDF_ORDER, X3DH_FF_PREFIX } from './wire-choices.js';

/** HMAC constants of the chain step ([WAWP] p.16). */
const MESSAGE_KEY_SEED = Uint8Array.of(0x01);
const CHAIN_KEY_SEED = Uint8Array.of(0x02);
const ZERO_SALT = new Uint8Array(32);

export interface RootAndChain {
  rootKey: Uint8Array;
  chainKey: Uint8Array;
}

function splitRootOutput(out: Uint8Array): RootAndChain {
  const first = out.slice(0, 32);
  const second = out.slice(32, 64);
  return ROOT_KDF_ORDER === 'root-first' ? { rootKey: first, chainKey: second } : { rootKey: second, chainKey: first };
}

/** X3DH master secret to the first root and chain keys (kdf.md row 1). */
export function deriveX3dhKeys(dhOutputs: Uint8Array[]): RootAndChain {
  const ikm = concat(...(X3DH_FF_PREFIX ? [new Uint8Array(32).fill(0xff)] : []), ...dhOutputs);
  return splitRootOutput(hkdf(ikm, ZERO_SALT, INFO_X3DH_ROOT, 64));
}

/** One DH ratchet step of the root chain (kdf.md row 2). */
export function rootRatchet(rootKey: Uint8Array, theirRatchetKey: Uint8Array, ourPrivateKey: Uint8Array): RootAndChain {
  return splitRootOutput(hkdf(calculateAgreement(theirRatchetKey, ourPrivateKey), rootKey, INFO_ROOT_RATCHET, 64));
}

/** Keys for the message numbered chainKey.index (kdf.md rows 3 and 5). */
export function deriveMessageKeys(chainKey: ChainKey): MessageKeys {
  const out = hkdf(hmacSha256(chainKey.key, MESSAGE_KEY_SEED), ZERO_SALT, INFO_MESSAGE_KEYS, 80);
  return { index: chainKey.index, cipherKey: out.slice(0, 32), macKey: out.slice(32, 64), iv: out.slice(64, 80) };
}

/** kdf.md row 4. */
export function nextChainKey(chainKey: ChainKey): ChainKey {
  return { index: chainKey.index + 1, key: hmacSha256(chainKey.key, CHAIN_KEY_SEED) };
}
