import { bytesEqual, fromBase64, toBase64 } from './bytes.js';
import { decodePublicKey, encodePublicKey, type KeyPair } from './curve.js';
import { InvalidMessageError } from './errors.js';
import type { SignedPreKey } from './keyhelper.js';
import { ProtoFields, ProtoWriter } from './protobuf.js';

/**
 * Everything the protocol code reads and writes. Session and sender-key records are opaque bytes
 * produced by SessionRecord.serialize and SenderKeyRecord.serialize.
 */
export interface SignalProtocolStore {
  getIdentityKeyPair(): Promise<KeyPair>;
  getLocalRegistrationId(): Promise<number>;
  /** last identity key seen for the address, 33-byte encoded */
  loadIdentity(address: string): Promise<Uint8Array | undefined>;
  saveIdentity(address: string, identityKey: Uint8Array): Promise<unknown>;
  loadPreKey(keyId: number): Promise<KeyPair | undefined>;
  removePreKey(keyId: number): Promise<void>;
  loadSignedPreKey(keyId: number): Promise<SignedPreKey | undefined>;
  loadSession(address: string): Promise<Uint8Array | undefined>;
  storeSession(address: string, record: Uint8Array): Promise<void>;
  removeSession(address: string): Promise<void>;
  loadSenderKey(name: string): Promise<Uint8Array | undefined>;
  storeSenderKey(name: string, record: Uint8Array): Promise<void>;
}

export type SenderKeyStore = Pick<SignalProtocolStore, 'loadSenderKey' | 'storeSenderKey'>;

// Key records as WhatsApp's storage structures (IdentityKeyPairStructure, PreKeyRecordStructure,
// SignedPreKeyRecordStructure). Public keys are written in the 33-byte form; both forms are read.

function readPublic(bytes: Uint8Array | undefined): Uint8Array {
  if (!bytes) throw new InvalidMessageError('stored key is missing its public key');
  return bytes.length === 33 ? decodePublicKey(bytes) : Uint8Array.from(bytes);
}

function readPrivate(bytes: Uint8Array | undefined): Uint8Array {
  if (!bytes || bytes.length !== 32) throw new InvalidMessageError('stored key is missing its private key');
  return bytes;
}

export function serializeIdentityKeyPair(keyPair: KeyPair): Uint8Array {
  return new ProtoWriter().bytesField(1, encodePublicKey(keyPair.publicKey)).bytesField(2, keyPair.privateKey).finish();
}

export function deserializeIdentityKeyPair(bytes: Uint8Array): KeyPair {
  const f = new ProtoFields(bytes);
  return { publicKey: readPublic(f.bytes(1)), privateKey: readPrivate(f.bytes(2)) };
}

export function serializePreKey(keyId: number, keyPair: KeyPair): Uint8Array {
  return new ProtoWriter()
    .uint(1, keyId)
    .bytesField(2, encodePublicKey(keyPair.publicKey))
    .bytesField(3, keyPair.privateKey)
    .finish();
}

export function deserializePreKey(bytes: Uint8Array): { keyId: number; keyPair: KeyPair } {
  const f = new ProtoFields(bytes);
  return { keyId: f.uint32(1) ?? 0, keyPair: { publicKey: readPublic(f.bytes(2)), privateKey: readPrivate(f.bytes(3)) } };
}

export function serializeSignedPreKey(signedPreKey: SignedPreKey): Uint8Array {
  return new ProtoWriter()
    .uint(1, signedPreKey.keyId)
    .bytesField(2, encodePublicKey(signedPreKey.keyPair.publicKey))
    .bytesField(3, signedPreKey.keyPair.privateKey)
    .bytesField(4, signedPreKey.signature)
    .fixed64(5, signedPreKey.timestamp)
    .finish();
}

export function deserializeSignedPreKey(bytes: Uint8Array): SignedPreKey {
  const f = new ProtoFields(bytes);
  return {
    keyId: f.uint32(1) ?? 0,
    keyPair: { publicKey: readPublic(f.bytes(2)), privateKey: readPrivate(f.bytes(3)) },
    signature: f.bytes(4) ?? new Uint8Array(0),
    timestamp: f.uint64(5),
  };
}

export interface InMemorySignalStoreJSON {
  identityKeyPair: string;
  registrationId: number;
  preKeys: Record<string, string>;
  signedPreKeys: Record<string, string>;
  identities: Record<string, string>;
  sessions: Record<string, string>;
  senderKeys: Record<string, string>;
}

