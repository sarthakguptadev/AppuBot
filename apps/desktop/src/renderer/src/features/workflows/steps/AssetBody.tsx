// An asset step's card: the file it gives (a picture shows as itself; a clip or a sound as its kind and name), chosen
// from the Library (recent, pictures, clips and sounds, with a search) or uploaded, then replaced, viewed full screen
// (a picture or a clip) or downloaded.
import { useEffect, useRef, useState } from 'react';
import { LibraryItemSchema, WORKFLOW_ASSET_TYPES, type FileAttachment, type LibraryItem, type WorkflowNode } from '@appubot/protocol';
import { Download, FileText, Image as ImageIcon, Maximize2, Music, RotateCcw, Search, Upload, Video } from '../../../components/ui/icons';
import type { IconComponent } from '../../../components/ui/icons';
import { Icon, Popover, SettingsSegmented, Spinner, Tooltip, cn } from '../../../components/ui';
import { ROW_HOVER, ROW_PRESS } from '../../../components/ui/Menu';
import { rpc, upload } from '../../../lib/gateway';
import { useT } from '../../../lib/i18n';
import { useFileSrc } from '../../cloud/remoteFiles';
import { openInApp, viewerKind } from '../../files/FileViewer';
import { useGallery } from '../../chat/imageGallery';
import './steps.css';

type Asset = Extract<WorkflowNode, { kind: 'asset' }>;
type Tab = 'recent' | 'image' | 'clip';
const DAY = 86_400_000;

export const isAssetType = (mime: string): boolean => (WORKFLOW_ASSET_TYPES as readonly string[]).includes(mime);
const kindIcon = (mime: string): IconComponent => (mime.startsWith('image/') ? ImageIcon : mime.startsWith('video/') ? Video : mime.startsWith('audio/') ? Music : FileText);
/** what the file input offers: the asset types, and the matching extensions for systems that go by those */
export const ASSET_ACCEPT = [...WORKFLOW_ASSET_TYPES, '.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp4', '.mov', '.mp3', '.m4a', '.wav', '.aac', '.ogg', '.flac'].join(',');

/** A file of the person's put on the computer, as an attachment; refused (one line) when it isn't an asset type. */
export async function uploadAsset(f: File, t: ReturnType<typeof useT>): Promise<FileAttachment> {
  if (!isAssetType(f.type)) throw new Error(t('shared.workflow.badFile'));
  return upload(f, f.name);
}

function Preview({ file }: { file: FileAttachment }) {
  const src = useFileSrc(file);
  if (file.mimeType.startsWith('image/') && src) return <img src={src} alt="" draggable={false} className="wf-asset-img" />;
  return (
    <span className="wf-asset-kind">
      <Icon icon={kindIcon(file.mimeType)} size={22} />
      <span className="max-w-full truncate">{file.name}</span>
    </span>
  );
}

function Row({ item, onPick }: { item: LibraryItem & { file: FileAttachment }; onPick: () => void }) {
  const src = useFileSrc(item.file);
  return (
    <button type="button" className={cn('wf-lib-row text-fg', ROW_HOVER, ROW_PRESS)} onClick={onPick}>
      <span className="wf-lib-thumb bg-surface-2 text-muted">{item.kind === 'image' && src ? <img src={src} alt="" draggable={false} /> : <Icon icon={kindIcon(item.file.mimeType)} size={16} />}</span>
      <span className="min-w-0 flex-1 truncate">{item.file.name}</span>
    </button>
  );
}

