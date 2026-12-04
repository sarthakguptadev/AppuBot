import { bytesEqual } from './bytes.js';
import { calculateAgreement, decodePublicKey, encodePublicKey, generateKeyPair, xeddsaVerify } from './curve.js';
import { InvalidKeyError, UntrustedIdentityError } from './errors.js';
import { withLock } from './lock.js';
import type { PreKeySignalMessage } from './messages.js';
import { deriveX3dhKeys, rootRatchet } from './ratchet.js';
import { SessionRecord, type Chain, type SessionState } from './session-state.js';
import type { SignalProtocolStore } from './storage.js';
import { ACCEPT_X3DH_INITIAL_CHAIN, CIPHERTEXT_VERSION, IDENTITY_CHANGE_POLICY } from './wire-choices.js';

/** A peer device's published keys. Public keys may be 33-byte encoded or raw 32 bytes. */
export interface PreKeyBundle {
  registrationId: number;
  identityKey: Uint8Array;
  signedPreKey: { keyId: number; publicKey: Uint8Array; signature: Uint8Array };
  preKey?: { keyId: number; publicKey: Uint8Array };
}

/** Normalises to the 33-byte form, validating the type byte of a 33-byte key. */
export function toEncodedKey(key: Uint8Array): Uint8Array {
  return key.length === 33 ? (decodePublicKey(key), Uint8Array.from(key)) : encodePublicKey(key);
}

/** Applies IDENTITY_CHANGE_POLICY to a peer identity before it is used. */
export async function checkIdentity(store: SignalProtocolStore, address: string, identityKey: Uint8Array): Promise<void> {
  const known = await store.loadIdentity(address);
  if (known && !bytesEqual(known, identityKey) && IDENTITY_CHANGE_POLICY === 'reject') {
    throw new UntrustedIdentityError('identity key changed for ' + address);
  }
}

function emptyChain(ratchetKey: Uint8Array, chainKey: Uint8Array, ratchetPrivateKey?: Uint8Array): Chain {
  return { ratchetKey, ratchetPrivateKey, chainKey: { index: 0, key: chainKey }, messageKeys: [] };
}

/** Responder side of X3DH ([X3DH] §3.4): the state a pkmsg asks us to build. Not stored here. */
export async function buildResponderState(store: SignalProtocolStore, message: PreKeySignalMessage): Promise<SessionState> {
  const signedPreKey = await store.loadSignedPreKey(message.signedPreKeyId);
  if (!signedPreKey) throw new InvalidKeyError('missing signed prekey ' + message.signedPreKeyId);
  const oneTimePreKey = message.preKeyId === undefined ? undefined : await store.loadPreKey(message.preKeyId);
  if (message.preKeyId !== undefined && !oneTimePreKey) throw new InvalidKeyError('missing prekey ' + message.preKeyId);
  const identity = await store.getIdentityKeyPair();

  const dh = [
    calculateAgreement(message.identityKey, signedPreKey.keyPair.privateKey),
    calculateAgreement(message.baseKey, identity.privateKey),
    calculateAgreement(message.baseKey, signedPreKey.keyPair.privateKey),
  ];
  if (oneTimePreKey) dh.push(calculateAgreement(message.baseKey, oneTimePreKey.privateKey));
  const { rootKey, chainKey } = deriveX3dhKeys(dh);

  return {
    version: CIPHERTEXT_VERSION,
    localIdentityKey: encodePublicKey(identity.publicKey),
    remoteIdentityKey: message.identityKey,
    rootKey,
    previousCounter: 0,
    senderChain: emptyChain(encodePublicKey(signedPreKey.keyPair.publicKey), chainKey, signedPreKey.keyPair.privateKey),
    receiverChains: [],
    remoteRegistrationId: message.registrationId,
    localRegistrationId: await store.getLocalRegistrationId(),
    aliceBaseKey: message.baseKey,
    initiator: false,
  };
}

/** Initiator side of X3DH ([X3DH] §3.3): builds a session from a peer's bundle. */
export class SessionBuilder {
  constructor(
    private readonly store: SignalProtocolStore,
    private readonly address: string,
  ) {}

  processPreKeyBundle(bundle: PreKeyBundle): Promise<void> {
    return withLock(this.store, this.address, async () => {
      const identityKey = toEncodedKey(bundle.identityKey);
      const signedPreKey = toEncodedKey(bundle.signedPreKey.publicKey);
      if (!xeddsaVerify(identityKey, signedPreKey, bundle.signedPreKey.signature)) {
        throw new InvalidKeyError('bad signature on signed prekey');
      }
      const oneTimePreKey = bundle.preKey && toEncodedKey(bundle.preKey.publicKey);
      await checkIdentity(this.store, this.address, identityKey);

      const identity = await this.store.getIdentityKeyPair();
      const baseKey = generateKeyPair();
      const dh = [
        calculateAgreement(signedPreKey, identity.privateKey),
        calculateAgreement(identityKey, baseKey.privateKey),
        calculateAgreement(signedPreKey, baseKey.privateKey),
      ];
      if (oneTimePreKey) dh.push(calculateAgreement(oneTimePreKey, baseKey.privateKey));
      const initial = deriveX3dhKeys(dh);

      const ratchetKey = generateKeyPair();
      const sending = rootRatchet(initial.rootKey, signedPreKey, ratchetKey.privateKey);
      const encodedBaseKey = encodePublicKey(baseKey.publicKey);

      const state: SessionState = {
        version: CIPHERTEXT_VERSION,
        localIdentityKey: encodePublicKey(identity.publicKey),
        remoteIdentityKey: identityKey,
        rootKey: sending.rootKey,
        previousCounter: 0,
        senderChain: emptyChain(encodePublicKey(ratchetKey.publicKey), sending.chainKey, ratchetKey.privateKey),
        receiverChains: ACCEPT_X3DH_INITIAL_CHAIN ? [emptyChain(signedPreKey, initial.chainKey)] : [],
        pendingPreKey: { preKeyId: bundle.preKey?.keyId, signedPreKeyId: bundle.signedPreKey.keyId, baseKey: encodedBaseKey },
        remoteRegistrationId: bundle.registrationId,
        localRegistrationId: await this.store.getLocalRegistrationId(),
        aliceBaseKey: encodedBaseKey,
        initiator: true,
      };

      const stored = await this.store.loadSession(this.address);
      const record = stored ? SessionRecord.deserialize(stored) : new SessionRecord();
      record.promoteState(state);
      await this.store.storeSession(this.address, record.serialize());
      await this.store.saveIdentity(this.address, identityKey);
    });
  }
}
