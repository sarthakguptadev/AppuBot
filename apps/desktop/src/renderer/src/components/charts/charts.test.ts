import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DashboardChartSchema } from '@appubot/protocol';
import { Chart, Funnel, Radar, Scatter, dateLabels, monotonePath, niceTicks, radarTop, spaced, unitFormat } from './charts';
import { Candles, ganttBounds, ganttScale, ganttView, sankeyLayout } from './chartsMore';

const draw = (C: typeof Radar, data: unknown) => renderToStaticMarkup(createElement(C, { data: DashboardChartSchema.parse(data), width: 320, height: 220, hidden: new Set<number>(), hot: null, title: 'T' }));

describe('the chart bodies', () => {
  it('draws a funnel as three layers a stage, each stage\'s value over it', () => {
    const html = draw(Funnel, { type: 'funnel', labels: ['Visits', 'Sign-ups', 'Paid'], series: [{ name: 'People', values: [4000, 600, 100] }] });
    expect(html.match(/<path/g)).toHaveLength(9);
    expect(html).toContain('4,000');
    expect(html).toContain('>100<');
  });

  it('draws a radar on 5 rings with a shape a series, and nothing for fewer than 3 axes', () => {
    const html = draw(Radar, { type: 'radar', labels: ['Speed', 'Cost', 'Quality'], series: [{ name: 'A', values: [10, 5, 0] }, { name: 'B', values: [2, 2, 2] }] });
    expect(html.match(/<polygon/g)).toHaveLength(5 + 2);
    expect(html).toContain('Quality');
    expect(draw(Radar, { type: 'radar', labels: ['a', 'b', 'c'], series: [{ name: 'x', values: [1, 2, 3] }] }).replace(/<polygon[^>]*>/g, '')).not.toContain('<polygon');
  });

  it('draws a scatter\'s points from each series, and names its axes', () => {
    const html = draw(Scatter, { type: 'scatter', labels: [], axes: { x: 'Hours', y: 'Bugs' }, series: [{ name: 'Bugs', points: [[1, 2], [3, 4]] }, { name: 'Features', points: [[5, 9]] }] });
    expect(html.match(/<circle/g)).toHaveLength(3);
    expect(html).toContain('Hours');
  });

  it('reads the chart to screen readers as a table captioned with the card title', () => {
    const data = DashboardChartSchema.parse({ type: 'bar', unit: '%', labels: ['Mon', 'Tue'], series: [{ name: 'Load', values: [12, null] }] });
    const html = renderToStaticMarkup(createElement(Chart, { data, title: 'CPU' }));
    expect(html).toContain('<caption>CPU</caption>');
    expect(html).toContain('<th scope="col">Load</th>');
    expect(html).toContain('<td>12%</td><');
  });

  it('takes points only on a scatter, which needs them, 3 axes on a radar, and 8 series at most', () => {
    expect(DashboardChartSchema.safeParse({ type: 'scatter', labels: [], series: [{ name: 'x', values: [1, 2] }] }).success).toBe(false);
    expect(DashboardChartSchema.safeParse({ type: 'radar', labels: ['a', 'b'], series: [{ name: 'x', values: [1, 2] }] }).success).toBe(false);
    expect(DashboardChartSchema.safeParse({ type: 'bar', labels: ['a'], series: [{ name: 'x', values: [1, null] }] }).success).toBe(true);
    const series = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `s${i}`, values: [1] }));
    expect(DashboardChartSchema.safeParse({ type: 'line', labels: ['a'], series: series(8) }).success).toBe(true);
    expect(DashboardChartSchema.safeParse({ type: 'line', labels: ['a'], series: series(9) }).success).toBe(false);
  });
});

