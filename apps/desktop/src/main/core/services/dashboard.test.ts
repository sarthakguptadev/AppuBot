import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { freeSpot, settle } from '@appubot/protocol';
import { DashboardService, readRefresh } from './dashboard';

function setup() {
  const emit = vi.fn();
  const ctx = {
    paths: { dataDir: mkdtempSync(join(tmpdir(), 'dash-')) },
    bus: { emit },
    log: { warn: () => undefined, info: () => undefined },
    s: { bots: { list: () => [{ id: 'b1', name: 'Ada' }], get: () => ({ workspace: process.cwd() }) } },
  } as never;
  return { svc: new DashboardService(ctx), emit };
}

describe('the Dashboard', () => {
  it('places a new card in the first free spot and keeps what a change leaves out', () => {
    const { svc, emit } = setup();
    const a = svc.set('b1', { title: 'Revenue', number: { value: '42' } });
    expect(a).toMatchObject({ kind: 'number', x: 0, y: 0, w: 3, h: 2, botId: 'b1' });
    const b = svc.set('b1', { title: 'Sales', chart: { type: 'bar', labels: ['a'], series: [{ name: 's', values: [1] }] } });
    expect(b).toMatchObject({ kind: 'chart', x: 3, y: 0 });
    const a2 = svc.set('b1', { id: a.id, number: { value: '43' } });
    expect(a2).toMatchObject({ title: 'Revenue', number: { value: '43' } });
    expect(emit).toHaveBeenCalledWith('dashboard.updated', expect.anything());
    expect(svc.describe()).toContain('Revenue');
  });

  it('pushes cards down instead of overlapping, the moved one first', () => {
    const cards = settle([{ id: 'a', x: 0, y: 0, w: 6, h: 2 }, { id: 'b', x: 0, y: 0, w: 6, h: 2 }], 'b');
    expect(cards.find((c) => c.id === 'b')).toMatchObject({ y: 0 });
    expect(cards.find((c) => c.id === 'a')).toMatchObject({ y: 2 });
    expect(freeSpot([{ x: 0, y: 0, w: 12, h: 2 }], 3, 2)).toEqual({ x: 0, y: 2 });
  });

  it('reads a refresh\'s output as the card\'s data', () => {
    expect(readRefresh('number', '1234\n')).toEqual({ number: { value: '1234' } });
    expect(readRefresh('number', '{"data":{"total":9}}', 'data.total')).toEqual({ number: { value: '9' } });
    expect(readRefresh('list', '["a","b"]')).toEqual({ list: { items: [{ text: 'a' }, { text: 'b' }] } });
    expect(() => readRefresh('chart', '{"nope":1}')).toThrow();
  });

  it('refreshes a card from its command, without a model', async () => {
    const { svc } = setup();
    const c = svc.set('b1', { title: 'Count', kind: 'number', refresh: { command: 'echo 7', everyMin: 5 } });
    await svc.refresh(c.id);
    expect(svc.get().cards[0]).toMatchObject({ number: { value: '7' }, refresh: { everyMin: 5 } });
  });
});

describe('readRefresh: the newer kinds', () => {
  it('reads progress, html and images', async () => {
    const { readRefresh } = await import('./dashboard');
    expect(readRefresh('progress', '62')).toEqual({ progress: { items: [{ label: '', value: 62, max: 100 }] } });
    expect(readRefresh('progress', '[{"label":"Run","value":3,"max":5}]').progress?.items[0]).toMatchObject({ label: 'Run', value: 3, max: 5 });
    expect(readRefresh('html', '<b>hi</b>')).toEqual({ html: { html: '<b>hi</b>' } });
    expect(readRefresh('image', 'https://x.test/a.png')).toEqual({ image: { url: 'https://x.test/a.png' } });
  });
});
