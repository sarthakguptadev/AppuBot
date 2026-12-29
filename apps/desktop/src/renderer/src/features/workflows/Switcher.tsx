// All workflows on the board's top left: the folders (each opening to its workflows, with Rename folder and Delete
// folder), the workflows in none (a check on the one on screen, its step count or Paused at the end), New workflow,
// Import, then this one's actions: Version history, Rename, Move to folder, Pause or Resume, Duplicate, Export, Dry run
// and Delete workflow. A rename here, and naming a new folder, happen in place of the button.
import { useEffect, useRef, useState } from 'react';
import { isLiveRun, newId, type Workflow, type WorkflowRun, type WorkflowVersionInfo } from '@appubot/protocol';
import { NO_FOLDERS, folderOf } from '@appubot/chat-core';
import { Check, ChevronDown, Copy, Download, FlaskConical, Folder, FolderInput, FolderOpen, FolderPlus, History, LayoutGrid, Pause, Pencil, PenLine, Play, Plus, Trash2, Upload } from '../../components/ui/icons';
import { Icon, Menu, type MenuItem, type MenuItems } from '../../components/ui';
import { dismissToast, pushToast } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { IS_WEB } from '../../lib/platform';
import { useRemembered } from '../../lib/remembered';
import { tn, useT } from '../../lib/i18n';
import { runTime } from './Hud';
import { VERSION_NOTE } from './Versions';
import { useWorkflowAccess } from './access';
import { FOLDERS_KEY, asFolders, changeFolders, createWorkflow, loadFolders, useRuns } from './workflowsClient';

/** a run's outcome as a status dot's tone */
export const RUN_TONE: Record<WorkflowRun['status'], 'online' | 'busy' | 'idle' | 'error' | 'warn'> = {
  queued: 'idle', running: 'busy', waiting: 'warn', done: 'online', failed: 'error', stopped: 'idle', declined: 'idle',
};

/** kinds that are notes on the board, not steps */
const NOT_STEPS = new Set(['text', 'note', 'shape']);
export const stepCount = (w: Pick<Workflow, 'nodes'>): number => w.nodes.filter((n) => !NOT_STEPS.has(n.kind)).length;
/** a trigger that starts runs by itself (a schedule, or a message coming in): what Pause stops */
export const startsItself = (nodes: Workflow['nodes']): boolean => nodes.some((n) => n.kind === 'trigger' && n.trigger.type !== 'manual');
export const isPaused = (w: Pick<Workflow, 'enabled' | 'nodes'>): boolean => !w.enabled && startsItself(w.nodes);

type Edit = { kind: 'workflow'; value: string } | { kind: 'folder'; id: string; value: string; before: string };

