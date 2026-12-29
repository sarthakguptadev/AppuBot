import { describe, expect, it } from 'vitest';
import { DEFAULT_SENTENCE, cronOfSentence, runsPerDay, hintOf, problemOf, scheduleFields, sentenceFrom, sentenceOf, switchKind, type ScheduleSentence } from './scheduleSentence';

const s = (p: Partial<ScheduleSentence>): ScheduleSentence => ({ ...DEFAULT_SENTENCE, ...p });
const round = (cron: string) => cronOfSentence(sentenceFrom(cron));

describe('schedule as a sentence', () => {
  it('reads each kind back from its cron, and writes the same cron', () => {
    expect(sentenceFrom('15 * * * *')).toMatchObject({ kind: 'hourly', minute: 15, every: 1, window: null, days: [1, 2, 3, 4, 5, 6, 0] });
    expect(sentenceFrom('0 9-17/2 * * 1-5')).toMatchObject({ kind: 'hourly', every: 2, window: { start: '09:00', end: '17:00' }, days: [1, 2, 3, 4, 5] });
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

describe('hourly windows', () => {
  const h = (p: Partial<ScheduleSentence>) => s({ kind: 'hourly', days: [0, 1, 2, 3, 4, 5, 6], ...p });
  it('runs all day, or from its window\'s start to the last step before its end', () => {
    expect(cronOfSentence(h({ window: null, every: 1, minute: 20 }))).toBe('20 * * * *');
    expect(cronOfSentence(h({ window: null, every: 3, minute: 0 }))).toBe('0 */3 * * *');
    expect(cronOfSentence(h({ window: { start: '09:00', end: '18:00' }, every: 1 }))).toBe('0 9-18 * * *');
    expect(cronOfSentence(h({ window: { start: '09:30', end: '18:00' }, every: 2 }))).toBe('30 9-17/2 * * *');
  });
  it('carries a window past midnight into the next morning on the same step', () => {
    expect(cronOfSentence(h({ window: { start: '22:00', end: '02:00' }, every: 1 }))).toBe('0 22-23,0-2 * * *');
    expect(cronOfSentence(h({ window: { start: '21:00', end: '03:00' }, every: 3 }))).toBe('0 21-23/3,0-3/3 * * *');
    expect(cronOfSentence(h({ window: { start: '22:00', end: '00:30' }, every: 4 }))).toBe('0 22-23/4 * * *');
    expect(sentenceFrom('0 22-23,0-2 * * *')).toMatchObject({ kind: 'hourly', every: 1, window: { start: '22:00', end: '02:00' } });
    expect(sentenceFrom('0 21-23/3,0-3/3 * * *')).toMatchObject({ kind: 'hourly', every: 3, window: { start: '21:00', end: '03:00' } });
    expect(sentenceFrom('0 22-23,5-7 * * *').kind).toBe('custom');
  });
  it('counts the runs a day', () => {
    expect(runsPerDay({ window: null, every: 1 })).toBe(24);
    expect(runsPerDay({ window: null, every: 8 })).toBe(3);
    expect(runsPerDay({ window: { start: '09:00', end: '18:00' }, every: 3 })).toBe(4);
    expect(runsPerDay({ window: { start: '22:00', end: '02:00' }, every: 1 })).toBe(5);
  });
});

describe('switching kind', () => {
  // Wednesday 10 June 2026, 14:30
  const now = new Date(2026, 5, 10, 14, 30).getTime();
  it('starts a one-off today, or tomorrow once its time has passed', () => {
    expect(switchKind(s({ kind: 'daily', time: '16:00' }), 'once', now).date).toBe('2026-06-10');
    expect(switchKind(s({ kind: 'daily', time: '09:00' }), 'once', now).date).toBe('2026-06-11');
  });
  it('carries the days over, else every day; a weekly day is the first one, else today', () => {
    expect(switchKind(s({ kind: 'weekly', weekday: 2 }), 'hourly', now)).toMatchObject({ days: [2], every: 1, window: { start: '09:00', end: '18:00' } });
    expect(switchKind(s({ kind: 'monthly' }), 'daily', now).days).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(switchKind(s({ kind: 'daily', days: [5, 1] }), 'weekly', now).weekday).toBe(1);
    expect(switchKind(s({ kind: 'monthly' }), 'weekly', now).weekday).toBe(3);
  });
  it('takes a monthly or yearly day from today, or from the other', () => {
    expect(switchKind(s({ kind: 'daily' }), 'monthly', now).day).toBe(10);
    expect(switchKind(s({ kind: 'yearly', month: 2, day: 29 }), 'monthly', now).day).toBe(29);
    expect(switchKind(s({ kind: 'daily' }), 'yearly', now)).toMatchObject({ month: 6, day: 10 });
    expect(switchKind(s({ kind: 'monthly', day: 31 }), 'yearly', now)).toMatchObject({ month: 6, day: 30 });
  });
});
