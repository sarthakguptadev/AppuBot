/**
 * The agent's to-do list above the composer (2026-12-05, as OpenCode's desktop does it): one line saying how far it
 * is and the step in hand, opening to the whole list; folded or open as you left it. It goes away once every step is
 * done and the turn has ended.
 */
import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronDown, ListChecks } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { PlanChecklist } from './Notices';
import { latestPlan } from './turnExtras';
import { useThreadMessages } from './useThreadMessages';

export function PlanDock({ threadId }: { threadId: string }) {
  const t = useT();
  const messages = useThreadMessages(threadId);
  const found = useMemo(() => latestPlan(messages), [messages]);
  const [open, setOpen] = useState(false);
  if (!found) return null;
  const { plan, live } = found;
  const done = plan.entries.filter((e) => e.status === 'completed').length;
  if (done === plan.entries.length && !live) return null;
  const now = plan.entries.find((e) => e.status === 'in_progress') ?? plan.entries.find((e) => e.status === 'pending');
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
      className="ab-edge squircle mb-2 overflow-hidden rounded-[16px] bg-[var(--ab-popover)]"
    >
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]">
        <Icon icon={ListChecks} size={16} className="shrink-0 text-muted" />
        <span className="shrink-0 text-ui font-semibold text-fg tabular-nums">{t('chat.todo.title', { done, total: plan.entries.length })}</span>
        <span className="min-w-0 flex-1 truncate text-ui text-muted">{now?.content ?? ''}</span>
        <span className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]">
          <span className="block h-full rounded-full bg-[var(--ab-success)] transition-[width] duration-500" style={{ width: `${(done / plan.entries.length) * 100}%` }} />
        </span>
        <Icon icon={ChevronDown} size={14} className={cn('shrink-0 text-muted transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className="max-h-[38vh] overflow-y-auto border-t border-[var(--ab-hairline)] px-3.5 py-2">
          <PlanChecklist part={plan} live={live} />
        </div>
      ) : null}
    </motion.div>
  );
}
