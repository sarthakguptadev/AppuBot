// A file opened from the Library, in the Library's place (the Library stays behind it, hidden and inert): the shared
// page frame with the file's icon and name, then source, wrap and copy where they apply, its own app, Download (a remote
// computer's) or Show in folder, Go to chat and Close; the file fills the panel. While a remote computer's file comes
// over, a ring in the head and a card under it show how far, how fast and how long is left. Esc closes unless a menu
// or dialog is open, and focus goes back to the file that opened it.
import { useEffect, useRef, useState } from 'react';
import type { FileAttachment } from '@appubot/protocol';
import { bytes, fileTitle } from '@appubot/chat-core';
import { Download, ExternalLink, FolderOpen, MessageCircle, X } from '../../components/ui/icons';
import { Icon, Tooltip, cn, isDialogOpen } from '../../components/ui';
import { PageFrame, PageHistoryNav } from '../../components/layout/PageHeader';
import { native } from '../../lib/native';
import { openFile } from '../../lib/openFile';
import { IS_WEB, SHOW_IN_FOLDER } from '../../lib/platform';
import { useLocale, useT } from '../../lib/i18n';
import { ViewerBody, ViewerTools, closeFileViewer, useFileViewer, useViewer, viewerKind } from '../files/FileViewer';
import { downloadRemoteFile, progressLabel, useFileProgress, useRemoteComputer } from '../cloud/remoteFiles';
import type { RemoteProgress } from '../cloud/remoteFileCore';
import { goToChat } from './library';
import { typeGlyph } from './glyph';
import { HEADER_BUTTON, LIB_ROOT } from './headerButton';

export function FilePage() {
  const t = useT();
  const file = useFileViewer((s) => s.file);
  const chat = useFileViewer((s) => s.chat);
  const title = useRef<HTMLHeadingElement>(null);
  const remote = useRemoteComputer();
  const kind = file ? viewerKind(file) : null;
  const v = useViewer(file);

  useEffect(() => { requestAnimationFrame(() => title.current?.focus()); }, [file?.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isDialogOpen() || document.querySelector('[role="menu"], [role="listbox"]')) return;
      e.preventDefault();
      closeFileViewer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!file || !kind) return null;
  const name = fileTitle(file);
  const button = (label: string, icon: typeof X, onClick: () => void) => (
    <Tooltip label={label}><button type="button" aria-label={label} onClick={onClick} className={HEADER_BUTTON}><Icon icon={icon} size={16} /></button></Tooltip>
  );
  return (
    <PageFrame
      bare={IS_WEB}
      className={LIB_ROOT}
      lead={<PageHistoryNav back={closeFileViewer} />}
      titleRef={title}
      title={(
        <span className="flex min-w-0 items-center gap-2">
          <Icon icon={typeGlyph({ kind: file.mimeType.startsWith('image/') ? 'image' : file.mimeType.startsWith('video/') ? 'video' : file.mimeType.startsWith('audio/') ? 'audio' : 'file', name: file.name, mimeType: file.mimeType })} size={16} className="shrink-0 text-muted" />
          <span className="truncate">{name}</span>
        </span>
      )}
      actions={(
        <>
          <ViewerTools kind={kind} v={v} className={HEADER_BUTTON} />
          {button(t('files.viewer.openInApp'), ExternalLink, () => openFile(file))}
          {remote ? <Transfer file={file} /> : null}
          {remote ? button(t('chat.media.download'), Download, () => void downloadRemoteFile(file)) : file.path ? button(SHOW_IN_FOLDER, FolderOpen, () => void native().showInFolder(file.path!)) : null}
          {chat ? button(t('library.goToChat'), MessageCircle, () => void goToChat(chat)) : null}
          {button(t('common.close'), X, closeFileViewer)}
        </>
      )}
      panelClassName="relative"
    >
      <ViewerBody key={file.id} f={file} kind={kind} v={v} box="h-full" />
    </PageFrame>
  );
}

/** speed over the last few seconds' samples, in bytes a second */
function useSpeed(p: RemoteProgress | null): number | null {
  const samples = useRef<{ at: number; got: number }[]>([]);
  const [speed, setSpeed] = useState<number | null>(null);
  useEffect(() => {
    if (!p || p.received === undefined) { samples.current = []; setSpeed(null); return; }
    const now = performance.now();
    const s = [...samples.current.filter((x) => now - x.at < 3000), { at: now, got: p.received }];
    samples.current = s;
    const first = s[0]!;
    setSpeed(s.length > 1 && now > first.at ? ((p.received - first.got) / (now - first.at)) * 1000 : null);
  }, [p?.received]); // eslint-disable-line react-hooks/exhaustive-deps
  return speed;
}

/** a remote computer's file on its way: a ring in the head, and a card under it saying how far, how fast, how long */
function Transfer({ file }: { file: FileAttachment }) {
  const t = useT();
  const locale = useLocale();
  const p = useFileProgress(file);
  const speed = useSpeed(p);
  if (!p) return null;
  const share = p.total && p.received !== undefined ? Math.min(1, p.received / p.total) : null;
  const left = speed && p.total && p.received !== undefined ? (p.total - p.received) / speed : null;
  const time = left === null ? null : left < 60
    ? new Intl.NumberFormat(locale, { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 0 }).format(Math.max(1, left))
    : new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay: 'short', maximumFractionDigits: 0 }).format(Math.ceil(left / 60));
  const r = 6.5;
  const around = 2 * Math.PI * r;
  return (
    <span className="relative">
      <span role="progressbar" aria-label={progressLabel(p) ?? ''} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share === null ? undefined : Math.round(share * 100)} className={cn(HEADER_BUTTON, 'text-fg')}>
        <svg width="16" height="16" viewBox="0 0 16 16" className={share === null ? 'animate-spin' : undefined} aria-hidden>
          <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.6" />
          <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeDasharray={around} strokeDashoffset={around * (1 - (share ?? 0.25))} transform="rotate(-90 8 8)" />
        </svg>
      </span>
      <span className="squircle absolute end-0 top-10 z-20 w-[240px] rounded-[10px] bg-[var(--ab-content)] p-3 text-start shadow-[0_0_0_1px_var(--ab-hairline),0_8px_24px_-8px_rgba(0,0,0,.35)]">
        <span className="flex items-baseline justify-between gap-2 text-ui font-medium text-fg">
          <span className="truncate">{progressLabel(p)}</span>
        </span>
        {share !== null ? <span className="mt-2 block h-[3px] overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]"><span className="block h-full rounded-full bg-fg" style={{ width: `${share * 100}%` }} /></span> : null}
        {p.total && p.received !== undefined ? (
          <span className="mt-2 block text-note text-muted tabular-nums">
            {[t('files.viewer.transfer', { done: bytes(p.received), total: bytes(p.total) }), speed ? `${bytes(speed)}/s` : null, time ? t('files.viewer.left', { time }) : null].filter(Boolean).join(' · ')}
          </span>
        ) : null}
      </span>
    </span>
  );
}
