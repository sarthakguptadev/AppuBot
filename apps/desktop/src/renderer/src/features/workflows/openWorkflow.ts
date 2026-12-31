// Opens the Workflows page on a workflow, at a step when one is given (a clicked notice of the system's, a link).
import { create } from 'zustand';
import { getState, ui } from '../../lib/store';
import { workflowNamed } from './openWorkflows';

/**
 * The workflow the page should open next (from a clicked notice), taken by the page once it has it;
 * and the step to show on it then (its node id, or its chat: `WORKFLOW_CHAT_RUN`), taken by the board.
 */
export const useWanted = create<{ id: string | null; step: { workflowId: string; id: string } | null }>(() => ({ id: null, step: null }));
export function takeWanted(has: (id: string) => boolean): string | null {
  const id = useWanted.getState().id;
  if (!id || !has(id)) return null;
  useWanted.setState({ id: null });
  return id;
}

/** the step wanted on workflow `workflowId`, once `has` it */
export function takeStep(workflowId: string, has: (step: string) => boolean): string | null {
  const step = useWanted.getState().step;
  if (!step || step.workflowId !== workflowId || !has(step.id)) return null;
  useWanted.setState({ step: null });
  return step.id;
}

/** Workflows, on `id` (at `step` when given) */
export function openWorkflow(id: string, step?: string): void {
  useWanted.setState({ id, step: step ? { workflowId: id, id: step } : null });
  // (one the list doesn't have yet opens once it does)
  ui.openPage('workflows', undefined, workflowNamed(getState(), id) !== undefined ? id : undefined);
}
