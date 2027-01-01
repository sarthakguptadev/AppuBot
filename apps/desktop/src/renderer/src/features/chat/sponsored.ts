// When a sponsored card may show under a reply, and the one thing its frame is told: the person's own last message,
// without what it quotes, its links, addresses, long numbers, code and bots' names, cut short. Never the bot's words.
import { ownThread, type Bot, type Message, type Thread } from '@appubot/protocol';
import { looksSecret } from '@appubot/chat-core';
import { sensitive } from './sponsoredHold';

/** the most of a message that is passed on */
export const QUESTION_MAX = 300;

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What of a message is passed on ('' for nothing worth it). */
export function questionOf(text: string, botNames: readonly string[] = []): string {
  const names = botNames.map((n) => n.trim()).filter(Boolean).sort((a, b) => b.length - a.length).map(escaped);
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^\s*>.*$/gm, ' ')
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, ' ')
    .replace(/[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g, ' ')
    .replace(/(?:~|\b[A-Za-z]:)?[\\/][^\s\\/]+[\\/]\S*/g, ' ')
    .replace(/\+?\d(?:[\s().-]?\d){6,}/g, ' ');
  const out = (names.length ? plain.replace(new RegExp(`@?(?<![\\p{L}\\p{N}])(?:${names.join('|')})(?![\\p{L}\\p{N}])`, 'giu'), ' ') : plain).replace(/\s+/g, ' ').trim();
  if ((out.match(/\p{L}/gu)?.length ?? 0) < 3) return '';
  return out.length <= QUESTION_MAX ? out : out.slice(0, QUESTION_MAX).replace(/\s+\S*$/, '');
}

const textOf = (m: Message) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');

/** how many of the person's messages back a sensitive one still keeps cards out of the chat */
const RECENT = 20;
const held = new WeakMap<Message, boolean>();
/** whether a message of the person's, or the name of a file with it, may be about something sensitive (sponsoredHold.ts) */
function isHeld(m: Message): boolean {
  let is = held.get(m);
  if (is === undefined) {
    is = sensitive(m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : p.type === 'file' ? [p.file.name, p.file.caption ?? ''] : p.type === 'voice' ? [p.transcript ?? ''] : [])).join('\n'));
    held.set(m, is);
  }
  return is;
}

/**
 * The reply a card may sit under and what is asked for it, or null. Only the chat's newest message, a reply that
 * finished with words of its own to something the person wrote, in their own chat with a bot nobody else reads: not a
 * hello, a question or form, a failure, a routine's run, another bot's answer, a messaging app's chat, a room or a
 * workflow, nor after a message with what looks like a secret in it, nor an answer its AI says it refused, nor while one
 * of the person's recent messages in the chat may be about sex, health, harm, a child or a password.
 */
export function sponsoredAsk(o: { thread: Thread; bot: Bot; ids: readonly string[]; byId: Record<string, Message | undefined>; botNames: readonly string[] }): { id: string; question: string } | null {
  const { thread, bot, ids, byId } = o;
  if (!ownThread(thread) || thread.source === 'channel' || bot.shared) return null;
  const reply = byId[ids[ids.length - 1] ?? ''];
  if (!reply || reply.role !== 'agent' || reply.status !== 'complete' || reply.via === 'system' || reply.from || reply.error || reply.stopReason === 'refusal') return null;
  if (!textOf(reply).trim() || reply.parts.some((p) => p.type === 'question' || (p.type === 'system' && p.level === 'error'))) return null;
  const asked: Message[] = [];
  for (let i = ids.length - 2; i >= 0; i--) {
    const m = byId[ids[i]!];
    if (m?.role !== 'user') break;
    asked.push(m);
  }
  const last = asked[0];
  if (!last || asked.some((m) => (m.via !== 'desktop' && m.via !== 'mobile') || m.routine || m.from || looksSecret(textOf(m)))) return null;
  const question = questionOf(textOf(last), o.botNames);
  if (!question) return null;
  for (let i = ids.length - 2, n = 0; i >= 0 && n < RECENT; i--) {
    const m = byId[ids[i]!];
    if (m?.role !== 'user') continue;
    if (isHeld(m)) return null;
    n += 1;
  }
  return { id: reply.id, question };
}
