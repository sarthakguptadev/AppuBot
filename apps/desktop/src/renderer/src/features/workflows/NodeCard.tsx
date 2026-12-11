// A step's card on the board: its kind's tile and its name (edited in place), its run button and how it stands, the
// fields its kind has, the settings rows, its newest result, and its ports. Kinds: a trigger (by hand or on a
// schedule), a prompt, an agent step (a bot and its task), an approval, an output and a wait.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { WORKFLOW_PORTS, WORKFLOW_RETRIES_MAX, type Bot, type WorkflowNode, type WorkflowStepRun } from '@appubot/protocol';
import { cronToHuman, nodeSize, workflowNodeProblem } from '@appubot/chat-core';
import { Bot as BotIcon, Check, CheckCircle2, ChevronDown, Copy, ExternalLink, Hourglass, MessageSquareText, Play, RotateCcw, Send, Square, UserCheck, X, XCircle, Zap } from '../../components/ui/icons';
import type { IconComponent } from '../../components/ui/icons';
import { BotAvatar, Icon, Menu, Spinner, Tooltip, cn } from '../../components/ui';
import { openThread } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { DEFAULT_SCHED, SchedulePicker, cronOf, schedFrom, type SchedState } from '../routines/SchedulePicker';
import { PORT_TOP } from './geometry';

export const KIND_ICON: Record<WorkflowNode['kind'], IconComponent> = {
  trigger: Zap, prompt: MessageSquareText, agent: BotIcon, approval: UserCheck, output: Send, wait: Hourglass,
};

type Patch = Partial<WorkflowNode>;
export interface NodeRun {
  /** the step's part of the run on screen */
  step?: WorkflowStepRun;
  runId?: string;
  /** that run is still going */
  live: boolean;
}

export function NodeCard({ node: n, run, selected, readOnly, hasInput, bots, connecting, onChange, onHeaderDown, onPortDown, onPortUp, onRun, onStop, onRetry, onAnswer, onFocusNode }: {
  node: WorkflowNode;
  run: NodeRun;
  selected: boolean;
  /** a past run is on screen: nothing can be changed */
  readOnly: boolean;
  hasInput: boolean;
  bots: Bot[];
  connecting: boolean;
  onChange: (p: Patch) => void;
  onHeaderDown: (e: ReactPointerEvent) => void;
  onPortDown: (side: 'in' | 'out', e: ReactPointerEvent) => void;
  onPortUp: (side: 'in' | 'out') => void;
  onRun: () => void;
  onStop: () => void;
  onRetry: () => void;
  onAnswer: (approve: boolean, note?: string) => void;
  onFocusNode: () => void;
}) {
  const t = useT();
  const size = nodeSize(n);
  const ports = WORKFLOW_PORTS[n.kind];
  const s = run.step;
  const status = s?.status;
  const botName = (id: string) => bots.find((b) => b.id === id)?.name;
  const problem = workflowNodeProblem(n, botName, hasInput);
  const locked = readOnly || !!n.locked;
  const fixedHeight = n.kind === 'prompt' || n.kind === 'agent';
  return (
    <div
      role="group"
      aria-label={n.name?.trim() || t(`workflows.kind.${n.kind}`)}
      data-node={n.id}
      data-selected={selected}
      data-status={status}
      data-invalid={status === 'failed'}
      className="wf-node"
      style={{ left: n.x, top: n.y, width: size.w, ...(fixedHeight ? { minHeight: size.h } : {}) }}
      onFocus={onFocusNode}
    >
      <div className="flex h-8 items-center gap-2 ps-0.5" onPointerDown={onHeaderDown}>
        <span className="squircle grid size-7 shrink-0 place-items-center rounded-[8px] bg-[var(--wf-raised)] text-[var(--wf-fg-2)] shadow-[0_0_0_1px_var(--wf-ring)]">
          <Icon icon={KIND_ICON[n.kind]} size={14} />
        </span>
        <input
          aria-label={t('workflows.stepName')}
          value={n.name ?? ''}
          placeholder={t(`workflows.kind.${n.kind}`)}
          readOnly={locked}
          maxLength={160}
          onChange={(e) => onChange({ name: e.target.value || undefined })}
          onPointerDown={(e) => { if (document.activeElement !== e.currentTarget) e.preventDefault(); }}
          onDoubleClick={(e) => { if (!locked) (e.currentTarget as HTMLInputElement).focus(); }}
          className="min-w-0 flex-1 cursor-default truncate bg-transparent text-[13px] font-medium text-[var(--wf-fg)] outline-none placeholder:text-[var(--wf-fg)] focus:cursor-text"
        />
        <StepStatus step={s} live={run.live} />
        <RunButton node={n} step={s} live={run.live} problem={readOnly ? null : problem} locked={!!n.locked} readOnly={readOnly} onRun={onRun} onStop={onStop} onRetry={onRetry} />
      </div>
      <Body node={n} bots={bots} locked={locked} onChange={onChange} />
      {status === 'waiting' && n.kind === 'approval' && run.live && !readOnly ? <Answer onAnswer={onAnswer} /> : null}
      {s?.answer && n.kind === 'approval' ? <AnswerLine step={s} /> : null}
      <Result node={n} step={s} />
      {ports.input ? <Port side="in" connecting={connecting} onDown={onPortDown} onUp={onPortUp} /> : null}
      {ports.output ? <Port side="out" connecting={connecting} width={size.w} onDown={onPortDown} onUp={onPortUp} /> : null}
    </div>
  );
}

