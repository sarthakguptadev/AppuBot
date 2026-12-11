/**
 * Dev-only: Workflows in the browser preview (`?main=workflows`): two sample boards with a few past runs, and runs that
 * go step by step on timers (a bot's reply after a moment, an approval that waits for its buttons, a wait of a few
 * seconds; steps whose inputs are all in start together), so the board can be shown being made and run.
 * `&workflows=empty` starts with none; `&workflows=running` opens with a run going; `old`, `fail` and `slow` show a
 * computer too old for workflows, a list that can't be read and one still on its way; `newer`, a board with a step from
 * a later version (`&role=limited`: a device that may only look); `made`, Appu making one from its chat 6 s in. Dry runs use the computer's
 * own walk (chat-core `dryRunBoard`). `&workflowFolders=1` sorts the invoices board into a folder.
 */
import { WorkflowNodeSchema, WorkflowRunSchema, WorkflowSchema, newId, type Workflow, type WorkflowEdge, type WorkflowFolders, type WorkflowNode, type WorkflowVersion, type WorkflowRun, type WorkflowStepRun } from '@appubot/protocol';
import { NO_FOLDERS, applyFolderAction, prunedFolders, checkPasses, dryRunBoard, edgePasses, feedsOf, fieldTexts, fieldsOf, groupsOn, isMessageTrigger, parseCheck, runScope, upstreamOf, valuesInto, workflowNodeText, type FieldValues } from '@appubot/chat-core';
import { GatewayError } from '../lib/gateway';
import type { MockGateway } from './MockGateway';
import type { Handlers } from './mockHandlers';
import { DAY, HOUR, IDS, MIN, ago } from './mockIds';
import { mockPicture } from './mockLibrary';

type WorkflowHandlers = Pick<Handlers, 'workflows.list' | 'workflows.create' | 'workflows.update' | 'workflows.delete' | 'workflows.folders' | 'workflows.folder' | 'workflows.versions' | 'workflows.version' | 'workflows.restore' | 'workflows.run' | 'workflows.runs' | 'workflows.stop' | 'workflows.retry' | 'workflows.answer' | 'workflows.places' | 'workflows.roles'>;

const BOT_NAMES: Record<string, string> = { [IDS.appu]: 'Appu', [IDS.ledger]: 'Ledger' };
/** how long a bot "takes" in the preview */
const REPLY_MS = 2200;
const node = (n: Record<string, unknown> & { id: string; kind: WorkflowNode['kind']; x: number; y: number }): WorkflowNode => WorkflowNodeSchema.parse(n);
const edge = (from: string, to: string): WorkflowEdge => ({ id: `${from}-${to}`, from, to });

