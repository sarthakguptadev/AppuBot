// Files open inside the app (2026-11-17, the owner's "inside the chat too, if it's an image and stuff then preview and
// open it inside only, no need to go outside, and for more stuff too"): one viewer for what the app can show by itself
// (fileKinds.ts `viewKind`, plus PDFs here): a picture, a clip, a sound, a bot's visual, a PDF, Markdown as it reads, a
// CSV as a table, text and code as they are. `openInApp(file)` is what an Open button calls: the viewer for those, the
// file's own app only for what the app can't show (a Word file, a zip). From a chat it opens as a dialog; from the
// Library (`page`) it takes the Library's place (library/FilePage.tsx) and gives focus back to the file on close.
// Markdown and a visual can show the source, text can wrap its lines, and words can be copied.
import { useCallback, useEffect, useState } from 'react';
export { viewerKind, type ViewerKind } from './viewerKind';
import type { FileAttachment } from '@appubot/protocol';
import { parseCsv, fileTitle } from '@appubot/chat-core';
import { viewerKind, type ViewerKind } from './viewerKind';
import { AlertCircle, Check, Code, Copy, Download, ExternalLink, FolderSearch, MessageCircle, WrapText } from '../../components/ui/icons';
import { Button, Dialog, EmptyState, Icon, StatusOrb, Tooltip, cn } from '../../components/ui';
import { native } from '../../lib/native';
import { openFile } from '../../lib/openFile';
import { IS_WEB, SHOW_IN_FOLDER } from '../../lib/platform';
import { dismissToast, pushToast } from '../../lib/store';
import { ChatMarkdown } from '../chat/Markdown';
import { VoiceNote as RareVoiceNote } from '../../components/rare/VoiceNote';
import { seedOf } from '../voice/VoiceNote';
import { PageViewerBody } from '../chat/PagePart';
import { goToChat, type ChatRef } from '../library/library';
import { closeFileViewer, useFileViewer } from './openedFile';
export { closeFileViewer, useFileViewer };
import { ClipPlayer } from './ClipPlayer';
import { downloadRemoteFile, useOpenedFile, useRemoteComputer } from '../cloud/remoteFiles';
import { t as tr, useT } from '../../lib/i18n';

/** Open a file: in the app where the app can show it, else in its own app. */
export function openInApp(f: FileAttachment, chat?: ChatRef, o?: { page?: boolean; from?: HTMLElement | null }): void {
  if (viewerKind(f)) useFileViewer.setState({ file: f, chat, page: o?.page, from: o?.from ?? (document.activeElement as HTMLElement | null) });
  else openFile(f);
}

/** the most rows of a table drawn (the rest are in the file) */
const ROWS_MAX = 500;
/** how long Copy shows it's done */
const COPIED_MS = 1500;

/** A file's bytes: a remote computer's are here already, this one's come from its address. */
const read = (src: string, blob: Blob | null): Promise<Blob> =>
  blob ? Promise.resolve(blob) : fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))));

/** A text file's words (`src` is '' while a remote computer's file is on its way). */
function useText(src: string, blob: Blob | null, on: boolean, attempt: number): { text: string | null; failed: boolean } {
  const [state, setState] = useState<{ text: string | null; failed: boolean }>({ text: null, failed: false });
  useEffect(() => {
    if (!on || !src) return;
    let alive = true;
    setState({ text: null, failed: false });
    read(src, blob).then((b) => b.text()).then(
      (text) => { if (alive) setState({ text, failed: false }); },
      () => { if (alive) setState({ text: null, failed: true }); },
    );
    return () => { alive = false; };
  }, [src, blob, on, attempt]);
  return state;
}

/** A PDF as a local address the window's own PDF reader can show (null while it is read; 'failed'). */
function usePdf(src: string, blob: Blob | null, attempt: number): string | null | 'failed' {
  const [url, setUrl] = useState<string | null | 'failed'>(null);
  useEffect(() => {
    if (!src) return;
    let alive = true;
    let made = '';
    setUrl(null);
    read(src, blob).then(
      (b) => { if (!alive) return; made = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); setUrl(made); },
      () => { if (alive) setUrl('failed'); },
    );
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [src, blob, attempt]);
  return url;
}

