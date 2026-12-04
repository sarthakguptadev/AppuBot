import { bytesEqual, randomBytes } from './bytes.js';
import { aesCbcDecrypt, aesCbcEncrypt, hkdf, hmacSha256 } from './crypto.js';
import { encodePublicKey, generateKeyPair, xeddsaSign, xeddsaVerify, type KeyPair } from './curve.js';
import { DuplicateMessageError, InvalidMessageError, NoSessionError } from './errors.js';
import { withLock } from './lock.js';
import {
  encodeSenderKeyDistributionMessage,
  encodeSenderKeyMessage,
  parseSenderKeyDistributionMessage,
  parseSenderKeyMessage,
} from './messages.js';
import { ProtoFields, ProtoWriter } from './protobuf.js';
import type { SenderKeyStore } from './storage.js';
import {
  INFO_SENDER_KEY,
  MAX_SENDER_KEY_FORWARD_JUMP,
  MAX_SENDER_KEY_STATES,
  MAX_SENDER_MESSAGE_KEYS,
  SENDER_CHAIN_KEY_SEED,
  SENDER_KEY_ID_BITS,
  SENDER_KEY_INITIAL_ITERATION,
  SENDER_KEY_SIGNATURE_COVERS_VERSION,
  SENDER_KEY_SPLIT,
  SENDER_MESSAGE_KEY_SEED,
} from './wire-choices.js';

/** Names one sender key: a group and a sender device. */
export class SenderKeyName {
  constructor(
    readonly groupId: string,
    readonly sender: { id: string; deviceId: number },
  ) {}

  /** Storage key; our own format. */
  serialize(): string {
    return this.groupId + '::' + this.sender.id + '::' + this.sender.deviceId;
  }

  toString(): string {
    return this.serialize();
  }

  equals(other: SenderKeyName | null | undefined): boolean {
    return !!other && other.serialize() === this.serialize();
  }
}

export interface SenderChainKey {
  iteration: number;
  seed: Uint8Array;
}

export interface SenderKeyState {
  keyId: number;
  chainKey: SenderChainKey;
  /** 33-byte encoded */
  signingPublicKey: Uint8Array;
  /** only on our own sending state */
  signingPrivateKey?: Uint8Array;
  /** skipped message keys kept as seeds */
  messageKeys: SenderChainKey[];
}

const messageSeed = (chainKey: SenderChainKey): Uint8Array => hmacSha256(chainKey.seed, Uint8Array.of(SENDER_MESSAGE_KEY_SEED));
const nextSenderChainKey = (chainKey: SenderChainKey): SenderChainKey => ({
  iteration: chainKey.iteration + 1,
  seed: hmacSha256(chainKey.seed, Uint8Array.of(SENDER_CHAIN_KEY_SEED)),
});

/** kdf.md row 8. */
function expandSenderMessageKey(seed: Uint8Array): { iv: Uint8Array; cipherKey: Uint8Array } {
  const out = hkdf(seed, new Uint8Array(32), INFO_SENDER_KEY, 48);
  return SENDER_KEY_SPLIT === 'iv-first'
    ? { iv: out.slice(0, 16), cipherKey: out.slice(16, 48) }
    : { cipherKey: out.slice(0, 32), iv: out.slice(32, 48) };
}

/** All sender-key states for one (group, sender), newest first. Serialised as SenderKeyRecordStructure. */
export class SenderKeyRecord {
  states: SenderKeyState[] = [];

  isEmpty(): boolean {
    return this.states.length === 0;
  }

  /** By key id, or the newest state when no id is given. */
  getSenderKeyState(keyId?: number): SenderKeyState | undefined {
    return keyId === undefined ? this.states[0] : this.states.find((state) => state.keyId === keyId);
  }

  /** Adds a receiving state. A state with the same id and signing key is kept as it is: it already reaches every iteration the new one does. */
  addSenderKeyState(keyId: number, iteration: number, chainKey: Uint8Array, signingPublicKey: Uint8Array): void {
    const existing = this.getSenderKeyState(keyId);
    if (existing && bytesEqual(existing.signingPublicKey, signingPublicKey)) return;
    this.states = this.states.filter((state) => state.keyId !== keyId);
    this.states.unshift({ keyId, chainKey: { iteration, seed: chainKey }, signingPublicKey, messageKeys: [] });
    this.states.length = Math.min(this.states.length, MAX_SENDER_KEY_STATES);
  }

