// Settings › Storage, a part's own list: what is picked, what a search shows, and what deleting the picked would take.
import type { StorageEntry, StoragePartId } from '@appubot/protocol';

/** files can be seen newest first or largest first; the other parts are always largest first */
export type StorageOrder = 'newest' | 'largest';

/** a list this long gets a search (files) */
export const STORAGE_SEARCH_FROM = 8;
/** how many entries show before "Show more", and how many more each press adds */
export const STORAGE_PAGE = 50;

/** the entries in the order they show */
export function orderEntries(entries: readonly StorageEntry[], order: StorageOrder): StorageEntry[] {
  return [...entries].sort(order === 'newest' ? (a, b) => (b.at ?? 0) - (a.at ?? 0) || b.bytes - a.bytes : (a, b) => b.bytes - a.bytes || (b.at ?? 0) - (a.at ?? 0));
}

/** the entries with every word of `query` in their name, their chat's title or their bot's name */
export function matchEntries(entries: readonly StorageEntry[], query: string, botName: (id: string) => string | undefined = () => undefined): StorageEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...entries];
  return entries.filter((e) => {
    const text = [e.name, e.chat, e.botId ? botName(e.botId) : undefined].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** `id` picked if it wasn't, unpicked if it was */
export function togglePick(picked: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(picked);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** whether every one of `shown` is picked (`some`: a few of them) */
export function pickState(picked: ReadonlySet<string>, shown: readonly StorageEntry[]): 'all' | 'some' | 'none' {
  const n = shown.filter((e) => picked.has(e.id)).length;
  return n === 0 ? 'none' : n === shown.length ? 'all' : 'some';
}

/** Select all: every one of `shown` picked, or (all already were) none of them; what isn't shown stays as it was */
export function toggleAll(picked: ReadonlySet<string>, shown: readonly StorageEntry[]): Set<string> {
  const next = new Set(picked);
  if (pickState(picked, shown) === 'all') for (const e of shown) next.delete(e.id);
  else for (const e of shown) next.add(e.id);
  return next;
}

/** the picks that are still there after the list changed (deleted, or gone some other way) */
export function keepPicked(picked: ReadonlySet<string>, entries: readonly StorageEntry[]): Set<string> {
  const ids = new Set(entries.map((e) => e.id));
  return new Set([...picked].filter((id) => ids.has(id)));
}

export interface PickedEntries {
  entries: StorageEntry[];
  count: number;
  bytes: number;
  /** the picked ones that are in use (the voice model voice uses, an agent a bot runs on) */
  inUse: StorageEntry[];
  /** the bots on the picked agents, each once */
  bots: string[];
}

/** what deleting the picked would take */
export function pickedOf(entries: readonly StorageEntry[], picked: ReadonlySet<string>): PickedEntries {
  const chosen = entries.filter((e) => picked.has(e.id));
  const inUse = chosen.filter((e) => e.inUse);
  return {
    entries: chosen,
    count: chosen.length,
    bytes: chosen.reduce((n, e) => n + e.bytes, 0),
    inUse,
    bots: [...new Set(inUse.flatMap((e) => e.bots ?? []))],
  };
}

/** the order a part's list starts in */
export const firstStorageOrder = (part: StoragePartId): StorageOrder => (part === 'files' || part === 'logs' ? 'newest' : 'largest');
