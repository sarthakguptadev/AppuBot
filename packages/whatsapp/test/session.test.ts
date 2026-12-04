import { describe, expect, it } from 'vitest';
import { bytesEqual } from '../src/signal/bytes.js';
import { DuplicateMessageError, InvalidKeyError, InvalidMessageError, NoSessionError } from '../src/signal/errors.js';
import { VERSION_BYTE, encodePreKeySignalMessage, parsePreKeySignalMessage, parseSignalMessage } from '../src/signal/messages.js';
import { SessionBuilder } from '../src/signal/session-builder.js';
import { SessionCipher } from '../src/signal/session-cipher.js';
import { SessionRecord } from '../src/signal/session-state.js';
import type { InMemorySignalStore } from '../src/signal/storage.js';
import { MAX_SKIP_PER_CHAIN } from '../src/signal/wire-choices.js';
import { makeDevice, reload, str, text } from './helpers.js';

const ALICE = 'alice.1';
const BOB = 'bob.1';

/** Alice and Bob with a session Alice started from Bob's bundle. */
async function pair(preKeyId: number | null = 1) {
  const alice = await makeDevice();
  const bob = await makeDevice();
  await new SessionBuilder(alice.store, BOB).processPreKeyBundle(bob.bundle(preKeyId));
  return { alice, bob };
}

function cipherPair(aliceStore: InMemorySignalStore, bobStore: InMemorySignalStore) {
  return { a: new SessionCipher(aliceStore, BOB), b: new SessionCipher(bobStore, ALICE) };
}

async function receive(cipher: SessionCipher, message: { type: 'pkmsg' | 'msg'; body: Uint8Array }) {
  return str(message.type === 'pkmsg' ? await cipher.decryptPreKeyWhisperMessage(message.body) : await cipher.decryptWhisperMessage(message.body));
}

function ratchetKeyOf(message: { type: 'pkmsg' | 'msg'; body: Uint8Array }) {
  const inner = message.type === 'pkmsg' ? parsePreKeySignalMessage(message.body).message : message.body;
  return parseSignalMessage(inner);
}

describe('session setup', () => {
  it('rejects a bundle whose signed prekey signature is wrong', async () => {
    const alice = await makeDevice();
    const bob = await makeDevice();
    const bundle = bob.bundle();
    bundle.signedPreKey.signature = Uint8Array.from(bundle.signedPreKey.signature);
    bundle.signedPreKey.signature[10] ^= 1;
    await expect(new SessionBuilder(alice.store, BOB).processPreKeyBundle(bundle)).rejects.toBeInstanceOf(InvalidKeyError);
    expect(await alice.store.loadSession(BOB)).toBeUndefined();
  });

  it('first message is a pkmsg carrying the prekey ids, base key, identity and registration id', async () => {
    const { alice, bob } = await pair(2);
    const { a, b } = cipherPair(alice.store, bob.store);
    const first = await a.encrypt(text('hello bob'));
    expect(first.type).toBe('pkmsg');
    expect(first.body[0]).toBe(VERSION_BYTE);
    const pk = parsePreKeySignalMessage(first.body);
    expect(pk.preKeyId).toBe(2);
    expect(pk.signedPreKeyId).toBe(1);
    expect(pk.registrationId).toBe(alice.registrationId);
    expect(pk.identityKey.length).toBe(33);
    expect(pk.baseKey[0]).toBe(5);
    expect(await receive(b, first)).toBe('hello bob');
    expect(await bob.store.loadPreKey(2)).toBeUndefined();
    expect(await bob.store.loadPreKey(1)).toBeDefined();
    const bobRecord = SessionRecord.deserialize((await bob.store.loadSession(ALICE))!);
    expect(bobRecord.current!.remoteRegistrationId).toBe(alice.registrationId);
    expect(bytesEqual(bobRecord.current!.aliceBaseKey, pk.baseKey)).toBe(true);
  });

  it('works without a one-time prekey', async () => {
    const { alice, bob } = await pair(null);
    const { a, b } = cipherPair(alice.store, bob.store);
    const first = await a.encrypt(text('no opk'));
    expect(parsePreKeySignalMessage(first.body).preKeyId).toBeUndefined();
    expect(await receive(b, first)).toBe('no opk');
    const reply = await b.encrypt(text('got it'));
    expect(reply.type).toBe('msg');
    expect(await receive(a, reply)).toBe('got it');
  });

  it('fails when the referenced one-time prekey is missing, and stores nothing', async () => {
    const { alice, bob } = await pair(3);
    await bob.store.removePreKey(3);
    const first = await new SessionCipher(alice.store, BOB).encrypt(text('x'));
    await expect(new SessionCipher(bob.store, ALICE).decryptPreKeyWhisperMessage(first.body)).rejects.toBeInstanceOf(InvalidKeyError);
    expect(await bob.store.loadSession(ALICE)).toBeUndefined();
  });

  it('keeps sending pkmsg until the peer replies, and the peer reuses the session for each', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    const m1 = await a.encrypt(text('one'));
    const m2 = await a.encrypt(text('two'));
    expect(m2.type).toBe('pkmsg');
    expect(await receive(b, m1)).toBe('one');
    expect(await receive(b, m2)).toBe('two');
    expect(SessionRecord.deserialize((await bob.store.loadSession(ALICE))!).previous.length).toBe(0);
    expect(await receive(a, await b.encrypt(text('reply')))).toBe('reply');
    expect((await a.encrypt(text('three'))).type).toBe('msg');
  });

  it('rejects a message with no session and an unknown version byte', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    const first = await a.encrypt(text('x'));
    await expect(b.decryptWhisperMessage(parsePreKeySignalMessage(first.body).message)).rejects.toBeInstanceOf(NoSessionError);
    const wrongVersion = Uint8Array.from(first.body);
    wrongVersion[0] = 0x22;
    await expect(b.decryptPreKeyWhisperMessage(wrongVersion)).rejects.toBeInstanceOf(InvalidMessageError);
  });
});

