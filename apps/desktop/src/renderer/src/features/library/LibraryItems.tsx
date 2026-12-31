// The Library's files in three views: a mosaic (each tile shaped as its picture, in columns), a grid (even tiles with a
// name and where each came from) and a list (rows by day, each with its details). Every file has a ⋯ menu: open it in its
// own app, show it in its folder or download it, go to its chat. A picture opens the gallery of the pictures shown,
// a clip or a document the viewer, a file on the web the browser. In select mode (or with Mod or Shift) a click picks a
// file the computer keeps instead, which then shows a check mark and an accent edge.
import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { ANY_BOT, LIBRARY_FOLDERS_MAX, type LibraryItem, type LibraryType } from '@appubot/protocol';
import { bytes, clockTime, fileExtLabel, fileTitle, libraryType } from '@appubot/chat-core';
import { Check, Download, ExternalLink, Folder, FolderInput, FolderOpen, FolderPlus, MessageCircle, MoreHorizontal, Play, Trash2, Waypoints, X } from '../../components/ui/icons';
import { BotAvatar, Icon, Menu, RevealImg, cn, type MenuItem, type MenuItems } from '../../components/ui';
import { ROW_HOVER } from '../../components/layout/PanelChrome';
import { native } from '../../lib/native';
import { openFile } from '../../lib/openFile';
import { SHOW_IN_FOLDER } from '../../lib/platform';
import { useStore } from '../../lib/store';
import { t, useT } from '../../lib/i18n';
import { galleryProps, openGalleryAt } from '../chat/imageGallery';
import { downloadRemoteFile, useFileSrc, useRemoteComputer } from '../cloud/remoteFiles';
import { openInApp } from '../files/FileViewer';
import { byDay, chatAttr, chatOf, dayHeading, goToChat, pictureSrc } from './library';
import { columnsFor, masonry } from './layout';
import { typeGlyph } from './glyph';
import { pathOf, treeOf } from './folders';
import { useFolderOps, type FolderOps } from './useFolders';
import { useDragOps } from './useDrag';
import { botOfFiles } from './drag';
import { botName, useBotNames } from './botNames';

export type LibraryView = 'mosaic' | 'grid' | 'list';

/** a mosaic column at its narrowest (as many columns as the page holds) and the gap between tiles */
const MOSAIC_MIN = 220;
const MOSAIC_GAP = 10;
/** a file's card in the mosaic: 12px in, its type and name, then where it came from */
const CARD_H = 86;
/** a picture's shape before it has loaded, and the narrowest and widest it is shown (past them it is cropped) */
const ASPECT_GUESS = 4 / 3;
const ASPECT_MIN = 0.45;
const ASPECT_MAX = 2.6;

/** a tile's box: the Files tab's corner and fill */
const BOX = 'relative block overflow-hidden rounded-[var(--page-r-card)] bg-[var(--page-card)]';
const FOCUS = 'outline-none';
/** over a picture: the clip's play mark, the ⋯ */
const OVER = 'bg-[var(--page-glass)] text-fg [-webkit-backdrop-filter:var(--page-blur-clear)] [backdrop-filter:var(--page-blur-clear)]';

export const isPicture = (i: LibraryItem): boolean => !i.link && i.kind === 'image';
/** files the page can act on together (download, delete): those the computer keeps */
export const canAct = (i: LibraryItem): boolean => !!i.file;

/** The page's selection as its files see it: whether it is on, what is picked, a click's pick, and Delete in a ⋯. */
export interface Picker {
  on: boolean;
  has(key: string): boolean;
  pick(i: LibraryItem, shift: boolean): void;
  remove(i: LibraryItem): void;
}
export const PickerContext = createContext<Picker | null>(null);
/** the workflow whose outputs the page shows (its name goes without saying there) */
export const WorkflowPlace = createContext<string | null>(null);
const isClip = (i: LibraryItem): boolean => !i.link && i.kind === 'video' && !!i.file;

/** the file's name as a person reads it */
export function itemName(i: LibraryItem): string {
  if (i.file) return isPicture(i) ? i.file.caption?.trim() || i.file.name : fileTitle(i.file);
  return i.link?.name ?? t('shared.file.picture');
}

/** the ending of a file on the web's address ("guide.pdf") */
function linkFile(url: string): string {
  try { return new URL(url).pathname; } catch { return url; }
}

