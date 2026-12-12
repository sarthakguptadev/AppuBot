/**
 * A workflow's chat: the person asks for changes to the board in plain words, and a bot makes them while they watch.
 * Each workflow keeps one chat (a thread of its own, `Thread.workflow` with `runId` `WORKFLOW_CHAT_RUN`), the model it
 * runs on and the steps each message was about. The chat's bot reads the board with `get_workflow` and changes it with
 * `edit_workflow` (`agent.workflows.edit`), which only a workflow's own chat may call and which needs no Allow: each
 * edit lands on the board at once (`workflow.chat.edit`), so the board can follow the bot step by step.
 */
import { z } from 'zod';
import { Id, MessageSchema } from './entities';
import { AgentWorkflowNodeSchema, WorkflowEdgeSchema, WorkflowNodeSchema } from './workflows';

/** a workflow chat's thread is marked as this run of its workflow */
export const WORKFLOW_CHAT_RUN = 'chat';
export const WORKFLOW_CHAT_TEXT_MAX = 8_000;
/** steps a message may be about, at most */
export const WORKFLOW_CHAT_STEPS_MAX = 24;
export const WORKFLOW_CHAT_FILES_MAX = 10;
/** edits one call may make, at most */
export const WORKFLOW_CHAT_EDITS_MAX = 120;
/** messages whose steps are kept, per workflow */
export const WORKFLOW_CHAT_KEPT = 400;

/** the agent, model and effort the chat runs on ('' or absent: the agent's own) */
export const WorkflowChatPickSchema = z.object({ providerId: Id, modelId: z.string().optional(), effort: z.string().optional() });
export type WorkflowChatPick = z.infer<typeof WorkflowChatPickSchema>;

/** a step a message is about, as its chip shows it */
export const WorkflowChatStepSchema = z.object({ id: Id, kind: z.string(), name: z.string().max(200) });
export type WorkflowChatStep = z.infer<typeof WorkflowChatStepSchema>;

/**
 * One edit to the board: a new step (its id and place optional), fields of a step changed, a step taken away, or a
 * connection made or taken away (by the steps' ids).
 */
export const WorkflowEditSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), node: AgentWorkflowNodeSchema }),
  z.object({ op: z.literal('update'), id: Id, patch: z.record(z.string(), z.unknown()) }),
  z.object({ op: z.literal('remove'), id: Id }),
  z.object({ op: z.literal('connect'), from: Id, to: Id }),
  z.object({ op: z.literal('disconnect'), from: Id, to: Id }),
]);
export type WorkflowEdit = z.infer<typeof WorkflowEditSchema>;

export const WorkflowChatSchema = z.object({
  workflowId: Id,
  threadId: Id.optional(),
  pick: WorkflowChatPickSchema.optional(),
  /** each sent message's steps, by the message's id */
  steps: z.record(Id, z.array(WorkflowChatStepSchema)).default({}),
  /** the reply going, while the bot is at it */
  working: Id.optional(),
});
export type WorkflowChat = z.infer<typeof WorkflowChatSchema>;

export const WorkflowBoardSchema = z.object({ nodes: z.array(WorkflowNodeSchema), edges: z.array(WorkflowEdgeSchema) });

export const WorkflowChatMethods = {
  /** a workflow's chat (an empty one when it has none yet) */
  'workflows.chat.get': { params: z.object({ id: Id }), result: WorkflowChatSchema },
  /** ask for a change: the steps it's about and any files go with it */
  'workflows.chat.send': {
    params: z.object({
      id: Id,
      text: z.string().max(WORKFLOW_CHAT_TEXT_MAX),
      steps: z.array(WorkflowChatStepSchema).max(WORKFLOW_CHAT_STEPS_MAX).default([]),
      attachments: z.array(z.object({ id: Id })).max(WORKFLOW_CHAT_FILES_MAX).default([]),
    }),
    result: z.object({ chat: WorkflowChatSchema, userMessage: MessageSchema, agentMessageId: Id }),
  },
  'workflows.chat.stop': { params: z.object({ id: Id }), result: WorkflowChatSchema },
  /** the model the chat runs on from here on */
  'workflows.chat.pick': { params: z.object({ id: Id, pick: WorkflowChatPickSchema }), result: WorkflowChatSchema },
  /** the chat's bot changes the board (its own workflow only, from its chat only) */
  'agent.workflows.edit': {
    params: z.object({ id: Id, edits: z.array(WorkflowEditSchema).min(1).max(WORKFLOW_CHAT_EDITS_MAX) }),
    result: z.object({ text: z.string() }),
  },
} as const;

export const WorkflowChatEvents = {
  'workflow.chat': WorkflowChatSchema,
  /** the chat's bot changed the board: how it was and how it is */
  'workflow.chat.edit': z.object({ workflowId: Id, before: WorkflowBoardSchema, after: WorkflowBoardSchema }),
} as const;
