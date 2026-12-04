import { encodePublicKey } from '../src/signal/curve.js';
import { generateIdentityKeyPair, generatePreKey, generateRegistrationId, generateSignedPreKey, type PreKey } from '../src/signal/keyhelper.js';
import type { PreKeyBundle } from '../src/signal/session-builder.js';
import { InMemorySignalStore } from '../src/signal/storage.js';

export const text = (s: string) => new TextEncoder().encode(s);
export const str = (b: Uint8Array) => new TextDecoder().decode(b);

export async function makeDevice(preKeyCount = 3) {
  const identity = generateIdentityKeyPair();
  const registrationId = generateRegistrationId();
  const store = new InMemorySignalStore(identity, registrationId);
  const signedPreKey = generateSignedPreKey(identity, 1);
  await store.storeSignedPreKey(signedPreKey);
  const preKeys: PreKey[] = [];
  for (let id = 1; id <= preKeyCount; id++) {
    const preKey = generatePreKey(id);
    await store.storePreKey(id, preKey.keyPair);
    preKeys.push(preKey);
  }
  const bundle = (preKeyId: number | null = 1): PreKeyBundle => {
    const preKey = preKeys.find((p) => p.keyId === preKeyId);
    return {
      registrationId,
      identityKey: encodePublicKey(identity.publicKey),
      signedPreKey: {
        keyId: signedPreKey.keyId,
        publicKey: encodePublicKey(signedPreKey.keyPair.publicKey),
        signature: signedPreKey.signature,
      },
      preKey: preKey && { keyId: preKey.keyId, publicKey: encodePublicKey(preKey.keyPair.publicKey) },
    };
  };
  return { store, identity, registrationId, signedPreKey, preKeys, bundle };
}

export function reload(store: InMemorySignalStore): InMemorySignalStore {
  return InMemorySignalStore.fromJSON(JSON.parse(JSON.stringify(store.toJSON())));
}