  /** Replaces every state with our own sending state. */
  setSenderKeyState(keyId: number, iteration: number, chainKey: Uint8Array, signingKeyPair: KeyPair): void {
    this.states = [
      {
        keyId,
        chainKey: { iteration, seed: chainKey },
        signingPublicKey: encodePublicKey(signingKeyPair.publicKey),
        signingPrivateKey: signingKeyPair.privateKey,
        messageKeys: [],
      },
    ];
  }

  replaceState(state: SenderKeyState): void {
    this.states = this.states.map((existing) => (existing.keyId === state.keyId ? state : existing));
  }

  serialize(): Uint8Array {
    const record = new ProtoWriter();
    for (const state of this.states) {
      const w = new ProtoWriter()
        .uint(1, state.keyId)
        .bytesField(2, new ProtoWriter().uint(1, state.chainKey.iteration).bytesField(2, state.chainKey.seed).finish())
        .bytesField(3, new ProtoWriter().bytesField(1, state.signingPublicKey).bytesField(2, state.signingPrivateKey).finish());
      for (const key of state.messageKeys) w.bytesField(4, new ProtoWriter().uint(1, key.iteration).bytesField(2, key.seed).finish());
      record.bytesField(1, w.finish());
    }
    return record.finish();
  }

  static deserialize(bytes: Uint8Array): SenderKeyRecord {
    const record = new SenderKeyRecord();
    record.states = new ProtoFields(bytes).repeatedBytes(1).map((entry) => {
      const f = new ProtoFields(entry);
      const chain = new ProtoFields(f.bytes(2) ?? new Uint8Array(0));
      const signing = new ProtoFields(f.bytes(3) ?? new Uint8Array(0));
      const seed = chain.bytes(2);
      const signingPublicKey = signing.bytes(1);
      if (!seed || !signingPublicKey) throw new InvalidMessageError('stored sender key is incomplete');
      return {
        keyId: f.uint32(1) ?? 0,
        chainKey: { iteration: chain.uint32(1) ?? 0, seed },
        signingPublicKey,
        signingPrivateKey: signing.bytes(2),
        messageKeys: f.repeatedBytes(4).map((k) => {
          const key = new ProtoFields(k);
          return { iteration: key.uint32(1) ?? 0, seed: key.bytes(2) ?? new Uint8Array(0) };
        }),
      };
    });
    return record;
  }
}

async function loadRecord(store: SenderKeyStore, name: SenderKeyName): Promise<SenderKeyRecord> {
  const bytes = await store.loadSenderKey(name.serialize());
  return bytes ? SenderKeyRecord.deserialize(bytes) : new SenderKeyRecord();
}

function generateSenderKeyId(): number {
  const bytes = randomBytes(4);
  const value = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  return value % 2 ** SENDER_KEY_ID_BITS;
}

/** Creates our sending key for a group and reads distribution messages from other members. */
export class GroupSessionBuilder {
  constructor(private readonly store: SenderKeyStore) {}

  /** Returns the distribution message (version ‖ protobuf) for our current sending state, creating one if needed. */
  create(name: SenderKeyName): Promise<Uint8Array> {
    return withLock(this.store, 'sender-key:' + name.serialize(), async () => {
      const record = await loadRecord(this.store, name);
      let state = record.getSenderKeyState();
      if (!state?.signingPrivateKey) {
        record.setSenderKeyState(generateSenderKeyId(), SENDER_KEY_INITIAL_ITERATION, randomBytes(32), generateKeyPair());
        await this.store.storeSenderKey(name.serialize(), record.serialize());
        state = record.getSenderKeyState()!;
      }
      return encodeSenderKeyDistributionMessage({
        keyId: state.keyId,
        iteration: state.chainKey.iteration,
        chainKey: state.chainKey.seed,
        signingKey: state.signingPublicKey,
      });
    });
  }

