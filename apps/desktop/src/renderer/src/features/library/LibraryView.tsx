// The Library: every picture, clip and file shared in the chats on the computer, by you or by a bot (`files.library`),
// newest first and by day: pictures and clips as tiles, songs, documents and files linked on the web as rows. A search and four filters (who,
// which bot, when, what kind) narrow it, and more come as the page scrolls. A picture opens the gallery of the pictures
// shown, a clip or a document the viewer; each has Go to chat, which opens its chat at the message.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LibraryItem, LibraryKind, MethodParams } from '@appubot/protocol';
import { ChevronDown, ExternalLink, FileText, Image, Library, MessageCircle, Music, Play, Search, Video } from '../../components/ui/icons';
import { BotAvatar, Button, EmptyState, Icon, Menu, RevealImg, Spinner, Tooltip, cn, type MenuItem } from '../../components/ui';
import { PAGE_LABEL, PageHeader } from '../../components/layout/PageHeader';
import { errorMessage, rpc } from '../../lib/gateway';
import { native } from '../../lib/native';
import { ROW_HOVER } from '../../components/layout/PanelChrome';
import { pushToast, useStore } from '../../lib/store';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { galleryProps, openGalleryAt } from '../chat/imageGallery';
import { useFileSrc } from '../cloud/remoteFiles';
import { AudioRow, FileRow } from '../files/FilesPanel';
import { openInApp } from '../files/FileViewer';
import { byDay, chatAttr, chatOf, dayHeading, goToChat, pictureSrc, sinceOf, type ChatRef, type LibraryWhen } from './library';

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
/** a picture or a clip: a square with the Files tab's corner and fill */
const TILE = 'chat-page group/tile relative block aspect-square w-full overflow-hidden rounded-[14px] bg-agent-bubble text-start outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2';
/** what sits over a picture: the clip's play mark, Go to chat */
const OVER = 'grid place-items-center rounded-full bg-[color-mix(in_srgb,var(--ab-content)_70%,transparent)] text-fg backdrop-blur-sm';

type Who = 'all' | 'you' | 'bot';
type Kind = 'all' | LibraryKind;
interface Filters { query: string; from: Who; botId: string | null; when: LibraryWhen; kind: Kind }
/** the filters, kept while the app runs (leaving the page and coming back finds them as they were) */
let kept: Filters = { query: '', from: 'all', botId: null, when: 'all', kind: 'all' };

const WHO: readonly Who[] = ['all', 'you', 'bot'];
const WHEN: readonly LibraryWhen[] = ['all', 'today', 'week', 'month', 'year'];
const KINDS: readonly Kind[] = ['all', 'image', 'video', 'audio', 'file'];
const visual = (i: LibraryItem) => !i.link && (i.kind === 'image' || (i.kind === 'video' && !!i.file));

