// The side panel's Files tab: what the bots sent and what you attached, each shown as what it is (2026-11-17, the
// owner's "show visuals as visuals, not as HTML; the same for other stuff too"; rules in fileKinds.ts). A bot's page
// is a tile with the page itself in it, small and held still (`&still=1`), under its title, and opens in the app; a
// picture is its picture (the gallery), a clip its first frame (it plays in its tile), a song or recording the app's
// voice note player right in the list; only a document is a row with a file's name, its kind and size.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FileAttachment } from '@appubot/protocol';
import { bytes, fileKind, fileKindLabel, fileTitle, type FileKind } from '@appubot/chat-core';
import { BarChart3, ChevronRight, Download, ExternalLink, File, FileText, FolderSearch, Image, Music, Paperclip, Play, Video, type IconComponent } from '../../components/ui/icons';
import { Button, EmptyState, Icon, RevealImg, Skeleton, Spinner, Tooltip, cn } from '../../components/ui';
import { ROW_HOVER } from '../../components/layout/PanelChrome';
import { PanelCard, PanelScroll } from '../../components/layout/PanelRows';
import { call } from '../../lib/actions';
import { native } from '../../lib/native';
import { openFile } from '../../lib/openFile';
import { SHOW_IN_FOLDER } from '../../lib/platform';
import { useIsDark } from '../../lib/theme';
import { getState, selectSelectedBot, setState, useStore } from '../../lib/store';
import { VoiceNote as RareVoiceNote } from '../../components/rare/VoiceNote';
import { seedOf } from '../voice/VoiceNote';
import { galleryProps, openGalleryAt } from '../chat/imageGallery';
import { usePageSrc } from '../chat/PagePart';
import { useCloudFiles } from '../cloud/cloudClient';
import { fillFrame, stillSrc } from '../cloud/webPages';
import { downloadRemoteFile, progressLabel, useFileProgress, useFileSrc, useRemoteComputer } from '../cloud/remoteFiles';
import { openInApp } from './FileViewer';
import type { ChatRef } from '../library/library';
import { ClipPlayer } from './ClipPlayer';
import { activeComputer } from '../../lib/gateway';
import { isLocalId } from '../../lib/outbox';
import { remember } from '../../lib/remembered';
import { t, useT } from '../../lib/i18n';

/** a tile's picture: the reply bubble's fill behind it, the panel's own corner; 4:3 two to a row, 2:1 where it takes
 * the whole row (a page, or a picture or clip alone), so it is a short card, never a poster */
const TILE_BOX = 'chat-page relative block aspect-[4/3] w-full overflow-hidden rounded-[14px] bg-agent-bubble';
const WIDE_BOX = 'chat-page relative block aspect-[2/1] w-full overflow-hidden rounded-[14px] bg-agent-bubble';
const TILE = 'group/tile flex w-full min-w-0 flex-col gap-1.5 rounded-[14px] text-start outline-none';
const TILE_NAME = 'block truncate px-0.5 text-ui font-medium text-fg';

/** Where the file is kept, from a tile's corner (under the pointer): Finder, or a download from a remote computer. */
function TileActions({ f }: { f: FileAttachment }) {
  useT();
  const remote = useRemoteComputer();
  if (!remote && !f.path) return null;
  const label = remote ? t('chat.media.download') : SHOW_IN_FOLDER;
  return (
    <span className="absolute top-1.5 end-1.5 opacity-0 transition-opacity group-focus-within/tile:opacity-100 group-hover/tile:opacity-100">
      <Tooltip label={label}>
        <span
          role="button"
          tabIndex={0}
          aria-label={t('files.actionOn', { action: label, name: fileTitle(f) })}
          onClick={(e) => { e.stopPropagation(); e.preventDefault(); if (remote) void downloadRemoteFile(f); else if (f.path) void native().showInFolder(f.path); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); if (remote) void downloadRemoteFile(f); else if (f.path) void native().showInFolder(f.path); } }}
          className="ab-pill grid size-control-sm place-items-center rounded-control bg-[color-mix(in_srgb,var(--ab-content)_78%,transparent)] text-fg-2 backdrop-blur-sm outline-none hover:text-fg"
        >
          <Icon icon={remote ? Download : FolderSearch} size={14} />
        </span>
      </Tooltip>
    </span>
  );
}

