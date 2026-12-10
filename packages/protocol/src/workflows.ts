/**
 * Workflows: a named list of steps that runs on its own. A run starts by hand (Run now), on a schedule (a cron, as
 * routines use), or again from where it failed (retry). Its steps run in order: an `ask` step is a turn of one bot in
 * a thread of its own (never the bot's current chat), an `approval` waits for the person, a `notify` step tells them
 * something, a `wait` step waits. A step may be tried again on its own (`retries`, with longer waits each time) and
 * may let the run carry on when it fails (`onFail`). A run that starts while another of the same workflow is going
 * waits its turn, never dropped (up to `WORKFLOW_QUEUE_MAX`). A dry run walks the steps without asking any bot or
 * telling anyone: it shows what each step would get. Methods and events only: `wire.ts` wires them in.
 */
import { z } from 'zod';
import { Id, Timestamp } from './entities';

export const WORKFLOWS_MAX = 200;
export const WORKFLOW_STEPS_MAX = 30;
export const WORKFLOW_NAME_MAX = 80;
/** a prompt, at most */
export const WORKFLOW_TEXT_MAX = 20_000;
/** a question or a notice, at most */
export const WORKFLOW_NOTE_MAX = 2_000;
export const WORKFLOW_RETRIES_MAX = 5;
/** runs of one workflow waiting behind the one going */
export const WORKFLOW_QUEUE_MAX = 20;
/** runs kept per workflow, newest first */
export const WORKFLOW_RUNS_KEPT = 50;
/** a step's output kept on its run, at most */
export const WORKFLOW_OUTPUT_MAX = 20_000;
/** how long before each try again of a step, in turn (the last repeats) */
export const WORKFLOW_RETRY_WAIT_MS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000] as const;
/** an ask step gives up after this unless it says otherwise */
export const WORKFLOW_TIMEOUT_DEFAULT_MIN = 30;
export const WORKFLOW_TIMEOUT_MAX_MIN = 24 * 60;
/** a wait step, at most: a week */
export const WORKFLOW_WAIT_MAX_MIN = 7 * 24 * 60;
/** an approval that expires does so within a week */
export const WORKFLOW_EXPIRE_MAX_H = 7 * 24;

export const WorkflowTriggerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('manual') }),
  /** `cron`: 5 or 6 fields, in the computer's own time zone */
  z.object({ kind: z.literal('schedule'), cron: z.string().min(1).max(120) }),
]);
export type WorkflowTrigger = z.infer<typeof WorkflowTriggerSchema>;

const StepBase = {
  id: Id,
  /** what the person calls it (absent: named after what it does) */
  name: z.string().max(WORKFLOW_NAME_MAX).optional(),
  /** tries again on its own this many times when it fails */
  retries: z.number().int().min(0).max(WORKFLOW_RETRIES_MAX).default(0),
  /** an ask step's turn is stopped and counted as failed after this many minutes */
  timeoutMin: z.number().int().min(1).max(WORKFLOW_TIMEOUT_MAX_MIN).optional(),
  /** once it has failed for good: the run stops (failed), or carries on with the next step */
  onFail: z.enum(['stop', 'continue']).default('stop'),
};

export const WorkflowAskStepSchema = z.object({
  ...StepBase,
  kind: z.literal('ask'),
  botId: Id,
  /** what the bot is asked; `{{input}}`, `{{previous}}`, `{{step 2}}`, `{{date}}` and `{{time}}` are filled in */
  prompt: z.string().max(WORKFLOW_TEXT_MAX),
  /** the step before's result goes with the prompt (unless the prompt places it with `{{previous}}`) */
  passPrevious: z.boolean().default(true),
});
export const WorkflowApprovalStepSchema = z.object({
  ...StepBase,
  kind: z.literal('approval'),
  question: z.string().max(WORKFLOW_NOTE_MAX),
  /** declined: the run stops (declined), or carries on */
  onDecline: z.enum(['stop', 'continue']).default('stop'),
  /** unanswered this long, it counts as declined */
  expireHours: z.number().int().min(1).max(WORKFLOW_EXPIRE_MAX_H).optional(),
});
export const WorkflowNotifyStepSchema = z.object({ ...StepBase, kind: z.literal('notify'), text: z.string().max(WORKFLOW_NOTE_MAX) });
export const WorkflowWaitStepSchema = z.object({ ...StepBase, kind: z.literal('wait'), minutes: z.number().int().min(1).max(WORKFLOW_WAIT_MAX_MIN) });

