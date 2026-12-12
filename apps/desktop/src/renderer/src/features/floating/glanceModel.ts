// The arithmetic of the bots at the top of the screen (GlanceApp.tsx), kept free of React so it can be tested: what
// the island wakes for and in which order, each bot's one word, and the island's size, corners and ears in every state.
import type { GlanceShape } from '../../../../preload/api';
import { ownThread } from '@appubot/protocol';

/** Why the island came out of the notch, most urgent first. */
export type Reason = 'question' | 'approval' | 'signin' | 'ask' | 'failed' | 'finished' | 'routine' | 'replied';
const REASONS: readonly Reason[] = ['question', 'approval', 'signin', 'ask', 'failed', 'finished', 'routine', 'replied'];
export const isAsk = (r: Reason): boolean => r === 'question' || r === 'approval' || r === 'signin' || r === 'ask';

/** One thing the island wakes for: an ask waiting on the person, or news they haven't seen. */
export interface Wake { key: string; botId: string; botName: string; reason: Reason; at: number }

/**
 * The waiting chats to fetch so the question each one waits on shows: each once, never while it loads, and again only after it has
 * loaded (a reconnect marks loaded chats stale). `asked` is the caller's record of what it has fetched, kept here.
 * Fetching touches the store, so asking for the same chat on every change would never settle.
 */
export function chatsToLoad(
  threads: readonly { id: string; status: string; source?: string; workflow?: unknown }[],
  convo: Readonly<Record<string, { loaded: boolean; loading: boolean } | undefined>>,
  asked: Set<string>,
): string[] {
  const out: string[] = [];
  for (const th of threads) {
    const c = convo[th.id];
    if (c?.loaded) { asked.delete(th.id); continue; }
    if (th.status !== 'waiting' || !ownThread(th) || c?.loading || asked.has(th.id)) continue;
    asked.add(th.id);
    out.push(th.id);
  }
  return out;
}

/** a finished turn at least this long is a long task done, not just a reply */
export const LONG_TURN_MS = 2 * 60_000;

/** Why a reply the person hasn't read brings it out: a failure, a routine's result, a long task done, or any other reply. */
export function newsReason(o: { failed: boolean; routine: boolean; runMs: number }): Reason {
  return o.failed ? 'failed' : o.routine ? 'routine' : o.runMs >= LONG_TURN_MS ? 'finished' : 'replied';
}

/** Most urgent first: by reason, then the newest, then by name. */
export function rankWakes<W extends Wake>(wakes: readonly W[]): W[] {
  return [...wakes].sort((a, b) => REASONS.indexOf(a.reason) - REASONS.indexOf(b.reason) || b.at - a.at || a.botName.localeCompare(b.botName));
}

/** Leaves out what the chat the person is reading says (`chatInFront`): they have it in front of them already. */
export function besideChatInFront<W extends { threadId: string }>(wakes: readonly W[], inFront: string | null): W[] {
  return inFront ? wakes.filter((w) => w.threadId !== inFront) : [...wakes];
}

/** What a bot is doing, for its cell in the open panel, most urgent first. */
export type BotState = 'question' | 'approval' | 'ask' | 'failed' | 'replying' | 'working' | 'thinking' | 'replied' | 'idle';
const STATES: readonly BotState[] = ['question', 'approval', 'ask', 'failed', 'replying', 'working', 'thinking', 'replied', 'idle'];

export interface Cell { botId: string; name: string; state: BotState; at: number }

export function rankCells<C extends Cell>(cells: readonly C[]): C[] {
  return [...cells].sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || b.at - a.at || a.name.localeCompare(b.name));
}

/** A live turn's mood (chat-core BotMood) as a cell's state. */
export function workState(mood: string | undefined): BotState {
  return mood === 'typing' ? 'replying' : mood === 'thinking' ? 'thinking' : 'working';
}

