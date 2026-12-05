import { describe, expect, it } from 'vitest';
import type { Message } from '@appubot/protocol';
import { backgroundTasks, latestPlan, subagentPersona, subagents } from './turnExtras';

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
});
