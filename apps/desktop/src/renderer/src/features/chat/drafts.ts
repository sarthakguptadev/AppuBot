// What's typed in each chat's composer and not sent yet. The words are kept on this computer (written 300ms after
// the last change, and at once when the window goes), so a restart keeps them; the most recent DRAFT_LIMIT chats
// are kept, and an emptied draft is dropped. Pictures, files and quotes ride along for as long as the app runs.

import type { PendingImage } from './attachments';

const KEY = 'appubot:drafts';
export const DRAFT_LIMIT = 100;
const WRITE_MS = 300;

/** the slice of Storage the store needs (tests hand it a plain object) */
export interface DraftStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }

export class DraftStore {
  private map: Map<string, string> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly storage: () => DraftStorage | null, private readonly limit = DRAFT_LIMIT, private readonly key = KEY) {}

  private load(): Map<string, string> {
    if (this.map) return this.map;
    this.map = new Map();
    try {
      const raw = this.storage()?.getItem(this.key);
      const saved: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(saved)) {
        for (const e of saved) if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string' && e[1]) this.map.set(e[0], e[1]);
      }
    } catch { /* an unreadable save starts empty */ }
    return this.map;
  }

  get(key: string): string | undefined { return this.load().get(key); }

  set(key: string, text: string): void {
    const map = this.load();
    if (!text) { this.delete(key); return; }
    if (map.get(key) === text) return;
    // the newest last, so the oldest go first past the limit
    map.delete(key);
    map.set(key, text);
    while (map.size > this.limit) map.delete(map.keys().next().value as string);
    this.later();
  }

  delete(key: string): void {
    if (this.load().delete(key)) this.later();
  }

  /** write now (the window is going away) */
  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    try { this.storage()?.setItem(this.key, JSON.stringify([...this.load()])); } catch { /* full or unavailable: kept in memory */ }
  }

  private later(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), WRITE_MS);
  }
}

/** Drafts survive thread switches and restarts. */
export const drafts = new DraftStore(() => (typeof localStorage === 'undefined' ? null : localStorage));
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => drafts.flush());

/** words were added to a chat's draft from elsewhere (`detail`: its key): a composer open on it shows them */
export const DRAFT_EVENT = 'appubot:draft';

/** what else a draft holds: kept per chat while the app runs */
export interface DraftExtras { images: PendingImage[]; paths: string[]; files: File[]; quotes: string[] }
const extras = new Map<string, DraftExtras>();

export const draftExtras = (key: string): DraftExtras | undefined => extras.get(key);

/** chats whose key changed (`moveDraft`): a composer still open on the old key keeps its draft under the new one */
const moved = new Map<string, string>();

export function keepDraftExtras(key: string, x: DraftExtras): void {
  const to = moved.get(key) ?? key;
  if (x.images.length || x.paths.length || x.files.length || x.quotes.length) extras.set(to, x);
  else extras.delete(to);
}

/**
 * A chat that changed its key (a new chat shown before the computer made it, now the computer's): its words and
 * everything else in its draft go with it. The words go only where none are typed yet.
 */
export function moveDraft(from: string, to: string, store: DraftStore = drafts): void {
  const words = store.get(from);
  if (words) { if (!store.get(to)) store.set(to, words); store.delete(from); }
  const x = extras.get(from);
  if (x) { if (!extras.has(to)) extras.set(to, x); extras.delete(from); }
  moved.set(from, to);
}
