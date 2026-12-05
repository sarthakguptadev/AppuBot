// The Today page's feed (TodayView.tsx), from chat-core's `todayItems`: four groups, in this order. Needs you: an
// approval, a question, a failed turn, a stuck goal. Replies: a reply not read yet. For your info: a routine's result or
// a long task that finished. Done: what was marked done here, answered here, or finished quickly.
//
// Marked done is kept on this computer, per chat, with when it was marked: anything newer in that chat brings it back.
import { create } from 'zustand';
import type { Message, Part, PermissionRequest, Thread } from '@appubot/protocol';
import { replyTextOf, TODAY_WINDOW_MS, type TodayItem } from '@appubot/chat-core';

export type FeedGroup = 'needs' | 'replies' | 'info' | 'done';
export const FEED_GROUPS: readonly FeedGroup[] = ['needs', 'replies', 'info', 'done'];

/** a reply this long after the person's message was a long task */
export const LONG_TASK_MS = 2 * 60_000;

type QuestionPart = Extract<Part, { type: 'question' }>;

export interface FeedItem extends TodayItem {
  feed: FeedGroup;
}

type FeedThread = Pick<Thread, 'id' | 'source' | 'updatedAt' | 'lastActiveAt'>;

/** Whether a chat's last turn is worth a look though it was read: a routine's run, or a long task. */
export function worthALook(item: Pick<TodayItem, 'routine'>, thread: FeedThread | undefined): boolean {
  if (item.routine || thread?.source === 'routine') return true;
  return !!thread?.lastActiveAt && thread.updatedAt - thread.lastActiveAt >= LONG_TASK_MS;
}

/** The feed: each item's group, with what was marked done here (chat id → when) moved into Done. */
export function feedItems(items: readonly TodayItem[], threads: readonly FeedThread[], done: Readonly<Record<string, number>>): FeedItem[] {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const out = items.map((x): FeedItem => {
    const marked = (done[x.threadId] ?? 0) >= x.at;
    if (marked) return { ...x, feed: 'done' };
    if (x.group === 'needs') return { ...x, feed: 'needs' };
    if (x.group === 'info') return { ...x, feed: 'replies' };
    return { ...x, feed: worthALook(x, byId.get(x.threadId)) ? 'info' : 'done' };
  });
  return out.sort((a, b) => FEED_GROUPS.indexOf(a.feed) - FEED_GROUPS.indexOf(b.feed) || b.at - a.at);
}

/** What an item shows and lets you do in place. */
export type FeedKind =
  | { kind: 'approval'; req: PermissionRequest }
  | { kind: 'question'; part: QuestionPart }
  | { kind: 'signin'; part: QuestionPart }
  | { kind: 'form'; part: QuestionPart }
  | { kind: 'failed'; message: Message | undefined; asked: string | undefined }
  | { kind: 'reply'; text: string };

/** The question a chat's running reply is waiting on, if it isn't answered yet (here or anywhere). */
export function openQuestion(messages: readonly Message[], answered: Readonly<Record<string, string>>): QuestionPart | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'agent' || m.status !== 'streaming') continue;
    for (let j = m.parts.length - 1; j >= 0; j--) {
      const p = m.parts[j]!;
      if (p.type === 'question' && p.answer === undefined && !p.values && !p.declined && answered[p.questionId] === undefined) return p;
    }
  }
  return undefined;
}

/** The person's message the chat's last turn answered: what Try again sends once more. */
export function lastAsked(messages: readonly Message[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'user') continue;
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    return text || undefined;
  }
  return undefined;
}

/** The bot's last words in the chat, in full; `fallback` (the chat's preview) until its messages are here. */
export function lastReply(messages: readonly Message[], fallback: string): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'agent') continue;
    const text = m.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text.trim()).filter(Boolean).join('\n\n') || replyTextOf({ ...m, error: undefined });
    if (text) return text;
  }
  return fallback;
}

/** A form's sign-in or connection opens in the chat; any other form too, its fields being the chat's own card. */
const formKind = (part: QuestionPart): 'signin' | 'form' => (part.form?.kind === 'vault' || part.form?.kind === 'app' || part.form?.kind === 'telegram' ? 'signin' : 'form');

/** What one item shows, from its chat's messages and approvals. */
export function feedKind(item: Pick<TodayItem, 'reason' | 'threadId'>, messages: readonly Message[], pending: readonly PermissionRequest[], answered: Readonly<Record<string, string>>, preview: string): FeedKind {
  if (item.reason === 'approval') {
    const req = pending.find((p) => p.threadId === item.threadId && !p.resolvedAt);
    if (req) return { kind: 'approval', req };
  }
  if (item.reason === 'question' || item.reason === 'approval') {
    const part = openQuestion(messages, answered);
    if (part) return part.form ? { kind: formKind(part), part } : { kind: 'question', part };
  }
  if (item.reason === 'error') {
    const last = [...messages].reverse().find((m) => m.role === 'agent');
    return { kind: 'failed', message: last?.status === 'error' ? last : undefined, asked: lastAsked(messages) };
  }
  return { kind: 'reply', text: lastReply(messages, preview) };
}

const DONE_KEY = 'appubot:today:done:v1';

function loadDone(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(DONE_KEY) ?? '{}') as Record<string, unknown>;
    const since = Date.now() - 2 * TODAY_WINDOW_MS;
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] >= since));
  } catch { return {}; }
}

/** Chats marked done on the Today page (chat id → when). */
export const useTodayDone = create<Record<string, number>>()(() => (typeof localStorage === 'undefined' ? {} : loadDone()));

/** Mark a chat done as of `at` (now): it folds into Done until something newer happens in it. */
export function markDone(threadId: string, at = Date.now()): void {
  useTodayDone.setState((s) => {
    const next = { ...s, [threadId]: Math.max(at, s[threadId] ?? 0) };
    try { localStorage.setItem(DONE_KEY, JSON.stringify(next)); } catch { /* private storage: kept for this run */ }
    return next;
  }, true);
}
