/**
 * A message one bot sent another (`message_bot`) or every bot (`message_bots`), read from its tool call for the card
 * the chat shows it as: who it went to, what it said, and where the answer stands.
 */
import type { ToolCallPart } from './toolText';
import { toolOutputText } from './turnExtras';

export interface BotExchangeReply { name: string; text: string }
export interface BotExchange {
  /** the bot it went to, by name or id as the sender wrote it; null: every bot (or several) */
  to: string | null;
  text: string;
  /** under way (the sender waits), sent (not waiting: the answer comes later), answered, or failed */
  state: 'working' | 'sent' | 'answered' | 'failed';
  replies: BotExchangeReply[];
  /** why it failed */
  error?: string;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function readBotExchange(p: ToolCallPart): BotExchange {
  const input = (p.rawInput && typeof p.rawInput === 'object' ? p.rawInput : {}) as Record<string, unknown>;
  const to = str(input.bot) || null;
  const text = str(input.text);
  if (p.status === 'pending' || p.status === 'in_progress') return { to, text, state: 'working', replies: [] };
  const out = toolOutputText(p).trim();
  if (p.status === 'failed') return { to, text, state: 'failed', replies: [], error: out.replace(/^Error:\s*/i, '').slice(0, 400) };
  // one bot: "Ledger replied:\n…", or sent with no answer yet
  if (to) {
    const m = /^(.+?) replied:\n([\s\S]*)$/.exec(out);
    return m ? { to, text, state: 'answered', replies: [{ name: m[1]!, text: m[2]!.trim() }] } : { to, text, state: 'sent', replies: [] };
  }
  // every bot: "## Name\nreply" blocks
  const replies = out.split(/^## /m).filter((b) => b.trim()).map((b) => {
    const nl = b.indexOf('\n');
    return { name: (nl < 0 ? b : b.slice(0, nl)).trim(), text: nl < 0 ? '' : b.slice(nl + 1).trim() };
  });
  const answered = replies.some((r) => r.text && !/^\((?:still working|sent)/.test(r.text));
  return { to, text, state: answered ? 'answered' : 'sent', replies };
}
