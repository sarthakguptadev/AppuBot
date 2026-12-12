/**
 * How a person's own server answers, as the apps' dot on it shows it, and how many of its chats wait unread. Nothing
 * here is a word the backend or a server sends: the account read's `server.online` and `server.lastSeenAt`, and the
 * last check an app made through AppuBot Connect (a round trip to the server's `/api/health`), read together.
 *
 * - `offline`: the app's last check found no answer, or the account says it isn't heard from (and no check since
 *   found an answer).
 * - `slow`: it answers, but the app's last round trip took over SERVER_SLOW_MS, or the account read found its last
 *   heartbeat older than SERVER_LATE_MS (a beat missed: the backend calls it offline only past 4 minutes).
 * - `online`: else. A paused server has no dot (its icon is amber already): null.
 */
import type { CloudWorkspaceView } from '@appubot/protocol';
import { serverState } from './cloudPhase';

/**
 * A heartbeat older than this when the account was read is a missed one: a server beats every minute and the backend
 * writes an unchanged beat every two, so a server in reach is at most about three minutes old.
 */
export const SERVER_LATE_MS = 200_000;
/** a round trip through AppuBot Connect to the server slower than this reads as slow */
export const SERVER_SLOW_MS = 1_500;
/** the check before switching to a server gives up after this long (the channel opening included) */
export const SERVER_CHECK_TIMEOUT_MS = 8_000;
/** an app's own check counts over the account read for this long, then the read decides again */
export const SERVER_CHECK_FRESH_MS = 5 * 60_000;

export type ServerSignal = 'online' | 'slow' | 'offline';

/** an app's last check of a server: when, whether it answered, and the round trip in ms when it did */
export interface ServerCheck { at: number; ok: boolean; ms?: number }

export function serverSignal(
  s: Pick<CloudWorkspaceView, 'status' | 'computer' | 'server'>,
  o: { now: number; readAt?: number; check?: ServerCheck | null },
): ServerSignal | null {
  const state = serverState(s);
  if (state === 'paused') return null;
  const c = o.check;
  if (c && o.now - c.at < SERVER_CHECK_FRESH_MS) {
    if (!c.ok) return 'offline';
    // an answer counts until a later read says the server went away
    const goneSince = state === 'offline' && o.readAt !== undefined && o.readAt > c.at;
    if (!goneSince) return c.ms !== undefined && c.ms > SERVER_SLOW_MS ? 'slow' : 'online';
  }
  if (state === 'offline') return 'offline';
  const seen = s.server?.lastSeenAt;
  if (seen !== undefined && (o.readAt ?? o.now) - seen > SERVER_LATE_MS) return 'slow';
  return 'online';
}

/** How many of a computer's chats have a reply not seen yet (`unread`: the app's marks by chat id). */
export function unreadChats(threads: readonly { id: string }[] | undefined, unread: Readonly<Record<string, unknown>>): number {
  if (!threads) return 0;
  let n = 0;
  for (const t of threads) if (unread[t.id]) n++;
  return n;
}

/** A count as a small badge shows it: up to 9, then "9+". Nothing at none. */
export function countBadge(n: number): string | null {
  return n > 0 ? (n > 9 ? '9+' : String(n)) : null;
}
