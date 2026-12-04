import { randomBytes } from './bytes.js';
import { encodePublicKey, generateKeyPair, xeddsaSign, type KeyPair } from './curve.js';
import { REGISTRATION_ID_MAX, REGISTRATION_ID_MIN } from './wire-choices.js';

export interface PreKey {
  keyId: number;
  keyPair: KeyPair;
}

export interface SignedPreKey {
  keyId: number;
  keyPair: KeyPair;
  /** XEdDSA signature by the identity key over the 33-byte encoded public key */
  signature: Uint8Array;
  timestamp?: number;
}

export const generateIdentityKeyPair = generateKeyPair;

/** Uniform in [REGISTRATION_ID_MIN, REGISTRATION_ID_MAX] by rejection sampling. */
export function generateRegistrationId(): number {
  const span = REGISTRATION_ID_MAX - REGISTRATION_ID_MIN + 1;
  for (;;) {
    const bytes = randomBytes(2);
    const value = ((bytes[0]! << 8) | bytes[1]!) & 0x3fff;
    if (value < span) return REGISTRATION_ID_MIN + value;
  }
}

export function generatePreKey(keyId: number): PreKey {
  return { keyId, keyPair: generateKeyPair() };
}

export function generateSignedPreKey(identityKeyPair: KeyPair, keyId: number): SignedPreKey {
  const keyPair = generateKeyPair();
  return {
    keyId,
    keyPair,
    signature: xeddsaSign(identityKeyPair.privateKey, encodePublicKey(keyPair.publicKey)),
    timestamp: Date.now(),
  };
}
