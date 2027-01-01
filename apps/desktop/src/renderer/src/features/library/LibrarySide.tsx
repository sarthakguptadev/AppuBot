// The Library's side panel: a search, then the places (every file, the recent ones, those in no folder, each bot's
// with its folders under it, each workflow with outputs), favourite bots and folders on top once there are any. Each row shows how many files it
// holds; under the pointer a bot's row stars it or makes a folder in it, a folder's row has its ⋯ and a new folder
// inside. A folder's name is typed in place. With more than six bots, the rest are a search away (All bots). What is
// open or closed and the favourites are kept per computer.
import { useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { ANY_BOT, LIBRARY_FOLDER_NAME_MAX, type Bot } from '@appubot/protocol';
import { ChevronDown, ChevronRight, Clock, Folder, FolderOpen, FolderPlus, Inbox, MoreHorizontal, Pencil, Plus, Search, Star, Trash2, Users, Waypoints } from '../../components/ui/icons';
import { BotAvatar, Icon, Input, MENU_ITEM, Menu, Popover, ROW_HOVER, ROW_PRESS, cn, type MenuItems } from '../../components/ui';
import { remember } from '../../lib/remembered';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { SIDE_BOTS, sideBots, sideWorkflows, type BotFiles, type WorkflowFiles } from './places';
import { canNest, childrenOf, pathOf, subtreeOf, type FolderInfo } from './folders';
import { botOfFiles, type DropSpot } from './drag';
import { useDragOps } from './useDrag';
import { useFolderOps } from './useFolders';
import { useBotNames } from './botNames';

export type Place = { kind: 'all' } | { kind: 'recent' } | { kind: 'unsorted' } | { kind: 'bot'; botId: string } | { kind: 'folder'; botId: string; folderId: string } | { kind: 'workflow'; workflowId: string };
export const placeKey = (p: Place): string => (p.kind === 'bot' ? `bot:${p.botId}` : p.kind === 'folder' ? `folder:${p.folderId}` : p.kind === 'workflow' ? `workflow:${p.workflowId}` : p.kind);
export interface Places { total: number; recent: number; bots: BotFiles[]; unsorted?: number; workflows?: WorkflowFiles[] }

/** open or closed sections and the favourite bots, per computer (at most this many of each) */
const SIDE_KEY = 'library:side';
const SIDE_MAX = 500;
interface SideState { closed: string[]; favs: string[] }

export function useSideState(): [SideState, (p: Partial<SideState>) => void] {
  const kept = useStore((s) => s.remembered[SIDE_KEY]?.value as Partial<SideState> | undefined);
  const state: SideState = { closed: kept?.closed ?? [], favs: kept?.favs ?? [] };
  const set = (p: Partial<SideState>) => {
    const next = { ...state, ...p };
    remember(SIDE_KEY, { closed: next.closed.slice(-SIDE_MAX), favs: next.favs.slice(-SIDE_MAX) });
  };
  return [state, set];
}

/** a row: 30px, 8px corners, the light fill under the pointer, the current one filled */
const ROW = 'squircle flex h-control w-full min-w-0 items-center gap-2 rounded-[8px] ps-2 pe-2.5 text-start text-copy outline-none';
const ROW_IDLE = 'text-fg-2 hover:bg-[var(--page-hover)] hover:text-fg';
const ROW_ON = 'bg-[var(--page-tool-on)] font-medium text-fg';
/** the side's search: a 30px rounded rectangle on a light wash, its edge darker while typing */
/** a row a drag is over: the accent's light fill with its edge; a line above or below it to go before or after it */
const DROP_ROW = 'data-[drop-on=into]:bg-accent-soft data-[drop-on=into]:shadow-[inset_0_0_0_1px_var(--color-accent-strong)] data-[drop-on=before]:before:absolute data-[drop-on=before]:before:inset-x-1 data-[drop-on=before]:before:-top-px data-[drop-on=before]:before:h-0.5 data-[drop-on=before]:before:rounded-full data-[drop-on=before]:before:bg-accent data-[drop-on=after]:after:absolute data-[drop-on=after]:after:inset-x-1 data-[drop-on=after]:after:-bottom-px data-[drop-on=after]:after:h-0.5 data-[drop-on=after]:after:rounded-full data-[drop-on=after]:after:bg-accent';
/** a folder's level in the tree: 18px further in each */
const INDENT = 18;
/** a row's small round button (star, plus, ⋯) */
const ROW_BUTTON = 'grid size-6 place-items-center rounded-[6px] outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] aria-expanded:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] aria-expanded:text-fg';
const SEARCH = 'squircle no-drag flex h-control items-center gap-2 rounded-[8px] bg-[var(--page-card)] px-2.5 text-muted shadow-[0_0_0_var(--ab-hair)_var(--page-bar-ring)]';

export function LibrarySide({ place, slim, here, onPlace, places, query, onQuery, searchLabel }: {
  place: Place;
  /** the place's name */
  here: string;
  onPlace: (p: Place) => void;
  places: Places | null;
  query: string;
  onQuery: (q: string) => void;
  searchLabel: string;
  /** no room for the places beside the files (LibraryView) */
  slim: boolean;
}) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const names = useBotNames();
  const [side, setSide] = useSideState();
  const ops = useFolderOps();
  const folders = ops?.list ?? [];
  /** bots picked from All bots this visit: listed from then on */
  const [picked, setPicked] = useState<string[]>([]);
  const nav = useRef<HTMLElement>(null);
  const counts = useMemo(() => new Map((places?.bots ?? []).map((b) => [b.botId, b.count])), [places]);
  const open = place.kind === 'bot' || place.kind === 'folder' ? place.botId : '';
  // a name field opening in the panel: its bot is listed, and the rows above it open
  const naming = ops?.naming?.where === 'side' ? ops.naming : null;
  const namingBot = naming ? ops?.byId.get(naming.id)?.botId ?? '' : '';
  const { ordered, shown } = sideBots(bots, places?.bots ?? [], new Set([open, namingBot, ...picked]));
  const favs = side.favs.flatMap((id): { bot?: Bot; folder?: FolderInfo }[] => {
    if (id.startsWith('folder:')) { const f = ops?.byId.get(id.slice(7)); return f ? [{ folder: f }] : []; }
    const b = bots.find((x) => x.id === id);
    return b ? [{ bot: b }] : [];
  });
  const closed = new Set(side.closed);
  const toggle = (key: string) => setSide({ closed: closed.has(key) ? side.closed.filter((k) => k !== key) : [...side.closed, key] });
  /** rows to open so a place shows: its section, its bot and the folders it is in */
  const reveal = (keys: string[]) => { if (keys.some((k) => closed.has(k))) setSide({ closed: side.closed.filter((k) => !keys.includes(k)) }); };
  useEffect(() => {
    if (place.kind === 'folder') reveal(['bots', `bot:${place.botId}`, ...pathOf(ops?.byId ?? new Map(), place.folderId).map((f) => `folder:${f.id}`)]);
    else if (place.kind === 'bot') reveal(['bots', `bot:${place.botId}`]);
    else if (place.kind === 'workflow') reveal(['workflows']);
  }, [placeKey(place)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const f = naming ? ops?.byId.get(naming.id) : undefined;
    if (f) reveal(['bots', `bot:${f.botId}`, ...pathOf(ops!.byId, f.id).slice(0, -1).map((x) => `folder:${x.id}`)]);
  }, [naming?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const drag = useDragOps();
  const dragging = drag?.dragging ?? null;
  const dragBot = dragging ? (dragging.kind === 'folder' ? dragging.folder.botId : botOfFiles(dragging.files)) : null;
  const dragBranch = dragging?.kind === 'folder' ? subtreeOf(folders, dragging.folder.id) : null;
  /** while dragging, rows it can't go to fade */
  const faded = (botId: string | null) => !!dragging && (botId === null || (dragBot !== ANY_BOT && botId !== dragBot));
  const fav = (id: string) => setSide({ favs: side.favs.includes(id) ? side.favs.filter((k) => k !== id) : [...side.favs, id] });
  const current = placeKey(place);
  // with little room the files have the full width: the places open over them from the one it is in, and close on a pick
  const [listing, setListing] = useState(false);
  useEffect(() => setListing(false), [current, slim]);
  const mayAdd = ops ? canNest(folders, ops.byId, null) : false;
  const workflows = useMemo(() => sideWorkflows(places?.workflows ?? []), [places]);

  // ↑ ↓ move between the rows; → opens a closed section, ← closes an open one
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(nav.current?.querySelectorAll<HTMLElement>('[data-side-row]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  const star = (key: string, name: string) => (
    <button
      type="button"
      aria-pressed={side.favs.includes(key)}
      aria-label={t(side.favs.includes(key) ? 'library.unfavourite' : 'library.favourite', { name })}
      onClick={() => fav(key)}
      className={cn(ROW_BUTTON, side.favs.includes(key) ? 'text-fg' : 'text-muted hover:text-fg')}
    >
      <Star size={14} fill={side.favs.includes(key) ? 'currentColor' : 'none'} />
    </button>
  );
  const plus = (botId: string, parentId: string | null, name: string) => (
    <button type="button" aria-label={t('library.folder.newIn', { name })} onClick={() => void ops?.create(botId, parentId, 'side')} className={cn(ROW_BUTTON, 'text-muted hover:text-fg')}>
      <Plus size={14} />
    </button>
  );

  /** a favourite folder's bot, at the end of its row */
  const owner = (botId: string) => {
    const b = bots.find((x) => x.id === botId);
    return b ? <BotAvatar bot={b} size={18} still /> : undefined;
  };

  /** a folder's row and, while it is open, its folders under it */
  const folderRows = (f: FolderInfo, depth: number, inFavs = false): ReactNode => {
    const key = `folder:${f.id}`;
    const kids = inFavs ? [] : childrenOf(folders, f.botId, f.id);
    const shut = closed.has(key);
    const on = current === key;
    const name = naming?.id === f.id && !inFavs ? naming : null;
    const nest = !!ops && canNest(folders, ops.byId, f.id);
    const menu: MenuItems = [
      { label: t(side.favs.includes(key) ? 'library.favourites.remove' : 'library.favourites.add'), icon: Star, onSelect: () => fav(key) },
      { label: t('common.rename'), icon: Pencil, onSelect: () => ops?.rename(f.id, 'side') },
      'separator',
      { label: t('library.folder.delete'), icon: Trash2, danger: true, onSelect: () => ops?.remove(f.id) },
    ];
    return (
      <li key={`${inFavs ? 'fav' : 'tree'}:${f.id}`}>
        {name ? <NameField folder={f} depth={depth} icon={on ? FolderOpen : Folder} /> : (
          <SideRow
            on={on}
            depth={depth}
            lead={<Icon icon={inFavs ? Star : on ? FolderOpen : Folder} size={16} />}
            label={f.name}
            count={f.count}
            end={inFavs ? owner(f.botId) : undefined}
            drop={{ spot: { kind: 'folder', folderId: f.id, lines: !inFavs }, name: f.name }}
            spring={kids.length && shut ? `open:${key}` : undefined}
            dim={faded(f.botId) || !!dragBranch?.has(f.id)}
            still={!!dragging}
            onPress={(e) => drag?.pressFolder(e, f)}
            open={kids.length ? !shut : undefined}
            onToggle={() => toggle(key)}
            controls={`library-tree-${f.id}`}
            onClick={() => (on && kids.length ? toggle(key) : onPlace({ kind: 'folder', botId: f.botId, folderId: f.id }))}
            action={inFavs ? undefined : (
              <>
                <Menu
                  align="start"
                  items={menu}
                  label={f.name}
                  trigger={(p) => (
                    <button {...p} type="button" aria-label={t('library.moreFor', { name: f.name })} className={cn(ROW_BUTTON, 'text-muted hover:text-fg')}>
                      <Icon icon={MoreHorizontal} size={14} />
                    </button>
                  )}
                />
                {nest ? plus(f.botId, f.id, f.name) : null}
              </>
            )}
          />
        )}
        {kids.length ? <Tree id={`library-tree-${f.id}`} depth={depth + 1} shut={shut}>{kids.map((k) => folderRows(k, depth + 1))}</Tree> : null}
      </li>
    );
  };

  const botRow = (b: Bot, section: string) => {
    const key = `bot:${b.id}`;
    const name = names.get(b.id) ?? b.name;
    const kids = section === 'bots' ? childrenOf(folders, b.id, null) : [];
    const shut = closed.has(key);
    const on = current === key;
    return (
      <li key={`${section}:${b.id}`}>
        <SideRow
          on={on}
          lead={<BotAvatar bot={b} size={20} still />}
          label={name}
          count={counts.get(b.id)}
          drop={{ spot: { kind: 'bot', botId: b.id }, name }}
          spring={kids.length && shut ? `open:${key}` : undefined}
          dim={faded(b.id)}
          still={!!dragging}
          open={kids.length ? !shut : undefined}
          onToggle={() => toggle(key)}
          controls={`library-tree-${section}-${b.id}`}
          onClick={() => (on && kids.length ? toggle(key) : onPlace({ kind: 'bot', botId: b.id }))}
          action={section === 'fav' ? undefined : <>{star(b.id, name)}{mayAdd ? plus(b.id, null, name) : null}</>}
        />
        {kids.length ? <Tree id={`library-tree-${section}-${b.id}`} depth={1} shut={shut}>{kids.map((k) => folderRows(k, 1))}</Tree> : null}
      </li>
    );
  };

  return (
    <nav ref={nav} aria-label={t('library.places')} onKeyDown={onKey} data-open={listing || undefined} className="lib-side flex w-[280px] min-w-[220px] shrink-0 flex-col border-e border-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] max-[720px]:w-[clamp(150px,36%,280px)] max-[720px]:min-w-[150px]">
      <div className="lib-side-top px-[11px] pt-[11px] pb-1.5">
        <label className={SEARCH}>
          <Icon icon={Search} size={16} className="shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            placeholder={searchLabel}
            aria-label={searchLabel}
            className="h-full min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
        {slim ? (
          <button type="button" aria-expanded={listing} onClick={() => setListing((v) => !v)} className="lib-side-here">
            <Icon icon={FolderOpen} size={16} />
            <span className="min-w-0 flex-1 truncate text-start">{here}</span>
            <Icon icon={ChevronDown} size={16} className={cn('text-muted', listing && 'rotate-180')} />
          </button>
        ) : null}
      </div>
      <div data-drag-scroll className="lib-side-places min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-4">
        {places === null ? <SideSkeleton /> : (
          <div className="flex flex-col gap-3">
            <ul className="flex flex-col gap-0.5">
              <li><SideRow dim={faded(null)} still={!!dragging} on={current === 'all'} lead={<Icon icon={current === 'all' ? FolderOpen : Folder} size={16} />} label={t('library.place.all')} count={places.total} onClick={() => onPlace({ kind: 'all' })} /></li>
              <li><SideRow dim={faded(null)} still={!!dragging} on={current === 'recent'} lead={<Icon icon={Clock} size={16} />} label={t('library.place.recent')} count={places.recent} onClick={() => onPlace({ kind: 'recent' })} /></li>
              {folders.length && places.unsorted !== undefined ? (
                <li><SideRow dim={!!dragging && (dragging.kind === 'folder' || !dragging.files.some((x) => x.folderId))} still={!!dragging} drop={{ spot: { kind: 'unsorted' }, name: t('library.place.unsorted') }} on={current === 'unsorted'} lead={<Icon icon={Inbox} size={16} />} label={t('library.place.unsorted')} count={places.unsorted} onClick={() => onPlace({ kind: 'unsorted' })} /></li>
              ) : null}
            </ul>
            {favs.length ? (
              <Section id="favs" label={t('library.section.favourites')} closed={closed.has('favs')} onToggle={() => toggle('favs')}>
                {favs.map((x) => (x.bot ? botRow(x.bot, 'fav') : folderRows(x.folder!, 0, true)))}
              </Section>
            ) : null}
            {bots.length ? (
              <Section
                id="bots"
                label={t('library.section.bots')}
                closed={closed.has('bots')}
                onToggle={() => toggle('bots')}
                action={ops && mayAdd ? <NewFolderFor bots={ordered} onPick={(id) => { setPicked((p) => (p.includes(id) ? p : [...p, id])); ops.create(id, null, 'side'); }} /> : null}
              >
                {shown.map((b) => botRow(b, 'bots'))}
                {ordered.length > SIDE_BOTS ? (
                  <li><AllBots bots={ordered} counts={counts} onPick={(id) => { setPicked((p) => (p.includes(id) ? p : [...p, id])); onPlace({ kind: 'bot', botId: id }); }} /></li>
                ) : null}
              </Section>
            ) : null}
            {workflows.length ? (
              <Section id="workflows" label={t('workflows.title')} closed={closed.has('workflows')} onToggle={() => toggle('workflows')}>
                {workflows.map((w) => (
                  <li key={w.workflowId}>
                    <SideRow
                      on={current === `workflow:${w.workflowId}`}
                      lead={<Icon icon={Waypoints} size={16} />}
                      label={w.name || t('library.workflow.untitled')}
                      count={w.count}
                      dim={faded(null)}
                      still={!!dragging}
                      onClick={() => onPlace({ kind: 'workflow', workflowId: w.workflowId })}
                    />
                  </li>
                ))}
              </Section>
            ) : null}
          </div>
        )}
      </div>
    </nav>
  );
}

/**
 * A place's row: 30px, its level's indent inside it (its fill always spans the panel). `open` (for one with folders
 * under it, listed at `controls`): a chevron button over its icon under the pointer or with focus, pointing right
 * while closed and down while open, that opens or closes it (→ and ← on the row too).
 */
function SideRow({ on, lead, label, count, end, onClick, action, depth = 0, open, onToggle, controls, drop, spring, dim, still, onPress }: {
  on: boolean; lead: ReactNode; label: string; count?: number; end?: ReactNode; onClick: () => void; action?: ReactNode; depth?: number; open?: boolean; onToggle?: () => void; controls?: string;
  /** what a drag can land on here, and its name for the drag's chip */
  drop?: { spot: DropSpot; name: string };
  /** what a drag resting here opens */
  spring?: string;
  /** faded while dragging (it can't take the drag, or is the drag) */
  dim?: boolean;
  /** a drag is on: no hover fill, no actions, no chevron */
  still?: boolean;
  /** a press that can become a drag */
  onPress?: (e: ReactPointerEvent) => void;
}) {
  const t = useT();
  const onKey = (e: KeyboardEvent) => {
    if (open === undefined || !onToggle) return;
    if ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open)) { e.preventDefault(); e.stopPropagation(); onToggle(); }
  };
  const start = 8 + depth * INDENT;
  return (
    <div
      data-drop={drop ? JSON.stringify(drop.spot) : undefined}
      data-drop-name={drop?.name}
      data-spring={spring}
      className={cn('group/side relative rounded-[8px] transition-opacity duration-[120ms]', DROP_ROW, dim && 'opacity-40')}
    >
      <button type="button" data-side-row aria-current={on ? 'page' : undefined} onClick={onClick} onKeyDown={onKey} onPointerDown={onPress} onDragStart={(e) => e.preventDefault()} style={{ paddingInlineStart: start }} className={cn(ROW, on ? ROW_ON : still ? 'text-fg-2' : ROW_IDLE)}>
        <span className={cn('grid size-5 shrink-0 place-items-center', on ? 'text-fg' : 'text-muted')}>{lead}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count ? <span className={cn('shrink-0 text-ui font-normal text-muted tabular-nums', !!action && !still && 'group-focus-within/side:invisible group-hover/side:invisible')}>{count}</span> : null}
        {end ? <span className="grid shrink-0 place-items-center">{end}</span> : null}
      </button>
      {open !== undefined && !still ? (
        <button
          type="button"
          aria-label={t('library.folders.in', { name: label })}
          aria-expanded={open}
          aria-controls={controls}
          onClick={onToggle}
          style={{ insetInlineStart: start }}
          className="absolute top-[5px] hidden size-5 place-items-center rounded-[4px] bg-[var(--ab-surface)] text-fg-2 shadow-[0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_8%,transparent)] outline-none hover:text-fg focus-visible:grid group-focus-within/side:grid group-hover/side:grid"
        >
          <Icon icon={ChevronRight} size={14} className={cn('transition-transform duration-[120ms] ease-out', open && 'rotate-90')} />
        </button>
      ) : null}
      {action && !still ? <span className="absolute inset-y-0 end-1.5 hidden items-center group-focus-within/side:flex group-hover/side:flex">{action}</span> : null}
    </div>
  );
}

