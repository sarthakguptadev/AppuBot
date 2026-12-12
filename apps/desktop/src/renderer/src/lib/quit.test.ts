import { describe, expect, it } from 'vitest';
import { quitHintLine } from './quit';

describe('the quit hint', () => {
  it('names one or two working bots, then the first two and others', () => {
    expect(quitHintLine(['Appu'])).toBe('Appu is working');
    expect(quitHintLine(['Appu', 'Ledger'])).toBe('Appu and Ledger are working');
    expect(quitHintLine(['Appu', 'Ledger', 'Scout', 'Echo'])).toBe('Appu, Ledger and others are working');
  });
});