const REPLIES: [RegExp, string][] = [
  [/invoice/i, 'Found **4 unpaid invoices** (₹1,82,400 in all):\n\n- Acme Labs, ₹64,000, 12 days late\n- Northwind, ₹48,400, 5 days late\n- Globex, ₹40,000, due today\n- Initech, ₹30,000, due Friday'],
  [/friendly reply/i, 'Hi, thanks for telling us. Sign-in broke for a few people after the update, and a fix goes out today. Sorry for the trouble.'],
  [/remind|draft/i, 'Drafted 4 friendly reminders, one per client, each with the invoice attached and a pay link.'],
  [/inbox|news|brief|sum/i, 'Three things worth your time today:\n\n1. The new release is out, with 2 fixes for the sync bug.\n2. Two customers asked for SSO this week.\n3. Ad spend is 8% under plan.'],
];
const replyFor = (task: string) => REPLIES.find(([re]) => re.test(task))?.[1] ?? 'Done. Everything checked out.';
/** a step with answer fields "answers" with these */
const SAMPLE_VALUES: FieldValues = { urgency: 'high', summary: 'Sign-in fails after the update for three customers' };
const answerOf = (n: WorkflowNode): { output: string; values: FieldValues } | null => {
  const fields = fieldsOf(n);
  if (!fields.length) return null;
  const values = Object.fromEntries(fields.map((f) => [f.name, SAMPLE_VALUES[f.name] ?? (f.type === 'number' || f.type === 'integer' ? 2 : f.type === 'boolean' ? true : f.type === 'list' ? [] : f.type === 'choice' ? f.labels[0]! : '')]));
  return { output: JSON.stringify(values), values };
};
const branchOf = (r: Pick<WorkflowRun, 'nodes' | 'edges' | 'stepRuns'>, n: WorkflowNode) => {
  if (n.kind !== 'condition') return undefined;
  const check = n.check.trim() ? parseCheck(n.check) : null;
  const values = valuesInto(r.nodes, r.edges, n.id, (id) => r.stepRuns[r.nodes.findIndex((x) => x.id === id)]?.values as FieldValues | undefined);
  return !check || checkPasses(check, values) ? 'yes' as const : 'no' as const;
};
/** a step's inputs that carry a result on (a condition's, its way) */
const textsOf = (r: Pick<WorkflowRun, 'nodes' | 'edges' | 'stepRuns'>, id: string) => fieldTexts(r.nodes, r.edges, id, (from) => r.stepRuns[r.nodes.findIndex((x) => x.id === from)]?.values as FieldValues | undefined, false);
const passingInto = (r: Pick<WorkflowRun, 'nodes' | 'edges' | 'stepRuns'>, id: string) => r.edges.filter((e) => e.to === id && edgePasses(e, r.nodes.find((n) => n.id === e.from), r.stepRuns[r.nodes.findIndex((n) => n.id === e.from)]));

function samples(): Workflow[] {
  return [
    WorkflowSchema.parse({
      id: 'wfl_invoices', name: 'Chase unpaid invoices', enabled: true,
      nodes: [
        node({ id: 'n_tr', kind: 'trigger', x: 0, y: 64, trigger: { type: 'schedule', cron: '0 9 * * 1' } }),
        node({ id: 'n_sheet', kind: 'asset', name: 'Invoices sheet', x: 0, y: -312, file: mockPicture('sheet', 'numbers-invoices.png') }),
        node({ id: 'n_tone', kind: 'prompt', name: 'House style', x: 0, y: 440, text: 'Keep it warm and short. Sign off as the accounts team.' }),
        node({ id: 'n_find', kind: 'agent', name: 'Find unpaid', x: 448, y: 0, botId: IDS.ledger, task: 'List every invoice that is unpaid or past due, with the client, amount and days late.', retries: 2 }),
        node({ id: 'n_draft', kind: 'agent', name: 'Draft reminders', x: 936, y: 96, botId: IDS.appu, task: 'Draft a short reminder email for each client in {{previous}}', retries: 1 }),
        node({ id: 'n_ok', kind: 'approval', x: 1424, y: 96, question: 'Send these reminders?', expireHours: 24 }),
        node({ id: 'n_out', kind: 'output', x: 1872, y: 96, title: 'Reminders sent' }),
      ],
      edges: [edge('n_tr', 'n_find'), edge('n_sheet', 'n_find'), edge('n_find', 'n_draft'), edge('n_tone', 'n_draft'), edge('n_draft', 'n_ok'), edge('n_ok', 'n_out')],
      groups: [{ id: 'g_send', name: 'Send reminders', ids: ['n_ok', 'n_out'] }],
      createdAt: ago(30 * DAY), updatedAt: ago(2 * DAY),
    }),
    WorkflowSchema.parse({
      id: 'wfl_triage', name: 'Sort support requests', enabled: true,
      nodes: [
        node({ id: 't_tr', kind: 'trigger', x: 0, y: 96, trigger: { type: 'slack', via: 'sl_appu', conv: 'C0SUPPORT' } }),
        node({ id: 't_sort', kind: 'agent', name: 'Sort the request', x: 448, y: 32, botId: IDS.appu, task: 'Sort this support request by how urgent it is: {{input}}', answer: 'urgency: high | normal | low\nsummary: text' }),
        node({ id: 't_if', kind: 'condition', name: 'Urgent?', x: 936, y: 64, check: 'urgency = high' }),
        node({ id: 't_ping', kind: 'output', name: 'Tell me now', x: 1424, y: -24, title: 'Urgent request', message: 'Urgent: {{summary}}' }),
        node({ id: 't_draft', kind: 'llm', name: 'Draft a reply', x: 1424, y: 336, prompt: 'Draft a short, friendly reply about: {{summary}}', system: 'Warm and plain. Three sentences at most.' }),
        node({ id: 't_reply', kind: 'output', name: 'Answer in Slack', x: 1912, y: 336, target: 'slack', action: 'reply' }),
      ],
      edges: [edge('t_tr', 't_sort'), edge('t_sort', 't_if'), { ...edge('t_if', 't_ping'), branch: 'yes' }, { ...edge('t_if', 't_draft'), branch: 'no' }, edge('t_draft', 't_reply')],
      createdAt: ago(9 * DAY), updatedAt: ago(DAY),
    }),
    WorkflowSchema.parse({
      id: 'wfl_brief', name: 'Morning brief', enabled: false,
      nodes: [
        node({ id: 'b_tr', kind: 'trigger', x: 0, y: 48, trigger: { type: 'schedule', cron: '0 8 * * *' } }),
        node({ id: 'b_sum', kind: 'agent', x: 448, y: 0, botId: IDS.appu, task: 'Gather yesterday’s news on AI and startups. List the five that matter most, one line each with its link.' }),
        node({ id: 'b_out', kind: 'output', x: 952, y: 48, title: 'Morning brief' }),
      ],
      edges: [edge('b_tr', 'b_sum'), edge('b_sum', 'b_out')],
      createdAt: ago(20 * DAY), updatedAt: ago(6 * DAY),
    }),
  ];
}

