// The loading screen as React sees it (the page's `#start`, web/startScreen.ts): when the logo leaves, and what
// is said under it.
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { useHeldFor } from '../../lib/connectionQuiet';
import { currentGroupChat } from '@appubot/protocol';
import { listInFront, useStore, type AppState } from '../../lib/store';
import { endStart, startPageRead, startShown } from '../../web/startScreen';

/** loading for this long says so under the logo */
const SLOW_MS = 8000;

/** a chat of the bot on screen waits for an answer and its question isn't in yet: this browser's own copy has no questions */
const askComing = (s: AppState): boolean => s.threads.some((th) => th.status === 'waiting' && th.botId === s.selectedBotId && !s.pendingPermissions.some((p) => p.threadId === th.id));

/** the chat on screen has its messages and what it asks, or can't have them, or there is none */
export function chatIsRead(s: AppState): boolean {
  if (listInFront(s)) return true;
  if (s.selectedGroupId) { const group = s.groups.find((g) => g.id === s.selectedGroupId); return !group || !!s.groupLoaded[currentGroupChat(group).id]; }
  const convo = s.selectedThreadId ? s.convo[s.selectedThreadId] : undefined;
  return !s.selectedThreadId || !!convo?.failed || ((!!convo?.loaded || !!convo?.ids.length) && !askComing(s));
}

/** What opens is drawn (`page`: a page in the chat's place; `alone`: a screen of its own, with no chat to wait for): put beside it, the logo leaves it. */
export function StartDone({ page, alone = false }: { page?: string | null; alone?: boolean }): null {
  const chat = useStore((s) => alone || chatIsRead(s));
  useLayoutEffect(() => endStart(page, chat), [page, chat]);
  return null;
}

/** A page's first read is `done`: the logo waits for it when the app opens on it. */
export function useStartRead(page: 'dashboard' | 'library' | 'planning' | 'workflows' | 'marketplace', done: boolean): void {
  useLayoutEffect(() => { if (done) startPageRead(page); }, [page, done]);
}

/** Words under the logo. */
export function StartWords({ children }: { children: ReactNode }) {
  return <div className="ab-pop pointer-events-none fixed inset-x-0 top-[calc(50%+63px)] z-[91] flex flex-col items-center gap-4 px-6 text-center *:pointer-events-auto *:max-w-[420px]">{children}</div>;
}

/** Words for a load that takes long, while the logo is up. */
export function StartSlow() {
  const t = useT();
  const [left] = useState(() => Math.max(0, SLOW_MS - performance.now()));
  const slow = useHeldFor(true, left);
  return slow && startShown() ? <StartWords><p role="status" className="text-copy text-muted">{t('cloud.pane.moment')}</p></StartWords> : null;
}
