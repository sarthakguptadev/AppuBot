import { describe, expect, it } from 'vitest';
import type { Routine, RoutineRun } from '@appubot/protocol';
import { DAY_CAP, byHour, droppedSettings, firstRun, sameZone, historyStatus, canCreateOn, dayStart, startTime, monthDays, nextDay, planDays, upcoming, weekDays, zoneOffset } from './planning';
import { DEFAULT_SENTENCE } from './scheduleSentence';

const routine = (id: string, schedule: string, extra: Partial<Routine> = {}): Routine => ({
  id, botId: 'bot_a', name: id, prompt: 'p', schedule, enabled: true, deliverTo: 'notify', createdAt: 0, updatedAt: 0, ...extra,
});
// a Monday, at midnight here
const MON = new Date(2026, 11, 7).getTime();
const week = weekDays(MON);
const at = (day: number, h: number, m = 0) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.getTime(); };

describe('planning', () => {
  it('lays out a week from Monday, and a month as the whole weeks it touches', () => {
    expect(week).toHaveLength(8);
    expect(weekDays(nextDay(MON, 3))[0]).toBe(MON);
    expect(new Date(week[7]!).getDay()).toBe(1);
    const dec = monthDays(new Date(2026, 11, 15).getTime());
    expect(dec).toHaveLength(36);
    expect(new Date(dec[0]!).getDate()).toBe(30); // Monday 30 November
    expect(dec.every((d, i) => i === 0 || d > dec[i - 1]!)).toBe(true);
    // February 2027 starts on a Monday and fills exactly four weeks
    expect(monthDays(new Date(2027, 1, 10).getTime())).toHaveLength(29);
    // August 2027 starts on a Sunday: six weeks
    expect(monthDays(new Date(2027, 7, 10).getTime())).toHaveLength(43);
  });

  it('places each run on its day, from now on', () => {
    const plan = planDays([routine('digest', '0 9 * * 1-5'), routine('weekly', '30 18 * * 0')], week, { now: at(MON, 10) });
    expect(plan.get(MON)).toBeUndefined();
    expect(plan.get(nextDay(MON))!.map((r) => [r.routine.id, r.at, r.status])).toEqual([['digest', at(nextDay(MON), 9), 'scheduled']]);
    expect(plan.get(nextDay(MON, 5))).toBeUndefined();
    expect(plan.get(nextDay(MON, 6))!.map((r) => [r.routine.id, r.at])).toEqual([['weekly', at(nextDay(MON, 6), 18, 30)]]);
  });

  it('shows what already ran with how it went, beside what is still to come', () => {
    const digest = routine('digest', '0 9 * * 1-5');
    const ran = (day: number, status: RoutineRun['status'], id = 'digest'): RoutineRun => ({ routineId: id, botId: 'bot_a', at: at(day, 9), status });
    const history = [ran(MON, 'succeeded'), ran(nextDay(MON), 'failed'), ran(nextDay(MON, 2), 'running'), ran(nextDay(MON, 2), 'succeeded', 'gone'), ran(nextDay(MON, -1), 'succeeded')];
    const plan = planDays([digest], week, { now: at(nextDay(MON, 2), 10), history });
    expect(plan.get(MON)!.map((r) => r.status)).toEqual(['completed']);
    expect(plan.get(nextDay(MON))!.map((r) => r.status)).toEqual(['failed']);
    expect(plan.get(nextDay(MON, 2))!.map((r) => r.status)).toEqual(['running']);
    expect(plan.get(nextDay(MON, 3))!.map((r) => r.status)).toEqual(['scheduled']);
    expect(['queued', 'succeeded', 'cancelled', 'skipped'].map((x) => historyStatus(x === 'queued' ? 'running' : x as RoutineRun['status']))).toEqual(['running', 'completed', 'completed', 'failed']);
  });

  it('lists every run of a routine that runs all day, in time order with the others', () => {
    const plan = planDays([routine('poll', '0 9-17 * * *'), routine('lunch', '30 12 * * *')], week, { now: MON });
    const day = plan.get(MON)!;
    expect(day).toHaveLength(10);
    expect(day[0]!.at).toBe(at(MON, 9));
    expect(day.map((r) => r.routine.id).indexOf('lunch')).toBe(4);
    expect(planDays([routine('busy', '* * * * *')], week, { now: MON }).get(MON)).toHaveLength(DAY_CAP);
  });

  it('shows a switched-off routine once a day as paused, and leaves out one it cannot read', () => {
    const plan = planDays([routine('off', '0 9,15 * * *', { enabled: false }), routine('bad', 'every day')], week, { now: MON });
    expect(plan.get(MON)!.map((r) => [r.routine.id, r.at, r.status])).toEqual([['off', at(MON, 9), 'paused']]);
    expect(plan.size).toBe(7);
  });

  it('lists the next runs of the routines that are on', () => {
    const list = upcoming([routine('a', '0 9 * * *'), routine('b', '0 10 * * 1'), routine('off', '0 8 * * *', { enabled: false })], { now: at(MON, 9, 30) });
    expect(list.map((r) => [r.routine.id, r.at])).toEqual([
      ['b', at(MON, 10)],
      ['a', at(nextDay(MON), 9)],
      ['a', at(nextDay(MON, 2), 9)],
      ['a', at(nextDay(MON, 3), 9)],
      ['a', at(nextDay(MON, 4), 9)],
      ['a', at(nextDay(MON, 5), 9)],
    ]);
  });

  it('groups a day by the hour', () => {
    const runs = planDays([routine('a', '0,30 9 * * *'), routine('b', '15 11 * * *')], week, { now: MON }).get(MON)!;
    expect(byHour(runs).map(([h, l]) => [h, l.length])).toEqual([[at(MON, 9), 2], [at(MON, 11), 1]]);
  });

  it('reads the schedule in the computer\'s zone when it is another', () => {
    const here = zoneOffset(Intl.DateTimeFormat().resolvedOptions().timeZone, at(MON, 12))!;
    expect(zoneOffset('Asia/Tokyo', at(MON, 12))).toBe(540);
    expect(zoneOffset('Asia/Kolkata', at(MON, 12))).toBe(330);
    expect(zoneOffset('Not/AZone', at(MON, 12))).toBeNull();
    // 9:00 in Tokyo, whatever this machine's zone
    const plan = planDays([routine('tokyo', '0 9 * * *')], weekDays(MON), { now: MON - 2 * 86_400_000, timeZone: 'Asia/Tokyo' });
    const runs = [...plan.values()].flat();
    expect(runs.length).toBeGreaterThan(5);
    for (const r of runs) expect(new Date(r.at).getUTCHours()).toBe(0);
    expect(here).toBe(-new Date(at(MON, 12)).getTimezoneOffset() || 0);
    expect(dayStart(at(MON, 15))).toBe(MON);
  });

  it('offers a new routine from today on, at the hour picked, the next whole hour today or 9:00 later', () => {
    expect(canCreateOn(nextDay(MON, -1), at(MON, 10))).toBe(false);
    expect(canCreateOn(MON, at(MON, 22, 59))).toBe(true);
    expect(canCreateOn(MON, at(MON, 23, 5))).toBe(false);
    expect(canCreateOn(nextDay(MON), at(MON, 23, 5))).toBe(true);
    expect(startTime(MON, at(MON, 10, 20))).toBe('11:00');
    expect(startTime(MON, at(MON, 10, 20), 15)).toBe('15:00');
    expect(startTime(MON, at(MON, 10, 20), 8)).toBe('11:00');
    expect(startTime(nextDay(MON), at(MON, 10, 20))).toBe('09:00');
    expect(startTime(nextDay(MON), at(MON, 10, 20), 7)).toBe('07:00');
  });

  it('places a one-off on its one day, and lists it until its time passes', () => {
    const when = at(nextDay(MON, 2), 15);
    const one = routine('once', '0 15 9 12 *', { once: when });
    expect([...planDays([one], week, { now: at(MON, 10) }).values()].flat().map((r) => r.at)).toEqual([when]);
    expect(upcoming([one], { now: at(MON, 10) }).map((r) => r.at)).toEqual([when]);
    expect(upcoming([one], { now: when + 1 })).toEqual([]);
    expect([...planDays([{ ...one, enabled: false }], week, { now: at(MON, 10) }).values()].flat().map((r) => r.status)).toEqual(['paused']);
    // just ran: only its run, even while the page's clock is a little behind
    const ran = { id: 'x', routineId: one.id, at: when + 900, status: 'succeeded' } as never;
    expect([...planDays([{ ...one, enabled: false }], week, { now: when - 30_000, history: [ran] }).values()].flat().map((r) => r.status)).toEqual(['completed']);
  });

  it('reads a routine in its own zone before the computer\'s', () => {
    const plan = planDays([routine('tokyo', '0 9 * * *', { timeZone: 'Asia/Tokyo' })], weekDays(MON), { now: MON - 2 * 86_400_000, timeZone: 'America/New_York' });
    const runs = [...plan.values()].flat();
    expect(runs.length).toBeGreaterThan(5);
    for (const r of runs) expect(new Date(r.at).getUTCHours()).toBe(0);
  });

  it('notices a computer that dropped run settings it was sent', () => {
    const got = routine('r', '0 9 * * *');
    expect(droppedSettings({ once: 5 }, got)).toBe(true);
    expect(droppedSettings({ newThread: true }, got)).toBe(true);
    expect(droppedSettings({ onLimit: 'skip', onMissed: 'once' }, { ...got, onLimit: 'skip', onMissed: 'once' })).toBe(false);
    expect(droppedSettings({ onLimit: 'wait', onMissed: 'skip', newThread: false }, got)).toBe(false);
  });

  it('treats a zone and its old name as one', () => {
    expect(sameZone('Asia/Kolkata', 'Asia/Calcutta')).toBe(true);
    expect(sameZone('Europe/Kiev', 'Europe/Kyiv')).toBe(true);
    expect(sameZone('Asia/Kolkata', 'Asia/Tokyo')).toBe(false);
    expect(sameZone('Not/AZone', 'Not/AZone')).toBe(true);
  });
});

