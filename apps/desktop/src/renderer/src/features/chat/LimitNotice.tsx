// Above the composer while the chat's model has a window used up: its usage limit reached (until the reset, or pick
// another model), or its plan used up and its agent going on paid credits. Dismissed for the chat until it comes back.
import type { Thread } from '@appubot/protocol';
import { agentDisplayName, holdTime, limitsForModel } from '@appubot/chat-core';
import { Clock, Sparkles, X } from '../../components/ui/icons';
import { Button } from '../../components/ui';
import { useNow } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { NoticeCard } from './NoticeCard';

const dismissedLimits = new Set<string>();

export interface LimitNoticeState { key: string; tone: 'out' | 'extra'; agent: string; backAt?: number }

/** the notice for this chat's model now, if one shows (one dismissed stays away until its caller draws again) */
export function useLimitNotice(thread: Thread | undefined): LimitNoticeState | null {
  const now = useNow();
  const limits = useStore((s) => s.limits);
  const providers = useStore((s) => s.providers);
  const name = useStore((s) => (thread?.modelId ? s.catalogs[thread.providerId]?.models.find((m) => m.id === thread.modelId)?.name : undefined));
  if (!thread || thread.held) return null;
  const left = limitsForModel(limits?.find((l) => l.providerId === thread.providerId), { id: thread.modelId ?? '', name }, now);
  if (left?.tone !== 'out' && left?.tone !== 'extra') return null;
  const key = `${thread.id}:${thread.providerId}:${left.tone}:${left.backAt ?? ''}`;
  if (dismissedLimits.has(key)) return null;
  const p = providers.find((x) => x.id === thread.providerId);
  return { key, tone: left.tone, agent: p ? agentDisplayName(p, providers) : thread.providerId, ...(left.backAt ? { backAt: left.backAt } : {}) };
}

export function LimitNotice({ state, onDismiss }: { state: LimitNoticeState; onDismiss: () => void }) {
  const t = useT();
  const now = useNow();
  const time = state.backAt && state.backAt > now ? holdTime(state.backAt, now) : undefined;
  const out = state.tone === 'out';
  const title = out ? t('chat.limit.out') : t('chat.limit.extra');
  const detail = out ? (time ? t('chat.limit.outDetail', { agent: state.agent, time }) : t('chat.limit.outPick'))
    : time ? t('chat.limit.extraDetail', { time }) : t('chat.limit.extraLater');
  return (
    <NoticeCard icon={out ? Clock : Sparkles} tone={out ? 'danger' : 'attention'} title={title} detail={detail}>
      <Button
        size="icon-xs"
        variant="ghost"
        icon={X}
        aria-label={t('chat.limit.dismiss')}
        title={t('chat.limit.dismiss')}
        onClick={() => { dismissedLimits.add(state.key); onDismiss(); }}
      />
    </NoticeCard>
  );
}
