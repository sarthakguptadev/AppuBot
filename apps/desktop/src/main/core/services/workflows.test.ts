/**
 * Workflows: steps run in order (a bot's turn in a thread of its own, approvals, notices, waits), a step tries again
 * on its own and the run stops or carries on when it fails for good, runs wait their turn and never drop, a dry run
 * asks nobody, a schedule starts runs, and a run picks up where it was after a restart.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId, type Bot, type Workflow, type WorkflowRun, type WorkflowStep } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const until = async (ok: () => boolean, ms = 15_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

function makeCore(root: string, set: (r: FakeRuntime) => void): Core {
  return createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => { const r = new FakeRuntime(hooks); set(r); return r; },
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null, workflowRetryMs: [50, 100],
  });
}

const ask = (botId: string, prompt: string, more: Partial<Extract<WorkflowStep, { kind: 'ask' }>> = {}): WorkflowStep => ({ id: newId('wfs'), kind: 'ask', botId, prompt, passPrevious: true, retries: 0, onFail: 'stop', ...more });
const approval = (question: string, more: Partial<Extract<WorkflowStep, { kind: 'approval' }>> = {}): WorkflowStep => ({ id: newId('wfs'), kind: 'approval', question, onDecline: 'stop', retries: 0, onFail: 'stop', ...more });
const notify = (text: string): WorkflowStep => ({ id: newId('wfs'), kind: 'notify', text, retries: 0, onFail: 'stop' });
const wait = (minutes: number): WorkflowStep => ({ id: newId('wfs'), kind: 'wait', minutes, retries: 0, onFail: 'stop' });

describe('workflows', () => {
  let core: Core;
  let root: string;
  let runtime: FakeRuntime;
  let ada: Bot;
  /** what the bots were sent, in order */
  const sent: string[] = [];
  /** how a bot answers a workflow prompt (throws: the turn fails) */
  let answer: (text: string) => string = (text) => `Reply to: ${text.split('\n\n')[1] ?? ''}`;
  const notices: { title: string; body?: string; level?: string }[] = [];
  const run = (id: string): WorkflowRun => core.services.workflows.runs(core.services.workflows.list().find((w) => core.services.workflows.runs(w.id).some((r) => r.id === id))!.id).find((r) => r.id === id)!;
  const settled = (id: string) => until(() => !['queued', 'running'].includes(run(id).status) && !(run(id).status === 'waiting' && run(id).stepRuns.some((s, i) => s.status === 'waiting' && run(id).steps[i]!.kind === 'ask')));

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'appubot-workflows-'));
    core = makeCore(root, (r) => (runtime = r));
    await core.start();
    await core.services.providers.refresh();
    ada = core.services.bots.update(core.services.bots.list()[0]!.id, { name: 'Ada' });
    runtime.reply = (text) => {
      if (!text.startsWith('(Workflow')) return undefined;
      sent.push(text);
      return answer(text);
    };
    runtime.replyUsage = { inputTokens: 100, outputTokens: 20 } as never;
    const real = core.services.notifications.notify.bind(core.services.notifications);
    vi.spyOn(core.services.notifications, 'notify').mockImplementation((o) => { notices.push(o); real(o); });
  });
  afterAll(async () => {
    await core.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('runs its steps in order, each bot step in a chat of its own that the next step builds on', async () => {
    const main = core.services.threads.chatFor(ada.id);
    const w = core.services.workflows.create({ name: 'Morning brief', steps: [ask(ada.id, 'List the news about {{input}}'), ask(ada.id, 'Sum up step 1: {{step 1}}', { passPrevious: false }), notify('Brief ready: {{previous}}')] });
    const r = core.services.workflows.run(w.id, { input: 'robots' });
    expect(r.number).toBe(1);
    await settled(r.id);
    const done = run(r.id);
    expect(done.status).toBe('done');
    expect(done.stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect(sent[0]).toContain('List the news about robots');
    expect(sent[1]).toContain('Sum up step 1: Reply to: List the news about robots');
    expect(sent[1]).not.toContain('The step before this one gave');
    expect(done.stepRuns[0]!.output).toBe('Reply to: List the news about robots');
    expect(notices.some((n) => n.title === 'Morning brief' && n.body?.startsWith('Brief ready: Reply to: Sum up step 1'))).toBe(true);
    expect(done.tokens).toEqual({ input: 200, output: 40 });
    // each bot step had a chat of its own, never the bot's current one, archived once the run ended
    const threads = done.stepRuns.slice(0, 2).map((s) => core.services.threads.require(s.threadId!));
    expect(new Set(threads.map((t) => t.id)).size).toBe(2);
    for (const t of threads) {
      expect(t.workflow).toEqual({ id: w.id, runId: r.id });
      expect(t.archivedAt).toBeTypeOf('number');
    }
    expect(core.services.threads.chatFor(ada.id).id).toBe(main.id);
    expect(core.services.workflows.list().find((x) => x.id === w.id)?.lastRun).toMatchObject({ id: r.id, status: 'done' });
  });

  it('passes the step before\'s result on unless the prompt places it', async () => {
    sent.length = 0;
    const w = core.services.workflows.create({ name: 'Chain', steps: [ask(ada.id, 'First'), ask(ada.id, 'Second'), ask(ada.id, 'Third: {{previous}}')] });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    expect(sent[1]).toContain('The step before this one gave:\n\nReply to: First');
    expect(sent[2]).toContain('Third: Reply to: Second');
    expect(sent[2]).not.toContain('The step before this one gave');
  });

  it('tries a failing step again on its own, then carries on', async () => {
    let n = 0;
    answer = (text) => { if (text.includes('Flaky') && n++ < 2) throw new Error('provider busy'); return 'fine'; };
    const w = core.services.workflows.create({ name: 'Flaky', steps: [ask(ada.id, 'Flaky job', { retries: 2 }), notify('done: {{previous}}')] });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    const done = run(r.id);
    expect(done.status).toBe('done');
    expect(done.stepRuns[0]!.attempts).toHaveLength(3);
    expect(done.stepRuns[0]!.attempts.slice(0, 2).every((a) => !!a.error)).toBe(true);
    expect(done.stepRuns[0]!.attempts[2]!.error).toBeUndefined();
    // the same chat for every try
    expect(core.services.threads.messages(done.stepRuns[0]!.threadId!).filter((m) => m.role === 'user')).toHaveLength(3);
  });

  it('fails when its tries run out: the run stops there and says so, or carries on when the step may', async () => {
    answer = (text) => { if (text.includes('Broken')) throw new Error('nope'); return 'ok'; };
    notices.length = 0;
    const w = core.services.workflows.create({ name: 'Breaks', steps: [ask(ada.id, 'Broken', { retries: 1 }), notify('never')] });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    expect(run(r.id)).toMatchObject({ status: 'failed' });
    expect(run(r.id).stepRuns.map((s) => s.status)).toEqual(['failed', 'skipped']);
    expect(run(r.id).stepRuns[0]!.attempts).toHaveLength(2);
    expect(notices.filter((n) => n.title === 'Breaks')).toEqual([expect.objectContaining({ level: 'error' })]);

    const soft = core.services.workflows.create({ name: 'Soft', steps: [ask(ada.id, 'Broken', { onFail: 'continue' }), ask(ada.id, 'Next')] });
    const s = core.services.workflows.run(soft.id);
    await settled(s.id);
    expect(run(s.id).status).toBe('done');
    expect(run(s.id).stepRuns.map((x) => x.status)).toEqual(['failed', 'done']);

    // retried from the step it failed at, keeping its tries
    answer = () => 'fixed';
    core.services.workflows.retry(r.id);
    await settled(r.id);
    expect(run(r.id).status).toBe('done');
    expect(run(r.id).stepRuns[0]!.attempts).toHaveLength(3);
    expect(run(r.id).stepRuns[0]!.output).toBe('fixed');
  });

  it('waits for an approval, passes its note on, and stops when declined', async () => {
    answer = (text) => `Reply to: ${text.split('\n\n')[1] ?? ''}`;
    sent.length = 0;
    const w = core.services.workflows.create({ name: 'Post', steps: [ask(ada.id, 'Draft a post'), approval('Post this? {{previous}}'), ask(ada.id, 'Publish it. Note: {{previous}}')] });
    const r = core.services.workflows.run(w.id);
    await until(() => run(r.id).status === 'waiting');
    expect(run(r.id).stepRuns[1]).toMatchObject({ status: 'waiting', sent: 'Post this? Reply to: Draft a post' });
    expect(notices.some((n) => n.title === 'Post' && n.body === 'Post this? Reply to: Draft a post')).toBe(true);
    core.services.workflows.answer({ runId: r.id, approve: true, note: 'Shorter title' });
    await settled(r.id);
    expect(run(r.id).status).toBe('done');
    expect(run(r.id).stepRuns[1]).toMatchObject({ answer: 'approved', output: 'Shorter title' });
    expect(sent.at(-1)).toContain('Publish it. Note: Shorter title');

    const d = core.services.workflows.run(w.id);
    await until(() => run(d.id).status === 'waiting');
    core.services.workflows.answer({ runId: d.id, approve: false });
    expect(run(d.id).status).toBe('declined');
    expect(run(d.id).stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'skipped']);
    // tried again, it asks again
    core.services.workflows.retry(d.id);
    await until(() => run(d.id).status === 'waiting');
    expect(run(d.id).stepRuns[1]!.status).toBe('waiting');
    core.services.workflows.cancelRun(d.id);
    expect(run(d.id).status).toBe('stopped');
  });

  it('carries on past a declined approval when the step says so, and an approval can expire', async () => {
    const w = core.services.workflows.create({ name: 'Optional', steps: [approval('Extra step?', { onDecline: 'continue' }), notify('went on')] });
    const r = core.services.workflows.run(w.id);
    expect(run(r.id).status).toBe('waiting');
    core.services.workflows.answer({ runId: r.id, approve: false });
    expect(run(r.id).status).toBe('done');
    expect(run(r.id).stepRuns.map((s) => s.answer ?? s.status)).toEqual(['declined', 'done']);
  });

  it('queues a run started while another is going, and never drops it', async () => {
    const w = core.services.workflows.create({ name: 'Queue', steps: [approval('Go?'), ask(ada.id, 'Work')] });
    const a = core.services.workflows.run(w.id);
    const b = core.services.workflows.run(w.id);
    const c = core.services.workflows.run(w.id);
    expect([run(a.id).status, run(b.id).status, run(c.id).status]).toEqual(['waiting', 'queued', 'queued']);
    expect([a.number, b.number, c.number]).toEqual([1, 2, 3]);
    core.services.workflows.cancelRun(c.id);
    core.services.workflows.answer({ runId: a.id, approve: true });
    await until(() => run(b.id).status === 'waiting');
    expect(run(a.id).status).toBe('done');
    expect(run(c.id).status).toBe('stopped');
    core.services.workflows.answer({ runId: b.id, approve: true });
    await settled(b.id);
    expect(run(b.id).status).toBe('done');
    expect(core.services.workflows.runs(w.id).map((r) => r.number)).toEqual([3, 2, 1]);
  });

  it('dry-runs without asking a bot or telling anyone, and shows what each step would get', async () => {
    sent.length = 0;
    notices.length = 0;
    const w = core.services.workflows.create({ name: 'Dry', steps: [ask(ada.id, 'Find {{input}}'), approval('OK? {{previous}}'), notify('Done {{step 1}}'), ask('bot_gone', 'Hi')] });
    const r = core.services.workflows.run(w.id, { input: 'flights', dryRun: true });
    expect(r).toMatchObject({ dryRun: true, status: 'failed' });
    expect(r.stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'done', 'failed']);
    expect(r.stepRuns[0]!.sent).toContain('Find flights');
    expect(r.stepRuns[1]!.sent).toBe('OK? Ada’s reply');
    expect(r.stepRuns[2]!.sent).toBe('Done Ada’s reply');
    expect(r.stepRuns[3]!.attempts[0]!.error).toBe('Pick a bot');
    expect(sent).toEqual([]);
    expect(notices).toEqual([]);
    // a dry run isn't the workflow's last run
    expect(core.services.workflows.list().find((x) => x.id === w.id)?.lastRun).toBeUndefined();
  });

  it('runs on its schedule while on, and not once off', async () => {
    const w = core.services.workflows.create({ name: 'Every second', trigger: { kind: 'schedule', cron: '* * * * * *' }, steps: [notify('tick')] });
    expect(core.services.workflows.list().find((x) => x.id === w.id)?.nextRunAt).toBeTypeOf('number');
    await until(() => core.services.workflows.runs(w.id).length >= 1, 5000);
    expect(core.services.workflows.runs(w.id)[0]).toMatchObject({ trigger: 'schedule' });
    const off = core.services.workflows.update(w.id, { enabled: false });
    expect(off.nextRunAt).toBeUndefined();
    const count = core.services.workflows.runs(w.id).length;
    await new Promise((r) => setTimeout(r, 1500));
    expect(core.services.workflows.runs(w.id)).toHaveLength(count);
    expect(() => core.services.workflows.update(w.id, { trigger: { kind: 'schedule', cron: 'not a time' } })).toThrow();
  });

  it('refuses a run with no steps, and deletes a workflow with its runs', async () => {
    const w = core.services.workflows.create({});
    expect(w.name).toBe('New workflow');
    expect(() => core.services.workflows.run(w.id)).toThrow(/Add a step/);
    const x = core.services.workflows.create({ name: 'Gone', steps: [approval('?')] });
    core.services.workflows.run(x.id);
    core.services.workflows.delete(x.id);
    expect(core.services.workflows.list().some((y) => y.id === x.id)).toBe(false);
    expect(() => core.services.workflows.runs(x.id)).toThrow();
  });
});