describe('numbers, dates and steps in a chart', () => {
  it('writes numbers in the chart\'s unit', () => {
    expect(unitFormat('USD')(1200)).toMatch(/^\$1,200$/);
    expect(unitFormat('USD')(84.2)).toMatch(/84\.20$/);
    expect(unitFormat('%')(12)).toBe('12%');
    expect(unitFormat('€')(5)).toBe('€5');
    expect(unitFormat('€')(-5)).toBe('-€5');
    expect(unitFormat('km')(5)).toBe('5 km');
    expect(unitFormat()(12_000, true)).toBe('12K');
    expect(unitFormat()(9_999, true)).toBe('9,999');
  });

  it('writes date labels for the span they cover', () => {
    expect(dateLabels(['2026-11-03', 'x'])).toBeNull();
    expect(dateLabels(['2026-09-13', '2026-11-22'])!.short[0]).toMatch(/13/);
    expect(dateLabels(['2026-09-13', '2026-11-22'])!.short[0]).toMatch(/Sep/);
    const months = dateLabels(['2025-12-01', '2026-01-01', '2026-06-01'])!.short;
    expect(months[1]).toMatch(/2026/);
    expect(months[2]).not.toMatch(/2026/);
    expect(dateLabels(['2020-01-01', '2026-01-01'])!.short).toEqual(['2020', '2026']);
    expect(dateLabels(['2026-11-03T09:00', '2026-11-03T15:30'])!.short[1]).toMatch(/3:30|15:30/);
  });

  it('steps an axis in round numbers past both ends, and a radar\'s rings to a neat top', () => {
    expect(niceTicks(0, 87)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(13, 87)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(5, 5).length).toBeGreaterThan(1);
    expect(radarTop(87)).toBe(100);
    expect(radarTop(3)).toBe(5);
    expect(radarTop(0)).toBe(5);
  });

  it('runs a curve through every point without overshooting a flat stretch', () => {
    const d = monotonePath([[0, 10], [10, 10], [20, 0], [30, 0]]);
    expect(d.startsWith('M0.00,10.00')).toBe(true);
    expect(d.match(/C/g)).toHaveLength(3);
    const ys = [...d.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeLessThanOrEqual(10);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  });
});

describe('flows, candles and tasks', () => {
  it('lays a sankey out in columns from its sources, each band as thick as its flow', () => {
    const { nodes, links } = sankeyLayout([{ source: 'A', target: 'B', value: 6 }, { source: 'A', target: 'C', value: 4 }, { source: 'B', target: 'D', value: 6 }], 400, 200);
    expect(nodes.map((n) => [n.name, n.depth])).toEqual([['A', 0], ['B', 1], ['C', 1], ['D', 2]]);
    expect(nodes[0]!.x).toBe(0);
    expect(nodes[3]!.x).toBe(400 - 16);
    expect(links[0]!.w / links[1]!.w).toBeCloseTo(6 / 4);
    expect(nodes[0]!.h).toBeCloseTo(links[0]!.w + links[1]!.w);
  });

  it('opens a gantt by day, week or month for its span', () => {
    expect(ganttScale(21)).toBe('day');
    expect(ganttScale(22)).toBe('week');
    expect(ganttScale(121)).toBe('month');
  });

  it('shows a window of days from today, reaching back when earlier days are open', () => {
    const today = Date.UTC(2026, 11, 11);
    expect(ganttView('day', today, false)).toEqual({ t0: 0, t1: 7, open: 0 });
    expect(ganttView('week', today, true)).toEqual({ t0: -7, t1: 14, open: 1 });
    expect(ganttView('month', today, true).t0).toBe(-40);
  });

  it('lets the window be dragged a week past the tasks, and always back to today', () => {
    const view = ganttView('week', Date.UTC(2026, 11, 11), false);
    expect(ganttBounds(3, 30, view)).toEqual([-4, 23]);
    expect(ganttBounds(-20, 5, view)).toEqual([-27, 0]);
  });

  it('takes a sankey only with links, candles one a label, and gantt tasks that end after they start', () => {
    expect(DashboardChartSchema.safeParse({ type: 'sankey', links: [{ source: 'a', target: 'b', value: 1 }] }).success).toBe(true);
    expect(DashboardChartSchema.safeParse({ type: 'sankey', links: [{ source: 'a', target: 'a', value: 1 }] }).success).toBe(false);
    expect(DashboardChartSchema.safeParse({ type: 'candlestick', labels: ['2026-11-03'], candles: [{ open: 1, high: 2, low: 0, close: 1.5 }] }).success).toBe(true);
    expect(DashboardChartSchema.safeParse({ type: 'candlestick', labels: [], candles: [{ open: 1, high: 2, low: 0, close: 1.5 }] }).success).toBe(false);
    expect(DashboardChartSchema.safeParse({ type: 'gantt', tasks: [{ name: 'x', start: '2026-11-03', end: '2026-11-05' }] }).success).toBe(true);
    expect(DashboardChartSchema.safeParse({ type: 'gantt', tasks: [{ name: 'x', start: '2026-11-05', end: '2026-11-03' }] }).success).toBe(false);
    expect(DashboardChartSchema.safeParse({ type: 'gantt', tasks: [{ name: 'x', start: '2016-01-01', end: '2026-11-03' }] }).success).toBe(false);
    expect(DashboardChartSchema.safeParse({ type: 'line', labels: ['a'], series: [] }).success).toBe(false);
  });

  it('draws candles rising and falling, and names the gantt\'s tasks', () => {
    const candles = renderToStaticMarkup(createElement(Candles, { data: DashboardChartSchema.parse({ type: 'candlestick', labels: ['2026-11-03', '2026-11-04'], candles: [{ open: 1, high: 3, low: 0, close: 2, volume: 5 }, { open: 2, high: 2.5, low: 1, close: 1.2 }] }), width: 320, height: 220, hidden: new Set<number>(), hot: null, title: 'T' }));
    expect(candles).toContain('var(--chart-3)');
    expect(candles).toContain('var(--chart-8)');
    const table = renderToStaticMarkup(createElement(Chart, { data: DashboardChartSchema.parse({ type: 'gantt', tasks: [{ name: 'Ship it', start: '2026-11-03', end: '2026-11-05' }] }), title: 'Plan' }));
    expect(table).toContain('<th scope="row">Ship it</th>');
  });
});

describe('the axis labels', () => {
  it('draws every k-th from the first, at an even step that keeps the anchored ends clear', () => {
    const xs = Array.from({ length: 30 }, (_, i) => 40 + (i / 29) * 460);
    const widths = xs.map(() => 40);
    const picked = [...spaced(xs, widths, 460, 500, false)];
    const step = picked[1]! - picked[0]!;
    expect(picked[0]).toBe(0);
    expect(picked.every((i, j) => i === j * step)).toBe(true);
    // every 4th fits centred, but the first one starts at its point and would run into the next
    expect(step).toBe(5);
  });

  it('keeps the step it would have taken when nothing runs into anything', () => {
    const xs = Array.from({ length: 7 }, (_, i) => 40 + i * 100);
    expect([...spaced(xs, xs.map(() => 40), 600, 700, false)]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