function Port({ side, width = 0, connecting, onDown, onUp }: { side: 'in' | 'out'; width?: number; connecting: boolean; onDown: (side: 'in' | 'out', e: ReactPointerEvent) => void; onUp: (side: 'in' | 'out') => void }) {
  const t = useT();
  const [hot, setHot] = useState(false);
  return (
    <span
      role="button"
      aria-label={t(side === 'in' ? 'workflows.port.in' : 'workflows.port.out')}
      data-port={side}
      data-hot={hot && connecting}
      className="wf-port"
      style={{ left: side === 'in' ? 0 : width, top: PORT_TOP }}
      onPointerDown={(e) => { e.stopPropagation(); onDown(side, e); }}
      onPointerUp={() => onUp(side)}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => setHot(false)}
    />
  );
}

/** how long a step has been going, then its time for a moment once it ends; a check or a cross once it has */
function StepStatus({ step, live }: { step?: WorkflowStepRun; live: boolean }) {
  const t = useT();
  const [now, setNow] = useState(Date.now());
  const running = step?.status === 'running' && live;
  const ended = step?.endedAt;
  const fresh = !!ended && Date.now() - ended < 1800;
  useEffect(() => {
    if (!running && !fresh) return;
    const id = setInterval(() => setNow(Date.now()), running ? 1000 : 1800);
    return () => clearInterval(id);
  }, [running, fresh]);
  if (!step) return null;
  if (running && step.startedAt) return <span className="text-[11px] tabular-nums text-[var(--wf-muted)]">{Math.max(0, Math.round((now - step.startedAt) / 1000))}s</span>;
  if (step.status === 'done' && step.startedAt && ended && now - ended < 1800) return <span className="text-[11px] tabular-nums text-[var(--wf-muted)]">{Math.max(0, Math.round((ended - step.startedAt) / 1000))}s</span>;
  if (step.status === 'done') return <Tooltip label={t('workflows.status.done')}><span className="grid text-[var(--wf-success)]"><Icon icon={CheckCircle2} size={14} /></span></Tooltip>;
  if (step.status === 'failed') return <Tooltip label={step.attempts.at(-1)?.error ?? t('workflows.status.failed')}><span className="grid text-[var(--wf-danger)]"><Icon icon={XCircle} size={14} /></span></Tooltip>;
  if (step.status === 'waiting' && live) return <span className="text-[11px] text-[var(--wf-muted)]">{t('workflows.status.waiting')}</span>;
  return null;
}

