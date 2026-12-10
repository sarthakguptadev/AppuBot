/**
 * Dev-only: Workflows in the browser preview (`?main=workflows`): two sample workflows with a few runs, and runs that
 * go step by step on timers (a bot's reply after a moment, an approval that waits for its buttons, a wait of a few
 * seconds), so the page can be shown making and running one. `&workflows=empty` starts with none. Dry runs use the
 * same walk as the computer (chat-core `dryRunSteps`).
 */
import { WorkflowRunSchema, WorkflowSchema, newId, type Workflow, type WorkflowRun, type WorkflowStep } from '@appubot/protocol';
import { dryRunSteps, workflowStepText } from '@appubot/chat-core';
import { GatewayError } from '../lib/gateway';
import type { MockGateway } from './MockGateway';
import type { Handlers } from './mockHandlers';
import { DAY, HOUR, IDS, MIN, ago } from './mockIds';

type WorkflowHandlers = Pick<Handlers, 'workflows.list' | 'workflows.create' | 'workflows.update' | 'workflows.delete' | 'workflows.run' | 'workflows.runs' | 'workflows.stop' | 'workflows.retry' | 'workflows.answer'>;

const BOT_NAMES: Record<string, string> = { [IDS.appu]: 'Appu', [IDS.ledger]: 'Ledger' };
/** how long a bot "takes" in the preview */
const REPLY_MS = 1800;
const step = (s: Partial<WorkflowStep> & Pick<WorkflowStep, 'kind'>): WorkflowStep => ({ id: newId('wfs'), retries: 0, onFail: 'stop', ...s } as WorkflowStep);

const REPLIES: [RegExp, string][] = [
  [/invoice/i, 'Found **4 unpaid invoices** (₹1,82,400 in all):\n\n- Acme Labs, ₹64,000, 12 days late\n- Northwind, ₹48,400, 5 days late\n- Globex, ₹40,000, due today\n- Initech, ₹30,000, due Friday'],
  [/remind|draft/i, 'Drafted 4 friendly reminders, one per client, each with the invoice attached and a pay link.'],
  [/news|brief|sum/i, 'Three things worth your time today:\n\n1. The new release is out, with 2 fixes for the sync bug.\n2. Two customers asked for SSO this week.\n3. Ad spend is 8% under plan.'],
];
const replyFor = (prompt: string) => REPLIES.find(([re]) => re.test(prompt))?.[1] ?? 'Done. Everything checked out.';

function samples(): Workflow[] {
  return [
    WorkflowSchema.parse({
      id: 'wfl_invoices', name: 'Chase unpaid invoices', enabled: true, trigger: { kind: 'schedule', cron: '0 9 * * 1' },
      steps: [
        step({ kind: 'ask', botId: IDS.ledger, prompt: 'List every invoice that is unpaid or past due, with the client, amount and days late.', passPrevious: true, retries: 2 }),
        step({ kind: 'ask', botId: IDS.appu, prompt: 'Draft a short, friendly reminder email for each client.', passPrevious: true, retries: 1 }),
        step({ kind: 'approval', question: 'Send these reminders?\n\n{{previous}}', onDecline: 'stop', expireHours: 24 }),
        step({ kind: 'notify', text: 'Reminders sent.' }),
      ],
      createdAt: ago(9 * DAY), updatedAt: ago(2 * DAY),
    }),
    WorkflowSchema.parse({
      id: 'wfl_brief', name: 'Morning brief', enabled: true, trigger: { kind: 'schedule', cron: '30 8 * * 1-5' },
      steps: [
        step({ kind: 'ask', botId: IDS.appu, prompt: 'Read my inbox and the team chat since yesterday and sum up what needs me.', passPrevious: true }),
        step({ kind: 'notify', text: '{{previous}}' }),
      ],
      createdAt: ago(20 * DAY), updatedAt: ago(6 * DAY),
    }),
  ];
}

