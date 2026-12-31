import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from './i18n';
import { toolPriceLine, toolPriceText } from './paidTools';

describe('what a tool costs, in words', () => {
  afterEach(() => { setLocale('en', false); });

  it('says the price, and From where others do it for more', () => {
    expect(toolPriceLine({ price: { credits: 1.2, rule: 'result' } })).toBe('1.2 credits per result');
    expect(toolPriceLine({ price: { credits: 0.0495, rule: 'found' }, from: true })).toBe('From 0.0495 credits when found');
  });

  it('says Free for one that costs nothing, and what comes after it', () => {
    const price = { credits: 0, rule: 'call' } as const;
    expect(toolPriceText(price)).toBe('Free');
    expect(toolPriceLine({ price })).toBe('Free');
    expect(toolPriceLine({ price, from: true, paidFrom: 0.015 })).toBe('Free, then from 0.015 credits');
  });
});
