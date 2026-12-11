import { describe, expect, it } from 'vitest';
import { DEFAULT_SENTENCE, cronOfSentence, hintOf, problemOf, scheduleFields, sentenceFrom, sentenceOf, switchKind, type Sentence } from './scheduleSentence';

const s = (p: Partial<Sentence>): Sentence => ({ ...DEFAULT_SENTENCE, ...p });
const round = (cron: string) => cronOfSentence(sentenceFrom(cron));

describe('schedule as a sentence', () => {
  it('reads each kind back from its cron, and writes the same cron', () => {
    expect(sentenceFrom('15 * * * *')).toMatchObject({ kind: 'hourly', minute: 15, every: 1, from: 0, to: 23, days: [1, 2, 3, 4, 5, 6, 0] });
    expect(sentenceFrom('0 9-17/2 * * 1-5')).toMatchObject({ kind: 'hourly', every: 2, from: 9, to: 17, days: [1, 2, 3, 4, 5] });
    expect(sentenceFrom('30 8 * * *')).toMatchObject({ kind: 'daily', time: '08:30', days: [1, 2, 3, 4, 5, 6, 0] });
    expect(sentenceFrom('0 9 * * 1,3,5')).toMatchObject({ kind: 'daily', days: [1, 3, 5] });
    expect(sentenceFrom('0 16 * * 6')).toMatchObject({ kind: 'weekly', time: '16:00', weekday: 6 });
    expect(sentenceFrom('0 9 15 * *')).toMatchObject({ kind: 'monthly', day: 15 });
    expect(sentenceFrom('0 9 15 3 *')).toMatchObject({ kind: 'yearly', day: 15, month: 3 });
    for (const c of ['15 * * * *', '0 */4 * * *', '0 9-17/2 * * 1-5', '5 8-20 * * 0,6', '30 8 * * *', '0 9 * * 1-5', '0 9 * * 1,3,5', '0 16 * * 6', '0 9 15 * *', '0 9 15 3 *']) expect(round(c)).toBe(c);
  });

  it('keeps a cron it cannot show as Custom', () => {
    for (const c of ['*/5 * * * *', '0 9 * * MON-FRI', '0 9 1,15 * *', '0 9 * 1-6 *', '0 0 9 * * *', '0 9-17/5 * * *']) expect(sentenceFrom(c)).toMatchObject({ kind: 'custom', cron: c });
  });

  it('names what is wrong, one thing at a time', () => {
    expect(problemOf(s({ kind: 'daily', days: [] }))).toBe('pickDay');
    expect(problemOf(s({ kind: 'yearly', month: 2, day: 30 }))).toBe('noDate');
    expect(problemOf(s({ kind: 'yearly', month: 4, day: 31 }))).toBe('noDate');
    expect(problemOf(s({ kind: 'yearly', month: 2, day: 29 }))).toBeNull();
    expect(problemOf(s({ kind: 'custom', cron: '  ' }))).toBe('cronMissing');
    expect(problemOf(s({ kind: 'custom', cron: `0 9 * * ${'1,'.repeat(130)}1` }))).toBe('cronLong');
    expect(problemOf(s({ kind: 'custom', cron: 'every day' }))).toBe('cronBad');
    expect(cronOfSentence(s({ kind: 'yearly', month: 2, day: 30 }))).toBeNull();
  });

  it('gives a hint where one helps', () => {
    expect(hintOf(s({ kind: 'monthly', day: 31 }))).toBe('monthSkips');
    expect(hintOf(s({ kind: 'monthly', day: 28 }))).toBeNull();
    expect(hintOf(s({ kind: 'yearly', month: 2, day: 29 }))).toBe('leapDay');
    expect(hintOf(s({ kind: 'custom', cron: '0 9 * * *' }))).toBe('cronFields');
  });

  it('carries what was picked across kinds', () => {
    const weekly = s({ kind: 'weekly', weekday: 6, time: '16:00' });
    expect(cronOfSentence(switchKind(weekly, 'daily'))).toBe('0 16 * * 6');
    expect(switchKind(s({ kind: 'daily', days: [3, 5] }), 'weekly').weekday).toBe(3);
    expect(switchKind(weekly, 'custom')).toMatchObject({ kind: 'custom', cron: '0 16 * * 6' });
  });

  it('writes a one-off as its minute on its day, refuses a time gone, and clears it when the routine repeats again', () => {
    const now = new Date(2026, 11, 7, 10, 0).getTime();
    const at = new Date(2026, 11, 9, 16, 30).getTime();
    const once = s({ kind: 'once', date: '2026-12-09', time: '16:30' });
    expect(problemOf(once, now)).toBeNull();
    expect(cronOfSentence(once, now)).toBe('30 16 9 12 *');
    expect(scheduleFields(once, undefined, now)).toEqual({ schedule: '30 16 9 12 *', once: at });
    expect(problemOf(s({ kind: 'once', date: '2026-12-07', time: '09:00' }), now)).toBe('past');
    expect(problemOf(s({ kind: 'once', date: '2027-02-30', time: '09:00' }), now)).toBe('noDate');
    expect(scheduleFields(once, undefined, at + 60_000)).toBeNull();
    const weekly = s({ kind: 'weekly', weekday: 3, time: '09:00' });
    expect(scheduleFields(weekly, { once: at }, now)).toEqual({ schedule: '0 9 * * 3', once: null });
    expect(scheduleFields(weekly, {}, now)).toEqual({ schedule: '0 9 * * 3' });
    expect(sentenceOf({ schedule: '30 16 9 12 *', once: at })).toMatchObject({ kind: 'once', date: '2026-12-09', time: '16:30' });
    expect(sentenceOf({ schedule: '30 16 9 12 *' })).toMatchObject({ kind: 'yearly', day: 9, month: 12 });
  });
});
