// @vitest-environment happy-dom
/** A phone's web app starts on the bots' list, also when what the browser kept is there before the window is measured. */
import { expect, it, vi } from 'vitest';

vi.mock('../../lib/tabRow', () => ({ TAB_ROW: true }));

it('starts on the list with the last chat’s tab kept', async () => {
  vi.stubEnv('VITE_APPUBOT_MOCK', '1');
  window.innerWidth = 393;
  const { computerOnScreen, getState, listInFront, setState } = await import('../../lib/store');
  const { rowKey } = await import('./chatTabsModel');
  const { watchChatTabs } = await import('./chatTabState');
  const { watchNarrow } = await import('../../lib/narrow');
  localStorage.setItem(rowKey(computerOnScreen()), JSON.stringify({ on: 't1', tabs: [{ id: 't1', at: { page: null, botId: 'ada', groupId: null, threadId: 'a1' } }] }));
  setState({ hydrated: true, bots: [{ id: 'ada', name: 'Ada' }], threads: [{ id: 'a1', botId: 'ada', source: 'chat' }], selectedBotId: 'ada', selectedThreadId: 'a1' } as never);
  const stops = [watchChatTabs(), watchNarrow()];
  await new Promise((r) => setTimeout(r, 0));
  expect(getState()).toMatchObject({ narrow: true, chatOpen: false });
  expect(listInFront(getState())).toBe(true);
  for (const stop of stops) stop();
  vi.unstubAllEnvs();
});