export const WorkflowStepSchema = z.discriminatedUnion('kind', [WorkflowAskStepSchema, WorkflowApprovalStepSchema, WorkflowNotifyStepSchema, WorkflowWaitStepSchema]);
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;
export type WorkflowStepKind = WorkflowStep['kind'];
export const WORKFLOW_STEP_KINDS = ['ask', 'approval', 'notify', 'wait'] as const satisfies readonly WorkflowStepKind[];

export const WorkflowRunStatus = z.enum(['queued', 'running', 'waiting', 'done', 'failed', 'stopped', 'declined']);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatus>;
export const WorkflowStepStatus = z.enum(['pending', 'running', 'waiting', 'done', 'failed', 'skipped', 'stopped']);
export type WorkflowStepStatus = z.infer<typeof WorkflowStepStatus>;

export const WorkflowTokensSchema = z.object({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative() });
export type WorkflowTokens = z.infer<typeof WorkflowTokensSchema>;

export const WorkflowSchema = z.object({
  id: Id,
  name: z.string().min(1).max(WORKFLOW_NAME_MAX),
  /** off: its schedule doesn't run it (Run now still does) */
  enabled: z.boolean().default(true),
  trigger: WorkflowTriggerSchema.default({ kind: 'manual' }),
  steps: z.array(WorkflowStepSchema).max(WORKFLOW_STEPS_MAX).default([]),
  /** when its schedule runs it next (on and scheduled only) */
  nextRunAt: Timestamp.optional(),
  /** its newest run, for the list */
  lastRun: z.object({ id: Id, number: z.number().int(), status: WorkflowRunStatus, at: Timestamp, dryRun: z.boolean().optional() }).optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type Workflow = z.infer<typeof WorkflowSchema>;

export const WorkflowAttemptSchema = z.object({ startedAt: Timestamp, endedAt: Timestamp.optional(), error: z.string().optional() });
export type WorkflowAttempt = z.infer<typeof WorkflowAttemptSchema>;

export const WorkflowStepRunSchema = z.object({
  stepId: Id,
  status: WorkflowStepStatus,
  attempts: z.array(WorkflowAttemptSchema).default([]),
  /** what the step was given: an ask step's prompt as sent, an approval's question, a notice's text */
  sent: z.string().optional(),
  /** what it gave: a bot's reply, an approval's note */
  output: z.string().optional(),
  /** an approval's answer */
  answer: z.enum(['approved', 'declined', 'expired']).optional(),
  /** an ask step's thread (archived once the run is over) */
  threadId: Id.optional(),
  tokens: WorkflowTokensSchema.optional(),
  /** a wait step's end, a try again's time, or an approval's expiry */
  wakeAt: Timestamp.optional(),
  startedAt: Timestamp.optional(),
  endedAt: Timestamp.optional(),
  /** when a retry of the run last put it back to pending: its own tries again count from here */
  resetAt: Timestamp.optional(),
});
export type WorkflowStepRun = z.infer<typeof WorkflowStepRunSchema>;

export const WorkflowRunSchema = z.object({
  id: Id,
  workflowId: Id,
  /** 1, 2, 3… per workflow */
  number: z.number().int().positive(),
  trigger: z.enum(['manual', 'schedule']),
  /** what it was started with (`{{input}}`) */
  input: z.string().max(WORKFLOW_TEXT_MAX).optional(),
  dryRun: z.boolean().default(false),
  status: WorkflowRunStatus,
  /** the workflow as it was when the run started: later edits don't change a run */
  name: z.string(),
  steps: z.array(WorkflowStepSchema),
  stepRuns: z.array(WorkflowStepRunSchema),
  tokens: WorkflowTokensSchema.optional(),
  error: z.string().optional(),
  createdAt: Timestamp,
  startedAt: Timestamp.optional(),
  endedAt: Timestamp.optional(),
});
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

/** a run that is still going (or waiting its turn) */
export const isLiveRun = (r: Pick<WorkflowRun, 'status'>): boolean => r.status === 'queued' || r.status === 'running' || r.status === 'waiting';

const WorkflowFields = WorkflowSchema.pick({ name: true, enabled: true, trigger: true, steps: true });

export const WorkflowMethods = {
  'workflows.list': { params: z.object({}).default({}), result: z.array(WorkflowSchema) },
  'workflows.create': { params: WorkflowFields.partial(), result: WorkflowSchema },
  'workflows.update': { params: z.object({ id: Id, patch: WorkflowFields.partial() }), result: WorkflowSchema },
  'workflows.delete': { params: z.object({ id: Id }), result: z.object({ ok: z.literal(true) }) },
  /** run it now; `dryRun` walks it without asking a bot or telling anyone */
  'workflows.run': { params: z.object({ id: Id, input: z.string().max(WORKFLOW_TEXT_MAX).optional(), dryRun: z.boolean().optional() }), result: WorkflowRunSchema },
  /** a workflow's runs, newest first */
  'workflows.runs': { params: z.object({ id: Id, limit: z.number().int().min(1).max(WORKFLOW_RUNS_KEPT).optional() }), result: z.array(WorkflowRunSchema) },
  /** stop a run going or waiting its turn */
  'workflows.stop': { params: z.object({ runId: Id }), result: WorkflowRunSchema },
  /** a failed, stopped or declined run goes on from the step it ended at, keeping what the steps before gave */
  'workflows.retry': { params: z.object({ runId: Id }), result: WorkflowRunSchema },
  /** the person's answer to the approval a run waits on; `note` goes to the next step */
  'workflows.answer': { params: z.object({ runId: Id, approve: z.boolean(), note: z.string().max(WORKFLOW_NOTE_MAX).optional() }), result: WorkflowRunSchema },
} as const;

/**
 * A step as a bot writes it (the same JSON the page's editor saves): a step without an id gets one, and an ask step
 * without a bot asks the bot that wrote it.
 */
export const AgentWorkflowStepSchema = z.discriminatedUnion('kind', [
  WorkflowAskStepSchema.extend({ id: Id.optional(), botId: Id.optional() }),
  WorkflowApprovalStepSchema.extend({ id: Id.optional() }),
  WorkflowNotifyStepSchema.extend({ id: Id.optional() }),
  WorkflowWaitStepSchema.extend({ id: Id.optional() }),
]);
export type AgentWorkflowStep = z.infer<typeof AgentWorkflowStepSchema>;

const AgentWorkflowFields = z.object({
  name: z.string().min(1).max(WORKFLOW_NAME_MAX),
  /** a cron runs it on a schedule; null: by hand only */
  schedule: z.string().min(1).max(120).nullable(),
  enabled: z.boolean(),
  steps: z.array(AgentWorkflowStepSchema).min(1).max(WORKFLOW_STEPS_MAX),
});
const AgentText = z.object({ text: z.string() });

/**
 * A bot's workflow tools: each answers in words for the bot. Making one, changing its steps or when it runs, turning
 * it on and a real run wait for the person's Allow in the bot's chat; a new name, turning it off and a dry run don't.
 */
export const AgentWorkflowMethods = {
  'agent.workflows.list': { params: z.object({}).default({}), result: AgentText },
  'agent.workflows.get': { params: z.object({ id: Id }), result: AgentText },
  'agent.workflows.create': { params: AgentWorkflowFields.partial({ schedule: true, enabled: true }), result: AgentText.extend({ id: Id }) },
  'agent.workflows.update': { params: z.object({ id: Id, patch: AgentWorkflowFields.partial() }), result: AgentText.extend({ id: Id }) },
  'agent.workflows.run': { params: z.object({ id: Id, input: z.string().max(WORKFLOW_TEXT_MAX).optional(), dryRun: z.boolean().optional() }), result: AgentText.extend({ runId: Id }) },
  'agent.workflows.runs': { params: z.object({ id: Id, limit: z.number().int().min(1).max(10).optional() }), result: AgentText },
} as const;

export const WorkflowEvents = {
  'workflow.updated': WorkflowSchema,
  'workflow.deleted': z.object({ id: Id }),
  /** a run started, moved on or ended */
  'workflow.run': WorkflowRunSchema,
} as const;