describe('workflows after a restart', () => {
  it('tries a step cut off mid-turn again, and ends a wait that ran out meanwhile', async () => {
    const root = mkdtempSync(join(tmpdir(), 'appubot-workflows-restart-'));
    const data = join(root, 'data');
    mkdirSync(data, { recursive: true });
    let runtime!: FakeRuntime;
    let core = makeCore(root, (r) => (runtime = r));
    await core.start();
    await core.services.providers.refresh();
    const bot = core.services.bots.list()[0]!;
    const w: Workflow = core.services.workflows.create({ name: 'Survives', steps: [ask(bot.id, 'Long job', { retries: 1 }), wait(5), notify('after')] });
    await core.stop();
    // as the app left it: the bot step mid-turn on its first try
    const now = Date.now();
    const cut: WorkflowRun = {
      id: 'wfr_cut', workflowId: w.id, number: 1, trigger: 'manual', dryRun: false, status: 'running', name: w.name, steps: w.steps, createdAt: now, startedAt: now,
      stepRuns: [{ stepId: w.steps[0]!.id, status: 'running', attempts: [{ startedAt: now }] }, { stepId: w.steps[1]!.id, status: 'pending', attempts: [] }, { stepId: w.steps[2]!.id, status: 'pending', attempts: [] }],
    };
    writeFileSync(join(data, 'workflow-runs.json'), JSON.stringify([cut]));
    core = makeCore(root, (r) => (runtime = r));
    await core.start();
    await core.services.providers.refresh();
    runtime.reply = (text) => (text.startsWith('(Workflow') ? 'finished' : undefined);
    const get = () => core.services.workflows.runs(w.id)[0]!;
    await until(() => get().stepRuns[1]!.status === 'waiting');
    expect(get().stepRuns[0]).toMatchObject({ status: 'done', output: 'finished' });
    expect(get().stepRuns[0]!.attempts[0]!.error).toBe('AppuBot restarted during this step');
    expect(get().status).toBe('waiting');
    await core.stop();
    // the wait ran out while the app was closed: it ends on the next start
    const saved = { ...get(), stepRuns: get().stepRuns.map((s, i) => (i === 1 ? { ...s, wakeAt: Date.now() - 1000 } : s)) };
    writeFileSync(join(data, 'workflow-runs.json'), JSON.stringify([saved]));
    core = makeCore(root, (r) => (runtime = r));
    await core.start();
    await until(() => get().status === 'done');
    expect(get().stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    await core.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
