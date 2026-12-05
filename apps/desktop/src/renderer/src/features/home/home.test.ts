import { describe, expect, it } from 'vitest';
import type { Bot, Message, Routine, Thread } from '@appubot/protocol';
import type { FeedItem } from '../today/todayFeed';
import { botsNow, comingUp, elapsedText, glance, greetingKey, turnState } from './home';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const bot = (id: string): Bot => ({ id, name: id }) as Bot;
const thread = (id: string, botId: string, extra: Partial<Thread> = {}): Thread =>
  ({ id, botId, status: 'idle', source: 'desktop', title: 'New thread', createdAt: NOW - 60 * MIN, updatedAt: NOW - MIN, lastActiveAt: NOW - MIN, ...extra }) as Thread;
const msg = (role: Message['role'], status: Message['status'], parts: Message['parts'], createdAt: number) => ({ role, status, parts, createdAt });
const tool = (title: string, kind: 'edit' | 'read' = 'edit') => ({ type: 'tool_call', toolCallId: title, title, kind, status: 'in_progress', content: [], locations: [{ path: `/x/${title}` }] }) as Message['parts'][number];

describe('Home: bots now', () => {
  it('reads each bot as waiting, replying, thinking, working or idle, busy first', () => {
    const bots = ['idle', 'think', 'ask', 'reply', 'work', 'approve'].map(bot);
    const threads = [
      thread('t-think', 'think', { status: 'running' }),
      thread('t-ask', 'ask', { status: 'waiting', title: 'Flights home', updatedAt: NOW - 2 * MIN }),
      thread('t-reply', 'reply', { status: 'running' }),
      thread('t-work', 'work', { status: 'running', title: 'Banners' }),
      thread('t-approve', 'approve', { status: 'running' }),
      thread('t-old', 'idle', { status: 'idle' }),
    ];
    const messages: Record<string, ReturnType<typeof msg>[]> = {
      't-think': [msg('user', 'complete', [{ type: 'text', text: 'plan' }], NOW - 3 * MIN), msg('agent', 'streaming', [{ type: 'thought', text: 'hmm' }], NOW - 3 * MIN + 1000)],
      't-reply': [msg('agent', 'streaming', [tool('a.ts', 'read'), { type: 'text', text: 'Here it is' }], NOW - 5 * MIN)],
      't-work': [msg('user', 'complete', [{ type: 'text', text: 'go' }], NOW - 18 * MIN), msg('agent', 'streaming', [tool('banner.svg')], NOW - 18 * MIN + 1000)],
    };
    const rows = botsNow({ bots, threads, messages: (id) => (messages[id] ?? []) as Message[], waiting: new Set(['t-approve']) });
    expect(rows.map((r) => [r.bot.id, r.state])).toEqual([
      ['ask', 'waiting'], ['approve', 'waiting'], ['reply', 'replying'], ['think', 'thinking'], ['work', 'working'], ['idle', 'idle'],
    ]);
    const work = rows.find((r) => r.bot.id === 'work')!;
    expect(work).toMatchObject({ threadId: 't-work', title: 'Banners', since: NOW - 18 * MIN });
    expect(work.step).toContain('banner.svg');
    // replying and thinking say it all: no step beside them, and a default title isn't shown
    const think = rows.find((r) => r.bot.id === 'think')!;
    expect(think.step).toBeUndefined();
    expect(think.title).toBeUndefined();
    expect(think.since).toBe(NOW - 3 * MIN);
    expect(rows.find((r) => r.bot.id === 'ask')).toMatchObject({ title: 'Flights home', since: NOW - 2 * MIN });
    expect(rows.find((r) => r.bot.id === 'idle')!.threadId).toBeUndefined();
  });

  it('leaves a group room out of a bot\'s state', () => {
    const rows = botsNow({ bots: [bot('b')], threads: [thread('g', 'b', { status: 'running', source: 'group' })], messages: () => [], waiting: new Set() });
    expect(rows[0]!.state).toBe('idle');
  });

  it('a running chat whose messages are not in yet reads as working, since its last activity', () => {
    const rows = botsNow({ bots: [bot('b')], threads: [thread('t', 'b', { status: 'running', lastActiveAt: NOW - 7 * MIN })], messages: () => [], waiting: new Set() });
    expect(rows[0]).toMatchObject({ state: 'working', since: NOW - 7 * MIN });
  });

  it('turns a live turn into its state', () => {
    expect(turnState(undefined)).toBe('working');
    expect(turnState([{ type: 'thought', text: '…' }])).toBe('thinking');
    expect(turnState([tool('x'), { type: 'text', text: 'Done' }])).toBe('replying');
    expect(turnState([{ type: 'text', text: 'on my way', said: true } as Message['parts'][number], tool('x')])).toBe('working');
  });
});

describe('Home: the day at a glance', () => {
  const item = (feed: FeedItem['feed'], reason: FeedItem['reason'], routine?: string) => ({ feed, reason, ...(routine ? { routine } : {}) });
  it('counts only what the page shows', () => {
    const g = glance({
      bots: [{ state: 'working' }, { state: 'thinking' }, { state: 'replying' }, { state: 'waiting' }, { state: 'idle' }],
      feed: [
        item('needs', 'error'), item('needs', 'question'), item('replies', 'unread'),
        item('info', 'finished', 'Morning brief'), item('done', 'finished'), item('done', 'finished', 'Inbox sweep'),
        // a failure marked done sits in Done today, not among the failed cards
        item('done', 'error'),
      ],
    });
    expect(g).toEqual({ running: 3, done: 3, failed: 1, routines: 2 });
  });
});

describe('Home: coming up', () => {
  const r = (id: string, nextRunAt: number | undefined, enabled = true) => ({ id, enabled, nextRunAt }) as Pick<Routine, 'enabled' | 'nextRunAt'> & { id: string };
  it('lists the routines due next, soonest first, leaving out paused ones and ones long past', () => {
    const list = comingUp([r('later', NOW + 5 * 60 * MIN), r('paused', NOW + MIN, false), r('soon', NOW + 25 * MIN), r('gone', NOW - 10 * MIN), r('none', undefined), r('now', NOW - 10_000)], NOW);
    expect(list.map((x) => x.id)).toEqual(['now', 'soon', 'later']);
  });
  it('shows at most four', () => {
    expect(comingUp(Array.from({ length: 7 }, (_, i) => r(String(i), NOW + (7 - i) * MIN)), NOW).map((x) => x.id)).toEqual(['6', '5', '4', '3']);
  });
});

describe('Home: words', () => {
  it('says how long a bot has been at it', () => {
    expect(elapsedText(NOW - 45_000, NOW)).toBe('45s');
    expect(elapsedText(NOW - 12 * MIN, NOW)).toBe('12m');
    expect(elapsedText(NOW - 65 * MIN, NOW)).toBe('1h 5m');
    expect(elapsedText(NOW + 5000, NOW)).toBe('0s');
  });
  it('greets by the hour', () => {
    expect([5, 11, 12, 17, 18, 23, 2].map(greetingKey)).toEqual(['home.morning', 'home.morning', 'home.afternoon', 'home.afternoon', 'home.evening', 'home.evening', 'home.evening']);
  });
});
