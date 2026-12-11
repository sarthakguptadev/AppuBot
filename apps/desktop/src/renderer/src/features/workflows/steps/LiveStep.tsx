// A running agent step's progress on its card: its bot at work, what it is doing now and the step before, read from
// the step's own chat as it streams in (loaded once the step starts, like a chat opened in the background).
import { useEffect } from 'react';
import type { Bot, Message } from '@appubot/protocol';
import { botWorkKind, botWorkMood, liveStepLabel, previousStepLabel } from '@appubot/chat-core';
import { BotAvatar } from '../../../components/ui';
import { loadConversation } from '../../../lib/actions';
import { useStore } from '../../../lib/store';
import { useT } from '../../../lib/i18n';

const NO_PARTS: Message['parts'] = [];

export function LiveStep({ threadId, bot }: { threadId: string; bot?: Bot }) {
  const t = useT();
  useEffect(() => { void loadConversation(threadId); }, [threadId]);
  const reply = useStore((s) => {
    const c = s.convo[threadId];
    if (!c) return undefined;
    for (let i = c.ids.length - 1; i >= 0; i--) { const m = c.byId[c.ids[i]!]; if (m?.role === 'agent') return m; }
    return undefined;
  });
  const parts = reply?.parts ?? NO_PARTS;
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
