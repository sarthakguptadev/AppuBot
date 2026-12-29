// The file open in the app's viewer (FileViewer.tsx), apart from the viewer itself.
import { create } from 'zustand';
import type { FileAttachment } from '@appubot/protocol';
import type { ChatRef } from '../library/library';

/**
 * `chat`: the message it was shared in, opened from a page of many chats' files (the Library): Go to chat. `page`: shown
 * in the Library's place rather than as a dialog; `from`: what opened it, focused again on close.
 */
export const useFileViewer = create<{ file: FileAttachment | null; chat?: ChatRef; page?: boolean; from?: HTMLElement | null }>(() => ({ file: null }));
export const closeFileViewer = (): void => {
  const from = useFileViewer.getState().from;
  useFileViewer.setState({ file: null, chat: undefined, page: undefined, from: undefined });
  if (from) requestAnimationFrame(() => { if (from.isConnected) from.focus(); });
};
