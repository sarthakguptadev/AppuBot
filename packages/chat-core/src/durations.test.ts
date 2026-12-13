import { describe, expect, it } from 'vitest';
import { elapsedText, spanText } from './durations';

describe('elapsedText: a clock that is still running', () => {
  it('shows whole units, rounded down, the largest one and the next when it is not zero', () => {
    expect(elapsedText(0)).toBe('0s');
    expect(elapsedText(999)).toBe('0s');
    expect(elapsedText(12_999)).toBe('12s');
    expect(elapsedText(59_999)).toBe('59s');
    expect(elapsedText(60_000)).toBe('1m');
    expect(elapsedText(64_000)).toBe('1m 4s');
    expect(elapsedText(3_600_000)).toBe('1h');
    expect(elapsedText(3_604_000)).toBe('1h');
    expect(elapsedText(3_900_000)).toBe('1h 5m');
    expect(elapsedText(86_400_000)).toBe('1d');
    expect(elapsedText(86_400_000 + 59 * 60_000)).toBe('1d');
    expect(elapsedText(93_600_000)).toBe('1d 2h');
    expect(elapsedText(30 * 86_400_000)).toBe('30d');
  });

  it('reads negative time as none', () => {
    expect(elapsedText(-5_000)).toBe('0s');
  });
});

describe('spanText: how long something took', () => {
  it('reads milliseconds, then tenths of a second, then whole seconds', () => {
    expect(spanText(0)).toBe('1ms');
    expect(spanText(0.2)).toBe('1ms');
    expect(spanText(850)).toBe('850ms');
    expect(spanText(999.4)).toBe('999ms');
    expect(spanText(1_000)).toBe('1.0s');
    expect(spanText(4_240)).toBe('4.2s');
    expect(spanText(10_000)).toBe('10s');
    expect(spanText(23_400)).toBe('23s');
  });

  it('rounds to the nearest second past a minute and then reads like the running clock', () => {
    expect(spanText(60_000)).toBe('1m');
    expect(spanText(64_600)).toBe('1m 5s');
    expect(spanText(3_599_600)).toBe('1h');
    expect(spanText(93_600_000)).toBe('1d 2h');
  });

  it('reads bad input as no time', () => {
    expect(spanText(-1)).toBe('0ms');
    expect(spanText(Number.NaN)).toBe('0ms');
    expect(spanText(Number.POSITIVE_INFINITY)).toBe('0ms');
  });
});
