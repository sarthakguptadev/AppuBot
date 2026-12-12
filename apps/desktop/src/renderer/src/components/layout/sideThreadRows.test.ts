/**
 * An open bot's list with side threads (chat-core `listedThreads`): each chat followed by its side threads that aren't
 * done, one step in, strongest first (waiting on you, failed, blocked, working, queued, stopped), the chat with live ones
 * on top; a row with live side threads of its own counts them before its mark; finished ones and older chats are left
 * to the side panel's Archived, with no Show more.
 * Marks: the status orb, the attention dot with its halo (grey while blocked), a breathing ring, a small square, the
 * danger dot, a check. A side thread's actions: Stop while it goes, Try again once failed, Delete.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
const chat = (id: string, title = id): Thread => { n++; return ThreadSchema.parse({ id, botId: 'b1', title, providerId: 'claude-code', cwd: '/w', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: T0 + n }); };
const STATUS: Record<string, Thread['status']> = { working: 'running', waiting: 'waiting', failed: 'error' };
const side = (id: string, state: string, parentId = 'main', depth = 1): Thread => {
  n++;
  return ThreadSchema.parse({
    id, botId: 'b1', title: id, providerId: 'codex', cwd: '/w', status: STATUS[state] ?? 'idle', createdAt: T0 + n, updatedAt: T0 + n, lastActiveAt: 0,
    task: { parentId, rootId: 'main', depth, state, startedAt: T0 + n },
  });
};

describe('an open bot with side threads', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }; });
  const { setState } = await import('../../lib/store');
  const { BotThreads, StatusMark, sideActions, sideMark } = await import('./ThreadList');
  const bot = BotSchema.parse({ id: 'b1', slug: 'appu', name: 'Appu', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0 });
  const older = [chat('c4'), chat('c3'), chat('c2'), chat('c1')];
  const kids = [
    side('k-stop', 'stopped'), side('k-queued', 'queued'), side('k-work', 'working'), side('k-block', 'blocked'),
    side('k-fail', 'failed'), side('k-wait', 'waiting'), side('k-done', 'done'),
    side('k-work-1', 'working', 'k-work', 2), side('k-work-2', 'queued', 'k-work', 2),
  ];
  const main = chat('main', 'October GST filing');
  const all = [...older, ...kids, main];
  const render = (threads: Thread[], extra: Record<string, unknown> = {}) => {
    setState({ threads, selectedThreadId: null, unread: {}, pendingPermissions: [], ...extra } as never);
    return renderToStaticMarkup(createElement(BotThreads, { bot }));
  };
  const rows = (html: string) => [...html.matchAll(/<li[^>]*data-thread-id="([^"]+)"([^>]*)>/g)].map((m) => ({ id: m[1]!, nested: m[2]!.includes('data-nested') }));
  const markOf = (html: string, id: string) => html.split(`data-thread-id="${id}"`)[1]!.split('</li>')[0]!.match(/data-mark="(\w+)"/)?.[1];

  it('lists the chat with live side threads on top, its side threads strongest first and one step in', () => {
    const html = render(all);
    expect(rows(html).map((r) => r.id)).toEqual(['main', 'k-wait', 'k-fail', 'k-block', 'k-work', 'k-queued', 'k-stop', 'c1']);
    expect(rows(html).filter((r) => r.nested).map((r) => r.id)).toEqual(['k-wait', 'k-fail', 'k-block', 'k-work', 'k-queued', 'k-stop']);
    expect(html).toContain('ps-[22px]');
    // finished side threads and older chats are not in the sidebar, and nothing waits behind a Show more
    expect(html).not.toContain('k-done');
    expect(html).not.toMatch(/Show \d+ more/);
    // only a chat's own side threads have rows
    expect(html).not.toContain('k-work-1');
  });

  it('ends each side thread in the mark for where it stands', () => {
    const html = render(all);
    expect(['k-wait', 'k-fail', 'k-block', 'k-work', 'k-queued', 'k-stop'].map((id) => markOf(html, id))).toEqual(['waiting', 'failed', 'blocked', 'working', 'queued', 'stopped']);
  });

  it('counts the side threads still going under a row, and shows the strongest state under it', () => {
    const html = render(all);
    const row = html.split('data-thread-id="k-work"')[1]!.split('</li>')[0]!;
    expect(row).toMatch(/title="2 running under it"[^>]*>2</);
    const waitingBelow = all.map((t) => (t.id === 'k-work-2' ? { ...t, status: 'waiting' as const, task: { ...t.task!, state: 'waiting' } } : t));
    expect(sideMark(waitingBelow.find((t) => t.id === 'k-work')!, waitingBelow, { unread: false, waiting: false, working: true })).toBe('waiting');
  });

  it('reads a pending approval as waiting on you, and an unread finished one as unread', () => {
    const k = all.find((t) => t.id === 'k-queued')!;
    expect(sideMark(k, all, { unread: false, waiting: true, working: false })).toBe('waiting');
    const done = all.find((t) => t.id === 'k-done')!;
    expect(sideMark(done, all, { unread: true, waiting: false, working: false })).toBe('unread');
    expect(sideMark(done, all, { unread: false, waiting: false, working: false })).toBe('done');
  });

  it('is today\'s list for a bot without side threads', () => {
    const html = render([...older, main]);
    expect(rows(html).map((r) => r.id)).toEqual(['main', 'c1', 'c2', 'c3', 'c4']);
    expect(html).not.toContain('data-nested');
    expect(html).not.toContain('Show');
  });

  it('lists nothing for an upgraded bot whose only chat is from before main, and never main itself', () => {
    const withMain = { ...bot, mainThreadId: 'main2' };
    setState({ threads: [chat('hello'), chat('main2', 'Appu')], selectedThreadId: 'main2', unread: {}, pendingPermissions: [] } as never);
    const html = renderToStaticMarkup(createElement(BotThreads, { bot: withMain }));
    expect(rows(html)).toEqual([]);
    expect(html).not.toMatch(/Show \d+ more/);
  });

  it('lists only what is still going, even while a finished side thread is open', () => {
    const html = render(all, { selectedThreadId: 'k-done' });
    expect(rows(html).map((r) => r.id)).not.toContain('k-done');
    expect(markOf(html, 'k-wait')).toBe('waiting');
  });

  it('draws each mark, a check drawing in and a failure nudging only as they land', () => {
    const html = (mark: Parameters<typeof StatusMark>[0]['mark'], fresh?: boolean) => renderToStaticMarkup(createElement(StatusMark, { mark, fresh }));
    expect(html('working')).toContain('data-orb="working"');
    expect(html('waiting')).toMatch(/task-halo[^"]*bg-attention/);
    expect(html('blocked')).toContain('task-halo');
    expect(html('blocked')).not.toContain('bg-attention');
    expect(html('queued')).toContain('task-breathe');
    expect(html('stopped')).toContain('rounded-[2px]');
    expect(html('failed')).toContain('bg-danger');
    expect(html('failed')).not.toContain('task-nudge');
    expect(html('failed', true)).toContain('task-nudge');
    expect(html('done')).toContain('<path');
    expect(html('done')).not.toContain('task-draw');
    expect(html('done', true)).toContain('task-draw');
    expect(html(null)).toBe('');
  });

  it('turns every loop off with reduced motion', () => {
    const css = readFileSync(join(__dirname, '../../index.css'), 'utf8');
    const reduced = css.slice(css.indexOf('/* side threads\' marks'));
    expect(reduced).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.task-halo::after \{ content: none; \}\s*\.task-breathe, \.task-draw path, \.task-nudge \{ animation: none; \}/);
  });

  it('offers Stop while one goes, Try again once it failed, and Delete', () => {
    const labels = (id: string) => sideActions(all.find((t) => t.id === id)!).map((x) => (x === 'separator' ? '—' : x.label));
    expect(labels('k-work')).toEqual(['Stop', '—', 'Delete thread']);
    expect(labels('k-wait')).toEqual(['Stop', '—', 'Delete thread']);
    expect(labels('k-fail')).toEqual(['Try again', '—', 'Delete thread']);
    expect(labels('k-done')).toEqual(['Delete thread']);
    expect(labels('k-stop')).toEqual(['Delete thread']);
  });
});
