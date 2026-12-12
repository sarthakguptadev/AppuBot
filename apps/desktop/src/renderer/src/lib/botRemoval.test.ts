/**
 * A bot that is gone: the one shown in its place is the next one down the sidebar (pinned first, then the list, each
 * in its order), else the one above; nothing of it stays in the window.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bot, Thread } from '@appubot/protocol';

vi.mock('./native', () => ({ native: () => ({ version: '1' }) }));
vi.mock('./platform', () => ({ MACHINE: 'Mac' }));

const { forgetBot, nextBotAfter } = await import('./botRemoval');
const { getState, setState } = await import('./store');
const { drafts } = await import('../features/chat/attachments');

const bot = (id: string, order: number, pinned = false) => ({ id, name: id, order, pinned, createdAt: 1 }) as unknown as Bot;
const thread = (id: string, botId: string): Thread => ({
  id, botId, title: id, providerId: 'claude-code', cwd: '/x', status: 'idle', modes: [], models: [], efforts: [], fastAvailable: false, fast: false,
  commands: [], source: 'desktop', lastMessagePreview: '', createdAt: 1, updatedAt: 1,
});

describe('the bot shown in place of one that is gone', () => {
  const bots = [bot('c', 3), bot('a', 1), bot('p', 9, true), bot('b', 2)];
  it('is the next one down the sidebar', () => {
    expect(nextBotAfter(bots, 'p')?.id).toBe('a');
    expect(nextBotAfter(bots, 'a')?.id).toBe('b');
  });
  it('is the one above at the end of the list, and none when it was the only one', () => {
    expect(nextBotAfter(bots, 'c')?.id).toBe('b');
    expect(nextBotAfter([bot('x', 1)], 'x')).toBeUndefined();
  });
});

describe('forgetting a bot', () => {
  beforeEach(() => {
    setState({
      bots: [bot('a', 1), bot('b', 2), bot('c', 3)], threads: [thread('ta', 'a'), thread('tb', 'b')], threadPick: { b: 'tb' },
      selectedBotId: 'b', selectedThreadId: 'tb', selectedGroupId: null, rightOpen: true, settingsSection: null, mainPage: null,
      skills: [{ name: 'k', botId: 'b' } as never, { name: 'k', botId: 'a' } as never], routines: [],
      files: [{ id: 'f1', name: 'x', mimeType: 'text/plain', size: 1, url: '/files/f1' }], filesBot: 'b',
    });
    drafts.set('thread:tb', 'half a message');
  });

  it('shows the next bot when it was behind a page, closes its panel and drops its chats, drafts, skills and files', () => {
    setState({ mainPage: 'search' });
    forgetBot('b');
    const s = getState();
    expect(s.selectedBotId).toBe('c');
    expect(s.rightOpen).toBe(false);
    expect(s.bots.map((x) => x.id)).toEqual(['a', 'c']);
    expect(s.threads.map((x) => x.id)).toEqual(['ta']);
    expect(s.threadPick).toEqual({});
    expect(s.skills.map((k) => k.botId)).toEqual(['a']);
    expect(s.files).toEqual([]);
    expect(drafts.get('thread:tb')).toBeFalsy();
  });
});
