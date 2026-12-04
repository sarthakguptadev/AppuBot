import { describe, expect, it } from 'vitest';
import type { AuthenticationCreds, SignalRepositoryWithLIDStore } from '../vendor/baileys/lib/Types/index.js';
import { initAuthCreds } from '../vendor/baileys/lib/Utils/auth-utils.js';
import { decryptMessageNode } from '../vendor/baileys/lib/Utils/decode-wa-message.js';
import { encodeWAMessage, generateMessageIDV2 } from '../vendor/baileys/lib/Utils/generics.js';
import { getNextPreKeysNode, parseAndInjectE2ESessions } from '../vendor/baileys/lib/Utils/signal.js';
import { decodeBinaryNode, encodeBinaryNode, getBinaryNodeChild, getBinaryNodeChildren, type BinaryNode } from '../vendor/baileys/lib/WABinary/index.js';
import { DEFAULT_CONNECTION_CONFIG } from '../vendor/baileys/lib/Defaults/index.js';
import type { proto } from '../vendor/baileys/WAProto/index.js';
import { logger, makeKeyStore } from './stores.js';

/**
 * Two linked devices built from the client's own code: prekeys uploaded with its upload stanza, bundles injected by
 * its key-fetch parser, messages encoded, padded and sent as the stanzas it sends, through its binary codec, and
 * read back by its stanza decryptor, all on our Signal repository.
 */

const wire = async (node: BinaryNode): Promise<BinaryNode> => decodeBinaryNode(encodeBinaryNode(node));

interface Client { me: string; lid: string; creds: AuthenticationCreds; keys: ReturnType<typeof makeKeyStore>['keys']; repo: SignalRepositoryWithLIDStore }

async function makeClient(me: string, lid: string): Promise<Client> {
  const creds = initAuthCreds();
  const { keys } = makeKeyStore();
  return { me, lid, creds, keys, repo: DEFAULT_CONNECTION_CONFIG.makeSignalRepository({ creds, keys }, logger) };
}

/** What the server keeps of each device's upload, handing out one prekey per fetch. */
class Server {
  private uploads = new Map<string, BinaryNode>();

  async upload(client: Client): Promise<void> {
    const { update, node } = await getNextPreKeysNode({ creds: client.creds, keys: client.keys }, 4);
    Object.assign(client.creds, update);
    this.uploads.set(client.me, await wire(node));
  }

  /** the reply to a key fetch for one device, as the client parses it */
  async bundle(jid: string): Promise<BinaryNode> {
    const up = this.uploads.get(jid)!;
    const list = getBinaryNodeChild(up, 'list')!;
    const keys = getBinaryNodeChildren(list, 'key');
    const key = keys.shift();
    list.content = keys;
    const pick = (tag: string) => getBinaryNodeChild(up, tag)!;
    return wire({
      tag: 'iq', attrs: { type: 'result' },
      content: [{ tag: 'list', attrs: {}, content: [{ tag: 'user', attrs: { jid }, content: [pick('registration'), pick('identity'), pick('skey'), ...(key ? [key] : [])] }] }],
    });
  }
}

const T = '1733290000';

async function deliver(to: Client, stanza: BinaryNode): Promise<proto.IWebMessageInfo> {
  const { fullMessage, decrypt } = decryptMessageNode(await wire(stanza), to.me, to.lid, to.repo, logger);
  await decrypt();
  return fullMessage;
}

async function ensureSession(server: Server, from: Client, to: Client): Promise<void> {
  if (!(await from.repo.validateSession(to.me)).exists) await parseAndInjectE2ESessions(await server.bundle(to.me), from.repo);
}

async function sendText(server: Server, from: Client, to: Client, text: string, attrs: Record<string, string> = {}) {
  await ensureSession(server, from, to);
  const { type, ciphertext } = await from.repo.encryptMessage({ jid: to.me, data: encodeWAMessage({ conversation: text }) });
  const got = await deliver(to, { tag: 'message', attrs: { id: generateMessageIDV2(), type: 'text', from: from.me, t: T, ...attrs }, content: [{ tag: 'enc', attrs: { v: '2', type }, content: ciphertext }] });
  return { type, text: got.message?.conversation, stub: got.messageStubParameters };
}

const GROUP = '120363000000000001@g.us';

