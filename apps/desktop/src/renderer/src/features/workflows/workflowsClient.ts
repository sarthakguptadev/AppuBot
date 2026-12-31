// Workflows in the app: the boards (remembered per computer, as the Dashboard's board is) and the runs of the workflows
// opened, kept up to date by the computer's events (lib/events.ts). Runs aren't remembered across launches: they come
// fresh from the computer each time a workflow opens. Everything read (the screen cache, answers, events) goes through
// the protocol's schemas first, so a workflow saved in an older shape (a list of steps) shows as a board and one
// that can't be read is left out instead of breaking the page.
import { create } from 'zustand';
import { WORKFLOW_RUN_PAGE, WORKFLOW_STEP_RECORDS_MAX, WorkflowFoldersSchema, WorkflowNodeSchema, WorkflowRunSchema, WorkflowSchema, WorkflowVersionInfoSchema, WorkflowVersionSchema, isLiveRun, type MethodParams, type Workflow, type WorkflowFolderAction, type WorkflowFolders, type WorkflowRun, type WorkflowVersion, type WorkflowVersionInfo } from '@appubot/protocol';
import { NO_FOLDERS, TRANSIENT_CODES, applyFolderAction } from '@appubot/chat-core';
import { GatewayError, activeComputer, rpc, type ComputerId } from '../../lib/gateway';
import { call as callOn, connectionDropped, toastCallError } from '../../lib/actions';
import { t } from '../../lib/i18n';
import { getState, pushToast } from '../../lib/store';
import { remember } from '../../lib/remembered';
import { featureUsed } from '../../lib/analytics';
import type { BoardDoc } from './boardOps';
import type { BoardSaved } from './boardSync';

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

/** the computers whose AppuBot is too old for workflows (they don't know `workflows.list`) */
export const useWorkflowSupport = create<{ old: readonly ComputerId[] }>(() => ({ old: [] }));
function markOld(on: ComputerId, old: boolean): void {
  const list = useWorkflowSupport.getState().old;
  if (list.includes(on) !== old) useWorkflowSupport.setState({ old: old ? [...list, on] : list.filter((x) => x !== on) });
}

/** a workflow call; a failure says so in one short line */
const call: typeof callOn = (method, params, opts = {}) => callOn(method, params, { errorTitle: t('workflows.failed'), ...opts });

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

/** workflows read without the steps this version can't place at all: shown to look at, never saved over */
const fromNewer = new WeakSet<Workflow>();
/** the workflow has steps from a later version of AppuBot (kept as they came, or left off): its board is only to look at */
export const needsNewerApp = (w: Workflow): boolean => fromNewer.has(w) || w.nodes.some((n) => n.kind === 'unknown');

/** a workflow as read, in today's shape (without steps from a later version), or undefined when it can't be read */
export const asWorkflow = (x: unknown): Workflow | undefined => {
  const r = WorkflowSchema.safeParse(x);
  return r.success ? r.data : withoutNewerSteps(x);
};

/** a workflow whose only trouble is steps this version can't read: the rest of it, marked as from a later version */
function withoutNewerSteps(x: unknown): Workflow | undefined {
  const raw = x && typeof x === 'object' ? (x as { nodes?: unknown; edges?: unknown; groups?: unknown }) : undefined;
  if (!raw || !Array.isArray(raw.nodes)) return undefined;
  const ids = new Set<unknown>(raw.nodes.flatMap((n) => { const r = WorkflowNodeSchema.safeParse(n); return r.success ? [r.data.id] : []; }));
  if (ids.size === raw.nodes.length) return undefined;
  const on = (e: unknown) => !!e && typeof e === 'object' && ids.has((e as { from?: unknown }).from) && ids.has((e as { to?: unknown }).to);
  const groups = (Array.isArray(raw.groups) ? raw.groups : []).flatMap((g) => {
    const kept = g && typeof g === 'object' && Array.isArray((g as { ids?: unknown }).ids) ? (g as { ids: unknown[] }).ids.filter((id) => ids.has(id)) : [];
    return kept.length ? [{ ...(g as object), ids: kept }] : [];
  });
  const r = WorkflowSchema.safeParse({ ...raw, nodes: raw.nodes.filter((n) => ids.has((n as { id?: unknown })?.id)), edges: (Array.isArray(raw.edges) ? raw.edges : []).filter(on), groups });
  if (!r.success) return undefined;
  fromNewer.add(r.data);
  return r.data;
}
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

