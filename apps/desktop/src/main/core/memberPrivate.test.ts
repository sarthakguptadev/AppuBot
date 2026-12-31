/**
 * A private bot stays its person's on a computer several people use (memberAccess.ts): another member and the admins find
 * nothing of it in lists, files, usage, the Dashboard, downloads or backups, and a shared bot, which anybody may ask, tells
 * nothing of it. Its group and workflow stay its person's once it is deleted. When its person is removed it rests: nobody
 * sees it, nothing of it runs, and all of it is back with them. A computer with one person works as it did.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Bot, Dashboard, FileAttachment, Group, Workflow, WorkflowNode } from '@appubot/protocol';
import { createCore, type Core } from './app';
import type { AgentContext } from './auth';
import type { CoreCtx, CoreDeps } from './context';
import { BackupService, unpack } from './services/backup';
import { BOTS_PAST_FILE } from './services/botPast';
import { FakeRuntime } from './testing/fakeRuntime';
import { TestPhone } from './testing/channelPhone';
import { silentLogger } from './util';

/** what the disk says is free (as it is unless a test sets it) */
const disk = vi.hoisted(() => ({ free: undefined as number | undefined }));
vi.mock('node:fs/promises', async (real) => {
  const fs = await real<typeof import('node:fs/promises')>();
  return { ...fs, statfs: async (p: string) => (disk.free === undefined ? fs.statfs(p) : { blocks: 20 * 1024 ** 3, bavail: disk.free, bsize: 1 }) };
});

const CLOUD: CoreDeps['cloud'] = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 6 };
const until = async (test: () => boolean, ms = 15_000) => { const end = Date.now() + ms; while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };
const hasUnzip = (() => { try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** Telegram's API: the webhook each bot has now, by its token */
const webhooks = new Map<string, string>();
const telegram = (async (input: string | URL | Request, init?: RequestInit) => {
  const m = /api\.telegram\.org\/bot([^/]+)\/(\w+)/.exec(String(input instanceof Request ? input.url : input));
  if (!m) throw new Error('offline');
  const [, token, method] = m as unknown as [string, string, string];
  let params: Record<string, unknown> = {};
  try { params = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}; } catch { /* a form */ }
  if (method === 'setWebhook') webhooks.set(token, String(params.url));
  if (method === 'deleteWebhook') webhooks.delete(token);
  const result = method === 'getMe' ? { id: 7, is_bot: true, first_name: 'Zed', username: 'zed_bot' }
    : method === 'getWebhookInfo' ? { url: webhooks.get(token) ?? '', has_custom_certificate: false, pending_update_count: 0 }
      : method === 'sendMessage' ? { message_id: 1, date: 0, chat: { id: 100, type: 'private' }, text: '' } : true;
  return Response.json({ ok: true, result });
}) as typeof fetch;

interface Res { ok: boolean; result?: unknown; error?: { code: string; message: string } }
interface Person { token: string; events: { event: string; payload: unknown }[]; call(method: string, params?: unknown): Promise<Res>; get(path: string): Promise<{ status: number; body: Buffer }>; close(): void }

const roots: string[] = [];
const cores: Core[] = [];
const phones: TestPhone[] = [];

function makeCore(extra: Partial<CoreDeps> = {}): { core: Core; runtime: () => FakeRuntime; root: string } {
  const root = mkdtempSync(join(tmpdir(), 'appubot-private-'));
  roots.push(root);
  let runtime!: FakeRuntime;
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: false, error: 'headless' }),
    version: '2026.12.23', hostName: 'Acme', log: silentLogger, validate: true, port: 0, quiet: true, homeDir: join(root, 'home'),
    computerBackends: () => [], helperTransport: () => null, fetch: telegram,
    ...extra,
  });
  cores.push(core);
  return { core, runtime: () => runtime, root };
}

async function pair(core: Core, id: string, as: Parameters<Core['services']['devices']['startPairing']>[1]): Promise<Person> {
  const info = await core.services.devices.startPairing(120, as);
  const phone = await TestPhone.direct(`ws://127.0.0.1:${core.gateway.port}/secure`, info.connectKey!);
  phones.push(phone);
  const paired = await phone.request('POST', '/api/pair', { code: info.code, device: { id: `${id}-phone`, name: id, platform: 'ios' } });
  const { token, deviceId } = paired.json as { token: string; deviceId: string };
  await phone.openGateway(1, token, deviceId);
  const events: Person['events'] = [];
  let n = 0;
  const call = async (method: string, params: unknown = {}): Promise<Res> => {
    const rid = `${id}-${++n}`;
    phone.sendText(1, JSON.stringify({ type: 'req', id: rid, method, params }));
    for (;;) {
      const f = JSON.parse(await phone.nextText(1, 15_000)) as { type: string; id?: string; event?: string; payload?: unknown };
      if (f.type === 'event') events.push({ event: f.event!, payload: f.payload });
      if (f.type === 'res' && f.id === rid) return f as unknown as Res;
    }
  };
  const get = (path: string) => phone.requestRaw('GET', path, undefined, { authorization: `Bearer ${token}` });
  return { token, events, call, get, close: () => phone.close() };
}
const pairMember = (core: Core, id: string, role: 'owner' | 'full') => pair(core, id, { role, member: { id, email: `${id}@acme.test` } });

