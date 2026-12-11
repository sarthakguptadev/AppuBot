import { describe, expect, it } from 'vitest';
import { WORKFLOW_GRID, WorkflowNodeSchema, type WorkflowNode } from '@appubot/protocol';
import { layOut, tidy, TIDY_COLUMN_GAP, TIDY_GAP, TIDY_SET_GAP } from './layout';

const step = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): WorkflowNode => WorkflowNodeSchema.parse({ id, kind: 'agent', x, y, task: '', ...extra });
const box = (x: number, y: number, w = 100, h = 50) => ({ x, y, w, h });
const size = () => ({ w: 100, h: 50 });

describe('tidy up', () => {
  it('lays a joined set out in columns, a step level with what feeds it', () => {
    const at = layOut([{ id: 'a', box: box(500, 0) }, { id: 'b', box: box(0, 300) }, { id: 'c', box: box(0, 0) }], [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }]);
    expect(at.get('a')).toEqual({ x: 0, y: (50 + TIDY_GAP) / 2 });
    expect(at.get('c')!.x).toBe(100 + TIDY_COLUMN_GAP);
    expect(at.get('b')!.x).toBe(100 + TIDY_COLUMN_GAP);
    expect(at.get('c')!.y).toBeLessThan(at.get('b')!.y);
    expect(at.get('b')!.y - at.get('c')!.y).toBe(50 + TIDY_GAP);
    const mid = (at.get('b')!.y + at.get('c')!.y) / 2;
    expect(mid).toBe(at.get('a')!.y);
  });
  it('puts a start that only feeds just before what it feeds', () => {
    const at = layOut([{ id: 's', box: box(0, 0) }, { id: 'x', box: box(0, 100) }, { id: 'y', box: box(0, 200) }, { id: 'late', box: box(0, 300) }],
      [{ from: 's', to: 'x' }, { from: 'x', to: 'y' }, { from: 'late', to: 'y' }]);
    expect(at.get('late')!.x).toBe(at.get('x')!.x);
  });
  it('stacks joined sets top to bottom and wraps steps joined to nothing into rows under them', () => {
    const items = [{ id: 'a', box: box(0, 0) }, { id: 'b', box: box(0, 10) }, { id: 'c', box: box(0, 500) }, { id: 'd', box: box(0, 510) }, { id: 'l1', box: box(0, 900, 700) }, { id: 'l2', box: box(0, 950, 700) }];
    const at = layOut(items, [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }]);
    expect(at.get('c')!.y).toBe(at.get('a')!.y + 50 + TIDY_SET_GAP);
    expect(at.get('l1')!.y).toBe(at.get('c')!.y + 50 + TIDY_SET_GAP);
    expect(at.get('l2')).toEqual({ x: 0, y: at.get('l1')!.y + 50 + TIDY_GAP });
  });
  it('ignores a link that closes a loop', () => {
    const at = layOut([{ id: 'a', box: box(0, 0) }, { id: 'b', box: box(300, 0) }], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]);
    expect(at.get('a')!.x).toBeLessThan(at.get('b')!.x);
  });
  it('moves a group as one, keeps locked steps and settles below them, and says when nothing would move', () => {
    const nodes = [step('a', 0, 0), step('g1', 600, 400), step('g2', 600, 500), { ...step('lock', 0, 0), locked: true } as WorkflowNode];
    const to = tidy(nodes, [{ from: 'a', to: 'g1' }], size, [{ id: 'g', ids: ['g1', 'g2'] }])!;
    expect(to.get('lock')).toEqual({ x: 0, y: 0 });
    expect(to.get('g2')!.y - to.get('g1')!.y).toBe(100);
    expect(to.get('g2')!.x).toBe(to.get('g1')!.x);
    expect(to.get('a')!.y).toBeGreaterThanOrEqual(50 + 24);
    const done = nodes.map((n) => ({ ...n, ...to.get(n.id)! }));
    expect(tidy(done, [{ from: 'a', to: 'g1' }], size, [{ id: 'g', ids: ['g1', 'g2'] }])).toBeNull();
  });
  it('lets a loose label near a step follow it', () => {
    const label = { ...step('n', 0, -100), kind: 'note' } as unknown as WorkflowNode;
    const far = { ...step('f', 5000, 5000), kind: 'note' } as unknown as WorkflowNode;
    const nodes = [step('a', 400, 0), step('b', 0, 0), label, far];
    const to = tidy(nodes, [{ from: 'a', to: 'b' }], size)!;
    expect(to.get('n')!.x).toBe(to.get('b')!.x);
    expect(to.get('n')!.y).toBe(Math.round((to.get('b')!.y - 100) / WORKFLOW_GRID) * WORKFLOW_GRID);
    expect(to.get('f')).toEqual({ x: 5000, y: 5000 });
  });
});
