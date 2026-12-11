/**
 * Starting a thread from the Threads page. A start stays on this screen for `UNDO_MS`, as a Waiting row and a line
 * under the box: undo puts the text and the bot back, its bot can still be changed, and only then (or once it is
 * opened, or another start comes) does it go to the computer as a side thread of the bot's own chat
 * (`threads.startSide`), the pictures and files that came with it stored first. The line stays, naming the thread, until
 * it is dismissed or another start replaces it.
 */
import { create } from 'zustand';
import { ThreadSchema, type Thread } from '@appubot/protocol';
import { drafts } from '../chat/attachments';
import { errorMessage, rpc, upload } from '../../lib/gateway';
import { t } from '../../lib/i18n';
import { chatThreadFor, getState, upsertThreads } from '../../lib/store';
import { filesTitle, splitFileLines, startTitle } from './board';

export const UNDO_MS = 6000;
/** the box's draft */
export const START_DRAFT = 'threads:start';
/** how long a new row's fill fades */
export const FLASH_MS = 1600;

export interface StartImage { mimeType: string; data: string }
/** `text`: what was typed, with a `Files:` line for each file on this computer; `blobs`: files whose bytes are here */
export interface PendingStart { id: string; botId: string; text: string; title: string; at: number; images: StartImage[]; blobs: File[] }
/** the line under the box: the start it names, and its thread once it went */
export interface Took { key: string; botId: string; title: string; threadId?: string }
/** what undo hands back to the box: the text, the bot, and the pictures and files as they were attached */
export interface Restore { text: string; botId: string; n: number; images: StartImage[]; paths: string[]; blobs: File[] }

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
export function queueStart(botId: string, text: string, names: readonly string[], images: readonly StartImage[] = [], blobs: readonly File[] = []): boolean {
  const { typed, paths } = splitFileLines(text);
  const title = startTitle(typed, names) || filesTitle(paths, blobs.map((b) => b.name)) || (images.length ? t('shared.file.picture') : '');
  if (!title) return false;
  if (useStarts.getState().pending) void commitStart();
  const p: PendingStart = { id: `start:${Date.now()}:${seq++}`, botId, text: text.trim(), title, at: Date.now(), images: [...images], blobs: [...blobs] };
  useStarts.setState({ pending: p, took: { key: p.id, botId, title }, error: null });
  clearTimeout(timer);
  timer = setTimeout(() => void commitStart(), UNDO_MS);
  return true;
}

/** what goes back to the box for a start: the text as typed, the files as attached */
function restoreOf(p: PendingStart, n: number): Restore {
  const { typed, paths } = splitFileLines(p.text);
  return { text: typed, botId: p.botId, n, images: p.images, paths, blobs: p.blobs };
}

/** Undo the start still waiting: its text, files and bot go back to the box. */
export function undoStart(): void {
  const p = useStarts.getState().pending;
  if (!p) return;
  clearTimeout(timer);
  const back = restoreOf(p, (useStarts.getState().restore?.n ?? 0) + 1);
  drafts.set(START_DRAFT, back.text);
  useStarts.setState({ pending: null, took: null, restore: back });
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

/** store the pictures and files that go with a start: the stored ids, in order */
async function stored(p: PendingStart): Promise<{ id: string }[]> {
  const out: { id: string }[] = [];
  for (const [i, img] of p.images.entries()) {
    const bytes = Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0));
    out.push({ id: (await upload(new Blob([bytes], { type: img.mimeType }), `image-${i + 1}.${EXT[img.mimeType] ?? 'png'}`)).id });
  }
  for (const f of p.blobs) out.push({ id: (await upload(f, f.name)).id });
  return out;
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

/** the box has taken back what undo returned: it isn't handed back again on the page's next visit */
export function clearRestoredFiles(): void {
  useStarts.setState((s) => (s.restore && (s.restore.images.length || s.restore.paths.length || s.restore.blobs.length) ? { restore: { ...s.restore, images: [], paths: [], blobs: [] } } : {}));
}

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
    const attachments = await stored(p);
    const th = await rpc('threads.startSide', { parentId: await parentFor(p.botId), title: p.title, brief: p.text || p.title, ...(attachments.length ? { attachments } : {}) });
    upsertThreads([th]);
    useStarts.setState((s) => ({ took: s.took?.key === p.id ? { ...s.took, threadId: th.id } : s.took, flash: th.id }));
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => useStarts.setState((s) => (s.flash === th.id ? { flash: null } : {})), FLASH_MS);
    return th.id;
  } catch (e) {
    // what was typed and attached goes back to the box, unless something new is there
    const back = !drafts.get(START_DRAFT);
    const restore = back ? restoreOf(p, (useStarts.getState().restore?.n ?? 0) + 1) : null;
    if (restore) drafts.set(START_DRAFT, restore.text);
    useStarts.setState((s) => ({ error: errorMessage(e), took: s.took?.key === p.id ? null : s.took, ...(restore ? { restore } : {}) }));
    return null;
  }
}
