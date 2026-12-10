import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DashboardChartSchema } from '@appubot/protocol';
import { Funnel, Radar, Scatter } from './charts';

const draw = (C: typeof Radar, data: unknown) => renderToStaticMarkup(createElement(C, { data: DashboardChartSchema.parse(data), width: 320, height: 220 }));

describe('the scatter, radar and funnel charts', () => {
  it('draws a funnel\'s stages narrowing, each with its value and its share of the first', () => {
    const html = draw(Funnel, { type: 'funnel', labels: ['Visits', 'Sign-ups', 'Paid'], series: [{ name: 'People', values: [4000, 600, 100] }] });
    expect(html).toContain('Visits');
    expect(html).toContain('width:100%');
    expect(html).toContain('width:15%');
    expect(html).toContain('15%</span>');
    expect(html).toContain('3%</span>');
  });

  it('draws a radar\'s series over its axes, and nothing for fewer than 3', () => {
    const html = draw(Radar, { type: 'radar', labels: ['Speed', 'Cost', 'Quality'], series: [{ name: 'A', values: [10, 5, 0] }, { name: 'B', values: [2, 2, 2] }] });
    expect(html.match(/<polygon/g)!.length).toBeGreaterThanOrEqual(2 + 2);
    expect(html).toContain('Quality');
    expect(html).toContain('A: 10');
  });

  it('draws a scatter\'s points from each series', () => {
    const html = draw(Scatter, { type: 'scatter', labels: [], series: [{ name: 'Bugs', points: [[1, 2], [3, 4]] }, { name: 'Features', points: [[5, 9]] }] });
    expect(html.match(/<circle/g)).toHaveLength(3);
    expect(html).toContain('Features: 5, 9');
  });

  it('takes points only on a scatter, which needs them, and 3 axes on a radar', () => {
    expect(DashboardChartSchema.safeParse({ type: 'scatter', labels: [], series: [{ name: 'x', values: [1, 2] }] }).success).toBe(false);
    expect(DashboardChartSchema.safeParse({ type: 'radar', labels: ['a', 'b'], series: [{ name: 'x', values: [1, 2] }] }).success).toBe(false);
    expect(DashboardChartSchema.safeParse({ type: 'bar', labels: ['a'], series: [{ name: 'x', values: [1] }] }).success).toBe(true);
  });
});
