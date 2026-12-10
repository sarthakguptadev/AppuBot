/**
 * What a working bot is doing, for its avatar (chat-core botWorkMood over the newest message of its running chat):
 * `listening` until its turn holds anything, then `thinking`, `tool` or `typing`. Undefined while none of its chats
 * runs. `threadId` reads that chat; else the bot's running one.
 */
import { botWorkKind, botWorkMood, type BotMood, type BotWork } from '@appubot/chat-core';
import type { Message } from '@appubot/protocol';
import { useStore, type AppState } from './store';

/** The newest message of the bot's running chat (`threadId`'s, else its running one's), or null while none runs. */
function liveTurn(s: AppState, botId: string | undefined, threadId?: string): Message | undefined | null {
  const t = threadId ? s.threads.find((x) => x.id === threadId) : s.threads.find((x) => x.botId === botId && x.status === 'running');
  if (!t || t.status !== 'running') return null;
  const c = s.convo[t.id];
  const last = c?.ids.length ? c.byId[c.ids[c.ids.length - 1]!] : undefined;
  return last?.role === 'agent' && last.status === 'streaming' ? last : undefined;
}

export function useWorkMood(botId: string | undefined, threadId?: string): BotMood | undefined {
  return useStore((s) => {
    const last = liveTurn(s, botId, threadId);
    return last === null ? undefined : last ? botWorkMood(last.parts) : 'listening';
  });
}

/** What the running tool step of that chat is about (chat-core botWorkKind), for its avatar's motion. */
export function useWorkKind(botId: string | undefined, threadId?: string): BotWork | undefined {
  return useStore((s) => {
    const last = liveTurn(s, botId, threadId);
    return last ? botWorkKind(last.parts) : undefined;
  });
}
