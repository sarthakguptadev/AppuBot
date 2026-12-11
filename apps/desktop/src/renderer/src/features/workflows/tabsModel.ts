// The open workflows as tabs, as plain data (tested on its own): which are open and in what order, the one on screen,
// closing (the one to the right takes over, else the last), moving, the way back and forward through the ones seen,
// and where it's all kept between runs of the app (per computer).

/** where the open tabs and the last workflow on screen are kept, per computer */
export const tabsKey = (computer: string): string => `appubot:workflow-tabs:${computer}`;
export const lastKey = (computer: string): string => `appubot:workflow-last:${computer}`;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readTabs(store: Store | undefined, computer: string): string[] {
  try { return (store?.getItem(tabsKey(computer)) ?? '').split('\n').filter(Boolean); } catch { return []; }
}
export function writeTabs(store: Store | undefined, computer: string, ids: readonly string[]): void {
  try { store?.setItem(tabsKey(computer), ids.join('\n')); } catch { /* full or blocked: tabs just aren't kept */ }
}
export function readLast(store: Store | undefined, computer: string): string | undefined {
  try { return store?.getItem(lastKey(computer)) || undefined; } catch { return undefined; }
}
export function writeLast(store: Store | undefined, computer: string, id: string): void {
  try { if (store?.getItem(lastKey(computer)) !== id) store?.setItem(lastKey(computer), id); } catch { /* not kept */ }
}

/** a workflow opened: its tab joins the end of the row unless it's already open */
export const openTab = (ids: readonly string[], id: string): string[] => (ids.includes(id) ? [...ids] : [...ids, id]);

/** the tabs drawn: the open ones whose workflow still exists, and always the one on screen */
export const shownTabs = (ids: readonly string[], known: ReadonlySet<string>, current: string): string[] =>
  ids.filter((id) => id === current || known.has(id));

/** a blank workflow saved: its tab keeps its place under the new id */
export const replaceTab = (ids: readonly string[], from: string, to: string): string[] =>
  ids.includes(to) ? ids.filter((id) => id !== from) : ids.map((id) => (id === from ? to : id));

/**
 * Closes the tabs `keep` turns down. The last tab never closes. When the one on screen closes, the next open one to
 * its right takes over, else `fallback` if it stays open, else the last one left.
 */
export function closeTabs(ids: readonly string[], current: string, keep: (id: string, at: number) => boolean, fallback: string): { ids: string[]; open?: string } | null {
  const kept = ids.filter(keep);
  if (!kept.length || kept.length === ids.length) return null;
  if (kept.includes(current)) return { ids: kept };
  const at = ids.indexOf(current);
  const open = ids.slice(at + 1).find((id) => kept.includes(id)) ?? (kept.includes(fallback) ? fallback : kept.at(-1));
  return { ids: kept, ...(open ? { open } : {}) };
}
export const closeTab = (ids: readonly string[], current: string, id: string) => closeTabs(ids, current, (x) => x !== id, id);
export const closeOthers = (ids: readonly string[], current: string, id: string) => closeTabs(ids, current, (x) => x === id, id);
export function closeRight(ids: readonly string[], current: string, id: string) {
  const at = ids.indexOf(id);
  return at < 0 ? null : closeTabs(ids, current, (_, i) => i <= at, id);
}

/** a tab moved to `index` (dragged, or ⌥⇧← →), the others closing up around it */
export function moveTab(ids: readonly string[], id: string, index: number): string[] {
  if (!ids.includes(id)) return [...ids];
  const rest = ids.filter((x) => x !== id);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, id);
  return rest;
}

/**
 * The workflow to show once the one on screen is deleted: the nearest open tab (to its right first, then to its left),
 * else the one now in its place in the list, else none (a blank one opens).
 */
export function afterDelete(tabs: readonly string[], id: string, list: readonly string[]): string | undefined {
  const rest = list.filter((x) => x !== id);
  const at = tabs.indexOf(id);
  const near = [...tabs.slice(at + 1), ...tabs.slice(0, Math.max(at, 0)).reverse()].find((x) => rest.includes(x));
  return near ?? rest[Math.min(Math.max(list.indexOf(id), 0), rest.length - 1)];
}

/** the workflows seen, in order, and where on that trail the one on screen is (back and forward walk it) */
export interface Trail { ids: string[]; at: number }
export const NO_TRAIL: Trail = { ids: [], at: -1 };

/** a workflow shown by choice: what was ahead of the one on screen is dropped, it goes on the end, after the one left */
export function visit(t: Trail, id: string, from?: string): Trail {
  if (t.ids[t.at] === id) return t;
  const ids = [...t.ids.slice(0, t.at + 1), ...(from && from !== id && t.ids[t.at] !== from ? [from] : []), id];
  return { ids, at: ids.length - 1 };
}

/** back (-1) or forward (1) to the nearest one seen that still exists */
export function step(t: Trail, by: -1 | 1, known: ReadonlySet<string>): Trail | null {
  let at = t.at + by;
  while (at >= 0 && at < t.ids.length && !known.has(t.ids[at]!)) at += by;
  return at >= 0 && at < t.ids.length ? { ids: t.ids, at } : null;
}
export const canStep = (t: Trail, by: -1 | 1, known: ReadonlySet<string>): boolean => step(t, by, known) !== null;
