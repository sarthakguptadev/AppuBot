import type { CSSProperties } from 'react';

/** The accent of the bot's chat or side panel `from` is in (index.css `.bot-accent`), for a panel it opens in a portal, outside them. */
export function accentOf(from: Element | null): { className?: string; style?: CSSProperties } {
  const own = from?.closest<HTMLElement>('.bot-accent')?.style;
  if (!own) return {};
  return { className: 'bot-accent', style: Object.fromEntries([...own].filter((k) => k.startsWith('--ab-bot')).map((k) => [k, own.getPropertyValue(k)])) };
}