function RunButton({ node: n, step, live, problem, locked, readOnly, onRun, onStop, onRetry }: { node: WorkflowNode; step?: WorkflowStepRun; live: boolean; problem: string | null; locked: boolean; readOnly: boolean; onRun: () => void; onStop: () => void; onRetry: () => void }) {
  const t = useT();
  if (readOnly) return null;
  const going = live && (step?.status === 'running' || step?.status === 'waiting');
  const queued = live && step?.status === 'pending';
  const failed = step?.status === 'failed' || step?.status === 'stopped';
  const btn = 'grid size-7 shrink-0 place-items-center rounded-full text-[var(--wf-fg-2)] hover:bg-[var(--wf-hover)] hover:text-[var(--wf-fg)] disabled:opacity-40 disabled:hover:bg-transparent';
  if (going) return <Tooltip label={t('workflows.stop')}><button type="button" aria-label={t('workflows.stop')} className={cn(btn, 'group')} onClick={onStop}><span className="group-hover:hidden"><Spinner size={14} /></span><Icon icon={Square} size={12} className="hidden group-hover:block" /></button></Tooltip>;
  if (queued) return <Tooltip label={t('workflows.status.queued')}><span className={btn}><Spinner size={14} className="opacity-50" /></span></Tooltip>;
  if (failed && live === false && step) return <Tooltip label={t('workflows.retry')}><button type="button" aria-label={t('workflows.retry')} className={btn} onClick={onRetry}><Icon icon={RotateCcw} size={14} /></button></Tooltip>;
  const reason = locked ? t('shared.workflow.locked') : problem;
  const label = n.kind === 'trigger' ? t('workflows.runFromTrigger') : t('workflows.runStep');
  return (
    <Tooltip label={reason ?? label}>
      <span className="grid"><button type="button" aria-label={label} disabled={!!reason} className={btn} onClick={onRun}><Icon icon={Play} size={14} /></button></span>
    </Tooltip>
  );
}

function Rows({ children }: { children: ReactNode }) { return <div className="wf-rows">{children}</div>; }
function Row({ label, children, action }: { label: string; children: ReactNode; action?: ReactNode }) {
  return <div className="wf-row"><span>{label}</span><div className="min-w-0">{children}</div>{action ?? <span />}</div>;
}

/** a short choice inside a row: the value as a pill that opens its options */
function Pick<T extends string | number>({ value, options, onChange, disabled, label }: { value: T; options: { value: T; label: string; leading?: ReactNode }[]; onChange: (v: T) => void; disabled?: boolean; label: string }) {
  const cur = options.find((o) => o.value === value);
  return (
    <Menu
      align="start"
      items={options.map((o) => ({ label: o.label, leading: o.leading, current: o.value === value, onSelect: () => onChange(o.value) }))}
      trigger={(p) => (
        <button {...p} type="button" aria-label={label} disabled={disabled} className="flex h-7 max-w-full items-center gap-1.5 rounded-full px-2 text-[13px] text-[var(--wf-fg)] hover:bg-[var(--wf-hover)] aria-expanded:bg-[color-mix(in_srgb,var(--wf-fg)_10%,transparent)] disabled:opacity-60 disabled:hover:bg-transparent">
          {cur?.leading}
          <span className="truncate">{cur?.label ?? '—'}</span>
          {!disabled ? <Icon icon={ChevronDown} size={12} className="shrink-0 text-[var(--wf-muted)]" /> : null}
        </button>
      )}
    />
  );
}

function Text({ value, onChange, placeholder, locked, grow, label }: { value: string; onChange: (v: string) => void; placeholder: string; locked: boolean; grow?: boolean; label: string }) {
  return (
    <div className={cn('wf-field flex', grow && 'min-h-[96px] flex-1')}>
      <textarea aria-label={label} value={value} readOnly={locked} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} rows={grow ? undefined : 3} className={cn('wf-text', grow && 'h-full')} />
    </div>
  );
}

