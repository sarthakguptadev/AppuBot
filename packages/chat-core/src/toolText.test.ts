import { describe, expect, it } from 'vitest';
import { sentenceText, toolSentence, type ToolCallPart } from './toolText';

const call = (title: string, rawInput: Record<string, unknown> = {}): ToolCallPart => ({ type: 'tool_call', toolCallId: 'b', title, kind: 'other', status: 'completed', content: [], locations: [], rawInput });
const say = (t: ToolCallPart, running = false) => sentenceText(toolSentence(t, running));

describe('bot tool sentences', () => {
  it('says whose profile a bot looked at or changed, and what changed', () => {
    expect(say(call('List bots'))).toBe('Listed the bots');
    expect(say(call('List bots'), true)).toBe('Listing the bots');
    expect(say(call('Look at a bot'))).toBe('Looked at its profile');
    expect(say(call('Look at a bot', { bot_id: 'bot_2' }), true)).toBe('Looking at a bot');
    expect(say(call('Update a bot', { job: 'Books' }))).toBe('Updated its job');
    expect(say(call('Update a bot', { job: 'Books', instructions: 'You…' }), true)).toBe('Updating its job and instructions');
    expect(say(call('Update a bot', { bot_id: 'bot_2', name: 'Munshi', color: '#FF7A1F', shape: 'hex', model_id: 'm1' }))).toBe('Updated a bot’s name, look and model');
    expect(say(call('Update a bot'))).toBe('Updated its profile');
    expect(say(call('Read a bot’s chat'))).toBe('Read its own chat');
    expect(say(call('Read a bot’s chat', { bot_id: 'bot_2' }), true)).toBe('Reading a bot’s chat');
  });
});
