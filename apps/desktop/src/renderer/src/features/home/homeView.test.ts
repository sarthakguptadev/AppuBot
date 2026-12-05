/**
 * The Home page as it renders: the day's numbers over it, Bots with each one's state, Done today, Model usage,
 * Coming up and the computer, each from the store, and quiet when there is nothing to show.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Message, ProviderLimits, Routine, Thread } from '@appubot/protocol';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// a server render reads a store's first state: read this one as the test sets it
vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});

// a reply's markdown is the chat's own (tested there): plain text here
vi.mock('../chat/Markdown', async () => { const { createElement: h } = await import('react'); return { ChatMarkdown: ({ text }: { text: string }) => h('p', null, text) }; });

const MIN = 60_000;

describe('the Home page', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, innerWidth: 1280, location: { search: '' } }; });
  const { setState, getState } = await import('../../lib/store');
  const { HomeView } = await import('./HomeView');
  const render = () => renderToStaticMarkup(createElement(HomeView));
  const now = Date.now();
  const bot = (id: string, name: string): Bot => ({ ...getState().bots[0], id, slug: id, name, color: '#3B82F6', shape: 'circle', job: '', chief: false, pinned: false, createdAt: now - 86_400_000 }) as Bot;
  const thread = (id: string, botId: string, title: string, extra: Partial<Thread> = {}): Thread =>
    ({ id, botId, title, status: 'idle', source: 'desktop', createdAt: now - 3 * 60 * MIN, updatedAt: now - 30 * MIN, lastActiveAt: now - 31 * MIN, lastMessagePreview: 'Done.', ...extra }) as Thread;
  const convo = (threadId: string, messages: Partial<Message>[]) => ({
    ids: messages.map((m) => m.id!), byId: Object.fromEntries(messages.map((m) => [m.id!, { threadId, via: 'desktop', updatedAt: m.createdAt, ...m } as Message])), loaded: true, loading: false, hasMore: false,
  });
  const routine = (id: string, botId: string, name: string, extra: Partial<Routine>): Routine =>
    ({ id, botId, name, prompt: name, schedule: '0 8 * * *', enabled: true, deliverTo: 'thread', createdAt: now - 86_400_000, updatedAt: now, ...extra }) as Routine;
  const limits: ProviderLimits[] = [{
    providerId: 'claude-code', status: 'ok', plan: 'Max', updatedAt: now, source: 'claude',
    windows: [
      { id: 'five_hour', label: '5-hour', minutes: 300, usedPercent: 38, resetsAt: now + 190 * MIN, scope: { kind: 'all' } },
      { id: 'seven_day', label: 'Week', minutes: 10080, usedPercent: 19, resetsAt: now + 5 * 1440 * MIN, scope: { kind: 'all' } },
    ],
  } as ProviderLimits];

  const busy = () => {
    const bots = [bot('nova', 'Nova'), bot('pixel', 'Pixel'), bot('juno', 'Juno'), bot('echo', 'Echo')];
    const done = Array.from({ length: 7 }, (_, i) => thread(`t_done${i}`, 'echo', `Finished task ${i}`, { updatedAt: now - (40 + i) * MIN, lastActiveAt: now - (41 + i) * MIN }));
    setState({
      hydrated: true,
      bots,
      threads: [
        thread('t_nova', 'nova', 'Plan next week', { status: 'running', updatedAt: now - 10_000 }),
        thread('t_pixel', 'pixel', 'Banners for the launch', { status: 'running', updatedAt: now - 5000 }),
        thread('t_juno', 'juno', 'Flights home', { status: 'waiting', updatedAt: now - 2 * MIN, lastMessagePreview: 'Aisle or window?' }),
        thread('t_fail', 'echo', 'Invoices', { status: 'error', updatedAt: now - 20 * MIN, lastMessagePreview: 'Reconcile' }),
        ...done,
      ],
      convo: {
        t_nova: convo('t_nova', [
          { id: 'n1', role: 'user', status: 'complete', createdAt: now - 3 * MIN, parts: [{ type: 'text', text: 'Plan' }] },
          { id: 'n2', role: 'agent', status: 'streaming', createdAt: now - 3 * MIN, parts: [{ type: 'thought', text: '…' }] },
        ]),
        t_pixel: convo('t_pixel', [
          { id: 'p1', role: 'user', status: 'complete', createdAt: now - 18 * MIN - 1000, parts: [{ type: 'text', text: 'Go' }] },
          { id: 'p2', role: 'agent', status: 'streaming', createdAt: now - 18 * MIN, parts: [{ type: 'tool_call', toolCallId: 'e', title: 'Edit', kind: 'edit', status: 'in_progress', content: [], locations: [{ path: '/a/banner.svg' }] }] },
        ]),
        t_juno: convo('t_juno', [{ id: 'j1', role: 'agent', status: 'streaming', createdAt: now - 2 * MIN, parts: [{ type: 'question', questionId: 'q', question: 'Aisle or window?', options: ['Aisle', 'Window'] }] }]),
        t_fail: convo('t_fail', [{ id: 'f1', role: 'agent', status: 'error', error: 'Overloaded', createdAt: now - 20 * MIN, parts: [] }]),
      },
      pendingPermissions: [],
      unread: {},
      routines: [
        routine('r_late', 'echo', 'Invoices due', { nextRunAt: now + 5 * 60 * MIN }),
        routine('r_soon', 'juno', 'Flight prices', { nextRunAt: now + 25 * MIN }),
        routine('r_off', 'nova', 'Paused one', { enabled: false, nextRunAt: now + MIN }),
        routine('r_ran', 'echo', 'Task sweep', { lastRunAt: now - 40 * MIN + 1000, lastThreadId: 't_done0', nextRunAt: now + 2 * 1440 * MIN }),
      ],
      limits,
      limitsSupported: true,
      remembered: {},
      conn: 'connected',
    });
  };
  const stat = (html: string, label: string) => {
    const m = new RegExp(`<button type="button"( disabled="")? class="home-stat"><span[^>]*>(\\d+)</span><span[^>]*>${label}</span>`).exec(html);
    return m ? { n: Number(m[2]), off: !!m[1] } : null;
  };
  const section = (html: string, id: string) => {
    const at = html.indexOf(`data-home="${id}"`);
    if (at < 0) return null;
    return html.slice(at, html.indexOf('</section>', at));
  };

  beforeEach(busy);

  it('counts what the page shows in its numbers, each a button to it', () => {
    const html = render();
    expect(stat(html, 'In progress')).toEqual({ n: 2, off: false });
    // the routine's run is a card worth a look, not in Done today
    expect(stat(html, 'Done')).toEqual({ n: 6, off: false });
    expect(stat(html, 'Failed')).toEqual({ n: 1, off: false });
    expect(stat(html, 'Routines run')).toEqual({ n: 1, off: false });
  });

  it('keeps the cards that need you at the top, as before', () => {
    const html = render();
    expect(html.indexOf('data-feed-card')).toBeGreaterThan(-1);
    expect(html.indexOf('data-feed-card')).toBeLessThan(html.indexOf('data-home="done"'));
    expect(html).toContain('data-reason="error"');
    expect(html).toContain('Aisle or window?');
  });

  it('shows every bot: busy ones with their state, chat, step and time, idle ones as faces', () => {
    const bots = section(render(), 'bots')!;
    const order = ['Juno', 'Nova', 'Pixel'].map((n) => bots.indexOf(`>${n}</span>`));
    expect(order.every((x, i) => x > -1 && (i === 0 || x > order[i - 1]!))).toBe(true);
    expect(bots).toContain('Waiting on you');
    expect(bots).toContain('Thinking');
    expect(bots).toContain('Banners for the launch · Editing banner.svg');
    expect(bots).toContain('>18m<');
    expect(bots).toContain('aria-label="Echo"');
    expect(bots).toContain('Idle');
  });

  it('lists what got done, five until opened up', () => {
    const html = render();
    const done = section(html, 'done')!;
    expect(done).toContain('Finished task 1');
    expect(done).toContain('Finished task 5');
    expect(done).not.toContain('Finished task 6');
    expect(done).toContain('1 more');
    expect(done).not.toContain('Task sweep');
    expect(html).toMatch(/data-routine=""[^>]*aria-label="Echo, Task sweep"/);
  });

  it('shows the plan limits as bars with what is left and when they reset', () => {
    const usage = section(render(), 'usage')!;
    expect(usage).toContain('5-hour');
    expect(usage).toContain('62%');
    expect(usage).toContain('81%');
    expect(usage).toContain('Max');
  });

  it('lists the routines due next, soonest first, without the paused one', () => {
    const next = section(render(), 'coming')!;
    expect(next.indexOf('Flight prices')).toBeLessThan(next.indexOf('Invoices due'));
    expect(next).toContain('in 25m');
    expect(next).not.toContain('Paused one');
  });

  it('shows the computer on screen and whether it is awake', () => {
    const pc = section(render(), 'computer')!;
    expect(pc).toContain('Awake');
    setState({ conn: 'reconnecting' as never });
    expect(section(render(), 'computer')).toContain('Reconnecting');
  });

  it('is quiet with nothing going on: idle faces and zeros, no empty sections', () => {
    setState({ threads: [], convo: {}, routines: [], limits: [], limitsSupported: false });
    const html = render();
    expect(stat(html, 'In progress')).toEqual({ n: 0, off: true });
    expect(html).not.toContain('data-feed-card');
    expect(section(html, 'done')).toBeNull();
    expect(section(html, 'coming')).toBeNull();
    expect(section(html, 'usage')).toBeNull();
    expect(section(html, 'bots')).toContain('Idle');
  });

  it('says All clear with no bots and nothing to show', () => {
    setState({ bots: [], threads: [], convo: {}, routines: [] });
    expect(render()).toContain('All clear');
  });
});
