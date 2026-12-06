/**
 * The side panel's Threads tab and the palette with side threads: the tab lists each chat followed by its side threads
 * (one step in, with their marks and the count of those still going under them), as the sidebar does, finished ones
 * and older chats behind Show more; it has no New thread; on a computer without side threads, today's list. The palette's latest chats leave side threads out (a search
 * still finds them, with the Threads bar's icon).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BotSchema, ThreadSchema, type Thread } from '@appubot/protocol';

vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});

const T0 = 1_760_000_000_000;
let n = 0;
const chat = (id: string): Thread => { n++; return ThreadSchema.parse({ id, botId: 'b1', title: id, providerId: 'claude-code', cwd: '/w', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: T0 + n }); };
const STATUS: Record<string, Thread['status']> = { working: 'running', waiting: 'waiting', failed: 'error' };
const side = (id: string, state: string, parentId = 'main', depth = 1): Thread => {
  n++;
  return ThreadSchema.parse({
    id, botId: 'b1', title: id, providerId: 'codex', cwd: '/w', status: STATUS[state] ?? 'idle', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: 0,
    task: { parentId, rootId: 'main', depth, state, startedAt: T0 + n },
  });
};

describe('side threads in the Threads tab and the palette', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { search: '' } }; });
  const { setState } = await import('../../lib/store');
  const { ThreadsPanel, panelList } = await import('./ThreadsPanel');
  const { recentChats } = await import('../../components/layout/QuickSwitcher');
  const bot = BotSchema.parse({ id: 'b1', slug: 'appu', name: 'Appu', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0 });
  const all = [chat('c2'), chat('c1'), side('k-done', 'done'), side('k-work', 'working'), side('k-work-1', 'queued', 'k-work', 2), side('k-fail', 'failed'), side('k-wait', 'waiting'), chat('main')];
  const render = (sideThreads: boolean, selectedThreadId: string | null = null) => {
    setState({ bots: [bot], selectedBotId: 'b1', selectedGroupId: null, threads: all, selectedThreadId, unread: {}, pendingPermissions: [], sideThreads } as never);
    return renderToStaticMarkup(createElement(ThreadsPanel));
  };
  const rows = (html: string) => [...html.matchAll(/data-thread-row="([^"]+)"/g)].map((m) => m[1]);
  const row = (html: string, id: string) => html.split(`data-thread-row="${id}"`)[1]!.split('data-thread-row=')[0]!;

  it('lists each chat followed by its side threads, one step in, with their marks', () => {
    const html = render(true);
    expect(rows(html)).toEqual(['main', 'k-wait', 'k-fail', 'k-work', 'c1']);
    expect(['k-wait', 'k-fail', 'k-work'].map((id) => row(html, id).match(/data-mark="(\w+)"/)?.[1])).toEqual(['waiting', 'failed', 'working']);
    expect(row(html, 'k-work')).toContain('ps-[22px]');
    expect(row(html, 'main')).not.toContain('ps-[22px]');
    expect(row(html, 'k-work')).toMatch(/title="1 running under it"[^>]*>1</);
  });

  it('puts finished side threads and older chats behind Show more, and has no New thread', () => {
    const html = render(true);
    expect(html).toContain('Show 2 more');
    expect(html).not.toContain('New thread');
    expect(panelList(all, 'b1', true, true).map((r) => r.thread.id)).toEqual(['main', 'k-wait', 'k-fail', 'k-work', 'k-done', 'c1', 'c2']);
    // the one on screen shows, however far down it is
    expect(rows(render(true, 'k-done'))).toContain('k-done');
    expect(row(render(true, 'k-done'), 'k-done').match(/data-mark="(\w+)"/)?.[1]).toBe('done');
  });

  it('stops a side thread that goes and tries a failed one again on hover, where a chat renames', () => {
    const html = render(true, 'k-done');
    expect(row(html, 'k-work')).toContain('aria-label="Stop"');
    expect(row(html, 'k-fail')).toContain('aria-label="Try again"');
    expect(row(html, 'k-done')).not.toMatch(/aria-label="(Stop|Try again|Rename thread)"/);
    expect(row(html, 'main')).not.toContain('aria-label="Stop"');
    expect(row(html, 'main')).toContain('aria-label="Rename thread"');
  });

  it('is today\'s list on a computer without side threads', () => {
    expect(rows(render(false))).toEqual(['main', 'c1', 'c2']);
    expect(render(false)).not.toContain('New thread');
  });

  it('never lists a bot\'s main thread: its threads, still going on top, the rest behind Show more', () => {
    const withMain = { ...bot, mainThreadId: 'main' };
    setState({ bots: [withMain], selectedBotId: 'b1', selectedGroupId: null, threads: all, selectedThreadId: 'main', unread: {}, pendingPermissions: [], sideThreads: true } as never);
    const html = renderToStaticMarkup(createElement(ThreadsPanel));
    expect(rows(html)).toEqual(['k-wait', 'k-fail', 'k-work', 'k-work-1']);
    expect(row(html, 'k-work-1')).toContain('ps-[22px]');
    expect(html).toContain('Show 3 more');
    expect(panelList(all, 'b1', true, true, 'main').map((r) => r.thread.id)).toEqual(['k-wait', 'k-fail', 'k-work', 'k-work-1', 'k-done', 'c1', 'c2']);
  });

  it('lists an upgraded bot\'s only chat from before main behind Show more, never the empty state', () => {
    const withMain = { ...bot, mainThreadId: 'main2' };
    const upgraded = [chat('hello'), chat('main2')];
    setState({ bots: [withMain], selectedBotId: 'b1', selectedGroupId: null, threads: upgraded, selectedThreadId: 'main2', unread: {}, pendingPermissions: [], sideThreads: true } as never);
    const html = renderToStaticMarkup(createElement(ThreadsPanel));
    expect(rows(html)).toEqual([]);
    expect(html).toContain('Show 1 more');
    expect(html).not.toContain('No threads yet');
    expect(panelList(upgraded, 'b1', true, true, 'main2').map((r) => r.thread.id)).toEqual(['hello']);
    // only the main thread: no threads yet, and no word about a first message starting one
    setState({ threads: [chat('main2')] } as never);
    const none = renderToStaticMarkup(createElement(ThreadsPanel));
    expect(none).toContain('No threads yet');
    expect(none).not.toContain('first message');
  });

  it('leaves side threads out of the palette\'s latest chats', () => {
    expect(recentChats(all, 'b1').map((t) => t.id)).toEqual(['main', 'c1', 'c2']);
  });
});
