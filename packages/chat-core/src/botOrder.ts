/**
 * A bot's place in the roster (`Bot.order`), shared by the desktop sidebar and the phone's Home. Every bot has a place
 * key: its `order` once it has been moved, else the time it was made, so a roster nobody reordered reads in the order
 * the bots were made, as it always did. Keys of every computer are on that one scale, so the list of all computers is
 * every bot by its key. Moving a bot writes one key, the moved bot's, on its own computer: halfway between its new
 * neighbours' (or a step past the end one's). Only when there is no room left between them does every bot of the
 * list get a fresh key.
 */
import type { Bot } from '@appubot/protocol';

/** the gap a bot moved to either end keeps from the one it passes */
export const ORDER_STEP = 1024;

/** A bot's place: its `order`, else when it was made. */
export function placeOf(bot: Pick<Bot, 'order' | 'createdAt'>): number {
  return typeof bot.order === 'number' && Number.isFinite(bot.order) ? bot.order : bot.createdAt ?? 0;
}

/** Sorts by place; two on the same place by when they were made, then by id, so the list never shuffles. */
export function byPlace(a: Pick<Bot, 'id' | 'order' | 'createdAt'>, b: Pick<Bot, 'id' | 'order' | 'createdAt'>): number {
  return placeOf(a) - placeOf(b) || (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** A key between `before` and `after` (either absent at an end); null when there is no number strictly between them. */
export function placeBetween(before: number | undefined, after: number | undefined): number | null {
  if (before === undefined && after === undefined) return 0;
  if (before === undefined) return after! - ORDER_STEP;
  if (after === undefined) return before + ORDER_STEP;
  const mid = before + (after - before) / 2;
  return mid > before && mid < after ? mid : null;
}

/** one entry of a list as it is shown, in its order: `id` names it to the caller (a computer's key and the bot's id) */
export interface Placed { id: string; place: number }

/** a new key for one entry of the list */
export interface PlaceChange { id: string; order: number }

/**
 * The keys to write when the entry at `from` is dropped at `to` (a slot: before the entry now at `to`, or `list.length`
 * for after the last). Nothing when it lands where it was. Usually only the moved one's; every entry's, a step
 * apart, when its neighbours have no room left between them.
 */
export function moveTo(list: readonly Placed[], from: number, to: number): PlaceChange[] {
  if (from < 0 || from >= list.length || to < 0 || to > list.length || to === from || to === from + 1) return [];
  const moved = list[from]!;
  const rest = list.filter((_, i) => i !== from);
  const at = to > from ? to - 1 : to;
  const key = placeBetween(rest[at - 1]?.place, rest[at]?.place);
  if (key !== null) return [{ id: moved.id, order: key }];
  const next = [...rest.slice(0, at), moved, ...rest.slice(at)];
  const start = list.reduce((m, e) => Math.min(m, e.place), Infinity);
  return next.map((e, i) => ({ id: e.id, order: start + i * ORDER_STEP })).filter((c, i) => c.order !== next[i]!.place);
}
