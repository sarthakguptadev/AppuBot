/**
 * One-shot acts for bot avatars (chat-core BOT_ACTS, 2026-12-07): something happens to a bot (a turn failed, a long job
 * done, a reaction, its chat opened, a new bot) and every avatar of it on screen plays the act once. `'*'` plays it on
 * every bot (the user is back after a while). Avatars read it in BotAvatar.tsx; an avatar that mounts within a moment of
 * its bot's act (a new bot's first avatar) still plays it.
 */
import { create } from 'zustand';
import type { BotAct } from '@appubot/chat-core';

export interface BotActEvent { act: BotAct; key: number; at: number }

export const useBotActs = create<{ byBot: Record<string, BotActEvent>; all: BotActEvent | null }>()(() => ({ byBot: {}, all: null }));

let seq = 0;
export function playBotAct(botId: string | '*', act: BotAct): void {
  const e: BotActEvent = { act, key: ++seq, at: Date.now() };
  if (botId === '*') useBotActs.setState({ all: e });
  else useBotActs.setState((s) => ({ byBot: { ...s.byBot, [botId]: e } }));
}

/** How recent an act an avatar that mounts late still plays (ms). */
export const LATE_ACT_MS = 1500;