const mapToJSON = (map: Map<string | number, Uint8Array>): Record<string, string> =>
  Object.fromEntries([...map].map(([key, value]) => [String(key), toBase64(value)]));

/** A SignalProtocolStore held in memory; toJSON/fromJSON give a persistable snapshot. */
export class InMemorySignalStore implements SignalProtocolStore {
  private readonly preKeys = new Map<number, Uint8Array>();
  private readonly signedPreKeys = new Map<number, Uint8Array>();
  private readonly identities = new Map<string, Uint8Array>();
  private readonly sessions = new Map<string, Uint8Array>();
  private readonly senderKeys = new Map<string, Uint8Array>();

  constructor(
    private readonly identityKeyPair: KeyPair,
    private readonly registrationId: number,
  ) {}

  async getIdentityKeyPair(): Promise<KeyPair> {
    return this.identityKeyPair;
  }

  async getLocalRegistrationId(): Promise<number> {
    return this.registrationId;
  }

  async loadIdentity(address: string): Promise<Uint8Array | undefined> {
    return this.identities.get(address);
  }

  async saveIdentity(address: string, identityKey: Uint8Array): Promise<void> {
    const known = this.identities.get(address);
    if (!known || !bytesEqual(known, identityKey)) this.identities.set(address, Uint8Array.from(identityKey));
  }

  async storePreKey(keyId: number, keyPair: KeyPair): Promise<void> {
    this.preKeys.set(keyId, serializePreKey(keyId, keyPair));
  }

  async loadPreKey(keyId: number): Promise<KeyPair | undefined> {
    const bytes = this.preKeys.get(keyId);
    return bytes && deserializePreKey(bytes).keyPair;
  }

  async removePreKey(keyId: number): Promise<void> {
    this.preKeys.delete(keyId);
  }

  async storeSignedPreKey(signedPreKey: SignedPreKey): Promise<void> {
    this.signedPreKeys.set(signedPreKey.keyId, serializeSignedPreKey(signedPreKey));
  }

  async loadSignedPreKey(keyId: number): Promise<SignedPreKey | undefined> {
    const bytes = this.signedPreKeys.get(keyId);
    return bytes && deserializeSignedPreKey(bytes);
  }

  async removeSignedPreKey(keyId: number): Promise<void> {
    this.signedPreKeys.delete(keyId);
  }

  async loadSession(address: string): Promise<Uint8Array | undefined> {
    return this.sessions.get(address);
  }

  async storeSession(address: string, record: Uint8Array): Promise<void> {
    this.sessions.set(address, Uint8Array.from(record));
  }

  async removeSession(address: string): Promise<void> {
    this.sessions.delete(address);
  }

  async loadSenderKey(name: string): Promise<Uint8Array | undefined> {
    return this.senderKeys.get(name);
  }

  async storeSenderKey(name: string, record: Uint8Array): Promise<void> {
    this.senderKeys.set(name, Uint8Array.from(record));
  }

  toJSON(): InMemorySignalStoreJSON {
    return {
      identityKeyPair: toBase64(serializeIdentityKeyPair(this.identityKeyPair)),
      registrationId: this.registrationId,
      preKeys: mapToJSON(this.preKeys),
      signedPreKeys: mapToJSON(this.signedPreKeys),
      identities: mapToJSON(this.identities),
      sessions: mapToJSON(this.sessions),
      senderKeys: mapToJSON(this.senderKeys),
    };
  }

  static fromJSON(json: InMemorySignalStoreJSON): InMemorySignalStore {
    const store = new InMemorySignalStore(deserializeIdentityKeyPair(fromBase64(json.identityKeyPair)), json.registrationId);
    for (const [k, v] of Object.entries(json.preKeys)) store.preKeys.set(Number(k), fromBase64(v));
    for (const [k, v] of Object.entries(json.signedPreKeys)) store.signedPreKeys.set(Number(k), fromBase64(v));
    for (const [k, v] of Object.entries(json.identities)) store.identities.set(k, fromBase64(v));
    for (const [k, v] of Object.entries(json.sessions)) store.sessions.set(k, fromBase64(v));
    for (const [k, v] of Object.entries(json.senderKeys)) store.senderKeys.set(k, fromBase64(v));
    return store;
  }
}
