/**
 * Bots dragged in the sidebar (2026-12-05): onto the pinned tiles to pin one, onto a folder to put it there, onto the
 * list itself to take it out of its folder (and off the pins). HTML drag and drop, the bot's id in its own type, so
 * nothing else (a file, text) is taken for a bot.
 */
import { useState, type DragEvent } from 'react';
import { create } from 'zustand';
import type { Bot } from '@appubot/protocol';
import { setPinned } from '../../lib/actions';
import { getState } from '../../lib/store';
import { setBotFolder } from './folders';

export const BOT_MIME = 'application/x-appubot-bot';

/** the bot being dragged, so the places it can go show themselves */
export const useBotDrag = create<{ id: string | null }>()(() => ({ id: null }));

export function botDragProps(bot: Pick<Bot, 'id'>) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(BOT_MIME, bot.id);
      e.dataTransfer.effectAllowed = 'move';
      useBotDrag.setState({ id: bot.id });
    },
    onDragEnd: () => useBotDrag.setState({ id: null }),
  };
}

export type BotDrop = { pin: true } | { folder: string };

/** Puts the dragged bot where it was dropped. */
export async function dropBot(id: string, to: BotDrop): Promise<void> {
  const bot = getState().bots.find((b) => b.id === id);
  if (!bot) return;
  if ('pin' in to) { if (!bot.pinned) await setPinned(bot, true); return; }
  if (bot.pinned) await setPinned(bot, false);
  await setBotFolder(bot, to.folder);
}

/** A place a bot can be dropped on: its handlers, and whether one is over it now. */
export function useBotDrop(to: BotDrop): { over: boolean; props: { onDragOver: (e: DragEvent) => void; onDragEnter: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } } {
  const [over, setOver] = useState(false);
  const isBot = (e: DragEvent) => e.dataTransfer.types.includes(BOT_MIME);
  return {
    over,
    props: {
      onDragOver: (e) => { if (!isBot(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; },
      onDragEnter: (e) => { if (!isBot(e)) return; e.preventDefault(); e.stopPropagation(); setOver(true); },
      onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
      onDrop: (e) => {
        if (!isBot(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        useBotDrag.setState({ id: null });
        const id = e.dataTransfer.getData(BOT_MIME);
        if (id) void dropBot(id, to);
      },
    },
  };
}

/** the ring a drop target wears while a bot is over it */
export const DROP_OVER = 'shadow-[inset_0_0_0_2px_var(--ab-accent)] bg-[color-mix(in_srgb,var(--ab-accent)_10%,transparent)]';
