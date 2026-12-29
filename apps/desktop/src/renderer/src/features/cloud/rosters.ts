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
 * `live`: the list follows the computer as it changes, so a bot working or waiting shows, and what its picture shows
 * it doing (`useAwayMoods`); a copy only names the bots and their last words. A reply that comes while the list follows
 * leaves its chat unread, as on screen, and one that came while it didn't (its connection was opening) does once it
 * says hello again. Its notices and failed replies show as on screen, carrying the computer a click opens them on.
 */
import { create } from 'zustand';
import { ownThread, shownPreview, type Bot, type EventName, type EventPayload, type Group, type Part, type Snapshot, type Thread } from '@appubot/protocol';
import { botWorkMood, type BotMood } from '@appubot/chat-core';
import { isSideView, toastHere, ui, updateToast, getState } from '../../lib/store';
import { t } from '../../lib/i18n';
import { pushNews } from '../../lib/done';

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

/** the lists that hold what their computer said this run (not a copy read from disk): a hello after a gap catches up on them */
const heardThisRun = new Set<string>();

/**
 * Keeps what the store held of a computer as it leaves the screen (its approvals too), or what its saved copy holds
 * (`copy`: read from disk, older than anything said this run).
 */
export function keepRoster(key: string, s: { bots?: Bot[]; threads?: Thread[]; groups?: Group[]; pendingPermissions?: readonly { id: string; threadId: string }[] }, live = key === MAC, o: { copy?: boolean } = {}): void {
  const roster: Roster = { bots: s.bots ?? [], threads: s.threads ?? [], groups: s.groups ?? [], live, ...(s.pendingPermissions?.length ? { asks: s.pendingPermissions.map((p) => ({ id: p.id, threadId: p.threadId })) } : {}) };
  if (o.copy) heardThisRun.delete(key); else heardThisRun.add(key);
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

/**
 * A finished reply in a followed list's chat: unread, as `lib/events.ts` marks one on screen (not a Telegram chat's, a
 * group's, a stopped one or a routine's with nothing new); a failed one says so as on screen, opening on its computer.
 */
function replyUnread(key: string, r: Roster | undefined, d: EventPayload<'message.completed'>): void {
  const th = r?.threads.find((x) => x.id === d.threadId);
  if (!th) return;
  if (th.source !== 'channel' && ownThread(th) && d.status !== 'cancelled' && !d.nothingNew) ui.markUnread(d.threadId, d.messageId);
  if (d.status === 'error' && !isSideView() && toastHere(getState())) pushNews({ id: `failed:${key}:${d.threadId}`, title: t('app.toast.runFailed'), body: d.error ?? t('app.toast.runFailed.body'), level: 'error', threadId: d.threadId, computer: key });
}

/**
 * The replies a list missed while it wasn't following (its connection was opening, or had dropped): a chat whose last
 * words changed since and that is done now is unread, as the reply's own event would have left it. Only against what
 * this run heard: a copy from disk is older than what the person may have read elsewhere since.
 */
function missedReplies(before: Roster, after: Roster): void {
  for (const th of after.threads) {
    if (th.status !== 'idle' || th.source === 'channel' || !ownThread(th)) continue;
    const was = before.threads.find((x) => x.id === th.id);
    if (!was || th.updatedAt <= was.updatedAt || !shownPreview(th.lastMessagePreview) || th.lastMessagePreview === was.lastMessagePreview) continue;
    ui.markUnread(th.id);
  }
}

/** One of a computer's notices while it isn't on screen: shown when it is about a chat, which a click opens on that computer. */
export function noticeAway(key: string, n: EventPayload<'notification'>): void {
  if (isSideView() || (!n.threadId && !n.groupId)) return;
  // a failed reply's toast becomes the computer's own notice of it, as on screen
  if (n.level === 'error' && n.threadId && updateToast(`failed:${key}:${n.threadId}`, { title: n.title, body: n.body })) return;
  pushNews({ id: n.id, title: n.title, body: n.body, level: n.level, computer: key, ...(n.groupId ? { groupId: n.groupId } : { threadId: n.threadId }) });
}

/* ---------- what a working bot's picture shows on a list followed from here ---------- */

/** by list key, then thread id: the mood of the reply going on there (`lib/workMood.ts` reads the same from the store) */
export const useAwayMoods = create<{ moods: Record<string, Record<string, BotMood>> }>()(() => ({ moods: {} }));
/** each followed chat's reply as it comes: only what its mood needs of each part */
const replies = new Map<string, { messageId: string; parts: Part[] }>();
const replyKey = (key: string, threadId: string): string => `${key}\u0000${threadId}`;

/** what `botWorkMood` reads of a part: its kind, whether a text was said on the way, and whether it has words yet */
function moodPart(p: Part | undefined, delta?: { type: 'text' | 'thought'; text: string }): Part {
  if (delta) return { type: delta.type, text: (p && 'text' in p && p.text) || (delta.text.trim() ? '·' : '') } as Part;
  if (!p) return { type: 'text', text: '' } as Part;
  if (p.type === 'text') return { type: 'text', text: p.text.trim() ? '·' : '', ...(p.said ? { said: true } : {}) } as Part;
  return { type: p.type } as Part;
}

/** What a working bot's picture shows on a list followed from here (`key`): its running chat's reply, as `useWorkMood` reads it on screen. */
export function useAwayMood(key: string | undefined, botId: string | undefined): BotMood | undefined {
  const threadId = useRosters((s) => (key && botId ? s.lists[key]?.threads.find((x) => x.botId === botId && x.status === 'running')?.id : undefined));
  const mood = useAwayMoods((s) => (key && threadId ? s.moods[key]?.[threadId] : undefined));
  return threadId ? mood ?? 'listening' : undefined;
}

function setMood(key: string, threadId: string, mood: BotMood | undefined): void {
  const st = useAwayMoods.getState().moods;
  if (st[key]?.[threadId] === mood) return;
  const mine = { ...st[key] };
  if (mood === undefined) delete mine[threadId]; else mine[threadId] = mood;
  useAwayMoods.setState({ moods: { ...st, [key]: mine } });
}

/** A reply's events on a followed list: its mood follows its parts, as the store's does on screen. */
function followReply(key: string, event: EventName | 'hello', payload: unknown): void {
  if (event === 'hello') {
    for (const k of [...replies.keys()]) if (k.startsWith(`${key}\u0000`)) replies.delete(k);
    if (useAwayMoods.getState().moods[key]) useAwayMoods.setState((s) => { const moods = { ...s.moods }; delete moods[key]; return { moods }; });
    return;
  }
  let threadId: string;
  if (event === 'message.created') {
    const m = payload as EventPayload<'message.created'>;
    threadId = m.threadId;
    if (m.role === 'agent' && m.status === 'streaming') replies.set(replyKey(key, threadId), { messageId: m.id, parts: m.parts.map((p) => moodPart(p)) });
    else replies.delete(replyKey(key, threadId));
  } else if (event === 'message.delta' || event === 'message.part') {
    const d = payload as EventPayload<'message.delta'> | EventPayload<'message.part'>;
    threadId = d.threadId;
    const k = replyKey(key, threadId);
    let r = replies.get(k);
    if (!r || r.messageId !== d.messageId) { r = { messageId: d.messageId, parts: [] }; replies.set(k, r); }
    while (r.parts.length < d.partIndex) r.parts.push(moodPart(undefined));
    r.parts[d.partIndex] = 'part' in d ? moodPart(d.part) : moodPart(r.parts[d.partIndex], { type: d.partType, text: d.delta });
  } else if (event === 'message.completed') {
    threadId = (payload as EventPayload<'message.completed'>).threadId;
    replies.delete(replyKey(key, threadId));
    setMood(key, threadId, undefined);
    return;
  } else if (event === 'thread.updated') {
    const th = payload as EventPayload<'thread.updated'>;
    if (th.status === 'running') return;
    replies.delete(replyKey(key, th.id));
    setMood(key, th.id, undefined);
    return;
  } else return;
  const r = replies.get(replyKey(key, threadId));
  setMood(key, threadId, r ? botWorkMood(r.parts) : 'listening');
}

/** One event of a computer not on screen whose list follows it (`key`: this Mac, or a cloud computer or server). */
export function followRoster(key: string, event: EventName | 'hello', payload: unknown): void {
  followReply(key, event, payload);
  const lists = useRosters.getState().lists;
  if (event === 'message.completed') { replyUnread(key, lists[key], payload as EventPayload<'message.completed'>); return; }
  if (event === 'notification') { noticeAway(key, payload as EventPayload<'notification'>); return; }
  const next = macRoster(lists[key], event, payload);
  if (event === 'hello' && next && lists[key] && heardThisRun.has(key)) missedReplies(lists[key]!, next);
  if (event === 'hello') heardThisRun.add(key);
  if (next && next !== lists[key]) useRosters.setState({ lists: { ...lists, [key]: next.live ? next : { ...next, live: true } } });
}

/** A followed list stops following (its connection closed): it stays as it was last, as a copy. */
export function stopFollowing(key: string): void {
  followReply(key, 'hello', null);
  const r = useRosters.getState().lists[key];
  if (r?.live && key !== MAC) useRosters.setState((st) => ({ lists: { ...st.lists, [key]: { ...r, live: false } } }));
}

/** One of this Mac's events while another computer is on screen (lib/boot.ts). */
export function macAway(event: EventName | 'hello', payload: unknown): void {
  followRoster(MAC, event, payload);
}
