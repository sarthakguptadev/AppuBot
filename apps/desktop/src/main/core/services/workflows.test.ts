/**
 * Workflows: a board's steps run once what feeds them is done (a bot's turn in a thread of its own, approvals, notices,
 * waits), a step tries again on its own and the run stops or carries on when it fails for good, a run can start from
 * one step and reuse the results before it, runs wait in turn and never drop, a dry run asks nobody, a schedule
 * trigger starts runs, and a run picks up where it was after a restart.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WORKFLOW_AUTO_VERSION_MS, WORKFLOW_VERSIONS_KEPT, newId, type Bot, type Workflow, type WorkflowEdge, type WorkflowNode, type WorkflowRun } from '@appubot/protocol';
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

type Of<K extends WorkflowNode['kind']> = Partial<Extract<WorkflowNode, { kind: K }>>;
const at = { x: 0, y: 0, retries: 0, onFail: 'stop' as const };
const agent = (botId: string, task: string, more: Of<'agent'> = {}): WorkflowNode => ({ ...at, id: newId('wfn'), kind: 'agent', botId, task, ...more } as WorkflowNode);
const approval = (question: string, more: Of<'approval'> = {}): WorkflowNode => ({ ...at, id: newId('wfn'), kind: 'approval', question, onDecline: 'stop', ...more } as WorkflowNode);
const notify = (message: string, more: Of<'output'> = {}): WorkflowNode => ({ ...at, id: newId('wfn'), kind: 'output', target: 'notify', title: '', message, ...more } as WorkflowNode);
const wait = (minutes: number): WorkflowNode => ({ ...at, id: newId('wfn'), kind: 'wait', minutes });
const prompt = (text: string): WorkflowNode => ({ ...at, id: newId('wfn'), kind: 'prompt', text });
const trigger = (cron?: string): WorkflowNode => ({ ...at, id: newId('wfn'), kind: 'trigger', trigger: cron ? { type: 'schedule', cron } : { type: 'manual' } });
const link = (from: WorkflowNode, to: WorkflowNode): WorkflowEdge => ({ id: newId('wfe'), from: from.id, to: to.id });
/** steps joined one after another */
const chain = (...nodes: WorkflowNode[]) => ({ nodes, edges: nodes.slice(1).map((n, i) => link(nodes[i]!, n)) });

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
  const settled = (id: string) => until(() => !['queued', 'running'].includes(run(id).status) && !(run(id).status === 'waiting' && run(id).stepRuns.some((s, i) => s.status === 'waiting' && run(id).nodes[i]!.kind === 'agent')));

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

  it('runs its steps once what feeds them is done, each bot step in a chat of its own that the next builds on', async () => {
    const main = core.services.threads.chatFor(ada.id);
    const t = trigger();
    const first = agent(ada.id, 'List the news about {{input}}');
    const second = agent(ada.id, 'Sum up: {{previous}}');
    const out = notify('Brief ready: {{previous}}', { title: 'Brief' });
    const w = core.services.workflows.create({ name: 'Morning brief', ...chain(t, first, second, out) });
    const r = core.services.workflows.run(w.id, { input: 'robots' });
    expect(r.number).toBe(1);
    await settled(r.id);
    const done = run(r.id);
    expect(done.status).toBe('done');
    expect(done.stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done']);
    expect(sent[0]).toContain('List the news about robots');
    expect(sent[1]).toContain('Sum up: Reply to: List the news about robots');
    expect(sent[1]).not.toContain('Its input');
    expect(done.stepRuns[1]!.output).toBe('Reply to: List the news about robots');
    expect(notices.some((n) => n.title === 'Brief' && n.body?.startsWith('Brief ready: Reply to: Sum up'))).toBe(true);
    expect(done.tokens).toEqual({ input: 200, output: 40 });
    // each bot step had a chat of its own, never the bot's current one, archived once the run ended
    const threads = done.stepRuns.slice(1, 3).map((s) => core.services.threads.require(s.threadId!));
    expect(new Set(threads.map((x) => x.id)).size).toBe(2);
    for (const x of threads) {
      expect(x.workflow).toEqual({ id: w.id, runId: r.id });
      expect(x.archivedAt).toBeTypeOf('number');
    }
    expect(core.services.threads.chatFor(ada.id).id).toBe(main.id);
    expect(core.services.workflows.list().find((x) => x.id === w.id)?.lastRun).toMatchObject({ id: r.id, status: 'done' });
  });

  it('joins what two steps gave into the next one\'s input, and passes a prompt\'s text on', async () => {
    sent.length = 0;
    const p = prompt('Topics: cats');
    const a = agent(ada.id, 'First');
    const b = agent(ada.id, 'Both');
    const w = core.services.workflows.create({ name: 'Join', nodes: [p, a, b], edges: [link(p, b), link(a, b)] });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    expect(run(r.id).status).toBe('done');
    expect(sent.at(-1)).toContain('Its input:\n\nTopics: cats\n\nReply to: First');
  });

  it('refuses a connection the board doesn\'t allow', () => {
    const a = agent(ada.id, 'A');
    const b = agent(ada.id, 'B');
    expect(() => core.services.workflows.create({ name: 'Loop', nodes: [a, b], edges: [link(a, b), link(b, a)] })).toThrow(/loop/);
    expect(() => core.services.workflows.create({ name: 'Self', nodes: [a], edges: [link(a, a)] })).toThrow(/itself/);
  });

  it('goes down a condition’s yes or no: by a check over earlier answers, or by its model’s yes or no', async () => {
    notices.length = 0;
    answer = (text) => (text.includes('Rate it') ? 'Here you go: {"score": 4, "tag": "Bug"}' : text.includes('Rule: is it urgent?') ? 'Yes, it is.' : text.includes('Rule: unclear') ? 'Maybe' : 'ok');
    const rate = agent(ada.id, 'Rate it', { answer: 'score: number\ntag: bug | idea' } as Of<'agent'>);
    const check = { ...at, id: newId('wfn'), kind: 'condition', rule: '', check: 'score > 3 and tag = bug' } as WorkflowNode;
    const high = notify('High {{tag}}: {{score}}', { title: 'High' });
    const low = notify('Low', { title: 'Low' });
    const w = core.services.workflows.create({ name: 'Triage', nodes: [rate, check, high, low], edges: [link(rate, check), { ...link(check, high), branch: 'yes' }, { ...link(check, low), branch: 'no' }] });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    const done = run(r.id);
    expect(done.status).toBe('done');
    expect(done.stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'done', 'skipped']);
    expect(done.stepRuns[0]).toMatchObject({ values: { score: 4, tag: 'bug' }, output: '{"score":4,"tag":"bug"}' });
    expect(done.stepRuns[1]!.branch).toBe('yes');
    expect(notices.find((n) => n.title === 'High')?.body).toBe('High bug: 4');

    const rule = { ...at, id: newId('wfn'), kind: 'condition', rule: 'is it urgent?', check: '' } as WorkflowNode;
    const y = notify('urgent: {{previous}}', { title: 'Y' });
    const down = prompt('Server down');
    const w2 = core.services.workflows.create({ name: 'Rule', nodes: [down, rule, y], edges: [link(down, rule), { ...link(rule, y), branch: 'yes' }] });
    const r2 = core.services.workflows.run(w2.id);
    await settled(r2.id);
    expect(run(r2.id).stepRuns[1]!.branch).toBe('yes');
    expect(run(r2.id).stepRuns[1]!.threadId).toBeTruthy();
    expect(notices.find((n) => n.title === 'Y')?.body).toBe('urgent: Server down');

    const unclear = { ...rule, id: newId('wfn'), rule: 'unclear' } as WorkflowNode;
    const p3 = prompt('x');
    const w3 = core.services.workflows.create({ name: 'Unclear', nodes: [p3, unclear], edges: [link(p3, unclear)] });
    const r3 = core.services.workflows.run(w3.id);
    await settled(r3.id);
    expect(run(r3.id).status).toBe('failed');
    expect(run(r3.id).stepRuns[1]!.attempts.at(-1)!.error).toBe('The model didn’t answer yes or no');
  });

  it('runs an LLM step on the model it names, with how to answer above the prompt, and reads its fields', async () => {
    answer = (text) => (text.includes('Name the mood of') ? 'Sure: {"mood": "calm"}' : 'ok');
    const intro = prompt('Rain on a tin roof');
    const llm = { ...at, id: newId('wfn'), kind: 'llm', prompt: 'Name the mood of {{previous}}', system: 'One word, lower case.', providerId: ada.providerId, modelId: 'mood-model', effort: 'low', answer: 'mood: text' } as WorkflowNode;
    const next = notify('Mood: {{mood}}', { title: 'Mood' });
    sent.length = 0;
    notices.length = 0;
    const w = core.services.workflows.create({ name: 'Mood', ...chain(intro, llm, next) });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    const done = run(r.id);
    expect(done.status).toBe('done');
    expect(done.stepRuns[1]).toMatchObject({ values: { mood: 'calm' } });
    expect(sent[0]).toContain('How to answer:\n\nOne word, lower case.\n\nName the mood of Rain on a tin roof');
    expect(sent[0]).not.toContain('Its input:');
    const thread = core.services.threads.get(done.stepRuns[1]!.threadId!)!;
    expect(thread).toMatchObject({ providerId: ada.providerId, modelId: 'mood-model', effortId: 'low' });
    expect(notices.find((n) => n.title === 'Mood')?.body).toBe('Mood: calm');

    const empty = { ...llm, id: newId('wfn'), prompt: ' ' } as WorkflowNode;
    const w2 = core.services.workflows.create({ name: 'Empty', nodes: [empty], edges: [] });
    const r2 = core.services.workflows.run(w2.id);
    await settled(r2.id);
    expect(run(r2.id).stepRuns[0]!.attempts.at(-1)!.error).toBe('Write a prompt');
  });

  it('says an output joined to a step that gave no text has nothing to send, and one joined to none needs an input', async () => {
    const t0 = trigger();
    const joined = notify('');
    const w = core.services.workflows.create({ name: 'Nothing in', ...chain(t0, joined) });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    expect(run(r.id).stepRuns[1]!.attempts.at(-1)!.error).toBe('Nothing to send: the step before gave no text');
    const alone = core.services.workflows.create({ name: 'Alone', nodes: [notify('')], edges: [] });
    const r2 = core.services.workflows.run(alone.id);
    await settled(r2.id);
    expect(run(r2.id).stepRuns[0]!.attempts.at(-1)!.error).toBe('Connect an input first');
    core.services.workflows.delete(w.id);
    core.services.workflows.delete(alone.id);
  });

  it('starts from a message on a bot account, replies there, writes a file, and keeps the chat for the pickers', async () => {
    answer = (text) => (text.includes('Sum up') ? 'Printer is jammed' : 'ok');
    const listen = { ...at, id: newId('wfn'), kind: 'trigger', trigger: { type: 'slack', via: 'sl_x', contains: 'help' } } as WorkflowNode;
    const sum = agent(ada.id, 'Sum up {{input}}');
    const reply = { ...at, id: newId('wfn'), kind: 'output', target: 'slack', action: 'reply', title: '', message: 'Got it: {{previous}}' } as WorkflowNode;
    const file = join(root, 'out', 'note.txt');
    const write = { ...at, id: newId('wfn'), kind: 'output', target: 'file', path: file, title: '', message: '' } as WorkflowNode;
    const w = core.services.workflows.create({ name: 'Help desk', nodes: [listen, sum, reply, write], edges: [link(listen, sum), link(sum, reply), link(sum, write)] });
    const sentOut: unknown[] = [];
    const deliver = vi.spyOn(core.services.messengers, 'deliver').mockImplementation(async (...a) => { sentOut.push(a); return 'ok'; });
    const stored = vi.spyOn(core.services.messengers, 'stored').mockImplementation((id) => (id === 'sl_x' ? ({ id } as never) : undefined));
    const msg = { service: 'slack' as const, via: 'sl_x', conv: 'C1', convName: '#ops', replyTo: '171.2', who: 'Maya', text: 'help, the printer' };
    expect(core.services.workflows.messageIn({ ...msg, text: 'just saying hi' })).toBe(false);
    expect(core.services.workflows.messageIn({ ...msg, via: 'sl_other' })).toBe(false);
    expect(core.services.workflows.messageIn(msg)).toBe(true);
    const r = core.services.workflows.runs(w.id)[0]!;
    expect(r).toMatchObject({ trigger: 'message', input: 'help, the printer', origin: { service: 'slack', via: 'sl_x', conv: 'C1', replyTo: '171.2', who: 'Maya' } });
    await settled(r.id);
    expect(run(r.id).status).toBe('done');
    expect(sentOut).toEqual([['sl_x', { conv: 'C1', replyTo: '171.2' }, { text: 'Got it: Printer is jammed' }]]);
    expect(readFileSync(file, 'utf8')).toBe('Printer is jammed\n');
    expect(core.services.workflows.places()[0]).toMatchObject({ service: 'slack', via: 'sl_x', conv: 'C1', name: '#ops' });

    const r2 = core.services.workflows.run(w.id, { from: reply.id, only: true });
    await settled(r2.id);
    expect(run(r2.id).stepRuns[2]!.attempts.at(-1)!.error).toBe('This run didn’t start from a message');
    deliver.mockResolvedValue('down');
    core.services.workflows.messageIn(msg);
    const r3 = core.services.workflows.runs(w.id)[0]!;
    await settled(r3.id);
    expect(run(r3.id).stepRuns[2]!.attempts.at(-1)!.error).toBe('The account isn’t connected right now');
    const again = core.services.workflows.run(w.id, { from: listen.id, replay: true });
    expect(again).toMatchObject({ trigger: 'message', input: 'help, the printer', origin: { service: 'slack', via: 'sl_x', conv: 'C1', replyTo: '171.2' } });
    await settled(again.id);
    expect(() => core.services.workflows.run(core.services.workflows.create({ name: 'Quiet', nodes: [listen], edges: [] }).id, { from: listen.id, replay: true })).toThrow('No message has started this trigger yet');
    deliver.mockRestore();
    stored.mockRestore();
  });

  it('hands a file step’s picture to the bot step it feeds, and refuses a step with no file', async () => {
    answer = () => 'A cat';
    const pic = core.services.files.upload(new Uint8Array([137, 80, 78, 71]), 'cat.png', 'image/png');
    const file = { ...at, id: newId('wfn'), kind: 'asset', file: pic } as WorkflowNode;
    const look = agent(ada.id, 'What is in the picture?');
    const w = core.services.workflows.create({ name: 'Look', ...chain(file, look) });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    expect(run(r.id).status).toBe('done');
    expect(run(r.id).stepRuns[0]).toMatchObject({ status: 'done', output: 'cat.png', file: { id: pic.id } });
    expect(sent.at(-1)).toMatch(/attached 1 file/);
    const none = core.services.workflows.create({ name: 'No file', ...chain({ ...file, id: newId('wfn'), file: undefined } as WorkflowNode, agent(ada.id, 'Look')) });
    const r2 = core.services.workflows.run(none.id);
    await settled(r2.id);
    expect(run(r2.id).stepRuns[0]!.attempts.at(-1)!.error).toBe('Choose a file');
  });

  it('asks once more when a structured answer doesn’t fit, then fails naming the fields', async () => {
    let asked = 0;
    const real = runtime.reply;
    runtime.reply = (text, sid) => {
      if (text.startsWith('Your answer did not fit')) { asked++; return asked === 1 ? '{"count": 2}' : '{"count": "lots"}'; }
      if (text.startsWith('(Workflow') && text.includes('Count them')) return 'about two';
      return real?.(text, sid);
    };
    const step = agent(ada.id, 'Count them', { answer: 'count: integer' } as Of<'agent'>);
    const next = agent(ada.id, 'Use {{count}}');
    sent.length = 0;
    const w = core.services.workflows.create({ name: 'Count', ...chain(step, next) });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    expect(run(r.id).status).toBe('done');
    expect(run(r.id).stepRuns[0]!.values).toEqual({ count: 2 });
    expect(sent.at(-1)).toContain('Use 2');
    expect(sent.at(-1)).toContain('Its input:\n\ncount: 2');
    const r2 = core.services.workflows.run(w.id);
    await settled(r2.id);
    expect(run(r2.id).status).toBe('failed');
    expect(run(r2.id).stepRuns[0]!.attempts.at(-1)!.error).toBe('The answer didn’t fit: count has the wrong type');
    runtime.reply = real;
  });

  it('refuses what can’t run: an approval alone, input that doesn’t fit the trigger, steps from a newer app', () => {
    const t = { ...trigger(), answer: 'title: text' } as WorkflowNode;
    const ok = approval('Go?');
    const w = core.services.workflows.create({ name: 'Refusals', ...chain(t, ok) });
    expect(() => core.services.workflows.run(w.id, { from: ok.id, only: true })).toThrow('An approval runs as part of a run');
    expect(() => core.services.workflows.run(w.id, { input: 'hello' })).toThrow(/JSON object with title/);
    expect(() => core.services.workflows.run(w.id, { input: '{"Title":"x"}' })).toThrow('Title isn’t one of the fields; title is missing');
    expect(() => core.services.workflows.update(w.id, { nodes: [{ ...t, more: { colour: 'red' } } as WorkflowNode, ok] })).toThrow('Update AppuBot to use this step');
    expect(() => core.services.workflows.create({ name: 'Newer', nodes: [{ id: newId('wfn'), kind: 'unknown', x: 0, y: 0, retries: 0, onFail: 'stop', raw: { kind: 'video' } } as WorkflowNode] })).toThrow('Update AppuBot to use this step');
  });

  it('keeps folders: a new one with a workflow in it, moves, and a deleted workflow leaves its folder', () => {
    const wf = core.services.workflows;
    const a = wf.create({ name: 'Filed', nodes: [trigger()] });
    const b = wf.create({ name: 'Loose', nodes: [trigger()] });
    let f = wf.folderAction({ type: 'create', id: 'fld_test', name: ' Sales ', workflowIds: [a.id] });
    expect(f.folders.find((x) => x.id === 'fld_test')?.name).toBe('Sales');
    expect(f.placement[a.id]).toBe('fld_test');
    f = wf.folderAction({ type: 'place', workflowIds: [b.id], folderId: 'fld_test' });
    expect(f.placement[b.id]).toBe('fld_test');
    expect(() => wf.folderAction({ type: 'place', workflowIds: ['wfl_nope'], folderId: 'fld_test' })).toThrow();
    wf.delete(b.id);
    expect(wf.folders().placement[b.id]).toBeUndefined();
    f = wf.folderAction({ type: 'delete', folderId: 'fld_test' });
    expect(f.placement[a.id]).toBeUndefined();
    wf.delete(a.id);
  });

  it('saves over only the copy a save was made from, and moves its time on with every save', () => {
    const wf = core.services.workflows;
    const t0 = trigger();
    const w = wf.create({ name: 'Two windows', nodes: [t0] });
    const a = wf.update(w.id, { nodes: [t0, prompt('from one window')] }, w.updatedAt);
    expect(a.updatedAt).toBeGreaterThan(w.updatedAt);
    const b = wf.update(a.id, { name: 'Again' });
    expect(b.updatedAt).toBeGreaterThan(a.updatedAt);
    let refused: unknown;
    try { wf.update(w.id, { nodes: [t0] }, w.updatedAt); } catch (e) { refused = e; }
    expect(refused).toMatchObject({ code: 'conflict', data: { id: w.id, updatedAt: b.updatedAt } });
    expect(wf.list().find((x) => x.id === w.id)!.nodes).toHaveLength(2);
    wf.delete(w.id);
  });

  it('saves versions: the board before its first edit, an edit (at most every few minutes), before a run, and before a restore, which brings a board back', async () => {
    const wf = core.services.workflows;
    const t0 = trigger();
    const w = wf.create({ name: 'Versions', nodes: [t0] });
    expect(wf.versions(w.id)).toEqual([]);
    const p1 = prompt('first');
    wf.update(w.id, { nodes: [t0, p1] });
    expect(wf.versions(w.id).map((v) => v.kind)).toEqual(['auto', 'auto']);
    const made = wf.versions(w.id)[1]!;
    expect(made.at).toBe(w.updatedAt);
    expect(wf.version(w.id, made.id).nodes).toEqual(w.nodes);
    wf.update(w.id, { nodes: [t0, p1, prompt('second')] });
    expect(wf.versions(w.id)).toHaveLength(2);
    wf.update(w.id, { name: 'Renamed' });
    expect(wf.versions(w.id)).toHaveLength(2);
    const r = wf.run(w.id);
    await settled(r.id);
    expect(wf.versions(w.id).map((v) => v.kind)).toEqual(['run', 'auto', 'auto']);
    const r2 = wf.run(w.id);
    await settled(r2.id);
    expect(wf.versions(w.id)).toHaveLength(3);
    const first = wf.versions(w.id)[1]!;
    expect(wf.version(w.id, first.id).nodes.map((n) => n.id)).toEqual([t0.id, p1.id]);
    const back = wf.restore(w.id, first.id);
    expect(back.nodes.map((n) => n.id)).toEqual([t0.id, p1.id]);
    expect(wf.versions(w.id)[0]!.kind).toBe('restore');
    expect(wf.version(w.id, wf.versions(w.id)[0]!.id).nodes).toHaveLength(3);
    expect(() => wf.restore(w.id, 'wfv_nope')).toThrow();
    wf.delete(w.id);
  });

  it('keeps no more versions than the limit, the board before its first edit among them until newer ones take its place', () => {
    const wf = core.services.workflows;
    const t0 = trigger();
    const w = wf.create({ name: 'Many versions', nodes: [t0] });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      const edit = (n: number) => { vi.setSystemTime(Date.now() + WORKFLOW_AUTO_VERSION_MS); wf.update(w.id, { nodes: [t0, prompt(`edit ${n}`)] }); };
      edit(1);
      const made = wf.versions(w.id)[1]!;
      for (let n = 2; n < WORKFLOW_VERSIONS_KEPT; n++) edit(n);
      expect(wf.versions(w.id)).toHaveLength(WORKFLOW_VERSIONS_KEPT);
      expect(wf.versions(w.id).at(-1)).toEqual(made);
      edit(WORKFLOW_VERSIONS_KEPT);
      expect(wf.versions(w.id)).toHaveLength(WORKFLOW_VERSIONS_KEPT);
      expect(wf.versions(w.id).map((v) => v.id)).not.toContain(made.id);
    } finally {
      vi.useRealTimers();
      wf.delete(w.id);
    }
  });

  it('tries a failing step again on its own, then carries on', async () => {
    let n = 0;
    answer = (text) => { if (text.includes('Flaky') && n++ < 2) throw new Error('provider busy'); return 'fine'; };
    const w = core.services.workflows.create({ name: 'Flaky', ...chain(agent(ada.id, 'Flaky job', { retries: 2 }), notify('done: {{previous}}')) });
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
    const broken = agent(ada.id, 'Broken', { retries: 1, name: 'Fetch' });
    const w = core.services.workflows.create({ name: 'Breaks', ...chain(broken, notify('never')) });
    const r = core.services.workflows.run(w.id);
    await settled(r.id);
    expect(run(r.id)).toMatchObject({ status: 'failed' });
    expect(run(r.id).stepRuns.map((s) => s.status)).toEqual(['failed', 'skipped']);
    expect(run(r.id).stepRuns[0]!.attempts).toHaveLength(2);
    expect(notices.filter((x) => x.title === 'Breaks')).toEqual([expect.objectContaining({ level: 'error', body: 'Failed at Fetch' })]);

    const soft = core.services.workflows.create({ name: 'Soft', ...chain(agent(ada.id, 'Broken', { onFail: 'continue' }), agent(ada.id, 'Next')) });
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

  it('runs one step, or one step and what follows, reusing the newest results before it', async () => {
    answer = (text) => `Reply to: ${text.split('\n\n')[1] ?? ''}`;
    sent.length = 0;
    const a = agent(ada.id, 'Gather');
    const b = agent(ada.id, 'Write');
    const c = notify('{{previous}}');
    const w = core.services.workflows.create({ name: 'Partial', ...chain(a, b, c) });
    // nothing before it has run yet
    expect(() => core.services.workflows.run(w.id, { from: b.id })).toThrow(/before it/);
    expect(() => core.services.workflows.run(w.id, { from: a.id, only: true })).not.toThrow();
    await until(() => core.services.workflows.runs(w.id)[0]!.status === 'done');
    const one = core.services.workflows.runs(w.id)[0]!;
    expect(one.stepRuns.map((s) => s.status)).toEqual(['done', 'skipped', 'skipped']);
    sent.length = 0;
    const r = core.services.workflows.run(w.id, { from: b.id });
    await settled(r.id);
    expect(run(r.id).stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect(run(r.id).stepRuns[0]!.reused).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Its input:\n\nReply to: Gather');
  });

  it('waits for an approval, passes its input on with the note beside it, and stops when declined', async () => {
    sent.length = 0;
    const w = core.services.workflows.create({ name: 'Post', ...chain(agent(ada.id, 'Draft a post'), approval('Post this? {{previous}}'), agent(ada.id, 'Publish: {{previous}}')) });
    const r = core.services.workflows.run(w.id);
    await until(() => run(r.id).status === 'waiting');
    expect(run(r.id).stepRuns[1]).toMatchObject({ status: 'waiting', sent: 'Post this? Reply to: Draft a post' });
    expect(notices.some((n) => n.title === 'Post' && n.body === 'Post this? Reply to: Draft a post')).toBe(true);
    core.services.workflows.answer({ runId: r.id, approve: true, note: 'Shorter title' });
    await settled(r.id);
    expect(run(r.id).status).toBe('done');
    expect(run(r.id).stepRuns[1]).toMatchObject({ answer: 'approved', note: 'Shorter title', output: 'Reply to: Draft a post' });
    expect(sent.at(-1)).toContain('Publish: Reply to: Draft a post');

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

  it('carries on past a declined approval when the step says so', async () => {
    const w = core.services.workflows.create({ name: 'Optional', ...chain(approval('Extra step?', { onDecline: 'continue' }), notify('went on')) });
    const r = core.services.workflows.run(w.id);
    expect(run(r.id).status).toBe('waiting');
    core.services.workflows.answer({ runId: r.id, approve: false });
    expect(run(r.id).status).toBe('done');
    expect(run(r.id).stepRuns.map((s) => s.answer ?? s.status)).toEqual(['declined', 'done']);
  });

  it('queues a run started while another is going, and never drops it', async () => {
    const w = core.services.workflows.create({ name: 'Queue', ...chain(approval('Go?'), agent(ada.id, 'Work')) });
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
    const w = core.services.workflows.create({ name: 'Dry', ...chain(agent(ada.id, 'Find {{input}}'), approval('OK? {{previous}}'), agent('bot_gone', 'Hi'), notify('Done {{previous}}')) });
    const r = core.services.workflows.run(w.id, { input: 'flights', dryRun: true });
    expect(r).toMatchObject({ dryRun: true, status: 'failed' });
    expect(r.stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'failed', 'skipped']);
    expect(r.stepRuns[0]!.sent).toContain('Find flights');
    expect(r.stepRuns[1]!.sent).toBe('OK? Ada’s reply');
    expect(r.stepRuns[2]!.attempts[0]!.error).toMatch(/removed/);
    expect(sent).toEqual([]);
    expect(notices).toEqual([]);
    // a dry run isn't the workflow's last run
    expect(core.services.workflows.list().find((x) => x.id === w.id)?.lastRun).toBeUndefined();
  });

  it('runs from a schedule trigger while on, and not once paused', async () => {
    const t = trigger('* * * * * *');
    const w = core.services.workflows.create({ name: 'Every second', ...chain(t, notify('tick')) });
    expect(core.services.workflows.list().find((x) => x.id === w.id)?.nextRunAt).toBeTypeOf('number');
    await until(() => core.services.workflows.runs(w.id).length >= 1, 5000);
    expect(core.services.workflows.runs(w.id)[0]).toMatchObject({ trigger: 'schedule', from: { nodeId: t.id } });
    const off = core.services.workflows.update(w.id, { enabled: false });
    expect(off.nextRunAt).toBeUndefined();
    const count = core.services.workflows.runs(w.id).length;
    await new Promise((r) => setTimeout(r, 1500));
    expect(core.services.workflows.runs(w.id)).toHaveLength(count);
    expect(() => core.services.workflows.update(w.id, { nodes: [{ ...t, trigger: { type: 'schedule', cron: 'not a time' } } as WorkflowNode] , edges: [] })).toThrow();
  });

  it('refuses a run with no steps, and deletes a workflow with its runs', async () => {
    const w = core.services.workflows.create({});
    expect(w.name).toBe('New workflow');
    expect(() => core.services.workflows.run(w.id)).toThrow(/Add a step/);
    const x = core.services.workflows.create({ name: 'Gone', ...chain(approval('?')) });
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
    const w: Workflow = core.services.workflows.create({ name: 'Survives', ...chain(agent(bot.id, 'Long job', { retries: 1 }), wait(5), notify('after')) });
    await core.stop();
    // as the app left it: the bot step mid-turn on its first try
    const now = Date.now();
    const cut: WorkflowRun = {
      id: 'wfr_cut', workflowId: w.id, number: 1, trigger: 'manual', dryRun: false, status: 'running', name: w.name, nodes: w.nodes, edges: w.edges, createdAt: now, startedAt: now,
      stepRuns: [{ stepId: w.nodes[0]!.id, status: 'running', attempts: [{ startedAt: now }] }, { stepId: w.nodes[1]!.id, status: 'pending', attempts: [] }, { stepId: w.nodes[2]!.id, status: 'pending', attempts: [] }],
    };
    writeFileSync(join(data, 'workflow-runs.json'), JSON.stringify([cut]));
    // the step is tried again as the app starts: the agent knows its answer before then
    core = makeCore(root, (r) => { runtime = r; runtime.reply = (text) => (text.startsWith('(Workflow') ? 'finished' : undefined); });
    await core.start();
    await core.services.providers.refresh();
    const get = () => core.services.workflows.runs(w.id)[0]!;
    await until(() => get().stepRuns[1]!.status === 'waiting');
    expect(get().stepRuns[0]).toMatchObject({ status: 'done', output: 'finished' });
    expect(get().stepRuns[0]!.attempts[0]!.error).toBe('AppuBot restarted during this step');
    expect(get().status).toBe('waiting');
    await core.stop();
    // the wait ran out while the app was closed: it ends on the next start, passing its input on
    const saved = { ...get(), stepRuns: get().stepRuns.map((s, i) => (i === 1 ? { ...s, wakeAt: Date.now() - 1000 } : s)) };
    writeFileSync(join(data, 'workflow-runs.json'), JSON.stringify([saved]));
    core = makeCore(root, (r) => (runtime = r));
    await core.start();
    await until(() => get().status === 'done');
    expect(get().stepRuns.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect(get().stepRuns[1]!.output).toBe('finished');
    await core.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('reads a workflow saved as a list, and its runs, as a board', async () => {
    const root = mkdtempSync(join(tmpdir(), 'appubot-workflows-old-'));
    const data = join(root, 'data');
    mkdirSync(data, { recursive: true });
    const old = { id: 'wfl_old', name: 'Old', enabled: true, trigger: { kind: 'manual' }, steps: [{ id: 's1', kind: 'notify', text: 'hi', retries: 0, onFail: 'stop' }], createdAt: 1, updatedAt: 1 };
    const oldRun = { id: 'wfr_old', workflowId: 'wfl_old', number: 1, trigger: 'manual', status: 'done', name: 'Old', steps: old.steps, stepRuns: [{ stepId: 's1', status: 'done', attempts: [] }], createdAt: 1 };
    writeFileSync(join(data, 'workflows.json'), JSON.stringify([old]));
    writeFileSync(join(data, 'workflow-runs.json'), JSON.stringify([oldRun]));
    const core = makeCore(root, () => undefined);
    await core.start();
    const w = core.services.workflows.list()[0]!;
    expect(w.nodes.map((n) => n.kind)).toEqual(['trigger', 'output']);
    expect(w.edges).toHaveLength(1);
    const r = core.services.workflows.runs(w.id)[0]!;
    expect(r).toMatchObject({ trigger: 'manual', status: 'done' });
    expect(r.nodes.map((n) => n.kind)).toEqual(['output']);
    await core.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
