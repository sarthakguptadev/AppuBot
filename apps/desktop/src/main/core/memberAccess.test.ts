/**
 * A team's AppuBot Cloud computer keeps each member's bots to that member (memberAccess.ts): another member's device
 * can't chat with them, read their chats, answer their cards, change them or hear their events, and a bot can't reach
 * another member's bots. A bot its owner shares is open to every member's chats and still runs on its owner's logins.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, PushMessage, Thread, WorkflowNode } from '@appubot/protocol';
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
/** what the relay was asked to push, in order */
const pushed: PushMessage[] = [];
const relay = (async (input: string | URL | Request, init?: RequestInit) => {
  if (!String(input).startsWith('http://relay.test/push')) throw new Error('offline');
  const messages = init?.method === 'POST' ? (JSON.parse(String(init.body)) as { messages: PushMessage[] }).messages : [];
  pushed.push(...messages);
  return Response.json({ nonce: 'bm9uY2U', results: messages.map(() => ({ status: 'sent' })) });
}) as typeof fetch;

interface Res { ok: boolean; result?: unknown; error?: { code: string; message: string } }
interface Person { token: string; deviceId: string; hello: { snapshot: { bots: Bot[]; threads: Thread[] } }; events: { event: string; payload: unknown }[]; call(method: string, params?: unknown): Promise<Res>; get(path: string): Promise<number> }

/** a team member's phone, paired through the control server's path as the backend does, its gateway open */
async function pairMember(id: string, role: 'owner' | 'full', device = `${id}-phone`): Promise<Person> {
  return pair(id, device, { role, member: { id, email: `${id}@acme.test` } });
}

async function pair(id: string, device: string, as: Parameters<Core['services']['devices']['startPairing']>[1]): Promise<Person> {
  const info = await core.services.devices.startPairing(120, as);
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
    cloud: CLOUD, fetch: relay, connect: { relayUrl: 'ws://relay.test' },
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
    await refused('bots.duplicate', { id: boBot.id });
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
    // a copy of it is Cy's own, and not shared
    const copy = (await cy.call('bots.duplicate', { id: boBot.id })).result as Bot;
    expect(copy).toMatchObject({ name: 'Bo bot copy', memberId: 'acc_cy' });
    expect(copy.shared).toBeUndefined();
    expect(((await bo.call('bots.list')).result as Bot[]).map((b) => b.id)).not.toContain(copy.id);
    expect((await cy.call('bots.delete', { id: copy.id, deleteWorkspace: true })).ok).toBe(true);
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

  it('an admin may hand a removed member’s shared bot to someone, and nothing more of it', async () => {
    await bo.call('bots.update', { id: boBot.id, patch: { shared: true } });
    core.services.devices.revokeMember('acc_bo');
    expect(((await ada.call('bots.list')).result as Bot[]).map((b) => b.id)).toContain(boBot.id);
    expect((await ada.call('bots.update', { id: boBot.id, patch: { instructions: 'x' } })).error?.code).toBe('forbidden');
    expect((await cy.call('bots.update', { id: boBot.id, patch: { memberId: 'acc_cy' } })).error?.code).toBe('forbidden');
    expect((await ada.call('bots.update', { id: boBot.id, patch: { memberId: 'acc_ada' } })).ok).toBe(true);
    expect((await ada.call('threads.messages', { id: boThread })).ok).toBe(true);
    expect((await ada.call('bots.update', { id: boBot.id, patch: { shared: false } })).ok).toBe(true);
  });
});

