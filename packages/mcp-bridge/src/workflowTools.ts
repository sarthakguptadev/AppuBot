/**
 * Workflows' tools (`agent.workflows.*`): the bot lists and reads the person's workflows, makes and changes them, runs
 * them (or walks one through as a dry run) and reads how their runs went. Making one, new steps or a new schedule,
 * turning one on and a real run wait for the person's Allow in the bot's chat; the tools say so, so the bot tells them.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AgentWorkflowStepSchema, WORKFLOW_NAME_MAX, WORKFLOW_STEPS_MAX, WORKFLOW_TEXT_MAX, type MethodName } from '@appubot/protocol';

const STEPS_HELP = 'Steps run in order, each one of: {kind: "ask", botId (from list_bots; leave it out for yourself), prompt, passPrevious? (default true: the step before\'s result goes with the prompt)}: a turn of that bot in a chat of the step\'s own, its reply the step\'s result; {kind: "approval", question, onDecline? ("stop" (default) | "continue"), expireHours?}: waits for the user\'s OK, with a note they may add; {kind: "notify", text}: a notification to the user; {kind: "wait", minutes}. Any step may have name?, retries? (0 to 5, tried again after a growing wait), timeoutMin? (an ask step\'s time limit, 30 by default) and onFail? ("stop" (default) | "continue"). In a prompt, question or text, {{input}} is what the run was started with, {{previous}} the step before\'s result, {{step 2}} step 2\'s result, {{date}} and {{time}} today and now. Keep a step\'s id (from get_workflow) when you keep the step.';
const SCHEDULE_HELP = 'Cron in the computer\'s local time (minute hour day-of-month month day-of-week, e.g. "0 9 * * 1-5" weekdays 9:00), or null to run it by hand only';

export const WORKFLOW_TOOLS = {
  list_workflows: {
    description: 'The user\'s workflows (the Workflows page): steps that run on their own, by hand or on a schedule. Each with its id, when it runs, whether it is on, its number of steps and its last run.',
    input: z.object({}),
  },
  get_workflow: {
    description: 'One workflow in full: its steps as JSON (the shape create_workflow and update_workflow take), the bots its steps ask, and any step that can\'t run as it is.',
    input: z.object({ workflow_id: z.string() }),
  },
  create_workflow: {
    description: 'Make a workflow when the user wants a few steps done in order, now and again or on a schedule ("every Monday have Scout gather the news, then let me OK it, then have Quill write the post"). The user sees it on a card in your chat and it waits for their "Allow". For a single prompt on a schedule, create_routine is simpler. ' + STEPS_HELP,
    input: z.object({
      name: z.string().min(1).max(WORKFLOW_NAME_MAX),
      steps: z.array(AgentWorkflowStepSchema).min(1).max(WORKFLOW_STEPS_MAX),
      schedule: z.string().nullable().optional().describe(SCHEDULE_HELP + '; left out: by hand'),
      enabled: z.boolean().optional().describe('Off: its schedule doesn\'t run it (on by default)'),
    }),
  },
  update_workflow: {
    description: 'Change a workflow (id from list_workflows). steps replaces all of them: read get_workflow first and send the whole list. New steps, a new schedule or turning it on wait for the user\'s "Allow" on a card in your chat; a new name or turning it off apply at once. ' + STEPS_HELP,
    input: z.object({
      workflow_id: z.string(),
      name: z.string().min(1).max(WORKFLOW_NAME_MAX).optional(),
      steps: z.array(AgentWorkflowStepSchema).min(1).max(WORKFLOW_STEPS_MAX).optional(),
      schedule: z.string().nullable().optional().describe(SCHEDULE_HELP),
      enabled: z.boolean().optional(),
    }),
  },
  run_workflow: {
    description: 'Run a workflow now. A real run waits for the user\'s "Allow" in your chat, then starts (or waits its turn behind a run that is going); read list_workflow_runs later for how it went. dry_run walks it at once without asking any bot or telling anyone, and shows the text each step would get: use it to check a workflow you made or changed.',
    input: z.object({
      workflow_id: z.string(),
      input: z.string().max(WORKFLOW_TEXT_MAX).optional().describe('What the run starts with: {{input}} in its steps'),
      dry_run: z.boolean().optional(),
    }),
  },
  list_workflow_runs: {
    description: 'A workflow\'s latest runs, newest first: how each stands, how long it took, its tokens, and each step\'s text sent, result and error.',
    input: z.object({ workflow_id: z.string(), limit: z.number().int().min(1).max(10).optional().describe('3 by default') }),
  },
} as const;

type Call = (method: MethodName, params: Record<string, unknown>) => Promise<unknown>;
type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (t: string): Result => ({ content: [{ type: 'text', text: t }] });
const fail = (e: unknown): Result => ({ content: [{ type: 'text', text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });

/** Registers Workflows' tools on the bridge's server. Returns their names. */
export function addWorkflowTools(server: McpServer, call: Call): string[] {
  const names: string[] = [];
  const add = <K extends keyof typeof WORKFLOW_TOOLS>(name: K, run: (a: z.infer<(typeof WORKFLOW_TOOLS)[K]['input']>) => Promise<unknown>) => {
    const t = WORKFLOW_TOOLS[name];
    server.registerTool(name, { description: t.description, inputSchema: t.input.shape }, (async (a: z.infer<(typeof WORKFLOW_TOOLS)[K]['input']>) => {
      try { return text(((await run(a)) as { text: string }).text); } catch (e) { return fail(e); }
    }) as never);
    names.push(name);
  };
  add('list_workflows', () => call('agent.workflows.list', {}));
  add('get_workflow', (a) => call('agent.workflows.get', { id: a.workflow_id }));
  add('create_workflow', (a) => call('agent.workflows.create', { name: a.name, steps: a.steps, ...(a.schedule !== undefined ? { schedule: a.schedule } : {}), ...(a.enabled !== undefined ? { enabled: a.enabled } : {}) }));
  add('update_workflow', ({ workflow_id, ...patch }) => call('agent.workflows.update', { id: workflow_id, patch }));
  add('run_workflow', (a) => call('agent.workflows.run', { id: a.workflow_id, ...(a.input !== undefined ? { input: a.input } : {}), ...(a.dry_run !== undefined ? { dryRun: a.dry_run } : {}) }));
  add('list_workflow_runs', (a) => call('agent.workflows.runs', { id: a.workflow_id, ...(a.limit !== undefined ? { limit: a.limit } : {}) }));
  return names;
}