afterAll(async () => {
  for (const p of phones) p.close();
  for (const c of cores) await c.stop();
  for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const at = { x: 0, y: 0 };
const steps = (...botIds: string[]) => ({
  nodes: [{ ...at, id: 'start', kind: 'trigger', trigger: { type: 'schedule', cron: '0 0 1 1 *' } }, ...botIds.map((botId, i) => ({ ...at, id: `bot${i}`, kind: 'agent', botId, task: 'zedwork' }))] as WorkflowNode[],
  edges: botIds.map((_, i) => ({ id: `e${i}`, from: 'start', to: `bot${i}` })),
});
/** every file under a folder, by its path in it */
const under = (dir: string, rel = ''): string[] => readdirSync(join(dir, rel)).flatMap((n) => { const p = join(rel, n); return statSync(join(dir, p)).isDirectory() ? under(dir, p) : [p]; });
/** a line of Claude Code's log: one answer written in the folder `cwd` */
const spent = (cwd: string, id: string) => JSON.stringify({ type: 'assistant', cwd, timestamp: new Date().toISOString(), requestId: id, sessionId: id, message: { id, model: 'claude-sonnet-4-6', role: 'assistant', usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });

/** Everything named after Zed, a private bot, and Open, a shared one, made on a computer. `zed` in any answer gives Zed away. */
interface World { zed: Bot; open: Bot; zedThread: string; group: Group; groupThread: string; flow: Workflow; file: FileAttachment; routineId: string; channelId: string }
async function fill(core: Core, call: (method: string, params?: unknown) => Promise<Res>, root: string): Promise<World> {
  const s = core.services;
  const ask = async <T>(method: string, params: unknown): Promise<T> => { const r = await call(method, params); if (!r.ok) throw new Error(`${method}: ${r.error?.message}`); return r.result as T; };
  const zed = await ask<Bot>('bots.create', { name: 'Zed', providerId: 'claude-code' });
  const made = await ask<Bot>('bots.create', { name: 'Open', providerId: 'claude-code' });
  const open = await ask<Bot>('bots.update', { id: made.id, patch: { shared: true } });
  const sent = await ask<{ userMessage: { threadId: string } }>('chat.send', { botId: zed.id, text: 'zedword', attachments: [], images: [] });
  const zedThread = sent.userMessage.threadId;
  await until(() => s.threads.messages(zedThread).some((m) => m.role === 'agent' && m.status === 'complete'));
  writeFileSync(join(zed.workspace, 'plan.md'), 'zedplan');
  writeFileSync(join(open.workspace, 'open.md'), 'openplan');
  const give = async (threadId: string, name: string, words: string): Promise<FileAttachment> => {
    const f = s.files.upload(new TextEncoder().encode(words), name, 'text/plain');
    await ask('chat.send', { threadId, text: 'take this', attachments: [f], images: [] });
    await until(() => !s.chat.isBusy(threadId));
    return f;
  };
  const file = await give(zedThread, 'zed.txt', 'zedfile');
  await give(s.threads.chatFor(open.id).id, 'open.txt', 'open');
  s.dashboard.agentSet({ botId: zed.id, threadId: zedThread } as AgentContext, { id: 'zedcard', title: 'Zed card', kind: 'number', data: { value: 7 } } as never);
  s.dashboard.agentSet({ botId: open.id, threadId: s.threads.chatFor(open.id).id } as AgentContext, { id: 'opencard', title: 'Open card', kind: 'number', data: { value: 8 } } as never);
  const group = await ask<Group>('groups.create', { name: 'Zed room', botIds: [zed.id, open.id] });
  await ask('groups.send', { id: group.id, text: '@Zed @Open zedroom' });
  await until(() => s.threads.list({ limit: 1000 }).filter((t) => t.groupId === group.id).length === 2 && !s.groups.list().find((g) => g.id === group.id)!.working.length);
  const groupThread = s.threads.list({ limit: 1000 }).find((t) => t.groupId === group.id && t.botId === open.id)!.id;
  const flow = await ask<Workflow>('workflows.create', { name: 'Zed flow', ...steps(zed.id) });
  const run = await ask<{ id: string }>('workflows.run', { id: flow.id });
  await until(() => s.workflows.runs(flow.id).some((r) => r.id === run.id && !!r.endedAt));
  const routine = await ask<{ id: string }>('routines.create', { botId: zed.id, name: 'Zed brief', prompt: 'zedbrief', schedule: '0 9 * * *', enabled: true, deliverTo: 'thread' });
  const channel = s.channels.add({ botId: zed.id });
  await s.channels.configure({ id: channel.id, token: '123:zed', enabled: true });
  const logs = join(root, 'home', '.claude', 'projects', 'bots');
  mkdirSync(logs, { recursive: true });
  await until(() => { const l = s.search.library({ limit: 50 }); return !l.indexing && l.items.length === 2; });
  writeFileSync(join(logs, 's.jsonl'), [spent(zed.workspace, 'm1'), spent(open.workspace, 'm2')].join('\n') + '\n');
  return { zed, open, zedThread, group, groupThread, flow, file, routineId: routine.id, channelId: channel.id };
}

describe('on a computer several people use', () => {
  let core: Core;
  let runtime: () => FakeRuntime;
  let root: string;
  let ada: Person, bo: Person, cy: Person;
  let w: World;
  /** everything of Zed's in what a call answers, or in what a person was sent */
  const mentions = (v: unknown): boolean => {
    const text = JSON.stringify(v) ?? '';
    return /zed/i.test(text) || [w.zed.id, w.zedThread, w.group.id, w.groupThread, w.flow.id, w.file.id, w.routineId].some((id) => text.includes(id));
  };
  const LISTS: [string, unknown][] = [
    ['bots.list', {}], ['threads.list', {}], ['routines.list', {}], ['routines.runs', { from: 0, to: 4e12 }], ['workflows.list', {}], ['workflows.places', {}], ['workflows.folders', {}],
    ['groups.list', {}], ['channels.list', {}], ['messengers.list', {}], ['skills.list', {}], ['files.list', { limit: 50 }], ['files.library', { limit: 50 }], ['files.folders', {}],
    ['files.libraryPlaces', { recentSince: 0 }], ['storage.list', { part: 'files' }], ['storage.list', { part: 'agents' }], ['usage.summary', { range: '30d' }], ['usage.summary', { range: '30d', scope: 'bots' }],
    ['permissions.list', {}], ['dashboard.get', {}], ['bots.exportable', {}],
  ];
  const seen = async (who: Person): Promise<string[]> => {
    const out: string[] = [];
    for (const [method, params] of LISTS) { const r = await who.call(method, params); expect(r.error, method).toBeUndefined(); if (mentions(r.result)) out.push(method); }
    return [...new Set(out)];
  };
  const asOpen = (): AgentContext => ({ botId: w.open.id, threadId: core.services.threads.chatFor(w.open.id).id }) as AgentContext;
  /** what is in a person's own copy of everything: its file names and all the words in it */
  const exported = async (who: Person): Promise<{ id: string; names: string[]; words: string }> => {
    const r = await who.call('cloud.export');
    expect(r.error).toBeUndefined();
    const id = (r.result as { fileId: string }).fileId;
    const got = await who.get(`/files/${id}?download=1`);
    expect(got.status).toBe(200);
    const dir = mkdtempSync(join(root, 'zip-'));
    writeFileSync(join(dir, 'x.zip'), got.body);
    execFileSync('unzip', ['-qq', join(dir, 'x.zip'), '-d', join(dir, 'x')]);
    const names = under(join(dir, 'x'));
    return { id, names, words: names.map((n) => readFileSync(join(dir, 'x', n), 'latin1')).join('\n') };
  };

  beforeAll(async () => {
    ({ core, runtime, root } = makeCore({ cloud: CLOUD, relaunch: () => undefined }));
    await core.start();
    runtime().reply = () => 'ok';
    core.services.system.setCloudState({ state: 'ok', logins: 'own' });
    ada = await pairMember(core, 'acc_ada', 'owner');
    bo = await pairMember(core, 'acc_bo', 'full');
    cy = await pairMember(core, 'acc_cy', 'full');
    w = await fill(core, bo.call, root);
  });

  it('another member and an admin find nothing of a private bot in any list, and its person finds all of it', async () => {
    expect(await seen(cy)).toEqual([]);
    expect(await seen(ada)).toEqual([]);
    expect(await seen(bo)).toEqual(expect.arrayContaining(['bots.list', 'threads.list', 'routines.list', 'workflows.list', 'groups.list', 'channels.list', 'files.list', 'files.library', 'files.libraryPlaces', 'usage.summary', 'dashboard.get']));
    // what is shared is there for everyone
    expect(((await cy.call('dashboard.get')).result as Dashboard).cards.map((c) => c.id)).toEqual(['opencard']);
    expect(((await cy.call('files.list', {})).result as FileAttachment[]).map((f) => f.name)).toEqual(['open.txt']);
    expect(JSON.stringify((await cy.call('usage.summary', { range: '30d', scope: 'bots' })).result)).toContain(basename(w.open.workspace));
  });

  it('nor in what their open app is sent, nor by the ids of what is its own', async () => {
    for (const p of [ada, cy]) p.events.length = 0;
    core.services.dashboard.agentSet({ botId: w.zed.id, threadId: w.zedThread } as AgentContext, { id: 'zedcard', title: 'Zed card', kind: 'number', data: { value: 9 } } as never);
    core.services.workflows.folderAction({ type: 'create', id: 'wff_zed', name: 'Zed folder', workflowIds: [w.flow.id] });
    await bo.call('groups.send', { id: w.group.id, text: '@Open zedroom again' });
    await until(() => !core.services.groups.list().find((g) => g.id === w.group.id)!.working.length);
    for (const p of [ada, cy]) {
      await p.call('system.ping');
      expect(p.events.filter((e) => mentions(e.payload)).map((e) => e.event)).toEqual([]);
      const named: [string, unknown][] = [
        ['threads.messages', { id: w.groupThread }], ['chat.send', { threadId: w.groupThread, text: 'hi', attachments: [], images: [] }], ['groups.history', { id: w.group.id }],
        ['workflows.runs', { id: w.flow.id }], ['dashboard.remove', { id: 'zedcard' }], ['dashboard.refresh', { id: 'zedcard' }], ['files.pageView', { id: w.file.id }], ['files.delete', { ids: [w.file.id] }],
        ['chat.send', { botId: w.open.id, text: 'read this', attachments: [w.file], images: [] }],
      ];
      for (const [method, params] of named) expect((await p.call(method, params)).error?.code, method).toBe('forbidden');
      expect((await p.get(`/files/${w.file.id}`)).status).toBe(404);
    }
    expect((await bo.call('threads.messages', { id: w.groupThread })).ok).toBe(true);
  });

  it('a shared bot, which anybody may ask, tells nothing of it and can’t reach it', async () => {
    const { agentBridge, workflowTools, dashboard, handoffs } = core.services;
    const a = asOpen();
    expect(agentBridge.listBots(a).map((b) => b.id)).toEqual([w.open.id]);
    expect(() => agentBridge.botHistory(a, w.zed.id, undefined, 20)).toThrow(/No bot/);
    await expect((async () => agentBridge.getBot(a, w.zed.id))()).rejects.toThrow(/No bot/);
    await expect(agentBridge.messageBot(a, { bot: 'Zed', text: 'hi', wait: false })).rejects.toThrow(/No bot/);
    expect(agentBridge.listGroups(a)).toEqual([]);
    expect(() => agentBridge.postToGroup(a, 'Zed room', 'hi')).toThrow(/No group/);
    expect(workflowTools.list(a).text).toBe('No workflows yet.');
    expect(() => workflowTools.get(a, w.flow.id)).toThrow(/No workflow/);
    expect(() => workflowTools.runs(a, w.flow.id)).toThrow(/No workflow/);
    await expect(workflowTools.run(a, { id: w.flow.id, dryRun: true })).rejects.toThrow(/No workflow/);
    expect(mentions(dashboard.agentList(a))).toBe(false);
    expect(() => dashboard.agentRemove(a, 'zedcard')).toThrow(/No card/);
    // naming it in the shared bot's chat hands nothing over
    expect((handoffs as unknown as { bots(id: string): { id: string }[] }).bots(w.open.id).map((b) => b.id)).toEqual([w.open.id]);
    // a new chat of it borrows no commands (they name skills) from the private bot's, one of the private bot does
    core.services.threads.update(w.zedThread, { commands: [{ name: 'zedskill', description: 'zed' }], models: [{ id: 'm', name: 'M' }] } as never);
    expect(core.services.threads.create({ botId: w.zed.id }).commands).toHaveLength(1);
    const fresh = core.services.threads.create({ botId: w.open.id });
    expect(fresh.models).toEqual([expect.objectContaining({ id: 'm' })]);
    expect((await cy.call('threads.commands', { id: fresh.id })).result).toEqual({ commands: [] });
    // nor does it keep what it borrowed while it was private itself
    const late = (await bo.call('bots.create', { name: 'Late', providerId: 'claude-code' })).result as Bot;
    const chat = core.services.threads.chatFor(late.id).id;
    core.services.threads.update(chat, { commands: [{ name: 'zedskill', description: 'zed' }] });
    await bo.call('bots.update', { id: late.id, patch: { shared: true } });
    expect((await cy.call('threads.commands', { id: chat })).result).toEqual({ commands: [] });
    await bo.call('bots.delete', { id: late.id });
    // the private bot itself still reaches its person's bots and shared ones
    const z = { botId: w.zed.id, threadId: w.zedThread } as AgentContext;
    expect(agentBridge.listBots(z).map((b) => b.id).sort()).toEqual([w.zed.id, w.open.id].sort());
    expect(workflowTools.list(z).text).toContain('Zed flow');
    expect(agentBridge.listGroups(z)).toHaveLength(1);
  });

  it.skipIf(!hasUnzip)('“Download everything” holds what the one who asks may use, and is theirs alone', async () => {
    const theirs = await exported(cy);
    expect(theirs.names).toContain(join('AppuBot', basename(w.open.workspace), 'open.md'));
    expect(theirs.names.filter((n) => n.includes(basename(w.zed.workspace)))).toEqual([]);
    expect(mentions(theirs.words)).toBe(false);
    const admins = await exported(ada);
    expect(mentions(admins.words) || admins.names.some((n) => mentions(n))).toBe(false);
    const mine = await exported(bo);
    expect(mine.names).toContain(join('AppuBot', basename(w.zed.workspace), 'plan.md'));
    for (const word of ['zedplan', 'zedword', 'zedfile', 'zedbrief', 'zedroom', 'Zed flow', 'Zed card']) expect(mine.words, word).toContain(word);
    // each has their own, and fetches no one else's
    for (const p of [ada, cy]) expect((await p.get(`/files/${mine.id}`)).status).toBe(404);
    expect(((await cy.call('files.list', {})).result as FileAttachment[]).filter((f) => f.id === mine.id || f.id === admins.id)).toEqual([]);
    expect((await cy.get(`/files/${theirs.id}`)).status).toBe(200);
  });

  it('a backup’s download leaves it out, and one that would take it off the computer isn’t restored', async () => {
    const { backup } = core.services;
    await ada.call('backup.configure', { password: 'correct horse' });
    await ada.call('backup.run');
    await until(() => !backup.status().running);
    const id = backup.status().backups[0]!.id;
    const got = (await ada.call('backup.download', { id })).result as FileAttachment;
    const file = await ada.get(`/files/${got.id}`);
    expect(file.status).toBe(200);
    expect((await cy.get(`/files/${got.id}`)).status).toBe(404);
    const dir = mkdtempSync(join(root, 'bak-'));
    writeFileSync(join(dir, 'x.bak'), file.body);
    await unpack(join(dir, 'x.bak'), 'correct horse', join(dir, 'x'));
    const names = under(join(dir, 'x'));
    expect(names).toContain(join('bots', basename(w.open.workspace), 'open.md'));
    expect(mentions([names, names.map((n) => readFileSync(join(dir, 'x', n), 'latin1'))])).toBe(false);
    // the whole one stays on the computer
    await unpack(join(root, 'data', 'backups', id), 'correct horse', join(dir, 'whole'));
    expect(under(join(dir, 'whole'))).toContain(join('bots', basename(w.zed.workspace), 'plan.md'));
    expect(existsSync(join(root, 'data', 'backup-copy'))).toBe(false);
    const back = await ada.call('backup.restore', { fileId: got.id, password: 'correct horse' });
    expect(back.error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('private bot') });
  });

  it('two people download a backup at once: each file is whole, and nothing unpacked is left', async () => {
    const { backup } = core.services;
    const big = randomBytes(3_000_000);
    for (const b of [w.open, w.zed]) writeFileSync(join(b.workspace, 'big.bin'), big);
    await ada.call('backup.run');
    await until(() => !backup.status().running);
    const id = backup.status().backups[0]!.id;
    const people = ['acc_ada', 'acc_bo', 'acc_cy'];
    // the others are packed once the first one is done
    const inner = backup as unknown as { pack(...a: unknown[]): Promise<void> };
    const pack = inner.pack.bind(backup);
    let first = true;
    let done!: () => void;
    const one = new Promise<void>((r) => { done = r; });
    inner.pack = async (...a) => { if (first) first = false; else await one; return pack(...a); };
    const got = await Promise.all(people.map((member) => backup.download(id, { role: 'owner', member }).then((f) => { done(); return f; })));
    delete (inner as { pack?: unknown }).pack;
    for (const [i, person] of people.entries()) {
      const dir = mkdtempSync(join(root, 'two-'));
      await unpack(core.services.files.getRecord(got[i]!.id)!.storedPath, 'correct horse', join(dir, 'x'));
      expect(readFileSync(join(dir, 'x', 'bots', basename(w.open.workspace), 'big.bin')).equals(big), person).toBe(true);
      expect(readFileSync(join(dir, 'x', 'bots', basename(w.open.workspace), 'open.md'), 'utf8')).toBe('openplan');
      const zed = join(dir, 'x', 'bots', basename(w.zed.workspace), 'big.bin');
      expect(person === 'acc_bo' ? readFileSync(zed).equals(big) : !existsSync(zed)).toBe(true);
      expect(JSON.parse(readFileSync(join(dir, 'x', 'data', 'bots.json'), 'utf8'))).not.toEqual([]);
    }
    expect(existsSync(join(root, 'data', 'backup-copy'))).toBe(false);
    for (const b of [w.open, w.zed]) rmSync(join(b.workspace, 'big.bin'));
  });

  it('a download is never begun when what it unpacks would leave the disk nearly full', async () => {
    const { backup, files } = core.services;
    const film = join(w.zed.workspace, 'film.bin');
    writeFileSync(film, Buffer.alloc(3_000_000));
    await ada.call('backup.run');
    await until(() => !backup.status().running);
    const { id, size } = backup.status().backups[0]!;
    rmSync(film);
    expect(size).toBeLessThan(1_000_000);
    const kept = readdirSync(core.ctx.paths.filesDir).length;
    // room for the file it makes, not for all the backup holds
    disk.free = 1024 ** 3 + 2_900_000;
    const r = await ada.call('backup.download', { id });
    expect(r.error).toEqual(expect.objectContaining({ code: 'no_space', message: 'Not enough free space: this needs 1.1 GB, and 1.0 GB is free.' }));
    expect(files.list().filter((f) => f.name === id)).toEqual([]);
    expect(readdirSync(core.ctx.paths.filesDir).length).toBeLessThanOrEqual(kept);
    expect(existsSync(join(root, 'data', 'backup-copy'))).toBe(false);
    disk.free = 1024 ** 3 + 8_000_000;
    expect((await ada.call('backup.download', { id })).error).toBeUndefined();
    disk.free = undefined;
    await backup.delete(id);
    await ada.call('backup.run');
    await until(() => !backup.status().running);
  });

  it('a download whose unpacked files go missing fails, and what a crash left unpacked is cleared at the start', async () => {
    const { backup, files } = core.services;
    const id = backup.status().backups[0]!.id;
    const copies = join(root, 'data', 'backup-copy');
    const before = files.list().map((f) => f.id);
    const inner = backup as unknown as { pack(...a: unknown[]): Promise<void> };
    const pack = inner.pack.bind(backup);
    inner.pack = (...a) => { for (const d of readdirSync(copies)) rmSync(join(copies, d, 'bots'), { recursive: true }); return pack(...a); };
    const lost = await ada.call('backup.download', { id });
    delete (inner as { pack?: unknown }).pack;
    expect(lost.error?.code).toBe('internal');
    expect(files.list().filter((f) => !before.includes(f.id))).toEqual([]);
    expect(existsSync(copies)).toBe(false);
    mkdirSync(join(copies, 'file_old', 'data'), { recursive: true });
    new BackupService((backup as unknown as { ctx: CoreCtx }).ctx);
    expect(existsSync(copies)).toBe(false);
  });

  it('each person’s digest counts what they see', async () => {
    const notify = vi.spyOn(core.services.notifications, 'notify');
    core.services.settings.update({ notifications: { ...core.services.settings.get().notifications, digest: true } });
    const ten = new Date(); ten.setHours(10, 0, 0, 0);
    expect(core.services.digest.check(ten)).toBe(true);
    const said = new Map(notify.mock.calls.map(([n]) => [n.person, n.body]));
    notify.mockRestore();
    for (const p of [ada, bo, cy]) { await p.call('system.ping'); p.events.length = 0; }
    expect(said.has(undefined)).toBe(false);
    expect(said.get('acc_bo')).not.toBe(said.get('acc_cy'));
    core.services.notifications.notify({ title: 'Today', person: 'acc_bo' });
    for (const p of [ada, bo, cy]) await p.call('system.ping');
    expect([ada, bo, cy].map((p) => p.events.filter((e) => e.event === 'notification').length)).toEqual([0, 1, 0]);
  });

  it('a group and a workflow stay their person’s after the private bot in them is deleted', async () => {
    const gone = (await bo.call('bots.create', { name: 'Zedgone', providerId: 'claude-code' })).result as Bot;
    const group = (await bo.call('groups.create', { name: 'Zedgone room', botIds: [gone.id, w.open.id] })).result as Group;
    const flow = (await bo.call('workflows.create', { name: 'Zedgone flow', ...steps(gone.id) })).result as Workflow;
    expect((await bo.call('bots.delete', { id: gone.id })).ok).toBe(true);
    const names = async (p: Person) => [...((await p.call('groups.list')).result as Group[]), ...((await p.call('workflows.list')).result as Workflow[])].map((x) => x.name).filter((n) => n.startsWith('Zedgone')).sort();
    expect(await names(bo)).toEqual(['Zedgone flow', 'Zedgone room']);
    for (const p of [ada, cy]) {
      expect(await names(p)).toEqual([]);
      expect((await p.call('groups.history', { id: group.id })).error?.code).toBe('forbidden');
      expect((await p.call('workflows.run', { id: flow.id })).error?.code).toBe('forbidden');
    }
    // one taken out of a group counts as well
    const pair = (await bo.call('groups.create', { name: 'Zedgone pair', botIds: [w.zed.id, w.open.id] })).result as Group;
    await bo.call('groups.update', { id: pair.id, patch: { botIds: [w.open.id] } });
    expect(await names(cy)).toEqual([]);
    expect(await names(bo)).toContain('Zedgone pair');
    for (const g of [group, pair]) await bo.call('groups.delete', { id: g.id });
    await bo.call('workflows.delete', { id: flow.id });
  });

  it('with a bot deleted before whose it was is kept, nobody else sees its group or its workflow', async () => {
    const s = core.services;
    const gone = (await bo.call('bots.create', { name: 'Zedold', providerId: 'claude-code' })).result as Bot;
    const group = (await bo.call('groups.create', { name: 'Zedold room', botIds: [gone.id, w.open.id] })).result as Group;
    await bo.call('groups.send', { id: group.id, text: '@Zedold zedroom' });
    await until(() => s.groups.writers(group.id).includes(gone.id) && !s.groups.list().find((g) => g.id === group.id)!.working.length);
    const flow = (await bo.call('workflows.create', { name: 'Zedold flow', ...steps(gone.id) })).result as Workflow;
    await bo.call('bots.delete', { id: gone.id });
    // as an earlier version left it: nothing kept, and read once at the start
    const { file } = s.past as unknown as { file: { set(v: unknown): void } };
    file.set({ bots: {}, groups: {} });
    s.past.start();
    for (const p of [ada, cy]) expect(await seen(p)).toEqual([]);
    expect(((await bo.call('workflows.list')).result as Workflow[]).map((x) => x.id)).toContain(flow.id);
    await s.groups.delete(group.id);
    await bo.call('workflows.delete', { id: flow.id });
  });

  it('a workflow nobody here may see doesn’t start by itself, and what it was running stops', async () => {
    const s = core.services;
    const gone = (await bo.call('bots.create', { name: 'Zedlost', providerId: 'claude-code' })).result as Bot;
    const make = async (name: string, ...ids: string[]) => {
      const { nodes, edges } = steps(...ids);
      const listen = { ...at, id: 'heard', kind: 'trigger', trigger: { type: 'telegram', via: 'tg' } } as WorkflowNode;
      return (await bo.call('workflows.create', { name, nodes: [...nodes, listen], edges: [edges[0]!, { id: 'h', from: 'heard', to: 'bot0' }, { id: 'then', from: 'bot0', to: 'bot1' }] })).result as Workflow;
    };
    const lost = await make('Zedlost flow', w.open.id, gone.id);
    const kept = await make('Zedlost own', w.open.id, gone.id);
    await bo.call('bots.delete', { id: gone.id });
    // as an earlier version left them: the bot's person isn't known, and only the second one's own is
    (s.past as unknown as { file: { set(v: unknown): void } }).file.set({ bots: {}, groups: {}, read: true });
    (s.workflows as unknown as { forgetPeople(ids: string[]): void }).forgetPeople([lost.id]);
    const restart = () => { s.workflows.stop(); s.workflows.start(); };
    restart();
    const next = (id: string) => s.workflows.list().find((x) => x.id === id)!.nextRunAt;
    expect([next(lost.id), next(kept.id)]).toEqual([undefined, expect.any(Number)]);
    const said = { service: 'telegram' as const, via: 'tg', conv: '9', text: 'hello' };
    s.workflows.due(lost.id, 'start');
    s.workflows.messageIn(said);
    expect(s.workflows.runs(lost.id)).toEqual([]);
    expect(s.workflows.runs(kept.id).map((r) => r.trigger)).toEqual(['message']);
    await until(() => s.workflows.runs(kept.id).every((r) => r.endedAt !== undefined));
    let release!: () => void;
    const held = new Promise<string>((r) => { release = () => r('late'); });
    runtime().reply = (text) => (text.includes('zedwork') ? held : 'ok');
    const going = s.workflows.run(lost.id, {});
    await until(() => s.workflows.findRun(going.id)!.status === 'running');
    restart();
    expect(s.workflows.findRun(going.id)!.status).toBe('stopped');
    release();
    runtime().reply = () => 'ok';
    for (const p of [ada, bo, cy]) expect(((await p.call('workflows.list')).result as Workflow[]).some((x) => x.id === lost.id)).toBe(false);
    for (const x of [lost, kept]) s.workflows.delete(x.id);
    // one with a bot no longer shared and another person's own: until it is shared again
    const own = (await cy.call('bots.create', { name: 'Cy own', providerId: 'claude-code' })).result as Bot;
    const both = s.workflows.create({ name: 'Cy flow', ...steps(own.id, w.open.id) }, { person: 'acc_cy' });
    for (const shared of [false, true]) {
      expect((await bo.call('bots.update', { id: w.open.id, patch: { shared } })).ok).toBe(true);
      expect(next(both.id)).toEqual(shared ? expect.any(Number) : undefined);
    }
    s.workflows.delete(both.id);
    await cy.call('bots.delete', { id: own.id });
  });

  it('once its person is removed it stops, nobody sees it, and an admin can’t take it over', async () => {
    const s = core.services;
    // a turn is running as it happens
    let release!: () => void;
    const held = new Promise<string>((r) => { release = () => r('late'); });
    runtime().reply = (text) => (text.includes('zedslow') ? held : 'ok');
    await bo.call('chat.send', { botId: w.zed.id, text: 'zedslow', attachments: [], images: [] });
    await until(() => s.chat.isBusy(w.zedThread));
    expect(webhooks.has('123:zed')).toBe(true);
    s.devices.revokeMember('acc_bo');
    await until(() => !webhooks.has('123:zed'));
    release();
    await until(() => !s.chat.isBusy(w.zedThread));
    expect(s.channels.listening()).toEqual([]);

    for (const p of [ada, cy]) expect(await seen(p)).toEqual([]);
    for (const patch of [{ memberId: 'acc_ada' }, { memberId: 'acc_cy' }, { memberId: '' }, { shared: true }, { name: 'Mine' }]) expect((await ada.call('bots.update', { id: w.zed.id, patch })).error?.code, JSON.stringify(patch)).toBe('forbidden');
    expect((await ada.call('threads.messages', { id: w.zedThread })).error?.code).toBe('forbidden');
    expect((await cy.call('bots.delete', { id: w.zed.id })).error?.code).toBe('forbidden');

    // nothing of it runs, by its schedule or because something wrote to it
    expect(s.routines.list().find((r) => r.id === w.routineId)!.nextRunAt).toBeUndefined();
    expect(s.workflows.list().find((x) => x.id === w.flow.id)!.nextRunAt).toBeUndefined();
    const before = [s.routines.runs(0, 4e12).length, s.workflows.runs(w.flow.id).length, runtime().prompts.length];
    await s.routines.run(w.routineId, { due: true });
    s.workflows.due(w.flow.id, 'start');
    expect(() => s.chat.send({ botId: w.zed.id, text: 'hello?', attachments: [], images: [] })).toThrow();
    await new Promise((r) => setTimeout(r, 100));
    expect([s.routines.runs(0, 4e12).length, s.workflows.runs(w.flow.id).length, runtime().prompts.length]).toEqual(before);
  });

  it('the bot they had shared goes on for everyone, and an admin may hand it on', async () => {
    expect((await cy.call('chat.send', { botId: w.open.id, text: 'still there?', attachments: [], images: [] })).ok).toBe(true);
    expect((await cy.call('bots.update', { id: w.open.id, patch: { memberId: 'acc_cy' } })).error?.code).toBe('forbidden');
    expect((await ada.call('bots.update', { id: w.open.id, patch: { memberId: 'acc_ada' } })).ok).toBe(true);
    // their group with the private bot in it stays closed all the same
    expect((await ada.call('threads.messages', { id: w.groupThread })).error?.code).toBe('forbidden');
  });

  it('all of it is back, and runs again, when they are', async () => {
    const s = core.services;
    runtime().reply = () => 'ok';
    bo = await pairMember(core, 'acc_bo', 'full');
    expect(((await bo.call('bots.list')).result as Bot[]).map((b) => b.id)).toContain(w.zed.id);
    expect(JSON.stringify((await bo.call('threads.messages', { id: w.zedThread })).result)).toContain('zedword');
    expect(((await bo.call('groups.list')).result as Group[]).map((g) => g.id)).toContain(w.group.id);
    expect(s.routines.list().find((r) => r.id === w.routineId)!.nextRunAt).toBeGreaterThan(Date.now());
    expect(s.workflows.list().find((x) => x.id === w.flow.id)!.nextRunAt).toBeGreaterThan(Date.now());
    await until(() => webhooks.has('123:zed') && s.channels.listening().includes(w.channelId));
    expect((await bo.call('chat.send', { botId: w.zed.id, text: 'hello again', attachments: [], images: [] })).ok).toBe(true);
    for (const p of [ada, cy]) expect(await seen(p)).toEqual([]);
  });

  it('an admin may delete it', async () => {
    core.services.devices.revokeMember('acc_bo');
    expect((await ada.call('bots.delete', { id: w.zed.id, deleteWorkspace: true })).ok).toBe(true);
    expect(core.services.bots.get(w.zed.id)).toBeUndefined();
    for (const p of [ada, cy]) expect(await seen(p)).toEqual([]);
  });
});

describe('a computer with one person works as it did', () => {
  const kinds: [string, Partial<CoreDeps>][] = [['their own computer', {}], ['their cloud computer', { cloud: CLOUD }]];
  it.each(kinds)('%s: everything is in every list and download, and every bot reaches every bot', async (_name, extra) => {
    const { core, runtime, root } = makeCore(extra);
    await core.start();
    runtime().reply = () => 'ok';
    const me = await pair(core, 'me', { role: extra.cloud ? 'owner' : 'full' });
    const w = await fill(core, me.call, root);
    const s = core.services;
    const text = async (method: string, params: unknown = {}) => { const r = await me.call(method, params); expect(r.error, method).toBeUndefined(); return JSON.stringify(r.result); };
    for (const [method, id] of [['bots.list', w.zed.id], ['threads.list', w.zedThread], ['groups.list', w.group.id], ['workflows.list', w.flow.id], ['routines.list', w.routineId], ['files.list', w.file.id], ['dashboard.get', 'zedcard']] as const) expect(await text(method), method).toContain(id);
    expect(await text('files.library', { limit: 50 })).toContain('zed.txt');
    expect(await text('usage.summary', { range: '30d' })).toContain(basename(w.zed.workspace));
    expect((await me.call('threads.messages', { id: w.groupThread })).ok).toBe(true);
    expect((await me.get(`/files/${w.file.id}`)).status).toBe(200);
    // an upload of no chat is listed and fetched as before, with nobody's name on it
    const up = s.files.upload(new TextEncoder().encode('x'), 'loose.txt', 'text/plain');
    expect(await text('files.list')).toContain(up.id);
    expect(s.files.getRecord(up.id)!.person).toBeUndefined();
    // bots
    const a = { botId: w.open.id, threadId: s.threads.chatFor(w.open.id).id } as AgentContext;
    expect(s.agentBridge.listBots(a).map((b) => b.id)).toEqual(s.bots.list().map((b) => b.id));
    expect(s.agentBridge.botHistory(a, w.zed.id, undefined, 20).messages.some((m) => m.text.includes('zedword'))).toBe(true);
    expect(s.agentBridge.listGroups(a).map((g) => g.id)).toEqual([w.group.id]);
    expect(s.workflowTools.list(a).text).toContain('Zed flow');
    expect(s.workflowTools.runs(a, w.flow.id).text).toContain('#1');
    expect(JSON.stringify(s.dashboard.agentList(a))).toContain('zedcard');
    expect((s.handoffs as unknown as { bots(id: string): { id: string }[] }).bots(w.open.id)).toHaveLength(s.bots.list().length);
    s.threads.update(w.zedThread, { commands: [{ name: 'zedskill', description: 'zed' }], models: [{ id: 'm', name: 'M' }] } as never);
    expect(s.threads.create({ botId: w.open.id }).commands).toHaveLength(1);
    // the download is whole, the file nobody's in particular
    core.ctx.store.flush();
    const made = await s.cloudExport.export();
    expect(s.files.getRecord(made.id)!.person).toBeUndefined();
    if (hasUnzip) {
      const names = execFileSync('unzip', ['-Z1', s.files.getRecord(made.id)!.storedPath], { encoding: 'utf8' }).trim().split('\n');
      const all = under(join(root, 'bots')).filter((n) => !n.includes('node_modules')).map((n) => `AppuBot/${n}`);
      expect(names).toEqual(expect.arrayContaining([...all, 'appubot-data/threads.json', `appubot-data/threads/${w.zedThread}.json`, `appubot-data/files/${w.file.id}/zed.txt`]));
      expect(execFileSync('unzip', ['-p', s.files.getRecord(made.id)!.storedPath, 'README.txt'], { encoding: 'utf8' })).not.toContain('Other people');
    }
    // a backup's download is the backup itself
    s.backup.configure({ password: 'correct horse' });
    s.backup.run();
    await until(() => !s.backup.status().running);
    const id = s.backup.status().backups[0]!.id;
    const copy = await s.backup.download(id);
    expect(readFileSync(s.files.getRecord(copy.id)!.storedPath).equals(readFileSync(join(root, 'data', 'backups', id)))).toBe(true);
    // a deleted bot leaves its group and workflow as they are
    await me.call('bots.delete', { id: w.zed.id });
    expect(await text('groups.list')).toContain(w.group.id);
    expect(await text('workflows.list')).toContain(w.flow.id);
    if (!extra.cloud) expect(existsSync(join(root, 'data', BOTS_PAST_FILE))).toBe(false);
  });
});