describe('a notice reaches the people who may use the bot it is about', () => {
  let di: Person, el: Person, account: Person;
  let diBot: Bot, elBot: Bot;

  /** who hears of the notice that says `text`, once `raise` raised it: the phones pushed to, and the open apps that got it live */
  async function heard(text: string, raise: () => unknown): Promise<{ pushed: string[]; live: string[] }> {
    pushed.length = 0;
    const people = [di, el, account];
    for (const p of people) p.events.length = 0;
    const seq = core.ctx.bus.seq;
    const says = (e: { event: string; payload: unknown }) => e.event === 'notification' && JSON.stringify(e.payload).includes(text);
    await raise();
    await until(() => core.ctx.bus.since(seq)!.some(says));
    await new Promise((r) => setTimeout(r, 20));
    await until(() => core.services.push.pending === 0);
    for (const p of people) await p.call('system.ping');
    return {
      pushed: pushed.map((m) => m.data.deviceId).filter((id) => people.some((p) => p.deviceId === id)).sort(),
      live: people.filter((p) => p.events.some(says)).map((p) => p.deviceId).sort(),
    };
  }
  const only = (...p: Person[]) => { const ids = p.map((x) => x.deviceId).sort(); return { pushed: ids, live: ids }; };
  const live = (...p: Person[]) => ({ pushed: [], live: p.map((x) => x.deviceId).sort() });

  beforeAll(async () => {
    di = await pairMember('acc_di', 'full');
    el = await pairMember('acc_el', 'full');
    account = await pair('account', 'account-phone', { role: 'owner' });
    for (const p of [di, el, account]) {
      expect((await p.call('devices.setPush', { push: { token: `fcm-${p.deviceId}`, platform: 'ios', previews: true, kinds: ['done', 'needs-you', 'failed'] } })).ok).toBe(true);
    }
    diBot = (await di.call('bots.create', { name: 'Di bot', providerId: 'claude-code' })).result as Bot;
    elBot = (await el.call('bots.create', { name: 'El bot', providerId: 'claude-code' })).result as Bot;
  });

  it('a finished turn: its owner’s devices, and everyone’s once the bot is shared', async () => {
    const turn = () => core.services.chat.send({ botId: diBot.id, text: 'my inbox', attachments: [], images: [] });
    expect(await heard('Di bot', turn)).toEqual(only(di));
    await di.call('bots.update', { id: diBot.id, patch: { shared: true } });
    expect(await heard('Di bot', turn)).toEqual(only(di, el, account));
    await di.call('bots.update', { id: diBot.id, patch: { shared: false } });
    expect(await heard('Di bot', turn)).toEqual(only(di));
  });

  it('a bot of the computer’s own account: the account’s devices', async () => {
    const own = (await account.call('bots.create', { name: 'Account bot', providerId: 'claude-code' })).result as Bot;
    expect(await heard('Account bot', () => core.services.chat.send({ botId: own.id, text: 'hi', attachments: [], images: [] }))).toEqual(only(account));
  });

  it('a group’s: whoever may use every bot in it', async () => {
    await di.call('bots.update', { id: diBot.id, patch: { shared: true } });
    const group = core.services.groups.create({ name: 'Room', botIds: [diBot.id, elBot.id] });
    const report = () => core.services.notifications.notify({ title: 'Room', groupId: group.id, push: { kind: 'done', botId: diBot.id, botName: 'Di bot', text: 'El bot found it' } });
    expect(await heard('Room', report)).toEqual(only(el));
    await di.call('bots.update', { id: diBot.id, patch: { shared: false } });
  });

  it('a workflow’s: whoever may use every bot in it, whatever the notice says', async () => {
    const flow = (name: string, step: object) => {
      const at = { x: 0, y: 0 };
      const feeds = (to: string) => ({ id: `to-${to}`, from: 'text', to });
      return core.services.workflows.create({
        name,
        nodes: [{ ...at, id: 'text', kind: 'prompt', text: 'the numbers' }, { ...at, id: 'step', ...step } as WorkflowNode, { ...at, id: 'bot', kind: 'agent', botId: diBot.id, task: 'Read {{previous}}' }] as WorkflowNode[],
        edges: [feeds('step'), feeds('bot')],
      });
    };
    const sends = flow('Sends the numbers', { kind: 'output', target: 'notify' });
    expect(await heard('Sends the numbers', () => core.services.workflows.run(sends.id))).toEqual(live(di));
    const asks = flow('Asks first', { kind: 'approval', question: 'Send them?' });
    expect(await heard('Asks first', () => core.services.workflows.run(asks.id))).toEqual(live(di));
    const fails = flow('Has no file', { kind: 'output', target: 'file' });
    expect(await heard('Has no file', () => core.services.workflows.run(fails.id))).toEqual(live(di));
  });

  it('the routines a paused computer skipped: each bot’s to its own people', async () => {
    const routine = (botId: string, name: string) => core.services.routines.create({ botId, name, prompt: 'p', schedule: '0 9 * * *', enabled: true, deliverTo: 'thread' });
    const mine = routine(diBot.id, 'Di brief');
    const other = routine(elBot.id, 'El brief');
    const skip = async () => {
      core.services.system.setCloudState({ state: 'on-hold' });
      await core.services.routines.run(mine.id);
      await core.services.routines.run(other.id);
      core.services.system.setCloudState({ state: 'ok' });
    };
    expect(await heard('Di brief', skip)).toEqual(live(di));
    expect(await heard('El brief', skip)).toEqual(live(el));
  });

  it('someone new writing to a bot’s messenger: whoever may use the bot', async () => {
    const notice = { title: 'Someone wrote to Di bot', botIds: [diBot.id] };
    expect(await heard('Someone wrote', () => core.services.notifications.notify(notice))).toEqual(live(di));
  });

  it('one about the computer itself: everyone, as before', async () => {
    expect(await heard('Phone paired', () => core.services.notifications.notify({ title: 'Phone paired' }))).toEqual(live(di, el, account));
  });

  it('one counted for the Mac says whose private bots it is about, and nobody once they are shared', async () => {
    const counted = (raise: () => unknown) => { const seq = core.services.notifications.noticeSeq(); raise(); return core.services.notifications.noticesSince(seq).map((n) => [...n.owners].sort()); };
    const says = (botId: string, more: { groupId?: string } = {}) => () => core.services.notifications.notify({ title: 'Done', ...more, push: { kind: 'done', botId, botName: 'Bot', text: 'Done' } });
    const own = (await account.call('bots.create', { name: 'Own bot', providerId: 'claude-code' })).result as Bot;
    const group = core.services.groups.create({ name: 'Both', botIds: [diBot.id, elBot.id] });
    expect(counted(says(diBot.id))).toEqual([['acc_di']]);
    expect(counted(says(own.id))).toEqual([['']]);
    expect(counted(says(diBot.id, { groupId: group.id }))).toEqual([['acc_di', 'acc_el']]);
    await di.call('bots.update', { id: diBot.id, patch: { shared: true } });
    expect(counted(says(diBot.id))).toEqual([[]]);
    expect(counted(says(diBot.id, { groupId: group.id }))).toEqual([['acc_el']]);
    await di.call('bots.update', { id: diBot.id, patch: { shared: false } });
  });

  describe('and so do a workflow’s live events', () => {
    let workflowId: string;
    const at = { x: 0, y: 0 };
    const board = (...botIds: string[]) => ({
      nodes: [{ ...at, id: 'text', kind: 'prompt', text: 'the numbers' }, ...botIds.map((botId, i) => ({ ...at, id: `bot${i}`, kind: 'agent', botId, task: 'Read {{previous}}' }))] as WorkflowNode[],
      edges: botIds.map((_, i) => ({ id: `e${i}`, from: 'text', to: `bot${i}` })),
    });
    /** which of a workflow's events each person's open app got while `act` ran */
    async function got(act: () => unknown): Promise<{ di: string[]; el: string[] }> {
      for (const p of [di, el]) p.events.length = 0;
      await act();
      for (const p of [di, el]) await p.call('system.ping');
      const of = (p: Person) => [...new Set(p.events.map((e) => e.event).filter((e) => /^workflow\.(run|chat|chat\.edit|versions)$/.test(e)))].sort();
      return { di: of(di), el: of(el) };
    }
    const run = async () => {
      const r = core.services.workflows.run(workflowId);
      await until(() => core.services.workflows.runs(workflowId).some((x) => x.id === r.id && x.endedAt));
    };
    /** the chat changes its model, then its bot takes a step away and puts it back */
    const chat = async () => {
      core.services.workflowChat.pick(workflowId, { providerId: 'claude-code' });
      const thread = core.services.threads.create({ botId: diBot.id, title: 'Numbers', workflow: { id: workflowId, runId: 'chat' } });
      const agent = { botId: diBot.id, threadId: thread.id } as Parameters<typeof core.services.workflowChat.edit>[0];
      core.services.workflowChat.edit(agent, { id: workflowId, edits: [{ op: 'remove', id: 'bot0' }] });
      core.services.workflowChat.edit(agent, { id: workflowId, edits: [{ op: 'add', node: { id: 'bot0', kind: 'agent', botId: diBot.id, task: 'Read {{previous}}' } as never }, { op: 'connect', from: 'text', to: 'bot0' }] });
    };

    beforeAll(() => { workflowId = core.services.workflows.create({ name: 'Numbers', ...board(diBot.id) }).id; });

    it('its runs: whoever may use every bot in it', async () => {
      const mine = await got(run);
      expect(mine.di).toContain('workflow.run');
      expect(mine.el).toEqual([]);
      await di.call('bots.update', { id: diBot.id, patch: { shared: true } });
      expect((await got(run)).el).toContain('workflow.run');
      await di.call('bots.update', { id: diBot.id, patch: { shared: false } });
    });

    it('a run going on after its board changed: still whoever may use the bots it started with', async () => {
      const heard = await got(async () => {
        const r = core.services.workflows.run(workflowId);
        core.services.workflows.update(workflowId, board(elBot.id));
        await until(() => core.services.workflows.runs(workflowId).some((x) => x.id === r.id && x.endedAt));
      });
      expect(heard.el).not.toContain('workflow.run');
      core.services.workflows.update(workflowId, board(diBot.id));
    });

    it('its chat, the chat’s edits and its versions: whoever may change it, as when they are asked for', async () => {
      const mine = await got(chat);
      expect(mine.di).toEqual(expect.arrayContaining(['workflow.chat', 'workflow.chat.edit']));
      expect(mine.el).toEqual([]);
      await di.call('bots.update', { id: diBot.id, patch: { shared: true } });
      expect((await el.call('workflows.chat.get', { id: workflowId })).error?.code).toBe('forbidden');
      expect((await el.call('workflows.versions', { id: workflowId })).error?.code).toBe('forbidden');
      expect((await got(chat)).el).toEqual([]);
      expect((await got(run)).di).toContain('workflow.versions');
      await di.call('bots.update', { id: diBot.id, patch: { shared: false } });
    });
  });

  describe('and so do the calls on a workflow’s run', () => {
    const at = { x: 0, y: 0 };
    const board = (botId: string) => ({
      nodes: [{ ...at, id: 'ask', kind: 'approval', question: 'Send them?' }, { ...at, id: 'bot', kind: 'agent', botId, task: 'Read {{previous}}' }] as WorkflowNode[],
      edges: [{ id: 'e', from: 'ask', to: 'bot' }],
    });
    const status = (workflowId: string, runId: string) => core.services.workflows.runs(workflowId).find((r) => r.id === runId)!.status;

    it('stopping it, trying it again and answering it: whoever may use every bot in the workflow', async () => {
      const w = core.services.workflows.create({ name: 'Asks', ...board(diBot.id) });
      const runId = core.services.workflows.run(w.id).id;
      const calls = [['workflows.stop', { runId }], ['workflows.answer', { runId, approve: true }], ['workflows.retry', { runId }]] as const;
      const refused = async () => { for (const p of [el, account]) for (const [method, params] of calls) expect((await p.call(method, params)).error?.code, method).toBe('forbidden'); };
      await refused();
      expect(status(w.id, runId)).toBe('waiting');
      expect((await di.call('workflows.stop', { runId })).ok).toBe(true);
      await refused();
      expect(status(w.id, runId)).toBe('stopped');
      expect((await di.call('workflows.retry', { runId })).ok).toBe(true);
      expect(status(w.id, runId)).toBe('waiting');
      await di.call('bots.update', { id: diBot.id, patch: { shared: true } });
      expect((await el.call('workflows.answer', { runId, approve: true })).ok).toBe(true);
      await until(() => status(w.id, runId) === 'done');
      await di.call('bots.update', { id: diBot.id, patch: { shared: false } });
    });

    it('a run going on after its board changed: still whoever may use the bots it started with', async () => {
      const w = core.services.workflows.create({ name: 'Asks again', ...board(diBot.id) });
      const runId = core.services.workflows.run(w.id).id;
      core.services.workflows.update(w.id, board(elBot.id));
      expect((await el.call('workflows.answer', { runId, approve: true })).error?.code).toBe('forbidden');
      expect(status(w.id, runId)).toBe('waiting');
      core.services.workflows.cancelRun(runId);
    });

    it('a run that isn’t there says so', async () => {
      expect((await el.call('workflows.stop', { runId: 'wfr_none' })).error?.code).toBe('not_found');
    });
  });

  describe('a workflow’s step that names no bot (a model’s, a condition’s) runs on a bot of the person the run is for', () => {
    const at = { x: 0, y: 0 };
    const start = { ...at, id: 'start', kind: 'trigger', trigger: { type: 'schedule', cron: '0 0 1 1 *' } };
    const board = (kind: 'llm' | 'condition' = 'llm', words = 'Sum it up') => ({
      nodes: [start, { ...at, id: 'model', kind, ...(kind === 'llm' ? { prompt: words } : { rule: words }) }] as WorkflowNode[],
      edges: [{ id: 'e', from: 'start', to: 'model' }],
    });
    const make = async (who: Person, b: { nodes: WorkflowNode[]; edges: unknown[] } = board()) => ((await who.call('workflows.create', { name: 'Model', ...b })).result as { id: string }).id;
    const newest = (id: string) => core.services.workflows.runs(id, 1)[0]!;
    /** whose bot the newest run's model step ran on (its error, when it ran on none), once the run ended */
    const ranOn = async (id: string) => {
      await until(() => !!newest(id).endedAt);
      const s = newest(id).stepRuns.at(-1)!;
      return s.threadId ? core.services.bots.require(core.services.threads.require(s.threadId).botId).memberId ?? 'account' : s.attempts.at(-1)?.error;
    };
    const pressed = async (who: Person, id: string) => { expect((await who.call('workflows.run', { id })).ok).toBe(true); return ranOn(id); };
    const due = async (id: string) => { core.services.workflows.due(id, 'start'); return ranOn(id); };
    const share = (who: Person, bot: Bot, shared: boolean) => who.call('bots.update', { id: bot.id, patch: { shared } });

    it('started by hand: whoever started it', async () => {
      for (const kind of ['llm', 'condition'] as const) {
        const id = await make(di, board(kind));
        expect(await pressed(di, id), kind).toBe('acc_di');
        expect(await pressed(el, id), kind).toBe('acc_el');
        expect(await pressed(account, id), kind).toBe('account');
      }
    });

    it('tried again: whoever tries it again, in a chat on their own bot', async () => {
      const id = await make(di);
      let answer = () => undefined as void;
      runtime.reply = () => new Promise<string>((r) => { answer = () => r('ok'); });
      const runId = ((await di.call('workflows.run', { id })).result as { id: string }).id;
      await until(() => !!newest(id).stepRuns.at(-1)!.threadId);
      expect((await di.call('workflows.stop', { runId })).ok).toBe(true);
      answer();
      runtime.reply = () => 'ok';
      expect(await ranOn(id)).toBe('acc_di');
      expect((await el.call('workflows.retry', { runId })).ok).toBe(true);
      expect(await ranOn(id)).toBe('acc_el');
    });

    it('started by its schedule: whoever made it, last changed what it does, or switched it on', async () => {
      const id = await make(di);
      expect(await due(id)).toBe('acc_di');
      // a new name changes nothing it does
      expect((await el.call('workflows.update', { id, patch: { name: 'Renamed' } })).ok).toBe(true);
      expect(await due(id)).toBe('acc_di');
      expect((await el.call('workflows.update', { id, patch: board('llm', 'Something else') })).ok).toBe(true);
      expect(await due(id)).toBe('acc_el');
      for (const enabled of [false, true]) expect((await di.call('workflows.update', { id, patch: { enabled } })).ok).toBe(true);
      expect(await due(id)).toBe('acc_di');
    });

    it('nobody known to have made it: the person of the bots on it, else a shared bot, else none', async () => {
      const { nodes, edges } = board();
      const theirs = core.services.workflows.create({ name: 'From before', nodes: [{ ...at, id: 'bot', kind: 'agent', botId: elBot.id, task: 'Go' } as WorkflowNode, ...nodes], edges });
      expect(await due(theirs.id)).toBe('acc_el');
      const w = core.services.workflows.create({ name: 'From before', nodes, edges });
      expect(await due(w.id)).toBe('Add a bot first');
      expect(newest(w.id).status).toBe('failed');
      await share(el, elBot, true);
      expect(await due(w.id)).toBe('acc_el');
      await share(el, elBot, false);
    });

    it('someone with no bot of their own, or since removed: a shared one, else none', async () => {
      const cy = await pairMember('acc_cy2', 'full');
      const id = await make(cy);
      expect(await pressed(cy, id)).toBe('Add a bot first');
      await share(di, diBot, true);
      expect(await pressed(cy, id)).toBe('acc_di');
      await share(di, diBot, false);
      // once removed, their own bot isn't used either, and their workflow starts by itself no more
      expect((await cy.call('bots.create', { name: 'Cy bot', providerId: 'claude-code' })).ok).toBe(true);
      expect(await due(id)).toBe('acc_cy2');
      core.services.devices.revokeMember('acc_cy2');
      const last = newest(id).id;
      core.services.workflows.due(id, 'start');
      expect(newest(id).id).toBe(last);
    });
  });

  it('a workflow’s chat runs on a bot of the person who writes, whoever’s bot has the picked agent', async () => {
    await di.call('bots.update', { id: diBot.id, patch: { providerId: 'codex' } });
    const w = core.services.workflows.create({ name: 'Built in chat', nodes: [{ x: 0, y: 0, id: 'text', kind: 'prompt', text: 'the numbers' }] as WorkflowNode[], edges: [] });
    expect((await account.call('workflows.chat.pick', { id: w.id, pick: { providerId: 'codex' } })).ok).toBe(true);
    const sent = await account.call('workflows.chat.send', { id: w.id, text: 'Add a step', steps: [], attachments: [] });
    expect(sent.error).toBeUndefined();
    const thread = core.services.threads.require((sent.result as { chat: { threadId: string } }).chat.threadId);
    expect(core.services.bots.require(thread.botId).memberId).toBeUndefined();
    expect(thread.providerId).toBe('codex');
    expect((await account.call('threads.messages', { id: thread.id })).ok).toBe(true);
    await di.call('bots.update', { id: diBot.id, patch: { providerId: 'claude-code' } });
  });
});
