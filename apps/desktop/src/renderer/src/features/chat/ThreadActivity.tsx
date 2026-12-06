/**
 * At the chat header's right (2026-12-05): what the agent left running beside its reply.
 *  - "1 task": its background terminals; the menu lists each with its command, whether it still runs, and what it
 *    printed last.
 *  - Its subagents: their characters side by side; the menu lists each with its name, its job and how it is doing,
 *    and one opens its chat in a tab of the top bar, to read only (SubagentView).
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, SquareTerminal, XCircle } from '../../components/ui/icons';
import { BotAvatar, Icon, Popover, Spinner, cn } from '../../components/ui';
import { getLocale } from '@appubot/chat-core';
import { useT } from '../../lib/i18n';
import { subTabs } from './subTabs';
import { backgroundTasks, liveSubagents, liveTasks, subagents, type BgTask, type Subagent, type TaskState } from './turnExtras';
import { useThreadMessages } from './useThreadMessages';

/** the menus' look: the app's own (Menu.tsx's glass popover, rounded, its rows) */
const PANEL = 'rounded-pop p-1.5 ab-pop-up';
const ROW = 'squircle flex w-full items-center gap-2.5 rounded-menu-row px-2 py-2 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]';
const HEADING = 'px-2.5 pt-1 pb-1.5 text-note font-medium text-muted';

const CHIP = 'ab-edge ab-pill squircle no-drag flex h-8 min-w-0 items-center gap-1.5 rounded-full bg-surface-2 ps-2 pe-2.5 text-ui font-medium text-fg-2 outline-none hover:bg-surface-3 hover:text-fg aria-expanded:bg-surface-3 aria-expanded:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';

const TONE: Record<TaskState | Subagent['state'], string> = { running: 'bg-accent', done: 'bg-[var(--ab-success)]', failed: 'bg-danger', stopped: 'bg-[color-mix(in_srgb,var(--ab-fg)_35%,transparent)]' };

function StateDot({ state }: { state: keyof typeof TONE }) {
  return <span aria-hidden className={cn('size-2 shrink-0 rounded-full', TONE[state], state === 'running' && 'animate-pulse')} />;
}

/** A subagent's avatar: one of Appu's own shapes in its colour, at work while it runs. */
export function SubagentAvatar({ agent, size, still }: { agent: Pick<Subagent, 'shape' | 'color' | 'state'>; size: number; still?: boolean }) {
  return <BotAvatar shape={agent.shape} color={agent.color} size={size} mood={agent.state === 'running' ? 'working' : 'rest'} still={still ?? agent.state !== 'running'} cheer={false} />;
}

/** The time, a minute at a time: what has been finished for an hour leaves the bar without anything else changing. */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);
  return now;
}

const clock = (ts?: number) => (ts ? new Date(ts).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' }) : '');

function TasksMenu({ tasks }: { tasks: BgTask[] }) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const running = tasks.filter((x) => x.state === 'running').length;
  return (
    <>
      <button ref={anchor} type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={CHIP}>
        <Icon icon={SquareTerminal} size={15} />
        <span className="hidden tabular-nums @[640px]:inline">{t('chat.tasks.count', { count: running || tasks.length })}</span>
        <span className="tabular-nums @[640px]:hidden">{running || tasks.length}</span>
        {running ? <Spinner size={11} className="text-accent" /> : null}
        <Icon icon={ChevronDown} size={12} className="text-muted" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} align="end" label={t('chat.tasks.title')} className={cn('w-[400px]', PANEL)}>
        <div className={HEADING}>{t('chat.tasks.title')}</div>
        <div className="flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto overscroll-contain">
          {tasks.map((x) => (
            <div key={x.id} className="squircle rounded-menu-row px-2 py-2 hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]">
              <div className="flex items-center gap-2">
                <StateDot state={x.state} />
                <code className="min-w-0 flex-1 truncate font-mono text-note text-fg">{x.command}</code>
                <span className="shrink-0 text-[11px] text-muted">{t(`chat.tasks.state.${x.state}`)}{x.startedAt ? ` · ${clock(x.startedAt)}` : ''}</span>
              </div>
              {x.description ? <div className="mt-1 truncate text-note text-muted">{x.description}</div> : null}
              {x.output ? <pre className="selectable mt-2 max-h-40 overflow-auto rounded-[10px] bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] p-2.5 font-mono text-[11px] leading-4 whitespace-pre-wrap text-fg-2">{x.output.split('\n').slice(-30).join('\n')}</pre> : null}
            </div>
          ))}
        </div>
      </Popover>
    </>
  );
}

function SubagentsMenu({ list, threadId }: { list: Subagent[]; threadId: string }) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const running = list.filter((a) => a.state === 'running').length;
  return (
    <>
      <button ref={anchor} type="button" aria-expanded={open} aria-label={t('chat.subagents.title')} onClick={() => setOpen((o) => !o)} className={CHIP}>
        <span className="flex -space-x-2">
          {list.slice(0, 2).map((a) => (
            <span key={a.toolCallId} className="rounded-full ring-2 ring-[var(--ab-surface-2,var(--ab-bg))]">
              <SubagentAvatar agent={a} size={20} />
            </span>
          ))}
        </span>
        <span className="hidden tabular-nums @[640px]:inline">{t('chat.subagents.count', { count: running || list.length })}</span>
        <span className="tabular-nums @[640px]:hidden">{running || list.length}</span>
        <Icon icon={ChevronDown} size={12} className="text-muted" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} align="end" label={t('chat.subagents.title')} className={cn('w-[340px]', PANEL)}>
        <div className={HEADING}>{t('chat.subagents.title')}</div>
        <div className="flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto overscroll-contain">
          {list.map((a) => (
            <button
              key={a.toolCallId}
              type="button"
              onClick={() => { setOpen(false); subTabs.open(threadId, a.toolCallId); }}
              className={ROW}
            >
              <SubagentAvatar agent={a} size={34} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5 text-ui font-semibold text-fg">{a.name}{a.kind ? <span className="truncate text-[11px] font-normal text-muted">{a.kind}</span> : null}</span>
                <span className="truncate text-note text-muted">{a.task}</span>
              </span>
              {a.state === 'running' ? <Spinner size={12} className="text-accent" /> : <Icon icon={a.state === 'failed' ? XCircle : CheckCircle2} size={15} className={a.state === 'failed' ? 'text-danger' : 'text-[var(--ab-success)]'} />}
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}

export const ThreadActivity = memo(function ThreadActivity({ threadId }: { threadId: string }) {
  const messages = useThreadMessages(threadId);
  const now = useMinuteNow();
  const tasks = useMemo(() => liveTasks(backgroundTasks(messages), now), [messages, now]);
  const agents = useMemo(() => liveSubagents(subagents(messages), now), [messages, now]);
  if (!tasks.length && !agents.length) return null;
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {tasks.length ? <TasksMenu tasks={tasks} /> : null}
      {agents.length ? <SubagentsMenu list={agents} threadId={threadId} /> : null}
    </div>
  );
});
