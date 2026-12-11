/**
 * Side threads (services/tasks.ts) on a core with a fake agent: a chat starts side threads, each reports, the report's
 * card lands once in the chat and wakes it with every report in at once; the caps and their errors, queued ones taking
 * freed slots, stopping and deleting a tree, turns without a report, crashes, restarts after each saved step of a
 * report, and what apps from before side threads see of them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { GatewayClient } from '@appubot/client';
import { Methods, SIDE_THREAD_DEFAULTS, THREADS_FEATURE, type Bot, type EventName, type Message, type MethodParams, type Thread } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import type { CoreDeps } from '../context';
import { silentLogger } from '../util';
import { RESUME_PROMPT } from './updateRestart';

const WS = WebSocket as unknown as typeof globalThis.WebSocket;
const until = async (ok: () => boolean, ms = 15_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** how long after its start a core picks up side threads from before (`taskResumeMs`) */
const RESUME_MS = 200;
const startParams = (p: Partial<MethodParams<'agent.threads.start'>> & { title: string }) => Methods['agent.threads.start'].params.parse({ brief: `Do: ${p.title}`, ...p });

/** a core on `dataDir` with side threads on, its fake agent answering through `script` */
interface Rig { core: Core; runtime: FakeRuntime; bot: Bot; pushes: { kind: string; threadId?: string }[]; prompts: { threadId: string; text: string }[] }
type Script = (text: string, threadId: string, rig: Rig) => string | undefined | Promise<string | undefined>;