function pastRuns(w: Workflow): WorkflowRun[] {
  const out: WorkflowRun[] = [];
  const n = w.id === 'wfl_brief' ? 6 : 3;
  for (let i = n; i >= 1; i--) {
    const at = ago(i * DAY + 2 * HOUR);
    const failed = w.id === 'wfl_brief' && i === 3;
    const outputs: (string | undefined)[] = [];
    const stepRuns = w.steps.map((s, index) => {
      if (failed && index > 0) return { stepId: s.id, status: 'skipped' as const, attempts: [] };
      const sent = workflowStepText(s, { workflow: w.name, steps: w.steps.length, outputs, index, now: at });
      const output = s.kind === 'ask' ? (failed ? undefined : replyFor(s.prompt)) : undefined;
      outputs[index] = output;
      const attempts = failed ? [{ startedAt: at, endedAt: at + MIN, error: 'The bot couldn’t finish' }, { startedAt: at + 2 * MIN, endedAt: at + 3 * MIN, error: 'The bot couldn’t finish' }] : [{ startedAt: at + index * MIN, endedAt: at + (index + 1) * MIN }];
      return { stepId: s.id, status: failed ? 'failed' as const : 'done' as const, attempts, ...(sent ? { sent } : {}), ...(output ? { output } : {}), ...(s.kind === 'approval' ? { answer: 'approved' as const } : {}), ...(s.kind === 'ask' ? { threadId: IDS.main, tokens: { input: 5200, output: 640 } } : {}), startedAt: at + index * MIN, endedAt: at + (index + 1) * MIN };
    });
    const tokens = stepRuns.reduce((a, s) => ('tokens' in s && s.tokens ? { input: a.input + s.tokens.input, output: a.output + s.tokens.output } : a), { input: 0, output: 0 });
    out.push(WorkflowRunSchema.parse({ id: `${w.id}_r${n - i + 1}`, workflowId: w.id, number: n - i + 1, trigger: 'schedule', status: failed ? 'failed' : 'done', name: w.name, steps: w.steps, stepRuns, tokens, createdAt: at, startedAt: at, endedAt: at + w.steps.length * MIN, ...(failed ? { error: 'The bot couldn’t finish' } : {}) }));
  }
  return out;
}