/** the list as kept, each as it came (one from a later version keeps the steps this one can't read) */
const keptList = (): unknown[] => { const v = getState().remembered[WORKFLOWS_KEY]?.value; return Array.isArray(v) ? v : []; };
const idOf = (x: unknown): unknown => (x && typeof x === 'object' ? (x as { id?: unknown }).id : undefined);

const updatedOf = (x: unknown): number => { const v = x && typeof x === 'object' ? (x as { updatedAt?: unknown }).updatedAt : undefined; return typeof v === 'number' ? v : 0; };

/** the workflows deleted in this window, each as last heard of: out of the list from the press on, whatever still comes
 * about them (deletedWorkflows.ts) */
const takenOut = new Map<string, unknown>();
/** the ones only paused while Undo was offered: shown as they were until they are on again */
const stillOn = new Set<string>();
/** nothing asked for before a delete comes later than this after it */
const LATE_MS = 60_000;
const asKept = (id: string, raw: unknown): unknown => (stillOn.has(id) && raw && typeof raw === 'object' ? { ...raw, enabled: true } : raw);

/** Workflow `id` leaves the list; `on`: it is only paused for as long as it is out. */
export function takeOut(id: string, on = false): void {
  takenOut.set(id, keptList().find((x) => idOf(x) === id));
  if (on) stillOn.add(id);
  if (Array.isArray(getState().remembered[WORKFLOWS_KEY]?.value)) remember(WORKFLOWS_KEY, keptList().filter((x) => idOf(x) !== id));
}
/** Workflow `id` is back in the list as it was; `on`: once it is on again. */
export function putBack(id: string, on?: Promise<unknown>): void {
  const raw = takenOut.get(id);
  takenOut.delete(id);
  if (raw !== undefined) remember(WORKFLOWS_KEY, [...keptList().filter((x) => idOf(x) !== id), asKept(id, raw)]);
  if (on) void on.finally(() => stillOn.delete(id)); else stillOn.delete(id);
}
/** for tests */
export function forgetTakenOut(): void { takenOut.clear(); stillOn.clear(); }
const goneFns = new Set<(id: string) => void>();
/** `fn` hears of each workflow the computer says is deleted */
export function onWorkflowGone(fn: (id: string) => void): void { goneFns.add(fn); }

/** keep `w` (as it came: `raw`) in the list, unless the list has a newer copy (answers and events can cross) */
function putWorkflow(w: Workflow, came: unknown = w): void {
  const raw = asKept(w.id, came);
  if (takenOut.has(w.id)) {
    if (updatedOf(takenOut.get(w.id)) <= w.updatedAt) takenOut.set(w.id, raw);
    return;
  }
  const list = keptList();
  const had = list.find((x) => idOf(x) === w.id);
  if (had !== undefined && updatedOf(had) > w.updatedAt) return;
  remember(WORKFLOWS_KEY, had !== undefined ? list.map((x) => (idOf(x) === w.id ? raw : x)) : [...list, raw]);
}
/** the computer's copy of a workflow, put in the list (a board's saves, boardSync.ts) */
export const keepWorkflow = (w: Workflow): void => putWorkflow(w);

function putRun(raw: WorkflowRun): void {
  const r = asRun(raw);
  if (!r) return;
  const all = runsHere();
  const list = all[r.workflowId] ?? [];
  const next = (list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [r, ...list]).sort((a, b) => b.number - a.number);
  useRuns.setState({ byWorkflow: { ...all, [r.workflowId]: next } });
}

/* ---------------------------------------------------------- the events */

export function workflowUpdated(raw: Workflow): void {
  const w = asWorkflow(raw);
  if (!w) return;
  putWorkflow(w, raw);
}
export function workflowDeleted(id: string): void {
  // a list asked for before the delete can still come with it
  takenOut.set(id, undefined);
  setTimeout(() => { if (takenOut.get(id) === undefined) takenOut.delete(id); }, LATE_MS);
  stillOn.delete(id);
  remember(WORKFLOWS_KEY, keptList().filter((x) => idOf(x) !== id));
  const { [id]: _versions, ...versions } = versionsHere();
  useVersions.setState({ byWorkflow: versions });
  const { [id]: _gone, ...rest } = runsHere();
  const { [id]: _more, ...older } = useRuns.getState().older;
  useRuns.setState({ byWorkflow: rest, older });
  for (const fn of goneFns) fn(id);
}
export function workflowRun(r: WorkflowRun): void { putRun(r); }
export function workflowVersions(p: { id: string; versions: unknown }): void { useVersions.setState({ byWorkflow: { ...versionsHere(), [p.id]: asVersionInfos(p.versions) } }); }
export function workflowFolders(raw: unknown): void { const f = asFolders(raw); if (f) remember(FOLDERS_KEY, f); }

