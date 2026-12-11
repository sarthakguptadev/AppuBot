import { describe, expect, it } from 'vitest';
import type { WorkflowNode } from '@appubot/protocol';
import { decodeWorkflowFile, encodeWorkflowFile, looksSecret, matchBots, workflowFileName, workflowFromFile } from './workflowFile';

const nodes = [
  { id: 't', kind: 'trigger', x: 0, y: 0, trigger: { type: 'schedule', cron: '0 9 * * *' } },
  { id: 'a', kind: 'agent', x: 400, y: 0, botId: 'bot_ada_123', task: 'Sum up the news', name: 'Brief' },
  { id: 'b', kind: 'agent', x: 800, y: 0, botId: 'bot_ada_123', task: 'Shorten it' },
] as unknown as WorkflowNode[];
const w = { name: 'Morning', nodes, edges: [{ id: 'e1', from: 't', to: 'a' }, { id: 'e2', from: 'a', to: 'b' }], groups: [], annotations: [], strokes: [] };
const names: Record<string, string> = { bot_ada_123: 'Ada' };
const encode = (x = w) => encodeWorkflowFile(x, { appVersion: '1.4.0', botName: (id) => names[id] });

describe('workflow files', () => {
  it('writes each bot by name, once, and reads the file back', () => {
    const out = encode();
    if (!out.ok) throw new Error('refused');
    expect(out.name).toBe('Morning.appubot-workflow.json');
    expect(out.text).not.toContain('bot_ada_123');
    const back = decodeWorkflowFile(out.text, '1.4.0');
    if (!back.ok) throw new Error(back.problem.kind);
    expect(back.file.bots).toEqual({ 'bot-1': { kind: 'bot', name: 'Ada' } });
    expect(back.file.nodes.filter((n) => n.kind === 'agent').map((n) => (n as { botId?: string }).botId)).toEqual(['bot-1', 'bot-1']);
  });

  it('matches bots by name on import and leaves the rest to choose', () => {
    const out = encode();
    const back = out.ok ? decodeWorkflowFile(out.text, '1.4.0') : null;
    if (!back?.ok) throw new Error('unreadable');
    expect(matchBots(back.file, [{ id: 'bot_here', name: ' ada ' }])).toEqual({ 'bot-1': 'bot_here' });
    expect(matchBots(back.file, [{ id: 'x', name: 'Ada' }, { id: 'y', name: 'ada' }])).toEqual({});
    const made = workflowFromFile(back.file, {});
    expect(made.nodes.some((n) => n.kind === 'agent' && 'botId' in n)).toBe(false);
    expect(workflowFromFile(back.file, { 'bot-1': 'bot_here' }).nodes.filter((n) => n.kind === 'agent').every((n) => (n as { botId?: string }).botId === 'bot_here')).toBe(true);
  });

  it('refuses to export what looks like a secret, naming each step and field', () => {
    const leaky = { ...w, nodes: [...nodes.slice(0, 2), { ...nodes[2]!, task: `Use the key sk-${'x'.repeat(30)} to call it` } as WorkflowNode] };
    expect(encode(leaky)).toEqual({ ok: false, problem: { kind: 'secret', fields: [{ node: 'b', step: 'agent', field: 'task' }] } });
    expect(looksSecret('password: hunter22hunter')).toBe(true);
    expect(looksSecret('Sum up the news')).toBe(false);
  });

  it('carries the notes, text, shapes and ink on the board, and checks the notes for secrets too', () => {
    const note = { id: 'm1', kind: 'note', x: 0, y: 300, text: 'Ask Priya first' } as const;
    const ink = { id: 's1', pen: 'pen', width: 2, points: [0, 0, 10, 10] } as const;
    const out = encodeWorkflowFile({ ...w, annotations: [note as never], strokes: [ink as never] }, { appVersion: '1.4.0', botName: (id) => names[id] });
    if (!out.ok) throw new Error('refused');
    const back = decodeWorkflowFile(out.text, '1.4.0');
    if (!back.ok) throw new Error(back.problem.kind);
    expect(back.file.annotations.map((a) => a.id)).toEqual(['m1']);
    expect(workflowFromFile(back.file, {}).strokes.map((x) => x.id)).toEqual(['s1']);
    const leaky = encodeWorkflowFile({ ...w, annotations: [{ ...note, text: 'password: hunter22hunter' } as never], strokes: [] }, { appVersion: '1.4.0', botName: (id) => names[id] });
    expect(leaky).toEqual({ ok: false, problem: { kind: 'secret', fields: [{ node: 'm1', step: 'note', field: 'text' }] } });
  });

  it('says why a file can\'t be read: not a workflow, damaged, or from a newer app', () => {
    expect(decodeWorkflowFile('hello', '1.0.0')).toEqual({ ok: false, problem: { kind: 'not-file' } });
    expect(decodeWorkflowFile('{"format":"other"}', '1.0.0')).toEqual({ ok: false, problem: { kind: 'not-file' } });
    expect(decodeWorkflowFile('{"format":"appubot.workflow","version":1,"name":"","nodes":[]}', '1.0.0')).toEqual({ ok: false, problem: { kind: 'invalid' } });
    expect(decodeWorkflowFile('{"format":"appubot.workflow","version":2,"minAppVersion":"9.1.0","name":"X","nodes":[]}', '1.0.0')).toEqual({ ok: false, problem: { kind: 'newer', minAppVersion: '9.1.0', steps: [] } });
    expect(decodeWorkflowFile('{"format":"appubot.workflow","version":1,"minAppVersion":"0.9.0","name":"X","nodes":[{"id":"q","kind":"teleport","x":0,"y":0}]}', '1.0.0')).toEqual({ ok: false, problem: { kind: 'newer', minAppVersion: null, steps: ['teleport'] } });
  });

  it('makes a safe file name', () => {
    expect(workflowFileName('a/b: c?')).toBe('a-b- c-.appubot-workflow.json');
    expect(workflowFileName('  ')).toBe('workflow.appubot-workflow.json');
  });
});
