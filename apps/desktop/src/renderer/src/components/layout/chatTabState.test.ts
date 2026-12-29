/**
 * The last chat open as a tab stays: closing it (its ×, ⌘W or Ctrl+F4, a middle click, Delete, its menu) does nothing,
 * while closing one of two shows the other.
 */
import { describe, expect, it } from 'vitest';
import { computerOnScreen, getState, setState } from '../../lib/store';
import { EMPTY_HISTORY } from './chatHistory';
import { botTab, closeChatTab, closeOtherChatTabs, tabsNow, useChatTabs } from './chatTabState';

const bot = (id: string) => ({ id, name: id, slug: id, pinned: false, createdAt: 0, updatedAt: 0 });
const show = (ids: string[], on: string) => {
  setState({ bots: [bot('ada'), bot('ben')], groups: [], threads: [], selectedBotId: on, selectedGroupId: null, mainPage: null, settingsSection: null } as never);
  useChatTabs.setState({ computer: computerOnScreen(), ids: ids.map(botTab), on: botTab(on), tabs: Object.fromEntries(ids.map((id) => [botTab(id), { at: { page: null, botId: id, groupId: null, threadId: null }, history: EMPTY_HISTORY }])) }, true);
};

describe('the last open chat tab', () => {
  it('stays when closed, and the chat stays on screen', () => {
    show(['ada'], 'ada');
    closeChatTab(botTab('ada'));
    expect(tabsNow().ids).toEqual(['b:ada']);
    expect(getState().selectedBotId).toBe('ada');
  });

  it('closes one of two, showing the other, which then stays', () => {
    show(['ada', 'ben'], 'ada');
    closeChatTab(botTab('ada'));
    expect(useChatTabs.getState().ids).toEqual(['b:ben']);
    expect(getState().selectedBotId).toBe('ben');
    closeChatTab(botTab('ben'));
    expect(tabsNow().ids).toEqual(['b:ben']);
    expect(getState().selectedBotId).toBe('ben');
  });

  it('keeps the one asked for when the others close', () => {
    show(['ada', 'ben'], 'ben');
    closeOtherChatTabs(botTab('ada'));
    expect(tabsNow().ids).toEqual(['b:ada']);
    expect(getState().selectedBotId).toBe('ada');
  });
});