/** A section: its name is its toggle (a chevron under the pointer or while closed); its rows under it. */
function Section({ id, label, closed, onToggle, action, children }: { id: string; label: string; closed: boolean; onToggle: () => void; action?: ReactNode; children: ReactNode }) {
  const onKey = (e: KeyboardEvent) => {
    if ((e.key === 'ArrowRight' && closed) || (e.key === 'ArrowLeft' && !closed)) { e.preventDefault(); onToggle(); }
  };
  return (
    <section aria-label={label} className="relative">
      {action ? <span className="absolute end-1.5 top-0 flex h-7 items-center">{action}</span> : null}
      <button
        type="button"
        data-side-row
        aria-expanded={!closed}
        aria-controls={`library-side-${id}`}
        onClick={onToggle}
        onKeyDown={onKey}
        className="group/head flex h-7 w-full items-center gap-1 rounded-[8px] px-2 text-start text-ui font-medium text-muted outline-none hover:text-fg-2"
      >
        <span className="truncate">{label}</span>
        <Icon icon={ChevronDown} size={12} className={cn('shrink-0 transition-[transform,opacity] duration-[120ms] ease-out', closed ? '-rotate-90 opacity-100' : 'opacity-0 group-hover/head:opacity-100 group-focus-visible/head:opacity-100')} />
      </button>
      {closed ? null : <ul id={`library-side-${id}`} className="flex flex-col gap-0.5">{children}</ul>}
    </section>
  );
}

