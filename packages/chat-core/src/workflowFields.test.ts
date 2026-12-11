import { describe, expect, it } from 'vitest';
import { WorkflowNodeSchema, readWorkflowNode, type WorkflowEdge, type WorkflowNode } from '@appubot/protocol';
import { checkPasses, fieldProblems, fieldTexts, inputProblems, lastJsonObject, parseCheck, parseFieldsText, readAnswer } from './workflowFields';
import { connectionProblem, dryRunBoard } from './workflows';

const node = (n: Record<string, unknown>): WorkflowNode => WorkflowNodeSchema.parse({ x: 0, y: 0, ...n });
const edge = (from: string, to: string, branch?: 'yes' | 'no'): WorkflowEdge => ({ id: `${from}-${to}`, from, to, ...(branch ? { branch } : {}) });

describe('answer fields', () => {
  it('reads the written form: types, optional, choices, and what does not read', () => {
    const { fields, problems } = parseFieldsText('priority: high | normal | low\nsummary\ncount?: number; done: yes/no\ntags: list of text\nsize: one of S, M, L');
    expect(fields.map((f) => [f.name, f.type, f.optional])).toEqual([['priority', 'choice', false], ['summary', 'text', false], ['count', 'number', true], ['done', 'boolean', false], ['tags', 'list', false], ['size', 'choice', false]]);
    expect(fields[5]!.labels).toEqual(['S', 'M', 'L']);
    expect(problems).toEqual([]);
    expect(parseFieldsText('1bad: text\nx: blob\ny: a|\nx: text').problems.map((p) => p.code)).toEqual(['name', 'type', 'labels']);
    expect(parseFieldsText('a: text\na: number').problems).toEqual([{ code: 'duplicate', name: 'a' }]);
    expect(parseFieldsText(Array.from({ length: 21 }, (_, i) => `f${i}`).join('\n')).problems).toEqual([{ code: 'many' }]);
  });

  it('takes the last JSON object in a reply and checks it against the fields', () => {
    const { fields } = parseFieldsText('priority: high|low\ncount: integer\nnote?: text');
    expect(lastJsonObject('first {"a":1} then {"b":"}"}')).toEqual({ b: '}' });
    expect(readAnswer(fields, 'Sure: {"priority":"HIGH","count":"3"}')).toEqual({ values: { priority: 'high', count: 3 } });
    expect(readAnswer(fields, '{"answer":{"priority":"low","count":1}}')).toEqual({ values: { priority: 'low', count: 1 } });
    expect(readAnswer(fields, '{"priority":"mid","count":1.5,"extra":1}')).toEqual({ problems: [{ name: 'extra', problem: 'unknown' }, { name: 'priority', problem: 'label' }, { name: 'count', problem: 'type' }] });
    expect(readAnswer(fields, 'no json')).toEqual({ problems: [{ name: 'priority, count, note', problem: 'json' }] });
  });

  it('reads a run input against a trigger’s fields, refusing keys that differ only by case', () => {
    const { fields } = parseFieldsText('title: text');
    expect(inputProblems(fields, '{"data":{"title":"Hi"}}')).toEqual({ values: { title: 'Hi' }, problems: [] });
    expect(inputProblems(fields, '{"Title":"Hi"}').problems.map((p) => p.problem)).toEqual(['unknown', 'missing']);
  });
});

describe('checks', () => {
  it('reads tests joined by and / or, and decides over values', () => {
    const c = parseCheck('priority = high and count > 2 or urgent or title contains "refund"')!;
    expect(c.map((g) => g.map((x) => x.op))).toEqual([['=', '>'], ['set'], ['contains']]);
    expect(checkPasses(c, { priority: 'High', count: 3 })).toBe(true);
    expect(checkPasses(c, { priority: 'high', count: 1 })).toBe(false);
    expect(checkPasses(c, { urgent: true })).toBe(true);
    expect(checkPasses(c, { title: 'A Refund please' })).toBe(true);
    expect(checkPasses(parseCheck('not done')!, {})).toBe(true);
    expect(checkPasses(parseCheck('tags > 1')!, { tags: ['a', 'b'] })).toBe(true);
    expect(parseCheck('= high')).toBeNull();
    expect(parseCheck('a and')).toBeNull();
  });
});

