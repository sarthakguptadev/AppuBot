// Back and forward through the places opened in this window, like a browser's history: the last 50 (a bot's chat, a
// thread inside it, a group's room, or a page in the chat's place: Dashboard, Library…). Opening one after going back
// drops what was ahead.
import type { FileAttachment } from '@appubot/protocol';
import type { ChatRef } from '../../features/library/library';

/** a file open in the Library's place, and the message it was shared in */
export interface OpenedFile { file: FileAttachment; chat?: ChatRef }
/** What is on screen: a page (`page`, with the workflow or the file open on it), else a bot's thread or a group's room. */
export interface Place { page?: string | null; botId: string | null; groupId: string | null; threadId: string | null; workflowId?: string | null; file?: OpenedFile | null }

export interface History { back: readonly Place[]; forward: readonly Place[] }

export const HISTORY_MAX = 50;
export const EMPTY_HISTORY: History = { back: [], forward: [] };

export const samePlace = (a: Place, b: Place): boolean => (a.page ?? null) === (b.page ?? null)
  && ((a.page ?? null) !== null ? (a.workflowId ?? null) === (b.workflowId ?? null) && a.file?.file.id === b.file?.file.id
    : a.botId === b.botId && a.groupId === b.groupId && a.threadId === b.threadId);
/** nothing to come back to: no chat, or a new tab with nothing opened in it */
const blank = (p: Place): boolean => p.page === 'start' || (!p.page && !p.botId && !p.groupId && !p.threadId);

/** The person went from `from` to `to` themselves: `from` goes on the back list, and nothing is ahead any more. */
export function visit(h: History, from: Place, to: Place): History {
  if (samePlace(from, to)) return h;
  if (blank(from)) return h.forward.length ? { back: h.back, forward: [] } : h;
  const last = h.back[h.back.length - 1];
  const back = last && samePlace(last, from) ? h.back : [...h.back, from].slice(-HISTORY_MAX);
  return { back, forward: [] };
}

/**
 * One step back (or forward) from `here`, skipping places that are gone (`exists`): where to go, and the history
 * after the step. Undefined when there is nowhere to go.
 */
export function step(h: History, here: Place, dir: 'back' | 'forward', exists: (p: Place) => boolean): { to: Place; history: History } | undefined {
  const from = [...(dir === 'back' ? h.back : h.forward)];
  const other = [...(dir === 'back' ? h.forward : h.back)];
  while (from.length) {
    const to = from.pop()!;
    if (!exists(to) || samePlace(to, here)) continue;
    if (!blank(here)) other.push(here);
    const next = other.slice(-HISTORY_MAX);
    return { to, history: dir === 'back' ? { back: from, forward: next } : { back: next, forward: from } };
  }
  return undefined;
}