export function createWorkflowHandlers(g: MockGateway): WorkflowHandlers {
  const mode = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('workflows') : null;
  let workflows: Workflow[] = mode === 'empty' ? [] : samples();
  let runs: WorkflowRun[] = workflows.flatMap(pastRuns);
  for (const w of workflows) { const last = runs.filter((r) => r.workflowId === w.id).at(-1); if (last) w.lastRun = { id: last.id, number: last.number, status: last.status, at: last.startedAt! }; }

  const find = (id: string): Workflow => {
    const w = workflows.find((x) => x.id === id);
    if (!w) throw new GatewayError('not_found', `No workflow "${id}"`);
    return w;
  };
  const getRun = (id: string): WorkflowRun => {
    const r = runs.find((x) => x.id === id);
    if (!r) throw new GatewayError('not_found', `No run "${id}"`);
    return r;
  };
  const putW = (w: Workflow): Workflow => { workflows = workflows.some((x) => x.id === w.id) ? workflows.map((x) => (x.id === w.id ? w : x)) : [...workflows, w]; g.emit('workflow.updated', w); return w; };
  const putR = (r: WorkflowRun): WorkflowRun => {
    runs = runs.some((x) => x.id === r.id) ? runs.map((x) => (x.id === r.id ? r : x)) : [...runs, r];
    g.emit('workflow.run', r);
    if (!r.dryRun) { const w = workflows.find((x) => x.id === r.workflowId); if (w) putW({ ...w, lastRun: { id: r.id, number: r.number, status: r.status, at: r.startedAt ?? r.createdAt } }); }
    return r;
  };
  const patchStep = (r: WorkflowRun, i: number, p: Partial<WorkflowRun['stepRuns'][number]>): WorkflowRun => putR({ ...r, stepRuns: r.stepRuns.map((s, j) => (j === i ? { ...s, ...p } : s)) });

  /** the run's next step, played out on timers */
  const advance = (id: string): void => {
    let r = getRun(id);
    if (r.status !== 'running') return;
    const i = r.stepRuns.findIndex((s) => s.status === 'pending');
    if (i < 0) { putR({ ...r, status: 'done', endedAt: Date.now() }); return; }
    const s = r.steps[i]!;
    const now = Date.now();
    const sent = workflowStepText(s, { workflow: r.name, steps: r.steps.length, input: r.input, outputs: r.stepRuns.map((x) => x.output), index: i, now });
    r = patchStep(r, i, { status: s.kind === 'approval' || s.kind === 'wait' ? 'waiting' : 'running', startedAt: now, attempts: [{ startedAt: now }], ...(sent ? { sent } : {}), ...(s.kind === 'ask' ? { threadId: IDS.main } : {}), ...(s.kind === 'wait' ? { wakeAt: now + 3000 } : {}) });
    if (s.kind === 'approval') { putR({ ...r, status: 'waiting' }); return; }
    const done = (p: Partial<WorkflowRun['stepRuns'][number]> = {}) => {
      const cur = getRun(id);
      if (cur.status !== 'running' && cur.status !== 'waiting') return;
      const at = Date.now();
      const next = patchStep({ ...cur, status: 'running' }, i, { status: 'done', endedAt: at, attempts: [{ startedAt: now, endedAt: at }], wakeAt: undefined, ...p });
      const tokens = next.stepRuns.reduce((a, x) => (x.tokens ? { input: a.input + x.tokens.input, output: a.output + x.tokens.output } : a), { input: 0, output: 0 });
      putR({ ...next, tokens });
      advance(id);
    };
    if (s.kind === 'ask') setTimeout(() => done({ output: replyFor(s.prompt), tokens: { input: 4800 + i * 900, output: 520 + i * 60 } }), REPLY_MS);
    else if (s.kind === 'wait') { putR({ ...getRun(id), status: 'waiting' }); setTimeout(() => done(), 3000); }
    else setTimeout(() => done(), 400);
  };

  return {
    'workflows.list': () => workflows,
    'workflows.create': (p) => {
      const now = Date.now();
      return putW(WorkflowSchema.parse({ name: p.name?.trim() || 'New workflow', ...(p.enabled !== undefined ? { enabled: p.enabled } : {}), ...(p.trigger ? { trigger: p.trigger } : {}), steps: p.steps ?? [], id: newId('wfl'), createdAt: now, updatedAt: now }));
    },
    'workflows.update': (p) => { const w = find(p.id); return putW(WorkflowSchema.parse({ ...w, ...p.patch, id: w.id, updatedAt: Date.now() })); },
    'workflows.delete': (p) => { find(p.id); workflows = workflows.filter((x) => x.id !== p.id); runs = runs.filter((r) => r.workflowId !== p.id); g.emit('workflow.deleted', { id: p.id }); return { ok: true }; },
    'workflows.run': (p) => {
      const w = find(p.id);
      const now = Date.now();
      const number = runs.filter((r) => r.workflowId === w.id).reduce((n, r) => Math.max(n, r.number), 0) + 1;
      if (p.dryRun) {
        const stepRuns = dryRunSteps(w.steps, { workflow: w.name, input: p.input, now, botName: (id) => BOT_NAMES[id] });
        const failed = stepRuns.some((s, i) => s.status === 'failed' && w.steps[i]!.onFail === 'stop');
        return putR(WorkflowRunSchema.parse({ id: newId('wfr'), workflowId: w.id, number, trigger: 'manual', dryRun: true, status: failed ? 'failed' : 'done', name: w.name, steps: w.steps, stepRuns, createdAt: now, startedAt: now, endedAt: now }));
      }
      const r = putR(WorkflowRunSchema.parse({ id: newId('wfr'), workflowId: w.id, number, trigger: 'manual', status: 'running', name: w.name, steps: w.steps, stepRuns: w.steps.map((s) => ({ stepId: s.id, status: 'pending', attempts: [] })), createdAt: now, startedAt: now }));
      setTimeout(() => advance(r.id), 300);
      return r;
    },
    'workflows.runs': (p) => runs.filter((r) => r.workflowId === p.id).sort((a, b) => b.number - a.number),
    'workflows.stop': (p) => {
      const r = getRun(p.runId);
      return putR({ ...r, status: 'stopped', endedAt: Date.now(), stepRuns: r.stepRuns.map((s) => (s.status === 'running' || s.status === 'waiting' ? { ...s, status: 'stopped' } : s.status === 'pending' ? { ...s, status: 'skipped' } : s)) });
    },
    'workflows.retry': (p) => {
      const r = getRun(p.runId);
      const from = r.stepRuns.findIndex((s) => s.status !== 'done');
      const next = putR({ ...r, status: 'running', error: undefined, endedAt: undefined, stepRuns: r.stepRuns.map((s, i) => (i >= from ? { ...s, status: 'pending', answer: undefined } : s)) });
      setTimeout(() => advance(next.id), 300);
      return next;
    },
    'workflows.answer': (p) => {
      const r = getRun(p.runId);
      const i = r.stepRuns.findIndex((s) => s.status === 'waiting');
      if (i < 0) throw new GatewayError('invalid_params', 'This run isn’t waiting for an answer');
      const at = Date.now();
      const answered = patchStep(r, i, { status: 'done', answer: p.approve ? 'approved' : 'declined', endedAt: at, ...(p.note ? { output: p.note } : {}) });
      if (!p.approve) return putR({ ...answered, status: 'declined', endedAt: at, stepRuns: answered.stepRuns.map((s) => (s.status === 'pending' ? { ...s, status: 'skipped' } : s)) });
      const going = putR({ ...answered, status: 'running' });
      setTimeout(() => advance(going.id), 200);
      return going;
    },
  };
}
