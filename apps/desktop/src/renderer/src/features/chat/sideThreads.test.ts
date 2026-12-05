/**
 * Side threads in the chat: a report is a card in the failure card's surface (a tinted status circle, the title, one
 * line "Done · GPT-6.2 · 6m" after the agent's mark, the summary in three lines at most, Open); the bar above the
 * composer lists the chat's side threads not done while any goes (its mark and title each, strongest first), how many
 * are done and Stop all, with the attention dot while one waits on the person; a side thread's header links back to
 * the chat it came from.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BotSchema, ProviderSchema, ThreadSchema, type Part, type Thread } from '@appubot/protocol';

vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});

const T0 = 1_760_000_000_000;
let n = 0;
const chat = (id: string, title = id): Thread => { n++; return ThreadSchema.parse({ id, botId: 'b1', title, providerId: 'claude-code', cwd: '/w', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: T0 + n }); };
const STATUS: Record<string, Thread['status']> = { working: 'running', waiting: 'waiting', failed: 'error' };
const side = (id: string, state: string, parentId = 'main', o: Partial<Thread> = {}): Thread => {
  n++;
  return ThreadSchema.parse({
    id, botId: 'b1', title: `Title ${id}`, providerId: 'codex', cwd: '/w', status: STATUS[state] ?? 'idle', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: 0,
    task: { parentId, rootId: 'main', depth: 1, state, startedAt: T0 + n }, ...o,
  });
};

describe('side threads in the chat', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }; });
  const { setState } = await import('../../lib/store');
  const { TaskReportCard, ThreadsBar, barOf, reportLook, tookText } = await import('./SideThreads');
  const { Notice } = await import('./Notices');
  const { ChatHeader } = await import('./ChatHeader');
  const codex = ProviderSchema.parse({ id: 'codex', name: 'Codex', command: 'codex' });
  const vendors = side('vendors', 'done', 'main', { models: [{ id: 'gpt-6.2', name: 'GPT-6.2' }] });
  const report = (status: string, text = 'Found 23 vendors billed in October.'): Extract<Part, { type: 'system' }> => ({
    type: 'system', level: 'info', text, task: { threadId: 'vendors', reportId: 'rep_1', status, title: 'List this month’s vendors', providerId: 'codex', modelId: 'gpt-6.2', tookMs: 6 * 60_000 + 10_000 },
  });

  it('draws a report as its card: status circle, title, one status line, the summary clamped, Open', () => {
    setState({ threads: [chat('main'), vendors], providers: [codex], catalogs: {} } as never);
    const html = renderToStaticMarkup(createElement(Notice, { part: report('done') }));
    expect(html).toContain('glass-raised');
    expect(html).toContain('rounded-card');
    expect(html).toContain('List this month’s vendors');
    expect(html).toContain('Done · GPT-6.2 · 6m');
    expect(html).toMatch(/line-clamp-3[^>]*>Found 23 vendors/);
    expect(html).toContain('>Open<');
    expect(html).toContain('text-success');
  });

  it('tints the circle for each way a report ends, and reads a status it does not know as done', () => {
    setState({ threads: [vendors], providers: [codex], catalogs: {} } as never);
    const card = (s: string) => renderToStaticMarkup(createElement(TaskReportCard, { part: report(s) }));
    expect(card('failed')).toContain('text-danger');
    expect(card('failed')).toContain('Failed · GPT-6.2');
    expect(card('blocked')).toContain('bg-attention');
    expect(card('question')).toContain('Question · ');
    expect(card('stopped')).toContain('Stopped · ');
    expect(reportLook('thinking-hard')).toBe('done');
  });

  it('names the model from the catalog when the side thread is gone, else its id', () => {
    setState({ threads: [], providers: [codex], catalogs: { codex: { providerId: 'codex', models: [{ id: 'gpt-6.2', name: 'GPT-6.2 Codex', efforts: [] }], modes: [], checkedAt: 0 } } } as never);
    expect(renderToStaticMarkup(createElement(TaskReportCard, { part: report('done') }))).toContain('Done · GPT-6.2 Codex · 6m');
    setState({ catalogs: {} } as never);
    expect(renderToStaticMarkup(createElement(TaskReportCard, { part: report('done') }))).toContain('Done · gpt-6.2 · 6m');
  });

  it('says how long it took in seconds, then whole minutes', () => {
    expect(tookText(undefined)).toBe('');
    expect(tookText(42_000)).toBe('42s');
    expect(tookText(6 * 60_000 + 10_000)).toBe('6m');
    expect(tookText(65 * 60_000)).toBe('1h 5m');
  });

  const kids = [side('k-work', 'working'), side('k-fail', 'failed'), side('k-wait', 'waiting'), side('k-queued', 'queued'), side('k-done', 'done'), side('k-done2', 'done'), side('other', 'working', 'elsewhere')];

  it('lists the chat\'s side threads not done in the bar, strongest first, with the count done', () => {
    const bar = barOf([chat('main'), ...kids], 'main', new Set());
    expect(bar.open.map((o) => o.thread.id)).toEqual(['k-wait', 'k-fail', 'k-work', 'k-queued']);
    expect(bar.done).toBe(2);
    expect(bar.needsYou).toBe(true);
    setState({ threads: [chat('main'), ...kids], pendingPermissions: [] } as never);
    const html = renderToStaticMarkup(createElement(ThreadsBar, { thread: chat('main') }));
    expect([...html.matchAll(/data-thread-id="([^"]+)"/g)].map((m) => m[1])).toEqual(['k-wait', 'k-fail', 'k-work', 'k-queued']);
    expect(html).toContain('>Threads<');
    expect(html).toContain('2 done');
    expect(html).toContain('Stop all');
    expect(html).toContain('bg-attention');
    expect(html).toContain('chat-composer-surface');
  });

  it('puts the attention dot on its icon only while one waits on the person (an approval counts)', () => {
    const quiet = [side('a', 'working'), side('b', 'queued')];
    expect(barOf(quiet, 'main', new Set()).needsYou).toBe(false);
    expect(barOf(quiet, 'main', new Set(['b'])).needsYou).toBe(true);
    setState({ threads: [chat('main'), ...quiet], pendingPermissions: [] } as never);
    expect(renderToStaticMarkup(createElement(ThreadsBar, { thread: chat('main') }))).not.toContain('bg-attention');
  });

  it('has no bar once none goes', () => {
    setState({ threads: [chat('main'), side('x', 'done'), side('y', 'failed')], pendingPermissions: [] } as never);
    expect(renderToStaticMarkup(createElement(ThreadsBar, { thread: chat('main') }))).toBe('');
  });

  it('links a side thread\'s header back to its chat, and a chat\'s has none', () => {
    const main = chat('main', 'October GST filing');
    const k = side('k', 'working');
    const bot = BotSchema.parse({ id: 'b1', slug: 'appu', name: 'Appu', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0 });
    setState({ threads: [main, k], bots: [bot], pendingPermissions: [], unread: {}, rightOpen: false } as never);
    const html = renderToStaticMarkup(createElement(ChatHeader, { bot, thread: k }));
    expect(html).toMatch(/data-parent-link[^>]*title="October GST filing"/);
    expect(renderToStaticMarkup(createElement(ChatHeader, { bot, thread: main }))).not.toContain('data-parent-link');
  });
});