export function itemType(i: LibraryItem): LibraryType {
  return libraryType({ kind: i.kind, name: i.file?.name ?? (i.link ? linkFile(i.link.url) : ''), ...(i.file ? { mimeType: i.file.mimeType } : {}) });
}

interface Where { chat: string; bot: string; folder: string; workflow: string }

/**
 * where it came from: its chat's title, else its bot's name; the folder it is in (its path from the bot's top); the
 * workflow it is an output of (but on that workflow's own page). A workflow's run chat is named for it: no chat then.
 */
function useWhere(i: LibraryItem): Where {
  const title = useStore((s) => s.threads.find((x) => x.id === i.threadId)?.title?.trim() ?? '');
  const bot = useStore((s) => botName(s.bots, i.botId));
  const ops = useFolderOps();
  const here = useContext(WorkflowPlace);
  const folder = i.folderId && ops ? pathOf(ops.byId, i.folderId).map((f) => f.name).join(' › ') : '';
  const workflow = i.workflow && i.workflow.id !== here ? i.workflow.name || t('library.workflow.untitled') : '';
  return { chat: i.workflow ? '' : title, bot, folder, workflow };
}

/** the line under a tile's name: the folder it is in, else the workflow it came from, else its chat (or bot) */
function WhereLine({ where, className }: { where: Where; className: string }) {
  const icon = where.folder ? Folder : where.workflow ? Waypoints : null;
  return (
    <span className={cn('flex min-w-0 items-center gap-1', className)}>
      {icon ? <Icon icon={icon} size={12} className="shrink-0" /> : null}
      <span className="truncate">{where.folder || where.workflow || where.chat || where.bot}</span>
    </span>
  );
}

/** a picture kept in its message: read from the computer once it's drawn */
function useKept(item: LibraryItem): string {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (item.file || item.kind !== 'image' || item.link) return;
    let alive = true;
    void pictureSrc(item).then((s) => { if (alive) setSrc(s); });
    return () => { alive = false; };
  }, [item.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return src;
}

/** where a picture or clip is read from ('' while it is on its way) */
export function useItemSrc(i: LibraryItem): string {
  const fileSrc = useFileSrc(i.file ?? { url: '', mimeType: i.picture?.mimeType ?? 'image/png' });
  const kept = useKept(i);
  return i.file ? fileSrc : kept;
}

const ASPECTS_KEY = 'appubot:library-shapes';
const ASPECTS_KEPT = 300;
function keptAspects(): [string, number][] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(ASPECTS_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === 'string' && x[1] > 0) : [];
  } catch { return []; }
}
let keepTimer: ReturnType<typeof setTimeout> | undefined;
function keepAspects(): void {
  clearTimeout(keepTimer);
  keepTimer = setTimeout(() => { try { localStorage.setItem(ASPECTS_KEY, JSON.stringify([...aspects].slice(-ASPECTS_KEPT))); } catch { /* full: read again the next time */ } }, 500);
}

/** pictures' and clips' shapes (width over height), by item, as they load: the mosaic lays them out by these, and the last ones are kept on this device so its tiles stand still the next time */
const aspects = new Map<string, number>(keptAspects());
const aspectOf = (key: string): number => Math.min(ASPECT_MAX, Math.max(ASPECT_MIN, aspects.get(key) ?? ASPECT_GUESS));
function noteAspect(key: string, w: number, h: number, changed?: () => void): void {
  const shape = Math.round((w / h) * 1000) / 1000;
  if (!shape || !Number.isFinite(shape) || aspects.get(key) === shape) return;
  aspects.set(key, shape);
  keepAspects();
  changed?.();
}

