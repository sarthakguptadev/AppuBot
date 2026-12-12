/**
 * Side threads' tools (`agent.threads.*`), offered where side threads are on for the bot (`APPUBOT_THREADS=1`):
 * starting side threads, seeing and steering them, waiting for their reports, and the agents they can run on. In a
 * side thread (`APPUBOT_SIDE_THREAD=1`) also `report_to_parent` and `ask_parent`. Every one answers at once: none waits
 * for a side thread (some agents give a tool call a minute at most), so the caller ends its turn after `wait_threads`
 * and AppuBot wakes it with the reports.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { MethodName } from '@appubot/protocol';

/** what the tools' descriptions and arguments say, by tool */
export const THREAD_TOOLS = {
  start_thread: {
    description: 'Start a side thread: a chat of your own that works on one part of the job by itself, in parallel, on the agent and model you pick, and reports back to you here. Use it without being asked whenever a job has two or more parts that can be worked on apart, or will take many steps: one side thread per part, started before you do any of the work yourself, even when you could write it all from what you know. Answer one-step asks (a fact, a quick calculation, one lookup, a short rewrite) yourself instead. Give it a short title and a brief that stands on its own (it sees nothing of this chat: say what to do, what you know, what done looks like and where to put results). Pick its agent and model with list_agents in mind. Over the at-once cap it waits its turn (state "queued"). After starting side threads, call wait_threads and end your turn.',
    input: z.object({
      title: z.string().min(1).max(80).describe('A few words the person reads in the sidebar, e.g. "List October\'s vendors"'),
      brief: z.string().min(1).max(20000).describe('Everything it needs, standing on its own'),
      agent: z.string().optional().describe('The agent id to run on (list_agents), e.g. "codex"; yours if left out'),
      model: z.string().optional().describe('A model id that agent has (list_agents); its default if left out'),
      effort: z.string().optional().describe('A reasoning effort that model offers'),
      mode: z.string().optional().describe('A permission mode no higher than your own'),
      tools: z.object({
        computer: z.boolean().optional().describe('false: no computer use'),
        browser: z.boolean().optional().describe('false: no browser'),
        apps: z.array(z.string()).max(100).optional().describe('Only these connected apps (by slug); [] for none'),
      }).optional().describe('Narrow what it may use (it never gets more than you)'),
      folder: z.enum(['shared', 'own']).optional().describe('"own": a folder of its own inside yours, for work that writes many files'),
      max_turns: z.number().int().min(1).max(100).optional().describe('Its turns at most (30 if left out)'),
      hours: z.number().positive().max(24).optional().describe('Its time at most, in hours'),
      key: z.string().max(120).optional().describe('Your own key for this start: the same start again returns the same thread'),
    }),
  },
  list_threads: {
    description: 'Your side threads and where each stands (queued, working, waiting on the person, blocked, done, failed, stopped), with its last line and report. scope "tree": everything under you, at every depth.',
    input: z.object({
      scope: z.enum(['children', 'tree']).optional().describe('"children" (default) or "tree"'),
      state: z.string().optional().describe('Only side threads in this state'),
    }),
  },
  read_thread: {
    description: 'Read one of your side threads (or one under them): its latest messages as text, the tools it ran, and its report.',
    input: z.object({
      thread_id: z.string(),
      last: z.number().int().min(1).max(50).optional().describe('How many of its latest messages (20 if left out)'),
      before: z.number().optional().describe('Only messages before this time (ms), to read further back'),
    }),
  },
  message_thread: {
    description: 'Send one of your side threads a message: steer it, answer its question (ask_parent), or hand it more. It reads it now, or after its turn. An ended one takes it only with reopen: true, and then works again.',
    input: z.object({
      thread_id: z.string(),
      text: z.string().min(1).max(20000),
      reopen: z.boolean().optional().describe('Send it to an ended side thread, which then works again'),
    }),
  },
  update_thread: {
    description: 'Move one of your side threads to another agent, model or effort, from its next turn.',
    input: z.object({ thread_id: z.string(), agent: z.string().optional(), model: z.string().optional(), effort: z.string().optional() }),
  },
  stop_thread: {
    description: 'Stop one of your side threads, and everything under it.',
    input: z.object({ thread_id: z.string(), reason: z.string().max(500).optional() }),
  },
  wait_threads: {
    description: 'Say what you wait for, then end your turn: AppuBot wakes you with a turn of its own when a side thread reports (until "any", the default) or when all of them have (until "all"). A failed or blocked report, or a question, wakes you anyway. Never poll in a loop.',
    input: z.object({
      thread_ids: z.array(z.string()).max(50).optional().describe('Which side threads (all your live ones if left out)'),
      until: z.enum(['any', 'all']).optional(),
    }),
  },
  list_agents: {
    description: 'The agents a side thread can run on: whether each is signed in, its models and their efforts, how much of its plan is left, and who pays (free, the person\'s plan, AppuBot credit). A quick lookup needs a small model; hard work a strong one; leave an agent near its limit alone.',
    input: z.object({}),
  },
  report_to_parent: {
    description: 'You are a side thread: report to the thread that started you, then end your turn. status "done" with a summary it can act on (what you found or made, where files are); "failed" with why; "blocked" with exactly what you need.',
    input: z.object({
      status: z.enum(['done', 'failed', 'blocked']),
      summary: z.string().min(1).max(4000),
      files: z.array(z.string()).max(20).optional().describe('Paths of files you made or changed that it needs'),
    }),
  },
  ask_parent: {
    description: 'You are a side thread: ask the thread that started you a question you need answered to go on, then end your turn. Its answer comes as your next message.',
    input: z.object({ question: z.string().min(1).max(4000) }),
  },
} as const;

