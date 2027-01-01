import { describe, expect, it } from 'vitest';
import { cronToSpec, specToCron } from './schedule';
import { cronToHuman, routineScheduleText } from './format';

describe('routine schedules', () => {
  it('reads cron back into what the editor picks, and writes it again unchanged', () => {
    for (const cron of ['15 * * * *', '0 9 * * *', '30 8 * * 1-5', '0 18 * * 1,3,5', '0 7 1 * *']) expect(specToCron(cronToSpec(cron))).toBe(cron);
    expect(cronToSpec('0 9 * * 1-5')).toEqual({ kind: 'weekdays', hour: 9, minute: 0 });
    expect(cronToSpec('0 18 * * MON,WED,FRI')).toEqual({ kind: 'days', days: [1, 3, 5], hour: 18, minute: 0 });
    expect(cronToSpec('*/15 9-17 * * *')).toEqual({ kind: 'custom', cron: '*/15 9-17 * * *' });
  });
  it('says a list of days in words', () => {
    expect(cronToHuman('0 18 * * 1,3,5')).toMatch(/^Mon, Wed and Fri at /);
  });

  it('reads a step of one as every minute or every hour', () => {
    expect(cronToHuman('*/1 * * * *')).toBe('Every minute');
    expect(cronToHuman('0 */1 * * *')).toBe('Every hour');
  });

  it('says hour windows, yearly dates and one-offs in words', () => {
    expect(cronToHuman('0 9-17/2 * * 1-5')).toMatch(/^Every 2 hours, 9.*–5.*, weekdays$/);
    expect(cronToHuman('30 8-20 * * 0,6')).toMatch(/^Every hour at :30, 8.*–8.*, Sat and Sun$/);
    expect(cronToHuman('0 9 15 3 *')).toMatch(/^Every year on Mar 15 at /);
    expect(cronToHuman('*/15 9-18 * * 1-5')).toMatch(/^Every 15 minutes, 9.*–6.*, weekdays$/);
    expect(routineScheduleText({ schedule: '0 16 10 1 *', once: new Date(2031, 0, 10, 16).getTime() })).toMatch(/^Once on Jan 10, 2031 at /);
    expect(routineScheduleText({ schedule: '0 9 * * 1-5' })).toBe(cronToHuman('0 9 * * 1-5'));
  });
});
