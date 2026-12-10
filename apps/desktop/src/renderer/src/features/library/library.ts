// The Library's pieces outside its page: where a shared file came from (`ChatRef`), going back to its message from
// the page, the gallery or the file viewer, the pictures kept in messages (read once, then kept a while), and the
// day headings.
import type { LibraryItem } from '@appubot/protocol';
import { intlLocale } from '@appubot/chat-core';
import { activeComputer, rpc } from '../../lib/gateway';
import { getState, upsertThreads } from '../../lib/store';
import { t } from '../../lib/i18n';
import { openMessage } from '../search/messageSearch';
import { closeGallery } from '../chat/imageGallery';
import { closeFileViewer } from '../files/FileViewer';

/** the message a file was shared in */
export interface ChatRef { threadId: string; botId: string; messageId: string }

export const chatOf = (i: LibraryItem): ChatRef => ({ threadId: i.threadId, botId: i.botId, messageId: i.messageId });

/** a ChatRef in a DOM attribute (the gallery reads it back from its tiles) */
export const chatAttr = (c: ChatRef): string => `${c.threadId} ${c.botId} ${c.messageId}`;
export function parseChatAttr(v: string | null): ChatRef | undefined {
  const [threadId, botId, messageId] = (v ?? '').split(' ');
  return threadId && botId && messageId ? { threadId, botId, messageId } : undefined;
}

/** Open the chat at the message: an older chat the app wasn't sent is fetched first, with its bot's others. */
export async function goToChat(c: ChatRef): Promise<void> {
  closeGallery();
  closeFileViewer();
  if (!getState().threads.some((x) => x.id === c.threadId)) {
    await rpc('threads.list', { botId: c.botId, limit: 1000 }).then(upsertThreads, () => undefined);
  }
  await openMessage(c.threadId, c.messageId);
}

/** pictures kept in messages, as data URLs, by computer and item (the newest few hundred) */
const pictures = new Map<string, Promise<string>>();
const PICTURES_KEPT = 300;

/** A picture kept in its message (`LibraryItem.picture`), as a data URL; '' when it can't be read. */
export function pictureSrc(i: Pick<LibraryItem, 'key' | 'messageId' | 'part'>): Promise<string> {
  const key = `${activeComputer()}|${i.key}`;
  let p = pictures.get(key);
  if (!p) {
    p = rpc('files.picture', { messageId: i.messageId, part: i.part }).then((r) => `data:${r.mimeType};base64,${r.data}`, () => '');
    pictures.set(key, p);
    for (const k of pictures.keys()) { if (pictures.size <= PICTURES_KEPT) break; pictures.delete(k); }
  }
  return p;
}

/** midnight of a time's day, here */
export function dayOf(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** a day's heading: Today, Yesterday, else its date (with its year when it isn't this one) */
export function dayHeading(day: number, now = Date.now()): string {
  const today = dayOf(now);
  if (day === today) return t('library.when.today');
  if (day === dayOf(today - 1)) return t('shared.time.yesterday');
  const d = new Date(day);
  const year = d.getFullYear() !== new Date(now).getFullYear();
  return d.toLocaleDateString(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
}

/** items by day, newest first, in the order they came */
export function byDay<T extends { createdAt: number }>(items: readonly T[]): { day: number; items: T[] }[] {
  const out: { day: number; items: T[] }[] = [];
  for (const i of items) {
    const day = dayOf(i.createdAt);
    const last = out[out.length - 1];
    if (last?.day === day) last.items.push(i);
    else out.push({ day, items: [i] });
  }
  return out;
}

export type LibraryWhen = 'all' | 'today' | 'week' | 'month' | 'year';

/** when a period starts, here (undefined: any time) */
export function sinceOf(when: LibraryWhen, now = Date.now()): number | undefined {
  const today = dayOf(now);
  const back = (days: number) => { const d = new Date(today); d.setDate(d.getDate() - days); return d.getTime(); };
  switch (when) {
    case 'today': return today;
    case 'week': return back(6);
    case 'month': return back(29);
    case 'year': { const d = new Date(today); d.setFullYear(d.getFullYear() - 1); return d.getTime(); }
    default: return undefined;
  }
}