/** All bots: a row that opens every bot, searchable, each with its count. */
function AllBots({ bots, counts, onPick }: { bots: Bot[]; counts: Map<string, number>; onPick: (id: string) => void }) {
  const t = useT();
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div ref={anchor}>
      <SideRow on={false} lead={<Icon icon={Users} size={16} />} label={t('library.bots.all')} count={bots.length} onClick={() => setOpen((o) => !o)} />
      <BotPicker open={open} onClose={() => setOpen(false)} anchor={anchor} label={t('library.bots.all')} bots={bots} counts={counts} onPick={onPick} />
    </div>
  );
}

/** a searchable list of bots (each with its picture, and its count when given) under its button */
export function BotPicker({ open, onClose, anchor, label, bots, counts, align, onPick }: {
  open: boolean; onClose: () => void; anchor: RefObject<HTMLElement | null>; label: string; bots: Bot[]; counts?: Map<string, number>; align?: 'start' | 'end'; onPick: (id: string) => void;
}) {
  const t = useT();
  const [q, setQ] = useState('');
  const names = useBotNames();
  const hits = bots.filter((b) => (names.get(b.id) ?? b.name).toLowerCase().includes(q.trim().toLowerCase()));
  const close = () => { onClose(); setQ(''); };
  const choose = (id: string) => { close(); onPick(id); };
  return (
    <Popover open={open} onClose={close} anchor={anchor} align={align} label={label} className="w-[260px] p-1.5">
      <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && hits[0]) { e.preventDefault(); choose(hits[0].id); } }} placeholder={t('library.findBot')} aria-label={t('library.findBot')} className="mb-1" />
      <div className="max-h-[300px] overflow-y-auto">
        {hits.map((b) => (
          <button key={b.id} type="button" onClick={() => choose(b.id)} className={cn(MENU_ITEM, 'text-fg', ROW_HOVER, ROW_PRESS)}>
            <BotAvatar bot={b} size={16} still />
            <span className="min-w-0 flex-1 truncate">{names.get(b.id) ?? b.name}</span>
            {counts?.get(b.id) ? <span className="text-ui text-muted tabular-nums">{counts.get(b.id)}</span> : null}
          </button>
        ))}
      </div>
    </Popover>
  );
}