const stepName = (n: WorkflowNode) => n.name?.trim() || n.kind;
const previousOf = (r: Pick<WorkflowRun, 'nodes' | 'edges' | 'stepRuns'>, id: string) =>
  feedsOf(r.edges, id).map((f) => r.stepRuns[r.nodes.findIndex((n) => n.id === f)]?.output).filter((x): x is string => !!x).join('\n\n') || undefined;

/** a finished run of the whole board at `at`; `failAt` fails that step and skips what comes after */
function pastRun(w: Workflow, number: number, at: number, failAt?: string): WorkflowRun {
  const heard = w.nodes.some((n) => n.kind === 'trigger' && isMessageTrigger(n.trigger));
  const said = heard ? { trigger: 'message' as const, input: 'Hi, sign-in fails since the update. Three of us are stuck.', origin: { service: 'slack' as const, via: 'sl_appu', conv: 'C0SUPPORT', replyTo: '1765440000.0001', who: 'Maya' } } : { trigger: 'schedule' as const };
  const out: WorkflowRun = { id: `${w.id}_r${number}`, workflowId: w.id, number, ...said, dryRun: false, status: failAt ? 'failed' : 'done', name: w.name, nodes: w.nodes, edges: w.edges, stepRuns: w.nodes.map((n) => ({ stepId: n.id, status: 'pending', attempts: [] })), createdAt: at, startedAt: at };
  let t = at;
  const order = [...w.nodes].sort((a, b) => a.x - b.x);
  for (const n of order) {
    const i = w.nodes.indexOf(n);
    const feeds = feedsOf(w.edges, n.id);
    if (feeds.length && !passingInto(out, n.id).length) { out.stepRuns[i] = { stepId: n.id, status: 'skipped', attempts: [] }; continue; }
    const previous = previousOf(out, n.id);
    const sent = workflowNodeText(n, { workflow: w.name, step: stepName(n), input: out.input, previous, values: textsOf(out, n.id), now: t });
    const took = n.kind === 'agent' || n.kind === 'llm' ? 2 * MIN : 0;
    if (n.id === failAt) {
      const busy = 'The provider is busy. Wait a few minutes, then run the step again.';
      out.stepRuns[i] = { stepId: n.id, status: 'failed', attempts: [{ startedAt: t, endedAt: t + MIN, error: busy }, { startedAt: t + 2 * MIN, endedAt: t + 3 * MIN, error: busy }], ...(sent ? { sent } : {}), threadId: IDS.main, startedAt: t, endedAt: t + 3 * MIN };
      out.error = busy;
      t += 3 * MIN;
      continue;
    }
    const answer = answerOf(n);
    const branch = branchOf(out, n);
    const output = answer ? answer.output : n.kind === 'agent' ? replyFor(n.task) : n.kind === 'llm' ? replyFor(n.prompt) : n.kind === 'prompt' || n.kind === 'trigger' ? sent : n.kind === 'output' ? undefined : previous;
    out.stepRuns[i] = { stepId: n.id, status: 'done', attempts: [{ startedAt: t, endedAt: t + took }], ...(sent !== undefined ? { sent } : {}), ...(output !== undefined ? { output } : {}), ...(answer ? { values: answer.values } : {}), ...(branch ? { branch } : {}), ...(n.kind === 'approval' ? { answer: 'approved' as const } : {}), ...(n.kind === 'agent' ? { threadId: IDS.main, tokens: { input: 5200, output: 640 } } : {}), startedAt: t, endedAt: t + took };
    t += took;
  }
  return WorkflowRunSchema.parse({ ...out, endedAt: t });
}

