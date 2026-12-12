// A chat with nothing in it whose agent can't start (startProblemState.ts): the failed turn's card under the bot, with its
// sign-in, another model or Try again, so a new bot on a signed-out or broken agent never sits on its avatar alone.
import { useMemo, useState } from 'react';
import type { Bot, Thread } from '@appubot/protocol';
import { rpc } from '../../lib/gateway';
import { toastCallError } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { FixCard } from './FailureCard';
import { startProblem } from './startProblemState';

export function StartProblem({ thread, bot }: { thread: Thread | undefined; bot: Bot }) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const f = useMemo(() => startProblem(thread, bot, providers), [thread, bot, providers]);
  const [busy, setBusy] = useState(false);
  if (!f) return null;
  // Try again starts the agent once more and waits for it: started, the bot says hello; else a newer failure shows
  const retry = () => {
    if (busy) return;
    setBusy(true);
    void rpc('threads.warm', { botId: bot.id, ...(thread ? { threadId: thread.id } : {}), retry: true })
      .catch((e: unknown) => toastCallError(e, t('app.error.openThread')))
      .finally(() => setBusy(false));
  };
  return <FixCard f={f} fixes={f.fixes} thread={thread} provider={providers.find((p) => p.id === (thread?.providerId ?? bot.providerId))} busy={busy} onRetry={retry} />;
}
