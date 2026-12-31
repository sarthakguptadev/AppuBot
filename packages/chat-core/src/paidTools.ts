/** The Marketplace's tools in words (protocol `paidTools.ts`): what one costs, exactly as the service that does it charges. */
import type { PaidTool, PaidToolPrice } from '@appubot/protocol';
import { intlLocale, t, tn } from './i18n';

/** credits to the last decimal: a call often costs a small part of one ("0.0495 credits") */
export const exactCredits = (n: number, locale = intlLocale()): string => tn('credits.amount', n, { count: new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(n) });

/** "0.0495 credits when found", or "Free" */
export const toolPriceText = (p: PaidToolPrice): string => (p.credits === 0 ? t('tools.price.free') : t(`tools.price.${p.rule}`, { amount: exactCredits(p.credits) }));

/** the same, "From" where others do it for more, and what comes after a free one */
export const toolPriceLine = (x: Pick<PaidTool, 'price' | 'from' | 'paidFrom'>): string => (x.price.credits === 0 ? (x.paidFrom ? t('tools.price.freeThen', { amount: exactCredits(x.paidFrom) }) : t('tools.price.free'))
  : x.from ? t('tools.price.from', { price: toolPriceText(x.price) }) : toolPriceText(x.price));
