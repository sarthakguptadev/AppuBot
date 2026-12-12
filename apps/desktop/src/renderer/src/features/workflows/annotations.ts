// What can be drawn on the board besides the steps, as plain functions: new notes, text and shapes and the sizes they start at,
// moving, resizing, copying and removing them, the stacking order, a shape's outline, a stroke's points (thinned as
// they come, at most 2,000), its smoothed path, and which strokes an eraser's sweep touches. The board's mark layer
// (MarkLayer.tsx) wires them to the pointer and keys.
import {
  WORKFLOW_ANNOTATIONS_MAX, WORKFLOW_NOTE_SIDE, WORKFLOW_STROKES_MAX, WORKFLOW_STROKE_POINTS_MAX, WORKFLOW_TEXT_PX, WorkflowNoteSchema, WorkflowShapeSchema, WorkflowTextSchema, newId,
  type WorkflowAnnotation, type WorkflowInk, type WorkflowNote, type WorkflowShape, type WorkflowShapeKind, type WorkflowStroke, type WorkflowText, type WorkflowTone,
} from '@appubot/protocol';
import { snap, type Box, type Point } from './geometry';
import type { BoardDoc } from './boardOps';

/** the tools that draw or place on the board (text is placed at once, then the tool goes back to Select) */
export type MarkTool = 'draw' | 'note' | 'shape' | 'text';
export type DrawMode = 'pen' | 'marker' | 'eraser';
export const isMarkTool = (t: string): t is MarkTool => t === 'draw' || t === 'note' || t === 'shape' || t === 'text';
/** the plain keys that pick a tool (P, M and E pick the draw tool's pen, marker or eraser) */
export const TOOL_KEYS: Readonly<Record<string, 'select' | 'pan' | DrawMode | 'note' | 'shape'>> = { v: 'select', h: 'pan', p: 'pen', m: 'marker', e: 'eraser', n: 'note', r: 'shape' };

/** a note's four text sizes, in px */
export const NOTE_PX: Record<WorkflowNote['size'], number> = { sm: 14, md: 18, lg: 24, xl: 32 };
/** text's size presets, in px; dragging a corner scales it to any size from 12 to 120 */
export const TEXT_PRESETS = { body: 14, heading: 24, title: 40 } as const;
export type TextPreset = keyof typeof TEXT_PRESETS;
export const presetOf = (px: number): TextPreset | null => (Object.entries(TEXT_PRESETS).find(([, v]) => v === px)?.[0] as TextPreset | undefined) ?? null;
export const clampTextPx = (px: number): number => Math.round(Math.min(WORKFLOW_TEXT_PX[1], Math.max(WORKFLOW_TEXT_PX[0], Number.isFinite(px) ? px : TEXT_PRESETS.body)));

/** a shape placed with a plain click is this size */
export const SHAPE_SIZE: Record<WorkflowShapeKind, { w: number; h: number }> = {
  rect: { w: 208, h: 128 }, circle: { w: 144, h: 144 }, diamond: { w: 160, h: 160 }, triangle: { w: 160, h: 144 }, triangleDown: { w: 160, h: 144 }, oval: { w: 208, h: 128 }, star: { w: 160, h: 152 },
};
/** how far each kind can be resized */
export const MARK_BOUNDS = {
  note: { w: [160, 480], h: [120, 480] },
  shape: { w: [48, 960], h: [48, 960] },
  text: { w: [120, 960] },
} as const;
/** ink as drawn on screen: a pen line and a marker line this wide (px), points no nearer than this, an eraser this wide */
export const INK_WIDTH: Record<'pen' | 'marker', number> = { pen: 2.5, marker: 14 };
export const INK_STEP = 1.5;
export const ERASER_RADIUS = 8;

const within = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));
const snapWithin = (v: number, range: readonly [number, number]) => within(snap(v), range);

