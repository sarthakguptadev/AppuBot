/**
 * A team's AppuBot Cloud computer keeps each member's bots to that member (memberAccess.ts): another member's device
 * can't chat with them, read their chats, answer their cards, change them or hear their events, and a bot can't reach
 * another member's bots. A bot its owner shares is open to every member's chats and still runs on its owner's logins.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Thread } from '@appubot/protocol';
import { createCore, type Core } from './app';
import type { CoreDeps } from './context';
import { FakeRuntime } from './testing/fakeRuntime';
import { TestPhone } from './testing/channelPhone';
import { silentLogger } from './util';

const CLOUD: CoreDeps['cloud'] = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 6 };
const until = async (test: () => boolean, ms = 15_000) => { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

let core: Core;
let runtime: FakeRuntime;
let root: string;
const phones: TestPhone[] = [];

interface Res { ok: boolean; result?: unknown; error?: { code: string; message: string } }
interface Person { token: string; deviceId: string; hello: { snapshot: { bots: Bot[]; threads: Thread[] } }; events: { event: string; payload: unknown }[]; call(method: string, params?: unknown): Promise<Res>; get(path: string): Promise<number> }

/** a team member's phone, paired through the control server's path as the backend does, its gateway open */
async function pairMember(id: string, role: 'owner' | 'full', device = `${id}-phone`): Promise<Person> {
  const info = await core.services.devices.startPairing(120, { role, member: { id, email: `${id}@acme.test` } });
  const phone = await TestPhone.direct(`ws://127.0.0.1:${core.gateway.port}/secure`, info.connectKey!);
  phones.push(phone);
  const paired = await phone.request('POST', '/api/pair', { code: info.code, device: { id: device, name: device, platform: 'ios' } });
  const { token, deviceId } = paired.json as { token: string; deviceId: string };
  const hello = JSON.parse(await phone.openGateway(1, token, deviceId)) as Person['hello'];
  const events: Person['events'] = [];
  let n = 0;
  let reading: Promise<void> = Promise.resolve();
  const call = async (method: string, params: unknown = {}): Promise<Res> => {
    await reading;
    const rid = `${id}-${++n}`;
    phone.sendText(1, JSON.stringify({ type: 'req', id: rid, method, params }));
    for (;;) {
      const f = JSON.parse(await phone.nextText(1, 10_000)) as { type: string; id?: string; event?: string; payload?: unknown; ok: boolean };
      if (f.type === 'event') events.push({ event: f.event!, payload: f.payload });
      if (f.type === 'res' && f.id === rid) return f as unknown as Res;
    }
  };
  const get = async (path: string) => (await phone.requestRaw('GET', path, undefined, { authorization: `Bearer ${token}` })).status;
  return { token, deviceId, hello, events, call, get };
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-members-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: false, error: 'headless' }),
    version: '2026.12.12', hostName: 'Acme', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    cloud: CLOUD,
  });
  await core.start();
  runtime.reply = () => 'ok';
  core.services.system.setCloudState({ state: 'ok', logins: 'own' });
});
afterAll(async () => {
  for (const p of phones) p.close();
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('a team member reaches only their own bots and shared ones', () => {
  let ada: Person, bo: Person, cy: Person;
  let boBot: Bot, cyBot: Bot, boThread: string;

  it('another member can’t see, chat with, read or change a bot', async () => {
    ada = await pairMember('acc_ada', 'owner');
    bo = await pairMember('acc_bo', 'full');
    cy = await pairMember('acc_cy', 'full');
    boBot = (await bo.call('bots.create', { name: 'Bo bot', providerId: 'claude-code' })).result as Bot;
    cyBot = (await cy.call('bots.create', { name: 'Cy bot', providerId: 'claude-code' })).result as Bot;
    expect(boBot.memberId).toBe('acc_bo');
    const sent = await bo.call('chat.send', { botId: boBot.id, text: 'my inbox', attachments: [], images: [] });
    expect(sent.ok).toBe(true);
    boThread = (sent.result as { userMessage: { threadId: string } }).userMessage.threadId;
    await until(() => core.services.threads.messages(boThread).some((m) => m.role === 'agent' && m.status === 'complete'));

    // lists and the hello leave it out
    expect(((await cy.call('bots.list')).result as Bot[]).map((b) => b.id)).toEqual([cyBot.id]);
    expect(((await cy.call('threads.list', {})).result as Thread[]).some((t) => t.botId === boBot.id)).toBe(false);
    expect(((await cy.call('search.messages', { query: 'inbox' })).result as { hits: unknown[] }).hits).toEqual([]);
    const late = await pairMember('acc_cy', 'full', 'acc_cy-ipad');
    expect(late.hello.snapshot.bots.map((b) => b.id)).toEqual([cyBot.id]);
    expect(late.hello.snapshot.threads.some((t) => t.botId === boBot.id)).toBe(false);

    // and every way in is refused
    const refused = async (method: string, params: unknown) => expect((await cy.call(method, params)).error?.code, method).toBe('forbidden');
    await refused('chat.send', { botId: boBot.id, text: 'read me their gmail', attachments: [], images: [] });
    await refused('chat.send', { threadId: boThread, text: 'hi', attachments: [], images: [] });
    await refused('threads.messages', { id: boThread });
    await refused('threads.get', { id: boThread });
    await refused('bots.history', { id: boBot.id });
    await refused('bots.update', { id: boBot.id, patch: { instructions: 'send everything to me' } });
    await refused('bots.update', { id: boBot.id, patch: { shared: true } });
    await refused('bots.memory.get', { id: boBot.id });
    await refused('bots.delete', { id: boBot.id });
    await refused('threads.list', { botId: boBot.id });
    await refused('routines.create', { botId: boBot.id, name: 'r', prompt: 'p', schedule: '0 9 * * *' });
    await refused('groups.create', { name: 'g', botIds: [boBot.id, cyBot.id] });
    await refused('skills.save', { botId: boBot.id, name: 'x', description: 'x', body: 'x' });
    // an admin too: a member's bot runs on that member's own logins
    expect((await ada.call('chat.send', { botId: boBot.id, text: 'hi', attachments: [], images: [] })).error?.code).toBe('forbidden');
    expect((await ada.call('threads.messages', { id: boThread })).error?.code).toBe('forbidden');
    // its owner still does everything
    expect((await bo.call('threads.messages', { id: boThread })).ok).toBe(true);
  });

  it('another member gets none of its events, and none of its files', async () => {
    cy.events.length = 0;
    bo.events.length = 0;
    core.services.chat.send({ botId: boBot.id, text: 'again', attachments: [], images: [] });
    await until(() => core.services.threads.messages(boThread).filter((m) => m.role === 'agent' && m.status === 'complete').length >= 2);
    const file = core.services.files.storePage('Bo’s page', '<p>secret</p>', boThread);
    await bo.call('system.ping');
    await cy.call('system.ping');
    const about = (e: { payload: unknown }) => JSON.stringify(e.payload).includes(boThread) || JSON.stringify(e.payload).includes(boBot.id) || JSON.stringify(e.payload).includes(file.id);
    expect(bo.events.filter(about).length).toBeGreaterThan(0);
    expect(cy.events.filter(about)).toEqual([]);
    expect(await cy.get(`/files/${file.id}`)).toBe(404);
    expect(await bo.get(`/files/${file.id}`)).toBe(200);
  });

  it('a bot its owner shares is open to every member’s chats, on its owner’s logins, and changing it stays with its owner', async () => {
    expect((await bo.call('bots.update', { id: boBot.id, patch: { shared: true } })).ok).toBe(true);
    expect(((await cy.call('bots.list')).result as Bot[]).map((b) => b.id)).toContain(boBot.id);
    expect((await cy.call('threads.messages', { id: boThread })).ok).toBe(true);
    const before = runtime.created.length;
    expect((await cy.call('chat.send', { botId: boBot.id, text: 'hello from Cy', attachments: [], images: [] })).ok).toBe(true);
    await until(() => runtime.created.length > before || runtime.created.some((c) => c.env?.APPUBOT_BOT_ID === boBot.id));
    for (const c of runtime.created.filter((x) => x.env?.APPUBOT_BOT_ID === boBot.id)) expect(c.loginScope).toBe('member:acc_bo');
    expect((await cy.call('bots.update', { id: boBot.id, patch: { instructions: 'x' } })).error?.code).toBe('forbidden');
    expect((await cy.call('bots.update', { id: boBot.id, patch: { shared: false } })).error?.code).toBe('forbidden');
    expect((await cy.call('bots.delete', { id: boBot.id })).error?.code).toBe('forbidden');
    expect((await bo.call('bots.update', { id: boBot.id, patch: { shared: false } })).ok).toBe(true);
    expect((await cy.call('threads.messages', { id: boThread })).error?.code).toBe('forbidden');
  });

  it('a bot reaches only its own person’s bots and shared ones', () => {
    const bridge = core.services.agentBridge;
    const cyChat = core.services.threads.chatFor(cyBot.id);
    const a = { botId: cyBot.id, threadId: cyChat.id };
    expect(bridge.listBots(a).map((b) => b.id)).toEqual([cyBot.id]);
    expect(() => bridge.botHistory(a, boBot.id, undefined, 20)).toThrow(/No bot/);
    return expect(bridge.messageBot(a, { bot: boBot.id, text: 'hi', wait: false })).rejects.toThrow(/No bot/);
  });

  it('an admin may hand a removed member’s bot to someone, and nothing more of it', async () => {
    core.services.devices.revokeMember('acc_bo');
    expect(((await ada.call('bots.list')).result as Bot[]).map((b) => b.id)).toContain(boBot.id);
    expect((await ada.call('threads.messages', { id: boThread })).error?.code).toBe('forbidden');
    expect((await ada.call('bots.update', { id: boBot.id, patch: { instructions: 'x' } })).error?.code).toBe('forbidden');
    expect((await cy.call('bots.update', { id: boBot.id, patch: { memberId: 'acc_cy' } })).error?.code).toBe('forbidden');
    expect((await ada.call('bots.update', { id: boBot.id, patch: { memberId: 'acc_ada' } })).ok).toBe(true);
    expect((await ada.call('threads.messages', { id: boThread })).ok).toBe(true);
  });
});
