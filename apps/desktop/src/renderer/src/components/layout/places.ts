// The place on screen (chatHistory.ts `Place`): read from the store and the Library's open file, shown again, and whether
// it is still there to show.
import { getState, ui, type AppState, type MainPage } from '../../lib/store';
import { closeFileViewer, useFileViewer } from '../../features/files/openedFile';
import type { Place } from './chatHistory';

export function placeOf(s: Pick<AppState, 'mainPage' | 'selectedBotId' | 'selectedGroupId' | 'selectedThreadId'> & Partial<Pick<AppState, 'workflowId'>>): Place {
  const { file, chat, page } = useFileViewer.getState();
  return {
    page: s.mainPage, botId: s.selectedBotId, groupId: s.selectedGroupId, threadId: s.selectedGroupId ? null : s.selectedThreadId,
    ...(s.mainPage === 'workflows' ? { workflowId: s.workflowId ?? null } : {}),
    ...(s.mainPage === 'library' && file && page ? { file: { file, ...(chat ? { chat } : {}) } } : {}),
  };
}

export function showPlace(to: Place): void {
  if (to.page === 'library') {
    const open = useFileViewer.getState();
    if (to.file) useFileViewer.setState({ file: to.file.file, chat: to.file.chat, page: true, from: undefined });
    else if (open.page) closeFileViewer();
  }
  const s = getState();
  if (to.page) ui.openPage(to.page as MainPage, undefined, to.page === 'workflows' ? to.workflowId ?? null : undefined);
  else if (to.groupId) {
    if (to.botId && to.botId !== s.selectedBotId) ui.selectBot(to.botId);
    ui.selectGroup(to.groupId);
  } else if (to.threadId && s.threads.some((t) => t.id === to.threadId)) ui.openThread(to.threadId);
  else ui.selectBot(to.botId);
}