/** the page as it is laid out for its preview, then scaled to the tile (a page's tile takes the panel's whole width,
 * so this is about half size there: small enough to show the page, big enough to read its headings) */
const PAGE_W = 640;
const PAGE_H = 320;

/** A visual: the page itself in the tile, small and held still, under its title. */
function PageTile({ f }: { f: FileAttachment }) {
  useT();
  const dark = useIsDark();
  const { src, html, tag } = usePageSrc(f, dark);
  const still = typeof src === 'string' && src !== 'error' ? stillSrc(src) : null;
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const drawn = !!still && width > 0;
  // its page is given to it as it asks: the address follows, so it can't ask before
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el || !still || html === undefined) return;
    const stop = fillFrame(el, { id: tag, html });
    el.src = still;
    return stop;
  }, [drawn, still]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = fileTitle(f);
  return (
    <button type="button" onClick={() => openInApp(f)} className={TILE} aria-label={t('files.open', { name: title })}>
      <span ref={box} className={WIDE_BOX}>
        {drawn ? (
          <iframe
            ref={frame}
            // a picture of the page, not the page: it takes no pointer or keyboard, and its document stops itself
            {...(html === undefined ? { src: still } : {})}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            loading="lazy"
            tabIndex={-1}
            aria-hidden
            scrolling="no"
            className="pointer-events-none absolute top-0 left-0 origin-top-left border-0 bg-transparent"
            style={{ width: PAGE_W, height: PAGE_H, transform: `scale(${width / PAGE_W})` }}
          />
        ) : src === 'error' ? (
          <span className="absolute inset-0 grid place-items-center text-muted"><Icon icon={FileText} size={20} /></span>
        ) : null}
        <TileActions f={f} />
      </span>
      <span className={TILE_NAME}>{title}</span>
    </button>
  );
}

/** A picture: itself, opening the gallery of every picture in the tab. */
function ImageTile({ f, wide }: { f: FileAttachment; wide?: boolean }) {
  useT();
  const [broken, setBroken] = useState(false);
  // '' while a cloud computer's picture is still on its way (an empty src would count as broken)
  const src = useFileSrc(f);
  const title = f.caption?.trim() || f.name;
  if (broken) return <FileRow f={f} />;
  return (
    <button type="button" {...(src ? galleryProps(src, title) : {})} onClick={src ? openGalleryAt : undefined} className={cn(TILE, src && 'cursor-zoom-in')} aria-label={t('files.preview', { name: title })}>
      <span className={wide ? WIDE_BOX : TILE_BOX}>
        <RevealImg src={src} cells={24} onError={() => setBroken(true)} className="absolute inset-0 size-full" imgClassName="size-full object-cover" />
        <TileActions f={f} />
      </span>
      <span className={TILE_NAME}>{title}</span>
    </button>
  );
}

/** A clip: its first frame with a play mark; a press plays it in its tile. */
function VideoTile({ f, wide }: { f: FileAttachment; wide?: boolean }) {
  useT();
  const src = useFileSrc(f);
  const busy = progressLabel(useFileProgress(f));
  const [playing, setPlaying] = useState(false);
  const title = f.caption?.trim() || f.name;
  if (playing && src) {
    return (
      <div className={TILE}>
        <span className={cn(wide ? WIDE_BOX : TILE_BOX, 'bg-black')}>
          <ClipPlayer src={src} autoPlay className="absolute inset-0 size-full max-h-none rounded-none" />
        </span>
        <span className={TILE_NAME}>{title}</span>
      </div>
    );
  }
  return (
    // a remote computer's big clip isn't here until it is opened: then it opens in its own app
    <button type="button" onClick={() => (src ? setPlaying(true) : openFile(f))} className={TILE} aria-label={t('chat.media.play', { name: title })}>
      <span className={wide ? WIDE_BOX : TILE_BOX}>
        {src ? <video muted playsInline preload="metadata" src={src} className="absolute inset-0 size-full object-cover" /> : null}
        <span className="absolute inset-0 grid place-items-center">
          <span className="grid size-9 place-items-center rounded-full bg-[color-mix(in_srgb,var(--ab-content)_70%,transparent)] text-fg backdrop-blur-sm">
            {busy ? <Spinner size={14} /> : <Icon icon={Play} size={15} />}
          </span>
        </span>
        <TileActions f={f} />
      </span>
      <span className={TILE_NAME}>{title}</span>
    </button>
  );
}

