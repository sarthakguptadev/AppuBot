/**
 * The card under a turn that changed files: how many files and how many lines, opening onto a row per file (at most
 * five, then "and N more"). A row opens its file; on this computer, a button beside it shows it in its folder.
 */
import { useState } from 'react';
import { FileEdit, FileText, FolderOpen } from '../../components/ui/icons';
import { Icon, Tooltip } from '../../components/ui';
import { call } from '../../lib/actions';
import { native } from '../../lib/native';
import { SHOW_IN_FOLDER } from '../../lib/platform';
import { useRemoteComputer } from '../cloud/remoteFiles';
import { FoldChevron, FoldRegion } from './Fold';
import { LineCounts } from './ToolDetails';
import { basename, type FileChange } from '@appubot/chat-core';
import { tn, useT } from '../../lib/i18n';

const LISTED = 5;

/**
 * A path as seen from the bot's workspace, folders split by `/`. On a Mac a workspace under /tmp may come back under
 * /private/tmp; a Windows workspace (`C:\\…`) matches whatever the case and is shown with `/` too. A path outside
 * the workspace stays whole.
 */
export function pathInWorkspace(path: string, workspace: string | undefined): string {
  if (!workspace) return path;
  if (/^[a-z]:[\\/]/i.test(workspace)) {
    const forward = path.replace(/\\/g, '/');
    const root = `${workspace.replace(/\\/g, '/').replace(/\/+$/, '')}/`;
    return forward.toLowerCase().startsWith(root.toLowerCase()) ? forward.slice(root.length) : path;
  }
  const root = [workspace, `/private${workspace}`].find((r) => path.startsWith(`${r}/`));
  return root ? path.slice(root.length + 1) : path;
}

function ChangedFile({ file, workspace, local }: { file: FileChange; workspace?: string; local: boolean }) {
  const t = useT();
  const shown = pathInWorkspace(file.path, workspace);
  const cut = shown.lastIndexOf('/');
  const folder = cut === -1 ? '' : shown.slice(0, cut);
  const open = () => void call('system.openPath', { path: file.path }, { errorTitle: t('chat.changes.openFailed') });
  return (
    <div className="group/file-row flex items-center gap-2 border-t border-border-subtle py-1.5 pe-2 ps-3 text-copy">
      <button type="button" title={file.path} onClick={open} className="flex min-w-0 flex-1 items-center gap-2 text-start">
        <Icon icon={FileText} size={15} className="text-muted" />
        <span className="shrink-0 text-fg underline-offset-2 group-hover/file-row:underline">{basename(file.path)}</span>
        {folder ? <span className="min-w-0 truncate text-muted">{folder}</span> : null}
        {file.created ? <span className="shrink-0 text-muted">{t('chat.changes.new')}</span> : null}
        <LineCounts added={file.added} removed={file.removed} className="ms-auto shrink-0" />
      </button>
      {local ? (
        <Tooltip label={SHOW_IN_FOLDER} side="top">
          <button type="button" aria-label={SHOW_IN_FOLDER} onClick={() => void native().showInFolder(file.path)} className="ab-pill flex size-6 shrink-0 items-center justify-center rounded-md text-muted opacity-0 group-hover/file-row:opacity-100 hover:text-fg focus-visible:opacity-100">
            <Icon icon={FolderOpen} size={14} />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

export function ChangesCard({ files, cwd }: { files: FileChange[]; cwd?: string }) {
  const t = useT();
  const local = !useRemoteComputer();
  const [open, setOpen] = useState(false);
  const total = files.reduce((sum, f) => ({ added: sum.added + f.added, removed: sum.removed + f.removed }), { added: 0, removed: 0 });
  const more = files.length - LISTED;
  return (
    <div className="mt-2 mb-1 overflow-hidden rounded-card border border-border-subtle dark:border-[color-mix(in_srgb,var(--ab-border-subtle)_55%,transparent)]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 bg-[color-mix(in_srgb,var(--ab-user-bubble)_40%,transparent)] px-3 py-1.5 text-start text-copy"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon icon={FileEdit} size={14} className="text-muted/70" />
          <span className="min-w-0">
            <span className="block truncate text-fg/92">{tn('chat.changes.edited', files.length)}</span>
            {total.added || total.removed ? <span className="block tabular-nums"><LineCounts {...total} /></span> : null}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center justify-center rounded-md p-1 text-muted/70 dark:text-muted/50">
          <FoldChevron open={open} className="text-inherit" />
        </span>
      </button>
      <FoldRegion open={open}>
        {files.slice(0, LISTED).map((f) => <ChangedFile key={f.path} file={f} workspace={cwd} local={local} />)}
        {more > 0 ? <div className="border-t border-border-subtle px-3 py-1.5 text-ui text-muted">{t('chat.changes.andMore', { count: more })}</div> : null}
      </FoldRegion>
    </div>
  );
}
