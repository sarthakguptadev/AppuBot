import { describe, expect, it } from 'vitest';
import { DASHBOARD_COLUMNS, DASHBOARD_DATA, DASHBOARD_PRESETS, DashboardCardKind, DashboardCardSchema, DashboardOrigin, dashboardNetworkKey, dashboardSourceKey, defaultSize, moveInOrder, nearestSize, sizeFits } from './dashboard';

describe('the Dashboard grid', () => {
  it('lets each kind take the sizes its content needs, 1 to 4 each way', () => {
    expect(sizeFits('number', {}, 1, 1)).toBe(true);
    expect(sizeFits('number', {}, 5, 1)).toBe(false);
    expect(sizeFits('chart', { type: 'line' }, 1, 1)).toBe(false);
    expect(sizeFits('chart', { type: 'line' }, 1, 2)).toBe(true);
    expect(sizeFits('chart', { type: 'pie' }, 1, 2)).toBe(false);
    expect(sizeFits('chart', { type: 'radar' }, 2, 2)).toBe(false);
    expect(sizeFits('chart', { type: 'radar' }, 2, 3)).toBe(true);
    expect(sizeFits('heatmap', {}, 2, 2)).toBe(false);
    expect(sizeFits('heatmap', {}, 1, 2)).toBe(true);
    expect(sizeFits('media', { type: 'audio' }, 2, 1)).toBe(true);
    expect(sizeFits('media', { type: 'video' }, 2, 1)).toBe(false);
  });

  it('snaps to the nearest size that fits, never smaller than asked', () => {
    expect(nearestSize('chart', { type: 'line' }, 1, 1)).toEqual({ w: 1, h: 2 });
    expect(nearestSize('chart', { type: 'radar' }, 1, 1)).toEqual({ w: 2, h: 3 });
    expect(nearestSize('heatmap', {}, 2, 2)).toEqual({ w: 2, h: 3 });
    expect(nearestSize('number', {}, 9, 9)).toEqual({ w: 4, h: 4 });
    expect(defaultSize('number', {})).toEqual({ w: 1, h: 1 });
    expect(defaultSize('note', { text: 'x' })).toEqual({ w: 2, h: 1 });
    expect(defaultSize('chart', { type: 'radar' })).toEqual({ w: 2, h: 3 });
  });

  it('offers the menu\'s sizes in a fixed order, and moves a card before another or to the end', () => {
    expect(DASHBOARD_PRESETS.map((p) => `${p.w}x${p.h}`)).toEqual(['1x1', '2x1', '1x2', '2x2', '2x3', '4x2', '2x4', '4x3', '4x4']);
    expect(DASHBOARD_PRESETS.filter((p) => sizeFits('chart', { type: 'pie' }, p.w, p.h))).toHaveLength(6);
    expect(DASHBOARD_PRESETS.filter((p) => sizeFits('chart', { type: 'radar' }, p.w, p.h))).toHaveLength(4);
    expect(DASHBOARD_PRESETS.filter((p) => sizeFits('chart', { type: 'bar' }, p.w, p.h))).toHaveLength(7);
    expect(DASHBOARD_PRESETS.filter((p) => sizeFits('heatmap', {}, p.w, p.h))).toHaveLength(5);
    expect(moveInOrder(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(moveInOrder(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'a', 'c']);
    expect(moveInOrder(['a', 'b', 'c'], 'a', null)).toEqual(['b', 'c', 'a']);
    expect(moveInOrder(['a', 'b', 'c'], 'a', 'gone')).toEqual(['b', 'c', 'a']);
    expect(DASHBOARD_COLUMNS).toBe(4);
  });

  it('names a source by its kind and target only', () => {
    expect(dashboardSourceKey({ kind: 'url', target: 'https://a' })).not.toBe(dashboardSourceKey({ kind: 'command', target: 'https://a' }));
  });

  it('takes a picture from the computer\'s own files or an https link, nothing else', () => {
    const base = { id: 'i', title: 'x', w: 2, h: 2, updatedAt: 1, kind: 'image' as const };
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: '/files/file_abc' } }).success).toBe(true);
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: 'https://images.example/cover.jpg' } }).success).toBe(true);
    for (const url of ['http://tracker.example/pixel.gif', 'javascript:alert(1)', 'file:///etc/passwd', 'https://a.example/"onerror="x']) {
      expect(DashboardCardSchema.safeParse({ ...base, data: { url } }).success, url).toBe(false);
    }
  });

  it('takes a video or a sound from the computer\'s own files or an https link too', () => {
    const base = { id: 'm', title: 'x', w: 2, h: 1, updatedAt: 1, kind: 'media' as const };
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: '/files/file_abc', type: 'audio' } }).success).toBe(true);
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: 'https://cdn.example/a.mp4', type: 'video' } }).success).toBe(true);
    expect(DashboardCardSchema.safeParse({ ...base, data: { url: 'http://cdn.example/a.mp4', type: 'video' } }).success).toBe(false);
  });

  it('names a card\'s internet by its https origins only, in any order', () => {
    expect(DashboardOrigin.safeParse('https://api.coingecko.com').success).toBe(true);
    expect(DashboardOrigin.safeParse('https://api.example.com:8443').success).toBe(true);
    for (const o of ['http://api.example.com', 'https://api.example.com/v1', 'https://*.example.com', "https://a.com; script-src *", 'wss://a.com']) expect(DashboardOrigin.safeParse(o).success, o).toBe(false);
    expect(dashboardNetworkKey(['https://b.com', 'https://a.com'])).toBe(dashboardNetworkKey(['https://a.com', 'https://b.com', 'https://a.com']));
    expect(DASHBOARD_DATA.app.safeParse({ html: '<b>hi</b>' }).success).toBe(true);
    expect(DASHBOARD_DATA.app.safeParse({ html: 'x'.repeat(200_001) }).success).toBe(false);
  });

  it('has a shape and a first size for every kind, the richer ones too', () => {
    for (const kind of DashboardCardKind.options) {
      expect(DASHBOARD_DATA[kind]).toBeDefined();
      expect(nearestSize(kind, {}, 1, 1)).not.toBeNull();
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
