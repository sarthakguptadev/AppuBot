import { describe, expect, it } from 'vitest';
import { generateKeyPair, xeddsaSign } from '../src/signal/curve.js';
import { DuplicateMessageError, InvalidMessageError, NoSessionError } from '../src/signal/errors.js';
import { GroupCipher, GroupSessionBuilder, SenderKeyName, SenderKeyRecord } from '../src/signal/group.js';
import { encodeSenderKeyMessage, parseSenderKeyDistributionMessage, parseSenderKeyMessage, VERSION_BYTE } from '../src/signal/messages.js';
import { MAX_SENDER_KEY_FORWARD_JUMP } from '../src/signal/wire-choices.js';
import { makeDevice, reload, str, text } from './helpers.js';

const GROUP = '120363000000000000@g.us';
const NAME = new SenderKeyName(GROUP, { id: 'alice', deviceId: 0 });

async function setup() {
  const sender = (await makeDevice(0)).store;
  const receivers = [(await makeDevice(0)).store, (await makeDevice(0)).store, (await makeDevice(0)).store];
  const distribution = await new GroupSessionBuilder(sender).create(NAME);
  for (const r of receivers) await new GroupSessionBuilder(r).process(NAME, distribution);
  return { sender, receivers, distribution, send: new GroupCipher(sender, NAME) };
}

