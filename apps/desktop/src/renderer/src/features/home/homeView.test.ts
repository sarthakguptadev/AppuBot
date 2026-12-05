/**
 * The Home page as it renders: the tiles, the usage chart and the rings, every bot as a card with its state and its
 * part of the usage, what needs you, the timeline and the computer, each from the store, and a new computer's quiet page.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Message, ProviderLimits, Routine, Thread, UsageSummary } from '@appubot/protocol';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// a server render reads a store's first state: read this one as the test sets it
vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});

// a reply's markdown is the chat's own (tested there): plain text here
vi.mock('../chat/Markdown', async () => { const { createElement: h } = await import('react'); return { ChatMarkdown: ({ text }: { text: string }) => h('p', null, text) }; });

// a chart's dots go onto a canvas once it is on screen (its shapes are tested in dither.test.ts): a box here
vi.mock('./DitherCanvas', async () => { const { createElement: h } = await import('react'); return { DitherCanvas: ({ className }: { className?: string }) => h('div', { className, 'data-dots': '' }) }; });

const MIN = 60_000;

describe('the Home page', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, innerWidth: 1280, location: { search: '' } }; });
  const { setState, getState } = await import('../../lib/store');
  const { HomeView } = await import('./HomeView');
  const render = () => renderToStaticMarkup(createElement(HomeView));
  const now = Date.now();
  const bot = (id: string, name: string): Bot => ({ ...getState().bots[0], id, slug: id, name, workspace: `/Users/me/AppuBot/${id}`, color: '#3B82F6', shape: 'circle', job: '', chief: false, pinned: false, createdAt: now - 86_400_000 }) as Bot;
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

  const day = (i: number) => new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate() - 6 + i).getTime();
  const totals = (tokens: number, costUsd: number) => ({ input: 0, output: 0, cacheRead: tokens, cacheWrite: 0, tokens, costUsd, cacheSavingsUsd: 0, unpricedTokens: 0, requests: 1 });
  const summary = (tokens: number): UsageSummary => ({
    range: '7d', scope: 'bots', from: day(0), to: now, totals: totals(tokens, tokens / 1e6), byBots: { tokens, costUsd: tokens / 1e6 }, bucket: 'day',
    series: Array.from({ length: 7 }, (_, i) => ({ start: day(i), tokens: tokens ? (i + 1) * 100_000 : 0, costUsd: 0 })),
    models: tokens ? [{ model: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', priced: true, ...totals(tokens * 0.7, 1) }, { model: 'gpt-5.5', name: 'GPT-5.5', priced: true, ...totals(tokens * 0.3, 0.5) }] : [],
    agents: [], sources: [], pricesAsOf: '2026-10-28',
    bots: tokens ? [{ dir: 'pixel', tokens: 2_400_000, costUsd: 1, series: [0, 0, 0, 0, 0, 1_000_000, 1_400_000] }] : [],
  });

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
      remembered: { 'usage:home:7d': { at: now, value: summary(2_800_000) } },
      conn: 'connected',
    });
  };
  const section = (html: string, id: string) => {
    const at = html.indexOf(`data-home="${id}"`);
    if (at < 0) return null;
    return html.slice(at, html.indexOf('</section>', at));
  };

  beforeEach(busy);

  it('leads with the tiles: tokens and cost over the range, what got done as faces, what needs you', () => {
    const tiles = section(render(), 'tiles')!;
    expect(tiles).toContain('2.8M');
    expect(tiles).toContain('$2.80');
    // the routine's run is a card worth a look, not among the done
    expect(tiles).toMatch(/Done<\/span><span[^>]*>6</);
    expect(tiles).toContain('aria-label="Finished task 1"');
    expect(tiles).not.toContain('Task sweep');
    expect(tiles).toMatch(/Needs you<\/span><span[^>]*>2</);
  });

  it('draws the usage as a chart, a bar a day each with its value, and names the models', () => {
    const usage = section(render(), 'usage')!;
    expect(usage.match(/class="home-hit/g)).toHaveLength(7);
    expect(usage).toContain('700K tokens');
    expect(usage).toContain('Claude Sonnet 5.5');
    expect(usage).toContain('70%');
  });

  it('shows each agent’s tightest plan window as a ring of what is left', () => {
    const rings = section(render(), 'limits')!;
    expect(rings).toContain('62%');
    expect(rings).toContain('5-hour');
    expect(rings).not.toContain('81%');
  });

  it('shows every bot as a card: busy ones first with their state, each with its part of the usage', () => {
    const bots = section(render(), 'bots')!;
    const order = ['Juno', 'Nova', 'Pixel', 'Echo'].map((n) => bots.indexOf(`>${n}</span>`));
    expect(order.every((x, i) => x > -1 && (i === 0 || x > order[i - 1]!))).toBe(true);
    expect(bots).toContain('Waiting on you');
    expect(bots).toContain('Thinking');
    expect(bots).toContain('Idle');
    expect(bots).toContain('2.4M');
  });

  it('keeps the cards that need you, answered in place', () => {
    const html = render();
    expect(html).toContain('data-feed-card');
    expect(html).toContain('data-reason="error"');
    expect(html).toContain('Aisle or window?');
  });

  it('puts the next day’s routines on the timeline, without the paused one or later ones', () => {
    const next = section(render(), 'coming')!;
    expect(next).toContain('aria-label="Flight prices"');
    expect(next).toContain('aria-label="Invoices due"');
    expect(next).not.toContain('Paused one');
    expect(next).not.toContain('Task sweep');
  });

  it('shows the computer on screen and whether it is awake', () => {
    expect(render()).toMatch(/data-tip="Awake"/);
    setState({ conn: 'reconnecting' as never });
    expect(render()).toMatch(/data-tip="Reconnecting/);
  });

  it('is quiet on a new computer: no tiles of zeros, a way to start, no empty sections', () => {
    setState({ threads: [], convo: {}, routines: [], limits: [], limitsSupported: false, remembered: { 'usage:home:7d': { at: now, value: summary(0) } } });
    const html = render();
    expect(section(html, 'tiles')).toBeNull();
    expect(section(html, 'limits')).toBeNull();
    expect(section(html, 'coming')).toBeNull();
    expect(html).not.toContain('data-feed-card');
    expect(section(html, 'usage')).toContain('Say hi to Nova');
    expect(section(html, 'bots')).toContain('Idle');
  });

  it('says All clear with no bots and nothing to show', () => {
    setState({ bots: [], threads: [], convo: {}, routines: [] });
    expect(render()).toContain('All clear');
  });
});
