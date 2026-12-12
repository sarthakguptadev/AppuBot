/**
 * The Today page (desktop) and the morning digest (the computer): what the bots did lately, in three groups. Needs you:
 * an approval or a question waiting, a turn that failed, a goal that got stuck. For your info: a reply you haven't
 * read. Done: everything else that finished. Each item is one chat, named after the routine whose run is its newest
 * activity. Chats still working and a group room's threads aren't listed; approvals and questions are, however old.
 */
import { ownThread, type Routine, type Thread } from '@appubot/protocol';

/** how far back the page and the digest look */
export const TODAY_WINDOW_MS = 24 * 60 * 60_000;

export type TodayGroup = 'needs' | 'info' | 'done';
export type TodayReason = 'approval' | 'question' | 'error' | 'blocked' | 'unread' | 'finished';

export interface TodayItem {
  threadId: string;
  botId: string;
  group: TodayGroup;
  reason: TodayReason;
  /** when it last changed */
  at: number;
  /** the routine whose run is the chat's newest activity */
  routine?: string;
}

export interface TodayInput {
  threads: readonly (Pick<Thread, 'id' | 'botId' | 'status' | 'source' | 'goal' | 'lastMessagePreview' | 'updatedAt' | 'createdAt' | 'lastActiveAt'> & { task?: unknown; workflow?: unknown })[];
  routines: readonly Pick<Routine, 'name' | 'lastRunAt' | 'lastThreadId'>[];
  /** threads with an approval waiting */
  waiting: ReadonlySet<string>;
  /** threads with a reply not read yet (the computer, which doesn't know, passes none) */
  unread?: ReadonlySet<string>;
  now: number;
}

export const TODAY_GROUPS: readonly TodayGroup[] = ['needs', 'info', 'done'];

export function todayItems(i: TodayInput): TodayItem[] {
  const since = i.now - TODAY_WINDOW_MS;
  // per chat, the newest routine run in it
  const runs = new Map<string, { name: string; at: number }>();
  for (const r of i.routines) {
    if (!r.lastThreadId || !r.lastRunAt || r.lastRunAt < since) continue;
    const prev = runs.get(r.lastThreadId);
    if (!prev || r.lastRunAt > prev.at) runs.set(r.lastThreadId, { name: r.name, at: r.lastRunAt });
  }
  const out: TodayItem[] = [];
  for (const t of i.threads) {
    if (!ownThread(t)) continue;
    const at = Math.max(t.updatedAt, t.lastActiveAt ?? 0);
    const run = runs.get(t.id);
    // the run came after anything the person sent there: it is what the chat did last
    const routine = run && run.at >= (t.lastActiveAt ?? t.createdAt) ? run.name : undefined;
    const item = (group: TodayGroup, reason: TodayReason): TodayItem => ({ threadId: t.id, botId: t.botId, group, reason, at, ...(routine ? { routine } : {}) });
    if (i.waiting.has(t.id)) { out.push(item('needs', 'approval')); continue; }
    if (t.status === 'waiting') { out.push(item('needs', 'question')); continue; }
    // a side thread otherwise reports to the chat that started it, which is what Home lists
    if (t.task) continue;
    if (at < since || t.status === 'running' || !t.lastMessagePreview.trim()) continue;
    if (t.status === 'error') out.push(item('needs', 'error'));
    else if (t.goal?.status === 'blocked') out.push(item('needs', 'blocked'));
    else if (i.unread?.has(t.id)) out.push(item('info', 'unread'));
    else out.push(item('done', 'finished'));
  }
  return out.sort((a, b) => TODAY_GROUPS.indexOf(a.group) - TODAY_GROUPS.indexOf(b.group) || b.at - a.at);
}

/** How many items each group holds. */
export function todayCounts(items: readonly TodayItem[]): Record<TodayGroup, number> {
  const c: Record<TodayGroup, number> = { needs: 0, info: 0, done: 0 };
  for (const x of items) c[x.group]++;
  return c;
}
