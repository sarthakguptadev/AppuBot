/**
 * The side panel's Threads tab and the palette with side threads: the tab lists each chat followed by its side threads
 * (one step in, with their marks and the count of those still going under them), as the sidebar does, in three groups:
 * In progress (open), Done and Archived (closed); it has no Show more and no New thread; on a computer without side threads, today's list. The palette's latest chats leave side threads out (a search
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
  const { threadGroups } = await import('@appubot/chat-core');
  const { ThreadRow } = await import('./ThreadSwitcher');
  const { recentChats } = await import('../../components/layout/QuickSwitcher');
  const bot = BotSchema.parse({ id: 'b1', slug: 'appu', name: 'Appu', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0 });
  const all = [chat('c2'), chat('c1'), side('k-done', 'done'), side('k-work', 'working'), side('k-work-1', 'queued', 'k-work', 2), side('k-fail', 'failed'), side('k-wait', 'waiting'), chat('main')];
  const render = (sideThreads: boolean, selectedThreadId: string | null = null) => {
    setState({ bots: [bot], selectedBotId: 'b1', selectedGroupId: null, threads: all, selectedThreadId, unread: {}, pendingPermissions: [], sideThreads } as never);
    return renderToStaticMarkup(createElement(ThreadsPanel));
  };
  const rows = (html: string) => [...html.matchAll(/data-thread-row="([^"]+)"/g)].map((m) => m[1]);
  /** each group's row: its name, count and whether it is open */
  const groupsOf = (html: string) => [...html.matchAll(/aria-expanded="(\w+)"[^>]*data-thread-group[^>]*><span[^>]*>([^<]+)<\/span><span[^>]*>(\d+)</g)].map((m) => [m[2], m[3], m[1]]);
  const row = (html: string, id: string) => html.split(`data-thread-row="${id}"`)[1]!.split('data-thread-row=')[0]!;

  it('lists the threads still going in In progress, with their marks', () => {
    const html = render(true);
    expect(rows(html)).toEqual(['k-wait', 'k-work']);
    expect(['k-wait', 'k-work'].map((id) => row(html, id).match(/data-mark="(\w+)"/)?.[1])).toEqual(['waiting', 'working']);
    expect(row(html, 'k-work')).toMatch(/title="1 running under it"[^>]*>1</);
  });

  it('puts what is done in Done and what the person archived in Archived, both closed whenever the tab shows, with no Show more or New thread', () => {
    const html = render(true, 'k-done');
    expect(groupsOf(html)).toEqual([['In progress', '2', 'true'], ['Done', '5', 'false']]);
    expect(rows(html)).not.toContain('k-done');
    expect(html).not.toMatch(/Show \d+ more/);
    expect(html).not.toContain('New thread');
    expect(panelList(all, 'b1', true).map((r) => r.thread.id)).toEqual(['main', 'k-wait', 'k-fail', 'k-work', 'k-done', 'c1', 'c2']);
    const { progress, done, archived } = threadGroups(panelList(all, 'b1', true));
    expect(progress.map((r) => [r.thread.id, r.nested])).toEqual([['k-wait', false], ['k-work', false]]);
    // a failed one is done too, one step in under its chat
    expect(done.map((r) => [r.thread.id, r.nested])).toEqual([['main', false], ['k-fail', true], ['k-done', true], ['c1', false], ['c2', false]]);
    expect(archived).toEqual([]);
    setState({ threads: all.map((x) => (x.id === 'k-done' || x.id === 'c2' ? { ...x, archivedAt: T0 } : x)) } as never);
    expect(groupsOf(renderToStaticMarkup(createElement(ThreadsPanel)))).toEqual([['In progress', '2', 'true'], ['Done', '3', 'false'], ['Archived', '2', 'false']]);
  });

  it('stops a side thread that goes and tries a failed one again on hover, where a chat renames; archives one that is done, and takes it back out', () => {
    const html = render(true);
    expect(row(html, 'k-work')).toContain('aria-label="Stop"');
    expect(row(html, 'k-work')).not.toContain('aria-label="Archive"');
    const rowOf = (id: string, o: object) => renderToStaticMarkup(createElement(ThreadRow, { t: all.find((t) => t.id === id)!, active: false, onScreen: false, unread: false, waiting: false, now: T0, renaming: false, onHover() {}, onOpen() {}, onRename() {}, onRenamed() {}, ...o }));
    expect(rowOf('k-fail', { side: { mark: 'failed', under: 0, live: false, failed: true }, archive: 'archive' })).toMatch(/aria-label="Try again"[\s\S]*aria-label="Archive"[\s\S]*aria-label="Delete thread"/);
    const doneRow = rowOf('k-done', { side: { mark: 'done', under: 0, live: false, failed: false }, archive: 'archive' });
    expect(doneRow).not.toMatch(/aria-label="(Stop|Try again|Rename thread)"/);
    expect(doneRow).toContain('aria-label="Archive"');
    expect(rowOf('k-done', { side: { mark: 'done', under: 0, live: false, failed: false }, archive: 'unarchive' })).toContain('aria-label="Unarchive"');
    const chatRow = rowOf('main', {});
    expect(chatRow).toContain('aria-label="Rename thread"');
    expect(chatRow).not.toMatch(/aria-label="(Stop|Archive)"/);
  });

  it('is today\'s list on a computer without side threads', () => {
    expect(rows(render(false))).toEqual(['main', 'c1', 'c2']);
    expect(render(false)).not.toContain('New thread');
  });

  it('is one stop for Tab, on the chat on screen, its actions after it; the arrows reach the rest', () => {
    const stops = (html: string) => [...html.matchAll(/data-thread-open="([^"]+)" tabindex="0"/g)].map((m) => m[1]);
    expect(stops(render(false, 'c1'))).toEqual(['c1']);
    expect(row(render(false, 'c1'), 'c1')).toMatch(/aria-label="Rename thread" tabindex="0"|tabindex="0"[^>]*aria-label="Rename thread"/);
    expect(row(render(false, 'c1'), 'c2')).not.toContain('tabindex="0"');
    // nothing on screen: the first row
    expect(stops(render(false))).toEqual(['main']);
  });

  it('never lists a bot\'s main thread: its threads still going in progress, the rest done', () => {
    const withMain = { ...bot, mainThreadId: 'main' };
    setState({ bots: [withMain], selectedBotId: 'b1', selectedGroupId: null, threads: all, selectedThreadId: 'main', unread: {}, pendingPermissions: [], sideThreads: true } as never);
    const html = renderToStaticMarkup(createElement(ThreadsPanel));
    expect(rows(html)).toEqual(['k-wait', 'k-work', 'k-work-1']);
    expect(row(html, 'k-work-1')).toContain('ps-[22px]');
    expect(row(html, 'k-work')).not.toContain('ps-[22px]');
    expect(groupsOf(html)).toEqual([['In progress', '3', 'true'], ['Done', '4', 'false']]);
    expect(panelList(all, 'b1', true, 'main').map((r) => r.thread.id)).toEqual(['k-wait', 'k-fail', 'k-work', 'k-work-1', 'k-done', 'c1', 'c2']);
  });

  it('lists an upgraded bot\'s only chat from before main in Done, never the empty state', () => {
    const withMain = { ...bot, mainThreadId: 'main2' };
    const upgraded = [chat('hello'), chat('main2')];
    setState({ bots: [withMain], selectedBotId: 'b1', selectedGroupId: null, threads: upgraded, selectedThreadId: 'main2', unread: {}, pendingPermissions: [], sideThreads: true } as never);
    const html = renderToStaticMarkup(createElement(ThreadsPanel));
    expect(rows(html)).toEqual([]);
    expect(groupsOf(html)).toEqual([['Done', '1', 'false']]);
    expect(html).not.toContain('No threads yet');
    expect(panelList(upgraded, 'b1', true, 'main2').map((r) => r.thread.id)).toEqual(['hello']);
    // only the main thread: no threads yet, and no word about a first message starting one
    setState({ threads: [chat('main2')] } as never);
    const none = renderToStaticMarkup(createElement(ThreadsPanel));
    expect(none).toContain('No threads yet');
    expect(none).not.toContain('first message');
  });

  it('offers Stop all on In progress\'s row while two or more threads work, and names each row\'s model', () => {
    const withMain = { ...bot, mainThreadId: 'main' };
    const models = [{ id: 'gpt-6.2', name: 'GPT-6.2' }];
    const threads = all.map((x) => (x.id === 'k-work' ? { ...x, models, modelId: 'gpt-6.2' } : x));
    setState({ bots: [withMain], selectedBotId: 'b1', selectedGroupId: null, threads, selectedThreadId: 'main', unread: {}, pendingPermissions: [], sideThreads: true } as never);
    const html = renderToStaticMarkup(createElement(ThreadsPanel));
    expect(html.split('data-thread-group')[1]!.split('data-thread-group')[0]).toContain('Stop all');
    expect(row(html, 'k-work')).toMatch(/data-thread-model[^>]*>(<[^>]*>)*[^<]*GPT-6\.2/);
    // one at work: nothing to stop all of
    setState({ threads: [chat('main'), side('only', 'working')] } as never);
    expect(renderToStaticMarkup(createElement(ThreadsPanel))).not.toContain('Stop all');
  });

  it('leaves side threads out of the palette\'s latest chats', () => {
    expect(recentChats(all, 'b1').map((t) => t.id)).toEqual(['main', 'c1', 'c2']);
  });
});
