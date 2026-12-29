/**
 * Which computers that are not on screen have a bot waiting for the person (an answer or an approval): the rail marks
 * them with the attention dot (components/layout/Rail.tsx), and switching to one clears its mark. Each kind is read
 * from what the app already holds, so nothing here wakes a sleeping computer or asks one anything:
 *
 * - this Mac, while a cloud computer is on screen: its own gateway goes on telling the window about its chats (the
 *   events are left out of the store meanwhile, lib/boot.ts). A chat that starts waiting, or an approval asked, after
 *   the Mac left the screen marks it.
 * - a cloud computer (the person's own, or a team's this Mac is paired with): the notices the backend keeps for it,
 *   which carry only the bot's name and the kind. The account as this Mac reads it says how many there are
 *   (`noticeSeq`); when that count passes what was read, the new ones are read once (`cloudAccount.notices`, a backend
 *   read). A "needs you" notice from after the computer was last on screen marks it, until that chat's next notice
 *   says it finished or failed.
 * - a cloud whose bots have no computer of their own: the Mac's core is connected to it and passes its notices on as
 *   they come (`CloudSaid`). One asking for the person marks it, until that chat's next notice. While the window is in
 *   view each is shown as a notice too: its chat is not on screen to say it.
 */
import { create } from 'zustand';
import type { CloudAccountView, CloudNotice, CloudSaid } from '@appubot/protocol';
import { GatewayError, localGateway } from '../../lib/gateway';
import { pushToast } from '../../lib/store';
import { cloudCall, useCloud } from './cloudAccount';
import { screenComputerKey as screenKey, useCloudLink } from './cloudClient';
import { computerOfSlot, slotTarget } from '@appubot/chat-core';
import { cloudTargets, extraComputers } from './cloudView';

/** the computers (by the rail's key: `local`, `cloud`, `cloud:<team>`, `cloud:c:<id>`) with something waiting while they are off screen */
export const useAttention = create<{ needs: Record<string, true> }>()(() => ({ needs: {} }));

/* ---------- this Mac ---------- */

/**
 * What waits for the person on this Mac: `now` holds each chat waiting for an answer (`t:<thread>`) and each approval
 * asked (`p:<request>`); `seen` those that were already waiting when the Mac left the screen (the person saw them).
 */
export interface MacWaiting { now: ReadonlySet<string>; seen: ReadonlySet<string> }
export const NO_MAC_WAITING: MacWaiting = { now: new Set(), seen: new Set() };

const withId = (w: MacWaiting, id: string, waits: boolean): MacWaiting => {
  if (waits === w.now.has(id)) return w;
  const now = new Set(w.now);
  const seen = new Set(w.seen);
  if (waits) now.add(id); else { now.delete(id); seen.delete(id); }
  return { now, seen };
};

/** `w` after one of this Mac's gateway events (its hello lists everything waiting afresh). */
export function macWaitingAfter(w: MacWaiting, event: string, payload: unknown): MacWaiting {
  const p = (payload ?? {}) as { id?: unknown; status?: unknown; threads?: { id: string; status?: string }[]; pendingPermissions?: { id: string }[] };
  switch (event) {
    case 'hello': {
      const now = new Set([...(p.threads ?? []).filter((t) => t.status === 'waiting').map((t) => `t:${t.id}`), ...(p.pendingPermissions ?? []).map((r) => `p:${r.id}`)]);
      return { now, seen: new Set([...w.seen].filter((id) => now.has(id))) };
    }
    case 'thread.updated': return typeof p.id === 'string' ? withId(w, `t:${p.id}`, p.status === 'waiting') : w;
    case 'thread.deleted': return typeof p.id === 'string' ? withId(w, `t:${p.id}`, false) : w;
    case 'permission.requested': return typeof p.id === 'string' ? withId(w, `p:${p.id}`, true) : w;
    case 'permission.resolved': return typeof p.id === 'string' ? withId(w, `p:${p.id}`, false) : w;
    default: return w;
  }
}

/** The Mac left the screen: what waits there now has been seen. */
export function macLeft(w: MacWaiting): MacWaiting {
  return { now: w.now, seen: new Set(w.now) };
}

