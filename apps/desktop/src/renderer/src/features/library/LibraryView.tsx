// The Library: every picture, clip and file shared in the chats on the computer, by you or by a bot (`files.library`),
// newest first. A side panel (LibrarySide.tsx) holds the search and the places: every file, the recent ones and each
// bot's. The page shows the place in three views (LibraryItems.tsx), under type chips with a count on each; who shared
// it and when narrow it from the header's filter menu, and more come as the page scrolls. Select (or Mod, Shift or a
// drag across empty space) picks files the computer keeps; a bar at the bottom downloads or deletes them one by one.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import type { LibraryItem, LibraryType, MethodParams } from '@appubot/protocol';
import { AlertTriangle, LayoutGrid, LayoutList, LayoutMasonry, Library, RefreshCw, Search, SlidersHorizontal } from '../../components/ui/icons';
import { BotAvatar, Button, Dialog, EmptyState, Icon, Menu, Spinner, Tooltip, cn, isDialogOpen, type MenuItem } from '../../components/ui';
import { SEGMENT, SegmentChip } from '../../components/ui/Tabs';
import { PageFrame } from '../../components/layout/PageHeader';
import { errorMessage, rpc } from '../../lib/gateway';
import { pushToast, useStore } from '../../lib/store';
import { useNow } from '../../lib/hooks';
import { useRemembered } from '../../lib/remembered';
import { tn, useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { saveRemoteFile, useRemoteComputer } from '../cloud/remoteFiles';
import { sinceOf, type LibraryWhen } from './library';
import { Grid, List, Mosaic, PickerContext, canAct, itemName, itemType, type LibraryView as View, type Picker } from './LibraryItems';
import { SelectionBar, type BarFace } from './SelectionBar';
import { MARQUEE_START, NO_SELECTION, boxOf, edgeScroll, keepShown, pick, toggleAll, touched, type Box, type Selection } from './selection';
import { HEADER_BUTTON, HEADER_ON } from './headerButton';
import { FilePage } from './FilePage';
import { closeFileViewer, useFileViewer } from '../files/FileViewer';
import { LibrarySide, placeKey, type Place, type Places } from './LibrarySide';

/** items asked for at once */
const PAGE = 60;
/** typing settles this long before the computer is asked */
const DEBOUNCE_MS = 150;
/** the next page is asked for this far before the end comes into view */
const AHEAD_PX = 800;
/** while the computer still reads its chats, the page asks again this often */
const INDEXING_MS = 1500;
/** the files' area: 11px from the top, 16px from the sides */
const AREA = 'px-4';

type Who = 'all' | 'you' | 'bot';
type Type = 'all' | LibraryType;
interface Filters { place: Place; query: string; from: Who; when: LibraryWhen; type: Type }
const NONE: Filters = { place: { kind: 'all' }, query: '', from: 'all', when: 'all', type: 'all' };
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
  const since = Math.max(sinceOf(f.when) ?? 0, f.place.kind === 'recent' ? sinceOf('week') ?? 0 : 0) || undefined;
  const query = f.query.trim();
  return {
    limit: PAGE,
    ...(f.from !== 'all' ? { from: f.from } : {}),
    ...(f.place.kind === 'bot' ? { botId: f.place.botId } : {}),
    ...(f.type !== 'all' ? { types: [f.type] } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(query ? { query } : {}),
  };
}

export function LibraryView() {
  const t = useT();
  const [f, setF] = useState(kept);
  const set = (p: Partial<Filters>) => setF((x) => (kept = { ...x, ...p }));
  const [sel, setSel] = useState<Selection>(NO_SELECTION);
  const [bar, setBar] = useState<BarFace>({ face: 'normal' });
  /** one file's Delete from its ⋯, asked about in a dialog */
  const [one, setOne] = useState<LibraryItem | null>(null);
  const busy = bar.face === 'working';
  /** another place starts afresh: no search, every type, nothing picked */
  const go = (place: Place) => { setSel(NO_SELECTION); setBar({ face: 'normal' }); set({ place, query: '', type: 'all' }); };
  const [view, setView] = useState<View>('mosaic');
  const viewing = useFileViewer((s) => !!s.file && !!s.page);
  useEffect(() => () => { if (useFileViewer.getState().page) closeFileViewer(); }, []);
  /** where the files were scrolled to, for coming back from a file */
  const top = useRef(0);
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
  useLayoutEffect(() => { if (!viewing && scroller.current) scroller.current.scrollTop = top.current; }, [viewing]);
  const end = useRef<HTMLDivElement>(null);
  const query = f.query.trim();
  const place = placeKey(f.place);
  const placeBot = f.place.kind === 'bot' ? bots.find((b) => b.id === (f.place as { botId: string }).botId) : undefined;
  // the places' counts, kept per computer so the side panel shows at once (asked again as the page opens)
  const places = useRemembered<Places>('library:places', () => rpc('files.libraryPlaces', { recentSince: sinceOf('week') ?? 0 }).catch(() => undefined));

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

  useEffect(() => {
    if (!connected) return;
    const g = ++gen.current;
    setMore(false);
    const timer = setTimeout(() => {
      void ask(g, f);
      scroller.current?.scrollTo({ top: 0 });
    }, query ? DEBOUNCE_MS : 0);
    return () => clearTimeout(timer);
  }, [connected, place, f.from, f.when, f.type, query, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const filtered = !!query || f.from !== 'all' || f.when !== 'all' || f.type !== 'all';
  const total = counts ? Object.values(counts).reduce((a, b) => a + (b ?? 0), 0) : 0;
  const retry = () => { setItems(null); setFailed(null); setAttempt((n) => n + 1); };
  const remote = useRemoteComputer();

  /** the files that can be picked, as shown */
  const order = useMemo(() => (items ?? []).filter(canAct).map((i) => i.key), [items]);
  useEffect(() => { setSel((s) => keepShown(s, order)); }, [order]);
  const picked = (items ?? []).filter((i) => sel.keys.has(i.key) && i.file);
  const picker = useMemo<Picker>(() => ({
    on: sel.on,
    has: (k) => sel.keys.has(k),
    pick: (i, shift) => { if (!busy) setSel((s) => pick(s, i.key, order, shift)); },
    remove: (i) => setOne(i),
  }), [sel, order, busy]);
  const endSelect = () => { setSel(NO_SELECTION); setBar({ face: 'normal' }); };

  /** files gone from the computer: off the page and out of the type and place counts */
  const forget = (keys: Set<string>) => {
    const gone = (items ?? []).filter((i) => keys.has(i.key));
    setItems((prev) => prev?.filter((i) => !keys.has(i.key)) ?? prev);
    setCounts((c) => {
      if (!c) return c;
      const next = { ...c };
      for (const i of gone) { const k = itemType(i); next[k] = Math.max(0, (next[k] ?? 0) - 1); }
      return next;
    });
    void places.reload();
  };

  const download = async () => {
    const files = picked.map((i) => i.file!);
    let done = 0;
    let failedN = 0;
    let last: string | null = null;
    setBar({ face: 'working', label: t('library.saving', { done: 0, total: files.length }), done: 0, total: files.length });
    for (const file of files) {
      try {
        last = remote ? await saveRemoteFile(file) : (await rpc('files.saveToDownloads', { id: file.id })).path;
      } catch {
        failedN++;
      }
      done++;
      setBar({ face: 'working', label: t('library.saving', { done, total: files.length }), done, total: files.length });
    }
    setBar({ face: 'normal' });
    if (last) void native().showInFolder(last);
    if (failedN) pushToast({ level: 'error', title: tn('library.saveFailed', failedN) });
    else pushToast({ level: 'success', title: tn('library.saved', files.length) });
  };

  const remove = async () => {
    const all = picked;
    const gone = new Set<string>();
    let done = 0;
    setBar({ face: 'working', label: t('library.deleting', { done: 0, total: all.length }), done: 0, total: all.length });
    for (const i of all) {
      try {
        const r = await rpc('files.delete', { ids: [i.file!.id] });
        if (r.deleted.length) gone.add(i.key);
      } catch { /* counted below */ }
      done++;
      setBar({ face: 'working', label: t('library.deleting', { done, total: all.length }), done, total: all.length });
    }
    forget(gone);
    const failedN = all.length - gone.size;
    if (failedN) {
      setSel((s) => ({ ...s, keys: new Set([...s.keys].filter((k) => !gone.has(k))) }));
      setBar({ face: 'normal' });
      pushToast({ level: 'error', title: tn('library.deleteFailed', failedN) });
    } else {
      endSelect();
      pushToast({ level: 'success', title: tn('library.deleted', all.length) });
    }
  };

  // Esc: out of the delete question first, then out of select mode
  useEffect(() => {
    if (!sel.on && bar.face === 'normal') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isDialogOpen() || busy || viewing) return;
      e.preventDefault();
      if (bar.face === 'confirm') setBar({ face: 'normal' });
      else endSelect();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sel.on, bar.face, busy, viewing]);

  const content = useRef<HTMLDivElement>(null);
  const marquee = useMarquee(scroller, content, sel, setSel, !busy && !!items?.length);
  const placeName = f.place.kind === 'all' ? t('library.place.all') : f.place.kind === 'recent' ? t('library.place.recent') : placeBot?.name ?? t('library.place.all');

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
    body = filtered ? (
      <EmptyState
        icon={Search}
        title={t('library.none')}
        className="py-28"
        action={<Button size="sm" variant="secondary" onClick={() => set({ query: '', from: 'all', when: 'all', type: 'all' })}>{t('library.clear')}</Button>}
      />
    ) : f.place.kind === 'all' ? <EmptyState icon={Library} title={t('library.empty')} className="py-28" />
      : <EmptyState title={<span className="text-copy font-medium text-fg-2">{t('library.here.none')}</span>} className="py-28" />;
  } else body = view === 'mosaic' ? <Mosaic items={items} /> : view === 'grid' ? <Grid items={items} /> : <List items={items} now={now} />;

  return (
    <>
      {viewing ? <FilePage /> : null}
      <div className={cn('contents', viewing && 'hidden')} inert={viewing}>
        <PageFrame
          title={<PlaceHeading place={f.place} name={placeName} />}
          actions={sel.on ? (
            <div inert={busy} className="flex items-center gap-1">
              <button type="button" onClick={() => setSel((s) => toggleAll(s, order))} className={TEXT_BUTTON}>{order.length > 0 && order.every((k) => sel.keys.has(k)) ? t('library.deselectAll') : t('library.selectAll')}</button>
              <button type="button" onClick={endSelect} className={cn(TEXT_BUTTON, 'text-fg')}>{t('library.done')}</button>
            </div>
          ) : (
            <>
              <FilterMenu from={f.from} when={f.when} onFrom={(from) => set({ from })} onWhen={(when) => set({ when })} />
              <ViewSwitch view={view} onChange={setView} />
              {order.length ? <button type="button" onClick={() => setSel({ ...NO_SELECTION, on: true })} className={TEXT_BUTTON}>{t('library.select')}</button> : null}
            </>
          )}
          panelClassName="flex-row"
        >
          <div className="contents" inert={busy}>
            <LibrarySide
              place={f.place}
              onPlace={go}
              places={places.data}
              query={f.query}
              onQuery={(q) => set({ query: q })}
              searchLabel={f.place.kind === 'bot' && placeBot ? t('library.searchIn', { name: placeBot.name }) : t('library.search')}
            />
          </div>
          <div className="relative flex min-w-0 flex-1 flex-col">
            {counts && total > 0 && failed === null ? <div className="contents" inert={busy}><TypeChips counts={counts} total={total} type={f.type} onPick={(type) => { setSel(NO_SELECTION); set({ type }); }} /></div> : null}
            <div
              ref={scroller}
              onScroll={(e) => { if (!viewing) top.current = e.currentTarget.scrollTop; }}
              onPointerDown={marquee.onPointerDown}
              className={cn('min-h-0 flex-1 overflow-y-auto', sel.keys.size || busy ? 'pb-24' : 'pb-6', marquee.box && 'select-none')}
              aria-busy={items === null || more || undefined}
            >
              <div ref={content} data-image-gallery className={cn('relative', AREA, counts && total > 0 ? 'pt-1' : 'pt-[11px]')}>
                <PickerContext.Provider value={picker}>{body}</PickerContext.Provider>
                {marquee.box ? <div aria-hidden className="pointer-events-none absolute z-10 rounded-[6px] border border-accent bg-accent-soft" style={{ left: marquee.box.left, top: marquee.box.top, width: marquee.box.right - marquee.box.left, height: marquee.box.bottom - marquee.box.top }} /> : null}
                <div ref={end} aria-hidden className="h-px" />
                {more ? <div className="flex justify-center py-6 text-muted"><Spinner size={16} /></div> : null}
              </div>
            </div>
            {sel.keys.size || busy ? (
              <SelectionBar
                count={busy ? picked.length : sel.keys.size}
                face={bar}
                canDownload={picked.length > 0}
                canDelete={picked.length > 0}
                onDownload={() => void download()}
                onDelete={() => setBar({ face: 'confirm' })}
                onCancel={() => setBar({ face: 'normal' })}
                onConfirm={() => void remove()}
              />
            ) : null}
          </div>
        </PageFrame>
      </div>
      <DeleteOne item={one} onClose={() => setOne(null)} onDeleted={(i) => { forget(new Set([i.key])); setSel((s) => ({ ...s, keys: new Set([...s.keys].filter((k) => k !== i.key)) })); }} />
    </>
  );
}

/** a header button that is a word: Select, Select all, Done */
const TEXT_BUTTON = 'no-drag h-8 rounded-[8px] px-2.5 text-ui font-medium text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] hover:text-fg focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_30%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]';

/** One file's Delete, asked first: what goes, that its chat keeps the message, and why it failed if it does. */
function DeleteOne({ item, onClose, onDeleted }: { item: LibraryItem | null; onClose: () => void; onDeleted: (i: LibraryItem) => void }) {
  const t = useT();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setWorking(false); setError(null); }, [item?.key]);
  const go = async () => {
    if (!item?.file) return;
    setWorking(true);
    setError(null);
    try {
      const r = await rpc('files.delete', { ids: [item.file.id] });
      if (!r.deleted.length) throw new Error(t('library.deleteOne.failed'));
      onDeleted(item);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setWorking(false);
    }
  };
  return (
    <Dialog
      open={!!item}
      onClose={() => { if (!working) onClose(); }}
      size="sm"
      title={t('library.deleteOne.title')}
      description={item ? t('library.deleteOne.body', { name: itemName(item) }) : undefined}
      footer={(
        <>
          <Button size="sm" variant="ghost" disabled={working} onClick={onClose}>{t('common.cancel')}</Button>
          <Button size="sm" data-autofocus disabled={working} onClick={() => void go()} className="bg-danger text-white hover:bg-[color-mix(in_srgb,var(--ab-danger)_88%,black)]">{working ? t('library.deleteOne.working') : t('common.delete')}</Button>
        </>
      )}
    >
      {error ? <p role="alert" className="text-ui text-danger">{error}</p> : null}
    </Dialog>
  );
}

