// The minimap's picture of the board: the steps by kind, the notes, shapes and text, the ink as lines, and the part
// of the board in view, all fitted into a small fixed frame; and the way back from a point on it to the board.
import type { WorkflowInk, WorkflowNode, WorkflowText } from '@appubot/protocol';
import { strokeBox, strokePath } from './annotations';
import { around, type BoardDoc } from './boardOps';
import { boxOf, type Box, type Camera, type Point } from './geometry';

export const MINIMAP = { w: 200, h: 128, margin: 8 };

export interface MinimapLayout {
  steps: { id: string; kind: WorkflowNode['kind']; box: Box }[];
  marks: { id: string; kind: 'note' | 'shape' | 'text'; tone: WorkflowInk; box: Box }[];
  lines: { id: string; pen: 'pen' | 'marker'; tone: WorkflowInk; d: string }[];
  view: Box;
  toBoard: (p: Point) => Point;
}

/** the board as the minimap draws it; `cam` and `view` give the part in view, which always shows */
export function minimapLayout(doc: Pick<BoardDoc, 'nodes' | 'annotations' | 'strokes'>, cam: Camera, view: { w: number; h: number }, textSize: (a: WorkflowText) => { w: number; h: number }): MinimapLayout {
  const seen = { x: -cam.x / cam.zoom, y: -cam.y / cam.zoom, w: view.w / cam.zoom, h: view.h / cam.zoom };
  const steps = doc.nodes.map((n) => ({ id: n.id, kind: n.kind, box: boxOf(n) }));
  const marks = doc.annotations.map((a) => ({ id: a.id, kind: a.kind, tone: a.tone, box: a.kind === 'text' ? { x: a.x, y: a.y, ...textSize(a) } : { x: a.x, y: a.y, w: a.w, h: a.h } }));
  const inked = doc.strokes.flatMap((s) => { const box = strokeBox(s); return box ? [{ s, box }] : []; });
  const all = around([...steps.map((x) => x.box), ...marks.map((x) => x.box), ...inked.map((x) => x.box), seen])!;
  const room = { w: MINIMAP.w - MINIMAP.margin * 2, h: MINIMAP.h - MINIMAP.margin * 2 };
  const scale = Math.min(room.w / Math.max(1, all.w), room.h / Math.max(1, all.h));
  const ox = MINIMAP.margin + (room.w - all.w * scale) / 2;
  const oy = MINIMAP.margin + (room.h - all.h * scale) / 2;
  const place = (b: Box): Box => ({ x: ox + (b.x - all.x) * scale, y: oy + (b.y - all.y) * scale, w: b.w * scale, h: b.h * scale });
  return {
    steps: steps.map((x) => ({ ...x, box: place(x.box) })),
    marks: marks.map((x) => ({ ...x, box: place(x.box) })),
    lines: inked.map(({ s }) => ({ id: s.id, pen: s.pen, tone: s.tone, d: strokePath(s.points.map((v, i) => (i % 2 ? oy + (v - all.y) * scale : ox + (v - all.x) * scale))) })),
    view: place(seen),
    toBoard: (p) => ({ x: all.x + (p.x - ox) / scale, y: all.y + (p.y - oy) / scale }),
  };
}
