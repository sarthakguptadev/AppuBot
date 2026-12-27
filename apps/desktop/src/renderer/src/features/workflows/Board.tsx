// The board itself: the dot grid under a camera that pans and zooms, the groups, the steps' cards, the connections
// drawn between the steps' ports, and everything the pointer and keys do on it: pick (click, Shift-click, a box), drag
// (snapped to the grid, or to another step's edge or centre with a guide), resize from a corner, connect (from an
// output to an input, refused with the reason), pan, zoom, copy and paste, group, lock, tidy up, search, the toolbar
// over what's picked and the right-click menus. What it does is said aloud to screen readers.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { WORKFLOW_NODE_BOUNDS, WORKFLOW_PORTS, WorkflowNodeSchema, newId, type Bot, type WorkflowBranch, type WorkflowGroup, type WorkflowNode, type WorkflowRun } from '@appubot/protocol';
import { connectionProblem, feedsOf, nodeSize } from '@appubot/chat-core';
import { BringToFront, ChevronsDownUp, ChevronsUpDown, ClipboardPaste, Copy, Group as GroupIcon, Tidy, Lock, Play, Plus, Redo2, Scan, Search, SendToBack, Trash2, Undo2, Unlock, X } from '../../components/ui/icons';
import { Icon, inFocusedField, openContextMenu, type MenuItems } from '../../components/ui';
import { shortcut } from '../../lib/platform';
import { useT } from '../../lib/i18n';
import { dismissToast, pushToast } from '../../lib/store';
import { IS_WEB } from '../../lib/platform';
import type { Board } from './useBoard';
import { NodeCard, type NodeRun } from './NodeCard';
import { BranchLabels } from './steps/ConditionBody';
import { isAssetType } from './steps/AssetBody';
import { addAssets, assetFiles } from './steps/assetDrop';
import { upload } from '../../lib/gateway';
import { AddMenu } from './AddMenu';
import { SearchPanel } from './SearchPanel';
import { BAR_H, BAR_W, SelectionBar } from './SelectionBar';
import { ResultStrip, STRIP_H, STRIP_ROOM, makingOf, resultHint, resultsOf, showsStrip, stripWidth } from './ResultStrip';
import { StepSettings } from './StepSettings';
import { RunEdge } from './RunEdge';
import { edgeTone } from './runTone';
import { MarkLayer } from './MarkLayer';
import { TOOL_KEYS, marksBoxes, textSizeIn, type MarkTool } from './annotations';
import {
  DRAG_SLOP, PORT_GAP, PORT_GLYPH_ZOOM, PORT_SIZE, GLIDE, NUDGE, NUDGE_BIG, ZOOM_STEP, boxFrom, cameraWay, timing, dotPitch, edgeMid, edgePath, fitBox, freeSpot, intersects, SPOT_GAP, portAt, snap, tidy, toBoard, toScreen, wheelZoom, zoomAt,
  type Box, type Camera, type Glide, type Point,
} from './geometry';
import {
  around, copyText, duplicate, group, groupOf, guidesFor, insertOnEdge, isResized, paste, readClip, readingOrder, removeNodes, reorder, resetSize, resizeTo, toggleLock, ungroup, unlockAll,
  type BoardDoc, type Clip, type Guide,
} from './boardOps';

export type Tool = 'select' | 'pan' | MarkTool;
export interface BoardHandle {
  camera: Camera;
  setCamera: (c: Camera) => void;
  /** eases the camera to `c` */
  glideTo: (c: Camera) => void;
  zoomBy: (f: number) => void;
  zoomTo: (z: number) => void;
  fit: () => void;
  /** lays the steps out in columns by how they're joined; false when nothing would move */
  tidy: () => boolean;
  canTidy: boolean;
  view: { w: number; h: number };
  addAt: (kind: WorkflowNode['kind'], at?: Point) => void;
  /** the add menu, opened from the tool bar */
  openAdd: () => void;
  openSearch: () => void;
  /** flies the camera to centre a step */
  centerOn: (id: string) => void;
}

/** a new step of `kind` at `at`, with its kind's defaults (an agent step asks the first bot) */
export function newNode(kind: WorkflowNode['kind'], at: Point, bots: Bot[]): WorkflowNode {
  const base = { id: newId('wfn'), kind, x: at.x, y: at.y };
  return WorkflowNodeSchema.parse(kind === 'agent' && bots[0] ? { ...base, botId: bots[0].id } : base);
}

/** the one notice about deleting steps (a newer one takes its place) */

