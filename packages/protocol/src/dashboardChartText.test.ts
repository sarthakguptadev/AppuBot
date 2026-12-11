import { describe, expect, it } from 'vitest';
import { DashboardChartSchema } from './dashboard';
import { chartFromText, chartNumber } from './dashboardChartText';

const chart = (text: string) => DashboardChartSchema.parse(chartFromText(text));

describe('a chart written as text lines', () => {
  it('reads option lines, then a header row and its data rows, in or out of a fence', () => {
    const c = chart('```chart\ntype: bar\ntitle: Money\ncolour: blue\nunit: USD\nstacked: yes\nmonth,Revenue,Costs\nJan,1200,800\nFeb,"1,450",-\n```');
    expect(c.type).toBe('bar');
    expect(c.unit).toBe('USD');
    expect(c.stacked).toBe(true);
    expect(c.labels).toEqual(['Jan', 'Feb']);
    expect(c.series).toEqual([{ name: 'Revenue', values: [1200, 1450] }, { name: 'Costs', values: [800, null] }]);
  });

  it('takes numbers with spaces, underscores, a currency sign, a percent sign or thousands, and marks missing ones', () => {
    expect(chartNumber(' $1_200 ')).toBe(1200);
    expect(chartNumber('-€3.5')).toBe(-3.5);
    expect(chartNumber('12%')).toBe(12);
    expect(chartNumber('1,234,567.5')).toBe(1234567.5);
    expect(chartNumber('1 000')).toBe(1000);
    for (const m of ['', '-', 'n/a', 'NA', 'null', 'None']) expect(chartNumber(m)).toBeNull();
    expect(chartNumber('lots')).toBeUndefined();
  });

  it('reads a scatter, a sankey, candles and a gantt from the columns each one reads', () => {
    const s = chart('type: scatter\nteam,hours,points\nA,1,2\nA,2,3\nB,4,1');
    expect(s.axes).toEqual({ x: 'hours', y: 'points' });
    expect(s.series.map((x) => [x.name, x.points])).toEqual([['A', [[1, 2], [2, 3]]], ['B', [[4, 1]]]]);
    expect(chart('type: sankey\nfrom,to,amount\nPay,Rent,900').links).toEqual([{ source: 'Pay', target: 'Rent', value: 900 }]);
    expect(chart('type: candlestick\ndate,open,high,low,close,volume\n2026-12-01,1,3,0.5,2,100').candles).toEqual([{ open: 1, high: 3, low: 0.5, close: 2, volume: 100 }]);
    expect(chart('type: gantt\ntask,start,end,group\nShip,2026-12-01,2026-12-04,Build').tasks).toEqual([{ name: 'Ship', start: '2026-12-01', end: '2026-12-04', group: 'Build' }]);
  });

  it('says what is wrong when it can\'t be read', () => {
    expect(() => chartFromText('month,value\nJan,1')).toThrow(/type line/);
    expect(() => chartFromText('type: donut\na,b\nc,1')).toThrow(/isn't a chart type/);
    expect(() => chartFromText('type: line\nmonth,value')).toThrow(/header row and one data row/);
    expect(() => chartFromText('type: line\nmonth,value\nJan,lots')).toThrow(/"lots" in data row 1 isn't a number/);
    expect(() => chartFromText(`type: line\nx,y\n${'a,\n'.repeat(5_001)}`)).toThrow(/5,000 data rows/);
    expect(() => chartFromText('x'.repeat(20_001))).toThrow(/20,000 characters/);
  });
});
