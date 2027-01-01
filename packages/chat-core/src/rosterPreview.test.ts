import { describe, expect, it } from 'vitest';
import { chatPreview, messagePreview, type Message } from '@appubot/protocol';
import { rosterPreview } from './roster';

const msg = (parts: Message['parts']): Message => ({ id: 'm', threadId: 't', role: 'agent', parts, status: 'complete', createdAt: 1, updatedAt: 1 } as Message);

describe('previews never name a tool', () => {
  it('a turn that only ran a tool has no line of its own', () => {
    expect(messagePreview(msg([{ type: 'tool_call', id: 'c', title: 'ToolSearch', kind: 'other', status: 'completed' } as never]))).toBe('');
    expect(messagePreview(msg([{ type: 'tool_call', id: 'c', title: 'ToolSearch', kind: 'other', status: 'completed' } as never, { type: 'text', text: 'Found it.' } as never]))).toBe('Found it.');
  });
  it('a reply that used tools is read by what it ended on, not by what it wrote or sent while working', () => {
    const tool = { type: 'tool_call', id: 'c', title: 'Run the report', kind: 'execute', status: 'completed' } as never;
    const note = { type: 'text', text: 'On it: pulling the three reports.', said: true } as never;
    const text = (t: string) => ({ type: 'text', text: t }) as never;
    expect(messagePreview(msg([text('Let me look.'), note, tool, text('October came to ₹70,550.')]))).toBe('October came to ₹70,550.');
    // still working, or ended on a tool call: the last thing it wrote, else what it sent
    expect(messagePreview(msg([text('Let me look.'), note, tool, text('Building the PDF now.'), tool]))).toBe('Building the PDF now.');
    expect(messagePreview(msg([note, tool]))).toBe('On it: pulling the three reports.');
    // no tools: its words as before, without what it sent along the way
    expect(messagePreview(msg([text('Sent to Priya.'), { type: 'text', text: 'One more thing.', said: true } as never]))).toBe('Sent to Priya.');
    expect(messagePreview(msg([text('Part one.'), text('Part two.')]))).toBe('Part one. Part two.');
    // your own message is read whole
    expect(messagePreview({ ...msg([text('first'), text('second')]), role: 'user' } as Message)).toBe('first second');
  });
  it('one saved by a computer from before reads as the bot’s job', () => {
    expect(rosterPreview({ job: 'Keeps my inbox tidy' }, { lastMessagePreview: '⚙ ToolSearch' }, null)).toBe('Keeps my inbox tidy');
    expect(rosterPreview({ job: '' }, { lastMessagePreview: '⚙ ToolSearch' }, 'working')).toBe('Working…');
    expect(rosterPreview({ job: '' }, { lastMessagePreview: 'Done ⚙' }, null)).toBe('Done ⚙');
  });
  it('a bot’s NO_REPLY, and an answer cut off by a quit, are never its words', () => {
    const text = (t: string) => ({ type: 'text', text: t }) as never;
    expect(messagePreview(msg([text('NO_REPLY')]))).toBe('');
    expect(messagePreview(msg([text('The rent is paid.'), text('**NO_REPLY**')]))).toBe('The rent is paid.');
    expect(messagePreview({ ...msg([text('NO_REPLY')]), role: 'user' } as Message)).toBe('NO_REPLY');
    for (const saved of ['NO_REPLY', 'Error: Session closed', '오류: Session closed', 'Session closed'])
      expect(rosterPreview({ job: 'Keeps my accounts' }, { lastMessagePreview: saved }, null), saved).toBe('Keeps my accounts');
    for (const said of ['The bank sent no reply.', 'I saw “session closed” in the log.', 'Error: Out of credits'])
      expect(rosterPreview({ job: '' }, { lastMessagePreview: said }, null)).toBe(said);
    // the chat's line is its last message that has one, never a routine's prompt
    const prompt = { ...msg([text('Check the bank')]), role: 'user', via: 'routine' } as Message;
    expect(chatPreview([msg([text('The rent is paid.')]), prompt, msg([text('NO_REPLY')])])).toBe('The rent is paid.');
    expect(chatPreview([prompt])).toBe('');
  });
});