/** a picture's shape, read once its bytes are here */
function usePictureAspect(key: string, src: string, changed?: () => void): void {
  useEffect(() => {
    if (!src || aspects.has(key)) return;
    const img = new Image();
    img.onload = () => noteAspect(key, img.naturalWidth, img.naturalHeight, changed);
    img.src = src;
    return () => { img.onload = null; };
  }, [key, src]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** each type's ink: documents red, spreadsheets green, code amber, sound and clips pink, the rest blue */
const BLUE = '#2f7cf6';
const TINT: Record<LibraryType, string> = {
  image: BLUE, media: '#d6409f', document: 'var(--ab-danger)', code: '#f08c00', sheet: 'var(--ab-success)', other: BLUE,
};
/** plain text (notes, Markdown, a page) reads as text: blue, not a document's red */
const TEXT_ENDINGS = new Set(['md', 'markdown', 'txt', 'log', 'htm', 'html']);
/** A file's type as a tile: its glyph in its type's ink on a wash of it. */
export function TypeBadge({ item, size }: { item: LibraryItem; size: 36 | 40 | 48 }) {
  const ending = fileExtLabel(item.file?.name ?? (item.link ? linkFile(item.link.url) : '')).toLowerCase();
  const type = itemType(item);
  const tint = type === 'document' && TEXT_ENDINGS.has(ending) ? BLUE : TINT[type];
  return (
    <span
      aria-hidden
      className={cn('squircle grid shrink-0 place-items-center rounded-[8px]', size === 48 ? 'size-12' : size === 40 ? 'size-10' : 'size-9')}
      style={{ background: `color-mix(in srgb, ${tint} 13%, transparent)`, color: `color-mix(in srgb, ${tint} 82%, var(--ab-fg))` }}
    >
      <Icon icon={typeGlyph({ kind: item.kind, name: item.file?.name ?? (item.link ? linkFile(item.link.url) : ''), mimeType: item.file?.mimeType })} size={size === 48 ? 24 : size === 40 ? 22 : 20} />
    </span>
  );
}

/** a tile's edge: a hairline that darkens under the pointer */
function Edge() {
  return <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] border-(length:--ab-hair) border-[var(--ab-hairline)] group-hover/tile:border-[color-mix(in_srgb,var(--page-fg)_18%,transparent)]" />;
}

/** the actions a file has, in its ⋯ menu */
function useItemMenu(i: LibraryItem): MenuItems {
  const remote = useRemoteComputer();
  const picker = useContext(PickerContext);
  const chat = chatOf(i);
  const items: MenuItems = [];
  const f = i.file;
  if (f) {
    items.push({ label: t('chat.media.open'), icon: ExternalLink, onSelect: () => openFile(f) });
    if (remote) items.push({ label: t('chat.media.download'), icon: Download, onSelect: () => void downloadRemoteFile(f) });
    else if (f.path) items.push({ label: SHOW_IN_FOLDER, icon: FolderOpen, onSelect: () => void native().showInFolder(f.path!) });
  } else if (i.link) {
    const url = i.link.url;
    items.push({ label: t('chat.media.open'), icon: ExternalLink, onSelect: () => void native().openExternal(url) });
  }
  items.push({ label: t('library.goToChat'), icon: MessageCircle, onSelect: () => void goToChat(chat) });
  const move = useMoveItems([i]);
  if (move && i.workflow) items.push(...move.map((m) => (m.items ? { ...m, label: t('library.moveToBot', { name: m.label }) } : m)));
  else if (move) items.push({ label: t('library.moveTo'), icon: FolderInput, onSelect: () => undefined, items: move });
  if (picker && canAct(i)) items.push('separator', { label: t('common.delete'), icon: Trash2, danger: true, onSelect: () => picker.remove(i) });
  return items;
}

/**
 * Where files can move: the folders of the bot they came from as a tree (the one they are all in checked), out of any
 * folder, or into a new one. A workflow's outputs go in any bot's folders: one submenu per bot, each with its folders
 * and a new one. Null when they can't move: files of more than one bot, of a bot that is gone, kept only inside a
 * message, or with nowhere to go.
 */
export function useMoveItems(files: LibraryItem[], given?: FolderOps): MenuItem[] | null {
  const near = useFolderOps();
  const ops = given ?? near;
  const bots = useStore((s) => s.bots);
  const names = useBotNames();
  const owner = botOfFiles(files);
  if (!ops?.list || !owner || files.some((f) => !canAct(f))) return null;
  const list = ops.list;
  const here = files.every((f) => f.folderId === files[0]!.folderId) ? files[0]!.folderId : undefined;
  const room = list.length < LIBRARY_FOLDERS_MAX;
  const into = (botId: string): Omit<MenuItem, 'items' | 'more'>[] => {
    const out: Omit<MenuItem, 'items' | 'more'>[] = treeOf(list, botId).map(({ folder, level }) => ({
      label: folder.name,
      leading: <span className="flex items-center" style={{ paddingInlineStart: level * 16 }}><Icon icon={Folder} size={16} /></span>,
      checked: folder.id === here,
      disabled: folder.id === here,
      onSelect: () => ops.move(files, folder.id),
    }));
    if (room) out.push({ label: t('library.folder.new'), icon: FolderPlus, separatorBefore: out.length > 0, onSelect: () => void ops.create(botId, null, 'side', files) });
    return out;
  };
  const takeOut: MenuItem | null = files.some((f) => f.folderId) ? { label: t('library.takeOut'), icon: X, onSelect: () => ops.move(files, null) } : null;
  if (owner === ANY_BOT) {
    const out: MenuItem[] = bots.flatMap((b) => {
      const items = into(b.id);
      return items.length ? [{ label: names.get(b.id) ?? b.name, leading: <BotAvatar bot={b} size={16} still />, onSelect: () => undefined, items }] : [];
    });
    if (takeOut) out.push({ ...takeOut, separatorBefore: out.length > 0 });
    return out.length ? out : null;
  }
  if (!bots.some((b) => b.id === owner)) return null;
  const out: MenuItem[] = into(owner);
  if (takeOut) out.splice(out.length - (room ? 1 : 0), 0, takeOut);
  if (room && out.length > 1) { out[out.length - 1] = { ...out[out.length - 1]!, separatorBefore: true }; }
  return out.length ? out : null;
}

/** A file's ⋯: shown under the pointer, with keyboard focus and while its menu is open; over a picture on a wash. */
function ItemMenu({ item, over, always, className }: { item: LibraryItem; over?: boolean; always?: boolean; className?: string }) {
  useT();
  const items = useItemMenu(item);
  const picker = useContext(PickerContext);
  if (picker?.on) return canAct(item) ? <span aria-hidden className={cn(className, 'pointer-events-none grid size-7 place-items-center')}><Mark on={picker.has(item.key)} over={over} /></span> : null;
  return (
    <span className={className}>
      <Menu
        align="end"
        items={items}
        trigger={(p) => (
          <button
            {...p}
            type="button"
            aria-label={t('library.moreFor', { name: itemName(item) })}
            className={cn(
              'grid size-7 place-items-center rounded-[7px] outline-none',
              always ? 'text-muted' : 'opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 aria-expanded:opacity-100',
              over
                ? cn(OVER, 'hover:bg-[var(--page-card)] aria-expanded:bg-[var(--page-card)]')
                : 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] hover:text-fg aria-expanded:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] aria-expanded:text-fg',
            )}
          >
            <Icon icon={MoreHorizontal} size={16} />
          </button>
        )}
      />
    </span>
  );
}