function Body({ node: n, bots, locked, onChange }: { node: WorkflowNode; bots: Bot[]; locked: boolean; onChange: (p: Patch) => void }) {
  const t = useT();
  const shared = n.kind === 'agent' || n.kind === 'output' ? (
    <>
      {n.kind === 'agent' ? <Row label={t('workflows.field.retries')}><Pick label={t('workflows.field.retries')} disabled={locked} value={n.retries} onChange={(retries) => onChange({ retries })} options={Array.from({ length: WORKFLOW_RETRIES_MAX + 1 }, (_, i) => ({ value: i, label: String(i) }))} /></Row> : null}
      <Row label={t('workflows.field.onFail')}><Pick label={t('workflows.field.onFail')} disabled={locked} value={n.onFail} onChange={(onFail) => onChange({ onFail })} options={[{ value: 'stop', label: t('workflows.onFail.stop') }, { value: 'continue', label: t('workflows.onFail.continue') }]} /></Row>
    </>
  ) : null;
  switch (n.kind) {
    case 'trigger': return <TriggerBody node={n} locked={locked} onChange={onChange} />;
    case 'prompt': return <Text label={t('workflows.kind.prompt')} grow value={n.text} locked={locked} placeholder={t('workflows.ph.prompt')} onChange={(text) => onChange({ text })} />;
    case 'agent': {
      const bot = bots.find((b) => b.id === n.botId);
      return (
        <>
          <Rows>
            <Row label={t('workflows.field.agent')}>
              <Pick label={t('workflows.field.agent')} disabled={locked} value={n.botId ?? ''} onChange={(botId) => onChange({ botId: botId || undefined })}
                options={[...(n.botId && !bot ? [{ value: n.botId, label: t('workflows.botGone') }] : []), ...(!n.botId ? [{ value: '', label: t('workflows.pickBot') }] : []), ...bots.map((b) => ({ value: b.id, label: b.name, leading: <BotAvatar bot={b} size={18} still /> }))]} />
            </Row>
            {shared}
          </Rows>
          <Text label={t('workflows.field.task')} grow value={n.task} locked={locked} placeholder={t('workflows.ph.task')} onChange={(task) => onChange({ task })} />
        </>
      );
    }
    case 'approval': return (
      <>
        <Text label={t('workflows.field.question')} value={n.question} locked={locked} placeholder={t('workflows.ph.question')} onChange={(question) => onChange({ question })} />
        <Rows>
          <Row label={t('workflows.field.onDecline')}><Pick label={t('workflows.field.onDecline')} disabled={locked} value={n.onDecline} onChange={(onDecline) => onChange({ onDecline })} options={[{ value: 'stop', label: t('workflows.onFail.stop') }, { value: 'continue', label: t('workflows.onFail.continue') }]} /></Row>
          <Row label={t('workflows.field.expire')}><Pick label={t('workflows.field.expire')} disabled={locked} value={n.expireHours ?? 0} onChange={(h) => onChange({ expireHours: h || undefined })} options={[0, 1, 4, 24, 72, 168].map((h) => ({ value: h, label: h ? t('workflows.hours', { n: h }) : t('workflows.expire.never') }))} /></Row>
        </Rows>
      </>
    );
    case 'output': return (
      <>
        <Rows>
          <Row label={t('workflows.field.sendTo')}><Pick label={t('workflows.field.sendTo')} disabled value={n.target} onChange={() => undefined} options={[{ value: 'notify', label: t('workflows.target.notify') }]} /></Row>
          <Row label={t('workflows.field.title')}><input aria-label={t('workflows.field.title')} className="wf-input" value={n.title} readOnly={locked} placeholder={t('workflows.ph.title')} onChange={(e) => onChange({ title: e.target.value })} /></Row>
          {shared}
        </Rows>
        <Text label={t('workflows.field.message')} value={n.message} locked={locked} placeholder={t('workflows.ph.message')} onChange={(message) => onChange({ message })} />
      </>
    );
    case 'wait': return (
      <Rows>
        <Row label={t('workflows.field.wait')}>
          <Pick label={t('workflows.field.wait')} disabled={locked} value={n.minutes} onChange={(minutes) => onChange({ minutes })}
            options={[...new Set([1, 5, 15, 30, 60, 240, 1440, 10080, n.minutes])].sort((a, b) => a - b).map((m) => ({ value: m, label: m % 1440 === 0 ? t('workflows.days', { n: m / 1440 }) : m % 60 === 0 ? t('workflows.hours', { n: m / 60 }) : t('workflows.minutes', { n: m }) }))} />
        </Row>
      </Rows>
    );
  }
}

function TriggerBody({ node: n, locked, onChange }: { node: Extract<WorkflowNode, { kind: 'trigger' }>; locked: boolean; onChange: (p: Patch) => void }) {
  const t = useT();
  const [sched, setSched] = useState<SchedState>(() => (n.trigger.type === 'schedule' ? schedFrom(n.trigger.cron) : DEFAULT_SCHED));
  const patch = (p: Partial<SchedState>) => {
    const next = { ...sched, ...p };
    setSched(next);
    const cron = cronOf(next);
    if (cron) onChange({ trigger: { type: 'schedule', cron } } as Patch);
  };
  const pick = (type: 'manual' | 'schedule') => onChange({ trigger: type === 'manual' ? { type } : { type, cron: cronOf(sched) ?? cronOf(DEFAULT_SCHED)! } } as Patch);
  return (
    <>
      <Rows>
        <Row label={t('workflows.field.type')}>
          <Pick label={t('workflows.field.type')} disabled={locked} value={n.trigger.type} onChange={pick} options={[{ value: 'schedule', label: t('workflows.trigger.schedule') }, { value: 'manual', label: t('workflows.trigger.manual') }]} />
        </Row>
        {n.trigger.type === 'schedule' ? <Row label={t('workflows.field.when')}><span className="block truncate px-2 text-[13px]">{cronToHuman(n.trigger.cron)}</span></Row> : null}
      </Rows>
      {n.trigger.type === 'schedule' && !locked ? <div className="flex flex-col gap-2 px-1 text-[13px] [&_select]:h-8 [&_select]:text-[13px]"><SchedulePicker value={sched} onChange={patch} /></div> : null}
    </>
  );
}

