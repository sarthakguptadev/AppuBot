// What the Home page (HomeView.tsx) shows beside the day's cards, worked out from what the app already holds: each
// bot's state right now, the day's numbers, the routines due next.
import { botWorkMood, formatResetDuration, isDefaultThreadTitle, liveStepLabel, t } from '@appubot/chat-core';
import type { Bot, Message, Routine, Thread } from '@appubot/protocol';
import type { FeedItem } from '../today/todayFeed';

export type BotState = 'waiting' | 'replying' | 'thinking' | 'working' | 'idle';

export interface BotNow {
  bot: Bot;
  state: BotState;
  /** the chat it is busy in (waiting on you or working) */
  threadId?: string;
  /** that chat's name, when it has one of its own */
  title?: string;
  /** its live step in plain words ("Reading report.md") */
  step?: string;
  /** since when it has been at it */
  since?: number;
}

const ORDER: readonly BotState[] = ['waiting', 'replying', 'thinking', 'working', 'idle'];

type ThreadIn = Pick<Thread, 'id' | 'botId' | 'status' | 'source' | 'title' | 'updatedAt' | 'lastActiveAt' | 'createdAt'>;
type MessageIn = Pick<Message, 'role' | 'status' | 'parts' | 'createdAt'>;

/** A live turn's state from what it holds: replying once its answer comes in, thinking over a thought, else working. */
export function turnState(parts: MessageIn['parts'] | undefined): BotState {
  const mood = botWorkMood(parts);
  return mood === 'typing' ? 'replying' : mood === 'thinking' ? 'thinking' : 'working';
}

/** When the turn under way began: the person's message that started it, else the reply's own start. */
function turnStart(messages: readonly MessageIn[], fallback: number): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user') return m.createdAt;
    if (m.role === 'agent' && m.status !== 'streaming') break;
  }
  const live = [...messages].reverse().find((m) => m.role === 'agent' && m.status === 'streaming');
  return live?.createdAt ?? fallback;
}

/**
 * Every bot with what it is doing now: waiting on you (a question or an approval), replying, thinking or working in a
 * chat, or idle. Busy bots come first (waiting, then the rest by state), each in the order of the roster.
 */
export function botsNow(i: {
  bots: readonly Bot[];
  threads: readonly ThreadIn[];
  messages: (threadId: string) => readonly MessageIn[];
  /** threads with an approval waiting */
  waiting: ReadonlySet<string>;
}): BotNow[] {
  const rows = i.bots.map((bot): BotNow => {
    const mine = i.threads.filter((t) => t.botId === bot.id && t.source !== 'group');
    const named = (t: ThreadIn) => (isDefaultThreadTitle(t.title) ? {} : { title: t.title.trim() });
    const asks = mine.filter((t) => t.status === 'waiting' || i.waiting.has(t.id)).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (asks) return { bot, state: 'waiting', threadId: asks.id, ...named(asks), since: asks.updatedAt };
    const run = mine.filter((t) => t.status === 'running').sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!run) return { bot, state: 'idle' };
    const messages = i.messages(run.id);
    const live = [...messages].reverse().find((m) => m.role === 'agent' && m.status === 'streaming');
    const state = live ? turnState(live.parts) : 'working';
    // replying and thinking say it all; a step is worth naming while it works
    const step = live && state === 'working' ? liveStepLabel(live.parts) : undefined;
    return { bot, state, threadId: run.id, ...named(run), ...(step ? { step } : {}), since: turnStart(messages, run.lastActiveAt ?? run.updatedAt) };
  });
  return rows.map((r, n) => ({ r, n })).sort((a, b) => ORDER.indexOf(a.r.state) - ORDER.indexOf(b.r.state) || a.n - b.n).map((x) => x.r);
}

export interface Glance { running: number; done: number; failed: number; routines: number }

/**
 * The day's numbers, each counting what the page shows: bots at work (Bots), finished chats in Done today, failed
 * chats among the cards, and chats whose newest activity is a routine's run (on a card or in Done today).
 */
export function glance(i: { bots: readonly Pick<BotNow, 'state'>[]; feed: readonly Pick<FeedItem, 'feed' | 'reason' | 'routine'>[] }): Glance {
  return {
    running: i.bots.filter((b) => b.state === 'replying' || b.state === 'thinking' || b.state === 'working').length,
    done: i.feed.filter((x) => x.feed === 'done').length,
    failed: i.feed.filter((x) => x.feed !== 'done' && x.reason === 'error').length,
    routines: i.feed.filter((x) => !!x.routine).length,
  };
}

/** The next routines due: on, with a time ahead (or just due), soonest first. */
export function comingUp<R extends Pick<Routine, 'enabled' | 'nextRunAt'>>(routines: readonly R[], now: number, max = 4): R[] {
  return routines
    .filter((r) => r.enabled && r.nextRunAt !== undefined && r.nextRunAt >= now - 60_000)
    .sort((a, b) => a.nextRunAt! - b.nextRunAt!)
    .slice(0, max);
}

/** How long something has run, short: "45s", "12m", "1h 5m". */
export function elapsedText(since: number, now: number): string {
  const ms = Math.max(0, now - since);
  return ms < 60_000 ? t('shared.time.seconds', { count: Math.floor(ms / 1000) }) : formatResetDuration(ms);
}

/** The greeting for the hour: morning till noon, afternoon till six, evening after. */
export function greetingKey(hour: number): 'home.morning' | 'home.afternoon' | 'home.evening' {
  return hour >= 4 && hour < 12 ? 'home.morning' : hour >= 12 && hour < 18 ? 'home.afternoon' : 'home.evening';
}