/** what a press on a file does: a picture opens the gallery, a clip or a document the viewer, a link the browser */
function openProps(i: LibraryItem, src: string): { onClick?: (e: MouseEvent<HTMLButtonElement>) => void; [k: string]: unknown } {
  if (isPicture(i)) return src ? { ...galleryProps(src, itemName(i)), 'data-gallery-chat': chatAttr(chatOf(i)), onClick: openGalleryAt } : {};
  if (i.file) { const f = i.file; return { onClick: (e: MouseEvent<HTMLButtonElement>) => openInApp(f, chatOf(i), { page: true, from: e.currentTarget }) }; }
  if (i.link) { const url = i.link.url; return { onClick: () => void native().openExternal(url) }; }
  return {};
}

/** A selected file's mark: a 16px box, ticked in the accent when picked (on a wash over a picture). */
function Mark({ on, over }: { on: boolean; over?: boolean }) {
  return (
    <span className={cn('grid size-4 place-items-center rounded-[4px]', on
      ? 'bg-accent text-on-accent shadow-[inset_0_0_0_1px_var(--ab-accent)]'
      : cn(over ? OVER : 'bg-surface', 'shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_32%,transparent)]'))}
    >
      {on ? <Icon icon={Check} size={12} strokeWidth={2.5} /> : null}
    </span>
  );
}

/** a press on a file, with the page's selection: picks it while selecting (or with Mod or Shift), else opens it */
function useOpen(i: LibraryItem, src: string): [Record<string, unknown>, boolean] {
  const picker = useContext(PickerContext);
  const base = openProps(i, src);
  const can = canAct(i);
  const picked = !!picker?.has(i.key);
  const drag = useDragOps();
  const dragged = drag?.dragging?.kind === 'files' && drag.dragging.files.some((f) => f.key === i.key);
  const props = {
    ...base,
    'data-lib-key': can ? i.key : undefined,
    style: dragged ? { opacity: 0.4 } : undefined,
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => { if (can) drag?.pressFile(e, i); },
    onDragStart: (e: MouseEvent) => e.preventDefault(),
    'aria-pressed': picker?.on && can ? picked : undefined,
    disabled: picker?.on && !can ? true : undefined,
    onClick: (e: MouseEvent<HTMLButtonElement>) => {
      if (picker && can && (picker.on || e.metaKey || e.ctrlKey || e.shiftKey)) { e.preventDefault(); picker.pick(i, e.shiftKey); return; }
      base.onClick?.(e);
    },
  };
  return [props, picked];
}

