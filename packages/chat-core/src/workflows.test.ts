import { describe, expect, it } from 'vitest';
import { WorkflowSchema, type WorkflowEdge, type WorkflowNode } from '@appubot/protocol';
import { connectionProblem, downstreamOf, dryRunBoard, fillWorkflowText, groupsOn, nodeSize, runScope, upstreamOf, portTypeOf, usesModel, workflowAgentPrompt, workflowLlmPrompt, workflowNodeProblem } from './workflows';

const now = new Date(2026, 11, 10, 9, 5).getTime();
const base = { retries: 0, onFail: 'stop' as const, x: 0, y: 0 };
const trigger: WorkflowNode = { ...base, id: 't', kind: 'trigger', trigger: { type: 'manual' } };
const prompt: WorkflowNode = { ...base, id: 'p', kind: 'prompt', text: 'Topics: {{input}}' };
const agent: WorkflowNode = { ...base, id: 'a', kind: 'agent', botId: 'bot_1', task: 'Find news on {{previous}}' };
const approval: WorkflowNode = { ...base, id: 'ok', kind: 'approval', question: 'Send it?', onDecline: 'stop' };
const out: WorkflowNode = { ...base, id: 'o', kind: 'output', target: 'notify', title: '', message: '' };
const nodes = [trigger, prompt, agent, approval, out];
const edge = (from: string, to: string): WorkflowEdge => ({ id: `${from}-${to}`, from, to });
const edges = [edge('t', 'a'), edge('p', 'a'), edge('a', 'ok'), edge('ok', 'o')];
const bots = (id: string) => (id === 'bot_1' ? 'Scout' : undefined);

describe('workflow text', () => {
  it('fills in the input, what fed the step, the date and the time', () => {
    expect(fillWorkflowText('{{input}} / {{ Previous }} / {{date}} {{time}}', { input: 'ai', previous: 'x', now })).toBe('ai / x / 2026-12-10 09:05');
  });
  it('gives an agent step its task, and its input unless the task places it', () => {
    const plain = workflowAgentPrompt({ ...agent, task: 'Sum up' } as Extract<WorkflowNode, { kind: 'agent' }>, { workflow: 'News', step: 'Scout', previous: 'the feed', now });
    expect(plain).toContain('Workflow "News", step "Scout"');
    expect(plain).toContain('Its input:\n\nthe feed');
    const placed = workflowAgentPrompt(agent as Extract<WorkflowNode, { kind: 'agent' }>, { workflow: 'News', step: 'Scout', previous: 'the feed', now });
    expect(placed).toContain('Find news on the feed');
    expect(placed).not.toContain('Its input');
  });
  it('gives an LLM step how to answer, then its prompt, its input, and the fields it must answer with', () => {
    const llm = { id: 'l', kind: 'llm', x: 0, y: 0, retries: 0, onFail: 'stop', prompt: 'Title for {{topic}}', system: 'Five words at most.', answer: 'title: text' } as Extract<WorkflowNode, { kind: 'llm' }>;
    const text = workflowLlmPrompt(llm, { workflow: 'Blog', step: 'Name it', previous: 'a post', values: { topic: 'tea' }, now });
    expect(text.indexOf('How to answer:\n\nFive words at most.')).toBeLessThan(text.indexOf('Title for tea'));
    expect(text).toContain('Its input:\n\na post');
    expect(text).toContain('- title: text');
    expect(workflowLlmPrompt({ ...llm, system: '' }, { workflow: 'Blog', step: 'Name it', now })).not.toContain('How to answer');
    expect(workflowNodeProblem({ ...llm, prompt: '' }, () => undefined)).toBe('Write a prompt');
    expect(usesModel(llm)).toBe(true);
    expect(usesModel({ ...llm, kind: 'condition', rule: '', check: 'a = 1' } as WorkflowNode)).toBe(false);
  });
});

