/**
 * Bots dragged in the sidebar (2026-12-05): onto the pinned tiles to pin one, onto a folder to put it there, onto the
 * list itself to take it out of its folder (and off the pins), and onto another bot's row to take its place beside it
 * (the manual roster order, `Bot.rank`). HTML drag and drop, the bot's id in its own type, so nothing else (a file,
 * text) is taken for a bot.
 */
import { useState, type DragEvent } from 'react';
import { create } from 'zustand';
import { botRankKey } from '@appubot/chat-core';
import type { Bot } from '@appubot/protocol';
import { setPinned, updateBot } from '../../lib/actions';
import { updateSettings } from '../../lib/choices';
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

/** A bot's roster bucket: the pinned tiles, one folder, or the loose list — where its row sits. */
const bucketOf = (b: Bot): string => (b.pinned ? 'pin' : b.folder ? `folder:${b.folder}` : 'root');

const byManual = (a: Bot, b: Bot): number => botRankKey(a) - botRankKey(b) || a.createdAt - b.createdAt || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

/**
 * Puts the dragged bot beside `targetId` (`after` when dropped on its lower/right half), in the target's bucket:
 * onto a pinned tile it pins (keeping its folder, like `dropBot`), onto a listed row it takes that folder (and unpins).
 * The rank is fractional between the new neighbours — one save — and the bucket is re-ranked whole only once a gap
 * has been halved away. A drop made while another sort order shows returns the roster to manual first, so the place
 * it was dropped is the place it keeps.
 */
export async function moveBot(id: string, targetId: string, after: boolean): Promise<void> {
  const bots = getState().bots;
  const dragged = bots.find((b) => b.id === id);
  const target = bots.find((b) => b.id === targetId);
  if (!dragged || !target || id === targetId) return;
  const sort = getState().settings?.rosterSort;
  if (sort && sort !== 'manual') await updateSettings({ rosterSort: 'manual' });
  const bucket = bucketOf(target);
  const patch = bucket === 'pin' ? { pinned: true } : { pinned: false, folder: target.folder ?? '' };
  const joined = (b: Bot): boolean => b.id === dragged.id || bucketOf(b) === bucket;
  const container = bots.filter(joined).sort(byManual);
  const without = container.filter((b) => b.id !== dragged.id);
  const at = without.findIndex((b) => b.id === targetId) + (after ? 1 : 0);
  if (at < 0) return;
  const order = [...without.slice(0, at), dragged, ...without.slice(at)];
  const stays = bucketOf(dragged) === bucket && order.every((b, i) => b.id === container[i]?.id);
  if (stays) return;
  const prev = order[at - 1];
  const next = order[at + 1];
  const gap = prev && next ? botRankKey(next) - botRankKey(prev) : 0;
  if (prev && next && gap <= 0.01) {
    await Promise.all(order.map((b, i) => {
      const rank = (i + 1) * 1024;
      if (b.id === dragged.id) return updateBot(b, { ...patch, rank });
      return b.rank === rank ? undefined : updateBot(b, { rank });
    }));
    return;
  }
  const rank = !prev && !next ? 1024 : !prev ? botRankKey(next!) - 1024 : !next ? botRankKey(prev) + 1024 : (botRankKey(prev) + botRankKey(next!)) / 2;
  await updateBot(dragged, { ...patch, rank });
}

/** Which half of a row a drag is over, and the line it wears there (before/after along `axis`). */
export function useBotRowDrop(targetId: string, axis: 'x' | 'y'): { side: 'before' | 'after' | null; props: { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } } {
  const [side, setSide] = useState<'before' | 'after' | null>(null);
  const isBot = (e: DragEvent) => e.dataTransfer.types.includes(BOT_MIME);
  const sideOf = (e: DragEvent): 'before' | 'after' => {
    const r = e.currentTarget.getBoundingClientRect();
    const pos = axis === 'y' ? e.clientY - r.top : e.clientX - r.left;
    return pos < (axis === 'y' ? r.height : r.width) / 2 ? 'before' : 'after';
  };
  return {
    side,
    props: {
      onDragOver: (e) => {
        if (!isBot(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        setSide(sideOf(e));
      },
      onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSide(null); },
      onDrop: (e) => {
        if (!isBot(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const dropAfter = sideOf(e) === 'after';
        setSide(null);
        useBotDrag.setState({ id: null });
        const id = e.dataTransfer.getData(BOT_MIME);
        if (id && id !== targetId) void moveBot(id, targetId, dropAfter);
      },
    },
  };
}

/** the insertion line a row wears while a bot is over its first/second half */
export const DROP_LINE = {
  before: 'shadow-[inset_0_2px_0_var(--ab-accent)]',
  after: 'shadow-[inset_0_-2px_0_var(--ab-accent)]',
  beforeX: 'shadow-[inset_2px_0_0_var(--ab-accent)]',
  afterX: 'shadow-[inset_-2px_0_0_var(--ab-accent)]',
} as const;

/** the ring a drop target wears while a bot is over it */
export const DROP_OVER = 'shadow-[inset_0_0_0_2px_var(--ab-accent)] bg-[color-mix(in_srgb,var(--ab-accent)_10%,transparent)]';
