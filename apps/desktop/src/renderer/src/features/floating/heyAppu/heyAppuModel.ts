// Hey Appu on the island (IslandSession.tsx), kept free of React so it can be tested: when the session takes the
// island, what each step and result shows, the confirm pill's countdown, and the pace of screen-reader announcements.
import type { HeyAppuRunStatus, HeyAppuState, HeyAppuStatus, HeyAppuStep } from '@appubot/protocol';
import type { OrbState } from '../../../components/ui';

/** A run under way, or its end still showing: the island shows the session ahead of every bot's ask. */
export function sessionShows(s: HeyAppuState | null): boolean {
  return !!s?.enabled && s.status !== 'idle';
}

/** statuses with no run going: a press of the talk key shows listening at once, before main hears of it */
const RESTING = new Set<HeyAppuStatus>(['idle', 'done', 'answer', 'error']);

/**
 * Hey Appu's state as the island shows it while its own microphone opens or listens: listening, with nothing heard yet,
 * until main's state catches up (a run going keeps its own state).
 */
export function withTalk(s: HeyAppuState | null, phase: 'idle' | 'opening' | 'listening' | 'hearing'): HeyAppuState | null {
  if (!s?.enabled || (phase !== 'opening' && phase !== 'listening') || !RESTING.has(s.status)) return s;
  return {
    ...s, status: 'listening', heard: '', request: undefined, steps: [], result: undefined, answer: undefined, instant: undefined,
    handoff: undefined, confirm: undefined, consent: undefined, paused: undefined,
  };
}

/** Esc can't stop the run here (an admin window in front on Windows, no global keys on Wayland): said until it ends. */
export function stopBlindShows(s: HeyAppuState): boolean {
  return !!s.stopBlind && !s.result;
}

/** The light in the island's band (listening has its own mark): how the run ended once it has, else its status. */
export function orbOf(status: HeyAppuStatus, ended?: HeyAppuRunStatus): OrbState | null {
  if (ended) return resultLook(ended).tone === 'ok' ? 'done' : 'stopped';
  switch (status) {
    case 'thinking': case 'working': case 'heard': case 'handed-off': return 'working';
    case 'asking': case 'paused': return 'waiting';
    case 'done': case 'answer': return 'done';
    case 'error': return 'stopped';
    case 'idle': case 'listening': return null;
  }
}

/** the steps the island lists, the newest last */
export const STEP_ROWS = 4;

/** The last steps, newest last, and how many came before them. */
export function visibleSteps(steps: readonly HeyAppuStep[], rows = STEP_ROWS): { shown: HeyAppuStep[]; earlier: number } {
  const shown = steps.slice(-rows);
  return { shown, earlier: steps.length - shown.length };
}

/** How a result reads: its tone, and the key of its words when main sent no message of its own. */
export function resultLook(status: HeyAppuRunStatus): { tone: 'ok' | 'quiet' | 'fail'; key: string } {
  switch (status) {
    case 'done': case 'answered': case 'asked': return { tone: 'ok', key: 'heyAppu.result.done' };
    case 'handed-off': return { tone: 'ok', key: 'heyAppu.result.handedOff' };
    case 'stopped': return { tone: 'quiet', key: 'heyAppu.result.stopped' };
    case 'denied': return { tone: 'quiet', key: 'heyAppu.result.denied' };
    case 'stuck': return { tone: 'fail', key: 'heyAppu.result.stuck' };
    case 'turn-limit': return { tone: 'fail', key: 'heyAppu.result.turnLimit' };
    case 'time-limit': return { tone: 'fail', key: 'heyAppu.result.timeLimit' };
    case 'unverified': return { tone: 'fail', key: 'heyAppu.result.unverified' };
    case 'unreadable': return { tone: 'fail', key: 'heyAppu.result.unreadable' };
    case 'held': return { tone: 'fail', key: 'heyAppu.result.held' };
    case 'busy': return { tone: 'fail', key: 'heyAppu.result.busy' };
    case 'model-failed': return { tone: 'fail', key: 'heyAppu.result.modelFailed' };
    case 'failed': return { tone: 'fail', key: 'heyAppu.result.failed' };
  }
}

/** A step under way: its words shimmer. */
export const stepLive = (s: HeyAppuStep): boolean => s.state === 'checking' || s.state === 'running';

/* ---------- the confirm pill's countdown ---------- */

/**
 * The confirm pill's countdown. It runs from when the pill came up; while the pointer is on it (on any screen's
 * island) it holds, and the time held is added back. Running out is No.
 */
export interface Countdown { totalMs: number; startedAt: number; heldSince: number | null; heldMs: number }

export const countdown = (totalS: number, startedAt: number): Countdown => ({ totalMs: Math.max(0, totalS) * 1000, startedAt, heldSince: null, heldMs: 0 });

export function hold(c: Countdown, held: boolean, now: number): Countdown {
  if (held && c.heldSince === null) return { ...c, heldSince: now };
  if (!held && c.heldSince !== null) return { ...c, heldSince: null, heldMs: c.heldMs + Math.max(0, now - c.heldSince) };
  return c;
}

/** Time left (ms); held, it stays where it was when the hold began. */
export function left(c: Countdown, now: number): number {
  const at = c.heldSince ?? now;
  return Math.max(0, c.totalMs - Math.max(0, at - c.startedAt - c.heldMs));
}

/** The share left, 1 to 0, for the pill's bar. */
export const shareLeft = (c: Countdown, now: number): number => (c.totalMs > 0 ? left(c, now) / c.totalMs : 0);

/** Ran out, and isn't held: the answer is No. */
export const expired = (c: Countdown, now: number): boolean => c.heldSince === null && left(c, now) <= 0;

/**
 * What the pill sends: the person's answer, or No when time runs out. A pill that is gone (a change of state took it
 * away, or another confirm replaced it) sends nothing: main already counts it as No, and an answer must never reach a
 * later pill.
 */
export function pillAnswer(o: { shown: string | undefined; pill: string; answer: 'allow' | 'deny' | 'timeout' }): { confirmId: string; allow: boolean } | null {
  if (o.shown !== o.pill) return null;
  return { confirmId: o.pill, allow: o.answer === 'allow' };
}

/* ---------- screen-reader announcements ---------- */

/** at most one announcement this often (ms) */
export const ANNOUNCE_MS = 1500;

/**
 * Screen-reader announcements, one per ANNOUNCE_MS at most: a newer one replaces an older one still waiting, and a
 * confirmation goes ahead of anything else (an ordinary one never replaces it).
 */
export class Announcer {
  private last = -Infinity;
  private waiting: { text: string; urgent: boolean } | null = null;
  constructor(private readonly gap = ANNOUNCE_MS) {}

  /** Queues `text`; returns what may be said now, if anything. */
  say(text: string, urgent: boolean, now: number): string | null {
    if (!(this.waiting?.urgent && !urgent)) this.waiting = { text, urgent };
    return this.next(now);
  }

  /** What may be said now: the one waiting, once the gap has passed. */
  next(now: number): string | null {
    if (!this.waiting || now - this.last < this.gap) return null;
    const { text } = this.waiting;
    this.waiting = null;
    this.last = now;
    return text;
  }

  /** How long until the one waiting may be said (ms), or null with nothing waiting. */
  wait(now: number): number | null {
    return this.waiting ? Math.max(0, this.last + this.gap - now) : null;
  }
}