/** Something started waiting on this Mac since it left the screen. */
export function macNeeds(w: MacWaiting): boolean {
  for (const id of w.now) if (!w.seen.has(id)) return true;
  return false;
}

/* ---------- cloud computers ---------- */

/** the chats of one cloud computer waiting for the person, by thread (by the bot's name for a notice without one) */
export type OpenNotices = Readonly<Record<string, number>>;

/**
 * `open` after the notices that followed, oldest first: "needs you" opens its chat (only when it came after `since`,
 * the last time the computer was on screen), and the same chat finishing or failing later closes it.
 */
export function openNoticesAfter(open: OpenNotices, items: readonly CloudNotice[], since: number): OpenNotices {
  const next: Record<string, number> = { ...open };
  for (const n of [...items].sort((a, b) => a.seq - b.seq)) {
    const chat = n.threadId ?? `bot:${n.bot}`;
    if (n.kind === 'needs-you') { if (n.at > since) next[chat] = n.seq; }
    else delete next[chat];
  }
  return next;
}

/** The chats waiting on a cloud after one more of its notices (`CloudSaid`): a question, an approval or a warning about a chat opens it, anything later from that chat closes it. */
export function saidAfter(open: ReadonlySet<string>, n: CloudSaid): ReadonlySet<string> {
  const chat = n.threadId ?? n.groupId;
  if (!chat) return open;
  const waits = !!n.kind || n.level === 'warning';
  if (waits === open.has(chat)) return open;
  const next = new Set(open);
  if (waits) next.add(chat); else next.delete(chat);
  return next;
}

/** A cloud computer the rail lists, with its notice count as this Mac last read the account. */
export interface NoticeSource { key: string; team?: string; noticeSeq: number }

/** The cloud computers whose notices are followed: the person's own, and each more of theirs and each team's this Mac is paired with (as its OS notifications are). */
export function noticeSources(view: CloudAccountView | null | undefined): NoticeSource[] {
  if (!view?.signedIn) return [];
  return cloudTargets(view).flatMap((t): NoticeSource[] => {
    if (!t.team) return view.computer ? [{ key: 'cloud', noticeSeq: view.computer.noticeSeq }] : [];
    const extra = computerOfSlot(t.team);
    if (extra) {
      const c = extraComputers(view).find((x) => x.id === extra);
      return c?.paired && c.computer ? [{ key: `cloud:${t.team}`, team: t.team, noticeSeq: c.computer.noticeSeq }] : [];
    }
    const team = view.teams?.find((x) => x.team.id === t.team);
    return team?.paired && team.computer ? [{ key: `cloud:${t.team}`, team: t.team, noticeSeq: team.computer.noticeSeq }] : [];
  });
}

/** where the person's look at each cloud computer's notices is kept: `{ [key]: { seq, at } }` */
const SEEN_KEY = 'appubot:noticesSeen';
/** a cloud computer's notices as the person last saw them: the count then, and when it was last on screen */
interface Seen { seq: number; at: number }

function readSeen(): Record<string, Seen> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(Object.entries(raw as Record<string, Partial<Seen>>).filter(([, v]) => typeof v?.seq === 'number' && typeof v.at === 'number')) as Record<string, Seen>;
  } catch { return {}; }
}

function writeSeen(seen: Record<string, Seen>): void {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* no storage */ }
}

/**
 * Follows what waits on the computers off screen into `useAttention`. Mount once, with this Mac's client made.
 * `now` is the clock (tests).
 */