/**
 * A song or recording: a row like any file's, and a press opens the app's own voice note player (Rare UI's, as voice
 * messages in the chat) right under it, playing, here in the panel: never a window of its own. A second press folds it
 * away. One plays at a time in the whole window; the bot's colour lights it.
 */
export function AudioRow({ f, actions }: { f: FileAttachment; actions?: ReactNode }) {
  useT();
  const src = useFileSrc(f);
  const color = useStore((s) => selectSelectedBot(s)?.color);
  const remote = useRemoteComputer();
  const busy = progressLabel(useFileProgress(f));
  const seed = useMemo(() => seedOf(f.id), [f.id]);
  const [open, setOpen] = useState(false);
  return (
    <div className={cn('group rounded-row px-2 py-1.5', !open && ROW_HOVER)}>
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-start outline-none" title={f.name}>
          <span className={cn('ab-pill flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-surface-2', open ? 'text-fg' : 'text-fg-2')}>
            <Icon icon={Music} size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-copy font-medium text-fg">{f.name}</span>
            <span className="block truncate text-note text-muted">
              {busy ? <span className="tabular-nums">{busy}</span> : <>{fileKindLabel(f)} · <span className="tabular-nums">{bytes(f.size)}</span></>}{f.caption ? ` · ${f.caption}` : ''}
            </span>
          </span>
        </button>
        <div className="hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
          {actions}
          {remote ? (
            <Tooltip label={t('chat.media.download')}>
              <Button variant="ghost" size="icon-sm" icon={Download} aria-label={t('files.download', { name: f.name })} onClick={() => void downloadRemoteFile(f)} />
            </Tooltip>
          ) : f.path ? (
            <Tooltip label={SHOW_IN_FOLDER}>
              <Button variant="ghost" size="icon-sm" icon={FolderSearch} aria-label={t('files.actionOn', { action: SHOW_IN_FOLDER, name: f.name })} onClick={() => void native().showInFolder(f.path!)} />
            </Tooltip>
          ) : null}
        </div>
      </div>
      {open ? (
        <RareVoiceNote
          // a new file is a new player (its audio element and place start over)
          key={src || 'pending'}
          src={src || undefined}
          pending={!src}
          defaultPlaying
          // its length is read from the file; a recording that doesn't say one counts as a second
          duration={1}
          preload="metadata"
          seed={seed}
          bars={40}
          size="sm"
          accent={color}
          aria-label={t('chat.media.play', { name: f.name })}
          className="mt-2 w-full"
        />
      ) : null}
    </div>
  );
}

/**
 * A document or a sound: its name, kind and size, with Open and where it is kept under the pointer. `chat` and
 * `actions`: a page of many chats' files (the Library) adds its Go to chat, here and in the viewer.
 */