/**
 * A drag across the page's empty space picks the files the box touches (on top of what's picked, with Shift, Mod or
 * Ctrl), the page scrolling by itself near its top and bottom; Esc puts the selection back as it was. Not by touch.
 */
function useMarquee(scroller: RefObject<HTMLDivElement | null>, content: RefObject<HTMLDivElement | null>, sel: Selection, setSel: (s: Selection) => void, on: boolean) {
  const [box, setBox] = useState<Box | null>(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const host = content.current;
    const sc = scroller.current;
    if (!on || !host || !sc || e.button !== 0 || e.pointerType === 'touch') return;
    if ((e.target as Element).closest('button, a, input, [role="menu"], [data-lib-key]')) return;
    const at = (x: number, y: number) => { const r = host.getBoundingClientRect(); return { x: x - r.left, y: y - r.top }; };
    const start = at(e.clientX, e.clientY);
    const before = selRef.current;
    const base = e.shiftKey || e.metaKey || e.ctrlKey ? before.keys : new Set<string>();
    let pointer = { x: e.clientX, y: e.clientY };
    let started = false;
    let frame = 0;
    const update = () => {
      const b = boxOf(start, at(pointer.x, pointer.y));
      const r = host.getBoundingClientRect();
      const tiles = [...host.querySelectorAll<HTMLElement>('[data-lib-key]')].map((el) => {
        const t = el.getBoundingClientRect();
        return { key: el.dataset.libKey!, box: { left: t.left - r.left, top: t.top - r.top, right: t.right - r.left, bottom: t.bottom - r.top } };
      });
      setBox(b);
      setSel({ on: true, keys: new Set([...base, ...touched(b, tiles)]), anchor: before.anchor });
    };
    const tick = () => {
      const r = sc.getBoundingClientRect();
      const dy = edgeScroll(pointer.y, r.top, r.bottom);
      if (dy) { sc.scrollTop += dy; update(); }
      frame = requestAnimationFrame(tick);
    };
    const move = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      if (!started) {
        if (Math.hypot(pointer.x - e.clientX, pointer.y - e.clientY) < MARQUEE_START) return;
        started = true;
        frame = requestAnimationFrame(tick);
      }
      update();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      setBox(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', key, true);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !started) return;
      ev.preventDefault();
      ev.stopPropagation();
      setSel(before);
      stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', key, true);
  };
  return { box, onPointerDown };
}

/** the page's name in the header, after the bot's avatar on a bot's place */
function PlaceHeading({ place, name }: { place: Place; name: string }) {
  const bot = useStore((s) => (place.kind === 'bot' ? s.bots.find((b) => b.id === place.botId) : undefined));
  if (!bot) return <>{name}</>;
  return <span className="inline-flex max-w-full items-center gap-2 align-middle"><BotAvatar bot={bot} size={18} still /><span className="truncate">{name}</span></span>;
}

/** Who shared it and when, behind one button in the header (filled once either narrows the page). */
function FilterMenu({ from, when, onFrom, onWhen }: { from: Who; when: LibraryWhen; onFrom: (v: Who) => void; onWhen: (v: LibraryWhen) => void }) {
  const t = useT();
  const whoLabel = (v: Who) => t(v === 'all' ? 'library.who.all' : v === 'you' ? 'library.who.you' : 'library.who.bots');
  const items: MenuItem[] = [
    { label: t('library.filter.who'), hint: <span className="text-ui text-muted">{whoLabel(from)}</span>, onSelect: () => undefined, items: WHO.map((v) => ({ label: whoLabel(v), checked: v === from, onSelect: () => onFrom(v) })) },
    { label: t('library.filter.when'), hint: <span className="text-ui text-muted">{t(`library.when.${when}`)}</span>, onSelect: () => undefined, items: WHEN.map((v) => ({ label: t(`library.when.${v}`), checked: v === when, onSelect: () => onWhen(v) })) },
  ];
  const on = from !== 'all' || when !== 'all';
  return (
    <Menu
      align="end"
      items={items}
      label={t('library.filters')}
      trigger={(p) => (
        <Tooltip label={t('library.filters')}>
          <button {...p} type="button" aria-label={t('library.filters')} className={cn(HEADER_BUTTON, on && HEADER_ON)}>
            <Icon icon={SlidersHorizontal} size={16} />
          </button>
        </Tooltip>
      )}
    />
  );
}

/** Mosaic, grid or list: three rounded-square buttons at the header's end, the chosen one filled. */
function ViewSwitch({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t('library.viewLabel')} className="no-drag flex items-center gap-0.5">
      {VIEWS.map((v) => {
        const on = v.view === view;
        const label = t(`library.view.${v.view}`);
        return (
          <Tooltip key={v.view} label={label}>
            <button type="button" role="radio" aria-checked={on} aria-label={label} onClick={() => onChange(v.view)} className={cn(HEADER_BUTTON, on && HEADER_ON)}>
              <Icon icon={v.icon} size={16} />
            </button>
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
        className={cn(SEGMENT, 'h-6 shrink-0 px-2.5 text-copy', on ? 'font-medium text-fg' : 'font-normal text-muted hover:bg-surface-2 hover:text-fg')}
      >
        {on ? <SegmentChip raised={false} /> : null}
        <span className="relative">{t(`library.type.${k}`)}</span>
        <span className={cn('relative tabular-nums', on ? 'text-fg-2' : 'text-muted/80')}>{n}</span>
      </button>
    );
  };
  return (
    <div role="tablist" aria-label={t('library.types')} className={cn(AREA, 'flex min-h-8 shrink-0 flex-wrap items-center gap-1 pt-[11px] pb-2 max-[720px]:flex-nowrap max-[720px]:overflow-x-auto')}>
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
          {Array.from({ length: 5 }, (_, i) => <div key={i} className={cn('h-12 rounded-[8px]', grey)} />)}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2.5">
          {Array.from({ length: 12 }, (_, i) => <div key={i} className={cn('aspect-[4/3] rounded-[12px]', grey)} />)}
        </div>
      )}
    </div>
  );
}
