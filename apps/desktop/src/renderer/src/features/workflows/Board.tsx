// The board itself: the dot grid under a camera that pans and zooms, the steps' cards, the connections drawn between
// the steps' ports, and everything the pointer and keys do on it: pick (click, Shift-click, a box), drag (snapped to the
// grid), connect (from an output to an input, refused with the reason), pan (empty space, the hand, the wheel), zoom
// (pinch or Ctrl/⌘ and the wheel, around the pointer), delete, undo, and the right-click menus.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { WORKFLOW_PORTS, WorkflowNodeSchema, newId, type Bot, type WorkflowNode, type WorkflowRun } from '@appubot/protocol';
import { connectionProblem, feedsOf } from '@appubot/chat-core';
import { Copy, Play, Plus, Redo2, Scan, Trash2, Undo2, X } from '../../components/ui/icons';
import { Icon, openContextMenu, type MenuItems } from '../../components/ui';
import { shortcut } from '../../lib/platform';
import { useT } from '../../lib/i18n';
import type { Board } from './useBoard';
import { NodeCard, type NodeRun } from './NodeCard';
import { AddMenu } from './AddMenu';
import {
  DRAG_SLOP, NUDGE, NUDGE_BIG, ZOOM_STEP, boundsOf, tidy as tidied, boxFrom, boxOf, dotPitch, edgeMid, edgePath, fitBox, freeSpot, intersects, portAt, snap, toBoard, wheelZoom, zoomAt,
  type Camera, type Point,
} from './geometry';

export type Tool = 'select' | 'pan';
export interface BoardHandle {
  camera: Camera;
  setCamera: (c: Camera) => void;
  zoomBy: (f: number) => void;
  zoomTo: (z: number) => void;
  fit: () => void;
  /** lays the steps out in columns by how they're joined; false when nothing would move */
  tidy: () => boolean;
  view: { w: number; h: number };
  addAt: (kind: WorkflowNode['kind'], at?: Point) => void;
  /** the add menu, opened from the tool bar */
  openAdd: () => void;
}

/** a new step of `kind` at `at`, with its kind's defaults (an agent step asks the first bot) */
export function newNode(kind: WorkflowNode['kind'], at: Point, bots: Bot[]): WorkflowNode {
  const base = { id: newId('wfn'), kind, x: at.x, y: at.y };
  return WorkflowNodeSchema.parse(kind === 'agent' && bots[0] ? { ...base, botId: bots[0].id } : base);
}

type Drag =
  | { kind: 'pan'; start: Point; cam: Camera }
  | { kind: 'marquee'; start: Point; now: Point; add: boolean; base: ReadonlySet<string> }
  | { kind: 'move'; start: Point; ids: string[]; from: Board['doc']; moved: boolean; origin: Map<string, Point> }
  | { kind: 'connect'; from: string; side: 'in' | 'out'; now: Point };

