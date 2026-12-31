import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newId, WORKFLOW_CHAT_RUN, type Bot, type WorkflowNode } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { checkRole } from '../handlers';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const until = async (ok: () => boolean, ms = 15_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };
const at = { x: 0, y: 0, retries: 0, onFail: 'stop' as const };

describe('a workflow\'s chat', () => {
  let core: Core;
  let root: string;
  let runtime: FakeRuntime;
  let ada: Bot;
  const sent: string[] = [];
  const edits: { workflowId: string; before: { nodes: WorkflowNode[] }; after: { nodes: WorkflowNode[] } }[] = [];

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'appubot-workflow-chat-'));
    core = createCore({
      paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
      runtime: (hooks) => { runtime = new FakeRuntime(hooks); return runtime; },
      openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
      version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
      computerBackends: () => [], helperTransport: () => null,
    });
    await core.start();
    await core.services.providers.refresh();
    ada = core.services.bots.list()[0]!;
    runtime.reply = (text) => { sent.push(text); return 'Added it.'; };
    core.ctx.bus.on((e) => { if (e.event === 'workflow.chat.edit') edits.push(e.payload as never); });
  });
  afterAll(async () => {
    await core.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('asks in a thread of its own, told which workflow and steps, and its bot changes the board without an Allow', async () => {
    const trigger: WorkflowNode = { ...at, id: newId('wfn'), kind: 'trigger', trigger: { type: 'manual' } };
    const w = core.services.workflows.create({ name: 'Brief', nodes: [trigger], edges: [] });
    const chats = core.services.workflowChat;
    expect(chats.get(w.id)).toMatchObject({ workflowId: w.id, pick: { providerId: ada.providerId } });

    const r = await chats.send({ id: w.id, text: 'Add a step that sums it up', steps: [{ id: trigger.id, kind: 'trigger', name: 'Start' }], attachments: [] });
    expect(r.chat.working).toBe(r.agentMessageId);
    expect(r.chat.steps[r.userMessage.id]).toEqual([{ id: trigger.id, kind: 'trigger', name: 'Start' }]);
    const thread = core.services.threads.require(r.chat.threadId!);
    expect(thread.workflow).toEqual({ id: w.id, runId: WORKFLOW_CHAT_RUN });
    expect(core.services.threads.chatFor(ada.id).id).not.toBe(thread.id);

    const done = chats.edit({ threadId: thread.id, botId: ada.id }, { id: w.id, edits: [{ op: 'add', node: { id: 'sum', kind: 'agent', task: 'Sum up' } as never }, { op: 'connect', from: trigger.id, to: 'sum' }] });
    expect(done.text).toContain('added');
    const now = core.services.workflows.list().find((x) => x.id === w.id)!;
    expect(now.nodes.find((n) => n.id === 'sum')).toMatchObject({ kind: 'agent', botId: ada.id });
    expect(now.edges.map((e) => [e.from, e.to])).toEqual([[trigger.id, 'sum']]);
    expect(edits.at(-1)).toMatchObject({ workflowId: w.id });
    expect(edits.at(-1)!.before.nodes).toHaveLength(1);
    expect(edits.at(-1)!.after.nodes).toHaveLength(2);

    await until(() => !chats.get(w.id).working);
    expect(sent.at(-1)).toContain('Add a step that sums it up');
    expect(core.services.threads.require(thread.id).archivedAt).toBeTypeOf('number');

    const again = await chats.send({ id: w.id, text: 'And name it', steps: [], attachments: [] });
    expect(again.chat.threadId).toBe(thread.id);
    await until(() => !chats.get(w.id).working);

    core.services.workflows.delete(w.id);
    await until(() => !core.services.threads.get(thread.id));
  });

  it('lets no other chat use edit_workflow, nor one workflow\'s chat change another', async () => {
    const a = core.services.workflows.create({ name: 'A', nodes: [], edges: [] });
    const b = core.services.workflows.create({ name: 'B', nodes: [], edges: [] });
    const r = await core.services.workflowChat.send({ id: a.id, text: 'hi', steps: [], attachments: [] });
    const add = [{ op: 'add' as const, node: { id: 'x', kind: 'wait', minutes: 1 } as never }];
    expect(() => core.services.workflowChat.edit({ threadId: core.services.threads.chatFor(ada.id).id, botId: ada.id }, { id: a.id, edits: add })).toThrow();
    expect(() => core.services.workflowChat.edit({ threadId: r.chat.threadId!, botId: ada.id }, { id: b.id, edits: add })).toThrow();
    expect(core.services.workflows.list().find((x) => x.id === b.id)!.nodes).toEqual([]);
  });

  describe('with more people on the computer', () => {
    const di = { role: 'owner', member: 'acc_di' };
    const el = { role: 'owner', member: 'acc_el' };
    let diBot: Bot;
    let elBot: Bot;
    const patch = (id: string, p: Partial<Bot>) => core.ctx.store.bots.update((l) => l.map((b) => (b.id === id ? { ...b, ...p } : b)));
    const board = (...botIds: string[]) => core.services.workflows.create({ name: 'Theirs', nodes: botIds.map((botId) => ({ ...at, id: newId('wfn'), kind: 'agent', botId, task: 'Go' }) as WorkflowNode), edges: [] });
    /** the bot a person's words ran on, once its reply ended */
    const ranOn = async (id: string, who: typeof di) => {
      const r = await core.services.workflowChat.send({ id, text: 'Add a step', steps: [], attachments: [] }, who);
      await until(() => !core.services.workflowChat.get(id).working);
      return { bot: core.services.threads.require(r.chat.threadId!).botId, thread: r.chat.threadId! };
    };

    beforeAll(() => {
      diBot = core.services.bots.create({ name: 'Di bot', providerId: 'codex' });
      elBot = core.services.bots.create({ name: 'El bot', providerId: 'claude-code' });
      patch(ada.id, { memberId: 'acc_ada' });
      patch(diBot.id, { memberId: 'acc_di' });
      patch(elBot.id, { memberId: 'acc_el' });
    });
    afterAll(() => {
      core.ctx.store.bots.update((l) => l.filter((b) => b.id === ada.id).map(({ memberId: _m, shared: _s, ...b }) => b));
    });

    it('runs on a bot of the person who writes, each in a chat of their own', async () => {
      const w = board();
      expect(core.services.workflowChat.get(w.id, di).pick?.providerId).toBe('codex');
      expect(core.services.workflowChat.get(w.id, el).pick?.providerId).toBe('claude-code');
      const first = await ranOn(w.id, di);
      expect(first.bot).toBe(diBot.id);
      const other = await ranOn(w.id, el);
      expect(other.bot).toBe(elBot.id);
      expect(await ranOn(w.id, di)).toEqual(first);
      core.services.workflows.delete(w.id);
      await until(() => !core.services.threads.get(first.thread) && !core.services.threads.get(other.thread));
    });

    it('runs on a shared bot when they have none, and on nobody\'s once it isn\'t shared', async () => {
      const cy = { role: 'owner', member: 'acc_cy' };
      const w = board();
      patch(elBot.id, { shared: true });
      expect((await ranOn(w.id, cy)).bot).toBe(elBot.id);
      expect((await ranOn(w.id, di)).bot).toBe(elBot.id);
      patch(elBot.id, { shared: false });
      expect((await ranOn(w.id, di)).bot).toBe(diBot.id);
      const before = sent.length;
      await expect(core.services.workflowChat.send({ id: w.id, text: 'hi', steps: [], attachments: [] }, cy)).rejects.toThrow('Add a bot first');
      expect(sent).toHaveLength(before);
    });

    it('what its bot changes is the writer\'s, on a shared bot too: a model step it adds runs on theirs', async () => {
      const w = board();
      patch(elBot.id, { shared: true });
      const cy = { role: 'full', member: 'acc_cy' };
      let done = () => undefined as void;
      runtime.reply = () => new Promise<string>((r) => { done = () => r('ok'); });
      const { chat } = await core.services.workflowChat.send({ id: w.id, text: 'Add a step', steps: [], attachments: [] }, cy);
      const update = vi.spyOn(core.services.workflows, 'update');
      core.services.workflowChat.edit({ threadId: chat.threadId!, botId: elBot.id }, { id: w.id, edits: [{ op: 'add', node: { id: 'm', kind: 'llm', prompt: 'Sum up' } as never }] });
      expect(update.mock.calls.at(-1)![3]).toBe('acc_cy');
      update.mockRestore();
      done();
      runtime.reply = (text) => { sent.push(text); return 'Added it.'; };
      await core.services.workflowChat.stopReply(w.id);
      await until(() => !core.services.workflowChat.get(w.id).working);
      patch(elBot.id, { shared: false });
    });

    it('takes a bot that reaches the ones on the board, where there is one', async () => {
      patch(ada.id, { memberId: undefined });
      const w = board(ada.id);
      expect((await ranOn(w.id, di)).bot).toBe(ada.id);
      patch(ada.id, { memberId: 'acc_ada' });
    });
  });

  it('is the team\'s admins\' only on a team\'s computer', () => {
    expect(() => checkRole('workflows.chat.send', {}, { role: 'full', deviceId: 'd', member: 'm1' } as never)).toThrow();
    expect(() => checkRole('workflows.chat.get', {}, { role: 'full', deviceId: 'd' } as never)).not.toThrow();
    expect(() => checkRole('workflows.chat.get', {}, { role: 'owner', deviceId: 'desktop' } as never)).not.toThrow();
  });
});
