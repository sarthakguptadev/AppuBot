/**
 * A bot's workflow tools (WorkflowTools): it reads workflows in words, and what makes the computer act on its own waits
 * for the person's Allow in its chat: a new workflow, new steps or a new schedule, turning one on and a real run. A new
 * name, pausing one and a dry run don't. A bot answering as a workflow's step can't make, change or run one.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, EventPayload } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let root: string;
let bot: Bot;
const ctx = () => ({ botId: bot.id, threadId: core.services.threads.chatFor(bot.id).id });

function nextQuestion(): Promise<EventPayload<'question.asked'>> {
  return new Promise((resolve) => {
    const off = core.ctx.bus.on((e) => {
      if (e.event !== 'question.asked') return;
      off();
      resolve(e.payload as EventPayload<'question.asked'>);
    });
  });
}

/** the tool's call, answered on its card with `answer` */
async function answered<T>(call: () => Promise<T>, answer: 'Allow' | "Don't allow"): Promise<{ q: EventPayload<'question.asked'>; done: Promise<T> }> {
  const asked = nextQuestion();
  const done = call();
  const q = await asked;
  core.services.agentBridge.answer(q.questionId, answer);
  return { q, done };
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-wftools-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  await core.services.providers.refresh();
  bot = core.services.bots.list()[0]!;
});
afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('a bot making a workflow', () => {
  it('shows it on an Allow card and makes it once allowed, its steps with ids and its own bot by default', async () => {
    const { q, done } = await answered(() => core.services.workflowTools.create(ctx(), {
      name: 'Morning news',
      nodes: [{ kind: 'trigger', trigger: { type: 'schedule', cron: '0 9 * * 1-5' } }, { kind: 'agent', task: 'Gather the news.' }, { kind: 'approval', question: 'Post it?' }, { kind: 'output', message: 'Posted: {{previous}}' }],
    } as never), 'Allow');
    expect(q.question).toContain('Morning news');
    expect(q.question).toMatch(/1\. Starts: .+/);
    expect(q.question).toContain(`2. Ask ${bot.name}: Gather the news.`);
    expect(q.question).toContain('3. Your OK: Post it?');
    expect(q.options).toEqual(['Allow', "Don't allow"]);
    const r = await done;
    const w = core.services.workflows.list().find((x) => x.id === r.id)!;
    expect(w).toMatchObject({ name: 'Morning news', enabled: true, madeBy: bot.id });
    expect(w.nodes[0]).toMatchObject({ kind: 'trigger', trigger: { type: 'schedule', cron: '0 9 * * 1-5' } });
    expect(w.nodes[1]).toMatchObject({ kind: 'agent', botId: bot.id, retries: 0 });
    expect(new Set(w.nodes.map((s) => s.id)).size).toBe(4);
    // joined one after another, each placed to the right of the one before
    expect(w.edges.map((e) => [e.from, e.to])).toEqual(w.nodes.slice(1).map((n, i) => [w.nodes[i]!.id, n.id]));
    expect(w.nodes[1]!.x).toBeGreaterThan(w.nodes[0]!.x);
    expect(r.text).toMatch(/Made:\n- Morning news \(id wfl_/);
  });

  it('makes nothing when the user doesn\'t allow it', async () => {
    const before = core.services.workflows.list().length;
    const { done } = await answered(() => core.services.workflowTools.create(ctx(), { name: 'Nope', nodes: [{ kind: 'wait', minutes: 5 }] } as never), "Don't allow");
    await expect(done).rejects.toMatchObject({ code: 'forbidden', message: expect.stringMatching(/didn't allow it, so the workflow Nope was not made/) });
    expect(core.services.workflows.list().length).toBe(before);
  });

  it('refuses a bot that doesn\'t exist before asking anything', async () => {
    await expect(core.services.workflowTools.create(ctx(), { name: 'Ghost', nodes: [{ kind: 'agent', botId: 'bot_nobody', task: 'hi' }] } as never)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('a bot changing a workflow', () => {
  it('renames it and pauses it at once, and waits for Allow for new steps or turning it on', async () => {
    const w = core.services.workflows.create({ name: 'Digest', nodes: [{ id: 'wfs_a', kind: 'output', target: 'notify', title: '', message: 'Hello', x: 0, y: 0, retries: 0, onFail: 'stop' }] });
    const quiet = await core.services.workflowTools.update(ctx(), w.id, { name: 'Weekly digest', enabled: false });
    expect(quiet.text).toContain('Weekly digest');
    expect(core.services.workflows.list().find((x) => x.id === w.id)).toMatchObject({ name: 'Weekly digest', enabled: false });

    // the same steps sent back as get_workflow shows them change nothing that needs asking
    const same = core.services.workflows.list().find((x) => x.id === w.id)!.nodes;
    await core.services.workflowTools.update(ctx(), w.id, { nodes: same.map((n) => ({ ...n, x: n.x + 40 })) as never, edges: [] });

    const { q, done } = await answered(() => core.services.workflowTools.update(ctx(), w.id, { enabled: true, nodes: [{ id: 'wfs_t', kind: 'trigger', trigger: { type: 'schedule', cron: '0 18 * * 5' } }, ...same] as never, edges: [{ from: 'wfs_t', to: 'wfs_a' }] }), 'Allow');
    expect(q.question).toContain('Weekly digest');
    expect(q.question).toMatch(/1\. Starts: /);
    expect(q.question).toContain('2. Notify you: Hello');
    expect(q.question).toContain('Turned on: On (was Off)');
    await done;
    const after = core.services.workflows.list().find((x) => x.id === w.id)!;
    expect(after.enabled).toBe(true);
    expect(after.nodes.map((s) => s.id)).toEqual(['wfs_t', 'wfs_a']);
    expect(after.edges.map((e) => [e.from, e.to])).toEqual([['wfs_t', 'wfs_a']]);

    const { done: refused } = await answered(() => core.services.workflowTools.update(ctx(), w.id, { edges: [] }), "Don't allow");
    await expect(refused).rejects.toMatchObject({ code: 'forbidden' });
    expect(core.services.workflows.list().find((x) => x.id === w.id)!.edges).toHaveLength(1);
  });

  it('reads one in full: its steps as JSON, its bots and a step that can\'t run', () => {
    const w = core.services.workflows.create({ name: 'Broken', nodes: [{ id: 'wfs_b', kind: 'agent', botId: 'bot_gone', task: 'x', x: 0, y: 0, retries: 0, onFail: 'stop' }] });
    const { text } = core.services.workflowTools.get(ctx(), w.id);
    expect(text).toContain('- Broken (id');
    expect(text).toContain('(wfs_b) can\'t run');
    expect(text).toContain('"botId": "bot_gone"');
    expect(core.services.workflowTools.list(ctx()).text).toContain('- Broken (id');
  });
});

describe('a bot running a workflow', () => {
  it('dry-runs it at once, showing each step\'s text, and runs it for real only once allowed', async () => {
    const w = core.services.workflows.create({ name: 'Ping', nodes: [{ id: 'wfs_p', kind: 'output', target: 'notify', title: '', message: 'Got {{input}}', x: 0, y: 0, retries: 0, onFail: 'stop' }] });
    const dry = await core.services.workflowTools.run(ctx(), { id: w.id, dryRun: true, input: 'lunch' });
    expect(dry.text).toContain('Dry run #1 of Ping');
    expect(dry.text).toContain('sent: Got lunch');

    const { done: no } = await answered(() => core.services.workflowTools.run(ctx(), { id: w.id }), "Don't allow");
    await expect(no).rejects.toMatchObject({ code: 'forbidden' });
    expect(core.services.workflows.runs(w.id).filter((r) => !r.dryRun)).toHaveLength(0);

    const { q, done } = await answered(() => core.services.workflowTools.run(ctx(), { id: w.id, input: 'tea' }), 'Allow');
    expect(q.question).toContain('Input: tea');
    const r = await done;
    expect(r.text).toMatch(/Run #2 of Ping/);
    await expect.poll(() => core.services.workflows.runs(w.id)[0]!.status).toBe('done');
    const runs = core.services.workflowTools.runs(ctx(), w.id).text;
    expect(runs).toMatch(/#2 done \(by hand\)/);
    expect(runs).toContain('sent: Got tea');
  });

  it('refuses a bot answering as a workflow\'s step, but lets it dry-run', async () => {
    const w = core.services.workflows.create({ name: 'Inner', nodes: [{ id: 'wfs_i', kind: 'wait', minutes: 1, x: 0, y: 0, retries: 0, onFail: 'stop' }] });
    const step = core.services.threads.create({ botId: bot.id, title: 'step', workflow: { id: w.id, runId: 'wfr_x' } } as never);
    const inStep = { botId: bot.id, threadId: step.id };
    await expect(core.services.workflowTools.run(inStep, { id: w.id })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(core.services.workflowTools.create(inStep, { name: 'More', nodes: [{ kind: 'wait', minutes: 1 }] } as never)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(core.services.workflowTools.run(inStep, { id: w.id, dryRun: true })).resolves.toMatchObject({ text: expect.stringContaining('Dry run') });
  });
});
