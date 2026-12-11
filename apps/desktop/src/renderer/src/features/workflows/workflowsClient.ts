// Workflows in the app: the boards (remembered per computer, as the Dashboard's board is) and the runs of the workflows
// opened, kept up to date by the computer's events (lib/events.ts). Runs aren't remembered across launches: they come
// fresh from the computer each time a workflow opens. Everything read (the screen cache, answers, events) goes through
// the protocol's schemas first, so a workflow saved in an older shape (a list of steps) shows as a board and one
// that can't be read is left out instead of breaking the page.
import { create } from 'zustand';
import { WORKFLOW_RUN_PAGE, WORKFLOW_STEP_RECORDS_MAX, WorkflowRunSchema, WorkflowSchema, isLiveRun, type MethodParams, type Workflow, type WorkflowRun } from '@appubot/protocol';
import { GatewayError, activeComputer, rpc, type ComputerId } from '../../lib/gateway';
import { call as callOn } from '../../lib/actions';
import { t } from '../../lib/i18n';
import { getState } from '../../lib/store';
import { remember } from '../../lib/remembered';

export const WORKFLOWS_KEY = 'workflows';

interface RunsState {
  /** the computer the runs below are from */
  computer: string;
  byWorkflow: Record<string, WorkflowRun[]>;
  /** the workflows with older runs still to load (the last page came full) */
  older: Record<string, boolean>;
}

/** the computers whose AppuBot is too old for workflows (they don't know `workflows.list`) */
export const useWorkflowSupport = create<{ old: readonly ComputerId[] }>(() => ({ old: [] }));
function markOld(on: ComputerId, old: boolean): void {
  const list = useWorkflowSupport.getState().old;
  if (list.includes(on) !== old) useWorkflowSupport.setState({ old: old ? [...list, on] : list.filter((x) => x !== on) });
}

/** a workflow call; a failure says so in one short line */
const call: typeof callOn = (method, params, opts = {}) => callOn(method, params, { errorTitle: t('workflows.failed'), ...opts });

export const useRuns = create<RunsState>(() => ({ computer: activeComputer(), byWorkflow: {}, older: {} }));

/** the runs kept for the computer on screen (those of another are dropped first) */
function runsHere(): RunsState['byWorkflow'] {
  const s = useRuns.getState();
  if (s.computer === activeComputer()) return s.byWorkflow;
  useRuns.setState({ computer: activeComputer(), byWorkflow: {}, older: {} });
  return {};
}

/** a workflow as read, in today's shape, or undefined when it can't be read */
export const asWorkflow = (x: unknown): Workflow | undefined => { const r = WorkflowSchema.safeParse(x); return r.success ? r.data : undefined; };
export const asRun = (x: unknown): WorkflowRun | undefined => { const r = WorkflowRunSchema.safeParse(x); return r.success ? keepNewestRecords(r.data) : undefined; };

/**
 * The run with at most `max` step records (its steps' tries): past that, the oldest tries go, each step keeping its
 * newest one.
 */
export function keepNewestRecords(r: WorkflowRun, max = WORKFLOW_STEP_RECORDS_MAX): WorkflowRun {
  const all = r.stepRuns.flatMap((s, i) => s.attempts.map((a, j) => ({ i, j, at: a.startedAt, last: j === s.attempts.length - 1 })));
  if (all.length <= max) return r;
  const drop = new Set(all.filter((x) => !x.last).sort((a, b) => a.at - b.at).slice(0, all.length - max).map((x) => `${x.i}:${x.j}`));
  return { ...r, stepRuns: r.stepRuns.map((s, i) => ({ ...s, attempts: s.attempts.filter((_, j) => !drop.has(`${i}:${j}`)) })) };
}
/** the workflows that can be read from a list (the screen cache, an answer), each in today's shape */
export const asWorkflows = (raw: unknown): Workflow[] => (Array.isArray(raw) ? raw.flatMap((x) => { const w = asWorkflow(x); return w ? [w] : []; }) : []);

export const workflowsNow = (): Workflow[] => asWorkflows(getState().remembered[WORKFLOWS_KEY]?.value);

function putWorkflow(w: Workflow): void {
  const list = workflowsNow();
  remember(WORKFLOWS_KEY, list.some((x) => x.id === w.id) ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w]);
}

function putRun(raw: WorkflowRun): void {
  const r = asRun(raw);
  if (!r) return;
  const all = runsHere();
  const list = all[r.workflowId] ?? [];
  const next = (list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [r, ...list]).sort((a, b) => b.number - a.number);
  useRuns.setState({ byWorkflow: { ...all, [r.workflowId]: next } });
}