export function newNote(at: Point, tone: WorkflowTone, author?: string): WorkflowNote {
  return WorkflowNoteSchema.parse({ id: newId('wfa'), kind: 'note', x: snap(at.x - WORKFLOW_NOTE_SIDE / 2), y: snap(at.y - WORKFLOW_NOTE_SIDE / 2), tone, ...(author ? { author } : {}) });
}
export function newText(at: Point): WorkflowText {
  return WorkflowTextSchema.parse({ id: newId('wfa'), kind: 'text', x: snap(at.x), y: snap(at.y) });
}
/** a shape of its own size centred on `at`, or over a box dragged out */
export function newShape(at: Point, shape: WorkflowShapeKind, tone: WorkflowInk, box?: Box): WorkflowShape {
  const size = box ? { w: box.w, h: box.h } : SHAPE_SIZE[shape];
  const place = box ? { x: box.x, y: box.y } : { x: snap(at.x - size.w / 2), y: snap(at.y - size.h / 2) };
  return WorkflowShapeSchema.parse({ id: newId('wfa'), kind: 'shape', shape, tone, ...place, ...size });
}
/** the box a shape drag covers: from its start (on the grid) to the pointer, each side on the grid within a shape's bounds */
export function drawnBox(start: Point, end: Point): Box {
  const a = { x: snap(start.x), y: snap(start.y) };
  const w = snapWithin(Math.abs(end.x - a.x), MARK_BOUNDS.shape.w);
  const h = snapWithin(Math.abs(end.y - a.y), MARK_BOUNDS.shape.h);
  return { x: end.x < a.x ? a.x - w : a.x, y: end.y < a.y ? a.y - h : a.y, w, h };
}

export const canAddMark = (d: BoardDoc): boolean => d.annotations.length < WORKFLOW_ANNOTATIONS_MAX;
export const canAddStroke = (d: BoardDoc): boolean => d.strokes.length < WORKFLOW_STROKES_MAX;
export const addMark = (d: BoardDoc, a: WorkflowAnnotation): BoardDoc => (canAddMark(d) ? { ...d, annotations: [...d.annotations, a] } : d);
export const patchMark = (d: BoardDoc, id: string, p: Partial<WorkflowAnnotation>): BoardDoc =>
  ({ ...d, annotations: d.annotations.map((a) => (a.id === id ? ({ ...a, ...p } as WorkflowAnnotation) : a)) });
/** removes the marks (locked ones stay) */
export function removeMarks(d: BoardDoc, ids: ReadonlySet<string>): BoardDoc {
  const annotations = d.annotations.filter((a) => !ids.has(a.id) || a.locked);
  return annotations.length === d.annotations.length ? d : { ...d, annotations };
}
/** moves each mark to its place at `origin` plus the offset, on the grid (locked ones stay put) */
export function moveMarks(d: BoardDoc, origin: ReadonlyMap<string, Point>, dx: number, dy: number): BoardDoc {
  return { ...d, annotations: d.annotations.map((a) => { const o = origin.get(a.id); return o && !a.locked ? { ...a, x: snap(o.x + dx), y: snap(o.y + dy) } : a; }) };
}
export function duplicateMarks(d: BoardDoc, ids: readonly string[]): { doc: BoardDoc; ids: string[] } {
  const set = new Set(ids);
  const copies = d.annotations.filter((a) => set.has(a.id)).slice(0, Math.max(0, WORKFLOW_ANNOTATIONS_MAX - d.annotations.length)).map((a) => {
    const { locked: _l, ...rest } = a;
    return { ...rest, id: newId('wfa'), x: a.x + 32, y: a.y + 32 } as WorkflowAnnotation;
  });
  return { doc: { ...d, annotations: [...d.annotations, ...copies] }, ids: copies.map((c) => c.id) };
}
export function reorderMarks(d: BoardDoc, ids: readonly string[], to: 'front' | 'back'): BoardDoc {
  const set = new Set(ids);
  const picked = d.annotations.filter((a) => set.has(a.id));
  const rest = d.annotations.filter((a) => !set.has(a.id));
  return { ...d, annotations: to === 'front' ? [...rest, ...picked] : [...picked, ...rest] };
}
export const nudgeMarks = (d: BoardDoc, ids: ReadonlySet<string>, dx: number, dy: number): BoardDoc =>
  ({ ...d, annotations: d.annotations.map((a) => (ids.has(a.id) && !a.locked ? { ...a, x: a.x + dx, y: a.y + dy } : a)) });
export function toggleMarkLock(d: BoardDoc, ids: ReadonlySet<string>): BoardDoc {
  const lock = !d.annotations.filter((a) => ids.has(a.id)).every((a) => a.locked);
  return { ...d, annotations: d.annotations.map((a) => { if (!ids.has(a.id)) return a; const { locked: _l, ...rest } = a; return (lock ? { ...rest, locked: true } : rest) as WorkflowAnnotation; }) };
}

export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'w' | 'e';
/**
 * A note or a shape resized from a corner, each side on the grid within its bounds. Text dragged from a corner scales
 * its size (12 to 120px) and its wrap width with it; from a side, its wrap width alone.
 */
