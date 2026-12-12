import { describe, expect, it } from 'vitest';
import { WORKFLOW_STROKE_POINTS_MAX, WorkflowSchema, type WorkflowStroke } from '@appubot/protocol';
import {
  SHAPE_SIZE, openSpot, addMark, addPoint, canAddStroke, drawnBox, duplicateMarks, moveMarks, newNote, newShape, newText, removeMarks, reorderMarks, resizeMark, shapePath, strokePath, strokesHit,
  toggleMarkLock,
} from './annotations';
import type { BoardDoc } from './boardOps';

const empty = (): BoardDoc => ({ nodes: [], edges: [], groups: [], annotations: [], strokes: [] });
const line = (id: string, pts: number[], width = 2.5): WorkflowStroke => ({ id, pen: 'pen', tone: 'ink', width, points: pts });

describe('notes, text and shapes', () => {
  it('places a 240px note centred on the click, on the grid, with its author', () => {
    const n = newNote({ x: 300, y: 300 }, 'blue', 'Sam');
    expect(n).toMatchObject({ kind: 'note', x: 184, y: 184, w: 240, h: 240, tone: 'blue', ink: 'ink', size: 'md', author: 'Sam' });
    expect(n.showAuthor).toBeUndefined();
  });

  it('starts text at 14px in ink, as wide as it is', () => {
    expect(newText({ x: 10, y: 21 })).toMatchObject({ kind: 'text', x: 8, y: 24, size: 14, tone: 'ink', font: 'sans', align: 'left' });
    expect(newText({ x: 0, y: 0 }).w).toBeUndefined();
  });

  it('places a shape its own size on a click, or over the box dragged', () => {
    const s = newShape({ x: 100, y: 100 }, 'circle', 'teal');
    expect(s).toMatchObject({ w: SHAPE_SIZE.circle.w, h: SHAPE_SIZE.circle.h, x: 32, y: 32, tone: 'teal' });
    expect(newShape({ x: 0, y: 0 }, 'rect', 'ink', { x: 8, y: 16, w: 96, h: 48 })).toMatchObject({ x: 8, y: 16, w: 96, h: 48 });
  });

  it('keeps a dragged box on the grid and between 48 and 960 a side, either way', () => {
    expect(drawnBox({ x: 3, y: 3 }, { x: 20, y: 30 })).toEqual({ x: 0, y: 0, w: 48, h: 48 });
    expect(drawnBox({ x: 200, y: 200 }, { x: 100, y: 120 })).toEqual({ x: 96, y: 120, w: 104, h: 80 });
    expect(drawnBox({ x: 0, y: 0 }, { x: 5000, y: 10 }).w).toBe(960);
  });

  it('moves, copies, stacks, locks and removes marks; locked ones stay', () => {
    let d = addMark(empty(), newNote({ x: 120, y: 120 }, 'yellow'));
    d = addMark(d, newShape({ x: 400, y: 400 }, 'star', 'red'));
    const [a, b] = d.annotations.map((x) => x.id) as [string, string];
    d = moveMarks(d, new Map([[a, { x: 0, y: 0 }]]), 13, 30);
    expect(d.annotations[0]).toMatchObject({ x: 16, y: 32 });
    expect(reorderMarks(d, [a], 'front').annotations.map((x) => x.id)).toEqual([b, a]);
    const copy = duplicateMarks(d, [a]);
    expect(copy.doc.annotations).toHaveLength(3);
    expect(copy.doc.annotations[2]).toMatchObject({ x: 48, y: 64 });
    d = toggleMarkLock(d, new Set([a]));
    expect(d.annotations[0]!.locked).toBe(true);
    expect(moveMarks(d, new Map([[a, { x: 0, y: 0 }]]), 80, 80).annotations[0]).toMatchObject({ x: 16, y: 32 });
    expect(removeMarks(d, new Set([a, b])).annotations.map((x) => x.id)).toEqual([a]);
    expect(toggleMarkLock(d, new Set([a])).annotations[0]!.locked).toBeUndefined();
  });

  it('resizes notes and shapes within the size limits, and scales text from a corner', () => {
    const n = newNote({ x: 120, y: 120 }, 'yellow');
    expect(resizeMark(n, { x: 0, y: 0, w: 240, h: 240 }, 'se', 1000, -500)).toEqual({ w: 480, h: 120, x: 0, y: 0 });
    expect(resizeMark(n, { x: 0, y: 0, w: 240, h: 240 }, 'nw', 40, 40)).toEqual({ w: 200, h: 200, x: 40, y: 40 });
    const t = { ...newText({ x: 0, y: 0 }), size: 20 };
    expect(resizeMark(t, { x: 0, y: 0, w: 100, h: 28 }, 'se', 100, 28)).toMatchObject({ size: 40 });
    expect(resizeMark(t, { x: 0, y: 0, w: 100, h: 28 }, 'se', 10_000, 10_000)).toMatchObject({ size: 120 });
    expect(resizeMark(t, { x: 0, y: 0, w: 100, h: 28 }, 'nw', 90, 26)).toMatchObject({ size: 12 });
    expect(resizeMark(t, { x: 0, y: 0, w: 200, h: 28 }, 'e', 101, 50)).toEqual({ w: 304, x: 0 });
    expect(resizeMark(t, { x: 0, y: 0, w: 200, h: 28 }, 'w', 150, 0)).toEqual({ w: 120, x: 80 });
  });

  it('draws every shape as a closed path', () => {
    for (const k of Object.keys(SHAPE_SIZE) as (keyof typeof SHAPE_SIZE)[]) expect(shapePath(k, 100, 80)).toMatch(/^M.*Z$/);
    expect(shapePath('oval', 200, 100)).toContain('A50 50');
  });

  it('saves with the workflow, apart from its steps', () => {
    const w = WorkflowSchema.parse({ id: 'w', name: 'x', createdAt: 1, updatedAt: 1, annotations: [newNote({ x: 0, y: 0 }, 'pink')], strokes: [line('s', [0, 0, 4, 4])] });
    expect(w.nodes).toEqual([]);
    expect(w.annotations[0]).toMatchObject({ kind: 'note', tone: 'pink' });
    expect(w.strokes[0]!.width).toBe(2.5);
    expect(() => WorkflowSchema.parse({ id: 'w', name: 'x', createdAt: 1, updatedAt: 1, strokes: [line('s', [0, 0, 4])] })).toThrow();
  });
});