describe('field paths', () => {
  const tr = node({ id: 't', kind: 'trigger', trigger: { type: 'manual' } });
  const a = node({ id: 'a', kind: 'agent', botId: 'b', task: 'x', answer: 'priority: high|low\ncount: number' });
  it('flags fields no step gives, tests that do not suit, and a check that does not read', () => {
    const c = node({ id: 'c', kind: 'condition', check: 'priority = mid and missing' });
    expect(fieldProblems([tr, a, c], [edge('t', 'a'), edge('a', 'c')], 'c').map((p) => p.code)).toEqual(['test', 'missing']);
    const bad = node({ id: 'c', kind: 'condition', check: 'priority =' });
    expect(fieldProblems([tr, a, bad], [edge('t', 'a'), edge('a', 'c')], 'c').map((p) => p.code)).toEqual(['check']);
  });
  it('flags a way through a condition that gives no value, and two steps that give one in the same run', () => {
    const c = node({ id: 'c', kind: 'condition', rule: 'urgent?' });
    const y = node({ id: 'y', kind: 'agent', botId: 'b', task: 'x', answer: 'note: text' });
    const out = node({ id: 'o', kind: 'output', message: 'Note: {{note}}' });
    const nodes = [tr, c, y, out];
    expect(fieldProblems(nodes, [edge('t', 'c'), edge('c', 'y', 'yes'), edge('y', 'o'), edge('c', 'o', 'no')], 'o')).toEqual([{ code: 'path', name: 'note' }]);
    const z = node({ id: 'z', kind: 'agent', botId: 'b', task: 'x', answer: 'note: text' });
    expect(fieldProblems([...nodes, z], [edge('t', 'y'), edge('t', 'z'), edge('y', 'o'), edge('z', 'o')], 'o')).toEqual([{ code: 'repeated', name: 'note' }]);
    expect(fieldProblems([...nodes, z], [edge('t', 'c'), edge('c', 'y', 'yes'), edge('c', 'z', 'no'), edge('y', 'o'), edge('z', 'o')], 'o')).toEqual([]);
  });
  it('fills text and lists quoted for a model, plain for a person, through a condition', () => {
    const c = node({ id: 'c', kind: 'condition', check: 'count > 1' });
    const values = (id: string) => (id === 'a' ? { priority: 'high', count: 2 } : undefined);
    expect(fieldTexts([tr, a, c], [edge('a', 'c')], 'c', values, true)).toEqual({ priority: 'high', count: '2' });
    const n = node({ id: 'n', kind: 'agent', botId: 'b', task: '{{priority}}', answer: 'who: text' });
    expect(fieldTexts([n, a], [edge('n', 'a')], 'a', () => ({ who: 'Ada' }), true)).toEqual({ who: '"Ada"' });
  });
});

describe('conditions on the board', () => {
  const tr = node({ id: 't', kind: 'trigger', trigger: { type: 'manual' } });
  const a = node({ id: 'a', kind: 'agent', botId: 'b', task: 'x', answer: 'count: number' });
  const c = node({ id: 'c', kind: 'condition', check: 'count >= 0' });
  const yes = node({ id: 'y', kind: 'output', message: 'big' });
  const no = node({ id: 'n', kind: 'output', message: 'small' });
  it('only a condition joins by yes or no, and always does', () => {
    expect(connectionProblem([a, c], [], 'a', 'c', 'yes')).toBe('Only a condition has yes and no');
    expect(connectionProblem([c, yes], [], 'c', 'y')).toBe('Connect from yes or no');
    expect(connectionProblem([c, yes], [edge('c', 'y', 'yes')], 'c', 'y', 'yes')).toBe('These are already connected');
    expect(connectionProblem([c, yes], [], 'c', 'y', 'no')).toBeNull();
  });
  it('a dry run takes the way the check gives and skips the other', () => {
    const runs = dryRunBoard([tr, a, c, yes, no], [edge('t', 'a'), edge('a', 'c'), edge('c', 'y', 'yes'), edge('c', 'n', 'no')], { workflow: 'W', now: 0, botName: () => 'Ada' });
    expect(runs.map((r) => r.status)).toEqual(['done', 'done', 'done', 'done', 'skipped']);
    expect(runs[2]!.branch).toBe('yes');
  });
});

describe('steps from a newer app', () => {
  it('keeps an unknown kind whole and gives it back as it was once known', () => {
    const raw = { id: 's1', kind: 'video', x: 10, y: 20, name: 'Clip', length: 6, prompt: 'waves' };
    const read = WorkflowNodeSchema.parse(raw);
    expect(read.kind).toBe('unknown');
    expect(read).toMatchObject({ id: 's1', x: 10, y: 20, name: 'Clip', raw });
    const again = WorkflowNodeSchema.parse(JSON.parse(JSON.stringify(read)));
    expect(again).toEqual(read);
  });
  it('keeps settings it does not know in more, and a newer value of a known setting as a newer step', () => {
    const read = WorkflowNodeSchema.parse({ id: 's', kind: 'prompt', x: 0, y: 0, text: 'hi', tone: 'warm' });
    expect(read).toMatchObject({ kind: 'prompt', text: 'hi', more: { tone: 'warm' } });
    expect(WorkflowNodeSchema.parse(JSON.parse(JSON.stringify(read)))).toEqual(read);
    expect(WorkflowNodeSchema.parse({ id: 't', kind: 'trigger', x: 0, y: 0, trigger: { type: 'webhook' } }).kind).toBe('unknown');
    expect(readWorkflowNode({ kind: 'unknown', id: 'u', x: 5, y: 6, raw: { id: 'u', kind: 'prompt', x: 0, y: 0, text: 'x' } })).toEqual({ id: 'u', kind: 'prompt', x: 5, y: 6, text: 'x' });
  });
});
