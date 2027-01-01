// A turn that failed, as a card with what fixes it (2026-11-17, the owner's "for model errors and other stuff make
// cards instead of a red error, with the ability to fix, like a model pick"; rules and words in chat-core
// `turnFailure.ts`): what went wrong in plain words, then the fixes for it right there: the chat's own model picker,
// Try again (the same message once more), Sign in (the agent's sign-in, started on its row in Settings › Agents) /
// Install (Settings › Agents), New thread, the plans where the account's has no AI for the bot. The agent's own words sit under them, small, to read or copy. The card shows
// only while its message is the chat's latest (once the chat moves on it leaves), and never for a session the app
// closed itself ("Session closed").
import { useState } from 'react';
import { PLAN_REQUIRED, type Message, type Provider, type Thread } from '@appubot/protocol';
import { agentDisplayName, turnFailure, type FailureFix, type TurnFailure } from '@appubot/chat-core';
import { AlertTriangle, Cloud, LogIn, RefreshCw } from '../../components/ui/icons';
import { Button, Icon, contextMenu } from '../../components/ui';
import { failureMenuItems } from './chatMenus';
import { sendMessage } from '../../lib/actions';
import { ui, useStore } from '../../lib/store';
import { ThreadModelPicker } from './ComposerBar';
import { resendOf } from './resend';
import { useT } from '../../lib/i18n';
import { copyText } from './copyImage';
import { useCloudStart } from '../onboarding/cloudStart';
import { useCredits } from '../brain/credits';
import { useSharedBrain } from '../brain/BrainChatNotice';

export function FailureCard({ msg, botName }: { msg: Message; botName: string }) {
  const thread = useStore((s) => s.threads.find((x) => x.id === msg.threadId));
  const providers = useStore((s) => s.providers);
  const provider = providers.find((p) => p.id === thread?.providerId);
  // the message this turn answered (the user's last one before it, with whatever it carried), and whether this is the
  // chat's latest message
  const asked = useStore((s) => {
    const c = s.convo[msg.threadId];
    const at = c ? c.ids.indexOf(msg.id) : -1;
    if (!c || at < 0) return undefined;
    for (let i = at - 1; i >= 0; i--) {
      const m = c.byId[c.ids[i]!];
      if (!m) continue;
      return m.role === 'user' && resendOf(m) ? m : undefined;
    }
    return undefined;
  });
  const latest = useStore((s) => { const c = s.convo[msg.threadId]; return !!c && c.ids[c.ids.length - 1] === msg.id; });
  const [busy, setBusy] = useState(false);
  // only Free is ever asked for a plan, so a month of credits means one was bought since
  const planOn = !!useCredits(useSharedBrain())?.month && msg.stopReason === PLAN_REQUIRED;
  // its bot's chats carry on: a try again starts a fresh session (the computer's), never a new chat
  const f = turnFailure(msg.error, { botName, agentName: provider ? agentDisplayName(provider, providers) : undefined, asked: !!asked, fresh: true, stopReason: msg.stopReason, planOn });
  const fixes: FailureFix[] = latest && thread ? f.fixes : [];
  // the same message once more, its pictures and files too; always a message (never the answer to a question)
  const retry = async () => {
    const again = asked ? resendOf(asked) : null;
    if (!thread || !again || busy) return;
    setBusy(true);
    try { await sendMessage(thread.botId, thread.id, again.text, again.images, { attachments: again.attachments, asMessage: true }); } finally { setBusy(false); }
  };
  // a failure is only shown while it is the chat's latest message: once the chat moves on it leaves the transcript, and
  // a session the app closed itself (a reload, a quit, a stop) was never a failure to show
  if (!latest || /^session closed\b/i.test((msg.error ?? '').trim())) return null;
  return <FixCard f={f} fixes={fixes} thread={thread} provider={provider} busy={busy} onRetry={() => void retry()} />;
}

/** a model server the person added themselves: the one thing that answers without a plan */
const OWN_MODEL = 'endpoint:';

/**
 * The card itself, for a failed turn and for a chat whose agent couldn't start (StartProblem.tsx): what went wrong,
 * the fixes in `fixes` (Try again is `onRetry`'s), and the agent's own words. Where only a plan helps, no model picker,
 * unless a model server of the person's own is there to pick.
 */
export function FixCard({ f, fixes, thread, provider, busy, onRetry }: {
  f: TurnFailure; fixes: readonly FailureFix[]; thread: Thread | undefined; provider: Provider | undefined; busy: boolean; onRetry: () => void;
}) {
  const t = useT();
  const picks = useStore((s) => !!thread && fixes.includes('model') && (f.kind !== 'plan' || s.providers.some((p) => p.id.startsWith(OWN_MODEL) && !p.locked)));
  const buttons = fixes.filter((x) => x !== 'model');
  const retry = onRetry;
  // this computer's AI has reached its limit: the cloud's carries on
  const cloud = useCloudStart();
  const toCloud = f.kind === 'limit' ? cloud : undefined;
  return (
    <section
      aria-label={f.title}
      onContextMenu={contextMenu(failureMenuItems({
        retry: fixes.includes('retry'),
        detail: !!f.detail,
        on: { retry, copy: () => copyText(f.detail ?? '') },
      }))}
      className="chat-generative glass-raised squircle w-full max-w-[34rem] rounded-card">
      <div className="flex flex-col gap-3 px-4 pt-3.5 pb-3.5">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--ab-warning)_16%,transparent)] text-warning">
            <Icon icon={AlertTriangle} size={13} />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-copy font-medium text-fg">{f.title}</span>
            {f.body ? <span className="text-ui text-muted">{f.body}</span> : null}
          </div>
        </div>
        {picks && thread ? (
          // the chat's own picker, here: a pick goes to this chat at once, and Try again sends on it
          <div className="ab-pill squircle flex items-center justify-between gap-3 rounded-control bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] py-1 pe-1.5 ps-3">
            <span className="shrink-0 text-ui text-muted">{t('chat.failure.model')}</span>
            <ThreadModelPicker thread={thread} side="top" align="end" className="min-w-0 [&>button]:text-ui [&_.truncate]:min-w-0 [&_.truncate]:shrink" />
          </div>
        ) : null}
        {buttons.length || toCloud ? (
          <div className="flex flex-wrap items-center gap-2">
            {toCloud ? <Button size="sm" variant="primary" icon={Cloud} onClick={toCloud}>{t('onboarding.first.cloud')}</Button> : null}
            {buttons.map((fix, i) => {
              const variant = i === 0 && !toCloud ? 'primary' : 'secondary';
              if (fix === 'plans') return <Button key={fix} size="sm" variant={variant} onClick={() => ui.openPlans()}>{t('billing.choosePlan')}</Button>;
              if (fix === 'retry') return <Button key={fix} size="sm" variant={variant} icon={RefreshCw} loading={busy} onClick={retry}>{t('chat.failure.retry')}</Button>;
              // Sign in starts the agent's sign-in on its row in Settings › Agents; Install opens the page
              if (fix === 'agents') return <Button key={fix} size="sm" variant={variant} icon={LogIn} onClick={() => (f.kind === 'sign-in' && provider ? ui.signInToAgent(provider.id) : ui.openSettings('providers'))}>{f.agentsLabel}</Button>;
              return null;
            })}
          </div>
        ) : null}
        {f.detail ? <p className="selectable line-clamp-3 text-note break-words text-[color-mix(in_srgb,var(--ab-fg)_42%,transparent)]" title={f.detail}>{f.detail}</p> : null}
      </div>
    </section>
  );
}
