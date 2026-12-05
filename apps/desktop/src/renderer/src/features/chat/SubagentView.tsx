/**
 * A subagent's chat, in its tab of the top bar (2026-12-05): to read, not to write to. The brief it was given as the
 * message it got, the steps it took as they came, and its answer, live while it works.
 */
import { useMemo } from 'react';
import { DotAvatar, Spinner } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { ChatMarkdown } from './Markdown';
import { ToolRow } from './ToolRow';
import { subTabs } from './subTabs';
import { subagents } from './turnExtras';
import { useThreadMessages } from './useThreadMessages';

export function SubagentView({ threadId, id }: { threadId: string; id: string }) {
  const t = useT();
  const messages = useThreadMessages(threadId);
  const agent = useMemo(() => subagents(messages).find((a) => a.toolCallId === id), [messages, id]);
  if (!agent) return <div className="flex flex-1 items-center justify-center text-ui text-muted">{t('chat.subagents.gone')}</div>;
  const state = agent.state === 'running' ? 'thinking' : agent.state === 'failed' ? 'error' : 'success';
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 [scrollbar-gutter:stable]">
        <div className="chat-column flex flex-col gap-5 py-6">
          <div className="ab-fade-up flex items-center gap-3">
            <DotAvatar look={agent.look} color={agent.color} size={44} state={state} />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-lead font-semibold text-fg">{agent.name}</span>
              <span className="truncate text-note text-muted">{agent.kind ? `${agent.kind} · ` : ''}{t(`chat.subagents.state.${agent.state}`)}</span>
            </div>
          </div>
          <div className="flex justify-end">
            <div className="max-w-[85%] rounded-[20px] bg-surface-2 px-4 py-2.5 text-copy whitespace-pre-wrap text-fg">
              <div className="mb-1 text-note font-semibold text-muted">{agent.task}</div>
              {agent.prompt ?? ''}
            </div>
          </div>
          {agent.steps.length ? (
            <div className="flex flex-col">
              {agent.steps.map((s) => <ToolRow key={s.toolCallId} part={s} settled={agent.state !== 'running'} endedAt={agent.endedAt} />)}
            </div>
          ) : null}
          {agent.state === 'running' ? <p className="flex items-center gap-2 text-ui text-muted"><Spinner size={12} />{t('chat.subagents.working')}</p> : null}
          {agent.answer ? (
            <div className="flex items-start gap-3">
              <DotAvatar look={agent.look} color={agent.color} size={26} state="idle" still />
              <div className="min-w-0 flex-1"><ChatMarkdown text={agent.answer} /></div>
            </div>
          ) : null}
        </div>
      </div>
      {/* in place of the composer: it reads only */}
      <div className="shrink-0 px-5 pb-4">
        <div className="chat-column flex items-center justify-between gap-3 rounded-[18px] bg-surface-2 px-4 py-3 text-ui text-muted ab-edge">
          <span>{t('chat.subagents.readOnly')}</span>
          <button type="button" onClick={() => subTabs.show(threadId, null)} className="ab-press shrink-0 rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] px-3 py-1 text-ui font-medium text-fg hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]">{t('chat.subagents.back')}</button>
        </div>
      </div>
    </div>
  );
}
