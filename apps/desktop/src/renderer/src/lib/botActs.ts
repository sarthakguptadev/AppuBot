/**
 * One-shot acts for bot avatars (chat-core BOT_ACTS): something happens to a bot (a turn failed, a long job done, a
 * reaction on its message, its chat opened, a new bot) and every avatar of it on screen plays the act once
 * (components/ui/BotAvatar.tsx). An avatar that mounts just after its bot's act (a new bot's first one) still plays it.
 */
import { create } from 'zustand';
import type { BotAct } from '@appubot/chat-core';

export interface BotActCue { act: BotAct; key: number; at: number }

export const useBotActs = create<{ byBot: Record<string, BotActCue> }>()(() => ({ byBot: {} }));

let key = 0;
export function playBotAct(botId: string, act: BotAct): void {
  const cue: BotActCue = { act, key: ++key, at: Date.now() };
  useBotActs.setState((s) => ({ byBot: { ...s.byBot, [botId]: cue } }));
}

/** How long after its bot's act an avatar that mounts still plays it, ms. */
export const LATE_ACT_MS = 1200;

/** A turn this long earns its bot the proud act when it ends well, ms. */
export const LONG_TURN_MS = 90_000;