  process(name: SenderKeyName, distributionMessage: Uint8Array): Promise<void> {
    return withLock(this.store, 'sender-key:' + name.serialize(), async () => {
      const message = parseSenderKeyDistributionMessage(distributionMessage);
      const record = await loadRecord(this.store, name);
      record.addSenderKeyState(message.keyId, message.iteration, message.chainKey, message.signingKey);
      await this.store.storeSenderKey(name.serialize(), record.serialize());
    });
  }
}

/** Encrypts and decrypts SenderKeyMessages (`skmsg`) for one (group, sender). */
export class GroupCipher {
  constructor(
    private readonly store: SenderKeyStore,
    private readonly name: SenderKeyName,
  ) {}

  encrypt(plaintext: Uint8Array): Promise<Uint8Array> {
    return withLock(this.store, 'sender-key:' + this.name.serialize(), async () => {
      const record = await loadRecord(this.store, this.name);
      const state = record.getSenderKeyState();
      if (!state?.signingPrivateKey) throw new NoSessionError('no sending key for ' + this.name.serialize());
      const { iv, cipherKey } = expandSenderMessageKey(messageSeed(state.chainKey));
      const versioned = encodeSenderKeyMessage({
        keyId: state.keyId,
        iteration: state.chainKey.iteration,
        ciphertext: aesCbcEncrypt(cipherKey, iv, plaintext),
      });
      const signature = xeddsaSign(state.signingPrivateKey, SENDER_KEY_SIGNATURE_COVERS_VERSION ? versioned : versioned.subarray(1));
      state.chainKey = nextSenderChainKey(state.chainKey);
      await this.store.storeSenderKey(this.name.serialize(), record.serialize());
      const out = new Uint8Array(versioned.length + signature.length);
      out.set(versioned, 0);
      out.set(signature, versioned.length);
      return out;
    });
  }

  decrypt(bytes: Uint8Array): Promise<Uint8Array> {
    return withLock(this.store, 'sender-key:' + this.name.serialize(), async () => {
      const message = parseSenderKeyMessage(bytes);
      const record = await loadRecord(this.store, this.name);
      const stored = record.getSenderKeyState(message.keyId);
      if (!stored) throw new NoSessionError('no sender key ' + message.keyId + ' for ' + this.name.serialize());
      const signed = SENDER_KEY_SIGNATURE_COVERS_VERSION ? message.versioned : message.versioned.subarray(1);
      if (!xeddsaVerify(stored.signingPublicKey, signed, message.signature)) throw new InvalidMessageError('bad sender-key signature');

      const state = structuredClone(stored);
      let seed: Uint8Array;
      if (message.iteration < state.chainKey.iteration) {
        const at = state.messageKeys.findIndex((key) => key.iteration === message.iteration);
        if (at < 0) throw new DuplicateMessageError('iteration ' + message.iteration + ' was already received or is too old');
        seed = state.messageKeys.splice(at, 1)[0]!.seed;
      } else {
        if (message.iteration - state.chainKey.iteration > MAX_SENDER_KEY_FORWARD_JUMP) {
          throw new InvalidMessageError('sender-key iteration too far ahead');
        }
        while (state.chainKey.iteration < message.iteration) {
          state.messageKeys.push({ iteration: state.chainKey.iteration, seed: messageSeed(state.chainKey) });
          state.chainKey = nextSenderChainKey(state.chainKey);
        }
        if (state.messageKeys.length > MAX_SENDER_MESSAGE_KEYS) state.messageKeys.splice(0, state.messageKeys.length - MAX_SENDER_MESSAGE_KEYS);
        seed = messageSeed(state.chainKey);
        state.chainKey = nextSenderChainKey(state.chainKey);
      }

      const { iv, cipherKey } = expandSenderMessageKey(seed);
      const plaintext = aesCbcDecrypt(cipherKey, iv, message.ciphertext);
      record.replaceState(state);
      await this.store.storeSenderKey(this.name.serialize(), record.serialize());
      return plaintext;
    });
  }
}
