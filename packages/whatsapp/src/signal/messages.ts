import { concat } from './bytes.js';
import { decodePublicKey, encodePublicKey } from './curve.js';
import { InvalidKeyError, InvalidMessageError } from './errors.js';
import { ProtoFields, ProtoWriter } from './protobuf.js';
import {
  CIPHERTEXT_VERSION,
  MAC_LENGTH,
  PROTOBUF_KEYS_PREFIXED,
  SENDER_SIGNING_KEY_PREFIXED,
} from './wire-choices.js';

/** High nibble: this message's version; low nibble: highest version we support. */
export const VERSION_BYTE = (CIPHERTEXT_VERSION << 4) | CIPHERTEXT_VERSION;

export const SIGNATURE_LENGTH = 64;

function checkVersion(bytes: Uint8Array): void {
  if (bytes.length === 0) throw new InvalidMessageError('empty message');
  if (bytes[0]! >> 4 !== CIPHERTEXT_VERSION) throw new InvalidMessageError('unsupported version ' + (bytes[0]! >> 4));
}

/** Keys are held as 33-byte encoded form; this is what goes in a protobuf field. */
function keyToWire(key: Uint8Array, prefixed: boolean): Uint8Array {
  const encoded = encodePublicKey(key);
  return prefixed ? encoded : encoded.subarray(1);
}

function keyFromWire(bytes: Uint8Array | undefined, prefixed: boolean, name: string): Uint8Array {
  if (!bytes) throw new InvalidMessageError('missing ' + name);
  try {
    if (prefixed) {
      decodePublicKey(bytes);
      return Uint8Array.from(bytes);
    }
    if (bytes.length !== 32) throw new InvalidKeyError('raw public key must be 32 bytes');
    return encodePublicKey(bytes);
  } catch (error) {
    throw new InvalidMessageError('bad ' + name + ': ' + (error as Error).message);
  }
}

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new InvalidMessageError('missing ' + name);
  return value;
}

// SignalMessage: version ‖ protobuf ‖ MAC.

export interface SignalMessage {
  ratchetKey: Uint8Array;
  counter: number;
  previousCounter: number;
  ciphertext: Uint8Array;
}

export interface ParsedSignalMessage extends SignalMessage {
  version: number;
  /** version byte ‖ serialised protobuf, exactly as received */
  versioned: Uint8Array;
  mac: Uint8Array;
}

/** version byte ‖ serialised SignalMessage, without the MAC. */
export function encodeSignalMessage(message: SignalMessage): Uint8Array {
  const body = new ProtoWriter()
    .bytesField(1, keyToWire(message.ratchetKey, PROTOBUF_KEYS_PREFIXED))
    .uint(2, message.counter)
    .uint(3, message.previousCounter)
    .bytesField(4, message.ciphertext)
    .finish();
  return concat(Uint8Array.of(VERSION_BYTE), body);
}

export function parseSignalMessage(bytes: Uint8Array): ParsedSignalMessage {
  checkVersion(bytes);
  if (bytes.length <= 1 + MAC_LENGTH) throw new InvalidMessageError('message too short');
  const versioned = bytes.slice(0, bytes.length - MAC_LENGTH);
  const fields = new ProtoFields(versioned.subarray(1));
  return {
    version: bytes[0]! >> 4,
    ratchetKey: keyFromWire(fields.bytes(1), PROTOBUF_KEYS_PREFIXED, 'ratchetKey'),
    counter: required(fields.uint32(2), 'counter'),
    previousCounter: fields.uint32(3) ?? 0,
    ciphertext: required(fields.bytes(4), 'ciphertext'),
    versioned,
    mac: bytes.slice(bytes.length - MAC_LENGTH),
  };
}

// PreKeySignalMessage: version ‖ protobuf.

export interface PreKeySignalMessage {
  preKeyId?: number;
  baseKey: Uint8Array;
  identityKey: Uint8Array;
  /** complete SignalMessage wire bytes */
  message: Uint8Array;
  registrationId: number;
  signedPreKeyId: number;
}

