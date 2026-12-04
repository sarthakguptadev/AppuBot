import { bytesEqual } from './bytes.js';
import { InvalidMessageError } from './errors.js';
import { ProtoFields, ProtoWriter } from './protobuf.js';
import { MAX_PREVIOUS_SESSIONS } from './wire-choices.js';

export interface ChainKey {
  index: number;
  key: Uint8Array;
}

/** Expanded keys for one message (kdf.md row 5). */
export interface MessageKeys {
  index: number;
  cipherKey: Uint8Array;
  macKey: Uint8Array;
  iv: Uint8Array;
}

export interface Chain {
  /** 33-byte encoded ratchet public key: ours on the sending chain, theirs on a receiving chain */
  ratchetKey: Uint8Array;
  /** only on the sending chain */
  ratchetPrivateKey?: Uint8Array;
  chainKey: ChainKey;
  /** skipped keys kept for out-of-order messages */
  messageKeys: MessageKeys[];
}

export interface PendingPreKey {
  preKeyId?: number;
  signedPreKeyId: number;
  baseKey: Uint8Array;
}

/** One ratchet session with a peer device; field numbers follow WhatsApp's SessionStructure. */
export interface SessionState {
  version: number;
  localIdentityKey: Uint8Array;
  remoteIdentityKey: Uint8Array;
  rootKey: Uint8Array;
  /** value we put in previousCounter on outgoing messages */
  previousCounter: number;
  senderChain: Chain;
  /** oldest first; the last one is the current receiving chain */
  receiverChains: Chain[];
  pendingPreKey?: PendingPreKey;
  remoteRegistrationId: number;
  localRegistrationId: number;
  aliceBaseKey: Uint8Array;
  /** true when we built this session from a bundle; local only (field 50 is ours) */
  initiator: boolean;
}

function writeChain(chain: Chain): Uint8Array {
  const w = new ProtoWriter()
    .bytesField(1, chain.ratchetKey)
    .bytesField(2, chain.ratchetPrivateKey)
    .bytesField(3, new ProtoWriter().uint(1, chain.chainKey.index).bytesField(2, chain.chainKey.key).finish());
  for (const keys of chain.messageKeys) {
    w.bytesField(
      4,
      new ProtoWriter().uint(1, keys.index).bytesField(2, keys.cipherKey).bytesField(3, keys.macKey).bytesField(4, keys.iv).finish(),
    );
  }
  return w.finish();
}

function need<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new InvalidMessageError('stored session is missing ' + name);
  return value;
}

function readChain(bytes: Uint8Array): Chain {
  const f = new ProtoFields(bytes);
  const chainKey = new ProtoFields(need(f.bytes(3), 'chainKey'));
  return {
    ratchetKey: need(f.bytes(1), 'ratchetKey'),
    ratchetPrivateKey: f.bytes(2),
    chainKey: { index: chainKey.uint32(1) ?? 0, key: need(chainKey.bytes(2), 'chain key') },
    messageKeys: f.repeatedBytes(4).map((entry) => {
      const k = new ProtoFields(entry);
      return {
        index: k.uint32(1) ?? 0,
        cipherKey: need(k.bytes(2), 'cipherKey'),
        macKey: need(k.bytes(3), 'macKey'),
        iv: need(k.bytes(4), 'iv'),
      };
    }),
  };
}

export function serializeSessionState(state: SessionState): Uint8Array {
  const w = new ProtoWriter()
    .uint(1, state.version)
    .bytesField(2, state.localIdentityKey)
    .bytesField(3, state.remoteIdentityKey)
    .bytesField(4, state.rootKey)
    .uint(5, state.previousCounter)
    .bytesField(6, writeChain(state.senderChain));
  for (const chain of state.receiverChains) w.bytesField(7, writeChain(chain));
  if (state.pendingPreKey) {
    const p = state.pendingPreKey;
    w.bytesField(9, new ProtoWriter().uint(1, p.preKeyId).bytesField(2, p.baseKey).uint(3, p.signedPreKeyId).finish());
  }
  return w
    .uint(10, state.remoteRegistrationId)
    .uint(11, state.localRegistrationId)
    .bytesField(13, state.aliceBaseKey)
    .bool(50, state.initiator)
    .finish();
}

export function deserializeSessionState(bytes: Uint8Array): SessionState {
  const f = new ProtoFields(bytes);
  const pending = f.bytes(9);
  let pendingPreKey: PendingPreKey | undefined;
  if (pending) {
    const p = new ProtoFields(pending);
    pendingPreKey = { preKeyId: p.uint32(1), baseKey: need(p.bytes(2), 'pending baseKey'), signedPreKeyId: p.int32(3) ?? 0 };
  }
  return {
    version: f.uint32(1) ?? 3,
    localIdentityKey: need(f.bytes(2), 'localIdentityPublic'),
    remoteIdentityKey: need(f.bytes(3), 'remoteIdentityPublic'),
    rootKey: need(f.bytes(4), 'rootKey'),
    previousCounter: f.uint32(5) ?? 0,
    senderChain: readChain(need(f.bytes(6), 'senderChain')),
    receiverChains: f.repeatedBytes(7).map(readChain),
    pendingPreKey,
    remoteRegistrationId: f.uint32(10) ?? 0,
    localRegistrationId: f.uint32(11) ?? 0,
    aliceBaseKey: need(f.bytes(13), 'aliceBaseKey'),
    initiator: f.bool(50) ?? false,
  };
}

export function cloneSessionState(state: SessionState): SessionState {
  return structuredClone(state);
}

/** All sessions with one peer device: the current one and older ones kept for late messages. */
export class SessionRecord {
  current?: SessionState;
  previous: SessionState[] = [];

  /** Current first, then previous states newest first. */
  states(): SessionState[] {
    return this.current ? [this.current, ...this.previous] : [...this.previous];
  }

  /** A new session becomes current; the old current moves to the head of the previous list. */
  promoteState(state: SessionState): void {
    if (this.current) this.previous.unshift(this.current);
    this.current = state;
    this.previous.length = Math.min(this.previous.length, MAX_PREVIOUS_SESSIONS);
  }

  /** Replaces the state at `index` of states() with `state` and makes it current. */
  commitState(index: number, state: SessionState): void {
    if (index === 0 && this.current) {
      this.current = state;
      return;
    }
    this.previous.splice(this.current ? index - 1 : index, 1);
    this.promoteState(state);
  }

  hasBaseKey(baseKey: Uint8Array): boolean {
    return this.states().some((state) => bytesEqual(state.aliceBaseKey, baseKey));
  }

  serialize(): Uint8Array {
    const w = new ProtoWriter();
    if (this.current) w.bytesField(1, serializeSessionState(this.current));
    for (const state of this.previous) w.bytesField(2, serializeSessionState(state));
    return w.finish();
  }

  static deserialize(bytes: Uint8Array): SessionRecord {
    const f = new ProtoFields(bytes);
    const record = new SessionRecord();
    const current = f.bytes(1);
    if (current) record.current = deserializeSessionState(current);
    record.previous = f.repeatedBytes(2).map(deserializeSessionState);
    return record;
  }
}
