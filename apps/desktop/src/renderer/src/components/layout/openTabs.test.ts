// @vitest-environment happy-dom
/**
 * The row of open tabs (TabRow.tsx, the web): a tab holds a chat or any page, with its own way back and forward. What is
 * opened changes the tab on screen, or picks the tab it is open in; + makes one; closing goes to a neighbour, the last
 * stays; the tabs come back in their order after a reload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('../../lib/tabRow', () => ({ TAB_ROW: true }));

const { getState, setState, ui } = await import('../../lib/store');
const { closeChatTab, openNewTab, stepTab, tabsNow, useChatTabs, watchChatTabs, workflowSaved } = await import('./chatTabState');
const { placeKey, readRow, rowKey } = await import('./chatTabsModel');
const { goHistory, canGoHistory } = await import('./chatNav');
const { closeFileViewer, useFileViewer } = await import('../../features/files/openedFile');
const { WORKFLOWS_KEY } = await import('../../features/workflows/workflowsClient');
const { setSidebarFolded, watchListRoom } = await import('./sidebarFold');
const { TabRow } = await import('./TabRow');
const { ThreadView } = await import('../../features/chat/ThreadView');

const bot = (id: string) => ({ id, name: id[0]!.toUpperCase() + id.slice(1), slug: id, pinned: false, createdAt: 0, updatedAt: 0 });
const wf = (id: string, name: string) => ({ id, name, nodes: [], edges: [], createdAt: 0, updatedAt: 0 });
const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const row = () => { const { ids, on } = tabsNow(); const { tabs } = useChatTabs.getState(); return ids.map((id) => `${placeKey(tabs![id]!.at)}${id === on ? '*' : ''}`); };
const does = async (f: () => unknown) => { await act(async () => { f(); await settle(); }); };

let stop: () => void;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  closeFileViewer();
  useChatTabs.setState({ computer: '', ids: [], on: null }, true);
  setState({
    hydrated: true, bots: [bot('ada'), bot('ben')], groups: [{ id: 'team', name: 'Team', botIds: ['ada', 'ben'], working: [] }], threads: [],
    selectedBotId: 'ada', selectedGroupId: null, selectedThreadId: null, mainPage: null, workflowId: null, settingsSection: null, narrow: false,
    remembered: { [WORKFLOWS_KEY]: { at: 1, value: [wf('w1', 'Alpha'), wf('w2', 'Beta')] } },
  } as never);
  stop = watchChatTabs();
  await settle();
});
afterEach(() => { stop(); });

describe('the open tabs', () => {
  it('open a chat or a page in the tab on screen, each tab with its own way back and forward', async () => {
    expect(row()).toEqual(['b:ada*']);
    await does(() => ui.openPage('library'));
    await does(() => ui.selectGroup('team'));
    expect(row()).toEqual(['g:team*']);
    await does(openNewTab);
    await does(() => ui.openPage('planning'));
    expect(row()).toEqual(['g:team', 'p:planning*']);
    expect(canGoHistory('back')).toBe(false);
    await does(() => ui.selectGroup('team'));
    await does(() => goHistory('back'));
    expect(row()).toEqual(['p:library*', 'p:planning']);
    await does(() => goHistory('back'));
    expect([row(), canGoHistory('back')]).toEqual([['b:ada*', 'p:planning'], false]);
    await does(() => goHistory('forward'));
    expect(getState().mainPage).toBe('library');
  });

  it('pick the tab something is open in already, and a new tab with nothing in it goes', async () => {
    await does(openNewTab);
    await does(openNewTab);
    expect(row()).toEqual(['b:ada', 'p:start*']);
    await does(() => ui.selectBot('ada'));
    expect(row()).toEqual(['b:ada*']);
  });

  it('hold a workflow each, and keep the tab of a blank one when it is saved', async () => {
    await does(() => ui.openPage('workflows', undefined, 'w1'));
    await does(openNewTab);
    await does(() => ui.openPage('workflows', undefined, 'w2'));
    expect(row()).toEqual(['w:w1', 'w:w2*']);
    await does(() => ui.openPage('workflows', undefined, 'w1'));
    expect([row(), getState().workflowId]).toEqual([['w:w1*', 'w:w2'], 'w1']);
    await does(() => workflowSaved('w1', 'w9'));
    expect(row()).toEqual(['w:w9*', 'w:w2']);
  });

  it('hold the Library\'s open file, which a step back closes', async () => {
    await does(() => ui.openPage('library'));
    await does(() => useFileViewer.setState({ file: { id: 'f1', name: 'notes.txt', mimeType: 'text/plain' } as never, page: true }));
    await does(openNewTab);
    await does(() => ui.selectBot('ben'));
    await does(() => ui.openPage('library'));
    expect(useFileViewer.getState().file?.id).toBe('f1');
    await does(() => stepTab('back'));
    expect([getState().mainPage, useFileViewer.getState().file]).toEqual(['library', null]);
  });

  it('close to a neighbour, and the last one stays', async () => {
    await does(openNewTab);
    await does(() => ui.selectBot('ben'));
    await does(() => closeChatTab(tabsNow().on!));
    expect([row(), getState().selectedBotId]).toEqual([['b:ada*'], 'ada']);
    await does(() => closeChatTab(tabsNow().on!));
    expect(row()).toEqual(['b:ada*']);
  });

  it('come back in their order after a reload, on the one that was on screen', async () => {
    await does(openNewTab);
    await does(() => ui.openPage('dashboard'));
    await does(openNewTab);
    await does(() => ui.selectBot('ben'));
    await does(() => ui.openPage('dashboard'));
    const { computer } = useChatTabs.getState();
    expect(readRow(localStorage, computer)?.ids).toHaveLength(3);
    stop();
    useChatTabs.setState({ computer: '', ids: [], on: null }, true);
    setState({ mainPage: null, selectedBotId: 'ada' });
    stop = watchChatTabs();
    await settle();
    expect([row(), getState().mainPage]).toEqual([['b:ada', 'p:dashboard*', 'b:ben'], 'dashboard']);
  });

  it('leave out what this device kept that can\'t be read', () => {
    localStorage.setItem(rowKey('x'), JSON.stringify({ on: 't3', tabs: [{ id: 't1', at: { botId: 'ada' } }, { id: 't2', at: null }, { id: 't3', at: { botId: 'ada' } }, 7] }));
    expect(readRow(localStorage, 'x')).toMatchObject({ ids: ['t1'], on: 't1' });
    localStorage.setItem(rowKey('x'), '{');
    expect(readRow(localStorage, 'x')).toBeNull();
  });
});

describe('the row', () => {
  let root: Root, host: HTMLElement;
  beforeEach(async () => {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => { root.render(createElement(TabRow)); });
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); setSidebarFolded(false); });
  const start = () => host.querySelector<HTMLElement>('.tab-row-start')!;
  const names = () => [...host.querySelectorAll('.open-tab')].map((x) => x.textContent);

  it('names each tab by what it is open on, with no × on the only one', async () => {
    expect(names()).toEqual(['Ada']);
    expect(host.querySelector('[data-tab-close]')).toBeNull();
    for (const f of [() => ui.openPage('library'), () => ui.selectGroup('team'), () => ui.openPage('workflows', undefined, 'w2')]) { await does(openNewTab); await does(f); }
    expect(names()).toEqual(['Ada', 'Library', 'Team', 'Beta']);
    await does(() => host.querySelectorAll<HTMLElement>('.open-tab')[1]!.click());
    expect(getState().mainPage).toBe('library');
    await does(() => host.querySelectorAll<HTMLElement>('[data-tab-close]')[1]!.click());
    expect(names()).toEqual(['Ada', 'Team', 'Beta']);
  });

  it('starts its tabs in one place on every page, moved only by folding the list, which any page can', async () => {
    const [fold] = start().querySelectorAll('button');
    const width = start().style.width;
    await does(() => ui.openPage('library'));
    expect([start().style.width, fold!.disabled]).toEqual([width, false]);
    await does(() => fold!.click());
    expect([start().style.width, 'folded' in start().dataset]).toEqual(['116px', true]);
    await does(() => ui.selectBot('ada'));
    expect([start().style.width, 'folded' in start().dataset]).toEqual(['116px', true]);
  });

  it('folds the list by itself where a page has no room beside it, and has it back as it was', async () => {
    const folded = () => 'folded' in start().dataset;
    const at = async (width: number) => { await does(() => { window.innerWidth = width; window.dispatchEvent(new Event('resize')); }); return folded(); };
    window.innerWidth = 1470;
    const stopRoom = watchListRoom();
    try {
      expect([await at(960), await at(959), await at(1470)]).toEqual([false, true, false]);
      await at(900);
      await does(() => start().querySelector('button')!.click());
      expect([folded(), await at(1470), await at(900)]).toEqual([false, false, true]);
      await at(1470);
      await does(() => setSidebarFolded(true));
      expect([await at(900), await at(1470)]).toEqual([true, true]);
    } finally { stopRoom(); }
  });

  it('has the only back and forward with no chat open; a phone-size window, without the row, keeps the chat\'s own', async () => {
    setState({ bots: [], groups: [], selectedBotId: null });
    await act(async () => { root.render(createElement(ThreadView)); });
    expect([host.querySelector('h1')?.className, host.querySelector('.page-top')]).toEqual(['sr-only', null]);
    await does(() => setState({ narrow: true }));
    expect(host.querySelectorAll('.page-top .page-history button')).toHaveLength(2);
  });
});
