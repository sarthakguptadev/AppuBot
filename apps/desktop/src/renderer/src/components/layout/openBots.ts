/**
 * Which bots have their threads listed under them in the sidebar. Every bot starts closed when the app opens, and the
 * thread the app opens on leaves its bot closed. A thread opened after that opens its bot, so it shows where it sits;
 * closing the bot again sticks until another thread is opened.
 */
export interface OpenBots {
  open: ReadonlySet<string>;
  /** the thread on screen last seen (undefined: the app hasn't loaded its bots yet) */
  shown: string | null | undefined;
}

export const closedBots = (): OpenBots => ({ open: new Set(), shown: undefined });

export function setBotOpen(s: OpenBots, botId: string, open: boolean): OpenBots {
  if (s.open.has(botId) === open) return s;
  const next = new Set(s.open);
  if (open) next.add(botId);
  else next.delete(botId);
  return { ...s, open: next };
}

/** The thread on screen changed to `threadId` (of `botId`): the first one, at launch, opens nothing. */
export function threadShown(s: OpenBots, threadId: string | null, botId: string | undefined): OpenBots {
  if (threadId === s.shown) return s;
  const first = s.shown === undefined;
  const next = { ...s, shown: threadId };
  return first || !botId ? next : setBotOpen(next, botId, true);
}
