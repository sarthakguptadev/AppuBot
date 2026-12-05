// What the Home page (Dashboard.tsx) shows beside the day's cards, worked out from what the app already holds: each
// bot's state right now and its share of the usage, the routines due next and where they sit on the day's timeline.
import { botWorkMood, isDefaultThreadTitle, liveStepLabel } from '@appubot/chat-core';
import type { Bot, Message, Routine, Thread } from '@appubot/protocol';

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

/** The next routines due: on, with a time ahead (or just due), soonest first. */
export function comingUp<R extends Pick<Routine, 'enabled' | 'nextRunAt'>>(routines: readonly R[], now: number, max = 4): R[] {
  return routines
    .filter((r) => r.enabled && r.nextRunAt !== undefined && r.nextRunAt >= now - 60_000)
    .sort((a, b) => a.nextRunAt! - b.nextRunAt!)
    .slice(0, max);
}

/** The folder a bot works in, by name: its workspace's last part (how the usage read names a bot). */
export const botDir = (workspace: string): string => workspace.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';

export interface BotUsage { tokens: number; costUsd: number; series: readonly number[] }

/** Each bot's part of a usage summary, by bot id (a bot with none isn't there). */
export function botUsage(bots: readonly Pick<Bot, 'id' | 'workspace'>[], rows: readonly { dir: string; tokens: number; costUsd: number; series: readonly number[] }[] | undefined): Map<string, BotUsage> {
  const out = new Map<string, BotUsage>();
  if (!rows?.length) return out;
  // bot folders are lower-case slugs, and Windows logs a folder in whatever case
  const byDir = new Map(rows.map((r) => [r.dir.toLowerCase(), r]));
  for (const b of bots) {
    const r = byDir.get(botDir(b.workspace).toLowerCase());
    if (r && r.tokens > 0) out.set(b.id, { tokens: r.tokens, costUsd: r.costUsd, series: r.series });
  }
  return out;
}

/** Where each routine due in the next `span` sits on a line from now (0) to the span's end (1), and the row it takes so markers never overlap. */
export function timelineMarks<R extends Pick<Routine, 'nextRunAt'>>(due: readonly R[], now: number, span: number, minGap: number): { r: R; at: number; lane: number }[] {
  const lanes: number[] = [];
  return due
    .filter((r) => r.nextRunAt !== undefined && r.nextRunAt - now <= span)
    .map((r) => {
      const at = Math.min(1, Math.max(0, (r.nextRunAt! - now) / span));
      let lane = lanes.findIndex((end) => at - end >= minGap);
      if (lane < 0) { lane = lanes.length; lanes.push(at); } else lanes[lane] = at;
      return { r, at, lane };
    });
}

/** The greeting for the hour: morning till noon, afternoon till six, evening after. */
export function greetingKey(hour: number): 'home.morning' | 'home.afternoon' | 'home.evening' {
  return hour >= 4 && hour < 12 ? 'home.morning' : hour >= 12 && hour < 18 ? 'home.afternoon' : 'home.evening';
}
