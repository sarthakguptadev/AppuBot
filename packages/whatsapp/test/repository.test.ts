import { describe, expect, it } from 'vitest';
import { makeSignalRepository, jidToSignalProtocolAddress } from '../src/repository.js';
import { DEFAULT_CONNECTION_CONFIG } from '../vendor/baileys/lib/Defaults/index.js';
import type { AuthenticationCreds } from '../vendor/baileys/lib/Types/index.js';
import { initAuthCreds } from '../vendor/baileys/lib/Utils/auth-utils.js';
import { Curve, signedKeyPair } from '../vendor/baileys/lib/Utils/crypto.js';
import { bytesEqual } from '../src/signal/bytes.js';
import { curve } from '../src/signal/curve.js';
import { DuplicateMessageError } from '../src/signal/errors.js';
import { parseSenderKeyDistributionMessage } from '../src/signal/messages.js';
import { str, text } from './helpers.js';
import { logger, makeKeyStore } from './stores.js';

/** one linked device: fresh creds as the client makes them, prekeys in its store, and the bundle a server would hand out */
async function makeAccount(preKeyIds = [1, 2]) {
  const creds: AuthenticationCreds = initAuthCreds();
  const { keys, data } = makeKeyStore();
  const preKeys = preKeyIds.map((keyId) => ({ keyId, pair: Curve.generateKeyPair() }));
  await keys.set({ 'pre-key': Object.fromEntries(preKeys.map((p) => [String(p.keyId), p.pair])) });
  const auth = { creds, keys };
  const session = (preKeyId?: number) => {
    const preKey = preKeys.find((p) => p.keyId === preKeyId);
    return {
      registrationId: creds.registrationId,
      identityKey: curveKey(creds.signedIdentityKey.public),
      signedPreKey: { keyId: creds.signedPreKey.keyId, publicKey: curveKey(creds.signedPreKey.keyPair.public), signature: creds.signedPreKey.signature },
      ...(preKey ? { preKey: { keyId: preKey.keyId, publicKey: curveKey(preKey.pair.public) } } : {}),
    };
  };
  return { auth, data, session, repo: DEFAULT_CONNECTION_CONFIG.makeSignalRepository(auth, logger) };
}

const curveKey = (raw: Uint8Array) => Uint8Array.from([5, ...raw]);

const ALICE = '911111111111@s.whatsapp.net';
const ALICE_DEVICE = '911111111111:2@s.whatsapp.net';
const BOB = '922222222222:3@s.whatsapp.net';
const BOB_LID = '123456789012345:3@lid';
const GROUP = '120363000000000001@g.us';

describe('curve functions in the client\'s shape', () => {
  it('generates 33-byte public keys and agrees both ways', () => {
    const a = curve.generateKeyPair();
    const b = curve.generateKeyPair();
    expect(a.pubKey.length).toBe(33);
    expect(a.pubKey[0]).toBe(5);
    expect(a.privKey.length).toBe(32);
    expect(curve.calculateAgreement(b.pubKey, a.privKey)).toEqual(curve.calculateAgreement(a.pubKey, b.privKey));
  });

  it('signs and verifies through the client\'s Curve, throwing underneath on a bad signature', () => {
    const a = Curve.generateKeyPair();
    expect(a.public.length).toBe(32);
    const signed = signedKeyPair(a, 9);
    expect(Curve.verify(a.public, curveKey(signed.keyPair.public), signed.signature)).toBe(true);
    expect(Curve.verify(a.public, curveKey(Curve.generateKeyPair().public), signed.signature)).toBe(false);
    expect(() => curve.verifySignature(curveKey(a.public), text('x'), signed.signature)).toThrow();
    expect(Curve.sharedKey(a.private, Curve.generateKeyPair().public).length).toBe(32);
  });
});

describe('addresses', () => {
  it('uses the client\'s format: user, _domain outside WhatsApp\'s own, .device', () => {
    expect(jidToSignalProtocolAddress('911111111111@s.whatsapp.net')).toBe('911111111111.0');
    expect(jidToSignalProtocolAddress('911111111111:2@s.whatsapp.net')).toBe('911111111111.2');
    expect(jidToSignalProtocolAddress('123456789012345:3@lid')).toBe('123456789012345_1.3');
    expect(jidToSignalProtocolAddress('123:99@hosted')).toBe('123_128.99');
    expect(() => jidToSignalProtocolAddress('123:99@s.whatsapp.net')).toThrow('device 99');
  });
});

