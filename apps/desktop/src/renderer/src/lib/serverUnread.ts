/**
 * The computer's own count of unread replies (`Thread.unread`) brought onto this screen: a routine's result or an
 * answer that came while this screen wasn't connected (the app closed, another computer on screen) still shows its
 * badge. A thread read here is read on the computer too (`threads.read`), so every screen clears it.
 */
import { getState, threadOnScreen, ui, useStore } from './store';
import { rpc } from './gateway';

/** a thread just read here: what the computer says about it is stale until its `threads.read` lands */
const readHere = new Map<string, number>();
const STALE_MS = 15_000;

function visible(): boolean { return document.hasFocus() && document.visibilityState === 'visible'; }

function tellRead(threadId: string): void {
  readHere.set(threadId, Date.now());
  void rpc('threads.read', { id: threadId }).catch(() => undefined);
}

function sync(): void {
  const s = getState();
  for (const t of s.threads) {
    const u = t.unread;
    if (!u?.count) continue;
    if (Date.now() - (readHere.get(t.id) ?? 0) < STALE_MS) continue;
    if (threadOnScreen(s, t.id) && visible()) { tellRead(t.id); continue; }
    ui.setUnread(t.id, u.from, u.count);
  }
}

let started = false;
export function startServerUnread(): void {
  if (started) return;
  started = true;
  useStore.subscribe((s, prev) => {
    if (s.threads !== prev.threads) sync();
    if (s.unread !== prev.unread) {
      // read here: the computer forgets its count too
      for (const id of Object.keys(prev.unread)) {
        if (s.unread[id]) continue;
        if (s.threads.find((t) => t.id === id)?.unread) tellRead(id);
      }
    }
  });
  sync();
}
