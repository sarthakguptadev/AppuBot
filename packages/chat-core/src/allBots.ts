/**
 * Every computer's bots in one list, the desktop sidebar's and the phone's Home (each app keeps its lists per computer):
 * each computer's rows as the roster builds them, then put together: pinned bots lead as tiles and the rest follow, each
 * set by its place (`botOrder.ts`: where it was dragged, else when it was made), whichever computer it is on, then the
 * groups, newest activity first.
 */
import { buildRoster, type RosterRow } from './roster';
import { byPlace } from './botOrder';
import type { Bot, Group, Thread } from '@appubot/protocol';

/** one computer's lists: `here` it is on screen (the store's), `live` they follow it as it changes */
export interface ComputerLists {
  key: string;
  bots: readonly Bot[];
  threads: readonly Thread[];
  groups: readonly Group[];
  here: boolean;
  live: boolean;
  /** the approvals a list that follows its computer knows it waits on (the one on screen's come in `waiting`) */
  asks?: readonly { threadId: string }[];
}

export interface BotListing extends RosterRow { key: string; here: boolean }
export interface GroupListing { key: string; group: Group; members: Bot[]; here: boolean }

export interface AllBots {
  pinned: BotListing[];
  listed: BotListing[];
  pinnedGroups: GroupListing[];
  groups: GroupListing[];
  /** how many bots in all */
  count: number;
}


/**
 * Every computer's bots and groups as the sidebar lists them. `waiting` (threads with an approval asked) is the
 * computer on screen's, a list following another computer brings its own (`asks`); a list that doesn't follow its
 * computer (a saved copy) shows no one working or waiting, since that may long be over, unless `lastState`: then it
 * shows what it last held, as that computer's own view does from the same copy. `everyChat`: `buildRoster`'s.
 */
export function allBots(parts: readonly ComputerLists[], opts: { unread: Readonly<Record<string, unknown>>; waiting: ReadonlySet<string>; lastState?: boolean; everyChat?: boolean }): AllBots {
  const none = new Set<string>();
  const shows = (p: ComputerLists) => p.live || !!opts.lastState;
  const waitingOf = (p: ComputerLists): ReadonlySet<string> => (p.here ? opts.waiting : shows(p) && p.asks?.length ? new Set(p.asks.map((a) => a.threadId)) : none);
  const rows: BotListing[] = parts.flatMap((p) => buildRoster(p.bots, p.threads, { unread: opts.unread, waiting: waitingOf(p), ...(opts.everyChat ? { everyChat: true } : {}) })
    .map((r) => ({ ...r, ...(shows(p) ? {} : { presence: null }), key: p.key, here: p.here })));
  const order = (list: BotListing[]) => [...list].sort((a, b) => byPlace(a.bot, b.bot));
  const groupRows: GroupListing[] = parts.flatMap((p) => p.groups.map((g) => ({
    key: p.key, group: g, here: p.here,
    members: g.botIds.map((id) => p.bots.find((b) => b.id === id)).filter((b): b is Bot => !!b),
  })));
  return {
    pinned: order(rows.filter((r) => r.bot.pinned)),
    listed: order(rows.filter((r) => !r.bot.pinned)),
    pinnedGroups: groupRows.filter((g) => g.group.pinned),
    groups: groupRows.filter((g) => !g.group.pinned).sort((a, b) => (b.group.lastActiveAt ?? b.group.createdAt) - (a.group.lastActiveAt ?? a.group.createdAt)),
    count: rows.length,
  };
}