export function encodePreKeySignalMessage(message: PreKeySignalMessage): Uint8Array {
  const body = new ProtoWriter()
    .uint(1, message.preKeyId)
    .bytesField(2, keyToWire(message.baseKey, PROTOBUF_KEYS_PREFIXED))
    .bytesField(3, keyToWire(message.identityKey, PROTOBUF_KEYS_PREFIXED))
    .bytesField(4, message.message)
    .uint(5, message.registrationId)
    .uint(6, message.signedPreKeyId)
    .finish();
  return concat(Uint8Array.of(VERSION_BYTE), body);
}

export function parsePreKeySignalMessage(bytes: Uint8Array): PreKeySignalMessage {
  checkVersion(bytes);
  const fields = new ProtoFields(bytes.subarray(1));
  return {
    preKeyId: fields.uint32(1),
    baseKey: keyFromWire(fields.bytes(2), PROTOBUF_KEYS_PREFIXED, 'baseKey'),
    identityKey: keyFromWire(fields.bytes(3), PROTOBUF_KEYS_PREFIXED, 'identityKey'),
    message: required(fields.bytes(4), 'message'),
    registrationId: fields.uint32(5) ?? 0,
    signedPreKeyId: required(fields.uint32(6), 'signedPreKeyId'),
  };
}

// SenderKeyMessage: version ‖ protobuf ‖ signature(64).

export interface SenderKeyMessage {
  keyId: number;
  iteration: number;
  ciphertext: Uint8Array;
}

export interface ParsedSenderKeyMessage extends SenderKeyMessage {
  /** version byte ‖ serialised protobuf, exactly as received */
  versioned: Uint8Array;
  signature: Uint8Array;
}

export function encodeSenderKeyMessage(message: SenderKeyMessage): Uint8Array {
  const body = new ProtoWriter()
    .uint(1, message.keyId)
    .uint(2, message.iteration)
    .bytesField(3, message.ciphertext)
    .finish();
  return concat(Uint8Array.of(VERSION_BYTE), body);
}

export function parseSenderKeyMessage(bytes: Uint8Array): ParsedSenderKeyMessage {
  checkVersion(bytes);
  if (bytes.length <= 1 + SIGNATURE_LENGTH) throw new InvalidMessageError('message too short');
  const versioned = bytes.slice(0, bytes.length - SIGNATURE_LENGTH);
  const fields = new ProtoFields(versioned.subarray(1));
  return {
    keyId: required(fields.uint32(1), 'id'),
    iteration: required(fields.uint32(2), 'iteration'),
    ciphertext: required(fields.bytes(3), 'ciphertext'),
    versioned,
    signature: bytes.slice(bytes.length - SIGNATURE_LENGTH),
  };
}

// SenderKeyDistributionMessage: version ‖ protobuf.

export interface SenderKeyDistributionMessage {
  keyId: number;
  iteration: number;
  chainKey: Uint8Array;
  /** 33-byte encoded signing public key */
  signingKey: Uint8Array;
}

export function encodeSenderKeyDistributionMessage(message: SenderKeyDistributionMessage): Uint8Array {
  const body = new ProtoWriter()
    .uint(1, message.keyId)
    .uint(2, message.iteration)
    .bytesField(3, message.chainKey)
    .bytesField(4, keyToWire(message.signingKey, SENDER_SIGNING_KEY_PREFIXED))
    .finish();
  return concat(Uint8Array.of(VERSION_BYTE), body);
}

export function parseSenderKeyDistributionMessage(bytes: Uint8Array): SenderKeyDistributionMessage {
  checkVersion(bytes);
  const fields = new ProtoFields(bytes.subarray(1));
  const chainKey = required(fields.bytes(3), 'chainKey');
  if (chainKey.length !== 32) throw new InvalidMessageError('chainKey must be 32 bytes');
  return {
    keyId: required(fields.uint32(1), 'id'),
    iteration: required(fields.uint32(2), 'iteration'),
    chainKey,
    signingKey: keyFromWire(fields.bytes(4), SENDER_SIGNING_KEY_PREFIXED, 'signingKey'),
  };
}