export function Switcher({ workflow: w, blank, onSave, onDelete, list, onPick, onNew, onDryRun, canRun, selfStarting, readOnly: lockedHere = false, versions = [], viewing = null, versionsDisabled = false, onVersion, onExport, onImport }: {
  workflow: Workflow; blank: boolean; onSave: (patch: { name?: string; enabled?: boolean }) => void; onDelete: () => void; list: Workflow[];
  onPick: (id: string) => void; onNew: () => void; onDryRun: () => void; canRun: boolean; selfStarting: boolean; readOnly?: boolean;
  /** the saved versions (newest first), the one on screen (null: the live board), and opening one (null: back to live) */
  versions?: WorkflowVersionInfo[]; viewing?: string | null; versionsDisabled?: boolean; onVersion?: (id: string | null) => void;
  onExport?: () => void; onImport?: () => void;
}) {
  const t = useT();
  const access = useWorkflowAccess();
  const readOnly = lockedHere || access.readOnly;
  const { data } = useRemembered<unknown>(FOLDERS_KEY, loadFolders);
  const folders = asFolders(data) ?? NO_FOLDERS;
  const runs = useRuns((s) => s.byWorkflow);
  const [edit, setEdit] = useState<Edit | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const failed = () => pushToast({ title: t('workflows.folders.failed'), level: 'error' });
  const folder = (a: Parameters<typeof changeFolders>[0]) => void changeFolders(a).then((ok) => { if (!ok) failed(); });

  const duplicate = async () => {
    const copy = await createWorkflow({ name: t('workflows.copyOf', { name: w.name }), enabled: false, nodes: w.nodes, edges: w.edges, groups: w.groups, annotations: w.annotations, strokes: w.strokes });
    if (copy) onPick(copy.id);
  };
  // its name field opens once the computer has the folder (a create it refused leaves nothing to rename)
  const newFolder = async () => {
    const id = newId('wff');
    const name = t('workflows.folders.new');
    if (!(await changeFolders({ type: 'create', id, name, ...(blank ? {} : { workflowIds: [w.id] }) }))) { failed(); return; }
    setEdit({ kind: 'folder', id, value: name, before: name });
  };
  // a deleted folder can be brought back from its notice, with the workflows that were in it
  const deleteFolder = async (f: { id: string; name: string }) => {
    const ids = inFolder(f.id).map((x) => x.id);
    if (!(await changeFolders({ type: 'delete', folderId: f.id }))) { failed(); return; }
    const toast = newId('t');
    const undo = () => folder({ type: 'create', id: f.id, name: f.name, ...(ids.length ? { workflowIds: ids } : {}) });
    pushDone({ id: toast, title: t('workflows.deletedName', { name: f.name }), level: 'info', actions: [{ label: t('workflows.undo'), primary: true, onClick: () => { dismissToast(toast); undo(); } }] }, undo);
  };
  const endEdit = (keep: boolean) => {
    const e = edit;
    if (!e) return;
    setEdit(null);
    const v = e.value.trim();
    if (e.kind === 'workflow') { if (keep && v && v !== w.name) onSave({ name: v }); }
    else if (keep && v && v !== e.before) folder({ type: 'rename', folderId: e.id, name: v });
    requestAnimationFrame(() => button.current?.focus());
  };

  const current = folderOf(folders, w.id);
  const mark = (on: boolean) => <span className="grid size-4 shrink-0 place-items-center">{on ? <Icon icon={Check} size={14} /> : null}</span>;
  const meta = (text: string) => <span className="ms-4 shrink-0 text-note text-muted">{text}</span>;
  const inFolder = (id: string | null) => list.filter((x) => folderOf(folders, x.id) === id);
  // with no tab to show it (the web), the list says which workflow is running
  const running = (x: Workflow) => { const last = runs[x.id]?.[0] ?? x.lastRun; return IS_WEB && !!last && isLiveRun(last); };
  const row = (x: Workflow): Omit<MenuItem, 'items' | 'more'> => ({
    label: x.name,
    current: x.id === w.id,
    leading: mark(x.id === w.id),
    hint: <span className="ms-4 shrink-0 text-note text-muted tabular-nums">{running(x) ? t('workflows.tabs.running') : isPaused(x) ? t('workflows.paused') : tn('workflows.steps', stepCount(x))}</span>,
    onSelect: () => onPick(x.id),
  });
  const items: MenuItems = [
    ...folders.folders.map((f): MenuItem => {
      const rows = inFolder(f.id);
      return {
        label: f.name,
        icon: current === f.id ? FolderOpen : Folder,
        hint: <span className="ms-4 shrink-0 text-note text-muted tabular-nums">{rows.length}</span>,
        onSelect: () => {},
        items: [
          ...(rows.length ? rows.map(row) : [{ label: t('workflows.folders.empty'), disabled: true, onSelect: () => {} }]),
          ...(!readOnly ? [
            { label: t('workflows.folders.rename'), icon: PenLine, onSelect: () => setEdit({ kind: 'folder', id: f.id, value: f.name, before: f.name }) },
            { label: t('workflows.folders.delete'), icon: Trash2, danger: true, onSelect: () => void deleteFolder(f) },
          ] : []),
        ],
      };
    }),
    ...inFolder(null).filter((x) => x.id !== w.id || !blank).map(row),
    ...(blank ? [row(w)] : []),
    ...(!readOnly ? [
      { label: t('workflows.new'), icon: Plus, onSelect: onNew },
      ...(onImport ? [{ label: t('workflows.import'), icon: Upload, onSelect: onImport }] : []),
      'separator' as const,
      ...(versions.length && onVersion ? [{
        label: t('workflows.versions.title'), icon: History, disabled: versionsDisabled, onSelect: () => {},
        items: [
          { label: t('workflows.versions.current'), current: viewing === null, leading: mark(viewing === null), hint: meta(t('workflows.versions.live')), onSelect: () => onVersion(null) },
          ...versions.map((v) => ({ label: runTime(t, v.at), current: viewing === v.id, leading: mark(viewing === v.id), hint: meta(t(VERSION_NOTE[v.kind])), onSelect: () => onVersion(v.id) })),
        ],
      }] : []),
      { label: t('workflows.rename'), icon: Pencil, onSelect: () => setEdit({ kind: 'workflow', value: w.name }) },
      ...(!blank ? [{
        label: t('workflows.folders.move'), icon: FolderInput, onSelect: () => {},
        items: [
          ...folders.folders.map((f) => ({ label: f.name, icon: current === f.id ? Check : Folder, current: current === f.id, onSelect: () => folder({ type: 'place', workflowIds: [w.id], folderId: f.id }) })),
          { label: t('workflows.folders.none'), icon: current === null ? Check : Folder, current: current === null, onSelect: () => folder({ type: 'place', workflowIds: [w.id], folderId: null }) },
          { label: t('workflows.folders.new'), icon: FolderPlus, onSelect: () => void newFolder() },
        ],
      }] : []),
      ...(selfStarting ? [{ label: w.enabled ? t('workflows.pause') : t('workflows.resume'), icon: w.enabled ? Pause : Play, onSelect: () => onSave({ enabled: !w.enabled }) }] : []),
      ...(!blank ? [{ label: t('workflows.duplicate'), icon: Copy, onSelect: () => void duplicate() }] : []),
      ...(!blank && onExport ? [{ label: t('workflows.export'), icon: Download, onSelect: onExport }] : []),
      { label: t('workflows.dryRun'), icon: FlaskConical, disabled: !canRun, onSelect: onDryRun },
      ...(!blank ? [{ label: t('workflows.deleteWorkflow'), icon: Trash2, danger: true, onSelect: onDelete }] : []),
    ] : []),
  ];

  return (
    <div data-hud className="wf-corner absolute left-2 top-2 z-10">
      {edit ? (
        <CornerField
          label={edit.kind === 'workflow' ? t('workflows.name') : t('workflows.folders.name')}
          value={edit.value}
          maxLength={edit.kind === 'workflow' ? 160 : 80}
          onChange={(value) => setEdit({ ...edit, value })}
          onEnd={endEdit}
        />
      ) : (
        <Menu
          align="start"
          scrollAfter={16}
          className="max-w-[min(400px,calc(100vw-16px))]"
          items={items}
          label={t('workflows.switch')}
          trigger={(p) => (
            <button {...p} ref={button} type="button" aria-label={t('workflows.switch')} className="wf-switch">
              <Icon icon={LayoutGrid} size={16} className="text-[var(--wf-fg-2)]" />
              <span className="wf-switch-all">{t('workflows.all')}</span>
              <span className="wf-switch-all tabular-nums text-[var(--wf-muted)]">{list.length}</span>
              <Icon icon={ChevronDown} size={14} className="text-[var(--wf-muted)]" />
            </button>
          )}
        />
      )}
      {IS_WEB && edit?.kind !== 'workflow' ? (
        <button type="button" disabled={readOnly} title={w.name} onClick={() => setEdit({ kind: 'workflow', value: w.name })} className="wf-corner-name">
          <span className="truncate">{w.name}</span>
        </button>
      ) : null}
    </div>
  );
}

/** a name typed in place of the button: Enter or leaving keeps it, Esc puts it back */
function CornerField({ label, value, maxLength, onChange, onEnd }: { label: string; value: string; maxLength: number; onChange: (v: string) => void; onEnd: (keep: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { queueMicrotask(() => { ref.current?.focus(); ref.current?.select(); }); }, []);
  return (
    <input
      ref={ref}
      aria-label={label}
      spellCheck={false}
      value={value}
      maxLength={maxLength}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        onEnd(e.key === 'Enter');
      }}
      onBlur={() => onEnd(true)}
      className="wf-switch wf-switch-name"
    />
  );
}