export const asFolders = (x: unknown): WorkflowFolders | undefined => { const r = WorkflowFoldersSchema.safeParse(x); return r.success ? r.data : undefined; };
export const foldersNow = (): WorkflowFolders => asFolders(getState().remembered[FOLDERS_KEY]?.value) ?? NO_FOLDERS;

/* ---------------------------------------------------------- the calls */

/** a list as it came, without what was deleted here (its newer copy kept, to put back) */
const withoutTakenOut = (list: unknown[]): unknown[] => list.flatMap((x) => {
  const id = idOf(x);
  if (typeof id !== 'string') return [x];
  const raw = asKept(id, x);
  if (!takenOut.has(id)) return [raw];
  if (takenOut.get(id) !== undefined && updatedOf(takenOut.get(id)) <= updatedOf(x)) takenOut.set(id, raw);
  return [];
});

/** the computer's workflows, as they came (read with `asWorkflows`: one from a later version keeps what this can't read) */
export function loadWorkflows(): Promise<unknown[] | undefined> {
  const from = activeComputer();
  return rpc('workflows.list').then(
    (x) => { markOld(from, false); return Array.isArray(x) ? withoutTakenOut(x) : []; },
    (e: unknown) => { if (e instanceof GatewayError && e.code === 'unknown_method') markOld(from, true); return undefined; },
  );
}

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
  const raw = await call('workflows.create', p);
  const w = asWorkflow(raw);
  if (w) putWorkflow(w, raw);
  if (w) featureUsed('workflows');
  return w;
}

export async function saveWorkflow(id: string, patch: MethodParams<'workflows.update'>['patch']): Promise<Workflow | undefined> {
  const raw = await call('workflows.update', { id, patch });
  const w = asWorkflow(raw);
  if (w) putWorkflow(w, raw);
  return w;
}

/**
 * The board saved, made from the computer's copy of `base` (its `updatedAt`): the computer's answer, its newer copy
 * when it has one (it saves nothing then), or why it didn't save. Only a refusal is said, in one line: a cut connection
 * shows on the board, and a newer copy is put together with the board by its caller.
 */
export async function saveBoard(id: string, doc: BoardDoc, base: number): Promise<BoardSaved> {
  try {
    const w = asWorkflow(await rpc('workflows.update', { id, patch: doc, base }));
    return w ? { ok: true, w } : { ok: false, why: 'refused' };
  } catch (e) {
    if (e instanceof GatewayError && e.code === 'conflict') return { ok: false, why: 'conflict', w: asWorkflow(e.data) };
    if (e instanceof GatewayError && e.code === 'not_found') return { ok: false, why: 'gone' };
    if (e instanceof GatewayError && TRANSIENT_CODES.includes(e.code)) return { ok: false, why: 'offline' };
    toastCallError(e, t('workflows.failed'));
    return { ok: false, why: 'refused' };
  }
}

/** how a delete went: a refusal says so in one line (`quiet`: it doesn't); one the connection cut off can go again */
export async function deleteWorkflow(id: string, quiet = false): Promise<'deleted' | 'refused' | 'offline'> {
  try { await rpc('workflows.delete', { id }); } catch (e) {
    if (connectionDropped(e)) return 'offline';
    if (!(e instanceof GatewayError && e.code === 'not_found')) {
      if (!quiet) toastCallError(e, t('workflows.failed'));
      return 'refused';
    }
  }
  workflowDeleted(id);
  return 'deleted';
}
/** The list read again after a delete from before the window opened was refused, workflow `id` in it if it is still there. */
export async function refreshWorkflows(id: string): Promise<void> {
  putBack(id);
  const from = activeComputer();
  const list = await loadWorkflows();
  if (!list) return;
  remember(WORKFLOWS_KEY, list, from);
  if (list.some((x) => idOf(x) === id)) pushToast({ title: t('workflows.failed'), level: 'error' });
}

/** run it now: the whole board, from one step and what follows it, or (`only`) that step alone; `replay`, from a message trigger, on its last message */
export async function runWorkflow(id: string, o: { from?: string; only?: boolean; dryRun?: boolean; replay?: boolean } = {}): Promise<WorkflowRun | undefined> {
  const r = asRun(await call('workflows.run', { id, ...(o.from ? { from: o.from } : {}), ...(o.only ? { only: true } : {}), ...(o.dryRun ? { dryRun: true } : {}), ...(o.replay ? { replay: true } : {}) }));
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
