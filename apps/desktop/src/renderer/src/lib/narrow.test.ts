import { beforeEach, describe, expect, it } from 'vitest';
import { getState, listInFront, setState, threadOnScreen, ui } from './store';

// the web app in a window as narrow as a phone's: the list or the open chat, never both (lib/narrow.ts)
describe('a narrow window', () => {
  beforeEach(() => setState({ narrow: true, chatOpen: false, mainPage: null, selectedGroupId: null, selectedBotId: 'b1', selectedThreadId: 't1', settingsSection: null, rightOpen: false }));

  it('starts on the list: the chat picked behind it is not being read', () => {
    expect(listInFront(getState())).toBe(true);
    expect(threadOnScreen(getState(), 't1')).toBe(false);
  });

  it('shows the chat of a bot or a room as it is picked, the one already picked too', () => {
    ui.selectBot('b1');
    expect(listInFront(getState())).toBe(false);
    ui.showList();
    expect(listInFront(getState())).toBe(true);
    ui.selectGroup('g1');
    expect(listInFront(getState())).toBe(false);
  });

  it('goes back to the list from a page, and shuts the side panel', () => {
    ui.selectBot('b1');
    ui.openRight('overview');
    ui.openPage('library');
    ui.showList();
    expect(getState()).toMatchObject({ mainPage: null, rightOpen: false, chatOpen: false });
  });

  it('leaves a wide window as it was: the chat beside the list is on screen', () => {
    setState({ narrow: false });
    expect(threadOnScreen(getState(), 't1')).toBe(true);
  });
});