/** a folded group's card: this wide, with its ports where a step's are */
const FOLDED_W = 240;
const FOLDED_H = 88;
/** room a group's frame leaves around its steps, and above them for its name */
const GROUP_PAD = 24;
const GROUP_HEAD = 72;
/** camera moves and tidy-up ease over these */
const TIDY_MS = 320;
/** a resize handle: a corner, or a side */
type Corner = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
/** the handles a step has: every corner and side when its height can change, else the corners and the left and right sides */
const handlesOf = (n: WorkflowNode): readonly Corner[] => (WORKFLOW_NODE_BOUNDS[n.kind].h ? ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] : ['nw', 'ne', 'e', 'se', 'sw', 'w']);
/** the pointer over a handle: one way for a side, the diagonal for a corner, sideways for a corner of a step whose height can't change */
const cursorOf = (n: WorkflowNode, c: Corner) => (c === 'e' || c === 'w' || !WORKFLOW_NODE_BOUNDS[n.kind].h && c.length === 2 ? 'ew-resize' : c === 'n' || c === 's' ? 'ns-resize' : c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize');

type Drag =
  | { kind: 'pan'; start: Point; cam: Camera }
  | { kind: 'marquee'; start: Point; now: Point; base: ReadonlySet<string> }
  | { kind: 'move'; start: Point; ids: string[]; from: BoardDoc; moved: boolean; origin: Map<string, Point>; box: Box | null }
  | { kind: 'resize'; id: string; corner: Corner; start: Point; orig: Box; from: BoardDoc }
  | { kind: 'connect'; from: string; side: 'in' | 'out'; branch?: WorkflowBranch; now: Point };

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => 1 - (1 - t) ** 3;
/** in-app copy of the last copied steps, for menus that can't read the system clipboard */
let lastClip: Clip | null = null;

const NO_RUNS: readonly WorkflowRun[] = [];
export const BoardCanvas = forwardRef<BoardHandle, {
  board: Board;
  bots: Bot[];
  tool: Tool;
  onTool?: (t: Tool) => void;
  /** the run on screen (the newest, or one picked from history) and whether it is a past one */
  run: WorkflowRun | undefined;
  /** every run loaded, newest first: a picked step lists its results from them */
  runs?: readonly WorkflowRun[];
  viewingPast: boolean;
  /** the workflow can't be changed here (access.ts) */
  readOnly?: boolean;
  onCamera: (c: Camera) => void;
  /** how much of the board's right side the docked chat hides; fit to view leaves it out */
  fitCover?: number;
  onRunStep: (id: string, only: boolean, replay?: boolean) => void;
  onRunAll: () => void;
  onStop: () => void;
  onRetry: () => void;
  onAnswer: (nodeId: string, approve: boolean, note?: string) => void;
  /** the bars over the board: shown or not, and the toggle (the board's menu offers it) */
  hud?: { shown: boolean; toggle: () => void };
}>(function BoardCanvas({ board, bots, tool, onTool, run, runs = NO_RUNS, viewingPast, readOnly: locked = false, onCamera, fitCover = 0, onRunStep, onRunAll, onStop, onRetry, onAnswer, hud }, ref) {
  const t = useT();
  const { doc, change, selected, setSelected } = board;
  const boardRef = useRef(board);
  boardRef.current = board;
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [cam, setCamState] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const camRef = useRef(cam);
  const fly = useRef(0);
  const setCam = useCallback((c: Camera) => { cancelAnimationFrame(fly.current); camRef.current = c; setCamState(c); onCamera(c); }, [onCamera]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDragBoth = (d: Drag | null) => { dragRef.current = d; setDrag(d); };
  const [space, setSpace] = useState(false);
  const [hint, setHint] = useState<{ text: string; at: Point } | null>(null);
  const [edgeHover, setEdgeHover] = useState<string | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [addMenu, setAddMenu] = useState<{ at?: Point; screen: Point; from?: { id: string; side: 'in' | 'out'; branch?: WorkflowBranch }; insert?: string; bar?: boolean } | null>(null);
  const [searching, setSearching] = useState(false);
  const [said, setSaid] = useState('');
  const say = (text: string) => setSaid((s) => (s === text ? `${text} ` : text));
  const pointer = useRef<Point | null>(null);
  const fitted = useRef(false);
  const readOnly = viewingPast || locked;
  const live = !!run && !viewingPast && ['queued', 'running', 'waiting'].includes(run.status);

  /* ------------------------------------------------- sizes as drawn */
  const sizes = useRef(new Map<string, { w: number; h: number }>());
  const [sizesSeen, bumpSizes] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    ro.current = new ResizeObserver((entries) => {
      let moved = false;
      for (const e of entries) {
        const el = e.target as HTMLElement;
        const id = el.dataset.node;
        if (!id) continue;
        const s = { w: el.offsetWidth, h: el.offsetHeight };
        const was = sizes.current.get(id);
        if (!was || was.w !== s.w || was.h !== s.h) { sizes.current.set(id, s); moved = true; }
      }
      if (moved) bumpSizes((n) => n + 1);
    });
    return () => ro.current?.disconnect();
  }, []);
  useLayoutEffect(() => { stage.current?.querySelectorAll<HTMLElement>('.wf-node[data-node]').forEach((el) => ro.current?.observe(el)); });
  const sizeOf = useCallback((n: WorkflowNode) => sizes.current.get(n.id) ?? nodeSize(n), []);
  const boxOfN = useCallback((n: WorkflowNode): Box => ({ x: n.x, y: n.y, ...sizeOf(n) }), [sizeOf]);

  /* ------------------------------------------------------ groups */
  const byId = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const frames = doc.groups.map((g) => {
    const members = g.ids.map((id) => byId.get(id)).filter((n): n is WorkflowNode => !!n);
    const inner = around(members.map(boxOfN));
    const box = inner ? { x: inner.x - GROUP_PAD, y: inner.y - GROUP_HEAD, w: inner.w + GROUP_PAD * 2, h: inner.h + GROUP_HEAD + GROUP_PAD } : null;
    return { g, members, box };
  }).filter((f): f is { g: WorkflowGroup; members: WorkflowNode[]; box: Box } => !!f.box);
  const folded = new Map<string, { g: WorkflowGroup; box: Box }>();
  for (const f of frames) if (f.g.collapsed) for (const id of f.g.ids) folded.set(id, { g: f.g, box: { x: f.box.x, y: f.box.y, w: FOLDED_W, h: FOLDED_H } });
  const shown = doc.nodes.filter((n) => !folded.has(n.id));
  /** where a step's port is drawn: its own, or its folded group's */
  const portOf = (id: string, side: 'in' | 'out', branch?: WorkflowBranch): Point | null => {
    const n = byId.get(id);
    if (!n || (side === 'in' ? !WORKFLOW_PORTS[n.kind].input : !WORKFLOW_PORTS[n.kind].output)) return null;
    const f = folded.get(id);
    if (f) return { x: side === 'in' ? f.box.x : f.box.x + FOLDED_W, y: f.box.y + FOLDED_H / 2 };
    return portAt(n, side, sizeOf(n).h, branch, !readOnly);
  };

  /* ------------------------------------------------------ camera */
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const obs = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    obs.observe(el);
    setView({ w: el.clientWidth, h: el.clientHeight });
    return () => obs.disconnect();
  }, []);
  /** everything on the board: the steps, the groups' frames, and the notes, text, shapes and ink */
  const contentBox = () => around([...shown.map(boxOfN), ...frames.map((f) => (f.g.collapsed ? { ...f.box, w: FOLDED_W, h: FOLDED_H } : f.box)), ...marksBoxes(doc, textSizeIn(stage.current))]);
  /** the part of the board fit frames: all of it but what the docked chat hides */
  const fitArea = () => ({ w: view.w - Math.min(fitCover, view.w / 2), h: view.h });
  const lastFit = useRef<Camera | null>(null);
  // the first fit lands before the board is painted, so its steps never show at the board's origin first
  useLayoutEffect(() => {
    if (fitted.current || !view.w) return;
    fitted.current = true;
    lastFit.current = fitBox(contentBox(), fitArea());
    setCam(lastFit.current);
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps
  /** the camera eased to `to` (at once under reduced motion) */
  const flyTo = useCallback((to: Camera, how: Glide = 'flight') => {
    cancelAnimationFrame(fly.current);
    if (reduced() || !view.w) { setCam(to); return; }
    const way = cameraWay(camRef.current, to, view);
    const curve = timing(GLIDE[how].curve);
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / GLIDE[how].ms);
      const c = way(curve(p));
      camRef.current = c; setCamState(c); onCamera(c);
      if (p < 1) fly.current = requestAnimationFrame(step);
    };
    fly.current = requestAnimationFrame(step);
  }, [setCam, onCamera, view]);
  const fit = () => { lastFit.current = fitBox(contentBox(), fitArea()); flyTo(lastFit.current); };
  // the chat opening or closing over a fitted view fits it again, unless the view was moved since
  const coverWas = useRef(fitCover);
  useEffect(() => {
    if (coverWas.current === fitCover) return;
    coverWas.current = fitCover;
    const c = camRef.current;
    const f = lastFit.current;
    if (f && Math.abs(c.x - f.x) < 0.5 && Math.abs(c.y - f.y) < 0.5 && Math.abs(c.zoom - f.zoom) < 1e-4) fit();
  }, [fitCover]); // eslint-disable-line react-hooks/exhaustive-deps
  const centerOn = (n: WorkflowNode) => centerOnBox(boxOfN(n));
  const centerOnBox = (b: Box) => {
    const z = Math.max(camRef.current.zoom, 0.75);
    flyTo({ zoom: z, x: view.w / 2 - (b.x + b.w / 2) * z, y: view.h / 2 - (b.y + b.h / 2) * z });
  };

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const center = (): Point => toBoard(camRef.current, { x: view.w / 2, y: view.h / 2 });
  const nameOf = (n?: WorkflowNode) => n?.name?.trim() || (n ? t(`workflows.kind.${n.kind}`) : '');

  /* ------------------------------------------------------ editing */
  const addAt = useCallback((kind: WorkflowNode['kind'], at?: Point, from?: { id: string; side: 'in' | 'out'; branch?: WorkflowBranch }, insert?: string) => {
    if (readOnly) return;
    const size = nodeSize({ kind });
    const picked = !at && !from && !insert && selected.size === 1 ? byId.get([...selected][0]!) : undefined;
    const c = at ?? center();
    const want = at ? c : picked ? { x: picked.x + sizeOf(picked).w + SPOT_GAP, y: picked.y } : { x: c.x - size.w / 2, y: c.y - size.h / 2 };
    const n = newNode(kind, freeSpot(doc.nodes, want, size, sizeOf), bots);
    if (insert) {
      const next = insertOnEdge(doc, insert, n, sizeOf);
      if (next) { change(next); setSelected(new Set([n.id])); say(t('workflows.say.inserted', { step: nameOf(n) })); }
      return;
    }
    change((d) => {
      const edges = [...d.edges];
      if (from) {
        const [a, b] = from.side === 'out' ? [from.id, n.id] : [n.id, from.id];
        const branch = from.side === 'out' ? from.branch : WORKFLOW_PORTS[n.kind].branches ? 'yes' : undefined;
        if (!connectionProblem([...d.nodes, n], d.edges, a, b, branch)) edges.push({ id: newId('wfe'), from: a, to: b, ...(branch ? { branch } : {}) });
      }
      return { ...d, nodes: [...d.nodes, n], edges };
    });
    setSelected(new Set([n.id]));
  }, [doc, bots, change, selected, setSelected, readOnly, view, sizeOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickIds = () => [...selected].filter((id) => byId.has(id));
  // one notice about deleted steps at a time; each new one starts its own time on screen
  const stepToast = useRef<string | null>(null);
  const stepNotice = (toast: Parameters<typeof pushToast>[0]): string => {
    if (stepToast.current) dismissToast(stepToast.current);
    return (stepToast.current = pushToast(toast));
  };
  const removeIds = (ids: string[]) => {
    if (readOnly) return;
    const gone = new Set(ids.filter((id) => !byId.get(id)?.locked));
    // only locked steps picked: why nothing went
    if (!gone.size) { if (ids.some((id) => byId.has(id))) stepNotice({ title: t('workflows.lockedStep'), level: 'info' }); return; }
    let after: BoardDoc | null = null;
    change((d) => (after = removeNodes(d, gone)));
    setSelected(new Set());
    const said = gone.size === 1 ? t('workflows.say.deleted', { step: nameOf(byId.get([...gone][0]!)) }) : t('workflows.say.deletedMany', { n: gone.size });
    say(said);
    // on the web ⌘Z on the board is the way back, with no notice
    if (IS_WEB) { stage.current?.focus(); return; }
    // Undo on the notice takes the delete back while nothing has changed on the board since
    const toast = stepNotice({ title: said, level: 'info', actions: [{ label: t('workflows.undo'), primary: true, onClick: () => { dismissToast(toast); if (boardRef.current.doc === after) boardRef.current.undo(); } }] });
  };
  const dup = (ids: string[]) => {
    if (readOnly || !ids.length) return;
    const r = duplicate(doc, ids, (name) => t('workflows.copyOf', { name }));
    change(r.doc);
    setSelected(new Set(r.ids));
  };
  const copy = (ids: string[]) => {
    if (!ids.length) return;
    const text = copyText(doc, ids);
    lastClip = readClip(text);
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  };
  /** pictures, clips and sounds dropped or pasted at `at`: put on the computer, each an asset step */
  const dropFiles = async (files: File[], at: Point) => {
    if (readOnly || !files.length) return;
    const ok = assetFiles(files, isAssetType);
    if (!ok.length) { say(t('shared.workflow.badFile')); return; }
    const sent = await Promise.allSettled(ok.map((f) => upload(f, f.name || 'picture.png')));
    const got = sent.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    if (got.length < sent.length) pushToast({ title: t('workflows.filesFailed', { n: sent.length - got.length }), level: 'error' });
    if (!got.length) return;
    let ids: string[] = [];
    change((d) => { const r = addAssets(d, got, at, t('workflows.asset.group')); ids = r.ids; return r.doc; });
    setSelected(new Set(ids));
  };
  const pastedPictures = async (): Promise<File[]> => {
    const items = await navigator.clipboard?.read?.().catch(() => []) ?? [];
    const out: File[] = [];
    for (const item of items) {
      const type = item.types.find((x) => isAssetType(x));
      if (type) out.push(new File([await item.getType(type)], `picture.${type.split('/')[1] ?? 'png'}`, { type }));
    }
    return out;
  };
  const pasteAt = async (at?: Point) => {
    if (readOnly) return;
    const text = await navigator.clipboard?.readText().catch(() => '') ?? '';
    const clip = readClip(text) ?? (text ? lastClip : null);
    if (!clip) {
      const pictures = await pastedPictures();
      if (pictures.length) { await dropFiles(pictures, at ?? center()); return; }
      if (!lastClip) return;
    }
    const r = paste(doc, clip ?? lastClip!, at);
    change(r.doc);
    setSelected(new Set(r.ids));
  };
  const groupIds = (ids: string[]) => {
    if (readOnly) return;
    const r = group(doc, ids);
    if (r) change(r.doc);
  };
  const ungroupIds = (ids: string[]) => {
    if (readOnly) return;
    const next = ungroup(doc, ids);
    if (next) change(next);
  };
  const lockIds = (ids: string[]) => { if (!readOnly && ids.length) change((d) => toggleLock(d, ids)); };
  const setGroup = (id: string, p: Partial<WorkflowGroup>) => change((d) => ({ ...d, groups: d.groups.map((g) => (g.id === id ? { ...g, ...p } : g)) }));

  /** tidy up: the steps ease into place, then the camera fits them; one undo takes it back. With nothing to move it fits. */
  const tidyPlaces = useMemo(() => tidy(doc.nodes, doc.edges, sizeOf, doc.groups), [doc, sizeOf, sizesSeen]);
  const canTidy = !readOnly && doc.nodes.length > 1;
  const anim = useRef(0);
  const runTidy = () => {
    if (!canTidy) return false;
    if (!tidyPlaces) { fit(); return false; }
    const start = doc;
    const target = tidyPlaces;
    const at = (k: number) => ({ ...start, nodes: start.nodes.map((n) => { const p = target.get(n.id)!; return { ...n, x: Math.round(n.x + (p.x - n.x) * k), y: Math.round(n.y + (p.y - n.y) * k) }; }) });
    const land = () => { const end = at(1); change(end, { from: start }); flyTo(fitBox(around(end.nodes.map(boxOfN)), view)); };
    cancelAnimationFrame(anim.current);
    if (reduced()) { land(); return true; }
    const t0 = performance.now();
    const step = (now: number) => {
      const k = ease(Math.min(1, (now - t0) / TIDY_MS));
      if (k < 1) { change(at(k), { live: true }); anim.current = requestAnimationFrame(step); } else land();
    };
    anim.current = requestAnimationFrame(step);
    return true;
  };

  useImperativeHandle(ref, () => ({
    camera: cam, view, setCamera: setCam, glideTo: (c) => flyTo(c), fit, addAt: (k, at) => addAt(k, at), tidy: runTidy, canTidy, openSearch: () => setSearching(true),
    centerOn: (id) => { const n = byId.get(id); if (n) centerOn(n); },
    openAdd: () => { if (!readOnly) setAddMenu((m) => (m?.bar ? null : { screen: { x: view.w / 2, y: view.h }, bar: true })); },
    zoomBy: (f) => flyTo(zoomAt(camRef.current, camRef.current.zoom * f, { x: view.w / 2, y: view.h / 2 }), 'step'),
    zoomTo: (z) => flyTo(zoomAt(camRef.current, z, { x: view.w / 2, y: view.h / 2 }), 'step'),
  }));

  /* -------------------------------------------- the run on screen */
  /** a step's result picked from its strip: the run it came from, until a newer run starts */
  const [picks, setPicks] = useState<Record<string, string>>({});
  const newestId = runs[0]?.id;
  useEffect(() => setPicks({}), [newestId]);
  const runOf = (id: string): NodeRun => {
    const own = !viewingPast && picks[id] ? runs.find((r) => r.id === picks[id]) : undefined;
    const r = own ?? run;
    if (!r) return { live: false };
    const on = r === run && live;
    const i = r.nodes.findIndex((n) => n.id === id);
    const step = i >= 0 ? r.stepRuns[i] : undefined;
    return { step: step?.status === 'skipped' && !on ? undefined : step, runId: r.id, live: on };
  };
  const toneOf = (from: string, to: string) => edgeTone(runOf(from).step?.status, runOf(to).step?.status, { open: live, past: viewingPast });
  /** a folded group's worst state: failed, then waiting, then running */
  const worstOf = (ids: string[]): 'failed' | 'waiting' | 'running' | undefined => {
    const st = ids.map((id) => runOf(id).step?.status);
    if (st.includes('failed')) return 'failed';
    if (live && st.includes('waiting')) return 'waiting';
    if (live && st.includes('running')) return 'running';
    return undefined;
  };

  /* ------------------------------------------------------- wheel */
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('[data-hud]')) return;
      e.preventDefault();
      const c = camRef.current;
      if (e.ctrlKey || e.metaKey) setCam(zoomAt(c, wheelZoom(c.zoom, e.deltaY), local(e)));
      else setCam({ ...c, x: c.x - e.deltaX * 0.5, y: c.y - e.deltaY * 0.5 });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setCam]);

  /* ----------------------------------------------------- pointer */
  /**
   * An event from a menu or popover opened inside the board: React passes it up through the board's handlers although
   * the menu sits in a portal outside it, so the board leaves it alone (else its pointer capture would take the click).
   */
  const fromOutside = (e: { target: EventTarget | null }) => !stage.current?.contains(e.target as Node);
  const onStageDown = (e: ReactPointerEvent) => {
    if (e.button === 2 || fromOutside(e)) return;
    if ((e.target as HTMLElement).closest('[data-node],[data-hud],[data-edge-x],[data-group-head],[data-grip]')) return;
    stage.current?.focus();
    setAddMenu(null);
    const p = local(e);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (tool === 'pan' || space || e.button === 1) { setDragBoth({ kind: 'pan', start: p, cam: camRef.current }); return; }
    if (!e.shiftKey) setSelected(new Set());
    setDragBoth({ kind: 'marquee', start: p, now: p, base: e.shiftKey ? selected : new Set() });
  };

  /** a press on a step's header (or a group's): picks it and starts a move of what's picked */
  const startMove = (ids: string[], e: ReactPointerEvent, toggle: boolean) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    stage.current?.focus();
    if (tool === 'pan' || space) { setDragBoth({ kind: 'pan', start: local(e), cam: camRef.current }); stage.current?.setPointerCapture(e.pointerId); return; }
    let pick: string[];
    if (toggle) {
      const next = new Set(selected);
      const on = ids.every((id) => next.has(id));
      for (const id of ids) if (on) next.delete(id); else next.add(id);
      setSelected(next);
      pick = [...next];
    } else {
      pick = ids.every((id) => selected.has(id)) ? [...selected] : ids;
      if (!ids.every((id) => selected.has(id))) setSelected(new Set(ids));
    }
    if (readOnly) return;
    const withGroups = new Set(pick);
    for (const id of pick) for (const m of groupOf(doc, id)?.ids ?? []) withGroups.add(m);
    const movable = [...withGroups].filter((x) => !byId.get(x)?.locked);
    const origin = new Map(doc.nodes.filter((n) => movable.includes(n.id)).map((n) => [n.id, { x: n.x, y: n.y }]));
    stage.current?.setPointerCapture(e.pointerId);
    setDragBoth({ kind: 'move', start: local(e), ids: movable, from: doc, moved: false, origin, box: around(doc.nodes.filter((n) => origin.has(n.id)).map(boxOfN)) });
  };
  const onHeaderDown = (id: string, e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button,textarea,select,a,[data-port],[role="button"],input:not([data-drag]),input:focus')) return;
    startMove([id], e, e.shiftKey);
  };

  const onPortDown = (id: string, side: 'in' | 'out', e: ReactPointerEvent) => {
    if (readOnly || e.button !== 0) return;
    stage.current?.setPointerCapture(e.pointerId);
    const branch = (e.currentTarget as HTMLElement).dataset.branch as WorkflowBranch | undefined;
    setDragBoth({ kind: 'connect', from: id, side, ...(branch ? { branch } : {}), now: toBoard(camRef.current, local(e)) });
  };
  const onGripDown = (n: WorkflowNode, corner: Corner, e: ReactPointerEvent) => {
    if (readOnly || n.locked || e.button !== 0) return;
    e.stopPropagation();
    stage.current?.setPointerCapture(e.pointerId);
    setDragBoth({ kind: 'resize', id: n.id, corner, start: local(e), orig: boxOfN(n), from: doc });
  };

  const portUnder = (e: { clientX: number; clientY: number }): { id: string; side: 'in' | 'out'; branch?: WorkflowBranch } | null => {
    const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => (x as HTMLElement).dataset?.port) as HTMLElement | undefined;
    const node = el?.closest('[data-node]') as HTMLElement | null;
    return el && node ? { id: node.dataset.node!, side: el.dataset.port as 'in' | 'out', branch: el.dataset.branch as WorkflowBranch | undefined } : null;
  };
  /** a connection being drawn between `d` and the port under the pointer: its ends and, from a condition, its way */
  const linkOf = (d: { from: string; side: 'in' | 'out'; branch?: WorkflowBranch }, under: { id: string; branch?: WorkflowBranch }) =>
    (d.side === 'out' ? { a: d.from, b: under.id, branch: d.branch } : { a: under.id, b: d.from, branch: under.branch });

  const onMove = (e: ReactPointerEvent) => {
    if (!dragRef.current && fromOutside(e)) return;
    const p = local(e);
    pointer.current = p;
    const d = dragRef.current;
    if (!d) return;
    const c = camRef.current;
    if (d.kind === 'pan') setCam({ ...d.cam, x: d.cam.x + p.x - d.start.x, y: d.cam.y + p.y - d.start.y });
    else if (d.kind === 'marquee') {
      setDragBoth({ ...d, now: p });
      const box = boxFrom(toBoard(c, d.start), toBoard(c, p));
      const hit = shown.filter((n) => intersects(box, boxOfN(n))).map((n) => n.id);
      for (const f of frames) if (f.g.collapsed && intersects(box, { ...f.box, w: FOLDED_W, h: FOLDED_H })) hit.push(...f.g.ids);
      setSelected(new Set([...d.base, ...hit]));
    } else if (d.kind === 'move') {
      if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < DRAG_SLOP) return;
      if (!d.moved) setDragBoth({ ...d, moved: true });
      let dx = (p.x - d.start.x) / c.zoom;
      let dy = (p.y - d.start.y) / c.zoom;
      let gx = false;
      let gy = false;
      if (d.box) {
        const others = shown.filter((n) => !d.origin.has(n.id)).map(boxOfN);
        const g = guidesFor({ ...d.box, x: d.box.x + dx, y: d.box.y + dy }, others, 6 / c.zoom);
        gx = g.dx !== 0 || g.lines.some((l) => l.axis === 'x');
        gy = g.dy !== 0 || g.lines.some((l) => l.axis === 'y');
        dx += g.dx;
        dy += g.dy;
        setGuides(g.lines);
      }
      change((doc0) => ({ ...doc0, nodes: doc0.nodes.map((n) => { const o = d.origin.get(n.id); return o ? { ...n, x: gx ? Math.round(o.x + dx) : snap(o.x + dx), y: gy ? Math.round(o.y + dy) : snap(o.y + dy) } : n; }) }), { live: true });
    } else if (d.kind === 'resize') {
      const dx = (p.x - d.start.x) / c.zoom;
      const dy = (p.y - d.start.y) / c.zoom;
      const left = d.corner.includes('w');
      const top = d.corner.includes('n');
      const across = left || d.corner.includes('e');
      const down = top || d.corner.includes('s');
      const n = byId.get(d.id);
      if (!n) return;
      const size = resizeTo(n, d.orig.w + (!across ? 0 : left ? -dx : dx), d.orig.h + (!down ? 0 : top ? -dy : dy));
      const w = size.w ?? d.orig.w;
      const h = size.h ?? d.orig.h;
      const tall = !!WORKFLOW_NODE_BOUNDS[n.kind].h;
      change((doc0) => ({ ...doc0, nodes: doc0.nodes.map((x) => (x.id === d.id ? { ...x, ...size, x: left ? d.orig.x + d.orig.w - w : d.orig.x, y: top && tall ? d.orig.y + d.orig.h - h : d.orig.y } as WorkflowNode : x)) }), { live: true });
    } else if (d.kind === 'connect') {
      setDragBoth({ ...d, now: toBoard(c, p) });
      const under = portUnder(e);
      if (under && under.id !== d.from) {
        const { a, b, branch } = linkOf(d, under);
        const problem = under.side === d.side ? t('shared.workflow.conn.direction') : connectionProblem(doc.nodes, doc.edges, a, b, branch);
        setHint(problem ? { text: problem, at: p } : null);
      } else setHint({ text: t(d.side === 'out' ? 'workflows.hint.pickInput' : 'workflows.hint.pickOutput'), at: p });
    }
  };

  const onUp = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    setDragBoth(null);
    setHint(null);
    setGuides([]);
    if (!d) return;
    if ((d.kind === 'move' && d.moved) || d.kind === 'resize') change((x) => ({ ...x }), { from: d.from });
    if (d.kind === 'connect') {
      const under = portUnder(e);
      if (under && under.id !== d.from && under.side !== d.side) {
        const { a, b, branch } = linkOf(d, under);
        const problem = connectionProblem(doc.nodes, doc.edges, a, b, branch);
        if (problem) { setHint({ text: problem, at: local(e) }); say(problem); setTimeout(() => setHint(null), 1600); return; }
        change((x) => ({ ...x, edges: [...x.edges, { id: newId('wfe'), from: a, to: b, ...(branch ? { branch } : {}) }] }));
        say(t('workflows.say.connected', { from: nameOf(byId.get(a)), to: nameOf(byId.get(b)) }));
      } else if (!under) {
        const p = local(e);
        setAddMenu({ at: toBoard(camRef.current, p), screen: p, from: { id: d.from, side: d.side, ...(d.branch ? { branch: d.branch } : {}) } });
      }
    }
  };

  /* -------------------------------------------------------- keys */
  const focusNode = (id: string) => (stage.current?.querySelector(`.wf-node[data-node="${id}"]`) as HTMLElement | null)?.focus();
  const mainField = (id: string) => stage.current?.querySelector(`.wf-node[data-node="${id}"] textarea`) as HTMLTextAreaElement | null;
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (fromOutside(e) || document.querySelector('[role="menu"],[role="listbox"]')) return;
    const target = e.target as HTMLElement;
    const typing = target.closest('input,textarea,select,[contenteditable="true"]');
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'l' && !target.closest('[data-hud]')) { e.preventDefault(); lockIds(pickIds()); return; }
    if (typing) {
      if (e.key === 'Escape' && !target.closest('[data-hud]')) {
        const node = target.closest('[data-node]') as HTMLElement | null;
        e.preventDefault();
        (typing as HTMLElement).blur();
        if (node) node.focus(); else stage.current?.focus();
      }
      return;
    }
    if (target.closest('[data-hud],[data-node] button,[data-node] [role]')) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    const ids = pickIds();
    if (e.key === ' ') { setSpace(true); e.preventDefault(); return; }
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) board.redo(); else board.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); board.redo(); return; }
    if (mod && k === 'a') { e.preventDefault(); setSelected(new Set(doc.nodes.map((n) => n.id))); return; }
    const textPicked = !(document.getSelection()?.isCollapsed ?? true);
    if (mod && (k === 'c' || k === 'x') && textPicked) return;
    if (mod && k === 'c') { e.preventDefault(); copy(ids); return; }
    if (mod && k === 'x') { e.preventDefault(); if (ids.length) { copy(ids); if (!readOnly) removeIds(ids); } return; }
    if (mod && k === 'v') { e.preventDefault(); void pasteAt(pointer.current ? toBoard(camRef.current, pointer.current) : undefined); return; }
    if (mod && k === 'd') { e.preventDefault(); dup(ids); return; }
    if (mod && k === 'f') { e.preventDefault(); setSearching(true); return; }
    if (mod && e.shiftKey && k === 'g') { e.preventDefault(); ungroupIds(ids); return; }
    if (mod && k === 'g') { e.preventDefault(); if (ids.length > 1) groupIds(ids); return; }
    if (mod && e.shiftKey && k === 'l') { e.preventDefault(); lockIds(ids); return; }
    if (mod && e.key === 'Enter') { e.preventDefault(); if (!e.repeat) onRunAll(); return; }
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); flyTo(zoomAt(camRef.current, camRef.current.zoom * ZOOM_STEP, { x: view.w / 2, y: view.h / 2 }), 'step'); return; }
    if (mod && e.key === '-') { e.preventDefault(); flyTo(zoomAt(camRef.current, camRef.current.zoom / ZOOM_STEP, { x: view.w / 2, y: view.h / 2 }), 'step'); return; }
    if (mod && e.key === '0') { e.preventDefault(); flyTo(zoomAt(camRef.current, 1, { x: view.w / 2, y: view.h / 2 }), 'step'); return; }
    if (e.shiftKey && !mod && (e.key === '!' || e.code === 'Digit1')) { e.preventDefault(); fit(); return; }
    if (e.shiftKey && !mod && k === 't') { e.preventDefault(); runTidy(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeIds(ids); return; }
    if (e.key === 'Escape') {
      if (searching) setSearching(false);
      else if (addMenu) setAddMenu(null);
      else { setSelected(new Set()); stage.current?.focus(); }
      return;
    }
    if (e.key === 'Tab') {
      const order = readingOrder(shown);
      if (!order.length) return;
      e.preventDefault();
      const cur = order.findIndex((n) => n.id === ((target.closest('[data-node]') as HTMLElement | null)?.dataset.node ?? (ids.length === 1 ? ids[0] : undefined)));
      const next = order[cur < 0 ? (e.shiftKey ? order.length - 1 : 0) : (cur + (e.shiftKey ? -1 : 1) + order.length) % order.length]!;
      setSelected(new Set([next.id]));
      focusNode(next.id);
      return;
    }
    if (e.key === 'Enter' && ids.length === 1) {
      e.preventDefault();
      const el = stage.current?.querySelector(`.wf-node[data-node="${ids[0]}"]`);
      (el?.querySelector('textarea') ?? el?.querySelector('input'))?.focus();
      return;
    }
    if (e.key.startsWith('Arrow') && ids.length && !readOnly) {
      e.preventDefault();
      const step = e.shiftKey ? NUDGE_BIG : NUDGE;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const set = new Set(ids);
      change((d) => ({ ...d, nodes: d.nodes.map((n) => (set.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n)) }), e.repeat ? { live: true } : {});
      return;
    }
    if (!mod && !e.altKey && !e.shiftKey && TOOL_KEYS[k]) return;
    if (!mod && !e.altKey && e.key.length === 1 && ids.length === 1 && !readOnly && !byId.get(ids[0]!)?.locked) {
      const field = mainField(ids[0]!);
      if (field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
    }
  };

  /* ------------------------------------------------- right-click */
  const nodeMenu = (n: WorkflowNode, at: Point) => {
    const ids = selected.has(n.id) ? pickIds() : [n.id];
    if (!selected.has(n.id)) setSelected(new Set([n.id]));
    const all = ids.map((id) => byId.get(id)!).filter(Boolean);
    const allLocked = all.every((x) => x.locked);
    const items: MenuItems = [
      { label: n.kind === 'trigger' ? t('workflows.runFromTrigger') : t('workflows.runStep'), icon: Play, disabled: readOnly || !!n.locked, onSelect: () => onRunStep(n.id, n.kind !== 'trigger' && n.kind !== 'approval') },
      ...(n.kind !== 'trigger' ? [{ label: t('workflows.runFromHere'), icon: Play, disabled: readOnly || !!n.locked, onSelect: () => onRunStep(n.id, false) }] : []),
      'separator',
      { label: t('workflows.copy'), icon: Copy, shortcut: shortcut('C'), onSelect: () => copy(ids) },
      ...(lastClip && !readOnly ? [{ label: t('workflows.paste'), icon: ClipboardPaste, shortcut: shortcut('V'), onSelect: () => void pasteAt() }] : []),
      { label: t('workflows.duplicate'), icon: Copy, shortcut: shortcut('D'), disabled: readOnly, onSelect: () => dup(ids) },
      'separator',
      { label: t('workflows.toFront'), icon: BringToFront, disabled: readOnly, onSelect: () => change((d) => reorder(d, ids, 'front')) },
      { label: t('workflows.toBack'), icon: SendToBack, disabled: readOnly, onSelect: () => change((d) => reorder(d, ids, 'back')) },
      ...(all.some(isResized) && !readOnly ? [{ label: t('workflows.resetSize'), onSelect: () => change((d) => resetSize(d, ids)) }] : []),
      ...(!readOnly ? [{ label: allLocked ? t('workflows.unlock') : t('workflows.lock'), icon: allLocked ? Unlock : Lock, shortcut: `⇧${shortcut('L')}`, onSelect: () => lockIds(ids) }] : []),
      ...(!allLocked && !readOnly ? ['separator' as const, { label: t('common.delete'), icon: Trash2, danger: true, shortcut: '⌫', onSelect: () => removeIds(ids) }] : []),
    ];
    openContextMenu(items, at, t('workflows.menu.step'));
  };
  const canvasMenu = (e: React.MouseEvent) => {
    if (fromOutside(e) || inFocusedField(e.target) || (e.target as HTMLElement).closest('[data-node],[data-hud]')) return;
    e.preventDefault();
    const p = local(e);
    const anyLocked = doc.nodes.some((n) => n.locked);
    openContextMenu([
      { label: t('workflows.addStep'), icon: Plus, disabled: readOnly, onSelect: () => setAddMenu({ at: toBoard(camRef.current, p), screen: p }) },
      ...(lastClip && !readOnly ? [{ label: t('workflows.pasteHere'), icon: ClipboardPaste, shortcut: shortcut('V'), onSelect: () => void pasteAt(toBoard(camRef.current, p)) }] : []),
      ...(doc.nodes.length ? [{ label: t('workflows.selectAll'), shortcut: shortcut('A'), onSelect: () => setSelected(new Set(doc.nodes.map((n) => n.id))) }] : []),
      'separator',
      ...(board.canUndo ? [{ label: t('workflows.undo'), icon: Undo2, shortcut: shortcut('Z'), onSelect: board.undo }] : []),
      ...(board.canRedo ? [{ label: t('workflows.redo'), icon: Redo2, shortcut: `⇧${shortcut('Z')}`, onSelect: board.redo }] : []),
      { label: t('workflows.search'), icon: Search, shortcut: shortcut('F'), onSelect: () => setSearching(true) },
      { label: t('workflows.zoomFit'), icon: Scan, shortcut: '⇧1', onSelect: fit },
      ...(canTidy ? [{ label: t('workflows.tidy'), icon: Tidy, shortcut: '⇧T', onSelect: runTidy }] : []),
      ...(hud ? [{ label: hud.shown ? t('workflows.hud.hide') : t('workflows.hud.show'), shortcut: shortcut('/'), onSelect: hud.toggle }] : []),
      ...(anyLocked && !readOnly ? [{ label: t('workflows.unlockAll'), icon: Unlock, onSelect: () => change(unlockAll) }] : []),
    ], { x: e.clientX, y: e.clientY }, t('workflows.menu.board'));
  };
  const edgeMenu = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (readOnly) return;
    const p = local(e);
    openContextMenu([
      { label: t('workflows.addHere'), icon: Plus, onSelect: () => setAddMenu({ at: toBoard(camRef.current, p), screen: p, insert: id }) },
      { label: t('workflows.deleteConnection'), icon: Trash2, danger: true, onSelect: () => { change((d) => ({ ...d, edges: d.edges.filter((x) => x.id !== id) })); say(t('workflows.say.disconnected')); } },
    ], { x: e.clientX, y: e.clientY }, t('workflows.menu.connection'));
  };

  /* -------------------------------------------------------- draw */
  const pitch = dotPitch(cam.zoom);
  const marquee = drag?.kind === 'marquee' ? boxFrom(drag.start, drag.now) : null;
  const draft = drag?.kind === 'connect' ? (() => {
    const p = portOf(drag.from, drag.side, drag.branch);
    if (!p) return null;
    return drag.side === 'out' ? edgePath(p, drag.now) : edgePath(drag.now, p);
  })() : null;
  const cursor = drag?.kind === 'pan' ? 'grabbing' : tool === 'pan' || space ? 'grab' : 'default';
  const picked = doc.nodes.filter((n) => selected.has(n.id));
  const pickedBox = around(picked.map((n) => folded.get(n.id)?.box ?? boxOfN(n)));
  const showBar = !!pickedBox && !readOnly && !drag && !searching;
  /** the one picked step's results across runs, under it when there's more than one */
  const lone = picked.length === 1 && !folded.has(picked[0]!.id) ? picked[0]! : undefined;
  const results = lone ? resultsOf(runs, lone.id) : [];
  const making = lone && live ? makingOf(run, lone.id) : undefined;
  const stripOn = !!lone && !viewingPast && !drag && showsStrip(lone.kind, results.length, !!making);
  /** what's on the board round the picked step: the other steps (ports included), and the connections */
  const crowded = (b: Box) => {
    const reach = PORT_GAP + PORT_SIZE;
    if (shown.some((n) => !selected.has(n.id) && intersects(b, { ...boxOfN(n), x: n.x - reach, w: boxOfN(n).w + 2 * reach }))) return true;
    return doc.edges.some((x) => {
      const a = portOf(x.from, 'out'), c = portOf(x.to, 'in');
      if (!a || !c) return false;
      const dx = Math.max(48, Math.abs(c.x - a.x) / 2);
      for (let i = 0; i <= 24; i++) {
        const k = i / 24, m = 1 - k;
        const x0 = m ** 3 * a.x + 3 * m * m * k * (a.x + dx) + 3 * m * k * k * (c.x - dx) + k ** 3 * c.x;
        const y0 = m ** 3 * a.y + 3 * m * m * k * a.y + 3 * m * k * k * c.y + k ** 3 * c.y;
        if (x0 >= b.x && x0 <= b.x + b.w && y0 >= b.y && y0 <= b.y + b.h) return true;
      }
      return false;
    });
  };
  /** the screen's top and bottom on the board, and the bars over it, which the strip and the toolbar keep out from under */
  const hudBoxes = (): { top: number; bottom: number; bars: Box[] } => {
    const z = cam.zoom;
    const top = toBoard(cam, { x: 0, y: 0 }).y;
    const r0 = stage.current?.getBoundingClientRect();
    const bars = !r0 ? [] : [...(stage.current?.parentElement?.querySelectorAll<HTMLElement>('[data-hud]') ?? [])]
      .filter((el) => !el.matches('.wf-selbar, .wf-strip'))
      .map((el) => {
        const r = el.getBoundingClientRect();
        const a = toBoard(cam, { x: r.left - r0.left, y: r.top - r0.top });
        return { x: a.x, y: a.y, w: r.width / z, h: r.height / z };
      });
    return { top, bottom: top + view.h / z, bars };
  };
  /** the strip goes over the step when the room under it is taken (another step, a port or a connection, a bar, the
   * screen's edge) and the room over it isn't */
  const stripAbove = (() => {
    if (!stripOn || !lone || !stage.current) return false;
    const z = cam.zoom, b = boxOfN(lone);
    const w = stripWidth(results.length + (making ? 1 : 0)) / z;
    const zone = (y: number): Box => ({ x: b.x + b.w / 2 - w / 2, y, w, h: STRIP_H / z });
    const below = zone(b.y + b.h + 8 / z);
    const above = zone(b.y - 28 - (8 + STRIP_H) / z);
    const { top, bottom, bars } = hudBoxes();
    const blocked = (x: Box) => x.y < top || x.y + x.h > bottom || bars.some((o) => intersects(x, o));
    if (!crowded(below) && !blocked(below)) return false;
    return !crowded(above) && !blocked(above);
  })();
  /** how far over the picked step the toolbar sits (past the strip when that's over it too), and under it likewise */
  const overRoom = 10 + (stripAbove ? STRIP_ROOM : 0);
  const underRoom = stripOn && !stripAbove ? STRIP_ROOM : 12;
  /** the toolbar goes below when the room above is off screen or under a bar and the room below isn't, or when the room
   * above covers another step and the room below doesn't */
  const barBelow = (() => {
    if (!pickedBox || !stage.current) return false;
    const z = cam.zoom;
    const zone = (y: number): Box => ({ x: pickedBox.x + pickedBox.w / 2 - BAR_W / 2 / z, y, w: BAR_W / z, h: BAR_H / z });
    const above = zone(pickedBox.y - 28 - (overRoom + BAR_H) / z);
    const below = zone(pickedBox.y + pickedBox.h + underRoom / z);
    const { top, bottom, bars } = hudBoxes();
    const blocked = (b: Box) => b.y < top || b.y + b.h > bottom || bars.some((o) => intersects(b, o));
    const onStep = (b: Box) => shown.some((n) => !selected.has(n.id) && intersects(b, boxOfN(n)));
    if (blocked(above)) return !blocked(below);
    if (!onStep(above)) return false;
    return !onStep(below) && !blocked(below);
  })();
  const [aimed, setAimed] = useState(false);
  useEffect(() => { if (!showBar) setAimed(false); }, [showBar]);
  const grip = 18 / cam.zoom;
  const band = 12 / cam.zoom;
  /** handles sit just outside the selection ring: its 3px gap, half its 1.5px line and half the handle's 3px line */
  const gripOut = (3 + 0.75 + 1.5) / cam.zoom;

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
      onPointerLeave={() => { pointer.current = null; }}
      onPointerCancel={() => { setDragBoth(null); setGuides([]); }}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => { if (e.key === ' ') setSpace(false); }}
      onContextMenu={canvasMenu}
      onDragOver={(e) => { if (!readOnly && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => { if (readOnly || !e.dataTransfer.files.length) return; e.preventDefault(); void dropFiles([...e.dataTransfer.files], toBoard(camRef.current, local(e))); }}
    >
      <div className="wf-dots" style={{ backgroundSize: `${pitch}px ${pitch}px`, backgroundPosition: `${cam.x}px ${cam.y}px` }} />
      <div className="wf-board" data-far={cam.zoom < PORT_GLYPH_ZOOM || undefined} style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})`, ['--wf-zoom' as string]: cam.zoom }}>
        <MarkLayer board={board} cam={cam} tool={tool} onTool={onTool ?? (() => undefined)} stage={stage} readOnly={readOnly} />
        {frames.filter((f) => !f.g.collapsed).map(({ g, box }) => (
          <div key={g.id} className="wf-group" data-selected={g.ids.every((id) => selected.has(id))} style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
            <div data-group-head className="wf-group-head" onPointerDown={(e) => { if (!(e.target as HTMLElement).closest('button,input:focus')) startMove(g.ids, e, e.shiftKey); }}>
              <GroupName group={g} readOnly={readOnly} onName={(name) => setGroup(g.id, { name })} />
              <button type="button" aria-label={t('workflows.fold')} className="wf-group-fold" onClick={() => setGroup(g.id, { collapsed: true })}><Icon icon={ChevronsDownUp} size={13} /></button>
            </div>
          </div>
        ))}
        <svg className="wf-edges" width="1" height="1">
          {doc.edges.map((x) => {
            const fa = folded.get(x.from);
            const fb = folded.get(x.to);
            if (fa && fb && fa.g.id === fb.g.id) return null;
            const pa = portOf(x.from, 'out', x.branch);
            const pb = portOf(x.to, 'in');
            if (!pa || !pb) return null;
            const d = edgePath(pa, pb);
            return (
              <g key={x.id} data-removing={(aimed && (selected.has(x.from) || selected.has(x.to))) || undefined} onPointerEnter={() => setEdgeHover(x.id)} onPointerLeave={() => setEdgeHover((h) => (h === x.id ? null : h))} onContextMenu={(e) => edgeMenu(x.id, e)}>
                <RunEdge d={d} tone={toneOf(x.from, x.to)} />
                <path className="wf-edge-hit" d={d} />
              </g>
            );
          })}
          {draft ? <path className="wf-draft" d={draft} /> : null}
          {guides.map((g, i) => (g.axis === 'x'
            ? <line key={i} className="wf-guide" x1={g.at} x2={g.at} y1={g.from - 8} y2={g.to + 8} />
            : <line key={i} className="wf-guide" y1={g.at} y2={g.at} x1={g.from - 8} x2={g.to + 8} />))}
        </svg>
        {doc.edges.map((x) => {
          if (x.id !== edgeHover || readOnly) return null;
          const pa = portOf(x.from, 'out', x.branch);
          const pb = portOf(x.to, 'in');
          if (!pa || !pb) return null;
          const m = edgeMid(pa, pb);
          return (
            <button key={x.id} type="button" data-edge-x aria-label={t('workflows.deleteConnection')} className="wf-edge-x" style={{ left: m.x, top: m.y }}
              onPointerEnter={() => setEdgeHover(x.id)} onPointerDown={(e) => e.stopPropagation()} onClick={() => { setEdgeHover(null); change((d) => ({ ...d, edges: d.edges.filter((y) => y.id !== x.id) })); say(t('workflows.say.disconnected')); }}>
              <Icon icon={X} size={12} />
            </button>
          );
        })}
        <BranchLabels edges={doc.edges} hover={readOnly ? null : edgeHover} at={(x) => { const pa = portOf(x.from, 'out', x.branch); const pb = portOf(x.to, 'in'); return pa && pb ? edgeMid(pa, pb) : null; }} />
        {frames.filter((f) => f.g.collapsed).map(({ g, box }) => (
          <div key={g.id} role="group" aria-label={g.name.trim() || t('workflows.groupName')} className="wf-node wf-folded" data-selected={g.ids.every((id) => selected.has(id))} data-status={worstOf(g.ids)}
            style={{ left: box.x, top: box.y, width: FOLDED_W, minHeight: FOLDED_H }}
            onContextMenu={(e) => { if (fromOutside(e) || inFocusedField(e.target)) return; e.preventDefault(); e.stopPropagation(); setSelected(new Set(g.ids)); }}>
            <div data-group-head className="flex h-8 items-center gap-2 ps-0.5" onPointerDown={(e) => { if (!(e.target as HTMLElement).closest('button,input:focus')) startMove(g.ids, e, e.shiftKey); }}>
              <span className="squircle grid size-7 shrink-0 place-items-center rounded-[8px] bg-[var(--wf-chip)] text-[var(--wf-fg-2)] shadow-[0_0_0_1px_var(--wf-ring)]"><Icon icon={GroupIcon} size={14} /></span>
              <GroupName group={g} readOnly={readOnly} onName={(name) => setGroup(g.id, { name })} />
              <button type="button" aria-label={t('workflows.unfold')} className="wf-group-fold" onClick={() => setGroup(g.id, { collapsed: false })}><Icon icon={ChevronsUpDown} size={13} /></button>
            </div>
            <div className="flex items-center gap-1.5 px-1.5 text-[12px] text-[var(--wf-muted)]">
              {worstOf(g.ids) ? <span className="wf-dot" data-status={worstOf(g.ids)} /> : null}
              {t('workflows.groupCount', { n: g.ids.length })}
            </div>
          </div>
        ))}
        {shown.map((n) => (
          <div key={n.id} onContextMenu={(e) => { if (fromOutside(e) || inFocusedField(e.target)) return; e.preventDefault(); e.stopPropagation(); nodeMenu(n, { x: e.clientX, y: e.clientY }); }}>
            <NodeCard
              node={n}
              run={runOf(n.id)}
              selected={selected.has(n.id)}
              doomed={aimed && selected.has(n.id)}
              readOnly={readOnly}
              hasInput={feedsOf(doc.edges, n.id).length > 0}
              hasOutput={doc.edges.some((x) => x.from === n.id)}
              nodes={doc.nodes}
              edges={doc.edges}
              bots={bots}
              connecting={drag?.kind === 'connect'}
              onChange={(p) => change((d) => ({ ...d, nodes: d.nodes.map((x) => (x.id === n.id ? ({ ...x, ...p } as WorkflowNode) : x)) }))}
              onHeaderDown={(e) => onHeaderDown(n.id, e)}
              onPortDown={(side, e) => onPortDown(n.id, side, e)}
              onPortUp={() => undefined}
              onRun={() => onRunStep(n.id, n.kind !== 'trigger' && n.kind !== 'approval')}
              onReplay={() => onRunStep(n.id, false, true)}
              onStop={onStop}
              onRetry={onRetry}
              onAnswer={(approve, note) => onAnswer(n.id, approve, note)}
              onFocusNode={() => { if (!selected.has(n.id)) setSelected(new Set([n.id])); }}
            />
            {!readOnly && !n.locked && !(drag?.kind === 'move') ? handlesOf(n).map((c) => {
              const b = boxOfN(n);
              const side = c.length === 1;
              const x = c.includes('w') ? b.x - gripOut : c.includes('e') ? b.x + b.w + gripOut : b.x + grip;
              const y = c.includes('n') ? b.y - gripOut : c.includes('s') ? b.y + b.h + gripOut : b.y + grip;
              const style = side
                ? (c === 'n' || c === 's' ? { left: x, top: y - band / 2, width: b.w - grip * 2, height: band } : { left: x - band / 2, top: y, width: band, height: b.h - grip * 2 })
                : { left: c.includes('w') ? x : x - grip, top: c.includes('n') ? y : y - grip, width: grip, height: grip };
              return (
                <span key={c} data-grip data-corner={c} data-side={side || undefined} className="wf-grip" aria-hidden
                  style={{ ...style, cursor: cursorOf(n, c), ['--wf-grip-r' as string]: `${16 + gripOut}px` }}
                  onPointerDown={(e) => onGripDown(n, c, e)} />
              );
            }) : null}
          </div>
        ))}
      </div>
      {marquee ? <div className="wf-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} /> : null}
      {hint ? <div className="wf-hint wf-glass" style={{ left: hint.at.x + 14, top: hint.at.y + 14 }}>{hint.text}</div> : null}
      {showBar && pickedBox ? (
        <SelectionBar
          at={barBelow
            ? (() => { const s = toScreen(cam, { x: pickedBox.x + pickedBox.w / 2, y: pickedBox.y + pickedBox.h }); return { x: s.x, y: s.y + underRoom }; })()
            : (() => { const s = toScreen(cam, { x: pickedBox.x + pickedBox.w / 2, y: pickedBox.y - 28 }); return { x: s.x, y: s.y - overRoom }; })()}
          below={barBelow}
          count={picked.length}
          name={lone ? nameOf(lone) : undefined}
          onCopyText={lone?.kind === 'prompt' && lone.text ? () => { void navigator.clipboard.writeText(lone.text); say(t('chat.markdown.copied')); } : undefined}
          onAim={setAimed}
          extra={(() => {
            if (lone?.kind !== 'agent') return undefined;
            const id = runOf(lone.id).runId;
            const result = results.find((r) => r.runId === id);
            const from = result && runs.find((r) => r.id === id);
            if (!result || !from) return undefined;
            return <StepSettings run={from} node={lone} bots={bots} locked={!!lone.locked} when={resultHint(t, result)}
              onUse={(p) => change((d) => ({ ...d, nodes: d.nodes.map((x) => (x.id === lone.id ? ({ ...x, ...p } as WorkflowNode) : x)) }))} />;
          })()}
          locked={picked.every((n) => n.locked)}
          grouped={picked.some((n) => groupOf(doc, n.id))}
          onDuplicate={() => dup(pickIds())}
          onLock={() => lockIds(pickIds())}
          onGroup={() => groupIds(pickIds())}
          onUngroup={() => ungroupIds(pickIds())}
          onDelete={() => removeIds(pickIds())}
        />
      ) : null}
      {stripOn && lone ? (
        <ResultStrip
          results={results}
          making={making}
          shown={picks[lone.id] ?? runOf(lone.id).runId}
          kind={lone.kind}
          at={(() => {
            const b = boxOfN(lone);
            if (stripAbove) { const s = toScreen(cam, { x: b.x + b.w / 2, y: b.y - 28 }); return { x: s.x, y: s.y - 8 - STRIP_H }; }
            const s = toScreen(cam, { x: b.x + b.w / 2, y: b.y + b.h }); return { x: s.x, y: s.y + 8 };
          })()}
          onPick={(id) => setPicks((p) => ({ ...p, [lone.id]: id }))}
        />
      ) : null}
      {searching ? (
        <SearchPanel
          doc={doc}
          result={(id) => runOf(id).step?.output}
          onPick={(id) => {
            setSelected(new Set([id]));
            const n = byId.get(id);
            const a = n ? undefined : doc.annotations.find((x) => x.id === id);
            if (n) centerOn(n); else if (a) centerOnBox(a.kind === 'text' ? { x: a.x, y: a.y, ...textSizeIn(stage.current)(a) } : a);
          }}
          onClose={() => { setSearching(false); stage.current?.focus(); }}
        />
      ) : null}
      {addMenu ? (
        <AddMenu
          at={addMenu.screen}
          view={view}
          compact={!!addMenu.from || !!addMenu.insert}
          anchor={addMenu.bar ? 'bar' : undefined}
          only={addMenu.insert ? (k) => WORKFLOW_PORTS[k].input && WORKFLOW_PORTS[k].output : addMenu.from ? (k) => (addMenu.from!.side === 'out' ? WORKFLOW_PORTS[k].input : WORKFLOW_PORTS[k].output) : undefined}
          onPick={(k) => { addAt(k, addMenu.at, addMenu.from, addMenu.insert); setAddMenu(null); }}
          onClose={() => setAddMenu(null)}
        />
      ) : null}
      <div className="sr-only" aria-live="polite" role="status">{said}</div>
    </div>
  );
});

/** a group's name, edited in place (a double-click, or a click once it has focus) */
function GroupName({ group: g, readOnly, onName }: { group: WorkflowGroup; readOnly: boolean; onName: (name: string) => void }) {
  const t = useT();
  return (
    <input
      aria-label={t('workflows.groupName')}
      value={g.name}
      placeholder={t('workflows.groupName')}
      readOnly={readOnly}
      maxLength={160}
      onChange={(e) => onName(e.target.value)}
      onPointerDown={(e) => { if (document.activeElement !== e.currentTarget) e.preventDefault(); }}
      onDoubleClick={(e) => { if (!readOnly) (e.currentTarget as HTMLInputElement).focus(); }}
      className="min-w-0 flex-1 cursor-default truncate bg-transparent text-[13px] font-medium text-[var(--wf-fg)] outline-none placeholder:text-[var(--wf-fg-2)] focus:cursor-text"
    />
  );
}
