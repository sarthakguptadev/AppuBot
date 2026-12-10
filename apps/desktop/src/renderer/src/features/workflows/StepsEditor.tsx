// A workflow's steps as the person edits them: what starts it (by hand, or a schedule), then its steps in order, each a
// card on a thin line that opens in place. A round + adds a step after the one above it. Text can take the run's input,
// the step before's result, any earlier step's, the date and the time (the Insert menu puts them in).
import { useRef, useState, type ReactNode } from 'react';
import {
  WORKFLOW_RETRIES_MAX, newId,
  type Bot, type WorkflowStep, type WorkflowStepKind, type WorkflowTrigger,
} from '@appubot/protocol';
import { formatDuration, workflowStepProblem } from '@appubot/chat-core';
import { ArrowDown, ArrowUp, Bell, CalendarClock, ChevronDown, Code, Copy, Hourglass, MessageCircle, MoreHorizontal, Play, Plus, ThumbsUp, Trash2, type LucideIcon } from '../../components/ui/icons';
import { BotAvatar, Button, FIELD_LABEL, Icon, Input, Menu, SETTINGS_CARD, Select, SettingsSegmented, Switch, Textarea, Tooltip, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { DEFAULT_SCHED, SchedulePicker, cronOf, schedFrom, type SchedState } from '../routines/SchedulePicker';

export const STEP_ICON: Record<WorkflowStepKind, LucideIcon> = { ask: MessageCircle, approval: ThumbsUp, notify: Bell, wait: Hourglass };
const KIND_LABEL: Record<WorkflowStepKind, string> = { ask: 'workflows.kind.ask', approval: 'workflows.kind.approval', notify: 'workflows.kind.notify', wait: 'workflows.kind.wait' };

/** a new step of a kind, for the bot given (an ask step's) */
export function newStep(kind: WorkflowStepKind, botId: string | undefined): WorkflowStep {
  const base = { id: newId('wfs'), retries: 0, onFail: 'stop' as const };
  switch (kind) {
    case 'ask': return { ...base, kind, botId: botId ?? '', prompt: '', passPrevious: true };
    case 'approval': return { ...base, kind, question: '', onDecline: 'stop' };
    case 'notify': return { ...base, kind, text: '' };
    case 'wait': return { ...base, kind, minutes: 60 };
  }
}

/** a step's title: its own name, else its bot's name, else what it does */
export function stepTitle(step: WorkflowStep, bots: Map<string, Bot>, t: (k: string, p?: Record<string, string | number>) => string): string {
  if (step.name?.trim()) return step.name.trim();
  if (step.kind === 'ask') return bots.get(step.botId)?.name ?? t(KIND_LABEL.ask);
  if (step.kind === 'wait') return `${t(KIND_LABEL.wait)} ${formatDuration(step.minutes * 60_000)}`;
  return t(KIND_LABEL[step.kind]);
}

const firstLine = (s: string) => s.trim().split('\n')[0] ?? '';

/** a step's text for its one line: placeholders by their names */
function readable(text: string, t: (k: string, p?: Record<string, string | number>) => string): string {
  return firstLine(text).replace(/\{\{\s*(input|previous|date|time|step\s*(\d+))\s*\}\}/gi, (_m, what: string, n?: string) =>
    `‹${n ? t('workflows.insert.step', { n: Number(n) }) : t(`workflows.insert.${what.toLowerCase()}`)}›`);
}

export function TriggerCard({ trigger, enabled, onChange }: { trigger: WorkflowTrigger; enabled: boolean; onChange: (t: WorkflowTrigger) => void }) {
  const t = useT();
  const [sched, setSched] = useState<SchedState>(() => (trigger.kind === 'schedule' ? schedFrom(trigger.cron) : DEFAULT_SCHED));
  const patch = (p: Partial<SchedState>) => {
    const next = { ...sched, ...p };
    setSched(next);
    const cron = cronOf(next);
    if (cron) onChange({ kind: 'schedule', cron });
  };
  const pick = (kind: WorkflowTrigger['kind']) => {
    if (kind === 'manual') onChange({ kind: 'manual' });
    else onChange({ kind: 'schedule', cron: cronOf(sched) ?? cronOf(DEFAULT_SCHED)! });
  };
  return (
    <section className={cn(SETTINGS_CARD, 'flex flex-col gap-3 p-4')}>
      <div className="flex items-center gap-3">
        <span className="squircle grid size-8 shrink-0 place-items-center rounded-[10px] bg-surface-2 text-fg-2">
          <Icon icon={trigger.kind === 'schedule' ? CalendarClock : Play} size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-copy font-medium text-fg">{t('workflows.when')}</span>
          {trigger.kind === 'schedule' && !enabled ? <span className="block text-note text-muted">{t('workflows.off')}</span> : null}
        </span>
        <SettingsSegmented<WorkflowTrigger['kind']> label={t('workflows.when')} value={trigger.kind} onChange={pick} options={[{ value: 'manual', label: t('workflows.trigger.manual') }, { value: 'schedule', label: t('workflows.trigger.schedule') }]} />
      </div>
      {trigger.kind === 'schedule' ? <div className="flex flex-col gap-2.5 ps-11"><SchedulePicker value={sched} onChange={patch} /></div> : null}
    </section>
  );
}

const PLACEHOLDERS = (index: number, t: (k: string, p?: Record<string, string | number>) => string) => [
  { label: t('workflows.insert.input'), token: '{{input}}' },
  ...(index > 0 ? [{ label: t('workflows.insert.previous'), token: '{{previous}}' }] : []),
  ...Array.from({ length: index }, (_, i) => ({ label: t('workflows.insert.step', { n: i + 1 }), token: `{{step ${i + 1}}}` })),
  { label: t('workflows.insert.date'), token: '{{date}}' },
  { label: t('workflows.insert.time'), token: '{{time}}' },
];

/** a step's text, with the Insert menu that puts a placeholder where the caret is */
function StepText({ value, onChange, index, label, rows = 3 }: { value: string; onChange: (v: string) => void; index: number; label: string; rows?: number }) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const insert = (token: string) => {
    const el = ref.current;
    const at = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    onChange(value.slice(0, at) + token + value.slice(end));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length, at + token.length); });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className={FIELD_LABEL}>{label}</span>
        <Menu
          align="end"
          items={PLACEHOLDERS(index, t).map((p) => ({ label: p.label, hint: <span className="font-mono">{p.token}</span>, onSelect: () => insert(p.token) }))}
          trigger={(p) => <Button {...p} variant="ghost" size="xs" icon={Code} iconRight={ChevronDown}>{t('workflows.insert')}</Button>}
        />
      </div>
      <Textarea ref={ref} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} minRows={rows} maxHeight={260} />
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-h-9 items-center justify-between gap-3 text-copy text-fg-2">
      <span>{label}</span>
      {children}
    </label>
  );
}

