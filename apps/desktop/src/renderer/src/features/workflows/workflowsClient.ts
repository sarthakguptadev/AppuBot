// Workflows in the app: the boards (remembered per computer, as the Dashboard's board is) and the runs of the workflows
// opened, kept up to date by the computer's events (lib/events.ts). Runs aren't remembered across launches: they come
// fresh from the computer each time a workflow opens. Everything read (the screen cache, answers, events) goes through
// the protocol's schemas first, so a workflow saved in an older shape (a list of steps) shows as a board and one
// that can't be read is left out instead of breaking the page.
import { create } from 'zustand';
import { WORKFLOW_RUN_PAGE, WORKFLOW_STEP_RECORDS_MAX, WorkflowFoldersSchema, WorkflowRunSchema, WorkflowSchema, WorkflowVersionInfoSchema, WorkflowVersionSchema, isLiveRun, type MethodParams, type Workflow, type WorkflowFolderAction, type WorkflowFolders, type WorkflowRun, type WorkflowVersion, type WorkflowVersionInfo } from '@appubot/protocol';
import { NO_FOLDERS, applyFolderAction } from '@appubot/chat-core';
import { activeComputer, rpc } from '../../lib/gateway';
import { call } from '../../lib/actions';
import { getState } from '../../lib/store';
import { remember } from '../../lib/remembered';

export const WORKFLOWS_KEY = 'workflows';
/** the folders the workflows are sorted into, remembered per computer as the boards are */
export const FOLDERS_KEY = 'workflowFolders';

interface RunsState {
  /** the computer the runs below are from */
  computer: string;
  byWorkflow: Record<string, WorkflowRun[]>;
  /** the workflows with older runs still to load (the last page came full) */
  older: Record<string, boolean>;
}

export const useRuns = create<RunsState>(() => ({ computer: activeComputer(), byWorkflow: {}, older: {} }));

/** the saved versions of the workflows opened, newest first (fresh from the computer each time one opens) */
export const useVersions = create<{ computer: string; byWorkflow: Record<string, WorkflowVersionInfo[]> }>(() => ({ computer: activeComputer(), byWorkflow: {} }));
const versionsHere = (): Record<string, WorkflowVersionInfo[]> => {
  const s = useVersions.getState();
  if (s.computer === activeComputer()) return s.byWorkflow;
  useVersions.setState({ computer: activeComputer(), byWorkflow: {} });
  return {};
};
const asVersionInfos = (raw: unknown): WorkflowVersionInfo[] => (Array.isArray(raw) ? raw.flatMap((x) => { const r = WorkflowVersionInfoSchema.safeParse(x); return r.success ? [r.data] : []; }) : []);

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
  const { [id]: _versions, ...versions } = versionsHere();
  useVersions.setState({ byWorkflow: versions });
  const { [id]: _gone, ...rest } = runsHere();
  const { [id]: _more, ...older } = useRuns.getState().older;
  useRuns.setState({ byWorkflow: rest, older });
}
export function workflowRun(r: WorkflowRun): void { putRun(r); }
export function workflowVersions(p: { id: string; versions: unknown }): void { useVersions.setState({ byWorkflow: { ...versionsHere(), [p.id]: asVersionInfos(p.versions) } }); }
export function workflowFolders(raw: unknown): void { const f = asFolders(raw); if (f) remember(FOLDERS_KEY, f); }

export const asFolders = (x: unknown): WorkflowFolders | undefined => { const r = WorkflowFoldersSchema.safeParse(x); return r.success ? r.data : undefined; };
export const foldersNow = (): WorkflowFolders => asFolders(getState().remembered[FOLDERS_KEY]?.value) ?? NO_FOLDERS;

/* ---------------------------------------------------------- the calls */

export const loadWorkflows = (): Promise<Workflow[] | undefined> => rpc('workflows.list').then(asWorkflows, () => undefined);

/** a workflow's newest page of runs */
export async function loadVersions(id: string): Promise<void> {
  const from = activeComputer();
  const raw = await rpc('workflows.versions', { id }).catch(() => undefined);
  if (raw === undefined || from !== activeComputer()) return;
  useVersions.setState({ byWorkflow: { ...versionsHere(), [id]: asVersionInfos(raw) } });
}

/** one version with its board, to look at (undefined: it couldn't be read) */
export async function loadVersion(id: string, versionId: string): Promise<WorkflowVersion | undefined> {
  const r = WorkflowVersionSchema.safeParse(await call('workflows.version', { id, versionId }).catch(() => undefined));
  return r.success ? r.data : undefined;
}

/** the board goes back to a version (the computer saves the board as it was first) */
export async function restoreVersion(id: string, versionId: string): Promise<Workflow | undefined> {
  const w = asWorkflow(await call('workflows.restore', { id, versionId }));
  if (w) putWorkflow(w);
  return w;
}

export const loadFolders = (): Promise<WorkflowFolders | undefined> => rpc('workflows.folders').then(asFolders, () => undefined);

/**
 * A change to the folders: shown at once, then the computer's answer (or, when it says no, the folders it has: the
 * caller tells the person in one line).
 */
export async function changeFolders(a: WorkflowFolderAction): Promise<boolean> {
  const before = foldersNow();
  try { remember(FOLDERS_KEY, applyFolderAction(before, a, new Set(workflowsNow().map((w) => w.id)))); } catch { /* the computer decides */ }
  try {
    const f = asFolders(await rpc('workflows.folder', a));
    if (f) remember(FOLDERS_KEY, f);
    return true;
  } catch {
    const f = await loadFolders();
    remember(FOLDERS_KEY, f ?? before);
    return false;
  }
}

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