it('stops at the runs a day asked for', () => {
  const day = new Date(2026, 11, 14).getTime();
  const busy = { id: 'r1', botId: 'b1', name: 'Busy', prompt: 'p', schedule: '*/5 * * * *', enabled: true, deliverTo: 'notify', createdAt: 0, updatedAt: 0 } as Routine;
  const days = [day, nextDay(day), nextDay(day, 2)];
  expect([...planDays([busy], days, { now: day, perDay: 1 }).values()].map((l) => l.length)).toEqual([1, 1]);
  expect([...planDays([busy], days, { now: day }).values()].map((l) => l.length)).toEqual([DAY_CAP, DAY_CAP]);
});

describe('firstRun', () => {
  // a Monday, 10:30 here
  const now = new Date(2026, 11, 14, 10, 30).getTime();
  it('is the first time a repeating schedule comes round', () => {
    expect(firstRun({ ...DEFAULT_SENTENCE, kind: 'daily', time: '09:00', days: [1, 2, 3, 4, 5] }, now)).toBe(new Date(2026, 11, 15, 9).getTime());
    expect(firstRun({ ...DEFAULT_SENTENCE, kind: 'yearly', time: '08:15', month: 3, day: 1 }, now)).toBe(new Date(2027, 2, 1, 8, 15).getTime());
  });
  it('is a one-off’s own time, and none once that has passed', () => {
    expect(firstRun({ ...DEFAULT_SENTENCE, kind: 'once', date: '2026-12-14', time: '11:00' }, now)).toBe(new Date(2026, 11, 14, 11).getTime());
    expect(firstRun({ ...DEFAULT_SENTENCE, kind: 'once', date: '2026-12-14', time: '10:00' }, now)).toBeNull();
  });
  it('is none for a cron that can’t be read', () => {
    expect(firstRun({ ...DEFAULT_SENTENCE, kind: 'custom', cron: '99 9 * * *' }, now)).toBeNull();
  });
});