/** grey rows while the places load */
function SideSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="ab-skeleton flex flex-col gap-0.5">
      {Array.from({ length: 5 }, (_, i) => <div key={i} className="h-7 rounded-[8px] bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]" />)}
    </div>
  );
}

/** a level of folders under a row: further in, a hairline down its side */
/** a branch under a row: a line down from the row's icon; closed, it folds away (and is out of reach) */
function Tree({ id, depth, shut, children }: { id: string; depth: number; shut: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={shut}
      aria-hidden={shut || undefined}
      className={cn('grid transition-[grid-template-rows,opacity] ease-out motion-reduce:transition-none', shut ? 'grid-rows-[0fr] opacity-0 duration-[160ms,120ms]' : 'grid-rows-[1fr] opacity-100 duration-[160ms,120ms]')}
    >
      <div className="relative min-h-0 overflow-hidden">
        <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]" style={{ insetInlineStart: depth * INDENT }} />
        <ul className="flex flex-col gap-0.5 pt-0.5">{children}</ul>
      </div>
    </div>
  );
}

/** a folder's name being typed: focused with its text picked; Enter or leaving keeps it, Esc goes back (once) */
export function useNameField(id: string) {
  const ops = useFolderOps();
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const end = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    ops?.named(id, name);
  };
  return {
    ref,
    maxLength: LIBRARY_FOLDER_NAME_MAX,
    spellCheck: false,
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') { e.preventDefault(); end(e.currentTarget.value); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(null); }
    },
    onBlur: (e: FocusEvent<HTMLInputElement>) => end(e.currentTarget.value),
  };
}

