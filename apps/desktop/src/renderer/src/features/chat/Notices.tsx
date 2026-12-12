import { useState, type CSSProperties } from 'react';
import type { Part } from '@appubot/protocol';
import { AlertCircle, AlertTriangle, ChevronDown, Info } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { TaskCheck, TaskLabel } from '../../components/rare/TaskCheck';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { AgentGlyph } from '../providers/ModelPicker';
import { StartedCard } from './SideThreads';

type P<T extends Part['type']> = Extract<Part, { type: T }>;

/** how far along a plan is: a 14px ring that fills clockwise in the success colour */
function PlanDonut({ done, total }: { done: number; total: number }) {
  const r = 5.25;
  const c = 2 * Math.PI * r;
  const share = total ? done / total : 0;
  return (
    <svg viewBox="0 0 14 14" className="size-3.5 shrink-0 -rotate-90 rtl:scale-y-[-1]" aria-hidden>
      <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="2" className="text-[color-mix(in_srgb,var(--ab-fg)_14%,transparent)]" />
      <circle cx="7" cy="7" r={r} fill="none" stroke="var(--ab-success)" strokeWidth="2" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - share)} className="transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none" style={share === 0 ? { opacity: 0 } : undefined} />
    </svg>
  );
}

/**
 * The agent's plan as a card: a header that says how far along it is (a ring, Plan, done/total) and folds the steps
 * away, and under it the steps, each with its tick. Opening it again lets the steps drop in one after another.
 */
export function PlanChecklist({ part, live }: { part: P<'plan'>; live: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(true);
  /** the steps came back after a fold: they cascade in (index.css .chat-plan-row) */
  const [reopened, setReopened] = useState(false);
  const done = part.entries.filter((e) => e.status === 'completed').length;
  const total = part.entries.length;
  return (
    <div className="w-full max-w-[448px] rounded-card border border-border-subtle bg-[color-mix(in_srgb,var(--ab-surface)_40%,transparent)]">
      <button
        type="button"
        aria-expanded={open}
        aria-label={t('chat.plan.progress', { done, total })}
        onClick={() => { setOpen((o) => !o); setReopened(!open); }}
        className="flex w-full items-center gap-2 rounded-[inherit] px-3 py-2 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]"
      >
        <PlanDonut done={done} total={total} />
        <span className="min-w-0 flex-1 truncate text-copy leading-5 font-medium text-fg">{t('chat.plan.title')}</span>
        <span className="text-copy leading-5 text-muted tabular-nums">{done}/{total}</span>
        <Icon icon={ChevronDown} size={14} className={cn('shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none', !open && '-rotate-90 rtl:rotate-90')} />
      </button>
      <div className={cn('grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
        <div className="min-h-0 overflow-hidden" inert={!open}>
          <div className="flex flex-col gap-0.5 px-3 pt-0.5 pb-2.5">
            {part.entries.map((e, i) => (
              <div key={i} className={cn('flex items-start gap-2.5 py-0.5 text-copy leading-5', reopened && open && 'chat-plan-row')} style={reopened && open ? ({ '--i': i } as CSSProperties) : undefined}>
                {/* Rare UI's task row: the ring fills and draws its tick, then the words strike through; the step in hand turns its ring */}
                <span className="flex size-5 shrink-0 items-center justify-center">
                  <TaskCheck checked={e.status === 'completed'} size={16} accent="var(--ab-success)" dashed busy={e.status === 'in_progress' && live} className={e.status === 'in_progress' ? 'text-fg-2' : undefined} />
                </span>
                <span className="min-w-0 flex-1 pt-px">
                  <TaskLabel struck={e.status === 'completed'} className={e.status === 'completed' ? 'text-muted' : e.status === 'in_progress' ? 'text-fg' : 'text-fg-2'}>{e.content}</TaskLabel>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const WHY_KEY = { limit: 'chat.backup.why.limit', 'sign-in': 'chat.backup.why.signIn', down: 'chat.backup.why.down' } as const;

/**
 * A one-line system notice; warnings and errors carry a tinted icon. One naming the model that answers (a backup, or
 * the chat's own again) carries that agent's mark, and why its own model couldn't answer only on hover. A side
 * thread's report draws nothing (its agent answers in its own words); the threads a turn started are their card.
 */
export function Notice({ part }: { part: P<'system'> }) {
  if (part.task) return null;
  if (part.started) return <StartedCard part={part} />;
  return <PlainNotice part={part} />;
}

function PlainNotice({ part }: { part: P<'system'> }) {
  const t = useT();
  const agent = useStore((s) => (part.model ? s.providers.find((p) => p.id === part.model!.providerId) : undefined));
  if (agent && part.level === 'info') {
    const why = part.model && part.model.reason !== 'back' ? t(WHY_KEY[part.model.reason]) : undefined;
    return (
      <p className="flex items-start gap-2 text-ui leading-5 text-muted" title={why}>
        <span className="mt-[3px] inline-flex shrink-0 opacity-70"><AgentGlyph agent={agent} size={14} /></span>
        <span className="selectable min-w-0 break-words">{part.text}</span>
      </p>
    );
  }
  const tone = { info: { icon: Info, cls: 'text-muted' }, warning: { icon: AlertTriangle, cls: 'text-warning' }, error: { icon: AlertCircle, cls: 'text-danger' } }[part.level];
  return (
    <p className="flex items-start gap-2 text-ui leading-5 text-muted">
      <Icon icon={tone.icon} size={14} className={cn('mt-[3px]', tone.cls)} />
      <span className="selectable min-w-0 break-words">{part.text}</span>
    </p>
  );
}
