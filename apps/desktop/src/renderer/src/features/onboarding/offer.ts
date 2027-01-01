/**
 * What is free and what is paid, in setup's words (the computer step's two choices). The price is the
 * catalog's cheapest monthly plan, and the trial uses chat-core's own wording, so setup never says a price the
 * checkout doesn't. Before the catalog has come (a first launch offline) the price falls back to the smallest plan's
 * at the time of writing. Pure: tested with vitest.
 */
import type { CloudCatalog } from '@appubot/protocol';
import { cloudPromoFrom, trialFree } from '@appubot/chat-core';
import { t } from '../../lib/i18n';

/** the smallest plan's monthly price, said while the catalog hasn't come yet */
export const FALLBACK_FROM = '$19';

/** "$19": the cheapest monthly price on sale, or the fallback. */
export function cheapestMonthly(catalog: Pick<CloudCatalog, 'plans'> | null | undefined): string {
  return (catalog?.plans ?? [])
    .map((p) => p.monthly)
    .filter((p): p is NonNullable<typeof p> => !!p)
    .sort((a, b) => a.amount - b.amount)[0]?.display ?? FALLBACK_FROM;
}

/** This computer's tag, everywhere: it is free, and says so in one word. */
export const freeTag = (): string => t('onboarding.offer.free');

/**
 * The cloud computer's price line: "3 days for $1, then from $19/mo" while a first plan starts with a trial that costs
 * `trialPrice`, else "From $19/mo". A trial with no price of its own gets chat-core's word for it.
 */
export function cloudPriceLine(cheapest: string, trialDays: number, trialPrice?: string): string {
  if (trialDays <= 0) return t('onboarding.offer.from', { price: cheapest });
  return t('onboarding.offer.trial', { trial: trialFree(trialDays, trialPrice), from: cloudPromoFrom(trialDays, cheapest) });
}
