/**
 * Where a workflow run and each of its steps stand (protocol `WorkflowRunStatus`, `WorkflowStepStatus`), and what moves
 * them on: the whole table in one place, so `WorkflowsService` never sets a status any other way. A move the table
 * doesn't have throws (`IllegalWorkflowMove`).
 *
 * A run: `queued` until no other run of its workflow is going; `running` while a step works; `waiting` while its step
 * waits on the person, a timer or a try again; then `done`, `failed`, `stopped` or `declined`. A run that ended
 * other than done can be tried again (`retry`): it waits its turn again and goes on from the step it ended at.
 *
 * A step: `pending`, then `running`; `waiting` on an approval, a wait, or before a try again; then `done`,
 * `failed` or `stopped`; `skipped` when the run ended before it. A retry puts a failed or stopped step back to pending.
 */
import type { WorkflowRunStatus, WorkflowStepStatus } from '@appubot/protocol';

export const RUN_EVENTS = ['start', 'wait', 'resume', 'done', 'fail', 'decline', 'stop', 'retry'] as const;
export type RunEvent = (typeof RUN_EVENTS)[number];
export const STEP_EVENTS = ['start', 'wait', 'resume', 'done', 'fail', 'skip', 'stop', 'retry'] as const;
export type StepEvent = (typeof STEP_EVENTS)[number];

const RUN_MOVES: Record<RunEvent, Partial<Record<WorkflowRunStatus, WorkflowRunStatus>>> = {
  start: { queued: 'running' },
  wait: { running: 'waiting' },
  resume: { waiting: 'running' },
  done: { running: 'done' },
  fail: { running: 'failed', waiting: 'failed' },
  decline: { waiting: 'declined' },
  stop: { queued: 'stopped', running: 'stopped', waiting: 'stopped' },
  retry: { failed: 'queued', stopped: 'queued', declined: 'queued' },
};

const STEP_MOVES: Record<StepEvent, Partial<Record<WorkflowStepStatus, WorkflowStepStatus>>> = {
  start: { pending: 'running' },
  wait: { pending: 'waiting', running: 'waiting' },
  resume: { waiting: 'running' },
  done: { running: 'done', waiting: 'done' },
  fail: { running: 'failed', waiting: 'failed' },
  skip: { pending: 'skipped' },
  stop: { running: 'stopped', waiting: 'stopped' },
  retry: { failed: 'pending', stopped: 'pending', done: 'pending', skipped: 'pending' },
};

export class IllegalWorkflowMove extends Error {
  constructor(public readonly what: 'run' | 'step', public readonly from: string, public readonly event: string) {
    super(`workflow ${what}: no move from ${from} on ${event}`);
    this.name = 'IllegalWorkflowMove';
  }
}

/** The status `event` moves a run in `status` into; throws for a move the table hasn't. */
export function nextRunStatus(status: WorkflowRunStatus, event: RunEvent): WorkflowRunStatus {
  const next = RUN_MOVES[event][status];
  if (!next) throw new IllegalWorkflowMove('run', status, event);
  return next;
}

/** The status `event` moves a step in `status` into; throws for a move the table hasn't. */
export function nextStepStatus(status: WorkflowStepStatus, event: StepEvent): WorkflowStepStatus {
  const next = STEP_MOVES[event][status];
  if (!next) throw new IllegalWorkflowMove('step', status, event);
  return next;
}

export const canMoveRun = (status: WorkflowRunStatus, event: RunEvent): boolean => !!RUN_MOVES[event][status];
export const canMoveStep = (status: WorkflowStepStatus, event: StepEvent): boolean => !!STEP_MOVES[event][status];