describe('repository', () => {
  it('runs a pairwise conversation with ratchet steps', async () => {
    const alice = await makeAccount();
    const bob = await makeAccount();

    expect(await alice.repo.validateSession(BOB)).toEqual({ exists: false, reason: 'no session' });
    expect(await alice.repo.getSessionInfo(BOB)).toBeNull();
    await alice.repo.injectE2ESession({ jid: BOB, session: bob.session(2) });
    expect(await alice.repo.validateSession(BOB)).toEqual({ exists: true });
    const info = await alice.repo.getSessionInfo(BOB);
    expect(info!.registrationId).toBe(bob.auth.creds.registrationId);
    expect(info!.baseKey.length).toBe(33);

    const first = await alice.repo.encryptMessage({ jid: BOB, data: text('hello') });
    expect(first.type).toBe('pkmsg');
    expect(Buffer.isBuffer(first.ciphertext)).toBe(true);
    expect(str(await bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...first }))).toBe('hello');
    const preKeys = await bob.auth.keys.get('pre-key', ['1', '2']);
    expect([!!preKeys['1'], !!preKeys['2']]).toEqual([true, false]);
    expect(bytesEqual((await bob.repo.getSessionInfo(ALICE_DEVICE))!.baseKey, info!.baseKey)).toBe(true);
    expect(Object.keys(bob.data['identity-key']!)).toEqual(['911111111111.2']);

    let [from, to, fromJid, toJid] = [bob, alice, BOB, ALICE_DEVICE];
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j <= i % 2; j++) {
        const m = await from.repo.encryptMessage({ jid: toJid, data: text('turn ' + i + '.' + j) });
        expect(m.type).toBe('msg');
        expect(str(await to.repo.decryptMessage({ jid: fromJid, ...m }))).toBe('turn ' + i + '.' + j);
      }
      [from, to, fromJid, toJid] = [to, from, toJid, fromJid];
    }

    const m = await alice.repo.encryptMessage({ jid: BOB, data: text('once') });
    await bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...m });
    await expect(bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...m })).rejects.toBeInstanceOf(DuplicateMessageError);
  });

  it('starts again when a peer comes back with a new identity, clearing the old session', async () => {
    const alice = await makeAccount();
    const bob = await makeAccount();
    await alice.repo.injectE2ESession({ jid: BOB, session: bob.session(1) });
    await bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...(await alice.repo.encryptMessage({ jid: BOB, data: text('hi') })) });

    const aliceAgain = await makeAccount();
    await aliceAgain.repo.injectE2ESession({ jid: BOB, session: bob.session(2) });
    const fresh = await aliceAgain.repo.encryptMessage({ jid: BOB, data: text('new phone') });
    expect(str(await bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...fresh }))).toBe('new phone');
    const stored = await bob.auth.keys.get('identity-key', ['911111111111.2']);
    expect(bytesEqual(stored['911111111111.2']!, curveKey(aliceAgain.auth.creds.signedIdentityKey.public))).toBe(true);

    // the old device's session went with its identity
    await expect(bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...(await alice.repo.encryptMessage({ jid: BOB, data: text('old') })) })).rejects.toThrow();
  });

  it('rejects an injected session whose signed prekey signature is wrong, keeping the identity it had', async () => {
    const alice = await makeAccount();
    const bob = await makeAccount();
    const session = bob.session(1);
    session.signedPreKey.signature = Uint8Array.from(session.signedPreKey.signature);
    session.signedPreKey.signature[0]! ^= 1;
    await expect(alice.repo.injectE2ESession({ jid: BOB, session })).rejects.toThrow('bad signature');
    expect(alice.data['identity-key']).toBeUndefined();
  });

  it('resolves phone-number addresses to LID ones and migrates every device in one go', async () => {
    const alice = await makeAccount();
    const bob = await makeAccount();
    await alice.auth.keys.set({ 'device-list': { '922222222222': ['0', '3'] } });
    await alice.repo.injectE2ESession({ jid: BOB, session: bob.session(1) });
    await bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...(await alice.repo.encryptMessage({ jid: BOB, data: text('hi') })) });
    expect(Object.keys(alice.data.session!)).toEqual(['922222222222.3']);

    await alice.repo.lidMapping.storeLIDPNMappings([{ pn: '922222222222@s.whatsapp.net', lid: '123456789012345@lid' }]);
    expect(await alice.repo.migrateSession(BOB, BOB_LID)).toEqual({ migrated: 1, skipped: 0, total: 1 });
    expect(Object.keys(alice.data.session!)).toEqual(['123456789012345_1.3']);
    expect(await alice.repo.migrateSession(BOB, BOB_LID)).toEqual({ migrated: 0, skipped: 0, total: 0 });
    expect(await alice.repo.migrateSession(BOB_LID, BOB)).toEqual({ migrated: 0, skipped: 0, total: 0 });

    // the phone-number JID now reaches the LID session
    expect((await alice.repo.validateSession(BOB)).exists).toBe(true);
    const viaPn = await alice.repo.encryptMessage({ jid: BOB, data: text('via pn') });
    expect(str(await bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...viaPn }))).toBe('via pn');
    const viaLid = await alice.repo.encryptMessage({ jid: BOB_LID, data: text('via lid') });
    expect(str(await bob.repo.decryptMessage({ jid: ALICE_DEVICE, ...viaLid }))).toBe('via lid');

    await alice.repo.deleteSession([BOB_LID]);
    expect(await alice.repo.validateSession(BOB_LID)).toEqual({ exists: false, reason: 'no session' });
    expect(await alice.repo.getSessionInfo(BOB)).toBeNull();
  });

  it('runs group messages, with sender keys named group::user::device', async () => {
    const alice = await makeAccount();
    const members = [await makeAccount(), await makeAccount(), await makeAccount()];

    expect(await alice.repo.hasSenderKey({ group: GROUP, meId: ALICE })).toBe(false);
    const first = await alice.repo.encryptGroupMessage({ group: GROUP, data: text('group hello'), meId: ALICE });
    expect(await alice.repo.hasSenderKey({ group: GROUP, meId: ALICE })).toBe(true);
    expect(Object.keys(alice.data['sender-key']!)).toEqual([GROUP + '::911111111111::0']);
    expect(parseSenderKeyDistributionMessage(first.senderKeyDistributionMessage).iteration).toBe(0);

    for (const member of members) {
      await member.repo.processSenderKeyDistributionMessage({ item: { groupId: GROUP, axolotlSenderKeyDistributionMessage: first.senderKeyDistributionMessage }, authorJid: ALICE });
      expect(str(await member.repo.decryptGroupMessage({ group: GROUP, authorJid: ALICE, msg: first.ciphertext }))).toBe('group hello');
    }

    const later = [];
    for (let i = 0; i < 3; i++) later.push(await alice.repo.encryptGroupMessage({ group: GROUP, data: text('later ' + i), meId: ALICE }));
    expect(str(await members[0]!.repo.decryptGroupMessage({ group: GROUP, authorJid: ALICE, msg: later[2]!.ciphertext }))).toBe('later 2');
    expect(str(await members[0]!.repo.decryptGroupMessage({ group: GROUP, authorJid: ALICE, msg: later[0]!.ciphertext }))).toBe('later 0');

    const current = await alice.repo.getSenderKeyDistributionMessage({ group: GROUP, meId: ALICE });
    expect(parseSenderKeyDistributionMessage(current).iteration).toBe(4);
    const latecomer = await makeAccount();
    await latecomer.repo.processSenderKeyDistributionMessage({ item: { groupId: GROUP, axolotlSenderKeyDistributionMessage: current }, authorJid: ALICE });
    const next = await alice.repo.encryptGroupMessage({ group: GROUP, data: text('for everyone'), meId: ALICE });
    expect(str(await latecomer.repo.decryptGroupMessage({ group: GROUP, authorJid: ALICE, msg: next.ciphertext }))).toBe('for everyone');

    const forged = Uint8Array.from(next.ciphertext);
    forged[forged.length - 1]! ^= 1;
    await expect(members[1]!.repo.decryptGroupMessage({ group: GROUP, authorJid: ALICE, msg: forged })).rejects.toThrow('bad sender-key signature');
    await expect(members[1]!.repo.decryptGroupMessage({ group: GROUP, authorJid: BOB, msg: next.ciphertext })).rejects.toThrow('no sender key');
  });

  it('keeps PN and LID mappings in the client\'s own store', async () => {
    const { auth } = await makeAccount();
    const asked: string[][] = [];
    const repo = makeSignalRepository(auth, logger, async (jids) => {
      asked.push(jids);
      return [{ pn: '933333333333@s.whatsapp.net', lid: '555@lid' }];
    });
    await repo.lidMapping.storeLIDPNMappings([{ pn: '922222222222@s.whatsapp.net', lid: '123456789012345@lid' }]);
    expect(await repo.lidMapping.getLIDForPN('922222222222:3@s.whatsapp.net')).toBe('123456789012345:3@lid');
    expect(await repo.lidMapping.getPNForLID('123456789012345@lid')).toBe('922222222222:0@s.whatsapp.net');
    expect(await repo.lidMapping.getLIDForPN('933333333333@s.whatsapp.net')).toBe('555@lid');
    expect(asked).toEqual([['933333333333@s.whatsapp.net']]);
    repo.close?.();
  });
});
