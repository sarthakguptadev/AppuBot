// A workflow's runs, newest first: each row its number, how it ended (or where it is), what started it, when, how long
// and the tokens its bots used. A run opens to its steps: what each was given and gave, its tries and their errors, a
// link to the bot's chat, the approval it waits on (Approve or Decline, with a note for the next step), Retry for one
// that ended badly and Stop for one going.
import { useEffect, useState, type ReactNode } from 'react';
import type { Bot, WorkflowRun, WorkflowRunStatus, WorkflowStepRun, WorkflowStepStatus } from '@appubot/protocol';
import { clockTime, formatDuration, timeAgo } from '@appubot/chat-core';
import { AlertCircle, CheckCircle2, ChevronRight, ExternalLink, Hourglass, RotateCcw, Square, XCircle, type LucideIcon } from '../../components/ui/icons';
import { Badge, Button, EmptyState, FIELD_LABEL, Icon, Input, ROW_HOVER, ROW_ON, SETTINGS_CARD, Spinner, StatusDot, cn } from '../../components/ui';
import { ChatMarkdown } from '../chat/Markdown';
import { openThread } from '../../lib/actions';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { answerRun, isLiveRun, retryRun, stopRun } from './workflowsClient';
import { STEP_ICON, stepTitle } from './StepsEditor';

type Tone = 'online' | 'busy' | 'idle' | 'error' | 'warn';
export const RUN_TONE: Record<WorkflowRunStatus, Tone> = { queued: 'idle', running: 'busy', waiting: 'warn', done: 'online', failed: 'error', stopped: 'idle', declined: 'idle' };

const STEP_STATE: Record<WorkflowStepStatus, { icon: LucideIcon | null; className: string }> = {
  pending: { icon: null, className: 'text-muted' },
  running: { icon: null, className: 'text-accent' },
  waiting: { icon: Hourglass, className: 'text-attention' },
  done: { icon: CheckCircle2, className: 'text-success' },
  failed: { icon: XCircle, className: 'text-danger' },
  skipped: { icon: null, className: 'text-muted' },
  stopped: { icon: Square, className: 'text-muted' },
};

const tokensOf = (r: Pick<WorkflowRun, 'tokens'>) => (r.tokens ? r.tokens.input + r.tokens.output : 0);
const compact = (n: number) => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export function RunsList({ runs, bots, open, onOpen }: { runs: WorkflowRun[] | undefined; bots: Bot[]; open: string | null; onOpen: (id: string | null) => void }) {
  const t = useT();
  if (!runs) return <div className="grid place-items-center py-20"><Spinner /></div>;
  if (!runs.length) return <EmptyState icon={RotateCcw} title={t('workflows.runs.empty')} className="py-24" />;
  return (
    <ul className="flex flex-col gap-2">
      {runs.map((r) => <RunRow key={r.id} run={r} bots={bots} open={open === r.id} onOpen={() => onOpen(open === r.id ? null : r.id)} />)}
    </ul>
  );
}

function RunRow({ run, bots, open, onOpen }: { run: WorkflowRun; bots: Bot[]; open: boolean; onOpen: () => void }) {
  const t = useT();
  const now = useNow(isLiveRun(run) ? 1000 : 60_000);
  const started = run.startedAt ?? run.createdAt;
  const took = run.startedAt ? (run.endedAt ?? now) - run.startedAt : 0;
  const tokens = tokensOf(run);
  return (
    <li className={cn(SETTINGS_CARD, 'flex flex-col')}>
      <button type="button" onClick={onOpen} aria-expanded={open} className={cn('squircle flex items-center gap-3 rounded-card px-4 py-3 text-start outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]', ROW_HOVER, open && ROW_ON)}>
        <StatusDot tone={RUN_TONE[run.status]} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-copy font-medium text-fg">
            <span className="tabular-nums">{t('workflows.run.n', { n: run.number })}</span>
            <span className="text-fg-2 font-normal">{t(`workflows.status.${run.status}`)}</span>
            {run.dryRun ? <Badge tone="neutral">{t('workflows.dryRun')}</Badge> : null}
          </span>
          <span className="block truncate text-note text-muted tabular-nums">
            {[t(`workflows.by.${run.trigger}`), timeAgo(started, now), took >= 1000 ? formatDuration(took) : null, tokens ? t('workflows.tokens', { n: compact(tokens) }) : null].filter(Boolean).join(' · ')}
          </span>
        </span>
        <Icon icon={ChevronRight} size={16} className={cn('shrink-0 text-muted transition-transform', open && 'rotate-90')} />
      </button>
      {open ? <RunDetail run={run} bots={bots} /> : null}
    </li>
  );
}

