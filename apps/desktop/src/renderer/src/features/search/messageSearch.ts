/**
 * Search across every chat (`search.messages`), for the Search page and the palette: the hits as they come from the
 * computer, grouped by bot and then by chat, and opening one at its message (older pages are read until it is in,
 * then the transcript scrolls to it: `JUMP_EVENT`). A computer from before search asks nothing (`null`).
 */
import type { MessageSearchHit } from '@appubot/protocol';
import { rpc } from '../../lib/gateway';
import { featureUsed } from '../../lib/analytics';
import { loadConversation, openThread } from '../../lib/actions';
import { filesDeleted } from '../../lib/deletedFiles';
import { getState, mergeConversation } from '../../lib/store';
import { JUMP_EVENT, type JumpRequest } from '../chat/Transcript';

/** pages read back at most to reach an old message (200 messages each) */
const PAGES_MAX = 25;
const PAGE = 200;

export interface ChatHits { threadId: string; hits: MessageSearchHit[] }
export interface BotHits { botId: string; chats: ChatHits[] }

/** Whether the computer on screen searches every chat. */
export const canSearchMessages = (): boolean => !!getState().system?.messageSearch;

/** The computer's hits for `query`; null where it can't search. */
export async function searchMessages(query: string, limit = 60): Promise<{ hits: MessageSearchHit[]; indexing: boolean; archivedBefore?: number } | null> {
  if (!canSearchMessages() || !query.trim()) return null;
  featureUsed('search');
  return rpc('search.messages', { query, limit });
}

/** Hits by bot, then by chat, each in the order of its best hit. */
export function groupHits(hits: readonly MessageSearchHit[]): BotHits[] {
  const bots = new Map<string, Map<string, MessageSearchHit[]>>();
  for (const h of hits) {
    let chats = bots.get(h.botId);
    if (!chats) bots.set(h.botId, (chats = new Map()));
    const list = chats.get(h.threadId);
    if (list) list.push(h); else chats.set(h.threadId, [h]);
  }
  return [...bots].map(([botId, chats]) => ({ botId, chats: [...chats].map(([threadId, list]) => ({ threadId, hits: list })) }));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Open a chat at one of its messages. */
export async function openMessage(threadId: string, messageId: string): Promise<void> {
  await openThread(threadId);
  void loadConversation(threadId);
  for (let i = 0; i < 100 && !getState().convo[threadId]?.loaded; i++) await wait(50);
  for (let n = 0; n < PAGES_MAX; n++) {
    const c = getState().convo[threadId];
    if (!c || c.byId[messageId] || !c.hasMore) break;
    const oldest = c.byId[c.ids[0] ?? ''];
    if (!oldest) break;
    const page = await rpc('threads.history', { id: threadId, limit: PAGE, before: { id: oldest.id, createdAt: oldest.createdAt, role: oldest.role } }).catch(() => null);
    if (!page) break;
    filesDeleted(page.deletedFiles ?? []);
    mergeConversation(threadId, page.messages, { hasMore: page.hasMore });
  }
  // the chat draws first, then is told where to go
  requestAnimationFrame(() => window.dispatchEvent(new CustomEvent<JumpRequest>(JUMP_EVENT, { detail: { threadId, messageId } })));
}
