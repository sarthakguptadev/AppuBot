// The board's geometry: the camera (where the board sits and how far it's zoomed), snapping, where a step's ports
// are, the line a connection draws, and what fits in a box. Pure, so the board and its tests share it.
import { WORKFLOW_GRID, WORKFLOW_PORTS, type WorkflowBranch, type WorkflowNode } from '@appubot/protocol';
import { nodeSize } from '@appubot/chat-core';

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 2;
/** one zoom step, by button, key or wheel notch */
export const ZOOM_STEP = 1.2;
export const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;
/** zoom to fit leaves this much room around the board */
export const FIT_MARGIN = 120;
/** the dot grid's pitch at 100% */
export const DOT_PITCH = 20;
/** a press moves this far before it counts as a drag */
export const DRAG_SLOP = 4;
/**
 * A port's circle, the room between it and its step's side, and how far below the side's middle its centre sits, on the
 * board (they zoom with it, so ports of steps side by side never run into each other). Below `PORT_GLYPH_ZOOM` the
 * circle is too small for its type's letter and shows as a plain dot.
 */
export const PORT_SIZE = 28;
export const PORT_GAP = 12;
export const PORT_DROP = 11;
export const PORT_GLYPH_ZOOM = 0.65;
/** how far out from a step's side a port's centre sits */
export const PORT_OUT = PORT_GAP + PORT_SIZE / 2;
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

export const boxOf = (n: WorkflowNode, h?: number): Box => { const size = nodeSize(n); return { x: n.x, y: n.y, w: size.w, h: h ?? size.h }; };

/** the box around every step, or null with none */
export function boundsOf(nodes: readonly WorkflowNode[], heightOf?: (n: WorkflowNode) => number | undefined): Box | null {
  if (!nodes.length) return null;
  const boxes = nodes.map((n) => boxOf(n, heightOf?.(n)));
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

export const intersects = (a: Box, b: Box): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** a box from two corners, either way round */
export const boxFrom = (a: Point, b: Point): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

/**
 * Where a step's input (left) or output (right) port sits on the board at `zoom`, or null when its kind has none: out
 * from the card's side, a little below halfway down it (`h`, the card's height as drawn, else its kind's).
 */
export function portAt(n: WorkflowNode, side: 'in' | 'out', h?: number, branch?: WorkflowBranch, withRun = true): Point | null {
  const ports = WORKFLOW_PORTS[n.kind];
  if (side === 'in' ? !ports.input : !ports.output) return null;
  const size = nodeSize(n);
  const tall = h ?? size.h;
  if (side === 'out' && ports.branches) return { x: n.x + size.w + PORT_OUT, y: n.y + tall - branchPortFromBottom(branch ?? 'yes', withRun) };
  return { x: side === 'in' ? n.x - PORT_OUT : n.x + size.w + PORT_OUT, y: n.y + tall / 2 + PORT_DROP };
}

/** a condition's yes and no rows: this tall, the card's last rows above its run button (when it shows one) */
export const BRANCH_ROW = 36;
const CARD_PAD = 8;
const CARD_GAP = 8;
const RUN_H = 36;
/** how far up from a condition card's bottom its yes or no port sits */
export function branchPortFromBottom(branch: WorkflowBranch, withRun: boolean): number {
  const below = CARD_PAD + (withRun ? RUN_H + CARD_GAP : 0) + (branch === 'yes' ? BRANCH_ROW + CARD_GAP : 0);
  return below + BRANCH_ROW / 2;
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

/** room kept clear around each step when a new one is placed */
export const SPOT_GAP = 40;
/** past this many places to try, a new step goes below everything */
const SPOT_TRIES = 40_000;

/**
 * Where a new step `size` big goes near `at` (its top-left corner): there when it overlaps no step (with `SPOT_GAP`
 * around each), else the nearest place beside or below a step (or above, left of one) that is clear, nearest by
 * a distance that favours the right (steps run left to right) over below, above and left; with none, below everything.
 */
export function freeSpot(nodes: readonly WorkflowNode[], at: Point, size: { w: number; h: number }, sizeOf: (n: WorkflowNode) => { w: number; h: number } = nodeSize): Point {
  const start = { x: snap(at.x), y: snap(at.y) };
  const boxes = nodes.map((n) => ({ x: n.x, y: n.y, ...sizeOf(n) }));
  const clear = (p: Point) => !boxes.some((b) => p.x < b.x + b.w + SPOT_GAP && p.x + size.w + SPOT_GAP > b.x && p.y < b.y + b.h + SPOT_GAP && p.y + size.h + SPOT_GAP > b.y);
  if (clear(start)) return start;
  const xs = [...new Set([start.x, ...boxes.flatMap((b) => [snap(b.x + b.w + SPOT_GAP), snap(b.x - size.w - SPOT_GAP), snap(b.x)])])];
  const ys = [...new Set([start.y, ...boxes.flatMap((b) => [snap(b.y + b.h + SPOT_GAP), snap(b.y - size.h - SPOT_GAP), snap(b.y)])])];
  const far = (p: Point) => { const dx = p.x - start.x; const dy = p.y - start.y; return Math.hypot(dx < 0 ? dx * 2 : dx, dy * (dy < 0 ? 2.5 : 2)); };
  let best: Point | null = null;
  if (xs.length * ys.length <= SPOT_TRIES) {
    for (const x of xs) for (const y of ys) {
      const p = { x, y };
      if ((!best || far(p) < far(best)) && clear(p)) best = p;
    }
  }
  return best ?? { x: start.x, y: snap(Math.max(...boxes.map((b) => b.y + b.h)) + SPOT_GAP) };
}


/** how the camera moves: a short step (the zoom buttons and keys) or a flight (fit, a search hit) */
export const GLIDE = {
  step: { ms: 200, curve: [0.23, 1, 0.32, 1] },
  flight: { ms: 240, curve: [0.77, 0, 0.175, 1] },
} as const;
export type Glide = keyof typeof GLIDE;

/** a CSS-style cubic Bézier timing curve through (0,0), (x1,y1), (x2,y2), (1,1) as a function of time */
export function timing([x1, y1, x2, y2]: readonly [number, number, number, number]): (t: number) => number {
  const along = (p1: number, p2: number, u: number) => 3 * p1 * u * (1 - u) ** 2 + 3 * p2 * u * u * (1 - u) + u ** 3;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) { const u = (lo + hi) / 2; if (along(x1, x2, u) < t) lo = u; else hi = u; }
    return along(y1, y2, (lo + hi) / 2);
  };
}

