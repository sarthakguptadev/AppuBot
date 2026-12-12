import { describe, expect, it } from 'vitest';
import { WorkflowNodeSchema } from '@appubot/protocol';
import { newNote, newText } from './annotations';
import { MINIMAP, minimapLayout } from './minimap';

const inside = (b: { x: number; y: number; w: number; h: number }) => b.x >= 0 && b.y >= 0 && b.x + b.w <= MINIMAP.w + 0.001 && b.y + b.h <= MINIMAP.h + 0.001;

describe('the minimap', () => {
  const step = WorkflowNodeSchema.parse({ id: 'a', kind: 'agent', x: 0, y: 0 });
  const note = { ...newNote({ x: -400, y: -300 }, 'blue'), id: 'n' };
  const text = { ...newText({ x: 300, y: -200 }), id: 't', text: 'Plan' };
  const doc = { nodes: [step], annotations: [note, text], strokes: [{ id: 's', pen: 'marker' as const, tone: 'red' as const, width: 4, points: [600, 500, 650, 540, 700, 560] }] };
  const cam = { x: 0, y: 0, zoom: 1 };
  const view = { w: 800, h: 600 };
  const map = minimapLayout(doc, cam, view, () => ({ w: 120, h: 40 }));

  it('draws the steps by kind, each note, text and line of ink in its own colour, and the view, all inside the frame', () => {
    expect(map.steps).toEqual([expect.objectContaining({ id: 'a', kind: 'agent' })]);
    expect(map.marks.map((m) => [m.id, m.kind, m.tone])).toEqual([['n', 'note', 'blue'], ['t', 'text', 'ink']]);
    expect(map.lines).toEqual([expect.objectContaining({ id: 's', pen: 'marker', tone: 'red' })]);
    expect(map.lines[0]!.d.startsWith('M')).toBe(true);
    for (const b of [...map.steps.map((s) => s.box), ...map.marks.map((m) => m.box), map.view]) expect(inside(b)).toBe(true);
    expect(map.marks[0]!.box.y).toBeCloseTo(MINIMAP.margin, 5);
  });

  it('keeps the board in proportion and maps a point back to the board', () => {
    expect(map.view.w / map.view.h).toBeCloseTo(view.w / view.h, 5);
    const corner = map.toBoard({ x: map.view.x, y: map.view.y });
    expect(corner.x).toBeCloseTo(0, 5);
    expect(corner.y).toBeCloseTo(0, 5);
    const far = map.toBoard({ x: map.view.x + map.view.w, y: map.view.y + map.view.h });
    expect(far.x).toBeCloseTo(800, 5);
    expect(far.y).toBeCloseTo(600, 5);
  });

  it('shows the view on an empty board', () => {
    const blank = minimapLayout({ nodes: [], annotations: [], strokes: [] }, { x: 100, y: 50, zoom: 2 }, view, () => ({ w: 0, h: 0 }));
    expect(blank.steps).toEqual([]);
    expect(inside(blank.view)).toBe(true);
    expect(blank.toBoard({ x: blank.view.x, y: blank.view.y }).x).toBeCloseTo(-50, 5);
  });
});