describe('the board', () => {
  it('knows what comes before and after a step', () => {
    expect([...downstreamOf(edges, 't')].sort()).toEqual(['a', 'o', 'ok']);
    expect([...upstreamOf(edges, 'ok')].sort()).toEqual(['a', 'p', 't']);
  });
  it('reaches the whole board, a trigger and what it needs, or one step', () => {
    expect(runScope(nodes, edges).size).toBe(5);
    expect([...runScope(nodes, edges, 't')].sort()).toEqual(['a', 'o', 'ok', 'p', 't']);
    expect([...runScope(nodes, edges, 'ok')].sort()).toEqual(['o', 'ok']);
    expect([...runScope(nodes, edges, 'ok', true)]).toEqual(['ok']);
  });
  it('refuses a connection to itself, a repeat, a loop, and ends that take or give nothing', () => {
    expect(connectionProblem(nodes, edges, 'a', 'a')).toMatch(/itself/);
    expect(connectionProblem(nodes, edges, 'a', 'ok')).toMatch(/already/);
    expect(connectionProblem(nodes, edges, 'o', 'a')).toMatch(/output/i);
    expect(connectionProblem(nodes, edges, 'ok', 't')).toMatch(/input/i);
    expect(connectionProblem(nodes, [...edges, edge('ok', 'p')].slice(0, 4), 'ok', 'a')).toMatch(/loop/);
    expect(connectionProblem(nodes, edges, 'p', 'ok')).toBeNull();
  });
  it('keeps groups to the steps still there, one group per step, and drops empty ones', () => {
    const g = groupsOn([trigger, agent], [
      { id: 'g1', name: '', ids: ['t', 'gone'] },
      { id: 'g2', name: 'Twice', ids: ['t', 'a'] },
      { id: 'g3', name: '', ids: ['gone'] },
    ]);
    expect(g).toEqual([{ id: 'g1', name: '', ids: ['t'] }, { id: 'g2', name: 'Twice', ids: ['a'] }]);
  });
  it('sizes a step by its kind unless it was resized', () => {
    expect(nodeSize(prompt)).toEqual({ w: 320, h: 151 });
    expect(nodeSize({ ...prompt, w: 400 })).toEqual({ w: 400, h: 151 });
  });
  it('says why a step can\'t run', () => {
    expect(workflowNodeProblem({ ...agent, botId: undefined } as WorkflowNode, bots)).toBe('Pick a bot');
    expect(workflowNodeProblem({ ...agent, botId: 'bot_gone' } as WorkflowNode, bots)).toMatch(/removed/);
    expect(workflowNodeProblem({ ...agent, locked: true } as WorkflowNode, bots)).toMatch(/Unlock/);
    expect(workflowNodeProblem(out, bots, false)).toMatch(/input/);
    expect(workflowNodeProblem(agent, bots)).toBeNull();
  });

  it('takes a picture, clip or sound from a file step, into a bot step only', () => {
    const pic = { id: 'f_1', name: 'cat.png', mimeType: 'image/png', size: 10, url: '/files/f_1' };
    const file = { id: 'n_f', kind: 'asset', x: 0, y: 0, retries: 0, onFail: 'stop', file: pic } as WorkflowNode;
    expect(workflowNodeProblem({ ...file, file: undefined } as WorkflowNode, bots)).toBe('Choose a file');
    expect(workflowNodeProblem({ ...file, file: { ...pic, mimeType: 'application/zip' } } as WorkflowNode, bots)).toBe('Use a picture, a clip or a sound');
    expect(workflowNodeProblem(file, bots)).toBeNull();
    expect(portTypeOf(file)).toBe('image');
    expect(portTypeOf({ ...file, file: { ...pic, mimeType: 'video/mp4' } } as WorkflowNode)).toBe('video');
    expect(connectionProblem([file, agent], [], file.id, agent.id)).toBeNull();
    expect(connectionProblem([file, out], [], file.id, out.id)).not.toBeNull();
    expect(dryRunBoard([file], [], { workflow: 'w', now: 0, botName: () => undefined })[0]).toMatchObject({ status: 'done', output: 'cat.png', file: pic });
  });
});

describe('a dry run of the board', () => {
  it('walks the steps in order, each with the text it would get', () => {
    const runs = dryRunBoard(nodes, edges, { workflow: 'News', input: 'ai', now, botName: bots });
    const by = (id: string) => runs[nodes.findIndex((n) => n.id === id)]!;
    expect(by('p')).toMatchObject({ status: 'done', output: 'Topics: ai' });
    expect(by('a').sent).toContain('Find news on ai\n\nTopics: ai');
    expect(by('ok')).toMatchObject({ status: 'done', sent: 'Send it?', answer: 'approved', output: 'Scout’s reply' });
    expect(by('o')).toMatchObject({ status: 'done', sent: 'Scout’s reply' });
  });
  it('fails a step that can\'t run and skips what comes after it', () => {
    const runs = dryRunBoard(nodes.map((n) => (n.id === 'a' ? { ...n, botId: 'bot_gone' } : n)) as WorkflowNode[], edges, { workflow: 'News', now, botName: bots });
    expect(runs.map((r) => r.status)).toEqual(['done', 'done', 'failed', 'skipped', 'skipped']);
  });
});

describe('a workflow saved as a list', () => {
  it('becomes a board: its trigger, then each step joined to the one before', () => {
    const w = WorkflowSchema.parse({
      id: 'wfl_1', name: 'Old', createdAt: 1, updatedAt: 1, trigger: { kind: 'schedule', cron: '0 9 * * *' },
      steps: [{ id: 's1', kind: 'ask', botId: 'bot_1', prompt: 'Hi', passPrevious: true, retries: 1, onFail: 'stop' }, { id: 's2', kind: 'notify', text: 'Done' }],
    });
    expect(w.nodes.map((n) => n.kind)).toEqual(['trigger', 'agent', 'output']);
    expect(w.nodes[0]).toMatchObject({ trigger: { type: 'schedule', cron: '0 9 * * *' } });
    expect(w.nodes[1]).toMatchObject({ id: 's1', task: 'Hi', botId: 'bot_1', retries: 1 });
    expect(w.nodes[2]).toMatchObject({ id: 's2', message: 'Done' });
    expect(w.edges.map((e) => [e.from, e.to])).toEqual([['wfl_1-trigger', 's1'], ['s1', 's2']]);
  });
});
