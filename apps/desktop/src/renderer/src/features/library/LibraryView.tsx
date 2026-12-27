// The Library: every picture, clip and file shared in the chats on the computer, by you or by a bot (`files.library`),
// newest first. A side panel (LibrarySide.tsx) holds the search and the places: every file, the recent ones, those in
// no folder, each bot's and its folders (useFolders.ts). The page shows the place's folders as tiles (FolderTiles.tsx)
// and its files in three views (LibraryItems.tsx), under type chips with a count on each; who shared it and when narrow
// it from the header's filter menu, and more come as the page scrolls. Select (or Mod, Shift or a drag across empty
// space) picks files the computer keeps; a bar at the bottom downloads, moves or deletes them.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { ANY_BOT, type Bot, type LibraryItem, type LibraryType, type MethodParams } from '@appubot/protocol';
import { AlertTriangle, FolderPlus, LayoutGrid, LayoutList, LayoutMasonry, RefreshCw, Search, SlidersHorizontal } from '../../components/ui/icons';
import { Button, Dialog, EmptyState, FilterChip, Icon, Menu, Spinner, Tooltip, cn, isDialogOpen, type MenuItem } from '../../components/ui';
import { MotionConfig } from 'motion/react';
import { PageFrame } from '../../components/layout/PageHeader';
import { useStartRead } from '../../components/layout/StartScreen';
import { GatewayError, activeComputer, errorMessage, rpc } from '../../lib/gateway';
import { getState, pushToast, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { useNow } from '../../lib/hooks';
import { remember, useRemembered } from '../../lib/remembered';
import { tn, useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { IS_WEB } from '../../lib/platform';
import { TAB_ROW } from '../../lib/tabRow';
import { ComputerPicker } from '../cloud/ComputerPicker';
import { filesDeleted } from '../../lib/deletedFiles';
import { saveRemoteFile, useRemoteComputer } from '../cloud/remoteFiles';
import { sinceOf, type LibraryWhen } from './library';
import { Grid, List, Mosaic, PickerContext, WorkflowPlace, canAct, itemName, itemType, useMoveItems, type LibraryView as View, type Picker } from './LibraryItems';
import { FoldersContext, useFolders, type FolderOps } from './useFolders';
import { FolderTiles } from './FolderTiles';
import { LibraryStart } from './LibraryStart';
import { canNest, subtreeOf, tilesFor } from './folders';
import { SelectionBar, type BarFace } from './SelectionBar';
import { MARQUEE_START, NO_SELECTION, boxOf, edgeScroll, keepShown, pick, toggleAll, touched, type Box, type Selection } from './selection';
import { HEADER_BUTTON, HEADER_ON, HEADER_TEXT, LIB_ROOT } from './headerButton';
import { FilePage } from './FilePage';
import { closeFileViewer, useFileViewer } from '../files/FileViewer';
import { BotPicker, LibrarySide, placeKey, useSideState, type Place, type Places } from './LibrarySide';
import { DragContext, useDrag } from './useDrag';
import { botOfFiles } from './drag';
import './library.css';
import { placeBotGone, sideBots } from './places';
import { useEscapeClosesPage } from '../../components/layout/pageEscape';
import { useBotNames } from './botNames';

/** items asked for at once */
const PAGE = 60;
/** typing settles this long before the computer is asked */
const DEBOUNCE_MS = 150;
/** the next page is asked for this far before the end comes into view */
const AHEAD_PX = 800;
/** while the computer still reads its chats, the page asks again this often */
const INDEXING_MS = 1500;
/** under this width the page has no room for its places beside its files */
const SLIM_PX = 720;
/** the files' area: 11px from the top, 16px from the sides */
const AREA = 'px-4';

type Who = 'all' | 'you' | 'bot';
type Type = 'all' | LibraryType;
interface Filters { place: Place; query: string; from: Who; when: LibraryWhen; type: Type }
const NONE: Filters = { place: { kind: 'all' }, query: '', from: 'all', when: 'all', type: 'all' };
/** the filters and the view, kept while the app runs (leaving the page and coming back finds them as they were) */
let kept: Filters = NONE;
let keptView: View = 'mosaic';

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

/** the newest files with no filter on, as last read, kept per cloud computer (this Mac's own answers at once): the page opens on them and reads them again behind */
const FIRST_KEY = 'library:first';
interface First { items: LibraryItem[]; counts: Counts | null; cursor?: string }
const isPlain = (f: Filters): boolean => f.place.kind === 'all' && !f.query.trim() && f.from === 'all' && f.when === 'all' && f.type === 'all';
const firstKept = (f: Filters): First | null => { const v = isPlain(f) ? getState().remembered[FIRST_KEY]?.value as Partial<First> | undefined : undefined; return v && Array.isArray(v.items) ? { items: v.items, counts: v.counts ?? null, cursor: v.cursor } : null; };

function paramsOf(f: Filters): MethodParams<'files.library'> {
  const since = Math.max(sinceOf(f.when) ?? 0, f.place.kind === 'recent' ? sinceOf('week') ?? 0 : 0) || undefined;
  const query = f.query.trim();
  return {
    limit: PAGE,
    ...(f.from !== 'all' ? { from: f.from } : {}),
    ...(f.place.kind === 'bot' || f.place.kind === 'folder' ? { botId: f.place.botId } : {}),
    ...(f.place.kind === 'folder' ? { folderId: f.place.folderId } : {}),
    ...(f.place.kind === 'unsorted' ? { unsorted: true } : {}),
    ...(f.place.kind === 'recent' ? { held: true } : {}),
    ...(f.place.kind === 'workflow' ? { workflowId: f.place.workflowId } : {}),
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
  const go = (place: Place) => { folders.settle(); setSel(NO_SELECTION); setBar({ face: 'normal' }); set({ place, query: '', type: 'all' }); };
  const [view, setViewState] = useState<View>(keptView);
  const setView = (v: View) => { keptView = v; setViewState(v); };
  const viewing = useFileViewer((s) => !!s.file && !!s.page);
  // leaving the page closes the file, unless a tab keeps it (chatTabState.ts)
  useEffect(() => () => { if (!TAB_ROW && useFileViewer.getState().page) closeFileViewer(); }, []);
  /** where the files were scrolled to, for coming back from a file */
  const top = useRef(0);
  const bots = useStore((s) => s.bots);
  const names = useBotNames();
  const connected = useStore((s) => s.conn === 'connected');
  const now = useNow(60_000);
  const [first] = useState(() => firstKept(f));
  const [items, setItems] = useState<LibraryItem[] | null>(first?.items ?? null);
  /** each type's count for the other filters (a computer from before them sends none: no chips) */
  const [counts, setCounts] = useState<Counts | null>(first?.counts ?? null);
  const [failed, setFailed] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | undefined>(first?.cursor);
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
  const placeBot = f.place.kind === 'bot' || f.place.kind === 'folder' ? bots.find((b) => b.id === (f.place as { botId: string }).botId) : undefined;
  // the bot open here was deleted (or isn't on this computer): back to All
  const hydrated = useStore((s) => s.hydrated);
  const gone = hydrated && placeBotGone(f.place, bots);
  useEffect(() => { if (gone) go({ kind: 'all' }); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  // the places' counts, kept per computer so the side panel shows at once (asked again as the page opens)
  const places = useRemembered<Places>('library:places', () => rpc('files.libraryPlaces', { recentSince: sinceOf('week') ?? 0 }).catch(() => undefined));
  /** folders tiles show for: no filter but the search */
  const fRef = useRef(f);
  fRef.current = f;
  const folders: FolderOps = useFolders({
    connected,
    onMoved: (to) => {
      const p = fRef.current.place;
      const inside = p.kind === 'folder' ? subtreeOf(folders.list ?? [], p.folderId) : null;
      setItems((prev) => prev?.flatMap((i) => {
        if (!to.has(i.key)) return [i];
        const folderId = to.get(i.key) ?? undefined;
        const next = { ...i, folderId };
        if (!folderId) delete next.folderId;
        if (inside && !(folderId && inside.has(folderId))) return [];
        if (p.kind === 'unsorted' && folderId) return [];
        return [next];
      }) ?? prev);
    },
    onGone: (ids, botId) => {
      const p = fRef.current.place;
      if (p.kind === 'folder' && ids.has(p.folderId)) go({ kind: 'bot', botId });
      setItems((prev) => prev?.map((i) => (i.folderId && ids.has(i.folderId) ? { ...i, folderId: undefined } : i)) ?? prev);
    },
    onChanged: () => {
      void places.reload();
      const p = fRef.current.place;
      if (p.kind === 'folder' || p.kind === 'unsorted') void ask(gen.current, fRef.current);
    },
  });
  const placeFolder = f.place.kind === 'folder' ? folders.byId.get(f.place.folderId) : undefined;
  const placeWorkflow = f.place.kind === 'workflow' ? places.data?.workflows?.find((w) => w.workflowId === (f.place as { workflowId: string }).workflowId) : undefined;
  // a workflow with no outputs left (or a computer that lists none) has no place: back to every file
  useEffect(() => { if (f.place.kind === 'workflow' && places.data && !placeWorkflow) go({ kind: 'all' }); }, [place, places.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const tileNaming = folders.naming?.where === 'tile' ? folders.naming.id : undefined;
  const tiles = failed === null && folders.list ? tilesFor(folders.list, f.place, query, tileNaming) : [];
  /** the files wait for the folders too, so the folder tiles and the type chips never land above them and push them down */
  const reading = items === null || (failed === null && folders.list === null);
  useStartRead('library', !reading);

  const ask = (g: number, filters: Filters, after?: string, from = activeComputer()) => rpc('files.library', { ...paramsOf(filters), ...(after ? { cursor: after } : {}) }).then(
    (r) => {
      if (!after && isPlain(filters) && from !== 'local') remember(FIRST_KEY, { items: r.items, counts: r.counts ?? null, cursor: r.cursor } satisfies First, from);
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
      // a computer from before the Library doesn't know it: say to update it
      if (!after) { setItems([]); setFailed(e instanceof GatewayError && e.code === 'unknown_method' ? t('library.tooOld') : errorMessage(e)); return; }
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
  const moves = useMoveItems(picked, folders);
  const picker = useMemo<Picker>(() => ({
    on: sel.on,
    has: (k) => sel.keys.has(k),
    pick: (i, shift) => { if (!busy) setSel((s) => pick(s, i.key, order, shift)); },
    remove: (i) => setOne(i),
  }), [sel, order, busy]);
  const endSelect = () => { setSel(NO_SELECTION); setBar({ face: 'normal' }); };
  /** the bar's Move: picked files go, and select mode ends */
  const move = moves?.map((m) => ({ ...m, onSelect: () => { m.onSelect(); endSelect(); }, ...(m.items ? { items: m.items.map((x) => ({ ...x, onSelect: () => { x.onSelect(); endSelect(); } })) } : {}) })) ?? null;

  /** files gone from the computer: off the page and out of the type and place counts */
  const forget = (keys: Set<string>) => {
    const gone = (items ?? []).filter((i) => keys.has(i.key));
    const first = firstKept(NONE);
    if (first) remember(FIRST_KEY, { ...first, items: first.items.filter((i) => !keys.has(i.key)) });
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
    setBar({ face: 'working', label: t('library.saving', { done: 1, total: files.length }), done: 0, total: files.length });
    for (const file of files) {
      try {
        last = remote ? await saveRemoteFile(file) : (await rpc('files.saveToDownloads', { id: file.id })).path;
      } catch {
        failedN++;
      }
      done++;
      setBar({ face: 'working', label: t('library.saving', { done: Math.min(done + 1, files.length), total: files.length }), done, total: files.length });
    }
    setBar({ face: 'normal' });
    if (last) void native().showInFolder(last);
    if (failedN) pushToast({ level: 'error', title: tn('library.saveFailed', failedN) });
    else pushDone({ level: 'success', title: tn('library.saved', files.length) });
  };

  const remove = async () => {
    const all = picked;
    const gone = new Set<string>();
    let done = 0;
    setBar({ face: 'working', label: t('library.deleting', { done: 1, total: all.length }), done: 0, total: all.length });
    for (const i of all) {
      try {
        const r = await rpc('files.delete', { ids: [i.file!.id] });
        filesDeleted(r.deleted);
        if (r.deleted.length) gone.add(i.key);
      } catch { /* counted below */ }
      done++;
      setBar({ face: 'working', label: t('library.deleting', { done: Math.min(done + 1, all.length), total: all.length }), done, total: all.length });
    }
    forget(gone);
    const failedN = all.length - gone.size;
    if (failedN) {
      setSel((s) => ({ ...s, keys: new Set([...s.keys].filter((k) => !gone.has(k))) }));
      setBar({ face: 'normal' });
      pushToast({ level: 'error', title: tn('library.deleteFailed', failedN) });
    } else {
      endSelect();
      pushDone({ level: 'success', title: tn('library.deleted', all.length) });
    }
  };

  // Esc: out of the delete question first, then out of select mode, then off the page
  useEscapeClosesPage(!sel.on && bar.face === 'normal' && !busy && !viewing);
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
  const marquee = useMarquee(scroller, content, sel, setSel, !busy && !!items?.length && !folders.naming);
  const placeName = f.place.kind === 'all' ? t('library.place.all') : f.place.kind === 'recent' ? t('library.place.recent') : f.place.kind === 'unsorted' ? t('library.place.unsorted')
    : f.place.kind === 'folder' ? placeFolder?.name ?? '' : f.place.kind === 'workflow' ? placeWorkflow?.name || t('library.workflow.untitled') : (placeBot && names.get(placeBot.id)) || t('library.place.all');
  /** where a new folder from the header goes: in the open bot or folder (null when it can't nest there) */
  const newHere = f.place.kind === 'bot' ? { botId: f.place.botId, parentId: null } : f.place.kind === 'folder' ? { botId: f.place.botId, parentId: f.place.folderId } : null;
  const pickable = sideBots(bots, places.data?.bots ?? [], new Set()).ordered;
  const canAdd = !!folders.list && canNest(folders.list, folders.byId, newHere?.parentId ?? null);

  const [side, setSide] = useSideState();
  /** rows to open in the side panel (a folder just moved into, or one a drag rests on) */
  const reveal = (keys: string[]) => { if (keys.some((k) => side.closed.includes(k))) setSide({ closed: side.closed.filter((k) => !keys.includes(k)) }); };
  /** a drag has opened a place by resting on it: the page itself then takes the drop */
  const [sprung, setSprung] = useState(false);
  const drag = useDrag({
    folders: folders.list,
    on: !busy && !folders.naming,
    filesOf: (i) => {
      if (!canAct(i) || !bots.some((b) => b.id === i.botId)) return null;
      return sel.keys.has(i.key) ? (items ?? []).filter((x) => sel.keys.has(x.key) && canAct(x)) : [i];
    },
    onDragging: (d) => { if (!d) setSprung(false); },
    onSpring: (to) => {
      const [kind, a, b] = to.split(':');
      if (kind === 'open') reveal([to.slice(5)]);
      else if (kind === 'bot' && a) { go({ kind: 'bot', botId: a }); setSprung(true); }
      else if (kind === 'folder' && a && b) { go({ kind: 'folder', botId: a, folderId: b }); setSprung(true); }
    },
    onDrop: (d, spot, l) => {
      if (d.kind === 'folder') {
        folders.relocate(d.folder.id, l.into, l.before);
        if (l.into) reveal([`bot:${d.folder.botId}`, `folder:${l.into}`]);
        return;
      }
      if (spot.kind === 'ghost') folders.create(spot.botId, spot.parentId, 'tile', d.files);
      else if (spot.kind === 'unsorted') folders.move(d.files.filter((x) => x.folderId), null);
      else folders.move(d.files, l.into);
      if (d.files.some((x) => sel.keys.has(x.key))) endSelect();
    },
  });
  const dragging = drag.ops.dragging;
  const dragBot = dragging?.kind === 'files' ? botOfFiles(dragging.files) : null;
  /** while files of one bot (or a workflow's outputs) are dragged: the tile that makes a folder with them, where this place can hold one */
  const ghostBot = !dragBot || f.place.kind === 'recent' || f.place.kind === 'unsorted' || f.place.kind === 'workflow' ? null
    : f.place.kind === 'all' ? (dragBot === ANY_BOT ? null : dragBot) : dragBot === ANY_BOT || f.place.botId === dragBot ? f.place.botId : null;
  const ghost = ghostBot && folders.list ? { botId: ghostBot, parentId: f.place.kind === 'folder' ? f.place.folderId : null } : null;
  /** the page as a place to drop on, once a drag has opened it */
  const pageDrop = sprung && dragging ? (f.place.kind === 'folder' ? { kind: 'folder', folderId: f.place.folderId } : f.place.kind === 'bot' ? { kind: 'bot', botId: f.place.botId } : null) : null;

  /** no files at all: the page's start instead of its list */
  const start = !reading && failed === null && !items?.length && !tiles.length && !filtered && f.place.kind === 'all';
  let body: ReactNode;
  if (reading) body = <Loading view={view} />;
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
  } else if (!items.length && tiles.length) {
    // the folder tiles say what is here: no empty or no-match line under them
    body = null;
  } else if (!items.length) {
    body = filtered ? (
      <EmptyState
        icon={Search}
        title={t('library.none')}
        className="py-28"
        action={<Button size="sm" variant="secondary" onClick={() => set({ query: '', from: 'all', when: 'all', type: 'all' })}>{t('library.clear')}</Button>}
      />
    ) : start ? null : <EmptyState title={<span className="text-copy font-medium text-fg-2">{t('library.here.none')}</span>} className="py-28" />;
  } else body = view === 'mosaic' ? <Mosaic items={items} /> : view === 'grid' ? <Grid items={items} /> : <List items={items} now={now} />;

  // on the web the page has one row: the chips and the actions over the files, level with the search beside them
  const narrow = useStore((st) => st.narrow);
  const oneRow = IS_WEB && !narrow;
  // beside the bots' list the page can be narrow in a wide window too
  const files = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(false);
  useLayoutEffect(() => {
    const page = files.current?.parentElement;
    if (!page || !TAB_ROW) return undefined;
    const fit = () => { if (page.offsetWidth) setSmall(page.offsetWidth < SLIM_PX); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(page);
    return () => ro.disconnect();
  }, []);
  const slim = narrow || small;
  const chips = counts && total > 0 && failed === null && !reading
    ? <div className="contents" inert={busy}><TypeChips counts={counts} total={total} type={f.type} onPick={(type) => { setSel(NO_SELECTION); set({ type }); }} /></div> : null;
  const actions = sel.on ? (
    <div inert={busy} className="flex items-center gap-1">
      <button type="button" disabled={busy || !order.length} onClick={() => setSel((s) => toggleAll(s, order))} className={HEADER_TEXT}>{order.length > 0 && order.every((k) => sel.keys.has(k)) ? t('library.deselectAll') : t('library.selectAll')}</button>
      <button type="button" disabled={busy} onClick={endSelect} className={cn(HEADER_TEXT, 'text-fg')}>{t('library.done')}</button>
    </div>
  ) : (
    <>
      {canAdd && f.place.kind !== 'workflow' ? <NewFolder here={newHere} bots={pickable} onCreate={(botId, parentId) => {
        if (!newHere) go({ kind: 'bot', botId });
        folders.create(botId, parentId, 'tile');
      }} /> : null}
      <FilterMenu from={f.from} when={f.when} onFrom={(from) => set({ from })} onWhen={(when) => set({ when })} />
      <ViewSwitch view={view} onChange={setView} />
      {order.length || reading ? <button type="button" disabled={reading} onClick={() => setSel({ ...NO_SELECTION, on: true })} className={HEADER_TEXT}>{t('library.select')}</button> : null}
    </>
  );

  return (
    <MotionConfig reducedMotion="user">
    <FoldersContext.Provider value={folders}>
    <DragContext.Provider value={drag.ops}>
      {viewing ? <FilePage /> : null}
      <div className={cn('contents', viewing && 'hidden')} data-lib-slim={slim || undefined} inert={viewing}>
        <PageFrame
          bare
          className={LIB_ROOT}
          computer={!oneRow}
          // no place name over the files (the places list beside them says where you are); screen readers still hear it
          titleHidden
          title={placeName}
          actions={oneRow ? undefined : actions}
          panelClassName="lib-body flex-row"
        >
          <div className="contents" inert={busy}>
            <LibrarySide
              place={f.place}
              here={placeName}
              slim={slim}
              onPlace={go}
              places={places.data}
              query={f.query}
              onQuery={(q) => set({ query: q })}
              searchLabel={f.place.kind === 'folder' && placeFolder ? t('library.searchIn', { name: placeFolder.name }) : f.place.kind === 'bot' && placeBot ? t('library.searchIn', { name: names.get(placeBot.id) ?? placeBot.name }) : t('library.search')}
            />
          </div>
          <div ref={files} className="lib-files relative flex min-w-0 flex-1 flex-col">
            {oneRow ? <div className="lib-top">{chips}<div className="page-bare-actions"><ComputerPicker variant="page" />{actions}</div></div> : null}
            <div
              ref={scroller}
              data-drag-scroll
              onScroll={(e) => { if (!viewing) top.current = e.currentTarget.scrollTop; }}
              onPointerDown={marquee.onPointerDown}
              className={cn('min-h-0 flex-1 overflow-y-auto', sel.keys.size || busy ? 'pb-24' : 'pb-6', marquee.box && 'select-none')}
              aria-busy={items === null || more || undefined}
            >
              <div ref={content} data-image-gallery data-drop={pageDrop ? JSON.stringify(pageDrop) : undefined} data-drop-name={pageDrop ? placeName : undefined} className={cn('relative min-h-full', oneRow ? 'pt-1' : 'pt-[11px]', AREA)}>
                {(tiles.length || ghost) && !reading ? <FolderTiles folders={tiles} owners={f.place.kind === 'all'} ghost={ghost} onOpen={(x, then) => { go({ kind: 'folder', botId: x.botId, folderId: x.id }); then?.(); }} /> : null}
                {oneRow ? null : chips}
                <PickerContext.Provider value={picker}><WorkflowPlace.Provider value={f.place.kind === 'workflow' ? f.place.workflowId : null}>{body}</WorkflowPlace.Provider></PickerContext.Provider>
                {marquee.box ? <div aria-hidden className="pointer-events-none absolute z-10 rounded-[6px] border border-accent bg-accent-soft" style={{ left: marquee.box.left, top: marquee.box.top, width: marquee.box.right - marquee.box.left, height: marquee.box.bottom - marquee.box.top }} /> : null}
                <div ref={end} aria-hidden className="h-px" />
                {more ? <div className="flex justify-center py-6 text-muted"><Spinner size={16} /></div> : null}
              </div>
            </div>
            {start ? <LibraryStart /> : null}
            {sel.keys.size || busy ? (
              <SelectionBar
                count={busy ? picked.length : sel.keys.size}
                face={bar}
                canDownload={picked.length > 0}
                canDelete={picked.length > 0}
                move={move}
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
      {drag.chip}
    </DragContext.Provider>
    </FoldersContext.Provider>
    </MotionConfig>
  );
}

/** a header button that is a word: Select, Select all, Done */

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
      filesDeleted(r.deleted);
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
      const hit = touched(b, tiles);
      // a box that touches nothing, from nothing picked, doesn't start select mode
      setSel(!before.on && !base.size && !hit.length ? before : { on: true, keys: new Set([...base, ...hit]), anchor: before.anchor });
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
      // the click that ends a box opens nothing
      if (started) {
        const swallow = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault(); };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      }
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

/** New folder in the header: in the open bot or folder, else for a bot picked from a menu */
function NewFolder({ here, bots, onCreate }: { here: { botId: string; parentId: string | null } | null; bots: Bot[]; onCreate: (botId: string, parentId: string | null) => void }) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!here && !bots.length) return null;
  return (
    <>
      <Tooltip label={t('library.folder.new')}>
        <button
          ref={anchor}
          type="button"
          aria-label={t('library.folder.new')}
          aria-expanded={here ? undefined : open}
          aria-haspopup={here ? undefined : 'dialog'}
          onClick={() => (here ? onCreate(here.botId, here.parentId) : setOpen((o) => !o))}
          className={HEADER_BUTTON}
        >
          <Icon icon={FolderPlus} size={16} />
        </button>
      </Tooltip>
      {here ? null : <BotPicker open={open} onClose={() => setOpen(false)} anchor={anchor} align="end" label={t('library.folder.new')} bots={bots} onPick={(id) => onCreate(id, null)} />}
    </>
  );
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
  const chip = (k: Type, n: number) => <FilterChip key={k} role="tab" aria-selected={k === type} on={k === type} label={t(`library.type.${k}`)} count={n} onClick={() => onPick(k)} />;
  return (
    <div role="tablist" aria-label={t('library.types')} className="lib-types flex min-h-8 shrink-0 flex-wrap items-center gap-2 pb-3 max-[720px]:flex-nowrap max-[720px]:overflow-x-auto max-[720px]:[scrollbar-width:none]">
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
          {Array.from({ length: 12 }, (_, i) => <div key={i} className={cn('aspect-[4/3] rounded-[var(--page-r-card)]', grey)} />)}
        </div>
      )}
    </div>
  );
}
