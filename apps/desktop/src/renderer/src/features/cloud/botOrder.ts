/**
 * Moving a bot in the sidebar's list (chat-core `botOrder.ts` says where it goes). Each bot's place is kept on its own
 * computer (`Bot.order`, through `bots.update`), so the phone and every window list it the same:
 *
 * - the computer on screen takes it at once (shown at once, put back if it refuses);
 * - this Mac, while another computer is on screen, takes it through its own gateway, which is always connected;
 * - a cloud computer or server not on screen is never woken for it: an awake one followed under All takes it through
 *   its watch (`watchCall`); otherwise its new places wait here (kept on disk, and shown in the list meanwhile) and go
 *   to it the next time it is on screen.
 */
import { create } from 'zustand';
import { moveTo, placeOf, type BotListing } from '@appubot/chat-core';
import type { Bot } from '@appubot/protocol';
import { optimistic } from '../../lib/optimistic';
import { localGateway, rpc } from '../../lib/gateway';
import { t } from '../../lib/i18n';
import { MAC } from './rosters';
import { watchCall } from './watchList';

const STORE_KEY = 'appubot.botOrder.waiting';

/** places waiting for their computer: by computer key, then bot id */
export type WaitingOrders = Record<string, Record<string, number>>;

function load(): WaitingOrders {
  try {
    const o = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as unknown;
    return o && typeof o === 'object' ? (o as WaitingOrders) : {};
  } catch { return {}; }
}

export const useWaitingOrders = create<{ waiting: WaitingOrders }>()(() => ({ waiting: typeof localStorage === 'undefined' ? {} : load() }));

function setWaiting(fn: (w: WaitingOrders) => WaitingOrders): void {
  const waiting = fn(useWaitingOrders.getState().waiting);
  useWaitingOrders.setState({ waiting });
  try { localStorage.setItem(STORE_KEY, JSON.stringify(waiting)); } catch { /* no storage: kept for this run */ }
}

/** Adds (`order` a number) or drops (`undefined`) one waiting place. */
export function waitingWith(w: WaitingOrders, key: string, botId: string, order: number | undefined): WaitingOrders {
  const mine = { ...w[key] };
  if (order === undefined) delete mine[botId];
  else mine[botId] = order;
  const next = { ...w };
  if (Object.keys(mine).length) next[key] = mine;
  else delete next[key];
  return next;
}

/** A computer's bots with the places still waiting for it laid over them. */
export function withWaiting(bots: Bot[], mine: Record<string, number> | undefined): Bot[] {
  if (!mine) return bots;
  return bots.map((b) => (mine[b.id] === undefined || mine[b.id] === b.order ? b : { ...b, order: mine[b.id] }));
}

/** Sends one place to the computer on screen: shown at once, put back (with a toast) if it refuses. */
function placeHere(bot: Bot, order: number): Promise<unknown> {
  return optimistic(
    [{ kind: 'patch', coll: 'bots', id: bot.id, fields: { order } }],
    () => rpc('bots.update', { id: bot.id, patch: { order } }),
    { errorTitle: t('app.error.move', { name: bot.name }), answered: (b) => ({ coll: 'bots', entity: b }) },
  );
}

/** Sends this Mac's waiting places through its own gateway, while another computer is on screen. */
function placeOnMac(bot: Bot, order: number): void {
  void localGateway().call('bots.update', { id: bot.id, patch: { order } })
    .then(() => setWaiting((w) => (w[MAC]?.[bot.id] === order ? waitingWith(w, MAC, bot.id, undefined) : w)))
    .catch(() => { /* waits for this Mac to be on screen */ });
}

/** Sends a waiting place through the watch of an awake computer that takes it (`watchCall`); else it waits as before. */
function placeWatched(key: string, bot: Bot, order: number): void {
  const sent = watchCall(key, 'bots.update', { id: bot.id, patch: { order } });
  void sent?.then(() => setWaiting((w) => (w[key]?.[bot.id] === order ? waitingWith(w, key, bot.id, undefined) : w))).catch(() => { /* waits for it to be on screen */ });
}

/**
 * Drops the row at `from` of `listed` (the sidebar's rows, in order) at slot `to`, writing each new place to the
 * moved bot's own computer. `here`: the key of the computer on screen.
 */
export function moveBot(listed: readonly BotListing[], from: number, to: number, here: string): void {
  const changes = moveTo(listed.map((r) => ({ id: `${r.key}/${r.bot.id}`, place: placeOf(r.bot) })), from, to);
  for (const c of changes) {
    const row = listed.find((r) => `${r.key}/${r.bot.id}` === c.id);
    if (!row) continue;
    if (row.key === here) { void placeHere(row.bot, c.order); continue; }
    setWaiting((w) => waitingWith(w, row.key, row.bot.id, c.order));
    if (row.key === MAC) placeOnMac(row.bot, c.order);
    else placeWatched(row.key, row.bot, c.order);
  }
}

const sending = new Set<string>();

/**
 * The computer on screen (`here`, its bots as the store has them) takes the places that waited for it. One already
 * there is forgotten; one that fails, or whose bot isn't in `bots`, waits for the next time.
 */
export function sendWaiting(here: string, bots: readonly Bot[]): void {
  const mine = useWaitingOrders.getState().waiting[here];
  if (!mine) return;
  for (const [id, order] of Object.entries(mine)) {
    const bot = bots.find((b) => b.id === id);
    const tag = `${here}/${id}`;
    if (!bot || sending.has(tag)) continue;
    if (bot.order === order) { setWaiting((w) => waitingWith(w, here, id, undefined)); continue; }
    sending.add(tag);
    void rpc('bots.update', { id, patch: { order } })
      .then(() => setWaiting((w) => (w[here]?.[id] === order ? waitingWith(w, here, id, undefined) : w)))
      .catch(() => { /* tried again the next time it is on screen */ })
      .finally(() => sending.delete(tag));
  }
}
