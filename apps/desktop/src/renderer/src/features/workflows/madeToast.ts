// A bot that makes a workflow from its chat (after the person's Allow there) says so in a toast with Open, unless the
// Workflows page is already on screen. Only for a workflow just made, by a bot the person talked to in this window
// lately, so a workflow seen for the first time later, or one made from another device, stays quiet.
import { create } from 'zustand';
import { WORKFLOW_CHAT_RUN, type Thread, type Workflow, type WorkflowRun } from '@appubot/protocol';
import { getState, dismissToast, ui, type AppState } from '../../lib/store';
import { TAB_ROW } from '../../lib/tabRow';
import { t } from '../../lib/i18n';
import { workflowNamed } from './openWorkflows';
import { pushNews } from '../../lib/done';

/** a workflow counts as just made this long after it was */
export const MADE_FRESH_MS = 2 * 60_000;
/** the person talked to the bot here this recently */
export const ASKED_HERE_MS = 30 * 60_000;

/** the bot was sent a message from this window lately (in any of its chats loaded here) */
export function askedHere(s: Pick<AppState, 'threads' | 'convo'>, botId: string, now: number): boolean {
  return s.threads.some((th) => {
    if (th.botId !== botId) return false;
    const c = s.convo[th.id];
    return !!c && c.ids.some((id) => { const m = c.byId[id]; return !!m && m.role === 'user' && m.via === 'desktop' && now - m.createdAt < ASKED_HERE_MS; });
  });
}

/** whether `w`, seen for the first time, is a bot's just-made workflow to tell the person about */
export function madeToTell(w: Workflow, s: Pick<AppState, 'threads' | 'convo' | 'mainPage'>, now: number): boolean {
  return !!w.madeBy && now - w.createdAt < MADE_FRESH_MS && s.mainPage !== 'workflows' && askedHere(s, w.madeBy, now);
}

/**
 * The workflow the page should open next (from a toast's Open or a clicked notice), taken by the page once it has it;
 * and the step to show on it then (its node id, or its chat: `WORKFLOW_CHAT_RUN`), taken by the board.
 */
export const useWanted = create<{ id: string | null; step: { workflowId: string; id: string } | null }>(() => ({ id: null, step: null }));
export function takeWanted(has: (id: string) => boolean): string | null {
  const id = useWanted.getState().id;
  if (!id || !has(id)) return null;
  useWanted.setState({ id: null });
  return id;
}

/** the workflow on the Workflows page while it is open (its board answers what its threads ask, so no toast) */
let onScreen: string | null = null;
export function setWorkflowOnScreen(id: string | null): void { onScreen = id; }
export function workflowOnScreen(s: Pick<AppState, 'mainPage'>, workflowId: string): boolean {
  return s.mainPage === 'workflows' && onScreen === workflowId;
}

/** the step wanted on workflow `workflowId`, once `has` it */
export function takeStep(workflowId: string, has: (step: string) => boolean): string | null {
  const step = useWanted.getState().step;
  if (!step || step.workflowId !== workflowId || !has(step.id)) return null;
  useWanted.setState({ step: null });
  return step.id;
}

/**
 * Where a workflow's own thread is answered (its chat, or a step of a run): the workflow and the step to open it at
 * (the node id, or `WORKFLOW_CHAT_RUN` for its chat), or nothing for any other thread.
 */
export function boardSpotOf(threadId: string, threads: readonly Pick<Thread, 'id' | 'workflow'>[], runs: Record<string, readonly WorkflowRun[]>): { workflowId: string; workflowStep?: string } | undefined {
  const wf = threads.find((t) => t.id === threadId)?.workflow;
  if (!wf) return undefined;
  if (wf.runId === WORKFLOW_CHAT_RUN) return { workflowId: wf.id, workflowStep: WORKFLOW_CHAT_RUN };
  const run = (runs[wf.id] ?? []).find((r) => r.id === wf.runId);
  const i = run ? run.stepRuns.findIndex((s) => s.threadId === threadId) : -1;
  const step = i >= 0 ? run!.nodes[i]?.id : undefined;
  return { workflowId: wf.id, ...(step ? { workflowStep: step } : {}) };
}

/** Workflows, on `id` (at `step` when given) */
export function openWorkflow(id: string, step?: string): void {
  useWanted.setState({ id, step: step ? { workflowId: id, id: step } : null });
  // (one the list doesn't have yet opens once it does)
  ui.openPage('workflows', undefined, TAB_ROW && workflowNamed(getState(), id) !== undefined ? id : undefined);
}

export function tellMade(w: Workflow): void {
  const s = getState();
  if (!madeToTell(w, s, Date.now())) return;
  const bot = s.bots.find((b) => b.id === w.madeBy)?.name;
  if (!bot) return;
  const id = pushNews({
    id: `workflow-made:${w.id}`, title: t('workflows.madeBy', { bot }), body: w.name, level: 'info',
    actions: [{ label: t('workflows.open'), primary: true, onClick: () => { dismissToast(id); openWorkflow(w.id); } }],
  });
}
