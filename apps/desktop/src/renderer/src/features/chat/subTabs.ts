/**
 * The subagents opened as tabs in a chat's top bar (2026-12-05): which ones, and which tab is on screen (null: the
 * chat itself). Kept per chat while the app runs.
 */
import { create } from 'zustand';

interface Tabs { open: string[]; active: string | null }
const EMPTY: Tabs = { open: [], active: null };

export const useSubTabs = create<{ byThread: Record<string, Tabs> }>()(() => ({ byThread: {} }));

const set = (threadId: string, next: (t: Tabs) => Tabs) =>
  useSubTabs.setState((s) => ({ byThread: { ...s.byThread, [threadId]: next(s.byThread[threadId] ?? EMPTY) } }));

export const subTabs = {
  open: (threadId: string, id: string) => set(threadId, (t) => ({ open: t.open.includes(id) ? t.open : [...t.open, id], active: id })),
  show: (threadId: string, id: string | null) => set(threadId, (t) => ({ ...t, active: id })),
  close: (threadId: string, id: string) => set(threadId, (t) => {
    const open = t.open.filter((x) => x !== id);
    return { open, active: t.active === id ? null : t.active };
  }),
};

export function useThreadTabs(threadId: string | undefined): Tabs {
  return useSubTabs((s) => (threadId ? s.byThread[threadId] : undefined) ?? EMPTY);
}