/** a picked tile's edge: the accent, 2px out */
const PICKED = 'shadow-[0_0_0_2px_var(--ab-accent)]';

/** a picture or a clip's first frame filling its box */
function Visual({ item, src, onShape }: { item: LibraryItem; src: string; onShape?: () => void }) {
  if (isClip(item)) {
    return (
      <>
        {src ? (
          <video
            muted
            playsInline
            preload="metadata"
            src={src}
            onLoadedMetadata={(e) => noteAspect(item.key, e.currentTarget.videoWidth, e.currentTarget.videoHeight, onShape)}
            className="absolute inset-0 size-full object-cover"
          />
        ) : null}
        <span className="absolute inset-0 grid place-items-center">
          <span className={cn(OVER, 'grid size-9 place-items-center rounded-full')}><Icon icon={Play} size={15} /></span>
        </span>
      </>
    );
  }
  return <RevealImg src={src} cells={24} className="absolute inset-0 size-full" imgClassName="size-full object-cover" />;
}

/** the element's width, as it changes */
function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** The mosaic: pictures and clips each in its own shape, files as cards, each into the shortest column. */
export function Mosaic({ items }: { items: LibraryItem[] }) {
  const [ref, width] = useWidth<HTMLUListElement>();
  const [, relayout] = useReducer((n: number) => n + 1, 0);
  const columns = columnsFor(width, MOSAIC_MIN, MOSAIC_GAP);
  const colWidth = width ? (width - MOSAIC_GAP * (columns - 1)) / columns : 0;
  const heights = items.map((i) => (isPicture(i) || isClip(i) ? Math.round(colWidth / aspectOf(i.key)) : CARD_H));
  const { places, height } = masonry(heights, columns, MOSAIC_GAP);
  const rtl = typeof document !== 'undefined' && document.dir === 'rtl';
  return (
    <ul ref={ref} className="relative" style={{ height: width ? height : undefined }}>
      {width ? items.map((i, n) => {
        const at = places[n]!;
        const x = at.column * (colWidth + MOSAIC_GAP);
        return (
          <li key={i.key} className="absolute" style={{ top: at.top, [rtl ? 'right' : 'left']: x, width: colWidth, height: heights[n] }}>
            {isPicture(i) || isClip(i) ? <MosaicVisual item={i} onShape={relayout} /> : <MosaicCard item={i} />}
          </li>
        );
      }) : null}
    </ul>
  );
}

function MosaicVisual({ item, onShape }: { item: LibraryItem; onShape: () => void }) {
  const src = useItemSrc(item);
  usePictureAspect(item.key, isPicture(item) ? src : '', onShape);
  const name = itemName(item);
  const [open, picked] = useOpen(item, src);
  return (
    <div className="group/tile relative size-full">
      <button
        type="button"
        {...open}
        aria-label={t(isClip(item) ? 'chat.media.play' : 'files.preview', { name })}
        className={cn(BOX, FOCUS, 'size-full', isPicture(item) && src && 'cursor-zoom-in', picked && PICKED)}
      >
        <Visual item={item} src={src} onShape={onShape} />
        <Edge />
      </button>
      <ItemMenu item={item} over className="absolute top-2 end-2" />
    </div>
  );
}

function MosaicCard({ item }: { item: LibraryItem }) {
  const where = useWhere(item);
  const name = itemName(item);
  const [open, picked] = useOpen(item, '');
  return (
    <div className="group/tile relative size-full">
      <button type="button" {...open} title={name} className={cn(BOX, FOCUS, 'flex size-full flex-col justify-center gap-2 p-3 text-start disabled:opacity-50', picked && PICKED)}>
        <span className="flex min-w-0 items-center gap-2.5 pe-7">
          <TypeBadge item={item} size={36} />
          <span className="min-w-0 truncate text-copy font-medium text-fg">{name}</span>
        </span>
        <WhereLine where={where} className="text-note text-fg-2" />
        <Edge />
      </button>
      <ItemMenu item={item} className="absolute top-2 end-2" />
    </div>
  );
}