/* ---------------------------------------------------------- the events */

export function workflowUpdated(raw: Workflow): void { const w = asWorkflow(raw); if (w) putWorkflow(w); }
export function workflowDeleted(id: string): void {
  remember(WORKFLOWS_KEY, workflowsNow().filter((x) => x.id !== id));
  const { [id]: _gone, ...rest } = runsHere();
  const { [id]: _more, ...older } = useRuns.getState().older;
  useRuns.setState({ byWorkflow: rest, older });
}
export function workflowRun(r: WorkflowRun): void { putRun(r); }

/* ---------------------------------------------------------- the calls */

export function loadWorkflows(): Promise<Workflow[] | undefined> {
  const from = activeComputer();
  return rpc('workflows.list').then(
    (x) => { markOld(from, false); return asWorkflows(x); },
    (e: unknown) => { if (e instanceof GatewayError && e.code === 'unknown_method') markOld(from, true); return undefined; },
  );
}

/** a workflow's newest page of runs */
export async function loadRuns(id: string): Promise<void> {
  const from = activeComputer();
  const raw = await rpc('workflows.runs', { id, limit: WORKFLOW_RUN_PAGE }).catch(() => undefined);
  if (!raw || from !== activeComputer()) return;
  const runs = (Array.isArray(raw) ? raw : []).flatMap((x) => { const r = asRun(x); return r ? [r] : []; });
  // a run that started meanwhile (an event) stays
  const held = (runsHere()[id] ?? []).filter((r) => !runs.some((x) => x.id === r.id) && r.number > (runs[0]?.number ?? 0));
  useRuns.setState({ byWorkflow: { ...runsHere(), [id]: [...held, ...runs] }, older: { ...useRuns.getState().older, [id]: Array.isArray(raw) && raw.length >= WORKFLOW_RUN_PAGE } });
}

/** the page of runs before the oldest one held */
export async function loadOlderRuns(id: string): Promise<void> {
  const from = activeComputer();
  const held = runsHere()[id] ?? [];
  const oldest = held.reduce((n, r) => Math.min(n, r.number), Infinity);
  if (!Number.isFinite(oldest) || oldest <= 1) { useRuns.setState({ older: { ...useRuns.getState().older, [id]: false } }); return; }
  const raw = await rpc('workflows.runs', { id, limit: WORKFLOW_RUN_PAGE, before: oldest }).catch(() => undefined);
  if (!raw || from !== activeComputer()) return;
  const now = runsHere()[id] ?? [];
  const more = (Array.isArray(raw) ? raw : []).flatMap((x) => { const r = asRun(x); return r && !now.some((y) => y.id === r.id) ? [r] : []; });
  useRuns.setState({ byWorkflow: { ...runsHere(), [id]: [...now, ...more].sort((a, b) => b.number - a.number) }, older: { ...useRuns.getState().older, [id]: Array.isArray(raw) && raw.length >= WORKFLOW_RUN_PAGE } });
}

export async function createWorkflow(p: MethodParams<'workflows.create'>): Promise<Workflow | undefined> {
  const w = asWorkflow(await call('workflows.create', p));
  if (w) putWorkflow(w);
  return w;
}

export async function saveWorkflow(id: string, patch: MethodParams<'workflows.update'>['patch']): Promise<Workflow | undefined> {
  const w = asWorkflow(await call('workflows.update', { id, patch }));
  if (w) putWorkflow(w);
  return w;
}

export async function deleteWorkflow(id: string): Promise<void> {
  if (await call('workflows.delete', { id })) workflowDeleted(id);
}

/** run it now: the whole board, from one step and what follows it, or (\`only\`) that step alone */
export async function runWorkflow(id: string, o: { from?: string; only?: boolean; dryRun?: boolean } = {}): Promise<WorkflowRun | undefined> {
  const r = asRun(await call('workflows.run', { id, ...(o.from ? { from: o.from } : {}), ...(o.only ? { only: true } : {}), ...(o.dryRun ? { dryRun: true } : {}) }));
  if (r) putRun(r);
  return r;
}

export async function stopRun(runId: string): Promise<void> {
  const r = await call('workflows.stop', { runId });
  if (r) putRun(r);
}

export async function retryRun(runId: string): Promise<void> {
  const r = await call('workflows.retry', { runId });
  if (r) putRun(r);
}

export async function answerRun(runId: string, approve: boolean, note?: string, nodeId?: string): Promise<void> {
  const r = await call('workflows.answer', { runId, approve, ...(note?.trim() ? { note: note.trim() } : {}), ...(nodeId ? { nodeId } : {}) });
  if (r) putRun(r);
}

export { isLiveRun };
