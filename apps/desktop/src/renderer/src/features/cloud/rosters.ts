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
 *
 * `live`: the list follows the computer as it changes (this Mac's), so a bot working or waiting shows; a copy only
 * names the bots and their last words.
 */
import { create } from 'zustand';
import type { Bot, EventName, EventPayload, Group, Snapshot, Thread } from '@appubot/protocol';

export interface Roster {
  bots: Bot[];
  threads: Thread[];
  groups: Group[];
  live: boolean;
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
    return { bots: snap.bots ?? [], threads: snap.threads ?? [], groups: snap.groups ?? [], live: true };
  }
  if (!r) return r;
  switch (event) {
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

/** One of this Mac's events while another computer is on screen (lib/boot.ts). */
export function macAway(event: EventName | 'hello', payload: unknown): void {
  const lists = useRosters.getState().lists;
  const next = macRoster(lists[MAC], event, payload);
  if (next && next !== lists[MAC]) useRosters.setState({ lists: { ...lists, [MAC]: next } });
}
