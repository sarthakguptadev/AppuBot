// The board's geometry: the camera (where the board sits and how far it's zoomed), snapping, where a step's ports
// are, the line a connection draws, and what fits in a box. Pure, so the board and its tests share it.
import { WORKFLOW_GRID, WORKFLOW_PORTS, type WorkflowNode } from '@appubot/protocol';
import { nodeSize } from '@appubot/chat-core';

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2;
/** one zoom step, by button, key or wheel notch */
export const ZOOM_STEP = 1.2;
export const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;
/** zoom to fit leaves this much room around everything */
export const FIT_MARGIN = 64;
/** the dot grid's pitch at 100% */
export const DOT_PITCH = 20;
/** a press moves this far before it counts as a drag */
export const DRAG_SLOP = 4;
/** a port's circle, and how far below a step's top its centre sits */
export const PORT_SIZE = 28;
export const PORT_TOP = 28;
/** arrow keys nudge by this, or by the larger with Shift */
export const NUDGE = 8;
export const NUDGE_BIG = 32;

export interface Camera { x: number; y: number; zoom: number }
export interface Point { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }

export const clampZoom = (z: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
export const snap = (v: number, grid = WORKFLOW_GRID): number => Math.round(v / grid) * grid;

/** a point on screen (relative to the stage) as a point on the board */
export const toBoard = (c: Camera, p: Point): Point => ({ x: (p.x - c.x) / c.zoom, y: (p.y - c.y) / c.zoom });
export const toScreen = (c: Camera, p: Point): Point => ({ x: p.x * c.zoom + c.x, y: p.y * c.zoom + c.y });

/** the camera zoomed to `zoom` (clamped), keeping the board point under `at` (stage px) where it is */
export function zoomAt(c: Camera, zoom: number, at: Point): Camera {
  const z = clampZoom(zoom);
  const b = toBoard(c, at);
  return { zoom: z, x: at.x - b.x * z, y: at.y - b.y * z };
}

/** the zoom a wheel or pinch moves to: never more than one step per event */
export function wheelZoom(zoom: number, deltaY: number): number {
  const f = Math.min(ZOOM_STEP, Math.max(1 / ZOOM_STEP, Math.exp(-deltaY * 0.01)));
  return clampZoom(zoom * f);
}

/** the camera that shows `box` whole in a stage of `view`, with `margin` around it (100% at most) */
export function fitBox(box: Box | null, view: { w: number; h: number }, margin = FIT_MARGIN): Camera {
  if (!box || view.w <= 0 || view.h <= 0) return { x: view.w / 2, y: view.h / 2, zoom: 1 };
  const zoom = clampZoom(Math.min(1, (view.w - margin * 2) / Math.max(1, box.w), (view.h - margin * 2) / Math.max(1, box.h)));
  return { zoom, x: view.w / 2 - (box.x + box.w / 2) * zoom, y: view.h / 2 - (box.y + box.h / 2) * zoom };
}

/** the dot grid's pitch on screen: the board's pitch, doubled as often as it takes to keep the dots apart */
export function dotPitch(zoom: number): number {
  let p = DOT_PITCH * zoom;
  while (p < DOT_PITCH * 0.6) p *= 2;
  return p;
}

export const boxOf = (n: WorkflowNode): Box => ({ x: n.x, y: n.y, ...nodeSize(n) });

/** the box around every step, or null with none */
export function boundsOf(nodes: readonly WorkflowNode[]): Box | null {
  if (!nodes.length) return null;
  const boxes = nodes.map(boxOf);
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

export const intersects = (a: Box, b: Box): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** a box from two corners, either way round */
export const boxFrom = (a: Point, b: Point): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

/** where a step's input (left) or output (right) port sits on the board, or null when its kind has none */
export function portAt(n: WorkflowNode, side: 'in' | 'out'): Point | null {
  const ports = WORKFLOW_PORTS[n.kind];
  if (side === 'in' ? !ports.input : !ports.output) return null;
  const { w } = nodeSize(n);
  return { x: side === 'in' ? n.x : n.x + w, y: n.y + PORT_TOP };
}

/** a connection's line: a curve leaving the output rightwards and arriving at the input from the left */
export function edgePath(a: Point, b: Point): string {
  const dx = Math.max(48, Math.abs(b.x - a.x) / 2);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
}

/** the middle of a connection's curve (where its remove button sits) */
export function edgeMid(a: Point, b: Point): Point {
  const dx = Math.max(48, Math.abs(b.x - a.x) / 2);
  const t = 0.5;
  const u = 1 - t;
  const x = u ** 3 * a.x + 3 * u * u * t * (a.x + dx) + 3 * u * t * t * (b.x - dx) + t ** 3 * b.x;
  const y = u ** 3 * a.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t ** 3 * b.y;
  return { x, y };
}

/** a free place for a new step near `at`: moved along by 40px (at least a grid step on screen) while one sits there */
export function freeSpot(nodes: readonly WorkflowNode[], at: Point, zoom = 1): Point {
  const step = Math.max(WORKFLOW_GRID, 40 / zoom);
  let p = { x: snap(at.x), y: snap(at.y) };
  for (let i = 0; i < 50 && nodes.some((n) => Math.abs(n.x - p.x) < 4 && Math.abs(n.y - p.y) < 4); i++) p = { x: snap(p.x + step), y: snap(p.y + step) };
  return p;
}
