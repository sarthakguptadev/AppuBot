// The last workflow on screen, kept between runs of the app (per computer), and the one that takes over from a deleted one.
export const lastKey = (computer: string): string => `appubot:workflow-last:${computer}`;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readLast(store: Store | undefined, computer: string): string | undefined {
  try { return store?.getItem(lastKey(computer)) || undefined; } catch { return undefined; }
}
export function writeLast(store: Store | undefined, computer: string, id: string): void {
  try { if (store?.getItem(lastKey(computer)) !== id) store?.setItem(lastKey(computer), id); } catch { /* not kept */ }
}

/** The workflow to show once `id` is deleted: the one now in its place in the list, else none (a blank one opens). */
export function afterDelete(id: string, list: readonly string[]): string | undefined {
  const rest = list.filter((x) => x !== id);
  return rest[Math.min(Math.max(list.indexOf(id), 0), rest.length - 1)];
}
