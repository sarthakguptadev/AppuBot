import { describe, expect, it } from 'vitest';
import type { Message } from '@appubot/protocol';
import { BotShape } from '@appubot/protocol';
import { backgroundTasks, latestPlan, liveSubagents, liveTasks, SIDE_WORK_KEEP_MS, subagentPersona, subagents } from './turnExtras';

const msg = (parts: Message['parts'], status: Message['status'] = 'complete', id = 'm1'): Message =>
  ({ id, threadId: 't', role: 'agent', parts, status, createdAt: 1, updatedAt: 1 }) as unknown as Message;
const call = (o: Record<string, unknown>) => ({ type: 'tool_call', kind: 'execute', status: 'completed', content: [], locations: [], ...o }) as unknown as Message['parts'][number];

describe("what an agent has going beside its reply", () => {
  it('finds the newest to-do list', () => {
    const plan = { type: 'plan', entries: [{ content: 'a', priority: 'medium', status: 'completed' }, { content: 'b', priority: 'medium', status: 'in_progress' }] } as Message['parts'][number];
    expect(latestPlan([msg([plan], 'streaming')])).toMatchObject({ live: true, plan: { entries: [{ content: 'a' }, { content: 'b' }] } });
    expect(latestPlan([msg([{ type: 'text', text: 'hi' }])])).toBeNull();
  });

  it('follows a background shell from its start to its last read', () => {
    const list = backgroundTasks([msg([
      call({ toolCallId: 'c1', title: 'npm run dev', rawInput: { command: 'npm run dev', run_in_background: true }, content: [{ type: 'text', text: 'Command running in background with ID: bash_1' }] }),
      call({ toolCallId: 'c2', title: 'BashOutput', rawInput: { bash_id: 'bash_1' }, content: [{ type: 'text', text: '<status>running</status>\n<stdout>ready on :5173</stdout>' }] }),
    ])]);
    expect(list).toEqual([expect.objectContaining({ id: 'bash_1', command: 'npm run dev', state: 'running', output: 'ready on :5173' })]);
    const killed = backgroundTasks([msg([
      call({ toolCallId: 'c1', title: 'x', rawInput: { command: 'x', run_in_background: true }, content: [{ type: 'text', text: 'with ID: bash_2' }] }),
      call({ toolCallId: 'c3', title: 'KillShell', rawInput: { shell_id: 'bash_2' } }),
    ])]);
    expect(killed[0]!.state).toBe('stopped');
  });

  it('gives each subagent a character of its own, with its steps and answer', () => {
    const list = subagents([msg([
      call({ toolCallId: 'task1', title: 'Task', kind: 'think', rawInput: { description: 'Find the bug', prompt: 'Look in src', subagent_type: 'explore' }, content: [{ type: 'text', text: 'Found it' }] }),
      call({ toolCallId: 's1', title: 'Read a.ts', kind: 'read', parent: 'task1' }),
    ])]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ task: 'Find the bug', kind: 'explore', state: 'done', answer: 'Found it' });
    expect(list[0]!.steps.map((s) => s.type === 'tool_call' && s.toolCallId)).toEqual(['s1']);
    expect(subagentPersona('task1')).toEqual(subagentPersona('task1'));
  });

  it('wears one of Appu\'s own shapes', () => {
    expect(BotShape.options).toContain(subagentPersona('task1').shape);
  });

  it('drops a stopped terminal at once, and what has been quiet or finished for an hour', () => {
    const now = 10 * SIDE_WORK_KEEP_MS;
    const base = { command: 'x', output: '', toolCallId: 'c' };
    const tasks = [
      { ...base, id: 'a', state: 'stopped' as const, lastAt: now },
      { ...base, id: 'b', state: 'running' as const, lastAt: now - 60_000 },
      { ...base, id: 'c', state: 'done' as const, lastAt: now - SIDE_WORK_KEEP_MS - 1 },
      { ...base, id: 'd', state: 'running' as const, lastAt: now - SIDE_WORK_KEEP_MS - 1 },
    ];
    expect(liveTasks(tasks, now).map((x) => x.id)).toEqual(['b']);
  });

  it('keeps a finished subagent in the bar for an hour', () => {
    const [a] = subagents([msg([call({ toolCallId: 'task1', title: 'Task', rawInput: { description: 'd', prompt: 'p' }, endedAt: 1000 })])]);
    expect(liveSubagents([a!], 1000 + SIDE_WORK_KEEP_MS - 1)).toHaveLength(1);
    expect(liveSubagents([a!], 1000 + SIDE_WORK_KEEP_MS + 1)).toHaveLength(0);
    expect(liveSubagents([{ ...a!, state: 'running' }], 1000 + 5 * SIDE_WORK_KEEP_MS)).toHaveLength(1);
  });
});