/** a folder's row as a field: its icon kept, its level kept */
function NameField({ folder, depth = 0, icon }: { folder: FolderInfo; depth?: number; icon: typeof Folder }) {
  const t = useT();
  const field = useNameField(folder.id);
  return (
    <div className="flex h-control items-center">
      <label style={depth ? { paddingInlineStart: 8 + depth * INDENT } : undefined} className="flex h-7 w-full items-center gap-2 rounded-[8px] ps-2 pe-1.5 text-copy text-fg bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_20%,transparent)]">
        <span className="grid size-5 shrink-0 place-items-center text-muted"><Icon icon={icon} size={16} /></span>
        <input {...field} defaultValue={folder.name} aria-label={t('library.folder.name')} className="h-full min-w-0 flex-1 bg-transparent outline-none" />
      </label>
    </div>
  );
}

/** the bots section's new folder: which bot it is for */
function NewFolderFor({ bots, onPick }: { bots: Bot[]; onPick: (id: string) => void }) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={anchor} type="button" aria-label={t('library.folder.new')} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} className={cn(ROW_BUTTON, 'text-muted hover:text-fg')}>
        <Icon icon={FolderPlus} size={14} />
      </button>
      <BotPicker open={open} onClose={() => setOpen(false)} anchor={anchor} align="end" label={t('library.folder.new')} bots={bots} onPick={onPick} />
    </>
  );
}
