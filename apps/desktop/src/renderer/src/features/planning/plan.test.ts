import { describe, expect, it } from 'vitest';
import type { Routine } from '@appubot/protocol';
import { MANY, dayStart, monthDays, nextDay, planDays, weekDays, zoneOffset } from './plan';

const routine = (id: string, schedule: string, extra: Partial<Routine> = {}): Routine => ({
  id, botId: 'bot_a', name: id, prompt: 'p', schedule, enabled: true, deliverTo: 'notify', createdAt: 0, updatedAt: 0, ...extra,
});
// a Monday, at midnight here
const MON = new Date(2026, 11, 7).getTime();
const week = weekDays(MON, 1);
const at = (day: number, h: number, m = 0) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.getTime(); };

describe('planning', () => {
  it('lays out a week from its first day, and a month as six whole weeks', () => {
    expect(week).toHaveLength(8);
    expect(week[0]).toBe(MON);
    expect(new Date(week[7]!).getDay()).toBe(1);
    const days = monthDays(new Date(2026, 11, 15).getTime(), 1);
    expect(days).toHaveLength(43);
    expect(new Date(days[0]!).getDate()).toBe(30); // Monday 30 November
    expect(days.every((d, i) => i === 0 || d > days[i - 1]!)).toBe(true);
  });

  it('places each run on its day, from now on', () => {
    const plan = planDays([routine('digest', '0 9 * * 1-5'), routine('weekly', '30 18 * * 0')], week, { now: at(MON, 10) });
    // Monday's 9:00 has passed
    expect(plan.get(MON)).toBeUndefined();
    expect(plan.get(nextDay(MON))!.map((i) => [i.routine.id, i.runs])).toEqual([['digest', [at(nextDay(MON), 9)]]]);
    expect(plan.get(nextDay(MON, 5))).toBeUndefined();
    expect(plan.get(nextDay(MON, 6))!.map((i) => [i.routine.id, i.runs])).toEqual([['weekly', [at(nextDay(MON, 6), 18, 30)]]]);
  });

  it('makes a routine that runs all day one item, with its first runs and its last', () => {
    const plan = planDays([routine('poll', '*/10 9-17 * * *')], week, { now: MON });
    const item = plan.get(MON)![0]!;
    expect(item.frequent).toBe(true);
    expect(item.runs).toHaveLength(MANY);
    expect(item.runs[0]).toBe(at(MON, 9));
    expect(item.last).toBe(at(MON, 17, 50));
  });

  it('leaves out a paused routine and one whose schedule it cannot read', () => {
    const plan = planDays([routine('off', '0 9 * * *', { enabled: false }), routine('bad', 'every day')], week, { now: MON });
    expect(plan.size).toBe(0);
  });

  it('reads the schedule in the computer\'s zone when it is another', () => {
    const here = zoneOffset(Intl.DateTimeFormat().resolvedOptions().timeZone, at(MON, 12))!;
    const tokyo = zoneOffset('Asia/Tokyo', at(MON, 12))!;
    expect(tokyo).toBe(540);
    expect(zoneOffset('Asia/Kolkata', at(MON, 12))).toBe(330);
    expect(zoneOffset('Not/AZone', at(MON, 12))).toBeNull();
    // 9:00 in Tokyo, whatever this machine's zone
    const plan = planDays([routine('tokyo', '0 9 * * *')], weekDays(MON, 1), { now: MON - 2 * 86_400_000, timeZone: 'Asia/Tokyo' });
    const runs = [...plan.values()].flat().flatMap((i) => i.runs);
    expect(runs.length).toBeGreaterThan(5);
    for (const r of runs) expect(new Date(r).getUTCHours()).toBe(0);
    expect(here).toBe(-new Date(at(MON, 12)).getTimezoneOffset() || 0);
    expect(dayStart(at(MON, 15))).toBe(MON);
  });
});
