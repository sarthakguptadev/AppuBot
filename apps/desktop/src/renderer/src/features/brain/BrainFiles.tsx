/**
 * Files on the cloud: the account's home as it was last saved (protocol `brain.ts` Files view), read without a
 * computer. Folders open in place; a file downloads into this Mac's Downloads.
 */
import { useEffect, useState } from 'react';
import type { BrainFile, BrainFiles } from '@appubot/protocol';
import { bytes, shortDate } from '@appubot/chat-core';
import { ChevronLeft, Download, File, Folder } from '../../components/ui/icons';
import { Button, EmptyState, Icon, Skeleton, Tooltip, cn } from '../../components/ui';
import { ROW_HOVER } from '../../components/layout/PanelChrome';
import { PanelCard, PanelScroll } from '../../components/layout/PanelRows';
import { native } from '../../lib/native';
import { SHOW_IN_FOLDER } from '../../lib/platform';
import { errorMessage } from '../../lib/gateway';
import { t, useT } from '../../lib/i18n';
import { pushToast } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { brainCall, useBrain } from './brainStore';

const parentOf = (path: string): string => {
  const cut = path.replace(/\/+$/, '').lastIndexOf('/');
  return cut <= 0 ? '/' : path.slice(0, cut);
};
const join = (dir: string, name: string): string => `${dir.replace(/\/+$/, '')}/${name}`;
const nameOf = (path: string): string => path.replace(/\/+$/, '').split('/').pop() || t('brain.files.home');

/** folders first, then by name */
const order = (a: BrainFile, b: BrainFile): number => (a.kind === 'dir') === (b.kind === 'dir') ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1;

export function BrainFilesPanel() {
  useT();
  const [path, setPath] = useState('/');
  const [list, setList] = useState<BrainFiles | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const savedAt = useBrain((s) => s.view?.status?.home?.savedAt ?? null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    void brainCall('brain.files', { path }).then(
      (r) => { if (alive) setList(r); },
      () => { if (alive) { setList(null); setFailed(true); } },
    );
    return () => { alive = false; };
  }, [path, attempt, savedAt]);

  const shown = list && list.path.replace(/\/+$/, '') === path.replace(/\/+$/, '') ? list : null;
  const files = shown ? [...shown.files].sort(order) : [];

  return (
    <PanelScroll>
      {path !== '/' ? (
        <div className="-my-1 flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="icon-sm" icon={ChevronLeft} aria-label={t('brain.files.up')} onClick={() => setPath(parentOf(path))} />
          <span className="min-w-0 truncate text-copy font-medium text-fg" title={path}>{nameOf(path)}</span>
        </div>
      ) : null}
      {failed ? (
        <EmptyState icon={Folder} title={t('brain.files.failed')} action={<Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>{t('chat.failure.retry')}</Button>} />
      ) : !shown ? (
        <Skeleton />
      ) : !files.length ? (
        <EmptyState icon={Folder} title={t('brain.files.empty')} />
      ) : (
        <PanelCard list>
          <ul className="flex flex-col gap-px">
            {files.map((f) => <li key={f.name}><HomeRow f={f} path={join(path, f.name)} onOpen={setPath} /></li>)}
          </ul>
        </PanelCard>
      )}
    </PanelScroll>
  );
}

function HomeRow({ f, path, onOpen }: { f: BrainFile; path: string; onOpen: (p: string) => void }) {
  const [busy, setBusy] = useState(false);
  const dir = f.kind === 'dir';
  const download = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await brainCall('brain.download', { path }, 120_000);
      pushDone({
        title: t('brain.files.saved'), body: f.name, level: 'success',
        actions: [{ label: SHOW_IN_FOLDER, onClick: () => void native().showInFolder(r.path) }],
      });
    } catch (e) {
      pushToast({ title: t('cloud.files.downloadFailedName', { name: f.name }), body: errorMessage(e), level: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const open = (): void => { if (dir) onOpen(path); else void download(); };
  return (
    <div className={cn('group flex items-center gap-2 rounded-row px-2 py-1.5', ROW_HOVER)}>
      <button type="button" onClick={open} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-start outline-none" title={f.name}>
        <span className="ab-pill flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-surface-2 text-fg-2">
          <Icon icon={dir ? Folder : File} size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-copy font-medium text-fg">{f.name}</span>
          <span className="block truncate text-note text-muted tabular-nums">
            {busy ? t('cloud.files.downloading') : dir ? shortDate(f.mtime) : `${bytes(f.size)} · ${shortDate(f.mtime)}`}
          </span>
        </span>
      </button>
      {dir ? null : (
        <div className="hidden shrink-0 items-center gap-0.5 group-focus-within:flex group-hover:flex">
          <Tooltip label={t('chat.media.download')}>
            <Button variant="ghost" size="icon-sm" icon={Download} aria-label={t('files.download', { name: f.name })} loading={busy} onClick={() => void download()} />
          </Tooltip>
        </div>
      )}
    </div>
  );
}