/** The window: room for the largest open panel; only the island draws in it. */
export const WINDOW = { width: 560, height: 680 };
/** the island's wings either side of the housing when it is out */
export const SIDE = 42;
/** a new wake widens it this much for a moment */
export const NUDGE = 22;
export const OPEN_MIN = 432;
const OPEN_EXTRA = 48;
/** the concave ears where it meets the top edge, at full size once it is this far past the housing */
export const EAR = 10;
const EAR_SPAN = 20;
const OPEN_RADIUS = 30;
/** the open panel never reaches the window's bottom edge */
const BOTTOM_ROOM = 20;

/** The open panel's bots: tiles this wide with this gap, inside the panel's side padding; past this many rows it scrolls. */
export const GRID = { cell: 52, gap: 4, pad: 8, rows: 4 } as const;

/**
 * Whether the open panel's bots (`tiles`, the + included) need more rows than it shows, and so scroll. Only then is the
 * grid a scroll box: one that fits stays unclipped, so a tile popping in or springing past its place never scrolls it.
 */
export function gridScrolls(tiles: number, width: number): boolean {
  const perRow = Math.max(1, Math.floor((width - 2 * GRID.pad + GRID.gap) / (GRID.cell + GRID.gap)));
  return Math.ceil(tiles / perRow) > GRID.rows;
}

/** `none`: no bots, nothing drawn; `rest`: nothing to say (in the housing); `awake`: out of it; `open`: the panel. */
export type IslandState = 'none' | 'rest' | 'awake' | 'open';

/** The open panel's width. */
export const openWidth = (shape: GlanceShape): number => Math.max(OPEN_MIN, shape.notchWidth + 2 * SIDE + OPEN_EXTRA);

/**
 * The island's size in a state; `content`: the open panel's height under the band. At rest it hides a point inside a
 * real housing on every side, so no antialiased edge shows past it; a drawn one is the housing itself.
 */
export function islandSize(shape: GlanceShape, state: IslandState, o: { nudge?: boolean; content?: number } = {}): { width: number; height: number } {
  switch (state) {
    case 'none':
    case 'rest': return shape.virtual ? { width: shape.notchWidth, height: shape.notchHeight } : { width: shape.notchWidth - 2, height: shape.notchHeight - 1 };
    case 'awake': return { width: shape.notchWidth + 2 * SIDE + (o.nudge ? NUDGE : 0), height: shape.band };
    case 'open': return { width: openWidth(shape), height: Math.min(shape.band + (o.content ?? 0), WINDOW.height - BOTTOM_ROOM) };
  }
}

/**
 * The bottom corners at a height: closed, about four tenths of the height (at most 14), growing to the open radius as
 * the panel drops to `openHeight`.
 */
export function cornerRadius(shape: GlanceShape, height: number, openHeight: number): number {
  const closed = (h: number) => Math.min(14, Math.round(0.38 * h));
  if (height <= shape.band || openHeight <= shape.band) return closed(Math.max(0, height));
  const t = Math.min(1, (height - shape.band) / (openHeight - shape.band));
  return closed(shape.band) + (OPEN_RADIUS - closed(shape.band)) * t;
}

/**
 * The ears' radius at a width: none inside a real housing, full once the island is EAR_SPAN past it. A drawn housing
 * wears them at rest too, where a real one meets the screen's edge.
 */
export function earSize(shape: GlanceShape, width: number): number {
  const from = shape.virtual ? shape.notchWidth - EAR_SPAN : shape.notchWidth;
  return Math.max(0, Math.min(1, (width - from) / EAR_SPAN)) * EAR;
}

/**
 * Whether a point (window px) is on the island: its live size, ears included, with a little slack (more below); once
 * open, a wider margin all round, so brushing its edge doesn't fold it.
 */
export function onIsland(p: { x: number; y: number }, shape: GlanceShape, size: { width: number; height: number }, open: boolean): boolean {
  if (size.width <= 0) return false;
  const side = open ? 16 : 2;
  const below = open ? 16 : 4;
  const half = size.width / 2 + earSize(shape, size.width) + side;
  return Math.abs(p.x - WINDOW.width / 2) <= half && p.y >= -side && p.y <= size.height + below;
}
