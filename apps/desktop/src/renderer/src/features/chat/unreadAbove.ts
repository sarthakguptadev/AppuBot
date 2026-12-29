import type { Message } from '@appubot/protocol';

/** the bot's replies from the first unread one on (that one included) */
export function repliesFrom(list: readonly (Pick<Message, 'id' | 'role'> | undefined)[], from: string): number {
  const at = list.findIndex((m) => m?.id === from);
  if (at < 0) return 0;
  let n = 0;
  for (let i = at; i < list.length; i++) if (list[i]?.role === 'agent') n++;
  return n;
}

/**
 * Where the first unread reply is against the view: `above` (scrolled past, or older than what is drawn), `seen` (its
 * top is in view now), or `below`.
 */
export function unreadPlace(row: { top: number } | null, view: { top: number; bottom: number }): 'above' | 'seen' | 'below' {
  if (!row || row.top < view.top - 1) return 'above';
  return row.top < view.bottom ? 'seen' : 'below';
}
