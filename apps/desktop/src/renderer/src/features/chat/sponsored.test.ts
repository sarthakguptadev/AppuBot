import { describe, expect, it } from 'vitest';
import type { Bot, Message, Part, Thread } from '@appubot/protocol';
import { QUESTION_MAX, questionOf, sponsoredAsk } from './sponsored';

const msg = (id: string, role: 'user' | 'agent', text: string, more: Partial<Message> = {}): Message => ({ id, threadId: 't', role, parts: [{ type: 'text', text }], status: 'complete', via: 'desktop', createdAt: 1, updatedAt: 1, ...more }) as Message;
const ask = (list: Message[], o: { thread?: Partial<Thread>; bot?: Partial<Bot> } = {}) => sponsoredAsk({
  thread: { id: 't', source: 'desktop', ...o.thread } as Thread, bot: { id: 'b', name: 'Scout', ...o.bot } as Bot,
  ids: list.map((m) => m.id), byId: Object.fromEntries(list.map((m) => [m.id, m])), botNames: ['Scout'],
});
const hi = msg('u', 'user', 'What is a good standing desk?');
const yes = msg('a', 'agent', 'Your mail from ada@acme.test says the Uplift.');

describe('a sponsored card', () => {
  it('sits under a finished reply and is told the person’s own message alone', () => {
    expect(ask([hi, yes])).toEqual({ id: 'a', question: 'What is a good standing desk?' });
  });

  it('never sits under a hello, a question, a failure, a notice, another bot’s answer or your own message', () => {
    expect(ask([yes])).toBeNull();
    expect(ask([hi])).toBeNull();
    expect(ask([hi, yes, msg('u2', 'user', 'Thanks a lot')])).toBeNull();
    for (const status of ['streaming', 'cancelled', 'error'] as const) expect(ask([hi, { ...yes, status }])).toBeNull();
    expect(ask([hi, { ...yes, via: 'system' }])).toBeNull();
    expect(ask([hi, { ...yes, from: { botId: 'x', name: 'Atlas' } }])).toBeNull();
    expect(ask([hi, { ...yes, parts: [] }])).toBeNull();
    const question = { type: 'question', questionId: 'q', question: 'Which one?', options: [] } as Part;
    expect(ask([hi, { ...yes, parts: [...yes.parts, question] }])).toBeNull();
    expect(ask([hi, { ...yes, parts: [...yes.parts, { type: 'system', level: 'error', text: 'x' } as Part] }])).toBeNull();
  });

  it('never in a routine, a room, a workflow, a messaging app’s chat or a bot others read', () => {
    expect(ask([{ ...hi, via: 'routine' }, yes])).toBeNull();
    expect(ask([{ ...hi, via: 'bot' }, yes])).toBeNull();
    expect(ask([hi, yes], { thread: { source: 'group' } })).toBeNull();
    expect(ask([hi, yes], { thread: { source: 'channel' } })).toBeNull();
    expect(ask([hi, yes], { thread: { workflow: { id: 'w' } } as unknown as Partial<Thread> })).toBeNull();
    expect(ask([hi, yes], { bot: { shared: true } })).toBeNull();
  });

  it('never after a message with what looks like a secret, also when a later one was answered with it', () => {
    const secret = msg('s', 'user', 'my password: hunter2hunter2');
    expect(ask([secret, yes])).toBeNull();
    expect(ask([secret, hi, yes])).toBeNull();
  });

  it('never while a recent message of the person’s is about something sensitive, whatever they ask since', () => {
    const ill = msg('i', 'user', 'I have HIV, which doctor should I see?');
    const turns = (n: number) => Array.from({ length: n }, (_, i) => [msg(`u${i}`, 'user', 'And a good chair?'), msg(`a${i}`, 'agent', 'This one.')]).flat();
    expect(ask([ill, yes])).toBeNull();
    expect(ask([ill, msg('a0', 'agent', 'A clinic.'), hi, yes])).toBeNull();
    expect(ask([ill, yes, ...turns(19)])).toBeNull();
    expect(ask([ill, yes, ...turns(20)])).not.toBeNull();
    // the bot's own words don't count
    expect(ask([hi, msg('a0', 'agent', 'Ask your doctor.'), msg('u2', 'user', 'And a good chair?'), yes])).not.toBeNull();
  });

  it('never with a file or a voice message that says so', () => {
    const file = (name: string) => ({ type: 'file', file: { id: 'f', name, mimeType: 'application/pdf', size: 1, url: '/files/f' } }) as Part;
    expect(ask([{ ...hi, parts: [...hi.parts, file('blood test 2026.pdf')] }, yes])).toBeNull();
    expect(ask([{ ...hi, parts: [...hi.parts, file('desks.pdf')] }, yes])).not.toBeNull();
    const voice = { type: 'voice', file: { id: 'v', name: 'voice.webm', mimeType: 'audio/webm', size: 1, url: '/files/v' }, durationMs: 1, kind: 'recording', transcript: 'My son is sick' } as Part;
    expect(ask([{ ...hi, parts: [...hi.parts, voice] }, yes])).toBeNull();
  });

  it('never under an answer its AI says it refused', () => {
    expect(ask([hi, { ...yes, stopReason: 'refusal' }])).toBeNull();
    expect(ask([hi, { ...yes, stopReason: 'end_turn' }])).not.toBeNull();
  });
});

describe('what of a message is passed on', () => {
  it('leaves out quotes of the bot, code, links, addresses, paths, long numbers and bots’ names', () => {
    expect(questionOf('> The invoice from Acme is 4,000\n\nExplain this simply')).toBe('Explain this simply');
    expect(questionOf('Fix this\n```\nconst key = 1\n```\nplease')).toBe('Fix this please');
    expect(questionOf('Write to ada@acme.test about https://acme.test/x?token=1 today')).toBe('Write to about today');
    expect(questionOf('Call +49 170 1234567 or read ~/Documents/tax/2026.pdf now')).toBe('Call or read now');
    expect(questionOf('@Scout and Scout, find a desk', ['Scout'])).toBe('and , find a desk');
    expect(questionOf('Scouting trips in 2026', ['Scout'])).toBe('Scouting trips in 2026');
    expect(questionOf('क्या आप एक मेज़ ढूँढ सकते हैं')).toBe('क्या आप एक मेज़ ढूँढ सकते हैं');
  });
  it('is short, whole words, and nothing when little is left', () => {
    const out = questionOf('standing desk '.repeat(200));
    expect(out.length).toBeLessThanOrEqual(QUESTION_MAX);
    expect(out.endsWith('desk') || out.endsWith('standing')).toBe(true);
    expect(questionOf('> only a quote')).toBe('');
    expect(questionOf('ok')).toBe('');
  });
});