function paramsOf(f: Filters): MethodParams<'files.library'> {
  const since = sinceOf(f.when);
  const query = f.query.trim();
  return {
    limit: PAGE,
    ...(f.from !== 'all' ? { from: f.from } : {}),
    ...(f.botId ? { botId: f.botId } : {}),
    ...(f.kind !== 'all' ? { kinds: [f.kind] } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(query ? { query } : {}),
  };
}

export function LibraryView() {
  const t = useT();
  const [f, setF] = useState(kept);
  const set = (p: Partial<Filters>) => setF((x) => (kept = { ...x, ...p }));
  const bots = useStore((s) => s.bots);
  const connected = useStore((s) => s.conn === 'connected');
  const now = useNow(60_000);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [cursor, setCursor] = useState<string | undefined>();
  const [more, setMore] = useState(false);
  /** which filters the answers on their way were asked for: an older one's answer is dropped */
  const gen = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const query = f.query.trim();

  const ask = (g: number, filters: Filters, after?: string) => rpc('files.library', { ...paramsOf(filters), ...(after ? { cursor: after } : {}) }).then(
    (r) => {
      if (g !== gen.current) return;
      setItems((prev) => (after ? [...(prev ?? []), ...r.items] : r.items));
      setCursor(r.cursor);
      // the computer is still reading its chats: ask again once it may have more
      if (r.indexing && !after) setTimeout(() => { if (g === gen.current) void ask(g, filters); }, INDEXING_MS);
    },
    (e: unknown) => {
      if (g !== gen.current) return;
      if (!after) setItems([]);
      setCursor(undefined);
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
  }, [connected, f.from, f.botId, f.when, f.kind, query]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const days = useMemo(() => byDay(items ?? []), [items]);
  const narrowed = !!query || f.from !== 'all' || !!f.botId || f.when !== 'all' || f.kind !== 'all';
  const bot = bots.find((b) => b.id === f.botId);
  const pick = <T,>(values: readonly T[], label: (v: T) => string, on: T, choose: (v: T) => void): MenuItem[] =>
    values.map((v) => ({ label: label(v), checked: v === on, current: v === on, onSelect: () => choose(v) }));
  const whoLabel = (v: Who) => t(v === 'all' ? 'library.who.all' : v === 'you' ? 'library.who.you' : 'library.who.bots');
  const whenLabel = (v: LibraryWhen) => t(`library.when.${v}`);
  const kindLabel = (v: Kind) => t(`library.kind.${v}`);

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageHeader icon={Library} title={t('library.title')} />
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
        <FilterPill label={kindLabel(f.kind)} on={f.kind !== 'all'} items={pick(KINDS, kindLabel, f.kind, (kind) => set({ kind }))} />
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pb-24" aria-busy={items === null || more || undefined}>
        <div data-image-gallery className={COLUMN}>
          {items === null ? <TilesSkeleton /> : !items.length ? (
            <EmptyState icon={narrowed ? Search : Library} title={t(narrowed ? 'library.none' : 'library.empty')} className="py-28" />
          ) : days.map((d) => <Day key={d.day} heading={dayHeading(d.day, now)} items={d.items} />)}
          <div ref={end} aria-hidden className="h-px" />
          {more ? <div className="flex justify-center py-6 text-muted"><Spinner size={16} /></div> : null}
        </div>
      </div>
    </div>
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

/** One day: its pictures and clips as tiles, then its songs and documents as rows. */
function Day({ heading, items }: { heading: string; items: LibraryItem[] }) {
  const tiles = items.filter(visual);
  const rows = items.filter((i) => !visual(i) && (i.file || i.link));
  return (
    <section aria-label={heading} className="pb-2">
      <h2 className={cn(PAGE_LABEL, 'px-1')}>{heading}</h2>
      {tiles.length ? (
        <ul className={cn(GRID, 'pt-1 pb-2')}>
          {tiles.map((i) => <li key={i.key} className="min-w-0">{i.kind === 'video' ? <ClipTile item={i} /> : <PictureTile item={i} />}</li>)}
        </ul>
      ) : null}
      {rows.length ? (
        <ul className="-mx-1 flex flex-col gap-px">
          {rows.map((i) => {
            const chat = chatOf(i);
            if (i.link) return <li key={i.key}><LinkRow item={i} link={i.link} actions={<GoToChatButton chat={chat} />} /></li>;
            return <li key={i.key}>{i.kind === 'audio' ? <AudioRow f={i.file!} actions={<GoToChatButton chat={chat} />} /> : <FileRow f={i.file!} chat={chat} actions={<GoToChatButton chat={chat} />} />}</li>;
          })}
        </ul>
      ) : null}
    </section>
  );
}

const LINK_ICON = { image: Image, video: Video, audio: Music, file: FileText } as const;

/** A file on the web a message links to: the Files tab's row, with where it is kept, opening in the browser. */
function LinkRow({ item, link, actions }: { item: LibraryItem; link: { url: string; name: string }; actions: ReactNode }) {
  const t = useT();
  const open = () => void native().openExternal(link.url);
  let host = link.url;
  try { host = new URL(link.url).hostname.replace(/^www\./, ''); } catch { /* as it is */ }
  return (
    <div className={cn('group flex items-center gap-2 rounded-row px-2 py-1.5', ROW_HOVER)}>
      <button type="button" onClick={open} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-start outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]" title={link.url}>
        <span className="ab-pill flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-surface-2 text-fg-2">
          <Icon icon={LINK_ICON[item.kind]} size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-copy font-medium text-fg">{link.name}</span>
          <span className="block truncate text-note text-muted">{host}</span>
        </span>
      </button>
      <div className="hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
        {actions}
        <Tooltip label={t('chat.media.open')}>
          <Button variant="ghost" size="icon-sm" icon={ExternalLink} aria-label={t('files.open', { name: link.name })} onClick={open} />
        </Tooltip>
      </div>
    </div>
  );
}

/** Go to chat in a row's actions (under the pointer) */
function GoToChatButton({ chat }: { chat: ChatRef }) {
  const t = useT();
  return (
    <Tooltip label={t('library.goToChat')}>
      <Button variant="ghost" size="icon-sm" icon={MessageCircle} aria-label={t('library.goToChat')} onClick={() => void goToChat(chat)} />
    </Tooltip>
  );
}

/** Go to chat in a tile's corner, under the pointer (a part of the tile's button, as the Files tab's corner is) */
function TileCorner({ chat }: { chat: ChatRef }) {
  const t = useT();
  const go = (e: { stopPropagation(): void; preventDefault(): void }) => { e.stopPropagation(); e.preventDefault(); void goToChat(chat); };
  return (
    <span className="absolute top-1.5 end-1.5 opacity-0 transition-opacity group-focus-within/tile:opacity-100 group-hover/tile:opacity-100">
      <Tooltip label={t('library.goToChat')}>
        <span
          role="button"
          tabIndex={0}
          aria-label={t('library.goToChat')}
          onClick={go}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') go(e); }}
          className={cn(OVER, 'size-7 outline-none hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]')}
        >
          <Icon icon={MessageCircle} size={14} />
        </span>
      </Tooltip>
    </span>
  );
}

/** A picture kept in its message: read from the computer once it's drawn */
function usePicture(item: LibraryItem): string {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (item.file) return;
    let alive = true;
    void pictureSrc(item).then((s) => { if (alive) setSrc(s); });
    return () => { alive = false; };
  }, [item.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return src;
}

/** A picture: itself, opening the gallery of every picture on the page. */
function PictureTile({ item }: { item: LibraryItem }) {
  const t = useT();
  const fileSrc = useFileSrc(item.file ?? { url: '', mimeType: item.picture?.mimeType ?? 'image/png' });
  const kept = usePicture(item);
  const src = item.file ? fileSrc : kept;
  const title = item.file ? item.file.caption?.trim() || item.file.name : t('shared.file.picture');
  const chat = chatOf(item);
  return (
    <button
      type="button"
      {...(src ? galleryProps(src, title) : {})}
      data-gallery-chat={chatAttr(chat)}
      onClick={src ? openGalleryAt : undefined}
      className={cn(TILE, src && 'cursor-zoom-in')}
      aria-label={t('files.preview', { name: title })}
    >
      <RevealImg src={src} cells={24} className="absolute inset-0 size-full" imgClassName="size-full object-cover" />
      <TileCorner chat={chat} />
    </button>
  );
}

/** A clip: its first frame with a play mark, playing in the viewer. */
function ClipTile({ item }: { item: LibraryItem }) {
  const t = useT();
  const f = item.file!;
  const src = useFileSrc(f);
  const chat = chatOf(item);
  return (
    <button type="button" onClick={() => openInApp(f, chat)} className={TILE} aria-label={t('chat.media.play', { name: f.caption?.trim() || f.name })}>
      {src ? <video muted playsInline preload="metadata" src={src} className="absolute inset-0 size-full object-cover" /> : null}
      <span className="absolute inset-0 grid place-items-center">
        <span className={cn(OVER, 'size-9')}><Icon icon={Play} size={15} /></span>
      </span>
      <TileCorner chat={chat} />
    </button>
  );
}

/** grey tiles while the first page is on its way (only once it takes a moment: `.ab-skeleton`) */
function TilesSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="ab-skeleton">
      <div className="mx-1 mt-2 mb-3 h-3 w-24 rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)]" />
      <div className={GRID}>
        {Array.from({ length: 12 }, (_, i) => <div key={i} className="aspect-square rounded-[14px] bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]" />)}
      </div>
    </div>
  );
}
