import { describe, expect, it } from 'vitest';
import { dayChipLabel, daySetLabel } from './scheduleParts';

const t = (k: string) => ({ 'planning.sched.everyDay': 'Every day', 'planning.sched.weekdays': 'Weekdays', 'planning.sched.weekends': 'Weekends' })[k] ?? k;

describe('day sets in words', () => {
  it('names every day, weekdays and weekends', () => {
    expect(daySetLabel([0, 1, 2, 3, 4, 5, 6], t)).toBe('Every day');
    expect(daySetLabel([5, 4, 3, 2, 1], t)).toBe('Weekdays');
    expect(daySetLabel([6, 0], t)).toBe('Weekends');
  });
  it('reads three or more days in a row as a range, fewer as a list', () => {
    expect(daySetLabel([1, 2, 3], t)).toBe('Mon–Wed');
    expect(daySetLabel([1, 3], t)).toBe('Mon, Wed');
    expect(daySetLabel([1, 2, 3, 5], t)).toBe('Mon–Wed, Fri');
  });
  it('runs Saturday on into Sunday', () => {
    expect(daySetLabel([0, 5, 6], t)).toBe('Fri–Sun');
    expect(daySetLabel([0, 3, 6], t)).toBe('Sun, Wed, Sat');
  });
  it('counts the days when the words run long', () => {
    expect(dayChipLabel([0, 2, 4, 6], t)).toBe('4 days');
    expect(dayChipLabel([1, 2, 3], t)).toBe('Mon–Wed');
  });
});
