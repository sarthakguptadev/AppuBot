/**
 * A chat nobody has written in: its bot shows at work where its first message will land, from the chat's first moment
 * until that message comes or won't. Never the bot's face alone in the middle of an empty page.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Bot, Message, Thread } from '@appubot/protocol';

vi.mock('../voice/DownloadNotice', () => ({ useVoiceDownload: () => null, VoiceDownloadNotice: () => null }));
vi.mock('./ChatHeader', () => ({ ChatHeader: () => null }));
vi.mock('./ThreadSearch', () => ({ ThreadSearch: () => null }));
vi.mock('./QuoteSelection', async (orig) => ({ ...(await orig<object>()), QuoteSelection: () => null }));
vi.mock('./Composer', () => ({ Composer: () => null }));
vi.mock('./Suggestions', () => ({ SetupPill: () => null, SuggestionPills: () => 'PILLS' }));
vi.mock('../../lib/appearance', async (orig) => ({ ...(await orig<object>()), useWorkTrail: () => false, useMessagesTheme: () => false, useChatBackgroundOn: () => false }));
// a server render reads a store's first state: read this one as the test sets it
vi.mock('../../lib/store', async (orig) => {
  const real = await orig<typeof import('../../lib/store')>();
  const useStore = Object.assign(<T,>(sel: (s: ReturnType<typeof real.getState>) => T): T => sel(real.getState()), real.useStore);
  return { ...real, useStore };
});

describe('a chat nobody has written in', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, innerWidth: 1280 }; });
  const { setState } = await import('../../lib/store');
  const { ThreadView } = await import('./ThreadView');
  const thread: Thread = {
    id: 't1', botId: 'b1', title: 'Chat', providerId: 'appubot-ai', cwd: '/x', status: 'idle', modes: [], models: [], efforts: [], fastAvailable: false, fast: false,
    commands: [], source: 'desktop', lastMessagePreview: '', createdAt: 1, updatedAt: 1,
  };
  const bot = { id: 'b1', name: 'Echo', shape: 'circle', color: '#4C8DFF', pinned: false, mainThreadId: 't1' } as unknown as Bot;
  const show = (o: { thread?: Partial<Thread>; loaded?: boolean; messages?: Message[] }) => {
    const list = o.messages ?? [];
    setState({
      conn: 'connected', hydrated: true, bots: [bot], threads: [{ ...thread, ...o.thread }], selectedBotId: 'b1', selectedThreadId: 't1', selectedGroupId: null,
      convo: o.loaded === undefined ? {} : { t1: { ids: list.map((m) => m.id), byId: Object.fromEntries(list.map((m) => [m.id, m])), loaded: o.loaded, loading: !o.loaded, hasMore: false } },
    });
    return renderToStaticMarkup(createElement(ThreadView));
  };
  const working = (html: string) => (html.match(/data-slot="ai-status"/g) ?? []).length;

  it('shows its bot at work before its messages are read, once they are, and while the bot writes', () => {
    for (const html of [show({}), show({ loaded: false }), show({ loaded: true }), show({ loaded: true, thread: { status: 'running' } })]) {
      expect(working(html)).toBe(1);
      expect(html).toContain('data-message-id="local:opening"');
      expect(html).not.toMatch(/chat-landing|PILLS/);
    }
  });

  it('has one working row, not two, once the first message has begun', () => {
    const m = { id: 'm1', threadId: 't1', role: 'agent', parts: [], status: 'streaming', via: 'desktop', createdAt: 5, updatedAt: 5 } as Message;
    const html = show({ loaded: true, thread: { status: 'running' }, messages: [m] });
    expect(working(html)).toBe(1);
    expect(html).toContain('data-message-id="m1"');
  });

  it('says nothing of the sort in a chat with messages still to be read', () => {
    expect(working(show({ loaded: false, thread: { lastMessagePreview: 'See you then' } }))).toBe(0);
  });

  it('shows no bot at work, and things to try, in one whose bot won’t write first', () => {
    const html = show({ loaded: true, thread: { status: 'error' } });
    expect(working(html)).toBe(0);
    expect(html).toContain('PILLS');
    expect(html).not.toContain('chat-landing');
  });
});
