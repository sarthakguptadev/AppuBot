// Workflows in the app: the boards (remembered per computer, like the Dashboard's board) and the runs of the workflows
// opened, kept up to date by the computer's events (lib/events.ts). Runs aren't remembered across launches: they come
// fresh from the computer each time a workflow opens.
import { create } from 'zustand';
import { isLiveRun, type MethodParams, type Workflow, type WorkflowRun } from '@appubot/protocol';
import { activeComputer, rpc } from '../../lib/gateway';
import { call } from '../../lib/actions';
import { getState } from '../../lib/store';
import { remember } from '../../lib/remembered';

export const WORKFLOWS_KEY = 'workflows';

interface RunsState {
  /** the computer the runs below are from */
  computer: string;
  byWorkflow: Record<string, WorkflowRun[]>;
}

export const useRuns = create<RunsState>(() => ({ computer: activeComputer(), byWorkflow: {} }));

/** the runs kept for the computer on screen (those of another are dropped first) */
function runsHere(): RunsState['byWorkflow'] {
  const s = useRuns.getState();
  if (s.computer === activeComputer()) return s.byWorkflow;
  useRuns.setState({ computer: activeComputer(), byWorkflow: {} });
  return {};
}

export const workflowsNow = (): Workflow[] => (getState().remembered[WORKFLOWS_KEY]?.value as Workflow[] | undefined) ?? [];

function putWorkflow(w: Workflow): void {
  const list = workflowsNow();
  remember(WORKFLOWS_KEY, list.some((x) => x.id === w.id) ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w]);
}

function putRun(r: WorkflowRun): void {
  const all = runsHere();
  const list = all[r.workflowId] ?? [];
  const next = (list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [r, ...list]).sort((a, b) => b.number - a.number);
  useRuns.setState({ byWorkflow: { ...all, [r.workflowId]: next } });
}

/* ---------------------------------------------------------- the events */

export function workflowUpdated(w: Workflow): void { putWorkflow(w); }
export function workflowDeleted(id: string): void {
  remember(WORKFLOWS_KEY, workflowsNow().filter((x) => x.id !== id));
  const { [id]: _gone, ...rest } = runsHere();
  useRuns.setState({ byWorkflow: rest });
}
export function workflowRun(r: WorkflowRun): void { putRun(r); }

/* ---------------------------------------------------------- the calls */

export const loadWorkflows = (): Promise<Workflow[] | undefined> => rpc('workflows.list').catch(() => undefined);

export async function loadRuns(id: string): Promise<void> {
  const from = activeComputer();
  const runs = await rpc('workflows.runs', { id }).catch(() => undefined);
  if (!runs || from !== activeComputer()) return;
  useRuns.setState({ byWorkflow: { ...runsHere(), [id]: runs } });
}

export async function createWorkflow(p: MethodParams<'workflows.create'>): Promise<Workflow | undefined> {
  const w = await call('workflows.create', p);
  if (w) putWorkflow(w);
  return w;
}

export async function saveWorkflow(id: string, patch: MethodParams<'workflows.update'>['patch']): Promise<Workflow | undefined> {
  const w = await call('workflows.update', { id, patch });
  if (w) putWorkflow(w);
  return w;
}

export async function deleteWorkflow(id: string): Promise<void> {
  if (await call('workflows.delete', { id })) workflowDeleted(id);
}

/** run it now: the whole board, from one step and what follows it, or (\`only\`) that step alone */
export async function runWorkflow(id: string, o: { from?: string; only?: boolean; dryRun?: boolean } = {}): Promise<WorkflowRun | undefined> {
  const r = await call('workflows.run', { id, ...(o.from ? { from: o.from } : {}), ...(o.only ? { only: true } : {}), ...(o.dryRun ? { dryRun: true } : {}) });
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
