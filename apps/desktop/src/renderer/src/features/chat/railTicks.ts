// The arithmetic of the scroll rail (ScrollRail.tsx): one tick per message you sent, which one you are reading, how
// wide each tick draws as the pointer fans them out, and the words its card shows. Kept free of React for tests.
import { stripMarkdown, type Message } from '@appubot/protocol';

/** a tick's spacing, and the share of the rail's height the ticks may take at most */
export const TICK_PITCH = 8;
export const RAIL_SHARE = 0.64;

/** What you said in a message, as one line for its tick's card: quotes left out, Markdown dropped. */
export function questionLine(m: Pick<Message, 'parts'>): string {
  const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  const own = text.split('\n').filter((l) => !l.trimStart().startsWith('>')).join('\n');
  return stripMarkdown(own || text).replace(/\s+/g, ' ').trim();
}

/** The start of the bot's answer to the message at `index` (the next reply's words), or '' while there is none. */
export function answerStart(messages: readonly Pick<Message, 'role' | 'parts'>[], index: number): string {
  for (let i = index + 1; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === 'user') return '';
    const words = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ');
    if (words.trim()) return stripMarkdown(words).replace(/\s+/g, ' ').trim().slice(0, 240);
  }
  return '';
}

/** The tick you are reading: the last message whose top has passed the view's upper third (the first before any has). */
export function currentTick(tops: readonly number[], viewTop: number, viewHeight: number): number {
  const line = viewTop + viewHeight / 3;
  let at = 0;
  for (let i = 0; i < tops.length; i++) if (tops[i]! <= line) at = i;
  return at;
}

/** How far apart the ticks sit so `count` of them fit in the rail's share of `height`. */
export const tickPitch = (count: number, height: number): number => (count > 1 ? Math.min(TICK_PITCH, (height * RAIL_SHARE) / (count - 1)) : TICK_PITCH);

/**
 * A tick's width: 4px, the one you are reading 8px. While the pointer is on the rail they fan out around the tick
 * under it: that one 16px, its neighbours 12px, the next ones 10px (never narrower than they were).
 */
export function tickWidth(i: number, current: number, hovered: number | null): number {
  const base = i === current ? 8 : 4;
  if (hovered === null) return base;
  const d = Math.abs(i - hovered);
  return Math.max(base, d === 0 ? 16 : d === 1 ? 12 : d === 2 ? 10 : base);
}
