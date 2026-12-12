import { describe, expect, it } from 'vitest';
import { OPEN_DELAY, WARM_MS, openDelay, tipTiming } from './tooltipTiming';

describe('tooltip timing', () => {
  it('waits a moment before the first tooltip', () => {
    expect(openDelay(10_000, null, false)).toBe(OPEN_DELAY);
    expect(OPEN_DELAY).toBe(150);
  });

  it('opens at once while one shows or just closed', () => {
    expect(openDelay(10_000, null, true)).toBe(0);
    expect(openDelay(10_000, 10_000 - WARM_MS, false)).toBe(0);
    expect(openDelay(10_000, 10_000 - WARM_MS - 1, false)).toBe(OPEN_DELAY);
  });

  it('counts the tooltip on screen until it closes', () => {
    const close = tipTiming.opened();
    expect(tipTiming.delay()).toBe(0);
    close();
    expect(tipTiming.delay()).toBe(0);
  });
});
