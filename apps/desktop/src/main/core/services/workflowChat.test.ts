import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

  it('is the team\'s admins\' only on a team\'s computer', () => {
    expect(() => checkRole('workflows.chat.send', {}, { role: 'full', deviceId: 'd', member: 'm1' } as never)).toThrow();
    expect(() => checkRole('workflows.chat.get', {}, { role: 'full', deviceId: 'd' } as never)).not.toThrow();
    expect(() => checkRole('workflows.chat.get', {}, { role: 'owner', deviceId: 'desktop' } as never)).not.toThrow();
  });
});
