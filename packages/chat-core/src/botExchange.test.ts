import { describe, expect, it } from 'vitest';
import { readBotExchange } from './botExchange';
import { isBotExchange, layoutTurn } from './turn';
import type { ToolCallPart } from './toolText';

const call = (o: Partial<ToolCallPart>): ToolCallPart => ({ type: 'tool_call', toolCallId: 'c1', title: 'mcp__appubot__message_bot', kind: 'other', status: 'completed', content: [], locations: [], rawInput: { bot: 'Ledger', text: 'Totals?' }, ...o } as ToolCallPart);

describe('bot exchanges', () => {
  it('reads who it went to, what was said and the answer', () => {
    const x = readBotExchange(call({ content: [{ type: 'text', text: 'Ledger replied:\n42 €' }] as ToolCallPart['content'] }));
    expect(x).toMatchObject({ to: 'Ledger', text: 'Totals?', state: 'answered', replies: [{ name: 'Ledger', text: '42 €' }] });
  });
  it('is under way, sent, or failed', () => {
    expect(readBotExchange(call({ status: 'in_progress' })).state).toBe('working');
    expect(readBotExchange(call({ content: [{ type: 'text', text: 'Sent to Ledger. AppuBot wakes you…' }] as ToolCallPart['content'] })).state).toBe('sent');
    expect(readBotExchange(call({ status: 'failed', content: [{ type: 'text', text: 'Error: No bot' }] as ToolCallPart['content'] }))).toMatchObject({ state: 'failed', error: 'No bot' });
  });
  it('reads every bot\'s answers to a message to all', () => {
    const x = readBotExchange(call({ title: 'mcp__appubot__message_bots', rawInput: { text: 'Status?' }, content: [{ type: 'text', text: '## Ledger\nAll good\n\n## Scout\n(still working: no reply within the wait)' }] as ToolCallPart['content'] }));
    expect(x.to).toBeNull();
    expect(x.replies.map((r) => r.name)).toEqual(['Ledger', 'Scout']);
    expect(x.state).toBe('answered');
  });
  it('is part of the reply, not of the work', () => {
    const p = call({});
    expect(isBotExchange(p)).toBe(true);
    const L = layoutTurn([p, { type: 'text', text: 'Done' }]);
    expect(L.hasWork).toBe(false);
  });
});
