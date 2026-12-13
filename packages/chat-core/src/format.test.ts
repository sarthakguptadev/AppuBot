import { describe, expect, it } from 'vitest';
import { clockTime, setClockStyle } from './format';

describe('clock style', () => {
  it('writes times in 12 or 24 hours when asked', () => {
    const t = new Date(2026, 9, 27, 19, 28).getTime();
    setClockStyle('24h');
    expect(clockTime(t)).toMatch(/19:28/);
    setClockStyle('12h');
    expect(clockTime(t)).toMatch(/7:28/);
    setClockStyle('auto');
  });
});
