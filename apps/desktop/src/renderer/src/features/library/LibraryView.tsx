// The Library: every picture, clip and file shared in the chats on the computer, by you or by a bot (`files.library`),
// newest first, in three views (LibraryItems.tsx): a mosaic, a grid and a list by day. A search and three filters (who,
// which bot, when) narrow it, type chips with a count on each pick what kind of file, and more come as the page scrolls.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LibraryItem, LibraryType, MethodParams } from '@appubot/protocol';
import { AlertTriangle, ChevronDown, LayoutGrid, LayoutList, LayoutMasonry, Library, RefreshCw, Search } from '../../components/ui/icons';
import { BotAvatar, Button, EmptyState, Icon, Menu, Spinner, Tooltip, cn, type MenuItem } from '../../components/ui';
import { SEGMENT, SegmentChip } from '../../components/ui/Tabs';
import { PageFrame } from '../../components/layout/PageHeader';
import { errorMessage, rpc } from '../../lib/gateway';
import { pushToast, useStore } from '../../lib/store';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { sinceOf, type LibraryWhen } from './library';
import { Grid, List, Mosaic, type LibraryView as View } from './LibraryItems';

/** items asked for at once */
const PAGE = 60;
/** typing settles this long before the computer is asked */
const DEBOUNCE_MS = 150;
/** the next page is asked for this far before the end comes into view */
const AHEAD_PX = 800;
/** while the computer still reads its chats, the page asks again this often */
const INDEXING_MS = 1500;
/** the page's column: wider than Search's, for rows of tiles */
const COLUMN = 'mx-auto w-full max-w-[960px] px-6';
/** the field: Search's (a hairline that fills under the pointer and while typing, no ring) */
const FIELD = 'ab-pill squircle no-drag flex h-10 min-w-[200px] flex-1 items-center gap-2.5 rounded-control-lg px-3 text-muted shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] focus-within:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';
/** a filter: the field's height and hairline, filled once it narrows the page, darker while its menu is open */
const PILL = 'ab-press ab-pill squircle no-drag inline-flex h-10 shrink-0 items-center gap-1.5 rounded-control-lg ps-3.5 pe-2.5 text-ui font-medium outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';
const PILL_IDLE = 'text-fg-2 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] hover:text-fg aria-expanded:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] aria-expanded:text-fg';
const PILL_SET = 'bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] text-fg hover:bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)] aria-expanded:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';

type Who = 'all' | 'you' | 'bot';
type Type = 'all' | LibraryType;
interface Filters { query: string; from: Who; botId: string | null; when: LibraryWhen; type: Type }
const NONE: Filters = { query: '', from: 'all', botId: null, when: 'all', type: 'all' };
/** the filters, kept while the app runs (leaving the page and coming back finds them as they were) */
let kept: Filters = NONE;

const WHO: readonly Who[] = ['all', 'you', 'bot'];
const WHEN: readonly LibraryWhen[] = ['all', 'today', 'week', 'month', 'year'];
/** the type chips, in this order */
const TYPES: readonly LibraryType[] = ['image', 'document', 'code', 'sheet', 'media', 'other'];
const VIEWS: readonly { view: View; icon: typeof LayoutGrid }[] = [
  { view: 'mosaic', icon: LayoutMasonry },
  { view: 'grid', icon: LayoutGrid },
  { view: 'list', icon: LayoutList },
];

type Counts = Partial<Record<LibraryType, number>>;

