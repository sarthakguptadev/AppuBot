import { describe, expect, it } from 'vitest';
import { ECO_AUTO_PERCENT, ecoActive } from './entities';

describe('eco mode', () => {
  const now = 1_000_000;
  it('is on until its end, or until turned off', () => {
    expect(ecoActive({ eco: { on: true, until: now + 1 } }, now)).toMatchObject({ on: true, why: 'set' });
    expect(ecoActive({ eco: { on: true, until: now - 1 } }, now).on).toBe(false);
    expect(ecoActive({ eco: { on: true } }, now).on).toBe(true);
    expect(ecoActive({}, now).on).toBe(false);
  });
  it('turns on by itself near the plan\'s limits when asked to', () => {
    expect(ecoActive({ eco: { on: false, auto: true } }, now, ECO_AUTO_PERCENT)).toMatchObject({ on: true, why: 'limits' });
    expect(ecoActive({ eco: { on: false, auto: true } }, now, 40).on).toBe(false);
    expect(ecoActive({ eco: { on: false } }, now, 99).on).toBe(false);
  });
});
