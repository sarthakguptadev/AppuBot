/**
 * The bot roster (adapted from Akeru Bot, MIT; shared by the desktop sidebar and the phone's Chats tab): one row per bot showing
 * its latest message (from whichever of its threads), an unread dot, and whether it is working or needs you.
 */
import { currentChat, ownThread, shownPreview, stripMarkdown, type Bot, type Thread } from '@appubot/protocol';
import { t } from './i18n';

export type BotPresence = 'working' | 'needs-you' | null;

/** Working while one of its threads runs; needs you while one waits on an answer or an approval. */
export function presenceOf(thread: Pick<Thread, 'status'> | readonly Pick<Thread, 'status'>[] | undefined, waiting: boolean): BotPresence {
  const list = thread === undefined ? [] : Array.isArray(thread) ? thread : [thread as Pick<Thread, 'status'>];
  if (waiting || list.some((t) => t.status === 'waiting')) return 'needs-you';
  if (list.some((t) => t.status === 'running')) return 'working';
  return null;
}

export interface RosterRow<B extends Bot = Bot, T extends Thread = Thread> {
  bot: B;
  /** the bot's current thread (where turns that name no thread go; absent until the first message) */
  chat: T | undefined;
  /** its thread with the latest message (a Telegram chat's too): the row's preview and time */
  latest: T | undefined;
  /** its chat has a reply the user hasn't seen (`everyChat`: any of its threads) */
  unread: boolean;
  /**
   * its threads with something for the person, the one to open first at the front: those waiting on an answer or an
   * approval, then those with a reply not seen yet (none the person archived); its own chat leads each, then the newest
   */
  calls: T[];
  presence: BotPresence;
}

/**
 * Rows for `bots` (in order), filtered by `query` on name and job. `waiting` holds thread ids with a pending approval.
 * `everyChat`: the row is all there is of the bot in the list, so a reply in any of its threads marks it.
 */
export function buildRoster<B extends Bot, T extends Thread>(
  bots: readonly B[],
  threads: readonly T[],
  opts: { unread: Readonly<Record<string, unknown>>; waiting: ReadonlySet<string>; query?: string; everyChat?: boolean },
): RosterRow<B, T>[] {
  const needle = (opts.query ?? '').trim().toLowerCase();
  return bots
    .filter((b) => !needle || b.name.toLowerCase().includes(needle) || b.job.toLowerCase().includes(needle))
    .map((b) => {
      // its threads for groups and workflows belong to the rooms and boards, not to its row
      const botThreads = threads.filter((t) => t.botId === b.id && ownThread(t));
      let latest: T | undefined;
      for (const t of botThreads) {
        if (!shownPreview(t.lastMessagePreview)) continue;
        if (!latest || t.updatedAt > latest.updatedAt) latest = t;
      }
      const chat = (b.mainThreadId ? threads.find((t) => t.id === b.mainThreadId) : undefined) ?? currentChat(threads, b.id);
      const asks = (t: T): boolean => t.status === 'waiting' || opts.waiting.has(t.id);
      const fresh = (t: T): boolean => !!opts.unread[t.id] && !t.archivedAt;
      const calls = botThreads.filter((t) => asks(t) || fresh(t))
        .sort((x, y) => Number(asks(y)) - Number(asks(x)) || Number(y.id === chat?.id) - Number(x.id === chat?.id) || y.updatedAt - x.updatedAt);
      return {
        bot: b,
        chat,
        latest,
        // a bot with a main thread: its own chat's (its threads carry their marks in the lists); else any of its chats
        unread: opts.everyChat ? calls.some(fresh) : b.mainThreadId ? !!opts.unread[b.mainThreadId] : botThreads.some((t) => !!opts.unread[t.id]),
        calls,
        presence: presenceOf(botThreads, botThreads.some((t) => opts.waiting.has(t.id))),
      };
    });
}

/** The row's second line: "Needs you…", "Working…", the last message (markdown stripped), the bot's job, or "Say hi". */
export function rosterPreview(bot: Pick<Bot, 'job'>, chat: Pick<Thread, 'lastMessagePreview'> | undefined, presence: BotPresence): string {
  if (presence === 'needs-you') return t('shared.roster.needsYou');
  const last = shownPreview(chat?.lastMessagePreview);
  if (presence === 'working' && !last) return t('shared.roster.working');
  const preview = last ? stripMarkdown(last) : bot.job;
  return preview || t('shared.roster.sayHi');
}
