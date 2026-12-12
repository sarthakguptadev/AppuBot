import { describe, expect, it } from 'vitest';
import type { WorkflowNode, WorkflowTrigger } from '@appubot/protocol';
import { listensTo, originProblem, sendProblem } from './workflowSend';

const msg = { service: 'slack' as const, via: 'sl_a', conv: 'C1', text: 'Need HELP with billing' };
const out = (o: Partial<Extract<WorkflowNode, { kind: 'output' }>>) => ({ id: 'o', kind: 'output', x: 0, y: 0, retries: 0, onFail: 'stop', target: 'notify', title: '', message: '', ...o }) as Extract<WorkflowNode, { kind: 'output' }>;

describe('message triggers', () => {
  it('start on the service and account named, in the chat if one is named, with the text looked for in any case', () => {
    expect(listensTo({ type: 'slack', via: 'sl_a' }, msg)).toBe(true);
    expect(listensTo({ type: 'message', via: 'sl_a', contains: 'help' }, msg)).toBe(true);
    expect(listensTo({ type: 'discord', via: 'sl_a' }, msg)).toBe(false);
    expect(listensTo({ type: 'slack' }, msg)).toBe(false);
    expect(listensTo({ type: 'slack', via: 'sl_a', conv: 'C2' }, msg)).toBe(false);
    expect(listensTo({ type: 'slack', via: 'sl_a', contains: 'refund' }, msg)).toBe(false);
    expect(listensTo({ type: 'manual' } as WorkflowTrigger, msg)).toBe(false);
  });
  it('on Discord, only from someone with the role named', () => {
    const dm = { service: 'discord' as const, via: 'dc_a', conv: 'C1', text: 'deploy', roles: ['r_ops'] };
    expect(listensTo({ type: 'discord', via: 'dc_a', role: 'r_ops' }, dm)).toBe(true);
    expect(listensTo({ type: 'discord', via: 'dc_a', role: 'r_admin' }, dm)).toBe(false);
    expect(listensTo({ type: 'discord', via: 'dc_a', role: 'r_ops' }, { ...dm, roles: undefined })).toBe(false);
    expect(listensTo({ type: 'discord', via: 'dc_a' }, { ...dm, roles: undefined })).toBe(true);
  });
});

describe('send steps', () => {
  it('need what the target needs', () => {
    const bot = (id: string) => (id === 'b1' ? 'Ada' : undefined);
    expect(sendProblem(out({ target: 'file' }), bot)).toBe('Choose a file');
    expect(sendProblem(out({ target: 'file', path: 'notes.txt' }), bot)).toBe('Use a full path');
    expect(sendProblem(out({ target: 'file', path: '~/notes.txt' }), bot)).toBeNull();
    expect(sendProblem(out({ target: 'chat', botId: 'b2' }), bot)).toBe('That bot was removed. Pick another');
    expect(sendProblem(out({ target: 'slack', action: 'post', via: 'sl_a' }), bot)).toBe('Choose a chat');
    expect(sendProblem(out({ target: 'slack', action: 'post' }), bot)).toBe('Choose an account');
    expect(sendProblem(out({ target: 'slack', action: 'reply' }), bot)).toBeNull();
  });
  it('reply only after a message trigger of the same service', () => {
    const tr = (type: WorkflowTrigger['type']) => ({ id: 't', kind: 'trigger', x: 0, y: 0, retries: 0, onFail: 'stop', trigger: { type } }) as WorkflowNode;
    const reply = out({ target: 'slack', action: 'reply' });
    expect(originProblem([tr('slack'), reply], 'o', new Set(['t']))).toBeNull();
    expect(originProblem([tr('message'), reply], 'o', new Set(['t']))).toBeNull();
    expect(originProblem([tr('telegram'), reply], 'o', new Set(['t']))).toBe('Reply and react need a run a message started');
    expect(originProblem([tr('slack'), reply], 'o', new Set())).toBe('Reply and react need a run a message started');
  });
});
