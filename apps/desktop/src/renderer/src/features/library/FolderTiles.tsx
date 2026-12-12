// Folders as tiles above a place's files: a folder drawn in plain shapes (a back panel with a tab, a front panel with
// its name and what it holds), up to three of its newest files peeking out of it as small sheets that fan out and lift
// under the pointer. A click opens it; its ⋯ (under the pointer, in place of its bot's picture) stars, nests, renames
// or deletes it, and its name is typed in place.
import type { CSSProperties } from 'react';
import type { LibraryItem } from '@appubot/protocol';
import { tn, useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { FolderPlus, MoreHorizontal, Pencil, Star, Trash2 } from '../../components/ui/icons';
import { BotAvatar, Icon, Menu, RevealImg, cn, type MenuItems } from '../../components/ui';
import { TypeBadge, isPicture, useItemSrc } from './LibraryItems';
import { canNest, childrenOf, subtreeOf, type FolderInfo } from './folders';
import { useDragOps } from './useDrag';
import { useNameField, useSideState } from './LibrarySide';
import { useFolderOps } from './useFolders';

/** the three sheets: where each sits and leans, at rest and lifted (the middle one in front) */
const FAN: { x: string; rest: number; lift: number; turn: number; turnUp: number }[] = [
  { x: '-30%', rest: 0, lift: -4, turn: -7, turnUp: -10 },
  { x: '30%', rest: 0, lift: -4, turn: 7, turnUp: 10 },
  { x: '0%', rest: 0, lift: -8, turn: 0, turnUp: 0 },
];
/** which of FAN the newest, second and third file take: the newest in front */
const SLOTS = [2, 0, 1];

export function FolderTiles({ folders, owners, ghost, onOpen }: {
  folders: FolderInfo[]; owners: boolean;
  /** while files are dragged: a last tile that makes a folder (at a bot's top, or in one) with them */
  ghost?: { botId: string; parentId: string | null } | null;
  onOpen: (f: FolderInfo, then?: () => void) => void;
}) {
  const t = useT();
  if (!folders.length && !ghost) return null;
  return (
    <ul aria-label={t('library.folders')} className="grid grid-cols-[repeat(auto-fill,minmax(196px,1fr))] gap-x-3 gap-y-4 pb-4">
      {folders.map((f) => <li key={f.id}><FolderTile folder={f} owner={owners} onOpen={(then) => onOpen(f, then)} /></li>)}
      {ghost ? (
        <li aria-hidden>
          <div
            data-drop={JSON.stringify({ kind: 'ghost', botId: ghost.botId, parentId: ghost.parentId })}
            data-drop-name={t('library.folder.new')}
            className="grid h-[164px] place-items-center rounded-[14px] text-fg-2 outline-dashed outline-1 -outline-offset-1 outline-[color-mix(in_srgb,var(--ab-fg)_22%,transparent)] data-[drop-on]:bg-accent-soft data-[drop-on]:text-accent data-[drop-on]:shadow-[inset_0_0_0_1px_var(--color-accent-strong)] data-[drop-on]:outline-transparent"
          >
            <span className="flex flex-col items-center gap-2 text-copy">
              <Icon icon={FolderPlus} size={20} />
              {t('library.folder.new')}
            </span>
          </div>
        </li>
      ) : null}
    </ul>
  );
}

function FolderTile({ folder, owner, onOpen }: { folder: FolderInfo; owner: boolean; onOpen: (then?: () => void) => void }) {
  const t = useT();
  const ops = useFolderOps();
  const [side, setSide] = useSideState();
  const bot = useStore((s) => s.bots.find((b) => b.id === folder.botId));
  const all = ops?.list ?? [];
  const subs = childrenOf(all, folder.botId, folder.id).length;
  const detail = folder.count || subs
    ? [folder.count ? tn('library.folder.files', folder.count) : '', subs ? tn('library.folder.folders', subs) : ''].filter(Boolean).join(' · ')
    : t('library.folder.empty');
  const key = `folder:${folder.id}`;
  const faved = side.favs.includes(key);
  const naming = ops?.naming?.where === 'tile' && ops.naming.id === folder.id ? ops.naming : null;
  const menu: MenuItems = [
    { label: t(faved ? 'library.favourites.remove' : 'library.favourites.add'), icon: Star, onSelect: () => setSide({ favs: faved ? side.favs.filter((k) => k !== key) : [...side.favs, key] }) },
    ...(ops && canNest(all, ops.byId, folder.id) ? [{ label: t('library.folder.newInside'), icon: FolderPlus, onSelect: () => onOpen(() => ops.create(folder.botId, folder.id, 'tile')) }] : []),
    { label: t('common.rename'), icon: Pencil, onSelect: () => ops?.rename(folder.id, 'tile') },
    'separator',
    { label: t('library.folder.delete'), icon: Trash2, danger: true, onSelect: () => ops?.remove(folder.id) },
  ];
  const sheets = folder.peek.slice(0, 3);
  const id = `folder-tile-${folder.id}`;
  const avatar = owner && bot;
  const drag = useDragOps();
  const dragging = drag?.dragging ?? null;
  const lifted = dragging?.kind === 'folder' && subtreeOf(all, dragging.folder.id).has(folder.id);
  return (
    <div
      data-drop={JSON.stringify({ kind: 'folder', folderId: folder.id })}
      data-drop-name={folder.name}
      data-spring={`folder:${folder.botId}:${folder.id}`}
      className={cn('group/folder relative h-[164px] transition-opacity duration-[120ms]', lifted && 'opacity-40')}
    >
      <button type="button" onClick={() => onOpen()} onPointerDown={(e) => { if (!naming) drag?.pressFolder(e, folder); }} onDragStart={(e) => e.preventDefault()} disabled={!!naming} aria-labelledby={`${id}-name ${id}-detail`} className="absolute inset-0 rounded-[var(--page-r-card)] text-start outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]">
        <span aria-hidden className="absolute inset-0 [filter:drop-shadow(0_0_0.5px_var(--page-ring-strong))]">
          <span className="absolute start-0 top-0 h-[22px] w-[42%] rounded-t-[var(--page-r-card)] bg-[var(--ab-surface)] group-data-[drop-on]/folder:bg-[color-mix(in_srgb,var(--color-accent)_14%,var(--ab-surface))]" />
          <span className="absolute inset-x-0 top-[14px] bottom-0 rounded-[var(--page-r-card)] rounded-ss-none bg-[var(--ab-surface)] group-data-[drop-on]/folder:bg-[color-mix(in_srgb,var(--color-accent)_14%,var(--ab-surface))]" />
        </span>
        <span aria-hidden className="absolute inset-x-3 top-[30px] h-24">
          {sheets.map((item, n) => ({ item, slot: SLOTS[n]! })).sort((a, b) => a.slot - b.slot).map(({ item, slot }) => <Sheet key={item.key} item={item} at={FAN[slot]!} still={!!dragging} />)}
        </span>
      </button>
      <span className={cn('pointer-events-none absolute inset-x-0 bottom-0 flex h-[60px] flex-col justify-center rounded-[var(--page-r-card)] border-t-2 border-[var(--ab-content)] lib-panel bg-[var(--page-panel)] ps-3 group-data-[drop-on]/folder:bg-[color-mix(in_srgb,var(--color-accent)_18%,var(--ab-surface))]', !dragging && 'group-hover/folder:bg-[color-mix(in_srgb,var(--ab-fg)_5%,var(--page-panel))]', avatar ? 'pe-11' : 'pe-9')}>
        {naming ? <TileName folder={folder} /> : <span id={`${id}-name`} className="block truncate text-copy font-medium text-fg">{folder.name}</span>}
        <span id={`${id}-detail`} className="block truncate text-ui text-fg-2">{detail}</span>
      </span>
      <span className={cn('absolute end-2 bottom-4 grid size-7 place-items-center', naming && 'invisible')}>
        {avatar ? <span className="group-focus-within/folder:hidden group-hover/folder:hidden"><BotAvatar bot={bot} size={20} still /></span> : null}
        <Menu
          align="end"
          items={menu}
          label={folder.name}
          trigger={(p) => (
            <button
              {...p}
              type="button"
              aria-label={t('library.moreFor', { name: folder.name })}
              className="absolute inset-0 grid place-items-center rounded-full text-muted opacity-0 outline-none group-focus-within/folder:opacity-100 group-hover/folder:opacity-100 hover:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] hover:text-fg focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_30%,transparent)] aria-expanded:opacity-100 aria-expanded:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]"
            >
              <Icon icon={MoreHorizontal} size={16} />
            </button>
          )}
        />
      </span>
    </div>
  );
}

/** one of a folder's newest files peeking out: the picture itself, else its type's badge */
function Sheet({ item, at, still }: { item: LibraryItem; at: (typeof FAN)[number]; still: boolean }) {
  const src = useItemSrc(item);
  const style = { '--x': at.x, '--y': `${at.rest}px`, '--r': `${at.turn}deg`, '--y2': `${at.lift}px`, '--r2': `${at.turnUp}deg` } as CSSProperties;
  return (
    <span
      style={style}
      className={cn('chat-page absolute start-[22%] top-0 aspect-[4/3] w-[56%] overflow-hidden rounded-[8px] border-2 border-[var(--ab-content)] bg-[color-mix(in_srgb,var(--ab-fg)_10%,var(--ab-surface))] transition-transform duration-[160ms] ease-out [transform:translate(var(--x),var(--y))_rotate(var(--r))] group-data-[drop-on]/folder:[transform:translate(var(--x),var(--y2))_rotate(var(--r2))] motion-reduce:transition-none', !still && '[@media(hover:hover)]:group-hover/folder:[transform:translate(var(--x),var(--y2))_rotate(var(--r2))]')}
    >
      {isPicture(item) && src ? <RevealImg src={src} cells={6} className="absolute inset-0 size-full" imgClassName="size-full object-cover" />
        : <span className="absolute inset-0 grid place-items-center"><TypeBadge item={item} size={40} /></span>}
    </span>
  );
}

/** a tile's name as a field: the name itself turns editable where it is, the text not moving */
function TileName({ folder }: { folder: FolderInfo }) {
  const t = useT();
  const field = useNameField(folder.id);
  return (
    <input
      {...field}
      defaultValue={folder.name}
      aria-label={t('library.folder.name')}
      className="pointer-events-auto -mx-1.5 block h-5 w-[calc(100%+12px)] min-w-0 rounded-[6px] bg-[var(--ab-content)] px-1.5 text-copy font-medium text-fg outline-none shadow-[inset_0_0_0_1px_var(--ab-ring)]"
    />
  );
}