const WAIT_UNITS = [{ id: 'minutes', min: 1 }, { id: 'hours', min: 60 }, { id: 'days', min: 1440 }] as const;
const EXPIRES = [0, 1, 4, 24, 72, 168];

function StepFields({ step, index, bots, onChange }: { step: WorkflowStep; index: number; bots: Bot[]; onChange: (s: WorkflowStep) => void }) {
  const t = useT();
  const set = <S extends WorkflowStep>(p: Partial<S>) => onChange({ ...step, ...p } as WorkflowStep);
  const failRows = (
    <>
      {step.kind === 'ask' ? (
        <Row label={t('workflows.field.retries')}>
          <Select fit aria-label={t('workflows.field.retries')} value={String(step.retries)} onChange={(e) => set({ retries: Number(e.target.value) })}>
            {Array.from({ length: WORKFLOW_RETRIES_MAX + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Row>
      ) : null}
      {step.kind === 'ask' || step.kind === 'notify' ? (
        <Row label={t('workflows.field.onFail')}>
          <SettingsSegmented label={t('workflows.field.onFail')} value={step.onFail} onChange={(v) => set({ onFail: v })} options={[{ value: 'stop', label: t('workflows.onFail.stop') }, { value: 'continue', label: t('workflows.onFail.continue') }]} />
        </Row>
      ) : null}
    </>
  );
  switch (step.kind) {
    case 'ask': return (
      <div className="flex flex-col gap-3">
        <Row label={t('workflows.field.bot')}>
          <Select fit aria-label={t('workflows.field.bot')} value={step.botId} onChange={(e) => set({ botId: e.target.value })}>
            {!bots.some((b) => b.id === step.botId) ? <option value={step.botId}>—</option> : null}
            {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Row>
        <StepText label={t('workflows.field.prompt')} value={step.prompt} index={index} onChange={(prompt) => set({ prompt })} rows={4} />
        {index > 0 ? (
          <Row label={t('workflows.field.passPrevious')}>
            <Switch checked={step.passPrevious} onChange={(passPrevious) => set({ passPrevious })} label={t('workflows.field.passPrevious')} />
          </Row>
        ) : null}
        {failRows}
      </div>
    );
    case 'approval': return (
      <div className="flex flex-col gap-3">
        <StepText label={t('workflows.field.question')} value={step.question} index={index} onChange={(question) => set({ question })} rows={2} />
        <Row label={t('workflows.field.onDecline')}>
          <SettingsSegmented label={t('workflows.field.onDecline')} value={step.onDecline} onChange={(v) => set({ onDecline: v })} options={[{ value: 'stop', label: t('workflows.onFail.stop') }, { value: 'continue', label: t('workflows.onFail.continue') }]} />
        </Row>
        <Row label={t('workflows.field.expire')}>
          <Select fit aria-label={t('workflows.field.expire')} value={String(step.expireHours ?? 0)} onChange={(e) => { const h = Number(e.target.value); set({ expireHours: h || undefined }); }}>
            {EXPIRES.map((h) => <option key={h} value={h}>{h ? formatDuration(h * 3_600_000) : t('workflows.expire.never')}</option>)}
          </Select>
        </Row>
      </div>
    );
    case 'notify': return (
      <div className="flex flex-col gap-3">
        <StepText label={t('workflows.field.text')} value={step.text} index={index} onChange={(text) => set({ text })} rows={2} />
      </div>
    );
    case 'wait': {
      const unit = [...WAIT_UNITS].reverse().find((u) => step.minutes % u.min === 0) ?? WAIT_UNITS[0];
      return (
        <Row label={t('workflows.field.wait')}>
          <span className="flex items-center gap-2">
            <Input type="number" min={1} aria-label={t('workflows.field.wait')} className="w-20 tabular-nums" value={step.minutes / unit.min} onChange={(e) => set({ minutes: Math.max(1, Math.min(10_080, Math.round((Number(e.target.value) || 1) * unit.min))) })} />
            <Select fit aria-label={t('workflows.field.unit')} value={unit.id} onChange={(e) => { const u = WAIT_UNITS.find((x) => x.id === e.target.value)!; set({ minutes: Math.min(10_080, Math.max(1, Math.round(step.minutes / unit.min) * u.min)) }); }}>
              {WAIT_UNITS.map((u) => <option key={u.id} value={u.id}>{t(`workflows.unit.${u.id}`)}</option>)}
            </Select>
          </span>
        </Row>
      );
    }
  }
}

function summary(step: WorkflowStep, t: (k: string, p?: Record<string, string | number>) => string): string {
  switch (step.kind) {
    case 'ask': return readable(step.prompt, t);
    case 'approval': return readable(step.question, t);
    case 'notify': return readable(step.text, t);
    case 'wait': return '';
  }
}

function StepCard({ step, index, count, bots, botOf, open, onOpen, onChange, onMove, onDuplicate, onRemove }: {
  step: WorkflowStep; index: number; count: number; bots: Bot[]; botOf: Map<string, Bot>; open: boolean;
  onOpen: () => void; onChange: (s: WorkflowStep) => void; onMove: (by: -1 | 1) => void; onDuplicate: () => void; onRemove: () => void;
}) {
  const t = useT();
  const problem = workflowStepProblem(step, index, (id) => botOf.get(id)?.name);
  const bot = step.kind === 'ask' ? botOf.get(step.botId) : undefined;
  const line = summary(step, t);
  return (
    <section className={cn(SETTINGS_CARD, 'flex flex-col')} data-step={step.id}>
      <div className="flex items-center gap-3 p-3 ps-4">
        <button type="button" onClick={onOpen} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 text-start outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] rounded-control">
          <span className="relative shrink-0">
            {bot ? <BotAvatar bot={bot} size={32} still /> : (
              <span className="squircle grid size-8 place-items-center rounded-[10px] bg-surface-2 text-fg-2"><Icon icon={STEP_ICON[step.kind]} size={16} /></span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-copy font-medium text-fg">
              <span className="text-muted tabular-nums">{index + 1}</span>
              <span className="truncate">{stepTitle(step, botOf, t)}</span>
            </span>
            {problem ? <span className="block truncate text-note text-danger">{problem}</span> : line ? <span className="block truncate text-note text-muted">{line}</span> : null}
          </span>
        </button>
        <Menu
          align="end"
          items={[
            { label: t('workflows.moveUp'), icon: ArrowUp, disabled: index === 0, onSelect: () => onMove(-1) },
            { label: t('workflows.moveDown'), icon: ArrowDown, disabled: index === count - 1, onSelect: () => onMove(1) },
            { label: t('workflows.duplicate'), icon: Copy, onSelect: onDuplicate },
            'separator',
            { label: t('workflows.removeStep'), icon: Trash2, danger: true, onSelect: onRemove },
          ]}
          trigger={(p) => <Button {...p} variant="ghost" size="icon-sm" icon={MoreHorizontal} aria-label={t('workflows.more')} className="rounded-full" />}
        />
      </div>
      {open ? <div className="border-t border-[var(--ab-border)] p-4"><StepFields step={step} index={index} bots={bots} onChange={onChange} /></div> : null}
    </section>
  );
}

/** the round + on the line between steps: a menu of the kinds of step */
function AddStep({ onAdd, last }: { onAdd: (kind: WorkflowStepKind) => void; last?: boolean }) {
  const t = useT();
  const items = (['ask', 'approval', 'notify', 'wait'] as const).map((k) => ({ label: t(KIND_LABEL[k]), icon: STEP_ICON[k], onSelect: () => onAdd(k) }));
  return (
    <div className={cn('relative flex justify-center', last ? 'py-3' : 'py-2')}>
      <span aria-hidden className={cn('absolute start-1/2 top-0 w-px bg-[var(--ab-border)]', last ? 'h-1/2' : 'bottom-0')} />
      <Menu
        align="start"
        items={items}
        trigger={(p) => (
          <Tooltip label={t('workflows.addStep')}>
            <Button {...p} variant="secondary" size={last ? 'sm' : 'icon-xs'} icon={Plus} aria-label={t('workflows.addStep')} className="relative rounded-full">
              {last ? t('workflows.addStep') : null}
            </Button>
          </Tooltip>
        )}
      />
    </div>
  );
}

export function StepsEditor({ steps, bots, onChange }: { steps: WorkflowStep[]; bots: Bot[]; onChange: (steps: WorkflowStep[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const botOf = new Map(bots.map((b) => [b.id, b]));
  const insert = (at: number, kind: WorkflowStepKind) => {
    const prevBot = [...steps.slice(0, at)].reverse().find((s): s is Extract<WorkflowStep, { kind: 'ask' }> => s.kind === 'ask')?.botId;
    const step = newStep(kind, prevBot ?? bots[0]?.id);
    onChange([...steps.slice(0, at), step, ...steps.slice(at)]);
    setOpen(step.id);
  };
  const move = (i: number, by: -1 | 1) => {
    const next = [...steps];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s!);
    onChange(next);
  };
  return (
    <div className="flex flex-col">
      {steps.map((s, i) => (
        <div key={s.id} className="flex flex-col">
          <AddStep onAdd={(k) => insert(i, k)} />
          <StepCard
            step={s} index={i} count={steps.length} bots={bots} botOf={botOf} open={open === s.id}
            onOpen={() => setOpen(open === s.id ? null : s.id)}
            onChange={(x) => onChange(steps.map((y) => (y.id === s.id ? x : y)))}
            onMove={(by) => move(i, by)}
            onDuplicate={() => onChange([...steps.slice(0, i + 1), { ...s, id: newId('wfs') }, ...steps.slice(i + 1)])}
            onRemove={() => onChange(steps.filter((y) => y.id !== s.id))}
          />
        </div>
      ))}
      <AddStep last onAdd={(k) => insert(steps.length, k)} />
    </div>
  );
}

