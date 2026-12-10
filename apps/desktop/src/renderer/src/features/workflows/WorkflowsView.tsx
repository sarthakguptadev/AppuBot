// Workflows: lists of steps that run on their own (protocol workflows.ts), in the chat's place. The workflows on the
// left, the one picked on the right: its name, On, Dry run and Run now, then its Steps (what starts it and each step,
// edited in place and saved as typed) or its Runs. Running one shows its run as it goes.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Workflow, WorkflowStep, WorkflowTrigger } from '@appubot/protocol';
import { cronToHuman } from '@appubot/chat-core';
import { Copy, FlaskConical, MoreHorizontal, Play, Plus, Trash2, Workflow as WorkflowIcon } from '../../components/ui/icons';
import { Button, EmptyState, Menu, ROW_ON, SettingsSegmented, StatusDot, Switch, Tooltip, cn } from '../../components/ui';
import { PAGE_ROW, PageStrip } from '../../components/layout/PageHeader';
import { useRemembered } from '../../lib/remembered';
import { confirm } from '../../lib/actions';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { StepsEditor, TriggerCard } from './StepsEditor';
import { RUN_TONE, RunsList } from './RunsList';
import { WORKFLOWS_KEY, createWorkflow, deleteWorkflow, loadRuns, loadWorkflows, runWorkflow, saveWorkflow, useRuns } from './workflowsClient';

type Tab = 'steps' | 'runs';
/** what the page shows, kept while the app runs */
let kept: { id: string | null; tab: Tab } = { id: null, tab: 'steps' };
/** edits wait this long for more before they are saved */
const SAVE_MS = 450;

export function WorkflowsView() {
  const t = useT();
  const { data, failed } = useRemembered<Workflow[]>(WORKFLOWS_KEY, loadWorkflows);
  const list = useMemo(() => [...(data ?? [])].sort((a, b) => a.createdAt - b.createdAt), [data]);
  const [picked, setPicked] = useState<string | null>(kept.id);
  const current = list.find((w) => w.id === picked) ?? list[0];
  const pick = (id: string) => { kept = { ...kept, id }; setPicked(id); };
  const bots = useStore((s) => s.bots);

  const make = async () => {
    const w = await createWorkflow({ steps: bots[0] ? [{ id: `wfs_${Date.now().toString(36)}`, kind: 'ask', botId: bots[0].id, prompt: '', passPrevious: true, retries: 0, onFail: 'stop' }] : [] });
    if (w) { kept = { id: w.id, tab: 'steps' }; setPicked(w.id); }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageStrip title={t('workflows.title')} />
      {list.length ? (
        <div className="mx-auto flex min-h-0 w-full max-w-[1180px] flex-1 gap-6 px-6 pb-6">
          <aside aria-label={t('workflows.title')} className="flex w-[264px] shrink-0 flex-col gap-2 overflow-y-auto pt-1">
            <Button variant="secondary" size="md" icon={Plus} onClick={() => void make()} className="w-full justify-center">{t('workflows.new')}</Button>
            <ul className="flex flex-col gap-0.5">
              {list.map((w) => <ListRow key={w.id} workflow={w} on={w.id === current?.id} onPick={() => pick(w.id)} />)}
            </ul>
          </aside>
          {current ? <Pane key={current.id} workflow={current} /> : null}
        </div>
      ) : data || failed ? (
        <EmptyState icon={WorkflowIcon} title={t('workflows.empty')} className="py-28" action={<Button variant="primary" icon={Plus} onClick={() => void make()}>{t('workflows.new')}</Button>} />
      ) : null}
    </div>
  );
}

/** what starts it, in words */
export function triggerText(w: Pick<Workflow, 'trigger' | 'enabled'>, t: (k: string) => string): string {
  if (w.trigger.kind === 'manual') return t('workflows.trigger.manual');
  return w.enabled ? cronToHuman(w.trigger.cron) : t('workflows.off');
}