describe('a free place', () => {
  it('takes the middle of the view when it is clear, else the nearest clear place', () => {
    const view = { x: 0, y: 0, w: 400, h: 400 };
    expect(openSpot(view, { w: 100, h: 40 }, [], 40)).toEqual({ x: 152, y: 184 });
    const p = openSpot(view, { w: 100, h: 40 }, [{ x: 100, y: 100, w: 200, h: 200 }], 40);
    expect(p.y + 40 + 16 <= 100 || p.y - 16 >= 300 || p.x + 100 + 16 <= 100 || p.x - 16 >= 300).toBe(true);
    expect(openSpot(view, { w: 100, h: 40 }, [view], 40)).toEqual({ x: 152, y: 184 });
  });
});

describe('ink', () => {
  it('thins points closer than the step and stops at 2,000', () => {
    expect(addPoint([0, 0], { x: 0.5, y: 0.5 }, 1.5)).toBeNull();
    expect(addPoint([0, 0], { x: 3, y: 4 }, 1.5)).toEqual([0, 0, 3, 4]);
    const full = Array.from({ length: WORKFLOW_STROKE_POINTS_MAX * 2 }, (_, i) => i);
    expect(addPoint(full, { x: 1e6, y: 1e6 }, 1)).toBeNull();
  });

  it('smooths a line through its points and draws a dot for a tap', () => {
    expect(strokePath([5, 5])).toBe('M5 5 L5.1 5');
    expect(strokePath([0, 0, 10, 0, 20, 10])).toBe('M0 0 Q10 0 15 5 L20 10');
  });

  it('erases whole lines the sweep touches, wide lines from further off', () => {
    const strokes = [line('a', [0, 0, 100, 0]), line('b', [0, 50, 100, 50]), line('c', [0, 100, 100, 100], 30)];
    expect(strokesHit(strokes, { x: 50, y: -20 }, { x: 50, y: 20 }, 8)).toEqual(['a']);
    expect(strokesHit(strokes, { x: 50, y: 42 }, { x: 50, y: 42 }, 8)).toEqual(['b']);
    expect(strokesHit(strokes, { x: 50, y: 40 }, { x: 50, y: 40 }, 8)).toEqual([]);
    expect(strokesHit(strokes, { x: 50, y: 80 }, { x: 50, y: 80 }, 8)).toEqual(['c']);
    expect(strokesHit(strokes, { x: 300, y: 0 }, { x: 300, y: 100 }, 8)).toEqual([]);
  });

  it('holds 500 lines a workflow', () => {
    const d = { ...empty(), strokes: Array.from({ length: 500 }, (_, i) => line(String(i), [0, 0])) };
    expect(canAddStroke(d)).toBe(false);
    expect(canAddStroke({ ...d, strokes: d.strokes.slice(1) })).toBe(true);
  });
});

describe('what the view fits and the minimap shows', () => {
  it('counts notes, shapes, text and ink, with text sized from its lines before it is drawn', async () => {
    const { marksBoxes, textEstimate } = await import('./annotations');
    const text = { ...newText({ x: 40, y: 40 }), text: 'Daily news run\nsecond line', size: 20 };
    const est = textEstimate(text);
    expect(est.h).toBeGreaterThan(2 * 20);
    expect(est.w).toBeGreaterThan(14 * 20 * 0.5);
    expect(textEstimate({ ...text, w: 300 }).w).toBe(300);
    const d = { ...empty(), annotations: [newNote({ x: 0, y: 0 }, 'yellow'), text], strokes: [line('s', [500, 500, 600, 620])] };
    const boxes = marksBoxes(d, textEstimate);
    expect(boxes).toHaveLength(3);
    expect(boxes.some((b) => b.x + b.w >= 600 && b.y + b.h >= 620)).toBe(true);
  });
});
