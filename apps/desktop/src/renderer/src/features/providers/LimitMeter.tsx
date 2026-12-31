/** A used-up plan limit in words, beside a model in the picker. How much is left of a plan is on the Usage page only. */
import { modelLimitText, type LimitTone, type ModelLimits } from '@appubot/chat-core';
import { cn } from '../../components/ui';

export const TONE_TEXT: Record<LimitTone, string> = { ok: 'text-muted', low: 'text-attention', out: 'text-danger', extra: 'text-attention' };

/** "Back in 1h 20m", or "Extra usage" for one that carries on billed. */
export function ModelLimitBadge({ limits, now }: { limits: ModelLimits; now: number }) {
  return <span className={cn('shrink-0 text-tiny whitespace-nowrap', TONE_TEXT[limits.tone])}>{modelLimitText(limits, now)}</span>;
}