/** a group message: a sender-key message for everyone, the sender key itself pairwise to whoever lacks it */
async function sendGroup(server: Server, from: Client, to: Client, text: string, hasKey: Set<string>) {
  const { ciphertext, senderKeyDistributionMessage } = await from.repo.encryptGroupMessage({ group: GROUP, meId: from.me, data: encodeWAMessage({ conversation: text }) });
  const content: BinaryNode[] = [];
  const known = `${from.me}>${to.me}`;
  if (!hasKey.has(known)) {
    await ensureSession(server, from, to);
    const skdm = { senderKeyDistributionMessage: { groupId: GROUP, axolotlSenderKeyDistributionMessage: senderKeyDistributionMessage } };
    const { type, ciphertext: pairwise } = await from.repo.encryptMessage({ jid: to.me, data: encodeWAMessage(skdm) });
    content.push({ tag: 'enc', attrs: { v: '2', type }, content: pairwise });
    hasKey.add(known);
  }
  content.push({ tag: 'enc', attrs: { v: '2', type: 'skmsg' }, content: ciphertext });
  const got = await deliver(to, { tag: 'message', attrs: { id: generateMessageIDV2(), type: 'text', from: GROUP, participant: from.me, t: T }, content });
  return { text: got.message?.conversation, stub: got.messageStubParameters, parts: content.length };
}

describe('two clients on the vendored client and our Signal layer', () => {
  it('exchange direct messages both ways, through every ratchet step', async () => {
    const server = new Server();
    const alice = await makeClient('911111111111:2@s.whatsapp.net', '111111111111111:2@lid');
    const bob = await makeClient('922222222222:3@s.whatsapp.net', '222222222222222:3@lid');
    await server.upload(alice);
    await server.upload(bob);

    expect(await sendText(server, alice, bob, 'hello bob')).toEqual({ type: 'pkmsg', text: 'hello bob', stub: undefined });
    expect(await sendText(server, alice, bob, 'still there?')).toMatchObject({ type: 'pkmsg', text: 'still there?' });
    expect(await sendText(server, bob, alice, 'yes')).toMatchObject({ type: 'msg', text: 'yes' });
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i <= round; i++) expect(await sendText(server, alice, bob, `a${round}.${i}`)).toMatchObject({ type: 'msg', text: `a${round}.${i}` });
      for (let i = 0; i < 2; i++) expect(await sendText(server, bob, alice, `b${round}.${i}`)).toMatchObject({ type: 'msg', text: `b${round}.${i}` });
    }
  });

  it('crosses over to LID addressing mid-conversation', async () => {
    const server = new Server();
    const alice = await makeClient('911111111111:2@s.whatsapp.net', '111111111111111:2@lid');
    const bob = await makeClient('922222222222:3@s.whatsapp.net', '222222222222222:3@lid');
    await server.upload(alice);
    await server.upload(bob);
    await bob.keys.set({ 'device-list': { '911111111111': ['0', '2'] } });

    await sendText(server, alice, bob, 'hi');
    await sendText(server, bob, alice, 'hi back');
    // the server starts telling bob alice's LID: bob maps it and moves the session over
    expect(await sendText(server, alice, bob, 'now with a lid', { sender_lid: '111111111111111@lid' })).toMatchObject({ type: 'msg', text: 'now with a lid' });
    expect(await bob.repo.lidMapping.getLIDForPN('911111111111:2@s.whatsapp.net')).toBe('111111111111111:2@lid');
    expect((await bob.repo.validateSession('111111111111111:2@lid')).exists).toBe(true);
    expect(await bob.keys.get('session', ['911111111111.2'])).toEqual({ '911111111111.2': null });
    expect(await sendText(server, bob, alice, 'reply on the lid session')).toMatchObject({ type: 'msg', text: 'reply on the lid session' });
    expect(await sendText(server, alice, bob, 'and again')).toMatchObject({ type: 'msg', text: 'and again' });
  });

  it('exchange group messages both ways, the sender key going pairwise once', async () => {
    const server = new Server();
    const alice = await makeClient('911111111111:2@s.whatsapp.net', '111111111111111:2@lid');
    const bob = await makeClient('922222222222:3@s.whatsapp.net', '222222222222222:3@lid');
    await server.upload(alice);
    await server.upload(bob);
    const hasKey = new Set<string>();

    expect(await sendGroup(server, alice, bob, 'hello group', hasKey)).toEqual({ text: 'hello group', stub: undefined, parts: 2 });
    expect(await sendGroup(server, alice, bob, 'second', hasKey)).toEqual({ text: 'second', stub: undefined, parts: 1 });
    expect(await sendGroup(server, bob, alice, 'bob here', hasKey)).toEqual({ text: 'bob here', stub: undefined, parts: 2 });
    for (let i = 0; i < 5; i++) {
      expect(await sendGroup(server, alice, bob, `a${i}`, hasKey)).toMatchObject({ text: `a${i}`, parts: 1 });
      expect(await sendGroup(server, bob, alice, `b${i}`, hasKey)).toMatchObject({ text: `b${i}`, parts: 1 });
    }
    // direct messages ride on the sessions the sender keys came over
    expect(await sendText(server, bob, alice, 'direct')).toMatchObject({ type: 'msg', text: 'direct' });
  });
});