export function resizeMark(a: WorkflowAnnotation, orig: Box, handle: Handle, dx: number, dy: number): Partial<WorkflowAnnotation> {
  const sx = handle.endsWith('w') ? -1 : handle.endsWith('e') ? 1 : 0;
  const sy = handle.startsWith('n') ? -1 : handle.startsWith('s') ? 1 : 0;
  if (a.kind === 'text') {
    if (sy === 0) {
      const w = snapWithin(orig.w + sx * dx, MARK_BOUNDS.text.w);
      return { w, x: sx < 0 ? orig.x + orig.w - w : orig.x };
    }
    const ratio = 1 + (sx * dx * orig.w + sy * dy * orig.h) / (orig.w * orig.w + orig.h * orig.h);
    const size = clampTextPx(a.size * ratio);
    const k = size / a.size;
    return { size, ...(a.w ? { w: Math.round(a.w * k) } : {}), x: sx < 0 ? orig.x + orig.w - orig.w * k : orig.x, y: sy < 0 ? orig.y + orig.h - orig.h * k : orig.y };
  }
  const b = MARK_BOUNDS[a.kind];
  const w = snapWithin(orig.w + sx * dx, b.w);
  const h = snapWithin(orig.h + sy * dy, b.h);
  return { w, h, x: sx < 0 ? orig.x + orig.w - w : orig.x, y: sy < 0 ? orig.y + orig.h - h : orig.y };
}

const f2 = (n: number) => Math.round(n * 100) / 100;
/** a w × h box with corners rounded by r, as an SVG path */
export function roundedPath(w: number, h: number, r: number): string {
  const c = f2(Math.min(r, w / 2, h / 2));
  return `M${c} 0 H${f2(w - c)} A${c} ${c} 0 0 1 ${f2(w)} ${c} V${f2(h - c)} A${c} ${c} 0 0 1 ${f2(w - c)} ${f2(h)} H${c} A${c} ${c} 0 0 1 0 ${f2(h - c)} V${c} A${c} ${c} 0 0 1 ${c} 0 Z`;
}
/** a shape's outline in a w × h box, as an SVG path (a circle or an oval is a fully rounded box) */
export function shapePath(kind: WorkflowShapeKind, w: number, h: number): string {
  const poly = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${f2(x)} ${f2(y)}`).join(' L')} Z`;
  const rounded = (r: number) => roundedPath(w, h, r);
  switch (kind) {
    case 'rect': return rounded(8);
    case 'circle': case 'oval': return rounded(Math.min(w, h) / 2);
    case 'diamond': return poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]);
    case 'triangle': return poly([[w / 2, 0], [w, h], [0, h]]);
    case 'triangleDown': return poly([[0, 0], [w, 0], [w / 2, h]]);
    case 'star': {
      const pts: [number, number][] = [];
      for (let i = 0; i < 10; i++) {
        const t = -Math.PI / 2 + (i * Math.PI) / 5;
        const k = i % 2 ? 0.4 : 1;
        pts.push([w / 2 + Math.cos(t) * (w / 2) * k, h * 0.55 * (1 + Math.sin(t) * k)]);
      }
      return poly(pts);
    }
  }
}