async function rig(dataDir: string, script: Script, deps: Partial<CoreDeps> = {}): Promise<Rig> {
  const root = join(dataDir, '..');
  // the agent answers through `script` from its first prompt: after a restart, side threads carry on `taskResumeMs`
  // after the start, which a slow start passes before it returns
  const r = { pushes: [], prompts: [] } as unknown as Rig;
  const core = createCore({
    paths: { dataDir, botsRoot: join(root, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => {
      const runtime = new FakeRuntime(hooks);
      runtime.crashOn = null;
      runtime.reply = (text, sid) => {
        const th = core.services.threads.list({ limit: 10_000 }).find((t) => t.acpSessionId === sid);
        if (!th) return 'ok';
        r.prompts.push({ threadId: th.id, text });
        return script(text, th.id, r);
      };
      return (r.runtime = runtime);
    },
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
    computerBackends: () => [], helperTransport: () => null, sideThreads: true, taskResumeMs: RESUME_MS, ...deps,
  });
  r.core = core;
  Object.defineProperty(r, 'bot', { get: () => core.services.bots.list()[0]!, enumerable: true });
  const notify = core.services.notifications.notify.bind(core.services.notifications);
  core.services.notifications.notify = (o) => { if (o.push) r.pushes.push({ kind: o.push.kind, threadId: o.threadId }); notify(o); };
  await core.start();
  await core.services.providers.refresh();
  return r;
}

const isBrief = (text: string) => text.includes('(A side thread, started by');
const isWake = (text: string) => text.includes('(Side thread report');
const isContinue = (text: string) => text.includes('(Side thread, turn');
const cards = (core: Core, threadId: string) => core.services.threads.messages(threadId, { limit: 500 }).flatMap((m) => m.parts.flatMap((p) => (p.type === 'system' && p.task ? [p.task] : [])));
const titleOf = (core: Core, id: string) => core.services.threads.get(id)?.title ?? '';
const state = (core: Core, id: string) => core.services.threads.get(id)?.task?.state;

describe('side threads', () => {
  let dir: string;
  let r: Rig;
  /** how each side thread answers its brief, by its title (default: it reports done at once) */
  const plans = new Map<string, (text: string, id: string) => string | undefined | Promise<string | undefined>>();
  /** what a woken chat answers */
  let onWake: (text: string, id: string) => string = () => 'Got the reports.';
  /** what a chat answers the person (default: ok) */
  let onChat: (text: string, id: string) => string = () => 'ok';
  const ctx = (threadId: string) => ({ botId: r.bot.id, threadId });
  const report = (id: string, summary = `did ${titleOf(r.core, id)}`, status: 'done' | 'failed' | 'blocked' = 'done') => r.core.services.tasks.agentReport(ctx(id), { status, summary });
  const chat = (): Thread => r.core.services.threads.create({ botId: r.bot.id });
  const start = (parent: string, title: string, more: Partial<MethodParams<'agent.threads.start'>> = {}) => r.core.services.tasks.agentStart(ctx(parent), startParams({ title, ...more }));
  const wakesOf = (id: string) => r.prompts.filter((p) => p.threadId === id && isWake(p.text));
  /** a promise a side thread's turn waits on, and its resolve */
  const held = () => { let open!: () => void; const p = new Promise<void>((res) => { open = res; }); return { p, open }; };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'appubot-tasks-'));
    r = await rig(join(dir, 'data'), async (text, id) => {
      if (isWake(text)) return onWake(text, id);
      const th = r.core.services.threads.get(id);
      if (th?.task && (isBrief(text) || isContinue(text) || text === RESUME_PROMPT)) {
        const plan = plans.get(th.title);
        if (plan) return plan(text, id);
        if (isBrief(text)) { report(id); return 'Done and reported.'; }
        return 'Still on it.';
      }
      return onChat(text, id);
    });
    // the core's own resume of side threads has run before a test starts one (as on the cloud computer below)
    await sleep(200);
  });
  afterAll(async () => {
    await r.core.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('two side threads report; the chat is woken once with both, and that reply notifies', async () => {
    const root = chat();
    const a = start(root.id, 'List vendors');
    const b = start(root.id, 'Sum invoices');
    expect(a).toMatchObject({ state: 'working', depth: 1, agent: r.bot.providerId });
    expect(b.slotsLeft).toBeGreaterThanOrEqual(0);
    await until(() => r.core.services.tasks.outboxNow().reports.filter((x) => x.parentId === root.id && x.consumed).length === 2);
    expect(wakesOf(root.id)).toHaveLength(1);
    const wake = wakesOf(root.id)[0]!.text;
    expect(wake).toContain('List vendors');
    expect(wake).toContain('Sum invoices');
    expect(wake).toContain('Every side thread has ended');
    // one card each, in the chat
    expect(cards(r.core, root.id).map((c) => c.threadId).sort()).toEqual([a.threadId, b.threadId].sort());
    expect(state(r.core, a.threadId)).toBe('done');
    expect(r.core.services.threads.get(a.threadId)?.status).toBe('idle');
    // the final reply notifies; the side threads' own turns don't
    await until(() => r.pushes.some((p) => p.threadId === root.id && p.kind === 'done'));
    expect(r.pushes.some((p) => p.threadId === a.threadId || p.threadId === b.threadId)).toBe(false);
    // a side thread never became the bot's current chat
    expect(r.core.services.threads.get(a.threadId)?.lastActiveAt).toBe(0);
  }, 30_000);

  it('shows the brief alone in the side thread, while its agent also reads where it comes from', async () => {
    const root = chat();
    const a = start(root.id, 'Linux distros', { brief: 'Compare the best Linux distros' });
    await until(() => state(r.core, a.threadId) === 'done');
    const first = r.core.services.threads.messages(a.threadId, { limit: 5 })[0]!;
    expect(first.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')).toBe('Compare the best Linux distros');
    expect(r.core.services.threads.get(a.threadId)?.lastMessagePreview ?? '').not.toContain('A side thread');
    const prompt = r.prompts.find((p) => p.threadId === a.threadId && isBrief(p.text))!.text;
    expect(prompt).toContain('# Linux distros');
    expect(prompt.endsWith('Compare the best Linux distros')).toBe(true);
  }, 30_000);

  it('sends the files the person started it with in its first message, and refuses a file that is not there', async () => {
    const root = chat();
    const file = r.core.services.files.upload(new TextEncoder().encode('a,b\n1,2\n'), 'sales.csv', 'text/csv');
    const side = r.core.services.tasks.startSide({ parentId: root.id, title: 'Sum up the sales sheet', brief: 'Sum up the sales sheet', attachments: [{ id: file.id }] }, 'desktop');
    expect(side.task?.files).toEqual([file.id]);
    await until(() => state(r.core, side.id) === 'done');
    const first = r.core.services.threads.messages(side.id, { limit: 5 })[0]!;
    expect(first.parts.map((p) => p.type)).toEqual(['text', 'file']);
    expect(first.parts.find((p) => p.type === 'file')).toMatchObject({ file: { name: 'sales.csv' } });
    expect(() => r.core.services.tasks.startSide({ parentId: root.id, title: 'Read it', brief: 'Read it', attachments: [{ id: 'file_gone' }] }, 'desktop')).toThrow(/not found/);
  }, 30_000);

  it('the turn that starts side threads is no result yet: no notice until the wake after the last report', async () => {
    const root = chat();
    const gate = held();
    plans.set('Gated part', async (text, id) => { if (isBrief(text)) { await gate.p; report(id); } return 'ok'; });
    onChat = (text, id) => { if (text === 'Do it in parts' && id === root.id) start(root.id, 'Gated part'); return 'Started a side thread.'; };
    r.core.services.chat.send({ threadId: root.id, text: 'Do it in parts', attachments: [], images: [] }, 'desktop');
    await until(() => r.core.services.threads.get(root.id)?.status === 'idle' && r.prompts.some((p) => p.threadId === root.id));
    await sleep(300);
    expect(r.pushes.some((p) => p.threadId === root.id)).toBe(false);
    gate.open();
    await until(() => r.pushes.some((p) => p.threadId === root.id && p.kind === 'done'));
    expect(wakesOf(root.id)).toHaveLength(1);
    onChat = () => 'ok';
  }, 30_000);

  it('a wake while side threads still go is quiet; the last one notifies', async () => {
    const root = chat();
    const gate = held();
    plans.set('Slow part', async (text, id) => { if (isBrief(text)) { await gate.p; report(id); } return 'ok'; });
    start(root.id, 'Fast part');
    const slow = start(root.id, 'Slow part');
    await until(() => wakesOf(root.id).length === 1);
    expect(wakesOf(root.id)[0]!.text).toContain('1 side thread is still going');
    await sleep(300);
    expect(r.pushes.some((p) => p.threadId === root.id && p.kind === 'done')).toBe(false);
    gate.open();
    await until(() => wakesOf(root.id).length === 2);
    await until(() => r.pushes.some((p) => p.threadId === root.id && p.kind === 'done'));
    expect(state(r.core, slow.threadId)).toBe('done');
  }, 30_000);

  it('holds the wake while the chat is busy, and gathers reports that come together', async () => {
    const root = chat();
    const a = held();
    plans.set('Hold A', async (text, id) => { if (isBrief(text)) { await a.p; report(id); } return 'ok'; });
    plans.set('Hold B', async (text, id) => { if (isBrief(text)) { await a.p; report(id); } return 'ok'; });
    start(root.id, 'Hold A');
    start(root.id, 'Hold B');
    // the person asks something long meanwhile
    r.core.services.chat.send({ threadId: root.id, text: 'a long job please', attachments: [], images: [] }, 'desktop');
    await until(() => r.core.services.chat.hasWork(root.id));
    a.open();
    await until(() => cards(r.core, root.id).length === 2);
    await sleep(2500);
    expect(wakesOf(root.id)).toHaveLength(0);
    const sid = r.core.services.threads.require(root.id).acpSessionId!;
    r.runtime.finishSlow(sid);
    await until(() => wakesOf(root.id).length === 1);
    expect(wakesOf(root.id)[0]!.text).toMatch(/Hold A[\s\S]*Hold B|Hold B[\s\S]*Hold A/);
  }, 30_000);

  it('waits for all when asked, unless a report fails', async () => {
    const root = chat();
    const gates = { one: held(), two: held(), three: held() };
    plans.set('W1', async (text, id) => { if (isBrief(text)) { await gates.one.p; report(id); } return 'ok'; });
    plans.set('W2', async (text, id) => { if (isBrief(text)) { await gates.two.p; report(id); } return 'ok'; });
    plans.set('W3', async (text, id) => { if (isBrief(text)) { await gates.three.p; report(id, 'no access', 'failed'); } return 'ok'; });
    start(root.id, 'W1');
    start(root.id, 'W2');
    expect(r.core.services.tasks.agentWait(ctx(root.id), { until: 'all' })).toEqual({ waiting: 2 });
    gates.one.open();
    await until(() => cards(r.core, root.id).length === 1);
    await sleep(2200);
    expect(wakesOf(root.id)).toHaveLength(0);
    gates.two.open();
    await until(() => wakesOf(root.id).length === 1);
    expect(wakesOf(root.id)[0]!.text).toContain('W1');
    // a failure wakes at once, whatever the chat waits for
    start(root.id, 'W3');
    start(root.id, 'W4 waits', {});
    plans.set('W4 waits', async () => { await new Promise(() => undefined); return 'ok'; });
    r.core.services.tasks.agentWait(ctx(root.id), { until: 'all' });
    gates.three.open();
    await until(() => wakesOf(root.id).length === 2);
    expect(wakesOf(root.id)[1]!.text).toContain('[failed]');
  }, 40_000);

  it('queues over the at-once cap and starts the queued one when a slot frees', async () => {
    r.core.services.settings.update({ threads: { ...SIDE_THREAD_DEFAULTS, atOnce: 1 } });
    try {
      const root = chat();
      const gate = held();
      plans.set('Q1', async (text, id) => { if (isBrief(text)) { await gate.p; report(id); } return 'ok'; });
      const q1 = start(root.id, 'Q1');
      const q2 = start(root.id, 'Q2');
      expect(q1.state).toBe('working');
      expect(q2.state).toBe('queued');
      expect(r.core.services.threads.isEmpty(q2.threadId)).toBe(true);
      expect(r.core.services.tasks.busy()).toBe(true);
      gate.open();
      await until(() => state(r.core, q2.threadId) === 'done');
      expect(r.prompts.some((p) => p.threadId === q2.threadId && isBrief(p.text))).toBe(true);
    } finally { r.core.services.settings.update({ threads: { ...SIDE_THREAD_DEFAULTS } }); }
  }, 30_000);

  it('refuses past each cap, with its error', async () => {
    const tasks = r.core.services.tasks;
    const root = chat();
    const forever = async () => { await new Promise(() => undefined); return 'ok'; };
    // depth
    r.core.services.settings.update({ threads: { ...SIDE_THREAD_DEFAULTS, depth: 1 } });
    plans.set('D1', forever);
    const d1 = start(root.id, 'D1');
    expect(() => start(d1.threadId, 'D2')).toThrow(expect.objectContaining({ code: 'depth_limit' }));
    // a bot's own switch from before side threads were how every bot works is read by none
    r.core.services.bots.update(r.bot.id, { threads: { on: false, agents: 'any', depth: 3 } });
    plans.set('Old off', forever);
    expect(start(chat().id, 'Old off').state).toBe('working');
    expect(r.core.services.tasks.caps(r.bot).depth).toBe(1);
    r.core.services.bots.update(r.bot.id, { threads: undefined });
    // threads per task
    r.core.services.settings.update({ threads: { ...SIDE_THREAD_DEFAULTS, perTask: 2 } });
    plans.set('P2', forever);
    start(root.id, 'P2');
    expect(() => start(root.id, 'P3')).toThrow(expect.objectContaining({ code: 'task_full' }));
    // starts a minute
    r.core.services.settings.update({ threads: { ...SIDE_THREAD_DEFAULTS, perTask: 50, atOnce: 1 } });
    const fast = chat();
    for (let i = 0; i < 10; i++) start(fast.id, `F${i}`);
    expect(() => start(fast.id, 'F10')).toThrow(expect.objectContaining({ code: 'too_fast' }));
    // the same start again is the same thread, not another start
    const k1 = start(fast.id, 'F0');
    expect(k1.threadId).toBe(tasks.agentList(ctx(fast.id), { scope: 'children' }).find((x) => x.title === 'F0')!.threadId);
    // an agent or model that isn't there
    const other = chat();
    expect(() => start(other.id, 'A', { agent: 'nope' })).toThrow(expect.objectContaining({ code: 'agent_unavailable' }));
    let unknown: unknown;
    try { start(other.id, 'M', { model: 'no-such-model' }); } catch (e) { unknown = e; }
    expect(unknown).toMatchObject({ code: 'model_unknown' });
    expect((unknown as { data: { models: string[] } }).data.models.length).toBeGreaterThan(0);
    r.core.services.settings.update({ threads: undefined });
    for (const t of [root, fast, other]) tasks.personStopped(t.id);
  }, 30_000);

  it('stops at its usage cap and tells the person once', async () => {
    r.core.services.settings.update({ threads: { ...SIDE_THREAD_DEFAULTS, tokens: 100 } });
    r.runtime.replyUsage = { inputTokens: 80, outputTokens: 40 };
    try {
      const root = chat();
      plans.set('Spender', () => 'Working.');
      const s = start(root.id, 'Spender');
      await until(() => state(r.core, s.threadId) === 'stopped');
      expect(r.core.services.threads.get(s.threadId)?.task?.usage).toEqual({ inputTokens: 80, outputTokens: 40 });
      expect(() => start(root.id, 'Another')).toThrow(expect.objectContaining({ code: 'budget' }));
      expect(r.pushes.filter((p) => p.threadId === root.id && p.kind === 'needs-you')).toHaveLength(1);
    } finally {
      r.runtime.replyUsage = null;
      r.core.services.settings.update({ threads: undefined });
    }
  }, 30_000);

  it('keeps each thread to its own tree', async () => {
    const tasks = r.core.services.tasks;
    const root = chat();
    const forever = async () => { await new Promise(() => undefined); return 'ok'; };
    plans.set('S1', forever);
    plans.set('S2', forever);
    const s1 = start(root.id, 'S1');
    const s2 = start(root.id, 'S2');
    expect(() => tasks.agentRead(ctx(s1.threadId), { threadId: s2.threadId, last: 10 })).toThrow(expect.objectContaining({ code: 'not_in_tree' }));
    expect(() => tasks.agentStop(ctx(s1.threadId), { threadId: s2.threadId })).toThrow(expect.objectContaining({ code: 'not_in_tree' }));
    expect(() => tasks.agentReport(ctx(root.id), { status: 'done', summary: 'x' })).toThrow(expect.objectContaining({ code: 'not_side_thread' }));
    expect(() => tasks.agentAsk(ctx(root.id), { question: 'x' })).toThrow(expect.objectContaining({ code: 'not_side_thread' }));
    const read = tasks.agentRead(ctx(root.id), { threadId: s1.threadId, last: 10 });
    expect(read.thread).toMatchObject({ threadId: s1.threadId, state: 'working', depth: 1 });
    expect(read.messages[0]).toMatchObject({ role: 'user' });
    expect(tasks.agentList(ctx(root.id), { scope: 'tree' })).toHaveLength(2);
    tasks.personStopped(root.id);
    expect(state(r.core, s1.threadId)).toBe('stopped');
  }, 20_000);

  it('an ended thread takes a message only to reopen; ask_parent blocks it until the answer', async () => {
    const tasks = r.core.services.tasks;
    const root = chat();
    const d = start(root.id, 'Ends');
    await until(() => state(r.core, d.threadId) === 'done');
    expect(() => tasks.agentMessage(ctx(root.id), { threadId: d.threadId, text: 'one more', reopen: false })).toThrow(expect.objectContaining({ code: 'ended' }));
    plans.set('Ends', (text, id) => { report(id, 'again'); return 'ok'; });
    expect(tasks.agentMessage(ctx(root.id), { threadId: d.threadId, text: 'one more', reopen: true })).toEqual({ delivered: 'now' });
    await until(() => cards(r.core, root.id).length === 2);
    // a question for the parent
    plans.set('Asks', (text, id) => { if (isBrief(text)) tasks.agentAsk(ctx(id), { question: 'Which month?' }); else report(id, 'October done'); return 'ok'; });
    const q = start(root.id, 'Asks');
    await until(() => state(r.core, q.threadId) === 'blocked');
    await until(() => wakesOf(root.id).some((w) => w.text.includes('Which month?')));
    tasks.agentMessage(ctx(root.id), { threadId: q.threadId, text: 'October', reopen: false });
    await until(() => state(r.core, q.threadId) === 'done');
  }, 30_000);

  it('stops and deletes a whole tree', async () => {
    const tasks = r.core.services.tasks;
    const forever = async () => { await new Promise(() => undefined); return 'ok'; };
    const root = chat();
    plans.set('Mid', async (text, id) => { if (isBrief(text)) start(id, 'Leaf'); return forever(); });
    plans.set('Leaf', forever);
    const mid = start(root.id, 'Mid');
    await until(() => tasks.agentList(ctx(root.id), { scope: 'tree' }).length === 2);
    const leaf = tasks.agentList(ctx(mid.threadId), { scope: 'children' })[0]!;
    expect(leaf.depth).toBe(2);
    expect(r.core.services.threads.get(mid.threadId)?.task).toMatchObject({ live: 1, total: 1 });
    // a parent's stop_thread: the subtree, no report
    expect(tasks.agentStop(ctx(root.id), { threadId: mid.threadId }).stopped.sort()).toEqual([mid.threadId, leaf.threadId].sort());
    expect(state(r.core, leaf.threadId)).toBe('stopped');
    expect(cards(r.core, root.id)).toHaveLength(0);
    // the person's Stop on a side thread reports to its parent
    const p = start(root.id, 'Person stops');
    plans.set('Person stops', forever);
    await until(() => r.core.services.chat.hasWork(p.threadId));
    tasks.personStopped(p.threadId);
    expect(state(r.core, p.threadId)).toBe('stopped');
    await until(() => cards(r.core, root.id).some((c) => c.threadId === p.threadId && c.status === 'stopped'));
    // deleting the chat deletes its side threads
    await r.core.services.threads.delete(root.id);
    for (const id of [mid.threadId, leaf.threadId, p.threadId]) expect(r.core.services.threads.get(id)).toBeUndefined();
    expect(tasks.isSideThread(mid.threadId)).toBe(true);
  }, 30_000);

  it('turns without a report end in a failed report, and a crashing agent is retried once', async () => {
    const root = chat();
    plans.set('Quiet', () => 'I looked around.');
    const q = start(root.id, 'Quiet');
    await until(() => state(r.core, q.threadId) === 'failed', 20_000);
    const t = r.core.services.threads.get(q.threadId)!;
    expect(t.task?.turns).toBe(3);
    expect(t.task?.report?.summary).toContain('without a report');
    expect(t.status).toBe('error');
    expect(r.prompts.filter((p) => p.threadId === q.threadId && isContinue(p.text)).at(-1)?.text).toContain('report_to_parent with status "done" now');
    plans.set('Crashes', () => { throw new Error('the agent fell over'); });
    const c = start(root.id, 'Crashes');
    await until(() => state(r.core, c.threadId) === 'failed', 20_000);
    expect(r.prompts.filter((p) => p.threadId === c.threadId)).toHaveLength(2);
    expect(r.core.services.threads.get(c.threadId)?.task?.report?.summary).toContain('the agent fell over');
  }, 40_000);

  it('a side thread waits on an approval, and the person answering lets it go on', async () => {
    const root = chat();
    plans.set('Asks you', (text, id) => (isBrief(text) ? undefined : (report(id), 'ok')));
    const a = start(root.id, 'Asks you');
    // undefined: the fake agent runs a tool that needs approval
    await until(() => state(r.core, a.threadId) === 'waiting');
    expect(r.core.services.threads.get(a.threadId)?.status).toBe('waiting');
    expect(r.pushes.some((p) => p.threadId === a.threadId && p.kind === 'needs-you')).toBe(true);
    const perm = r.core.services.chat.listPermissions().find((p) => p.threadId === a.threadId)!;
    r.core.services.chat.respondPermission(perm.id, 'allow');
    await until(() => state(r.core, a.threadId) === 'done');
  }, 30_000);

  it('a report its parent can\'t read yet (waiting on the person, or ended) keeps nothing awake', async () => {
    // side threads the tests before left going stop first
    for (const t of r.core.services.threads.list({ limit: 10_000 })) {
      if (['queued', 'working', 'waiting', 'blocked'].includes(state(r.core, t.id) ?? '')) r.core.services.tasks.act(t.id, 'stop');
    }
    await until(() => !r.core.services.tasks.busy());
    const root = chat();
    // a side thread that starts one of its own, then waits on an approval (undefined: the fake agent's tool asks)
    plans.set('Waits on you', (text, id) => {
      if (isBrief(text)) { start(id, 'Grandchild'); return undefined; }
      report(id);
      return 'Reported.';
    });
    const p = start(root.id, 'Waits on you');
    const childOf = (id: string) => r.core.services.threads.list({ limit: 10_000 }).find((t) => t.task?.parentId === id);
    await until(() => state(r.core, p.threadId) === 'waiting' && state(r.core, childOf(p.threadId)?.id ?? '') === 'done');
    await until(() => r.core.services.tasks.outboxNow().reports.some((x) => x.parentId === p.threadId && x.posted && !x.consumed));
    await until(() => !r.core.services.tasks.busy());
    const perm = r.core.services.chat.listPermissions().find((x) => x.threadId === p.threadId)!;
    r.core.services.chat.respondPermission(perm.id, 'allow');
    await until(() => state(r.core, p.threadId) === 'done' && !r.core.services.tasks.busy());

    // a side thread that ends in the turn its own reported in: that report has nobody left to wake
    const root2 = chat();
    plans.set('Leaves early', async (text, id) => {
      if (!isBrief(text)) return 'ok';
      const quick = start(id, 'Quick one');
      await until(() => state(r.core, quick.threadId) === 'done');
      report(id);
      return 'Reported.';
    });
    const q = start(root2.id, 'Leaves early');
    await until(() => state(r.core, q.threadId) === 'done');
    await until(() => r.core.services.tasks.outboxNow().reports.some((x) => x.parentId === q.threadId && x.posted && !x.consumed));
    await until(() => !r.core.services.tasks.busy());
  }, 40_000);
});

describe('side threads across restarts', () => {
  let dir: string;
  const made: Rig[] = [];
  const parentScript: Script = (text, id, x) => {
    const th = x.core.services.threads.get(id);
    if (isWake(text)) return 'Got them.';
    if (th?.task && isBrief(text)) {
      try { x.core.services.tasks.agentReport({ botId: x.bot.id, threadId: id }, { status: 'done', summary: 'all done' }); } catch { /* the "crash" */ }
      return 'Reported.';
    }
    return 'ok';
  };
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-tasks-restart-')); });
  afterAll(async () => {
    for (const x of made) await x.core.stop().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  for (const step of ['reported', 'posted', 'woke'] as const) {
    it(`after a restart past "${step}": one card, read once`, async () => {
      const data = join(dir, step, 'data');
      let crashed = false;
      let hang = false;
      const a = await rig(data, (text, id, x) => {
        if (step === 'woke' && isWake(text) && hang) return new Promise<string>(() => undefined);
        return parentScript(text, id, x);
      }, { taskStep: (s) => { if (s === step && !crashed) { crashed = true; if (step === 'woke') hang = true; else throw new Error(`crash at ${s}`); } } });
      made.push(a);
      // its own pass at start goes first (a timer set later for as long fires after it): run after the crash below, it
      // would carry the report on before the restart this test is about
      await sleep(RESUME_MS);
      const root = a.core.services.threads.create({ botId: a.bot.id });
      const child = a.core.services.tasks.agentStart({ botId: a.bot.id, threadId: root.id }, startParams({ title: `Child ${step}` }));
      if (step === 'woke') await until(() => a.prompts.some((p) => p.threadId === root.id && isWake(p.text)));
      else await until(() => crashed && a.core.services.threads.get(child.threadId)?.task?.state === 'done' && !a.core.services.chat.hasWork(child.threadId));
      await a.core.stop();
      made.splice(made.indexOf(a), 1);
      const b = await rig(data, parentScript);
      made.push(b);
      await until(() => b.core.services.tasks.outboxNow().reports.every((x) => !!x.consumed));
      expect(cards(b.core, root.id)).toHaveLength(1);
      const wakes = b.prompts.filter((p) => p.threadId === root.id && isWake(p.text));
      expect(wakes).toHaveLength(1);
      if (step === 'woke') expect(wakes[0]!.text).toContain('after a restart');
      else expect(wakes[0]!.text).not.toContain('after a restart');
      expect(b.core.services.tasks.outboxNow().reports).toHaveLength(1);
      await sleep(1800);
      expect(b.prompts.filter((p) => p.threadId === root.id && isWake(p.text))).toHaveLength(1);
    }, 40_000);
  }

  it('a side thread working when the computer stopped carries on after it starts again', async () => {
    const data = join(dir, 'resume', 'data');
    const a = await rig(data, (text, id, x) => (x.core.services.threads.get(id)?.task ? new Promise<string>(() => undefined) : 'ok'));
    made.push(a);
    const root = a.core.services.threads.create({ botId: a.bot.id });
    const child = a.core.services.tasks.agentStart({ botId: a.bot.id, threadId: root.id }, startParams({ title: 'Long one' }));
    await until(() => a.core.services.chat.hasWork(child.threadId));
    await a.core.stop();
    made.splice(made.indexOf(a), 1);
    const b = await rig(data, (text, id, x) => {
      if (text === RESUME_PROMPT) { x.core.services.tasks.agentReport({ botId: x.bot.id, threadId: id }, { status: 'done', summary: 'resumed and done' }); return 'ok'; }
      return isWake(text) ? 'Thanks.' : 'ok';
    });
    made.push(b);
    expect(b.core.services.threads.get(child.threadId)?.task?.state).toBe('working');
    await until(() => b.core.services.threads.get(child.threadId)?.task?.state === 'done');
    await until(() => b.prompts.some((p) => p.threadId === root.id && isWake(p.text)));
  }, 30_000);
});

describe('side threads on an AppuBot Cloud computer', () => {
  let dir: string;
  let r: Rig;
  /** how each side thread answers its brief and later prompts, by its title (default: it reports done at once) */
  const plans = new Map<string, (text: string, id: string) => string | undefined | Promise<string | undefined>>();
  /** how a chat answers the person, by its id (default: ok) */
  const chats = new Map<string, () => string | Promise<string>>();
  const ctx = (threadId: string) => ({ botId: r.bot.id, threadId });
  const report = (id: string, summary = `did ${titleOf(r.core, id)}`) => r.core.services.tasks.agentReport(ctx(id), { status: 'done', summary });
  const chat = (): Thread => r.core.services.threads.create({ botId: r.bot.id });
  const start = (parent: string, title: string) => r.core.services.tasks.agentStart(ctx(parent), startParams({ title }));
  const say = (threadId: string, text: string) => r.core.services.chat.send({ threadId, text, attachments: [], images: [] });
  const held = () => { let open!: () => void; const p = new Promise<void>((res) => { open = res; }); return { p, open }; };
  const allRead = () => r.core.services.tasks.outboxNow().reports.every((x) => !!x.consumed);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'appubot-tasks-cloud-'));
    // two agents at most: one side thread at once, one agent kept for the chats
    r = await rig(join(dir, 'data'), async (text, id) => {
      if (isWake(text)) return 'Got the reports.';
      const th = r.core.services.threads.get(id);
      if (th?.task) {
        const plan = plans.get(th.title);
        if (plan) return plan(text, id);
        if (isBrief(text)) { report(id); return 'Done and reported.'; }
        return 'Still on it.';
      }
      return (await chats.get(id)?.()) ?? 'ok';
    }, { cloud: { publicUrl: '', controlToken: 'c', backendUrl: 'https://cloud.test', backendToken: 'b', maxLiveSessions: 2 } });
    // the core's own resume of side threads (`taskResumeMs` after it starts) has run before a test starts one: else it
    // can send a side thread on at once, in place of its next turn later
    await sleep(200);
  });
  afterAll(async () => {
    await r.core.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('a side thread refused an agent waits queued, and starts once a chat lets one go', async () => {
    const root = chat();
    const a = chat();
    const b = chat();
    const ga = held();
    const gb = held();
    chats.set(a.id, async () => { await ga.p; return 'a'; });
    chats.set(b.id, async () => { await gb.p; return 'b'; });
    say(a.id, 'hold a');
    await until(() => r.core.services.chat.liveSessionCount() === 1);
    // its first turn ends without a report; its next one comes 1.5 s later
    plans.set('Steps', (text, id) => { if (isBrief(text)) return 'Still on it.'; report(id); return 'Reported.'; });
    const steps = start(root.id, 'Steps');
    expect(steps.state).toBe('working');
    await until(() => !r.core.services.chat.hasWork(steps.threadId) && (r.core.services.threads.get(steps.threadId)?.task?.turns ?? 0) >= 1);
    // the person's other chat takes the side thread's idle agent: its next turn finds both agents busy
    say(b.id, 'hold b');
    await until(() => state(r.core, steps.threadId) === 'queued');
    expect(r.core.services.tasks.busy()).toBe(true);
    ga.open();
    await until(() => state(r.core, steps.threadId) === 'done');
    gb.open();
    await until(() => allRead() && !r.core.services.tasks.busy());
  }, 30_000);

  it('idle agents never keep a side thread from starting: its start lets one go', async () => {
    const root = chat();
    const a = chat();
    say(root.id, 'hi');
    say(a.id, 'hi');
    await until(() => r.core.services.chat.busyThreads() === 0 && r.core.services.chat.liveSessionCount() === 2);
    const x = start(root.id, 'Quick');
    expect(x.state).toBe('working');
    await until(() => state(r.core, x.threadId) === 'done' && allRead());
  }, 30_000);
});

describe('side threads at the gateway', () => {
  let dir: string;
  let r: Rig;
  const clients: GatewayClient[] = [];
  const open = async (features?: string[]) => {
    const c = new GatewayClient({ baseUrl: `http://127.0.0.1:${r.core.gateway.port}`, token: r.core.ownerToken, device: { id: `d${clients.length}`, name: 'd', platform: 'cli' }, WebSocketImpl: WS, callTimeoutMs: 10_000, ...(features ? { features } : {}) });
    clients.push(c);
    await new Promise<void>((resolve) => { const off = c.onState((s) => { if (s === 'connected') { off(); resolve(); } }); c.connect(); });
    return c;
  };
  const seen = (c: GatewayClient) => {
    const ids = new Set<string>();
    c.onAny((event: EventName, payload: unknown) => {
      const p = payload as { id?: string; threadId?: string };
      if (event === 'thread.updated' || event === 'thread.deleted') ids.add(p.id!);
      else if (p && typeof p === 'object' && p.threadId) ids.add(p.threadId);
    });
    return ids;
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'appubot-tasks-gw-'));
    r = await rig(join(dir, 'data'), (text, id, x) => {
      if (isBrief(text)) { x.core.services.tasks.agentReport({ botId: x.bot.id, threadId: id }, { status: 'done', summary: 'gate test done' }); return 'Reported.'; }
      return 'ok';
    });
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await r.core.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('an app that did not name threads sees none of them; one that did sees them all', async () => {
    const root = r.core.services.threads.create({ botId: r.bot.id });
    const before = r.core.services.tasks.agentStart({ botId: r.bot.id, threadId: root.id }, startParams({ title: 'Before' }));
    await until(() => !!r.core.services.tasks.outboxNow().reports.find((x) => x.childId === before.threadId)?.consumed);
    const old = await open();
    const fresh = await open([THREADS_FEATURE]);
    expect(fresh.serverFeatures).toContain(THREADS_FEATURE);
    expect(old.snapshot!.threads.some((t) => t.id === before.threadId)).toBe(false);
    expect(fresh.snapshot!.threads.some((t) => t.id === before.threadId)).toBe(true);
    expect((await old.call('threads.list', { limit: 500 })).some((t) => t.id === before.threadId)).toBe(false);
    expect((await fresh.call('threads.list', { limit: 500 })).some((t) => t.id === before.threadId)).toBe(true);
    const oldIds = seen(old);
    const freshIds = seen(fresh);
    const reportLines: Message[] = [];
    old.on('message.created', (m) => { if (m.threadId === root.id) reportLines.push(m); });
    const after = r.core.services.tasks.agentStart({ botId: r.bot.id, threadId: root.id }, startParams({ title: 'After' }));
    await until(() => !!r.core.services.tasks.outboxNow().reports.find((x) => x.childId === after.threadId)?.consumed);
    await sleep(300);
    expect(freshIds.has(after.threadId)).toBe(true);
    expect(oldIds.has(after.threadId)).toBe(false);
    // the report still reaches it, as a line of the chat
    expect(reportLines.some((m) => m.parts.some((p) => p.type === 'system' && p.text.includes('gate test done')))).toBe(true);
    // deleting it: the old app hears nothing of it either
    await r.core.services.threads.delete(after.threadId);
    await sleep(200);
    expect(oldIds.has(after.threadId)).toBe(false);
    expect(freshIds.has(after.threadId)).toBe(true);
    // the person's buttons
    await expect(old.call('threads.task', { id: before.threadId, action: 'retry' })).rejects.toMatchObject({ code: 'invalid_params' });
  }, 30_000);

  it('lists only side threads, of every bot, when asked for them', async () => {
    const other = r.core.services.bots.create(Methods['bots.create'].params.parse({ name: 'Other', providerId: r.bot.providerId }));
    const mine = r.core.services.threads.create({ botId: r.bot.id });
    const others = r.core.services.threads.create({ botId: other.id });
    const a = r.core.services.tasks.startSide({ parentId: mine.id, title: 'Side of the first', brief: 'one' }, 'desktop');
    const b = r.core.services.tasks.startSide({ parentId: others.id, title: 'Side of the other', brief: 'two' }, 'desktop');
    const c = await open([THREADS_FEATURE]);
    const side = await c.call('threads.list', { side: true, limit: 500 });
    expect(side.every((t) => !!t.task)).toBe(true);
    expect(side.map((t) => t.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(side.some((t) => t.id === mine.id || t.id === others.id)).toBe(false);
    const ofOther = await c.call('threads.list', { side: true, botId: other.id, limit: 500 });
    expect(ofOther.map((t) => t.id)).toEqual([b.id]);
    // an app that did not name threads still gets none
    expect(await (await open()).call('threads.list', { side: true, limit: 500 })).toEqual([]);
  }, 30_000);

  it('answers unavailable everywhere, and names no feature, while side threads are off', async () => {
    const offDir = join(dir, 'off', 'data');
    const off = await rig(offDir, () => 'ok', { sideThreads: false });
    try {
      const c = new GatewayClient({ baseUrl: `http://127.0.0.1:${off.core.gateway.port}`, token: off.core.ownerToken, device: { id: 'off', name: 'off', platform: 'cli' }, WebSocketImpl: WS, callTimeoutMs: 10_000, features: [THREADS_FEATURE] });
      clients.push(c);
      await new Promise<void>((resolve) => { const o = c.onState((s) => { if (s === 'connected') { o(); resolve(); } }); c.connect(); });
      expect(c.serverFeatures).not.toContain(THREADS_FEATURE);
      const root = off.core.services.threads.create({ botId: off.bot.id });
      await expect(c.call('threads.startSide', { parentId: root.id, title: 'x', brief: 'y' })).rejects.toMatchObject({ code: 'unavailable' });
      await expect(c.call('threads.task', { id: root.id, action: 'stop' })).rejects.toMatchObject({ code: 'unavailable' });
      expect(() => off.core.services.tasks.agentStart({ botId: off.bot.id, threadId: root.id }, startParams({ title: 'x' }))).toThrow(expect.objectContaining({ code: 'unavailable' }));
      expect(off.core.services.tasks.busy()).toBe(false);
    } finally { await off.core.stop(); }
  }, 30_000);
});