/** the Library's pictures, clips and sounds an asset may be, a page at a time as the tab and search ask */
function Library({ onPick, onUpload, busy, error }: { onPick: (f: FileAttachment) => void; onUpload: () => void; busy: boolean; error: string | null }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('recent');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<(LibraryItem & { file: FileAttachment })[] | null>(null);
  useEffect(() => {
    let live = true;
    const kinds = tab === 'image' ? ['image' as const] : tab === 'clip' ? ['video' as const, 'audio' as const] : ['image' as const, 'video' as const, 'audio' as const];
    const timer = setTimeout(() => {
      void rpc('files.library', { limit: 40, kinds, ...(tab === 'recent' ? { since: Date.now() - 30 * DAY } : {}), ...(q.trim() ? { query: q.trim() } : {}) }).then((r) => {
        if (!live) return;
        const rows = (r?.items ?? []).flatMap((x) => { const p = LibraryItemSchema.safeParse(x); return p.success && p.data.file && isAssetType(p.data.file.mimeType) ? [p.data as LibraryItem & { file: FileAttachment }] : []; });
        setItems(rows);
      }, () => { if (live) setItems([]); });
    }, q ? 200 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [tab, q]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-8 items-center gap-2 rounded-control bg-surface-2 px-2.5">
        <Icon icon={Search} size={14} className="shrink-0 text-muted" />
        <input autoFocus aria-label={t('workflows.asset.search')} placeholder={t('workflows.asset.search')} value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-muted" />
      </div>
      <SettingsSegmented value={tab} onChange={setTab} label={t('workflows.asset.library')} options={[{ value: 'recent', label: t('workflows.asset.recent') }, { value: 'image', label: t('workflows.asset.pictures') }, { value: 'clip', label: t('workflows.asset.clips') }]} />
      <div className="flex max-h-[240px] min-h-[96px] flex-col overflow-y-auto">
        {items === null ? <div className="grid flex-1 place-items-center"><Spinner size={16} /></div>
          : items.length ? items.map((i) => <Row key={i.key} item={i} onPick={() => onPick(i.file)} />)
          : <p className="px-2 py-6 text-center text-[13px] text-muted">{q.trim() ? t('workflows.asset.noMatch', { q: q.trim() }) : t('workflows.asset.none')}</p>}
      </div>
      {error ? <p className="px-1 text-[12px] text-danger">{error}</p> : null}
      <button type="button" className={cn('wf-lib-row justify-center font-medium text-fg', ROW_HOVER, ROW_PRESS)} disabled={busy} onClick={onUpload}>
        {busy ? <Spinner size={14} /> : <Icon icon={Upload} size={15} />}{t('workflows.asset.upload')}
      </button>
    </div>
  );
}

export function AssetBody({ node: n, locked, onChange }: { node: Asset; locked: boolean; onChange: (p: Partial<Asset>) => void }) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const src = useFileSrc(n.file ?? { url: '', mimeType: 'application/octet-stream' });
  const pick = (file: FileAttachment) => { onChange({ file }); setOpen(false); setError(null); };
  const send = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setError(null);
    try { pick(await uploadAsset(f, t)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const choose = n.file ? t('workflows.asset.replace') : t('workflows.asset.choose');
  const full = (file: FileAttachment, at: HTMLElement) => {
    const r = anchor.current?.getBoundingClientRect();
    if (file.mimeType.startsWith('image/') && src) useGallery.setState({ gallery: { images: [{ src, title: file.name }], index: 0, ...(r ? { from: { x: r.x, y: r.y, width: r.width, height: r.height } } : {}) } });
    else openInApp(file, undefined, { from: at });
  };
  return (
    <div className="wf-panel">
      <button ref={anchor} type="button" disabled={locked} aria-label={n.file ? t('workflows.asset.current', { name: n.file.name }) : choose} className="wf-asset" onClick={() => setOpen((v) => !v)}>
        {n.file ? <Preview file={n.file} /> : <span className="wf-asset-kind text-[var(--wf-muted)]"><Icon icon={ImageIcon} size={22} /><span>{choose}</span></span>}
      </button>
      {n.file ? (
        <div className="flex h-10 items-center gap-1 px-2">
          <span className="min-w-0 flex-1 truncate px-1 text-[13px] text-[var(--wf-muted)]">{n.file.name}</span>
          {!locked ? <Tooltip label={choose}><button type="button" aria-label={choose} className="wf-icon-btn" onClick={() => setOpen(true)}><Icon icon={RotateCcw} size={15} /></button></Tooltip> : null}
          {viewerKind(n.file) ? <Tooltip label={t('workflows.asset.view')}><button type="button" aria-label={t('workflows.asset.view')} className="wf-icon-btn" onClick={(e) => full(n.file!, e.currentTarget)}><Icon icon={Maximize2} size={15} /></button></Tooltip> : null}
          {src ? <Tooltip label={t('workflows.asset.download')}><a href={src} download={n.file.name} aria-label={t('workflows.asset.download')} className="wf-icon-btn"><Icon icon={Download} size={15} /></a></Tooltip> : null}
        </div>
      ) : null}
      <input ref={input} type="file" hidden accept={ASSET_ACCEPT} onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ''; }} />
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} align="start" label={t('workflows.asset.library')} className="squircle w-[320px] rounded-menu p-2">
        <Library onPick={pick} onUpload={() => input.current?.click()} busy={busy} error={error} />
      </Popover>
    </div>
  );
}