function Table({ text, tab }: { text: string; tab: boolean }) {
  const t = useT();
  const rows = parseCsv(text, tab ? '\t' : undefined).filter((r) => r.some((c) => c.trim()));
  const [head, ...body] = rows;
  if (!head) return <p className="px-5 py-10 text-center text-ui text-muted">{t('files.viewer.empty')}</p>;
  return (
    <div className="overflow-auto px-5 py-4">
      <table className="w-full border-collapse text-ui tabular-nums">
        <thead>
          <tr>{head.map((c, i) => <th key={i} className="border-b border-border px-2.5 py-1.5 text-start text-note font-medium whitespace-nowrap text-muted">{c}</th>)}</tr>
        </thead>
        <tbody>
          {body.slice(0, ROWS_MAX).map((r, i) => (
            <tr key={i}>{head.map((_, j) => <td key={j} className="selectable border-b border-border-subtle px-2.5 py-1.5 align-top text-fg">{r[j] ?? ''}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {body.length > ROWS_MAX ? <p className="pt-3 text-note text-muted">{t('files.viewer.firstRows', { shown: ROWS_MAX, total: body.length })}</p> : null}
    </div>
  );
}

/** What the viewer's head can change and needs to know: the source shown, lines wrapped, the words to copy, a retry. */
export function useViewer(file: FileAttachment | null) {
  const [raw, setRaw] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const id = file?.id;
  useEffect(() => { setRaw(false); setText(null); setAttempt(0); setFailed(false); }, [id]);
  const retry = useCallback(() => { setFailed(false); setAttempt((n) => n + 1); }, []);
  const onFailed = useCallback(() => {
    if (!file) return;
    if (IS_WEB) { setFailed(true); return; }
    const toast = `viewer-failed-${file.id}`;
    pushToast({ id: toast, level: 'error', title: tr('files.viewer.openFailed', { name: fileTitle(file) }), actions: [{ label: tr('files.viewer.retry'), primary: true, onClick: () => { dismissToast(toast); setAttempt((n) => n + 1); } }] });
  }, [file]);
  return { raw, setRaw, wrap, setWrap, text, setText, attempt, failed, retry, onFailed };
}
export type ViewerState = ReturnType<typeof useViewer>;

/** the head's own buttons: source, wrap and copy, where they apply */
export function ViewerTools({ kind, v, className }: { kind: ViewerKind; v: ViewerState; className: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const toggle = (label: string, icon: typeof Code, on: boolean, flip: () => void) => (
    <Tooltip label={label}>
      <button type="button" aria-label={label} aria-pressed={on} onClick={flip} className={cn(className, on && 'bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] text-fg')}><Icon icon={icon} size={16} /></button>
    </Tooltip>
  );
  const words = kind === 'text' || kind === 'markdown' || kind === 'table' || (kind === 'page' && v.raw);
  const copy = () => {
    if (v.text === null) return;
    void navigator.clipboard.writeText(v.text).then(
      () => { setCopied(true); setTimeout(() => setCopied(false), COPIED_MS); },
      () => pushToast({ title: tr('ctx.copyFailed'), level: 'error' }),
    );
  };
  return (
    <>
      {kind === 'markdown' || kind === 'page' ? toggle(t('files.viewer.raw'), Code, v.raw, () => v.setRaw(!v.raw)) : null}
      {kind === 'text' || ((kind === 'markdown' || kind === 'page') && v.raw) ? toggle(t('files.viewer.wrap'), WrapText, v.wrap, () => v.setWrap(!v.wrap)) : null}
      {words ? (
        <Tooltip label={copied ? t('files.viewer.copied') : t('files.viewer.copy')}>
          <button type="button" aria-label={copied ? t('files.viewer.copied') : t('files.viewer.copy')} disabled={v.text === null} onClick={copy} className={cn(className, 'disabled:opacity-40')}><Icon icon={copied ? Check : Copy} size={16} /></button>
        </Tooltip>
      ) : null}
    </>
  );
}

/** the viewer's body; `box`: its size (a dialog's most, or the page's whole panel) */
export function ViewerBody({ f, kind, v, box }: { f: FileAttachment; kind: ViewerKind; v: ViewerState; box: string }) {
  const t = useT();
  const words = kind === 'markdown' || kind === 'table' || kind === 'text' || (kind === 'page' && v.raw);
  const { src, blob, failed: missing } = useOpenedFile(f, { on: kind !== 'page' || v.raw, bytes: words || kind === 'pdf', attempt: v.attempt });
  const { text, failed } = useText(src, blob, words, v.attempt);
  const pdf = usePdf(kind === 'pdf' ? src : '', blob, v.attempt);
  const { setText, onFailed } = v;
  useEffect(() => { setText(words ? text : null); }, [text, words, setText]);
  const broken = missing || failed || pdf === 'failed';
  useEffect(() => { if (broken) onFailed(); }, [broken, onFailed]);
  const plain = (s: string) => <pre className={cn('selectable overflow-auto px-5 py-4 font-mono text-ui text-fg', v.wrap ? 'break-words whitespace-pre-wrap' : 'whitespace-pre', box)}>{s}</pre>;
  if (kind === 'page' && !v.raw) return <PageViewerBody file={f} title={fileTitle(f)} />;
  if (IS_WEB && (broken || v.failed)) return <EmptyState icon={AlertCircle} title={t('files.viewer.openFailed', { name: fileTitle(f) })} action={<Button size="sm" onClick={v.retry}>{t('files.viewer.retry')}</Button>} className={cn('min-h-60', box)} />;
  // the toast says so, with Try again
  if (broken) return <div className={cn('flex-1', box)} />;
  // a remote computer's file on its way
  if (!src || (words && text === null) || (kind === 'pdf' && pdf === null)) {
    return <div className="flex h-60 items-center justify-center"><StatusOrb loading state="working" size={24} /></div>;
  }
  if (kind === 'pdf') return <iframe src={pdf as string} title={fileTitle(f)} className={cn('block w-full border-0 bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]', box, box.includes('h-full') ? '' : 'h-[calc(100vh-11rem)]')} />;
  if (kind === 'image') return <div className={cn('flex items-center justify-center overflow-auto bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] p-4', box)}><img src={src} alt={f.name} onError={onFailed} className="max-h-full max-w-full rounded-control object-contain" /></div>;
  if (kind === 'video') return <div className={cn('flex items-center justify-center', box)}><ClipPlayer src={src} shapeKey={f.id} autoPlay className="max-h-full rounded-none" /></div>;
  if (kind === 'audio') return <div className="px-5 py-8"><RareVoiceNote src={src} duration={1} seed={seedOf(f.id)} bars={48} aria-label={t('chat.media.play', { name: f.name })} className="w-full" /></div>;
  if (kind === 'markdown' && !v.raw) return <div className={cn('overflow-y-auto px-6 py-5', box)}><ChatMarkdown text={text ?? ''} /></div>;
  if (kind === 'table') return <div className={cn('overflow-auto', box)}><Table text={text ?? ''} tab={/\.tsv$/i.test(f.name)} /></div>;
  return plain(text ?? '');
}

/** The app's one file viewer as a dialog (mounted once, in ModalHost): files opened from a chat. */
export function FileViewer() {
  const t = useT();
  const file = useFileViewer((s) => s.file);
  const chat = useFileViewer((s) => s.chat);
  const page = useFileViewer((s) => s.page);
  const remote = useRemoteComputer();
  const kind = file ? viewerKind(file) : null;
  const v = useViewer(page ? null : file);
  return (
    <Dialog
      open={!!file && !!kind && !page}
      onClose={closeFileViewer}
      size="xl"
      title={file ? fileTitle(file) : ''}
      headerAction={kind ? <div className="flex items-center gap-1"><ViewerTools kind={kind} v={v} className="grid size-control place-items-center rounded-full text-muted outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] hover:text-fg" /></div> : null}
      bodyClassName="overflow-y-auto p-0! [scrollbar-gutter:auto]"
      footer={file ? (
        <>
          {chat ? <Button size="sm" variant="ghost" icon={MessageCircle} onClick={() => void goToChat(chat)}>{t('library.goToChat')}</Button> : null}
          {remote
            ? <Button size="sm" variant="ghost" icon={Download} onClick={() => void downloadRemoteFile(file)}>{t('chat.media.download')}</Button>
            : file.path ? <Button size="sm" variant="ghost" icon={FolderSearch} onClick={() => void native().showInFolder(file.path!)}>{SHOW_IN_FOLDER}</Button> : null}
          <Button size="sm" variant="secondary" icon={ExternalLink} onClick={() => openFile(file)}>{t('files.viewer.openInApp')}</Button>
        </>
      ) : null}
    >
      {file && kind && !page ? <ViewerBody key={file.id} f={file} kind={kind} v={v} box="max-h-[calc(100vh-11rem)]" /> : null}
    </Dialog>
  );
}