function RunDetail({ run, bots }: { run: WorkflowRun; bots: Bot[] }) {
  const t = useT();
  const botOf = new Map(bots.map((b) => [b.id, b]));
  const live = isLiveRun(run);
  const canRetry = !run.dryRun && (run.status === 'failed' || run.status === 'stopped' || run.status === 'declined');
  return (
    <div className="flex flex-col gap-1 border-t border-[var(--ab-border)] px-2 pt-2 pb-3">
      {run.stepRuns.map((s, i) => <StepRunRow key={s.stepId} run={run} stepRun={s} index={i} title={stepTitle(run.steps[i]!, botOf, t)} />)}
      {live || canRetry ? (
        <div className="flex justify-end gap-2 px-2 pt-2">
          {canRetry ? <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => void retryRun(run.id)}>{t('workflows.retry')}</Button> : null}
          {live ? <Button size="sm" variant="secondary" icon={Square} onClick={() => void stopRun(run.id)}>{t('workflows.stop')}</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

function StepRunRow({ run, stepRun: s, index, title }: { run: WorkflowRun; stepRun: WorkflowStepRun; index: number; title: string }) {
  const t = useT();
  const step = run.steps[index]!;
  const [open, setOpen] = useState(s.status === 'waiting' || s.status === 'failed');
  // a step that comes to need the person, or fails, opens by itself
  useEffect(() => { if (s.status === 'waiting' || s.status === 'failed') setOpen(true); }, [s.status]);
  const [note, setNote] = useState('');
  const state = STEP_STATE[s.status];
  const errors = s.attempts.filter((a) => a.error);
  const took = s.startedAt && s.endedAt ? s.endedAt - s.startedAt : 0;
  const approval = step.kind === 'approval' && s.status === 'waiting' && run.status === 'waiting';
  const wake = s.wakeAt ? (step.kind === 'approval' ? 'workflows.expiresAt' : step.kind === 'wait' ? 'workflows.until' : 'workflows.retryAt') : null;
  const detail = !!(s.sent || s.output || errors.length || s.threadId || approval);
  const meta = [
    s.answer ? t(`workflows.answer.${s.answer}`) : t(`workflows.status.${s.status}`),
    s.attempts.length > 1 ? t('workflows.tries', { n: s.attempts.length }) : null,
    took >= 1000 ? formatDuration(took) : null,
    wake && s.wakeAt ? t(wake, { time: clockTime(s.wakeAt) }) : null,
  ].filter(Boolean).join(' · ');
  return (
    <div className="flex flex-col">
      <button type="button" disabled={!detail} onClick={() => setOpen(!open)} aria-expanded={detail ? open : undefined} className={cn('squircle flex items-center gap-3 rounded-row px-2.5 py-2 text-start outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]', detail && ROW_HOVER)}>
        <span className={cn('grid size-5 shrink-0 place-items-center', state.className)}>
          {s.status === 'running' ? <Spinner size={14} /> : state.icon ? <Icon icon={state.icon} size={16} /> : <Icon icon={STEP_ICON[step.kind]} size={15} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-copy', s.status === 'skipped' || s.status === 'pending' ? 'text-muted' : 'text-fg')}>{title}</span>
          <span className="block truncate text-note text-muted tabular-nums">{meta}</span>
        </span>
        {s.threadId ? (
          <Button size="xs" variant="ghost" icon={ExternalLink} onClick={(e) => { e.stopPropagation(); void openThread(s.threadId!); }}>{t('workflows.openChat')}</Button>
        ) : null}
      </button>
      {open && detail ? (
        <div className="flex flex-col gap-3 ps-10 pe-2.5 pt-1 pb-3">
          {s.sent ? <Block label={t('workflows.sent')}><p className="whitespace-pre-wrap break-words text-ui text-fg-2">{s.sent}</p></Block> : null}
          {s.output && step.kind === 'approval' ? <Block label={t('workflows.note')}><p className="whitespace-pre-wrap break-words text-ui text-fg-2">{s.output}</p></Block> : null}
          {s.output && step.kind !== 'approval' ? <Block label={t('workflows.output')}><ChatMarkdown text={s.output} /></Block> : null}
          {errors.map((a, i) => (
            <p key={i} className="flex items-start gap-1.5 text-ui text-danger"><Icon icon={AlertCircle} size={14} className="mt-0.5 shrink-0" /><span className="break-words">{a.error}</span></p>
          ))}
          {approval ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label={t('workflows.note')} placeholder={t('workflows.note')} value={note} onChange={(e) => setNote(e.target.value)} className="min-w-[200px] flex-1" />
              <Button size="md" variant="secondary" onClick={() => void answerRun(run.id, false, note)}>{t('workflows.decline')}</Button>
              <Button size="md" variant="primary" onClick={() => void answerRun(run.id, true, note)}>{t('workflows.approve')}</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className={FIELD_LABEL}>{label}</span>
      <div className="squircle max-h-[280px] overflow-y-auto rounded-row bg-surface-2 px-3 py-2">{children}</div>
    </div>
  );
}