export function watchAttention(now: () => number = Date.now): () => void {
  let mac = NO_MAC_WAITING;
  let on = screenKey();
  const seen = readSeen();
  /** per cloud computer this run: how far its notices were read, the chats they left waiting, a read under way */
  const clouds = new Map<string, { read: number; open: OpenNotices; reading: boolean }>();
  /** per cloud the core follows (`CloudSaid`): the chats waiting there since it was last on screen */
  const said = new Map<string, ReadonlySet<string>>();
  /** this Mac's core predates the call: nothing to read this run */
  let unreadable = false;

  const publish = (): void => {
    const needs: Record<string, true> = {};
    if (on !== 'local' && macNeeds(mac)) needs.local = true;
    for (const [key, c] of clouds) if (key !== on && Object.keys(c.open).length) needs[key] = true;
    for (const [key, open] of said) if (key !== on && open.size) needs[key] = true;
    const was = useAttention.getState().needs;
    if (Object.keys(was).length !== Object.keys(needs).length || Object.keys(needs).some((k) => !was[k])) useAttention.setState({ needs });
  };

  const read = async (src: NoticeSource, c: { read: number; open: OpenNotices; reading: boolean }): Promise<void> => {
    c.reading = true;
    try {
      const r = await cloudCall('cloudAccount.notices', { after: c.read, ...slotTarget(src.team) }, { timeoutMs: 20_000 });
      // it came on screen, or was replaced, while the answer was on its way: that look counts, not this one
      if (on === src.key || clouds.get(src.key) !== c) return;
      c.open = openNoticesAfter(c.open, r.items, seen[src.key]?.at ?? 0);
      c.read = Math.max(c.read, r.seq, ...r.items.map((n) => n.seq));
      publish();
    } catch (e) {
      if (e instanceof GatewayError && e.code === 'unknown_method') unreadable = true;
      // anything else: the next change to the account tries again
    } finally {
      c.reading = false;
    }
  };

  const sync = (): void => {
    const view = useCloud.getState().view;
    const sources = noticeSources(view);
    // signed out, or off a shared plan: nothing waits there for the person
    const there = new Set(view?.signedIn ? cloudTargets(view).map((t) => (t.team ? `cloud:${t.team}` : 'cloud')) : []);
    for (const key of [...said.keys()]) if (!there.has(key)) said.delete(key);
    let wrote = false;
    for (const src of sources) {
      const mark = seen[src.key];
      if (src.key === on || !mark) {
        // on screen (the person sees its chats), or met for the first time: what it has counted so far is seen
        seen[src.key] = { seq: src.noticeSeq, at: now() };
        wrote = true;
        clouds.set(src.key, { read: src.noticeSeq, open: {}, reading: false });
        continue;
      }
      let c = clouds.get(src.key);
      // a counter that went backwards is a replaced computer: its notices from the start
      if (!c || src.noticeSeq < c.read) { c = { read: Math.min(mark.seq, src.noticeSeq), open: {}, reading: false }; clouds.set(src.key, c); }
      if (src.noticeSeq > c.read && !c.reading && !unreadable) void read(src, c);
    }
    // a computer that is no longer the person's: nothing of it stays
    for (const key of [...clouds.keys()]) if (!sources.some((s) => s.key === key)) clouds.delete(key);
    if (wrote) writeSeen(seen);
    publish();
  };

  // what this Mac's last hello listed (it came before this was mounted), then its events
  const mine = localGateway();
  if (mine.snapshot) mac = macWaitingAfter(mac, 'hello', mine.snapshot);
  // mounted with another computer on screen (a launch that opens on the cloud): what waited here before counts as seen
  if (on !== 'local') mac = macLeft(mac);
  const hear = (n: CloudSaid): void => {
    // the cloud on screen tells the window itself
    if (n.computer === on) return;
    said.set(n.computer, saidAfter(said.get(n.computer) ?? new Set(), n));
    publish();
    if (!n.hidden) pushToast({ id: n.id, title: n.title, body: n.body, level: n.level, computer: n.computer, ...(n.threadId ? { threadId: n.threadId } : {}), ...(n.groupId ? { groupId: n.groupId } : {}) });
  };
  const offMac = mine.onAny((event, payload) => {
    if (event === 'cloudAccount.notice') { if ('computer' in (payload as object)) hear(payload as CloudSaid); return; }
    const next = macWaitingAfter(mac, event as string, payload);
    if (next === mac) return;
    mac = next;
    publish();
  });
  const offLink = useCloudLink.subscribe(() => {
    const next = screenKey();
    if (next === on) return;
    // the computer leaving the screen: seen up to now
    if (on === 'local') mac = macLeft(mac);
    else { const mark = seen[on]; if (mark) { seen[on] = { seq: mark.seq, at: now() }; writeSeen(seen); } }
    on = next;
    said.delete(on);
    sync();
  });
  const offView = useCloud.subscribe((s, before) => { if (s.view !== before.view) sync(); });
  sync();
  return () => { offMac(); offLink(); offView(); useAttention.setState({ needs: {} }); };
}
