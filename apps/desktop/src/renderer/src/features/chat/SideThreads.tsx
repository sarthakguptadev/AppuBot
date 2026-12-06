// Side threads in the chat (protocol `Thread.task`, chat-core sideThreads.ts): a side thread's report where the thread
// that started it reads it (a card on the system part that carries it), the bar above the composer listing a chat's
// side threads while any goes. (A side thread's header links back to its chat: ChatHeader's ParentLink.)
import { useMemo } from 'react';
import { catalogModel, type Part, type TaskState, type Thread } from '@appubot/protocol';
import { TASK_STATE_ORDER, childrenOf, formatClockDuration, formatDuration, isLiveTask, isOpenTask, threadTitle } from '@appubot/chat-core';
import { AlertCircle, Check, Workflow } from '../../components/ui/icons';
import { Button, Icon, cn } from '../../components/ui';
import { StatusMark, shownState, type ThreadMark } from '../../components/layout/ThreadList';
import { call, openThread } from '../../lib/actions';
import { t, tn, useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { AgentGlyph } from '../providers/ModelPicker';
import { NoticeCard } from './NoticeCard';

type SystemPart = Extract<Part, { type: 'system' }>;
type ReportLook = 'done' | 'failed' | 'blocked' | 'question' | 'stopped';

/** how long a side thread took, as its card says it: seconds under a minute, then whole minutes and up */
export function tookText(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  return ms < 60_000 ? formatDuration(ms) : formatClockDuration(Math.round(ms / 60_000) * 60_000);
}

/** a report's status (a plain string on the wire) as the card draws it; one a later version adds reads as done */
export function reportLook(status: string): ReportLook {
  return status === 'failed' || status === 'blocked' || status === 'question' || status === 'stopped' ? status : 'done';
}

const LABEL: Record<ReportLook, () => string> = {
  done: () => t('sidebar.task.done'),
  failed: () => t('sidebar.task.failed'),
  blocked: () => t('sidebar.task.blocked'),
  question: () => t('chat.task.question'),
  stopped: () => t('sidebar.task.stopped'),
};

/** the card's tinted status circle: a check, the danger mark, the attention dot, a small square */
function ReportCircle({ look }: { look: ReportLook }) {
  const base = 'mt-0.5 grid size-6 shrink-0 place-items-center rounded-full';
  if (look === 'done') return <span className={cn(base, 'bg-[color-mix(in_srgb,var(--ab-success)_16%,transparent)] text-success')}><Icon icon={Check} size={13} /></span>;
  if (look === 'failed') return <span className={cn(base, 'bg-[color-mix(in_srgb,var(--ab-danger)_14%,transparent)] text-danger')}><Icon icon={AlertCircle} size={13} /></span>;
  if (look === 'stopped') return <span className={cn(base, 'bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)]')}><span className="size-[7px] rounded-[2px] bg-[color-mix(in_srgb,var(--ab-fg)_38%,transparent)]" /></span>;
  return <span className={cn(base, 'bg-[color-mix(in_srgb,var(--ab-attention)_18%,transparent)]')}><span className="size-[7px] rounded-full bg-attention" /></span>;
}

/**
 * A side thread's report in the thread that started it, in the failure card's surface and shape: a tinted status
 * circle, the side thread's title, one line of where it ended (status, the agent's mark, the model that answered,
 * how long it took), its summary (three lines at most) and Open, which goes to it.
 */
export function TaskReportCard({ part }: { part: SystemPart }) {
  useT();
  const task = part.task!;
  const agent = useStore((s) => (task.providerId ? s.providers.find((p) => p.id === task.providerId) : undefined));
  const model = useStore((s) => {
    if (!task.modelId) return undefined;
    const own = s.threads.find((x) => x.id === task.threadId)?.models.find((m) => m.id === task.modelId)?.name;
    return own ?? (task.providerId ? catalogModel(s.catalogs[task.providerId], task.modelId)?.name : undefined) ?? task.modelId;
  });
  const look = reportLook(task.status);
  const line = [LABEL[look](), model, tookText(task.tookMs)].filter(Boolean).join(' · ');
  return (
    <section aria-label={task.title} data-report={look} className="chat-generative glass-raised squircle w-full max-w-[34rem] rounded-card">
      <div className="flex flex-col gap-2 px-4 pt-3.5 pb-3.5">
        <div className="flex items-start gap-2.5">
          <ReportCircle look={look} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-copy leading-snug font-semibold text-fg" title={task.title}>{task.title}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-ui leading-snug text-muted">
              {agent ? <AgentGlyph agent={agent} size={13} className="shrink-0 opacity-80" /> : null}
              <span className="truncate">{line}</span>
            </span>
          </div>
          <Button size="sm" variant="secondary" className="shrink-0" onClick={() => void openThread(task.threadId)}>{t('chat.task.open')}</Button>
        </div>
        {part.text.trim() ? <p className="selectable line-clamp-3 ps-[34px] text-ui leading-snug break-words text-fg-2" title={part.text}>{part.text}</p> : null}
      </div>
    </section>
  );
}

const rank = (s: TaskState): number => TASK_STATE_ORDER.indexOf(s);
const markFor = (s: TaskState): ThreadMark => s;

/** A chat's side threads for its bar: those not done, strongest first (then newest), how many are done, and whether one waits on the person. */
export function barOf(all: readonly Thread[], id: string, pending: ReadonlySet<string>): { open: { thread: Thread; state: TaskState }[]; done: number; live: Thread[]; needsYou: boolean } {
  const kids = childrenOf(all, id);
  const open = kids.filter(isOpenTask).map((k) => ({ thread: k, state: pending.has(k.id) ? 'waiting' as const : shownState(k, all) }));
  open.sort((a, b) => rank(a.state) - rank(b.state) || b.thread.createdAt - a.thread.createdAt);
  return { open, done: kids.length - open.length, live: kids.filter(isLiveTask), needsYou: open.some((o) => o.state === 'waiting') };
}

/**
 * Above the composer while any of the chat's side threads still goes, in the notice card's look: Threads, one pill
 * per side thread not done (its mark and title; a click opens it), how many are done, and Stop all. Its icon carries
 * the attention dot while one waits on the person.
 */
export function ThreadsBar({ thread }: { thread: Thread }) {
  useT();
  const all = useStore((s) => s.threads);
  const pending = useStore((s) => s.pendingPermissions);
  const bar = useMemo(() => barOf(all, thread.id, new Set(pending.map((p) => p.threadId))), [all, thread.id, pending]);
  if (!bar.live.length) return null;
  const stopAll = () => { for (const k of bar.live) void call('threads.task', { id: k.id, action: 'stop' }, { errorTitle: t('composer.stopFailed') }); };
  return (
    <NoticeCard
      icon={Workflow}
      tone={bar.needsYou ? 'attention' : undefined}
      title={t('nav.panel.threads')}
      detail={(
        <div className="-ms-0.5 mt-1 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [mask-image:linear-gradient(to_right,#000_calc(100%-24px),transparent)]">
          {bar.open.map(({ thread: k, state }) => (
            <button
              key={k.id}
              type="button"
              data-thread-id={k.id}
              onClick={() => void openThread(k.id)}
              title={threadTitle(k)}
              className={cn(
                'ab-pill ab-press squircle flex h-6 max-w-[11rem] shrink-0 items-center gap-1.5 rounded-full ps-1.5 pe-2.5 text-note text-fg-2 outline-none',
                'bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)] focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]',
              )}
            >
              <StatusMark mark={markFor(state)} />
              <span className="truncate">{threadTitle(k)}</span>
            </button>
          ))}
        </div>
      )}
    >
      {bar.done ? <span className="pe-1 text-note text-muted tabular-nums">{t('chat.task.done', { count: bar.done })}</span> : null}
      <Button size="sm" variant="ghost" className="text-muted" onClick={stopAll}>{t('chat.task.stopAll')}</Button>
    </NoticeCard>
  );
}

/**
 * The threads a turn of the main thread started (the system part's `started`), in the report card's surface: how many,
 * then a row for each (where it stands, its title, the model it runs on) that opens it. A thread the snapshot doesn't
 * hold yet is left out until it comes.
 */
export function StartedCard({ part }: { part: SystemPart }) {
  useT();
  const ids = part.started!.threadIds;
  const all = useStore((s) => s.threads);
  const pending = useStore((s) => s.pendingPermissions);
  const rows = useMemo(() => ids.map((id) => all.find((x) => x.id === id)).filter((x): x is Thread => !!x), [ids, all]);
  const providers = useStore((s) => s.providers);
  return (
    <section aria-label={tn('chat.task.started', ids.length)} className="chat-generative glass-raised squircle w-full max-w-[34rem] rounded-card">
      <div className="flex flex-col px-1.5 pt-2.5 pb-1.5">
        <span className="px-2.5 pb-1 text-ui leading-snug text-muted">{tn('chat.task.started', ids.length)}</span>
        {rows.map((k) => {
          const waiting = pending.some((p) => p.threadId === k.id);
          const st = waiting ? 'waiting' : shownState(k, all);
          const agent = providers.find((p) => p.id === k.providerId);
          const model = k.models.find((m) => m.id === k.modelId)?.name;
          return (
            <button
              key={k.id}
              type="button"
              data-thread-id={k.id}
              onClick={() => void openThread(k.id)}
              className="ab-press flex h-9 w-full items-center gap-2.5 rounded-[calc(var(--radius-card)-6px)] px-2.5 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]"
            >
              <StatusMark mark={markFor(st)} />
              <span className="min-w-0 flex-1 truncate text-copy text-fg">{threadTitle(k)}</span>
              {agent ? <AgentGlyph agent={agent} size={13} className="shrink-0 opacity-80" /> : null}
              {model ? <span className="shrink-0 text-ui text-muted">{model}</span> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}