function paramsOf(f: Filters): MethodParams<'files.library'> {
  const since = sinceOf(f.when);
  const query = f.query.trim();
  return {
    limit: PAGE,
    ...(f.from !== 'all' ? { from: f.from } : {}),
    ...(f.botId ? { botId: f.botId } : {}),
    ...(f.type !== 'all' ? { types: [f.type] } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(query ? { query } : {}),
  };
}

export function LibraryView() {
  const t = useT();
  const [f, setF] = useState(kept);
  const set = (p: Partial<Filters>) => setF((x) => (kept = { ...x, ...p }));
  const [view, setView] = useState<View>('mosaic');
  const bots = useStore((s) => s.bots);
  const connected = useStore((s) => s.conn === 'connected');
  const now = useNow(60_000);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  /** each type's count for the other filters (a computer from before them sends none: no chips) */
  const [counts, setCounts] = useState<Counts | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | undefined>();
  const [more, setMore] = useState(false);
  /** a press on Try again asks once more */
  const [attempt, setAttempt] = useState(0);
  /** which filters the answers in flight were asked for: an older one's answer is dropped */
  const gen = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const query = f.query.trim();

  const ask = (g: number, filters: Filters, after?: string) => rpc('files.library', { ...paramsOf(filters), ...(after ? { cursor: after } : {}) }).then(
    (r) => {
      if (g !== gen.current) return;
      setItems((prev) => (after ? [...(prev ?? []), ...r.items] : r.items));
      if (!after) { setCounts(r.counts ?? null); setFailed(null); }
      setCursor(r.cursor);
      // the computer is still reading its chats: ask again once it may have more
      if (r.indexing && !after) setTimeout(() => { if (g === gen.current) void ask(g, filters); }, INDEXING_MS);
    },
    (e: unknown) => {
      if (g !== gen.current) return;
      setCursor(undefined);
      if (!after) { setItems([]); setFailed(errorMessage(e)); return; }
      pushToast({ title: t('app.error.generic'), body: errorMessage(e), level: 'error' });
    },
  ).finally(() => { if (g === gen.current) setMore(false); });

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (!connected) return;
    const g = ++gen.current;
    setMore(false);
    const timer = setTimeout(() => {
      void ask(g, f);
      scroller.current?.scrollTo({ top: 0 });
    }, query ? DEBOUNCE_MS : 0);
    return () => clearTimeout(timer);
  }, [connected, f.from, f.botId, f.when, f.type, query, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // the next page, as the end of this one comes near
  const next = useRef<() => void>(() => undefined);
  next.current = () => {
    if (!cursor || more) return;
    setMore(true);
    void ask(gen.current, f, cursor);
  };
  useEffect(() => {
    const el = end.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) next.current(); }, { root: scroller.current, rootMargin: `0px 0px ${AHEAD_PX}px 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, [items !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const narrowed = !!query || f.from !== 'all' || !!f.botId || f.when !== 'all' || f.type !== 'all';
  const total = counts ? Object.values(counts).reduce((a, b) => a + (b ?? 0), 0) : 0;
  const bot = bots.find((b) => b.id === f.botId);
  const retry = () => { setItems(null); setFailed(null); setAttempt((n) => n + 1); };
  const pick = <T,>(values: readonly T[], label: (v: T) => string, on: T, choose: (v: T) => void): MenuItem[] =>
    values.map((v) => ({ label: label(v), checked: v === on, current: v === on, onSelect: () => choose(v) }));
  const whoLabel = (v: Who) => t(v === 'all' ? 'library.who.all' : v === 'you' ? 'library.who.you' : 'library.who.bots');
  const whenLabel = (v: LibraryWhen) => t(`library.when.${v}`);

  let body: ReactNode;
  if (items === null) body = <Loading view={view} />;
  else if (failed !== null) {
    body = (
      <div role="alert">
        <EmptyState
          icon={AlertTriangle}
          title={t('library.failed')}
          body={failed ? <span className="line-clamp-2">{failed}</span> : undefined}
          className="py-28"
          action={<Button size="sm" variant="secondary" icon={RefreshCw} onClick={retry}>{t('library.retry')}</Button>}
        />
      </div>
    );
  } else if (!items.length) {
    body = narrowed ? (
      <EmptyState
        icon={Search}
        title={t('library.none')}
        className="py-28"
        action={<Button size="sm" variant="secondary" onClick={() => setF((kept = NONE))}>{t('library.clear')}</Button>}
      />
    ) : <EmptyState icon={Library} title={t('library.empty')} className="py-28" />;
  } else body = view === 'mosaic' ? <Mosaic items={items} /> : view === 'grid' ? <Grid items={items} /> : <List items={items} now={now} />;

  return (
    <PageFrame title={t('library.title')} actions={<ViewSwitch view={view} onChange={setView} />} panelClassName="pt-3">
      <div className={cn(COLUMN, 'flex flex-wrap items-center gap-2 pb-3')}>
        <label className={FIELD}>
          <Icon icon={Search} size={16} className="shrink-0" />
          <input
            ref={input}
            type="search"
            value={f.query}
            onChange={(e) => set({ query: e.target.value })}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            placeholder={t('library.search')}
            aria-label={t('library.search')}
            className="h-full min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
        <FilterPill label={whoLabel(f.from)} on={f.from !== 'all'} items={pick(WHO, whoLabel, f.from, (from) => set({ from }))} />
        {bots.length > 1 ? (
          <FilterPill
            label={bot?.name ?? t('library.bots.all')}
            leading={bot ? <BotAvatar bot={bot} size={18} still /> : undefined}
            on={!!bot}
            items={[
              { label: t('library.bots.all'), checked: !bot, current: !bot, onSelect: () => set({ botId: null }) },
              ...bots.map((b): MenuItem => ({ label: b.name, leading: <BotAvatar bot={b} size={16} still />, checked: b.id === f.botId, current: b.id === f.botId, onSelect: () => set({ botId: b.id }) })),
            ]}
          />
        ) : null}
        <FilterPill label={whenLabel(f.when)} on={f.when !== 'all'} items={pick(WHEN, whenLabel, f.when, (when) => set({ when }))} />
      </div>
      {counts && total > 0 && failed === null ? <TypeChips counts={counts} total={total} type={f.type} onPick={(type) => set({ type })} /> : null}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pb-24" aria-busy={items === null || more || undefined}>
        <div data-image-gallery className={cn(COLUMN, 'pt-1')}>
          {body}
          <div ref={end} aria-hidden className="h-px" />
          {more ? <div className="flex justify-center py-6 text-muted"><Spinner size={16} /></div> : null}
        </div>
      </div>
    </PageFrame>
  );
}

function FilterPill({ label, on, items, leading }: { label: string; on: boolean; items: MenuItem[]; leading?: ReactNode }) {
  return (
    <Menu
      align="start"
      items={items}
      scrollAfter={10}
      trigger={(p) => (
        <button {...p} type="button" className={cn(PILL, on ? PILL_SET : PILL_IDLE, !!leading && 'ps-2')}>
          {leading}
          <span className="max-w-[10rem] truncate">{label}</span>
          <Icon icon={ChevronDown} size={14} className="shrink-0 text-muted" />
        </button>
      )}
    />
  );
}

/** Mosaic, grid or list: three round icon buttons in the page's header strip, the chosen one filled. */
function ViewSwitch({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t('library.viewLabel')} className="no-drag flex items-center gap-1">
      {VIEWS.map((v) => {
        const on = v.view === view;
        const label = t(`library.view.${v.view}`);
        return (
          <Tooltip key={v.view} label={label}>
            <Button
              role="radio"
              aria-checked={on}
              aria-label={label}
              size="icon-sm"
              variant="ghost"
              icon={v.icon}
              onClick={() => onChange(v.view)}
              className={cn(on ? 'bg-surface-3 text-fg hover:bg-surface-3' : 'text-muted')}
            />
          </Tooltip>
        );
      })}
    </div>
  );
}

/** The type chips: all, then each type with files, with how many; the chosen one filled. */
function TypeChips({ counts, total, type, onPick }: { counts: Counts; total: number; type: Type; onPick: (t: Type) => void }) {
  const t = useT();
  const shown = TYPES.filter((k) => (counts[k] ?? 0) > 0 || k === type);
  const chip = (k: Type, n: number) => {
    const on = k === type;
    return (
      <button
        key={k}
        type="button"
        role="tab"
        aria-selected={on}
        onClick={() => onPick(k)}
        className={cn(SEGMENT, 'h-7 shrink-0 px-3 text-ui', on ? 'text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg')}
      >
        {on ? <SegmentChip raised={false} /> : null}
        <span className="relative">{t(`library.type.${k}`)}</span>
        <span className={cn('relative font-medium tabular-nums', on ? 'text-fg-2' : 'text-muted/80')}>{n}</span>
      </button>
    );
  };
  return (
    <div role="tablist" aria-label={t('library.types')} className={cn(COLUMN, 'flex min-h-8 flex-wrap items-center gap-1 pb-2')}>
      {chip('all', total)}
      {shown.map((k) => chip(k, counts[k] ?? 0))}
    </div>
  );
}

/** grey tiles or rows while the first page is on its way (only once it takes a moment: `.ab-skeleton`) */
function Loading({ view }: { view: View }) {
  const t = useT();
  const grey = 'bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]';
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="ab-skeleton">
      {view === 'list' ? (
        <div className="flex flex-col gap-0.5 pt-1">
          {Array.from({ length: 5 }, (_, i) => <div key={i} className={cn('h-12 rounded-row', grey)} />)}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2">
          {Array.from({ length: 12 }, (_, i) => <div key={i} className={cn('aspect-[4/3] rounded-[14px]', grey)} />)}
        </div>
      )}
    </div>
  );
}