/**
 * The camera's way from `a` to `b` as a function of progress 0..1, for a view `view` wide: the view's centre and its
 * width on the board move together so that a long way pulls out to see both ends and comes back in, and a short way
 * barely changes the zoom (a smooth zoom-and-pan path: width grows with cosh and the centre follows tanh).
 */
export function cameraWay(a: Camera, b: Camera, view: { w: number; h: number }): (t: number) => Camera {
  const look = (c: Camera) => ({ x: (view.w / 2 - c.x) / c.zoom, y: (view.h / 2 - c.y) / c.zoom, w: view.w / c.zoom });
  const from = look(a);
  const to = look(b);
  const at = (x: number, y: number, w: number): Camera => { const zoom = view.w / w; return { zoom, x: view.w / 2 - x * zoom, y: view.h / 2 - y * zoom }; };
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  if (dist < 1e-3) {
    const grow = Math.log(to.w / from.w);
    return (t) => (t >= 1 ? b : at(from.x, from.y, from.w * Math.exp(grow * t)));
  }
  const k = 2;
  const end = (w: number, sign: 1 | -1) => {
    const q = (to.w * to.w - from.w * from.w + sign * k * k * dist * dist) / (2 * w * k * dist);
    return Math.log(Math.sqrt(q * q + 1) - q);
  };
  const r0 = end(from.w, 1);
  const r1 = end(to.w, -1);
  const ux = (to.x - from.x) / dist;
  const uy = (to.y - from.y) / dist;
  return (t) => {
    if (t >= 1) return b;
    const r = r0 + (r1 - r0) * t;
    const s = (from.w / (k * dist)) * (Math.cosh(r0) * Math.tanh(r) - Math.sinh(r0)) * dist;
    return at(from.x + ux * s, from.y + uy * s, (from.w * Math.cosh(r0)) / Math.cosh(r));
  };
}

export { TIDY_COLUMN_GAP, TIDY_GAP, tidy } from './layout';
