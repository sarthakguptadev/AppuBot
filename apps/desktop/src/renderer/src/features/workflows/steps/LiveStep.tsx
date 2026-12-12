// A running agent step's progress on its card: its bot at work, what it is doing now and the step before, read from
// the step's own chat as it streams in (loaded once the step starts, as a chat opened in the background is). When the
// bot asks something or waits on an approval, the card says it needs you and answers it in place.
import { useEffect } from 'react';
import type { Bot, Message } from '@appubot/protocol';
import { botWorkKind, botWorkMood, liveStepLabel, previousStepLabel } from '@appubot/chat-core';
import { BotAvatar } from '../../../components/ui';
import { loadConversation } from '../../../lib/actions';
import { useStore } from '../../../lib/store';
import { useT } from '../../../lib/i18n';
import { AnsweredLookContext, type AnsweredLook } from '../../chat/Answered';
import { AskApprovals, AskCard, useThreadAsks } from './StepAsks';

const NO_PARTS: Message['parts'] = [];
/** a question answered here leaves the step's card at once: the step's own chat keeps the exchange */
const GONE: AnsweredLook = { exchange: () => null, line: () => null };

export function LiveStep({ threadId, bot }: { threadId: string; bot?: Bot }) {
  const t = useT();
  useEffect(() => { void loadConversation(threadId); }, [threadId]);
  const reply = useStore((s) => {
    const c = s.convo[threadId];
    if (!c) return undefined;
    for (let i = c.ids.length - 1; i >= 0; i--) { const m = c.byId[c.ids[i]!]; if (m?.role === 'agent') return m; }
    return undefined;
  });
  const { questions, approvals } = useThreadAsks(threadId);
  const parts = reply?.parts ?? NO_PARTS;
  if (questions.length || approvals.length) {
    return (
      <div className="wf-asks" data-wf-asks="" onPointerDown={(e) => e.stopPropagation()}>
        <div className="wf-live" role="status" aria-live="polite">
          <BotAvatar bot={bot} size={26} mood="needs-you" />
          <span className="truncate">{t('chat.header.needsYou')}</span>
        </div>
        <AnsweredLookContext.Provider value={GONE}>{questions.map((q) => <AskCard key={q.questionId} part={q} bot={bot} />)}</AnsweredLookContext.Provider>
        <AskApprovals requests={approvals} bot={bot} />
      </div>
    );
  }
  const before = previousStepLabel(parts);
  return (
    <div className="wf-live" role="status" aria-live="polite">
      <BotAvatar bot={bot} size={26} mood={botWorkMood(parts)} work={botWorkKind(parts)} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{liveStepLabel(parts) ?? t('chat.turn.working')}</span>
        {before ? <span className="truncate text-[12px] text-[var(--wf-muted)]">{before}</span> : null}
      </span>
    </div>
  );
}
