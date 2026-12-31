/**
 * The Marketplace's tools (protocol `paidTools.ts`) in the window: the cloud's list page by page (a query asked before
 * shows at once), and which ones the person has added, kept by `tools.updated`. Only a cloud whose hello names them
 * has them (`useToolsHere`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { PAID_TOOLS_FEATURE, type MethodResult, type PaidTool } from '@appubot/protocol';
import { call } from '../../lib/actions';
import { activeComputer, errorMessage, rpc, serverHas } from '../../lib/gateway';
import { t as tr } from '../../lib/i18n';
import { useStore } from '../../lib/store';

export interface ToolsQuery { search?: string; category?: string; slugs?: string[]; limit?: number }
type Page = MethodResult<'tools.catalog'>;
const PAGE = 60;
const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { at: number; page: Page }>();
const keyOf = (q: ToolsQuery, cursor?: string): string => JSON.stringify([activeComputer(), useStore.getState().conn === 'connected', q, cursor]);

/** `added`: the slugs the person's bots have; `locked`: the plan has none */
export const usePaidTools = create<{ added: string[]; locked: boolean }>()(() => ({ added: [], locked: false }));
export const toolsUpdated = (added: string[]): void => usePaidTools.setState({ added });

/** whether the cloud on screen has tools; a connection that drops doesn't change it */
export function useToolsHere(): boolean {
  const connected = useStore((s) => s.conn === 'connected');
  const had = useRef(false);
  if (connected) had.current = serverHas(PAID_TOOLS_FEATURE);
  return had.current;
}

async function fetchPage(q: ToolsQuery, cursor?: string): Promise<Page> {
  const k = keyOf(q, cursor);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.page;
  const on = activeComputer();
  const page = await rpc('tools.catalog', { limit: PAGE, ...q, cursor });
  cache.set(k, { at: Date.now(), page });
  if (on === activeComputer()) usePaidTools.setState({ added: page.added, locked: !!page.locked });
  return page;
}

/** a tool as some list already read has it, for its sheet while who does it is on the way */
export function knownTool(slug: string): { tool: PaidTool; category?: string } | undefined {
  for (const { page } of cache.values()) {
    const tool = page.tools.find((x) => x.slug === slug);
    if (tool) return { tool, category: page.categories.find((c) => c.id === tool.category)?.name };
  }
  return undefined;
}

export interface ToolsList {
  tools: PaidTool[];
  categories: Page['categories'];
  total: number;
  loading: boolean;
  error?: string;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
}
interface Shown { key: string; tools: PaidTool[]; categories: Page['categories']; total: number; next?: string; loading: boolean; error?: string }
const shownPage = (key: string, p: Page): Shown => ({ key, tools: p.tools, categories: p.categories, total: p.total, next: p.nextCursor, loading: false });
const empty = (key: string, loading: boolean, error?: string): Shown => ({ key, tools: [], categories: [], total: 0, loading, ...(error !== undefined ? { error } : {}) });

/** One query, page by page; `null`, and a gateway that isn't connected yet, wait. */
export function useTools(q: ToolsQuery | null): ToolsList {
  const connected = useStore((s) => s.conn === 'connected');
  const key = q ? JSON.stringify(q) : '';
  const [st, setSt] = useState<Shown>(() => {
    const had = q && cache.get(keyOf(q))?.page;
    return had ? shownPage(key, had) : empty('', !!q);
  });
  const [nonce, setNonce] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!q || !connected) return undefined;
    let live = true;
    const had = cache.get(keyOf(q))?.page;
    setSt((s) => (had ? shownPage(key, had) : s.key === key && s.tools.length ? s : empty(key, true)));
    fetchPage(q).then(
      (p) => { if (live && p !== had) setSt(shownPage(key, p)); },
      (err: unknown) => { if (live && !had) setSt(empty(key, false, errorMessage(err))); },
    );
    return () => { live = false; };
    // `key` stands for `q`
  }, [key, nonce, connected]);

  const loadMore = useCallback(() => {
    if (!q || !st.next || busy.current) return;
    busy.current = true;
    setSt((s) => ({ ...s, loading: true }));
    fetchPage(q, st.next).then(
      (p) => setSt((s) => (s.key !== key ? s : { ...s, loading: false, next: p.nextCursor, total: p.total, tools: [...s.tools, ...p.tools.filter((x) => !s.tools.some((y) => y.slug === x.slug))] })),
      (err: unknown) => setSt((s) => (s.key !== key ? s : { ...s, loading: false, error: errorMessage(err) })),
    ).finally(() => { busy.current = false; });
  }, [key, st.next]);

  const fresh = st.key === key;
  return {
    tools: fresh ? st.tools : [], categories: fresh ? st.categories : [], total: fresh ? st.total : 0,
    loading: !!q && (!fresh || st.loading), error: fresh ? st.error : undefined, hasMore: fresh && !!st.next,
    loadMore, reload: () => { cache.clear(); setNonce((n) => n + 1); },
  };
}

/** Adds a tool for the person's bots or takes it away: shown at once, put back if the cloud refuses. */
export async function setTool(tool: Pick<PaidTool, 'slug' | 'name'>, on: boolean): Promise<void> {
  const { added } = usePaidTools.getState();
  toolsUpdated(on ? [...added.filter((x) => x !== tool.slug), tool.slug] : added.filter((x) => x !== tool.slug));
  const r = await call('tools.set', { slugs: [tool.slug], on }, { errorTitle: tr(on ? 'marketplace.addFailed' : 'apps.error.remove', { name: tool.name }) });
  toolsUpdated(r ? r.added : added);
}
