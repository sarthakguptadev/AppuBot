// Everything on the board besides the steps: notes, free text and shapes (under the steps) and ink (over them). With a
// drawing tool on, the board takes the pointer: the draw tool draws a line or sweeps the eraser; the note tool shows a
// ghost note under the pointer and a click places it; the shape tool shows a ghost shape, places one on a click or
// over the box dragged out. A placed note or shape is picked with its text ready, and the tool goes back to Select;
// Text places a piece of text at once. Escape puts a tool down. With Select, a click picks a mark, a drag moves what's
// picked, its corners resize it (text scales; its sides set where it wraps), a double-click edits its text, and the
// toolbar over it changes how it looks. Every change goes through the board's own undo.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { WORKFLOW_NOTE_SIDE, newId, type WorkflowAnnotation } from '@appubot/protocol';
import { BringToFront, Copy, Lock, SendToBack, Trash2, Unlock } from '../../components/ui/icons';
import { inFocusedField, openContextMenu } from '../../components/ui';
import { shortcut } from '../../lib/platform';
import { pushToast } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { useCloud } from '../cloud/cloudAccount';
import type { Board } from './useBoard';
import type { Tool } from './Board';
import { DRAG_SLOP, NUDGE, NUDGE_BIG, snap, toBoard, toScreen, type Box, type Camera, type Point } from './geometry';
import {
  ERASER_RADIUS, INK_STEP, INK_WIDTH, SHAPE_SIZE, TOOL_KEYS, addMark, addPoint, canAddMark, canAddStroke, drawnBox, duplicateMarks, isMarkTool, moveMarks, newNote, newShape, newText,
  nudgeMarks, openSpot, patchMark, removeMarks, reorderMarks, resizeMark, strokesHit, toggleMarkLock, type Handle,
} from './annotations';
import { getToolStyle, useToolStyle } from './toolStyle';
import { InkLayer, type DraftStroke } from './InkLayer';
import { Note } from './Note';
import { Shape, ShapeSurface } from './Shape';
import { TextBox } from './TextBox';
import { MarkBar } from './MarkBar';

/** room the toolbar over a mark needs above it, and half its usual width */
const BAR_ROOM = 120;
const BAR_HALF = 200;

type Drag =
  | { kind: 'move'; start: Point; marks: Map<string, Point>; nodes: Map<string, Point>; from: Board['doc']; moved: boolean }
  | { kind: 'resize'; id: string; handle: Handle; start: Point; orig: Box; from: Board['doc'] };
type Gesture =
  | { kind: 'draw'; stroke: DraftStroke }
  | { kind: 'erase'; last: Point }
  | { kind: 'shape'; start: Point; screen: Point; moved: boolean };

