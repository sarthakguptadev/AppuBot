import { describe, expect, it } from 'vitest';
import type { WorkflowNode } from '@appubot/protocol';
import { WORKFLOW_FILE_ASSET_MAX_BYTES, decodeWorkflowFile, encodeWorkflowFile, fileUploads, looksSecret, matchBots, workflowFileName, workflowFiles, workflowFromFile } from './workflowFile';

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

  it('carries the files its file steps hold, once each, and puts them back on the copy\'s steps', () => {
    const logo = { id: 'f_logo', name: 'logo.png', mimeType: 'image/png', size: 3, url: '/files/f_logo', path: '/Users/ada/logo.png' };
    const files = [
      { id: 'p1', kind: 'asset', x: 0, y: 400, file: logo, name: 'Logo' },
      { id: 'p2', kind: 'asset', x: 400, y: 400, file: logo },
      { id: 'p3', kind: 'asset', x: 800, y: 400 },
    ] as unknown as WorkflowNode[];
    const board = { ...w, nodes: [...nodes, ...files] };
    expect(workflowFiles(board.nodes).map((f) => f.id)).toEqual(['f_logo']);
    const out = encodeWorkflowFile(board, { appVersion: '1.4.0', botName: (id) => names[id], files: { f_logo: 'iVBO' } });
    if (!out.ok) throw new Error(out.problem.kind);
    expect(out.text).not.toContain('/files/f_logo');
    expect(out.text).not.toContain('/Users/ada');
    const back = decodeWorkflowFile(out.text, '1.4.0');
    if (!back.ok) throw new Error(back.problem.kind);
    expect(back.file.assets).toEqual({ 'file-1': { name: 'logo.png', type: 'image/png', data: 'iVBO' } });
    expect(fileUploads(back.file)).toEqual([{ key: 'file-1', asset: { name: 'logo.png', type: 'image/png', data: 'iVBO' } }]);
    const here = { id: 'f_new', name: 'logo.png', mimeType: 'image/png', size: 3, url: '/files/f_new' };
    const made = workflowFromFile(back.file, {}, { 'file-1': here }).nodes.filter((n) => n.kind === 'asset');
    expect(made.map((n) => (n as { file?: { id: string } }).file?.id)).toEqual(['f_new', 'f_new', undefined]);
    expect(workflowFromFile(back.file, {}).nodes.filter((n) => n.kind === 'asset').every((n) => !(n as { file?: unknown }).file)).toBe(true);
  });

  it('refuses a file step whose file couldn\'t be read or is too large, naming the step', () => {
    const big = { id: 'p1', kind: 'asset', x: 0, y: 0, name: 'Clip', file: { id: 'f_big', name: 'clip.mp4', mimeType: 'video/mp4', size: WORKFLOW_FILE_ASSET_MAX_BYTES + 1, url: '/files/f_big' } } as unknown as WorkflowNode;
    const read = { id: 'p2', kind: 'asset', x: 0, y: 0, file: { id: 'f_gone', name: 'a.png', mimeType: 'image/png', size: 3, url: '/files/f_gone' } } as unknown as WorkflowNode;
    const enc = (n: WorkflowNode, files: Record<string, string | null>) => encodeWorkflowFile({ ...w, nodes: [n] }, { appVersion: '1.4.0', botName: () => undefined, files });
    expect(enc(big, { f_big: 'AAAA' })).toEqual({ ok: false, problem: { kind: 'asset-too-large', steps: ['Clip'] } });
    expect(enc(read, { f_gone: null })).toEqual({ ok: false, problem: { kind: 'asset-missing', steps: ['asset'] } });
  });

  it('makes a safe file name', () => {
    expect(workflowFileName('a/b: c?')).toBe('a-b- c-.appubot-workflow.json');
    expect(workflowFileName('  ')).toBe('workflow.appubot-workflow.json');
  });
});
