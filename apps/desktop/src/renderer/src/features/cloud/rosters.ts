/**
 * What the sidebar lists of the computers that are not on screen, so every bot of every computer shows in one list.
 * The window still talks to one computer at a time (cloudClient.ts: an open connection keeps a cloud computer awake),
 * so nothing here opens a connection or wakes anything:
 *
 * - the computer that just left the screen: its bots, chats and groups as they were (`keepRoster`, from the swap);
 * - this Mac, while another computer is on screen: its own gateway goes on telling the window about its bots and chats
 *   (lib/boot.ts leaves those events out of the store meanwhile), and they keep its list up to date here (`macAway`);
 * - a cloud computer or server not on screen this run: its saved copy, read from this Mac's disk
 *   (cloudClient `loadRosters`). One never opened on this Mac has none, and lists no bots until it is.
 * - an awake one while every computer is listed: its watch connection's events (`watchList.ts`), which keep nothing awake;
 *   the cloud computer that just left the screen, while its own connection is still open, the same way.
 *
 * `live`: the list follows the computer as it changes, so a bot working or waiting shows; a copy only names the bots
 * and their last words. A reply that comes while the list follows leaves its chat unread, as on screen.
 */
import { create } from 'zustand';
import type { Bot, EventName, EventPayload, Group, Snapshot, Thread } from '@appubot/protocol';
import { ui } from '../../lib/store';

export interface Roster {
  bots: Bot[];
  threads: Thread[];
  groups: Group[];
  live: boolean;
  /** the approvals it waits on (while `live`): its bots read as needing you */
  asks?: { id: string; threadId: string }[];
}

/** the rosters by the key the computer list uses (`local`, `cloud`, `cloud:<team>`, `cloud:c:<id>`, `server:<id>`) */
export const useRosters = create<{ lists: Record<string, Roster> }>()(() => ({ lists: {} }));

/** this Mac's key */
export const MAC = 'local';

/** Keeps what the store held of a computer as it leaves the screen (or what its saved copy holds). */
export function keepRoster(key: string, s: { bots?: Bot[]; threads?: Thread[]; groups?: Group[] }, live = key === MAC): void {
  const roster: Roster = { bots: s.bots ?? [], threads: s.threads ?? [], groups: s.groups ?? [], live };
  useRosters.setState((st) => ({ lists: { ...st.lists, [key]: roster } }));
}

/** Forgets the rosters `gone` says (a computer the person lost, or every cloud one: signed out). */
export function dropRosters(gone: (key: string) => boolean): void {
  useRosters.setState((st) => {
    const keys = Object.keys(st.lists).filter(gone);
    if (!keys.length) return st;
    const lists = { ...st.lists };
    for (const k of keys) delete lists[k];
    return { lists };
  });
}

const upsert = <T extends { id: string }>(list: T[], item: T): T[] => {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
};

/** This Mac's roster after one of its events while another computer is on screen (the store's own reducer, for the lists the sidebar reads). */
export function macRoster(r: Roster | undefined, event: EventName | 'hello', payload: unknown): Roster | undefined {
  if (event === 'hello') {
    const snap = payload as Snapshot;
    return { bots: snap.bots ?? [], threads: snap.threads ?? [], groups: snap.groups ?? [], live: true, asks: (snap.pendingPermissions ?? []).map((p) => ({ id: p.id, threadId: p.threadId })) };
  }
  if (!r) return r;
  switch (event) {
    case 'permission.requested': {
      const p = payload as EventPayload<'permission.requested'>;
      return { ...r, asks: [...(r.asks ?? []).filter((a) => a.id !== p.id), { id: p.id, threadId: p.threadId }] };
    }
    case 'permission.resolved': {
      const { id } = payload as EventPayload<'permission.resolved'>;
      return r.asks?.some((a) => a.id === id) ? { ...r, asks: r.asks.filter((a) => a.id !== id) } : r;
    }
    case 'bot.updated': return { ...r, bots: upsert(r.bots, payload as EventPayload<'bot.updated'>) };
    case 'bot.deleted': {
      const { id } = payload as EventPayload<'bot.deleted'>;
      return { ...r, bots: r.bots.filter((b) => b.id !== id), threads: r.threads.filter((t) => t.botId !== id) };
    }
    case 'thread.updated': {
      const t = payload as EventPayload<'thread.updated'>;
      const prev = r.threads.find((x) => x.id === t.id);
      return { ...r, threads: upsert(r.threads, Array.isArray(t.commands) ? t : { ...t, commands: prev?.commands ?? [] }) };
    }
    case 'thread.deleted': {
      const { id } = payload as EventPayload<'thread.deleted'>;
      return { ...r, threads: r.threads.filter((t) => t.id !== id) };
    }
    case 'group.updated': return { ...r, groups: upsert(r.groups, payload as EventPayload<'group.updated'>) };
    case 'group.removed': {
      const { id } = payload as EventPayload<'group.removed'>;
      return { ...r, groups: r.groups.filter((g) => g.id !== id) };
    }
    default: return r;
  }
}

/** A finished reply in a followed list's chat: unread, as `lib/events.ts` marks one on screen (not a Telegram chat's, a group's, a stopped one or a routine's with nothing new). */
function replyUnread(r: Roster | undefined, d: EventPayload<'message.completed'>): void {
  const t = r?.threads.find((x) => x.id === d.threadId);
  if (!t || t.source === 'channel' || t.source === 'group' || d.status === 'cancelled' || d.nothingNew) return;
  ui.markUnread(d.threadId, d.messageId);
}

/** One event of a computer not on screen whose list follows it (`key`: this Mac, or a cloud computer or server). */
export function followRoster(key: string, event: EventName | 'hello', payload: unknown): void {
  const lists = useRosters.getState().lists;
  if (event === 'message.completed') { replyUnread(lists[key], payload as EventPayload<'message.completed'>); return; }
  const next = macRoster(lists[key], event, payload);
  if (next && next !== lists[key]) useRosters.setState({ lists: { ...lists, [key]: next.live ? next : { ...next, live: true } } });
}

/** A followed list stops following (its connection closed): it stays as it was last, as a copy. */
export function stopFollowing(key: string): void {
  const r = useRosters.getState().lists[key];
  if (r?.live && key !== MAC) useRosters.setState((st) => ({ lists: { ...st.lists, [key]: { ...r, live: false } } }));
}

/** One of this Mac's events while another computer is on screen (lib/boot.ts). */
export function macAway(event: EventName | 'hello', payload: unknown): void {
  followRoster(MAC, event, payload);
}