function ListRow({ workflow: w, on, onPick }: { workflow: Workflow; on: boolean; onPick: () => void }) {
  const t = useT();
  return (
    <li>
      <button type="button" onClick={onPick} aria-current={on || undefined} className={cn(PAGE_ROW, 'gap-2.5', on && ROW_ON, on && 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]')}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-copy font-medium text-fg">{w.name}</span>
          <span className="block truncate text-note text-muted">{triggerText(w, t)}</span>
        </span>
        {w.lastRun ? <StatusDot tone={RUN_TONE[w.lastRun.status]} title={t(`workflows.status.${w.lastRun.status}`)} /> : null}
      </button>
    </li>
  );
}

interface Draft { name: string; enabled: boolean; trigger: WorkflowTrigger; steps: WorkflowStep[] }
const draftOf = (w: Workflow): Draft => ({ name: w.name, enabled: w.enabled, trigger: w.trigger, steps: w.steps });

function Pane({ workflow: w }: { workflow: Workflow }) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const [tab, setTabState] = useState<Tab>(kept.tab);
  const setTab = (x: Tab) => { kept = { ...kept, tab: x }; setTabState(x); };
  const [draft, setDraft] = useState<Draft>(() => draftOf(w));
  const [openRun, setOpenRun] = useState<string | null>(null);
  const runs = useRuns((s) => s.byWorkflow[w.id]);
  const pending = useRef<Partial<Draft>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { void loadRuns(w.id); }, [w.id]);
  // the computer's copy wins while nothing typed here waits to be saved
  useEffect(() => { if (!timer.current) setDraft(draftOf(w)); }, [w]);
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length) void saveWorkflow(w.id, patch);
  };
  useEffect(() => () => flush(), []);
  const edit = (p: Partial<Draft>, now = false) => {
    setDraft((d) => ({ ...d, ...p }));
    pending.current = { ...pending.current, ...p };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, now ? 0 : SAVE_MS);
  };

  const run = async (dry: boolean) => {
    flush();
    const r = await runWorkflow(w.id, dry);
    if (r) { setTab('runs'); setOpenRun(r.id); }
  };
  const duplicate = async () => {
    const copy = await createWorkflow({ name: t('workflows.copyOf', { name: draft.name }), enabled: false, trigger: draft.trigger, steps: draft.steps });
    if (copy) kept = { ...kept, id: copy.id };
  };
  const remove = () => confirm({ title: t('workflows.deleteTitle', { name: draft.name }), body: '', confirmLabel: t('common.delete'), danger: true, onConfirm: () => deleteWorkflow(w.id) });

  return (
    <section aria-label={draft.name} className="flex min-w-0 flex-1 flex-col overflow-y-auto pt-1">
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 pb-10">
        <div className="flex items-center gap-2">
          <input
            aria-label={t('workflows.name')}
            value={draft.name}
            maxLength={80}
            onChange={(e) => edit({ name: e.target.value })}
            onBlur={() => { if (!draft.name.trim()) edit({ name: w.name }, true); }}
            className="squircle min-w-0 flex-1 rounded-control bg-transparent px-2 py-1 text-lead font-semibold text-fg outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]"
          />
          {draft.trigger.kind === 'schedule' ? (
            <Tooltip label={t('workflows.on')}>
              <span className="flex items-center"><Switch checked={draft.enabled} onChange={(enabled) => edit({ enabled }, true)} label={t('workflows.on')} /></span>
            </Tooltip>
          ) : null}
          <Button variant="secondary" size="md" icon={FlaskConical} disabled={!draft.steps.length} onClick={() => void run(true)}>{t('workflows.dryRun')}</Button>
          <Button variant="primary" size="md" icon={Play} disabled={!draft.steps.length} onClick={() => void run(false)}>{t('workflows.runNow')}</Button>
          <Menu
            align="end"
            items={[
              { label: t('workflows.duplicate'), icon: Copy, onSelect: () => void duplicate() },
              'separator',
              { label: t('common.delete'), icon: Trash2, danger: true, onSelect: remove },
            ]}
            trigger={(p) => <Button {...p} variant="ghost" size="icon" icon={MoreHorizontal} aria-label={t('workflows.more')} className="rounded-full" />}
          />
        </div>
        <div className="flex">
          <SettingsSegmented<Tab> label={t('workflows.title')} value={tab} onChange={setTab} options={[{ value: 'steps', label: t('workflows.steps') }, { value: 'runs', label: t('workflows.runs') }]} />
        </div>
        {tab === 'steps' ? (
          <div className="flex flex-col">
            <TriggerCard trigger={draft.trigger} enabled={draft.enabled} onChange={(trigger) => edit({ trigger })} />
            <StepsEditor steps={draft.steps} bots={bots} onChange={(steps) => edit({ steps })} />
          </div>
        ) : (
          <RunsList runs={runs} bots={bots} open={openRun} onOpen={setOpenRun} />
        )}
      </div>
    </section>
  );
}