/** The grid: even tiles, each with its name and where it came from under it. */
export function Grid({ items }: { items: LibraryItem[] }) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-2 gap-y-3">
      {items.map((i) => <li key={i.key} className="min-w-0"><GridTile item={i} /></li>)}
    </ul>
  );
}

function GridTile({ item }: { item: LibraryItem }) {
  const src = useItemSrc(item);
  const where = useWhere(item);
  const name = itemName(item);
  const visual = isPicture(item) || isClip(item);
  const [open, picked] = useOpen(item, src);
  return (
    <div className="group/tile relative">
      <button type="button" {...open} title={name} className={cn('flex w-full flex-col gap-1 rounded-[12px] text-start disabled:opacity-50', FOCUS, isPicture(item) && src && 'cursor-zoom-in')}>
        <span className={cn(BOX, 'aspect-[4/3] w-full', picked && PICKED)}>
          {visual ? <Visual item={item} src={src} /> : <span className="absolute inset-0 grid place-items-center"><TypeBadge item={item} size={48} /></span>}
          <Edge />
        </span>
        <span className="mt-0.5 block truncate px-0.5 text-copy font-medium text-fg">{name}</span>
        <WhereLine where={where} className="px-0.5 text-note text-muted" />
      </button>
      <ItemMenu item={item} over={visual} className="absolute top-2 end-2" />
    </div>
  );
}

/** The list: rows by day, each with its size, chat, bot and time. */
export function List({ items, now }: { items: LibraryItem[]; now: number }) {
  return (
    <>
      {byDay(items).map((d) => {
        const heading = dayHeading(d.day, now);
        return (
          <section key={d.day} aria-label={heading} className="pb-2">
            <h2 className="px-2 pt-4 pb-1 text-note font-medium text-muted first:pt-1">{heading}</h2>
            <ul className="-mx-1 flex flex-col gap-0.5">
              {d.items.map((i) => <li key={i.key}><ListRow item={i} /></li>)}
            </ul>
          </section>
        );
      })}
    </>
  );
}

function ListRow({ item }: { item: LibraryItem }) {
  const src = useItemSrc(item);
  const where = useWhere(item);
  const name = itemName(item);
  let host = '';
  if (item.link) { try { host = new URL(item.link.url).hostname.replace(/^www./, ''); } catch { host = item.link.url; } }
  const meta = [item.file ? bytes(item.file.size) : host, where.workflow, where.chat, where.bot !== where.chat ? where.bot : '', where.folder, clockTime(item.createdAt)].filter(Boolean);
  const visual = isPicture(item) || isClip(item);
  const [open, picked] = useOpen(item, src);
  return (
    <div className={cn('group/tile flex items-center gap-2 rounded-row px-2 py-2', picked ? 'bg-accent-soft' : ROW_HOVER)}>
      <button type="button" {...open} title={name} className={cn('flex min-w-0 flex-1 items-center gap-3 rounded-[8px] text-start disabled:opacity-50', FOCUS, isPicture(item) && src && 'cursor-zoom-in')}>
        {visual ? <span className="chat-page relative size-9 shrink-0 overflow-hidden rounded-[8px] bg-agent-bubble"><Thumb item={item} src={src} /><Edge /></span> : <TypeBadge item={item} size={36} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-copy font-medium text-fg">{name}</span>
          <span className="block truncate text-note text-muted">{meta.map((m, n) => <Part key={n} first={n === 0}>{m}</Part>)}</span>
        </span>
      </button>
      <ItemMenu item={item} always />
    </div>
  );
}

function Part({ first, children }: { first: boolean; children: ReactNode }) {
  return <>{first ? null : ' · '}<span className="tabular-nums">{children}</span></>;
}

/** a row's small picture: the picture, or the clip's first frame */
function Thumb({ item, src }: { item: LibraryItem; src: string }) {
  if (isClip(item)) {
    return (
      <>
        {src ? <video muted playsInline preload="metadata" src={src} className="absolute inset-0 size-full object-cover" /> : null}
        <span className="absolute inset-0 grid place-items-center text-fg-2"><Icon icon={Play} size={14} /></span>
      </>
    );
  }
  return <RevealImg src={src} cells={6} className="absolute inset-0 size-full" imgClassName="size-full object-cover" />;
}
