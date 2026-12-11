// All workflows on the board's top left: every workflow to switch to, and this one's actions.
import type { Workflow, WorkflowRun } from '@appubot/protocol';
import { ChevronDown, Copy, FlaskConical, LayoutGrid, Pause, Pencil, Play, Plus, Trash2 } from '../../components/ui/icons';
import { Icon, Menu, StatusDot, type MenuItems } from '../../components/ui';
import { confirm } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { createWorkflow, deleteWorkflow } from './workflowsClient';

/** a run's outcome as a status dot's tone */
export const RUN_TONE: Record<WorkflowRun['status'], 'online' | 'busy' | 'idle' | 'error' | 'warn'> = {
  queued: 'idle', running: 'busy', waiting: 'warn', done: 'online', failed: 'error', stopped: 'idle', declined: 'idle',
};

/** All workflows on the board's top left: every workflow to switch to, and this one's actions */
export function Switcher({ workflow: w, blank, readOnly = false, onDeleted, onSave, onRename, list, onPick, onNew, onDryRun, canRun, hasSchedule }: {
  workflow: Workflow; blank: boolean; readOnly?: boolean; onDeleted: (id: string) => void; onSave: (patch: { enabled?: boolean }) => void; onRename: () => void; list: Workflow[]; onPick: (id: string) => void; onNew: () => void; onDryRun: () => void; canRun: boolean; hasSchedule: boolean;
}) {
  const t = useT();
  const duplicate = async () => {
    const copy = await createWorkflow({ name: t('workflows.copyOf', { name: w.name }), enabled: false, nodes: w.nodes, edges: w.edges, annotations: w.annotations, strokes: w.strokes });
    if (copy) onPick(copy.id);
  };
  const remove = () => confirm({ title: t('workflows.deleteTitle', { name: w.name }), body: '', confirmLabel: t('common.delete'), danger: true, onConfirm: () => deleteWorkflow(w.id).then(() => onDeleted(w.id)) });
  const items: MenuItems = [
    ...list.map((x) => ({
      label: x.name,
      current: x.id === w.id,
      checked: x.id === w.id,
      leading: <StatusDot tone={x.lastRun ? RUN_TONE[x.lastRun.status] : 'idle'} />,
      onSelect: () => onPick(x.id),
    })),
  ];
  // a workflow that can't be changed here lists the others, without this one's actions
  const actions: MenuItems = [
    'separator',
    { label: t('workflows.new'), icon: Plus, onSelect: onNew },
    { label: t('workflows.rename'), icon: Pencil, onSelect: onRename },
    ...(blank ? [] : [{ label: t('workflows.duplicate'), icon: Copy, onSelect: () => void duplicate() }]),
    { label: t('workflows.dryRun'), icon: FlaskConical, disabled: !canRun, onSelect: onDryRun },
    ...(hasSchedule ? [{ label: w.enabled ? t('workflows.pause') : t('workflows.resume'), icon: w.enabled ? Pause : Play, onSelect: () => onSave({ enabled: !w.enabled }) }] : []),
    ...(blank ? [] : ['separator' as const, { label: t('common.delete'), icon: Trash2, danger: true, onSelect: remove }]),
  ];
  return (
    <div data-hud className="absolute left-2 top-2 z-10">
      <Menu
        align="start"
        scrollAfter={10}
        items={readOnly ? items : [...items, ...actions]}
        trigger={(p) => (
          <button {...p} type="button" aria-label={t('workflows.switch')} className="wf-switch">
            <Icon icon={LayoutGrid} size={16} className="text-[var(--wf-fg-2)]" />
            {t('workflows.all')}
            <span className="tabular-nums text-[var(--wf-muted)]">{list.length}</span>
            <Icon icon={ChevronDown} size={14} className="text-[var(--wf-muted)]" />
          </button>
        )}
      />
    </div>
  );
}
