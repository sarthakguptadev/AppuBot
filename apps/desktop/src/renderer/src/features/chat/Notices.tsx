import type { Part } from '@appubot/protocol';
import { AlertCircle, AlertTriangle, Info } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { TaskCheck, TaskLabel } from '../../components/rare/TaskCheck';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { AgentGlyph } from '../providers/ModelPicker';
import { StartedCard } from './SideThreads';

type P<T extends Part['type']> = Extract<Part, { type: T }>;

/** The agent's plan as a quiet checklist (muted rows, a tick for each step done). */
export function PlanChecklist({ part, live }: { part: P<'plan'>; live: boolean }) {
  const t = useT();
  const done = part.entries.filter((e) => e.status === 'completed').length;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="pb-0.5 text-ui text-muted tabular-nums">{t('chat.plan.progress', { done, total: part.entries.length })}</div>
      {part.entries.map((e, i) => (
        <div key={i} className="flex items-start gap-2 py-0.5 text-copy leading-5">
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
