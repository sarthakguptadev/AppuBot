import { describe, expect, it } from 'vitest';
import { DASHBOARD_COLUMNS, DASHBOARD_DATA, DASHBOARD_SIZES, DashboardCardKind, DashboardCardSchema, boxesOverlap, clampBox, compactBoxes, dashboardSourceKey, freeSpot, settleBoxes } from './dashboard';

describe('the Dashboard grid', () => {
  it('finds the first free spot from the top, left to right', () => {
    expect(freeSpot([], 3, 2)).toEqual({ x: 0, y: 0 });
    expect(freeSpot([{ x: 0, y: 0, w: 6, h: 2 }], 6, 2)).toEqual({ x: 6, y: 0 });
    expect(freeSpot([{ x: 0, y: 0, w: 8, h: 2 }], 6, 2)).toEqual({ x: 0, y: 2 });
  });

  it('keeps a box inside the grid and at least 2 × 2', () => {
    expect(clampBox({ id: 'a', x: 11, y: -3, w: 4, h: 1 })).toEqual({ id: 'a', x: DASHBOARD_COLUMNS - 4, y: 0, w: 4, h: 2 });
    expect(clampBox({ id: 'a', x: 0, y: 0, w: 40, h: 40 })).toMatchObject({ w: DASHBOARD_COLUMNS, h: 10 });
  });

  it('closes gaps upward, and settles a move with the moved box where it was put', () => {
    expect(compactBoxes([{ id: 'a', x: 0, y: 5, w: 3, h: 2 }])).toEqual([{ id: 'a', x: 0, y: 0, w: 3, h: 2 }]);
    const out = settleBoxes([{ id: 'a', x: 0, y: 0, w: 6, h: 2 }, { id: 'b', x: 6, y: 0, w: 6, h: 2 }, { id: 'c', x: 2, y: 1, w: 6, h: 3 }], 'c');
    expect(out.map((b) => b.id)).toEqual(['a', 'b', 'c']);
    expect(out.find((b) => b.id === 'c')).toEqual({ id: 'c', x: 2, y: 1, w: 6, h: 3 });
    for (const p of out) for (const q of out) if (p !== q) expect(boxesOverlap(p, q)).toBe(false);
  });

  it('names a source by its kind and target only', () => {
    expect(dashboardSourceKey({ kind: 'url', target: 'https://a' })).not.toBe(dashboardSourceKey({ kind: 'command', target: 'https://a' }));
  });

  it('takes a picture only from the computer\'s own files', () => {
    const base = { id: 'i', title: 'x', x: 0, y: 0, w: 4, h: 4, updatedAt: 1, kind: 'image' as const };
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: '/files/file_abc' } }).success).toBe(true);
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: 'https://tracker.example/pixel.gif' } }).success).toBe(false);
  });

  it('takes a video or a sound only from the computer\'s own files too', () => {
    const base = { id: 'm', title: 'x', x: 0, y: 0, w: 4, h: 2, updatedAt: 1, kind: 'media' as const };
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: '/files/file_abc', type: 'audio' } }).success).toBe(true);
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: 'https://cdn.example/a.mp4', type: 'video' } }).success).toBe(false);
  });

  it('has a shape and a first size for every kind, the richer ones too', () => {
    for (const kind of DashboardCardKind.options) {
      expect(DASHBOARD_DATA[kind]).toBeDefined();
      expect(DASHBOARD_SIZES[kind].w).toBeGreaterThanOrEqual(2);
    }
    expect(DASHBOARD_DATA.code.safeParse({ code: 'SELECT 1;', language: 'sql' }).success).toBe(true);
    expect(DASHBOARD_DATA.mermaid.safeParse({ source: '' }).success).toBe(false);
    expect(DASHBOARD_DATA.heatmap.safeParse({ days: [{ date: '2026-12-10', value: 3 }] }).success).toBe(true);
    expect(DASHBOARD_DATA.heatmap.safeParse({ days: [{ date: '10/12/2026', value: 3 }] }).success).toBe(false);
    expect(DASHBOARD_DATA.kanban.safeParse({ columns: [{ name: 'To do', cards: [{ text: 'a' }] }] }).success).toBe(true);
    expect(DASHBOARD_DATA.kanban.safeParse({ columns: Array.from({ length: 7 }, () => ({ name: 'c', cards: [] })) }).success).toBe(false);
    expect(DASHBOARD_DATA.kpis.safeParse({ items: [] }).success).toBe(false);
    expect(DASHBOARD_DATA.gauge.safeParse({ value: 72, max: 100, tone: 'warn' }).success).toBe(true);
    expect(DASHBOARD_DATA.timeline.safeParse({ items: [{ time: '09:40', title: 'Deployed' }] }).success).toBe(true);
  });
});