export function FileRow({ f, chat, actions }: { f: FileAttachment; chat?: ChatRef; actions?: ReactNode }) {
  // in the app where it can be shown (text, Markdown, a table), else in its own app
  useT();
  const open = () => openInApp(f, chat);
  // a remote computer's file: Download (into this Mac's Downloads) instead of showing it in Finder
  const remote = useRemoteComputer();
  const busy = progressLabel(useFileProgress(f));
  const pdf = f.mimeType === 'application/pdf' || f.mimeType.startsWith('text/');
  return (
    <div className={cn('group flex items-center gap-2 rounded-row px-2 py-1.5', ROW_HOVER)}>
      <button type="button" onClick={open} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-start outline-none" title={f.name}>
        <span className="ab-pill flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-surface-2 text-fg-2">
          <Icon icon={pdf ? FileText : File} size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-copy font-medium text-fg">{f.name}</span>
          <span className="block truncate text-note text-muted">
            {busy ? <span className="tabular-nums">{busy}</span> : <>{fileKindLabel(f)} · <span className="tabular-nums">{bytes(f.size)}</span></>}{f.caption ? ` · ${f.caption}` : ''}
          </span>
        </span>
      </button>
      {/* under the pointer only, and taking no room until then: the row runs to the panel's edge */}
      <div className="hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
        {actions}
        <Tooltip label={t('chat.media.open')}>
          <Button variant="ghost" size="icon-sm" icon={ExternalLink} aria-label={t('files.open', { name: f.name })} onClick={open} />
        </Tooltip>
        {remote ? (
          <Tooltip label={t('chat.media.download')}>
            <Button variant="ghost" size="icon-sm" icon={Download} aria-label={t('files.download', { name: f.name })} onClick={() => void downloadRemoteFile(f)} />
          </Tooltip>
        ) : f.path ? (
          <Tooltip label={SHOW_IN_FOLDER}>
            <Button variant="ghost" size="icon-sm" icon={FolderSearch} aria-label={t('files.actionOn', { action: SHOW_IN_FOLDER, name: f.name })} onClick={() => void native().showInFolder(f.path!)} />
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}

/** The Files tab's kinds, in this order, each a row that opens to show its files (the owner's call, 2026-11-18). */
const SECTIONS: readonly { kind: FileKind; label: 'files.kind.visuals' | 'files.kind.images' | 'files.kind.videos' | 'files.kind.audio' | 'files.kind.documents'; icon: IconComponent }[] = [
  { kind: 'page', label: 'files.kind.visuals', icon: BarChart3 },
  { kind: 'image', label: 'files.kind.images', icon: Image },
  { kind: 'video', label: 'files.kind.videos', icon: Video },
  { kind: 'audio', label: 'files.kind.audio', icon: Music },
  { kind: 'file', label: 'files.kind.documents', icon: FileText },
];
/** which kinds are open, for the run (a tab switch or another bot keeps them as they were) */
const openKinds = new Set<FileKind>();

const NO_FILES: FileAttachment[] = [];

/** Live arrivals first (newest), then the listed page, each file once; at most 100. */
export function mergeFiles(live: readonly FileAttachment[], listed: readonly FileAttachment[]): FileAttachment[] {
  const seen = new Set<string>();
  const merged: FileAttachment[] = [];
  for (const f of [...live, ...listed]) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    merged.push(f);
  }
  return merged.slice(0, 100);
}

/** A kind's row: its icon, name and count, opening to its files under it. */
function Section({ sec, count, children }: { sec: (typeof SECTIONS)[number]; count: number; children: ReactNode }) {
  useT();
  const [open, setOpen] = useState(() => openKinds.has(sec.kind));
  const toggle = () => { const next = !open; if (next) openKinds.add(sec.kind); else openKinds.delete(sec.kind); setOpen(next); };
  return (
    <section>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="panel-item -mx-1 w-[calc(100%+8px)]! px-1!"
      >
        <span className="ab-pill flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-surface-2 text-fg-2"><Icon icon={sec.icon} size={17} /></span>
        <span className="panel-item-title min-w-0 flex-1 font-medium">{t(sec.label)}</span>
        <span className="shrink-0 text-ui text-muted tabular-nums">{count}</span>
        <Icon icon={ChevronRight} size={15} className={cn('shrink-0 text-muted transition-transform duration-200 ease-rare', open && 'rotate-90')} />
      </button>
      {open ? <div className="pt-2 pb-1">{children}</div> : null}
    </section>
  );
}

/** The recent files of the bot on screen, sent or received in its chats (live-updated via file.created). */
export function FilesPanel() {
  useT();
  const botId = useStore((s) => selectSelectedBot(s)?.id ?? null);
  const files = useStore((s) => (botId && s.filesBot === botId ? s.files : NO_FILES));
  /** the bot whose list was answered since the tab opened (until then an empty one is not news yet), or refused */
  const [answered, setAnswered] = useState<{ botId: string; ok: boolean } | null>(null);
  /** Try again after a failed read */
  const [attempt, setAttempt] = useState(0);
  // read on this computer before: the kept list (a cloud computer's) shows at once, and an empty one says so while the
  // computer can't be asked (asleep)
  const readBefore = useStore((s) => !!botId && !!s.remembered[`loaded:files:${botId}`]);
  // the computer on screen's connection: the list is read once it is up (again after it comes back)
  const connected = useStore((s) => s.conn === 'connected');
  // a cloud computer's pictures and clips come through its channel: draw again once their bytes are here
  useCloudFiles((s) => s.rev);

  useEffect(() => {
    // a bot still being made has no files yet: its list is read once the computer has it
    if (!connected || !botId || isLocalId(botId)) return;
    let alive = true;
    const from = activeComputer();
    void call('files.list', { botId, limit: 50 }, { errorTitle: t('files.loadFailed') }).then((list) => {
      if (!alive) return;
      // a read the connection cut off is asked again once it is back
      if (list || getState().conn === 'connected') setAnswered({ botId, ok: !!list });
      if (!list) return;
      remember(`loaded:files:${botId}`, true, from);
      setState((s) => ({ files: mergeFiles(s.filesBot === botId ? s.files : [], list), filesBot: botId }));
    });
    return () => { alive = false; };
  }, [connected, botId, attempt]);
  const shown = answered?.botId === botId ? answered : null;

  const tile = (f: FileAttachment, wide: boolean): ReactNode => {
    const kind = fileKind(f);
    return kind === 'page' ? <PageTile f={f} /> : kind === 'video' ? <VideoTile f={f} wide={wide} /> : <ImageTile f={f} wide={wide} />;
  };

  return (
    <PanelScroll>
      {files.length === 0 ? (
        !shown && (connected || !readBefore) ? (
          <Skeleton />
        ) : shown && !shown.ok ? (
          <EmptyState
            icon={Paperclip} title={t('files.loadFailed')}
            action={<Button size="sm" variant="secondary" onClick={() => { setAnswered(null); setAttempt((n) => n + 1); }}>{t('chat.failure.retry')}</Button>}
          />
        ) : (
          <EmptyState
            icon={Paperclip}
            title={t('files.empty.title')}
            body={t('files.empty.body')}
          />
        )
      ) : (
        // one gallery for every picture in the tab; the files by kind, each a row that opens to show them
        <div data-image-gallery className="flex flex-col gap-1">
          {SECTIONS.map((sec) => {
            const items = files.filter((f) => fileKind(f) === sec.kind);
            if (!items.length) return null;
            return (
              <Section key={sec.kind} sec={sec} count={items.length}>
                {sec.kind === 'audio' || sec.kind === 'file' ? (
                  <PanelCard list><ul className="flex flex-col gap-px">
                    {items.map((f) => <li key={f.id}>{sec.kind === 'audio' ? <AudioRow f={f} /> : <FileRow f={f} />}</li>)}
                  </ul></PanelCard>
                ) : (
                  // pictures and clips two to a row (a lone one across both); a visual across the whole row, where it reads
                  <ul className="grid grid-cols-2 gap-x-2.5 gap-y-3 pb-1">
                    {items.map((f) => {
                      const wide = sec.kind === 'page' || items.length === 1;
                      return <li key={f.id} className={cn('min-w-0', wide && 'col-span-2')}>{tile(f, wide)}</li>;
                    })}
                  </ul>
                )}
              </Section>
            );
          })}
        </div>
      )}
    </PanelScroll>
  );
}
