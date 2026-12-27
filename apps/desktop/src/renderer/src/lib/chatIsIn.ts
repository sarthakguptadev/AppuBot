import { useState } from 'react';
import { IS_WEB } from './platform';
import { useStore } from './store';

/**
 * What can wait may come now. In the web app that code is a download, and it waits for the chat on screen: on a slow
 * connection it held up the socket and the messages by a second. Elsewhere it is on the disk.
 */
export function useChatIsIn(): boolean {
  const now = useStore((s) => !IS_WEB || (s.conn === 'connected' && (!s.selectedThreadId || !!s.convo[s.selectedThreadId]?.loaded)));
  const [was, setWas] = useState(now);
  if (now && !was) setWas(true);
  return was;
}
