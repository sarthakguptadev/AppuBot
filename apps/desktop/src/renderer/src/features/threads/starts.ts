/**
 * Starting a thread from the Threads page. A start stays on this screen for `UNDO_MS`, as a Waiting row and a line
 * under the box: undo puts the text and the bot back, its bot can still be changed, and only then (or once it is
 * opened, or another start comes) does it go to the computer as a side thread of the bot's own chat
 * (`threads.startSide`). The line stays, naming the thread, until it is dismissed or another start replaces it.
 */
import { create } from 'zustand';
import { ThreadSchema, type Thread } from '@appubot/protocol';
import { drafts } from '../chat/attachments';
import { errorMessage, rpc } from '../../lib/gateway';
import { chatThreadFor, getState, upsertThreads } from '../../lib/store';
import { startTitle } from './board';

export const UNDO_MS = 6000;
/** the box's draft */
export const START_DRAFT = 'threads:start';
/** how long a new row's fill fades */
export const FLASH_MS = 1600;

export interface PendingStart { id: string; botId: string; text: string; title: string; at: number }
/** the line under the box: the start it names, and its thread once it went */
export interface Took { key: string; botId: string; title: string; threadId?: string }
/** what undo hands back to the box */
export interface Restore { text: string; botId: string; n: number }

interface StartsState {
  pending: PendingStart | null;
  took: Took | null;
  /** the thread whose row fades its fill in, just started */
  flash: string | null;
  /** why the last start failed */
  error: string | null;
  restore: Restore | null;
}

export const useStarts = create<StartsState>()(() => ({ pending: null, took: null, flash: null, error: null, restore: null }));

let timer: ReturnType<typeof setTimeout> | undefined;
let flashTimer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;

/** A start still on this screen as a board row: a queued side thread of its bot, made up here. */
export function pendingThread(p: PendingStart): Thread {
  return ThreadSchema.parse({
    id: p.id, botId: p.botId, title: p.title, providerId: 'start', cwd: '', status: 'idle', createdAt: p.at, updatedAt: p.at,
    task: { parentId: p.id, rootId: p.id, depth: 1, state: 'queued', brief: p.text, by: 'person', startedAt: p.at },
  });
}

export const isPendingId = (id: string): boolean => id.startsWith('start:');

/** Start a thread for `botId`; a start still waiting goes first. False when there is nothing to start. */
export function queueStart(botId: string, text: string, names: readonly string[]): boolean {
  const title = startTitle(text, names);
  if (!title) return false;
  if (useStarts.getState().pending) void commitStart();
  const p: PendingStart = { id: `start:${Date.now()}:${seq++}`, botId, text: text.trim(), title, at: Date.now() };
  useStarts.setState({ pending: p, took: { key: p.id, botId, title }, error: null });
  clearTimeout(timer);
  timer = setTimeout(() => void commitStart(), UNDO_MS);
  return true;
}

/** Undo the start still waiting: its text and bot go back to the box. */
export function undoStart(): void {
  const p = useStarts.getState().pending;
  if (!p) return;
  clearTimeout(timer);
  drafts.set(START_DRAFT, p.text);
  useStarts.setState((s) => ({ pending: null, took: null, restore: { text: p.text, botId: p.botId, n: (s.restore?.n ?? 0) + 1 } }));
}

/** Give the start still waiting to another bot. */
export function reassignStart(botId: string): void {
  useStarts.setState((s) => (s.pending ? { pending: { ...s.pending, botId }, took: s.took && s.took.key === s.pending.id ? { ...s.took, botId } : s.took } : {}));
}

export function dismissTook(): void {
  if (useStarts.getState().pending) void commitStart();
  useStarts.setState({ took: null });
}

export const dismissStartError = (): void => useStarts.setState({ error: null });

/** the chat a start hangs under: the bot's own (its main thread), made when it has none yet */
async function parentFor(botId: string): Promise<string> {
  const s = getState();
  return chatThreadFor(s, botId) ?? (await rpc('threads.create', { botId })).id;
}

/** Send the start still waiting now. Its thread's id, or null when nothing was waiting or it failed. */
export async function commitStart(): Promise<string | null> {
  const p = useStarts.getState().pending;
  if (!p) return null;
  clearTimeout(timer);
  useStarts.setState({ pending: null });
  try {
    const th = await rpc('threads.startSide', { parentId: await parentFor(p.botId), title: p.title, brief: p.text });
    upsertThreads([th]);
    useStarts.setState((s) => ({ took: s.took?.key === p.id ? { ...s.took, threadId: th.id } : s.took, flash: th.id }));
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => useStarts.setState((s) => (s.flash === th.id ? { flash: null } : {})), FLASH_MS);
    return th.id;
  } catch (e) {
    // what was typed goes back to the box, unless something new is there
    const back = !drafts.get(START_DRAFT);
    if (back) drafts.set(START_DRAFT, p.text);
    useStarts.setState((s) => ({ error: errorMessage(e), took: s.took?.key === p.id ? null : s.took, ...(back ? { restore: { text: p.text, botId: p.botId, n: (s.restore?.n ?? 0) + 1 } } : {}) }));
    return null;
  }
}