function pastRuns(w: Workflow): WorkflowRun[] {
  const n = w.id === 'wfl_brief' ? 1 : 3;
  const out: WorkflowRun[] = [];
  for (let i = 1; i <= n; i++) out.push(pastRun(w, i, ago((n - i + 1) * DAY + 2 * HOUR), w.id === 'wfl_invoices' && i === 2 ? 'n_draft' : undefined));
  return out;
}

export function createWorkflowHandlers(g: MockGateway): WorkflowHandlers {
  const mode = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('workflows') : null;
  let workflows: Workflow[] = mode === 'empty' ? [] : samples();
  const sorted = typeof location !== 'undefined' && new URLSearchParams(location.search).get('workflowFolders') === '1' && mode !== 'empty';
  // saved versions: the invoices board as it was before its approval step, and before its last run
  let versions: WorkflowVersion[] = workflows.flatMap((w) => (w.id !== 'wfl_invoices' ? [] : [
    { id: 'wfv_1', workflowId: w.id, kind: 'auto' as const, at: ago(3 * DAY), nodes: w.nodes.filter((n) => n.kind !== 'approval'), edges: w.edges.filter((e) => e.from !== 'n_ok' && e.to !== 'n_ok'), groups: [], annotations: [], strokes: [] },
    { id: 'wfv_2', workflowId: w.id, kind: 'run' as const, at: ago(2 * DAY + 3 * HOUR), nodes: w.nodes, edges: w.edges, groups: w.groups, annotations: w.annotations, strokes: w.strokes },
  ]));
  const versionInfos = (id: string) => versions.filter((v) => v.workflowId === id).sort((a, b) => b.at - a.at).map(({ id: vid, workflowId, kind, at }) => ({ id: vid, workflowId, kind, at }));
  const addVersion = (w: Workflow, kind: WorkflowVersion['kind']) => {
    versions = [...versions, { id: newId('wfv'), workflowId: w.id, kind, at: Date.now(), nodes: w.nodes, edges: w.edges, groups: w.groups, annotations: w.annotations, strokes: w.strokes }];
    g.emit('workflow.versions', { id: w.id, versions: versionInfos(w.id) });
  };
  let folders: WorkflowFolders = sorted ? { folders: [{ id: 'fld_money', name: 'Finance' }], placement: { wfl_invoices: 'fld_money' } } : NO_FOLDERS;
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
  const patchStep = (id: string, i: number, p: Partial<WorkflowStepRun>): WorkflowRun => { const r = getRun(id); return putR({ ...r, stepRuns: r.stepRuns.map((s, j) => (j === i ? { ...s, ...p } : s)) }); };
  const settled = (s: WorkflowStepRun) => s.status !== 'pending' && s.status !== 'running' && s.status !== 'waiting';

  /** start every step whose inputs are all in; end the run when nothing is left */
  const advance = (id: string): void => {
    const r = getRun(id);
    if (r.status !== 'running' && r.status !== 'waiting') return;
    const ready = r.nodes.map((n, i) => ({ n, i })).filter(({ n, i }) => r.stepRuns[i]!.status === 'pending' && feedsOf(r.edges, n.id).every((f) => settled(r.stepRuns[r.nodes.findIndex((x) => x.id === f)]!)));
    if (!ready.length) {
      if (r.stepRuns.some((s) => !settled(s))) return;
      const failed = r.stepRuns.some((s, i) => s.status === 'failed' && r.nodes[i]!.onFail === 'stop');
      putR({ ...r, status: failed ? 'failed' : 'done', endedAt: Date.now() });
      return;
    }
    for (const { n, i } of ready) {
      const cur = getRun(id);
      const feeds = feedsOf(cur.edges, n.id);
      if (feeds.length && !passingInto(cur, n.id).length) { patchStep(id, i, { status: 'skipped' }); continue; }
      const now = Date.now();
      const sent = workflowNodeText(n, { workflow: cur.name, step: stepName(n), input: cur.input, previous: previousOf(cur, n.id), values: textsOf(cur, n.id), now });
      const waits = n.kind === 'approval' || n.kind === 'wait';
      patchStep(id, i, { status: waits ? 'waiting' : 'running', startedAt: now, attempts: [{ startedAt: now }], ...(sent ? { sent } : {}), ...(n.kind === 'agent' ? { threadId: IDS.main } : {}), ...(n.kind === 'wait' ? { wakeAt: now + 3000 } : {}) });
      if (n.kind === 'approval') { putR({ ...getRun(id), status: 'waiting' }); continue; }
      const done = (p: Partial<WorkflowStepRun> = {}) => {
        const c = getRun(id);
        if (c.stepRuns[i]!.status !== 'running' && c.stepRuns[i]!.status !== 'waiting') return;
        const at = Date.now();
        const output = n.kind === 'prompt' || n.kind === 'trigger' ? sent : n.kind === 'wait' ? previousOf(c, n.id) : undefined;
        const after = patchStep(id, i, { status: 'done', endedAt: at, attempts: [{ startedAt: c.stepRuns[i]!.startedAt ?? at, endedAt: at }], ...(output ? { output } : {}), ...p });
        if (after.status === 'waiting' && !after.stepRuns.some((s, j) => s.status === 'waiting' && after.nodes[j]!.kind === 'approval')) putR({ ...after, status: 'running' });
        advance(id);
      };
      if (n.kind === 'agent' || n.kind === 'llm') setTimeout(() => { const a = answerOf(n); done({ output: a?.output ?? replyFor(n.kind === 'agent' ? n.task : n.prompt), ...(a ? { values: a.values } : {}), tokens: { input: 4800 + i * 900, output: 520 + i * 60 } }); }, REPLY_MS + i * 300);
      else if (n.kind === 'condition') setTimeout(() => done({ branch: branchOf(getRun(id), n), output: previousOf(getRun(id), n.id) }), 700);
      else if (n.kind === 'wait') setTimeout(() => done(), 3000);
      else setTimeout(() => done(), 500);
    }
  };

  const start = (w: Workflow, p: { from?: string; only?: boolean; input?: string }): WorkflowRun => {
    const now = Date.now();
    const number = runs.filter((r) => r.workflowId === w.id).reduce((n, r) => Math.max(n, r.number), 0) + 1;
    const scope = runScope(w.nodes, w.edges, p.from, p.only);
    const last = runs.filter((r) => r.workflowId === w.id && !r.dryRun).sort((a, b) => b.number - a.number)[0];
    const before = p.from ? upstreamOf(w.edges, p.from) : new Set<string>();
    const stepRuns: WorkflowStepRun[] = w.nodes.map((n) => {
      if (scope.has(n.id)) return { stepId: n.id, status: 'pending', attempts: [] };
      const had = last?.stepRuns.find((s) => s.stepId === n.id && s.status === 'done');
      return before.has(n.id) && had ? { ...had, reused: true } : { stepId: n.id, status: 'skipped', attempts: [] };
    });
    const r = putR(WorkflowRunSchema.parse({ id: newId('wfr'), workflowId: w.id, number, trigger: 'manual', ...(p.from ? { from: { nodeId: p.from, ...(p.only ? { only: true } : {}) } } : {}), ...(p.input ? { input: p.input } : {}), status: 'running', name: w.name, nodes: w.nodes, edges: w.edges, stepRuns, createdAt: now, startedAt: now }));
    setTimeout(() => advance(r.id), 300);
    return r;
  };
  if (mode === 'running' && workflows[0]) start(workflows[0], {});
  // Appu makes a workflow from its chat a few seconds in (shown to whoever sent Appu a message here meanwhile)
  if (mode === 'made') {
    setTimeout(() => {
      const now = Date.now();
      putW(WorkflowSchema.parse({ ...samples()[1], id: newId('wfl'), name: 'Weekly sales digest', enabled: false, madeBy: IDS.appu, createdAt: now, updatedAt: now }));
    }, 6000);
  }

  return {
    'workflows.list': () => {
      if (mode === 'old') throw new GatewayError('unknown_method', 'Unknown method workflows.list');
      if (mode === 'fail') throw new GatewayError('internal', 'The workflows file could not be read');
      if (mode === 'slow') return new Promise<Workflow[]>(() => {});
      // a step of a kind from a later version, on the first board
      if (mode === 'newer') return workflows.map((w, i) => (i ? w : { ...w, nodes: [...w.nodes, { id: 'n_later', kind: 'sketch', x: 1424, y: 440 }], edges: [...w.edges, edge('n_draft', 'n_later')] })) as Workflow[];
      return workflows;
    },
    'workflows.create': (p) => {
      const now = Date.now();
      return putW(WorkflowSchema.parse({ name: p.name?.trim() || 'Untitled workflow', ...(p.enabled !== undefined ? { enabled: p.enabled } : {}), nodes: p.nodes ?? [], edges: p.edges ?? [], groups: groupsOn(p.nodes ?? [], p.groups ?? []), annotations: p.annotations, strokes: p.strokes, id: newId('wfl'), createdAt: now, updatedAt: now }));
    },
    'workflows.update': (p) => { const w = find(p.id); const nodes = p.patch.nodes ?? w.nodes; return putW(WorkflowSchema.parse({ ...w, ...p.patch, groups: groupsOn(nodes, p.patch.groups ?? w.groups), id: w.id, updatedAt: Date.now() })); },
    'workflows.delete': (p) => { find(p.id); workflows = workflows.filter((x) => x.id !== p.id); runs = runs.filter((r) => r.workflowId !== p.id); g.emit('workflow.deleted', { id: p.id }); folders = prunedFolders(folders, new Set(workflows.map((x) => x.id))); g.emit('workflow.folders', folders); return { ok: true }; },
    'workflows.versions': (p) => { find(p.id); return versionInfos(p.id); },
    'workflows.version': (p) => { const v = versions.find((x) => x.workflowId === p.id && x.id === p.versionId); if (!v) throw new GatewayError('not_found', 'No such version'); return v; },
    'workflows.restore': (p) => {
      const w = find(p.id);
      const v = versions.find((x) => x.workflowId === p.id && x.id === p.versionId);
      if (!v) throw new GatewayError('not_found', 'No such version');
      addVersion(w, 'restore');
      return putW(WorkflowSchema.parse({ ...w, nodes: v.nodes, edges: v.edges, groups: v.groups, annotations: v.annotations, strokes: v.strokes, updatedAt: Date.now() }));
    },
    'workflows.folders': () => folders,
    'workflows.folder': (p) => {
      try { folders = applyFolderAction(folders, p, new Set(workflows.map((x) => x.id))); } catch (e) { throw new GatewayError('invalid_params', String(e)); }
      g.emit('workflow.folders', folders);
      return folders;
    },
    'workflows.run': (p) => {
      const w = find(p.id);
      if (!p.dryRun) return start(w, p);
      const now = Date.now();
      const number = runs.filter((r) => r.workflowId === w.id).reduce((n, r) => Math.max(n, r.number), 0) + 1;
      const stepRuns = dryRunBoard(w.nodes, w.edges, { workflow: w.name, input: p.input, now, botName: (id) => BOT_NAMES[id], scope: runScope(w.nodes, w.edges, p.from, p.only) });
      const failed = stepRuns.some((s, i) => s.status === 'failed' && w.nodes[i]!.onFail === 'stop');
      return putR(WorkflowRunSchema.parse({ id: newId('wfr'), workflowId: w.id, number, trigger: 'manual', dryRun: true, status: failed ? 'failed' : 'done', name: w.name, nodes: w.nodes, edges: w.edges, stepRuns, createdAt: now, startedAt: now, endedAt: now }));
    },
    'workflows.runs': (p) => runs.filter((r) => r.workflowId === p.id && (p.before === undefined || r.number < p.before)).sort((a, b) => b.number - a.number).slice(0, p.limit ?? 50),
    'workflows.stop': (p) => {
      const r = getRun(p.runId);
      return putR({ ...r, status: 'stopped', endedAt: Date.now(), stepRuns: r.stepRuns.map((s) => (s.status === 'running' || s.status === 'waiting' ? { ...s, status: 'stopped' } : s.status === 'pending' ? { ...s, status: 'skipped' } : s)) });
    },
    'workflows.retry': (p) => {
      const r = getRun(p.runId);
      const next = putR({ ...r, status: 'running', error: undefined, endedAt: undefined, stepRuns: r.stepRuns.map((s) => (s.status === 'failed' || s.status === 'stopped' || (s.status === 'skipped' && !s.reused) ? { stepId: s.stepId, status: 'pending', attempts: s.attempts } : s)) });
      setTimeout(() => advance(next.id), 300);
      return next;
    },
    'workflows.places': () => [
      { service: 'slack', via: 'sl_appu', conv: 'C0SUPPORT', name: '#support', at: ago(HOUR) },
      { service: 'telegram', via: 'telegram', conv: '5521', name: 'Sarthak', at: ago(2 * HOUR) },
      { service: 'slack', via: 'sl_appu', conv: 'C0TEAM', name: '#team', at: ago(DAY) },
    ],
    'workflows.roles': () => [
      { id: 'r_ops', name: 'Ops' },
      { id: 'r_finance', name: 'Finance' },
      { id: 'r_mods', name: 'Moderators' },
    ],
    'workflows.answer': (p) => {
      const r = getRun(p.runId);
      const i = p.nodeId ? r.nodes.findIndex((n) => n.id === p.nodeId) : r.stepRuns.findIndex((s) => s.status === 'waiting');
      if (i < 0 || r.stepRuns[i]!.status !== 'waiting' || r.nodes[i]!.kind !== 'approval') throw new GatewayError('invalid_params', 'This step isn’t waiting for an answer');
      const at = Date.now();
      const n = r.nodes[i] as Extract<WorkflowNode, { kind: 'approval' }>;
      const answered = patchStep(r.id, i, { status: p.approve || n.onDecline === 'continue' ? 'done' : 'failed', answer: p.approve ? 'approved' : 'declined', endedAt: at, output: previousOf(r, n.id), ...(p.note ? { note: p.note } : {}) });
      if (!p.approve && n.onDecline === 'stop') return putR({ ...answered, status: 'declined', endedAt: at, stepRuns: answered.stepRuns.map((s) => (s.status === 'pending' || s.status === 'running' || s.status === 'waiting' ? { ...s, status: 'skipped' } : s)) });
      const going = putR({ ...answered, status: answered.stepRuns.some((s, j) => s.status === 'waiting' && answered.nodes[j]!.kind === 'approval') ? 'waiting' : 'running' });
      setTimeout(() => advance(going.id), 200);
      return going;
    },
  };
}