/** the stroke's points with `p` added: skipped when nearer than `min` to the last, or once the stroke is full */
export function addPoint(points: readonly number[], p: Point, min: number): number[] | null {
  if (points.length >= WORKFLOW_STROKE_POINTS_MAX * 2) return null;
  const n = points.length;
  if (n >= 2 && Math.hypot(p.x - points[n - 2]!, p.y - points[n - 1]!) < min) return null;
  return [...points, Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
}
/** a smooth path through the points (a dot when there are fewer than three) */
export function strokePath(points: readonly number[]): string {
  const n = points.length / 2;
  if (n === 0) return '';
  const x = (i: number) => points[i * 2]!;
  const y = (i: number) => points[i * 2 + 1]!;
  const f = (v: number) => Math.round(v * 10) / 10;
  if (n < 3) return `M${f(x(0))} ${f(y(0))} L${f(x(n - 1)) + 0.1} ${f(y(n - 1))}`;
  let d = `M${f(x(0))} ${f(y(0))}`;
  for (let i = 1; i < n - 1; i++) d += ` Q${f(x(i))} ${f(y(i))} ${f((x(i) + x(i + 1)) / 2)} ${f((y(i) + y(i + 1)) / 2)}`;
  return `${d} L${f(x(n - 1))} ${f(y(n - 1))}`;
}
/** the box a stroke covers, its width included */
export function strokeBox(s: Pick<WorkflowStroke, 'points' | 'width'>): Box | null {
  if (!s.points.length) return null;
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (let i = 0; i < s.points.length; i += 2) { x0 = Math.min(x0, s.points[i]!); x1 = Math.max(x1, s.points[i]!); y0 = Math.min(y0, s.points[i + 1]!); y1 = Math.max(y1, s.points[i + 1]!); }
  const half = s.width / 2;
  return { x: x0 - half, y: y0 - half, w: x1 - x0 + s.width, h: y1 - y0 + s.width };
}

function segDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function segsDist(a: Point, b: Point, c: Point, d: Point): number {
  const cross = (o: Point, p: Point, q: Point) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const d1 = cross(c, d, a); const d2 = cross(c, d, b); const d3 = cross(a, b, c); const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
}
/** the strokes an eraser moved from `a` to `b` touches, `r` being its reach (board px) */
export function strokesHit(strokes: readonly WorkflowStroke[], a: Point, b: Point, r: number): string[] {
  const hit: string[] = [];
  for (const s of strokes) {
    const reach = r + s.width / 2;
    const box = strokeBox(s);
    if (!box || Math.max(a.x, b.x) < box.x - r || Math.min(a.x, b.x) > box.x + box.w + r || Math.max(a.y, b.y) < box.y - r || Math.min(a.y, b.y) > box.y + box.h + r) continue;
    const p = s.points;
    if (p.length === 2) { if (segDist({ x: p[0]!, y: p[1]! }, a, b) <= reach) hit.push(s.id); continue; }
    for (let i = 0; i + 3 < p.length; i += 2) {
      if (segsDist(a, b, { x: p[i]!, y: p[i + 1]! }, { x: p[i + 2]!, y: p[i + 3]! }) <= reach) { hit.push(s.id); break; }
    }
  }
  return hit;
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/**
 * A place in the view for something \`size\` big that keeps clear of what's there: the nearest to the view's middle on a
 * grid of \`step\`, first with a margin around it, then touching; the middle when the view is full.
 */
export function openSpot(view: Box, size: { w: number; h: number }, taken: readonly Box[], step: number): Point {
  const left = view.x;
  const top = view.y;
  const right = view.x + view.w - size.w;
  const bottom = view.y + view.h - size.h;
  const mid = { x: snap((left + right) / 2), y: snap((top + bottom) / 2) };
  if (right < left || bottom < top) return mid;
  const g = Math.max(8, snap(step) || 8);
  const across = Math.floor((right - left) / 2 / g);
  const down = Math.floor((bottom - top) / 2 / g);
  const spots: Point[] = [];
  for (let i = -across; i <= across; i++) for (let j = -down; j <= down; j++) spots.push({ x: mid.x + i * g, y: mid.y + j * g });
  spots.sort((a, b) => Math.hypot(a.x - mid.x, a.y - mid.y) - Math.hypot(b.x - mid.x, b.y - mid.y));
  const clear = (gap: number) => (p: Point) => !taken.some((b) => overlap({ x: p.x - gap, y: p.y - gap, w: size.w + gap * 2, h: size.h + gap * 2 }, b));
  return spots.find(clear(16)) ?? spots.find(clear(0)) ?? mid;
}

/** about how much room a text takes before it's drawn: its set width (else its longest line) and its lines */
export function textEstimate(a: WorkflowText): { w: number; h: number } {
  const lines = a.text ? a.text.split('\n') : [''];
  const longest = Math.max(...lines.map((l) => l.length));
  return { w: a.w ?? Math.max(120, longest * a.size * 0.56 + 12), h: lines.length * a.size * 1.4 + 8 };
}
/** a text's size as drawn inside `root` (on the board, before the camera's zoom), else as estimated */
export function textSizeIn(root: ParentNode | null | undefined): (a: WorkflowText) => { w: number; h: number } {
  return (a) => {
    const el = root?.querySelector<HTMLElement>(`[data-mark="${a.id}"]`);
    return el ? { w: el.offsetWidth, h: el.offsetHeight } : textEstimate(a);
  };
}

/** the boxes everything drawn covers (for fitting the view and the minimap); text is measured on screen */
export function marksBoxes(d: Pick<BoardDoc, 'annotations' | 'strokes'>, textSize: (a: WorkflowText) => { w: number; h: number }): Box[] {
  return [
    ...d.annotations.map((a) => (a.kind === 'text' ? { x: a.x, y: a.y, ...textSize(a) } : { x: a.x, y: a.y, w: a.w, h: a.h })),
    ...d.strokes.map(strokeBox).filter((b): b is Box => !!b),
  ];
}