describe('Alice and Bob conversation', () => {
  it('exchanges many messages both ways with the DH ratchet turning', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    const ratchetKeys = new Set<string>();
    for (let round = 0; round < 12; round++) {
      const [sender, receiver] = round % 2 === 0 ? [a, b] : [b, a];
      const burst = 1 + (round % 3);
      for (let i = 0; i < burst; i++) {
        const body = 'round ' + round + ' message ' + i;
        const message = await sender.encrypt(text(body));
        const parsed = ratchetKeyOf(message);
        expect(parsed.counter).toBe(i);
        ratchetKeys.add(Buffer.from(parsed.ratchetKey).toString('hex'));
        expect(await receive(receiver, message)).toBe(body);
      }
    }
    expect(ratchetKeys.size).toBe(12);
  });

  it('puts the last index of the previous chain in previousCounter', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    for (const m of ['1', '2', '3']) await receive(b, await a.encrypt(text(m)));
    await receive(a, await b.encrypt(text('reply')));
    const next = await a.encrypt(text('4'));
    expect(ratchetKeyOf(next).previousCounter).toBe(2);
    expect(ratchetKeyOf(next).counter).toBe(0);
  });

  it('decrypts out of order within a chain and across a ratchet step', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    await receive(b, await a.encrypt(text('hello')));
    await receive(a, await b.encrypt(text('hi')));

    const chain1 = [];
    for (let i = 0; i < 5; i++) chain1.push(await a.encrypt(text('c1-' + i)));
    for (const i of [4, 1, 3]) expect(await receive(b, chain1[i])).toBe('c1-' + i);

    // Bob replies, Alice turns her ratchet and sends on a new chain.
    await receive(a, await b.encrypt(text('turn')));
    const chain2 = [];
    for (let i = 0; i < 3; i++) chain2.push(await a.encrypt(text('c2-' + i)));
    expect(bytesEqual(ratchetKeyOf(chain2[0]).ratchetKey, ratchetKeyOf(chain1[0]).ratchetKey)).toBe(false);

    expect(await receive(b, chain2[2])).toBe('c2-2');
    expect(await receive(b, chain1[0])).toBe('c1-0');
    expect(await receive(b, chain2[0])).toBe('c2-0');
    expect(await receive(b, chain1[2])).toBe('c1-2');
    expect(await receive(b, chain2[1])).toBe('c2-1');
  });

  it('keeps keys for messages the peer sent on its previous chain but we never saw', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    await receive(b, await a.encrypt(text('hello')));
    const reply1 = await b.encrypt(text('r1'));
    const reply2 = await b.encrypt(text('r2'));
    await receive(a, reply1);
    await receive(b, await a.encrypt(text('turn')));
    const reply3 = await b.encrypt(text('r3'));
    expect(ratchetKeyOf(reply3).previousCounter).toBe(1);
    expect(await receive(a, reply3)).toBe('r3');
    expect(await receive(a, reply2)).toBe('r2');
  });

  it('rejects a replayed message and a replayed pkmsg', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    const first = await a.encrypt(text('first'));
    await receive(b, first);
    await expect(receive(b, first)).rejects.toBeInstanceOf(DuplicateMessageError);
    await receive(a, await b.encrypt(text('reply')));
    const m = await a.encrypt(text('again'));
    await receive(b, m);
    await expect(receive(b, m)).rejects.toBeInstanceOf(DuplicateMessageError);
    // a skipped key is used once only
    const m1 = await a.encrypt(text('1'));
    const m2 = await a.encrypt(text('2'));
    await receive(b, m2);
    await receive(b, m1);
    await expect(receive(b, m1)).rejects.toBeInstanceOf(DuplicateMessageError);
  });

  it('rejects a tampered MAC or ciphertext without changing the session', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    await receive(b, await a.encrypt(text('hello')));
    await receive(a, await b.encrypt(text('hi')));
    const m = await a.encrypt(text('secret'));
    const before = await bob.store.loadSession(ALICE);

    const badMac = Uint8Array.from(m.body);
    badMac[badMac.length - 1] ^= 1;
    await expect(b.decryptWhisperMessage(badMac)).rejects.toThrow('bad MAC');
    const badBody = Uint8Array.from(m.body);
    badBody[badBody.length - 12] ^= 1;
    await expect(b.decryptWhisperMessage(badBody)).rejects.toBeInstanceOf(InvalidMessageError);
    expect(await bob.store.loadSession(ALICE)).toEqual(before);

    expect(await receive(b, m)).toBe('secret');
  });

  it('rejects a tampered pkmsg without building a session or spending the prekey', async () => {
    const { alice, bob } = await pair();
    const first = await new SessionCipher(alice.store, BOB).encrypt(text('hello'));
    const parsed = parsePreKeySignalMessage(first.body);
    const inner = Uint8Array.from(parsed.message);
    inner[inner.length - 1] ^= 1;
    const bad = encodePreKeySignalMessage({ ...parsed, message: inner });
    await expect(new SessionCipher(bob.store, ALICE).decryptPreKeyWhisperMessage(bad)).rejects.toThrow('bad MAC');
    expect(await bob.store.loadSession(ALICE)).toBeUndefined();
    expect(await bob.store.loadPreKey(1)).toBeDefined();
  });

  it('refuses a gap larger than the skip limit', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    await receive(b, await a.encrypt(text('hello')));
    await receive(a, await b.encrypt(text('hi')));
    let last;
    for (let i = 0; i <= MAX_SKIP_PER_CHAIN + 1; i++) last = await a.encrypt(text('m' + i));
    await expect(receive(b, last!)).rejects.toThrow('too many skipped');
  });

  it('survives saving and reloading both stores mid-conversation', async () => {
    const alice = await makeDevice();
    const bob = await makeDevice();
    await new SessionBuilder(alice.store, BOB).processPreKeyBundle(bob.bundle());
    let aliceStore = alice.store;
    let bobStore = bob.store;
    let { a, b } = cipherPair(aliceStore, bobStore);
    await receive(b, await a.encrypt(text('hello')));
    await receive(a, await b.encrypt(text('hi')));
    const pending = [];
    for (let i = 0; i < 4; i++) pending.push(await a.encrypt(text('p' + i)));
    await receive(b, pending[3]);

    aliceStore = reload(aliceStore);
    bobStore = reload(bobStore);
    ({ a, b } = cipherPair(aliceStore, bobStore));

    expect(await receive(b, pending[1])).toBe('p1');
    expect(await receive(a, await b.encrypt(text('after reload')))).toBe('after reload');
    expect(await receive(b, await a.encrypt(text('and back')))).toBe('and back');
    expect(await receive(b, pending[0])).toBe('p0');
    expect(await receive(b, pending[2])).toBe('p2');
    await expect(receive(b, pending[3])).rejects.toBeInstanceOf(DuplicateMessageError);
  });

  it('keeps the previous session so late messages still decrypt after a new session', async () => {
    const { alice, bob } = await pair(1);
    const { a, b } = cipherPair(alice.store, bob.store);
    await receive(b, await a.encrypt(text('hello')));
    await receive(a, await b.encrypt(text('hi')));
    const late = await a.encrypt(text('late from old session'));

    await new SessionBuilder(alice.store, BOB).processPreKeyBundle(bob.bundle(2));
    const fresh = await a.encrypt(text('new session'));
    expect(fresh.type).toBe('pkmsg');
    expect(await receive(b, fresh)).toBe('new session');
    const record = SessionRecord.deserialize((await bob.store.loadSession(ALICE))!);
    expect(record.previous.length).toBe(1);

    expect(await receive(b, late)).toBe('late from old session');
    expect(await receive(b, await a.encrypt(text('still fine')))).toBe('still fine');
  });

  it('serialises session records losslessly', async () => {
    const { alice, bob } = await pair();
    const { a, b } = cipherPair(alice.store, bob.store);
    await receive(b, await a.encrypt(text('hello')));
    const m0 = await b.encrypt(text('x'));
    await b.encrypt(text('y'));
    const m2 = await b.encrypt(text('z'));
    await receive(a, m2);
    const bytes = (await alice.store.loadSession(BOB))!;
    const record = SessionRecord.deserialize(bytes);
    expect(record.current!.receiverChains[0].messageKeys.map((k) => k.index)).toEqual([0, 1]);
    expect(record.serialize()).toEqual(bytes);
    expect(await receive(a, m0)).toBe('x');
  });
});
