import { describe, expect, it } from 'vitest';
import type { WorkflowNode } from '@appubot/protocol';
import { boundsOf, dotPitch, fitBox, freeSpot, portAt, snap, tidy, toBoard, toScreen, wheelZoom, zoomAt } from './geometry';

const node = (id: string, x: number, y: number, kind: WorkflowNode['kind'] = 'agent'): WorkflowNode => ({ id, x, y, kind, retries: 0, onFail: 'stop', task: '' } as WorkflowNode);

describe('the board camera', () => {
  it('zooms around the pointer, within 25% and 200%', () => {
    const c = zoomAt({ x: 0, y: 0, zoom: 1 }, 2, { x: 100, y: 50 });
    expect(toBoard(c, { x: 100, y: 50 })).toEqual({ x: 100, y: 50 });
    expect(zoomAt(c, 9, { x: 0, y: 0 }).zoom).toBe(2);
    expect(zoomAt(c, 0.01, { x: 0, y: 0 }).zoom).toBe(0.25);
    expect(toScreen(c, toBoard(c, { x: 7, y: 9 }))).toEqual({ x: 7, y: 9 });
  });
  it('moves at most one step per wheel event', () => {
    expect(wheelZoom(1, -1000)).toBeCloseTo(1.2);
    expect(wheelZoom(1, 1000)).toBeCloseTo(1 / 1.2);
  });
  it('fits everything with a margin, never past 100%', () => {
    const c = fitBox({ x: 0, y: 0, w: 1000, h: 500 }, { w: 628, h: 400 });
    expect(c.zoom).toBeCloseTo(0.5);
    expect(fitBox({ x: 0, y: 0, w: 10, h: 10 }, { w: 800, h: 600 }).zoom).toBe(1);
  });
  it('keeps the dots apart when zoomed out', () => {
    expect(dotPitch(1)).toBe(20);
    expect(dotPitch(0.25)).toBeGreaterThanOrEqual(12);
  });
});

describe('the board', () => {
  it('snaps to an 8px grid', () => { expect(snap(13)).toBe(16); expect(snap(-3)).toBe(-0); });
  it('puts an input out on the left and an output out on the right, a little below halfway, and none where a kind has none', () => {
    expect(portAt(node('a', 0, 0), 'in')).toEqual({ x: -26, y: 131 });
    expect(portAt(node('a', 0, 0), 'out')).toEqual({ x: 386, y: 131 });
    expect(portAt(node('a', 0, 0), 'out', 300)).toEqual({ x: 386, y: 161 });
    expect(portAt(node('a', 0, 0), 'out', 300, 0.25)).toEqual({ x: 412, y: 172 });
    expect(portAt(node('a', 0, 0), 'out', 300, 0.8)).toEqual({ x: 392.5, y: 163.75 });
    expect(portAt(node('t', 0, 0, 'trigger'), 'in')).toBeNull();
  });
  it('boxes everything, and steps a new place along while one is taken', () => {
    expect(boundsOf([node('a', 0, 0), node('b', 400, 100)])).toEqual({ x: 0, y: 0, w: 760, h: 340 });
    expect(freeSpot([node('a', 0, 0)], { x: 0, y: 0 })).toEqual({ x: 40, y: 40 });
  });
  it('tidies into columns by how steps are joined, keeping locked steps, and says when nothing would move', () => {
    const nodes = [node('t', 500, 300, 'trigger'), node('a', 40, 0), node('b', 40, 600), { ...node('l', 999, 999), locked: true } as WorkflowNode];
    const edges = [{ from: 't', to: 'a' }, { from: 't', to: 'b' }];
    const to = tidy(nodes, edges)!;
    expect(to.get('a')!.x).toBe(to.get('b')!.x);
    expect(to.get('a')!.x).toBeGreaterThan(to.get('t')!.x + 320);
    expect(to.get('b')!.y).toBeGreaterThan(to.get('a')!.y + 240);
    expect(to.get('l')).toEqual({ x: 999, y: 999 });
    const done = nodes.map((n) => ({ ...n, ...to.get(n.id)! }));
    expect(tidy(done, edges)).toBeNull();
  });
});
