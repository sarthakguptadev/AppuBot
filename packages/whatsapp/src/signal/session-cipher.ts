import { concat, constantTimeEqual, bytesEqual } from './bytes.js';
import { aesCbcDecrypt, aesCbcEncrypt, hmacSha256 } from './crypto.js';
import { encodePublicKey, generateKeyPair } from './curve.js';
import { DuplicateMessageError, InvalidMessageError, NoSessionError } from './errors.js';
import { withLock } from './lock.js';
import {
  encodePreKeySignalMessage,
  encodeSignalMessage,
  parsePreKeySignalMessage,
  parseSignalMessage,
  type ParsedSignalMessage,
} from './messages.js';
import { deriveMessageKeys, nextChainKey, rootRatchet } from './ratchet.js';
import { buildResponderState, checkIdentity } from './session-builder.js';
import { SessionRecord, cloneSessionState, type Chain, type MessageKeys, type SessionState } from './session-state.js';
import type { SignalProtocolStore } from './storage.js';
import {
  MAC_COVERS_VERSION_BYTE,
  MAC_IDENTITY_LENGTH,
  MAC_IDENTITY_ORDER,
  MAC_LENGTH,
  MAX_RECEIVER_CHAINS,
  MAX_SKIP_PER_CHAIN,
  MAX_STORED_MESSAGE_KEYS_PER_CHAIN,
  PREVIOUS_COUNTER_SENT,
} from './wire-choices.js';

export interface EncryptResult {
  type: 'pkmsg' | 'msg';
  body: Uint8Array;
  remoteRegistrationId: number;
}

/** First MAC_LENGTH bytes of HMAC-SHA256 over identity ‖ identity ‖ [version ‖] SignalMessage. */
function computeMac(state: SessionState, sending: boolean, macKey: Uint8Array, versioned: Uint8Array): Uint8Array {
  let first: Uint8Array;
  let second: Uint8Array;
  if (MAC_IDENTITY_ORDER === 'sender-first') {
    [first, second] = sending ? [state.localIdentityKey, state.remoteIdentityKey] : [state.remoteIdentityKey, state.localIdentityKey];
  } else {
    [first, second] = state.initiator ? [state.localIdentityKey, state.remoteIdentityKey] : [state.remoteIdentityKey, state.localIdentityKey];
  }
  const form = (key: Uint8Array) => (MAC_IDENTITY_LENGTH === 33 ? key : key.subarray(1));
  const body = MAC_COVERS_VERSION_BYTE ? versioned : versioned.subarray(1);
  return hmacSha256(macKey, concat(form(first), form(second), body)).slice(0, MAC_LENGTH);
}

/** Stores keys for every index from the chain's position up to (not including) `until`. */
function skipMessageKeys(chain: Chain, until: number): void {
  if (until - chain.chainKey.index > MAX_SKIP_PER_CHAIN) throw new InvalidMessageError('too many skipped messages');
  while (chain.chainKey.index < until) {
    chain.messageKeys.push(deriveMessageKeys(chain.chainKey));
    chain.chainKey = nextChainKey(chain.chainKey);
  }
  if (chain.messageKeys.length > MAX_STORED_MESSAGE_KEYS_PER_CHAIN) {
    chain.messageKeys.splice(0, chain.messageKeys.length - MAX_STORED_MESSAGE_KEYS_PER_CHAIN);
  }
}

/** Finds the receiving chain for a ratchet key, doing a DH ratchet step when it is new ([DR] §3.5). */
function receivingChain(state: SessionState, theirRatchetKey: Uint8Array, previousCounter: number): Chain {
  const existing = state.receiverChains.find((chain) => bytesEqual(chain.ratchetKey, theirRatchetKey));
  if (existing) return existing;

  const current = state.receiverChains[state.receiverChains.length - 1];
  if (current) skipMessageKeys(current, previousCounter + 1);

  const ourPrivate = state.senderChain.ratchetPrivateKey;
  if (!ourPrivate) throw new NoSessionError('session has no sending ratchet key');
  const receiving = rootRatchet(state.rootKey, theirRatchetKey, ourPrivate);
  const chain: Chain = { ratchetKey: theirRatchetKey, chainKey: { index: 0, key: receiving.chainKey }, messageKeys: [] };
  state.receiverChains.push(chain);
  if (state.receiverChains.length > MAX_RECEIVER_CHAINS) state.receiverChains.shift();

  const sent = state.senderChain.chainKey.index;
  state.previousCounter = PREVIOUS_COUNTER_SENT === 'count' ? sent : Math.max(sent - 1, 0);
  const ours = generateKeyPair();
  const sending = rootRatchet(receiving.rootKey, theirRatchetKey, ours.privateKey);
  state.rootKey = sending.rootKey;
  state.senderChain = {
    ratchetKey: encodePublicKey(ours.publicKey),
    ratchetPrivateKey: ours.privateKey,
    chainKey: { index: 0, key: sending.chainKey },
    messageKeys: [],
  };
  return chain;
}