describe('group sender keys', () => {
  it('creates a distribution message at iteration 0 with a 31-bit id and a 33-byte signing key', async () => {
    const { distribution, sender } = await setup();
    expect(distribution[0]).toBe(VERSION_BYTE);
    const parsed = parseSenderKeyDistributionMessage(distribution);
    expect(parsed.iteration).toBe(0);
    expect(parsed.keyId).toBeLessThan(2 ** 31);
    expect(parsed.chainKey.length).toBe(32);
    expect(parsed.signingKey.length).toBe(33);
    expect(await new GroupSessionBuilder(sender).create(NAME)).toEqual(distribution);
  });

  it('one sender, three receivers, many messages', async () => {
    const { receivers, send } = await setup();
    for (let i = 0; i < 10; i++) {
      const ct = await send.encrypt(text('group ' + i));
      const parsed = parseSenderKeyMessage(ct);
      expect(parsed.iteration).toBe(i);
      expect(parsed.signature.length).toBe(64);
      for (const r of receivers) expect(str(await new GroupCipher(r, NAME).decrypt(ct))).toBe('group ' + i);
    }
  });

  it('decrypts iterations out of order and skipped, and rejects duplicates', async () => {
    const { receivers, send } = await setup();
    const messages = [];
    for (let i = 0; i < 8; i++) messages.push(await send.encrypt(text('m' + i)));
    const [r0, r1, r2] = receivers.map((r) => new GroupCipher(r, NAME));
    for (const i of [7, 6, 5, 4, 3, 2, 1, 0]) expect(str(await r0.decrypt(messages[i]))).toBe('m' + i);
    for (const i of [2, 5, 0, 7]) expect(str(await r1.decrypt(messages[i]))).toBe('m' + i);
    expect(str(await r2.decrypt(messages[7]))).toBe('m7');
    await expect(r0.decrypt(messages[3])).rejects.toBeInstanceOf(DuplicateMessageError);
    await expect(r1.decrypt(messages[7])).rejects.toBeInstanceOf(DuplicateMessageError);
    expect(str(await r1.decrypt(messages[3]))).toBe('m3');
  });

  it('rejects a forged or altered signature before decrypting', async () => {
    const { receivers, send, distribution } = await setup();
    const ct = await send.encrypt(text('real'));
    const r = new GroupCipher(receivers[0], NAME);

    const badSig = Uint8Array.from(ct);
    badSig[badSig.length - 3] ^= 1;
    await expect(r.decrypt(badSig)).rejects.toThrow('bad sender-key signature');

    const badBody = Uint8Array.from(ct);
    badBody[badBody.length - 70] ^= 1;
    await expect(r.decrypt(badBody)).rejects.toThrow('bad sender-key signature');

    const { keyId } = parseSenderKeyDistributionMessage(distribution);
    const forger = generateKeyPair();
    const parsed = parseSenderKeyMessage(ct);
    const versioned = encodeSenderKeyMessage({ keyId, iteration: 1, ciphertext: parsed.ciphertext });
    const forged = new Uint8Array([...versioned, ...xeddsaSign(forger.privateKey, versioned)]);
    await expect(r.decrypt(forged)).rejects.toBeInstanceOf(InvalidMessageError);

    expect(str(await r.decrypt(ct))).toBe('real');
  });

  it('fails for an unknown key id and refuses a jump past the limit', async () => {
    const stranger = new GroupCipher((await makeDevice(0)).store, NAME);
    const fresh = (await makeDevice(0)).store;
    const fromFresh = await new GroupSessionBuilder(fresh).create(NAME);
    await expect(stranger.decrypt(await new GroupCipher(fresh, NAME).encrypt(text('x')))).rejects.toBeInstanceOf(NoSessionError);

    const receiver = (await makeDevice(0)).store;
    await new GroupSessionBuilder(receiver).process(NAME, fromFresh);
    const record = SenderKeyRecord.deserialize((await fresh.loadSenderKey(NAME.serialize()))!);
    const state = record.getSenderKeyState()!;
    state.chainKey.iteration += MAX_SENDER_KEY_FORWARD_JUMP + 1;
    await fresh.storeSenderKey(NAME.serialize(), record.serialize());
    const far = await new GroupCipher(fresh, NAME).encrypt(text('far'));
    await expect(new GroupCipher(receiver, NAME).decrypt(far)).rejects.toThrow('too far ahead');
  });

  it('a late joiner reads from the distributed iteration on, not before', async () => {
    const { sender, send } = await setup();
    const early = await send.encrypt(text('early'));
    await send.encrypt(text('early 2'));
    const late = (await makeDevice(0)).store;
    const distribution = await new GroupSessionBuilder(sender).create(NAME);
    expect(parseSenderKeyDistributionMessage(distribution).iteration).toBe(2);
    await new GroupSessionBuilder(late).process(NAME, distribution);
    const now = await send.encrypt(text('now'));
    expect(str(await new GroupCipher(late, NAME).decrypt(now))).toBe('now');
    await expect(new GroupCipher(late, NAME).decrypt(early)).rejects.toBeInstanceOf(DuplicateMessageError);
  });

  it('processing the same distribution twice does not reopen used iterations', async () => {
    const { receivers, send, distribution } = await setup();
    const ct = await send.encrypt(text('once'));
    const r = new GroupCipher(receivers[0], NAME);
    await r.decrypt(ct);
    await new GroupSessionBuilder(receivers[0]).process(NAME, distribution);
    await expect(r.decrypt(ct)).rejects.toBeInstanceOf(DuplicateMessageError);
  });

  it('keeps state across a reload, including skipped iterations', async () => {
    const { receivers, send } = await setup();
    const messages = [];
    for (let i = 0; i < 4; i++) messages.push(await send.encrypt(text('s' + i)));
    await new GroupCipher(receivers[0], NAME).decrypt(messages[3]);
    const reloaded = reload(receivers[0]);
    const r = new GroupCipher(reloaded, NAME);
    expect(str(await r.decrypt(messages[1]))).toBe('s1');
    expect(str(await r.decrypt(messages[0]))).toBe('s0');
    await expect(r.decrypt(messages[3])).rejects.toBeInstanceOf(DuplicateMessageError);
    const bytes = (await reloaded.loadSenderKey(NAME.serialize()))!;
    expect(SenderKeyRecord.deserialize(bytes).serialize()).toEqual(bytes);
  });

  it('a new sender key after a member leaves is read alongside the old one', async () => {
    const { sender, receivers, send } = await setup();
    const old = await send.encrypt(text('old key'));
    await sender.storeSenderKey(NAME.serialize(), new SenderKeyRecord().serialize());
    const rotated = await new GroupSessionBuilder(sender).create(NAME);
    await new GroupSessionBuilder(receivers[0]).process(NAME, rotated);
    const r = new GroupCipher(receivers[0], NAME);
    expect(str(await r.decrypt(await send.encrypt(text('new key'))))).toBe('new key');
    expect(str(await r.decrypt(old))).toBe('old key');
  });
});
