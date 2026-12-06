/**
 * Side threads in the chat: the threads a turn started are one live card (a spinner while one works, a check once done,
 * each model's mark), which leaves once they're all done; a report draws nothing; no bar above the composer (the
 * Threads tab lists what still goes); a side thread's header links back to the chat it came from.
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
  const { StartedCard } = await import('./SideThreads');
  const { Notice } = await import('./Notices');
  const { ChatHeader } = await import('./ChatHeader');
  const opencode = ProviderSchema.parse({ id: 'opencode', name: 'OpenCode', command: 'opencode' });
  const report: Extract<Part, { type: 'system' }> = {
    type: 'system', level: 'info', text: 'Found 23 vendors billed in October.', task: { threadId: 'vendors', reportId: 'rep_1', status: 'done', title: 'List this month’s vendors', providerId: 'opencode' },
  };
  const started = (ids: string[]): Extract<Part, { type: 'system' }> => ({ type: 'system', level: 'info', text: 'Started', started: { threadIds: ids } });
  const ds = side('ds', 'working', 'main', { providerId: 'opencode', modelId: 'opencode/deepseek-v4.1-flash-free', models: [{ id: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash (Free)' }] });
  const nv = side('nv', 'done', 'main', { providerId: 'opencode', modelId: 'opencode/nemotron-3.5-free', models: [{ id: 'opencode/nemotron-3.5-free', name: 'Nemotron 3.5 Super VL (Free)' }] });

  it('draws nothing for a report: the main thread answers in its own words', () => {
    setState({ threads: [chat('main'), nv], providers: [opencode], catalogs: {}, pendingPermissions: [] } as never);
    expect(renderToStaticMarkup(createElement(Notice, { part: report }))).toBe('');
  });

  it('shows the threads a turn started live, each with its model maker\'s mark, and leaves once they are all done', () => {
    setState({ threads: [chat('main'), ds, nv], providers: [opencode], catalogs: {}, pendingPermissions: [] } as never);
    const html = renderToStaticMarkup(createElement(Notice, { part: started(['ds', 'nv']) }));
    expect([...html.matchAll(/data-mark="(\w+)"/g)].map((m) => m[1])).toEqual(['working', 'done']);
    expect(html).toContain('fill="#4D6BFE"');
    expect(html).toContain('fill="#76B900"');
    expect(html).toContain('DeepSeek V4.1 Flash (Free)');
    setState({ threads: [chat('main'), { ...ds, status: 'idle', task: { ...ds.task!, state: 'done' } }, nv] } as never);
    expect(renderToStaticMarkup(createElement(StartedCard, { part: started(['ds', 'nv']) }))).toBe('');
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

  it('dots a bot\'s header for a reply in its other chats, never for its threads once it has a main thread', () => {
    const main = chat('main');
    const k = side('k', 'done');
    const bot = BotSchema.parse({ id: 'b1', slug: 'appu', name: 'Appu', providerId: 'claude-code', workspace: '/w', createdAt: T0, updatedAt: T0 });
    setState({ threads: [main, k], bots: [bot], pendingPermissions: [], unread: { k: 'm1' }, rightOpen: false } as never);
    expect(renderToStaticMarkup(createElement(ChatHeader, { bot, thread: main }))).toContain('bg-unread');
    expect(renderToStaticMarkup(createElement(ChatHeader, { bot: { ...bot, mainThreadId: 'main' }, thread: main }))).not.toContain('bg-unread');
  });
});