function messageKeysFor(chain: Chain, counter: number): MessageKeys {
  if (counter < chain.chainKey.index) {
    const at = chain.messageKeys.findIndex((keys) => keys.index === counter);
    if (at < 0) throw new DuplicateMessageError('message ' + counter + ' was already received or is too old');
    return chain.messageKeys.splice(at, 1)[0]!;
  }
  skipMessageKeys(chain, counter);
  const keys = deriveMessageKeys(chain.chainKey);
  chain.chainKey = nextChainKey(chain.chainKey);
  return keys;
}

/** Decrypts into `state`, which must be a scratch copy: it is mutated even when this throws. */
function decryptWithState(state: SessionState, message: ParsedSignalMessage): Uint8Array {
  const chain = receivingChain(state, message.ratchetKey, message.previousCounter);
  const keys = messageKeysFor(chain, message.counter);
  if (!constantTimeEqual(computeMac(state, false, keys.macKey, message.versioned), message.mac)) {
    throw new InvalidMessageError('bad MAC');
  }
  const plaintext = aesCbcDecrypt(keys.cipherKey, keys.iv, message.ciphertext);
  state.pendingPreKey = undefined;
  return plaintext;
}

/** Tries the current state, then each previous one; the state that decrypts becomes current. */
function decryptWithRecord(record: SessionRecord, message: ParsedSignalMessage): Uint8Array {
  const states = record.states();
  if (states.length === 0) throw new NoSessionError('no session');
  const errors: Error[] = [];
  for (let i = 0; i < states.length; i++) {
    const scratch = cloneSessionState(states[i]!);
    try {
      const plaintext = decryptWithState(scratch, message);
      record.commitState(i, scratch);
      return plaintext;
    } catch (error) {
      errors.push(error as Error);
    }
  }
  throw errors[0];
}

/** Encrypts and decrypts pairwise messages with one peer device. */
export class SessionCipher {
  constructor(
    private readonly store: SignalProtocolStore,
    private readonly address: string,
  ) {}

  private async loadRecord(): Promise<SessionRecord | undefined> {
    const bytes = await this.store.loadSession(this.address);
    return bytes && SessionRecord.deserialize(bytes);
  }

  async hasOpenSession(): Promise<boolean> {
    return Boolean((await this.loadRecord())?.current);
  }

  encrypt(plaintext: Uint8Array): Promise<EncryptResult> {
    return withLock(this.store, this.address, async () => {
      const record = await this.loadRecord();
      const state = record?.current;
      if (!record || !state) throw new NoSessionError('no session for ' + this.address);
      await checkIdentity(this.store, this.address, state.remoteIdentityKey);

      const chain = state.senderChain;
      const keys = deriveMessageKeys(chain.chainKey);
      const versioned = encodeSignalMessage({
        ratchetKey: chain.ratchetKey,
        counter: keys.index,
        previousCounter: state.previousCounter,
        ciphertext: aesCbcEncrypt(keys.cipherKey, keys.iv, plaintext),
      });
      const whisper = concat(versioned, computeMac(state, true, keys.macKey, versioned));
      chain.chainKey = nextChainKey(chain.chainKey);

      const pending = state.pendingPreKey;
      const body = pending
        ? encodePreKeySignalMessage({
            preKeyId: pending.preKeyId,
            baseKey: pending.baseKey,
            identityKey: state.localIdentityKey,
            message: whisper,
            registrationId: state.localRegistrationId,
            signedPreKeyId: pending.signedPreKeyId,
          })
        : whisper;
      await this.store.storeSession(this.address, record.serialize());
      return { type: pending ? 'pkmsg' : 'msg', body, remoteRegistrationId: state.remoteRegistrationId };
    });
  }

  /** Decrypts a SignalMessage (`msg`). */
  decryptWhisperMessage(bytes: Uint8Array): Promise<Uint8Array> {
    return withLock(this.store, this.address, async () => {
      const record = await this.loadRecord();
      if (!record) throw new NoSessionError('no session for ' + this.address);
      const message = parseSignalMessage(bytes);
      const plaintext = decryptWithRecord(record, message);
      const current = record.current;
      if (current) await checkIdentity(this.store, this.address, current.remoteIdentityKey);
      await this.store.storeSession(this.address, record.serialize());
      return plaintext;
    });
  }

  /** Decrypts a PreKeySignalMessage (`pkmsg`), building a responder session when it is a new one. */
  decryptPreKeyWhisperMessage(bytes: Uint8Array): Promise<Uint8Array> {
    return withLock(this.store, this.address, async () => {
      const message = parsePreKeySignalMessage(bytes);
      await checkIdentity(this.store, this.address, message.identityKey);
      const stored = await this.store.loadSession(this.address);
      const record = stored ? SessionRecord.deserialize(stored) : new SessionRecord();
      const inner = parseSignalMessage(message.message);

      let plaintext: Uint8Array;
      let usedPreKey: number | undefined;
      if (record.hasBaseKey(message.baseKey)) {
        plaintext = decryptWithRecord(record, inner);
      } else {
        const state = await buildResponderState(this.store, message);
        plaintext = decryptWithState(state, inner);
        record.promoteState(state);
        usedPreKey = message.preKeyId;
      }

      await this.store.storeSession(this.address, record.serialize());
      await this.store.saveIdentity(this.address, message.identityKey);
      if (usedPreKey !== undefined) await this.store.removePreKey(usedPreKey);
      return plaintext;
    });
  }
}