type Call = (method: MethodName, params: Record<string, unknown>) => Promise<unknown>;
type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (t: string): Result => ({ content: [{ type: 'text', text: t }] });
const json = (v: unknown): Result => text(JSON.stringify(v, null, 1));
/** an error with its code (`depth_limit`, `not_in_tree`…), which says what to do next */
const fail = (e: unknown): Result => {
  const code = (e as { code?: unknown })?.code;
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: 'text', text: `Error${typeof code === 'string' && code !== 'error' ? ` (${code})` : ''}: ${message}` }], isError: true };
};
/** an object without its undefined values */
const defined = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const snake = (s: { threadId: string; parentId: string; tookSeconds: number; lastLine: string } & Record<string, unknown>) => {
  const { threadId, parentId, tookSeconds, lastLine, ...rest } = s;
  return { thread_id: threadId, parent_id: parentId, took_s: tookSeconds, last_line: lastLine, ...rest };
};

/** Registers the side-thread tools on the bridge's server; `side`: this session is a side thread. Returns their names. */
export function addThreadTools(server: McpServer, call: Call, o: { side: boolean }): string[] {
  const meta = { 'anthropic/alwaysLoad': true };
  const names: string[] = [];
  const add = <K extends keyof typeof THREAD_TOOLS>(name: K, run: (a: z.infer<(typeof THREAD_TOOLS)[K]['input']>) => Promise<Result>) => {
    const t = THREAD_TOOLS[name];
    server.registerTool(name, { description: t.description, inputSchema: t.input.shape, _meta: meta }, (async (a: z.infer<(typeof THREAD_TOOLS)[K]['input']>) => {
      try { return await run(a); } catch (e) { return fail(e); }
    }) as never);
    names.push(name);
  };
  add('start_thread', async (a) => {
    const r = await call('agent.threads.start', defined({ title: a.title, brief: a.brief, agent: a.agent, model: a.model, effort: a.effort, mode: a.mode, tools: a.tools, folder: a.folder, maxTurns: a.max_turns, hours: a.hours, key: a.key })) as { threadId: string; state: string; agent: string; model?: string; effort?: string; depth: number; slotsLeft: number; threadsLeft: number };
    return json({ thread_id: r.threadId, state: r.state, agent: r.agent, model: r.model, effort: r.effort, depth: r.depth, slots_left: r.slotsLeft, threads_left: r.threadsLeft });
  });
  add('list_threads', async (a) => {
    const r = await call('agent.threads.list', defined({ scope: a.scope ?? 'children', state: a.state })) as Parameters<typeof snake>[0][];
    return r.length ? json(r.map(snake)) : text('No side threads.');
  });
  add('read_thread', async (a) => {
    const r = await call('agent.threads.read', defined({ threadId: a.thread_id, last: a.last ?? 20, before: a.before })) as { thread: Parameters<typeof snake>[0]; messages: unknown[]; hasMore: boolean };
    return json({ thread: snake(r.thread), messages: r.messages, has_more: r.hasMore });
  });
  add('message_thread', async (a) => json(await call('agent.threads.message', { threadId: a.thread_id, text: a.text, reopen: a.reopen ?? false })));
  add('update_thread', async (a) => json(await call('agent.threads.update', defined({ threadId: a.thread_id, agent: a.agent, model: a.model, effort: a.effort }))));
  add('stop_thread', async (a) => json(await call('agent.threads.stop', defined({ threadId: a.thread_id, reason: a.reason }))));
  add('wait_threads', async (a) => {
    const r = await call('agent.threads.wait', defined({ threadIds: a.thread_ids, until: a.until ?? 'any' })) as { waiting: number };
    return text(`Waiting on ${r.waiting} side thread${r.waiting === 1 ? '' : 's'}. End your turn now; AppuBot wakes you with their reports.`);
  });
  add('list_agents', async () => json(await call('agent.threads.agents', {})));
  if (o.side) {
    add('report_to_parent', async (a) => {
      await call('agent.threads.report', defined({ status: a.status, summary: a.summary, files: a.files }));
      return text('Reported. End your turn now.');
    });
    add('ask_parent', async (a) => {
      await call('agent.threads.ask', { question: a.question });
      return text('Asked. End your turn now; the answer comes as your next message.');
    });
  }
  return names;
}
