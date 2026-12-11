// What made a result: a step's settings as they were when the picked run reached it (the bot, the task as it was sent,
// its retries, time limit and what happens if it fails), and what came into it from the steps before, each copyable.
// Use these settings puts them back on the step.
import { useRef, useState } from 'react';
import type { Bot, WorkflowNode, WorkflowRun } from '@appubot/protocol';
import { feedsOf } from '@appubot/chat-core';
import { Copy, SlidersHorizontal } from '../../components/ui/icons';
import { Icon, Popover, Tooltip } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { Tip } from './Hud';

type AgentNode = Extract<WorkflowNode, { kind: 'agent' }>;

/** the settings of an agent step a result came from, as a patch for the step now; none when they're already in use */
export function settingsOf(was: AgentNode, now: AgentNode): Partial<AgentNode> | undefined {
  const patch: Partial<AgentNode> = { botId: was.botId, task: was.task, retries: was.retries, timeoutMin: was.timeoutMin, onFail: was.onFail };
  const same = (Object.keys(patch) as (keyof AgentNode)[]).every((k) => patch[k] === now[k]);
  return same ? undefined : patch;
}

/** the step `id` as run `run` had it, its try there, and what came into it */
export function resultSource(run: WorkflowRun, id: string) {
  const i = run.nodes.findIndex((n) => n.id === id);
  const node = run.nodes[i];
  const step = run.stepRuns[i];
  const inputs = feedsOf(run.edges, id).flatMap((from) => {
    const j = run.nodes.findIndex((n) => n.id === from);
    const out = run.stepRuns[j]?.output;
    return j >= 0 && out ? [{ id: from, node: run.nodes[j]!, text: out }] : [];
  });
  return node && step ? { node, step, inputs } : undefined;
}

function Block({ title, value }: { title: string; value: string }) {
  const t = useT();
  return (
    <section className="wf-set-block">
      <div className="wf-set-block-head">
        <h3>{title}</h3>
        <Tooltip label={t('workflows.copy')}><button type="button" aria-label={t('workflows.copy')} className="wf-icon-btn" onClick={() => void navigator.clipboard.writeText(value)}><Icon icon={Copy} size={14} /></button></Tooltip>
      </div>
      <p>{value}</p>
    </section>
  );
}

export function StepSettings({ run, node, bots, locked, when, onUse }: {
  /** the run the shown result came from */
  run: WorkflowRun;
  node: AgentNode;
  bots: Bot[];
  locked: boolean;
  /** the result's name and time, under the title */
  when: string;
  onUse: (patch: Partial<AgentNode>) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const src = resultSource(run, node.id);
  if (!src || src.node.kind !== 'agent') return null;
  const was = src.node;
  const patch = settingsOf(was, node);
  const name = (n: WorkflowNode) => n.name?.trim() || t(`workflows.kind.${n.kind}`);
  const facts: [string, string][] = [
    [t('workflows.field.agent'), bots.find((b) => b.id === was.botId)?.name ?? t('workflows.botGone')],
    [t('workflows.field.retries'), String(was.retries)],
    ...(was.timeoutMin ? [[t('workflows.field.timeout'), `${was.timeoutMin} ${t('workflows.minutes')}`] as [string, string]] : []),
    [t('workflows.field.onFail'), t(`workflows.onFail.${was.onFail}`)],
  ];
  return (
    <>
      <Tip label={t('workflows.stepSettings')}>
        <button ref={anchor} type="button" aria-label={t('workflows.stepSettings')} aria-haspopup="dialog" aria-expanded={open} className="wf-bar-action" onClick={() => setOpen((o) => !o)}>
          <Icon icon={SlidersHorizontal} size={16} />
        </button>
      </Tip>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} side="top" align="start" label={t('workflows.stepSettings')} className="wf-set w-[320px] rounded-card">
        <header className="wf-set-head">
          <h2>{t('workflows.stepSettings')}</h2>
          <span>{when}</span>
        </header>
        <dl className="wf-set-facts">
          {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        {src.step.sent || was.task ? <Block title={t('workflows.field.task')} value={src.step.sent ?? was.task} /> : null}
        {src.inputs.length ? (
          <section className="wf-set-inputs">
            <h3>{t('workflows.settings.inputs')}</h3>
            {src.inputs.map((x) => <Block key={x.id} title={name(x.node)} value={x.text} />)}
          </section>
        ) : null}
        <button type="button" className="wf-set-use" disabled={locked || !patch} onClick={() => { if (patch) { onUse(patch); setOpen(false); } }}>{t('workflows.settings.use')}</button>
      </Popover>
    </>
  );
}
