import { describe, expect, it } from 'vitest';
import { closeTab, closeTabsWhere, cycleTab, dropGone, moveTab, openTab, openingTab, readSaved, screenTab, shownTabs, tabsKey, writeSaved } from './chatTabsModel';

const lists = (bots: string[], groups: string[] = []) => ({ bots: bots.map((id) => ({ id })), groups: groups.map((id) => ({ id })) });
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe('the chat tabs', () => {
  it('name the chat on screen: a room, else a bot, and none behind a page or with no chat open', () => {
    expect(screenTab({ selectedBotId: 'ada', selectedGroupId: null, mainPage: null })).toBe('b:ada');
    expect(screenTab({ selectedBotId: 'ada', selectedGroupId: 'team', mainPage: null })).toBe('g:team');
    expect(screenTab({ selectedBotId: 'ada', selectedGroupId: null, mainPage: 'workflows' })).toBeNull();
    expect(screenTab({ selectedBotId: null, selectedGroupId: null, mainPage: null })).toBeNull();
  });

  it('add a chat opened at the end, once', () => {
    expect(openTab(['b:ada'], 'g:team')).toEqual(['b:ada', 'g:team']);
    expect(openTab(['b:ada', 'g:team'], 'b:ada')).toEqual(['b:ada', 'g:team']);
  });

  it('draw the open ones that still exist, and always the one on screen', () => {
    expect(shownTabs(['b:ada', 'b:gone', 'g:team'], lists(['ada'], ['team']), 'b:ada')).toEqual(['b:ada', 'g:team']);
    expect(shownTabs(['b:ada'], lists(['ada', 'local:1']), 'b:local:1')).toEqual(['b:ada', 'b:local:1']);
  });

  it('close the one on screen to its neighbour: the right one, else the left, else none', () => {
    expect(closeTab(['b:a', 'b:b', 'b:c'], 'b:b', 'b:b')).toEqual({ ids: ['b:a', 'b:c'], next: 'b:c' });
    expect(closeTab(['b:a', 'b:b', 'b:c'], 'b:c', 'b:c')).toEqual({ ids: ['b:a', 'b:b'], next: 'b:b' });
    expect(closeTab(['b:a'], 'b:a', 'b:a')).toEqual({ ids: [], next: null });
  });

  it('close another one without moving off the chat on screen', () => {
    expect(closeTab(['b:a', 'b:b', 'b:c'], 'b:b', 'b:a')).toEqual({ ids: ['b:b', 'b:c'] });
  });

  it('close the others, or those to the right, keeping or moving to a kept one', () => {
    expect(closeTabsWhere(['b:a', 'b:b', 'b:c'], 'b:c', (x) => x === 'b:a')).toEqual({ ids: ['b:a'], next: 'b:a' });
    expect(closeTabsWhere(['b:a', 'b:b', 'b:c'], 'b:a', (_, i) => i <= 1)).toEqual({ ids: ['b:a', 'b:b'] });
  });

  it('step round the ends, from the first or last with none on screen', () => {
    expect(cycleTab(['b:a', 'b:b', 'b:c'], 'b:c', 1)).toBe('b:a');
    expect(cycleTab(['b:a', 'b:b', 'b:c'], 'b:a', -1)).toBe('b:c');
    expect(cycleTab(['b:a', 'b:b'], null, 1)).toBe('b:a');
    expect(cycleTab(['b:a', 'b:b'], null, -1)).toBe('b:b');
    expect(cycleTab([], null, 1)).toBeUndefined();
  });

  it('move a tab, the others closing up round it', () => {
    expect(moveTab(['b:a', 'b:b', 'b:c'], 'b:a', 2)).toEqual(['b:b', 'b:c', 'b:a']);
    expect(moveTab(['b:a', 'b:b', 'b:c'], 'b:c', 0)).toEqual(['b:c', 'b:a', 'b:b']);
  });

  it('drop deleted or moved bots and deleted rooms', () => {
    const before = lists(['a', 'b', 'c'], ['team']);
    expect(dropGone(['b:a', 'b:b', 'g:team'], before, lists(['a', 'c'], ['team']))).toEqual(['b:a', 'g:team']);
    expect(dropGone(['b:a', 'g:team'], before, lists(['a', 'b', 'c'], []))).toEqual(['b:a']);
  });

  it('drop nothing when another computer\'s lists come in, or a bot made here gets its own id', () => {
    expect(dropGone(['b:a', 'b:b'], lists(['a', 'b']), lists(['x', 'y']))).toEqual(['b:a', 'b:b']);
    expect(dropGone(['b:a'], lists(['a', 'local:1']), lists(['a', 'z']))).toEqual(['b:a']);
  });

  it('open a computer on its tab on screen last, its first open one, or none once every tab was closed', () => {
    const l = lists(['a', 'b'], ['team']);
    expect(openingTab(null, l)).toBeUndefined();
    expect(openingTab({ ids: ['b:a', 'b:b'], on: 'b:b' }, l)).toEqual({ botId: 'b', groupId: null });
    expect(openingTab({ ids: ['b:a', 'b:b'], on: 'b:gone' }, l)).toEqual({ botId: 'a', groupId: null });
    expect(openingTab({ ids: ['b:b', 'g:team'], on: 'g:team' }, l)).toEqual({ botId: 'a', groupId: 'team' });
    expect(openingTab({ ids: [], on: null }, l)).toEqual({ botId: null, groupId: null });
    expect(openingTab({ ids: ['b:gone'], on: 'b:gone' }, l)).toBeUndefined();
  });

  it('are kept per computer, without chats the computer hasn\'t made yet', () => {
    const store = memory();
    writeSaved(store, 'local', { ids: ['b:a', 'b:local:1', 'g:team'], on: 'b:local:1' });
    writeSaved(store, 'cloud', { ids: ['b:x'], on: 'b:x' });
    expect(readSaved(store, 'local')).toEqual({ ids: ['b:a', 'g:team'], on: null });
    expect(readSaved(store, 'cloud')).toEqual({ ids: ['b:x'], on: 'b:x' });
    expect(readSaved(store, 'server:1')).toBeNull();
    store.m.set(tabsKey('bad'), '{not json');
    expect(readSaved(store, 'bad')).toBeNull();
  });
});