function Answer({ onAnswer }: { onAnswer: (approve: boolean, note?: string) => void }) {
  const t = useT();
  const [note, setNote] = useState('');
  return (
    <div className="flex items-center gap-1.5">
      <input aria-label={t('workflows.note')} className="wf-input wf-field flex-1" value={note} placeholder={t('workflows.ph.note')} onChange={(e) => setNote(e.target.value)} />
      <Tooltip label={t('workflows.decline')}><button type="button" aria-label={t('workflows.decline')} onClick={() => onAnswer(false, note)} className="grid size-7 place-items-center rounded-full text-[var(--wf-fg-2)] shadow-[inset_0_0_0_1px_var(--wf-ring-strong)] hover:bg-[var(--wf-hover)]"><Icon icon={X} size={14} /></button></Tooltip>
      <Tooltip label={t('workflows.approve')}><button type="button" aria-label={t('workflows.approve')} onClick={() => onAnswer(true, note)} className="grid size-7 place-items-center rounded-full bg-[var(--wf-fg)] text-[var(--wf-canvas)] hover:opacity-90"><Icon icon={Check} size={14} /></button></Tooltip>
    </div>
  );
}

function AnswerLine({ step: s }: { step: WorkflowStepRun }) {
  const t = useT();
  const ok = s.answer === 'approved';
  const time = s.endedAt ? new Date(s.endedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <div className={cn('rounded-[10px] px-2.5 py-1.5 text-[12px]', ok ? 'bg-[color-mix(in_srgb,var(--wf-success)_12%,transparent)] text-[var(--wf-success)]' : 'bg-[color-mix(in_srgb,var(--wf-danger)_12%,transparent)] text-[var(--wf-danger)]')}>
      {ok ? t('workflows.approvedAt', { time }) : s.answer === 'expired' ? t('workflows.expiredStopped') : t('workflows.rejectedStopped')}
      {s.note ? <span className="block text-[var(--wf-fg-2)]">{s.note}</span> : null}
    </div>
  );
}

/** the step's newest result, a few lines of it (all of it once opened), with copy and its chat */
function Result({ node: n, step: s }: { node: WorkflowNode; step?: WorkflowStepRun }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const text = n.kind === 'output' ? s?.sent : n.kind === 'trigger' || n.kind === 'prompt' || n.kind === 'wait' || n.kind === 'approval' ? undefined : s?.output;
  const error = s?.status === 'failed' ? s.attempts.at(-1)?.error : undefined;
  if (error) return <div className="rounded-[10px] bg-[color-mix(in_srgb,var(--wf-danger)_10%,transparent)] px-2.5 py-1.5 text-[12px] text-[var(--wf-danger)]">{error}</div>;
  if (!text) return null;
  return (
    <div className="wf-field group relative flex min-h-0 flex-col">
      <div ref={ref} className={cn('whitespace-pre-wrap break-words px-2.5 py-2 text-[12px] leading-[1.45] text-[var(--wf-fg-2)]', !open && 'line-clamp-4')}>{text}</div>
      <div className="flex items-center gap-0.5 px-1 pb-1">
        <button type="button" onClick={() => setOpen((o) => !o)} className="rounded-full px-2 py-0.5 text-[11px] text-[var(--wf-muted)] hover:bg-[var(--wf-hover)]">{open ? t('workflows.less') : t('workflows.more')}</button>
        <span className="flex-1" />
        {s?.threadId ? <Tooltip label={t('workflows.openChat')}><button type="button" aria-label={t('workflows.openChat')} onClick={() => void openThread(s.threadId!)} className="grid size-6 place-items-center rounded-full text-[var(--wf-muted)] hover:bg-[var(--wf-hover)]"><Icon icon={ExternalLink} size={12} /></button></Tooltip> : null}
        <Tooltip label={t('workflows.copyResult')}><button type="button" aria-label={t('workflows.copyResult')} onClick={() => void navigator.clipboard.writeText(text)} className="grid size-6 place-items-center rounded-full text-[var(--wf-muted)] hover:bg-[var(--wf-hover)]"><Icon icon={Copy} size={12} /></button></Tooltip>
      </div>
    </div>
  );
}
