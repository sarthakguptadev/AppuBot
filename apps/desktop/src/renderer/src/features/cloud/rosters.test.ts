import { describe, expect, it } from 'vitest';
import type { Bot, Snapshot, Thread } from '@appubot/protocol';
import { dropRosters, keepRoster, macAway, macRoster, useRosters } from './rosters';

const bot = (id: string, name = id): Bot => ({ id, name } as Bot);
const thread = (id: string, botId: string, extra: Partial<Thread> = {}): Thread => ({ id, botId, commands: [], ...extra } as Thread);

describe('this Mac\'s list while another computer is on screen', () => {
  it('starts from its hello and follows its bots, chats and groups', () => {
    let r = macRoster(undefined, 'hello', { bots: [bot('a')], threads: [thread('t1', 'a')], groups: [] } as unknown as Snapshot);
    expect(r).toMatchObject({ live: true, bots: [{ id: 'a' }] });
    r = macRoster(r, 'bot.updated', bot('b'));
    r = macRoster(r, 'bot.updated', bot('a', 'Appu'));
    expect(r!.bots.map((b) => b.name)).toEqual(['Appu', 'b']);
    // a chat's update without its commands keeps the ones it had
    r = macRoster(r, 'thread.updated', { ...thread('t1', 'a', { lastMessagePreview: 'new' }), commands: undefined } as unknown as Thread);
    expect(r!.threads[0]).toMatchObject({ lastMessagePreview: 'new', commands: [] });
    r = macRoster(r, 'group.updated', { id: 'g', botIds: ['a'] });
    expect(r!.groups).toHaveLength(1);
    r = macRoster(r, 'bot.deleted', { id: 'a' });
    expect(r!.bots.map((b) => b.id)).toEqual(['b']);
    expect(r!.threads).toEqual([]);
    r = macRoster(r, 'group.removed', { id: 'g' });
    expect(r!.groups).toEqual([]);
  });

  it('ignores what isn\'t a list, and anything before its first list', () => {
    const r = macRoster(undefined, 'bot.updated', bot('a'));
    expect(r).toBeUndefined();
    const kept = { bots: [], threads: [], groups: [], live: true };
    expect(macRoster(kept, 'message.delta' as never, {})).toBe(kept);
  });

  it('keeps each computer\'s list by its key, and forgets the ones it is told to', () => {
    keepRoster('local', { bots: [bot('a')] });
    keepRoster('cloud:team_acme', { bots: [bot('b')] }, false);
    macAway('bot.updated', bot('c'));
    const lists = useRosters.getState().lists;
    expect(lists.local!.bots.map((b) => b.id)).toEqual(['a', 'c']);
    expect(lists['cloud:team_acme']).toMatchObject({ live: false });
    dropRosters((k) => k !== 'local');
    expect(Object.keys(useRosters.getState().lists)).toEqual(['local']);
  });
});
