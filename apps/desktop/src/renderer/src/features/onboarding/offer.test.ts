import { describe, expect, it } from 'vitest';
import type { CloudCatalog } from '@appubot/protocol';
import { FALLBACK_FROM, cheapestMonthly, cloudPriceLine } from './offer';

const price = (dollars: number) => ({ amount: dollars * 100, currency: 'USD', display: `$${dollars}`, interval: 'month', taxInclusive: false });
const catalog = (amounts: Array<number | null>) => ({ plans: amounts.map((a, i) => ({ id: `p${i}`, ...(a === null ? {} : { monthly: price(a) }) })) }) as unknown as CloudCatalog;

describe('what is free and what is paid', () => {
  it('takes the cheapest monthly price from the catalog, whatever the order', () => {
    expect(cheapestMonthly(catalog([49, 19, 109]))).toBe('$19');
    expect(cheapestMonthly(catalog([null, 79, 29]))).toBe('$29');
  });
  it('falls back to the smallest plan’s price until the catalog has come', () => {
    expect(cheapestMonthly(null)).toBe(FALLBACK_FROM);
    expect(cheapestMonthly(catalog([]))).toBe(FALLBACK_FROM);
  });
  it('the cloud computer’s line: a paid trial is never called free', () => {
    expect(cloudPriceLine('$19', 3, '$1')).toBe('3 days for $1, then from $19/mo');
    expect(cloudPriceLine('$19', 3, '$1')).not.toMatch(/free/i);
    expect(cloudPriceLine('$19', 0)).toBe('From $19/mo');
  });
});