export const BoardCanvas = forwardRef<BoardHandle, {
  board: Board;
  bots: Bot[];
  tool: Tool;
  /** the run on screen (the newest, or one picked from history) and whether it is the live one */
  run: WorkflowRun | undefined;
  viewingPast: boolean;
  onCamera: (c: Camera) => void;
  onRunStep: (id: string, only: boolean) => void;
  onRunAll: () => void;
  onStop: () => void;
  onRetry: () => void;
  onAnswer: (nodeId: string, approve: boolean, note?: string) => void;
}>(function BoardCanvas({ board, bots, tool, run, viewingPast, onCamera, onRunStep, onRunAll, onStop, onRetry, onAnswer }, ref) {
  const t = useT();
  const { doc, change, selected, setSelected } = board;
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [cam, setCamState] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const camRef = useRef(cam);
  const setCam = useCallback((c: Camera) => { camRef.current = c; setCamState(c); onCamera(c); }, [onCamera]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDragBoth = (d: Drag | null) => { dragRef.current = d; setDrag(d); };
  const [space, setSpace] = useState(false);
  const [hint, setHint] = useState<{ text: string; at: Point } | null>(null);
  const [edgeHover, setEdgeHover] = useState<string | null>(null);
  const [addMenu, setAddMenu] = useState<{ at?: Point; screen: Point; from?: { id: string; side: 'in' | 'out' }; bar?: boolean } | null>(null);
  const fitted = useRef(false);
  /** each card's height as drawn (its ports sit halfway down it); the ref is read where a render hasn't caught up */
  const heightsRef = useRef<Record<string, number>>({});
  const [heights, setHeights] = useState<Record<string, number>>({});
  const heightOf = (n: WorkflowNode) => heightsRef.current[n.id];
  const onHeights = useRef(new Map<string, (h: number) => void>());
  const onHeightOf = (id: string) => {
    let f = onHeights.current.get(id);
    if (!f) {
      f = (h: number) => { heightsRef.current = { ...heightsRef.current, [id]: h }; setHeights(heightsRef.current); };
      onHeights.current.set(id, f);
    }
    return f;
  };
  const port = (n: WorkflowNode, side: 'in' | 'out') => portAt(n, side, heights[n.id] ?? heightsRef.current[n.id]);
  const readOnly = viewingPast;
  const live = !!run && !viewingPast && ['queued', 'running', 'waiting'].includes(run.status);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setView({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (fitted.current || !view.w) return;
    fitted.current = true;
    setCam(fitBox(boundsOf(doc.nodes, heightOf), view));
  }, [view, doc.nodes, setCam]); // eslint-disable-line react-hooks/exhaustive-deps

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const center = (): Point => toBoard(camRef.current, { x: view.w / 2, y: view.h / 2 });

  const addAt = useCallback((kind: WorkflowNode['kind'], at?: Point, from?: { id: string; side: 'in' | 'out' }) => {
    if (readOnly) return;
    const c = at ?? center();
    const spot = freeSpot(doc.nodes, at ? c : { x: c.x - 150, y: c.y - 80 }, camRef.current.zoom);
    const n = newNode(kind, spot, bots);
    change((d) => {
      const edges = [...d.edges];
      if (from) {
        const [a, b] = from.side === 'out' ? [from.id, n.id] : [n.id, from.id];
        if (!connectionProblem([...d.nodes, n], d.edges, a, b)) edges.push({ id: newId('wfe'), from: a, to: b });
      }
      return { nodes: [...d.nodes, n], edges };
    });
    setSelected(new Set([n.id]));
  }, [doc.nodes, bots, change, setSelected, readOnly, view]); // eslint-disable-line react-hooks/exhaustive-deps

  const fit = () => setCam(fitBox(boundsOf(doc.nodes, heightOf), view));
  const tidy = () => {
    if (readOnly) return false;
    const to = tidied(doc.nodes, doc.edges, (n) => heightOf(n) ?? boxOf(n).h);
    if (!to) return false;
    change((d) => ({ ...d, nodes: d.nodes.map((n) => { const p = to.get(n.id); return p ? { ...n, ...p } : n; }) }));
    return true;
  };
  useImperativeHandle(ref, () => ({
    camera: cam, setCamera: setCam, view, fit, tidy, addAt: (k, at) => addAt(k, at),
    openAdd: () => { if (!readOnly) setAddMenu((m) => (m?.bar ? null : { screen: { x: view.w / 2, y: view.h }, bar: true })); },
    zoomBy: (f) => setCam(zoomAt(camRef.current, camRef.current.zoom * f, { x: view.w / 2, y: view.h / 2 })),
    zoomTo: (z) => setCam(zoomAt(camRef.current, z, { x: view.w / 2, y: view.h / 2 })),
  }));

  /* -------------------------------------------------------- the run on screen */
  const runOf = (id: string): NodeRun => {
    if (!run) return { live: false };
    const i = run.nodes.findIndex((n) => n.id === id);
    const step = i >= 0 ? run.stepRuns[i] : undefined;
    return { step: step?.status === 'skipped' && !live ? undefined : step, runId: run.id, live };
  };
  const toneOf = (from: string, to: string): string | undefined => {
    const a = runOf(from).step?.status;
    const b = runOf(to).step?.status;
    if (b === 'failed' || (a === 'failed' && b === 'skipped')) return a === 'failed' || b === 'failed' ? 'failed' : undefined;
    if (live && a === 'done' && (b === 'running' || b === 'waiting')) return 'running';
    if (a === 'done' && b && b !== 'pending' && b !== 'skipped') return 'done';
    return undefined;
  };

  /* -------------------------------------------------------------- the camera */
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = camRef.current;
      if (e.ctrlKey || e.metaKey) setCam(zoomAt(c, wheelZoom(c.zoom, e.deltaY), local(e)));
      else setCam({ ...c, x: c.x - e.deltaX * 0.5, y: c.y - e.deltaY * 0.5 });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setCam]);

  /* ------------------------------------------------------------- the pointer */
  /**
   * An event from a menu or popover opened inside the board: React passes it up through the board's handlers although
   * the menu sits in a portal outside it, so the board leaves it alone (else its pointer capture would take the click).
   */
  const fromOutside = (e: { target: EventTarget | null }) => !stage.current?.contains(e.target as Node);
  const onStageDown = (e: ReactPointerEvent) => {
    if (e.button === 2 || fromOutside(e)) return;
    if ((e.target as HTMLElement).closest('[data-node],[data-hud],[data-edge-x]')) return;
    stage.current?.focus();
    setAddMenu(null);
    const p = local(e);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (tool === 'pan' || space || e.button === 1) { setDragBoth({ kind: 'pan', start: p, cam: camRef.current }); return; }
    if (!e.shiftKey) setSelected(new Set());
    setDragBoth({ kind: 'marquee', start: p, now: p, add: e.shiftKey, base: e.shiftKey ? selected : new Set() });
  };

  const onHeaderDown = (id: string, e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,textarea,select,a,[data-port],[role="button"],input:not([data-drag])')) return;
    e.stopPropagation();
    stage.current?.focus();
    if (tool === 'pan' || space) { setDragBoth({ kind: 'pan', start: local(e), cam: camRef.current }); stage.current?.setPointerCapture(e.pointerId); return; }
    let ids: string[];
    if (e.shiftKey) {
      const next = new Set(selected);
      if (next.has(id)) next.delete(id); else next.add(id);
      setSelected(next);
      ids = [...next];
    } else {
      ids = selected.has(id) ? [...selected] : [id];
      if (!selected.has(id)) setSelected(new Set([id]));
    }
    if (readOnly) return;
    const movable = ids.filter((x) => !doc.nodes.find((n) => n.id === x)?.locked);
    const origin = new Map(doc.nodes.filter((n) => movable.includes(n.id)).map((n) => [n.id, { x: n.x, y: n.y }]));
    stage.current?.setPointerCapture(e.pointerId);
    setDragBoth({ kind: 'move', start: local(e), ids: movable, from: doc, moved: false, origin });
  };

  const onPortDown = (id: string, side: 'in' | 'out', e: ReactPointerEvent) => {
    if (readOnly || e.button !== 0) return;
    stage.current?.setPointerCapture(e.pointerId);
    setDragBoth({ kind: 'connect', from: id, side, now: toBoard(camRef.current, local(e)) });
  };

  const portUnder = (e: { clientX: number; clientY: number }): { id: string; side: 'in' | 'out' } | null => {
    const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => (x as HTMLElement).dataset?.port) as HTMLElement | undefined;
    const node = el?.closest('[data-node]') as HTMLElement | null;
    return el && node ? { id: node.dataset.node!, side: el.dataset.port as 'in' | 'out' } : null;
  };

  const onMove = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d && fromOutside(e)) return;
    if (!d) return;
    const p = local(e);
    const c = camRef.current;
    if (d.kind === 'pan') setCam({ ...d.cam, x: d.cam.x + p.x - d.start.x, y: d.cam.y + p.y - d.start.y });
    else if (d.kind === 'marquee') {
      const next = { ...d, now: p };
      setDragBoth(next);
      const box = boxFrom(toBoard(c, d.start), toBoard(c, p));
      const hit = doc.nodes.filter((n) => intersects(box, boxOf(n, heightOf(n)))).map((n) => n.id);
      setSelected(new Set([...d.base, ...hit]));
    } else if (d.kind === 'move') {
      const dx = (p.x - d.start.x) / c.zoom;
      const dy = (p.y - d.start.y) / c.zoom;
      if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_SLOP) return;
      if (!d.moved) setDragBoth({ ...d, moved: true });
      change((doc0) => ({ ...doc0, nodes: doc0.nodes.map((n) => { const o = d.origin.get(n.id); return o ? { ...n, x: snap(o.x + dx), y: snap(o.y + dy) } : n; }) }), { live: true });
    } else if (d.kind === 'connect') {
      setDragBoth({ ...d, now: toBoard(c, p) });
      const under = portUnder(e);
      if (under && under.id !== d.from) {
        const [a, b] = d.side === 'out' ? [d.from, under.id] : [under.id, d.from];
        const problem = under.side === d.side ? t('shared.workflow.conn.direction') : connectionProblem(doc.nodes, doc.edges, a, b);
        setHint(problem ? { text: problem, at: p } : null);
      } else setHint({ text: t(d.side === 'out' ? 'workflows.hint.pickInput' : 'workflows.hint.pickOutput'), at: p });
    }
  };

  const onUp = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    setDragBoth(null);
    setHint(null);
    if (!d) return;
    if (d.kind === 'move' && d.moved) change((x) => ({ ...x }), { from: d.from });
    if (d.kind === 'connect') {
      const under = portUnder(e);
      if (under && under.id !== d.from && under.side !== d.side) {
        const [a, b] = d.side === 'out' ? [d.from, under.id] : [under.id, d.from];
        const problem = connectionProblem(doc.nodes, doc.edges, a, b);
        if (problem) { setHint({ text: problem, at: local(e) }); setTimeout(() => setHint(null), 1600); return; }
        change((x) => ({ ...x, edges: [...x.edges, { id: newId('wfe'), from: a, to: b }] }));
      } else if (!under) {
        const p = local(e);
        setAddMenu({ at: toBoard(camRef.current, p), screen: p, from: { id: d.from, side: d.side } });
      }
    }
  };

  /* --------------------------------------------------------------- the keys */
  const removeSelected = () => {
    const ids = new Set([...selected].filter((id) => !doc.nodes.find((n) => n.id === id)?.locked));
    if (!ids.size || readOnly) return;
    change((d) => ({ nodes: d.nodes.filter((n) => !ids.has(n.id)), edges: d.edges.filter((x) => !ids.has(x.from) && !ids.has(x.to)) }));
    setSelected(new Set());
  };
  const duplicate = (ids: string[]) => {
    if (readOnly || !ids.length) return;
    const map = new Map(ids.map((id) => [id, newId('wfn')]));
    const copies = doc.nodes.filter((n) => map.has(n.id)).map((n) => ({ ...n, id: map.get(n.id)!, x: n.x + 32, y: n.y + 32, locked: undefined, ...(n.name ? { name: t('workflows.copyOf', { name: n.name }) } : {}) }));
    const edges = doc.edges.filter((x) => map.has(x.from) && map.has(x.to)).map((x) => ({ id: newId('wfe'), from: map.get(x.from)!, to: map.get(x.to)! }));
    change((d) => ({ nodes: [...d.nodes, ...copies], edges: [...d.edges, ...edges] }));
    setSelected(new Set(copies.map((c) => c.id)));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (fromOutside(e)) return;
    const own = (e.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"],[data-node] button,[data-node] [role]');
    if (own) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (e.key === ' ') { setSpace(true); e.preventDefault(); return; }
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) board.redo(); else board.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); board.redo(); return; }
    if (mod && k === 'a') { e.preventDefault(); setSelected(new Set(doc.nodes.map((n) => n.id))); return; }
    if (mod && k === 'd') { e.preventDefault(); duplicate([...selected]); return; }
    if (mod && e.key === 'Enter') { e.preventDefault(); onRunAll(); return; }
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); setCam(zoomAt(camRef.current, camRef.current.zoom * ZOOM_STEP, { x: view.w / 2, y: view.h / 2 })); return; }
    if (mod && e.key === '-') { e.preventDefault(); setCam(zoomAt(camRef.current, camRef.current.zoom / ZOOM_STEP, { x: view.w / 2, y: view.h / 2 })); return; }
    if (mod && e.key === '0') { e.preventDefault(); setCam(zoomAt(camRef.current, 1, { x: view.w / 2, y: view.h / 2 })); return; }
    if (e.shiftKey && (e.key === '!' || e.code === 'Digit1')) { e.preventDefault(); fit(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); return; }
    if (e.key === 'Escape') { setAddMenu(null); setSelected(new Set()); return; }
    if (e.key.startsWith('Arrow') && selected.size && !readOnly) {
      e.preventDefault();
      const step = e.shiftKey ? NUDGE_BIG : NUDGE;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      change((d) => ({ ...d, nodes: d.nodes.map((n) => (selected.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n)) }));
    }
  };

  /* ------------------------------------------------------- right-click menus */
  const nodeMenu = (n: WorkflowNode, at: Point) => {
    if (!selected.has(n.id)) setSelected(new Set([n.id]));
    const items: MenuItems = [
      { label: n.kind === 'trigger' ? t('workflows.runFromTrigger') : t('workflows.runStep'), icon: Play, disabled: readOnly || !!n.locked, onSelect: () => onRunStep(n.id, n.kind !== 'trigger') },
      ...(n.kind !== 'trigger' ? [{ label: t('workflows.runFromHere'), icon: Play, disabled: readOnly || !!n.locked, onSelect: () => onRunStep(n.id, false) }] : []),
      'separator',
      { label: t('workflows.duplicate'), icon: Copy, shortcut: shortcut('D'), disabled: readOnly, onSelect: () => duplicate(selected.has(n.id) ? [...selected] : [n.id]) },
      'separator',
      ...(!n.locked && !readOnly ? [{ label: t('common.delete'), icon: Trash2, danger: true, onSelect: () => { setSelected(new Set([n.id])); change((d) => ({ nodes: d.nodes.filter((x) => x.id !== n.id), edges: d.edges.filter((x) => x.from !== n.id && x.to !== n.id) })); } }] : []),
    ];
    openContextMenu(items, at);
  };
  const canvasMenu = (e: React.MouseEvent) => {
    if (fromOutside(e) || (e.target as HTMLElement).closest('[data-node],[data-hud]')) return;
    e.preventDefault();
    const p = local(e);
    openContextMenu([
      { label: t('workflows.addStep'), icon: Plus, disabled: readOnly, onSelect: () => setAddMenu({ at: toBoard(camRef.current, p), screen: p }) },
      ...(doc.nodes.length ? [{ label: t('workflows.selectAll'), shortcut: shortcut('A'), onSelect: () => setSelected(new Set(doc.nodes.map((n) => n.id))) }] : []),
      'separator',
      ...(board.canUndo ? [{ label: t('workflows.undo'), icon: Undo2, shortcut: shortcut('Z'), onSelect: board.undo }] : []),
      ...(board.canRedo ? [{ label: t('workflows.redo'), icon: Redo2, shortcut: `⇧${shortcut('Z')}`, onSelect: board.redo }] : []),
      { label: t('workflows.zoomFit'), icon: Scan, shortcut: '⇧1', onSelect: fit },
    ], { x: e.clientX, y: e.clientY });
  };
  const edgeMenu = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (readOnly) return;
    openContextMenu([{ label: t('workflows.deleteConnection'), icon: Trash2, danger: true, onSelect: () => change((d) => ({ ...d, edges: d.edges.filter((x) => x.id !== id) })) }], { x: e.clientX, y: e.clientY });
  };

  /* ------------------------------------------------------------------ draw */
  const byId = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const pitch = dotPitch(cam.zoom);
  const marquee = drag?.kind === 'marquee' ? boxFrom(drag.start, drag.now) : null;
  const draft = drag?.kind === 'connect' ? (() => {
    const n = byId.get(drag.from);
    const p = n && port(n, drag.side);
    if (!p) return null;
    return drag.side === 'out' ? edgePath(p, drag.now) : edgePath(drag.now, p);
  })() : null;
  const cursor = drag?.kind === 'pan' ? 'grabbing' : tool === 'pan' || space ? 'grab' : 'default';

  return (
    <div
      ref={stage}
      tabIndex={0}
      aria-label={t('workflows.canvas')}
      className={`wf-stage${drag?.kind === 'connect' ? ' wf-connecting' : ''}`}
      style={{ cursor }}
      onPointerDown={onStageDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => setDragBoth(null)}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => { if (e.key === ' ') setSpace(false); }}
      onContextMenu={canvasMenu}
    >
      <div className="wf-dots" style={{ backgroundSize: `${pitch}px ${pitch}px`, backgroundPosition: `${cam.x}px ${cam.y}px` }} />
      <div className="wf-board" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})`, ['--wf-zoom' as string]: cam.zoom }}>
        <svg className="wf-edges" width="1" height="1">
          {doc.edges.map((x) => {
            const a = byId.get(x.from);
            const b = byId.get(x.to);
            const pa = a && port(a, 'out');
            const pb = b && port(b, 'in');
            if (!pa || !pb) return null;
            const d = edgePath(pa, pb);
            return (
              <g key={x.id} onPointerEnter={() => setEdgeHover(x.id)} onPointerLeave={() => setEdgeHover((h) => (h === x.id ? null : h))} onContextMenu={(e) => edgeMenu(x.id, e)}>
                <path className="wf-edge" d={d} data-tone={toneOf(x.from, x.to)} />
                <path className="wf-edge-hit" d={d} />
              </g>
            );
          })}
          {draft ? <path className="wf-draft" d={draft} /> : null}
        </svg>
        {doc.edges.map((x) => {
          if (x.id !== edgeHover || readOnly) return null;
          const a = byId.get(x.from);
          const b = byId.get(x.to);
          const pa = a && port(a, 'out');
          const pb = b && port(b, 'in');
          if (!pa || !pb) return null;
          const m = edgeMid(pa, pb);
          return (
            <button key={x.id} type="button" data-edge-x aria-label={t('workflows.deleteConnection')} className="wf-edge-x" style={{ left: m.x, top: m.y }}
              onPointerEnter={() => setEdgeHover(x.id)} onPointerDown={(e) => e.stopPropagation()} onClick={() => { setEdgeHover(null); change((d) => ({ ...d, edges: d.edges.filter((y) => y.id !== x.id) })); }}>
              <Icon icon={X} size={12} />
            </button>
          );
        })}
        {doc.nodes.map((n) => (
          <div key={n.id} onContextMenu={(e) => { if (fromOutside(e)) return; e.preventDefault(); e.stopPropagation(); nodeMenu(n, { x: e.clientX, y: e.clientY }); }}>
            <NodeCard
              node={n}
              run={runOf(n.id)}
              selected={selected.has(n.id)}
              readOnly={readOnly}
              hasInput={feedsOf(doc.edges, n.id).length > 0}
              bots={bots}
              connecting={drag?.kind === 'connect'}
              onChange={(p) => change((d) => ({ ...d, nodes: d.nodes.map((x) => (x.id === n.id ? ({ ...x, ...p } as WorkflowNode) : x)) }))}
              onHeaderDown={(e) => onHeaderDown(n.id, e)}
              onPortDown={(side, e) => onPortDown(n.id, side, e)}
              onPortUp={() => undefined}
              onRun={() => onRunStep(n.id, n.kind !== 'trigger')}
              onStop={onStop}
              onRetry={onRetry}
              onAnswer={(approve, note) => onAnswer(n.id, approve, note)}
              onFocusNode={() => { if (!selected.has(n.id)) setSelected(new Set([n.id])); }}
              onHeight={onHeightOf(n.id)}
            />
          </div>
        ))}
      </div>
      {marquee ? <div className="wf-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} /> : null}
      {hint ? <div className="wf-hint wf-glass" style={{ left: hint.at.x + 14, top: hint.at.y + 14 }}>{hint.text}</div> : null}
      {addMenu ? (
        <AddMenu
          at={addMenu.screen}
          view={view}
          compact={!!addMenu.from}
          anchor={addMenu.bar ? 'bar' : undefined}
          only={addMenu.from ? (k) => (addMenu.from!.side === 'out' ? WORKFLOW_PORTS[k].input : WORKFLOW_PORTS[k].output) : undefined}
          onPick={(k) => { addAt(k, addMenu.at, addMenu.from); setAddMenu(null); }}
          onClose={() => setAddMenu(null)}
        />
      ) : null}
    </div>
  );
});