export function MarkLayer({ board, cam, tool, onTool, stage, readOnly }: {
  board: Board;
  cam: Camera;
  tool: Tool;
  onTool: (t: Tool) => void;
  stage: RefObject<HTMLDivElement | null>;
  readOnly: boolean;
}) {
  const t = useT();
  const { doc, change, selected, setSelected } = board;
  const style = useToolStyle();
  const author = useCloud((s) => (s.view?.signedIn ? s.view.account?.name ?? undefined : undefined));
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => { if (stage.current !== host) setHost(stage.current); });
  const [gesture, setGestureState] = useState<Gesture | null>(null);
  const [erasing, setErasingState] = useState<ReadonlySet<string>>(new Set());
  /* the pointer's events come faster than renders: what they work on is kept in refs, and drawn from state */
  const gestureRef = useRef<Gesture | null>(null);
  const erasingRef = useRef<ReadonlySet<string>>(erasing);
  const setGesture = (g: Gesture | null) => { gestureRef.current = g; setGestureState(g); };
  const setErasing = (e: ReadonlySet<string>) => { erasingRef.current = e; setErasingState(e); };
  const [hover, setHover] = useState<Point | null>(null);
  const [drawn, setDrawn] = useState<Box | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [size, setSize] = useState<{ id: string; w: number; h: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<Drag | null>(null);
  const placing = (tool === 'draw' || tool === 'note' || tool === 'shape') && !readOnly;

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = host!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const at = (e: { clientX: number; clientY: number }) => toBoard(cam, local(e));
  const markEl = (id: string) => host?.querySelector<HTMLElement>(`[data-mark="${id}"]`) ?? null;
  const edit = (id: string) => { const f = markEl(id)?.querySelector('textarea'); if (f && !f.readOnly) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } };
  useEffect(() => { if (focusId) { edit(focusId); setFocusId(null); } }); // eslint-disable-line react-hooks/exhaustive-deps
  const full = () => pushToast({ title: t('workflows.mark.full'), level: 'info' });

  /* picking a drawing tool lets go of what's picked; putting one down drops what it had started */
  useEffect(() => {
    if (isMarkTool(tool)) setSelected((s) => (s.size ? new Set() : s));
    else { setGesture(null); setErasing(new Set()); setHover(null); setDrawn(null); }
    if (tool === 'text') {
      onTool('select');
      if (readOnly || !host) return;
      if (!canAddMark(doc)) { full(); return; }
      const margin = 48;
      const a = toBoard(cam, { x: margin, y: margin });
      const b = toBoard(cam, { x: host.clientWidth - margin, y: host.clientHeight - margin });
      const r = host.getBoundingClientRect();
      const taken = [...host.querySelectorAll<HTMLElement>('.wf-node[data-node], .wf-folded, [data-mark]')].map((el) => {
        const e = el.getBoundingClientRect();
        const p = toBoard(cam, { x: e.left - r.left, y: e.top - r.top });
        return { x: p.x, y: p.y, w: e.width / cam.zoom, h: e.height / cam.zoom };
      });
      const x = newText(openSpot({ x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, { w: 160, h: 32 }, taken, 40 / cam.zoom));
      change((d) => addMark(d, x));
      setSelected(new Set([x.id]));
      setFocusId(x.id);
    }
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  const picked = doc.annotations.filter((a) => selected.has(a.id));
  const nodesPicked = doc.nodes.some((n) => selected.has(n.id));
  const one = picked.length === 1 && !nodesPicked ? picked[0]! : null;

  /* the picked mark's size as drawn (text grows with what's typed) */
  useLayoutEffect(() => {
    if (!one) { if (size) setSize(null); return; }
    const el = markEl(one.id);
    if (!el) return;
    const s = { id: one.id, w: el.offsetWidth, h: el.offsetHeight };
    if (!size || size.id !== s.id || size.w !== s.w || size.h !== s.h) setSize(s);
  });

  const patch = (id: string, p: Partial<WorkflowAnnotation>) => change((d) => patchMark(d, id, p));
  const remove = (ids: string[]) => {
    const gone = new Set(ids.filter((id) => !doc.annotations.find((a) => a.id === id)?.locked));
    if (readOnly || !gone.size) return;
    change((d) => removeMarks(d, gone));
    setSelected((s) => new Set([...s].filter((id) => !gone.has(id))));
  };
  const duplicate = (ids: string[]) => {
    if (readOnly || !ids.length) return;
    if (!canAddMark(doc)) { full(); return; }
    const r = duplicateMarks(doc, ids);
    change(r.doc);
    setSelected(new Set(r.ids));
  };
  const lock = (ids: string[]) => { if (!readOnly && ids.length) change((d) => toggleMarkLock(d, new Set(ids))); };

  /* ------------------------------------------------ the drawing tools */
  const onCaptureDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    host?.focus();
    const p = at(e);
    const s = getToolStyle();
    if (tool === 'draw') {
      e.currentTarget.setPointerCapture(e.pointerId);
      if (s.draw === 'eraser') {
        setGesture({ kind: 'erase', last: p });
        setErasing(new Set(strokesHit(doc.strokes, p, p, ERASER_RADIUS / cam.zoom)));
        return;
      }
      if (!canAddStroke(doc)) { pushToast({ title: t('workflows.ink.full'), level: 'info' }); return; }
      setGesture({ kind: 'draw', stroke: { pen: s.draw, tone: s.ink, width: Math.round((INK_WIDTH[s.draw] / cam.zoom) * 100) / 100, points: [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10] } });
    } else if (tool === 'note') {
      if (!canAddMark(doc)) { full(); return; }
      const n = newNote(p, s.note, author);
      change((d) => addMark(d, n));
      setHover(null);
      setSelected(new Set([n.id]));
      setFocusId(n.id);
      onTool('select');
    } else if (tool === 'shape') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setGesture({ kind: 'shape', start: p, screen: local(e), moved: false });
    }
  };
  const onCaptureMove = (e: ReactPointerEvent) => {
    const p = at(e);
    setHover(p);
    const g = gestureRef.current;
    if (!g) return;
    const events = (e.nativeEvent.getCoalescedEvents?.() ?? []) as PointerEvent[];
    const samples = events.length ? events.map(at) : [p];
    if (g.kind === 'draw') {
      let points = g.stroke.points;
      for (const q of samples) points = addPoint(points, q, INK_STEP / cam.zoom) ?? points;
      if (points !== g.stroke.points) setGesture({ kind: 'draw', stroke: { ...g.stroke, points } });
    } else if (g.kind === 'erase') {
      let last = g.last;
      const erasing = erasingRef.current;
      const hit = new Set(erasing);
      for (const q of samples) { for (const id of strokesHit(doc.strokes, last, q, ERASER_RADIUS / cam.zoom)) hit.add(id); last = q; }
      setGesture({ kind: 'erase', last });
      if (hit.size !== erasing.size) setErasing(hit);
    } else {
      const sp = local(e);
      const moved = g.moved || Math.hypot(sp.x - g.screen.x, sp.y - g.screen.y) >= DRAG_SLOP;
      if (moved !== g.moved) setGesture({ ...g, moved });
      if (moved) setDrawn(drawnBox(g.start, p));
    }
  };
  const onCaptureUp = (e: ReactPointerEvent) => {
    const g = gestureRef.current;
    setGesture(null);
    if (!g) return;
    if (g.kind === 'draw') {
      const s = { id: newId('wfk'), ...g.stroke };
      change((d) => (canAddStroke(d) ? { ...d, strokes: [...d.strokes, s] } : d));
    } else if (g.kind === 'erase') {
      const gone = erasingRef.current;
      setErasing(new Set());
      if (gone.size) change((d) => ({ ...d, strokes: d.strokes.filter((s) => !gone.has(s.id)) }));
    } else {
      const box = g.moved ? drawnBox(g.start, at(e)) : undefined;
      setDrawn(null);
      if (e.type === 'pointercancel') return;
      if (!canAddMark(doc)) { full(); return; }
      const s = getToolStyle();
      const shape = newShape(g.start, s.shape, s.fill, box);
      change((d) => addMark(d, shape));
      setHover(null);
      setSelected(new Set([shape.id]));
      setFocusId(shape.id);
      onTool('select');
    }
  };

  /* ------------------------------------------- pick, move and resize */
  const onMarkDown = (a: WorkflowAnnotation, e: ReactPointerEvent) => {
    if (e.button !== 0 || tool !== 'select') return;
    const f = (e.target as HTMLElement).closest('textarea');
    e.stopPropagation();
    if (f && document.activeElement === f) return;
    e.preventDefault();
    host?.focus();
    let pick: Set<string>;
    if (e.shiftKey) {
      pick = new Set(selected);
      if (pick.has(a.id)) pick.delete(a.id); else pick.add(a.id);
      setSelected(pick);
    } else if (selected.has(a.id)) pick = new Set(selected);
    else { pick = new Set([a.id]); setSelected(pick); }
    if (readOnly || !pick.has(a.id)) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = {
      kind: 'move', start: local(e), from: doc, moved: false,
      marks: new Map(doc.annotations.filter((x) => pick.has(x.id) && !x.locked).map((x) => [x.id, { x: x.x, y: x.y }])),
      nodes: new Map(doc.nodes.filter((n) => pick.has(n.id) && !n.locked).map((n) => [n.id, { x: n.x, y: n.y }])),
    };
  };
  const onGripDown = (a: WorkflowAnnotation, handle: Handle, e: ReactPointerEvent) => {
    if (e.button !== 0 || !size) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { kind: 'resize', id: a.id, handle, start: local(e), orig: { x: a.x, y: a.y, w: size.w, h: size.h }, from: doc };
    setDragging(true);
  };
  const onDragMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = local(e);
    const dx = (p.x - d.start.x) / cam.zoom;
    const dy = (p.y - d.start.y) / cam.zoom;
    if (d.kind === 'move') {
      if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_SLOP) return;
      if (!d.moved) { d.moved = true; setDragging(true); }
      change((x) => ({ ...moveMarks(x, d.marks, dx, dy), nodes: x.nodes.map((n) => { const o = d.nodes.get(n.id); return o ? { ...n, x: snap(o.x + dx), y: snap(o.y + dy) } : n; }) }), { live: true });
    } else {
      const a = d.from.annotations.find((x) => x.id === d.id);
      if (a) change((x) => patchMark(x, d.id, resizeMark(a, d.orig, d.handle, dx, dy)), { live: true });
    }
  };
  const onDragUp = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (d && (d.kind === 'resize' || d.moved)) change((x) => ({ ...x }), { from: d.from });
  };

  const markMenu = (a: WorkflowAnnotation, e: ReactMouseEvent) => {
    if (!host?.contains(e.target as Node) || inFocusedField(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const ids = selected.has(a.id) ? picked.map((x) => x.id) : [a.id];
    if (!selected.has(a.id)) setSelected(new Set([a.id]));
    if (readOnly) return;
    const allLocked = ids.every((id) => doc.annotations.find((x) => x.id === id)?.locked);
    openContextMenu([
      { label: t('workflows.duplicate'), icon: Copy, shortcut: shortcut('D'), onSelect: () => duplicate(ids) },
      'separator',
      { label: t('workflows.toFront'), icon: BringToFront, onSelect: () => change((d) => reorderMarks(d, ids, 'front')) },
      { label: t('workflows.toBack'), icon: SendToBack, onSelect: () => change((d) => reorderMarks(d, ids, 'back')) },
      { label: allLocked ? t('workflows.unlock') : t('workflows.lock'), icon: allLocked ? Unlock : Lock, shortcut: `⇧${shortcut('L')}`, onSelect: () => lock(ids) },
      ...(!allLocked ? ['separator' as const, { label: t('common.delete'), icon: Trash2, danger: true, shortcut: '⌫', onSelect: () => remove(ids) }] : []),
    ], { x: e.clientX, y: e.clientY });
  };

  /* ------------------------------------------------------------ keys */
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  onKey.current = (e) => {
    if (document.querySelector('[role="menu"]')) return;
    const target = e.target as HTMLElement;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (target.closest('input,textarea,select,[contenteditable="true"]')) {
      const id = (target.closest('[data-mark]') as HTMLElement | null)?.dataset.mark;
      const a = id ? doc.annotations.find((x) => x.id === id) : undefined;
      if (a && a.kind !== 'shape' && mod && k === 'b' && !readOnly && !a.locked) { e.preventDefault(); e.stopPropagation(); patch(a.id, { bold: !a.bold }); }
      return;
    }
    if (target.closest('[data-hud]')) return;
    if (e.key === 'Escape' && placing) { e.preventDefault(); e.stopPropagation(); onTool('select'); return; }
    const ids = picked.map((a) => a.id);
    if (!ids.length || readOnly) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { remove(ids); return; }
    if (e.key.startsWith('Arrow') && !mod) {
      const step = e.shiftKey ? NUDGE_BIG : NUDGE;
      change((d) => nudgeMarks(d, new Set(ids), e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0));
      return;
    }
    if (mod && !e.shiftKey && k === 'd') { e.preventDefault(); duplicate(ids); return; }
    if (mod && e.shiftKey && k === 'l') { lock(ids); return; }
    if (mod && k === 'b') {
      e.preventDefault();
      const on = picked.some((a) => a.kind !== 'shape' && !a.bold);
      change((d) => ({ ...d, annotations: d.annotations.map((a) => (a.kind !== 'shape' && ids.includes(a.id) && !a.locked ? { ...a, bold: on } : a)) }));
      return;
    }
    if (!one || nodesPicked) return;
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); edit(one.id); return; }
    if (!mod && !e.altKey && e.key.length === 1 && !(TOOL_KEYS[k] && !e.shiftKey) && !one.locked) edit(one.id);
  };
  useEffect(() => {
    if (!host) return;
    const f = (e: KeyboardEvent) => onKey.current(e);
    host.addEventListener('keydown', f);
    return () => host.removeEventListener('keydown', f);
  }, [host]);

  /* ------------------------------------------------------------ draw */
  const grip = 14 / cam.zoom;
  const sized = one && !one.locked && !readOnly && tool === 'select' && size?.id === one.id ? one : null;
  const handles: Handle[] = sized?.kind === 'text' ? ['nw', 'ne', 'sw', 'se', 'w', 'e'] : ['nw', 'ne', 'sw', 'se'];
  /* the toolbar sits 12px over the mark, or under it when the top of the board would hide it */
  const barAt = one && size?.id === one.id && !readOnly && !dragging && tool === 'select'
    ? (() => {
      const top = toScreen(cam, { x: one.x + size.w / 2, y: one.y });
      const below = top.y < BAR_ROOM;
      const x = Math.min(Math.max(top.x, BAR_HALF), Math.max(BAR_HALF, (host?.clientWidth ?? 0) - BAR_HALF));
      return { x, y: below ? top.y + size.h * cam.zoom + 12 : top.y - 12, below };
    })()
    : null;
  const ghostSize = tool === 'shape' ? SHAPE_SIZE[style.shape] : { w: WORKFLOW_NOTE_SIDE, h: WORKFLOW_NOTE_SIDE };
  const ghostAt = placing && tool !== 'draw' && hover && !drawn && !gesture ? toScreen(cam, hover) : null;
  const eraserAt = placing && tool === 'draw' && style.draw === 'eraser' && hover ? toScreen(cam, hover) : null;

  return (
    <>
      <div className="wf-marks" onPointerMove={onDragMove} onPointerUp={onDragUp} onPointerCancel={onDragUp}
        onDoubleClick={(e) => { const id = ((e.target as HTMLElement).closest('[data-mark]') as HTMLElement | null)?.dataset.mark; if (id && tool === 'select') edit(id); }}
        onMouseDown={(e) => { const f = (e.target as HTMLElement).closest('textarea'); if (f && document.activeElement !== f) e.preventDefault(); }}>
        {doc.annotations.map((a) => {
          const common = { selected: selected.has(a.id), readOnly, onDown: (e: ReactPointerEvent) => onMarkDown(a, e), onMenu: (e: ReactMouseEvent) => markMenu(a, e), onText: (text: string) => patch(a.id, { text }) };
          if (a.kind === 'note') return <Note key={a.id} note={a} {...common} />;
          if (a.kind === 'shape') return <Shape key={a.id} shape={a} {...common} />;
          return <TextBox key={a.id} text={a} {...common} />;
        })}
        {sized && size ? handles.map((c) => (
          <span key={c} data-grip data-corner={c} className="wf-grip" aria-hidden
            style={{ left: c.endsWith('w') ? sized.x : sized.x + size.w, top: c === 'w' || c === 'e' ? sized.y + size.h / 2 : c.startsWith('n') ? sized.y : sized.y + size.h, width: grip, height: grip, cursor: c === 'w' || c === 'e' ? 'ew-resize' : undefined }}
            onPointerDown={(e) => onGripDown(sized, c, e)} />
        )) : null}
      </div>
      {host ? createPortal(
        <>
          <InkLayer strokes={doc.strokes} draft={gesture?.kind === 'draw' ? gesture.stroke : null} erasing={erasing} cam={cam} />
          {placing ? (
            <div className="wf-capture" data-tool={tool} data-draw={tool === 'draw' ? style.draw : undefined} onPointerDown={onCaptureDown} onPointerMove={onCaptureMove} onPointerUp={onCaptureUp} onPointerCancel={onCaptureUp}
              onPointerLeave={() => { if (!gestureRef.current) setHover(null); }} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }} />
          ) : null}
          {ghostAt ? (
            <div className="wf-ghost" data-kind={tool} aria-hidden
              style={{ left: ghostAt.x, top: ghostAt.y, width: ghostSize.w * cam.zoom, height: ghostSize.h * cam.zoom, borderRadius: tool === 'note' ? 16 * cam.zoom : undefined, ['--wf-note' as string]: `var(--wf-tone-${style.note})` }}>
              {tool === 'shape' ? <ShapeSurface kind={style.shape} ink={style.fill} w={ghostSize.w * cam.zoom} h={ghostSize.h * cam.zoom} ghost /> : null}
            </div>
          ) : null}
          {drawn ? (() => { const s = toScreen(cam, drawn); return (
            <div className="wf-ghost" data-kind="shape" data-drawn="" aria-hidden style={{ left: s.x, top: s.y, width: drawn.w * cam.zoom, height: drawn.h * cam.zoom }}>
              <ShapeSurface kind={style.shape} ink={style.fill} w={drawn.w * cam.zoom} h={drawn.h * cam.zoom} ghost />
            </div>
          ); })() : null}
          {eraserAt ? <div className="wf-eraser" style={{ left: eraserAt.x, top: eraserAt.y }} aria-hidden /> : null}
          {barAt && one ? (
            <MarkBar mark={one} at={barAt} below={barAt.below} onPatch={(p) => patch(one.id, p)} onDuplicate={() => duplicate([one.id])} onLock={() => lock([one.id])} onDelete={() => remove([one.id])} />
          ) : null}
        </>,
        host,
      ) : null}
    </>
  );
}
